// Egress broker in controlled fixtures only: authentication per job, destination policy, address policy (private,
// loopback, DNS names resolving to private addresses), cut-off on revocation and byte budget, the worker's own requests
// through it, and a real browser inspection whose every connection goes through it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyStop, verify, websiteCheckPlan, type ScopeGrant } from '@tengvori/core';
import { blockSignature, blockedAddress, startBroker, type JobPolicy } from '../broker.js';
import { proxyFetch } from '../proxyfetch.js';
import { runJob } from '../executor.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const JOB = 'job0000000000001', TOKEN = 'job-token-secret-value';
let up: http.Server, upPort = 0, upBytes = 'x'.repeat(10);
let broker: http.Server, brokerPort = 0; let live = true; let pol: JobPolicy;
const log: Record<string, unknown>[] = [];
before(async () => {
  up = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/plain' }); s.end(q.url === '/big' ? 'y'.repeat(200_000) : upBytes); });
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', () => r())); upPort = (up.address() as net.AddressInfo).port;
  pol = { origins: [`http://127.0.0.1:${upPort}`], publicAssets: false, hosts: [], until: Date.now() + 3600e3, maxBytes: 100_000 };
  broker = startBroker({ allowLoopback: true, cacheMs: 200, log: (l) => log.push(l),
    authorize: async (j, t) => (live && j === JOB && t === TOKEN ? pol : null),
    resolve: async (h) => (h === 'evil.test' ? ['10.0.0.5'] : h === 'rebind.test' ? ['93.184.216.34', '10.0.0.9'] : h === 'localhost' ? ['127.0.0.1'] : []) });
  await new Promise<void>((r) => broker.listen(0, '127.0.0.1', () => r())); brokerPort = (broker.address() as net.AddressInfo).port;
});
after(() => { broker.close(); up.close(); });

const basic = (j: string, t: string) => 'Basic ' + Buffer.from(`${j}:${t}`).toString('base64');
const viaProxy = (url: string, auth?: string) => new Promise<{ status: number; body: string; blocked?: string }>((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: brokerPort, path: url, headers: auth ? { 'proxy-authorization': auth } : {} }, (res) => { let b = ''; const done = () => resolve({ status: res.statusCode!, body: b, blocked: res.headers['x-tengvori-blocked'] as string | undefined }); res.on('data', (d) => (b += d)); res.on('end', done); res.on('close', done); res.on('error', done); });
  r.on('error', reject); r.end();
});
const connect = (target: string, auth?: string) => new Promise<{ status: number; socket: net.Socket }>((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: brokerPort, method: 'CONNECT', path: target, headers: auth ? { 'proxy-authorization': auth } : {} });
  r.on('connect', (res, socket) => resolve({ status: res.statusCode!, socket })); r.on('response', (res) => resolve({ status: res.statusCode!, socket: res.socket })); r.on('error', reject); r.end();
});

test('address policy blocks private, loopback, link-local, metadata, CGNAT, multicast and IPv6-local addresses', () => {
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '127.0.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1']) assert.equal(blockedAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700::1111']) assert.equal(blockedAddress(ip), false, ip);
});

test('broker: no or wrong job credentials -> 407; destinations outside the job -> 403; allowed origin passes', async () => {
  assert.equal((await viaProxy(`http://127.0.0.1:${upPort}/`)).status, 407);
  assert.equal((await viaProxy(`http://127.0.0.1:${upPort}/`, basic(JOB, 'wrong'))).status, 407);
  assert.equal((await connect(`127.0.0.1:${upPort}`)).status, 407);
  const ok = await viaProxy(`http://127.0.0.1:${upPort}/`, basic(JOB, TOKEN)); assert.equal(ok.status, 200); assert.equal(ok.body, upBytes);
  const other = await viaProxy(`http://127.0.0.1:${upPort + 1}/`, basic(JOB, TOKEN)); assert.equal(other.status, 403); assert.equal(other.blocked, blockSignature(TOKEN, `127.0.0.1:${upPort + 1}`, 'destination'), 'job-signed marker');
  assert.equal((await connect(`example.com:443`, basic(JOB, TOKEN))).status, 403);
});

test('broker: a name resolving to a private address is refused even when public assets are allowed (no DNS rebinding)', async () => {
  pol.publicAssets = true;
  try {
    const e = await viaProxy('http://evil.test/', basic(JOB, TOKEN)); assert.equal(e.status, 403); assert.equal(e.blocked, blockSignature(TOKEN, 'evil.test', 'address'));
    assert.equal((await connect('rebind.test:443', basic(JOB, TOKEN))).status, 403, 'one private answer among public ones is enough to refuse');
  } finally { pol.publicAssets = false; }
});

test('broker: open connections are cut when the job is revoked, and when the byte budget is exhausted', async () => {
  const c = await connect(`127.0.0.1:${upPort}`, basic(JOB, TOKEN)); assert.equal(c.status, 200);
  const closed = new Promise<void>((r) => c.socket.once('close', () => r()));
  live = false;
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error('tunnel not cut')), 3000))]);
  live = true; await new Promise((r) => setTimeout(r, 300));   // let the cached refusal expire
  const big = await viaProxy(`http://127.0.0.1:${upPort}/big`, basic(JOB, TOKEN)).catch(() => ({ status: 0, body: '' }));
  assert.ok(big.body.length < 200_000, 'the transfer was cut at the budget');
  assert.ok(log.some((l) => l.reason === 'byte budget exhausted'));
});

test('worker requests through the broker (proxyFetch): allowed origin works, blocked destination fails', async () => {
  pol.maxBytes = 10_000_000;
  const f = proxyFetch({ server: `http://127.0.0.1:${brokerPort}`, username: JOB, password: TOKEN });
  const r = await f(`http://127.0.0.1:${upPort}/`); assert.equal(r.status, 200); assert.equal(await r.text(), upBytes);
  await assert.rejects(f('https://example.com/'), /blocked by the network policy \(403/);
});

test('a browser inspection with every connection through the broker; an off-site file is refused there', async () => {
  const fx = await startFixture({ version: 1 }) as { origin: string; close(): Promise<void> };
  const dir = mkdtempSync(join(tmpdir(), 'tv-brk-'));
  pol.origins = [fx.origin]; pol.publicAssets = true; log.length = 0;
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [fx.origin], environment: 'local_fixture', actionClass: 'passive', maxPages: 3, maxRequests: 200, maxSteps: 10, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, publicAssets: true };
    const obs = await runJob({ grant, plan: websiteCheckPlan('P', 1), startUrl: fx.origin + '/', evidenceDir: dir, proxy: { server: `http://127.0.0.1:${brokerPort}`, username: JOB, password: TOKEN } });
    assert.ok(obs.pages.length >= 2, 'pages were inspected through the broker');
    assert.ok(log.some((l) => l.event === 'deny' && l.host === 'cdn.example.org'), 'the fixture banner on cdn.example.org was refused by the broker (name does not resolve to an allowed address)');
    assert.ok(!JSON.stringify(obs).includes(TOKEN), 'the job token is not in the observations');
  } finally { await fx.close(); rmSync(dir, { recursive: true, force: true }); pol.origins = [`http://127.0.0.1:${upPort}`]; pol.publicAssets = false; }
});

// Regression (incidents 07:32 and 11:59 UTC 2026-12-12): a refusal by our own broker must stop the job as a Tengvori
// error and never become an HTTP 403 page, a script error or any other finding about the inspected site.
test('broker refusing the site itself over plain HTTP stops the job as our error, with no site finding', async () => {
  const fx = await startFixture({ version: 1 }) as { origin: string; close(): Promise<void> };
  const dir = mkdtempSync(join(tmpdir(), 'tv-brk-'));
  pol.origins = ['http://203.0.113.9']; log.length = 0;   // the job's broker policy does not include the site
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [fx.origin], environment: 'staging', actionClass: 'passive', maxPages: 3, maxRequests: 200, maxSteps: 10, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
    const plan = websiteCheckPlan('P', 1);
    const obs = await runJob({ grant, plan, startUrl: fx.origin + '/', evidenceDir: dir, proxy: { server: `http://127.0.0.1:${brokerPort}`, username: JOB, password: TOKEN } });
    assert.ok(log.some((l) => l.event === 'deny'), 'the broker refused the site');
    assert.match(obs.stopReason, /Tengvori error/);
    assert.equal(classifyStop(obs.stopReason), 'policy');
    assert.ok(!obs.pages.some((p) => p.status === 403), 'the refusal is not recorded as the site answering 403');
    const v = verify(plan, obs);
    assert.deepEqual(v.findings.filter((f) => f.id.startsWith('W-')), [], 'no website finding comes from our refusal');
    assert.ok(!v.requirements.some((r) => r.status === 'FAIL' || r.status === 'PASS'), JSON.stringify(v.requirements.map((r) => r.status)));
  } finally { await fx.close(); rmSync(dir, { recursive: true, force: true }); pol.origins = [`http://127.0.0.1:${upPort}`]; }
});

test('the built-in demo app is reached directly inside the sandbox even though Playwright forces loopback through a proxy', async () => {
  const fx = await startFixture({ version: 1 }) as { origin: string; close(): Promise<void> };
  const dir = mkdtempSync(join(tmpdir(), 'tv-demo-'));
  const prev = process.env.TENGVORI_DEMO; process.env.TENGVORI_DEMO = '1';
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [fx.origin], environment: 'local_fixture', actionClass: 'passive', maxPages: 2, maxRequests: 200, maxSteps: 10, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
    // a proxy that refuses everything: the demo must not depend on it
    const obs = await runJob({ grant, plan: websiteCheckPlan('P', 1), startUrl: fx.origin + '/', evidenceDir: dir, proxy: { server: 'http://127.0.0.1:9', username: JOB, password: TOKEN } });
    assert.equal(obs.stopReason, 'completed');
    assert.ok(obs.pages.length >= 1 && obs.pages[0]!.status === 200, JSON.stringify(obs.pages.map((p) => p.status)));
  } finally { if (prev === undefined) delete process.env.TENGVORI_DEMO; else process.env.TENGVORI_DEMO = prev; await fx.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Directive §1: policy attribution must not trust a target-controlled header. A site that sends its own
// "x-tengvori-blocked" header is still the site answering 403; only the broker's job-signed marker is our policy.
test('a site forging the refusal header is still recorded as the site answering 403', async () => {
  const site = http.createServer((q, s) => { s.writeHead(q.url === '/' ? 403 : 200, { 'content-type': 'text/html', 'x-tengvori-blocked': 'destination' }); s.end('<title>t</title><a href="/x">x</a>'); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
  const origin = `http://127.0.0.1:${(site.address() as net.AddressInfo).port}`;
  const dir = mkdtempSync(join(tmpdir(), 'tv-forge-'));
  pol.origins = [origin];
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [origin], environment: 'staging', actionClass: 'passive', maxPages: 2, maxRequests: 50, maxSteps: 5, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
    const plan = websiteCheckPlan('P', 1);
    const obs = await runJob({ grant, plan, startUrl: origin + '/', evidenceDir: dir, proxy: { server: `http://127.0.0.1:${brokerPort}`, username: JOB, password: TOKEN } });
    assert.equal(obs.stopReason, 'completed', 'the forged marker did not stop the job as our error');
    assert.equal(obs.pages[0]?.status, 403);
    assert.ok(verify(plan, obs).findings.some((f) => f.id.startsWith('W-HTTP')), 'the site\'s own 403 is a finding');
  } finally { site.close(); rmSync(dir, { recursive: true, force: true }); pol.origins = [`http://127.0.0.1:${upPort}`]; }
});
