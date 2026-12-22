// Local storage on this phone only: settings (localStorage) and conversation
// history (IndexedDB). Nothing here is sent to the server.

export const DEFAULT_SETTINGS = {
  mode: 'auto', // 'auto' or a language code
  enabled: { ur: true, hi: true, bn: true, en: true, ne: true, ml: true, ta: true, pa: true, tl: true, id: true, ar: true,
    am: true, ti: true, so: true, sw: true, ps: true, fa: true, si: true, my: true, zh: true, vi: true, th: true, ko: true, ja: true,
    es: true, fr: true, it: true, de: true, pt: true, ru: true, tr: true },
  hintEnabled: false, // send the enabled languages to the recogniser as a hint
  translateUnknown: true, // translate languages that are not in the preset list
  style: 'msa', // 'msa' | 'gulf'
  diarize: false,
  autoSpeak: true,
  voiceURI: '',
  rate: 1,
  whileSpeaking: 'listen', // 'listen' (filter echoes) | 'pause'
  textSize: 'l',
  showOriginal: true,
  saveHistory: true,
  keepAudio: false,
  consentEachSession: true,
  sensitivity: 'normal',
};

const SKEY = 'wt_settings_v1';

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SKEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...s, enabled: { ...DEFAULT_SETTINGS.enabled, ...(s.enabled || {}) } };
  } catch {
    return { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled } };
  }
}

export function saveSettings(s) {
  localStorage.setItem(SKEY, JSON.stringify(s));
}

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('worker-translator', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('audio')) {
          const a = d.createObjectStore('audio', { keyPath: 'id' });
          a.createIndex('session', 'session');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    let out;
    Promise.resolve(fn(t.objectStore(store), (v) => { out = v; })).catch(reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const wrap = (req, set) => { req.onsuccess = () => set(req.result); };

export const history = {
  save: (session) => tx('sessions', 'readwrite', (s) => { s.put(session); }),
  get: (id) => tx('sessions', 'readonly', (s, set) => wrap(s.get(id), set)),
  async list() {
    const all = (await tx('sessions', 'readonly', (s, set) => wrap(s.getAll(), set))) || [];
    return all.sort((a, b) => b.startedAt - a.startedAt);
  },
  async remove(id) {
    await tx('sessions', 'readwrite', (s) => { s.delete(id); });
    await tx('audio', 'readwrite', (s) => {
      const r = s.index('session').openKeyCursor(IDBKeyRange.only(id));
      r.onsuccess = () => { const c = r.result; if (c) { s.delete(c.primaryKey); c.continue(); } };
    });
  },
  async clear() {
    await tx('sessions', 'readwrite', (s) => { s.clear(); });
    await tx('audio', 'readwrite', (s) => { s.clear(); });
  },
  putAudio: (id, session, blob) => tx('audio', 'readwrite', (s) => { s.put({ id, session, blob }); }),
  getAudio: (id) => tx('audio', 'readonly', (s, set) => wrap(s.get(id), set)),
};
