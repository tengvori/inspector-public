// Business Monitoring (directive §18): the buyer's approved checks re-run on a schedule in the buyer's time zone.
// Each run is compared with the previous scheduled run; only meaningful transitions are mailed (new failure, recovered,
// reduced coverage, missing access, a run that did not finish), one mail per run. Fewer executed checks are never shown
// as an improvement: a finding only counts as recovered when its page was inspected again. Expired permission, test
// access or plan, an unapproved target and an exhausted monthly allowance pause the schedule and ask the buyer to act;
// nothing is charged without a schedule the buyer turned on, and the buyer can turn it off at once.
import { classifyStop, confirmedFailure, OUR_SIDE, pendingFailure, type ReportModel } from '@tengvori/core';
import { type Db, executionPaused, now, targetApproval } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { atLeast } from './auth.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { button, h, page, post } from './views.js';
import { activeGrant, audit, projectOf, signedInFor, startJob, withCorrections, type Config, type Ctx, type Route, fitGrantToPlan } from './app.js';
import { currentPlan } from './billing.js';
import { projectRequirements } from './documents.js';
import { targetAllowed } from './internal.js';

type T = { en: string; mn: string };
export interface Schedule { project_id: string; org_id: string; cadence: 'daily' | 'weekly'; weekday: number; hour: number; tz: string; state: 'active' | 'paused'; pause_reason: string | null; next_run_at: string | null; roles_json: string; created_by: string | null; created_at: string; updated_at: string }
export type TransitionKind = 'infrastructure' | 'baseline' | 'new_failure' | 'recovered' | 'under_review' | 'not_verifiable' | 'reduced_coverage' | 'missing_access' | 'changed_requirements' | 'changed_environment';
export interface Transition { kind: TransitionKind; text: T }
/** transitions worth a mail; the others are shown in the history only */
export const MEANINGFUL: TransitionKind[] = ['infrastructure', 'new_failure', 'recovered', 'not_verifiable', 'reduced_coverage', 'missing_access'];
export const PAUSE: Record<string, T> = {
  plan: { en: 'Business Monitoring is not part of the current plan of this workspace.', mn: 'Энэ ажлын орчны одоогийн багцад Тогтмол хяналт ороогүй байна.' },
  budget: { en: 'This month’s scheduled inspections are used. Monitoring resumes when you turn it on again in the next period.', mn: 'Энэ сарын төлөвлөсөн шалгалтууд дууссан. Дараагийн үед дахин асаахад үргэлжилнэ.' },
  permission: { en: 'The permission to check this website expired or was withdrawn. Confirm it again, then resume.', mn: 'Энэ вэбсайтыг шалгах зөвшөөрлийн хугацаа дууссан эсвэл цуцлагдсан. Дахин баталгаажуулаад үргэлжлүүлнэ үү.' },
  access: { en: 'A test account used by the scheduled checks expired or was removed. Ask your developer to renew test access, then resume.', mn: 'Төлөвлөсөн шалгалтад ашигладаг тест бүртгэлийн хугацаа дууссан эсвэл устсан. Хөгжүүлэгчээсээ тест хандалтыг шинэчлүүлээд үргэлжлүүлнэ үү.' },
  target: { en: 'This website is not approved for inspections at the moment.', mn: 'Энэ вэбсайт одоогоор шалгалтад зөвшөөрөгдөөгүй байна.' },
  owner: { en: 'The person who set up monitoring is no longer in this workspace. Resume it to take it over.', mn: 'Хяналтыг тохируулсан хүн энэ ажлын орчинд байхгүй болсон. Үргэлжлүүлж өөр дээрээ авна уу.' },
  user: { en: 'Paused by a member of the workspace.', mn: 'Ажлын орчны гишүүн түр зогсоосон.' },
};
const DAYS: T[] = [{ en: 'Sunday', mn: 'Ням' }, { en: 'Monday', mn: 'Даваа' }, { en: 'Tuesday', mn: 'Мягмар' }, { en: 'Wednesday', mn: 'Лхагва' }, { en: 'Thursday', mn: 'Пүрэв' }, { en: 'Friday', mn: 'Баасан' }, { en: 'Saturday', mn: 'Бямба' }];
const ZONES = ['Asia/Ulaanbaatar', 'UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Seoul', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Kolkata', 'Australia/Sydney'];
const TERMINAL = ['completed', 'partial', 'failed', 'cancelled', 'expired'];

export const validZone = (tz: string) => { if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false; try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const parts = (ms: number, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday!), hour: Number(p.hour), minute: Number(p.minute) };
};
/** The next moment after `from` when the local time in `tz` is hh:00 (on `weekday` for a weekly schedule). A local
 *  hour skipped by a daylight-saving change is skipped for that day. */
export function nextRun(from: number, s: Pick<Schedule, 'cadence' | 'weekday' | 'hour' | 'tz'>): string {
  const Q = 15 * 60_000;
  for (let t = Math.floor(from / Q) * Q + Q, end = from + 16 * 864e5; t < end; t += Q) {
    const x = parts(t, s.tz);
    if (x.minute === 0 && x.hour === s.hour && (s.cadence === 'daily' || x.day === s.weekday)) return new Date(t).toISOString();
  }
  throw new Error('no next run');
}
export const localTime = (iso: string, tz: string, lang: 'en' | 'mn') => {
  if (lang === 'en') return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ` (${tz})`;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.month}-р сарын ${p.day}, ${DAYS[parts(Date.parse(iso), tz).day]!.mn} ${p.hour}:${p.minute} (${tz})`;
};

// ── comparison of two runs ──
const fkey = (f: ReportModel['findings'][number]) => `${f.category}|${f.title}|${f.where}`;
const inspected = (r: ReportModel) => r.counts.total - r.counts.notVerified;
const COVERED: string[] = ['verified', 'partial', 'action_required'];
const list = (xs: string[], max = 5) => xs.slice(0, max).join('; ') + (xs.length > max ? ` (+${xs.length - max})` : '');

/** What changed between the previous scheduled run and this one. */
export function compareRuns(prev: ReportModel | null, cur: ReportModel | null, state: string, stopReason: string | null): Transition[] {
  if (!cur || state === 'failed' || state === 'cancelled' || state === 'expired')
    return [{ kind: 'infrastructure', text: { en: `The scheduled inspection did not finish (${stopReason ?? state}). Nothing is concluded about your software from this run.`, mn: `Төлөвлөсөн шалгалт дуусаагүй (${stopReason ?? state}). Энэ удаагийн ажиллагаанаас таны програмын талаар дүгнэлт гаргахгүй.` } }];
  if (!prev) return [{ kind: 'baseline', text: { en: 'First scheduled run: later runs are compared with it.', mn: 'Анхны төлөвлөсөн шалгалт: дараагийн шалгалтуудыг үүнтэй харьцуулна.' } }];
  const out: Transition[] = [];
  // only confirmed failures are compared: one under review is neither a new failure nor a recovery (directive 2026-12-14 §2)
  const before = new Set(prev.requirements.filter(confirmedFailure).map((r) => r.id));
  const failedNow = cur.requirements.filter((r) => confirmedFailure(r) && !before.has(r.id)).map((r) => r.statement);
  const fixedNow = cur.requirements.filter((r) => r.status === 'PASS' && before.has(r.id)).map((r) => r.statement);
  const prevF = new Map(prev.findings.filter(confirmedFailure).map((f) => [fkey(f), f]));
  const curF = new Map(cur.findings.filter(confirmedFailure).map((f) => [fkey(f), f]));
  const reviewNow = cur.requirements.filter(pendingFailure).map((r) => r.statement);
  const serious = (f: ReportModel['findings'][number]) => f.severity === 'critical' || f.severity === 'high' || f.severity === 'medium';
  const newF = [...curF.values()].filter((f) => !prevF.has(fkey(f)) && serious(f)).map((f) => `${f.title} (${f.where})`);
  // a finding disappeared only counts as recovered when its page was inspected again in this run
  const seen = new Set(cur.visited);
  const goneF = [...prevF.values()].filter((f) => !curF.has(fkey(f)) && seen.has(f.where)).map((f) => `${f.title} (${f.where})`);
  // an open issue never disappears silently (directive 2026-12-14b §4): a confirmed failure that could not be checked
  // again, or whose page was not inspected again, stays open and is named; a failure under review stays open until a
  // reviewer decides, even when the requirement passes this time
  const curReq = new Map(cur.requirements.map((r) => [r.id, r]));
  const unverified = prev.requirements.filter((r) => before.has(r.id) && (!curReq.has(r.id) || !['PASS', 'FAIL'].includes(curReq.get(r.id)!.status)))
    .map((r) => `${r.statement}${curReq.has(r.id) ? '' : ' (no longer in the approved checks)'}`);
  const unseen = [...prevF.values()].filter((f) => !curF.has(fkey(f)) && !seen.has(f.where)).map((f) => `${f.title} (${f.where}, not inspected this time)`);
  const prevPending = new Set(prev.requirements.filter(pendingFailure).map((r) => r.id));
  const reviewPassed = cur.requirements.filter((r) => prevPending.has(r.id) && !pendingFailure(r) && !confirmedFailure(r)).map((r) => r.statement);
  if (failedNow.length + newF.length) out.push({ kind: 'new_failure', text: { en: `New failure(s): ${list([...failedNow, ...newF])}`, mn: `Шинээр унасан: ${list([...failedNow, ...newF])}` } });
  if (reviewNow.length) out.push({ kind: 'under_review', text: { en: `Failed checks under review (not confirmed defects yet): ${list(reviewNow)}`, mn: `Хянагдаж буй унасан шалгалт (хараахан батлагдсан алдаа биш): ${list(reviewNow)}` } });
  if (reviewPassed.length) out.push({ kind: 'under_review', text: { en: `The earlier failure under review stays open until a reviewer decides, although this run did not fail it: ${list(reviewPassed)}`, mn: `Өмнөх хянагдаж буй алдаа энэ удаа унаагүй ч хянагч шийдэх хүртэл нээлттэй хэвээр: ${list(reviewPassed)}` } });
  if (unverified.length + unseen.length) out.push({ kind: 'not_verifiable', text: { en: `Failed last time and could not be checked again (still open, not counted as fixed): ${list([...unverified, ...unseen])}`, mn: `Өмнө унасан, энэ удаа дахин шалгаж чадаагүй (нээлттэй хэвээр, засагдсан гэж тооцохгүй): ${list([...unverified, ...unseen])}` } });
  if (fixedNow.length + goneF.length) out.push({ kind: 'recovered', text: { en: `Recovered: ${list([...fixedNow, ...goneF])}`, mn: `Засагдсан: ${list([...fixedNow, ...goneF])}` } });
  const lost: string[] = [];
  if (inspected(cur) < inspected(prev)) lost.push(`${inspected(prev) - inspected(cur)} requirement(s) could not be checked this time`);
  if (prev.pages && cur.pages && cur.pages.inspected < prev.pages.inspected) lost.push(`${prev.pages.inspected - cur.pages.inspected} fewer page(s) inspected`);
  const prevCov = new Map(prev.coverage.map((c) => [c.key ?? c.area, c.state]));
  for (const c of cur.coverage) { const b = prevCov.get(c.key ?? c.area); if (b && COVERED.includes(b) && !COVERED.includes(c.state)) lost.push(`${c.area}: ${c.label.toLowerCase()}`); }
  if (lost.length) out.push({ kind: 'reduced_coverage', text: { en: `Less was checked than last time: ${list(lost)}. Missing checks are not counted as fixed.`, mn: `Өмнөхөөс бага хэсгийг шалгасан: ${list(lost)}. Шалгагдаагүй зүйлийг засагдсан гэж тооцохгүй.` } });
  const wasIn = new Set((prev.signIns ?? []).filter((s) => s.outcome === 'signed_in').map((s) => s.role));
  const notIn = (cur.signIns ?? []).filter((s) => wasIn.has(s.role) && s.outcome !== 'signed_in').map((s) => s.role);
  if (notIn.length) out.push({ kind: 'missing_access', text: { en: `Sign-in no longer works for: ${list(notIn)}. Check the test accounts.`, mn: `Дараах эрхээр нэвтэрч чадахгүй болсон: ${list(notIn)}. Тест бүртгэлүүдийг шалгана уу.` } });
  if (prev.planDigest !== cur.planDigest) out.push({ kind: 'changed_requirements', text: { en: 'The approved checks changed since the previous run.', mn: 'Өмнөх шалгалтаас хойш батлагдсан шалгалтууд өөрчлөгдсөн.' } });
  if ((prev.softwareVersion ?? null) !== (cur.softwareVersion ?? null) || prev.environment !== cur.environment) out.push({ kind: 'changed_environment', text: { en: `The environment or software version changed (${prev.softwareVersion ?? '—'} → ${cur.softwareVersion ?? '—'}).`, mn: `Орчин эсвэл програмын хувилбар өөрчлөгдсөн (${prev.softwareVersion ?? '—'} → ${cur.softwareVersion ?? '—'}).` } });
  return out;
}

// ── scheduler ──
const scheduleOf = (db: Db, projectId: string) => db.prepare('SELECT * FROM schedules WHERE project_id = ?').get(projectId) as Schedule | undefined;
/** Daily runs need an allowance of a run a day; synthetic targets (the demo) are never charged. */
export function allowance(db: Db, orgId: string, origin: string, at = Date.now(), projectId: string | null = null): { allowed: boolean; perMonth: number; daily: boolean; synthetic: boolean } {
  const synthetic = targetApproval(db, origin)?.kind === 'synthetic';
  const p = currentPlan(db, orgId, at, projectId).product;
  const perMonth = synthetic ? 31 : p.features.scheduled ? p.limits.scheduledPerMonth : 0;
  return { allowed: synthetic || p.features.scheduled, perMonth, daily: perMonth >= 31, synthetic };
}
/** A scheduled run counts against the allowance unless it ended before any check ran (a failure or cancellation on our side). */
const COUNTED = `NOT (j.state IN ('failed','cancelled') AND COALESCE(json_extract(j.report_json, '$.checksRun'), 0) = 0)`;
export const usedThisPeriod = (db: Db, orgId: string, at: number, projectId: string | null = null) => {
  const e = currentPlan(db, orgId, at, projectId).entitlement;
  const since = e?.period_start && Date.parse(e.period_start) > at - 31 * 864e5 ? e.period_start : new Date(at - 30 * 864e5).toISOString();
  // a project's own subscription counts that project's runs; a workspace-wide plan counts the workspace's
  return e?.project_id
    ? (db.prepare(`SELECT COUNT(*) n FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.project_id = ? AND r.due_at >= ? AND ${COUNTED}`).get(e.project_id, since) as { n: number }).n
    : (db.prepare(`SELECT COUNT(*) n FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.org_id = ? AND r.due_at >= ? AND ${COUNTED}`).get(orgId, since) as { n: number }).n;
};

async function pause(db: Db, cfg: Config, s: Schedule, reason: keyof typeof PAUSE) {
  db.prepare(`UPDATE schedules SET state = 'paused', pause_reason = ?, next_run_at = NULL, updated_at = ? WHERE project_id = ?`).run(reason, now(), s.project_id);
  db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, NULL, ?, ?, ?)').run(s.org_id, 'monitoring.paused', `${s.project_id} ${reason}`, now());
  if (reason !== 'user') await mailTo(db, cfg, s, 'paused', PAUSE[reason]!, []);
}

/** True when the mail was handed to the provider (false: no recipient, suppressed, or the provider failed). */
async function mailTo(db: Db, cfg: Config, s: Schedule, kind: 'paused' | 'changes', lead: T, items: Transition[], jobId?: string): Promise<boolean> {
  const u = s.created_by ? db.prepare('SELECT email, locale FROM users WHERE id = ?').get(s.created_by) as { email: string; locale: string } | undefined : undefined;
  const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id) as { name: string } | undefined;
  if (!u || !p) return false;
  const mn = u.locale === 'mn', t = (x: T) => (mn ? x.mn : x.en);
  const url = jobId ? `${cfg.baseUrl}/p/${s.project_id}/i/${jobId}` : `${cfg.baseUrl}/p/${s.project_id}/monitoring`;
  const subject = kind === 'paused' ? (mn ? `Тогтмол хяналт түр зогслоо: ${p.name}` : `Monitoring paused: ${p.name}`) : (mn ? `Тогтмол хяналт: ${p.name}-д өөрчлөлт илэрлээ` : `Monitoring: changes in ${p.name}`);
  return deliver(db, cfg.mailer, branded({ kind: `monitoring_${kind}`, to: u.email, subject, preheader: t(lead), heading: kind === 'paused' ? (mn ? 'Тогтмол хяналт түр зогслоо.' : 'Monitoring is paused.') : (mn ? 'Сүүлийн шалгалтаас хойш өөрчлөгдсөн зүйлс.' : 'What changed since the last run.'),
    paragraphs: [t(lead), ...items.map((x) => t(x.text))], cta: { label: kind === 'paused' ? (mn ? 'Хяналтыг нээх' : 'Open monitoring') : (mn ? 'Тайланг нээх' : 'Open the report'), url },
    note: mn ? 'Та энэ хяналтыг хүссэн үедээ унтрааж болно.' : 'You can turn monitoring off at any time.', footer: 'Workspace notification' }));
}

/** Start due runs and evaluate finished ones. Runs every minute in the server process. */
function skip(db: Db, s: Schedule, at: number, why: string) {
  db.prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE project_id = ?').run(nextRun(at, s), now(), s.project_id);
  db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, NULL, ?, ?, ?)').run(s.org_id, 'monitoring.skipped', `${s.project_id} ${s.next_run_at ?? ''} ${why}`.slice(0, 280), now());
}
export async function tickSchedules(db: Db, cfg: Config, at = Date.now()): Promise<{ started: string[]; paused: string[]; skipped: string[]; evaluated: string[] }> {
  const r = { started: [] as string[], paused: [] as string[], skipped: [] as string[], evaluated: [] as string[] };
  if (!executionPaused(db)) {
    // restoration: monitoring paused because the plan lapsed resumes by itself once a verified renewal makes it allowed again
    for (const s of db.prepare(`SELECT * FROM schedules WHERE state = 'paused' AND pause_reason IN ('plan','budget')`).all() as unknown as Schedule[]) {
      const p = db.prepare('SELECT origin FROM projects WHERE id = ? AND archived_at IS NULL').get(s.project_id) as { origin: string } | undefined;
      const al = p ? allowance(db, s.org_id, p.origin, at, s.project_id) : null;
      if (!p || !al!.allowed || (!al!.synthetic && usedThisPeriod(db, s.org_id, at, s.project_id) >= al!.perMonth)) continue;
      db.prepare(`UPDATE schedules SET state = 'active', pause_reason = NULL, next_run_at = ?, updated_at = ? WHERE project_id = ? AND state = 'paused' AND pause_reason IN ('plan','budget')`).run(nextRun(at, s), now(), s.project_id);
      db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, NULL, ?, ?, ?)').run(s.org_id, 'monitoring.resumed', `${s.project_id} ${s.pause_reason === 'budget' ? 'new allowance period' : 'plan renewed'}`, now());
    }
    const due = db.prepare(`SELECT * FROM schedules WHERE state = 'active' AND next_run_at <= ? ORDER BY next_run_at LIMIT 20`).all(new Date(at).toISOString()) as unknown as Schedule[];
    for (const s of due) {
      const p = db.prepare('SELECT id, org_id, origin FROM projects WHERE id = ?').get(s.project_id) as { id: string; org_id: string; origin: string };
      const member = s.created_by ? db.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?').get(s.org_id, s.created_by) as { role: string } | undefined : undefined;
      const a = allowance(db, s.org_id, p.origin, at, p.id);
      const g0 = activeGrant(db, p.id); const g = g0 ? fitGrantToPlan(db, p, g0) : null;
      const why: keyof typeof PAUSE | null = !member || !atLeast(member.role as never, 'reviewer') ? 'owner' : !a.allowed ? 'plan' : !g ? 'permission' : !targetAllowed(db, cfg, p.origin) ? 'target' : null;
      if (why) { await pause(db, cfg, s, why); r.paused.push(s.project_id); continue; }
      // the month's runs are used (a fifth weekly run in a month with four included): this occurrence is skipped and
      // recorded, and the schedule continues by itself (phase 1.6: never a pause that needs the buyer to resume)
      if (!a.synthetic && usedThisPeriod(db, s.org_id, at, p.id) >= a.perMonth) { skip(db, s, at, `this period's ${a.perMonth} runs are used`); r.skipped.push(s.project_id); continue; }
      const si = signedInFor(db, cfg, p, g!.grant);
      const roles = new Set(si.access.map((x) => x.role));
      if ((JSON.parse(s.roles_json) as string[]).some((x) => !roles.has(x))) { await pause(db, cfg, s, 'access'); r.paused.push(s.project_id); continue; }
      const next = nextRun(at, s);
      const busy = db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND state IN ('queued','running')`).get(p.id);
      if (busy) { db.prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE project_id = ?').run(next, now(), p.id); continue; }
      try {
        // the comparison base: the latest finished, uncorrected run that did not stop on Tengvori's side
        const base = (db.prepare('SELECT r.job_id, j.stop_reason FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.project_id = ? AND r.evaluated_at IS NOT NULL AND j.report_json IS NOT NULL AND j.state IN (\'completed\',\'partial\') AND NOT EXISTS (SELECT 1 FROM report_corrections c WHERE c.job_id = j.id) ORDER BY r.due_at DESC LIMIT 20').all(p.id) as { job_id: string; stop_reason: string | null }[])
          .find((x) => !OUR_SIDE.has(classifyStop(x.stop_reason ?? 'completed')));
        const jobId = startJob(db, p, g!.grant, s.created_by!, null, projectRequirements(db, cfg, p.id), si);
        db.prepare('INSERT INTO schedule_runs (job_id, project_id, org_id, due_at, baseline_job_id) VALUES (?, ?, ?, ?, ?)').run(jobId, p.id, s.org_id, s.next_run_at!, base?.job_id ?? null);
        db.prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE project_id = ?').run(next, now(), p.id);
        r.started.push(jobId);
      } catch (e) {
        if (e instanceof HttpError && e.status === 402) { skip(db, s, at, 'the plan has no inspection left this period'); r.skipped.push(s.project_id); continue; }
        // a workspace limit (429) or a transient error skips this occurrence; the next one is scheduled
        console.error(new Date(at).toISOString(), 'monitoring start', s.project_id, e instanceof Error ? e.message : e);
        db.prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE project_id = ?').run(next, now(), p.id);
      }
    }
  }
  const done = db.prepare(`SELECT r.job_id, r.project_id, r.baseline_job_id, j.state, j.report_json, j.stop_reason FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.evaluated_at IS NULL AND j.state IN (${TERMINAL.map(() => '?').join(',')}) LIMIT 50`).all(...TERMINAL) as { job_id: string; project_id: string; baseline_job_id: string | null; state: string; report_json: string | null; stop_reason: string | null }[];
  for (const d of done) {
    const b = d.baseline_job_id ? db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(d.baseline_job_id) as { report_json: string | null } | undefined : undefined;
    const prev = b?.report_json ? withCorrections(db, d.baseline_job_id!, JSON.parse(b.report_json) as ReportModel) : null;
    const cur = d.report_json ? JSON.parse(d.report_json) as ReportModel : null;
    const tr = compareRuns(prev && !prev.corrections?.length ? prev : null, cur, d.state, d.stop_reason);
    // a run that did not finish right after another one that did not finish is not mailed again
    const lastInfra = tr[0]?.kind === 'infrastructure' && (db.prepare(`SELECT transitions_json FROM schedule_runs WHERE project_id = ? AND evaluated_at IS NOT NULL ORDER BY due_at DESC LIMIT 1`).get(d.project_id) as { transitions_json: string } | undefined)?.transitions_json?.includes('"infrastructure"');
    const alert = tr.some((x) => MEANINGFUL.includes(x.kind)) && !lastInfra;
    // evaluated once (recorded before mailing, so a crash cannot evaluate or alert twice); the mail itself is an outbox entry
    db.prepare('UPDATE schedule_runs SET evaluated_at = ?, transitions_json = ?, alerted = ? WHERE job_id = ?').run(now(), JSON.stringify(tr), alert ? 1 : 0, d.job_id);
    r.evaluated.push(d.job_id);
  }
  await sendAlerts(db, cfg);
  return r;
}

const MAX_ALERT_ATTEMPTS = 5;
/** Outbox: mail each evaluated alert exactly once; a provider failure is retried on later ticks, up to 5 attempts. */
async function sendAlerts(db: Db, cfg: Config): Promise<void> {
  const due = db.prepare(`SELECT job_id, project_id, due_at, transitions_json FROM schedule_runs WHERE alerted = 1 AND mailed_at IS NULL AND mail_attempts < ? ORDER BY evaluated_at LIMIT 20`).all(MAX_ALERT_ATTEMPTS) as { job_id: string; project_id: string; due_at: string; transitions_json: string }[];
  for (const a of due) {
    // claim the attempt first: two server processes never mail the same alert in the same attempt
    if (db.prepare('UPDATE schedule_runs SET mail_attempts = mail_attempts + 1 WHERE job_id = ? AND mailed_at IS NULL AND mail_attempts < ?').run(a.job_id, MAX_ALERT_ATTEMPTS).changes !== 1) continue;
    const s = scheduleOf(db, a.project_id);
    if (!s) { db.prepare('UPDATE schedule_runs SET mail_attempts = ? WHERE job_id = ?').run(MAX_ALERT_ATTEMPTS, a.job_id); continue; }   // turned off: nothing to send
    const when = a.due_at.slice(0, 16).replace('T', ' ');
    const ok = await mailTo(db, cfg, s, 'changes', { en: `Scheduled inspection of ${when} UTC.`, mn: `${when} UTC-ийн төлөвлөсөн шалгалт.` }, (JSON.parse(a.transitions_json) as Transition[]).filter((x) => MEANINGFUL.includes(x.kind)), a.job_id);
    if (ok) db.prepare('UPDATE schedule_runs SET mailed_at = ? WHERE job_id = ?').run(now(), a.job_id);
  }
}

// ── pages ──
const KIND_TONE: Record<TransitionKind, string> = { infrastructure: 'warn', baseline: 'muted', new_failure: 'bad', recovered: 'ok', under_review: 'warn', not_verifiable: 'warn', reduced_coverage: 'warn', missing_access: 'warn', changed_requirements: 'muted', changed_environment: 'muted' };
const KIND_TEXT: Record<TransitionKind, T> = { infrastructure: { en: 'Did not finish', mn: 'Дуусаагүй' }, baseline: { en: 'Baseline', mn: 'Суурь' }, new_failure: { en: 'New failure', mn: 'Шинэ алдаа' }, recovered: { en: 'Recovered', mn: 'Засагдсан' }, under_review: { en: 'Under review', mn: 'Хянагдаж байна' }, not_verifiable: { en: 'Not verifiable', mn: 'Шалгаж чадаагүй' }, reduced_coverage: { en: 'Less checked', mn: 'Бага шалгасан' }, missing_access: { en: 'Access', mn: 'Хандалт' }, changed_requirements: { en: 'Checks changed', mn: 'Шалгалт өөрчлөгдсөн' }, changed_environment: { en: 'Environment changed', mn: 'Орчин өөрчлөгдсөн' } };

function monitoringPage(c: Ctx, pid: string) {
  const p = projectOf(c, pid);
  const s = scheduleOf(c.db, p.id); const a = allowance(c.db, p.org_id, p.origin, Date.now(), p.id);
  const t = (x: T) => (c.lang === 'mn' ? x.mn : x.en);
  const runs = c.db.prepare('SELECT r.job_id, r.due_at, r.transitions_json, r.alerted, r.mailed_at, r.mail_attempts, j.state FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.project_id = ? ORDER BY r.due_at DESC LIMIT 20').all(p.id) as { job_id: string; due_at: string; transitions_json: string | null; alerted: number; mailed_at: string | null; mail_attempts: number; state: string }[];
  const tz = s?.tz ?? (c.lang === 'mn' ? 'Asia/Ulaanbaatar' : 'UTC');
  const canEdit = atLeast(p.role, 'reviewer');
  const form = canEdit && a.allowed ? post(`/p/${p.id}/monitoring`, c.token, `<input type="hidden" name="op" value="save">
<label class="field"><span>${c.l('How often', 'Хэр давтамжтай')}</span><select name="cadence"><option value="weekly"${s?.cadence !== 'daily' ? ' selected' : ''}>${c.l('Every week', 'Долоо хоног бүр')}</option>${a.daily ? `<option value="daily"${s?.cadence === 'daily' ? ' selected' : ''}>${c.l('Every day', 'Өдөр бүр')}</option>` : `<option value="daily" disabled>${c.l(`Every day (not in this plan: ${a.perMonth} runs a month)`, `Өдөр бүр (энэ багцад байхгүй: сард ${a.perMonth} шалгалт)`)}</option>`}</select>${a.daily ? '' : `<small>${c.l(`Your plan includes ${a.perMonth} scheduled inspections a month, so runs are weekly.`, `Таны багцад сард ${a.perMonth} төлөвлөсөн шалгалт багтдаг тул долоо хоног бүр ажиллана.`)}</small>`}</label>
<label class="field"><span>${c.l('Day (weekly runs)', 'Гараг (долоо хоног бүрийн)')}</span><select name="weekday">${DAYS.map((d, i) => `<option value="${i}"${(s?.weekday ?? 1) === i ? ' selected' : ''}>${h(t(d))}</option>`).join('')}</select></label>
<label class="field"><span>${c.l('Time', 'Цаг')}</span><select name="hour">${Array.from({ length: 24 }, (_, i) => `<option value="${i}"${(s?.hour ?? 3) === i ? ' selected' : ''}>${String(i).padStart(2, '0')}:00</option>`).join('')}</select><small>${c.l('Choose a quiet hour for your users.', 'Хэрэглэгч цөөн байдаг цагийг сонгоно уу.')}</small></label>
<label class="field"><span>${c.l('Time zone', 'Цагийн бүс')}</span><input name="tz" list="tz-list" value="${h(tz)}" maxlength="60" required><datalist id="tz-list">${ZONES.map((z) => `<option value="${z}">`).join('')}</datalist></label>
${button(s ? c.l('Save schedule', 'Хуваарь хадгалах') : c.l('Turn on monitoring', 'Хяналтыг асаах'))}`) : '';
  const status = !s ? '' : s.state === 'active'
    ? `<p class="notice ok"><strong>${c.l('On.', 'Асаалттай.')}</strong> ${c.l('Next run', 'Дараагийн шалгалт')}: ${h(localTime(s.next_run_at!, s.tz, c.lang))}</p>`
    : `<p class="notice"><strong>${c.l('Paused.', 'Түр зогссон.')}</strong> ${h(t(PAUSE[s.pause_reason ?? 'user'] ?? PAUSE.user!))}</p>`;
  const controls = s && canEdit ? `<div class="actions">${s.state === 'active' ? post(`/p/${p.id}/monitoring`, c.token, `<input type="hidden" name="op" value="pause">${button(c.l('Pause', 'Түр зогсоох'), 'btn ghost')}`, 'inline') : a.allowed ? post(`/p/${p.id}/monitoring`, c.token, `<input type="hidden" name="op" value="resume">${button(c.l('Resume', 'Үргэлжлүүлэх'), 'btn')}`, 'inline') : ''}${post(`/p/${p.id}/monitoring`, c.token, `<input type="hidden" name="op" value="off">${button(c.l('Turn off', 'Унтраах'), 'btn ghost')}`, 'inline')}</div>` : '';
  const offer = a.allowed ? '' : `<p class="notice">${c.l('Business Monitoring is not on sale yet. During early access it is open to pilot customers: write to hello@tengvori.com.', 'Тогтмол хяналт хараахан худалдаанд гараагүй. Эрт хандалтын үед pilot хэрэглэгчдэд нээлттэй: hello@tengvori.com хаягаар бичнэ үү.')}</p>`;
  const skipped = c.db.prepare(`SELECT target, at FROM audit WHERE org_id = ? AND action = 'monitoring.skipped' AND target LIKE ? ORDER BY at DESC LIMIT 5`).all(p.org_id, `${p.id} %`) as { target: string; at: string }[];
  const skippedNote = skipped.length ? `<p class="notice">${c.l(`Skipped runs (the plan's runs for that period were used; the schedule continues by itself): ${skipped.map((x) => h(x.target.split(' ')[1]?.slice(0, 10) ?? x.at.slice(0, 10))).join(', ')}.`, `Алгассан шалгалт (тухайн хугацааны багцын шалгалт дууссан; хуваарь өөрөө үргэлжилнэ): ${skipped.map((x) => h(x.target.split(' ')[1]?.slice(0, 10) ?? x.at.slice(0, 10))).join(', ')}.`)}</p>` : '';
  const history = runs.length ? `<section class="card"><h2>${c.l('Scheduled runs', 'Төлөвлөсөн шалгалтууд')}</h2><div class="list">${runs.map((r) => { const tr = r.transitions_json ? JSON.parse(r.transitions_json) as Transition[] : null; return `<a class="item" href="/p/${p.id}/i/${r.job_id}"><div><strong>${h(localTime(r.due_at, tz, c.lang))}</strong><small>${tr ? tr.map((x) => h(t(x.text))).join('<br>') || c.l('No change since the previous run.', 'Өмнөх шалгалтаас хойш өөрчлөлтгүй.') : c.l('Running or waiting…', 'Ажиллаж эсвэл хүлээж байна…')}</small></div><div>${tr ? (tr.length ? tr.map((x) => `<span class="b b-${KIND_TONE[x.kind]}">${h(t(KIND_TEXT[x.kind]))}</span>`).join(' ') : `<span class="b b-ok">${c.l('No change', 'Өөрчлөлтгүй')}</span>`) : ''}${r.alerted && !r.mailed_at ? ` <span class="b b-warn">${r.mail_attempts >= MAX_ALERT_ATTEMPTS ? c.l('Email not delivered', 'Имэйл хүргэгдээгүй') : c.l('Email pending', 'Имэйл хүлээгдэж байна')}</span>` : ''}</div></a>`; }).join('')}</div></section>` : '';
  return html(page(c.l('Monitoring', 'Тогтмол хяналт'), `<div class="narrow"><p class="eyebrow"><a href="/p/${p.id}">${h(p.name)}</a></p><h1>${c.l('Monitoring', 'Тогтмол хяналт')}</h1>
<p class="lead">${c.l('Re-run the checks you approved on a schedule and get an email only when something changes: a new failure, a recovery, less coverage or lost access.', 'Батлагдсан шалгалтуудаа хуваарийн дагуу давтан ажиллуулж, зөвхөн өөрчлөлт гарахад имэйл авна: шинэ алдаа, засагдсан зүйл, шалгалтын хүрээ багассан эсвэл хандалт алдагдсан.')}</p>
${offer}${status}${skippedNote}${controls}${form ? `<section class="card">${form}</section>` : ''}
<p class="muted small">${c.l('Runs use the same read-only checks and test accounts you approved. If permission, a test account or your plan expires, monitoring pauses and we email you; nothing is charged while it is paused.', 'Шалгалт нь таны баталсан зөвхөн унших шалгалт, тест бүртгэлийг ашиглана. Зөвшөөрөл, тест бүртгэл эсвэл багцын хугацаа дуусвал хяналт түр зогсож, имэйлээр мэдэгдэнэ; зогссон үед төлбөр тооцохгүй.')}</p>
${history}</div>`, c.nav('home'), c.msg));
}

export const MONITORING_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/monitoring$/, need: 'user', handler: (c) => monitoringPage(c, c.params[0]!) },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/monitoring$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!c.user!.verified) throw new HttpError(403, 'Confirm your email address first.');
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Your role cannot change monitoring.');
    const op = first(c.form, 'op'); const s = scheduleOf(c.db, p.id);
    if (op === 'off') { c.db.prepare('DELETE FROM schedules WHERE project_id = ?').run(p.id); audit(c, p.org_id, 'monitoring.off', p.id); return redirect(`/p/${p.id}/monitoring?m=monitor_off`); }
    if (op === 'pause' && s) { c.db.prepare(`UPDATE schedules SET state = 'paused', pause_reason = 'user', next_run_at = NULL, updated_at = ? WHERE project_id = ?`).run(now(), p.id); audit(c, p.org_id, 'monitoring.paused', p.id); return redirect(`/p/${p.id}/monitoring?m=monitor_paused`); }
    const a = allowance(c.db, p.org_id, p.origin, Date.now(), p.id);
    if (!a.allowed) throw new HttpError(402, 'Business Monitoring is not part of your plan. During early access it is open to pilot customers: write to hello@tengvori.com.');
    const g = activeGrant(c.db, p.id); if (!g) throw new HttpError(400, 'Confirm permission first.');
    const roles = JSON.stringify(signedInFor(c.db, c.cfg, p, g.grant).access.map((x) => x.role));
    if (op === 'resume' && s) {
      c.db.prepare(`UPDATE schedules SET state = 'active', pause_reason = NULL, next_run_at = ?, roles_json = ?, created_by = ?, updated_at = ? WHERE project_id = ?`).run(nextRun(Date.now(), s), roles, c.user!.id, now(), p.id);
      audit(c, p.org_id, 'monitoring.resumed', p.id); return redirect(`/p/${p.id}/monitoring?m=monitor_on`);
    }
    if (op !== 'save') throw new HttpError(400, 'Unknown action.');
    // a cadence the plan does not include is refused with the reason, never silently changed (truth audit D7)
    if (first(c.form, 'cadence') === 'daily' && !a.daily) throw new HttpError(400, c.l(`Daily monitoring needs a run every day, and your plan includes ${a.perMonth} runs a month. Choose a weekly schedule.`, `Өдөр бүрийн хяналтад өдөр бүр шалгалт хэрэгтэй, таны багцад сард ${a.perMonth} шалгалт багтдаг. Долоо хоног бүрийн хуваарь сонгоно уу.`));
    const cadence = first(c.form, 'cadence') === 'daily' ? 'daily' : 'weekly';
    const weekday = Number(first(c.form, 'weekday')), hour = Number(first(c.form, 'hour')), tz = first(c.form, 'tz').trim();
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Number.isInteger(hour) || hour < 0 || hour > 23) throw new HttpError(400, 'Choose a day and an hour.');
    if (!validZone(tz)) throw new HttpError(400, 'Choose a time zone from the list, such as Asia/Ulaanbaatar.');
    const next = nextRun(Date.now(), { cadence, weekday, hour, tz });
    c.db.prepare(`INSERT INTO schedules (project_id, org_id, cadence, weekday, hour, tz, state, next_run_at, roles_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET cadence = excluded.cadence, weekday = excluded.weekday, hour = excluded.hour, tz = excluded.tz, state = 'active', pause_reason = NULL, next_run_at = excluded.next_run_at, roles_json = excluded.roles_json, created_by = excluded.created_by, updated_at = excluded.updated_at`)
      .run(p.id, p.org_id, cadence, weekday, hour, tz, next, roles, c.user!.id, now(), now());
    audit(c, p.org_id, 'monitoring.on', `${p.id} ${cadence} ${hour}h ${tz}`);
    return redirect(`/p/${p.id}/monitoring?m=monitor_on`);
  } },
];
