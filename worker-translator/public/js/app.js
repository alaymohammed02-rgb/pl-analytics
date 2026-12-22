// Worker Translator: page controller.
import * as api from './api.js';
import { Mic, micSupport, micPermissionState } from './audio.js';
import { Segmenter } from './vad.js';
import { Pipeline } from './pipeline.js';
import { Reader, arabicVoices, ttsSupported } from './tts.js';
import { loadSettings, saveSettings, history } from './store.js';
import { LANGUAGES, arabicName, langInfo } from './languages.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const icon = (name) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#i-' + name);
  s.appendChild(u);
  s.setAttribute('aria-hidden', 'true');
  return s;
};
const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDur = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
};

let settings = loadSettings();
const S = {
  phase: 'idle', // idle | starting | live | paused
  micState: 'stopped',
  session: null,
  health: null,
  wakeLock: null,
  baseWall: 0,
  pipe: { pending: 0, waiting: 0, halted: null },
  ttsState: 'idle',
  hearing: false,
};

// ---------- reading aloud ----------
const reader = new Reader({
  getSettings: () => settings,
  onState: (state, info) => {
    S.ttsState = state;
    if (state === 'voices') fillVoices();
    if (state === 'speaking' || state === 'idle') markSpeaking(state === 'speaking' ? info : null);
    if (state === 'speaking' && settings.whileSpeaking === 'pause' && segmenter.inSpeech) segmenter.flush();
    if (state === 'error') $('stTts').textContent = 'خطأ في القراءة الصوتية: ' + info;
  },
  onSkip: (id) => {
    const it = pipeline.items.get(id);
    if (it) renderItem({ ...it, skipped: true });
  },
});

// ---------- processing ----------
const pipeline = new Pipeline({
  api,
  getSettings: () => settings,
  reader,
  onItem: (it) => { renderItem(it); recordItem(it); },
  onStatus: (st) => { S.pipe = st; onPipeStatus(st); },
  onUsage: (u) => {
    $('useAudio').textContent = `${(u.audioSeconds / 60).toFixed(1)} دقيقة`;
    $('usePass').textContent = String(u.passages);
    $('useTok').textContent = `${u.inputTokens + u.outputTokens}`;
  },
  onAudio: (id, wav) => {
    if (S.session && settings.saveHistory && settings.keepAudio) {
      history.putAudio(id, S.session.id, new Blob([wav], { type: 'audio/wav' })).catch(() => {});
    }
  },
});

const segmenter = new Segmenter({
  sensitivity: settings.sensitivity,
  onSegment: (seg) => {
    pipeline.addPassage({ samples: seg.samples, sampleRate: seg.sampleRate, wallStart: S.baseWall + seg.start * 1000, forced: seg.forced });
  },
  onState: (st) => { S.hearing = st === 'speech'; $('hearing').hidden = !S.hearing || S.phase !== 'live'; if (S.hearing) maybeScroll(); },
});

let levelFrame = 0;
const mic = new Mic({
  onSamples: (samples) => {
    if (S.phase !== 'live') return;
    if (settings.whileSpeaking === 'pause' && reader.busy()) return; // do not hear our own voice
    segmenter.feed(samples);
    if (!levelFrame) levelFrame = requestAnimationFrame(() => { levelFrame = 0; $('meter').style.setProperty('--lvl', segmenter.level.toFixed(2)); });
  },
  onState: (state) => {
    S.micState = state;
    if (state === 'ended' && S.phase === 'live') {
      S.phase = 'paused';
      closeMic();
      showBanner('انقطع الميكروفون (أُغلق أو استخدمه تطبيق آخر). اضغط «متابعة» لإعادة التشغيل.', 'err', { label: 'متابعة', fn: resumeListening });
    }
    if (state === 'muted') segmenter.flush();
    updateStatus();
  },
});

// ---------- status ----------
function updateStatus() {
  const pill = $('status');
  let s = 'idle';
  let text = 'متوقف';
  let title = 'يستمع';
  let meter = 'off';
  if (S.phase === 'starting') { s = 'warn'; text = 'تشغيل الميكروفون…'; title = 'جارٍ تشغيل الميكروفون…'; }
  else if (S.phase === 'paused') { s = 'warn'; text = 'متوقف مؤقتًا'; title = 'متوقف مؤقتًا — الميكروفون مغلق'; }
  else if (S.phase === 'live') {
    if (S.micState === 'live') { s = 'live'; text = 'يستمع'; title = 'يستمع ويترجم'; meter = 'on'; }
    else if (S.micState === 'muted') { s = 'warn'; text = 'الميكروفون موقوف'; title = 'أوقف النظام الميكروفون (مكالمة؟)'; meter = 'warn'; }
    else if (S.micState === 'stalled') { s = 'err'; text = 'لا يصل صوت'; title = 'الميكروفون لا يرسل صوتًا'; meter = 'warn'; }
    else { s = 'warn'; text = 'تشغيل الميكروفون…'; title = 'جارٍ تشغيل الميكروفون…'; }
    if (settings.whileSpeaking === 'pause' && S.ttsState === 'speaking' && S.micState === 'live') { title = 'الاستماع متوقف أثناء القراءة'; meter = 'warn'; }
  }
  pill.dataset.s = s;
  $('statusText').textContent = text;
  $('activeTitle').textContent = title;
  $('meter').dataset.s = meter;
  const active = S.phase !== 'idle';
  $('idleStage').hidden = active;
  $('activeBar').hidden = !active;
  $('recDot').hidden = !(S.phase === 'live' && S.micState === 'live');
  const pause = $('btnPause');
  pause.replaceChildren(icon(S.phase === 'paused' ? 'play' : 'pause'), el('span', '', S.phase === 'paused' ? 'متابعة' : 'إيقاف مؤقت'));
  pause.disabled = S.phase === 'starting';
  $('activeLang').textContent = settings.mode === 'auto' ? 'اكتشاف تلقائي' : arabicName(settings.mode);
  $('hearing').hidden = !(S.hearing && S.phase === 'live');
  $('stMic').textContent = { live: 'يعمل', muted: 'موقوف من النظام', stalled: 'لا يرسل صوتًا', ended: 'انقطع', starting: 'يبدأ', stopped: 'مغلق' }[S.micState] || S.micState;
}

function onPipeStatus(st) {
  const parts = [];
  if (st.pending) parts.push(`قيد المعالجة: ${st.pending}`);
  if (st.waiting) parts.push(`بانتظار الإنترنت: ${st.waiting}`);
  $('queueInfo').textContent = parts.join(' · ');
  if (st.halted && st.error) haltedBanner(st.halted, st.error);
}

function haltedBanner(code, err) {
  if (code === 'access_code_required' || code === 'access_code_not_set') {
    if (S.phase === 'live') pauseListening();
    showBanner(err.message + ' الترجمة متوقفة حتى يُصحَّح ذلك؛ المقاطع المسموعة محفوظة مؤقتًا.', 'err', { label: 'رمز الدخول', fn: openCode });
  } else {
    if (S.phase === 'live') pauseListening();
    showBanner(err.message + ' توقف الاستماع حتى لا يُفقد كلام بلا ترجمة.', 'err', { label: 'إعادة المحاولة', fn: () => { hideBanner(); pipeline.resume(); } });
  }
}

let bannerFn = null;
function showBanner(text, kind = 'err', btn = null) {
  const b = $('banner');
  b.className = 'banner' + (kind === 'err' ? '' : ' ' + kind);
  $('bannerText').textContent = text;
  const bb = $('bannerBtn');
  bannerFn = btn ? btn.fn : null;
  bb.hidden = !btn;
  if (btn) bb.textContent = btn.label;
  b.hidden = false;
}
function hideBanner() { $('banner').hidden = true; }
$('bannerBtn').addEventListener('click', () => bannerFn && bannerFn());

// ---------- feed rendering ----------
const feed = $('feed');
const MAX_CARDS = 250;
const keyOf = (it) => it.seq * 1000 + (it.sub || 0);

function langChips(meta, it) {
  if (it.lang) {
    const info = langInfo(it.lang);
    meta.appendChild(el('span', 'chip', arabicName(it.lang)));
    const src = it.langSource === 'manual' ? 'محددة يدويًا' : it.langSource === 'recognizer' ? 'اكتُشفت تلقائيًا' : it.langSource === 'translator' ? 'من النص' : '';
    if (src) meta.appendChild(el('span', 'chip src', src));
    if (info && !info.listed) meta.appendChild(el('span', 'badge low', 'دقة أقل متوقعة'));
  } else if (it.state !== 'transcribing') {
    meta.appendChild(el('span', 'chip src', 'لغة غير محددة'));
  }
}

function speakerLabel(label) {
  if (!label) return '';
  if (label.startsWith('?')) return 'متحدث غير محدد';
  return 'متحدث ' + label;
}

function cardFor(it, { live = true } = {}) {
  const c = el('article', 'card state-' + it.state);
  c.dataset.id = it.id;
  c.dataset.key = String(keyOf(it));
  const compact = it.state === 'unclear' || it.state === 'disabled';
  if (compact) c.classList.add('compact');
  if (it.uncertain) c.classList.add('uncertain');

  const meta = el('div', 'meta');
  langChips(meta, it);
  if (it.speaker) meta.appendChild(el('span', 'chip spk', speakerLabel(it.speaker)));
  if (typeof it.confidence === 'number' && it.state === 'done') {
    const lvl = it.confidence >= 0.8 ? 3 : it.confidence >= 0.55 ? 2 : 1;
    const conf = el('span', 'conf');
    conf.dataset.l = String(lvl);
    conf.title = `ثقة التعرّف: ${Math.round(it.confidence * 100)}%`;
    conf.setAttribute('aria-label', conf.title);
    conf.append(el('i'), el('i'), el('i'));
    meta.appendChild(conf);
  }
  const time = el('time', '', fmtTime(it.t));
  time.dateTime = new Date(it.t).toISOString();
  meta.appendChild(time);
  c.appendChild(meta);

  const showOrig = settings.showOriginal || compact || it.state === 'translating' || !it.arabic;
  if (it.original && showOrig) {
    const o = el('p', 'orig', it.original);
    o.dir = 'auto';
    if (it.lang) o.lang = it.lang;
    c.appendChild(o);
  }

  if (it.state === 'transcribing') {
    const w = el('div', 'work');
    w.append(el('span', 'spinner'), el('span', '', it.retrying ? `جارٍ إعادة المحاولة (${it.retrying})…` : 'جارٍ التعرّف على الكلام…'));
    c.append(w, el('div', 'shimmer'));
  } else if (it.state === 'translating') {
    const w = el('div', 'work');
    w.append(el('span', 'spinner'), el('span', '', it.retrying ? `جارٍ إعادة المحاولة (${it.retrying})…` : 'جارٍ الترجمة…'));
    c.append(w, el('div', 'shimmer ar-s'));
  } else if (it.state === 'waiting') {
    const w = el('div', 'work');
    w.append(el('span', 'hold'), el('span', '', (it.error && it.error.message) || 'ينتظر، لم يُترجم بعد.'));
    c.appendChild(w);
  } else if (it.state === 'done') {
    const a = el('p', 'ar', it.arabic);
    a.lang = 'ar';
    a.dir = 'rtl';
    c.appendChild(a);
    if (it.note) c.appendChild(el('div', 'note', it.note));
    if (it.skipped) c.appendChild(el('div', 'note', 'لم تُقرأ صوتيًا لأن القراءة تأخرت عن الكلام.'));
  } else if (it.state === 'unclear') {
    c.appendChild(el('div', 'note', 'كلام غير واضح أو ضجيج — لم يُترجم.'));
  } else if (it.state === 'disabled') {
    c.appendChild(el('div', 'note', `لغة غير مفعّلة (${arabicName(it.lang)}) — لم تُترجم. فعّلها من «اللغات».`));
  } else if (it.state === 'error') {
    c.appendChild(el('div', 'err', '⚠ ' + ((it.error && it.error.message) || 'فشلت المعالجة.') + ' لم تُعرض أي ترجمة.'));
  }

  const actions = el('div', 'actions');
  if (it.state === 'done' && it.arabic && ttsSupported()) {
    const b = el('button', 'icon-btn play');
    b.type = 'button';
    b.append(icon('speaker'), el('span', '', 'استمع'));
    b.addEventListener('click', () => reader.playNow(it.id, it.arabic));
    actions.appendChild(b);
  }
  if (it.audioUrl) {
    const b = el('button', 'icon-btn');
    b.type = 'button';
    b.append(icon('play'), el('span', '', 'الصوت الأصلي'));
    b.addEventListener('click', () => new Audio(it.audioUrl).play().catch(() => {}));
    actions.appendChild(b);
  }
  if (live && it.state === 'error' && it.canRetry) {
    const b = el('button', 'icon-btn retry');
    b.type = 'button';
    b.append(icon('retry'), el('span', '', 'إعادة المحاولة'));
    b.addEventListener('click', () => pipeline.retry(it.id));
    actions.appendChild(b);
  }
  if (actions.children.length) c.appendChild(actions);
  return c;
}

function nearBottom() {
  return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;
}
function maybeScroll(wasNear = nearBottom()) {
  if (wasNear) requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }));
}

function renderItem(it) {
  const wasNear = nearBottom();
  const old = feed.querySelector(`[data-id="${CSS.escape(it.id)}"]`);
  if (it.state === 'dropped') { if (old) old.remove(); updateEmpty(); return; }
  const card = cardFor(it);
  if (old) {
    old.replaceWith(card);
  } else {
    const k = keyOf(it);
    let before = null;
    for (let n = feed.lastElementChild; n; n = n.previousElementSibling) {
      if (Number(n.dataset.key) > k) before = n; else break;
    }
    feed.insertBefore(card, before);
    while (feed.children.length > MAX_CARDS) feed.firstElementChild.remove();
    if (!wasNear && S.phase !== 'idle') $('jump').hidden = false;
  }
  if (reader.current && reader.current.id === it.id) card.querySelector('.play')?.classList.add('on');
  updateEmpty();
  maybeScroll(wasNear);
}
function markSpeaking(id) {
  feed.querySelectorAll('.play.on').forEach((b) => b.classList.remove('on'));
  if (id) feed.querySelector(`[data-id="${CSS.escape(id)}"] .play`)?.classList.add('on');
  updateStatus();
}
function updateEmpty() { $('empty').hidden = !(S.phase !== 'idle' && !feed.children.length && !S.hearing); }
$('jump').addEventListener('click', () => { $('jump').hidden = true; window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }); });
window.addEventListener('scroll', () => { if (nearBottom()) $('jump').hidden = true; }, { passive: true });

// ---------- sessions & history ----------
let saveTimer = null;
function recordItem(it) {
  const s = S.session;
  if (!s || !it.id.startsWith(s.id)) return;
  if (it.state === 'dropped') { s.items.delete(it.id); scheduleSave(); return; }
  if (!['done', 'unclear', 'disabled', 'error'].includes(it.state)) return;
  s.items.set(it.id, {
    id: it.id, seq: it.seq, sub: it.sub || 0, t: it.t, state: it.state, lang: it.lang || '', original: it.original || '',
    arabic: it.arabic || '', speaker: it.speaker || '', uncertain: !!it.uncertain, note: it.note || '',
    confidence: typeof it.confidence === 'number' ? it.confidence : null,
    error: it.state === 'error' && it.error ? it.error.message : '', audio: !!settings.keepAudio,
  });
  if (it.lang) s.languages.add(it.lang);
  scheduleSave();
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSession, 800);
}
async function saveSession() {
  const s = S.session;
  if (!s || !settings.saveHistory) return;
  if (!s.items.size) return;
  const items = [...s.items.values()].sort((a, b) => a.seq - b.seq || a.sub - b.sub);
  try {
    await history.save({
      id: s.id, startedAt: s.startedAt, endedAt: s.endedAt || Date.now(), durationMs: activeMs(),
      languages: [...s.languages], items,
    });
  } catch (err) {
    showBanner('تعذّر حفظ السجل على هذا الهاتف: ' + (err && err.message ? err.message : ''), 'warn');
  }
}
function activeMs() {
  const s = S.session;
  if (!s) return 0;
  return s.activeMs + (s.resumedAt ? Date.now() - s.resumedAt : 0);
}

// ---------- start / pause / stop ----------
const MIC_ERRORS = {
  insecure: 'الميكروفون يحتاج اتصالًا آمنًا (https). افتح الموقع من رابطه الآمن.',
  unsupported: 'هذا المتصفح لا يدعم التقاط الصوت المطلوب. استخدم Chrome حديثًا على أندرويد.',
  denied: 'رُفض إذن الميكروفون. في Chrome: اضغط رمز القفل بجانب العنوان ← الأذونات ← الميكروفون ← سماح، ثم اضغط «ابدأ الاستماع» مجددًا.',
  not_found: 'لم يُعثر على ميكروفون في هذا الجهاز.',
  busy: 'الميكروفون مشغول بتطبيق آخر (مكالمة أو تسجيل). أغلقه ثم أعد المحاولة.',
  failed: 'تعذّر تشغيل الميكروفون. أعد المحاولة.',
};

function askConsent() {
  return new Promise((resolve) => {
    const d = $('dlgConsent');
    const chk = $('consentChk');
    chk.checked = false;
    $('consentOk').disabled = true;
    chk.onchange = () => { $('consentOk').disabled = !chk.checked; };
    $('consentOk').onclick = () => { d.close(); localStorage.setItem('wt_consented', '1'); resolve(true); };
    $('consentCancel').onclick = () => { d.close(); resolve(false); };
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

async function ensureServerReady() {
  try {
    S.health = await api.health();
  } catch (err) {
    showBanner('تعذّر الوصول إلى الخادم: ' + err.message, 'err');
    return false;
  }
  renderHealth();
  if (!S.health.configured) {
    showBanner('الخادم غير مُعدّ بعد: يجب إضافة مفتاح Groq (GROQ_API_KEY) أو OpenAI (OPENAI_API_KEY) في إعدادات الخادم. لا يمكن الترجمة بدونه.', 'err');
    return false;
  }
  if (S.health.accessCodeRequired && !api.getAccessCode()) {
    showBanner('أدخل رمز الدخول أولًا.', 'warn', { label: 'رمز الدخول', fn: openCode });
    openCode();
    return false;
  }
  return true;
}

async function startListening() {
  hideBanner();
  const bad = micSupport();
  if (bad) { showBanner(MIC_ERRORS[bad], 'err'); return; }
  if (!(await ensureServerReady())) return;
  if (settings.consentEachSession || !localStorage.getItem('wt_consented')) {
    if (!(await askConsent())) return;
  }
  const id = 's' + Date.now().toString(36);
  S.session = { id, startedAt: Date.now(), endedAt: 0, activeMs: 0, resumedAt: 0, items: new Map(), languages: new Set() };
  pipeline.reset(id);
  feed.replaceChildren();
  ['useAudio', 'usePass', 'useTok'].forEach((k) => { $(k).textContent = '0'; });
  await openMic();
}

async function openMic() {
  S.phase = 'starting';
  updateStatus();
  try {
    await mic.start();
  } catch (err) {
    S.phase = S.session && S.session.activeMs ? 'paused' : 'idle';
    if (S.phase === 'idle') S.session = null;
    showBanner((MIC_ERRORS[err.code] || MIC_ERRORS.failed) + (err.code === 'failed' && err.detail ? ` (${err.detail})` : ''), 'err');
    updateStatus();
    refreshMicPermission();
    return;
  }
  segmenter.reset();
  segmenter.setSensitivity(settings.sensitivity);
  S.baseWall = Date.now();
  S.phase = 'live';
  S.session.resumedAt = Date.now();
  await keepAwake();
  updateStatus();
  updateEmpty();
  refreshMicPermission();
}

function closeMic() {
  segmenter.flush();
  mic.stop();
  if (S.session && S.session.resumedAt) {
    S.session.activeMs += Date.now() - S.session.resumedAt;
    S.session.resumedAt = 0;
  }
  releaseAwake();
}

function pauseListening() {
  if (S.phase !== 'live' && S.phase !== 'starting') return;
  closeMic();
  S.phase = 'paused';
  S.hearing = false;
  updateStatus();
}

async function resumeListening() {
  if (S.phase !== 'paused') return;
  hideBanner();
  if (S.pipe.halted) pipeline.resume();
  await openMic();
}

function stopListening() {
  closeMic();
  reader.stop();
  S.phase = 'idle';
  S.hearing = false;
  if (S.session) {
    S.session.endedAt = Date.now();
    saveSession();
  }
  updateStatus();
  updateEmpty();
}

$('btnStart').addEventListener('click', startListening);
$('btnPause').addEventListener('click', () => (S.phase === 'paused' ? resumeListening() : pauseListening()));
$('btnStop').addEventListener('click', stopListening);

setInterval(() => {
  if (S.session && S.phase !== 'idle') $('timer').textContent = fmtDur(activeMs());
}, 500);

// Keep the screen on while listening (where the browser supports it).
async function keepAwake() {
  if (!('wakeLock' in navigator) || S.wakeLock) return;
  try {
    S.wakeLock = await navigator.wakeLock.request('screen');
    S.wakeLock.addEventListener('release', () => { S.wakeLock = null; });
  } catch { /* not allowed now (e.g. battery saver) */ }
}
function releaseAwake() {
  if (S.wakeLock) S.wakeLock.release().catch(() => {});
  S.wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.phase === 'live') keepAwake();
});

window.addEventListener('offline', () => {
  renderNet();
  if (S.phase !== 'idle') showBanner('لا يوجد اتصال بالإنترنت. يستمر الاستماع، وتُرسل المقاطع للترجمة عند عودة الاتصال (حتى 5 دقائق من الكلام).', 'warn');
});
window.addEventListener('online', () => {
  renderNet();
  if (!$('banner').hidden && $('banner').classList.contains('warn')) hideBanner();
});

// ---------- tabs ----------
function go(tab) {
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.dataset.tab !== tab; });
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.go === tab)));
  if (tab === 'history') renderHistory();
  if (tab === 'settings') { refreshMicPermission(); renderNet(); }
  window.scrollTo({ top: 0 });
  if (tab === 'live') maybeScroll(true);
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));

// ---------- history UI ----------
let openSessionId = null;
const audioUrls = [];
function highlight(parent, text, q) {
  if (!q) { parent.textContent = text; return; }
  const low = text.toLowerCase();
  let i = 0;
  for (;;) {
    const j = low.indexOf(q, i);
    if (j < 0) break;
    parent.append(text.slice(i, j), el('mark', '', text.slice(j, j + q.length)));
    i = j + q.length;
  }
  parent.append(text.slice(i));
}

async function renderHistory() {
  $('histDetail').hidden = true;
  $('histList').hidden = false;
  openSessionId = null;
  let list = [];
  try { list = await history.list(); } catch (err) { showBanner('تعذّر قراءة السجل: ' + err.message, 'warn'); }
  const q = $('histSearch').value.trim().toLowerCase();
  const box = $('histItems');
  box.replaceChildren();
  let shown = 0;
  for (const s of list) {
    const hit = q ? s.items.find((it) => (it.original + ' ' + it.arabic).toLowerCase().includes(q)) : s.items.find((it) => it.arabic) || s.items[0];
    if (q && !hit) continue;
    shown++;
    const b = el('button', 'sess');
    b.type = 'button';
    const title = el('div', 'sess-title');
    title.append(el('span', '', new Date(s.startedAt).toLocaleDateString('ar', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })), el('span', 'muted small', fmtTime(s.startedAt)));
    const sub = el('div', 'sess-sub');
    sub.append(el('span', '', `المدة ${fmtDur(s.durationMs)}`), el('span', '', `· ${s.items.length} مقطع`));
    for (const l of s.languages) sub.appendChild(el('span', 'chip', arabicName(l)));
    const snip = el('div', 'sess-snip');
    if (hit) highlight(snip, q && (hit.original || '').toLowerCase().includes(q) ? hit.original : (hit.arabic || hit.original || ''), q);
    b.append(title, sub, snip);
    b.addEventListener('click', () => openSession(s.id));
    box.appendChild(b);
  }
  $('histEmpty').hidden = shown > 0;
  if (!shown) $('histEmpty').textContent = q ? 'لا نتائج لهذا البحث.' : 'لا توجد جلسات محفوظة.';
}

async function openSession(id) {
  const s = await history.get(id);
  if (!s) return renderHistory();
  openSessionId = id;
  audioUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  $('histList').hidden = true;
  $('histDetail').hidden = false;
  $('histTitle').textContent = new Date(s.startedAt).toLocaleString('ar', { dateStyle: 'full', timeStyle: 'short' });
  $('histMeta').textContent = `المدة ${fmtDur(s.durationMs)} · ${s.items.length} مقطع · ${s.languages.map(arabicName).join('، ') || '—'}`;
  const box = $('histFeed');
  box.replaceChildren();
  for (const it of s.items) {
    let audioUrl = '';
    if (it.audio) {
      try {
        const rec = await history.getAudio(it.id.split('.')[0]);
        if (rec && rec.blob && !it.sub) { audioUrl = URL.createObjectURL(rec.blob); audioUrls.push(audioUrl); }
      } catch { /* no audio */ }
    }
    box.appendChild(cardFor({ ...it, error: it.error ? { message: it.error } : null, audioUrl }, { live: false }));
  }
  window.scrollTo({ top: 0 });
}

$('histSearch').addEventListener('input', () => renderHistory());
$('histBack').addEventListener('click', renderHistory);
$('histDelete').addEventListener('click', async () => {
  if (!openSessionId) return;
  if (!(await confirmDlg('حذف الجلسة', 'ستُحذف هذه الجلسة (والصوت المحفوظ معها إن وُجد) من هذا الهاتف نهائيًا.'))) return;
  await history.remove(openSessionId);
  renderHistory();
});
$('histClear').addEventListener('click', async () => {
  if (!(await confirmDlg('حذف كل السجل', 'ستُحذف كل الجلسات والأصوات المحفوظة من هذا الهاتف نهائيًا.'))) return;
  await history.clear();
  renderHistory();
});

function confirmDlg(title, text) {
  return new Promise((resolve) => {
    const d = $('dlgConfirm');
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmYes').onclick = () => { d.close(); resolve(true); };
    $('confirmNo').onclick = () => { d.close(); resolve(false); };
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

// ---------- languages UI ----------
function renderLangs() {
  const mode = $('modeList');
  mode.replaceChildren();
  const opts = [{ code: 'auto', ar: 'تلقائي (اكتشاف اللغة)', listed: true }, ...LANGUAGES];
  for (const l of opts) {
    const row = el('label', 'row');
    const main = el('span', 'row-main');
    main.appendChild(el('span', 'row-title', l.ar));
    if (l.en) main.appendChild(el('span', 'row-sub', l.en));
    row.appendChild(main);
    if (l.listed === false) row.appendChild(el('span', 'badge low', 'دقة أقل متوقعة'));
    const r = el('input', 'radio');
    r.type = 'radio';
    r.name = 'mode';
    r.value = l.code;
    r.checked = settings.mode === l.code;
    r.addEventListener('change', () => { settings.mode = l.code; persist(); });
    row.appendChild(r);
    mode.appendChild(row);
  }
  const en = $('enabledList');
  en.replaceChildren();
  for (const l of LANGUAGES) {
    const row = el('label', 'row');
    const main = el('span', 'row-main');
    main.append(el('span', 'row-title', l.ar), el('span', 'row-sub', l.en));
    row.appendChild(main);
    if (!l.listed) row.appendChild(el('span', 'badge low', 'دقة أقل متوقعة'));
    const sw = el('span', 'switch');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.enabled[l.code];
    cb.addEventListener('change', () => { settings.enabled[l.code] = cb.checked; persist(); });
    sw.append(cb, el('span'));
    row.appendChild(sw);
    en.appendChild(row);
  }
}

// ---------- settings UI ----------
function persist() {
  saveSettings(settings);
  applySettings();
}
function applySettings() {
  document.documentElement.dataset.size = settings.textSize;
  document.querySelectorAll('[data-set]').forEach((i) => { i.checked = !!settings[i.dataset.set]; });
  document.querySelectorAll('[data-seg]').forEach((g) => {
    g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(settings[g.dataset.seg] === b.dataset.v)));
  });
  $('keepAudio').checked = !!settings.keepAudio;
  $('rate').value = String(settings.rate);
  $('rateVal').textContent = `${Number(settings.rate).toFixed(1)}×`;
  segmenter.setSensitivity(settings.sensitivity);
  updateStatus();
}
document.querySelectorAll('[data-set]').forEach((i) => i.addEventListener('change', () => {
  settings[i.dataset.set] = i.checked;
  persist();
  if (i.dataset.set === 'showOriginal') rerenderFeed();
}));
document.querySelectorAll('[data-seg]').forEach((g) => g.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  settings[g.dataset.seg] = b.dataset.v;
  persist();
}));
$('keepAudio').addEventListener('change', async (e) => {
  if (e.target.checked) {
    const ok = await confirmDlg('حفظ الصوت', 'سيُحفظ صوت كل مقطع على هذا الهاتف مع النص. لا تفعّل هذا إلا إذا وافق كل من سيُسجَّل صوته. يمكنك حذفه من السجل في أي وقت.');
    settings.keepAudio = ok;
    if (ok) settings.saveHistory = true;
  } else settings.keepAudio = false;
  persist();
});
$('rate').addEventListener('input', () => { settings.rate = Number($('rate').value); persist(); });
$('voiceSel').addEventListener('change', () => { settings.voiceURI = $('voiceSel').value; persist(); });
$('testVoice').addEventListener('click', () => {
  if (!reader.playNow('test-' + Date.now(), 'مرحبًا، هذا صوت الترجمة العربية.')) showBanner('القراءة الصوتية غير مدعومة في هذا المتصفح.', 'warn');
});

function rerenderFeed() {
  for (const it of pipeline.items.values()) renderItem(it);
}

function fillVoices() {
  const sel = $('voiceSel');
  const voices = arabicVoices();
  sel.replaceChildren();
  if (!ttsSupported()) {
    $('voiceNote').textContent = 'هذا المتصفح لا يدعم القراءة الصوتية.';
    $('stTts').textContent = 'غير مدعومة';
    sel.disabled = true;
    return;
  }
  const auto = el('option', '', 'تلقائي');
  auto.value = '';
  sel.appendChild(auto);
  for (const v of voices) {
    const o = el('option', '', `${v.name} (${v.lang})`);
    o.value = v.voiceURI;
    sel.appendChild(o);
  }
  sel.value = voices.some((v) => v.voiceURI === settings.voiceURI) ? settings.voiceURI : '';
  sel.disabled = !voices.length;
  if (voices.length) {
    $('voiceNote').textContent = `${voices.length} صوت عربي متاح على هذا الجهاز`;
    $('stTts').textContent = 'متاحة';
  } else {
    $('voiceNote').textContent = 'لا يوجد صوت عربي مثبت. في أندرويد: الإعدادات ← تحويل النص إلى كلام ← محرك Google ← تثبيت بيانات الصوت ← العربية.';
    $('stTts').textContent = 'لا يوجد صوت عربي (سيُجرّب الصوت الافتراضي)';
  }
}

async function refreshMicPermission() {
  const p = await micPermissionState();
  const base = { live: 'يعمل الآن', muted: 'موقوف من النظام', stalled: 'لا يرسل صوتًا', ended: 'انقطع' }[S.micState];
  const perm = { granted: 'الإذن ممنوح', denied: 'الإذن مرفوض', prompt: 'سيُطلب الإذن', unknown: '' }[p] || '';
  $('stMic').textContent = [base || 'مغلق', perm].filter(Boolean).join(' · ');
}
function renderNet() {
  $('stNet').textContent = navigator.onLine === false ? 'غير متصل' : 'متصل';
  $('stNet').className = navigator.onLine === false ? 'status-bad' : 'status-ok';
}
function renderHealth() {
  const h = S.health;
  const st = $('stServer');
  if (!h) { st.textContent = 'غير متاح'; st.className = 'status-bad'; return; }
  st.textContent = h.configured ? (h.accessCodeRequired ? 'مُعدّ · رمز الدخول مطلوب' : 'مُعدّ') : 'غير مُعدّ: مفتاح الخدمة مفقود';
  st.className = h.configured ? 'status-ok' : 'status-bad';
  $('modelsLine').textContent = `النماذج: ${h.models.transcribe} (التعرّف) · ${h.models.translate} (الترجمة)${h.models.diarize ? ` · ${h.models.diarize} (تمييز المتحدثين)` : ''}`;
  const groq = h.provider === 'groq';
  document.querySelectorAll('.ai-name').forEach((n) => { n.textContent = groq ? 'Groq' : 'OpenAI'; });
  $('costNote').textContent = groq
    ? 'الأرقام من ردود Groq. في الخطة المجانية لا يوجد سعر، لكن لها حدود بالدقيقة وباليوم. القراءة الصوتية بصوت الهاتف مجانية.'
    : 'الأرقام من ردود OpenAI نفسها. السعر يُحسب على دقائق الصوت ورموز الترجمة؛ راجع صفحة أسعار OpenAI. القراءة الصوتية بصوت الهاتف مجانية.';
  const sep = document.querySelector('[data-set="diarize"]');
  sep.disabled = h.diarize === false;
  if (sep.disabled) sep.checked = false;
  $('diarizeSub').textContent = h.diarize === false
    ? 'غير متاح مع Groq.'
    : '«متحدث 1، 2…» مؤقتة وليست هوية أحد، وقد تخطئ. تستخدم نموذجًا آخر بلا اكتشاف تلقائي للّغة ولا نسبة ثقة.';
  $('ethioNote').textContent = h.ethio
    ? 'الأمهرية والتغرينية: اخترها يدويًا قبل الكلام، فالاكتشاف التلقائي لا يعرف التغرينية. اختيار أي منهما يفهم الاثنتين. يُرسل صوتهما إلى Hugging Face بدل ' + (groq ? 'Groq' : 'OpenAI') + '.'
    : 'التغرينية لا تعمل بعد: تحتاج مفتاح Hugging Face المجاني (HF_TOKEN) في إعدادات الخادم. والأمهرية ضعيفة جدًا بدونه.';
  $('ethioPriv').hidden = !h.ethio;
  segmenter.setPacing(groq); // longer passages: fewer requests against the free limits
}

async function runCheck() {
  const st = $('stApi');
  st.textContent = 'جارٍ الفحص…';
  st.className = '';
  try {
    S.health = await api.health();
    renderHealth();
    const r = await api.check();
    const bad = Object.entries(r.models).filter(([, v]) => v !== 'ok');
    st.textContent = bad.length ? 'المفتاح يعمل، لكن: ' + bad.map(([m, v]) => `${m} (${v})`).join('، ') : 'متصل · المفتاح يعمل';
    st.className = bad.length ? 'status-warn' : 'status-ok';
    return true;
  } catch (err) {
    st.textContent = err.message + (err.detail ? ` (${err.detail})` : '');
    st.className = 'status-bad';
    return err;
  }
}
$('btnCheck').addEventListener('click', runCheck);

function openCode() {
  const d = $('dlgCode');
  $('codeInput').value = api.getAccessCode();
  $('codeMsg').textContent = '';
  $('codeSave').onclick = async () => {
    api.setAccessCode($('codeInput').value.trim());
    $('codeMsg').textContent = 'جارٍ الفحص…';
    const r = await runCheck();
    if (r === true) {
      $('codeMsg').textContent = 'تم: الرمز صحيح والاتصال يعمل.';
      setTimeout(() => d.close(), 700);
      hideBanner();
      if (S.pipe.halted) pipeline.resume();
    } else {
      $('codeMsg').textContent = r.code === 'access_code_required' ? 'الرمز غير صحيح.' : r.message;
    }
  };
  $('codeCancel').onclick = () => d.close();
  if (!d.open) d.showModal();
}
$('btnCode').addEventListener('click', openCode);

// ---------- init ----------
async function init() {
  renderLangs();
  applySettings();
  fillVoices();
  renderNet();
  refreshMicPermission();
  try {
    S.health = await api.health();
    renderHealth();
    if (!S.health.configured) showBanner('الخادم غير مُعدّ بعد: أضف مفتاح Groq (GROQ_API_KEY) أو OpenAI (OPENAI_API_KEY) في إعدادات الخادم. التفاصيل في ملف README.', 'warn');
  } catch (err) {
    renderHealth();
    showBanner('تعذّر الوصول إلى الخادم: ' + err.message, 'warn');
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
init();

// Exposed for automated tests only (no secrets here).
window.__wt = { S, mic, pipeline, segmenter, reader, settings: () => settings };
