// Buyer application views: white-first layout (§19), one focal action per screen, plain language, English or
// Mongolian. No inline scripts or styles (CSP); behaviour lives in /static/app.js and is optional.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_TEXT, type Lang } from './i18n.js';
import { shell, type ShellInfo } from './shell.js';

export const h = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export type Html = string;

export interface Nav { user?: { name: string; email: string; verified: boolean; admin?: boolean; theme?: 'system' | 'light' | 'dark' }; csrf?: string; here?: string; refresh?: number; lang?: Lang; path?: string; shell?: ShellInfo; crumb?: string; project?: { id: string; name: string; tab: string } }

const LOGO = '<img class="logo-light" src="/static/logo-light.svg" alt="Tengvori" width="120" height="31"><img class="logo-dark" src="/static/logo-dark.svg" alt="Tengvori" width="120" height="31">';
// static files are cached for an hour; the content hash in the URL makes a deploy take effect at once
const STATIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'static');
const V = (() => { try { return createHash('sha256').update(readFileSync(join(STATIC_DIR, 'app.css'))).update(readFileSync(join(STATIC_DIR, 'app.js'))).update(readFileSync(join(STATIC_DIR, 'palette.js'))).digest('hex').slice(0, 10); } catch { return '0'; } })();
export const head = (title: string, lang: Lang, refresh?: number, theme?: string) => `<!doctype html><html lang="${lang}"${theme === 'light' || theme === 'dark' ? ` data-theme="${theme}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)} · Tengvori</title><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light dark">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<link rel="stylesheet" href="/static/app.css?v=${V}"><link rel="preload" href="/static/geist-latin.woff2" as="font" type="font/woff2" crossorigin>${lang === 'mn' ? '<link rel="preload" href="/static/geist-cyrillic.woff2" as="font" type="font/woff2" crossorigin>' : ''}<link rel="icon" href="/static/favicon.svg" type="image/svg+xml"><script src="/static/app.js?v=${V}" defer></script><script src="/static/palette.js?v=${V}" defer></script></head>`;
export const csrf = (t?: string) => (t ? `<input type="hidden" name="_csrf" value="${h(t)}">` : '');
const switcher = (nav: Nav) => { const to = nav.lang === 'mn' ? 'en' : 'mn'; return `<a class="langswitch" href="/lang?to=${to}&amp;next=${encodeURIComponent(nav.path ?? '/')}" hreflang="${to}">${to === 'mn' ? 'Монгол' : 'English'}</a>`; };

export function page(title: string, body: Html, nav: Nav = {}, flash?: string | null): string {
  const mn = nav.lang === 'mn'; const lang: Lang = mn ? 'mn' : 'en';
  if (!nav.user) return `${head(title, lang, nav.refresh)}<body class="plain"><header class="ptop"><a href="https://tengvori.com/${mn ? 'mn/' : ''}">${LOGO}</a>${switcher(nav)}</header><main id="main" class="pmain">${flash ? `<p class="flash" role="status">${h(flash)}</p>` : ''}${body}</main></body></html>`;
  return `${head(title, lang, nav.refresh, nav.user.theme)}<body class="app">${shell(title, body, { ...nav, lang, user: nav.user }, flash)}</body></html>`;
}

export const field = (label: string, name: string, o: { type?: string; value?: string; hint?: string; required?: boolean; auto?: string; placeholder?: string; max?: number } = {}) =>
  `<label class="field"><span>${h(label)}</span><input name="${name}" type="${o.type ?? 'text'}"${o.value ? ` value="${h(o.value)}"` : ''}${o.required ? ' required' : ''}${o.auto ? ` autocomplete="${o.auto}"` : ''}${o.placeholder ? ` placeholder="${h(o.placeholder)}"` : ''} maxlength="${o.max ?? 300}">${o.hint ? `<small>${h(o.hint)}</small>` : ''}</label>`;
export const post = (action: string, token: string | undefined, inner: Html, cls = '', id = '') => `<form method="post" action="${h(action)}"${cls ? ` class="${cls}"` : ''}${id ? ` id="${h(id)}"` : ''}>${csrf(token)}${inner}</form>`;
export const button = (label: string, cls = 'btn') => `<button class="${cls}" type="submit">${h(label)}</button>`;
export const badge = (state: string, lang: Lang = 'en') => `<span class="b b-${state === 'completed' ? 'ok' : state === 'failed' || state === 'cancelled' ? 'bad' : 'warn'}">${h(STATE_TEXT[state]?.[lang] ?? state)}</span>`;
export const when = (iso: string | null) => (iso ? `${h(iso.slice(0, 16).replace('T', ' '))} UTC` : '—');
const ERROR_MN: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Not allowed\.?$/, () => 'Зөвшөөрөгдөхгүй.'],
  [/^Confirm permission first\.?$/, () => 'Эхлээд зөвшөөрлөө баталгаажуулна уу.'],
  [/^Permission expired\. Confirm it again\.$/, () => 'Зөвшөөрлийн хугацаа дууссан. Дахин баталгаажуулна уу.'],
  [/^Your role cannot start inspections\.$/, () => 'Таны эрх шалгалт эхлүүлэх боломжгүй.'],
  [/^Confirm your email address first\.$/, () => 'Эхлээд имэйл хаягаа баталгаажуулна уу.'],
  [/^There is no such (\w+)( waiting for a decision)?\.$/, () => 'Ийм зүйл олдсонгүй.'],
  [/^Checks of your requirements, signed-in pages, APIs and source code need an inspection credit or a plan\./, () => 'Шаардлага, нэвтэрсэн хуудас, API, эх кодын шалгалтад шалгалтын кредит эсвэл багц хэрэгтэй. Эрт хандалтын үед pilot хэрэглэгчдэд нээлттэй: hello@tengvori.com руу бичнэ үү.'],
  [/^The last inspection credit was just used by another inspection\.$/, () => 'Сүүлийн шалгалтын кредитийг өөр шалгалт дөнгөж ашиглалаа.'],
  [/^This month's (\d+) inspections are used\./, (m) => `Энэ сарын ${m[1]} шалгалт дууссан. Тэдгээрийн дахин шалгалт багтсан хэвээр.`],
  [/^An inspection of this project is already running\./, () => 'Энэ төслийн шалгалт аль хэдийн явагдаж байна. Дуусахыг хүлээнэ үү.'],
  [/^An inspection is already running in this workspace/, () => 'Энэ workspace-д шалгалт аль хэдийн явагдаж байна (таны багц нэг удаад нэгийг ажиллуулна). Дуусахыг хүлээнэ үү.'],
  [/^Two inspections are already running in this workspace\./, () => 'Энэ workspace-д хоёр шалгалт аль хэдийн явагдаж байна. Нэг нь дуусахыг хүлээнэ үү.'],
  [/^Your plan reads up to (\d+) contract document\(s\) per project\./, (m) => `Таны багц нэг төсөлд ${m[1]} хүртэлх гэрээний баримт уншина. Эхлээд өмнөх хувилбарыг устгах, эсвэл илүү баримттай багц сонгоно уу.`],
  [/^Upload a PDF, Word \(\.docx\) or plain-text file\.$/, () => 'PDF, Word (.docx) эсвэл энгийн текст файл оруулна уу.'],
  [/^The file is larger than 10 MB\.$/, () => 'Файл 10 MB-аас том байна.'],
  [/^Choose a day and an hour\.$/, () => 'Гараг, цагаа сонгоно уу.'],
  [/^Choose a time zone from the list/, () => 'Жагсаалтаас цагийн бүс сонгоно уу, жишээ нь Asia/Ulaanbaatar.'],
  [/^Choose a comparison\.$/, () => 'Харьцуулалтаа сонгоно уу.'],
  [/^Unknown time zone\.$/, () => 'Тодорхойгүй цагийн бүс.'],
  [/^Not a valid address\.$/, () => 'Хаяг буруу байна.'],
  [/^The API address must use https\.$/, () => 'API хаяг https ашиглах ёстой.'],
  [/^Choose a file\.$/, () => 'Файл сонгоно уу.'],
  [/^Paste the API description\.$/, () => 'API тодорхойлолтоо буулгана уу.'],
  [/^The API description changed\. Reload the page\.$/, () => 'API тодорхойлолт өөрчлөгдсөн. Хуудсаа дахин ачаална уу.'],
  [/^The API runs on (\S+), a different address than (\S+)\./, (m) => `API нь ${m[1]} хаяг дээр ажилладаг, ${m[2]}-аас өөр. Шалгахын тулд тэр хаягийг шалгах эрхтэйгээ баталгаажуулна уу.`],
  [/^Enter a commit id such as 3f2c1ab\.$/, () => 'Commit-ийн дугаар оруулна уу, жишээ нь 3f2c1ab.'],
  [/^Connect GitHub first\.$/, () => 'Эхлээд GitHub-ээ холбоно уу.'],
];
/** Mongolian wording of an error message written in English (known messages only; others are shown as written). */
export const errorMn = (t: string) => { for (const [re, f] of ERROR_MN) { const m = t.match(re); if (m) return f(m); } return t; };
export const errorPage = (status: number, text: string, nav: Nav) => { const mn = nav.lang === 'mn'; text = mn ? errorMn(text) : text; return page(mn ? 'Алдаа' : 'Error', `<h1>${status === 404 ? (mn ? 'Олдсонгүй' : 'Not found') : status === 403 ? (mn ? 'Зөвшөөрөгдөхгүй' : 'Not allowed') : (mn ? 'Алдаа гарлаа' : 'Something went wrong')}</h1><p class="lead">${h(text)}</p><p><a class="btn ghost" href="/">${mn ? 'Тойм руу буцах' : 'Back to overview'}</a></p>`, nav); };
