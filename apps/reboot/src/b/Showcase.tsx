// "See what Tengvori can detect": eight short demonstrations. Every case that shows a recorded result takes its words,
// verdict and screenshot from the engine's run against the fictional Example Dental app (shared/data.json). Anything
// that is not a recorded result says so on screen: a reconstruction redraws a recorded request, a concept preview
// shows a capability with no recorded result in the sample run. Nothing here calls a server or an AI.
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RUNS, type Lang } from '../shared/data';
import { L, href, t } from '../shared/router';
import { Section } from './Shell';
import { links } from './Home';

type Tx = ReturnType<typeof L>;
type Kind = 'recorded' | 'reconstruction' | 'concept';
interface Demo {
  id: string; title: Tx; kind: Kind; expected: Tx; observed: Tx; steps: Tx[]; verdict: 'failed' | 'verified' | 'unchecked' | 'illustration';
  verdictNote: Tx; plan: Tx; evidence?: { src: string; label: Tx } | { code: string; label: Tx }; note?: Tx;
}
const v1 = RUNS.v1, v2 = RUNS.v2;
const f = (id: string) => v1.findings.find((x) => x.id === id)!;
const r = (id: string) => v1.requirements.find((x) => x.id === id)!;
const shot = (id: string) => ({ src: '/' + (v1.evidence[id]?.src ?? ''), label: L(`${id} · real screenshot from the recorded run`, `${id} · бичигдсэн ажиллагааны жинхэнэ дэлгэц`) });
const sow = ['R-sow001', 'R-sow002', 'R-sow003'].map(r);
const fixed = v1.findings.filter((x) => !v2.findings.some((y) => y.id === x.id)).length;

const DEMOS: Demo[] = [
  { id: 'contract', title: L('Contract requirements', 'Гэрээний шаардлага'), kind: 'reconstruction',
    expected: L('Each promise in the statement of work becomes a requirement that keeps its clause and page.', 'Ажлын даалгаврын амлалт бүр заалт, хуудсаа хадгалсан шаардлага болно.'),
    observed: L(`${sow.length} approved requirements from the fictional statement of work: ${sow.map((x) => `“${x.statement.en}”`).join(', ')}.`, `Зохиомол ажлын даалгаврын батлагдсан ${sow.length} шаардлага: ${sow.map((x) => `“${x.statement.mn}”`).join(', ')}.`),
    steps: [L('Upload the contract or statement of work', 'Гэрээ эсвэл ажлын даалгаврыг оруулна'), L('Sentences that promise something are listed with their clause', 'Амлалт агуулсан өгүүлбэрүүд заалттайгаа жагсагдана'), L('You approve, edit or reject each one', 'Та тус бүрийг батлах, засах, татгалзана'), L('Approved requirements get a check, a person, or “not checkable yet”', 'Батлагдсан шаардлага шалгалт, хүний шалгалт эсвэл “одоогоор шалгах боломжгүй” болно')],
    verdict: 'failed', verdictNote: L('1 failed · 1 needs a person · 1 not checked yet — none is shown as passed', '1 хангаагүй · 1 хүний шалгалт · 1 хараахан шалгаагүй — аль нь ч тэнцсэн гэж харагдахгүй'),
    plan: L('Contract Inspection (Delivery: one short document)', 'Гэрээний шалгалт (Хүлээн авах шалгалт: нэг богино баримт)'), evidence: shot('E3'),
    note: L('In this sample the three requirements were entered as already approved, so reading the document is described here, not recorded. Their verdicts are recorded. No AI was used.', 'Энэ жишээнд гурван шаардлагыг батлагдсан байдлаар оруулсан тул баримт унших алхмыг энд тайлбарласан, бичигдээгүй. Дүгнэлт нь бичигдсэн. AI ашиглаагүй.') },
  { id: 'missing', title: L('Missing pages and features', 'Дутуу хуудас, функц'), kind: 'recorded',
    expected: f('W-HTTP-/team').expected, observed: L(`${f('W-HTTP-/team').observed.en} — the “Team” page linked from the menu is missing`, `${f('W-HTTP-/team').observed.mn} — цэснээс холбосон “Баг” хуудас байхгүй`),
    steps: [L('Follow every link the visitor can see', 'Зочинд харагдах бүх холбоосоор орно'), ...f('W-HTTP-/team').steps.en.map((s, i) => L(s, f('W-HTTP-/team').steps.mn[i] ?? s)), L('Record the answer and a screenshot', 'Хариу ба дэлгэцийн зургийг хадгална')],
    verdict: 'failed', verdictNote: L('Failed: the page did not load', 'Хангаагүй: хуудас нээгдээгүй'), plan: L('Website Check (free)', 'Вэбсайтын шалгалт (үнэгүй)'), evidence: shot('E7'),
    note: L('A feature nobody wrote down is not guessed: a requirement with no check is reported as “not checked”, never as missing or passed.', 'Хэн ч бичээгүй функцийг таамаглахгүй: шалгалтгүй шаардлагыг “шалгаагүй” гэж мэдээлнэ, дутуу эсвэл тэнцсэн гэж хэзээ ч биш.') },
  { id: 'access', title: L('Wrong permissions', 'Буруу эрх'), kind: 'recorded',
    expected: f('A-Patient-denied-/admin').expected, observed: f('A-Patient-denied-/admin').observed,
    steps: [...f('A-Patient-denied-/admin').steps.en.map((s, i) => L(s, f('A-Patient-denied-/admin').steps.mn[i] ?? s)), L('Repeat once to rule out chance', 'Санамсаргүй эсэхийг шалгахаар дахин нэг удаа давтана')],
    verdict: 'failed', verdictNote: L('Failed: a Patient opened the staff page (HTTP 200), reproduced twice', 'Хангаагүй: Patient ажилтны хуудсыг нээсэн (HTTP 200), хоёр удаа давтагдсан'), plan: L('Delivery Inspection · test accounts for up to 3 roles', 'Хүлээн авах шалгалт · 3 хүртэлх эрхийн тест бүртгэл'), evidence: shot('E10') },
  { id: 'logic', title: L('Business rules', 'Бизнесийн дүрэм'), kind: 'concept',
    expected: L('An expected value you approve, for example “a cancelled booking shows status Cancelled”.', 'Таны баталсан хүлээгдэх утга, жишээ нь “цуцалсан захиалга Cancelled төлөвтэй харагдана”.'),
    observed: L('No recorded result: the sample run contains no business-rule check.', 'Бичигдсэн үр дүн байхгүй: жишээ ажиллагаанд бизнесийн дүрмийн шалгалт ороогүй.'),
    steps: [L('You approve the expected value as a check template', 'Хүлээгдэх утгыг шалгалтын загвар болгон батална'), L('The inspector opens the page or calls the API read-only', 'Шалгагч хуудсыг нээх эсвэл API-г зөвхөн уншиж дуудна'), L('The value it reads is compared with the one you approved', 'Уншсан утгыг таны баталсантай харьцуулна')],
    verdict: 'illustration', verdictNote: L('Concept preview — the engine has expected-value checks, but this page shows no result for them', 'Үзэл баримтлалын жишээ — хөдөлгүүрт хүлээгдэх утгын шалгалт бий, гэхдээ энд үр дүн харуулаагүй'),
    plan: L('Delivery and Contract Inspections', 'Хүлээн авах ба Гэрээний шалгалт') },
  { id: 'api', title: L('API errors', 'API алдаа'), kind: 'reconstruction',
    expected: f('F-API-a5fed1-c').expected, observed: f('F-API-a5fed1-c').observed,
    steps: [L('Read the API description you provide', 'Таны өгсөн API тодорхойлолтыг уншина'), ...f('F-API-a5fed1-c').steps.en.map((s, i) => L(s, f('F-API-a5fed1-c').steps.mn[i] ?? s)), L('Compare the answer with the description', 'Хариуг тодорхойлолттой харьцуулна')],
    verdict: 'failed', verdictNote: L('Failed: private bookings answered without credentials', 'Хангаагүй: хувийн захиалгууд нэвтрэлтгүйгээр хариулсан'), plan: L('Delivery Inspection · up to 20 read-only API checks', 'Хүлээн авах шалгалт · 20 хүртэл зөвхөн унших API шалгалт'),
    evidence: { code: `GET /api/bookings\n(no credentials)\n\n← HTTP 200 OK\n   expected 401 or 403`, label: L('Reconstruction of the recorded request (no screenshot: an API answer is text)', 'Бичигдсэн хүсэлтийн сэргээлт (API хариу текст тул дэлгэцийн зураггүй)') } },
  { id: 'mobile', title: L('Phone layout', 'Гар утасны харагдац'), kind: 'recorded',
    expected: f('W-LAYOUT-/pricing-phone').expected, observed: f('W-LAYOUT-/pricing-phone').observed,
    steps: f('W-LAYOUT-/pricing-phone').steps.en.map((s, i) => L(s, f('W-LAYOUT-/pricing-phone').steps.mn[i] ?? s)).concat([L('Measure the content width against the screen', 'Агуулгын өргөнийг дэлгэцтэй харьцуулж хэмжинэ')]),
    verdict: 'failed', verdictNote: L('Failed on phone and tablet — also breaks the contract clause “Every page fits a phone screen”', 'Утас, таблет дээр хангаагүй — “Хуудас бүр гар утасны дэлгэцэнд багтана” заалтыг мөн зөрчинө'), plan: L('Website Check (free)', 'Вэбсайтын шалгалт (үнэгүй)'), evidence: shot('E3') },
  { id: 'regression', title: L('Fixes and regressions', 'Засвар ба буцаж эвдрэл'), kind: 'recorded',
    expected: L('The same approved checks run again on the next version.', 'Батлагдсан ижил шалгалтууд дараагийн хувилбар дээр дахин ажиллана.'),
    observed: L(`Version 2: ${fixed} problems fixed, ${v2.findings.length} still failing; verified requirements ${v1.counts.verified} → ${v2.counts.verified}.`, `Хувилбар 2: ${fixed} асуудал засагдсан, ${v2.findings.length} хэвээр; баталгаажсан шаардлага ${v1.counts.verified} → ${v2.counts.verified}.`),
    steps: [L('Keep the approved plan frozen', 'Батлагдсан төлөвлөгөөг өөрчлөхгүй хадгална'), L('Run it on the new version', 'Шинэ хувилбар дээр ажиллуулна'), L('Compare requirement by requirement', 'Шаардлага бүрээр харьцуулна'), L('A check that passed before and fails now is reported as a regression', 'Өмнө тэнцээд одоо унасан шалгалтыг буцаж эвдэрсэн гэж мэдээлнэ')],
    verdict: 'failed', verdictNote: L(`${v2.findings.length} still failing after the fix`, `Засварын дараа ${v2.findings.length} хэвээр`), plan: L('Included retests (Delivery 2, Contract 3) · Monitoring: weekly', 'Багтсан дахин шалгалт (Хүлээн авах 2, Гэрээ 3) · Тогтмол хяналт: долоо хоног бүр'),
    note: L('This recorded pair shows fixes. A regression is reported the same way in the other direction; the sample run has none.', 'Энэ хос ажиллагаа засварыг харуулж байна. Буцаж эвдрэлийг эсрэг чиглэлд ижилхэн мэдээлнэ; жишээ ажиллагаанд байхгүй.') },
  { id: 'report', title: L('Evidence report', 'Нотолгоотой тайлан'), kind: 'recorded',
    expected: L('One page a buyer can decide on and a developer can act on.', 'Захиалагч шийдвэр гаргаж, хөгжүүлэгч ажиллаж чадах нэг тайлан.'),
    observed: L(`“${v1.decision.headline}” — ${v1.counts.verified} verified, ${v1.counts.failed} failed, ${v1.counts.notVerified} not verified of ${v1.counts.total}.`, `“Хүлээн авахаас өмнө арга хэмжээ шаардлагатай” — ${v1.counts.total}-аас ${v1.counts.verified} баталгаажсан, ${v1.counts.failed} хангаагүй, ${v1.counts.notVerified} шалгаагүй.`),
    steps: [L('Decision first, then every requirement', 'Эхлээд шийдвэр, дараа нь шаардлага бүр'), L('Findings by priority, with steps to reproduce', 'Давтах алхамтай, ач холбогдлоор эрэмбэлсэн алдаа'), L('A screenshot for every finding that has one', 'Зурагтай алдаа бүрт дэлгэцийн зураг'), L('What was not verified, and why', 'Юуг шалгаагүй, яагаад')],
    verdict: 'failed', verdictNote: L('Action required before acceptance', 'Хүлээн авахаас өмнө арга хэмжээ шаардлагатай'), plan: L('Every inspection, the free one included', 'Бүх шалгалт, үнэгүй нь ч мөн'), evidence: shot('E1') },
];

const KIND: Record<Kind, { label: Tx; cls: string }> = {
  recorded: { label: L('Recorded result · fictional app', 'Бичигдсэн үр дүн · зохиомол апп'), cls: 's-verified' },
  reconstruction: { label: L('Reconstruction of a recorded result', 'Бичигдсэн үр дүнгийн сэргээлт'), cls: 's-unchecked' },
  concept: { label: L('Concept preview · not a recorded result', 'Үзэл баримтлалын жишээ · бичигдсэн үр дүн биш'), cls: 'bg-sunk text-mute' },
};
const VERDICT = { failed: L('Failed', 'Хангаагүй'), verified: L('Verified', 'Баталгаажсан'), unchecked: L('Not checked', 'Шалгаагүй'), illustration: L('Illustration', 'Жишээ') } as const;
const E = [0.25, 1, 0.5, 1] as const;

export default function Showcase({ lang }: { lang: Lang }) {
  const [i, setI] = useState(0);
  const d = DEMOS[i]!;
  const report = links.report(lang, '');
  return (
    <Section className="pt-10 md:pt-14" id="detect">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="k">{t(lang, L('Eight examples', 'Найман жишээ'))}</p>
          <h2 className="mt-2 max-w-[18ch] text-[clamp(30px,4vw,48px)] leading-[1.05] font-semibold tracking-[-0.035em]">{t(lang, L('See what Tengvori can detect', 'Tengvori юуг илрүүлж чадах вэ'))}</h2>
        </div>
        <p className="max-w-[420px] text-[14.5px] leading-relaxed text-ink-2">{t(lang, L('Results come from a real inspection of Example Dental, a fictional app built for testing. Each example says whether it is recorded, reconstructed or only a concept.', 'Үр дүн нь туршилтад зориулсан зохиомол Example Dental аппын жинхэнэ шалгалтаас. Жишээ бүр бичигдсэн, сэргээсэн эсвэл зөвхөн санаа эсэхээ хэлнэ.'))}</p>
      </div>
      <div className="mt-8 grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div role="tablist" aria-label={t(lang, L('Examples', 'Жишээнүүд'))} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
          {DEMOS.map((x, n) => (
            <button key={x.id} id={`sc-tab-${x.id}`} role="tab" type="button" aria-selected={n === i} aria-controls="sc-panel" onClick={() => setI(n)}
              className={`relative shrink-0 rounded-xl border px-4 py-3 text-left text-[14px] transition-colors ${n === i ? 'border-blue' : 'border-line hover:border-line-2'}`}>
              {n === i && <motion.span layoutId="sc-hl" className="absolute inset-0 rounded-xl bg-blue-soft" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
              <span className="relative flex items-center gap-2.5"><span className="font-mono text-[11px] text-mute">{String(n + 1).padStart(2, '0')}</span>{t(lang, x.title)}{x.kind === 'concept' && <span className="text-[11px] text-mute">· {t(lang, L('concept', 'санаа'))}</span>}</span>
            </button>
          ))}
        </div>
        <div id="sc-panel" role="tabpanel" aria-labelledby={`sc-tab-${d.id}`} className="surface min-w-0 p-5 md:p-7">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={d.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: E }}>
              <div className="flex flex-wrap items-center gap-2"><span className={`pill ${KIND[d.kind].cls}`}>{t(lang, KIND[d.kind].label)}</span></div>
              <div className="mt-5 grid gap-5 md:grid-cols-2">
                <div><p className="k">{t(lang, L('Expected', 'Хүлээсэн'))}</p><p className="mt-1.5 text-[15px] leading-snug">{t(lang, d.expected)}</p></div>
                <div><p className="k">{t(lang, L('Observed', 'Ажигласан'))}</p><p className="mt-1.5 text-[15px] leading-snug break-words">{t(lang, d.observed)}</p></div>
              </div>
              <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                <div>
                  <p className="k">{t(lang, L('What the inspector does', 'Шалгагч юу хийдэг'))}</p>
                  <ol className="mt-2 space-y-2">
                    {d.steps.map((s, n) => (
                      <motion.li key={n} className="flex gap-3 text-[14px] leading-snug text-ink-2" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.06 * n + 0.05, duration: 0.25, ease: E }}>
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-sunk font-mono text-[10.5px]">{n + 1}</span>{t(lang, s)}
                      </motion.li>
                    ))}
                  </ol>
                </div>
                <div className="min-w-0">
                  <p className="k">{t(lang, L('Evidence', 'Нотолгоо'))}</p>
                  {d.evidence && 'src' in d.evidence ? (
                    <a href={d.evidence.src} target="_blank" rel="noopener" className="mt-2 block overflow-hidden rounded-lg border border-line hover:border-line-2">
                      <img src={d.evidence.src} alt={t(lang, d.evidence.label)} width={683} height={450} loading="lazy" className="block aspect-[683/450] w-full bg-white object-cover object-top" />
                      <span className="block px-3 py-2 text-[12px] text-mute">{t(lang, d.evidence.label)} ↗</span>
                    </a>
                  ) : d.evidence ? (
                    <figure className="mt-2 overflow-hidden rounded-lg border border-line"><pre className="overflow-x-auto bg-sunk p-4 font-mono text-[12.5px] leading-relaxed">{d.evidence.code}</pre><figcaption className="px-3 py-2 text-[12px] text-mute">{t(lang, d.evidence.label)}</figcaption></figure>
                  ) : (
                    <p className="mt-2 rounded-lg border border-dashed border-line p-4 text-[13.5px] text-mute">{t(lang, L('No evidence: this is a concept, not a recorded result.', 'Нотолгоогүй: энэ бол санаа, бичигдсэн үр дүн биш.'))}</p>
                  )}
                </div>
              </div>
              {d.note && <p className="mt-5 text-[13px] leading-relaxed text-mute">{t(lang, d.note)}</p>}
              <div className="mt-6 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`pill ${d.verdict === 'illustration' ? 'bg-sunk text-mute' : `s-${d.verdict}`}`}>{t(lang, VERDICT[d.verdict])}</span>
                  <span className="text-[13.5px] text-ink-2">{t(lang, d.verdictNote)}</span>
                </div>
                <a href={report} className="btn btn-line h-9 shrink-0 text-[13.5px]">{t(lang, L('Open the sample report', 'Жишээ тайлан нээх'))}</a>
              </div>
              <p className="mt-3 font-mono text-[11.5px] text-mute">{t(lang, L('Included in', 'Багтах шалгалт'))}: {t(lang, d.plan)}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <p className="mt-4 text-[12.5px] text-mute">{t(lang, L('Payment is switched off: only the free Website Check can be started today.', 'Төлбөр унтраалттай: өнөөдөр зөвхөн үнэгүй Вэбсайтын шалгалтыг эхлүүлж болно.'))} <a className="text-blue underline underline-offset-2" href={href(lang, '/pricing')}>{t(lang, L('Compare inspections', 'Шалгалтуудыг харьцуулах'))}</a></p>
    </Section>
  );
}
