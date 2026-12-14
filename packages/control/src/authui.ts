// Sign-in and sign-up in the split layout of the experience reference (product-experience §8): a dark product panel
// and the form. Google and GitHub buttons are live only when that provider is really configured; otherwise they say
// so (no simulated login). The panel's checklist is labelled as an example.
import { h, head, type Html } from './views.js';
import { icon } from './shell.js';
import { configured } from './oauth.js';
import type { Ctx } from './app.js';

const G = '<svg class="ic" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.5z"/><path fill="#34A853" d="M12 23.5c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3A11.5 11.5 0 0 0 12 23.5z"/><path fill="#FBBC05" d="M5.6 14.2a6.9 6.9 0 0 1 0-4.4v-3H1.8a11.5 11.5 0 0 0 0 10.4z"/><path fill="#EA4335" d="M12 5.1c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11.5 11.5 0 0 0 1.8 6.8l3.8 3c.9-2.8 3.4-4.7 6.4-4.7z"/></svg>';

export function authPage(c: Ctx, title: string, heading: string, sub: string, form: Html, alt: Html, next = '/', providers = true): string {
  const o = c.cfg.oauth;
  const btn = (p: 'google' | 'github', label: string, ic: string) => configured(o, p)
    ? `<a class="btn oauth" href="/auth/${p}/start?next=${encodeURIComponent(next)}">${ic}<span>${label}</span></a>`
    : `<span class="btn oauth is-off" aria-disabled="true" title="${h(c.l('Not set up yet', 'Хараахан тохируулаагүй'))}">${ic}<span>${label}</span></span>`;
  const anyOff = !configured(o, 'google') || !configured(o, 'github');
  const row = (t: string, en: string, mn: string, tone: string) => `<div class="row between"><span>${h(t)}</span><span class="pill pill-${tone}">${h(c.l(en, mn))}</span></div>`;
  const to = c.lang === 'mn' ? 'en' : 'mn';
  return `${head(title, c.lang)}<body class="authbody"><div class="split">
<aside class="split-l" aria-hidden="false"><a class="split-logo" href="https://tengvori.com/"><img src="/static/logo-dark.svg" alt="Tengvori" width="130" height="33"></a>
<div class="split-copy"><p class="eyebrow-l">${c.l('Software acceptance', 'Програм хүлээн авалт')}</p><h2>${c.l('Your software.<br>Your evidence.', 'Таны програм.<br>Таны нотолгоо.')}</h2><p>${c.l('Understand what your developer delivered, before you make the acceptance decision.', 'Хүлээн авах шийдвэр гаргахаасаа өмнө хөгжүүлэгч юу хүлээлгэн өгснийг ойлго.')}</p>
<div class="split-card"><div class="row between"><strong>${c.l('Delivery checklist', 'Хүлээн авалтын жагсаалт')}</strong><span class="pill pill-muted">${c.l('Example', 'Жишээ')}</span></div>${row(c.l('Booking confirmation', 'Захиалгын баталгаажуулалт'), 'Verified', 'Баталгаажсан', 'ok')}${row(c.l('Payment recovery', 'Төлбөр сэргээх'), 'Not tested', 'Шалгаагүй', 'warn')}${row(c.l('Role permissions', 'Эрхийн тохиргоо'), 'Needs fixes', 'Засвар хэрэгтэй', 'bad')}</div></div>
<p class="split-foot">${c.l('Illustrative example, not a real inspection.', 'Жишээ харагдац, бодит шалгалт биш.')}</p></aside>
<main class="split-r" id="main"><div class="split-top"><a href="https://tengvori.com/">← ${c.l('Back to website', 'Вэбсайт руу буцах')}</a><a href="/lang?to=${to}&amp;next=${encodeURIComponent(c.url.pathname + c.url.search)}" hreflang="${to}">${to === 'mn' ? 'Монгол' : 'English'}</a></div>
<div class="split-form"><h1>${heading}</h1><p class="muted">${sub}</p>${c.msg ? `<p class="flash" role="status">${h(c.msg)}</p>` : ''}
${providers ? `<div class="oauths">${btn('google', c.l('Continue with Google', 'Google-ээр үргэлжлүүлэх'), G)}${btn('github', c.l('Continue with GitHub', 'GitHub-аар үргэлжлүүлэх'), icon('github'))}</div>
${anyOff ? `<p class="muted small">${c.l('Google and GitHub sign-in open once they are set up for Tengvori. Email works now.', 'Google, GitHub-ээр нэвтрэх нь Tengvori-д тохируулагдсаны дараа нээгдэнэ. Имэйлээр одоо нэвтэрч болно.')}</p>` : ''}
<div class="or"><span>${c.l('or with email', 'эсвэл имэйлээр')}</span></div>` : ''}${form}${alt}</div></main></div></body></html>`;
}
