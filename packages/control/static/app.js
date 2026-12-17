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

// Design B report (run 4): filter chips and search for requirements and findings, list → detail selection with the
// keyboard (↑ ↓ Home End, / to search), a bottom sheet on narrow screens, and an evidence lightbox. Without this script
// every requirement is shown in full and every link works.
const mn = document.documentElement.lang === 'mn';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const rb = document.querySelector('[data-report]');
if (rb) {
  document.documentElement.classList.add('rb-js'); rb.classList.add('rb-js');
  const state = { req: { q: '', v: '' }, find: { q: '', v: '' } };
  const detail = rb.querySelector('[data-detail]'), detailEmpty = rb.querySelector('[data-detail-empty]');
  const narrow = () => matchMedia('(max-width: 980px)').matches;
  let chosen = rb.querySelector('.rb-item[aria-current="true"]')?.getAttribute('href') || null;   // the person's last pick
  const visibleItems = () => [...rb.querySelectorAll('[data-list="req"] li:not([hidden]) .rb-item')];
  const setHash = (h) => { if (location.hash !== h) history.replaceState(null, '', h || location.pathname + location.search); };
  // the bottom sheet (narrow screens): a scrim behind it, Escape, the scrim or the handle closes it, focus returns to the list
  const scrim = document.createElement('div'); scrim.className = 'rb-scrim'; scrim.hidden = true; rb.append(scrim);
  let opener = null;
  const sheet = (on) => {
    if (!detail) return;
    if (on) { detail.setAttribute('data-open', ''); scrim.hidden = false; requestAnimationFrame(() => scrim.classList.add('on')); document.documentElement.classList.add('rb-sheet-open'); return; }
    if (!detail.hasAttribute('data-open')) return;
    detail.removeAttribute('data-open'); scrim.classList.remove('on'); document.documentElement.classList.remove('rb-sheet-open');
    setTimeout(() => { if (!detail.hasAttribute('data-open')) scrim.hidden = true; }, calm() ? 0 : 260);
    (opener && opener.isConnected ? opener : rb.querySelector('.rb-item[aria-current="true"]'))?.focus({ preventScroll: true }); opener = null;
  };
  scrim.addEventListener('click', () => sheet(false));
  // nothing matches: no requirement stays selected and no unrelated detail stays on screen
  const clear = () => {
    for (const a of rb.querySelectorAll('.rb-item[aria-current]')) a.removeAttribute('aria-current');
    for (const x of rb.querySelectorAll('.rb-req[data-selected]')) x.removeAttribute('data-selected');
    if (detailEmpty) detailEmpty.hidden = false;
    sheet(false);
    if (/^#req-/.test(location.hash)) setHash('');
  };
  const select = (item, how) => {   // how: 'user' (click), 'auto' (after filtering or arrow keys), 'hash' (deep link)
    const href = item.getAttribute('href'); const art = document.getElementById(href.slice(1)); if (!art) return;
    if (detailEmpty) detailEmpty.hidden = true;
    for (const a of rb.querySelectorAll('.rb-item[aria-current]')) if (a !== item) a.removeAttribute('aria-current');
    item.setAttribute('aria-current', 'true');
    for (const x of rb.querySelectorAll('.rb-req[data-selected]')) if (x !== art) x.removeAttribute('data-selected');
    art.setAttribute('data-selected', '');
    if (how !== 'auto') chosen = href;
    if (how === 'user' || /^#req-/.test(location.hash)) setHash(href);
    if (how === 'user') { if (narrow()) { opener = item; sheet(true); } art.focus({ preventScroll: !narrow() }); }
  };
  const apply = (key) => {
    const s = state[key]; let shown = 0;
    const rows = key === 'req' ? rb.querySelectorAll('[data-list="req"] .rb-item') : rb.querySelectorAll('[data-list="find"] > .rb-find');
    for (const el of rows) {
      const ok = (!s.v || (key === 'req' ? el.dataset.group : el.dataset.sev) === s.v) && (!s.q || (el.dataset.text || '').includes(s.q));
      const box = key === 'req' ? el.parentElement : el;
      if (ok && box.hidden && !calm()) { box.classList.remove('rb-enter'); void box.offsetWidth; box.classList.add('rb-enter'); }
      box.hidden = !ok; if (ok) shown++;
    }
    const empty = rb.querySelector(`[data-empty="${key}"]`); if (empty) empty.hidden = shown > 0;
    const live = rb.querySelector(`[data-live="${key}"]`); if (live) live.textContent = mn ? `${shown} тохирц` : `${shown} shown`;
    if (key !== 'req') return;
    if (!shown) { clear(); return; }
    const cur = rb.querySelector('.rb-item[aria-current="true"]');
    if (cur && !cur.parentElement.hidden) return;
    // back to the person's own pick once it is visible again, else the first visible requirement
    const back = chosen && rb.querySelector(`[data-list="req"] li:not([hidden]) .rb-item[href="${CSS.escape(chosen)}"]`);
    select(back || visibleItems()[0], 'auto');
  };
  const reset = (key, focus) => {
    const input = rb.querySelector(`[data-filter-input="${key}"]`); if (input) input.value = '';
    state[key] = { q: '', v: '' };
    for (const c of rb.querySelectorAll(`[data-chip="${key}"]`)) c.setAttribute('aria-pressed', String(c.dataset.value === ''));
    apply(key); if (focus) input?.focus();
  };
  for (const input of rb.querySelectorAll('[data-filter-input]')) {
    const key = input.dataset.filterInput;
    const live = document.createElement('span'); live.className = 'sr'; live.setAttribute('aria-live', 'polite'); live.dataset.live = key; input.after(live);
    input.addEventListener('input', () => { state[key].q = input.value.trim().toLowerCase(); apply(key); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; state[key].q = ''; apply(key); }
      if (e.key === 'ArrowDown' && key === 'req') { const f = rb.querySelector('.rb-item[aria-current="true"]') || visibleItems()[0]; if (f) { e.preventDefault(); f.focus(); } }
    });
  }
  for (const chip of rb.querySelectorAll('[data-chip]')) chip.addEventListener('click', () => {
    const key = chip.dataset.chip; state[key].v = chip.dataset.value;
    for (const c of rb.querySelectorAll(`[data-chip="${key}"]`)) c.setAttribute('aria-pressed', String(c === chip));
    apply(key);
  });
  rb.addEventListener('click', (e) => { const b = e.target.closest('[data-reset]'); if (b) reset(b.dataset.reset, true); });
  if (detail) { const close = document.createElement('button'); close.type = 'button'; close.className = 'rb-sheet-close'; close.setAttribute('aria-label', mn ? 'Хаах' : 'Close'); close.addEventListener('click', () => sheet(false)); detail.prepend(close); }
  rb.querySelector('[data-list="req"]')?.addEventListener('click', (e) => { const a = e.target.closest('.rb-item'); if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); select(a, 'user'); } });
  rb.querySelector('.rb-list')?.addEventListener('keydown', (e) => {
    const items = visibleItems(); if (!items.length) return;
    const i = items.indexOf(document.activeElement.closest('.rb-item') || rb.querySelector('.rb-item[aria-current]'));
    let n = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') n = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    else if (e.key === 'Home') n = items[0]; else if (e.key === 'End') n = items.at(-1);
    if (!n) return;
    e.preventDefault(); n.focus(); select(n, 'auto'); chosen = n.getAttribute('href');
    if (/^#req-/.test(location.hash)) setHash(chosen);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); rb.querySelector('[data-filter-input="req"]')?.focus(); }
    if (e.key === 'Escape' && detail?.hasAttribute('data-open')) sheet(false);
  });
  // deep links: #req-… selects that requirement, clearing a search that hides it
  const fromHash = () => {
    if (!/^#req-/.test(location.hash)) return;
    const find = () => rb.querySelector(`.rb-item[href="${CSS.escape(location.hash)}"]`);
    let it = find(); if (!it) return;
    if (it.parentElement.hidden) { reset('req', false); it = find(); }
    select(it, 'hash');
  };
  fromHash(); addEventListener('hashchange', fromHash);
  // evidence lightbox: the evidence page stays the fallback link
  const dlg = rb.querySelector('[data-lightbox-dialog]');
  if (dlg && typeof dlg.showModal === 'function') {
    let group = [], at = 0, from = null; const img = dlg.querySelector('img'), open = dlg.querySelector('[data-lb-open]');
    const show = () => { const a = group[at]; img.src = a.dataset.lightbox; img.alt = a.textContent.trim(); open.href = a.href; };
    const shut = () => {
      if (!dlg.open || dlg.classList.contains('closing')) return;
      if (calm()) { dlg.close(); return; }
      dlg.classList.add('closing'); setTimeout(() => { dlg.classList.remove('closing'); dlg.close(); }, 160);
    };
    rb.addEventListener('click', (e) => { const a = e.target.closest('a[data-lightbox]'); if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); from = a; group = [...a.closest('.rb-ev').querySelectorAll('a[data-lightbox]')]; at = group.indexOf(a); show(); dlg.showModal(); });
    for (const b of dlg.querySelectorAll('[data-lb]')) b.addEventListener('click', () => { if (!group.length) return; at = (at + Number(b.dataset.lb) + group.length) % group.length; show(); });
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); dlg.querySelector(`[data-lb="${e.key === 'ArrowRight' ? 1 : -1}"]`).click(); }
      if (e.key === 'Escape') { e.preventDefault(); shut(); }
    });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) shut(); });
    dlg.querySelector('.rb-lb-close')?.addEventListener('click', (e) => { e.preventDefault(); shut(); });
    dlg.addEventListener('close', () => { from?.focus({ preventScroll: true }); });
  }
}

// The decision ring's number counts up while the ring draws in (report and inspection summary).
for (const big of document.querySelectorAll('.rb-ring figcaption b')) {
  const node = big.firstChild; const end = Number(node?.nodeValue);
  if (calm() || !node || !Number.isFinite(end) || end < 2) continue;
  const t0 = performance.now(), dur = 800; node.nodeValue = '0';
  const step = (t) => { const k = Math.min(1, (t - t0) / dur); node.nodeValue = String(Math.round(end * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// Action bars on narrow screens: the first action stays a button and the rest move into a "More" menu, so nothing needs
// sideways scrolling. Without script the actions wrap onto new lines.
for (const bar of document.querySelectorAll('.rb-actions')) {
  const items = [...bar.children].filter((x) => x.matches('a, form, button'));
  if (items.length < 3) continue;
  const rest = items.slice(1);
  const wrap = document.createElement('div'); wrap.className = 'rb-overflow';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn ghost small rb-more-btn';
  btn.setAttribute('aria-expanded', 'false'); btn.innerHTML = `${mn ? 'Бусад' : 'More'}<span aria-hidden="true">⋯</span>`;
  const menu = document.createElement('div'); menu.className = 'rb-menu'; menu.hidden = true; menu.id = `rbm-${Math.random().toString(36).slice(2, 8)}`;
  btn.setAttribute('aria-controls', menu.id); wrap.append(btn, menu);
  const toggle = (on) => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); if (on) menu.querySelector('a, button')?.focus(); };
  btn.addEventListener('click', () => toggle(menu.hidden));
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); toggle(false); btn.focus(); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menu.hidden) { const xs = [...menu.querySelectorAll('a, button')]; const i = xs.indexOf(document.activeElement); e.preventDefault(); xs[(i + (e.key === 'ArrowDown' ? 1 : -1) + xs.length) % xs.length]?.focus(); }
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !wrap.contains(e.target)) toggle(false); });
  wrap.addEventListener('focusout', (e) => { if (!menu.hidden && e.relatedTarget && !wrap.contains(e.relatedTarget)) toggle(false); });
  const mq = matchMedia('(max-width: 980px)');
  const place = () => {
    menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (mq.matches) { for (const x of rest) menu.append(x); if (!wrap.isConnected) bar.append(wrap); }
    else { for (const x of rest) bar.insertBefore(x, wrap.isConnected ? wrap : null); wrap.remove(); }
  };
  place(); mq.addEventListener('change', place);
}

// Forms on Design B pages: the pressed button shows that it is working and cannot be pressed twice (re-enabled if the page stays).
for (const f of document.querySelectorAll('.rb form, .rb-actions form')) f.addEventListener('submit', (e) => {
  const b = e.submitter || f.querySelector('button[type="submit"], button:not([type])');
  if (!b || f.method.toLowerCase() !== 'post') return;
  setTimeout(() => { b.setAttribute('aria-busy', 'true'); b.classList.add('is-busy'); b.disabled = true; }, 0);
  setTimeout(() => { b.removeAttribute('aria-busy'); b.classList.remove('is-busy'); b.disabled = false; }, 8000);
});
