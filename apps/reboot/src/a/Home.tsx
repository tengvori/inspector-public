import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useMotionValueEvent, useScroll, useSpring } from 'motion/react';
import { HERO, V1, V2, areaName, delta, evidenceSrc, reason, req, stateLabel, verdict, type Lang, type Requirement } from '../shared/data';
import { L, href, t, useSection, type Route } from '../shared/router';
import { useMedia } from '../shared/hooks';
import { Hero } from './Hero';

const E = [0.25, 1, 0.5, 1] as const;
const VT = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };

function Head({ id, kicker, title, lead, lang }: { id: string; kicker: string; title: string; lead?: string; lang: Lang }) {
  return (
    <div className="max-w-[760px]" lang={lang}>
      <motion.p className="lbl flex items-center gap-2" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }}><span className="inline-block h-px w-6 bg-trace" />{kicker}</motion.p>
      <h2 id={id} className="h-section mt-4">{title}</h2>
      {lead && <p className="mt-5 max-w-[60ch] text-[17px] leading-relaxed text-fg-2">{lead}</p>}
    </div>
  );
}

/* 1 — the trace, told by scrolling (the page scrolls normally; only the sticky diagram follows) */
function TraceStory({ lang }: { lang: Lang }) {
  const wrap = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: wrap, offset: ['start 60%', 'end 70%'] });
  const fill = useSpring(scrollYProgress, { stiffness: 140, damping: 30, restDelta: 0.001 });
  const [active, setActive] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setActive(Math.min(3, Math.max(0, Math.floor(v * 4.2)))));
  const desktop = useMedia('(min-width: 1024px)');
  const r = req(V1, HERO.id);
  const steps = [
    { k: L('Requirement', 'Шаардлага'), title: L('A promise you can point to', 'Зааж болох амлалт'), body: L('Requirements come from your contract, your notes or a short form. Each one keeps its source, so a result always leads back to the sentence it tests.', 'Шаардлага гэрээ, тэмдэглэл эсвэл богино маягтаас гарна. Бүр нь эх сурвалжаа хадгалдаг тул үр дүн бүр шалгасан өгүүлбэр рүүгээ буцаж холбогдоно.') },
    { k: L('Check plan', 'Шалгах төлөвлөгөө'), title: L('A plan you approve first', 'Эхлээд таны батлах төлөвлөгөө'), body: L('Before anything runs you see which role signs in, which pages open and what counts as a pass. Nothing is pressed that changes data on a live system.', 'Юу ч ажиллахаас өмнө аль эрхээр нэвтрэх, ямар хуудас нээх, юуг тэнцсэнд тооцохыг харна. Бодит систем дээр өгөгдөл өөрчлөх юу ч дарахгүй.') },
    { k: L('Evidence', 'Нотолгоо'), title: L('A screen for every result', 'Үр дүн бүрт дэлгэц'), body: L('A failure is repeated before it is reported, and the screen that proves it is kept. In the sample, the staff dashboard opened for a Patient on both attempts.', 'Алдааг мэдээлэхээсээ өмнө давтан шалгаж, баталсан дэлгэцийг хадгална. Жишээнд Patient-д ажилтны самбар хоёр оролдлогод хоёуланд нь нээгдсэн.') },
    { k: L('Decision', 'Шийдвэр'), title: L('A decision, not a score', 'Оноо биш, шийдвэр'), body: L('The report says whether to accept, what must be fixed and what was not checked. Unchecked is never counted as passed.', 'Тайлан хүлээж авах эсэх, юуг засах, юуг шалгаагүйг хэлнэ. Шалгаагүйг хэзээ ч тэнцсэнд тооцохгүй.') },
  ];
  const art = [
    <div key="0" className="rounded-xl border border-line-2 bg-panel p-6">
      <div className="flex items-center justify-between"><span className="font-mono text-[12px] text-trace">{HERO.id}</span><span className="chip v-failed">{t(lang, L('critical', 'чухал'))}</span></div>
      <p className="mt-4 text-[22px] leading-snug font-medium tracking-[-0.02em]">{t(lang, r.statement)}</p>
      <p className="mt-4 font-mono text-[12px] text-mute">{t(lang, L('source · access plan · role Patient', 'эх сурвалж · хандалтын төлөвлөгөө · Patient эрх'))}</p>
    </div>,
    <div key="1" className="rounded-xl border border-line-2 bg-panel p-6 font-mono text-[13px]">
      {[[L('sign in', 'нэвтрэх'), 'Patient · /login'], [L('open', 'нээх'), '/admin'], [L('expect', 'хүлээх'), t(lang, L('access refused', 'хандалт хориглогдоно'))], [L('mode', 'горим'), t(lang, L('read-only', 'зөвхөн унших'))], [L('on failure', 'алдаа гарвал'), t(lang, L('repeat once', 'нэг удаа давтах'))]].map(([k, v], i) => (
        <div key={i} className="flex justify-between border-b border-line py-2.5 last:border-0"><span className="text-mute">{t(lang, k as never)}</span><span className="text-fg">{v as string}</span></div>
      ))}
    </div>,
    <div key="2" className="overflow-hidden rounded-xl border border-line-2 bg-panel">
      <div className="relative aspect-[16/7] bg-white"><img src={evidenceSrc(V1, 'E10')} alt={t(lang, L('Evidence E10: the staff bookings dashboard opened for the Patient account', 'E10 нотолгоо: Patient бүртгэлд ажилтны захиалгын самбар нээгдсэн'))} className="shot absolute inset-0" loading="lazy" /><div className="absolute rounded-[3px] border-2 border-fail" style={{ left: '1%', top: '30%', width: '30%', height: '46%' }} /></div>
      <div className="flex justify-between p-4 font-mono text-[12px]"><span className="text-trace">E10 · E11</span><span className="text-fail">HTTP 200 · {t(lang, L('2 of 2 attempts', '2 оролдлогоос 2'))}</span></div>
    </div>,
    <div key="3" className="rounded-xl border border-line-2 bg-panel p-6">
      <p className="lbl">{t(lang, L('Decision · version 1', 'Шийдвэр · 1-р хувилбар'))}</p>
      <p className="mt-3 text-[24px] font-semibold tracking-[-0.02em] text-fail">{t(lang, L('Action required before acceptance', 'Хүлээн авахаас өмнө засвар шаардлагатай'))}</p>
      <div className="mt-5 grid grid-cols-3 gap-3 text-[13px]">
        {[[V1.counts.verified, VT.verified, 'text-pass'], [V1.counts.failed, VT.failed, 'text-fail'], [V1.counts.notVerified, VT.unchecked, 'text-wait']].map(([n, l, c], i) => <div key={i}><span className={`block text-[30px] font-semibold tabular-nums ${c}`}>{n as number}</span><span className="text-mute">{t(lang, l as never)}</span></div>)}
      </div>
    </div>,
  ];
  return (
    <section id="trace" className="border-t border-line py-24 md:py-32" aria-labelledby="trace-h">
      <div className="mx-auto max-w-[1320px] px-5 md:px-8">
        <Head id="trace-h" lang={lang} kicker={t(lang, L('How it works', 'Хэрхэн ажилладаг'))} title={t(lang, L('One line from the promise to the proof.', 'Амлалтаас нотолгоо хүртэл нэг шугам.'))} />
        <div ref={wrap} className="mt-16 grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[1fr_1fr] lg:gap-20">
          <ol className="relative space-y-16 lg:space-y-[24vh] lg:py-[6vh]">
            <div className="absolute top-2 bottom-2 left-[7px] w-px bg-line-2" aria-hidden="true" />
            <motion.div className="absolute top-2 bottom-2 left-[7px] w-px origin-top bg-trace" style={{ scaleY: fill }} aria-hidden="true" />
            {steps.map((s, i) => (
              <li key={i} className="relative pl-10">
                <span className={`absolute top-1.5 left-0 h-[15px] w-[15px] rounded-[3px] border transition-colors duration-300 ${active >= i ? 'border-trace bg-trace' : 'border-line-2 bg-ink'}`} aria-hidden="true" />
                <p className="lbl">{String(i + 1).padStart(2, '0')} · {t(lang, s.k)}</p>
                <h3 className={`mt-3 text-[26px] font-semibold tracking-[-0.025em] transition-colors duration-300 ${active === i || !desktop ? 'text-fg' : 'text-mute'}`}>{t(lang, s.title)}</h3>
                <p className="mt-3 max-w-[48ch] text-[16px] leading-relaxed text-fg-2">{t(lang, s.body)}</p>
                {!desktop && <div className="mt-6">{art[i]}</div>}
              </li>
            ))}
          </ol>
          {desktop && (
            <div className="relative">
              <div className="sticky top-[22vh]">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={active} initial={{ opacity: 0, y: 24, filter: 'blur(0px)' }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }} transition={{ duration: 0.32, ease: E }}>{art[active]}</motion.div>
                </AnimatePresence>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* 2 — every requirement, v1 → v2 */
function Retest({ lang }: { lang: Lang }) {
  const [ver, setVer] = useState<'v1' | 'v2'>('v1');
  const [sorted, setSorted] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const run = ver === 'v1' ? V1 : V2;
  const rank = { failed: 0, unchecked: 1, verified: 2 } as const;
  const list = useMemo(() => (sorted ? [...run.requirements].sort((a, b) => rank[verdict(a.status)] - rank[verdict(b.status)]) : run.requirements), [run, sorted]);
  const counts = { fixed: V1.requirements.filter((r) => delta(r.id) === 'fixed').length, still: V1.requirements.filter((r) => delta(r.id) === 'still').length };
  const focus: Requirement = req(run, hover ?? HERO.id);
  return (
    <section id="retest" className="border-t border-line py-24 md:py-32" aria-labelledby="retest-h">
      <div className="mx-auto max-w-[1320px] px-5 md:px-8">
        <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
          <Head id="retest-h" lang={lang} kicker={t(lang, L('Retest', 'Дахин шалгалт'))} title={t(lang, L('The fix, measured requirement by requirement.', 'Засварыг шаардлага бүрээр хэмжинэ.'))}
            lead={t(lang, L(`After the developer's fix the same ${V1.counts.total} requirements ran again. ${counts.fixed} were fixed, ${counts.still} still fail, and ${V2.counts.notVerified} could not be checked automatically — shown, never counted as passed.`, `Хөгжүүлэгч зассаны дараа ижил ${V1.counts.total} шаардлагыг дахин ажиллуулсан. ${counts.fixed} нь засагдаж, ${counts.still} нь хангаагүй хэвээр, ${V2.counts.notVerified}-г автоматаар шалгах боломжгүй — харуулна, тэнцсэнд тооцохгүй.`))} />
          <div className="flex items-center gap-3">
            <LayoutGroup id="ver">
              <div className="flex rounded-lg border border-line-2 p-1" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>
                {(['v1', 'v2'] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={ver === v} onClick={() => setVer(v)} className="relative h-9 rounded-md px-4 font-mono text-[12.5px]">
                    {ver === v && <motion.span layoutId="verpill" className="absolute inset-0 rounded-md bg-fg" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                    <span className={`relative ${ver === v ? 'text-ink' : 'text-fg-2'}`}>{v === 'v1' ? t(lang, L('Version 1', '1-р хувилбар')) : t(lang, L('Retest · v2', 'Дахин · v2'))}</span>
                  </button>
                ))}
              </div>
            </LayoutGroup>
            <button type="button" aria-pressed={sorted} onClick={() => setSorted((s) => !s)} className="h-11 rounded-lg border border-line-2 px-3 font-mono text-[12px] text-fg-2 hover:text-fg aria-pressed:border-trace aria-pressed:text-trace">{t(lang, L('Group by verdict', 'Шийдвэрээр бүлэглэх'))}</button>
          </div>
        </div>

        <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[1fr_340px]">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label={t(lang, L('Requirements', 'Шаардлагууд'))}>
            {list.map((q) => {
              const v = verdict(q.status), d = delta(q.id);
              return (
                <motion.li key={q.id} layout transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
                  <button type="button" onMouseEnter={() => setHover(q.id)} onFocus={() => setHover(q.id)}
                    className={`relative flex h-[104px] w-full flex-col justify-between overflow-hidden rounded-lg border p-3 text-left transition-colors duration-300 ${v === 'failed' ? 'border-fail/40 bg-fail/[.07]' : v === 'verified' ? 'border-pass/30 bg-pass/[.06]' : 'border-line-2 bg-panel'} ${hover === q.id ? 'ring-1 ring-trace' : ''}`}
                    >
                    <span className="flex items-center justify-between font-mono text-[10.5px] text-mute"><span className="truncate">{q.id}</span>
                      <AnimatePresence mode="popLayout" initial={false}><motion.span key={v} className={v === 'failed' ? 'text-fail' : v === 'verified' ? 'text-pass' : 'text-wait'} initial={{ rotateX: 90, opacity: 0 }} animate={{ rotateX: 0, opacity: 1 }} exit={{ rotateX: -90, opacity: 0 }} transition={{ duration: 0.28 }}>{v === 'failed' ? '✕' : v === 'verified' ? '✓' : '◌'}</motion.span></AnimatePresence>
                    </span>
                    <span className="line-clamp-2 text-[12.5px] leading-snug text-fg-2">{t(lang, q.statement)}<span className="sr-only"> — {t(lang, VT[v])}</span></span>
                    {ver === 'v2' && d === 'fixed' && <motion.span className="absolute top-0 right-0 rounded-bl-md bg-pass px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-ink" initial={{ y: -20 }} animate={{ y: 0 }} transition={{ delay: 0.25 }}>{t(lang, L('FIXED', 'ЗАСАГДСАН'))}</motion.span>}
                  </button>
                </motion.li>
              );
            })}
          </ul>
          <aside className="rounded-xl border border-line bg-panel p-6 lg:sticky lg:top-24 lg:self-start" aria-live="polite">
            <p className="lbl">{focus.id}</p>
            <p className="mt-3 text-[18px] leading-snug font-medium">{t(lang, focus.statement)}</p>
            <div className="mt-5 space-y-3 text-[13.5px]">
              {(['v1', 'v2'] as const).map((v) => { const s = verdict(req(v === 'v1' ? V1 : V2, focus.id).status); return (
                <div key={v} className="flex items-center justify-between border-t border-line pt-3"><span className="font-mono text-mute">{v}</span><span className={`chip v-${s}`}>{t(lang, VT[s])}</span></div>); })}
            </div>
            <p className="mt-5 text-[13px] leading-relaxed text-mute">{reason(req(run, focus.id), lang)}</p>
          </aside>
        </div>
        <div className="mt-8 flex flex-wrap gap-x-8 gap-y-2 font-mono text-[12.5px] text-fg-2">
          <span><b className="text-pass">{run.counts.verified}</b> {t(lang, L('verified', 'баталгаажсан'))}</span><span><b className="text-fail">{run.counts.failed}</b> {t(lang, L('failed', 'хангаагүй'))}</span><span><b className="text-wait">{run.counts.notVerified}</b> {t(lang, L('not checked', 'шалгаагүй'))}</span>
          <span className="text-mute">{t(lang, L(`${run.checksRun} checks · ${run.pages.inspected} pages`, `${run.checksRun} шалгалт · ${run.pages.inspected} хуудас`))}</span>
        </div>
      </div>
    </section>
  );
}

/* 3 — limits, written as a specification */
function Boundaries({ lang }: { lang: Lang }) {
  const never = [
    ['NO-WRITE', L('Press anything that changes data on a live system', 'Бодит систем дээр өгөгдөл өөрчлөх юу ч дарах')],
    ['NO-GUESS', L('Guess passwords or try to break in', 'Нууц үг таах, эвдэж нэвтрэхийг оролдох')],
    ['NO-CAPTCHA', L('Pass a CAPTCHA or a second sign-in step', 'CAPTCHA эсвэл хоёр дахь баталгаажуулалтыг давах')],
    ['NO-PAY', L('Pay, or send messages to anyone', 'Төлбөр төлөх, хэн нэгэнд мессеж илгээх')],
    ['NO-SCOPE', L('Open sites you have not confirmed you may test', 'Шалгах эрхээ баталгаажуулаагүй сайтыг нээх')],
  ] as const;
  return (
    <section className="border-t border-line py-24 md:py-32" aria-labelledby="never-h">
      <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(0,1fr)] gap-14 px-5 md:px-8 lg:grid-cols-[1fr_1.2fr]">
        <Head id="never-h" lang={lang} kicker={t(lang, L('Boundaries', 'Хязгаар'))} title={t(lang, L('What an inspection will never do.', 'Шалгалт хэзээ ч хийхгүй зүйлс.'))}
          lead={t(lang, L('A buyer should be able to say yes to an inspection without asking the developer for anything risky.', 'Худалдан авагч хөгжүүлэгчээс эрсдэлтэй зүйл гуйхгүйгээр шалгалтыг зөвшөөрч чаддаг байх ёстой.'))} />
        <ul className="divide-y divide-line border-y border-line">
          {never.map(([code, text], i) => (
            <motion.li key={code} className="group grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-3 py-5 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-4" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true, margin: '-10%' }} transition={{ delay: i * 0.06, duration: 0.4 }}>
              <span className="font-mono text-[12px] text-fail/90">{code}</span>
              <span className="relative min-w-0 text-[18px] break-words text-fg-2">{t(lang, text)}
                <motion.span className="absolute top-1/2 left-0 h-px bg-fail/70" initial={{ width: 0 }} whileInView={{ width: '100%' }} viewport={{ once: true, margin: '-10%' }} transition={{ delay: 0.3 + i * 0.08, duration: 0.5, ease: E }} aria-hidden="true" />
              </span>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* 4 — coverage as an instrument, straight from the report */
function Coverage({ lang }: { lang: Lang }) {
  const tone: Record<string, string> = { action_required: 'bg-fail', pending: 'bg-wait', partial: 'bg-trace', not_connected: 'bg-line-2', limited: 'bg-line-2' };
  return (
    <section className="border-t border-line py-24 md:py-32" aria-labelledby="cov-h">
      <div className="mx-auto max-w-[1320px] px-5 md:px-8">
        <Head id="cov-h" lang={lang} kicker={t(lang, L('Coverage', 'Хамрах хүрээ'))} title={t(lang, L('It tells you what it did not see.', 'Юуг хараагүйгээ ч хэлнэ.'))}
          lead={t(lang, L('Coverage from the version 1 sample, as the report states it. Areas without access say so instead of looking clean.', '1-р хувилбарын жишээн дэх хамрах хүрээ — тайланд бичсэнээр. Хандалтгүй хэсгүүд цэвэр мэт харагдахын оронд үүнийгээ хэлнэ.'))} />
        <div className="mt-14 grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-2">
          {V1.coverage.map((c, i) => (
            <motion.div key={c.key} className="flex items-start gap-4 bg-ink p-6" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: (i % 2) * 0.08 }}>
              <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[2px] ${tone[c.state] ?? 'bg-line-2'}`} aria-hidden="true" />
              <div className="min-w-0"><p className="flex flex-wrap items-baseline gap-x-3 text-[16px] font-medium">{areaName(c, lang)}<span className="font-mono text-[11.5px] text-mute uppercase">{stateLabel(c, lang)}</span></p><p className="mt-1.5 text-[14px] leading-relaxed text-mute">{t(lang, c.note)}</p></div>
            </motion.div>
          ))}
        </div>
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
      <TraceStory lang={lang} />
      <Retest lang={lang} />
      <Boundaries lang={lang} />
      <Coverage lang={lang} />
      <section className="border-t border-line">
        <div className="mx-auto flex max-w-[1320px] flex-col items-start justify-between gap-8 px-5 py-20 md:flex-row md:items-center md:px-8">
          <p className="h-section max-w-[18ch]">{t(lang, L('Start with the free website check.', 'Үнэгүй вэбсайтын шалгалтаас эхэл.'))}</p>
          <div className="flex flex-col items-start gap-3">
            <a href={href(lang, '/app/new')} className="btn btn-primary">{t(lang, L('Start a free check', 'Үнэгүй шалгах'))}</a>
            <span className="text-[13px] text-mute">{t(lang, L('Payment is switched off. Paid inspections are proposed, not on sale.', 'Төлбөр унтраалттай. Төлбөртэй шалгалтууд санал төдий, худалдаанд гараагүй.'))}</span>
          </div>
        </div>
      </section>
    </>
  );
}
