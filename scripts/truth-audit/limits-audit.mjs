// Product truth audit: which page and time limits a paid inspection actually runs with (grant created on the free plan,
// credit bought afterwards; and a project created after the purchase).   node scripts/truth-audit/limits-audit.mjs
import { harness } from './lib.mjs';
import { startEvalApp } from '../../fixtures/eval-apps/server.mjs';
const H = await harness('limits'); const fx = await startEvalApp({ domain: 'store' }); const out = {};
const c = await H.signup('limits@example.test');
const a = await H.project(c, fx.origin, 'Permission before purchase');
H.credit(a.org, 'delivery', 2);
const g1 = JSON.parse(H.db.prepare('SELECT grant_json FROM scope_grants WHERE project_id = ? ORDER BY created_at DESC, version DESC').get(a.pid).grant_json);
const r1 = await H.run(c, a.pid); const j1 = H.db.prepare('SELECT g.grant_json FROM jobs j JOIN scope_grants g ON g.id = j.grant_id AND g.version = j.grant_version WHERE j.id = ?').get(r1.jid);
out.permissionBeforePurchase = { grantPages: g1.maxPages, grantMinutes: g1.maxMinutes, jobGrant: JSON.parse(j1.grant_json).maxPages, pagesInspected: r1.report?.pages };
const fx2 = await startEvalApp({ domain: 'clinic' });
const b = await H.project(c, fx2.origin, 'Permission after purchase');
const g2 = JSON.parse(H.db.prepare('SELECT grant_json FROM scope_grants WHERE project_id = ?').get(b.pid).grant_json);
out.permissionAfterPurchase = { grantPages: g2.maxPages, grantMinutes: g2.maxMinutes };
out.catalog = { deliveryPages: 50, deliveryMinutes: 30, contractMinutes: 60, monitoringMinutes: 120 };
H.say(JSON.stringify(out)); H.save('limits-audit.json', out); await fx.close(); await fx2.close(); await H.close();
