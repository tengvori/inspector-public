import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Mark } from '../shared/Mark';
import { RUNS, verdict, type Lang } from '../shared/data';
import { L, href, sectionHref, t, type Route } from '../shared/router';
import { useDialog } from '../shared/hooks';

/* theme: follows the system until the visitor picks one (kept in this browser only) */
export function useTheme() {
  const [mode, setMode] = useState<'light' | 'dark'>(() => {
    try { const s = localStorage.getItem('tv-b-theme'); if (s === 'light' || s === 'dark') return s; } catch { /* storage blocked */ }
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => { document.documentElement.classList.toggle('dark', mode === 'dark'); }, [mode]);
  return { mode, toggle: () => setMode((m) => { const n = m === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('tv-b-theme', n); } catch { /* ignore */ } return n; }) };
}

export function ThemeButton({ lang, theme }: { lang: Lang; theme: ReturnType<typeof useTheme> }) {
  return (
    <button type="button" onClick={theme.toggle} className="grid h-9 w-9 place-items-center rounded-lg text-mute hover:bg-sunk hover:text-ink" aria-label={theme.mode === 'dark' ? t(lang, L('Use light theme', 'Цайвар горим')) : t(lang, L('Use dark theme', 'Харанхуй горим'))}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.svg key={theme.mode} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" initial={{ rotate: -60, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 60, opacity: 0 }} transition={{ duration: 0.18 }}>
          {theme.mode === 'dark' ? <path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z" /> : <><circle cx="8" cy="8" r="3" /><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1" /></>}
        </motion.svg>
      </AnimatePresence>
    </button>
  );
}

/* command palette: navigation plus a search over the sample report (runs in the browser, no AI) */
export function Palette({ open, close, lang, theme }: { open: boolean; close: () => void; lang: Lang; theme: ReturnType<typeof useTheme> }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const panel = useDialog(open, close);
  useEffect(() => { if (open) { setQ(''); setI(0); } }, [open]);
  const items = useMemo(() => {
    const nav = [
      { group: L('Go to', 'Шилжих'), label: L('Home', 'Нүүр'), go: href(lang, '/') },
      { group: L('Go to', 'Шилжих'), label: L('Sample report', 'Жишээ тайлан'), go: href(lang, '/app/report') },
      { group: L('Go to', 'Шилжих'), label: L('Dashboard', 'Хяналтын самбар'), go: href(lang, '/app') },
      { group: L('Go to', 'Шилжих'), label: L('Pricing', 'Үнэ'), go: href(lang, '/pricing') },
      { group: L('Go to', 'Шилжих'), label: L('Start a free check', 'Үнэгүй шалгалт эхлэх'), go: href(lang, '/app/new') },
      { group: L('Preferences', 'Тохиргоо'), label: theme.mode === 'dark' ? L('Switch to light theme', 'Цайвар горим руу') : L('Switch to dark theme', 'Харанхуй горим руу'), act: theme.toggle },
      { group: L('Preferences', 'Тохиргоо'), label: lang === 'en' ? L('Монгол хэл', 'Монгол хэл') : L('English', 'English'), go: href(lang === 'en' ? 'mn' : 'en', location.hash.replace(/^#(\/mn)?/, '') || '/') },
    ];
    const reqs = RUNS.v1.requirements.map((r) => ({ group: L('Sample requirements (v1)', 'Жишээ шаардлага (v1)'), label: r.statement, go: href(lang, '/app/report') + '?id=' + encodeURIComponent(r.id), v: verdict(r.status) }));
    const needle = q.trim().toLowerCase();
    const all = [...nav, ...reqs] as { group: ReturnType<typeof L>; label: ReturnType<typeof L>; go?: string; act?: () => void; v?: string }[];
    return needle ? all.filter((x) => t(lang, x.label).toLowerCase().includes(needle) || (x.v && t(lang, { verified: L('verified', 'баталгаажсан'), failed: L('failed', 'хангаагүй'), unchecked: L('not checked', 'шалгаагүй') }[x.v as 'verified']).toLowerCase().includes(needle))) : all.slice(0, 12);
  }, [q, lang, theme]);
  const pick = (k: number) => { const it = items[k]; if (!it) return; close(); if (it.act) it.act(); else if (it.go) location.hash = it.go.slice(1); };
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[12vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="absolute inset-0 bg-[color-mix(in_oklab,var(--b-ink)_28%,transparent)]" onClick={close} />
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-label={t(lang, L('Command menu', 'Командын цэс'))} className="surface relative w-full max-w-[580px] overflow-hidden"
            initial={{ scale: 0.97, y: -8 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.98, y: -4, opacity: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 36 }}>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-mute" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
              <input data-autofocus value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} placeholder={t(lang, L('Search pages, or try “failed”…', 'Хуудас хайх, эсвэл «хангаагүй» гэж бич…'))} className="h-14 flex-1 bg-transparent text-[15.5px] outline-none placeholder:text-mute"
                role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={`pal-${i}`}
                onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI((v) => Math.min(items.length - 1, v + 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setI((v) => Math.max(0, v - 1)); } if (e.key === 'Enter') { e.preventDefault(); pick(i); } }} />
              <span className="kbd">esc</span>
            </div>
            <ul id="pal-list" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
              {items.length === 0 && <li className="px-3 py-8 text-center text-[14px] text-mute">{t(lang, L('Nothing matches.', 'Тохирох зүйл алга.'))}</li>}
              {items.map((x, k) => (
                <li key={k} id={`pal-${k}`} role="option" aria-selected={k === i}>
                  {(k === 0 || items[k - 1].group.en !== x.group.en) && <p className="k px-3 pt-3 pb-1.5">{t(lang, x.group)}</p>}
                  <button type="button" onMouseMove={() => setI(k)} onClick={() => pick(k)} className="relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14.5px]">
                    {k === i && <motion.span layoutId="palhl" className="absolute inset-0 rounded-lg bg-sunk" transition={{ type: 'spring', stiffness: 600, damping: 44 }} />}
                    {x.v && <span className={`relative h-2 w-2 shrink-0 rounded-full ${x.v === 'failed' ? 'bg-fail' : x.v === 'verified' ? 'bg-pass' : 'bg-wait'}`} />}
                    <span className="relative truncate">{t(lang, x.label)}</span>
                    {k === i && <span className="kbd relative ml-auto">↵</span>}
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function usePaletteHotkey(set: (v: boolean) => void) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); set(true); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [set]);
}

const NAV = [
  { to: 'try', label: L('Try it', 'Туршиж үзэх') },
  { to: 'ask', label: L('Ask the report', 'Тайлангаас асуух') },
  { to: '/app/report', label: L('Sample report', 'Жишээ тайлан') },
  { to: '/pricing', label: L('Pricing', 'Үнэ') },
];

export function Nav({ route, theme, openPalette }: { route: Route; theme: ReturnType<typeof useTheme>; openPalette: () => void }) {
  const { lang } = route;
  const [open, setOpen] = useState(false);
  const panel = useDialog(open, () => setOpen(false));
  const link = (to: string) => (to.startsWith('/') ? href(lang, to) : sectionHref(lang, to));
  return (
    <>
      <header className="fixed inset-x-0 top-3 z-40 px-3 md:top-4">
        <div className="mx-auto flex h-14 max-w-[1180px] items-center gap-2 rounded-2xl border border-line bg-[color-mix(in_oklab,var(--b-card)_82%,transparent)] px-3 shadow-[var(--shadow)] backdrop-blur-xl md:px-4">
          <a href={href(lang, '/')} className="mr-3 flex items-center gap-2 no-underline" aria-label="Tengvori home"><Mark size={20} strokeWidth={5.6} /><span className="text-[16px] font-semibold tracking-[-0.02em]">tengvori</span></a>
          <nav className="hidden items-center md:flex" aria-label={t(lang, L('Main', 'Үндсэн'))}>
            {NAV.map((n) => <a key={n.to} href={link(n.to)} className="rounded-lg px-3 py-2 text-[14px] text-ink-2 no-underline transition-colors hover:bg-sunk hover:text-ink" aria-current={route.path === n.to ? 'page' : undefined}>{t(lang, n.label)}</a>)}
          </nav>
          <button type="button" onClick={openPalette} className="ml-auto hidden h-9 items-center gap-2 rounded-lg border border-line px-2.5 text-[13px] text-mute hover:border-line-2 sm:flex">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>{t(lang, L('Search', 'Хайх'))}<span className="kbd">Ctrl K</span>
          </button>
          <ThemeButton lang={lang} theme={theme} />
          <a href={href(lang === 'en' ? 'mn' : 'en', route.path)} className="hidden h-9 place-items-center rounded-lg px-2 font-mono text-[12px] text-mute no-underline hover:bg-sunk hover:text-ink md:grid">{lang === 'en' ? 'MN' : 'EN'}</a>
          <a href={href(lang, '/app/new')} className="btn btn-ink hidden h-9 px-3.5 text-[13.5px] md:inline-flex">{t(lang, L('Start free', 'Үнэгүй эхлэх'))}</a>
          <button type="button" onClick={() => setOpen(true)} className="ml-auto grid h-9 w-9 place-items-center rounded-lg border border-line md:hidden sm:ml-0" aria-label={t(lang, L('Open menu', 'Цэс нээх'))} aria-expanded={open}>
            <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 5h12M2 11h12" /></svg>
          </button>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-50 md:hidden" initial={{ opacity: 1 }} exit={{ opacity: 1 }}>
            <motion.div className="absolute inset-0 bg-black/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
            <motion.div ref={panel} role="dialog" aria-modal="true" aria-label={t(lang, L('Menu', 'Цэс'))} className="surface absolute inset-x-3 top-3 origin-top p-3"
              initial={{ opacity: 0, scaleY: 0.92, y: -10 }} animate={{ opacity: 1, scaleY: 1, y: 0 }} exit={{ opacity: 0, scaleY: 0.95, y: -6 }} transition={{ type: 'spring', stiffness: 520, damping: 38 }}>
              <div className="flex items-center justify-between px-2 py-1"><span className="flex items-center gap-2"><Mark size={18} /><b className="text-[15px]">tengvori</b></span>
                <button type="button" onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-line" aria-label={t(lang, L('Close menu', 'Цэс хаах'))} data-autofocus>✕</button></div>
              <nav className="mt-2 grid grid-cols-2 gap-2" aria-label={t(lang, L('Main', 'Үндсэн'))}>
                {[...NAV, { to: '/app', label: L('Dashboard', 'Самбар') }, { to: '/app/new', label: L('Start free', 'Үнэгүй эхлэх') }].map((n, i) => (
                  <motion.a key={n.to} href={link(n.to)} onClick={() => setOpen(false)} className="rounded-xl bg-sunk px-4 py-4 text-[15px] font-medium no-underline" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.03 * i }}>{t(lang, n.label)}</motion.a>
                ))}
              </nav>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => { setOpen(false); openPalette(); }} className="btn btn-line flex-1">{t(lang, L('Search', 'Хайх'))}</button>
                <a href={href(lang === 'en' ? 'mn' : 'en', route.path)} onClick={() => setOpen(false)} className="btn btn-line flex-1">{lang === 'en' ? 'Монгол' : 'English'}</a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function Footer({ lang }: { lang: Lang }) {
  return (
    <footer className="mt-24 border-t border-line">
      <div className="mx-auto flex max-w-[1180px] flex-col gap-6 px-5 py-12 md:flex-row md:items-start md:justify-between">
        <div className="flex items-center gap-2"><Mark size={18} /><b>tengvori</b><span className="ml-2 text-[13px] text-mute">{t(lang, L('Direction B · local prototype', 'B чиглэл · локал прототип'))}</span></div>
        <p className="max-w-[56ch] text-[13px] leading-relaxed text-mute">{t(lang, L('Every result on this page comes from a synthetic run against Example Dental, a fictional app. Nothing here inspects a real site, takes payment or sends anything.', 'Энэ хуудсан дээрх бүх үр дүн зохиомол Example Dental аппад хийсэн synthetic ажиллагаанаас гарсан. Энд бодит сайт шалгахгүй, төлбөр авахгүй, юу ч илгээхгүй.'))}</p>
      </div>
    </footer>
  );
}

export const Section = ({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) => <section id={id} className={`mx-auto max-w-[1180px] scroll-mt-24 px-4 md:px-5 ${className}`}>{children}</section>;
