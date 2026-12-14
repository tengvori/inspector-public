// Direction B — signed-in prototype: an inbox of decisions, a first-use checklist and a three-pane report.
import { useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { HERO, RUNS, V1, V2, areaName, delta, evidenceSrc, groupOf, reason, stateLabel, verdict, type Lang, type Verdict, fmtDate } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';
import { useReport, type Filter } from '../shared/report';
import { useMedia } from '../shared/hooks';
import { Mark } from '../shared/Mark';
import { Palette, ThemeButton, usePaletteHotkey, useTheme } from './Shell';

const E = [0.25, 1, 0.5, 1] as const;
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };
const GLYPH: Record<Verdict, string> = { verified: '✓', failed: '✕', unchecked: '◌' };
const day = (iso: string, lang: Lang) => fmtDate(iso, lang);

function Ring({ parts, size = 120, label }: { parts: { v: number; c: string }[]; size?: number; label: ReactNode }) {
  const total = parts.reduce((a, p) => a + p.v, 0); const r = 44; const C = 2 * Math.PI * r; let acc = 0;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--b-sunk)" strokeWidth="9" />
        {parts.map((p, i) => { const len = (p.v / total) * C; const off = acc; acc += len; return <motion.circle key={i} cx="50" cy="50" r={r} fill="none" stroke={p.c} strokeWidth="9" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} initial={{ strokeDashoffset: -off + len }} animate={{ strokeDashoffset: -off }} transition={{ delay: 0.1 + i * 0.12, duration: 0.7, ease: E }} />; })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{label}</div>
    </div>
  );
}

function Shell({ lang, here, crumbs, children }: { lang: Lang; here: string; crumbs: ReactNode; children: ReactNode }) {
  const theme = useTheme();
  const [pal, setPal] = useState(false);
  usePaletteHotkey(setPal);
  const nav = [
    { k: 'inbox', to: '/app', l: L('Inbox', 'Ирсэн'), n: 2 },
    { k: 'report', to: '/app/report', l: L('Reports', 'Тайлан') },
    { k: 'new', to: '/app/new', l: L('New inspection', 'Шинэ шалгалт') },
  ];
  return (
    <div className="min-h-screen bg-bg md:grid md:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-1 border-r border-line bg-canvas p-3 md:flex">
        <a href={href(lang, '/')} className="mb-3 flex items-center gap-2 px-2 py-2 no-underline"><Mark size={18} /><b className="text-[15px]">tengvori</b></a>
        <button type="button" onClick={() => setPal(true)} className="mb-3 flex h-9 items-center gap-2 rounded-lg border border-line bg-card px-2.5 text-[13px] text-mute">{t(lang, L('Search…', 'Хайх…'))}<span className="kbd ml-auto">Ctrl K</span></button>
        <LayoutGroup id="bside">
          {nav.map((n) => (
            <a key={n.k} href={href(lang, n.to)} className="relative flex items-center gap-2 rounded-lg px-2.5 py-2 text-[14px] no-underline" aria-current={here === n.k ? 'page' : undefined}>
              {here === n.k && <motion.span layoutId="bsidehl" className="absolute inset-0 rounded-lg bg-card shadow-sm ring-1 ring-line" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
              <span className={`relative ${here === n.k ? 'text-ink' : 'text-ink-2'}`}>{t(lang, n.l)}</span>
              {n.n && <span className="relative ml-auto rounded-full bg-blue px-1.5 text-[11px] font-semibold text-on-blue">{n.n}</span>}
            </a>
          ))}
        </LayoutGroup>
        <p className="k mt-5 px-2.5">{t(lang, L('Projects', 'Төслүүд'))}</p>
        <a href={href(lang, '/app/report')} className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[14px] text-ink-2 no-underline hover:bg-sunk"><span className="h-2 w-2 rounded-full bg-fail" />Example Dental</a>
        <div className="mt-auto flex items-center gap-1 px-1">
          <ThemeButton lang={lang} theme={theme} />
          <a href={href(lang === 'en' ? 'mn' : 'en', here === 'report' ? '/app/report' : here === 'new' ? '/app/new' : '/app')} className="grid h-9 place-items-center rounded-lg px-2 font-mono text-[12px] text-mute no-underline hover:bg-sunk">{lang === 'en' ? 'MN' : 'EN'}</a>
          <span className="ml-auto truncate text-[12px] text-mute">{t(lang, L('Synthetic data', 'Synthetic өгөгдөл'))}</span>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-13 items-center gap-2 border-b border-line bg-[color-mix(in_oklab,var(--b-bg)_88%,transparent)] px-4 py-3 backdrop-blur md:px-6">
          <a href={href(lang, '/')} className="md:hidden" aria-label="Tengvori"><Mark size={18} /></a>
          <nav className="flex min-w-0 items-center gap-1.5 truncate text-[13.5px] text-mute" aria-label={t(lang, L('Breadcrumb', 'Зам'))}>{crumbs}</nav>
          <button type="button" onClick={() => setPal(true)} className="ml-auto grid h-9 w-9 place-items-center rounded-lg border border-line md:hidden" aria-label={t(lang, L('Search', 'Хайх'))}>⌕</button>
          <span className="md:hidden"><ThemeButton lang={lang} theme={theme} /></span>
        </header>
        <main id="main" tabIndex={-1} className="pb-20 outline-none md:pb-0">{children}</main>
      </div>
      <nav className="fixed inset-x-3 bottom-3 z-40 flex rounded-2xl border border-line bg-card/95 p-1 shadow-[var(--shadow)] backdrop-blur md:hidden" aria-label={t(lang, L('App', 'Апп'))}>
        {nav.map((n) => <a key={n.k} href={href(lang, n.to)} aria-current={here === n.k ? 'page' : undefined} className={`flex-1 rounded-xl py-2.5 text-center text-[13px] font-medium no-underline ${here === n.k ? 'bg-ink text-bg' : 'text-ink-2'}`}>{t(lang, n.l)}</a>)}
      </nav>
      <Palette open={pal} close={() => setPal(false)} lang={lang} theme={theme} />
    </div>
  );
}

/* ---------- Inbox ---------- */
function Inbox({ lang }: { lang: Lang }) {
  const still = V2.requirements.filter((r) => r.status === 'FAIL');
  const open = V2.requirements.filter((r) => verdict(r.status) === 'unchecked');
  const fixed = V1.requirements.filter((r) => delta(r.id) === 'fixed').length;
  const items = [
    { k: 'retest', dot: 'bg-fail', title: L(`Retest: ${still.length} requirements still fail`, `Дахин шалгалт: ${still.length} шаардлага хангаагүй хэвээр`), sub: L(`Example Dental · v2 · ${fixed} fixed`, `Example Dental · v2 · ${fixed} засагдсан`), at: V2.generatedAt },
    { k: 'open', dot: 'bg-wait', title: L(`${open.length} requirements need a person or more access`, `${open.length} шаардлагад хүн эсвэл нэмэлт хандалт хэрэгтэй`), sub: L('Never counted as passed', 'Хэзээ ч тэнцсэнд тооцогдохгүй'), at: V2.generatedAt },
    { k: 'v1', dot: 'bg-line-2', title: L(`Inspection finished: ${V1.counts.failed} failed`, `Шалгалт дууслаа: ${V1.counts.failed} хангаагүй`), sub: L('Example Dental · v1 · read', 'Example Dental · v1 · уншсан'), at: V1.generatedAt },
  ] as const;
  const [sel, setSel] = useState<(typeof items)[number]['k']>('retest');
  const wide = useMedia('(min-width: 1024px)');
  const [showPreview, setShowPreview] = useState(false);
  const preview = (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={sel} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.2, ease: E }} className="p-5 md:p-8">
        {sel === 'retest' && (
          <>
            <p className="k">Example Dental · v2 · {day(V2.generatedAt, lang)}</p>
            <h2 className="mt-2 text-[24px] leading-tight font-semibold tracking-[-0.025em]">{t(lang, L('Not ready to accept yet', 'Хүлээж авахад хараахан бэлэн биш'))}</h2>
            <div className="mt-6 flex flex-wrap items-center gap-8">
              <Ring parts={[{ v: V2.counts.verified, c: 'var(--b-pass)' }, { v: V2.counts.failed, c: 'var(--b-fail)' }, { v: V2.counts.notVerified, c: 'var(--b-wait)' }]} label={<span><b className="block text-[26px] leading-none">{V2.counts.verified}/{V2.counts.total}</b><span className="text-[11.5px] text-mute">{t(lang, L('verified', 'батлагдсан'))}</span></span>} />
              <ul className="space-y-1.5 text-[14px]"><li><b className="text-pass">{V2.counts.verified}</b> {t(lang, L('verified', 'баталгаажсан'))}</li><li><b className="text-fail">{V2.counts.failed}</b> {t(lang, L('still failing', 'хангаагүй хэвээр'))}</li><li><b className="text-wait">{V2.counts.notVerified}</b> {t(lang, L('not checked', 'шалгаагүй'))}</li></ul>
            </div>
            <p className="k mt-8">{t(lang, L('Still failing', 'Хангаагүй хэвээр'))}</p>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line bg-card">
              {still.map((r) => <li key={r.id}><a href={href(lang, '/app/report') + '?v=v2&id=' + r.id} className="flex items-center gap-3 px-4 py-3 text-[14px] no-underline hover:bg-canvas"><span className="pill s-failed">✕</span><span className="min-w-0 flex-1 truncate">{t(lang, r.statement)}</span><span className="text-mute">→</span></a></li>)}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2"><a href={href(lang, '/app/report') + '?v=v2'} className="btn btn-ink">{t(lang, L('Open the report', 'Тайлан нээх'))}</a><span className="btn btn-line cursor-default opacity-70">{t(lang, L('Send to developer (prototype)', 'Хөгжүүлэгчид илгээх (прототип)'))}</span></div>
          </>
        )}
        {sel === 'open' && (
          <>
            <p className="k">{t(lang, L('Open items', 'Нээлттэй зүйлс'))}</p>
            <h2 className="mt-2 text-[24px] leading-tight font-semibold tracking-[-0.025em]">{t(lang, L('These were not checked automatically', 'Эдгээрийг автоматаар шалгаагүй'))}</h2>
            <ul className="mt-6 space-y-3">{open.map((r) => <li key={r.id} className="rounded-xl border border-line bg-card p-4"><p className="text-[15px] font-medium">{t(lang, r.statement)}</p><p className="mt-1 text-[13.5px] text-mute">{reason(r, lang)}{r.source ? ` · ${r.source}` : ''}</p></li>)}</ul>
          </>
        )}
        {sel === 'v1' && (
          <>
            <p className="k">Example Dental · v1 · {day(V1.generatedAt, lang)}</p>
            <h2 className="mt-2 text-[24px] leading-tight font-semibold tracking-[-0.025em]">{t(lang, L('First inspection', 'Анхны шалгалт'))}</h2>
            <p className="mt-3 text-[14.5px] text-ink-2">{t(lang, L(`${V1.checksRun} checks on ${V1.pages.inspected} pages as 2 test roles. ${V1.counts.failed} failed, including a Patient opening the clinic’s staff dashboard.`, `2 тест эрхээр ${V1.pages.inspected} хуудсанд ${V1.checksRun} шалгалт. ${V1.counts.failed} нь хангаагүй — үүнд Patient эмнэлгийн ажилтны самбарыг нээсэн нь орно.`))}</p>
            <figure className="mt-5 overflow-hidden rounded-xl border border-line"><div className="relative aspect-[16/6] bg-white"><img src={evidenceSrc(V1, HERO.v1Evidence)} alt={t(lang, L('Evidence E10: staff dashboard opened for a Patient', 'E10: Patient-д ажилтны самбар нээгдсэн'))} className="absolute inset-0 h-full w-full origin-top-left scale-[1.9] object-cover object-left-top" loading="lazy" /></div><figcaption className="bg-sunk px-3 py-2 font-mono text-[11.5px] text-mute">E10</figcaption></figure>
            <a href={href(lang, '/app/report') + '?v=v1'} className="btn btn-line mt-5">{t(lang, L('Open v1 report', 'v1 тайлан нээх'))}</a>
          </>
        )}
      </motion.div>
    </AnimatePresence>
  );
  return (
    <div className="lg:grid lg:min-h-[calc(100vh-53px)] lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <div className="border-line lg:border-r">
        <div className="px-4 pt-6 pb-3 md:px-6"><h1 className="text-[22px] font-semibold tracking-[-0.02em]">{t(lang, L('Good to see you, Saraa', 'Сайн байна уу, Сараа'))}</h1><p className="mt-1 text-[14px] text-mute">{t(lang, L('Two things need your decision.', 'Хоёр зүйл таны шийдвэрийг хүлээж байна.'))}</p></div>
        <LayoutGroup id="inbox">
          <ul className="space-y-1 px-2 pb-4 md:px-3">
            {items.map((it, i) => (
              <motion.li key={it.k} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
                <button type="button" onClick={() => { setSel(it.k); setShowPreview(true); }} aria-current={sel === it.k && wide ? 'true' : undefined} className="relative flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left">
                  {sel === it.k && wide && <motion.span layoutId="inboxhl" className="absolute inset-0 rounded-xl bg-card shadow-sm ring-1 ring-line" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                  <span className={`relative mt-1.5 h-2 w-2 shrink-0 rounded-full ${it.dot}`} />
                  <span className="relative min-w-0 flex-1"><span className="block text-[14.5px] leading-snug font-medium">{t(lang, it.title)}</span><span className="mt-0.5 block text-[12.5px] text-mute">{t(lang, it.sub)}</span></span>
                  <span className="relative font-mono text-[11px] text-mute">{day(it.at, lang)}</span>
                </button>
              </motion.li>
            ))}
          </ul>
        </LayoutGroup>
        <div className="mx-3 mb-6 rounded-xl border border-dashed border-line-2 p-4 text-[13.5px] text-mute md:mx-4">{t(lang, L('Projects: Example Dental (fictional). Add your own software to see it here.', 'Төсөл: Example Dental (зохиомол). Өөрийн програмаа нэмбэл энд харагдана.'))} <a href={href(lang, '/app/new')} className="font-medium text-blue no-underline">{t(lang, L('Add software', 'Програм нэмэх'))}</a></div>
      </div>
      {wide ? <div className="min-w-0 bg-canvas">{preview}</div> : (
        <AnimatePresence>
          {showPreview && (
            <motion.div className="fixed inset-0 z-[60] overflow-y-auto bg-bg pb-24" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 400, damping: 40 }} role="dialog" aria-modal="true">
              <button type="button" onClick={() => setShowPreview(false)} className="m-4 btn btn-line h-9">← {t(lang, L('Inbox', 'Ирсэн'))}</button>
              {preview}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

/* ---------- First use ---------- */
function Start({ lang }: { lang: Lang }) {
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState('');
  const [ok, setOk] = useState(false);
  const steps = [L('Add the address', 'Хаяг нэмэх'), L('Confirm permission', 'Зөвшөөрөл батлах'), L('Review the plan', 'Төлөвлөгөө харах')];
  const valid = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/.test(url.trim());
  return (
    <div className="mx-auto max-w-[760px] px-4 py-10 md:py-16">
      <div className="flex items-center gap-5">
        <Ring size={72} parts={[{ v: step, c: 'var(--b-blue)' }, { v: 3 - step || 0.0001, c: 'var(--b-sunk)' }]} label={<b className="text-[15px]">{step}/3</b>} />
        <div><p className="k">{t(lang, L('Welcome, Nomin', 'Тавтай морил, Номин'))}</p><h1 className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.03em]">{t(lang, L('Add the software you want to check.', 'Шалгах програмаа нэмнэ үү.'))}</h1></div>
      </div>
      <ol className="mt-10 space-y-3">
        {steps.map((s, i) => (
          <li key={i} className={`surface overflow-hidden ${i > step ? 'text-mute' : ''}`}>
            <div className="flex items-center gap-3 px-5 py-4"><span className={`grid h-7 w-7 place-items-center rounded-full text-[12px] font-semibold ${i < step ? 's-verified' : i === step ? 'bg-blue text-on-blue' : 'bg-sunk text-mute'}`}>{i < step ? '✓' : i + 1}</span><span className="text-[15px] font-medium">{t(lang, s)}</span>{i < step && i === 0 && <span className="ml-auto truncate font-mono text-[12.5px] text-mute">{url}</span>}</div>
            <AnimatePresence initial={false}>
              {i === step && (
                <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.26, ease: E }} className="overflow-hidden">
                  <div className="border-t border-line px-5 py-5">
                    {i === 0 && <form onSubmit={(e) => { e.preventDefault(); if (valid) setStep(1); }} className="flex flex-col gap-3 sm:flex-row"><label className="sr-only" htmlFor="url">{t(lang, L('Website address', 'Вэбсайтын хаяг'))}</label><input id="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" inputMode="url" className="h-11 min-w-0 flex-1 rounded-lg border border-line-2 bg-card px-3 font-mono text-[14.5px] outline-none focus:border-blue" data-autofocus /><button type="submit" disabled={!valid} className="btn btn-ink h-11 disabled:opacity-40">{t(lang, L('Continue', 'Үргэлжлүүлэх'))}</button></form>}
                    {i === 1 && <div className="space-y-4"><label className="flex cursor-pointer items-start gap-3 text-[14.5px] text-ink-2"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1 accent-[var(--b-blue)]" />{t(lang, L('I own this website or have permission to have it inspected.', 'Энэ вэбсайт минийх эсвэл шалгуулах зөвшөөрөлтэй.'))}</label><button type="button" disabled={!ok} onClick={() => setStep(2)} className="btn btn-ink disabled:opacity-40">{t(lang, L('Confirm', 'Батлах'))}</button></div>}
                    {i === 2 && <div><ul className="space-y-2 text-[14.5px]">{[L('Up to 10 public pages', '10 хүртэл нийтийн хуудас'), L('Pages that fail to load, broken files', 'Нээгдэхгүй хуудас, эвдэрсэн файл'), L('Phone and tablet layout', 'Гар утас, таблетын харагдац'), L('Automated accessibility rules', 'Хүртээмжийн автомат дүрэм')].map((x, k) => <motion.li key={k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: k * 0.06 }} className="flex gap-2"><span className="text-pass">✓</span>{t(lang, x)}</motion.li>)}</ul><p className="mt-4 text-[13px] text-mute">{t(lang, L('Prototype: the free check would start here. Nothing is sent and no site is opened.', 'Прототип: үнэгүй шалгалт эндээс эхэлнэ. Юу ч илгээгдэхгүй, сайт нээгдэхгүй.'))}</p><button type="button" onClick={() => setStep(3)} className="btn btn-blue mt-4">{t(lang, L('Start the free check', 'Үнэгүй шалгалт эхлэх'))}</button></div>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </li>
        ))}
      </ol>
      <AnimatePresence>{step === 3 && <motion.p className="surface mt-4 p-5 text-[14.5px]" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{t(lang, L('Done — in the real app you would now see the check running. Meanwhile, explore the sample report.', 'Болсон — бодит апп-д одоо шалгалт явж буй харагдана. Түр зуур жишээ тайланг үзээрэй.'))} <a href={href(lang, '/app/report')} className="font-medium text-blue no-underline">{t(lang, L('Open sample report →', 'Жишээ тайлан →'))}</a></motion.p>}</AnimatePresence>
    </div>
  );
}

/* ---------- Report ---------- */
type Tab = 'overview' | 'evidence' | 'steps' | 'retest';
function Detail({ r, lang }: { r: ReturnType<typeof useReport>; lang: Lang }) {
  const [tab, setTab] = useState<Tab>('overview');
  const [shot, setShot] = useState(0);
  const q = r.current; const v = verdict(q.status); const f = r.findings[0];
  const ev = [...new Set([...(r.findings.flatMap((x) => x.evidence)), ...q.evidence])].slice(0, 6);
  const tabs: [Tab, ReturnType<typeof L>][] = [['overview', L('Overview', 'Тойм')], ['evidence', L(`Evidence · ${ev.length}`, `Нотолгоо · ${ev.length}`)], ['steps', L('Steps', 'Алхам')], ['retest', L('Retest', 'Дахин')]];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2"><span className={`pill s-${v}`}>{GLYPH[v]} {t(lang, VT[v])}</span>{q.importance === 'critical' && <span className="pill s-failed">{t(lang, L('Critical', 'Чухал'))}</span>}<span className="k ml-auto">{q.id}</span></div>
      <h2 className="mt-3 text-[24px] leading-tight font-semibold tracking-[-0.025em]">{t(lang, q.statement)}</h2>
      <p className="mt-2 text-[14px] text-mute">{t(lang, groupOf(q.id).name)} · {reason(q, lang)}</p>
      <LayoutGroup id="dtabs">
        <div className="noscroll mt-6 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
          {tabs.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="relative shrink-0 px-3 pt-1 pb-3 text-[14px]">
              <span className={tab === k ? 'text-ink' : 'text-mute hover:text-ink-2'}>{t(lang, l)}</span>
              {tab === k && <motion.span layoutId="dtabline" className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-ink" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
            </button>
          ))}
        </div>
      </LayoutGroup>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }} className="pt-6">
          {tab === 'overview' && (v === 'unchecked'
            ? <div className="rounded-xl border border-[color-mix(in_oklab,var(--b-wait)_40%,transparent)] bg-[color-mix(in_oklab,var(--b-wait)_7%,transparent)] p-5 text-[14.5px] leading-relaxed">{t(lang, L('Not checked automatically. It stays open and is never counted as passed — a person must check it, or more access is needed.', 'Автоматаар шалгаагүй. Нээлттэй үлдэж, хэзээ ч тэнцсэнд тооцогдохгүй — хүн шалгах эсвэл нэмэлт хандалт хэрэгтэй.'))}</div>
            : f ? <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-sunk p-5"><p className="k text-pass">{t(lang, L('Expected', 'Хүлээсэн'))}</p><p className="mt-2 text-[15px]">{t(lang, f.expected)}</p></div><div className="rounded-xl bg-sunk p-5"><p className="k text-fail">{t(lang, L('Observed', 'Ажигласан'))}</p><p className="mt-2 text-[15px] break-words">{t(lang, f.observed)}</p></div>{f.remediation[lang] && <div className="rounded-xl border border-line p-5 sm:col-span-2"><p className="k">{t(lang, L('For the developer', 'Хөгжүүлэгчид'))}</p><p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">{f.remediation[lang]}</p></div>}</div>
            : <p className="text-[15px] text-ink-2">{reason(q, lang)}</p>)}
          {tab === 'evidence' && (ev.length ? (
            <div>
              <div className="relative overflow-hidden rounded-xl border border-line bg-white">
                <motion.div className="flex" drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={0.2} onDragEnd={(_, i) => { if (i.offset.x < -60) setShot((s) => Math.min(ev.length - 1, s + 1)); if (i.offset.x > 60) setShot((s) => Math.max(0, s - 1)); }} animate={{ x: `${-shot * 100}%` }} transition={{ type: 'spring', stiffness: 320, damping: 36 }}>
                  {ev.map((id) => <div key={id} className="relative aspect-[16/10] w-full shrink-0"><img src={evidenceSrc(r.run, id)} alt={`${id}: ${r.run.evidence[id]?.label}`} className="pointer-events-none absolute inset-0 h-full w-full origin-top-left scale-[1.5] object-cover object-left-top" draggable={false} /></div>)}
                </motion.div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button type="button" disabled={shot === 0} onClick={() => setShot(shot - 1)} className="btn btn-line h-9 w-9 p-0 disabled:opacity-30" aria-label={t(lang, L('Previous', 'Өмнөх'))}>‹</button>
                <span className="font-mono text-[12px] text-mute">{ev[shot]} · {shot + 1}/{ev.length} · {r.run.evidence[ev[shot]]?.label}</span>
                <button type="button" disabled={shot === ev.length - 1} onClick={() => setShot(shot + 1)} className="btn btn-line ml-auto h-9 w-9 p-0 disabled:opacity-30" aria-label={t(lang, L('Next', 'Дараах'))}>›</button>
              </div>
              <p className="mt-2 text-[12px] text-mute">{t(lang, L('Swipe or use the arrows.', 'Хуруугаар гүйлгэх эсвэл сумаар.'))}</p>
            </div>
          ) : <p className="text-[14.5px] text-mute">{t(lang, L('Recorded as a request and response; no screenshot.', 'Хүсэлт, хариугаар бүртгэгдсэн; дэлгэцийн зураггүй.'))}</p>)}
          {tab === 'steps' && (f ? <ol className="space-y-2">{f.steps[lang].map((s, i) => <li key={i} className="flex gap-3 rounded-lg bg-sunk px-4 py-3 text-[14.5px]"><span className="font-mono text-[12px] text-blue">{i + 1}</span>{s}</li>)}</ol> : <p className="text-[14.5px] text-mute">{t(lang, L('No failure to reproduce.', 'Давтах алдаа алга.'))}</p>)}
          {tab === 'retest' && (
            <div className="flex items-center gap-4">
              {(['v1', 'v2'] as const).map((k, i) => <div key={k} className="flex items-center gap-4">{i > 0 && <span className="text-mute">→</span>}<div className="rounded-xl border border-line bg-card p-4"><p className="k">{k} · {day(RUNS[k].generatedAt, lang)}</p><span className={`pill mt-2 s-${r.retest[k]}`}>{GLYPH[r.retest[k]]} {t(lang, VT[r.retest[k]])}</span></div></div>)}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function Report({ lang, route }: { lang: Lang; route: Route }) {
  const r = useReport({ ver: route.params.get('v') === 'v2' ? 'v2' : 'v1', id: route.params.get('id') ?? HERO.id });
  const wide = useMedia('(min-width: 1024px)');
  const [sheet, setSheet] = useState(false);
  const FL: Record<Filter, ReturnType<typeof L>> = { all: L('All', 'Бүгд'), ...VT };
  return (
    <Shell lang={lang} here="report" crumbs={<><a href={href(lang, '/app/report')} className="no-underline hover:text-ink">{t(lang, L('Reports', 'Тайлан'))}</a><span>/</span><span className="text-ink">Example Dental</span></>}>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-4 md:px-6">
        <div className="min-w-0"><p className="k">{r.run.release}</p><p className="mt-0.5 text-[17px] font-semibold text-fail">{t(lang, L('Action required before acceptance', 'Хүлээн авахаас өмнө засвар шаардлагатай'))}</p></div>
        <div className="ml-auto flex items-center gap-4">
          <Ring size={44} parts={[{ v: r.run.counts.verified, c: 'var(--b-pass)' }, { v: r.run.counts.failed, c: 'var(--b-fail)' }, { v: r.run.counts.notVerified, c: 'var(--b-wait)' }]} label={null} key={r.ver} />
          <LayoutGroup id="rv"><div className="flex rounded-lg bg-sunk p-0.5" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>{(['v1', 'v2'] as const).map((k) => <button key={k} type="button" aria-pressed={r.ver === k} onClick={() => r.setVer(k)} className="relative h-8 rounded-md px-3 text-[13px] font-medium">{r.ver === k && <motion.span layoutId="rvp" className="absolute inset-0 rounded-md bg-card shadow-sm ring-1 ring-line" />}<span className={`relative ${r.ver === k ? '' : 'text-mute'}`}>{k}</span></button>)}</div></LayoutGroup>
        </div>
      </div>
      <div className="lg:grid lg:grid-cols-[360px_1fr_260px]">
        <div className="border-line lg:sticky lg:top-[53px] lg:h-[calc(100vh-53px)] lg:overflow-y-auto lg:border-r">
          <div className="noscroll flex gap-1.5 overflow-x-auto px-4 py-3 md:px-5">
            {(['all', 'failed', 'unchecked', 'verified'] as Filter[]).map((k) => <button key={k} type="button" aria-pressed={r.filter === k} onClick={() => r.setFilter(k)} className={`shrink-0 rounded-full border px-3 py-1 text-[13px] transition-colors ${r.filter === k ? 'border-ink bg-ink text-bg' : 'border-line text-ink-2 hover:border-line-2'}`}>{t(lang, FL[k])} {r.counts[k]}</button>)}
          </div>
          <LayoutGroup id="rlist">
            <ul className="px-2 pb-6 md:px-3">
              {r.groups.map((g) => (
                <li key={g.key}><p className="k px-3 pt-3 pb-1.5">{t(lang, g.name)}</p>
                  <ul>{g.items.map((q) => { const v = verdict(q.status); const on = q.id === r.sel; return (
                    <li key={q.id}><button type="button" onClick={() => { r.select(q.id); if (!wide) setSheet(true); }} className="relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left" aria-current={on && wide ? 'true' : undefined}>
                      {on && wide && <motion.span layoutId="rsel" className="absolute inset-0 rounded-lg bg-card shadow-sm ring-1 ring-line" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                      <span className={`relative grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] s-${v}`}>{GLYPH[v]}</span><span className="relative min-w-0 flex-1 text-[14px] leading-snug">{t(lang, q.statement)}</span>
                    </button></li>); })}</ul>
                </li>
              ))}
            </ul>
          </LayoutGroup>
        </div>
        {wide && (
          <>
            <div className="min-w-0 px-8 py-8"><AnimatePresence mode="wait" initial={false}><motion.div key={`${r.ver}-${r.sel}`} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} transition={{ duration: 0.18, ease: E }} className="max-w-[760px]"><Detail r={r} lang={lang} /></motion.div></AnimatePresence></div>
            <aside className="border-l border-line p-6 text-[13.5px]">
              <p className="k">{t(lang, L('Coverage', 'Хамрах хүрээ'))}</p>
              <ul className="mt-3 space-y-3">{r.run.coverage.map((c) => <li key={c.key}><p className="font-medium">{areaName(c, lang)}</p><p className="mt-0.5 text-[12.5px] text-mute">{stateLabel(c, lang)}</p></li>)}</ul>
              <p className="k mt-6">{t(lang, L('Run', 'Ажиллагаа'))}</p>
              <p className="mt-2 font-mono text-[12px] text-mute">{r.run.checksRun} checks · {r.run.pages.inspected} pages<br />{r.run.browser}</p>
            </aside>
          </>
        )}
      </div>
      {!wide && (
        <AnimatePresence>
          {sheet && (
            <motion.div className="fixed inset-0 z-[60]" initial={{ opacity: 1 }} exit={{ opacity: 1 }}>
              <motion.div className="absolute inset-0 bg-black/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSheet(false)} />
              <motion.div role="dialog" aria-modal="true" aria-label={t(lang, r.current.statement)} className="absolute inset-x-0 bottom-0 flex max-h-[92vh] flex-col rounded-t-2xl bg-bg shadow-2xl"
                initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 40 }} drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.5 }} onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) setSheet(false); }}>
                <div className="flex items-center gap-2 px-4 pt-2.5 pb-2"><span className="mx-auto h-1.5 w-10 rounded-full bg-line-2" aria-hidden="true" /></div>
                <div className="flex items-center gap-2 px-4 pb-2"><button type="button" onClick={() => setSheet(false)} className="btn btn-line h-9">← {t(lang, L('List', 'Жагсаалт'))}</button><span className="ml-auto font-mono text-[12px] text-mute">{r.idx + 1}/{r.list.length}</span></div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-6"><AnimatePresence mode="wait" initial={false}><motion.div key={r.sel} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}><Detail r={r} lang={lang} /></motion.div></AnimatePresence></div>
                <div className="flex gap-2 border-t border-line bg-card px-4 py-3"><button type="button" disabled={!r.hasPrev} onClick={r.prev} className="btn btn-line h-11 flex-1 disabled:opacity-30">‹ {t(lang, L('Previous', 'Өмнөх'))}</button><button type="button" disabled={!r.hasNext} onClick={r.next} className="btn btn-ink h-11 flex-1 disabled:opacity-30">{t(lang, L('Next', 'Дараах'))} ›</button></div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </Shell>
  );
}

export default function App({ route }: { route: Route }) {
  const { lang } = route; const sub = route.parts[1];
  if (sub === 'report') return <Report key={route.params.toString()} lang={lang} route={route} />;
  if (sub === 'new') return <Shell lang={lang} here="new" crumbs={<span className="text-ink">{t(lang, L('New inspection', 'Шинэ шалгалт'))}</span>}><Start lang={lang} /></Shell>;
  return <Shell lang={lang} here="inbox" crumbs={<span className="text-ink">{t(lang, L('Inbox', 'Ирсэн'))}</span>}><Inbox lang={lang} /></Shell>;
}
