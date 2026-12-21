// Voice activity detection and cutting into passages (16 kHz mono input).
//
// An energy detector with an adaptive noise floor: a frame (20 ms) counts as
// speech when it is louder than the background by a margin. A passage starts
// after a few speech frames (with some audio kept from before, so the first
// syllable is not lost), ends after a pause, and is cut at the quietest moment
// when it grows too long, so no audio falls between two passages.
//
// It is not a speech classifier: loud machine noise can open a passage. Such
// passages are filtered later (the recogniser returns nothing usable, or the
// translator marks them unintelligible).

export const SENSITIVITY = { high: 6, normal: 9, low: 13 }; // dB above the noise floor

export class Segmenter {
  constructor(opts = {}) {
    this.rate = opts.sampleRate || 16000;
    this.frame = Math.round(this.rate * 0.02);
    this.margin = opts.marginDb ?? SENSITIVITY[opts.sensitivity || 'normal'];
    this.minDb = opts.minDb ?? -58; // never treat quieter than this as speech
    this.startFrames = opts.startFrames ?? 3; // 60 ms
    this.preRollFrames = Math.round((opts.preRollMs ?? 300) / 20);
    this.hangFrames = Math.round((opts.hangoverMs ?? 700) / 20);
    this.tailFrames = Math.round((opts.tailMs ?? 250) / 20);
    this.minVoicedFrames = Math.round((opts.minSpeechMs ?? 300) / 20);
    this.maxFrames = Math.round((opts.maxSegmentMs ?? 15000) / 20);
    this.cutSearchFrames = Math.round((opts.cutSearchMs ?? 2500) / 20);
    this.onSegment = opts.onSegment || (() => {});
    this.onState = opts.onState || (() => {});
    this.reset();
  }

  reset() {
    this.pending = new Float32Array(0);
    this.frames = []; // frames of the open passage (or the pre-roll ring when idle)
    this.dbs = [];
    this.inSpeech = false;
    this.run = 0; // consecutive speech frames while idle
    this.silence = 0;
    this.voiced = 0;
    this.floor = null;
    this.framesSeen = 0;
    this.startFrame = 0; // absolute frame index of frames[0]
    this.level = 0;
  }

  /** Fewer, longer passages: each one counts against a free plan's daily requests. */
  setPacing(saving) {
    this.hangFrames = Math.round((saving ? 1400 : 700) / 20);
    this.maxFrames = Math.round((saving ? 24000 : 15000) / 20);
  }

  setSensitivity(name) {
    if (SENSITIVITY[name]) this.margin = SENSITIVITY[name];
  }

  threshold() {
    return Math.max((this.floor ?? -70) + this.margin, this.minDb);
  }

  feed(samples) {
    let buf = samples;
    if (this.pending.length) {
      buf = new Float32Array(this.pending.length + samples.length);
      buf.set(this.pending);
      buf.set(samples, this.pending.length);
    }
    let off = 0;
    while (off + this.frame <= buf.length) {
      this._frame(buf.slice(off, off + this.frame));
      off += this.frame;
    }
    this.pending = buf.slice(off);
  }

  _frame(f) {
    let e = 0;
    for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    const rms = Math.sqrt(e / f.length);
    const db = 20 * Math.log10(rms + 1e-9);
    this.level = Math.max(0, Math.min(1, (db + 70) / 55));
    const idx = this.framesSeen++;

    // Noise floor: follows quiet frames quickly, loud ones very slowly.
    if (this.floor === null) this.floor = db;
    else if (!this.inSpeech) this.floor = db < this.floor ? this.floor * 0.7 + db * 0.3 : this.floor * 0.995 + db * 0.005;

    const speech = db > this.threshold();

    if (!this.inSpeech) {
      this.frames.push(f);
      this.dbs.push(db);
      if (this.frames.length > this.preRollFrames + this.startFrames) {
        this.frames.shift();
        this.dbs.shift();
      }
      this.startFrame = idx - this.frames.length + 1;
      this.run = speech ? this.run + 1 : 0;
      if (this.run >= this.startFrames) {
        this.inSpeech = true;
        this.silence = 0;
        this.voiced = this.run;
        this.onState('speech');
      }
      return;
    }

    this.frames.push(f);
    this.dbs.push(db);
    if (speech) { this.silence = 0; this.voiced++; } else this.silence++;

    if (this.silence >= this.hangFrames) {
      const keep = this.frames.length - this.hangFrames + this.tailFrames;
      this._emit(keep, false);
      this._toIdle();
      return;
    }
    if (this.frames.length >= this.maxFrames) {
      // Cut at the quietest 200 ms window in the last part, keep the rest open.
      const n = this.frames.length;
      const from = Math.max(Math.round(n / 2), n - this.cutSearchFrames);
      let best = n - 1;
      let bestDb = Infinity;
      for (let i = from; i < n - 5; i++) {
        let s = 0;
        for (let k = 0; k < 10 && i + k < n; k++) s += this.dbs[i + k];
        if (s < bestDb) { bestDb = s; best = i + 5; }
      }
      this._emit(best, true);
      this.frames = this.frames.slice(best);
      this.dbs = this.dbs.slice(best);
      this.startFrame += best;
      this.voiced = this.frames.length; // treat the remainder as voiced continuation
    }
  }

  _emit(count, forced) {
    const frames = this.frames.slice(0, count);
    if (this.voiced < this.minVoicedFrames && !forced) return; // a click, a knock
    const samples = new Float32Array(frames.length * this.frame);
    frames.forEach((fr, i) => samples.set(fr, i * this.frame));
    const start = (this.startFrame * this.frame) / this.rate;
    this.onSegment({ samples, sampleRate: this.rate, start, end: start + samples.length / this.rate, forced });
  }

  _toIdle() {
    this.inSpeech = false;
    this.run = 0;
    this.silence = 0;
    this.voiced = 0;
    this.frames = [];
    this.dbs = [];
    this.onState('silence');
  }

  /** End the open passage now (pause or stop). */
  flush() {
    if (this.inSpeech && this.frames.length) {
      const keep = this.frames.length - Math.max(0, this.silence - this.tailFrames);
      this._emit(keep, false);
    }
    this._toIdle();
    this.pending = new Float32Array(0);
  }
}
