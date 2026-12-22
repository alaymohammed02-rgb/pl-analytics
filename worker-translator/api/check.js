// POST /api/check: checks the access code and that OpenAI accepts the key.
import { json, handler } from '../lib/http.js';
import { requireAccess, clientKey } from '../lib/auth.js';
import { checkRate } from '../lib/ratelimit.js';
import { checkKey } from '../lib/openai.js';
import { checkEthio } from '../lib/ethio.js';

export const POST = handler(async (request) => {
  requireAccess(request);
  checkRate(clientKey(request));
  const [models, ethio] = await Promise.all([checkKey(), checkEthio()]);
  if (ethio) models['Hugging Face'] = ethio;
  return json({ ok: true, models });
});
