import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Mark } from '../shared/Mark';
import { fmtDate, type Lang } from '../shared/data';
import { L, href, sectionHref, t, type Route } from '../shared/router';
import { useDialog } from '../shared/hooks';

const NAV = [
  { to: '#questions', label: L('Before you sign', 'Гарын үсэг зурахаас өмнө'), n: 'I' },
  { to: '#dossier', label: L('The dossier', 'Хавтас'), n: 'II' },
  { to: '/app/report', label: L('Sample report', 'Жишээ тайлан'), n: 'III' },
  { to: '/pricing', label: L('Pricing', 'Үнэ'), n: 'IV' },
];

export function Masthead({ route }: { route: Route }) {
  const { lang } = route;
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useDialog(open, () => setOpen(false));
  const link = (to: string) => (to.startsWith('#') ? sectionHref(lang, to.slice(1)) : href(lang, to));
  const origin = () => { const r = btn.current?.getBoundingClientRect(); return r ? `${r.left + r.width / 2}px ${r.top + r.height / 2}px` : '100% 0'; };
  const today = fmtDate('2026-12-15', lang, 'long');
  return (
    <>
      <header className="relative z-40 bg-paper">
        <div className="mx-auto max-w-[1280px] px-5 md:px-10">
          <div className="hidden items-center justify-between border-b border-rule py-2 md:flex">
            <span className="smallcaps">{t(lang, L('Independent software acceptance', 'Програмын бие даасан хүлээн авалт'))}</span>
            <span className="smallcaps">{today}</span>
            <span className="flex items-center gap-4"><a href={href(lang === 'en' ? 'mn' : 'en', route.path)} className="smallcaps link-u !text-ink">{lang === 'en' ? 'Монгол' : 'English'}</a><a href={href(lang, '/app')} className="smallcaps link-u !text-ink">{t(lang, L('Sign in', 'Нэвтрэх'))}</a></span>
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center py-4 md:py-5">
            <nav className="hidden gap-6 md:flex" aria-label={t(lang, L('Sections', 'Хэсгүүд'))}>{NAV.slice(0, 2).map((n) => <a key={n.to} href={link(n.to)} className="link-u ui text-[14px] text-ink-2">{t(lang, n.label)}</a>)}</nav>
            <a href={href(lang, '/')} className="col-start-1 flex items-center gap-2.5 no-underline md:col-start-2" aria-label="Tengvori home"><Mark size={24} strokeWidth={4.6} /><span className="text-[26px] tracking-[-0.02em] md:text-[30px]" style={{ fontWeight: 450 }}>Tengvori</span></a>
            <div className="col-start-3 flex items-center justify-end gap-6">
              <nav className="hidden gap-6 md:flex" aria-label={t(lang, L('More', 'Бусад'))}>{NAV.slice(2).map((n) => <a key={n.to} href={link(n.to)} className="link-u ui text-[14px] text-ink-2" aria-current={route.path === n.to ? 'page' : undefined}>{t(lang, n.label)}</a>)}</nav>
              <button ref={btn} type="button" onClick={() => setOpen(true)} className="grid h-10 w-10 place-items-center rounded-full ring-1 ring-ink md:hidden" aria-label={t(lang, L('Open index', 'Гарчиг нээх'))} aria-expanded={open}>
                <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M2 5h12M2 11h8" /></svg>
              </button>
            </div>
          </div>
          <div className="dbl" />
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-label={t(lang, L('Index', 'Гарчиг'))} className="grain fixed inset-0 z-50 flex flex-col bg-paper px-6 pt-5 pb-8 md:hidden"
            initial={{ clipPath: `circle(0px at ${origin()})` }} animate={{ clipPath: `circle(150vmax at ${origin()})` }} exit={{ clipPath: `circle(0px at ${origin()})` }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
            <div className="flex items-center justify-between"><span className="smallcaps">{t(lang, L('Index', 'Гарчиг'))}</span>
              <button type="button" onClick={() => setOpen(false)} className="grid h-10 w-10 place-items-center rounded-full ring-1 ring-ink" aria-label={t(lang, L('Close index', 'Гарчиг хаах'))} data-autofocus>✕</button></div>
            <nav className="mt-10 flex flex-col" aria-label={t(lang, L('Sections', 'Хэсгүүд'))}>
              {[...NAV, { to: '/app', label: L('Dashboard', 'Самбар'), n: 'V' }].map((n, i) => (
                <motion.a key={n.to} href={link(n.to)} onClick={() => setOpen(false)} className="flex items-baseline gap-4 border-b border-rule py-4 no-underline" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18 + i * 0.05, duration: 0.4 }}>
                  <span className="w-8 text-[15px] text-seal italic">{n.n}</span><span className="text-[30px] leading-tight tracking-[-0.015em]">{t(lang, n.label)}</span>
                </motion.a>
              ))}
            </nav>
            <div className="mt-auto flex gap-3"><a href={href(lang === 'en' ? 'mn' : 'en', route.path)} onClick={() => setOpen(false)} className="btn btn-rule flex-1">{lang === 'en' ? 'Монгол' : 'English'}</a><a href={href(lang, '/app/new')} onClick={() => setOpen(false)} className="btn btn-ink flex-1">{t(lang, L('Free check', 'Үнэгүй шалгалт'))}</a></div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function Colophon({ lang }: { lang: Lang }) {
  return (
    <footer className="mt-32">
      <div className="mx-auto max-w-[1280px] px-5 md:px-10"><div className="dbl" />
        <div className="grid gap-8 py-12 md:grid-cols-[1fr_2fr]">
          <div className="flex items-center gap-2.5"><Mark size={20} strokeWidth={4.6} /><span className="text-[20px]">Tengvori</span></div>
          <p className="max-w-[62ch] text-[15px] leading-relaxed text-mute">{t(lang, L('Direction C, a local design prototype. The sample is a synthetic run against Example Dental, a fictional clinic app; the contract excerpt is written for this demonstration. Nothing on these pages inspects a real site, takes payment or sends a message.', 'C чиглэл — локал дизайны прототип. Жишээ нь зохиомол Example Dental эмнэлгийн аппад хийсэн synthetic ажиллагаа; гэрээний хэсгийг энэ үзүүлэнд зориулж бичсэн. Эдгээр хуудас бодит сайт шалгахгүй, төлбөр авахгүй, мессеж илгээхгүй.'))}</p>
        </div>
      </div>
    </footer>
  );
}
