// Start-up gate (phase 2.1): before the service serves anyone, the database is reconciled with the deletion ledger. When
// that fails, the service runs in recovery mode: every request is answered 503 and no worker, timer or job runs, so data
// that a restore may have brought back is never shown. The operator is told by email and by a file beside the database;
// the procedure is docs/legal/PHASE2_1_LEDGER_RECOVERY.md (ledger-cli.ts verifies and rebuilds).
import { rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setSetting, setting, type Db } from './db.js';
import { deliver, type Mailer } from './mail.js';
import { branded } from './mailtpl.js';
import { mirrorState, recoveryFile, type LedgerCfg } from './ledger.js';
import { reconcileDeletions, type StartupReconciliation } from './retention.js';

type GateCfg = LedgerCfg & { spoolDir?: string; vault?: { openJson<T>(b: Uint8Array): T; sealJson(v: unknown): Uint8Array } };
const admins = (db: Db) => db.prepare('SELECT u.email FROM platform_admins a JOIN users u ON u.id = a.user_id WHERE u.email_verified_at IS NOT NULL').all() as { email: string }[];

export async function startupGate(db: Db, cfg: GateCfg, mailer?: Mailer, log: (s: string) => void = console.error): Promise<StartupReconciliation> {
  const r = reconcileDeletions(db, cfg);
  const lines = [...r.problems.map((p) => `problem: ${p}`), ...r.repairs.map((p) => `repaired: ${p}`), ...(r.freshAuthorization ? [`fresh confirmation required: ${JSON.stringify(r.freshAuthorization)}`] : [])];
  for (const l of lines) log(`${new Date().toISOString()} deletion ledger ${l}`);
  if (r.state === 'restricted') {
    writeFileSync(recoveryFile(cfg), JSON.stringify({ at: new Date().toISOString(), problems: r.problems, repairs: r.repairs, procedure: 'docs/legal/PHASE2_1_LEDGER_RECOVERY.md' }, null, 1), { mode: 0o600 });
    // the admins' addresses come from a database that may itself be the problem; the file and the log are the primary signal
    for (const a of (() => { try { return admins(db); } catch { return []; } })()) await deliver(db, mailer, branded({ kind: 'admin-ledger', footer: 'Operational alert', to: a.email, subject: 'Tengvori Inspector is held in recovery mode', preheader: r.problems[0] ?? '', heading: 'The service did not start: the deletion history could not be established.', paragraphs: [...r.problems.map((p) => `Problem: ${p}.`), 'Every page answers "under maintenance" and nothing runs until this is resolved. Follow docs/legal/PHASE2_1_LEDGER_RECOVERY.md on the server.'] })).catch(() => false);
  } else {
    rmSync(recoveryFile(cfg), { force: true });
    if (r.repairs.length || r.freshAuthorization) for (const a of admins(db)) await deliver(db, mailer, branded({ kind: 'admin-ledger', footer: 'Operational alert', to: a.email, subject: r.restored ? 'Tengvori Inspector re-applied deletions after a restore' : 'Tengvori Inspector repaired its deletion ledger', preheader: r.repairs[0] ?? '', heading: r.restored ? 'A restored database was brought up to date.' : 'The deletion ledger needed a repair at start-up.', paragraphs: [...r.repairs.map((p) => `${p}.`), ...(r.freshAuthorization ? [`Access held for fresh confirmation: ${Object.entries(r.freshAuthorization).map(([k, v]) => `${k} ${v}`).join(', ')}.`] : [])] })).catch(() => false);
  }
  return r;
}

/** The only handler while in recovery mode: no data, no sign-in, no worker API. */
export function recoveryHandler(req: IncomingMessage, res: ServerResponse) {
  const health = (req.url ?? '').startsWith('/healthz');
  res.writeHead(503, { 'content-type': health ? 'text/plain' : 'text/html; charset=utf-8', 'retry-after': '600', 'cache-control': 'no-store' });
  res.end(health ? 'recovery' : '<!doctype html><meta charset="utf-8"><title>Tengvori Inspector — maintenance</title><body style="font-family:system-ui;max-width:560px;margin:15vh auto;padding:0 16px"><h1>Under maintenance</h1><p>Tengvori Inspector is unavailable while we check our records. Your data is not shown to anyone during this time. Please try again later.</p><p lang="mn">Tengvori Inspector бүртгэлээ шалгаж байгаа тул түр ажиллахгүй байна. Энэ хугацаанд таны мэдээллийг хэнд ч харуулахгүй. Дараа дахин оролдоно уу.</p></body>');
}

/** Hourly: a configured mirror that is unavailable is reported (at most once a day); recording continues on the primary. */
export async function ledgerMirrorAlert(db: Db, cfg: LedgerCfg, mailer?: Mailer, at = Date.now()): Promise<boolean> {
  if (mirrorState(cfg) !== 'unavailable') return false;
  const last = setting(db, 'ledger_mirror_alert_at'); if (last && at - Date.parse(last) < 24 * 3600e3) return false;
  setSetting(db, 'ledger_mirror_alert_at', new Date(at).toISOString(), null);
  for (const a of admins(db)) await deliver(db, mailer, branded({ kind: 'admin-ledger', footer: 'Operational alert', to: a.email, subject: 'Tengvori ledger mirror is unavailable', preheader: String(cfg.ledgerMirror), heading: 'The second copy of the deletion ledger is unavailable.', paragraphs: [`The mirror at ${cfg.ledgerMirror} cannot be used (its volume or marker file is missing). Deletions and revocations are still recorded and flushed on the primary copy and in the daily encrypted backup; the mirror catches up automatically when it returns.`, 'Check that the mirror volume is mounted and that the marker file .tengvori-ledger-mirror exists next to the mirror file.'] })).catch(() => false);
  return true;
}
