'use strict';
// Statistics for experiments. Actual results (chips won) are kept separate from the
// statistical uncertainty around them (standard error, 95% interval).

function newStats() {
  return {
    hands: 0, net: 0, sumSq: 0, vpip: 0, pfr: 0, showdowns: 0, showdownWins: 0,
    potsWon: 0, decisions: 0, decisionMs: 0, maxDecisionMs: 0,
    timeouts: 0, errors: 0, invalid: 0, crashes: 0,
  };
}

function meanSd(values) {
  const n = values.length;
  if (n === 0) return { n, mean: 0, sd: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n < 2) return { n, mean, sd: 0 };
  let ss = 0;
  for (const v of values) ss += (v - mean) * (v - mean);
  return { n, mean, sd: Math.sqrt(ss / (n - 1)) };
}

/**
 * Summary per participant.
 * @param {object} p
 * @param {Map<string,object>} p.stats per participant id
 * @param {Map<string,number[]>} p.units per participant id, the independent results in big
 *   blinds: one per hand (normal play) or one per duplicate set (sum over its rotations)
 * @param {number} p.handsPerUnit 1, or the number of rotations in a duplicate set
 */
function summarize({ stats, units, handsPerUnit, names }) {
  const out = [];
  for (const [id, s] of stats) {
    const u = units.get(id) || [];
    const { n, mean, sd } = meanSd(u);
    const per100 = 100 / handsPerUnit;
    const bb100 = mean * per100;
    const se100 = n > 1 ? (sd / Math.sqrt(n)) * per100 : null;
    const lo = se100 !== null ? bb100 - 1.96 * se100 : null;
    const hi = se100 !== null ? bb100 + 1.96 * se100 : null;
    let verdict;
    if (n < 30) verdict = 'too few samples to judge';
    else if (lo > 0) verdict = 'winning beyond noise (95%)';
    else if (hi < 0) verdict = 'losing beyond noise (95%)';
    else verdict = 'within noise (95% interval includes 0)';
    out.push({
      id,
      name: names ? names.get(id) : id,
      hands: s.hands,
      netChips: s.net,
      bbPer100: round(bb100, 2),
      se100: se100 === null ? null : round(se100, 2),
      ci95: lo === null ? null : [round(lo, 2), round(hi, 2)],
      samples: n,
      verdict,
      vpip: pct(s.vpip, s.hands),
      pfr: pct(s.pfr, s.hands),
      showdowns: s.showdowns,
      showdownWinRate: pct(s.showdownWins, s.showdowns),
      decisions: s.decisions,
      avgDecisionMs: s.decisions ? round(s.decisionMs / s.decisions, 2) : 0,
      maxDecisionMs: round(s.maxDecisionMs, 1),
      timeouts: s.timeouts,
      errors: s.errors,
      invalidActions: s.invalid,
      crashes: s.crashes,
      failureRate: pct(s.timeouts + s.errors + s.invalid, s.decisions),
    });
  }
  return out;
}

function pct(a, b) {
  return b ? round((100 * a) / b, 1) : 0;
}

function round(x, d) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

module.exports = { newStats, summarize, meanSd };
