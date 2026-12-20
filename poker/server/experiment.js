'use strict';
// Headless experiments: bots only, no delays, same engine and Match as live tables.
const { Match, normalizeConfig, hashConfig } = require('./match');
const { makeBuiltin, builtinNames } = require('./bots/builtin');
const { SandboxBot } = require('./bots/sandbox');
const { isSeed, newSeed } = require('./rng');

const MAX_HANDS = 200000;

function controllerFor(spec) {
  if (typeof spec.bot === 'string' && spec.bot.startsWith('builtin:')) {
    const n = spec.bot.slice(8);
    if (!builtinNames().includes(n)) throw new Error('unknown built-in bot ' + n);
    return makeBuiltin(n);
  }
  if (typeof spec.code === 'string') return new SandboxBot({ code: spec.code, name: spec.name || 'bot' });
  throw new Error('each participant needs bot "builtin:<name>" or code');
}

/**
 * @param {object} o
 * @param {object} o.config Match config (mode, startingStack, blinds, botTimeoutMs, stackMode)
 * @param {{name:string, bot?:string, code?:string}[]} o.participants 2..9
 * @param {number} o.hands requested hands (rounded up to whole duplicate sets)
 * @param {string} [o.seed] master seed (64 hex); generated when missing
 * @param {(p:{done:number,total:number})=>void} [o.onProgress]
 * @param {{aborted:boolean}} [o.signal]
 * @param {boolean} [o.keepHistory] keep every hand record (memory grows with hands)
 */
async function runExperiment(o) {
  const parts = o.participants || [];
  if (parts.length < 2 || parts.length > 9) throw new Error('an experiment needs 2 to 9 participants');
  const cfg = normalizeConfig(Object.assign({ stackMode: 'reset' }, o.config || {}));
  let hands = Number(o.hands);
  if (!Number.isSafeInteger(hands) || hands < 1 || hands > MAX_HANDS) throw new Error(`hands must be 1..${MAX_HANDS}`);
  if (cfg.mode === 'duplicate') hands = Math.ceil(hands / parts.length) * parts.length;
  const seed = o.seed ? String(o.seed).toLowerCase() : newSeed();
  if (!isSeed(seed)) throw new Error('seed must be 64 hex characters');
  const controllers = parts.map(controllerFor);
  const match = new Match({
    config: cfg,
    masterSeed: seed,
    keepHistory: !!o.keepHistory,
    participants: parts.map((p, i) => ({
      id: 'p' + (i + 1),
      name: String(p.name || p.bot || 'bot ' + (i + 1)).slice(0, 24),
      seat: i,
      controller: controllers[i],
      kind: controllers[i].kind,
    })),
  });
  const started = Date.now();
  let stoppedEarly = null;
  const failureLog = [];
  try {
    for (let h = 0; h < hands; h++) {
      if (o.signal && o.signal.aborted) { stoppedEarly = 'cancelled'; break; }
      if (!match.canDeal()) { stoppedEarly = 'fewer than two players have chips'; break; }
      const rec = await match.playHand();
      for (const f of rec.failures) if (failureLog.length < 500) failureLog.push(Object.assign({ handNo: rec.handNo }, f));
      if (o.onProgress && (h % 25 === 0 || h === hands - 1)) o.onProgress({ done: h + 1, total: hands });
      if (h % 10 === 9) await new Promise((r) => setImmediate(r)); // keep the server responsive
    }
  } finally {
    for (const c of controllers) if (c.stop) c.stop();
  }
  const summary = match.summary();
  return {
    seed,
    config: cfg,
    configHash: hashConfig(cfg),
    participants: parts.map((p, i) => ({ id: 'p' + (i + 1), name: match.participants[i].name, bot: p.bot || 'uploaded code' })),
    handsRequested: o.hands,
    handsPlayed: match.handNo,
    stoppedEarly,
    seconds: (Date.now() - started) / 1000,
    summary,
    failures: failureLog,
    history: o.keepHistory ? match.history : undefined,
    notes: [
      'bb/100 is the actual result; the 95% interval (normal approximation, ±1.96 standard errors) shows the statistical uncertainty around it.',
      cfg.mode === 'duplicate'
        ? 'Duplicate mode: the independent sample is one board played in every rotation, so the interval uses one value per complete set.'
        : 'The independent sample is one hand.',
      'Timeouts, errors, crashes and invalid actions are counted and the default action (check, else fold) is played and included in the results.',
      'Re-running with the same seed, configuration and deterministic bots reproduces every deck and decision.',
    ],
  };
}

module.exports = { runExperiment, MAX_HANDS };
