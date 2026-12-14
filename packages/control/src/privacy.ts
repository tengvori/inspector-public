// Privacy & data (phase 2): one place that shows what Tengvori actually holds for this person and workspace and what each
// control does, with the controls themselves (most already existed: export, deletion, sessions, consents, credential and
// GitHub revocation). Adds legal notice/agreement records (versioned, never backfilled; notice delivery is not agreement),
// optional marketing (off by default) and privacy requests with a due date.
import { type Db, newId, now, setting } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, h, page, post, when } from './views.js';
import { atLeast } from './auth.js';
import { audit, orgOf, type Ctx, type Route } from './app.js';
import { privacyHistoryHtml, recordRequestEvent, upcomingNotices, versionInForce } from './requests.js';

/** The published versions in force (the "last changed" dates of the public pages). A new version becomes active only when
 *  the owner sets `legal_version_<doc>` after publishing it; drafts never are. */
export const LEGAL_DOCS = { terms: { en: 'Terms of service', mn: 'Үйлчилгээний нөхцөл', version: '2026-12-13', path: '/terms/' }, privacy: { en: 'Privacy notice', mn: 'Нууцлалын мэдэгдэл', version: '2026-12-12', path: '/privacy/' },
  refund: { en: 'Refund policy', mn: 'Буцаалтын бодлого', version: '2026-12-13', path: '/refund/' }, acceptable_use: { en: 'Acceptable use', mn: 'Зөвшөөрөгдөх хэрэглээ', version: '2026-12-13', path: '/acceptable-use/' } } as const;
export type LegalDoc = keyof typeof LEGAL_DOCS;
export const activeVersion = (db: Db, doc: LegalDoc) => versionInForce(db, doc, LEGAL_DOCS[doc].version);
/** One record: who, which document version, which language, notice or agreement or withdrawal, for what, when. */
export function recordLegal(db: Db, userId: string, doc: string, version: string, lang: 'en' | 'mn', kind: 'notice_shown' | 'agreed' | 'withdrawn', purpose: string) {
  db.prepare('INSERT INTO legal_events (user_id, doc, version, lang, kind, purpose, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, doc, version, lang, kind, purpose.slice(0, 120), now());
}
/** At account creation: the terms are agreed only through the checkbox; a provider sign-up shows them as a notice. */
export function recordSignup(db: Db, userId: string, lang: 'en' | 'mn', via: 'checkbox') {
  recordLegal(db, userId, 'terms', activeVersion(db, 'terms'), lang, 'agreed', `sign-up: terms checkbox (${via})`);
  recordLegal(db, userId, 'privacy', activeVersion(db, 'privacy'), lang, 'notice_shown', `sign-up (${via})`);
}
/** Google/GitHub sign-up (phase 2.1): the provider's authorisation is not an acceptance of Tengvori's terms. The account
 *  is created with terms_required; every page leads to /welcome/terms until the person accepts there. */
export const TERMS_ALLOWED = /^\/(welcome\/terms|logout|lang|account\/delete|account\/delete-account|verify(\/resend)?)$/;
const SITE = 'https://tengvori.com';
export const TERMS_ROUTES: Route[] = [
  { method: 'GET', path: /^\/welcome\/terms$/, need: 'user', handler: (c) => {
    if (!c.user!.termsRequired) return redirect('/');
    const t = activeVersion(c.db, 'terms'), pv = activeVersion(c.db, 'privacy'); const p = c.lang === 'mn' ? '/mn' : '';
    const id = c.db.prepare('SELECT provider FROM identities WHERE user_id = ? ORDER BY created_at LIMIT 1').get(c.user!.id) as { provider: string } | undefined;
    if (!c.db.prepare(`SELECT 1 FROM legal_events WHERE user_id = ? AND doc = 'privacy' AND version = ? AND kind = 'notice_shown'`).get(c.user!.id, pv)) recordLegal(c.db, c.user!.id, 'privacy', pv, c.lang, 'notice_shown', 'first sign-in: terms page');
    const next = /^\/[\w/?=&.-]*$/.test(c.url.searchParams.get('next') ?? '') ? c.url.searchParams.get('next')! : '/';
    return html(page(c.l('Accept the terms', 'Нөхцөлийг зөвшөөрөх'), `<div class="narrow"><h1>${c.l('One step before you start.', 'Эхлэхээс өмнө нэг алхам.')}</h1>
<p class="lead">${c.l(`You signed in with ${id?.provider === 'github' ? 'GitHub' : 'Google'}. That confirms who you are; it is not an agreement to Tengvori's terms. Please read and accept them to use Tengvori Inspector.`, `Та ${id?.provider === 'github' ? 'GitHub' : 'Google'}-ээр нэвтэрлээ. Энэ нь таныг таниулдаг; Tengvori-ийн нөхцөлийг зөвшөөрсөн гэсэн үг биш. Tengvori Inspector-ийг ашиглахын тулд нөхцөлийг уншиж зөвшөөрнө үү.`)}</p>
${post('/welcome/terms', c.token, `<input type="hidden" name="next" value="${h(next)}"><input type="hidden" name="version" value="${h(t)}">
<label class="check"><input type="checkbox" name="agree" value="1" required> <span>${c.l(`I agree to the <a href="${SITE}${p}/terms/" target="_blank" rel="noopener">Terms of Service</a> (version ${h(t)}).`, `Би <a href="${SITE}${p}/terms/" target="_blank" rel="noopener">Үйлчилгээний нөхцөл</a>-ийг (хувилбар ${h(t)}) зөвшөөрч байна.`)}</span></label>
<p class="small muted">${c.l(`How we handle your data is described in the <a href="${SITE}${p}/privacy/" target="_blank" rel="noopener">Privacy notice</a> (version ${h(pv)}); it is information, not something you agree to. AI processing and product news are separate choices in Settings and are off until you turn them on.`, `Таны мэдээллийг хэрхэн ашиглахыг <a href="${SITE}${p}/privacy/" target="_blank" rel="noopener">Нууцлалын мэдэгдэл</a>-д (хувилбар ${h(pv)}) тайлбарласан; энэ нь мэдээлэл бөгөөд зөвшөөрөл биш. AI боловсруулалт, бүтээгдэхүүний мэдээ нь Тохиргоонд тусдаа сонголт бөгөөд та асаах хүртэл унтраалттай.`)}</p>
${button(c.l('Accept and continue', 'Зөвшөөрч үргэлжлүүлэх'))}`)}
<p class="small">${c.l('If you do not agree, you can', 'Хэрэв зөвшөөрөхгүй бол')} <a href="/account/delete">${c.l('delete this account', 'энэ бүртгэлийг устгах')}</a> ${c.l('or', 'эсвэл')} ${post('/logout', c.token, button(c.l('sign out', 'гарах'), 'btn small ghost'), 'inline')}.</p></div>`, c.nav('home')));
  } },
  { method: 'POST', path: /^\/welcome\/terms$/, need: 'user', handler: (c) => {
    if (first(c.form, 'agree') !== '1') throw new HttpError(400, c.l('Tick the box to accept the terms.', 'Нөхцөлийг зөвшөөрөх бол тэмдэглэнэ үү.'));
    const t = activeVersion(c.db, 'terms');
    // the version the person saw must be the version in force when they accept (it may change while the page is open)
    if (first(c.form, 'version') !== t) throw new HttpError(409, c.l('The terms changed while the page was open. Read the new version and accept again.', 'Хуудас нээлттэй байх хооронд нөхцөл өөрчлөгдсөн. Шинэ хувилбарыг уншаад дахин зөвшөөрнө үү.'));
    const ids = (c.db.prepare('SELECT provider, subject FROM identities WHERE user_id = ? ORDER BY created_at').all(c.user!.id) as { provider: string; subject: string }[]).map((x) => `${x.provider}:${x.subject}`).join(',');
    recordLegal(c.db, c.user!.id, 'terms', t, c.lang, 'agreed', `first sign-in: explicit acceptance (identity ${ids || 'none'})`.slice(0, 300));
    c.db.prepare('UPDATE users SET terms_required = 0 WHERE id = ?').run(c.user!.id);
    audit(c, null, 'legal.terms_accepted', t);
    const next = first(c.form, 'next'); return redirect(/^\/[\w/?=&.-]*$/.test(next) && !next.startsWith('//') ? next : '/');
  } },
];
/** Documents whose version in force this person has not yet seen or agreed to (a changed version after publication). */
export function pendingNotices(db: Db, userId: string): LegalDoc[] {
  return (Object.keys(LEGAL_DOCS) as LegalDoc[]).filter((d) => {
    const last = db.prepare('SELECT version FROM legal_events WHERE user_id = ? AND doc = ? AND kind IN (\'notice_shown\',\'agreed\') ORDER BY id DESC LIMIT 1').get(userId, d) as { version: string } | undefined;
    return !!last && last.version !== activeVersion(db, d);   // never for people with no record: no backfill, no invented notice
  });
}

const KINDS: Record<string, [string, string]> = { access: ['A copy of my personal data', 'Миний хувийн мэдээллийн хуулбар'], export: ['Export of a workspace', 'Ажлын орчны экспорт'], correction: ['Correct my data', 'Мэдээллээ засах'],
  deletion: ['Delete data we hold', 'Хадгалсан мэдээллийг устгах'], objection: ['Object to a use of my data', 'Мэдээллийн хэрэглээг эсэргүүцэх'], ai_withdrawal: ['Stop AI processing', 'AI боловсруулалтыг зогсоох'], other: ['Something else', 'Бусад'] };
const STATE: Record<string, [string, string, string]> = { received: ['Received', 'Хүлээн авсан', 'warn'], in_progress: ['In progress', 'Шийдвэрлэж байна', 'warn'], done: ['Done', 'Шийдвэрлэсэн', 'ok'], refused: ['Refused (reason given)', 'Татгалзсан (шалтгаантай)', 'muted'] };
const yes = (c: Ctx, on: boolean, en: [string, string], off: [string, string]) => `<span class="pill pill-${on ? 'ok' : 'muted'}">${h(on ? c.l(...en) : c.l(...off))}</span>`;

export function privacyTab(c: Ctx): string {
  const o = orgOf(c); const admin = atLeast(o.role, 'admin'); const uid = c.user!.id;
  const u = c.db.prepare('SELECT email, name, created_at, totp_secret, marketing_opt_in_at, pw_hash FROM users WHERE id = ?').get(uid) as { email: string; name: string; created_at: string; totp_secret: string | null; marketing_opt_in_at: string | null; pw_hash: string };
  const ids = c.db.prepare('SELECT provider FROM identities WHERE user_id = ?').all(uid) as { provider: string }[];
  const orgs = c.db.prepare('SELECT o.name, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ?').all(uid) as { name: string; role: string }[];
  const os = c.db.prepare('SELECT ai_consent_at, review_consent_at FROM org_settings WHERE org_id = ?').get(o.orgId) as { ai_consent_at: string | null; review_consent_at?: string | null } | undefined;
  const one = (q: string, ...a: string[]) => Number((c.db.prepare(q).get(...a) as { n: number }).n);
  const projects = c.db.prepare('SELECT id, name FROM projects WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at').all(o.orgId) as { id: string; name: string }[];
  const access = projects.map((p) => ({ p, ids: one('SELECT COUNT(*) n FROM test_identities WHERE project_id = ? AND revoked_at IS NULL AND secret_enc IS NOT NULL', p.id), key: one('SELECT COUNT(*) n FROM api_credentials WHERE project_id = ? AND revoked_at IS NULL AND secret_enc IS NOT NULL', p.id),
    gh: c.db.prepare('SELECT state FROM source_links WHERE project_id = ?').get(p.id) as { state: string } | undefined, docs: one(`SELECT COUNT(*) n FROM documents WHERE project_id = ? AND state != 'deleted'`, p.id) }));
  const sessions = c.db.prepare('SELECT created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC').all(uid) as { created_at: string; last_seen_at: string; expires_at: string }[];
  const records = c.db.prepare('SELECT doc, version, lang, kind, purpose, at FROM legal_events WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(uid) as { doc: string; version: string; lang: string; kind: string; purpose: string; at: string }[];
  const pending = pendingNotices(c.db, uid);
  const requests = c.db.prepare('SELECT id, kind, state, due_at, created_at, outcome FROM privacy_requests WHERE user_id = ? ORDER BY created_at DESC').all(uid) as { id: string; kind: string; state: string; due_at: string; created_at: string; outcome: string | null }[];
  const K: Record<string, [string, string]> = { notice_shown: ['Shown to you', 'Танд харуулсан'], agreed: ['You agreed', 'Та зөвшөөрсөн'], withdrawn: ['You withdrew', 'Та буцаасан'] };
  const docName = (d: string) => (d in LEGAL_DOCS ? c.l(LEGAL_DOCS[d as LegalDoc].en, LEGAL_DOCS[d as LegalDoc].mn) : d === 'marketing' ? c.l('Product news by email', 'Бүтээгдэхүүний мэдээ (имэйл)') : d);
  const upcoming = upcomingNotices(c.db);
  return `${upcoming.length ? `<section class="panel"><h2>${c.l('Coming policy changes', 'Удахгүй өөрчлөгдөх бодлого')}</h2>${upcoming.map((n) => `<p>${h(docName(n.doc))} ${h(n.version)} · ${c.l('applies from', 'хүчин төгөлдөр болох')} ${h(n.effective_at.slice(0, 10))}<br><span class="small">${h(c.lang === 'mn' ? n.summary_mn : n.summary_en)}</span></p>`).join('')}</section>` : ''}${pending.length ? `<section class="panel notice"><h2>${c.l('Updated policies', 'Шинэчлэгдсэн бодлого')}</h2>${pending.map((d) => `<div class="row between"><span>${h(docName(d))} · ${h(activeVersion(c.db, d))} · <a href="https://tengvori.com${c.lang === 'mn' ? '/mn' : ''}${LEGAL_DOCS[d].path}">${c.l('read', 'унших')}</a></span><span class="row">${post('/account/legal', c.token, `<input type="hidden" name="doc" value="${d}"><input type="hidden" name="kind" value="notice_shown">${button(c.l('I have read it', 'Уншсан'), 'btn small ghost')}`, 'inline')}${d === 'terms' ? post('/account/legal', c.token, `<input type="hidden" name="doc" value="${d}"><input type="hidden" name="kind" value="agreed">${button(c.l('I agree', 'Зөвшөөрч байна'), 'btn small')}`, 'inline') : ''}</span></div>`).join('')}</section>` : ''}
<section class="panel"><h2>${c.l('What we hold about you', 'Таны тухай бидний хадгалдаг мэдээлэл')}</h2><dl class="facts">
<dt>${c.l('Account', 'Бүртгэл')}</dt><dd>${h(u.name)} · ${h(u.email)} · ${c.l('since', 'үүсгэсэн')} ${h(when(u.created_at))}</dd>
<dt>${c.l('Sign-in', 'Нэвтрэлт')}</dt><dd>${[u.pw_hash !== '!' ? c.l('password (stored as a scrypt hash)', 'нууц үг (scrypt hash хэлбэрээр)') : '', ...ids.map((x) => x.provider === 'google' ? 'Google' : 'GitHub'), u.totp_secret ? c.l('two-step verification', 'хоёр шаттай баталгаажуулалт') : ''].filter(Boolean).map(h).join(' · ')}</dd>
<dt>${c.l('Workspaces', 'Ажлын орчин')}</dt><dd>${orgs.map((x) => `${h(x.name)} (${h(x.role)})`).join(', ')}</dd>
<dt>${c.l('Sign-in records', 'Нэвтрэлтийн бүртгэл')}</dt><dd>${c.l(`${sessions.length} active session(s); sessions end after 3 days without use and at most after 14 days. Failed sign-ins are counted per address for 15 minutes to stop guessing. The web server keeps access logs (IP address, time, page, browser) for 14 days.`, `${sessions.length} идэвхтэй нэвтрэлт; 3 хоног ашиглаагүй бол, дээд тал нь 14 хоногийн дараа дуусна. Буруу нэвтрэлтийг хаяг тус бүрээр 15 минут тоолж таамаглалыг зогсооно. Вэб сервер хандалтын log-ийг (IP хаяг, цаг, хуудас, хөтөч) 14 хоног хадгална.`)}</dd>
</dl></section>
<section class="panel"><h2>${c.l('This workspace', 'Энэ ажлын орчин')}</h2>
<div class="tbl-wrap"><table class="tbl"><tbody>
<tr><td>${c.l('AI processing', 'AI боловсруулалт')}</td><td>${yes(c, !!os?.ai_consent_at, ['Allowed', 'Зөвшөөрсөн'], ['Not allowed', 'Зөвшөөрөөгүй'])} <span class="muted small">${c.l('AI is also switched off for every workspace by Tengvori at present.', 'Одоогоор Tengvori бүх ажлын орчинд AI-г унтраасан.')}</span></td><td><a href="/account?tab=ai">${c.l('Change', 'Өөрчлөх')}</a></td></tr>
<tr><td>${c.l('Human reviewers from Tengvori', 'Tengvori-ийн хянагч')}</td><td>${yes(c, !!os?.review_consent_at, ['Allowed', 'Зөвшөөрсөн'], ['Not allowed', 'Зөвшөөрөөгүй'])}</td><td><a href="/account?tab=ai">${c.l('Change', 'Өөрчлөх')}</a></td></tr>
${access.map((x) => `<tr><td>${h(x.p.name)}</td><td class="small">${c.l(`${x.docs} document(s) · ${x.ids} test account(s) · ${x.key} API key(s) · GitHub: ${x.gh ? x.gh.state : 'not connected'}`, `${x.docs} баримт · ${x.ids} тест бүртгэл · ${x.key} API түлхүүр · GitHub: ${x.gh ? x.gh.state : 'холбоогүй'}`)}</td><td class="small"><a href="/p/${x.p.id}/access">${c.l('Test access', 'Тест эрх')}</a> · <a href="/p/${x.p.id}/requirements">${c.l('Documents', 'Баримт')}</a> · <a href="/p/${x.p.id}/source">GitHub</a> · <a href="/p/${x.p.id}/delete">${c.l('Delete project', 'Төсөл устгах')}</a></td></tr>`).join('')}
</tbody></table></div>
<div class="row wrapgap">${admin ? `<a class="btn ghost" href="/account/export">${c.l('Export workspace (JSON)', 'Ажлын орчин татах (JSON)')}</a>` : ''}<a class="btn ghost danger-t" href="/account/delete">${c.l('Delete workspace or account…', 'Ажлын орчин эсвэл бүртгэл устгах…')}</a></div>
<p class="muted small">${c.l('Deletion removes the data now and records a marker so that a restored backup is deleted again before use. Backups themselves expire: copies on this server after 14 days, encrypted off-site copies after 30 days. A workspace you share is not deleted when you delete your account; make another member an owner first.', 'Устгалт өгөгдлийг шууд устгаж, backup-аас сэргээвэл ашиглахаас өмнө дахин устгах тэмдэглэгээ үлдээнэ. Backup өөрөө хугацаатай: энэ сервер дээрх хуулбар 14 хоног, шифрлэсэн гадаад хуулбар 30 хоногийн дараа устна. Хамтын ажлын орчин таны бүртгэлийн хамт устахгүй; эхлээд өөр гишүүнийг эзэмшигч болгоно.')}</p></section>
<section class="panel"><h2>${c.l('How long things are kept', 'Хэр удаан хадгалах')}</h2><div class="tbl-wrap"><table class="tbl"><tbody>
<tr><td>${c.l('Screenshots and evidence', 'Дэлгэцийн зураг, нотолгоо')}</td><td>${c.l('30 days (free), 90 days (Delivery, Monitoring), 180 days (Contract), and within the plan\'s storage size', '30 хоног (үнэгүй), 90 хоног (Delivery, Monitoring), 180 хоног (Contract), багцын хадгалах багтаамжийн хүрээнд')}</td></tr>
<tr><td>${c.l('Reports', 'Тайлан')}</td><td>${c.l('Until you delete the project or workspace (they quote your requirement wording)', 'Төсөл эсвэл ажлын орчноо устгах хүртэл (шаардлагын тань үгийг иш татна)')}</td></tr>
<tr><td>${c.l('Uploaded documents and extracted text', 'Оруулсан баримт, задалсан текст')}</td><td>${c.l('Encrypted; deleted with the plan\'s retention or when you delete the document (its requirements in every approved version go with it)', 'Шифрлэгдсэн; багцын хугацаагаар эсвэл баримтаа устгахад устна (бүх батлагдсан хувилбар дахь шаардлагын хамт)')}</td></tr>
<tr><td>${c.l('Test-account passwords and API keys', 'Тест бүртгэлийн нууц үг, API түлхүүр')}</td><td>${c.l('Encrypted; erased after 30 days or when revoked; never shown again and never sent to AI', 'Шифрлэгдсэн; 30 хоногийн дараа эсвэл цуцлахад устна; дахин харуулахгүй, AI руу хэзээ ч илгээхгүй')}</td></tr>
<tr><td>${c.l('Email delivery log', 'Имэйлийн бүртгэл')}</td><td>${c.l('Recipient, kind and result; removed with the account', 'Хүлээн авагч, төрөл, үр дүн; бүртгэлийн хамт устна')}</td></tr>
</tbody></table></div></section>
<section class="panel"><div class="row between"><h2>${c.l('Product news by email', 'Бүтээгдэхүүний мэдээ (имэйл)')}</h2>${yes(c, !!u.marketing_opt_in_at, ['On', 'Асаалттай'], ['Off', 'Унтраалттай'])}</div><p class="muted small">${c.l('Optional and off unless you turn it on. Account and inspection emails are separate and not affected. Tengvori sends no product news at present.', 'Сонголттой бөгөөд та асаахгүй бол унтраалттай. Бүртгэл, шалгалтын имэйл тусдаа, нөлөөлөхгүй. Одоогоор Tengvori бүтээгдэхүүний мэдээ илгээдэггүй.')}</p>${post('/account/marketing', c.token, `<input type="hidden" name="on" value="${u.marketing_opt_in_at ? '0' : '1'}">${button(u.marketing_opt_in_at ? c.l('Turn off', 'Унтраах') : c.l('Turn on', 'Асаах'), 'btn small ghost')}`)}</section>
<section class="panel"><h2>${c.l('Your policy records', 'Таны бодлогын бүртгэл')}</h2>${records.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${records.map((r) => `<tr><td>${h(docName(r.doc))}</td><td>${h(r.version)} · ${h(r.lang.toUpperCase())}</td><td>${h(c.l(...(K[r.kind] ?? [r.kind, r.kind])))}</td><td class="muted small">${h(r.purpose)} · ${h(when(r.at))}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${c.l('No records: your account was created before these records were kept. Nothing is filled in after the fact.', 'Бүртгэл алга: таны бүртгэл эдгээр бүртгэлийг хөтлөхөөс өмнө үүссэн. Хойноос нь юу ч нөхөж бичихгүй.')}</p>`}</section>
<section class="panel"><h2>${c.l('Ask us about your data', 'Мэдээллийнхээ талаар хүсэлт гаргах')}</h2><p class="muted small">${c.l('We answer within 30 days. Many requests you can do yourself above, at once.', 'Бид 30 хоногийн дотор хариулна. Ихэнхийг та дээрх хэсгээс шууд өөрөө хийж болно.')}</p>
${requests.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${requests.map((r) => `<tr><td>${h(c.l(...(KINDS[r.kind] ?? [r.kind, r.kind])))}</td><td><span class="pill pill-${STATE[r.state]![2]}">${h(c.l(STATE[r.state]![0], STATE[r.state]![1]))}</span></td><td class="muted small">${c.l('due', 'хугацаа')} ${h(when(r.due_at))}${r.outcome ? ` · ${h(r.outcome)}` : ''}</td><td>${privacyHistoryHtml(c.db, r.id)}</td></tr>`).join('')}</tbody></table></div>` : ''}
${post('/account/privacy-request', c.token, `<label class="field"><span>${c.l('Request', 'Хүсэлт')}</span><select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${h(c.l(...v))}</option>`).join('')}</select></label><label class="field"><span>${c.l('Details (optional, no passwords)', 'Дэлгэрэнгүй (заавал биш, нууц үг бүү бичээрэй)')}</span><textarea name="details" maxlength="1000" rows="3"></textarea></label>${button(c.l('Send request', 'Хүсэлт илгээх'), 'btn')}`)}</section>`;
}

/** Founder panel: privacy requests and their due dates. */
export function privacyAdmin(c: Ctx): string {
  const rows = c.db.prepare(`SELECT r.id, r.kind, r.state, r.details, r.due_at, r.created_at, r.outcome, u.email FROM privacy_requests r LEFT JOIN users u ON u.id = r.user_id ORDER BY CASE r.state WHEN 'done' THEN 2 WHEN 'refused' THEN 2 ELSE 1 END, r.due_at`).all() as { id: string; kind: string; state: string; details: string; due_at: string; created_at: string; outcome: string | null; email: string | null }[];
  return `<section class="card"><h2>Privacy requests</h2>${rows.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${rows.map((r) => `<tr><td>${h(r.email ?? '(deleted account)')}</td><td>${h(r.kind)}<div class="muted small">${h(r.details.slice(0, 200))}</div></td><td>${h(r.state)}${r.state !== 'done' && r.state !== 'refused' && Date.parse(r.due_at) < Date.now() ? ' <span class="pill pill-bad">overdue</span>' : ''}<div class="muted small">due ${h(when(r.due_at))}</div></td><td>${post(`/admin/privacy/${r.id}`, c.token, `<select name="state">${Object.keys(STATE).map((s) => `<option${s === r.state ? ' selected' : ''}>${s}</option>`).join('')}</select><input name="outcome" maxlength="200" placeholder="outcome or reason" value="${h(r.outcome ?? '')}">${button('Save', 'btn small')}`, 'inline')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">None.</p>'}<p class="muted small">Workflow: docs/legal/PRIVACY_REQUEST_WORKFLOW.md</p></section>`;
}

export const PRIVACY_ROUTES: Route[] = [
  { method: 'POST', path: /^\/account\/legal$/, need: 'user', handler: (c) => {
    const doc = first(c.form, 'doc') as LegalDoc; const kind = first(c.form, 'kind');
    if (!(doc in LEGAL_DOCS) || !['notice_shown', 'agreed'].includes(kind)) throw new HttpError(400, 'Unknown document.');
    recordLegal(c.db, c.user!.id, doc, activeVersion(c.db, doc), c.lang, kind as 'notice_shown' | 'agreed', kind === 'agreed' ? 'updated version: "I agree"' : 'updated version: "I have read it"');
    return redirect('/account?tab=data');
  } },
  { method: 'POST', path: /^\/account\/marketing$/, need: 'user', handler: (c) => {
    const on = first(c.form, 'on') === '1';
    c.db.prepare('UPDATE users SET marketing_opt_in_at = ? WHERE id = ?').run(on ? now() : null, c.user!.id);
    recordLegal(c.db, c.user!.id, 'marketing', 'v1', c.lang, on ? 'agreed' : 'withdrawn', 'settings toggle');
    return redirect('/account?tab=data&m=saved');
  } },
  { method: 'POST', path: /^\/account\/privacy-request$/, need: 'user', handler: (c) => {
    const kind = first(c.form, 'kind'); if (!(kind in KINDS)) throw new HttpError(400, c.l('Choose a request.', 'Хүсэлтээ сонгоно уу.'));
    const open = Number((c.db.prepare(`SELECT COUNT(*) n FROM privacy_requests WHERE user_id = ? AND state IN ('received','in_progress')`).get(c.user!.id) as { n: number }).n);
    if (open >= 5) throw new HttpError(429, c.l('You already have five open requests. We answer each within 30 days.', 'Танд аль хэдийн нээлттэй таван хүсэлт байна. Тус бүрд 30 хоногийн дотор хариулна.'));
    const id = newId(); const { orgId } = orgOf(c);
    c.db.prepare(`INSERT INTO privacy_requests (id, user_id, org_id, kind, details, state, due_at, created_at) VALUES (?, ?, ?, ?, ?, 'received', ?, ?)`).run(id, c.user!.id, orgId, kind, first(c.form, 'details').trim().slice(0, 1000), new Date(Date.now() + 30 * 864e5).toISOString(), now());
    recordRequestEvent(c.db, 'privacy_request_events', id, 'received', '', c.user!.id);
    audit(c, orgId, 'privacy.request', `${id} ${kind}`);
    return redirect('/account?tab=data&m=saved');
  } },
];
export const PRIVACY_ADMIN_ROUTES: Route[] = [];
