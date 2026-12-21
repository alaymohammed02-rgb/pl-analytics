// Calls to the OpenAI API (server side only; the key never leaves the server).
//
// API shapes were taken from the official `openai` Node SDK v7.80 type
// definitions (OpenAI's docs site could not be reached from the build machine):
//   POST /audio/transcriptions  model gpt-transcribe: response_format json,
//        `languages[]` hint, `include[]=logprobs`, returns `languages: [{code}]`.
//   Same endpoint, model gpt-4o-transcribe-diarize: response_format
//        diarized_json, chunking_strategy, known_speaker_names[] /
//        known_speaker_references[] (2-10 s data URLs, up to 4), returns
//        segments [{speaker, start, end, text}]. No prompt, no logprobs.
//   POST /chat/completions with response_format json_schema (strict).
import { config } from './config.js';
import { AppError } from './http.js';
import { normalizeLang } from '../public/js/languages.js';

async function call(path, init, { timeoutMs } = {}) {
  const cfg = config();
  if (!cfg.apiKey) throw new AppError('not_configured');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || cfg.upstreamTimeoutMs);
  let res;
  try {
    res = await fetch(cfg.baseUrl + path, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.apiKey}`, ...(init.headers || {}) },
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') throw new AppError('upstream_timeout');
    throw new AppError('upstream_network', err && err.cause && err.cause.code ? err.cause.code : '');
  }
  clearTimeout(timer);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) throw upstreamError(res.status, body);
  return body === null ? text : body;
}

/** Map an OpenAI error response to one of our error codes. */
export function upstreamError(status, body) {
  const e = (body && body.error) || {};
  const code = String(e.code || e.type || '');
  const msg = String(e.message || '').slice(0, 240);
  const detail = [code, msg].filter(Boolean).join(': ');
  if (status === 401 || code === 'invalid_api_key') return new AppError('auth_failed', detail);
  if (status === 429 && (code === 'insufficient_quota' || /quota|billing/i.test(msg))) return new AppError('quota_exceeded', detail);
  if (status === 429) return new AppError('rate_limited', detail);
  if (status === 404 || code === 'model_not_found' || (status === 403 && /model/i.test(msg))) return new AppError('model_unavailable', detail);
  if (status === 403) return new AppError('auth_failed', detail);
  if (status >= 500) return new AppError('upstream_unavailable', detail);
  const err = new AppError('upstream_bad_request', detail);
  err.param = e.param || '';
  return err;
}

/** exp(mean token logprob): a rough 0..1 confidence of the recogniser. */
export function confidenceFromLogprobs(logprobs) {
  if (!Array.isArray(logprobs) || !logprobs.length) return null;
  let sum = 0;
  let n = 0;
  for (const t of logprobs) {
    if (t && typeof t.logprob === 'number' && Number.isFinite(t.logprob)) { sum += t.logprob; n++; }
  }
  if (!n) return null;
  return Math.max(0, Math.min(1, Math.exp(sum / n)));
}

function usageSeconds(usage, fallback) {
  if (usage && usage.type === 'duration' && typeof usage.seconds === 'number') return usage.seconds;
  return fallback;
}

/**
 * Transcribe one WAV passage.
 * opts: { wav: Uint8Array, seconds, language?: string, hints?: string[], diarize?: boolean,
 *         refs?: [{name, dataUrl}] }
 * Returns { model, text, languages: [code], confidence, segments: [{speaker,start,end,text}]|null, usage }
 */
export async function transcribe(opts) {
  const cfg = config();
  const diarize = !!opts.diarize;
  const model = diarize ? cfg.diarizeModel : cfg.transcribeModel;
  const fd = new FormData();
  fd.append('file', new Blob([opts.wav], { type: 'audio/wav' }), 'speech.wav');
  fd.append('model', model);
  const isNew = /^gpt-transcribe/.test(model);
  const isWhisper = /^whisper/.test(model);

  if (diarize) {
    fd.append('response_format', 'diarized_json');
    if (opts.seconds > 29) fd.append('chunking_strategy', 'auto');
    if (opts.language) fd.append('language', opts.language);
    for (const r of opts.refs || []) {
      fd.append('known_speaker_names[]', r.name);
      fd.append('known_speaker_references[]', r.dataUrl);
    }
  } else if (isWhisper) {
    fd.append('response_format', 'verbose_json');
    if (opts.language) fd.append('language', opts.language);
  } else {
    fd.append('response_format', 'json');
    fd.append('include[]', 'logprobs');
    if (isNew) {
      const langs = opts.language ? [opts.language] : (opts.hints || []);
      for (const l of langs) fd.append('languages[]', l);
    } else if (opts.language) {
      fd.append('language', opts.language);
    }
  }

  const body = await call('/audio/transcriptions', { method: 'POST', body: fd });
  if (!body || typeof body !== 'object' || typeof body.text !== 'string') throw new AppError('upstream_invalid', 'transcription');

  let languages = [];
  if (Array.isArray(body.languages)) languages = body.languages.map((l) => normalizeLang(l && l.code)).filter(Boolean);
  else if (typeof body.language === 'string') languages = [normalizeLang(body.language)].filter(Boolean);

  let confidence = confidenceFromLogprobs(body.logprobs);
  if (confidence === null && isWhisper && Array.isArray(body.segments) && body.segments.length) {
    const avg = body.segments.reduce((s, x) => s + (x.avg_logprob || 0), 0) / body.segments.length;
    confidence = Math.max(0, Math.min(1, Math.exp(avg)));
  }

  let segments = null;
  if (diarize) {
    segments = (Array.isArray(body.segments) ? body.segments : [])
      .filter((s) => s && typeof s.text === 'string')
      .map((s) => ({
        speaker: String(s.speaker || '').slice(0, 24),
        start: Number(s.start) || 0,
        end: Number(s.end) || 0,
        text: s.text.trim(),
      }))
      .filter((s) => s.text);
  }

  return {
    model,
    text: body.text.trim(),
    languages,
    confidence,
    segments,
    usage: { audioSeconds: usageSeconds(body.usage, opts.seconds), tokens: body.usage && body.usage.total_tokens || 0 },
  };
}

const TRANSLATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'language', 'intelligible', 'echo', 'uncertain', 'note_ar', 'translation_ar'],
        properties: {
          id: { type: 'string' },
          language: { type: 'string', description: 'ISO 639-1 code of the spoken language, or "und" if unknown' },
          intelligible: { type: 'boolean' },
          echo: { type: 'boolean' },
          uncertain: { type: 'boolean' },
          note_ar: { type: 'string', description: 'Short Arabic note when uncertain, else empty' },
          translation_ar: { type: 'string' },
        },
      },
    },
  },
};

export const TRANSLATE_INSTRUCTIONS = `You translate transcripts of speech into Arabic for an Arabic speaker who is listening to the people around them (often workers speaking South or Southeast Asian languages).
For each item:
- language: the language the text is spoken in, as an ISO 639-1 code (ur, hi, bn, en, ne, ml, ta, pa, tl, id, ar, ...). Romanised text (e.g. Hindi or Urdu written in Latin letters) is still that language. If a code is given as "detected", prefer it unless the text clearly contradicts it. Use "und" if you cannot tell.
- translation_ar: a faithful translation into clear, simple Modern Standard Arabic. Keep names, numbers, quantities and units. Do not add, explain, summarise, soften or censor anything. Translate fragments as fragments. If the text is already Arabic, return it as it is.
- intelligible: false only when the text is not real speech: recognition artefacts, noise transcribed as words, or video-subtitle phrases that do not fit (for example "Thanks for watching"). Then translation_ar must be empty.
- uncertain: true when the meaning is ambiguous, the text looks garbled or mixed from several voices, or the language is unclear; then put a very short Arabic reason in note_ar. Otherwise note_ar is empty.
- echo: true when the item is (nearly) one of the "recently_read_aloud" Arabic sentences, i.e. the phone's own voice heard again by its microphone.
"context" holds earlier speech for reference only: use it to understand fragments, but do not translate it. Return one result per item, with the same id.`;

export const GULF_NOTE = '\nStyle: write translation_ar in plain, natural Gulf Arabic (as spoken in the UAE, Saudi Arabia, Kuwait, Qatar, Bahrain, Oman) instead of Modern Standard Arabic. The rules above still apply.';

/**
 * Translate items into Arabic and identify their language.
 * items: [{id, text, detected?}], context: [string], echo: [string]
 */
export async function translate({ items, context = [], echo = [], style = 'msa' }) {
  const cfg = config();
  const payload = {
    items: items.map((i) => ({ id: i.id, text: i.text, ...(i.detected ? { detected: i.detected } : {}) })),
    context,
    recently_read_aloud: echo,
  };
  const req = {
    model: cfg.translateModel,
    messages: [
      { role: 'system', content: TRANSLATE_INSTRUCTIONS + (style === 'gulf' ? GULF_NOTE : '') },
      { role: 'user', content: JSON.stringify(payload) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'arabic_translations', strict: true, schema: TRANSLATE_SCHEMA } },
    max_completion_tokens: 4000,
  };
  if (cfg.translateReasoning) req.reasoning_effort = cfg.translateReasoning;

  const send = (r) => call('/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
  let body;
  try {
    body = await send(req);
  } catch (err) {
    // Some models refuse a reasoning setting they do not support: try once without it.
    if (err.code === 'upstream_bad_request' && req.reasoning_effort && /reasoning/i.test(err.param + ' ' + err.detail)) {
      delete req.reasoning_effort;
      body = await send(req);
    } else {
      throw err;
    }
  }

  const choice = body && Array.isArray(body.choices) && body.choices[0];
  const msg = choice && choice.message;
  if (msg && msg.refusal) throw new AppError('upstream_invalid', 'refusal: ' + String(msg.refusal).slice(0, 120));
  let parsed;
  try { parsed = JSON.parse(msg && msg.content); } catch { throw new AppError('upstream_invalid', 'translation was not JSON'); }
  if (!parsed || !Array.isArray(parsed.items)) throw new AppError('upstream_invalid', 'translation shape');

  const byId = new Map(parsed.items.map((x) => [String(x.id), x]));
  const out = items.map((i) => {
    const x = byId.get(String(i.id));
    if (!x) return { id: i.id, ok: false };
    const raw = normalizeLang(x.language);
    const lang = raw === 'und' ? '' : raw;
    return {
      id: i.id,
      ok: true,
      language: lang,
      intelligible: x.intelligible !== false,
      echo: !!x.echo,
      uncertain: !!x.uncertain,
      note: String(x.note_ar || '').slice(0, 200),
      arabic: String(x.translation_ar || '').trim(),
    };
  });
  const u = body.usage || {};
  return { model: cfg.translateModel, items: out, usage: { inputTokens: u.prompt_tokens || 0, outputTokens: u.completion_tokens || 0 } };
}

/** Cheap key check: ask for the transcription model's metadata. */
export async function checkKey() {
  const cfg = config();
  const models = [cfg.transcribeModel, cfg.translateModel];
  const result = {};
  for (const m of models) {
    try {
      await call('/models/' + encodeURIComponent(m), { method: 'GET' }, { timeoutMs: 10000 });
      result[m] = 'ok';
    } catch (err) {
      if (err.code === 'auth_failed' || err.code === 'not_configured' || err.code === 'quota_exceeded') throw err;
      result[m] = err.code;
    }
  }
  return result;
}
