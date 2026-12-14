// Static source review against a fake GitHub API: committed secrets and environment files are found by location only,
// tests and README are recognised, a missing lockfile fails, install scripts are listed but never run, the token is
// sent only to the allowed API and never appears in observations, and the deployed version is never assumed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCE_REQUIREMENTS, verify, websiteCheckPlan, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const SHA = 'a'.repeat(40), TOKEN = 'ghs_' + 'T'.repeat(36);
const AWS = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'clinic', dependencies: { express: '^5.0.0' }, devDependencies: { vitest: '^3.0.0' }, scripts: { postinstall: 'node scripts/setup.js', test: 'vitest' } }),
  'src/app.js': 'const express = require("express");\nmodule.exports = express();\n',
  'config/settings.yml': `storage:\n  bucket: clinic\n  access_key_id: ${AWS}\n  region: eu\n`,
  '.env': 'DB_PASSWORD=Sup3rSecretValue\nPORT=3000\n',
  '.env.example': 'DB_PASSWORD=changeme\n',
  'README.md': '# Clinic\nRun npm install.\n',
  'test/app.test.js': 'test("works", () => {});\n',
};
const blobSha = (p: string) => createHash('sha1').update(p).digest('hex');
let srv: Server, api = '', authSeen: string[] = [];
const dir = mkdtempSync(join(tmpdir(), 'tv-src-'));
before(async () => {
  srv = createServer((q, s) => {
    authSeen.push(String(q.headers.authorization));
    const u = new URL(q.url!, 'http://x');
    if (u.pathname === `/repos/acme/clinic/git/trees/${SHA}`) { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ truncated: false, tree: Object.entries(FILES).map(([path, c]) => ({ path, type: 'blob', size: c.length, sha: blobSha(path) })) })); }
    const m = u.pathname.match(/^\/repos\/acme\/clinic\/git\/blobs\/([0-9a-f]{40})$/);
    const f = m && Object.entries(FILES).find(([p]) => blobSha(p) === m[1]);
    if (f) { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ content: Buffer.from(f[1]).toString('base64'), encoding: 'base64', size: f[1].length })); }
    s.writeHead(404); s.end('{}');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); api = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const grant: ScopeGrant = { id: 'G', version: 1, origins: ['http://127.0.0.1:9'], environment: 'local_fixture', actionClass: 'read_only_authenticated', maxPages: 1, maxRequests: 50, maxSteps: 10, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
const base = websiteCheckPlan('P', 1);
const plan: InspectionPlan = { ...base, websiteCheck: { ...base.websiteCheck, enabled: false }, requirements: SOURCE_REQUIREMENTS, source: { repos: [{ owner: 'acme', name: 'clinic', sha: SHA }] } };
const st = (v: ReturnType<typeof verify>, id: string) => v.requirements.find((r) => r.requirementId === id)!;

test('source review: secrets and env files by location only; tests, README, lockfile; install scripts listed; deployed version not assumed', async () => {
  const obs = await runJob({ grant, plan, startUrl: 'http://127.0.0.1:9/', evidenceDir: dir, sourceAccess: { apiBase: api, token: TOKEN } });
  const repo = obs.source!.repos[0]!;
  assert.deepEqual(repo.secrets.map((s) => [s.path, s.line, s.kind]).sort(), [['.env', 1, 'password value'], ['config/settings.yml', 3, 'AWS access key']]);
  assert.deepEqual(repo.envFiles, ['.env'], '.env.example is not flagged');
  assert.deepEqual(repo.manifests[0], { path: 'package.json', kind: 'npm', dependencies: 2, installScripts: ['postinstall'] });
  const v = verify(plan, obs);
  assert.equal(st(v, 'SC-SECRETS').status, 'FAIL'); assert.equal(st(v, 'SC-ENV').status, 'FAIL');
  assert.equal(st(v, 'SC-TESTS').status, 'PASS'); assert.equal(st(v, 'SC-README').status, 'PASS');
  assert.equal(st(v, 'SC-LOCK').status, 'FAIL'); assert.equal(st(v, 'SC-DEPLOYED').status, 'NOT_TESTED');
  const all = JSON.stringify({ obs, v });
  assert.ok(!all.includes(AWS) && !all.includes('Sup3rSecretValue'), 'secret values are never recorded');
  assert.ok(!all.includes(TOKEN), 'the repository token is not in the observations');
  assert.ok(authSeen.every((a) => a === `Bearer ${TOKEN}`));
  const declared = await runJob({ grant, plan: { ...plan, source: { ...plan.source!, deployedCommit: 'abc1234' } }, startUrl: 'http://127.0.0.1:9/', evidenceDir: dir, sourceAccess: { apiBase: api, token: TOKEN } });
  assert.equal(st(verify(plan, declared), 'SC-DEPLOYED').status, 'MANUAL_REQUIRED', 'a developer declaration is not a verification');
});

test('source review: the token is only sent to the GitHub API (or a loopback test double)', async () => {
  authSeen = [];
  const obs = await runJob({ grant: { ...grant, allowLoopback: false, environment: 'staging', origins: ['https://example.com'] }, plan, startUrl: 'https://example.com/', evidenceDir: dir, sourceAccess: { apiBase: 'https://evil.example', token: TOKEN } });
  assert.equal(obs.source!.repos[0]!.error, 'repository API not allowed');
  assert.equal(authSeen.length, 0);
});
