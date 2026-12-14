// Phase 1.6 §9: an independent development fixture with different business rules (a SaaS with Free and Pro roles), so
// improvements cannot be tuned to the store scenario. Provider disabled; checks prepared by a reviewer, approved by the
// buyer; defective build first, then the fixed build. Truth comes from the fixture's own defect switches.
//   npm run build && node scripts/truth-audit/contract-audit-saas.mjs
import { harness } from './lib.mjs';
import { startEvalApp, ACCOUNTS } from '../../fixtures/eval-apps/server.mjs';

const DEFECTS = ['free_gets_pro_feature', 'renewal_in_past'];
const R = [
  [1, 'Users on the Free plan must not be able to use advanced exports.', 'defect', 'ok', [['access_refused', { path: '/exports', role: 'Free', text: 'Export ready', refusal: 'Available on Pro' }]]],
  [2, 'Pro users must be able to open advanced exports.', 'ok', 'ok', [['role_access', { path: '/exports', role: 'Pro', text: 'Export ready' }]]],
  [3, 'Pro users must see the renewal date 2027-01-31 on their account page.', 'defect', 'ok', [['expected_value', { path: '/account', text: '2027-01-31', role: 'Pro' }]]],
  [4, 'Free users must see their plan named Free on the account page.', 'ok', 'ok', [['role_access', { path: '/account', role: 'Free', text: 'Free' }]]],
  [5, 'Pro users must see their plan named Pro on the account page.', 'ok', 'ok', [['role_access', { path: '/account', role: 'Pro', text: 'Pro' }]]],
  [6, 'The advanced exports page of a Pro user must offer a CSV download.', 'ok', 'ok', [['role_access', { path: '/exports', role: 'Pro', text: 'CSV' }]]],
  [7, 'A Free user can upgrade to Pro in test mode.', 'ok', 'ok', []],
  [8, 'After cancelling, Pro access must continue until the end of the paid period.', 'ok', 'ok', []],
  [9, 'Invoices must be emailed to customers every month.', 'untestable', 'untestable', []],
  [10, 'The dashboard should feel modern.', 'untestable', 'untestable', []],
  [11, 'Usage data is synchronised with the billing system through an API integration.', 'untestable', 'untestable', []],
];
const DOC = `# Example Cloud — statement of work (fictional)\n\n## Plans\n${R.map((r) => `- ${r[1]}`).join('\n')}\n`;
const byText = (s) => R.find((r) => (s ?? '').trim().startsWith(r[1].slice(0, 40)));

const H = await harness('contract-saas');
let fx = await startEvalApp({ domain: 'cloud', defects: DEFECTS }); const port = Number(new URL(fx.origin).port);
const buyer = await H.signup('saas-buyer@example.test');
const { pid, org } = await H.project(buyer, fx.origin, 'Example Cloud contract');
const ent = H.credit(org, 'contract', 3);
const f = { env: 'staging', version: '1.0-rc', att_dedicated: '1', att_data: '1', att_allowed: '1' };
[['Free', ACCOUNTS.cloud[0]], ['Pro', ACCOUNTS.cloud[1]]].forEach(([role, a], i) => Object.assign(f, { [`role_${i + 1}`]: role, [`login_${i + 1}`]: '/login', [`user_${i + 1}`]: a.email, [`pass_${i + 1}`]: a.password, [`allow_${i + 1}`]: '', [`deny_${i + 1}`]: '' }));
await buyer.get(`/p/${pid}/access`); await buyer.post(`/p/${pid}/access/add`, f);
await buyer.get(`/p/${pid}/permission/signed-in`); await buyer.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
await buyer.get(`/p/${pid}/requirements`); const up = await buyer.upload(`/p/${pid}/requirements/upload`, 'cloud-sow.md', DOC); const did = up.location.split('/')[4];
const rev = await buyer.get(`/p/${pid}/d/${did}`);
const pre = [...rev.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})" checked/g)].map((m) => m[1]);
const all = [...rev.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]);
const account = H.text(rev.body).match(/\d+ sentence\(s\) and table row\(s\) read[^.]*\./)?.[0];
await buyer.post(`/p/${pid}/d/${did}/approve`, { inc: all });
H.say(`extracted ${pre.length} pre-selected + ${all.length - pre.length} possible/unclear offered of ${R.length}; approved ${all.length}; ${account}`);
const rv = await H.signup('saas-reviewer@example.test');
H.db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, (SELECT id FROM users WHERE email = ?), 'reviewer', ?)").run(org, 'saas-reviewer@example.test', new Date().toISOString());
const opts = [...(await rv.get(`/p/${pid}/checks`)).body.matchAll(/<option value="(R-[0-9a-f]{6})">([^<]*)<\/option>/g)].map((m) => [m[1], H.text(m[2])]);
let created = 0; const refused = [];
for (const r of R) for (const [t, v] of r[4]) { const o = opts.find(([, s]) => s.startsWith(r[1].slice(0, 40))); if (!o) { refused.push(`R${r[0]} not offered`); continue; }
  await rv.get(`/p/${pid}/checks`); const res = await rv.post(`/p/${pid}/checks`, { requirement: o[0], template: t, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [`v_${k}`, x])) });
  if (res.status === 303) created++; else refused.push(`R${r[0]} ${t}: ${H.text(res.body).slice(0, 140)}`); }
for (const id of [...(await buyer.get(`/p/${pid}/checks`)).body.matchAll(/\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1])) { await buyer.get(`/p/${pid}/checks`); await buyer.post(`/p/${pid}/checks/${id}/approve`, {}); }
H.say(`checks created ${created}; refused ${refused.length} ${refused.join(' | ')}`);
const tally = (rep, b) => { const rows = (rep?.requirements ?? []).filter((q) => byText(q.statement)).map((q) => { const r = byText(q.statement); const truth = r[b === 'defective' ? 2 : 3]; return { n: r[0], status: q.status, truth, reason: q.reason }; });
  const c = (s) => rows.filter((x) => x.status === s).length;
  return { rows, counts: { verified: c('PASS'), failed: c('FAIL'), notVerified: c('INCONCLUSIVE'), blocked: c('BLOCKED_ACCESS'), notTested: c('NOT_TESTED'), unsupported: c('MANUAL_REQUIRED'),
    falseFindings: rows.filter((x) => x.status === 'FAIL' && x.truth !== 'defect').length, falsePass: rows.filter((x) => x.status === 'PASS' && x.truth !== 'ok').length, defectsPlanted: rows.filter((x) => x.truth === 'defect').length, defectsFound: rows.filter((x) => x.truth === 'defect' && x.status === 'FAIL').length } }; };
const r1 = await H.run(buyer, pid); const t1 = tally(r1.report, 'defective');
H.say(`defective build: ${r1.state} charged=${!!r1.entitlement_id} ${JSON.stringify(t1.counts)}`);
await fx.close(); fx = await startEvalApp({ domain: 'cloud', defects: [], port });
await buyer.get(`/p/${pid}/i/${r1.jid}/report`); const rt = await buyer.post(`/p/${pid}/i/${r1.jid}/retest`, { kind: 'repeat' });
await H.work(); const j2 = H.db.prepare('SELECT state, report_json, entitlement_id FROM jobs WHERE id = ?').get(rt.location.match(/\/i\/([\w-]{16})/)[1]);
const t2 = tally(JSON.parse(j2.report_json), 'fixed');
H.say(`fixed build retest: ${j2.state} ${JSON.stringify(t2.counts)}`);
const credits = H.db.prepare('SELECT credits_used, credits_total FROM entitlements WHERE id = ?').get(ent);
H.say(`credits ${credits.credits_used} of ${credits.credits_total}`);
await H.shot(buyer, `/p/${pid}/coverage`, 'coverage-saas');
H.save('result.json', { requirements: R.map((r) => ({ n: r[0], text: r[1], defective: r[2], fixed: r[3] })), preselected: pre.length, offered: all.length, checksCreated: created, refused, defective: t1, fixed: t2, credits });
await fx.close(); await H.close();
