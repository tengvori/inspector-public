// Customer requests and policy-change notices (phase 2.1).
// - Privacy requests and refund requests keep a status history (who changed what, when, with a note).
// - A refund request is a request: Tengvori never moves money here. An approved request is refunded by the founder in the
//   payment provider's dashboard (Polar) and then marked "refunded externally".
// - Policy-change notices: the founder drafts a notice for a new version of a published document with an effective date
//   at least the configured notice period away (default 14 days, as the terms promise), previews the email in both
//   languages, and sends it. Sending is off unless the platform setting policy_mail_enabled is 1; deliveries are recorded
//   per person. The new version applies in the app from its effective date.
import { type Db, newId, now, setting, setSetting } from './db.js';
import { HttpError, first, redirect } from './web.js';
import { requireAdmin } from './admin.js';
import { button, field, h, post, when } from './views.js';
import { atLeast } from './auth.js';
import { audit, orgOf, type Ctx, type Route } from './app.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { LEGAL_DOCS, type LegalDoc } from './privacy.js';

// ── status history ──
export const PRIVACY_STATES = ['received', 'in_progress', 'done', 'refused'] as const;
export const REFUND_STATES = ['received', 'in_review', 'approved', 'refused', 'refunded_externally'] as const;
export const recordRequestEvent = (db: Db, table: 'privacy_request_events' | 'refund_request_events', id: string, state: string, note: string, by: string | null) =>
  db.prepare(`INSERT INTO ${table} (request_id, state, note, by_user, at) VALUES (?, ?, ?, ?, ?)`).run(id, state, note.slice(0, 300), by, now());
const history = (db: Db, table: 'privacy_request_events' | 'refund_request_events', id: string) =>
  db.prepare(`SELECT state, note, at FROM ${table} WHERE request_id = ? ORDER BY id`).all(id) as { state: string; note: string; at: string }[];
const historyHtml = (rows: { state: string; note: string; at: string }[]) => `<ol class="small muted">${rows.map((e) => `<li>${h(when(e.at))} · ${h(e.state.replace('_', ' '))}${e.note ? ` — ${h(e.note)}` : ''}</li>`).join('')}</ol>`;
export const privacyHistoryHtml = (db: Db, id: string) => historyHtml(history(db, 'privacy_request_events', id));

// ── refunds ──
const RS: Record<string, [string, string, string]> = { received: ['Received', 'Хүлээн авсан', 'warn'], in_review: ['In review', 'Хянаж байна', 'warn'], approved: ['Approved: being refunded through Polar', 'Зөвшөөрсөн: Polar-аар буцаана', 'ok'], refused: ['Not refunded', 'Буцаахгүй', 'bad'], refunded_externally: ['Refunded', 'Буцаасан', 'ok'] };
export function refundSection(c: Ctx): string {
  const o = orgOf(c); if (!atLeast(o.role, 'admin')) return '';
  const ents = c.db.prepare(`SELECT id, product_id, kind, status, credits_total, credits_used, created_at FROM entitlements WHERE org_id = ? AND source = 'polar' ORDER BY created_at DESC LIMIT 20`).all(o.orgId) as { id: string; product_id: string; kind: string; status: string; credits_total: number; credits_used: number; created_at: string }[];
  const reqs = c.db.prepare('SELECT id, entitlement_id, reason, state, decision, created_at FROM refund_requests WHERE org_id = ? ORDER BY created_at DESC LIMIT 20').all(o.orgId) as { id: string; entitlement_id: string | null; reason: string; state: string; decision: string | null; created_at: string }[];
  return `<section class="panel" id="refund"><h2>${c.l('Request a refund', 'Буцаалт хүсэх')}</h2><p class="muted small">${c.l('An unused credit can be refunded within 14 days of purchase; a fault on our side can be refunded instead of a restored credit. We answer every request; refunds go back to the original payment method through Polar. A restored credit is not a refund.', 'Ашиглаагүй кредитийг худалдан авснаас хойш 14 хоногийн дотор буцаана; манай алдааны үед кредит сэргээхийн оронд мөнгөө буцааж болно. Хүсэлт бүрд хариулна; мөнгийг Polar-аар анхны төлбөрийн хэрэгсэл рүү буцаана. Кредит сэргээх нь мөнгөн буцаалт биш.')}</p>
${reqs.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${reqs.map((r) => `<tr><td>${h(when(r.created_at))}</td><td>${h(r.reason.slice(0, 120))}</td><td><span class="pill pill-${RS[r.state]![2]}">${h(c.l(RS[r.state]![0], RS[r.state]![1]))}</span>${r.decision ? `<div class="small muted">${h(r.decision)}</div>` : ''}${historyHtml(history(c.db, 'refund_request_events', r.id))}</td></tr>`).join('')}</tbody></table></div>` : ''}
${ents.length ? post('/billing/refund-request', c.token, `<label class="field"><span>${c.l('Purchase', 'Худалдан авалт')}</span><select name="entitlement">${ents.map((e) => `<option value="${h(e.id)}">${h(e.product_id)} · ${h(when(e.created_at))} · ${e.kind === 'credit' ? `${e.credits_total - e.credits_used}/${e.credits_total} ${c.l('credits unused', 'кредит ашиглаагүй')}` : h(e.status)}</option>`).join('')}</select></label>
${field(c.l('Why (optional for an unused credit)', 'Шалтгаан (ашиглаагүй кредитэд заавал биш)'), 'reason', { max: 1000 })}${button(c.l('Send the refund request', 'Буцаалтын хүсэлт илгээх'), 'btn small')}`) : `<p class="small">${c.l('There are no purchases to refund in this workspace.', 'Энэ ажлын орчинд буцаах худалдан авалт алга.')}</p>`}</section>`;
}

// ── policy notices ──
export const noticeDays = (db: Db) => Math.max(0, Math.min(90, Number(setting(db, 'policy_notice_days') ?? 14) || 14));
interface Notice { id: string; doc: string; version: string; summary_en: string; summary_mn: string; effective_at: string; state: string; created_at: string; sent_at: string | null }
/** The version of a published document in force now: the latest sent notice whose effective date has come, else the
 *  founder's setting, else the version the code ships with. */
export function versionInForce(db: Db, doc: LegalDoc, fallback: string): string {
  const n = db.prepare(`SELECT version FROM policy_notices WHERE doc = ? AND state = 'sent' AND effective_at <= ? ORDER BY effective_at DESC LIMIT 1`).get(doc, now()) as { version: string } | undefined;
  return n?.version ?? setting(db, `legal_version_${doc}`) ?? fallback;
}
export const upcomingNotices = (db: Db) => db.prepare(`SELECT * FROM policy_notices WHERE state = 'sent' AND effective_at > ? ORDER BY effective_at`).all(now()) as unknown as Notice[];
export function noticeMail(n: Notice, lang: 'en' | 'mn', to: string) {
  const d = LEGAL_DOCS[n.doc as LegalDoc]; const site = `https://tengvori.com${lang === 'mn' ? '/mn' : ''}${d.path}`;
  const date = n.effective_at.slice(0, 10);
  return lang === 'mn'
    ? branded({ kind: 'policy-notice', footer: 'Account notification', to, subject: `${d.mn} ${date}-нд өөрчлөгдөнө`, preheader: n.summary_mn.slice(0, 120), heading: `${d.mn}-ийн шинэ хувилбар (${n.version}) ${date}-нд хүчин төгөлдөр болно.`, paragraphs: [n.summary_mn, 'Энэ бол үйлчилгээний мэдэгдэл; таны зөвшөөрөл бүртгэгдээгүй. Өөрчлөлт хүчин төгөлдөр болсны дараа апп танаас дахин асууна.'], cta: { label: 'Шинэ хувилбарыг унших', url: site } })
    : branded({ kind: 'policy-notice', footer: 'Account notification', to, subject: `Our ${d.en.toLowerCase()} change on ${date}`, preheader: n.summary_en.slice(0, 120), heading: `A new version of our ${d.en.toLowerCase()} (${n.version}) applies from ${date}.`, paragraphs: [n.summary_en, 'This is a service notice; it does not record any agreement. Once the change applies, the app asks you about it.'], cta: { label: 'Read the new version', url: site } });
}
export function policyAdmin(c: Ctx): string {
  const days = noticeDays(c.db); const on = setting(c.db, 'policy_mail_enabled') === '1';
  const list = c.db.prepare('SELECT * FROM policy_notices ORDER BY created_at DESC LIMIT 20').all() as unknown as Notice[];
  const count = (id: string) => (c.db.prepare('SELECT COUNT(*) n FROM policy_notice_deliveries WHERE notice_id = ?').get(id) as { n: number }).n;
  const preview = c.url.searchParams.get('preview'); const pv = preview ? list.find((n) => n.id === preview) : undefined;
  return `<section class="card"><h2>Policy-change notices</h2><p class="muted small">Notice period: <strong>${days} days</strong> before the effective date. Sending: <strong>${on ? 'on' : 'off (preview only)'}</strong>. Every verified account is notified; deliveries are recorded per person.</p>
${post('/admin/policy/settings', c.token, `${field('Notice period (days)', 'days', { value: String(days), max: 3 })}<label class="check"><input type="checkbox" name="mail" value="1"${on ? ' checked' : ''}> <span>Allow sending notices by email</span></label>${button('Save', 'btn small ghost')}`)}
${post('/admin/policy/notices', c.token, `<label class="field"><span>Document</span><select name="doc">${(Object.keys(LEGAL_DOCS) as LegalDoc[]).map((d) => `<option value="${d}">${h(LEGAL_DOCS[d].en)}</option>`).join('')}</select></label>${field('New version', 'version', { required: true, max: 40, placeholder: '2027-02-01' })}${field('Summary of the change (English)', 'summary_en', { required: true, max: 1500 })}${field('Summary of the change (Mongolian)', 'summary_mn', { required: true, max: 1500 })}${field('Effective date (YYYY-MM-DD)', 'effective', { required: true, max: 10 })}<label class="check"><input type="checkbox" name="published" value="1" required> <span>This version is approved (counsel) and already published on tengvori.com. People are never asked to accept an unpublished draft.</span></label>${button('Save draft', 'btn small')}`)}
${list.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${list.map((n) => `<tr><td>${h(n.doc)} ${h(n.version)}</td><td>${h(n.state)}${n.sent_at ? ` · ${count(n.id)} delivered` : ''}</td><td>from ${h(n.effective_at.slice(0, 10))}</td><td><a href="/admin?s=policy&preview=${h(n.id)}">Preview</a>${n.state === 'draft' ? ` ${post(`/admin/policy/notices/${n.id}/send`, c.token, button(on ? 'Send to every account' : 'Send (disabled)', 'btn small'), 'inline')} ${post(`/admin/policy/notices/${n.id}/cancel`, c.token, button('Cancel', 'btn small ghost'), 'inline')}` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
${pv ? (['en', 'mn'] as const).map((lang) => { const m = noticeMail(pv, lang, 'person@example.test'); return `<h3>Preview (${lang.toUpperCase()}): ${h(m.subject)}</h3><pre class="small" style="white-space:pre-wrap">${h(m.text)}</pre>`; }).join('') : ''}</section>`;
}
export function refundAdmin(c: Ctx): string {
  const rows = c.db.prepare(`SELECT r.*, u.email, e.product_id, e.credits_total, e.credits_used, e.created_at AS bought_at FROM refund_requests r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN entitlements e ON e.id = r.entitlement_id ORDER BY CASE r.state WHEN 'refused' THEN 2 WHEN 'refunded_externally' THEN 2 ELSE 1 END, r.created_at`).all() as { id: string; email: string | null; product_id: string | null; credits_total: number | null; credits_used: number | null; bought_at: string | null; reason: string; state: string; decision: string | null; created_at: string }[];
  return `<section class="card"><h2>Refund requests</h2><p class="muted small">No money moves here. Refund approved requests in the Polar dashboard, then mark them refunded.</p>${rows.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${rows.map((r) => `<tr><td>${h(r.email ?? '(deleted account)')}<div class="small muted">${h(when(r.created_at))}</div></td><td>${h(r.product_id ?? '?')} · bought ${h(r.bought_at ? when(r.bought_at) : '?')} · ${r.credits_total !== null ? `${(r.credits_total ?? 0) - (r.credits_used ?? 0)}/${r.credits_total} unused` : ''}<div class="small">${h(r.reason)}</div>${historyHtml(history(c.db, 'refund_request_events', r.id))}</td><td>${post(`/admin/refunds/${r.id}`, c.token, `<select name="state">${REFUND_STATES.map((s) => `<option${s === r.state ? ' selected' : ''}>${s}</option>`).join('')}</select><input name="note" placeholder="decision or note" maxlength="300">${button('Save', 'btn small')}`)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No requests.</p>'}</section>`;
}

export const REQUEST_ROUTES: Route[] = [
  { method: 'POST', path: /^\/billing\/refund-request$/, need: 'user', handler: (c) => {
    const o = orgOf(c); if (!atLeast(o.role, 'admin')) throw new HttpError(403, 'Not allowed.');
    const e = c.db.prepare(`SELECT id FROM entitlements WHERE id = ? AND org_id = ? AND source = 'polar'`).get(first(c.form, 'entitlement'), o.orgId) as { id: string } | undefined;
    if (!e) throw new HttpError(400, c.l('Choose a purchase of this workspace.', 'Энэ ажлын орчны худалдан авалтыг сонгоно уу.'));
    if (c.db.prepare(`SELECT 1 FROM refund_requests WHERE entitlement_id = ? AND state IN ('received','in_review','approved')`).get(e.id)) throw new HttpError(409, c.l('There is already an open request for this purchase.', 'Энэ худалдан авалтад нээлттэй хүсэлт байна.'));
    const id = newId();
    c.db.prepare(`INSERT INTO refund_requests (id, org_id, user_id, entitlement_id, reason, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'received', ?, ?)`).run(id, o.orgId, c.user!.id, e.id, first(c.form, 'reason').trim().slice(0, 1000) || '(no reason given)', now(), now());
    recordRequestEvent(c.db, 'refund_request_events', id, 'received', '', c.user!.id);
    audit(c, o.orgId, 'refund.requested', id);
    return redirect('/billing?m=saved#refund');
  } },
  { method: 'POST', path: /^\/admin\/refunds\/([\w-]{16})$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const st = first(c.form, 'state'); if (!(REFUND_STATES as readonly string[]).includes(st)) throw new HttpError(400, 'Unknown state.');
    const note = first(c.form, 'note').trim().slice(0, 300);
    if (c.db.prepare('UPDATE refund_requests SET state = ?, decision = COALESCE(?, decision), updated_at = ? WHERE id = ?').run(st, note || null, now(), c.params[0]!).changes !== 1) throw new HttpError(404, 'No such request.');
    recordRequestEvent(c.db, 'refund_request_events', c.params[0]!, st, note, c.user!.id);
    audit(c, null, 'refund.request.updated', `${c.params[0]} ${st}`);
    return redirect('/admin?s=refunds');
  } },
  { method: 'POST', path: /^\/admin\/policy\/settings$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const d = Number(first(c.form, 'days')); if (!Number.isInteger(d) || d < 0 || d > 90) throw new HttpError(400, 'Enter 0 to 90 days.');
    setSetting(c.db, 'policy_notice_days', String(d), c.user!.id); setSetting(c.db, 'policy_mail_enabled', first(c.form, 'mail') === '1' ? '1' : '0', c.user!.id);
    audit(c, null, 'policy.settings', `${d} ${first(c.form, 'mail') === '1' ? 'mail on' : 'mail off'}`);
    return redirect('/admin?s=policy');
  } },
  { method: 'POST', path: /^\/admin\/policy\/notices$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const doc = first(c.form, 'doc') as LegalDoc; if (!(doc in LEGAL_DOCS)) throw new HttpError(400, 'Unknown document.');
    if (first(c.form, 'published') !== '1') throw new HttpError(400, 'Confirm that this version is approved and published on tengvori.com.');
    const version = first(c.form, 'version').trim(); if (!/^[\w.-]{1,40}$/.test(version)) throw new HttpError(400, 'Enter a version like 2027-02-01.');
    const eff = first(c.form, 'effective').trim(); if (!/^\d{4}-\d\d-\d\d$/.test(eff) || Number.isNaN(Date.parse(`${eff}T00:00:00Z`))) throw new HttpError(400, 'Enter the effective date as YYYY-MM-DD.');
    const at = `${eff}T00:00:00.000Z`; const min = Date.now() + noticeDays(c.db) * 864e5;
    if (Date.parse(at) < min) throw new HttpError(400, `The effective date must be at least ${noticeDays(c.db)} days away (the promised notice period).`);
    const en = first(c.form, 'summary_en').trim(), mn = first(c.form, 'summary_mn').trim(); if (!en || !mn) throw new HttpError(400, 'Write the summary in both languages.');
    try { c.db.prepare(`INSERT INTO policy_notices (id, doc, version, summary_en, summary_mn, effective_at, state, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`).run(newId(), doc, version, en.slice(0, 1500), mn.slice(0, 1500), at, c.user!.id, now()); }
    catch { throw new HttpError(409, 'A notice for this document and version already exists.'); }
    audit(c, null, 'policy.notice.drafted', `${doc} ${version}`);
    return redirect('/admin?s=policy');
  } },
  { method: 'POST', path: /^\/admin\/policy\/notices\/([\w-]{16})\/cancel$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    c.db.prepare(`UPDATE policy_notices SET state = 'cancelled' WHERE id = ? AND state = 'draft'`).run(c.params[0]!);
    return redirect('/admin?s=policy');
  } },
  { method: 'POST', path: /^\/admin\/policy\/notices\/([\w-]{16})\/send$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    if (setting(c.db, 'policy_mail_enabled') !== '1') throw new HttpError(409, 'Sending notices is switched off. Preview only.');
    if (!c.cfg.mailer) throw new HttpError(503, 'Mail is not configured.');
    const n = c.db.prepare(`SELECT * FROM policy_notices WHERE id = ? AND state = 'draft'`).get(c.params[0]!) as Notice | undefined; if (!n) throw new HttpError(404, 'No such draft.');
    if (Date.parse(n.effective_at) < Date.now() + noticeDays(c.db) * 864e5) throw new HttpError(409, 'The effective date is now closer than the notice period; draft a later date.');
    c.db.prepare(`UPDATE policy_notices SET state = 'sent', sent_at = ? WHERE id = ?`).run(now(), n.id);
    let ok = 0, failed = 0;
    for (const u of c.db.prepare('SELECT id, email, locale FROM users WHERE email_verified_at IS NOT NULL ORDER BY created_at').all() as { id: string; email: string; locale: 'en' | 'mn' }[]) {
      if (c.db.prepare('SELECT 1 FROM policy_notice_deliveries WHERE notice_id = ? AND user_id = ?').get(n.id, u.id)) continue;
      const sent = await deliver(c.db, c.cfg.mailer, noticeMail(n, u.locale === 'mn' ? 'mn' : 'en', u.email));
      c.db.prepare('INSERT INTO policy_notice_deliveries (notice_id, user_id, lang, result, at) VALUES (?, ?, ?, ?, ?)').run(n.id, u.id, u.locale === 'mn' ? 'mn' : 'en', sent ? 'sent' : 'failed', now());
      if (sent) ok++; else failed++;
    }
    audit(c, null, 'policy.notice.sent', `${n.doc} ${n.version} sent ${ok} failed ${failed}`);
    return redirect('/admin?s=policy');
  } },
];
