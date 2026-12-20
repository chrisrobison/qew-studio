// Qew Studio server (Node): serves the project (so Studio and the examples load over http) and a small local API that
// the Studio buttons use for things a browser cannot do: thumbnails and offline video renders (headless Chrome + ffmpeg).
//
//   GET  /api/capabilities            -> { thumb, render, chrome, ffmpeg, library }
//   POST /api/thumb   {source, base, at, format?, seed?}                  -> image/png | image/jpeg
//   POST /api/render  {source, base, format?, fps?, crf?, audio?, seed?}  -> application/x-ndjson progress stream:
//        {type:'progress', frame, frames} ... {type:'done', url, name, size, ...} | {type:'error', message}
//   GET  /api/library?base=/examples/ -> { files: [{ path, kind, size }] }  media under that folder, paths relative to it (Library panel)
//   GET  /api/files/NAME              -> a finished render (Range supported)
// `base` is the URL folder the script's media paths are relative to (e.g. /examples/); it must stay inside the served root.
// Bound to 127.0.0.1 by default. Every request is checked against the Host header (DNS-rebinding defence) and, when the
// browser sends one, Origin / Sec-Fetch-Site, and the POST endpoints accept only application/json, so a web page you
// happen to visit cannot start renders or read files through the server. Media paths must stay inside the root.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { serve, chromePath, sendFile } from '../render/chrome.js';
import { renderStill, renderVideo, hasFfmpeg } from '../render/render.js';
import { scanMedia } from './library-scan.js';

const MAX_BODY = 4 * 1024 * 1024;
const KEEP_RENDERS = 3;   // finished renders kept for download; older ones are deleted so the temp folder cannot grow without bound
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost', '0.0.0.0', '::']);
const FORMATS = { mp4: 'video/mp4', webm: 'video/webm' };
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('invalid JSON'), { status: 400 }); }
}

/**
 * @param {object} [o]
 * @param {string[]} [o.allowedHosts] extra Host header values to accept (e.g. a LAN name when you bind 0.0.0.0 on purpose).
 *   With the default loopback binding only localhost, 127.0.0.1 and [::1] on this port are accepted.
 */
export async function startStudio({ root = process.cwd(), port = 0, host = '127.0.0.1', allowedHosts = [] } = {}) {
  const base = resolve(root);
  const outDir = await mkdtemp(join(tmpdir(), 'qew-studio-'));
  const files = new Map(); // name -> { path, type }
  let rendering = false, boundPort = port;
  const loopback = LOOPBACK.has(host) || host === 'localhost';

  /** Host header must name this server. Skipped only when the operator bound a non-loopback address on purpose. */
  const hostOk = req => {
    const h = String(req.headers.host ?? '').toLowerCase();
    if (!h) return false;
    if (allowedHosts.some(a => a.toLowerCase() === h)) return true;
    if (!loopback) return true;
    return [`localhost:${boundPort}`, `127.0.0.1:${boundPort}`, `[::1]:${boundPort}`].includes(h);
  };
  /** A browser tells us where a request came from: refuse anything that is not this server's own origin. */
  const originOk = req => {
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return false;
    const o = req.headers.origin;
    if (!o || o === 'null') return !o;                 // no Origin (curl, same-origin GET) is fine; the literal "null" is not
    try { return new URL(o).host.toLowerCase() === String(req.headers.host ?? '').toLowerCase(); } catch { return false; }
  };
  const forbid = (res, why) => (json(res, 403, { error: why }), true);

  /** URL folder -> directory on disk, refusing anything outside the root. */
  const baseDir = b => {
    let p;
    try { p = decodeURIComponent(new URL(String(b ?? '/'), 'http://x').pathname); } catch { throw Object.assign(new Error('bad base'), { status: 400 }); }
    const dir = resolve(join(base, p));
    if (dir !== base && !dir.startsWith(base + sep)) throw Object.assign(new Error('base is outside the served folder'), { status: 400 });
    return dir;
  };
  const num = (v, name, lo, hi) => {
    if (v == null) return undefined;
    if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw Object.assign(new Error(`${name} must be a number between ${lo} and ${hi}`), { status: 400 });
    return v;
  };
  const needSource = b => { if (typeof b.source !== 'string' || !b.source.trim()) throw Object.assign(new Error('source is required'), { status: 400 }); return b.source; };

  async function handler(req, res) {
    if (!hostOk(req)) return forbid(res, 'unexpected Host header');          // every request, including static files
    let url; try { url = new URL(req.url, 'http://x'); } catch { return json(res, 400, { error: 'bad URL' }), true; }
    if (!url.pathname.startsWith('/api/')) return false;
    if (!originOk(req)) return forbid(res, 'cross-origin requests are not allowed');
    if (req.method === 'POST' && !/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'Content-Type must be application/json' }), true;
    try {
      if (req.method === 'GET' && url.pathname === '/api/capabilities') {
        const chrome = !!chromePath(), ffmpeg = hasFfmpeg();
        return json(res, 200, { thumb: chrome, render: chrome && ffmpeg, chrome, ffmpeg, library: true, busy: rendering }), true;
      }
      if (req.method === 'GET' && url.pathname === '/api/library') {
        return json(res, 200, { files: await scanMedia(baseDir(url.searchParams.get('base'))) }), true;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/files/')) {
        const f = files.get(decodeURIComponent(url.pathname.slice('/api/files/'.length)));
        if (!f) return json(res, 404, { error: 'no such file' }), true;
        sendFile(req, res, f.path, await stat(f.path), f.type);
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/thumb') {
        const b = await readJson(req), source = needSource(b), dir = baseDir(b.base);
        const format = b.format === 'jpeg' ? 'jpeg' : 'png', at = num(b.at ?? 0, 'at', 0, 1e6);
        const out = join(outDir, `thumb-${randomBytes(4).toString('hex')}.${format === 'jpeg' ? 'jpg' : 'png'}`);
        try {
          await renderStill({ source, baseDir: dir, root: base, output: out, at, format, seed: b.seed, sources: b.sources, variables: b.variables, allowMissing: true });
          res.writeHead(200, { 'Content-Type': format === 'jpeg' ? 'image/jpeg' : 'image/png', 'Cache-Control': 'no-store' });
          createReadStream(out).on('close', () => rm(out, { force: true })).pipe(res);
        } catch (e) { await rm(out, { force: true }); throw Object.assign(e, { status: e.status ?? 422 }); }
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/render') {
        const b = await readJson(req), source = needSource(b), dir = baseDir(b.base);
        const format = b.format ?? 'mp4';
        if (!FORMATS[format]) throw Object.assign(new Error(`format must be one of ${Object.keys(FORMATS).join(', ')}`), { status: 400 });
        const fps = num(b.fps, 'fps', 1, 120), crf = num(b.crf, 'crf', 0, 51);
        if (rendering) return json(res, 409, { error: 'another render is already running' }), true;
        rendering = true;
        const name = `render-${randomBytes(4).toString('hex')}.${format}`, path = join(outDir, name);
        const ctl = new AbortController(); let finished = false;
        res.on('close', () => { if (!finished) ctl.abort(); }); // the client went away or pressed Cancel
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        const send = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };
        try {
          let last = 0;
          const r = await renderVideo({
            source, baseDir: dir, root: base, output: path, fps, crf, audio: b.audio !== false, seed: b.seed, sources: b.sources, variables: b.variables, allowMissing: false, signal: ctl.signal,
            onProgress: ({ frame, frames, time }) => { const now = Date.now(); if (now - last > 150 || frame === frames) { last = now; send({ type: 'progress', frame, frames, time }); } },
          });
          files.set(name, { path, type: FORMATS[format] });
          for (const [old, f] of files) { if (files.size <= KEEP_RENDERS) break; files.delete(old); rm(f.path, { force: true }); }   // oldest first (Map keeps insertion order)
          send({ type: 'done', url: `/api/files/${name}`, name, size: (await stat(path)).size, frames: r.frames, fps: r.fps, duration: r.duration, width: r.width, height: r.height, audio: r.audio, warnings: r.warnings });
        } catch (e) {
          await rm(path, { force: true });                   // a failed or cancelled render leaves no partial file behind
          send({ type: 'error', message: e.name === 'AbortError' ? 'Render cancelled' : e.message });
        } finally { finished = true; rendering = false; res.end(); }
        return true;
      }
      return json(res, 404, { error: 'unknown endpoint' }), true;
    } catch (e) {
      if (!res.headersSent) json(res, e.status ?? 500, { error: e.message }); else res.end();
      return true;
    }
  }

  const server = await serve(base, { handler, host, port });
  boundPort = server.port;
  return { ...server, root: base, async close() { server.close(); await rm(outDir, { recursive: true, force: true }); } };
}
