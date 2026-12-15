// Phase 2.7 (independent review of c8400f3, finding 2): evidence over a pool's storage allowance is removed strictly
// oldest first. Reproduced before the fix: Monitoring 1000 MiB with 100/500/600 MiB (oldest to newest) kept 100 and 600
// and removed 500; free 25 MiB with 3/11/15 kept 3 and 15 and removed 11 (the purge skipped a run that did not fit and
// then kept a smaller, older one). Sparse synthetic files; nothing of a customer is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../app.js';   // load order: app before retention (circular import)
import { openDb, newId, type Db } from '../db.js';
import { purgeRetention } from '../retention.js';

const DAY = 864e5, MB = 1024 * 1024, T0 = Date.parse('2026-06-01T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString();

function world() {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p27-'));
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  for (const p of ['p1', 'p2']) db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES (?, 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', '2026-01-01')").run(p);
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', '2026-01-01')`).run();
  return { dir, db, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const sub = (db: Db, project = 'p1') => { const id = newId(); db.prepare(`INSERT INTO entitlements (id, org_id, project_id, product_id, kind, status, period_start, period_end, source, created_at, updated_at) VALUES (?, 'o1', ?, 'monitoring', 'subscription', 'active', ?, ?, 'pilot', ?, ?)`).run(id, project, iso(T0 - DAY), iso(T0 + 29 * DAY), iso(T0), iso(T0)); return id; };
/** Runs with the given sizes, oldest first, `gap` ms apart (0 = the same finishing time). */
function runs(w: ReturnType<typeof world>, sizes: number[], ent: string | null, o: { gap?: number; project?: string } = {}) {
  return sizes.map((mb, i) => {
    const id = `${String(i).padStart(4, '0')}${newId()}`.slice(0, 16); const t = iso(T0 - (sizes.length - i) * (o.gap ?? 1000));
    w.db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, product_id, entitlement_id) VALUES (?, 'o1', ?, 'x', 'g', 1, 'completed', ?, ?, ?, ?)`).run(id, o.project ?? 'p1', t, t, ent ? 'monitoring' : null, ent);
    const d = join(w.dir, 'evidence', id); mkdirSync(d, { recursive: true });
    const fd = openSync(join(d, 's.bin'), 'w'); ftruncateSync(fd, Math.round(mb * MB)); closeSync(fd);
    return id;
  });
}
const keptMap = (w: ReturnType<typeof world>, ids: string[]) => ids.map((id) => existsSync(join(w.dir, 'evidence', id)));

for (const [name, sizes, want, monitoring] of [
  ['review case: Monitoring 1000 MiB, 100/500/600', [100, 500, 600], [false, false, true], true],
  ['review case: free 25 MiB, 3/11/15', [3, 11, 15], [false, false, true], false],
  ['Monitoring: everything fits, nothing removed', [100, 300, 590], [true, true, true], true],
  ['Monitoring: exactly at the allowance is kept', [400, 600], [true, true], true],
  ['Monitoring: one byte over removes the oldest', [400, 600 + 1 / MB], [false, true], true],
  ['Monitoring: the latest run alone over the allowance stays, all older go', [10, 20, 1200], [false, false, true], true],
  ['free: a newest run alone over the allowance is removed with every older one', [1, 2, 30], [false, false, false], false],
  ['free: small older runs never jump the queue', [1, 1, 20, 6], [false, false, false, true], false],
] as const) {
  test(`oldest first — ${name}`, () => {
    const w = world();
    try {
      const ids = runs(w, [...sizes], monitoring ? sub(w.db) : null);
      purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY);
      assert.deepEqual(keptMap(w, ids), [...want]);
    } finally { w.done(); }
  });
}

test('same finishing time: the order is stable (later id = newer) and the dry run makes exactly the real decisions', () => {
  const w = world();
  try {
    const ids = runs(w, [10, 10, 10, 10], null, { gap: 0 });
    const dry = purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY, { dryRun: true });
    assert.deepEqual(keptMap(w, ids), [true, true, true, true], 'a dry run removes nothing');
    const real = purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY);
    assert.deepEqual(keptMap(w, ids), [false, false, true, true]);
    assert.equal(dry.evidence, real.evidence); assert.equal(dry.detail!.overCapJobs, 2); assert.equal(dry.detail!.evidenceBytes, 20 * MB);
    assert.equal(purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY).evidence, 0, 'a second run removes nothing more');
  } finally { w.done(); }
});

test('two subscriptions of two projects are separate pools; one never removes the other\'s evidence', () => {
  const w = world();
  try {
    const a = runs(w, [600, 600], sub(w.db, 'p1'));
    const b = runs(w, [300, 300], sub(w.db, 'p2'), { project: 'p2' });
    purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY);
    assert.deepEqual([...keptMap(w, a), ...keptMap(w, b)], [false, true, true, true]);
  } finally { w.done(); }
});
