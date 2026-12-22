// The processing queue: speech passage -> transcript -> Arabic translation.
//
// - Every passage gets a sequence number when the speech detector closes it,
//   and results are shown in that order whatever order the network answers in.
// - Two passages are processed at a time; a passage is never sent twice once
//   it has succeeded (no duplicates).
// - Network failures wait (offline) or retry with back-off; nothing is
//   invented when a step fails: the card says what failed and offers a retry.
// - Audio is kept in memory only until its transcript arrives (unless the
//   user turned on "keep audio").
import { encodeWav, wavDataUrl } from './wav.js';
import { isEcho } from './similarity.js';
import { CODES, langInfo } from './languages.js';

const MAX_PARALLEL = 2;
const MAX_ATTEMPTS = 5;
const MAX_SLOWDOWNS = 30; // "wait N seconds" answers one passage will sit out
const MAX_WAITING_SECONDS = 300; // audio kept while offline
const SPEECH_WAIT_MS = 20000; // reading aloud waits this long for an earlier passage
export const LOW_CONFIDENCE = 0.55; // below this the recogniser's own score marks a passage "uncertain"

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HALT_ETHIO = new Set(['ethio_not_configured', 'ethio_auth', 'ethio_limit']);
const TERMINAL = new Set(['done', 'error', 'dropped', 'disabled', 'unclear']);

export class Pipeline {
  constructor({ api, getSettings, reader, onItem, onStatus, onUsage, onAudio }) {
    this.api = api;
    this.getSettings = getSettings;
    this.reader = reader;
    this.onItem = onItem || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onUsage = onUsage || (() => {});
    this.onAudio = onAudio || null;
    this.reset('s');
    window.addEventListener('online', () => this._pump());
  }

  reset(prefix) {
    this.gen = (this.gen || 0) + 1; // passages of an earlier session stop at their next step
    this.prefix = prefix;
    this.seq = 0;
    this.passages = [];
    this.items = new Map();
    this.running = 0;
    this.halted = null; // fatal error code
    this.speakCursor = 0;
    this.refs = []; // diarization speaker references [{name, dataUrl}]
    this.usage = { audioSeconds: 0, inputTokens: 0, outputTokens: 0, passages: 0 };
  }

  /** A closed passage from the speech detector. */
  addPassage({ samples, sampleRate, wallStart, forced }) {
    const seq = this.seq++;
    const id = `${this.prefix}-${seq}`;
    const p = {
      id, seq, samples, sampleRate, wav: encodeWav(samples, sampleRate),
      t: wallStart, dur: samples.length / sampleRate, forced: !!forced,
      state: 'queued', attempts: 0, created: Date.now(), itemIds: [id], gen: this.gen,
    };
    this.passages.push(p);
    this._setItem({ id, passage: id, seq, sub: 0, t: p.t, dur: p.dur, state: 'transcribing' });
    if (this.onAudio && this.getSettings().keepAudio) this.onAudio(id, p.wav);
    if (this.halted) {
      p.state = 'halted';
      this._setItem({ ...this.items.get(id), state: 'waiting' });
    }
    this._capWaiting();
    this._pump();
    return id;
  }

  retry(itemId) {
    const it = this.items.get(itemId);
    if (!it) return;
    const p = this.passages.find((x) => x.id === it.passage);
    if (!p || !p.wav) return;
    p.state = 'queued';
    p.attempts = 0;
    for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: 'transcribing', error: null });
    this.halted = null;
    this._pump();
  }

  resume() {
    this.halted = null;
    for (const p of this.passages) {
      if (p.state !== 'halted') continue;
      p.state = 'queued';
      for (const id of p.itemIds) {
        const it = this.items.get(id);
        if (it) this._setItem({ ...it, state: p.transcript ? 'translating' : 'transcribing', error: null });
      }
    }
    this._pump();
  }

  pendingCount() {
    return this.passages.filter((p) => p.state === 'queued' || p.state === 'working' || p.state === 'waiting' || p.state === 'halted').length;
  }

  _setItem(it) {
    if (!it || !it.id || !it.id.startsWith(this.prefix + '-')) return; // a result from an earlier session
    this.items.set(it.id, it);
    this.onItem(it);
  }

  _capWaiting() {
    let total = 0;
    const waiting = this.passages.filter((p) => p.state === 'queued' || p.state === 'waiting' || p.state === 'halted');
    for (const p of waiting) total += p.dur;
    for (const p of waiting) {
      if (total <= MAX_WAITING_SECONDS) break;
      total -= p.dur;
      this._fail(p, { code: 'dropped_offline', message: 'حُذف هذا المقطع لأن الانتظار دون اتصال طال (أكثر من 5 دقائق من الصوت).' });
    }
  }

  _pump() {
    if (this.halted) return;
    while (this.running < MAX_PARALLEL) {
      const p = this.passages.find((x) => x.state === 'queued');
      if (!p) break;
      p.state = 'working';
      this.running++;
      const gen = this.gen;
      this._process(p).finally(() => {
        if (gen !== this.gen) return; // reset() already cleared the counter
        this.running--;
        this._pump();
      });
    }
    this._status();
  }

  _status() {
    const waiting = this.passages.filter((p) => p.state === 'waiting').length;
    this.onStatus({ pending: this.pendingCount(), waiting, halted: this.halted });
  }

  async _process(p) {
    try {
      if (!p.transcript) p.transcript = await this._withRetry(p, () => this._transcribe(p));
      if (!p.transcript) return;
      await this._withRetry(p, () => this._translate(p));
      p.state = 'done';
      if (!this.getSettings().keepAudio) { p.wav = null; p.samples = null; }
    } catch (err) {
      if (err && err.halt) return; // kept for later (paused by a fatal error)
      this._fail(p, err);
    } finally {
      if (p.gen === this.gen) {
        this._flushSpeech();
        this._status();
      }
    }
  }

  async _withRetry(p, fn) {
    for (;;) {
      if (p.gen !== this.gen) throw { halt: true };
      if (this.halted) {
        p.state = 'halted';
        for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: 'waiting', error: null });
        throw { halt: true };
      }
      try {
        return await fn();
      } catch (err) {
        const code = err && err.code;
        if (code === 'access_code_required' || code === 'access_code_not_set' || code === 'not_configured' || code === 'auth_failed' || code === 'quota_exceeded' || code === 'free_limit' || code === 'daily_limit' || HALT_ETHIO.has(code)) {
          this.halted = code;
          p.state = 'halted';
          for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: 'waiting', error: { code, message: err.message } });
          for (const q of this.passages) {
            if (q.state !== 'queued') continue;
            q.state = 'halted';
            for (const id of q.itemIds) this._setItem({ ...this.items.get(id), state: 'waiting', error: null });
          }
          this.onStatus({ pending: this.pendingCount(), waiting: 0, halted: code, error: err });
          throw { halt: true };
        }
        if ((code === 'network' || code === 'timeout') && navigator.onLine === false) {
          p.state = 'waiting';
          for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: 'waiting', error: { code, message: 'لا يوجد اتصال: سيُرسل المقطع عند عودة الإنترنت.' } });
          this._status();
          await new Promise((r) => window.addEventListener('online', r, { once: true }));
          p.state = 'working';
          for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: p.transcript ? 'translating' : 'transcribing', error: null });
          continue;
        }
        // Asked to slow down (a free plan allows only so many per minute): wait as long as told.
        if (code === 'rate_limited' && err.retryAfter > 0) {
          p.slowed = (p.slowed || 0) + 1;
          if (p.slowed > MAX_SLOWDOWNS) throw err;
          const wait = Math.ceil(err.retryAfter);
          for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: 'waiting', error: { code, message: `الخطة المجانية تطلب التمهّل: يُعاد بعد ${wait} ثانية.` } });
          await sleep(err.retryAfter * 1000 + 300);
          if (p.gen !== this.gen) throw { halt: true };
          for (const id of p.itemIds) this._setItem({ ...this.items.get(id), state: p.transcript ? 'translating' : 'transcribing', error: null });
          continue;
        }
        p.attempts++;
        if (!err || !err.retryable || p.attempts >= MAX_ATTEMPTS) throw err;
        for (const id of p.itemIds) this._setItem({ ...this.items.get(id), retrying: p.attempts });
        await sleep(Math.min(16000, 1000 * 2 ** (p.attempts - 1)));
      }
    }
  }

  _hints(s) {
    if (s.mode !== 'auto' || !s.hintEnabled) return [];
    return CODES.filter((c) => s.enabled[c]);
  }

  async _transcribe(p) {
    const s = this.getSettings();
    const diarize = !!s.diarize;
    const r = await this.api.transcribe(p.wav, {
      language: s.mode !== 'auto' ? s.mode : '',
      hints: this._hints(s),
      diarize,
      refs: diarize ? this.refs : [],
    });
    this.usage.audioSeconds += Number(r.usage && r.usage.audioSeconds) || p.dur;
    this.usage.passages++;
    this.onUsage(this.usage);

    // The Amharic / Tigrinya recogniser says which of the two it heard, whichever was chosen.
    const told = r.engine === 'ethio' && r.languages && r.languages.length === 1;
    const manual = s.mode !== 'auto' && !(told && r.languages[0] !== s.mode) ? s.mode : '';
    const recLang = manual || (r.languages && r.languages.length === 1 ? r.languages[0] : '');
    const multi = !manual && r.languages && r.languages.length > 1;
    const base = this.items.get(p.id);

    if (diarize && Array.isArray(r.segments) && r.segments.length) {
      const segs = this._speakers(p, r.segments);
      const ids = segs.map((_, k) => (k === 0 ? p.id : `${p.id}.${k}`));
      p.itemIds = ids;
      segs.forEach((sg, k) => this._setItem({
        ...base, id: ids[k], sub: k, t: p.t + sg.start * 1000, dur: Math.max(0.1, sg.end - sg.start),
        state: 'translating', original: sg.text, speaker: sg.label, overlap: sg.overlap,
        lang: manual, langSource: manual ? 'manual' : '', confidence: null,
      }));
      return { text: r.text, segs, recLang: manual };
    }

    const text = (r.text || '').trim();
    if (!text) {
      this._setItem({ ...base, state: 'dropped', reason: 'no_speech' });
      p.state = 'done';
      return null;
    }
    this._setItem({
      ...base, state: 'translating', original: text, lang: recLang, langSource: manual ? 'manual' : recLang ? 'recognizer' : '',
      confidence: typeof r.confidence === 'number' ? r.confidence : null, mixed: multi, speaker: '',
    });
    return { text, recLang };
  }

  /** Give diarized segments stable labels across passages (experimental). */
  _speakers(p, segments) {
    const letterMap = {};
    const out = segments.map((sg) => ({ ...sg, label: '', overlap: false }));
    for (const sg of out) {
      const known = /^S([1-9])$/.exec(sg.speaker);
      if (known) { sg.label = known[1]; continue; }
      if (letterMap[sg.speaker]) { sg.label = letterMap[sg.speaker]; continue; }
      const len = sg.end - sg.start;
      if (this.refs.length < 4 && len >= 2 && p.samples) {
        const a = Math.floor(sg.start * p.sampleRate);
        const b = Math.min(Math.floor(sg.end * p.sampleRate), a + 6 * p.sampleRate);
        const name = 'S' + (this.refs.length + 1);
        this.refs.push({ name, dataUrl: wavDataUrl(p.samples.subarray(a, b), p.sampleRate) });
        letterMap[sg.speaker] = String(this.refs.length);
        sg.label = letterMap[sg.speaker];
      } else {
        letterMap[sg.speaker] = '?' + sg.speaker;
        sg.label = letterMap[sg.speaker];
      }
    }
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]; const b = out[j];
        if (a.label !== b.label && Math.min(a.end, b.end) - Math.max(a.start, b.start) > 0.25) a.overlap = b.overlap = true;
      }
    }
    return out;
  }

  _allowed(lang, s) {
    if (!lang) return true;
    if (CODES.includes(lang)) return !!s.enabled[lang];
    return !!s.translateUnknown;
  }

  async _translate(p) {
    const s = this.getSettings();
    const echoTexts = this.reader ? this.reader.recentTexts() : [];
    const todo = [];
    for (const id of p.itemIds) {
      const it = this.items.get(id);
      if (!it || TERMINAL.has(it.state)) continue;
      if (it.lang && !this._allowed(it.lang, s)) { this._setItem({ ...it, state: 'disabled' }); continue; }
      if (it.lang === 'ar') {
        if (isEcho(it.original, echoTexts)) { this._setItem({ ...it, state: 'dropped', reason: 'echo' }); continue; }
        this._finish(it, { arabic: it.original, language: 'ar', uncertain: false, note: '' });
        continue;
      }
      todo.push(it);
    }
    if (!todo.length) return;
    const context = this._context(p.seq);
    const r = await this.api.translate({
      items: todo.map((it) => ({ id: it.id, text: it.original, ...(it.lang ? { detected: it.lang } : {}) })),
      context,
      echo: echoTexts,
      style: s.style,
    });
    this.usage.inputTokens += (r.usage && r.usage.inputTokens) || 0;
    this.usage.outputTokens += (r.usage && r.usage.outputTokens) || 0;
    this.onUsage(this.usage);
    const byId = new Map((r.items || []).map((x) => [x.id, x]));
    for (const it of todo) {
      const x = byId.get(it.id);
      if (!x || !x.ok) {
        this._setItem({ ...it, state: 'error', error: { code: 'translate_missing', message: 'لم تُرجِع خدمة الترجمة نتيجة لهذا المقطع.' } });
        continue;
      }
      if (x.echo) { this._setItem({ ...it, state: 'dropped', reason: 'echo' }); continue; }
      const lang = it.lang || x.language || '';
      const src = it.langSource || (x.language ? 'translator' : '');
      if (!x.intelligible) { this._setItem({ ...it, lang, langSource: src, state: 'unclear' }); continue; }
      if (lang && !this._allowed(lang, s)) { this._setItem({ ...it, lang, langSource: src, state: 'disabled' }); continue; }
      if (lang === 'ar' && isEcho(it.original, echoTexts)) { this._setItem({ ...it, state: 'dropped', reason: 'echo' }); continue; }
      this._finish({ ...it, langSource: src }, { arabic: x.arabic, language: lang, uncertain: x.uncertain, note: x.note });
    }
  }

  _finish(it, { arabic, language, uncertain, note }) {
    if (!arabic) {
      this._setItem({ ...it, state: 'error', error: { code: 'empty_translation', message: 'وصلت ترجمة فارغة.' } });
      return;
    }
    const lowConf = typeof it.confidence === 'number' && it.confidence < LOW_CONFIDENCE;
    const notes = [];
    if (note) notes.push(note);
    if (lowConf) notes.push('ثقة التعرّف على الكلام منخفضة');
    if (it.mixed) notes.push('سُمعت أكثر من لغة في هذا المقطع');
    if (it.overlap) notes.push('أصوات متداخلة: قد تقل الدقة');
    this._setItem({
      ...it, state: 'done', arabic, lang: it.lang || language || '', error: null,
      uncertain: !!uncertain || lowConf || !!it.mixed || !!it.overlap, note: notes.join(' · '),
    });
  }

  _context(seq) {
    const out = [];
    for (let i = this.passages.length - 1; i >= 0 && out.length < 3; i--) {
      const p = this.passages[i];
      if (p.seq >= seq) continue;
      for (const id of p.itemIds) {
        const it = this.items.get(id);
        if (it && it.state === 'done' && it.original) out.unshift(it.original.slice(0, 400));
      }
    }
    return out.slice(-3);
  }

  /** Read finished translations aloud in conversation order. */
  _flushSpeech() {
    const s = this.getSettings();
    while (this.speakCursor < this.passages.length) {
      const p = this.passages[this.speakCursor];
      const items = p.itemIds.map((id) => this.items.get(id)).filter(Boolean);
      const final = items.every((it) => TERMINAL.has(it.state));
      if (!final && Date.now() - p.created < SPEECH_WAIT_MS) break;
      if (!final) {
        // An earlier passage is stuck (offline or retrying): do not hold the rest back.
        if (this.passages.slice(this.speakCursor + 1).some((q) => q.itemIds.every((id) => TERMINAL.has((this.items.get(id) || {}).state)))) {
          this.speakCursor++;
          continue;
        }
        setTimeout(() => this._flushSpeech(), 2000);
        break;
      }
      if (s.autoSpeak && this.reader) {
        for (const it of items) if (it.state === 'done' && it.arabic && it.lang !== 'ar') this.reader.enqueue(it.id, it.arabic);
      }
      this.speakCursor++;
    }
  }

  _fail(p, err) {
    p.state = 'failed';
    const e = { code: (err && err.code) || 'unknown', message: (err && err.message) || 'حدث خطأ غير معروف.' };
    for (const id of p.itemIds) {
      const it = this.items.get(id);
      if (it && !TERMINAL.has(it.state)) this._setItem({ ...it, state: 'error', error: e, retrying: 0, canRetry: !!p.wav });
    }
  }
}

export function langLabel(code) {
  const l = langInfo(code);
  return l ? l.ar : code;
}
