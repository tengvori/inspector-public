// Phase 1.5 §7/§8: three synthetic demo projects (e-commerce, booking, SaaS) through the integrated contract-inspection
// workflow with AI disabled: requirements document → rules extraction → buyer approval → guided checks prepared by a
// reviewer → buyer approval → readiness (partial-coverage confirmation) → real browser inspection (Playwright worker) →
// report and coverage matrix → developer fixes → included retest → corrected requirement document → fresh inspection.
// Every credit movement comes from the real pipeline (pilot credits, no payment provider). Then real-browser screenshots,
// desktop and mobile, English and Mongolian. Loopback synthetic apps only; no production system, no model, no money.
//   npm run build && node scripts/phase15-demo.mjs [out dir, default docs/eval/phase15]
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { openDb, now } from '../packages/control/dist/db.js';
import { createApp } from '../packages/control/dist/app.js';
import { totpAt } from '../packages/control/dist/auth.js';
import { Vault } from '../packages/control/dist/vault.js';
import { grantPilot } from '../packages/control/dist/billing.js';
import { workOnce } from '../packages/control/dist/worker.js';
import { startEvalApp, ACCOUNTS } from '../fixtures/eval-apps/server.mjs';

const OUT = resolve(process.argv[2] ?? 'docs/eval/phase15'); mkdirSync(join(OUT, 'screens'), { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'tv-p15-'));
const db = openDb(':memory:');
let app;
const srv = createServer((q, s) => { void app(q, s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const vault = Vault.random();
app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault });
const log = []; const say = (...a) => { const s = a.join(' '); log.push(s); console.log(s); };

const client = () => {
  const jar = new Map(); let csrf = '';
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return { jar,
    get: async (path) => { const r = await fetch(base + path, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; },
    post: async (path, f) => { const body = new URLSearchParams({ _csrf: csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; },
    upload: async (path, name, text) => { const fd = new FormData(); fd.append('_csrf', csrf); fd.append('file', new Blob([text]), name); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck() }, body: fd, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; } };
};
// the demo signs up 7 people from one address: the per-network signup limit is reset between them (test-only database)
const signup = async (email, name) => { db.prepare("DELETE FROM login_failures WHERE key LIKE 'signup:%'").run(); const c = client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); return c; };
const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

const DEMOS = [
  { key: 'shop', domain: 'store', name: 'Example Shop (e-commerce)', defects: ['price_mismatch', 'product_page_missing'], roles: [],
    doc: `# Example Shop — statement of work (fictional)\n\n## Shop\n- The Mug must cost $12.00 on its product page.\n- The T-shirt must have a working product page.\n- An order must not be placed without a delivery address.\n- The shop should be easy to use.\n\n## Support\n- The developer must provide 30 days of free support after launch.\n`,
    fixed: `# Example Shop — statement of work, revision 2 (fictional)\n\n## Shop\n- The Mug must cost $12.00 on its product page.\n- The T-shirt must have a working product page.\n- An order must not be placed without a delivery address.\n- The Products page must list the Mug, the T-shirt and the Cap.\n\n## Support\n- The developer must provide 30 days of free support after launch.\n`,
    checks: [['Mug must cost', 'expected_value', { path: '/item/1', text: '$12.00' }], ['T-shirt must have', 'visible_content', { path: '/item/2', text: 'T-shirt' }],
      ['without a delivery address', 'required_field', { path: '/checkout', field: 'Delivery address', button: 'Place order (test mode)', text: 'Enter a delivery address' }]],
    fixedChecks: [['list the Mug', 'visible_content', { path: '/products', text: 'Cap' }]] },
  { key: 'clinic', domain: 'clinic', name: 'Example Clinic (booking)', defects: ['slot_missing'], roles: [['Patient', ACCOUNTS.clinic[0]]],
    doc: `# Example Clinic booking — statement of work (fictional)\n\n## Booking\n- A signed-in patient must see the 14:00 time on the schedule.\n- Visitors who are not signed in must see a sign-in link on the schedule.\n- A signed-in patient must be able to book a free time and see a confirmation.\n- Booking should feel quick.\n- The booking system shall send bookings to the clinic calendar through an API integration.\n`,
    fixed: `# Example Clinic booking — statement of work, revision 2 (fictional)\n\n## Booking\n- A signed-in patient must see the 14:00 time on the schedule.\n- Visitors who are not signed in must see a sign-in link on the schedule.\n- A signed-in patient must be able to book a free time and see a confirmation.\n- The schedule must show the 09:00, 10:00, 11:00 and 14:00 times.\n- The booking system shall send bookings to the clinic calendar through an API integration.\n`,
    checks: [['14:00 time', 'role_access', { path: '/schedule', role: 'Patient', text: '14:00' }], ['not signed in must', 'visible_content', { path: '/schedule', text: 'Sign in' }],
      ['book a free time', 'confirmation', { path: '/schedule', button: 'Book 10:00', role: 'Patient' }]],
    fixedChecks: [['09:00, 10:00', 'visible_content', { path: '/schedule', text: '11:00' }]] },
  { key: 'cloud', domain: 'cloud', name: 'Example Cloud (SaaS)', defects: ['free_gets_pro_feature', 'renewal_in_past'], roles: [['Free', ACCOUNTS.cloud[0]], ['Pro', ACCOUNTS.cloud[1]]],
    doc: `# Example Cloud — statement of work (fictional)\n\n## Plans\n- Users on the Free plan must not be able to use advanced exports.\n- Pro users must be able to open advanced exports.\n- Pro users must see the renewal date 2027-01-31 on their account page.\n- Exports should be reliable.\n- Invoices must be emailed to customers every month.\n`,
    fixed: `# Example Cloud — statement of work, revision 2 (fictional)\n\n## Plans\n- Users on the Free plan must not be able to use advanced exports.\n- Pro users must be able to open advanced exports.\n- Pro users must see the renewal date 2027-01-31 on their account page.\n- A Pro user's advanced exports page must offer a CSV download.\n- Invoices must be emailed to customers every month.\n`,
    checks: [['Free plan must not', 'access_refused', { path: '/exports', role: 'Free', text: 'Export ready', refusal: 'Available on Pro' }], ['Pro users must be able', 'role_access', { path: '/exports', role: 'Pro', text: 'Export ready' }],
      ['renewal date', 'expected_value', { path: '/account', text: '2027-01-31', role: 'Pro' }]],
    fixedChecks: [['CSV download', 'role_access', { path: '/exports', role: 'Pro', text: 'CSV' }]] },
];

const summary = []; const shotsPlan = [];
const founder = await signup('founder@example.test', 'Founder');
for (const d of DEMOS) {
  say(`\n== ${d.name} ==`);
  let fx = await startEvalApp({ domain: d.domain, defects: d.defects });
  const port = new URL(fx.origin).port;
  db.prepare("INSERT INTO approved_targets (origin, kind, note, approved_at) VALUES (?, 'founder_owned', 'phase 1.5 synthetic demo', ?)").run(fx.origin, now());
  const buyer = await signup(`buyer-${d.key}@example.test`, `Buyer ${d.key}`);
  await buyer.get('/new'); const created = await buyer.post('/new', { url: fx.origin + '/', purpose: 'accept', name: d.name });
  if (!created.location) throw new Error('project creation: ' + created.status + ' ' + unesc(created.body.match(/<main[\s\S]*?<\/main>/)?.[0] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300));
  const pid = created.location.split('/')[2];
  await buyer.get(`/p/${pid}/permission`); await buyer.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
  const ent = grantPilot(db, org, 'contract', 'founder', { credits: 2, note: 'phase 1.5 demo' });
  say('project', pid, '· contract pilot credits: 2');
  if (d.roles.length) {
    const f = { env: 'staging', version: '1.0-rc', att_dedicated: '1', att_data: '1', att_allowed: '1' };
    d.roles.forEach(([role, a], i) => Object.assign(f, { [`role_${i + 1}`]: role, [`login_${i + 1}`]: '/login', [`user_${i + 1}`]: a.email, [`pass_${i + 1}`]: a.password, [`allow_${i + 1}`]: '', [`deny_${i + 1}`]: '' }));
    await buyer.get(`/p/${pid}/access`); say('test accounts', (await buyer.post(`/p/${pid}/access/add`, f)).status);
    await buyer.get(`/p/${pid}/permission/signed-in`); say('signed-in permission', (await buyer.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' })).status);
  }
  // 1. contract upload and rules extraction (AI off), buyer approves every extracted item
  const approveDoc = async (text, file, replaces) => {
    await buyer.get(`/p/${pid}/requirements`);
    const up = await buyer.upload(`/p/${pid}/requirements/upload`, file, text); const did = up.location.split('/')[4];
    const rev = await buyer.get(`/p/${pid}/d/${did}`);
    const ids = [...rev.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]);
    const ap = await buyer.post(`/p/${pid}/d/${did}/approve`, { inc: ids, ...(replaces ? { replaces } : {}) });
    say(`document ${file}: ${ids.length} extracted, approve → ${ap.status}`); return did;
  };
  const did1 = await approveDoc(d.doc, 'contract-v1.md');
  // 2. a reviewer of the workspace prepares guided checks; the buyer approves them
  const rv = await signup(`reviewer-${d.key}@example.test`, `Reviewer ${d.key}`);
  db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, (SELECT id FROM users WHERE email = ?), 'reviewer', ?)").run(org, `reviewer-${d.key}@example.test`, now());
  const prepare = async (list) => {
    const page = await rv.get(`/p/${pid}/checks`);
    const opts = [...page.body.matchAll(/<option value="(R-[0-9a-f]{6})">([^<]*)<\/option>/g)].map((m) => [m[1], unesc(m[2])]);
    for (const [match, tpl, vals] of list) {
      const req = opts.find(([, s]) => s.includes(match));
      if (!req) { say(`  check "${match}": no browser requirement with that text (not checkable in the browser)`); continue; }
      await rv.get(`/p/${pid}/checks`);
      const r = await rv.post(`/p/${pid}/checks`, { requirement: req[0], template: tpl, ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [`v_${k}`, v])) });
      const why = r.status !== 303 ? unesc(r.body.replace(/<(script|style)[\s\S]*?<\/>/g, '').match(/<main[\s\S]*?<\/main>/)?.[0] ?? r.body).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260) : '';
      say(`  reviewer adds ${tpl} for "${match}" → ${r.status}${why ? ': ' + why : ''}`);
    }
    const listed = await buyer.get(`/p/${pid}/checks`);
    const waiting = [...listed.body.matchAll(/\/p\/[\w-]{16}\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1]);
    const denied = waiting[0] ? (await (async () => { await rv.get(`/p/${pid}/checks`); return rv.post(`/p/${pid}/checks/${waiting[0]}/approve`, {}); })()).status : null;
    if (denied) say(`  reviewer tries to approve → ${denied} (only the buyer approves)`);
    for (const id of waiting) { await buyer.get(`/p/${pid}/checks`); await buyer.post(`/p/${pid}/checks/${id}/approve`, {}); }
    say(`  buyer approved ${waiting.length} check(s)`);
  };
  await prepare(d.checks);
  // 3. readiness, then the run: partial coverage needs the buyer's informed confirmation
  const runPage = await buyer.get(`/p/${pid}/run`);
  const ready = runPage.body.match(/<strong>(\d+) \/ (\d+)<\/strong>/);
  say(`readiness: ${ready ? `${ready[1]} of ${ready[2]} requirements ready` : 'n/a'}`);
  await buyer.get(`/p/${pid}/review`);
  const noAck = await buyer.post(`/p/${pid}/start`, {});
  say(`start without confirming partial coverage → ${noAck.status}`);
  let st = noAck;
  if (noAck.status === 409) { await buyer.get(`/p/${pid}/review`); st = await buyer.post(`/p/${pid}/start`, { ack: '1' }); }
  const jid = st.location.match(/\/i\/([\w-]{16})/)[1];
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  const j1 = db.prepare('SELECT state, stop_reason, report_json, entitlement_id, coverage_ack FROM jobs WHERE id = ?').get(jid);
  const r1 = JSON.parse(j1.report_json ?? '{}');
  const verdicts = (r) => (r.requirements ?? []).filter((q) => !/^W/.test(q.id) && q.source?.kind !== 'website_check').map((q) => `${q.status}`).reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {});
  say(`inspection 1 (defective build): ${j1.state} · charged: ${j1.entitlement_id ? 'yes' : 'no'} · ack: ${j1.coverage_ack ? 'recorded' : '-'} · verdicts ${JSON.stringify(verdicts(r1))}`);
  const cov1 = await buyer.get(`/p/${pid}/coverage`);
  writeFileSync(join(OUT, `${d.key}-coverage-1.html`), cov1.body);
  writeFileSync(join(OUT, `${d.key}-report-1.json`), JSON.stringify(r1, null, 1));
  // 4. the developer fixes the defects (same address); the buyer runs the included retest
  await fx.close(); fx = await startEvalApp({ domain: d.domain, defects: [], port: Number(port) });
  await buyer.get(`/p/${pid}/i/${jid}/report`);
  const rt = await buyer.post(`/p/${pid}/i/${jid}/retest`, { kind: 'repeat' }); const jid2 = rt.location?.match(/\/i\/([\w-]{16})/)?.[1];
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  const j2 = db.prepare('SELECT state, report_json, entitlement_id, retest_of, repeat_of FROM jobs WHERE id = ?').get(jid2);
  const r2 = JSON.parse(j2.report_json ?? '{}');
  say(`retest (fixed build): ${j2.state} · verdicts ${JSON.stringify(verdicts(r2))}`);
  writeFileSync(join(OUT, `${d.key}-report-2-retest.json`), JSON.stringify(r2, null, 1));
  // 5. the ambiguous requirement is corrected in a new document version; checks for it; a fresh inspection
  await approveDoc(d.fixed, 'contract-v2.md', did1);
  await prepare(d.fixedChecks);
  await buyer.get(`/p/${pid}/i/${jid2}/report`);
  const fr = await buyer.post(`/p/${pid}/i/${jid}/retest`, { kind: 'fresh' });
  let jid3 = fr.location?.match(/\/i\/([\w-]{16})/)?.[1];
  if (fr.status === 409) { await buyer.get(`/p/${pid}/review`); const s3 = await buyer.post(`/p/${pid}/start`, { ack: '1' }); jid3 = s3.location?.match(/\/i\/([\w-]{16})/)?.[1]; say(`fresh run needed confirmation (${fr.status}) → ${s3.status}`); }
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  const j3 = db.prepare('SELECT state, report_json, entitlement_id, retest_of FROM jobs WHERE id = ?').get(jid3);
  const r3 = JSON.parse(j3.report_json ?? '{}');
  say(`fresh inspection with revision 2: ${j3.state} · verdicts ${JSON.stringify(verdicts(r3))}`);
  const cov3 = await buyer.get(`/p/${pid}/coverage`);
  writeFileSync(join(OUT, `${d.key}-coverage-final.html`), cov3.body);
  writeFileSync(join(OUT, `${d.key}-report-3-fresh.json`), JSON.stringify(r3, null, 1));
  // 6. a credit restore: an inspection stopped before it ran gives its credit back
  let stopped = null;
  if (d.key === 'clinic') {
    await buyer.get(`/p/${pid}/review`); const s4 = await buyer.post(`/p/${pid}/start`, { ack: '1' }); stopped = s4.location?.match(/\/i\/([\w-]{16})/)?.[1];
    if (stopped) { await buyer.get(`/p/${pid}/i/${stopped}`); await buyer.post(`/p/${pid}/i/${stopped}/stop`, {}); say(`stopped before it ran → ${db.prepare('SELECT state, credit_restored_at FROM jobs WHERE id = ?').get(stopped).credit_restored_at ? 'credit restored' : 'no restore'}`); }
  }
  const credits = db.prepare('SELECT credits_total, credits_used FROM entitlements WHERE id = ?').get(ent);
  const events = db.prepare('SELECT kind, detail, at FROM entitlement_events WHERE entitlement_id = ? ORDER BY rowid').all(ent);
  say(`credits: ${credits.credits_used} of ${credits.credits_total} used · events: ${events.map((e) => e.kind).join(', ')}`);
  const actions = (r1.findings ?? []).map((f) => ({ title: f.title, severity: f.severity, requirementIds: f.requirementIds, observed: f.observed, expected: f.expected }));
  writeFileSync(join(OUT, `${d.key}-action-list.json`), JSON.stringify(actions, null, 1));
  summary.push({ demo: d.name, project: pid, inspection1: { state: j1.state, verdicts: verdicts(r1), charged: !!j1.entitlement_id }, retest: { state: j2.state, verdicts: verdicts(r2), sameCredit: j2.entitlement_id === j1.entitlement_id },
    fresh: { state: j3.state, verdicts: verdicts(r3) }, credits, events, stoppedJob: stopped });
  shotsPlan.push({ d, buyer, pid, did: did1, jid, jid3, fxClose: () => fx.close() });
}

// admin: the founder signs in with two-step verification for the AI controls and the failures dashboard
db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES ((SELECT id FROM users WHERE email = ?), ?)').run('founder@example.test', now());
const secret = (await founder.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)[1];
let step = Math.floor(Date.now() / 30_000);
await founder.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
await founder.get('/admin/stepup'); await founder.post('/admin/stepup', { code: totpAt(secret, ++step), next: '/admin' });

// screenshots: desktop and mobile, English and Mongolian, real Chromium against the real app
const browser = await chromium.launch();
const shots = [];
const shoot = async (c, path, name) => {
  for (const lang of ['en', 'mn']) for (const [vw, w, h] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: lang === 'mn' ? 'mn-MN' : 'en-US', colorScheme: 'light', ...(vw === 'mobile' ? { isMobile: true, deviceScaleFactor: 2 } : {}) });
    await ctx.addCookies([...c.jar].filter(([n]) => !/lang/i.test(n)).map(([n, value]) => ({ name: n, value, url: base })));
    const page = await ctx.newPage(); await page.goto(`${base}/lang?to=${lang}&next=${encodeURIComponent(path)}`); await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const file = `${name}-${vw}-${lang}.jpg`; await page.screenshot({ path: join(OUT, 'screens', file), type: 'jpeg', quality: 72, fullPage: true });
    shots.push({ file, path, status: (await page.evaluate(() => document.title)), horizontalOverflowPx: overflow }); await ctx.close();
  }
  console.log('shot', name);
};
try {
  const s = shotsPlan.find((x) => x.d.key === 'cloud'), k = shotsPlan.find((x) => x.d.key === 'clinic');
  await shoot(s.buyer, '/new', '01-project-create');
  await shoot(s.buyer, `/p/${s.pid}/requirements`, '02-contract-upload');
  await shoot(s.buyer, `/p/${s.pid}/d/${s.did}`, '03-requirement-review');
  await shoot(s.buyer, `/p/${s.pid}/checks`, '04-guided-checks');
  await shoot(s.buyer, `/p/${s.pid}/coverage`, '05-coverage-matrix');
  await shoot(k.buyer, `/p/${k.pid}/run`, '06-readiness');
  await shoot(s.buyer, `/p/${s.pid}/review`, '07-plan-approval');
  await shoot(s.buyer, `/p/${s.pid}/i/${s.jid}`, '08-progress');
  await shoot(s.buyer, `/p/${s.pid}/i/${s.jid}/report`, '09-report');
  await shoot(s.buyer, `/p/${s.pid}/i/${s.jid}/ev/0`, '10-evidence-viewer');
  await shoot(k.buyer, '/billing', '11-billing');
  await shoot(k.buyer, '/usage', '12-usage-credit-restore');
  await shoot(k.buyer, `/p/${k.pid}/monitoring`, '13-monitoring');
  await shoot(founder, '/admin?s=ai', '14-admin-ai-controls');
  await shoot(founder, '/admin?s=jobs', '15-admin-failures');
} finally {
  await browser.close();
  writeFileSync(join(OUT, 'demo-summary.json'), JSON.stringify({ generated: new Date().toISOString(), ai: 'disabled (rules extraction, guided templates)', billing: 'pilot credits in a local database; no payment provider', summary, shots }, null, 1) + '\n');
  writeFileSync(join(OUT, 'demo-log.txt'), log.join('\n') + '\n');
  for (const p of shotsPlan) await p.fxClose();
  srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true });
}
