'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, categoryOf, describe } = require('../../server/evaluator');
const { stringToCard } = require('../../server/cards');
const { DeterministicStream } = require('../../server/rng');

const E = (s) => evaluate(s.split(' ').map(stringToCard));

// Independent reference: best of all 5-card subsets with a plain 5-card scorer.
function score5(cards) {
  const ranks = cards.map((c) => (c / 4) | 0).sort((a, b) => b - a);
  const suits = cards.map((c) => c % 4);
  const flush = suits.every((s) => s === suits[0]);
  const uniq = [...new Set(ranks)];
  let straightTop = -1;
  if (uniq.length === 5) {
    if (ranks[0] - ranks[4] === 4) straightTop = ranks[0];
    else if (ranks[0] === 12 && ranks[1] === 3 && ranks[4] === 0) straightTop = 3;
  }
  const counts = {};
  for (const r of ranks) counts[r] = (counts[r] || 0) + 1;
  const groups = Object.entries(counts).map(([r, n]) => [n, Number(r)]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const order = groups.map((g) => g[1]);
  let cat;
  if (straightTop >= 0 && flush) return [8, straightTop];
  if (groups[0][0] === 4) cat = 7;
  else if (groups[0][0] === 3 && groups[1][0] === 2) cat = 6;
  else if (flush) return [5, ...ranks];
  else if (straightTop >= 0) return [4, straightTop];
  else if (groups[0][0] === 3) cat = 3;
  else if (groups[0][0] === 2 && groups[1][0] === 2) cat = 2;
  else if (groups[0][0] === 2) cat = 1;
  else cat = 0;
  return [cat, ...order];
}
function cmp(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] === undefined ? -1 : a[i];
    const y = b[i] === undefined ? -1 : b[i];
    if (x !== y) return x - y;
  }
  return 0;
}
function best7(cards) {
  let best = null;
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) {
    const five = cards.filter((_, i) => i !== a && i !== b);
    const s = score5(five);
    if (!best || cmp(s, best) > 0) best = s;
  }
  return best;
}

test('categories of known hands', () => {
  assert.equal(describe(E('As Ks Qs Js Ts 2d 3c')), 'Straight flush');
  assert.equal(describe(E('Ah 2h 3h 4h 5h Kd Kc')), 'Straight flush');
  assert.equal(describe(E('9c 9d 9h 9s 2d 3c 4h')), 'Four of a kind');
  assert.equal(describe(E('9c 9d 9h 2s 2d 3c 4h')), 'Full house');
  assert.equal(describe(E('9c 9d 9h 2s 2d 2c 4h')), 'Full house');
  assert.equal(describe(E('2c 7c 9c Jc Kc 2d 3h')), 'Flush');
  assert.equal(describe(E('As 2d 3c 4h 5s 9d Kc')), 'Straight');
  assert.equal(describe(E('Tc Jd Qh Ks As 2d 3c')), 'Straight');
  assert.equal(describe(E('7c 7d 7h Ks 2d 3c 9h')), 'Three of a kind');
  assert.equal(describe(E('7c 7d Kh Ks 2d 3c 9h')), 'Two pair');
  assert.equal(describe(E('7c 7d Kh Qs 2d 3c 9h')), 'One pair');
  assert.equal(describe(E('7c 8d Kh Qs 2d 3c 9h')), 'High card');
});

test('ordering and ties', () => {
  assert.ok(E('As 2d 3c 4h 5s 9d Kc') < E('2s 3d 4c 5h 6s 9d Kc'), 'wheel below six-high straight');
  assert.ok(E('Ac Ad Kh Ks Qd 3c 2h') > E('Ac Ad Kh Ks Jd 3c 2h'), 'two pair kicker');
  assert.equal(E('Ac Ad Kh Ks Qd 3c 2h'), E('Ah As Kc Kd Qs 3d 2c'), 'same hand different suits ties');
  assert.ok(E('9c 9d 9h 9s Ad 3c 4h') > E('9c 9d 9h 9s Kd 3c 4h'), 'quads kicker');
  assert.ok(E('Kc Kd Kh 2s 2d Ac Ah') > E('Kc Kd Kh 2s 2d 3c 4h') && categoryOf(E('Kc Kd Kh 2s 2d Ac Ah')) === 6, 'full house uses the best pair');
  assert.equal(E('Kc Kd Kh Qs Qd Qc 2h'), E('Kc Kd Kh Qs Qd 3c 2h'), 'two trips: KKK QQ');
  // board plays
  assert.equal(E('2c 3d As Ks Qs Js Ts'), E('4c 5d As Ks Qs Js Ts'));
});

test('matches a brute-force reference on 20,000 random 7-card hands', () => {
  const st = new DeterministicStream('11'.repeat(32), 'eval');
  for (let k = 0; k < 20000; k++) {
    const deck = [];
    for (let i = 0; i < 52; i++) deck.push(i);
    for (let i = 0; i < 7; i++) { const j = i + st.int(52 - i); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const h1 = deck.slice(0, 7);
    for (let i = 0; i < 7; i++) { const j = i + st.int(52 - i); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const h2 = deck.slice(0, 7);
    const a = evaluate(h1), b = evaluate(h2);
    const ra = best7(h1), rb = best7(h2);
    assert.equal(categoryOf(a), ra[0], 'category ' + h1);
    assert.equal(Math.sign(a - b), Math.sign(cmp(ra, rb)), 'order ' + h1 + ' vs ' + h2);
  }
});
