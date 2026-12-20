'use strict';
// A live table: seats, human and bot controllers, the hand loop, per-viewer state.
// The server is authoritative: clients only send intentions; every action is validated by
// the engine; a viewer's state never contains another player's hole cards before showdown,
// and never contains the deck or an unrevealed seed.
const crypto = require('crypto');
const { Match, normalizeConfig, publicResult } = require('./match');
const { makeBuiltin, builtinNames } = require('./bots/builtin');
const { SandboxBot } = require('./bots/sandbox');
const { token, safeEqual } = require('./rng');

const MAX_SEATS = 9;

function hashToken(t) {
  return crypto.createHash('sha256').update(String(t)).digest('hex');
}

class HumanController {
  constructor() {
    this.kind = 'human';
    this.pending = null;
  }
  decide(view, ctx) {
    return new Promise((resolve) => {
      this.pending = { resolve, validate: ctx.validate, handId: view.handId };
      if (ctx.signal) ctx.signal.addEventListener('abort', () => { this.pending = null; }, { once: true });
    });
  }
  /** Returns null when accepted, or an error message. */
  submit(handId, action) {
    const p = this.pending;
    if (!p) return 'not your turn';
    if (handId !== undefined && handId !== null && String(handId) !== String(p.handId)) return 'stale action for another hand';
    try {
      p.validate(action);
    } catch (e) {
      return e.message;
    }
    this.pending = null;
    p.resolve(action);
    return null;
  }
}

class Table {
  constructor({ id, name, config, onChange, logger }) {
    this.id = id;
    this.name = name || 'Table';
    this.config = normalizeConfig(Object.assign({ stackMode: 'carry', interHandMs: undefined }, config || {}));
    this.interHandMs = Number.isInteger(config && config.interHandMs) ? Math.min(Math.max(config.interHandMs, 300), 20000) : 2500;
    this.seats = new Array(MAX_SEATS).fill(null);
    this.match = new Match({ config: this.config, participants: [], onEvent: (t, d) => this._onMatchEvent(t, d) });
    this.running = false;
    this.loopActive = false;
    this.rev = 0;
    this.onChange = onChange || (() => {});
    this.log = logger || (() => {});
    this.turn = null;
    this.lastResult = null;
    this.revealed = []; // [{handNo, label, commitment, handSeed}]
    this.recent = [];
    this.pendingRemoval = new Set();
    this.uploads = new Map(); // botId -> {name, code}
    this.lastActivity = Date.now();
  }

  // ---- seats ----
  _pidOfSeat(seat) {
    const s = this.seats[seat];
    return s ? s.pid : null;
  }

  seatByToken(seatToken) {
    if (typeof seatToken !== 'string') return null;
    const h = hashToken(seatToken);
    return this.seats.find((s) => s && s.tokenHash && safeEqual(s.tokenHash, h)) || null;
  }

  _checkSeat(seat) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_SEATS) throw new Error('bad seat number');
    if (this.seats[seat]) throw new Error('seat is taken');
    if (this.config.mode === 'duplicate' && this.running) throw new Error('duplicate sessions are locked while running; pause and reset first');
  }

  _addParticipant(seat, entry) {
    const pid = 'p' + token(6);
    entry.pid = pid;
    entry.seat = seat;
    this.seats[seat] = entry;
    const existing = this.match.participants.find((p) => p.id === pid);
    if (!existing) {
      this.match.addParticipant({ id: pid, name: entry.name, controller: entry.controller, seat, kind: entry.kind });
    }
    this._sortParticipants();
    this.touch();
    return entry;
  }

  _sortParticipants() {
    // duplicate mode rotates participants in this order
    this.match.participants.sort((a, b) => a.seat - b.seat);
  }

  sitHuman(seat, name, { browserBot = false } = {}) {
    this._checkSeat(seat);
    if (this.config.mode === 'duplicate') {
      throw new Error('duplicate mode is for server bots only: a person (or a browser bot) would remember the cards of the earlier rotations of the same deck');
    }
    const tok = token(24);
    const entry = {
      kind: browserBot ? 'browser-bot' : 'human',
      name: cleanName(name) || 'Player ' + (seat + 1),
      controller: new HumanController(),
      tokenHash: hashToken(tok),
      connected: 0,
      timeoutsInRow: 0,
    };
    entry.controller.onFailure = (f) => {
      if (f.kind === 'timeout') {
        entry.timeoutsInRow++;
        if (entry.timeoutsInRow >= 3 && this.config.mode === 'cash') this.setSittingOut(entry.seat, true);
      }
    };
    this._addParticipant(seat, entry);
    this.changed();
    return { seat, seatToken: tok, pid: entry.pid };
  }

  addBot(seat, spec, name) {
    this._checkSeat(seat);
    let controller;
    let kind;
    let label;
    if (typeof spec === 'string' && spec.startsWith('builtin:')) {
      const n = spec.slice(8);
      if (!builtinNames().includes(n)) throw new Error('unknown built-in bot');
      controller = makeBuiltin(n);
      kind = 'builtin';
      label = n;
    } else if (typeof spec === 'string' && spec.startsWith('upload:')) {
      const up = this.uploads.get(spec.slice(7));
      if (!up) throw new Error('unknown uploaded bot');
      controller = new SandboxBot({ code: up.code, name: up.name });
      kind = 'sandbox';
      label = up.name;
    } else {
      throw new Error('bot must be builtin:<name> or upload:<id>');
    }
    const entry = { kind, name: cleanName(name) || label, controller, connected: 0, timeoutsInRow: 0 };
    this._addParticipant(seat, entry);
    this.changed();
    return { seat, pid: entry.pid };
  }

  removeSeat(seat) {
    const s = this.seats[seat];
    if (!s) return;
    if (this.config.mode === 'duplicate' && this.running) throw new Error('duplicate sessions are locked while running');
    const inHand = this.match.current && this.match.current.plan.seating.some((x) => x.p.id === s.pid);
    if (inHand) {
      // leave after this hand; keep playing auto-actions until then
      this.pendingRemoval.add(s.pid);
      s.leaving = true;
      const part = this.match.participants.find((p) => p.id === s.pid);
      if (part) part.sittingOut = true;
    } else {
      this._finalRemove(s.pid);
    }
    this.changed();
  }

  _finalRemove(pid) {
    const idx = this.seats.findIndex((s) => s && s.pid === pid);
    if (idx >= 0) {
      const s = this.seats[idx];
      try { if (s.controller.stop) s.controller.stop(); } catch (_) { /* ignore */ }
      this.seats[idx] = null;
    }
    this.match.removeParticipant(pid);
    this.pendingRemoval.delete(pid);
  }

  setSittingOut(seat, value) {
    const s = this.seats[seat];
    if (!s) return;
    const part = this.match.participants.find((p) => p.id === s.pid);
    if (part) part.sittingOut = !!value;
    if (!value) s.timeoutsInRow = 0;
    this.changed();
  }

  setConfig(c) {
    if (this.running) throw new Error('pause the table before changing the settings');
    if (this.match.handNo > 0 && this.config.mode === 'duplicate') throw new Error('reset the session before changing a duplicate session');
    const merged = normalizeConfig(Object.assign({}, this.config, c));
    if (merged.mode === 'duplicate' && this.seats.some((x) => x && (x.kind === 'human' || x.kind === 'browser-bot'))) {
      throw new Error('duplicate mode is for server bots only; remove human and browser-bot seats first');
    }
    if (c && Number.isInteger(c.interHandMs)) this.interHandMs = Math.min(Math.max(c.interHandMs, 300), 20000);
    this.config = merged;
    this.match.config = merged;
    this.changed();
  }

  resetSession() {
    if (this.running) throw new Error('pause the table first');
    const parts = this.match.participants.slice();
    this.match = new Match({ config: this.config, participants: [], onEvent: (t, d) => this._onMatchEvent(t, d) });
    for (const p of parts) this.match.addParticipant({ id: p.id, name: p.name, controller: p.controller, seat: p.seat, kind: p.kind });
    this._sortParticipants();
    this.lastResult = null;
    this.revealed = [];
    this.recent = [];
    this.changed();
  }

  // ---- loop ----
  start() {
    if (this.config.mode === 'duplicate') {
      const n = this.seats.filter(Boolean).length;
      if (n < 2) throw new Error('need at least 2 players');
    }
    this.running = true;
    this.changed();
    if (!this.loopActive) this._loop();
  }

  pause() {
    this.running = false; // takes effect after the current hand
    this.changed();
  }

  async _loop() {
    this.loopActive = true;
    try {
      while (this.running) {
        if (!this.match.canDeal()) {
          this.running = false;
          this.notice = 'Waiting for at least two players with chips.';
          this.changed();
          break;
        }
        this.notice = null;
        let rec;
        try {
          rec = await this.match.playHand();
        } catch (e) {
          this.log('hand error', e);
          this.running = false;
          this.notice = 'The hand stopped because of a server error: ' + e.message;
          this.changed();
          break;
        }
        this._afterHand(rec);
        await sleep(rec.result.uncontested ? Math.min(1200, this.interHandMs) : this.interHandMs);
        if (this.destroyed) break;
      }
    } finally {
      this.loopActive = false;
    }
  }

  _afterHand(rec) {
    this.lastResult = Object.assign(publicResult(rec.result), {
      handNo: rec.handNo,
      commitment: rec.commitment,
      names: Object.fromEntries(rec.seating.map((s) => [s.seat, s.name])),
    });
    // Seed reveal: a cash hand at once; a duplicate board only after its last rotation,
    // because the same deck is dealt again to the rotated seats.
    const reveal = this.config.mode === 'duplicate' ? rec.setComplete : true;
    if (reveal) {
      this.revealed.push({ handNo: rec.handNo, label: rec.label, commitment: rec.commitment, handSeed: rec.handSeed });
      if (this.revealed.length > 200) this.revealed.shift();
      this.lastResult.revealedSeed = rec.handSeed;
    }
    this.recent.unshift({
      handNo: rec.handNo,
      board: rec.board,
      winners: rec.result.pots.flatMap((p) => p.winners.map((w) => ({ name: rec.seating.find((s) => s.seat === w.seat).name, amount: w.amount }))),
      failures: rec.failures.length,
    });
    if (this.recent.length > 20) this.recent.pop();
    for (const pid of [...this.pendingRemoval]) this._finalRemove(pid);
    this.changed();
  }

  _onMatchEvent(type, d) {
    if (type === 'turn') {
      this.turn = { seat: d.seat, deadline: d.deadline, handId: d.hand.handId };
    } else if (type === 'action' || type === 'handStart') {
      this.turn = null;
    } else if (type === 'handEnd') {
      this.turn = null;
    }
    if (type === 'action' && d.entry && !d.failure) {
      const s = this.seats.find((x) => x && x.pid === d.rec.seating.find((q) => q.seat === d.seat).id);
      if (s) s.timeoutsInRow = 0;
    }
    this.changed();
  }

  /** A human (or browser bot) action from a client. */
  submitAction(pid, handId, action) {
    const s = this.seats.find((x) => x && x.pid === pid);
    if (!s || !(s.controller instanceof HumanController)) return 'no seat';
    this.touch();
    return s.controller.submit(handId, sanitizeAction(action));
  }

  // ---- state for viewers ----
  changed() {
    this.rev++;
    this.onChange(this);
  }

  touch() {
    this.lastActivity = Date.now();
  }

  stateFor(pid, isHost) {
    const cur = this.match.current;
    let hand = null;
    let handSeat = null;
    if (cur) {
      const mine = pid ? cur.plan.seating.find((s) => s.p.id === pid) : null;
      handSeat = mine ? mine.seat : null;
      hand = handSeat !== null ? cur.hand.viewFor(handSeat) : cur.hand.publicView();
      hand.names = Object.fromEntries(cur.plan.seating.map((s) => [s.seat, s.p.name]));
      hand.kinds = Object.fromEntries(cur.plan.seating.map((s) => [s.seat, s.p.kind]));
      hand.commitment = cur.rec.commitment;
      hand.label = this.config.mode === 'duplicate' ? `board ${cur.plan.set + 1}, rotation ${cur.plan.rotation + 1}/${cur.plan.seating.length}` : null;
      if (this.turn && this.turn.handId === cur.hand.handId) {
        hand.deadline = this.turn.deadline;
      }
    }
    const me = pid ? this.seats.find((s) => s && s.pid === pid) : null;
    return {
      rev: this.rev,
      serverTime: Date.now(),
      room: { id: this.id, name: this.name },
      config: Object.assign({}, this.config, { interHandMs: this.interHandMs }),
      running: this.running,
      notice: this.notice || null,
      handsPlayed: this.match.handNo,
      seats: this.seats.map((s, i) => (s ? {
        seat: i,
        name: s.name,
        kind: s.kind,
        connected: s.kind === 'human' || s.kind === 'browser-bot' ? s.connected > 0 : true,
        sittingOut: !!(this.match.participants.find((p) => p.id === s.pid) || {}).sittingOut,
        leaving: !!s.leaving,
        stack: this.config.mode === 'duplicate' || this.config.stackMode === 'reset' ? this.config.startingStack : this.match.stacks.get(s.pid),
        you: s.pid === pid,
        botInfo: isHost && s.controller.info ? s.controller.info() : undefined,
      } : null)),
      you: { pid: me ? me.pid : null, seat: me ? me.seat : null, handSeat, isHost: !!isHost, kind: me ? me.kind : null },
      hand,
      lastResult: this.lastResult,
      revealed: this.revealed.slice(-20),
      recent: this.recent,
      stats: this.match.summary(),
      builtinBots: builtinNames(),
      uploads: isHost ? [...this.uploads.entries()].map(([id, u]) => ({ id, name: u.name, size: u.code.length })) : undefined,
    };
  }

  historyExport() {
    return {
      room: this.name,
      config: this.config,
      exportedAt: new Date().toISOString(),
      note: 'Hand seeds are included only for hands whose seed has been revealed (cash: after the hand; duplicate: after the whole set).',
      hands: this.match.history.map((h) => {
        const revealed = this.revealed.some((r) => r.handNo === h.handNo) || (this.config.mode === 'duplicate' && this.revealed.some((r) => r.label === h.label));
        const o = Object.assign({}, h);
        if (!revealed) o.handSeed = null;
        return o;
      }),
      summary: this.match.summary(),
    };
  }

  destroy() {
    this.destroyed = true;
    this.running = false;
    for (const s of this.seats) if (s && s.controller.stop) s.controller.stop();
  }
}

function cleanName(n) {
  if (typeof n !== 'string') return '';
  // printable characters only, collapse whitespace, 24 characters at most
  return n.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
}

function sanitizeAction(a) {
  if (!a || typeof a !== 'object') return null;
  const out = { type: typeof a.type === 'string' ? a.type.slice(0, 10) : '' };
  if (a.amount !== undefined) out.amount = typeof a.amount === 'number' ? a.amount : NaN;
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

module.exports = { Table, HumanController, cleanName, hashToken, MAX_SEATS };
