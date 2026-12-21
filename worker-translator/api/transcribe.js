// POST /api/transcribe (multipart): one speech passage (16-bit mono WAV) in,
// its transcript, detected languages, confidence and optional speaker
// segments out. Audio is kept in memory for the request only, never stored.
import { json, handler, AppError } from '../lib/http.js';
import { requireAccess, clientKey } from '../lib/auth.js';
import { checkRate, addAudioSeconds } from '../lib/ratelimit.js';
import { readAudio, langOrEmpty, langList, speakerRefs } from '../lib/validate.js';
import { transcribe } from '../lib/openai.js';
import { config } from '../lib/config.js';

export const POST = handler(async (request) => {
  requireAccess(request);
  if (!config().apiKey) throw new AppError('not_configured');
  checkRate(clientKey(request));
  let form;
  try { form = await request.formData(); } catch { throw new AppError('bad_request', 'expected multipart form'); }
  const { bytes, info } = await readAudio(form.get('audio'));
  const language = langOrEmpty(form.get('language'));
  const hints = langList(form.get('hints'));
  const diarize = form.get('diarize') === '1' && !!config().diarizeModel;
  const refs = diarize ? speakerRefs(form.get('refs')) : [];
  addAudioSeconds(info.seconds);
  const r = await transcribe({ wav: bytes, seconds: info.seconds, language, hints, diarize, refs });
  return json({ ...r, seconds: info.seconds });
});
