'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, newStats, meanSd } = require('../../server/stats');

test('meanSd', () => {
  const r = meanSd([1, 2, 3, 4]);
  assert.equal(r.mean, 2.5);
  assert.ok(Math.abs(r.sd - 1.2909944) < 1e-6);
});

test('bb/100, standard error and verdicts', () => {
  const stats = new Map([['a', Object.assign(newStats(), { hands: 400, net: 4000 })], ['b', Object.assign(newStats(), { hands: 10, net: 0 })]]);
  // a: +1 bb per hand with sd 2 over 400 hands -> 100 bb/100, se = 2/20*100 = 10
  const ua = [];
  for (let i = 0; i < 400; i++) ua.push(i % 2 ? 3 : -1);
  const units = new Map([['a', ua], ['b', [0, 1, -1, 0, 0, 0, 0, 0, 0, 0]]]);
  const out = summarize({ stats, units, handsPerUnit: 1 });
  const a = out.find((x) => x.id === 'a');
  assert.equal(a.bbPer100, 100);
  assert.ok(Math.abs(a.se100 - 10.01) < 0.05);
  assert.equal(a.verdict, 'winning beyond noise (95%)');
  assert.equal(out.find((x) => x.id === 'b').verdict, 'too few samples to judge');
  // duplicate units: one value per set of 4 hands
  const d = summarize({ stats, units: new Map([['a', ua]]), handsPerUnit: 4 });
  assert.equal(d.find((x) => x.id === 'a').bbPer100, 25);
});
