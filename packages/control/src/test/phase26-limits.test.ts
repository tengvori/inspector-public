// Phase 2.6 commercial promise verification: each advertised per-inspection limit is checked at runtime, per product,
// below / at / above the catalog value (the catalog constant alone is not evidence). Roles and API checks go through the
// plan builder (signedInFor), document allowance through docAllowance, monthly Monitoring runs through chargeFor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vault, withDir, tenant } from './p21-helpers.js';
import { newId, openDb, type Db } from '../db.js';
import { signedInFor } from '../app.js';
import { applyEvent, chargeFor } from '../billing.js';
import { docAllowance } from '../documents.js';
import { setSetting } from '../db.js';
import { product, websiteCheckPlan, type InspectionPlan } from '@tengvori/core';

const DAY = 864e5, iso = (t: number) => new Date(t).toISOString();
const p = { id: 'p1', org_id: 'o1', origin: 'https://a.example' };
const cfg = { targetPolicy: 'open', vault } as never;
const grant = { actionClass: 'signin' } as never;
const PAID: InspectionPlan = { ...websiteCheckPlan('p1', 1), access: [{ role: 'R', loginPath: '/login', allowed: [], denied: [], crawl: false }] } as never;

function setup(db: Db, roles: number, apiChecks: number) {
  tenant(db, 'o1', 'u1', 'a@example.test');
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(iso(Date.now()));
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_contract: 'contract', prod_monitor: 'monitoring' }), 'test');
  for (let i = 0; i < roles; i++) db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, added_by_kind, added_at, expires_at) VALUES (?, 'o1', 'p1', ?, '/login', 'sealed', '[]', '[]', 'developer', ?, ?)`).run(newId(), `Role${i}`, iso(Date.now()), iso(Date.now() + 30 * DAY));
  const checks = Array.from({ length: apiChecks }, (_, i) => ({ id: `A${i}`, requirementIds: [], method: 'GET', path: `/api/${i}`, auth: 'without', expectStatus: [200] }));
  db.prepare("INSERT INTO api_plans (project_id, org_id, document_id, plan_enc, count, approved_at) VALUES ('p1', 'o1', 'd', ?, ?, ?)").run(vault.sealJson({ documentId: 'd', base: 'https://a.example', checks, requirements: [] }), apiChecks, iso(Date.now()));
}
function buy(db: Db, prod: 'delivery' | 'contract' | 'monitoring') {
  if (prod === 'monitoring') applyEvent(db, { type: 'subscription.active', data: { id: 'sub_1', status: 'active', product_id: 'prod_monitor', current_period_start: iso(Date.now() - DAY), current_period_end: iso(Date.now() + 29 * DAY), metadata: { org_id: 'o1', project_id: 'p1' } } });
  else applyEvent(db, { type: 'order.paid', data: { id: 'ord_' + prod, product_id: 'prod_' + prod, metadata: { org_id: 'o1' } } });
}

for (const prod of ['website_check', 'delivery', 'contract', 'monitoring'] as const) {
  const L = product(prod).limits;
  test(`${prod}: test-account roles ${L.testRoles} and API checks ${L.apiChecks} — below, at and above the limit`, withDir(`p26-lim-${prod}`, (_dir, path) => {
    for (const d of [-1, 0, 1]) {
      const roles = Math.max(0, L.testRoles + d), api = Math.max(0, L.apiChecks + d);
      const db = openDb(path.replace('.db', `${d + 1}.db`));
      try {
        setup(db, roles, api); if (prod !== 'website_check') buy(db, prod);
        const si = signedInFor(db, cfg, p, grant);
        assert.equal(si.access.length, Math.min(roles, L.testRoles), `roles: ${roles} configured`);
        assert.equal(si.api?.checks.length ?? 0, Math.min(api, L.apiChecks), `API checks: ${api} approved`);
        if (d === 1 && L.testRoles) assert.equal(si.held, true, 'what is over the limit is reported as held back, never silently dropped');
      } finally { db.close(); }
    }
  }));
}

test('contract documents and pages: free preview 1 / 20, Delivery 1 / 20, Contract 3 / 80 (pages are counted per document)', withDir('p26-docs', (_dir, path) => {
  const want = { website_check: [1, 20], delivery: [1, 20], contract: [3, 80], monitoring: [1, 20] } as const;
  for (const [prod, [docs, pages]] of Object.entries(want)) {
    const db = openDb(path.replace('.db', `-${prod}.db`));
    try {
      setup(db, 0, 0); if (prod !== 'website_check') buy(db, prod as 'delivery');
      assert.deepEqual(docAllowance(db, 'o1', 'p1'), { documents: docs, pages }, prod);
    } finally { db.close(); }
  }
}));

test('Monitoring: 4 scheduled inspections per month are charged, the 5th is refused; included retests still run', withDir('p26-monthly', (_dir, path) => {
  const db = openDb(path);
  try {
    setup(db, 1, 0); buy(db, 'monitoring');
    db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', ?)`).run(iso(Date.now()));
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const ch = chargeFor(db, 'o1', p.origin, PAID, null, 'p1'); assert.equal(ch.productId, 'monitoring', `run ${i + 1}`);
      const id = newId(); ids.push(id);
      db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, product_id, entitlement_id, charge_kind) VALUES (?, 'o1', 'p1', 'x', 'g', 1, 'completed', ?, ?, 'monitoring', ?, ?)`).run(id, iso(Date.now()), iso(Date.now()), ch.entitlementId, ch.kind);
    }
    assert.throws(() => chargeFor(db, 'o1', p.origin, PAID, null, 'p1'), (e: { status?: number }) => e.status === 402, '5th run of the month');
    assert.equal(chargeFor(db, 'o1', p.origin, PAID, ids[0]!, 'p1').productId, 'monitoring', 'a retest of a monthly run is included');
  } finally { db.close(); }
}));
