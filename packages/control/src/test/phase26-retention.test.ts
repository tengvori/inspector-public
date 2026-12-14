// Phase 2.6: purchased evidence keeps the rights it was bought with. Reproduces the defect found in the external review
// (a completed Contract Inspection whose only credit was used fell back to the free 25 MB storage cap at the first
// cleanup) and pins the retention period and storage allowance of every product at their boundaries. Simulated time,
// synthetic evidence (sparse files: the size is real for the purge, nothing is written to disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../app.js';   // load order: app before retention (circular import)
import { openDb, newId, type Db } from '../db.js';
import { purgeRetention } from '../retention.js';
import { product } from '@tengvori/core';

const DAY = 864e5, MB = 1024 * 1024;
const T0 = Date.parse('2026-06-01T00:00:00Z');
type Prod = 'website_check' | 'delivery' | 'contract' | 'monitoring';

function world() {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p26-'));
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', 'https://shop.example.com', 'accept', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p2', 'o1', 'Blog', 'https://blog.example.com/', 'https://blog.example.com', 'accept', '2026-01-01')").run();
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', '2026-01-01')`).run();
  return { dir, db, done: () => rmSync(dir, { recursive: true, force: true }) };
}
/** A credit or subscription entitlement in a given state. Credits here are fully used (the defect's precondition). */
function entitlement(db: Db, p: Prod, o: { status?: string; used?: boolean; periodEnd?: number; project?: string } = {}) {
  const id = newId(); const sub = p === 'monitoring'; const iso = (t: number) => new Date(t).toISOString();
  db.prepare(`INSERT INTO entitlements (id, org_id, project_id, product_id, kind, status, credits_total, credits_used, period_start, period_end, source, created_at, updated_at)
    VALUES (?, 'o1', ?, ?, ?, ?, ?, ?, ?, ?, 'pilot', ?, ?)`).run(id, sub ? (o.project ?? 'p1') : null, p, sub ? 'subscription' : 'credit', o.status ?? 'active',
    sub ? 0 : 1, sub ? 0 : (o.used === false ? 0 : 1), iso(T0 - 30 * DAY), sub ? iso(o.periodEnd ?? T0) : null, iso(T0 - 30 * DAY), iso(T0 - 30 * DAY));
  return id;
}
/** A finished inspection with `mb` of evidence, charged to `ent` under product `p` (null product = free check). */
function job(w: ReturnType<typeof world>, p: Prod | null, ent: string | null, mb: number, finished = T0, project = 'p1') {
  const id = newId();
  w.db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, product_id, entitlement_id) VALUES (?, 'o1', ?, 'x', 'g', 1, 'completed', ?, ?, ?, ?)`)
    .run(id, project, new Date(finished).toISOString(), new Date(finished).toISOString(), p, ent);
  const d = join(w.dir, 'evidence', id); mkdirSync(d, { recursive: true });
  const fd = openSync(join(d, 'shot.bin'), 'w'); ftruncateSync(fd, Math.round(mb * MB)); closeSync(fd);
  return id;
}
const kept = (w: ReturnType<typeof world>, id: string) => existsSync(join(w.dir, 'evidence', id)) && !(w.db.prepare('SELECT evidence_purged_at FROM jobs WHERE id = ?').get(id) as { evidence_purged_at: string | null }).evidence_purged_at;
const purge = (w: ReturnType<typeof world>, at: number) => purgeRetention(w.db, { dataDir: w.dir }, at);

test('reproduction: a used Contract credit keeps 1, 26 and 100 MB of evidence through the first cleanup (was: free 25 MB cap)', () => {
  const w = world();
  try {
    for (const mb of [1, 26, 100]) {
      const id = job(w, 'contract', entitlement(w.db, 'contract'), mb);
      purge(w, T0 + DAY);
      assert.equal(kept(w, id), true, `${mb} MB of purchased Contract evidence must survive day 1`);
    }
  } finally { w.done(); }
});

const RIGHTS: [Prod, number][] = [['website_check', 30], ['delivery', 90], ['contract', 180], ['monitoring', 90]];
for (const [p, days] of RIGHTS) {
  test(`${p}: evidence is kept for ${days} days after the inspection, after its credit is used or its subscription ended (day ${days - 1}, ${days}, ${days + 1})`, () => {
    assert.equal(product(p).limits.evidenceDays, days, 'the catalog states the advertised period');
    for (const [at, expect] of [[days - 1, true], [days, false], [days + 1, false]] as const) {
      const w = world();
      try {
        const ent = p === 'website_check' ? null : entitlement(w.db, p, p === 'monitoring' ? { periodEnd: T0 + 5 * DAY } : {});
        const id = job(w, p === 'website_check' ? null : p, ent, 1);
        purge(w, T0 + at * DAY);
        assert.equal(kept(w, id), expect, `day ${at}: ${expect ? 'kept' : 'removed'}`);
      } finally { w.done(); }
    }
  });
}

for (const [p] of RIGHTS) {
  const cap = product(p).limits.evidenceMb;
  test(`${p}: storage allowance ${cap} MB — below and exactly at it nothing is removed; above it the rule for this product applies`, () => {
    for (const [mb, label] of [[cap - 1, 'below'], [cap, 'at'], [cap + 1, 'above']] as const) {
      const w = world();
      try {
        const ent = p === 'website_check' ? null : entitlement(w.db, p, p === 'monitoring' ? { periodEnd: T0 + 5 * DAY } : {});
        const id = job(w, p === 'website_check' ? null : p, ent, mb);
        purge(w, T0 + DAY);
        // free checks share one pool and the oldest goes first; a purchased inspection is never cut for size
        const expect = label !== 'above' || p !== 'website_check';
        assert.equal(kept(w, id), expect, `${label} (${mb} MB)`);
      } finally { w.done(); }
    }
  });
}

test('several purchased inspections in one workspace: each keeps its own allowance; none is deleted because another used storage', () => {
  const w = world();
  try {
    const a = job(w, 'contract', entitlement(w.db, 'contract'), 450, T0 - 2 * DAY);
    const b = job(w, 'contract', entitlement(w.db, 'contract'), 450, T0 - DAY);
    const c = job(w, 'delivery', entitlement(w.db, 'delivery'), 190, T0, 'p2');
    const free = job(w, null, null, 20, T0);
    purge(w, T0 + DAY);
    assert.deepEqual([a, b, c, free].map((id) => kept(w, id)), [true, true, true, true]);
  } finally { w.done(); }
});

test('free checks share the free pool (oldest first) and never push out purchased evidence', () => {
  const w = world();
  try {
    const paid = job(w, 'delivery', entitlement(w.db, 'delivery'), 150, T0 - 3 * DAY);
    const f1 = job(w, null, null, 15, T0 - 2 * DAY), f2 = job(w, null, null, 15, T0 - DAY);
    purge(w, T0 + DAY);
    assert.deepEqual([paid, f1, f2].map((id) => kept(w, id)), [true, false, true], 'the older free check went; the paid one is untouched');
  } finally { w.done(); }
});

test('monitoring runs share their subscription\'s allowance (oldest run first), separately per subscription', () => {
  const w = world();
  try {
    const s1 = entitlement(w.db, 'monitoring', { periodEnd: T0 + 20 * DAY, project: 'p1' });
    const s2 = entitlement(w.db, 'monitoring', { periodEnd: T0 + 20 * DAY, project: 'p2' });
    const r1 = job(w, 'monitoring', s1, 600, T0 - 2 * DAY), r2 = job(w, 'monitoring', s1, 600, T0 - DAY);
    const r3 = job(w, 'monitoring', s2, 900, T0 - DAY, 'p2');
    purge(w, T0 + DAY);
    assert.deepEqual([r1, r2, r3].map((id) => kept(w, id)), [false, true, true]);
  } finally { w.done(); }
});

test('a withdrawn charge (revoked or refunded before use) carries no purchased rights: the free period and pool apply', () => {
  const w = world();
  try {
    const id = job(w, 'contract', entitlement(w.db, 'contract', { status: 'revoked' }), 1);
    purge(w, T0 + 31 * DAY);
    assert.equal(kept(w, id), false, 'a revoked charge falls back to 30 days');
  } finally { w.done(); }
});

test('expiry still applies to purchased evidence at the end of its period, whatever the workspace buys later', () => {
  const w = world();
  try {
    const old = job(w, 'delivery', entitlement(w.db, 'delivery'), 5);
    entitlement(w.db, 'contract', { used: false });   // an unused Contract credit bought later
    purge(w, T0 + 179 * DAY);
    // the workspace's current plan (Contract, 180 days) extends older evidence, as before; it is never shortened
    assert.equal(kept(w, old), true);
    purge(w, T0 + 181 * DAY);
    assert.equal(kept(w, old), false);
  } finally { w.done(); }
});

test('dry run (release preflight) reports exactly what the real run removes, and changes no file or row', () => {
  const w = world();
  try {
    const expired = job(w, 'delivery', entitlement(w.db, 'delivery'), 3, T0 - 100 * DAY);
    const f1 = job(w, null, null, 15, T0 - 2 * DAY), f2 = job(w, null, null, 15, T0 - DAY);
    const paid = job(w, 'contract', entitlement(w.db, 'contract'), 40, T0);
    const before = JSON.stringify(w.db.prepare('SELECT id, evidence_purged_at FROM jobs ORDER BY id').all());
    const dry = purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY, { dryRun: true });
    assert.equal(JSON.stringify(w.db.prepare('SELECT id, evidence_purged_at FROM jobs ORDER BY id').all()), before, 'no row changed');
    assert.deepEqual([expired, f1, f2, paid].map((id) => kept(w, id)), [true, true, true, true], 'no file removed');
    assert.deepEqual({ ev: dry.evidence, ex: dry.detail!.expiredJobs, cap: dry.detail!.overCapJobs, kept: dry.detail!.keptJobs }, { ev: 2, ex: 1, cap: 1, kept: 2 });
    assert.equal(dry.detail!.evidenceBytes, 18 * MB, 'expired 3 MB + the older free check 15 MB');
    const real = purgeRetention(w.db, { dataDir: w.dir }, T0 + DAY);
    assert.equal(real.evidence, dry.evidence);
    assert.deepEqual([expired, f1, f2, paid].map((id) => kept(w, id)), [false, false, true, true]);
  } finally { w.done(); }
});
