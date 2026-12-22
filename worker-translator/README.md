# Worker Translator (مترجم العمّال)

A mobile-first website that listens through the phone's microphone and shows
every intelligible thing said nearby, in any of the supported languages, as
Arabic text, and reads it aloud. It is meant for face-to-face conversations:
the screen always shows when the microphone is on, a large button stops it at
once, and each session starts by confirming that the people present know
their speech is being translated.

- **Arabic quick start:** [below](#دليل-سريع-بالعربية)
- **What was tested and what was not:** [Testing](#testing)

## How it works

```
Microphone ─► AudioWorklet (in the phone) ─► 16 kHz ─► speech detector ─► passage (WAV, in memory)
           ─► /api/transcribe (our server) ─► OpenAI gpt-transcribe ─► text + detected language + confidence
           ─► /api/translate  (our server) ─► OpenAI gpt-5.4-mini   ─► Arabic + language check + "unclear"/"uncertain"
           ─► card on screen (original + Arabic + time + language [+ speaker]) ─► phone's Arabic voice (queue)
```

- **Speech detection runs on the phone.** Silence is never sent, so it costs nothing. A passage ends after
  0.7 s of pause. Continuous speech is cut at the quietest moment at most every 15 s, and the next passage
  starts exactly there, so no audio falls between passages (checked in a test).
- **Order and duplicates.** Every passage gets a number when it closes. Results are shown and read aloud in
  that order, whatever order the network answers in. A passage that succeeded is never sent again.
- **Network loss.** Listening goes on. Passages wait in memory (up to 5 minutes of speech) and are sent when
  the connection returns. Busy or failed requests are retried with back-off. A card that still fails says
  what failed, shows **no** translation, and offers a retry.
- **Fatal errors** (wrong key, no credit, wrong access code, server not set up): listening pauses and a
  banner says why. Captured passages are kept and resume once the problem is fixed.
- **Reading aloud** uses the phone's own text-to-speech voice (free, works offline). It reads one translation
  at a time, never repeats one by itself, and skips old ones if it falls far behind.
  OpenAI's own speech models were not used: OpenAI's SDK marks them deprecated, shutting down on 6 January 2027.
- **Echo.** The microphone can hear the phone's own voice. The app recognises Arabic that is (nearly) the
  same sentence it just read and drops it. You can also choose "stop listening while reading".
- **Speakers (experimental, off by default).** With "تمييز المتحدثين" on, passages go to
  `gpt-4o-transcribe-diarize`. The first 2–6 s of each new voice is kept in memory and sent with later
  passages as a reference, so "Speaker 1" stays speaker 1. These are temporary labels, never identities.
  This model has no language detection and no confidence (the translator identifies the language). When two
  voices overlap, both cards say so and are marked uncertain. OpenAI lists this model to shut down on
  26 February 2027. With the option off, no speaker labels are shown at all: none are invented.
- **Confidence.** `gpt-transcribe` returns token log-probabilities. The card shows exp(mean log-prob) as 1–3
  bars. Below 0.55 the card is marked uncertain. These thresholds were not tuned on real speech.
- **History** is saved only on the phone (IndexedDB), as text. Audio is saved only if you turn on
  "حفظ الصوت" (it asks for confirmation). Search, delete one, delete all.

### Why this architecture

OpenAI's docs site could not be reached from the build machine. The API shapes were read from the official
`openai` Node SDK, version 7.80. It lists:

- `gpt-transcribe`: file transcription that returns detected languages and log-probs;
- `gpt-4o-transcribe-diarize`: speaker labels;
- `gpt-realtime-translate`: a WebSocket speech-to-speech translation API.

The realtime translation API streams one translated voice and text with no per-passage language, speaker,
timestamp or confidence, and could not be tested at all from here. So the app uses passages plus
transcription plus a text model:

- every requirement in the brief maps onto it;
- the key stays on the server;
- it was tested end to end.

The cost is latency: a translation appears about 1–4 s after the speaker pauses (estimate, not measured
against the real API). It does not appear word by word.

## Supported languages

Preset choices: Urdu, Hindi, Bengali, English, Nepali, Malayalam, Tamil, Punjabi, Tagalog, Indonesian,
Arabic. Any other language the recogniser returns is shown and translated too ("ترجمة اللغات الأخرى"
switches this off).

**Bengali, Malayalam, Punjabi, Amharic, Somali, Pashto, Sinhala and Burmese are marked "lower accuracy expected".** They are not on OpenAI's published
list of well-supported speech-to-text languages (the list as last published; it could not be re-checked
from here). The app does not hide them, but it does not advertise them as fully supported.

Detection can be wrong between close languages, Hindi/Urdu above all, because spoken Hindustani is largely
shared. The card says whether the language came from the recogniser, from the text, or from your manual
choice. If detection is wrong, pick the speaker's language in **اللغات**.

## Groq (free plan)

Set `GROQ_API_KEY` instead of (or as well as) `OPENAI_API_KEY` and the app uses
Groq: `whisper-large-v3` for recognition and `openai/gpt-oss-120b` for the
translation (`openai/gpt-oss-20b` when the first is out of free requests).
`AI_PROVIDER=openai` keeps OpenAI when both keys are set.

- The free plan has per-minute and per-day limits. **They are small and change**:
  third-party pages in December 2026 report 10 requests a minute and 100 a day
  per model (not verified: Groq's pages could not be opened from the build
  machine). Check your own limits in the Groq console.
- To spend fewer requests the app cuts longer passages on Groq (pause of 1.4 s,
  at most 24 s), so translations arrive a little later.
- A short "slow down" is waited out; a daily limit stops listening and says so.
- No speaker separation.
- Not tried against the real Groq service: tested with the local test double.

## Amharic and Tigrinya (free, Hugging Face)

Whisper has no Tigrinya. On one clear recording each (15-18 s, the Space's own
examples) `whisper-large-v3` took Tigrinya for Pashto or Arabic and wrote
repeated letters for Amharic. So with `HF_TOKEN` set these two languages are
recognised by [Ethio-ASR 600M](https://huggingface.co/badrex/Ethio-ASR-multilingual-600M)
(CC-BY-4.0, Ethio-ASR team), running in its authors' public
[Hugging Face Space](https://huggingface.co/spaces/badrex/Ethio-ASR-multilingual-demo).
The text is then translated by the main AI service like any other language.

- **Token:** a free Hugging Face account, then a *Fine-grained* token with **no
  permission ticked**. It is sent to a public Space and only says whose free
  minutes are used.
- **Accuracy (the authors' test):** 23% of words wrong in Amharic, 35% in
  Tigrinya. Real noise will be worse.
- **Limit:** a free account has 5 GPU minutes a day (Hugging Face docs, Dec
  2026). The Space asks for 60 s per request, so the last minute may be refused.
  How many passages that gives was not measured.
- **Choose the language by hand** in اللغات: automatic detection cannot find
  Tigrinya. Either choice hears both, and the card shows which one was heard.
- **Dependence:** the Space belongs to someone else. It can sleep, change or
  close, and its audio retention is not known. `HF_SPACE_URL` points the app to
  your own copy (free accounts older than 30 days may host two).
- **Tested:** the model itself, run on this machine on the two recordings; the
  real Space's protocol up to its "no free minutes" answer; the rest with a
  stand-in. **Not tested:** a successful answer from the real Space, a real
  token, and the Arabic translation of real Tigrinya.

## Costs (paid OpenAI usage; OpenAI is not free to run)

| Part | Billed by | Price seen (Dec 2026) |
|---|---|---|
| Recognition, `gpt-transcribe` | minutes of speech sent (silence is not sent) | $0.0045 / minute |
| Translation, `gpt-5.4-mini` | tokens | $0.75 per 1M input, $4.50 per 1M output |
| Reading aloud | the phone's own voice | free |
| Hosting on Vercel's Hobby plan | — | free within its limits |

Prices are from OpenAI's model pages as shown in search results ([gpt-transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe),
[gpt-5.4-mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)); check them before relying on them.

**Rough estimate:** one hour of non-stop talk is about 700 passages. That costs about $0.27 for recognition
plus roughly $0.5–1.5 for translation (about 500 input and 150–300 output tokens per passage, reasoning
included). A typical day with talk only part of the time costs much less. These are estimates, not
measurements: the Settings tab shows the real minutes and tokens OpenAI reported for the session.

Set a monthly budget limit in your OpenAI account. The server also has an approximate daily cap,
`MAX_AUDIO_MINUTES_PER_DAY` (default 240).

## Security and privacy

- The OpenAI key is read only on the server (`OPENAI_API_KEY`) and never sent to the browser.
- **Access code.** Set `APP_ACCESS_CODE`; the app asks for it once per phone. Without it, a hosted server
  refuses every request: only `localhost` works, so a forgotten setting never opens your key to strangers.
  The code is compared in constant time.
- **Validation.** Uploads must be 16-bit mono WAV, 0.25–60 s, at most 3 MB. Language codes, speaker
  references and text lengths are all checked.
- **Limits.** Per-IP rate limit (60 requests a minute) and a daily audio cap. Both are per server instance
  and approximate on Vercel.
- **Retention.** Audio is held in memory for the request only, and the server stores nothing.
  History stays on the phone.
- **Headers.** A strict Content-Security-Policy (no inline scripts or styles, no third-party hosts), and
  `Permissions-Policy` allows the microphone only for this site.

## Install and run (computer)

Needs Node.js 20 or newer. There are no runtime dependencies (no `npm install` needed to run).

```bash
cd worker-translator
cp .env.example .env          # then put your key in OPENAI_API_KEY
npm run dev                   # http://localhost:3000
```

On the same computer `localhost` is a secure context, so the microphone works. A phone on the same Wi-Fi
**cannot** use `http://<computer-ip>:3000`: browsers allow the microphone only over HTTPS. Use the
deployment below.

## Deploy (Vercel, from a phone)

1. Sign in at vercel.com → **Add New → Project** → import this GitHub repository.
2. Set **Root Directory** to `worker-translator`, and **Framework Preset** to `Other`.
   `vercel.json` already sets the output folder (`public`) and the functions in `api/`.
3. Under **Environment Variables**, add:
   - `OPENAI_API_KEY` = your key, from platform.openai.com → API keys;
   - `APP_ACCESS_CODE` = a long passphrase you choose, e.g. four random words.
4. **Deploy.** Open the `https://…vercel.app` address in Chrome on Android.

After changing an environment variable, redeploy: **Deployments → ⋯ → Redeploy**.

Any Node host that runs `node server.js` behind HTTPS also works.

## Android Chrome checklist

1. Open the HTTPS address in Chrome. Chrome menu → **Add to Home screen / Install app** (optional).
2. Settings tab → **رمز الدخول** → enter the access code → **فحص الاتصال**. It should say
   "متصل · المفتاح يعمل".
3. If the voice list says there is no Arabic voice: Android **Settings → Text-to-speech → Google engine →
   Install voice data → Arabic**. Then **تجربة**.
4. Live tab → **ابدأ الاستماع** → confirm → allow the microphone.
5. Things to try, and to report back if they fail:
   - Urdu, Hindi, Bengali sentences, one after another;
   - two people taking turns;
   - several minutes of talk;
   - airplane mode for 20 s in the middle of a session, then back on;
   - an incoming call during a session;
   - deny the microphone, then allow it from the lock icon;
   - reading aloud on, then off.

Browser limits, stated plainly:

- The site hears only the phone's microphone. It cannot capture audio from other apps or calls.
- With the screen locked or Chrome in the background, Android may stop the microphone. The app keeps the
  screen awake while listening where Chrome allows it (Wake Lock). If audio stops arriving, the status says
  "لا يصل صوت" instead of "يستمع".
- A phone call takes the microphone. The status says so, and listening resumes when the call ends (if
  Android gives the microphone back; otherwise press **متابعة**).
- The quality of the Arabic voice depends on the voices installed on the phone.

## Testing

```bash
npm test             # 27 unit tests: audio, speech detection, queue, server, security (no network)
npm run test:e2e     # 13 browser scenarios in Chromium with a fake microphone (needs Playwright)
```

The end-to-end tests run the real page, the real server and the real audio path:

- Chromium's fake microphone plays generated audio files;
- OpenAI is replaced by a local **test double** (`tests/mock-openai.js`) that answers from a script.

So they prove the plumbing, the order, the errors and the interface. They do **not** prove recognition or
translation quality. Screenshots and `results.json` are written to `tests/e2e/out/`.

| # | Scenario | Status |
|---|---|---|
| 1–3 | Urdu, Hindi, Bengali each detected, shown and translated | Pipeline tested with scripted answers. Real recognition quality **not verified** (no API key here) |
| 4 | Two people alternating languages | Tested with scripted speaker segments (labels stay stable across passages) |
| 5 | Several people in one session | Tested (3 voices, overlap flagged) with scripted answers |
| 6 | Several minutes of continuous speech | Tested with 34 s in the browser (3 passages, no gap) and 40 s in unit tests. Hours-long sessions not tested |
| 7 | Internet drops and returns | Tested in the browser: passages wait, then are sent once each, in order |
| 8 | Microphone permission denied | Tested with the browser's real denial error, simulated: headless Chromium cannot show the prompt |
| 9 | Arabic reading aloud on | Queue tested: each read once, in order. The real voice was not heard (no audio output here) |
| 10 | Reading aloud off, text continues | Tested |
| — | Wrong key, no credit, failed translation and retry, access code, missing key, disabled language, unclear speech, pause and resume, call mutes microphone, microphone lost | Tested |
| — | A real Android phone, real OpenAI calls, real noisy workplace | **Not tested**: first thing to do once a key is set |

## Files

```
worker-translator/
  api/            Vercel functions: health, check, transcribe, translate
  lib/            server code: OpenAI calls, validation, access code, limits, WAV reader
  public/         the app (no build step): index.html, styles.css, js/, fonts/ (IBM Plex Sans Arabic, OFL), icons/
  server.js       local server (same handlers as Vercel)
  tests/          unit tests, e2e runner, OpenAI test double, synthetic audio
  .env.example    every setting, without values
```

---

## دليل سريع بالعربية

**ما هو؟** موقع يعمل على متصفح Chrome في أندرويد. تضع الهاتف قرب المتحدثين وتضغط «ابدأ الاستماع»، فيظهر
كل كلام مسموع مترجمًا إلى العربية (مع النص الأصلي واللغة والوقت)، ويُقرأ بصوت عربي.

**ما تحتاجه:**

1. مفتاح OpenAI (مدفوع حسب الاستخدام) من platform.openai.com.
2. حساب مجاني في Vercel لنشر الموقع برابط https (الميكروفون لا يعمل إلا على https).

**النشر من الهاتف:**

1. في vercel.com: **Add New → Project**، ثم اختر هذا المستودع.
2. ضع **Root Directory** = `worker-translator`.
3. أضف متغيرين في **Environment Variables**:
   - `OPENAI_API_KEY` = مفتاحك.
   - `APP_ACCESS_CODE` = رمز سري تختاره (كلمات عدة).
4. اضغط **Deploy**، ثم افتح الرابط في Chrome.
5. في تبويب «الإعدادات» ← «رمز الدخول»: اكتب الرمز، ثم «فحص الاتصال».

**التكلفة التقريبية:** دقيقة الكلام نحو 0.0045 دولار للتعرّف، والترجمة نحو 0.5 إلى 1.5 دولار لكل ساعة كلام
متواصل (تقدير). الصمت مجاني. ضع حدًا شهريًا للإنفاق في حساب OpenAI.

**مهم:**

- أخبر الحاضرين أن كلامهم يُترجَم.
- البنغالية والمالايالامية والبنجابية دقتها أقل.
- قد يخلط الاكتشاف التلقائي بين الهندية والأردية. عندها اختر اللغة يدويًا من «اللغات».
