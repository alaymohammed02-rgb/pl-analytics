'use strict';
// Shared test helpers.
const { stringToCard } = require('../server/cards');

/** Build a 52-card deck whose first cards are the given ones (dealing order), rest filled in. */
function stackedDeck(first) {
  const f = first.map((c) => (typeof c === 'string' ? stringToCard(c) : c));
  const used = new Set(f);
  if (used.size !== f.length) throw new Error('duplicate card in stacked deck');
  const rest = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  return f.concat(rest);
}

/**
 * Dealing order of HoldemHand: two rounds of one card to each player starting left of the
 * button, then burn, flop x3, burn, turn, burn, river.
 * holes: {seat: ['As','Kd']}, board: 5 cards. seats sorted; button seat given.
 */
function deckFor(seats, buttonSeat, holes, board) {
  const order = seats.slice().sort((a, b) => a - b);
  const bi = order.indexOf(buttonSeat);
  const seq = [];
  for (let k = 1; k <= order.length; k++) seq.push(order[(bi + k) % order.length]);
  const out = [];
  for (let r = 0; r < 2; r++) for (const s of seq) out.push(holes[s][r]);
  const burns = ['2c', '2d', '2h'].filter((c) => !out.includes(c) && !board.includes(c));
  // choose burn cards not used elsewhere
  const all = new Set(out.concat(board));
  const pool = [];
  for (const r of '23456789TJQKA') for (const s of 'cdhs') if (!all.has(r + s)) pool.push(r + s);
  void burns;
  out.push(pool[0], board[0], board[1], board[2], pool[1], board[3], pool[2], board[4]);
  return stackedDeck(out);
}

function sumStacks(hand) {
  return hand.players.reduce((s, p) => s + p.stack, 0) + hand.players.reduce((s, p) => s + p.total, 0);
}

module.exports = { stackedDeck, deckFor, sumStacks };
