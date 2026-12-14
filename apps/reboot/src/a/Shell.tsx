import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'motion/react';
import { Mark } from '../shared/Mark';
import { href, sectionHref, t, L, type Route } from '../shared/router';
import { useDialog } from '../shared/hooks';

const NAV = [
  { path: '/#trace', label: L('How it works', 'Хэрхэн ажилладаг') },
  { path: '/#retest', label: L('Retest', 'Дахин шалгалт') },
  { path: '/app/report', label: L('Sample report', 'Жишээ тайлан') },
  { path: '/pricing', label: L('Pricing', 'Үнэ') },
];

export function Nav({ route }: { route: Route }) {
  const { lang } = route;
  const [open, setOpen] = useState(false);
  const [solid, setSolid] = useState(false);
  const { scrollY } = useScroll();
  useMotionValueEvent(scrollY, 'change', (y) => setSolid(y > 12));
  const panel = useDialog(open, () => setOpen(false));
  const link = (p: string) => (p.startsWith('/#') ? sectionHref(lang, p.slice(2)) : href(lang, p));
  const other = href(lang === 'en' ? 'mn' : 'en', route.path);
  return (
    <>
      <header className={`fixed inset-x-0 top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-200 border-b ${solid ? 'bg-ink/80 backdrop-blur-md border-line' : 'border-transparent'}`}>
        <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-8 px-5 md:px-8">
          <a href={href(lang, '/')} className="flex items-center gap-2.5 no-underline" aria-label="Tengvori home">
            <Mark size={22} strokeWidth={5.6} className="text-trace" />
            <span className="text-[17px] font-semibold tracking-[-0.02em]">tengvori</span>
          </a>
          <nav className="hidden items-center gap-1 lg:flex" aria-label={t(lang, L('Main', 'Үндсэн'))}>
            {NAV.map((n) => (
              <a key={n.path} href={link(n.path)} aria-current={route.path === n.path ? 'page' : undefined}
                className="relative rounded-md px-3 py-2 text-[14.5px] text-fg-2 no-underline transition-colors hover:text-fg aria-[current=page]:text-fg">{t(lang, n.label)}</a>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-2 lg:flex">
            <a href={other} className="rounded-md px-3 py-2 font-mono text-[12px] uppercase tracking-[.08em] text-mute no-underline hover:text-fg" hrefLang={lang === 'en' ? 'mn' : 'en'}>{lang === 'en' ? 'MN' : 'EN'}</a>
            <a href={href(lang, '/app')} className="rounded-md px-3 py-2 text-[14.5px] text-fg-2 no-underline hover:text-fg">{t(lang, L('Sign in', 'Нэвтрэх'))}</a>
            <a href={href(lang, '/app/new')} className="btn btn-primary h-9 px-3.5 text-[14px]">{t(lang, L('Start a free check', 'Үнэгүй шалгах'))}</a>
          </div>
          <button type="button" onClick={() => setOpen(true)} className="ml-auto grid h-10 w-10 place-items-center rounded-lg border border-line-2 lg:hidden" aria-label={t(lang, L('Open menu', 'Цэс нээх'))} aria-expanded={open}>
            <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 5h14M2 9h14M2 13h9" /></svg>
          </button>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-50 lg:hidden" initial="out" animate="in" exit="out">
            <motion.div className="absolute inset-0 bg-black/60" variants={{ in: { opacity: 1 }, out: { opacity: 0 } }} transition={{ duration: 0.2 }} onClick={() => setOpen(false)} />
            <motion.div ref={panel} role="dialog" aria-modal="true" aria-label={t(lang, L('Menu', 'Цэс'))}
              className="absolute inset-y-0 right-0 flex w-[min(88vw,380px)] flex-col border-l border-line bg-panel px-6 pb-8 pt-5"
              variants={{ in: { x: 0 }, out: { x: '100%' } }} transition={{ type: 'spring', stiffness: 420, damping: 40 }}>
              <div className="flex items-center justify-between">
                <span className="lbl">{t(lang, L('Menu', 'Цэс'))}</span>
                <button type="button" onClick={() => setOpen(false)} className="grid h-10 w-10 place-items-center rounded-lg border border-line-2" aria-label={t(lang, L('Close menu', 'Цэс хаах'))} data-autofocus>
                  <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 3l10 10M13 3 3 13" /></svg>
                </button>
              </div>
              <nav className="mt-8 flex flex-col" aria-label={t(lang, L('Main', 'Үндсэн'))}>
                {[...NAV, { path: '/app', label: L('Sign in', 'Нэвтрэх') }].map((n, i) => (
                  <motion.a key={n.path} href={link(n.path)} onClick={() => setOpen(false)} className="flex items-center justify-between border-b border-line py-4 text-[22px] font-medium tracking-[-0.02em] no-underline"
                    variants={{ in: { opacity: 1, x: 0 }, out: { opacity: 0, x: 24 } }} transition={{ delay: 0.06 + i * 0.04, duration: 0.24 }}>
                    {t(lang, n.label)}<span className="font-mono text-[11px] text-mute">0{i + 1}</span>
                  </motion.a>
                ))}
              </nav>
              <div className="mt-auto flex flex-col gap-3">
                <a href={other} className="btn btn-ghost justify-center" onClick={() => setOpen(false)}>{lang === 'en' ? 'Монгол хэл' : 'English'}</a>
                <a href={href(lang, '/app/new')} className="btn btn-primary justify-center" onClick={() => setOpen(false)}>{t(lang, L('Start a free check', 'Үнэгүй шалгах'))}</a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function Footer({ route }: { route: Route }) {
  const { lang } = route;
  return (
    <footer className="border-t border-line">
      <div className="mx-auto grid max-w-[1320px] gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr] md:px-8">
        <div>
          <div className="flex items-center gap-2.5"><Mark size={20} className="text-trace" /><span className="font-semibold">tengvori</span></div>
          <p className="mt-4 max-w-[38ch] text-[14.5px] leading-relaxed text-mute">{t(lang, L('Independent inspection of commissioned software, with the evidence for every check.', 'Захиалгаар хийлгэсэн програмын бие даасан шалгалт — шалгалт бүрийн нотолгоотой.'))}</p>
        </div>
        <div className="flex flex-col gap-2 text-[14.5px] text-fg-2">
          <span className="lbl mb-1">{t(lang, L('Product', 'Бүтээгдэхүүн'))}</span>
          <a className="no-underline hover:text-fg" href={href(lang, '/app/report')}>{t(lang, L('Sample report', 'Жишээ тайлан'))}</a>
          <a className="no-underline hover:text-fg" href={href(lang, '/pricing')}>{t(lang, L('Pricing', 'Үнэ'))}</a>
          <a className="no-underline hover:text-fg" href={href(lang, '/app')}>{t(lang, L('Dashboard preview', 'Хяналтын самбар'))}</a>
        </div>
        <div className="text-[13px] leading-relaxed text-mute">
          <span className="lbl mb-3 block">{t(lang, L('About this prototype', 'Энэ прототипийн тухай'))}</span>
          {t(lang, L('Design direction A. Local prototype with synthetic data from a fictional app (Example Dental). Nothing here can be bought or run.', 'Дизайны A чиглэл. Зохиомол апп (Example Dental)-ын synthetic өгөгдөлтэй локал прототип. Энд юу ч худалдаж авах, ажиллуулах боломжгүй.'))}
        </div>
      </div>
    </footer>
  );
}

export const Page = ({ children }: { children: ReactNode }) => <main id="main" className="pt-16">{children}</main>;
