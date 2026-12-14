// Build-time HTML of the design B islands (apps/reboot src/b/island-ssr.tsx, built by vite.island-ssr.config.ts): each
// host gets a declarative shadow root with the island already rendered, so crawlers and the first paint see the whole
// section and nothing moves when the browser bundle takes over. The light-DOM fallback stays for browsers without
// declarative shadow DOM.
import { shadow } from './src/island-ssr/island-ssr.mjs';
export const dsd = (id, lang) => shadow(id, lang, true);
