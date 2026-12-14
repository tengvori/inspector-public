// API inspection in the control plane: the developer's OpenAPI description (parsed in the no-network sandbox), the
// read-only checks generated from it for the buyer to approve, and the API credential (encrypted, 30 days, revocable,
// sent only to the job's worker and only for checks that need it, on eligible targets).
import { revoke } from './retention.js';
import { EXPECT_OPS, OP_TEXT, apiChecksFromSpec, oracleProblem, parsePath, type ApiCheck, type ApiExpectation, type ApiSpec, type Requirement, type ScopeGrant } from '@tengvori/core';
import { type Db, newId, now, targetApproval } from './db.js';
import { HttpError, all, first, html, redirect } from './web.js';
import { atLeast } from './auth.js';
import { button, field, h, page, post, when } from './views.js';
import { activeGrant, audit, projectOf, type Config, type Ctx, type Route } from './app.js';
import { projectRequirements, submitDocument } from './documents.js';
import { authEligible } from './handover.js';
import type { Vault } from './vault.js';

const CREDENTIAL_DAYS = 30;
interface Expectation extends ApiExpectation { approved: boolean; createdBy: string; createdAt: string }
interface ApprovedApi { documentId: string; base: string; origin?: string; checks: ApiCheck[]; requirements: Requirement[]; expectations?: Expectation[] }
/** Other origins the buyer confirmed permission for (a separate API host): the permission grant is the one record. */
const extraOrigins = (db: Db, p: { id: string; origin: string }) => (activeGrant(db, p.id)?.grant.origins ?? []).filter((o) => o !== p.origin);

export const activeApiCredential = (db: Db, projectId: string) => db.prepare('SELECT added_by_kind, added_at, expires_at FROM api_credentials WHERE project_id = ? AND revoked_at IS NULL AND secret_enc IS NOT NULL AND reconfirm_required_at IS NULL AND expires_at > ?').get(projectId, now()) as { added_by_kind: string; added_at: string; expires_at: string } | undefined;
export function saveApiCredential(db: Db, cfg: { vault?: Vault }, p: { id: string; org_id: string }, header: string, value: string, by: 'developer' | 'buyer') {
  if (!cfg.vault) throw new HttpError(503, 'Secure storage is not configured.');
  const hname = header.trim() || 'Authorization';
  if (!/^[A-Za-z0-9-]{1,60}$/.test(hname) || /^(cookie|host|content-length)$/i.test(hname)) throw new HttpError(400, 'Use a normal request header name such as Authorization or X-API-Key.');
  if (!value || value.length > 2000 || /[\r\n]/.test(value)) throw new HttpError(400, 'Enter the API key or token.');
  db.prepare(`INSERT INTO api_credentials (project_id, org_id, secret_enc, added_by_kind, added_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET secret_enc = excluded.secret_enc, added_by_kind = excluded.added_by_kind, added_at = excluded.added_at, expires_at = excluded.expires_at, revoked_at = NULL, reconfirm_required_at = NULL`)
    .run(p.id, p.org_id, cfg.vault.sealJson({ header: hname, value }), by, now(), new Date(Date.now() + CREDENTIAL_DAYS * 864e5).toISOString());
}
/** The credential for one job's worker (null when absent, expired or revoked). */
export function jobApiAuth(db: Db, cfg: { vault?: Vault }, projectId: string): { header: string; value: string } | null {
  if (!cfg.vault || !activeApiCredential(db, projectId)) return null;
  const r = db.prepare('SELECT secret_enc FROM api_credentials WHERE project_id = ?').get(projectId) as { secret_enc: Uint8Array };
  return cfg.vault.openJson<{ header: string; value: string }>(r.secret_enc);
}
function approved(db: Db, cfg: Config, projectId: string): ApprovedApi | null {
  const r = db.prepare('SELECT plan_enc FROM api_plans WHERE project_id = ?').get(projectId) as { plan_enc: Uint8Array } | undefined;
  return r && cfg.vault ? cfg.vault.openJson<ApprovedApi>(r.plan_enc) : null;
}
/** The API part of the next plan. Checks that need the credential are dropped unless one is active and the target
 *  is eligible; their requirements then read "no API access was provided" instead of failing for the wrong reason. */
export function apiPlanFor(db: Db, cfg: Config, p: { id: string; origin: string }): { api?: { base: string; origin?: string; checks: ApiCheck[]; expectations?: ApiExpectation[] }; requirements: Requirement[] } {
  const a = approved(db, cfg, p.id); if (!a) return { requirements: [] };
  const credOk = !!activeApiCredential(db, p.id) && authEligible(db, cfg, p.origin);
  const checks = a.checks.filter((c) => !c.needsCredential || credOk);
  // approved business expectations on the checks that run (phase 1.6)
  // every approved expectation is in the plan; one whose request cannot run (no key) is reported as missing access
  const expectations = (a.expectations ?? []).filter((e) => e.approved).map(({ approved: _a, createdBy: _b, createdAt: _c, ...e }) => e);
  return { ...(checks.length || expectations.length ? { api: { base: a.base, ...(a.origin ? { origin: a.origin } : {}), checks, ...(expectations.length ? { expectations } : {}) } } : {}), requirements: a.requirements.map((r) => (r.method === 'api' ? { ...r, apiChecks: (r.apiChecks ?? []).filter((id) => checks.some((c) => c.id === id)) } : r)) };
}
const latestSpec = (db: Db, projectId: string) => db.prepare(`SELECT id, filename, state, error, parsed_enc, created_at FROM documents WHERE project_id = ? AND purpose = 'api' AND state != 'deleted' ORDER BY created_at DESC LIMIT 1`).get(projectId) as { id: string; filename: string; state: string; error: string | null; parsed_enc: Uint8Array | null; created_at: string } | undefined;

const FORMAT: Record<NonNullable<ApiSpec['format']>, string> = { openapi3: 'OpenAPI 3', swagger2: 'Swagger 2.0', postman2: 'Postman collection v2' };
/** What was read and what the import left out on purpose (types and counts only, never values). */
function preview(c: Ctx, s: ApiSpec): string {
  const ig = s.ignored; const rows: string[] = [];
  if (s.format) rows.push(`<dt>${c.l('Format', 'Формат')}</dt><dd>${FORMAT[s.format]}</dd>`);
  rows.push(`<dt>${c.l('Servers', 'Серверүүд')}</dt><dd>${s.servers.length ? s.servers.map((x) => `<code>${h(x)}</code>`).join(' ') : c.l('none named', 'заагаагүй')}</dd>`);
  rows.push(`<dt>${c.l('Sign-in types', 'Нэвтрэх төрөл')}</dt><dd>${s.authTypes?.length ? s.authTypes.map(h).join(', ') : c.l('none described', 'тодорхойлоогүй')}</dd>`);
  const notes: string[] = [];
  if (ig?.credentials) notes.push(c.l(`${ig.credentials} key(s) or token(s) found in the file were not imported`, `Файлд байсан ${ig.credentials} түлхүүр, token-ыг импортлоогүй`));
  if (ig?.scripts) notes.push(c.l(`${ig.scripts} script(s) were ignored and will never run`, `${ig.scripts} script-ийг үл тоосон, хэзээ ч ажиллахгүй`));
  if (ig?.externalRefs) notes.push(c.l(`${ig.externalRefs} reference(s) to other files were not fetched; those parts are not checked`, `Бусад файл руу заасан ${ig.externalRefs} reference-ийг татаагүй; тэр хэсгийг шалгахгүй`));
  if (ig?.unresolvedRefs) notes.push(c.l(`${ig.unresolvedRefs} reference(s) inside the file could not be resolved`, `Файл доторх ${ig.unresolvedRefs} reference-ийг олж чадсангүй`));
  if (ig?.unresolvedVariables.length) notes.push(c.l(`Unknown variables: ${ig.unresolvedVariables.map(h).join(', ')}`, `Тодорхойгүй хувьсагч: ${ig.unresolvedVariables.map(h).join(', ')}`));
  if (s.truncated) notes.push(c.l('Only the first 300 operations were read', 'Зөвхөн эхний 300 үйлдлийг уншсан'));
  return `<dl class="facts">${rows.join('')}</dl>${notes.length ? `<ul class="muted small">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}`;
}

/** Business values the API must return (phase 1.6): proposed by a reviewer, approved by the buyer, each tied to one of the
 *  buyer's requirements and to an independent expected value. */
function expectSection(c: Ctx, p: { id: string; role: string }, appr: ApprovedApi | null, can: boolean): string {
  if (!appr) return '';
  const reqs = projectRequirements(c.db, c.cfg, p.id).filter((q) => q.source.kind !== 'developer_handover');
  const checks = appr.checks.filter((x) => x.auth === 'with');
  const buyer = atLeast(p.role as never, 'admin');
  const rows = (appr.expectations ?? []).map((e) => { const q = reqs.find((x) => x.id === e.requirementId); const ch = appr.checks.find((x) => x.id === e.checkId);
    return `<tr><td>${h(q?.statement.slice(0, 90) ?? e.requirementId)}</td><td><code>GET ${h(appr.base + (ch?.path ?? ''))}</code><div class="small"><code>${h(e.path)}</code> ${h(c.l(OP_TEXT[e.op].en, OP_TEXT[e.op].mn))} <strong>${h(e.op === 'between' ? `${e.min ?? ''}–${e.max ?? ''}` : e.expected ?? '')}</strong>${e.tz ? ` (${h(e.tz)})` : ''}</div><div class="muted small">${h(e.source === 'requirement' ? c.l('value from the requirement', 'шаардлагын утга') : c.l(`test fact: ${e.sourceText}`, `тест мэдээлэл: ${e.sourceText}`))}</div></td>
<td><span class="pill pill-${e.approved ? 'ok' : 'warn'}">${e.approved ? c.l('Approved', 'Батлагдсан') : c.l('Waiting for your approval', 'Таны батламж хүлээж байна')}</span></td>
<td>${buyer && !e.approved ? post(`/p/${p.id}/api/expect/${e.id}/approve`, c.token, button(c.l('Approve', 'Батлах'), 'btn small'), 'inline') : ''} ${can ? post(`/p/${p.id}/api/expect/${e.id}/delete`, c.token, button(c.l('Remove', 'Хасах'), 'btn small ghost'), 'inline') : ''}</td></tr>`; }).join('');
  const form = can && checks.length && reqs.length ? post(`/p/${p.id}/api/expect`, c.token, `<div class="grid2"><label class="field"><span>${c.l('Requirement it proves', 'Батлах шаардлага')}</span><select name="requirement">${reqs.map((q) => `<option value="${h(q.id)}">${h(q.statement.slice(0, 100))}</option>`).join('')}</select></label>
<label class="field"><span>${c.l('API request', 'API хүсэлт')}</span><select name="check">${checks.map((x) => `<option value="${h(x.id)}">GET ${h(appr.base + x.path)}</option>`).join('')}</select></label>
<label class="field"><span>${c.l('Value in the JSON answer', 'JSON хариуны утга')} <small class="muted">$.price · $[id=1].price · $.items[*].status</small></span><input name="path" maxlength="200" required placeholder="$[id=1].price"></label>
<label class="field"><span>${c.l('Comparison', 'Харьцуулалт')}</span><select name="op">${EXPECT_OPS.map((o) => `<option value="${o}">${h(c.l(OP_TEXT[o].en, OP_TEXT[o].mn))}</option>`).join('')}</select></label>
<label class="field"><span>${c.l('Expected value', 'Хүлээгдэх утга')}</span><input name="expected" maxlength="200"></label>
<label class="field"><span>${c.l('Range (from – to)', 'Хүрээ (доод – дээд)')}</span><span class="row"><input name="min" maxlength="40"><input name="max" maxlength="40"></span></label>
<label class="field"><span>${c.l('Time zone for dates (optional)', 'Огнооны цагийн бүс (заавал биш)')}</span><input name="tz" maxlength="60" placeholder="Asia/Ulaanbaatar"></label>
<label class="field"><span>${c.l('Where the expected value comes from', 'Хүлээгдэх утгын эх сурвалж')}</span><select name="source"><option value="requirement">${c.l('Written in the requirement', 'Шаардлагад бичигдсэн')}</option><option value="test_fact">${c.l('A test fact (seeded test data)', 'Тест мэдээлэл (тестийн өгөгдөл)')}</option></select></label>
<label class="field"><span>${c.l('Test fact source (for test facts)', 'Тест мэдээллийн эх сурвалж')}</span><input name="source_text" maxlength="200"></label></div>
<p class="muted small">${c.l('The expected value is never taken from what the API answers: it must be written in the requirement or be a test fact you can point to. A valid response format alone never passes a business requirement.', 'Хүлээгдэх утгыг API-ийн хариунаас хэзээ ч авахгүй: шаардлагад бичигдсэн эсвэл эх сурвалжтай тест мэдээлэл байх ёстой. Хариуны формат зөв байх нь дангаараа бизнесийн шаардлагыг батлахгүй.')}</p>${button(c.l('Add business check', 'Бизнесийн шалгалт нэмэх'), 'btn')}`) : '';
  return `<section class="card"><h2>${c.l('Business values the API must return', 'API-ийн буцаах ёстой бизнесийн утга')}</h2><p class="muted small">${c.l('Checks of the values themselves (prices, totals, dates, statuses), each tied to one of your requirements. Reported separately from the technical response-format checks.', 'Утгын өөрийнх нь шалгалт (үнэ, дүн, огноо, төлөв), тус бүр таны нэг шаардлагатай холбогдоно. Хариуны форматын техникийн шалгалтаас тусад нь тайлагнана.')}</p>
${rows ? `<div class="tbl-wrap"><table class="tbl"><tbody>${rows}</tbody></table></div>` : `<p class="muted">${c.l('None yet.', 'Хараахан алга.')}</p>`}${form}</section>`;
}
function saveApproved(c: Ctx, p: { id: string }, plan: ApprovedApi) { c.db.prepare('UPDATE api_plans SET plan_enc = ? WHERE project_id = ?').run(c.cfg.vault!.sealJson(plan), p.id); }

export const API_ROUTES: Route[] = [
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/expect$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const appr = approved(c.db, c.cfg, p.id); if (!appr) throw new HttpError(409, c.l('Approve the API checks first.', 'Эхлээд API шалгалтаа батална уу.'));
    const ch = appr.checks.find((x) => x.id === first(c.form, 'check') && x.auth === 'with'); if (!ch) throw new HttpError(400, c.l('Choose one of the approved API requests.', 'Батлагдсан API хүсэлтээс сонгоно уу.'));
    const q = projectRequirements(c.db, c.cfg, p.id).find((x) => x.id === first(c.form, 'requirement') && x.source.kind !== 'developer_handover'); if (!q) throw new HttpError(400, c.l('Choose one of your approved requirements.', 'Батлагдсан шаардлагаасаа сонгоно уу.'));
    const op = first(c.form, 'op') as ApiExpectation['op']; if (!(EXPECT_OPS as readonly string[]).includes(op)) throw new HttpError(400, 'Choose a comparison.');
    const path = first(c.form, 'path').trim(); if (!parsePath(path)) throw new HttpError(400, c.l('Write the value as a JSON path such as $.price, $[id=1].price or $.items[*].status.', 'Утгыг $.price, $[id=1].price эсвэл $.items[*].status гэх мэт JSON замаар бичнэ үү.'));
    const tz = first(c.form, 'tz').trim(); if (tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new HttpError(400, 'Unknown time zone.'); } }
    const opt = (k: string) => { const v = first(c.form, k).trim(); return v ? { [k]: v.slice(0, 200) } : {}; };
    const e: Expectation = { id: `E${newId().slice(0, 8)}`, checkId: ch.id, requirementId: q.id, path, op, ...opt('expected'), ...opt('min'), ...opt('max'), ...(tz ? { tz } : {}), source: first(c.form, 'source') === 'test_fact' ? 'test_fact' : 'requirement', sourceText: first(c.form, 'source_text').trim().slice(0, 200), approved: false, createdBy: c.user!.id, createdAt: now() };
    const bad = oracleProblem(e, q.statement); if (bad) throw new HttpError(400, c.l(`Not an independent expected value: ${bad}.`, `Хараат бус хүлээгдэх утга биш: ${bad}.`));
    saveApproved(c, p, { ...appr, expectations: [...(appr.expectations ?? []), e] });
    audit(c, p.org_id, 'api.expectation.proposed', `${e.id} ${q.id} ${e.path}`);
    return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/expect\/(E[\w-]{8})\/(approve|delete)$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const act = c.params[2];
    if (!atLeast(p.role, act === 'approve' ? 'admin' : 'reviewer')) throw new HttpError(403, act === 'approve' ? c.l('Only the buyer (workspace admin) approves checks.', 'Шалгалтыг зөвхөн худалдан авагч (workspace админ) батална.') : 'Not allowed.');
    const appr = approved(c.db, c.cfg, p.id); const e = appr?.expectations?.find((x) => x.id === c.params[1]); if (!appr || !e) throw new HttpError(404, 'There is no such check.');
    saveApproved(c, p, { ...appr, expectations: act === 'delete' ? appr.expectations!.filter((x) => x !== e) : appr.expectations!.map((x) => (x === e ? { ...x, approved: true } : x)) });
    audit(c, p.org_id, `api.expectation.${act}d`, e.id); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/origin$/, need: 'user', handler: (c) => {
    // a separate API host joins the permission only with the buyer's statement and an approved target, as a new grant version
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'admin')) throw new HttpError(403, c.l('Only the workspace admin confirms permission.', 'Зөвшөөрлийг зөвхөн workspace-ийн админ баталгаажуулна.'));
    let o: string; try { o = new URL(first(c.form, 'origin')).origin; } catch { throw new HttpError(400, 'Not a valid address.'); }
    if (first(c.form, 'owner') !== '1') throw new HttpError(400, c.l('Confirm that you may test this address.', 'Энэ хаягийг шалгах эрхтэйгээ баталгаажуулна уу.'));
    const loop = !!c.cfg.allowLoopbackTargets && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o);
    if (!loop && !/^https:\/\//.test(o)) throw new HttpError(400, 'The API address must use https.');
    if (!loop && !targetApproval(c.db, o)) throw new HttpError(409, c.l('During early access every address is approved by Tengvori before its first check.', 'Эрт хандалтын үед хаяг бүрийг эхний шалгалтаас өмнө Tengvori батална.'));
    const g = activeGrant(c.db, p.id); if (!g) throw new HttpError(400, 'Confirm permission first.');
    if (!g.grant.origins.includes(o)) { const ng: ScopeGrant = { ...g.grant, version: g.grant.version + 1, origins: [...g.grant.origins, o] };
      c.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(ng.id, ng.version, p.org_id, p.id, JSON.stringify(ng), `${g.attestation}; API origin ${o} confirmed by the buyer`, c.user!.id, now()); }
    audit(c, p.org_id, 'api.origin.added', o); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/api$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const can = atLeast(p.role, 'reviewer');
    const spec = latestSpec(c.db, p.id); const cred = activeApiCredential(c.db, p.id); const appr = approved(c.db, c.cfg, p.id);
    let body = '';
    if (spec?.state === 'parsing') body = `<p class="notice">${c.l('Reading the API description… This page refreshes by itself.', 'API тодорхойлолтыг уншиж байна… Энэ хуудас өөрөө шинэчлэгдэнэ.')}</p>`;
    else if (spec?.state === 'failed') body = `<p class="notice">${h(spec.error ?? c.l('The API description could not be read.', 'API тодорхойлолтыг уншиж чадсангүй.'))}</p>`;
    else if (spec?.state === 'ready' && spec.parsed_enc && c.cfg.vault) {
      const s = c.cfg.vault.openJson<ApiSpec>(spec.parsed_enc);
      // all checks are listed; the ones that need the key run only once a key is stored
      const g = apiChecksFromSpec(s, p.origin, true, extraOrigins(c.db, p));
      if ('error' in g) body = `<p class="notice">${h(g.error)}</p>${g.otherOrigin && can ? post(`/p/${p.id}/api/origin`, c.token, `<input type="hidden" name="origin" value="${h(g.otherOrigin)}"><label class="check"><input type="checkbox" name="owner" value="1" required> ${c.l(`I own ${h(g.otherOrigin)} or have the owner's permission to test it (read-only requests).`, `${h(g.otherOrigin)}-ийг эзэмшдэг эсвэл эзнээс нь туршилт хийх зөвшөөрөл авсан (зөвхөн унших хүсэлт).`)}</label>${button(c.l('Add this API address to the permission', 'Энэ API хаягийг зөвшөөрөлд нэмэх'), 'btn')}`) : ''}`;
      else {
        const sel = new Set(appr?.requirements.map((r) => r.id) ?? g.requirements.map((r) => r.id));
        const row = (r: Requirement) => `<label class="check"><input type="checkbox" name="inc" value="${h(r.id)}"${sel.has(r.id) ? ' checked' : ''}> <span>${h(c.lang === 'mn' && r.statementMn ? r.statementMn : r.statement)}${r.method === 'manual' ? ` <span class="muted small">· ${c.l('needs a person (changes data)', 'хүн шалгана (өгөгдөл өөрчилдөг)')}</span>` : r.importance === 'critical' ? ` <span class="muted small">· ${c.l('security', 'аюулгүй байдал')}</span>` : !cred && g.checks.some((ch) => ch.needsCredential && ch.requirementIds.includes(r.id)) ? ` <span class="muted small">· ${c.l('runs once an API key is added', 'API түлхүүр нэмсний дараа ажиллана')}</span>` : ''}</span></label>`;
        body = `<p class="lead">${h(s.title)}${s.version ? ` ${h(s.version)}` : ''}: ${c.l(`${s.operations.length} operation(s) described${g.base ? ` under ${h(g.base)}` : ''}.`, `${g.base ? `${h(g.base)} доор ` : ''}${s.operations.length} үйлдэл тодорхойлсон.`)}</p>
${preview(c, s)}
${can ? post(`/p/${p.id}/api/approve`, c.token, `<input type="hidden" name="doc" value="${h(spec.id)}">${g.requirements.map(row).join('')}${button(c.l('Approve these API checks', 'Эдгээр API шалгалтыг батлах'))}`) : ''}
${g.skipped.length ? `<p class="muted small">${c.l('Not checked automatically:', 'Автоматаар шалгахгүй:')} ${g.skipped.map((x) => `${h(x.op)} (${h(x.reason)})`).join(' · ')}</p>` : ''}`;
      }
    }
    return html(page('API', `<div class="pagehead"><div><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Check the API.', 'API-г шалгах.')}</h1><p class="lead">${c.l(`If your developer documented the API (OpenAPI / Swagger), Tengvori sends read-only requests to ${h(p.origin)} and compares the answers with the description, including whether protected data is refused without a key. It never sends requests that change data.`, `Хөгжүүлэгч тань API-г (OpenAPI / Swagger) баримтжуулсан бол Tengvori ${h(p.origin)} руу зөвхөн унших хүсэлт илгээж, хариуг тодорхойлолттой тулгана; хамгаалагдсан өгөгдөл түлхүүргүйгээр хаагдаж байгаа эсэхийг ч шалгана. Өгөгдөл өөрчлөх хүсэлт хэзээ ч илгээхгүй.`)}</p></div></div>
${appr ? `<p class="muted">${c.l(`${appr.requirements.length} API check(s) approved; they run with the next inspection.`, `${appr.requirements.length} API шалгалт батлагдсан; дараагийн шалгалтаар ажиллана.`)}</p>` : ''}
<section class="card"><h2>${c.l('API description', 'API тодорхойлолт')}</h2>${spec ? `<p class="muted small">${h(spec.filename)} · ${when(spec.created_at)}</p>` : ''}${body}
${can ? `<form method="post" action="/p/${p.id}/api/upload" enctype="multipart/form-data"><input type="hidden" name="_csrf" value="${h(c.token)}"><label class="field"><span>${c.l('OpenAPI / Swagger file (.json, .yaml) or Postman collection (.json), up to 2 MB', 'OpenAPI / Swagger файл (.json, .yaml) эсвэл Postman collection (.json), 2 MB хүртэл')}</span><input type="file" name="file" accept=".json,.yaml,.yml" required></label>${button(spec ? c.l('Upload a new version', 'Шинэ хувилбар оруулах') : c.l('Upload', 'Оруулах'), 'btn small ghost')}</form>
<details class="paste"><summary>${c.l('Or paste it as text', 'Эсвэл текстээр буулгах')}</summary>${post(`/p/${p.id}/api/paste`, c.token, `<label class="field"><span>${c.l('OpenAPI / Swagger (JSON or YAML) or a Postman collection (v2.0 / v2.1 JSON)', 'OpenAPI / Swagger (JSON эсвэл YAML) эсвэл Postman collection (v2.0 / v2.1 JSON)')}</span><textarea name="text" rows="8" spellcheck="false" required maxlength="2097152"></textarea></label><p class="muted small">${c.l('Scripts in a collection are never run. Keys and tokens in it are not imported; add a test key below instead.', 'Collection доторх script-ийг хэзээ ч ажиллуулахгүй. Доторх түлхүүр, token-ыг импортлохгүй; доор тест түлхүүр нэмнэ үү.')}</p>${button(c.l('Read the description', 'Тодорхойлолтыг унших'), 'btn small ghost')}`)}</details>` : ''}</section>
${expectSection(c, p, appr, can)}
<section class="card"><h2>${c.l('API key for protected endpoints', 'Хамгаалагдсан endpoint-ийн API түлхүүр')}</h2>${cred ? `<p>${c.l(`A key is stored (added by the ${h(cred.added_by_kind)} ${when(cred.added_at)}, expires ${when(cred.expires_at)}). It is never shown again.`, `Түлхүүр хадгалагдсан (${cred.added_by_kind === 'developer' ? 'хөгжүүлэгч' : 'худалдан авагч'} ${when(cred.added_at)}-нд нэмсэн, ${when(cred.expires_at)}-нд дуусна). Дахин хэзээ ч харагдахгүй.`)} ${can ? post(`/p/${p.id}/api/credential/revoke`, c.token, button(c.l('Remove key', 'Түлхүүр устгах'), 'btn small ghost'), 'inline') : ''}</p>` : `<p class="muted">${c.l('No key. Protected endpoints are only checked for refusing requests without a key.', 'Түлхүүр алга. Хамгаалагдсан endpoint-уудыг зөвхөн түлхүүргүй хүсэлтийг хаадаг эсэхээр шалгана.')}</p>`}
${authEligible(c.db, c.cfg, p.origin) ? '' : `<p class="notice">${c.l('During early access, keys are used only on test environments we host and on our own products.', 'Эрт хандалтын үед түлхүүрийг зөвхөн манай тест орчин болон өөрсдийн бүтээгдэхүүн дээр ашиглана.')}</p>`}
${can ? post(`/p/${p.id}/api/credential`, c.token, `${field(c.l('Header name', 'Header нэр'), 'header', { value: 'Authorization', max: 60 })}${field(c.l('Key or token (use a test or read-only key)', 'Түлхүүр эсвэл token (тест эсвэл зөвхөн унших түлхүүр)'), 'value', { type: 'password', auto: 'off', max: 2000, hint: c.l('For a bearer token write: Bearer <token>. Stored encrypted for 30 days.', 'Bearer token бол: Bearer <token> гэж бичнэ. 30 хоног шифрлэж хадгална.') })}${button(c.l('Save key', 'Түлхүүр хадгалах'), 'btn small')}`) : ''}</section>`, c.nav('home', spec?.state === 'parsing' ? 3 : undefined), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/upload$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const up = c.form.files.file; if (!up) throw new HttpError(400, 'Choose a file.');
    const id = await submitDocument(c.db, c.cfg, p, c.user!.id, up, false, 'api');
    audit(c, p.org_id, 'api.description.uploaded', id); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/paste$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const text = first(c.form, 'text').trim(); if (!text) throw new HttpError(400, 'Paste the API description.');
    // read in the isolated parser like an uploaded file; the name only tells it JSON from YAML
    const id = await submitDocument(c.db, c.cfg, p, c.user!.id, { filename: text.startsWith('{') ? 'pasted-api.json' : 'pasted-api.yaml', contentType: 'text/plain', data: Buffer.from(text, 'utf8') }, false, 'api');
    audit(c, p.org_id, 'api.description.pasted', id); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/approve$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const spec = latestSpec(c.db, p.id);
    if (!spec || spec.id !== first(c.form, 'doc') || spec.state !== 'ready' || !spec.parsed_enc || !c.cfg.vault) throw new HttpError(409, 'The API description changed. Reload the page.');
    // generated with credentials so the approved list keeps the protected checks; the plan drops them without a key
    const g = apiChecksFromSpec(c.cfg.vault.openJson<ApiSpec>(spec.parsed_enc), p.origin, true, extraOrigins(c.db, p));
    if ('error' in g) throw new HttpError(400, g.error);
    const inc = new Set(all(c.form, 'inc'));
    const requirements = g.requirements.filter((r) => inc.has(r.id));
    const checks = g.checks.filter((ch) => ch.requirementIds.some((r) => inc.has(r)));
    // business expectations survive a re-approval while their check still exists
    const keep = (approved(c.db, c.cfg, p.id)?.expectations ?? []).filter((e) => checks.some((x) => x.id === e.checkId));
    const plan: ApprovedApi = { documentId: spec.id, base: g.base, ...(g.origin ? { origin: g.origin } : {}), checks, requirements, ...(keep.length ? { expectations: keep } : {}) };
    c.db.prepare(`INSERT INTO api_plans (project_id, org_id, document_id, plan_enc, count, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET document_id = excluded.document_id, plan_enc = excluded.plan_enc, count = excluded.count, approved_by = excluded.approved_by, approved_at = excluded.approved_at`)
      .run(p.id, p.org_id, spec.id, c.cfg.vault.sealJson(plan), requirements.length, c.user!.id, now());
    audit(c, p.org_id, 'api.checks.approved', `${requirements.length}`); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/credential$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    saveApiCredential(c.db, c.cfg, p, first(c.form, 'header'), first(c.form, 'value'), 'buyer');
    audit(c, p.org_id, 'api.credential.saved', ''); return redirect(`/p/${p.id}/api`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/api\/credential\/revoke$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    revoke(c.db, c.cfg, 'api_key', p.id, c.user!.id);
    audit(c, p.org_id, 'api.credential.revoked', ''); return redirect(`/p/${p.id}/api`);
  } },
];
