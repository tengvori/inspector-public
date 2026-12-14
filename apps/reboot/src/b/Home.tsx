import { useMemo, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { RUNS, V1, V2, delta, groupOf, reason, req, verdict, type Lang, type Verdict } from '../shared/data';
import { L, href, t, useSection, type Route } from '../shared/router';
import { Section } from './Shell';
import { Workbench } from './Workbench';

const E = [0.25, 1, 0.5, 1] as const;
const VT: Record<Verdict, ReturnType<typeof L>> = { verified: L('Verified', 'Баталгаажсан'), failed: L('Failed', 'Хангаагүй'), unchecked: L('Not checked', 'Шалгаагүй') };
const GLYPH: Record<Verdict, string> = { verified: '✓', failed: '✕', unchecked: '◌' };

function Title({ k, title, lead, lang }: { k: string; title: string; lead?: string; lang: Lang }) {
  return (
    <div className="max-w-[640px]" lang={lang}>
      <p className="k text-blue">{k}</p>
      <h2 className="mt-3 text-[clamp(28px,3.2vw,42px)] leading-[1.08] font-semibold tracking-[-0.03em]">{title}</h2>
      {lead && <p className="mt-4 text-[16.5px] leading-relaxed text-ink-2">{lead}</p>}
    </div>
  );
}

/* Ask the report: plain text search over the 18 sample requirements, with ready-made questions. */
/** Where a requirement row links to: the prototype's report, or the live site's sample report when used as an island. */
/** true when rendered as a tengvori.com island (the host page supplies spacing). */
export let embedded = false;
export const embed = () => { embedded = true; };
export const links = { report: (lang: Lang, id: string) => href(lang, '/app/report') + '?id=' + encodeURIComponent(id) };

export function Ask({ lang }: { lang: Lang }) {
  const presets = [
    { q: L('What was not checked?', 'Юуг шалгаагүй вэ?'), f: (id: string) => verdict(req(V1, id).status) === 'unchecked' },
    { q: L('Which critical requirements failed?', 'Аль чухал шаардлага хангаагүй вэ?'), f: (id: string) => req(V1, id).importance === 'critical' && verdict(req(V1, id).status) === 'failed' },
    { q: L('What did the fix change?', 'Засвар юуг өөрчилсөн бэ?'), f: (id: string) => delta(id) === 'fixed' },
    { q: L('What still fails after the retest?', 'Дахин шалгалтын дараа юу хангаагүй хэвээр вэ?'), f: (id: string) => delta(id) === 'still' },
  ];
  const [p, setP] = useState(0);
  const [text, setText] = useState('');
  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return V1.requirements.filter((r) => (needle ? t(lang, r.statement).toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle) : presets[p].f(r.id)));
  }, [p, text, lang]);
  return (
    <Section id="ask" className={embedded ? "" : "pt-28"}>
      <Title lang={lang} k={t(lang, L('Ask the report', 'Тайлангаас асуух'))} title={t(lang, L('Questions a buyer actually asks, answered from the evidence.', 'Худалдан авагчийн бодит асуултад нотолгоогоор хариулна.'))}
        lead={t(lang, L('Pick a question or type a word. It searches the 18 requirements of the sample in your browser — no AI, nothing sent.', 'Асуулт сонгох эсвэл үг бич. Жишээний 18 шаардлагаас таны хөтөч дотор хайна — AI биш, юу ч илгээгдэхгүй.'))} />
      <div className="surface mt-10 overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="shrink-0 text-mute" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t(lang, presets[p].q)} aria-label={t(lang, L('Search the sample requirements', 'Жишээ шаардлагаас хайх'))} className="h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-2" />
          <span className="k shrink-0">{rows.length} / {V1.requirements.length}</span>
        </div>
        <LayoutGroup id="ask">
          <div className="noscroll flex gap-2 overflow-x-auto border-b border-line px-4 py-3" role="group" aria-label={t(lang, L('Suggested questions', 'Санал болгох асуулт'))}>
            {presets.map((x, i) => (
              <button key={i} type="button" aria-pressed={!text && p === i} onClick={() => { setP(i); setText(''); }} className="relative shrink-0 rounded-full px-3.5 py-1.5 text-[13.5px]">
                {!text && p === i && <motion.span layoutId="askpill" className="absolute inset-0 rounded-full bg-ink" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                <span className={`relative ${!text && p === i ? 'text-bg' : 'text-ink-2'}`}>{t(lang, x.q)}</span>
              </button>
            ))}
          </div>
          <ul className="min-h-[220px] divide-y divide-line">
            <AnimatePresence initial={false} mode="popLayout">
              {rows.map((r, i) => {
                const a = verdict(r.status), b = verdict(req(V2, r.id).status);
                return (
                  <motion.li key={r.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ delay: i * 0.025, duration: 0.22, ease: E }}>
                    <a href={links.report(lang, r.id)} className="grid grid-cols-[1fr_auto] items-center gap-4 px-4 py-3.5 no-underline hover:bg-canvas md:grid-cols-[1fr_160px_auto] md:px-5">
                      <span className="min-w-0"><span className="block text-[15px] leading-snug">{t(lang, r.statement)}</span><span className="k mt-1 block">{t(lang, groupOf(r.id).name)} · {r.id}</span></span>
                      <span className="hidden text-[13px] text-mute md:block">{reason(r, lang)}</span>
                      <span className="flex items-center gap-1.5"><span className={`pill s-${a}`}>{GLYPH[a]}<span className="hidden sm:inline"> v1</span></span><span className="text-mute" aria-hidden="true">→</span><span className={`pill s-${b}`}>{GLYPH[b]}<span className="hidden sm:inline"> v2</span></span></span>
                    </a>
                  </motion.li>
                );
              })}
            </AnimatePresence>
            {rows.length === 0 && <li className="px-5 py-14 text-center text-[14px] text-mute">{t(lang, L('No requirement matches that.', 'Тохирох шаардлага алга.'))}</li>}
          </ul>
        </LayoutGroup>
      </div>
    </Section>
  );
}

/* v1 → v2 as a review diff */
export function Diff({ lang }: { lang: Lang }) {
  const [all, setAll] = useState(false);
  const rows = V1.requirements.map((r) => ({ r, d: delta(r.id) })).filter((x) => all || x.d === 'fixed' || x.d === 'still');
  const stats = { fixed: V1.requirements.filter((r) => delta(r.id) === 'fixed').length, still: V1.requirements.filter((r) => delta(r.id) === 'still').length };
  return (
    <Section className={embedded ? "" : "pt-28"}>
      <Title lang={lang} k={t(lang, L('Retest', 'Дахин шалгалт'))} title={t(lang, L('Review the fix like a pull request.', 'Засварыг pull request шиг хянана.'))}
        lead={t(lang, L('The same requirements, before and after the developer’s fix. Removed lines are how v1 behaved; added lines are v2.', 'Хөгжүүлэгчийн засварын өмнөх ба дараах ижил шаардлагууд. Хасагдсан мөр — v1, нэмэгдсэн мөр — v2.'))} />
      <div className="surface mt-10 overflow-hidden font-mono text-[13px]">
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-canvas px-4 py-3">
          <span className="text-ink">example-dental · v1…v2</span>
          <span className="text-pass">+{stats.fixed} {t(lang, L('fixed', 'засагдсан'))}</span><span className="text-fail">{stats.still} {t(lang, L('still failing', 'хангаагүй хэвээр'))}</span>
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-mute"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="accent-[var(--b-blue)]" />{t(lang, L('Show unchanged', 'Өөрчлөгдөөгүйг харуулах'))}</label>
        </div>
        <motion.ol layout className="py-2">
          <AnimatePresence initial={false}>
            {rows.map(({ r, d }, i) => {
              const a = verdict(r.status), b = verdict(req(V2, r.id).status);
              const changed = d === 'fixed' || d === 'regressed';
              return (
                <motion.li key={r.id} layout initial={{ opacity: 0, height: 0 }} whileInView={{ opacity: 1, height: 'auto' }} viewport={{ once: true, margin: '-40px' }} exit={{ opacity: 0, height: 0 }} transition={{ delay: (i % 8) * 0.03, duration: 0.25 }} className="overflow-hidden">
                  {changed ? (
                    <>
                      <div className="grid grid-cols-[28px_1fr_auto] gap-2 bg-[color-mix(in_oklab,var(--b-fail)_8%,transparent)] px-4 py-1.5"><span className="text-fail">−</span><span className="truncate text-ink-2">{t(lang, r.statement)}</span><span className="text-fail">{GLYPH[a]} {t(lang, VT[a])}</span></div>
                      <div className="grid grid-cols-[28px_1fr_auto] gap-2 bg-[color-mix(in_oklab,var(--b-pass)_9%,transparent)] px-4 py-1.5"><span className="text-pass">+</span><span className="truncate text-ink">{t(lang, r.statement)}</span><span className="text-pass">{GLYPH[b]} {t(lang, VT[b])}</span></div>
                    </>
                  ) : (
                    <div className="grid grid-cols-[28px_1fr_auto] gap-2 px-4 py-1.5"><span className="text-mute"> </span><span className="truncate text-ink-2">{t(lang, r.statement)}</span><span className={b === 'failed' ? 'text-fail' : b === 'verified' ? 'text-pass' : 'text-wait'}>{GLYPH[b]} {t(lang, VT[b])}</span></div>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </motion.ol>
      </div>
    </Section>
  );
}

/* who does what */
export function Lanes({ lang }: { lang: Lang }) {
  const lanes = [
    { who: L('You', 'Та'), steps: [[1, L('Add the software and confirm you may test it', 'Програмаа нэмж, шалгах эрхээ батална')], [3, L('Approve the plan: roles, pages, what counts as a pass', 'Төлөвлөгөөг батална: эрх, хуудас, тэнцэх шалгуур')], [5, L('Read the decision; ask for a retest after the fix', 'Шийдвэрийг уншиж, зассаны дараа дахин шалгуулна')]] },
    { who: L('Your developer', 'Хөгжүүлэгч'), steps: [[2, L('Adds test accounts through a private link', 'Нууц холбоосоор тест бүртгэл нэмнэ')], [5, L('Gets the steps, expected and observed for each failure', 'Алдаа бүрийн алхам, хүлээсэн, ажигласныг авна')]] },
    { who: L('Tengvori', 'Tengvori'), steps: [[4, L('Runs the approved checks read-only and keeps a screen for each', 'Батлагдсан шалгалтыг зөвхөн уншиж ажиллуулж, бүрийн дэлгэцийг хадгална')], [5, L('Repeats failures once and writes the report', 'Алдааг нэг удаа давтаж, тайлан бичнэ')]] },
  ] as const;
  const [s, setS] = useState(1);
  return (
    <Section className={embedded ? "" : "pt-28"}>
      <Title lang={lang} k={t(lang, L('How it works', 'Хэрхэн ажилладаг'))} title={t(lang, L('Three parties, five steps, nobody guessing.', 'Гурван тал, таван алхам, хэн ч таамаглахгүй.'))} />
      <div className="mt-10 flex flex-wrap items-center gap-2" role="tablist" aria-label={t(lang, L('Steps', 'Алхмууд'))}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} role="tab" aria-selected={s === n} onClick={() => setS(n)} className={`grid h-10 w-10 place-items-center rounded-full border font-mono text-[13px] transition-colors ${s === n ? 'border-blue bg-blue text-on-blue' : 'border-line-2 text-ink-2 hover:border-mute'}`}>{n}</button>
        ))}
        <span className="ml-2 text-[13px] text-mute">{t(lang, L('Pick a step', 'Алхам сонго'))}</span>
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {lanes.map((l) => (
          <div key={l.who.en} className="surface p-5">
            <p className="text-[14px] font-semibold">{t(lang, l.who)}</p>
            <ul className="mt-4 space-y-2">
              {l.steps.map(([n, text]) => {
                const on = n === s;
                return (
                  <motion.li key={n} animate={{ opacity: 1, scale: on ? 1 : 0.985 }} transition={{ duration: 0.2 }} className={`relative flex gap-3 rounded-lg p-3 text-[14px] leading-snug transition-colors ${on ? 'bg-blue-soft text-ink' : 'text-mute'}`}>
                    {on && <span className="brk" style={{ inset: 0 }} aria-hidden="true" />}
                    <span className="font-mono text-[12px] text-blue">{n}</span>{t(lang, text)}
                  </motion.li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

export function Home({ route }: { route: Route }) {
  const { lang } = route;
  useSection(route.section);
  return (
    <>
      <Section id="try" className={embedded ? "pt-10 md:pt-14" : "pt-32 md:pt-36"}>
        <div className="grid items-end gap-6 md:grid-cols-[1.1fr_1fr]">
          <motion.h1 className="text-[clamp(36px,5vw,64px)] leading-[1.02] font-semibold tracking-[-0.04em]" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: E }}>
            {t(lang, L('Try an inspection before you trust one.', 'Шалгалтад итгэхээсээ өмнө туршаад үз.'))}
          </motion.h1>
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.5, ease: E }}>
            <p className="text-[16.5px] leading-relaxed text-ink-2">{t(lang, L('Below is a real result from a fictional clinic app. Pick a requirement, run the check, switch to the fixed version and open the evidence — exactly what you get for your own software.', 'Доор зохиомол эмнэлгийн аппын бодит үр дүн байна. Шаардлага сонгож, шалгалт ажиллуулж, засагдсан хувилбар руу шилжиж, нотолгоог нээ — өөрийн програмд яг ийм зүйл авна.'))}</p>
            <div className="mt-5 flex flex-wrap gap-2"><a href={href(lang, '/app/new')} className="btn btn-ink">{t(lang, L('Check your own site free', 'Өөрийн сайтаа үнэгүй шалга'))}</a><a href={href(lang, '/app/report')} className="btn btn-line">{t(lang, L('Full sample report', 'Бүтэн жишээ тайлан'))}</a></div>
          </motion.div>
        </div>
        <motion.div className="mt-10" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15, duration: 0.6, ease: E }}><Workbench lang={lang} /></motion.div>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 font-mono text-[12px] text-mute">
          <span>{RUNS.v1.counts.total} {t(lang, L('requirements', 'шаардлага'))}</span><span>{RUNS.v1.checksRun} {t(lang, L('checks', 'шалгалт'))}</span><span>{RUNS.v1.pages.inspected} {t(lang, L('pages · 2 roles', 'хуудас · 2 эрх'))}</span><span>{t(lang, L('recorded run, replayed in your browser', 'бичигдсэн ажиллагааг хөтөч дотор давтав'))}</span>
        </div>
      </Section>
      <Ask lang={lang} />
      <Diff lang={lang} />
      <Lanes lang={lang} />
      <Section className="pt-28">
        <div className="surface dots flex flex-col items-start gap-6 p-8 md:flex-row md:items-center md:justify-between md:p-12">
          <div><p className="text-[clamp(26px,3vw,38px)] leading-tight font-semibold tracking-[-0.03em]">{t(lang, L('Your site, the same way. Free.', 'Таны сайт ч ийм замаар. Үнэгүй.'))}</p><p className="mt-2 text-[14.5px] text-mute">{t(lang, L('Public pages only. Paid inspections are proposed and not on sale yet.', 'Зөвхөн нийтийн хуудас. Төлбөртэй шалгалт санал төдий, хараахан худалдаагүй.'))}</p></div>
          <a href={href(lang, '/app/new')} className="btn btn-blue h-11 px-5">{t(lang, L('Start a free check', 'Үнэгүй шалгалт эхлэх'))}</a>
        </div>
      </Section>
    </>
  );
}
