import { useRef, useState } from 'react';
import { AnimatePresence, motion, useScroll, useSpring } from 'motion/react';
import { CONTRACT, HERO, RUNS, V1, V2, delta, evidenceSrc, finding, reason, req, verdict, type Lang, type Verdict, fmtDate } from '../shared/data';
import { L, href, t, useSection, type Route } from '../shared/router';
import { useSequence } from '../shared/hooks';
import { Seal } from './Seal';

const Q = [0.22, 1, 0.36, 1] as const;
const WORD: Record<Verdict, ReturnType<typeof L>> = { verified: L('VERIFIED', 'БАТАЛГААЖСАН'), failed: L('NOT ACCEPTED', 'ХҮЛЭЭН АВАХГҮЙ'), unchecked: L('NOT CHECKED', 'ШАЛГААГҮЙ') };
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };

function Print({ src, alt, caption, className = '' }: { src: string; alt: string; caption: string; className?: string }) {
  return (
    <figure className={`sheet p-3 pb-2 ${className}`}>
      <div className="relative aspect-[4/3] overflow-hidden bg-white ring-1 ring-rule"><img src={src} alt={alt} className="absolute inset-0 h-full w-full origin-top-left scale-[2.15] object-cover object-left-top" /></div>
      <figcaption className="ui mt-2 flex justify-between text-[11.5px] text-mute"><span>{caption}</span><span className="italic" style={{ fontFamily: 'var(--font-serif)' }}>Example Dental</span></figcaption>
    </figure>
  );
}

function Hero({ lang }: { lang: Lang }) {
  const seq = useSequence([700, 650, 700, 1400]);
  const s = seq.step;
  const [ver, setVer] = useState<'v1' | 'v2'>('v1');
  const run = RUNS[ver]; const v = verdict(req(run, HERO.id).status);
  const ev = ver === 'v1' ? HERO.v1Evidence : HERO.v2Evidence;
  const clause = CONTRACT.find((c) => c.req === HERO.id)!;
  const note = ver === 'v1'
    ? L(`${fmtDate(V1.generatedAt, 'en')} — signed in as a Patient, the staff dashboard opened. Twice. Exhibit E10.`, `${fmtDate(V1.generatedAt, 'mn')} — Patient-ээр нэвтрэхэд ажилтны самбар нээгдсэн. Хоёр удаа. E10 нотолгоо.`)
    : L(`${fmtDate(V2.generatedAt, 'en')} — after the fix: “Access denied”. Exhibit E9.`, `${fmtDate(V2.generatedAt, 'mn')} — зассаны дараа: «Access denied». E9 нотолгоо.`);
  return (
    <section className="mx-auto max-w-[1280px] px-5 pt-12 md:px-10 md:pt-20" aria-labelledby="c-h">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-14 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-6 lg:pt-6">
          <motion.p className="smallcaps" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}>{t(lang, L('For owners about to accept commissioned software', 'Захиалсан програмаа хүлээн авах гэж буй эзэдэд'))}</motion.p>
          <h1 id="c-h" className="display mt-6">
            <motion.span className="block" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, ease: Q }}>{t(lang, L('Sign the acceptance', 'Хүлээн авалтад'))}</motion.span>
            <motion.span className="block" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.9, ease: Q }}>{t(lang, L('only with', 'зөвхөн'))} <em className="text-seal" style={{ fontWeight: 340 }}>{t(lang, L('evidence.', 'нотолгоотой'))}</em>{lang === 'mn' ? ' гарын үсэг зур.' : ''}</motion.span>
          </h1>
          <motion.p className="prose-c mt-8 max-w-[34ch] md:max-w-[40ch]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3, duration: 0.8 }}>
            {t(lang, L('Tengvori holds the delivered software to what your contract promised, and hands you each result with the screen that proves it — including what it could not check.', 'Tengvori хүлээлгэн өгсөн програмыг гэрээнд амласан зүйлтэй нь тулгаж, үр дүн бүрийг баталсан дэлгэцтэй нь — шалгаж чадаагүй зүйлээ ч мөн — танд өгнө.'))}
          </motion.p>
          <motion.div className="mt-9 flex flex-wrap items-center gap-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.45 }}>
            <a href={href(lang, '/app/new')} className="btn btn-ink">{t(lang, L('Begin with a free check', 'Үнэгүй шалгалтаас эхлэх'))}</a>
            <a href={href(lang, '/app/report')} className="btn btn-rule">{t(lang, L('Read the sample dossier', 'Жишээ хавтсыг унших'))}</a>
          </motion.div>
          <div className="mt-12 border-t border-rule pt-5">
            <p className="smallcaps">{t(lang, L('The sample, in two versions', 'Жишээ — хоёр хувилбараар'))}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>
              {(['v1', 'v2'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={ver === k} onClick={() => { setVer(k); if (s < 3) seq.go(3); }} className={`group flex items-baseline gap-2 text-left text-[19px] transition-colors ${ver === k ? 'text-ink' : 'text-mute hover:text-ink-2'}`}>
                  <span className={`italic ${ver === k ? 'text-seal' : ''}`}>{k === 'v1' ? 'i.' : 'ii.'}</span>
                  <span className={ver === k ? 'underline decoration-seal decoration-1 underline-offset-[6px]' : ''}>{k === 'v1' ? t(lang, L('As delivered', 'Хүлээлгэсэн')) : t(lang, L('After the fix', 'Зассаны дараа'))}</span>
                </button>
              ))}
              <button type="button" onClick={seq.replay} className="ui ml-auto text-[12.5px] text-mute link-u">{t(lang, L('Replay', 'Дахин үзэх'))} ↺</button>
            </div>
          </div>
        </div>

        <div ref={seq.ref} className="relative min-h-[540px] sm:min-h-[600px] lg:col-span-6" aria-label={t(lang, L('A fictional contract with its tested clause, the evidence and the seal', 'Шалгагдсан заалттай зохиомол гэрээ, нотолгоо ба тамга'))} role="img">
          {/* the contract */}
          <motion.div className="sheet absolute top-0 left-0 w-[78%] p-[6%] sm:w-[66%]" style={{ rotate: -1.2 }} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, ease: Q }}>
            <p className="smallcaps !text-[10px]">{t(lang, L('Statement of work · fictional', 'Ажлын даалгавар · зохиомол'))}</p>
            <p className="mt-3 text-[22px] leading-tight">Example Dental</p>
            <ol className="mt-5 space-y-3.5">
              {CONTRACT.map((c) => {
                const hot = c.req === HERO.id;
                return (
                  <li key={c.n} className="grid grid-cols-[22px_1fr] text-[14.5px] leading-snug">
                    <span className="text-mute italic">{c.n}.</span>
                    <span className="relative">{t(lang, c.text)}
                      {hot && <motion.svg className="pointer-events-none absolute -bottom-1.5 left-0 h-3 w-full overflow-visible" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><motion.path d="M0 4 C 20 1, 40 6, 60 3 S 90 2, 100 4" fill="none" stroke="var(--color-seal)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" initial={{ pathLength: 0 }} animate={{ pathLength: s >= 1 ? 1 : 0 }} transition={{ duration: 0.6, ease: Q }} /></motion.svg>}
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="mt-8 grid grid-cols-2 gap-6 text-[12px] text-mute"><div className="border-t border-rule-2 pt-1.5 italic">{t(lang, L('Accepted by', 'Хүлээн авсан'))}</div><div className="border-t border-rule-2 pt-1.5 italic">{t(lang, L('Date', 'Огноо'))}</div></div>
          </motion.div>

          {/* margin note with a hairline leader */}
          <AnimatePresence mode="wait">
            {s >= 2 && (
              <motion.div key={ver} className="absolute top-[47%] left-[6%] w-[44%] sm:top-[60%] sm:left-[4%] sm:w-[38%]" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: Q }}>
                <p className="text-[16.5px] leading-snug text-seal italic">{t(lang, note)}</p>
                <p className="ui mt-2 text-[11.5px] text-mute">{t(lang, L('Clause', 'Заалт'))} {clause.n} · {HERO.id}</p>
              </motion.div>
            )}
          </AnimatePresence>

          {/* the exhibit */}
          <div className="absolute top-[36%] right-0 w-[52%] sm:top-[30%] sm:w-[46%]">
            <AnimatePresence mode="popLayout">
              {s >= 0 && (
                <motion.div key={ev} initial={{ opacity: 0, y: -30, rotate: 6 }} animate={{ opacity: 1, y: 0, rotate: 2.2 }} exit={{ opacity: 0, x: 40, rotate: 9 }} transition={{ type: 'spring', stiffness: 160, damping: 20 }}>
                  <Print src={evidenceSrc(run, ev)} alt={ver === 'v1' ? t(lang, L('Exhibit E10: the staff bookings dashboard, opened while signed in as a Patient', 'E10: Patient-ээр нэвтэрсэн үед нээгдсэн ажилтны захиалгын самбар')) : t(lang, L('Exhibit E9: Access denied', 'E9: Access denied'))} caption={`${t(lang, L('Exhibit', 'Нотолгоо'))} ${ev}`} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* the seal */}
          <div className="absolute right-[2%] bottom-[0%] sm:top-[56%] sm:right-auto sm:bottom-auto sm:left-[44%]">
            {s >= 3 && <Seal key={ver} verdict={v} word={t(lang, WORD[v])} ring={`TENGVORI · EXAMPLE DENTAL · ${ver.toUpperCase()}`} size={156} />}
          </div>
        </div>
      </div>
      <p className="ui mt-10 max-w-[80ch] text-[12.5px] leading-relaxed text-mute">{t(lang, L('The contract excerpt is fictional and written for this page. The verdicts, dates and exhibits come from a real run of the Tengvori engine against Example Dental, a fictional app built for testing.', 'Гэрээний хэсэг зохиомол бөгөөд энэ хуудсанд зориулж бичсэн. Шийдвэр, огноо, нотолгоо нь туршилтад зориулсан зохиомол Example Dental аппад Tengvori хөдөлгүүрийг жинхэнээр ажиллуулсны үр дүн.'))}</p>
    </section>
  );
}

/* II — three questions before you sign */
function Questions({ lang }: { lang: Lang }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 70%', 'end 60%'] });
  const prog = useSpring(scrollYProgress, { stiffness: 120, damping: 30 });
  const unchecked = V1.requirements.filter((r) => verdict(r.status) === 'unchecked');
  const fixed = V1.requirements.filter((r) => delta(r.id) === 'fixed').length;
  const items = [
    { n: 'I', q: L('Does it do what was promised?', 'Амласан зүйлээ хийж байна уу?'), a: L('Each promise becomes a requirement with its source. Each requirement gets a verdict and the screen behind it, so you can disagree with a result by looking at it — not by trusting it.', 'Амлалт бүр эх сурвалжтайгаа шаардлага болно. Шаардлага бүр шийдвэр ба түүний ард байгаа дэлгэцтэй тул үр дүнд итгэх биш, харж байж санал зөрөлдөж болно.'),
      note: <><p className="text-[44px] leading-none">{V1.counts.verified}<span className="text-mute"> / {V1.counts.total}</span></p><p className="ui mt-2 text-[13px] text-mute">{t(lang, L(`verified in version 1 — ${V1.counts.failed} failed, ${V1.counts.notVerified} not checked`, `1-р хувилбарт баталгаажсан — ${V1.counts.failed} хангаагүй, ${V1.counts.notVerified} шалгаагүй`))}</p></> },
    { n: 'II', q: L('What could not be checked?', 'Юуг шалгаж чадаагүй вэ?'), a: L('An inspection that hides its gaps is worse than none. What lacked access or needs a person stays on the page, in its own colour, and is never counted as passed.', 'Цоорхойгоо нуудаг шалгалт байхгүйгээс ч муу. Хандалт дутсан эсвэл хүн шаардлагатай зүйл хуудсан дээрээ өөрийн өнгөөр үлдэж, хэзээ ч тэнцсэнд тооцогдохгүй.'),
      note: <ul className="space-y-2.5">{unchecked.map((r) => <li key={r.id} className="text-[15px] leading-snug"><span className="t-unchecked">◌</span> {t(lang, r.statement)}<span className="ui block text-[11.5px] text-mute">{reason(r, lang)}</span></li>)}</ul> },
    { n: 'III', q: L('Was it actually fixed?', 'Үнэхээр засагдсан уу?'), a: L('After the developer’s fix the same checks run again. You see which failures are gone and which remain, side by side, before the final invoice is paid.', 'Хөгжүүлэгч зассаны дараа ижил шалгалтууд дахин ажиллана. Аль алдаа арилж, аль нь үлдсэнийг эцсийн төлбөрөөс өмнө зэрэгцүүлж харна.'),
      note: <><p className="text-[44px] leading-none">{V1.counts.failed} <span className="text-mute">→</span> {V2.counts.failed}</p><p className="ui mt-2 text-[13px] text-mute">{t(lang, L(`failing requirements, before and after — ${fixed} fixed`, `хангаагүй шаардлага, өмнө ба дараа — ${fixed} засагдсан`))}</p></> },
  ];
  return (
    <section id="questions" className="mx-auto mt-28 max-w-[1280px] scroll-mt-10 px-5 md:mt-40 md:px-10" aria-labelledby="q-h">
      <div className="dbl" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 pt-6 md:grid-cols-12"><p className="smallcaps md:col-span-3">I</p><h2 id="q-h" className="headline md:col-span-9">{t(lang, L('Three questions to answer before you sign.', 'Гарын үсэг зурахаас өмнө хариулах гурван асуулт.'))}</h2></div>
      <div ref={ref} className="relative mt-16">
        <div className="absolute top-0 bottom-0 left-0 hidden w-px bg-rule md:block" aria-hidden="true"><motion.div className="h-full w-px origin-top bg-seal" style={{ scaleY: prog }} /></div>
        {items.map((it, i) => (
          <motion.article key={it.n} className="grid grid-cols-[minmax(0,1fr)] gap-8 border-b border-rule py-12 md:grid-cols-12 md:pl-10" initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-15%' }} transition={{ duration: 0.7, ease: Q }}>
            <p className="text-[64px] leading-none text-seal italic md:col-span-2" style={{ fontWeight: 300 }}>{it.n}</p>
            <div className="md:col-span-6"><h3 className="text-[30px] leading-tight tracking-[-0.01em]">{t(lang, it.q)}</h3><p className="prose-c mt-4">{t(lang, it.a)}</p></div>
            <motion.aside className="sheet self-start p-6 md:col-span-4" initial={{ opacity: 0, x: 20, rotate: 0 }} whileInView={{ opacity: 1, x: 0, rotate: i % 2 ? 0.8 : -0.8 }} viewport={{ once: true, margin: '-15%' }} transition={{ delay: 0.15, duration: 0.7, ease: Q }}>
              <p className="smallcaps mb-3">{t(lang, L('From the sample', 'Жишээнээс'))}</p>{it.note}
            </motion.aside>
          </motion.article>
        ))}
      </div>
    </section>
  );
}

/* III — the dossier: exhibits you turn like pages */
function Dossier({ lang }: { lang: Lang }) {
  const api = finding(V1, 'F-API-a5fed1-c')!;
  const layout = finding(V1, 'W-LAYOUT-/pricing-phone')!;
  const exhibits = [
    { id: 'E10', ver: 'v1', v: 'failed' as Verdict, title: t(lang, req(V1, HERO.id).statement), img: evidenceSrc(V1, 'E10'), text: t(lang, L('Signed in as the Patient test account, /admin opened with “Delete all bookings”. Reproduced on a second attempt.', 'Patient тест бүртгэлээр нэвтэрхэд /admin «Delete all bookings»-той нээгдсэн. Хоёр дахь оролдлогоор давтагдсан.')) },
    { id: 'E9', ver: 'v2', v: 'verified' as Verdict, title: t(lang, req(V2, HERO.id).statement), img: evidenceSrc(V2, 'E9'), text: t(lang, L('The same steps after the fix: the page answers “Access denied — this page is for clinic staff.”', 'Зассаны дараа ижил алхам: хуудас «Access denied — this page is for clinic staff» гэж хариулсан.')) },
    { id: 'API', ver: 'v1', v: 'failed' as Verdict, title: t(lang, api.title), img: null, text: `${t(lang, L('Expected', 'Хүлээсэн'))}: ${t(lang, api.expected)}. ${t(lang, L('Observed', 'Ажигласан'))}: ${t(lang, api.observed)}. ${t(lang, L('Request sent without any credentials.', 'Нэвтрэх мэдээлэлгүй илгээсэн хүсэлт.'))}` },
    { id: 'E3', ver: 'v1 · v2', v: 'failed' as Verdict, title: t(lang, layout.title), img: evidenceSrc(V2, 'E3'), text: `${t(lang, layout.expected)}. ${t(lang, layout.observed)}. ${t(lang, L('Still failing after the fix.', 'Зассаны дараа ч хангаагүй хэвээр.'))}` },
    { id: '—', ver: 'v1 · v2', v: 'unchecked' as Verdict, title: t(lang, req(V1, 'R-sow001').statement), img: null, text: t(lang, L('From the statement of work, section 2. No approved check covers it, so it remains open in the dossier and is not counted as passed.', 'Ажлын даалгаврын 2-р хэсгээс. Батлагдсан шалгалт хамраагүй тул хавтсанд нээлттэй үлдэж, тэнцсэнд тооцогдохгүй.')) },
  ];
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const go = (n: number) => { if (n < 0 || n >= exhibits.length) return; setDir(n > i ? 1 : -1); setI(n); };
  const x = exhibits[i];
  return (
    <section id="dossier" className="mx-auto mt-28 max-w-[1280px] scroll-mt-10 px-5 md:mt-40 md:px-10" aria-labelledby="d-h">
      <div className="dbl" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 pt-6 md:grid-cols-12"><p className="smallcaps md:col-span-3">II</p><div className="md:col-span-9"><h2 id="d-h" className="headline">{t(lang, L('The dossier you keep.', 'Таны хадгалах хавтас.'))}</h2><p className="prose-c mt-4 max-w-[52ch]">{t(lang, L('Every inspection ends as a dossier: the decision on the left, the exhibits on the right. Turn the pages of the sample.', 'Шалгалт бүр хавтсаар төгсөнө: зүүн талд шийдвэр, баруун талд нотолгоо. Жишээний хуудсыг эргүүлж үз.'))}</p></div></div>
      <div className="mt-12 grid overflow-hidden rounded-[4px] bg-paper-2 p-2 shadow-[inset_0_0_0_1px_var(--color-rule)] md:grid-cols-2 md:p-3" style={{ perspective: 1800 }}>
        <div className="sheet flex flex-col p-7 md:p-10">
          <p className="smallcaps">{t(lang, L('Decision', 'Шийдвэр'))} · Example Dental</p>
          <p className="mt-4 text-[30px] leading-tight">{t(lang, L('Action required before acceptance.', 'Хүлээн авахаас өмнө засвар шаардлагатай.'))}</p>
          <dl className="ui mt-8 grid grid-cols-3 gap-4 border-t border-rule pt-5 text-[13px]">
            <div><dt className="text-mute">v1</dt><dd className="mt-1 text-[15px]"><span className="t-failed">{V1.counts.failed}</span> / {V1.counts.total} {t(lang, L('failed', 'хангаагүй'))}</dd></div>
            <div><dt className="text-mute">v2</dt><dd className="mt-1 text-[15px]"><span className="t-failed">{V2.counts.failed}</span> / {V2.counts.total} {t(lang, L('failed', 'хангаагүй'))}</dd></div>
            <div><dt className="text-mute">{t(lang, L('Open', 'Нээлттэй'))}</dt><dd className="mt-1 text-[15px]"><span className="t-unchecked">{V2.counts.notVerified}</span> {t(lang, L('not checked', 'шалгаагүй'))}</dd></div>
          </dl>
          <ol className="mt-8 space-y-1 border-t border-rule pt-4">
            {exhibits.map((e, k) => (
              <li key={k}><button type="button" onClick={() => go(k)} aria-current={k === i ? 'true' : undefined} className={`flex w-full items-baseline gap-3 py-1.5 text-left text-[15.5px] transition-colors ${k === i ? 'text-ink' : 'text-mute hover:text-ink-2'}`}><span className="w-8 italic text-seal">{['i', 'ii', 'iii', 'iv', 'v'][k]}.</span><span className="flex-1 truncate">{e.title}</span><span className={`tag t-${e.v}`}>{t(lang, VT[e.v])}</span></button></li>
            ))}
          </ol>
        </div>
        <div className="relative min-h-[520px]" style={{ transformStyle: 'preserve-3d' }}>
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.article key={i} custom={dir} className="sheet absolute inset-0 flex flex-col p-7 md:p-10" style={{ transformOrigin: 'left center', backfaceVisibility: 'hidden' }}
              variants={{ enter: (d: number) => ({ rotateY: d > 0 ? 70 : -20, opacity: 0 }), center: { rotateY: 0, opacity: 1 }, exit: (d: number) => ({ rotateY: d > 0 ? -70 : 30, opacity: 0 }) }}
              initial="enter" animate="center" exit="exit" transition={{ duration: 0.42, ease: Q }}
              drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={0.15} onDragEnd={(_, inf) => { if (inf.offset.x < -70) go(i + 1); if (inf.offset.x > 70) go(i - 1); }}>
              <div className="flex items-baseline justify-between"><p className="smallcaps">{t(lang, L('Exhibit', 'Нотолгоо'))} {x.id} · {x.ver}</p><p className="ui text-[12px] text-mute">{i + 1} / {exhibits.length}</p></div>
              <h3 className="mt-4 text-[24px] leading-snug">{x.title}</h3>
              {x.img ? <div className="relative mt-6 aspect-[16/9] overflow-hidden bg-white ring-1 ring-rule"><img src={x.img} alt={`${x.id}: ${x.title}`} className="pointer-events-none absolute inset-0 h-full w-full origin-top-left scale-[2] object-cover object-left-top" draggable={false} /></div>
                : <div className="mt-6 flex aspect-[16/9] items-center justify-center border border-dashed border-rule-2 bg-paper/50 p-6 text-center ui text-[13px] text-mute">{x.id === 'API' ? 'GET /api/bookings → HTTP 200' : t(lang, L('No exhibit: not checked', 'Нотолгоогүй: шалгаагүй'))}</div>}
              <p className="mt-5 text-[16.5px] leading-relaxed text-ink-2">{x.text}</p>
              <div className="mt-auto flex items-center justify-between pt-6">
                <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="ui text-[13.5px] link-u disabled:opacity-30">← {t(lang, L('Previous', 'Өмнөх'))}</button>
                <Seal verdict={x.v} word={t(lang, WORD[x.v])} ring={`EXHIBIT ${x.id} · ${x.ver.toUpperCase()}`} size={74} press={false} rotate={-6} />
                <button type="button" onClick={() => go(i + 1)} disabled={i === exhibits.length - 1} className="ui text-[13.5px] link-u disabled:opacity-30">{t(lang, L('Next', 'Дараах'))} →</button>
              </div>
            </motion.article>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

/* IV — verdicts, defined */
function Verdicts({ lang }: { lang: Lang }) {
  const defs: [Verdict, ReturnType<typeof L>][] = [
    ['verified', L('The check ran as approved and the software did what the requirement says. The screen is kept.', 'Шалгалт батлагдсанаар ажиллаж, програм шаардлагад бичсэнийг хийсэн. Дэлгэцийг хадгална.')],
    ['failed', L('It did not, on two attempts. You get the steps, what was expected and what was observed.', 'Хоёр оролдлогоор хийгээгүй. Алхам, хүлээсэн ба ажигласныг авна.')],
    ['unchecked', L('There was no approved way to check it, or it needs a person. It stays open and is never a pass.', 'Шалгах батлагдсан арга байгаагүй эсвэл хүн шаардлагатай. Нээлттэй үлдэж, хэзээ ч тэнцэхгүй.')],
  ];
  return (
    <section className="mx-auto mt-28 max-w-[1280px] px-5 md:mt-40 md:px-10" aria-labelledby="v-h">
      <div className="dbl" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 pt-6 md:grid-cols-12"><p className="smallcaps md:col-span-3">III</p><h2 id="v-h" className="headline md:col-span-9">{t(lang, L('Three words, used precisely.', 'Гурван үг — нарийн утгаараа.'))}</h2></div>
      <div className="mt-14 grid gap-12 md:grid-cols-3">
        {defs.map(([v, d], i) => (
          <motion.div key={v} initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-10%' }} transition={{ delay: i * 0.12, duration: 0.6, ease: Q }}>
            <Seal verdict={v} word={t(lang, WORD[v])} ring={`TENGVORI · ${t(lang, VT[v]).toUpperCase()}`} size={132} press={false} rotate={[-6, 4, -2][i]} />
            <h3 className={`mt-6 text-[28px] t-${v}`}>{t(lang, VT[v])}</h3>
            <p className="prose-c mt-3 !text-[17px]">{t(lang, d)}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

export function Home({ route }: { route: Route }) {
  const { lang } = route;
  useSection(route.section);
  return (
    <>
      <Hero lang={lang} />
      <Questions lang={lang} />
      <Dossier lang={lang} />
      <Verdicts lang={lang} />
      <section className="mx-auto mt-32 max-w-[980px] px-5 text-center md:mt-44">
        <p className="text-[clamp(30px,4.4vw,60px)] leading-[1.1] tracking-[-0.015em]" style={{ fontWeight: 360 }}>“{t(lang, L('Not checked is never counted as passed.', 'Шалгаагүй зүйлийг хэзээ ч тэнцсэнд тооцохгүй.'))}”</p>
        <p className="smallcaps mt-6">{t(lang, L('The rule every report follows', 'Тайлан бүрийн мөрддөг дүрэм'))}</p>
        <div className="mt-10 flex flex-wrap justify-center gap-3"><a href={href(lang, '/app/new')} className="btn btn-ink">{t(lang, L('Begin with a free check', 'Үнэгүй шалгалтаас эхлэх'))}</a><a href={href(lang, '/pricing')} className="btn btn-rule">{t(lang, L('See the inspections', 'Шалгалтуудыг харах'))}</a></div>
      </section>
    </>
  );
}
