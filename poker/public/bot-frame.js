'use strict';
// Runs the player's own browser bot.
// This page is loaded in <iframe sandbox="allow-scripts"> and served with a CSP that adds
// `sandbox allow-scripts` and `connect-src 'none'`, so it has an opaque origin: no access to
// the table page, its storage (seat token), cookies or the network. The bot code itself runs
// in a dedicated Worker created here, which is terminated when a decision takes too long.
(function () {
  var worker = null;
  var code = '';
  var pending = {};
  var parentWin = window.parent;

  function post(msg) { parentWin.postMessage(msg, '*'); }

  var PRE = [
    '"use strict";',
    'self.fetch = undefined; self.XMLHttpRequest = undefined; self.WebSocket = undefined;',
    'self.EventSource = undefined; self.importScripts = undefined; self.indexedDB = undefined;',
    'var module = { exports: {} }; var exports = module.exports;',
  ].join('\n');
  var POST = [
    '\n;(function () {',
    '  var fn = (module.exports && typeof module.exports.decide === "function") ? module.exports.decide',
    '         : (typeof decide === "function" ? decide : null);',
    '  self.onmessage = function (e) {',
    '    var d = e.data;',
    '    if (!fn) { self.postMessage({ id: d.id, error: "bot does not define decide(view)" }); return; }',
    '    try {',
    '      Promise.resolve(fn(d.view)).then(function (a) { self.postMessage({ id: d.id, action: a }); },',
    '        function (err) { self.postMessage({ id: d.id, error: String(err && err.message || err) }); });',
    '    } catch (err) { self.postMessage({ id: d.id, error: String(err && err.message || err) }); }',
    '  };',
    '  self.postMessage({ ready: true, ok: !!fn });',
    '})();',
  ].join('\n');

  function start(cb) {
    if (worker) worker.terminate();
    var url = URL.createObjectURL(new Blob([PRE + '\n' + code + POST], { type: 'text/javascript' }));
    try {
      worker = new Worker(url);
    } catch (e) {
      post({ t: 'loadError', message: 'cannot start worker: ' + e.message });
      return;
    }
    URL.revokeObjectURL(url);
    var w = worker;
    w.onerror = function (e) {
      e.preventDefault();
      post({ t: 'loadError', message: String(e.message || 'error in bot code') });
    };
    w.onmessage = function (e) {
      var d = e.data || {};
      if (d.ready) { if (cb) cb(d.ok); return; }
      var p = pending[d.id];
      if (!p) return;
      clearTimeout(p.timer);
      delete pending[d.id];
      var action = null;
      try { action = JSON.parse(JSON.stringify(d.action === undefined ? null : d.action)); } catch (_) { action = null; }
      post({ t: 'result', id: d.id, action: action, error: d.error ? String(d.error).slice(0, 300) : undefined });
    };
  }

  window.addEventListener('message', function (e) {
    if (e.source !== parentWin) return;
    var m = e.data || {};
    if (m.t === 'load') {
      code = String(m.code || '').slice(0, 200000);
      start(function (ok) { post(ok ? { t: 'ready' } : { t: 'loadError', message: 'bot does not define decide(view)' }); });
    } else if (m.t === 'decide') {
      if (!worker) { post({ t: 'result', id: m.id, error: 'bot not loaded' }); return; }
      var id = m.id;
      pending[id] = {
        timer: setTimeout(function () {
          delete pending[id];
          post({ t: 'result', id: id, error: 'timeout: no answer in ' + m.timeoutMs + ' ms (worker restarted)' });
          start(null); // kill a stuck bot, keep the code
        }, Math.max(50, Math.min(m.timeoutMs | 0, 60000))),
      };
      worker.postMessage({ id: id, view: m.view });
    }
  });
  post({ t: 'frameReady' });
})();
