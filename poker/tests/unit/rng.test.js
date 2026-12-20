'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rng = require('../../server/rng');

test('seeds are 256-bit hex from the OS CSPRNG and differ', () => {
  const a = rng.newSeed(), b = rng.newSeed();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
});

test('decks are deterministic per seed and label, and valid permutations', () => {
  const s = 'ab'.repeat(32);
  const d1 = rng.deckFor(s, 'x'), d2 = rng.deckFor(s, 'x'), d3 = rng.deckFor(s, 'y');
  assert.deepEqual(d1, d2);
  assert.notDeepEqual(d1, d3);
  assert.equal(new Set(d1).size, 52);
  assert.ok(d1.every((c) => c >= 0 && c < 52));
  assert.notDeepEqual(rng.deckFor(rng.newSeed(), 'x'), rng.deckFor(rng.newSeed(), 'x'));
});

test('derived hand seeds and commitments', () => {
  const m = 'cd'.repeat(32);
  const h1 = rng.deriveSeed(m, 'hand-0');
  assert.equal(h1, rng.deriveSeed(m, 'hand-0'));
  assert.notEqual(h1, rng.deriveSeed(m, 'hand-1'));
  assert.match(rng.commitment(h1), /^[0-9a-f]{64}$/);
  assert.throws(() => rng.deriveSeed('nothex', 'x'));
});

test('shuffle is close to uniform (chi-square on first card position, 52 cells)', () => {
  const counts = new Array(52).fill(0);
  const N = 52 * 400;
  for (let i = 0; i < N; i++) counts[rng.deckFor('ef'.repeat(32), 'u' + i)[0]]++;
  const exp = N / 52;
  const chi = counts.reduce((s, c) => s + ((c - exp) ** 2) / exp, 0);
  // df = 51; P(chi2 > 90) is about 0.0005
  assert.ok(chi < 90, 'chi-square ' + chi.toFixed(1));
});

test('int() has no modulo bias for awkward ranges', () => {
  const st = new rng.DeterministicStream('01'.repeat(32), 'b');
  const n = 3, N = 30000;
  const c = [0, 0, 0];
  for (let i = 0; i < N; i++) c[st.int(n)]++;
  for (const v of c) assert.ok(Math.abs(v - N / n) < 4 * Math.sqrt(N / n), String(c));
});

test('safeEqual and tokens', () => {
  assert.ok(rng.safeEqual('abc', 'abc'));
  assert.ok(!rng.safeEqual('abc', 'abd'));
  assert.ok(!rng.safeEqual('abc', undefined));
  assert.ok(rng.token().length >= 30);
});
