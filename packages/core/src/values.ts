// Strict contractual values (run 3, P1; independent review: "2026-02-30" became 2026-03-02, "2026-13-01" a NaN, "USD 50"
// a plain count). Shared by contract reading (ai/contract.ts), expected values (oracle.ts) and API value checks
// (apiexpect.ts), so a date or an amount means the same thing everywhere. Nothing here normalises an impossible date or
// guesses a currency: an impossible date is reported with its reason, and an ambiguous number or date is returned with
// the readings it could have, for a person to decide.

/** Days in a month of the proleptic Gregorian calendar. */
export const daysInMonth = (y: number, m: number) => (m === 2 ? ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);

/** Why y-m-d is not a calendar date, or null when it is one. */
export function calendarProblem(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || y < 1000 || y > 9999) return `the year ${y} is outside 1000–9999`;
  if (!Number.isInteger(m) || m < 1 || m > 12) return `there is no month ${m}`;
  const n = daysInMonth(y, m);
  if (!Number.isInteger(d) || d < 1 || d > n) return `${MONTHS[m - 1]} ${y} has ${n} days, so day ${d} does not exist`;
  return null;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** An ISO calendar date "YYYY-MM-DD" checked against the calendar: never rolled over to the next month. */
export function isoDate(s: string): { ok: true; iso: string; day: number } | { ok: false; why: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return { ok: false, why: `"${s}" is not written as YYYY-MM-DD` };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const why = calendarProblem(y, mo, d); if (why) return { ok: false, why };
  return { ok: true, iso: m[0], day: Date.UTC(y, mo - 1, d) / 864e5 };
}
export const isCalendarDate = (s: string) => isoDate(s).ok;

/** Currencies by ISO code, symbol and common local name. ¥ alone is JPY or CNY: ambiguous, see currencyOf. */
const CODES = ['USD', 'EUR', 'GBP', 'MNT', 'JPY', 'CNY', 'KRW', 'RUB', 'INR', 'AUD', 'CAD', 'CHF', 'SGD', 'HKD'];
const SYMBOLS: Record<string, string> = { $: 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP', '₮': 'MNT', '₹': 'INR', '₩': 'KRW', '₽': 'RUB' };
const NAMES: Record<string, string> = { 'төгрөг': 'MNT', 'төг': 'MNT', 'доллар': 'USD', 'ам.доллар': 'USD', 'евро': 'EUR', 'юань': 'CNY', 'иен': 'JPY', 'вон': 'KRW', 'рубль': 'RUB', 'dollars': 'USD', 'dollar': 'USD', 'euros': 'EUR', 'euro': 'EUR', 'yen': 'JPY', 'pounds': 'GBP' };
/** The currency a token names, `ambiguous` when it can be more than one ("¥": JPY or CNY), or null when it is none. */
export function currencyOf(tok: string): { code: string; ambiguous?: string } | null {
  const t = tok.trim(); const u = t.toUpperCase();
  if (CODES.includes(u)) return { code: u };
  if (t in SYMBOLS) return { code: SYMBOLS[t]! };
  if (t === '¥' || t === '￥') return { code: 'JPY', ambiguous: '"¥" is used for both Japanese yen (JPY) and Chinese yuan (CNY)' };
  const n = NAMES[t.toLowerCase()]; return n ? { code: n } : null;
}
/** Regex source of every currency token (longest first), for building matchers. */
export const CURRENCY_TOKENS = [...CODES, 'US\\$', '\\$', '€', '£', '₮', '₹', '₩', '₽', '¥', '￥', ...Object.keys(NAMES).sort((a, b) => b.length - a.length).map((k) => k.replace('.', '\\.'))].join('|');

/** A written number with optional sign, thousands separators (comma, point, space, no-break spaces, apostrophe) and a
 *  decimal comma or point. With both marks the later one is the decimal mark ("1,200.50", "1.200,50"); a repeated mark
 *  separates thousands ("1,200,000"); one comma before exactly three digits separates thousands ("1,200"); one point
 *  before exactly three digits ("1.200") is read as a decimal but marked `ambiguous` (it means 1200 in many countries). */
export function readNumber(raw: string): { value: number; ambiguous?: string } | null {
  let s = raw.trim().replace(/[\u00A0\u202F\u2009']/g, ' ');
  const neg = /^[-\u2212]/.test(s); if (neg) s = s.slice(1).trimStart();
  if (!/^\d(?:[\d ,.]*\d)?$/.test(s) || /[ ,.]{2}/.test(s)) return null;
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  let dec = -1; let ambiguous: string | undefined;
  if (dot >= 0 && comma >= 0) dec = Math.max(dot, comma);
  else if (dot >= 0 || comma >= 0) {
    const c = dot >= 0 ? '.' : ',', k = Math.max(dot, comma);
    const once = s.split(c).length === 2, three = s.length - k - 1 === 3, lead = s.slice(0, k).replace(/ /g, '');
    if (!once) dec = -1;
    else if (three && lead !== '0' && c === ',') dec = -1;
    else { dec = k; if (three && lead !== '0') ambiguous = `"${raw.trim()}" can mean ${Number(s.replace(/[ .]/g, ''))} or ${Number(s.replace(/ /g, ''))}`; }
  }
  const int = dec >= 0 ? s.slice(0, dec) : s, frac = dec >= 0 ? s.slice(dec + 1) : '';
  const groups = int.split(/[ ,.]/);
  if (groups.length > 1 && !(/^\d{1,3}$/.test(groups[0]!) && groups.slice(1).every((g) => /^\d{3}$/.test(g)))) return null;
  if (dec >= 0 && !/^\d+$/.test(frac)) return null;
  const v = Number(`${groups.join('')}${frac ? '.' + frac : ''}`);
  return Number.isFinite(v) ? { value: neg ? -v : v, ...(ambiguous ? { ambiguous } : {}) } : null;
}
