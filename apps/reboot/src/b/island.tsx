// tengvori.com islands (design B): the interactive parts of the site, in shadow roots so the site's stylesheet and the
// island's Tailwind build never touch each other. The site build writes each island's HTML into a declarative shadow
// root (island-ssr.tsx), so the page is complete before this script runs: here React only takes it over (hydration).
// A browser without declarative shadow DOM shows the light-DOM fallback until the island is rendered here from scratch.
import { createRoot, hydrateRoot } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import css from './island.css?inline';
import type { Lang } from '../shared/data';
import { PARTS, mountClass, tree } from './island-parts';

const lang: Lang = document.documentElement.lang === 'mn' ? 'mn' : 'en';
let hydrating = false;
for (const id of Object.keys(PARTS)) {
  const host = document.getElementById(id);
  if (!host || host.dataset.live) continue;
  const pre = [...(host.shadowRoot?.children ?? [])].find((e): e is HTMLElement => e.classList.contains('tvb'));
  if (pre) {
    // the HTML is already on screen: entrance animations must not replay while React takes it over
    MotionGlobalConfig.skipAnimations = hydrating = true;
    hydrateRoot(pre, tree(id, lang));
  } else {
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const style = document.createElement('style'); style.textContent = css; root.append(style);
    const mount = document.createElement('div'); mount.className = mountClass(id, host.dataset.theme === 'dark'); mount.lang = lang; root.append(mount);
    createRoot(mount).render(tree(id, lang));
  }
  host.dataset.live = '1';
}
if (hydrating) requestAnimationFrame(() => requestAnimationFrame(() => { MotionGlobalConfig.skipAnimations = false; }));
