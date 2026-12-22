'use strict';
// HTTP + WebSocket server.
// - Static client (public/) with strict security headers.
// - JSON API for rooms, bot uploads and experiments (access code / host token required).
// - One WebSocket per browser tab; the server pushes each viewer's own state.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { Table, cleanName } = require('./table');
const { token, safeEqual } = require('./rng');
const { KeyedLimiter, TokenBucket } = require('./ratelimit');
const { detectSandbox, checkBotCode } = require('./bots/sandbox');
const { runExperiment, MAX_HANDS } = require('./experiment');
const { builtinNames } = require('./bots/builtin');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.md': 'text/plain; charset=utf-8',
};
const CSP_APP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
  + "frame-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; manifest-src 'self'";
// The academy page sets seat positions with inline style attributes.
const CSP_LEARN = CSP_APP.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
// The browser-bot frame: sandboxed (opaque origin) even if opened directly, no network.
const CSP_BOTFRAME = "default-src 'none'; script-src 'self' blob:; worker-src blob:; connect-src 'none'; "
  + "frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts";

function createServer(opts = {}) {
  const accessCode = opts.accessCode || process.env.POKER_ACCESS_CODE || token(9);
  const allowWeak = opts.allowWeakSandbox !== undefined ? opts.allowWeakSandbox : process.env.POKER_ALLOW_WEAK_SANDBOX === '1';
  const trustProxy = opts.trustProxy !== undefined ? opts.trustProxy : process.env.POKER_TRUST_PROXY === '1';
  const log = opts.quiet ? () => {} : (...a) => console.log(new Date().toISOString(), ...a);
  const sandbox = detectSandbox();
  const rooms = new Map();
  const experiments = new Map();
  const limits = {
    api: new KeyedLimiter(2, 60), // HTTP API requests per IP
    create: new KeyedLimiter(10 / 3600, opts.createBurst || 10), // rooms/experiments per IP per hour
    auth: new KeyedLimiter(20 / 600, 20), // failed authentications per IP
    wsConnect: new KeyedLimiter(1, opts.wsBurst || 30),
  };
  const wsPerIp = new Map();
  const MAX_WS_PER_IP = opts.maxWsPerIp || 30;

  function ipOf(req) {
    if (trustProxy) {
      const xf = req.headers['x-forwarded-for'];
      if (typeof xf === 'string' && xf) return xf.split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function secHeaders(res, csp) {
    res.setHeader('Content-Security-Policy', csp || CSP_APP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', csp === CSP_BOTFRAME ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  }

  function json(res, code, obj) {
    secHeaders(res);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(Object.assign(new Error('request too large'), { status: 413 })); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (_) { reject(Object.assign(new Error('invalid JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  function bearer(req) {
    const h = req.headers.authorization;
    return typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  }

  function checkAccess(req, ip, code) {
    if (safeEqual(String(code || ''), accessCode)) return true;
    limits.auth.take(ip);
    return false;
  }

  function authLimited(ip) {
    // peek: a failed attempt costs a token; when none is left, refuse everything for a while
    const b = limits.auth.map.get(ip);
    return b && (b.take(0), b.tokens < 1);
  }

  function serveStatic(req, res, urlPath) {
    let p = urlPath.endsWith('/') ? urlPath + 'index.html' : urlPath;
    if (p === '/learn') p = '/learn/index.html';
    if (p.includes('\0')) return json(res, 400, { error: 'bad path' });
    const file = path.normalize(path.join(PUBLIC, decodeURIComponent(p)));
    if (!file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: 'forbidden' });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return json(res, 404, { error: 'not found' });
      const ext = path.extname(file);
      secHeaders(res, p === '/bot-frame.html' ? CSP_BOTFRAME : p.startsWith('/learn/') ? CSP_LEARN : CSP_APP);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': p === '/sw.js' || ext === '.html' ? 'no-cache' : 'public, max-age=300',
        'Content-Length': st.size,
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  function roomFromReq(id) {
    return typeof id === 'string' ? rooms.get(id) : null;
  }

  async function handleApi(req, res, url, ip) {
    if (!limits.api.take(ip)) return json(res, 429, { error: 'too many requests' });
    if (authLimited(ip)) return json(res, 429, { error: 'too many failed authentications; wait a few minutes' });
    const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
    if (req.method === 'GET' && parts[1] === 'info') {
      return json(res, 200, {
        name: 'Hold\'em Lab', playMoneyOnly: true,
        sandbox: { level: sandbox.level, strong: sandbox.strong, description: sandbox.description, uploadsAllowed: sandbox.strong || allowWeak },
        maxHands: MAX_HANDS,
        builtinBots: builtinNames(),
      });
    }
    if (req.method === 'POST' && parts[1] === 'login') {
      const body = await readBody(req, 4096);
      if (!checkAccess(req, ip, body.accessCode)) return json(res, 403, { error: 'wrong access code' });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && parts[1] === 'rooms' && parts.length === 2) {
      const body = await readBody(req, 16384);
      if (!checkAccess(req, ip, body.accessCode)) return json(res, 403, { error: 'wrong access code' });
      if (!limits.create.take(ip)) return json(res, 429, { error: 'too many rooms created; try later' });
      if (rooms.size >= (opts.maxRooms || 50)) return json(res, 503, { error: 'room limit reached' });
      let table;
      const id = token(9);
      try {
        table = new Table({ id, name: cleanName(body.name) || 'Private table', config: body.config, onChange: (t) => broadcast(t), logger: log });
      } catch (e) {
        return json(res, 400, { error: e.message });
      }
      const room = { id, table, roomToken: token(18), hostToken: token(24), clients: new Set(), created: Date.now() };
      rooms.set(id, room);
      log('room created', id);
      return json(res, 200, { roomId: id, roomToken: room.roomToken, hostToken: room.hostToken });
    }
    if (parts[1] === 'rooms' && parts[2]) {
      const room = roomFromReq(parts[2]);
      if (!room) return json(res, 404, { error: 'no such room' });
      const tok = bearer(req);
      const isHost = tok && safeEqual(tok, room.hostToken);
      if (!isHost) { limits.auth.take(ip); return json(res, 403, { error: 'host token required' }); }
      if (req.method === 'POST' && parts[3] === 'bots') {
        const body = await readBody(req, 256 * 1024);
        if (!sandbox.strong && !allowWeak) {
          return json(res, 403, { error: `uploaded bots are disabled: the only sandbox available here is "${sandbox.level}", which is not a security boundary (see SECURITY.md)` });
        }
        if (typeof body.code !== 'string' || !body.code.trim()) return json(res, 400, { error: 'code is required' });
        if (body.code.length > 200 * 1024) return json(res, 413, { error: 'bot code is larger than 200 KB' });
        if (room.table.uploads.size >= 20) return json(res, 400, { error: 'at most 20 uploaded bots per room' });
        const err = await checkBotCode(body.code);
        if (err) return json(res, 400, { error: err });
        const botId = token(6);
        room.table.uploads.set(botId, { name: cleanName(body.name) || 'Uploaded bot', code: body.code });
        room.table.changed();
        return json(res, 200, { botId });
      }
      if (req.method === 'GET' && parts[3] === 'history') {
        return json(res, 200, room.table.historyExport());
      }
      return json(res, 404, { error: 'not found' });
    }
    if (parts[1] === 'experiments') {
      if (req.method === 'POST' && parts.length === 2) {
        const body = await readBody(req, 2 * 1024 * 1024);
        if (!checkAccess(req, ip, body.accessCode)) return json(res, 403, { error: 'wrong access code' });
        const usesCode = Array.isArray(body.participants) && body.participants.some((p) => p && typeof p.code === 'string');
        if (usesCode && !sandbox.strong && !allowWeak) return json(res, 403, { error: 'uploaded bots are disabled on this machine (weak sandbox)' });
        if (!limits.create.take(ip)) return json(res, 429, { error: 'too many experiments; try later' });
        const running = [...experiments.values()].filter((e) => e.status === 'running').length;
        if (running >= 2) return json(res, 503, { error: 'two experiments are already running' });
        const id = token(9);
        const exp = { id, status: 'running', progress: { done: 0, total: body.hands }, created: Date.now(), signal: { aborted: false } };
        experiments.set(id, exp);
        runExperiment({
          config: body.config,
          participants: (body.participants || []).map((p) => ({ name: cleanName(p && p.name), bot: p && p.bot, code: p && p.code })),
          hands: body.hands,
          seed: body.seed || undefined,
          keepHistory: !!body.keepHistory && Number(body.hands) <= 5000,
          signal: exp.signal,
          onProgress: (pr) => { exp.progress = pr; },
        }).then((r) => {
          exp.status = 'done';
          exp.result = r;
          log('experiment done', id, r.handsPlayed, 'hands');
        }, (e) => {
          exp.status = 'failed';
          exp.error = e.message;
        });
        return json(res, 200, { id });
      }
      const exp = experiments.get(parts[2]);
      if (!exp) return json(res, 404, { error: 'no such experiment' });
      if (!checkAccess(req, ip, bearer(req))) return json(res, 403, { error: 'access code required' });
      if (req.method === 'POST' && parts[3] === 'cancel') {
        exp.signal.aborted = true;
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET') {
        const out = { id: exp.id, status: exp.status, progress: exp.progress, error: exp.error };
        if (exp.result) {
          out.result = Object.assign({}, exp.result);
          if (parts[3] !== 'full') delete out.result.history;
        }
        return json(res, 200, out);
      }
    }
    return json(res, 404, { error: 'not found' });
  }

  const server = http.createServer(async (req, res) => {
    const ip = ipOf(req);
    let url;
    try { url = new URL(req.url, 'http://local'); } catch (_) { return json(res, 400, { error: 'bad url' }); }
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url, ip);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
      return serveStatic(req, res, url.pathname);
    } catch (e) {
      if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'server error' });
      if (!e.status) log('error', e);
    }
  });
  server.headersTimeout = 20000;
  server.requestTimeout = 30000;

  // ---- WebSocket ----
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
    perMessageDeflate: false,
  });

  server.on('upgrade', (req, socket, head) => {
    const ip = ipOf(req);
    let url;
    try { url = new URL(req.url, 'http://local'); } catch (_) { socket.destroy(); return; }
    // Same-origin check (blocks cross-site WebSocket hijacking from other web pages).
    const origin = req.headers.origin;
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === req.headers.host; } catch (_) { ok = false; }
      if (!ok) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    }
    if (url.pathname !== '/ws' || !limits.wsConnect.take(ip) || (wsPerIp.get(ip) || 0) >= MAX_WS_PER_IP) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, ip));
  });

  function send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  function broadcast(table) {
    const room = rooms.get(table.id);
    if (!room) return;
    if (room.pendingBroadcast) return;
    // Coalesce bursts of changes into one push per tick.
    room.pendingBroadcast = true;
    setImmediate(() => {
      room.pendingBroadcast = false;
      for (const c of room.clients) send(c.ws, { t: 'state', state: table.stateFor(c.pid, c.isHost) });
    });
  }

  function onConnection(ws, ip) {
    wsPerIp.set(ip, (wsPerIp.get(ip) || 0) + 1);
    const client = { ws, ip, room: null, pid: null, isHost: false, bucket: new TokenBucket(15, 40), strikes: 0 };
    ws.isAlive = true;
    const helloTimer = setTimeout(() => { if (!client.room) ws.close(4001, 'hello required'); }, 10000);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return ws.close(4002, 'text only');
      if (!client.bucket.take()) {
        client.strikes++;
        send(ws, { t: 'error', code: 'rate_limited', message: 'too many messages' });
        if (client.strikes > 50) ws.close(4008, 'rate limit');
        return;
      }
      let msg;
      try { msg = JSON.parse(String(data)); } catch (_) { return send(ws, { t: 'error', code: 'bad_json', message: 'invalid JSON' }); }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return send(ws, { t: 'error', code: 'bad_message', message: 'missing t' });
      try {
        handleMessage(client, msg);
      } catch (e) {
        send(ws, { t: 'error', code: 'refused', message: String(e.message || e).slice(0, 300), ref: msg.ref });
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      wsPerIp.set(ip, Math.max(0, (wsPerIp.get(ip) || 1) - 1));
      if (client.room) {
        client.room.clients.delete(client);
        const s = client.pid && client.room.table.seats.find((x) => x && x.pid === client.pid);
        if (s) { s.connected = Math.max(0, s.connected - 1); client.room.table.changed(); }
      }
    });
  }

  function handleMessage(c, msg) {
    if (msg.t === 'ping') return send(c.ws, { t: 'pong', ts: msg.ts, serverTime: Date.now() });
    if (msg.t === 'hello') {
      const room = roomFromReq(msg.room);
      if (!room || !safeEqual(String(msg.roomToken || ''), room.roomToken)) {
        limits.auth.take(c.ip);
        if (authLimited(c.ip)) c.ws.close(4029, 'too many failures');
        return send(c.ws, { t: 'error', code: 'bad_room', message: 'room not found or wrong invitation link' });
      }
      if (c.room) c.room.clients.delete(c);
      c.room = room;
      c.isHost = !!(msg.hostToken && safeEqual(String(msg.hostToken), room.hostToken));
      c.pid = null;
      if (msg.seatToken) {
        const s = room.table.seatByToken(msg.seatToken);
        if (s) { c.pid = s.pid; s.connected++; }
      }
      room.clients.add(c);
      room.table.touch();
      send(c.ws, { t: 'welcome', pid: c.pid, isHost: c.isHost, resumed: !!c.pid });
      send(c.ws, { t: 'state', state: room.table.stateFor(c.pid, c.isHost) });
      if (c.pid) room.table.changed();
      return;
    }
    if (!c.room) throw new Error('say hello first');
    const table = c.room.table;
    switch (msg.t) {
      case 'resync':
        return send(c.ws, { t: 'state', state: table.stateFor(c.pid, c.isHost) });
      case 'sit': {
        if (c.pid) throw new Error('you already have a seat');
        const r = table.sitHuman(msg.seat, msg.name, { browserBot: !!msg.browserBot });
        c.pid = r.pid;
        const s = table.seats[r.seat];
        s.connected++;
        send(c.ws, { t: 'seated', seat: r.seat, seatToken: r.seatToken, pid: r.pid, ref: msg.ref });
        table.changed();
        return;
      }
      case 'leave': {
        const s = c.pid && table.seats.find((x) => x && x.pid === c.pid);
        if (s) table.removeSeat(s.seat);
        c.pid = null;
        return send(c.ws, { t: 'left', ref: msg.ref });
      }
      case 'sitout': {
        const s = c.pid && table.seats.find((x) => x && x.pid === c.pid);
        if (!s) throw new Error('no seat');
        return table.setSittingOut(s.seat, !!msg.value);
      }
      case 'action': {
        if (!c.pid) throw new Error('you have no seat');
        const err = table.submitAction(c.pid, msg.handId, msg.action);
        if (err) send(c.ws, { t: 'error', code: 'invalid_action', message: err, ref: msg.ref });
        return;
      }
      case 'host': {
        if (!c.isHost) throw new Error('host only');
        return hostOp(c, table, msg);
      }
      default:
        throw new Error('unknown message');
    }
  }

  function hostOp(c, table, msg) {
    switch (msg.op) {
      case 'addBot': table.addBot(msg.seat, String(msg.bot || ''), msg.name); break;
      case 'removeSeat': table.removeSeat(msg.seat); break;
      case 'config': table.setConfig(msg.config || {}); break;
      case 'start': table.start(); break;
      case 'pause': table.pause(); break;
      case 'reset': table.resetSession(); break;
      case 'sitout': table.setSittingOut(msg.seat, !!msg.value); break;
      default: throw new Error('unknown host operation');
    }
    send(c.ws, { t: 'ok', ref: msg.ref });
  }

  // Heartbeat: drop dead sockets (mobile networks often keep half-open connections).
  const hb = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch (_) { /* ignore */ }
    }
  }, opts.heartbeatMs || 25000);

  // Idle room cleanup
  const janitor = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms) {
      if (room.clients.size === 0 && now - room.table.lastActivity > (opts.roomIdleMs || 6 * 3600 * 1000)) {
        room.table.destroy();
        rooms.delete(id);
        log('room expired', id);
      } else if (room.clients.size === 0 && room.table.running && now - room.table.lastActivity > (opts.pauseIdleMs || 10 * 60 * 1000)) {
        room.table.pause();
      }
    }
    for (const [id, e] of experiments) if (e.status !== 'running' && now - e.created > 24 * 3600 * 1000) experiments.delete(id);
  }, 60000);

  function close() {
    clearInterval(hb);
    clearInterval(janitor);
    for (const room of rooms.values()) room.table.destroy();
    for (const e of experiments.values()) e.signal.aborted = true;
    for (const ws of wss.clients) ws.terminate();
    return new Promise((r) => server.close(() => r()));
  }

  return { server, rooms, experiments, accessCode, sandbox, close };
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

if (require.main === module) {
  const host = process.env.POKER_HOST || '127.0.0.1';
  const port = Number(process.env.POKER_PORT || 8080);
  const app = createServer();
  app.server.listen(port, host, () => {
    console.log('Hold\'em Lab (play money only)');
    console.log(`Listening on http://${host}:${port}`);
    if (host === '0.0.0.0') for (const a of lanAddresses()) console.log(`  LAN: http://${a}:${port}`);
    console.log(`Access code: ${app.accessCode}${process.env.POKER_ACCESS_CODE ? ' (from POKER_ACCESS_CODE)' : ' (random; set POKER_ACCESS_CODE to fix it)'}`);
    console.log(`Bot sandbox: ${app.sandbox.level} - ${app.sandbox.description}`);
    if (!app.sandbox.strong) console.log('WARNING: no OS-level sandbox; uploaded bots are refused unless POKER_ALLOW_WEAK_SANDBOX=1.');
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createServer, lanAddresses };
