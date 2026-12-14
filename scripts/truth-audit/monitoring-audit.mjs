// Product truth audit §6 (monitoring): the real scheduler (tickSchedules) driven with SIMULATED time, the real worker and
// browser against a synthetic clinic whose behaviour changes between runs, and the product's own in-memory mail sink.
// The subscription is a pilot entitlement; renewal and expiry are simulated by changing its period in the database
// (webhook-driven renewal, failed renewal, grace, cancellation and refund are covered by the billing test files).
//   npm run build && node scripts/truth-audit/monitoring-audit.mjs
import { harness } from './lib.mjs';
import { startEvalApp } from '../../fixtures/eval-apps/server.mjs';
import { tickSchedules } from '../../packages/control/dist/monitoring.js';

const H = await harness('monitoring');
const { db, say } = H;
let fx = await startEvalApp({ domain: 'clinic' }); const port = Number(new URL(fx.origin).port);
const c = await H.signup('mon-audit@example.test');
const { pid, org } = await H.project(c, fx.origin, 'Clinic monitoring');
const ent = H.credit(org, 'monitoring');
// a 60-day paid period, so the 5th weekly run inside 30 days meets the monthly allowance and not the end of the period
db.prepare('UPDATE entitlements SET period_end = ? WHERE id = ?').run(new Date(Date.now() + 60 * 864e5).toISOString(), ent);
// one approved requirement with a guided check
await c.get(`/p/${pid}/requirements`);
const up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', '# SOW\n- The schedule must show the 14:00 time.\n');
const did = up.location.split('/')[4]; const rv = await c.get(`/p/${pid}/d/${did}`);
await c.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]) });
const opt = (await c.get(`/p/${pid}/checks`)).body.match(/<option value="(R-[0-9a-f]{6})">/)[1];
await c.post(`/p/${pid}/checks`, { requirement: opt, template: 'visible_content', v_path: '/schedule', v_text: '14:00' });
const chk = (await c.get(`/p/${pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)[1]; await c.post(`/p/${pid}/checks/${chk}/approve`, {});
// schedule: ask for daily first
await c.get(`/p/${pid}/monitoring`);
const daily = await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'daily', weekday: '1', hour: '3', tz: 'UTC' });
const s0 = db.prepare('SELECT cadence, next_run_at FROM schedules WHERE project_id = ?').get(pid);
say(`asked for a DAILY schedule → ${daily.status} (${H.text(daily.body).match(/Daily monitoring[^.]*\.[^.]*\./)?.[0] ?? ''}); saved: ${s0?.cadence ?? 'nothing'}; option shown: ${H.text((await c.get(`/p/${pid}/monitoring`)).body).match(/Every day \([^)]*\)/)?.[0] ?? '-'}`);
await c.get(`/p/${pid}/monitoring`); say(`weekly → ${(await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'weekly', weekday: '1', hour: '3', tz: 'UTC' })).status}`);

const timeline = [];
const step = async (label, change) => {
  if (change) { await fx.close(); fx = await startEvalApp({ domain: 'clinic', defects: change === 'fix' ? [] : [change], port }); }
  const s = db.prepare('SELECT state, pause_reason, next_run_at FROM schedules WHERE project_id = ?').get(pid);
  const at = s.next_run_at ? Date.parse(s.next_run_at) : Date.now() + 7 * 864e5;
  const before = H.mails.length;
  const t1 = await tickSchedules(db, H.cfg, at);
  if (t1.started.length) await H.work();
  const t2 = await tickSchedules(db, H.cfg, at + 60_000);
  await new Promise((r) => setTimeout(r, 200));
  const run = t1.started[0] ? db.prepare('SELECT r.transitions_json, r.alerted, r.mailed_at, j.state, j.report_json FROM schedule_runs r JOIN jobs j ON j.id = r.job_id WHERE r.job_id = ?').get(t1.started[0]) : null;
  const verdict = run?.report_json ? JSON.parse(run.report_json).requirements.find((q) => /14:00/.test(q.statement))?.status : null;
  const s2 = db.prepare('SELECT state, pause_reason FROM schedules WHERE project_id = ?').get(pid);
  const row = { label, simulatedTime: new Date(at).toISOString().slice(0, 16), started: t1.started.length, skipped: (t1.skipped ?? []).length, paused: [...t1.paused, ...t2.paused].length, schedule: `${s2.state}${s2.pause_reason ? ` (${s2.pause_reason})` : ''}`, verdict,
    transitions: run?.transitions_json ? JSON.parse(run.transitions_json).map((x) => x.kind) : [], mails: H.mails.slice(before).map((m) => m.subject) };
  timeline.push(row); say(`${label.padEnd(34)} ${row.simulatedTime} started=${row.started} skipped=${row.skipped} schedule=${row.schedule} verdict=${verdict ?? '-'} transitions=${row.transitions.join(',') || '-'} mail=${row.mails.join(' | ') || '-'}`);
};
await step('week 1 (healthy, baseline)');
await step('week 2 (developer breaks 14:00)', 'slot_missing');
await step('week 3 (still broken)');
await step('week 4 (fixed)', 'fix');
await step('week 5 (5th run inside 30 days)');
// renewal: a new period starts (simulated: the entitlement period moves; a verified webhook does this in production)
const t5 = timeline.at(-1);
db.prepare('UPDATE entitlements SET period_start = ?, period_end = ? WHERE id = ?').run(new Date(Date.parse(t5.simulatedTime) + 2 * 864e5).toISOString(), new Date(Date.parse(t5.simulatedTime) + 32 * 864e5).toISOString(), ent);
const paused = db.prepare('SELECT state, pause_reason FROM schedules WHERE project_id = ?').get(pid);
say(`after simulated renewal the schedule is ${paused.state} (${paused.pause_reason ?? '-'})`);
if (paused.state === 'paused') say('STILL PAUSED after the new period (would need the buyer)');
await step('week 6 (new period, resumes by itself)');
// expiry
db.prepare("UPDATE entitlements SET status = 'expired', period_end = ? WHERE id = ?").run(new Date(Date.parse(timeline.at(-1).simulatedTime) + 864e5).toISOString(), ent);
await step('week 7 (subscription expired)');
await H.shot(c, `/p/${pid}/monitoring`, 'monitoring-history');
const history = H.text((await c.get(`/p/${pid}/monitoring`)).body);
H.save('monitoring-audit.json', { askedDaily: { status: daily.status, saved: s0?.cadence }, timeline, mails: H.mails.map((m) => ({ to: m.to, subject: m.subject })), monitoringPage: history.slice(0, 1500) });
await fx.close(); await H.close();
