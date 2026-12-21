// TEST DOUBLE ONLY. A local stand-in for the OpenAI endpoints the app calls,
// so the pipeline can be tested without a key or network access. It answers
// with scripted transcripts and a fixed dictionary of translations, and
// records every request so tests can check what the server sent.
// The production code never imports this file.
import http from 'node:http';

export function createMockOpenAI() {
  const state = {
    requests: [],
    transcripts: [], // queue of transcription answers (objects returned as JSON)
    defaultTranscript: null,
    translations: {}, // text -> {translation_ar, language, intelligible?, uncertain?, note_ar?, echo?}
    fail: null, // {path, status, body, times}
    delayMs: 0,
    rejectReasoning: false,
  };

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  }

  function parseMultipart(buf, contentType) {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
    if (!m) return null;
    const boundary = '--' + (m[1] || m[2]);
    const fields = {};
    const text = buf.toString('latin1');
    for (const part of text.split(boundary)) {
      const idx = part.indexOf('\r\n\r\n');
      if (idx < 0) continue;
      const head = part.slice(0, idx);
      const name = /name="([^"]+)"/.exec(head);
      if (!name) continue;
      let value = part.slice(idx + 4);
      value = value.replace(/\r\n$/, '');
      const isFile = /filename="/.test(head);
      const v = isFile ? { file: true, size: Buffer.byteLength(value, 'latin1'), type: (/Content-Type: ([^\r\n]+)/i.exec(head) || [])[1] } : Buffer.from(value, 'latin1').toString('utf8');
      if (fields[name[1]] === undefined) fields[name[1]] = v;
      else fields[name[1]] = [].concat(fields[name[1]], v);
    }
    return fields;
  }

  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    const path = req.url.replace(/^\/v1/, '');
    const rec = { method: req.method, path, auth: req.headers.authorization || '', at: Date.now() };
    if ((req.headers['content-type'] || '').startsWith('multipart/')) rec.form = parseMultipart(body, req.headers['content-type']);
    else if (body.length) { try { rec.json = JSON.parse(body.toString('utf8')); } catch { rec.raw = body.toString('utf8'); } }
    state.requests.push(rec);
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));

    const send = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (state.fail && (!state.fail.path || path.startsWith(state.fail.path)) && state.fail.times !== 0) {
      if (state.fail.times > 0) state.fail.times--;
      return send(state.fail.status, state.fail.body || { error: { message: 'failure', code: 'x' } });
    }
    if (rec.auth !== 'Bearer test-key') return send(401, { error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } });

    if (path === '/models') return send(200, { data: (state.models || []).map((id) => ({ id })) });
    if (path.startsWith('/models/')) return send(200, { id: decodeURIComponent(path.slice(8)), object: 'model' });

    if (path === '/audio/transcriptions') {
      const next = state.transcripts.length ? state.transcripts.shift() : state.defaultTranscript;
      if (!next) return send(200, { text: '', languages: [] });
      if (next.__error) return send(next.__error.status, next.__error.body);
      return send(200, next);
    }

    if (path === '/chat/completions') {
      const j = rec.json;
      if (state.rejectReasoning && j.reasoning_effort) {
        return send(400, { error: { message: "Unsupported value: 'reasoning_effort'", type: 'invalid_request_error', param: 'reasoning_effort', code: 'unsupported_value' } });
      }
      const payload = JSON.parse(j.messages[1].content);
      const items = payload.items.map((it) => {
        const t = state.translations[it.text];
        const echo = (payload.recently_read_aloud || []).some((r) => r === it.text);
        if (!t) return { id: it.id, language: it.detected || 'und', intelligible: true, echo, uncertain: true, note_ar: 'غير موجود في قاموس الاختبار', translation_ar: '[' + it.text + ']' };
        return {
          id: it.id, language: t.language || it.detected || 'und', intelligible: t.intelligible !== false, echo: !!t.echo || echo,
          uncertain: !!t.uncertain, note_ar: t.note_ar || '', translation_ar: t.intelligible === false ? '' : t.translation_ar,
        };
      });
      return send(200, {
        id: 'chatcmpl-test', object: 'chat.completion', model: j.model,
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ items }), refusal: null }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
      });
    }
    send(404, { error: { message: 'not found', code: 'not_found' } });
  });

  return {
    state,
    async listen() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${server.address().port}/v1`;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
