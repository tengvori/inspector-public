// Phase 2.7 reproduction of the independent review's findings 1 and 2 against the built code (packages/*/dist).
// Synthetic data in a temporary directory; prints one line per observation. Run: node scripts/repro-27.mjs
import { mkdtempSync, mkdirSync, openSync, ftruncateSync, closeSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../packages/control/dist/app.js';
const { openDb, newId, leaseJob, finishJob, setSetting, now } = await import('../packages/control/dist/db.js');
const { applyEvent } = await import('../packages/control/dist/billing.js');
const { startJob } = await import('../packages/control/dist/app.js');
const { purgeRetention } = await import('../packages/control/dist/retention.js');
const DAY = 864e5, MB = 1024 * 1024, iso = (t) => new Date(t).toISOString();
const dir = mkdtempSync(join(tmpdir(), 'tv-repro27-'));
const out = [];
try {
  // ── finding 1: Monitoring retests ──
  const db = openDb(join(dir, 'a.db'));
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1','W',?)").run(now());
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at) VALUES ('u1','a@example.test','U','x',?,?)").run(now(), now());
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1','o1','P','https://a.example/','https://a.example','accept',?)").run(now());
  setSetting(db, 'billing_products', JSON.stringify({ prod_monitor: 'monitoring' }), 'test');
  applyEvent(db, { type: 'subscription.active', data: { id: 'sub_1', status: 'active', product_id: 'prod_monitor', current_period_start: iso(Date.now() - DAY), current_period_end: iso(Date.now() + 29 * DAY), metadata: { org_id: 'o1', project_id: 'p1' } } });
  const P = { id: 'p1', org_id: 'o1', origin: 'https://a.example' }, G = { id: 'g', version: 1, actionClass: 'signin' };
  const SI = { access: [{ role: 'Patient', loginPath: '/login', allowed: [], denied: [], crawl: false }], requirements: [] };
  const run = (of) => { try { const id = startJob(db, P, G, 'u1', of, [], SI, {}); leaseJob(db, 'w1'); finishJob(db, id, 'w1', 'completed', 'completed', { checksRun: 5 }); return id; } catch (e) { return `refused ${e.status}`; } };
  const b = [run(null), run(null), run(null)];
  out.push(`monitoring: 3 of 4 inspections used (${b.map((x) => x.length === 16 ? 'ok' : x).join(', ')})`);
  for (let i = 1; i <= 8; i++) run(b[0]);
  out.push(`monitoring: 8 retests started; jobs now ${db.prepare('SELECT COUNT(*) n FROM jobs').get().n}`);
  for (let i = 9; i <= 11; i++) { const r = run(b[0]); out.push(`monitoring: retest #${i}: ${r.length === 16 ? 'ACCEPTED' : r}`); }
  out.push(`monitoring: inspections counted as used (retest_of IS NULL): ${db.prepare('SELECT COUNT(*) n FROM jobs WHERE retest_of IS NULL').get().n} of 4`);
  db.close();
  // ── finding 2: eviction order ──
  for (const [name, prod, sizes] of [['monitoring 1000 MiB', 'monitoring', [100, 500, 600]], ['free 25 MiB', null, [3, 11, 15]]]) {
    const d2 = join(dir, name.replace(/\W/g, '')); mkdirSync(d2);
    const db2 = openDb(join(d2, 'b.db'));
    db2.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1','W',?)").run(now());
    db2.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1','o1','P','https://a.example/','https://a.example','accept',?)").run(now());
    db2.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x','o1','p1',1,'{}','d',?)`).run(now());
    let ent = null;
    if (prod) { ent = newId(); db2.prepare(`INSERT INTO entitlements (id, org_id, project_id, product_id, kind, status, period_start, period_end, source, created_at, updated_at) VALUES (?, 'o1', 'p1', 'monitoring', 'subscription', 'active', ?, ?, 'pilot', ?, ?)`).run(ent, iso(Date.now() - DAY), iso(Date.now() + 29 * DAY), now(), now()); }
    const ids = sizes.map((mb, i) => { const id = newId(); const t = iso(Date.now() - (sizes.length - i) * 1000);
      db2.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, product_id, entitlement_id) VALUES (?, 'o1', 'p1', 'x', 'g', 1, 'completed', ?, ?, ?, ?)`).run(id, t, t, prod, ent);
      const e = join(d2, 'evidence', id); mkdirSync(e, { recursive: true }); const fd = openSync(join(e, 's.bin'), 'w'); ftruncateSync(fd, mb * MB); closeSync(fd); return id; });
    purgeRetention(db2, { dataDir: d2 }, Date.now());
    out.push(`eviction ${name}, oldest→newest ${sizes.join('/')} MiB: ${sizes.map((mb, i) => `${mb}=${existsSync(join(d2, 'evidence', ids[i])) ? 'kept' : 'removed'}`).join(', ')}`);
    db2.close();
  }
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
console.log(out.join('\n'));
