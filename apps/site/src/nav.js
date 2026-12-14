// marks that scripts run (CSS reveal effects key on .js); an external file because the CSP forbids inline scripts
document.documentElement.classList.add('js');
// tengvori.com — navigation behaviour and scroll reveals. No third-party code, no cookies, no tracking.
(function () {
  'use strict';
  var menus = [].slice.call(document.querySelectorAll('[data-menu]'));
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function close(m) {
    var b = m.querySelector('[data-menu-button]'), p = m.querySelector('[data-menu-panel]');
    if (!b || !p) return;
    b.setAttribute('aria-expanded', 'false'); p.hidden = true; m.classList.remove('open');
  }
  function open(m) {
    menus.forEach(function (o) { if (o !== m) close(o); });
    var b = m.querySelector('[data-menu-button]'), p = m.querySelector('[data-menu-panel]');
    if (!b || !p) return;
    b.setAttribute('aria-expanded', 'true'); p.hidden = false; m.classList.add('open');
  }
  menus.forEach(function (m) {
    var b = m.querySelector('[data-menu-button]');
    if (!b) return;
    b.addEventListener('click', function (e) {
      e.preventDefault();
      m.classList.contains('open') ? close(m) : open(m);
    });
    // a short grace period: moving the pointer from the button down to the panel must not close the menu
    var leaveTimer = 0;
    m.addEventListener('mouseenter', function () { clearTimeout(leaveTimer); if (window.innerWidth > 1000) open(m); });
    m.addEventListener('mouseleave', function () { if (window.innerWidth > 1000) { clearTimeout(leaveTimer); leaveTimer = setTimeout(function () { close(m); }, 220); } });
    m.addEventListener('focusout', function (e) { if (!m.contains(e.relatedTarget)) close(m); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      menus.forEach(close);
      var mb = document.querySelector('[data-burger]');
      if (mb && mb.getAttribute('aria-expanded') === 'true') mb.click();
    }
  });
  document.addEventListener('click', function (e) {
    menus.forEach(function (m) { if (!m.contains(e.target)) close(m); });
  });

  var burger = document.querySelector('[data-burger]'), mobile = document.querySelector('[data-mobile]');
  if (burger && mobile) {
    burger.addEventListener('click', function () {
      var on = burger.getAttribute('aria-expanded') === 'true';
      burger.setAttribute('aria-expanded', on ? 'false' : 'true');
      mobile.hidden = on;
      document.documentElement.classList.toggle('nav-open', !on);
    });
  }

  // Scroll reveals: additive only — everything is already visible without JS or with reduced motion.
  var targets = [].slice.call(document.querySelectorAll('.reveal'));
  if (!reduce && 'IntersectionObserver' in window && targets.length) {
    document.documentElement.classList.add('has-reveal');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    targets.forEach(function (t) { io.observe(t); });
  }
})();

// legal pages: print button (no inline handlers under the site's script policy)
document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => window.print()));

// ── overnight redesign: tabs (walkthrough, sample report), evidence switch, copy buttons. Without JS every panel is
// visible and the first evidence is shown; nothing here loads anything from elsewhere.
(function () {
  'use strict';
  // pricing: the hovered plan is lifted as a column; a guide answer picks a plan (desktop column or phone tab)
  [].slice.call(document.querySelectorAll('[data-sheet]')).forEach(function (sheet) {
    var picked = sheet.getAttribute('data-hl') || '0';
    sheet.addEventListener('mouseover', function (e) { var c = e.target.closest && e.target.closest('[data-col]'); if (c) sheet.setAttribute('data-hl', c.getAttribute('data-col')); });
    sheet.addEventListener('mouseleave', function () { sheet.setAttribute('data-hl', picked); });
    var guide = [].slice.call(document.querySelectorAll('[data-pick]'));
    guide.forEach(function (b) {
      b.addEventListener('mouseenter', function () { sheet.setAttribute('data-hl', b.getAttribute('data-pick')); });
      b.addEventListener('mouseleave', function () { sheet.setAttribute('data-hl', picked); });
      b.addEventListener('click', function () {
        picked = b.getAttribute('data-pick'); sheet.setAttribute('data-hl', picked);
        guide.forEach(function (o) { o.setAttribute('aria-pressed', o === b ? 'true' : 'false'); });
        var tab = document.querySelector('[data-pick-tab="' + picked + '"]'); if (tab) tab.click();
        var to = document.getElementById('plans'); if (to) to.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      });
    });
  });
  [].slice.call(document.querySelectorAll('[data-steps]')).forEach(function (root) {
    var tabs = [].slice.call(root.querySelectorAll('[role="tab"]'));
    function show(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab, panel = document.getElementById(t.getAttribute('aria-controls'));
        t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
        if (panel) panel.hidden = !on;
      });
      if (focus) tab.focus();
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { show(t); });
      t.addEventListener('keydown', function (e) {
        var k = e.key, n = null;
        if (k === 'ArrowDown' || k === 'ArrowRight') n = tabs[(i + 1) % tabs.length];
        else if (k === 'ArrowUp' || k === 'ArrowLeft') n = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (k === 'Home') n = tabs[0]; else if (k === 'End') n = tabs[tabs.length - 1];
        if (n) { e.preventDefault(); show(n, true); }
      });
    });
    var first = tabs.filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0] || tabs[0];
    if (first) show(first);
  });
  [].slice.call(document.querySelectorAll('[data-evidence]')).forEach(function (root) {
    var img = root.querySelector('[data-ev-img]'), note = root.querySelector('[data-ev-note]'), obs = root.querySelector('[data-ev-obs]'), pin = root.querySelector('[data-ev-pin]');
    var btns = [].slice.call(root.querySelectorAll('.seg button'));
    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        btns.forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        if (img) { img.src = b.dataset.src; img.alt = b.dataset.alt; }
        if (note) note.textContent = b.dataset.note;
        if (obs) obs.textContent = b.dataset.obs;
        if (pin) pin.className = 'pin' + (b.dataset.ok === 'true' ? ' ok' : '');
      });
    });
  });
  [].slice.call(document.querySelectorAll('pre')).forEach(function (pre) {
    if (!navigator.clipboard || pre.closest('[data-no-copy]')) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'copy-btn';
    var lang = document.documentElement.lang === 'mn'; b.textContent = lang ? 'Хуулах' : 'Copy';
    b.addEventListener('click', function () {
      navigator.clipboard.writeText(pre.innerText.replace(/\n?(Copy|Хуулах|Copied|Хуулсан)$/, '')).then(function () { b.textContent = lang ? 'Хуулсан' : 'Copied'; setTimeout(function () { b.textContent = lang ? 'Хуулах' : 'Copy'; }, 1600); });
    });
    pre.style.position = 'relative'; pre.appendChild(b);
  });
})();
