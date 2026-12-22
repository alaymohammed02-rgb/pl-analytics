import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockOpenAI } from '../mock-openai.js';
import { encodeWav } from '../../public/js/wav.js';
import { synth } from '../audio-synth.js';
import { _resetLimits } from '../../lib/ratelimit.js';
import * as health from '../../api/health.js';
import * as check from '../../api/check.js';
import * as transcribe from '../../api/transcribe.js';
import * as translate from '../../api/translate.js';

const mock = createMockOpenAI();
before(async () => { process.env.OPENAI_BASE_URL = await mock.listen(); });
after(() => mock.close());
beforeEach(() => {
  process.env.OPENAI_API_KEY = 'test-key';
  delete process.env.APP_ACCESS_CODE;
  delete process.env.VERCEL;
  delete process.env.TRANSCRIBE_MODEL;
  delete process.env.TRANSLATE_REASONING;
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ_BASE_URL;
  delete process.env.AI_PROVIDER;
  delete process.env.HF_TOKEN;
  delete process.env.HF_SPACE_URL;
  mock.state.requests.length = 0;
  mock.state.transcripts.length = 0;
  mock.state.fail = null;
  mock.state.rejectReasoning = false;
  _resetLimits();
});

const wav = () => encodeWav(synth([{ type: 'voice', sec: 1.2 }]), 16000);
function audioReq(fields = {}, { host = 'localhost', headers = {}, file = wav() } = {}) {
  const fd = new FormData();
  if (file) fd.append('audio', new Blob([file], { type: 'audio/wav' }), 'speech.wav');
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new Request(`http://${host}/api/transcribe`, { method: 'POST', body: fd, headers });
}
const jsonReq = (path, body, { host = 'localhost', headers = {} } = {}) =>
  new Request(`http://${host}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });

test('health reports configuration without secrets', async () => {
  const r = await health.GET(new Request('http://localhost/api/health'));
  const j = await r.json();
  assert.equal(j.configured, true);
  assert.equal(j.accessCodeRequired, false);
  assert.ok(!JSON.stringify(j).includes('test-key'));
  process.env.VERCEL = '1';
  const j2 = await (await health.GET(new Request('https://x.vercel.app/api/health'))).json();
  assert.equal(j2.accessCodeRequired, true);
});

test('transcribe: sends gpt-transcribe with logprobs, returns languages and confidence', async () => {
  mock.state.transcripts.push({ text: 'آپ نے سامان کہاں رکھا ہے؟', languages: [{ code: 'ur' }], logprobs: [{ token: 'a', logprob: -0.1 }, { token: 'b', logprob: -0.3 }], usage: { type: 'duration', seconds: 1.2 } });
  const r = await transcribe.POST(audioReq({ hints: 'ur,hi' }));
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.text, 'آپ نے سامان کہاں رکھا ہے؟');
  assert.deepEqual(j.languages, ['ur']);
  assert.ok(Math.abs(j.confidence - Math.exp(-0.2)) < 1e-9);
  const sent = mock.state.requests.at(-1);
  assert.equal(sent.path, '/audio/transcriptions');
  assert.equal(sent.auth, 'Bearer test-key');
  assert.equal(sent.form.model, 'gpt-transcribe');
  assert.equal(sent.form.response_format, 'json');
  assert.equal(sent.form['include[]'], 'logprobs');
  assert.deepEqual(sent.form['languages[]'], ['ur', 'hi']);
  assert.equal(sent.form.file.type, 'audio/wav');
  assert.equal(sent.form.language, undefined);
});

test('transcribe: a manual language is the only language hint; legacy models get `language`', async () => {
  mock.state.transcripts.push({ text: 'x' });
  await transcribe.POST(audioReq({ language: 'bn', hints: 'ur' }));
  assert.equal(mock.state.requests.at(-1).form['languages[]'], 'bn');
  process.env.TRANSCRIBE_MODEL = 'gpt-4o-transcribe';
  mock.state.transcripts.push({ text: 'x' });
  await transcribe.POST(audioReq({ language: 'bn' }));
  const f = mock.state.requests.at(-1).form;
  assert.equal(f.language, 'bn');
  assert.equal(f['languages[]'], undefined);
});

test('transcribe: diarization sends diarized_json and speaker references, returns segments', async () => {
  mock.state.transcripts.push({ text: 'a b', duration: 3, task: 'transcribe', segments: [
    { id: '1', type: 'transcript.text.segment', speaker: 'S1', start: 0, end: 1.4, text: ' kya hua ' },
    { id: '2', type: 'transcript.text.segment', speaker: 'B', start: 1.2, end: 3, text: 'kuch nahi' },
  ] });
  const ref = 'data:audio/wav;base64,' + Buffer.from(wav()).toString('base64');
  const r = await transcribe.POST(audioReq({ diarize: '1', refs: JSON.stringify([{ name: 'S1', dataUrl: ref }]) }));
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.deepEqual(j.segments.map((s) => s.speaker), ['S1', 'B']);
  assert.equal(j.segments[0].text, 'kya hua');
  const f = mock.state.requests.at(-1).form;
  assert.equal(f.model, 'gpt-4o-transcribe-diarize');
  assert.equal(f.response_format, 'diarized_json');
  assert.equal(f['known_speaker_names[]'], 'S1');
  assert.equal(f['known_speaker_references[]'], ref);
  assert.equal(f['include[]'], undefined);
});

test('transcribe: rejects bad audio before calling OpenAI', async () => {
  const bad = [
    audioReq({}, { file: null }),
    audioReq({}, { file: new TextEncoder().encode('not a wav file at all, definitely not') }),
    audioReq({}, { file: encodeWav(new Float32Array(800), 16000) }), // 0.05 s
    audioReq({ language: 'english!!' }),
    audioReq({ diarize: '1', refs: '[{"name":"x","dataUrl":"http://evil"}]' }),
  ];
  for (const req of bad) {
    const r = await transcribe.POST(req);
    assert.equal(r.status >= 400 && r.status < 500, true);
  }
  assert.equal(mock.state.requests.length, 0);
});

test('access: a hosted deployment needs the code; wrong code refused; right code accepted', async () => {
  process.env.VERCEL = '1';
  let r = await transcribe.POST(audioReq({}, { host: 'app.vercel.app' }));
  assert.equal((await r.json()).error.code, 'access_code_not_set');
  process.env.APP_ACCESS_CODE = 'blue tiger forty lamps';
  r = await transcribe.POST(audioReq({}, { host: 'app.vercel.app', headers: { 'X-Access-Code': 'wrong' } }));
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, 'access_code_required');
  mock.state.transcripts.push({ text: 'hello', languages: [{ code: 'en' }] });
  r = await transcribe.POST(audioReq({}, { host: 'app.vercel.app', headers: { 'X-Access-Code': 'blue tiger forty lamps' } }));
  assert.equal(r.status, 200);
  assert.equal(mock.state.requests.length, 1);
});

test('missing key gives not_configured; OpenAI errors are mapped to clear codes', async () => {
  process.env.OPENAI_API_KEY = '';
  let r = await transcribe.POST(audioReq());
  assert.equal((await r.json()).error.code, 'not_configured');
  process.env.OPENAI_API_KEY = 'wrong-key';
  r = await transcribe.POST(audioReq());
  let j = await r.json();
  assert.equal(j.error.code, 'auth_failed');
  assert.ok(!JSON.stringify(j).includes('wrong-key'));
  process.env.OPENAI_API_KEY = 'test-key';
  const cases = [
    [{ status: 429, body: { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } } }, 'quota_exceeded', false],
    [{ status: 429, body: { error: { code: 'rate_limit_exceeded', message: 'slow down' } } }, 'rate_limited', true],
    [{ status: 500, body: { error: { message: 'boom' } } }, 'upstream_unavailable', true],
    [{ status: 404, body: { error: { code: 'model_not_found', message: 'The model does not exist' } } }, 'model_unavailable', false],
  ];
  for (const [fail, code, retryable] of cases) {
    mock.state.fail = { ...fail, times: 1 };
    j = await (await transcribe.POST(audioReq())).json();
    assert.equal(j.error.code, code);
    assert.equal(j.error.retryable, retryable);
  }
});

test('translate: strict JSON schema request, results matched by id, style and echo passed', async () => {
  mock.state.translations['آپ نے سامان کہاں رکھا ہے؟'] = { translation_ar: 'أين وضعت الأغراض؟', language: 'ur' };
  const r = await translate.POST(jsonReq('/api/translate', {
    items: [{ id: 's-0', text: 'آپ نے سامان کہاں رکھا ہے؟', detected: 'ur' }, { id: 's-1', text: 'unknown words' }],
    context: ['earlier'], echo: ['مرحبا'], style: 'gulf',
  }));
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.items[0].arabic, 'أين وضعت الأغراض؟');
  assert.equal(j.items[0].language, 'ur');
  assert.equal(j.items[1].uncertain, true);
  assert.equal(j.usage.inputTokens, 120);
  const sent = mock.state.requests.at(-1).json;
  assert.equal(sent.model, 'gpt-5.4-mini');
  assert.equal(sent.reasoning_effort, 'low');
  assert.equal(sent.response_format.type, 'json_schema');
  assert.equal(sent.response_format.json_schema.strict, true);
  assert.match(sent.messages[0].content, /Gulf Arabic/);
  const payload = JSON.parse(sent.messages[1].content);
  assert.deepEqual(payload.recently_read_aloud, ['مرحبا']);
  assert.deepEqual(payload.context, ['earlier']);
});

test('translate: retries once without reasoning_effort when the model refuses it', async () => {
  mock.state.rejectReasoning = true;
  mock.state.translations.hello = { translation_ar: 'مرحبا', language: 'en' };
  const r = await translate.POST(jsonReq('/api/translate', { items: [{ id: 'a', text: 'hello' }] }));
  assert.equal(r.status, 200);
  assert.equal(mock.state.requests.length, 2);
  assert.equal(mock.state.requests[1].json.reasoning_effort, undefined);
});

test('translate: validation', async () => {
  for (const body of [{}, { items: [] }, { items: [{ id: 'a', text: '' }] }, { items: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] }, { items: [{ id: 'a', text: 'x' }], style: 'pirate' }, { items: Array.from({ length: 13 }, (_, i) => ({ id: String(i), text: 'x' })) }]) {
    const r = await translate.POST(jsonReq('/api/translate', body));
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(mock.state.requests.length, 0);
});

test('local rate limit and daily audio limit', async () => {
  process.env.MAX_REQUESTS_PER_MINUTE = '3';
  mock.state.translations.hi = { translation_ar: 'أهلًا', language: 'en' };
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await translate.POST(jsonReq('/api/translate', { items: [{ id: 'a', text: 'hi' }] }))).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
  delete process.env.MAX_REQUESTS_PER_MINUTE;
  _resetLimits();
  process.env.MAX_AUDIO_MINUTES_PER_DAY = '0.03'; // 1.8 s
  mock.state.transcripts.push({ text: 'a' }, { text: 'b' });
  const a = await transcribe.POST(audioReq());
  const b = await transcribe.POST(audioReq());
  assert.equal(a.status, 200);
  assert.equal((await b.json()).error.code, 'daily_limit');
  delete process.env.MAX_AUDIO_MINUTES_PER_DAY;
});

test('check: verifies the key against both models', async () => {
  const j = await (await check.POST(new Request('http://localhost/api/check', { method: 'POST' }))).json();
  assert.deepEqual(j.models, { 'gpt-transcribe': 'ok', 'gpt-5.4-mini': 'ok' });
  process.env.OPENAI_API_KEY = 'bad';
  const r = await check.POST(new Request('http://localhost/api/check', { method: 'POST' }));
  assert.equal((await r.json()).error.code, 'auth_failed');
});

function useGroq() {
  process.env.GROQ_API_KEY = 'test-key';
  process.env.GROQ_BASE_URL = process.env.OPENAI_BASE_URL;
}
const item = (id, text) => ({ id, text });

test('groq: a Groq key selects Groq; health says so and has no speaker separation', async () => {
  useGroq();
  const j = await (await health.GET(new Request('http://localhost/api/health'))).json();
  assert.equal(j.provider, 'groq');
  assert.equal(j.diarize, false);
  assert.equal(j.models.transcribe, 'whisper-large-v3');
  process.env.AI_PROVIDER = 'openai';
  assert.equal((await (await health.GET(new Request('http://localhost/api/health'))).json()).provider, 'openai');
});

test('groq: whisper request, language name to code, noise and repetition segments dropped', async () => {
  useGroq();
  const seg = (text, over = {}) => ({ text, avg_logprob: -0.2, no_speech_prob: 0.02, compression_ratio: 1.2, ...over });
  mock.state.transcripts.push({ text: ' سامان Thank you. la la la', language: 'Urdu', segments: [seg(' سامان'), seg(' Thank you.', { no_speech_prob: 0.9, avg_logprob: -1.2 }), seg(' la la la', { compression_ratio: 3.1 })] });
  const r = await transcribe.POST(audioReq({ diarize: '1', hints: 'ur,hi' }));
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.text, 'سامان');
  assert.deepEqual(j.languages, ['ur']);
  assert.ok(Math.abs(j.confidence - Math.exp(-0.2)) < 1e-9);
  const f = mock.state.requests.at(-1).form;
  assert.equal(f.model, 'whisper-large-v3');
  assert.equal(f.response_format, 'verbose_json');
  assert.equal(f['languages[]'], undefined);
  assert.equal(f['include[]'], undefined);
});

test('groq: translation request, and the second model when the first is out of free requests', async () => {
  useGroq();
  const limit = (what) => ({ error: { message: `Rate limit reached for model \`m\` in organization \`org_secret\` on ${what}: Limit 100, Used 100. Please try again in 14m24s. Upgrade at https://console.groq.com/settings/billing`, type: 'requests', code: 'rate_limit_exceeded' } });
  mock.state.fail = { path: '/chat/completions', status: 429, body: limit('requests per day (RPD)'), times: 1 };
  const ok = await (await translate.POST(jsonReq('/api/translate', { items: [item('1', 'hello')] }))).json();
  assert.equal(ok.model, 'openai/gpt-oss-20b', JSON.stringify(ok));
  const sent = mock.state.requests.at(-1).json;
  assert.equal(sent.include_reasoning, false);
  assert.equal(sent.reasoning_effort, 'low');
  assert.ok(sent.max_completion_tokens <= 1100);

  mock.state.fail = { path: '/chat/completions', status: 429, body: limit('requests per day (RPD)'), times: -1 };
  const r = await translate.POST(jsonReq('/api/translate', { items: [item('1', 'hello')] }));
  const j = await r.json();
  assert.equal(j.error.code, 'free_limit', JSON.stringify(j));
  assert.equal(j.error.retryable, false);
  assert.equal(j.error.retryAfter, 864);
  assert.ok(j.error.message.includes('Groq') && j.error.message.includes('15 دقيقة'), j.error.message);
  assert.ok(!j.error.detail.includes('org_secret'));

  mock.state.fail = { path: '/chat/completions', status: 429, body: { error: { code: 'rate_limit_exceeded', message: 'Rate limit reached on requests per minute (RPM). Please try again in 6s. See /settings/billing' } }, times: -1 };
  const slow = await (await translate.POST(jsonReq('/api/translate', { items: [item('1', 'hello')] }))).json();
  assert.equal(slow.error.code, 'rate_limited');
  assert.equal(slow.error.retryAfter, 6);
});

test('groq: check reads the model list once', async () => {
  useGroq();
  mock.state.models = ['whisper-large-v3', 'openai/gpt-oss-120b'];
  const j = await (await check.POST(jsonReq('/api/check', {}))).json();
  assert.deepEqual(j.models, { 'whisper-large-v3': 'ok', 'openai/gpt-oss-120b': 'ok' });
});

test('every listed language is accepted, and full language names map to codes', async () => {
  const { LANGUAGES, normalizeLang } = await import('../../public/js/languages.js');
  const { langList } = await import('../../lib/validate.js');
  assert.equal(langList(LANGUAGES.map((l) => l.code).join(',')).length, LANGUAGES.length);
  for (const l of LANGUAGES) assert.equal(normalizeLang(l.en.split(' ')[0]), l.code, l.en);
});
