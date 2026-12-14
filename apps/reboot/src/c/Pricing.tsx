import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CATALOG, CATALOG_VERSION, type Plan } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';

const Q = [0.22, 1, 0.36, 1] as const;
const DECISION: Record<Plan['id'], ReturnType<typeof L>> = {
  website_check: L('“I want to see what an inspection looks like.”', '«Шалгалт ямар байдгийг харъя.»'),
  delivery: L('“I am about to accept a delivery and pay the final invoice.”', '«Хүлээн авч, эцсийн төлбөрөө хийх гэж байна.»'),
  contract: L('“I have a contract, and I want the software held to it.”', '«Гэрээтэй, програмыг түүнд нь тулгахыг хүсэж байна.»'),
  monitoring: L('“It is live, and I want to know the day it breaks.”', '«Ажиллаж байгаа, эвдэрсэн өдрөө мэдмээр байна.»'),
};
const EXCLUDE: { k: keyof Plan['features']; l: ReturnType<typeof L> }[] = [
  { k: 'signedIn', l: L('signed-in pages', 'нэвтэрсний дараах хуудас') }, { k: 'documentsAi', l: L('contract requirements', 'гэрээний шаардлага') },
  { k: 'api', l: L('API checks', 'API шалгалт') }, { k: 'source', l: L('source review', 'кодын хяналт') }, { k: 'scheduled', l: L('scheduled re-runs', 'тогтмол давталт') },
];

export default function Pricing({ route }: { route: Route }) {
  const { lang } = route;
  const [open, setOpen] = useState<number | null>(1);
  return (
    <section className="mx-auto max-w-[1280px] px-5 pt-14 md:px-10 md:pt-20">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 md:grid-cols-12">
        <div className="md:col-span-7"><p className="smallcaps">IV · {t(lang, L('Pricing', 'Үнэ'))}</p><h1 className="display mt-5 !text-[clamp(40px,5.4vw,84px)]">{t(lang, L('Choose by the decision', 'Өмнө тань буй шийдвэрээр'))} <em className="text-seal">{t(lang, L('in front of you.', 'сонго.'))}</em></h1></div>
        <aside className="sheet self-end p-6 md:col-span-5" role="note"><p className="smallcaps !text-seal">{t(lang, L('A note on payment', 'Төлбөрийн тухай'))}</p><p className="mt-3 text-[17px] leading-relaxed text-ink-2">{t(lang, L('Payment is switched off. The Website Check is free and available today. The other three show proposed prices; none can be bought yet.', 'Төлбөр унтраалттай. Вэбсайтын шалгалт үнэгүй бөгөөд өнөөдөр боломжтой. Бусад гурвын үнэ санал төдий; аль нь ч худалдаанд гараагүй.'))}</p></aside>
      </div>
      <ol className="mt-16 border-t border-ink">
        {CATALOG.map((p, i) => {
          const on = open === i;
          const excluded = EXCLUDE.filter((e) => !p.features[e.k]);
          return (
            <li key={p.id} className="border-b border-rule">
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : i)} className="group grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-baseline gap-3 py-7 text-left md:grid-cols-[60px_1.2fr_1.4fr_auto] md:gap-4">
                <span className="text-[18px] text-seal italic">{['i', 'ii', 'iii', 'iv'][i]}.</span>
                <span className="min-w-0 text-[26px] leading-tight tracking-[-0.01em] break-words sm:text-[30px] md:text-[38px]">{t(lang, p.name)}</span>
                <span className="hidden text-[18px] text-ink-2 italic md:block">{t(lang, DECISION[p.id])}</span>
                <span className="flex items-baseline gap-3 justify-self-end"><span className="text-[22px] sm:text-[28px] md:text-[34px]">{p.priceUsd ? `$${p.priceUsd}` : t(lang, L('Free', 'Үнэгүй'))}</span><motion.span className="ui text-[18px] text-mute" animate={{ rotate: on ? 45 : 0 }} transition={{ duration: 0.2 }} aria-hidden="true">+</motion.span></span>
              </button>
              <AnimatePresence initial={false}>
                {on && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.38, ease: Q }} className="overflow-hidden">
                    <div className="grid gap-8 pb-10 md:grid-cols-[60px_1.2fr_1.4fr_auto] md:gap-4">
                      <span className="hidden md:block" />
                      <div>
                        <p className="text-[18px] text-ink-2 italic md:hidden">{t(lang, DECISION[p.id])}</p>
                        <p className={`tag mt-4 md:mt-0 ${p.status === 'available' ? 't-verified' : 't-unchecked'}`}>{p.status === 'available' ? t(lang, L('Available today', 'Өнөөдөр боломжтой')) : t(lang, L('Proposed · not on sale', 'Санал · худалдаагүй'))}</p>
                        <p className="ui mt-3 text-[13px] text-mute">{p.kind === 'subscription' ? t(lang, L('per project, per month', 'төсөл тутам, сар бүр')) : p.kind === 'one_time' ? t(lang, L('per inspection', 'нэг шалгалт')) : t(lang, L('one public site', 'нэг нийтийн сайт'))} · {p.limits.pages} {t(lang, L('pages', 'хуудас'))} · {p.limits.retests} {t(lang, L('retests', 'дахин шалгалт'))} · {p.limits.evidenceDays} {t(lang, L('days of evidence', 'хоног нотолгоо'))}</p>
                      </div>
                      <div>
                        <p className="smallcaps">{t(lang, L('Included', 'Багтсан'))}</p>
                        <ul className="mt-3 space-y-2 text-[16.5px] leading-snug">{p.includes.map((x, k) => <motion.li key={k} className="flex gap-3" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * k }}><span className="t-verified">✓</span>{t(lang, x)}</motion.li>)}</ul>
                        {excluded.length > 0 && <><p className="smallcaps mt-6">{t(lang, L('Not included', 'Ороогүй'))}</p><p className="mt-2 text-[15.5px] text-mute">{excluded.map((e) => t(lang, e.l)).join(' · ')}</p></>}
                      </div>
                      <div className="md:justify-self-end">{p.status === 'available' ? <a href={href(lang, '/app/new')} className="btn btn-ink">{t(lang, L('Begin free', 'Үнэгүй эхлэх'))}</a> : <span className="btn btn-rule cursor-not-allowed opacity-50" aria-disabled="true">{t(lang, L('Not on sale yet', 'Худалдаанд гараагүй'))}</span>}</div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ol>
      <p className="ui mt-8 text-[12px] text-mute">{t(lang, L(`Catalog ${CATALOG_VERSION}. Prices in US dollars; taxes, if any, appear at checkout once payment opens.`, `Каталог ${CATALOG_VERSION}. Үнэ ам.доллараар; татвар байвал төлбөр нээгдэх үед харагдана.`))}</p>
    </section>
  );
}
