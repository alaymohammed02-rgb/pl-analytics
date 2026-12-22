// Amharic and Tigrinya recognition through Ethio-ASR (badrex/Ethio-ASR-
// multilingual-600M, CC-BY-4.0), as hosted by its authors in a free Hugging
// Face Space. Whisper has no Tigrinya, and wrote repeated letters for a clear
// Amharic recording, so these two languages do not go to the main AI service.
//
// Gradio's queue protocol: upload the file, join the queue, read the answer
// from an event stream. (/gradio_api/call/... hides the reason of a failure.)
// The token only says whose free daily GPU minutes are used; it needs no
// permissions. HF_SPACE_URL can point to your own copy of the Space.
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { AppError } from './http.js';
import { normalizeLang } from '../public/js/languages.js';

export const ETHIO = new Set(['am', 'ti']);
const TAGS = { AMH: 'am', TIR: 'ti', ORM: 'om', SID: 'sid', WAL: 'wal' };

let fn = null; // {space, index}: the position of `process_audio` in the Space's config

/** "[TIR] text" -> {text, language} */
export function parseTagged(raw) {
  const m = /^\s*\[([A-Z]{3})\]\s*/.exec(raw);
  const text = (m ? raw.slice(m[0].length) : raw).replace(/\[(?:PAD|UNK|AMH|TIR|ORM|SID|WAL)\]/g, ' ').replace(/\s+/g, ' ').trim();
  return { text, language: m ? normalizeLang(TAGS[m[1]] || '') : '' };
}

function spaceError(msg) {
  const detail = String(msg || '').slice(0, 240);
  // Without an accepted token the Space answers as to a stranger and asks for one.
  if (/authenticate with a hugging face token/i.test(detail)) return new AppError('ethio_auth', detail);
  if (/quota/i.test(detail)) return new AppError('ethio_limit', detail);
  return new AppError('ethio_unavailable', detail);
}

export async function transcribeEthio({ wav, seconds }) {
  const { ethio } = config();
  if (!ethio.token) throw new AppError('ethio_not_configured');
  const signal = AbortSignal.timeout(ethio.timeoutMs);
  const headers = { 'x-hf-authorization': `Bearer ${ethio.token}` };
  const get = async (path, init = {}) => {
    const res = await fetch(ethio.space + path, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal });
    if (res.status === 401 || res.status === 403) throw new AppError('ethio_auth', `HTTP ${res.status}`);
    if (!res.ok) throw new AppError('ethio_unavailable', `HTTP ${res.status}`);
    return res;
  };
  try {
    if (!fn || fn.space !== ethio.space) {
      const cfg = await (await get('/config')).json();
      const index = (cfg.dependencies || []).findIndex((d) => d.api_name === 'process_audio');
      if (index < 0) throw new AppError('ethio_unavailable', 'the Space changed');
      fn = { space: ethio.space, index };
    }
    const fd = new FormData();
    fd.append('files', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    const [path] = await (await get('/gradio_api/upload', { method: 'POST', body: fd })).json();
    const session = randomUUID();
    await get('/gradio_api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [{ path, meta: { _type: 'gradio.FileData' } }, ethio.model], fn_index: fn.index, session_hash: session, trigger_id: null }),
    });
    const raw = await readAnswer(await get('/gradio_api/queue/data?session_hash=' + session));
    const { text, language } = parseTagged(raw);
    return {
      model: 'Ethio-ASR', engine: 'ethio', text, languages: language ? [language] : [],
      confidence: null, segments: null, usage: { audioSeconds: seconds, tokens: 0 },
    };
  } catch (err) {
    if (!(err instanceof AppError) || err.code === 'ethio_unavailable') fn = null; // look the Space up again next time
    if (err instanceof AppError) throw err;
    throw new AppError('ethio_unavailable', err && err.name === 'TimeoutError' ? 'timeout' : (err && err.cause && err.cause.code) || '');
  }
}

/** Reads the event stream up to the message that ends the job. */
async function readAnswer(res) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const m = JSON.parse(line.slice(5));
      if (m.msg === 'unexpected_error') throw spaceError(m.message);
      if (m.msg !== 'process_completed') continue;
      const out = m.output || {};
      if (!m.success) throw spaceError(out.error || m.title);
      if (!Array.isArray(out.data) || typeof out.data[0] !== 'string') throw new AppError('ethio_unavailable', 'answer shape');
      return out.data[0];
    }
  }
  throw new AppError('ethio_unavailable', 'no answer');
}

/** Is the token accepted? Uses none of the free minutes. */
export async function checkEthio() {
  const { ethio } = config();
  if (!ethio.token) return null;
  try {
    const res = await fetch(ethio.hub + '/api/whoami-v2', { headers: { Authorization: `Bearer ${ethio.token}` }, signal: AbortSignal.timeout(10000) });
    return res.ok ? 'ok' : res.status === 401 ? 'ethio_auth' : 'ethio_unavailable';
  } catch {
    return 'ethio_unavailable';
  }
}
