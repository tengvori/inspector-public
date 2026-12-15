// Job worker: leases queued jobs, re-checks the grant (and DNS for public targets) before any browser action, runs the
// approved plan in the browser executor, then verifies and stores the report. Runs as its own process in production.
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { checkResolved, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { completeJob, targetAllowed } from './internal.js';
import { jobCredentials } from './handover.js';
import { jobApiAuth } from './apiaccess.js';
import { githubApp, jobSourceAccess, type GitHubApp } from './github.js';
import type { AiRuntime } from './aiops.js';
import type { Vault } from './vault.js';
import { runJob } from '@tengvori/worker';
import { type Db, event, finishJob, heartbeat, leaseJob } from './db.js';
import type { Mailer } from './mail.js';
import { chargeStillValid } from './billing.js';
import { reserveEvidence } from './capture.js';
import { directPhases, runAgentJob } from './agentjob.js';

export interface WorkerConfig { dataDir: string; baseUrl: string; mailer?: Mailer; targetPolicy?: 'approved' | 'open'; vault?: Vault; github?: GitHubApp; ai?: AiRuntime | null }

export async function workOnce(db: Db, cfg: WorkerConfig, workerId: string): Promise<boolean> {
  // the in-process worker (tests, single-host development) also runs AI-assisted inspections, with in-process browser
  // phases; production runs them in the control plane's orchestrator with child jobs for the isolated worker
  const lease = leaseJob(db, workerId, Date.now(), ['approved', 'agent']);
  if (!lease) return false;
  if ((db.prepare('SELECT mode FROM jobs WHERE id = ?').get(lease.id) as { mode: string }).mode === 'agent') {
    await runAgentJob(db, cfg.ai, lease.id, workerId, (job, stop) => directPhases(db, cfg, job, stop), cfg.dataDir);
    return true;
  }
  const j = db.prepare(`SELECT j.id, j.entitlement_id, p.id AS pid, p.url, g.grant_json, g.revoked_at, pl.plan_json
    FROM jobs j JOIN projects p ON p.id = j.project_id JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?`).get(lease.id) as
    { id: string; entitlement_id: string | null; pid: string; url: string; grant_json: string; revoked_at: string | null; plan_json: string };
  const grant = JSON.parse(j.grant_json) as ScopeGrant; if (j.revoked_at) grant.revoked = true;
  const plan = JSON.parse(j.plan_json) as InspectionPlan;
  const fail = (why: string) => { finishJob(db, j.id, workerId, 'failed', why); return true; };
  if (!targetAllowed(db, cfg, new URL(j.url).origin)) return fail('this address is not approved for inspection yet');
  if (grant.revoked || Date.parse(grant.expiresAt) <= Date.now()) return fail('permission was revoked or expired');
  if (!chargeStillValid(db, j.entitlement_id)) { finishJob(db, j.id, workerId, 'cancelled', 'the paid plan for this inspection ended before it started'); return true; }
  if (!grant.allowLoopback) {
    try { const a = await lookup(new URL(j.url).hostname, { all: true, verbatim: true }); if (!checkResolved(grant, a.map((x) => x.address))) return fail('the address now points to a private network; the inspection was not run'); }
    catch { return fail('the address could not be resolved'); }
  }
  event(db, j.id, 'progress', `checking ${new URL(j.url).origin} (up to ${grant.maxPages} pages)`);
  const beat = setInterval(() => { if (!heartbeat(db, j.id, workerId)) clearInterval(beat); }, 15_000);
  const stopRequested = () => !!(db.prepare('SELECT cancel_requested FROM jobs WHERE id = ?').get(j.id) as { cancel_requested: number }).cancel_requested
    || !!(db.prepare('SELECT revoked_at FROM scope_grants WHERE id = ? AND version = ?').get(grant.id, grant.version) as { revoked_at: string | null }).revoked_at;
  try {
    const obs = await runJob({ jobId: j.id, grant, plan, startUrl: j.url, evidenceDir: join(cfg.dataDir, 'evidence', j.id), shouldStop: stopRequested, admitEvidence: (n) => reserveEvidence(db, j.id, n), credentials: plan.access?.length ? jobCredentials(db, cfg, j.pid, plan.access.map((a) => a.role)) : [], ...(plan.api?.checks.some((ch) => ch.needsCredential) ? { apiAuth: jobApiAuth(db, cfg, j.pid) ?? undefined } : {}), ...(plan.source ? { ...(await jobSourceAccess(db, githubApp(db, cfg), j.pid).then((a) => (a ? { sourceAccess: a } : {}), (e) => ({ sourceUnavailable: String((e as Error).message).slice(0, 160) }))) } : {}) });
    event(db, j.id, 'progress', `visited ${obs.pages.length} page(s), ${obs.evidence.length} screenshot(s)`);
    // bounded capture (C24): each screenshot reserved its bytes before it was written (run 3: before the disk is used)
    const notKept = obs.evidence.filter((e) => e.gap === 'omitted').length;
    if (notKept) event(db, j.id, 'evidence', `${notKept} screenshot(s) not kept: the plan's evidence storage for this inspection is full`);
    completeJob(db, cfg, j.id, workerId, obs);
  } catch (e) {
    console.error(new Date().toISOString(), 'job', j.id, e);
    finishJob(db, j.id, workerId, 'failed', 'the inspection could not run: ' + String((e as Error).message).split('\n')[0]!.slice(0, 160));
  } finally { clearInterval(beat); }
  return true;
}

/** Poll for work until `signal` aborts. One job at a time per worker process. */
export async function workerLoop(db: Db, cfg: WorkerConfig, workerId: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const did = await workOnce(db, cfg, workerId).catch((e) => { console.error('worker', e); return false; });
    if (!did) await new Promise((r) => setTimeout(r, 1000));
  }
}
