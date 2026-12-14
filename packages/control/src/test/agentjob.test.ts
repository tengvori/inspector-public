// AI-assisted inspection in the customer job pipeline (product completion phase 1 §2), scripted model, no provider.
// The autonomous agent runs as a customer job: buyer-approved requirements and grant only, budgets through the gateway,
// browser phases in-process (tests) or as child jobs for the isolated worker (production path), an AI-assisted draft
// report that needs a person's review, and code's own scope check. Everything is off by default.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockProvider } from '@tengvori/ai';
import { remoteOnce } from '@tengvori/worker';
import { passiveGrant, type InspectionPlan, type ReportModel, type Requirement } from '@tengvori/core';
import { openDb, leaseJob, setSetting, type Db } from '../db.js';
import { createApp, startJob } from '../app.js';
import { workOnce } from '../worker.js';
import { aiRuntime, setAiFeatures } from '../aiops.js';
import { grantPilot } from '../billing.js';
import { agentBlocked, orchestrateOnce, scopeViolations } from '../agentjob.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-agentjob-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
const R1: Requirement = { id: 'R1', statement: 'The pricing page shows the price of a check-up.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' };
const R2: Requirement = { id: 'R2', statement: 'The team page lists the dentists.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' };
// the scripted model: understands the site, compiles nothing extra, plans one passing and one failing check; tries once to
// plan a check for a requirement the buyer never approved (the planner and code must drop it)
const mock = new MockProvider((req) => {
  if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'dental clinic', summary: 'booking site', actors: ['patient'], entities: ['appointment'], journeys: [], invariants: [], questions: [], confidence: 'medium' });
  if (/atomic, observable obligations/.test(req.system)) return JSON.stringify({ requirements: [] });
  if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [
    { id: 'C1', requirementIds: ['R1'], title: 'price on pricing page', steps: [{ op: 'navigate', path: '/pricing' }], assertions: [{ kind: 'textPresent', text: 'Check-up' }] },
    { id: 'C2', requirementIds: ['R2'], title: 'team page lists dentists', steps: [{ op: 'navigate', path: '/team' }], assertions: [{ kind: 'httpOk' }, { kind: 'textPresent', text: 'dentists' }] },
    { id: 'C3', requirementIds: ['X9'], title: 'unapproved', steps: [{ op: 'navigate', path: '/about' }], assertions: [{ kind: 'httpOk' }] }] });
  if (/review one failed browser test/.test(req.system)) return JSON.stringify({ verdict: 'defect', reason: 'contradicts_requirement', evidence: ['final page'], why: 'the team page does not load' });
  return '{}';
});
let pid = '', orgId = '', userId = '';
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43), ai: aiRuntime(db, mock) });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
  const at = new Date().toISOString();
  userId = 'u1'; orgId = 'o1'; pid = 'p'.repeat(16);
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at) VALUES (?, 'b@example.test', 'B', 'x', ?, ?)").run(userId, at, at);
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES (?, 'Org', ?)").run(orgId, at);
  db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(orgId, userId, at);
  db.prepare("INSERT INTO projects (id, org_id, name, purpose, url, origin, created_at) VALUES (?, ?, 'Clinic', 'accept', ?, ?, ?)").run(pid, orgId, fx.origin + '/', fx.origin, at);
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const grant = () => ({ ...passiveGrant('G-a', fx.origin, 30, { maxPages: 8, maxMinutes: 5, maxSteps: 60 }), allowLoopback: true });
const start = () => startJob(db, { id: pid, org_id: orgId, origin: fx.origin }, grant(), userId, null, [R1, R2], { access: [], requirements: [] }, { mode: 'agent' });
const insertGrant = () => { const g = grant(); db.prepare("INSERT OR REPLACE INTO scope_grants (id, version, project_id, org_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, 'owner and scope confirmed', ?, ?)").run(g.id, g.version, pid, orgId, JSON.stringify(g), userId, new Date().toISOString()); };

test('off by default: no flag, no consent or no paid plan blocks it, with the reason', () => {
  const ai = aiRuntime(db, mock);
  assert.match(agentBlocked(db, ai, orgId, pid)!, /switched off/);
  setSetting(db, 'ai_enabled', '1', 'admin'); setAiFeatures(db, 'admin', { adaptive: true, plan: true });
  assert.match(agentBlocked(db, ai, orgId, pid)!, /not allowed AI processing/);
  db.prepare('INSERT INTO org_settings (org_id, ai_consent_at) VALUES (?, ?) ON CONFLICT(org_id) DO UPDATE SET ai_consent_at = excluded.ai_consent_at').run(orgId, new Date().toISOString());
  assert.match(agentBlocked(db, ai, orgId, pid)!, /paid inspections/);
  grantPilot(db, orgId, 'delivery', 'admin', { credits: 5 });
  assert.equal(agentBlocked(db, ai, orgId, pid), null);
  assert.equal(agentBlocked(db, null, orgId, pid), 'AI is not configured on this installation');
});

test('in-process: the agent runs inside the approved scope, the report is an AI-assisted draft for human review', async () => {
  insertGrant();
  const id = start();
  assert.equal((db.prepare('SELECT mode FROM jobs WHERE id = ?').get(id) as { mode: string }).mode, 'agent');
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base, ai: aiRuntime(db, mock) }, 'w1'), true);
  const j = db.prepare('SELECT state, stop_reason, report_json, agent_json, plan_id, approved_plan_id, review_state, evidence_json FROM jobs WHERE id = ?').get(id) as Record<string, string>;
  assert.ok(['completed', 'partial'].includes(j.state!), `${j.state}: ${j.stop_reason}`);
  const r = JSON.parse(j.report_json!) as ReportModel;
  const st = (rid: string) => r.requirements.find((x) => x.id === rid)?.status;
  assert.equal(st('R1'), 'PASS'); assert.equal(st('R2'), 'FAIL');
  assert.equal(r.decision.state, 'assisted_review', 'no automatic recommendation for an AI-assisted report');
  assert.equal(j.review_state, 'pending', 'a person must review the AI-proposed items');
  assert.notEqual(j.plan_id, j.approved_plan_id, 'the executed plan is a revision of its own; the approved plan is kept');
  const executed = JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE id = ?').get(j.plan_id!) as { plan_json: string }).plan_json) as InspectionPlan;
  assert.ok(executed.cases.every((c) => c.requirementIds.every((x) => ['R1', 'R2'].includes(x))), 'the unapproved requirement X9 never ran');
  assert.ok((db.prepare(`SELECT COUNT(*) n FROM provenance WHERE plan_id = ? AND source = 'ai'`).get(j.plan_id!) as { n: number }).n >= 2, 'server-side provenance: AI');
  const agent = JSON.parse(j.agent_json!) as { modelCalls: number; costMicros: number };
  assert.ok(agent.modelCalls >= 2);
  assert.ok((db.prepare('SELECT COUNT(*) n FROM ai_usage WHERE job_id = ?').get(id) as { n: number }).n >= 2, 'every model call went through the gateway ledger');
  const ev = JSON.parse(j.evidence_json!) as { id: string; file: string }[];
  assert.ok(ev.length && ev.every((e) => /^P\d+E\d+$/.test(e.id) && existsSync(join(dir, 'evidence', id, e.file))), 'phase-prefixed evidence, every file present');
  assert.equal(new Set(ev.map((e) => e.id)).size, ev.length, 'evidence ids are unique across phases');
});

test('production path: browser phases are child jobs leased by the isolated worker; children are never charged or reported', async () => {
  insertGrant();
  const id = start();
  let done = false;
  const orch = orchestrateOnce(db, aiRuntime(db, mock), { dataDir: dir }, 'orchestrator', leaseJob).then((x) => { done = true; return x; });
  // the remote worker leases only browser jobs (never the 'agent' job itself)
  let children = 0;
  while (!done) { if (await remoteOnce({ control: base, token: 'w'.repeat(43), workerId: 'remote-1' })) children++; else await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(await orch, true);
  assert.ok(children >= 2, `discovery and execution ran on the worker (${children})`);
  const kids = db.prepare('SELECT state, report_json, obs_json, entitlement_id, mode FROM jobs WHERE parent_job_id = ?').all(id) as { state: string; report_json: string | null; obs_json: string | null; entitlement_id: string | null; mode: string }[];
  assert.ok(kids.length >= 2 && kids.every((k) => k.report_json === null && k.obs_json && k.entitlement_id === null && k.mode === 'approved'));
  const j = db.prepare('SELECT state, report_json FROM jobs WHERE id = ?').get(id) as { state: string; report_json: string };
  assert.ok(['completed', 'partial'].includes(j.state));
  assert.equal((JSON.parse(j.report_json) as ReportModel).requirements.find((x) => x.id === 'R2')?.status, 'FAIL');
  assert.ok(readdirSync(join(dir, 'evidence', id)).some((f) => /^P\d+E\d+-/.test(f)), 'child evidence moved to the parent');
});

test('an exhausted AI budget degrades to an honest report: nothing decided by AI, no crash, no charge beyond the run', async () => {
  insertGrant();
  db.prepare('UPDATE org_settings SET ai_budget_micros = 1 WHERE org_id = ?').run(orgId);
  const id = start();
  await workOnce(db, { dataDir: dir, baseUrl: base, ai: aiRuntime(db, mock) }, 'w1');
  const j = db.prepare('SELECT state, report_json FROM jobs WHERE id = ?').get(id) as { state: string; report_json: string };
  assert.ok(['completed', 'partial'].includes(j.state));
  const r = JSON.parse(j.report_json) as ReportModel;
  assert.ok(['R1', 'R2'].every((x) => !['PASS', 'FAIL'].includes(r.requirements.find((q) => q.id === x)!.status)), 'no check, no verdict');
  assert.ok((db.prepare(`SELECT COUNT(*) n FROM job_events WHERE job_id = ? AND text LIKE '%budget%'`).get(id) as { n: number }).n >= 1, 'the budget stop is visible in the progress log');
  db.prepare('UPDATE org_settings SET ai_budget_micros = NULL WHERE org_id = ?').run(orgId);
});

test('switched off again: queued AI-assisted inspections fail with the reason instead of running', async () => {
  insertGrant();
  const id = start();
  setAiFeatures(db, 'admin', { adaptive: false });
  await workOnce(db, { dataDir: dir, baseUrl: base, ai: aiRuntime(db, mock) }, 'w1');
  const j = db.prepare('SELECT state, stop_reason FROM jobs WHERE id = ?').get(id) as { state: string; stop_reason: string };
  assert.equal(j.state, 'failed'); assert.match(j.stop_reason, /switched off/);
  assert.equal(await orchestrateOnce(db, aiRuntime(db, mock), { dataDir: dir }, 'o', leaseJob), false, 'the orchestrator does nothing while off');
  setAiFeatures(db, 'admin', { adaptive: true });
});

test('scope check: a plan touching an unapproved requirement or role, or a changed grant, is a violation', () => {
  const approved = { requirements: [R1], cases: [], access: [{ role: 'patient' }] } as unknown as InspectionPlan;
  const g = grant();
  assert.deepEqual(scopeViolations(approved, g, { requirements: [R1], cases: [{ id: 'A', requirementIds: ['R1'] }] } as unknown as InspectionPlan, g), []);
  const v = scopeViolations(approved, g, { requirements: [R1, R2], cases: [{ id: 'A', requirementIds: ['R2'], role: 'admin' }] } as unknown as InspectionPlan, { ...g, maxPages: 99 });
  assert.equal(v.length, 4, v.join(' | '));
});
