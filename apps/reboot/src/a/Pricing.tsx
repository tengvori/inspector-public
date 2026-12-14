import { useState } from 'react';
import { LayoutGroup, motion, AnimatePresence } from 'motion/react';
import { CATALOG, CATALOG_VERSION, type Lang, type Plan } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';

const E = [0.25, 1, 0.5, 1] as const;
type Row = { label: ReturnType<typeof L>; get: (p: Plan, lang: Lang) => string | boolean };
const ROWS: { group: ReturnType<typeof L>; rows: Row[] }[] = [
  { group: L('What it checks', 'Юуг шалгах'), rows: [
    { label: L('Public pages', 'Нийтийн хуудас'), get: () => true },
    { label: L('Signed-in roles with test accounts', 'Тест бүртгэлээр нэвтэрсэн эрхүүд'), get: (p) => p.features.signedIn },
    { label: L('Requirements from your contract', 'Гэрээн дэх шаардлагууд'), get: (p) => p.features.documentsAi },
    { label: L('API checks', 'API шалгалт'), get: (p) => p.features.api },
    { label: L('Source code review (GitHub)', 'Эх кодын хяналт (GitHub)'), get: (p) => p.features.source },
    { label: L('Scheduled re-runs', 'Тогтмол давтан шалгалт'), get: (p) => p.features.scheduled },
  ] },
  { group: L('Limits', 'Хязгаар'), rows: [
    { label: L('Pages per inspection', 'Нэг шалгалтын хуудас'), get: (p) => String(p.limits.pages) },
    { label: L('Test roles', 'Тест эрх'), get: (p) => (p.limits.roles ? String(p.limits.roles) : '—') },
    { label: L('Retests included', 'Багтсан дахин шалгалт'), get: (p, lang) => (p.limits.retests ? String(p.limits.retests) + (p.kind === 'subscription' ? t(lang, L(' / mo', ' / сар')) : '') : '—') },
    { label: L('Contract pages read', 'Унших гэрээний хуудас'), get: (p) => (p.limits.contractPages ? String(p.limits.contractPages) : '—') },
    { label: L('Evidence kept', 'Нотолгоо хадгалах'), get: (p, lang) => `${p.limits.evidenceDays} ${t(lang, L('days', 'хоног'))}` },
  ] },
];

const price = (p: Plan, lang: Lang) => (p.priceUsd === 0 ? t(lang, L('Free', 'Үнэгүй')) : `$${p.priceUsd}`);
const per = (p: Plan, lang: Lang) => (p.kind === 'subscription' ? t(lang, L('per project / month', 'төсөл / сар')) : p.kind === 'one_time' ? t(lang, L('per inspection', 'нэг шалгалт')) : t(lang, L('one site', 'нэг сайт')));

function Cell({ v }: { v: string | boolean }) {
  if (v === true) return <span className="text-pass" aria-label="included">✓</span>;
  if (v === false) return <span className="text-line-2" aria-label="not included">—</span>;
  return <span className="font-mono text-[13.5px] tabular-nums">{v}</span>;
}

export default function Pricing({ route }: { route: Route }) {
  const { lang } = route;
  const [col, setCol] = useState<number | null>(null);
  const [pick, setPick] = useState(1);
  const guide = [
    { if: L('You want to see the format before paying anything', 'Юу ч төлөхөөс өмнө хэлбэрийг нь харах'), plan: 0 },
    { if: L('You are about to accept a delivery and pay the final invoice', 'Хүлээн авч, эцсийн төлбөрөө хийх гэж байна'), plan: 1 },
    { if: L('You have a contract or statement of work to hold it to', 'Тулгах гэрээ, ажлын даалгавартай'), plan: 2 },
    { if: L('The software is live and you want to know when it breaks', 'Програм ажиллаж байгаа, эвдрэхэд мэдэхийг хүсэж байна'), plan: 3 },
  ];
  return (
    <div className="mx-auto max-w-[1320px] px-5 pt-14 pb-24 md:px-8 md:pt-20">
      <div className="grid gap-10 lg:grid-cols-[1.2fr_1fr] lg:items-end">
        <div>
          <p className="lbl flex items-center gap-2"><span className="inline-block h-px w-6 bg-trace" />{t(lang, L('Pricing', 'Үнэ'))}</p>
          <h1 className="h-display mt-5 !text-[clamp(38px,5vw,76px)]">{t(lang, L('Pay for the decision in front of you.', 'Өмнө тань буй шийдвэрийн төлөө төл.'))}</h1>
        </div>
        <div className="rounded-xl border border-trace/40 bg-trace/[.06] p-5" role="note">
          <p className="flex items-center gap-2 font-mono text-[12px] tracking-[.06em] text-trace uppercase"><span className="h-1.5 w-1.5 rounded-full bg-trace" />{t(lang, L('Payment is switched off', 'Төлбөр унтраалттай'))}</p>
          <p className="mt-2 text-[15px] leading-relaxed text-fg-2">{t(lang, L('Only the Website Check can be used today, for free. Paid inspections show proposed prices; nothing can be bought on this page.', 'Өнөөдөр зөвхөн вэбсайтын шалгалтыг үнэгүй ашиглаж болно. Төлбөртэй шалгалтын үнэ нь санал төдий; энэ хуудаснаас юу ч худалдаж авах боломжгүй.'))}</p>
        </div>
      </div>

      <section className="mt-16" aria-labelledby="guide-h">
        <h2 id="guide-h" className="lbl">{t(lang, L('Which inspection do I need?', 'Надад аль шалгалт хэрэгтэй вэ?'))}</h2>
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {guide.map((g, i) => (
            <li key={i}>
              <button type="button" onMouseEnter={() => setCol(g.plan)} onFocus={() => setCol(g.plan)} onClick={() => { setCol(g.plan); setPick(g.plan); document.getElementById('plans')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                className="group grid w-full grid-cols-[1fr_auto] items-center gap-6 py-4 text-left">
                <span className="text-[17px] text-fg-2 group-hover:text-fg">{t(lang, g.if)}</span>
                <span className="flex items-center gap-3 font-mono text-[13px] text-fg"><span className="hidden h-px w-16 bg-line-2 transition-[width,background-color] duration-300 group-hover:w-24 group-hover:bg-trace sm:block" aria-hidden="true" />{t(lang, CATALOG[g.plan].name)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* desktop: one comparison sheet */}
      <section id="plans" className="mt-16 hidden scroll-mt-24 lg:block" aria-label={t(lang, L('Plan comparison', 'Багцын харьцуулалт'))} onMouseLeave={() => setCol(null)}>
        <LayoutGroup>
          <div className="relative grid grid-cols-[1.3fr_repeat(4,1fr)]">
            {col !== null && <motion.div layoutId="colhl" className="pointer-events-none absolute inset-y-0 rounded-xl border border-trace/50 bg-panel-2" style={{ left: `calc(${(1.3 / 5.3) * 100}% + ${col} * ${(1 / 5.3) * 100}%)`, width: `${(1 / 5.3) * 100}%` }} transition={{ type: 'spring', stiffness: 500, damping: 42 }} aria-hidden="true" />}
            <div />
            {CATALOG.map((p, i) => (
              <div key={p.id} className="relative flex flex-col p-5" onMouseEnter={() => setCol(i)}>
                <span className={`chip self-start ${p.status === 'available' ? 'v-verified' : 'v-unchecked'}`}>{p.status === 'available' ? t(lang, L('Available now', 'Одоо боломжтой')) : t(lang, L('Proposed · not on sale', 'Санал · худалдаагүй'))}</span>
                <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em]">{t(lang, p.name)}</h3>
                <p className="mt-1 min-h-[42px] text-[13.5px] leading-snug text-mute">{t(lang, p.summary)}</p>
                <p className="mt-4 flex items-baseline gap-2"><span className="text-[38px] font-semibold tracking-[-0.03em] tabular-nums">{price(p, lang)}</span><span className="text-[13px] text-mute">{per(p, lang)}</span></p>
                {p.status === 'available'
                  ? <a href={href(lang, '/app/new')} className="btn btn-primary mt-5 justify-center">{t(lang, L('Start free', 'Үнэгүй эхлэх'))}</a>
                  : <button type="button" disabled className="btn btn-ghost mt-5 cursor-not-allowed justify-center opacity-60">{t(lang, L('Not on sale yet', 'Худалдаанд гараагүй'))}</button>}
              </div>
            ))}
            {ROWS.map((g) => (
              <div key={g.group.en} className="contents">
                <div className="col-span-5 mt-6 border-b border-line px-1 pb-3"><span className="lbl">{t(lang, g.group)}</span></div>
                {g.rows.map((r) => (
                  <div key={r.label.en} className="contents">
                    <div className="relative border-b border-line px-1 py-3.5 text-[14.5px] text-fg-2">{t(lang, r.label)}</div>
                    {CATALOG.map((p, i) => <div key={p.id} className="relative border-b border-line px-5 py-3.5 text-[15px]" onMouseEnter={() => setCol(i)}><Cell v={r.get(p, lang)} /></div>)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </LayoutGroup>
      </section>

      {/* phone and tablet: one plan at a time */}
      <section className="mt-12 scroll-mt-24 lg:hidden" aria-label={t(lang, L('Plans', 'Багцууд'))} id="plans-m">
        <div className="noscroll -mx-5 flex gap-1 overflow-x-auto px-5" role="tablist">
          {CATALOG.map((p, i) => (
            <button key={p.id} role="tab" aria-selected={pick === i} onClick={() => setPick(i)} className="relative h-10 shrink-0 rounded-lg px-3.5 text-[14px]">
              {pick === i && <motion.span layoutId="mpill" className="absolute inset-0 rounded-lg bg-fg" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
              <span className={`relative ${pick === i ? 'text-ink' : 'text-fg-2'}`}>{t(lang, p.name)}</span>
            </button>
          ))}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={pick} role="tabpanel" className="mt-5 rounded-xl border border-line bg-panel p-5" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.2, ease: E }}>
            {(() => { const p = CATALOG[pick]; return (<>
              <span className={`chip ${p.status === 'available' ? 'v-verified' : 'v-unchecked'}`}>{p.status === 'available' ? t(lang, L('Available now', 'Одоо боломжтой')) : t(lang, L('Proposed · not on sale', 'Санал · худалдаагүй'))}</span>
              <p className="mt-4 flex items-baseline gap-2"><span className="text-[40px] font-semibold tracking-[-0.03em]">{price(p, lang)}</span><span className="text-[13px] text-mute">{per(p, lang)}</span></p>
              <p className="mt-1 text-[14.5px] text-mute">{t(lang, p.summary)}</p>
              {ROWS.map((g) => (
                <div key={g.group.en} className="mt-6"><p className="lbl">{t(lang, g.group)}</p>
                  <dl className="mt-2">{g.rows.map((r) => <div key={r.label.en} className="flex justify-between gap-4 border-b border-line py-3 text-[14.5px]"><dt className="text-fg-2">{t(lang, r.label)}</dt><dd><Cell v={r.get(p, lang)} /></dd></div>)}</dl>
                </div>
              ))}
              {p.status === 'available' ? <a href={href(lang, '/app/new')} className="btn btn-primary mt-6 w-full justify-center">{t(lang, L('Start free', 'Үнэгүй эхлэх'))}</a> : <p className="mt-6 text-center text-[13px] text-mute">{t(lang, L('Not on sale yet', 'Худалдаанд гараагүй'))}</p>}
            </>); })()}
          </motion.div>
        </AnimatePresence>
      </section>
      <p className="mt-8 font-mono text-[11.5px] text-mute">{t(lang, L(`Catalog ${CATALOG_VERSION}. Taxes, if any, are shown at checkout when payment opens.`, `Каталог ${CATALOG_VERSION}. Татвар байвал төлбөр нээгдэх үед тооцоонд харагдана.`))}</p>
    </div>
  );
}
