// Operations signals for the founder: the last backup result (written by the backup timer) and an email alert when
// the off-site backup failed or is older than 26 hours (at most one alert a day).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, setting, setSetting } from './db.js';
import { deliver, type Mailer } from './mail.js';
import { branded } from './mailtpl.js';
import { h, when } from './views.js';

export interface BackupStatus { ok: boolean; at: string; stage?: string; offsite?: string; bytes?: number; sha256_16?: string }
const STALE_MS = 26 * 3600e3;
export function backupStatus(dataDir: string): BackupStatus | null {
  const f = join(dataDir, 'backup-status.json');
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as BackupStatus : null; } catch { return null; }
}
export const backupProblem = (s: BackupStatus | null, at = Date.now()): string | null =>
  !s ? 'no backup has been recorded' : !s.ok ? `the last backup failed at stage "${s.stage}"` : at - Date.parse(s.at) > STALE_MS ? `the last off-site backup is from ${s.at}` : null;

export function backupPanel(dataDir: string): string {
  const s = backupStatus(dataDir); const p = backupProblem(s);
  return `<section class="card"><h2>Backups</h2><p>${p ? `<span class="b b-bad">Attention</span> ${h(p)}.` : `<span class="b b-ok">Current</span> Off-site copy ${h(s!.offsite ?? '')} (${Math.round((s!.bytes ?? 0) / 1048576)} MB, sha256 ${h(s!.sha256_16 ?? '')}…) ${when(s!.at)}.`}</p>
<p class="muted small">Daily at 19:30 UTC: local database copy (14 days) and an encrypted archive of the database, evidence, documents and vault key on the off-site host (30 days). Only the founder's backup key can decrypt it.</p></section>`;
}

export async function backupAlert(db: Db, mailer: Mailer | undefined, dataDir: string, at = Date.now()) {
  const p = backupProblem(backupStatus(dataDir), at); if (!p) return;
  const last = setting(db, 'backup_alert_at'); if (last && at - Date.parse(last) < 24 * 3600e3) return;
  setSetting(db, 'backup_alert_at', new Date(at).toISOString(), null);
  const admins = db.prepare('SELECT u.email FROM platform_admins a JOIN users u ON u.id = a.user_id WHERE u.email_verified_at IS NOT NULL').all() as { email: string }[];
  for (const a of admins) await deliver(db, mailer, branded({ kind: 'admin-backup', to: a.email, subject: 'Tengvori backup needs attention', preheader: p, heading: 'The Inspector backup needs attention.', paragraphs: [`Problem: ${p}.`, 'Check the timer on the server: systemctl status tengvori-inspector-backup.service'], footer: 'Operational alert' }));
}
