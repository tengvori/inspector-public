import { readFileSync } from 'node:fs';
// Developer documentation (tengvori.com/docs/): what a developer provides when the buyer asks for test access, and what
// Tengvori does with it. Light reading layout (overnight redesign): fixed left navigation, readable centre column, "On this page" on the right,
// code blocks with a language label and a copy button. Placeholders only, never real values.
// English at /docs/, Mongolian at /mn/docs/ (docs-mn.mjs holds the Mongolian text for the same slugs and section ids).
import { MN } from './docs-mn.mjs';
import { VER } from './lib.mjs';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (lang, text) => `<div class="code"><div class="code-h"><span>${esc(lang)}</span><button type="button" class="copy" data-copy>Copy</button></div><pre tabindex="0"><code>${esc(text.trim())}</code></pre></div>`;

const PAGES = [
  { slug: '', title: 'For developers', lead: 'Your client asked you for test access so Tengvori can check the software you delivered. This is what to send, and what happens with it.', sections: [
    ['what', 'What Tengvori does', `<p>Tengvori opens the website in an isolated browser, signs in with the test accounts you provide, follows the checks your client approved, and writes a report with screenshots. On a live system it only reads: requests that would change data are blocked. It never tries to break in, guess passwords, pass a CAPTCHA or a second sign-in step, pay, or send messages.</p>`],
    ['send', 'What you can send', `<ul><li><strong>Test accounts</strong> — one per role (for example patient and staff), with the sign-in page and which pages each role may and may not open.</li><li><strong>API description</strong> — OpenAPI 3 or Swagger 2 (JSON or YAML) and, if needed, a read-only test key.</li><li><strong>Source code</strong> — read-only access through the Tengvori GitHub App, to chosen repositories.</li><li><strong>Deployed version</strong> — the commit that is running, so the report can name it.</li></ul><p>Everything is optional. What you do not send is reported as not verified, never as passed.</p>`],
    ['link', 'The private link', `<p>Your client sends one private link. You do not need an account. The link expires after 14 days, can be revoked by your client, and can only add information to that one project.</p>`],
  ] },
  { slug: 'test-access/', title: 'Test access', lead: 'Dedicated test accounts per role. Never a real person’s account.', sections: [
    ['accounts', 'Accounts', `<p>Create one account per role on the environment to be checked. Use synthetic names and emails. On a live system, choose accounts that cannot pay, invite people or change permissions.</p>`],
    ['pages', 'Pages per role', `<p>For each role, list pages that role must be able to open and pages it must be refused. Tengvori checks both and repeats a failure once before reporting it.</p>` + code('Example', `
role: staff
sign-in page: /login
must open:     /orders, /orders/new
must be refused: /admin/users, /reports/finance`)],
    ['second-step', 'Second step and CAPTCHA', `<p>If sign-in asks for a code or a CAPTCHA, Tengvori stops and reports that a person is needed. It does not bypass either. Provide a test account without the second step on a test environment if you can.</p>`],
    ['storage', 'How passwords are kept', `<p>Encrypted (AES-256-GCM) with a key outside the database, never shown again to anyone, handed only to the isolated worker of an inspection, removed from screenshots and logs, and deleted after 30 days or when revoked.</p>`],
  ] },
  { slug: 'test-environment/', title: 'Test environment state', lead: 'How Tengvori starts every check from the same data, and why it needs your help for that.', sections: [
    ['why', 'Why state matters', `<p>Checks change data: a booking takes a time slot, a borrowed book is no longer available, a refund changes a balance. When checks run one after another on the same data, one check can spoil the next. A fresh browser does not give fresh data on the server.</p><p>Tengvori therefore records which records each check reads or changes. When it cannot be sure a check started from the right data, the result is shown as <strong>Inconclusive</strong> — never as a failure of your software and never as a pass.</p>`],
    ['reset', 'An approved reset hook (test environments only)', `<p>On a test or staging environment you can give Tengvori a reset hook: an address that restores your seeded test data. Tengvori calls it before a check that follows a change, checks that the reset worked, and calls it once more at the end to leave the environment clean. Signed-in sessions should survive a reset.</p>` + code('HTTP', `
POST /test-support/reset        (restores the seeded test data, answers 2xx)
X-Test-Reset: <secret value>    (sent only by the inspection worker)
GET  /test-support/state        (answers 2xx when the data is in its seeded state)`) + `<p>Tengvori never resets a live system. The hook is refused on production and public targets, it must be approved by your client for that test environment, and its secret is handled like a test password.</p>`],
    ['facts', 'A test-data sheet', `<p>List the seeded data a check can rely on: prices, stock, slots, a record that is overdue by a known number of days. Tengvori computes expected results from the requirement and this sheet — for example <em>$0.50 per day × 5 days overdue = $2.50</em> — instead of trusting what the page shows.</p>` + code('Example', `
price.Mug           = $12.00
stock.Cap           = 0
overdueDays.Order 4 = 5
slot.free.09:00     = free at the start`)],
    ['without', 'Without a reset', `<p>Checks still run, read-only checks first. Checks that change the same records as an earlier check are reported as inconclusive. Fewer requirements can be verified, but none is verified or failed because of another check.</p>`],
  ] },
  { slug: 'api/', title: 'API description', lead: 'Read-only checks generated from your API description.', sections: [
    ['formats', 'Formats', `<p>OpenAPI 3.0/3.1 or Swagger 2.0, JSON or YAML, up to 2 MB. Only local references (<code>#/components/...</code>) are followed; remote references are not fetched. Postman collections v2.0 and v2.1 (JSON) are also accepted; requests become checks the same way. The uploaded file is deleted as soon as it is read: only the parsed operations are kept.</p>` + code('YAML', `
openapi: 3.0.3
info: { title: Example API, version: "1.0" }
servers: [{ url: /api }]
paths:
  /bookings:
    get:
      security: [{ bearer: [] }]
      responses:
        "200":
          description: All bookings
          content:
            application/json:
              schema: { type: array, items: { $ref: "#/components/schemas/Booking" } }`)],
    ['checks', 'What is checked', `<ul><li>Documented GET operations answer with a documented status.</li><li>JSON responses match the documented schema.</li><li>Operations that require authentication refuse requests without a key.</li><li>Business values you approve: a value in the JSON answer (for one record, a list or a field) compared with an expected value written in your requirement or a declared test fact — exact for money and decimals, dates in your time zone, ranges, counts, required and forbidden values. A valid response format never passes a business requirement by itself.</li><li>An API on its own address (for example api.example.com) once you confirm you may test that address.</li></ul><p>Write operations are listed for a person to check; Tengvori does not send them. A schema match alone does not prove the business logic is correct.</p>`],
    ['key', 'Test key', `<p>If checks need a key, provide a read-only test key and the header it goes in. It is encrypted, used only for checks marked as needing it, and deleted after 30 days.</p>` + code('HTTP', `
Authorization: Bearer <read-only test key>`)],
  ] },
  { slug: 'github/', title: 'Source review', lead: 'Read-only, at a pinned commit. Nothing is run.', sections: [
    ['app', 'The GitHub App', `<p>Install the Tengvori GitHub App on the repositories you choose. It requests only <strong>Contents: read</strong> and <strong>Metadata: read</strong>. It cannot write, open issues or pull requests, or see other repositories.</p>`],
    ['what', 'What is checked', `<ul><li>Secrets committed to the repository (reported by file and line, never the value).</li><li>Environment files with settings.</li><li>Automated tests, lockfiles and setup instructions.</li><li>Build configuration, an environment template (.env.example) and deployment instructions.</li><li>Observations with file and line, not confirmed defects: unfinished-work markers (TODO/FIXME), placeholder code, shipped mock data, empty error handlers, hard-coded passwords and business values.</li></ul><p>The code is not built, installed or run, and it is not sent to AI. A finding in the code is not a confirmed defect in the running system.</p>`],
    ['version', 'Deployed version', `<p>Tell your client which commit is running. The report shows it as <em>declared</em>, not verified, unless it can be tied to the running system.</p>` + code('Shell', `git rev-parse --short HEAD`)],
  ] },
  { slug: 'report/', title: 'Report statuses', lead: 'How to read a Tengvori report.', sections: [
    ['statuses', 'Statuses', `<table><tr><th>Status</th><th>Meaning</th></tr>${[['Verified', 'A check ran and its observed result matched the requirement.'], ['Failed', 'A valid check ran and the observed result contradicted the requirement (failures are repeated once where safe).'], ['Access needed', 'The check needs an account, key or repository that was not provided.'], ['Needs a person', 'The requirement cannot be decided by an automated check.'], ['Inconclusive', 'The check ran but the result was not reliable (for example it changed between attempts).'], ['Could not run', 'A Tengvori or network error stopped the check.'], ['Cancelled', 'The inspection was stopped before the check ran.'], ['Not verified', 'No approved check covers it yet.']].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`],
    ['banner', 'The banner', `<p><strong>Action required before acceptance</strong> when an important requirement failed; <strong>Inspection incomplete</strong> when required checks are not verified, even with no failures; <strong>Review before acceptance</strong> for lower-priority findings; <strong>No problems found within the inspected scope</strong> otherwise. A report never states that software is accepted, secure or compliant.</p>`],
    ['parts', 'Every promised part is checked', `<p>A requirement often promises several things: “a borrowed book shows a due date 14 days after checkout and keeps it” promises a checkout, a computed date, that date on screen and the same date later. A requirement is verified only when a passing check showed each part. Expected values are computed from the requirement and the test data, never read from the page being judged.</p>`],
    ['assisted', 'AI-assisted reports', `<p>When checks proposed by AI ran, the report says <strong>AI-assisted inspection — human review required</strong> and labels each item: <em>Verified</em> (a deterministic check passed with evidence), <em>Observed</em> (an AI-proposed check failed; a person still has to confirm it), <em>Suggested</em> (the outcome rests on an AI assumption) or <em>Not verified</em>. Such a report never carries an acceptance recommendation.</p>`],
    ['retest', 'Retests', `<p>After a fix, your client retests the same approved checks. The report shows what was fixed, what still fails, what is new, and what could not be compared.</p>`],
  ] },
  { slug: 'limits/', title: 'Limits and errors', lead: 'What an inspection can do, how long it may take, and what the messages mean.', sections: [
    ['limits', 'Limits per inspection', `<table><tr><th>Plan</th><th>Pages</th><th>Browser time</th><th>Test roles</th><th>API checks</th></tr>${[['Website Check (free)', '10', '5 min', '—', '—'], ['Delivery Inspection', '50', '30 min', '3', '20'], ['Contract Inspection', '100', '60 min', '5', '60'], ['Business Monitoring (each of 4 runs a month)', '50', '30 min', '3', '30']].map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table><p>Uploads: contract documents up to 10 MB (PDF, Word, text), API descriptions up to 2 MB and 300 operations. Each plan also has a step budget: a plan that does not fit is trimmed, and what was left out is shown as not verified.</p>`],
    ['ours', 'Problems on our side', `<p>If an inspection stops because of Tengvori (our network rules, the browser, a provider, a budget limit), the report says so and nothing on your pages is reported as a problem. It is shown as <strong>Inspection incomplete</strong>, never as a failure of your software.</p>`],
    ['messages', 'Common messages', `<table><tr><th>Message</th><th>Meaning and what to do</th></tr>${[['Waiting for approval', 'During early access each website is approved before its first check. Nothing to do; your client gets an email.'], ['Could not sign in', 'The test account was refused. Check the user name, password and sign-in page.'], ['A person is needed (second step or CAPTCHA)', 'Provide a test account without a second step on the test environment.'], ['Outside the authorised scope', 'A link led to another address. Only the addresses your client confirmed are opened.'], ['Ambiguous control', 'Two different controls had the same name. Tengvori never guesses which one to press; give them distinct labels.'], ['Not verified', 'The check could not show the requirement works (no access, no clear success signal, or a step outside the budget).']].map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>`],
  ] },
  { slug: 'faq/', title: 'FAQ', lead: 'Short answers for the person who built the software.', sections: [
    ['changes', 'Will Tengvori change data?', `<p>On a live system, no: requests that would change data are blocked and listed in the report. Bookings, orders or uploads are made only on a test environment your client marks as such.</p>`],
    ['passwords', 'Who sees the passwords I add?', `<p>Nobody. They are encrypted with a key outside the database, never shown again (not to your client, not to us), and given only to the isolated browser of one inspection.</p>`],
    ['ai', 'Does an AI decide the result?', `<p>No. With your client's consent an AI may read requirements, plan checks and explain findings. Every pass or failure comes from a recorded observation, and a failure must reproduce before it is reported.</p>`],
    ['dispute', 'I think a finding is wrong.', `<p>Each finding has the steps, what was expected and what was observed, with screenshots, so it can be reproduced. If it does not reproduce, tell your client; a report that was wrong because of Tengvori is corrected or withdrawn, and the correction is shown above it.</p>`],
    ['contact', 'Who do I contact?', `<p><a href="mailto:hello@tengvori.com">hello@tengvori.com</a> for questions, <a href="mailto:security@tengvori.com">security@tengvori.com</a> for security reports.</p>`],
  ] },
];

const UI = {
  en: { root: '/docs/', tag: 'Developer docs', suffix: 'Tengvori developer docs', crumb: 'Docs', prev: 'Previous', next: 'Next', toc: 'On this page', nav: 'Documentation', pagerLabel: 'Previous and next', feedback: 'Was this page useful?', send: 'Send feedback', other: ['mn', 'Монгол'], home: '/' },
  mn: { root: '/mn/docs/', tag: 'Хөгжүүлэгчийн заавар', suffix: 'Tengvori хөгжүүлэгчийн заавар', crumb: 'Заавар', prev: 'Өмнөх', next: 'Дараах', toc: 'Энэ хуудсанд', nav: 'Заавар', pagerLabel: 'Өмнөх ба дараах', feedback: 'Энэ хуудас хэрэг болсон уу?', send: 'Санал илгээх', other: ['en', 'English'], home: '/mn/' },
};
/** One page in one language: Mongolian text comes from docs-mn.mjs; code blocks and tables of values are shared. */
const pageIn = (p, lang) => {
  if (lang === 'en') return p;
  const m = MN[p.slug]; if (!m) throw new Error(`docs: no Mongolian text for /docs/${p.slug}`);
  return { slug: p.slug, title: m.title, lead: m.lead, sections: p.sections.map(([id]) => { const s = m.sections[id]; if (!s) throw new Error(`docs: no Mongolian section ${id} on /docs/${p.slug}`); return [id, s[0], s[1]]; }) };
};
export function docsPages(SITE) {
  const out = new Map();
  for (const lang of ['en', 'mn']) {
    const u = UI[lang], pages = PAGES.map((p) => pageIn(p, lang));
    const pager = (i) => `<nav class="dpager" aria-label="${u.pagerLabel}">${i > 0 ? `<a href="${u.root}${pages[i - 1].slug}"><small>${u.prev}</small>${esc(pages[i - 1].title)}</a>` : '<span></span>'}${i < pages.length - 1 ? `<a class="next" href="${u.root}${pages[i + 1].slug}"><small>${u.next}</small>${esc(pages[i + 1].title)}</a>` : ''}</nav>`;
    for (const [i, p] of pages.entries()) {
      const url = `${u.root}${p.slug}`, en = `/docs/${p.slug}`, mn = `/mn/docs/${p.slug}`, other = lang === 'en' ? mn : en;
      out.set(url, `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)} — ${u.suffix}</title>
<meta name="description" content="${esc(p.lead)}"><link rel="canonical" href="${SITE}${url}"><link rel="alternate" hreflang="en" href="${SITE}${en}"><link rel="alternate" hreflang="mn" href="${SITE}${mn}"><link rel="alternate" hreflang="x-default" href="${SITE}${en}">
<meta property="og:site_name" content="Tengvori"><meta property="og:title" content="${esc(p.title)} — ${u.suffix}"><meta property="og:description" content="${esc(p.lead)}"><meta property="og:url" content="${SITE}${url}"><meta property="og:type" content="article"><meta property="og:image" content="${SITE}/assets/og-default.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/docs.css?v=${VER}"><script src="/assets/docs.js" defer></script></head>
<body class="docs"><header class="dtop"><a class="dlogo" href="${u.home}"><img src="/assets/logo-dark.svg" alt="Tengvori" width="110" height="28"></a><span class="dtag">${u.tag}</span><a class="dback" href="${other}" hreflang="${u.other[0]}" lang="${u.other[0]}">${u.other[1]}</a><a class="dback" href="${u.home}">tengvori.com</a></header>
<div class="dgrid"><nav class="dnav" aria-label="${u.nav}">${pages.map((x) => [`${u.root}${x.slug}`, x.title]).map(([h, t]) => `<a href="${h}"${h === url ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>
<main class="dmain"><nav class="dcrumb" aria-label="Breadcrumb"><a href="${u.root}">${u.crumb}</a>${p.slug ? ` / <span>${esc(p.title)}</span>` : ''}</nav><h1>${esc(p.title)}</h1><p class="dlead">${esc(p.lead)}</p>${p.sections.map(([id, h, body]) => `<section id="${id}"><h2><a href="#${id}">${esc(h)}</a></h2>${body}</section>`).join('')}${pager(i)}<p class="dfeed">${u.feedback} <a href="mailto:hello@tengvori.com?subject=${encodeURIComponent('Docs feedback: ' + p.title)}">${u.send}</a></p></main>
<aside class="dtoc" aria-label="${u.toc}"><p>${u.toc}</p>${p.sections.map(([id, h]) => `<a href="#${id}">${esc(h)}</a>`).join('')}</aside></div></body></html>`);
    }
  }
  return out;
}
export { code as docsCode, esc as docsEsc };
// the documentation reading layout (overnight redesign): light editorial page, dark code blocks, local fonts
export const DOCS_CSS = readFileSync(new URL('./src/docs.css', import.meta.url), 'utf8');
export const DOCS_JS = `for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => { const t = b.closest('.code').querySelector('code').innerText; try { await navigator.clipboard.writeText(t); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); } catch { b.textContent = 'Select and copy'; } });\n`;
