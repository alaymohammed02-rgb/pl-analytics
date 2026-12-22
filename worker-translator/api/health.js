// GET /api/health: what the server is set up with. Contains no secrets.
import { config } from '../lib/config.js';
import { json, handler } from '../lib/http.js';
import { isLocalRequest } from '../lib/auth.js';

export const GET = handler(async (request) => {
  const c = config();
  return json({
    ok: true,
    configured: !!c.apiKey,
    provider: c.provider,
    diarize: !!c.diarizeModel,
    ethio: !!c.ethio.token,
    accessCodeRequired: !!c.accessCode || !isLocalRequest(request),
    accessCodeSet: !!c.accessCode,
    models: { transcribe: c.transcribeModel, diarize: c.diarizeModel, translate: c.translateModel },
  });
});
