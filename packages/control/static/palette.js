// Command menu (Ctrl/⌘ K), design B. Built from links already on the page (sidebar, project tabs, account menu), so it
// never offers a place the person cannot open; nothing is fetched. Loaded as a static file: CSP script-src 'self'.
(() => {
  const mn = document.documentElement.lang === 'mn';
  const T = mn ? { ph: 'Хуудас хайх…', none: 'Тохирох зүйл алга.', go: 'Шилжих', page: 'Энэ хуудсанд', open: 'Хайх', esc: 'esc' } : { ph: 'Search pages…', none: 'Nothing matches.', go: 'Go to', page: 'On this page', open: 'Search', esc: 'esc' };
  let box, input, list, items = [], idx = 0, opener = null;

  function collect() {
    const seen = new Set(); const out = [];
    for (const a of document.querySelectorAll('.sb-nav a[href], .ptabs a[href], .sb-menu-pop a[href], .set-nav a[href]')) {
      const label = a.textContent.trim().replace(/\s+/g, ' '); const href = a.getAttribute('href');
      if (!label || seen.has(href)) continue; seen.add(href); out.push({ g: T.go, label, href });
    }
    for (const h of document.querySelectorAll('main h2[id], main h3[id], main .finding[id]')) {
      const label = (h.querySelector('h3, strong') || h).textContent.trim().replace(/\s+/g, ' ').slice(0, 90);
      if (label) out.push({ g: T.page, label, href: '#' + h.id });
    }
    return out;
  }
  function render() {
    const q = input.value.trim().toLowerCase();
    const shown = items.filter((x) => !q || x.label.toLowerCase().includes(q)).slice(0, 40);
    idx = Math.min(idx, Math.max(0, shown.length - 1));
    list.textContent = '';
    if (!shown.length) { const li = document.createElement('li'); li.className = 'kp-empty'; li.textContent = T.none; list.append(li); return shown; }
    let g = '';
    shown.forEach((x, i) => {
      if (x.g !== g) { g = x.g; const gh = document.createElement('li'); gh.className = 'kp-g'; gh.setAttribute('role', 'presentation'); gh.textContent = g; list.append(gh); }
      const li = document.createElement('li'); li.setAttribute('role', 'presentation');
      const a = document.createElement('a'); a.href = x.href; a.id = 'kp-' + i; a.setAttribute('role', 'option'); a.setAttribute('aria-selected', String(i === idx)); a.textContent = x.label;
      a.addEventListener('mousemove', () => { if (idx !== i) { idx = i; mark(); } });
      a.addEventListener('click', () => close(false));
      li.append(a); list.append(li);
    });
    input.setAttribute('aria-activedescendant', 'kp-' + idx);
    return shown;
  }
  function mark() { list.querySelectorAll('[role=option]').forEach((a, i) => a.setAttribute('aria-selected', String(i === idx))); input.setAttribute('aria-activedescendant', 'kp-' + idx); list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
  function build() {
    box = document.createElement('div'); box.className = 'kp'; box.hidden = true;
    box.innerHTML = '<div class="kp-scrim"></div><div class="kp-box" role="dialog" aria-modal="true"><div class="kp-in"><input type="text" role="combobox" aria-expanded="true" aria-controls="kp-list" autocomplete="off" spellcheck="false"><span class="kbd">' + T.esc + '</span></div><ul class="kp-list" id="kp-list" role="listbox"></ul></div>';
    document.body.append(box);
    input = box.querySelector('input'); list = box.querySelector('ul'); input.placeholder = T.ph; box.querySelector('.kp-box').setAttribute('aria-label', T.ph);
    box.querySelector('.kp-scrim').addEventListener('click', () => close(true));
    input.addEventListener('input', () => { idx = 0; render(); });
    input.addEventListener('keydown', (e) => {
      const n = list.querySelectorAll('[role=option]').length;
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(n - 1, idx + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); const a = list.querySelector('[aria-selected=true]'); if (a) { close(false); location.href = a.href; } }
      else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') { e.preventDefault(); }
    });
  }
  function open() { if (!box) build(); opener = document.activeElement; items = collect(); input.value = ''; idx = 0; render(); box.hidden = false; document.documentElement.style.overflow = 'hidden'; input.focus(); }
  function close(restore) { if (!box || box.hidden) return; box.hidden = true; document.documentElement.style.overflow = ''; if (restore && opener && opener.focus) opener.focus(); }
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box && !box.hidden ? close(true) : open(); } });
  document.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-kbar]'); if (t) { e.preventDefault(); open(); } });
})();
