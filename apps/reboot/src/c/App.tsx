// Direction C — signed-in prototype: "Today", a request form written as a document, and the report as a dossier.
import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { HERO, RUNS, V1, V2, delta, evidenceSrc, reason, verdict, type Lang, type Verdict, fmtDate } from '../shared/data';
import { L, href, t, type Route } from '../shared/router';
import { useReport, type Filter } from '../shared/report';
import { useDialog, useMedia } from '../shared/hooks';
import { Mark } from '../shared/Mark';
import { Seal } from './Seal';

const Q = [0.22, 1, 0.36, 1] as const;
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };
const WORD: Record<Verdict, ReturnType<typeof L>> = { verified: L('VERIFIED', 'БАТАЛГААЖСАН'), failed: L('NOT ACCEPTED', 'ХҮЛЭЭН АВАХГҮЙ'), unchecked: L('NOT CHECKED', 'ШАЛГААГҮЙ') };
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
const longDate = (iso: string, lang: Lang) => fmtDate(iso, lang, 'long');

function Frame({ lang, here, children }: { lang: Lang; here: string; children: ReactNode }) {
  const nav = [{ k: 'today', to: '/app', l: L('Today', 'Өнөөдөр') }, { k: 'report', to: '/app/report', l: L('Dossiers', 'Хавтас') }, { k: 'new', to: '/app/new', l: L('New inspection', 'Шинэ шалгалт') }];
  return (
    <div className="min-h-screen">
      <header className="border-b border-rule bg-paper">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-8 gap-y-2 px-5 py-4 md:px-10">
          <a href={href(lang, '/')} className="flex items-center gap-2 no-underline"><Mark size={20} strokeWidth={4.6} /><span className="text-[21px]">Tengvori</span></a>
          <nav className="order-3 flex w-full gap-6 md:order-none md:w-auto" aria-label={t(lang, L('App', 'Апп'))}>
            {nav.map((n) => <a key={n.k} href={href(lang, n.to)} aria-current={here === n.k ? 'page' : undefined} className={`relative ui py-1 text-[14px] no-underline ${here === n.k ? 'text-ink' : 'text-mute hover:text-ink-2'}`}>{t(lang, n.l)}{here === n.k && <motion.span layoutId="cnav" className="absolute inset-x-0 -bottom-[17px] h-px bg-ink" />}</a>)}
          </nav>
          <div className="ml-auto flex items-center gap-4"><span className="ui hidden text-[12.5px] text-mute sm:inline">{t(lang, L('Saraa Dorj · synthetic workspace', 'Сараа Дорж · synthetic орчин'))}</span><a href={href(lang === 'en' ? 'mn' : 'en', here === 'report' ? '/app/report' : here === 'new' ? '/app/new' : '/app')} className="smallcaps link-u !text-ink">{lang === 'en' ? 'MN' : 'EN'}</a></div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="outline-none">{children}</main>
    </div>
  );
}

/* ---------- Today ---------- */
function Today({ lang }: { lang: Lang }) {
  const fixed = V1.requirements.filter((r) => delta(r.id) === 'fixed').length;
  const still = V2.requirements.filter((r) => r.status === 'FAIL');
  const record = [
    { at: V2.generatedAt, t: L(`Retest of version 2: ${fixed} fixed, ${V2.counts.failed} still failing, ${V2.counts.notVerified} open.`, `2-р хувилбарын дахин шалгалт: ${fixed} засагдсан, ${V2.counts.failed} хангаагүй, ${V2.counts.notVerified} нээлттэй.`) },
    { at: V1.generatedAt, t: L(`First inspection: ${V1.checksRun} checks across ${V1.pages.inspected} pages as two roles; ${V1.counts.failed} failed.`, `Анхны шалгалт: 2 эрхээр ${V1.pages.inspected} хуудсанд ${V1.checksRun} шалгалт; ${V1.counts.failed} хангаагүй.`) },
  ];
  return (
    <div className="mx-auto grid grid-cols-[minmax(0,1fr)] max-w-[1280px] gap-14 px-5 py-12 md:px-10 md:py-16 lg:grid-cols-12">
      <div className="lg:col-span-8">
        <p className="smallcaps">{longDate('2026-12-15', lang)}</p>
        <h1 className="headline mt-4">{t(lang, L('Good morning, Saraa.', 'Өглөөний мэнд, Сараа.'))} <span className="text-mute">{t(lang, L('One decision awaits you.', 'Нэг шийдвэр таныг хүлээж байна.'))}</span></h1>
        <motion.article className="sheet relative mt-10 p-7 md:p-10" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: Q }}>
          <div className="absolute top-6 right-6 hidden sm:block"><Seal verdict="failed" word={t(lang, WORD.failed)} ring="TENGVORI · EXAMPLE DENTAL · V2" size={118} /></div>
          <p className="smallcaps">Example Dental · {t(lang, L('booking app (fictional)', 'захиалгын апп (зохиомол)'))}</p>
          <h2 className="mt-4 max-w-[22ch] text-[32px] leading-[1.12] tracking-[-0.01em]">{t(lang, L('Do not accept this delivery yet.', 'Энэ хүлээлгэн өгөлтийг хараахан бүү хүлээж ав.'))}</h2>
          <p className="prose-c mt-5 max-w-[56ch]">{t(lang, L(`The developer’s fix resolved ${fixed} of the ${V1.counts.failed} failures — including the staff dashboard a patient could open. ${still.length} requirements still fail, and ${V2.counts.notVerified} were not checked and need your attention.`, `Хөгжүүлэгчийн засвар ${V1.counts.failed} алдаанаас ${fixed}-г шийдсэн — үүнд өвчтөний нээж чаддаг байсан ажилтны самбар орно. ${still.length} шаардлага хангаагүй хэвээр, ${V2.counts.notVerified}-г шалгаагүй тул таны анхаарал хэрэгтэй.`))}</p>
          <ul className="mt-6 border-t border-rule">{still.map((r, i) => <li key={r.id}><a href={href(lang, '/app/report') + `?v=v2&id=${r.id}`} className="flex items-baseline gap-4 border-b border-rule py-3 no-underline hover:bg-paper/60"><span className="w-6 text-seal italic">{['i', 'ii', 'iii'][i]}.</span><span className="flex-1 text-[17px]">{t(lang, r.statement)}</span><span className="tag t-failed">{t(lang, VT.failed)}</span></a></li>)}</ul>
          <div className="mt-8 flex flex-wrap gap-3"><a href={href(lang, '/app/report') + '?v=v2'} className="btn btn-ink">{t(lang, L('Open the dossier', 'Хавтсыг нээх'))}</a><span className="btn btn-rule cursor-default !text-mute !shadow-[inset_0_0_0_1px_var(--color-rule-2)]">{t(lang, L('Send to the developer (prototype)', 'Хөгжүүлэгчид илгээх (прототип)'))}</span></div>
        </motion.article>
      </div>
      <aside className="lg:col-span-4 lg:pt-24">
        <p className="smallcaps">{t(lang, L('The record', 'Тэмдэглэл'))}</p>
        <ol className="mt-5 border-l border-rule">
          {record.map((r, i) => (
            <motion.li key={i} className="relative pb-8 pl-6" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.1, duration: 0.5 }}>
              <span className="absolute top-2 -left-[4.5px] h-2 w-2 rounded-full bg-seal" aria-hidden="true" />
              <p className="ui text-[12px] text-mute">{longDate(r.at, lang)}</p><p className="mt-1.5 text-[17px] leading-snug">{t(lang, r.t)}</p>
            </motion.li>
          ))}
        </ol>
        <div className="mt-4 border-t border-rule pt-6">
          <p className="smallcaps">{t(lang, L('Projects', 'Төслүүд'))}</p>
          <a href={href(lang, '/app/report')} className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 no-underline"><span className="text-[19px]">Example Dental</span><span className="ui text-[12.5px] text-mute">{V2.counts.verified}/{V2.counts.total} {t(lang, L('verified', 'батлагдсан'))}</span></a>
          <a href={href(lang, '/app/new')} className="ui mt-4 inline-block text-[13.5px] link-u">+ {t(lang, L('Add the software you want to check', 'Шалгах програм нэмэх'))}</a>
        </div>
      </aside>
    </div>
  );
}

/* ---------- First use: a request written as a document ---------- */
function Request({ lang }: { lang: Lang }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [ok, setOk] = useState(false);
  const [sent, setSent] = useState(false);
  const valid = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/.test(url.trim()) && ok;
  const blank = 'mx-1 inline-block min-w-[10ch] border-b border-ink bg-transparent px-1 text-[inherit] text-seal outline-none placeholder:text-rule-2 focus:border-seal';
  return (
    <div className="mx-auto max-w-[860px] px-5 py-12 md:py-20">
      <p className="smallcaps">{t(lang, L('Welcome, Nomin', 'Тавтай морил, Номин'))}</p>
      <h1 className="headline mt-4">{t(lang, L('Add the software you want to check.', 'Шалгах програмаа нэмнэ үү.'))}</h1>
      <motion.form className="sheet mt-10 p-8 md:p-12" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: Q }} onSubmit={(e) => { e.preventDefault(); if (valid) setSent(true); }}>
        <p className="smallcaps">{t(lang, L('Request for a free website check', 'Үнэгүй вэбсайтын шалгалтын хүсэлт'))}</p>
        <p className="mt-6 text-[21px] leading-[2.1]">
          {t(lang, L('Please inspect the public pages of', 'Дараах сайтын нийтийн хуудсыг шалгана уу:'))}
          <label className="sr-only" htmlFor="u">{t(lang, L('Website address', 'Вэбсайтын хаяг'))}</label><input id="u" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com" inputMode="url" className={`${blank} w-[16ch]`} data-autofocus />
          {t(lang, L(', which we call', '; бидний нэрлэдэг нэр нь'))}
          <label className="sr-only" htmlFor="n">{t(lang, L('Project name (optional)', 'Төслийн нэр (заавал биш)'))}</label><input id="n" value={name} onChange={(e) => setName(e.target.value)} placeholder={t(lang, L('our booking site', 'манай захиалгын сайт'))} className={`${blank} w-[14ch]`} />.
        </p>
        <label className="mt-6 flex cursor-pointer items-start gap-3 text-[17px] leading-snug text-ink-2"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1.5 h-4 w-4 accent-[#b3401f]" />{t(lang, L('I own this website, or I have permission to have it inspected.', 'Энэ вэбсайт минийх эсвэл шалгуулах зөвшөөрөлтэй.'))}</label>
        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-6">
          <p className="ui max-w-[40ch] text-[12.5px] text-mute">{t(lang, L('Prototype: nothing is sent and no site is opened. The real check reads public pages only.', 'Прототип: юу ч илгээгдэхгүй, сайт нээгдэхгүй. Бодит шалгалт зөвхөн нийтийн хуудсыг уншина.'))}</p>
          <button type="submit" disabled={!valid} className="btn btn-ink disabled:opacity-35">{t(lang, L('Sign and send', 'Гарын үсэг зурж илгээх'))}</button>
        </div>
        <AnimatePresence>
          {sent && (
            <motion.div className="mt-8 grid gap-6 border-t border-ink pt-8 sm:grid-cols-[1fr_auto]" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} transition={{ duration: 0.45, ease: Q }}>
              <div><p className="smallcaps">{t(lang, L('What the free check will read', 'Үнэгүй шалгалт юуг унших вэ'))}</p>
                <ol className="mt-3 space-y-1.5 text-[17px]">{[L('Up to ten public pages', '10 хүртэл нийтийн хуудас'), L('Pages that fail to load, broken files', 'Нээгдэхгүй хуудас, эвдэрсэн файл'), L('Phone and tablet layout', 'Гар утас, таблетын харагдац'), L('Automated accessibility rules', 'Хүртээмжийн автомат дүрэм')].map((x, i) => <li key={i} className="flex gap-3"><span className="w-6 text-seal italic">{['i', 'ii', 'iii', 'iv'][i]}.</span>{t(lang, x)}</li>)}</ol></div>
              <Seal verdict="unchecked" word={t(lang, L('RECEIVED', 'ХҮЛЭЭН АВСАН'))} ring={`TENGVORI · ${url.replace(/^https?:\/\//, '').toUpperCase().slice(0, 22)}`} size={120} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.form>
    </div>
  );
}

/* ---------- Report as a dossier ---------- */
function Plate({ src, id, label, onOpen }: { src: string; id: string; label: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="group block w-full text-left">
      <div className="relative aspect-[16/10] overflow-hidden bg-white ring-1 ring-rule transition-shadow group-hover:ring-ink"><motion.img layoutId={`plate-${id}`} src={src} alt="" loading="lazy" className="absolute inset-0 h-full w-full origin-top-left scale-[2] object-cover object-left-top" /></div>
      <p className="ui mt-2 flex justify-between text-[12px] text-mute"><span>{id}</span><span className="italic" style={{ fontFamily: 'var(--font-serif)' }}>{label}</span></p>
    </button>
  );
}

function Viewer({ src, id, label, close, lang }: { src: string | null; id: string; label: string; close: () => void; lang: Lang }) {
  const panel = useDialog(!!src, close);
  return (
    <AnimatePresence>
      {src && (
        <motion.div className="fixed inset-0 z-[80] flex items-center justify-center bg-paper/95 p-4 backdrop-blur-sm md:p-10" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
          <div ref={panel} role="dialog" aria-modal="true" aria-label={`${id} — ${label}`} className="w-full max-w-[1100px]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-baseline justify-between"><p className="smallcaps">{t(lang, L('Exhibit', 'Нотолгоо'))} {id} · <span className="normal-case italic" style={{ fontFamily: 'var(--font-serif)', letterSpacing: 0 }}>{label}</span></p><button type="button" onClick={close} className="ui text-[13px] link-u" data-autofocus>{t(lang, L('Close', 'Хаах'))} ✕</button></div>
            <motion.img layoutId={`plate-${id}`} src={src} alt={`${id}: ${label}`} className="sheet block w-full bg-white" transition={{ duration: 0.4, ease: Q }} />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Article({ r, lang, onPlate }: { r: ReturnType<typeof useReport>; lang: Lang; onPlate: (id: string) => void }) {
  const q = r.current; const v = verdict(q.status);
  const plates = [...new Set([...r.findings.flatMap((f) => f.evidence), ...q.evidence])].slice(0, 4);
  return (
    <article>
      <div className="flex items-start justify-between gap-6">
        <div><p className="smallcaps">{q.id}{q.importance === 'critical' ? ` · ${t(lang, L('critical', 'чухал'))}` : ''}</p><h2 className="mt-4 text-[34px] leading-[1.1] tracking-[-0.012em] md:text-[42px]">{t(lang, q.statement)}</h2></div>
        <div className="hidden shrink-0 sm:block"><Seal key={`${r.ver}${q.id}`} verdict={v} word={t(lang, WORD[v])} ring={`${q.id} · ${r.ver.toUpperCase()}`} size={104} /></div>
      </div>
      <p className="mt-4 text-[18px] text-ink-2 italic">{reason(q, lang)}{q.source && <span className="ui mt-1 block text-[12px] not-italic text-mute">{q.source}</span>}</p>
      {v === 'unchecked' && <p className="mt-8 border-l-2 border-wait pl-5 text-[18px] leading-relaxed">{t(lang, L('This requirement was not checked. It remains open in the dossier and is never counted as passed — a person must check it, or more access is needed.', 'Энэ шаардлагыг шалгаагүй. Хавтсанд нээлттэй үлдэж, хэзээ ч тэнцсэнд тооцогдохгүй — хүн шалгах эсвэл нэмэлт хандалт хэрэгтэй.'))}</p>}
      {r.findings.map((f) => (
        <div key={f.id} className="mt-10">
          <div className="grid border-y border-rule sm:grid-cols-2">
            <div className="py-5 sm:pr-6"><p className="smallcaps !text-pass">{t(lang, L('What was expected', 'Хүлээсэн'))}</p><p className="mt-2 text-[18px]">{t(lang, f.expected)}</p></div>
            <div className="border-t border-rule py-5 sm:border-t-0 sm:border-l sm:pl-6"><p className="smallcaps !text-fail">{t(lang, L('What happened', 'Болсон'))}</p><p className="mt-2 text-[18px] break-words">{t(lang, f.observed)}</p></div>
          </div>
          {f.steps[lang].length > 0 && <><p className="smallcaps mt-8">{t(lang, L('To see it yourself', 'Өөрөө харахын тулд'))}</p><ol className="mt-3 space-y-2">{f.steps[lang].map((s, i) => <li key={i} className="flex gap-4 text-[17.5px] leading-snug"><span className="w-6 text-seal italic">{i + 1}.</span>{s}</li>)}</ol></>}
          {f.remediation[lang] && <p className="mt-8 text-[17.5px] leading-relaxed text-ink-2"><span className="smallcaps mr-2">{t(lang, L('Remedy', 'Засах арга'))}</span>{f.remediation[lang]}</p>}
        </div>
      ))}
      {plates.length > 0 && <div className="mt-10"><p className="smallcaps">{t(lang, L('Exhibits', 'Нотолгоо'))}</p><div className="mt-4 grid grid-cols-2 gap-5">{plates.map((id) => <Plate key={id} id={id} src={evidenceSrc(r.run, id)} label={r.run.evidence[id]?.label ?? ''} onOpen={() => onPlate(id)} />)}</div></div>}
      <div className="mt-12 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-ink pt-5">
        <p className="smallcaps">{t(lang, L('Retest', 'Дахин шалгалт'))}</p>
        {(['v1', 'v2'] as const).map((k) => <p key={k} className="text-[17px]"><span className="italic text-mute">{k === 'v1' ? 'i.' : 'ii.'}</span> {longDate(RUNS[k].generatedAt, lang)} — <span className={`t-${r.retest[k]}`}>{t(lang, VT[r.retest[k]])}</span></p>)}
      </div>
    </article>
  );
}

function Report({ lang, route }: { lang: Lang; route: Route }) {
  const r = useReport({ ver: route.params.get('v') === 'v2' ? 'v2' : 'v1', id: route.params.get('id') ?? HERO.id });
  const wide = useMedia('(min-width: 1024px)');
  const [reading, setReading] = useState(!!route.params.get('id'));
  const [plate, setPlate] = useState<string | null>(null);
  const FL: Record<Filter, ReturnType<typeof L>> = { all: L('All', 'Бүгд'), ...VT };
  const index = (
    <nav aria-label={t(lang, L('Index of requirements', 'Шаардлагын гарчиг'))}>
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-b border-rule pb-4">
        {(['all', 'failed', 'unchecked', 'verified'] as Filter[]).map((k) => <button key={k} type="button" aria-pressed={r.filter === k} onClick={() => r.setFilter(k)} className={`ui text-[13.5px] ${r.filter === k ? 'text-ink underline decoration-seal underline-offset-[6px]' : 'text-mute hover:text-ink-2'}`}>{t(lang, FL[k])} <span className="text-mute">{r.counts[k]}</span></button>)}
      </div>
      {r.groups.map((g, gi) => (
        <div key={g.key} className="mt-6"><p className="flex items-baseline gap-3"><span className="text-seal italic">{ROMAN[gi]}.</span><span className="smallcaps">{t(lang, g.name)}</span></p>
          <ol className="mt-2">{g.items.map((q) => { const v = verdict(q.status); const on = q.id === r.sel && (wide || reading); return (
            <li key={q.id}><button type="button" onClick={() => { r.select(q.id); setReading(true); }} aria-current={on ? 'true' : undefined} className={`grid w-full grid-cols-[1fr_auto] items-baseline gap-4 border-b border-rule py-2.5 text-left text-[16.5px] leading-snug transition-colors ${on ? 'text-ink' : 'text-ink-2 hover:text-ink'}`}>
              <span className={on ? 'underline decoration-seal decoration-1 underline-offset-4' : ''}>{t(lang, q.statement)}</span><span className={`tag t-${v} !text-[10.5px]`}>{v === 'verified' ? '✓' : v === 'failed' ? '✕' : '◌'}</span>
            </button></li>); })}</ol>
        </div>
      ))}
    </nav>
  );
  return (
    <Frame lang={lang} here="report">
      <div className="mx-auto max-w-[1280px] px-5 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-ink py-8">
          <div><p className="smallcaps">{t(lang, L('Dossier', 'Хавтас'))} · Example Dental · {r.run.release}</p><h1 className="headline mt-3 !text-[clamp(28px,3.2vw,44px)]">{t(lang, L('Action required before acceptance.', 'Хүлээн авахаас өмнө засвар шаардлагатай.'))}</h1>
            <p className="ui mt-3 text-[13.5px] text-mute"><span className="t-verified">{r.run.counts.verified} {t(lang, L('verified', 'баталгаажсан'))}</span> · <span className="t-failed">{r.run.counts.failed} {t(lang, L('failed', 'хангаагүй'))}</span> · <span className="t-unchecked">{r.run.counts.notVerified} {t(lang, L('not checked', 'шалгаагүй'))}</span> · {r.run.checksRun} {t(lang, L('checks', 'шалгалт'))}</p></div>
          <div className="flex gap-6" role="group" aria-label={t(lang, L('Version', 'Хувилбар'))}>{(['v1', 'v2'] as const).map((k) => <button key={k} type="button" aria-pressed={r.ver === k} onClick={() => r.setVer(k)} className={`text-[18px] ${r.ver === k ? 'text-ink underline decoration-seal underline-offset-[6px]' : 'text-mute'}`}><span className="italic">{k === 'v1' ? 'i.' : 'ii.'}</span> {k === 'v1' ? t(lang, L('As delivered', 'Хүлээлгэсэн')) : t(lang, L('After the fix', 'Зассаны дараа'))}</button>)}</div>
        </div>
        {wide ? (
          <div className="grid grid-cols-12 gap-12 py-10">
            <div className="col-span-4"><div className="sticky top-6 max-h-[calc(100vh-48px)] overflow-y-auto pr-2">{index}</div></div>
            <div className="col-span-8"><AnimatePresence mode="wait" initial={false}><motion.div key={`${r.ver}-${r.sel}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: Q }}><Article r={r} lang={lang} onPlate={setPlate} /></motion.div></AnimatePresence>
              <div className="mt-12 flex justify-between"><button type="button" disabled={!r.hasPrev} onClick={r.prev} className="ui text-[14px] link-u disabled:opacity-30">← {t(lang, L('Previous', 'Өмнөх'))}</button><button type="button" disabled={!r.hasNext} onClick={r.next} className="ui text-[14px] link-u disabled:opacity-30">{t(lang, L('Next', 'Дараах'))} →</button></div></div>
          </div>
        ) : (
          <div className="relative py-8">
            <AnimatePresence mode="wait" initial={false}>
              {reading ? (
                <motion.div key="a" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 30 }} transition={{ duration: 0.3, ease: Q }} className="pb-24">
                  <button type="button" onClick={() => setReading(false)} className="ui mb-6 text-[14px] link-u" data-autofocus>← {t(lang, L('Index', 'Гарчиг'))}</button>
                  <Article r={r} lang={lang} onPlate={setPlate} />
                </motion.div>
              ) : (
                <motion.div key="i" initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }} transition={{ duration: 0.3, ease: Q }}>{index}</motion.div>
              )}
            </AnimatePresence>
            {reading && <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-ink bg-paper px-5 py-3"><button type="button" disabled={!r.hasPrev} onClick={r.prev} className="btn btn-rule h-11 flex-1 disabled:opacity-30">←</button><span className="ui text-[12.5px] text-mute">{r.idx + 1} / {r.list.length}</span><button type="button" disabled={!r.hasNext} onClick={r.next} className="btn btn-ink h-11 flex-1 disabled:opacity-30">→</button></div>}
          </div>
        )}
      </div>
      <Viewer src={plate ? evidenceSrc(r.run, plate) : null} id={plate ?? ''} label={plate ? r.run.evidence[plate]?.label ?? '' : ''} close={() => setPlate(null)} lang={lang} />
    </Frame>
  );
}

export default function App({ route }: { route: Route }) {
  const { lang } = route; const sub = route.parts[1];
  if (sub === 'report') return <Report key={route.params.toString()} lang={lang} route={route} />;
  if (sub === 'new') return <Frame lang={lang} here="new"><Request lang={lang} /></Frame>;
  return <Frame lang={lang} here="today"><Today lang={lang} /></Frame>;
}
