// Customer workspace shell (product-experience directive §2, §10): 246px sidebar with the workspace, the customer
// navigation in two groups and the current plan; 64px header with breadcrumb, help and the primary action; a drawer
// on narrow screens. Platform administration is a separate area and is never mixed into customer navigation.
import { h, type Html } from './views.js';

/** One consistent outline icon set (24px grid, 1.6 stroke), drawn inline so the CSP needs no external images. */
const P: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  key: 'M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2M14.5 9.5 21 16v3h-3v-2h-2v-2h-2l-1.2-1.2',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  card: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M7 15h4',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21a2 2 0 0 1 2-2h13v2H6',
  plus: 'M12 5v14M5 12h14',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z',
  alert: 'M12 9v4M12 17h.01M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  check: 'M5 12.5 10 17l9-10',
  menu: 'M4 6h16M4 12h16M4 18h16',
  x: 'M6 6l12 12M18 6 6 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.4M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  github: 'M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3',
  lock: 'M6 11V8a6 6 0 1 1 12 0v3M5 11h14v10H5z',
};
export const icon = (name: keyof typeof P | string, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] ?? P.file}"/></svg>`;

export interface ShellInfo {
  workspace: string;
  /** current plan for the sidebar card: real entitlement data, never an invented renewal */
  plan: { name: string; state: 'free' | 'active' | 'past_due' | 'cancelled'; line: string; meter: number | null };
  role: string;
}
export interface ShellNav { lang: 'en' | 'mn'; here?: string; path?: string; csrf?: string; user: { name: string; email: string; verified: boolean; admin?: boolean }; shell?: ShellInfo; crumb?: string; project?: { id: string; name: string; tab: string } }

const LOGO = '<img class="logo-light" src="/static/logo-light.svg" alt="Tengvori" width="118" height="30"><img class="logo-dark" src="/static/logo-dark.svg" alt="Tengvori" width="118" height="30">';
const STATE: Record<ShellInfo['plan']['state'], [string, string, string]> = { free: ['Free', 'Үнэгүй', 'muted'], active: ['Active', 'Идэвхтэй', 'ok'], past_due: ['Payment due', 'Төлбөр хүлээгдэж байна', 'warn'], cancelled: ['Ends soon', 'Удахгүй дуусна', 'warn'] };

export function shell(title: string, body: Html, nav: ShellNav, flash?: string | null, banner = ''): Html {
  const mn = nav.lang === 'mn', l = (en: string, m: string) => (mn ? m : en);
  const item = (href: string, key: string, ic: string, label: string) => `<a class="navitem" href="${href}"${nav.here === key ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
  const s = nav.shell, initial = (x: string) => h((x.trim()[0] ?? 'T').toUpperCase());
  const st = s ? STATE[s.plan.state] : null;
  const to = mn ? 'en' : 'mn';
  const side = `<aside class="sb" id="sidebar" aria-label="${l('Workspace navigation', 'Ажлын орчны цэс')}">
<div class="sb-top"><a class="sb-logo" href="/">${LOGO}</a><button class="sb-close" type="button" data-menu-close aria-label="${l('Close menu', 'Цэс хаах')}">${icon('x')}</button></div>
${s ? `<div class="ws"><span class="ws-badge">${initial(s.workspace)}</span><span class="ws-text"><strong>${h(s.workspace)}</strong><small>${h(l(s.role === 'owner' ? 'Workspace owner' : 'Workspace member', s.role === 'owner' ? 'Эзэмшигч' : 'Гишүүн'))}</small></span></div>` : ''}
<button class="kbar" type="button" data-kbar aria-keyshortcuts="Control+K">${icon('scan')}<span>${l('Search', 'Хайх')}</span><span class="kbd">Ctrl K</span></button>
<p class="sb-group">${l('Workspace', 'Ажлын орчин')}</p>
<nav class="sb-nav">${item('/', 'home', 'home', l('Overview', 'Тойм'))}${item('/projects', 'projects', 'folder', l('Projects', 'Төслүүд'))}${item('/new', 'new', 'scan', l('New inspection', 'Шинэ шалгалт'))}${item('/inspections', 'inspections', 'file', l('Inspections & reports', 'Шалгалт, тайлан'))}${item('/monitoring', 'monitoring', 'activity', l('Monitoring', 'Тогтмол хяналт'))}${item('/developer', 'developer', 'key', l('Developer access', 'Хөгжүүлэгчийн хандалт'))}</nav>
<p class="sb-group">${l('Account', 'Бүртгэл')}</p>
<nav class="sb-nav">${item('/usage', 'usage', 'chart', l('Usage & credits', 'Хэрэглээ, кредит'))}${item('/billing', 'billing', 'card', l('Billing', 'Төлбөр'))}${item('/account', 'account', 'settings', l('Settings', 'Тохиргоо'))}<a class="navitem" href="https://tengvori.com/docs/">${icon('book')}<span>${l('Help & docs', 'Тусламж, баримт')}</span></a>${nav.user.admin ? item('/admin', 'admin', 'shield', l('Platform admin', 'Платформын удирдлага')) : ''}</nav>
${s && st ? `<div class="sb-plan"><div class="row between"><strong>${h(s.plan.name)}</strong><span class="pill pill-${st[2]}">${h(mn ? st[1] : st[0])}</span></div><p>${h(s.plan.line)}</p>${s.plan.meter !== null ? `<progress class="meter" max="100" value="${Math.round(Math.max(0, Math.min(100, s.plan.meter)))}">${Math.round(s.plan.meter)}%</progress>` : ''}<a href="/billing">${l('Manage plan', 'Багц удирдах')} →</a></div>` : ''}
<div class="sb-user"><span class="avatar">${initial(nav.user.name)}</span><span class="sb-user-text"><strong>${h(nav.user.name)}</strong><small>${h(nav.user.email)}</small></span>
<details class="sb-menu"><summary aria-label="${l('Account menu', 'Бүртгэлийн цэс')}">⋯</summary><div class="sb-menu-pop"><a href="/account">${icon('settings')}${l('Settings', 'Тохиргоо')}</a><a href="/lang?to=${to}&amp;next=${encodeURIComponent(nav.path ?? '/')}" hreflang="${to}">${icon('globe')}${to === 'mn' ? 'Монгол' : 'English'}</a><form method="post" action="/logout"><input type="hidden" name="_csrf" value="${h(nav.csrf ?? '')}"><button type="submit">${icon('logout')}${l('Sign out', 'Гарах')}</button></form></div></details></div>
</aside>`;
  const head = `<header class="hd"><button class="hd-menu" type="button" data-menu-open aria-controls="sidebar" aria-label="${l('Open menu', 'Цэс нээх')}">${icon('menu')}</button>
<nav class="crumb" aria-label="${l('Breadcrumb', 'Байршил')}">${s ? `<span class="crumb-ws">${h(s.workspace)}</span><span class="crumb-ws" aria-hidden="true">/</span>` : ''}<strong>${h(nav.crumb ?? title)}</strong></nav>
<div class="hd-actions"><a class="hd-link" href="https://tengvori.com/docs/">${icon('book')}<span>${l('Help', 'Тусламж')}</span></a>${nav.here === 'home' || nav.here === 'new' || nav.here === 'usage' ? '' : `<a class="btn btn-dark" href="/new">${icon('plus')}<span>${l('New inspection', 'Шинэ шалгалт')}</span></a>`}<a class="avatar avatar-link" href="/account" aria-label="${l('Account settings', 'Бүртгэлийн тохиргоо')}">${initial(nav.user.name)}</a></div></header>`;
  return `<div class="app2"><a class="skip" href="#main">${l('Skip to content', 'Агуулга руу шилжих')}</a>${side}<div class="sb-scrim" data-menu-close></div><div class="pane">${head}
${nav.user.verified ? '' : `<p class="notice">${l('Confirm your email address to start inspections. We sent you a link.', 'Шалгалт эхлүүлэхийн тулд имэйл хаягаа баталгаажуулна уу. Бид танд холбоос илгээсэн.')}</p>`}${banner}
<main id="main" class="wrap">${nav.project ? projectTabs(nav.project, l) : ''}${flash ? `<p class="flash" role="status">${h(flash)}</p>` : ''}${body}</main></div></div>`;
}

// project detail pages share one tab bar (product-experience §6); wizard steps and reports keep their own frame
export const PROJECT_TAB_PATH = /^\/p\/([\w-]{16})(?:\/(requirements|access|monitoring|source|api|delete))?$/;
const PROJECT_TABS: [string, string, string, string][] = [['overview', '', 'Overview', 'Тойм'], ['requirements', '/requirements', 'Requirements', 'Шаардлага'], ['coverage', '/coverage', 'Coverage', 'Хамрах хүрээ'], ['checks', '/checks', 'Checks', 'Шалгалт'], ['access', '/access', 'Test access', 'Туршилтын эрх'], ['monitoring', '/monitoring', 'Monitoring', 'Хяналт'], ['source', '/source', 'Source code', 'Эх код'], ['api', '/api', 'API', 'API'], ['delete', '/delete', 'Settings', 'Тохиргоо']];
function projectTabs(p: { id: string; name: string; tab: string }, l: (en: string, mn: string) => string): Html {
  return `<nav class="tabs ptabs" aria-label="${l('Project sections', 'Төслийн хэсэг')}">${PROJECT_TABS.map(([k, sfx, en, mn]) => `<a href="/p/${p.id}${sfx}"${k === p.tab ? ' aria-current="page"' : ''}>${h(l(en, mn))}</a>`).join('')}</nav>`;
}
