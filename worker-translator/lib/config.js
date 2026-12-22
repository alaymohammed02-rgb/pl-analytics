// Server configuration, read from environment variables on every call so tests
// (and Vercel) can change them without restarting.

export function config() {
  const env = process.env;
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  // AI_PROVIDER wins; otherwise a Groq key means Groq (it has a free plan).
  const asked = (env.AI_PROVIDER || '').trim().toLowerCase();
  const provider = asked === 'openai' || asked === 'groq' ? asked : (env.GROQ_API_KEY || '').trim() ? 'groq' : 'openai';
  const groq = provider === 'groq';
  const ai = groq ? {
    apiKey: (env.GROQ_API_KEY || '').trim(),
    baseUrl: env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    transcribeModel: (env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3').trim(),
    diarizeModel: '', // Groq has no speaker separation
    translateModel: (env.GROQ_TRANSLATE_MODEL || 'openai/gpt-oss-120b').trim(),
    fallbackModel: (env.GROQ_FALLBACK_MODEL || 'openai/gpt-oss-20b').trim(),
  } : {
    apiKey: (env.OPENAI_API_KEY || '').trim(),
    baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    transcribeModel: (env.TRANSCRIBE_MODEL || 'gpt-transcribe').trim(),
    diarizeModel: (env.DIARIZE_MODEL || 'gpt-4o-transcribe-diarize').trim(),
    translateModel: (env.TRANSLATE_MODEL || 'gpt-5.4-mini').trim(),
    fallbackModel: '',
  };
  return {
    provider,
    ...ai,
    baseUrl: ai.baseUrl.replace(/\/+$/, ''),
    ethio: { // Amharic and Tigrinya (lib/ethio.js)
      token: (env.HF_TOKEN || '').trim(),
      space: (env.HF_SPACE_URL || 'https://badrex-ethio-asr-multilingual-demo.hf.space').replace(/\/+$/, ''),
      model: env.HF_SPACE_MODEL || 'Ethio-ASR-600M (w2v-bert-2.0)',
      hub: (env.HF_HUB_URL || 'https://huggingface.co').replace(/\/+$/, ''),
      timeoutMs: num(env.HF_TIMEOUT_MS, 35000),
    },
    accessCode: (env.APP_ACCESS_CODE || '').trim(),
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
