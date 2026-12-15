// Independent expected values (the test oracle). An expected value is computed here from the requirement's own words,
// approved facts about the test data, the synthetic inputs a case types in and the run date. It is never read from the
// software under test: the implementation cannot be the oracle for its own correctness.
//
// Arithmetic is exact: quantities are scaled integers (BigInt, four decimals), money is rounded once, at the end, to the
// minor unit with half-up rounding. Dates are calendar days in the plan's time zone; "N days after D" adds N calendar
// days to D and ignores the time of day.
import type { OracleExpr, OracleSpec } from './types.js';
import { currencyOf, CURRENCY_TOKENS, isCalendarDate } from './values.js';

export interface OracleContext {
  /** the requirement statement: every { req } literal must occur in it */
  requirement: string;
  fixtures: Record<string, string | number>;
  inputs: Record<string, string>;
  /** run date YYYY-MM-DD in the plan's time zone */
  today: string;
}
export interface OracleValue {
  kind: 'date' | 'money' | 'number';
  /** the canonical form ("2026-12-26", "$2.50", "5") */
  canonical: string;
  /** forms a page may show the same value in; an assertion must contain one of them */
  renderings: string[];
  /** how it was computed, in plain words, for the report */
  derivation: string;
  sources: ('requirement' | 'fixture' | 'input' | 'run_date')[];
}
export class OracleError extends Error {}

const SCALE = 10_000n;
type Q = { v: bigint; currency: string | null; date: string | null; src: OracleValue['sources']; how: string };
const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();

/** One number inside a literal ("$0.50" → 0.50 USD, "14 days" → 14, "10%" → 10, "2,500₮" → 2500 MNT). */
export function parseQuantity(raw: string): { v: bigint; currency: string | null } {
  const s = String(raw).trim();
  const nums = s.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  if (nums.length !== 1) throw new OracleError(`"${s}" must contain exactly one number`);
  const t = nums[0]!.replace(/,(?=\d{3}\b)/g, '');
  const [i, f = ''] = t.split('.');
  if (f.length > 4) throw new OracleError(`"${s}" has more than four decimals`);
  const v = BigInt(i!) * SCALE + BigInt((f + '0000').slice(0, 4));
  // run 3 (P1): every supported currency keeps its identity; two different ones, or an ambiguous sign (¥), are refused
  const found = [...new Set([...s.matchAll(new RegExp(`(?<![\\p{L}])(${CURRENCY_TOKENS})(?![\\p{L}])`, 'giu'))].map((m) => currencyOf(m[1]!)).filter((c) => !!c))];
  if (found.some((c) => c!.ambiguous)) throw new OracleError(`"${s}": ${found.find((c) => c!.ambiguous)!.ambiguous}; write the currency code`);
  const codes = [...new Set(found.map((c) => c!.code))]; if (codes.length > 1) throw new OracleError(`"${s}" names more than one currency (${codes.join(', ')})`);
  const currency = codes[0] ?? null;
  return { v: /^-/.test(s) ? -v : v, currency };
}
// run 3 (P1): a calendar date, never rolled over (Date.parse took 2026-02-30 as 2026-03-02)
const isDate = (s: string) => isCalendarDate(s);

function evalExpr(e: OracleExpr, ctx: OracleContext): Q {
  if (!e || typeof e !== 'object') throw new OracleError('unknown oracle expression');
  if ('req' in e) {
    if (typeof e.req !== 'string' || !norm(ctx.requirement).includes(norm(e.req))) throw new OracleError(`"${e.req}" is not stated in the requirement`);
    return { ...parseQuantity(e.req), date: null, src: ['requirement'], how: e.req };
  }
  if ('fixture' in e) {
    if (!(e.fixture in ctx.fixtures)) throw new OracleError(`no approved test-data fact "${e.fixture}"`);
    const raw = String(ctx.fixtures[e.fixture]);
    if (isDate(raw)) return { v: 0n, currency: null, date: raw, src: ['fixture'], how: `${e.fixture} (${raw})` };
    return { ...parseQuantity(raw), date: null, src: ['fixture'], how: `${e.fixture} (${raw})` };
  }
  if ('input' in e) {
    if (!(e.input in ctx.inputs)) throw new OracleError(`no synthetic input "${e.input}"`);
    return { ...parseQuantity(ctx.inputs[e.input]!), date: null, src: ['input'], how: `${e.input} (${ctx.inputs[e.input]})` };
  }
  if ('today' in e) {
    if (!isDate(ctx.today)) throw new OracleError('no run date');
    return { v: 0n, currency: null, date: ctx.today, src: ['run_date'], how: `the run date (${ctx.today})` };
  }
  if ('count' in e) {
    // the number of approved test-data facts with this prefix ("loan." counts every seeded loan)
    const n = Object.keys(ctx.fixtures).filter((k) => k.startsWith(e.count)).length;
    if (!n) throw new OracleError(`no approved test-data facts start with "${e.count}"`);
    return { v: BigInt(n) * SCALE, currency: null, date: null, src: ['fixture'], how: `the number of seeded "${e.count}" records (${n})` };
  }
  const pair = (k: 'mul' | 'add' | 'sub' | 'percentOff') => {
    const xs = (e as Record<string, unknown>)[k];
    if (!Array.isArray(xs) || xs.length !== 2) throw new OracleError(`${k} takes two operands`);
    return [evalExpr(xs[0] as OracleExpr, ctx), evalExpr(xs[1] as OracleExpr, ctx)] as const;
  };
  const both = (a: Q, b: Q, v: bigint, how: string): Q => {
    if (a.date || b.date) throw new OracleError('dates can only be shifted by days');
    if (a.currency && b.currency && a.currency !== b.currency) throw new OracleError('mixed currencies');
    return { v, currency: a.currency ?? b.currency, date: null, src: [...new Set([...a.src, ...b.src])], how };
  };
  if ('mul' in e) { const [a, b] = pair('mul'); return both(a, b, (a.v * b.v) / SCALE, `${a.how} × ${b.how}`); }
  if ('add' in e) { const [a, b] = pair('add'); return both(a, b, a.v + b.v, `${a.how} + ${b.how}`); }
  if ('sub' in e) { const [a, b] = pair('sub'); return both(a, b, a.v - b.v, `${a.how} − ${b.how}`); }
  if ('percentOff' in e) { const [a, p] = pair('percentOff'); return both(a, { ...p, currency: null }, (a.v * (100n * SCALE - p.v)) / (100n * SCALE), `${a.how} less ${p.how}`); }
  throw new OracleError('unknown oracle expression');
}

/** Round half up (away from zero) to `digits` decimals; returns the value in units of 10^-digits. */
const roundTo = (v: bigint, digits: number) => { const unit = SCALE / 10n ** BigInt(digits); return v >= 0n ? (v + unit / 2n) / unit : -((-v + unit / 2n) / unit); };
const fixed = (minor: bigint, digits: number) => { const neg = minor < 0n; const s = (neg ? -minor : minor).toString().padStart(digits + 1, '0'); return `${neg ? '-' : ''}${digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s}`; };
const group = (s: string) => s.replace(/^(-?\d+)/, (m) => m.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function dateRenderings(iso: string): string[] {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const M = MONTHS[m - 1]!, pad = (n: number) => String(n).padStart(2, '0');
  return [iso, `${M.slice(0, 3)} ${d}, ${y}`, `${M} ${d}, ${y}`, `${d} ${M.slice(0, 3)} ${y}`, `${d} ${M} ${y}`, `${pad(m)}/${pad(d)}/${y}`, `${pad(d)}.${pad(m)}.${y}`, `${y}.${pad(m)}.${pad(d)}`, `${y}/${pad(m)}/${pad(d)}`];
}

/** Compute one expected value. Throws OracleError when an input is missing or not independent of the software. */
export function evaluateOracle(spec: OracleSpec, ctx: OracleContext): OracleValue {
  if (!spec || typeof spec !== 'object') throw new OracleError('no oracle');
  if (spec.type === 'date') {
    const base = evalExpr(spec.base, ctx), days = evalExpr(spec.addDays, ctx);
    if (!base.date) throw new OracleError('a date rule needs a base date (the run date or a dated test-data fact)');
    if (days.date || days.v % SCALE !== 0n) throw new OracleError('a date can only be shifted by whole days');
    const iso = new Date(Date.parse(base.date + 'T00:00:00Z') + Number(days.v / SCALE) * 864e5).toISOString().slice(0, 10);
    return { kind: 'date', canonical: iso, renderings: dateRenderings(iso), derivation: `${base.how} + ${days.how} = ${iso}`, sources: [...new Set([...base.src, ...days.src])] };
  }
  if (spec.type !== 'money' && spec.type !== 'number') throw new OracleError('unknown oracle type');
  const q = evalExpr(spec.expr, ctx);
  if (q.date) throw new OracleError('a date is not a number');
  if (spec.type === 'money') {
    const digits = q.currency === 'MNT' ? 0 : 2;
    const s = fixed(roundTo(q.v, digits), digits);
    const sym = q.currency === 'EUR' ? '€' : q.currency === 'MNT' ? '' : '$';
    const canonical = q.currency === 'MNT' ? `${group(s)}₮` : `${sym}${group(s)}`;
    const renderings = [...new Set([canonical, `${sym}${s}`, group(s), s, ...(q.currency === 'MNT' ? [`${group(s)} ₮`, `${group(s)} төгрөг`] : [])])];
    return { kind: 'money', canonical, renderings, derivation: `${q.how} = ${canonical}`, sources: q.src };
  }
  const n = fixed(roundTo(q.v, 4), 4).replace(/\.?0+$/, '') || '0';
  return { kind: 'number', canonical: n, renderings: [...new Set([n, group(n)])], derivation: `${q.how} = ${n}`, sources: q.src };
}

/** Does a literal show this expected value? An exact rendering bounded by non-digits ("$12.50" does not show "$2.50"). */
export function showsValue(literal: string, v: OracleValue): boolean {
  const l = norm(literal);
  return v.renderings.some((r) => {
    const n = norm(r); let i = l.indexOf(n);
    while (i >= 0) {
      const before = l[i - 1] ?? ' ', after = l.slice(i + n.length, i + n.length + 2);
      if (!/[\d.,]/.test(before) && !/^\d/.test(after) && !/^[.,]\d/.test(after)) return true;
      i = l.indexOf(n, i + 1);
    }
    return false;
  });
}

/** The calendar date at `at` in an IANA time zone (the plan's), e.g. 2026-12-12T17:30Z is 2026-12-13 in Ulaanbaatar.
 *  An unknown zone is refused rather than guessed. */
export function todayIn(timeZone = 'UTC', at = new Date()): string {
  let parts: Intl.DateTimeFormatPart[];
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at); }
  catch { throw new OracleError(`unknown time zone "${timeZone}"`); }
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
