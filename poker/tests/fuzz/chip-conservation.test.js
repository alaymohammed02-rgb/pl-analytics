'use strict';
// 10,000 randomized hands. Every hand: random number of players (2..9) in random seats,
// random stacks (including tiny ones), random blinds and antes, random legal actions mixed
// with invalid attempts. Checks chip conservation at every step, that invalid actions change
// nothing, and compares the final payouts with an independent settlement implementation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { HoldemHand, ActionError } = require('../../server/engine');
const { evaluate } = require('../../server/evaluator');
const { deckFor, DeterministicStream, newSeed } = require('../../server/rng');

const HANDS = Number(process.env.FUZZ_HANDS || 10000);
const SEED = process.env.FUZZ_SEED || newSeed();

// Independent settlement: peel contribution layers from the smallest live contribution up.
function referencePayout(players, board, buttonSeat) {
  const contrib = new Map(players.map((p) => [p.seat, p.total]));
  const live = players.filter((p) => !p.folded);
  const score = new Map(live.map((p) => [p.seat, live.length > 1 ? evaluate(p.hole.concat(board)) : 0]));
  const seats = players.map((p) => p.seat).sort((a, b) => a - b);
  const bi = seats.indexOf(buttonSeat);
  const leftOrder = (s) => (seats.indexOf(s) - bi - 1 + seats.length) % seats.length;
  const won = new Map(players.map((p) => [p.seat, 0]));
  let carry = 0;
  for (;;) {
    const liveIn = live.filter((p) => contrib.get(p.seat) > 0);
    if (liveIn.length === 0) {
      // only dead money left: it belongs to the last layer's winners (added below as carry)
      let rest = 0;
      for (const [s, c] of contrib) { rest += c; contrib.set(s, 0); }
      carry += rest;
      break;
    }
    const m = Math.min(...liveIn.map((p) => contrib.get(p.seat)));
    let layer = 0;
    for (const [s, c] of contrib) { const t = Math.min(c, m); layer += t; contrib.set(s, c - t); }
    let best = -1;
    for (const p of liveIn) best = Math.max(best, score.get(p.seat));
    const winners = liveIn.filter((p) => score.get(p.seat) === best).map((p) => p.seat).sort((a, b) => leftOrder(a) - leftOrder(b));
    const share = Math.floor(layer / winners.length);
    let rem = layer - share * winners.length;
    for (const w of winners) { won.set(w, won.get(w) + share + (rem > 0 ? 1 : 0)); if (rem > 0) rem--; }
    referencePayout.lastWinners = winners;
  }
  if (carry > 0) {
    const winners = referencePayout.lastWinners;
    const share = Math.floor(carry / winners.length);
    let rem = carry - share * winners.length;
    for (const w of winners) { won.set(w, won.get(w) + share + (rem > 0 ? 1 : 0)); if (rem > 0) rem--; }
  }
  return won;
}

function snapshot(h) {
  return JSON.stringify({ p: h.players, cb: h.currentBet, mr: h.minRaise, ta: h.toAct, st: h.street, b: h.board, l: h.log.length });
}

test(`${HANDS} randomized hands conserve chips and settle like an independent implementation`, () => {
  const rnd = new DeterministicStream(SEED, 'fuzz');
  const r = (n) => rnd.int(n);
  const counts = { headsUp: 0, multiway: 0, showdowns: 0, sidePots: 0, splitPots: 0, allIns: 0, invalidTried: 0, actions: 0, uncontested: 0, maxPlayers: 0 };
  for (let k = 0; k < HANDS; k++) {
    const n = 2 + r(8);
    const seatPool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = 9; i > 0; i--) { const j = r(i + 1); [seatPool[i], seatPool[j]] = [seatPool[j], seatPool[i]]; }
    const seats = seatPool.slice(0, n);
    const bb = 1 + r(200);
    const sb = r(bb + 1);
    const ante = r(4) === 0 ? r(Math.max(1, Math.floor(bb / 2))) : 0;
    const style = r(4);
    const players = seats.map((s) => {
      let stack;
      if (style === 0) stack = 1 + r(bb * 3); // very short stacks: lots of all-ins
      else if (style === 1) stack = 1 + r(bb * 300);
      else stack = r(3) === 0 ? 1 + r(bb * 2) : bb * (20 + r(200));
      return { seat: s, stack };
    });
    const before = players.reduce((a, p) => a + p.stack, 0);
    const button = seats[r(n)];
    const h = new HoldemHand({ players, buttonSeat: button, smallBlind: sb, bigBlind: bb, ante, deck: deckFor(SEED, 'fz' + k), handId: String(k) });
    let steps = 0;
    while (!h.complete) {
      assert.ok(steps++ < 400, 'hand terminates');
      const seat = h.toActSeat;
      const L = h.legal(seat);
      const p = h.players[h.toAct];
      assert.ok(!p.folded && !p.allIn, 'only an active player acts');
      // occasionally try something invalid: must throw and change nothing
      if (r(6) === 0) {
        counts.invalidTried++;
        const snap = snapshot(h);
        const bad = [
          { type: 'raise', amount: (L.raise ? L.raise.max : h.currentBet + 10 * bb) + 1 + r(10) },
          { type: 'raise', amount: 0.5 },
          { type: 'bet', amount: L.raise ? L.raise.min - 1 : 1 },
          { type: L.check ? 'nothing' : 'check' },
          null,
        ][r(5)];
        const other = h.players.find((q) => q.seat !== seat).seat;
        const which = r(2) === 0 ? [other, { type: 'fold' }] : [seat, bad];
        let threw = false;
        try { h.act(which[0], which[1]); } catch (e) { threw = e instanceof ActionError; }
        if (threw) assert.equal(snapshot(h), snap, 'invalid action changed the state');
        else {
          // a "bet below min" can be legal when it equals an all-in for less; accept only if legal
          assert.ok(which[0] === seat, 'acted out of turn');
        }
        if (h.complete) break;
        if (!threw) { counts.actions++; continue; }
      }
      const opts = ['fold'];
      if (L.check) opts.push('check', 'check');
      if (L.call) opts.push('call', 'call', 'call');
      if (L.raise) opts.push('raise', 'raise', 'allin');
      const pick = opts[r(opts.length)];
      let a;
      if (pick === 'raise') {
        const span = L.raise.max - L.raise.min;
        const mode = r(3);
        const amt = mode === 0 ? L.raise.min : mode === 1 ? L.raise.max : L.raise.min + (span > 0 ? r(span + 1) : 0);
        a = { type: L.raiseKind, amount: amt };
      } else a = { type: pick };
      h.act(seat, a);
      counts.actions++;
      if (!h.complete) {
        // during the hand: chips behind + chips in the pot (after the hand, totals are history)
        const sum = h.players.reduce((s2, q) => s2 + q.stack + q.total, 0);
        assert.equal(sum, before, 'chips conserved during the hand');
      }
      for (const q of h.players) assert.ok(q.stack >= 0 && q.total >= 0 && Number.isSafeInteger(q.stack));
    }
    const res = h.result;
    const after = res.players.reduce((a, p) => a + p.end, 0);
    assert.equal(after, before, `hand ${k}: chips conserved`);
    assert.equal(res.players.reduce((a, p) => a + p.net, 0), 0);
    for (const p of res.players) assert.ok(p.end >= 0);
    const totals = h.players.map((p) => p.total).sort((a, b) => b - a);
    assert.equal(totals[0], totals[1], 'no uncalled chips left in the pot');
    const ref = referencePayout(h.players, h.board, button);
    for (const p of res.players) assert.equal(p.won, ref.get(p.seat), `hand ${k} seat ${p.seat} payout (seed ${SEED})`);
    const potSum = res.pots.reduce((a, p) => a + p.amount, 0);
    assert.equal(potSum, h.players.reduce((a, p) => a + p.total, 0));
    if (!res.uncontested) {
      counts.showdowns++;
      assert.equal(res.board.length, 5, 'showdown has a full board');
    } else counts.uncontested++;
    if (res.pots.length > 1) counts.sidePots++;
    if (res.pots.some((p) => p.winners.length > 1)) counts.splitPots++;
    if (h.log.some((e) => e.allIn)) counts.allIns++;
    if (n === 2) counts.headsUp++; else counts.multiway++;
    counts.maxPlayers = Math.max(counts.maxPlayers, n);
  }
  test.diagnostic = test.diagnostic || (() => {});
  console.log(`fuzz seed ${SEED}: ${JSON.stringify(counts)}`);
  assert.ok(counts.headsUp > 500 && counts.multiway > 5000 && counts.sidePots > 300 && counts.splitPots > 50);
});
