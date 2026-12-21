// Access control: a shared passcode (APP_ACCESS_CODE) sent by the app in the
// `X-Access-Code` header. Without a configured passcode only requests from the
// same machine (localhost) are accepted, so a forgotten setting never leaves a
// public deployment open to anyone who finds the address.
import { timingSafeEqual, createHash } from 'node:crypto';
import { AppError } from './http.js';
import { config } from './config.js';

function sameSecret(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

export function isLocalRequest(request) {
  if (process.env.VERCEL) return false; // never trust Host on a hosted deployment
  try {
    const host = new URL(request.url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function requireAccess(request) {
  const { accessCode } = config();
  if (!accessCode) {
    if (isLocalRequest(request)) return;
    throw new AppError('access_code_not_set');
  }
  const sent = request.headers.get('x-access-code') || '';
  if (!sent || !sameSecret(sent, accessCode)) throw new AppError('access_code_required');
}

/** Key used for rate limiting: the client IP as reported by the platform. */
export function clientKey(request) {
  const fwd = request.headers.get('x-forwarded-for') || '';
  const ip = fwd.split(',')[0].trim() || request.headers.get('x-real-ip') || 'local';
  return ip.slice(0, 64);
}
