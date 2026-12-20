'use strict';
// Randomness.
// - Seeds come from the operating system's CSPRNG (crypto.randomBytes).
// - A deck is derived deterministically from (seed, label) with HMAC-SHA256 in counter mode,
//   so a recorded seed reproduces every deck exactly (duplicate mode, audits), while an
//   unknown 256-bit seed keeps decks unpredictable.
// - Integers are drawn by rejection sampling, so the shuffle has no modulo bias.
const crypto = require('crypto');

function newSeed() {
  return crypto.randomBytes(32).toString('hex');
}

function isSeed(s) {
  return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
}

class DeterministicStream {
  constructor(seedHex, label) {
    if (!isSeed(seedHex)) throw new Error('seed must be 64 hex characters');
    this.key = Buffer.from(seedHex, 'hex');
    this.label = String(label);
    this.counter = 0;
    this.buf = Buffer.alloc(0);
    this.pos = 0;
  }
  _refill() {
    const h = crypto.createHmac('sha256', this.key);
    h.update(this.label + '|' + this.counter++);
    this.buf = h.digest();
    this.pos = 0;
  }
  nextUint32() {
    if (this.pos + 4 > this.buf.length) this._refill();
    const v = this.buf.readUInt32BE(this.pos);
    this.pos += 4;
    return v;
  }
  // Uniform integer in [0, n)
  int(n) {
    if (!(n > 0 && n <= 0x100000000)) throw new Error('bad range');
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const v = this.nextUint32();
      if (v < limit) return v % n;
    }
  }
}

// Fisher-Yates shuffle driven by a stream with an int(n) method.
function shuffle(arr, stream) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = stream.int(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// Deck for one hand: 52 card integers in dealing order.
function deckFor(seedHex, label) {
  const base = [];
  for (let i = 0; i < 52; i++) base.push(i);
  return shuffle(base, new DeterministicStream(seedHex, 'deck|' + label));
}

// Per-hand seed derived from the session's master seed. Revealing one hand seed after the
// hand lets anyone re-create that deck without learning the master seed or other hands.
function deriveSeed(masterHex, label) {
  if (!isSeed(masterHex)) throw new Error('seed must be 64 hex characters');
  return crypto.createHmac('sha256', Buffer.from(masterHex, 'hex')).update('hand|' + label).digest('hex');
}

function entropyFor(handSeedHex, tag) {
  return crypto.createHmac('sha256', Buffer.from(handSeedHex, 'hex')).update('entropy|' + tag).digest('hex').slice(0, 32);
}

// Commitment published before a hand; the seed is revealed later so anyone can check
// that the deck was fixed in advance.
function commitment(seedHex) {
  return crypto.createHash('sha256').update(seedHex).digest('hex');
}

// Non-deterministic secure integer (bots' builtin randomness, tokens, etc.)
function secureInt(n) {
  return crypto.randomInt(n);
}

function token(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

module.exports = { newSeed, isSeed, deriveSeed, entropyFor, DeterministicStream, shuffle, deckFor, commitment, secureInt, token, safeEqual };
