// Phase 2 (D9): the GitHub App connection follows what the owner did on GitHub. Uninstall, suspension, removed
// repositories and an unreachable GitHub are told apart, through signed webhooks (each delivery once) and reconciliation
// with GitHub, which decides; a second workspace is never affected. Simulated GitHub API on loopback.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { jobSourceAccess, reconcileLink, sourcePlanFor, type GitHubApp } from '../github.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const mode = new Map<string, 'ok' | 'gone' | 'suspended' | 'down'>(); const granted = new Map<string, string[]>();
let gh: Server, db: Db, srv: Server, base = '', github: GitHubApp, app: ReturnType<typeof createApp>;
const dir = mkdtempSync(join(tmpdir(), 'tv-p2-gh-'));
before(async () => {
  gh = createServer((q, s) => {
    const u = new URL(q.url!, 'http://x'); const json = (o: unknown, st = 200) => { s.writeHead(st, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    const m = u.pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
    if (m) { const st = mode.get(m[1]!) ?? 'ok'; if (st === 'gone') return json({ message: 'Not Found' }, 404); if (st === 'suspended') return json({ message: 'This installation has been suspended' }, 403); if (st === 'down') return json({ message: 'server error' }, 502); return json({ token: `ghs_${m[1]}`, expires_at: new Date(Date.now() + 3600e3).toISOString() }); }
    const inst = String(q.headers.authorization ?? '').replace('Bearer ghs_', '');
    if (u.pathname === '/installation/repositories') return json({ repositories: (granted.get(inst) ?? []).map((full, i) => ({ id: i + 1, name: full.split('/')[1], full_name: full, owner: { login: full.split('/')[0] }, default_branch: 'main', private: true })) });
    json({}, 404);
  });
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', () => r()));
  const a0 = gh.address(); const ghBase = `http://127.0.0.1:${typeof a0 === 'object' && a0 ? a0.port : 0}`;
  github = { appId: '1', slug: 't', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), apiBase: ghBase, webBase: ghBase, webhookSecret: 'whsec-test' };
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, github });
  for (const [org, pid, inst] of [['o1', 'p1', '11'], ['o2', 'p2', '22']] as const) {
    db.prepare('INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)').run(org, org, now());
    db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES (?, ?, 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(pid, org, now());
    db.prepare("INSERT INTO source_links (project_id, org_id, installation_id, repos_json, updated_at) VALUES (?, ?, ?, ?, ?)").run(pid, org, inst, JSON.stringify([{ owner: 'acme', name: `repo${inst}`, ref: 'main', sha: 'a'.repeat(40), pinnedAt: now() }, { owner: 'acme', name: `extra${inst}`, ref: 'main', sha: 'b'.repeat(40), pinnedAt: now() }]), now());
    granted.set(inst, [`acme/repo${inst}`, `acme/extra${inst}`]);
  }
});
after(() => { srv.closeAllConnections(); srv.close(); gh.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
const state = (pid: string) => db.prepare('SELECT state, state_reason, repos_json FROM source_links WHERE project_id = ?').get(pid) as { state: string; state_reason: string | null; repos_json: string };
const hook = (event: string, delivery: string, payload: unknown, secret = 'whsec-test') => {
  const body = JSON.stringify(payload);
  return fetch(`${base}/github/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') }, body });
};

test('reconciliation tells uninstall, suspension and an unreachable GitHub apart; only a withdrawn permission stops reads', async () => {
  assert.equal(await reconcileLink(db, github, 'p1'), 'connected');
  mode.set('11', 'down');
  assert.equal(await reconcileLink(db, github, 'p1'), 'unavailable');
  await assert.rejects(() => jobSourceAccess(db, github, 'p1'), /GitHub could not be reached/, 'an unreachable GitHub is our side: the job says so, it is not "no access"');
  assert.ok(sourcePlanFor(db, 'p1').source, 'unavailable is not a withdrawn permission: the source review stays planned');
  mode.set('11', 'suspended');
  assert.equal(await reconcileLink(db, github, 'p1'), 'suspended');
  assert.equal(await jobSourceAccess(db, github, 'p1'), null, 'a queued job re-checks and reads nothing');
  assert.equal(sourcePlanFor(db, 'p1').source, undefined, 'no future reads'); assert.ok(sourcePlanFor(db, 'p1').requirements.length, 'the source requirements stay and show the missing access');
  mode.set('11', 'gone');
  assert.equal(await reconcileLink(db, github, 'p1'), 'revoked'); assert.match(state('p1').state_reason ?? '', /uninstalled/);
  mode.set('11', 'ok');
  assert.equal(await reconcileLink(db, github, 'p1'), 'connected', 'reinstalled: GitHub says so, access returns');
  granted.set('11', ['acme/repo11']);
  assert.equal(await reconcileLink(db, github, 'p1'), 'connected');
  assert.deepEqual((JSON.parse(state('p1').repos_json) as { name: string }[]).map((x) => x.name), ['repo11'], 'a repository the owner removed is dropped');
  assert.equal(state('p2').state, 'connected', 'the other workspace was never touched');
});

test('signed webhooks: wrong signature refused, each delivery applied once, uninstall closes at once, a late event cannot reopen access', async () => {
  assert.equal((await hook('installation', 'delivery-0001', { action: 'deleted', installation: { id: 22 } }, 'wrong-secret')).status, 401);
  assert.equal(state('p2').state, 'connected');
  const r1 = await hook('installation', 'delivery-0002', { action: 'deleted', installation: { id: 22 } }); if (r1.status !== 200) throw new Error(`webhook ${r1.status}: ${(await r1.text()).replace(/<[^>]+>/g, ' ').replace(/s+/g, ' ').slice(0, 300)}`);
  assert.deepEqual(await r1.json(), { result: 'revoked 1' }); assert.equal(state('p2').state, 'revoked');
  assert.deepEqual(await (await hook('installation', 'delivery-0002', { action: 'deleted', installation: { id: 22 } })).json(), { result: 'duplicate' }, 'a redelivery is applied once');
  mode.set('22', 'gone');
  await hook('installation', 'delivery-0003', { action: 'unsuspend', installation: { id: 22 } });   // a late, unrelated event
  assert.equal(state('p2').state, 'revoked', 'an event that would restore access is verified with GitHub first, which says the app is gone');
  assert.equal(state('p1').state, 'connected', 'installation 11 unaffected');
  // repositories removed by the owner
  mode.set('22', 'ok'); await reconcileLink(db, github, 'p2'); assert.equal(state('p2').state, 'connected');
  await hook('installation_repositories', 'delivery-0004', { action: 'removed', installation: { id: 22 }, repositories_removed: [{ full_name: 'acme/extra22' }] });
  assert.deepEqual((JSON.parse(state('p2').repos_json) as { name: string }[]).map((x) => x.name), ['repo22']);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM github_events').get() as { n: number }).n, 3, 'three deliveries recorded (the bad signature never was)');
});

test('without a webhook secret the endpoint does not exist', async () => {
  const saved = github.webhookSecret; delete github.webhookSecret;
  try { assert.equal((await hook('installation', 'delivery-0009', { action: 'deleted', installation: { id: 11 } })).status, 404); }
  finally { github.webhookSecret = saved; }
});
