'use strict';
// Child process that runs ONE untrusted bot. It is started by sandbox.js inside the strongest
// available OS sandbox (bubblewrap, or unshare + an unprivileged user) and with Node's
// permission model (no file system, child processes, workers, native addons or WASI).
//
// Layers inside this process (defence in depth, not the main boundary):
// - The bot runs in a fresh vm context whose global object has a null prototype; no function
//   or object from this realm is placed in it (data crosses only as JSON strings), so the
//   usual `this.constructor.constructor('return process')()` escape has nothing to climb.
// - eval / new Function / WebAssembly code generation are disabled in that context.
// - Every call into bot code has a CPU timeout (vm timeout, microtasks included); the parent
//   also kills the whole process when its wall-clock deadline passes.
// The parent never sends anything but this seat's own view, so even a full escape from
// this process cannot reveal other players' cards or the deck seed.
const vm = require('vm');

const MAX_LOG_LINES = 20;
const MAX_LOG_CHARS = 500;

let ctx = null;
let initError = null;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

const PRELUDE = `
(function (g) {
  'use strict';
  var logs = [];
  function fmt(a) {
    try { return typeof a === 'string' ? a : JSON.stringify(a); } catch (e) { return String(a); }
  }
  var con = {
    log: function () {
      if (logs.length >= ${MAX_LOG_LINES}) return;
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(fmt(arguments[i]));
      logs.push(parts.join(' ').slice(0, ${MAX_LOG_CHARS}));
    }
  };
  con.info = con.warn = con.error = con.debug = con.log;
  Object.defineProperty(g, 'console', { value: Object.freeze(con), writable: false, configurable: false });
  Object.defineProperty(g, '__takeLogs', { value: function () { var l = logs; logs = []; return JSON.stringify(l); } });
  // Reproducible Math.random: re-seeded from the view's entropy before every decision.
  var s0 = 1, s1 = 2, s2 = 3, s3 = 4;
  function rnd() {
    var t = s1 << 9, r = s0 * 5; r = ((r << 7) | (r >>> 25)) * 9;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = (s3 << 11) | (s3 >>> 21);
    return (r >>> 0) / 4294967296;
  }
  Math.random = rnd;
  Object.defineProperty(g, '__seed', { value: function (hex) {
    s0 = parseInt(hex.slice(0, 8), 16) | 1; s1 = parseInt(hex.slice(8, 16), 16) | 0;
    s2 = parseInt(hex.slice(16, 24), 16) | 0; s3 = parseInt(hex.slice(24, 32), 16) | 0;
    for (var i = 0; i < 12; i++) rnd();
  } });
  var mod = { exports: {} };
  g.module = mod;
  g.exports = mod.exports;
  Object.defineProperty(g, '__fn', { value: function (name) {
    var e = g.module && g.module.exports;
    if (e && typeof e[name] === 'function') return e[name];
    if (typeof g[name] === 'function') return g[name];
    return null;
  } });
  Object.defineProperty(g, '__call', { value: function (name, json) {
    var f = g.__fn(name);
    if (!f) return name === 'decide' ? JSON.stringify({ err: 'bot does not define decide(view)' }) : '{}';
    var arg = JSON.parse(json);
    if (name === 'decide' && arg && typeof arg.entropy === 'string') g.__seed(arg.entropy);
    var box = { done: false };
    try {
      var r = f(arg);
      if (r && typeof r.then === 'function') {
        r.then(function (x) { box.done = true; box.val = x; }, function (e) { box.done = true; box.err = String(e && e.message || e); });
      } else { box.done = true; box.val = r; }
    } catch (e) { box.done = true; box.err = String(e && e.message || e); }
    g.__box = box;
    return '';
  } });
  Object.defineProperty(g, '__result', { value: function () {
    var b = g.__box || { done: false };
    if (!b.done) return JSON.stringify({ err: 'decide() returned a promise that did not settle (no timers are available)' });
    if (b.err !== undefined) return JSON.stringify({ err: b.err });
    try { return JSON.stringify({ val: b.val === undefined ? null : b.val }); }
    catch (e) { return JSON.stringify({ err: 'result is not JSON-serializable' }); }
  } });
})(this);
`;

function run(code, timeoutMs) {
  return new vm.Script(code, { filename: 'bot.js' }).runInContext(ctx, { timeout: timeoutMs, breakOnSigint: false });
}

function init(msg) {
  try {
    const sandbox = Object.create(null);
    ctx = vm.createContext(sandbox, {
      name: 'bot',
      codeGeneration: { strings: false, wasm: false },
      microtaskMode: 'afterEvaluate',
    });
    run(PRELUDE, 1000);
    run(String(msg.code), Math.min(Math.max(msg.timeoutMs | 0, 50), 5000));
    const has = run('typeof __fn("decide") === "function"', 200);
    if (!has) throw new Error('bot does not define decide(view)');
    if (run('typeof __fn("init") === "function"', 200)) {
      ctx.__arg = JSON.stringify(msg.info || {});
      run('__call("init", __arg); delete this.__arg;', msg.timeoutMs);
    }
    send({ t: 'ready', logs: JSON.parse(run('__takeLogs()', 200)) });
  } catch (e) {
    initError = String((e && e.message) || e).slice(0, 500);
    send({ t: 'init_error', error: initError });
  }
}

function call(name, msg) {
  if (!ctx || initError) {
    send({ t: 'result', id: msg.id, err: initError || 'not initialised' });
    return;
  }
  try {
    ctx.__arg = JSON.stringify(msg.data);
    run('__call(' + JSON.stringify(name) + ', __arg)', msg.timeoutMs);
    const out = JSON.parse(run('__result()', 200));
    const logs = JSON.parse(run('__takeLogs()', 200));
    if (name === 'decide') send({ t: 'result', id: msg.id, val: out.val, err: out.err, logs });
  } catch (e) {
    const m = String((e && e.message) || e);
    send({ t: 'result', id: msg.id, err: /timed out/i.test(m) ? 'timeout: ' + m : m.slice(0, 500), timeout: /timed out/i.test(m) });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  if (buf.length > 4 * 1024 * 1024) process.exit(3);
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { continue; }
    if (msg.t === 'init') init(msg);
    else if (msg.t === 'decide') call('decide', msg);
    else if (msg.t === 'event') call('onEvent', msg);
  }
});
process.stdin.on('end', () => process.exit(0));
