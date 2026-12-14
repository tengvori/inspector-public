// Builds the SYNTHETIC full-capability example for tengvori.com: a real run of the inspection engine against the
// fictional clinic app (version 1, seeded defects) with public pages, signed-in roles, read-only API checks and
// requirements from a sample statement of work. Output: apps/site/src/examples/synthetic/ (report.json + evidence).
// A real-site example is kept separately and is not part of this script; nothing here is presented as real.
import { mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiChecksFromSpec, buildReport, verify, websiteCheckPlan } from '@tengvori/core';
import { runJob, parseOpenApi } from '@tengvori/worker';
import { startFixture, ACCOUNTS, API_TOKEN } from '@tengvori/fixture-booking-app';

// EXAMPLE_VERSION=2 runs the same plan against the fixed version (the real retest shown on the site): output synthetic-v2/
const V = Number(process.env.EXAMPLE_VERSION ?? 1);
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'site', 'src', 'examples', V === 2 ? 'synthetic-v2' : 'synthetic');
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const fx = await startFixture({ version: V });
const spec = parseOpenApi(Buffer.from(await (await fetch(fx.origin + '/api/openapi.json')).text()), 'openapi.json');
const g = apiChecksFromSpec(spec, fx.origin, true);
const acct = (r) => ACCOUNTS.find((a) => a.role === r && !a.mfa);
const base = websiteCheckPlan('example', 1);
const role = (name, kinds) => kinds.map((k) => ({ id: `RA-${name.replace(/\W/g, '')}-${k}`, statement: { signin: `${name}: the test account can sign in`, allowed: `${name} can open the pages meant for this role`, denied: `${name} cannot open pages meant for other roles` }[k], statementMn: { signin: `${name}: тест бүртгэлээр нэвтэрч чадна`, allowed: `${name} өөрт зориулсан хуудсуудыг нээж чадна`, denied: `${name} бусад эрхийн хуудсыг нээж чадахгүй` }[k], importance: k === 'denied' ? 'critical' : 'important', source: { kind: 'developer_handover' }, method: 'access', accessCheck: { role: name, kind: k } }));
const doc = [
  { id: 'R-sow001', statement: 'Patients can book an appointment online', importance: 'critical', source: { kind: 'document', ref: 'statement-of-work.pdf · page 1 · 2 Online booking' }, method: 'browser' },
  { id: 'R-sow002', statement: 'Every page fits a phone screen', importance: 'important', source: { kind: 'document', ref: 'statement-of-work.pdf · page 1 · 1 Public website' }, method: 'website', check: 'mobile' },
  { id: 'R-sow003', statement: 'Reported defects are fixed within 5 working days', importance: 'nice', source: { kind: 'document', ref: 'statement-of-work.pdf · page 2 · 4 Support' }, method: 'manual' },
];
const plan = { ...base, requirements: [...base.requirements, ...role('Patient', ['signin', 'allowed', 'denied']), ...role('Clinic staff', ['signin', 'allowed']), ...g.requirements, ...doc],
  access: [{ role: 'Patient', loginPath: '/login', allowed: ['/account'], denied: ['/admin'], crawl: true }, { role: 'Clinic staff', loginPath: '/login', allowed: ['/admin'], denied: [], crawl: false }],
  api: { base: g.base, checks: g.checks } };
const grant = { id: 'G-example', version: 1, origins: [fx.origin], environment: 'local_fixture', actionClass: 'read_only_authenticated', maxPages: 20, maxRequests: 1500, maxSteps: 60, maxMinutes: 8, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
const obs = await runJob({ grant, plan, startUrl: fx.origin + '/', evidenceDir: OUT, jobId: 'example-' + new Date().toISOString().slice(0, 10),
  credentials: [{ role: 'Patient', username: acct('patient').email, password: acct('patient').password }, { role: 'Clinic staff', username: acct('staff').email, password: acct('staff').password }],
  apiAuth: { header: 'authorization', value: `Bearer ${API_TOKEN}` } });
await fx.close();
const model = buildReport(plan, grant, obs, verify(plan, obs), { name: 'Example Dental booking app', release: `Synthetic test application · version ${V}`, example: true }, null, '1.0 (synthetic)');
// the local port means nothing to readers: show the fixture as "example-dental.test"
writeFileSync(join(OUT, 'report.json'), JSON.stringify(model, null, 1).split(fx.origin).join('https://example-dental.test'));
writeFileSync(join(OUT, 'evidence.json'), JSON.stringify(obs.evidence.map((e) => ({ id: e.id, file: e.file }))));
console.log('synthetic example:', model.counts, model.decision.state, readdirSync(OUT).length, 'files');
