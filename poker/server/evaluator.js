'use strict';
// Seven-card (or five/six-card) Texas Hold'em hand evaluator.
// Returns an integer score: higher is better; equal scores tie.
// score = category * 16^5 + up to five tie-break ranks (each 0..12) in base 16.
const CATEGORY_NAMES = [
  'High card', 'One pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush',
];
const B = 16;
const B5 = B ** 5;

function pack(category, ranks) {
  let s = 0;
  for (let i = 0; i < 5; i++) s = s * B + (ranks[i] !== undefined ? ranks[i] : 0);
  return category * B5 + s;
}

// Highest straight in a 13-bit rank mask, -1 if none. Returns the top rank (3 = five-high wheel).
function straightTop(mask) {
  for (let top = 12; top >= 4; top--) {
    const m = 0x1f << (top - 4);
    if ((mask & m) === m) return top;
  }
  // Wheel: A-2-3-4-5
  if ((mask & 0x100f) === 0x100f) return 3;
  return -1;
}

function evaluate(cards) {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error('evaluate needs 5..7 cards');
  const rankCount = new Array(13).fill(0);
  const suitMask = [0, 0, 0, 0];
  const suitCount = [0, 0, 0, 0];
  let rankMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = (c / 4) | 0;
    const s = c % 4;
    rankCount[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    rankMask |= 1 << r;
  }
  // Flush / straight flush
  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      const sf = straightTop(suitMask[s]);
      if (sf >= 0) return pack(8, [sf]);
      const ranks = [];
      for (let r = 12; r >= 0 && ranks.length < 5; r--) if (suitMask[s] & (1 << r)) ranks.push(r);
      return pack(5, ranks);
    }
  }
  const quads = [], trips = [], pairs = [], singles = [];
  for (let r = 12; r >= 0; r--) {
    const k = rankCount[r];
    if (k === 4) quads.push(r);
    else if (k === 3) trips.push(r);
    else if (k === 2) pairs.push(r);
    else if (k === 1) singles.push(r);
  }
  if (quads.length) {
    const q = quads[0];
    let kicker = -1;
    for (let r = 12; r >= 0; r--) if (r !== q && rankCount[r] > 0) { kicker = r; break; }
    return pack(7, [q, kicker]);
  }
  if (trips.length && (trips.length >= 2 || pairs.length)) {
    const t = trips[0];
    const p = trips.length >= 2 ? Math.max(trips[1], pairs.length ? pairs[0] : -1) : pairs[0];
    return pack(6, [t, p]);
  }
  const st = straightTop(rankMask);
  if (st >= 0) return pack(4, [st]);
  if (trips.length) {
    const t = trips[0];
    const k = [];
    for (let r = 12; r >= 0 && k.length < 2; r--) if (r !== t && rankCount[r] > 0) k.push(r);
    return pack(3, [t, ...k]);
  }
  if (pairs.length >= 2) {
    const [p1, p2] = pairs;
    let k = -1;
    for (let r = 12; r >= 0; r--) if (r !== p1 && r !== p2 && rankCount[r] > 0) { k = r; break; }
    return pack(2, [p1, p2, k]);
  }
  if (pairs.length === 1) {
    const p = pairs[0];
    const k = [];
    for (let r = 12; r >= 0 && k.length < 3; r--) if (r !== p && rankCount[r] > 0) k.push(r);
    return pack(1, [p, ...k]);
  }
  return pack(0, singles.slice(0, 5));
}

function categoryOf(score) {
  return Math.floor(score / B5);
}

function describe(score) {
  return CATEGORY_NAMES[categoryOf(score)];
}

module.exports = { evaluate, categoryOf, describe, CATEGORY_NAMES };
