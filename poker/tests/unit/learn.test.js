'use strict';
// Tests for the academy's coach, bots and quizzes (learn/core.js) with the real engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = { cards: require('../../server/cards'), evaluator: require('../../server/evaluator'), engine: require('../../server/engine') };
const C = require('../../learn/core.js')(E);
const { LESSONS, RANKS } = require('../../learn/lessons.js');
const { evaluate } = E.evaluator;
const { stringToCard } = E.cards;
const ev = (cs) => evaluate(cs.map(stringToCard));

test('quiz answers agree with an independent check (500 of each)', () => {
  for (let i = 0; i < 500; i++) {
    const q = C.QUIZZES.handName.make();
    assert.equal(C.CAT_AR[q.answer], C.handNameAr(q.hole.concat(q.board).map(stringToCard)));
    assert.ok(q.options.some((o) => o.id === q.answer));
    const w = C.QUIZZES.whoWins.make();
    const a = ev(w.a.concat(w.board)), b = ev(w.b.concat(w.board));
    assert.equal(w.answer, a > b ? 'a' : b > a ? 'b' : 'tie');
  }
  for (let i = 0; i < 150; i++) {
    const q = C.QUIZZES.outs.make();
    if (q.type !== 'outs') continue;
    // brute force: count unseen cards after which A beats B
    const used = new Set(q.a.concat(q.b, q.board));
    let n = 0;
    for (const r of '23456789TJQKA') for (const s of 'cdhs') {
      const c = r + s;
      if (used.has(c)) continue;
      if (ev(q.a.concat(q.board, [c])) > ev(q.b.concat(q.board, [c]))) n++;
    }
    assert.equal(q.answer, n);
    assert.ok(ev(q.a.concat(q.board)) < ev(q.b.concat(q.board)), 'A is behind now');
    assert.ok(q.options.some((o) => o.id === q.answer));
  }
  for (let i = 0; i < 100; i++) {
    const q = C.QUIZZES.potOdds.make();
    if (q.type !== 'potOdds') continue;
    const used = new Set(q.a.concat(q.b, q.board));
    let w = 0, t = 0, n = 0;
    for (const r of '23456789TJQKA') for (const s of 'cdhs') {
      const c = r + s;
      if (used.has(c)) continue;
      const x = ev(q.a.concat(q.board, [c])), y = ev(q.b.concat(q.board, [c]));
      n++; if (x > y) w++; else if (x === y) t++;
    }
    const eq = (w + t / 2) / n;
    const need = q.bet / (q.pot + q.bet);
    assert.equal(q.answer, eq > need ? 'call' : 'fold');
  }
});

test('exact equity: known matchups', () => {
  // A flush draw against a pair on the turn: 9 outs of 44 to win
  const r = C.exactEquity(['Ah', '8h'], ['Kc', 'Kd'], ['Kh', '7h', '2c', '3s']);
  // hearts left 9; but Kh-paired board can give KK a full house? Kd Kc Kh = trips: a heart gives A a flush; 7h/2c/3s pairing gives full house to B
  assert.equal(r.cases, 44);
  assert.ok(r.win > 0.1 && r.win < 0.25);
  assert.deepEqual(C.exactEquity(['As', 'Ad'], ['Ks', 'Kd'], ['Ac', '2h', '7d', '9c', 'Th']), { win: 1, tie: 0, equity: 1, cases: 1 });
});

test('Monte Carlo equity is close to known values', () => {
  // AA against one random hand is about 85%; 72o about 35%
  const aa = C.equityVsRandom(['As', 'Ah'], [], 1, 20000).equity;
  assert.ok(Math.abs(aa - 0.852) < 0.02, String(aa));
  const t72 = C.equityVsRandom(['7c', '2d'], [], 1, 20000).equity;
  assert.ok(Math.abs(t72 - 0.346) < 0.025, String(t72));
});

test('coach and bots give legal actions in thousands of random spots, and only read the view', () => {
  const { HoldemHand } = E.engine;
  for (let k = 0; k < 300; k++) {
    const n = 2 + C.randInt(5);
    const h = new HoldemHand({ players: Array.from({ length: n }, (_, i) => ({ seat: i, stack: 200 + C.randInt(3000) })), buttonSeat: C.randInt(n), smallBlind: 10, bigBlind: 20, deck: C.shuffledDeck() });
    let guard = 0;
    while (!h.complete && guard++ < 200) {
      const seat = h.toActSeat;
      const view = h.viewFor(seat);
      // the view holds no other player's cards
      for (const p of view.players) if (p.seat !== seat) assert.equal(p.cards, null);
      const advice = C.coach(view, 200);
      assert.doesNotThrow(() => h.validate(seat, advice.action), JSON.stringify(advice.action));
      assert.ok(advice.reasons.length >= 2);
      const level = ['easy', 'medium', 'hard'][k % 3];
      const a = C.bot(view, level);
      h.act(seat, a); // throws if the bot's action is illegal
    }
    assert.ok(h.complete);
  }
});

test('coach: obvious spots', () => {
  const { HoldemHand } = E.engine;
  // Heads-up, we hold AA preflop facing the big blind: the coach raises
  const deckFor = require('../helpers').deckFor;
  const h = new HoldemHand({ players: [{ seat: 0, stack: 2000 }, { seat: 1, stack: 2000 }], buttonSeat: 0, smallBlind: 10, bigBlind: 20, deck: deckFor([0, 1], 0, { 0: ['As', 'Ah'], 1: ['7c', '2d'] }, ['Kd', '9s', '4h', '3c', '2s']) });
  const adv = C.coach(h.viewFor(0), 500);
  assert.ok(['raise', 'allin'].includes(adv.action.type), JSON.stringify(adv.action));
  // 72o facing an all-in: fold
  const g = new HoldemHand({ players: [{ seat: 0, stack: 2000 }, { seat: 1, stack: 2000 }, { seat: 2, stack: 2000 }], buttonSeat: 0, smallBlind: 10, bigBlind: 20, deck: deckFor([0, 1, 2], 0, { 0: ['As', 'Ah'], 1: ['Ks', 'Kh'], 2: ['7c', '2d'] }, ['Qd', '9s', '4h', '3c', '5s']) });
  g.act(0, { type: 'allin' });
  g.act(1, { type: 'fold' });
  assert.equal(C.coach(g.viewFor(2), 500).action.type, 'fold');
});

test('lesson content: card tokens and examples are valid', () => {
  const seen = new Set();
  for (const l of LESSONS) {
    assert.ok(!seen.has(l.id)); seen.add(l.id);
    for (const b of l.blocks) {
      if (b.cards) { for (const c of b.cards) stringToCard(c); assert.equal(new Set(b.cards).size, b.cards.length); }
      for (const t of [b.p, b.tip, b.caption].concat(b.steps || [])) if (t) for (const m of t.matchAll(/\{([^}]+)\}/g)) stringToCard(m[1]);
      if (b.quiz) assert.ok(C.QUIZZES[b.quiz]);
    }
  }
  // the ranking table is in order, strongest first, and each example is the named hand
  const cats = RANKS.map((r) => C.cat10(ev(r.cards)));
  assert.deepEqual(cats, [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  // kicker example in the showdown lesson: A (AK) beats B (A9)
  const sd = LESSONS.find((l) => l.id === 'showdown').blocks.filter((b) => b.cards);
  assert.ok(ev(sd[0].cards.concat(sd[2].cards)) > ev(sd[1].cards.concat(sd[2].cards)));
  // the outs example: 9 hearts left
  const outs = LESSONS.find((l) => l.id === 'outs').blocks.find((b) => b.cards).cards;
  const used = new Set(outs);
  assert.equal([...'23456789TJQKA'].filter((r) => !used.has(r + 'h')).length, 9);
});
