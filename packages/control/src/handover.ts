// Level B access: the buyer asks the developer for test access through a time-limited link (no account needed), or
// adds a test account directly. Secrets are encrypted with the vault key, never shown again, never put in plans,
// prompts, logs or reports, handed only to the worker of a job, and deleted when they expire or are revoked.
// Signed-in checks need the buyer's separate permission and, until the isolation gate passes, a target that is a
// synthetic environment or founder-owned.
import { consentAside, withConsent } from './wizard.js';
import { revoke } from './retention.js';
import { createHash, randomBytes } from 'node:crypto';
import type { Requirement, RoleAccess, ScopeGrant } from '@tengvori/core';
import { type Db, newId, now, setting, targetApproval, tx } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { atLeast } from './auth.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { button, field, h, page, post, when } from './views.js';
import { audit, projectOf, type Config, type Ctx, type Route } from './app.js';
import type { Vault } from './vault.js';
import { clientIp } from './app.js';
import { noteFailure, recentFailures } from './auth.js';
import { submitDocument } from './documents.js';
import { saveApiCredential } from './apiaccess.js';



export const IDENTITY_DAYS = 30, HANDOVER_DAYS = 14, MAX_ROLES = 5;
interface IdentityRow { id: string; project_id: string; role: string; login_path: string; secret_enc: Uint8Array | null; allowed_json: string; denied_json: string; crawl: number; added_by_kind: string; added_at: string; expires_at: string }
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export const activeIdentities = (db: Db, projectId: string) => db.prepare(`SELECT * FROM test_identities WHERE project_id = ? AND revoked_at IS NULL AND secret_enc IS NOT NULL AND reconfirm_required_at IS NULL AND expires_at > ? ORDER BY added_at`).all(projectId, now()) as unknown as IdentityRow[];
export const testAccess = (db: Db, projectId: string) => db.prepare('SELECT env_kind, software_version, attested_by, attested_at FROM test_access WHERE project_id = ?').get(projectId) as { env_kind: 'staging' | 'production'; software_version: string | null; attested_by: string; attested_at: string } | undefined;

/** Until the isolation gate passes, signed-in checks run only on synthetic or founder-owned targets. */
export function authEligible(db: Db, cfg: { targetPolicy?: 'approved' | 'open' }, origin: string): boolean {
  if (cfg.targetPolicy === 'open' || setting(db, 'auth_external_enabled') === '1') return true;
  const k = targetApproval(db, origin)?.kind;
  return k === 'synthetic' || k === 'founder_owned';
}

/** Signed-in part of a plan: one access entry per active identity, and the buyer-readable requirements it decides. */
export function accessPlan(db: Db, projectId: string): { access: RoleAccess[]; requirements: Requirement[] } {
  const ids = activeIdentities(db, projectId);
  const access = ids.map((r) => ({ role: r.role, loginPath: r.login_path, allowed: JSON.parse(r.allowed_json) as string[], denied: JSON.parse(r.denied_json) as string[], crawl: !!r.crawl }));
  const rid = (role: string, k: string) => `RA-${createHash('sha256').update(role).digest('hex').slice(0, 6)}-${k}`;
  const requirements: Requirement[] = access.flatMap((a) => [
    { id: rid(a.role, 'signin'), statement: `${a.role}: the test account can sign in`, statementMn: `${a.role}: тест бүртгэлээр нэвтэрч чадна`, importance: 'important' as const, source: { kind: 'developer_handover' as const }, method: 'access' as const, accessCheck: { role: a.role, kind: 'signin' as const } },
    ...(a.allowed.length ? [{ id: rid(a.role, 'allowed'), statement: `${a.role} can open the pages meant for this role (${a.allowed.length})`, statementMn: `${a.role} өөрт зориулсан хуудсуудыг нээж чадна (${a.allowed.length})`, importance: 'important' as const, source: { kind: 'developer_handover' as const }, method: 'access' as const, accessCheck: { role: a.role, kind: 'allowed' as const } }] : []),
    ...(a.denied.length ? [{ id: rid(a.role, 'denied'), statement: `${a.role} cannot open pages meant for other roles (${a.denied.length})`, statementMn: `${a.role} бусад эрхийн хуудсыг нээж чадахгүй (${a.denied.length})`, importance: 'critical' as const, source: { kind: 'developer_handover' as const }, method: 'access' as const, accessCheck: { role: a.role, kind: 'denied' as const } }] : []),
  ]);
  return { access, requirements };
}

/** Secrets for the roles of a plan, decrypted for one job's worker only. */
export function jobCredentials(db: Db, cfg: { vault?: Vault }, projectId: string, roles: string[]): { role: string; username: string; password: string }[] {
  if (!cfg.vault || !roles.length) return [];
  return activeIdentities(db, projectId).filter((r) => roles.includes(r.role)).map((r) => ({ role: r.role, ...cfg.vault!.openJson<{ username: string; password: string }>(r.secret_enc!) }));
}

/** Grant for a signed-in inspection: read-only on a live system, synthetic records allowed in a test environment. */
export function signedInGrant(prev: ScopeGrant, env: 'staging' | 'production', days = IDENTITY_DAYS): ScopeGrant {
  return { ...prev, version: prev.version + 1, environment: prev.environment === 'local_fixture' ? 'local_fixture' : env, actionClass: env === 'production' ? 'read_only_authenticated' : 'synthetic_staging',
    maxPages: 20, maxRequests: 2000, maxSteps: 120, maxMinutes: 10, expiresAt: new Date(Date.now() + days * 864e5).toISOString(), revoked: false };
}

/** Delete secrets of expired identities and close expired handover links. */
export function purgeExpired(db: Db) {
  db.prepare(`UPDATE test_identities SET secret_enc = NULL, revoked_at = COALESCE(revoked_at, ?) WHERE secret_enc IS NOT NULL AND (expires_at <= ? OR revoked_at IS NOT NULL)`).run(now(), now());
  db.prepare(`UPDATE api_credentials SET secret_enc = NULL, revoked_at = COALESCE(revoked_at, ?) WHERE secret_enc IS NOT NULL AND (expires_at <= ? OR revoked_at IS NOT NULL)`).run(now(), now());
}

// ── form handling shared by the developer page and the buyer's "add a test account" ──
function toPath(raw: string, origin: string): string | null {
  const s = raw.trim(); if (!s) return null;
  if (s.startsWith('/')) return /^\/[^\s]{0,300}$/.test(s) ? s : null;
  try { const u = new URL(s); return u.origin === origin && (u.pathname + u.search).length <= 300 ? u.pathname + u.search : null; } catch { return null; }
}
function readRoles(c: Ctx, origin: string, optional = false): { role: string; loginPath: string; username: string; password: string; allowed: string[]; denied: string[] }[] {
  const out = [];
  for (let i = 1; i <= MAX_ROLES; i++) {
    const role = first(c.form, `role_${i}`).trim(), username = first(c.form, `user_${i}`).trim(), password = first(c.form, `pass_${i}`);
    if (!role && !username && !password) continue;
    if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(role)) throw new HttpError(400, `Account ${i}: give the role a short name, such as "Patient" or "Clinic staff".`);
    if (!username || username.length > 200 || !password || password.length > 200) throw new HttpError(400, `Account ${i}: enter the user name and password of the test account.`);
    const loginPath = toPath(first(c.form, `login_${i}`), origin);
    if (!loginPath) throw new HttpError(400, `Account ${i}: the sign-in page must be on ${origin}.`);
    const list = (name: string) => first(c.form, name).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => { const p = toPath(l, origin); if (!p) throw new HttpError(400, `Account ${i}: "${l.slice(0, 60)}" is not a page on ${origin}.`); return p; });
    out.push({ role, loginPath, username, password, allowed: list(`allow_${i}`), denied: list(`deny_${i}`) });
  }
  if (!out.length && !optional) throw new HttpError(400, 'Add at least one test account.');
  if (new Set(out.map((r) => r.role)).size !== out.length) throw new HttpError(400, 'Each test account needs a different role name.');
  return out;
}
function saveRoles(db: Db, cfg: Config, p: { id: string; org_id: string }, roles: ReturnType<typeof readRoles>, by: 'developer' | 'buyer') {
  if (!cfg.vault) throw new HttpError(503, 'Secure storage is not configured.');
  tx(db, () => {
    for (const r of roles) {
      // a new secret for a role replaces the old one (old secret deleted)
      for (const x of db.prepare('SELECT id FROM test_identities WHERE project_id = ? AND role = ? AND revoked_at IS NULL').all(p.id, r.role) as { id: string }[]) revoke(db, cfg, 'credential', x.id, null);
      db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, crawl, added_by_kind, added_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
        .run(newId(), p.org_id, p.id, r.role, r.loginPath, cfg.vault!.sealJson({ username: r.username, password: r.password }), JSON.stringify(r.allowed), JSON.stringify(r.denied), by, now(), new Date(Date.now() + IDENTITY_DAYS * 864e5).toISOString());
    }
    if (activeIdentities(db, p.id).length > MAX_ROLES) throw new HttpError(400, `At most ${MAX_ROLES} test accounts per project. Revoke one first.`);
  });
}
function saveEnv(db: Db, p: { id: string; org_id: string }, c: Ctx, by: 'developer' | 'buyer') {
  const env = first(c.form, 'env');
  if (env !== 'staging' && env !== 'production') throw new HttpError(400, 'Tell us whether this is a test environment or the live system.');
  for (const k of ['att_dedicated', 'att_allowed', 'att_data']) if (first(c.form, k) !== '1') throw new HttpError(400, 'Confirm all three statements.');
  db.prepare(`INSERT INTO test_access (project_id, org_id, env_kind, software_version, notes, attested_by, attested_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET env_kind = excluded.env_kind, software_version = excluded.software_version, notes = excluded.notes, attested_by = excluded.attested_by, attested_at = excluded.attested_at`)
    .run(p.id, p.org_id, env, first(c.form, 'version').trim().slice(0, 80) || null, first(c.form, 'notes').trim().slice(0, 500) || null, by, now());
}

const roleBlock = (c: Ctx, i: number, origin: string) => `<fieldset class="role"><legend>${c.l(`Test account ${i}${i > 1 ? ' (optional)' : ''}`, `Тест бүртгэл ${i}${i > 1 ? ' (заавал биш)' : ''}`)}</legend>
${field(c.l('Role name', 'Эрхийн нэр'), `role_${i}`, { placeholder: i === 1 ? c.l('e.g. Patient', 'ж.нь: Өвчтөн') : c.l('e.g. Clinic staff', 'ж.нь: Эмнэлгийн ажилтан'), max: 40 })}
${field(c.l('Sign-in page', 'Нэвтрэх хуудас'), `login_${i}`, { placeholder: `${origin}/login`, max: 300 })}
${field(c.l('User name or email of the test account', 'Тест бүртгэлийн нэр эсвэл имэйл'), `user_${i}`, { auto: 'off', max: 200 })}
${field(c.l('Password of the test account', 'Тест бүртгэлийн нууц үг'), `pass_${i}`, { type: 'password', auto: 'new-password', max: 200, hint: c.l('Stored encrypted. Nobody at Tengvori or the buyer can see it again.', 'Шифрлэж хадгална. Tengvori ч, худалдан авагч ч дахин харах боломжгүй.') })}
<label class="field"><span>${c.l('Pages this role should be able to open (one per line)', 'Энэ эрх нээж чадах ёстой хуудсууд (мөр бүрт нэг)')}</span><textarea name="allow_${i}" rows="3" placeholder="/account&#10;/bookings"></textarea></label>
<label class="field"><span>${c.l('Pages this role must NOT be able to open (one per line)', 'Энэ эрх нээж ЧАДАХГҮЙ байх ёстой хуудсууд (мөр бүрт нэг)')}</span><textarea name="deny_${i}" rows="3" placeholder="/admin"></textarea></label></fieldset>`;
const envBlock = (c: Ctx, origin: string) => `<fieldset class="choices"><legend>${c.l(`Where do these accounts work on ${h(origin)}?`, `Эдгээр бүртгэл ${h(origin)}-ийн аль орчинд ажилладаг вэ?`)}</legend>
<label class="choice"><input type="radio" name="env" value="staging" required> <span>${c.l('<strong>A test environment with test data only.</strong> Tengvori may fill in forms with made-up data; it never pays, deletes, sends messages or changes permissions.', '<strong>Зөвхөн тест өгөгдөлтэй тест орчин.</strong> Tengvori форм зохиомол өгөгдлөөр бөглөж болно; хэзээ ч төлөхгүй, устгахгүй, мессеж илгээхгүй, эрх өөрчлөхгүй.')}</span></label>
<label class="choice"><input type="radio" name="env" value="production"> <span>${c.l('<strong>The live system.</strong> Tengvori only opens pages and looks. Anything that would change data is blocked.', '<strong>Ажиллаж буй систем.</strong> Tengvori зөвхөн хуудас нээж харна. Өгөгдөл өөрчлөх бүх зүйлийг хаана.')}</span></label></fieldset>
${field(c.l('Software version or release name (optional)', 'Програмын хувилбар (заавал биш)'), 'version', { max: 80, placeholder: c.l('e.g. 1.4.2', 'ж.нь: 1.4.2') })}
<label class="check"><input type="checkbox" name="att_dedicated" value="1" required> <span>${c.l("These are dedicated test accounts, not anyone's personal or administrator account.", 'Эдгээр нь хэн нэгний хувийн эсвэл админы бүртгэл биш, тусгай тест бүртгэл.')}</span></label>
<label class="check"><input type="checkbox" name="att_data" value="1" required> <span>${c.l('The accounts do not give access to real patients\', customers\' or payment data, or I chose "live system" above.', 'Бүртгэлүүд бодит өвчтөн, үйлчлүүлэгч, төлбөрийн өгөгдөлд хандах эрхгүй, эсвэл би дээр “ажиллаж буй систем”-ийг сонгосон.')}</span></label>
<label class="check"><input type="checkbox" name="att_allowed" value="1" required> <span>${c.l(`I am allowed to share this access for an inspection of ${h(origin)}.`, `${h(origin)}-ийн шалгалтад энэ хандалтыг хуваалцах эрхтэй.`)}</span></label>`;
const apiBlock = (c: Ctx) => `<fieldset class="role"><legend>${c.l('API (optional)', 'API (заавал биш)')}</legend><p class="muted small">${c.l('If the software has a documented API, Tengvori compares read-only answers with the description and checks that protected data is refused without a key.', 'Програм баримтжуулсан API-тай бол Tengvori зөвхөн унших хариуг тодорхойлолттой тулгаж, хамгаалагдсан өгөгдөл түлхүүргүйгээр хаагдаж байгааг шалгана.')}</p>
<label class="field"><span>${c.l('OpenAPI / Swagger description (paste JSON or YAML)', 'OpenAPI / Swagger тодорхойлолт (JSON эсвэл YAML буулгана уу)')}</span><textarea name="openapi" rows="6" spellcheck="false"></textarea></label>
${field(c.l('Header name for the API key', 'API түлхүүрийн header нэр'), 'api_header', { value: 'Authorization', max: 60 })}${field(c.l('Test or read-only API key (optional)', 'Тест эсвэл зөвхөн унших API түлхүүр (заавал биш)'), 'api_value', { type: 'password', auto: 'off', max: 2000, hint: c.l('For a bearer token write: Bearer <token>. Stored encrypted for 30 days.', 'Bearer token бол: Bearer <token> гэж бичнэ. 30 хоног шифрлэж хадгална.') })}</fieldset>`;

export const HANDOVER_ROUTES: Route[] = [
  { method: 'POST', path: /^\/p\/([\w-]{16})\/access\/reconfirm$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'admin')) throw new HttpError(403, 'Not allowed.');
    c.db.prepare('UPDATE test_identities SET reconfirm_required_at = NULL WHERE project_id = ?').run(p.id);
    c.db.prepare('UPDATE api_credentials SET reconfirm_required_at = NULL WHERE project_id = ?').run(p.id);
    audit(c, p.org_id, 'access.reconfirmed', ''); return redirect(`/p/${p.id}/access`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/access$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const ids = activeIdentities(c.db, p.id); const env = testAccess(c.db, p.id);
    const links = c.db.prepare('SELECT id, developer_email, created_at, expires_at, last_submitted_at FROM handovers WHERE project_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC').all(p.id, now()) as { id: string; developer_email: string | null; created_at: string; expires_at: string; last_submitted_at: string | null }[];
    const eligible = authEligible(c.db, c.cfg, p.origin); const can = atLeast(p.role, 'reviewer');
    const grant = c.db.prepare('SELECT grant_json FROM scope_grants WHERE project_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get(p.id) as { grant_json: string } | undefined;
    const signedInAllowed = !!grant && (JSON.parse(grant.grant_json) as ScopeGrant).actionClass !== 'passive';
    const held = (c.db.prepare('SELECT COUNT(*) n FROM test_identities WHERE project_id = ? AND reconfirm_required_at IS NOT NULL AND revoked_at IS NULL AND secret_enc IS NOT NULL').get(p.id) as { n: number }).n
      + (c.db.prepare('SELECT COUNT(*) n FROM api_credentials WHERE project_id = ? AND reconfirm_required_at IS NOT NULL AND revoked_at IS NULL AND secret_enc IS NOT NULL').get(p.id) as { n: number }).n;
    const heldNote = held ? `<section class="panel notice"><h2>${c.l('Confirm the stored access again', 'Хадгалсан хандалтаа дахин баталгаажуулна уу')}</h2><p>${c.l(`After a recovery of our systems, ${held} stored test account(s) or API key(s) of this project are held: we cannot prove they were not withdrawn before the recovery. Nothing uses them until a workspace admin confirms them, or replaces them.`, `Манай системийг сэргээсний дараа энэ төслийн ${held} тест бүртгэл эсвэл API түлхүүрийг түр хориглосон: сэргээлтээс өмнө цуцлагдаагүй гэдгийг бид нотлох боломжгүй. Workspace-ийн админ баталгаажуулах эсвэл солих хүртэл ашиглахгүй.`)}</p>${atLeast(p.role, 'admin') ? post(`/p/${p.id}/access/reconfirm`, c.token, button(c.l('They are still valid: use them again', 'Хүчинтэй хэвээр: дахин ашиглах'), 'btn small')) : ''}</section>` : '';
    const by = (k: string) => (k === 'developer' ? c.l('the developer', 'хөгжүүлэгч') : k === 'demo' ? c.l('the demo', 'демо') : c.l('the buyer', 'худалдан авагч'));
    return html(page(c.l('Test access', 'Тест хандалт'), withConsent(`<div class="pagehead"><div><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Check the signed-in part.', 'Нэвтэрсэн хэсгийг шалгах.')}</h1><p class="lead">${c.l('Many promised features are behind a sign-in: bookings, dashboards, staff pages. To check them, Tengvori needs test accounts — never your personal password.', 'Амласан олон боломж нэвтрэлтийн цаана байдаг: захиалга, самбар, ажилтны хуудас. Тэдгээрийг шалгахын тулд Tengvori-д тест бүртгэл хэрэгтэй — хэзээ ч таны хувийн нууц үг биш.')}</p></div></div>
${heldNote}${eligible ? '' : `<p class="notice">${c.l(`During early access, signed-in checks run only on test environments we host and on our own products. You can already collect test access; checks on ${h(p.origin)} open after our security review.`, `Эрт хандалтын үед нэвтэрсэн хэсгийн шалгалт зөвхөн манай тест орчин болон өөрсдийн бүтээгдэхүүн дээр ажиллана. Тест хандалтыг одоо цуглуулж болно; ${h(p.origin)} дээрх шалгалт манай аюулгүй байдлын хяналтын дараа нээгдэнэ.`)}</p>`}
<section class="card"><h2>${c.l('Choose how to give access', 'Хандалт өгөх аргаа сонгоно уу')}</h2>
<div class="opt"><h3>${c.l('1. Ask your developer', '1. Хөгжүүлэгчээсээ хүсэх')} <span class="b b-ok">${c.l('recommended', 'зөвлөж байна')}</span></h3><p>${c.l('We create a private link. Your developer opens it, adds test accounts and lists which pages each role may and may not open. You never handle passwords.', 'Бид нууц холбоос үүсгэнэ. Хөгжүүлэгч тань түүнийг нээж, тест бүртгэл нэмээд эрх бүрийн нээх ба нээх ёсгүй хуудсыг жагсаана. Та нууц үгтэй харьцахгүй.')}</p>
${can ? post(`/p/${p.id}/access/handover`, c.token, `${field(c.l("Developer's email (optional, we send the link)", 'Хөгжүүлэгчийн имэйл (заавал биш, бид холбоосыг илгээнэ)'), 'dev_email', { type: 'email', max: 254 })}${button(c.l('Create a link for my developer', 'Хөгжүүлэгчдээ холбоос үүсгэх'), 'btn small')}`) : ''}
${links.map((l) => `<p class="muted small">${c.l(`Link created ${when(l.created_at)}${l.developer_email ? ` for ${h(l.developer_email)}` : ''} · valid until ${when(l.expires_at)}${l.last_submitted_at ? ` · used ${when(l.last_submitted_at)}` : ' · not used yet'}`, `Холбоос ${when(l.created_at)}-нд үүссэн${l.developer_email ? ` (${h(l.developer_email)})` : ''} · ${when(l.expires_at)} хүртэл хүчинтэй${l.last_submitted_at ? ` · ${when(l.last_submitted_at)}-нд ашигласан` : ' · хараахан ашиглаагүй'}`)} ${can ? post(`/p/${p.id}/access/handover/${l.id}/revoke`, c.token, button(c.l('Cancel link', 'Холбоосыг цуцлах'), 'linklike'), 'inline') : ''}</p>`).join('')}</div>
<div class="opt"><h3>${c.l('2. Add a test account yourself', '2. Тест бүртгэлээ өөрөө нэмэх')}</h3><p>${c.l('If you already have a test account for each role.', 'Хэрэв эрх бүрийн тест бүртгэл танд байгаа бол.')}</p>${can ? `<a class="btn small ghost" href="/p/${p.id}/access/add">${c.l('Add test accounts', 'Тест бүртгэл нэмэх')}</a>` : ''}</div>
<div class="opt"><h3>${c.l('3. Sign in yourself in a secure session', '3. Хамгаалагдсан session-д өөрөө нэвтрэх')} <span class="b b-warn">${c.l('coming soon', 'удахгүй')}</span></h3><p>${c.l('For sign-ins with a code or CAPTCHA: you sign in once in an isolated browser and the inspection continues. Not available yet.', 'Код эсвэл CAPTCHA шаарддаг нэвтрэлтэд: та тусгаарлагдсан хөтөчид нэг удаа нэвтэрч, шалгалт үргэлжилнэ. Одоогоор боломжгүй.')}</p></div>
<div class="opt"><h3>${c.l('4. Let Tengvori create test accounts', '4. Тест бүртгэлийг Tengvori-оор үүсгүүлэх')} <span class="b b-warn">${c.l('coming soon', 'удахгүй')}</span></h3><p>${c.l('For test environments with open sign-up. Not available yet.', 'Нээлттэй бүртгэлтэй тест орчинд. Одоогоор боломжгүй.')}</p></div>
<div class="opt"><h3>${c.l('5. Public pages only', '5. Зөвхөн нийтийн хуудас')}</h3><p>${c.l('The website check without signing in. This is what runs when no test account is given.', 'Нэвтрэлтгүй вэбсайтын шалгалт. Тест бүртгэл өгөөгүй үед ийм шалгалт ажиллана.')}</p></div></section>
<section class="card"><h2>${c.l(`Test accounts (${ids.length})`, `Тест бүртгэл (${ids.length})`)}</h2>${ids.length ? `${env ? `<p class="muted">${env.env_kind === 'production' ? c.l('Live system: read-only checks.', 'Ажиллаж буй систем: зөвхөн уншиж шалгана.') : c.l('Test environment: made-up data may be entered.', 'Тест орчин: зохиомол өгөгдөл оруулж болно.')}${env.software_version ? c.l(` Version ${h(env.software_version)}.`, ` Хувилбар ${h(env.software_version)}.`) : ''} ${c.l(`Confirmed by ${by(env.attested_by)} ${when(env.attested_at)}.`, `${by(env.attested_by)} ${when(env.attested_at)}-нд баталгаажуулсан.`)}</p>` : ''}
<div class="list">${ids.map((r) => `<div class="item"><div><strong>${h(r.role)}</strong><small>${c.l(`sign-in ${h(r.login_path)} · ${(JSON.parse(r.allowed_json) as string[]).length} page(s) to open · ${(JSON.parse(r.denied_json) as string[]).length} page(s) not allowed · added by ${by(r.added_by_kind)} ${when(r.added_at)} · expires ${when(r.expires_at)}`, `нэвтрэх ${h(r.login_path)} · нээх ${(JSON.parse(r.allowed_json) as string[]).length} хуудас · хориотой ${(JSON.parse(r.denied_json) as string[]).length} хуудас · ${by(r.added_by_kind)} ${when(r.added_at)}-нд нэмсэн · ${when(r.expires_at)}-нд дуусна`)}</small></div><div>${can ? post(`/p/${p.id}/access/i/${r.id}/revoke`, c.token, button(c.l('Revoke', 'Цуцлах'), 'btn small ghost'), 'inline') : ''}</div></div>`).join('')}</div>
${signedInAllowed ? `<p class="muted small">${c.l('Signed-in checks are confirmed and run with the next inspection.', 'Нэвтэрсэн хэсгийн шалгалт баталгаажсан, дараагийн шалгалтаар ажиллана.')}</p>` : can ? `<p><a class="btn" href="/p/${p.id}/permission/signed-in">${c.l('Confirm permission for signed-in checks', 'Нэвтэрсэн хэсгийн шалгалтын зөвшөөрөл өгөх')}</a></p>` : ''}` : `<p class="muted">${c.l('None yet. Passwords are never shown after they are saved.', 'Хараахан алга. Хадгалсны дараа нууц үг хэзээ ч харагдахгүй.')}</p>`}</section>
<section class="card"><h2>${c.l('Test-environment controls', 'Тест орчны үйлдлүүд')}</h2><p class="muted">${c.l('Buttons that order, pay or cancel are never pressed unless you approve that exact operation and your developer confirms the test environment is isolated.', 'Захиалга, төлбөр, цуцлалтын товчийг та яг тэр үйлдлийг зөвшөөрч, хөгжүүлэгч тест орчин тусгаарлагдсан гэдгийг баталгаажуулаагүй бол хэзээ ч дарахгүй.')}</p><p><a class="btn small ghost" href="/p/${p.id}/controls">${c.l('Manage controls', 'Үйлдлүүдийг удирдах')}</a></p></section>`, consentAside(c, { title: ['What test access means', 'Тест хандалт юу гэсэн үг вэ'], allowed: [['Signing in with dedicated test accounts and opening the pages each role may open', 'Тусгай тест бүртгэлээр нэвтэрч, эрх бүрийн нээж болох хуудсыг нээх'], ['Pressing only operations you approve, on an isolated test environment (Controls)', 'Зөвхөн таны баталсан үйлдлийг тусгаарлагдсан тест орчинд дарах (Controls)']],
  never: [['Your personal password or a real customer account', 'Таны хувийн нууц үг, жинхэнэ үйлчлүүлэгчийн бүртгэл'], ['Changing data on a live system', 'Ажиллаж буй систем дээр өгөгдөл өөрчлөх'], ['Showing passwords in screenshots or the report', 'Нууц үгийг screenshot эсвэл тайланд харуулах']],
  until: ['Each account until it expires; you see the date below.', 'Бүртгэл бүр хугацаа нь дуустал; огноо доор харагдана.'], revoke: ['Revoke an account here; your developer can disable it on their side.', 'Бүртгэлийг энд цуцална; хөгжүүлэгч өөрийн талд идэвхгүй болгож болно.'] })), c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/access\/handover$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot invite developers.');
    const email = first(c.form, 'dev_email').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address or leave it empty.');
    if ((c.db.prepare('SELECT COUNT(*) n FROM handovers WHERE project_id = ? AND created_at > ?').get(p.id, new Date(Date.now() - 864e5).toISOString()) as { n: number }).n >= 5) throw new HttpError(429, 'Five links were created for this project today. Try again tomorrow.');
    const token = randomBytes(32).toString('base64url');
    c.db.prepare('INSERT INTO handovers (id, org_id, project_id, token_hash, developer_email, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(newId(), p.org_id, p.id, sha(token), email || null, c.user!.id, now(), new Date(Date.now() + HANDOVER_DAYS * 864e5).toISOString());
    audit(c, p.org_id, 'handover.created', email ? 'with email' : 'link only');
    const link = `${c.cfg.baseUrl}/h/${token}`;
    if (email) await deliver(c.db, c.cfg.mailer, branded({ kind: 'handover', to: email, subject: `Test access requested for ${p.name} / ${p.name}-д тест хандалт хүссэн`, preheader: `${c.user!.name} asks you to add test accounts for an inspection of ${p.origin}.`, heading: 'Test access for an inspection.', paragraphs: [`${c.user!.name} uses Tengvori to check ${p.origin} and asks you to add dedicated test accounts.`, 'The page explains what is needed. Passwords are stored encrypted and are never shown to anyone again.', `${c.user!.name} Tengvori ашиглан ${p.origin}-ийг шалгаж байгаа бөгөөд танаас тусгай тест бүртгэл нэмэхийг хүсэж байна. Хуудас нь юу хэрэгтэйг тайлбарласан; нууц үгийг шифрлэж хадгалах бөгөөд хэнд ч дахин харуулахгүй.`], cta: { label: 'Add test access / Тест хандалт нэмэх', url: link }, note: `The link works for ${HANDOVER_DAYS} days. If you did not expect this, ignore it.`, footer: 'Workspace notification' }));
    return html(page(c.l('Link for your developer', 'Хөгжүүлэгчийн холбоос'), `<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Send this link to your developer.', 'Энэ холбоосыг хөгжүүлэгчдээ илгээнэ үү.')}</h1><p class="lead">${email ? c.l(`We emailed it to ${h(email)}. `, `Бид үүнийг ${h(email)} руу илгээсэн. `) : ''}${c.l(`It works for ${HANDOVER_DAYS} days and is shown only once.`, `Холбоос ${HANDOVER_DAYS} хоног ажиллах бөгөөд зөвхөн нэг удаа харагдана.`)}</p><p class="copy"><code>${h(link)}</code></p><p><a class="btn ghost" href="/p/${p.id}/access">${c.l('Back to test access', 'Тест хандалт руу буцах')}</a></p></div>`, c.nav('home')));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/access\/handover\/([\w-]{16})\/revoke$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    if (c.db.prepare('SELECT 1 FROM handovers WHERE id = ? AND project_id = ?').get(c.params[1]!, p.id)) revoke(c.db, c.cfg, 'handover', c.params[1]!, c.user!.id);
    audit(c, p.org_id, 'handover.revoked', c.params[1]!); return redirect(`/p/${p.id}/access`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/access\/i\/([\w-]{16})\/revoke$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    if (c.db.prepare('SELECT 1 FROM test_identities WHERE id = ? AND project_id = ?').get(c.params[1]!, p.id)) revoke(c.db, c.cfg, 'credential', c.params[1]!, c.user!.id);
    audit(c, p.org_id, 'identity.revoked', c.params[1]!); return redirect(`/p/${p.id}/access`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/access\/add$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    return html(page(c.l('Add test accounts', 'Тест бүртгэл нэмэх'), withConsent(`<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Add test accounts.', 'Тест бүртгэл нэмэх.')}</h1><p class="lead">${c.l('Use dedicated test accounts only, never your personal password.', 'Зөвхөн тусгай тест бүртгэл ашиглана уу, хувийн нууц үгээ хэзээ ч бүү ашигла.')}</p>${post(`/p/${p.id}/access/add`, c.token, `${envBlock(c, p.origin)}${[1, 2, 3].map((i) => roleBlock(c, i, p.origin)).join('')}${button(c.l('Save test accounts', 'Тест бүртгэл хадгалах'))}`)}</div>`, consentAside(c, { title: ['What happens to these accounts', 'Эдгээр бүртгэлд юу тохиолдох вэ'], allowed: [['Stored encrypted and used only for the inspections of this project', 'Шифрлэгдэж хадгалагдаад зөвхөн энэ төслийн шалгалтад ашиглагдана'], ['Each role opens only the pages you list for it', 'Эрх бүр зөвхөн таны жагсаасан хуудсыг нээнэ']],
  never: [['Shown again to anyone, including you', 'Хэнд ч, тэр дундаа танд дахин харагдах'], ['Used to pay, delete, send or change permissions', 'Төлөх, устгах, илгээх, эрх өөрчлөхөд ашиглагдах'], ['Your personal password: use dedicated test accounts', 'Таны хувийн нууц үг: тусгай тест бүртгэл ашиглана уу']],
  until: ['Until they expire or you revoke them.', 'Хугацаа нь дуусах эсвэл та цуцлах хүртэл.'], revoke: ['Revoke any account on Test access; it is never used again.', 'Тест хандалт хуудаснаас дурын бүртгэлийг цуцална; дахин хэзээ ч ашиглагдахгүй.'] })), c.nav('home')));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/access\/add$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const roles = readRoles(c, p.origin); saveEnv(c.db, p, c, 'buyer'); saveRoles(c.db, c.cfg, p, roles, 'buyer');
    audit(c, p.org_id, 'identity.added', `${roles.length} by buyer`); return redirect(`/p/${p.id}/access`);
  } },
  // ── developer page (no account; the link is the credential) ──
  { method: 'GET', path: /^\/h\/([\w-]{43})$/, need: 'public', handler: (c) => {
    const hv = handoverOf(c);
    return html(page(c.l('Test access', 'Тест хандалт'), withConsent(`<div class="narrow"><p class="eyebrow">${c.l('Tengvori Inspector · test access', 'Tengvori Inspector · тест хандалт')}</p><h1>${c.l(`Add test access for ${h(hv.name)}.`, `${h(hv.name)}-д тест хандалт нэмэх.`)}</h1>
<p class="lead">${c.l(`The buyer of ${h(hv.origin)} uses Tengvori to check the delivery. Please add a dedicated test account for each kind of user, and list which pages each one may and may not open. Tengvori signs in with these accounts, opens those pages and reports what works.`, `${h(hv.origin)}-ийг захиалагч Tengvori ашиглан хүлээлгэн өгсөн ажлыг шалгаж байна. Хэрэглэгчийн төрөл бүрт тусгай тест бүртгэл нэмж, тус бүр нь аль хуудсыг нээж болох, болохгүйг жагсаана уу. Tengvori эдгээр бүртгэлээр нэвтэрч, хуудсуудыг нээгээд юу ажиллаж байгааг тайлагнана.`)}</p>
<ul class="ticks"><li>${c.l('Passwords are stored encrypted and are never shown to anyone again, including the buyer.', 'Нууц үгийг шифрлэж хадгалах бөгөөд хэнд ч, тэр дундаа худалдан авагчид дахин харуулахгүй.')}</li><li>${c.l('On the live system Tengvori only opens pages; anything that would change data is blocked.', 'Ажиллаж буй систем дээр Tengvori зөвхөн хуудас нээнэ; өгөгдөл өөрчлөх бүх зүйлийг хаана.')}</li><li>${c.l('It never pays, deletes, sends messages or changes permissions.', 'Хэзээ ч төлөхгүй, устгахгүй, мессеж илгээхгүй, эрх өөрчлөхгүй.')}</li><li>${c.l(`Accounts expire after ${IDENTITY_DAYS} days; the buyer can revoke them at any time.`, `Бүртгэлүүд ${IDENTITY_DAYS} хоногийн дараа хүчингүй болно; худалдан авагч хүссэн үедээ цуцалж болно.`)}</li></ul>
${hv.last_submitted_at ? `<p class="notice">${c.l(`Test access was added ${when(hv.last_submitted_at)}. Submitting again replaces the accounts with the same role names.`, `Тест хандалтыг ${when(hv.last_submitted_at)}-нд нэмсэн. Дахин илгээвэл ижил нэртэй эрхийн бүртгэлүүдийг солино.`)}</p>` : ''}
${(c.db.prepare(`SELECT COUNT(*) n FROM control_grants WHERE project_id = ? AND state = 'pending_developer'`).get(hv.project_id) as { n: number }).n ? `<p class="notice"><a href="${h(c.url.pathname)}/controls">${c.l('The buyer approved test-environment operations that wait for your confirmation.', 'Худалдан авагчийн зөвшөөрсөн тест орчны үйлдэл таны баталгаажуулалтыг хүлээж байна.')}</a></p>` : ''}
${post(c.url.pathname, c.token, `${envBlock(c, hv.origin)}${[1, 2, 3].map((i) => roleBlock(c, i, hv.origin)).join('')}${apiBlock(c)}${button(c.l('Save test access', 'Тест хандалт хадгалах'))}`)}</div>`, consentAside(c, { title: ['What you are asked for', 'Танаас юу хүсэж байна'], allowed: [['Dedicated test accounts, one per kind of user, and the pages each may open', 'Хэрэглэгчийн төрөл бүрт нэг тусгай тест бүртгэл, тус бүрийн нээж болох хуудас'], ['Optionally the API description of the test environment', 'Сонголтоор тест орчны API тодорхойлолт']],
  never: [['Passwords shown again to anyone, including the buyer', 'Нууц үгийг хэнд ч, тэр дундаа худалдан авагчид дахин харуулах'], ['Data changed on a live system', 'Ажиллаж буй систем дээр өгөгдөл өөрчлөх'], ['Paying, deleting, sending or changing permissions', 'Төлөх, устгах, илгээх, эрх өөрчлөх']],
  until: ['This link works until the buyer revokes it or it expires.', 'Энэ холбоос худалдан авагч цуцлах эсвэл хугацаа нь дуусах хүртэл ажиллана.'], revoke: ['Disable the test accounts on your side at any time; the buyer can revoke this link.', 'Тест бүртгэлийг өөрийн талд хүссэн үедээ идэвхгүй болгоно; худалдан авагч энэ холбоосыг цуцалж болно.'] })), { lang: c.lang, path: c.url.pathname }, c.msg));
  } },
  { method: 'POST', path: /^\/h\/([\w-]{43})$/, need: 'public', handler: async (c) => {
    const ip = clientIp(c.req);
    if (recentFailures(c.db, 'handover:' + ip) >= 20) throw new HttpError(429, 'Too many attempts. Try again later.');
    noteFailure(c.db, 'handover:' + ip);
    const hv = handoverOf(c);
    const p = { id: hv.project_id, org_id: hv.org_id };
    const roles = readRoles(c, hv.origin, true);
    const spec = first(c.form, 'openapi').trim(); const apiKey = first(c.form, 'api_value');
    if (!roles.length && !spec && !apiKey) throw new HttpError(400, 'Add a test account or the API description.');
    if (spec.length > 900_000) throw new HttpError(413, 'The API description is too long to paste; send it to the buyer as a file.');
    saveEnv(c.db, p, c, 'developer');
    if (roles.length) saveRoles(c.db, c.cfg, p, roles, 'developer');
    if (spec) await submitDocument(c.db, c.cfg, p, hv.created_by, { filename: spec.startsWith('{') ? 'openapi.json' : 'openapi.yaml', contentType: 'text/plain', data: Buffer.from(spec, 'utf8') }, false, 'api');
    if (apiKey) saveApiCredential(c.db, c.cfg, p, first(c.form, 'api_header'), apiKey, 'developer');
    c.db.prepare('UPDATE handovers SET last_submitted_at = ? WHERE id = ?').run(now(), hv.id);
    c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, NULL, ?, ?, ?)').run(hv.org_id, 'identity.added', `${roles.length} by developer via ${hv.id}`, now());
    const buyer = c.db.prepare('SELECT email FROM users WHERE id = ? AND email_verified_at IS NOT NULL').get(hv.created_by) as { email: string } | undefined;
    if (buyer) await deliver(c.db, c.cfg.mailer, branded({ kind: 'handover-done', to: buyer.email, subject: `Your developer added test access for ${hv.name}`, preheader: `${roles.length} test account(s) were added.`, heading: 'Test access was added.', paragraphs: [`Your developer added ${roles.length} test account(s) for ${hv.origin}. Confirm permission for signed-in checks to include them in the next inspection.`, `Хөгжүүлэгч тань ${hv.origin}-д ${roles.length} тест бүртгэл нэмлээ. Дараагийн шалгалтад оруулахын тулд нэвтэрсэн хэсгийн шалгалтын зөвшөөрлөө баталгаажуулна уу.`], cta: { label: 'Review test access / Тест хандалт хянах', url: `${c.cfg.baseUrl}/p/${hv.project_id}/access` }, footer: 'Workspace notification' }));
    return html(page(c.l('Thank you', 'Баярлалаа'), `<div class="narrow"><h1>${c.l('Thank you.', 'Баярлалаа.')}</h1><p class="lead">${c.l(`${roles.length} test account(s)${spec ? ', the API description' : ''}${apiKey ? ' and an API key' : ''} were saved for ${h(hv.origin)}. The buyer has been told. You can close this page.`, `${h(hv.origin)}-д ${roles.length} тест бүртгэл${spec ? ', API тодорхойлолт' : ''}${apiKey ? ', API түлхүүр' : ''} хадгалагдлаа. Худалдан авагчид мэдэгдсэн. Энэ хуудсыг хааж болно.`)}</p></div>`, { lang: c.lang, path: c.url.pathname }));
  } },
  // ── buyer permission for signed-in checks (a new grant version) ──
  { method: 'GET', path: /^\/p\/([\w-]{16})\/permission\/signed-in$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const env = testAccess(c.db, p.id); const ids = activeIdentities(c.db, p.id);
    if (!env || !ids.length) return redirect(`/p/${p.id}/access`);
    const roles = ids.map((r) => `<strong>${h(r.role)}</strong>`).join(', ');
    return html(page(c.l('Permission for signed-in checks', 'Нэвтэрсэн хэсгийн шалгалтын зөвшөөрөл'), withConsent(`<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Confirm signed-in checks.', 'Нэвтэрсэн хэсгийн шалгалтыг баталгаажуулах.')}</h1><p class="lead">${c.l(`Tengvori will sign in as ${roles} on ${h(p.origin)}, open the listed pages and check the pages reachable after sign-in.`, `Tengvori ${h(p.origin)} дээр ${roles} эрхээр нэвтэрч, жагсаасан хуудсуудыг нээгээд нэвтэрсний дараах хуудсуудыг шалгана.`)} ${env.env_kind === 'production' ? c.l('This is the live system, so it only opens pages and blocks anything that would change data.', 'Энэ нь ажиллаж буй систем тул зөвхөн хуудас нээж, өгөгдөл өөрчлөх бүх зүйлийг хаана.') : c.l('This is a test environment, so it may enter made-up data in forms. It never pays, deletes, sends messages or changes permissions.', 'Энэ нь тест орчин тул форм зохиомол өгөгдлөөр бөглөж болно. Хэзээ ч төлөхгүй, устгахгүй, мессеж илгээхгүй, эрх өөрчлөхгүй.')}</p>
${post(`/p/${p.id}/permission/signed-in`, c.token, `<label class="check"><input type="checkbox" name="owner" value="1" required> <span>${c.l('I own this software, or its owner allowed me to have its signed-in part checked.', 'Энэ програм минийх, эсвэл эзэмшигч нь нэвтэрсэн хэсгийг шалгуулах зөвшөөрөл надад өгсөн.')}</span></label><label class="check"><input type="checkbox" name="scope" value="1" required> <span>${c.l(`I understand which accounts and pages will be used, for up to ${IDENTITY_DAYS} days.`, `Аль бүртгэл, хуудсыг ${IDENTITY_DAYS} хүртэл хоног ашиглахыг ойлгож байна.`)}</span></label>${button(c.l('Confirm signed-in checks', 'Нэвтэрсэн хэсгийн шалгалтыг баталгаажуулах'))}`)}</div>`, consentAside(c, { allowed: [['Sign in with the listed test accounts only', 'Зөвхөн жагсаасан тест бүртгэлээр нэвтэрнэ'], ['Open the pages each role may open, and confirm the pages of other roles are refused', 'Эрх бүрийн нээж болох хуудсыг нээж, бусад эрхийн хуудас хориглогдсоныг шалгана']],
  never: [['Submit forms or change data on a live system', 'Ажиллаж буй систем дээр форм илгээх, өгөгдөл өөрчлөх'], ['Show a test password in a screenshot or the report', 'Тест нууц үгийг screenshot эсвэл тайланд харуулах'], ['Use anyone\'s personal account', 'Хэн нэгний хувийн бүртгэл ашиглах']],
  until: [`Up to ${IDENTITY_DAYS} days, or until the test accounts expire.`, `${IDENTITY_DAYS} хүртэл хоног, эсвэл тест бүртгэлийн хугацаа дуустал.`], revoke: ['Revoke the test accounts on Test access at any time; the next inspection then checks public pages only.', 'Тест хандалт хуудаснаас тест бүртгэлийг хүссэн үедээ цуцална; дараагийн шалгалт зөвхөн нийтийн хуудсыг шалгана.'] })), c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/permission\/signed-in$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot grant permission.');
    if (first(c.form, 'owner') !== '1' || first(c.form, 'scope') !== '1') throw new HttpError(400, 'Confirm both statements.');
    const env = testAccess(c.db, p.id); if (!env || !activeIdentities(c.db, p.id).length) throw new HttpError(400, 'Add test accounts first.');
    const cur = c.db.prepare('SELECT id, version, grant_json FROM scope_grants WHERE project_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get(p.id) as { id: string; version: number; grant_json: string } | undefined;
    if (!cur) throw new HttpError(400, 'Confirm the website permission first.');
    const g = signedInGrant(JSON.parse(cur.grant_json) as ScopeGrant, env.env_kind);
    c.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(g.id, g.version, p.org_id, p.id, JSON.stringify(g), `owner-or-permitted; signed-in checks (${env.env_kind})`, c.user!.id, now());
    audit(c, p.org_id, 'grant.signed_in', `${env.env_kind} v${g.version}`);
    return redirect(`/p/${p.id}/review?m=granted`);
  } },
];

function handoverOf(c: Ctx) {
  const hv = c.db.prepare(`SELECT hv.id, hv.project_id, hv.org_id, hv.created_by, hv.last_submitted_at, p.name, p.origin FROM handovers hv JOIN projects p ON p.id = hv.project_id WHERE hv.token_hash = ? AND hv.revoked_at IS NULL AND hv.expires_at > ?`).get(sha(c.params[0]!), now()) as { id: string; project_id: string; org_id: string; created_by: string; last_submitted_at: string | null; name: string; origin: string } | undefined;
  if (!hv) throw new HttpError(404, 'This link is no longer valid. Ask the buyer for a new one.');
  return hv;
}
