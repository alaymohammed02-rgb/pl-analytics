// In-memory limits. On Vercel each running instance has its own memory, so
// these are approximate safety nets, not exact accounting: the access code is
// the real protection, and OpenAI's own spending limit is the final one.
import { AppError } from './http.js';
import { config } from './config.js';

const windows = new Map(); // key -> timestamps (ms) of recent requests
let day = '';
let audioSecondsToday = 0;

export function checkRate(key, now = Date.now()) {
  const { maxRequestsPerMinute } = config();
  const list = (windows.get(key) || []).filter((t) => now - t < 60_000);
  if (list.length >= maxRequestsPerMinute) {
    windows.set(key, list);
    throw new AppError('rate_limited_local');
  }
  list.push(now);
  windows.set(key, list);
  if (windows.size > 5000) windows.clear();
}

export function addAudioSeconds(seconds, now = new Date()) {
  const { maxAudioMinutesPerDay } = config();
  const today = now.toISOString().slice(0, 10);
  if (today !== day) { day = today; audioSecondsToday = 0; }
  if (audioSecondsToday + seconds > maxAudioMinutesPerDay * 60) throw new AppError('daily_limit');
  audioSecondsToday += seconds;
}

export function _resetLimits() {
  windows.clear();
  day = '';
  audioSecondsToday = 0;
}
