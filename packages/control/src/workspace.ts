// Customer workspace pages (product-experience directive §3): the overview dashboard, projects, inspection history,
// monitoring and developer access across the workspace. Every number comes from this workspace's own records, with
// its meaning stated; nothing is invented (no fake charts, renewals or activity).
import type { ReportModel } from '@tengvori/core';
import type { Db } from './db.js';
import { html } from './web.js';
import { h, page, when } from './views.js';
import { icon } from './shell.js';
import { activeGrant, orgOf, withCorrections, demoOffer, type Ctx, type Route } from './app.js';
import { currentPlan, effectiveStatus } from './billing.js';
import { DEMO_ORIGIN } from './demo.js';
import { PURPOSE_TEXT } from './i18n.js';

/** Each cell gets its column heading as data-label, so a table reads as stacked cards on a phone (CSS only). */
export function labelled(table: string): string {
  const heads = [...(table.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').replace(/"/g, '&quot;'));
  return table.replace(/<tr>([\s\S]*?)<\/tr>/g, (row, inner: string) => (inner.includes('<th') ? row : `<tr>${inner.replace(/<td>/g, (() => { let i = 0; return () => `<td data-label="${heads[i++] ?? ''}">`; })())}</tr>`));
}

interface Proj { id: string; name: string; origin: string; purpose: string; created_at: string }
interface Job { id: string; project_id: string; state: string; created_at: string; finished_at: string | null; stop_reason: string | null; report_json: string | null; retest_of: string | null }

/** Latest finished, uncorrected report of a project (corrections are applied for display). */
function latestReport(db: Db, projectId: string): { job: Job; report: ReportModel } | null {
  const rows = db.prepare(`SELECT id, project_id, state, created_at, finished_at, stop_reason, report_json, retest_of FROM jobs WHERE project_id = ? AND report_json IS NOT NULL ORDER BY created_at DESC LIMIT 10`).all(projectId) as unknown as Job[];
  for (const j of rows) {
    const r = withCorrections(db, j.id, JSON.parse(j.report_json!) as ReportModel);
    if (!r.corrections?.some((c) => c.kind === 'withdrawn')) return { job: j, report: r };
  }
  return null;
}
/** Confirmed problems to review in a report: failed findings, information-only observations excluded. */
const issuesIn = (r: ReportModel) => r.findings.filter((f) => f.severity !== 'info');
const important = (r: ReportModel) => r.findings.filter((f) => f.severity === 'critical' || f.severity === 'high');

/** Status shown for a project from its latest report: what the buyer should do, never a pass for a preview. */
function status(c: Ctx, r: ReportModel | null, running: boolean): string {
  if (running) return `<span class="pill pill-accent">${c.l('Running', 'Ажиллаж байна')}</span>`;
  if (!r) return `<span class="pill pill-muted">${c.l('Not inspected yet', 'Хараахан шалгаагүй')}</span>`;
  const s = r.decision.state;
  const [en, mn, tone] = s === 'action_required' ? ['Needs fixes', 'Засвар хэрэгтэй', 'bad'] : s === 'issues_found' ? ['Needs review', 'Хянах хэрэгтэй', 'warn']
    : s === 'incomplete' ? ['Access required', 'Хандалт хэрэгтэй', 'accent'] : s === 'preview' ? ['Website preview', 'Урьдчилсан шалгалт', 'muted']
    : s === 'not_conclusive' ? ['Did not complete', 'Гүйцээгүй', 'warn'] : ['Verified in scope', 'Хүрээнд баталгаажсан', 'ok'];
  return `<span class="pill pill-${tone}">${h(c.l(en, mn))}</span>`;
}
const target = (c: Ctx, p: Proj) => (p.origin === DEMO_ORIGIN ? c.l('Built-in synthetic app', 'Туршилтын зохиомол апп') : h(p.origin.replace(/^https?:\/\//, '')));
const STATE: Record<string, [string, string, string]> = { queued: ['Queued', 'Дараалалд', 'muted'], running: ['Running', 'Ажиллаж байна', 'accent'], completed: ['Completed', 'Дууссан', 'ok'], partial: ['Incomplete', 'Дутуу', 'warn'], failed: ['Failed', 'Амжилтгүй', 'bad'], cancelled: ['Cancelled', 'Цуцалсан', 'muted'], expired: ['Expired', 'Хугацаа дууссан', 'muted'] };
const jobPill = (c: Ctx, s: string) => { const x = STATE[s] ?? [s, s, 'muted']; return `<span class="pill pill-${x[2]}">${h(c.l(x[0], x[1]))}</span>`; };

function overview(c: Ctx): string {
  const { orgId } = orgOf(c);
  const ps = c.db.prepare('SELECT id, name, origin, purpose, created_at FROM projects WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at DESC').all(orgId) as unknown as Proj[];
  const first = (c.user!.name || '').split(/\s+/)[0] || c.user!.name;
  // first use: a guided launch with the real next actions, never a wall of zero counters (overnight redesign)
  if (!ps.length) return `<div class="ov-hello"><p class="eyebrow">${c.l('Welcome to Tengvori', 'Tengvori-д тавтай морил')}</p><h1>${c.l(`Good to see you, ${h(first)}.`, `Сайн байна уу, ${h(first)}.`)}</h1></div>
<section class="launch"><div class="launch-main"><h2>${c.l('Add the software you want to check.', 'Шалгуулах програмаа нэмнэ үү.')}</h2><p class="lead">${c.l("Start with its web address. We'll show you what we can check and what access is needed.", 'Вэб хаягаас нь эхэлнэ. Юуг шалгаж болох, ямар хандалт хэрэгтэйг бид харуулна.')}</p>
<ol class="launch-steps"><li><b>${c.l('Add the address', 'Хаягаа нэмнэ')}</b><span>${c.l('A website or web application you own or may test.', 'Таны эзэмшдэг эсвэл шалгах эрхтэй вэбсайт, вэб апп.')}</span></li><li><b>${c.l('Confirm permission', 'Зөвшөөрлөө баталгаажуулна')}</b><span>${c.l('You confirm you may test it; we approve the site before its first check.', 'Шалгах эрхтэйгээ баталгаажуулж, бид сайтыг эхний шалгалтаас өмнө батална.')}</span></li><li><b>${c.l('Read the free website check', 'Үнэгүй вэбсайтын шалгалтаа уншина')}</b><span>${c.l('Pages, files, browser errors, phone layout and accessibility rules — each with a screenshot.', 'Хуудас, файл, хөтчийн алдаа, утасны харагдац, хүртээмжийн дүрэм — тус бүр screenshot-той.')}</span></li></ol>
<a class="btn btn-dark" href="/new">${icon('plus')}${c.l('Add your software', 'Програмаа нэмэх')}</a></div>
<aside class="launch-side"><h3>${c.l('What the free check covers', 'Үнэгүй шалгалт юуг хамрах вэ')}</h3><ul class="ticks"><li>${c.l('Public pages only, nothing is submitted or changed', 'Зөвхөн нийтийн хуудас, юу ч илгээхгүй, өөрчлөхгүй')}</li><li>${c.l('Contract, signed-in and API checks need your developer’s test access (early-access pilots)', 'Гэрээ, нэвтэрсэн хэсэг, API-ийн шалгалтад хөгжүүлэгчийн тест хандалт хэрэгтэй (эрт хандалтын pilot)')}</li><li>${c.l('What cannot be checked is listed as not checked — never as passed', 'Шалгах боломжгүйг «шалгаагүй» гэж жагсаана — хэзээ ч «амжилттай» биш')}</li></ul>${demoOffer(c)}</aside></section>`;
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const jobs = c.db.prepare(`SELECT j.id, j.project_id, j.state, j.created_at, j.finished_at, j.stop_reason, NULL AS report_json, j.retest_of FROM jobs j WHERE j.org_id = ? ORDER BY j.created_at DESC LIMIT 200`).all(orgId) as unknown as Job[];
  const done30 = jobs.filter((j) => j.created_at >= since && ['completed', 'partial'].includes(j.state)).length;
  const running = jobs.filter((j) => j.state === 'queued' || j.state === 'running');
  const latest = new Map(ps.map((p) => [p.id, latestReport(c.db, p.id)]));
  const issues = [...latest.values()].reduce((a, x) => a + (x ? issuesIn(x.report).length : 0), 0);
  const imp = [...latest.values()].reduce((a, x) => a + (x ? important(x.report).length : 0), 0);
  const { entitlement: e } = currentPlan(c.db, orgId);
  const credits = e && e.kind === 'credit' ? Math.max(0, e.credits_total - e.credits_used) : null;
  const steps = nextSteps(c, ps, latest, new Set(running.map((j) => j.project_id)));
  const top = steps[0];
  const head = `<div class="ph ov-head"><div><h1>${c.l(`Good to see you, ${h(first)}.`, `Сайн байна уу, ${h(first)}.`)}</h1><p>${top ? c.l(`${steps.length} thing(s) need your decision.`, `${steps.length} зүйлд таны шийдвэр хэрэгтэй.`) : c.l('Nothing is waiting for you.', 'Танд хүлээгдэж буй зүйл алга.')}</p></div><div class="ph-actions"><a class="btn btn-dark" href="/new">${icon('plus')}${c.l('New inspection', 'Шинэ шалгалт')}</a></div></div>`;
  const decision = top ? `<section class="decision"><span class="sq">${icon(top.ic)}</span><div class="grow"><p class="eyebrow">${c.l('Needs your decision', 'Таны шийдвэр хэрэгтэй')}</p><h2>${top.title}</h2><p>${top.text}</p></div><a class="btn btn-dark" href="${top.href}">${top.label} →</a></section>`
    : `<section class="decision calm"><span class="sq">${icon('check')}</span><div class="grow"><p class="eyebrow">${c.l('All caught up', 'Бүгд цэгцтэй')}</p><h2>${c.l('No report or approval is waiting.', 'Хүлээгдэж буй тайлан, зөвшөөрөл алга.')}</h2><p>${c.l('After your developer delivers an update, run a retest from the project.', 'Хөгжүүлэгч шинэчлэлт хүлээлгэн өгсний дараа төслөөсөө дахин шалгалт ажиллуулна уу.')}</p></div></section>`;
  const strip = `<dl class="strip"><div><dt>${c.l('Projects', 'Төслүүд')}</dt><dd>${ps.length}</dd></div><div><dt>${c.l('Inspections, 30 days', 'Шалгалт, 30 хоног')}</dt><dd>${done30}${running.length ? ` <small>${c.l(`· ${running.length} running`, `· ${running.length} ажиллаж байна`)}</small>` : ''}</dd></div><div><dt>${c.l('Issues to review', 'Хянах асуудал')}</dt><dd>${issues}${imp ? ` <small>${c.l(`· ${imp} important`, `· ${imp} чухал`)}</small>` : ''}</dd></div><div><dt>${c.l('Credits left', 'Үлдсэн кредит')}</dt><dd>${credits ?? '—'} <a class="small" href="/usage">${c.l('Usage', 'Хэрэглээ')} →</a></dd></div></dl>`;
  const projRows = ps.slice(0, 6).map((p) => { const x = latest.get(p.id); const n = x ? issuesIn(x.report).length : 0; return `<a class="rowi rowlink" href="/p/${p.id}"><span class="sq">${icon(p.origin === DEMO_ORIGIN ? 'shield' : 'globe')}</span><div class="grow"><strong>${h(p.name)}</strong><small>${target(c, p)} · ${x ? `${c.l('last inspected', 'сүүлд шалгасан')} ${when(x.job.finished_at ?? x.job.created_at)}${n ? ` · ${c.l(`${n} issue(s)`, `${n} асуудал`)}` : ''}` : h(PURPOSE_TEXT[p.purpose]?.[c.lang] ?? '')}</small></div>${status(c, x?.report ?? null, running.some((j) => j.project_id === p.id))}</a>`; }).join('');
  const names = new Map(ps.map((p) => [p.id, p.name]));
  const recent = jobs.slice(0, 6).map((j) => `<a class="rowi rowlink" href="/p/${j.project_id}/i/${j.id}"><span class="sq">${icon(j.state === 'completed' ? 'check' : j.state === 'running' || j.state === 'queued' ? 'clock' : 'file')}</span><div class="grow"><strong>${h(names.get(j.project_id) ?? '')}</strong><small>${j.retest_of ? c.l('Retest', 'Дахин шалгалт') : c.l('Inspection', 'Шалгалт')} · ${when(j.created_at)}</small></div>${jobPill(c, j.state)}</a>`).join('');
  const more = steps.slice(1, 5).map((x) => `<div class="rowi"><span class="sq">${icon(x.ic)}</span><div class="grow"><strong>${x.title}</strong><small>${x.text}</small></div><a class="btn ghost small" href="${x.href}">${x.label}</a></div>`).join('');
  return `${head}${decision}${strip}<div class="grid2"><section class="panel"><div class="row between"><h2>${c.l('Your projects', 'Таны төслүүд')}</h2><a class="btn ghost small" href="/projects">${c.l('All projects', 'Бүх төсөл')}</a></div><div class="rows">${projRows}</div></section>
<div><section class="panel"><div class="row between"><h2>${c.l('Recent activity', 'Сүүлийн үйлдэл')}</h2><a class="btn ghost small" href="/inspections">${c.l('History', 'Түүх')}</a></div><div class="rows">${recent || `<p class="zero">${c.l('No inspections yet.', 'Шалгалт хараахан алга.')}</p>`}</div></section>
${more ? `<section class="panel"><h2>${c.l('Also waiting', 'Мөн хүлээгдэж буй')}</h2><div class="rows">${more}</div></section>` : ''}</div></div>`;
}

/** What needs the buyer's decision, in priority order, computed from the records (permission, reports, first check). */
function nextSteps(c: Ctx, ps: Proj[], latest: Map<string, { job: Job; report: ReportModel } | null>, running: Set<string>): { ic: string; title: string; text: string; href: string; label: string }[] {
  const out: { ic: string; title: string; text: string; href: string; label: string; rank: number }[] = [];
  for (const p of ps) {
    if (!activeGrant(c.db, p.id)) { out.push({ rank: 1, ic: 'lock', title: h(p.name), text: c.l('Before anything runs, confirm that you may inspect it.', 'Юу ч ажиллахаас өмнө шалгах эрхтэйгээ баталгаажуулна уу.'), href: `/p/${p.id}/permission`, label: c.l('Confirm', 'Баталгаажуулах') }); continue; }
    const x = latest.get(p.id);
    if (x && x.report.decision.state === 'action_required') out.push({ rank: 0, ic: 'alert', title: h(p.name), text: c.l(`The latest report needs fixes: ${important(x.report).length} important issue(s).`, `Сүүлийн тайланд засвар хэрэгтэй: ${important(x.report).length} чухал асуудал.`), href: `/p/${p.id}/i/${x.job.id}`, label: c.l('Review the report', 'Тайланг хянах') });
    else if (x && x.report.decision.state === 'preview') out.push({ rank: 3, ic: 'key', title: h(p.name), text: c.l('Only a website preview so far. Add requirements and test access for a full inspection.', 'Одоогоор зөвхөн урьдчилсан шалгалт. Бүрэн шалгалтад шаардлага, тест хандалт нэмнэ үү.'), href: `/p/${p.id}`, label: c.l('Add', 'Нэмэх') });
    else if (!x && !running.has(p.id)) out.push({ rank: 2, ic: 'scan', title: h(p.name), text: c.l('Not inspected yet. Review the plan and start the first check.', 'Хараахан шалгаагүй. Төлөвлөгөөгөө хянаад эхний шалгалтаа эхлүүлнэ үү.'), href: `/p/${p.id}/review`, label: c.l('Review and start', 'Хянаад эхлүүлэх') });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/** Plan and usage from the entitlement itself; the meters show only limits that are actually enforced. */
function planCard(c: Ctx, orgId: string): string {
  const { product, entitlement: e } = currentPlan(c.db, orgId);
  const name = c.lang === 'mn' ? product.name.mn : product.name.en;
  const st = e ? effectiveStatus(e) : null;
  const pill = !e ? `<span class="pill pill-muted">${c.l('Free', 'Үнэгүй')}</span>` : st === 'past_due' ? `<span class="pill pill-warn">${c.l('Payment due', 'Төлбөр хүлээгдэж байна')}</span>` : `<span class="pill pill-ok">${c.l('Active', 'Идэвхтэй')}</span>`;
  const sandbox = e && (e as { sandbox?: number }).sandbox ? `<p class="muted small">${c.l('Test-mode entitlement (sandbox), not a real purchase.', 'Тест горимын эрх (sandbox), бодит худалдан авалт биш.')}</p>` : '';
  const lim = product.limits;
  const usage = (label: string, used: number, total: number, unit = '') => `<div class="usage"><div class="row">${h(label)}<strong>${used}${unit} / ${total}${unit}</strong></div><progress class="meter" max="${total || 1}" value="${Math.min(used, total)}">${used} / ${total}</progress></div>`;
  const body = !e ? `<p class="muted">${c.l(`Public pages only: up to ${lim.pagesPerInspection} pages per check. Requirements, signed-in features, API and source review need a paid inspection.`, `Зөвхөн нийтийн хуудас: нэг шалгалтад ${lim.pagesPerInspection} хүртэл хуудас. Шаардлага, нэвтэрсэн хэсэг, API, эх кодын шалгалт төлбөртэй.`)}</p>`
    : e.kind === 'credit' ? usage(c.l('Inspection credits used', 'Ашигласан кредит'), e.credits_used, e.credits_total) + `<p class="muted small">${c.l('One-time credits do not renew.', 'Нэг удаагийн кредит автоматаар сунгагдахгүй.')}${e.period_end ? ' ' + c.l(`Usable until ${e.period_end.slice(0, 10)}.`, `${e.period_end.slice(0, 10)} хүртэл ашиглана.`) : ''}</p>`
    : `<p class="muted">${e.period_end ? (e.cancel_at_period_end ? c.l(`Ends ${e.period_end.slice(0, 10)}`, `${e.period_end.slice(0, 10)}-нд дуусна`) : c.l(`Paid through ${e.period_end.slice(0, 10)}`, `${e.period_end.slice(0, 10)} хүртэл төлсөн`)) : ''}</p>`;
  return `<section class="panel"><div class="row between"><h2>${c.l('Plan & usage', 'Багц, хэрэглээ')}</h2>${pill}</div><p><strong>${h(name)}</strong></p>${body}${sandbox}<a class="btn btn-dark" style="width:100%" href="/billing">${c.l('Manage billing', 'Төлбөр удирдах')} →</a></section>`;
}

/** What needs the buyer's attention now, computed from the records (permission, approval, reports). */
function actionCenter(c: Ctx, ps: Proj[], latest: Map<string, { job: Job; report: ReportModel } | null>): string {
  const items: string[] = [];
  const add = (ic: string, text: string, href: string, label: string) => items.push(`<div class="rowi"><span class="sq">${icon(ic)}</span><div class="grow"><small>${text}</small></div><a class="btn ghost" href="${href}">${label}</a></div>`);
  for (const p of ps) {
    if (!activeGrant(c.db, p.id)) { add('lock', c.l(`${h(p.name)}: confirm that you may inspect it`, `${h(p.name)}: шалгах зөвшөөрлөө баталгаажуулна уу`), `/p/${p.id}/permission`, c.l('Confirm', 'Баталгаажуулах')); continue; }
    const x = latest.get(p.id);
    if (x && x.report.decision.state === 'action_required') add('alert', c.l(`${h(p.name)}: the latest report needs fixes`, `${h(p.name)}: сүүлийн тайланд засвар хэрэгтэй`), `/p/${p.id}/i/${x.job.id}`, c.l('Review', 'Хянах'));
    else if (x && x.report.decision.state === 'preview') add('key', c.l(`${h(p.name)}: only a website preview so far. Add requirements and test access`, `${h(p.name)}: одоогоор зөвхөн урьдчилсан шалгалт. Шаардлага, тест хандалт нэмнэ үү`), `/p/${p.id}`, c.l('Add', 'Нэмэх'));
    if (items.length >= 5) break;
  }
  return `<section class="panel"><h2>${c.l('Next steps', 'Дараагийн алхам')}</h2><div class="rows">${items.join('') || `<p class="zero">${c.l('Nothing needs your attention right now.', 'Одоогоор анхаарах зүйл алга.')}</p>`}</div></section>`;
}

function projects(c: Ctx): string {
  const { orgId } = orgOf(c);
  const q = (c.url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 80), sort = c.url.searchParams.get('sort') === 'name' ? 'name' : 'recent';
  const showArchived = c.url.searchParams.get('archived') === '1';
  const archivedCount = (c.db.prepare('SELECT COUNT(*) n FROM projects WHERE org_id = ? AND archived_at IS NOT NULL').get(orgId) as { n: number }).n;
  let ps = c.db.prepare(`SELECT id, name, origin, purpose, created_at FROM projects WHERE org_id = ? AND archived_at IS ${showArchived ? 'NOT NULL' : 'NULL'} ORDER BY created_at DESC`).all(orgId) as unknown as Proj[];
  if (q) ps = ps.filter((p) => p.name.toLowerCase().includes(q) || p.origin.toLowerCase().includes(q));
  const latest = new Map(ps.map((p) => [p.id, latestReport(c.db, p.id)]));
  if (sort === 'name') ps.sort((a, b) => a.name.localeCompare(b.name)); else ps.sort((a, b) => (latest.get(b.id)?.job.created_at ?? b.created_at).localeCompare(latest.get(a.id)?.job.created_at ?? a.created_at));
  const rows = ps.map((p) => { const x = latest.get(p.id); return `<tr><td><a href="/p/${p.id}">${h(p.name)}</a><br><small class="muted">${target(c, p)}</small></td><td>${h(PURPOSE_TEXT[p.purpose]?.[c.lang] ?? p.purpose)}</td><td>${x ? when(x.job.finished_at ?? x.job.created_at) : '—'}</td><td>${status(c, x?.report ?? null, false)}</td><td>${x ? issuesIn(x.report).length : '—'}</td><td><a class="btn ghost small" href="/p/${p.id}">${c.l('Open', 'Нээх')}</a></td></tr>`; }).join('');
  const archLink = showArchived ? `<p><a href="/projects">← ${c.l('Active projects', 'Идэвхтэй төслүүд')}</a></p>` : archivedCount ? `<p class="small"><a href="/projects?archived=1">${c.l(`Archived projects (${archivedCount})`, `Архивласан төсөл (${archivedCount})`)}</a></p>` : '';
  return `<div class="ph"><div><h1>${showArchived ? c.l('Archived projects', 'Архивласан төслүүд') : c.l('Projects', 'Төслүүд')}</h1>${archLink}<p>${c.l('Each project holds one piece of software, its approved requirements, access and every inspection of it.', 'Төсөл бүр нэг програм, түүний батлагдсан шаардлага, хандалт, бүх шалгалтыг агуулна.')}</p></div><div class="ph-actions"><a class="btn btn-dark" href="/new">${icon('plus')}${c.l('New project', 'Шинэ төсөл')}</a></div></div>
<form class="toolbar" method="get" action="/projects"><input type="search" name="q" value="${h(q)}" placeholder="${c.l('Search by name or address', 'Нэр эсвэл хаягаар хайх')}" aria-label="${c.l('Search projects', 'Төсөл хайх')}"><select name="sort" aria-label="${c.l('Sort', 'Эрэмбэлэх')}"><option value="recent">${c.l('Last inspected', 'Сүүлд шалгасан')}</option><option value="name"${sort === 'name' ? ' selected' : ''}>${c.l('Name', 'Нэр')}</option></select><button class="btn ghost" type="submit">${c.l('Apply', 'Хэрэглэх')}</button></form>
<section class="panel">${ps.length ? `${labelled(`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Project', 'Төсөл')}</th><th>${c.l('Purpose', 'Зорилго')}</th><th>${c.l('Last inspected', 'Сүүлд шалгасан')}</th><th>${c.l('Status', 'Төлөв')}</th><th>${c.l('Issues', 'Асуудал')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`)}` : `<div class="zero"><span class="sq">${icon('folder')}</span><p>${q ? c.l('No project matches your search.', 'Хайлтад тохирох төсөл алга.') : c.l('No projects yet.', 'Төсөл хараахан алга.')}</p><a class="btn btn-dark" href="/new">${c.l('Add your first project', 'Анхны төслөө нэмэх')}</a></div>`}</section>`;
}

function inspections(c: Ctx): string {
  const { orgId } = orgOf(c);
  const jobs = c.db.prepare(`SELECT j.id, j.project_id, j.state, j.created_at, j.finished_at, j.stop_reason, j.report_json, j.retest_of, p.name FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.org_id = ? ORDER BY j.created_at DESC LIMIT 100`).all(orgId) as unknown as (Job & { name: string })[];
  const rows = jobs.map((j) => {
    const r = j.report_json ? withCorrections(c.db, j.id, JSON.parse(j.report_json) as ReportModel) : null;
    const corr = r?.corrections?.length ? ` <span class="pill pill-warn">${r.corrections.some((x) => x.kind === 'withdrawn') ? c.l('Withdrawn', 'Хүчингүй') : c.l('Corrected', 'Засагдсан')}</span>` : '';
    const what = r ? (r.kind === 'website_preview' ? c.l('Website preview', 'Урьдчилсан шалгалт') : c.l(`${r.buyerCounts?.approved ?? r.counts.total} requirement(s)`, `${r.buyerCounts?.approved ?? r.counts.total} шаардлага`)) : '—';
    return `<tr><td><a href="/p/${j.project_id}/i/${j.id}">${h(j.name)}</a><br><small class="muted">${j.retest_of ? c.l('Retest', 'Дахин шалгалт') : c.l('Inspection', 'Шалгалт')} · ${h(j.id)}</small></td><td>${when(j.created_at)}</td><td>${jobPill(c, j.state)}${corr}</td><td>${what}</td><td>${r ? status(c, r, false) : '—'}</td></tr>`;
  }).join('');
  return `<div class="ph"><div><h1>${c.l('Inspections & reports', 'Шалгалт, тайлан')}</h1><p>${c.l('Every inspection in this workspace. Reports never change after they are written; corrections are shown on top.', 'Энэ ажлын орчны бүх шалгалт. Тайлан бичигдсэний дараа өөрчлөгдөхгүй; засвар дээр нь харагдана.')}</p></div></div>
<section class="panel">${jobs.length ? `${labelled(`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Project', 'Төсөл')}</th><th>${c.l('Started', 'Эхэлсэн')}</th><th>${c.l('Run', 'Явц')}</th><th>${c.l('Scope', 'Хүрээ')}</th><th>${c.l('Result', 'Үр дүн')}</th></tr></thead><tbody>${rows}</tbody></table></div>`)}` : `<div class="zero"><span class="sq">${icon('file')}</span><p>${c.l('No inspections yet.', 'Шалгалт хараахан алга.')}</p><a class="btn btn-dark" href="/new">${c.l('Start an inspection', 'Шалгалт эхлүүлэх')}</a></div>`}</section>`;
}

function monitoringList(c: Ctx): string {
  const { orgId } = orgOf(c);
  const rows = c.db.prepare(`SELECT s.project_id, s.state, s.cadence, s.next_run_at, s.pause_reason, p.name FROM schedules s JOIN projects p ON p.id = s.project_id WHERE s.org_id = ? ORDER BY p.name`).all(orgId) as { project_id: string; state: string; cadence: string; next_run_at: string | null; pause_reason: string | null; name: string }[];
  const body = rows.length ? `${labelled(`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Project', 'Төсөл')}</th><th>${c.l('Schedule', 'Хуваарь')}</th><th>${c.l('State', 'Төлөв')}</th><th>${c.l('Next run', 'Дараагийн')}</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${h(r.name)}</td><td>${r.cadence === 'daily' ? c.l('Daily', 'Өдөр бүр') : c.l('Weekly', '7 хоног бүр')}</td><td><span class="pill pill-${r.state === 'active' ? 'ok' : 'warn'}">${r.state === 'active' ? c.l('On', 'Асаалттай') : c.l('Paused', 'Түр зогссон')}</span></td><td>${r.state === 'active' ? when(r.next_run_at) : '—'}</td><td><a class="btn ghost small" href="/p/${r.project_id}/monitoring">${c.l('Manage', 'Удирдах')}</a></td></tr>`).join('')}</tbody></table></div>`)}`
    : `<div class="zero"><span class="sq">${icon('activity')}</span><p>${c.l('No project is monitored yet. Monitoring re-runs an approved inspection on a schedule and emails you only when something changes.', 'Тогтмол хяналттай төсөл алга. Хяналт нь батлагдсан шалгалтыг хуваарийн дагуу дахин ажиллуулж, өөрчлөлт гарсан үед л имэйл илгээнэ.')}</p><a class="btn ghost" href="/projects">${c.l('Choose a project', 'Төсөл сонгох')}</a></div>`;
  return `<div class="ph"><div><h1>${c.l('Monitoring', 'Тогтмол хяналт')}</h1><p>${c.l('Scheduled re-inspections compared with the previous comparable run.', 'Өмнөх харьцуулж болох ажиллагаатай тулгадаг хуваарьт дахин шалгалт.')}</p></div></div><section class="panel">${body}</section>`;
}

function developerAccess(c: Ctx): string {
  const { orgId } = orgOf(c);
  const ps = c.db.prepare('SELECT id, name, origin FROM projects WHERE org_id = ? AND archived_at IS NULL ORDER BY name').all(orgId) as { id: string; name: string; origin: string }[];
  const rows = ps.map((p) => {
    const ids = (c.db.prepare('SELECT COUNT(*) n FROM test_identities WHERE project_id = ? AND revoked_at IS NULL').get(p.id) as { n: number }).n;
    const src = c.db.prepare('SELECT repos_json FROM source_links WHERE project_id = ?').get(p.id) as { repos_json: string } | undefined;
    const api = c.db.prepare('SELECT 1 FROM api_plans WHERE project_id = ?').get(p.id);
    const yes = (on: boolean, en: string, mn: string) => `<span class="pill pill-${on ? 'ok' : 'muted'}">${h(c.l(en, mn))}</span>`;
    return `<tr><td>${h(p.name)}</td><td>${yes(ids > 0, ids ? `${ids} account(s)` : 'None', ids ? `${ids} бүртгэл` : 'Алга')}</td><td>${yes(!!src, src ? 'Connected' : 'Not connected', src ? 'Холбогдсон' : 'Холбогдоогүй')}</td><td>${yes(!!api, api ? 'Approved' : 'Not added', api ? 'Батлагдсан' : 'Нэмээгүй')}</td><td><a class="btn ghost small" href="/p/${p.id}/access">${c.l('Test access', 'Тест хандалт')}</a> <a class="btn ghost small" href="/p/${p.id}/source">GitHub</a> <a class="btn ghost small" href="/p/${p.id}/api">API</a></td></tr>`;
  }).join('');
  return `<div class="ph"><div><h1>${c.l('Developer access', 'Хөгжүүлэгчийн хандалт')}</h1><p>${c.l('What each project can be checked with: test accounts your developer supplied, a read-only GitHub connection and an API description. Your developer is invited per project and never becomes a workspace member.', 'Төсөл бүрийг юугаар шалгаж болох: хөгжүүлэгчийн өгсөн тест бүртгэл, зөвхөн унших GitHub холболт, API тодорхойлолт. Хөгжүүлэгчийг төсөл бүрт урьдаг бөгөөд ажлын орчны гишүүн болохгүй.')}</p></div></div>
<section class="panel">${ps.length ? `${labelled(`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Project', 'Төсөл')}</th><th>${c.l('Test accounts', 'Тест бүртгэл')}</th><th>GitHub</th><th>API</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`)}` : `<div class="zero"><p>${c.l('Add a project first.', 'Эхлээд төсөл нэмнэ үү.')}</p></div>`}</section>`;
}

export const WORKSPACE_ROUTES: Route[] = [
  { method: 'GET', path: /^\/$/, need: 'user', handler: (c) => html(page(c.l('Overview', 'Тойм'), overview(c), c.nav('home'), c.msg)) },
  { method: 'GET', path: /^\/projects$/, need: 'user', handler: (c) => html(page(c.l('Projects', 'Төслүүд'), projects(c), c.nav('projects'), c.msg)) },
  { method: 'GET', path: /^\/inspections$/, need: 'user', handler: (c) => html(page(c.l('Inspections & reports', 'Шалгалт, тайлан'), inspections(c), c.nav('inspections'), c.msg)) },
  { method: 'GET', path: /^\/monitoring$/, need: 'user', handler: (c) => html(page(c.l('Monitoring', 'Тогтмол хяналт'), monitoringList(c), c.nav('monitoring'), c.msg)) },
  { method: 'GET', path: /^\/developer$/, need: 'user', handler: (c) => html(page(c.l('Developer access', 'Хөгжүүлэгчийн хандалт'), developerAccess(c), c.nav('developer'), c.msg)) },
];
