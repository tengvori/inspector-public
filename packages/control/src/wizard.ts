// The five-step inspection wizard (product-experience directive §4): Add your software → Tell us what you expect →
// Connect test access → Review your inspection plan → Run inspection. The steps wrap the real pages (permission,
// requirement documents, test access, API, GitHub, plan review); progress is read from the records, never assumed.
import { type Db, newId, now, tx } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, field, h, page, post, when } from './views.js';
import { icon } from './shell.js';
import { activeGrant, audit, projectOf, signedInFor, type Ctx, type Route } from './app.js';
import { approvedRequirements, projectRequirements, submitDocument } from './documents.js';
import { aiFeature } from './aiops.js';
import { agentBlocked } from './agentjob.js';
import { readiness, readinessCard } from './checks.js';
import { inspectionPreview, costText, costData } from './preview.js';
import { currentPlan, paidFeatures } from './billing.js';
import { targetAllowed } from './internal.js';
import { executionPaused } from './db.js';
import { activeIdentities } from './handover.js';
import { proposeQuestions } from '@tengvori/ai';
import { websiteCheckPlan, type InspectionPlan } from '@tengvori/core';
import { PURPOSE_TEXT } from './i18n.js';
import { atLeast } from './auth.js';

type P = { id: string; org_id: string; name: string; origin: string; url: string; purpose: string; role: string };
const STEP: [string, string, string, string][] = [
  ['Software', 'Програм', 'Choose the target', 'Шалгах програм'], ['Requirements', 'Шаардлага', 'What should work', 'Юу ажиллах ёстой'],
  ['Test access', 'Тест хандалт', 'Connect your developer', 'Хөгжүүлэгчээ холбох'], ['Review plan', 'Төлөвлөгөө', 'Approve the checks', 'Шалгалтыг батлах'],
  ['Run inspection', 'Эхлүүлэх', 'Start when ready', 'Бэлэн үед эхлүүлэх'],
];
const hrefOf = (pid: string | null, n: number) => (!pid ? (n === 1 ? '/new' : null) : [`/p/${pid}/permission`, `/p/${pid}/requirements`, `/p/${pid}/setup/access`, `/p/${pid}/review`, `/p/${pid}/run`][n - 1]!);

/** What is already done, from the records (step 4 counts as done once an inspection ran on this setup). */
function doneSteps(c: Ctx, p: P | null): boolean[] {
  if (!p) return [false, false, false, false, false];
  const g = activeGrant(c.db, p.id);
  const reqs = projectRequirements(c.db, c.cfg, p.id).length;
  const access = activeIdentities(c.db, p.id).length > 0 || !!c.db.prepare('SELECT 1 FROM api_plans WHERE project_id = ?').get(p.id) || !!c.db.prepare('SELECT 1 FROM source_links WHERE project_id = ?').get(p.id);
  const ran = !!c.db.prepare('SELECT 1 FROM jobs WHERE project_id = ? LIMIT 1').get(p.id);
  return [!!g, reqs > 0, access, ran, ran];
}

/** Per step, in plain words: what we need from the buyer, why, and what happens next (B2: no step without its reason). */
const STEP_WHY: [string, string][][] = [
  [['The address of your software (a test copy is safest) and why you are checking it.', 'Програмынхаа хаяг (тест хувилбар хамгийн аюулгүй), яагаад шалгаж байгаагаа.'],
    ['We only inspect software you are allowed to test, and only at the address you give.', 'Бид зөвхөн таны шалгах эрхтэй програмыг, таны өгсөн хаяг дээр л шалгана.'],
    ['Confirm your permission, then tell us what was promised.', 'Зөвшөөрлөө баталгаажуулаад, юу амласныг бидэнд хэлнэ.']],
  [['Your contract, statement of work, or a few lines about what should work.', 'Гэрээ, ажлын даалгавар, эсвэл юу ажиллах ёстойг хэдэн мөрөөр.'],
    ['Every point you approve becomes a requirement the report gives a verdict on. Without them the run is only a website preview.', 'Таны баталсан санаа бүр тайланд дүгнэлт авах шаардлага болно. Шаардлагагүй бол зөвхөн вэбсайтын урьдчилсан шалгалт хийгдэнэ.'],
    ['Give test access so features behind the sign-in can be checked.', 'Нэвтэрсний дараах хэсгийг шалгуулахын тулд тест хандалт өгнө.']],
  [['Test accounts, an API description or code access. All optional; your developer usually supplies them.', 'Тест бүртгэл, API тодорхойлолт эсвэл кодын хандалт. Бүгд заавал биш; ихэвчлэн хөгжүүлэгч өгдөг.'],
    ['Without access, features behind the sign-in cannot be checked and are reported as not checked.', 'Хандалтгүй бол нэвтэрсний дараах боломжуудыг шалгах боломжгүй тул «шалгаагүй» гэж тайлагнана.'],
    ['Review exactly what will and will not be checked.', 'Юу шалгагдах, юу шалгагдахгүйг яг хянана.']],
  [['Your review of the plan.', 'Төлөвлөгөөг хянах.'],
    ['Nothing runs until you start it. The plan shows what is covered and what is left out, before any credit is used.', 'Та эхлүүлэх хүртэл юу ч ажиллахгүй. Кредит зарцуулахаас өмнө юу хамрагдах, юу үлдэхийг төлөвлөгөө харуулна.'],
    ['Start the inspection. The report arrives when it finishes.', 'Шалгалтаа эхлүүлнэ. Дуусмагц тайлан гарна.']],
  [['Your go-ahead.', 'Таны зөвшөөрөл.'],
    ['Starting creates one run inside your permission and limits. Nothing outside them is opened or changed.', 'Эхлүүлэхэд таны зөвшөөрөл, хязгаарын дотор нэг шалгалт үүснэ. Түүнээс гадуур юу ч нээгдэхгүй, өөрчлөгдөхгүй.'],
    ['It runs on its own. You can leave this page; the report appears here and you get an email.', 'Өөрөө ажиллана. Та энэ хуудсыг орхиж болно; тайлан энд гарч, танд имэйл ирнэ.']],
];

/** The live inspection plan (B2): built only from the records (permission, requirements and their readiness, access,
 *  plan entitlement, AI switch). It never shows a score: counts with their meaning, and what stays unchecked. */
export function planPreview(c: Ctx, p: P | null): string {
  const head = `<p class="wz2-plan-h"><b>${c.l('Your inspection plan', 'Таны шалгалтын төлөвлөгөө')}</b><span>${c.l('updates as you go', 'алхам бүрт шинэчлэгдэнэ')}</span></p>`;
  if (!p) return `<aside class="wz2-plan" aria-label="${c.l('Your inspection plan', 'Таны шалгалтын төлөвлөгөө')}">${head}<p class="wz2-plan-empty">${c.l('Add your software to start the plan. Until you add requirements and access, an inspection is a free website preview of public pages: pages load, phone layout, accessibility rules and visible security headers.', 'Төлөвлөгөөг эхлүүлэхийн тулд програмаа нэмнэ үү. Шаардлага, хандалт нэмэх хүртэл шалгалт нь нийтийн хуудсуудын үнэгүй урьдчилсан шалгалт: хуудас ачаалагдах, утасны харагдац, хүртээмжийн дүрэм, харагдах хамгаалалтын header.')}</p></aside>`;
  const g = activeGrant(c.db, p.id);
  const rd = readiness(c.db, c.cfg, p, g?.grant ?? null);
  const si = g ? signedInFor(c.db, c.cfg, p, g.grant) : null;
  const row = (label: string, value: string, tone: string) => `<li class="wz2-pr wz2-${tone}"><span>${label}</span><b>${value}</b></li>`;
  const by = (s: string) => rd.reqs.filter((r) => r.state === s).length;
  const bar = rd.total ? `<div class="wz2-bar" role="img" aria-label="${h(c.l(`${rd.ready} ready, ${by('needs_access')} need access, ${by('no_check')} without a check, ${by('needs_person')} for a person`, `${rd.ready} бэлэн, ${by('needs_access')} хандалт хэрэгтэй, ${by('no_check')} шалгалтгүй, ${by('needs_person')} хүн шийднэ`))}">${[...rd.reqs].sort((a, b) => TONE_ORDER.indexOf(toneOf(a.state)) - TONE_ORDER.indexOf(toneOf(b.state))).map((r) => `<i class="wz2-b-${toneOf(r.state)}"></i>`).join('')}</div>` : '';
  const left = rd.reqs.filter((r) => r.state !== 'ready' && r.state !== 'website_check');
  const changes = !g ? c.l('Nothing yet', 'Одоогоор юу ч үгүй') : g.grant.writes?.length || g.grant.controls?.length ? c.l('Only test-data changes you approved', 'Зөвхөн таны баталсан тест өгөгдлийн өөрчлөлт') : c.l('No. Read-only: nothing is submitted, bought or deleted', 'Үгүй. Зөвхөн унших: юу ч илгээхгүй, худалдаж авахгүй, устгахгүй');
  // run 4 P0: the same preview the run step and the start use (never a separate approximation)
  const pv = g ? inspectionPreview(c.db, c.cfg, p, g.grant) : null;
  const FREE_SHORT: Record<string, [string, string]> = { synthetic: ['No: synthetic demo', 'Үгүй: туршилтын демо'], none_ready: ['No: no requirement check can run yet', 'Үгүй: шаардлагын шалгалт хараахан ажиллахгүй'], not_paid_plan: ['No: free website preview (requirement checks need a paid inspection)', 'Үгүй: үнэгүй урьдчилсан шалгалт (шаардлагын шалгалт төлбөртэй)'], website_preview: ['No: website preview', 'Үгүй: урьдчилсан шалгалт'], recovery: ['No: free recovery run', 'Үгүй: үнэгүй сэргээх ажил'], included_retest: ['No: included retest', 'Үгүй: багцын дахин шалгалт'] };
  const credit = !pv ? [c.l('Not yet: confirm permission first', 'Хараахан үгүй: эхлээд зөвшөөрлөө баталгаажуулна'), 'muted']
    : pv.decision.refusal ? [c.l(`Cannot start: ${pv.decision.refusal.message}`, `Эхлүүлэх боломжгүй: ${pv.decision.refusal.message}`), 'bad']
    : pv.credits ? [c.l(`Yes: 1 ${pv.monthly ? 'monthly inspection' : 'credit'} (${pv.left} left, ${pv.after} after)`, `Тийм: 1 ${pv.monthly ? 'сарын шалгалт' : 'кредит'} (${pv.left} үлдсэн, дараа нь ${pv.after})`), 'warn']
    : [c.l(...(FREE_SHORT[pv.freeWhy ?? 'website_preview'] ?? FREE_SHORT.website_preview!)), 'ok'];
  return `<aside class="wz2-plan" aria-label="${c.l('Your inspection plan', 'Таны шалгалтын төлөвлөгөө')}">${head}<ul class="wz2-prs">
${row(c.l('Permission', 'Зөвшөөрөл'), g ? c.l(`Confirmed until ${when(g.grant.expiresAt)}`, `${when(g.grant.expiresAt)} хүртэл баталгаажсан`) : c.l('Not confirmed yet', 'Хараахан баталгаажаагүй'), g ? 'ok' : 'warn')}
${row(c.l('Requirements', 'Шаардлага'), rd.total ? c.l(`${rd.ready} of ${rd.total} ready to check`, `${rd.total}-аас ${rd.ready} шалгахад бэлэн`) : si?.access.length ? c.l('None from your contract: general and sign-in checks only', 'Гэрээнээс алга: зөвхөн ерөнхий болон нэвтрэлтийн шалгалт') : c.l('None yet: website preview only', 'Алга: зөвхөн урьдчилсан шалгалт'), rd.total ? (rd.ready === rd.total ? 'ok' : 'warn') : 'muted')}
${bar ? `<li class="wz2-barrow">${bar}</li>` : ''}
${row(c.l('Signed-in roles', 'Нэвтрэх эрх'), si?.access.length ? si.access.map((a) => h(a.role)).join(', ') : c.l('None: public pages only', 'Алга: зөвхөн нийтийн хуудас'), si?.access.length ? 'ok' : 'muted')}
${row('API', si?.api ? c.l(`${si.api.checks.length} read-only request(s)`, `${si.api.checks.length} унших хүсэлт`) : c.l('Not included', 'Ороогүй'), si?.api ? 'ok' : 'muted')}
${row(c.l('Source code', 'Эх код'), si?.source ? c.l(`${si.source.repos.length} repository(ies)`, `${si.source.repos.length} сан`) : c.l('Not included', 'Ороогүй'), si?.source ? 'ok' : 'muted')}
${row(c.l('Changes anything?', 'Юм өөрчлөх үү?'), changes, g?.grant.writes?.length ? 'warn' : 'ok')}
${row(c.l('Uses a credit?', 'Кредит зарцуулах уу?'), credit[0]!, credit[1]!)}
${row('AI', rd.ai.available ? c.l('Can propose checks; you approve each', 'Шалгалт санал болгож болно; та бүрийг батална') : c.l('Off: checks come from guided templates', 'Унтраалттай: шалгалтыг загвараас үүсгэнэ'), 'muted')}
</ul>${left.length ? `<div class="wz2-left"><b>${c.l(`Not checked as things stand (${left.length})`, `Одоогийн байдлаар шалгагдахгүй (${left.length})`)}</b><ul>${left.slice(0, 4).map((r) => `<li>${h(r.statement)}<small>${h(c.l(...LEFT_WHY[r.state]!))}</small></li>`).join('')}</ul>${left.length > 4 ? `<a href="/p/${p.id}/coverage">${c.l(`and ${left.length - 4} more`, `бусад ${left.length - 4}`)} →</a>` : ''}</div>` : ''}
${rd.total ? `<a class="wz2-trace" href="/p/${p.id}/coverage">${c.l('Requirement → check, one by one', 'Шаардлага → шалгалт, нэг бүрчлэн')} →</a>` : ''}</aside>`;
}
// one bar segment per requirement (no inline sizes: the CSP forbids style attributes)
const TONE_ORDER = ['ok', 'warn', 'bad', 'muted'];
const toneOf = (s: string) => (s === 'ready' || s === 'website_check' ? 'ok' : s === 'needs_access' ? 'warn' : s === 'no_check' ? 'bad' : 'muted');
const LEFT_WHY: Record<string, [string, string]> = {
  needs_access: ['needs test access from your developer', 'хөгжүүлэгчийн тест хандалт хэрэгтэй'], no_check: ['no check prepared yet', 'шалгалт хараахан бэлтгээгүй'],
  needs_person: ['a person must judge it', 'хүн шийдэх ёстой'],
};

const METHOD_WORD: Record<string, [string, string]> = { browser: ['In the browser', 'Хөтчөөр'], access: ['Sign-in and role', 'Нэвтрэлт, эрх'], api: ['API request', 'API хүсэлт'], source: ['Source code', 'Эх код'], website: ['Website check', 'Вэбсайтын шалгалт'], manual: ['A person', 'Хүн'] };
const TRACE_STATE: Record<string, [string, string, string]> = {
  ready: ['Will be checked', 'Шалгагдана', 'ok'], website_check: ['Will be checked', 'Шалгагдана', 'ok'], needs_access: ['Needs access', 'Хандалт хэрэгтэй', 'warn'],
  no_check: ['No check yet', 'Шалгалт алга', 'bad'], needs_person: ['A person decides', 'Хүн шийднэ', 'muted'],
};
/** Requirement → how it is checked → whether it will be checked now, and what is missing (B2 traceability). */
export function traceTable(c: Ctx, p: P): string {
  const g = activeGrant(c.db, p.id); const rd = readiness(c.db, c.cfg, p, g?.grant ?? null);
  if (!rd.total) return `<section class="wz2-trace-t"><h2>${c.l('Requirement by requirement', 'Шаардлага нэг бүрээр')}</h2><p class="muted">${c.l('No approved requirements yet. The inspection checks public pages only, and the report says so: it is never an acceptance check of your contract.', 'Батлагдсан шаардлага алга. Шалгалт зөвхөн нийтийн хуудсыг шалгах бөгөөд тайланд үүнийг тодорхой бичнэ: энэ нь гэрээний хүлээн авах шалгалт биш.')} <a href="/p/${p.id}/requirements">${c.l('Add requirements', 'Шаардлага нэмэх')}</a></p></section>`;
  const missing = (r: (typeof rd.reqs)[number]) => r.state === 'needs_access' ? (r.roles.length ? c.l(`Test account: ${r.roles.join(', ')}`, `Тест бүртгэл: ${r.roles.join(', ')}`) : r.method === 'api' ? c.l('API description', 'API тодорхойлолт') : r.method === 'source' ? c.l('Repository access', 'Кодын сангийн хандалт') : c.l('Access or an approved test-data change', 'Хандалт эсвэл батлагдсан тест өгөгдлийн өөрчлөлт'))
    : r.state === 'no_check' ? c.l('A prepared check', 'Бэлтгэсэн шалгалт') : r.state === 'needs_person' ? c.l('Outside automated checks', 'Автомат шалгалтаас гадуур') : '—';
  return `<section class="wz2-trace-t"><h2>${c.l('Requirement by requirement', 'Шаардлага нэг бүрээр')} <small>${rd.ready}/${rd.total}</small></h2>
<div class="tbl-wrap"><table class="tbl wz2-tbl"><thead><tr><th>${c.l('Requirement', 'Шаардлага')}</th><th>${c.l('How', 'Хэрхэн')}</th><th>${c.l('Now', 'Одоо')}</th><th>${c.l('Missing', 'Дутуу')}</th></tr></thead><tbody>
${rd.reqs.map((r) => { const st = TRACE_STATE[r.state]!; return `<tr><td>${h(r.statement)}<small>${h(r.source)}</small></td><td>${h(c.l(...(METHOD_WORD[r.method] ?? [r.method, r.method])))}</td><td><span class="pill pill-${st[2]}">${h(c.l(st[0], st[1]))}</span></td><td>${h(missing(r))}</td></tr>`; }).join('')}
</tbody></table></div><p class="muted small">${c.l('Requirements that will not be checked are listed in the report as not checked, with this reason. They never count as passed.', 'Шалгагдахгүй шаардлагыг тайланд энэ шалтгаантайгаар «шалгаагүй» гэж бичнэ. Тэд хэзээ ч тэнцсэнд тооцогдохгүй.')}</p></section>`;
}

/** The wizard frame (B2): the step title, a five-part progress bar, why this step exists, the step itself with Back and a
 *  single primary action, and the live plan beside it (below it on phones). */
export function wizardFrame(c: Ctx, p: P | null, step: number, inner: string, nav: { back?: string; next?: string; nextLabel?: string; nextForm?: string } = {}): string {
  const done = doneSteps(c, p);
  const steps = STEP.map(([en, mn, sen, smn], i) => {
    const n = i + 1, href = hrefOf(p?.id ?? null, n), state = n === step ? 'now' : done[i] ? 'done' : 'todo';
    const label = `<span class="wz2-dot">${state === 'done' ? icon('check') : n}</span><span class="wz2-l"><strong>${h(c.l(en, mn))}</strong><small>${h(c.l(sen, smn))}</small></span>`;
    return `<li class="wz2-s wz2-${state}">${href && n !== step ? `<a href="${href}">${label}</a>` : `<span${n === step ? ' aria-current="step"' : ''}>${label}</span>`}</li>`;
  }).join('');
  const [need, why, next] = STEP_WHY[step - 1]!;
  const foot = `<div class="wz-foot">${nav.back ? `<a class="btn ghost" href="${nav.back}">← ${c.l('Back', 'Буцах')}</a>` : '<span></span>'}<span class="muted small">${p ? c.l('Saved automatically', 'Автоматаар хадгалагдана') : ''}</span>${nav.nextForm ?? (nav.next ? `<a class="btn btn-dark" href="${nav.next}">${h(nav.nextLabel ?? c.l('Continue', 'Үргэлжлүүлэх'))} →</a>` : '<span></span>')}</div>`;
  return `<div class="wz2" data-step="${step}"><header class="wz2-head"><div><p class="rb-eyebrow"><span>${c.l('New inspection', 'Шинэ шалгалт')}</span>${p ? `<span class="wz2-site">${h(p.name)} · ${h(p.origin.replace(/^https?:\/\//, ''))}</span>` : ''}</p>
<p class="wz2-count">${c.l(`Step ${step} of 5`, `${step}/5-р алхам`)}</p></div><a class="btn ghost small" href="${p ? `/p/${p.id}` : '/'}">${p ? c.l('Back to project', 'Төсөл рүү буцах') : c.l('Cancel', 'Болих')}</a>
<ol class="wz2-steps" aria-label="${c.l('Inspection steps', 'Шалгалтын алхмууд')}">${steps}</ol></header>
<div class="wz2-body"><section class="wz2-main wz-card"><dl class="wz2-why"><div><dt>${c.l('What we need', 'Юу хэрэгтэй')}</dt><dd>${h(c.l(...need!))}</dd></div><div><dt>${c.l('Why', 'Яагаад')}</dt><dd>${h(c.l(...why!))}</dd></div><div><dt>${c.l('Next', 'Дараа нь')}</dt><dd>${h(c.l(...next!))}</dd></div></dl>${inner}${foot}</section>
${planPreview(c, p)}</div></div>`;
}

const choiceCards = (c: Ctx, name: string, items: [string, string, string][], checked: string, notes: Record<string, [string, string]> = {}) => `<div class="cards-choice">${items.map(([v, en, mn]) => `<label class="cc"><input type="radio" name="${name}" value="${h(v)}"${v === checked ? ' checked' : ''}><span>${h(c.l(en, mn))}${notes[v] ? `<small class="cc-note">${h(c.l(...notes[v]!))}</small>` : ''}</span></label>`).join('')}</div>`;
// what each purpose means for the buyer (shown under the choice)
const PURPOSE_NOTE: Record<string, [string, string]> = {
  accept: ['A developer delivered your software and you decide whether to accept it and pay.', 'Хөгжүүлэгч програмаа хүлээлгэн өгсөн, та хүлээн авч төлөх эсэхээ шийднэ.'],
  fix: ['Something was fixed and you want proof it works now, without new breakage.', 'Ямар нэг зүйл засагдсан, одоо ажиллаж байгаа, шинэ эвдрэлгүй гэдгийн нотолгоо хэрэгтэй.'],
  monitor: ['Repeat the same checks on a schedule and hear about changes.', 'Ижил шалгалтыг хуваарийн дагуу давтаж, өөрчлөлтийн талаар мэдээ авна.'],
};

function step1(c: Ctx): string {
  const purposes: [string, string, string][] = Object.entries(PURPOSE_TEXT).map(([k, v]) => [k, v.en, v.mn]);
  return wizardFrame(c, null, 1, `<h2>${c.l('What would you like us to check?', 'Юуг шалгах вэ?')}</h2><p class="muted">${c.l("We'll only inspect software you are authorized to test.", 'Бид зөвхөн таны шалгах эрхтэй програмыг шалгана.')}</p>
${post('/new', c.token, `${field(c.l('Project name', 'Төслийн нэр'), 'name', { placeholder: c.l('e.g. Clinic booking website', 'ж.нь: Эмнэлгийн цаг захиалгын сайт'), max: 80 })}${field(c.l('Website or test environment', 'Вэбсайт эсвэл тест орчин'), 'url', { required: true, placeholder: 'https://your-software.com', max: 300, hint: c.l('A test (staging) address lets us check more safely than the live site.', 'Тест (staging) хаяг өгвөл амьд сайтаас илүү аюулгүй шалгана.') })}
<fieldset class="fs"><legend>${c.l('Why are you checking it?', 'Яагаад шалгаж байна вэ?')}</legend>${choiceCards(c, 'purpose', purposes, 'accept', PURPOSE_NOTE)}</fieldset>
<p class="muted small">${c.l('Web applications and websites only. Native mobile and desktop apps are not supported yet.', 'Зөвхөн веб апп, вэбсайт. Утас, компьютерын тусдаа апп одоогоор дэмжигдэхгүй.')}</p>`, 'wz-form', 'wz1')}`, { nextForm: `<button class="btn btn-dark" type="submit" form="wz1">${c.l('Continue', 'Үргэлжлүүлэх')} →</button>` });
}

/** Step 3: one card per kind of access, its state and what it unlocks; the details live on the existing pages. */
function step3(c: Ctx, p: P): string {
  const g = activeGrant(c.db, p.id);
  const ids = activeIdentities(c.db, p.id).length;
  const api = !!c.db.prepare('SELECT 1 FROM api_plans WHERE project_id = ?').get(p.id);
  const src = c.db.prepare('SELECT repos_json FROM source_links WHERE project_id = ?').get(p.id) as { repos_json: string } | undefined;
  const repos = src ? (JSON.parse(src.repos_json || '[]') as unknown[]).length : 0;
  const plan = currentPlan(c.db, p.org_id, Date.now(), p.id).product;
  const card = (ic: string, title: string, text: string, state: [string, string], href: string, action: string, unlocks: string) => `<div class="acc"><span class="sq">${icon(ic)}</span><div class="grow"><strong>${title}</strong><small>${text}</small><small class="muted">${unlocks}</small></div><span class="pill pill-${state[1]}">${state[0]}</span><a class="btn ghost" href="${href}">${action}</a></div>`;
  const env = g ? (g.grant.environment === 'staging' ? c.l('Test environment', 'Тест орчин') : g.grant.environment === 'production' ? c.l('Live system, read-only', 'Амьд систем, зөвхөн унших') : g.grant.environment === 'local_fixture' ? c.l('Synthetic test app', 'Туршилтын зохиомол апп') : c.l('Public website', 'Нийтийн вэбсайт')) : c.l('Not confirmed', 'Баталгаажаагүй');
  return wizardFrame(c, p, 3, `<h2>${c.l('Give us the right test access.', 'Шаардлагатай тест хандалтаа өгнө үү.')}</h2><p class="muted">${c.l('Your developer can supply these details. Never share your personal password.', 'Эдгээрийг хөгжүүлэгч тань өгч болно. Хувийн нууц үгээ хэзээ ч бүү хуваалц.')}</p>
<div class="accs">
${card('globe', c.l('Test environment', 'Тест орчин'), env, g ? [c.l('Connected', 'Холбогдсон'), 'ok'] : [c.l('Needed', 'Хэрэгтэй'), 'warn'], `/p/${p.id}/permission`, g ? c.l('Review', 'Хянах') : c.l('Confirm', 'Баталгаажуулах'), c.l('Every check needs your confirmation that you may test this address.', 'Бүх шалгалтад энэ хаягийг шалгах эрхтэй гэдгээ баталгаажуулах шаардлагатай.'))}
${card('users', c.l('Dedicated test accounts', 'Тусгай тест бүртгэл'), ids ? c.l(`${ids} account(s) supplied`, `${ids} бүртгэл өгсөн`) : c.l('Customer, staff and other approved roles.', 'Үйлчлүүлэгч, ажилтан болон бусад батлагдсан эрх.'), ids ? [c.l('Connected', 'Холбогдсон'), 'ok'] : plan.features.signedIn ? [c.l('Optional', 'Заавал биш'), 'muted'] : [c.l('Paid inspections', 'Төлбөртэй шалгалтад'), 'muted'], `/p/${p.id}/access`, ids ? c.l('Manage', 'Удирдах') : c.l('Add', 'Нэмэх'), c.l('Unlocks signed-in features and role permissions. Without it only public pages are checked.', 'Нэвтэрсэн хэсэг болон эрхийн шалгалтыг нээнэ. Үгүй бол зөвхөн нийтийн хуудас шалгагдана.'))}
${card('file', c.l('API specification', 'API тодорхойлолт'), api ? c.l('Approved checks ready', 'Батлагдсан шалгалт бэлэн') : c.l('OpenAPI, Swagger or Postman JSON. Your developer can upload it.', 'OpenAPI, Swagger эсвэл Postman JSON. Хөгжүүлэгч тань оруулж болно.'), api ? [c.l('Connected', 'Холбогдсон'), 'ok'] : [c.l('Optional', 'Заавал биш'), 'muted'], `/p/${p.id}/api`, api ? c.l('Review', 'Хянах') : c.l('Add', 'Нэмэх'), c.l('Compares the API with what was documented, read-only.', 'API-г баримтжуулсантай нь зөвхөн уншиж тулгана.'))}
${card('github', c.l('GitHub repository', 'GitHub кодын сан'), repos ? c.l(`${repos} repository(ies) pinned`, `${repos} сан бэхэлсэн`) : c.l('Read-only access to selected repositories.', 'Сонгосон сангуудад зөвхөн унших хандалт.'), repos ? [c.l('Connected', 'Холбогдсон'), 'ok'] : [c.l('Optional', 'Заавал биш'), 'muted'], `/p/${p.id}/source`, repos ? c.l('Manage', 'Удирдах') : c.l('Connect', 'Холбох'), c.l('Static review of the code at an exact commit. Nothing is run or built.', 'Кодыг тодорхой commit дээр статикаар шалгана. Юу ч ажиллуулахгүй.'))}
</div>
<a class="btn ghost wide" href="/p/${p.id}/access#invite">${icon('key')}${c.l('Invite your developer', 'Хөгжүүлэгчээ урих')} →</a>
<p class="muted small">${c.l('You can continue with fewer access. The plan will show exactly what stays unchecked.', 'Хандалт дутуу ч үргэлжлүүлж болно. Юу шалгагдахгүй үлдэхийг төлөвлөгөө яг харуулна.')}</p>`, { back: `/p/${p.id}/requirements`, next: `/p/${p.id}/review` });
}

/** Step 5: what will run, what it costs and the one start button (the start itself is the existing guarded route). */
function step5(c: Ctx, p: P): string {
  const g = activeGrant(c.db, p.id);
  if (!g) return wizardFrame(c, p, 5, `<h2>${c.l('Confirm permission first.', 'Эхлээд зөвшөөрлөө баталгаажуулна уу.')}</h2><p class="muted">${c.l('An inspection needs your confirmation that you may test this address.', 'Шалгалтад энэ хаягийг шалгах эрхтэй гэдгээ баталгаажуулах шаардлагатай.')}</p>`, { back: `/p/${p.id}/review`, next: `/p/${p.id}/permission`, nextLabel: c.l('Confirm permission', 'Зөвшөөрөл баталгаажуулах') });
  // run 4 P0: the cost, the start button and what runs all come from the one preview the start itself checks
  const pv = inspectionPreview(c.db, c.cfg, p, g.grant); const rd = pv.readiness!;
  const allowed = targetAllowed(c.db, c.cfg, p.origin), can = c.user!.verified && atLeast(p.role as Parameters<typeof atLeast>[0], 'reviewer') && allowed && !executionPaused(c.db) && !pv.decision.refusal;
  const aiOk = !agentBlocked(c.db, c.cfg.ai, p.org_id, p.id);
  const blocked = !c.user!.verified ? c.l('Confirm your email address to start inspections.', 'Шалгалт эхлүүлэхийн тулд имэйл хаягаа баталгаажуулна уу.') : !allowed ? c.l('This website is waiting for approval during early access. You will get an email when it is approved.', 'Эрт хандалтын үед энэ вэбсайт баталгаажуулалт хүлээж байна. Батлагдмагц танд имэйл ирнэ.') : executionPaused(c.db) ? c.l('Inspections are paused on our side right now. Try again later.', 'Манай талд шалгалтыг түр зогсоосон байна. Дараа дахин оролдоно уу.') : '';
  const writes = pv.mutations > 0;
  // nothing of the contract will be verified: say it before any start action, with the three ways forward
  const none = rd.total > 0 && rd.ready === 0;
  const noneBlock = none ? `<section class="wz2-none" role="alert"><h3>${c.l(`None of your ${rd.total} contract requirements will be verified by this run.`, `Энэ ажил таны гэрээний ${rd.total} шаардлагын алийг нь ч баталгаажуулахгүй.`)}</h3>
<p>${c.l('No requirement has a check that can run yet. Starting now runs only general website checks of public pages: it is not an inspection of your contract, and the report will say so.', 'Аль ч шаардлагад ажиллах шалгалт хараахан алга. Одоо эхлүүлбэл зөвхөн нийтийн хуудсуудын ерөнхий вэбсайтын шалгалт ажиллана: энэ нь таны гэрээний шалгалт биш бөгөөд тайланд үүнийг тодорхой бичнэ.')}</p>
<ol class="wz2-ways"><li><a class="btn btn-dark" href="/p/${p.id}/checks">${c.l('Set up requirement checks', 'Шаардлагын шалгалт тохируулах')}</a><small>${c.l('Prepare and approve a check for each requirement.', 'Шаардлага бүрт шалгалт бэлтгэж батална.')}</small></li>
<li><a class="btn ghost" href="/p/${p.id}/access#invite">${c.l('Ask your developer for help', 'Хөгжүүлэгчээсээ тусламж хүсэх')}</a><small>${c.l('Test accounts and checks usually come from them.', 'Тест бүртгэл, шалгалтыг ихэвчлэн тэд өгдөг.')}</small></li>
<li><span class="wz2-ways-free">${c.l('Or run the free website preview below', 'Эсвэл доорх үнэгүй урьдчилсан шалгалтыг ажиллуулах')}</span><small>${c.l('Public pages only; no credit is used.', 'Зөвхөн нийтийн хуудас; кредит зарцуулахгүй.')}</small></li></ol></section>` : '';
  const runs = pv.noCharge ? (rd.total ? c.l(`Website checks of public pages only. Your ${rd.total} requirement(s) are not checked and are reported as not checked.`, `Зөвхөн нийтийн хуудсуудын вэбсайтын шалгалт. Таны ${rd.total} шаардлагыг шалгахгүй бөгөөд «шалгаагүй» гэж тайлагнана.`) : c.l('Website checks of public pages only (no requirements yet).', 'Зөвхөн нийтийн хуудсуудын вэбсайтын шалгалт (шаардлага алга).'))
    : rd.total ? c.l(`${rd.ready} of ${rd.total} requirement(s) are checked${pv.roles.length ? `, signed in as ${pv.roles.join(', ')}` : ''}; the rest are reported as not checked.`, `${rd.total}-аас ${rd.ready} шаардлагыг шалгана${pv.roles.length ? `, ${pv.roles.join(', ')} эрхээр нэвтэрч` : ''}; үлдсэнийг «шалгаагүй» гэж тайлагнана.`)
    : c.l(`General website and signed-in checks${pv.roles.length ? ` (${pv.roles.join(', ')})` : ''}. No requirements of your contract are checked.`, `Ерөнхий вэбсайтын болон нэвтрэлтийн шалгалт${pv.roles.length ? ` (${pv.roles.join(', ')})` : ''}. Гэрээний шаардлага шалгахгүй.`);
  const confirm = `<ol class="wz2-final" id="confirmation"><li><b>${c.l('What runs', 'Юу ажиллах вэ')}</b><span>${h(runs)}</span></li>
<li><b>${c.l('What changes', 'Юу өөрчлөгдөх вэ')}</b><span>${writes ? c.l('Only the test-data changes you approved, on the test copy.', 'Зөвхөн таны баталсан тест өгөгдлийн өөрчлөлт, тест хувилбар дээр.') : c.l('Nothing. The inspection only reads: no forms submitted, nothing bought, deleted or sent.', 'Юу ч үгүй. Шалгалт зөвхөн уншина: форм илгээхгүй, юу ч худалдаж авахгүй, устгахгүй, илгээхгүй.')}</span></li>
<li ${costData(pv)}><b>${c.l('Cost', 'Төлбөр')}</b><span>${h(costText(c, pv))}</span></li>
<li><b>${c.l('Then', 'Дараа нь')}</b><span>${c.l(`It waits for a free worker, runs for up to ${g.grant.maxMinutes} minutes and writes the report. You can close this page; we email you when the report is ready.`, `Сул worker-ийг хүлээж, ${g.grant.maxMinutes} хүртэл минут ажиллаад тайлан бичнэ. Энэ хуудсыг хааж болно; тайлан бэлэн болмогц имэйлээр мэдэгдэнэ.`)}</span></li></ol>`;
  const title = none ? c.l('Only a website preview can run now.', 'Одоогоор зөвхөн урьдчилсан шалгалт ажиллах боломжтой.') : pv.noCharge ? c.l('Ready for a free website preview.', 'Үнэгүй урьдчилсан шалгалтад бэлэн.') : c.l('Ready to run?', 'Эхлүүлэхэд бэлэн үү?');
  const startLabel = pv.credits ? c.l(`Run inspection · uses 1 ${pv.monthly ? 'monthly inspection' : 'credit'}`, `Шалгалт эхлүүлэх · 1 ${pv.monthly ? 'сарын шалгалт' : 'кредит'} ашиглана`) : pv.noCharge ? c.l('Run the free website preview', 'Үнэгүй урьдчилсан шалгалт эхлүүлэх') : c.l('Run inspection · free', 'Шалгалт эхлүүлэх · үнэгүй');
  const ack = !pv.noCharge && rd.partial && rd.ready > 0 && !rd.belowMinimum ? `<label class="check"><input type="checkbox" name="ack" value="1" required> ${c.l(`I understand only ${rd.ready} of ${rd.total} requirements will be checked`, `${rd.total}-аас зөвхөн ${rd.ready} шаардлага шалгагдахыг ойлгосон`)}</label>` : '';
  return wizardFrame(c, p, 5, `<h2>${title}</h2><p class="muted">${h(p.name)} · ${h(p.origin.replace(/^https?:\/\//, ''))}</p>${noneBlock}${confirm}
<p class="muted small">${c.l(`Limits: ${g.grant.maxPages} pages, ${g.grant.maxMinutes} minutes. Permission valid until ${when(g.grant.expiresAt)}.`, `Хязгаар: ${g.grant.maxPages} хуудас, ${g.grant.maxMinutes} минут. Зөвшөөрөл ${when(g.grant.expiresAt)} хүртэл.`)}</p>
${readinessCard(c, rd, p.id)}${blocked ? `<p class="notice">${blocked}</p>` : ''}${can && aiOk ? `<section class="card"><h3>${c.l('AI-assisted inspection (optional)', 'AI-тай шалгалт (сонголтоор)')}</h3><p class="muted small">${c.l('The AI first explores the software within the permission you gave, then writes and runs checks for your approved requirements only, and investigates checks that could not run. It never adds permissions, roles or requirements. Every AI-proposed check is reviewed by a person before the report is final, so the report starts as a draft. It uses AI from your plan allowance.', 'AI эхлээд таны өгсөн зөвшөөрлийн хүрээнд програмыг судалж, зөвхөн таны баталсан шаардлагад шалгалт бичиж ажиллуулна, ажиллаж чадаагүй шалгалтыг дахин судална. Зөвшөөрөл, эрх, шаардлага хэзээ ч нэмэхгүй. AI санал болгосон шалгалт бүрийг хүн хянасны дараа тайлан эцэслэгдэх тул тайлан эхлээд ноорог байна. Багцын AI хязгаараас ашиглана.')}</p>${post(`/p/${p.id}/start`, c.token, `<input type="hidden" name="mode" value="agent">${button(c.l('Run AI-assisted inspection', 'AI-тай шалгалт эхлүүлэх'), 'btn ghost')}`)}</section>` : ''}`, { back: `/p/${p.id}/review`, nextForm: can ? post(`/p/${p.id}/start`, c.token, `<input type="hidden" name="terms" value="${pv.terms}">${ack}${button(startLabel, 'btn btn-dark')}`) : '<span></span>' });
}

/** Step 2 additions on the requirements page: plain-language description and the AI clarification questions. */
export function requirementsExtras(c: Ctx, p: P): string {
  const qs = c.db.prepare(`SELECT id, requirement_text, question, why, choices_json, answer, answer_kind FROM clarifications WHERE project_id = ? AND superseded_at IS NULL ORDER BY created_at`).all(p.id) as { id: string; requirement_text: string; question: string; why: string; choices_json: string; answer: string | null; answer_kind: string | null }[];
  const can = atLeast(p.role as Parameters<typeof atLeast>[0], 'reviewer');
  const aiOn = !!c.cfg.ai && aiFeature(c.db, 'extract');
  const consent = !!(c.db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(p.org_id) as { ai_consent_at: string | null } | undefined)?.ai_consent_at;
  const describe = can ? `<section class="panel"><h2>${c.l('Describe what should work', 'Юу ажиллах ёстойг тайлбарла')}</h2><p class="muted small">${c.l('In your own words, one point per line. It is read like a document: you approve each point before it is checked.', 'Өөрийн үгээр, мөр бүрт нэг санаа. Баримт шиг уншигдана: шалгахаас өмнө санаа бүрийг та батална.')}</p>${post(`/p/${p.id}/requirements/describe`, c.token, `<label class="field"><span class="sr">${c.l('What should work', 'Юу ажиллах ёстой')}</span><textarea name="text" rows="5" required maxlength="20000" placeholder="${c.l('Customers can book a free time and see a confirmation.\nA booked time cannot be booked again.\nCancelling releases the time.', 'Үйлчлүүлэгч сул цаг захиалж, баталгаажуулалт харна.\nЗахиалсан цагийг дахин захиалах боломжгүй.\nЦуцалбал цаг сулрана.')}"></textarea></label>${button(c.l('Add these points', 'Эдгээрийг нэмэх'), 'btn ghost')}`)}</section>` : '';
  const reqs = projectRequirements(c.db, c.cfg, p.id).filter((q) => q.method === 'browser' && q.source.kind !== 'buyer_answer');
  const ask = !reqs.length ? '' : !aiOn ? `<p class="muted small">${c.l('AI questions are not switched on yet. Your approved points are checked as written; unclear ones stay unverified.', 'AI асуулт одоогоор асаагүй. Батлагдсан санааг бичигдсэнээр нь шалгана; тодорхойгүй нь баталгаажаагүй үлдэнэ.')}</p>`
    : !consent ? `<p class="muted small">${c.l('Allow AI in Settings to get clarifying questions about unclear points.', 'Тодорхойгүй санааны талаар асуулт авахын тулд Тохиргоонд AI-г зөвшөөрнө үү.')} <a href="/account">${c.l('Settings', 'Тохиргоо')}</a></p>`
    : can ? post(`/p/${p.id}/clarify`, c.token, button(qs.length ? c.l('Ask again', 'Дахин асуух') : c.l('Check my points for unclear outcomes', 'Тодорхойгүй үр дүнг шалгуулах'), 'btn ghost')) : '';
  // every change of an answer is a new version; earlier answers stay listed (who, when) and only the latest one is used
  const history = (q: { id: string; requirement_text: string; question: string }) => {
    const old = c.db.prepare(`SELECT answer, answered_at FROM clarifications WHERE project_id = ? AND requirement_text = ? AND question = ? AND superseded_at IS NOT NULL AND answer IS NOT NULL ORDER BY answered_at`).all(p.id, q.requirement_text, q.question) as { answer: string; answered_at: string }[];
    return old.length ? `<p class="muted small">${c.l(`Version ${old.length + 1}. Earlier answers:`, `${old.length + 1}-р хувилбар. Өмнөх хариултууд:`)} ${old.map((o) => `${h(o.answer)} (${when(o.answered_at)})`).join('; ')}</p>` : '';
  };
  const qHtml = qs.map((q) => {
    const choices = (JSON.parse(q.choices_json) as string[]);
    const answered = q.answer !== null;
    return `<div class="clar"><div class="row">${icon('scan')}<strong>${c.l('Question', 'Асуулт')}</strong>${answered ? `<span class="pill pill-${q.answer_kind === 'unsure' ? 'warn' : 'ok'}">${q.answer_kind === 'unsure' ? c.l('Ask the developer', 'Хөгжүүлэгчээс асуух') : c.l('Answered', 'Хариулсан')}</span>` : ''}</div><p class="muted small">${h(q.requirement_text)}</p><p><strong>${h(q.question)}</strong></p>
${answered ? `<p>${c.l('Your answer:', 'Таны хариулт:')} <strong>${h(q.answer!)}</strong></p>${history(q)}${can ? post(`/p/${p.id}/clarify/${q.id}/change`, c.token, button(c.l('Change answer', 'Хариултаа өөрчлөх'), 'btn ghost small'), 'inline') : ''}` : can ? post(`/p/${p.id}/clarify/${q.id}`, c.token, `<div class="cards-choice">${choices.map((ch, i) => `<label class="cc"><input type="radio" name="answer" value="${i}"${i === 0 ? ' required' : ''}><span>${h(ch)}</span></label>`).join('')}<label class="cc"><input type="radio" name="answer" value="own"><span>${c.l('My own answer:', 'Өөрийн хариулт:')} <input name="own" maxlength="300" aria-label="${c.l('Your own answer', 'Өөрийн хариулт')}"></span></label><label class="cc"><input type="radio" name="answer" value="unsure"><span>${c.l("I'm not sure — ask my developer", 'Мэдэхгүй байна — хөгжүүлэгчээсээ асууна')}</span></label></div>${button(c.l('Save answer', 'Хариулт хадгалах'), 'btn ghost small')}`) + history(q) : ''}
${q.why ? `<p class="muted small">${h(q.why)}</p>` : ''}</div>`;
  }).join('');
  return `${describe}${reqs.length || qs.length ? `<section class="panel"><h2>${c.l('Clarify what success looks like', 'Амжилт ямар харагдахыг тодруулах')}</h2><p class="muted small">${c.l('Only questions whose answer changes a check are asked. Answers become approved acceptance criteria; "not sure" leaves only that check unverified.', 'Зөвхөн хариулт нь шалгалтыг өөрчилдөг асуултыг асууна. Хариулт батлагдсан шалгуур болно; "мэдэхгүй" нь зөвхөн тэр шалгалтыг баталгаажаагүй үлдээнэ.')}</p>${qHtml}${ask}</section>` : ''}`;
}

export const WIZARD_ROUTES: Route[] = [
  { method: 'GET', path: /^\/new$/, need: 'user', handler: (c) => html(page(c.l('New inspection', 'Шинэ шалгалт'), step1(c), c.nav('new'), c.msg)) },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/setup\/access$/, need: 'user', handler: (c) => { const p = projectOf(c, c.params[0]!); return html(page(c.l('Test access', 'Тест хандалт'), step3(c, p), c.nav('new'), c.msg)); } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/run$/, need: 'user', handler: (c) => { const p = projectOf(c, c.params[0]!); return html(page(c.l('Run inspection', 'Шалгалт эхлүүлэх'), step5(c, p), c.nav('new'), c.msg)); } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/requirements\/describe$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const text = first(c.form, 'text').trim(); if (text.length < 10) throw new HttpError(400, c.l('Describe at least one thing that should work.', 'Ажиллах ёстой ядаж нэг зүйлийг бичнэ үү.'));
    // read like an uploaded plain-text document: parsed in isolation, then approved point by point by the buyer
    const id = await submitDocument(c.db, c.cfg, p, c.user!.id, { filename: 'described-requirements.txt', contentType: 'text/plain', data: Buffer.from(text, 'utf8') }, false);
    audit(c, p.org_id, 'requirements.described', id); return redirect(`/p/${p.id}/d/${id}`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/clarify$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const ai = c.cfg.ai; if (!ai || !aiFeature(c.db, 'extract')) throw new HttpError(409, c.l('AI questions are not available yet.', 'AI асуулт одоогоор боломжгүй.'));
    if (!(c.db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(p.org_id) as { ai_consent_at: string | null } | undefined)?.ai_consent_at) throw new HttpError(409, c.l('Allow AI in Settings first.', 'Эхлээд Тохиргоонд AI-г зөвшөөрнө үү.'));
    const reqs = projectRequirements(c.db, c.cfg, p.id).filter((q) => q.method === 'browser' && q.source.kind !== 'buyer_answer');
    const r = await proposeQuestions({ gateway: ai.gateway, orgId: p.org_id, jobId: null, model: ai.routes.clarify_requirements ?? ai.routes.extract_requirements }, reqs.map((q) => ({ id: q.id, statement: q.statement })));
    if (r.error && !r.questions.length) throw new HttpError(502, c.l(`The AI could not prepare questions: ${r.error}`, `AI асуулт бэлдэж чадсангүй: ${r.error}`));
    // unanswered older questions are replaced; answered ones stay (their answers are approved criteria)
    c.db.prepare('UPDATE clarifications SET superseded_at = ? WHERE project_id = ? AND answer IS NULL AND superseded_at IS NULL').run(now(), p.id);
    for (const q of r.questions) {
      const req = reqs.find((x) => x.id === q.requirementId)!;
      c.db.prepare('INSERT INTO clarifications (id, org_id, project_id, requirement_id, requirement_text, question, why, choices_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId(), p.org_id, p.id, q.requirementId, req.statement.slice(0, 500), q.question, q.why, JSON.stringify(q.choices), 'ai', now());
    }
    audit(c, p.org_id, 'requirements.clarify', `${r.questions.length} question(s)`);
    return redirect(`/p/${p.id}/requirements`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/clarify\/([\w-]{16})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const q = c.db.prepare('SELECT id, choices_json, answer FROM clarifications WHERE id = ? AND project_id = ? AND superseded_at IS NULL').get(c.params[1]!, p.id) as { id: string; choices_json: string; answer: string | null } | undefined;
    if (!q) throw new HttpError(404, 'There is no such question.');
    if (q.answer !== null) throw new HttpError(409, c.l('This question is already answered.', 'Энэ асуултад аль хэдийн хариулсан.'));
    const a = first(c.form, 'answer'); const choices = JSON.parse(q.choices_json) as string[];
    const own = first(c.form, 'own').trim().replace(/\s+/g, ' ').slice(0, 300);
    const kind = a === 'unsure' ? 'unsure' : a === 'own' ? 'text' : 'choice', answer = a === 'unsure' ? c.l('Not sure — ask the developer', 'Мэдэхгүй — хөгжүүлэгчээс асууна') : a === 'own' ? (own || undefined) : choices[Number(a)];
    if (answer === undefined) throw new HttpError(400, a === 'own' ? c.l('Write your answer.', 'Хариултаа бичнэ үү.') : c.l('Choose an answer.', 'Хариулт сонгоно уу.'));
    c.db.prepare('UPDATE clarifications SET answer = ?, answer_kind = ?, answered_by = ?, answered_at = ? WHERE id = ?').run(answer, kind, c.user!.id, now(), q.id);
    audit(c, p.org_id, 'requirements.clarified', q.id); return redirect(`/p/${p.id}/requirements`);
  } },
  // changing an answer opens a new version of the question; the old answer is kept (superseded) for the record
  { method: 'POST', path: /^\/p\/([\w-]{16})\/clarify\/([\w-]{16})\/change$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const q = c.db.prepare('SELECT * FROM clarifications WHERE id = ? AND project_id = ? AND superseded_at IS NULL AND answer IS NOT NULL').get(c.params[1]!, p.id) as Record<string, string> | undefined;
    if (!q) throw new HttpError(404, 'There is no such answer.');
    tx(c.db, () => {
      c.db.prepare('UPDATE clarifications SET superseded_at = ? WHERE id = ?').run(now(), q.id!);
      c.db.prepare('INSERT INTO clarifications (id, org_id, project_id, requirement_id, requirement_text, question, why, choices_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId(), q.org_id!, p.id, q.requirement_id!, q.requirement_text!, q.question!, q.why!, q.choices_json!, q.source!, now());
    });
    audit(c, p.org_id, 'requirements.clarification_reopened', q.id!); return redirect(`/p/${p.id}/requirements`);
  } },
];
export type { Db };
export { approvedRequirements };

/** What a permission or a hand-over means, beside the form (B2): what is allowed, what never happens, for how long, how
 *  to take it back. Every consent page states its consequences in the same place. */
export function consentAside(c: Ctx, f: { title?: [string, string]; allowed: [string, string][]; never: [string, string][]; until: [string, string]; revoke: [string, string] }): string {
  const li = (xs: [string, string][]) => xs.map((x) => `<li>${h(c.l(...x))}</li>`).join('');
  return `<aside class="b2-facts" aria-label="${c.l('What this means', 'Энэ юу гэсэн үг вэ')}"><p class="b2-facts-h">${h(c.l(...(f.title ?? ['What this means', 'Энэ юу гэсэн үг вэ'])))}</p>
<div class="b2-f b2-f-ok"><b>${c.l('Allowed', 'Зөвшөөрөгдөнө')}</b><ul>${li(f.allowed)}</ul></div><div class="b2-f b2-f-no"><b>${c.l('Never', 'Хэзээ ч үгүй')}</b><ul>${li(f.never)}</ul></div>
<div class="b2-f"><b>${c.l('For how long', 'Хэр удаан')}</b><p>${h(c.l(...f.until))}</p></div><div class="b2-f"><b>${c.l('Taking it back', 'Буцаан авах')}</b><p>${h(c.l(...f.revoke))}</p></div></aside>`;
}
/** The consent layout: the page on the left, its consequences on the right (stacked on phones). */
export const withConsent = (main: string, aside: string) => `<div class="b2-split"><div class="b2-split-main">${main}</div>${aside}</div>`;
