// Phase 2.7 (C24, independent review finding 3): evidence is bounded when it is captured, not only by the hourly
// retention run. Reproduced before: a Delivery inspection kept 201 MiB and a Contract inspection 501 MiB (200 / 500
// advertised). Real upload path (handleInternal 'evidence' with a leased job and its job token) and the in-process path
// (admitWrittenEvidence); synthetic PNG bytes; reservations are atomic, a failed write gives its reservation back, and the
// report and the evidence viewer say which screenshots were not kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { withDir, tenant } from './p21-helpers.js';
import { finishJob, leaseJob, newId, openDb, setSetting, type Db } from '../db.js';
import { handleInternal } from '../internal.js';
import { sha256 } from '../auth.js';
import { admitWrittenEvidence, captureCapBytes, evidenceRecord, reserveEvidence, storeEvidence } from '../capture.js';
import { purgeRetention } from '../retention.js';
import { product } from '@tengvori/core';

const MiB = 1024 * 1024;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const png = (bytes: number) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, bytes - PNG.length))]);

function setup(db: Db, prod: 'website_check' | 'delivery' | 'contract' | 'monitoring', o: { revoked?: boolean } = {}) {
  tenant(db, 'o1', 'u1', 'a@example.test');
  setSetting(db, 'evidence_capture_cap', '1', 'founder');   // provisional policy, off by default: these tests switch it on
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', '2026-01-01')").run();
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', '2026-01-01')`).run();
  let ent: string | null = null;
  if (prod !== 'website_check') {
    ent = newId(); const sub = prod === 'monitoring';
    db.prepare(`INSERT INTO entitlements (id, org_id, project_id, product_id, kind, status, credits_total, credits_used, period_start, period_end, source, created_at, updated_at) VALUES (?, 'o1', ?, ?, ?, ?, 1, 1, '2026-01-01', '2099-01-01', 'pilot', '2026-01-01', '2026-01-01')`)
      .run(ent, sub ? 'p1' : null, prod, sub ? 'subscription' : 'credit', o.revoked ? 'revoked' : 'active');
  }
  const id = newId();
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, product_id, entitlement_id, charge_kind, mode) VALUES (?, 'o1', 'p1', 'x', 'g', 1, 'queued', '2026-01-01', ?, ?, ?, 'approved')`).run(id, prod === 'website_check' ? null : prod, ent, ent ? 'base' : null);
  assert.equal(leaseJob(db, 'w1')?.id, id);
  db.prepare('UPDATE jobs SET job_token_hash = ? WHERE id = ?').run(sha256('tok'), id);
  return id;
}
/** POST one screenshot through the worker API exactly as the remote worker does. */
async function upload(db: Db, dir: string, job: string, file: string, buf: Buffer) {
  const req = Object.assign(Readable.from([buf]), { method: 'POST', headers: { authorization: 'Bearer wt', 'x-worker-id': 'w1', 'x-job-token': 'tok' } }) as unknown as IncomingMessage;
  const r = await handleInternal(db, { workerToken: 'wt', dataDir: dir, baseUrl: 'http://x' }, req, new URL(`http://x/internal/worker/evidence?job=${job}&file=${file}`));
  return r!.status;
}
const bytesOf = (db: Db, id: string) => ({ ...(db.prepare('SELECT evidence_bytes b, evidence_omitted o FROM jobs WHERE id = ?').get(id) as { b: number; o: number }) });

for (const prod of ['website_check', 'delivery', 'contract', 'monitoring'] as const) {
  const cap = product(prod).limits.evidenceMb * MiB;
  test(`${prod}: ${product(prod).limits.evidenceMb} MB at capture — one byte under, exactly at and one byte over the allowance (real upload path)`, withDir(`p27-cap-${prod}`, async (dir, path) => {
    const db = openDb(path);
    try {
      const id = setup(db, prod);
      assert.equal(captureCapBytes(db, id), cap);
      // fill to (cap - 1) with large reservations, then the file that lands exactly on the allowance
      db.prepare('UPDATE jobs SET evidence_bytes = ? WHERE id = ?').run(cap - 2 * MiB - 1, id);
      assert.equal(await upload(db, dir, id, 'E1-a.png', png(2 * MiB)), 200, 'cap - 1 byte');
      assert.equal(bytesOf(db, id).b, cap - 1);
      assert.equal(await upload(db, dir, id, 'E2-b.png', png(2)), 413, 'cap + 1 byte is refused');
      assert.equal(await upload(db, dir, id, 'E3-c.png', png(1)), 413, 'the 8-byte PNG header alone does not fit either');
      db.prepare('UPDATE jobs SET evidence_bytes = evidence_bytes - 7 WHERE id = ?').run(id);
      assert.equal(await upload(db, dir, id, 'E4-d.png', png(8)), 200, 'exactly at the allowance');
      assert.deepEqual(bytesOf(db, id), { b: cap, o: 2 });
      assert.deepEqual(readdirSync(join(dir, 'evidence', id)).sort(), ['E1-a.png', 'E4-d.png'], 'nothing over the allowance reached the disk');
    } finally { db.close(); }
  }));
}

test('a withdrawn purchase captures within the free allowance; with the bound off (the default) nothing is refused and bytes are still counted', withDir('p27-cap-revoked', async (dir, path) => {
  const db = openDb(path);
  try {
    const id = setup(db, 'contract', { revoked: true });
    assert.equal(captureCapBytes(db, id), product('website_check').limits.evidenceMb * MiB);
    db.prepare("DELETE FROM platform_settings WHERE key = 'evidence_capture_cap'").run();   // the default
    db.prepare('UPDATE jobs SET evidence_bytes = ? WHERE id = ?').run(30 * MiB, id);
    assert.equal(await upload(db, dir, id, 'E1-a.png', png(100)), 200, 'switched off: stored, still counted');
    assert.equal(bytesOf(db, id).b, 30 * MiB + 100);
  } finally { db.close(); }
}));

test('concurrent reservations never exceed the allowance (two connections, interleaved), and replacing a file reserves only the growth', withDir('p27-cap-race', async (dir, path) => {
  const db = openDb(path); const db2 = openDb(path);
  try {
    const id = setup(db, 'website_check'); const cap = 25 * MiB;
    let ok = 0;
    for (let i = 0; i < 40; i++) if (reserveEvidence(i % 2 ? db2 : db, id, MiB)) ok++;
    assert.equal(ok, 25); assert.deepEqual(bytesOf(db, id), { b: cap, o: 15 });
    db.prepare('UPDATE jobs SET evidence_bytes = 0, evidence_omitted = 0 WHERE id = ?').run(id);
    assert.equal(storeEvidence(db, dir, id, 'E1-a.png', png(10 * MiB)), true);
    assert.equal(storeEvidence(db, dir, id, 'E1-a.png', png(12 * MiB)), true, 'a retried upload of the same file replaces it');
    assert.equal(bytesOf(db, id).b, 12 * MiB, 'counted once');
  } finally { db2.close(); db.close(); }
}));

test('a failed write gives its reservation back and leaves no partial file', withDir('p27-cap-fail', async (dir, path) => {
  const db = openDb(path);
  try {
    const id = setup(db, 'delivery');
    mkdirSync(join(dir, 'evidence', id, 'E1-a.png'), { recursive: true });   // a directory where the file goes: the write fails
    assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(MiB)));
    assert.equal(bytesOf(db, id).b, 0, 'reservation given back');
    assert.equal(storeEvidence(db, dir, id, 'E2-b.png', png(MiB)), true, 'the next screenshot is stored');
    assert.equal(bytesOf(db, id).b, MiB);
  } finally { db.close(); }
}));

test('in-process runs: files written to disk are admitted in capture order; the rest are deleted; the report record marks them', withDir('p27-cap-inproc', async (dir, path) => {
  const db = openDb(path);
  try {
    const id = setup(db, 'website_check');
    const d = join(dir, 'evidence', id); mkdirSync(d, { recursive: true });
    const files = ['E1-a.png', 'E2-b.png', 'E3-c.png', 'E4-d.png'];
    [10, 10, 10, 2].forEach((mb, i) => writeFileSync(join(d, files[i]!), png(mb * MiB)));
    assert.deepEqual(admitWrittenEvidence(db, dir, id, files), ['E3-c.png'], 'the third does not fit; the small fourth still does (capture is per file)');
    assert.deepEqual(files.map((f) => existsSync(join(d, f))), [true, true, false, true]);
    const rec = evidenceRecord(db, dir, id, files.map((f, i) => ({ id: `E${i + 1}`, file: f })));
    assert.deepEqual(rec.map((e) => !!(e as { omitted?: boolean }).omitted), [false, false, true, false]);
    finishJob(db, id, 'w1', 'completed', 'completed', { checksRun: 1 }, rec);
    // retention agrees with capture: what was stored fits the allowance, so the first cleanup removes nothing
    assert.equal(purgeRetention(db, { dataDir: dir }, Date.now(), { dryRun: true }).evidence, 0);
  } finally { db.close(); }
}));
