import { createHash } from 'node:crypto';
import { dsd } from './islands.mjs';
// tengvori.com — Tengvori Inspector, English and Mongolian. Static, no cookies, no third-party requests.
// Copy follows the founder directive (§10–§12): every capability is described at the stage it is really at (early
// access, pilots, in development). Prices come from the one plan catalog and are marked as proposals. The real example
// report is the founder's own site (MDental), exported from production; the full-capability example is synthetic and
// labelled so. Old Business DNA routes redirect to the home page.
//   npm run build && node apps/site/build.mjs   → apps/site/out
import { docsPages, DOCS_CSS, DOCS_JS } from './docs.mjs';
import { SITE, APP, HELLO, SECURITY, VER, esc, icon, page } from './lib.mjs';
import { contentPages } from './pages.mjs';
import { legalPages } from './legal.mjs';
import { home as home2, sampleReport, SAMPLE_ASSETS } from './home2.mjs';
import * as copyEn from './copy-en.mjs';
import * as copyEnCompany from './copy-en-company.mjs';
import * as copyMn from './copy-mn.mjs';
import * as copyMnCompany from './copy-mn-company.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG, CATALOG_VERSION, renderReportHtml } from '../../packages/core/dist/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT = path.join(HERE, 'out');


// ── copy ──
const C = {
  en: {
    nav: [['/#product', 'Product'], ['/#how', 'How it works'], ['/example-report/', 'Example report'], ['/docs/', 'Developers'], ['/#trust', 'Security'], ['/#pricing', 'Pricing']],
    signIn: 'Sign in', cta: 'Start an inspection', cta2: 'Explore example report', switchTo: ['/mn/', 'Монгол'],
    pill: 'Software acceptance for buyers',
    early: 'Early access: free website checks; each website is approved before its first check.',
    h1: 'Know what you paid for.',
    lede: 'Check the software you commissioned against your requirements. See what works, what needs fixing, and what still needs verification.',
    proof: 'Your requirements. Your test access. Your evidence.', proofLinks: [['/#trust', 'How access is limited'], ['/docs/security-model/', 'Security and scope']],
    product: [['doc', 'Business workflows', 'Early-access pilots', 'Bookings, orders, roles and payments checked step by step against what was promised, with an AI that plans checks but never decides a result.'], ['check', 'Contract requirements', 'Early-access pilots', 'Requirements found in your contract or written in your own words; you approve each one, and unclear ones become questions for you.'], ['code', 'Source and API review', 'API: pilots · source: in development', 'Read-only API checks against the developer’s description (OpenAPI, Swagger, Postman). Source review through a read-only GitHub App is being verified.'], ['shield', 'Security observations', 'Free website check', 'Visible security headers and insecure (mixed) content, reported as observations, never as a certification.'], ['eye', 'Coverage and limits', 'Every report', 'What was checked, what could not be, and why: missing access is never counted as a pass.']],
    productH: 'Check the work, not just the website.', productP: 'A free website check needs only a link. Deeper checks need access your developer provides, and each card says when it is available.',
    reportH: 'A report you can take back to your developer.', reportP: 'Every problem comes with the steps to reproduce it, what was expected, what was observed, the evidence, and a suggested fix. Your developer gets an action list; you get a decision.',
    monH: 'Keep an eye on every update.', monP: 'Re-run the same approved checks after every delivery, so results compare like with like. Scheduled checks email you when something that worked stops working.', monTicks: ['Comparable reruns: the same plan, the same scope', 'Weekly schedule, 4 runs a month; e-mail on a new failure or a recovery', 'A failure on our side is never reported as a problem in your software'], monTag: 'Monitoring plan: proposed, not on sale yet',
    micro: 'No coding needed. Start with a free website check; signed-in, contract and API checks are open to early-access pilots.',
    cards: [['check', 'Check the work', 'Find reproducible problems in the software you are about to accept.'], ['eye', 'See the evidence', 'Screenshots and plain steps for every finding — and a clear list of what was not checked.'], ['repeat', 'Verify the fix', 'Re-run the same approved checks when your developer delivers an update.']],
    forH: 'Built for the person who paid for the software.', forP: "You commissioned a website or an app. You can't read the source code, and you shouldn't have to take anyone's word for it.",
    audience: [['Before accepting a delivery', 'Know which promised features were verified, which failed, and which still need evidence.'], ['When a freelancer or agency built it', 'Get findings your developer can reproduce, with expected and observed behaviour.'], ['After every update', 'Repeat approved checks and see what was fixed and what broke again.']],
    howH: 'From delivery to decision.', howP: 'Each step says what will happen before it happens. Nothing runs without your permission.',
    steps: [['Add your software', 'Paste the address and confirm you own it or may test it. Add what was promised: a contract, a feature list or your own words. One private link lets your developer add test accounts and the API description.'], ['Review the plan', 'See exactly what will be checked, with which access, what will not happen and the limits. Nothing starts until you approve it.'], ['Inspect and verify', 'An isolated browser follows the approved plan and records evidence. A failure counts only when it reproduces; live systems are only read.'], ['Share findings and retest', 'Send the action list to your developer, then re-run the same checks on the fix and see what changed.']],
    exH: 'See what an inspection reveals.', exP: 'A real website check of our own product, mdental.clinic, with its evidence. A second, synthetic example shows signed-in, contract and API checks on a fictional app with planted problems.', exBtn: 'Open the example report', exSyn: 'Open the synthetic full example',
    levelsH: 'What can be checked today.', levelsP: 'The more access your developer provides, the more can be verified. Missing access is shown plainly — never counted as a pass.',
    levels: [['globe', 'Early access · free', 'Website check', 'A link is enough: pages that fail to load, broken files, browser errors, phone and tablet layout, automated accessibility rules, visible security headers.'], ['user', 'Early-access pilots', 'Signed-in checks', 'Dedicated test accounts per role: sign-in, the pages each role should and should not open, and the website checks behind the sign-in. Live systems are only read.'], ['doc', 'Early-access pilots', 'Contract and API', 'Requirements found in your contract, each with the quoted sentence and page. Read-only API checks against the developer’s API description.'], ['code', 'In development', 'Source code review', 'Read-only access to selected repositories, pinned to an exact version. Not available yet.']],
    devH: 'Ask your developer for test access.', devP: 'Send one private link to the person who built your software. No account needed. They add test accounts per role, the pages each role may and may not open, and the API description.', devTicks: ['Passwords are encrypted and never shown again — not to you, not to us.', 'On a live system, nothing is submitted: requests that would change data are blocked.', 'Accounts expire after 30 days and can be revoked at any time.'],
    trustH: 'Your access stays under your control.', trust: [['shield', 'Isolated and bounded', 'Every inspection runs in a fresh sandbox with its own kernel layer, limited time, memory and network. Private networks and our own servers are unreachable from it.'], ['eye', 'Evidence, not opinions', 'Every pass or failure comes from a recorded observation and must reproduce. AI may help read documents and explain results; it never decides that something passed.'], ['doc', 'Honest limits', 'A report covers the checks performed. It is not a security certification, legal advice or a guarantee.']],
    priceH: 'Pay for the inspection you need.', priceP: `The website check is free. Paid inspections are not on sale yet: the prices below are proposals and may change after our pilots (catalog ${CATALOG_VERSION}). Nothing is charged without a confirmed payment.`, perMonth: '/month', free: 'Free', proposed: 'Proposed price · not on sale yet', available: 'Available now',
    faqH: 'Questions', faq: [
      ['Can Tengvori find every software bug?', 'No. Tengvori verifies supported checks within an approved scope. Areas that cannot be inspected are clearly identified in the report.'],
      ['Do I need to know how to code?', 'No coding is required for the buyer steps. Your developer may need to provide test access or technical documentation for deeper inspections, and we give them a page that explains what is needed.'],
      ["Can I inspect software I don't own?", 'Only with appropriate authorization from the responsible owner or operator. During early access we also approve each website before its first check.'],
      ['Can Tengvori check a software contract?', 'In early-access pilots: we find the requirements in your contract or statement of work, you approve them, and each one is checked where possible or shown as not yet verified. We never decide whether a contract was breached.'],
      ['Does Tengvori need my password?', 'No. Use a dedicated test account or an approved temporary test session, never your personal credentials.'],
      ['Can Tengvori check my private GitHub repository?', 'Not yet. When source review is available, an authorized repository owner will grant limited, read-only access to selected repositories through the supported integration.'],
      ['Is an inspection a security certification?', 'No. It is an evidence-based assessment of the checks performed within the stated scope.'],
      ['Can my developer fix the reported issues?', 'The report gives reproducible findings with steps, expected and observed behaviour, and a recommendation. A retest verifies the supported fixes.'],
    ],
    bandH: 'Software buyers deserve evidence.', bandP: 'Add your website for a free check, or try the full flow on our demo app after signing up.', bandBtn2: 'Ask about a pilot',
    foot: ['Privacy', 'Security contact'], footFine: 'Inspections cover the selected scope and available evidence. They do not guarantee security, legal compliance or complete software quality.',
  },
  mn: {
    nav: [['/mn/#product', 'Бүтээгдэхүүн'], ['/mn/#how', 'Хэрхэн ажилладаг'], ['/mn/example-report/', 'Жишээ тайлан'], ['/docs/', 'Хөгжүүлэгчид'], ['/mn/#trust', 'Аюулгүй байдал'], ['/mn/#pricing', 'Үнэ']],
    signIn: 'Нэвтрэх', cta: 'Шалгалт эхлүүлэх', cta2: 'Жишээ тайланг үзэх', switchTo: ['/', 'English'],
    pill: 'Худалдан авагчид зориулсан програм хүлээн авалт',
    early: 'Эрт хандалт: вэбсайтын шалгалт үнэгүй; сайт бүрийг эхний шалгалтаас өмнө баталгаажуулна.',
    h1: 'Төлсөн зүйлээ баталгаажуул.',
    lede: 'Захиалж хийлгэсэн програмаа шаардлагуудтайгаа тулгаж шалга. Юу ажиллаж байгаа, юуг засах шаардлагатай, юу хараахан баталгаажаагүйг хар.',
    proof: 'Таны шаардлага. Таны тест хандалт. Таны нотолгоо.', proofLinks: [['/mn/#trust', 'Хандалтыг хэрхэн хязгаарладаг'], ['/docs/security-model/', 'Аюулгүй байдал ба хүрээ']],
    product: [['doc', 'Бизнесийн урсгал', 'Эрт хандалтын pilot', 'Захиалга, цаг авалт, эрх, төлбөрийг амласан зүйлтэй нь алхам алхмаар тулгана. AI шалгалт төлөвлөдөг ч үр дүнг хэзээ ч шийддэггүй.'], ['check', 'Гэрээний шаардлага', 'Эрт хандалтын pilot', 'Гэрээнээс эсвэл таны өөрийн үгээр бичсэнээс олдсон шаардлага; та бүрийг нь батална, тодорхойгүй хэсэг нь танд асуулт болж ирнэ.'], ['code', 'Эх код ба API', 'API: pilot · код: хөгжүүлэлтэд', 'Хөгжүүлэгчийн тодорхойлолттой (OpenAPI, Swagger, Postman) тулгасан зөвхөн унших API шалгалт. Зөвхөн унших GitHub App-аар кодын хяналтыг баталгаажуулж байна.'], ['shield', 'Аюулгүй байдлын ажиглалт', 'Үнэгүй вэбсайтын шалгалт', 'Харагдах хамгаалалтын header, аюулгүй бус (холимог) агуулгыг гэрчилгээ биш, ажиглалт хэлбэрээр мэдээлнэ.'], ['eye', 'Хамрах хүрээ ба хязгаар', 'Тайлан бүрт', 'Юуг шалгасан, юуг чадаагүй, яагаад: хандалт дутуу бол хэзээ ч “амжилттай” гэж тооцохгүй.']],
    productH: 'Вэбсайтыг биш, ажлыг шалга.', productP: 'Үнэгүй вэбсайтын шалгалтад холбоос л хангалттай. Гүнзгий шалгалтад хөгжүүлэгчийн өгөх хандалт хэрэгтэй бөгөөд карт бүр хэзээ боломжтойг бичнэ.',
    reportH: 'Хөгжүүлэгчдээ буцааж өгөх тайлан.', reportP: 'Асуудал бүр давтах алхам, хүлээгдэж буй болон бодитоор илэрсэн байдал, нотолгоо, засах зөвлөмжтэй. Хөгжүүлэгч ажлын жагсаалт авна; та шийдвэр гаргана.',
    monH: 'Шинэчлэлт бүрийг хянаж бай.', monP: 'Хүлээлгэн өгөлт бүрийн дараа батлагдсан шалгалтуудаа дахин ажиллуулж, ижил зүйлийг ижилтэй нь харьцуулна. Ажиллаж байсан зүйл эвдэрвэл товлосон шалгалт имэйлээр мэдэгдэнэ.', monTicks: ['Харьцуулж болох дахин шалгалт: ижил төлөвлөгөө, ижил хүрээ', 'Долоо хоног бүр, сард 4 удаа; шинэ алдаа эсвэл засагдвал имэйл', 'Манай талын доголдлыг таны програмын алдаа гэж хэзээ ч мэдээлэхгүй'], monTag: 'Хяналтын багц: санал, хараахан зарагдаагүй',
    micro: 'Код мэдэх шаардлагагүй. Үнэгүй вэбсайтын шалгалтаас эхэл; нэвтэрсэн хэсэг, гэрээ, API-ийн шалгалт эрт хандалтын pilot хэрэглэгчдэд нээлттэй.',
    cards: [['check', 'Ажлыг шалга', 'Хүлээн авах гэж буй програмын давтагддаг асуудлуудыг ол.'], ['eye', 'Нотолгоог хар', 'Асуудал бүрт screenshot болон энгийн алхам — мөн юуг шалгаагүйн тодорхой жагсаалт.'], ['repeat', 'Засварыг баталгаажуул', 'Хөгжүүлэгч засвар хийсний дараа батлагдсан шалгалтуудыг дахин ажиллуул.']],
    forH: 'Програм хангамжийн төлбөрийг төлсөн хүнд зориулав.', forP: 'Та вэбсайт эсвэл апп захиалсан. Эх кодыг унших шаардлагагүй, хэн нэгний үгэнд ч найдах шаардлагагүй.',
    audience: [['Ажил хүлээн авахаас өмнө', 'Амласан боломжуудаас аль нь баталгаажсан, аль нь унасан, алинд нотолгоо дутуу байгааг мэд.'], ['Фрилансер эсвэл агентлаг хийсэн бол', 'Хүлээгдэж буй болон бодитоор илэрсэн ажиллагаа бүхий, хөгжүүлэгч давтан шалгаж болох олдворуудыг ав.'], ['Шинэчлэлт бүрийн дараа', 'Батлагдсан шалгалтуудаа давтаж, юу засагдсан, юу дахин эвдэрснийг хар.']],
    howH: 'Хүлээлгэн өгөхөөс шийдвэр хүртэл.', howP: 'Алхам бүр юу болохыг урьдчилан хэлнэ. Таны зөвшөөрөлгүйгээр юу ч ажиллахгүй.',
    steps: [['Програмаа нэм', 'Хаягаа оруулж, програм танд хамаарах эсвэл шалгах эрхтэй гэдгээ баталгаажуул. Амласан зүйлээ нэм: гэрээ, боломжийн жагсаалт эсвэл өөрийн үгээр. Нэг нууц холбоосоор хөгжүүлэгч тест бүртгэл, API-ийн тодорхойлолт оруулна.'], ['Төлөвлөгөөг хяна', 'Юуг, ямар хандалтаар шалгах, юу болохгүй, ямар хязгаартайг яг харна. Та батлахаас өмнө юу ч эхлэхгүй.'], ['Шалгаж баталгаажуул', 'Тусгаарлагдсан хөтөч батлагдсан төлөвлөгөөг дагаж нотолгоо цуглуулна. Алдаа давтагдсан үед л тооцогдоно; ажиллаж буй системийг зөвхөн уншина.'], ['Олдворуудаа хуваалцаж, дахин шалга', 'Ажлын жагсаалтыг хөгжүүлэгчдээ илгээж, засвар дээр ижил шалгалтыг дахин ажиллуулж юу өөрчлөгдсөнийг хар.']],
    exH: 'Шалгалт юуг илрүүлдгийг хар.', exP: 'Манай өөрсдийн бүтээгдэхүүн mdental.clinic-ийн бодит вэбсайтын шалгалт, нотолгоотойгоо. Хоёр дахь, зохиомол жишээ нь санаатай алдаатай туршилтын апп дээр нэвтэрсэн хэсэг, гэрээ, API-ийн шалгалтыг харуулна.', exBtn: 'Жишээ тайланг нээх', exSyn: 'Зохиомол бүрэн жишээг нээх',
    levelsH: 'Өнөөдөр юуг шалгаж болох вэ.', levelsP: 'Хөгжүүлэгч их хандалт өгөх тусам их зүйлийг баталгаажуулна. Хандалт дутуу бол тодорхой бичнэ — хэзээ ч “амжилттай” гэж тооцохгүй.',
    levels: [['globe', 'Эрт хандалт · үнэгүй', 'Вэбсайтын шалгалт', 'Холбоос л хангалттай: нээгдэхгүй хуудас, эвдэрсэн файл, хөтчийн алдаа, гар утас, таблетын харагдац, хүртээмжийн автомат дүрэм, хамгаалалтын header.'], ['user', 'Эрт хандалтын pilot', 'Нэвтэрсэн хэсгийн шалгалт', 'Эрх тус бүрийн тест бүртгэл: нэвтрэлт, эрх бүрийн нээх ба нээх ёсгүй хуудас, нэвтэрсний дараах хуудсуудын шалгалт. Ажиллаж буй системийг зөвхөн уншина.'], ['doc', 'Эрт хандалтын pilot', 'Гэрээ ба API', 'Гэрээнээс олдсон шаардлага бүр эх өгүүлбэр, хуудасны дугаартай. Хөгжүүлэгчийн API тодорхойлолттой тулгасан зөвхөн унших API шалгалт.'], ['code', 'Хөгжүүлэлтийн шатанд', 'Эх кодын хяналт', 'Сонгосон репод зөвхөн унших хандалт, тодорхой хувилбартай. Одоогоор боломжгүй.']],
    devH: 'Хөгжүүлэгчээсээ тест хандалт ав.', devP: 'Програмыг тань хийсэн хүнд нэг нууц холбоос илгээ. Бүртгэл шаардахгүй. Тэд эрх тус бүрийн тест бүртгэл, эрх бүрийн нээх болон нээх ёсгүй хуудас, API-ийн тодорхойлолтыг нэмнэ.', devTicks: ['Нууц үгийг шифрлэж хадгалах бөгөөд дахин хэзээ ч харуулахгүй — танд ч, бидэнд ч.', 'Ажиллаж буй систем дээр юу ч илгээхгүй: өгөгдөл өөрчлөх хүсэлтийг хаана.', 'Бүртгэлүүд 30 хоногийн дараа хүчингүй болох бөгөөд хүссэн үедээ цуцалж болно.'],
    trustH: 'Таны хандалт таны хяналтад үлдэнэ.', trust: [['shield', 'Тусгаарлагдсан, хязгаартай', 'Шалгалт бүр өөрийн kernel давхаргатай шинэ sandbox-д, хугацаа, санах ой, сүлжээний хязгаартай ажиллана. Хувийн сүлжээ болон манай серверүүд түүнээс хүрэх боломжгүй.'], ['eye', 'Үзэл бодол биш, нотолгоо', 'Амжилттай эсвэл амжилтгүй гэсэн дүгнэлт бүр бүртгэгдсэн ажиглалтаас гарч, давтагдах ёстой. AI баримт уншиж, үр дүнг тайлбарлахад тусалж болох ч “амжилттай” гэж хэзээ ч шийдэхгүй.'], ['doc', 'Шударга хязгаар', 'Тайлан зөвхөн хийсэн шалгалтуудыг хамарна. Энэ нь аюулгүй байдлын гэрчилгээ, хуулийн зөвлөгөө, баталгаа биш.']],
    priceH: 'Хэрэгтэй шалгалтынхаа төлбөрийг төл.', priceP: `Вэбсайтын шалгалт үнэгүй. Төлбөртэй шалгалтууд хараахан зарагдаагүй: доорх үнэ нь санал бөгөөд pilot-ын дараа өөрчлөгдөж болно (каталог ${CATALOG_VERSION}). Баталгаажсан төлбөргүйгээр юу ч төлүүлэхгүй.`, perMonth: '/сар', free: 'Үнэгүй', proposed: 'Санал болгож буй үнэ · хараахан зарагдаагүй', available: 'Одоо боломжтой',
    faqH: 'Түгээмэл асуулт', faq: [
      ['Tengvori програмын бүх алдааг олж чадах уу?', 'Үгүй. Tengvori батлагдсан хүрээнд дэмждэг шалгалтуудыг баталгаажуулна. Шалгаж чадаагүй хэсгийг тайланд тодорхой заана.'],
      ['Код мэдэх шаардлагатай юу?', 'Худалдан авагчийн алхмуудад код шаардлагагүй. Гүнзгий шалгалтад хөгжүүлэгч тань тест хандалт эсвэл техникийн баримт өгөх хэрэгтэй байж болох бөгөөд бид түүнд юу хэрэгтэйг тайлбарласан хуудас өгнө.'],
      ['Өөрийнхөө биш програмыг шалгаж болох уу?', 'Зөвхөн хариуцсан эзэмшигч эсвэл ажиллуулагчийн зохих зөвшөөрөлтэйгөөр. Эрт хандалтын үед сайт бүрийг эхний шалгалтаас өмнө бид баталгаажуулна.'],
      ['Tengvori програмын гэрээг шалгаж чадах уу?', 'Эрт хандалтын pilot-д: гэрээ эсвэл ажлын даалгавраас шаардлагуудыг олж, та баталсны дараа боломжтой бүрийг шалгаж, бусдыг нь “хараахан баталгаажаагүй” гэж харуулна. Гэрээ зөрчигдсөн эсэхийг бид хэзээ ч шийдэхгүй.'],
      ['Tengvori миний нууц үгийг шаардах уу?', 'Үгүй. Хувийн нэвтрэх мэдээлэл биш, тусгай тест бүртгэл эсвэл зөвшөөрөгдсөн түр тест session ашиглана.'],
      ['Миний хувийн GitHub репог шалгаж чадах уу?', 'Одоохондоо үгүй. Кодын хяналт бэлэн болоход репоны эрх бүхий эзэмшигч сонгосон репод зөвхөн унших хязгаарлагдмал хандалтыг дэмжигдсэн холболтоор олгоно.'],
      ['Шалгалт нь аюулгүй байдлын гэрчилгээ мөн үү?', 'Үгүй. Энэ нь заасан хүрээнд хийсэн шалгалтуудын нотолгоонд суурилсан үнэлгээ юм.'],
      ['Хөгжүүлэгч маань илэрсэн асуудлуудыг засаж чадах уу?', 'Тайланд алхам, хүлээгдэж буй болон бодит ажиллагаа, зөвлөмж бүхий давтагддаг олдворууд байна. Дахин шалгалт дэмжигдсэн засваруудыг баталгаажуулна.'],
    ],
    bandH: 'Програм худалдан авагч нотолгоо авах эрхтэй.', bandP: 'Вэбсайтаа үнэгүй шалгуулах эсвэл бүртгүүлээд манай демо апп дээр бүрэн урсгалыг туршаарай.', bandBtn2: 'Pilot-ын талаар асуух',
    foot: ['Нууцлал', 'Аюулгүй байдлын холбоо'], footFine: 'Шалгалт нь сонгосон хүрээ болон боломжтой нотолгоог хамарна. Аюулгүй байдал, хуулийн нийцэл, програмын бүрэн чанарыг баталгаажуулахгүй.',
  },
};

// ── examples ──
const SYN = JSON.parse(fs.readFileSync(path.join(HERE, 'src', 'examples', 'synthetic', 'report.json'), 'utf8'));
const SYN_EV = JSON.parse(fs.readFileSync(path.join(HERE, 'src', 'examples', 'synthetic', 'evidence.json'), 'utf8'));
// The MDental report is published only with a recorded publication decision (directive: synthetic example until then).
// Its record is read only then, so a build (or a source copy) without the private example needs nothing from it.
const PUBLISH_MDENTAL = process.env.PUBLISH_MDENTAL === '1';
const MD = PUBLISH_MDENTAL ? JSON.parse(fs.readFileSync(path.join(HERE, 'src', 'examples', 'mdental', 'record.json'), 'utf8')) : null;
const mdEv = (id) => MD.evidence.find((e) => e.id === id)?.file ?? null;

function heroReport(lang) {
  // a real report layout with the synthetic example's own numbers, labelled as synthetic
  const mn = lang === 'mn'; const r = SYN; const T = (en, m) => (mn ? m : en);
  const top = r.findings.filter((f) => f.severity !== 'info').slice(0, 3);
  const sev = { critical: T('Critical', 'Ноцтой'), high: T('High', 'Өндөр'), medium: T('Medium', 'Дунд'), low: T('Low', 'Бага') };
  return `<a class="heroviz" href="${mn ? '/mn' : ''}/example-report/" aria-label="${T('Example report (synthetic app)', 'Жишээ тайлан (зохиомол апп)')}"><p class="hv-tag">${T('Example report · synthetic app', 'Жишээ тайлан · зохиомол апп')}</p>
<p class="hv-banner">${esc(T('Action required before acceptance', 'Хүлээн авахаас өмнө засвар шаардлагатай'))}</p>
<div class="hv-counts"><span class="ok"><b>${r.counts.verified}</b>${T('Verified', 'Баталгаажсан')}</span><span class="bad"><b>${r.counts.failed}</b>${T('Failed', 'Шаардлага хангаагүй')}</span><span class="warn"><b>${r.counts.notVerified}</b>${T('Not verified', 'Шалгаагүй')}</span></div>
<ul class="hv-f">${top.map((f) => `<li><span class="sev sev-${f.severity}">${sev[f.severity] ?? f.severity}</span>${esc(mn && f.mn ? f.mn.title : f.title)}</li>`).join('')}</ul></a>`;
}

function home(lang) {
  const t = C[lang]; const p = lang === 'mn' ? '/mn' : '';
  const r = PUBLISH_MDENTAL ? MD.report : SYN;
  const exName = PUBLISH_MDENTAL ? 'mdental.clinic' : 'Example Dental';
  const exP = PUBLISH_MDENTAL ? t.exP : (lang === 'mn' ? 'Бидний санаатай алдаатайгаар бүтээсэн зохиомол эмнэлгийн апп Example Dental-ийн бүрэн шалгалт: нийтийн хуудас, нэвтэрсэн эрхүүд, гэрээний шаардлага, API-ийн шалгалт, нотолгоотойгоо.' : 'A full inspection of Example Dental, a fictional clinic app we built with planted problems: public pages, signed-in roles, contract requirements and API checks, with their evidence.');
  const plans = CATALOG.map((x) => `<article class="plan"><p class="tag">${x.status === 'available' ? t.available : t.proposed}</p><h3>${esc(x.name[lang])}</h3><p class="price">${x.priceUsd ? `$${x.priceUsd}${x.interval ? `<small>${t.perMonth}</small>` : ''}` : t.free}</p><p>${esc(x.summary[lang])}</p><ul class="ticks small">${x.includes.map((i) => `<li>${icon('check')}<span>${esc(i[lang])}</span></li>`).join('')}</ul></article>`).join('');
  return page(lang, { url: `${p}/`, alt: lang === 'mn' ? '/' : '/mn/', title: lang === 'mn' ? 'Tengvori — Төлсөн зүйлээ баталгаажуул' : 'Tengvori — Know what you paid for', description: t.lede, body: `
<section class="hero dark"><div class="hero-grid" aria-hidden="true"></div><div class="wrap hero-in">
  <p class="pill"><span class="dot" aria-hidden="true"></span>${esc(t.pill)}</p>
  <h1>${esc(t.h1)}</h1>
  <p class="lede">${esc(t.lede)}</p>
  <div class="ctas"><a class="btn" href="${APP}/signup">${esc(t.cta)}</a><a class="btn ghost" href="${p}/example-report/">${esc(t.cta2)}</a></div>
  <p class="micro">${esc(t.early)} ${esc(t.micro)}</p>
  ${heroReport(lang)}
</div></section>
<section class="proof"><div class="wrap proof-in"><p>${esc(t.proof)}</p><nav aria-label="${lang === 'mn' ? 'Аюулгүй байдал' : 'Security'}">${t.proofLinks.map(([h, l]) => `<a href="${h}">${esc(l)} →</a>`).join('')}</nav></div></section>
<section class="sec" id="how"><div class="wrap"><div class="head"><h2>${esc(t.howH)}</h2><p>${esc(t.howP)}</p></div><ol class="steps four">${t.steps.map(([h, d], i) => `<li><span class="n">${i + 1}</span><div><h3>${esc(h)}</h3><p>${esc(d)}</p></div></li>`).join('')}</ol></div></section>
<section class="sec alt" id="product"><div class="wrap"><div class="head"><h2>${esc(t.productH)}</h2><p>${esc(t.productP)}</p></div><div class="levels five">${t.product.map(([i, h, tag, d]) => `<article class="level">${icon(i)}<p class="tag">${esc(tag)}</p><h3>${esc(h)}</h3><p>${esc(d)}</p></article>`).join('')}</div></div></section>
<section class="sec"><div class="wrap split">
  <div><h2>${esc(t.reportH)}</h2><p class="lede">${esc(t.reportP)}</p><p class="lede small">${esc(exP)}</p><div class="ctas"><a class="btn" href="${p}/example-report/">${esc(t.exBtn)}</a>${PUBLISH_MDENTAL ? `<a class="btn ghost" href="${p}/example-report/synthetic/">${esc(t.exSyn)}</a>` : ''}</div></div>
  <div class="matrix" aria-label="${exName}"><p class="matrix-h">${exName} <span class="tag">${PUBLISH_MDENTAL ? (lang === 'mn' ? 'Бодит' : 'Real') : (lang === 'mn' ? 'Зохиомол' : 'Synthetic')}</span></p>
  <div class="row"><span>${lang === 'mn' ? 'Шалгасан хуудас' : 'Pages inspected'}</span><span>${r.visited.length}</span></div>
  <div class="row"><span>${lang === 'mn' ? 'Баталгаажсан шалгалт' : 'Checks verified'}</span><span class="st st-ok">${r.counts.verified} / ${r.counts.total}</span></div>
  <div class="row"><span>${lang === 'mn' ? 'Шаардлага хангаагүй' : 'Checks failed'}</span><span class="st st-missing">${r.counts.failed}</span></div>
  ${PUBLISH_MDENTAL ? `<div class="row"><span>${lang === 'mn' ? 'Нэвтэрсэн хэсэг, гэрээ, код' : 'Signed-in, contract, source'}</span><span class="st st-wait">${lang === 'mn' ? 'Шалгаагүй' : 'Not tested'}</span></div>` : `<div class="row"><span>${lang === 'mn' ? 'Баталгаажаагүй' : 'Not verified'}</span><span class="st st-wait">${r.counts.notVerified}</span></div>`}</div>
</div></section>
<section class="sec alt"><div class="wrap"><div class="head"><h2>${esc(t.forH)}</h2><p>${esc(t.forP)}</p></div><div class="cards3">${t.audience.map(([h, d]) => `<article class="card plain"><h3>${esc(h)}</h3><p>${esc(d)}</p></article>`).join('')}</div></div></section>
<section class="sec" id="monitoring"><div class="wrap split">
  <div><h2>${esc(t.monH)}</h2><p class="lede">${esc(t.monP)}</p><p class="tag">${esc(t.monTag)}</p></div>
  <ul class="ticks">${t.monTicks.map((x, i) => `<li>${icon(['repeat', 'send', 'shield'][i])}<span>${esc(x)}</span></li>`).join('')}</ul>
</div></section>
<section class="sec alt" id="developers"><div class="wrap split">
  <div><h2>${esc(t.devH)}</h2><p class="lede">${esc(t.devP)}</p><ul class="ticks">${t.devTicks.map((x, i) => `<li>${icon(['key', 'shield', 'repeat'][i])}<span>${esc(x)}</span></li>`).join('')}</ul></div>
  <div class="matrix" aria-label="Handover"><p class="matrix-h">${lang === 'mn' ? 'Хөгжүүлэгчийн хуудас' : 'Developer page'} <span class="tag">${lang === 'mn' ? 'Жишээ' : 'Example'}</span></p>
  ${(lang === 'mn' ? [['Орчин: тест эсвэл ажиллаж буй систем', 'ok'], ['Эрх тус бүрийн тест бүртгэл', 'ok'], ['Эрх бүрийн нээх / нээх ёсгүй хуудас', 'ok'], ['API тодорхойлолт (OpenAPI)', 'ok'], ['Зөвхөн унших API түлхүүр', 'wait'], ['Кодын сан', 'missing']] : [['Environment: test or live', 'ok'], ['Test account per role', 'ok'], ['Pages each role may and may not open', 'ok'], ['API description (OpenAPI)', 'ok'], ['Read-only API key', 'wait'], ['Repository', 'missing']]).map(([x, s]) => `<div class="row"><span>${esc(x)}</span><span class="st st-${s}">${s === 'ok' ? (lang === 'mn' ? 'Бэлэн' : 'Ready') : s === 'wait' ? (lang === 'mn' ? 'Сонголтоор' : 'Optional') : (lang === 'mn' ? 'Удахгүй' : 'Coming')}</span></div>`).join('')}</div>
</div></section>
<section class="sec" id="trust"><div class="wrap"><div class="head"><h2>${esc(t.trustH)}</h2></div><div class="cards3">${t.trust.map(([i, h, d]) => `<article class="card plain">${icon(i)}<h3>${esc(h)}</h3><p>${esc(d)}</p></article>`).join('')}</div></div></section>
<section class="sec alt" id="pricing"><div class="wrap"><div class="head"><h2>${esc(t.priceH)}</h2><p>${esc(t.priceP)}</p></div><div class="plans four">${plans}</div></div></section>
<section class="sec" id="faq"><div class="wrap narrow-wrap"><div class="head"><h2>${esc(t.faqH)}</h2></div><div class="faq">${t.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></div></section>
<section class="sec"><div class="wrap"><div class="band"><h2>${esc(t.bandH)}</h2><p>${esc(t.bandP)}</p><div class="ctas center"><a class="btn" href="${APP}/signup">${esc(t.cta)}</a><a class="btn ghost" href="mailto:${HELLO}?subject=${encodeURIComponent('Tengvori pilot')}">${esc(t.bandBtn2)}</a></div></div></div></section>` });
}

/** The explainer around the real MDental report: summary, scope, verified checks, findings with evidence, limits,
 *  developer actions and retest — every number read from the exported production record. */
function example(lang) {
  const p = lang === 'mn' ? '/mn' : ''; const r = MD.report; const mn = lang === 'mn';
  const f = r.findings.find((x) => x.severity !== 'info');
  const hdr = r.findings.find((x) => x.severity === 'info');
  const shots = (f?.evidence ?? []).slice(0, 3).map((id) => mdEv(id)).filter(Boolean);
  const T = (en, m) => (mn ? m : en);
  const verified = r.requirements.filter((q) => q.status === 'PASS');
  const STMT = { 'WC-AVAILABILITY': 'Нээсэн хуудсууд алдаагүй ачаалагдана', 'WC-ERRORS': 'Хуудсууд файлаа хөтчийн алдаагүй ачаална', 'WC-MOBILE': 'Хуудсууд гар утас, таблетын дэлгэцэнд багтана', 'WC-A11Y': 'Хуудсууд хүртээмжийн автомат дүрмийг хангана' };
  const stmt = (q) => (mn ? STMT[q.id] ?? q.statement : q.statement);
  return page(lang, { url: `${p}/example-report/`, alt: mn ? '/example-report/' : '/mn/example-report/', title: T('See what an inspection reveals — Tengvori', 'Шалгалт юуг илрүүлдгийг хар — Tengvori'), description: T('Understand what was checked, what needs attention, and what could not be verified.', 'Юуг шалгасан, юуг анхаарах, юуг баталгаажуулж чадаагүйг ойлго.'), body: `
<section class="hero small"><div class="wrap hero-in"><p class="pill"><span class="dot" aria-hidden="true"></span>${T('Real inspection · our own product, mdental.clinic', 'Бодит шалгалт · манай бүтээгдэхүүн mdental.clinic')}</p><h1>${T('See what an inspection reveals.', 'Шалгалт юуг илрүүлдгийг хар.')}</h1><p class="lede">${T('Understand what was checked, what needs attention, and what could not be verified.', 'Юуг шалгасан, юуг анхаарах, юуг баталгаажуулж чадаагүйг ойлго.')}</p></div></section>
<section class="sec tight"><div class="wrap ex">
  <div class="ex-card"><h2>${T('Summary', 'Товч дүгнэлт')}</h2><p>${T(`A free website check of mdental.clinic on ${r.generatedAt.slice(0, 10)}. Tengvori opened ${r.visited.length} public pages like a careful visitor and ran ${r.counts.total} standard checks: ${r.counts.verified} were verified and ${r.counts.failed} failed. Nothing behind the sign-in, no contract and no source code were part of this check.`, `${r.generatedAt.slice(0, 10)}-нд mdental.clinic-ийн үнэгүй вэбсайтын шалгалт. Tengvori нийтийн ${r.visited.length} хуудсыг болгоомжтой зочин шиг нээж, ${r.counts.total} стандарт шалгалт хийсэн: ${r.counts.verified} нь баталгаажсан, ${r.counts.failed} нь шаардлага хангаагүй. Нэвтэрсэн хэсэг, гэрээ, эх код энэ шалгалтад ороогүй.`)}</p>
  <div class="ex-counts"><div><b>${r.visited.length}</b><span>${T('pages inspected', 'хуудас шалгасан')}</span></div><div><b>${r.counts.total}</b><span>${T('standard checks', 'стандарт шалгалт')}</span></div><div class="ok"><b>${r.counts.verified}</b><span>${T('verified', 'баталгаажсан')}</span></div><div class="bad"><b>${r.counts.failed}</b><span>${T('failed', 'шаардлага хангаагүй')}</span></div></div>
  <p class="fine">${T('Pages, checks and requirements are different numbers: 11 pages were each looked at by 4 checks; the 4 checks are the requirements of a free website check.', 'Хуудас, шалгалт, шаардлага нь өөр өөр тоо: 11 хуудас тус бүрийг 4 шалгалтаар харсан; эдгээр 4 шалгалт нь үнэгүй вэбсайтын шалгалтын шаардлагууд юм.')}</p></div>
  <div class="ex-card"><h2>${T('Scope', 'Хүрээ')}</h2><ul class="ticks">${[[T('Public pages of https://mdental.clinic only', 'Зөвхөн https://mdental.clinic-ийн нийтийн хуудсууд'), 'ok'], [T('No sign-in, no forms, nothing submitted', 'Нэвтрээгүй, форм бөглөөгүй, юу ч илгээгээгүй'), 'ok'], [T('Phone (390 px) and tablet (768 px) layout', 'Гар утас (390 px), таблет (768 px) харагдац'), 'ok'], [T('Automated accessibility rules (not a WCAG audit)', 'Хүртээмжийн автомат дүрэм (WCAG аудит биш)'), 'ok']].map(([x]) => `<li>${icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul></div>
  <div class="ex-card"><h2>${T('Verified checks', 'Баталгаажсан шалгалтууд')}</h2>${verified.map((q) => `<div class="row"><span>${esc(stmt(q))}</span><span class="st st-ok">${T('Verified', 'Баталгаажсан')}</span></div>`).join('')}</div>
  ${f ? `<div class="ex-card"><h2>${T('What needs attention', 'Анхаарах зүйл')}</h2><p class="sev">${T('Medium', 'Дунд')}</p><h3>${T('Some text does not have enough contrast with its background', 'Зарим бичиг дэвсгэртэйгээ хангалттай ялгаралгүй байна')}</h3>
  <dl class="ex-dl"><dt>${T('Expected', 'Хүлээгдэж буй ажиллагаа')}</dt><dd>${T('Text meets the minimum contrast ratio of the automated accessibility rule', 'Бичиг хүртээмжийн автомат дүрмийн хамгийн бага ялгарлын харьцааг хангана')}</dd><dt>${T('Observed', 'Бодитоор илэрсэн ажиллагаа')}</dt><dd>${esc(f.observed)} ${T(`on ${f.title.match(/\((\d+) pages\)/)?.[1] ?? ''} pages`, `${f.title.match(/\((\d+) pages\)/)?.[1] ?? ''} хуудсанд`)}</dd><dt>${T('Where', 'Хаана')}</dt><dd>${esc(f.where)}</dd><dt>${T('Recommendation', 'Зөвлөмж')}</dt><dd>${T('Darken the text or lighten the background until the rule passes; re-run the check.', 'Дүрэм хангагдтал бичгийг бараан эсвэл дэвсгэрийг цайвар болгоод шалгалтыг дахин ажиллуулна.')}</dd></dl>
  <div class="shots">${shots.map((s, i) => `<figure><a href="/example-report/full/${encodeURIComponent(s)}"><img src="/example-report/full/${encodeURIComponent(s)}" alt="${T('Evidence screenshot', 'Нотолгооны screenshot')} ${i + 1}" loading="lazy" width="683" height="450"></a><figcaption>${T('Evidence', 'Нотолгоо')} ${i + 1}</figcaption></figure>`).join('')}</div></div>` : ''}
  ${hdr ? `<div class="ex-card"><h2>${T('Observation (not a failure)', 'Ажиглалт (алдаа биш)')}</h2><p>${T('Some recommended security headers were not observed. This is a passive observation, not a vulnerability test.', 'Зарим зөвлөмжит хамгаалалтын header илрээгүй. Энэ нь эмзэг байдлын туршилт биш, зөвхөн ажиглалт.')}</p><p class="fine">${esc(hdr.observed)}</p></div>` : ''}
  <div class="ex-card"><h2>${T('What could not be verified', 'Юуг баталгаажуулж чадаагүй')}</h2><ul class="ticks no">${[T('Signed-in features (no test accounts were given)', 'Нэвтэрсэн хэсэг (тест бүртгэл өгөөгүй)'), T('Promised features from a contract (none was supplied)', 'Гэрээнд амласан боломжууд (гэрээ өгөөгүй)'), T('The API and the source code (no access was given)', 'API болон эх код (хандалт өгөөгүй)'), T('Security beyond passive observation', 'Ажиглалтаас цааших аюулгүй байдал')].map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
  <div class="ex-card"><h2>${T('What to send to the developer', 'Хөгжүүлэгчид илгээх зүйл')}</h2><ol><li>${T('Fix the low-contrast text on the 6 listed pages (accessibility rule color-contrast).', 'Жагсаасан 6 хуудасны бага ялгаралтай бичгийг засах (хүртээмжийн color-contrast дүрэм).')}</li></ol><p class="fine">${T('In the app, the report gives this list with steps to reproduce, as a page and as a text file.', 'Апп дотор тайлан энэ жагсаалтыг давтан шалгах алхмын хамт хуудас болон текст файлаар өгнө.')}</p></div>
  <div class="ex-card"><h2>${T('Retest', 'Дахин шалгалт')}</h2><p>${T('After the fix, one click re-runs the same approved checks. The new report lists what was fixed, what still fails and anything new.', 'Засварын дараа нэг товчоор ижил батлагдсан шалгалтыг дахин ажиллуулна. Шинэ тайлан юу засагдсан, юу хэвээр, юу шинээр гарсныг жагсаана.')}</p></div>
  <div class="ctas"><a class="btn" href="/example-report/full/${mn ? 'mn.html' : ''}">${T('Open the full report', 'Бүтэн тайланг нээх')}</a><a class="btn ghost" href="${p}/example-report/synthetic/">${T('Synthetic example with signed-in, contract and API checks', 'Нэвтэрсэн хэсэг, гэрээ, API-тай зохиомол жишээ')}</a></div>
</div></section>` });
}

function synthetic(lang) {
  const mn = lang === 'mn'; const p = mn ? '/mn' : '';
  const T = (en, m) => (mn ? m : en);
  return page(lang, { url: `${p}/example-report/synthetic/`, alt: mn ? '/example-report/synthetic/' : '/mn/example-report/synthetic/', title: T('Synthetic full example — Tengvori', 'Зохиомол бүрэн жишээ — Tengvori'), description: T('A fictional app with planted problems, inspected with every capability available to pilots.', 'Санаатай алдаатай зохиомол апп-ыг pilot-д нээлттэй бүх боломжоор шалгасан жишээ.'), body: `
<section class="hero small"><div class="wrap hero-in"><p class="pill warn"><span class="dot" aria-hidden="true"></span>${T('Synthetic · fictional app with planted problems', 'Зохиомол · санаатай алдаатай туршилтын апп')}</p><h1>${T('A full inspection, on a fictional app.', 'Зохиомол апп дээрх бүрэн шалгалт.')}</h1>
<p class="lede">${T('Example Dental does not exist. We built it with known problems — a patient can open the staff dashboard, an API answers without a key, a page is wider than a phone — to show what signed-in, contract and API checks report. These checks are open to early-access pilots; they are not on sale yet.', 'Example Dental бодит биш. Бид нэвтэрсэн хэсэг, гэрээ, API-ийн шалгалт юу харуулдгийг үзүүлэхийн тулд мэдэгдэж буй алдаатай — өвчтөн ажилтны самбарыг нээж чаддаг, API түлхүүргүй хариулдаг, хуудас утаснаас өргөн — апп хийсэн. Эдгээр шалгалт эрт хандалтын pilot-д нээлттэй; хараахан зарагдаагүй.')}</p>
<div class="ctas"><a class="btn" href="/example-report/synthetic/report/${mn ? 'mn.html' : ''}">${T('Open the synthetic report', 'Зохиомол тайланг нээх')}</a>${PUBLISH_MDENTAL ? `<a class="btn ghost" href="${p}/example-report/">${T('Back to the real example', 'Бодит жишээ рүү буцах')}</a>` : `<a class="btn ghost" href="${APP}/signup">${T('Start an inspection', 'Шинэ шалгалт')}</a>`}</div></div></section>` });
}

const privacy = (lang) => {
  const mn = lang === 'mn'; const p = mn ? '/mn' : '';
  const S = mn ? [
    ['Энэ вэбсайт', 'tengvori.com нь статик вэбсайт. Cookie тавихгүй, гуравдагч талаас юу ч ачаалахгүй, analytics байхгүй. Вэб сервер ажиллуулах, хамгаалах зорилгоор стандарт хандалтын лог (IP хаяг, цаг, хуудас, хөтөч) хадгална.'],
    ['Tengvori Inspector (app.tengvori.com)', 'Таны нэр, имэйл, нууц үгийн scrypt hash, нэмсэн хаяг, зөвшөөрлийн мэдэгдэл, шалгалтын тайлан болон нээсэн хуудсуудын screenshot-ыг хадгална. Screenshot-д шалгасан хуудсан дээр харагдаж байсан зүйл орно.'],
    ['Баримт, тест бүртгэл, API түлхүүр', 'Таны оруулсан баримт, тэндээс гаргасан текст, шаардлагууд болон хөгжүүлэгчийн тест бүртгэл, API түлхүүрийг өгөгдлийн сангаас тусдаа түлхүүрээр (AES-256-GCM) шифрлэж хадгална. Нууц үг, түлхүүрийг дахин хэзээ ч харуулахгүй; тухайн шалгалтын worker-т л дамжуулна; 30 хоногийн дараа эсвэл цуцалмагц устгана. Баримтыг хүссэн үедээ устгаж болно.'],
    ['AI', 'Та зөвшөөрч, төлбөртэй шалгалт хэрэглэж, бид AI-г асаасан үед л баримтын текстийг Anthropic (AI үйлчилгээ үзүүлэгч) руу илгээнэ. Anthropic API-ийн өгөгдлийг 30 хоногийн дотор устгадаг, анхдагч байдлаар сургалтад ашигладаггүй гэж мэдэгддэг. Бид “огт хадгалахгүй” (zero data retention) гэрээ байгуулаагүй. Тест бүртгэлийн нууц үг, API түлхүүр AI руу хэзээ ч очихгүй.'],
    ['Хадгалах хугацаа, устгах', 'Өгөгдлийг Tengvori-ийн Монгол дахь серверт хадгална; худалдахгүй, хуваалцахгүй. Нотолгоо (screenshot) багцын хугацаагаар хадгалагдана: үнэгүй 30 хоног, Delivery ба Monitoring 90 хоног, Contract 180 хоног, мөн багцын хадгалах багтаамжийн хүрээнд (хамгийн хуучин нь эхэлж устна). Устгах хүсэлтээ ' + HELLO + ' хаягаар илгээнэ үү. Энэ мэдэгдлийг хуульчаар хянуулж байгаа бөгөөд өөрчлөгдвөл энд нийтэлнэ.'],
    ['Нөөц хуулбар (backup)', 'Өгөгдлийн сангийн хуулбар тэр серверт 14 хоног хадгалагдана. Өдөр бүр өгөгдлийн сан, баримт, нотолгооны шифрлэсэн архивыг Германд байрлах, операторын түрээсэлдэг серверт (Hetzner) илгээж 30 хоног хадгална; тэр сервер операторын өөр нэг үйлчилгээг бас ажиллуулдаг. Тайлах түлхүүр зөвхөн операторт бий. Устгасан зүйл backup-аас сэргээгдсэн ч дахин устгагдана.'],
    ['Өмнөх бүтээгдэхүүн', 'Tengvori Studio (Business DNA) 2026 оны 12-р сарын 12-нд зогссон. Түүний өгөгдлийг экспортлох эсвэл устгах хүсэлтийг ' + HELLO + ' хаягаар хүлээн авна.'],
  ] : [
    ['This website', 'tengvori.com is a static website. It sets no cookies, loads nothing from third parties and has no analytics. The web server keeps standard access logs (IP address, time, page, browser) to operate and secure the site.'],
    ['Tengvori Inspector (app.tengvori.com)', 'We store your name, email address, a scrypt hash of your password, the addresses you add, your permission statements, and inspection reports with screenshots of the pages visited. Screenshots contain whatever the inspected pages showed.'],
    ['Documents, test accounts and API keys', 'Documents you upload, the text and requirements extracted from them, and the test accounts and API keys your developer provides are encrypted (AES-256-GCM) with a key kept outside the database. Passwords and keys are never shown again, are handed only to the worker of an inspection, and are deleted after 30 days or when revoked. You can delete documents at any time.'],
    ['AI', 'Document text is sent to Anthropic, our AI provider, only if you agree, your plan includes it and we have switched AI on. Anthropic states that API inputs and outputs are deleted within 30 days and not used for training by default. We have no zero-data-retention agreement. Test-account passwords and API keys are never sent to AI.'],
    ['Retention and deletion', `Data is kept on a server operated by Tengvori in Mongolia; it is not sold or shared. Evidence (screenshots) is kept for the plan's period: 30 days free, 90 days Delivery and Monitoring, 180 days Contract, and within the plan's storage size (oldest first). Ask for deletion at ${HELLO}. This notice is under legal review; changes will be published here.`],
    ['Backups', 'A copy of the database is kept on that server for 14 days. Every day an encrypted archive of the database, documents and evidence is sent to a server rented by the operator in Germany (Hetzner) and kept for 30 days; that server also runs another service of the operator. Only the operator holds the decryption key. Anything deleted is deleted again if a backup is ever restored.'],
    ['Previous product', `Tengvori Studio (Business DNA) was retired on 12 December 2026. Its data can be exported or deleted on request to ${HELLO}.`],
  ];
  return page(lang, { url: `${p}/privacy/`, alt: mn ? '/privacy/' : '/mn/privacy/', title: mn ? 'Нууцлал — Tengvori' : 'Privacy — Tengvori', description: mn ? 'Tengvori өгөгдлийг хэрхэн ашигладаг.' : 'What Tengvori does with data.', body: `<section class="sec"><div class="wrap prose"><h1>${mn ? 'Нууцлал' : 'Privacy'}</h1><p class="lede">${mn ? 'Tengvori-г Улаанбаатарт Амарболд Базарсүрэн ажиллуулдаг.' : 'Tengvori is operated by Amarbold Bazarsuren, Ulaanbaatar, Mongolia.'} ${mn ? 'Холбоо' : 'Contact'}: <a href="mailto:${HELLO}">${HELLO}</a>. ${mn ? 'Сүүлд өөрчилсөн: 2026-12-12.' : 'Last changed 12 December 2026.'}</p>${S.map(([h, b]) => `<h2>${esc(h)}</h2><p>${esc(b)}</p>`).join('')}</div></section>` });
};

// ── plan cards and changelog, shared by the content pages ──
/** The pricing comparison (design B, the "comparison sheet" layout chosen by the founder): a guide that answers
 *  "which inspection do I need?", one sheet where the hovered or chosen plan is lifted as a column, and the same
 *  content as tabs on phones. Every value is read from the catalog; proposed plans cannot be bought. */
function plansHtml(lang) {
  const mn = lang === 'mn';
  const t = mn ? {
    guideH: 'Танд аль шалгалт хэрэгтэй вэ?', off: 'Төлбөр унтраалттай', offP: 'Өнөөдөр зөвхөн вэбсайтын шалгалтыг үнэгүй ашиглана. Төлбөртэй шалгалтын үнэ санал төдий — энэ хуудаснаас юу ч худалдаж авах боломжгүй.',
    guide: ['Юу ч төлөхөөсөө өмнө хэлбэрийг нь харах', 'Хүлээн авч, эцсийн төлбөрөө хийх гэж байна', 'Тулгах гэрээ, ажлын даалгавартай', 'Програм ажиллаж байгаа, эвдрэхэд нь мэдэхийг хүсэж байна'],
    available: 'Одоо боломжтой', proposed: 'Санал · худалдаагүй', free: 'Үнэгүй', start: 'Үнэгүй эхлэх', notOnSale: 'Худалдаанд гараагүй',
    per: { free: 'нэг сайт', one_time: 'нэг шалгалт', subscription: 'төсөл / сар' }, perMo: ' / сар', perInsp: ' / шалгалт', days: 'хоног',
    g1: 'Юуг шалгах', g2: 'Хязгаар', yes: 'багтсан', no: 'ороогүй', plans: 'Багцууд',
    rows1: ['Нийтийн хуудас', 'Тест бүртгэлээр нэвтэрсэн эрхүүд', 'Гэрээн дэх шаардлагууд', 'API шалгалт', 'Эх кодын хяналт (GitHub)', 'Тогтмол давтан шалгалт'],
    rows2: ['Нэг шалгалтын хуудас', 'Тест эрх', 'Багтсан дахин шалгалт', 'Нэг баримтаас унших хуудас', 'Нотолгоо хадгалах'],
    note: `Каталог ${CATALOG_VERSION}. Татвар байвал төлбөр нээгдэх үед тооцоонд харагдана.`,
  } : {
    guideH: 'Which inspection do I need?', off: 'Payment is switched off', offP: 'Only the Website Check can be used today, for free. Paid inspections show proposed prices; nothing can be bought on this page.',
    guide: ['You want to see the format before paying anything', 'You are about to accept a delivery and pay the final invoice', 'You have a contract or statement of work to hold it to', 'The software is live and you want to know when it breaks'],
    available: 'Available now', proposed: 'Proposed · not on sale', free: 'Free', start: 'Start free', notOnSale: 'Not on sale yet',
    per: { free: 'one site', one_time: 'per inspection', subscription: 'per project / month' }, perMo: ' / mo', perInsp: ' / inspection', days: 'days',
    g1: 'What it checks', g2: 'Limits', yes: 'included', no: 'not included', plans: 'Plans',
    rows1: ['Public pages', 'Signed-in roles with test accounts', 'Requirements from your contract', 'API checks', 'Source code review (GitHub)', 'Scheduled re-runs'],
    rows2: ['Pages per inspection', 'Test roles', 'Retests included', 'Pages read per contract document', 'Evidence kept'],
    note: `Catalog ${CATALOG_VERSION}. Taxes, if any, are shown at checkout when payment opens.`,
  };
  const P = CATALOG;
  const feat = (x) => [true, x.features.signedIn, x.features.documentsAi, x.features.api, x.features.source, x.features.scheduled];
  const lim = (x) => [String(x.limits.pagesPerInspection), x.limits.testRoles ? String(x.limits.testRoles) : '—', x.limits.retests ? `${x.limits.retests}${x.kind === 'subscription' ? t.perMo : t.perInsp}` : '—', x.limits.contractPages ? String(x.limits.contractPages) : '—', `${x.limits.evidenceDays} ${t.days}`];
  const mark = (v) => (v === true ? `<span class="pr-y" aria-label="${t.yes}">✓</span>` : v === false ? `<span class="pr-n" aria-label="${t.no}">—</span>` : `<span class="pr-v">${esc(v)}</span>`);
  const tag = (x) => `<span class="pr-tag${x.status === 'available' ? ' ok' : ''}">${x.status === 'available' ? t.available : t.proposed}</span>`;
  const price = (x) => `<p class="pr-price"><b>${x.priceUsd ? `$${x.priceUsd}` : t.free}</b><small>${esc(t.per[x.kind])}</small></p>`;
  const cta = (x) => (x.status === 'available' ? `<a class="btn" href="${APP}/signup">${t.start}</a>` : `<span class="btn ghost pr-off" aria-disabled="true">${t.notOnSale}</span>`);
  const head = (x, i) => `<div class="pr-c pr-head" data-col="${i}">${tag(x)}<h3>${esc(x.name[lang])}</h3><p class="pr-sum">${esc(x.summary[lang])}</p>${price(x)}${cta(x)}</div>`;
  const rows = (labels, vals, last) => labels.map((l, r) => `<div class="pr-l">${esc(l)}</div>${P.map((x, i) => `<div class="pr-c${last && r === labels.length - 1 ? ' pr-last' : ''}" data-col="${i}">${mark(vals(x)[r])}</div>`).join('')}`).join('');
  const sheet = `<div class="pr-sheet reveal" data-sheet data-hl="0">
<div class="pr-l pr-corner"></div>${P.map(head).join('')}
<div class="pr-g">${t.g1}</div>${rows(t.rows1, feat, false)}
<div class="pr-g">${t.g2}</div>${rows(t.rows2, lim, true)}
</div>`;
  const tabs = `<div class="pr-m" data-steps><div class="pr-tabs" role="tablist" aria-label="${t.plans}">${P.map((x, i) => `<button type="button" role="tab" id="prt${i}" aria-controls="prp${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-pick-tab="${i}">${esc(x.name[lang])}</button>`).join('')}</div>
${P.map((x, i) => `<div class="pr-card" role="tabpanel" id="prp${i}" aria-labelledby="prt${i}"${i ? ' hidden' : ''}>${tag(x)}${price(x)}<p class="pr-sum">${esc(x.summary[lang])}</p>
<p class="pr-gm">${t.g1}</p><dl>${t.rows1.map((l, r) => `<div><dt>${esc(l)}</dt><dd>${mark(feat(x)[r])}</dd></div>`).join('')}</dl>
<p class="pr-gm">${t.g2}</p><dl>${t.rows2.map((l, r) => `<div><dt>${esc(l)}</dt><dd>${mark(lim(x)[r])}</dd></div>`).join('')}</dl>${cta(x)}</div>`).join('')}</div>`;
  return `<section class="sec pr"><div class="wrap">
<div class="pr-top"><div><p class="eyebrow">${t.guideH}</p><ul class="pr-guide">${t.guide.map((g, i) => `<li><button type="button" data-pick="${i}"><span>${esc(g)}</span><span class="pr-to"><i aria-hidden="true"></i>${esc(P[i].name[lang])}</span></button></li>`).join('')}</ul></div>
<aside class="pr-offbox" role="note"><p class="pr-offh"><span aria-hidden="true"></span>${t.off}</p><p>${t.offP}</p></aside></div>
<div id="plans">${sheet}${tabs}</div>
<p class="fine pr-note">${esc(t.note)}</p></div></section>`;
}

/** Dated entries for the changelog page. Open items are listed with the closed ones. */
const CHANGELOG = [
  ['2026-12-13', { en: 'Multi-page website', mn: 'Олон хуудаст вэбсайт' }, { en: 'Every main navigation item is now its own page with its own content, metadata and breadcrumbs, and the product menu lists each capability separately.', mn: 'Үндсэн цэсийн зүйл бүр өөрийн агуулга, мета мэдээлэл, breadcrumb-тай тусдаа хуудас боллоо; бүтээгдэхүүний цэс боломж бүрийг тусад нь жагсаана.' }],
  ['2026-12-13', { en: 'Sign in with Google or GitHub', mn: 'Google эсвэл GitHub-аар нэвтрэх' }, { en: 'Both are live for sign-up and sign-in, can be connected to an existing account, and keep two-step verification. Neither merges accounts by email, and GitHub sign-in never grants repository access.', mn: 'Хоёулаа бүртгүүлэх, нэвтрэхэд ажиллаж, одоо байгаа бүртгэлд холбогдох ба хоёр шатны баталгаажуулалтыг хадгална. Имэйлээр нь бүртгэл нэгтгэхгүй, GitHub нэвтрэлт репогийн хандалт огт өгөхгүй.' }],
  ['2026-12-13', { en: 'Team invitations and workspace switching', mn: 'Багийн урилга ба workspace солих' }, { en: 'Workspace admins invite by email with a role, change roles and remove people; everyone can switch between the workspaces they belong to.', mn: 'Workspace-ийн админ имэйлээр эрхтэй нь урьж, эрх солих, хасах боломжтой; хүн бүр харьяалагддаг workspace хооронд шилжинэ.' }],
  ['2026-12-13', { en: 'Two-step verification and account recovery', mn: 'Хоёр шатны баталгаажуулалт ба сэргээлт' }, { en: 'Authenticator-app verification, step-up for administrative access, and a one-hour single-use password reset link.', mn: 'Authenticator аппаар баталгаажуулах, админ хандалтад нэмэлт баталгаажуулалт, нэг цаг хүчинтэй нэг удаагийн нууц үг сэргээх холбоос.' }],
  ['2026-12-12', { en: 'Inspection wizard with clarification', mn: 'Тодруулгатай шалгалтын wizard' }, { en: 'Five steps from address to approved plan. Where a requirement has more than one reading, the inspector asks instead of assuming.', mn: 'Хаягаас батлагдсан төлөвлөгөө хүртэл таван алхам. Шаардлагыг хоёр янзаар ойлгож болох үед шалгагч таамаглахын оронд асууна.' }],
  ['2026-12-12', { en: 'Business monitoring scheduler', mn: 'Бизнес хяналтын хуваарь' }, { en: 'Approved inspections repeat every week (4 runs a month), with email on a new failure. Daily runs are used only on the fictional demo. The plan is not on sale yet.', mn: 'Батлагдсан шалгалт долоо хоног бүр (сард 4 удаа) давтагдаж, шинэ алдаанд имэйл явна. Өдөр бүрийн давталт зөвхөн зохиомол демо дээр. Багц хараахан зарагдаагүй.' }],
  ['2026-12-12', { en: 'Read-only GitHub App registered', mn: 'Зөвхөн унших GitHub App бүртгэгдлээ' }, { en: 'Source review runs against selected repositories pinned to one commit. It is still in verification and offered only in pilots.', mn: 'Эх кодын хяналт сонгосон репод нэг commit дээр тогтож ажиллана. Баталгаажуулалтад байгаа бөгөөд зөвхөн pilot-д.' }],
  ['2026-12-11', { en: 'Tengvori Inspector replaces Business DNA', mn: 'Tengvori Inspector нь Business DNA-г орлолоо' }, { en: 'The previous product was retired and its data exported or deleted on request. The inspector is the single product from now on.', mn: 'Өмнөх бүтээгдэхүүн зогсож, өгөгдлийг нь хүсэлтээр экспортлох эсвэл устгасан. Одооноос шалгагч нь цорын ганц бүтээгдэхүүн.' }],
];
const OPEN_ITEMS = {
  en: ['Live payment stays switched off until the launch gates pass.', 'Production AI stays switched off; AI inspections run in development evaluation only.', 'AI recall on our held-out test set is below target, and improving it is the open engineering gate.', 'An independent security review of the platform has not been completed.'],
  mn: ['Нээлтийн шаардлага хангагдах хүртэл амьд төлбөр унтраалттай хэвээр.', 'Production AI унтраалттай; AI шалгалт зөвхөн хөгжүүлэлтийн үнэлгээнд ажиллана.', 'Далд бенчмарк дээрх AI-ийн илрүүлэлт зорилтоос доогуур байгаа бөгөөд үүнийг сайжруулах нь нээлттэй шаардлага.', 'Платформын хөндлөнгийн аюулгүй байдлын хяналт хийгдээгүй.'],
};
function changelogHtml(lang) {
  const h = lang === 'mn' ? 'Нээлттэй хэвээр' : 'Still open';
  return `<section class="sec"><div class="wrap"><ol class="tl">${CHANGELOG.map(([d, t, b]) => `<li class="reveal"><p class="tag">${d}</p><h3>${esc(t[lang])}</h3><p>${esc(b[lang])}</p></li>`).join('')}</ol></div></section>
<section class="sec alt"><div class="wrap"><div class="head"><h2>${h}</h2></div><ul class="ticks">${OPEN_ITEMS[lang].map((x) => `<li>${icon('eye')}<span>${esc(x)}</span></li>`).join('')}</ul></div></section>`;
}

// design B islands bundle; the query busts caches when it changes
const ISLAND_V = (() => { try { return createHash('sha256').update(fs.readFileSync(path.join(HERE, 'src', 'island', 'island.js'))).digest('hex').slice(0, 10); } catch { return '0'; } })();
// ── build ──
const pages = new Map();
const COPY = { en: { ui: copyEn.ui, pages: { ...copyEn.pages, ...copyEnCompany.pages } }, mn: { ui: copyMn.ui, pages: { ...copyMn.pages, ...copyMnCompany.pages } } };
for (const lang of ['en', 'mn']) {
  const p = lang === 'mn' ? '/mn' : '';
  pages.set(`${p}/`, home2(lang));   // overnight redesign; the previous home() is kept below for reference until removal
  if (PUBLISH_MDENTAL) { pages.set(`${p}/example-report/`, example(lang)); pages.set(`${p}/example-report/synthetic/`, synthetic(lang)); } else pages.set(`${p}/example-report/`, sampleReport(lang)); pages.set(`${p}/privacy/`, privacy(lang));
  for (const [url, html] of contentPages(lang, COPY[lang], { plans: plansHtml(lang), changelog: changelogHtml(lang) })) pages.set(url, html);
  // design B pricing: the prototype's pricing page (two questions, the matching plan lifts) runs as the "tv-pricing"
  // island; the comparison sheet below is its server-rendered fallback for crawlers and visitors without JavaScript
  { const pc = Object.values(COPY[lang].pages).find((x) => x.url === '/pricing/');
    pages.set(`${p}/pricing/`, page(lang, { url: `${p}/pricing/`, alt: lang === 'mn' ? '/pricing/' : '/mn/pricing/', title: pc.title, description: pc.desc,
      body: `<div id="tv-pricing" class="b-island b-home" data-theme="dark">${dsd('tv-pricing', lang)}<section class="sec"><div class="wrap"><h1 class="pr-h1">${esc(lang === 'mn' ? 'Танд аль шалгалт хэрэгтэй вэ?' : 'Which inspection do you need?')}</h1></div></section>${plansHtml(lang)}</div>
<script type="module" src="/assets/island.js?v=${ISLAND_V}"></script>` })); }
  for (const [url, html] of legalPages(lang)) pages.set(url, html);
}
const NF = {
  en: { title: 'Page not found — Tengvori', h1: 'This page does not exist.', lede: 'The address may be old, or the page may have moved. These are the places people usually want.', links: [['/product/', 'Product'], ['/how-it-works/', 'How it works'], ['/pricing/', 'Pricing'], ['/example-report/', 'Example report'], ['/docs/', 'Documentation'], ['/contact/', 'Contact']], cta: 'Go to the home page' },
  mn: { title: 'Хуудас олдсонгүй — Tengvori', h1: 'Энэ хуудас байхгүй.', lede: 'Хаяг нь хуучирсан эсвэл хуудас шилжсэн байж магадгүй. Ихэвчлэн хайдаг хуудсууд нь:', links: [['/mn/product/', 'Бүтээгдэхүүн'], ['/mn/how-it-works/', 'Хэрхэн ажилладаг'], ['/mn/pricing/', 'Үнэ'], ['/mn/example-report/', 'Жишээ тайлан'], ['/docs/', 'Баримт бичиг'], ['/mn/contact/', 'Холбоо барих']], cta: 'Нүүр хуудас руу' },
};
const notFound = (lang) => page(lang, { url: lang === 'mn' ? '/mn/404.html' : '/404.html', noindex: true, title: NF[lang].title, description: NF[lang].h1,
  body: `<section class="phero solo"><div class="phero-glow" aria-hidden="true"></div><div class="wrap phero-in"><div class="phero-copy"><p class="pill"><span class="dot" aria-hidden="true"></span>404</p><h1>${esc(NF[lang].h1)}</h1><p class="lede">${esc(NF[lang].lede)}</p><div class="ctas"><a class="btn" href="${lang === 'mn' ? '/mn/' : '/'}">${esc(NF[lang].cta)}</a></div></div></div></section>
<section class="sec"><div class="wrap"><div class="rel">${NF[lang].links.map(([href, l]) => `<a class="rel-i" href="${href}"><strong>${esc(l)}</strong><span aria-hidden="true">→</span></a>`).join('')}</div></div></section>` });
pages.set('/404.html', notFound('en'));
pages.set('/mn/404.html', notFound('mn'));
// Retired Business DNA and early Inspector addresses keep working, each pointing at its closest successor.
const REDIRECTS = [['/for-businesses/', '/solutions/business-owners/'], ['/for-developers/', '/developers/'], ['/for-vendors/', '/solutions/startups/'],
  ['/integrations/', '/product/api-testing/'], ['/compatibility/', '/product/'], ['/demo/', '/example-report/'], ['/download/', '/product/'],
  ['/docs/mapping/', '/docs/'], ['/docs/studio/', '/docs/'], ['/docs/security-model/', '/security/'], ['/docs/compatibility/easyappointments/', '/docs/'],
  ['/docs/compatibility/librebooking/', '/docs/'], ['/runner/', '/security/'], ['/format/', '/example-report/'], ['/status/', '/changelog/'],
  ['/security-model/', '/security/']];

fs.rmSync(OUT, { recursive: true, force: true });
for (const [url, html] of docsPages(SITE)) pages.set(url, html);
for (const [url, html] of pages) { const f = url.endsWith('.html') ? path.join(OUT, url) : path.join(OUT, url, 'index.html'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html); }
for (const [from, to] of REDIRECTS) { const f = path.join(OUT, from, 'index.html'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${SITE}${to}"><title>Tengvori</title><a href="${to}">Tengvori</a>`); }
// full reports: the real MDental report (EN and MN) with its evidence, and the synthetic report (EN and MN)
const full = path.join(OUT, 'example-report', 'full'); fs.mkdirSync(full, { recursive: true });
const back = (to) => `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${to}"><title>Tengvori</title><a href="${to}">Tengvori</a>`;
if (PUBLISH_MDENTAL) {
  for (const e of MD.evidence) fs.copyFileSync(path.join(HERE, 'src', 'examples', 'mdental', e.file), path.join(full, e.file));
  const mdModel = { ...MD.report, project: { ...MD.report.project, name: 'mdental.clinic', release: 'Website check (free)' } };
  fs.writeFileSync(path.join(full, 'index.html'), renderReportHtml(mdModel, mdEv, { lang: 'en' }));
  fs.writeFileSync(path.join(full, 'mn.html'), renderReportHtml(mdModel, mdEv, { lang: 'mn' }));
} else {
  fs.writeFileSync(path.join(full, 'index.html'), back('/example-report/')); fs.writeFileSync(path.join(full, 'mn.html'), back('/mn/example-report/'));
  for (const l of ['', '/mn']) { const f = path.join(OUT, ...l.split('/').filter(Boolean), 'example-report', 'synthetic', 'index.html'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, back(`${l}/example-report/`)); }
}
const syn = path.join(OUT, 'example-report', 'synthetic', 'report'); fs.mkdirSync(syn, { recursive: true });
for (const e of SYN_EV) fs.copyFileSync(path.join(HERE, 'src', 'examples', 'synthetic', e.file), path.join(syn, e.file));
const synEv = (id) => SYN_EV.find((e) => e.id === id)?.file ?? null;
// design B: the engine's report keeps its content; a dark stylesheet, a Tengvori bar and evidence viewer pages are added
const dressReport = (html, lang) => html
  .replace('</head>', `<link rel="stylesheet" href="/assets/report-b.css?v=${VER}"></head>`)
  .replace(/<body([^>]*)>/, `<body$1><header class="rb-top"><a href="${lang === 'mn' ? '/mn' : ''}/"><img src="/assets/logo-dark.svg" alt="Tengvori" width="102" height="26"></a><span>${lang === 'mn' ? 'Жишээ тайлан · зохиомол апп' : 'Sample report · fictional app'}</span><a class="back" href="${lang === 'mn' ? '/mn' : ''}/example-report/">← ${lang === 'mn' ? 'Жишээ тайлан' : 'Sample report'}</a></header>`)
  .replace(/href="(E\d+-[^"]+\.png)"/g, (m, f) => `href="${f}.${lang}.html"`);
fs.writeFileSync(path.join(syn, 'index.html'), dressReport(renderReportHtml(SYN, synEv, { lang: 'en' }), 'en'));
fs.writeFileSync(path.join(syn, 'mn.html'), dressReport(renderReportHtml(SYN, synEv, { lang: 'mn' }), 'mn'));
for (const lang of ['en', 'mn']) SYN_EV.forEach((e, i) => {
  const mn = lang === 'mn'; const list = SYN_EV; const prev = list[i - 1], next = list[i + 1];
  const label = e.file.replace(/^E\d+-/, '').replace(/\.png$/, '').replace(/-+/g, ' ').trim() || (mn ? 'нүүр хуудас' : 'home page');
  const role = /Patient/.test(e.file) ? 'Patient' : /Clinic-staff/.test(e.file) ? 'Clinic staff' : (mn ? 'нэвтрээгүй зочин' : 'signed-out visitor');
  const urlPath = '/' + (e.file.replace(/^E\d+-(Patient-|Clinic-staff-)?/, '').replace(/\.png$/, '').replace(/^(denied|allowed|after-signin)-?/, '').replace(/-$/, '') || '');
  fs.writeFileSync(path.join(syn, `${e.file}.${lang}.html`), `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e.id} · ${esc(label)} — Tengvori</title><link rel="icon" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/report-b.css?v=${VER}"></head>
<body><header class="rb-top"><a href="${mn ? '/mn' : ''}/"><img src="/assets/logo-dark.svg" alt="Tengvori" width="102" height="26"></a><span>${mn ? 'Нотолгоо · зохиомол апп' : 'Evidence · fictional app'}</span><a class="back" href="${mn ? 'mn.html' : './'}">← ${mn ? 'Тайлан' : 'Report'}</a></header>
<main class="ev"><p class="k">${e.id} · ${mn ? 'хувилбар 1' : 'version 1'}</p><h1>${esc(label)}</h1><p class="meta">${mn ? 'Шалгасан эрх' : 'Checked as'}: ${esc(role)} · ${mn ? 'Tengvori хөдөлгүүрийн жинхэнэ дэлгэцийн зураг' : 'the real screen captured by the Tengvori engine'}</p>
<figure class="ev-frame"><div class="ev-bar"><span><i></i><i></i><i></i></span><span class="ev-url">example-dental.test${esc(urlPath)}</span></div><a href="${e.file}"><img src="${e.file}" alt="${e.id}: ${esc(label)}" width="1366" height="900"></a></figure>
<nav class="ev-nav">${prev ? `<a href="${prev.file}.${lang}.html">← ${prev.id}</a>` : '<span></span>'}${next ? `<a href="${next.file}.${lang}.html">${next.id} →</a>` : '<span></span>'}</nav>
<p class="ev-note">${mn ? 'Example Dental бол туршилтад зориулсан зохиомол апп. Зургийг дарж бүтэн хэмжээгээр нээнэ.' : 'Example Dental is a fictional app built for testing. Click the image to open it at full size.'}</p></main></body></html>`);
});
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of ['logo-light.svg', 'logo-dark.svg', 'logo-light@2x.png', 'favicon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'og-default.png']) fs.copyFileSync(path.join(ROOT, 'brand', f), path.join(OUT, 'assets', f));
fs.copyFileSync(path.join(ROOT, 'brand', 'favicon.ico'), path.join(OUT, 'favicon.ico'));
fs.writeFileSync(path.join(OUT, 'assets', 'docs.css'), DOCS_CSS); fs.copyFileSync(path.join(HERE, 'src', 'report-b.css'), path.join(OUT, 'assets', 'report-b.css')); fs.writeFileSync(path.join(OUT, 'assets', 'docs.js'), DOCS_JS);
for (const f of ['site.css', 'geist.woff2', 'OFL.txt', 'nav.js', 'inter-cyrillic.woff2', 'inter-cyrillic-ext.woff2', 'inter-latin-ext.woff2', 'Inter-OFL.txt']) fs.copyFileSync(path.join(HERE, 'src', f), path.join(OUT, 'assets', f));
// the sample project's evidence used on the home page (versions 1 and 2 of the fictional app)
fs.mkdirSync(path.join(OUT, 'assets', 'sample'), { recursive: true });
for (const [d, f, to] of SAMPLE_ASSETS) fs.copyFileSync(path.join(HERE, 'src', 'examples', d, f), path.join(OUT, 'assets', 'sample', to));
fs.copyFileSync(path.join(HERE, 'src', 'island', 'island.js'), path.join(OUT, 'assets', 'island.js'));   // design B islands
fs.cpSync(path.join(HERE, '..', 'reboot', 'public', 'evidence'), path.join(OUT, 'evidence'), { recursive: true });   // screens the workbench shows (synthetic run)
// genuine application screens (scripts/app-shots.mjs)
fs.mkdirSync(path.join(OUT, 'assets', 'shots'), { recursive: true });
for (const f of fs.readdirSync(path.join(HERE, 'src', 'shots'))) fs.copyFileSync(path.join(HERE, 'src', 'shots', f), path.join(OUT, 'assets', 'shots', f));
fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages.keys()].filter((u) => !u.endsWith('.html')).map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(OUT, 'site.webmanifest'), JSON.stringify({ name: 'Tengvori', short_name: 'Tengvori', icons: [{ src: '/assets/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/assets/icon-512.png', sizes: '512x512', type: 'image/png' }], theme_color: '#FFFFFF', background_color: '#FFFFFF', display: 'browser' }));
console.log(`built ${pages.size} pages + ${REDIRECTS.length} redirects into ${OUT}`);
