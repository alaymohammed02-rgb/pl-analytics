'use strict';
// Card encoding: integer 0..51. rank = floor(c / 4) (0 = deuce .. 12 = ace), suit = c % 4.
const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';

function cardToString(c) {
  return RANKS[(c / 4) | 0] + SUITS[c % 4];
}

function stringToCard(s) {
  if (typeof s !== 'string' || s.length !== 2) throw new Error('bad card ' + s);
  const r = RANKS.indexOf(s[0].toUpperCase());
  const su = SUITS.indexOf(s[1].toLowerCase());
  if (r < 0 || su < 0) throw new Error('bad card ' + s);
  return r * 4 + su;
}

function freshDeck() {
  const d = new Array(52);
  for (let i = 0; i < 52; i++) d[i] = i;
  return d;
}

module.exports = { RANKS, SUITS, cardToString, stringToCard, freshDeck };
