// The tengvori.com islands and their wiring, shared by the browser bundle (island.tsx) and the build-time renderer
// (island-ssr.tsx), so the HTML written at build time and the tree the browser hydrates are the same.
import { StrictMode, type ComponentType } from 'react';
import { MotionConfig } from 'motion/react';
import type { Lang } from '../shared/data';
import { Workbench } from './Workbench';
import { Ask, Diff, Home, Lanes, embed, links } from './Home';
import { linkMap } from '../shared/router';
import Pricing from './Pricing';
import Showcase from './Showcase';

embed();
links.report = (l) => (l === 'mn' ? '/mn' : '') + '/example-report/';
const APP = 'https://app.tengvori.com';
linkMap.fn = (l, path) => {
  const p = l === 'mn' ? '/mn' : '';
  if (path.startsWith('/app/new')) return APP + '/signup';
  if (path.startsWith('/app/report')) return p + '/example-report/';
  if (path.startsWith('/app')) return APP + '/login';
  if (path === '/pricing') return p + '/pricing/';
  if (path === '/') return p + '/';
  return null;
};
const SiteHome = ({ lang: l }: { lang: Lang }) => <Home route={{ lang: l, path: '/', parts: [], section: null, params: new URLSearchParams() }} />;
const SitePricing = ({ lang: l }: { lang: Lang }) => <Pricing route={{ lang: l, path: '/pricing', parts: ['pricing'], section: null, params: new URLSearchParams() }} />;
export const PARTS: Record<string, ComponentType<{ lang: Lang }>> = { 'tv-home': SiteHome, 'tv-pricing': SitePricing, 'tv-showcase': Showcase, 'tv-workbench': Workbench, 'tv-ask': Ask, 'tv-diff': Diff, 'tv-lanes': Lanes };
/** Class of the element the island renders into (inside the shadow root). */
export const mountClass = (id: string, dark: boolean) => 'tvb' + (dark ? ' dark' : '') + (id === 'tv-home' || id === 'tv-pricing' || id === 'tv-showcase' ? ' full' : '');
export const tree = (id: string, lang: Lang) => { const Part = PARTS[id]!; return <StrictMode><MotionConfig reducedMotion="user"><Part lang={lang} /></MotionConfig></StrictMode>; };
