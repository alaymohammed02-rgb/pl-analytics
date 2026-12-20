'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HoldemHand, ActionError, computePots } = require('../../server/engine');
const { deckFor, stackedDeck } = require('../helpers');

function mk(stacks, button, opts = {}) {
  const seats = Object.keys(stacks).map(Number);
  const deck = opts.holes ? deckFor(seats, button, opts.holes, opts.board) : stackedDeck([]);
  return new HoldemHand({
    players: seats.map((s) => ({ seat: s, stack: stacks[s] })),
    buttonSeat: button, smallBlind: opts.sb || 50, bigBlind: opts.bb || 100, ante: opts.ante || 0, deck,
  });
}
const total = (h) => h.players.reduce((s, p) => s + p.stack + p.total, 0);
const endStacks = (h) => Object.fromEntries(h.result.players.map((p) => [p.seat, p.end]));

test('heads-up: button posts small blind, acts first preflop and last after the flop', () => {
  const h = mk({ 0: 1000, 1: 1000 }, 0);
  assert.equal(h.players[0].bet, 50);
  assert.equal(h.players[1].bet, 100);
  assert.equal(h.toActSeat, 0);
  h.act(0, { type: 'call' });
  assert.equal(h.toActSeat, 1, 'big blind option');
  const L = h.legal(1);
  assert.ok(L.check && L.raise);
  h.act(1, { type: 'check' });
  assert.equal(h.street, 'flop');
  assert.equal(h.toActSeat, 1, 'big blind first after the flop');
});

test('three players: UTG (left of BB) first preflop; first live seat left of the button after', () => {
  const h = mk({ 2: 1000, 5: 1000, 7: 1000 }, 2);
  // sb = 5, bb = 7, utg = 2 (button)
  assert.equal(h.toActSeat, 2);
  h.act(2, { type: 'call' });
  h.act(5, { type: 'call' });
  h.act(7, { type: 'check' });
  assert.equal(h.street, 'flop');
  assert.equal(h.toActSeat, 5);
});

test('minimum bet and raise sizes; integer amounts; turn order enforced', () => {
  const h = mk({ 0: 10000, 1: 10000, 2: 10000 }, 0);
  // utg = 0 (sb 1, bb 2)
  assert.throws(() => h.act(1, { type: 'call' }), ActionError);
  assert.throws(() => h.act(0, { type: 'raise', amount: 150 }), /minimum is 200/);
  assert.throws(() => h.act(0, { type: 'raise', amount: 250.5 }), /integer/);
  assert.throws(() => h.act(0, { type: 'raise', amount: 20000 }), /exceeds/);
  assert.throws(() => h.act(0, { type: 'check' }), /cannot check/);
  assert.throws(() => h.act(0, { type: 'jump' }), /unknown/);
  h.act(0, { type: 'raise', amount: 350 }); // raise by 250
  assert.equal(h.legal(1).raise.min, 600, 'next min raise = 350 + 250');
  h.act(1, { type: 'raise', amount: 600 });
  assert.equal(h.legal(2).raise.min, 850);
});

test('an all-in short raise does not reopen the betting; several short raises adding up do', () => {
  // seats 0 (btn), 1 (sb), 2 (bb), 3 (utg)
  const h = mk({ 0: 10000, 1: 10000, 2: 10000, 3: 10000 }, 0);
  h.act(3, { type: 'raise', amount: 300 }); // utg raises to 300 (min raise now 200)
  h.act(0, { type: 'fold' });
  h.act(1, { type: 'fold' });
  h.act(2, { type: 'call' }); // flop: bb (seat 2) and utg (seat 3)
  assert.equal(h.street, 'flop');
  const g = mk({ 0: 10000, 1: 150, 2: 10000, 3: 260 }, 0, { sb: 50, bb: 100 });
  // preflop: utg = 3 calls, button calls, sb (seat 1, stack 150, posted 50) all-in to 150 (short raise of 50)
  g.act(3, { type: 'call' });
  g.act(0, { type: 'call' });
  g.act(1, { type: 'allin' });
  assert.equal(g.currentBet, 150);
  // bb has not acted yet: may raise
  assert.ok(g.legal(2).raise, 'bb has not acted, may raise');
  g.act(2, { type: 'call' });
  // utg (already acted at 100) faces +50: short, cannot raise
  assert.equal(g.toActSeat, 3);
  assert.equal(g.legal(3).raise, null);
  assert.throws(() => g.act(3, { type: 'raise', amount: 260 }), /not allowed/);
  // all-in for 260 would be a raise: refused because betting was not reopened
  assert.throws(() => g.act(3, { type: 'allin' }), /cannot raise/);
  g.act(3, { type: 'call' });
  assert.equal(g.toActSeat, 0);
  assert.equal(g.legal(0).raise, null, 'button also only calls');
  g.act(0, { type: 'call' });
  assert.equal(g.street, 'flop');

  // cumulative: on the flop A bets 100, B all-in 160 (+60, short), C all-in 230 (+70, short);
  // together +130 >= a full raise of 100, so A (who acted at 100) may raise again.
  const c = mk({ 0: 10000, 1: 10000, 2: 260, 3: 330 }, 0, { sb: 50, bb: 100 });
  c.act(3, { type: 'call' });
  c.act(0, { type: 'call' });
  c.act(1, { type: 'call' });
  c.act(2, { type: 'check' });
  assert.equal(c.street, 'flop');
  assert.equal(c.toActSeat, 1);
  c.act(1, { type: 'bet', amount: 100 });
  c.act(2, { type: 'allin' });
  assert.equal(c.currentBet, 160);
  assert.equal(c.minRaise, 100, 'short all-in keeps the minimum raise');
  c.act(3, { type: 'allin' });
  assert.equal(c.currentBet, 230);
  assert.equal(c.toActSeat, 0);
  assert.ok(c.legal(0).raise, 'D has not acted on the flop');
  c.act(0, { type: 'call' });
  assert.equal(c.toActSeat, 1);
  assert.ok(c.legal(1).raise, 'A faces +130 since acting: reopened');
  assert.equal(c.legal(1).raise.min, 330);
});

test('short big blind: others must call the full big blind; uncalled chips come back', () => {
  const h = mk({ 0: 10000, 1: 10000, 2: 40 }, 0);
  assert.equal(h.players[2].bet, 40);
  assert.ok(h.players[2].allIn);
  assert.equal(h.legal(0).call, 100);
  h.act(0, { type: 'call' });
  h.act(1, { type: 'call' });
  // no further preflop action needed (bb all-in)
  assert.equal(h.street, 'flop');
  assert.equal(total(h), 20040);
  while (!h.complete) h.act(h.toActSeat, { type: 'check' });
  const sumEnd = h.result.players.reduce((s, p) => s + p.end, 0);
  assert.equal(sumEnd, 20040);
});

test('everyone folds: winner takes the pot, uncalled raise returned, no cards revealed', () => {
  const h = mk({ 0: 1000, 1: 1000, 2: 1000 }, 0);
  h.act(0, { type: 'raise', amount: 400 });
  h.act(1, { type: 'fold' });
  h.act(2, { type: 'fold' });
  assert.ok(h.complete);
  assert.deepEqual(endStacks(h), { 0: 1150, 1: 950, 2: 900 });
  assert.equal(h.result.showdown.length, 0);
  assert.ok(h.log.some((e) => e.type === 'uncalled' && e.amount === 300));
  assert.ok(h.publicView().players.every((p) => p.cards === null));
});

test('side pots with three all-in levels', () => {
  // seat 0 best hand with smallest stack, seat 1 second best, seat 2 worst with most chips
  const holes = { 0: ['As', 'Ah'], 1: ['Ks', 'Kh'], 2: ['7c', '2d'] };
  const board = ['Ad', 'Kd', '9c', '5h', '3s'];
  const h = mk({ 0: 300, 1: 700, 2: 2000 }, 0, { holes, board });
  // btn 0, sb 1, bb 2; utg = btn (3-handed: next after bb = 0)
  h.act(0, { type: 'allin' });
  h.act(1, { type: 'allin' });
  h.act(2, { type: 'call' });
  assert.ok(h.complete);
  const pots = h.result.pots;
  assert.equal(pots.length, 2);
  assert.deepEqual(pots[0], { amount: 900, eligible: [0, 1, 2], winners: [{ seat: 0, amount: 900 }], hand: 'Three of a kind' });
  assert.equal(pots[1].amount, 800);
  assert.deepEqual(pots[1].winners, [{ seat: 1, amount: 800 }]);
  assert.deepEqual(endStacks(h), { 0: 900, 1: 800, 2: 1300 });
});

test('split pot: odd chip goes to the first winner left of the button', () => {
  // board plays a straight for both; pot 2 x 151 + dead small blind gives an odd total
  const holes = { 0: ['2c', '3d'], 1: ['2h', '3s'], 2: ['4c', '4d'] };
  const board = ['Ts', 'Jd', 'Qh', 'Kc', 'Ac'];
  const h = mk({ 0: 1000, 1: 1000, 2: 1000 }, 2, { holes, board, sb: 25, bb: 50 });
  // btn 2, sb 0, bb 1, utg = 2
  h.act(2, { type: 'fold' });
  h.act(0, { type: 'raise', amount: 151 });
  h.act(1, { type: 'call' });
  while (!h.complete) h.act(h.toActSeat, { type: 'check' });
  const p = h.result.pots[0];
  assert.equal(p.amount, 302);
  assert.deepEqual(p.winners, [{ seat: 0, amount: 151 }, { seat: 1, amount: 151 }]);
  const g = mk({ 0: 1000, 1: 1000, 2: 1000 }, 2, { holes, board, sb: 25, bb: 50, ante: 1 });
  g.act(2, { type: 'fold' });
  g.act(0, { type: 'call' });
  g.act(1, { type: 'check' });
  while (!g.complete) g.act(g.toActSeat, { type: 'check' });
  const q = g.result.pots[0];
  assert.equal(q.amount, 103, '3 antes + 2 x 50');
  // left of button (2) is seat 0
  assert.deepEqual(q.winners, [{ seat: 0, amount: 52 }, { seat: 1, amount: 51 }]);
});

test('antes that put players all-in; the board runs out', () => {
  const h = mk({ 0: 5, 1: 5, 2: 1000 }, 0, { ante: 10 });
  // both small stacks all-in on the ante
  const t0 = 1010;
  assert.ok(h.log.filter((e) => e.type === 'ante' && e.allIn).length === 2, 'both small stacks all-in on the ante');
  assert.ok(h.log.some((e) => e.type === 'uncalled' && e.seat === 2 && e.amount === 105), 'big blind and ante above the all-ins come back');
  while (!h.complete) h.act(h.toActSeat, { type: h.legal().check ? 'check' : 'call' });
  assert.equal(h.result.players.reduce((s, p) => s + p.end, 0), t0);
  assert.equal(h.result.board.length, 5);
});

test('views: own cards only; showdown reveals only the players who reached it', () => {
  const holes = { 0: ['As', 'Ah'], 1: ['Ks', 'Kh'], 2: ['7c', '2d'] };
  const board = ['Ad', 'Kd', '9c', '5h', '3s'];
  const h = mk({ 0: 1000, 1: 1000, 2: 1000 }, 0, { holes, board });
  const v1 = h.viewFor(1);
  assert.deepEqual(v1.myCards, ['Ks', 'Kh']);
  for (const p of v1.players) if (p.seat !== 1) assert.equal(p.cards, null);
  const pub = JSON.stringify(h.publicView());
  for (const c of ['As', 'Ah', 'Ks', 'Kh', '7c', '2d']) assert.ok(!pub.includes('"' + c + '"'), 'public view leaks ' + c);
  assert.equal(v1.legal, null, 'not seat 1 turn');
  assert.ok(h.viewFor(0).legal);
  h.act(0, { type: 'call' });
  h.act(1, { type: 'call' });
  h.act(2, { type: 'fold' });
  while (!h.complete) h.act(h.toActSeat, { type: 'check' });
  const done = h.publicView();
  assert.deepEqual(done.players.find((p) => p.seat === 0).cards, ['As', 'Ah']);
  assert.deepEqual(done.players.find((p) => p.seat === 1).cards, ['Ks', 'Kh']);
  assert.equal(done.players.find((p) => p.seat === 2).cards, null, 'folded cards never revealed');
  assert.ok(!JSON.stringify(done).includes('"7c"'));
});

test('autoAction checks when possible, else folds', () => {
  const h = mk({ 0: 1000, 1: 1000 }, 0);
  const e = h.autoAction(0, 'timeout');
  assert.equal(e.type, 'fold');
  assert.equal(e.auto, 'timeout');
  const g = mk({ 0: 1000, 1: 1000 }, 0);
  g.act(0, { type: 'call' });
  assert.equal(g.autoAction(1).type, 'check');
});

test('computePots puts folded chips above the top level into the last pot', () => {
  const pots = computePots([
    { seat: 0, total: 500, folded: true },
    { seat: 1, total: 300, folded: false },
    { seat: 2, total: 300, folded: false },
  ]);
  assert.deepEqual(pots, [{ amount: 1100, eligible: [1, 2] }]);
});

test('constructor rejects bad input', () => {
  assert.throws(() => new HoldemHand({ players: [{ seat: 0, stack: 10 }], buttonSeat: 0, smallBlind: 1, bigBlind: 2, deck: stackedDeck([]) }));
  assert.throws(() => new HoldemHand({ players: [{ seat: 0, stack: 10 }, { seat: 1, stack: 0 }], buttonSeat: 0, smallBlind: 1, bigBlind: 2, deck: stackedDeck([]) }));
  assert.throws(() => new HoldemHand({ players: [{ seat: 0, stack: 10 }, { seat: 1, stack: 10 }], buttonSeat: 3, smallBlind: 1, bigBlind: 2, deck: stackedDeck([]) }));
  assert.throws(() => new HoldemHand({ players: [{ seat: 0, stack: 10 }, { seat: 1, stack: 10 }], buttonSeat: 0, smallBlind: 1, bigBlind: 2, deck: [1, 2, 3] }));
});
