// Reproduces the intermittent failure of answers.test "confirmationShown: without any accepted change…" under CPU load
// and prints the full case result whenever the assertion list comes back empty. Loopback only.
//   node scripts/flaky-confirmation-probe.mjs [runs] [parallel]
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runJob } from '../packages/worker/dist/executor.js';

const RUNS = Number(process.argv[2] ?? 12), PAR = Number(process.argv[3] ?? 4);
const page = (b) => `<!doctype html><html><body><h1>Clinic</h1>${b}</body></html>`;
const srv = createServer((q, s) => { const u = new URL(q.url, 'http://x');
  if (q.method === 'POST') { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': 'text/html' });
  s.end(u.pathname.startsWith('/form') ? page(`<form method="post" action="${u.pathname.replace('/form', '')}"><input type="hidden" name="slot" value="09:00"><button>Book 09:00</button></form>`) : page('<p>Home</p>')); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${srv.address().port}`;
const dir = mkdtempSync(join(tmpdir(), 'tv-probe-')); const at = () => new Date().toISOString();
const grant = { id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: [] };
const plan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'A patient can book a free time and sees a confirmation', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }],
  cases: [{ id: 'C', requirementIds: ['R1'], title: 'act', steps: [{ op: 'navigate', path: '/form/nowhere' }, { op: 'click', target: { role: 'button', name: 'Book 09:00' } }], assertions: [{ kind: 'confirmationShown' }] }] };
let n = 0, empty = 0; const outcomes = {};
const one = async () => { const i = ++n; const t0 = Date.now(); const o = await runJob({ grant, plan, startUrl: origin + '/', evidenceDir: join(dir, String(i)) });
  const c = o.cases[0]; const a = c?.assertions?.[0]; const key = a ? `observed=${a.observed}` : 'NO ASSERTION'; outcomes[key] = (outcomes[key] ?? 0) + 1;
  if (!a) { empty++; console.log(`run ${i} (${Date.now() - t0} ms) stop=${o.stopReason}`, JSON.stringify({ cases: o.cases.map((x) => ({ attempt: x.attempt, completed: x.completed, error: x.error, failedStep: x.failedStep, notes: x.notes, assertions: x.assertions })) }).slice(0, 1500)); } };
const busy = Array.from({ length: PAR }, async () => { while (n < RUNS) await one(); });
await Promise.all(busy); srv.close();
console.log('outcomes', JSON.stringify(outcomes), `empty ${empty}/${RUNS}`);
