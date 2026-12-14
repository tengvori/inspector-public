// Claims drift (phase 2.6): every place that states a plan limit to the public says what the catalog says, so a change
// to packages/core/src/catalog.ts that is not carried to the site, the docs (EN/MN) or the pricing island fails here.
// Sources checked: the island's catalog snapshot (apps/reboot/src/shared/data.json), the docs limit tables (EN, MN),
// and the catalog's own "includes" sentences.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOG, minutesPerInspection, product } from '@tengvori/core';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (p: string) => readFileSync(ROOT + p, 'utf8');
const dash = (n: number) => (n ? String(n) : '—');

test('the pricing island uses the current catalog (data.json snapshot = catalog)', () => {
  const snap = (JSON.parse(read('apps/reboot/src/shared/data.json')) as { catalog: { id: string; priceUsd: number; status: string; limits: Record<string, number>; features: Record<string, boolean> }[] }).catalog;
  assert.equal(snap.length, CATALOG.length);
  for (const p of CATALOG) {
    const s = snap.find((x) => x.id === p.id)!; const l = p.limits;
    assert.ok(s, p.id);
    assert.equal(s.priceUsd, p.priceUsd, `${p.id} price`); assert.equal(s.status, p.status, `${p.id} status`);
    assert.deepEqual(s.features, p.features, `${p.id} features`);
    assert.deepEqual(s.limits, { pages: l.pagesPerInspection, roles: l.testRoles, retests: l.retests, apiChecks: l.apiChecks, documents: l.contractDocuments, contractPages: l.contractPages,
      evidenceDays: l.evidenceDays, scheduledPerMonth: l.scheduledPerMonth, evidenceMb: l.evidenceMb, browserMinutes: minutesPerInspection(p), sourceFiles: l.sourceFiles, repositoryMb: l.repositoryMb }, `${p.id} limits (run: node apps/reboot/scripts/data.mjs)`);
  }
});

test('the docs limit tables (EN and MN) state the catalog values: pages, browser time, roles, API checks', () => {
  const expect = (['website_check', 'delivery', 'contract', 'monitoring'] as const).map((id) => { const p = product(id); return [String(p.limits.pagesPerInspection), minutesPerInspection(p), dash(p.limits.testRoles), dash(p.limits.apiChecks)]; });
  for (const [file, min] of [['apps/site/docs.mjs', 'min'], ['apps/site/docs-mn.mjs', 'мин']] as const) {
    const src = read(file);
    const rows = [...src.matchAll(/\[\s*'[^']+',\s*'(\d+)',\s*'(\d+) ([^']+)',\s*'([^']+)',\s*'([^']+)'\s*\]/g)].map((m) => [m[1], Number(m[2]), m[4], m[5], m[3]]);
    assert.equal(rows.length, 4, `${file}: four plan rows`);
    rows.forEach((r, i) => { assert.deepEqual(r.slice(0, 4), expect[i], `${file} row ${i + 1}`); assert.equal(r[4], min); });
  }
});

test('the catalog\'s own sentences agree with its numbers', () => {
  const words = (id: Parameters<typeof product>[0]) => product(id).includes.map((x) => x.en).join(' | ');
  for (const id of ['website_check', 'delivery'] as const) assert.match(words(id), new RegExp(`Up to ${product(id).limits.pagesPerInspection} pages`), id);
  assert.match(words('delivery'), new RegExp(`up to ${product('delivery').limits.testRoles} roles`));
  assert.match(words('delivery'), new RegExp(`${product('delivery').limits.retests} retests`));
  assert.match(words('monitoring'), new RegExp(`${product('monitoring').limits.scheduledPerMonth} scheduled inspections a month`));
  assert.equal(product('website_check').limits.retests, 0, 'a free check has no included retests (it is simply run again)');
});
