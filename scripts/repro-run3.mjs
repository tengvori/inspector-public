// Run 3 reproduction of the independent review's new findings against the built code (packages/*/dist).
// Synthetic data in a temporary directory; prints one line per observation. Run: node scripts/repro-run3.mjs
//   P0 capture: replacing an evidence file whose write fails (C24 on and off)
//   P1 contract: typed values with a prefixed currency code, impossible calendar dates
import { mkdtempSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
const fs = createRequire(import.meta.url)('node:fs');
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../packages/control/dist/app.js';
const { openDb, newId, leaseJob, setSetting, now } = await import('../packages/control/dist/db.js');
const { storeEvidence, evidenceRecord } = await import('../packages/control/dist/capture.js');
const { valuesOf } = await import('../packages/ai/dist/index.js');

const out = [];
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const png = (n) => Buffer.concat([PNG, Buffer.alloc(n - PNG.length, 1)]);

/** One isolated database + data directory with a leased paid (Delivery) inspection. */
function world(cap) {
  const dir = mkdtempSync(join(tmpdir(), 'tv-repro-run3-'));
  const db = openDb(join(dir, 'a.db'));
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1','W',?)").run(now());
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1','o1','P','https://a.example/','https://a.example','accept',?)").run(now());
  db.prepare("INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x','o1','p1',1,'{}','d',?)").run(now());
  if (cap) setSetting(db, 'evidence_capture_cap', '1', 'test');
  const id = newId();
  db.prepare("INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, mode) VALUES (?, 'o1','p1','x','g',1,'queued',?,'approved')").run(id, now());
  leaseJob(db, 'w1');
  return { dir, db, id };
}

/** Make the next write of an evidence file fail before anything is written (as a full disk or an I/O error does). */
function failNextWrite(code = 'ENOSPC') {
  const orig = { writeFileSync: fs.writeFileSync, openSync: fs.openSync };
  const boom = (p) => { const e = new Error(`${code}: simulated write failure, '${p}'`); e.code = code; return e; };
  fs.writeFileSync = (p, ...a) => { if (String(p).includes(`${join('evidence', '')}`)) { restore(); throw boom(p); } return orig.writeFileSync(p, ...a); };
  fs.openSync = (p, ...a) => { if (String(p).includes(`${join('evidence', '')}`) && /w/.test(String(a[0] ?? ''))) { restore(); throw boom(p); } return orig.openSync(p, ...a); };
  syncBuiltinESMExports();
  function restore() { fs.writeFileSync = orig.writeFileSync; fs.openSync = orig.openSync; syncBuiltinESMExports(); }
  return restore;
}

for (const cap of [true, false]) {
  const { dir, db, id } = world(cap); const tag = `capture C24 ${cap ? 'ON ' : 'OFF'}`;
  const bytes = () => db.prepare('SELECT evidence_bytes b, evidence_omitted o FROM jobs WHERE id = ?').get(id);
  const file = join(dir, 'evidence', id, 'E1-a.png');
  storeEvidence(db, dir, id, 'E1-a.png', png(123));
  out.push(`${tag}: stored E1-a.png ${statSync(file).size} B; accounted ${bytes().b} B`);
  const restore = failNextWrite();
  let err = '';
  try { storeEvidence(db, dir, id, 'E1-a.png', png(222)); } catch (e) { err = e.code ?? e.message; } finally { restore(); }
  out.push(`${tag}: replacement with 222 B failed (${err || 'no error'}); previous file ${existsSync(file) ? `still there, ${statSync(file).size} B` : 'GONE'}; accounted ${bytes().b} B; omitted ${bytes().o}`);
  const rec = evidenceRecord(db, dir, id, [{ id: 'E1', file: 'E1-a.png' }])[0];
  out.push(`${tag}: evidence record ${JSON.stringify(rec)} → ${existsSync(join(dir, 'evidence', id, rec.file)) ? 'file present' : rec.omitted || rec.missing ? 'marked' : 'REFERENCES A MISSING FILE, UNMARKED'}`);
  const left = readdirSync(join(dir, 'evidence', id)).filter((f) => f !== 'E1-a.png');
  out.push(`${tag}: other files left in the evidence folder: ${left.length ? left.join(', ') : 'none'}`);
  db.close(); rmSync(dir, { recursive: true, force: true });
}

for (const s of ['The fee is USD 50 per month.', 'The fee is USD 1,200.50.', 'Pay 1,200.50 USD.', 'Pay EUR 99.', 'Pay JPY 5000.', 'Pay ¥5000.',
  'Go-live on 2026-02-30.', 'Go-live on 2026-13-01.', 'Go-live on 2028-02-29.', 'Go-live on 2027-02-29.'])
  out.push(`contract: ${JSON.stringify(s)} → ${JSON.stringify(valuesOf(s).map((v) => `${v.kind}:${v.value}${v.unit ? ' ' + v.unit : ''}${v.problem ? ` [problem: ${v.problem}]` : ''}${v.ambiguous ? ` [ambiguous: ${v.ambiguous}]` : ''}`))}`);

console.log(out.join('\n'));
