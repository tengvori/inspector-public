// The five-step inspection wizard with buyer clarification (product-experience §4, §5), driven by a scripted model
// (NOT an AI result): steps render in order inside one frame, questions become approved acceptance criteria only
// when answered, "not sure" adds nothing, answers cannot be overwritten, and another workspace cannot answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiGateway, DEFAULT_ROUTES, MemoryUsageStore, MockProvider } from '@tengvori/ai';
import { openDb, setSetting, type Db } from '../db.js';
import { createApp } from '../app.js';
import { Vault } from '../vault.js';
import { projectRequirements } from '../documents.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-wiz-'));
const vault = Vault.random();
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
const mock = new MockProvider((req) => /make the requirements of software they paid for checkable/.test(req.system)
  ? JSON.stringify({ questions: [
    { requirementId: 'R-DOUBLE', question: 'What should happen when someone tries to book a time that is already taken?', why: 'Decides what the double-booking check expects.', choices: ['The time is shown as taken and cannot be chosen', 'An error message is shown'] },
    { requirementId: 'R-CONFIRM', question: 'What does the confirmation say?', why: 'Decides which text proves the booking succeeded.', choices: ['"Booked" with the time', 'An email only'] },
    { requirementId: 'R-UNKNOWN', question: 'ignored: refers to no requirement', why: '', choices: ['a', 'b'] } ] })
  : '{}');
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault, ai: { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), routes: DEFAULT_ROUTES, provider: mock } });
  setSetting(db, 'ai_enabled', '1', null); setSetting(db, 'ai_feature_extract', '1', null);
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const signup = async (name: string, email: string) => { const c = new Client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); return c; };

test('wizard: five steps in one frame; clarification answers become approved criteria, "not sure" adds nothing', async () => {
  const c = await signup('Wiz Buyer', 'wiz@example.test');
  const s1 = await c.get('/new');
  assert.match(s1.body, /Step 1 of 5/); assert.match(s1.body, /What would you like us to check\?/);
  assert.match(s1.body, /<li class="wz2-s wz2-now"><span aria-current="step">/);
  // B2: every step says what is needed, why and what happens next, and shows the live plan (empty before a project exists)
  assert.match(s1.body, /<dt>What we need<\/dt>/); assert.match(s1.body, /<dt>Why<\/dt>/); assert.match(s1.body, /<dt>Next<\/dt>/);
  assert.match(s1.body, /class="wz2-plan"[\s\S]*Add your software to start the plan/);
  assert.match(s1.body, /A developer delivered your software and you decide whether to accept it and pay\./, 'each purpose is explained');
  const pid = (await c.post('/new', { url: 'http://127.0.0.1:9/', purpose: 'accept', name: 'Booking app' })).location!.split('/')[2]!;
  assert.match((await c.get(`/p/${pid}/permission`)).body, /Step 1 of 5/);
  assert.equal((await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' })).location, `/p/${pid}/requirements?m=granted`, 'permission leads to step 2');
  // approved requirements as the buyer would have approved them from a document
  const orgId = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  const reqs = [['R-CONFIRM', 'A patient sees a confirmation after booking.'], ['R-DOUBLE', 'A booked time cannot be booked again.']].map(([id, statement]) => ({ id, statement, excerpt: statement, importance: 'important', method: 'browser', access: 'test_account', acceptance: [], extractor: 'rule', source: { documentId: 'D', document: 'contract.txt' } }));
  db.prepare('INSERT INTO requirement_sets (id, org_id, project_id, version, requirements_enc, count, approved_by, approved_at) VALUES (?, ?, ?, 1, ?, 2, NULL, ?)').run('RS1', orgId, pid, vault.sealJson(reqs), new Date().toISOString());
  // AI questions need the workspace's consent
  let s2 = await c.get(`/p/${pid}/requirements`);
  assert.match(s2.body, /Step 2 of 5/); assert.match(s2.body, /Allow AI in Settings to get clarifying questions/);
  db.prepare('INSERT INTO org_settings (org_id, ai_consent_at) VALUES (?, ?)').run(orgId, new Date().toISOString());
  s2 = await c.get(`/p/${pid}/requirements`);
  assert.equal((await c.post(`/p/${pid}/clarify`, {})).status, 303);
  s2 = await c.get(`/p/${pid}/requirements`);
  assert.match(s2.body, /What should happen when someone tries to book a time that is already taken\?/);
  assert.doesNotMatch(s2.body, /ignored: refers to no requirement/, 'a question about an unknown requirement is dropped');
  const qids = [...s2.body.matchAll(/action="\/p\/[\w-]{16}\/clarify\/([\w-]{16})"/g)].map((m) => m[1]!);
  assert.equal(qids.length, 2);
  const before = projectRequirements(db, { baseUrl: base, dataDir: dir, vault }, pid).length;
  // one answered with a choice, one "not sure"
  await c.post(`/p/${pid}/clarify/${qids[0]}`, { answer: '0' });
  await c.post(`/p/${pid}/clarify/${qids[1]}`, { answer: 'unsure' });
  const after = projectRequirements(db, { baseUrl: base, dataDir: dir, vault }, pid);
  assert.equal(after.length, before + 1, 'only the answered question adds an approved criterion');
  const added = after.find((q) => q.source.kind === 'buyer_answer')!;
  assert.match(added.statement, /already taken\? The time is shown as taken and cannot be chosen/);
  assert.equal((await c.post(`/p/${pid}/clarify/${qids[0]}`, { answer: '1' })).status, 409, 'an answer is never overwritten');
  // changing an answer is a new version: the earlier answer stays on record, only the latest one becomes the criterion
  assert.equal((await c.post(`/p/${pid}/clarify/${qids[0]}/change`, {})).status, 303);
  let sv = await c.get(`/p/${pid}/requirements`);
  const reopened = [...sv.body.matchAll(/action="\/p\/[\w-]{16}\/clarify\/([\w-]{16})"/g)].map((m) => m[1]!).find((id) => !qids.includes(id))!;
  assert.ok(reopened, 'a new version of the question is open'); assert.match(sv.body, /Version 2\. Earlier answers:/);
  assert.equal(projectRequirements(db, { baseUrl: base, dataDir: dir, vault }, pid).length, before, 'while reopened, the old answer is no longer a criterion');
  await c.post(`/p/${pid}/clarify/${reopened}`, { answer: 'own', own: 'A message says the time is taken.' });
  const latest = projectRequirements(db, { baseUrl: base, dataDir: dir, vault }, pid).filter((q) => q.source.kind === 'buyer_answer');
  assert.equal(latest.length, 1); assert.match(latest[0]!.statement, /A message says the time is taken\./);
  sv = await c.get(`/p/${pid}/requirements`); assert.match(sv.body, /Version 2\. Earlier answers: The time is shown as taken/);
  // another workspace cannot answer or ask
  const other = await signup('Other', 'other@example.test'); await other.get('/');
  assert.notEqual((await other.post(`/p/${pid}/clarify/${qids[1]}`, { answer: '0' })).status, 303);
  assert.notEqual((await other.post(`/p/${pid}/clarify`, {})).status, 303);
  // step 3 shows each kind of access and what it unlocks; step 4 continues to step 5, which holds the only start button
  const s3 = await c.get(`/p/${pid}/setup/access`);
  assert.match(s3.body, /Step 3 of 5/); for (const t of ['Test environment', 'Dedicated test accounts', 'API specification', 'GitHub repository', 'Invite your developer']) assert.match(s3.body, new RegExp(t));
  const s4 = await c.get(`/p/${pid}/review`);
  assert.match(s4.body, /Step 4 of 5/); assert.doesNotMatch(s4.body, /action="\/p\/[\w-]{16}\/start"/); assert.match(s4.body, new RegExp(`href="/p/${pid}/run"`));
  const s5 = await c.get(`/p/${pid}/run`);
  assert.match(s5.body, /Step 5 of 5/); assert.match(s5.body, /3 approved/, 'two document requirements and one answered criterion');
  // the address is not approved for early access yet: no start button, and the reason is stated
  assert.doesNotMatch(s5.body, /action="\/p\/[\w-]{16}\/start"/);
  assert.match(s5.body, /waiting for approval during early access/);
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES ('http://127.0.0.1:9', 'synthetic', ?)").run(new Date().toISOString());
  assert.match((await c.get(`/p/${pid}/run`)).body, new RegExp(`action="/p/${pid}/start"`), 'once approved, step 5 holds the one start button');
});
