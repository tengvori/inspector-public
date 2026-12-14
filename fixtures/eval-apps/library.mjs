// Blind evaluation domain (2026-12-13): a FICTIONAL lending library, written after the agent's last change and never
// shown to it during development. Members borrow and return books, see due dates and late fees; librarians see a staff
// dashboard and the inventory. Seedable defects; English or Mongolian. Loopback only, no mail, no payment.
import { createServer } from 'node:http';
import { fixtureWrite } from './server.mjs';   // used at call time only (the two modules import each other)

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => `$${n.toFixed(2)}`;
const T = {
  en: { name: 'Example Library', home: 'Home', catalogue: 'Catalogue', loans: 'My loans', fees: 'Fees', staff: 'Staff desk', inventory: 'Inventory', signIn: 'Sign in', email: 'Email', password: 'Password',
    available: 'Available', onLoan: 'On loan', borrow: 'Borrow', borrowed: 'Borrowed', due: 'Due back on', limit: 'You already have 3 books on loan. Return one first.', ret: 'Return', returned: 'Book returned',
    overdue: 'days overdue', feeTotal: 'Late fees owed', loansCount: 'Books on loan', allLoans: 'All loans', member: 'Member', title: 'Title', add: 'Add book', added: 'Book added', denied: 'Staff only', wrong: 'Wrong email or password', welcome: 'Welcome to the library.' },
  mn: { name: 'Жишээ Номын сан', home: 'Нүүр', catalogue: 'Номын жагсаалт', loans: 'Миний зээл', fees: 'Торгууль', staff: 'Ажилтны хэсэг', inventory: 'Бүртгэл', signIn: 'Нэвтрэх', email: 'Имэйл', password: 'Нууц үг',
    available: 'Боломжтой', onLoan: 'Зээлэгдсэн', borrow: 'Зээлэх', borrowed: 'Зээллээ', due: 'Буцаах огноо', limit: 'Танд аль хэдийн 3 ном зээлэгдсэн байна. Эхлээд нэгийг буцаана уу.', ret: 'Буцаах', returned: 'Ном буцаагдлаа',
    overdue: 'хоног хоцорсон', feeTotal: 'Төлөх торгууль', loansCount: 'Зээлэгдсэн ном', allLoans: 'Бүх зээл', member: 'Гишүүн', title: 'Гарчиг', add: 'Ном нэмэх', added: 'Ном нэмэгдлээ', denied: 'Зөвхөн ажилтанд', wrong: 'Имэйл эсвэл нууц үг буруу', welcome: 'Номын санд тавтай морил.' },
};
export const LIBRARY_ACCOUNTS = [
  { email: 'member@example.test', password: 'Synthetic-Member-1', role: 'member' },
  { email: 'librarian@example.test', password: 'Synthetic-Librarian-1', role: 'librarian' },
];

/** Approved data changes of the library test environment: borrowing and returning the seeded books, as a member, and
 *  adding books whose title carries the test namespace, as a librarian. */
export function libraryWriteGrants(app) {
  const books = Array.from({ length: 20 }, (_, i) => String(i + 1));
  return [fixtureWrite(app.origin, 'WL1', 'POST', '/catalogue/borrow', { fields: { id: books } }, 'member'), fixtureWrite(app.origin, 'WL2', 'POST', '/my-loans/return', { fields: { id: books } }, 'member'),
    fixtureWrite(app.origin, 'WL3', 'POST', '/staff/inventory/add', { namespace: 'Test Book' }, 'librarian')];
}

export function startLibraryApp(opts) {
  const { lang = 'en', defects = [], slow = 0 } = opts;
  const d = new Set(defects), t = T[lang];
  const DAY = 864e5, today = Date.parse('2026-12-12T00:00:00Z');
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const books = [], loans = [];
  // seeded data: one overdue loan for the member (5 days late) and one for another reader; the test-environment reset
  // hook restores exactly this (sessions stay signed in)
  const seed = () => {
    books.length = 0; loans.length = 0; returnedIds.clear();
    for (const [i, title] of ['The Old Map', 'River Songs', 'Night Garden', 'Glass Harbour', 'Winter Notes', 'Small Machines', 'Blue Kettle'].entries()) books.push({ id: i + 1, title });
    loans.push({ bookId: 1, who: 'member@example.test', due: today - 5 * DAY }, { bookId: 2, who: 'reader@example.test', due: today + 3 * DAY });
  };
  const sessions = new Map(), stats = { writes: 0, resets: 0 };
  const resetToken = opts.resetToken ?? 'synthetic-reset-token';
  const onLoan = (id) => loans.some((l) => l.bookId === id) || (d.has('return_keeps_unavailable') && returnedIds.has(id));
  const returnedIds = new Set();
  seed();

  const nav = (me) => [['/catalogue', t.catalogue], ...(me?.role === 'member' ? [['/my-loans', t.loans], ['/fees', t.fees]] : []), ...(me?.role === 'librarian' ? [['/staff', t.staff], ['/staff/inventory', t.inventory]] : [])];
  const page = (title, body, me) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ${esc(t.name)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0}header,main{padding:16px 20px}nav a{margin-right:14px}label{display:block;margin:8px 0}</style></head>
<body><header><strong>${esc(t.name)}</strong> <nav aria-label="Main"><a href="/">${esc(t.home)}</a>${nav(me).map(([h, l]) => `<a href="${h}">${esc(l)}</a>`).join('')}${me ? ` <span>${esc(me.email)}</span>` : ` <a href="/login">${esc(t.signIn)}</a>`}</nav></header>
<main><h1>${esc(title)}</h1>${body}</main><footer><small>${esc(t.name)} is fictional — synthetic evaluation data.</small></footer></body></html>`;
  const send = (res, status, html, headers = {}) => setTimeout(() => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(html); }, slow);
  const redirect = (res, to, headers = {}) => { res.writeHead(303, { location: to, ...headers }); res.end(); };
  const sid = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0])).sid;
  const form = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(Object.fromEntries(new URLSearchParams(b)))); });

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1'); const me = sessions.get(sid(req)) ?? null;
    // test hooks: brokenReset answers 200 without restoring the seed; resetEndsSessions signs everyone out
    if (u.pathname === '/__test/reset' && req.method === 'POST') { if (req.headers['x-test-reset'] !== resetToken) return send(res, 403, 'forbidden'); if (!opts.brokenReset) seed(); if (opts.resetEndsSessions) sessions.clear(); stats.resets++; return send(res, 200, 'reset'); }
    // the state answer is a fingerprint of the actual data, so a reset can be verified by content
    if (u.pathname === '/__test/state') return send(res, 200, `books=${books.length}; loans=${loans.map((l) => `${l.bookId}>${l.who}`).sort().join(',')}; returned=${[...returnedIds].sort().join(',')}`);
    if (req.method === 'POST') stats.writes++;
    if (u.pathname === '/login' && req.method === 'GET') return send(res, 200, page(t.signIn, `<form method="post" action="/login"><label>${esc(t.email)} <input name="email" type="email"></label><label>${esc(t.password)} <input name="password" type="password"></label><button>${esc(t.signIn)}</button></form>`));
    if (u.pathname === '/login' && req.method === 'POST') {
      const f = await form(req); const a = LIBRARY_ACCOUNTS.find((x) => x.email === f.email && x.password === f.password);
      if (!a) return send(res, 401, page(t.signIn, `<p role="alert">${esc(t.wrong)}</p>`));
      const s = Math.random().toString(36).slice(2) + Date.now().toString(36); sessions.set(s, { email: a.email, role: a.role });
      return redirect(res, '/', { 'set-cookie': `sid=${s}; Path=/; HttpOnly` });
    }
    if (u.pathname === '/') return send(res, 200, page(t.name, `<p>${esc(t.welcome)}</p><ul>${nav(me).map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join('')}</ul>`, me));
    if (u.pathname === '/catalogue') return send(res, 200, page(t.catalogue, `<table><tr><th>${esc(t.title)}</th><th></th><th></th></tr>${books.map((b) => `<tr><td>${esc(b.title)}</td><td data-testid="state-${b.id}">${onLoan(b.id) ? esc(t.onLoan) : esc(t.available)}</td><td>${me?.role === 'member' && !onLoan(b.id) ? `<form method="post" action="/catalogue/borrow"><input type="hidden" name="id" value="${b.id}"><button aria-label="${esc(t.borrow)} ${esc(b.title)}">${esc(t.borrow)}</button></form>` : ''}</td></tr>`).join('')}</table>`, me));
    if (u.pathname === '/catalogue/borrow' && req.method === 'POST') {
      if (!me || me.role !== 'member') return redirect(res, '/login');
      const f = await form(req); const b = books.find((x) => x.id === Number(f.id));
      if (!b || onLoan(b.id)) return send(res, 409, page(t.catalogue, `<p role="alert">${esc(t.onLoan)}</p>`, me));
      const mine = loans.filter((l) => l.who === me.email).length;
      if (mine >= 3 && !d.has('loan_limit_ignored')) return send(res, 409, page(t.catalogue, `<p role="alert">${esc(t.limit)}</p>`, me));
      const due = today + 14 * DAY; loans.push({ bookId: b.id, who: me.email, due }); returnedIds.delete(b.id);
      return send(res, 200, page(t.catalogue, `<p role="status">${esc(t.borrowed)}: ${esc(b.title)}.${d.has('no_due_date') ? '' : ` ${esc(t.due)} ${day(due)}.`}</p>`, me));
    }
    if (u.pathname === '/my-loans') {
      if (!me || me.role !== 'member') return redirect(res, '/login');
      const mine = loans.filter((l) => l.who === me.email);
      return send(res, 200, page(t.loans, `<table>${mine.map((l) => { const b = books.find((x) => x.id === l.bookId); return `<tr><td>${esc(b.title)}</td><td>${esc(t.due)} ${day(l.due)}</td><td><form method="post" action="/my-loans/return"><input type="hidden" name="id" value="${b.id}"><button aria-label="${esc(t.ret)} ${esc(b.title)}">${esc(t.ret)}</button></form></td></tr>`; }).join('')}</table>`, me));
    }
    if (u.pathname === '/my-loans/return' && req.method === 'POST') {
      if (!me || me.role !== 'member') return redirect(res, '/login');
      const f = await form(req); const i = loans.findIndex((l) => l.bookId === Number(f.id) && l.who === me.email);
      if (i >= 0) { loans.splice(i, 1); returnedIds.add(Number(f.id)); }
      return send(res, 200, page(t.loans, `<p role="status">${esc(t.returned)}</p>`, me));
    }
    if (u.pathname === '/fees') {
      if (!me || me.role !== 'member') return redirect(res, '/login');
      const rate = d.has('late_fee_wrong') ? 1 : 0.5;
      const late = loans.filter((l) => l.who === me.email && l.due < today).map((l) => ({ b: books.find((x) => x.id === l.bookId), days: Math.round((today - l.due) / DAY) }));
      return send(res, 200, page(t.fees, `<table>${late.map((x) => `<tr><td>${esc(x.b.title)}</td><td>${x.days} ${esc(t.overdue)}</td><td>${money(x.days * rate)}</td></tr>`).join('')}</table><p>${esc(t.feeTotal)}: <strong>${money(late.reduce((a, x) => a + x.days * rate, 0))}</strong></p>`, me));
    }
    if (u.pathname === '/staff' || u.pathname === '/staff/inventory' || u.pathname === '/staff/inventory/add') {
      if (!me) return redirect(res, '/login');
      const staffOnly = u.pathname !== '/staff/inventory' || !d.has('member_sees_inventory');
      if (me.role !== 'librarian' && staffOnly) return send(res, 403, page(t.staff, `<p role="alert">${esc(t.denied)}</p>`, me));
      if (u.pathname === '/staff') return send(res, 200, page(t.staff, `<p>${esc(t.loansCount)}: <strong>${loans.length + (d.has('loan_count_off') ? 1 : 0)}</strong></p><h2>${esc(t.allLoans)}</h2><table><tr><th>${esc(t.title)}</th><th>${esc(t.member)}</th><th>${esc(t.due)}</th></tr>${loans.map((l) => `<tr><td>${esc(books.find((x) => x.id === l.bookId).title)}</td><td>${esc(l.who)}</td><td>${day(l.due)}</td></tr>`).join('')}</table>`, me));
      if (u.pathname === '/staff/inventory/add' && req.method === 'POST') { const f = await form(req); const title = String(f.title ?? '').trim().slice(0, 80); if (title) books.push({ id: books.length + 1, title }); return send(res, 200, page(t.inventory, `<p role="status">${esc(t.added)}: ${esc(title)}</p>`, me)); }
      return send(res, 200, page(t.inventory, `<p>${books.length} ${esc(t.title).toLowerCase()}s</p><form method="post" action="/staff/inventory/add"><label>${esc(t.title)} <input name="title"></label><button>${esc(t.add)}</button></form>`, me));
    }
    return send(res, 404, page('404', '<p>Not found</p>', me));
  });
  return new Promise((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', () => {
    const a = server.address();
    resolve({ origin: `http://127.0.0.1:${a.port}`, stats, accounts: LIBRARY_ACCOUNTS, paths: {}, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
  }));
}
