// Product truth audit §5: a 23-requirement contract against the synthetic store, traced Document → Extraction →
// Approval → Check → Execution → Evidence → Verdict → Retest, in two modes run separately:
//   A. provider disabled: rules extraction; checks are guided templates a reviewer prepares (here: the auditor);
//   B. scripted model: a MockProvider answers extraction and planning from a fixed script written by the auditor.
// Mode B proves the AI path is wired, NOT that a real model would plan these checks.
// Truth comes from the auditor's own fixture configuration (defects switched on), not from any hidden benchmark.
//   npm run build && node scripts/truth-audit/contract-audit.mjs
import { MockProvider } from '@tengvori/ai';
import { compileTemplate } from '@tengvori/core';
import { harness } from './lib.mjs';
import { startEvalApp } from '../../fixtures/eval-apps/server.mjs';
import { aiRuntime, saveAiSettings, setAiFeatures } from '../../packages/control/dist/aiops.js';
import { SAFE_SYNTHETIC } from '../../packages/control/dist/aiplan.js';

const DEFECTS = ['price_mismatch', 'product_page_missing', 'out_of_stock_addable'];
// [n, sentence, truth on the defective build, truth on the fixed build, guided check(s) a reviewer would prepare]
// truth: ok = works, defect = broken, untestable = nothing observable / ambiguous / outside the website
const R = [
  [1, 'The Mug must cost $12.00 on its product page.', 'defect', 'ok', [['expected_value', { path: '/item/1', text: '$12.00' }]]],
  [2, 'The T-shirt must cost $25.00 on its product page.', 'defect', 'ok', [['expected_value', { path: '/item/2', text: '$25.00' }]]],
  [3, 'The Cap must cost $18.00 on its product page.', 'ok', 'ok', [['expected_value', { path: '/item/3', text: '$18.00' }]]],
  [4, 'The T-shirt must have a working product page.', 'defect', 'ok', [['visible_content', { path: '/item/2', text: 'T-shirt' }]]],
  [5, 'The Mug must have a working product page.', 'ok', 'ok', [['visible_content', { path: '/item/1', text: 'Mug' }]]],
  [6, 'The Products page must list the Mug, the T-shirt and the Cap.', 'ok', 'ok', [['visible_content', { path: '/products', text: 'Mug' }], ['visible_content', { path: '/products', text: 'T-shirt' }], ['visible_content', { path: '/products', text: 'Cap' }]]],
  [7, 'The Products page must show the price $12.00 next to the Mug.', 'ok', 'ok', [['expected_value', { path: '/products', text: '$12.00' }]]],
  [8, 'A product that is out of stock must be marked Out of stock on its product page.', 'ok', 'ok', [['visible_content', { path: '/item/3', text: 'Out of stock' }]]],
  [9, 'Products that are out of stock must not be addable to the cart.', 'defect', 'ok', [['access_refused', { path: '/item/3', role: '', text: 'Add to cart' }]]],
  [10, 'The cart page must show the total.', 'ok', 'ok', [['visible_content', { path: '/cart', text: 'Total' }]]],
  [11, 'The cart total must equal each item price multiplied by its quantity.', 'ok', 'ok', []],
  [12, 'The discount code SAVE10 must reduce the cart total by 10%.', 'ok', 'ok', []],
  [13, 'An order must not be placed without a delivery address.', 'ok', 'ok', [['required_field', { path: '/checkout', field: 'Delivery address', button: 'Place order (test mode)', text: 'Enter a delivery address' }]]],
  [14, 'The checkout page must ask for a delivery address.', 'ok', 'ok', [['visible_content', { path: '/checkout', text: 'Delivery address' }]]],
  [15, 'The home page must link to the Products page.', 'ok', 'ok', [['navigation', { path: '/', link: 'Products', to: '/products' }]]],
  [16, 'The cart must be reachable from the Products page.', 'ok', 'ok', [['navigation', { path: '/products', link: 'Cart', to: '/cart' }]]],
  [17, 'Visitors must be able to use the shop on a phone.', 'untestable', 'untestable', []],
  [18, 'The shop should look modern.', 'untestable', 'untestable', []],
  [19, 'The shop should be fast.', 'untestable', 'untestable', []],
  [20, 'Customers must receive an email confirmation after ordering.', 'untestable', 'untestable', []],
  [21, 'Orders must be sent to the warehouse system through an API integration.', 'untestable', 'untestable', []],
  [22, 'The developer must provide 30 days of support after launch.', 'untestable', 'untestable', []],
  [23, 'The developer must hand over the source code repository.', 'untestable', 'untestable', []],
];
const DOC = `# Example Store — statement of work (fictional)\n\n## Catalogue\n${R.slice(0, 9).map((r) => `- ${r[1]}`).join('\n')}\n\n## Cart and checkout\n${R.slice(9, 16).map((r) => `- ${r[1]}`).join('\n')}\n\n## Quality\n${R.slice(16, 20).map((r) => `- ${r[1]}`).join('\n')}\n\n## Integration and support\n${R.slice(20).map((r) => `- ${r[1]}`).join('\n')}\n`;
const byText = (s) => R.find((r) => (s ?? '').replace(/^- /, '').trim().startsWith(r[1].slice(0, 40)));

// the scripted model: extraction classifies by the auditor's script; planning returns the same steps the templates build
const script = new MockProvider((req) => {
  if (/"excerpt":"\.\.\."/.test(req.system)) return JSON.stringify({ requirements: R.map((r) => ({ excerpt: r[1], interpretation: r[1], importance: r[0] <= 16 ? 'important' : 'nice',
    method: r[0] === 21 ? 'api' : r[0] === 23 ? 'source' : [20, 22].includes(r[0]) ? 'manual' : 'browser', access: r[0] === 21 ? 'api_credentials' : r[0] === 23 ? 'repository' : [20, 22].includes(r[0]) ? 'none' : 'public', acceptance: [] })) });
  if (/"domain":"short label"/.test(req.system)) return JSON.stringify({ domain: 'online store', summary: 'sells three products', actors: ['visitor'], entities: ['product', 'cart'], journeys: [], invariants: [], questions: [], confidence: 'medium' });
  if (/\{"cases":\[/.test(req.system)) {
    // the requirement list is embedded (possibly JSON-escaped) in the message: each id is followed by its statement
    const parts = req.user.split(/(R-[0-9a-f]{6})/); const reqs = [];
    for (let i = 1; i < parts.length; i += 2) { const id = parts[i], after = parts[i + 1].replace(/\\"/g, '"'); const r = R.find((x) => after.includes(x[1].slice(0, 40))); if (r && !reqs.some((q) => q[0] === id)) reqs.push([id, r[1]]); }
    const cases = []; const unchecked = [];
    for (const [id, st] of reqs) { const r = byText(st); if (!r || !r[4].length) { unchecked.push({ requirementId: id, reason: 'not checkable with the vocabulary' }); continue; }
      r[4].forEach(([t, v], k) => { try { const c = compileTemplate(t, { role: '', ...v }, `C${r[0]}_${k}`, id, SAFE_SYNTHETIC); cases.push(c); } catch (e) { unchecked.push({ requirementId: id, reason: e.message }); } }); }
    return JSON.stringify({ cases, unchecked });
  }
  return '{}';
});

const out = {};
for (const mode of ['provider_disabled', 'scripted_model']) {
  const H = await harness(`contract-${mode}`, mode === 'scripted_model' ? (db) => { saveAiSettings(db, 'audit', true, '5.00', '5.00'); setAiFeatures(db, 'audit', { extract: true, plan: true }); return { ai: aiRuntime(db, script) }; } : {});
  let fx = await startEvalApp({ domain: 'store', defects: DEFECTS }); const port = Number(new URL(fx.origin).port);
  const buyer = await H.signup(`buyer-${mode}@example.test`);
  const { pid, org } = await H.project(buyer, fx.origin, `Store contract (${mode})`);
  const ent = H.credit(org, 'contract', 3);
  if (mode === 'scripted_model') { await buyer.get('/account?tab=ai'); await buyer.post('/account/ai', { on: '1' }); }
  await buyer.get(`/p/${pid}/requirements`);
  const up = await buyer.upload(`/p/${pid}/requirements/upload`, 'store-sow.md', DOC, mode === 'scripted_model' ? { ai: '1' } : {});
  const did = up.location.split('/')[4];
  for (let i = 0; i < 40; i++) { const st = H.db.prepare('SELECT state FROM documents WHERE id = ?').get(did).state; if (st !== 'parsing') break; await new Promise((r) => setTimeout(r, 200)); }
  const rev = await buyer.get(`/p/${pid}/d/${did}`);
  const ids = [...rev.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]);
  await buyer.post(`/p/${pid}/d/${did}/approve`, { inc: ids });
  const reqs = H.db.prepare('SELECT 1').get() && (await buyer.get(`/p/${pid}/coverage`)).body;
  const extractedTexts = [...rev.body.matchAll(/name="txt_(R-[0-9a-f]{6})"[^>]*value="([^"]*)"/g)].map((m) => [m[1], H.text(m[2])]);
  H.say(`[${mode}] extracted ${ids.length} of ${R.length}; approved ${ids.length}`);
  // checks
  let created = 0, refused = [];
  if (mode === 'provider_disabled') {
    const rv = await H.signup(`reviewer-${mode}@example.test`);
    H.db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, (SELECT id FROM users WHERE email = ?), 'reviewer', ?)").run(org, `reviewer-${mode}@example.test`, new Date().toISOString());
    const pg = await rv.get(`/p/${pid}/checks`);
    const opts = [...pg.body.matchAll(/<option value="(R-[0-9a-f]{6})">([^<]*)<\/option>/g)].map((m) => [m[1], H.text(m[2])]);
    for (const r of R) for (const [t, v] of r[4]) {
      const o = opts.find(([, s]) => s.startsWith(r[1].slice(0, 40))); if (!o) { refused.push(`R${r[0]} ${t}: requirement not offered for browser checks`); continue; }
      await rv.get(`/p/${pid}/checks`); const res = await rv.post(`/p/${pid}/checks`, { requirement: o[0], template: t, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [`v_${k}`, x])) });
      if (res.status === 303) created++; else refused.push(`R${r[0]} ${t}: ${H.text(res.body).replace(/^Something went wrong /, '').slice(0, 150)}`);
    }
    const list = await buyer.get(`/p/${pid}/checks`);
    for (const id of [...list.body.matchAll(/\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1])) { await buyer.get(`/p/${pid}/checks`); await buyer.post(`/p/${pid}/checks/${id}/approve`, {}); }
  } else {
    const first = await H.run(buyer, pid); H.say(`  first run for the site inventory: ${first.state ?? first.error}`);
    await buyer.get(`/p/${pid}/review`); const pr = await buyer.post(`/p/${pid}/ai-plan`, {});
    const p = H.db.prepare("SELECT cases_json, rejected_json FROM plan_proposals WHERE project_id = ? AND state = 'draft' ORDER BY created_at DESC").get(pid);
    const cases = p ? JSON.parse(p.cases_json) : []; created = cases.length; refused = p ? JSON.parse(p.rejected_json).map((x) => JSON.stringify(x).slice(0, 160)) : [`proposal ${pr.status}: ${H.text(pr.body).slice(0, 160)}`];
    await buyer.get(`/p/${pid}/review`); await buyer.post(`/p/${pid}/ai-plan/approve`, { case: cases.map((c) => c.id) });
  }
  H.say(`  checks created ${created}; refused ${refused.length}`); refused.forEach((x) => H.say(`    refused: ${x}`));
  const readiness = H.text((await buyer.get(`/p/${pid}/run`)).body).match(/\d+ \/ \d+ of your approved requirements[^.]*\./)?.[0];
  H.say(`  readiness: ${readiness}`);
  const tally = (rep, build) => {
    const rows = (rep?.requirements ?? []).filter((q) => q.source?.kind === 'document' || byText(q.statement)).map((q) => { const r = byText(q.statement); const truth = r ? r[build === 'defective' ? 2 : 3] : '?';
      return { n: r?.[0], status: q.status, truth, falseFinding: q.status === 'FAIL' && truth !== 'defect', falsePass: q.status === 'PASS' && truth !== 'ok', missed: truth === 'defect' && q.status !== 'FAIL', reason: q.reason }; });
    const c = (s) => rows.filter((x) => x.status === s).length;
    return { rows: rows.sort((a, b) => a.n - b.n), counts: { verified: c('PASS'), failed: c('FAIL'), notVerified: c('INCONCLUSIVE'), blocked: c('BLOCKED_ACCESS'), notTested: c('NOT_TESTED'), unsupported: c('MANUAL_REQUIRED'), error: c('ERROR'),
      falseFindings: rows.filter((x) => x.falseFinding).length, falsePass: rows.filter((x) => x.falsePass).length, defectsPlanted: rows.filter((x) => x.truth === 'defect').length, defectsFound: rows.filter((x) => x.truth === 'defect' && x.status === 'FAIL').length } };
  };
  const r1 = await H.run(buyer, pid); const t1 = tally(r1.report, 'defective');
  H.say(`  defective build: ${r1.state} charged=${!!r1.entitlement_id} ${JSON.stringify(t1.counts)}`);
  await fx.close(); fx = await startEvalApp({ domain: 'store', defects: [], port });
  await buyer.get(`/p/${pid}/i/${r1.jid}/report`); const rt = await buyer.post(`/p/${pid}/i/${r1.jid}/retest`, { kind: 'repeat' });
  const jid2 = rt.location?.match(/\/i\/([\w-]{16})/)?.[1];
  const { workOnce } = await import('../../packages/control/dist/worker.js');
  await workOnce(H.db, { dataDir: H.dir, baseUrl: H.base, vault: H.vault }, 'w');
  const j2 = H.db.prepare('SELECT state, report_json, entitlement_id FROM jobs WHERE id = ?').get(jid2); const t2 = tally(j2 ? JSON.parse(j2.report_json) : null, 'fixed');
  H.say(`  fixed build retest: ${j2?.state} ${JSON.stringify(t2.counts)}`);
  await H.shot(buyer, `/p/${pid}/coverage`, 'coverage-after-retest'); await H.shot(buyer, `/p/${pid}/i/${r1.jid}/report`, 'report-defective-build');
  const credits = H.db.prepare('SELECT credits_used, credits_total FROM entitlements WHERE id = ?').get(ent);
  out[mode] = { extracted: ids.length, approved: ids.length, extractedTexts: extractedTexts.length, checksCreated: created, checksRefused: refused, readiness, defective: t1, fixed: t2, credits, retestCharged: j2?.entitlement_id === r1.entitlement_id ? 'included retest (same entitlement)' : j2?.entitlement_id };
  H.save('result.json', out[mode]);
  await fx.close(); await H.close();
}
const { writeFileSync } = await import('node:fs');
writeFileSync('docs/audit/contract-audit.json', JSON.stringify({ contract: DOC, requirements: R.map((r) => ({ n: r[0], text: r[1], defective: r[2], fixed: r[3], guidedChecks: r[4].length })), ...out }, null, 1));
