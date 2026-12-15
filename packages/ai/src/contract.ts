// Contract intelligence without AI (phase 4.1): what a buyer document says beyond its single sentences. Rules only,
// English and Mongolian, deterministic, so it also runs when AI is off and can be evaluated independently:
//   valuesOf         typed values in a sentence (money with currency, percent, durations, counts, dates, times, tolerances);
//   sectionDigests   a digest of every numbered clause, annex, appendix or schedule, so a revision can tell which ones changed;
//   contradictions   pairs of statements about the same thing with different values, or with opposite polarity;
//   buyerQuestions   short questions for the buyer (unclear quality words, possible contradictions, references to
//                    material that is not in the document, a term used before it is defined);
//   revisionDiff     a new version against the previous one: added, removed, changed and unchanged requirements, and the
//                    unchanged ones whose referenced clause or defined term changed (their approvals must be renewed).
// Every output is a proposal for the buyer; nothing here approves, rejects or judges a requirement.
import { createHash } from 'node:crypto';
import type { ExtractedRequirement, ParsedDocument } from '@tengvori/core';
import { segments } from './account.js';

export interface TypedValue { kind: 'money' | 'percent' | 'duration' | 'count' | 'date' | 'time' | 'tolerance'; raw: string; value: number; unit: string }
const num = (s: string) => Number(s.replace(/[ ,](?=\d{3}\b)/g, '').replace(',', '.'));
const CUR: Record<string, string> = { $: 'USD', usd: 'USD', '€': 'EUR', eur: 'EUR', '£': 'GBP', gbp: 'GBP', '₮': 'MNT', mnt: 'MNT', 'төгрөг': 'MNT', '₹': 'INR' };
const DUR: [RegExp, string][] = [[/^(ms|milliseconds?)$/i, 'ms'], [/^(s|secs?|seconds?|секунд)$/i, 's'], [/^(min|mins|minutes?|минут)$/i, 'min'], [/^(h|hrs?|hours?|цаг)$/i, 'h'], [/^(days?|хоног|өдөр)$/i, 'day'], [/^(weeks?|долоо хоног)$/i, 'week'], [/^(months?|сар)$/i, 'month']];
const N = String.raw`\d{1,3}(?:[ ,]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?`;

/** Typed values in one sentence, in reading order. Amounts keep their currency; durations their unit. */
export function valuesOf(text: string): TypedValue[] {
  const out: { at: number; v: TypedValue }[] = []; const taken: [number, number][] = [];
  const add = (m: RegExpMatchArray, v: Omit<TypedValue, 'raw'>) => { const a = m.index!, b = a + m[0].length; if (taken.some(([x, y]) => a < y && b > x)) return; taken.push([a, b]); out.push({ at: a, v: { ...v, raw: m[0].trim() } }); };
  for (const m of text.matchAll(new RegExp(String.raw`(?:±|\+/-|plus or minus)\s?(${N})\s?(%|(?:ms|secs?|seconds?|mins?|minutes?|h|hours?|days?|mm|cm|kg|px)(?!\p{L}))?`, 'giu'))) add(m, { kind: 'tolerance', value: num(m[1]!), unit: (m[2] ?? '').toLowerCase() });
  for (const m of text.matchAll(new RegExp(String.raw`([$€£₮₹])\s?(${N})|(${N})\s?(usd|eur|gbp|mnt|₮|төгрөг)(?!\p{L})`, 'giu'))) add(m, { kind: 'money', value: num(m[2] ?? m[3]!), unit: CUR[(m[1] ?? m[4]!).toLowerCase()] ?? (m[1] ?? m[4]!) });
  for (const m of text.matchAll(new RegExp(String.raw`(${N})\s?(%|percent(?![a-z])|хув(?:ь|ий))`, 'giu'))) add(m, { kind: 'percent', value: num(m[1]!), unit: '%' });
  for (const m of text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) add(m, { kind: 'date', value: Date.parse(m[1]!) / 864e5, unit: 'day' });
  for (const m of text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) add(m, { kind: 'time', value: Number(m[1]) * 60 + Number(m[2]), unit: 'min' });
  for (const m of text.matchAll(new RegExp(String.raw`(${N})\s?(ms|milliseconds?|secs?|seconds?|s|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|секунд|минут|цаг|хоног|өдөр|сар)(?![a-z])`, 'giu'))) {
    const u = DUR.find(([re]) => re.test(m[2]!))?.[1]; if (u) add(m, { kind: 'duration', value: num(m[1]!), unit: u });
  }
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w.:/-])(?<!(?:section|clause|article|annex|appendix|schedule|paragraph|version|зүйл|хавсралт)\s{1,2})(${N})(?![\w.:%/-])`, 'giu'))) add(m, { kind: 'count', value: num(m[1]!), unit: '' });
  return out.sort((a, b) => a.at - b.at).map((x) => x.v);
}

/** The key a clause, annex or section is referred to by ("4.2", "b" for "Annex B"), or null. */
export function sectionKey(title: string): string | null {
  const t = title.trim();
  const named = t.match(/^(?:#+\s*)?(?:section|clause|article|appendix|schedule|annex|exhibit|хавсралт|зүйл)\s+([\dA-ZА-Я][\w.]*)/iu); if (named) return named[1]!.replace(/\.$/, '').toLowerCase();
  const numbered = t.match(/^(?:#+\s*)?(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s/); return numbered ? numbered[1]! : null;
}
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** A digest of the text of every keyed section (clause, annex, appendix, schedule): what a revision compares. */
export function sectionDigests(doc: ParsedDocument): Record<string, string> {
  const text = new Map<string, string[]>();
  for (const b of doc.blocks) { const k = b.section ? sectionKey(b.section) : null; if (k) text.set(k, [...(text.get(k) ?? []), flat(b.text)]); }
  return Object.fromEntries([...text].map(([k, v]) => [k, createHash('sha256').update(v.join('\n')).digest('hex').slice(0, 16)]));
}
/** References in a sentence to clauses or annexes ("Annex B", "clause 4.2", "хавсралт 2"). */
export const referencesIn = (text: string) => [...text.matchAll(/\b(?:section|clause|article|appendix|schedule|annex|exhibit)\s+([\dA-Z][\w.]*)|хавсралт\s+([\dА-Я]+)/giu)].map((m) => (m[1] ?? m[2]!).replace(/\.$/, '').toLowerCase());

const STOP = new Set('the a an and or of to in on for with by at from as is are be will shall must should can may not no this that each every any all its their our your which who when if than then there per via into within up out has have was were been being after before also only'.split(' '));
const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)));
const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let i = 0; for (const w of a) if (b.has(w)) i++; return i / (a.size + b.size - i); };
const NEG = /\b(not|never|no longer|cannot|can't|must not|may not|shall not)\b|болохгүй|хориглоно|-гүй\b/i;

const threshold = (text: string, v: TypedValue) => { const i = text.indexOf(v.raw); return i > 0 && /\b(?:over|above|under|below|more than|less than|at least|at most|up to|from|exceeding|greater than|minimum|maximum)\s*$/i.test(text.slice(Math.max(0, i - 16), i)); };
export interface Located { text: string; location: { page?: number; section?: string } }
export interface Contradiction { kind: 'value' | 'polarity'; a: Located; b: Located; detail: string }
/** Statements about the same thing (most of their words in common) that state different values of the same kind, or the
 *  same rule once positively and once negatively. Possible contradictions for the buyer to resolve, never a verdict. */
export function contradictions(items: Located[]): Contradiction[] {
  const out: Contradiction[] = []; const w = items.map((x) => words(x.text)); const v = items.map((x) => valuesOf(x.text));
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const sim = jaccard(w[i]!, w[j]!); if (sim < 0.5) continue;
    if (flat(items[i]!.text) === flat(items[j]!.text)) continue;
    for (const x of v[i]!) {
      // a threshold in a condition ("orders over $100 …") is not a stated value: different thresholds are different rules
      if (threshold(items[i]!.text, x)) continue;
      const y = v[j]!.find((q) => q.kind === x.kind && q.unit === x.unit && x.kind !== 'count' && !threshold(items[j]!.text, q));
      if (y && y.value !== x.value) { out.push({ kind: 'value', a: items[i]!, b: items[j]!, detail: `${x.raw} vs ${y.raw}` }); break; }
    }
    if (out.at(-1)?.a === items[i] && out.at(-1)?.b === items[j]) continue;
    if (sim >= 0.7 && NEG.test(items[i]!.text) !== NEG.test(items[j]!.text)) out.push({ kind: 'polarity', a: items[i]!, b: items[j]!, detail: 'one says it must happen, the other that it must not' });
  }
  return out.slice(0, 50);
}

export interface BuyerQuestion { kind: 'ambiguous' | 'contradiction' | 'missing_reference' | 'undefined_term'; en: string; mn: string; about: string[] }
const VAGUE_WORD = /\b(fast|quick(?:ly)?|modern|user[- ]friendly|easy|intuitive|simple|appropriate|reasonable|adequate|robust|scalable|seamless(?:ly)?|efficient(?:ly)?|high[- ]quality|reliable|secure(?:ly)?|responsive|soon|promptly|timely)\b|хурдан|хялбар|тохиромжтой|найдвартай/i;
const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Short questions for the buyer, at most one per subject, in English and Mongolian. */
export function buyerQuestions(doc: ParsedDocument, reqs: Pick<ExtractedRequirement, 'id' | 'excerpt' | 'location' | 'candidate'>[], definitions: { term: string; text: string }[] = []): BuyerQuestion[] {
  const out: BuyerQuestion[] = [];
  for (const r of reqs) {
    const vague = r.excerpt.match(VAGUE_WORD); if (!vague || /\d/.test(r.excerpt)) continue;
    out.push({ kind: 'ambiguous', about: [r.id], en: `"${short(r.excerpt)}": what counts as "${vague[0]}"? Give something that can be checked, for example a number of seconds, steps or pages.`, mn: `"${short(r.excerpt)}": «${vague[0]}» гэдгийг юугаар хэмжих вэ? Шалгаж болохуйц зүйл бичнэ үү, жишээ нь хэдэн секунд, алхам эсвэл хуудас.` });
  }
  const segs = segments(doc).map((s) => ({ text: s.text, location: { ...(s.page !== undefined ? { page: s.page } : {}), ...(s.section ? { section: s.section } : {}) } }));
  for (const c of contradictions(segs)) {
    const where = (x: Located) => x.location.section ?? (x.location.page !== undefined ? `page ${x.location.page}` : 'the document');
    out.push({ kind: 'contradiction', about: [c.a.text, c.b.text], en: c.kind === 'value' ? `${where(c.a)} and ${where(c.b)} give different values (${c.detail}) for what looks like the same thing. Which one is correct?` : `"${short(c.a.text, 60)}" and "${short(c.b.text, 60)}" seem to say opposite things. Which one applies?`, mn: c.kind === 'value' ? `${where(c.a)} ба ${where(c.b)} нэг зүйлд өөр утга (${c.detail}) өгсөн бололтой. Аль нь зөв бэ?` : `"${short(c.a.text, 60)}" ба "${short(c.b.text, 60)}" эсрэг утгатай бололтой. Аль нь хүчинтэй вэ?` });
  }
  const have = new Set(Object.keys(sectionDigests(doc)));
  const missing = new Map<string, string[]>();
  for (const s of segs) for (const k of referencesIn(s.text)) if (!have.has(k)) missing.set(k, [...(missing.get(k) ?? []), s.text]);
  for (const [k, texts] of missing) out.push({ kind: 'missing_reference', about: texts.slice(0, 3), en: `The document refers to "${k.toUpperCase()}" (for example: "${short(texts[0]!, 70)}"), which is not in it. Upload it, or confirm the requirements do not depend on it.`, mn: `Баримтад «${k.toUpperCase()}»-г дурдсан (жишээ нь: "${short(texts[0]!, 70)}") ч тэр нь баримтад алга. Түүнийг оруулах эсвэл шаардлагууд түүнээс хамаарахгүйг баталгаажуулна уу.` });
  // a term defined after it is first used in a requirement is fine; one used in quotes but never defined is asked about
  const defined = new Set(definitions.map((d) => d.term.toLowerCase()));
  const quoted = new Set<string>();
  for (const r of reqs) for (const m of r.excerpt.matchAll(/["“]([A-Z][\w -]{2,40})["”]/g)) if (!defined.has(m[1]!.toLowerCase())) quoted.add(m[1]!);
  for (const t of quoted) out.push({ kind: 'undefined_term', about: [t], en: `"${t}" is written as a defined term but the document does not define it. What does it mean here?`, mn: `«${t}» тодорхойлсон нэр томьёо мэт бичигдсэн ч баримтад тодорхойлоогүй. Энд юуг хэлж байна вэ?` });
  return out.slice(0, 40);
}

export interface Version { requirements: Pick<ExtractedRequirement, 'id' | 'excerpt' | 'location' | 'dependsOn'>[]; definitions?: { term: string; text: string }[]; sections?: Record<string, string> }
type R = Version['requirements'][number];
export interface RevisionDiff { added: R[]; removed: R[]; changed: { from: R; to: R; values: string[] }[]; unchanged: { from: R; to: R }[]; affected: { requirement: R; because: string[] }[] }
/** A new document version against the previous one. A requirement with the same words is unchanged; one in the same
 *  clause (or with most words in common) whose words differ is changed, with the values that differ; the rest are
 *  added or removed. An unchanged requirement is affected when a clause it refers to or a term it uses changed. */
export function revisionDiff(old: Version, neu: Version): RevisionDiff {
  const left = [...old.requirements]; const d: RevisionDiff = { added: [], removed: [], changed: [], unchanged: [], affected: [] };
  const pending: R[] = [];
  for (const n of neu.requirements) { const i = left.findIndex((o) => flat(o.excerpt) === flat(n.excerpt)); if (i >= 0) d.unchanged.push({ from: left.splice(i, 1)[0]!, to: n }); else pending.push(n); }
  for (const n of pending) {
    const nk = n.location.section ? sectionKey(n.location.section) : null; const nw = words(n.excerpt);
    let best = -1, score = 0;
    left.forEach((o, i) => { const ok = o.location.section ? sectionKey(o.location.section) : null; const s = jaccard(words(o.excerpt), nw) + (nk && ok === nk ? 0.25 : 0); if (s > score) { score = s; best = i; } });
    if (best >= 0 && score >= 0.6) {
      const o = left.splice(best, 1)[0]!; const a = valuesOf(o.excerpt).map((v) => v.raw), b = valuesOf(n.excerpt).map((v) => v.raw);
      d.changed.push({ from: o, to: n, values: [...a.filter((x) => !b.includes(x)).map((x) => `-${x}`), ...b.filter((x) => !a.includes(x)).map((x) => `+${x}`)] });
    } else d.added.push(n);
  }
  d.removed = left;
  const os = old.sections ?? {}, ns = neu.sections ?? {};
  const od = new Map((old.definitions ?? []).map((x) => [x.term.toLowerCase(), flat(x.text)])), nd = new Map((neu.definitions ?? []).map((x) => [x.term.toLowerCase(), flat(x.text)]));
  for (const { to } of d.unchanged) {
    const because: string[] = [];
    for (const k of [...new Set([...(to.dependsOn ?? []).filter((x) => x.startsWith('ref:')).map((x) => x.slice(4)), ...referencesIn(to.excerpt)])]) if (os[k] !== ns[k]) because.push(ns[k] === undefined ? `${k.toUpperCase()} was removed` : os[k] === undefined ? `${k.toUpperCase()} was added` : `${k.toUpperCase()} changed`);
    for (const k of (to.dependsOn ?? []).filter((x) => x.startsWith('term:')).map((x) => x.slice(5))) if (od.get(k) !== nd.get(k)) because.push(`the definition of "${k}" changed`);
    if (because.length) d.affected.push({ requirement: to, because });
  }
  return d;
}
