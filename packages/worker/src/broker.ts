// Egress broker: the only way out of the worker sandbox (the firewall drops every other outbound packet of the worker).
// An HTTP proxy — CONNECT for TLS and WebSockets, absolute-URI requests for plain HTTP — that admits a connection only
// for a live job (job id + job token, checked with the control plane) and only to that job's destinations. It resolves
// names itself, refuses private, loopback, link-local, metadata, CGNAT, multicast and IPv6-local addresses, connects to
// the address it checked (no DNS rebinding), re-checks the job every few seconds and cuts open connections when the
// job is cancelled, paused, revoked or expired, and stops a job that exceeds its byte budget.
import http from 'node:http';
import { createHmac } from 'node:crypto';
import net from 'node:net';
import dns from 'node:dns/promises';

export interface JobPolicy {
  /** exact origins the job may open (scheme://host[:port]) */
  origins: string[];
  /** passive public checks: page files may come from any public host on ports 80/443 */
  publicAssets: boolean;
  /** extra host:port pairs the job's tools need (e.g. api.github.com:443 for a source review) */
  hosts: string[];
  /** epoch ms; nothing is admitted after this */
  until: number;
  maxBytes: number;
}
export type Authorize = (jobId: string, token: string) => Promise<JobPolicy | null>;
export interface BrokerOptions { authorize: Authorize; cacheMs?: number; log?: (line: Record<string, unknown>) => void; resolve?: (host: string) => Promise<string[]>; allowLoopback?: boolean }

const v4 = (ip: string) => ip.split('.').map(Number);
/** True for every address a job must never reach. */
export function blockedAddress(ip: string, allowLoopback = false): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = v4(ip) as [number, number];
    if (a === 127) return !allowLoopback;
    return a === 0 || a === 10 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::1') return !allowLoopback;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return blockedAddress(mapped[1]!, allowLoopback);
    return x === '::' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x) || x.startsWith('64:ff9b') || x.startsWith('2001:db8');
  }
  return true;
}
const defaultPort = (proto: string) => (proto === 'https:' || proto === 'wss:' ? 443 : 80);
/** Is host:port one of the job's destinations? */
export function permitted(p: JobPolicy, host: string, port: number): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  for (const o of p.origins) { try { const u = new URL(o); if (u.hostname.toLowerCase().replace(/^\[|\]$/g, '') === h && Number(u.port || defaultPort(u.protocol)) === port) return true; } catch { /* ignore */ } }
  if (p.hosts.some((x) => x.toLowerCase() === `${h}:${port}`)) return true;
  return p.publicAssets && (port === 443 || port === 80);
}

export function startBroker(o: BrokerOptions): http.Server {
  const cacheMs = o.cacheMs ?? 5000, log = o.log ?? (() => {});
  const resolve = o.resolve ?? (async (host: string) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address));
  const cache = new Map<string, { at: number; p: JobPolicy | null; key: string }>();
  const sockets = new Map<string, Set<net.Socket>>(); const used = new Map<string, number>();
  const policy = async (job: string, token: string) => {
    const k = `${job}:${token}`; const c = cache.get(job);
    if (c && c.key === k && Date.now() - c.at < cacheMs) return c.p;
    const p = await o.authorize(job, token).catch(() => null);
    cache.set(job, { at: Date.now(), p, key: k }); return p;
  };
  const live = (p: JobPolicy | null): p is JobPolicy => !!p && Date.now() < p.until;
  // re-check jobs with open connections; cut them when the job may no longer run
  const timer = setInterval(async () => {
    for (const [job, set] of sockets) {
      if (!set.size) { sockets.delete(job); continue; }
      const c = cache.get(job); if (!c) continue;
      const [, token] = [c.key.slice(0, c.key.indexOf(':')), c.key.slice(c.key.indexOf(':') + 1)];
      cache.delete(job);
      const p = await policy(job, token!);
      if (!live(p)) { for (const s of set) s.destroy(); set.clear(); log({ job, event: 'cut', reason: 'job no longer authorised' }); }
    }
  }, cacheMs); timer.unref();
  const track = (job: string, ...ss: net.Socket[]) => { const set = sockets.get(job) ?? new Set(); sockets.set(job, set); for (const s of ss) { set.add(s); s.once('close', () => set.delete(s)); } };
  const count = (job: string, p: JobPolicy, n: number, kill: () => void) => { const t = (used.get(job) ?? 0) + n; used.set(job, t); if (t > p.maxBytes) { kill(); log({ job, event: 'cut', reason: 'byte budget exhausted' }); } };
  const creds = (h: string | undefined) => { const m = /^Basic\s+(.+)$/i.exec(h ?? ''); if (!m) return null; const s = Buffer.from(m[1]!, 'base64').toString('utf8'); const i = s.indexOf(':'); return i > 0 ? { job: s.slice(0, i), token: s.slice(i + 1) } : null; };
  /** Resolve and check every address; return the one to connect to, or the reason for refusing. */
  const target = async (host: string): Promise<{ ip: string } | { deny: string }> => {
    const h = host.replace(/^\[|\]$/g, '');
    let ips: string[];
    try { ips = net.isIP(h) ? [h] : await resolve(h); } catch { return { deny: 'name does not resolve' }; }
    if (!ips.length) return { deny: 'name does not resolve' };
    if (ips.some((ip) => blockedAddress(ip, o.allowLoopback))) return { deny: 'private or reserved address' };
    return { ip: ips.find((ip) => net.isIPv4(ip)) ?? ips[0]! };
  };

  const server = http.createServer(async (req, res) => {
    // plain HTTP through the proxy: absolute URI only
    const a = creds(req.headers['proxy-authorization']);
    if (!a) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="tengvori"' }); return res.end(); }
    const p = await policy(a.job, a.token);
    if (!live(p)) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="tengvori"' }); return res.end(); }
    let u: URL; try { u = new URL(req.url ?? ''); } catch { res.writeHead(400); return res.end(); }
    if (u.protocol !== 'http:') { res.writeHead(400); return res.end(); }
    const port = Number(u.port || 80);
    if (!permitted(p, u.hostname, port)) { log({ job: a.job, event: 'deny', host: u.hostname, port, reason: 'not a destination of this job' }); res.writeHead(403, { 'x-tengvori-blocked': blockSignature(a.token, u.host, 'destination') }); return res.end(); }
    const t = await target(u.hostname);
    if ('deny' in t) { log({ job: a.job, event: 'deny', host: u.hostname, port, reason: t.deny }); res.writeHead(403, { 'x-tengvori-blocked': blockSignature(a.token, u.host, 'address') }); return res.end(); }
    const headers = { ...req.headers }; delete headers['proxy-authorization']; delete headers['proxy-connection'];
    const up = http.request({ host: t.ip, port, method: req.method, path: u.pathname + u.search, headers: { ...headers, host: u.host }, setHost: false });
    up.on('response', (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.on('data', (d: Buffer) => count(a.job, p, d.length, () => { up.destroy(); res.destroy(); })); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    up.on('socket', (s) => track(a.job, s, req.socket));
    req.pipe(up);
  });
  server.on('connect', async (req, client: net.Socket, head: Buffer) => {
    const deny = (code: number, extra = '') => { client.end(`HTTP/1.1 ${code} ${code === 407 ? 'Proxy Authentication Required' : 'Forbidden'}\r\n${code === 407 ? 'Proxy-Authenticate: Basic realm="tengvori"\r\n' : ''}${extra}Content-Length: 0\r\n\r\n`); };
    client.on('error', () => {});
    const a = creds(req.headers['proxy-authorization']); if (!a) return deny(407);
    const p = await policy(a.job, a.token); if (!live(p)) return deny(407);
    const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? ''); if (!m) return deny(403);
    const host = m[1]!, port = Number(m[2]);
    if (!permitted(p, host, port)) { log({ job: a.job, event: 'deny', host, port, reason: 'not a destination of this job' }); return deny(403, 'X-Tengvori-Blocked: destination\r\n'); }
    const t = await target(host);
    if ('deny' in t) { log({ job: a.job, event: 'deny', host, port, reason: t.deny }); return deny(403, 'X-Tengvori-Blocked: address\r\n'); }
    const up = net.connect({ host: t.ip, port }, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) up.write(head);
      up.on('data', (d: Buffer) => count(a.job, p, d.length, () => { up.destroy(); client.destroy(); }));
      up.pipe(client); client.pipe(up);
    });
    track(a.job, up, client);
    up.on('error', () => client.destroy()); client.on('close', () => up.destroy());
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

/** The refusal marker on a plain-HTTP 403: bound to the job token and the refused host, so a site cannot forge it
 *  (a site sending its own "x-tengvori-blocked" header must not be able to hide its failures as our policy). */
export function blockSignature(jobToken: string, host: string, reason: 'destination' | 'address'): string {
  return `${reason}.${createHmac('sha256', jobToken).update(`blocked:${reason}:${host.toLowerCase()}`).digest('base64url').slice(0, 22)}`;
}
