// Test-environment control grants in the control plane (directive 2026-12-13 §3). The buyer names one exact operation
// of their test environment ("Place order (test mode)" on /checkout as the shopper, POST /api/orders, at most once,
// for 14 days) and approves it; the developer confirms through their handover link that this environment's
// integrations are sandboxed. Only then does the operation join a new version of the project's scope grant, which is
// what the policy and the executor enforce. Nothing here is reachable by a model, and only approved test
// environments of eligible targets can have controls (external execution stays restricted).
import { consentAside, withConsent } from './wizard.js';
import { revoke } from './retention.js';
import { createHash } from 'node:crypto';
import { CONTROL_KINDS, PROOF_PATH, WRITE_METHODS, controlProblem, writeProblem, type ControlGrant, type ScopeGrant, type WriteGrant } from '@tengvori/core';
import { type Db, newId, now } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { atLeast } from './auth.js';
import { button, field, h, page, post, when } from './views.js';
import { audit, projectOf, type Ctx, type Route } from './app.js';
import { activeIdentities, authEligible } from './handover.js';

type Base = Omit<ControlGrant, 'approvedBy' | 'approvedAt' | 'isolation'>;
interface Row { id: string; project_id: string; org_id: string; control_json: string; state: 'pending_developer' | 'confirmed' | 'revoked'; approved_by: string; approved_at: string; confirmed_at: string | null; statement: string | null; sandbox_payments: number; created_at: string }
const KIND_TEXT: Record<ControlGrant['kind'], [string, string]> = { order: ['Order', 'Захиалга'], payment: ['Payment (sandbox only)', 'Төлбөр (зөвхөн sandbox)'], cancel: ['Cancellation', 'Цуцлалт'], other: ['Other change', 'Бусад өөрчлөлт'] };
const MAX_DAYS = 30;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const rows = (db: Db, pid: string) => db.prepare('SELECT * FROM control_grants WHERE project_id = ? ORDER BY created_at').all(pid) as unknown as Row[];
/** Write grants (directive 2026-12-14 §3–4) share the table: their JSON carries type "write". */
type WriteBase = Omit<WriteGrant, 'approvedBy' | 'approvedAt' | 'isolation'> & { type: 'write' };
const isWrite = (r: Row) => (JSON.parse(r.control_json) as { type?: string }).type === 'write';
const fullWrite = (r: Row): WriteGrant => {
  const { type: _t, ...b } = JSON.parse(r.control_json) as WriteBase; void _t;
  return { ...b, approvedBy: r.approved_by, approvedAt: r.approved_at, isolation: { confirmedAt: r.confirmed_at, by: r.confirmed_at ? 'developer' : null, statement: r.statement ?? '' } };
};
/** The token an external test environment publishes at PROOF_PATH (bound to the project; checked on every run). */
export const proofToken = (projectId: string) => sha(`tengvori-test-environment:${projectId}`).slice(0, 32);
const withProof = (g: ScopeGrant, pid: string): ScopeGrant => (g.environment === 'staging' ? { ...g, environmentProof: { token: proofToken(pid) } } : g);
const full = (r: Row): ControlGrant => ({ ...(JSON.parse(r.control_json) as Base), approvedBy: r.approved_by, approvedAt: r.approved_at,
  isolation: { confirmedAt: r.confirmed_at, by: r.confirmed_at ? 'developer' : null, statement: r.statement ?? '', sandboxPayments: !!r.sandbox_payments } });
const latestGrant = (db: Db, pid: string) => db.prepare('SELECT id, version, grant_json FROM scope_grants WHERE project_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, version DESC LIMIT 1').get(pid) as { id: string; version: number; grant_json: string } | undefined;

/** A new scope-grant version carrying exactly the confirmed, unexpired controls of the project. */
export function regrant(db: Db, p: { id: string; org_id: string }, by: string | null, why: string): ScopeGrant | null {
  const cur = latestGrant(db, p.id); if (!cur) return null;
  const prev = JSON.parse(cur.grant_json) as ScopeGrant;
  const confirmed = rows(db, p.id).filter((r) => r.state === 'confirmed');
  const controls = confirmed.filter((r) => !isWrite(r)).map(full).filter((g) => !controlProblem(g, prev));
  // an external test environment proves itself on every run with this project's token (the developer's word is not proof)
  const base = withProof({ ...prev, version: cur.version + 1, controls }, p.id);
  const writes = confirmed.filter(isWrite).map(fullWrite).filter((w) => !writeProblem(w, base));
  const g: ScopeGrant = { ...base, writes };
  db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(g.id, g.version, p.org_id, p.id, JSON.stringify(g), `controls: ${why} (${controls.length} control(s), ${writes.length} data change(s) active)`, by, now());
  return g;
}
const testEnvironment = (db: Db, pid: string) => { const g = latestGrant(db, pid); const s = g ? JSON.parse(g.grant_json) as ScopeGrant : null; return s && s.actionClass === 'synthetic_staging' && (s.environment === 'staging' || s.environment === 'local_fixture') ? s : null; };

function form(c: Ctx, pid: string, roles: string[]): string {
  const opt = (v: string, t: string) => `<option value="${h(v)}">${h(t)}</option>`;
  return post(`/p/${pid}/controls`, c.token, `
<label class="field"><span>${c.l('Kind of operation', 'Үйлдлийн төрөл')}</span><select name="kind">${CONTROL_KINDS.map((k) => opt(k, c.l(KIND_TEXT[k][0], KIND_TEXT[k][1]))).join('')}</select></label>
${field(c.l('What pressing it does, in plain words', 'Дарахад юу болох, энгийн үгээр'), 'operation', { required: true, max: 120, placeholder: c.l('places a test-mode order', 'тест горимын захиалга өгнө') })}
<label class="field"><span>${c.l('As which test account', 'Аль тест бүртгэлээр')}</span><select name="role">${opt('', c.l('not signed in', 'нэвтрээгүй'))}${roles.map((r) => opt(r, r)).join('')}</select></label>
${field(c.l('Page where it is pressed (path)', 'Дарах хуудас (зам)'), 'route', { required: true, max: 200, placeholder: '/checkout' })}
<label class="field"><span>${c.l('Control', 'Элемент')}</span><select name="control_role">${opt('button', c.l('button', 'товч'))}${opt('link', c.l('link', 'холбоос'))}</select></label>
${field(c.l('Its exact text', 'Яг бичигдсэн текст'), 'control_name', { required: true, max: 120, placeholder: 'Place order (test mode)' })}
<label class="field"><span>${c.l('Request it sends', 'Илгээх хүсэлт')}</span><select name="method">${['POST', 'PUT', 'PATCH', 'DELETE'].map((m) => opt(m, m)).join('')}</select></label>
${field(c.l('Request path', 'Хүсэлтийн зам'), 'request_path', { required: true, max: 200, placeholder: '/api/orders' })}
${field(c.l('What it is expected to change', 'Юуг өөрчлөх ёстой'), 'side_effects', { required: true, max: 200, placeholder: c.l('one order in the test shop', 'тест дэлгүүрт нэг захиалга') })}
${field(c.l('Test data namespace', 'Тест өгөгдлийн хүрээ'), 'namespace', { required: true, max: 60, value: 'Tengvori Test' })}
${field(c.l('Presses per inspection (1-5)', 'Нэг шалгалтад дарах тоо (1-5)'), 'max_count', { required: true, max: 1, value: '1' })}
${field(c.l(`Valid for days (1-${MAX_DAYS})`, `Хүчинтэй хоног (1-${MAX_DAYS})`), 'days', { required: true, max: 2, value: '14' })}
<label class="check"><input type="checkbox" name="approve" value="1" required> <span>${c.l('I approve exactly this operation in this test environment. It must never reach real customers, real payments or real messages.', 'Энэ тест орчинд яг энэ үйлдлийг зөвшөөрч байна. Бодит хэрэглэгч, бодит төлбөр, бодит мессежид хэзээ ч хүрэх ёсгүй.')}</span></label>
${button(c.l('Approve and ask the developer to confirm', 'Батлаад хөгжүүлэгчээр баталгаажуулах'), 'btn btn-dark')}`);
}

/** Lines like "slot = 09:00, 10:00" → { slot: ["09:00", "10:00"] } (at most 10 fields, 50 values each); null when unreadable. */
function parseFields(raw: string): Record<string, string[]> | null {
  const out: Record<string, string[]> = {};
  for (const line of raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^([\w.-]{1,60})\s*=\s*(.+)$/.exec(line); if (!m) return null;
    out[m[1]!] = m[2]!.split(',').map((v) => v.trim()).filter(Boolean).slice(0, 50);
  }
  return Object.keys(out).length <= 10 ? out : null;
}
function writeForm(c: Ctx, pid: string, roles: string[]): string {
  const opt = (v: string, t: string) => `<option value="${h(v)}">${h(t)}</option>`;
  return post(`/p/${pid}/writes`, c.token, `
${field(c.l('What this change does, in plain words', 'Энэ өөрчлөлт юу хийх, энгийн үгээр'), 'operation', { required: true, max: 120, placeholder: c.l('books one test appointment', 'нэг тест цаг захиална') })}
<label class="field"><span>${c.l('As which test account', 'Аль тест бүртгэлээр')}</span><select name="role">${opt('', c.l('not signed in', 'нэвтрээгүй'))}${roles.map((r) => opt(r, r)).join('')}</select></label>
<label class="field"><span>${c.l('Request method', 'Хүсэлтийн арга')}</span><select name="method">${WRITE_METHODS.map((m) => opt(m, m)).join('')}</select></label>
${field(c.l('Request path ("*" = one record id)', 'Хүсэлтийн зам ("*" = нэг бичлэгийн дугаар)'), 'path', { required: true, max: 200, placeholder: '/api/bookings' })}
<p class="fine">${c.l('Name at least one limit on which records it may touch:', 'Аль бичлэгт хүрч болохыг дор хаяж нэгээр хязгаарлана уу:')}</p>
${field(c.l('Test-data namespace: text every created record carries', 'Тест өгөгдлийн хүрээ: үүсгэх бичлэг бүрт байх текст'), 'namespace', { max: 60, placeholder: 'Tengvori Test' })}
<label class="field"><span>${c.l('Allowed values per request field, one per line (field = value, value)', 'Хүсэлтийн талбар бүрийн зөвшөөрөгдсөн утга, мөр бүрт нэг (талбар = утга, утга)')}</span><textarea name="fields" rows="3" maxlength="2000" placeholder="slot = 09:00, 10:00"></textarea></label>
${field(c.l('Record ids allowed in the "*" part of the path (comma separated)', 'Замын "*" хэсэгт зөвшөөрөгдсөн дугаарууд (таслалаар)'), 'path_values', { max: 500, placeholder: '101, 102' })}
<label class="check"><input type="checkbox" name="own_account" value="1"> <span>${c.l('It changes only the signed-in test account\'s own data (needs a test account above)', 'Зөвхөн нэвтэрсэн тест бүртгэлийн өөрийн өгөгдлийг өөрчилнө (дээр тест бүртгэл сонгоно)')}</span></label>
${field(c.l('Times per inspection (1-50)', 'Нэг шалгалтад хэдэн удаа (1-50)'), 'max_count', { required: true, max: 2, value: '10' })}
${field(c.l(`Valid for days (1-${MAX_DAYS})`, `Хүчинтэй хоног (1-${MAX_DAYS})`), 'days', { required: true, max: 2, value: '14' })}
<label class="check"><input type="checkbox" name="approve" value="1" required> <span>${c.l('I approve exactly this data change in this test environment, only for the records named above.', 'Энэ тест орчинд яг энэ өөрчлөлтийг, зөвхөн дээр нэрлэсэн бичлэгт зөвшөөрч байна.')}</span></label>
${button(c.l('Approve and ask the developer to confirm', 'Батлаад хөгжүүлэгчээр баталгаажуулах'), 'btn btn-dark')}`);
}
const describeWrite = (c: Ctx, w: WriteGrant) => [`${w.method} ${w.path}`, w.role ?? c.l('not signed in', 'нэвтрээгүй'), w.namespace ? `"${w.namespace}"` : '',
  ...Object.entries(w.fields ?? {}).map(([k, v]) => `${k} ∈ {${v.join(', ')}}`), w.pathValues?.length ? `* ∈ {${w.pathValues.join(', ')}}` : '', w.ownAccount ? c.l('own account only', 'зөвхөн өөрийн бүртгэл') : '',
  `${c.l('max', 'дээд тал нь')} ${w.maxCount}`].filter(Boolean).join(' · ');

export const CONTROL_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/controls$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const env = testEnvironment(c.db, p.id), eligible = authEligible(c.db, c.cfg, p.origin);
    const all = rows(c.db, p.id), list = all.filter((r) => !isWrite(r)), wlist = all.filter(isWrite);
    const wstate = (r: Row) => { const w = fullWrite(r); const pr = env ? writeProblem(w, withProof(env, p.id)) : null;
      return r.state === 'revoked' ? c.l('revoked', 'цуцлагдсан') : r.state === 'pending_developer' ? c.l('waiting for the developer\'s confirmation', 'хөгжүүлэгчийн баталгаажуулалт хүлээж байна') : pr ? pr : c.l(`active until ${when(w.expiresAt)}`, `${when(w.expiresAt)} хүртэл идэвхтэй`); };
    const state = (r: Row) => { const g = full(r); const pr = env ? controlProblem(g, env) : null; return r.state === 'revoked' ? c.l('revoked', 'цуцлагдсан') : r.state === 'pending_developer' ? c.l('waiting for the developer\'s confirmation', 'хөгжүүлэгчийн баталгаажуулалт хүлээж байна') : pr ? pr : c.l(`active until ${when(g.expiresAt)}`, `${when(g.expiresAt)} хүртэл идэвхтэй`); };
    const body = `<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Test-environment controls.', 'Тест орчны үйлдлүүд.')}</h1>
<p class="lead">${c.l('Tengvori never presses buttons that pay, order, cancel or send unless you name that exact button here and your developer confirms the test environment is isolated. Only the one request you name goes through, at most as often as you allow.', 'Tengvori төлбөр, захиалга, цуцлалт, илгээлт хийдэг товчийг та энд яг нэрлэж, хөгжүүлэгч тань тест орчин тусгаарлагдсан гэдгийг баталгаажуулаагүй бол хэзээ ч дарахгүй. Зөвхөн таны нэрлэсэн нэг хүсэлт, зөвшөөрсөн тоогоор л явна.')}</p>
${list.length ? `<div class="rows">${list.map((r) => { const g = full(r); return `<div class="rowi"><div class="grow"><strong>${h(g.control && 'name' in g.control ? g.control.name : '')}</strong> · ${h(g.operation)}<small>${h(g.route)} · ${h(g.request.method)} ${h(g.request.path)} · ${g.role ? h(g.role) : c.l('not signed in', 'нэвтрээгүй')} · ${c.l('max', 'дээд тал нь')} ${g.maxCount} · ${h(state(r))}</small></div>${r.state !== 'revoked' && atLeast(p.role, 'reviewer') ? post(`/p/${p.id}/controls/${r.id}/revoke`, c.token, button(c.l('Revoke', 'Цуцлах'), 'btn small ghost')) : ''}</div>`; }).join('')}</div>` : ''}
${!eligible ? `<p class="notice">${c.l('Controls are available only for approved test environments during early access.', 'Эрт хандалтын үед зөвхөн батлагдсан тест орчинд боломжтой.')}</p>`
  : !env ? `<p class="notice">${c.l('First give permission for signed-in checks in a test environment.', 'Эхлээд тест орчинд нэвтэрсэн хэсгийн шалгалтын зөвшөөрөл өгнө үү.')}</p>`
  : atLeast(p.role, 'reviewer') ? form(c, p.id, activeIdentities(c.db, p.id).map((r) => r.role)) : ''}
<h2>${c.l('Approved data changes', 'Зөвшөөрөгдсөн өгөгдлийн өөрчлөлт')}</h2>
<p>${c.l('Without an approved data change, Tengvori sends no request that could change data — not even an ordinary form — and checks that need one stay not verified. Each approval names the request and the test records it may touch.', 'Зөвшөөрөгдсөн өөрчлөлтгүй бол Tengvori өгөгдөл өөрчилж болох ямар ч хүсэлт (энгийн форм ч) илгээхгүй бөгөөд үүнийг шаардсан шалгалт баталгаажаагүй хэвээр үлдэнэ. Зөвшөөрөл бүр хүсэлт болон хүрч болох тест бичлэгүүдийг нэрлэнэ.')}</p>
${wlist.length ? `<div class="rows">${wlist.map((r) => { const w = fullWrite(r); return `<div class="rowi"><div class="grow"><strong>${h(w.operation)}</strong><small>${h(describeWrite(c, w))} · ${h(wstate(r))}</small></div>${r.state !== 'revoked' && atLeast(p.role, 'reviewer') ? post(`/p/${p.id}/controls/${r.id}/revoke`, c.token, button(c.l('Revoke', 'Цуцлах'), 'btn small ghost')) : ''}</div>`; }).join('')}</div>` : ''}
${env?.environment === 'staging' ? `<div class="notice"><p>${c.l('Proof that this is your test environment: before any approved change or control is used, the environment must publish this line at the address below, on every inspection. A statement alone is not enough.', 'Энэ нь таны тест орчин гэдгийн нотолгоо: зөвшөөрөгдсөн өөрчлөлт, үйлдэл ашиглахаас өмнө орчин шалгалт бүрт доорх хаяг дээр энэ мөрийг нийтэлсэн байх ёстой. Зөвхөн мэдүүлэг хангалтгүй.')}</p><p class="fine">${h(p.origin)}${PROOF_PATH}</p><pre>tengvori-test-environment=${h(proofToken(p.id))}</pre></div>` : ''}
${eligible && env && atLeast(p.role, 'reviewer') ? writeForm(c, p.id, activeIdentities(c.db, p.id).map((r) => r.role)) : ''}</div>`;
    return html(page(c.l('Test-environment controls', 'Тест орчны үйлдлүүд'), withConsent(body, consentAside(c, { title: ['What an approved operation allows', 'Батлагдсан үйлдэл юуг зөвшөөрөх вэ'], allowed: [['Only the exact operation you name, at most as many times as you set', 'Зөвхөн таны нэрлэсэн үйлдэл, таны тогтоосон тооноос илүүгүй'], ['Only on a test environment your developer confirmed as isolated', 'Зөвхөн хөгжүүлэгчийн тусгаарлагдсан гэж баталсан тест орчинд']],
  never: [['Any other button that pays, orders, cancels or sends', 'Төлөх, захиалах, цуцлах, илгээх бусад ямар ч товч'], ['Anything on a live system', 'Ажиллаж буй систем дээр юу ч'], ['Real payment details or real customer data', 'Жинхэнэ төлбөрийн мэдээлэл, жинхэнэ үйлчлүүлэгчийн өгөгдөл']],
  until: ['Each approval has its own expiry date, shown in the list.', 'Батлагдсан үйлдэл бүр жагсаалтад харагдах өөрийн дуусах хугацаатай.'], revoke: ['Revoke an approval here at any time; checks that needed it stay not verified.', 'Батламжийг энд хүссэн үедээ цуцална; түүнд тулгуурласан шалгалт баталгаажаагүй үлдэнэ.'] })), c.nav(), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/controls$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    if (!authEligible(c.db, c.cfg, p.origin)) throw new HttpError(403, 'Controls are available only for approved test environments.');
    const env = testEnvironment(c.db, p.id); if (!env) throw new HttpError(409, 'Give permission for signed-in checks in a test environment first.');
    if (first(c.form, 'approve') !== '1') throw new HttpError(400, 'Approve the operation.');
    const kind = first(c.form, 'kind') as ControlGrant['kind'], role = first(c.form, 'role');
    const maxCount = Number(first(c.form, 'max_count')), days = Number(first(c.form, 'days'));
    const roles = activeIdentities(c.db, p.id).map((r) => r.role);
    const base: Base = { id: `CG${newId().slice(0, 6)}`, kind, operation: first(c.form, 'operation').trim().slice(0, 120), environment: env.environment, origin: p.origin, ...(role ? { role } : {}),
      route: first(c.form, 'route').trim(), control: { role: first(c.form, 'control_role') === 'link' ? 'link' : 'button', name: first(c.form, 'control_name').trim() },
      request: { method: first(c.form, 'method') as ControlGrant['request']['method'], path: first(c.form, 'request_path').trim() },
      sideEffects: first(c.form, 'side_effects').trim().slice(0, 200), namespace: first(c.form, 'namespace').trim().slice(0, 60), maxCount, expiresAt: new Date(Date.now() + days * 864e5).toISOString() };
    if (role && !roles.includes(role)) throw new HttpError(400, 'Choose one of the test accounts.');
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new HttpError(400, `Choose 1 to ${MAX_DAYS} days.`);
    if (!base.operation || !base.sideEffects || !base.namespace || !('name' in base.control) || !base.control.name) throw new HttpError(400, 'Fill in every field.');
    // everything but the developer's confirmation is checked now (method, paths, kind, count)
    const problem = controlProblem({ ...base, approvedBy: c.user!.id, approvedAt: now(), isolation: { confirmedAt: now(), by: 'developer', statement: 'x', sandboxPayments: true } }, env);
    if (problem) throw new HttpError(400, problem);
    c.db.prepare(`INSERT INTO control_grants (id, project_id, org_id, control_json, state, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'pending_developer', ?, ?, ?)`).run(newId(), p.id, p.org_id, JSON.stringify(base), c.user!.id, now(), now());
    audit(c, p.org_id, 'control.approved', `${base.id} ${base.request.method} ${base.request.path}`);
    return redirect(`/p/${p.id}/controls`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/writes$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    if (!authEligible(c.db, c.cfg, p.origin)) throw new HttpError(403, 'Data changes are available only for approved test environments.');
    const env = testEnvironment(c.db, p.id); if (!env) throw new HttpError(409, 'Give permission for signed-in checks in a test environment first.');
    if (first(c.form, 'approve') !== '1') throw new HttpError(400, 'Approve the data change.');
    const role = first(c.form, 'role'), roles = activeIdentities(c.db, p.id).map((r) => r.role);
    if (role && !roles.includes(role)) throw new HttpError(400, 'Choose one of the test accounts.');
    const days = Number(first(c.form, 'days')), maxCount = Number(first(c.form, 'max_count'));
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new HttpError(400, `Choose 1 to ${MAX_DAYS} days.`);
    const fields = parseFields(first(c.form, 'fields')); if (fields === null) throw new HttpError(400, 'Write allowed values as "field = value, value", one field per line.');
    const pathValues = first(c.form, 'path_values').split(',').map((v) => v.trim()).filter(Boolean).slice(0, 50);
    const namespace = first(c.form, 'namespace').trim().slice(0, 60);
    const base: WriteBase = { type: 'write', id: `WG${newId().slice(0, 6)}`, environment: env.environment, origin: p.origin, ...(role ? { role } : {}), method: first(c.form, 'method') as WriteGrant['method'],
      path: first(c.form, 'path').trim(), operation: first(c.form, 'operation').trim().slice(0, 120), ...(namespace ? { namespace } : {}), ...(Object.keys(fields).length ? { fields } : {}),
      ...(pathValues.length ? { pathValues } : {}), ...(first(c.form, 'own_account') === '1' ? { ownAccount: true } : {}), maxCount, expiresAt: new Date(Date.now() + days * 864e5).toISOString() };
    if (!base.operation) throw new HttpError(400, 'Say what the change does.');
    // everything but the developer's confirmation is checked now (method, path, constraints, count)
    const { type: _t, ...plain } = base; void _t;
    const problem = writeProblem({ ...plain, approvedBy: c.user!.id, approvedAt: now(), isolation: { confirmedAt: now(), by: 'developer', statement: 'x' } }, withProof(env, p.id));
    if (problem) throw new HttpError(400, problem);
    c.db.prepare(`INSERT INTO control_grants (id, project_id, org_id, control_json, state, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'pending_developer', ?, ?, ?)`).run(newId(), p.id, p.org_id, JSON.stringify(base), c.user!.id, now(), now());
    audit(c, p.org_id, 'write.approved', `${base.id} ${base.method} ${base.path}`);
    return redirect(`/p/${p.id}/controls`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/controls\/([\w-]{16})\/revoke$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    if (!c.db.prepare(`SELECT 1 FROM control_grants WHERE id = ? AND project_id = ? AND state != 'revoked'`).get(c.params[1]!, p.id)) throw new HttpError(404, 'No such control.');
    revoke(c.db, c.cfg, 'control_grant', c.params[1]!, c.user!.id);
    regrant(c.db, p, c.user!.id, 'revoked');
    audit(c, p.org_id, 'control.revoked', c.params[1]!);
    return redirect(`/p/${p.id}/controls`);
  } },
  // the developer's confirmation, through the handover link (no account needed; the link is the authorisation)
  { method: 'GET', path: /^\/h\/([\w-]{43})\/controls$/, need: 'public', handler: (c) => {
    const hv = handoverOf(c); const pending = rows(c.db, hv.project_id).filter((r) => r.state === 'pending_developer');
    return html(page(c.l('Confirm test-environment operations', 'Тест орчны үйлдлийг баталгаажуулах'), withConsent(`<div class="narrow"><p class="eyebrow">Tengvori Inspector · ${h(hv.origin)}</p><h1>${c.l('Confirm the operations the buyer approved.', 'Худалдан авагчийн зөвшөөрсөн үйлдлийг баталгаажуулна уу.')}</h1>
<p class="lead">${c.l('Confirm only if, in this test environment, the operation cannot reach real customers, real payment accounts, real messages (email, SMS, chat) or production data.', 'Энэ тест орчинд тухайн үйлдэл бодит хэрэглэгч, бодит төлбөрийн данс, бодит мессеж (имэйл, SMS, чат) эсвэл production өгөгдөлд хүрэхгүй гэдэгт итгэлтэй байвал л баталгаажуулна уу.')}</p>
${pending.length ? pending.map((r) => { if (isWrite(r)) { const w = fullWrite(r); return `<div class="card"><h3>${h(w.operation)}</h3><p>${h(describeWrite(c, w))}</p>
${post(`${c.url.pathname}/${r.id}`, c.token, `${field(c.l('How is it isolated? (e.g. "separate test database, Mailtrap")', 'Хэрхэн тусгаарласан бэ? (жишээ нь "тусдаа тест өгөгдлийн сан, Mailtrap")'), 'statement', { required: true, max: 300 })}
<label class="check"><input type="checkbox" name="isolated" value="1" required> <span>${c.l('I confirm this change in this environment touches only test data and sandboxed integrations.', 'Энэ орчинд энэ өөрчлөлт зөвхөн тест өгөгдөл, sandbox интеграцад хүрнэ гэдгийг баталж байна.')}</span></label>
${button(c.l('Confirm', 'Баталгаажуулах'), 'btn btn-dark')}`)}</div>`; } const g = full(r); return `<div class="card"><h3>${h('name' in g.control ? g.control.name : '')}</h3><p>${h(g.operation)} · ${h(g.route)} · ${h(g.request.method)} ${h(g.request.path)} · ${c.l('expected change', 'хүлээгдэж буй өөрчлөлт')}: ${h(g.sideEffects)} · ${c.l('max', 'дээд тал нь')} ${g.maxCount}</p>
${post(`${c.url.pathname}/${r.id}`, c.token, `${field(c.l('How is it isolated? (e.g. "Stripe test mode, Mailtrap, separate database")', 'Хэрхэн тусгаарласан бэ? (жишээ нь "Stripe test mode, Mailtrap, тусдаа өгөгдлийн сан")'), 'statement', { required: true, max: 300 })}
<label class="check"><input type="checkbox" name="isolated" value="1" required> <span>${c.l('I confirm this operation in this environment uses only sandboxed integrations and test data.', 'Энэ орчинд энэ үйлдэл зөвхөн sandbox интеграц, тест өгөгдөл ашигладгийг баталж байна.')}</span></label>
${g.kind === 'payment' ? `<label class="check"><input type="checkbox" name="sandbox_payments" value="1" required> <span>${c.l('Payments go to a payment provider\'s sandbox or test mode; no real card is charged.', 'Төлбөр төлбөрийн үйлчилгээний sandbox эсвэл test mode руу явна; бодит карт хасагдахгүй.')}</span></label>` : ''}
${button(c.l('Confirm', 'Баталгаажуулах'), 'btn btn-dark')}`)}</div>`; }).join('') : `<p class="muted">${c.l('Nothing is waiting for your confirmation.', 'Таны баталгаажуулалт хүлээж буй зүйл алга.')}</p>`}</div>`, consentAside(c, { title: ['What you confirm', 'Та юуг баталгаажуулах вэ'], allowed: [['That the named operation runs only on an isolated test environment', 'Нэрлэсэн үйлдэл зөвхөн тусгаарлагдсан тест орчинд ажиллана гэдгийг'], ['That it cannot reach real customers, payments or messages', 'Энэ нь жинхэнэ үйлчлүүлэгч, төлбөр, мессежид хүрэхгүй гэдгийг']],
  never: [['Operations you did not confirm', 'Таны баталгаажуулаагүй үйлдэл'], ['More runs than the buyer allowed', 'Худалдан авагчийн зөвшөөрснөөс олон удаа']],
  until: ['Until the approval expires or is revoked.', 'Батламжийн хугацаа дуусах эсвэл цуцлагдах хүртэл.'], revoke: ['Decline instead of confirming; the buyer can revoke it at any time.', 'Баталгаажуулахын оронд татгалзаж болно; худалдан авагч хүссэн үедээ цуцална.'] })), { lang: c.lang, path: c.url.pathname }, c.msg));
  } },
  { method: 'POST', path: /^\/h\/([\w-]{43})\/controls\/([\w-]{16})$/, need: 'public', handler: (c) => {
    const hv = handoverOf(c);
    const r = c.db.prepare(`SELECT * FROM control_grants WHERE id = ? AND project_id = ? AND state = 'pending_developer'`).get(c.params[1]!, hv.project_id) as unknown as Row | undefined;
    if (!r) throw new HttpError(404, 'Nothing to confirm.');
    const statement = first(c.form, 'statement').trim();
    if (first(c.form, 'isolated') !== '1' || statement.length < 10) throw new HttpError(400, 'Describe the isolation and confirm it.');
    const payment = !isWrite(r) && (JSON.parse(r.control_json) as Base).kind === 'payment';
    if (payment && first(c.form, 'sandbox_payments') !== '1') throw new HttpError(400, 'Confirm that payments use a sandbox.');
    c.db.prepare(`UPDATE control_grants SET state = 'confirmed', confirmed_at = ?, statement = ?, sandbox_payments = ? WHERE id = ?`).run(now(), statement.slice(0, 300), payment ? 1 : 0, r.id);
    regrant(c.db, { id: hv.project_id, org_id: hv.org_id }, null, 'developer confirmed isolation');
    c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, NULL, ?, ?, ?)').run(hv.org_id, 'control.confirmed', `${r.id} via handover ${hv.id}`, now());
    return redirect(c.url.pathname.replace(/\/[\w-]{16}$/, ''));
  } },
];

function handoverOf(c: Ctx) {
  const hv = c.db.prepare(`SELECT hv.id, hv.project_id, hv.org_id, p.origin FROM handovers hv JOIN projects p ON p.id = hv.project_id WHERE hv.token_hash = ? AND hv.revoked_at IS NULL AND hv.expires_at > ?`).get(sha(c.params[0]!), now()) as { id: string; project_id: string; org_id: string; origin: string } | undefined;
  if (!hv) throw new HttpError(404, 'This link is no longer valid. Ask the buyer for a new one.');
  return hv;
}
