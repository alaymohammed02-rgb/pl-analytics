// POST /api/translate (JSON): transcripts in, Arabic translations and the
// language of each out.
import { json, handler, AppError } from '../lib/http.js';
import { requireAccess, clientKey } from '../lib/auth.js';
import { checkRate } from '../lib/ratelimit.js';
import { translateBody } from '../lib/validate.js';
import { translate } from '../lib/openai.js';
import { config } from '../lib/config.js';

export const POST = handler(async (request) => {
  requireAccess(request);
  if (!config().apiKey) throw new AppError('not_configured');
  checkRate(clientKey(request));
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 200_000) throw new AppError('bad_request', 'body too large');
  let body;
  try { body = await request.json(); } catch { throw new AppError('bad_request', 'expected JSON'); }
  const input = translateBody(body);
  return json(await translate(input));
});
