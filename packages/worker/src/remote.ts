// Isolated worker process: no database, no customer accounts, no billing. It leases one job at a time from the control
// plane over the internal API, checks DNS against the grant, runs the browser executor, uploads evidence and hands back
// raw observations. The control plane decides verdicts. Each job gets its own short-lived job token from the lease.
import { lookup } from 'node:dns/promises';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkResolved, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob, type Credential } from './executor.js';
import { startMeter } from './metrics.js';

export interface RemoteConfig { control: string; token: string; workerId: string; /** egress broker (http://host:port); all job traffic goes through it */ broker?: string }
const DEMO_ORIGIN = 'http://127.0.0.1:8901';

async function call(cfg: RemoteConfig, op: string, body: unknown, jobToken = ''): Promise<Record<string, unknown>> {
  const r = await fetch(`${cfg.control}/internal/worker/${op}`, { method: 'POST', headers: { authorization: `Bearer ${cfg.token}`, 'x-worker-id': cfg.workerId, 'x-job-token': jobToken, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${op}: HTTP ${r.status}`);
  return r.json() as Promise<Record<string, unknown>>;
}

/** Lease and run at most one job. Returns false when there was no work. */
export async function remoteOnce(cfg: RemoteConfig, onWatchdog: () => void = () => process.exit(3)): Promise<boolean> {
  const { job } = await call(cfg, 'lease', {}) as { job: { id: string; url: string; grant: ScopeGrant; plan: InspectionPlan; jobToken: string; credentials?: Credential[]; apiAuth?: { header: string; value: string }; sourceUnavailable?: string; sourceAccess?: { apiBase: string; token: string } } | null };
  if (!job) return false;
  const tok = job.jobToken;
  const fail = async (reason: string) => { await call(cfg, 'fail', { jobId: job.id, reason }, tok).catch(() => null); return true; };
  // without a broker the worker checks DNS itself; with one, the broker resolves and checks every connection
  if (!job.grant.allowLoopback && !cfg.broker) {
    try { const a = await lookup(new URL(job.url).hostname, { all: true, verbatim: true }); if (!checkResolved(job.grant, a.map((x) => x.address))) return fail('the address points to a private network; the inspection was not run'); }
    catch { return fail('the address could not be resolved'); }
  }
  // built-in synthetic demo: the fictional app runs inside this sandbox on its own loopback address, for this job only
  let demo: { close(): Promise<void> } | null = null;
  if (process.env.TENGVORI_DEMO === '1' && job.grant.allowLoopback && job.grant.environment === 'local_fixture' && new URL(job.url).origin === DEMO_ORIGIN) {
    const mod = '@tengvori/fixture-booking-app';
    const { startFixture } = await import(mod) as { startFixture(o: { version: number; port: number }): Promise<{ close(): Promise<void> }> };
    demo = await startFixture({ version: 1, port: Number(new URL(DEMO_ORIGIN).port) });
  }
  let stop = false;
  const beat = setInterval(() => { call(cfg, 'heartbeat', { jobId: job.id }, tok).then((r) => { if (r.stop) stop = true; }).catch(() => { stop = true; }); }, 10_000);
  // hard ceiling independent of the executor: grant minutes + 2, then the process (and its container) is torn down
  const watchdog = setTimeout(() => { void fail('the inspection exceeded its time limit and was stopped').finally(onWatchdog); }, (job.grant.maxMinutes + 2) * 60_000);
  const dir = mkdtempSync(join(tmpdir(), 'tvjob-'));
  const meter = startMeter();
  try {
    await call(cfg, 'event', { jobId: job.id, text: `checking ${new URL(job.url).origin} (up to ${job.grant.maxPages} pages)` }, tok);
    const obs = await runJob({ jobId: job.id, grant: job.grant, plan: job.plan, startUrl: job.url, evidenceDir: dir, shouldStop: () => stop, credentials: job.credentials ?? [], ...(cfg.broker ? { proxy: { server: cfg.broker, username: job.id, password: tok } } : {}), ...(job.apiAuth ? { apiAuth: job.apiAuth } : {}), ...(job.sourceUnavailable ? { sourceUnavailable: job.sourceUnavailable } : {}), ...(job.sourceAccess ? { sourceAccess: job.sourceAccess } : {}) });
    let evidenceBytes = 0, skipped = 0, failed = 0;
    for (const e of obs.evidence) {
      const buf = readFileSync(join(dir, e.file)); evidenceBytes += buf.length;
      const r = await fetch(`${cfg.control}/internal/worker/evidence?job=${job.id}&file=${encodeURIComponent(e.file)}`, { method: 'POST', headers: { authorization: `Bearer ${cfg.token}`, 'x-worker-id': cfg.workerId, 'x-job-token': tok, 'content-type': 'image/png' }, body: buf, signal: AbortSignal.timeout(30_000) });
      // 413: the inspection's evidence allowance is full; the screenshot is not kept and the report says so (C24)
      if (r.status === 413) { skipped++; e.gap = 'omitted'; continue; }
      // 507: the control plane could not write it (disk full, I/O); recorded on the item so the report never shows a wrong image
      if (r.status === 507) { failed++; e.gap = 'write_failed'; continue; }
      if (!r.ok) throw new Error(`evidence upload: HTTP ${r.status}`);
    }
    const metrics = meter.finish({ evidenceBytes, pages: obs.pages.length, requests: obs.requestCount });
    await call(cfg, 'event', { jobId: job.id, text: `visited ${obs.pages.length} page(s), ${obs.evidence.length} screenshot(s)${skipped ? `, ${skipped} not kept (evidence allowance full)` : ''}${failed ? `, ${failed} could not be stored` : ''}` }, tok);
    await call(cfg, 'finish', { jobId: job.id, observations: obs, metrics }, tok);
  } catch (e) {
    await fail('the inspection could not run: ' + String((e as Error).message).split('\n')[0]!.slice(0, 160));
  } finally { clearInterval(beat); clearTimeout(watchdog); rmSync(dir, { recursive: true, force: true }); await demo?.close(); }
  return true;
}

/** Poll for work until `signal` aborts. With `oneJob`, return after the first job so the container restarts clean. */
export async function remoteLoop(cfg: RemoteConfig, signal: AbortSignal, oneJob = false) {
  while (!signal.aborted) {
    const did = await remoteOnce(cfg).catch((e) => { console.error(new Date().toISOString(), 'worker', String(e)); return false; });
    if (did && oneJob) return;
    if (!did) await new Promise((r) => setTimeout(r, 2000));
  }
}
