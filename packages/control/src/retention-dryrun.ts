// Read-only retention preflight (phase 2.6): what the retention run of THIS build would remove from a given data
// directory right now, as counts and bytes only (no ids, names or content). The database is opened read-only, so the
// run cannot change it; it refuses a database whose schema does not match this build.
//   node packages/control/dist/retention-dryrun.js <dataDir> [spoolDir] [--at=ISO-time] [--db=<copy.db>]
// --db reads another database file (for a release preflight: a copy of production already migrated by the new build), with
// the evidence of <dataDir> (only its sizes are read).
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { MIGRATIONS, type Db } from './db.js';
import './app.js';   // load order: app before retention (circular import)
import { purgeRetention } from './retention.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const atArg = process.argv.find((a) => a.startsWith('--at='))?.slice(5);
const dbArg = process.argv.find((a) => a.startsWith('--db='))?.slice(5);
const [dataDir, spoolDir] = args;
if (!dataDir) { console.error('usage: retention-dryrun <dataDir> [spoolDir] [--at=ISO]'); process.exit(2); }
const db = new DatabaseSync(dbArg ?? join(dataDir, 'inspector.db'), { readOnly: true }) as unknown as Db;
const v = (db.prepare('SELECT v FROM schema_version').get() as { v: number }).v;
if (v !== MIGRATIONS.length) { console.error(`schema ${v} does not match this build (${MIGRATIONS.length}); refusing`); process.exit(3); }
const at = atArg ? Date.parse(atArg) : Date.now();
const r = purgeRetention(db, { dataDir, ...(spoolDir ? { spoolDir } : {}) }, at, { dryRun: true });
const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
console.log(JSON.stringify({ at: new Date(at).toISOString(), schema: v, wouldRemove: { evidenceRuns: r.evidence, expiredRuns: r.detail!.expiredJobs, overCapRuns: r.detail!.overCapJobs, evidenceMB: mb(r.detail!.evidenceBytes), documents: r.documents, spoolFiles: r.spool, spoolMB: mb(r.detail!.spoolBytes) }, wouldKeep: { evidenceRuns: r.detail!.keptJobs, evidenceMB: mb(r.detail!.keptBytes) } }));
