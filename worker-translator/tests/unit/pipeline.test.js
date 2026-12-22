// The processing queue, driven by a fake API whose answers arrive out of order.
import test from 'node:test';
import assert from 'node:assert/strict';

const listeners = {};
globalThis.window = {
  addEventListener: (t, f, o) => { (listeners[t] ||= []).push({ f, once: o && o.once }); },
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
const fire = (t) => { const l = listeners[t] || []; listeners[t] = l.filter((x) => !x.once); l.forEach((x) => x.f()); };
globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');

const { Pipeline } = await import('../../public/js/pipeline.js');
const { DEFAULT_SETTINGS } = await import('../../public/js/store.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settings = (over = {}) => ({ ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled }, ...over });
const passage = (sec = 1) => ({ samples: new Float32Array(16000 * sec).fill(0.1), sampleRate: 16000, wallStart: Date.now() });

function fakeApi({ texts, delays = [], fail = {} }) {
  let n = 0;
  const calls = { transcribe: 0, translate: 0 };
  return {
    calls,
    async transcribe() {
      const i = n++;
      calls.transcribe++;
      await sleep(delays[i] || 5);
      if (fail[i] && fail[i].count-- > 0) throw fail[i].err;
      const t = texts[i];
      return { text: t.text, languages: [t.lang], confidence: t.conf ?? 0.9, usage: { audioSeconds: 1 } };
    },
    async translate({ items }) {
      calls.translate++;
      await sleep(3);
      return { items: items.map((x) => ({ id: x.id, ok: true, language: x.detected, intelligible: true, echo: false, uncertain: false, note: '', arabic: 'AR:' + x.text })), usage: { inputTokens: 10, outputTokens: 5 } };
    },
  };
}

function fakeReader() {
  const spoken = [];
  return { spoken, enqueue: (id, t) => spoken.push(t), recentTexts: () => [] };
}

async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await sleep(10); }
}

test('results keep speech order when the network answers out of order; read aloud in order, once', async () => {
  const api = fakeApi({ texts: [{ text: 'one', lang: 'en' }, { text: 'two', lang: 'ur' }, { text: 'three', lang: 'hi' }], delays: [120, 10, 40] });
  const reader = fakeReader();
  const s = settings();
  const p = new Pipeline({ api, getSettings: () => s, reader });
  p.reset('a');
  p.addPassage(passage()); p.addPassage(passage()); p.addPassage(passage());
  await until(() => [...p.items.values()].every((i) => i.state === 'done'));
  assert.deepEqual([...p.items.values()].sort((x, y) => x.seq - y.seq).map((i) => i.arabic), ['AR:one', 'AR:two', 'AR:three']);
  assert.deepEqual(reader.spoken, ['AR:one', 'AR:two', 'AR:three']);
  assert.equal(api.calls.transcribe, 3);
  assert.equal(p.usage.audioSeconds, 3);
});

test('retryable errors are retried with back-off; a fatal one halts and resumes later without duplicates', async () => {
  const api = fakeApi({
    texts: [{ text: 'a', lang: 'en' }, { text: 'b', lang: 'en' }],
    fail: { 0: { count: 1, err: Object.assign(new Error('busy'), { code: 'rate_limited', retryable: true }) } },
  });
  const s = settings({ autoSpeak: false });
  const statuses = [];
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader(), onStatus: (x) => statuses.push(x) });
  p.reset('b');
  p.addPassage(passage());
  await until(() => p.items.get('b-0').state === 'done', 4000);
  assert.equal(api.calls.transcribe, 2); // one failure + one success

  api.transcribe = async () => { throw Object.assign(new Error('quota'), { code: 'quota_exceeded', retryable: false }); };
  p.addPassage(passage());
  await until(() => p.halted === 'quota_exceeded');
  assert.equal(p.items.get('b-1').state, 'waiting');
  assert.ok(statuses.some((x) => x.halted === 'quota_exceeded'));
  let n = 0;
  api.transcribe = async () => { n++; return { text: 'b', languages: ['en'], usage: { audioSeconds: 1 } }; };
  p.resume();
  await until(() => p.items.get('b-1').state === 'done');
  assert.equal(n, 1);
});

test('offline: waits, then sends when the connection returns', async () => {
  let online = false;
  const api = fakeApi({ texts: [{ text: 'x', lang: 'en' }] });
  const real = api.transcribe;
  api.transcribe = async (...a) => { if (!online) throw Object.assign(new Error('net'), { code: 'network', retryable: true }); return real(...a); };
  const s = settings({ autoSpeak: false });
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader() });
  p.reset('c');
  navigator.onLine = false;
  p.addPassage(passage());
  await until(() => p.items.get('c-0').state === 'waiting');
  online = true;
  navigator.onLine = true;
  fire('online');
  await until(() => p.items.get('c-0').state === 'done');
});

test('Arabic speech is shown as is (no translation call); echoes of our own voice are dropped', async () => {
  const api = fakeApi({ texts: [{ text: 'وين الأغراض', lang: 'ar' }, { text: 'أين وضعت الأغراض', lang: 'ar' }] });
  const reader = { ...fakeReader(), recentTexts: () => ['أين وضعت الأغراض؟'] };
  const s = settings();
  const p = new Pipeline({ api, getSettings: () => s, reader });
  p.reset('d');
  p.addPassage(passage()); p.addPassage(passage());
  await until(() => ['d-0', 'd-1'].every((id) => ['done', 'dropped'].includes(p.items.get(id).state)));
  assert.equal(p.items.get('d-0').state, 'done');
  assert.equal(p.items.get('d-0').arabic, 'وين الأغراض');
  assert.equal(p.items.get('d-1').state, 'dropped');
  assert.equal(api.calls.translate, 0);
  assert.deepEqual(reader.spoken, []); // Arabic speech is not read back
});

test('low recogniser confidence marks the translation uncertain (and says why)', async () => {
  const api = fakeApi({ texts: [{ text: 'mumble', lang: 'en', conf: 0.3 }] });
  const s = settings({ autoSpeak: false });
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader() });
  p.reset('e');
  p.addPassage(passage());
  await until(() => p.items.get('e-0').state === 'done');
  assert.equal(p.items.get('e-0').uncertain, true);
  assert.match(p.items.get('e-0').note, /ثقة التعرّف/);
});

test('a new session ignores late results of the previous one', async () => {
  const api = fakeApi({ texts: [{ text: 'old', lang: 'en' }, { text: 'new', lang: 'en' }], delays: [150, 5] });
  const shown = [];
  const s = settings({ autoSpeak: false });
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader(), onItem: (it) => shown.push(it.id) });
  p.reset('old');
  p.addPassage(passage());
  await sleep(20);
  p.reset('new');
  p.addPassage(passage());
  await sleep(300);
  assert.equal(p.items.get('new-0').state, 'done');
  assert.ok(!p.items.has('old-0'));
  assert.ok(shown.filter((id) => id.startsWith('old-')).length === 1); // only its first "processing" card, before the reset
});

test('offline buffer is capped at 5 minutes of audio; older passages are dropped with a reason', async () => {
  const api = { transcribe: () => new Promise(() => {}), translate: async () => ({ items: [] }) };
  const s = settings({ autoSpeak: false });
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader() });
  p.reset('f');
  for (let i = 0; i < 25; i++) p.addPassage(passage(15)); // 2 in flight + 23 queued x 15 s
  const dropped = [...p.items.values()].filter((i) => i.state === 'error' && i.error.code === 'dropped_offline');
  assert.ok(dropped.length >= 2, `dropped ${dropped.length}`);
  const queued = p.passages.filter((x) => x.state === 'queued').reduce((t, x) => t + x.dur, 0);
  assert.ok(queued <= 300);
});

test('asked to wait by a free plan: waits, then translates; a daily limit stops with no card left spinning', async () => {
  const slow = Object.assign(new Error('slow down'), { code: 'rate_limited', retryable: true, retryAfter: 0.05 });
  const api = fakeApi({ texts: [{ text: 'one', lang: 'en' }, { text: 'one', lang: 'en' }], fail: { 0: { count: 1, err: slow } } });
  api.transcribe = (() => { let n = 0; return async () => { if (n++ === 0) throw slow; return { text: 'one', languages: ['en'], usage: {} }; }; })();
  const s = settings();
  const p = new Pipeline({ api, getSettings: () => s, reader: fakeReader() });
  p.reset('w');
  p.addPassage(passage());
  await until(() => [...p.items.values()].every((i) => i.state === 'done'));

  const stop = Object.assign(new Error('daily limit'), { code: 'free_limit' });
  p.api = { transcribe: async () => { await sleep(10); throw stop; }, translate: api.translate };
  p.reset('d');
  p.addPassage(passage()); p.addPassage(passage()); p.addPassage(passage());
  await until(() => p.halted === 'free_limit');
  p.addPassage(passage());
  await sleep(40);
  assert.deepEqual([...p.items.values()].map((i) => i.state), ['waiting', 'waiting', 'waiting', 'waiting']);
});

test('Tigrinya chosen, Amharic heard: the card carries the language that was heard', async () => {
  const sent = [];
  const api = {
    async transcribe() { return { text: 'ሰላም', languages: ['am'], engine: 'ethio', confidence: null }; },
    async translate({ items }) { sent.push(...items); return { items: items.map((x) => ({ id: x.id, ok: true, language: x.detected, intelligible: true, arabic: 'سلام' })) }; },
  };
  const p = new Pipeline({ api, getSettings: () => settings({ mode: 'ti' }), reader: fakeReader() });
  p.reset('t');
  const id = p.addPassage(passage());
  await until(() => p.items.get(id).state === 'done');
  assert.equal(p.items.get(id).lang, 'am');
  assert.equal(sent[0].detected, 'am');
});
