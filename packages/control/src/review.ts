// AI-assisted pilot review (directive 2026-12-13 §6). Which checks are AI-proposed is trusted provenance recorded by the
// server when an approved AI proposal joins a plan, never a check's id. A person decides each AI-assisted finding and
// requirement separately — confirmed (with a reason and evidence), rejected, or needs more evidence; opening a report or a
// bulk acknowledgement confirms nothing. Decisions are append-only (history, reviewer, time), the stored report never
// changes, and decisions are applied when it is shown. Reviewing is separate from platform administration: a reviewer
// is assigned to one inspection for a limited time, needs two-step verification and a fresh code, and sees only that
// inspection's report and evidence, and only when the workspace allowed reviewers (Tengvori's own targets excepted).
import { revoke } from './retention.js';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { renderReportHtml, traceStatus, type ItemReview, type ReportModel, type ReviewDecision, type TestCase } from '@tengvori/core';
import { type Db, newId, now, targetApproval, tx } from './db.js';
import { HttpError, all, first, html, redirect } from './web.js';
import { button, field, h, page, post, when } from './views.js';
import { checkTotp, hasTotp } from './settings.js';
import { atLeast } from './auth.js';
import { orgOf, withCorrections, type Ctx, type Route } from './app.js';
import { isPlatformAdmin } from './admin.js';

const STEPUP_MS = 30 * 60_000;
const MAX_ASSIGN_DAYS = 7;

// ── provenance ──
/** Record that these checks of a plan came from an approved AI proposal (server-side; ids and titles are not trusted). */
export function recordProvenance(db: Db, planId: string, cases: TestCase[], proposalId: string | null) {
  const ins = db.prepare(`INSERT OR IGNORE INTO provenance (plan_id, kind, item_id, source, ref, created_at) VALUES (?, 'case', ?, 'ai', ?, ?)`);
  for (const c of cases) ins.run(planId, c.id, proposalId, now());
}
export const aiCaseIdsOf = (db: Db, planId: string): string[] =>
  (db.prepare(`SELECT item_id FROM provenance WHERE plan_id = ? AND kind = 'case' AND source = 'ai' ORDER BY item_id`).all(planId) as { item_id: string }[]).map((x) => x.item_id);

// ── review items and decisions ──
export interface ReviewItem { kind: 'requirement' | 'finding'; id: string; title: string; result: string; evidence: string[] }
/** What a person has to decide: requirements whose pass or failure rests on an AI-proposed check, and findings of such checks.
 *  Suggestions (an AI assumption, no result) are never reviewable into a verified result. */
export function reviewItems(r: ReportModel): ReviewItem[] {
  if (!r.project.assisted) return [];
  return [
    ...r.requirements.filter((q) => q.ai && (q.status === 'PASS' || q.status === 'FAIL')).map((q) => ({ kind: 'requirement' as const, id: q.id, title: q.statement, result: q.status, evidence: q.evidence ?? [] })),
    ...r.findings.filter((f) => f.confidence === 'ai_assisted').map((f) => ({ kind: 'finding' as const, id: f.id, title: f.title, result: f.status, evidence: f.evidence })),
  ];
}
interface DecisionRow { id: string; item_kind: string; item_id: string; decision: ReviewDecision; reason: string; evidence_json: string; reviewer_id: string | null; independent: number; previous_id: string | null; at: string }
export function latestDecisions(db: Db, jobId: string): Map<string, DecisionRow> {
  const out = new Map<string, DecisionRow>();
  for (const d of db.prepare('SELECT * FROM review_decisions WHERE job_id = ? ORDER BY at, rowid').all(jobId) as unknown as DecisionRow[]) out.set(`${d.item_kind}:${d.item_id}`, d);
  return out;
}
const asReview = (d: DecisionRow): ItemReview => ({ decision: d.decision, reason: d.reason, at: d.at, evidence: JSON.parse(d.evidence_json) as string[], independent: d.independent === 1 });
const final = (d?: DecisionRow) => d?.decision === 'confirmed' || d?.decision === 'rejected';

/** The report as shown: each decision applied to its own item only. The machine verdict (status) never changes; a failure's
 *  customer-facing state does (directive 2026-12-14 §2): confirmed → counted as a failure; rejected → not verified, never a
 *  pass, kept visible as rejected; needs more evidence and undecided → still under review, outside the failure counts. */
export function applyReview(db: Db, jobId: string, r: ReportModel): ReportModel {
  if (!r.project.assisted) return r;
  const items = reviewItems(r);
  const d = latestDecisions(db, jobId);
  const corrections = [...(r.corrections ?? [])];
  const counts = { ...r.counts }, buyerCounts = r.buyerCounts ? { ...r.buyerCounts } : undefined;
  // move one requirement between the summary counts (AI-assisted items are always buyer requirements, never generic checks)
  const move = (from: 'verified' | 'failed' | 'underReview', to: 'failed' | 'notVerified' | 'underReview') => {
    for (const c of [counts, buyerCounts]) if (c) { c[from] = (c[from] ?? 0) - 1; c[to] = (c[to] ?? 0) + 1; }
  };
  const requirements = r.requirements.map((q) => {
    const x = q.ai ? d.get(`requirement:${q.id}`) : undefined;
    if (!x || !(q.status === 'PASS' || q.status === 'FAIL')) return q;
    const from = q.status === 'PASS' ? 'verified' as const : q.state === 'under_review' || q.state === 'needs_evidence' ? 'underReview' as const : 'failed' as const;
    if (x.decision === 'confirmed') {
      if (q.status === 'FAIL' && from === 'underReview') move('underReview', 'failed');
      return { ...q, label: 'verified' as const, ...(q.status === 'FAIL' ? { state: 'confirmed' as const } : {}), review: asReview(x) };
    }
    if (x.decision === 'rejected') {
      move(from, 'notVerified');
      // a rejected pass is no longer a verified result; a rejected failure keeps its machine verdict and is never a pass
      return q.status === 'PASS'
        ? { ...q, status: 'INCONCLUSIVE' as const, label: 'unverified' as const, reason: `A reviewer rejected the AI-assisted result: ${x.reason}`, review: asReview(x) }
        : { ...q, state: 'rejected' as const, label: 'unverified' as const, reason: `A reviewer rejected the failure: ${x.reason}`, review: asReview(x) };
    }
    if (q.status === 'FAIL') { if (from === 'failed') move('failed', 'underReview'); return { ...q, state: 'needs_evidence' as const, review: asReview(x) }; }
    return { ...q, review: asReview(x) };
  });
  const findings = r.findings.flatMap((f) => {
    const x = f.confidence === 'ai_assisted' ? d.get(`finding:${f.id}`) : undefined;
    if (!x) return [f];
    // a rejected finding stays in the report (out of the issues), so the original assertion and evidence remain visible
    if (f.status === 'FAIL') {
      if (x.decision === 'rejected') corrections.push({ at: x.at, kind: 'withdrawn', reason: `A reviewer rejected the AI-assisted finding "${f.title}": ${x.reason}` });
      return [{ ...f, state: x.decision === 'confirmed' ? 'confirmed' as const : x.decision === 'rejected' ? 'rejected' as const : 'needs_evidence' as const, review: asReview(x) }];
    }
    if (x.decision === 'rejected') { corrections.push({ at: x.at, kind: 'withdrawn', reason: `A reviewer rejected the AI-assisted finding "${f.title}": ${x.reason}` }); return []; }
    return [{ ...f, review: asReview(x) }];
  });
  const decided = items.filter((i) => final(d.get(`${i.kind}:${i.id}`)));
  const last = decided.map((i) => d.get(`${i.kind}:${i.id}`)!.at).sort().at(-1);
  const reviewed = items.length > 0 && decided.length === items.length;
  // a person's decisions join the traceability of the requirements they concern (human evidence)
  const traceability = r.traceability?.map((row) => {
    const hum = items.filter((i) => (i.kind === 'requirement' ? i.id === row.requirementId : r.findings.find((f) => f.id === i.id)?.requirementIds.includes(row.requirementId)))
      .flatMap((i) => { const x = d.get(`${i.kind}:${i.id}`); return x ? [{ channel: 'human' as const, nature: 'human' as const, ref: `review ${x.decision} (${i.kind} ${i.id})`, says: x.decision === 'confirmed' ? (i.result === 'FAIL' ? 'contradicts' as const : 'shows' as const) : 'unavailable' as const, detail: x.reason }] : []; });
    if (!hum.length) return row;
    const evidence = [...row.evidence, ...hum]; return { ...row, evidence, status: traceStatus(evidence) };
  });
  return { ...r, counts, ...(traceability ? { traceability } : {}), ...(buyerCounts ? { buyerCounts } : {}), requirements, findings, ...(corrections.length ? { corrections } : {}),
    project: { ...r.project, assisted: { ...r.project.assisted, reviewed, ...(reviewed && last ? { reviewedAt: last } : {}), progress: { decided: decided.length, total: items.length } } } };
}

/** jobs.review_state from the decisions: pending (nothing decided), in_review, reviewed (every item has a final decision). */
export function refreshReviewState(db: Db, jobId: string) {
  const j = db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jobId) as { report_json: string | null } | undefined;
  if (!j?.report_json) return;
  const items = reviewItems(JSON.parse(j.report_json) as ReportModel); const d = latestDecisions(db, jobId);
  const decided = items.filter((i) => final(d.get(`${i.kind}:${i.id}`)));
  const state = !items.length ? null : decided.length === items.length ? 'reviewed' : [...d.values()].length ? 'in_review' : 'pending';
  const last = [...d.values()].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  db.prepare('UPDATE jobs SET review_state = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(state, state === 'reviewed' ? last?.reviewer_id ?? null : null, state === 'reviewed' ? last?.at ?? null : null, jobId);
}

// ── who may review ──
interface ReviewJob { id: string; org_id: string; origin: string; report_json: string; evidence_json: string | null }
const activeAssignment = (db: Db, jobId: string, userId: string) =>
  db.prepare('SELECT id, expires_at FROM review_assignments WHERE job_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?').get(jobId, userId, now()) as { id: string; expires_at: string } | undefined;
const hasAnyAssignment = (db: Db, userId: string) => !!db.prepare('SELECT 1 FROM review_assignments WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?').get(userId, now());
const ownTarget = (db: Db, origin: string) => { const k = targetApproval(db, origin)?.kind; return k === 'synthetic' || k === 'founder_owned'; };
const consented = (db: Db, orgId: string) => !!(db.prepare('SELECT review_consent_at FROM org_settings WHERE org_id = ?').get(orgId) as { review_consent_at: string | null } | undefined)?.review_consent_at;
const memberOf = (db: Db, orgId: string, userId: string) => !!db.prepare('SELECT 1 FROM memberships WHERE org_id = ? AND user_id = ?').get(orgId, userId);

function freshStep(c: Ctx) {
  if (!hasTotp(c, c.user!.id)) throw new HttpError(403, 'Turn on two-step verification first.', '/account?tab=security&m=admin_mfa');
  if (!c.user!.stepupAt || Date.parse(c.user!.stepupAt) < Date.now() - STEPUP_MS) throw new HttpError(401, 'Verify with your authenticator.', `/review/stepup?next=${encodeURIComponent(c.url.pathname)}`);
}
/** The inspection, if this person may review it now; otherwise 404 (nothing is revealed about other inspections). */
export function reviewAccess(c: Ctx, jobId: string): { job: ReviewJob; independent: boolean; admin: boolean } {
  const admin = isPlatformAdmin(c.db, c.user!.id);
  const job = c.db.prepare('SELECT j.id, j.org_id, p.origin, j.report_json, j.evidence_json FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.id = ? AND j.report_json IS NOT NULL').get(jobId) as ReviewJob | undefined;
  if (!job || !(admin || activeAssignment(c.db, jobId, c.user!.id))) throw new HttpError(404, 'There is no such page.');
  if (!(JSON.parse(job.report_json) as ReportModel).project.assisted) throw new HttpError(404, 'There is no such page.');
  freshStep(c);
  if (!ownTarget(c.db, job.origin) && !consented(c.db, job.org_id)) throw new HttpError(403, 'This workspace has not allowed a Tengvori reviewer to see its reports.');
  return { job, independent: !memberOf(c.db, job.org_id, c.user!.id), admin };
}
const auditReview = (c: Ctx, orgId: string | null, action: string, target: string) => c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, ?, ?, ?, ?)').run(orgId, c.user!.id, action, target.slice(0, 300), now());

const DECISION_LABEL: Record<ReviewDecision, string> = { confirmed: 'Confirm', rejected: 'Reject', needs_evidence: 'Needs more evidence' };

function reviewPanel(c: Ctx, job: ReviewJob, report: ReportModel, admin: boolean, independent: boolean, evHref: (id: string) => string | null): string {
  const items = reviewItems(report);
  const d = latestDecisions(c.db, job.id);
  const history = c.db.prepare('SELECT d.*, u.email FROM review_decisions d LEFT JOIN users u ON u.id = d.reviewer_id WHERE d.job_id = ? ORDER BY d.at, d.rowid').all(job.id) as unknown as (DecisionRow & { email: string | null })[];
  const item = (i: ReviewItem) => {
    const cur = d.get(`${i.kind}:${i.id}`);
    const past = history.filter((x) => x.item_kind === i.kind && x.item_id === i.id);
    return `<div class="card" id="rv-${h(i.kind)}-${h(i.id)}"><p class="fine">${i.kind === 'requirement' ? 'Requirement' : 'Finding'} ${h(i.id)} · AI-proposed check · result ${h(i.result)} · ${cur ? `latest decision: <b>${h(DECISION_LABEL[cur.decision])}</b>` : '<b>not reviewed</b>'}</p><h3>${h(i.title)}</h3>
${past.length ? `<ol class="fine">${past.map((x) => `<li>${h(when(x.at))} · ${h(x.email ?? 'removed user')} · ${h(DECISION_LABEL[x.decision])}${x.independent ? '' : ' (not independent)'}: ${h(x.reason)}${(JSON.parse(x.evidence_json) as string[]).length ? ` · evidence ${h((JSON.parse(x.evidence_json) as string[]).join(', '))}` : ''}</li>`).join('')}</ol>` : ''}
${post(`/review/${job.id}/decide`, c.token, `<input type="hidden" name="kind" value="${h(i.kind)}"><input type="hidden" name="id" value="${h(i.id)}"><input type="hidden" name="previous" value="${h(cur?.id ?? '')}">
<fieldset><legend>Evidence you checked (required to confirm)</legend>${i.evidence.length ? i.evidence.map((e) => { const href = evHref(e); return `<label class="check"><input type="checkbox" name="evidence" value="${h(e)}"> ${href ? `<a href="${h(href)}" target="_blank" rel="noopener">${h(e)}</a>` : `${h(e)} (file removed)`}</label>`; }).join('') : '<p class="fine">No evidence was captured for this item, so it cannot be confirmed.</p>'}</fieldset>
<fieldset><legend>Decision</legend>${(['confirmed', 'rejected', 'needs_evidence'] as ReviewDecision[]).map((x) => `<label class="check"><input type="radio" name="decision" value="${x}" required> ${DECISION_LABEL[x]}</label>`).join('')}</fieldset>
${field('Reason (what you checked and why)', 'reason', { required: true, max: 500 })}${button('Record decision', 'btn')}`)}</div>`;
  };
  const assignments = admin ? c.db.prepare('SELECT a.id, u.email, a.expires_at, a.revoked_at FROM review_assignments a JOIN users u ON u.id = a.user_id WHERE a.job_id = ? ORDER BY a.created_at').all(job.id) as { id: string; email: string; expires_at: string; revoked_at: string | null }[] : [];
  return `<div class="w"><div class="card"><h2>Review of AI-assisted results</h2>
<p>Decide each item on its own. Confirm only what the evidence shows; a confirmation needs a reason and at least one piece of evidence you looked at. Nothing is confirmed by opening this page. ${independent ? '' : '<b>You belong to this workspace: your review is recorded as not independent.</b>'}</p>
<p class="fine">${items.filter((i) => final(d.get(`${i.kind}:${i.id}`))).length} of ${items.length} item(s) have a final decision. No acceptance recommendation is made in an AI-assisted inspection.</p></div>
${items.map(item).join('') || '<div class="card"><p>Nothing in this report rests on an AI-proposed check result.</p></div>'}
${admin ? `<div class="card"><h2>Reviewer access</h2>${assignments.map((a) => `<p class="fine">${h(a.email)} · ${a.revoked_at ? `revoked ${h(when(a.revoked_at))}` : `until ${h(when(a.expires_at))}`}${a.revoked_at ? '' : post(`/review/${job.id}/assign/${a.id}/revoke`, c.token, button('Revoke', 'btn small ghost'))}</p>`).join('')}
${post(`/review/${job.id}/assign`, c.token, `${field('Reviewer email (an existing Tengvori account with two-step verification)', 'email', { type: 'email', required: true, max: 200 })}${field(`Days (1-${MAX_ASSIGN_DAYS})`, 'days', { required: true, max: 1, placeholder: '3' })}${button('Assign this inspection', 'btn small')}`)}
<p class="fine">An assigned reviewer sees only this inspection's report and evidence, never the workspace, its contracts, source or credentials.</p></div>` : ''}
<div class="card"><p><a href="/review">All reviews</a></p></div></div>`;
}

export const REVIEW_ROUTES: Route[] = [
  { method: 'GET', path: /^\/review$/, need: 'user', handler: (c) => {
    const admin = isPlatformAdmin(c.db, c.user!.id);
    if (!admin && !hasAnyAssignment(c.db, c.user!.id)) throw new HttpError(404, 'There is no such page.');
    freshStep(c);
    const rows = admin
      ? c.db.prepare(`SELECT j.id, p.origin, j.finished_at, j.review_state FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.review_state IN ('pending','in_review') ORDER BY j.finished_at`).all() as { id: string; origin: string; finished_at: string; review_state: string }[]
      : c.db.prepare(`SELECT j.id, p.origin, j.finished_at, j.review_state FROM review_assignments a JOIN jobs j ON j.id = a.job_id JOIN projects p ON p.id = j.project_id WHERE a.user_id = ? AND a.revoked_at IS NULL AND a.expires_at > ? ORDER BY j.finished_at`).all(c.user!.id, now()) as { id: string; origin: string; finished_at: string; review_state: string }[];
    return html(page('Reviews', `<div class="narrow"><h1>AI-assisted reports to review</h1>${rows.length ? rows.map((x) => `<div class="cov"><span>${h(x.origin)}<small>${h(x.id)} · ${when(x.finished_at)} · ${h(x.review_state ?? '')}</small></span><a class="btn small ghost" href="/review/${h(x.id)}">Review</a></div>`).join('') : '<p class="muted">Nothing is waiting.</p>'}</div>`, c.nav(), c.msg));
  } },
  { method: 'GET', path: /^\/review\/stepup$/, need: 'user', handler: (c) => {
    if (!isPlatformAdmin(c.db, c.user!.id) && !hasAnyAssignment(c.db, c.user!.id)) throw new HttpError(404, 'There is no such page.');
    if (!hasTotp(c, c.user!.id)) return redirect('/account?tab=security&m=admin_mfa');
    const next = /^\/review(\/[\w/-]*)?$/.test(c.url.searchParams.get('next') ?? '') ? c.url.searchParams.get('next')! : '/review';
    return html(page('Verify it is you', `<div class="narrow"><h1>Verify it's you.</h1><p class="lead">Reviewing needs a fresh code from your authenticator app. It stays valid for 30 minutes on this device.</p>${post('/review/stepup', c.token, `<input type="hidden" name="next" value="${h(next)}">${field('Code', 'code', { required: true, auto: 'one-time-code', max: 6, placeholder: '123456' })}${button('Continue', 'btn btn-dark')}`)}</div>`, c.nav(), c.msg));
  } },
  { method: 'POST', path: /^\/review\/stepup$/, need: 'user', handler: (c) => {
    if (!isPlatformAdmin(c.db, c.user!.id) && !hasAnyAssignment(c.db, c.user!.id)) throw new HttpError(404, 'There is no such page.');
    if (!checkTotp(c, c.user!.id, first(c.form, 'code').replace(/\s/g, ''))) throw new HttpError(400, 'That code did not match.');
    c.db.prepare('UPDATE sessions SET stepup_at = ? WHERE id_hash = ?').run(now(), c.user!.sessionHash);
    auditReview(c, null, 'review.stepup', '');
    const next = first(c.form, 'next'); return redirect(/^\/review(\/[\w/-]*)?$/.test(next) ? next : '/review');
  } },
  { method: 'GET', path: /^\/review\/([\w-]{16})$/, need: 'user', handler: (c) => {
    const { job, independent, admin } = reviewAccess(c, c.params[0]!);
    const ev = job.evidence_json ? JSON.parse(job.evidence_json) as { id: string; file: string }[] : [];
    const evHref = (id: string) => { const e = ev.find((x) => x.id === id); return e ? `/review/${job.id}/e/${encodeURIComponent(e.file)}` : null; };
    const stored = JSON.parse(job.report_json) as ReportModel;
    auditReview(c, job.org_id, 'review.opened', job.id);
    return html(renderReportHtml(withCorrections(c.db, job.id, stored), evHref, { cssHref: '/static/report.css' })
      .replace('</head>', '<link rel="stylesheet" href="/static/app.css"></head>')
      .replace('</body>', `${reviewPanel(c, job, stored, admin, independent, evHref)}</body>`));
  } },
  { method: 'GET', path: /^\/review\/([\w-]{16})\/e\/([\w.-]{1,80}\.png)$/, need: 'user', handler: (c) => {
    const { job } = reviewAccess(c, c.params[0]!);
    const name = basename(c.params[1]!);
    if (!(job.evidence_json ? JSON.parse(job.evidence_json) as { file: string }[] : []).some((e) => e.file === name)) throw new HttpError(404, 'No such evidence.');
    const f = join(c.cfg.dataDir, 'evidence', job.id, name); if (!existsSync(f)) throw new HttpError(404, 'Evidence was removed.');
    return { status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'private, no-store' }, body: readFileSync(f) };
  } },
  { method: 'POST', path: /^\/review\/([\w-]{16})\/decide$/, need: 'user', handler: (c) => {
    const { job, independent } = reviewAccess(c, c.params[0]!);
    const kind = first(c.form, 'kind'), id = first(c.form, 'id'), decision = first(c.form, 'decision') as ReviewDecision;
    const reason = first(c.form, 'reason').trim(), evidence = [...new Set(all(c.form, 'evidence'))], previous = first(c.form, 'previous');
    if (!(decision in DECISION_LABEL)) throw new HttpError(400, 'Choose a decision.');
    if (reason.length < 10 || reason.length > 500) throw new HttpError(400, 'Write what you checked and why (10 to 500 characters).');
    const item = reviewItems(JSON.parse(job.report_json) as ReportModel).find((i) => i.kind === kind && i.id === id);
    if (!item) throw new HttpError(404, 'That item does not need a review.');
    if (evidence.some((e) => !item.evidence.includes(e))) throw new HttpError(400, 'Choose evidence of this item only.');
    if (decision === 'confirmed' && !evidence.length) throw new HttpError(400, 'A confirmation needs at least one piece of evidence you checked.');
    tx(c.db, () => {
      const cur = latestDecisions(c.db, job.id).get(`${kind}:${id}`);
      // two reviewers deciding the same item at once: the second one sees the first decision before overriding it
      if ((cur?.id ?? '') !== previous) throw new HttpError(409, 'Someone recorded a decision on this item meanwhile. Reload and read it first.');
      c.db.prepare('INSERT INTO review_decisions (id, job_id, item_kind, item_id, decision, reason, evidence_json, reviewer_id, independent, previous_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId(), job.id, kind, id, decision, reason, JSON.stringify(evidence), c.user!.id, independent ? 1 : 0, cur?.id ?? null, now());
      refreshReviewState(c.db, job.id);
    });
    auditReview(c, job.org_id, `review.${decision}`, `${job.id} ${kind} ${id}`);
    return redirect(`/review/${job.id}#rv-${kind}-${id}`);
  } },
  { method: 'POST', path: /^\/review\/([\w-]{16})\/assign$/, need: 'user', handler: (c) => {
    const { job, admin } = reviewAccess(c, c.params[0]!);
    if (!admin) throw new HttpError(404, 'There is no such page.');
    const u = c.db.prepare('SELECT id FROM users WHERE email = ? AND email_verified_at IS NOT NULL').get(first(c.form, 'email').trim().toLowerCase()) as { id: string } | undefined;
    if (!u) throw new HttpError(400, 'No verified Tengvori account has that email.');
    if (!hasTotp(c, u.id)) throw new HttpError(400, 'That person has to turn on two-step verification first.');
    const days = Number(first(c.form, 'days'));
    if (!Number.isInteger(days) || days < 1 || days > MAX_ASSIGN_DAYS) throw new HttpError(400, `Choose 1 to ${MAX_ASSIGN_DAYS} days.`);
    c.db.prepare('INSERT INTO review_assignments (id, job_id, user_id, granted_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), job.id, u.id, c.user!.id, now(), new Date(Date.now() + days * 864e5).toISOString());
    auditReview(c, job.org_id, 'review.assigned', `${job.id} ${u.id} ${days}d`);
    return redirect(`/review/${job.id}`);
  } },
  { method: 'POST', path: /^\/review\/([\w-]{16})\/assign\/([\w-]{16})\/revoke$/, need: 'user', handler: (c) => {
    const { job, admin } = reviewAccess(c, c.params[0]!);
    if (!admin) throw new HttpError(404, 'There is no such page.');
    if (!c.db.prepare('SELECT 1 FROM review_assignments WHERE id = ? AND job_id = ? AND revoked_at IS NULL').get(c.params[1]!, job.id)) throw new HttpError(404, 'No such assignment.');
    revoke(c.db, c.cfg, 'reviewer', c.params[1]!, c.user!.id);
    auditReview(c, job.org_id, 'review.revoked', `${job.id} ${c.params[1]!}`);
    return redirect(`/review/${job.id}`);
  } },
  { method: 'POST', path: /^\/account\/review-consent$/, need: 'user', handler: (c) => {
    const { orgId, role } = orgOf(c); if (!atLeast(role, 'admin')) throw new HttpError(403, 'Not allowed.');
    const o = { org_id: orgId };
    const on = first(c.form, 'on') === '1';
    if (on) c.db.prepare(`INSERT INTO org_settings (org_id, review_consent_at) VALUES (?, ?) ON CONFLICT(org_id) DO UPDATE SET review_consent_at = excluded.review_consent_at`).run(o.org_id, now());
    else revoke(c.db, c.cfg, 'review_consent', o.org_id, c.user!.id);
    auditReview(c, o.org_id, on ? 'review.consent.given' : 'review.consent.withdrawn', '');
    return redirect('/account?tab=ai');
  } },
];

/** Settings → AI: the workspace decides whether an assigned Tengvori reviewer may see its AI-assisted reports. */
export function reviewConsentPanel(c: Ctx, orgId: string, canChange: boolean): string {
  const s = c.db.prepare('SELECT review_consent_at FROM org_settings WHERE org_id = ?').get(orgId) as { review_consent_at: string | null } | undefined;
  const on = !!s?.review_consent_at;
  return `<section class="panel"><div class="row between"><h2>${c.l('Human review of AI-assisted reports', 'AI-тай тайлангийн хүний хяналт')}</h2>${on ? `<span class="pill pill-ok">${c.l('Allowed', 'Зөвшөөрсөн')}</span>` : `<span class="pill pill-muted">${c.l('Not allowed', 'Зөвшөөрөөгүй')}</span>`}</div>
<p>${c.l('A Tengvori reviewer, assigned to one inspection for at most 7 days, may open that inspection\'s report and evidence to confirm or reject each AI-assisted result. They never see your contracts, source code or credentials. Every opening and decision is recorded.', 'Нэг шалгалтад 7 хүртэл хоногоор томилогдсон Tengvori-ийн хянагч тухайн шалгалтын тайлан, нотолгоог нээж AI-тай үр дүн бүрийг баталгаажуулах эсвэл татгалзана. Таны гэрээ, эх код, нэвтрэх мэдээллийг хэзээ ч харахгүй. Нээсэн, шийдвэрлэсэн бүхэн бүртгэгдэнэ.')}</p>
${canChange ? post('/account/review-consent', c.token, `<input type="hidden" name="on" value="${on ? '0' : '1'}">${button(on ? c.l('Withdraw (ends current assignments)', 'Цуцлах (одоогийн томилолт дуусна)') : c.l('Allow reviewers', 'Хянагчийг зөвшөөрөх'), on ? 'btn ghost' : 'btn btn-dark')}`) : ''}</section>`;
}
