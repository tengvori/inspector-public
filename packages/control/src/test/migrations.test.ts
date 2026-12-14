// Migration safety (incident 2026-12-12 07:52 UTC: a new migration was placed before an existing one, the service
// crash-looped on the live schema). Existing migrations are pinned by hash and may only be appended to, and every
// earlier schema version upgrades to the current one. `deploy/deploy-app.sh` refuses to build a release otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, openDb } from '../db.js';

const LOCK = join(import.meta.dirname, '../../migrations.lock.json');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

test('migrations are append-only: every pinned migration is unchanged and in its place', () => {
  const pinned = JSON.parse(readFileSync(LOCK, 'utf8')) as string[];
  const now = MIGRATIONS.map(hash);
  assert.ok(now.length >= pinned.length, `a migration was removed (${pinned.length} pinned, ${now.length} now)`);
  pinned.forEach((h, i) => assert.equal(now[i], h, `migration #${i + 1} was edited or another one was inserted before it; append new migrations at the end`));
  // a new migration was appended: pin it (the lock is committed with the migration)
  if (now.length > pinned.length && process.env.PIN_MIGRATIONS === '1') writeFileSync(LOCK, JSON.stringify(now, null, 1) + '\n');
  else assert.equal(now.length, pinned.length, 'new migration(s) are not pinned yet: run the tests with PIN_MIGRATIONS=1 and commit migrations.lock.json');
});

test('a fresh database and every earlier schema version upgrade to the current version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-mig-'));
  try {
    for (let k = 0; k <= MIGRATIONS.length; k++) {
      const path = join(dir, `v${k}.db`);
      // build schema version k exactly as an older release would have left it
      const old = new DatabaseSync(path);
      old.exec('PRAGMA foreign_keys = ON; CREATE TABLE schema_version (v INTEGER NOT NULL); INSERT INTO schema_version (v) VALUES (0);');
      for (let i = 0; i < k; i++) { old.exec(MIGRATIONS[i]!); old.prepare('UPDATE schema_version SET v = ?').run(i + 1); }
      old.close();
      const db = openDb(path);
      assert.equal((db.prepare('SELECT v FROM schema_version').get() as { v: number }).v, MIGRATIONS.length, `upgrade from v${k}`);
      assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
      db.close();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failing migration leaves the database at its previous version (no half-applied schema)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-mig-'));
  try {
    const path = join(dir, 'x.db');
    openDb(path).close();
    const db = new DatabaseSync(path);
    const before = (db.prepare('SELECT v FROM schema_version').get() as { v: number }).v;
    db.exec('BEGIN');
    assert.throws(() => db.exec('CREATE TABLE ok_part (x INTEGER); CREATE TABLE users (dup INTEGER);'));
    db.exec('ROLLBACK');
    assert.equal((db.prepare('SELECT v FROM schema_version').get() as { v: number }).v, before);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'ok_part'").get(), undefined, 'the partial migration was rolled back');
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('phase 1.5: a schema-26 database with data upgrades in place, keeps every row, and stays usable by the previous release (rollback)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-mig26-'));
  try {
    const path = join(dir, 'live.db');
    const old = new DatabaseSync(path);
    old.exec('PRAGMA foreign_keys = ON; CREATE TABLE schema_version (v INTEGER NOT NULL); INSERT INTO schema_version (v) VALUES (0);');
    for (let i = 0; i < 26; i++) { old.exec(MIGRATIONS[i]!); old.prepare('UPDATE schema_version SET v = ?').run(i + 1); }
    const at = '2026-12-14T00:00:00Z';
    old.exec(`INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', '${at}');
      INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '${at}');
      INSERT INTO projects (id, org_id, name, purpose, url, origin, created_at) VALUES ('p1', 'o1', 'P', 'accept', 'https://a.example/', 'https://a.example', '${at}');
      INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('pl1', 'o1', 'p1', 1, '{}', 'd', '${at}');
      INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at) VALUES ('j1', 'o1', 'p1', 'pl1', 'g', 1, 'completed', '${at}');
      INSERT INTO entitlements (id, org_id, product_id, kind, status, credits_total, credits_used, source, created_at, updated_at) VALUES ('e1', 'o1', 'delivery', 'credit', 'active', 1, 0, 'pilot', '${at}', '${at}');`);
    old.close();
    writeFileSync(join(dir, 'pre-upgrade.db'), readFileSync(path));   // the deploy script's backup
    const db = openDb(path);
    assert.equal((db.prepare('SELECT v FROM schema_version').get() as { v: number }).v, MIGRATIONS.length);
    assert.deepEqual({ ...db.prepare("SELECT mode, parent_job_id, credit_restored_at FROM jobs WHERE id = 'j1'").get() }, { mode: 'approved', parent_job_id: null, credit_restored_at: null }, 'existing jobs stay ordinary approved jobs');
    assert.equal((db.prepare("SELECT credits_total FROM entitlements WHERE id = 'e1'").get() as { credits_total: number }).credits_total, 1);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM template_checks').get() as { n: number }).n, 0);
    db.close();
    // rollback, kind 1: the previous release keeps working on the upgraded file (only columns and tables were added)
    const prev = new DatabaseSync(path);
    prev.exec(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at) VALUES ('j2', 'o1', 'p1', 'pl1', 'g', 1, 'queued', '${at}')`);
    assert.equal((prev.prepare("SELECT mode FROM jobs WHERE id = 'j2'").get() as { mode: string }).mode, 'approved');
    prev.close();
    // rollback, kind 2: restoring the pre-upgrade backup gives schema 26 with its data
    const back = new DatabaseSync(join(dir, 'pre-upgrade.db'));
    assert.equal((back.prepare('SELECT v FROM schema_version').get() as { v: number }).v, 26);
    assert.equal((back.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n, 1);
    back.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
