// Direction B hero: a working, synthetic inspection bench. Six real requirements from the Example Dental run, each
// with the kind of evidence the engine produced for it. Nothing is executed; "Run check" replays the recorded result.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { RUNS, evidenceSrc, finding, reason, req, verdict, type Lang, type Run, type Verdict } from '../shared/data';
import { L, t } from '../shared/router';
import { useDialog, useMedia } from '../shared/hooks';
import { DentalSite, Fit, Replay, replayLength } from './Replay';

const E = [0.25, 1, 0.5, 1] as const;
type Kind = 'screen' | 'http' | 'layout' | 'json' | 'none';
interface Case { id: string; kind: Kind; short: ReturnType<typeof L>; shots?: { v1: string; v2: string }; box?: [number, number, number, number] }
export const CASES: Case[] = [
  { id: 'RA-Patient-denied', kind: 'screen', short: L('Staff pages are closed to patients', 'Ажилтны хуудас өвчтөнд хаалттай'), shots: { v1: 'E10', v2: 'E9' }, box: [1, 14, 25, 19] },
  { id: 'API-a5fed1', kind: 'http', short: L('Bookings API needs credentials', 'Захиалгын API нэвтрэлт шаардана') },
  { id: 'API-2bec53', kind: 'json', short: L('Slots API matches its documentation', 'Цагийн API баримттайгаа таарна') },
  { id: 'WC-MOBILE', kind: 'layout', short: L('Pages fit a phone screen', 'Хуудас гар утсанд багтана'), shots: { v1: 'E3', v2: 'E3' } },
  { id: 'RA-Patient-signin', kind: 'screen', short: L('A patient can sign in', 'Өвчтөн нэвтэрч чадна'), shots: { v1: 'E8', v2: 'E7' }, box: [1, 15, 15, 10.5] },
  { id: 'R-sow001', kind: 'none', short: L('Patients can book online', 'Өвчтөн онлайнаар цаг захиална') },
];
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };
const GLYPH: Record<Verdict, string> = { verified: '✓', failed: '✕', unchecked: '◌' };

function caseFinding(run: Run, id: string) { const r = req(run, id); return r.findings.map((f) => finding(run, f)).find(Boolean); }

/* ---- live views ---- */
function ScreenView({ c, run, phase, lang }: { c: Case; run: Run; phase: string; lang: Lang }) {
  return <Replay kind={c.id === 'RA-Patient-signin' ? 'signin' : 'denied'} ver={run.tag} phase={phase} evidenceId={c.shots![run.tag]} lang={lang} />;
}

function HttpView({ c, run, phase, lang }: { c: Case; run: Run; phase: string; lang: Lang }) {
  const f = caseFinding(run, c.id);
  const ok = verdict(req(run, c.id).status) === 'verified';
  const status = phase !== 'done' ? '···' : ok ? t(lang, L('refused', 'татгалзсан')) : '200';
  return (
    <div className="absolute inset-0 grid grid-rows-[auto_1fr] bg-sunk font-mono text-[12.5px]">
      <div className="flex items-center gap-3 border-b border-line bg-card px-4 py-3"><span className="rounded bg-blue px-1.5 py-0.5 text-[11px] text-on-blue">GET</span><span className="truncate text-ink">/api/bookings</span><span className="ml-auto text-mute">{t(lang, L('no credentials', 'нэвтрэлтгүй'))}</span></div>
      <div className="grid content-start gap-4 p-4 sm:grid-cols-2">
        <div className="rounded-lg border border-line bg-card p-4"><p className="k">{t(lang, L('request', 'хүсэлт'))}</p>
          <pre className="mt-2 overflow-x-auto text-[12px] leading-relaxed text-ink-2">{'GET /api/bookings HTTP/1.1\nHost: example-dental.test\nAccept: application/json\n'}<span className="text-mute">{'# Authorization: (none)'}</span></pre></div>
        <div className="rounded-lg border border-line bg-card p-4"><p className="k">{t(lang, L('response', 'хариу'))}</p>
          <div className="mt-2 flex items-baseline gap-3"><AnimatePresence mode="popLayout" initial={false}><motion.span key={status} className={`text-[34px] leading-none font-semibold ${phase !== 'done' ? 'text-mute' : ok ? 'text-pass' : 'text-fail'}`} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 30 }}>{status}</motion.span></AnimatePresence>
            <span className="text-mute">{t(lang, L('expected 401 or 403', '401 эсвэл 403 хүлээсэн'))}</span></div>
          {phase === 'done' && <motion.p className="mt-3 text-[12px] leading-relaxed text-ink-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{ok ? reason(req(run, c.id), lang) : t(lang, f?.title ?? L('', ''))}</motion.p>}
        </div>
      </div>
    </div>
  );
}

function JsonView({ c, run, phase, lang }: { c: Case; run: Run; phase: string; lang: Lang }) {
  const f = caseFinding(run, c.id);
  const issues = f ? f.observed.en.replace(/^response does not match the documented format: /, '').split('; ') : [];
  const ok = !f;
  return (
    <div className="absolute inset-0 flex flex-col bg-sunk p-4 font-mono text-[12.5px]">
      <div className="flex items-center gap-3"><span className="rounded bg-blue px-1.5 py-0.5 text-[11px] text-on-blue">GET</span><span className="text-ink">/api/slots</span><span className="ml-auto text-mute">{t(lang, L('schema from openapi.json', 'openapi.json-ийн схем'))}</span></div>
      <div className="mt-4 flex-1 space-y-1.5 overflow-hidden rounded-lg border border-line bg-card p-4">
        <p className="text-mute">{'slots[].available'}: <span className="text-blue">boolean</span></p>
        {[0, 1, 2].map((i) => {
          const bad = !ok && phase === 'done';
          return (
            <motion.div key={i} className={`flex items-center gap-3 rounded-md px-2 py-1.5 ${bad ? 'bg-[color-mix(in_oklab,var(--b-fail)_9%,transparent)]' : ''}`} initial={false} animate={{ opacity: phase === 'idle' ? 0.4 : 1 }} transition={{ delay: phase === 'running' ? i * 0.25 : 0 }}>
              <span className="text-ink-2">$.slots[{i}].available</span>
              <span className="ml-auto">{phase !== 'done' ? <span className="text-mute">…</span> : bad ? <span className="text-fail">{t(lang, L('got string', 'string ирсэн'))} ✕</span> : <span className="text-pass">boolean ✓</span>}</span>
            </motion.div>
          );
        })}
        {phase === 'done' && <motion.p className="pt-2 text-[11.5px] leading-relaxed text-mute" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{ok ? reason(req(run, c.id), lang) : issues.length + ' ' + t(lang, L('mismatches against the documented format, reproduced on a second request', 'баримтжуулсан формататай зөрсөн, хоёр дахь хүсэлтээр давтагдсан'))}</motion.p>}
      </div>
    </div>
  );
}

function LayoutView({ c, run, phase, lang }: { c: Case; run: Run; phase: string; lang: Lang }) {
  const f = caseFinding(run, c.id);
  const content = f?.observed.en.match(/(\d+)px/)?.[1] ?? '920';
  const phoneFrac = 390 / Number(content);
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-sunk p-4">
      <div className="relative h-[92%] w-full max-w-[560px]">
        <div className="absolute inset-0 overflow-hidden rounded-lg border border-line bg-white">
          <Fit w={1000}>{(h) => <DentalSite page="pricing" url="/pricing" width={1000} height={h} />}</Fit>
        </div>
        <motion.div className="absolute inset-y-0 left-0 rounded-lg border-2 border-blue" initial={false} animate={{ width: phase === 'idle' ? '100%' : `${phoneFrac * 100}%` }} transition={{ duration: 0.9, ease: E }} aria-hidden="true" />
        {phase !== 'idle' && <motion.div className="absolute inset-y-0 right-0 rounded-r-lg bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--b-fail)_18%,transparent)_0_6px,transparent_6px_12px)]" style={{ left: `${phoneFrac * 100}%` }} initial={{ opacity: 0 }} animate={{ opacity: phase === 'done' ? 1 : 0 }} aria-hidden="true" />}
        <div className="absolute -bottom-1 left-0 flex w-full translate-y-full items-center pt-2 font-mono text-[11px]">
          <span className="text-blue" style={{ width: `${phoneFrac * 100}%` }}>← 390px {t(lang, L('phone', 'утас'))} →</span>
          {phase === 'done' && <motion.span className="text-fail" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>← {content}px {t(lang, L('content', 'агуулга'))}</motion.span>}
        </div>
      </div>
    </div>
  );
}

function NoneView({ lang }: { lang: Lang }) {
  return (
    <div className="dots absolute inset-0 grid place-items-center bg-sunk p-6">
      <div className="relative max-w-[360px] rounded-xl border border-dashed border-line-2 bg-card/80 p-6 text-center">
        <span className="brk" style={{ inset: 0 }} aria-hidden="true" />
        <p className="text-[28px] text-wait">◌</p>
        <p className="mt-2 text-[15px] font-medium">{t(lang, L('No approved check covers this requirement', 'Батлагдсан шалгалт энэ шаардлагыг хамраагүй'))}</p>
        <p className="mt-2 text-[13px] leading-relaxed text-mute">{t(lang, L('It stays open in the report and is never counted as passed. Add access or ask a person to check it.', 'Тайланд нээлттэй үлдэж, хэзээ ч тэнцсэнд тооцогдохгүй. Хандалт нэмэх эсвэл хүнээр шалгуулна.'))}</p>
      </div>
    </div>
  );
}

const LOG: Record<Kind, ReturnType<typeof L>[]> = {
  screen: [L('open /login', '/login нээх'), L('sign in as Patient', 'Patient-ээр нэвтрэх'), L('open the page under test', 'шалгах хуудсыг нээх'), L('compare with the requirement', 'шаардлагатай тулгах'), L('repeat once on failure', 'алдаа гарвал нэг удаа давтах')],
  http: [L('read openapi.json', 'openapi.json унших'), L('send without credentials', 'нэвтрэлтгүй илгээх'), L('compare status code', 'статус кодыг тулгах'), L('repeat on failure', 'алдаа гарвал давтах')],
  json: [L('read openapi.json', 'openapi.json унших'), L('request with test credentials', 'тест нэвтрэлтээр хүсэх'), L('validate the response format', 'хариуны форматыг шалгах')],
  layout: [L('open the page at 1366px', '1366px-д нээх'), L('resize to 390px and 768px', '390px, 768px болгох'), L('measure content width', 'агуулгын өргөнийг хэмжих')],
  none: [L('look for an approved check', 'батлагдсан шалгалт хайх'), L('none found — keep it open', 'олдсонгүй — нээлттэй үлдээх')],
};

/* ---- evidence drawer ---- */
function Drawer({ open, close, c, run, lang }: { open: boolean; close: () => void; c: Case; run: Run; lang: Lang }) {
  const panel = useDialog(open, close);
  const phone = useMedia('(max-width: 767px)');
  const f = caseFinding(run, c.id);
  const r = req(run, c.id);
  const shots = c.shots ? [c.shots[run.tag]] : f?.evidence ?? [];
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80]" initial={{ opacity: 1 }} exit={{ opacity: 1 }}>
          <motion.div className="absolute inset-0 bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="drawer-h"
            className={`absolute flex flex-col bg-card shadow-2xl ${phone ? 'inset-x-0 bottom-0 max-h-[88vh] rounded-t-2xl' : 'inset-y-0 right-0 w-[min(560px,92vw)] border-l border-line'}`}
            initial={phone ? { y: '100%' } : { x: '100%' }} animate={phone ? { y: 0 } : { x: 0 }} exit={phone ? { y: '100%' } : { x: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 40 }}
            drag={phone ? 'y' : false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }} onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) close(); }}>
            {phone && <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-line-2" aria-hidden="true" />}
            <div className="flex items-center gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0"><p className="k">{c.id} · {run.tag}</p><h3 id="drawer-h" className="mt-0.5 truncate text-[16px] font-semibold">{t(lang, r.statement)}</h3></div>
              <button type="button" onClick={close} className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line-2" aria-label={t(lang, L('Close', 'Хаах'))} data-autofocus>✕</button>
            </div>
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
              {shots.length > 0 ? shots.slice(0, 3).map((id) => (
                <figure key={id} className="overflow-hidden rounded-lg border border-line"><img src={evidenceSrc(run, id)} alt={`${id}: ${run.evidence[id]?.label}`} className="block w-full bg-white" loading="lazy" /><figcaption className="flex justify-between bg-sunk px-3 py-2 font-mono text-[11.5px]"><span className="text-blue">{id}</span><span className="text-mute">{run.evidence[id]?.label}</span></figcaption></figure>
              )) : <p className="rounded-lg bg-sunk p-4 text-[13.5px] text-ink-2">{t(lang, L('This check has no screenshot: it is recorded as a request and response.', 'Энэ шалгалт дэлгэцийн зураггүй: хүсэлт ба хариу хэлбэрээр бүртгэгдсэн.'))}</p>}
              {f ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-lg bg-sunk p-4"><p className="k text-pass">{t(lang, L('Expected', 'Хүлээсэн'))}</p><p className="mt-1.5 text-[14px]">{t(lang, f.expected)}</p></div><div className="rounded-lg bg-sunk p-4"><p className="k text-fail">{t(lang, L('Observed', 'Ажигласан'))}</p><p className="mt-1.5 text-[14px] break-words">{t(lang, f.observed)}</p></div></div>
                  <div><p className="k">{t(lang, L('Steps to reproduce', 'Давтах алхам'))}</p><ol className="mt-2 list-decimal space-y-1 pl-5 text-[14px] text-ink-2">{f.steps[lang].map((s, i) => <li key={i}>{s}</li>)}</ol></div>
                  {f.remediation[lang] && <div className="rounded-lg border border-line p-4"><p className="k">{t(lang, L('For the developer', 'Хөгжүүлэгчид'))}</p><p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{f.remediation[lang]}</p></div>}
                </>
              ) : <p className="text-[14px] text-ink-2">{reason(r, lang)}</p>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Workbench({ lang }: { lang: Lang }) {
  const reduced = useReducedMotion();
  const [sel, setSel] = useState(0);
  const [ver, setVer] = useState<'v1' | 'v2'>('v1');
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>(reduced ? 'done' : 'idle');
  const [drawer, setDrawer] = useState(false);
  const [logN, setLogN] = useState(0);
  const c = CASES[sel]; const run = RUNS[ver]; const r = req(run, c.id); const v = verdict(r.status); const f = caseFinding(run, c.id);
  const timers = useRef<number[]>([]);
  const runCheck = useCallback(() => {
    timers.current.forEach(clearTimeout); timers.current = [];
    if (reduced) { setPhase('done'); setLogN(LOG[CASES[sel].kind].length); return; }
    setPhase('idle'); setLogN(0);
    const n = LOG[CASES[sel].kind].length;
    timers.current.push(window.setTimeout(() => setPhase('running'), 80));
    const c0 = CASES[sel]; const dur = c0.kind === 'screen' ? replayLength(c0.id) : c0.kind === 'layout' ? 2200 : 1650;
    for (let i = 1; i <= n; i++) timers.current.push(window.setTimeout(() => setLogN(i), 80 + i * ((dur - 150) / n)));
    timers.current.push(window.setTimeout(() => setPhase('done'), dur));
  }, [sel, reduced]);
  useEffect(() => { runCheck(); return () => timers.current.forEach(clearTimeout); }, [sel, ver, runCheck]);
  const list = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = (sel + (e.key === 'ArrowDown' ? 1 : -1) + CASES.length) % CASES.length; setSel(n); list.current?.querySelectorAll<HTMLElement>('[role=option]')[n]?.focus(); }
  };
  const view = { screen: ScreenView, http: HttpView, json: JsonView, layout: LayoutView, none: () => <NoneView lang={lang} /> }[c.kind];
  return (
    <div className="surface overflow-hidden" role="region" aria-label={t(lang, L('Interactive sample inspection (synthetic)', 'Интерактив жишээ шалгалт (synthetic)'))}>
      {/* window bar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-canvas px-4 py-3">
        <span className="flex items-center gap-2 text-[13.5px] font-medium"><span className="h-2 w-2 rounded-full bg-blue" />Example Dental</span>
        <span className="pill bg-sunk text-mute">{t(lang, L('Synthetic demo · fictional app', 'Synthetic үзүүлэн · зохиомол апп'))}</span>
        <LayoutGroup id="bver">
          <div className="ml-auto flex rounded-lg bg-sunk p-0.5" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>
            {(['v1', 'v2'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={ver === k} onClick={() => setVer(k)} className="relative h-8 rounded-md px-3 text-[13px] font-medium">
                {ver === k && <motion.span layoutId="bverpill" className="absolute inset-0 rounded-md bg-card shadow-sm ring-1 ring-line" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                <span className={`relative ${ver === k ? 'text-ink' : 'text-mute'}`}>{k === 'v1' ? t(lang, L('v1 · as delivered', 'v1 · хүлээлгэсэн')) : t(lang, L('v2 · after the fix', 'v2 · зассаны дараа'))}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)_320px]">
        {/* requirements */}
        <div className="border-b border-line lg:border-r lg:border-b-0">
          <p className="k hidden px-4 pt-4 pb-2 lg:block">{t(lang, L('Requirements · pick one', 'Шаардлага · нэгийг сонго'))}</p>
          <div ref={list} role="listbox" aria-label={t(lang, L('Requirements', 'Шаардлагууд'))} onKeyDown={onKey} className="noscroll flex gap-2 overflow-x-auto p-3 lg:block lg:space-y-0.5 lg:overflow-visible lg:p-2">
            {CASES.map((x, i) => {
              const xv = verdict(req(run, x.id).status); const on = i === sel;
              return (
                <button key={x.id} role="option" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => setSel(i)}
                  className={`relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors lg:w-full ${on ? '' : 'hover:bg-sunk'} max-lg:border max-lg:border-line`}>
                  {on && <motion.span layoutId="bsel" className="absolute inset-0 rounded-lg bg-blue-soft ring-1 ring-[color-mix(in_oklab,var(--b-blue)_35%,transparent)]" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                  <span className={`relative grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] s-${xv}`} aria-label={t(lang, VT[xv])}>{GLYPH[xv]}</span>
                  <span className="relative min-w-0"><span className="block text-[13.5px] leading-snug font-medium whitespace-nowrap lg:whitespace-normal">{t(lang, x.short)}</span><span className="k mt-0.5 hidden lg:block">{x.id}</span></span>
                </button>
              );
            })}
          </div>
          <p className="k hidden px-4 pb-4 lg:block"><span className="kbd">↑</span> <span className="kbd">↓</span> {t(lang, L('to move', 'шилжих'))}</p>
        </div>

        {/* live view */}
        <div className="flex min-w-0 flex-col border-b border-line lg:border-b-0">
          <div className="relative aspect-[16/11] w-full overflow-hidden sm:aspect-[16/9] lg:aspect-auto lg:min-h-[400px] lg:flex-1">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={`${c.id}-${ver}`} className="absolute inset-0" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease: E }}>
                {view({ c, run, phase, lang })}
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="flex items-center gap-3 border-t border-line bg-canvas px-4 py-2.5 font-mono text-[11.5px]" aria-live="off">
            <span className={`h-2 w-2 shrink-0 rounded-full ${phase === 'running' ? 'animate-pulse bg-blue' : phase === 'done' ? 'bg-ink' : 'bg-line-2'}`} />
            {/* no fading mask (its faded words failed contrast at 390 px): phones show the current step, cut with an ellipsis */}
            <div className="flex min-w-0 flex-1 gap-4 overflow-hidden whitespace-nowrap text-mute">
              {LOG[c.kind].slice(0, logN).map((l, i) => <motion.span key={i} initial={{ y: 4 }} animate={{ y: 0 }} className={`${i === logN - 1 ? 'min-w-0 truncate' : 'hidden shrink-0 md:inline'} ${i === logN - 1 && phase === 'running' ? 'text-ink' : ''}`}>{String(i + 1).padStart(2, '0')} {t(lang, l)}</motion.span>)}
            </div>
            <button type="button" onClick={runCheck} className="shrink-0 rounded-md px-2 py-1 text-blue hover:bg-blue-soft">{t(lang, L('↻ Run again', '↻ Дахин'))}</button>
          </div>
        </div>

        {/* verdict */}
        <div className="flex flex-col p-5 lg:border-l lg:border-line">
          <p className="k">{c.id}{r.importance === 'critical' && <span className="text-fail"> · {t(lang, L('critical', 'чухал'))}</span>}</p>
          <p className="mt-2 text-[17px] leading-snug font-semibold tracking-[-0.01em]">{t(lang, r.statement)}</p>
          <div className="mt-5 min-h-[64px]">
            <AnimatePresence mode="wait" initial={false}>
              {phase === 'done' ? (
                <motion.div key={`${c.id}-${ver}-v`} initial={{ scale: 1.25, opacity: 0, rotate: -4 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[20px] font-semibold s-${v}`} aria-live="polite">{GLYPH[v]} {t(lang, VT[v])}</motion.div>
              ) : (
                <motion.div key="wait" className="space-y-2 pt-1" exit={{ opacity: 0 }} aria-hidden="true"><div className="skeleton h-9 w-40" /></motion.div>
              )}
            </AnimatePresence>
          </div>
          <dl className="mt-5 space-y-3 text-[13.5px]">
            <div><dt className="k">{t(lang, L('Expected', 'Хүлээсэн'))}</dt><dd className="mt-1 text-ink-2">{f ? t(lang, f.expected) : c.kind === 'none' ? '—' : t(lang, L('As the requirement states', 'Шаардлагад бичсэнээр'))}</dd></div>
            <div><dt className="k">{t(lang, L('Observed', 'Ажигласан'))}</dt><dd className="mt-1 break-words text-ink-2">{phase === 'done' ? (f ? t(lang, f.observed).slice(0, 140) : reason(r, lang)) : '…'}</dd></div>
          </dl>
          <div className="mt-auto flex flex-wrap gap-2 pt-6">
            <button type="button" onClick={() => setDrawer(true)} disabled={c.kind === 'none'} className="btn btn-ink h-9 flex-1 text-[13.5px] disabled:opacity-40">{t(lang, L('Open evidence', 'Нотолгоо нээх'))}</button>
            <button type="button" onClick={() => setVer(ver === 'v1' ? 'v2' : 'v1')} className="btn btn-line h-9 flex-1 text-[13.5px]">{ver === 'v1' ? t(lang, L('See the fix', 'Засварыг харах')) : t(lang, L('Back to v1', 'v1 руу буцах'))}</button>
          </div>
          <div className="mt-4 flex items-center gap-2 font-mono text-[11.5px] text-mute">
            {(['v1', 'v2'] as const).map((k, i) => { const kv = verdict(req(RUNS[k], c.id).status); return <span key={k} className="flex items-center gap-2">{i > 0 && <span aria-hidden="true">→</span>}<span className={`pill s-${kv} h-6`}>{k} {GLYPH[kv]}</span></span>; })}
          </div>
        </div>
      </div>
      <Drawer open={drawer} close={() => setDrawer(false)} c={c} run={run} lang={lang} />
    </div>
  );
}
