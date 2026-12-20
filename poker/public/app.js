'use strict';
/* Hold'em Lab client. Vanilla JavaScript, no build step.
 * The client is a view: it renders the state the server pushes and sends intentions.
 * It never decides anything about the game. */
(function () {
  const $ = (id) => document.getElementById(id);
  const LS = window.localStorage;
  const SS = window.sessionStorage;

  // ---------- small DOM helpers (no innerHTML with data) ----------
  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'style') {
          // CSSOM, not the style attribute: the CSP (style-src 'self') blocks inline style attributes
          for (const decl of String(v).split(';')) {
            const i = decl.indexOf(':');
            if (i > 0) e.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
          }
        }
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const k of [].concat(kids || [])) {
      if (k === null || k === undefined || k === false) continue;
      e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    }
    return e;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }
  const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : '');
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  function cardEl(c, extra) {
    if (!c) return el('span', { class: 'c back' + (extra ? ' ' + extra : ''), 'aria-label': 'hidden card' });
    const r = c[0] === 'T' ? '10' : c[0];
    return el('span', { class: 'c' + (c[1] === 'h' || c[1] === 'd' ? ' red' : '') + (extra ? ' ' + extra : ''), 'aria-label': c }, [r + SUIT[c[1]]]);
  }

  // ---------- state ----------
  const app = {
    info: null,
    room: null, // {id, token}
    state: null,
    offset: 0,
    seatToken: null,
    hostToken: null,
    conn: null,
    sending: false,
    tab: 'tablePane',
    bot: { frame: null, ready: false, code: '', pending: null, lastKey: null, failures: 0, nextId: 1 },
  };

  function msg(id, text) { $(id).textContent = text || ''; }

  // ---------- routing ----------
  function parseHash() {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    return { room: h.get('room'), t: h.get('t'), h: h.get('h'), lab: location.hash === '#lab' };
  }

  function show(screen) {
    for (const s of ['home', 'room', 'lab']) $(s).classList.toggle('hidden', s !== screen);
  }

  function route() {
    const p = parseHash();
    if (p.lab) { show('lab'); initLab(); $('roomName').textContent = 'Experiment lab'; return; }
    if (p.room && p.t) {
      if (p.h) {
        LS.setItem('hl_host_' + p.room, p.h);
        // keep the host token out of the address bar (and out of copied links)
        history.replaceState(null, '', '#room=' + encodeURIComponent(p.room) + '&t=' + encodeURIComponent(p.t));
      }
      enterRoom(p.room, p.t);
      return;
    }
    leaveRoom();
    show('home');
    $('roomName').textContent = '';
  }

  // ---------- API ----------
  async function api(path, opts) {
    const o = Object.assign({ headers: {} }, opts || {});
    if (o.json !== undefined) { o.body = JSON.stringify(o.json); o.headers['Content-Type'] = 'application/json'; o.method = o.method || 'POST'; }
    if (o.bearer) o.headers.Authorization = 'Bearer ' + o.bearer;
    const r = await fetch(path, { method: o.method || 'GET', headers: o.headers, body: o.body, cache: 'no-store' });
    let data = null;
    try { data = await r.json(); } catch (_) { data = null; }
    if (!r.ok) throw new Error((data && data.error) || ('HTTP ' + r.status));
    return data;
  }

  // ---------- connection with automatic reconnection ----------
  class Conn {
    constructor(roomId, roomToken) {
      this.roomId = roomId;
      this.roomToken = roomToken;
      this.ws = null;
      this.attempt = 0;
      this.closed = false;
      this.timer = null;
      this.pingTimer = null;
      this.lastPong = 0;
      this.onVis = () => this._wake('visible');
      this.onOnline = () => this._wake('online');
      this.onOffline = () => this._status('off', 'offline');
      document.addEventListener('visibilitychange', this.onVis);
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
      window.addEventListener('pageshow', this.onVis);
      document.addEventListener('resume', this.onVis);
      this.connect();
    }
    _status(cls, text) {
      const c = $('conn');
      c.className = 'conn ' + cls;
      c.textContent = text;
    }
    _wake() {
      if (this.closed || document.visibilityState === 'hidden') return;
      if (!this.ws || this.ws.readyState > 1) {
        clearTimeout(this.timer);
        this.attempt = 0;
        this.connect();
      } else if (this.ws.readyState === 1) {
        // the tab may have been frozen: check the socket and ask for a fresh state
        this.send({ t: 'resync' });
        this.send({ t: 'ping', ts: Date.now() });
      }
    }
    connect() {
      if (this.closed) return;
      this._status('wait', this.attempt ? 'reconnecting…' : 'connecting…');
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      let ws;
      try { ws = new WebSocket(proto + '//' + location.host + '/ws'); } catch (_) { return this._retry(); }
      this.ws = ws;
      ws.onopen = () => {
        this.attempt = 0;
        this.lastPong = Date.now();
        this.send({
          t: 'hello', room: this.roomId, roomToken: this.roomToken,
          seatToken: LS.getItem('hl_seat_' + this.roomId) || undefined,
          hostToken: LS.getItem('hl_host_' + this.roomId) || undefined,
        });
        this._status('on', 'online');
        clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (Date.now() - this.lastPong > 30000) { try { ws.close(); } catch (_) { /* */ } return; }
          this.send({ t: 'ping', ts: Date.now() });
        }, 10000);
      };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch (_) { return; }
        if (m.t === 'pong') { this.lastPong = Date.now(); if (m.serverTime) app.offset = m.serverTime - Date.now(); return; }
        this.lastPong = Date.now();
        onServer(m);
      };
      ws.onclose = (e) => {
        clearInterval(this.pingTimer);
        if (this.ws !== ws) return;
        if (e.code === 4001 || e.code === 4029) this._status('off', 'refused');
        this._retry();
      };
      ws.onerror = () => { /* onclose follows */ };
    }
    _retry() {
      if (this.closed) return;
      this._status(navigator.onLine === false ? 'off' : 'wait', navigator.onLine === false ? 'offline' : 'reconnecting…');
      const delay = Math.min(10000, 500 * 2 ** this.attempt) * (0.7 + Math.random() * 0.6);
      this.attempt = Math.min(this.attempt + 1, 6);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.connect(), delay);
    }
    send(obj) {
      if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; }
      return false;
    }
    close() {
      this.closed = true;
      clearTimeout(this.timer);
      clearInterval(this.pingTimer);
      document.removeEventListener('visibilitychange', this.onVis);
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
      window.removeEventListener('pageshow', this.onVis);
      document.removeEventListener('resume', this.onVis);
      if (this.ws) { try { this.ws.close(); } catch (_) { /* */ } }
      this._status('off', 'offline');
    }
  }

  function enterRoom(id, tok) {
    if (app.conn && app.conn.roomId === id) return;
    leaveRoom();
    app.room = { id, token: tok };
    app.state = null;
    show('room');
    setTab('tablePane');
    $('myName').value = LS.getItem('hl_name') || '';
    $('browserBotCode').value = LS.getItem('hl_bbcode') || $('browserBotCode').value;
    app.conn = new Conn(id, tok);
  }

  function leaveRoom() {
    if (app.conn) app.conn.close();
    app.conn = null;
    app.room = null;
    app.state = null;
  }

  function onServer(m) {
    switch (m.t) {
      case 'state':
        app.offset = m.state.serverTime - Date.now();
        app.state = m.state;
        app.sending = false;
        render();
        break;
      case 'seated':
        LS.setItem('hl_seat_' + app.room.id, m.seatToken);
        break;
      case 'left':
        LS.removeItem('hl_seat_' + app.room.id);
        break;
      case 'error':
        app.sending = false;
        if (m.code === 'bad_room') { $('notice').textContent = m.message; $('notice').classList.remove('hidden'); app.conn && app.conn.close(); }
        toast(m.message);
        renderActions();
        break;
      default:
        break;
    }
  }

  let toastTimer = null;
  function toast(text) {
    const n = $('notice');
    n.textContent = text;
    n.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (app.state && !app.state.notice) n.classList.add('hidden'); else if (app.state) n.textContent = app.state.notice; }, 4000);
  }

  // ---------- rendering ----------
  function setTab(id) {
    app.tab = id;
    for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === id);
    for (const p of ['tablePane', 'hostPane', 'logPane', 'statsPane']) $(p).classList.toggle('hidden', p !== id);
  }

  function myHandSeat(st) {
    if (st.hand && st.you.handSeat !== null && st.you.handSeat !== undefined) return st.you.handSeat;
    return st.you.seat;
  }

  function render() {
    const st = app.state;
    if (!st) return;
    $('roomName').textContent = st.room.name + ' · hand ' + (st.hand ? st.hand.handId : st.handsPlayed);
    $('hostTab').classList.toggle('hidden', !st.you.isHost);
    const n = $('notice');
    if (st.notice) { n.textContent = st.notice; n.classList.remove('hidden'); }
    renderTable(st);
    renderActions();
    renderSeatBar(st);
    if (st.you.isHost) renderHost(st);
    renderLog(st);
    renderStats(st);
    maybeRunBot();
  }

  function seatPos(k, total, wide) {
    // k = 0 is the viewer (bottom centre)
    const a = Math.PI / 2 + (2 * Math.PI * k) / total;
    return { x: 50 + (wide ? 42 : 40) * Math.cos(a), y: 50 + (wide ? 36 : 42) * Math.sin(a) };
  }

  function renderTable(st) {
    const seatsEl = clear($('seats'));
    const hand = st.hand;
    const dup = st.config.mode === 'duplicate';
    const me = myHandSeat(st);
    const total = 9;
    const fr = $('felt').getBoundingClientRect();
    const wide = fr.width > fr.height * 1.2;
    const slots = [];
    for (let i = 0; i < total; i++) {
      const hp = hand ? hand.players.find((p) => p.seat === i) : null;
      const lobby = st.seats[i];
      if (hp) slots.push({ seat: i, hp, name: hand.names[i], kind: hand.kinds[i], lobby: dup ? null : lobby });
      else if (!(hand && dup)) slots.push({ seat: i, lobby });
    }
    for (const s of slots) {
      const k = me !== null && me !== undefined ? (s.seat - me + total) % total : s.seat;
      const pos = seatPos(k, total, wide);
      const top = pos.y < 45;
      if (!s.hp && !s.lobby) {
        const canSit = !st.you.pid && !dup;
        const box = el('div', { class: 'box', text: canSit ? 'Sit here' : 'empty' });
        const d = el('div', { class: 'seat empty', style: `left:${pos.x}%;top:${pos.y}%`, 'data-seat': s.seat }, [box]);
        if (canSit) d.addEventListener('click', () => sit(s.seat));
        seatsEl.appendChild(d);
        continue;
      }
      const isTurn = hand && hand.toActSeat === s.seat;
      const cls = ['seat'];
      if (isTurn) cls.push('turn');
      if (s.hp && s.hp.folded) cls.push('folded');
      if (top) cls.push('topside');
      if (me === s.seat && st.you.pid) cls.push('you');
      const name = s.hp ? s.name : s.lobby.name;
      const kind = s.hp ? s.kind : s.lobby.kind;
      const stack = s.hp ? s.hp.stack : s.lobby.stack;
      const cards = el('div', { class: 'cards' });
      if (s.hp && s.hp.hasCards) {
        const cs = s.hp.cards || [null, null];
        for (const c of cs) cards.appendChild(cardEl(c));
      }
      const tags = [];
      if (kind && kind !== 'human') tags.push(kind === 'builtin' ? 'bot' : kind === 'sandbox' ? 'server bot' : 'browser bot');
      if (s.lobby && !s.lobby.connected) tags.push('disconnected');
      if (s.lobby && s.lobby.sittingOut) tags.push('sitting out');
      if (s.lobby && s.lobby.leaving) tags.push('leaving');
      if (s.hp && s.hp.allIn) tags.push('ALL-IN');
      if (s.hp && s.hp.folded) tags.push('folded');
      const nm = el('div', { class: 'nm' }, [name, hand && hand.buttonSeat === s.seat ? el('span', { class: 'dealer', text: 'D' }) : null]);
      const ring = isTurn && hand.deadline ? el('div', { class: 'ring' }, [el('span', { 'data-deadline': hand.deadline })]) : null;
      const box = el('div', { class: 'box' }, [nm, el('div', { class: 'stk', text: fmt(stack) }), tags.length ? el('div', { class: 'tag', text: tags.join(' · ') }) : null, ring]);
      const kids = [cards, box];
      if (s.hp && s.hp.bet > 0) kids.push(el('div', { class: 'betchip', text: fmt(s.hp.bet) }));
      seatsEl.appendChild(el('div', { class: cls.join(' '), style: `left:${pos.x}%;top:${pos.y}%`, 'data-seat': s.seat }, kids));
    }
    // board and pot
    const board = clear($('board'));
    const b = hand ? hand.board : (st.lastResult ? st.lastResult.board : []);
    for (let i = 0; i < 5; i++) board.appendChild(b[i] ? cardEl(b[i]) : el('span', { class: 'c ph' }));
    $('pot').textContent = hand ? 'Pot ' + fmt(hand.pot) : '';
    $('handLabel').textContent = hand ? (hand.label || hand.street) + ' · blinds ' + fmt(hand.smallBlind) + '/' + fmt(hand.bigBlind) + (hand.ante ? ' ante ' + fmt(hand.ante) : '') : (st.running ? 'next hand…' : 'paused');
    const res = clear($('result'));
    const lr = st.lastResult;
    if (lr && (!hand || hand.complete)) {
      for (const p of lr.pots) {
        const ws = p.winners.map((w) => (lr.names[w.seat] || 'seat ' + (w.seat + 1)) + ' +' + fmt(w.amount)).join(', ');
        res.appendChild(el('div', { text: ws + (p.hand ? ' (' + p.hand + ')' : '') }));
      }
      for (const sd of lr.showdown) {
        res.appendChild(el('div', { class: 'small', text: (lr.names[sd.seat] || '') + ': ' + sd.cards.join(' ') + ' – ' + sd.hand }));
      }
    }
    // my cards
    const mc = clear($('myCards'));
    if (hand && hand.myCards) for (const c of hand.myCards) mc.appendChild(cardEl(c));
    const info = [];
    if (st.you.pid) {
      const mine = hand && hand.players.find((p) => p.seat === hand.mySeat);
      const lobby = st.seats[st.you.seat];
      info.push('You: ' + fmt(mine ? mine.stack : lobby ? lobby.stack : 0) + ' chips');
      if (hand && hand.legal) info.push('your turn');
    } else info.push('Watching');
    $('myInfo').textContent = info.join(' · ');
  }

  function renderActions() {
    const st = app.state;
    const panel = $('actions');
    const L = st && st.hand && st.hand.legal;
    const auto = app.bot.ready && $('autopilot').checked && st && st.you.kind === 'browser-bot';
    if (!L || auto) { panel.classList.add('hidden'); $('raisePanel').classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const dis = app.sending;
    $('foldBtn').disabled = dis;
    const cb = $('checkBtn');
    cb.disabled = dis;
    cb.textContent = L.check ? 'Check' : 'Call ' + fmt(L.call) + (L.call >= L.stack ? ' (all-in)' : '');
    const rb = $('raiseBtn');
    rb.disabled = dis || !L.raise;
    rb.textContent = L.raise ? (L.raiseKind === 'bet' ? 'Bet' : 'Raise') : 'Raise';
    if (L.raise) {
      const r = $('raiseRange');
      const amt = $('raiseAmount');
      r.min = L.raise.min; r.max = L.raise.max;
      r.step = 1;
      amt.min = L.raise.min; amt.max = L.raise.max;
      const cur = Number(amt.value);
      if (!(cur >= L.raise.min && cur <= L.raise.max) || amt.dataset.hand !== st.hand.handId + ':' + st.hand.actions.length) {
        amt.value = L.raise.min;
        r.value = L.raise.min;
        amt.dataset.hand = st.hand.handId + ':' + st.hand.actions.length;
      }
      $('confirmRaise').textContent = (Number(amt.value) >= L.raise.max ? 'All-in ' : (L.raiseKind === 'bet' ? 'Bet ' : 'Raise to ')) + fmt(Number(amt.value));
    } else {
      $('raisePanel').classList.add('hidden');
    }
  }

  function tick() {
    const st = app.state;
    const now = Date.now() + app.offset;
    if (st && st.hand && st.hand.deadline) {
      const tot = st.hand.kinds && st.hand.kinds[st.hand.toActSeat] && st.hand.kinds[st.hand.toActSeat] !== 'human' && st.hand.kinds[st.hand.toActSeat] !== 'browser-bot'
        ? st.config.botTimeoutMs : st.config.humanTimeoutMs;
      const frac = Math.max(0, Math.min(1, (st.hand.deadline - now) / tot));
      const bar = $('timer').firstElementChild;
      bar.style.width = (frac * 100).toFixed(1) + '%';
      for (const r of document.querySelectorAll('.ring > span')) r.style.width = (frac * 100).toFixed(1) + '%';
    }
  }
  setInterval(tick, 250);

  function sendAction(action) {
    const st = app.state;
    if (!st || !st.hand || !st.hand.legal || app.sending) return;
    if (!app.conn || !app.conn.send({ t: 'action', handId: st.hand.handId, action })) { toast('Not connected: reconnecting…'); return; }
    app.sending = true;
    $('raisePanel').classList.add('hidden');
    renderActions();
  }

  function presetTo(frac) {
    const st = app.state;
    const L = st.hand.legal;
    if (frac === 'all') return L.raise.max;
    const potAfterCall = st.hand.pot + (L.call || 0);
    const to = L.currentBet + Math.round(potAfterCall * Number(frac));
    return Math.max(L.raise.min, Math.min(L.raise.max, to));
  }

  function setRaise(v) {
    const L = app.state.hand.legal;
    const x = Math.max(L.raise.min, Math.min(L.raise.max, Math.round(Number(v) || 0)));
    $('raiseAmount').value = x;
    $('raiseRange').value = x;
    renderActions();
  }

  function renderSeatBar(st) {
    const seated = !!st.you.pid;
    $('sitControls').classList.toggle('hidden', seated);
    $('seatedControls').classList.toggle('hidden', !seated);
    if (seated) {
      const lobby = st.seats[st.you.seat];
      $('sitOutBox').checked = !!(lobby && lobby.sittingOut);
      $('autoWrap').classList.toggle('hidden', st.you.kind !== 'browser-bot');
      if (st.you.kind === 'browser-bot' && !app.bot.frame) loadBrowserBot($('browserBotCode').value);
    }
  }

  function sit(seat) {
    const name = $('myName').value.trim() || 'Player';
    LS.setItem('hl_name', name);
    const browserBot = $('useBrowserBot').checked;
    if (browserBot) {
      LS.setItem('hl_bbcode', $('browserBotCode').value);
      loadBrowserBot($('browserBotCode').value);
      $('autopilot').checked = true;
    }
    if (!app.conn || !app.conn.send({ t: 'sit', seat, name, browserBot })) toast('Not connected');
  }

  // ---------- browser bot (sandboxed iframe + worker) ----------
  function loadBrowserBot(code) {
    const b = app.bot;
    b.code = code;
    b.ready = false;
    if (!b.frame) {
      b.frame = $('botFrame');
      window.addEventListener('message', (e) => {
        if (e.source !== b.frame.contentWindow) return;
        const m = e.data || {};
        if (m.t === 'frameReady') b.frame.contentWindow.postMessage({ t: 'load', code: b.code }, '*');
        else if (m.t === 'ready') { b.ready = true; $('botStatus').textContent = 'browser bot loaded'; maybeRunBot(); }
        else if (m.t === 'loadError') { b.ready = false; $('botStatus').textContent = 'bot error: ' + m.message; }
        else if (m.t === 'result') onBotResult(m);
      });
      b.frame.src = 'bot-frame.html';
    } else if (b.frame.contentWindow) {
      b.frame.contentWindow.postMessage({ t: 'load', code }, '*');
    }
  }

  function maybeRunBot() {
    const st = app.state;
    const b = app.bot;
    if (!st || st.you.kind !== 'browser-bot' || !b.ready || !$('autopilot').checked) return;
    const L = st.hand && st.hand.legal;
    if (!L) return;
    const key = st.hand.handId + ':' + st.hand.actions.length;
    if (b.lastKey === key) return;
    b.lastKey = key;
    const id = b.nextId++;
    const left = st.hand.deadline ? st.hand.deadline - (Date.now() + app.offset) : st.config.humanTimeoutMs;
    b.pending = { id, key };
    const view = JSON.parse(JSON.stringify(st.hand));
    delete view.deadline;
    b.frame.contentWindow.postMessage({ t: 'decide', id, view, timeoutMs: Math.max(200, Math.min(left - 700, 10000)) }, '*');
  }

  function onBotResult(m) {
    const b = app.bot;
    if (!b.pending || b.pending.id !== m.id) return;
    const st = app.state;
    const key = b.pending.key;
    b.pending = null;
    if (!st || !st.hand || !st.hand.legal || st.hand.handId + ':' + st.hand.actions.length !== key) return;
    let action = m.action;
    if (m.error || !action || typeof action !== 'object') {
      b.failures++;
      $('botStatus').textContent = 'bot failures: ' + b.failures + ' (last: ' + (m.error || 'no action') + ')';
      action = { type: st.hand.legal.check ? 'check' : 'fold' };
    }
    const a = { type: String(action.type || '') };
    if (action.amount !== undefined) a.amount = Number(action.amount);
    sendAction(a);
  }

  // ---------- host panel ----------
  function renderHost(st) {
    $('sbLevel').textContent = app.info ? app.info.sandbox.level + (app.info.sandbox.strong ? '' : ' (weak: uploads disabled)') : '?';
    $('inviteLink').value = location.origin + location.pathname + '#room=' + encodeURIComponent(st.room.id) + '&t=' + encodeURIComponent(app.room.token);
    $('startBtn').disabled = st.running;
    $('pauseBtn').disabled = !st.running;
    const hs = clear($('hostSeats'));
    const opts = st.builtinBots.map((b) => ['builtin:' + b, 'Built-in: ' + b]).concat((st.uploads || []).map((u) => ['upload:' + u.id, 'Uploaded: ' + u.name]));
    st.seats.forEach((s, i) => {
      if (s) {
        const extra = s.botInfo ? ' · sandbox ' + s.botInfo.sandbox + (s.botInfo.restarts ? ' · restarts ' + s.botInfo.restarts : '') + (s.botInfo.disabled ? ' · ' + s.botInfo.disabled : '') + (s.botInfo.initError ? ' · ' + s.botInfo.initError : '') : '';
        hs.appendChild(el('div', { class: 'hseat' }, [
          el('span', { text: 'Seat ' + (i + 1) + ': ' + s.name + ' (' + s.kind + ')' + extra }),
          el('button', { type: 'button', text: s.sittingOut ? 'Sit in' : 'Sit out', onclick: () => hostOp({ op: 'sitout', seat: i, value: !s.sittingOut }) }),
          el('button', { type: 'button', text: 'Remove', onclick: () => hostOp({ op: 'removeSeat', seat: i }) }),
        ]));
      } else {
        const sel = el('select', { 'aria-label': 'bot for seat ' + (i + 1) }, opts.map((o) => el('option', { value: o[0], text: o[1] })));
        const nm = el('input', { placeholder: 'name', maxlength: 24, style: 'flex:1 1 90px' });
        hs.appendChild(el('div', { class: 'hseat' }, [
          el('span', { text: 'Seat ' + (i + 1) + ': empty' }), sel, nm,
          el('button', { type: 'button', text: 'Add bot', onclick: () => hostOp({ op: 'addBot', seat: i, bot: sel.value, name: nm.value }) }),
        ]));
      }
    });
    const f = $('cfgForm');
    if (!f.contains(document.activeElement)) {
      for (const k of ['mode', 'stackMode', 'startingStack', 'smallBlind', 'bigBlind', 'ante', 'humanTimeoutMs', 'botTimeoutMs', 'interHandMs']) {
        if (f.elements[k] && st.config[k] !== undefined) f.elements[k].value = st.config[k];
      }
    }
    const ul = clear($('uploads'));
    for (const u of st.uploads || []) ul.appendChild(el('li', { text: u.name + ' (' + fmt(u.size) + ' characters)' }));
  }

  function hostOp(o) {
    if (!app.conn || !app.conn.send(Object.assign({ t: 'host' }, o))) toast('Not connected');
  }

  // ---------- log / stats ----------
  function describeAction(e, names) {
    const who = names[e.seat] || (e.seat !== undefined ? 'seat ' + (e.seat + 1) : '');
    const auto = e.auto ? ' [auto: ' + e.auto + ']' : '';
    switch (e.type) {
      case 'ante': return who + ' posts ante ' + fmt(e.amount);
      case 'sb': return who + ' posts small blind ' + fmt(e.amount);
      case 'bb': return who + ' posts big blind ' + fmt(e.amount);
      case 'deal': return '— ' + e.street + ': ' + e.cards.join(' ');
      case 'fold': return who + ' folds' + auto;
      case 'check': return who + ' checks' + auto;
      case 'call': return who + ' calls ' + fmt(e.amount) + (e.allIn ? ' (all-in)' : '');
      case 'bet': return who + ' bets ' + fmt(e.to) + (e.allIn ? ' (all-in)' : '');
      case 'raise': return who + ' raises to ' + fmt(e.to) + (e.allIn ? ' (all-in)' : '');
      case 'uncalled': return fmt(e.amount) + ' returned to ' + who;
      default: return who + ' ' + e.type;
    }
  }

  function renderLog(st) {
    const hl = clear($('handLog'));
    if (st.hand) for (const e of st.hand.actions) hl.appendChild(el('li', { text: describeAction(e, st.hand.names) }));
    const rc = clear($('recent'));
    for (const r of st.recent) {
      rc.appendChild(el('li', { text: '#' + r.handNo + ' ' + (r.board.join(' ') || '(no board)') + ' → ' + r.winners.map((w) => w.name + ' +' + fmt(w.amount)).join(', ') + (r.failures ? ' · bot failures: ' + r.failures : '') }));
    }
    const sd = clear($('seeds'));
    if (st.hand) sd.appendChild(el('li', { text: 'Hand ' + st.hand.handId + ' commitment ' + st.hand.commitment }));
    for (const r of st.revealed.slice().reverse()) sd.appendChild(el('li', { text: '#' + r.handNo + ' seed ' + r.handSeed + ' (sha256 ' + r.commitment.slice(0, 16) + '…)' }));
  }

  function statsTable(table, players) {
    clear(table);
    table.appendChild(el('tr', null, ['Player', 'Hands', 'Net chips', 'bb/100', '95% interval', 'Verdict', 'VPIP %', 'PFR %', 'Timeouts', 'Errors', 'Invalid', 'Avg ms'].map((h) => el('th', { text: h }))));
    for (const p of players) {
      table.appendChild(el('tr', null, [
        el('td', { text: p.name }), el('td', { text: fmt(p.hands) }),
        el('td', { class: p.netChips > 0 ? 'pos' : p.netChips < 0 ? 'neg' : '', text: fmt(p.netChips) }),
        el('td', { text: String(p.bbPer100) }),
        el('td', { text: p.ci95 ? p.ci95[0] + ' to ' + p.ci95[1] : '–' }),
        el('td', { text: p.verdict }),
        el('td', { text: String(p.vpip) }), el('td', { text: String(p.pfr) }),
        el('td', { text: String(p.timeouts) }), el('td', { text: String(p.errors + p.crashes) }), el('td', { text: String(p.invalidActions) }),
        el('td', { text: String(p.avgDecisionMs) }),
      ]));
    }
  }

  function renderStats(st) {
    statsTable($('statsTable'), st.stats.players);
  }

  // ---------- lab ----------
  let labInit = false;
  let labExp = null;
  function initLab() {
    if (labInit) return;
    labInit = true;
    const defaults = ['tag', 'calling-station', 'random', 'maniac'];
    for (const d of defaults) addPart(d);
  }
  function addPart(def) {
    const box = $('labParts');
    if (box.children.length >= 9) return;
    const names = (app.info && app.info.builtinBots) || ['tag', 'calling-station', 'random', 'maniac'];
    const sel = el('select', { 'aria-label': 'bot' }, names.map((n) => el('option', { value: 'builtin:' + n, text: 'Built-in: ' + n })).concat([el('option', { value: 'code', text: 'My code (server sandbox)' })]));
    sel.value = 'builtin:' + (def || 'tag');
    const name = el('input', { value: def || 'bot', maxlength: 24, 'aria-label': 'name' });
    const code = el('textarea', { rows: 5, class: 'hidden', spellcheck: 'false' });
    code.value = 'function decide(view) {\n  return view.legal.check ? { type: "check" } : { type: "call" };\n}';
    sel.addEventListener('change', () => code.classList.toggle('hidden', sel.value !== 'code'));
    const rm = el('button', { type: 'button', text: '✕', 'aria-label': 'remove', onclick: () => row.remove() });
    const row = el('div', { class: 'part' }, [name, sel, rm, code]);
    box.appendChild(row);
  }

  async function runLab() {
    msg('labMsg', '');
    const ac = $('accessCode').value || SS.getItem('hl_access') || '';
    if (!ac) { msg('labMsg', 'Enter the server access code on the home screen first.'); return; }
    const f = $('labForm').elements;
    const parts = [...$('labParts').children].map((row) => {
      const [name, sel, , code] = row.children;
      return sel.value === 'code' ? { name: name.value, code: code.value } : { name: name.value, bot: sel.value };
    });
    const num = (k) => Number(f[k].value);
    const body = {
      accessCode: ac,
      participants: parts,
      hands: num('hands'),
      seed: f.seed.value.trim() || undefined,
      config: { mode: f.mode.value, stackMode: 'reset', startingStack: num('startingStack'), smallBlind: num('smallBlind'), bigBlind: num('bigBlind'), ante: num('ante'), botTimeoutMs: num('botTimeoutMs') },
    };
    try {
      const r = await api('/api/experiments', { json: body });
      labExp = r.id;
      $('labProgress').classList.remove('hidden');
      $('cancelLab').classList.remove('hidden');
      $('runLab').disabled = true;
      pollLab(ac);
    } catch (e) { msg('labMsg', e.message); }
  }

  async function pollLab(ac) {
    if (!labExp) return;
    try {
      const r = await api('/api/experiments/' + labExp, { bearer: ac });
      const p = $('labProgress');
      p.max = r.progress.total || 1;
      p.value = r.progress.done || 0;
      msg('labMsg', r.status === 'running' ? 'Running: ' + fmt(r.progress.done) + ' / ' + fmt(r.progress.total) + ' hands' : '');
      if (r.status === 'running') { setTimeout(() => pollLab(ac), 700); return; }
      $('runLab').disabled = false;
      $('cancelLab').classList.add('hidden');
      p.classList.add('hidden');
      if (r.status === 'failed') { msg('labMsg', 'Failed: ' + r.error); return; }
      showLabResult(r.result);
    } catch (e) {
      msg('labMsg', 'Lost contact (' + e.message + '), retrying…');
      setTimeout(() => pollLab(ac), 2000);
    }
  }

  function showLabResult(res) {
    $('labResult').classList.remove('hidden');
    $('labMeta').textContent = 'seed ' + res.seed + ' · config ' + res.configHash + ' · ' + fmt(res.handsPlayed) + ' hands in ' + res.seconds.toFixed(1) + ' s'
      + (res.stoppedEarly ? ' · stopped early: ' + res.stoppedEarly : '') + ' · chip conservation ' + (res.summary.chipConservation.ok ? 'OK' : 'FAILED');
    statsTable($('labTable'), res.summary.players);
    const notes = clear($('labNotes'));
    for (const n of res.notes) notes.appendChild(el('li', { text: n }));
    $('labDownload').onclick = () => download('experiment-' + res.seed.slice(0, 8) + '.json', res);
  }

  function download(name, obj) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    const a = el('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------- wiring ----------
  function wire() {
    $('homeBtn').addEventListener('click', () => { location.hash = ''; });
    for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setTab(b.dataset.tab));
    $('accessCode').value = SS.getItem('hl_access') || '';
    $('accessCode').addEventListener('change', () => SS.setItem('hl_access', $('accessCode').value));
    $('createRoom').addEventListener('click', async () => {
      msg('homeMsg', '');
      const ac = $('accessCode').value;
      SS.setItem('hl_access', ac);
      try {
        const r = await api('/api/rooms', { json: { accessCode: ac, name: $('newName').value, config: { startingStack: Number($('newStack').value), smallBlind: Number($('newSb').value), bigBlind: Number($('newBb').value) } } });
        LS.setItem('hl_host_' + r.roomId, r.hostToken);
        location.hash = 'room=' + encodeURIComponent(r.roomId) + '&t=' + encodeURIComponent(r.roomToken);
      } catch (e) { msg('homeMsg', e.message); }
    });
    $('joinBtn').addEventListener('click', () => {
      const v = $('joinLink').value.trim();
      const i = v.indexOf('#');
      if (i < 0) { msg('homeMsg', 'That link has no room in it.'); return; }
      location.hash = v.slice(i + 1);
    });
    $('openLab').addEventListener('click', () => { SS.setItem('hl_access', $('accessCode').value); location.hash = 'lab'; });
    $('addPart').addEventListener('click', () => addPart('tag'));
    $('runLab').addEventListener('click', runLab);
    $('cancelLab').addEventListener('click', async () => {
      const ac = $('accessCode').value || SS.getItem('hl_access');
      try { await api('/api/experiments/' + labExp + '/cancel', { method: 'POST', bearer: ac }); } catch (e) { msg('labMsg', e.message); }
    });
    $('foldBtn').addEventListener('click', () => sendAction({ type: 'fold' }));
    $('checkBtn').addEventListener('click', () => {
      const L = app.state.hand.legal;
      sendAction({ type: L.check ? 'check' : 'call' });
    });
    $('raiseBtn').addEventListener('click', () => { $('raisePanel').classList.toggle('hidden'); renderActions(); });
    for (const b of document.querySelectorAll('.presets button')) b.addEventListener('click', () => setRaise(presetTo(b.dataset.frac)));
    $('raiseRange').addEventListener('input', (e) => setRaise(e.target.value));
    $('raiseAmount').addEventListener('change', (e) => setRaise(e.target.value));
    const step = () => (app.state && app.state.hand ? app.state.hand.bigBlind : 1);
    $('minus').addEventListener('click', () => setRaise(Number($('raiseAmount').value) - step()));
    $('plus').addEventListener('click', () => setRaise(Number($('raiseAmount').value) + step()));
    $('confirmRaise').addEventListener('click', () => {
      const L = app.state.hand.legal;
      const v = Number($('raiseAmount').value);
      sendAction(v >= L.raise.max ? { type: 'allin' } : { type: L.raiseKind, amount: v });
    });
    $('leaveBtn').addEventListener('click', () => { app.conn && app.conn.send({ t: 'leave' }); });
    $('sitOutBox').addEventListener('change', (e) => { app.conn && app.conn.send({ t: 'sitout', value: e.target.checked }); });
    $('autopilot').addEventListener('change', () => { app.bot.lastKey = null; renderActions(); maybeRunBot(); });
    $('startBtn').addEventListener('click', () => hostOp({ op: 'start' }));
    $('pauseBtn').addEventListener('click', () => hostOp({ op: 'pause' }));
    $('resetBtn').addEventListener('click', () => { if (confirm('Reset the session statistics and stacks?')) hostOp({ op: 'reset' }); });
    $('copyInvite').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('inviteLink').value); toast('Link copied'); } catch (_) { $('inviteLink').select(); toast('Select and copy the link'); }
    });
    $('cfgForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target.elements;
      const c = { mode: f.mode.value, stackMode: f.stackMode.value };
      for (const k of ['startingStack', 'smallBlind', 'bigBlind', 'ante', 'humanTimeoutMs', 'botTimeoutMs', 'interHandMs']) c[k] = Number(f[k].value);
      hostOp({ op: 'config', config: c });
      document.activeElement.blur();
    });
    $('uploadBtn').addEventListener('click', async () => {
      try {
        const r = await api('/api/rooms/' + app.room.id + '/bots', { json: { name: $('upName').value, code: $('upCode').value }, bearer: LS.getItem('hl_host_' + app.room.id) });
        toast('Bot uploaded (' + r.botId + ')');
      } catch (e) { toast('Upload refused: ' + e.message); }
    });
    $('downloadHistory').addEventListener('click', async () => {
      try {
        const h = await api('/api/rooms/' + app.room.id + '/history', { bearer: LS.getItem('hl_host_' + app.room.id) });
        download('hand-history-' + app.room.id + '.json', h);
      } catch (e) { toast(e.message); }
    });
    window.addEventListener('hashchange', route);
    // Layout follows CSS on rotation; re-render so seat positions and sizes are recomputed.
    let rt = null;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => app.state && render(), 120); });
    if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', () => app.state && render());
  }

  wire();
  api('/api/info').then((i) => {
    app.info = i;
    $('sandboxInfo').textContent = 'Server bot sandbox: ' + i.sandbox.level + ' – ' + i.sandbox.description;
  }).catch(() => {});
  route();
  window.__holdem = app; // for tests and debugging
})();
