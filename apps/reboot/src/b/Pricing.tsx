import { useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { CATALOG, CATALOG_VERSION, type Plan } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';
import { Section } from './Shell';
import { embedded } from './Home';

// Pricing, phase 2.6: what each inspection lets you find out comes first (one value line, grouped outcomes, only what is
// included), the limits sit behind "Details" on each card and in the full comparison. Every number is read from the plan
// catalog (packages/core via scripts/data.mjs); the backend enforces the same values (phase 2.6 verification matrix).
const E = [0.25, 1, 0.5, 1] as const;
type Tx = ReturnType<typeof L>;
type Icon = 'globe' | 'lock' | 'doc' | 'api' | 'code' | 'clock' | 'repeat' | 'report' | 'list' | 'image' | 'steps' | 'hand' | 'diff' | 'question' | 'layers';
const PATHS: Record<Icon, string> = {
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9m0-18C9.5 5.6 8.3 8.6 8.3 12s1.2 6.4 3.7 9M3.5 9h17M3.5 15h17',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z',
  doc: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  api: 'M8 6 4 12l4 6M16 6l4 6-4 6M13.5 5l-3 14',
  code: 'M4 5h16v14H4zM8 10l-2 2 2 2M16 10l2 2-2 2M13 9l-2 6',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.5V12l3 2',
  repeat: 'M4 11a7 7 0 0 1 12-5l2 2M20 13a7 7 0 0 1-12 5l-2-2M18 4v4h-4M6 20v-4h4',
  report: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01',
  steps: 'M5 6h4v4H5zM15 14h4v4h-4zM9 8h3a3 3 0 0 1 3 3v3',
  hand: 'M4 12h6l2-2h4l4 4-4 4h-4l-2-2H4zM14 12h2',
  diff: 'M7 4v16M17 4v16M4 8h6M14 16h6M17 13v6',
  question: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2.5 7a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V15M12 18h.01',
  layers: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5',
};
const Ico = ({ i, className = '' }: { i: Icon; className?: string }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}><path d={PATHS[i]} /></svg>
);

const VALUE: Record<Plan['id'], Tx> = {
  website_check: L('Discover problems your visitors can see.', 'Зочдод тань харагдах асуудлыг олж мэд.'),
  delivery: L('Know what’s broken before you accept delivery.', 'Хүлээж авахаасаа өмнө юу эвдэрснийг мэд.'),
  contract: L('Find out whether you received what you paid for.', 'Төлсөн зүйлээ авсан эсэхээ мэд.'),
  monitoring: L('Know when something stops working.', 'Ямар нэг зүйл ажиллахаа больсныг мэд.'),
};
/** What you find out, grouped; only what the plan includes (nothing struck through). Numbers come from the catalog. */
const OUTCOMES = (p: Plan): { i: Icon; tx: Tx }[] => {
  const l = p.limits;
  switch (p.id) {
    case 'website_check': return [
      { i: 'globe', tx: L(`Pages that fail to load, broken files and errors on up to ${l.pages} public pages`, `${l.pages} хүртэлх нийтийн хуудасны нээгдэхгүй хуудас, эвдэрсэн файл, алдаа`) },
      { i: 'layers', tx: L('Phone and tablet layout problems', 'Гар утас, таблетын харагдацын асуудал') },
      { i: 'list', tx: L('Automated accessibility rule failures', 'Хүртээмжийн автомат дүрмийн зөрчил') },
    ];
    case 'delivery': return [
      { i: 'globe', tx: L('Everything in the Website Check, on up to 50 pages', 'Вэбсайтын шалгалтын бүгд, 50 хүртэл хуудсанд') },
      { i: 'lock', tx: L(`Who can open what: signed-in pages for up to ${l.roles} roles`, `Хэн юуг нээж чадах вэ: ${l.roles} хүртэлх эрхээр нэвтэрсэн хуудас`) },
      { i: 'doc', tx: L('Your requirements from a short contract or your own notes', 'Богино гэрээ эсвэл өөрийн тэмдэглэлээс таны шаардлага') },
      { i: 'api', tx: L('Whether the API answers as described', 'API тодорхойлолтын дагуу хариулж байгаа эсэх') },
      { i: 'repeat', tx: L(`${l.retests} retests after the developer fixes`, `Хөгжүүлэгч зассаны дараа ${l.retests} дахин шалгалт`) },
    ];
    case 'contract': return [
      { i: 'doc', tx: L(`Every requirement of your contract or statement of work (up to ${l.documents} documents)`, `Гэрээ, ажлын даалгаврын шаардлага бүр (${l.documents} хүртэл баримт)`) },
      { i: 'lock', tx: L(`Signed-in pages and permissions for up to ${l.roles} roles`, `${l.roles} хүртэлх эрхээр нэвтэрсэн хуудас, эрхийн шалгалт`) },
      { i: 'api', tx: L('API answers: format and the business values you approve', 'API хариу: формат ба таны баталсан бизнесийн утга') },
      { i: 'code', tx: L('Read-only GitHub source review (in verification, pilots only)', 'GitHub кодын зөвхөн унших хяналт (баталгаажуулалтад, зөвхөн pilot)') },
      { i: 'repeat', tx: L(`${l.retests} retests after the developer fixes`, `Хөгжүүлэгч зассаны дараа ${l.retests} дахин шалгалт`) },
    ];
    default: return [
      { i: 'clock', tx: L(`Your approved checks every week (${l.scheduledPerMonth} runs a month)`, `Батлагдсан шалгалт долоо хоног бүр (сард ${l.scheduledPerMonth} удаа)`) },
      { i: 'question', tx: L('An email when something breaks — and when it recovers', 'Ямар нэг зүйл эвдрэхэд — мөн сэргэхэд имэйл') },
      { i: 'lock', tx: L(`Signed-in pages for up to ${l.roles} roles, API checks`, `${l.roles} хүртэлх эрхээр нэвтэрсэн хуудас, API шалгалт`) },
      { i: 'diff', tx: L('A history of every run to compare', 'Харьцуулах боломжтой ажиллагаа бүрийн түүх') },
      { i: 'repeat', tx: L(`${l.retests} retests a month after fixes`, `Засварын дараа сард ${l.retests} дахин шалгалт`) },
    ];
  }
};
const DASH = '—';
const n = (x: number) => (x ? String(x) : DASH);
/** The full limit rows (comparison and card details); per document where the backend counts per document. */
const ROWS: { k: string; label: Tx; v: (p: Plan, lang: 'en' | 'mn') => string }[] = [
  { k: 'pages', label: L('Pages per inspection', 'Нэг шалгалтын хуудас'), v: (p) => String(p.limits.pages) },
  { k: 'time', label: L('Browser time per inspection', 'Нэг шалгалтын хөтчийн хугацаа'), v: (p, l) => `${p.limits.browserMinutes} ${l === 'mn' ? 'мин' : 'min'}` },
  { k: 'roles', label: L('Test-account roles', 'Тест бүртгэлийн эрх'), v: (p) => n(p.limits.roles) },
  { k: 'api', label: L('API checks', 'API шалгалт'), v: (p) => n(p.limits.apiChecks) },
  { k: 'docs', label: L('Contract documents', 'Гэрээний баримт'), v: (p) => (p.features.documentsAi ? String(p.limits.documents) : DASH) },
  { k: 'cpages', label: L('Pages read per document', 'Нэг баримтаас унших хуудас'), v: (p) => (p.features.documentsAi ? String(p.limits.contractPages) : DASH) },
  { k: 'source', label: L('Source review (files / MB)', 'Кодын хяналт (файл / MB)'), v: (p) => (p.features.source ? `${p.limits.sourceFiles} / ${p.limits.repositoryMb}` : DASH) },
  // per purchased inspection for one-time plans, per month for Monitoring (phase 2.7: that is how the backend counts them)
  { k: 'retests', label: L('Retests included', 'Багтсан дахин шалгалт'), v: (p, l) => (p.limits.retests ? `${p.limits.retests} / ${p.kind === 'subscription' ? (l === 'mn' ? 'сар' : 'month') : (l === 'mn' ? 'шалгалт' : 'inspection')}` : DASH) },
  { k: 'sched', label: L('Scheduled runs a month', 'Сарын төлөвлөсөн ажиллагаа'), v: (p) => n(p.limits.scheduledPerMonth) },
  { k: 'evidence', label: L('Evidence kept', 'Нотолгоо хадгалах'), v: (p, l) => `${p.limits.evidenceDays} ${l === 'mn' ? 'хоног' : 'days'} · ${p.limits.evidenceMb} MB` },
  { k: 'ai', label: L('AI assistance', 'AI туслалцаа'), v: (_p, l) => (l === 'mn' ? 'Унтраалттай' : 'Switched off') },
];
const RECEIVE: { i: Icon; h: Tx; p: Tx }[] = [
  { i: 'report', h: L('A decision report', 'Шийдвэрийн тайлан'), p: L('Accept, or what to fix first — on one page, in English or Mongolian.', 'Хүлээж авах уу, эсвэл юуг эхэлж засах вэ — нэг хуудсанд, англи эсвэл монголоор.') },
  { i: 'layers', h: L('Coverage', 'Хамрах хүрээ'), p: L('Which pages, roles and requirements were checked, and how.', 'Аль хуудас, эрх, шаардлагыг хэрхэн шалгасан.') },
  { i: 'list', h: L('Prioritized findings', 'Эрэмбэлсэн алдаа'), p: L('Problems ordered by how much they matter to your users.', 'Хэрэглэгчдэд хэр чухлаар нь эрэмбэлсэн асуудал.') },
  { i: 'image', h: L('Screenshots', 'Дэлгэцийн зураг'), p: L('The real screen the inspector saw, for every finding that has one.', 'Шалгагчийн харсан жинхэнэ дэлгэц, зурагтай алдаа бүрт.') },
  { i: 'steps', h: L('Steps to reproduce', 'Давтах алхам'), p: L('Exactly what was done, so anyone can see it happen again.', 'Яг юу хийснийг, хэн ч дахин харж болохоор.') },
  { i: 'hand', h: L('Developer handoff', 'Хөгжүүлэгчид хүлээлгэх'), p: L('A fix suggestion per finding, and a link your developer uses to add test accounts without sharing your passwords.', 'Алдаа бүрт засах санал, мөн нууц үгээ хуваалцахгүйгээр хөгжүүлэгч тест бүртгэл нэмэх холбоос.') },
  { i: 'diff', h: L('Retest comparison', 'Дахин шалгалтын харьцуулалт'), p: L('The same checks after the fix: what was fixed, what still fails.', 'Засварын дараах ижил шалгалт: юу засагдсан, юу хэвээр.') },
  { i: 'question', h: L('What was not verified', 'Шалгаагүй зүйл'), p: L('Every requirement that could not be checked, with the reason. Never shown as passed.', 'Шалгах боломжгүй шаардлага бүр, шалтгаантай. Тэнцсэн гэж хэзээ ч харуулахгүй.') },
];
const AI: { h: Tx; p: Tx }[] = [
  { h: L('Today', 'Өнөөдөр'), p: L('AI is switched off during early access. Every result on this site was produced without AI.', 'Эрт хандалтын үед AI унтраалттай. Энэ сайтын бүх үр дүнг AI-гүйгээр гаргасан.') },
  { h: L('What AI will assist with', 'AI юунд туслах вэ'), p: L('Reading requirements from your documents, proposing checks and clarifying questions, and explaining findings in plain language.', 'Баримтаас шаардлага унших, шалгалт ба тодруулах асуулт санал болгох, алдааг энгийн үгээр тайлбарлах.') },
  { h: L('What the engine verifies', 'Хөдөлгүүр юуг баталгаажуулдаг'), p: L('Every pass or fail comes from a check run in a real browser or a read-only API call, recorded with its evidence.', 'Тэнцсэн, унасан бүр жинхэнэ хөтөч эсвэл зөвхөн унших API дуудлагаар ажилласан шалгалтаас, нотолгоотойгоо бичигдэнэ.') },
  { h: L('What needs your approval', 'Юунд таны зөвшөөрөл хэрэгтэй'), p: L('Every requirement and every proposed check, before anything runs.', 'Юу ч ажиллахаас өмнө шаардлага бүр, санал болгосон шалгалт бүр.') },
  { h: L('What data is shared', 'Ямар өгөгдөл дамжих вэ'), p: L('Only with your consent: the document text, or what the inspector saw on the pages. Never passwords, keys or session data.', 'Зөвхөн таны зөвшөөрлөөр: баримтын текст эсвэл шалгагчийн хуудсан дээр харсан зүйл. Нууц үг, түлхүүр, сессийн өгөгдөл хэзээ ч үгүй.') },
  { h: L('When AI is unavailable', 'AI ажиллахгүй үед'), p: L('Requirements are found by rules and approved checks run as usual. If AI stops before any of your requirements was checked, the credit comes back.', 'Шаардлагыг дүрмээр олж, батлагдсан шалгалт ердийнхөөрөө ажиллана. Таны шаардлагын аль нь ч шалгагдахаас өмнө AI зогсвол кредит буцна.') },
  { h: L('Why AI cannot declare a pass', 'AI яагаад “тэнцсэн” гэж зарлаж чадахгүй вэ'), p: L('A model can be wrong with confidence. A verdict needs a check that ran and evidence you can open; a failure the AI is unsure about stays “under review”.', 'Загвар итгэлтэйгээр буруу байж болно. Дүгнэлтэд ажилласан шалгалт ба нээж болох нотолгоо хэрэгтэй; AI эргэлзсэн алдаа “хянагдаж буй” хэвээр үлдэнэ.') },
];

function Details({ p, lang }: { p: Plan; lang: 'en' | 'mn' }) {
  const [open, setOpen] = useState(false);
  const id = `pr-det-${p.id}`;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-[13px] font-medium text-ink-2 hover:text-ink">
        {t(lang, L('Details and limits', 'Дэлгэрэнгүй ба хязгаар'))}<motion.span animate={{ rotate: open ? 90 : 0 }} transition={{ duration: 0.18 }} aria-hidden="true">›</motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={id} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease: E }} className="overflow-hidden">
            <dl className="space-y-1.5 pt-3 text-[12.5px]">
              {ROWS.filter((r) => r.v(p, lang) !== DASH).map((r) => <div key={r.k} className="flex justify-between gap-3"><dt className="text-mute">{t(lang, r.label)}</dt><dd className="text-right font-mono">{r.v(p, lang)}</dd></div>)}
            </dl>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
const H2 = ({ children }: { children: ReactNode }) => <h2 className="text-[clamp(26px,3.2vw,38px)] leading-[1.08] font-semibold tracking-[-0.03em]">{children}</h2>;

export default function Pricing({ route }: { route: Route }) {
  const { lang } = route;
  const [have, setHave] = useState<0 | 1 | 2 | null>(null);
  const [when, setWhen] = useState<0 | 1 | null>(null);
  const [table, setTable] = useState(false);
  const rec = when === 1 ? 3 : have === null ? null : ([0, 1, 2] as const)[have];
  const Q = ({ n: num, q, opts, val, set }: { n: number; q: Tx; opts: Tx[]; val: number | null; set: (i: never) => void }) => (
    <fieldset className="min-w-0">
      <legend className="flex items-center gap-2 text-[15px] font-semibold"><span className="grid h-6 w-6 place-items-center rounded-full bg-sunk font-mono text-[12px]">{num}</span>{t(lang, q)}</legend>
      <LayoutGroup id={`q${num}`}>
        <div className="mt-3 flex flex-col gap-2">
          {opts.map((o, i) => (
            <button key={i} type="button" aria-pressed={val === i} onClick={() => set(i as never)} className={`relative rounded-xl border px-4 py-3 text-left text-[14.5px] transition-colors ${val === i ? 'border-blue' : 'border-line hover:border-line-2'}`}>
              {val === i && <motion.span layoutId={`q${num}hl`} className="absolute inset-0 rounded-xl bg-blue-soft" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
              <span className="relative">{t(lang, o)}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
    </fieldset>
  );
  return (
    <>
      <Section className={embedded ? 'pt-10 md:pt-14' : 'pt-32 md:pt-36'}>
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <h1 className="max-w-[16ch] text-[clamp(36px,5vw,60px)] leading-[1.02] font-semibold tracking-[-0.04em]">{t(lang, L('Which inspection do you need?', 'Танд аль шалгалт хэрэгтэй вэ?'))}</h1>
          <p className="flex max-w-[380px] items-start gap-3 rounded-xl border border-line bg-card p-4 text-[13.5px] leading-relaxed text-ink-2" role="note"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-wait" />{t(lang, L('Payment is switched off. The Website Check is free today; the other prices are proposals and nothing can be bought here.', 'Төлбөр унтраалттай. Вэбсайтын шалгалт өнөөдөр үнэгүй; бусад үнэ санал төдий бөгөөд энд юу ч худалдаж авах боломжгүй.'))}</p>
        </div>

        <div className="surface mt-10 grid gap-8 p-5 md:grid-cols-2 md:p-8">
          <Q n={1} q={L('What can you give the inspection?', 'Шалгалтад юу өгч чадах вэ?')} val={have} set={setHave as never}
            opts={[L('Just the website address', 'Зөвхөн вэбсайтын хаяг'), L('Test accounts for the people who use it', 'Хэрэглэгчдийн тест бүртгэл'), L('A contract or statement of work too', 'Мөн гэрээ эсвэл ажлын даалгавар')]} />
          <Q n={2} q={L('When do you need to know?', 'Хэзээ мэдэх хэрэгтэй вэ?')} val={when} set={setWhen as never}
            opts={[L('Once, before I accept and pay', 'Нэг удаа, хүлээж аваад төлөхөөс өмнө'), L('Every week, while the software runs', 'Програм ажиллах хугацаанд долоо хоног бүр')]} />
        </div>

        <LayoutGroup id="plans">
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {CATALOG.map((p, i) => {
              const on = rec === i;
              return (
                <motion.article key={p.id} layout className={`surface relative flex flex-col p-5 ${on ? 'ring-2 ring-blue' : ''}`} animate={{ y: on ? -6 : 0, opacity: rec === null || on ? 1 : 0.72 }} transition={{ type: 'spring', stiffness: 380, damping: 32 }}>
                  <AnimatePresence>{on && <motion.span className="pill absolute -top-3 left-5 bg-blue text-on-blue" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }}>{t(lang, L('Fits your answers', 'Хариултад тань тохирно'))}</motion.span>}</AnimatePresence>
                  <div className="flex items-center justify-between gap-2"><h2 className="text-[15px] font-semibold text-ink-2">{t(lang, p.name)}</h2><span className={`pill ${p.status === 'available' ? 's-verified' : 'bg-sunk text-mute'}`}>{p.status === 'available' ? t(lang, L('Available', 'Боломжтой')) : t(lang, L('Proposed', 'Санал'))}</span></div>
                  <p className="mt-3 text-[18px] leading-snug font-semibold tracking-[-0.01em]">{t(lang, VALUE[p.id])}</p>
                  <p className="mt-4 flex items-baseline gap-1.5"><span className="text-[30px] font-semibold tracking-[-0.03em]">{p.priceUsd ? `$${p.priceUsd}` : t(lang, L('Free', 'Үнэгүй'))}</span><span className="text-[13px] text-mute">{p.kind === 'subscription' ? t(lang, L('/ project / month', '/ төсөл / сар')) : p.kind === 'one_time' ? t(lang, L('once', 'нэг удаа')) : ''}</span></p>
                  <p className="mt-5 k">{t(lang, L('What you find out', 'Юуг мэдэх вэ'))}</p>
                  <ul className="mt-2.5 space-y-2.5 text-[13.5px]">
                    {OUTCOMES(p).map((o, k) => <li key={k} className="flex gap-2.5 leading-snug"><Ico i={o.i} className="mt-px text-blue" />{t(lang, o.tx)}</li>)}
                  </ul>
                  <Details p={p} lang={lang} />
                  <div className="mt-auto pt-5">{p.status === 'available' ? <a href={href(lang, '/app/new')} className="btn btn-ink w-full">{t(lang, L('Start free', 'Үнэгүй эхлэх'))}</a> : <button type="button" disabled className="btn btn-line w-full cursor-not-allowed opacity-60">{t(lang, L('Not on sale yet', 'Худалдаанд гараагүй'))}</button>}</div>
                </motion.article>
              );
            })}
          </div>
        </LayoutGroup>

        <div className="mt-8">
          <button type="button" onClick={() => setTable((v) => !v)} aria-expanded={table} aria-controls="pr-compare" className="flex items-center gap-2 text-[14px] font-medium text-blue">
            <motion.span animate={{ rotate: table ? 90 : 0 }} transition={{ duration: 0.18 }} aria-hidden="true">›</motion.span>{t(lang, L('Compare every limit', 'Бүх хязгаарыг харьцуулах'))}
          </button>
          <AnimatePresence initial={false}>
            {table && (
              <motion.div id="pr-compare" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: E }} className="overflow-hidden">
                <div className="surface mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label={t(lang, L('Every limit, by inspection', 'Шалгалт бүрийн хязгаар'))}>
                  <table className="w-full min-w-[680px] text-[14px]">
                    <thead><tr className="border-b border-line text-left"><th className="p-4 font-medium text-mute"><span className="sr-only">{t(lang, L('Limit', 'Хязгаар'))}</span></th>{CATALOG.map((p) => <th key={p.id} scope="col" className="p-4 font-semibold">{t(lang, p.name)}</th>)}</tr></thead>
                    <tbody>
                      {ROWS.map((r) => <tr key={r.k} className="border-b border-line last:border-0"><th scope="row" className="p-4 text-left font-normal text-ink-2">{t(lang, r.label)}</th>{CATALOG.map((p) => <td key={p.id} className="p-4 font-mono">{r.v(p, lang)}</td>)}</tr>)}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-[12.5px] leading-relaxed text-mute">{t(lang, L('Evidence is kept for the period of the inspection that produced it, even after its credit is used or the plan ends; deleting the project removes it at once. Monitoring runs share their subscription’s storage, oldest run first. Without a paid plan, one document of up to 20 pages can be read to preview coverage.', 'Нотолгоог түүнийг гаргасан шалгалтын хугацаанд, кредит дууссан эсвэл багц дууссан ч хадгална; төслийг устгавал тэр дор нь устна. Тогтмол хяналтын ажиллагаанууд захиалгынхаа санг хуваалцаж, хамгийн хуучнаас нь эхэлж устгана. Төлбөртэй багцгүйгээр хамрах хүрээг урьдчилан харахын тулд 20 хүртэл хуудастай нэг баримт уншиж болно.'))}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </Section>

      <Section className="pt-20 md:pt-24" id="receive">
        <H2>{t(lang, L('What you receive', 'Та юу авах вэ'))}</H2>
        <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {RECEIVE.map((x) => (
            <li key={x.h.en} className="surface p-5"><Ico i={x.i} className="text-blue" /><h3 className="mt-3 text-[15px] font-semibold">{t(lang, x.h)}</h3><p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">{t(lang, x.p)}</p></li>
          ))}
        </ul>
        <p className="mt-4 text-[13.5px]"><a className="text-blue" href={href(lang, '/app/report')}>{t(lang, L('Open the sample report of a fictional app →', 'Зохиомол аппын жишээ тайланг нээх →'))}</a></p>
      </Section>

      <Section className="pt-20 pb-10 md:pt-24" id="ai">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div>
            <H2>{t(lang, L('AI, plainly', 'AI-н тухай шулуухан'))}</H2>
            <p className="mt-4 max-w-[40ch] text-[15px] leading-relaxed text-ink-2">{t(lang, L('AI can help read and plan. It never decides whether your software passed.', 'AI унших, төлөвлөхөд тусалж болно. Таны програм тэнцсэн эсэхийг хэзээ ч шийддэггүй.'))}</p>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            {AI.map((x, k) => <div key={k} className={`surface p-5 ${k === 0 ? 'sm:col-span-2' : ''}`}><dt className="text-[14.5px] font-semibold">{t(lang, x.h)}</dt><dd className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">{t(lang, x.p)}</dd></div>)}
          </dl>
        </div>
        <p className="mt-6 font-mono text-[11.5px] text-mute">{t(lang, L(`Catalog ${CATALOG_VERSION} · prices in USD · taxes shown at checkout once payment opens`, `Каталог ${CATALOG_VERSION} · үнэ USD · татвар төлбөр нээгдэх үед харагдана`))}</p>
      </Section>
    </>
  );
}
