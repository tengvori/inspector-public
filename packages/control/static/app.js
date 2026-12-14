// Moves a token from the URL fragment (never sent to servers or logs) into the form that submits it.
for (const i of document.querySelectorAll('input[data-from-hash]')) i.value = location.hash.slice(1);

// Evidence viewer: Escape goes back to the report, arrow keys move through the evidence, the size button toggles fit.
const v = document.querySelector('[data-viewer]');
if (v) {
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const go = (k) => { const u = v.getAttribute(k); if (u) location.href = u; };
    if (e.key === 'Escape') go('data-back'); else if (e.key === 'ArrowLeft') go('data-prev'); else if (e.key === 'ArrowRight') go('data-next');
  });
  const z = v.querySelector('[data-zoom]'), img = document.getElementById('vimg');
  if (z && img) z.addEventListener('click', () => { const fit = img.classList.toggle('fit'); z.setAttribute('aria-pressed', String(!fit)); z.textContent = fit ? z.dataset.actual || z.textContent : z.dataset.fit || z.textContent; });
  if (img) img.addEventListener('error', () => { const m = document.createElement('p'); m.className = 'vmissing'; m.textContent = document.documentElement.lang === 'mn' ? 'Зураг ачаалагдсангүй.' : 'The image could not be loaded.'; img.replaceWith(m); });
}

// Workspace drawer on narrow screens: open, close (scrim, X, Escape) and return focus to the menu button.
const shellEl = document.querySelector('.app2');
if (shellEl) {
  const opener = document.querySelector('[data-menu-open]');
  const setOpen = (on) => { shellEl.classList.toggle('menu-open', on); if (opener) opener.setAttribute('aria-expanded', String(on)); if (on) document.querySelector('#sidebar a')?.focus(); else opener?.focus(); };
  opener?.addEventListener('click', () => setOpen(true));
  for (const c of document.querySelectorAll('[data-menu-close]')) c.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shellEl.classList.contains('menu-open')) setOpen(false); });
}
