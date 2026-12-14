// Deterministic check that every seeded library defect does what scenarios.mjs says, and the clean build does not.
//   node fixtures/eval-apps/library.check.mjs
import assert from 'node:assert/strict';
import { startLibraryApp, LIBRARY_ACCOUNTS } from './library.mjs';

async function client(app) {
  let cookie = '';
  const go = async (path, body) => {
    const r = await fetch(app.origin + path, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: body ? new URLSearchParams(body).toString() : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, text: await r.text() };
  };
  return { go, login: (role) => { const a = LIBRARY_ACCOUNTS.find((x) => x.role === role); return go('/login', { email: a.email, password: a.password }); } };
}

async function run(defects) {
  const app = await startLibraryApp({ defects });
  const has = (k) => defects.includes(k);
  try {
    const m = await client(app); await m.login('member');
    // L1: borrow shows the due date
    const b1 = await m.go('/catalogue/borrow', { id: '3' });
    assert.equal(b1.status, 200);
    assert.equal(/Due back on 2026-12-26/.test(b1.text), !has('no_due_date'), 'L1');
    // L2: member already has 2 loans now (seeded + book 3); two more reach 4 only with the defect
    await m.go('/catalogue/borrow', { id: '4' });
    const b3 = await m.go('/catalogue/borrow', { id: '5' });
    assert.equal(b3.status === 200, has('loan_limit_ignored'), 'L2');
    // L3: return book 3, it is available again
    await m.go('/my-loans/return', { id: '3' });
    const cat = await m.go('/catalogue');
    assert.equal(/data-testid="state-3">Available/.test(cat.text), !has('return_keeps_unavailable'), 'L3');
    // L4: 5 days overdue at $0.50 = $2.50
    const fees = await m.go('/fees');
    assert.equal(/Late fees owed: <strong>\$2\.50<\/strong>/.test(fees.text), !has('late_fee_wrong'), 'L4');
    // L5: members are refused the inventory
    assert.equal((await m.go('/staff/inventory')).status === 403, !has('member_sees_inventory'), 'L5');
    // L6 and L7 as the librarian
    const l = await client(app); await l.login('librarian');
    const desk = await l.go('/staff');
    const shown = Number(desk.text.match(/Books on loan: <strong>(\d+)<\/strong>/)[1]);
    const rows = (desk.text.match(/<tr><td>/g) ?? []).length;
    assert.equal(shown === rows, !has('loan_count_off'), 'L6');
    const add = await l.go('/staff/inventory/add', { title: 'Test Book 1' });
    assert.equal(add.status, 200);
    assert.match((await l.go('/catalogue')).text, /Test Book 1/, 'L7');
  } finally { await app.close(); }
}

for (const set of [[], ['no_due_date', 'late_fee_wrong', 'member_sees_inventory'], ['loan_limit_ignored', 'return_keeps_unavailable', 'loan_count_off']]) {
  await run(set); console.log('ok', set.join(', ') || 'clean');
}
