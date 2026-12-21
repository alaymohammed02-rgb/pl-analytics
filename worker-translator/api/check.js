// POST /api/check: checks the access code and that OpenAI accepts the key.
import { json, handler } from '../lib/http.js';
import { requireAccess, clientKey } from '../lib/auth.js';
import { checkRate } from '../lib/ratelimit.js';
import { checkKey } from '../lib/openai.js';

export const POST = handler(async (request) => {
  requireAccess(request);
  checkRate(clientKey(request));
  const models = await checkKey();
  return json({ ok: true, models });
});
