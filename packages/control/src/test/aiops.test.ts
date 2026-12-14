// AI budget ledger on the control-plane database: off by default, platform and workspace limits, reservations count
// until released, usage rows carry no prompt content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiGateway, BudgetExceeded, MockProvider } from '@tengvori/ai';
import { openDb, setSetting } from '../db.js';
import { SqliteUsageStore, aiSummary, saveAiSettings } from '../aiops.js';

test('AI ledger: off until switched on; platform and workspace budgets; reservations; no content stored', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01'), ('o2', 'B', '2026-01-01')").run();
  // phase 2: the gateway needs the workspace's AI consent before any provider request
  db.prepare("INSERT INTO org_settings (org_id, ai_consent_at) VALUES ('o1', '2026-01-01'), ('o2', '2026-01-01')").run();
  const store = new SqliteUsageStore(db);
  assert.deepEqual(store.reserve('o1', null, 'extract_requirements', 10), { ok: false, scope: 'disabled' }, 'AI is off by default');
  saveAiSettings(db, 'admin', true, '1.00', '0.60');
  const r1 = store.reserve('o1', 'j1', 'extract_requirements', 500_000); assert.equal(r1.ok, true);
  assert.deepEqual(store.reserve('o1', 'j1', 'extract_requirements', 200_000), { ok: false, scope: 'workspace' }, 'open reservations count against the workspace');
  const r2 = store.reserve('o2', 'j2', 'extract_requirements', 450_000); assert.equal(r2.ok, true);
  assert.deepEqual(store.reserve('o2', 'j2', 'extract_requirements', 100_000), { ok: false, scope: 'platform' }, 'and against the platform');
  if (r1.ok) store.release(r1.id); if (r2.ok) store.release(r2.id);
  const gw = new AiGateway(new MockProvider(() => '{"explanations":[]}'), store, 0);
  await gw.call({ orgId: 'o1', jobId: 'j1', purpose: 'explain_findings', model: 'claude-haiku-5-5', system: 'SYSTEM SECRET PROMPT', user: 'CUSTOMER CONTRACT TEXT', maxTokens: 100 });
  const s = aiSummary(db);
  assert.equal(s.rows.length, 1); assert.ok(s.spent > 0);
  const raw = JSON.stringify(db.prepare('SELECT * FROM ai_usage').all());
  assert.ok(!raw.includes('CUSTOMER CONTRACT') && !raw.includes('SYSTEM SECRET'), 'prompts are not stored');
  setSetting(db, 'ai_enabled', '0', 'admin');
  await assert.rejects(gw.call({ orgId: 'o1', jobId: null, purpose: 'explain_findings', model: 'claude-haiku-5-5', system: 's', user: 'u', maxTokens: 10 }), BudgetExceeded);
  assert.throws(() => saveAiSettings(db, 'admin', true, '1', '5'), /cannot exceed/);
  db.close();
});
