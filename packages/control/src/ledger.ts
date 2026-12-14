// Deletion and revocation ledger (phase 2.1). Every deletion and every revocation of access is recorded, before it is
// carried out, in an append-only file beside the database (and, when configured, in a mirror on another volume), and in
// the database itself. A database restored from an older backup is therefore brought forward again before it serves
// anyone: the ledger re-applies what happened after the backup was taken.
//
// Record (one JSON line): { v: 2, seq, id, kind, target, at, detail?, prev, h }. seq counts from 1 without gaps; prev is
// the h of the record before (64 zeros for the first); h is the SHA-256 of the record's canonical form. Records hold ids,
// kinds and times only, never names, emails or content. Each append is flushed to disk (fsync) before the deletion runs.
//
// Reconciliation at start-up never skips a record silently. It returns one of:
//  - ok:         both copies agree with each other and with the database's last known head;
//  - repaired:   a recoverable defect was fixed and reported (a torn last line from an interrupted write, a missing or
//                shorter copy, markers present only in the database);
//  - restricted: the history cannot be established (a corrupt record with no intact copy, copies or database from
//                different histories, a lost ledger while the database says one existed, a failure while re-applying).
//                The service then serves nobody until an operator resolves it (see docs/legal/PHASE2_1_LEDGER_RECOVERY.md).
import { closeSync, copyFileSync, existsSync, fstatSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { type Db, newId, now, setSetting, setting } from './db.js';

// 'init' (phase 2.2) is the first record of every ledger: a real ledger is never empty, so an empty or missing one next to a
// database that holds accounts is never mistaken for a new installation. It has no database marker and applies nothing.
export const LEDGER_KINDS = ['init', 'project', 'workspace', 'account', 'document', 'credential', 'api_key', 'github', 'ai_consent', 'review_consent',
  'reviewer', 'session', 'sessions', 'membership', 'handover', 'control_grant', 'target', 'invite'] as const;
export type LedgerKind = typeof LEDGER_KINDS[number];
export interface LedgerRecord { v: 2; seq: number; id: string; kind: LedgerKind; target: string; at: string; detail?: string; prev: string; h: string }
export interface LedgerCfg { dataDir: string; /** a second copy on another volume (INSPECTOR_LEDGER_MIRROR) */ ledgerMirror?: string }
export const GENESIS = '0'.repeat(64);
export const ledgerPath = (cfg: LedgerCfg) => join(cfg.dataDir, 'deletions.log');
const canonical = (r: Omit<LedgerRecord, 'h'>) => JSON.stringify([r.v, r.seq, r.id, r.kind, r.target, r.at, r.detail ?? '', r.prev]);
export const hashRecord = (r: Omit<LedgerRecord, 'h'>) => createHash('sha256').update(canonical(r)).digest('hex');

/** Why a line is not a valid next record (null = valid). */
export function invalidRecord(x: unknown, seq: number, prev: string): string | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return 'not a record';
  const r = x as Partial<LedgerRecord>;
  if (r.v !== 2) return 'unknown record version';
  if (r.seq !== seq) return `sequence ${String(r.seq)} where ${seq} was expected`;
  if (typeof r.id !== 'string' || !/^[\w-]{4,64}$/.test(r.id)) return 'invalid id';
  if (!LEDGER_KINDS.includes(r.kind as LedgerKind)) return `unsupported kind ${JSON.stringify(r.kind)}`;
  if (typeof r.target !== 'string' || !/^[\w:./@%+-]{1,200}$/.test(r.target)) return 'invalid target';
  if (typeof r.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(r.at) || Number.isNaN(Date.parse(r.at))) return 'invalid time';
  if (r.detail !== undefined && (typeof r.detail !== 'string' || r.detail.length > 200)) return 'invalid detail';
  if (r.prev !== prev) return 'chain broken (prev does not match the record before)';
  if (r.h !== hashRecord(r as LedgerRecord)) return 'checksum mismatch';
  const keys = Object.keys(r).sort().join(',');
  if (keys !== (r.detail === undefined ? 'at,h,id,kind,prev,seq,target,v' : 'at,detail,h,id,kind,prev,seq,target,v')) return 'unexpected fields';
  return null;
}

export interface ParsedLedger { exists: boolean; recs: LedgerRecord[]; /** complete, non-empty lines in the file */ lines: number;
  corrupt: { line: number; why: string } | null; /** an incomplete last line (interrupted write) */ torn: boolean; /** valid last record whose newline is missing */ unterminated: boolean }
export function parseLedger(path: string): ParsedLedger {
  if (!existsSync(path)) return { exists: false, recs: [], lines: 0, corrupt: null, torn: false, unterminated: false };
  const text = readFileSync(path, 'utf8');
  const parts = text.split('\n'); const tail = parts.pop()!;   // after the last newline: '' when the file ends cleanly
  const out: ParsedLedger = { exists: true, recs: [], lines: 0, corrupt: null, torn: false, unterminated: false };
  let prev = GENESIS;
  for (const [i, line] of parts.entries()) {
    out.lines++;
    if (out.corrupt) continue;
    let x: unknown; try { x = JSON.parse(line); } catch { out.corrupt = { line: i + 1, why: line.trim() ? 'not valid JSON' : 'empty line' }; continue; }
    const why = invalidRecord(x, out.recs.length + 1, prev);
    if (why) { out.corrupt = { line: i + 1, why }; continue; }
    out.recs.push(x as LedgerRecord); prev = (x as LedgerRecord).h;
  }
  if (tail && !out.corrupt) {
    let x: unknown = null; try { x = JSON.parse(tail); } catch { /* torn */ }
    if (x && !invalidRecord(x, out.recs.length + 1, prev)) { out.recs.push(x as LedgerRecord); out.unterminated = true; out.lines++; } else out.torn = true;
  } else if (tail) out.torn = true;
  return out;
}

/** Fault injection for tests only (a full disk, an I/O error after a partial write). */
export const ledgerFaults: { afterWrite: ((path: string) => void) | null } = { afterWrite: null };
/** Appends and flushes; on any failure (a full disk) the file is cut back to its previous length, so a failed write never
 *  leaves a partial record behind, and the error stops the action. */
function appendDurable(path: string, line: string) {
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) closeSync(openSync(path, 'a', 0o600));
  // opened for writing at an explicit position (not append mode), so that it can be cut back on every platform
  const fd = openSync(path, 'r+');
  const size = fstatSync(fd).size;
  try { writeSync(fd, line, size, 'utf8'); ledgerFaults.afterWrite?.(path); fsyncSync(fd); }
  catch (e) { try { ftruncateSync(fd, size); fsyncSync(fd); } catch { /* the next start reports a torn line */ } throw e; }
  finally { closeSync(fd); }
}
/** The mirror lives on a volume prepared by the operator, marked by this file next to it. Without it (a volume that is not
 *  mounted shows an empty directory) the mirror counts as unavailable and is never written into the wrong disk. */
export const MIRROR_SENTINEL = '.tengvori-ledger-mirror';
export function mirrorState(cfg: LedgerCfg): 'none' | 'ok' | 'unavailable' {
  if (!cfg.ledgerMirror) return 'none';
  try { return existsSync(join(dirname(cfg.ledgerMirror), MIRROR_SENTINEL)) ? 'ok' : 'unavailable'; } catch { return 'unavailable'; }
}
/** Replaces a ledger file atomically (temporary file, flush, rename); the previous file is kept for inspection. */
function rewrite(path: string, recs: LedgerRecord[], keepAs?: string) {
  mkdirSync(dirname(path), { recursive: true });
  if (keepAs && existsSync(path)) copyFileSync(path, `${path}.${keepAs}-${Date.now()}`);
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w', 0o600);
  try { writeSync(fd, recs.map((r) => JSON.stringify(r) + '\n').join('')); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
}
const paths = (cfg: LedgerCfg) => [ledgerPath(cfg), ...(cfg.ledgerMirror && mirrorState(cfg) === 'ok' ? [cfg.ledgerMirror] : [])];
const head = (recs: LedgerRecord[]) => recs.length ? { seq: recs.length, h: recs[recs.length - 1]!.h } : { seq: 0, h: GENESIS };
const setHead = (db: Db, h: { seq: number; h: string }) => db.prepare(`INSERT INTO ledger_state (k, seq, h, at) VALUES ('head', ?, ?, ?) ON CONFLICT(k) DO UPDATE SET seq = excluded.seq, h = excluded.h, at = excluded.at`).run(h.seq, h.h, now());

/** Records a deletion or revocation: ledger file(s) first, flushed, then the database marker and head. Throws (and so
 *  stops the action) when the ledger cannot be written or is damaged; the action is never carried out unrecorded. */
export function recordLedger(db: Db, cfg: LedgerCfg, kind: LedgerKind, target: string, by: string | null, detail?: string, id = newId()): string {
  const p = parseLedger(ledgerPath(cfg));
  if (p.corrupt || p.torn) throw new Error('the deletion ledger is damaged; restart the service to reconcile it');
  const ms = mirrorState(cfg);
  if (ms === 'ok') {
    const m = parseLedger(cfg.ledgerMirror!);
    if (m.corrupt || m.torn) throw new Error('the deletion ledger mirror is damaged; restart the service to reconcile it');
    if (head(m.recs).h !== head(p.recs).h) {
      // a mirror that was unavailable for a while is behind: it catches up from the primary; any other difference stops
      const behind = m.recs.length < p.recs.length && (m.recs.length === 0 || m.recs[m.recs.length - 1]!.h === p.recs[m.recs.length - 1]!.h);
      if (!behind) throw new Error('the deletion ledger mirror differs from the ledger; restart the service to reconcile it');
      try { rewrite(cfg.ledgerMirror!, p.recs); } catch (e) { console.error(new Date().toISOString(), 'ledger mirror catch-up failed', (e as Error).message); }
    }
  }
  const base = { v: 2 as const, seq: p.recs.length + 1, id, kind, target, at: now(), ...(detail ? { detail } : {}), prev: head(p.recs).h };
  const rec: LedgerRecord = { ...base, h: hashRecord(base) };
  const line = JSON.stringify(rec) + '\n';
  appendDurable(ledgerPath(cfg), (p.unterminated ? '\n' : '') + line);
  // the primary is flushed: a mirror that fails now (read-only mount, I/O error, full disk) degrades to "unavailable" with an
  // alert instead of stopping the action; it catches up on a later record or at the next start
  let mirrored = false;
  if (ms === 'ok') { try { appendDurable(cfg.ledgerMirror!, (parseLedger(cfg.ledgerMirror!).unterminated ? '\n' : '') + line); mirrored = true; } catch (e) { console.error(new Date().toISOString(), 'ledger mirror write failed', (e as Error).message); } }
  if (mirrored) { if (setting(db, 'ledger_mirror_degraded_at')) setSetting(db, 'ledger_mirror_degraded_at', '', null); }
  else if (ms !== 'none' && !setting(db, 'ledger_mirror_degraded_at')) setSetting(db, 'ledger_mirror_degraded_at', rec.at, null);
  if (kind !== 'init') db.prepare('INSERT INTO deletions (id, kind, target_id, requested_by, requested_at, detail) VALUES (?, ?, ?, ?, ?, ?)').run(rec.id, kind, target, by, rec.at, detail ?? null);
  setHead(db, head([...p.recs, rec]));
  return rec.id;
}

export interface Reconciliation { state: 'ok' | 'repaired' | 'restricted'; problems: string[]; repairs: string[]; applied: number;
  /** the database is older than the ledger */ restored: boolean; /** ... and older than the ledger itself, so revocations before it are unknown */ historyUnknown: boolean;
  head: { seq: number; h: string } }
export interface ReconcileOptions { dryRun?: boolean }
type Apply = (r: Pick<LedgerRecord, 'kind' | 'target' | 'at' | 'detail'>) => boolean;

/** Brings the database and both ledger copies into agreement and re-applies every record (idempotent). */
export function reconcileLedger(db: Db, cfg: LedgerCfg, apply: Apply, o: ReconcileOptions = {}): Reconciliation {
  const out: Reconciliation = { state: 'ok', problems: [], repairs: [], applied: 0, restored: false, historyUnknown: false, head: { seq: 0, h: GENESIS } };
  const fail = (why: string) => { out.state = 'restricted'; out.problems.push(why); return out; };
  const files = paths(cfg).map((f) => ({ f, p: parseLedger(f) }));
  if (mirrorState(cfg) === 'unavailable') out.repairs.push(`the ledger mirror ${cfg.ledgerMirror} is unavailable (its volume or ${MIRROR_SENTINEL} is missing): running on the primary copy only; the mirror catches up when it returns`);
  for (const { f, p } of files) {
    if (p.corrupt) out.repairs.push(`${f}: line ${p.corrupt.line}: ${p.corrupt.why} (rebuilt from an intact copy, if one holds it)`);
    if (p.torn) out.repairs.push(`${f}: incomplete last line from an interrupted write dropped (that action never ran)`);
  }
  // choose the authoritative chain: the longest valid run of records that every other copy agrees with (a corrupt copy
  // contributes the records before its damage)
  const agree = (a: LedgerRecord[], b: LedgerRecord[]) => { const n = Math.min(a.length, b.length); return n === 0 || a[n - 1]!.h === b[n - 1]!.h; };
  const chain = files.map((x) => x.p.recs).sort((a, b) => b.length - a.length)[0] ?? [];
  for (const x of files) {
    if (!agree(x.p.recs, chain)) return fail(`${x.f} and the other copy record different histories`);
    // a corrupt copy can only be rebuilt from one that holds at least as many lines as it had
    if (x.p.corrupt && chain.length < x.p.lines) return fail(`${x.f} is corrupt at line ${x.p.corrupt.line} and no copy holds its later records`);
  }
  // the database's view: the head it last reconciled with
  const st = db.prepare(`SELECT seq, h FROM ledger_state WHERE k = 'head'`).get() as { seq: number | null; h: string | null } | undefined;
  const dbSeq = st?.seq ?? null;
  const anyFile = files.some((x) => x.p.exists);
  if (dbSeq !== null && dbSeq > 0 && !chain.length) return fail(anyFile ? `the database records ${dbSeq} ledger entries but the ledger is empty (truncated, or replaced by an empty file)` : `the database records ${dbSeq} ledger entries but no ledger file exists (lost, or restored without it)`);
  // no ledger at all: only a database without accounts or deletions is a new installation; anything else is either the
  // first start of this release on an existing database (the operator confirms it once: ledger-cli init) or an old database
  // restored without its ledger, which must never be trusted as new
  let started: LedgerRecord | null = null;
  if (!chain.length) {
    const accounts = Number((db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n), markers = Number((db.prepare('SELECT COUNT(*) n FROM deletions').get() as { n: number }).n);
    if (accounts || markers) return fail(`no deletion ledger exists for a database that already holds ${accounts} account(s) and ${markers} deletion marker(s): if this is the first start of this release on an existing database, run "ledger-cli init <data dir> --existing-database --confirm"; if a database was restored, find its ledger first (docs/legal/PHASE2_1_LEDGER_RECOVERY.md)`);
    const base = { v: 2 as const, seq: 1, id: newId(), kind: 'init' as const, target: 'new-installation', at: now(), prev: GENESIS };
    started = { ...base, h: hashRecord(base) }; out.repairs.push('new installation: the ledger is started');
  }
  if (dbSeq !== null && dbSeq > 0 && chain.length >= dbSeq && chain[dbSeq - 1]!.h !== st!.h) return fail('the database and the ledger come from different histories');
  // every available copy is older than the database: deletions after those copies may exist only in a ledger we do not
  // have, so the history is not established automatically (phase 2.2: was rebuilt from the database markers)
  if (dbSeq !== null && dbSeq > chain.length && chain.length) return fail(`every ledger copy holds ${chain.length} entries but the database ${dbSeq}: the copies are older than the database (a stale restore or a truncation); verify no newer copy exists, then "ledger-cli rebuild --from=db"`);
  if (dbSeq === null && chain.length) { out.restored = true; out.historyUnknown = true; out.repairs.push('the database predates the ledger: revocations made before it cannot be established; secrets, sessions, consents and reviewer access need fresh confirmation'); }
  else if (dbSeq !== null && chain.length > dbSeq) { out.restored = true; out.repairs.push(`the database is ${chain.length - dbSeq} entr${chain.length - dbSeq === 1 ? 'y' : 'ies'} behind the ledger (restored from an older backup, or an action interrupted after it was recorded); later deletions and revocations are re-applied`); }
  // markers present only in the database (written before the ledger, or by a release without it) join the ledger
  const known = new Set(chain.map((r) => r.id));
  const missing = (db.prepare('SELECT id, kind, target_id, requested_at, detail FROM deletions ORDER BY requested_at, id').all() as { id: string; kind: string; target_id: string; requested_at: string; detail: string | null }[])
    .filter((m) => !known.has(m.id));
  const full = started ? [started] : [...chain];
  for (const m of missing) {
    const base = { v: 2 as const, seq: full.length + 1, id: m.id, kind: m.kind as LedgerKind, target: m.target_id, at: m.requested_at, ...(m.detail ? { detail: m.detail } : {}), prev: head(full).h };
    const r = { ...base, h: hashRecord(base) };
    const why = invalidRecord(r, r.seq, r.prev); if (why) return fail(`database marker ${m.id} cannot be recorded: ${why}`);
    full.push(r);
  }
  if (missing.length) out.repairs.push(`${missing.length} marker(s) found only in the database were added to the ledger`);
  for (const x of files) {
    if (!x.p.exists && full.length) out.repairs.push(`${x.f} was missing and is recreated`);
    else if (x.p.exists && !x.p.corrupt && x.p.recs.length < chain.length) out.repairs.push(`${x.f} held ${x.p.recs.length} of ${chain.length} records and is brought up to date`);
  }
  out.head = head(full);
  if (o.dryRun) { out.state = out.repairs.length ? 'repaired' : 'ok'; return out; }
  // write every copy that differs from the full chain, keeping damaged originals for inspection
  for (const x of files) {
    const same = !x.p.corrupt && !x.p.torn && !x.p.unterminated && x.p.recs.length === full.length;
    if (!same && (full.length || x.p.exists)) rewrite(x.f, full, x.p.corrupt ? 'corrupt' : x.p.torn ? 'torn' : undefined);
  }
  // re-apply in order; a failure is never skipped
  try {
    for (const r of full) {
      if (r.kind === 'init') continue;
      db.prepare('INSERT OR IGNORE INTO deletions (id, kind, target_id, requested_by, requested_at, completed_at, detail) VALUES (?, ?, ?, NULL, ?, ?, ?)').run(r.id, r.kind, r.target, r.at, now(), r.detail ?? null);
      if (apply(r)) out.applied++;
    }
  } catch (e) { return fail(`re-applying the ledger failed: ${(e as Error).message}`); }
  setHead(db, out.head);
  out.state = out.repairs.length ? 'repaired' : 'ok';
  return out;
}

/** The file an operator reads when the service is held in recovery mode. */
export const recoveryFile = (cfg: LedgerCfg) => join(cfg.dataDir, 'LEDGER_RECOVERY_REQUIRED.json');

/** Starts the ledger for a database that already exists (the first start of phase 2.1+ on production): the operator's
 *  explicit confirmation that no ledger existed before, so the database is not a restored copy missing its ledger. */
export function initLedger(db: Db, cfg: LedgerCfg, purpose: 'existing-database' | 'new-installation'): string {
  for (const f of paths(cfg)) { const p = parseLedger(f); if (p.recs.length || p.corrupt || p.torn) throw new Error(`${f} already holds records; nothing to initialise`); }
  const st = db.prepare(`SELECT seq FROM ledger_state WHERE k = 'head'`).get() as { seq: number | null } | undefined;
  if (st?.seq) throw new Error(`the database already records ${st.seq} ledger entries: this is a restore, not a first start (see the recovery procedure)`);
  return recordLedger(db, cfg, 'init', purpose, null);
}
