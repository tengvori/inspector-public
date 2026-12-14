// Passive mixed-content observation (phase 1.6): an https page that asks for http: files, observed in a real browser.
// The https fixture uses a throwaway self-signed certificate for 127.0.0.1, made with openssl for this run only and accepted
// only for local fixture grants (no key material is kept in the repository).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as https } from 'node:https';
import { createServer as http } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, websiteCheckPlan, type ScopeGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const TLS = mkdtempSync(join(tmpdir(), 'tv-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(TLS, 'key.pem'), '-out', join(TLS, 'cert.pem')], { stdio: 'ignore' });
process.on('exit', () => rmSync(TLS, { recursive: true, force: true }));

test('an https page that requests http files is reported as a mixed-content observation (info, not a defect)', async () => {
  const plain = http((_q, s) => { s.writeHead(200, { 'content-type': 'image/png' }); s.end(); });
  await new Promise<void>((r) => plain.listen(0, '127.0.0.1', () => r()));
  const insecure = `http://127.0.0.1:${(plain.address() as { port: number }).port}/banner.png`;
  const site = https({ cert: readFileSync(join(TLS, 'cert.pem')), key: readFileSync(join(TLS, 'key.pem')) }, (_q, s) => {
    s.writeHead(200, { 'content-type': 'text/html' });
    s.end(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Shop</h1><img src="${insecure}" alt="banner"></main></body></html>`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
  const origin = `https://127.0.0.1:${(site.address() as { port: number }).port}`;
  const dir = mkdtempSync(join(tmpdir(), 'tv-mixed-'));
  try {
    const grant = { id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 2, maxRequests: 50, maxSteps: 10, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true } as unknown as ScopeGrant;
    const plan = websiteCheckPlan('P', 1);
    const obs = await runJob({ grant, plan, startUrl: origin + '/', evidenceDir: dir });
    const home = obs.pages.find((p) => p.url.startsWith(origin));
    assert.ok(home, `the https page was inspected (${obs.stopReason})`);
    assert.ok(home.mixedContent?.some((u) => u.startsWith(insecure)), `the insecure file is observed: ${JSON.stringify(home.mixedContent)}`);
    const f = verify(plan, obs).findings.find((x) => x.id.startsWith('W-MIXED'));
    assert.ok(f, 'a mixed-content observation'); assert.equal(f.severity, 'info'); assert.equal(f.category, 'security_observation');
  } finally { site.close(); plain.close(); rmSync(dir, { recursive: true, force: true }); }
});
