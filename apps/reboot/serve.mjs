// Local-only preview server for the built prototypes. Binds to 127.0.0.1 (never a public interface), serves ./dist
// (or the folder given as the first argument) and writes its PID next to it so the stop script can end it.
//   node serve.mjs [dir] [port]
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { brotliCompressSync, gzipSync, constants as Z } from 'node:zlib';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'dist'));
const PORT = Number(process.argv[3] ?? process.env.PORT ?? 4317);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8' };

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);
const cache = new Map();

const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  let f = normalize(join(ROOT, p));
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
  const hashed = /\/assets\//.test(p);
  const head = { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff', vary: 'accept-encoding' };
  const enc = String(req.headers['accept-encoding'] ?? '');
  if (COMPRESSIBLE.has(extname(f)) && /\b(br|gzip)\b/.test(enc)) {
    // compressed like a production web server would serve it; kept in memory after the first request
    const kind = /\bbr\b/.test(enc) ? 'br' : 'gzip';
    const key = kind + ':' + f + ':' + statSync(f).mtimeMs;
    if (!cache.has(key)) { const raw = readFileSync(f); cache.set(key, kind === 'br' ? brotliCompressSync(raw, { params: { [Z.BROTLI_PARAM_QUALITY]: 9 } }) : gzipSync(raw, { level: 9 })); }
    const body = cache.get(key);
    res.writeHead(200, { ...head, 'content-encoding': kind, 'content-length': body.length });
    return res.end(body);
  }
  res.writeHead(200, head);
  createReadStream(f).pipe(res);
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy — the preview may already be running: http://127.0.0.1:${PORT}/` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => {
  const pidFile = join(ROOT, '..', 'preview.pid');
  try { writeFileSync(pidFile, String(process.pid)); } catch {}
  const off = () => { try { rmSync(pidFile, { force: true }); } catch {} process.exit(0); };
  process.on('SIGINT', off); process.on('SIGTERM', off);
  console.log(`Tengvori design reboot preview: http://127.0.0.1:${PORT}/  (local only; Ctrl+C to stop)`);
});
