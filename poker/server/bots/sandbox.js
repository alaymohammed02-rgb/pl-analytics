'use strict';
// Runs untrusted bot code in a separate OS process, inside the strongest sandbox this machine
// offers (detected once at start):
//   'bwrap'   bubblewrap: new user, PID, network, IPC, UTS and cgroup namespaces, no network
//             at all, read-only system files, an empty /tmp, unprivileged uid 65534,
//             all capabilities dropped, killed when the server dies.
//   'unshare' (server running as root without bubblewrap) new network, PID, IPC and UTS
//             namespaces, then the bot drops to uid/gid 65534 with no_new_privs.
//   'process' a plain child process: separate memory and an empty environment only. This
//             is NOT a security boundary against hostile code; uploads are refused in this
//             mode unless POKER_ALLOW_WEAK_SANDBOX=1.
// In every mode the child also runs with Node's permission model (--permission: no file
// system, child processes, workers, addons or WASI), a small V8 heap, a file-descriptor
// limit, an empty environment, and inside a vm context (see sandbox-host.js).
// Node's permission model and vm are seat belts, not boundaries; the OS sandbox is the
// boundary, and the information boundary is that the bot only ever receives its own view.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOST_SRC = path.join(__dirname, 'sandbox-host.js');
const MAX_LINE = 256 * 1024;
const NOBODY = 65534;

let detected = null;
let hostCopy = null;

function hostScript() {
  // A copy in a world-readable temp directory, so an unprivileged uid can read it.
  if (hostCopy && fs.existsSync(hostCopy)) return hostCopy;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holdem-bot-'));
  fs.chmodSync(dir, 0o755);
  hostCopy = path.join(dir, 'host.js');
  fs.copyFileSync(HOST_SRC, hostCopy);
  fs.chmodSync(hostCopy, 0o644);
  return hostCopy;
}

function nodeArgs(memoryMb, script, opts) {
  if (opts && opts.permission === false) return [`--max-old-space-size=${memoryMb}`, script]; // tests only
  return ['--permission', `--max-old-space-size=${memoryMb}`, '--stack-size=900', '--disallow-code-generation-from-strings', script];
}

function haveCmd(cmd) {
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

function bwrapArgs(memoryMb, script, opts) {
  const args = [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--cap-drop', 'ALL',
    '--uid', String(NOBODY), '--gid', String(NOBODY),
    '--ro-bind', '/usr', '/usr',
  ];
  for (const d of ['/lib', '/lib64', '/lib32', '/bin', '/sbin']) {
    try {
      const st = fs.lstatSync(d);
      if (st.isSymbolicLink()) args.push('--symlink', fs.readlinkSync(d), d);
      else if (st.isDirectory()) args.push('--ro-bind', d, d);
    } catch (_) { /* missing */ }
  }
  const nodeDir = path.dirname(fs.realpathSync(process.execPath));
  const nodeRoot = path.dirname(nodeDir);
  if (!nodeRoot.startsWith('/usr')) args.push('--ro-bind', nodeRoot, nodeRoot);
  args.push('--ro-bind', script, '/sandbox/host.js');
  const inner = (opts && opts.innerScript) || '/sandbox/host.js';
  args.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--chdir', '/tmp');
  const prl = haveCmd('prlimit');
  const tail = [fs.realpathSync(process.execPath), ...nodeArgs(memoryMb, inner, opts)];
  return ['bwrap', [...args, '--', ...(prl ? [prl, '--nofile=64', '--core=0', '--'] : []), ...tail]];
}

function unshareArgs(memoryMb, script, opts) {
  const prl = haveCmd('prlimit');
  return ['unshare', [
    '--net', '--ipc', '--uts', '--pid', '--fork', '--kill-child', '--',
    'setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', '--no-new-privs', '--',
    ...(prl ? [prl, '--nofile=64', '--core=0', '--'] : []),
    process.execPath, ...nodeArgs(memoryMb, script, opts),
  ]];
}

function processArgs(memoryMb, script, opts) {
  return [process.execPath, nodeArgs(memoryMb, script, opts)];
}

function probe(builder) {
  try {
    const [cmd, args] = builder(32, hostScript());
    // The host exits when stdin closes: an immediate EOF tells us the sandbox starts.
    const r = spawnSync(cmd, args, { input: '', env: {}, timeout: 8000, cwd: os.tmpdir() });
    return r.status === 0;
  } catch (_) {
    return false;
  }
}

/** Detect the strongest working sandbox. POKER_SANDBOX can force bwrap|unshare|process. */
function detectSandbox(force) {
  if (detected && !force) return detected;
  const want = force || process.env.POKER_SANDBOX || 'auto';
  const candidates = [];
  if ((want === 'auto' || want === 'bwrap') && haveCmd('bwrap')) candidates.push(['bwrap', bwrapArgs]);
  if ((want === 'auto' || want === 'unshare') && process.getuid && process.getuid() === 0 && haveCmd('unshare') && haveCmd('setpriv')) {
    candidates.push(['unshare', unshareArgs]);
  }
  if (want === 'auto' || want === 'process') candidates.push(['process', processArgs]);
  for (const [level, builder] of candidates) {
    if (probe(builder)) {
      detected = {
        level,
        strong: level !== 'process',
        builder,
        description: {
          bwrap: 'bubblewrap: separate namespaces (no network), read-only system, uid 65534, no capabilities, Node permission model, vm context',
          unshare: 'unshare + setpriv: separate network/PID/IPC namespaces (no network), uid 65534, no_new_privs, Node permission model, vm context',
          process: 'plain child process with Node permission model and vm context only (NOT a security boundary)',
        }[level],
      };
      return detected;
    }
  }
  detected = { level: 'none', strong: false, builder: null, description: 'no working sandbox found' };
  return detected;
}

class SandboxBot {
  /**
   * @param {object} o
   * @param {string} o.code bot source
   * @param {string} o.name
   * @param {number} [o.memoryMb]
   * @param {number} [o.maxRestarts]
   */
  constructor(o) {
    if (typeof o.code !== 'string' || o.code.length === 0) throw new Error('bot code is empty');
    if (o.code.length > 200 * 1024) throw new Error('bot code is larger than 200 KB');
    this.kind = 'sandbox';
    this.code = o.code;
    this.name = o.name || 'bot';
    this.memoryMb = o.memoryMb || 64;
    this.maxRestarts = o.maxRestarts === undefined ? 5 : o.maxRestarts;
    this.sandbox = detectSandbox();
    if (!this.sandbox.builder) throw new Error('no sandbox available');
    this.child = null;
    this.restarts = 0;
    this.initError = null;
    this.disabled = null;
    this.pending = new Map();
    this.nextId = 1;
    this.logs = [];
    this.starting = null;
  }

  _spawn() {
    const [cmd, args] = this.sandbox.builder(this.memoryMb, hostScript());
    const child = spawn(cmd, args, { env: {}, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], detached: false });
    this.child = child;
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      if (buf.length > MAX_LINE) { this._kill('output too large'); return; }
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try { msg = JSON.parse(line); } catch (_) { continue; }
        this._onMessage(msg);
      }
    });
    let errBytes = 0;
    child.stderr.on('data', (d) => {
      errBytes += d.length;
      if (errBytes < 4000) this._log('[stderr] ' + String(d).slice(0, 500));
    });
    child.stdin.on('error', () => {});
    child.on('exit', (code, sig) => {
      if (this.child === child) this.child = null;
      const err = new Error(`bot process exited (${sig || code})`);
      err.crashed = true;
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
      if (this._readyWait) { this._readyWait.reject(err); this._readyWait = null; }
    });
    return child;
  }

  _log(s) {
    this.logs.push(s);
    if (this.logs.length > 50) this.logs.shift();
  }

  _kill(reason) {
    if (this.child) {
      this._log('[killed] ' + reason);
      try { this.child.kill('SIGKILL'); } catch (_) { /* ignore */ }
    }
  }

  _onMessage(msg) {
    if (msg.logs) for (const l of msg.logs.slice(0, 20)) this._log(String(l).slice(0, 500));
    if (msg.t === 'ready' && this._readyWait) { this._readyWait.resolve(); this._readyWait = null; return; }
    if (msg.t === 'init_error' && !this._readyWait) { this.initError = String(msg.error).slice(0, 500); return; }
    if (msg.t === 'init_error' && this._readyWait) {
      this.initError = String(msg.error).slice(0, 500);
      this._readyWait.reject(new Error('bot failed to load: ' + this.initError));
      this._readyWait = null;
      return;
    }
    if (msg.t === 'result') {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.err) {
        const e = new Error(String(msg.err).slice(0, 300));
        if (msg.timeout) e.timeout = true;
        p.reject(e);
      } else p.resolve(msg.val);
    }
  }

  async _ensure(timeoutMs) {
    if (this.initError) throw new Error('bot failed to load: ' + this.initError);
    if (this.disabled) throw new Error(this.disabled);
    if (this.child && !this.starting) return;
    if (this.starting) return this.starting;
    if (this.everStarted) {
      this.restarts++;
      if (this.restarts > this.maxRestarts) {
        this.disabled = `bot disabled after ${this.maxRestarts} restarts`;
        throw new Error(this.disabled);
      }
    }
    this.everStarted = true;
    const child = this._spawn();
    this.starting = new Promise((resolve, reject) => {
      const t = setTimeout(() => { this._kill('init timeout'); reject(new Error('bot did not start in time')); }, Math.max(3000, timeoutMs));
      this._readyWait = {
        resolve: () => { clearTimeout(t); resolve(); },
        reject: (e) => { clearTimeout(t); reject(e); },
      };
      child.stdin.write(JSON.stringify({ t: 'init', code: this.code, timeoutMs: Math.max(200, timeoutMs), info: { name: this.name } }) + '\n');
    });
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async decide(view, ctx) {
    const deadline = (ctx && ctx.deadline) || Date.now() + 2000;
    await this._ensure(Math.max(100, deadline - Date.now()));
    const remaining = Math.max(20, deadline - Date.now());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // vm timeout did not fire in time (e.g. an async hang or an escape): kill the process.
        if (this.pending.has(id)) {
          this.pending.delete(id);
          this._kill('decision deadline');
          const e = new Error('decision deadline passed; process killed');
          e.timeout = true;
          reject(e);
        }
      }, remaining + 150);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const line = JSON.stringify({ t: 'decide', id, data: view, timeoutMs: Math.max(10, remaining - 10) });
      this.child.stdin.write(line + '\n');
      if (ctx && ctx.signal) ctx.signal.addEventListener('abort', () => {
        if (this.pending.has(id)) { this.pending.delete(id); clearTimeout(timer); this._kill('aborted after timeout'); }
      }, { once: true });
    });
  }

  /** Fresh bot memory (new vm context, same code) before the next decision. */
  reset() {
    if (!this.child || this.starting) return;
    try { this.child.stdin.write(JSON.stringify({ t: 'init', code: this.code, timeoutMs: 1000, info: { name: this.name } }) + '\n'); } catch (_) { /* ignore */ }
  }

  notify(evt) {
    if (!this.child || this.starting) return;
    try { this.child.stdin.write(JSON.stringify({ t: 'event', id: 0, data: evt, timeoutMs: 200 }) + '\n'); } catch (_) { /* ignore */ }
  }

  stop() {
    this._kill('stopped');
    this.disabled = 'stopped';
  }

  info() {
    return { sandbox: this.sandbox.level, restarts: this.restarts, initError: this.initError, disabled: this.disabled, logs: this.logs.slice(-10) };
  }
}

/** Load a bot without playing: returns null on success, or the load error. */
async function checkBotCode(code, timeoutMs = 2000) {
  const b = new SandboxBot({ code, name: 'check', maxRestarts: 0 });
  try {
    await b._ensure(timeoutMs);
    return null;
  } catch (e) {
    return String(e.message || e);
  } finally {
    b.stop();
  }
}

module.exports = { SandboxBot, detectSandbox, checkBotCode };
