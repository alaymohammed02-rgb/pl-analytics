// Small helpers for JSON responses and user-facing errors.
import { config } from './config.js';

// Every error the browser can receive. `ar` is shown to the user.
export const ERRORS = {
  not_configured: { status: 503, ar: 'الخادم غير مُعدّ: مفتاح OpenAI غير موجود (OPENAI_API_KEY).' },
  access_code_required: { status: 401, ar: 'رمز الدخول مطلوب أو غير صحيح.' },
  access_code_not_set: { status: 403, ar: 'لم يُضبط رمز الدخول (APP_ACCESS_CODE) على الخادم، لذلك لا يُقبل إلا الطلب من الجهاز نفسه.' },
  rate_limited_local: { status: 429, ar: 'طلبات كثيرة في وقت قصير. انتظر قليلًا.' },
  daily_limit: { status: 429, ar: 'وصلت إلى الحد اليومي للصوت المسموح به على هذا الخادم.' },
  bad_request: { status: 400, ar: 'طلب غير صالح.' },
  audio_invalid: { status: 400, ar: 'ملف الصوت غير صالح.' },
  audio_too_large: { status: 413, ar: 'المقطع الصوتي أكبر من المسموح.' },
  method_not_allowed: { status: 405, ar: 'طريقة الطلب غير مسموحة.' },
  auth_failed: { status: 502, ar: 'رفضت OpenAI مفتاح الـ API (غير صحيح أو أُلغي).' },
  quota_exceeded: { status: 502, ar: 'نفد رصيد حساب OpenAI أو تجاوز حد الإنفاق.' },
  free_limit: { status: 503, ar: 'وصلت إلى حد الخطة المجانية في OpenAI.' },
  rate_limited: { status: 503, ar: 'OpenAI تطلب التمهّل (حد الطلبات). سيُعاد المحاولة.' },
  model_unavailable: { status: 502, ar: 'النموذج المطلوب غير متاح لهذا الحساب.' },
  upstream_bad_request: { status: 502, ar: 'رفضت OpenAI الطلب.' },
  upstream_unavailable: { status: 503, ar: 'خدمة OpenAI غير متاحة مؤقتًا.' },
  upstream_timeout: { status: 504, ar: 'انتهت مهلة الاتصال بـ OpenAI.' },
  upstream_network: { status: 503, ar: 'تعذّر الوصول إلى OpenAI من الخادم.' },
  upstream_invalid: { status: 502, ar: 'ردّ غير متوقع من OpenAI.' },
  ethio_not_configured: { status: 503, ar: 'التغرينية تحتاج مفتاح Hugging Face المجاني (HF_TOKEN) في إعدادات الخادم.' },
  ethio_auth: { status: 502, ar: 'لم تقبل Hugging Face المفتاح (HF_TOKEN). تأكد أنه منسوخ كاملًا.' },
  ethio_limit: { status: 503, ar: 'انتهت الدقائق المجانية اليوم للأمهرية والتغرينية في Hugging Face. جرّب غدًا، أو اختر لغة أخرى.' },
  ethio_unavailable: { status: 503, ar: 'خدمة الأمهرية والتغرينية المجانية لا ترد الآن. قد تكون نائمة وتحتاج دقائق لتعمل.' },
  internal: { status: 500, ar: 'خطأ داخلي في الخادم.' },
};

// Codes the browser may retry automatically.
export const RETRYABLE = new Set(['rate_limited', 'upstream_unavailable', 'upstream_timeout', 'upstream_network', 'rate_limited_local', 'ethio_unavailable']);

export class AppError extends Error {
  constructor(code, detail, { retryAfter = 0 } = {}) {
    super(detail || code);
    this.code = ERRORS[code] ? code : 'internal';
    this.detail = detail || '';
    this.retryAfter = retryAfter; // seconds the AI service asked us to wait
  }
}

/** "90" -> "دقيقتين تقريبًا" */
export function waitText(sec) {
  const min = Math.ceil(sec / 60);
  if (min >= 90) return `حوالي ${Math.round(min / 60)} ساعة`;
  return `حوالي ${min} دقيقة`;
}

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra },
  });
}

export function errorResponse(err) {
  const code = err instanceof AppError ? err.code : 'internal';
  if (!(err instanceof AppError)) console.error('[worker-translator] internal error:', err);
  const def = ERRORS[code];
  // `detail` never contains secrets: it is built from upstream error codes/messages only.
  const detail = err instanceof AppError ? String(err.detail || '').slice(0, 300) : '';
  // The messages name the AI service; show the one actually in use.
  let message = config().provider === 'groq' ? def.ar.replaceAll('OpenAI', 'Groq').replace('OPENAI_API_KEY', 'GROQ_API_KEY') : def.ar;
  const retryAfter = err instanceof AppError ? err.retryAfter : 0;
  if (code === 'free_limit' && retryAfter) message += ` جرّب بعد ${waitText(retryAfter)}.`;
  return json({ error: { code, message, detail, retryable: RETRYABLE.has(code), ...(retryAfter ? { retryAfter } : {}) } }, def.status);
}

/** Wrap a handler so every thrown error becomes a JSON error response. */
export function handler(fn) {
  return async (request) => {
    try {
      return await fn(request);
    } catch (err) {
      return errorResponse(err);
    }
  };
}
