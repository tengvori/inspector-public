// Bounded evidence capture (phase 2.7, C24). Each inspection may store at most its plan's evidence allowance
// (catalog `evidenceMb`; the inspection's own purchase for a paid run, the free allowance otherwise). Every screenshot
// reserves its bytes before it is written, with a conditional update that is the lock: concurrent uploads of one job
// can never together exceed the allowance. A failed write gives its reservation back. A screenshot that does not fit is
// not stored and is counted; the report says how many were not kept and why (the checks and verdicts are complete:
// verification uses the observations, not the image files). Retention (retention.ts) then applies the pool and period
// rules to what was stored. A new commercial policy, so it is provisional and OFF until the founder approves it (master
// directive 1-2.6 §3): platform switch `evidence_capture_cap` = '1' turns the bound on; bytes are counted either way, and
// with the bound off the hourly retention run enforces the allowance as before.
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { product, type Product } from '@tengvori/core';
import { type Db, event, setting } from './db.js';

const MiB = 1024 * 1024;
export const captureBounded = (db: Db) => setting(db, 'evidence_capture_cap') === '1';

/** The job whose allowance a run's evidence uses: the inspection itself, or the parent of an AI-assisted browser phase. */
const owner = (db: Db, jobId: string): string => (db.prepare('SELECT parent_job_id FROM jobs WHERE id = ?').get(jobId) as { parent_job_id: string | null } | undefined)?.parent_job_id ?? jobId;

/** Evidence allowance of one inspection in bytes: the product it was charged to (a withdrawn charge falls back to free). */
export function captureCapBytes(db: Db, jobId: string): number {
  const j = db.prepare('SELECT product_id, entitlement_id FROM jobs WHERE id = ?').get(owner(db, jobId)) as { product_id: string | null; entitlement_id: string | null } | undefined;
  let id: Product['id'] = 'website_check';
  if (j?.product_id && j.entitlement_id) {
    const e = db.prepare('SELECT status FROM entitlements WHERE id = ?').get(j.entitlement_id) as { status: string } | undefined;
    if (e && e.status !== 'revoked') { try { id = product(j.product_id as Product['id']).id; } catch { /* unknown: free */ } }
  }
  return product(id).limits.evidenceMb * MiB;
}

/** Reserve `bytes` of the inspection's allowance (atomic). Replacing a file of the same name reserves only the growth. */
export function reserveEvidence(db: Db, jobId: string, bytes: number, replaces = 0): boolean {
  const id = owner(db, jobId); const delta = bytes - replaces;
  if (!captureBounded(db) || delta <= 0) { db.prepare('UPDATE jobs SET evidence_bytes = MAX(0, evidence_bytes + ?) WHERE id = ?').run(delta, id); return true; }
  const r = db.prepare('UPDATE jobs SET evidence_bytes = evidence_bytes + ? WHERE id = ? AND evidence_bytes + ? <= ?').run(delta, id, delta, captureCapBytes(db, id));
  if (Number(r.changes) === 1) return true;
  db.prepare('UPDATE jobs SET evidence_omitted = evidence_omitted + 1 WHERE id = ?').run(id);
  return false;
}
export const releaseEvidence = (db: Db, jobId: string, bytes: number) => db.prepare('UPDATE jobs SET evidence_bytes = MAX(0, evidence_bytes - ?) WHERE id = ?').run(bytes, owner(db, jobId));

/** Store one uploaded screenshot within the allowance. Returns false when it was not kept (allowance full). A failed
 *  write gives the reservation back and leaves no partial file; the error goes to the caller. */
export function storeEvidence(db: Db, dataDir: string, jobId: string, file: string, buf: Uint8Array): boolean {
  const dir = join(dataDir, 'evidence', jobId); const path = join(dir, file);
  const st = existsSync(path) ? statSync(path) : null; const prev = st?.isFile() ? st.size : 0;
  if (!reserveEvidence(db, jobId, buf.length, prev)) { event(db, jobId, 'evidence', `screenshot ${file} not kept: the plan's evidence storage for this inspection is full`); return false; }
  try { mkdirSync(dir, { recursive: true }); writeFileSync(path, buf); }
  // the reservation (growth) and the replaced file (truncated by the failed write, removed here) are both given back
  catch (e) { releaseEvidence(db, jobId, buf.length); try { rmSync(path, { force: true }); } catch { /* not a file */ } throw e; }
  return true;
}

/** Evidence written directly to disk by an in-process run (worker.ts, agentjob.ts): admit the files in capture order
 *  within the allowance; any that do not fit are deleted and counted. Returns the names of the files not kept. */
export function admitWrittenEvidence(db: Db, dataDir: string, jobId: string, files: string[]): string[] {
  const dir = join(dataDir, 'evidence', owner(db, jobId)); const dropped: string[] = [];
  for (const f of files) {
    const path = join(dir, f); if (!existsSync(path)) continue;
    const size = statSync(path).size;
    if (reserveEvidence(db, jobId, size)) continue;
    rmSync(path, { force: true }); dropped.push(f);
  }
  if (dropped.length) event(db, owner(db, jobId), 'evidence', `${dropped.length} screenshot(s) not kept: the plan's evidence storage for this inspection is full`);
  return dropped;
}

/** The evidence list stored with a finished job: every captured item, marked `omitted` when its file was not kept
 *  because the allowance was full (so the report and the viewer explain it instead of showing a broken image). */
export function evidenceRecord(db: Db, dataDir: string, jobId: string, items: { id: string; file: string; sha256?: string }[]) {
  const dir = join(dataDir, 'evidence', owner(db, jobId));
  const omitted = (db.prepare('SELECT evidence_omitted n FROM jobs WHERE id = ?').get(owner(db, jobId)) as { n: number } | undefined)?.n ?? 0;
  return items.map((e) => (omitted && !existsSync(join(dir, e.file)) ? { ...e, omitted: true } : e));
}
