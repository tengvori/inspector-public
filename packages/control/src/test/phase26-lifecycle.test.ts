// Phase 2.6: the purchase-to-expiration lifecycle through the real services — payment events (mocked provider payloads
// through applyEvent), charging (chargeFor), unfinished-job credit restoration (finishJob → restoreUnusedCredit),
// retention (purgeRetention), deletion (deleteProject, ledgered) and a backup restore (file copy, as in phase 2.1).
// Evidence is synthetic (sparse files); time is simulated for retention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, existsSync, ftruncateSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { withDir, tenant, backup, restore } from './p21-helpers.js';
import { finishJob, leaseJob, newId, setSetting, type Db } from '../db.js';
import { applyEvent, chargeFor, currentPlan, effectiveStatus } from '../billing.js';
import { deleteProject, purgeRetention } from '../retention.js';
import { signedInFor } from '../app.js';
import { websiteCheckPlan, type InspectionPlan } from '@tengvori/core';

const DAY = 864e5, MB = 1024 * 1024;
const iso = (t: number) => new Date(t).toISOString();
const PAID: InspectionPlan = { ...websiteCheckPlan('p1', 1), access: [{ role: 'Patient', loginPath: '/login', allowed: ['/account'], denied: ['/admin'], crawl: false }] } as never;

function setup(db: Db) {
  tenant(db, 'o1', 'u1', 'a@example.test');
  for (const p of ['p1', 'p2']) db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES (?, 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(p, iso(Date.now()));
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', ?)`).run(iso(Date.now()));
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_contract: 'contract', prod_monitor: 'monitoring' }), 'test');
}
const order = (db: Db, id: string, prod: string) => applyEvent(db, { type: 'order.paid', data: { id, product_id: prod, metadata: { org_id: 'o1' } } });
/** Charge an inspection like the app does, then run it to an end state with `mb` of evidence. */
function inspect(db: Db, dir: string, project: string, mb: number, end: 'completed' | 'failed' = 'completed', checksRun = 5, retestOf: string | null = null) {
  const ch = chargeFor(db, 'o1', 'https://a.example', PAID, retestOf, project);
  const id = newId();
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, product_id, entitlement_id, retest_of, mode, charge_kind) VALUES (?, 'o1', ?, 'x', 'g', 1, 'queued', ?, ?, ?, ?, 'approved', ?)`)
    .run(id, project, iso(Date.now()), ch.productId, ch.entitlementId, retestOf, ch.entitlementId ? ch.kind : null);
  const lease = leaseJob(db, 'w1'); assert.equal(lease?.id, id);
  finishJob(db, id, 'w1', end, end === 'failed' ? 'worker crashed' : 'completed', { checksRun: end === 'failed' ? 0 : checksRun });
  const d = join(dir, 'evidence', id); mkdirSync(d, { recursive: true });
  const fd = openSync(join(d, 'shot.bin'), 'w'); ftruncateSync(fd, Math.round(mb * MB)); closeSync(fd);
  return { id, ...ch };
}
const kept = (db: Db, dir: string, id: string) => existsSync(join(dir, 'evidence', id)) && !(db.prepare('SELECT evidence_purged_at FROM jobs WHERE id = ?').get(id) as { evidence_purged_at: string | null }).evidence_purged_at;
const credits = (db: Db, ext: string) => ({ ...(db.prepare('SELECT credits_total t, credits_used u, status s FROM entitlements WHERE external_id = ?').get(ext) as { t: number; u: number; s: string }) });

test('one-time purchase → credit used → zero credits: the purchased evidence keeps 500 MB and 180 days', withDir('p26-onetime', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    assert.equal(order(db, 'ord_c1', 'prod_contract'), 'credit added');
    const run = inspect(db, dir, 'p1', 480);
    assert.equal(run.productId, 'contract');
    assert.deepEqual(credits(db, 'ord_c1'), { t: 1, u: 1, s: 'active' }, 'the only credit is used');
    assert.equal(currentPlan(db, 'o1').product.id, 'website_check', 'the workspace is back on the free plan');
    purgeRetention(db, { dataDir: dir }, Date.now() + DAY);
    assert.equal(kept(db, dir, run.id), true, 'the purchased evidence stays after the credit is gone');
    purgeRetention(db, { dataDir: dir }, Date.now() + 179 * DAY);
    assert.equal(kept(db, dir, run.id), true, 'day 179');
    purgeRetention(db, { dataDir: dir }, Date.now() + 181 * DAY);
    assert.equal(kept(db, dir, run.id), false, 'day 181');
  } finally { db.close(); }
}));

test('multiple purchases and projects: each inspection keeps its own rights; later inspections never delete earlier purchased evidence', withDir('p26-multi', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_d1', 'prod_delivery'); order(db, 'ord_c1', 'prod_contract');
    const a = inspect(db, dir, 'p1', 190); const b = inspect(db, dir, 'p2', 490);
    assert.deepEqual([a.productId, b.productId].sort(), ['contract', 'delivery']);
    const free = inspect.call(null, db, dir, 'p1', 0.5);   // no credit left: paid features are refused
    assert.fail(`charged without credit: ${free.productId}`);
  } catch (e) {
    if ((e as { status?: number }).status !== 402) throw e;
  }
  try {
    const ids = (db.prepare("SELECT id FROM jobs WHERE org_id = 'o1'").all() as { id: string }[]).map((r) => r.id);
    purgeRetention(db, { dataDir: dir }, Date.now() + DAY);
    assert.deepEqual(ids.map((id) => kept(db, dir, id)), ids.map(() => true));
  } finally { db.close(); }
}));

test('refund: before use the credit is withdrawn and cannot be charged; after use the inspection keeps its rights (refund policy recorded, not a deletion)', withDir('p26-refund', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_d1', 'prod_delivery');
    assert.equal(applyEvent(db, { type: 'order.refunded', data: { id: 'ord_d1' } }), 'credit revoked if unused');
    assert.equal(credits(db, 'ord_d1').s, 'revoked');
    assert.throws(() => inspect(db, dir, 'p1', 1), (e: { status?: number }) => e.status === 402, 'a refunded credit cannot be used');
    order(db, 'ord_d2', 'prod_delivery');
    const run = inspect(db, dir, 'p1', 150);
    applyEvent(db, { type: 'order.refunded', data: { id: 'ord_d2' } });
    assert.equal(credits(db, 'ord_d2').s, 'active', 'an already used credit is not withdrawn');
    purgeRetention(db, { dataDir: dir }, Date.now() + 89 * DAY);
    assert.equal(kept(db, dir, run.id), true);
  } finally { db.close(); }
}));

test('failed inspection: the credit comes back, and the failed job carries no purchased storage of its own', withDir('p26-failed', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_c1', 'prod_contract');
    const bad = inspect(db, dir, 'p1', 0.2, 'failed');
    assert.deepEqual(credits(db, 'ord_c1'), { t: 1, u: 0, s: 'active' }, 'credit restored');
    const good = inspect(db, dir, 'p1', 300);
    assert.equal(good.entitlementId, bad.entitlementId, 'the restored credit pays the next run');
    purgeRetention(db, { dataDir: dir }, Date.now() + DAY);
    assert.equal(kept(db, dir, good.id), true);
  } finally { db.close(); }
}));

test('retest: included retests use the original charge and keep the purchased rights', withDir('p26-retest', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_d1', 'prod_delivery');
    const first = inspect(db, dir, 'p1', 100);
    const re = inspect(db, dir, 'p1', 100, 'completed', 5, first.id);
    assert.equal(re.entitlementId, first.entitlementId, 'included retest');
    purgeRetention(db, { dataDir: dir }, Date.now() + 2 * DAY);
    assert.deepEqual([first.id, re.id].map((id) => kept(db, dir, id)), [true, true]);
  } finally { db.close(); }
}));

test('subscription cancellation and expiration: monitoring evidence keeps 90 days after the subscription ends', withDir('p26-sub', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    const start = Date.now() - DAY, end = Date.now() + 29 * DAY;
    applyEvent(db, { type: 'subscription.active', data: { id: 'sub_1', status: 'active', product_id: 'prod_monitor', current_period_start: iso(start), current_period_end: iso(end), metadata: { org_id: 'o1', project_id: 'p1' } } });
    const run = inspect(db, dir, 'p1', 600);
    assert.equal(run.productId, 'monitoring');
    assert.equal(applyEvent(db, { type: 'subscription.canceled', data: { id: 'sub_1' } }), 'cancelled at period end');
    const sub = db.prepare("SELECT * FROM entitlements WHERE external_id = 'sub_1'").get() as never;
    assert.equal(effectiveStatus(sub, end + DAY), 'expired', 'after the period it has ended');
    purgeRetention(db, { dataDir: dir }, Date.now() + 60 * DAY);
    assert.equal(kept(db, dir, run.id), true, 'day 60, subscription long over');
    purgeRetention(db, { dataDir: dir }, Date.now() + 91 * DAY);
    assert.equal(kept(db, dir, run.id), false, 'day 91');
  } finally { db.close(); }
}));

test('workspace downgrade (revoked subscription) does not cut purchased one-time evidence', withDir('p26-downgrade', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_c1', 'prod_contract');
    const run = inspect(db, dir, 'p1', 450);
    applyEvent(db, { type: 'subscription.active', data: { id: 'sub_1', status: 'active', product_id: 'prod_monitor', current_period_start: iso(Date.now()), current_period_end: iso(Date.now() + 30 * DAY), metadata: { org_id: 'o1', project_id: 'p2' } } });
    applyEvent(db, { type: 'subscription.revoked', data: { id: 'sub_1' } });
    purgeRetention(db, { dataDir: dir }, Date.now() + 100 * DAY);
    assert.equal(kept(db, dir, run.id), true);
  } finally { db.close(); }
}));

test('explicit deletion request wins over purchased retention; a backup restore does not bring the evidence back', withDir('p26-delete', (dir, path) => {
  let db = openDb(path); setup(db);
  const cfg = { dataDir: dir };
  try {
    order(db, 'ord_c1', 'prod_contract');
    const run = inspect(db, dir, 'p1', 50);
    backup(db, path, join(dir, 'backup.db'));
    deleteProject(db, cfg, 'p1', 'u1');
    assert.equal(existsSync(join(dir, 'evidence', run.id)), false, 'deleted at once, 180 days notwithstanding');
    db.close();
    db = restore(join(dir, 'backup.db'), path);
    // the restored database still lists the job, but its files are gone and the ledger re-applies the deletion at start
    purgeRetention(db, cfg, Date.now() + DAY);
    assert.equal(existsSync(join(dir, 'evidence', run.id)), false);
  } finally { db.close(); }
}));

test('evidence deletion at the end of the period also removes the job log; the report stays', withDir('p26-evidence', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_d1', 'prod_delivery');
    const run = inspect(db, dir, 'p1', 5);
    purgeRetention(db, { dataDir: dir }, Date.now() + 91 * DAY);
    const j = db.prepare('SELECT evidence_purged_at, report_json FROM jobs WHERE id = ?').get(run.id) as { evidence_purged_at: string | null; report_json: string | null };
    assert.ok(j.evidence_purged_at); assert.ok(j.report_json, 'the report stays until the project is deleted');
    assert.equal((db.prepare('SELECT COUNT(*) n FROM job_events WHERE job_id = ?').get(run.id) as { n: number }).n, 0);
  } finally { db.close(); }
}));

// openDb is imported last so the circular import order (app before retention) set by p21-helpers holds
import { openDb } from '../db.js';

test('an included retest built from the latest approvals ("fresh") keeps the purchased limits after the credit is used', withDir('p26-fresh-retest', (dir, path) => {
  const db = openDb(path); setup(db);
  try {
    const later = iso(Date.now() + 30 * DAY);
    for (const r of ['Patient', 'Staff']) db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, added_by_kind, added_at, expires_at) VALUES (?, 'o1', 'p1', ?, '/login', 'sealed', '[]', '[]', 'developer', ?, ?)`).run(newId(), r, iso(Date.now()), later);
    const cfg = { targetPolicy: 'open' } as never;
    const p = { id: 'p1', org_id: 'o1', origin: 'https://a.example' };
    const grant = { ...(PAID as never as { access: unknown }), actionClass: 'signin' } as never;
    order(db, 'ord_d1', 'prod_delivery');
    assert.equal(signedInFor(db, cfg, p, grant).access.length, 2, 'Delivery includes 3 roles');
    const first = inspect(db, dir, 'p1', 10);
    assert.equal(currentPlan(db, 'o1').product.id, 'website_check');
    assert.equal(signedInFor(db, cfg, p, grant, first.id).access.length, 2, 'the included retest keeps the Delivery roles');
    assert.equal(signedInFor(db, cfg, p, grant).access.length, 0, 'a new inspection without a credit has no paid roles');
  } finally { db.close(); }
}));
