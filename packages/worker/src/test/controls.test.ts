// Synthetic test-environment control grants (directive 2026-12-13 §3), deterministic, no model. "Place order (test
// mode)" stays refused without an exact grant; with one, only its single approved request goes through while it is
// pressed. Same label with a different operation, a second request, a write to another website, a wrong role, route,
// environment or expiry, too many presses and a cancelled job are all refused; refused presses are never findings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PolicyError, validatePlan, verify, type ControlGrant, type InspectionPlan, type ScopeGrant, type TestCase } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-ctl-'));
const hits = { orders: 0, refunds: 0, external: 0 };
let shop: Server, other: Server, origin = '', otherOrigin = '';
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => { const a = s.address(); r(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`); }));
const pageWith = (script: string) => `<!doctype html><html><body><h1>Basket</h1><p>1 × Test lamp</p><button id="b">Place order (test mode)</button><p id="out"></p>
<script>document.getElementById('b').onclick = async () => { try { ${script} document.getElementById('out').textContent = 'Order received'; } catch (e) { document.getElementById('out').textContent = 'Something went wrong'; } };</script></body></html>`;
before(async () => {
  other = createServer((q, s) => { hits.external++; s.writeHead(204, { 'access-control-allow-origin': '*' }); s.end(); });
  otherOrigin = await listen(other);
  shop = createServer((q, s) => {
    const send = (body: string) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end(body); };
    if (q.method === 'POST' && q.url === '/api/orders') { hits.orders++; s.writeHead(201, { 'content-type': 'application/json' }); return s.end('{"ok":true}'); }
    if (q.method === 'POST' && q.url === '/api/refunds') { hits.refunds++; s.writeHead(201, { 'content-type': 'application/json' }); return s.end('{"ok":true}'); }
    if (q.url === '/shop') return send(pageWith(`await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Tengvori Test order' }) });`));
    if (q.url === '/shop-other') return send(pageWith(`await fetch('/api/refunds', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Tengvori Test refund' }) });`));
    if (q.url === '/shop-double') return send(pageWith(`await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Tengvori Test order' }) }); await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Tengvori Test order' }) });`));
    if (q.url === '/shop-external') return send(pageWith(`await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Tengvori Test order' }) }); await fetch('${otherOrigin}/collect', { method: 'POST', mode: 'no-cors' });`));
    send('<!doctype html><html><body><h1>Shop</h1></body></html>');
  });
  origin = await listen(shop);
});
after(async () => { shop.close(); other.close(); rmSync(dir, { recursive: true, force: true }); });

const control = (o: Partial<ControlGrant> = {}): ControlGrant => ({ id: 'CG1', kind: 'order', operation: 'places a test-mode order', environment: 'local_fixture', origin, route: '/shop',
  control: { role: 'button', name: 'Place order (test mode)' }, request: { method: 'POST', path: '/api/orders' }, sideEffects: 'one order in the test shop', namespace: 'Tengvori Test',
  maxCount: 1, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer-1', approvedAt: new Date().toISOString(),
  isolation: { confirmedAt: new Date().toISOString(), by: 'developer', statement: 'payments and email use sandboxes', sandboxPayments: false }, ...o });
const grant = (controls: ControlGrant[] = [control()], o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging',
  maxPages: 4, maxRequests: 200, maxSteps: 40, maxMinutes: 3, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, controls, ...o });
const order = (path = '/shop', o: Partial<TestCase> = {}): TestCase => ({ id: 'ORDER', requirementIds: ['R1'], title: 'place a test order', steps: [{ op: 'navigate', path }, { op: 'click', target: { role: 'button', name: 'Place order (test mode)' } }],
  assertions: [{ kind: 'textPresent', text: 'Order received' }], ...o });
const plan = (cases: TestCase[]): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'Placing an order shows Order received', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }] });
let n = 0;
const run = (g: ScopeGrant, p: InspectionPlan, shouldStop?: () => boolean) => runJob({ grant: g, plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)), ...(shouldStop ? { shouldStop } : {}) });
const refused = (g: ScopeGrant, p: InspectionPlan, why: RegExp) => assert.throws(() => validatePlan(p, g), (e: unknown) => e instanceof PolicyError && why.test(e.message));

test('policy: a destructive press needs an exact, approved, confirmed, unexpired grant in a test environment', () => {
  refused(grant([]), plan([order()]), /could pay, delete, send/);
  validatePlan(plan([order()]), grant());
  // the model cannot add a grant: a plan carrying its own "controls" is still refused
  refused(grant([]), { ...plan([order()]), controls: [control()] } as unknown as InspectionPlan, /could pay/);
  refused(grant([control({ role: 'member' })]), plan([order()]), /could pay/);                              // wrong role
  refused(grant([control({ route: '/basket' })]), plan([order()]), /could pay/);                           // wrong page
  refused(grant([control({ control: { role: 'button', name: 'Place order' } })]), plan([order()]), /could pay/); // not the exact control
  refused(grant([control({ origin: 'http://127.0.0.1:1' })]), plan([order()]), /could pay/);                // another website
  refused(grant([control({ environment: 'staging' })]), plan([order()]), /could pay/);                      // another environment
  refused(grant([control()], { environment: 'production', actionClass: 'read_only_authenticated' }), plan([order()]), /could pay/); // live system
  refused(grant([control({ expiresAt: new Date(Date.now() - 1000).toISOString() })]), plan([order()]), /could pay/);
  refused(grant([control({ isolation: { confirmedAt: null, by: null, statement: '', sandboxPayments: false } })]), plan([order()]), /could pay/);
  refused(grant([control({ kind: 'payment' })]), plan([order()]), /could pay/);                             // a payment needs a sandbox payment provider
  validatePlan(plan([order()]), grant([control({ kind: 'payment', isolation: { confirmedAt: new Date().toISOString(), by: 'developer', statement: 'Stripe test mode', sandboxPayments: true } })]));
  refused(grant([control({ kind: 'message' as never })]), plan([order()]), /could pay/);                    // external communication: never
  refused(grant(), plan([order('/shop', { repeat: { times: 2 } })]), /pressed 2 times; 1 approved/);        // repeated operation
  refused(grant(), plan([order(), { ...order(), id: 'ORDER2' }]), /pressed 2 times; 1 approved/);
});

test('run time: only the approved request goes through while the control is pressed', async () => {
  const p = plan([order()]); const before = hits.orders;
  const obs = await run(grant(), p);
  assert.equal(verify(p, obs).requirements[0]!.status, 'PASS');
  assert.equal(hits.orders, before + 1);
  assert.deepEqual(obs.cases[0]!.controlsUsed?.map((x) => [x.control, x.method]), [['CG1', 'POST']]);
  assert.ok(obs.sideEffects?.some((x) => x.url.endsWith('/api/orders')));
});

test('run time: same label but a different operation, a second request, or a write to another website are refused and never findings', async () => {
  for (const [path, check] of [
    ['/shop-other', () => assert.equal(hits.refunds, 0, 'the refund endpoint was never reached')],
    ['/shop-double', () => assert.equal(hits.orders, ordersBefore + 1, 'only one order')],
    ['/shop-external', () => assert.equal(hits.external, 0, 'nothing reached the other website')],
  ] as [string, () => void][]) {
    var ordersBefore = hits.orders;
    const p = plan([order(path)]); const obs = await run(grant([control({ route: path })]), p);
    const r = verify(p, obs).requirements[0]!;
    assert.equal(r.status, 'INCONCLUSIVE', path); assert.match(r.reason, /request its approval does not cover/, path);
    assert.ok(obs.cases[0]!.controlViolation, path);
    check();
  }
});

test('run time: a cancelled job presses nothing', async () => {
  const before = hits.orders; const p = plan([order()]);
  const obs = await run(grant(), p, () => true);
  assert.equal(hits.orders, before);
  assert.notEqual(verify(p, obs).requirements[0]!.status, 'PASS');
});
