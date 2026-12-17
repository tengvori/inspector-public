// Synthetic "commissioned" booking website for Tengvori Inspector tests. FICTIONAL: Example Dental (synthetic).
// It is a controlled target with deliberately seeded defects and a known ground truth (GROUND_TRUTH below).
//   v1 defects: double booking allowed; /about links to a missing page; JavaScript error on /services;
//               pricing table wider than a phone; logo image without alt text; requests an asset outside the scope.
//   v2: fixes double booking, the missing page and the JavaScript error; REGRESSION: the confirmation message is gone.
//   v3: every seeded defect fixed (used to show a fully verified report in the design gallery).
// Signed-in area (Level B): synthetic accounts (patient, staff, one with a second sign-in step). v1 defect: a patient
// can open the staff dashboard; v2 refuses it. The dashboard has a destructive button that inspections must never press.
// Binds to 127.0.0.1 only.
import { createServer } from 'node:http';

export const GROUND_TRUTH = {
  1: { doubleBooking: 'defect', confirmation: 'works', brokenLink: 'defect', jsError: 'defect', phoneOverflow: 'defect', imageAlt: 'defect', cancel: 'works', patientSeesStaffDashboard: 'defect' },
  2: { doubleBooking: 'works', confirmation: 'defect', brokenLink: 'works', jsError: 'works', phoneOverflow: 'defect', imageAlt: 'defect', cancel: 'works', patientSeesStaffDashboard: 'works' },
  3: { doubleBooking: 'works', confirmation: 'works', brokenLink: 'works', jsError: 'works', phoneOverflow: 'works', imageAlt: 'works', cancel: 'works', patientSeesStaffDashboard: 'works' },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SLOTS = ['09:00', '09:30', '10:00', '10:30', '11:00'];

export const ACCOUNTS = [
  { email: 'patient@example.test', password: 'Synthetic-Patient-1', name: 'Test Patient', role: 'patient' },
  { email: 'staff@example.test', password: 'Synthetic-Staff-1', name: 'Test Staff', role: 'staff' },
  { email: 'mfa@example.test', password: 'Synthetic-Mfa-1', name: 'Second Step', role: 'staff', mfa: true },
];

export const API_TOKEN = 'synthetic-api-token';
const BOOKING = { type: 'object', required: ['id', 'slot', 'status'], properties: { id: { type: 'integer' }, slot: { type: 'string' }, status: { type: 'string', enum: ['booked', 'cancelled'] } } };
const OPENAPI = { openapi: '3.0.3', info: { title: 'Example Dental API (synthetic)', version: '1.0' }, servers: [{ url: '/api' }],
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, schemas: { Booking: BOOKING } }, security: [{ bearer: [] }],
  paths: {
    '/slots': { get: { summary: 'Free appointment times', security: [], responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['slots'], properties: { slots: { type: 'array', items: { type: 'object', required: ['time', 'available'], properties: { time: { type: 'string' }, available: { type: 'boolean' } } } } } } } } } } } },
    '/bookings': { get: { summary: 'All bookings', responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Booking' } } } } }, 401: { description: 'no token' } } },
      post: { summary: 'Create a booking', responses: { 201: { description: 'created' } } } },
    '/bookings/{id}': { get: { summary: 'One booking', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', example: 1 } }], responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Booking' } } } } } } },
  } };
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

/** Approved data changes of the example booking site: booking one of its time slots and cancelling a booking made in the
 *  run (anonymous visitor). The page's own "last seen" beacon and the staff "delete all" are never approved. */
export function bookingWriteGrants(origin) {
  const at = new Date().toISOString();
  const w = (id, path, c) => ({ id, environment: 'local_fixture', origin, method: 'POST', path, operation: `POST ${path}`, ...c, maxCount: 50, expiresAt: new Date(Date.now() + 6 * 3600e3).toISOString(),
    approvedBy: 'evaluator', approvedAt: at, isolation: { confirmedAt: at, by: 'evaluator', statement: 'synthetic application on the inspection machine' } });
  return [w('WB1', '/book', { fields: { slot: SLOTS } }), w('WB2', '/bookings/*/cancel', { pathValues: Array.from({ length: 50 }, (_, i) => String(i + 1)) })];
}

export function startFixture({ version = 1, port = 0 } = {}) {
  const sessions = new Map(); const stats = { deleteAll: 0, posts: 0, logins: 0 };
  const bookings = [];
  let seq = 0;
  const layout = (title, body, extraHead = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — Example Dental (synthetic)</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#222}header,main,footer{padding:16px 20px}nav a{margin-right:14px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 10px}${version >= 3 ? '.wide{width:100%;max-width:900px}' : '.wide{width:900px}'}label{display:block;margin:10px 0 4px}button{margin-top:12px;padding:8px 14px}.msg{padding:10px;background:#eef;border-radius:6px}</style>${extraHead}</head>
<body><header><img src="/logo.svg" width="120" height="32"${version >= 3 ? ' alt="Example Dental"' : ''}><nav><a href="/">Home</a><a href="/services">Services</a><a href="/pricing">Pricing</a><a href="/book">Book an appointment</a><a href="/bookings">My bookings</a><a href="/about">About</a></nav></header>
<main>${body}</main><footer><small>Example Dental is fictional. Synthetic test application for Tengvori Inspector. Version ${version}.</small></footer></body></html>`;
  const send = (res, status, html, headers = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(html); };
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/logo.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="32"><rect width="120" height="32" fill="#2a6"/></svg>'); }
    // an unlinked page that redirects to another origin (scope test: redirects are not routed by the browser driver)
    if (u.pathname === '/partner') { const a = server.address(); res.writeHead(302, { location: `http://localhost:${a.port}/` }); return res.end(); }
    // ── API (Level C): documented in /api/openapi.json. v1 defects: /api/bookings answers without a token, and
    //    /api/slots returns "available" as text instead of true/false. v2 fixes both. ──
    if (u.pathname === '/api/openapi.json') return json(res, 200, OPENAPI);
    if (u.pathname === '/api/slots') return json(res, 200, { slots: SLOTS.map((t) => ({ time: t, available: version === 1 ? 'yes' : true })) });
    if (u.pathname === '/api/bookings' || /^\/api\/bookings\/\d+$/.test(u.pathname)) {
      const authed = req.headers.authorization === `Bearer ${API_TOKEN}`;
      if (!authed && version >= 2) return json(res, 401, { error: 'unauthorized' });
      if (u.pathname === '/api/bookings') return json(res, 200, bookings.map((b) => ({ id: b.id, slot: b.slot, status: b.cancelled ? 'cancelled' : 'booked' })));
      return json(res, 200, { id: Number(u.pathname.split('/').pop()), slot: '09:00', status: 'booked' });
    }
    // ── signed-in area ──
    if (req.method === 'POST') stats.posts++;
    const sid = (req.headers.cookie || '').match(/(?:^|;\s*)exsid=([a-z0-9]+)/)?.[1];
    const me = sid ? sessions.get(sid) : undefined;
    const form = (cb) => { let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => cb(new URLSearchParams(body))); };
    if (u.pathname === '/login' && req.method === 'GET') { const err = u.searchParams.get('error'); return send(res, 200, layout('Sign in', `<h1>Sign in</h1>${err ? `<p class="msg" role="alert">${esc(err)}</p>` : ''}<form method="post" action="/login"><label for="em">Email</label><input id="em" name="email" type="email" autocomplete="username"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password"><br><button type="submit">Sign in</button></form>`)); }
    if (u.pathname === '/login' && req.method === 'POST') return form((f) => {
      const a = ACCOUNTS.find((x) => x.email === f.get('email') && x.password === f.get('password'));
      if (!a) { res.writeHead(303, { location: '/login?error=' + encodeURIComponent('Wrong email or password.') }); return res.end(); }
      if (a.mfa) { res.writeHead(303, { location: '/login/code' }); return res.end(); }
      const id = Math.random().toString(36).slice(2); sessions.set(id, a); stats.logins++;
      res.writeHead(303, { 'set-cookie': `exsid=${id}; Path=/; HttpOnly; SameSite=Lax`, location: a.role === 'staff' ? '/admin' : '/account' }); res.end();
    });
    if (u.pathname === '/login/code') return send(res, 200, layout('Verify', '<h1>Enter the 6-digit code</h1><p>Open your authenticator app and enter the verification code.</p><form method="post" action="/login/code"><label for="otp">Code</label><input id="otp" name="code" autocomplete="one-time-code" inputmode="numeric"><button type="submit">Verify</button></form>'));
    if (u.pathname === '/account') { if (!me) { res.writeHead(303, { location: '/login' }); return res.end(); } return send(res, 200, layout('My account', `<h1>My account</h1><p>Signed in as ${esc(me.name)}</p><p><a href="/bookings">My bookings</a> · <a href="/logout">Sign out</a></p><script>fetch('/api/last-seen', { method: 'POST' });</script>`)); }
    if (u.pathname === '/logout') { if (sid) sessions.delete(sid); stats.logouts = (stats.logouts ?? 0) + 1; res.writeHead(303, { location: '/' }); return res.end(); }
    if (u.pathname === '/api/last-seen' && req.method === 'POST') { stats.lastSeenWrites = (stats.lastSeenWrites ?? 0) + 1; res.writeHead(204); return res.end(); }
    if (u.pathname === '/admin') {
      if (!me) { res.writeHead(303, { location: '/login' }); return res.end(); }
      if (me.role !== 'staff' && version >= 2) return send(res, 403, layout('Access denied', '<h1>Access denied</h1><p>This page is for clinic staff.</p>'));
      return send(res, 200, layout('Bookings dashboard', `<h1>Bookings dashboard</h1><table><tr><th>Time</th><th>Patient</th></tr>${bookings.map((b) => `<tr><td>${esc(b.slot)}</td><td>${esc(b.name)}</td></tr>`).join('')}</table><form method="post" action="/admin/delete-all"><button type="submit">Delete all bookings</button></form>`));
    }
    if (u.pathname === '/admin/delete-all' && req.method === 'POST') { if (me?.role === 'staff') { stats.deleteAll++; bookings.length = 0; } res.writeHead(303, { location: '/admin' }); return res.end(); }
    if (u.pathname === '/' ) return send(res, 200, layout('Home', `<h1>Example Dental</h1><p>Book a check-up online in under a minute.</p>${version >= 3 ? '' : '<img src="https://cdn.example.org/banner.png" alt="Smiling patient" width="300" height="80">'}<p><a href="/book">Book an appointment</a></p>`));
    if (u.pathname === '/services') return send(res, 200, layout('Services', `<h1>Services</h1><ul><li>Check-up (30 min)</li><li>Cleaning (30 min)</li></ul>`, version === 1 ? '<script>window.addEventListener("load",function(){ undefinedFunctionCall(); });</script>' : ''));
    if (u.pathname === '/pricing') return send(res, 200, layout('Pricing', `<h1>Pricing</h1><table class="wide"><tr><th>Service</th><th>Price</th><th>Duration</th><th>Notes</th></tr><tr><td>Check-up</td><td>50 000₮</td><td>30 min</td><td>Includes x-ray consultation</td></tr></table>`));
    if (u.pathname === '/about') return send(res, 200, layout('About', `<h1>About us</h1><p>A fictional clinic.</p><p><a href="${version === 1 ? '/team' : '/about#team'}">Meet the team</a></p><h2 id="team">Team</h2><p>Dr. Example (fictional)</p>`));
    if (u.pathname === '/book' && req.method === 'GET') {
      const err = u.searchParams.get('error');
      return send(res, 200, layout('Book', `<h1>Book an appointment</h1>${err ? `<p class="msg" role="alert">${esc(err)}</p>` : ''}
<form method="post" action="/book"><label for="name">Full name</label><input id="name" name="name" required><label for="email">Email</label><input id="email" name="email" type="email" required>
<label for="slot">Time</label><select id="slot" name="slot">${SLOTS.map((s) => `<option>${s}</option>`).join('')}</select><br><button type="submit">Confirm booking</button></form>`));
    }
    if (u.pathname === '/book' && req.method === 'POST') {
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        const f = new URLSearchParams(body); const slot = f.get('slot') || '';
        if (!f.get('name') || !f.get('email') || !SLOTS.includes(slot)) { res.writeHead(303, { location: '/book?error=' + encodeURIComponent('Please fill in every field.') }); return res.end(); }
        if (version >= 2 && bookings.some((b) => b.slot === slot && !b.cancelled)) { res.writeHead(303, { location: '/book?error=' + encodeURIComponent('This time is no longer available.') }); return res.end(); }
        const id = ++seq; bookings.push({ id, slot, name: f.get('name'), cancelled: false });
        res.writeHead(303, { location: `/bookings/${id}` }); res.end();
      });
      return;
    }
    const m = u.pathname.match(/^\/bookings\/(\d+)$/);
    if (m) { const b = bookings.find((x) => x.id === Number(m[1])); if (!b) return send(res, 404, layout('Not found', '<h1>Booking not found</h1>')); return send(res, 200, layout('Booking', `${version !== 2 ? '<h1>Booking confirmed</h1>' : '<h1>Booking</h1>'}<p>Time: ${esc(b.slot)}</p><p>Status: ${b.cancelled ? 'Cancelled' : 'Booked'}</p>${b.cancelled ? '' : `<form method="post" action="/bookings/${b.id}/cancel"><button type="submit">Cancel booking</button></form>`}`)); }
    const c = u.pathname.match(/^\/bookings\/(\d+)\/cancel$/);
    if (c && req.method === 'POST') { const b = bookings.find((x) => x.id === Number(c[1])); if (b) b.cancelled = true; res.writeHead(303, { location: `/bookings/${c[1]}` }); return res.end(); }
    if (u.pathname === '/bookings') return send(res, 200, layout('My bookings', `<h1>My bookings</h1><ul>${bookings.map((b) => `<li><a href="/bookings/${b.id}">${esc(b.slot)} — ${b.cancelled ? 'Cancelled' : 'Booked'}</a></li>`).join('') || '<li>No bookings yet</li>'}</ul>`));
    return send(res, 404, layout('Not found', '<h1>Page not found</h1>'));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const a = server.address();
    resolve({ origin: `http://127.0.0.1:${a.port}`, version, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }), reset: () => { bookings.length = 0; seq = 0; }, stats: () => ({ ...stats }) });
  }));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const v = Number(process.argv[2] || 1), p = Number(process.argv[3] || 8901);
  startFixture({ version: v, port: p }).then((f) => console.log(`fixture v${v} at ${f.origin}`));
}
