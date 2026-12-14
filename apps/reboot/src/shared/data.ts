// Typed access to the synthetic run (see scripts/data.mjs). Everything the prototypes show about the sample comes from here.
import raw from './data.json';

export type Lang = 'en' | 'mn';
export type Tx = { en: string; mn: string };
export type Status = 'PASS' | 'FAIL' | 'NOT_TESTED' | 'MANUAL_REQUIRED';
export type Verdict = 'verified' | 'failed' | 'unchecked';

export interface Requirement { id: string; statement: Tx; importance: 'critical' | 'important' | 'nice'; status: Status; reason: string; source: string | null; findings: string[]; evidence: string[] }
export interface Finding { id: string; severity: 'high' | 'medium' | 'low'; category: string; requirementIds: string[]; title: Tx; expected: Tx; observed: Tx; where: string; steps: { en: string[]; mn: string[] }; remediation: Tx; evidence: string[] }
export interface Run {
  tag: 'v1' | 'v2'; release: string; generatedAt: string; browser: string;
  decision: { state: string; headline: string; detail: string };
  counts: { verified: number; failed: number; notVerified: number; total: number };
  checksRun: number; pages: { discovered: number; inspected: number; signedIn: number };
  coverage: { key: string; area: string; state: string; label: string; note: Tx }[];
  requirements: Requirement[]; findings: Finding[]; evidence: Record<string, { src: string; label: string }>;
}
export interface Plan {
  id: 'website_check' | 'delivery' | 'contract' | 'monitoring'; kind: 'free' | 'one_time' | 'subscription'; priceUsd: number | null; interval: 'month' | null;
  status: 'available' | 'proposed'; name: Tx; summary: Tx; includes: Tx[];
  features: { signedIn: boolean; documentsAi: boolean; api: boolean; source: boolean; scheduled: boolean };
  limits: { pages: number; roles: number; retests: number; apiChecks: number; documents: number; contractPages: number; evidenceDays: number; scheduledPerMonth: number;
    evidenceMb: number; browserMinutes: number; sourceFiles: number; repositoryMb: number };
}

const d = raw as unknown as { catalogVersion: string; v1: Run; v2: Run; catalog: Plan[] };
export const V1 = d.v1;
export const V2 = d.v2;
export const RUNS = { v1: d.v1, v2: d.v2 } as const;
export const CATALOG = d.catalog;
export const CATALOG_VERSION = d.catalogVersion;

export const verdict = (s: Status): Verdict => (s === 'PASS' ? 'verified' : s === 'FAIL' ? 'failed' : 'unchecked');
export const req = (run: Run, id: string) => run.requirements.find((r) => r.id === id)!;
export const finding = (run: Run, id: string) => run.findings.find((f) => f.id === id);
export const evidenceSrc = (run: Run, id: string) => '/' + (run.evidence[id]?.src ?? '');

/** The headline case used across all three directions: a Patient could open the clinic's staff page in v1, refused in v2. */
export const HERO = { id: 'RA-Patient-denied', v1Evidence: 'E10', v2Evidence: 'E9', finding: 'A-Patient-denied-/admin' } as const;

/** Requirement groups by origin (engine id prefixes). */
export const GROUPS: { key: string; match: (id: string) => boolean; name: Tx }[] = [
  { key: 'contract', match: (id) => id.startsWith('R-'), name: { en: 'From the contract', mn: 'Гэрээнээс' } },
  { key: 'access', match: (id) => id.startsWith('RA-'), name: { en: 'Roles and access', mn: 'Эрх, хандалт' } },
  { key: 'api', match: (id) => id.startsWith('API-'), name: { en: 'API', mn: 'API' } },
  { key: 'website', match: (id) => id.startsWith('WC-'), name: { en: 'Website quality', mn: 'Вэбсайтын чанар' } },
];
export const groupOf = (id: string) => GROUPS.find((g) => g.match(id))!;

const IMP = { critical: 0, important: 1, nice: 2 } as const;
const VRANK: Record<Verdict, number> = { failed: 0, unchecked: 1, verified: 2 };
/** Failures first, then unchecked, then verified; critical first inside each. Unchecked items are never dropped. */
export const ordered = (rs: Requirement[]) => [...rs].sort((a, b) => VRANK[verdict(a.status)] - VRANK[verdict(b.status)] || IMP[a.importance] - IMP[b.importance]);

/** What changed between the defective build and the retest, per requirement. */
export function delta(id: string): 'fixed' | 'still' | 'same-ok' | 'unchecked' | 'regressed' {
  const a = verdict(req(V1, id).status), b = verdict(req(V2, id).status);
  if (a === 'failed' && b === 'verified') return 'fixed';
  if (a === 'failed' && b === 'failed') return 'still';
  if (a === 'verified' && b === 'failed') return 'regressed';
  if (b === 'unchecked') return 'unchecked';
  return 'same-ok';
}

/** Fictional statement-of-work clauses for the demonstrations. The section titles are the ones the synthetic run cites;
 *  the clause wording is written for the demo and labelled as fictional wherever it is shown. */
export const CONTRACT = [
  { n: '1', title: { en: 'Public website', mn: 'Нийтийн вэбсайт' }, text: { en: 'Every page fits a phone screen.', mn: 'Хуудас бүр гар утасны дэлгэцэнд багтана.' }, req: 'R-sow002' },
  { n: '2', title: { en: 'Online booking', mn: 'Онлайн захиалга' }, text: { en: 'Patients can book an appointment online.', mn: 'Өвчтөн онлайнаар цаг захиална.' }, req: 'R-sow001' },
  { n: '3', title: { en: 'Roles', mn: 'Эрх' }, text: { en: 'Patients cannot open pages meant for clinic staff.', mn: 'Өвчтөн эмнэлгийн ажилтанд зориулсан хуудсыг нээж чадахгүй.' }, req: 'RA-Patient-denied' },
  { n: '4', title: { en: 'Support', mn: 'Дэмжлэг' }, text: { en: 'Reported defects are fixed within 5 working days.', mn: 'Мэдэгдсэн алдааг 5 ажлын өдөрт засна.' }, req: 'R-sow003' },
] as const;

const AREA_MN: Record<string, string> = { functional: 'Функциональ шаардлага', contract: 'Гэрээний шаардлага', signed_in: 'Нэвтэрсний дараах хэсэг', website: 'Вэбсайтын чанар', mobile: 'Гар утсанд тохирох байдал', accessibility: 'Хүртээмж (автомат дүрэм)', source: 'Эх кодын хяналт', security: 'Аюулгүй байдлын үнэлгээ' };
const STATE_MN: Record<string, string> = { pending: 'Хараахан баталгаажаагүй', action_required: 'Засвар шаардлагатай', partial: 'Хэсэгчлэн баталгаажсан', not_connected: 'Холбогдоогүй', limited: 'Хязгаарлагдмал', verified: 'Баталгаажсан' };
export const areaName = (c: { key: string; area: string }, lang: Lang) => (lang === 'mn' ? AREA_MN[c.key] ?? c.area : c.area);
export const stateLabel = (c: { state: string; label: string }, lang: Lang) => (lang === 'mn' ? STATE_MN[c.state] ?? c.label : c.label);

/** The engine's reason strings come in a fixed set of shapes; Mongolian renderings of each. */
const REASONS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^(\d+) issue\(s\) on visited pages$/, (m) => `Нээсэн хуудсуудад ${m[1]} асуудал`],
  [/^no issue on (\d+) visited page\(s\)$/, (m) => `Нээсэн ${m[1]} хуудсанд асуудал алга`],
  [/^signed in; landed on (\S+)$/, (m) => `Нэвтэрсэн; ${m[1]} руу орсон`],
  [/^(\d+) page\(s\) opened as expected$/, (m) => `${m[1]} хуудас зөв нээгдсэн`],
  [/^(\d+) page\(s\) refused access as expected$/, (m) => `${m[1]} хуудас хандалтыг зөв хориглосон`],
  [/^(\d+) of (\d+) page\(s\) opened although they should not, reproduced on a second attempt$/, (m) => `${m[2]}-с ${m[1]} хуудас нээгдэх ёсгүй байхад нээгдсэн; хоёр дахь оролдлогоор давтагдсан`],
  [/^reproduced on a second request$/, () => 'Хоёр дахь хүсэлтээр давтагдсан'],
  [/^(\d+) request\(s\) answered as documented$/, (m) => `${m[1]} хүсэлт баримтын дагуу хариулсан`],
  [/^needs a person to check$/, () => 'Хүн шалгах шаардлагатай'],
  [/^no approved check covers it$/, () => 'Батлагдсан шалгалт үүнийг хамраагүй'],
];
export function reason(r: { reason: string }, lang: Lang) {
  if (lang === 'en') return r.reason.charAt(0).toUpperCase() + r.reason.slice(1);
  for (const [re, f] of REASONS) { const m = r.reason.match(re); if (m) return f(m); }
  return r.reason;
}

/** Dates in both languages without relying on the browser's Mongolian locale data (often missing). */
export function fmtDate(iso: string, lang: Lang, style: 'short' | 'long' = 'short') {
  const d = new Date(iso);
  if (lang === 'mn') return style === 'long' ? `${d.getUTCFullYear()} оны ${d.getUTCMonth() + 1}-р сарын ${d.getUTCDate()}` : `${d.getUTCMonth() + 1}-р сарын ${d.getUTCDate()}`;
  return d.toLocaleDateString('en-GB', style === 'long' ? { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
