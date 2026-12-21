// Input validation for the API routes.
import { AppError } from './http.js';
import { LIMITS } from './config.js';
import { readWavInfo } from './wav.js';
import { normalizeLang } from '../public/js/languages.js';

export function langOrEmpty(v) {
  if (v === undefined || v === null || v === '' || v === 'auto') return '';
  const c = normalizeLang(String(v));
  if (!c) throw new AppError('bad_request', 'language');
  return c;
}

export function langList(v) {
  if (!v) return [];
  const parts = String(v).split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length > 20) throw new AppError('bad_request', 'too many languages');
  return [...new Set(parts.map(langOrEmpty).filter(Boolean))];
}

export async function readAudio(file) {
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') throw new AppError('audio_invalid', 'missing file');
  if (file.size > LIMITS.maxAudioBytes) throw new AppError('audio_too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = readWavInfo(bytes);
  if (!info || info.format !== 1 || info.bitsPerSample !== 16 || info.channels !== 1) throw new AppError('audio_invalid', 'expected 16-bit mono PCM WAV');
  if (info.sampleRate < 8000 || info.sampleRate > 48000) throw new AppError('audio_invalid', 'sample rate');
  if (info.seconds < LIMITS.minAudioSeconds) throw new AppError('audio_invalid', 'too short');
  if (info.seconds > LIMITS.maxAudioSeconds) throw new AppError('audio_too_large', 'too long');
  return { bytes, info };
}

const REF_NAME = /^S[1-9]$/;
const DATA_URL = /^data:audio\/wav;base64,[A-Za-z0-9+/=]+$/;

export function speakerRefs(raw) {
  if (!raw) return [];
  let list;
  try { list = JSON.parse(String(raw)); } catch { throw new AppError('bad_request', 'refs'); }
  if (!Array.isArray(list) || list.length > LIMITS.maxSpeakerRefs) throw new AppError('bad_request', 'refs');
  return list.map((r) => {
    if (!r || !REF_NAME.test(r.name) || typeof r.dataUrl !== 'string' || r.dataUrl.length > LIMITS.maxRefBytes || !DATA_URL.test(r.dataUrl)) {
      throw new AppError('bad_request', 'ref');
    }
    return { name: r.name, dataUrl: r.dataUrl };
  });
}

function str(v, max, what) {
  if (typeof v !== 'string') throw new AppError('bad_request', what);
  const t = v.trim();
  if (t.length > max) throw new AppError('bad_request', what + ' too long');
  return t;
}

export function translateBody(body) {
  if (!body || typeof body !== 'object') throw new AppError('bad_request', 'body');
  const { items, context = [], echo = [], style = 'msa' } = body;
  if (style !== 'msa' && style !== 'gulf') throw new AppError('bad_request', 'style');
  if (!Array.isArray(items) || !items.length || items.length > LIMITS.maxItems) throw new AppError('bad_request', 'items');
  const seen = new Set();
  const clean = items.map((i) => {
    if (!i || typeof i !== 'object') throw new AppError('bad_request', 'item');
    const id = str(String(i.id ?? ''), 40, 'id');
    if (!id || seen.has(id)) throw new AppError('bad_request', 'id');
    seen.add(id);
    const text = str(i.text, LIMITS.maxItemChars, 'text');
    if (!text) throw new AppError('bad_request', 'empty text');
    const detected = i.detected ? langOrEmpty(i.detected) : '';
    return { id, text, detected };
  });
  if (!Array.isArray(context) || context.length > LIMITS.maxContextItems) throw new AppError('bad_request', 'context');
  if (!Array.isArray(echo) || echo.length > LIMITS.maxEchoItems) throw new AppError('bad_request', 'echo');
  return {
    items: clean,
    context: context.map((c) => str(c, LIMITS.maxItemChars, 'context')).filter(Boolean),
    echo: echo.map((c) => str(c, LIMITS.maxItemChars, 'echo')).filter(Boolean),
    style,
  };
}
