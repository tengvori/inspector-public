// The one plan catalog (INSPECTOR_PRICING_CATALOG.md). The pricing page, entitlement checks, usage enforcement and the
// founder's admin read it; nothing else defines a price or a limit. Paid products are PROPOSED: prices need founder
// approval and measured unit economics, and live billing stays off until the commercial gates pass.
export const CATALOG_VERSION = '2026-12-12-proposal';

export interface Limits {
  pagesPerInspection: number;      // public + signed-in page views
  browserMinutes: number;          // per inspection (monitoring: per month)
  testRoles: number;               // signed-in roles ("workflows")
  aiTokens: number;                // model input + output tokens per inspection (monitoring: per month)
  contractDocuments: number; contractPages: number;
  apiChecks: number;
  sourceFiles: number; repositoryMb: number;
  evidenceMb: number; evidenceDays: number;
  retests: number;                 // retests included after the first run
  concurrentJobs: number;
  scheduledPerMonth: number;
}
export interface Product {
  id: 'website_check' | 'delivery' | 'contract' | 'monitoring';
  name: { en: string; mn: string }; summary: { en: string; mn: string };
  kind: 'free' | 'one_time' | 'subscription';
  priceUsd: number | null; interval?: 'month';
  status: 'available' | 'proposed';
  features: { signedIn: boolean; documentsAi: boolean; api: boolean; source: boolean; scheduled: boolean };
  includes: { en: string; mn: string }[];
  limits: Limits;
}

const L = (o: Partial<Limits>): Limits => ({ pagesPerInspection: 10, browserMinutes: 5, testRoles: 0, aiTokens: 0, contractDocuments: 0, contractPages: 0, apiChecks: 0, sourceFiles: 0, repositoryMb: 0, evidenceMb: 25, evidenceDays: 30, retests: 3, concurrentJobs: 1, scheduledPerMonth: 0, ...o });

export const CATALOG: Product[] = [
  { id: 'website_check', kind: 'free', priceUsd: 0, status: 'available',
    name: { en: 'Website Check', mn: 'Вэбсайтын шалгалт' }, summary: { en: 'A limited check of a public website.', mn: 'Нийтийн вэбсайтын хязгаарлагдмал шалгалт.' },
    features: { signedIn: false, documentsAi: false, api: false, source: false, scheduled: false },
    includes: [{ en: 'Up to 10 pages', mn: '10 хуудас хүртэл' }, { en: 'Pages that fail to load and broken files', mn: 'Нээгдэхгүй хуудас, эвдэрсэн файл' }, { en: 'Phone and tablet layout', mn: 'Гар утас, таблетын харагдац' }, { en: 'Visible errors and automated accessibility rules', mn: 'Харагдах алдаа, хүртээмжийн автомат дүрэм' }],
    // no included retests: a free check is simply run again (one at a time, at most 20 starts a day per workspace)
    limits: L({ retests: 0 }) },
  { id: 'delivery', kind: 'one_time', priceUsd: 49, status: 'proposed',
    name: { en: 'Delivery Inspection', mn: 'Хүлээн авах шалгалт' }, summary: { en: 'A one-time check of the software you are about to accept.', mn: 'Хүлээн авах гэж буй програмын нэг удаагийн шалгалт.' },
    features: { signedIn: true, documentsAi: true, api: true, source: false, scheduled: false },
    includes: [{ en: 'Up to 50 pages', mn: '50 хуудас хүртэл' }, { en: 'Test accounts for up to 3 roles', mn: '3 хүртэлх эрхийн тест бүртгэл' }, { en: 'Business workflow and access checks', mn: 'Бизнесийн урсгал, хандалтын шалгалт' }, { en: 'Evidence report and 2 retests', mn: 'Нотолгоотой тайлан, 2 дахин шалгалт' }],
    limits: L({ pagesPerInspection: 50, browserMinutes: 30, testRoles: 3, aiTokens: 300_000, contractDocuments: 1, contractPages: 20, apiChecks: 20, evidenceMb: 200, evidenceDays: 90, retests: 2, concurrentJobs: 2 }) },
  { id: 'contract', kind: 'one_time', priceUsd: 149, status: 'proposed',
    name: { en: 'Contract Inspection', mn: 'Гэрээний шалгалт' }, summary: { en: 'Check the software against your contract or statement of work.', mn: 'Програмыг гэрээ, ажлын даалгавартай тулгаж шалгах.' },
    features: { signedIn: true, documentsAi: true, api: true, source: true, scheduled: false },
    includes: [{ en: 'Contract and statement of work', mn: 'Гэрээ, ажлын даалгавар' }, { en: 'GitHub source review (when available)', mn: 'GitHub кодын хяналт (бэлэн болсон үед)' }, { en: 'API checks: format and business values', mn: 'API шалгалт: формат ба бизнесийн утга' }, { en: 'Requirement traceability', mn: 'Шаардлага бүрийн нотолгоо' }],
    limits: L({ pagesPerInspection: 100, browserMinutes: 60, testRoles: 5, aiTokens: 1_500_000, contractDocuments: 3, contractPages: 80, apiChecks: 60, sourceFiles: 2_000, repositoryMb: 200, evidenceMb: 500, evidenceDays: 180, retests: 3, concurrentJobs: 2 }) },
  { id: 'monitoring', kind: 'subscription', priceUsd: 79, interval: 'month', status: 'proposed',
    name: { en: 'Business Monitoring', mn: 'Тогтмол хяналт' }, summary: { en: 'Re-run your approved checks on a schedule.', mn: 'Батлагдсан шалгалтуудаа тогтмол давтан ажиллуулах.' },
    features: { signedIn: true, documentsAi: true, api: true, source: false, scheduled: true },
    includes: [{ en: 'Scheduled inspections (weekly)', mn: 'Долоо хоног бүрийн шалгалт' }, { en: 'Regression alerts', mn: 'Буцаж эвдэрсэн зүйлийн мэдэгдэл' }, { en: 'Retest history', mn: 'Дахин шалгалтын түүх' }, { en: '4 scheduled inspections a month', mn: 'Сард 4 төлөвлөсөн шалгалт' }],
    limits: L({ pagesPerInspection: 50, browserMinutes: 120, testRoles: 3, aiTokens: 500_000, contractDocuments: 1, contractPages: 20, apiChecks: 30, evidenceMb: 1_000, evidenceDays: 90, retests: 8, concurrentJobs: 2, scheduledPerMonth: 4 }) },
];
export const product = (id: Product['id']) => CATALOG.find((p) => p.id === id)!;
/** Browser time of one inspection: the plan's figure for one-time inspections; a monthly plan's time is shared by its
 *  monthly runs. The one source for the grant, the worker deadline and the published limits (phase 1.6). */
export const minutesPerInspection = (p: Product) => Math.max(5, p.kind === 'subscription' && p.limits.scheduledPerMonth ? Math.floor(p.limits.browserMinutes / p.limits.scheduledPerMonth) : p.limits.browserMinutes);
/** What a workspace without a paid plan may upload to see its coverage before buying. */
export const PREVIEW_DOCUMENTS = { documents: 1, pages: 20 } as const;
/** The AI spending a paid product includes, in micro-dollars: its token allowance at a conservative blended rate of $4 per
 *  million tokens (Sonnet-class planning dominates). Per inspection for one-time products, per period for Monitoring.
 *  A proposal like the prices; it keeps a purchased inspection from being stopped by an internal budget meant for free use. */
export const AI_MICROS_PER_TOKEN = 4;
export const aiAllowanceMicros = (p: Product) => p.limits.aiTokens * AI_MICROS_PER_TOKEN;
