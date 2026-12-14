// Operator tool for the deletion ledger (phase 2.1). Run on the server with the service stopped.
//   node packages/control/dist/ledger-cli.js status  <data dir> [mirror]
//   node packages/control/dist/ledger-cli.js rebuild <data dir> [mirror] --from=db|log|mirror --confirm
//   node packages/control/dist/ledger-cli.js init    <data dir> [mirror] --existing-database --confirm
// init is run once, when a release with the ledger first starts on an existing database (deployment checklist): it
// confirms that no ledger existed before. It refuses when any copy holds records or the database recorded a ledger.
// status changes nothing. rebuild keeps every existing file (renamed *.before-rebuild-<time>), writes both copies from the
// chosen source and sets the database head; the next start then re-applies every record. Which source to choose is in
// docs/legal/PHASE2_1_LEDGER_RECOVERY.md; when unsure, choose the source that holds MORE deletions (deleting twice is safe,
// forgetting a deletion is not).
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './db.js';
import { GENESIS, hashRecord, initLedger, ledgerPath, mirrorState, parseLedger, reconcileLedger, type LedgerCfg, type LedgerKind, type LedgerRecord } from './ledger.js';

const [cmd, dataDir, maybeMirror, ...rest] = process.argv.slice(2);
const args = [maybeMirror, ...rest].filter((x): x is string => !!x);
const mirror = args.find((a) => !a.startsWith('--'));
const flag = (k: string) => args.find((a) => a.startsWith(`--${k}`))?.split('=')[1] ?? (args.includes(`--${k}`) ? 'yes' : undefined);
if (!cmd || !dataDir || !['status', 'rebuild', 'init'].includes(cmd)) { console.error('usage: ledger-cli status|rebuild|init <data dir> [mirror] [--from=db|log|mirror | --existing-database] --confirm'); process.exit(2); }
const cfg: LedgerCfg = { dataDir, ...(mirror ? { ledgerMirror: mirror } : {}) };
const db = openDb(join(dataDir, 'inspector.db'));
const describe = (f: string) => { const p = parseLedger(f); return { file: f, exists: p.exists, records: p.recs.length, lines: p.lines, corrupt: p.corrupt, torn: p.torn }; };

if (cmd === 'status') {
  const st = db.prepare(`SELECT seq, h FROM ledger_state WHERE k = 'head'`).get();
  const r = reconcileLedger(db, cfg, () => false, { dryRun: true });
  console.log(JSON.stringify({ database: { head: st, markers: (db.prepare('SELECT COUNT(*) n FROM deletions').get() as { n: number }).n }, copies: [ledgerPath(cfg), ...(mirror ? [mirror] : [])].map(describe), mirror: mirrorState(cfg), verdict: r.state, problems: r.problems, repairs: r.repairs }, null, 1));
  process.exit(r.state === 'restricted' ? 1 : 0);
}
if (cmd === 'init') {
  if (flag('existing-database') !== 'yes' || flag('confirm') !== 'yes') { console.error('init needs --existing-database and --confirm'); process.exit(2); }
  try { const id = initLedger(db, cfg, 'existing-database'); console.log(JSON.stringify({ initialised: id, accounts: (db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n, markers: (db.prepare('SELECT COUNT(*) n FROM deletions').get() as { n: number }).n })); process.exit(0); }
  catch (e) { console.error(`init refused: ${(e as Error).message}`); process.exit(1); }
}
const from = flag('from');
if (!['db', 'log', 'mirror'].includes(from ?? '') || flag('confirm') !== 'yes') { console.error('rebuild needs --from=db|log|mirror and --confirm'); process.exit(2); }
if (from === 'mirror' && !mirror) { console.error('--from=mirror needs the mirror path'); process.exit(2); }
let src: { id: string; kind: string; target: string; at: string; detail?: string }[];
type Src = { id: string; kind: string; target: string; at: string; detail?: string };
const dbMarkers = (): Src[] => (db.prepare('SELECT id, kind, target_id, requested_at, detail FROM deletions ORDER BY requested_at, id').all() as { id: string; kind: string; target_id: string; requested_at: string; detail: string | null }[])
  .map((m) => ({ id: m.id, kind: m.kind, target: m.target_id, at: m.requested_at, ...(m.detail ? { detail: m.detail } : {}) }));
if (from === 'db') src = dbMarkers();
else src = parseLedger(from === 'log' ? ledgerPath(cfg) : mirror!).recs;
// records of the chosen source, plus database markers it does not hold (never fewer deletions than either)
const ids = new Set(src.map((r) => r.id));
for (const m of dbMarkers()) if (!ids.has(m.id)) src.push(m);
const out: LedgerRecord[] = []; let prev = GENESIS;
for (const r of src) {
  const base = { v: 2 as const, seq: out.length + 1, id: r.id, kind: r.kind as LedgerKind, target: r.target, at: r.at, ...(r.detail ? { detail: r.detail } : {}), prev };
  const rec = { ...base, h: hashRecord(base) }; out.push(rec); prev = rec.h;
}
const stamp = Date.now();
for (const f of [ledgerPath(cfg), ...(mirror ? [mirror] : [])]) {
  if (existsSync(f)) copyFileSync(f, `${f}.before-rebuild-${stamp}`);
  writeFileSync(f, out.map((r) => JSON.stringify(r) + '\n').join(''), { mode: 0o600 });
}
// the database head is cleared to the rebuilt chain's start, so that the next start re-applies everything and records the head
db.prepare(`UPDATE ledger_state SET seq = 0, h = NULL, at = ? WHERE k = 'head'`).run(new Date().toISOString());
console.log(JSON.stringify({ rebuilt: out.length, from, kept: `*.before-rebuild-${stamp}` }));
