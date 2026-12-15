// Comparison kit, Tengvori guided path WITHOUT AI (phase 5, 4.2): the plan a buyer builds in the app from the kit
// contract with no AI. That means:
//   - the standard website checks;
//   - signed-in access for the two roles;
//   - read-only API checks from the published OpenAPI description;
//   - guided template checks, filled in the way a person fills the template form in the app.
// It runs against version 1 and version 2 of the synthetic clinic app, with the synthetic booking write grants the
// fixture defines (local, the inspection machine only), and scores both runs with score.mjs.
// Run with:  node scripts/comparison/run-guided.mjs
// Writes kit/comparison/guided-results.csv and prints the score.
// Label: exposed. The template values were written by the kit author, who knows the fixture.
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiChecksFromSpec, buildReport, compileTemplate, verify, websiteCheckPlan } from '@tengvori/core';
import { runJob, parseOpenApi } from '@tengvori/worker';
import { startFixture, bookingWriteGrants, ACCOUNTS, API_TOKEN } from '@tengvori/fixture-booking-app';
import { score, verdictFromReport } from './score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SYN = { patientName: 'Test Patient', patientEmail: 'patient.test@example.invalid' };
const acct = (r) => ACCOUNTS.find((a) => a.role === r && !a.mfa);
const doc = (id, statement, importance, extra) => ({ id, statement, importance, source: { kind: 'document', ref: `kit contract ${id.slice(3, 4)}.${id.slice(4)}` }, method: 'browser', ...extra });
/** Template checks a person fills in the app's guided form; which contract clause each one checks. Clauses a template
 *  cannot express without knowing the answer stay without a check (and are scored as not checked). */
const GUIDED = [
  { clause: '2.3', req: doc('R-k23', 'After booking, the patient must see a confirmation.', 'critical'), template: 'confirmation',
    values: { path: '/book', fills: 'Full name = patientName; Email = patientEmail; Time = 10:00', button: 'Confirm booking' } },
  // 2.2 "a booked time must not be bookable again": until run 3 the duplicate template needed the refusal wording, which a
  // buyer of version 1 cannot know. Run 3: without wording the second attempt simply must not go through (duplicateRefused).
  // A time the confirmation check does not use, so the two cases do not share a booking.
  { clause: '2.2', req: doc('R-k22', 'A time that is already booked must not be bookable again.', 'critical'), template: 'duplicate_prevention',
    values: { path: '/book', fills: 'Full name = patientName; Email = patientEmail; Time = 11:00', button: 'Confirm booking' } },
];
const role = (name, kinds) => kinds.map((k) => ({ id: `RA-${name.replace(/\W/g, '')}-${k}`, statement: `${name}: ${k}`, importance: 'critical', source: { kind: 'developer_handover', ref: 'test accounts' }, method: 'access', accessCheck: { role: name, kind: k } }));

async function inspect(version) {
  const fx = await startFixture({ version });
  const dir = mkdtempSync(join(tmpdir(), `tv-kit-v${version}-`));
  try {
    const spec = parseOpenApi(Buffer.from(await (await fetch(fx.origin + '/api/openapi.json')).text()), 'openapi.json');
    const g = apiChecksFromSpec(spec, fx.origin, true);
    const base = websiteCheckPlan('kit', 1);
    const cases = GUIDED.map((x, i) => compileTemplate(x.template, x.values, `G${i + 1}`, x.req.id, SYN));
    const plan = { ...base, requirements: [...base.requirements, ...role('Patient', ['signin', 'allowed', 'denied']), ...role('Clinic staff', ['signin', 'allowed']), ...g.requirements, ...GUIDED.map((x) => x.req),
      doc('R-k24', 'Patients must be able to cancel their own booking.', 'important')],
      access: [{ role: 'Patient', loginPath: '/login', allowed: ['/account'], denied: ['/admin'], crawl: true }, { role: 'Clinic staff', loginPath: '/login', allowed: ['/admin'], denied: [], crawl: false }],
      api: { base: g.base, checks: g.checks }, cases, syntheticValues: SYN };
    const grant = { id: 'G-kit', version: 1, origins: [fx.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 20, maxRequests: 1500, maxSteps: 120, maxMinutes: 8,
      expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: bookingWriteGrants(fx.origin) };
    const t0 = Date.now();
    const obs = await runJob({ grant, plan, startUrl: fx.origin + '/', evidenceDir: dir, jobId: `kit-v${version}`,
      credentials: [{ role: 'Patient', username: acct('patient').email, password: acct('patient').password }, { role: 'Clinic staff', username: acct('staff').email, password: acct('staff').password }],
      apiAuth: { header: 'authorization', value: `Bearer ${API_TOKEN}` } });
    const report = buildReport(plan, grant, obs, verify(plan, obs), { name: 'Kit', release: `v${version}`, example: true });
    if (process.env.KIT_DEBUG) console.error(`v${version}`, JSON.stringify(report.requirements.filter((r) => r.id.startsWith("R-k")).map((r) => [r.id, r.status, r.reason])), JSON.stringify(obs.cases.map((c) => [c.caseId, c.completed, c.error, c.assertions])));
    return { report, seconds: Math.round((Date.now() - t0) / 1000) };
  } finally { await fx.close(); rmSync(dir, { recursive: true, force: true }); }
}

const KEY = (await import('node:fs')).readFileSync(join(ROOT, 'kit/comparison/answer-key.json'), 'utf8');
const items = Object.keys(JSON.parse(KEY).items);
// the guided plan's own requirement ids for the booking clauses (score.mjs maps the published example's ids)
const OWN = { confirmation: ['R-k23'], doubleBooking: ['R-k22'], cancel: ['R-k24'] };
const rows = [];
for (const version of [1, 2]) {
  const { report, seconds } = await inspect(version);
  for (const item of items) {
    const v = OWN[item] ? (() => { const rs = OWN[item].map((id) => report.requirements.find((r) => r.id === id)).filter(Boolean); return rs.some((r) => r.status === 'FAIL') ? 'defect' : rs.length && rs.every((r) => r.status === 'PASS') ? 'works' : 'not_checked'; })() : verdictFromReport(report, item);
    rows.push({ path: 'tengvori-guided-templates', label: 'exposed', build: `v${version}`, item, verdict: v, seconds });
  }
}
writeFileSync(join(ROOT, 'kit/comparison/guided-results.csv'), ['path,label,build,item,verdict,machine_seconds', ...rows.map((r) => [r.path, r.label, r.build, r.item, r.verdict, r.seconds].join(','))].join('\n') + '\n');
for (const x of score(rows)) console.log(`${x.path} ${x.build}: defects found ${x.recall.k}/${x.recall.n}; false accusations ${x.falseAccusations}; wrong passes ${x.wrongPasses} (critical ${x.criticalWrongPasses}); healthy verified ${x.healthyVerified.k}/${x.healthyVerified.n}; not checked: ${x.abstained.join(', ') || 'none'}${x.retest ? `; retest ${x.retest.k}/${x.retest.n}` : ''}`);
