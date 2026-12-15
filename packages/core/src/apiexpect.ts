// Business assertions on API responses (phase 1.6). A valid schema says the response has the documented SHAPE; it never
// says the business requirement holds. Each expectation names one value in the response (a JSON path, optionally for one
// record) and an expected value that comes from the approved requirement's own words or from a declared test fact, never
// from an observed response. Evaluation is deterministic and decimal-safe; the business verdict is reported separately
// from the technical (status/schema) verdict, and a business failure must reproduce on a second request.
import type { ApiExpectation, ApiObservation, Finding, Requirement, RequirementResult } from './types.js';
import { isCalendarDate } from './values.js';

export const EXPECT_OPS = ['equals', 'not_equals', 'number_equals', 'between', 'contains', 'not_contains', 'present', 'absent', 'count', 'every_equals', 'date_equals'] as const;
export type ExpectOp = (typeof EXPECT_OPS)[number];
export const OP_TEXT: Record<ExpectOp, { en: string; mn: string }> = {
  equals: { en: 'equals', mn: 'тэнцүү' }, not_equals: { en: 'is not', mn: 'тэнцүү биш' }, number_equals: { en: 'is the number', mn: 'тоо нь' },
  between: { en: 'is between', mn: 'хооронд' }, contains: { en: 'contains', mn: 'агуулна' }, not_contains: { en: 'does not contain', mn: 'агуулахгүй' },
  present: { en: 'is present', mn: 'байна' }, absent: { en: 'is absent', mn: 'байхгүй' }, count: { en: 'has this many items', mn: 'ширхэгийн тоо' },
  every_equals: { en: 'every item equals', mn: 'бүгд тэнцүү' }, date_equals: { en: 'is the date', mn: 'огноо нь' },
};

// ── JSON paths: $.a.b[0].c · $.items[*].price · $[id=1].price · $.items[sku=ABC].stock ──
type Step = { key: string } | { index: number } | { all: true } | { field: string; value: string };
export function parsePath(path: string): Step[] | null {
  if (!/^\$(\.[\w-]+|\[(\d+|\*|[\w-]+=[^\]]{1,80})\])*$/.test(path) || path.length > 200) return null;
  const steps: Step[] = [];
  for (const m of path.slice(1).matchAll(/\.([\w-]+)|\[(\d+)\]|\[(\*)\]|\[([\w-]+)=([^\]]{1,80})\]/g)) {
    if (m[1]) steps.push({ key: m[1] }); else if (m[2]) steps.push({ index: Number(m[2]) }); else if (m[3]) steps.push({ all: true }); else steps.push({ field: m[4]!, value: m[5]! });
  }
  return steps;
}
/** Every value the path selects (a filter or [*] can select several). */
export function selectPath(json: unknown, path: string): unknown[] {
  const steps = parsePath(path); if (!steps) return [];
  let cur: unknown[] = [json];
  for (const s of steps) {
    const next: unknown[] = [];
    for (const v of cur) {
      if ('key' in s) { if (v && typeof v === 'object' && !Array.isArray(v) && s.key in (v as object)) next.push((v as Record<string, unknown>)[s.key]); }
      else if ('index' in s) { if (Array.isArray(v) && s.index < v.length) next.push(v[s.index]); }
      else if ('all' in s) { if (Array.isArray(v)) next.push(...v); }
      else if (Array.isArray(v)) next.push(...v.filter((x) => x && typeof x === 'object' && String((x as Record<string, unknown>)[s.field]) === s.value));
    }
    cur = next;
  }
  return cur;
}

// ── decimal-safe numbers: "$1,250.50", "1250.5", 1250.50 are equal; 50 and 5000 are not; no floating point ──
export function decimal(v: unknown): string | null {
  if (typeof v === 'number') { if (!Number.isFinite(v)) return null; v = v.toString().includes('e') ? v.toFixed(12) : String(v); }
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/^[$€£₮¥]|[$€£₮¥]$|\s?(usd|eur|mnt|tugrik|₮)$/gi, '').replace(/(?<=\d)[,\s](?=\d{3}\b)/g, '').trim();
  const m = s.match(/^(-?)(\d+)(?:\.(\d+))?$/); if (!m) return null;
  const int = m[2]!.replace(/^0+(?=\d)/, ''), frac = (m[3] ?? '').replace(/0+$/, '');
  return `${m[1] && (int !== '0' || frac) ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}
const cmpDec = (a: string, b: string): number => {
  const neg = (x: string) => x.startsWith('-'); if (neg(a) !== neg(b)) return neg(a) ? -1 : 1;
  const [ai, af = ''] = a.replace('-', '').split('.'), [bi, bf = ''] = b.replace('-', '').split('.');
  const n = Math.max(af.length, bf.length); const A = BigInt(ai! + af.padEnd(n, '0')), B = BigInt(bi! + bf.padEnd(n, '0'));
  const r = A === B ? 0 : A < B ? -1 : 1; return neg(a) ? -r : r;
};
const dateIn = (v: unknown, tz?: string): string | null => {
  if (typeof v !== 'string') return null;
  // run 3 (P1): an impossible calendar date in a response is not a date (never rolled over to the next month)
  const ymd = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(v); if (ymd && !isCalendarDate(ymd[1]!)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v); if (Number.isNaN(t)) return null;
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)); } catch { return null; }
};
const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
const same = (v: unknown, expected: string) => {
  if (typeof v === 'boolean') return String(v) === expected.trim().toLowerCase();
  if (v === null) return expected.trim().toLowerCase() === 'null';
  const a = decimal(v), b = decimal(expected); if (a !== null && b !== null) return cmpDec(a, b) === 0;
  return asText(v).trim() === expected.trim();
};

/** One expectation against the selected values: ok, the reason, and what was observed (for the finding). */
export function evaluate(e: Pick<ApiExpectation, 'op' | 'expected' | 'min' | 'max' | 'tz'>, values: unknown[]): { ok: boolean | null; detail: string; observed: string } {
  const shown = values.length ? values.slice(0, 5).map((v) => asText(v).slice(0, 80)).join(', ') : 'not in the response';
  const x = e.expected ?? '';
  switch (e.op) {
    case 'present': return { ok: values.length > 0, detail: values.length ? 'present' : 'missing', observed: shown };
    case 'absent': return { ok: values.length === 0, detail: values.length ? 'present although it must not be' : 'absent', observed: shown };
    case 'count': { const n = Number(decimal(x)); const got = values.length === 1 && Array.isArray(values[0]) ? (values[0] as unknown[]).length : values.length; return { ok: got === n, detail: `${got} item(s), expected ${n}`, observed: String(got) }; }
  }
  if (!values.length) return { ok: null, detail: 'the value is not in the response', observed: shown };
  switch (e.op) {
    case 'equals': return { ok: values.every((v) => same(v, x)), detail: `expected ${x}`, observed: shown };
    case 'not_equals': return { ok: values.every((v) => !same(v, x)), detail: `must not be ${x}`, observed: shown };
    case 'every_equals': return { ok: values.every((v) => same(v, x)), detail: `every item expected ${x}`, observed: shown };
    case 'number_equals': { const b = decimal(x); const ok = !!b && values.every((v) => { const a = decimal(v); return a !== null && cmpDec(a, b) === 0; }); return { ok, detail: `expected the number ${x}`, observed: shown }; }
    case 'between': { const lo = decimal(e.min), hi = decimal(e.max); const ok = values.every((v) => { const a = decimal(v); return a !== null && (!lo || cmpDec(a, lo) >= 0) && (!hi || cmpDec(a, hi) <= 0); }); return { ok, detail: `expected between ${e.min ?? '−∞'} and ${e.max ?? '∞'}`, observed: shown }; }
    case 'contains': return { ok: values.some((v) => (Array.isArray(v) ? v.some((y) => same(y, x)) : asText(v).includes(x))), detail: `expected to contain ${x}`, observed: shown };
    case 'not_contains': return { ok: !values.some((v) => (Array.isArray(v) ? v.some((y) => same(y, x)) : asText(v).includes(x))), detail: `must not contain ${x}`, observed: shown };
    case 'date_equals': { const ok = values.every((v) => dateIn(v, e.tz) === x); return { ok, detail: `expected the date ${x}${e.tz ? ` (${e.tz})` : ''}`, observed: values.map((v) => `${asText(v)}${e.tz ? ` → ${dateIn(v, e.tz)}` : ''}`).join(', ') }; }
  }
  return { ok: null, detail: 'unknown comparison', observed: shown };
}

/** The independent-oracle rule: a value taken from the requirement must be written in it; a test fact must be declared. */
export function oracleProblem(e: Pick<ApiExpectation, 'op' | 'expected' | 'min' | 'max' | 'source' | 'sourceText'>, statement: string): string | null {
  const vals = [e.expected, e.min, e.max].filter((v): v is string => !!v && v.trim() !== '');
  if (['present', 'absent'].includes(e.op)) return null;
  if (!vals.length) return 'enter the expected value';
  if (e.source === 'test_fact') return e.sourceText.trim().length >= 3 ? null : 'say where the test fact comes from (for example: "seeded test data: booking 1 costs 50")';
  const flat = (s: string) => s.toLowerCase().normalize('NFKC');
  const nums = (statement.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map(decimal).filter(Boolean);
  for (const v of vals) {
    const d = decimal(v);
    if (d !== null ? !nums.includes(d) && !flat(statement).includes(flat(v)) : !flat(statement).includes(flat(v))) return `"${v}" is not written in the requirement; use a value the requirement states, or declare it as a test fact`;
  }
  return null;
}

/** Business verdict of a requirement from its API expectations; a failure must reproduce on the second request. */
export function businessResult(q: Requirement, exps: ApiExpectation[], obs: ApiObservation[] | undefined, findings: Finding[], base: string, paths: Map<string, string>): RequirementResult {
  const res = (status: RequirementResult['status'], reason: string): RequirementResult => ({ requirementId: q.id, status, caseIds: [], reason });
  const mine = exps.filter((e) => q.apiExpectations?.includes(e.id));
  if (!mine.length) return res('NOT_TESTED', 'no approved API check is linked to this requirement');
  const failed: string[] = []; let unclear = '', blocked = '';
  for (const e of mine) {
    if (!paths.has(e.checkId)) { blocked ||= 'the API request needs a test key that has not been provided (or was revoked)'; continue; }
    const tries = (obs ?? []).filter((o) => o.checkId === e.checkId).sort((a, b) => a.attempt - b.attempt);
    if (!tries.length) { unclear ||= 'the API request was not sent'; continue; }
    const read = (o: ApiObservation) => (o.status === null || o.status >= 300 || !o.values || !(e.id in o.values) ? null : evaluate(e, o.values[e.id]!.values));
    const r1 = read(tries[0]!);
    if (!r1) { unclear ||= tries[0]!.status === null ? `no response (${tries[0]!.error ?? 'request failed'})` : `the response could not be read (HTTP ${tries[0]!.status})`; continue; }
    if (r1.ok === null) { unclear ||= `${e.path}: ${r1.detail}`; continue; }
    if (r1.ok) continue;
    const r2 = tries[1] ? read(tries[1]) : null;
    if (!r2 || r2.ok !== false) { unclear ||= `${e.path}: the result changed on a second request`; continue; }
    const where = `${base}${paths.get(e.checkId) ?? ''}`;
    failed.push(`${e.path} ${r1.detail}, observed ${r1.observed}`);
    findings.push({ id: `F-BIZ-${e.id}`, title: `${q.statement.slice(0, 90)} — the API answers a different value`, severity: q.importance === 'critical' ? 'critical' : 'high', status: 'FAIL', requirementIds: [q.id],
      expected: `${e.path} ${OP_TEXT[e.op].en} ${e.op === 'between' ? `${e.min ?? ''}–${e.max ?? ''}` : e.expected ?? ''} (${e.source === 'requirement' ? 'stated in the requirement' : `test fact: ${e.sourceText}`})`, observed: `${r1.observed} (the response format itself is valid)`, where,
      steps: [`Send GET ${where}`, `Read ${e.path} in the JSON response`], remediation: 'Correct the value the API returns, or correct the requirement if it is out of date.', evidence: [], category: 'functional', confidence: 'deterministic',
      mn: { title: `${q.statementMn ?? q.statement}`.slice(0, 90) + ' — API өөр утга буцааж байна', expected: `${e.path} ${OP_TEXT[e.op].mn} ${e.expected ?? `${e.min ?? ''}–${e.max ?? ''}`}`, observed: `${r1.observed} (хариуны формат зөв)`, steps: [`GET ${where} илгээнэ`, `JSON хариунаас ${e.path}-г уншина`], remediation: 'API-ийн буцаах утгыг засна уу, эсвэл шаардлага хуучирсан бол шаардлагаа засна уу.' } });
  }
  if (failed.length) return res('FAIL', `business value wrong (reproduced on a second request): ${failed.join('; ').slice(0, 300)}`);
  if (unclear) return res('INCONCLUSIVE', unclear);
  if (blocked) return res('BLOCKED_ACCESS', blocked);
  return res('PASS', `the API returned the expected value(s): ${mine.map((e) => `${e.path} ${OP_TEXT[e.op].en} ${e.expected ?? `${e.min ?? ''}–${e.max ?? ''}`}`).join('; ').slice(0, 300)}`);
}
