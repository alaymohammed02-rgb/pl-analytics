'use strict';
// Built-in bots. They are part of the server's own code (trusted) and run in-process.
// Every bot receives exactly the same view a sandboxed bot receives (own cards + public state)
// and its randomness comes from the per-decision `entropy` in the view, so experiments with
// a recorded seed are reproducible.
const { stringToCard } = require('../cards');
const { evaluate } = require('../evaluator');
const { DeterministicStream } = require('../rng');
const crypto = require('crypto');

function streamFrom(view, tag) {
  const seed = crypto.createHash('sha256').update(String(view.entropy || '') + '|' + tag).digest('hex');
  return new DeterministicStream(seed, 'bot');
}

function passive(view) {
  const L = view.legal;
  return L.check ? { type: 'check' } : { type: 'call' };
}

// Monte Carlo equity of our hand against `opponents` random hands.
function equity(view, samples, stream) {
  const mine = view.myCards.map(stringToCard);
  const board = view.board.map(stringToCard);
  const used = new Set(mine.concat(board));
  const rest = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  const opponents = Math.max(1, view.players.filter((p) => !p.folded && p.seat !== view.mySeat).length);
  let score = 0;
  for (let s = 0; s < samples; s++) {
    // partial Fisher-Yates for the cards we need
    const need = opponents * 2 + (5 - board.length);
    const a = rest.slice();
    for (let i = 0; i < need; i++) {
      const j = i + stream.int(a.length - i);
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    let k = 0;
    const fullBoard = board.slice();
    while (fullBoard.length < 5) fullBoard.push(a[k++]);
    const my = evaluate(mine.concat(fullBoard));
    let best = 0;
    let tie = 1;
    for (let o = 0; o < opponents; o++) {
      const sc = evaluate([a[k++], a[k++]].concat(fullBoard));
      if (sc > best) best = sc;
    }
    if (my > best) score += 1;
    else if (my === best) score += 0.5 * tie;
  }
  return score / samples;
}

function raiseTo(view, fractionOfPot) {
  const L = view.legal;
  if (!L.raise) return null;
  const callAmt = L.call || 0;
  const potAfterCall = view.pot + callAmt;
  let to = L.currentBet + Math.round(potAfterCall * fractionOfPot);
  to = Math.max(L.raise.min, Math.min(L.raise.max, to));
  return { type: L.raiseKind, amount: to };
}

const BOTS = {
  random: {
    description: 'Picks a uniformly random legal action; raises to a random legal size.',
    decide(view) {
      const L = view.legal;
      const st = streamFrom(view, 'random');
      const opts = ['fold'];
      if (L.check) opts.push('check');
      if (L.call) opts.push('call');
      if (L.raise) opts.push('raise');
      const pick = opts[st.int(opts.length)];
      if (pick === 'raise') {
        const span = L.raise.max - L.raise.min;
        return { type: L.raiseKind, amount: L.raise.min + (span > 0 ? st.int(span + 1) : 0) };
      }
      if (pick === 'fold' && L.check) return { type: 'check' };
      return { type: pick };
    },
  },
  'calling-station': {
    description: 'Never folds and never raises: checks or calls everything.',
    decide: passive,
  },
  maniac: {
    description: 'Raises whenever possible (pot-sized), otherwise calls.',
    decide(view) {
      return raiseTo(view, 1) || passive(view);
    },
  },
  tag: {
    description: 'Tight-aggressive: Monte Carlo equity against the live opponents, compared with pot odds.',
    decide(view) {
      const L = view.legal;
      const st = streamFrom(view, 'tag');
      const eq = equity(view, view.board.length === 0 ? 120 : 160, st);
      const callAmt = L.call || 0;
      const potOdds = callAmt > 0 ? callAmt / (view.pot + callAmt) : 0;
      const live = view.players.filter((p) => !p.folded).length;
      const strong = 1 / live + 0.25;
      if (eq > strong && L.raise) return raiseTo(view, eq > strong + 0.15 ? 0.9 : 0.6);
      if (callAmt === 0) return { type: 'check' };
      if (eq >= potOdds + 0.05) return { type: 'call' };
      return { type: 'fold' };
    },
  },
};

function builtinNames() {
  return Object.keys(BOTS);
}

function makeBuiltin(name) {
  const b = BOTS[name];
  if (!b) throw new Error('unknown built-in bot ' + name);
  return {
    kind: 'builtin',
    name,
    async decide(view) {
      return b.decide(view);
    },
    notify() {},
    stop() {},
  };
}

module.exports = { BOTS, builtinNames, makeBuiltin, equity };
