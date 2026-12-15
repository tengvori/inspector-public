// Worker API: the browser worker runs in an isolated container without database access. It leases work, reports
// progress, uploads evidence and hands raw observations back over this API with a machine token. Verdicts and reports
// are computed here, in the control plane. Not exposed through nginx (location /internal/ is denied there).
import type { IncomingMessage } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { buildReport, verify, type InspectionPlan, type Observations, type ReportModel, type ScopeGrant } from '@tengvori/core';
import { type Db, event, executionPaused, finishJob, heartbeat, leaseJob, targetApproval } from './db.js';
import { safeEqual, sha256 } from './auth.js';
import { authEligible, jobCredentials } from './handover.js';
import { jobApiAuth } from './apiaccess.js';
import { aiFeature, type AiRuntime } from './aiops.js';
import { explainFindings } from '@tengvori/ai';
import { buildInventory } from '@tengvori/agent';
import { githubApp, jobSourceAccess, type GitHubApp } from './github.js';
import type { Vault } from './vault.js';
import { HttpError, readBody, type Reply } from './web.js';
import { deliver, type Mailer } from './mail.js';
import { branded } from './mailtpl.js';
import { aiCaseIdsOf, refreshReviewState } from './review.js';
import { chargeStillValid } from './billing.js';
import { evidenceRecord, storeEvidence } from './capture.js';

const json = (status: number, body: unknown): Reply => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });

export interface InternalConfig { workerToken?: string; dataDir: string; baseUrl: string; mailer?: Mailer; targetPolicy?: 'approved' | 'open'; vault?: Vault; github?: GitHubApp; brokerToken?: string }

/** Shared-host gate (execution isolation report): with policy 'approved' only origins a platform admin approved run. */
export const targetAllowed = (db: Db, cfg: { targetPolicy?: 'approved' | 'open' }, origin: string) => cfg.targetPolicy === 'open' || !!targetApproval(db, origin);

/** Egress broker: the destinations a live job may reach, or null. Checked on every new connection (cached briefly). */
export function brokerPolicy(db: Db, cfg: InternalConfig, jobId: string, jobToken: string, at = Date.now()) {
  const j = db.prepare(`SELECT j.state, j.lease_until, j.job_token_hash, j.cancel_requested, p.origin, g.grant_json, g.revoked_at, pl.plan_json FROM jobs j JOIN projects p ON p.id = j.project_id
    JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?`).get(jobId) as { state: string; lease_until: number | null; job_token_hash: string | null; cancel_requested: number; origin: string; grant_json: string; revoked_at: string | null; plan_json: string } | undefined;
  if (!j || j.state !== 'running' || !j.lease_until || j.lease_until < at || !j.job_token_hash || !safeEqual(sha256(jobToken), j.job_token_hash)) return null;
  if (j.cancel_requested || j.revoked_at || executionPaused(db) || !targetAllowed(db, cfg, j.origin)) return null;
  const grant = JSON.parse(j.grant_json) as ScopeGrant, plan = JSON.parse(j.plan_json) as InspectionPlan;
  const expires = Date.parse(grant.expiresAt); if (!(expires > at)) return null;
  const hosts: string[] = [];
  if (plan.source?.repos.length) { const app = githubApp(db, cfg); hosts.push(`${new URL(app?.apiBase ?? 'https://api.github.com').hostname}:443`); }
  return { origins: [...grant.origins, ...(grant.assetOrigins ?? [])], publicAssets: !!grant.publicAssets, hosts, until: Math.min(expires, j.lease_until), maxBytes: 512 * 1024 * 1024 };
}

export async function handleInternal(db: Db, cfg: InternalConfig, req: IncomingMessage, url: URL): Promise<Reply | null> {
  if (url.pathname === '/internal/broker/authorize') {
    const auth = String(req.headers.authorization ?? '');
    if (!cfg.brokerToken || !auth.startsWith('Bearer ') || !safeEqual(auth.slice(7), cfg.brokerToken)) throw new HttpError(401, 'Bad broker token.');
    const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { jobId?: unknown; jobToken?: unknown };
    return json(200, { policy: typeof b.jobId === 'string' && typeof b.jobToken === 'string' ? brokerPolicy(db, cfg, b.jobId, b.jobToken) : null });
  }
  if (!url.pathname.startsWith('/internal/worker/')) return null;
  if (!cfg.workerToken) throw new HttpError(404, 'Not configured.');
  const auth = String(req.headers.authorization ?? '');
  if (!auth.startsWith('Bearer ') || !safeEqual(auth.slice(7), cfg.workerToken)) throw new HttpError(401, 'Bad worker token.');
  const worker = String(req.headers['x-worker-id'] ?? '').slice(0, 60) || 'remote';
  if (req.method !== 'POST') throw new HttpError(405, 'POST only.');
  const op = url.pathname.slice('/internal/worker/'.length);
  if (op === 'evidence') {
    const job = url.searchParams.get('job') ?? '', file = url.searchParams.get('file') ?? '';
    if (!/^[\w-]{16}$/.test(job) || !/^[\w.-]{1,80}\.png$/.test(file)) throw new HttpError(400, 'bad evidence name');
    if (!owns(db, job, worker, req)) throw new HttpError(409, 'not your job');
    const buf = await readBody(req, 6 * 1024 * 1024);
    if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new HttpError(400, 'not a PNG');
    // bounded capture (C24): stored only within the inspection's evidence allowance; 413 = not kept, the run continues
    let kept: boolean;
    try { kept = storeEvidence(db, cfg.dataDir, job, file, buf); }
    // run 3 (P0): the write failed (disk full, I/O); any earlier version of this file is kept and the run goes on
    catch (e) { console.error(new Date().toISOString(), 'evidence write', job, file, (e as Error).message); return json(507, { kept: false, reason: 'evidence could not be written' }); }
    if (!kept) return json(413, { kept: false, reason: 'evidence allowance full' });
    return json(200, { sha256: createHash('sha256').update(buf).digest('hex') });
  }
  const body = JSON.parse((await readBody(req, 8 * 1024 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
  if (op === 'lease') {
    for (;;) {
      const l = leaseJob(db, worker); if (!l) return json(200, { job: null });
      const j = db.prepare(`SELECT j.id, j.entitlement_id, p.id AS pid, p.url, p.origin, g.grant_json, g.revoked_at, pl.plan_json FROM jobs j JOIN projects p ON p.id = j.project_id JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?`).get(l.id) as { id: string; entitlement_id: string | null; pid: string; url: string; origin: string; grant_json: string; revoked_at: string | null; plan_json: string };
      if (!targetAllowed(db, cfg, j.origin)) { finishJob(db, j.id, worker, 'failed', 'this address is not approved for inspection yet'); continue; }
      // the paid entitlement is checked again when the work starts (refunded or revoked since it was queued: not run)
      if (!chargeStillValid(db, j.entitlement_id)) { finishJob(db, j.id, worker, 'cancelled', 'the paid plan for this inspection ended before it started'); continue; }
      const plan = JSON.parse(j.plan_json) as InspectionPlan;
      if (plan.access?.length && !authEligible(db, cfg, j.origin)) { finishJob(db, j.id, worker, 'failed', 'signed-in checks are not open for this address yet'); continue; }
      // test-account secrets go to this job's worker only, over the internal network, protected by the job token
      const credentials = plan.access?.length ? jobCredentials(db, cfg, j.pid, plan.access.map((a) => a.role)) : [];
      const apiAuth = plan.api?.checks.some((ch) => ch.needsCredential) && authEligible(db, cfg, j.origin) ? jobApiAuth(db, cfg, j.pid) : null;
      let sourceUnavailable: string | undefined;
      const sourceAccess = plan.source?.repos.length ? await jobSourceAccess(db, githubApp(db, cfg), j.pid).catch((e) => { sourceUnavailable = String((e as Error).message).slice(0, 160); return null; }) : null;
      const grant = JSON.parse(j.grant_json) as ScopeGrant; if (j.revoked_at) grant.revoked = true;
      // job-scoped credential: every later call for this job must carry it; it dies with the lease
      const jobToken = randomBytes(32).toString('base64url');
      db.prepare('UPDATE jobs SET job_token_hash = ? WHERE id = ?').run(sha256(jobToken), j.id);
      return json(200, { job: { id: j.id, url: j.url, grant, plan, jobToken, ...(credentials.length ? { credentials } : {}), ...(apiAuth ? { apiAuth } : {}), ...(sourceAccess ? { sourceAccess } : {}), ...(sourceUnavailable ? { sourceUnavailable } : {}) } });
    }
  }
  const jobId = String(body.jobId ?? '');
  if (!/^[\w-]{16}$/.test(jobId) || !owns(db, jobId, worker, req)) throw new HttpError(409, 'not your job');
  if (op === 'heartbeat') {
    const ok = heartbeat(db, jobId, worker);
    const r = db.prepare('SELECT j.cancel_requested, g.revoked_at FROM jobs j JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version WHERE j.id = ?').get(jobId) as { cancel_requested: number; revoked_at: string | null };
    return json(200, { ok, stop: !ok || !!r.cancel_requested || !!r.revoked_at || executionPaused(db) });
  }
  if (op === 'event') { event(db, jobId, 'progress', String(body.text ?? '').slice(0, 300)); return json(200, { ok: true }); }
  if (op === 'fail') { finishJob(db, jobId, worker, 'failed', String(body.reason ?? 'worker error').slice(0, 200)); return json(200, { ok: true }); }
  if (op === 'finish') {
    if (body.metrics && typeof body.metrics === 'object') db.prepare('UPDATE jobs SET metrics_json = ? WHERE id = ?').run(JSON.stringify({ ...body.metrics, ...hostCgroup(String((body.metrics as { host?: unknown }).host ?? '')) }).slice(0, 4000), jobId);
    try { completeJob(db, cfg, jobId, worker, body.observations as Observations); }
    catch (e) {
      if (e instanceof HttpError) throw e;
      // the report could not be built (phase 1.6): the job fails now and the unused credit comes back through the hook
      console.error(new Date().toISOString(), 'report', jobId, e);
      finishJob(db, jobId, worker, 'failed', `the report could not be built: ${String((e as Error).message).split(/\r?\n/)[0]!.slice(0, 140)}`);
      return json(200, { ok: false });
    }
    return json(200, { ok: true });
  }
  throw new HttpError(404, 'unknown operation');
}

/** CPU and peak memory of the worker container from its cgroup on this host (world-readable; one container per job). */
function hostCgroup(host: string): { cpuSeconds: number | null; memoryPeakBytes: number | null } {
  const none = { cpuSeconds: null, memoryPeakBytes: null };
  if (!/^[0-9a-f]{12}$/.test(host)) return none;
  try {
    const dir = '/sys/fs/cgroup/system.slice', scope = readdirSync(dir).find((d) => d.startsWith(`docker-${host}`) && d.endsWith('.scope'));
    if (!scope) return none;
    const usec = readFileSync(join(dir, scope, 'cpu.stat'), 'utf8').match(/^usage_usec (\d+)/m)?.[1];
    const peak = readFileSync(join(dir, scope, 'memory.peak'), 'utf8').trim();
    return { cpuSeconds: usec ? Math.round(Number(usec) / 1e4) / 100 : null, memoryPeakBytes: /^\d+$/.test(peak) ? Number(peak) : null };
  } catch { return none; }
}

const owns = (db: Db, job: string, worker: string, req: IncomingMessage) => {
  // fencing: an expired lease can no longer act, even if no other worker has taken the job yet
  const r = db.prepare(`SELECT job_token_hash FROM jobs WHERE id = ? AND lease_owner = ? AND state = 'running' AND lease_until >= ?`).get(job, worker, Date.now()) as { job_token_hash: string | null } | undefined;
  return !!r && !!r.job_token_hash && safeEqual(sha256(String(req.headers['x-job-token'] ?? '')), r.job_token_hash);
};

/** Verify observations and store the report (shared by the in-process and the remote worker). */
export function completeJob(db: Db, cfg: { baseUrl: string; dataDir?: string; mailer?: Mailer; ai?: AiRuntime | null }, jobId: string, worker: string, obs: Observations) {
  const items = obs.evidence.map((e) => ({ id: e.id, file: e.file, sha256: e.sha256, ...(e.gap ? { gap: e.gap } : {}) }));
  const evidence = cfg.dataDir ? evidenceRecord(db, cfg.dataDir, jobId, items, jobId) : items;
  const j = db.prepare(`SELECT j.id, j.retest_of, j.created_by, p.id AS pid, p.name, g.grant_json, pl.plan_json, j.plan_id FROM jobs j JOIN projects p ON p.id = j.project_id JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?`).get(jobId) as
    { id: string; retest_of: string | null; created_by: string | null; pid: string; name: string; grant_json: string; plan_json: string; plan_id: string };
  const plan = JSON.parse(j.plan_json) as InspectionPlan; const grant = JSON.parse(j.grant_json) as ScopeGrant;
  if (!obs || obs.jobId !== jobId || obs.grantId !== grant.id || obs.grantVersion !== grant.version) throw new HttpError(400, 'observations do not belong to this job');
  // a browser phase of an AI-assisted inspection: its raw observations go to the parent's orchestrator, which verifies and
  // reports once for the whole inspection (no report, no mail, never charged here)
  const parent = (db.prepare('SELECT parent_job_id FROM jobs WHERE id = ?').get(jobId) as { parent_job_id: string | null }).parent_job_id;
  if (parent) {
    const st = obs.stopReason === 'completed' ? 'completed' : obs.stopReason === 'stopped by user' ? 'cancelled' : 'partial';
    if (finishJob(db, jobId, worker, st, obs.stopReason, undefined, evidence)) db.prepare('UPDATE jobs SET obs_json = ? WHERE id = ?').run(JSON.stringify(obs), jobId);
    return;
  }
  // retest history: compare with the previous inspection of this project that produced a report
  const prevRow = db.prepare(`SELECT report_json FROM jobs WHERE project_id = ? AND id != ? AND report_json IS NOT NULL ORDER BY finished_at DESC LIMIT 1`).get(j.pid, jobId) as { report_json: string } | undefined;
  const previous = prevRow ? JSON.parse(prevRow.report_json) as ReportModel : null;
  // AI-proposed checks (server-side provenance, never a check's id) make this an AI-assisted pilot inspection: a draft whose
  // AI-assisted items a person decides one by one; never an automatic recommendation
  const aiCaseIds = aiCaseIdsOf(db, j.plan_id).filter((id) => plan.cases.some((c) => c.id === id));
  const assisted = aiCaseIds.length > 0;
  const report = buildReport(plan, grant, obs, verify(plan, obs), { name: j.name, release: j.retest_of ? 'Retest' : (plan.access?.length ? 'Website and signed-in check' : 'Website check'), example: false, ...(assisted ? { assisted: { reviewed: false, aiCaseIds } } : {}) }, previous);
  const state = obs.stopReason === 'completed' ? 'completed' : obs.stopReason === 'stopped by user' ? 'cancelled' : 'partial';
  if (!finishJob(db, jobId, worker, state, obs.stopReason, report, evidence)) return;
  if (assisted) refreshReviewState(db, jobId);
  // what this inspection saw (paths, controls, readable text) for AI planning; expires with the evidence
  try { const inv = JSON.stringify(buildInventory(obs.pages, (obs.signIns ?? []).filter((s) => s.outcome === 'signed_in').map((s) => s.role), {})); if (inv.length < 200_000) db.prepare('UPDATE jobs SET inventory_json = ? WHERE id = ?').run(inv, jobId); } catch { /* not needed for the report */ }
  // optional plain-language notes by AI, only with the workspace's consent; they are added beside the verdicts
  void explainLater(db, cfg.ai, jobId, report);
  const to = j.created_by ? db.prepare('SELECT email FROM users WHERE id = ? AND email_verified_at IS NOT NULL').get(j.created_by) as { email: string } | undefined : undefined;
  if (to && state !== 'cancelled') void deliver(db, cfg.mailer, assisted
    ? branded({ kind: 'report', to: to.email, subject: 'Your AI-assisted inspection draft is ready', preheader: 'A person reviews AI-assisted results before they are final.', heading: 'Your AI-assisted inspection draft is ready.', paragraphs: ['This inspection used checks proposed by AI. A Tengvori reviewer checks the results before they are final; until then, failures are shown as observations, not confirmed defects.', 'AI-assisted inspection — human review required. It may not identify every issue.'], cta: { label: 'Open draft report', url: `${cfg.baseUrl}/p/${j.pid}/i/${j.id}` }, footer: 'Workspace notification' })
    : branded({ kind: 'report', to: to.email, subject: 'Your inspection report is ready', preheader: 'Review the verified findings, missing evidence and next steps.', heading: 'Your inspection report is ready.', paragraphs: ['Review the verified findings, missing evidence and next steps in your workspace.'], cta: { label: 'Open report', url: `${cfg.baseUrl}/p/${j.pid}/i/${j.id}` }, footer: 'Workspace notification' }));
}

/** AI explanations for a finished report: workspace consent and the AI switch required; failures leave the report as is. */
async function explainLater(db: Db, ai: AiRuntime | null | undefined, jobId: string, report: ReportModel) {
  try {
    const row = db.prepare('SELECT j.org_id, s.ai_consent_at FROM jobs j LEFT JOIN org_settings s ON s.org_id = j.org_id WHERE j.id = ?').get(jobId) as { org_id: string; ai_consent_at: string | null };
    const issues = report.findings.filter((f) => f.severity !== 'info');
    if (!ai || !aiFeature(db, 'explain') || !row.ai_consent_at || !issues.length) return;
    const { notes } = await explainFindings({ gateway: ai.gateway, orgId: row.org_id, jobId, model: ai.routes.explain_findings }, issues);
    if (!Object.keys(notes).length) return;
    const cur = JSON.parse((db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jobId) as { report_json: string }).report_json) as ReportModel;
    db.prepare('UPDATE jobs SET report_json = ? WHERE id = ?').run(JSON.stringify({ ...cur, aiNotes: notes }), jobId);
  } catch (e) { console.error(new Date().toISOString(), 'explain', jobId, String((e as Error).message).slice(0, 120)); }
}
