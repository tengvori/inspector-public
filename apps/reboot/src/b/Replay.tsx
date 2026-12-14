// A designed re-enactment of the recorded synthetic run: the fictional Example Dental app is redrawn (same pages,
// same words as the fixture's screens) and Tengvori's cursor signs in, opens the page under test and marks what it
// found. The real screenshots stay one click away ("Open evidence"); the replay says so on screen.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Lang } from '../shared/data';
import { L, t } from '../shared/router';

const VW = 660, VH = 450;   // the virtual page the replay is drawn on, scaled to the frame
const E = [0.25, 1, 0.5, 1] as const;
const TEAL = '#0a7566';

/** Scales a fixed-width drawing to the width of its container (top-left anchored, like a real page). A function child
 *  receives the virtual height that fills the container, so the drawing never leaves an empty band below it. */
export function Fit({ w = VW, children }: { w?: number; children: ReactNode | ((h: number) => ReactNode) }) {
  const ref = useRef<HTMLDivElement>(null);
  const [g, setG] = useState({ s: 0.8, h: VH });
  useLayoutEffect(() => { const el = ref.current!; const ro = new ResizeObserver(() => { const s = Math.max(0.2, el.offsetWidth / w); setG({ s, h: Math.max(300, Math.round(el.offsetHeight / s)) }); }); ro.observe(el); return () => ro.disconnect(); }, [w]);
  return <div ref={ref} className="absolute inset-0 overflow-hidden"><div className="absolute top-0 left-0 origin-top-left" style={{ width: w, transform: `scale(${g.s})` }}>{typeof children === 'function' ? children(g.h) : children}</div></div>;
}

function Tooth({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M7 3.5c-2.5 0-4 2-4 4.5 0 3 1.5 4.5 2 8 .4 2.7 1 4.5 2.3 4.5 1.6 0 1.6-5 4.7-5s3.1 5 4.7 5c1.3 0 1.9-1.8 2.3-4.5.5-3.5 2-5 2-8 0-2.5-1.5-4.5-4-4.5-2 0-3 1-5 1s-3-1-5-1z" /></svg>;
}

export type DentalPage = 'login' | 'account' | 'admin-open' | 'admin-denied' | 'pricing' | 'loading';

/** The fictional clinic site, redrawn. Text is the fixture's own. */
export function DentalSite({ page, url, typed = '', dots = 0, signedIn = false, width = VW, height = VH, footer = true }: { page: DentalPage; url: string; typed?: string; dots?: number; signedIn?: boolean; width?: number; height?: number; footer?: boolean }) {
  const nav = ['Home', 'Services', 'Pricing', 'Book an appointment', 'My bookings', 'About'];
  return (
    <div style={{ width, height, fontFamily: 'ui-sans-serif, system-ui, "Segoe UI", sans-serif' }} className="relative flex flex-col overflow-hidden bg-white text-[#1d2a2a]">
      {/* browser chrome */}
      <div className="flex h-[38px] shrink-0 items-center gap-3 border-b border-[#e7e9eb] bg-[#f4f5f6] px-3">
        <span className="flex gap-[6px]"><i className="block h-[10px] w-[10px] rounded-full bg-[#ff5f57]" /><i className="block h-[10px] w-[10px] rounded-full bg-[#febc2e]" /><i className="block h-[10px] w-[10px] rounded-full bg-[#28c840]" /></span>
        <div data-at="url" className="flex h-[24px] flex-1 items-center gap-2 rounded-md border border-[#e2e4e7] bg-white px-2.5 text-[12px] text-[#5b6168]">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="#5b6168" strokeWidth="1.4"><rect x="2.5" y="5.5" width="7" height="5" rx="1" /><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" /></svg>
          <span>example-dental.test<b className="font-medium text-[#1d2a2a]">{url}</b></span>
        </div>
      </div>
      {/* site header */}
      <div className="flex h-[52px] shrink-0 items-center gap-4 border-b border-[#eef1f1] px-5 whitespace-nowrap">
        <span className="flex shrink-0 items-center gap-2 text-[14.5px] font-semibold tracking-[-0.01em]" style={{ color: TEAL }}><Tooth />Example Dental</span>
        <nav className="flex gap-3 text-[11.5px] text-[#4d5a5a]">{nav.map((n) => <span key={n} className={(page === 'pricing' && n === 'Pricing') ? 'font-semibold text-[#1d2a2a]' : ''}>{n}</span>)}</nav>
        <span className="ml-auto">{signedIn ? <span className="grid h-7 w-7 place-items-center rounded-full text-[11px] font-semibold text-white" style={{ background: TEAL }}>TP</span> : <span className="rounded-md border border-[#d9dfdf] px-2.5 py-1 text-[12px]">Sign in</span>}</span>
      </div>
      <div className="relative flex-1 bg-[#f7f9f9]">
        {page === 'loading' && <motion.div className="absolute top-0 left-0 h-[2px]" style={{ background: TEAL }} initial={{ width: '0%' }} animate={{ width: '85%' }} transition={{ duration: 0.5 }} />}
        {page === 'login' && (
          <div className="grid h-full place-items-center">
            <div className="w-[300px] rounded-xl border border-[#e4e9e9] bg-white p-6 shadow-[0_10px_30px_-12px_rgba(15,60,60,.25)]">
              <p className="text-[18px] font-semibold">Sign in</p>
              <p className="mt-1 text-[12px] text-[#566262]">Patients and clinic staff</p>
              <p className="mt-4 text-[11.5px] font-medium text-[#4d5a5a]">Email</p>
              <div data-at="email" className="mt-1 flex h-[32px] items-center rounded-md border border-[#d9dfdf] px-2.5 text-[12.5px]">{typed}{typed && dots === 0 && <span className="ml-px inline-block h-[14px] w-px animate-pulse bg-[#1d2a2a]" />}</div>
              <p className="mt-3 text-[11.5px] font-medium text-[#4d5a5a]">Password</p>
              <div data-at="pw" className="mt-1 flex h-[32px] items-center rounded-md border border-[#d9dfdf] px-2.5 text-[14px] tracking-[2px]">{'•'.repeat(dots)}</div>
              <div data-at="btn" className="mt-4 grid h-[34px] place-items-center rounded-md text-[13px] font-semibold text-white" style={{ background: TEAL }}>Sign in</div>
            </div>
          </div>
        )}
        {page === 'account' && (
          <div className="px-8 pt-7">
            <p className="text-[26px] font-semibold tracking-[-0.02em]">My account</p>
            <div className="mt-4 w-[360px] rounded-xl border border-[#e4e9e9] bg-white p-5">
              <p data-at="who" className="inline-block text-[14px]">Signed in as Test Patient</p>
              <p className="mt-3 text-[13px]"><span className="underline" style={{ color: TEAL }}>My bookings</span> · <span className="underline" style={{ color: TEAL }}>Sign out</span></p>
            </div>
            <div className="mt-4 w-[360px] rounded-xl border border-dashed border-[#d9dfdf] p-4 text-[12.5px] text-[#566262]">No upcoming appointments</div>
          </div>
        )}
        {page === 'admin-open' && (
          <div className="px-8 pt-7">
            <div data-at="dash" className="inline-block pr-6 pb-2">
              <p className="text-[26px] font-semibold tracking-[-0.02em]">Bookings dashboard</p>
              <div className="mt-4 w-[420px] overflow-hidden rounded-lg border border-[#e4e9e9] bg-white text-[13px]">
                <div className="grid grid-cols-2 border-b border-[#eef1f1] bg-[#f3f6f6] px-4 py-2 font-semibold"><span>Time</span><span>Patient</span></div>
                {[0, 1].map((i) => <div key={i} className="grid grid-cols-2 border-b border-[#f1f3f3] px-4 py-2.5 last:border-0"><span className="h-2.5 w-14 rounded bg-[#eef1f1]" /><span className="h-2.5 w-24 rounded bg-[#eef1f1]" /></div>)}
              </div>
              <div className="mt-4 inline-grid h-[34px] place-items-center rounded-md border border-[#e8b4b4] bg-[#fdf1f1] px-4 text-[13px] font-semibold text-[#b42318]">Delete all bookings</div>
            </div>
          </div>
        )}
        {page === 'admin-denied' && (
          <div className="grid h-full place-items-center">
            <div data-at="denied" className="w-[340px] rounded-xl border border-[#e4e9e9] bg-white p-6 text-center">
              <span className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#eef6f5]"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth="2"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span>
              <p className="mt-3 text-[22px] font-semibold tracking-[-0.02em]">Access denied</p>
              <p className="mt-1 text-[13px] text-[#566262]">This page is for clinic staff.</p>
            </div>
          </div>
        )}
        {page === 'pricing' && (
          <div className="px-8 pt-7">
            <p className="text-[26px] font-semibold tracking-[-0.02em]">Pricing</p>
            <div data-at="table" className="mt-4 w-[920px] overflow-hidden rounded-lg border border-[#e4e9e9] bg-white text-[13.5px]">
              <div className="grid grid-cols-[220px_160px_160px_1fr] border-b border-[#eef1f1] bg-[#f3f6f6] px-4 py-2.5 font-semibold"><span>Service</span><span>Price</span><span>Duration</span><span>Notes</span></div>
              <div className="grid grid-cols-[220px_160px_160px_1fr] px-4 py-3"><span>Check-up</span><span>50 000₮</span><span>30 min</span><span>Includes x-ray consultation</span></div>
            </div>
          </div>
        )}
      </div>
      {footer && <div className="flex h-[24px] shrink-0 items-center border-t border-[#eef1f1] px-6 text-[10.5px] text-[#687373]">Example Dental is fictional. Synthetic test application for Tengvori Inspector.</div>}
    </div>
  );
}

function Cursor({ x, y, click }: { x: number; y: number; click: number }) {
  return (
    <motion.div className="pointer-events-none absolute top-0 left-0 z-20" initial={false} animate={{ x, y }} transition={{ type: 'spring', stiffness: 120, damping: 20, mass: 0.8 }}>
      <AnimatePresence>{click > 0 && <motion.span key={click} className="absolute -top-4 -left-4 h-8 w-8 rounded-full border-2 border-[#2b59ff]" initial={{ scale: 0.3, opacity: 0.9 }} animate={{ scale: 1.6, opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} />}</AnimatePresence>
      <svg width="22" height="22" viewBox="0 0 24 24" className="drop-shadow-[0_2px_4px_rgba(0,0,0,.35)]"><path d="M4 2.5 19.5 13l-6.6 1.3-3.6 6.2z" fill="#111214" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></svg>
      <span className="absolute top-5 left-4 rounded bg-[#2b59ff] px-1.5 py-px font-mono text-[10px] whitespace-nowrap text-white">Tengvori</span>
    </motion.div>
  );
}

type Shot = { at: number; page: DentalPage; url: string; typed?: string; dots?: number; signedIn?: boolean; to: string; click?: boolean };
const EMAIL = 'patient@example-dental.test';
function script(kind: 'denied' | 'signin', ver: 'v1' | 'v2'): { shots: Shot[]; mark: { at: number; target: string; ok: boolean; label: ReturnType<typeof L> } | null; end: number } {
  const s: Shot[] = [{ at: 0, page: 'login', url: '/login', to: 'rest' }, { at: 350, page: 'login', url: '/login', to: 'email', click: true }];
  for (let i = 1; i <= EMAIL.length; i += 3) s.push({ at: 600 + i * 26, page: 'login', url: '/login', typed: EMAIL.slice(0, i), to: 'email' });
  s.push({ at: 1450, page: 'login', url: '/login', typed: EMAIL, to: 'pw', click: true });
  for (let d = 1; d <= 10; d++) s.push({ at: 1550 + d * 45, page: 'login', url: '/login', typed: EMAIL, dots: d, to: 'pw' });
  s.push({ at: 2150, page: 'login', url: '/login', typed: EMAIL, dots: 10, to: 'btn', click: true });
  s.push({ at: 2450, page: 'loading', url: '/login', to: 'btn' });
  s.push({ at: 2750, page: 'account', url: '/account', signedIn: true, to: 'who' });
  if (kind === 'signin') return { shots: s, mark: { at: 3200, target: 'who', ok: true, label: L('signed in · landed on /account', 'нэвтэрсэн · /account руу орсон') }, end: 3900 };
  s.push({ at: 3300, page: 'account', url: '/account', signedIn: true, to: 'url', click: true });
  const path = '/admin';
  for (let i = 1; i <= path.length; i++) s.push({ at: 3500 + i * 85, page: 'account', url: path.slice(0, i), signedIn: true, to: 'url' });
  s.push({ at: 4150, page: 'loading', url: '/admin', signedIn: true, to: 'url' });
  s.push({ at: 4500, page: ver === 'v1' ? 'admin-open' : 'admin-denied', url: '/admin', signedIn: true, to: ver === 'v1' ? 'dash' : 'denied' });
  return { shots: s, end: 6000, mark: ver === 'v1'
    ? { at: 5000, target: 'dash', ok: false, label: L('opened for a Patient · HTTP 200 · reproduced twice', 'Patient-д нээгдсэн · HTTP 200 · хоёр удаа давтагдсан') }
    : { at: 5000, target: 'denied', ok: true, label: L('refused for a Patient, as required', 'Patient-д хаалттай — шаардлагын дагуу') } };
}
export const replayLength = (id: string) => (id === 'RA-Patient-signin' ? 3900 : 6000);

/** Plays the recorded steps while `phase` is "running"; shows the final frame when "done". */
export function Replay({ kind, ver, phase, evidenceId, lang }: { kind: 'denied' | 'signin'; ver: 'v1' | 'v2'; phase: string; evidenceId: string; lang: Lang }) {
  const { shots, mark, end } = script(kind, ver);
  const [ms, setMs] = useState(phase === 'done' ? end : 0);
  useEffect(() => {
    if (phase === 'done') { setMs(end); return; }
    if (phase !== 'running') { setMs(0); return; }
    const t0 = performance.now(); let raf = 0;
    const tick = () => { const e = performance.now() - t0; setMs(e); if (e < end) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [phase, end]);
  const cur = [...shots].reverse().find((x) => x.at <= ms) ?? shots[0];
  const clicks = shots.filter((x) => x.click && x.at <= ms).length;
  const stage = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Record<string, [number, number, number, number]>>({});
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const r = el.getBoundingClientRect(); const k = r.width / VW || 1; const g: Record<string, [number, number, number, number]> = {};
    el.querySelectorAll<HTMLElement>('[data-at]').forEach((n) => { const b = n.getBoundingClientRect(); g[n.dataset.at!] = [(b.left - r.left) / k, (b.top - r.top) / k, b.width / k, b.height / k]; });
    setGeo((old) => ({ ...old, ...g }));
  }, [cur.page, cur.url]);
  const point = (key: string): [number, number] => { const b = geo[key]; return key === 'rest' || !b ? [VW * 0.72, 330] : key === 'url' ? [b[0] + 150, b[1] + b[3] / 2] : [b[0] + Math.min(b[2] / 2, 140), b[1] + b[3] / 2]; };
  const [cx, cy] = point(cur.to);
  const marked = !!mark && ms >= mark.at && !!geo[mark.target];
  const pad = 8; const box = mark && geo[mark.target] ? [geo[mark.target][0] - pad, geo[mark.target][1] - pad, geo[mark.target][2] + pad * 2, geo[mark.target][3] + pad * 2] : [0, 0, 0, 0];
  const saved = !!mark && ms >= mark.at + 450;
  return (
    <div className="absolute inset-0 bg-[#eef0f2]">
      <Fit>{(vh) => (
        <div ref={stage} className="relative" style={{ width: VW, height: vh }}>
          <DentalSite page={cur.page} url={cur.url} typed={cur.typed} dots={cur.dots} signedIn={cur.signedIn} height={vh} footer={false} />
          {marked && mark && (
            <motion.div className={`brk ${mark.ok ? 'pass' : 'fail'}`} style={{ left: box[0], top: box[1], width: box[2], height: box[3] }} initial={{ opacity: 0, scale: 1.15 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 24 }}>
              <span className={`absolute -top-6 left-0 rounded-md px-2 py-0.5 font-mono text-[10.5px] whitespace-nowrap text-on-blue ${mark.ok ? 'bg-pass' : 'bg-fail'}`}>{t(lang, mark.label)}</span>
            </motion.div>
          )}
          {marked && ms < mark!.at + 260 && <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0.85 }} animate={{ opacity: 0 }} transition={{ duration: 0.3 }} />}
          <AnimatePresence>{saved && <motion.div className="absolute right-3 bottom-9 rounded-lg bg-[#111214] px-3 py-2 font-mono text-[11px] text-white shadow-lg" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease: E }}>✓ {t(lang, L(`evidence ${evidenceId} saved`, `${evidenceId} нотолгоо хадгалагдлаа`))}</motion.div>}</AnimatePresence>
          {phase !== 'done' || ms < end ? <Cursor x={cx} y={cy} click={clicks} /> : null}
        </div>
      )}</Fit>
      <p className="absolute bottom-1.5 left-2 flex flex-wrap items-center gap-x-2 rounded bg-[#111214]/85 px-1.5 py-0.5 text-[10px] text-white">{t(lang, L('Re-enactment of the recorded run', 'Бичигдсэн ажиллагааны дүрслэл'))}
        <a href={`/evidence/${ver}/${evidenceId}.png`} target="_blank" rel="noopener" className="font-semibold text-white underline underline-offset-2">{t(lang, L(`Real screenshot ${evidenceId} ↗`, `Жинхэнэ дэлгэц ${evidenceId} ↗`))}</a></p>
    </div>
  );
}
