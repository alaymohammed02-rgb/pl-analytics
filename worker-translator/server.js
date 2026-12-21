// Local server: serves public/ and the same /api handlers Vercel runs.
// Usage: node server.js   (PORT=3000 by default; reads .env with `npm run dev`)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import * as health from './api/health.js';
import * as check from './api/check.js';
import * as transcribe from './api/transcribe.js';
import * as translate from './api/translate.js';

const ROOT = fileURLToPath(new URL('./public/', import.meta.url));
const ROUTES = { '/api/health': health, '/api/check': check, '/api/transcribe': transcribe, '/api/translate': translate };
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

async function serveApi(req, res, mod) {
  const method = req.method || 'GET';
  const fn = mod[method];
  const url = `http://${req.headers.host || 'localhost'}${req.url}`;
  let response;
  if (!fn) {
    response = new Response(JSON.stringify({ error: { code: 'method_not_allowed', message: 'طريقة الطلب غير مسموحة.' } }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  } else {
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(url, {
      method,
      headers: req.headers,
      body: hasBody ? Readable.toWeb(req) : undefined,
      duplex: hasBody ? 'half' : undefined,
    });
    response = await fn(request);
  }
  const headers = Object.fromEntries(response.headers.entries());
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(req, res) {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) { res.writeHead(403).end(); return; }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    const type = TYPES[extname(file)] || 'application/octet-stream';
    const cache = /\/(sw\.js|index\.html)$/.test(file) ? 'no-cache' : 'public, max-age=300';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache, ...SECURITY_HEADERS });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }).end('Not found');
  }
}

export function createServer() {
  return http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    const mod = ROUTES[path];
    (mod ? serveApi(req, res, mod) : serveStatic(req, res)).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`Worker Translator on http://localhost:${port}`);
    if (!process.env.OPENAI_API_KEY) console.log('Note: OPENAI_API_KEY is not set; the app will show "not configured".');
  });
}
