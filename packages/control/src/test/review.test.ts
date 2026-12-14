// AI-assisted review per item (directive 2026-12-13 §6): trusted provenance instead of id prefixes; per-finding and
// per-requirement decisions with reason and evidence; no bulk acknowledgement; partial review; reviewer assignment
// limited to one inspection and time; workspace consent; cross-tenant refusal; concurrent decisions; revoke; audit;
// a reviewer from the inspected workspace is recorded as not independent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReport, verify, type InspectionPlan, type Observations, type ScopeGrant } from '@tengvori/core';
import { openDb, newId, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { totpAt } from '../auth.js';
import { Vault } from '../vault.js';
import { memoryMailer } from '../mail.js';
import { aiCaseIdsOf, recordProvenance, refreshReviewState } from '../review.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-rev-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, vault: Vault.random(), mailer: memoryMailer() });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = ''; step = 0; secret = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string | string[]>) {
    const body = new URLSearchParams({ _csrf: this.csrf });
    for (const [k, v] of Object.entries(f)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
    const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') };
  }
  async enrol() {
    this.secret = (await this.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)![1]!;
    this.step = Math.floor(Date.now() / 30_000);
    assert.equal((await this.post('/account/mfa/enable', { secret: this.secret, code: totpAt(this.secret, this.step) })).status, 303);
  }
  async stepup() { await this.get('/review/stepup'); this.step++; return this.post('/review/stepup', { code: totpAt(this.secret, this.step), next: '/review' }); }
}
async function signup(email: string) { const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: email.split('@')[0]!, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); await c.get('/'); return c; }
const userId = (email: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
const orgOfUser = (email: string) => (db.prepare('SELECT org_id FROM memberships WHERE user_id = ?').get(userId(email)) as { org_id: string }).org_id;

// an inspection of `origin` for workspace `org`: R1 fails and R3 passes on AI-proposed checks K7/K8 (recorded provenance,
// ids without any AI prefix); R2 passes on "AI9", a check whose id looks AI-made but is not in the provenance record
function inspection(org: string, origin: string): { pid: string; jid: string } {
  const pid = newId(), planId = newId(), jid = newId(), gid = newId();
  const grant: ScopeGrant = { id: gid, version: 1, origins: [origin], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 20, maxMinutes: 5, publicAssets: false, expiresAt: new Date(Date.now() + 864e5).toISOString(), revoked: false };
  const req = (id: string, statement: string) => ({ id, statement, importance: 'important' as const, method: 'browser' as const, source: { kind: 'buyer' as const } });
  const plan = { schema: 'tengvori.plan/1', projectId: pid, revision: 1, websiteCheck: { enabled: false, viewports: [] }, syntheticValues: {},
    requirements: [req('R1', 'Booking shows the confirmation'), req('R2', 'Prices are shown'), req('R3', 'The basket page shows the item')],
    cases: [
      { id: 'K7', requirementIds: ['R1'], title: 'book', steps: [{ op: 'navigate', path: '/book' }], assertions: [{ kind: 'textPresent', text: 'Booked' }] },
      { id: 'AI9', requirementIds: ['R2'], title: 'prices', steps: [{ op: 'navigate', path: '/prices' }], assertions: [{ kind: 'textPresent', text: '$' }] },
      { id: 'K8', requirementIds: ['R3'], title: 'basket', steps: [{ op: 'navigate', path: '/basket' }], assertions: [{ kind: 'textPresent', text: 'Basket item' }] }] } as unknown as InspectionPlan;
  db.prepare(`INSERT INTO projects (id, org_id, name, purpose, url, origin, created_at) VALUES (?, ?, 'Shop', 'accept', ?, ?, ?)`).run(pid, org, origin + '/', origin, now());
  db.prepare(`INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, created_at) VALUES (?, 1, ?, ?, ?, 'test', ?)`).run(gid, org, pid, JSON.stringify(grant), now());
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES (?, ?, ?, 1, ?, 'd', ?)`).run(planId, org, pid, JSON.stringify(plan), now());
  recordProvenance(db, planId, plan.cases.filter((c) => c.id !== 'AI9'), 'proposal-1');
  const att = (caseId: string, ok: boolean, ev: string) => [1, 2].map((attempt) => ({ caseId, attempt, completed: true, consoleErrors: [], finalUrl: '/', finalStatus: 200, pageText: '…', assertions: [{ index: 0, observed: ok, detail: '', evidence: ev }] }));
  const obs = { jobId: jid, grantId: gid, grantVersion: 1, planDigest: 'sha256:test-plan', browser: 'chromium', startedAt: now(), finishedAt: now(), stopReason: 'completed', pages: [], cases: [...att('K7', false, 'E1'), ...att('AI9', true, 'E2'), ...att('K8', true, 'E3')], evidence: [], notVisited: [], blocked: [], thirdParty: [], requests: 0 } as unknown as Observations;
  const report = buildReport(plan, grant, obs, verify(plan, obs), { name: 'Shop', release: 'v1', example: false, assisted: { reviewed: false, aiCaseIds: aiCaseIdsOf(db, planId) } });
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, report_json, evidence_json) VALUES (?, ?, ?, ?, ?, 1, 'completed', ?, ?, ?, ?)`)
    .run(jid, org, pid, planId, gid, now(), now(), JSON.stringify(report), JSON.stringify(['E1', 'E2', 'E3'].map((id) => ({ id, file: `${id.toLowerCase()}.png`, sha256: 'x' }))));
  refreshReviewState(db, jid);
  return { pid, jid };
}
const state = (jid: string) => (db.prepare('SELECT review_state FROM jobs WHERE id = ?').get(jid) as { review_state: string | null }).review_state;

test('AI-assisted review: provenance, per-item decisions with evidence, partial review, assignment, consent, cross-tenant, concurrency, revoke, audit', async () => {
  const founder = await signup('founder@example.test'), buyer = await signup('buyer@example.test'), qa = await signup('qa@example.test'), other = await signup('other@example.test');
  db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES (?, ?)').run(userId('founder@example.test'), now());
  const { pid, jid } = inspection(orgOfUser('buyer@example.test'), 'https://shop.example.test');
  const otherJob = inspection(orgOfUser('other@example.test'), 'https://other.example.test');

  // provenance, not ids: K7/K8 are AI-proposed, "AI9" is not
  const stored = JSON.parse((db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string }).report_json);
  assert.deepEqual(stored.project.assisted.aiCaseIds, ['K7', 'K8']);
  assert.deepEqual(stored.requirements.map((r: { label: string }) => r.label), ['observed', 'verified', 'observed']);
  assert.ok(stored.findings.filter((f: { caseId?: string }) => f.caseId === 'K7').every((f: { confidence: string }) => f.confidence === 'ai_assisted'));
  assert.equal(state(jid), 'pending');
  const items = 2 + stored.findings.filter((f: { confidence: string }) => f.confidence === 'ai_assisted').length;
  const finding = stored.findings.find((f: { confidence: string }) => f.confidence === 'ai_assisted').id as string;

  // nobody without a role sees the review pages; the old bulk "Mark reviewed" route is gone
  assert.equal((await qa.get('/review')).status, 404);
  assert.equal((await qa.get(`/review/${jid}`)).status, 404);
  assert.equal((await founder.post(`/admin/reviews/${jid}`, {})).status, 404, 'no whole-report acknowledgement');

  // the reviewer needs two-step verification and a fresh code
  assert.equal((await founder.get(`/review/${jid}`)).location, '/account?tab=security&m=admin_mfa');
  await founder.enrol();
  assert.match((await founder.get(`/review/${jid}`)).location ?? '', /^\/review\/stepup\?next=/);
  assert.equal((await founder.stepup()).location, '/review');
  // the customer has not allowed reviewers yet
  assert.equal((await founder.get(`/review/${jid}`)).status, 403);
  await buyer.get('/account?tab=ai'); assert.equal((await buyer.post('/account/review-consent', { on: '1' })).status, 303);
  const page = await founder.get(`/review/${jid}`);
  assert.equal(page.status, 200); assert.match(page.body, /0 of \d+ item\(s\) have a final decision/); assert.match(page.body, /Draft: a Tengvori reviewer/);
  assert.doesNotMatch(page.body, /not independent/, 'the founder is not a member of this workspace');

  // a confirmation needs a reason and evidence of that item
  const decide = (c: Client, kind: string, id: string, decision: string, evidence: string[], previous = '', reason = 'Opened the evidence and compared it with the requirement.') =>
    c.post(`/review/${jid}/decide`, { kind, id, decision, reason, evidence, previous });
  assert.equal((await decide(founder, 'requirement', 'R1', 'confirmed', [])).status, 400, 'no evidence');
  assert.equal((await decide(founder, 'requirement', 'R1', 'confirmed', ['E3'])).status, 400, 'evidence of another item');
  assert.equal((await decide(founder, 'requirement', 'R1', 'confirmed', ['E1'], '', 'ok')).status, 400, 'reason too short');
  assert.equal((await decide(founder, 'requirement', 'R2', 'confirmed', ['E2'])).status, 404, 'a deterministic result is not reviewable');
  assert.equal((await decide(founder, 'requirement', 'R1', 'confirmed', ['E1'])).status, 303);
  assert.equal(state(jid), 'in_review');
  // partial review: only R1 changed; the rest are still observations
  let shown = (await buyer.get(`/p/${pid}/i/${jid}/report`)).body;
  assert.match(shown, /Confirmed by a reviewer/); assert.match(shown, /In review: a person has decided 1 of \d+/);
  assert.match(shown, /Observed by an AI-proposed check/);
  assert.doesNotMatch(shown, /Reviewed by a person/);
  // the decision is human evidence in the requirement-to-evidence record
  assert.match(shown, /How each promise was checked/); assert.match(shown, /person: review confirmed \(requirement R1\)/);

  // needs more evidence is not final
  assert.equal((await decide(founder, 'requirement', 'R3', 'needs_evidence', [])).status, 303);
  assert.equal(state(jid), 'in_review');

  // assignment: an existing account with two-step verification, for 1-7 days, one inspection only
  assert.equal((await founder.post(`/review/${jid}/assign`, { email: 'qa@example.test', days: '2' })).status, 400, 'needs two-step verification');
  await qa.enrol();
  assert.equal((await founder.post(`/review/${jid}/assign`, { email: 'qa@example.test', days: '8' })).status, 400);
  assert.equal((await founder.post(`/review/${jid}/assign`, { email: 'qa@example.test', days: '2' })).status, 303);
  assert.equal((await qa.stepup()).location, '/review');
  assert.match((await qa.get('/review')).body, new RegExp(jid));
  const qaPage = await qa.get(`/review/${jid}`); assert.equal(qaPage.status, 200); assert.doesNotMatch(qaPage.body, /Reviewer access/, 'a reviewer cannot assign others');
  assert.equal((await qa.get(`/review/${otherJob.jid}`)).status, 404, 'another workspace\'s inspection is invisible');
  assert.equal((await qa.get(`/p/${pid}`)).status, 404, 'no access to the workspace itself');
  assert.equal((await qa.get(`/review/${jid}/e/e1.png`)).status, 404, 'evidence only through the review (file absent in this test)');

  // concurrent decisions: the second reviewer must have seen the first one
  const r3 = (db.prepare(`SELECT id FROM review_decisions WHERE job_id = ? AND item_id = 'R3'`).get(jid) as { id: string }).id;
  assert.equal((await decide(qa, 'requirement', 'R3', 'rejected', [])).status, 409, 'stale: did not see the founder\'s decision');
  assert.equal((await decide(qa, 'requirement', 'R3', 'rejected', [], r3, 'The basket page shows a placeholder, not the stored item.')).status, 303);
  assert.equal((await decide(qa, 'finding', finding, 'rejected', [], '', 'The failure came from a slow page, not the booking flow.')).status, 303);
  shown = (await buyer.get(`/p/${pid}/i/${jid}/report`)).body;
  assert.match(shown, /A reviewer rejected the AI-assisted finding/);
  assert.match(shown, /Rejected by a reviewer/);

  // every item decided → reviewed (and only then)
  const left = items - 3;
  for (const f of stored.findings.filter((x: { confidence: string; id: string }) => x.confidence === 'ai_assisted' && x.id !== finding).slice(0, left))
    assert.equal((await decide(qa, 'finding', f.id, 'confirmed', f.evidence.slice(0, 1))).status, 303);
  assert.equal(state(jid), 'reviewed');
  assert.match((await buyer.get(`/p/${pid}/i/${jid}/report`)).body, /Reviewed by a person/);

  // revoke and consent withdrawal end access
  const aid = (db.prepare('SELECT id FROM review_assignments WHERE job_id = ?').get(jid) as { id: string }).id;
  assert.equal((await founder.post(`/review/${jid}/assign/${aid}/revoke`, {})).status, 303);
  assert.equal((await qa.get(`/review/${jid}`)).status, 404);
  assert.equal((await founder.post(`/review/${jid}/assign`, { email: 'qa@example.test', days: '1' })).status, 303);
  assert.equal((await qa.get(`/review/${jid}`)).status, 200);
  // an assignment ends by itself at its expiry (phase 2): simulated by moving the expiry into the past
  db.prepare("UPDATE review_assignments SET expires_at = ? WHERE job_id = ? AND revoked_at IS NULL").run(new Date(Date.now() - 1000).toISOString(), jid);
  assert.equal((await qa.get(`/review/${jid}`)).status, 404, 'an expired assignment gives no access');
  assert.equal((await founder.post(`/review/${jid}/assign`, { email: 'qa@example.test', days: '1' })).status, 303);
  assert.equal((await qa.get(`/review/${jid}`)).status, 200);
  await buyer.get('/account?tab=ai'); await buyer.post('/account/review-consent', { on: '0' });
  assert.equal((await qa.get(`/review/${jid}`)).status, 404, 'withdrawn consent ends assignments');
  assert.equal((await founder.get(`/review/${jid}`)).status, 403);

  // audit: openings, decisions, assignments, revocations
  const acts = (db.prepare('SELECT action FROM audit WHERE action LIKE ?').all('review.%') as { action: string }[]).map((x) => x.action);
  for (const a of ['review.opened', 'review.confirmed', 'review.rejected', 'review.needs_evidence', 'review.assigned', 'review.revoked', 'review.consent.given', 'review.consent.withdrawn', 'review.stepup']) assert.ok(acts.includes(a), a);

  // the founder reviewing their own workspace's (synthetic) inspection is recorded as not independent
  const own = inspection(orgOfUser('founder@example.test'), 'https://own.example.test');
  db.prepare(`INSERT INTO approved_targets (origin, kind, note, approved_by, approved_at) VALUES ('https://own.example.test', 'synthetic', 'test', ?, ?)`).run(userId('founder@example.test'), now());
  assert.match((await founder.get(`/review/${own.jid}`)).body, /recorded as not independent/);
  assert.equal((await founder.post(`/review/${own.jid}/decide`, { kind: 'requirement', id: 'R1', decision: 'confirmed', reason: 'Checked the booking screenshot myself.', evidence: 'E1', previous: '' })).status, 303);
  assert.equal((db.prepare(`SELECT independent FROM review_decisions WHERE job_id = ?`).get(own.jid) as { independent: number }).independent, 0);
  void other;
});
