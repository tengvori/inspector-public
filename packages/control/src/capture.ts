// Bounded evidence capture (phase 2.7, C24) and evidence integrity (run 3, P0). Each inspection may store at most its plan's
// evidence allowance (catalog `evidenceMb`; the inspection's own purchase for a paid run, the free allowance otherwise). Every
// screenshot reserves its bytes before it is written, with a conditional update that is the lock: concurrent uploads of one
// job can never together exceed the allowance. A screenshot that does not fit is not stored and is counted; the report says
// how many were not kept and why (the checks and verdicts are complete: verification uses the observations, not the image
// files). Retention (retention.ts) then applies the pool and period rules to what was stored. A new commercial policy, so it
// is provisional and OFF until the founder approves it (master directive 1-2.6 §3): platform switch `evidence_capture_cap`
// = '1' turns the bound on; bytes are counted either way, and with the bound off the hourly retention run enforces the
// allowance as before.
//
// Integrity (run 3, independent review: a failed replacement of E1-a.png deleted the previous valid file, set the
// accounting to zero and left the record pointing at nothing). A screenshot is written to a temporary sibling, flushed,
// size-checked and only then renamed over its name, so the previous version stays intact until the new one is complete; a
// failure (disk full, I/O error, interrupted write, rename refused) removes the temporary file and gives back exactly what
// this write reserved. Temporary files left by a crash are removed at start-up and the allowance is recounted from disk.
// The stored evidence list marks every item it cannot show: omitted (allowance full), write_failed, previous (an earlier
// upload of the same screenshot is shown because the latest one failed) or missing (no file, for any other reason). Writes
// in one control process are synchronous, so two uploads of the same name are applied one after the other, never mixed.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { product, type Product } from '@tengvori/core';
import { type Db, event, setting } from './db.js';

const MiB = 1024 * 1024;
export const captureBounded = (db: Db) => setting(db, 'evidence_capture_cap') === '1';
/** Name of an in-progress write. Never a valid evidence name (those end in .png), so uploads cannot address it. */
const PART = /^\..+\.part$/;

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
/** Give back what a reservation took. `bytes` is the reserved change (negative for a shrinking replacement). */
export const releaseEvidence = (db: Db, jobId: string, bytes: number) => db.prepare('UPDATE jobs SET evidence_bytes = MAX(0, evidence_bytes - ?) WHERE id = ?').run(bytes, owner(db, jobId));

/** Write `buf` to `path` all or nothing: temporary sibling, flushed, size-checked, then renamed over the name. On any
 *  failure the temporary file is removed and the file at `path` (if any) is untouched. */
export function writeAtomic(path: string, buf: Uint8Array): void {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.part`);
  try {
    const fd = openSync(tmp, 'wx');
    try {
      for (let off = 0; off < buf.length;) { const n = writeSync(fd, buf, off, buf.length - off); if (n <= 0) throw new Error('write made no progress'); off += n; }
      fsyncSync(fd);
    } finally { closeSync(fd); }
    if (statSync(tmp).size !== buf.length) throw new Error(`incomplete write: ${statSync(tmp).size} of ${buf.length} bytes`);
    renameSync(tmp, path);
  } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* already gone */ } throw e; }
}

/** Store one uploaded screenshot within the allowance. Returns false when it was not kept (allowance full). A failed write
 *  keeps the previous version of the file (if any), gives back exactly this write's reservation, records the failure on
 *  the inspection and throws to the caller. */
export function storeEvidence(db: Db, dataDir: string, jobId: string, file: string, buf: Uint8Array): boolean {
  const dir = join(dataDir, 'evidence', jobId); const path = join(dir, file);
  const st = existsSync(path) ? statSync(path) : null; const prev = st?.isFile() ? st.size : 0;
  if (!reserveEvidence(db, jobId, buf.length, prev)) { event(db, jobId, 'evidence', `screenshot ${file} not kept: the plan's evidence storage for this inspection is full`); return false; }
  try { mkdirSync(dir, { recursive: true }); writeAtomic(path, buf); }
  catch (e) {
    releaseEvidence(db, jobId, buf.length - prev);
    const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message.slice(0, 80);
    event(db, jobId, 'evidence', prev ? `screenshot ${file} could not be replaced (${why}); the previous version is kept` : `screenshot ${file} could not be stored (${why})`);
    throw e;
  }
  return true;
}

/** Evidence written directly to disk by an in-process run (worker.ts, agentjob.ts): admit the files in capture order
 *  within the allowance; any that do not fit are deleted and counted. Returns the names of the files not kept. Files
 *  the run already reserved while capturing (`reserved`) are not counted twice. */
export function admitWrittenEvidence(db: Db, dataDir: string, jobId: string, files: string[], reserved: ReadonlySet<string> = new Set()): string[] {
  const dir = join(dataDir, 'evidence', owner(db, jobId)); const dropped: string[] = [];
  for (const f of files) {
    if (reserved.has(f)) continue;
    const path = join(dir, f); if (!existsSync(path)) continue;
    const size = statSync(path).size;
    if (reserveEvidence(db, jobId, size)) continue;
    rmSync(path, { force: true }); dropped.push(f);
  }
  if (dropped.length) event(db, owner(db, jobId), 'evidence', `${dropped.length} screenshot(s) not kept: the plan's evidence storage for this inspection is full`);
  return dropped;
}

/** Why an evidence item cannot be shown as its own capture. */
export type EvidenceGap = 'omitted' | 'write_failed' | 'previous' | 'missing';
export interface EvidenceItem { id: string; file: string; sha256?: string; omitted?: boolean; gap?: EvidenceGap }

/** The evidence list stored with a finished job. Every item whose file is not its own complete capture is marked, so the
 *  report and the viewer explain it instead of showing a broken or a wrong image:
 *    omitted       the allowance was full (the worker said so, or the file is absent and the job counted an omission);
 *    write_failed  the upload or write failed and no earlier version exists;
 *    previous      the latest upload failed but an earlier upload of the same screenshot is stored (its digest may differ);
 *    missing       no file and no recorded reason (never silently referenced).
 *  `dir` is where this job's files are: a remote child job uploads to its own folder, an in-process run to the owner's. */
export function evidenceRecord(db: Db, dataDir: string, jobId: string, items: { id: string; file: string; sha256?: string; gap?: string; omitted?: boolean }[], dirJob?: string): EvidenceItem[] {
  const dir = join(dataDir, 'evidence', dirJob ?? owner(db, jobId));
  let omissions = (db.prepare('SELECT evidence_omitted n FROM jobs WHERE id = ?').get(owner(db, jobId)) as { n: number } | undefined)?.n ?? 0;
  omissions -= items.filter((e) => e.gap === 'omitted' || e.omitted).length;   // omissions the worker reported itself
  return items.map(({ gap: g, omitted: o, ...e }) => {
    const here = existsSync(join(dir, e.file));
    let gap: EvidenceGap | undefined;
    if (g === 'omitted' || o) gap = 'omitted';
    else if (g === 'write_failed') gap = here ? 'previous' : 'write_failed';
    else if (!here) { if (omissions > 0) { gap = 'omitted'; omissions--; } else gap = 'missing'; }
    return gap ? { ...e, gap, ...(gap === 'omitted' ? { omitted: true } : {}) } : e;
  });
}

/** Start-up clean-up after a crash: remove temporary files of interrupted writes and recount the evidence bytes of every
 *  inspection whose folder had one (a reservation made before the crash would otherwise stay counted). */
export function sweepEvidenceParts(db: Db, dataDir: string): { removed: number; recounted: number } {
  const root = join(dataDir, 'evidence'); let removed = 0, recounted = 0;
  if (!existsSync(root)) return { removed, recounted };
  for (const job of readdirSync(root)) {
    const dir = join(root, job); let had = false;
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    for (const f of readdirSync(dir)) if (PART.test(f)) { rmSync(join(dir, f), { force: true }); removed++; had = true; }
    if (!had) continue;
    const bytes = readdirSync(dir).filter((f) => !f.startsWith('.')).reduce((a, f) => { try { const s = statSync(join(dir, f)); return a + (s.isFile() ? s.size : 0); } catch { return a; } }, 0);
    if (Number(db.prepare('UPDATE jobs SET evidence_bytes = ? WHERE id = ?').run(bytes, job).changes)) recounted++;
  }
  return { removed, recounted };
}
