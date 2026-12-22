// Languages the app shows as choices. Shared by the browser and the server.
//
// `listed`: true when the language is on OpenAI's published list of
// speech-to-text languages that reached under 50% word error rate. That list
// was last checked from OpenAI's guide (not re-checkable from the build
// machine: OpenAI's docs host was unreachable). Bengali, Malayalam and Punjabi
// are recognised by the models but are NOT on that list, so the app says
// "lower accuracy expected" for them instead of advertising support.
//
// Any other language the recogniser returns is still shown (by its code and
// the browser's own Arabic name for it); it is simply not a preset choice.

export const LANGUAGES = [
  { code: 'ur', en: 'Urdu', ar: 'الأردية', listed: true },
  { code: 'hi', en: 'Hindi', ar: 'الهندية', listed: true },
  { code: 'bn', en: 'Bengali', ar: 'البنغالية', listed: false },
  { code: 'en', en: 'English', ar: 'الإنجليزية', listed: true },
  { code: 'ne', en: 'Nepali', ar: 'النيبالية', listed: true },
  { code: 'ml', en: 'Malayalam', ar: 'المالايالامية', listed: false },
  { code: 'ta', en: 'Tamil', ar: 'التاميلية', listed: true },
  { code: 'pa', en: 'Punjabi', ar: 'البنجابية', listed: false },
  { code: 'tl', en: 'Tagalog (Filipino)', ar: 'التاغالوغية (الفلبينية)', listed: true },
  { code: 'id', en: 'Indonesian', ar: 'الإندونيسية', listed: true },
  { code: 'ar', en: 'Arabic', ar: 'العربية', listed: true },
  { code: 'am', en: 'Amharic', ar: 'الأمهرية', listed: false },
  { code: 'ti', en: 'Tigrinya', ar: 'التغرينية', listed: false },
  { code: 'so', en: 'Somali', ar: 'الصومالية', listed: false },
  { code: 'sw', en: 'Swahili', ar: 'السواحلية', listed: true },
  { code: 'ps', en: 'Pashto', ar: 'البشتو', listed: false },
  { code: 'fa', en: 'Persian', ar: 'الفارسية', listed: true },
  { code: 'si', en: 'Sinhala', ar: 'السنهالية', listed: false },
  { code: 'my', en: 'Burmese', ar: 'البورمية', listed: false },
  { code: 'zh', en: 'Chinese', ar: 'الصينية', listed: true },
  { code: 'vi', en: 'Vietnamese', ar: 'الفيتنامية', listed: true },
  { code: 'th', en: 'Thai', ar: 'التايلندية', listed: true },
  { code: 'ko', en: 'Korean', ar: 'الكورية', listed: true },
  { code: 'ja', en: 'Japanese', ar: 'اليابانية', listed: true },
  { code: 'es', en: 'Spanish', ar: 'الإسبانية', listed: true },
  { code: 'fr', en: 'French', ar: 'الفرنسية', listed: true },
  { code: 'it', en: 'Italian', ar: 'الإيطالية', listed: true },
  { code: 'de', en: 'German', ar: 'الألمانية', listed: true },
  { code: 'pt', en: 'Portuguese', ar: 'البرتغالية', listed: true },
  { code: 'ru', en: 'Russian', ar: 'الروسية', listed: true },
  { code: 'tr', en: 'Turkish', ar: 'التركية', listed: true },
];

export const CODES = LANGUAGES.map((l) => l.code);

// Whisper-style full names some models return instead of codes.
const NAME_TO_CODE = {
  urdu: 'ur', hindi: 'hi', bengali: 'bn', bangla: 'bn', english: 'en', nepali: 'ne',
  malayalam: 'ml', tamil: 'ta', punjabi: 'pa', panjabi: 'pa', tagalog: 'tl', filipino: 'tl',
  indonesian: 'id', arabic: 'ar', persian: 'fa', farsi: 'fa', pashto: 'ps', sinhala: 'si',
  telugu: 'te', marathi: 'mr', kannada: 'kn', gujarati: 'gu', swahili: 'sw', amharic: 'am',
  turkish: 'tr', russian: 'ru', chinese: 'zh', french: 'fr', spanish: 'es', malay: 'ms',
  thai: 'th', vietnamese: 'vi', burmese: 'my', khmer: 'km', somali: 'so', oromo: 'om',
  tigrinya: 'ti', uzbek: 'uz', german: 'de', italian: 'it', portuguese: 'pt', korean: 'ko',
  japanese: 'ja', sinhalese: 'si', myanmar: 'my', mandarin: 'zh',
};

/** Normalise "en-US", "EN", "english", "fil" to a short lowercase code, or '' if unusable. */
export function normalizeLang(value) {
  if (typeof value !== 'string') return '';
  let v = value.trim().toLowerCase();
  if (!v) return '';
  if (NAME_TO_CODE[v]) return NAME_TO_CODE[v];
  v = v.split(/[-_]/)[0];
  if (v === 'fil') return 'tl';
  if (v === 'pan') return 'pa';
  return /^[a-z]{2,3}$/.test(v) ? v : '';
}

export function langInfo(code) {
  return LANGUAGES.find((l) => l.code === code) || null;
}

/** Arabic display name for any code (preset list first, then Intl.DisplayNames). */
export function arabicName(code) {
  const l = langInfo(code);
  if (l) return l.ar;
  if (!code) return 'غير معروفة';
  try {
    const dn = new Intl.DisplayNames(['ar'], { type: 'language' });
    const n = dn.of(code);
    if (n && n !== code) return n;
  } catch { /* old browser */ }
  return code;
}
