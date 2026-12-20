'use strict';
// Match: plays a sequence of hands for a set of participants. Used by live tables and by
// headless experiments, so both follow exactly the same rules, timeouts and records.
//
// Modes
// - cash: participants keep their seats; the button moves; stacks carry over
//   (stackMode 'carry') or are reset to the starting stack every hand (stackMode 'reset').
// - duplicate: N participants, N seats, every board (deck) is dealt N times with the
//   participants rotated one seat each time, so each participant plays every seat's cards
//   from every position. Stacks are reset every hand, the button of board b is seat b % N.
const crypto = require('crypto');
const { HoldemHand, ActionError } = require('./engine');
const { deckFor, deriveSeed, entropyFor, commitment, isSeed, newSeed } = require('./rng');
const { cardToString } = require('./cards');
const { newStats, summarize } = require('./stats');

const DEFAULTS = {
  mode: 'cash',
  stackMode: 'carry',
  startingStack: 10000,
  smallBlind: 50,
  bigBlind: 100,
  ante: 0,
  blindLevels: null, // [{hands, smallBlind, bigBlind, ante}]
  botTimeoutMs: 2000,
  humanTimeoutMs: 30000,
};

function normalizeConfig(c) {
  const cfg = Object.assign({}, DEFAULTS, c || {});
  const int = (k, lo, hi) => {
    if (!Number.isSafeInteger(cfg[k]) || cfg[k] < lo || cfg[k] > hi) throw new Error(`config.${k} must be an integer in ${lo}..${hi}`);
  };
  if (!['cash', 'duplicate'].includes(cfg.mode)) throw new Error('config.mode must be cash or duplicate');
  if (!['carry', 'reset'].includes(cfg.stackMode)) throw new Error('config.stackMode must be carry or reset');
  int('startingStack', 1, 1e12);
  int('bigBlind', 1, 1e10);
  int('smallBlind', 0, cfg.bigBlind);
  int('ante', 0, cfg.bigBlind);
  int('botTimeoutMs', 50, 60000);
  int('humanTimeoutMs', 1000, 600000);
  if (cfg.blindLevels !== null) {
    if (!Array.isArray(cfg.blindLevels) || cfg.blindLevels.length === 0 || cfg.blindLevels.length > 100) {
      throw new Error('config.blindLevels must be a non-empty list');
    }
    cfg.blindLevels = cfg.blindLevels.map((l) => {
      const o = { hands: l.hands, smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante || 0 };
      if (!Number.isSafeInteger(o.hands) || o.hands < 1) throw new Error('blind level hands must be >= 1');
      if (!Number.isSafeInteger(o.bigBlind) || o.bigBlind < 1) throw new Error('bad blind level');
      if (!Number.isSafeInteger(o.smallBlind) || o.smallBlind < 0 || o.smallBlind > o.bigBlind) throw new Error('bad blind level');
      if (!Number.isSafeInteger(o.ante) || o.ante < 0) throw new Error('bad blind level');
      return o;
    });
  }
  if (cfg.mode === 'duplicate') cfg.stackMode = 'reset';
  return cfg;
}

class Match {
  /**
   * @param {object} o
   * @param {object} o.config
   * @param {{id:string,name:string,controller:object,seat?:number,kind?:string}[]} o.participants
   * @param {string} [o.masterSeed] 64 hex characters; generated securely when missing
   */
  constructor(o) {
    this.config = normalizeConfig(o.config);
    this.masterSeed = o.masterSeed ? String(o.masterSeed).toLowerCase() : newSeed();
    if (!isSeed(this.masterSeed)) throw new Error('masterSeed must be 64 hex characters');
    this.participants = [];
    this.handNo = 0;
    this.buttonSeat = null;
    this.stacks = new Map();
    this.stats = new Map();
    this.units = new Map(); // independent results (bb) per participant
    this.setNets = new Map(); // duplicate: set index -> Map(id -> chips)
    this.history = [];
    this.completeSets = 0;
    this.keepHistory = o.keepHistory !== false;
    this.onEvent = o.onEvent || (() => {});
    for (const p of o.participants || []) this.addParticipant(p);
  }

  addParticipant(p) {
    if (!p || typeof p.id !== 'string' || !p.controller) throw new Error('participant needs id and controller');
    if (this.participants.some((q) => q.id === p.id)) throw new Error('duplicate participant id');
    const entry = Object.assign({ kind: p.controller.kind || 'bot', sittingOut: false }, p);
    this.participants.push(entry);
    if (!this.stacks.has(p.id)) this.stacks.set(p.id, this.config.startingStack);
    if (!this.stats.has(p.id)) this.stats.set(p.id, newStats());
    if (!this.units.has(p.id)) this.units.set(p.id, []);
    return entry;
  }

  removeParticipant(id) {
    this.participants = this.participants.filter((p) => p.id !== id);
  }

  blindsFor(h) {
    const c = this.config;
    if (!c.blindLevels) return { smallBlind: c.smallBlind, bigBlind: c.bigBlind, ante: c.ante, level: 0 };
    let acc = 0;
    for (let i = 0; i < c.blindLevels.length; i++) {
      acc += c.blindLevels[i].hands;
      if (h < acc || i === c.blindLevels.length - 1) return Object.assign({ level: i }, c.blindLevels[i]);
    }
    return null;
  }

  /** Seating and deck label for the next hand, or null when it cannot be dealt. */
  plan() {
    const c = this.config;
    const h = this.handNo;
    if (c.mode === 'duplicate') {
      const N = this.participants.length;
      if (N < 2) return null;
      const set = Math.floor(h / N);
      const rot = h % N;
      const seating = this.participants.map((p, i) => ({ p, seat: (i + rot) % N, stack: c.startingStack }));
      return { label: 'board-' + set, set, rotation: rot, seating, buttonSeat: set % N };
    }
    const seated = this.participants
      .filter((p) => Number.isInteger(p.seat) && !p.sittingOut)
      .map((p) => ({ p, seat: p.seat, stack: c.stackMode === 'reset' ? c.startingStack : this.stacks.get(p.id) }))
      .filter((s) => s.stack > 0)
      .sort((a, b) => a.seat - b.seat);
    if (seated.length < 2) return null;
    let btn;
    if (this.buttonSeat === null) btn = seated[0].seat;
    else {
      const after = seated.find((s) => s.seat > this.buttonSeat);
      btn = after ? after.seat : seated[0].seat;
    }
    return { label: 'hand-' + h, set: h, rotation: 0, seating: seated, buttonSeat: btn };
  }

  canDeal() {
    return this.plan() !== null;
  }

  async playHand(signal) {
    const plan = this.plan();
    if (!plan) throw new Error('not enough players with chips');
    const c = this.config;
    const blinds = this.blindsFor(this.handNo);
    const handSeed = deriveSeed(this.masterSeed, plan.label);
    const deck = deckFor(handSeed, 'deck');
    const bySeat = new Map(plan.seating.map((s) => [s.seat, s.p]));
    const hand = new HoldemHand({
      players: plan.seating.map((s) => ({ seat: s.seat, stack: s.stack, id: s.p.id })),
      buttonSeat: plan.buttonSeat,
      smallBlind: blinds.smallBlind,
      bigBlind: blinds.bigBlind,
      ante: blinds.ante,
      deck,
      handId: String(this.handNo + 1),
    });
    this.buttonSeat = plan.buttonSeat;
    const rec = {
      handNo: this.handNo + 1,
      label: plan.label,
      set: plan.set,
      rotation: plan.rotation,
      mode: c.mode,
      commitment: commitment(handSeed),
      handSeed, // secret until revealed by the owner of the match
      blinds: { smallBlind: blinds.smallBlind, bigBlind: blinds.bigBlind, ante: blinds.ante, level: blinds.level },
      buttonSeat: plan.buttonSeat,
      seating: plan.seating.map((s) => ({
        seat: s.seat, id: s.p.id, name: s.p.name, kind: s.p.kind, start: s.stack,
        cards: hand.players[hand.idxOfSeat(s.seat)].hole.map(cardToString),
      })),
      decisions: [],
      failures: [],
      startedAt: new Date().toISOString(),
    };
    if (c.mode === 'duplicate') {
      // Every hand of a duplicate match starts from a clean bot memory, so a bot cannot
      // remember a board from an earlier rotation of the same deck.
      for (const sp of plan.seating) if (sp.p.controller.reset) sp.p.controller.reset();
    }
    this.current = { hand, rec, plan, bySeat };
    this.onEvent('handStart', this.current);
    let decisionIdx = 0;
    while (!hand.complete) {
      if (signal && signal.aborted) throw new Error('aborted');
      const seat = hand.toActSeat;
      const part = bySeat.get(seat);
      const st = this.stats.get(part.id);
      const view = hand.viewFor(seat);
      view.handNumber = this.handNo + 1;
      view.mode = c.mode;
      view.entropy = entropyFor(handSeed, 'seat' + seat + '|' + decisionIdx++);
      view.names = Object.fromEntries(plan.seating.map((s) => [s.seat, s.p.name]));
      const isHuman = part.controller.kind === 'human';
      const timeoutMs = isHuman ? c.humanTimeoutMs : c.botTimeoutMs;
      const deadline = Date.now() + timeoutMs;
      this.onEvent('turn', { hand, rec, seat, deadline, participant: part });
      const t0 = process.hrtime.bigint();
      const out = await this._ask(part.controller, view, { deadline, timeoutMs, hand, seat });
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      st.decisions++;
      st.decisionMs += ms;
      if (ms > st.maxDecisionMs) st.maxDecisionMs = ms;
      let entry;
      let failure = null;
      if (out.timeout) {
        st.timeouts++;
        failure = { kind: 'timeout', detail: `no action within ${timeoutMs} ms` };
      } else if (out.error) {
        st.errors++;
        if (out.crashed) st.crashes++;
        failure = { kind: out.crashed ? 'crash' : 'error', detail: String(out.error.message || out.error).slice(0, 300) };
      } else {
        try {
          entry = hand.act(seat, out.action, { ms: Math.round(ms) });
        } catch (e) {
          if (!(e instanceof ActionError)) throw e;
          st.invalid++;
          failure = { kind: 'invalid', detail: e.message, action: safeAction(out.action) };
        }
      }
      if (failure) {
        entry = hand.autoAction(seat, failure.kind);
        rec.failures.push(Object.assign({ seat, id: part.id, street: entry.street }, failure));
        if (part.controller.onFailure) part.controller.onFailure(failure);
      }
      rec.decisions.push({ seat, id: part.id, street: entry.street, ms: Math.round(ms * 10) / 10, failure: failure ? failure.kind : null });
      this.onEvent('action', { hand, rec, entry, seat, failure });
    }
    this._settle(hand, rec, plan);
    this.handNo++;
    this.onEvent('handEnd', { hand, rec });
    const pub = { result: publicResult(hand.result), handNumber: rec.handNo };
    for (const p of plan.seating) {
      try { if (p.p.controller.notify) p.p.controller.notify({ type: 'handEnd', ...pub }); } catch (_) { /* ignore */ }
    }
    this.current = null;
    return rec;
  }

  async _ask(controller, view, ctx) {
    let timer;
    const ac = new AbortController();
    const timeout = new Promise((res) => { timer = setTimeout(() => res({ timeout: true }), ctx.timeoutMs); });
    const work = Promise.resolve()
      .then(() => controller.decide(view, { deadline: ctx.deadline, signal: ac.signal, validate: (a) => ctx.hand.validate(ctx.seat, a) }))
      .then((action) => ({ action }), (error) => (error && error.timeout ? { timeout: true, error } : { error, crashed: !!(error && error.crashed) }));
    const out = await Promise.race([work, timeout]);
    clearTimeout(timer);
    if (out.timeout) ac.abort();
    return out;
  }

  _settle(hand, rec, plan) {
    const r = hand.result;
    rec.actions = hand.log;
    rec.board = r.board;
    rec.result = r;
    rec.endedAt = new Date().toISOString();
    const bb = rec.blinds.bigBlind;
    const preflopVol = new Set();
    const preflopRaise = new Set();
    for (const e of hand.log) {
      if (e.street !== 'preflop' || e.auto) continue;
      if (e.type === 'call' || e.type === 'raise' || e.type === 'bet') preflopVol.add(e.seat);
      if (e.type === 'raise' || e.type === 'bet') preflopRaise.add(e.seat);
    }
    const sdSeats = new Set(r.showdown.map((s) => s.seat));
    for (const pr of r.players) {
      const part = plan.seating.find((s) => s.seat === pr.seat).p;
      const st = this.stats.get(part.id);
      st.hands++;
      st.net += pr.net;
      st.sumSq += pr.net * pr.net;
      if (preflopVol.has(pr.seat)) st.vpip++;
      if (preflopRaise.has(pr.seat)) st.pfr++;
      if (sdSeats.has(pr.seat)) {
        st.showdowns++;
        if (pr.won > 0) st.showdownWins++;
      }
      if (pr.won > 0) st.potsWon++;
      if (this.config.mode !== 'duplicate' && this.config.stackMode === 'carry') this.stacks.set(part.id, pr.end);
      if (this.config.mode === 'duplicate') {
        if (!this.setNets.has(plan.set)) this.setNets.set(plan.set, new Map());
        const m = this.setNets.get(plan.set);
        m.set(part.id, (m.get(part.id) || 0) + pr.net / bb);
      } else {
        this.units.get(part.id).push(pr.net / bb);
      }
    }
    if (this.config.mode === 'duplicate' && plan.rotation === plan.seating.length - 1) {
      // A full duplicate set is complete: one independent sample per participant.
      for (const [id, v] of this.setNets.get(plan.set)) this.units.get(id).push(v);
      rec.setComplete = true;
      this.completeSets++;
    }
    if (this.keepHistory) this.history.push(rec);
  }

  summary() {
    const names = new Map(this.participants.map((p) => [p.id, p.name]));
    const dup = this.config.mode === 'duplicate';
    return {
      mode: this.config.mode,
      handsPlayed: this.handNo,
      completeDuplicateSets: dup ? this.completeSets : null,
      players: summarize({
        stats: this.stats,
        units: this.units,
        handsPerUnit: dup ? this.participants.length : 1,
        names,
      }),
      chipConservation: this.chipCheck(),
    };
  }

  chipCheck() {
    // Net results over all hands must add up to zero.
    let total = 0;
    for (const s of this.stats.values()) total += s.net;
    return { sumOfNet: total, ok: total === 0 };
  }
}

function safeAction(a) {
  try {
    const s = JSON.stringify(a);
    return s && s.length > 200 ? s.slice(0, 200) + '…' : s;
  } catch (_) {
    return String(a).slice(0, 200);
  }
}

function publicResult(r) {
  return {
    board: r.board,
    pots: r.pots,
    showdown: r.showdown.map((s) => ({ seat: s.seat, cards: s.cards, hand: s.hand })),
    players: r.players.map((p) => ({ seat: p.seat, net: p.net, won: p.won, end: p.end })),
    uncontested: r.uncontested,
  };
}

function hashConfig(cfg) {
  return crypto.createHash('sha256').update(JSON.stringify(cfg)).digest('hex').slice(0, 16);
}

module.exports = { Match, normalizeConfig, publicResult, hashConfig, DEFAULTS };
