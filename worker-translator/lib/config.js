// Server configuration, read from environment variables on every call so tests
// (and Vercel) can change them without restarting.

export function config() {
  const env = process.env;
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    apiKey: (env.OPENAI_API_KEY || '').trim(),
    baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    accessCode: (env.APP_ACCESS_CODE || '').trim(),
    transcribeModel: (env.TRANSCRIBE_MODEL || 'gpt-transcribe').trim(),
    diarizeModel: (env.DIARIZE_MODEL || 'gpt-4o-transcribe-diarize').trim(),
    translateModel: (env.TRANSLATE_MODEL || 'gpt-5.4-mini').trim(),
    translateReasoning: env.TRANSLATE_REASONING === undefined ? 'low' : env.TRANSLATE_REASONING.trim(),
    maxAudioMinutesPerDay: num(env.MAX_AUDIO_MINUTES_PER_DAY, 240),
    maxRequestsPerMinute: num(env.MAX_REQUESTS_PER_MINUTE, 60),
    upstreamTimeoutMs: num(env.UPSTREAM_TIMEOUT_MS, 45000),
  };
}

// Limits on what a browser may send.
export const LIMITS = {
  maxAudioBytes: 3_000_000, // ~ 90 s of 16 kHz mono 16-bit WAV; Vercel's body limit is 4.5 MB
  maxAudioSeconds: 60,
  minAudioSeconds: 0.25,
  maxSpeakerRefs: 4,
  maxRefBytes: 400_000,
  maxItems: 12,
  maxItemChars: 2000,
  maxContextItems: 4,
  maxEchoItems: 6,
};
