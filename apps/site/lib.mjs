// Shared layout for tengvori.com: head metadata, the premium header with its product mega-menu, breadcrumbs,
// the footer sitemap and the closing call to action. Every public route is a real page with its own URL,
// title, description and canonical link; main navigation never points at a homepage anchor.
export const SITE = 'https://tengvori.com', APP = 'https://app.tengvori.com';
export const HELLO = 'hello@tengvori.com', SECURITY = 'security@tengvori.com';
export const VER = '0.6.2';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const I = {
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  repeat: '<path d="M17 2.5 20.5 6 17 9.5"/><path d="M3.5 11.5V10a4 4 0 0 1 4-4h13M7 21.5 3.5 18 7 14.5"/><path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
  doc: '<path d="M7 3.5h7l4 4v13H7z"/><path d="M14 3.5v4h4M9.5 12h5M9.5 15.5h5"/>', code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>',
  key: '<circle cx="8" cy="15" r="3.5"/><path d="m10.5 12.5 8-8M15.5 7.5l2 2M13.5 9.5l1.5 1.5"/>', shield: '<path d="M12 3 4.5 6v5.5c0 4.5 3.1 8 7.5 9.5 4.4-1.5 7.5-5 7.5-9.5V6z"/>',
  send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>', user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-4 3.8-6 7-6s6 2 7 6"/>', plug: '<path d="M9 2.5v5M15 2.5v5M6.5 7.5h11v4a5.5 5.5 0 0 1-11 0zM12 17v4.5"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9z"/><path d="M10 18.5a2 2 0 0 0 4 0"/>',
  bolt: '<path d="M13 2.5 5.5 13.5H11l-1 8 8.5-11H13z"/>', scale: '<path d="M12 4v16M7 8h10M5 8l-2.5 6h5zM19 8l-2.5 6h5z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', list: '<path d="M8.5 7h11M8.5 12h11M8.5 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>',
};
export const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${I[n] ?? I.check}</svg>`;

// ── navigation ──────────────────────────────────────────────────────────────
// Each entry: [path, label, description, icon]. Paths are language-prefixed at render time.
export const NAV = {
  en: {
    product: ['Product', '/product/', [
      ['/product/ai-inspector/', 'AI Inspector', 'Understand how your software works.', 'bolt'],
      ['/product/contract-verification/', 'Contract verification', 'Verify what was promised.', 'doc'],
      ['/product/source-review/', 'Source review', 'Understand implementation risks.', 'code'],
      ['/product/api-testing/', 'API testing', 'Check the behaviour behind the screens.', 'plug'],
      ['/product/monitoring/', 'Business monitoring', 'Detect changes after delivery.', 'bell'],
    ]],
    solutions: ['Solutions', '/solutions/', [
      ['/solutions/business-owners/', 'Business owners', 'You paid for software and need proof.', 'user'],
      ['/solutions/startups/', 'Startups', 'Accept an outsourced build with evidence.', 'bolt'],
      ['/solutions/software-buyers/', 'Software buyers', 'Compare what you were sold with what runs.', 'scale'],
    ]],
    resources: ['Resources', '/developers/', [
      ['/example-report/', 'Example report', 'A full inspection, end to end.', 'eye'],
      ['/docs/', 'Developer documentation', 'API, imports and limits.', 'code'],
      ['/security/', 'Security and privacy', 'Access, isolation and evidence.', 'shield'],
      ['/changelog/', 'Changelog', 'What shipped, and when.', 'list'],
      ['/contact/', 'Help and contact', 'Talk to the people who built it.', 'send'],
    ]],
    how: ['How it works', '/how-it-works/'], pricing: ['Pricing', '/pricing/'],
    signIn: 'Sign in', cta: 'Start a free check', menu: 'Menu', close: 'Close', home: 'Home', report: 'Sample report',
  },
  mn: {
    product: ['Бүтээгдэхүүн', '/product/', [
      ['/product/ai-inspector/', 'AI Inspector', 'Програм чинь хэрхэн ажилладгийг ойлгоно.', 'bolt'],
      ['/product/contract-verification/', 'Гэрээний шалгалт', 'Амласан зүйлийг нотолно.', 'doc'],
      ['/product/source-review/', 'Эх кодын хяналт', 'Хэрэгжүүлэлтийн эрсдэлийг харна.', 'code'],
      ['/product/api-testing/', 'API шалгалт', 'Дэлгэцийн ард ажиллагааг шалгана.', 'plug'],
      ['/product/monitoring/', 'Бизнес хяналт', 'Хүлээлгэн өгсний дараах өөрчлөлтийг олно.', 'bell'],
    ]],
    solutions: ['Шийдэл', '/solutions/', [
      ['/solutions/business-owners/', 'Бизнес эзэд', 'Төлсөн програмдаа нотолгоо хэрэгтэй.', 'user'],
      ['/solutions/startups/', 'Стартапууд', 'Гадны багийн ажлыг нотолгоотой хүлээн ав.', 'bolt'],
      ['/solutions/software-buyers/', 'Програм худалдан авагчид', 'Зарсан зүйл, ажиллаж буй зүйлийг тулга.', 'scale'],
    ]],
    resources: ['Нөөц', '/developers/', [
      ['/example-report/', 'Жишээ тайлан', 'Бүрэн шалгалт эхнээс нь эцэс хүртэл.', 'eye'],
      ['/docs/', 'Хөгжүүлэгчийн баримт', 'API, импорт, хязгаарууд.', 'code'],
      ['/security/', 'Аюулгүй байдал, нууцлал', 'Хандалт, тусгаарлалт, нотолгоо.', 'shield'],
      ['/changelog/', 'Шинэчлэлт', 'Юу, хэзээ гарсан.', 'list'],
      ['/contact/', 'Тусламж, холбоо барих', 'Бүтээсэн хүмүүстэй нь ярь.', 'send'],
    ]],
    how: ['Хэрхэн ажилладаг', '/how-it-works/'], pricing: ['Үнэ', '/pricing/'],
    signIn: 'Нэвтрэх', cta: 'Үнэгүй шалгах', menu: 'Цэс', close: 'Хаах', home: 'Нүүр', report: 'Жишээ тайлан',
  },
};

// The documentation lives at one URL for both languages.
const langPath = (href, p) => (/^(https?:|mailto:)/.test(href) ? href : `${p}${href}`);

function mega(n, p, id) {
  const [label, root, items] = n;
  return `<div class="mg" data-menu>
<button type="button" class="mg-b" aria-expanded="false" aria-controls="${id}" data-menu-button>${esc(label)}<svg class="caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
<div class="mg-p" id="${id}" hidden data-menu-panel><div class="mg-in">
${items.map(([href, t, d, ic]) => `<a class="mg-i" href="${langPath(href, p)}"><span class="mg-ic">${icon(ic)}</span><span><strong>${esc(t)}</strong><small>${esc(d)}</small></span></a>`).join('')}
</div><div class="mg-f"><a href="${langPath(root, p)}">${esc(label)} →</a></div></div></div>`;
}

function header(lang, { alt, switchTo, dark }) {
  const n = NAV[lang], p = lang === 'mn' ? '/mn' : '';
  return `<header class="top${dark ? ' dark' : ''}"><div class="wrap top-in">
<a class="logo" href="${p}/"><img class="ll" src="/assets/logo-light.svg" alt="Tengvori" width="117" height="30"><img class="ld" src="/assets/logo-dark.svg" alt="Tengvori" width="117" height="30"></a>
<nav class="nav" aria-label="Main">
${mega([n.product[0], n.product[1], [...n.product[2], ...n.solutions[2]]], p, 'm-product')}
<a href="${p}${n.how[1]}">${esc(n.how[0])}</a>
<a href="${p}/example-report/">${esc(n.report)}</a>
<a href="${p}${n.pricing[1]}">${esc(n.pricing[0])}</a>
${mega(n.resources, p, 'm-resources')}
</nav>
<div class="top-end">
<a class="top-in-link lang" href="${alt ?? switchTo[0]}" hreflang="${lang === 'mn' ? 'en' : 'mn'}">${switchTo[1]}</a>
<a class="top-in-link" href="${APP}/login">${esc(n.signIn)}</a>
<a class="btn small" href="${APP}/signup">${esc(n.cta)}</a>
<button type="button" class="burger" aria-expanded="false" aria-controls="mobile-nav" data-burger><span></span><span></span><span class="sr">${esc(n.menu)}</span></button>
</div></div>
<div class="mnav" id="mobile-nav" hidden data-mobile>
<div class="wrap mnav-in">
${[n.product, n.solutions, n.resources].map(([label, root, items]) => `<details class="mnav-g"><summary>${esc(label)}<svg class="caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></summary><div>${items.map(([href, t, d]) => `<a href="${langPath(href, p)}"><strong>${esc(t)}</strong><small>${esc(d)}</small></a>`).join('')}<a class="mnav-all" href="${langPath(root, p)}">${esc(label)} →</a></div></details>`).join('')}
<a class="mnav-l" href="${p}${n.how[1]}">${esc(n.how[0])}</a>
<a class="mnav-l" href="${p}/example-report/">${esc(n.report)}</a>
<a class="mnav-l" href="${p}${n.pricing[1]}">${esc(n.pricing[0])}</a>
<a class="mnav-l" href="${alt ?? switchTo[0]}" hreflang="${lang === 'mn' ? 'en' : 'mn'}">${switchTo[1]}</a>
<div class="mnav-cta"><a class="btn" href="${APP}/signup">${esc(n.cta)}</a><a class="btn ghost" href="${APP}/login">${esc(n.signIn)}</a></div>
</div></div></header>`;
}

const FOOT = {
  en: {
    cols: [
      ['Product', [['/product/', 'Overview'], ['/product/ai-inspector/', 'AI Inspector'], ['/product/contract-verification/', 'Contract verification'], ['/product/source-review/', 'Source review'], ['/product/api-testing/', 'API testing'], ['/product/monitoring/', 'Monitoring']]],
      ['Solutions', [['/solutions/business-owners/', 'Business owners'], ['/solutions/startups/', 'Startups'], ['/solutions/software-buyers/', 'Software buyers'], ['/how-it-works/', 'How it works'], ['/pricing/', 'Pricing'], ['/example-report/', 'Example report']]],
      ['Developers', [['/developers/', 'Developer access'], ['/docs/', 'Documentation'], ['/docs/test-access/', 'Test access'], ['/docs/api/', 'API description'], ['/security/', 'Security'], ['/changelog/', 'Changelog']]],
      ['Company', [['/about/', 'About'], ['/contact/', 'Contact'], ['/privacy/', 'Privacy'], ['/terms/', 'Terms'], ['/refund/', 'Refunds'], ['/acceptable-use/', 'Acceptable use'], ['/subprocessors/', 'Subprocessors'], ['/legal/', 'Legal center']]],
    ],
    fine: 'Inspections cover the selected scope and available evidence. They do not guarantee security, legal compliance or complete software quality.',
  },
  mn: {
    cols: [
      ['Бүтээгдэхүүн', [['/product/', 'Тойм'], ['/product/ai-inspector/', 'AI Inspector'], ['/product/contract-verification/', 'Гэрээний шалгалт'], ['/product/source-review/', 'Эх кодын хяналт'], ['/product/api-testing/', 'API шалгалт'], ['/product/monitoring/', 'Хяналт']]],
      ['Шийдэл', [['/solutions/business-owners/', 'Бизнес эзэд'], ['/solutions/startups/', 'Стартапууд'], ['/solutions/software-buyers/', 'Худалдан авагчид'], ['/how-it-works/', 'Хэрхэн ажилладаг'], ['/pricing/', 'Үнэ'], ['/example-report/', 'Жишээ тайлан']]],
      ['Хөгжүүлэгчид', [['/developers/', 'Хөгжүүлэгчийн хандалт'], ['/docs/', 'Баримт бичиг'], ['/docs/test-access/', 'Тест хандалт'], ['/docs/api/', 'API тодорхойлолт'], ['/security/', 'Аюулгүй байдал'], ['/changelog/', 'Шинэчлэлт']]],
      ['Компани', [['/about/', 'Бидний тухай'], ['/contact/', 'Холбоо барих'], ['/privacy/', 'Нууцлал'], ['/terms/', 'Үйлчилгээний нөхцөл'], ['/refund/', 'Буцаалт'], ['/acceptable-use/', 'Зохистой хэрэглээ'], ['/subprocessors/', 'Дэд боловсруулагчид'], ['/legal/', 'Хууль эрх зүйн төв']]],
    ],
    fine: 'Шалгалт нь сонгосон хүрээ болон боломжтой нотолгоог хамарна. Аюулгүй байдал, хуулийн нийцэл, програмын бүрэн чанарыг баталгаажуулахгүй.',
  },
};

function footer(lang, { alt, switchTo }) {
  const f = FOOT[lang], p = lang === 'mn' ? '/mn' : '';
  return `<footer class="foot"><div class="wrap">
<div class="foot-top">
<div class="foot-brand"><a class="logo" href="${p}/"><img src="/assets/logo-dark.svg" alt="Tengvori" width="109" height="28"></a>
<p class="fine">${lang === 'mn' ? 'Програм хангамжийн хүлээн авалтыг нотолгоонд тулгуурлан шалгана.' : 'Evidence-based acceptance for the software you commissioned.'}</p>
<p class="fine"><a href="mailto:${HELLO}">${HELLO}</a> · <a href="mailto:${SECURITY}">${SECURITY}</a></p></div>
${f.cols.map(([h, links]) => `<nav class="foot-col" aria-label="${esc(h)}"><h2>${esc(h)}</h2>${links.map(([href, l]) => `<a href="${langPath(href, p)}">${esc(l)}</a>`).join('')}</nav>`).join('')}
</div>
<div class="foot-row"><p class="fine">© 2026 Tengvori · Ulaanbaatar, Mongolia</p><p class="fine"><a href="${alt ?? switchTo[0]}" hreflang="${lang === 'mn' ? 'en' : 'mn'}">${switchTo[1]}</a></p></div>
<p class="fine">${esc(f.fine)}</p></div></footer>`;
}

export function crumbs(lang, trail) {
  if (!trail?.length) return '';
  const p = lang === 'mn' ? '/mn' : '', home = NAV[lang].home;
  const items = [[`${p}/`, home], ...trail];
  const html = items.map(([href, label], i) => (i === items.length - 1
    ? `<li aria-current="page">${esc(label)}</li>`
    : `<li><a href="${href}">${esc(label)}</a></li>`)).join('');
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([href, label], i) => ({ '@type': 'ListItem', position: i + 1, name: label, item: SITE + href })) };
  return `<nav class="crumbs" aria-label="Breadcrumb"><div class="wrap"><ol>${html}</ol></div></nav><script type="application/ld+json">${JSON.stringify(ld)}</script>`;
}

/** One public page: metadata, header, breadcrumbs, body, footer. */
export function page(lang, { url, title, description, body, noindex, alt, trail, og, dark, crumbsInHead }) {
  const switchTo = lang === 'mn' ? ['/', 'English'] : ['/mn/', 'Монгол'];
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${SITE + url}">${noindex ? '<meta name="robots" content="noindex">' : ''}${alt ? `<link rel="alternate" hreflang="${lang === 'mn' ? 'en' : 'mn'}" href="${SITE + alt}"><link rel="alternate" hreflang="x-default" href="${SITE}${lang === 'mn' ? alt : url}">` : ''}
<meta name="theme-color" content="#FFFFFF"><meta property="og:site_name" content="Tengvori"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${SITE + url}"><meta property="og:type" content="website"><meta property="og:image" content="${SITE}/assets/${og ?? 'og-default'}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/icon-180.png">
<link rel="preload" href="/assets/geist.woff2" as="font" type="font/woff2" crossorigin>${lang === 'mn' ? '<link rel="preload" href="/assets/inter-cyrillic.woff2" as="font" type="font/woff2" crossorigin>' : ''}<link rel="stylesheet" href="/assets/site.css?v=${VER}"></head>
<body><a class="skip" href="#main">${lang === 'mn' ? 'Агуулга руу шилжих' : 'Skip to content'}</a>
${header(lang, { alt, switchTo, dark })}
${crumbsInHead ? '' : crumbs(lang, trail)}
<main id="main">${body}</main>
${footer(lang, { alt, switchTo })}
<script src="/assets/nav.js?v=${VER}" defer></script></body></html>`;
}

// ── section helpers shared by the content pages ─────────────────────────────
/** Page head. `family` picks a composition: product (real screen bleeding off the canvas), doc (ruled editorial),
 *  pricing (compact, straight into the comparison), how (dark stage), solution (one large statement), trust. */
export const heroSection = (lang, { eyebrow, h1, lede, ctas = [], note, viz, family = 'doc', trail }) => `<section class="ph ph--${family}"><div class="wrap">${trail ? crumbs(lang, trail).replace(/<div class="wrap">|<\/div>(?=<\/nav>)/g, '') : ''}<div class="ph-in${viz ? '' : ' solo'}">
<div class="ph-copy">${eyebrow ? `<p class="pill"><span class="dot" aria-hidden="true"></span>${esc(eyebrow)}</p>` : ''}
<h1>${esc(h1)}</h1><p class="lede">${esc(lede)}</p>
${ctas.length ? `<div class="ctas">${ctas.map(([href, label, ghost]) => `<a class="btn${ghost ? ' ghost' : ''}" href="${href}">${esc(label)}</a>`).join('')}</div>` : ''}
${note ? `<p class="micro">${esc(note)}</p>` : ''}</div>
${viz ? `<div class="ph-viz">${viz}</div>` : ''}</div></div></section>`;

export const sec = (inner, { alt, id } = {}) => `<section class="sec${alt ? ' alt' : ''}"${id ? ` id="${id}"` : ''}><div class="wrap">${inner}</div></section>`;
export const head = (h2, p) => `<div class="head"><h2>${esc(h2)}</h2>${p ? `<p>${esc(p)}</p>` : ''}</div>`;
export const cards = (items, cls = 'cards3') => `<div class="${cls}">${items.map(([ic, h, d]) => `<article class="card plain reveal">${ic ? icon(ic) : ''}<h3>${esc(h)}</h3><p>${esc(d)}</p></article>`).join('')}</div>`;
export const ticks = (items) => `<ul class="ticks">${items.map((x) => `<li>${icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul>`;
export const limits = (lang, items) => `<div class="limitbox"><h3>${lang === 'mn' ? 'Энэ хуудсан дээрх хязгаарлалт' : 'Limits of this capability'}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
export const faqBlock = (lang, items) => `<div class="faq">${items.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>${`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) })}</script>`}`;
export const band = (lang, { h, p, cta, href, cta2, href2 }) => `<section class="sec"><div class="wrap"><div class="band reveal"><h2>${esc(h)}</h2><p>${esc(p)}</p><div class="ctas center"><a class="btn" href="${href}">${esc(cta)}</a>${cta2 ? `<a class="btn ghost" href="${href2}">${esc(cta2)}</a>` : ''}</div></div></div></section>`;
export const related = (lang, links) => sec(`${head(lang === 'mn' ? 'Холбоотой хуудсууд' : 'Keep reading')}<div class="rel">${links.map(([href, t, d]) => `<a class="rel-i" href="${href}"><strong>${esc(t)}</strong><small>${esc(d)}</small><span aria-hidden="true">→</span></a>`).join('')}</div>`, { alt: true });
