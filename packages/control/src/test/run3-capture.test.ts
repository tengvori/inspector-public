// Run 3 P0 (independent review: evidence integrity). Reproduced before the fix (scripts/repro-run3.mjs): with C24 on, a
// 123-byte E1-a.png replaced by 222 bytes whose write failed before anything was written → the previous valid file was
// deleted, the accounting fell to 0, the evidence record still pointed at the missing file and no omission was recorded.
// Now a write goes to a temporary sibling, is flushed, size-checked and renamed over the name; any failure keeps the
// previous version, gives back exactly this write's reservation and records it. Each failure mode below is forced by
// replacing one node:fs function for one call (synced into the ESM bindings), with C24 on and off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { withDir, tenant } from './p21-helpers.js';
import { leaseJob, newId, openDb, setSetting, type Db } from '../db.js';
import { handleInternal } from '../internal.js';
import { sha256 } from '../auth.js';
import { evidenceRecord, storeEvidence, sweepEvidenceParts } from '../capture.js';

const fs = createRequire(import.meta.url)('node:fs') as Record<string, (...a: unknown[]) => unknown>;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const png = (bytes: number, fill = 1) => Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length, fill)]);
const MiB = 1024 * 1024;
const W = (fn: (dir: string, db: Db) => void | Promise<void>) => withDir('r3cap', async (dir, path) => { const db = openDb(path); try { await fn(dir, db); } finally { db.close(); } });

function job(db: Db, cap: boolean) {
  tenant(db, 'o1', 'u1', 'a@example.test');
  if (cap) setSetting(db, 'evidence_capture_cap', '1', 'founder');
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', '2026-01-01')").run();
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', '2026-01-01')`).run();
  const id = newId();
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, mode) VALUES (?, 'o1', 'p1', 'x', 'g', 1, 'queued', '2026-01-01', 'approved')`).run(id);
  assert.equal(leaseJob(db, 'w1')?.id, id);
  db.prepare('UPDATE jobs SET job_token_hash = ? WHERE id = ?').run(sha256('tok'), id);
  return id;
}
const acct = (db: Db, id: string) => ({ ...(db.prepare('SELECT evidence_bytes b, evidence_omitted o FROM jobs WHERE id = ?').get(id) as { b: number; o: number }) });
const events = (db: Db, id: string) => (db.prepare("SELECT text FROM job_events WHERE job_id = ? AND kind = 'evidence'").all(id) as { text: string }[]).map((r) => r.text);

/** Replace `name` in node:fs for calls whose first argument mentions an evidence folder, `times` times; returns restore(). */
function inject(name: string, impl: (orig: (...a: unknown[]) => unknown, ...a: unknown[]) => unknown, times = 1) {
  const orig = fs[name]!; let left = times;
  fs[name] = (...a: unknown[]) => (left > 0 && String(a[0]).includes(join('evidence', '')) ? (left--, impl(orig, ...a)) : orig(...a));
  syncBuiltinESMExports();
  return () => { fs[name] = orig; syncBuiltinESMExports(); };
}
const errno = (code: string) => Object.assign(new Error(`${code}: simulated`), { code });
const tmpLeft = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.part'));

for (const cap of [true, false]) {
  const tag = `C24 ${cap ? 'on' : 'off'}`;

  test(`${tag}: a replacement whose write fails before writing (disk full) keeps the previous file and its accounting`, W((dir, db) => {
    const id = job(db, cap); const path = join(dir, 'evidence', id, 'E1-a.png');
    assert.equal(storeEvidence(db, dir, id, 'E1-a.png', png(123)), true);
    const restore = inject('openSync', () => { throw errno('ENOSPC'); });
    try { assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(222)), /ENOSPC/); } finally { restore(); }
    assert.equal(statSync(path).size, 123); assert.deepEqual(readFileSync(path), png(123));
    assert.deepEqual(acct(db, id), { b: 123, o: 0 });
    assert.deepEqual(tmpLeft(join(dir, 'evidence', id)), []);
    assert.match(events(db, id).at(-1)!, /E1-a\.png could not be replaced \(ENOSPC\); the previous version is kept/);
  }));

  test(`${tag}: an interrupted write (part written, then I/O error) leaves no partial file under either name`, W((dir, db) => {
    const id = job(db, cap); const path = join(dir, 'evidence', id, 'E1-a.png');
    storeEvidence(db, dir, id, 'E1-a.png', png(123));
    let calls = 0;
    const orig = fs.writeSync!; fs.writeSync = (fd: unknown, buf: unknown, off: unknown, len: unknown) => { if (++calls === 1) return orig(fd, buf, off, Math.min(Number(len), 50)); throw errno('EIO'); };
    syncBuiltinESMExports();
    try { assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(222)), /EIO/); } finally { fs.writeSync = orig; syncBuiltinESMExports(); }
    assert.equal(statSync(path).size, 123); assert.deepEqual(acct(db, id), { b: 123, o: 0 }); assert.deepEqual(tmpLeft(join(dir, 'evidence', id)), []);
  }));

  test(`${tag}: a refused rename keeps the previous file; the temporary file is removed`, W((dir, db) => {
    const id = job(db, cap); const path = join(dir, 'evidence', id, 'E1-a.png');
    storeEvidence(db, dir, id, 'E1-a.png', png(123));
    const restore = inject('renameSync', () => { throw errno('EPERM'); });
    try { assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(222)), /EPERM/); } finally { restore(); }
    assert.equal(statSync(path).size, 123); assert.deepEqual(acct(db, id), { b: 123, o: 0 }); assert.deepEqual(tmpLeft(join(dir, 'evidence', id)), []);
  }));

  test(`${tag}: a smaller replacement that fails gives the shrink back (accounting stays at the kept file)`, W((dir, db) => {
    const id = job(db, cap);
    storeEvidence(db, dir, id, 'E1-a.png', png(300));
    const restore = inject('openSync', () => { throw errno('ENOSPC'); });
    try { assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(100))); } finally { restore(); }
    assert.deepEqual(acct(db, id), { b: 300, o: 0 });
  }));

  test(`${tag}: a first write that fails leaves no file, no accounting, and the record says write_failed (or missing)`, W((dir, db) => {
    const id = job(db, cap);
    const restore = inject('openSync', () => { throw errno('ENOSPC'); });
    try { assert.throws(() => storeEvidence(db, dir, id, 'E1-a.png', png(222))); } finally { restore(); }
    assert.equal(existsSync(join(dir, 'evidence', id, 'E1-a.png')), false); assert.deepEqual(acct(db, id), { b: 0, o: 0 });
    assert.match(events(db, id).at(-1)!, /E1-a\.png could not be stored \(ENOSPC\)/);
    assert.equal(evidenceRecord(db, dir, id, [{ id: 'E1', file: 'E1-a.png', gap: 'write_failed' }], id)[0]!.gap, 'write_failed');
    // without the worker's report the record still never references the missing file silently
    assert.equal(evidenceRecord(db, dir, id, [{ id: 'E1', file: 'E1-a.png' }], id)[0]!.gap, 'missing');
  }));
}

test('the evidence record tells a kept earlier upload from the latest capture, and an omission from a missing file', W((dir, db) => {
  const id = job(db, true);
  storeEvidence(db, dir, id, 'E1-a.png', png(123));
  const r = evidenceRecord(db, dir, id, [
    { id: 'E1', file: 'E1-a.png', gap: 'write_failed' },   // latest upload failed, an earlier one is on disk
    { id: 'E2', file: 'E2-b.png', gap: 'omitted' },        // the worker was told the allowance was full
    { id: 'E3', file: 'E3-c.png' },                        // no file, no reason
    { id: 'E4', file: 'E1-a.png' },                        // fine
  ], id);
  assert.deepEqual(r.map((x) => x.gap ?? 'ok'), ['previous', 'omitted', 'missing', 'ok']);
  assert.equal(r[1]!.omitted, true);
}));

test('a crash during a write: start-up removes the temporary file and recounts the inspection from disk', W((dir, db) => {
  const id = job(db, true); const ev = join(dir, 'evidence', id);
  storeEvidence(db, dir, id, 'E1-a.png', png(123));
  // the process died after reserving 222 more bytes and writing part of the temporary file
  db.prepare('UPDATE jobs SET evidence_bytes = evidence_bytes + 222 WHERE id = ?').run(id);
  writeFileSync(join(ev, '.E2-b.png.4242.deadbeef.part'), png(100));
  assert.deepEqual(sweepEvidenceParts(db, dir), { removed: 1, recounted: 1 });
  assert.deepEqual(readdirSync(ev), ['E1-a.png']); assert.equal(acct(db, id).b, 123);
  assert.deepEqual(sweepEvidenceParts(db, dir), { removed: 0, recounted: 0 }, 'nothing to do the second time');
}));

const upload = (db: Db, dir: string, id: string, file: string, body: Buffer) => {
  const req = Readable.from([body]) as unknown as IncomingMessage;
  Object.assign(req, { method: 'POST', headers: { authorization: 'Bearer wt', 'x-worker-id': 'w1', 'x-job-token': 'tok' } });
  return handleInternal(db, { workerToken: 'wt', dataDir: dir, baseUrl: 'http://x' }, req, new URL(`http://x/internal/worker/evidence?job=${id}&file=${file}`));
};

test('upload path: a failed write is answered 507 (not kept) and the earlier upload of the file stays', W(async (dir, db) => {
  const id = job(db, true);
  assert.equal((await upload(db, dir, id, 'E1-a.png', png(123)))!.status, 200);
  const restore = inject('openSync', () => { throw errno('ENOSPC'); });
  let r; try { r = await upload(db, dir, id, 'E1-a.png', png(222)); } finally { restore(); }
  assert.equal(r!.status, 507); assert.match(String(r!.body), /could not be written/);
  assert.equal(statSync(join(dir, 'evidence', id, 'E1-a.png')).size, 123); assert.equal(acct(db, id).b, 123);
}));

test('upload path: concurrent uploads of the same name end with one complete file and accounting equal to it', W(async (dir, db) => {
  const id = job(db, true);
  const rs = await Promise.all([upload(db, dir, id, 'E1-a.png', png(5000, 2)), upload(db, dir, id, 'E1-a.png', png(7000, 3)), upload(db, dir, id, 'E1-a.png', png(6000, 4))]);
  assert.ok(rs.every((r) => r!.status === 200));
  const size = statSync(join(dir, 'evidence', id, 'E1-a.png')).size;
  assert.ok([5000, 6000, 7000].includes(size)); assert.equal(acct(db, id).b, size);
  const body = readFileSync(join(dir, 'evidence', id, 'E1-a.png')); assert.ok(body.subarray(8).every((x) => x === body[8]), 'never a mix of two uploads');
  assert.deepEqual(tmpLeft(join(dir, 'evidence', id)), []);
}));

test('the allowance is checked before anything is written: an upload over the limit stores nothing (C24 on)', W(async (dir, db) => {
  const id = job(db, true);
  db.prepare('UPDATE jobs SET evidence_bytes = ? WHERE id = ?').run(25 * MiB - 100, id);   // free allowance nearly full
  let opened = 0; const restore = inject('openSync', (orig, ...a) => { opened++; return orig(...a); }, 99);
  let r; try { r = await upload(db, dir, id, 'E9-z.png', png(5000)); } finally { restore(); }
  assert.equal(r!.status, 413); assert.equal(opened, 0, 'no file was opened'); assert.equal(existsSync(join(dir, 'evidence', id, 'E9-z.png')), false);
  mkdirSync(join(dir, 'evidence', id), { recursive: true });
}));
