// Billing & usage (product-experience directive §7): the current plan from the entitlement, the credit wallet, usage
// with the limits actually enforced, the plans from the one catalog, and payment history from the provider's verified
// records. Nothing is invented: no fake payment method, invoice, renewal date or revenue. Live billing stays off until
// its gates pass; purchase buttons say so instead of pretending.
import { CATALOG, CATALOG_VERSION, type Product } from '@tengvori/core';
import { setting } from './db.js';
import { html } from './web.js';
import { h, page, when } from './views.js';
import { icon } from './shell.js';
import { orgOf, type Ctx, type Route } from './app.js';
import { currentPlan, effectiveStatus } from './billing.js';
import { aiAllowanceMicros } from '@tengvori/core';
import { button, post } from './views.js';
import { usedThisPeriod } from './monitoring.js';
import { labelled } from './workspace.js';
import { refundSection } from './requests.js';

interface Ent { id: string; product_id: string; kind: string; status: string; credits_total: number; credits_used: number; period_start: string | null; period_end: string | null; cancel_at_period_end: number; source: string; external_id: string | null; sandbox: number; created_at: string }

const money = (p: Product, mn: boolean) => (p.priceUsd ? `$${p.priceUsd}${p.interval ? (mn ? '/сар' : '/month') : ''}` : mn ? 'Үнэгүй' : 'Free');

/** Customer words for an entitlement status; a refund is named as a refund (phase 1.6 refund visibility). */
const statusText = (c: Ctx, x: { id: string; status: string }) => {
  const refunded = c.db.prepare(`SELECT at FROM entitlement_events WHERE entitlement_id = ? AND kind = 'refunded' ORDER BY at DESC LIMIT 1`).get(x.id) as { at: string } | undefined;
  if (refunded) return c.l(`Refunded ${refunded.at.slice(0, 10)}`, `${refunded.at.slice(0, 10)}-нд буцаан олгосон`);
  return ({ active: c.l('Active', 'Идэвхтэй'), revoked: c.l('Revoked', 'Цуцлагдсан'), expired: c.l('Expired', 'Хугацаа дууссан'), used: c.l('Used', 'Ашигласан'), past_due: c.l('Payment due', 'Төлбөр хүлээгдэж байна'), canceled: c.l('Cancelled', 'Цуцалсан') } as Record<string, string>)[x.status] ?? x.status;
};
/** Credit activity: what was charged to which inspection, what came back and why (the customer's own records). */
function creditActivity(c: Ctx, orgId: string): string {
  const rows = c.db.prepare(`SELECT kind, detail, at FROM entitlement_events WHERE org_id = ? AND kind IN ('charged','restored','refunded','granted') ORDER BY at DESC, rowid DESC LIMIT 30`).all(orgId) as { kind: string; detail: string; at: string }[];
  if (!rows.length) return '';
  const K: Record<string, [string, string]> = { charged: ['Credit used', 'Кредит зарцуулсан'], restored: ['Credit given back', 'Кредит буцаасан'], refunded: ['Refund', 'Буцаан олголт'], granted: ['Granted', 'Олгосон'] };
  return `<section class="panel"><h2>${c.l('Credit activity', 'Кредитийн хөдөлгөөн')}</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Date', 'Огноо')}</th><th>${c.l('What happened', 'Юу болсон')}</th><th>${c.l('Details', 'Дэлгэрэнгүй')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${when(r.at)}</td><td>${h(c.l(K[r.kind]![0], K[r.kind]![1]))}</td><td><small class="muted">${h(r.detail.slice(0, 140))}</small></td></tr>`).join('')}</tbody></table></div></section>`;
}
/** A checkout that was opened but never confirmed by the provider can be resumed (phase 1.6 checkout recovery). */
function unfinishedCheckout(c: Ctx, orgId: string): string {
  const a = c.db.prepare(`SELECT target, at FROM audit WHERE org_id = ? AND action IN ('billing.checkout','billing.checkout.sandbox') ORDER BY at DESC LIMIT 1`).get(orgId) as { target: string; at: string } | undefined;
  if (!a || Date.parse(a.at) < Date.now() - 2 * 864e5) return '';
  if (c.db.prepare(`SELECT 1 FROM entitlements WHERE org_id = ? AND source = 'polar' AND created_at >= ?`).get(orgId, a.at)) return '';
  const prod = CATALOG.find((p) => p.id === a.target.split(' ')[0]); if (!prod) return '';
  return `<p class="notice">${c.l(`Your checkout for ${prod.name.en} on ${a.at.slice(0, 10)} has not been confirmed by the payment provider. If you did not finish paying, you can continue; if you did pay, the access appears here as soon as the provider confirms it.`, `${a.at.slice(0, 10)}-ны ${prod.name.mn}-ийн төлбөрийг төлбөрийн үйлчилгээ хараахан баталгаажуулаагүй байна. Төлж дуусаагүй бол үргэлжлүүлж болно; төлсөн бол үйлчилгээ баталгаажуулмагц хандалт энд гарна.`)} <a href="/billing/checkout/${prod.id}${a.target.split(' ')[1] ? `?project=${encodeURIComponent(a.target.split(' ')[1]!)}` : ''}">${c.l('Continue checkout', 'Төлбөрөө үргэлжлүүлэх')}</a></p>`;
}
function billingPage(c: Ctx, view: 'billing' | 'usage' = 'billing'): string {
  const { orgId } = orgOf(c); const mn = c.lang === 'mn';
  const { product: cur, entitlement: e } = currentPlan(c.db, orgId);
  const live = setting(c.db, 'billing_enabled') === '1';
  const hasCustomer = !!c.db.prepare(`SELECT 1 FROM entitlements WHERE org_id = ? AND customer_id IS NOT NULL`).get(orgId) && !!c.cfg.polarApi;
  const st = e ? effectiveStatus(e) : null;
  const pill = !e ? `<span class="pill pill-muted">${c.l('Free', 'Үнэгүй')}</span>` : st === 'past_due' ? `<span class="pill pill-warn">${c.l('Payment due', 'Төлбөр хүлээгдэж байна')}</span>` : e.cancel_at_period_end ? `<span class="pill pill-warn">${c.l('Ends at period end', 'Хугацааны төгсгөлд дуусна')}</span>` : `<span class="pill pill-ok">${c.l('Active', 'Идэвхтэй')}</span>`;
  const sandbox = e && (e as unknown as Ent).sandbox ? `<span class="pill pill-accent">${c.l('Test mode', 'Тест горим')}</span>` : '';
  const source = e ? ({ pilot: c.l('Early-access pilot (no payment)', 'Эрт хандалтын pilot (төлбөргүй)'), admin: c.l('Granted by Tengvori (no payment)', 'Tengvori олгосон (төлбөргүй)'), polar: c.l('Paid through Polar', 'Polar-аар төлсөн') } as Record<string, string>)[(e as unknown as Ent).source] ?? '' : '';
  // current plan
  const period = e?.kind === 'subscription' && e.period_end ? `<div><small class="muted">${e.cancel_at_period_end ? c.l('Ends', 'Дуусах') : c.l('Paid through', 'Төлсөн хугацаа')}</small><strong>${h(e.period_end.slice(0, 10))}</strong></div>` : e?.period_end ? `<div><small class="muted">${c.l('Usable until', 'Ашиглах хугацаа')}</small><strong>${h(e.period_end.slice(0, 10))}</strong></div>` : '';
  const planCard = `<section class="panel"><div class="row between"><p class="eyebrow">${c.l('Current plan', 'Одоогийн багц')}</p><span class="row">${sandbox}${pill}</span></div>
<h2 class="big">${h(mn ? cur.name.mn : cur.name.en)}</h2><p class="muted">${h(mn ? cur.summary.mn : cur.summary.en)}${source ? ` · ${h(source)}` : ''}</p>
<div class="row between plan-line"><div class="price">${h(money(cur, mn))}</div>${period}</div>
<div class="row wrapgap">${e?.kind === 'subscription' && (e as unknown as Ent).source === 'polar' ? `${hasCustomer ? post('/billing/portal', c.token, button(c.l('Manage subscription and receipts', 'Захиалга, баримт удирдах'), 'btn btn-dark')) : `<span class="btn btn-dark is-off" aria-disabled="true">${c.l('Manage subscription', 'Захиалга удирдах')}</span>`}<small class="muted">${c.l('Payment method, receipts and invoices, cancelling and resuming are handled in the payment provider\'s customer portal.', 'Төлбөрийн хэрэгсэл, баримт, нэхэмжлэх, цуцлах, сэргээхийг төлбөрийн үйлчилгээний хэрэглэгчийн порталаар хийнэ.')}</small>` : `<a class="btn ghost" href="#plans">${c.l('Compare plans', 'Багц харьцуулах')}</a>`}</div></section>`;
  // credit wallet (one-time credits never renew)
  const wallet = `<section class="panel"><p class="eyebrow">${c.l('Inspection credit wallet', 'Шалгалтын кредит')}</p>${e?.kind === 'credit'
    ? `<div class="bignum">${Math.max(0, e.credits_total - e.credits_used)} <small>${c.l('available', 'боломжтой')}</small></div><p class="muted">${c.l(`${e.credits_total - e.credits_used} of ${e.credits_total} inspection(s) left`, `${e.credits_total}-аас ${e.credits_total - e.credits_used} шалгалт үлдсэн`)}. ${c.l('One-time credits do not renew.', 'Нэг удаагийн кредит автоматаар сунгагдахгүй.')}</p><div class="rows"><div class="rowi"><div class="grow">${c.l('Used', 'Ашигласан')}</div><strong>${e.credits_used}</strong></div><div class="rowi"><div class="grow">${c.l('Total', 'Нийт')}</div><strong>${e.credits_total}</strong></div></div>`
    : `<div class="bignum">0 <small>${c.l('credits', 'кредит')}</small></div><p class="muted">${c.l('No one-time inspection credits. The free website preview needs none.', 'Нэг удаагийн кредит алга. Үнэгүй урьдчилсан шалгалтад кредит хэрэггүй.')}</p>`}</section>`;
  // usage this period: only what is counted and enforced
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const inspections = (c.db.prepare('SELECT COUNT(*) n FROM jobs WHERE org_id = ? AND created_at >= ?').get(orgId, monthStart.toISOString()) as { n: number }).n;
  // AI assistance is shown as the share of what the plan includes, never as Tengvori's internal provider spending in dollars
  // (that is not a balance the customer holds; phase 1 §6)
  const included = cur.limits.aiTokens > 0 ? aiAllowanceMicros(cur) : 0;
  const aiUsed = e && included ? (e.kind === 'subscription'
    ? (c.db.prepare('SELECT COALESCE(SUM(u.actual_micros), 0) n FROM ai_usage u JOIN jobs j ON j.id = u.job_id LEFT JOIN jobs p ON p.id = j.parent_job_id WHERE COALESCE(p.entitlement_id, j.entitlement_id) = ? AND u.at >= ?').get(e.id, e.period_start ?? monthStart.toISOString()) as { n: number }).n
    : 0) : 0;
  const monitorRuns = usedThisPeriod(c.db, orgId, Date.now()), monitorCap = cur.features.scheduled ? cur.limits.scheduledPerMonth : 0;
  const bar = (label: string, used: number, total: number | null, shown: string) => `<div class="usage"><div class="row">${h(label)}<strong>${shown}</strong></div>${total ? `<progress class="meter" max="${total}" value="${Math.min(used, total)}">${used}/${total}</progress>` : ''}</div>`;
  const usage = `<section class="panel" id="usage"><div class="row between"><h2>${c.l('Usage this month', 'Энэ сарын хэрэглээ')}</h2><small class="muted">${h(monthStart.toISOString().slice(0, 10))} — ${c.l('today', 'өнөөдөр')}</small></div><div class="usage-grid">
${bar(c.l('Inspections started', 'Эхлүүлсэн шалгалт'), inspections, null, String(inspections))}
${bar(c.l('Scheduled monitoring runs', 'Хуваарьт хяналтын ажиллагаа'), monitorRuns, monitorCap || null, monitorCap ? `${monitorRuns} / ${monitorCap}` : c.l('not in this plan', 'багцад ороогүй'))}
${bar(c.l('AI assistance included', 'Багцад орсон AI туслалцаа'), aiUsed, included || null, !included ? c.l('not in this plan', 'багцад ороогүй') : e?.kind === 'subscription' ? c.l(`${Math.min(100, Math.round((aiUsed / included) * 100))}% used this period`, `энэ хугацаанд ${Math.min(100, Math.round((aiUsed / included) * 100))}% ашигласан`) : c.l('included with every inspection', 'шалгалт бүрт багтсан'))}
${bar(c.l('Pages per inspection (limit)', 'Нэг шалгалтын хуудас (хязгаар)'), 0, null, String(cur.limits.pagesPerInspection))}
</div><p class="muted small">${c.l('Only counted and enforced limits are shown. Evidence storage is kept per plan for its retention period.', 'Зөвхөн тоологддог, мөрдөгддөг хязгаарыг харуулав. Нотолгоог багцын хадгалах хугацаанд хадгална.')}</p></section>`;
  // plans from the one catalog
  const plans = `<section id="plans"><h2 class="sec">${c.l('Plans', 'Багцууд')}</h2><div class="plans">${CATALOG.map((p) => {
    const isCur = p.id === cur.id;
    const action = isCur ? `<span class="btn ghost is-off" aria-disabled="true">${c.l('Current plan', 'Одоогийн багц')}</span>`
      : p.status !== 'available' ? `<span class="btn ghost is-off" aria-disabled="true">${c.l('Not on sale yet', 'Хараахан зарагдаагүй')}</span>`
      : p.priceUsd && live ? `<a class="btn btn-dark" href="/billing/checkout/${p.id}">${c.l('Buy', 'Худалдаж авах')}</a>` : p.priceUsd ? `<span class="btn ghost is-off" aria-disabled="true">${c.l('Not on sale yet', 'Хараахан зарагдаагүй')}</span>` : `<a class="btn ghost" href="/new">${c.l('Start free', 'Үнэгүй эхлэх')}</a>`;
    return `<div class="plan${isCur ? ' plan-cur' : ''}"><strong>${h(mn ? p.name.mn : p.name.en)}</strong><div class="price">${h(money(p, mn))}</div><small class="muted">${p.kind === 'one_time' ? c.l('One-time, does not renew', 'Нэг удаа, сунгагдахгүй') : p.kind === 'subscription' ? c.l('Monthly, cancel any time', 'Сар бүр, хүссэн үедээ цуцална') : c.l('No card needed', 'Карт шаардлагагүй')}${p.status !== 'available' ? ` · ${c.l('proposed price', 'санал болгож буй үнэ')}` : ''}</small><ul class="ticks">${p.includes.map((i) => `<li>${h(mn ? i.mn : i.en)}</li>`).join('')}</ul>${action}</div>`;
  }).join('')}</div><p class="muted small">${c.l(`Paid inspections are not on sale yet. Early-access pilots: write to <a href="mailto:hello@tengvori.com">hello@tengvori.com</a>. Prices are proposals (catalog ${h(CATALOG_VERSION)}), in US dollars, plus sales tax or VAT where it applies; the payment provider shows the total before you pay.`, `Төлбөртэй шалгалт хараахан зарагдаагүй. Эрт хандалтын pilot: <a href="mailto:hello@tengvori.com">hello@tengvori.com</a> хаягаар бичнэ үү. Үнэ нь санал (каталог ${h(CATALOG_VERSION)}), ам.доллараар, шаардлагатай газарт борлуулалтын татвар эсвэл НӨАТ нэмэгдэнэ; төлөхийн өмнө төлбөрийн үйлчилгээ нийт дүнг харуулна.`)}</p></section>`;
  // payment history: only verified provider purchases
  const paid = c.db.prepare(`SELECT * FROM entitlements WHERE org_id = ? AND source = 'polar' ORDER BY created_at DESC LIMIT 50`).all(orgId) as unknown as Ent[];
  const history = `<section class="panel"><h2>${c.l('Payment history', 'Төлбөрийн түүх')}</h2>${paid.length ? labelled(`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Date', 'Огноо')}</th><th>${c.l('Product', 'Бүтээгдэхүүн')}</th><th>${c.l('Amount', 'Дүн')}</th><th>${c.l('Status', 'Төлөв')}</th><th>${c.l('Order', 'Захиалга')}</th></tr></thead><tbody>${paid.map((x) => { const p = CATALOG.find((q) => q.id === x.product_id); return `<tr><td>${when(x.created_at)}</td><td>${h(p ? (mn ? p.name.mn : p.name.en) : x.product_id)}</td><td>${x.sandbox ? c.l('Test, no charge', 'Тест, төлбөргүй') : '—'}</td><td><span class="pill pill-${x.status === 'revoked' ? 'bad' : x.status === 'active' ? 'ok' : 'muted'}">${h(statusText(c, x))}</span>${x.sandbox ? ` <span class="pill pill-accent">${c.l('test', 'тест')}</span>` : ''}</td><td><small class="muted">${h((x.external_id ?? '').slice(0, 18))}</small></td></tr>`; }).join('')}</tbody></table></div>`)
    : `<div class="zero"><span class="sq">${icon('card')}</span><p>${c.l('No payments yet.', 'Төлбөр хараахан алга.')} ${e ? c.l('Your current plan was granted without a payment.', 'Одоогийн багц төлбөргүйгээр олгогдсон.') : ''}</p></div>`}<p class="muted small">${c.l('Card details are handled by the payment provider and never stored by Tengvori.', 'Картын мэдээллийг төлбөрийн үйлчилгээ хариуцна; Tengvori хэзээ ч хадгалахгүй.')}</p></section>`;
  const lim = cur.limits;
  const credits = e?.kind === 'credit' ? Math.max(0, e.credits_total - e.credits_used) : 0;
  if (view === 'usage') {
    const limits = `<section class="panel"><h2>${c.l('Limits of your plan', 'Багцын хязгаар')}</h2><dl class="limits">
<div><dt>${c.l('Pages per inspection', 'Нэг шалгалтын хуудас')}</dt><dd>${lim.pagesPerInspection}</dd></div>
<div><dt>${c.l('Browser time per inspection', 'Нэг шалгалтын хугацаа')}</dt><dd>${lim.browserMinutes} ${c.l('min', 'мин')}</dd></div>
<div><dt>${c.l('Test-account roles', 'Тест бүртгэлийн эрх')}</dt><dd>${lim.testRoles || c.l('not included', 'ороогүй')}</dd></div>
<div><dt>${c.l('Contract documents', 'Гэрээний баримт')}</dt><dd>${lim.contractDocuments || c.l('not included', 'ороогүй')}</dd></div>
<div><dt>${c.l('API checks', 'API шалгалт')}</dt><dd>${lim.apiChecks || c.l('not included', 'ороогүй')}</dd></div>
<div><dt>${c.l('Evidence kept', 'Нотолгоо хадгалах')}</dt><dd>${lim.evidenceDays} ${c.l('days', 'хоног')}</dd></div></dl></section>`;
    const runNow = `<section class="runnow"><div><p class="eyebrow">${c.l('What you can run now', 'Одоо юу ажиллуулж болох вэ')}</p>
<div class="runnow-n"><b>${e?.kind === 'credit' ? credits : e?.kind === 'subscription' ? (monitorCap ? Math.max(0, monitorCap - monitorRuns) : '—') : c.l('Free check', 'Үнэгүй шалгалт')}</b><span>${e?.kind === 'credit' ? c.l(`one-time inspection credit(s) of ${e.credits_total}`, `${e.credits_total}-аас нэг удаагийн шалгалтын кредит`) : e?.kind === 'subscription' ? c.l('scheduled runs left this month', 'энэ сард үлдсэн хуваарьт шалгалт') : c.l(`public pages, up to ${lim.pagesPerInspection} per check — no credit needed`, `нийтийн хуудас, нэг шалгалтад ${lim.pagesPerInspection} хүртэл — кредит хэрэггүй`)}</span></div>
<p class="muted">${e?.kind === 'credit' ? c.l(`${credits} of ${e.credits_total} inspection(s) left. Each credit covers one inspection of one project and ${lim.retests} included retest(s) of the same approved plan. One-time credits do not renew${e.period_end ? `; usable until ${e.period_end.slice(0, 10)}` : ''}.`, `${e.credits_total}-аас ${credits} шалгалт үлдсэн. Кредит бүр нэг төслийн нэг шалгалт, ижил батлагдсан төлөвлөгөөний ${lim.retests} дахин шалгалтыг хамарна. Нэг удаагийн кредит сунгагдахгүй${e.period_end ? `; ${e.period_end.slice(0, 10)} хүртэл ашиглана` : ''}.`) : e ? c.l('Monitoring re-runs your approved checks on its schedule; it does not use one-time credits.', 'Хяналт таны батлагдсан шалгалтыг хуваарийн дагуу дахин ажиллуулна; нэг удаагийн кредит зарцуулахгүй.') : c.l('Requirements, signed-in pages, API and source review need a paid inspection (early-access pilots).', 'Шаардлага, нэвтэрсэн хэсэг, API, эх кодын хяналтад төлбөртэй шалгалт хэрэгтэй (эрт хандалтын pilot).')}</p></div>
<div class="runnow-act"><a class="btn btn-dark" href="/new">${c.l('Start an inspection', 'Шалгалт эхлүүлэх')}</a><a class="btn ghost" href="/billing">${c.l('Plan and payments', 'Багц, төлбөр')} →</a></div></section>`;
    return `<div class="ph"><div><h1>${c.l('Usage & credits', 'Хэрэглээ, кредит')}</h1><p>${c.l('What you can run now, and what this month has used.', 'Одоо юу ажиллуулж болох, энэ сард юу зарцуулсан.')}</p></div></div>
${runNow}${usage}<div class="grid2">${limits}${creditActivity(c, orgId) || `<section class="panel"><h2>${c.l('Credit activity', 'Кредитийн хөдөлгөөн')}</h2><p class="zero">${c.l('No credit has been used or given back yet.', 'Кредит хараахан зарцуулаагүй, буцаагаагүй.')}</p></section>`}</div>`;
  }
  return `<div class="ph"><div><h1>${c.l('Billing', 'Төлбөр')}</h1><p>${c.l('Your plan, payments, receipts and refund requests.', 'Багц, төлбөр, баримт, буцаалтын хүсэлт.')}</p></div><div class="ph-actions"><a class="btn ghost" href="/usage">${c.l('Usage & credits', 'Хэрэглээ, кредит')} →</a></div></div>
${live ? '' : `<p class="notice">${c.l('Live payments are switched off while Tengvori is in early access. Nothing can be charged from this page.', 'Tengvori эрт хандалтын үед бодит төлбөр унтраалттай. Энэ хуудаснаас юу ч төлүүлэхгүй.')}</p>`}
${unfinishedCheckout(c, orgId)}${planCard}${history}${plans}`;
}

export const BILLING_UI_ROUTES: Route[] = [
  { method: 'GET', path: /^\/(plan|billing)$/, need: 'user', handler: (c) => html(page(c.l('Billing', 'Төлбөр'), billingPage(c, 'billing') + refundSection(c), c.nav('billing'), c.msg)) },
  { method: 'GET', path: /^\/usage$/, need: 'user', handler: (c) => html(page(c.l('Usage & credits', 'Хэрэглээ, кредит'), billingPage(c, 'usage'), c.nav('usage'), c.msg)) },
];
