// Offline before/after gallery for the founder (phase 05): copies the matched captures, the dark-mode set and the three
// studies into <handover>/01_BEFORE_AFTER/ and writes index.html (filters, before/after toggle, links to originals) and
// contact.html (Home, Pricing, Overview, Usage, Billing, Report). Relative paths only; no external requests.
//   node scripts/overnight/gallery.mjs <handover dir>
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const H = resolve(process.argv[2]); const G = join(H, '01_BEFORE_AFTER'); mkdirSync(G, { recursive: true });
const C = 'docs/overnight/captures';
for (const [from, to] of [['before', 'before'], ['after', 'after'], ['after-dark', 'dark']]) cpSync(join(C, from), join(G, to), { recursive: true, filter: (f) => !f.endsWith('.json') });
cpSync('docs/overnight/studies/shots', join(G, 'studies'), { recursive: true });
const meta = JSON.parse(readFileSync(join(C, 'after', 'captures.json'), 'utf8'));
const LABEL = { 'site-home': 'Home', 'site-product': 'Product', 'site-how': 'How it works', 'site-pricing': 'Pricing', 'site-docs': 'Developer docs', 'site-report': 'Sample report', 'site-security': 'Security', 'site-contract': 'Contract verification', 'app-signup': 'Sign up', 'app-login': 'Sign in', 'app-overview-first': 'Overview — first use', 'app-overview': 'Overview — returning', 'app-projects': 'Projects', 'app-new': 'New inspection (step 1)', 'app-project': 'Project', 'app-run': 'Run step (coverage disclosure)', 'app-coverage': 'Coverage', 'app-report': 'Report', 'app-requirements': 'Requirements', 'app-monitoring': 'Monitoring', 'app-usage': 'Usage & credits', 'app-billing': 'Billing', 'app-settings': 'Settings', 'app-developer': 'Developer access', 'app-admin': 'Owner admin', 'app-review': 'Reviewer dashboard' };
const names = [...new Set(meta.map((m) => m.name))];
const cards = [];
for (const n of names) for (const lang of ['en', 'mn']) for (const view of ['desktop', 'phone']) {
  const f = `${n}-${lang}-${view}.jpg`; if (!existsSync(join(G, 'after', f))) continue;
  const dark = existsSync(join(G, 'dark', `${n}-${lang}-${view}-dark.jpg`)) ? `dark/${n}-${lang}-${view}-dark.jpg` : '';
  cards.push({ n, label: LABEL[n] ?? n, lang, view, kind: n.startsWith('site') ? 'site' : 'app', before: existsSync(join(G, 'before', f)) ? `before/${f}` : '', after: `after/${f}`, dark });
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const css = `:root{--ink:#0E0E12;--mute:#646472;--line:#E3E2EA;--soft:#F6F5F9;--v:#5B3FE6}*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);background:#fff}
header{position:sticky;top:0;z-index:2;background:#fff;border-bottom:1px solid var(--line);padding:14px 24px;display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center}h1{font-size:20px;margin:0 16px 0 0}
label{font-size:14px}select,button{font:inherit;padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:#fff}button[aria-pressed=true]{background:var(--ink);color:#fff;border-color:var(--ink)}
main{padding:20px 24px 60px;display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:22px}main.phone{grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
figure{margin:0;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--soft)}figure .img{height:520px;overflow:auto;background:#fff}main.phone figure .img{height:640px}figure img{display:block;width:100%;height:auto}
figcaption{padding:10px 12px;font-size:14px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}figcaption a{color:var(--v)}.k{color:var(--mute)}
.intro{padding:16px 24px 0;max-width:1100px;color:#33333D}.intro a{color:var(--v)}.studies{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:0 24px 8px}.studies img{width:100%;border:1px solid var(--line);border-radius:10px}`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tengvori redesign — before and after</title><style>${css}</style></head><body>
<header><h1>Tengvori redesign — before / after</h1>
<label>Surface <select id="kind"><option value="all">All</option><option value="site">Website</option><option value="app">Application</option></select></label>
<label>Language <select id="lang"><option value="en">English</option><option value="mn">Монгол</option></select></label>
<label>Size <select id="view"><option value="desktop">Desktop 1440</option><option value="phone">Phone 390</option></select></label>
<span role="group" aria-label="Version"><button type="button" data-v="after" aria-pressed="true">After</button> <button type="button" data-v="before" aria-pressed="false">Before</button> <button type="button" data-v="dark" aria-pressed="false">After · dark</button></span>
<a href="contact.html">Contact sheet</a></header>
<div class="intro"><p>Same synthetic data, same sizes, captured from the real local site and app (scripts/overnight/capture.mjs). Scroll inside each frame for the full page; open any image at full size. “After · dark” exists for six application screens. The three design studies (direction B chosen, A’s connected evidence folded in):</p></div>
<div class="studies"><a href="studies/a-editorial-desktop.jpg"><img src="studies/a-editorial-desktop-fold.jpg" alt="Study A editorial evidence"></a><a href="studies/b-theatre-desktop.jpg"><img src="studies/b-theatre-desktop-fold.jpg" alt="Study B product theatre, chosen"></a><a href="studies/c-interactive-desktop.jpg"><img src="studies/c-interactive-desktop-fold.jpg" alt="Study C interactive decision"></a></div>
<main id="grid"></main>
<script>const D=${JSON.stringify(cards)};let v='after';const g=document.getElementById('grid');
function draw(){const k=kind.value,l=lang.value,w=view.value;g.className=w==='phone'?'phone':'';g.innerHTML='';for(const c of D){if((k!=='all'&&c.kind!==k)||c.lang!==l||c.view!==w)continue;const src=c[v]||'';const f=document.createElement('figure');f.innerHTML=(src?'<div class="img"><img loading="lazy" src="'+src+'" alt="'+c.label+' — '+v+'"></div>':'<div class="img" style="display:grid;place-items:center;color:#646472">no '+v+' capture for this page</div>')+'<figcaption><b>'+c.label+'</b><span class="k">'+c.lang.toUpperCase()+' · '+c.view+'</span>'+(c.before?'<a href="'+c.before+'">before</a>':'')+'<a href="'+c.after+'">after</a>'+(c.dark?'<a href="'+c.dark+'">dark</a>':'')+'</figcaption>';g.appendChild(f);}}
for(const b of document.querySelectorAll('[data-v]'))b.onclick=()=>{v=b.dataset.v;for(const x of document.querySelectorAll('[data-v]'))x.setAttribute('aria-pressed',x===b);draw()};for(const s of [kind,lang,view])s.onchange=draw;draw();</script></body></html>`;
writeFileSync(join(G, 'index.html'), html);
const sheet = ['site-home', 'site-pricing', 'app-overview', 'app-usage', 'app-billing', 'app-report'];
writeFileSync(join(G, 'contact.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contact sheet</title><style>${css} .row{display:grid;grid-template-columns:160px 1fr 1fr;gap:14px;align-items:start;padding:14px 24px;border-bottom:1px solid var(--line)} .row img{width:100%;border:1px solid var(--line);border-radius:8px}</style></head><body><header><h1>Contact sheet — first screens, before and after (EN desktop)</h1><a href="index.html">Gallery</a></header>
${sheet.map((n) => `<div class="row"><b>${esc(LABEL[n])}</b><a href="before/${n}-en-desktop.jpg"><img src="before/${n}-en-desktop-fold.jpg" alt="${esc(LABEL[n])} before"></a><a href="after/${n}-en-desktop.jpg"><img src="after/${n}-en-desktop-fold.jpg" alt="${esc(LABEL[n])} after"></a></div>`).join('')}</body></html>`);
console.log(`${cards.length} gallery entries, ${readdirSync(join(G, 'after')).length} after files → ${G}`);
