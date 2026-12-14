// Platform administration (founder only): the shared-host target gate, the global emergency stop and an operations
// view of recent jobs and their measured resource use. Hidden (404) for everyone who is not a platform admin.
import { revoke } from './retention.js';
import { privacyAdmin } from './privacy.js';
import { policyAdmin, recordRequestEvent, refundAdmin } from './requests.js';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { renderReportHtml, type ReportModel } from '@tengvori/core';
import { type Db, now, setSetting, executionPaused, type TargetKind } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { button, field, h, page, post, when } from './views.js';
import { checkTotp, hasTotp } from './settings.js';
import { withCorrections, type Ctx, type Route } from './app.js';
import { AI_FEATURES, aiPanel, checkModels, saveAiSettings, setAiFeatures } from './aiops.js';
import { adminCheckout, adminGrant, adminIntake, adminRevoke, billingPanel } from './billing.js';
import { backupPanel } from './ops.js';

export const isPlatformAdmin = (db: Db, userId: string) => !!db.prepare('SELECT 1 FROM platform_admins WHERE user_id = ?').get(userId);
const STEPUP_MS = 30 * 60_000;
const ADMIN_TABS: [string, string][] = [['overview', 'Overview'], ['commerce', 'Commerce'], ['ai', 'AI & cost'], ['jobs', 'Inspections'], ['security', 'Targets & security'], ['privacy', 'Privacy requests'], ['refunds', 'Refunds'], ['policy', 'Policies'], ['audit', 'Audit']];
/** Platform admin: the server-side admin list, two-step verification on, and a code entered in the last 30 minutes. */
export const requireAdmin = (c: Ctx) => {
  if (!c.user || !isPlatformAdmin(c.db, c.user.id)) throw new HttpError(404, 'There is no such page.');
  if (!hasTotp(c, c.user.id)) throw new HttpError(403, 'Turn on two-step verification first.', '/account?tab=security&m=admin_mfa');
  if (!c.user.stepupAt || Date.parse(c.user.stepupAt) < Date.now() - STEPUP_MS) throw new HttpError(401, 'Verify with your authenticator.', `/admin/stepup?next=${encodeURIComponent(c.url.pathname)}`);
};
const auditAdmin = (c: Ctx, action: string, target: string) => c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (NULL, ?, ?, ?, ?)').run(c.user!.id, action, target.slice(0, 300), now());
const KIND_TEXT: Record<TargetKind, string> = { founder_owned: 'Founder-owned', pilot: 'Authorised pilot', synthetic: 'Synthetic test environment' };

export async function notifyAdminsOfTarget(c: Ctx, origin: string) {
  const admins = c.db.prepare('SELECT u.email FROM platform_admins a JOIN users u ON u.id = a.user_id WHERE u.email_verified_at IS NOT NULL').all() as { email: string }[];
  for (const a of admins) await deliver(c.db, c.cfg.mailer, branded({ kind: 'admin-target', to: a.email, subject: 'A website is waiting for approval', preheader: `${origin} was added and needs approval before its first check.`, heading: 'A website is waiting for approval.', paragraphs: [`${origin} was added to a workspace. Inspections run only after you approve it.`], cta: { label: 'Review in platform admin', url: `${c.cfg.baseUrl}/admin` }, footer: 'Operational alert' }));
}

interface Pending { origin: string; projects: number; emails: string; first_at: string }
interface Approved { origin: string; kind: TargetKind; note: string; approved_at: string }
interface RecentJob { id: string; origin: string; state: string; created_at: string; finished_at: string | null; metrics_json: string | null; stop_reason: string | null }

export const ADMIN_ROUTES: Route[] = [
  // step-up for the admin area: a fresh authenticator code, valid for 30 minutes on this session only
  { method: 'GET', path: /^\/admin\/stepup$/, need: 'user', handler: (c) => {
    if (!isPlatformAdmin(c.db, c.user!.id)) throw new HttpError(404, 'There is no such page.');
    if (!hasTotp(c, c.user!.id)) return redirect('/account?tab=security&m=admin_mfa');
    const next = /^\/admin(\/[\w/-]*)?$/.test(c.url.searchParams.get('next') ?? '') ? c.url.searchParams.get('next')! : '/admin';
    return html(page('Verify it is you', `<div class="narrow"><h1>Verify it's you.</h1><p class="lead">Platform administration needs a fresh code from your authenticator app. It stays valid for 30 minutes on this device.</p>${post('/admin/stepup', c.token, `<input type="hidden" name="next" value="${h(next)}">${field('Code', 'code', { required: true, auto: 'one-time-code', max: 6, placeholder: '123456' })}${button('Continue', 'btn btn-dark')}`)}</div>`, c.nav('admin'), c.msg));
  } },
  { method: 'POST', path: /^\/admin\/stepup$/, need: 'user', handler: (c) => {
    if (!isPlatformAdmin(c.db, c.user!.id)) throw new HttpError(404, 'There is no such page.');
    if (!checkTotp(c, c.user!.id, first(c.form, 'code').replace(/\s/g, ''))) throw new HttpError(400, 'That code did not match.');
    c.db.prepare('UPDATE sessions SET stepup_at = ? WHERE id_hash = ?').run(now(), c.user!.sessionHash);
    auditAdmin(c, 'admin.stepup', '');
    const next = first(c.form, 'next'); return redirect(/^\/admin(\/[\w/-]*)?$/.test(next) ? next : '/admin');
  } },
  { method: 'GET', path: /^\/admin$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const paused = executionPaused(c.db);
    const pending = c.db.prepare(`SELECT p.origin, COUNT(*) projects, GROUP_CONCAT(DISTINCT u.email) emails, MIN(p.created_at) first_at FROM projects p LEFT JOIN users u ON u.id = p.created_by
      WHERE p.origin NOT IN (SELECT origin FROM approved_targets WHERE revoked_at IS NULL) GROUP BY p.origin ORDER BY first_at`).all() as unknown as Pending[];
    const approved = c.db.prepare('SELECT origin, kind, note, approved_at FROM approved_targets WHERE revoked_at IS NULL ORDER BY approved_at DESC').all() as unknown as Approved[];
    const jobs = c.db.prepare('SELECT j.id, p.origin, j.state, j.created_at, j.finished_at, j.metrics_json, j.stop_reason FROM jobs j JOIN projects p ON p.id = j.project_id ORDER BY j.created_at DESC LIMIT 25').all() as unknown as RecentJob[];
    const kinds = (Object.keys(KIND_TEXT) as TargetKind[]).map((k) => `<option value="${k}">${h(KIND_TEXT[k])}</option>`).join('');
    const metric = (m: string | null) => { if (!m) return '—'; const x = JSON.parse(m) as { wallSeconds?: number; cpuSeconds?: number | null; memoryPeakBytes?: number | null; pages?: number }; return `${x.pages ?? '?'} pages · ${x.wallSeconds?.toFixed(0) ?? '?'} s · CPU ${x.cpuSeconds != null ? x.cpuSeconds.toFixed(1) + ' s' : 'n/a'} · peak ${x.memoryPeakBytes != null ? Math.round(x.memoryPeakBytes / 1048576) + ' MB' : 'n/a'}`; };
    const sec = ADMIN_TABS.some((t) => t[0] === c.url.searchParams.get('s')) ? c.url.searchParams.get('s')! : 'overview';
    const tabs = `<nav class="tabs" aria-label="Admin sections">${ADMIN_TABS.map(([k, label]) => `<a href="/admin${k === 'overview' ? '' : '?s=' + k}"${k === sec ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
    const one = (q: string, ...a: string[]) => Number((c.db.prepare(q).get(...a) as { n: number | null }).n ?? 0);
    const since = (d: number) => new Date(Date.now() - d * 86400e3).toISOString();
    const body = sec === 'overview' ? `<div class="stats">${[
        ['Accounts', one('SELECT COUNT(*) n FROM users')], ['Workspaces', one('SELECT COUNT(*) n FROM orgs')],
        ['Inspections, 7 days', one('SELECT COUNT(*) n FROM jobs WHERE created_at >= ?', since(7))], ['Paid entitlements active', one("SELECT COUNT(*) n FROM entitlements WHERE status = 'active' AND source = 'polar'")],
        ['AI spend, 30 days', '$' + (one('SELECT SUM(actual_micros) n FROM ai_usage WHERE at >= ?', since(30)) / 1e6).toFixed(2)], ['Websites waiting', pending.length],
      ].map(([k, v]) => `<div class="stat"><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>
<section class="card"><h2>Execution</h2><p>${paused ? '<span class="b b-bad">Paused</span> No inspection is started and running ones stop at their next heartbeat.' : '<span class="b b-ok">Running</span> Inspections run for approved websites only.'}</p>
${post('/admin/pause', c.token, `<input type="hidden" name="paused" value="${paused ? '0' : '1'}">${button(paused ? 'Resume inspections' : 'Emergency stop: pause all inspections', paused ? 'btn' : 'btn danger')}`)}</section>`
      : sec === 'commerce' ? `${billingPanel(c.db, c.token)}`
      : sec === 'privacy' ? privacyAdmin(c)
      : sec === 'refunds' ? refundAdmin(c)
      : sec === 'policy' ? policyAdmin(c)
      : sec === 'ai' ? `${aiPanel(c.db, !!c.cfg.aiKeyConfigured, h, post, button, c.token)}`
      : sec === 'jobs' ? `${failuresCard(c)}${(() => { const rv = c.db.prepare(`SELECT j.id, p.origin, j.finished_at FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.review_state IN ('pending','in_review') ORDER BY j.finished_at`).all() as { id: string; origin: string; finished_at: string }[];
          return `<section class="card"><h2>AI-assisted reports waiting for review</h2>${rv.length ? rv.map((x) => `<div class="cov"><span>${h(x.origin)}<small>${h(x.id)} · ${when(x.finished_at)}</small></span><a class="btn small ghost" href="/review/${h(x.id)}">Review</a></div>`).join('') : '<p class="muted">Nothing is waiting.</p>'}<p class="muted small">Pilot rule: no AI-assisted observation counts as a confirmed defect, and no report carries an acceptance recommendation, until a person has reviewed it.</p></section>`; })()}<section class="card"><h2>Recent inspections</h2>${jobs.length ? jobs.map((j) => `<div class="cov"><span>${h(j.origin)}<small>${when(j.created_at)} · ${h(j.state)}${j.stop_reason ? ' · ' + h(j.stop_reason) : ''}</small></span><span class="muted small">${metric(j.metrics_json)}</span></div>`).join('') : '<p class="muted">No inspections yet.</p>'}</section>
<section class="card"><h2>Correct or withdraw a report</h2><p class="muted small">Withdraw: the report is wrong because of a Tengvori error (do not rely on it). Correct: its verdict or labels were misleading, the observations stand. The stored report never changes; the correction is shown above it and the person who ran it is emailed.</p>${post('/admin/reports/withdraw', c.token, '<select name="kind" aria-label="Kind"><option value="withdrawn">Withdraw</option><option value="corrected">Correct</option></select> <input name="job" placeholder="Inspection id" required maxlength="16" aria-label="Inspection id"> <input name="superseded_by" placeholder="Newer report id (optional)" maxlength="16" aria-label="Newer report id"><br><input name="reason" placeholder="Reason (English)" required maxlength="500" aria-label="Reason in English" class="wide"><br><input name="reason_mn" placeholder="Шалтгаан (монгол, заавал биш)" maxlength="500" aria-label="Reason in Mongolian" class="wide"> ' + button('Save correction', 'btn small danger'))}</section>`
      : sec === 'security' ? `<section class="card"><h2>Waiting for approval</h2>${pending.length ? pending.map((p) => `<div class="cov"><span><strong>${h(p.origin)}</strong><small>${p.projects} project(s) · ${h(p.emails ?? '')} · since ${when(p.first_at)}</small></span>${post('/admin/targets/approve', c.token, `<input type="hidden" name="origin" value="${h(p.origin)}"><select name="kind" aria-label="Kind">${kinds}</select> <input name="note" placeholder="Why it is allowed" maxlength="200" aria-label="Note"> ${button('Approve', 'btn small')}`, 'inline')}</div>`).join('') : '<p class="muted">Nothing is waiting.</p>'}
<p class="muted small">Approve only websites you own, pilots with written permission, or synthetic environments. Shared-host execution stays limited to these until stronger isolation is verified.</p></section>
<section class="card"><h2>Approved websites</h2>${approved.length ? approved.map((a) => `<div class="cov"><span><strong>${h(a.origin)}</strong><small>${h(KIND_TEXT[a.kind])}${a.note ? ' · ' + h(a.note) : ''} · ${when(a.approved_at)}</small></span>${post('/admin/targets/revoke', c.token, `<input type="hidden" name="origin" value="${h(a.origin)}">${button('Revoke', 'btn small ghost')}`, 'inline')}</div>`).join('') : '<p class="muted">None yet.</p>'}</section>
<section class="card"><h2>GitHub App</h2><p>Source review needs the Tengvori GitHub App. <a href="/admin/github">Open GitHub App setup</a></p></section>
${backupPanel(c.cfg.dataDir)}`
      : (() => { const rows = c.db.prepare('SELECT a.at, a.action, a.target, u.email FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100').all() as { at: string; action: string; target: string; email: string | null }[];
          return `<section class="card"><h2>Audit log</h2><p class="muted small">Latest 100 events. Stored without request bodies or secrets.</p><div class="tablewrap"><table class="tbl"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${when(r.at)}</td><td>${h(r.email ?? 'system')}</td><td><code>${h(r.action)}</code></td><td>${h(r.target.slice(0, 80))}</td></tr>`).join('')}</tbody></table></div></section>`; })();
    return html(page('Platform admin', `<div class="ph"><div><h1>Platform admin</h1><p>Separate from customer workspaces. Every action here is audited.</p></div></div>${tabs}${body}`, c.nav('admin'), c.msg));
  } },
  { method: 'POST', path: /^\/admin\/privacy\/([\w-]{16})$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const st = first(c.form, 'state'); if (!['received', 'in_progress', 'done', 'refused'].includes(st)) throw new HttpError(400, 'Unknown state.');
    const r = c.db.prepare(`UPDATE privacy_requests SET state = ?, outcome = ?, closed_at = CASE WHEN ? IN ('done','refused') THEN ? ELSE NULL END WHERE id = ?`).run(st, first(c.form, 'outcome').slice(0, 200) || null, st, now(), c.params[0]!);
    if (!r.changes) throw new HttpError(404, 'There is no such request.');
    recordRequestEvent(c.db, 'privacy_request_events', c.params[0]!, st, first(c.form, 'outcome').slice(0, 200), c.user!.id);
    auditAdmin(c, 'privacy.request.updated', `${c.params[0]} ${st}`);
    return redirect('/admin?s=privacy');
  } },
  { method: 'POST', path: /^\/admin\/ai$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    try { saveAiSettings(c.db, c.user!.id, first(c.form, 'enabled') === '1', first(c.form, 'platform'), first(c.form, 'workspace')); } catch (e) { throw new HttpError(400, (e as Error).message); }
    auditAdmin(c, 'ai.settings', `enabled=${first(c.form, 'enabled')} platform=${first(c.form, 'platform')} workspace=${first(c.form, 'workspace')}`);
    return redirect('/admin?s=ai');
  } },
  { method: 'POST', path: /^\/admin\/ai\/models$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    await checkModels(c.db, c.cfg.ai?.provider ?? null, c.user!.id);
    return redirect('/admin?s=ai');
  } },
  { method: 'POST', path: /^\/admin\/ai\/features$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const on = Object.fromEntries(AI_FEATURES.map((f) => [f, first(c.form, `f_${f}`) === '1']));
    setAiFeatures(c.db, c.user!.id, on);
    auditAdmin(c, 'ai.features', AI_FEATURES.map((f) => `${f}=${on[f] ? 1 : 0}`).join(' '));
    return redirect('/admin?s=ai');
  } },
  { method: 'POST', path: /^\/admin\/ai\/workspace$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const org = first(c.form, 'org'), usd = first(c.form, 'usd').trim();
    if (!c.db.prepare('SELECT 1 FROM orgs WHERE id = ?').get(org)) throw new HttpError(404, 'There is no such workspace.');
    const micros = usd === '' ? null : Math.round(Number(usd) * 1e6);
    if (micros !== null && (!Number.isFinite(micros) || micros < 0 || micros > 1000e6)) throw new HttpError(400, 'Give a monthly amount between 0 and 1000 USD, or leave it empty for the default.');
    c.db.prepare('INSERT INTO org_settings (org_id, ai_budget_micros) VALUES (?, ?) ON CONFLICT(org_id) DO UPDATE SET ai_budget_micros = excluded.ai_budget_micros').run(org, micros);
    auditAdmin(c, 'ai.workspace_budget', `${org} ${micros === null ? 'default' : micros}`);
    return redirect('/admin?s=ai');
  } },
  { method: 'POST', path: /^\/admin\/pilot$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const id = adminGrant(c);
    auditAdmin(c, 'entitlement.pilot_granted', `${id} ${first(c.form, 'product')} ${first(c.form, 'email')}`);
    return redirect('/admin?s=commerce');
  } },
  { method: 'POST', path: /^\/admin\/checkout$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    adminCheckout(c); auditAdmin(c, 'billing.checkout_paused', first(c.form, 'paused') === '1' ? 'paused' : 'resumed');
    return redirect('/admin?s=commerce');
  } },
  { method: 'POST', path: /^\/admin\/intake$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    adminIntake(c); auditAdmin(c, 'billing.intake_paused', first(c.form, 'paused') === '1' ? 'paused' : 'resumed');
    return redirect('/admin?s=commerce');
  } },
  { method: 'POST', path: /^\/admin\/pilot\/revoke$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    adminRevoke(c); auditAdmin(c, 'entitlement.revoked', first(c.form, 'id'));
    return redirect('/admin?s=commerce');
  } },
  { method: 'POST', path: /^\/admin\/reports\/withdraw$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const job = first(c.form, 'job').trim(), reason = first(c.form, 'reason').trim().slice(0, 500), reasonMn = first(c.form, 'reason_mn').trim().slice(0, 500);
    const kind = first(c.form, 'kind') === 'corrected' ? 'corrected' : 'withdrawn', next = first(c.form, 'superseded_by').trim();
    if (!/^[\w-]{16}$/.test(job) || reason.length < 10) throw new HttpError(400, 'Give the inspection id and a reason of at least 10 characters.');
    const j = c.db.prepare('SELECT project_id, created_by FROM jobs WHERE id = ? AND report_json IS NOT NULL').get(job) as { project_id: string; created_by: string | null } | undefined;
    if (!j) throw new HttpError(404, 'No report for that inspection.');
    // a newer report must belong to the same project and be finished
    if (next && !c.db.prepare('SELECT 1 FROM jobs WHERE id = ? AND project_id = ? AND report_json IS NOT NULL AND id <> ?').get(next, j.project_id, job)) throw new HttpError(400, 'The newer report must be a finished inspection of the same project.');
    const id = c.db.prepare('INSERT INTO report_corrections (job_id, kind, reason, reason_mn, by_user, at, superseded_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(job, kind, reason, reasonMn || null, c.user!.id, now(), next || null).lastInsertRowid;
    auditAdmin(c, `report.${kind}`, job);
    // the person who ran the inspection is told; the mail links to the report and never contains its evidence
    const u = j.created_by ? c.db.prepare('SELECT email, locale FROM users WHERE id = ?').get(j.created_by) as { email: string; locale: string } | undefined : undefined;
    const p = c.db.prepare('SELECT name FROM projects WHERE id = ?').get(j.project_id) as { name: string };
    if (u) {
      const mn = u.locale === 'mn';
      const ok = await deliver(c.db, c.cfg.mailer, branded({ kind: 'report_correction', to: u.email,
        subject: mn ? `Тайлангийн засвар: ${p.name}` : `Report correction: ${p.name}`, preheader: mn ? 'Таны тайлангийн дүгнэлтэд засвар орлоо.' : 'A correction was added to your report.',
        heading: kind === 'withdrawn' ? (mn ? 'Тайланг хүчингүй болгосон.' : 'A report was withdrawn.') : (mn ? 'Тайлангийн дүгнэлтийг зассан.' : 'A report was corrected.'),
        paragraphs: [mn && reasonMn ? reasonMn : reason], cta: { label: mn ? 'Тайланг нээх' : 'Open the report', url: `${c.cfg.baseUrl}/p/${j.project_id}/i/${job}` },
        note: mn ? 'Анхны тайлан өөрчлөгдөөгүй; засвар нь түүний дээр харагдана.' : 'The original report is unchanged; the correction is shown above it.', footer: 'Workspace notification' }));
      if (ok) c.db.prepare('UPDATE report_corrections SET notified_at = ? WHERE id = ?').run(now(), id);
    }
    return redirect('/admin?s=jobs');
  } },
  { method: 'POST', path: /^\/admin\/pause$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const v = first(c.form, 'paused') === '1' ? '1' : '0';
    setSetting(c.db, 'execution_paused', v, c.user!.id);
    auditAdmin(c, v === '1' ? 'platform.paused' : 'platform.resumed', '');
    return redirect('/admin');
  } },
  { method: 'POST', path: /^\/admin\/targets\/approve$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const origin = first(c.form, 'origin'), kind = first(c.form, 'kind') as TargetKind;
    if (!/^https?:\/\/[^\s/]{1,253}$/.test(origin) || !(kind in KIND_TEXT)) throw new HttpError(400, 'Choose a kind for this website.');
    c.db.prepare(`INSERT INTO approved_targets (origin, kind, note, approved_by, approved_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(origin) DO UPDATE SET kind = excluded.kind, note = excluded.note, approved_by = excluded.approved_by, approved_at = excluded.approved_at, revoked_at = NULL`).run(origin, kind, first(c.form, 'note').slice(0, 200), c.user!.id, now());
    auditAdmin(c, 'target.approved', `${origin} ${kind}`);
    const owners = c.db.prepare('SELECT DISTINCT u.email, p.id FROM projects p JOIN users u ON u.id = p.created_by WHERE p.origin = ? AND u.email_verified_at IS NOT NULL').all(origin) as { email: string; id: string }[];
    for (const o of owners) await deliver(c.db, c.cfg.mailer, branded({ kind: 'target-approved', to: o.email, subject: 'Your website is approved for inspection', preheader: `${origin} can now be checked.`, heading: 'Your website is approved.', paragraphs: [`${origin} is approved. You can start the website check now.`], cta: { label: 'Open project', url: `${c.cfg.baseUrl}/p/${o.id}` }, footer: 'Workspace notification' }));
    return redirect('/admin?s=security');
  } },
  { method: 'POST', path: /^\/admin\/targets\/revoke$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const origin = first(c.form, 'origin');
    if (/^https?:\/\/[\w.:-]{1,190}$/.test(origin) && c.db.prepare('SELECT 1 FROM approved_targets WHERE origin = ? AND revoked_at IS NULL').get(origin)) revoke(c.db, c.cfg, 'target', origin, c.user!.id);
    // queued jobs for a revoked website are cancelled; running ones fail at lease or stop when their grant is checked
    c.db.prepare(`UPDATE jobs SET state = 'cancelled', finished_at = ?, stop_reason = 'approval for this website was withdrawn' WHERE state = 'queued' AND project_id IN (SELECT id FROM projects WHERE origin = ?)`).run(now(), origin);
    c.db.prepare(`UPDATE jobs SET cancel_requested = 1 WHERE state = 'running' AND project_id IN (SELECT id FROM projects WHERE origin = ?)`).run(origin);
    auditAdmin(c, 'target.revoked', origin);
    return redirect('/admin?s=security');
  } },
];

/** Recent inspections that did not finish: what failed and why (no customer content, only states and stop reasons). */
function failuresCard(c: Ctx): string {
  const rows = c.db.prepare(`SELECT j.id, j.state, j.stop_reason, j.mode, j.parent_job_id, j.finished_at, j.attempts, j.credit_restored_at, p.origin FROM jobs j JOIN projects p ON p.id = j.project_id
    WHERE j.state IN ('failed','partial','cancelled','expired') ORDER BY j.finished_at DESC LIMIT 30`).all() as { id: string; state: string; stop_reason: string | null; mode: string; parent_job_id: string | null; finished_at: string | null; attempts: number; credit_restored_at: string | null; origin: string }[];
  const byReason = new Map<string, number>(); for (const r of rows) { const k = `${r.state}: ${(r.stop_reason ?? '').replace(/[\w-]{16}/g, '…').slice(0, 80)}`; byReason.set(k, (byReason.get(k) ?? 0) + 1); }
  return `<section class="card"><h2>Inspections that did not finish</h2>${rows.length ? `<p class="muted small">Latest 30. Grouped causes: ${[...byReason].map(([k, n]) => `${h(k)} ×${n}`).join(' · ')}</p><table class="mini"><tr><th>When</th><th>Job</th><th>Kind</th><th>State</th><th>Reason</th><th>Tries</th><th>Credit</th></tr>${rows.map((r) => `<tr><td>${h((r.finished_at ?? '').slice(0, 16).replace('T', ' '))}</td><td>${h(r.id)}<br><small class="muted">${h(r.origin)}</small></td><td>${r.parent_job_id ? 'AI phase' : r.mode === 'agent' ? 'AI-assisted' : 'approved'}</td><td>${h(r.state)}</td><td>${h(r.stop_reason ?? '')}</td><td>${r.attempts}</td><td>${r.credit_restored_at ? 'restored' : ''}</td></tr>`).join('')}</table>` : '<p class="muted">None.</p>'}</section>`;
}
