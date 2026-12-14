// Settings in tabs (product-experience §8): profile and language, security (password, two-step verification with an
// authenticator app, active sessions), connected sign-in accounts, AI consent and data controls. Two-step sign-in and
// the platform-admin step-up use the same authenticator; secrets are sealed with the vault.
import { revoke } from './retention.js';
import { randomBytes } from 'node:crypto';
import { now } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, field, h, page, post, when } from './views.js';
import { icon } from './shell.js';
import { qrSvg } from './qr.js';
import { createSession, endAllSessions, hashPassword, newTotpSecret, passwordProblem, sha256, totpStep, verifyPassword, atLeast } from './auth.js';
import { cookie } from './web.js';
import { audit, COOKIE, orgOf, safeNext, type Config, type Ctx, type Route } from './app.js';
import { configured } from './oauth.js';
import { teamTab } from './team.js';
import { reviewConsentPanel } from './review.js';
import { privacyTab } from './privacy.js';

export const sealTotp = (cfg: Config, secret: string) => (cfg.vault ? 'vault:' + Buffer.from(cfg.vault.seal(Buffer.from(secret, 'utf8'))).toString('base64') : secret);
export const openTotp = (cfg: Config, stored: string) => (stored.startsWith('vault:') ? Buffer.from(cfg.vault!.open(Buffer.from(stored.slice(6), 'base64'))).toString('utf8') : stored);
/** Check an authenticator code once: a step already used cannot be used again (replay). */
export function checkTotp(c: Ctx, userId: string, code: string): boolean {
  const u = c.db.prepare('SELECT totp_secret, totp_last_step FROM users WHERE id = ?').get(userId) as { totp_secret: string | null; totp_last_step: number | null } | undefined;
  if (!u?.totp_secret || !/^\d{6}$/.test(code)) return false;
  const step = totpStep(openTotp(c.cfg, u.totp_secret), code);
  if (step === null || (u.totp_last_step !== null && step <= u.totp_last_step)) return false;
  c.db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, userId);
  return true;
}
export const hasTotp = (c: Ctx, userId: string) => !!(c.db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(userId) as { totp_secret: string | null } | undefined)?.totp_secret;

const TABS: [string, string, string, string][] = [['profile', 'Profile', 'Профайл', 'users'], ['team', 'Team', 'Баг', 'workspace'], ['security', 'Security', 'Аюулгүй байдал', 'lock'], ['connections', 'Connected accounts', 'Холбогдсон бүртгэл', 'key'], ['ai', 'AI processing', 'AI боловсруулалт', 'scan'], ['data', 'Privacy & data', 'Нууцлал ба өгөгдөл', 'file']];

function settings(c: Ctx): string {
  const tab = TABS.some((t) => t[0] === c.url.searchParams.get('tab')) ? c.url.searchParams.get('tab')! : 'profile';
  const u = c.db.prepare('SELECT name, email, pw_hash, email_verified_at, totp_secret, created_at FROM users WHERE id = ?').get(c.user!.id) as { name: string; email: string; pw_hash: string; email_verified_at: string | null; totp_secret: string | null; created_at: string };
  // overnight redesign: an account navigation grouped by whose settings they are, beside a focused canvas
  const group = (h2: string, keys: string[]) => `<p class="set-g">${h2}</p>${TABS.filter((t) => keys.includes(t[0])).map(([k, en, mn, ic]) => `<a href="/account?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${icon(ic)}${h(c.l(en, mn))}</a>`).join('')}`;
  const tabs = `<nav class="set-nav" aria-label="${c.l('Settings sections', 'Тохиргооны хэсэг')}">${group(c.l('You', 'Та'), ['profile', 'security', 'connections'])}${group(c.l('Workspace', 'Ажлын орчин'), ['team', 'ai', 'data'])}</nav>`;
  let body = '';
  if (tab === 'profile') {
    body = `<section class="panel"><h2>${c.l('Profile', 'Профайл')}</h2><div class="row prof"><span class="avatar big">${h((u.name[0] ?? 'T').toUpperCase())}</span><div><strong>${h(u.name)}</strong><small class="muted">${h(u.email)} ${u.email_verified_at ? `<span class="pill pill-ok">${c.l('verified', 'баталгаажсан')}</span>` : `<span class="pill pill-warn">${c.l('not verified', 'баталгаажаагүй')}</span>`}</small></div></div>
${post('/account/profile', c.token, `${field(c.l('Name', 'Нэр'), 'name', { value: u.name, required: true, max: 120, auto: 'name' })}${button(c.l('Save changes', 'Хадгалах'), 'btn btn-dark')}`)}
${u.email_verified_at ? '' : post('/verify/resend', c.token, button(c.l('Send a new confirmation link', 'Шинэ баталгаажуулах холбоос илгээх'), 'btn ghost small'))}</section>
<section class="panel"><h2>${c.l('Appearance', 'Харагдах байдал')}</h2>${post('/account/theme', c.token, `<fieldset class="choices"><legend>${c.l('Theme', 'Өнгөний горим')}</legend>${([['system', 'Match this device', 'Төхөөрөмжийн тохиргоог дагах'], ['light', 'Light', 'Цайвар'], ['dark', 'Dark', 'Бараан']] as const).map(([v, en, mn]) => `<label class="choice"><input type="radio" name="theme" value="${v}"${(c.user!.theme ?? 'system') === v ? ' checked' : ''}> <span>${c.l(en, mn)}</span></label>`).join('')}</fieldset>${button(c.l('Save', 'Хадгалах'), 'btn ghost')}`)}</section>
<section class="panel"><h2>${c.l('Language', 'Хэл')}</h2><p>${c.lang === 'mn' ? 'Монгол' : 'English'} · <a href="/lang?to=${c.lang === 'mn' ? 'en' : 'mn'}&amp;next=/account">${c.lang === 'mn' ? 'Switch to English' : 'Монгол хэл рүү шилжих'}</a></p><p class="muted small">${c.l('Reports and emails follow this language. Text you wrote is never translated.', 'Тайлан, имэйл энэ хэлээр ирнэ. Таны бичсэн текстийг орчуулахгүй.')}</p></section>`;
  } else if (tab === 'team') {
    body = teamTab(c);
  } else if (tab === 'security') {
    const sessions = c.db.prepare('SELECT id_hash, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC LIMIT 20').all(c.user!.id) as { id_hash: string; created_at: string; last_seen_at: string }[];
    const noPw = u.pw_hash === '!';
    const pending = c.url.searchParams.get('enrol') === '1' && !u.totp_secret ? newTotpSecret() : null;
    const otpauth = pending ? `otpauth://totp/Tengvori:${encodeURIComponent(u.email)}?secret=${pending}&issuer=Tengvori&digits=6&period=30` : '';
    body = `<section class="panel"><h2>${noPw ? c.l('Set a password', 'Нууц үг тохируулах') : c.l('Password', 'Нууц үг')}</h2>${noPw ? `<p class="muted small">${c.l('You sign in with Google or GitHub. A password adds a second way in.', 'Та Google эсвэл GitHub-аар нэвтэрдэг. Нууц үг нь нэвтрэх хоёр дахь арга болно.')}</p>` : ''}
${post('/account/password', c.token, `${noPw ? '' : field(c.l('Current password', 'Одоогийн нууц үг'), 'current', { type: 'password', required: true, auto: 'current-password', max: 200 })}${field(c.l('New password', 'Шинэ нууц үг'), 'password', { type: 'password', required: true, auto: 'new-password', max: 200, hint: c.l('At least 10 characters. Other devices are signed out.', 'Дор хаяж 10 тэмдэгт. Бусад төхөөрөмжөөс гаргана.') })}${button(c.l('Save password', 'Нууц үг хадгалах'), 'btn btn-dark')}`)}</section>
<section class="panel"><div class="row between"><h2>${c.l('Two-step verification', 'Хоёр шаттай баталгаажуулалт')}</h2>${u.totp_secret ? `<span class="pill pill-ok">${c.l('On', 'Асаалттай')}</span>` : `<span class="pill pill-muted">${c.l('Off', 'Унтраалттай')}</span>`}</div>
<p class="muted">${c.l('After your password, enter a code from an authenticator app (Google Authenticator, 1Password, Authy…). Required for platform administrators.', 'Нууц үгийн дараа authenticator апп-ын (Google Authenticator, 1Password, Authy…) кодыг оруулна. Платформын админд заавал.')}</p>
${u.totp_secret ? post('/account/mfa/disable', c.token, `${field(c.l('Code from your app', 'Апп-ын код'), 'code', { required: true, auto: 'one-time-code', max: 6, placeholder: '123456' })}${button(c.l('Turn off', 'Унтраах'), 'btn ghost')}`)
  : pending ? `<ol class="steps-n"><li>${c.l('Scan this code with your authenticator app:', 'Authenticator апп-аараа энэ кодыг уншуулна уу:')}<div class="qr">${qrSvg(otpauth, 200, c.l('QR code for your authenticator app', 'Authenticator апп-ын QR код'))}</div><small class="muted">${c.l('Cannot scan? Add an account with this key instead:', 'Уншуулж чадахгүй бол энэ түлхүүрээр бүртгэл нэмнэ үү:')}</small><code class="key">${h(pending.replace(/(.{4})/g, '$1 ').trim())}</code><small class="muted">${c.l('Or open this link on the phone that has the app:', 'Эсвэл апп-тай утсан дээрээ энэ холбоосыг нээнэ үү:')} <a href="${h(otpauth)}">${c.l('add to authenticator', 'authenticator-т нэмэх')}</a></small></li><li>${c.l('Enter the 6-digit code it shows.', 'Харагдаж буй 6 оронтой кодыг оруулна.')}</li></ol>${post('/account/mfa/enable', c.token, `<input type="hidden" name="secret" value="${h(pending)}">${field(c.l('Code from your app', 'Апп-ын код'), 'code', { required: true, auto: 'one-time-code', max: 6, placeholder: '123456' })}${button(c.l('Turn on', 'Асаах'), 'btn btn-dark')}`)}`
  : `<a class="btn btn-dark" href="/account?tab=security&amp;enrol=1">${c.l('Set up two-step verification', 'Хоёр шаттай баталгаажуулалт тохируулах')}</a>`}</section>
<section class="panel"><div class="row between"><h2>${c.l('Active sessions', 'Идэвхтэй нэвтрэлт')}</h2>${sessions.length > 1 ? post('/account/sessions/revoke', c.token, button(c.l('Sign out other sessions', 'Бусад нэвтрэлтийг гаргах'), 'btn ghost small')) : ''}</div><div class="rows">${sessions.map((s) => `<div class="rowi"><span class="sq">${icon('lock')}</span><div class="grow"><strong>${s.id_hash === c.user!.sessionHash ? c.l('This session', 'Энэ нэвтрэлт') : c.l('Other session', 'Өөр нэвтрэлт')}</strong><small>${c.l('Started', 'Эхэлсэн')} ${when(s.created_at)} · ${c.l('last active', 'сүүлд идэвхтэй')} ${when(s.last_seen_at)}</small></div></div>`).join('')}</div></section>`;
  } else if (tab === 'connections') {
    const ids = c.db.prepare('SELECT provider, email, created_at, last_used_at FROM identities WHERE user_id = ?').all(c.user!.id) as { provider: string; email: string | null; created_at: string; last_used_at: string | null }[];
    const row = (p: 'google' | 'github', label: string, ic: string) => { const id = ids.find((x) => x.provider === p); return `<div class="rowi"><span class="sq">${icon(ic)}</span><div class="grow"><strong>${label}</strong><small>${id ? `${h(id.email ?? '')} · ${c.l('connected', 'холбогдсон')} ${when(id.created_at)}` : configured(c.cfg.oauth, p) ? c.l('Not connected', 'Холбогдоогүй') : c.l('Not set up for Tengvori yet', 'Tengvori-д хараахан тохируулаагүй')}</small></div>${id ? post(`/account/identities/${p}/unlink`, c.token, `${u.pw_hash === '!' ? '' : `<label class="sr" for="pw-${p}">${c.l('Current password', 'Одоогийн нууц үг')}</label><input id="pw-${p}" type="password" name="password" required autocomplete="current-password" placeholder="${c.l('Current password', 'Одоогийн нууц үг')}">`}${button(c.l('Disconnect', 'Салгах'), 'btn ghost small')}`, 'inline') : configured(c.cfg.oauth, p) ? `<a class="btn ghost" href="/auth/${p}/start?link=1">${c.l('Connect', 'Холбох')}</a>` : ''}</div>`; };
    body = `<section class="panel"><h2>${c.l('Connected sign-in accounts', 'Нэвтрэх холбогдсон бүртгэл')}</h2><p class="muted small">${c.l('Signing in with GitHub never gives Tengvori access to your repositories; code review uses the separate, read-only GitHub App on each project.', 'GitHub-аар нэвтрэх нь Tengvori-д кодын санд хандах эрх өгөхгүй; кодын шалгалт төсөл бүрийн тусдаа, зөвхөн унших GitHub App-аар хийгдэнэ.')}</p><div class="rows">${row('google', 'Google', 'globe')}${row('github', 'GitHub', 'github')}</div></section>`;
  } else if (tab === 'ai') {
    const o = orgOf(c); const s = c.db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(o.orgId) as { ai_consent_at: string | null } | undefined;
    body = `<section class="panel"><div class="row between"><h2>${c.l('AI processing', 'AI боловсруулалт')}</h2>${s?.ai_consent_at ? `<span class="pill pill-ok">${c.l('Allowed', 'Зөвшөөрсөн')}</span>` : `<span class="pill pill-muted">${c.l('Not allowed', 'Зөвшөөрөөгүй')}</span>`}</div>
<p>${c.l('When allowed for this workspace, Tengvori sends Anthropic (our AI provider) only what a step needs: the requirement texts to ask clarifying questions, the visible text and controls of inspected pages to plan checks, and finished findings to explain them. Passwords, keys, cookies and session data are never sent. The AI never decides a result; checks and verdicts are made by the inspector.', 'Энэ ажлын орчинд зөвшөөрсөн үед Tengvori манай AI үйлчилгээ үзүүлэгч Anthropic руу зөвхөн тухайн алхамд хэрэгтэйг илгээнэ: тодруулга асуухын тулд шаардлагын текст, шалгалт төлөвлөхийн тулд шалгасан хуудсын харагдах текст, элементүүд, тайлбарлахын тулд дууссан олдворууд. Нууц үг, түлхүүр, cookie, session-ийн өгөгдлийг хэзээ ч илгээхгүй. AI үр дүнг шийддэггүй.')}</p>
<p class="muted small">${c.l('Anthropic deletes API data within 30 days and does not train on it by default. Source code and contract documents are sent only with their own separate consent.', 'Anthropic API-ийн өгөгдлийг 30 хоногт устгадаг бөгөөд анхдагчаар сургалтад ашигладаггүй. Эх код, гэрээний баримтыг зөвхөн тусдаа зөвшөөрлөөр илгээнэ.')}</p>
${atLeast(o.role, 'admin') ? post('/account/ai', c.token, `<input type="hidden" name="on" value="${s?.ai_consent_at ? '0' : '1'}">${button(s?.ai_consent_at ? c.l('Stop AI processing', 'AI боловсруулалтыг зогсоох') : c.l('Allow AI processing', 'AI боловсруулалтыг зөвшөөрөх'), s?.ai_consent_at ? 'btn ghost' : 'btn btn-dark')}`) : `<p class="muted small">${c.l('Only the workspace owner can change this.', 'Зөвхөн эзэмшигч өөрчилнө.')}</p>`}${s?.ai_consent_at ? `<p class="muted small">${c.l(`Allowed since ${when(s.ai_consent_at)}.`, `${when(s.ai_consent_at)}-оос хойш зөвшөөрсөн.`)}</p>` : ''}</section>
${reviewConsentPanel(c, o.orgId, atLeast(o.role, 'admin'))}`;
  } else {
    body = privacyTab(c);
  }
  return `<div class="ph"><div><h1>${c.l('Settings', 'Тохиргоо')}</h1><p>${c.l('Manage your account, security and data.', 'Бүртгэл, аюулгүй байдал, өгөгдлөө удирдана.')}</p></div></div><div class="settings">${tabs}<div class="tabbody">${body}</div></div>`;
}

export const SETTINGS_ROUTES: Route[] = [
  { method: 'GET', path: /^\/account$/, need: 'user', handler: (c) => html(page(c.l('Settings', 'Тохиргоо'), settings(c), c.nav('account'), c.msg)) },
  { method: 'POST', path: /^\/account\/profile$/, need: 'user', handler: (c) => {
    const name = first(c.form, 'name').trim(); if (!name || name.length > 120) throw new HttpError(400, c.l('Enter your name.', 'Нэрээ оруулна уу.'));
    c.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, c.user!.id); audit(c, null, 'profile.updated', ''); return redirect('/account?m=saved');
  } },
  { method: 'POST', path: /^\/account\/theme$/, need: 'user', handler: (c) => {
    const t = first(c.form, 'theme'); if (!['system', 'light', 'dark'].includes(t)) throw new HttpError(400, 'Choose a theme.');
    c.db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(t, c.user!.id); return redirect('/account?m=saved');
  } },
  { method: 'POST', path: /^\/account\/password$/, need: 'user', handler: async (c) => {
    const u = c.db.prepare('SELECT email, pw_hash FROM users WHERE id = ?').get(c.user!.id) as { email: string; pw_hash: string };
    if (u.pw_hash !== '!' && !(await verifyPassword(first(c.form, 'current'), u.pw_hash))) throw new HttpError(400, c.l('Your current password is not correct.', 'Одоогийн нууц үг буруу.'));
    const pw = first(c.form, 'password'); const problem = passwordProblem(pw, u.email); if (problem) throw new HttpError(400, problem);
    c.db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(await hashPassword(pw), c.user!.id);
    // every other device is signed out; this one gets a fresh session
    revoke(c.db, c.cfg, 'sessions', c.user!.id, c.user!.id); const s = createSession(c.db, c.user!.id); c.setCookies.push(cookie(COOKIE(c.secure), s.token, { secure: c.secure, maxAgeSeconds: 14 * 86400 }));
    audit(c, null, 'password.changed', ''); return redirect('/account?tab=security&m=saved');
  } },
  { method: 'POST', path: /^\/account\/sessions\/revoke$/, need: 'user', handler: (c) => {
    for (const x of c.db.prepare('SELECT id_hash FROM sessions WHERE user_id = ? AND id_hash <> ?').all(c.user!.id, c.user!.sessionHash) as { id_hash: string }[]) revoke(c.db, c.cfg, 'session', x.id_hash, c.user!.id);
    audit(c, null, 'sessions.revoked', ''); return redirect('/account?tab=security&m=saved');
  } },
  { method: 'POST', path: /^\/account\/mfa\/enable$/, need: 'user', handler: (c) => {
    const secret = first(c.form, 'secret'), code = first(c.form, 'code').replace(/\s/g, '');
    if (!/^[A-Z2-7]{32}$/.test(secret)) throw new HttpError(400, 'Start the set-up again.');
    if (hasTotp(c, c.user!.id)) throw new HttpError(409, c.l('Two-step verification is already on.', 'Хоёр шаттай баталгаажуулалт аль хэдийн асаалттай.'));
    const step = /^\d{6}$/.test(code) ? totpStep(secret, code) : null;
    if (step === null) throw new HttpError(400, c.l('That code did not match. Check the time on your phone and try again.', 'Код таарсангүй. Утасныхаа цагийг шалгаад дахин оролдоно уу.'));
    c.db.prepare('UPDATE users SET totp_secret = ?, totp_last_step = ? WHERE id = ?').run(sealTotp(c.cfg, secret), step, c.user!.id);
    audit(c, null, 'mfa.enabled', ''); return redirect('/account?tab=security&m=saved');
  } },
  { method: 'POST', path: /^\/account\/mfa\/disable$/, need: 'user', handler: (c) => {
    if (!checkTotp(c, c.user!.id, first(c.form, 'code').replace(/\s/g, ''))) throw new HttpError(400, c.l('That code did not match.', 'Код таарсангүй.'));
    c.db.prepare('UPDATE users SET totp_secret = NULL, totp_last_step = NULL WHERE id = ?').run(c.user!.id);
    audit(c, null, 'mfa.disabled', ''); return redirect('/account?tab=security&m=saved');
  } },
  // the second step of signing in: the challenge from the password step plus a fresh authenticator code
  { method: 'GET', path: /^\/login\/code$/, need: 'public', handler: (c) => html(page(c.l('Two-step verification', 'Хоёр шаттай баталгаажуулалт'), `<div class="auth"><h1>${c.l('Enter your code.', 'Кодоо оруулна уу.')}</h1><p class="lead">${c.l('Open your authenticator app and enter the 6-digit code for Tengvori.', 'Authenticator апп-аа нээж Tengvori-ийн 6 оронтой кодыг оруулна уу.')}</p>${post('/login/code', c.token, `<input type="hidden" name="t" value="${h(c.url.searchParams.get('t') ?? '')}">${field(c.l('Code', 'Код'), 'code', { required: true, auto: 'one-time-code', max: 6, placeholder: '123456' })}${button(c.l('Continue', 'Үргэлжлүүлэх'), 'btn btn-dark wide')}`)}</div>`, c.nav(), c.msg)) },
  { method: 'POST', path: /^\/login\/code$/, need: 'public', handler: (c) => {
    const t = first(c.form, 't'); const row = c.db.prepare('SELECT user_id, next, attempts, created_at FROM login_challenges WHERE token_hash = ?').get(sha256(t)) as { user_id: string; next: string; attempts: number; created_at: number } | undefined;
    if (!row || row.created_at < Date.now() - 5 * 60_000 || row.attempts >= 5) { if (row) c.db.prepare('DELETE FROM login_challenges WHERE token_hash = ?').run(sha256(t)); throw new HttpError(400, c.l('This sign-in expired. Sign in again.', 'Нэвтрэлтийн хугацаа дууссан. Дахин нэвтэрнэ үү.')); }
    // a mistyped code keeps the challenge (up to 5 tries) and shows the form again, rather than ending the sign-in
    if (!checkTotp(c, row.user_id, first(c.form, 'code').replace(/\s/g, ''))) { c.db.prepare('UPDATE login_challenges SET attempts = attempts + 1 WHERE token_hash = ?').run(sha256(t)); return redirect(`/login/code?t=${encodeURIComponent(t)}&m=code_wrong`); }
    c.db.prepare('DELETE FROM login_challenges WHERE token_hash = ?').run(sha256(t));
    const s = createSession(c.db, row.user_id); c.setCookies.push(cookie(COOKIE(c.secure), s.token, { secure: c.secure, maxAgeSeconds: 14 * 86400 }));
    // a step-up done at sign-in counts for the admin area too
    c.db.prepare('UPDATE sessions SET stepup_at = ? WHERE id_hash = ?').run(now(), sha256(s.token));
    return redirect(safeNext(row.next));
  } },
];

/** Start the second step after a correct password (returns where to send the person). */
export function beginTwoStep(c: Ctx, userId: string, next: string): string {
  const t = randomBytes(24).toString('base64url');
  c.db.prepare('DELETE FROM login_challenges WHERE created_at < ?').run(Date.now() - 5 * 60_000);
  c.db.prepare('INSERT INTO login_challenges (token_hash, user_id, next, created_at) VALUES (?, ?, ?, ?)').run(sha256(t), userId, safeNext(next), Date.now());
  return `/login/code?t=${encodeURIComponent(t)}`;
}
