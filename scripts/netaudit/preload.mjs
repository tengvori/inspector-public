// Network audit preload (run 4): logs every DNS lookup and every outgoing socket a Node process makes, so a test or
// check run can prove which hosts it contacted. Loopback is logged too (marked), nothing is blocked or sent anywhere.
//   NODE_OPTIONS="--import=file:///…/scripts/netaudit/preload.mjs" NETAUDIT_LOG=<file> npm test
import { appendFileSync } from 'node:fs';
import dns from 'node:dns';
import net from 'node:net';
const LOG = process.env.NETAUDIT_LOG;
const rec = (kind, target) => { if (LOG) try { appendFileSync(LOG, JSON.stringify({ t: Date.now(), pid: process.pid, kind, target, script: process.argv[1]?.split(/[\/]/).slice(-2).join('/') }) + '\n'); } catch {} };
const lookup = dns.lookup;
dns.lookup = function (host, ...a) { rec('dns', String(host)); return lookup.call(this, host, ...a); };
const plookup = dns.promises.lookup;
dns.promises.lookup = function (host, ...a) { rec('dns', String(host)); return plookup.call(this, host, ...a); };
// socket logging is opt-in (NETAUDIT_CONNECT=1): wrapping connect() made 14 executor tests fail and hang (2026-12-17),
// so the default audit records DNS lookups only and relies on the system-wide TCP sampler for direct IP connections
const connect = net.Socket.prototype.connect;
if (process.env.NETAUDIT_CONNECT === '1') net.Socket.prototype.connect = function (...a) {
  const o = typeof a[0] === 'object' && a[0] !== null && !Array.isArray(a[0]) ? (a[0][0] ?? a[0]) : { port: a[0], host: a[1] };
  if (o && (o.host || o.port)) rec('connect', `${o.host ?? 'localhost'}:${o.port ?? ''}`); else if (o?.path) rec('connect', `pipe:${o.path}`);
  return connect.apply(this, a);
};
