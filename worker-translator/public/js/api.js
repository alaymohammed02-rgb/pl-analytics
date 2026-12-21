// Browser side of the API. The AI service's key is never here: the app only knows
// the server's address and the access code the user typed.

const CODE_KEY = 'wt_access_code';

export function getAccessCode() { return localStorage.getItem(CODE_KEY) || ''; }
export function setAccessCode(v) { if (v) localStorage.setItem(CODE_KEY, v); else localStorage.removeItem(CODE_KEY); }

export class ApiError extends Error {
  constructor(code, message, { retryable = false, detail = '', status = 0, retryAfter = 0 } = {}) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.detail = detail;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function request(path, init = {}, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { ...(init.headers || {}) };
  const code = getAccessCode();
  if (code) headers['X-Access-Code'] = code;
  let res;
  try {
    res = await fetch(path, { ...init, headers, signal: ctrl.signal, cache: 'no-store' });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') throw new ApiError('timeout', 'انتهت مهلة الاتصال بالخادم.', { retryable: true });
    throw new ApiError('network', navigator.onLine === false ? 'لا يوجد اتصال بالإنترنت.' : 'تعذّر الاتصال بالخادم.', { retryable: true });
  }
  clearTimeout(timer);
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok) {
    const e = (body && body.error) || {};
    throw new ApiError(e.code || 'http_' + res.status, e.message || `خطأ من الخادم (${res.status}).`, {
      retryable: !!e.retryable || res.status >= 500 && !e.code,
      detail: e.detail || '',
      status: res.status,
      retryAfter: Number(e.retryAfter) || 0,
    });
  }
  if (!body) throw new ApiError('bad_response', 'ردّ غير مفهوم من الخادم.', { retryable: true });
  return body;
}

export function health() { return request('/api/health', {}, 10000); }
export function check() { return request('/api/check', { method: 'POST' }, 25000); }

/** wav: Uint8Array; opts: {language, hints[], diarize, refs[]} */
export function transcribe(wav, opts = {}) {
  const fd = new FormData();
  fd.append('audio', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  if (opts.language) fd.append('language', opts.language);
  if (opts.hints && opts.hints.length) fd.append('hints', opts.hints.join(','));
  if (opts.diarize) {
    fd.append('diarize', '1');
    if (opts.refs && opts.refs.length) fd.append('refs', JSON.stringify(opts.refs));
  }
  return request('/api/transcribe', { method: 'POST', body: fd }, 70000);
}

export function translate(payload) {
  return request('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, 60000);
}
