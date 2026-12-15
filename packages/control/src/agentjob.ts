// AI-assisted adaptive inspection in the product (product completion phase 1 §2). Disabled by default.
//
// The autonomous agent (packages/agent inspect()) has so far run only in evaluation scripts. Here it runs inside the
// customer job pipeline, under the same controls as every other inspection:
//   - it starts only from a buyer-confirmed scope grant and the buyer's approved requirements and obligations; the agent
//     plans checks for those requirements only and never receives a wider grant (writes and controls come from the grant);
//   - every browser phase is an ordinary job run: in production a child job leased by the isolated worker through the
//     egress broker (never charged, never mailed, raw observations kept for the parent); in-process for tests;
//   - every model call goes through the AI gateway with the platform and workspace budgets (plus the paid plan's own AI
//     allowance) and needs the workspace's AI consent;
//   - after the agent finishes, code checks the executed plan against the approved scope (requirements and grant); a
//     violation fails the inspection instead of reporting it;
//   - the report is an AI-assisted draft: every AI-proposed check is decided by a person (review.ts) before it is final,
//     disputed failures stay under review, and there is no automatic acceptance recommendation.
// Feature flags (aiops.ts): 'adaptive' and 'plan' to run at all; 'review' for the agent's evidence review; all off.
import { join } from 'node:path';
import { cpSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { buildReport, digest, type InspectionPlan, type Observations, type ScopeGrant } from '@tengvori/core';
import { inspect, type AgentResult } from '@tengvori/agent';
import { runJob } from '@tengvori/worker';
import { type Db, event, executionPaused, finishJob, newId, now, tx } from './db.js';
import { aiFeature, type AiRuntime } from './aiops.js';
import { currentPlan, inGrace, restoreUnusedCredit } from './billing.js';
import { recordProvenance, refreshReviewState } from './review.js';
import { jobCredentials } from './handover.js';
import { jobApiAuth } from './apiaccess.js';
import { evidenceRecord, reserveEvidence } from './capture.js';

export type RunPhase = (plan: InspectionPlan, label: string) => Promise<Observations>;

/** Why an AI-assisted inspection cannot start for this project now (null = it can). Checked at start and again at run. */
export function agentBlocked(db: Db, ai: AiRuntime | null | undefined, orgId: string, projectId: string): string | null {
  if (!ai) return 'AI is not configured on this installation';
  if (!aiFeature(db, 'adaptive') || !aiFeature(db, 'plan')) return 'AI-assisted inspection is switched off';
  const consent = (db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(orgId) as { ai_consent_at: string | null } | undefined)?.ai_consent_at;
  if (!consent) return 'this workspace has not allowed AI processing (Settings → AI)';
  if (inGrace(db, orgId)) return 'a payment is due; AI-assisted work waits until it is settled';
  const { product, entitlement } = currentPlan(db, orgId, Date.now(), projectId);
  if (!entitlement || product.limits.aiTokens <= 0) return 'AI-assisted inspection is part of the paid inspections';
  return null;
}

/** Evidence of one phase gets a phase prefix (ids and files), so the phases of one inspection never collide. */
export function prefixEvidence(obs: Observations, prefix: string, fromDir: string, toDir: string): Observations {
  mkdirSync(toDir, { recursive: true });
  for (const e of obs.evidence) {
    const src = join(fromDir, e.file), dst = join(toDir, `${prefix}${e.file}`);
    if (existsSync(src)) { try { renameSync(src, dst); } catch { cpSync(src, dst); } }
  }
  const s = JSON.stringify(obs).replace(/"(E\d{1,5})"/g, `"${prefix}$1"`).replace(/"file":"(E\d{1,5}-[^"]*\.png)"/g, `"file":"${prefix}$1"`);
  return JSON.parse(s) as Observations;
}

/** In-process phases (tests and single-host development): the browser runs in this process. */
export function directPhases(db: Db, cfg: { dataDir: string; vault?: import('./vault.js').Vault }, job: AgentJobRow, shouldStop: () => boolean): RunPhase {
  let n = 0;
  const grant = JSON.parse(job.grant_json) as ScopeGrant;
  return async (plan, label) => {
    const prefix = `P${++n}`; const tmp = join(cfg.dataDir, 'evidence', job.id, `.${prefix}`);
    const obs = await runJob({ jobId: job.id, grant, plan, startUrl: job.url, evidenceDir: tmp, shouldStop, admitEvidence: (n) => reserveEvidence(db, job.id, n),
      credentials: plan.access?.length ? jobCredentials(db, cfg, job.project_id, plan.access.map((a) => a.role)) : [],
      ...(plan.api?.checks.some((ch) => ch.needsCredential) ? { apiAuth: jobApiAuth(db, cfg, job.project_id) ?? undefined } : {}) });
    event(db, job.id, 'progress', `${label}: ${obs.pages.length} page(s), ${obs.cases.length} check run(s)`);
    const out = prefixEvidence(obs, prefix, tmp, join(cfg.dataDir, 'evidence', job.id));
    // bounded capture (C24): every screenshot reserved the parent's allowance before it was written (run 3)
    return out;
  };
}

/** Production phases: each browser phase is a child job leased by the isolated worker; the orchestrator waits for it.
 *  Child jobs are never charged or mailed; their raw observations are kept for the parent. */
export function childPhases(db: Db, cfg: { dataDir: string }, parent: { id: string; org_id: string; project_id: string; grant_id: string; grant_version: number; created_by: string | null }, shouldStop: () => boolean, pollMs = 1000, timeoutMs = 15 * 60_000): RunPhase {
  let n = 0;
  return async (plan, label) => {
    const prefix = `P${++n}`;
    const childId = tx(db, () => {
      const rev = ((db.prepare('SELECT MAX(revision) r FROM plans WHERE project_id = ?').get(parent.project_id) as { r: number | null }).r ?? 0) + 1;
      const planId = newId(), id = newId();
      db.prepare('INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)').run(planId, parent.org_id, parent.project_id, rev, JSON.stringify({ ...plan, revision: rev }), digest({ ...plan, revision: rev }), now());
      db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_by, created_at, mode, parent_job_id) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, 'approved', ?)`)
        .run(id, parent.org_id, parent.project_id, planId, parent.grant_id, parent.grant_version, parent.created_by, now(), parent.id);
      return id;
    });
    event(db, parent.id, 'progress', `${label}: browser phase ${prefix} queued for the isolated worker`);
    const t0 = Date.now();
    for (;;) {
      const c = db.prepare('SELECT state, obs_json, stop_reason FROM jobs WHERE id = ?').get(childId) as { state: string; obs_json: string | null; stop_reason: string | null };
      if (!['queued', 'running'].includes(c.state)) {
        if (!c.obs_json) throw new Error(`browser phase ${prefix} ended without observations (${c.stop_reason ?? c.state})`);
        return prefixEvidence(JSON.parse(c.obs_json) as Observations, prefix, join(cfg.dataDir, 'evidence', childId), join(cfg.dataDir, 'evidence', parent.id));
      }
      if (shouldStop()) db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(childId);
      if (Date.now() - t0 > timeoutMs) { db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(childId); throw new Error(`browser phase ${prefix} did not finish in time`); }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  };
}

/** Code's own check that the agent stayed inside what the buyer approved. Returns the violations (empty = in scope). */
export function scopeViolations(approved: InspectionPlan, grant: ScopeGrant, executed: InspectionPlan, used: ScopeGrant): string[] {
  const reqs = new Set(approved.requirements.map((q) => q.id));
  const out: string[] = [];
  for (const c of executed.cases) for (const id of c.requirementIds) if (!reqs.has(id)) out.push(`case ${c.id} checks ${id}, which the buyer did not approve`);
  for (const q of executed.requirements) if (!reqs.has(q.id)) out.push(`requirement ${q.id} was not approved by the buyer`);
  if (JSON.stringify(used) !== JSON.stringify(grant)) out.push('the scope grant changed during the inspection');
  const roles = new Set((approved.access ?? []).map((a) => a.role));
  for (const c of executed.cases) if (c.role && !roles.has(c.role)) out.push(`case ${c.id} signs in as ${c.role}, a role the buyer did not approve`);
  return out;
}

/** Run one leased 'agent' job to its report. `worker` is the lease owner (the orchestrator). */
export async function runAgentJob(db: Db, ai: AiRuntime | null | undefined, jobId: string, worker: string, phases: (job: AgentJobRow, stop: () => boolean) => RunPhase, dataDir?: string): Promise<void> {
  const j = db.prepare(`SELECT j.id, j.org_id, j.project_id, j.grant_id, j.grant_version, j.created_by, j.plan_id, p.name, p.url, g.grant_json, g.revoked_at, pl.plan_json
    FROM jobs j JOIN projects p ON p.id = j.project_id JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?`).get(jobId) as AgentJobRow | undefined;
  if (!j) return;
  const fail = (why: string) => { finishJob(db, jobId, worker, 'failed', why); };
  const blocked = agentBlocked(db, ai, j.org_id, j.project_id);
  if (blocked) return fail(`AI-assisted inspection did not run: ${blocked}`);
  const grant = JSON.parse(j.grant_json) as ScopeGrant; if (j.revoked_at) grant.revoked = true;
  if (grant.revoked || Date.parse(grant.expiresAt) <= Date.now()) return fail('permission was revoked or expired');
  const approved = JSON.parse(j.plan_json) as InspectionPlan;
  const stop = () => executionPaused(db) || !!(db.prepare('SELECT cancel_requested FROM jobs WHERE id = ?').get(jobId) as { cancel_requested: number }).cancel_requested
    || !!(db.prepare('SELECT revoked_at FROM scope_grants WHERE id = ? AND version = ?').get(j.grant_id, j.grant_version) as { revoked_at: string | null }).revoked_at;
  const routes = ai!.routes;
  const frozenGrant = JSON.parse(JSON.stringify(grant)) as ScopeGrant;
  event(db, jobId, 'progress', 'AI-assisted inspection: discovering the software within the approved scope');
  let r: AgentResult;
  try {
    r = await inspect({ grant, plan: { ...approved, cases: [] }, roles: (approved.access ?? []).map((a) => a.role), limits: aiFeature(db, 'review') ? {} : { maxReviews: 0 } },
      { gateway: ai!.gateway, models: { understand: routes.extract_requirements, plan: routes.propose_cases, investigate: routes.review_failure }, orgId: j.org_id, jobId, run: phases(j, stop), shouldStop: stop });
  } catch (e) { return fail(`the AI-assisted inspection could not run: ${String((e as Error).message).slice(0, 160)}`); }
  const violations = scopeViolations(approved, frozenGrant, r.plan, grant);
  if (violations.length) return fail(`stopped: the AI went outside the approved scope (${violations.slice(0, 3).join('; ')}); nothing from this run is reported`);
  // the executed plan becomes a plan revision of its own; every check in it was proposed by AI (server-side provenance)
  const finalId = tx(db, () => {
    const rev = ((db.prepare('SELECT MAX(revision) r FROM plans WHERE project_id = ?').get(j.project_id) as { r: number | null }).r ?? 0) + 1;
    const id = newId(); const plan = { ...r.plan, revision: rev };
    db.prepare('INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)').run(id, j.org_id, j.project_id, rev, JSON.stringify(plan), digest(plan), now());
    recordProvenance(db, id, r.plan.cases.filter((c) => !c.explore), null);
    db.prepare('UPDATE jobs SET approved_plan_id = plan_id, plan_id = ? WHERE id = ?').run(id, jobId);
    return id;
  });
  const aiCaseIds = r.plan.cases.filter((c) => !c.explore).map((c) => c.id);
  const report = buildReport(r.plan, grant, r.observations, r.verified, { name: j.name, release: 'AI-assisted inspection', example: false, ...(aiCaseIds.length ? { assisted: { reviewed: false, aiCaseIds } } : {}), ...(r.disputes?.length ? { disputes: r.disputes } : {}) });
  const agent = { modelCalls: r.modelCalls, costMicros: r.costMicros, finalPlanId: finalId, reviews: r.reviews ?? [], disputes: r.disputes ?? [],
    trajectory: r.trajectory.map((e) => ({ state: e.state, summary: e.summary.slice(0, 300), ...(e.rejected?.length ? { rejected: e.rejected.slice(0, 10) } : {}) })) };
  db.prepare('UPDATE jobs SET agent_json = ? WHERE id = ?').run(JSON.stringify(agent), jobId);
  for (const e of r.trajectory) event(db, jobId, 'progress', `${e.state}: ${e.summary.slice(0, 200)}`);
  const state = r.observations.stopReason === 'completed' ? 'completed' : r.observations.stopReason === 'stopped by user' ? 'cancelled' : 'partial';
  const items = r.observations.evidence.map((e) => ({ id: e.id, file: e.file, sha256: e.sha256 }));
  if (finishJob(db, jobId, worker, state, r.observations.stopReason, report, dataDir ? evidenceRecord(db, dataDir, jobId, items) : items)) {
    refreshReviewState(db, jobId);
    if (!aiCaseIds.length) restoreUnusedCredit(db, jobId, 'the AI proposed no requirement check (stopped or unavailable): only general checks ran', { noRequirementChecks: true });
  }
}

export interface AgentJobRow { id: string; org_id: string; project_id: string; grant_id: string; grant_version: number; created_by: string | null; plan_id: string; name: string; url: string; grant_json: string; revoked_at: string | null; plan_json: string }

/** The orchestrator loop for production: leases 'agent' jobs only (AI stays in the control plane), runs their browser
 *  phases as child jobs for the isolated worker. Started by server.ts only while the adaptive feature is on. */
export async function orchestrateOnce(db: Db, ai: AiRuntime | null | undefined, cfg: { dataDir: string }, worker: string, leaseJob: (db: Db, w: string, at?: number, modes?: ('approved' | 'agent')[]) => { id: string } | null): Promise<boolean> {
  if (!aiFeature(db, 'adaptive')) return false;
  const lease = leaseJob(db, worker, Date.now(), ['agent']); if (!lease) return false;
  // the orchestrator renews its own lease while the agent works (children have their own leases)
  const beat = setInterval(() => db.prepare(`UPDATE jobs SET lease_until = ? WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(Date.now() + 60_000, lease.id, worker), 15_000);
  try { await runAgentJob(db, ai, lease.id, worker, (job, stop) => childPhases(db, cfg, job, stop), cfg.dataDir); }
  finally { clearInterval(beat); }
  return true;
}
