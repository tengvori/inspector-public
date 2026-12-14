// Hash routing for the static prototypes: #/<path> for English, #/mn/<path> for Mongolian.
import { useEffect, useState } from 'react';
import type { Lang, Tx } from './data';

export interface Route { lang: Lang; path: string; parts: string[]; section: string | null; params: URLSearchParams }

function parse(): Route {
  const [h, q = ''] = (decodeURIComponent(location.hash.replace(/^#/, '')) || '/').split('?');
  const params = new URLSearchParams(q);
  const section = params.get('s');
  const parts = h.split('/').filter(Boolean);
  const lang: Lang = parts[0] === 'mn' ? 'mn' : 'en';
  if (lang === 'mn') parts.shift();
  return { lang, path: '/' + parts.join('/'), parts, section, params };
}

export function useRoute(): Route {
  const [r, setR] = useState(parse);
  useEffect(() => {
    const on = () => { const next = parse(); setR((prev) => { if (prev.path !== next.path && !next.section) window.scrollTo({ top: 0 }); return next; }); };
    addEventListener('hashchange', on); return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => { document.documentElement.lang = r.lang; }, [r.lang]);
  return r;
}

/** When a component runs as a tengvori.com island, prototype routes are mapped to the real site and app. */
export const linkMap: { fn: ((lang: Lang, path: string) => string | null) | null } = { fn: null };
export const href = (lang: Lang, path: string) => linkMap.fn?.(lang, path) ?? '#' + (lang === 'mn' ? '/mn' : '') + (path === '/' ? '/' : path);
export const t = (lang: Lang, x: Tx | string) => (typeof x === 'string' ? x : x[lang]);
export const L = (en: string, mn: string): Tx => ({ en, mn });

/** Scrolls to ?s=<id> once the page for it has rendered. */
export function useSection(section: string | null) {
  useEffect(() => { if (!section) return; const id = requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })); return () => cancelAnimationFrame(id); }, [section]);
}
export const sectionHref = (lang: Lang, id: string) => href(lang, '/') + '?s=' + id;
