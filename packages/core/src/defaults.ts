// The standard Level A website check (§4): a URL is enough. Passive only — no forms, no sign-in, no purchases.
import type { InspectionPlan, ScopeGrant } from './types.js';

export const WEBSITE_REQUIREMENTS: InspectionPlan['requirements'] = [
  { id: 'WC-AVAILABILITY', statement: 'Visited pages load without errors', statementMn: 'Нээсэн хуудсууд алдаагүй ачаалагдана', importance: 'important', source: { kind: 'default_check' }, method: 'website', check: 'availability' },
  { id: 'WC-ERRORS', statement: 'Pages load their files without browser errors', statementMn: 'Хуудсууд файлаа хөтчийн алдаагүй ачаална', importance: 'important', source: { kind: 'default_check' }, method: 'website', check: 'errors' },
  { id: 'WC-MOBILE', statement: 'Pages fit phone and tablet screens', statementMn: 'Хуудсууд гар утас, таблетын дэлгэцэнд багтана', importance: 'important', source: { kind: 'default_check' }, method: 'website', check: 'mobile' },
  { id: 'WC-A11Y', statement: 'Pages pass automated accessibility rules', statementMn: 'Хуудсууд хүртээмжийн автомат дүрмийг хангана', importance: 'nice', source: { kind: 'default_check' }, method: 'website', check: 'accessibility' },
];
export const VIEWPORTS = [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }];

export function websiteCheckPlan(projectId: string, revision: number): InspectionPlan {
  return { schema: 'tengvori.plan/1', projectId, revision, requirements: WEBSITE_REQUIREMENTS, cases: [], websiteCheck: { enabled: true, viewports: VIEWPORTS }, syntheticValues: {} };
}

/** A passive public-website grant for one exact origin. */
export function passiveGrant(id: string, origin: string, days = 30, o: Partial<ScopeGrant> = {}): ScopeGrant {
  return { id, version: 1, origins: [origin], environment: 'public', actionClass: 'passive', maxPages: 15, maxRequests: 800, maxSteps: 0, maxMinutes: 5, publicAssets: true, expiresAt: new Date(Date.now() + days * 864e5).toISOString(), revoked: false, ...o };
}
