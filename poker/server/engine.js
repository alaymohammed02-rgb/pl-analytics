'use strict';
// Server-authoritative No-Limit Texas Hold'em hand engine.
// Pure and deterministic: given the players, the button, the blinds and a deck, the same
// actions always give the same result. All chip amounts are integers.
//
// Rules implemented:
// - Antes (dead money), small and big blind; heads-up: the button posts the small blind,
//   acts first preflop and last on later streets.
// - A short big blind still sets the amount to call to the full big blind.
// - Minimum bet = big blind; minimum raise = size of the last full bet or raise.
// - An all-in raise smaller than a full raise does not reopen the betting for players who
//   already acted, unless several short all-ins add up to a full raise (TDA style).
// - Uncalled chips are returned; side pots by contribution level; split pots with the odd
//   chip(s) going one at a time to the winners closest to the left of the button.
// - Burn cards before flop, turn and river; the board is run out when betting is closed.
// - At showdown every remaining player's cards are revealed (no mucking).
const { cardToString } = require('./cards');
const { evaluate, describe } = require('./evaluator');

const STREETS = ['preflop', 'flop', 'turn', 'river'];

class ActionError extends Error {
  constructor(msg, code = 'invalid_action') {
    super(msg);
    this.code = code;
  }
}

function isChipInt(x) {
  return Number.isSafeInteger(x) && x >= 0;
}

class HoldemHand {
  /**
   * @param {object} o
   * @param {{seat:number, stack:number, id?:string}[]} o.players players dealt in (stack > 0)
   * @param {number} o.buttonSeat seat number of the button (must be one of the players)
   * @param {number} o.smallBlind
   * @param {number} o.bigBlind
   * @param {number} [o.ante]
   * @param {number[]} o.deck 52 card integers in dealing order
   * @param {string} [o.handId]
   */
  constructor(o) {
    if (!o || !Array.isArray(o.players) || o.players.length < 2 || o.players.length > 10) {
      throw new Error('a hand needs 2 to 10 players');
    }
    if (!isChipInt(o.smallBlind) || !isChipInt(o.bigBlind) || o.bigBlind <= 0 || o.smallBlind > o.bigBlind) {
      throw new Error('bad blinds');
    }
    const ante = o.ante || 0;
    if (!isChipInt(ante)) throw new Error('bad ante');
    if (!Array.isArray(o.deck) || o.deck.length !== 52 || new Set(o.deck).size !== 52) throw new Error('bad deck');
    const seen = new Set();
    this.players = o.players
      .map((p) => {
        if (!Number.isInteger(p.seat) || seen.has(p.seat)) throw new Error('bad seat');
        seen.add(p.seat);
        if (!isChipInt(p.stack) || p.stack <= 0) throw new Error('players need chips');
        return {
          seat: p.seat, id: p.id !== undefined ? p.id : String(p.seat),
          startStack: p.stack, stack: p.stack, bet: 0, total: 0,
          folded: false, allIn: false, acted: false, lastLevel: 0, hole: [],
        };
      })
      .sort((a, b) => a.seat - b.seat);
    this.n = this.players.length;
    this.btn = this.players.findIndex((p) => p.seat === o.buttonSeat);
    if (this.btn < 0) throw new Error('button seat is not dealt in');
    this.sb = o.smallBlind;
    this.bb = o.bigBlind;
    this.ante = ante;
    this.deck = o.deck.slice();
    this.deckPos = 0;
    this.handId = o.handId || '';
    this.board = [];
    this.street = 'preflop';
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.toAct = -1;
    this.log = [];
    this.complete = false;
    this.result = null;
    this.runout = false;
    this._start();
  }

  // ---- helpers ----
  next(i) { return (i + 1) % this.n; }
  idxOfSeat(seat) { return this.players.findIndex((p) => p.seat === seat); }
  _draw() { return this.deck[this.deckPos++]; }
  _live() { return this.players.filter((p) => !p.folded); }
  _able() { return this.players.filter((p) => !p.folded && !p.allIn); }

  _commit(p, amount, toBet) {
    if (amount > p.stack) amount = p.stack;
    p.stack -= amount;
    p.total += amount;
    if (toBet) p.bet += amount;
    if (p.stack === 0) p.allIn = true;
    return amount;
  }

  _start() {
    const n = this.n;
    // Antes
    if (this.ante > 0) {
      for (const p of this.players) {
        const a = this._commit(p, this.ante, false);
        this.log.push({ street: 'preflop', seat: p.seat, type: 'ante', amount: a, allIn: p.allIn });
      }
    }
    this.sbIdx = n === 2 ? this.btn : this.next(this.btn);
    this.bbIdx = this.next(this.sbIdx);
    const sbP = this.players[this.sbIdx];
    const bbP = this.players[this.bbIdx];
    if (!sbP.allIn) {
      const a = this._commit(sbP, this.sb, true);
      this.log.push({ street: 'preflop', seat: sbP.seat, type: 'sb', amount: a, allIn: sbP.allIn });
    }
    if (!bbP.allIn) {
      const a = this._commit(bbP, this.bb, true);
      this.log.push({ street: 'preflop', seat: bbP.seat, type: 'bb', amount: a, allIn: bbP.allIn });
    }
    this.currentBet = this.bb;
    this.minRaise = this.bb;
    // Deal two cards each, starting left of the button.
    for (let round = 0; round < 2; round++) {
      let i = this.next(this.btn);
      for (let k = 0; k < n; k++) {
        this.players[i].hole.push(this._draw());
        i = this.next(i);
      }
    }
    const first = n === 2 ? this.btn : this.next(this.bbIdx);
    this._advance(first);
  }

  _maxOtherBet(p) {
    let m = 0;
    for (const q of this.players) if (q !== p && !q.folded && q.bet > m) m = q.bet;
    return m;
  }

  _othersAble(p) {
    let k = 0;
    for (const q of this.players) if (q !== p && !q.folded && !q.allIn) k++;
    return k;
  }

  _needsAction(p) {
    if (p.folded || p.allIn) return false;
    if (p.acted && p.bet >= this.currentBet) return false;
    // Alone against all-in players and already covering every bet: nothing to decide.
    if (this._othersAble(p) === 0 && p.bet >= this._maxOtherBet(p)) return false;
    return true;
  }

  _advance(from) {
    if (this._live().length === 1) return this._finish();
    let i = from;
    for (let k = 0; k < this.n; k++) {
      if (this._needsAction(this.players[i])) {
        this.toAct = i;
        return;
      }
      i = this.next(i);
    }
    this._endStreet();
  }

  _endStreet() {
    this.toAct = -1;
    if (this._live().length === 1) return this._finish();
    for (const p of this.players) {
      p.bet = 0;
      p.acted = false;
      p.lastLevel = 0;
    }
    this.currentBet = 0;
    this.minRaise = this.bb;
    const si = STREETS.indexOf(this.street);
    if (si === 3) return this._finish();
    this.street = STREETS[si + 1];
    this._draw(); // burn
    const k = this.street === 'flop' ? 3 : 1;
    for (let j = 0; j < k; j++) this.board.push(this._draw());
    this.log.push({ street: this.street, type: 'deal', cards: this.board.slice(-k).map(cardToString) });
    if (this._able().length >= 2) {
      this._advance(this.next(this.btn));
    } else {
      this.runout = true;
      this._endStreet();
    }
  }

  // ---- public API ----
  get toActSeat() {
    return this.toAct >= 0 && !this.complete ? this.players[this.toAct].seat : null;
  }

  pot() {
    return this.players.reduce((s, p) => s + p.total, 0);
  }

  /** Legal actions for the player to act (or null when it is not their turn). */
  legal(seat) {
    if (this.complete || this.toAct < 0) return null;
    const p = this.players[this.toAct];
    if (seat !== undefined && p.seat !== seat) return null;
    const toCall = Math.max(0, Math.min(this.currentBet - p.bet, p.stack));
    const maxTo = p.bet + p.stack;
    const reopened = !p.acted || this.currentBet - p.lastLevel >= this.minRaise;
    const canRaise = reopened && maxTo > this.currentBet && this._othersAble(p) > 0;
    const fullMin = this.currentBet === 0 ? this.bb : this.currentBet + this.minRaise;
    return {
      seat: p.seat,
      fold: true,
      check: p.bet >= this.currentBet,
      call: this.currentBet > p.bet ? toCall : 0,
      raise: canRaise ? { min: Math.min(fullMin, maxTo), max: maxTo } : null,
      // 'bet' when nothing has been bet on this street, otherwise 'raise'
      raiseKind: this.currentBet === 0 ? 'bet' : 'raise',
      currentBet: this.currentBet,
      toCall,
      stack: p.stack,
      bet: p.bet,
    };
  }

  /** Normalize and validate an action without changing the hand. Throws ActionError. */
  validate(seat, action) {
    if (this.complete) throw new ActionError('hand is over', 'hand_over');
    const L = this.legal();
    if (!L) throw new ActionError('no action expected', 'not_your_turn');
    if (L.seat !== seat) throw new ActionError('not your turn', 'not_your_turn');
    if (!action || typeof action !== 'object') throw new ActionError('action must be an object');
    const type = action.type;
    const p = this.players[this.toAct];
    switch (type) {
      case 'fold':
        return { type: 'fold' };
      case 'check':
        if (!L.check) throw new ActionError('cannot check: there is a bet to call');
        return { type: 'check' };
      case 'call':
        if (!L.call) {
          if (L.check) return { type: 'check' }; // calling nothing is a check
          throw new ActionError('nothing to call');
        }
        return { type: 'call', add: L.call };
      case 'allin': {
        const to = p.bet + p.stack;
        if (to <= this.currentBet) return { type: 'call', add: p.stack };
        if (!L.raise) {
          throw new ActionError('cannot raise (betting not reopened or no opponent can respond): call or fold');
        }
        return { type: L.raiseKind, to, add: to - p.bet };
      }
      case 'bet':
      case 'raise': {
        if (!L.raise) throw new ActionError('raising is not allowed now');
        const to = action.amount;
        if (!Number.isSafeInteger(to)) throw new ActionError('amount must be an integer "raise to" total');
        if (to > L.raise.max) throw new ActionError('amount exceeds your stack (max ' + L.raise.max + ')');
        if (to < L.raise.min) throw new ActionError('minimum is ' + L.raise.min);
        if (to <= this.currentBet) throw new ActionError('must be more than the current bet');
        return { type: L.raiseKind, to, add: to - p.bet };
      }
      default:
        throw new ActionError('unknown action type');
    }
  }

  /** Apply an action for a seat. Throws ActionError (and changes nothing) when invalid. */
  act(seat, action, meta) {
    const a = this.validate(seat, action);
    const p = this.players[this.toAct];
    const idx = this.toAct;
    const entry = { street: this.street, seat, type: a.type };
    if (a.type === 'fold') {
      p.folded = true;
    } else if (a.type === 'check') {
      // nothing
    } else if (a.type === 'call') {
      entry.amount = this._commit(p, a.add, true);
    } else {
      const increment = a.to - this.currentBet;
      entry.amount = this._commit(p, a.add, true);
      entry.to = a.to;
      if (increment >= this.minRaise) this.minRaise = increment;
      this.currentBet = a.to;
    }
    p.acted = true;
    p.lastLevel = this.currentBet;
    entry.allIn = p.allIn;
    if (meta) Object.assign(entry, meta);
    this.log.push(entry);
    this._advance(this.next(idx));
    return entry;
  }

  /** Default action on timeout or bot failure: check if possible, else fold. */
  autoAction(seat, reason) {
    const L = this.legal(seat);
    if (!L) throw new ActionError('not your turn', 'not_your_turn');
    return this.act(seat, { type: L.check ? 'check' : 'fold' }, { auto: reason || 'timeout' });
  }

  _finish() {
    this.toAct = -1;
    // Return an uncalled bet.
    const sorted = this.players.slice().sort((a, b) => b.total - a.total);
    if (sorted.length >= 2 && sorted[0].total > sorted[1].total) {
      const excess = sorted[0].total - sorted[1].total;
      sorted[0].total -= excess;
      sorted[0].stack += excess;
      if (sorted[0].bet >= excess) sorted[0].bet -= excess;
      if (sorted[0].stack > 0) sorted[0].allIn = false;
      this.log.push({ street: this.street, seat: sorted[0].seat, type: 'uncalled', amount: excess });
    }
    const live = this._live();
    const pots = computePots(this.players);
    const showdown = live.length > 1;
    const scores = new Map();
    if (showdown) {
      // Run the board out if needed (already done by _endStreet), then evaluate.
      for (const p of live) scores.set(p.seat, evaluate(p.hole.concat(this.board)));
    }
    const won = new Map();
    const potResults = [];
    for (const pot of pots) {
      const elig = pot.eligible.map((s) => this.players[this.idxOfSeat(s)]);
      let winners;
      if (elig.length === 1) {
        winners = elig;
      } else {
        let best = -1;
        for (const p of elig) best = Math.max(best, scores.get(p.seat));
        winners = elig.filter((p) => scores.get(p.seat) === best);
      }
      // Order winners from the first seat left of the button for odd chips.
      const order = (p) => (this.idxOfSeat(p.seat) - this.btn - 1 + this.n) % this.n;
      winners.sort((a, b) => order(a) - order(b));
      const share = Math.floor(pot.amount / winners.length);
      let rem = pot.amount - share * winners.length;
      const wr = [];
      for (const w of winners) {
        const amt = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        w.stack += amt;
        won.set(w.seat, (won.get(w.seat) || 0) + amt);
        wr.push({ seat: w.seat, amount: amt });
      }
      potResults.push({
        amount: pot.amount,
        eligible: pot.eligible,
        winners: wr,
        hand: showdown && elig.length > 1 ? describe(scores.get(winners[0].seat)) : null,
      });
    }
    for (const p of this.players) {
      p.bet = 0;
      if (p.stack > 0) p.allIn = false;
    }
    this.complete = true;
    this.street = 'complete';
    this.result = {
      handId: this.handId,
      board: this.board.map(cardToString),
      pots: potResults,
      showdown: showdown
        ? live.map((p) => ({
          seat: p.seat,
          cards: p.hole.map(cardToString),
          score: scores.get(p.seat),
          hand: describe(scores.get(p.seat)),
        }))
        : [],
      players: this.players.map((p) => ({
        seat: p.seat, id: p.id, start: p.startStack, end: p.stack,
        net: p.stack - p.startStack, won: won.get(p.seat) || 0, folded: p.folded,
      })),
      uncontested: !showdown,
    };
  }

  // ---- views (what each participant may see) ----
  _publicPlayers(revealSeats) {
    return this.players.map((p) => ({
      seat: p.seat,
      id: p.id,
      stack: p.stack,
      bet: p.bet,
      total: p.total,
      folded: p.folded,
      allIn: p.allIn,
      cards: revealSeats && revealSeats.has(p.seat) ? p.hole.map(cardToString) : null,
      hasCards: !p.folded,
    }));
  }

  /** Public state: never contains hole cards, except showdown cards once the hand is over. */
  publicView() {
    const reveal = this.complete && this.result ? new Set(this.result.showdown.map((s) => s.seat)) : null;
    return {
      handId: this.handId,
      street: this.street,
      board: this.board.map(cardToString),
      pot: this.pot(),
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      buttonSeat: this.players[this.btn].seat,
      sbSeat: this.players[this.sbIdx].seat,
      bbSeat: this.players[this.bbIdx].seat,
      smallBlind: this.sb,
      bigBlind: this.bb,
      ante: this.ante,
      toActSeat: this.toActSeat,
      players: this._publicPlayers(reveal),
      actions: this.log.map((e) => Object.assign({}, e)),
      complete: this.complete,
      runout: this.runout,
    };
  }

  /** View for one seat: public state plus that seat's own hole cards and legal actions. */
  viewFor(seat) {
    const v = this.publicView();
    const i = this.idxOfSeat(seat);
    if (i >= 0) {
      v.mySeat = seat;
      v.myCards = this.players[i].hole.map(cardToString);
      const me = v.players.find((q) => q.seat === seat);
      if (me) me.cards = v.myCards.slice();
      v.legal = this.toActSeat === seat ? this.legal(seat) : null;
    }
    return v;
  }
}

/** Side pots from each player's total contribution; only non-folded players are eligible. */
function computePots(players) {
  const live = players.filter((p) => !p.folded && p.total > 0);
  const levels = [...new Set(live.map((p) => p.total))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const L of levels) {
    let amount = 0;
    for (const p of players) amount += Math.min(p.total, L) - Math.min(p.total, prev);
    const eligible = live.filter((p) => p.total >= L).map((p) => p.seat);
    if (amount > 0) pots.push({ amount, eligible });
    prev = L;
  }
  const sum = players.reduce((s, p) => s + p.total, 0);
  const inPots = pots.reduce((s, p) => s + p.amount, 0);
  if (sum > inPots) {
    if (pots.length) pots[pots.length - 1].amount += sum - inPots;
    else if (live.length) pots.push({ amount: sum - inPots, eligible: live.map((p) => p.seat) });
  }
  return pots;
}

module.exports = { HoldemHand, ActionError, computePots, STREETS };
