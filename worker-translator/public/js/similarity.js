// Text similarity used to recognise the phone's own Arabic voice when the
// microphone hears it again (echo).

export function normArabic(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // diacritics, tatweel
    .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

function grams(s) {
  const t = ' ' + s + ' ';
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
  return set;
}

/** Share of the candidate's character trigrams found in the reference (0..1). */
export function containment(candidate, reference) {
  const a = grams(normArabic(candidate));
  const b = grams(normArabic(reference));
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return hit / a.size;
}

// An echo is (nearly) the same sentence both ways. Checking both directions
// matters: Arabic a worker says that merely shares words with what was just
// read aloud must not be thrown away.
export function isEcho(text, recent, threshold = 0.7) {
  const n = normArabic(text);
  if (n.length < 4) return false;
  return recent.some((r) => Math.min(containment(text, r), containment(r, text)) >= threshold);
}
