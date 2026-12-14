// Whole-document accounting (phase 1.6): every sentence or table row of a requirements document ends in exactly one
// class, so nothing is skipped silently. Extracted requirements keep their place; sentences that describe behaviour
// without "must/shall" become possible requirements, vague ones ambiguous candidates (both offered to the buyer, not
// pre-selected); definitions, context, contract terms and unreadable text are listed with the reason they are not checks.
// Rules only (no AI), English and Mongolian.
import type { AccountedSegment, ExtractedRequirement, ParsedDocument } from '@tengvori/core';
import { requirementId } from './tasks.js';

const VAGUE = /\b(fast|quick(?:ly)?|modern|user[- ]friendly|easy|intuitive|simple|nice|beautiful|appropriate|reasonable|adequate|robust|scalable|seamless(?:ly)?|efficient(?:ly)?|best[- ]in[- ]class|state[- ]of[- ]the[- ]art|high[- ]quality|reliable|secure(?:ly)?)\b|хурдан|орчин үеийн|хялбар|ойлгомжтой|тохиромжтой|сайн чанартай|найдвартай|гоё/i;
const DEFINITION = /^\s*["“'‘]?([^"”'’]{2,60})["”'’]?\s+(?:means|refers to|is defined as|shall mean|denotes)\b|\b(?:hereinafter|hereafter)\b|гэдэг нь|гэж ойлгоно|гэж нэрлэнэ/i;
const TERMS = /\b(governing law|governed by|laws? of (?:the )?[A-Z]\w+|jurisdiction|confidential|indemnif|liabilit|force majeure|terminat|signature|signed by|witness|warrant(?:y|ies)\b.*\bparties|this agreement is (?:made|entered)|the parties agree|entire agreement|assignment of|payment of the (?:fee|price)|invoice(?:d|s)? (?:within|monthly)|хууль тогтоомж|нууцлал|гэрээг цуцал|гарын үсэг|талууд)/i;
const BEHAVIOUR = /\b(can|cannot|is|are|will|calculat\w*|sends?|shows?|displays?|allows?|lets|supports?|has|have|includes?|lists?|stores?|saves?|charges?|appl(?:y|ies)|creates?|returns?|prevents?|blocks?|notif(?:y|ies)|emails?|exports?|imports?|accepts?|rejects?|redirects?|opens?|loads?|appears?|updates?|deletes?|books?|cancels?)\b|(?:на|нэ|но|нө|даг|дэг|дог|дөг)\.?$/i;
const MODAL = /\b(must|shall|should|needs? to|is required to|are required to|will allow|will be able to|has to|have to|required)\b|ёстой|заавал|шаардлагатай|боломжтой байна|боломжтой байх|хангасан байх|хангана|хийгдэнэ|байна гэж үзнэ/i;

export const FLAGS: [string, RegExp][] = [
  ['negative', /\b(not|never|no longer|cannot|can't|must not|may not|without)\b|болохгүй|хориглоно|-гүй\b|үгүй/i],
  ['condition', /\b(if|when|whenever|only if|in case|provided that|after|before)\b|бол\b|тохиолдолд|үед\b/i],
  ['exception', /\b(except|unless|other than|excluding|apart from)\b|-аас бусад|бусад тохиолдол/i],
  ['money', /[$€£₮]\s?\d|\d\s?(?:usd|eur|mnt|₮|төгрөг)\b/i],
  ['percent', /\d\s?%|\bpercent\b|хувь/i],
  ['date', /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|\b(january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b\d{1,2}:\d{2}\b|сарын|оны/i],
  ['calculation', /\b(total|sum|multipl\w*|calculat\w*|plus|minus|discount|tax|vat|fee|subtotal|rounded|average)\b|нийт|татвар|хөнгөлөлт|тооцоол/i],
  ['cross_reference', /\b(section|clause|article|appendix|schedule|annex|paragraph)\s+[\dA-Z]+|\bas defined\b|\bsee (?:above|below)\b|хавсралт|дээрх|дараах заалт/i],
];
export const flagsOf = (s: string) => FLAGS.filter(([, re]) => re.test(s)).map(([k]) => k);

/** Sentences, list items and table rows of the document, with their location. */
export function segments(doc: ParsedDocument): { text: string; page?: number; section?: string; table?: boolean }[] {
  const out: { text: string; page?: number; section?: string; table?: boolean }[] = [];
  for (const b of doc.blocks) for (const raw of b.text.split(/\n+/)) {
    let line = raw.trim(); if (!line) continue; const table = line.startsWith('|');
    if (/^\|?\s*:?-{3,}/.test(line)) continue;                                  // a table separator row
    if (line.startsWith('|')) line = line.replace(/^\||\|$/g, '').split('|').map((x) => x.trim()).filter(Boolean).join(' — ');
    line = line.replace(/^(?:[-*•–]|\d{1,3}[.)]|[a-z][.)])\s+/i, '').replace(/^#+\s*/, '');
    // several requirements in one sentence: "…; …" and "…, and must …" become separate segments
    for (const sent of line.split(/(?<=[.!?])\s+(?=[A-ZА-ЯӨҮЁ])|;\s+|,?\s+and\s+(?=(?:must|shall|should|will|can)\b)/)) {
      const t = sent.trim(); if (t) out.push({ text: t, ...(table ? { table: true } : {}), ...(b.page !== undefined ? { page: b.page } : {}), ...(b.section ? { section: b.section } : {}) });
    }
  }
  return out.slice(0, 2000);
}

export interface Accounting { candidates: ExtractedRequirement[]; accounted: AccountedSegment[]; definitions: { term: string; text: string }[]; ambiguousIds: string[] }
/** Classify every segment; `extracted` are the requirements already found (rules or AI), by their verbatim excerpts. */
export function accountDocument(doc: ParsedDocument, extracted: ExtractedRequirement[]): Accounting {
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const ex = extracted.map((r) => flat(r.excerpt));
  const accounted: AccountedSegment[] = []; const candidates: ExtractedRequirement[] = []; const definitions: { term: string; text: string }[] = []; const ambiguousIds: string[] = [];
  for (const s of segments(doc)) {
    const f = flat(s.text); const loc = { ...(s.page !== undefined ? { page: s.page } : {}), ...(s.section ? { section: s.section } : {}) };
    const push = (kind: AccountedSegment['kind'], reason: string) => accounted.push({ text: s.text.slice(0, 400), kind, reason, location: loc });
    const hit = extracted.find((r, k) => ex[k] && (ex[k]!.includes(f) || f.includes(ex[k]!)));
    if (hit) {
      // a requirement in "must/should" form that only names a quality ("should be fast") is not checkable as written
      if (VAGUE.test(s.text) && !/\d/.test(s.text)) { ambiguousIds.push(hit.id); push('ambiguous', 'a requirement that names a quality without a measurable outcome: decide what it means before it can be checked'); }
      else push('requirement', 'extracted as a requirement');
      continue;
    }
    const letters = (s.text.match(/[\p{L}]/gu) ?? []).length;
    if (s.text.length < 2 || (letters < 2 && !/\d/.test(s.text)) || letters / s.text.length < 0.15) { push('unreadable', 'no readable words'); continue; }
    // a table row with a value (a price list, a limit table) is a possible requirement for the buyer to confirm
    const tableValue = !!s.table && /\d/.test(s.text);
    const d = s.text.match(DEFINITION);
    if (d) { const term = (d[1] ?? s.text.split(/\s+(?:means|refers to|гэдэг нь)/i)[0] ?? '').trim().slice(0, 60); if (term) definitions.push({ term, text: s.text.slice(0, 400) }); push('definition', `defines "${term}"; requirements that use it depend on it`); continue; }
    if (TERMS.test(s.text)) { push('excluded', 'a contract term between the parties, not behaviour of the software'); continue; }
    const words = s.text.split(/\s+/).length;
    if (!tableValue && words <= 6 && !/[.!?]$/.test(s.text) && !MODAL.test(s.text)) { push('context', s.table ? 'a table header row' : 'a heading or label'); continue; }
    const vague = VAGUE.test(s.text), behaves = tableValue || BEHAVIOUR.test(s.text) || MODAL.test(s.text);
    if (!behaves && !vague) { push('context', 'no behaviour of the software is described'); continue; }
    const kind = vague ? 'ambiguous' : 'potential';
    push(kind, vague ? 'describes a quality without a measurable outcome: decide what it means before it can be checked' : 'describes behaviour without "must" or "shall": a possible requirement for you to confirm');
    const low = s.text.toLowerCase();
    const method: ExtractedRequirement['method'] = /\b(api|endpoint|webhook|integration|synchroni[sz]e)\b/.test(low) ? 'api' : /\b(source code|repository)\b/.test(low) ? 'source' : /\b(support|training|warrant|deadline|hosting|uptime|sla|invoices?|handover)\b/.test(low) ? 'manual' : 'browser';
    candidates.push({ id: requirementId(doc.sha256, s.text), excerpt: s.text, location: loc, interpretation: s.text, importance: 'important', method, access: method === 'api' ? 'api_credentials' : method === 'source' ? 'repository' : method === 'manual' ? 'none' : 'public', acceptance: [], extractor: 'rule', candidate: kind, flags: flagsOf(s.text) });
  }
  return { candidates, accounted, definitions, ambiguousIds };
}

/** Defined terms and cross-referenced sections a requirement depends on (for re-approval when they change). */
export function dependenciesOf(text: string, definitions: { term: string }[]): string[] {
  const low = text.toLowerCase();
  const terms = definitions.map((d) => d.term).filter((t) => t.length >= 2 && low.includes(t.toLowerCase())).map((t) => `term:${t.toLowerCase()}`);
  const refs = [...text.matchAll(/\b(?:section|clause|article|appendix|annex)\s+([\dA-Z][\w.]*)/gi)].map((m) => `ref:${m[1]!.toLowerCase()}`);
  return [...new Set([...terms, ...refs])];
}
