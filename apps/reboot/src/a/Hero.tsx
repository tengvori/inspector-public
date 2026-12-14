// Direction A hero: one coordinated sequence that shows how a promise becomes proof. Every product fact is from the
// synthetic run (Example Dental v1 → v2); the contract wording is a fictional excerpt and says so.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from 'motion/react';
import { CONTRACT, HERO, V1, V2, evidenceSrc, req } from '../shared/data';
import { L, href, t, sectionHref } from '../shared/router';
import type { Lang } from '../shared/data';
import { useMedia, useSequence } from '../shared/hooks';

const CH = [
  { d: 1500, label: L('A contract arrives', 'Гэрээ ирнэ') },
  { d: 1300, label: L('One promise is singled out', 'Нэг амлалтыг ялгана') },
  { d: 1400, label: L('It is tied to the running app', 'Ажиллаж буй апптай холбоно') },
  { d: 2000, label: L('Signed in as a Patient, open /admin', 'Patient-ээр нэвтэрч /admin-г нээнэ') },
  { d: 1800, label: L('The staff page opens — twice', 'Ажилтны хуудас нээгдэв — хоёр удаа') },
  { d: 1600, label: L('The screen is kept as evidence E10', 'Дэлгэцийг E10 нотолгоо болгоно') },
  { d: 2000, label: L('The report is assembled', 'Тайлан бүрдэнэ') },
  { d: 3000, label: L('Version 2 retest: access denied', '2-р хувилбар: хандалт хориглогдов') },
];
const DUR = CH.map((c) => c.d);
const E = [0.25, 1, 0.5, 1] as const;

function Count({ to, className }: { to: number; className?: string }) {
  const mv = useMotionValue(to);
  const out = useTransform(mv, (v) => Math.round(v).toString());
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; mv.set(0); } const c = animate(mv, to, { duration: 0.9, ease: E }); return () => c.stop(); }, [to, mv]);
  return <motion.span className={className}>{out}</motion.span>;
}

/** Connector paths measured from the real element boxes, so the trace stays attached at every size. */
function useTrace(stage: RefObject<HTMLDivElement | null>, pairs: [RefObject<HTMLElement | null>, RefObject<HTMLElement | null>, 'h' | 'v'][]) {
  const [paths, setPaths] = useState<string[]>([]);
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const measure = () => {
      const s = el.getBoundingClientRect();
      setPaths(pairs.map(([a, b, dir]) => {
        const r1 = a.current?.getBoundingClientRect(), r2 = b.current?.getBoundingClientRect(); if (!r1 || !r2) return '';
        if (dir === 'h') {
          const x1 = r1.right - s.left, y1 = r1.top + r1.height / 2 - s.top, x2 = r2.left - s.left, y2 = Math.min(Math.max(y1, r2.top - s.top + 24), r2.bottom - s.top - 24);
          const mx = (x1 + x2) / 2; return `M${x1} ${y1} H${mx - 10} Q${mx} ${y1} ${mx} ${y1 + Math.sign(y2 - y1) * 10} V${y2 - Math.sign(y2 - y1) * 10} Q${mx} ${y2} ${mx + 10} ${y2} H${x2}`;
        }
        const x1 = Math.min(r1.left - s.left + r1.width * 0.18, r2.right - s.left - 20), y1 = r1.bottom - s.top, y2 = r2.top - s.top;
        return `M${x1} ${y1} V${y2}`;
      }));
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [stage, pairs]);
  return paths;
}

function Contract({ step, lang, clauseRef }: { step: number; lang: Lang; clauseRef: RefObject<HTMLDivElement | null> }) {
  return (
    <motion.div className="overflow-hidden rounded-[10px] bg-[#ecebe6] text-[#1a1a17] shadow-[0_30px_80px_-20px_rgb(0_0_0/.7)]"
      initial={{ clipPath: 'inset(0 0 100% 0 round 10px)' }} animate={{ clipPath: 'inset(0 0 0% 0 round 10px)' }} transition={{ duration: 0.9, ease: E }}>
      <div className="flex flex-col p-[7%] [container-type:inline-size]">
        <div className="flex items-center justify-between font-mono text-[max(9px,2.6cqi)] uppercase tracking-[.08em] text-[#55544e]">
          <span>{t(lang, L('Statement of work', 'Ажлын даалгавар'))}</span><span>p.1</span>
        </div>
        <div className="mt-[5%] text-[max(13px,5.4cqi)] font-semibold leading-tight tracking-[-0.02em]">Example Dental</div>
        <div className="text-[max(10px,3cqi)] text-[#55544e]">{t(lang, L('Fictional excerpt written for this demo', 'Энэ үзүүлэнд зориулсан зохиомол хэсэг'))}</div>
        <div className="mt-[6%] flex flex-col gap-[max(10px,4cqi)]">
          {CONTRACT.map((c, i) => {
            const hot = c.req === HERO.id;
            return (
              <div key={c.n} ref={hot ? clauseRef : undefined} className="relative">
                {hot && <motion.div className="absolute -inset-x-[4%] -inset-y-[6%] origin-left rounded-[4px] bg-trace/80" initial={{ scaleX: 0 }} animate={{ scaleX: step >= 1 ? 1 : 0 }} transition={{ duration: 0.55, ease: E }} />}
                <motion.div className="relative" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 + i * 0.1, duration: 0.4 }}>
                  <div className="font-mono text-[max(9px,2.4cqi)] uppercase tracking-[.06em] text-[#55544e]">{c.n} · {t(lang, c.title)}</div>
                  <div className="text-[max(11px,3.6cqi)] font-medium leading-snug">{t(lang, c.text)}</div>
                </motion.div>
              </div>
            );
          })}
          <div className="mt-[4%] grid grid-cols-2 gap-[6%] border-t border-[#d6d4cc] pt-[6%] font-mono text-[max(9px,2.3cqi)] uppercase tracking-[.06em] text-[#55544e]">
            <div><div className="mb-[10%] h-px bg-[#b9b7ae]" />{t(lang, L('Accepted by', 'Хүлээн авсан'))}</div><div><div className="mb-[10%] h-px bg-[#b9b7ae]" />{t(lang, L('Date', 'Огноо'))}</div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/** Zoomed screenshot: the fixture pages keep their content in the top-left, so the frame shows that corner large. */
function Zoomed({ src, alt, children }: { src: string; alt: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1.55);
  useLayoutEffect(() => { const el = ref.current!; const ro = new ResizeObserver(() => setZoom(Math.min(2.6, Math.max(1.55, 620 / Math.max(1, el.offsetWidth))))); ro.observe(el); return () => ro.disconnect(); }, []);
  return (
    <div ref={ref} className="absolute inset-0 overflow-hidden bg-white">
      <div className="absolute top-0 left-0 w-full origin-top-left" style={{ transform: `scale(${zoom})` }}>
        <img src={src} alt={alt} className="block h-auto w-full" draggable={false} />
        {children}
      </div>
    </div>
  );
}

/** Split view: each side shows its own version's page, the divider can be dragged or moved with the arrow keys. */
function Compare({ lang }: { lang: Lang }) {
  const [x, setX] = useState(100);
  const [w, setW] = useState(800);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = box.current!; const ro = new ResizeObserver(() => setW(el.offsetWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => { const c = animate(100, 50, { duration: 0.9, ease: E, onUpdate: setX }); return () => c.stop(); }, []);
  const drag = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); setX(Math.max(12, Math.min(88, ((e.clientX - r.left) / r.width) * 100))); };
  return (
    <div ref={box} className="relative h-full touch-none select-none" onPointerMove={(e) => e.buttons && drag(e)} onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); drag(e); }}>
      <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${x}%` }}>
        <div className="absolute inset-y-0 left-0" style={{ width: w }}><Zoomed src={evidenceSrc(V1, HERO.v1Evidence)} alt={t(lang, L('Version 1: the staff bookings dashboard opened for a Patient', '1-р хувилбар: Patient-д ажилтны захиалгын самбар нээгдсэн'))} /></div>
      </div>
      <div className="absolute inset-y-0 right-0 overflow-hidden border-l border-trace" style={{ width: `${100 - x}%` }}>
        <div className="absolute inset-y-0 left-0" style={{ width: w }}><Zoomed src={evidenceSrc(V2, HERO.v2Evidence)} alt={t(lang, L('Version 2: Access denied', '2-р хувилбар: Access denied'))} /></div>
      </div>
      <div className="absolute inset-y-0" style={{ left: `${x}%` }}>
        <div role="slider" tabIndex={0} aria-label={t(lang, L('Compare version 1 and version 2', '1 ба 2-р хувилбарыг харьцуулах'))} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x)}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') setX((v) => Math.max(12, v - 5)); if (e.key === 'ArrowRight') setX((v) => Math.min(88, v + 5)); }}
          className="absolute top-1/2 left-0 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize place-items-center rounded-full border border-trace bg-ink text-trace">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M5 3 1 7l4 4M9 3l4 4-4 4" /></svg>
        </div>
      </div>
      <span className="absolute bottom-2 left-2 rounded-md bg-ink p-px"><span className="chip v-failed">v1 · {t(lang, L('failed', 'хангаагүй'))}</span></span>
      <span className="absolute right-2 bottom-2 rounded-md bg-ink p-px"><span className="chip v-verified">v2 · {t(lang, L('verified', 'баталгаажсан'))}</span></span>
    </div>
  );
}

function Browser({ step, lang }: { step: number; lang: Lang }) {
  const path = step >= 3 ? '/admin' : '/account';
  const shot = step >= 3 ? evidenceSrc(V1, HERO.v1Evidence) : evidenceSrc(V1, 'E8');
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[10px] border border-line-2 bg-panel shadow-[0_40px_100px_-30px_rgb(0_0_0/.8)]">
      <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line px-3">
        <span className="flex gap-1.5" aria-hidden="true">{[0, 1, 2].map((i) => <i key={i} className="block h-2.5 w-2.5 rounded-full bg-line-2" />)}</span>
        <div className="flex h-6 min-w-0 flex-1 items-center gap-2 rounded-md bg-ink px-2.5 font-mono text-[11.5px] text-fg-2">
          <span className="truncate">example-dental.test<motion.span key={path} className="text-fg" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{path}</motion.span></span>
          {step >= 3 && step < 7 && <span className="ml-auto hidden shrink-0 text-mute sm:inline">Patient</span>}
        </div>
      </div>
      <div className="relative min-h-0 flex-1 bg-white">
        {step < 7 ? (
          <>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={shot} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
                <Zoomed src={shot} alt={step >= 3 ? t(lang, L('Evidence E10: Bookings dashboard with “Delete all bookings”, opened while signed in as a Patient', 'E10 нотолгоо: Patient-ээр нэвтэрсэн үед нээгдсэн «Delete all bookings» товчтой захиалгын самбар')) : t(lang, L('Signed in as the Patient test account', 'Patient тест бүртгэлээр нэвтэрсэн'))}>
                  {step >= 4 && shot.includes('E10') && (
                    <motion.div className="pointer-events-none absolute rounded-[3px] border-2 border-fail" style={{ left: '0.8%', top: '14.5%', width: '24%', height: '18.5%' }}
                      initial={{ opacity: 0, scale: 1.3 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 26 }}>
                      <span className="absolute top-full left-0 mt-1 whitespace-nowrap rounded bg-fail px-1 py-px font-mono text-[8px] font-medium text-ink">HTTP 200 · {t(lang, L('reproduced 2×', '2 удаа давтагдсан'))}</span>
                    </motion.div>
                  )}
                </Zoomed>
              </motion.div>
            </AnimatePresence>
            {step === 3 && <motion.div className="scan pointer-events-none absolute inset-x-0" initial={{ top: '-20%' }} animate={{ top: '100%' }} transition={{ duration: 1.6, ease: 'linear' }} />}
            {step === 5 && <motion.div className="pointer-events-none absolute inset-0 bg-white" initial={{ opacity: 0.9 }} animate={{ opacity: 0 }} transition={{ duration: 0.5 }} />}
            <AnimatePresence>
              {step === 3 && (
                <motion.ol className="absolute right-3 bottom-3 w-[min(78%,300px)] space-y-1 rounded-lg border border-line-2 bg-ink/95 p-3 font-mono text-[11px] text-fg-2" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
                  {[L('sign in as Patient', 'Patient-ээр нэвтрэх'), L('landed on /account', '/account руу орсон'), L('open /admin — expect refusal', '/admin нээх — татгалзах ёстой')].map((l, i) => (
                    <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.4 }}><span className={i < 2 ? 'text-pass' : 'text-trace'}>{i < 2 ? '✓' : '→'}</span> {t(lang, l)}</motion.li>
                  ))}
                </motion.ol>
              )}
            </AnimatePresence>
          </>
        ) : <Compare lang={lang} />}
      </div>
    </div>
  );
}

function EvidenceCard({ lang }: { lang: Lang }) {
  const rows = [[L('Role', 'Эрх'), 'Patient'], [L('Page', 'Хуудас'), '/admin'], [L('Expected', 'Хүлээсэн'), t(lang, L('refused', 'татгалзана'))], [L('Observed', 'Ажигласан'), t(lang, L('opened', 'нээгдсэн'))]] as const;
  return (
    <motion.div className="flex h-full flex-col overflow-hidden rounded-[10px] border border-line-2 bg-panel [container-type:inline-size] sm:flex-row" initial={{ opacity: 0, y: -50, scale: 0.85 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}>
      <div className="relative h-[42%] w-full shrink-0 overflow-hidden border-b border-line bg-white sm:h-auto sm:w-[42%] sm:border-r sm:border-b-0"><img src={evidenceSrc(V1, HERO.v1Evidence)} alt="" className="shot absolute inset-0 origin-top-left scale-[2.2]" /></div>
      <div className="flex min-w-0 flex-1 flex-col p-[5%]">
        <div className="flex items-center justify-between"><span className="font-mono text-[12px] font-semibold text-trace">E10</span><span className="lbl text-[10px]">{t(lang, L('evidence', 'нотолгоо'))}</span></div>
        <dl className="mt-auto space-y-[3%] text-[max(10.5px,4.6cqi)]">
          {rows.map(([k, v]) => <div key={k.en} className="flex justify-between gap-2"><dt className="text-mute">{t(lang, k)}</dt><dd className="truncate font-mono text-fg">{v}</dd></div>)}
        </dl>
      </div>
    </motion.div>
  );
}

function ReportCard({ step, lang }: { step: number; lang: Lang }) {
  const run = step >= 7 ? V2 : V1;
  const r = req(run, HERO.id);
  const ok = r.status === 'PASS';
  const c = run.counts;
  return (
    <motion.div className="flex h-full flex-col rounded-[10px] border border-line-2 bg-panel p-[5%] [container-type:inline-size]" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: E }}>
      <div className="flex items-center justify-between"><span className="lbl text-[10px]">{t(lang, L('Report', 'Тайлан'))} · {run.tag}</span><span className="font-mono text-[10px] text-mute">{c.total} {t(lang, L('req.', 'шаардл.'))}</span></div>
      <div className="mt-[4%] flex gap-[1.5%]" aria-hidden="true">
        {run.requirements.map((q) => <motion.i key={q.id} layout className={`block h-[max(14px,7cqi)] flex-1 rounded-[2px] ${q.status === 'PASS' ? 'bg-pass' : q.status === 'FAIL' ? 'bg-fail' : 'bg-line-2'}`} transition={{ duration: 0.4 }} />)}
      </div>
      <div className="mt-[5%] grid grid-cols-3 gap-2 text-[max(10px,4.4cqi)]">
        <div><Count to={c.verified} className="block text-[max(18px,11cqi)] font-semibold tabular-nums text-pass" /><span className="text-mute">{t(lang, L('verified', 'батлагдсан'))}</span></div>
        <div><Count to={c.failed} className="block text-[max(18px,11cqi)] font-semibold tabular-nums text-fail" /><span className="text-mute">{t(lang, L('failed', 'хангаагүй'))}</span></div>
        <div><Count to={c.notVerified} className="block text-[max(18px,11cqi)] font-semibold tabular-nums text-wait" /><span className="text-mute">{t(lang, L('not checked', 'шалгаагүй'))}</span></div>
      </div>
      <motion.div key={run.tag} className="mt-auto flex items-center gap-2 border-t border-line pt-[4%] text-[max(10.5px,4.4cqi)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
        <span className={`chip ${ok ? 'v-verified' : 'v-failed'}`}>{ok ? '✓' : '✕'}</span>
        <span className="min-w-0 flex-1 truncate text-fg-2">{t(lang, r.statement)}</span>
        <span className="font-mono text-trace">{ok ? 'E9' : 'E10'}</span>
      </motion.div>
    </motion.div>
  );
}

export function Hero({ lang }: { lang: Lang }) {
  const seq = useSequence(DUR);
  const { step } = seq;
  const stage = useRef<HTMLDivElement>(null);
  const clause = useRef<HTMLDivElement>(null), browser = useRef<HTMLDivElement>(null), ev = useRef<HTMLDivElement>(null), rep = useRef<HTMLDivElement>(null);
  const [pairs] = useState(() => [[clause, browser, 'h'], [browser, ev, 'v'], [ev, rep, 'h']] as [RefObject<HTMLElement | null>, RefObject<HTMLElement | null>, 'h' | 'v'][]);
  const phone = useMedia('(max-width: 639px)');
  const paths = useTrace(stage, pairs);
  const show = [step >= 2, step >= 5, step >= 6];
  return (
    <section className="relative overflow-hidden" aria-labelledby="a-hero-h">
      <div className="grid-bg pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" aria-hidden="true" />
      <div className="relative mx-auto max-w-[1320px] px-5 pt-10 pb-10 md:px-8 md:pt-14">
        <div className="grid items-end gap-8 lg:grid-cols-[1.25fr_1fr]">
          <div>
            <motion.p className="lbl flex items-center gap-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}><span className="inline-block h-px w-6 bg-trace" />{t(lang, L('Software acceptance, with evidence', 'Програм хүлээн авалт — нотолгоотой'))}</motion.p>
            <h1 id="a-hero-h" className="h-display mt-5">
              {[L('Every promise,', 'Амлалт бүрийг'), L('traced to proof.', 'нотолгоо хүртэл нь.')].map((l, i) => (
                <span key={i} className="block overflow-hidden pb-[0.06em]"><motion.span className={`block ${i ? 'text-trace' : ''}`} initial={{ y: '105%' }} animate={{ y: 0 }} transition={{ duration: 0.8, delay: 0.1 + i * 0.09, ease: E }}>{t(lang, l)}</motion.span></span>
              ))}
            </h1>
          </div>
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.5 }}>
            <p className="max-w-[46ch] text-[17px] leading-relaxed text-fg-2">{t(lang, L('Tengvori checks the software you commissioned against what was promised, keeps a screen for every result, and tells you plainly what it could not check.', 'Tengvori таны захиалсан програмыг амласан зүйлтэй нь тулгаж шалгаад, үр дүн бүрийн дэлгэцийг хадгалж, юуг шалгаж чадаагүйгээ ч шууд хэлнэ.'))}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={href(lang, '/app/new')} className="btn btn-primary">{t(lang, L('Start a free website check', 'Үнэгүй вэбсайт шалгах'))}</a>
              <a href={href(lang, '/app/report')} className="btn btn-ghost">{t(lang, L('Open the sample report', 'Жишээ тайлан нээх'))}</a>
            </div>
          </motion.div>
        </div>

        <div ref={seq.ref} className="mt-10 md:mt-12">
          <div className="crop rounded-[14px] border border-line bg-panel/60 p-3 md:p-5">
            {phone ? (
              <div className="relative aspect-[4/5] w-full" role="img" aria-label={t(lang, L('Animated demonstration with the synthetic Example Dental run. Use the controls below to pause or jump to a step.', 'Synthetic Example Dental ажиллагаагаар хийсэн хөдөлгөөнт үзүүлэн. Доорх товчоор зогсоох, алхам руу үсрэх боломжтой.'))}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div key={step <= 1 ? 'c' : step <= 4 ? 'b' : step === 5 ? 'e' : step === 6 ? 'r' : 'x'} className="absolute inset-0 flex items-center justify-center"
                    initial={{ opacity: 0, x: 40, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: -40, scale: 0.97 }} transition={{ duration: 0.38, ease: E }}>
                    {step <= 1 ? <div className="w-full"><Contract step={step} lang={lang} clauseRef={clause} /></div>
                      : step <= 4 || step === 7 ? <div className="h-[70%] w-full"><Browser step={step} lang={lang} /></div>
                      : step === 5 ? <div className="h-[78%] w-full"><EvidenceCard lang={lang} /></div>
                      : <div className="h-[62%] w-full"><ReportCard step={step} lang={lang} /></div>}
                  </motion.div>
                </AnimatePresence>
              </div>
            ) : (
            <div ref={stage} className="relative w-full sm:aspect-[16/10] lg:aspect-[16/7.6]" role="img" aria-label={t(lang, L('Animated demonstration with the synthetic Example Dental run. Use the controls below to pause or jump to a step.', 'Synthetic Example Dental ажиллагаагаар хийсэн хөдөлгөөнт үзүүлэн. Доорх товчоор зогсоох, алхам руу үсрэх боломжтой.'))}>
              <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
                {paths.map((d, i) => d && (
                  <g key={i}>
                    <path d={d} fill="none" stroke="var(--color-line-2)" strokeWidth="1" strokeDasharray="2 4" />
                    <motion.path d={d} fill="none" stroke="var(--color-trace)" strokeWidth="1.5" initial={{ pathLength: 0 }} animate={{ pathLength: show[i] ? 1 : 0 }} transition={{ duration: 0.7, ease: E }} />
                  </g>
                ))}
              </svg>
              <div className="absolute top-[4%] left-0 w-[30%]"><Contract step={step} lang={lang} clauseRef={clause} /></div>
              <motion.div ref={browser} className="absolute top-0 left-[35%] h-[56%] w-[65%]" initial={false} animate={{ opacity: step >= 2 ? 1 : 0, scale: step >= 2 ? 1 : 0.96 }} transition={{ duration: 0.5, ease: E }}>
                <Browser step={step} lang={lang} />
              </motion.div>
              <div ref={ev} className="absolute top-[62%] left-[35%] h-[38%] w-[31%]">{step >= 5 && <EvidenceCard lang={lang} />}</div>
              <div ref={rep} className="absolute top-[62%] left-[69%] h-[38%] w-[31%]">{step >= 6 && <ReportCard step={step} lang={lang} />}</div>
            </div>
            )}
            
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <button type="button" onClick={seq.playing ? seq.pause : seq.play} className="grid h-10 w-10 place-items-center rounded-lg border border-line-2 hover:bg-panel-2" aria-label={seq.playing ? t(lang, L('Pause', 'Зогсоох')) : t(lang, L('Play', 'Тоглуулах'))}>
                {seq.playing ? <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1" width="3" height="10" rx="1" /><rect x="7" y="1" width="3" height="10" rx="1" /></svg> : <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M3 1.5v9l7.5-4.5z" /></svg>}
              </button>
              <button type="button" onClick={seq.replay} className="grid h-10 w-10 place-items-center rounded-lg border border-line-2 hover:bg-panel-2" aria-label={t(lang, L('Replay from the start', 'Эхнээс нь дахин'))}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2.5 7a4.5 4.5 0 1 0 1.4-3.3M2.5 1.8v2.4h2.4" /></svg>
              </button>
            </div>
            <ol className="flex flex-1 gap-1" aria-label={t(lang, L('Steps', 'Алхмууд'))}>
              {CH.map((c, i) => (
                <li key={i} className="flex-1">
                  <button type="button" onClick={() => seq.go(i)} className="group block w-full py-2" aria-label={`${i + 1}. ${t(lang, c.label)}`} aria-current={i === step ? 'step' : undefined}>
                    <span className="block h-[3px] overflow-hidden rounded-full bg-line-2 group-hover:bg-mute/50">
                      <motion.span key={`${i}-${step}-${seq.playing}`} className="block h-full origin-left rounded-full bg-trace"
                        initial={{ scaleX: i === step && seq.playing ? 0 : i <= step ? 1 : 0 }} animate={{ scaleX: i <= step ? 1 : 0 }}
                        transition={i === step && seq.playing ? { duration: c.d / 1000, ease: 'linear' } : { duration: 0 }} />
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p key={step} className="min-w-[260px] font-mono text-[12.5px] text-fg-2 sm:text-right" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} aria-live="polite">
                <span className="text-trace">{String(step + 1).padStart(2, '0')}</span> / 08 · {t(lang, CH[step].label)}
              </motion.p>
            </AnimatePresence>
          </div>
          <p className="mt-3 text-[12.5px] text-mute">{t(lang, L('Synthetic demonstration: Example Dental is a fictional app. Screens, counts and the retest come from a real run of the Tengvori engine against it.', 'Synthetic үзүүлэн: Example Dental бол зохиомол апп. Дэлгэц, тоо, дахин шалгалт нь Tengvori хөдөлгүүрийг түүн дээр жинхэнээр ажиллуулсны үр дүн.'))} <a className="text-fg-2 underline decoration-line-2 underline-offset-4 hover:text-fg" href={sectionHref(lang, 'retest')}>{t(lang, L('See every requirement change', 'Шаардлага бүрийн өөрчлөлтийг харах'))}</a></p>
        </div>
      </div>
    </section>
  );
}
