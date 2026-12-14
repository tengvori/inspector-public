// fetch() through the egress broker for the worker's own requests (API checks, repository reads). HTTPS goes through a
// CONNECT tunnel with the job's proxy credentials; plain HTTP as an absolute-URI request. Redirects are never followed.
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

export interface ProxyConfig { server: string; username: string; password: string }
export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; timeoutMs?: number }) => Promise<{ status: number; ok: boolean; headers: Headers; text(): Promise<string>; json(): Promise<unknown> }>;

const auth = (p: ProxyConfig) => 'Basic ' + Buffer.from(`${p.username}:${p.password}`).toString('base64');
const toHeaders = (h: http.IncomingHttpHeaders) => { const x = new Headers(); for (const [k, v] of Object.entries(h)) if (v !== undefined) x.set(k, Array.isArray(v) ? v.join(', ') : v); return x; };

export function proxyFetch(proxy: ProxyConfig): FetchLike {
  const pu = new URL(proxy.server);
  return (url, init = {}) => new Promise((resolve, reject) => {
    const u = new URL(url); const timeout = init.timeoutMs ?? 15_000;
    const done = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (d: Buffer) => { size += d.length; if (size <= 4 * 1024 * 1024) chunks.push(d); else res.destroy(); });
      res.on('end', () => { const body = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode ?? 0, ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300, headers: toHeaders(res.headers), text: async () => body, json: async () => JSON.parse(body) as unknown }); });
      res.on('error', reject);
    };
    if (u.protocol === 'http:') {
      const r = http.request({ host: pu.hostname, port: Number(pu.port || 80), method: init.method ?? 'GET', path: u.href, headers: { ...init.headers, host: u.host, 'proxy-authorization': auth(proxy) }, timeout }, done);
      r.on('timeout', () => r.destroy(Object.assign(new Error('no answer in time'), { name: 'TimeoutError' }))); r.on('error', reject); r.end(); return;
    }
    const port = Number(u.port || 443);
    const c = http.request({ host: pu.hostname, port: Number(pu.port || 80), method: 'CONNECT', path: `${u.hostname}:${port}`, headers: { 'proxy-authorization': auth(proxy), host: `${u.hostname}:${port}` }, timeout });
    c.on('timeout', () => c.destroy(Object.assign(new Error('no answer in time'), { name: 'TimeoutError' })));
    c.on('error', reject);
    c.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); return reject(new Error(`blocked by the network policy (${res.statusCode}${res.headers['x-tengvori-blocked'] ? ', ' + String(res.headers['x-tengvori-blocked']) : ''})`)); }
      const r = https.request({ host: u.hostname, port, method: init.method ?? 'GET', path: u.pathname + u.search, headers: { ...init.headers, host: u.host }, createConnection: () => tls.connect({ socket, servername: u.hostname }), timeout }, done);
      r.on('timeout', () => r.destroy(Object.assign(new Error('no answer in time'), { name: 'TimeoutError' }))); r.on('error', reject); r.end();
    });
    c.end();
  });
}

/** The same interface over the platform fetch (tests, local fixtures). */
export const directFetch: FetchLike = async (url, init = {}) => {
  const r = await fetch(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 15_000) });
  return { status: r.status, ok: r.ok, headers: r.headers, text: () => r.text(), json: () => r.json() as Promise<unknown> };
};
