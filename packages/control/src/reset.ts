// Forgotten password: request a link by email, then choose a new password. The answer is the same whether or not an
// account exists (no account discovery), requests are rate-limited, the link is single-use for one hour and carries
// its token in the URL fragment (never sent to servers or logs), and every session ends when the password changes.
import { revoke } from './retention.js';
import { endAllSessions, hashPassword, issueEmailToken, LIMITS, noteFailure, passwordProblem, peekEmailToken, recentFailures, consumeEmailToken } from './auth.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, field, post } from './views.js';
import { deliver } from './mail.js';
import { branded } from './mailtpl.js';
import { audit, clientIp, type Ctx, type Route } from './app.js';
import { authPage } from './authui.js';

const back = (c: Ctx) => `<p class="alt"><a href="/login">← ${c.l('Back to sign in', 'Нэвтрэх рүү буцах')}</a></p>`;

export const RESET_ROUTES: Route[] = [
  { method: 'GET', path: /^\/forgot$/, need: 'public', handler: (c) => html(authPage(c, c.l('Reset your password', 'Нууц үг сэргээх'), c.l('Forgot your password?', 'Нууц үгээ мартсан уу?'), c.l("Enter your email and we'll send a link to choose a new one.", 'Имэйлээ оруулбал шинэ нууц үг сонгох холбоос илгээнэ.'),
    post('/forgot', c.token, `${field(c.l('Email address', 'Имэйл хаяг'), 'email', { type: 'email', required: true, auto: 'username', max: 254, placeholder: 'you@example.com' })}${button(c.l('Send reset link', 'Сэргээх холбоос илгээх'), 'btn btn-dark wide')}`), back(c), '/', false)) },
  { method: 'POST', path: /^\/forgot$/, need: 'public', handler: async (c) => {
    const email = first(c.form, 'email').trim().toLowerCase(), ip = clientIp(c.req);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, c.l('Enter a valid email address.', 'Зөв имэйл хаяг оруулна уу.'));
    if (recentFailures(c.db, 'reset:' + email) >= 3 || recentFailures(c.db, 'resetip:' + ip) >= LIMITS.perIp) throw new HttpError(429, c.l('Too many requests. Try again in 15 minutes.', 'Хэт олон хүсэлт. 15 минутын дараа дахин оролдоно уу.'));
    noteFailure(c.db, 'reset:' + email); noteFailure(c.db, 'resetip:' + ip);
    const u = c.db.prepare('SELECT id, locale FROM users WHERE email = ?').get(email) as { id: string; locale: string } | undefined;
    if (u && c.cfg.mailer) {
      const t = issueEmailToken(c.db, u.id, email, 'reset'), mn = u.locale === 'mn';
      await deliver(c.db, c.cfg.mailer, branded({ kind: 'reset', to: email, subject: mn ? 'Tengvori нууц үг сэргээх' : 'Reset your Tengvori password', preheader: mn ? 'Шинэ нууц үг сонгох холбоос.' : 'A link to choose a new password.',
        heading: mn ? 'Шинэ нууц үг сонгоно уу.' : 'Choose a new password.', paragraphs: [mn ? 'Энэ холбоос нэг удаа, 1 цагийн турш ажиллана. Нууц үг солигдоход бүх төхөөрөмжөөс гарна.' : 'This link works once, for one hour. Changing the password signs you out everywhere.'],
        cta: { label: mn ? 'Нууц үг сонгох' : 'Choose a new password', url: `${c.cfg.baseUrl}/reset#${t}` }, note: mn ? 'Хэрэв та хүсээгүй бол энэ имэйлийг үл тоомсорлоно уу; нууц үг өөрчлөгдөхгүй.' : "If you didn't ask for this, ignore this email; your password stays the same.", footer: 'Account notification' }));
      audit(c, null, 'password.reset.requested', '');
    }
    // the same answer whether or not the address has an account
    return redirect('/forgot/sent');
  } },
  { method: 'GET', path: /^\/forgot\/sent$/, need: 'public', handler: (c) => html(authPage(c, c.l('Check your email', 'Имэйлээ шалгана уу'), c.l('Check your email.', 'Имэйлээ шалгана уу.'), c.l('If an account uses that address, a link to choose a new password is on its way. It works once, for one hour.', 'Хэрэв энэ хаягаар бүртгэл байгаа бол шинэ нууц үг сонгох холбоос илгээгдлээ. Нэг удаа, 1 цагийн турш ажиллана.'), '', back(c), '/', false)) },
  { method: 'GET', path: /^\/reset$/, need: 'public', handler: (c) => html(authPage(c, c.l('Choose a new password', 'Шинэ нууц үг'), c.l('Choose a new password.', 'Шинэ нууц үг сонгоно уу.'), c.l('At least 10 characters. You will be signed out on every device.', 'Дор хаяж 10 тэмдэгт. Бүх төхөөрөмжөөс гарна.'),
    post('/reset', c.token, `<input type="hidden" name="t" value="" data-from-hash>${field(c.l('New password', 'Шинэ нууц үг'), 'password', { type: 'password', required: true, auto: 'new-password', max: 200 })}${button(c.l('Save new password', 'Шинэ нууц үг хадгалах'), 'btn btn-dark wide')}`), back(c), '/', false)) },
  { method: 'POST', path: /^\/reset$/, need: 'public', handler: async (c) => {
    const t = first(c.form, 't'), pw = first(c.form, 'password');
    const who = peekEmailToken(c.db, t, 'reset');
    if (!who) throw new HttpError(400, c.l('This link is no longer valid. Request a new one.', 'Энэ холбоос хүчингүй болсон. Шинээр хүснэ үү.'));
    const problem = passwordProblem(pw, who.email); if (problem) throw new HttpError(400, problem);
    // only now is the token used up: a weak password leaves the link usable for a second try within the hour
    const uid = consumeEmailToken(c.db, t, 'reset'); if (!uid) throw new HttpError(400, c.l('This link is no longer valid. Request a new one.', 'Энэ холбоос хүчингүй болсон. Шинээр хүснэ үү.'));
    c.db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(await hashPassword(pw), uid);
    revoke(c.db, c.cfg, 'sessions', uid, uid);
    c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (NULL, ?, ?, ?, ?)').run(uid, 'password.reset', '', new Date().toISOString());
    return redirect('/login?m=reset');
  } },
];
