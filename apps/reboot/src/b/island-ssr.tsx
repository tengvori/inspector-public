// Build-time HTML of the tengvori.com islands (run by apps/site/build.mjs): each island is rendered to a declarative
// shadow root with its stylesheet, so search engines and the first paint get the full section before any JavaScript.
// Until the browser bundle takes over, elements that start an entrance animation are shown in their final state.
import { renderToString } from 'react-dom/server';
import css from './island.css?inline';
import type { Lang } from '../shared/data';
import { mountClass, tree } from './island-parts';

const PRE = ':host(:not([data-live])) [style*="opacity:0"]{opacity:1!important;transform:none!important}:host(:not([data-live])) [style*="height:0"]{height:auto!important}';
export function shadow(id: string, lang: Lang, dark = true): string {
  const html = renderToString(tree(id, lang));
  return `<template shadowrootmode="open"><style>${css}${PRE}</style><div class="${mountClass(id, dark)}" lang="${lang}">${html}</div></template>`;
}
