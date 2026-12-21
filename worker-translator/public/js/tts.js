// Reading Arabic aloud with the phone's own text-to-speech voices
// (window.speechSynthesis). Free and works offline once a voice is installed.
// OpenAI's speech models are not used: OpenAI marks them deprecated and
// scheduled to shut down on 6 January 2027.
//
// A queue reads one translation at a time (never two voices at once), never
// reads the same translation twice automatically, and skips old ones when it
// falls too far behind the conversation.

export function ttsSupported() {
  return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

export function arabicVoices() {
  if (!ttsSupported()) return [];
  return speechSynthesis.getVoices().filter((v) => /^ar\b|^ar[-_]/i.test(v.lang));
}

// Android's engine may cut off very long utterances, so long texts are read in
// pieces at sentence ends; short ones are read in one go.
function splitText(text, max = 180) {
  const t = String(text).trim();
  if (t.length <= max) return [t];
  const parts = [];
  for (const sentence of t.split(/(?<=[.!؟?؛\n])\s+/)) {
    let s = sentence.trim();
    while (s.length > max) {
      const cut = s.lastIndexOf(' ', max);
      const at = cut > 40 ? cut : max;
      parts.push(s.slice(0, at));
      s = s.slice(at).trim();
    }
    if (s) parts.push(s);
  }
  return parts;
}

export class Reader {
  constructor({ getSettings, onState, onSkip }) {
    this.getSettings = getSettings;
    this.onState = onState || (() => {});
    this.onSkip = onSkip || (() => {});
    this.queue = [];
    this.spoken = new Set();
    this.recent = []; // {text, t} for echo detection
    this.current = null;
    this.speaking = false;
    this.lastEnd = 0;
    this.keepAlive = null;
    this.maxBacklog = 3;
    if (ttsSupported()) speechSynthesis.onvoiceschanged = () => this.onState('voices');
  }

  voice() {
    const { voiceURI } = this.getSettings();
    const list = arabicVoices();
    return list.find((v) => v.voiceURI === voiceURI) || list.find((v) => /SA|AE|XA/i.test(v.lang)) || list[0] || null;
  }

  /** Queue a completed translation for automatic reading (once per id). */
  enqueue(id, text) {
    if (!ttsSupported() || !text || this.spoken.has(id) || this.queue.some((q) => q.id === id)) return;
    this.queue.push({ id, text, auto: true });
    while (this.queue.length > this.maxBacklog) {
      const old = this.queue.shift();
      this.spoken.add(old.id);
      this.onSkip(old.id);
    }
    this._next();
  }

  /** Read one translation now (play button): interrupts the current reading. */
  playNow(id, text) {
    if (!ttsSupported() || !text) return false;
    this.queue = this.queue.filter((q) => q.id !== id);
    this.queue.unshift({ id, text, auto: false });
    if (this.speaking) {
      this.current = null;
      speechSynthesis.cancel(); // onend/onerror of the cancelled one move on
      setTimeout(() => { if (!this.speaking) this._next(); }, 60);
    } else this._next();
    return true;
  }

  _next() {
    if (this.speaking || !this.queue.length) return;
    const item = this.queue.shift();
    this.spoken.add(item.id);
    const s = this.getSettings();
    const parts = splitText(item.text);
    const voice = this.voice();
    this.speaking = true;
    this.current = item;
    this._remember(item.text);
    this.onState('speaking', item.id);
    let i = 0;
    const speakPart = () => {
      if (this.current !== item) return this._done(item);
      if (i >= parts.length) return this._done(item);
      const u = new SpeechSynthesisUtterance(parts[i++]);
      u.lang = voice ? voice.lang : 'ar-SA';
      if (voice) u.voice = voice;
      u.rate = Math.max(0.5, Math.min(2, Number(s.rate) || 1));
      u.onend = speakPart;
      u.onerror = (e) => {
        if (e && e.error && e.error !== 'interrupted' && e.error !== 'canceled') this.onState('error', e.error);
        this._done(item);
      };
      speechSynthesis.speak(u);
    };
    // Chrome stops long speech after ~15 s unless nudged.
    clearInterval(this.keepAlive);
    this.keepAlive = setInterval(() => { if (speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 10000);
    speakPart();
  }

  _done(item) {
    if (!this.speaking) return;
    clearInterval(this.keepAlive);
    this.speaking = false;
    this.lastEnd = Date.now();
    if (this.current === item) this.current = null;
    this.onState('idle', item.id);
    setTimeout(() => this._next(), 120);
  }

  _remember(text) {
    const now = Date.now();
    this.recent.push({ text, t: now });
    this.recent = this.recent.filter((r) => now - r.t < 60000).slice(-6);
  }

  /** Arabic sentences read aloud in the last minute (to recognise echoes). */
  recentTexts() {
    const now = Date.now();
    return this.recent.filter((r) => now - r.t < 60000).map((r) => r.text);
  }

  /** True while reading, and for a short moment after. */
  busy(graceMs = 400) {
    return this.speaking || Date.now() - this.lastEnd < graceMs;
  }

  stop() {
    this.queue = [];
    this.current = null;
    clearInterval(this.keepAlive);
    if (ttsSupported()) speechSynthesis.cancel();
    this.speaking = false;
  }
}
