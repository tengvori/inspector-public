// Comparison hub: opens the three live prototypes and lays the original, overnight and new designs side by side.
// Plain DOM (no React) so the page is light; screenshots live in public/compare/.
import './hub.css';

type Row = { key: string; label: string; before: string | null; overnight: string | null };
const ROWS: Row[] = [
  { key: 'home', label: 'Home', before: 'site-home', overnight: 'site-home' },
  { key: 'pricing', label: 'Pricing', before: 'site-pricing', overnight: 'site-pricing' },
  { key: 'dashboard', label: 'Signed-in dashboard', before: 'app-overview', overnight: 'app-overview' },
  { key: 'report', label: 'Inspection report', before: 'app-report', overnight: 'app-report' },
  { key: 'first-use', label: 'First use', before: null, overnight: null },
];
const DIRS = [
  { id: 'a', name: 'A — Evidence in Motion', line: 'Dark, cinematic and technical. An eight-step hero sequence traces one promise to its proof; scroll-told “trace”; requirement-by-requirement retest matrix; command-centre app.', motif: 'The trace: one amber line from the contract clause to the evidence.' },
  { id: 'b', name: 'B — Interactive Product', line: 'Light workbench with a dark theme. The home page is a working synthetic inspection: pick a requirement, run it, switch to the fix, open the evidence. Ctrl K command menu, inbox app.', motif: 'Selection brackets: the mark’s corners show what the inspector looks at.' },
  { id: 'c', name: 'C — Editorial and Premium', line: 'Ivory paper, serif typography, asymmetric pages. A fictional contract, a margin note, an exhibit and a seal; a dossier you turn page by page; a calm “Today” letter.', motif: 'The acceptance seal and margin notes.' },
];
const PAGES = [['/', 'Home'], ['/pricing', 'Pricing'], ['/app', 'Dashboard'], ['/app/new', 'First use'], ['/app/report', 'Report'], ['/mn/', 'Монгол']];

const img = (src: string | null, alt: string) => (src ? `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${alt}" loading="lazy"></a>` : `<div class="none">Not in this design</div>`);

function render(size: 'desktop' | 'phone') {
  const head = `<div class="h">Original</div><div class="h">Overnight</div>${DIRS.map((d) => `<div class="h">${d.name.split(' — ')[0]}</div>`).join('')}`;
  const rows = ROWS.map((r) => `
    <div class="lbl">${r.label}</div>
    ${img(r.before ? `/compare/before/${r.before}-${size}.jpg` : null, `${r.label}, original`)}
    ${img(r.overnight ? `/compare/overnight/${r.overnight}-${size}.jpg` : null, `${r.label}, overnight`)}
    ${DIRS.map((d) => img(`/compare/${d.id}-${r.key}-${size}.jpg`, `${r.label}, direction ${d.id.toUpperCase()}`)).join('')}`).join('');
  return `<div class="grid ${size}"><div></div>${head}${rows}</div>`;
}

document.getElementById('root')!.innerHTML = `
<header><div class="wrap"><p class="k">Tengvori · Phase 2.3 design reboot · local preview</p><h1>Three directions. You choose.</h1>
<p class="lead">Each direction is a separate working prototype with its own home page, pricing, signed-in dashboard, first-use flow and inspection report, in English and Mongolian. Everything shown is synthetic: a real engine run against Example Dental, a fictional app. Nothing here is deployed, sells anything or contacts anyone.</p></div></header>
<main class="wrap">
  <section class="dirs">${DIRS.map((d) => `
    <article class="dir">
      <a class="shot" href="/${d.id}/"><img src="/compare/${d.id}-home-desktop.jpg" alt="${d.name} home page"></a>
      <h2>${d.name}</h2><p>${d.line}</p><p class="motif">${d.motif}</p>
      <nav>${PAGES.map(([p, l]) => `<a href="/${d.id}/#${p}">${l}</a>`).join('')}</nav>
    </article>`).join('')}
  </section>
  <section><div class="bar"><h2>Side by side</h2><div class="seg" role="group" aria-label="Screen size"><button type="button" data-s="desktop" aria-pressed="true">Desktop 1440</button><button type="button" data-s="phone" aria-pressed="false">Phone 390</button></div></div>
    <p class="note">First screens only, captured from the local preview (Chromium). Original = production design before the overnight work; Overnight = branch design/overnight. Click any image to open it full size. The live prototypes are the real review — open them above.</p>
    <div id="cmp"></div></section>
</main>
<footer class="wrap">Local preview served from 127.0.0.1 only. Stop it with STOP_PREVIEW.cmd.</footer>`;

const cmp = document.getElementById('cmp')!;
const show = (s: 'desktop' | 'phone') => { cmp.innerHTML = render(s); document.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === s))); };
document.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) => b.addEventListener('click', () => show(b.dataset.s as 'desktop' | 'phone')));
show('desktop');
