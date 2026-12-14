// Renderer for the public content routes. Each entry in copy-en.mjs / copy-mn.mjs describes one real page:
// its metadata, hero, sections, scope limits, questions and onward links. Nothing here invents capabilities —
// every status line comes from the copy files, which follow the product as it is actually built.
import { APP, SITE, esc, icon, page, sec, head, band, related, limits, faqBlock, heroSection } from './lib.mjs';

// ── dark product visuals used in page heroes ────────────────────────────────
function viz(v) {
  if (!v) return '';
  // a genuine screen of the application (scripts/app-shots.mjs: the real app inspecting a fictional test clinic)
  if (v.kind === 'shot') return `<figure class="vz-shot"><img src="/assets/shots/${esc(v.file)}" alt="${esc(v.alt)}" width="1440" height="900" loading="eager" decoding="async"><figcaption class="vz-note">${esc(v.note)}</figcaption></figure>`;
  if (v.kind === 'rows') {
    return `<p class="vz-head">${esc(v.head)}</p>${v.rows.map(([label, state, tag]) => `<div class="vz-row"><b>${esc(label)}</b><span class="vz-tag vz-${state}">${esc(tag)}</span></div>`).join('')}${v.note ? `<p class="vz-note">${esc(v.note)}</p>` : ''}`;
  }
  if (v.kind === 'steps') {
    return `<p class="vz-head">${esc(v.head)}</p>${v.rows.map(([label, pct]) => `<div class="vz-row" style="display:block"><b>${esc(label)}</b><span class="vz-bar"><i style="width:${pct}%"></i></span></div>`).join('')}${v.note ? `<p class="vz-note">${esc(v.note)}</p>` : ''}`;
  }
  if (v.kind === 'code') {
    return `<p class="vz-head">${esc(v.head)}</p><pre class="vz-code">${esc(v.body)}</pre>${v.note ? `<p class="vz-note">${esc(v.note)}</p>` : ''}`;
  }
  return '';
}

// ── section kinds ───────────────────────────────────────────────────────────
function section(s, lang) {
  const h = s.h2 ? head(s.h2, s.p) : '';
  if (s.k === 'cards') return sec(`${h}<div class="cards3">${s.items.map(([ic, t, d]) => `<article class="card plain reveal">${icon(ic)}<h3>${esc(t)}</h3><p>${esc(d)}</p></article>`).join('')}</div>`, { alt: s.alt });
  if (s.k === 'feat') return sec(`${h}<div class="feat">${s.items.map(([ic, t, d]) => `<article class="reveal">${icon(ic)}<h3>${esc(t)}</h3><p>${esc(d)}</p></article>`).join('')}</div>`, { alt: s.alt });
  if (s.k === 'tl') return sec(`${h}<ol class="tl">${s.items.map(([t, d]) => `<li class="reveal"><h3>${esc(t)}</h3><p>${esc(d)}</p></li>`).join('')}</ol>`, { alt: s.alt });
  if (s.k === 'split') return sec(`<div class="split"><div><h2>${esc(s.h2)}</h2>${s.p ? `<p class="lede">${esc(s.p)}</p>` : ''}${s.ticks ? `<ul class="ticks">${s.ticks.map((x) => `<li>${icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul>` : ''}${s.cta ? `<div class="ctas"><a class="btn" href="${s.cta[0]}">${esc(s.cta[1])}</a></div>` : ''}</div><div class="phero-viz reveal">${viz(s.viz)}</div></div>`, { alt: s.alt });
  if (s.k === 'table') return sec(`${h}<div class="tblwrap"><table class="tbl"><thead><tr>${s.cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${s.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${s.note ? `<p class="fine" style="margin-top:14px">${esc(s.note)}</p>` : ''}`, { alt: s.alt });
  if (s.k === 'prose') return sec(`<div class="prose narrow-wrap">${s.h2 ? `<h2>${esc(s.h2)}</h2>` : ''}${s.items.map(([t, d]) => `<h3>${esc(t)}</h3><p>${esc(d)}</p>`).join('')}</div>`, { alt: s.alt });
  if (s.k === 'ticks') return sec(`${h}<ul class="ticks">${s.items.map((x) => `<li>${icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul>`, { alt: s.alt });
  if (s.k === 'html') return sec(`${h}${s.body}`, { alt: s.alt });
  return '';
}

/** Build every content route for one language. `extra` carries HTML produced elsewhere (plans, changelog). */
export function contentPages(lang, copy, extra = {}) {
  const p = lang === 'mn' ? '/mn' : '';
  // The documentation and external or mail links are shared by both languages; everything else is prefixed.
  const L = (href) => (/^(https?:|mailto:)/.test(href) ? href : p + href);
  const out = new Map();
  for (const [key, c] of Object.entries(copy.pages)) {
    const url = `${p}${c.url}`;
    const trail = (c.trail ?? []).map(([href, label]) => [`${p}${href}`, label]);
    const sections = (c.sections ?? []).map((s) => (s.k === 'slot' ? (extra[s.slot] ?? '') : section(s, lang))).join('\n');
    // each page family gets its own head composition (overnight redesign); the content itself is unchanged
    const family = /^\/product\//.test(c.url) || c.url === '/developers/' ? 'product' : c.url === '/how-it-works/' ? 'how' : c.url === '/pricing/' ? 'pricing'
      : /^\/solutions\//.test(c.url) ? 'solution' : c.url === '/security/' ? 'trust' : 'doc';
    const body = [
      heroSection(lang, {
        eyebrow: c.eyebrow, h1: c.h1, lede: c.lede, note: c.note, family, trail: [...trail],
        ctas: (c.ctas ?? []).map(([href, label, ghost]) => [L(href), label, ghost]),
        viz: viz(c.viz),
      }),
      sections,
      c.limits ? sec(limits(lang, c.limits), { alt: true }) : '',
      c.faq ? sec(`${head(copy.ui.questions)}<div class="narrow-wrap">${faqBlock(lang, c.faq)}</div>`) : '',
      c.related ? related(lang, c.related.map(([href, t, d]) => [L(href), t, d])) : '',
      c.band && family !== 'doc' ? band(lang, { ...c.band, href: L(c.band.href), href2: c.band.href2 ? L(c.band.href2) : undefined }) : '',
    ].join('\n');
    out.set(url, page(lang, {
      url, title: c.title, description: c.desc, body, trail, crumbsInHead: true,
      alt: lang === 'mn' ? c.url : `/mn${c.url}`,
    }));
  }
  return out;
}

export { viz };
