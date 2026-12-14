// Direction A — signed-in prototype (synthetic workspace). Overview, first use and the report.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { HERO, RUNS, V1, V2, evidenceSrc, groupOf, reason, verdict, type Finding, type Lang, type Verdict, fmtDate } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';
import { useReport, type Filter, type ReportState } from '../shared/report';
import { useDialog, useMedia } from '../shared/hooks';
import { Mark } from '../shared/Mark';

const E = [0.25, 1, 0.5, 1] as const;
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };
const GLYPH: Record<Verdict, string> = { verified: '✓', failed: '✕', unchecked: '◌' };
const fmt = (iso: string, lang: Lang) => fmtDate(iso, lang, 'long');

const NAV = [
  { key: 'overview', path: '/app', label: L('Overview', 'Тойм'), icon: 'M3 3h5v5H3zM10 3h5v5h-5zM3 10h5v5H3zM10 10h5v5h-5z' },
  { key: 'report', path: '/app/report', label: L('Reports', 'Тайлан'), icon: 'M4 2h7l3 3v11H4zM7 8h5M7 11h5M7 14h3' },
  { key: 'usage', path: null, short: L('Usage', 'Кредит'), label: L('Usage & credits', 'Хэрэглээ, кредит'), icon: 'M3 15V9M8 15V5M13 15v-4' },
  { key: 'billing', path: null, label: L('Billing', 'Төлбөр'), icon: 'M2 5h14v9H2zM2 8h14' },
  { key: 'settings', path: null, label: L('Settings', 'Тохиргоо'), icon: 'M9 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 1v2M9 15v2M1 9h2M15 9h2' },
] as const;

function Icon({ d }: { d: string }) { return <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={d} /></svg>; }

function Toast({ msg, onDone }: { msg: string | null; onDone: () => void }) {
  useEffect(() => { if (!msg) return; const id = setTimeout(onDone, 2600); return () => clearTimeout(id); }, [msg, onDone]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex justify-center lg:bottom-6" aria-live="polite">
      <AnimatePresence>{msg && <motion.div className="rounded-lg border border-line-2 bg-panel-2 px-4 py-2.5 text-[13.5px] shadow-2xl" initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.18 }}>{msg}</motion.div>}</AnimatePresence>
    </div>
  );
}

function Shell({ lang, here, title, children, actions }: { lang: Lang; here: string; title: ReactNode; children: ReactNode; actions?: ReactNode }) {
  const [toast, setToast] = useState<string | null>(null);
  const done = useCallback(() => setToast(null), []);
  const notHere = t(lang, L('Not part of this prototype — the current app keeps this screen.', 'Энэ прототипт ороогүй — одоогийн апп энэ хуудсаа хэвээр хадгална.'));
  const item = (n: (typeof NAV)[number], mobile = false) => {
    const active = here === n.key;
    const cls = mobile ? `relative flex flex-1 flex-col items-center gap-1 py-2 text-[10.5px] ${active ? 'text-fg' : 'text-mute'}` : `relative flex items-center gap-3 rounded-lg px-3 py-2 text-[14px] no-underline transition-colors ${active ? 'text-fg' : 'text-fg-2 hover:bg-panel-2 hover:text-fg'}`;
    const inner = (<>{active && !mobile && <motion.span layoutId="railpill" className="absolute inset-0 rounded-lg bg-panel-2 ring-1 ring-line-2" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}<span className={`relative ${active ? 'text-trace' : ''}`}><Icon d={n.icon} /></span><span className="relative">{t(lang, mobile && 'short' in n ? n.short : n.label)}</span></>);
    return n.path ? <a key={n.key} href={href(lang, n.path)} className={cls} aria-current={active ? 'page' : undefined}>{inner}</a>
      : <button key={n.key} type="button" className={`${cls} text-left`} onClick={() => setToast(notHere)}>{inner}</button>;
  };
  return (
    <div className="min-h-screen bg-ink lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line px-3 py-4 lg:flex">
        <a href={href(lang, '/')} className="flex items-center gap-2.5 px-3 py-2 no-underline"><Mark size={20} className="text-trace" /><span className="font-semibold">tengvori</span></a>
        <div className="mx-3 mt-4 mb-3 rounded-lg border border-line px-3 py-2.5"><p className="lbl text-[10px]">{t(lang, L('Workspace', 'Ажлын орчин'))}</p><p className="mt-0.5 truncate text-[14px]">Saraa Dorj</p></div>
        <LayoutGroup id="rail"><nav className="flex flex-col gap-0.5" aria-label={t(lang, L('App', 'Апп'))}>{NAV.map((n) => item(n))}</nav></LayoutGroup>
        <div className="mt-auto space-y-2 px-3 text-[12px] text-mute">
          <a href={href(lang === 'en' ? 'mn' : 'en', here === 'report' ? '/app/report' : here === 'new' ? '/app/new' : '/app')} className="block no-underline hover:text-fg">{lang === 'en' ? 'Монгол хэл' : 'English'}</a>
          <p>{t(lang, L('Prototype · synthetic data', 'Прототип · synthetic өгөгдөл'))}</p>
        </div>
      </aside>
      <div className="min-w-0 pb-20 lg:pb-0">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-ink/85 px-4 backdrop-blur-md md:px-8">
          <a href={href(lang, '/')} className="lg:hidden" aria-label="Tengvori"><Mark size={20} className="text-trace" /></a>
          <div className="min-w-0 flex-1 truncate text-[14px] text-fg-2">{title}</div>
          {actions}
        </header>
        <main id="main" tabIndex={-1} className="outline-none">{children}</main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-panel/95 backdrop-blur lg:hidden" aria-label={t(lang, L('App', 'Апп'))}>{NAV.map((n) => item(n, true))}</nav>
      <Toast msg={toast} onDone={done} />
    </div>
  );
}

/* ---------- Overview (returning) ---------- */
const STAGES = [L('Plan approved', 'Төлөвлөгөө батлагдсан'), L('Signing in · 2 roles', 'Нэвтрэх · 2 эрх'), L('Pages', 'Хуудас'), L('API checks', 'API шалгалт'), L('Evidence', 'Нотолгоо'), L('Report', 'Тайлан')];
function RetestReplay({ lang }: { lang: Lang }) {
  const [p, setP] = useState(0);
  const [run, setRun] = useState(0);
  useEffect(() => { setP(0); const id = setInterval(() => setP((v) => (v >= 100 ? 100 : v + 1.25)), 70); return () => clearInterval(id); }, [run]);
  const stage = Math.min(STAGES.length - 1, Math.floor(p / (100 / STAGES.length)));
  const done = p >= 100;
  return (
    <div className="rounded-xl border border-line bg-panel p-5 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <div><p className="lbl">{t(lang, L('Retest · replay of the v2 run, sped up', 'Дахин шалгалт · v2-ийн хурдасгасан давталт'))}</p><p className="mt-1.5 text-[16px] font-medium">Example Dental · v2</p></div>
        <button type="button" onClick={() => setRun((r) => r + 1)} className="rounded-md border border-line-2 px-2.5 py-1.5 font-mono text-[11.5px] text-fg-2 hover:text-fg">{t(lang, L('Replay', 'Дахин'))}</button>
      </div>
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100} aria-label={t(lang, L('Retest progress', 'Дахин шалгалтын явц'))}>
        <div className="h-full origin-left rounded-full bg-trace transition-transform duration-75 ease-linear" style={{ transform: `scaleX(${p / 100})` }} />
      </div>
      <ol className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
        {STAGES.map((s, i) => (
          <li key={i} className={`flex items-center gap-2 text-[13px] transition-colors duration-300 ${i < stage || done ? 'text-fg' : i === stage ? 'text-trace' : 'text-mute'}`}>
            <span className="grid h-4 w-4 place-items-center" aria-hidden="true">{i < stage || done ? <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="text-pass">✓</motion.span> : i === stage ? <span className="h-2 w-2 animate-pulse rounded-full bg-trace" /> : <span className="h-1.5 w-1.5 rounded-full bg-line-2" />}</span>
            {t(lang, s)}{i === 2 && <span className="font-mono text-[11px] text-mute">{Math.min(V2.pages.inspected, Math.round((p / 50) * V2.pages.inspected))}/{V2.pages.inspected}</span>}
          </li>
        ))}
      </ol>
      <div className="mt-5 min-h-[60px] border-t border-line pt-4">
        <AnimatePresence mode="wait">
          {done ? (
            <motion.div key="done" className="flex flex-wrap items-center justify-between gap-3" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
              <p className="text-[14px]"><span className="text-pass">{V2.counts.verified} {t(lang, L('verified', 'батлагдсан'))}</span> · <span className="text-fail">{V2.counts.failed} {t(lang, L('still failing', 'хангаагүй хэвээр'))}</span> · <span className="text-wait">{V2.counts.notVerified} {t(lang, L('not checked', 'шалгаагүй'))}</span></p>
              <a href={href(lang, '/app/report')} className="font-mono text-[12.5px] text-trace no-underline hover:underline">{t(lang, L('Open report →', 'Тайлан нээх →'))}</a>
            </motion.div>
          ) : (
            <motion.div key="sk" className="space-y-2" exit={{ opacity: 0 }} aria-hidden="true"><div className="skeleton h-3 w-2/3" /><div className="skeleton h-3 w-1/3" /></motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function Overview({ lang }: { lang: Lang }) {
  const fixed = V1.requirements.filter((r) => r.status === 'FAIL' && V2.requirements.find((x) => x.id === r.id)!.status === 'PASS').length;
  const activity = [
    { at: V2.generatedAt, text: L(`Retest finished: ${fixed} fixed, ${V2.counts.failed} still failing`, `Дахин шалгалт дууслаа: ${fixed} засагдсан, ${V2.counts.failed} хангаагүй хэвээр`), tone: 'text-trace' },
    { at: V1.generatedAt, text: L(`Inspection finished: ${V1.counts.failed} failed, ${V1.counts.notVerified} not checked`, `Шалгалт дууслаа: ${V1.counts.failed} хангаагүй, ${V1.counts.notVerified} шалгаагүй`), tone: 'text-fail' },
    { at: V1.generatedAt, text: L(`${V1.checksRun} checks on ${V1.pages.inspected} pages as 2 roles`, `2 эрхээр ${V1.pages.inspected} хуудсанд ${V1.checksRun} шалгалт`), tone: 'text-mute' },
  ];
  return (
    <div className="mx-auto max-w-[1180px] px-4 py-8 md:px-8 md:py-10">
      <motion.h1 className="text-[28px] font-semibold tracking-[-0.03em] md:text-[34px]" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: E }}>{t(lang, L('Good to see you, Saraa.', 'Сайн байна уу, Сараа.'))}</motion.h1>
      <p className="mt-2 text-[15px] text-fg-2">{t(lang, L('One decision is waiting.', 'Нэг шийдвэр хүлээж байна.'))}</p>

      <motion.section className="relative mt-8 overflow-hidden rounded-2xl border border-fail/35 bg-[linear-gradient(120deg,rgb(255_90_74/.10),transparent_55%)] p-6 md:p-8" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.4, ease: E }} aria-labelledby="next-h">
        <p className="lbl text-fail">{t(lang, L('Next action', 'Дараагийн алхам'))}</p>
        <h2 id="next-h" className="mt-3 max-w-[30ch] text-[24px] leading-tight font-semibold tracking-[-0.025em] md:text-[30px]">{t(lang, L(`Don't accept Example Dental yet — ${V2.counts.failed} requirements still fail after the retest.`, `Example Dental-ыг хараахан хүлээж авахгүй — дахин шалгалтын дараа ${V2.counts.failed} шаардлага хангаагүй хэвээр.`))}</h2>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={href(lang, '/app/report')} className="btn btn-primary">{t(lang, L('Review what still fails', 'Хангаагүйг харах'))}</a>
          <span className="btn btn-ghost cursor-default opacity-70">{t(lang, L(`${V2.counts.notVerified} need a person or more access`, `${V2.counts.notVerified} нь хүн эсвэл нэмэлт хандалт шаардана`))}</span>
        </div>
        <div className="mt-8 flex items-end gap-6 border-t border-line pt-5" aria-label={t(lang, L('Failing requirements per run', 'Ажиллагаа бүрийн хангаагүй шаардлага'))}>
          {[V1, V2].map((r) => (
            <div key={r.tag} className="flex items-end gap-3">
              <div className="flex h-16 w-10 items-end rounded-md bg-line/60"><motion.div className="w-full rounded-md bg-fail" initial={{ height: 0 }} animate={{ height: `${(r.counts.failed / r.counts.total) * 100}%` }} transition={{ delay: 0.3, duration: 0.7, ease: E }} /></div>
              <div><p className="font-mono text-[22px] leading-none tabular-nums">{r.counts.failed}</p><p className="mt-1 font-mono text-[11px] text-mute">{r.tag} · {fmt(r.generatedAt, lang)}</p></div>
            </div>
          ))}
        </div>
      </motion.section>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <RetestReplay lang={lang} />
        <section className="rounded-xl border border-line bg-panel p-5 md:p-6" aria-labelledby="act-h">
          <h2 id="act-h" className="lbl">{t(lang, L('Activity', 'Үйл явдал'))}</h2>
          <ol className="relative mt-5 space-y-5 before:absolute before:top-1 before:bottom-1 before:left-[5px] before:w-px before:bg-line-2">
            {activity.map((a, i) => (
              <motion.li key={i} className="relative pl-6" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.07 }}>
                <span className={`absolute top-1.5 left-0 h-[11px] w-[11px] rounded-[3px] border border-current bg-ink ${a.tone}`} aria-hidden="true" />
                <p className="text-[14px] leading-snug">{t(lang, a.text)}</p><p className="mt-1 font-mono text-[11.5px] text-mute">{fmt(a.at, lang)}</p>
              </motion.li>
            ))}
          </ol>
        </section>
      </div>

      <section className="mt-6 rounded-xl border border-line bg-panel" aria-labelledby="proj-h">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 md:px-6"><h2 id="proj-h" className="lbl">{t(lang, L('Projects', 'Төслүүд'))}</h2><a href={href(lang, '/app/new')} className="font-mono text-[12px] text-fg-2 no-underline hover:text-fg">+ {t(lang, L('Add the software to check', 'Шалгах програм нэмэх'))}</a></div>
        <a href={href(lang, '/app/report')} className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-5 no-underline transition-colors hover:bg-panel-2 md:grid-cols-[1.5fr_1fr_1fr_auto] md:px-6">
          <div className="min-w-0"><p className="truncate text-[15.5px] font-medium">Example Dental booking app</p><p className="mt-0.5 truncate font-mono text-[12px] text-mute">example-dental.test · {t(lang, L('fictional', 'зохиомол'))}</p></div>
          <p className="hidden text-[13.5px] text-fg-2 md:block">{t(lang, L('Retest finished', 'Дахин шалгалт дууссан'))}</p>
          <div className="hidden gap-[3px] md:flex" aria-hidden="true">{V2.requirements.map((q) => <i key={q.id} className={`block h-5 w-1.5 rounded-[1px] ${q.status === 'PASS' ? 'bg-pass' : q.status === 'FAIL' ? 'bg-fail' : 'bg-line-2'}`} />)}</div>
          <span className="chip v-failed">{t(lang, L('Fixes needed', 'Засвар хэрэгтэй'))}</span>
        </a>
      </section>
    </div>
  );
}

/* ---------- First use ---------- */
function FirstUse({ lang }: { lang: Lang }) {
  const [url, setUrl] = useState('');
  const [ok, setOk] = useState(false);
  const [preview, setPreview] = useState(false);
  const valid = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/.test(url.trim());
  const steps = [L('Add the address', 'Хаягаа нэмэх'), L('Confirm you may test it', 'Шалгах эрхээ батлах'), L('Read the free check', 'Үнэгүй шалгалтаа унших')];
  const at = preview ? 2 : valid && ok ? 2 : valid ? 1 : 0;
  return (
    <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-10 md:px-8 lg:grid-cols-[1fr_420px] lg:py-16">
      <div>
        <p className="lbl">{t(lang, L('Welcome, Nomin', 'Тавтай морил, Номин'))}</p>
        <h1 className="mt-4 max-w-[18ch] text-[34px] leading-[1.05] font-semibold tracking-[-0.035em] md:text-[48px]">{t(lang, L('Add the software you want to check.', 'Шалгах програмаа нэмнэ үү.'))}</h1>
        <ol className="mt-10 space-y-1">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-4 py-2">
              <span className={`grid h-7 w-7 place-items-center rounded-md border font-mono text-[12px] transition-colors duration-300 ${i < at ? 'border-pass bg-pass/10 text-pass' : i === at ? 'border-trace text-trace' : 'border-line-2 text-mute'}`}>{i < at ? '✓' : i + 1}</span>
              <span className={`text-[16px] transition-colors ${i === at ? 'text-fg' : 'text-fg-2'}`}>{t(lang, s)}</span>
            </li>
          ))}
        </ol>
        <form className="mt-8 max-w-[520px] space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid && ok) setPreview(true); }}>
          <label className="block"><span className="text-[13.5px] text-fg-2">{t(lang, L('Website address', 'Вэбсайтын хаяг'))}</span>
            <input value={url} onChange={(e) => { setUrl(e.target.value); setPreview(false); }} inputMode="url" autoComplete="url" placeholder="https://" className="mt-2 h-12 w-full rounded-lg border border-line-2 bg-panel px-4 font-mono text-[15px] outline-none transition-colors focus:border-trace" /></label>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 has-[:checked]:border-trace/60">
            <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#ffb224]" />
            <span className="text-[14px] leading-snug text-fg-2">{t(lang, L('I own this website or have permission to have it inspected.', 'Энэ вэбсайт минийх эсвэл шалгуулах зөвшөөрөлтэй.'))}</span>
          </label>
          <button type="submit" disabled={!valid || !ok} className="btn btn-primary disabled:cursor-not-allowed disabled:opacity-40">{t(lang, L('Preview the free check', 'Үнэгүй шалгалтыг урьдчилан харах'))}</button>
          <p className="text-[12.5px] text-mute">{t(lang, L('Prototype: nothing is sent and no site is opened.', 'Прототип: юу ч илгээгдэхгүй, ямар ч сайт нээгдэхгүй.'))}</p>
        </form>
      </div>
      <aside className="lg:pt-24">
        <AnimatePresence mode="wait">
          {preview ? (
            <motion.div key="plan" className="rounded-xl border border-trace/40 bg-panel p-6" initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
              <p className="lbl text-trace">{t(lang, L('Plan preview', 'Төлөвлөгөө'))}</p>
              <p className="mt-2 truncate font-mono text-[14px]">{url.replace(/^https?:\/\//, '')}</p>
              <ul className="mt-5 space-y-3 text-[14px]">
                {[L('Up to 10 public pages', '10 хүртэл нийтийн хуудас'), L('Pages that fail to load and broken files', 'Нээгдэхгүй хуудас, эвдэрсэн файл'), L('Phone and tablet layout', 'Гар утас, таблетын харагдац'), L('Automated accessibility rules', 'Хүртээмжийн автомат дүрэм')].map((x, i) => (
                  <motion.li key={i} className="flex gap-3" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.12 + i * 0.07 }}><span className="text-pass">✓</span>{t(lang, x)}</motion.li>
                ))}
                <motion.li className="flex gap-3 text-mute" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}><span>◌</span>{t(lang, L('Signed-in pages, contracts and APIs are not part of the free check', 'Нэвтэрсний дараах хуудас, гэрээ, API үнэгүй шалгалтад орохгүй'))}</motion.li>
              </ul>
            </motion.div>
          ) : (
            <motion.div key="what" className="rounded-xl border border-line bg-panel p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <p className="lbl">{t(lang, L('What happens next', 'Дараа нь юу болох'))}</p>
              <p className="mt-3 text-[15px] leading-relaxed text-fg-2">{t(lang, L('You see the plan before anything runs. The free check reads public pages only — it never signs in, submits forms or changes data.', 'Юу ч ажиллахаас өмнө төлөвлөгөөг харна. Үнэгүй шалгалт зөвхөн нийтийн хуудсыг уншина — нэвтрэхгүй, маягт илгээхгүй, өгөгдөл өөрчлөхгүй.'))}</p>
              <a href={href(lang, '/app/report')} className="mt-5 inline-block font-mono text-[12.5px] text-trace no-underline hover:underline">{t(lang, L('See a finished sample report →', 'Бэлэн жишээ тайлан харах →'))}</a>
            </motion.div>
          )}
        </AnimatePresence>
      </aside>
    </div>
  );
}

/* ---------- Report ---------- */
function Lightbox({ open, close, items, start, lang }: { open: boolean; close: () => void; items: { id: string; src: string; label: string }[]; start: number; lang: Lang }) {
  const [i, setI] = useState(start);
  const [zoom, setZoom] = useState(false);
  useEffect(() => { setI(start); setZoom(false); }, [start, open]);
  const panel = useDialog(open, close);
  const it = items[i];
  return (
    <AnimatePresence>
      {open && it && (
        <motion.div className="fixed inset-0 z-[80] flex flex-col bg-black/85 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          onKeyDown={(e) => { if (e.key === 'ArrowRight') setI((v) => Math.min(items.length - 1, v + 1)); if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1)); }}>
          <div ref={panel} role="dialog" aria-modal="true" aria-label={`${t(lang, L('Evidence', 'Нотолгоо'))} ${it.id}`} className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 px-4 py-3 md:px-6">
              <span className="font-mono text-[13px] text-trace">{it.id}</span><span className="truncate text-[13.5px] text-fg-2">{it.label}</span>
              <span className="ml-auto font-mono text-[12px] text-mute">{i + 1}/{items.length}</span>
              <button type="button" onClick={() => setZoom((z) => !z)} className="h-9 rounded-md border border-line-2 px-3 font-mono text-[12px]" aria-pressed={zoom}>{zoom ? '1×' : '2×'}</button>
              <button type="button" onClick={close} className="grid h-9 w-9 place-items-center rounded-md border border-line-2" aria-label={t(lang, L('Close', 'Хаах'))} data-autofocus>✕</button>
            </div>
            <div className="relative min-h-0 flex-1 overflow-auto px-4 pb-4 md:px-6">
              <motion.img key={it.src} layoutId={`ev-${it.id}`} src={it.src} alt={`${it.id}: ${it.label}`} className={`mx-auto rounded-lg bg-white ${zoom ? 'max-w-none w-[200%] md:w-[160%]' : 'max-h-full w-full max-w-[1200px] object-contain'}`} transition={{ type: 'spring', stiffness: 300, damping: 32 }} onClick={() => setZoom((z) => !z)} />
            </div>
            {items.length > 1 && (
              <div className="flex justify-center gap-2 pb-5">
                <button type="button" disabled={i === 0} onClick={() => setI(i - 1)} className="btn btn-ghost h-10 disabled:opacity-30">←</button>
                <button type="button" disabled={i === items.length - 1} onClick={() => setI(i + 1)} className="btn btn-ghost h-10 disabled:opacity-30">→</button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function FindingBlock({ f, lang, onEvidence, run }: { f: Finding; lang: Lang; onEvidence: (i: number) => void; run: typeof V1 }) {
  return (
    <div className="mt-8 space-y-8">
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
        <div className="bg-panel p-5"><p className="lbl text-pass">{t(lang, L('Expected', 'Хүлээсэн'))}</p><p className="mt-2 text-[15px] leading-relaxed">{t(lang, f.expected)}</p></div>
        <div className="bg-panel p-5"><p className="lbl text-fail">{t(lang, L('Observed', 'Ажигласан'))}</p><p className="mt-2 text-[15px] leading-relaxed">{t(lang, f.observed)}</p></div>
      </div>
      {f.evidence.length > 0 && (
        <div>
          <p className="lbl">{t(lang, L('Evidence', 'Нотолгоо'))} · {f.evidence.length}</p>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            {f.evidence.slice(0, 6).map((id, i) => (
              <button key={id} type="button" onClick={() => onEvidence(i)} className="group overflow-hidden rounded-lg border border-line-2 bg-panel text-left transition-colors hover:border-trace">
                <div className="relative aspect-[16/9] overflow-hidden bg-white"><motion.img layoutId={`ev-${id}`} src={evidenceSrc(run, id)} alt="" loading="lazy" className="shot absolute inset-0 origin-top-left scale-[2] transition-transform duration-300 group-hover:scale-[2.08]" /></div>
                <div className="flex items-center justify-between px-3 py-2 font-mono text-[11.5px]"><span className="text-trace">{id}</span><span className="truncate pl-2 text-mute">{run.evidence[id]?.label}</span></div>
              </button>
            ))}
          </div>
        </div>
      )}
      {f.steps[lang].length > 0 && (
        <div><p className="lbl">{t(lang, L('How to reproduce', 'Давтан үзэх алхам'))}</p>
          <ol className="mt-3 space-y-2">{f.steps[lang].map((s, i) => <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-fg-2"><span className="font-mono text-[12px] text-mute">{String(i + 1).padStart(2, '0')}</span>{s}</li>)}</ol></div>
      )}
      {f.remediation[lang] && <div className="rounded-xl border border-line bg-panel-2 p-5"><p className="lbl">{t(lang, L('For the developer', 'Хөгжүүлэгчид'))}</p><p className="mt-2 text-[15px] leading-relaxed text-fg-2">{f.remediation[lang]}</p></div>}
    </div>
  );
}

function Detail({ r, lang, onEvidence }: { r: ReportState; lang: Lang; onEvidence: (ids: string[], i: number) => void }) {
  const q = r.current; const v = verdict(q.status);
  const ev = q.findings.length ? [] : q.evidence;
  return (
    <article aria-labelledby="det-h">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip v-${v}`}>{GLYPH[v]} {t(lang, VT[v])}</span>
        <span className="chip border border-line-2 text-fg-2">{t(lang, groupOf(q.id).name)}</span>
        {q.importance === 'critical' && <span className="chip border border-fail/40 text-fail">{t(lang, L('critical', 'чухал'))}</span>}
        <span className="ml-auto font-mono text-[11.5px] text-mute">{q.id}</span>
      </div>
      <h2 id="det-h" className="mt-4 text-[26px] leading-tight font-semibold tracking-[-0.025em] md:text-[30px]">{t(lang, q.statement)}</h2>
      <p className="mt-3 text-[15px] text-fg-2">{reason(q, lang)}{q.source && <span className="mt-1 block font-mono text-[12px] text-mute">{q.source}</span>}</p>
      {v === 'unchecked' && <div className="mt-6 rounded-xl border border-wait/40 bg-wait/[.06] p-5 text-[14.5px] leading-relaxed text-fg-2">{t(lang, L('This requirement was not checked automatically. It stays open in the report and is never counted as passed — a person must check it, or more access is needed.', 'Энэ шаардлагыг автоматаар шалгаагүй. Тайланд нээлттэй үлдэх бөгөөд хэзээ ч тэнцсэнд тооцогдохгүй — хүн шалгах эсвэл нэмэлт хандалт хэрэгтэй.'))}</div>}
      {r.findings.map((f) => <FindingBlock key={f.id} f={f} lang={lang} run={r.run} onEvidence={(i) => onEvidence(f.evidence, i)} />)}
      {ev.length > 0 && (
        <div className="mt-8"><p className="lbl">{t(lang, L('Evidence', 'Нотолгоо'))}</p>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">{ev.map((id, i) => (
            <button key={id} type="button" onClick={() => onEvidence(ev, i)} className="overflow-hidden rounded-lg border border-line-2 text-left hover:border-trace">
              <div className="relative aspect-[16/9] bg-white"><motion.img layoutId={`ev-${id}`} src={evidenceSrc(r.run, id)} alt="" loading="lazy" className="shot absolute inset-0 origin-top-left scale-[2]" /></div>
              <div className="px-3 py-2 font-mono text-[11.5px] text-trace">{id}</div>
            </button>))}</div></div>
      )}
      <div className="mt-10 rounded-xl border border-line p-5">
        <p className="lbl">{t(lang, L('Retest comparison', 'Дахин шалгалтын харьцуулалт'))}</p>
        <div className="mt-4 flex items-center gap-4">
          {(['v1', 'v2'] as const).map((k, i) => (
            <div key={k} className="flex items-center gap-4">
              {i === 1 && <span className="h-px w-10 bg-line-2" aria-hidden="true" />}
              <div><p className="font-mono text-[11.5px] text-mute">{k} · {fmt(RUNS[k].generatedAt, lang)}</p><span className={`chip mt-1.5 v-${r.retest[k]}`}>{GLYPH[r.retest[k]]} {t(lang, VT[r.retest[k]])}</span></div>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

function Report({ lang }: { lang: Lang }) {
  const r = useReport({ id: HERO.id });
  const wide = useMedia('(min-width: 1024px)');
  const [mobileDetail, setMobileDetail] = useState(false);
  const [box, setBox] = useState<{ ids: string[]; i: number } | null>(null);
  const items = (box?.ids ?? []).map((id) => ({ id, src: evidenceSrc(r.run, id), label: r.run.evidence[id]?.label ?? '' }));
  const filters: Filter[] = ['all', 'failed', 'unchecked', 'verified'];
  const FL: Record<Filter, ReturnType<typeof L>> = { all: L('All', 'Бүгд'), ...VT };
  const header = (
    <div className="border-b border-line px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="lbl">Example Dental booking app · {r.run.release}</p>
          <h1 className={`mt-2 text-[22px] font-semibold tracking-[-0.025em] md:text-[26px] ${r.run.counts.failed ? 'text-fail' : 'text-pass'}`}>{t(lang, L('Action required before acceptance', 'Хүлээн авахаас өмнө засвар шаардлагатай'))}</h1>
        </div>
        <LayoutGroup id="rver">
          <div className="flex rounded-lg border border-line-2 p-1" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>
            {(['v1', 'v2'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={r.ver === v} onClick={() => r.setVer(v)} className="relative h-8 rounded-md px-3 font-mono text-[12px]">
                {r.ver === v && <motion.span layoutId="rverpill" className="absolute inset-0 rounded-md bg-fg" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                <span className={`relative ${r.ver === v ? 'text-ink' : 'text-fg-2'}`}>{v === 'v1' ? 'v1' : t(lang, L('v2 · retest', 'v2 · дахин'))}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>
      </div>
      <div className="mt-5 flex h-2 gap-[3px]" aria-hidden="true">
        {r.run.requirements.map((q) => <motion.span key={q.id} layout className={`flex-1 rounded-[2px] ${q.status === 'PASS' ? 'bg-pass' : q.status === 'FAIL' ? 'bg-fail' : 'bg-line-2'}`} transition={{ duration: 0.35 }} />)}
      </div>
      <LayoutGroup id="filt">
        <div className="noscroll -mx-1 mt-5 flex gap-1 overflow-x-auto" role="tablist" aria-label={t(lang, L('Filter', 'Шүүлт'))}>
          {filters.map((f) => (
            <button key={f} role="tab" aria-selected={r.filter === f} onClick={() => r.setFilter(f)} className="relative shrink-0 px-3 py-2 text-[14px]">
              <span className={`relative ${r.filter === f ? 'text-fg' : 'text-mute hover:text-fg-2'}`}>{t(lang, FL[f])} <span className="font-mono text-[12px] text-mute">{r.counts[f]}</span></span>
              {r.filter === f && <motion.span layoutId="filtline" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-trace" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
            </button>
          ))}
        </div>
      </LayoutGroup>
    </div>
  );
  const list = (
    <nav aria-label={t(lang, L('Requirements', 'Шаардлагууд'))} className="py-2">
      {r.groups.map((g) => (
        <div key={g.key} className="mb-2">
          <p className="lbl px-4 pt-4 pb-2 md:px-6">{t(lang, g.name)} · {g.items.length}</p>
          <ul>
            {g.items.map((q) => { const v = verdict(q.status); const on = q.id === r.sel; return (
              <li key={q.id}>
                <button type="button" onClick={() => { r.select(q.id); setMobileDetail(true); }} aria-current={on && wide ? 'true' : undefined}
                  className={`relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors md:px-6 ${on && wide ? 'bg-panel-2' : 'hover:bg-panel'}`}>
                  {on && wide && <motion.span layoutId="selbar" className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-trace" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                  <span className={`mt-0.5 font-mono text-[13px] ${v === 'failed' ? 'text-fail' : v === 'verified' ? 'text-pass' : 'text-wait'}`} aria-label={t(lang, VT[v])}>{GLYPH[v]}</span>
                  <span className="min-w-0 flex-1"><span className="block text-[14.5px] leading-snug">{t(lang, q.statement)}</span><span className="mt-1 block truncate font-mono text-[11px] text-mute">{q.id}{q.importance === 'critical' ? ' · critical' : ''}</span></span>
                </button>
              </li>); })}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <Shell lang={lang} here="report" title={<>{t(lang, L('Reports', 'Тайлан'))} <span className="text-mute">/</span> Example Dental</>}>
      {header}
      {wide ? (
        <div className="grid grid-cols-[minmax(320px,400px)_1fr]">
          <div className="sticky top-14 h-[calc(100vh-56px)] overflow-y-auto border-r border-line">{list}</div>
          <div className="min-w-0 px-8 py-8 xl:px-12">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={`${r.ver}-${r.sel}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2, ease: E }} className="max-w-[820px]">
                <Detail r={r} lang={lang} onEvidence={(ids, i) => setBox({ ids, i })} />
                <div className="mt-10 flex justify-between border-t border-line pt-5">
                  <button type="button" disabled={!r.hasPrev} onClick={r.prev} className="btn btn-ghost h-10 disabled:opacity-30">← {t(lang, L('Previous', 'Өмнөх'))}</button>
                  <button type="button" disabled={!r.hasNext} onClick={r.next} className="btn btn-ghost h-10 disabled:opacity-30">{t(lang, L('Next', 'Дараах'))} →</button>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      ) : (
        <div className="relative overflow-hidden">
          <AnimatePresence initial={false} mode="popLayout">
            {!mobileDetail ? (
              <motion.div key="list" initial={{ x: '-30%', opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: '-30%', opacity: 0 }} transition={{ duration: 0.26, ease: E }}>{list}</motion.div>
            ) : (
              <motion.div key="detail" className="px-4 pt-4 pb-28" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
                <button type="button" onClick={() => setMobileDetail(false)} className="mb-4 flex h-10 items-center gap-2 rounded-lg border border-line-2 px-3 text-[14px]" data-autofocus>← {t(lang, L('All requirements', 'Бүх шаардлага'))}</button>
                <Detail r={r} lang={lang} onEvidence={(ids, i) => setBox({ ids, i })} />
              </motion.div>
            )}
          </AnimatePresence>
          {mobileDetail && (
            <div className="fixed inset-x-0 bottom-[57px] z-30 flex gap-2 border-t border-line bg-panel/95 px-4 py-3 backdrop-blur">
              <button type="button" disabled={!r.hasPrev} onClick={r.prev} className="btn btn-ghost h-11 flex-1 justify-center disabled:opacity-30">←</button>
              <span className="grid place-items-center font-mono text-[12px] text-mute">{r.idx + 1}/{r.list.length}</span>
              <button type="button" disabled={!r.hasNext} onClick={r.next} className="btn btn-ghost h-11 flex-1 justify-center disabled:opacity-30">→</button>
            </div>
          )}
        </div>
      )}
      <Lightbox open={!!box} close={() => setBox(null)} items={items} start={box?.i ?? 0} lang={lang} />
    </Shell>
  );
}

export default function App({ route }: { route: Route }) {
  const { lang } = route;
  const sub = route.parts[1];
  if (sub === 'report') return <Report lang={lang} />;
  if (sub === 'new') return <Shell lang={lang} here="new" title={t(lang, L('New inspection', 'Шинэ шалгалт'))}><FirstUse lang={lang} /></Shell>;
  return <Shell lang={lang} here="overview" title={t(lang, L('Overview', 'Тойм'))} actions={<a href={href(lang, '/app/new')} className="btn btn-ghost h-8 px-3 text-[13px]">+ {t(lang, L('New inspection', 'Шинэ шалгалт'))}</a>}><Overview lang={lang} /></Shell>;
}
