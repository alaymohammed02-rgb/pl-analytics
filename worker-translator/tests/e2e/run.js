// End-to-end tests in a real Chromium: a fake microphone plays generated audio
// files, our server runs in this process, and OpenAI is replaced by the local
// test double (tests/mock-openai.js). Run: npm run test:e2e
//
// What this proves: the browser captures audio, cuts passages, sends them,
// shows and reads results in order, survives going offline, handles errors.
// What it cannot prove: real recognition and translation quality (the test
// double answers from a script), real Android behaviour, real voices.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server.js';
import { createMockOpenAI } from '../mock-openai.js';
import { encodeWav } from '../../public/js/wav.js';
import { synth } from '../audio-synth.js';
import { _resetLimits } from '../../lib/ratelimit.js';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const OUT = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);

// ---- fixtures ----
function wavFile(name, plan) {
  const path = OUT + name + '.wav';
  writeFileSync(path, encodeWav(synth(plan, 48000), 48000));
  return path;
}
const talk = (n, voice = 1.4, gap = 1.6) => {
  const plan = [{ type: 'silence', sec: 1.2 }];
  for (let i = 0; i < n; i++) plan.push({ type: 'voice', sec: voice }, { type: 'silence', sec: gap });
  plan.push({ type: 'silence', sec: 1.5 });
  return plan;
};
const FILES = {
  five: wavFile('five', talk(5)),
  three: wavFile('three', talk(3)),
  long: wavFile('long', [{ type: 'silence', sec: 1 }, { type: 'voice', sec: 34 }, { type: 'silence', sec: 2 }]),
  offline: wavFile('offline', talk(4, 1.4, 2.6)),
};

const LINES = [
  { text: 'آپ نے سامان کہاں رکھا ہے؟', lang: 'ur', ar: 'أين وضعت الأغراض؟', name: 'الأردية' },
  { text: 'सामान गोदाम में रखा है', lang: 'hi', ar: 'الأغراض موضوعة في المستودع', name: 'الهندية' },
  { text: 'আমি কাল সকালে আসব', lang: 'bn', ar: 'سآتي غدًا صباحًا', name: 'البنغالية' },
  { text: 'Please bring the ladder', lang: 'en', ar: 'من فضلك أحضر السلّم', name: 'الإنجليزية' },
  { text: 'ٹھیک ہے، میں لاتا ہوں', lang: 'ur', ar: 'حسنًا، سأحضره', name: 'الأردية' },
];

// ---- harness ----
const mock = createMockOpenAI();
const results = [];
let base;

function resetMock() {
  const s = mock.state;
  s.requests.length = 0;
  s.transcripts.length = 0;
  s.defaultTranscript = null;
  s.fail = null;
  s.delayMs = 0;
  s.translations = {};
  for (const l of LINES) s.translations[l.text] = { translation_ar: l.ar, language: l.lang };
  process.env.OPENAI_API_KEY = 'test-key';
  delete process.env.APP_ACCESS_CODE;
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ_BASE_URL;
  _resetLimits();
}
const queueLines = (lines) => {
  for (const l of lines) mock.state.transcripts.push({ text: l.text, languages: [{ code: l.lang }], logprobs: [{ token: 'x', logprob: -0.05 }], usage: { type: 'duration', seconds: 1.4 } });
};

// speechSynthesis replaced by a recorder: lets the test check what would be read, and in what order.
const TTS_STUB = () => {
  const spoken = [];
  window.__spoken = spoken;
  const voices = [{ name: 'Test Arabic', lang: 'ar-SA', voiceURI: 'test-ar', default: true, localService: true }];
  const synth = {
    speaking: false, paused: false, pending: false, onvoiceschanged: null,
    getVoices: () => voices,
    speak(u) {
      synth.speaking = true;
      spoken.push({ text: u.text, lang: u.lang, rate: u.rate, t: Date.now() });
      setTimeout(() => { synth.speaking = false; u.onend && u.onend({}); }, 300);
    },
    cancel() { synth.speaking = false; },
    pause() {}, resume() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
};

async function launch(audioFile, { deny = false } = {}) {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (!deny) args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audioFile}%noloop`);
  const browser = await chromium.launch({ args });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar', ...(deny ? {} : { permissions: ['microphone'] }) });
  await context.addInitScript(TTS_STUB);
  // Headless Chromium cannot show a permission prompt (it answers NotSupportedError), so the
  // denial is simulated with the exact error a real browser gives when the user refuses.
  if (deny) await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return { browser, context, page, errors };
}

async function open(page, settings) {
  if (settings) {
    await page.goto(base + '/manifest.webmanifest');
    await page.evaluate((s) => localStorage.setItem('wt_settings_v1', JSON.stringify(s)), settings);
  }
  await page.goto(base + '/');
  await page.waitForFunction(() => window.__wt && document.getElementById('stServer').textContent !== '—');
}

async function start(page) {
  await page.click('#btnStart');
  await page.waitForSelector('#dlgConsent[open]');
  await page.check('#consentChk');
  await page.click('#consentOk');
}

const items = (page) => page.evaluate(() => [...window.__wt.pipeline.items.values()].sort((a, b) => a.seq - b.seq || a.sub - b.sub)
  .map(({ id, seq, sub, state, lang, original, arabic, speaker, uncertain, note, overlap, error, t, langSource }) => ({ id, seq, sub, state, lang, original, arabic, speaker, uncertain, note, overlap, error, t, langSource })));
const waitItems = (page, pred, timeout = 40000) => page.waitForFunction(pred, null, { timeout, polling: 250 });

async function scenario(name, fn) {
  if (only.length && !only.some((o) => name.toLowerCase().includes(o.toLowerCase()))) return;
  resetMock();
  const t0 = Date.now();
  const checks = [];
  const check = (ok, what) => { checks.push({ ok: !!ok, what }); if (!ok) console.log('   ✗', what); };
  try {
    await fn(check);
  } catch (err) {
    checks.push({ ok: false, what: 'exception: ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err) });
  }
  const ok = checks.length > 0 && checks.every((c) => c.ok);
  results.push({ name, ok, checks, sec: ((Date.now() - t0) / 1000).toFixed(1) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${checks.filter((c) => c.ok).length}/${checks.length} checks, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  for (const c of checks) if (!c.ok) console.log('      failed:', c.what);
}

const noErrors = (errors) => errors.filter((e) => !/Failed to load resource/.test(e));

// ---- scenarios ----
async function main() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}`;
  process.env.OPENAI_BASE_URL = await mock.listen();

  await scenario('S1-S3 + S9: Urdu, Hindi, Bengali, English, Urdu in one session; read aloud in order; history', async (check) => {
    queueLines(LINES);
    const { browser, page, errors } = await launch(FILES.five);
    await open(page);
    await start(page);
    await page.waitForFunction(() => document.getElementById('status').dataset.s === 'live', null, { timeout: 10000 });
    check(await page.isVisible('#btnStop'), 'stop button visible while listening');
    check((await page.textContent('#statusText')) === 'يستمع', 'status says listening only when audio arrives');
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 5);
    await page.waitForTimeout(800);
    const its = await items(page);
    check(its.length === 5, `5 passages (got ${its.length})`);
    LINES.forEach((l, i) => {
      check(its[i] && its[i].original === l.text && its[i].arabic === l.ar, `passage ${i + 1} original + Arabic in order`);
      check(its[i] && its[i].lang === l.lang && its[i].langSource === 'recognizer', `passage ${i + 1} language ${l.lang} from the recogniser`);
    });
    const cards = await page.$$eval('#feed .card', (cs) => cs.map((c) => ({ chip: c.querySelector('.chip')?.textContent, ar: c.querySelector('.ar')?.textContent, orig: c.querySelector('.orig')?.textContent, low: !!c.querySelector('.badge.low'), time: c.querySelector('time')?.textContent, play: !!c.querySelector('.play') })));
    check(cards.length === 5 && cards.every((c, i) => c.chip === LINES[i].name && c.ar === LINES[i].ar && c.orig === LINES[i].text), 'cards show language, original and Arabic in order');
    check(cards[2].low && !cards[0].low, 'Bengali marked "lower accuracy expected", Urdu not');
    check(cards.every((c) => /^\d\d:\d\d:\d\d$/.test(c.time) && c.play), 'every card has a timestamp and a play button');
    await page.waitForFunction(() => window.__spoken.length >= 5, null, { timeout: 15000 });
    const spoken = await page.evaluate(() => window.__spoken.map((s) => s.text));
    check(JSON.stringify(spoken) === JSON.stringify(LINES.map((l) => l.ar)), "each translation read aloud once, in order: " + JSON.stringify(spoken));
    const reqs = mock.state.requests.filter((r) => r.path === '/audio/transcriptions');
    check(reqs.length === 5, `5 transcription requests, no duplicates (got ${reqs.length})`);
    check(reqs.every((r) => r.form.file && r.form.file.size > 40000 && r.form.file.size < 120000), 'each request holds one passage of audio, silence not sent');
    await page.screenshot({ path: OUT + 'live-390.png', fullPage: false });
    await page.click('.card .play');
    await page.waitForTimeout(400);
    const spoken2 = await page.evaluate(() => window.__spoken.length);
    check(spoken2 === 6, 'play button reads a translation again on request');
    await page.click('#btnStop');
    check(await page.isVisible('#btnStart'), 'stop returns to the start button');
    check((await page.textContent('#statusText')) === 'متوقف', 'status says stopped');
    await page.waitForTimeout(1200);
    await page.click('[data-go="history"]');
    await page.waitForSelector('.sess');
    check((await page.$$('.sess')).length === 1, 'history lists the session');
    const sessText = await page.textContent('.sess');
    check(sessText.includes('5 مقطع') && sessText.includes('الأردية') && sessText.includes('البنغالية'), 'history shows count and languages');
    await page.fill('#histSearch', 'الأغراض');
    await page.waitForTimeout(300);
    check((await page.$$('.sess mark')).length >= 1, 'search highlights a match');
    await page.fill('#histSearch', 'zzzz');
    await page.waitForTimeout(300);
    check((await page.$$('.sess')).length === 0, 'search with no match shows nothing');
    await page.fill('#histSearch', '');
    await page.waitForTimeout(300);
    await page.click('.sess');
    await page.waitForSelector('#histFeed .card');
    check((await page.$$('#histFeed .card')).length === 5, 'session detail shows all 5 segments');
    await page.screenshot({ path: OUT + 'history-390.png' });
    await page.click('#histDelete');
    await page.click('#confirmYes');
    await page.waitForTimeout(400);
    check((await page.$$('.sess')).length === 0, 'session deleted');
    check(noErrors(errors).length === 0, 'no page errors: ' + noErrors(errors).join(' / '));
    await page.click('[data-go="langs"]');
    await page.waitForTimeout(400);
    await page.screenshot({ path: OUT + 'languages-390.png', fullPage: true });
    await page.click('[data-go="settings"]');
    await page.waitForTimeout(400);
    await page.screenshot({ path: OUT + 'settings-390.png', fullPage: true });
    await browser.close();
  });

  await scenario('S10: reading aloud off; text translation continues', async (check) => {
    queueLines(LINES.slice(0, 3));
    const { browser, page, errors } = await launch(FILES.three);
    await open(page, { autoSpeak: false });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 3);
    await page.waitForTimeout(1000);
    check((await page.evaluate(() => window.__spoken.length)) === 0, 'nothing read aloud');
    check((await page.$$('#feed .card .ar')).length === 3, 'three Arabic translations shown');
    check(noErrors(errors).length === 0, 'no page errors');
    await browser.close();
  });

  await scenario('S4-S5: several speakers, alternating languages (speaker separation on)', async (check) => {
    const seg = (speaker, start, end, text) => ({ id: String(start), type: 'transcript.text.segment', speaker, start, end, text });
    mock.state.transcripts.push(
      { text: '', task: 'transcribe', duration: 1.6, segments: [seg('A', 0, 0.9, LINES[0].text), seg('B', 0.8, 1.6, LINES[1].text)] },
      { text: '', task: 'transcribe', duration: 1.6, segments: [seg('S2', 0, 0.7, LINES[3].text), seg('S1', 0.9, 1.6, LINES[4].text)] },
      { text: '', task: 'transcribe', duration: 1.6, segments: [seg('C', 0, 1.5, LINES[2].text)] },
    );
    const { browser, page, errors } = await launch(FILES.three, {});
    await open(page, { diarize: true, autoSpeak: false });
    // Make segments long enough to become speaker references: the test double's times are short, so stretch them.
    await page.evaluate(() => {
      const orig = window.__wt.pipeline._speakers.bind(window.__wt.pipeline);
      window.__wt.pipeline._speakers = (p, segs) => orig(p, segs.map((s) => ({ ...s, start: s.start * 0.5, end: s.start * 0.5 + Math.max(2, (s.end - s.start)) })));
    });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 5);
    const its = await items(page);
    check(its.length === 5, `5 speaker segments (got ${its.length})`);
    check(its[0].speaker === '1' && its[1].speaker === '2', 'first two voices labelled speaker 1 and speaker 2');
    check(its[2].speaker === '2' && its[3].speaker === '1', 'later passage keeps the same labels (S2, S1)');
    check(its[4].speaker === '3', 'a new voice gets a new label');
    check(its[0].langSource === 'translator' && its[0].lang === 'ur' && its[1].lang === 'hi' && its[2].lang === 'en', 'languages identified per segment');
    const chips = await page.$$eval('#feed .chip.spk', (cs) => cs.map((c) => c.textContent));
    check(chips[0] === 'متحدث 1' && chips[1] === 'متحدث 2', 'speaker chips shown');
    const tr = mock.state.requests.filter((r) => r.path === '/audio/transcriptions');
    check(tr[0].form.model === 'gpt-4o-transcribe-diarize' && tr[0].form.response_format === 'diarized_json', 'diarization model used');
    check(!tr[0].form['known_speaker_names[]'] && [].concat(tr[1].form['known_speaker_names[]']).join(',') === 'S1,S2', 'speaker references sent from the second passage on');
    check(noErrors(errors).length === 0, 'no page errors');
    await page.screenshot({ path: OUT + 'speakers-390.png' });
    await browser.close();
  });

  await scenario('Overlapping voices are flagged as less reliable', async (check) => {
    const seg = (speaker, start, end, text) => ({ id: String(start), type: 'transcript.text.segment', speaker, start, end, text });
    mock.state.transcripts.push({ text: '', task: 'transcribe', duration: 3, segments: [seg('A', 0, 2.2, LINES[0].text), seg('B', 1.5, 3, LINES[1].text)] });
    const { browser, page } = await launch(FILES.three);
    await open(page, { diarize: true, autoSpeak: false });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 2);
    const its = await items(page);
    check(its[0].overlap && its[1].overlap && its[0].uncertain, 'both segments marked overlapping and uncertain');
    check((await page.textContent('#feed .card .note')).includes('أصوات متداخلة'), 'card says voices overlapped');
    await browser.close();
  });

  await scenario('S6: several minutes style continuous speech is cut into ordered passages', async (check) => {
    mock.state.defaultTranscript = { text: 'Please bring the ladder', languages: [{ code: 'en' }] };
    const { browser, page, errors } = await launch(FILES.long);
    await open(page, { autoSpeak: false });
    await start(page);
    await page.waitForTimeout(36000);
    await page.click('#btnStop');
    await waitItems(page, () => window.__wt.pipeline.pendingCount() === 0, 30000);
    const its = await items(page);
    check(its.length >= 3, `34 s of speech gave ${its.length} passages (>= 3)`);
    check(its.every((i) => i.state === 'done'), 'all passages translated');
    check(its.every((x, i) => i === 0 || x.t > its[i - 1].t), 'passages in time order');
    const passages = await page.evaluate(() => window.__wt.pipeline.passages.map((p) => ({ dur: p.dur, forced: p.forced })));
    const total = passages.reduce((s, p) => s + p.dur, 0);
    check(total >= 33 && total <= 37, `audio sent covers the speech: ${total.toFixed(1)} s`);
    check(passages.slice(0, -1).every((p) => p.forced && p.dur <= 15.1), 'long speech cut at most every 15 s');
    check(noErrors(errors).length === 0, 'no page errors');
    await browser.close();
  });

  await scenario('S7: internet drops during a session, then returns', async (check) => {
    queueLines(LINES.slice(0, 4));
    const { browser, context, page, errors } = await launch(FILES.offline);
    await open(page, { autoSpeak: true });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 1);
    await context.setOffline(true);
    await page.waitForTimeout(300);
    check(await page.isVisible('#banner') && (await page.textContent('#bannerText')).includes('لا يوجد اتصال'), 'offline banner shown');
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].some((i) => i.state === 'waiting'), 15000);
    const waitingCard = await page.$('#feed .card.state-waiting');
    check(!!waitingCard, 'a passage waits for the connection (dashed card)');
    check((await page.textContent('#statusText')) === 'يستمع', 'still listening while offline');
    await page.waitForTimeout(5000);
    await context.setOffline(false);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 4, 30000);
    const its = await items(page);
    check(its.length === 4 && its.every((x, i) => x.arabic === LINES[i].ar), 'every passage translated after reconnection, in order');
    const tr = mock.state.requests.filter((r) => r.path === '/audio/transcriptions').length;
    check(tr === 4, `no duplicate requests after reconnection (${tr})`);
    await page.waitForFunction(() => window.__spoken.length >= 4, null, { timeout: 10000 });
    check(JSON.stringify(await page.evaluate(() => window.__spoken.map((s) => s.text))) === JSON.stringify(LINES.slice(0, 4).map((l) => l.ar)), 'read aloud in order after reconnection');
    check(noErrors(errors).length === 0, 'no page errors: ' + noErrors(errors).join(' / '));
    await browser.close();
  });

  await scenario('S8: microphone permission denied (simulated refusal)', async (check) => {
    const { browser, page } = await launch(null, { deny: true });
    await open(page);
    await start(page);
    await page.waitForSelector('#banner:not([hidden])', { timeout: 10000 });
    const text = await page.textContent('#bannerText');
    check(text.includes('رُفض إذن الميكروفون'), 'clear message: permission denied, with how to allow it: ' + text);
    check(await page.isVisible('#btnStart'), 'back to the start button');
    check((await page.textContent('#statusText')) === 'متوقف', 'does not claim to be listening');
    await page.screenshot({ path: OUT + 'denied-390.png' });
    await browser.close();
  });

  await scenario('Pause, resume, and the microphone taken by a call', async (check) => {
    queueLines(LINES);
    const { browser, page, errors } = await launch(FILES.five);
    await open(page, { autoSpeak: false });
    await start(page);
    await page.waitForFunction(() => document.getElementById('status').dataset.s === 'live', null, { timeout: 10000 });
    await page.click('#btnPause');
    check((await page.textContent('#statusText')) === 'متوقف مؤقتًا', 'pause: status says paused');
    check(await page.evaluate(() => window.__wt.mic.stream === null), 'pause releases the microphone');
    await page.click('#btnPause');
    await page.waitForFunction(() => document.getElementById('status').dataset.s === 'live', null, { timeout: 10000 });
    check(true, 'resume: listening again');
    await page.evaluate(() => window.__wt.mic.stream.getAudioTracks()[0].dispatchEvent(new Event('mute')));
    await page.waitForTimeout(100);
    check((await page.textContent('#statusText')) === 'الميكروفون موقوف', 'muted by the system (call): status says so');
    check(!(await page.isVisible('#recDot')), 'no "listening" dot while muted');
    await page.evaluate(() => window.__wt.mic.stream.getAudioTracks()[0].dispatchEvent(new Event('unmute')));
    await page.waitForTimeout(100);
    check((await page.textContent('#statusText')) === 'يستمع', 'unmuted: listening again');
    await page.evaluate(() => window.__wt.mic.stream.getAudioTracks()[0].dispatchEvent(new Event('ended')));
    await page.waitForTimeout(200);
    check((await page.textContent('#bannerText')).includes('انقطع الميكروفون'), 'microphone lost: banner explains, offers to continue');
    check((await page.textContent('#statusText')) === 'متوقف مؤقتًا', 'microphone lost: not claiming to listen');
    check(noErrors(errors).length === 0, 'no page errors');
    await browser.close();
  });

  await scenario('Errors: wrong API key stops listening and shows why; nothing invented', async (check) => {
    process.env.OPENAI_API_KEY = 'wrong-key';
    const { browser, page } = await launch(FILES.three);
    await open(page);
    await start(page);
    await page.waitForSelector('#banner:not([hidden])', { timeout: 20000 });
    check((await page.textContent('#bannerText')).includes('رفضت OpenAI مفتاح'), 'banner explains the key was refused');
    await page.waitForTimeout(300);
    check((await page.textContent('#statusText')) === 'متوقف مؤقتًا', 'listening paused');
    check((await page.$$('#feed .card .ar')).length === 0, 'no translation shown');
    await browser.close();
  });

  await scenario('Errors: quota exceeded and a failed translation', async (check) => {
    queueLines(LINES.slice(0, 2));
    mock.state.fail = { path: '/chat/completions', status: 400, body: { error: { message: 'bad thing', code: 'invalid_request_error' } }, times: 1 };
    const { browser, page } = await launch(FILES.three);
    await open(page, { autoSpeak: false });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].some((i) => i.state === 'error'));
    const errCard = await page.$('#feed .card.state-error');
    check(!!errCard && (await errCard.textContent()).includes('لم تُعرض أي ترجمة'), 'failed translation shown as an error, no text invented');
    check(!!(await page.$('#feed .card.state-error .retry')), 'retry button offered');
    await page.click('#feed .card.state-error .retry');
    await waitItems(page, () => window.__wt.pipeline.items.get(window.__wt.pipeline.prefix + '-0').state === 'done');
    check(true, 'retry succeeds');
    mock.state.fail = { status: 429, body: { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }, times: -1 };
    await page.waitForSelector('#banner:not([hidden])', { timeout: 20000 });
    check((await page.textContent('#bannerText')).includes('نفد رصيد'), 'quota banner');
    await browser.close();
  });

  await scenario('Access code required on the server', async (check) => {
    process.env.APP_ACCESS_CODE = 'quiet river nine';
    queueLines(LINES.slice(0, 3));
    const { browser, page } = await launch(FILES.three);
    await open(page, { autoSpeak: false });
    await page.click('#btnStart');
    await page.waitForSelector('#dlgCode[open]');
    check(true, 'asks for the access code before listening');
    await page.fill('#codeInput', 'wrong');
    await page.click('#codeSave');
    await page.waitForFunction(() => document.getElementById('codeMsg').textContent.includes('غير صحيح'));
    check(true, 'wrong code refused');
    await page.fill('#codeInput', 'quiet river nine');
    await page.click('#codeSave');
    await page.waitForFunction(() => !document.getElementById('dlgCode').open, null, { timeout: 5000 });
    check((await page.textContent('#stApi')).includes('المفتاح يعمل'), 'connection check passes');
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => i.state === 'done').length >= 3);
    check(true, 'translations work with the code');
    await browser.close();
  });

  await scenario('Server without an OpenAI key: refuses to start, says why', async (check) => {
    process.env.OPENAI_API_KEY = '';
    const { browser, page } = await launch(FILES.three);
    await open(page);
    await page.click('#btnStart');
    await page.waitForTimeout(500);
    check((await page.textContent('#bannerText')).includes('OPENAI_API_KEY'), 'banner names the missing key');
    check(!(await page.isVisible('#dlgConsent[open]')) && (await page.textContent('#statusText')) === 'متوقف', 'never starts listening');
    await browser.close();
  });

  await scenario('Manual language, disabled language and unclear speech', async (check) => {
    mock.state.transcripts.push(
      { text: LINES[1].text, languages: [{ code: 'hi' }] },
      { text: 'ta ta ta', languages: [{ code: 'ta' }] },
      { text: 'Thanks for watching', languages: [{ code: 'en' }] },
    );
    mock.state.translations['Thanks for watching'] = { intelligible: false, language: 'en' };
    const { browser, page } = await launch(FILES.three);
    const en = { ur: true, hi: true, bn: true, en: true, ne: true, ml: true, ta: false, pa: true, tl: true, id: true, ar: true };
    await open(page, { autoSpeak: false, enabled: en });
    await start(page);
    await waitItems(page, () => [...window.__wt.pipeline.items.values()].filter((i) => ['done', 'disabled', 'unclear'].includes(i.state)).length >= 3);
    const its = await items(page);
    check(its[0].state === 'done', 'Hindi translated');
    check(its[1].state === 'disabled' && !its[1].arabic, 'Tamil disabled: shown, not translated, no translation request');
    check(its[2].state === 'unclear' && !its[2].arabic, 'subtitle-like artefact marked unclear, not translated');
    const tl = mock.state.requests.filter((r) => r.path === '/chat/completions');
    check(tl.length === 2, `translation requested only for Hindi and the artefact (${tl.length})`);
    await page.click('#btnStop');
    await page.click('[data-go="langs"]');
    await page.check('#modeList input[value="bn"]');
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem('wt_settings_v1')).mode);
    check(s === 'bn', 'manual language saved');
    await browser.close();
  });

  await scenario('Groq free plan: translates, says Groq, stops cleanly at the daily limit', async (check) => {
    process.env.GROQ_API_KEY = 'test-key';
    process.env.GROQ_BASE_URL = process.env.OPENAI_BASE_URL;
    mock.state.transcripts.push({ text: LINES[0].text, language: 'Urdu', segments: [{ text: LINES[0].text, avg_logprob: -0.1, no_speech_prob: 0.01, compression_ratio: 1.1 }] });
    const limit = { status: 429, body: { error: { code: 'rate_limit_exceeded', message: 'Rate limit reached on requests per day (RPD). Please try again in 14m24s. See /settings/billing' } } };
    for (let i = 0; i < 6; i++) mock.state.transcripts.push({ __error: limit });
    const { browser, page, errors } = await launch(FILES.five);
    await open(page, { autoSpeak: false });
    await start(page);
    await page.waitForSelector('#banner:not([hidden])', { timeout: 30000 });
    const banner = await page.textContent('#bannerText');
    check(banner.includes('الخطة المجانية في Groq') && !banner.includes('نفد رصيد'), 'daily limit explained, not "no balance": ' + banner);
    await page.waitForTimeout(1500);
    const its = await items(page);
    check(its[0].state === 'done' && its[0].arabic === LINES[0].ar && its[0].lang === 'ur', 'first passage translated through Groq request shapes');
    check(its.length > 1 && its.slice(1).every((i) => i.state === 'waiting'), 'the rest wait: ' + its.map((i) => i.state).join(','));
    check((await page.$$('#feed .spinner')).length === 0, 'no card keeps spinning');
    await page.screenshot({ path: OUT + 'groq-limit.png' });
    await page.click('#btnStop');
    await page.click('[data-go="settings"]');
    check((await page.textContent('dt.ai-name')) === 'Groq', 'settings name Groq');
    check(await page.isDisabled('[data-set="diarize"]'), 'speaker separation unavailable');
    check(noErrors(errors).length === 0, 'no page errors: ' + noErrors(errors).join(' / '));
    await browser.close();
  });

  await server.close();
  await mock.close();
  const failed = results.filter((r) => !r.ok);
  writeFileSync(OUT + 'results.json', JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
