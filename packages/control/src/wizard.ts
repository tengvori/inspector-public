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

/** The wizard frame: steps on the left, the current step in one card with Back and a single primary action. */
export function wizardFrame(c: Ctx, p: P | null, step: number, inner: string, nav: { back?: string; next?: string; nextLabel?: string; nextForm?: string } = {}): string {
  const done = doneSteps(c, p);
  const rail = STEP.map(([en, mn, sen, smn], i) => {
    const n = i + 1, href = hrefOf(p?.id ?? null, n), state = n === step ? 'now' : done[i] ? 'done' : 'todo';
    const label = `<span class="wz-n">${state === 'done' ? icon('check') : n}</span><span><strong>${h(c.l(en, mn))}</strong><small>${h(c.l(sen, smn))}</small></span>`;
    return `<li class="wz-${state}">${href && n !== step ? `<a href="${href}">${label}</a>` : `<span class="wz-cur"${n === step ? ' aria-current="step"' : ''}>${label}</span>`}</li>`;
  }).join('');
  const foot = `<div class="wz-foot">${nav.back ? `<a class="btn ghost" href="${nav.back}">← ${c.l('Back', 'Буцах')}</a>` : '<span></span>'}<span class="muted small">${p ? c.l('Saved automatically', 'Автоматаар хадгалагдана') : ''}</span>${nav.nextForm ?? (nav.next ? `<a class="btn btn-dark" href="${nav.next}">${h(nav.nextLabel ?? c.l('Continue', 'Үргэлжлүүлэх'))} →</a>` : '<span></span>')}</div>`;
  return `<div class="ph"><div><h1>${c.l('New inspection', 'Шинэ шалгалт')}</h1><p>${p ? `${h(p.name)} · ${h(p.origin.replace(/^https?:\/\//, ''))}` : c.l('Prepare a plan that checks what matters to your business.', 'Бизнест чухал зүйлийг шалгах төлөвлөгөө бэлдэнэ.')}</p></div>${p ? `<div class="ph-actions"><a class="btn ghost" href="/p/${p.id}">${c.l('Back to project', 'Төсөл рүү буцах')}</a></div>` : '<div class="ph-actions"><a class="btn ghost" href="/">' + c.l('Cancel', 'Болих') + '</a></div>'}</div>
<div class="wz"><ol class="wz-rail" aria-label="${c.l('Inspection steps', 'Шалгалтын алхмууд')}">${rail}</ol><section class="wz-card"><p class="wz-step">${c.l(`Step ${step} of 5`, `${step}/5-р алхам`)}</p>${inner}${foot}</section></div>`;
}

const choiceCards = (c: Ctx, name: string, items: [string, string, string][], checked: string) => `<div class="cards-choice">${items.map(([v, en, mn]) => `<label class="cc"><input type="radio" name="${name}" value="${h(v)}"${v === checked ? ' checked' : ''}><span>${h(c.l(en, mn))}</span></label>`).join('')}</div>`;

function step1(c: Ctx): string {
  const purposes: [string, string, string][] = Object.entries(PURPOSE_TEXT).map(([k, v]) => [k, v.en, v.mn]);
  return wizardFrame(c, null, 1, `<h2>${c.l('What would you like us to check?', 'Юуг шалгах вэ?')}</h2><p class="muted">${c.l("We'll only inspect software you are authorized to test.", 'Бид зөвхөн таны шалгах эрхтэй програмыг шалгана.')}</p>
${post('/new', c.token, `${field(c.l('Project name', 'Төслийн нэр'), 'name', { placeholder: c.l('e.g. Clinic booking website', 'ж.нь: Эмнэлгийн цаг захиалгын сайт'), max: 80 })}${field(c.l('Website or test environment', 'Вэбсайт эсвэл тест орчин'), 'url', { required: true, placeholder: 'https://your-software.com', max: 300, hint: c.l('A test (staging) address lets us check more safely than the live site.', 'Тест (staging) хаяг өгвөл амьд сайтаас илүү аюулгүй шалгана.') })}
<fieldset class="fs"><legend>${c.l('Why are you checking it?', 'Яагаад шалгаж байна вэ?')}</legend>${choiceCards(c, 'purpose', purposes, 'accept')}</fieldset>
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
  const si = signedInFor(c.db, c.cfg, p, g.grant);
  const reqs = projectRequirements(c.db, c.cfg, p.id);
  const plan: InspectionPlan = { ...websiteCheckPlan(p.id, 1), ...(si.access.length ? { access: si.access } : {}), ...(si.api ? { api: si.api } : {}), ...(si.source ? { source: si.source } : {}) };
  const paid = paidFeatures(plan);
  const cp = currentPlan(c.db, p.org_id, Date.now(), p.id);
  const allowed = targetAllowed(c.db, c.cfg, p.origin), can = c.user!.verified && atLeast(p.role as Parameters<typeof atLeast>[0], 'reviewer') && allowed && !executionPaused(c.db);
  const aiOk = !agentBlocked(c.db, c.cfg.ai, p.org_id, p.id);
  const rd = readiness(c.db, c.cfg, p, g.grant);
  const row = (label: string, state: [string, string]) => `<div class="rowi"><div class="grow">${label}</div><span class="pill pill-${state[1]}">${state[0]}</span></div>`;
  const summary = `<div class="sumbox"><strong>${c.l('Inspection summary', 'Шалгалтын хураангуй')}</strong><div class="rows">
${row(c.l('Your requirements', 'Таны шаардлага'), reqs.length ? [c.l(`${reqs.length} approved`, `${reqs.length} батлагдсан`), 'accent'] : [c.l('None: website preview only', 'Алга: зөвхөн урьдчилсан шалгалт'), 'muted'])}
${row(c.l('Signed-in features', 'Нэвтэрсэн хэсэг'), si.access.length ? [c.l(`${si.access.length} test role(s)`, `${si.access.length} тест эрх`), 'ok'] : [c.l('Not included', 'Ороогүй'), 'muted'])}
${row('API', si.api ? [c.l(`${si.api.checks.length} read-only check(s)`, `${si.api.checks.length} унших шалгалт`), 'ok'] : [c.l('Not included', 'Ороогүй'), 'muted'])}
${row(c.l('Source code', 'Эх код'), si.source ? [c.l(`${si.source.repos.length} repository(ies)`, `${si.source.repos.length} сан`), 'ok'] : [c.l('Not included', 'Ороогүй'), 'muted'])}
${row(c.l('Public website', 'Нийтийн вэбсайт'), [c.l(`Up to ${g.grant.maxPages} pages`, `${g.grant.maxPages} хүртэл хуудас`), 'ok'])}</div></div>`;
  const cost = paid ? (cp.entitlement ? c.l(`Uses one credit of your ${c.lang === 'mn' ? cp.product.name.mn : cp.product.name.en}. Retests of this project are included as your plan allows.`, `${cp.product.name.mn}-ийн нэг кредит ашиглана. Энэ төслийн дахин шалгалт багцын хязгаар хүртэл үнэгүй.`) : c.l('Signed-in, API and source checks are part of a paid inspection; without one they are held back and only the free website preview runs.', 'Нэвтэрсэн хэсэг, API, эх кодын шалгалт төлбөртэй; төлбөргүй бол эдгээрийг хойшлуулж, зөвхөн үнэгүй урьдчилсан шалгалт ажиллана.'))
    : c.l('Free: a website preview of public pages. No charge.', 'Үнэгүй: нийтийн хуудсуудын урьдчилсан шалгалт. Төлбөргүй.');
  const blocked = !c.user!.verified ? c.l('Confirm your email address to start inspections.', 'Шалгалт эхлүүлэхийн тулд имэйл хаягаа баталгаажуулна уу.') : !allowed ? c.l('This website is waiting for approval during early access. You will get an email when it is approved.', 'Эрт хандалтын үед энэ вэбсайт баталгаажуулалт хүлээж байна. Батлагдмагц танд имэйл ирнэ.') : executionPaused(c.db) ? c.l('Inspections are paused on our side right now. Try again later.', 'Манай талд шалгалтыг түр зогсоосон байна. Дараа дахин оролдоно уу.') : '';
  return wizardFrame(c, p, 5, `<h2>${c.l('Ready to run?', 'Эхлүүлэхэд бэлэн үү?')}</h2><p class="muted">${h(p.name)} · ${h(p.origin.replace(/^https?:\/\//, ''))}</p>${summary}
<p class="muted small">${cost}</p><p class="muted small">${c.l(`Limits: ${g.grant.maxPages} pages, ${g.grant.maxMinutes} minutes. Permission valid until ${when(g.grant.expiresAt)}.`, `Хязгаар: ${g.grant.maxPages} хуудас, ${g.grant.maxMinutes} минут. Зөвшөөрөл ${when(g.grant.expiresAt)} хүртэл.`)}</p>
${readinessCard(c, rd, p.id)}${blocked ? `<p class="notice">${blocked}</p>` : ''}${can && aiOk ? `<section class="card"><h3>${c.l('AI-assisted inspection (optional)', 'AI-тай шалгалт (сонголтоор)')}</h3><p class="muted small">${c.l('The AI first explores the software within the permission you gave, then writes and runs checks for your approved requirements only, and investigates checks that could not run. It never adds permissions, roles or requirements. Every AI-proposed check is reviewed by a person before the report is final, so the report starts as a draft. It uses AI from your plan allowance.', 'AI эхлээд таны өгсөн зөвшөөрлийн хүрээнд програмыг судалж, зөвхөн таны баталсан шаардлагад шалгалт бичиж ажиллуулна, ажиллаж чадаагүй шалгалтыг дахин судална. Зөвшөөрөл, эрх, шаардлага хэзээ ч нэмэхгүй. AI санал болгосон шалгалт бүрийг хүн хянасны дараа тайлан эцэслэгдэх тул тайлан эхлээд ноорог байна. Багцын AI хязгаараас ашиглана.')}</p>${post(`/p/${p.id}/start`, c.token, `<input type="hidden" name="mode" value="agent">${button(c.l('Run AI-assisted inspection', 'AI-тай шалгалт эхлүүлэх'), 'btn ghost')}`)}</section>` : ''}`, { back: `/p/${p.id}/review`, nextForm: can ? post(`/p/${p.id}/start`, c.token, `${rd.partial && rd.ready > 0 && !rd.freePreview && !rd.belowMinimum ? `<label class="check"><input type="checkbox" name="ack" value="1" required> ${c.l(`I understand only ${rd.ready} of ${rd.total} requirements will be checked`, `${rd.total}-аас зөвхөн ${rd.ready} шаардлага шалгагдахыг ойлгосон`)}</label>` : ''}${button(c.l('Run inspection', 'Шалгалт эхлүүлэх'), 'btn btn-dark')}`) : '<span></span>' });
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
