// Retention and deletion. Evidence, documents, job logs and spool files expire with the workspace plan's evidence
// period; reports (the buyer's record of what was checked) stay until the project is deleted. Buyers delete projects,
// workspaces and accounts themselves (re-entering their password). Every deletion and revocation is recorded in the
// ledger (ledger.ts), so that a database restored from a backup re-applies them at start-up. Kept after deletion, without content:
// the audit trail (ids and actions), AI usage cost rows and payment-provider records needed for accounting.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, now } from './db.js';
import { ledgerPath, reconcileLedger, recordLedger, type LedgerCfg, type LedgerKind, type LedgerRecord, type Reconciliation } from './ledger.js';
import { HttpError, first, html, redirect } from './web.js';
import { atLeast, endAllSessions, verifyPassword } from './auth.js';
import { button, field, h, page, post } from './views.js';
import { audit, orgOf, projectOf, type Ctx, type Route } from './app.js';
import { currentPlan } from './billing.js';
import { product, type Product } from '@tengvori/core';

export { RETENTION_SQL } from './retention-sql.js';

interface Cfg { dataDir: string; spoolDir?: string }
const DAY = 864e5;
const evidenceDir = (cfg: Cfg, jobId: string) => join(cfg.dataDir, 'evidence', jobId);
const docFiles = (cfg: Cfg, id: string) => [join(cfg.dataDir, 'documents', `${id}.sealed`), ...(cfg.spoolDir ? [join(cfg.spoolDir, 'in', `${id}.bin`), join(cfg.spoolDir, 'in', `${id}.meta.json`), join(cfg.spoolDir, 'out', `${id}.json`)] : [])];
const days = (db: Db, orgId: string) => currentPlan(db, orgId).product.limits.evidenceDays;
/** What was paid for keeps its retention: a plan that ends never shortens the period of an inspection already charged. */
const jobDays = (current: number, productId: string | null) => {
  try { return productId ? Math.max(current, product(productId as Product['id']).limits.evidenceDays) : current; } catch { return current; }
};
/** The product whose rights an inspection's evidence carries (phase 2.6): the product it ran under, unless the charge
 *  behind it was withdrawn (revoked, which includes a refund before the credit was used); then the free check's. */
const rightsOf = (db: Db, productId: string | null, entitlementId: string | null): Product['id'] | null => {
  if (!productId || productId === 'website_check') return null;
  if (entitlementId) {
    const e = db.prepare('SELECT status FROM entitlements WHERE id = ?').get(entitlementId) as { status: string } | undefined;
    if (e?.status === 'revoked') return null;
  }
  try { product(productId as Product['id']); return productId as Product['id']; } catch { return null; }
};
/** Documents follow the longest retention the workspace has paid for, so an expired plan does not delete them early. */
const paidDays = (db: Db, orgId: string, current: number) => (db.prepare('SELECT DISTINCT product_id, entitlement_id FROM jobs WHERE org_id = ? AND product_id IS NOT NULL').all(orgId) as { product_id: string; entitlement_id: string | null }[])
  .reduce((m, r) => jobDays(m, rightsOf(db, r.product_id, r.entitlement_id)), current);

/** Expire evidence, documents, job logs and stale spool files. Returns counts for the operations log.
 *  `dryRun` (phase 2.6 release preflight) computes exactly the same decisions without touching any file or row, and
 *  adds the bytes involved and the reason, so a production database can be checked read-only before a release. */
const dirBytes = (p: string): number => { try { return readdirSync(p).reduce((a, f) => { const s = statSync(join(p, f)); return a + (s.isDirectory() ? dirBytes(join(p, f)) : s.size); }, 0); } catch { return 0; } };
export interface RetentionResult { evidence: number; documents: number; spool: number; detail?: { expiredJobs: number; overCapJobs: number; evidenceBytes: number; spoolBytes: number; keptJobs: number; keptBytes: number } }
export function purgeRetention(db: Db, cfg: Cfg, at = Date.now(), o: { dryRun?: boolean } = {}): RetentionResult {
  const dry = !!o.dryRun;
  const out: RetentionResult = { evidence: 0, documents: 0, spool: 0 };
  const det = { expiredJobs: 0, overCapJobs: 0, evidenceBytes: 0, spoolBytes: 0, keptJobs: 0, keptBytes: 0 };
  const per = new Map<string, number>(); const keep = (org: string) => { if (!per.has(org)) per.set(org, days(db, org)); return per.get(org)!; };
  const jobs = db.prepare(`SELECT id, org_id, finished_at, product_id, entitlement_id FROM jobs WHERE finished_at IS NOT NULL AND evidence_purged_at IS NULL`).all() as { id: string; org_id: string; finished_at: string; product_id: string | null; entitlement_id: string | null }[];
  const purgeJob = (id: string, why: 'expired' | 'overCap', bytes = dirBytes(evidenceDir(cfg, id))) => {
    det.evidenceBytes += bytes; if (why === 'expired') det.expiredJobs++; else det.overCapJobs++;
    out.evidence++;
    if (dry) return;
    rmSync(evidenceDir(cfg, id), { recursive: true, force: true });
    db.prepare('UPDATE jobs SET evidence_purged_at = ?, inventory_json = NULL WHERE id = ?').run(now(), id);
    db.prepare('DELETE FROM job_events WHERE job_id = ?').run(id);
  };
  const live: (typeof jobs[number] & { rights: Product['id'] | null })[] = [];
  for (const j of jobs) {
    const rights = rightsOf(db, j.product_id, j.entitlement_id);
    // kept for the full period: removed once `days` whole days have passed since the inspection finished
    if (Date.parse(j.finished_at) + jobDays(keep(j.org_id), rights) * DAY > at) { live.push({ ...j, rights }); continue; }
    purgeJob(j.id, 'expired');
  }
  // evidence storage (phase 2.6). Purchased rights stay with the inspection that bought them:
  //  - a one-time inspection (Delivery, Contract) is never cut for size; its allowance applies to that inspection alone;
  //  - Monitoring runs share their own subscription's allowance; over it, that subscription's oldest runs go first (its
  //    latest run always stays);
  //  - free checks share the workspace's free pool (the current plan's allowance, at least the free one); oldest first.
  // Storage used by one inspection never removes another inspection's purchased evidence.
  const pools = new Map<string, { capMb: number; jobs: typeof live }>(); const cut = new Set<string>();
  for (const j of live) {
    let key: string | null, capMb: number;
    if (j.rights === 'monitoring') { key = `sub:${j.entitlement_id ?? j.id}`; capMb = product('monitoring').limits.evidenceMb; }
    else if (j.rights) continue;
    else { key = `free:${j.org_id}`; capMb = Math.max(product('website_check').limits.evidenceMb, currentPlan(db, j.org_id).product.limits.evidenceMb); }
    if (!pools.has(key)) pools.set(key, { capMb, jobs: [] });
    pools.get(key)!.jobs.push(j);
  }
  for (const [key, { capMb, jobs: js }] of pools) {
    // newest first (same finishing time: the later id is newer), so the oldest are over the line
    js.sort((x, y) => Date.parse(y.finished_at) - Date.parse(x.finished_at) || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0));
    // strictly oldest first (phase 2.7, independent review): the newest runs that fit together are kept and every run older
    // than the first one that does not fit is removed, even when a smaller older run would still fit in the space left
    let total = 0, full = false;
    for (const [i, j] of js.entries()) {
      const size = dirBytes(evidenceDir(cfg, j.id));
      // a subscription's latest run is paid evidence of the current state: it is always kept, even alone over the line
      if (i === 0 && key.startsWith('sub:')) { total += size; full = total > capMb * 1024 * 1024; continue; }
      if (!full && total + size <= capMb * 1024 * 1024) { total += size; continue; }
      full = true;
      if (size) { purgeJob(j.id, 'overCap', size); cut.add(j.id); }
    }
  }
  for (const j of live) if (!cut.has(j.id)) { det.keptJobs++; det.keptBytes += dirBytes(evidenceDir(cfg, j.id)); }
  const docs = db.prepare(`SELECT id, org_id, created_at FROM documents WHERE state != 'deleted'`).all() as { id: string; org_id: string; created_at: string }[];
  for (const d of docs) {
    if (Date.parse(d.created_at) + paidDays(db, d.org_id, keep(d.org_id)) * DAY > at) continue;
    out.documents++;
    if (dry) continue;
    for (const f of docFiles(cfg, d.id)) rmSync(f, { force: true });
    db.prepare(`UPDATE documents SET state = 'deleted', parsed_enc = NULL, extracted_enc = NULL, deleted_at = ?, updated_at = ? WHERE id = ?`).run(now(), now(), d.id);
  }
  // the parser spool only holds work in progress; anything a day old is abandoned
  if (cfg.spoolDir) for (const sub of ['in', 'out']) {
    const dir = join(cfg.spoolDir, sub); if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) { const p = join(dir, f); try { const st = statSync(p); if (st.mtimeMs < at - DAY) { det.spoolBytes += st.size; out.spool++; if (!dry) rmSync(p, { force: true }); } } catch { /* raced */ } }
  }
  return dry ? { ...out, detail: det } : out;
}

function eraseWorkspace(db: Db, cfg: Cfg, orgId: string) {
  for (const p of db.prepare('SELECT id FROM projects WHERE org_id = ?').all(orgId) as { id: string }[]) eraseProject(db, cfg, p.id);
  db.prepare('DELETE FROM audit WHERE org_id = ?').run(orgId);   // the workspace's activity log goes with it; the deletion marker stays
  db.prepare('DELETE FROM orgs WHERE id = ?').run(orgId);
}
function eraseAccount(db: Db, userId: string, email: string | undefined) {
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);   // cascades to sessions, memberships, email tokens
  db.prepare('UPDATE audit SET user_id = NULL WHERE user_id = ?').run(userId);   // other workspaces keep what happened, not who
  if (email) { db.prepare('DELETE FROM mail_log WHERE recipient = ?').run(email); db.prepare('DELETE FROM login_failures WHERE key = ?').run(`email:${email.toLowerCase()}`); }
}
type Sealer = { vault?: { openJson<T>(b: Uint8Array): T; sealJson(v: unknown): Uint8Array } };
/** How much a document deletion removes (phase 2.1):
 *  - original: the uploaded file, its full extracted text and the candidate list; the requirements the buyer approved stay,
 *    without the verbatim quotes from the document;
 *  - derived: also those requirements in every approved version and the checks, questions and promises built on them;
 *  - reports: also their wording in earlier plans and delivered reports, replaced by a note (verdicts, dates and ids stay). */
export type DocumentMode = 'original' | 'derived' | 'reports';
export const DOCUMENT_MODES: readonly DocumentMode[] = ['original', 'derived', 'reports'];
export function eraseDocument(db: Db, cfg: Cfg & LedgerCfg & Sealer, pid: string, did: string, by: string | null, mode: DocumentMode = 'derived') {
  const t = recordLedger(db, cfg, 'document', did, by, mode);
  purgeDocument(db, cfg, pid, did, mode);
  done(db, t);
}
function eraseProject(db: Db, cfg: Cfg, pid: string) {
  const jobs = db.prepare('SELECT id FROM jobs WHERE project_id = ?').all(pid) as { id: string }[];
  db.prepare(`UPDATE jobs SET cancel_requested = 1 WHERE project_id = ? AND state IN ('queued','running')`).run(pid);
  for (const j of jobs) rmSync(evidenceDir(cfg, j.id), { recursive: true, force: true });
  for (const d of db.prepare('SELECT id FROM documents WHERE project_id = ?').all(pid) as { id: string }[]) for (const f of docFiles(cfg, d.id)) rmSync(f, { force: true });
  db.prepare('DELETE FROM projects WHERE id = ?').run(pid);   // cascades to jobs, plans, grants, documents, requirements, access, API, source links
}
/** Deletions and revocations are recorded in the ledger (ledger.ts) before they run; the file name is kept from phase 2. */
export const deletionLog = (cfg: Cfg) => ledgerPath(cfg);
const done = (db: Db, id: string) => db.prepare('UPDATE deletions SET completed_at = ? WHERE id = ?').run(now(), id);

export function deleteProject(db: Db, cfg: Cfg & LedgerCfg & Sealer, pid: string, by: string | null) { const t = recordLedger(db, cfg, 'project', pid, by); eraseProject(db, cfg, pid); done(db, t); }
export function deleteWorkspace(db: Db, cfg: Cfg & LedgerCfg & Sealer, orgId: string, by: string | null) {
  const t = recordLedger(db, cfg, 'workspace', orgId, by);
  eraseWorkspace(db, cfg, orgId);
  done(db, t);
}
/** Deletes the account; workspaces it alone owns are deleted with it, unless other members would lose them. */
export function deleteAccount(db: Db, cfg: Cfg & LedgerCfg, userId: string): { ok: true } | { ok: false; reason: string } {
  const owned = db.prepare(`SELECT m.org_id, (SELECT COUNT(*) FROM memberships x WHERE x.org_id = m.org_id AND x.user_id <> m.user_id) others,
      (SELECT COUNT(*) FROM memberships y WHERE y.org_id = m.org_id AND y.role = 'owner' AND y.user_id <> m.user_id) owners FROM memberships m WHERE m.user_id = ? AND m.role = 'owner'`).all(userId) as { org_id: string; others: number; owners: number }[];
  if (owned.some((o) => o.others > 0 && o.owners === 0)) return { ok: false, reason: 'Make another member an owner, or delete the workspace first.' };
  const t = recordLedger(db, cfg, 'account', userId, userId);
  for (const o of owned) if (o.others === 0) deleteWorkspace(db, cfg, o.org_id, userId);
  const email = (db.prepare('SELECT email FROM users WHERE id = ?').get(userId) as { email: string } | undefined)?.email;
  endAllSessions(db, userId);
  eraseAccount(db, userId, email);
  done(db, t);
  return { ok: true };
}

/** Records a revocation in the ledger, then carries it out with the same rule that re-applies it after a restore. */
export function revoke(db: Db, cfg: LedgerCfg & Cfg & Sealer, kind: Exclude<LedgerKind, 'project' | 'workspace' | 'account' | 'document'>, target: string, by: string | null, detail?: string) {
  const id = recordLedger(db, cfg, kind, target, by, detail);
  const at = (db.prepare('SELECT requested_at FROM deletions WHERE id = ?').get(id) as { requested_at: string }).requested_at;
  applyRecord(db, cfg, { kind, target, at, ...(detail ? { detail } : {}) });
  done(db, id);
}

/** Carries out one ledger record; true when it changed something. Idempotent. Revocations compare times, so that access
 *  granted again after the revocation (a newer key, a renewed consent, a new session) is left alone. */
export function applyRecord(db: Db, cfg: Cfg & Sealer, r: Pick<LedgerRecord, 'kind' | 'target' | 'at' | 'detail'>): boolean {
  const ch = (sql: string, ...a: string[]) => db.prepare(sql).run(...a).changes > 0;
  switch (r.kind) {
    case 'project': if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(r.target)) return false; eraseProject(db, cfg, r.target); return true;
    case 'workspace': if (!db.prepare('SELECT 1 FROM orgs WHERE id = ?').get(r.target)) return false; eraseWorkspace(db, cfg, r.target); return true;
    case 'account': { const u = db.prepare('SELECT email FROM users WHERE id = ?').get(r.target) as { email: string } | undefined; if (!u) return false; eraseAccount(db, r.target, u.email); return true; }
    case 'document': {
      const mode = (DOCUMENT_MODES as readonly string[]).includes(r.detail ?? '') ? r.detail as DocumentMode : 'derived';
      const doc = db.prepare('SELECT project_id, state, (parsed_enc IS NOT NULL OR extracted_enc IS NOT NULL) AS held FROM documents WHERE id = ?').get(r.target) as { project_id: string; state: string; held: number } | undefined;
      if (!doc) return false;
      const before = doc.state !== 'deleted' || !!doc.held;
      return purgeDocument(db, cfg, doc.project_id, r.target, mode) || before;
    }
    case 'credential': return ch('UPDATE test_identities SET secret_enc = NULL, revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND (secret_enc IS NOT NULL OR revoked_at IS NULL)', r.at, r.target);
    case 'api_key': return ch('UPDATE api_credentials SET secret_enc = NULL, revoked_at = COALESCE(revoked_at, ?) WHERE project_id = ? AND added_at <= ? AND (secret_enc IS NOT NULL OR revoked_at IS NULL)', r.at, r.target, r.at);
    case 'github': return r.detail === 'state'
      ? ch(`UPDATE source_links SET state = 'revoked', state_reason = COALESCE(state_reason, 'access withdrawn'), state_at = ? WHERE project_id = ? AND state = 'connected' AND COALESCE(state_at, updated_at) <= ?`, r.at, r.target, r.at)
      : ch('DELETE FROM source_links WHERE project_id = ? AND updated_at <= ?', r.target, r.at);
    case 'ai_consent': return ch('UPDATE org_settings SET ai_consent_at = NULL, ai_consent_by = NULL WHERE org_id = ? AND ai_consent_at <= ?', r.target, r.at);
    case 'review_consent': {
      const a = ch('UPDATE org_settings SET review_consent_at = NULL WHERE org_id = ? AND review_consent_at <= ?', r.target, r.at);
      const b = ch('UPDATE review_assignments SET revoked_at = ? WHERE revoked_at IS NULL AND created_at <= ? AND job_id IN (SELECT id FROM jobs WHERE org_id = ?)', r.at, r.at, r.target);
      return a || b;
    }
    case 'reviewer': return ch('UPDATE review_assignments SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', r.at, r.target);
    case 'session': return ch('DELETE FROM sessions WHERE id_hash = ?', r.target);
    case 'sessions': return ch('DELETE FROM sessions WHERE user_id = ? AND created_at < ?', r.target, r.at);
    case 'membership': { const [org, user] = r.target.split(':'); return ch('DELETE FROM memberships WHERE org_id = ? AND user_id = ? AND created_at <= ?', org ?? '', user ?? '', r.at); }
    case 'handover': return ch('UPDATE handovers SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', r.at, r.target);
    case 'control_grant': return ch(`UPDATE control_grants SET state = 'revoked', revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND state != 'revoked'`, r.at, r.target);
    case 'target': return ch('UPDATE approved_targets SET revoked_at = ? WHERE origin = ? AND revoked_at IS NULL AND approved_at <= ?', r.at, r.target, r.at);
    case 'invite': return ch('UPDATE invites SET revoked_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL', r.at, r.target);
  }
  return false;
}

/** A database that predates the ledger cannot show which access was withdrawn before it: everything that grants access is
 *  held until someone confirms it again (sign-in, secrets, consents, reviewer access, developer links). Nothing is deleted. */
export function requireFreshAuthorization(db: Db): Record<string, number> {
  const at = now(); const n = (sql: string, ...a: string[]) => Number(db.prepare(sql).run(...a).changes);
  return {
    sessions: n('DELETE FROM sessions'),
    testAccounts: n('UPDATE test_identities SET reconfirm_required_at = ? WHERE secret_enc IS NOT NULL AND revoked_at IS NULL AND reconfirm_required_at IS NULL', at),
    apiKeys: n('UPDATE api_credentials SET reconfirm_required_at = ? WHERE secret_enc IS NOT NULL AND revoked_at IS NULL AND reconfirm_required_at IS NULL', at),
    aiConsents: n('UPDATE org_settings SET ai_consent_at = NULL, ai_consent_by = NULL WHERE ai_consent_at IS NOT NULL'),
    reviewConsents: n('UPDATE org_settings SET review_consent_at = NULL WHERE review_consent_at IS NOT NULL'),
    reviewers: n('UPDATE review_assignments SET revoked_at = ? WHERE revoked_at IS NULL', at),
    developerLinks: n('UPDATE handovers SET revoked_at = ? WHERE revoked_at IS NULL', at),
  };
}

export type StartupReconciliation = Reconciliation & { freshAuthorization?: Record<string, number> };
/** Start-up reconciliation of the database with the ledger. Never throws; 'restricted' means the caller must not serve. */
export function reconcileDeletions(db: Db, cfg: Cfg & LedgerCfg & Sealer): StartupReconciliation {
  let r: StartupReconciliation;
  try { r = reconcileLedger(db, cfg, (x) => applyRecord(db, cfg, x)); }
  catch (e) { r = { state: 'restricted', problems: [`reconciliation failed: ${(e as Error).message}`], repairs: [], applied: 0, restored: false, historyUnknown: false, head: { seq: 0, h: '' } }; }
  if (r.state !== 'restricted' && r.historyUnknown) r.freshAuthorization = requireFreshAuthorization(db);
  return r;
}
/** Phase 2 entry point, kept for callers and tests: re-applies and returns how many records changed something; throws when
 *  the history cannot be established. */
export function reapplyDeletions(db: Db, cfg: Cfg & LedgerCfg & Sealer): number {
  const r = reconcileDeletions(db, cfg);
  if (r.state === 'restricted') throw new Error(`deletion ledger: ${r.problems.join('; ')}`);
  return r.applied;
}

export const REMOVED_WORDING = 'Requirement text removed: its source document was deleted.';
/** Removes a document and, depending on the mode, what was derived from it. True when something changed. */
function purgeDocument(db: Db, cfg: Cfg & Sealer, pid: string, did: string, mode: DocumentMode): boolean {
  let changed = false;
  for (const f of docFiles(cfg, did)) if (existsSync(f)) { rmSync(f, { force: true }); changed = true; }
  db.prepare(`UPDATE documents SET state = 'deleted', parsed_enc = NULL, extracted_enc = NULL, deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ?`).run(now(), now(), did);
  if (!cfg.vault) return changed;
  const gone = new Set<string>(); const words = new Set<string>();
  for (const s of db.prepare('SELECT id, requirements_enc FROM requirement_sets WHERE project_id = ?').all(pid) as { id: string; requirements_enc: Uint8Array }[]) {
    const items = cfg.vault.openJson<{ id: string; statement?: string; statementMn?: string; excerpt?: string; source?: { documentId?: string } }[]>(s.requirements_enc);
    const from = items.filter((x) => x.source?.documentId === did);
    if (!from.length) continue;
    for (const x of from) { gone.add(x.id); for (const w of [x.statement, x.statementMn, x.excerpt]) if (w && w.length >= 8) words.add(w); }
    // original: the approved requirements stay, without the document's verbatim quotes
    const keep = mode === 'original' ? items.map((x) => (x.source?.documentId === did && x.excerpt ? { ...x, excerpt: '' } : x)) : items.filter((x) => x.source?.documentId !== did);
    if (JSON.stringify(keep) !== JSON.stringify(items)) { db.prepare('UPDATE requirement_sets SET requirements_enc = ?, count = ? WHERE id = ?').run(cfg.vault.sealJson(keep), keep.length, s.id); changed = true; }
  }
  if (mode === 'original') return changed;
  for (const id of gone) for (const table of ['template_checks', 'clarifications', 'obligation_versions']) if (db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND requirement_id = ?`).run(pid, id).changes) changed = true;
  if (mode !== 'reports' || !words.size) return changed;
  // earlier plans and delivered reports: the wording is replaced; ids, verdicts, dates and evidence references stay
  const scrub = (json: string) => { let out = json; for (const w of words) out = out.split(JSON.stringify(w).slice(1, -1)).join(REMOVED_WORDING); return out; };
  for (const j of db.prepare('SELECT id, report_json FROM jobs WHERE project_id = ? AND report_json IS NOT NULL').all(pid) as { id: string; report_json: string }[]) {
    const v = scrub(j.report_json); if (v !== j.report_json) { db.prepare('UPDATE jobs SET report_json = ? WHERE id = ?').run(v, j.id); changed = true; }
  }
  for (const p of db.prepare('SELECT id, plan_json FROM plans WHERE project_id = ?').all(pid) as { id: string; plan_json: string }[]) {
    const v = scrub(p.plan_json); if (v !== p.plan_json) { db.prepare('UPDATE plans SET plan_json = ? WHERE id = ?').run(v, p.id); changed = true; }
  }
  return changed;
}

/** Everything the workspace holds, as JSON (reports included; evidence images are listed, not embedded; no secrets). */
export function exportWorkspace(db: Db, orgId: string) {
  const org = db.prepare('SELECT id, name, created_at FROM orgs WHERE id = ?').get(orgId);
  const members = db.prepare('SELECT u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?').all(orgId);
  const projects = (db.prepare('SELECT id, name, origin, created_at FROM projects WHERE org_id = ?').all(orgId) as { id: string }[]).map((p) => ({
    ...p,
    inspections: (db.prepare('SELECT id, state, created_at, finished_at, stop_reason, report_json FROM jobs WHERE project_id = ? ORDER BY created_at').all(p.id) as { report_json: string | null }[]).map((j) => ({ ...j, report_json: undefined, report: j.report_json ? JSON.parse(j.report_json) : null })),
    documents: db.prepare(`SELECT filename, size, kind, pages, state, created_at, deleted_at FROM documents WHERE project_id = ?`).all(p.id),
  }));
  const audit_ = db.prepare('SELECT action, target, at FROM audit WHERE org_id = ? ORDER BY at').all(orgId);
  return { schema: 'tengvori.export/1', exportedAt: now(), workspace: org, members, projects, audit: audit_ };
}

const REAUTH_MS = 10 * 60_000;
const passwordless = (c: Ctx) => (c.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(c.user!.id) as { pw_hash: string }).pw_hash === '!';
/** The confirmation a deletion asks for: the password, or for an account created with Google/GitHub that never set one, a
 *  sign-in within the last 10 minutes (the provider confirmed it is the person). */
const confirmField = (c: Ctx) => passwordless(c)
  ? `<p class="muted small">${c.l('Your account signs in with Google or GitHub. To confirm, sign out and sign in again, then delete within 10 minutes.', 'Таны бүртгэл Google эсвэл GitHub-ээр нэвтэрдэг. Баталгаажуулахын тулд гараад дахин нэвтэрч, 10 минутын дотор устгана уу.')}</p>`
  : field(c.l('Your password', 'Таны нууц үг'), 'password', { type: 'password', required: true, auto: 'current-password', max: 200 });
async function reauth(c: Ctx) {
  const row = c.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(c.user!.id) as { pw_hash: string };
  if (row.pw_hash === '!') {
    const s = c.db.prepare('SELECT created_at FROM sessions WHERE id_hash = ?').get(c.user!.sessionHash) as { created_at: string } | undefined;
    if (s && Date.parse(s.created_at) > Date.now() - REAUTH_MS) return;
    throw new HttpError(403, c.l('To confirm, sign out and sign in again with Google or GitHub, then delete within 10 minutes.', 'Баталгаажуулахын тулд гараад Google эсвэл GitHub-ээр дахин нэвтэрч, 10 минутын дотор устгана уу.'));
  }
  if (!(await verifyPassword(first(c.form, 'password'), row.pw_hash))) throw new HttpError(403, c.l('The password is not correct.', 'Нууц үг буруу байна.'));
}

export const RETENTION_ROUTES: Route[] = [
  // the project's Settings tab: rename (reviewers), archive or restore and delete (admins)
  { method: 'GET', path: /^\/p\/([\w-]{16})\/delete$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!) as ReturnType<typeof projectOf> & { archived_at?: string | null };
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, c.l('Your role cannot change this project.', 'Таны эрх энэ төслийг өөрчлөх боломжгүй.'));
    const admin = atLeast(p.role, 'admin');
    const rename = `<section class="card"><h2>${c.l('Name', 'Нэр')}</h2>${post(`/p/${p.id}/rename`, c.token, `${field(c.l('Project name', 'Төслийн нэр'), 'name', { value: p.name, required: true, max: 80 })}${button(c.l('Rename', 'Нэр солих'), 'btn ghost')}`)}</section>`;
    const archive = admin ? `<section class="card"><h2>${p.archived_at ? c.l('Archived', 'Архивласан') : c.l('Archive', 'Архивлах')}</h2><p class="muted">${c.l('Archiving hides the project from your lists and stops its monitoring. Reports, evidence and requirements are kept, and you can restore it at any time.', 'Архивлахад төсөл жагсаалтаас нуугдаж, хяналт нь зогсоно. Тайлан, нотолгоо, шаардлага хадгалагдах бөгөөд хүссэн үедээ сэргээж болно.')}</p>${post(`/p/${p.id}/archive`, c.token, `<input type="hidden" name="archived" value="${p.archived_at ? '0' : '1'}">${button(p.archived_at ? c.l('Restore project', 'Төслийг сэргээх') : c.l('Archive project', 'Төслийг архивлах'), 'btn ghost')}`)}</section>` : '';
    const del = admin ? `<section class="card"><h2>${c.l('Delete this project', 'Энэ төслийг устгах')}</h2><p>${c.l(`<strong>${h(p.name)}</strong> and all its inspections, reports, evidence, documents, requirements, test access and API keys will be deleted now. This cannot be undone. Backups expire on their own schedule.`, `<strong>${h(p.name)}</strong> болон түүний бүх шалгалт, тайлан, нотолгоо, баримт, шаардлага, тест хандалт, API түлхүүр одоо устана. Буцаах боломжгүй. Нөөц хуулбар өөрийн хуваарийн дагуу дуусна.`)}</p>
${post(`/p/${p.id}/delete`, c.token, `${confirmField(c)}${button(c.l('Delete the project', 'Төслийг устгах'), 'btn danger')}`)}</section>` : '';
    return html(page(c.l('Project settings', 'Төслийн тохиргоо'), `<h1>${c.l('Project settings', 'Төслийн тохиргоо')}</h1>${rename}${archive}${del}`, c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/delete$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'admin')) throw new HttpError(403, 'Not allowed.');
    await reauth(c);
    deleteProject(c.db, c.cfg, p.id, c.user!.id); audit(c, p.org_id, 'project.deleted', p.id);
    return redirect('/?m=deleted');
  } },
  { method: 'GET', path: /^\/account\/delete$/, need: 'user', handler: (c) => {
    const o = orgOf(c);
    return html(page(c.l('Delete data', 'Өгөгдөл устгах'), `<h1>${c.l('Export or delete your data', 'Өгөгдлөө татах эсвэл устгах')}</h1>
<section class="card"><h2>${c.l('Export', 'Татаж авах')}</h2><p>${c.l('Download everything in this workspace as one JSON file: projects, reports, document list and activity. Test-account passwords and API keys are never exported.', 'Энэ workspace-ийн бүх өгөгдлийг нэг JSON файлаар татна: төсөл, тайлан, баримтын жагсаалт, үйл ажиллагаа. Тест бүртгэлийн нууц үг, API түлхүүр хэзээ ч гарахгүй.')}</p>${atLeast(o.role, 'admin') ? `<p><a class="btn small ghost" href="/account/export">${c.l('Download export', 'Татаж авах')}</a></p>` : ''}</section>
${o.role === 'owner' ? `<section class="card"><h2>${c.l('Delete the workspace', 'Workspace устгах')}</h2><p>${c.l('Deletes every project, report, document and member access in this workspace now.', 'Энэ workspace-ийн бүх төсөл, тайлан, баримт, гишүүдийн хандалтыг одоо устгана.')}</p>${post('/account/delete-workspace', c.token, `${confirmField(c)}${button(c.l('Delete the workspace', 'Workspace устгах'), 'btn danger')}`)}</section>` : ''}
<section class="card"><h2>${c.l('Delete your account', 'Бүртгэлээ устгах')}</h2><p>${c.l('Deletes your account and signs you out everywhere. A workspace you own alone is deleted with it. Records needed for accounting are kept without content.', 'Бүртгэлийг тань устгаж, бүх төхөөрөмжөөс гаргана. Ганцаараа эзэмшдэг workspace хамт устна. Нягтлан бодоход шаардлагатай бичлэгийг агуулгагүйгээр хадгална.')}</p>${post('/account/delete-account', c.token, `${confirmField(c)}${button(c.l('Delete my account', 'Бүртгэлээ устгах'), 'btn danger')}`)}</section>`, c.nav('account'), c.msg));
  } },
  { method: 'GET', path: /^\/account\/export$/, need: 'user', handler: (c) => {
    const o = orgOf(c); if (!atLeast(o.role, 'admin')) throw new HttpError(403, 'Not allowed.');
    audit(c, o.orgId, 'workspace.exported', '');
    return { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="tengvori-export-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' }, body: JSON.stringify(exportWorkspace(c.db, o.orgId), null, 1) };
  } },
  { method: 'POST', path: /^\/account\/delete-workspace$/, need: 'user', handler: async (c) => {
    const o = orgOf(c); if (o.role !== 'owner') throw new HttpError(403, 'Only the owner can delete the workspace.');
    await reauth(c);
    audit(c, o.orgId, 'workspace.deleted', o.orgId); deleteWorkspace(c.db, c.cfg, o.orgId, c.user!.id);
    return redirect('/new?m=deleted');
  } },
  { method: 'POST', path: /^\/account\/delete-account$/, need: 'user', handler: async (c) => {
    await reauth(c);
    const r = deleteAccount(c.db, c.cfg, c.user!.id);
    if (!r.ok) throw new HttpError(409, r.reason);
    // every session of the account was ended; the stale cookie no longer signs anyone in
    return { status: 303, headers: { location: 'https://tengvori.com/' }, body: '' };
  } },
];
