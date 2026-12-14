import { createHash } from 'node:crypto';
import { dsd } from './islands.mjs';
// Home page and sample report (overnight redesign, direction B "product theatre" + A's connected evidence).
// Every figure, finding and retest result is read from the two synthetic reports produced by the real engine against the
// fictional Example Dental app: version 1 (planted defects) and version 2 (fixes, scripts/example-report.mjs
// EXAMPLE_VERSION=2). Nothing is invented; the sample is labelled as fictional wherever it appears.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, HELLO, esc, icon, page } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (d, f) => JSON.parse(fs.readFileSync(path.join(HERE, 'src', 'examples', d, f), 'utf8'));
export const V1 = read('synthetic', 'report.json'), V1_EV = read('synthetic', 'evidence.json');
export const V2 = read('synthetic-v2', 'report.json'), V2_EV = read('synthetic-v2', 'evidence.json');
const ev1 = (id) => V1_EV.find((e) => e.id === id)?.file; const ev2 = (id) => V2_EV.find((e) => e.id === id)?.file;
const req = (r, id) => r.requirements.find((q) => q.id === id);
// design B islands (built from apps/reboot by vite.island.config.ts); the query busts caches when the bundle changes
const ISLAND_V = (() => { try { return createHash('sha256').update(fs.readFileSync(path.join(HERE, 'src', 'island', 'island.js'))).digest('hex').slice(0, 10); } catch { return '0'; } })();
const ST = { PASS: ['ok', '✓', 'Verified', 'Баталгаажсан'], FAIL: ['bad', '✕', 'Failed', 'Шаардлага хангаагүй'], NOT_TESTED: ['warn', '◐', 'Not checked', 'Шалгаагүй'], MANUAL_REQUIRED: ['off', '◌', 'Needs a person', 'Хүн шалгана'], BLOCKED_ACCESS: ['warn', '◐', 'Access missing', 'Хандалт дутуу'] };
const state = (lang, s) => { const x = ST[s] ?? ST.NOT_TESTED; return `<span class="state ${x[0]}"><span aria-hidden="true">${x[1]}</span> ${lang === 'mn' ? x[3] : x[2]}</span>`; };
const stmt = (lang, q) => (lang === 'mn' && q.statementMn ? q.statementMn : q.statement);
/** assets the pages use from both versions (copied by build.mjs) */
export const SAMPLE_ASSETS = [['synthetic', 'E10-Patient-denied-admin.png', 'v1-admin.png'], ['synthetic-v2', 'E9-Patient-denied-admin.png', 'v2-admin.png'], ['synthetic', 'E15-Patient-pricing.png', 'v1-pricing-phone.png'], ['synthetic', 'E7--team.png', 'v1-team.png']];

const T = {
  en: {
    title: 'Tengvori — Know what you paid for', desc: 'Compare the software you received with what your developer promised. See the evidence for each check.',
    eyebrow: 'Software acceptance for buyers', h1: 'Know what you paid for.',
    lede: 'Compare the software you received with what your developer promised. See the evidence for each check.',
    cta: 'Start a free website check', cta2: 'Explore the sample report',
    fine: 'You confirm you may test the site, and we approve it before its first check. Contract, signed-in and API checks are early-access pilots.',
    sample: 'Sample project', sampleName: 'Example Dental booking app', sampleNote: 'fictional · synthetic test application',
    reqH: 'Requirement · critical', clause: ['Patients ', 'cannot open pages meant for', ' clinic staff.'],
    checkedAs: 'Checked as', checkedAsV: 'Patient test account → /admin', expected: 'Expected', expectedV: 'Access is refused', v1: 'Version 1', v2: 'Version 2',
    t1: 'Version 1 · found', t2: 'Version 2 · retest', promised: 'Promised', promisedV: 'Refused for a Patient', observed: 'Observed',
    obs1: 'Opened · HTTP 200', note1: 'Observed: the staff dashboard opened for a Patient (HTTP 200), with “Delete all bookings”. Reproduced on a second attempt.', alt1: 'A Patient test account sees the staff Bookings dashboard with a Delete all bookings button',
    obs2: 'Refused · verified', note2: 'Retest on version 2: “Access denied — this page is for clinic staff.” The requirement is verified.', alt2: 'A Patient test account sees Access denied',
    proof: (c, v) => [`<b>${c.total}</b> requirements in the sample`, `<b>${c.verified}</b> verified`, `<b>${c.failed}</b> failed`, `<b>${c.notVerified}</b> not checked — shown, never counted as passed`, `retest after the fix: <b>${v.failed}</b> still failing`],
    walkH: 'From a promise to a decision.', walkP: 'Five steps, each with something you can see. Nothing runs before you approve it.',
    steps: [['Promise', 'Your requirement, in your words or from the contract.'], ['Access', 'Your developer adds test accounts through a private link.'], ['Plan', 'You approve what will be opened — and what will never be pressed.'], ['Evidence', 'Each check keeps what was observed and its screenshot.'], ['Retest', 'After the fix, the same plan runs again.']],
    p1h: 'Requirements from your statement of work', p1p: 'Tengvori finds checkable requirements and you approve each one. Anything vague is asked about, not assumed.',
    p2h: 'Your developer adds test access', p2p: 'One private link, no account needed. Passwords are encrypted and never shown again — not to you, not to us.',
    p3h: 'You approve the plan', p3p: 'Read-only on a live system. Buttons that order, pay or delete are never pressed without a separate approval.',
    p4h: 'Every result has evidence', p4p: 'The sample inspection, requirement by requirement.',
    p5h: 'Retest the same plan', p5p: 'Version 2 of the sample app, checked with the same plan.',
    planRows: [['Public pages and links', 'ok', 'Included'], ['Sign in as Patient and Clinic staff', 'ok', 'Included'], ['Read-only API requests', 'ok', 'Included'], ['“Delete all bookings”', 'bad', 'Never pressed'], ['Payments, emails to patients', 'bad', 'Never sent']],
    accessRows: [['Patient', 'may open /account · must not open /admin'], ['Clinic staff', 'may open /admin'], ['API description', 'OpenAPI 3 · read-only key']],
    sowH: 'Statement of work · sample', retestH: ['Requirement', 'Version 1', 'Version 2'],
    devH: 'What your developer receives.', devP: 'Each failure arrives with what was expected, what was observed, the steps to reproduce it and the screen that proves it.',
    dv: [['The staff dashboard opens for a Patient', 'Expected: access refused · Observed: HTTP 200'], ['The pricing page is wider than a phone', 'Expected: fits 390px · Observed: 920px wide']],
    dvA: [['Steps to reproduce', 'Sign in as the Patient test account, then open /admin.'], ['Expected and observed', 'Refused for Patient — the page opened (HTTP 200), twice.'], ['Suggested fix', 'Check the role on the server before rendering staff pages.']],
    dvCta: 'Open the full sample report',
    scopeH: 'What can be checked today.', scopeP: 'The more access your developer provides, the more can be verified. Missing access is shown plainly.',
    scope: [['Free · available now', 'Website check', 'A link is enough: pages that fail to load, broken files, browser errors, phone and tablet layout, automated accessibility rules.', 'You confirm you may test it; we approve the site before the first check.', 'Everything behind a sign-in, your contract, your API.'],
      ['Early-access pilot', 'Signed-in and API checks', 'Dedicated test accounts per role, the pages each role may and may not open, read-only API checks against its description.', 'Your developer, through a private link. You approve the plan.', 'Data-changing actions unless separately approved in a test environment.'],
      ['Early-access pilot', 'Contract requirements', 'Requirements from your contract or statement of work, approved by you and checked where a check exists.', 'You upload the document and approve each requirement.', 'Requirements no check can decide — listed as not checked, never as passed.']],
    scopeDt: ['What is checked', 'Who grants access', 'What stays unverified'],
    priceLine: 'The website check is free. Paid inspections and monitoring are proposals, not on sale yet.', priceLink: 'See proposed prices',
    objH: 'Questions buyers ask first.', objP: 'Straight answers. More on the pages linked below.',
    obj: [['Can Tengvori find every bug?', 'No. It verifies supported checks within the scope you approve, and lists what it could not check.'], ['Do I need to code?', 'No. Your developer may provide test access or an API description; we give them a page that explains what is needed.'], ['Does Tengvori need my password?', 'No. Use dedicated test accounts, never personal credentials.'], ['Is a report a security certificate?', 'No. It is evidence of the checks performed within the stated scope.'], ['Can I check software I do not own?', 'Only with the owner’s written permission. During early access we also approve each website before its first check.']],
    next: 'Start with a free website check on a site you own.', ask: 'Ask about a pilot',
  },
  mn: {
    title: 'Tengvori — Төлсөн зүйлээ баталгаажуул', desc: 'Захиалсан программ тань амласан шаардлагаа биелүүлсэн эсэхийг шалгаж, үр дүнг нотолгоотой нь үзээрэй.',
    eyebrow: 'Худалдан авагчид зориулсан хүлээн авалт', h1: 'Төлсөн зүйлээ баталгаажуул.',
    lede: 'Захиалсан программ тань амласан шаардлагаа биелүүлсэн эсэхийг шалгаж, үр дүнг нотолгоотой нь үзээрэй.',
    cta: 'Вэбсайтаа үнэгүй шалгах', cta2: 'Жишээ тайланг үзэх',
    fine: 'Та сайтыг шалгах эрхтэйгээ баталгаажуулж, бид эхний шалгалтаас өмнө сайтыг батална. Гэрээ, нэвтэрсэн хэсэг, API-ийн шалгалт эрт хандалтын pilot-д нээлттэй.',
    sample: 'Жишээ төсөл', sampleName: 'Example Dental цаг захиалгын апп', sampleNote: 'зохиомол · туршилтын апп',
    reqH: 'Шаардлага · ноцтой', clause: ['Өвчтөн эмнэлгийн ажилтнуудад ', 'зориулсан хуудсыг нээж чадахгүй', '.'],
    checkedAs: 'Шалгасан нь', checkedAsV: 'Өвчтөний тест бүртгэл → /admin', expected: 'Хүлээгдэж буй', expectedV: 'Хандалтыг хаана', v1: 'Хувилбар 1', v2: 'Хувилбар 2',
    t1: 'Хувилбар 1 · илэрсэн', t2: 'Хувилбар 2 · дахин шалгалт', promised: 'Амласан', promisedV: 'Өвчтөнд хаалттай', observed: 'Ажигласан',
    obs1: 'Нээгдсэн · HTTP 200', note1: 'Ажигласан: ажилтны самбар өвчтөнд нээгдэж (HTTP 200), «Delete all bookings» товч харагдсан. Хоёр дахь оролдлогоор давтагдсан.', alt1: 'Өвчтөний тест бүртгэлд ажилтны Bookings dashboard болон Delete all bookings товч харагдаж байна',
    obs2: 'Хаасан · баталгаажсан', note2: 'Хувилбар 2-ын дахин шалгалт: «Access denied — энэ хуудас эмнэлгийн ажилтанд зориулагдсан.» Шаардлага баталгаажсан.', alt2: 'Өвчтөний тест бүртгэлд Access denied харагдаж байна',
    proof: (c, v) => [`Жишээнд <b>${c.total}</b> шаардлага`, `<b>${c.verified}</b> баталгаажсан`, `<b>${c.failed}</b> хангаагүй`, `<b>${c.notVerified}</b> шалгаагүй — харуулна, хэзээ ч «амжилттай» гэж тоолохгүй`, `засварын дараах дахин шалгалт: <b>${v.failed}</b> хэвээр хангаагүй`],
    walkH: 'Амлалтаас шийдвэр хүртэл.', walkP: 'Таван алхам, алхам бүрт харж болох зүйлтэй. Таны зөвшөөрөлгүйгээр юу ч ажиллахгүй.',
    steps: [['Амлалт', 'Таны шаардлага — өөрийн үгээр эсвэл гэрээнээс.'], ['Хандалт', 'Хөгжүүлэгч тань нууц холбоосоор тест бүртгэл нэмнэ.'], ['Төлөвлөгөө', 'Юуг нээх, юуг хэзээ ч дарахгүйг та батална.'], ['Нотолгоо', 'Шалгалт бүр ажигласан зүйл, screenshot-оо хадгална.'], ['Дахин шалгалт', 'Засварын дараа ижил төлөвлөгөө дахин ажиллана.']],
    p1h: 'Ажлын даалгавраас гарсан шаардлагууд', p1p: 'Tengvori шалгаж болох шаардлагуудыг олж, та тус бүрийг батална. Тодорхой бус зүйлийг таамаглахгүй, асууна.',
    p2h: 'Хөгжүүлэгч тест хандалт нэмнэ', p2p: 'Нэг нууц холбоос, бүртгэл шаардахгүй. Нууц үг шифрлэгдэж, дахин хэзээ ч харагдахгүй — танд ч, бидэнд ч.',
    p3h: 'Та төлөвлөгөөг батална', p3p: 'Ажиллаж буй систем дээр зөвхөн уншина. Захиалах, төлөх, устгах товчийг тусдаа зөвшөөрөлгүйгээр хэзээ ч дарахгүй.',
    p4h: 'Үр дүн бүр нотолгоотой', p4p: 'Жишээ шалгалт, шаардлага тус бүрээр.',
    p5h: 'Ижил төлөвлөгөөгөөр дахин шалга', p5p: 'Жишээ аппын хувилбар 2-ыг ижил төлөвлөгөөгөөр шалгасан.',
    planRows: [['Нийтийн хуудас, холбоос', 'ok', 'Багтсан'], ['Өвчтөн болон ажилтнаар нэвтрэх', 'ok', 'Багтсан'], ['Зөвхөн унших API хүсэлт', 'ok', 'Багтсан'], ['«Delete all bookings»', 'bad', 'Хэзээ ч дарахгүй'], ['Төлбөр, өвчтөнд имэйл', 'bad', 'Хэзээ ч илгээхгүй']],
    accessRows: [['Өвчтөн', '/account нээж болно · /admin нээж болохгүй'], ['Эмнэлгийн ажилтан', '/admin нээж болно'], ['API тодорхойлолт', 'OpenAPI 3 · зөвхөн унших түлхүүр']],
    sowH: 'Ажлын даалгавар · жишээ', retestH: ['Шаардлага', 'Хувилбар 1', 'Хувилбар 2'],
    devH: 'Хөгжүүлэгч тань юу авах вэ.', devP: 'Алдаа бүр хүлээгдэж буй болон ажигласан байдал, давтах алхам, түүнийг нотлох дэлгэцтэйгээ очно.',
    dv: [['Ажилтны самбар өвчтөнд нээгддэг', 'Хүлээгдэж буй: хаалттай · Ажигласан: HTTP 200'], ['Үнийн хуудас утасны дэлгэцээс өргөн', 'Хүлээгдэж буй: 390px-д багтана · Ажигласан: 920px']],
    dvA: [['Давтах алхам', 'Өвчтөний тест бүртгэлээр нэвтэрч, /admin-ийг нээнэ.'], ['Хүлээгдэж буй ба ажигласан', 'Өвчтөнд хаалттай байх ёстой — хуудас нээгдсэн (HTTP 200), хоёр удаа.'], ['Засах санал', 'Ажилтны хуудсыг харуулахаас өмнө серверт эрхийг шалгах.']],
    dvCta: 'Жишээ тайланг бүтнээр нээх',
    scopeH: 'Өнөөдөр юуг шалгаж болох вэ.', scopeP: 'Хөгжүүлэгч их хандалт өгөх тусам их зүйлийг баталгаажуулна. Дутуу хандалтыг тодорхой харуулна.',
    scope: [['Үнэгүй · одоо боломжтой', 'Вэбсайтын шалгалт', 'Холбоос л хангалттай: нээгдэхгүй хуудас, эвдэрсэн файл, хөтчийн алдаа, утас ба таблетын харагдац, хүртээмжийн автомат дүрэм.', 'Та шалгах эрхтэйгээ баталгаажуулж, бид эхний шалгалтаас өмнө сайтыг батална.', 'Нэвтэрсэн хэсэг, гэрээ, API.'],
      ['Эрт хандалтын pilot', 'Нэвтэрсэн хэсэг ба API', 'Эрх тус бүрийн тест бүртгэл, эрх бүрийн нээх болон нээх ёсгүй хуудас, тодорхойлолтын дагуу зөвхөн унших API шалгалт.', 'Хөгжүүлэгч нууц холбоосоор. Төлөвлөгөөг та батална.', 'Тест орчинд тусад нь зөвшөөрөөгүй өгөгдөл өөрчлөх үйлдэл.'],
      ['Эрт хандалтын pilot', 'Гэрээний шаардлага', 'Гэрээ эсвэл ажлын даалгаврын шаардлагууд, таны баталснаар, шалгалт байгаа бол шалгагдана.', 'Та баримтаа оруулж, шаардлага бүрийг батална.', 'Шалгалт шийдэж чадахгүй шаардлага — «шалгаагүй» гэж жагсаана, хэзээ ч «амжилттай» биш.']],
    scopeDt: ['Юуг шалгах', 'Хандалтыг хэн өгөх', 'Юу баталгаажаагүй үлдэх'],
    priceLine: 'Вэбсайтын шалгалт үнэгүй. Төлбөртэй шалгалт ба хяналт нь санал бөгөөд хараахан зарагдаагүй.', priceLink: 'Санал болгож буй үнэ',
    objH: 'Худалдан авагчдын эхлээд асуудаг асуулт.', objP: 'Шулуун хариулт. Дэлгэрэнгүйг доорх хуудсуудаас.',
    obj: [['Tengvori бүх алдааг олох уу?', 'Үгүй. Таны баталсан хүрээнд дэмжигдсэн шалгалтуудыг баталгаажуулж, шалгаж чадаагүйгээ жагсаана.'], ['Код мэдэх хэрэгтэй юу?', 'Үгүй. Хөгжүүлэгч тест хандалт эсвэл API тодорхойлолт өгч магадгүй; юу хэрэгтэйг тайлбарласан хуудсыг бид түүнд өгнө.'], ['Миний нууц үг хэрэгтэй юу?', 'Үгүй. Хувийн биш, тусгай тест бүртгэл ашиглана.'], ['Тайлан аюулгүй байдлын гэрчилгээ мөн үү?', 'Үгүй. Заасан хүрээнд хийсэн шалгалтуудын нотолгоо.'], ['Өөрийнхөө биш программыг шалгаж болох уу?', 'Зөвхөн эзэмшигчийн бичгээр өгсөн зөвшөөрөлтэй. Эрт хандалтын үед сайт бүрийг эхний шалгалтаас өмнө бид батална.']],
    next: 'Өөрийн сайтаа үнэгүй шалгуулж эхэл.', ask: 'Pilot-ын талаар асуух',
  },
};

/** The evidence stage: one real requirement, version 1 found and version 2 retest, switchable (static fallback: v1). */
function stage(lang, t) {
  const r1 = req(V1, 'RA-Patient-denied'), r2 = req(V2, 'RA-Patient-denied');
  const b = (v, label, on) => `<button type="button" aria-pressed="${on}" data-src="/assets/sample/${v === 1 ? 'v1' : 'v2'}-admin.png" data-alt="${esc(v === 1 ? t.alt1 : t.alt2)}" data-note="${esc(v === 1 ? t.note1 : t.note2)}" data-obs="${esc(v === 1 ? t.obs1 : t.obs2)}" data-ok="${v === 2}">${esc(label)}</button>`;
  return `<div class="ws" data-evidence aria-label="${esc(`${t.sample}: ${t.sampleName} (${t.sampleNote})`)}">
<div class="ws-bar"><span class="tag v">${esc(t.sample)}</span><b>${esc(t.sampleName)}</b><span>${esc(t.sampleNote)}</span></div>
<div class="ws-body"><div class="ws-req"><h2>${esc(t.reqH)}</h2>
<p class="clause bracket">“${esc(t.clause[0])}<mark>${esc(t.clause[1])}</mark>${esc(t.clause[2])}”</p>
<dl class="kv"><dt>${esc(t.checkedAs)}</dt><dd>${esc(t.checkedAsV)}</dd><dt>${esc(t.expected)}</dt><dd>${esc(t.expectedV)}</dd><dt>${esc(t.v1)}</dt><dd>${state(lang, r1.status)}</dd><dt>${esc(t.v2)}</dt><dd>${state(lang, r2.status)}</dd></dl></div>
<div class="ws-ev"><div class="seg" role="group" aria-label="${lang === 'mn' ? 'Нотолгоо' : 'Evidence'}">${b(1, t.t1, true)}${b(2, t.t2, false)}</div>
<figure class="shot"><img data-ev-img src="/assets/sample/v1-admin.png" alt="${esc(t.alt1)}" width="1366" height="900"><span class="pin" data-ev-pin style="left:1.2%;top:31%;width:45%;height:46%"></span>
<figcaption data-ev-note aria-live="polite">${esc(t.note1)}</figcaption></figure>
<div class="pair"><div><span>${esc(t.promised)}</span>${esc(t.promisedV)}</div><div><span>${esc(t.observed)}</span><b data-ev-obs>${esc(t.obs1)}</b></div></div></div></div></div>`;
}

/** The five-step walkthrough: each step shows real sample content next to it; without JS every panel is readable. */
function walk(lang, t) {
  const sow = V1.requirements.filter((q) => /^R-sow/.test(q.id));
  const evRows = ['RA-Patient-denied', 'RA-Patient-signin', 'API-a5fed1', 'WC-MOBILE', 'R-sow001', 'R-sow003'].map((id) => req(V1, id)).filter(Boolean);
  const retest = ['RA-Patient-denied', 'API-a5fed1', 'WC-AVAILABILITY', 'R-sow002'].map((id) => [req(V1, id), req(V2, id)]).filter(([a, b]) => a && b);
  const panels = [
    `<h3>${esc(t.p1h)}</h3><p>${esc(t.p1p)}</p><div class="doc-card"><h4>${esc(t.sowH)}</h4><ul>${sow.map((q) => `<li><mark>${esc(stmt(lang, q))}</mark></li>`).join('')}</ul></div>`,
    `<h3>${esc(t.p2h)}</h3><p>${esc(t.p2p)}</p><div class="mini-rows">${t.accessRows.map(([a, b]) => `<div><b>${esc(a)}</b><span class="muted">${esc(b)}</span></div>`).join('')}</div>`,
    `<h3>${esc(t.p3h)}</h3><p>${esc(t.p3p)}</p><div class="mini-rows">${t.planRows.map(([a, s, b]) => `<div><span>${esc(a)}</span><span class="state ${s}">${s === 'ok' ? '✓' : '⨯'} ${esc(b)}</span></div>`).join('')}</div>`,
    `<h3>${esc(t.p4h)}</h3><p>${esc(t.p4p)}</p><div class="mini-rows">${evRows.map((q) => `<div><span>${esc(stmt(lang, q))}</span>${state(lang, q.status)}</div>`).join('')}</div>`,
    `<h3>${esc(t.p5h)}</h3><p>${esc(t.p5p)}</p><div class="tblwrap"><table class="tbl"><thead><tr>${t.retestH.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${retest.map(([a, b]) => `<tr><td>${esc(stmt(lang, a))}</td><td>${state(lang, a.status)}</td><td>${state(lang, b.status)}</td></tr>`).join('')}</tbody></table></div>`,
  ];
  return `<div class="walk" data-steps><ol class="walk-list" role="tablist" aria-label="${esc(t.walkH)}">${t.steps.map(([h, d], i) => `<li role="presentation"><button type="button" role="tab" id="wt${i}" aria-controls="wp${i}" aria-selected="${i === 0}"><span class="n">0${i + 1}</span><strong>${esc(h)}</strong><small>${esc(d)}</small></button></li>`).join('')}</ol>
<div class="walk-panel">${panels.map((html, i) => `<div role="tabpanel" id="wp${i}" aria-labelledby="wt${i}" data-step-panel${i ? ' data-later' : ''}>${html}</div>`).join('')}</div></div>`;
}

export function home(lang) {
  // design B home: the prototype's own page (apps/reboot src/b/Home.tsx) runs as the "tv-home" island on the dark
  // theme. The server writes the same headline, text and actions plus the static evidence stage for crawlers and
  // visitors without JavaScript; the island replaces it on screen.
  const t = T[lang]; const p = lang === 'mn' ? '/mn' : ''; const mn = lang === 'mn';
  const h1 = mn ? 'Шалгалтад итгэхээсээ өмнө туршаад үз.' : 'Try an inspection before you trust one.';
  const lede = mn ? 'Доор зохиомол эмнэлгийн аппын бодит үр дүн байна. Шаардлага сонгож, шалгалтыг ажиллуулж, засагдсан хувилбар руу шилжиж, нотолгоог нээгээрэй — өөрийн програмд яг ийм зүйл авна.'
    : 'Below is a real result from a fictional clinic app. Pick a requirement, run the check, switch to the fixed version and open the evidence — exactly what you get for your own software.';
  const body = `<div id="tv-home" class="b-island b-home" data-theme="dark">${dsd('tv-home', lang)}<section class="b-hero"><div class="wrap">
<div class="b-hero-top"><div><p class="eyebrow">${esc(t.eyebrow)}</p><h1>${esc(h1)}</h1></div>
<div><p class="lede">${esc(lede)}</p><div class="ctas"><a class="btn" href="${APP}/signup">${mn ? 'Өөрийн сайтаа үнэгүй шалга' : 'Check your own site free'}</a><a class="btn ghost" href="${p}/example-report/">${mn ? 'Бүтэн жишээ тайлан' : 'Full sample report'}</a></div><p class="fine">${esc(t.fine)}</p></div></div>
<div class="b-island">${stage(lang, t)}</div>
<p class="b-proof">${t.proof(V1.counts, V2.counts).map((x) => `<span>${x}</span>`).join('')}</p>
</div></section></div>
<div id="tv-showcase" class="b-island b-home" data-theme="dark">${dsd('tv-showcase', lang)}</div>
<script type="module" src="/assets/island.js?v=${ISLAND_V}"></script>`;
  return page(lang, { url: `${p}/`, alt: mn ? '/' : '/mn/', title: t.title, description: t.desc, body });
}

/** The sample report as the first screen: a master/detail reader over the real synthetic report, with the version 2
 *  retest of the same requirement. The engine's own full report stays one click away. */
export function sampleReport(lang) {
  const mn = lang === 'mn'; const p = mn ? '/mn' : ''; const L = (en, m) => (mn ? m : en);
  const groups = [[L('Needs your attention', 'Таны анхаарах'), V1.requirements.filter((q) => q.status === 'FAIL').sort((a, b) => (b.importance === 'critical') - (a.importance === 'critical'))], [L('Not checked', 'Шалгаагүй'), V1.requirements.filter((q) => q.status !== 'FAIL' && q.status !== 'PASS')], [L('Verified', 'Баталгаажсан'), V1.requirements.filter((q) => q.status === 'PASS')]];
  const all = groups.flatMap(([, qs]) => qs);
  const findingsFor = (q) => V1.findings.filter((f) => (f.requirementIds ?? []).includes(q.id) || (q.id.startsWith('WC-') && f.category === 'website' && ({ 'WC-AVAILABILITY': /^W-HTTP/, 'WC-ERRORS': /^W-JS/, 'WC-MOBILE': /^W-LAYOUT/, 'WC-A11Y': /^W-A11Y/ }[q.id] ?? /^$/).test(f.id)));
  const ft = (f, k) => (mn && f.mn?.[k] ? f.mn[k] : f[k]);
  const detail = (q, i) => {
    const fs_ = findingsFor(q); const f = fs_[0]; const shot = f?.evidence?.map(ev1).find(Boolean); const v2 = req(V2, q.id);
    return `<section role="tabpanel" id="rp${i}" aria-labelledby="rt${i}" data-step-panel${i ? ' data-later' : ''}>${state(lang, q.status)} <span class="tag">${esc(q.importance ?? '')}</span>
<h2>${esc(stmt(lang, q))}</h2><p class="muted">${esc(q.reason ?? '')}</p>
${f ? `<dl class="kv"><dt>${L('Expected', 'Хүлээгдэж буй')}</dt><dd>${esc(ft(f, 'expected') ?? '')}</dd><dt>${L('Observed', 'Ажигласан')}</dt><dd><b>${esc(ft(f, 'observed') ?? '')}</b></dd><dt>${L('Where', 'Хаана')}</dt><dd>${esc(f.where ?? '')}</dd></dl>
${shot ? `<figure class="shot"><img src="/example-report/synthetic/report/${encodeURIComponent(shot)}" alt="${esc(L('Evidence for', 'Нотолгоо:') + ' ' + ft(f, 'title'))}" loading="lazy" width="1366" height="900"></figure>` : ''}
${f.steps?.length ? `<h3 style="font-size:15px;margin:14px 0 4px">${L('Steps to reproduce', 'Давтах алхам')}</h3><ol>${f.steps.slice(0, 5).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
${f.remediation ? `<p><b>${L('Suggested fix', 'Засах санал')}:</b> ${esc(ft(f, 'remediation'))}</p>` : ''}${fs_.length > 1 ? `<p class="fine">${L(`${fs_.length - 1} more finding(s) for this requirement in the full report.`, `Бүтэн тайланд энэ шаардлагын өөр ${fs_.length - 1} олдвор бий.`)}</p>` : ''}` : ''}
${v2 ? `<div class="rr-retest"><h3>${L('Retest on version 2 (same plan)', 'Хувилбар 2-ын дахин шалгалт (ижил төлөвлөгөө)')}</h3>${state(lang, v2.status)} <span class="muted">${esc(v2.reason ?? '')}</span></div>` : ''}</section>`;
  };
  let n = 0;
  const list = groups.map(([h, qs], gi) => `<h2 id="rg${gi}">${esc(h)} · ${qs.length}</h2><div role="tablist" aria-orientation="vertical" aria-labelledby="rg${gi}">${qs.map((q) => { const i = all.indexOf(q); return `<button type="button" role="tab" id="rt${i}" aria-controls="rp${i}" aria-selected="${i === 0}">${state(lang, q.status).replace(/ [^<]*<\/span>$/, '</span>')}<span>${esc(stmt(lang, q))}</span><small>${esc(q.id)}</small></button>`; }).join('')}</div>`).join(''); void n;
  const c = V1.counts;
  const body = `<section class="rr-top"><div class="wrap">
<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="${p}/">${L('Home', 'Нүүр')}</a></li><li aria-current="page">${L('Sample report', 'Жишээ тайлан')}</li></ol></nav>
<div class="rr-title"><div><p class="pill warn"><span class="dot" aria-hidden="true"></span>${L('Sample project · fictional app with planted problems', 'Жишээ төсөл · санаатай алдаатай зохиомол апп')}</p>
<h1>Example Dental booking app</h1><p>${L(`Inspected ${V1.generatedAt.slice(0, 10)} by the real engine: public pages, two signed-in roles, read-only API checks and requirements from a sample statement of work.`, `${V1.generatedAt.slice(0, 10)}-нд бодит engine шалгасан: нийтийн хуудас, нэвтэрсэн хоёр эрх, зөвхөн унших API шалгалт, жишээ ажлын даалгаврын шаардлагууд.`)}</p></div>
<div class="ctas" style="margin:0"><a class="btn ghost small" href="/example-report/synthetic/report/${mn ? 'mn.html' : ''}">${L('Full engine report', 'Engine-ийн бүтэн тайлан')}</a><a class="btn small" href="${APP}/signup">${L('Check your own site', 'Өөрийн сайтаа шалгах')}</a></div></div>
<div class="rr-decision">${L('Action required before acceptance', 'Хүлээн авахаас өмнө засвар шаардлагатай')}<span class="rr-counts"><span><b>${c.verified}</b> ${L('verified', 'баталгаажсан')}</span><span><b>${c.failed}</b> ${L('failed', 'хангаагүй')}</span><span><b>${c.notVerified}</b> ${L('not checked', 'шалгаагүй')}</span><span>${L('of', 'нийт')} <b>${c.total}</b> ${L('requirements', 'шаардлага')}</span></span></div>
<div class="rr" data-steps><div class="rr-list" role="region" aria-label="${L('Requirements', 'Шаардлагууд')}">${list}</div><div class="rr-detail">${all.map(detail).join('')}</div></div>
<p class="fine" style="margin:-40px 0 56px">${L('Example Dental is fictional; we built it with known problems to show what signed-in, contract and API checks report. These checks are early-access pilots, not on sale yet.', 'Example Dental зохиомол; нэвтэрсэн хэсэг, гэрээ, API-ийн шалгалт юу тайлагнадгийг харуулахын тулд бид санаатай алдаатай бүтээсэн. Эдгээр шалгалт эрт хандалтын pilot бөгөөд хараахан зарагдаагүй.')}</p>
</div></section>`;
  return page(lang, { url: `${p}/example-report/`, alt: mn ? '/example-report/' : '/mn/example-report/', title: L('Sample report — Tengvori', 'Жишээ тайлан — Tengvori'), description: L('A full inspection of a fictional app: every requirement, its evidence and the retest.', 'Зохиомол аппын бүрэн шалгалт: шаардлага бүр, нотолгоо, дахин шалгалт.'), body });
}
