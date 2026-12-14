// Team (product-experience §2): workspace admins invite people by email with a role; the link is single-use, 7 days,
// for that address only (the person must be signed in with it, confirmed); roles change and members are removed by
// admins, never the owner; a person in several workspaces switches between them.
import { revoke } from './retention.js';
import { randomBytes } from 'node:crypto';
import { newId, now } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, field, h, page, post, when } from './views.js';
import { atLeast, sha256, type Role } from './auth.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { audit, orgOf, type Ctx, type Route } from './app.js';

const INVITABLE: Role[] = ['viewer', 'reviewer', 'admin'];
const ROLE_TEXT: Record<Role, [string, string, string, string]> = {
  viewer: ['Viewer', 'Харагч', 'Sees projects and reports.', 'Төсөл, тайлан харна.'],
  reviewer: ['Reviewer', 'Хянагч', 'Adds software, approves requirements and runs inspections.', 'Програм нэмж, шаардлага баталж, шалгалт ажиллуулна.'],
  admin: ['Admin', 'Админ', 'Also invites people, buys plans and deletes projects.', 'Мөн хүн урьж, багц худалдан авч, төсөл устгана.'],
  owner: ['Owner', 'Эзэмшигч', 'Also deletes the workspace.', 'Мөн ажлын орчныг устгана.'],
};
const roleName = (c: Ctx, r: Role) => c.l(ROLE_TEXT[r][0], ROLE_TEXT[r][1]);

/** The «Team» tab of Settings. */
export function teamTab(c: Ctx): string {
  const o = orgOf(c); const admin = atLeast(o.role, 'admin');
  const members = c.db.prepare('SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.created_at').all(o.orgId) as { id: string; name: string; email: string; role: Role; created_at: string }[];
  const pending = c.db.prepare('SELECT id, email, role, expires_at FROM invites WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC').all(o.orgId, now()) as { id: string; email: string; role: Role; expires_at: string }[];
  const mine = c.db.prepare('SELECT o.id, o.name, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY m.created_at').all(c.user!.id) as { id: string; name: string; role: Role }[];
  const roleSelect = (name: string, cur: Role) => `<select name="${name}" aria-label="${c.l('Role', 'Эрх')}">${INVITABLE.map((r) => `<option value="${r}"${r === cur ? ' selected' : ''}>${h(roleName(c, r))}</option>`).join('')}</select>`;
  const row = (m: (typeof members)[number]) => `<div class="rowi"><span class="avatar">${h((m.name[0] ?? '?').toUpperCase())}</span><div class="grow"><strong>${h(m.name)}${m.id === c.user!.id ? ` <span class="muted small">(${c.l('you', 'та')})</span>` : ''}</strong><small>${h(m.email)} · ${h(roleName(c, m.role))}</small></div>${admin && m.role !== 'owner' && m.id !== c.user!.id ? `${post(`/team/${m.id}/role`, c.token, `${roleSelect('role', m.role)} ${button(c.l('Change', 'Солих'), 'btn ghost small')}`, 'inline')}${post(`/team/${m.id}/remove`, c.token, button(c.l('Remove', 'Хасах'), 'btn ghost small danger-t'), 'inline')}` : ''}</div>`;
  return `<section class="panel"><h2>${c.l('Members', 'Гишүүд')}</h2><div class="rows">${members.map(row).join('')}</div></section>
${admin ? `<section class="panel"><h2>${c.l('Invite someone', 'Хүн урих')}</h2><p class="muted small">${c.l('They get an email with a link that works once, for 7 days, and only for that address.', 'Тэд зөвхөн тухайн хаягт, 7 хоног, нэг удаа ажиллах холбоостой имэйл авна.')}</p>
${post('/team/invite', c.token, `${field(c.l('Email address', 'Имэйл хаяг'), 'email', { type: 'email', required: true, max: 254, placeholder: 'name@company.com' })}<label class="field"><span>${c.l('Role', 'Эрх')}</span>${roleSelect('role', 'reviewer')}</label><ul class="muted small">${INVITABLE.map((r) => `<li><strong>${h(roleName(c, r))}</strong>: ${h(c.l(ROLE_TEXT[r][2], ROLE_TEXT[r][3]))}</li>`).join('')}</ul>${button(c.l('Send invitation', 'Урилга илгээх'), 'btn btn-dark')}`)}
${pending.length ? `<h3>${c.l('Waiting to accept', 'Хүлээн авахыг хүлээж буй')}</h3><div class="rows">${pending.map((i) => `<div class="rowi"><div class="grow"><strong>${h(i.email)}</strong><small>${h(roleName(c, i.role))} · ${c.l('expires', 'дуусах')} ${when(i.expires_at)}</small></div>${post(`/team/invites/${i.id}/revoke`, c.token, button(c.l('Cancel', 'Цуцлах'), 'btn ghost small'), 'inline')}</div>`).join('')}</div>` : ''}</section>` : `<p class="muted small">${c.l('Only workspace admins can invite people.', 'Зөвхөн ажлын орчны админ хүн урина.')}</p>`}
${mine.length > 1 ? `<section class="panel"><h2>${c.l('Your workspaces', 'Таны ажлын орчнууд')}</h2><div class="rows">${mine.map((w) => `<div class="rowi"><div class="grow"><strong>${h(w.name)}</strong><small>${h(roleName(c, w.role))}</small></div>${w.id === o.orgId ? `<span class="pill pill-ok">${c.l('Current', 'Одоогийн')}</span>` : post('/workspace/switch', c.token, `<input type="hidden" name="org" value="${h(w.id)}">${button(c.l('Switch', 'Шилжих'), 'btn ghost small')}`, 'inline')}</div>`).join('')}</div></section>` : ''}`;
}

const target = (c: Ctx, uid: string) => {
  const o = orgOf(c); if (!atLeast(o.role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can change the team.', 'Зөвхөн админ багийг өөрчилнө.'));
  if (uid === c.user!.id) throw new HttpError(400, c.l('You cannot change your own role here.', 'Өөрийн эрхийг энд өөрчлөх боломжгүй.'));
  const m = c.db.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?').get(o.orgId, uid) as { role: Role } | undefined;
  if (!m) throw new HttpError(404, 'There is no such member.');
  if (m.role === 'owner') throw new HttpError(403, c.l('The owner cannot be changed or removed.', 'Эзэмшигчийг өөрчлөх, хасах боломжгүй.'));
  return o;
};

export const TEAM_ROUTES: Route[] = [
  { method: 'POST', path: /^\/team\/invite$/, need: 'user', handler: async (c) => {
    const o = orgOf(c); if (!atLeast(o.role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can invite people.', 'Зөвхөн админ хүн урина.'));
    const email = first(c.form, 'email').trim().toLowerCase(), role = first(c.form, 'role') as Role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, c.l('Enter a valid email address.', 'Зөв имэйл хаяг оруулна уу.'));
    if (!INVITABLE.includes(role)) throw new HttpError(400, 'Choose a role.');
    if (c.db.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND u.email = ?').get(o.orgId, email)) throw new HttpError(409, c.l('This person is already a member.', 'Энэ хүн аль хэдийн гишүүн.'));
    if ((c.db.prepare('SELECT COUNT(*) n FROM invites WHERE org_id = ? AND created_at > ?').get(o.orgId, new Date(Date.now() - 86400e3).toISOString()) as { n: number }).n >= 20) throw new HttpError(429, c.l('Too many invitations today.', 'Өнөөдөр хэт олон урилга илгээсэн.'));
    // a new invitation to the same address replaces the earlier one
    for (const x of c.db.prepare('SELECT id FROM invites WHERE org_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL').all(o.orgId, email) as { id: string }[]) revoke(c.db, c.cfg, 'invite', x.id, c.user!.id);
    const t = randomBytes(32).toString('base64url');
    c.db.prepare('INSERT INTO invites (id, token_hash, org_id, email, role, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(newId(), sha256(t), o.orgId, email, role, c.user!.id, now(), new Date(Date.now() + 7 * 86400e3).toISOString());
    const ws = (c.db.prepare('SELECT name FROM orgs WHERE id = ?').get(o.orgId) as { name: string }).name;
    if (c.cfg.mailer) await deliver(c.db, c.cfg.mailer, branded({ kind: 'invite', to: email, subject: `${c.user!.name} invited you to ${ws} on Tengvori`, preheader: 'Join the workspace to see its inspections.',
      heading: `Join ${ws}.`, paragraphs: [`${c.user!.name} (${c.user!.email}) invited you as ${ROLE_TEXT[role][0].toLowerCase()}: ${ROLE_TEXT[role][2]}`, 'Sign in or create an account with this email address, then open the link. It works once, for 7 days.'],
      cta: { label: 'Join the workspace', url: `${c.cfg.baseUrl}/invite#${t}` }, note: "If you didn't expect this, ignore this email.", footer: 'Account notification' }));
    audit(c, o.orgId, 'team.invited', role);   // the invitee's address stays out of the activity log (phase 2)
    return redirect('/account?tab=team&m=invited');
  } },
  { method: 'POST', path: /^\/team\/invites\/([\w-]{16})\/revoke$/, need: 'user', handler: (c) => {
    const o = orgOf(c); if (!atLeast(o.role, 'admin')) throw new HttpError(403, 'Not allowed.');
    if (c.db.prepare('SELECT 1 FROM invites WHERE id = ? AND org_id = ? AND accepted_at IS NULL').get(c.params[0]!, o.orgId)) revoke(c.db, c.cfg, 'invite', c.params[0]!, c.user!.id);
    audit(c, o.orgId, 'team.invite_revoked', c.params[0]!); return redirect('/account?tab=team&m=saved');
  } },
  { method: 'POST', path: /^\/team\/([\w-]{16})\/role$/, need: 'user', handler: (c) => {
    const o = target(c, c.params[0]!); const role = first(c.form, 'role') as Role; if (!INVITABLE.includes(role)) throw new HttpError(400, 'Choose a role.');
    c.db.prepare('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?').run(role, o.orgId, c.params[0]!);
    audit(c, o.orgId, 'team.role_changed', `${c.params[0]} ${role}`); return redirect('/account?tab=team&m=saved');
  } },
  { method: 'POST', path: /^\/team\/([\w-]{16})\/remove$/, need: 'user', handler: (c) => {
    const o = target(c, c.params[0]!);
    revoke(c.db, c.cfg, 'membership', `${o.orgId}:${c.params[0]!}`, c.user!.id);
    c.db.prepare('UPDATE users SET current_org_id = NULL WHERE id = ? AND current_org_id = ?').run(c.params[0]!, o.orgId);
    audit(c, o.orgId, 'team.removed', c.params[0]!); return redirect('/account?tab=team&m=saved');
  } },
  { method: 'POST', path: /^\/workspace\/switch$/, need: 'user', handler: (c) => {
    const org = first(c.form, 'org'); if (!c.db.prepare('SELECT 1 FROM memberships WHERE org_id = ? AND user_id = ?').get(org, c.user!.id)) throw new HttpError(404, 'There is no such workspace.');
    c.db.prepare('UPDATE users SET current_org_id = ? WHERE id = ?').run(org, c.user!.id); return redirect('/');
  } },
  // accepting: the token stays in the URL fragment (never in logs); the person must be signed in with the invited address
  { method: 'GET', path: /^\/invite$/, need: 'public', handler: (c) => html(page(c.l('Join a workspace', 'Ажлын орчинд нэгдэх'), `<div class="auth"><h1>${c.l('Join the workspace.', 'Ажлын орчинд нэгдэх.')}</h1>${c.user
    ? `<p class="lead">${c.l(`You are signed in as ${h(c.user.email)}. The invitation must be for this address.`, `Та ${h(c.user.email)} хаягаар нэвтэрсэн байна. Урилга энэ хаягт ирсэн байх ёстой.`)}</p>${post('/invite', c.token, `<input type="hidden" name="t" value="" data-from-hash>${button(c.l('Join', 'Нэгдэх'), 'btn btn-dark wide')}`)}`
    : `<p class="lead">${c.l('Sign in, or create an account, with the address the invitation was sent to. Then open the link in the email again.', 'Урилга ирсэн хаягаараа нэвтэрч эсвэл бүртгүүлээд, имэйл дэх холбоосыг дахин нээнэ үү.')}</p><p><a class="btn btn-dark" href="/login">${c.l('Sign in', 'Нэвтрэх')}</a> <a class="btn ghost" href="/signup">${c.l('Create an account', 'Бүртгүүлэх')}</a></p>`}</div>`, c.nav(), c.msg)) },
  { method: 'POST', path: /^\/invite$/, need: 'user', handler: (c) => {
    const t = first(c.form, 't'); const inv = /^[\w-]{43}$/.test(t) ? c.db.prepare('SELECT id, org_id, email, role, expires_at, accepted_at, revoked_at FROM invites WHERE token_hash = ?').get(sha256(t)) as { id: string; org_id: string; email: string; role: Role; expires_at: string; accepted_at: string | null; revoked_at: string | null } | undefined : undefined;
    if (!inv || inv.accepted_at || inv.revoked_at || inv.expires_at <= now()) throw new HttpError(400, c.l('This invitation is no longer valid. Ask for a new one.', 'Энэ урилга хүчингүй болсон. Шинээр хүснэ үү.'));
    if (inv.email !== c.user!.email.toLowerCase()) throw new HttpError(403, c.l('This invitation is for another email address. Sign in with that address.', 'Энэ урилга өөр имэйл хаягт ирсэн. Тэр хаягаар нэвтэрнэ үү.'));
    if (!c.user!.verified) throw new HttpError(403, c.l('Confirm your email address first, then open the link again.', 'Эхлээд имэйл хаягаа баталгаажуулаад холбоосыг дахин нээнэ үү.'));
    c.db.prepare('UPDATE invites SET accepted_at = ? WHERE id = ?').run(now(), inv.id);
    c.db.prepare('INSERT OR IGNORE INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(inv.org_id, c.user!.id, inv.role, now());
    c.db.prepare('UPDATE users SET current_org_id = ? WHERE id = ?').run(inv.org_id, c.user!.id);
    audit(c, inv.org_id, 'team.joined', inv.role); return redirect('/?m=joined');
  } },
];
