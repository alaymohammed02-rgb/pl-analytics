#!/usr/bin/env node
'use strict';
// Headless bot-vs-bot experiment.
// node cli/experiment.js --bots builtin:tag,builtin:random,./examples/bots/pairs.js --hands 2000 --mode duplicate [--seed HEX] [--out results.json]
const fs = require('fs');
const { runExperiment } = require('../server/experiment');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
if (!args.bots) {
  console.error('usage: node cli/experiment.js --bots builtin:tag,builtin:random,path/to/bot.js --hands 1000 [--mode duplicate|cash] [--seed HEX] [--stack 10000] [--sb 50] [--bb 100] [--timeout 1000] [--out file.json]');
  process.exit(2);
}
const participants = args.bots.split(',').map((b) => (b.startsWith('builtin:') ? { name: b.slice(8), bot: b } : { name: b.split('/').pop().replace(/\.js$/, ''), code: fs.readFileSync(b, 'utf8') }));
runExperiment({
  participants,
  hands: Number(args.hands || 1000),
  seed: args.seed,
  config: {
    mode: args.mode || 'duplicate', stackMode: 'reset',
    startingStack: Number(args.stack || 10000), smallBlind: Number(args.sb || 50), bigBlind: Number(args.bb || 100),
    botTimeoutMs: Number(args.timeout || 1000),
  },
  onProgress: (p) => process.stderr.write(`\r${p.done}/${p.total} hands`),
}).then((r) => {
  process.stderr.write('\n');
  console.log(`seed ${r.seed}  config ${r.configHash}  ${r.handsPlayed} hands in ${r.seconds.toFixed(1)} s  chip conservation ${r.summary.chipConservation.ok ? 'OK' : 'FAILED'}`);
  console.table(r.summary.players.map((p) => ({ name: p.name, hands: p.hands, bbPer100: p.bbPer100, ci95: p.ci95 ? p.ci95.join(' to ') : '-', verdict: p.verdict, timeouts: p.timeouts, errors: p.errors + p.crashes, invalid: p.invalidActions })));
  if (args.out) fs.writeFileSync(args.out, JSON.stringify(r, null, 2));
}, (e) => { console.error(e.message); process.exit(1); });
