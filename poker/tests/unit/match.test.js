'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Match } = require('../../server/match');
const { makeBuiltin } = require('../../server/bots/builtin');

const SEED = '5e'.repeat(32);

function botMatch(mode, names, extra = {}) {
  return new Match({
    config: Object.assign({ mode, stackMode: 'reset', botTimeoutMs: 500 }, extra.config || {}),
    masterSeed: extra.seed || SEED,
    participants: names.map((n, i) => ({ id: 'p' + i, name: n, seat: i, controller: extra.controllers ? extra.controllers[i] : makeBuiltin(n) })),
  });
}

function strip(h) {
  // timing fields differ between runs; everything else must be identical
  return JSON.stringify({ label: h.label, seating: h.seating, actions: h.actions.map((a) => Object.assign({}, a, { ms: undefined })), result: h.result, commitment: h.commitment });
}

test('duplicate mode is reproducible from the seed (decks and bot decisions)', async () => {
  const names = ['tag', 'random', 'maniac'];
  const a = botMatch('duplicate', names);
  const b = botMatch('duplicate', names);
  for (let i = 0; i < 60; i++) { await a.playHand(); await b.playHand(); }
  assert.equal(a.history.length, 60);
  for (let i = 0; i < 60; i++) assert.equal(strip(a.history[i]), strip(b.history[i]), 'hand ' + i);
  const c = botMatch('duplicate', names, { seed: '77'.repeat(32) });
  await c.playHand();
  assert.notEqual(strip(c.history[0]), strip(a.history[0]));
});

test('duplicate mode: each participant gets every seat\'s cards of a board, identical stacks', async () => {
  const names = ['tag', 'random', 'calling-station', 'maniac'];
  const m = botMatch('duplicate', names);
  for (let i = 0; i < 8; i++) await m.playHand();
  for (const set of [0, 1]) {
    const hands = m.history.filter((h) => h.set === set);
    assert.equal(hands.length, 4);
    const byPart = new Map();
    for (const h of hands) {
      assert.equal(h.label, 'board-' + set);
      for (const s of h.seating) {
        assert.equal(s.start, 10000, 'identical starting stack');
        if (!byPart.has(s.id)) byPart.set(s.id, []);
        byPart.get(s.id).push(s.cards.join(''));
      }
    }
    const seatCards = hands[0].seating.map((s) => s.cards.join('')).sort();
    for (const [, cards] of byPart) assert.deepEqual(cards.slice().sort(), seatCards, 'played every seat\'s cards once');
    // same board in all rotations
    const boards = new Set(hands.map((h) => h.handSeed));
    assert.equal(boards.size, 1);
    assert.ok(new Set(hands.map((h) => h.buttonSeat)).size === 1);
  }
  const s = m.summary();
  assert.equal(s.completeDuplicateSets, 2);
  assert.ok(s.chipConservation.ok);
  for (const p of s.players) assert.equal(p.samples, 2);
});

test('cash mode: button moves, stacks carry, busted players are skipped', async () => {
  const m = botMatch('cash', ['calling-station', 'tag', 'calling-station'], { config: { stackMode: 'carry', startingStack: 5000 } });
  const buttons = [];
  for (let i = 0; i < 6; i++) buttons.push((await m.playHand()).buttonSeat);
  assert.deepEqual(buttons, [0, 1, 2, 0, 1, 2], 'button moves one seat per hand');
  assert.equal([...m.stacks.values()].reduce((a, b) => a + b, 0), 15000, 'chips conserved across hands');
  const z = botMatch('cash', ['maniac', 'maniac', 'calling-station'], { config: { stackMode: 'carry', startingStack: 1000 } });
  let hands = 0;
  while (z.canDeal() && hands < 500) {
    const h = await z.playHand();
    for (const s of h.seating) assert.ok(s.start > 0, 'only players with chips are dealt in');
    hands++;
  }
  assert.ok(!z.canDeal(), 'the match ends when one player has all the chips');
  assert.equal([...z.stacks.values()].filter((x) => x > 0).length, 1);
  assert.equal([...z.stacks.values()].reduce((a, b) => a + b, 0), 3000);
  assert.ok(z.summary().chipConservation.ok);
});

test('blind levels follow the schedule', async () => {
  const m = botMatch('cash', ['calling-station', 'calling-station'], { config: { blindLevels: [{ hands: 2, smallBlind: 10, bigBlind: 20 }, { hands: 2, smallBlind: 20, bigBlind: 40, ante: 5 }] } });
  const got = [];
  for (let i = 0; i < 5; i++) got.push((await m.playHand()).blinds);
  assert.deepEqual(got.map((b) => b.bigBlind), [20, 20, 40, 40, 40]);
  assert.equal(got[3].ante, 5);
});

test('bot failures (error, invalid action, timeout) are counted and the default action is played', async () => {
  const bad = (fn) => ({ kind: 'test', decide: fn });
  const controllers = [
    bad(() => { throw new Error('boom'); }),
    bad(() => ({ type: 'raise', amount: -5 })),
    bad(() => new Promise(() => {})),
    makeBuiltin('calling-station'),
  ];
  const m = botMatch('cash', ['err', 'invalid', 'slow', 'calling-station'], { controllers, config: { botTimeoutMs: 60 } });
  for (let i = 0; i < 6; i++) await m.playHand();
  const s = Object.fromEntries(m.summary().players.map((p) => [p.name, p]));
  assert.ok(s.err.errors > 0);
  assert.ok(s.invalid.invalidActions > 0);
  assert.ok(s.slow.timeouts > 0);
  assert.equal(s['calling-station'].errors + s['calling-station'].timeouts + s['calling-station'].invalidActions, 0);
  const f = m.history.flatMap((h) => h.failures);
  assert.ok(f.some((x) => x.kind === 'error' && /boom/.test(x.detail)));
  assert.ok(f.some((x) => x.kind === 'invalid'));
  assert.ok(f.some((x) => x.kind === 'timeout'));
  assert.ok(m.history.flatMap((h) => h.actions).some((a) => a.auto === 'timeout'));
  assert.ok(m.summary().chipConservation.ok);
});

test('bots receive only their own view (no other hole cards, no seed, no deck)', async () => {
  const seen = [];
  const spy = { kind: 'test', decide: (v) => { seen.push(JSON.parse(JSON.stringify(v))); return v.legal.check ? { type: 'check' } : { type: 'call' }; } };
  const m = botMatch('cash', ['spy', 'calling-station', 'calling-station'], { controllers: [spy, makeBuiltin('calling-station'), makeBuiltin('calling-station')] });
  for (let i = 0; i < 10; i++) await m.playHand();
  assert.ok(seen.length > 10);
  for (const v of seen) {
    const s = JSON.stringify(v);
    assert.ok(!/handSeed|masterSeed|deck/.test(s));
    const h = m.history[v.handNumber - 1];
    for (const seat of h.seating) {
      if (seat.id === 'p0') continue;
      for (const c of seat.cards) {
        // another player's card may only appear if it is also on the board (impossible) -> never
        assert.ok(!s.includes('"' + c + '"'), 'leaked ' + c);
      }
    }
    assert.deepEqual(v.myCards, h.seating.find((x) => x.id === 'p0').cards);
  }
});
