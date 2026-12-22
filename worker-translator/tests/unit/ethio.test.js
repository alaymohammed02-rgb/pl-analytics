// Amharic and Tigrinya through a stand-in for the Hugging Face Space (message
// shapes recorded from the real one; no network).
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMockOpenAI } from '../mock-openai.js';
import { encodeWav } from '../../public/js/wav.js';
import { synth } from '../audio-synth.js';
import { _resetLimits } from '../../lib/ratelimit.js';
import { parseTagged } from '../../lib/ethio.js';
import * as health from '../../api/health.js';
import * as check from '../../api/check.js';
import * as transcribe from '../../api/transcribe.js';

const mock = createMockOpenAI();
const seen = [];
let answer; // what the Space says at the end of a job
const space = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  seen.push({ path: req.url.split('?')[0], token: req.headers['x-hf-authorization'], body: Buffer.concat(chunks).toString('latin1') });
  const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/config') return send({ dependencies: [{ api_name: 'other' }, { api_name: 'process_audio' }] });
  if (req.url === '/api/whoami-v2') { res.writeHead(req.headers.authorization === 'Bearer hf_ok' ? 200 : 401); return res.end('{}'); }
  if (req.url.endsWith('/upload')) return send(['/tmp/x/speech.wav']);
  if (req.url.endsWith('/join')) return send({ event_id: 'e' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: {"msg":"process_starts"}\n\n');
  const end = Buffer.from('data: ' + JSON.stringify({ msg: 'process_completed', ...answer }) + '\n\n');
  res.write(end.subarray(0, 70)); // cut in the middle of the message
  setTimeout(() => res.end(end.subarray(70)), 20);
});
const heard = (text) => { answer = { success: true, output: { data: [text] } }; };
const failed = (error) => { answer = { success: false, title: 'x', output: { error } }; };

let spaceUrl;
before(async () => {
  process.env.OPENAI_BASE_URL = await mock.listen();
  await new Promise((r) => space.listen(0, '127.0.0.1', r));
  spaceUrl = `http://127.0.0.1:${space.address().port}`;
});
after(() => { space.close(); return mock.close(); });
beforeEach(() => {
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.HF_TOKEN = 'hf_ok';
  process.env.HF_SPACE_URL = process.env.HF_HUB_URL = spaceUrl;
  for (const k of ['APP_ACCESS_CODE', 'VERCEL', 'GROQ_API_KEY', 'AI_PROVIDER']) delete process.env[k];
  mock.state.requests.length = 0;
  mock.state.transcripts.length = 0;
  seen.length = 0;
  _resetLimits();
});

async function hear(fields = {}) {
  const fd = new FormData();
  fd.append('audio', new Blob([encodeWav(synth([{ type: 'voice', sec: 1.2 }]), 16000)], { type: 'audio/wav' }), 'speech.wav');
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return (await transcribe.POST(new Request('http://localhost/api/transcribe', { method: 'POST', body: fd }))).json();
}

test('Tigrinya goes to the Ethiopian recogniser only, and needs its token', async () => {
  heard('[TIR] ናይ ዓለም መንገዲ');
  const j = await hear({ language: 'ti' });
  assert.equal(j.text, 'ናይ ዓለም መንገዲ');
  assert.deepEqual(j.languages, ['ti']);
  assert.equal(j.confidence, null);
  assert.equal(mock.state.requests.length, 0, 'nothing sent to the main service');
  assert.deepEqual(seen.map((x) => x.path), ['/config', '/gradio_api/upload', '/gradio_api/queue/join', '/gradio_api/queue/data']);
  assert.ok(seen.every((x) => x.token === 'Bearer hf_ok'));
  const join = JSON.parse(seen[2].body);
  assert.equal(join.fn_index, 1);
  assert.equal(join.data[0].path, '/tmp/x/speech.wav');
  const h = await (await health.GET(new Request('http://localhost/api/health'))).json();
  assert.equal(h.ethio, true);
  assert.ok(!JSON.stringify(h).includes('hf_ok'));
  delete process.env.HF_TOKEN;
  assert.equal((await hear({ language: 'ti' })).error.code, 'ethio_not_configured');
});

test('Amharic, chosen or detected, goes there too; without a token the main service hears it', async () => {
  heard('[AMH] ሰላም');
  assert.equal((await hear({ language: 'am' })).text, 'ሰላም');
  assert.equal(mock.state.requests.length, 0);
  mock.state.transcripts.push({ text: 'ለለለ', languages: [{ code: 'am' }] });
  assert.equal((await hear()).text, 'ሰላም', 'detected');
  failed('x quota y');
  mock.state.transcripts.push({ text: 'ለለለ', languages: [{ code: 'am' }] });
  const kept = await hear();
  assert.equal(kept.text, 'ለለለ');
  assert.equal(kept.confidence, 0, 'shown as uncertain');
  seen.length = 0;
  mock.state.transcripts.push({ text: 'hello', languages: [{ code: 'en' }] });
  assert.equal((await hear({ hints: 'en,ti' })).text, 'hello');
  assert.equal(seen.length, 0, 'other languages unchanged');
  assert.equal(mock.state.requests.at(-1).form['languages[]'], 'en', 'no Tigrinya hint to a service without it');
  delete process.env.HF_TOKEN;
  mock.state.transcripts.push({ text: 'ለለለ', languages: [{ code: 'am' }] });
  assert.equal((await hear({ language: 'am' })).text, 'ለለለ');
});

test('failures say what happened; the connection check covers the token', async () => {
  const code = async () => (await hear({ language: 'ti' })).error.code;
  failed('You have exceeded your ZeroGPU quota (60s requested vs. 20s left). Try again in 5:00:00.');
  assert.equal(await code(), 'ethio_limit');
  failed('You have exceeded your ZeroGPU quota (60s requested vs. 0s left). Authenticate with a Hugging Face token for more quota');
  assert.equal(await code(), 'ethio_auth');
  failed(null);
  assert.equal(await code(), 'ethio_unavailable');
  const checked = async () => (await (await check.POST(new Request('http://localhost/api/check', { method: 'POST' }))).json()).models['Hugging Face'];
  assert.equal(await checked(), 'ok');
  process.env.HF_TOKEN = 'hf_bad';
  assert.equal(await checked(), 'ethio_auth');
  process.env.HF_SPACE_URL = 'http://127.0.0.1:9';
  assert.equal(await code(), 'ethio_unavailable');
});

test('language tag is read and removed', () => {
  assert.deepEqual(parseTagged('[TIR] ናይ  ዓለም'), { text: 'ናይ ዓለም', language: 'ti' });
  assert.deepEqual(parseTagged('ሰላም'), { text: 'ሰላም', language: '' });
  assert.deepEqual(parseTagged('[AMH]'), { text: '', language: 'am' });
});
