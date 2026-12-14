// Phase 2.1/2.2 migration and rollback rehearsal on disposable copies of a synthetic schema-28 database (populated by release
// 28's own buyer-journey test). Nothing here touches production.
//   node scripts/rehearse-phase21.mjs <release-28 root> <release-29 root> <work dir> <schema-28 db>
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [R28, R29, W, SRC] = process.argv.slice(2);
const NEW = resolve('.');
const imp = (root, f) => import(pathToFileURL(join(root, 'packages/control/dist', f)).href);
for (const r of [R28, R29, NEW]) await imp(r, 'app.js');   // app first, as server.js does
const [db28, db29, dbN] = await Promise.all([R28, R29, NEW].map((r) => imp(r, 'db.js')));
const retN = await imp(NEW, 'retention.js'), ret28 = await imp(R28, 'retention.js'), ret29 = await imp(R29, 'retention.js');
const out = []; let failures = 0;
const log = (k, v, ok = true) => { if (!ok) failures++; out.push(`${ok ? 'PASS' : 'FAIL'}  ${k.padEnd(62)} ${typeof v === 'object' ? JSON.stringify(v) : v}`); console.log(out.at(-1)); };
const counts = (d) => Object.fromEntries(d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => [name, d.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n]));
const health = (d) => ({ integrity: d.prepare('PRAGMA integrity_check').get().integrity_check, fk: d.prepare('PRAGMA foreign_key_check').all().length, v: d.prepare('SELECT v FROM schema_version').get().v });
const healthy = (h, v) => h.integrity === 'ok' && h.fk === 0 && h.v === v;
rmSync(W, { recursive: true, force: true }); mkdirSync(W, { recursive: true });
const copy = (name) => { const p = join(W, name); copyFileSync(SRC, p); return p; };
const http = async (root, d, dataDir) => {
  const { createApp } = await imp(root, 'app.js'); const app = createApp(d, { baseUrl: 'http://127.0.0.1', dataDir, workerToken: 'w'.repeat(43) });
  const srv = createServer((q, s) => { void app(q, s); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const st = {}; for (const p of ['/login', '/signup', '/healthz', '/']) st[p] = (await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { redirect: 'manual' })).status;
  srv.close(); return st;
};

// A. 28 → 30
{
  const p = copy('a.db'); const dataDir = join(W, 'data-a');
  let d = db28.openDb(p); const before = counts(d); log('A. release 28 database', health(d), healthy(health(d), 28)); d.close();
  const t0 = Date.now(); d = dbN.openDb(p); log('A. upgrade 28 → 30 (ms)', Date.now() - t0);
  const h = health(d); log('A. schema 30 health', h, healthy(h, 30));
  const after = counts(d); const changed = Object.keys(before).filter((k) => k !== 'deletions' && before[k] !== after[k]);
  log('A. existing tables keep their rows', changed, changed.length === 0);
  log('A. new tables', Object.keys(after).filter((k) => !(k in before)));
  const head = d.prepare(`SELECT seq FROM ledger_state WHERE k = 'head'`).get(); log('A. ledger head of an existing database is "unknown"', head, head.seq === null);
  log('A. Google/GitHub-only accounts must accept the terms', d.prepare(`SELECT COUNT(*) n FROM users WHERE terms_required = 1`).get().n + ' of ' + d.prepare(`SELECT COUNT(*) n FROM users WHERE pw_hash = '!'`).get().n);
  const r0 = retN.reconcileDeletions(d, { dataDir }); log('A. first start without the operator step: recovery mode (deploy health check fails, previous release returns)', r0.state, r0.state === 'restricted');
  const ledN = await imp(NEW, 'ledger.js'); ledN.initLedger(d, { dataDir }, 'existing-database'); log('A. operator step: ledger-cli init --existing-database', 'done');
  const sess0 = d.prepare('SELECT COUNT(*) n FROM sessions').get().n;
  const r = retN.reconcileDeletions(d, { dataDir }); log('A. first start after init: reconcile', { state: r.state, applied: r.applied, historyUnknown: r.historyUnknown }, r.state !== 'restricted' && !r.historyUnknown);
  log('A. nobody is signed out by the upgrade', `${d.prepare('SELECT COUNT(*) n FROM sessions').get().n} of ${sess0} sessions`, d.prepare('SELECT COUNT(*) n FROM sessions').get().n === sess0);
  const pid = d.prepare('SELECT id FROM projects LIMIT 1').get()?.id; retN.deleteProject(d, { dataDir }, pid, null);
  const s = d.prepare('SELECT id_hash, user_id FROM sessions LIMIT 1').get(); if (s) retN.revoke(d, { dataDir }, 'session', s.id_hash, s.user_id);
  log('A. phase 2.1 records a deletion and a revocation', readFileSync(join(dataDir, 'deletions.log'), 'utf8').trim().split('\n').length + ' ledger lines');
  d.close();
  // C. rollback to release 28 on schema 30, then forward again
  d = db28.openDb(p); log('C. release 28 opens schema 30', health(d), healthy(health(d), 30));
  log('C. release 28 serves', await http(R28, d, join(W, 'data-c28')));
  const org = d.prepare('SELECT id FROM orgs LIMIT 1').get()?.id; ret28.deleteWorkspace(d, { dataDir: join(W, 'data-c28') }, org, null);
  log('C. release 28 deletes a workspace on schema 30', health(d), healthy(health(d), 30)); d.close();
  d = dbN.openDb(p); const f = retN.reconcileDeletions(d, { dataDir });
  log('C. roll forward: release 28 marker joins the ledger', { state: f.state, repairs: f.repairs }, f.state === 'repaired' && /only in the database/.test(f.repairs.join()));
  log('C. roll forward health', health(d), healthy(health(d), 30));
  log('C. second start is quiet', retN.reconcileDeletions(d, { dataDir }).state, retN.reconcileDeletions(d, { dataDir }).state === 'ok');
  d.close();
  // D. rolling back to the phase 2 build (never deployed) is unsafe: its deletion line corrupts the ledger; the CLI recovers
  copyFileSync(p, join(W, 'd.db')); const dataD = join(W, 'data-d'); mkdirSync(dataD, { recursive: true }); copyFileSync(join(dataDir, 'deletions.log'), join(dataD, 'deletions.log')); copyFileSync(join(W, 'd.db'), join(dataD, 'inspector.db'));
  d = db29.openDb(join(dataD, 'inspector.db')); const p2 = d.prepare('SELECT id FROM projects LIMIT 1').get()?.id;
  if (p2) ret29.deleteProject(d, { dataDir: dataD }, p2, null); d.close();
  d = dbN.openDb(join(dataD, 'inspector.db')); const bad = retN.reconcileDeletions(d, { dataDir: dataD }); d.close();
  log('D. phase 2 build wrote an old-format line: start is held in recovery mode', { state: bad.state, problem: bad.problems[0] }, bad.state === 'restricted');
  const cli = (args) => execFileSync(process.execPath, [join(NEW, 'packages/control/dist/ledger-cli.js'), ...args], { encoding: 'utf8' });
  let st; try { cli(['status', dataD]); } catch (e) { st = e.stdout; } log('D. ledger-cli status reports it (exit 1)', JSON.parse(st).verdict, JSON.parse(st).verdict === 'restricted');
  log('D. ledger-cli rebuild --from=db', JSON.parse(cli(['rebuild', dataD, '--from=db', '--confirm'])).rebuilt + ' records');
  d = dbN.openDb(join(dataD, 'inspector.db')); const good = retN.reconcileDeletions(d, { dataDir: dataD });
  log('D. after the rebuild the service starts', good.state, good.state !== 'restricted');
  log('D. the phase 2 deletion is kept', d.prepare('SELECT COUNT(*) n FROM projects WHERE id = ?').get(p2 ?? '').n === 0 ? 'project still deleted' : 'PROJECT BACK', d.prepare('SELECT COUNT(*) n FROM projects WHERE id = ?').get(p2 ?? '').n === 0);
  d.close();
}
// B. 29 → 30
{
  const p = copy('b.db'); let d = db29.openDb(p); log('B. release 29 opens the copy (28 → 29)', health(d), healthy(health(d), 29));
  ret29.reapplyDeletions(d, { dataDir: join(W, 'data-b') }); d.close();
  d = dbN.openDb(p); log('B. upgrade 29 → 30', health(d), healthy(health(d), 30));
  const b0 = retN.reconcileDeletions(d, { dataDir: join(W, 'data-b') }); log('B. first start after 29 without init: recovery mode', b0.state, b0.state === 'restricted');
  (await imp(NEW, 'ledger.js')).initLedger(d, { dataDir: join(W, 'data-b') }, 'existing-database');
  const r = retN.reconcileDeletions(d, { dataDir: join(W, 'data-b') }); log('B. after init', r.state, r.state !== 'restricted'); d.close();
}
// E. restore the pre-upgrade backup (the other rollback path)
{ const d = db28.openDb(SRC); log('E. the untouched schema-28 backup still opens under release 28', health(d), healthy(health(d), 28)); d.close(); }
console.log(failures ? `${failures} FAILED` : 'all passed'); process.exitCode = failures ? 1 : 0;
