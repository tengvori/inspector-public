// Phase 4.7 (run 3): what happens to findings after the report.
//   /p/:pid/i/:jid/findings          every finding with severity, expected / observed, evidence links, the developer's
//                                    responses and the buyer's resolutions (append-only history), and the forms to add one
//   /p/:pid/i/:jid/compare           side by side with the inspection it re-ran: fixed, new, persistent, regressed,
//                                    still verified, and no longer comparable (requirement not in both runs, or a new plan)
//   /p/:pid/i/:jid/export.json       share-safe export: decision, requirements, findings, history; no emails, no user ids,
//                                    no credentials, no file paths, no internal settings
// A response or a resolution never changes a verdict or the report: final acceptance belongs to the buyer, and the
// record shows who (by role) decided what and when. Notes are deleted with the inspection (ON DELETE CASCADE).
import type { ReportModel } from '@tengvori/core';
import { atLeast } from './auth.js';
import { now } from './db.js';
import { HttpError, first, html, redirect, type Reply } from './web.js';
import { csrf, h, page } from './views.js';
import { projectOf, jobOf, type Route } from './app.js';

export const DEVELOPER_STATES = ['will_fix', 'fixed_in_build', 'disagree', 'needs_information'] as const;
export const BUYER_STATES = ['still_open', 'resolved', 'accepted_risk', 'waived'] as const;
const LABEL: Record<string, [string, string]> = {
  will_fix: ['Will fix', 'Засна'], fixed_in_build: ['Fixed in a new build', 'Шинэ хувилбарт зассан'], disagree: ['Disagrees', 'Санал нийлэхгүй'], needs_information: ['Needs more information', 'Нэмэлт мэдээлэл хэрэгтэй'],
  still_open: ['Still open', 'Нээлттэй хэвээр'], resolved: ['Resolved (confirm with a retest)', 'Шийдэгдсэн (давтан шалгалтаар баталгаажуулна)'], accepted_risk: ['Accepted as a known risk', 'Мэдэгдэж буй эрсдэл гэж хүлээн авсан'], waived: ['Waived', 'Шаардлагаас чөлөөлсөн'],
};
export interface FindingNote { finding_id: string; kind: 'developer_response' | 'buyer_resolution'; state: string; note: string; role: string; at: string }
export const notesOf = (db: import('./db.js').Db, jobId: string): FindingNote[] =>
  db.prepare('SELECT finding_id, kind, state, note, role, at FROM finding_notes WHERE job_id = ? ORDER BY id').all(jobId) as unknown as FindingNote[];

/** Requirement-level comparison of a re-run with the inspection it re-ran. */
export function compareReports(prev: ReportModel, cur: ReportModel, samePlan: boolean) {
  const p = new Map(prev.requirements.map((r) => [r.id, r.status])), q = new Map(cur.requirements.map((r) => [r.id, r.status]));
  return [...new Set([...p.keys(), ...q.keys()])].map((id) => {
    const a = p.get(id), b = q.get(id);
    const state = a === undefined || b === undefined ? 'not_comparable'
      : a === 'FAIL' && b === 'PASS' ? (samePlan ? 'fixed' : 'not_comparable')
      : a === 'PASS' && b === 'FAIL' ? 'regressed' : a === 'FAIL' && b === 'FAIL' ? 'persistent' : a === 'PASS' && b === 'PASS' ? 'still_verified'
      : b === 'FAIL' ? 'new_failure' : 'not_comparable';
    return { id, statement: (cur.requirements.find((r) => r.id === id) ?? prev.requirements.find((r) => r.id === id))!.statement, before: a ?? '—', after: b ?? '—', state,
      why: a === undefined ? 'not in the earlier inspection' : b === undefined ? 'not in this inspection' : state === 'not_comparable' && !samePlan && a === 'FAIL' && b === 'PASS' ? 'passed under a new plan: re-run the same checks to call it fixed' : '' };
  });
}
const TREND: Record<string, [string, string]> = { fixed: ['Fixed', 'Зассан'], regressed: ['Regressed', 'Буцаж эвдэрсэн'], persistent: ['Still failing', 'Алдаатай хэвээр'], still_verified: ['Still verified', 'Баталгаатай хэвээр'], new_failure: ['New failure', 'Шинэ алдаа'], not_comparable: ['Not comparable', 'Харьцуулах боломжгүй'] };

export const FINDING_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/findings$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!j.report_json) throw new HttpError(404, c.l('The report is not ready.', 'Тайлан бэлэн болоогүй.'));
    const r = JSON.parse(j.report_json) as ReportModel; const ev = j.evidence_json ? JSON.parse(j.evidence_json) as { id: string }[] : [];
    const notes = notesOf(c.db, j.id); const mn = c.lang === 'mn'; const L = (k: string) => (LABEL[k] ? (mn ? LABEL[k]![1] : LABEL[k]![0]) : k);
    const canRespond = atLeast(p.role, 'reviewer'), canResolve = atLeast(p.role, 'admin');
    const opts = (xs: readonly string[]) => xs.map((x) => `<option value="${x}">${h(L(x))}</option>`).join('');
    const body = `<p><a href="/p/${p.id}/i/${j.id}/report">← ${c.l('Report', 'Тайлан')}</a> · <a href="/p/${p.id}/i/${j.id}/compare">${c.l('Compare with the earlier run', 'Өмнөх шалгалттай харьцуулах')}</a> · <a href="/p/${p.id}/i/${j.id}/export.json">${c.l('Share-safe export (JSON)', 'Хуваалцахад аюулгүй экспорт (JSON)')}</a></p>
<p class="muted">${c.l('Responses and resolutions are a record next to the report. They never change a verdict; a fix is confirmed only by re-running the same checks.', 'Хариу, шийдвэр нь тайлангийн хажуудах бүртгэл. Дүгнэлтийг өөрчлөхгүй; засвар нь ижил шалгалтыг дахин ажиллуулахад л баталгаажна.')}</p>
${r.findings.length ? r.findings.map((f, fi) => { const hist = notes.filter((n) => n.finding_id === f.id); const t = mn && f.mn ? f.mn : f;
  return `<section class="card" id="${h(f.id)}"><h2>${h(t.title)} <small class="muted">${h(f.severity)} · ${h(f.status)}</small></h2>
<p><b>${c.l('Expected', 'Хүлээгдэж буй')}:</b> ${h(t.expected)}<br><b>${c.l('Observed', 'Ажигласан')}:</b> ${h(t.observed)}<br><b>${c.l('Where', 'Хаана')}:</b> ${h(f.where)}${f.evidence.length ? `<br><b>${c.l('Evidence', 'Нотолгоо')}:</b> ${f.evidence.map((id) => { const i = ev.findIndex((x) => x.id === id); return i >= 0 ? `<a href="/p/${p.id}/i/${j.id}/ev/${i + 1}">${h(id)}</a>` : h(id); }).join(', ')}` : ''}</p>
<h3>${c.l('History', 'Түүх')}</h3>${hist.length ? `<ol class="history">${hist.map((n) => `<li><b>${h(L(n.state))}</b> — ${n.kind === 'developer_response' ? c.l('developer response', 'хөгжүүлэгчийн хариу') : c.l('buyer resolution', 'худалдан авагчийн шийдвэр')} (${h(n.role)}, ${h(n.at.slice(0, 16).replace('T', ' '))})${n.note ? `<br>${h(n.note)}` : ''}</li>`).join('')}</ol>` : `<p class="muted">${c.l('No responses yet.', 'Хариу алга.')}</p>`}
${canRespond ? `<form method="post" action="/p/${p.id}/i/${j.id}/findings/${fi + 1}" class="stack">${csrf(c.user!.csrf)}<input type="hidden" name="kind" value="developer_response"><label class="field"><span>${c.l('Developer response', 'Хөгжүүлэгчийн хариу')}</span><select name="state">${opts(DEVELOPER_STATES)}</select></label><label class="field"><span>${c.l('Note (optional)', 'Тайлбар (сонголтоор)')}</span><input name="note" maxlength="1000"></label><button>${c.l('Add response', 'Хариу нэмэх')}</button></form>` : ''}
${canResolve ? `<form method="post" action="/p/${p.id}/i/${j.id}/findings/${fi + 1}" class="stack">${csrf(c.user!.csrf)}<input type="hidden" name="kind" value="buyer_resolution"><label class="field"><span>${c.l('Your decision', 'Таны шийдвэр')}</span><select name="state">${opts(BUYER_STATES)}</select></label><label class="field"><span>${c.l('Note (optional)', 'Тайлбар (сонголтоор)')}</span><input name="note" maxlength="1000"></label><button>${c.l('Record decision', 'Шийдвэр бүртгэх')}</button></form>` : ''}</section>`; }).join('') : `<p>${c.l('This inspection has no findings.', 'Энэ шалгалтад олдвор алга.')}</p>`}`;
    return html(page(c.l('Findings', 'Олдворууд'), body, c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/findings\/(\d{1,4})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    const r = j.report_json ? JSON.parse(j.report_json) as ReportModel : null; const fid = r?.findings[Number(c.params[2]) - 1]?.id;
    if (!fid) throw new HttpError(404, c.l('There is no such finding.', 'Ийм олдвор алга.'));
    const kind = first(c.form, 'kind'), state = first(c.form, 'state'), note = first(c.form, 'note').trim().slice(0, 1000);
    if (kind === 'developer_response') { if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, c.l('Your role cannot respond to findings.', 'Таны эрх олдворт хариу өгөх боломжгүй.')); if (!(DEVELOPER_STATES as readonly string[]).includes(state)) throw new HttpError(400, 'Unknown response.'); }
    else if (kind === 'buyer_resolution') { if (!atLeast(p.role, 'admin')) throw new HttpError(403, c.l('Only the buyer (an owner or admin) records the decision.', 'Шийдвэрийг зөвхөн худалдан авагч (эзэмшигч эсвэл админ) бүртгэнэ.')); if (!(BUYER_STATES as readonly string[]).includes(state)) throw new HttpError(400, 'Unknown decision.'); }
    else throw new HttpError(400, 'Unknown note.');
    c.db.prepare('INSERT INTO finding_notes (job_id, org_id, finding_id, kind, state, note, by_user, role, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(j.id, p.org_id, fid, kind, state, note, c.user!.id, p.role, now());
    return redirect(`/p/${p.id}/i/${j.id}/findings?m=saved#${encodeURIComponent(fid)}`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/compare$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    const row = c.db.prepare('SELECT retest_of, plan_id FROM jobs WHERE id = ?').get(j.id) as { retest_of: string | null; plan_id: string };
    const prev = row.retest_of ? c.db.prepare('SELECT id, plan_id, report_json FROM jobs WHERE id = ? AND project_id = ?').get(row.retest_of, p.id) as { id: string; plan_id: string; report_json: string | null } | undefined : undefined;
    if (!j.report_json || !prev?.report_json) return html(page(c.l('Compare', 'Харьцуулах'), `<p>${c.l('This inspection is not a re-run of an earlier one with a report, so there is nothing to compare.', 'Энэ шалгалт тайлантай өмнөх шалгалтын давталт биш тул харьцуулах зүйл алга.')}</p><p><a href="/p/${p.id}/i/${j.id}/report">← ${c.l('Report', 'Тайлан')}</a></p>`, c.nav('home')));
    const same = prev.plan_id === row.plan_id; const rows = compareReports(JSON.parse(prev.report_json) as ReportModel, JSON.parse(j.report_json) as ReportModel, same);
    const mn = c.lang === 'mn';
    const body = `<p><a href="/p/${p.id}/i/${j.id}/report">← ${c.l('Report', 'Тайлан')}</a> · ${c.l('earlier run', 'өмнөх шалгалт')}: <a href="/p/${p.id}/i/${prev.id}/report">${h(prev.id)}</a> · ${same ? c.l('the same checks were re-run', 'ижил шалгалтыг дахин ажиллуулсан') : c.l('a new plan: results are shown side by side but a pass is not called a fix', 'шинэ төлөвлөгөө: үр дүнг зэрэгцүүлж харуулна, гэхдээ PASS-ийг засвар гэж үзэхгүй')}</p>
<table class="table"><thead><tr><th>${c.l('Requirement', 'Шаардлага')}</th><th>${c.l('Before', 'Өмнө')}</th><th>${c.l('Now', 'Одоо')}</th><th>${c.l('Change', 'Өөрчлөлт')}</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${h(x.statement)}</td><td>${h(x.before)}</td><td>${h(x.after)}</td><td><b>${h(mn ? TREND[x.state]![1] : TREND[x.state]![0])}</b>${x.why ? `<br><small class="muted">${h(x.why)}</small>` : ''}</td></tr>`).join('')}</tbody></table>`;
    return html(page(c.l('Compare runs', 'Шалгалтуудыг харьцуулах'), body, c.nav('home')));
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/export\.json$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!j.report_json) throw new HttpError(404, 'The report is not ready.');
    const r = JSON.parse(j.report_json) as ReportModel;
    // share-safe: what was checked and found, and the decisions; never emails, user ids, credentials, paths or settings
    const out = { exportedAt: now(), project: p.name, inspection: j.id, generatedAt: r.generatedAt, environment: r.environment, scopeOrigins: r.scopeOrigins, decision: r.decision.state,
      requirements: r.requirements.map((x) => ({ id: x.id, statement: x.statement, importance: x.importance, status: x.status, reason: x.reason })),
      findings: r.findings.map((f) => ({ id: f.id, title: f.title, severity: f.severity, status: f.status, expected: f.expected, observed: f.observed, where: f.where, evidence: f.evidence, steps: f.steps ?? [] })),
      history: notesOf(c.db, j.id).map((n) => ({ finding: n.finding_id, kind: n.kind, state: n.state, note: n.note, role: n.role, at: n.at })),
      note: 'Responses and resolutions are records next to the report; they do not change any verdict. Final acceptance is the buyer\'s decision.' };
    return { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="tengvori-${j.id}.json"` }, body: JSON.stringify(out, null, 1) } satisfies Reply;
  } },
];
