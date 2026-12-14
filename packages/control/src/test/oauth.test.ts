// Sign in with Google (OIDC) and GitHub against local fake providers: a new account from a verified identity, a
// replayed or forged state is refused, a token with the wrong nonce is refused, an existing email is never taken
// over, an unverified email cannot create an account, linking and unlinking need the signed-in owner and password.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-oauth-'));
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as object), kid: 'k1', alg: 'RS256', use: 'sig' };
let db: Db, srv: Server, prov: Server, base = '', pbase = '', app: ReturnType<typeof createApp>;
let claims: Record<string, unknown> = {}; let ghEmails: { email: string; primary: boolean; verified: boolean }[] = [];
const jwt = (c: Record<string, unknown>) => { const hd = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url'), pl = Buffer.from(JSON.stringify(c)).toString('base64url'); return `${hd}.${pl}.${sign('RSA-SHA256', Buffer.from(`${hd}.${pl}`), privateKey).toString('base64url')}`; };

before(async () => {
  prov = createServer((q, s) => {
    let body = ''; q.on('data', (d) => (body += d)); q.on('end', () => {
      const u = new URL(q.url!, 'http://x'); const json = (o: unknown) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
      if (u.pathname === '/jwks') return json({ keys: [jwk] });
      if (u.pathname === '/token') { const f = new URLSearchParams(body); return json(f.get('code') === 'good' && f.get('code_verifier') ? { id_token: jwt(claims) } : { error: 'invalid_grant' }); }
      if (u.pathname === '/login/oauth/access_token') { const b = JSON.parse(body); return json(b.code === 'good' && b.code_verifier ? { access_token: 'gho_test' } : { error: 'bad_verification_code' }); }
      if (u.pathname === '/user') return json({ id: 4242, login: 'octo', name: 'Octo Buyer' });
      if (u.pathname === '/user/emails') return json(ghEmails);
      s.writeHead(404); s.end();
    });
  });
  await new Promise<void>((r) => prov.listen(0, '127.0.0.1', () => r()));
  const pa = prov.address(); pbase = `http://127.0.0.1:${typeof pa === 'object' && pa ? pa.port : 0}`;
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, oauth: { google: { clientId: 'gid', clientSecret: 'gsec' }, github: { clientId: 'hid', clientSecret: 'hsec' }, googleAuthorize: pbase + '/authorize', googleToken: pbase + '/token', googleJwks: pbase + '/jwks', githubWeb: pbase, githubApi: pbase } });
});
after(() => { srv.closeAllConnections(); srv.close(); prov.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const start = async (c: Client, p: string, q = '') => { const r = await c.get(`/auth/${p}/start${q}`); assert.equal(r.status, 303); const u = new URL(r.location!); return { state: u.searchParams.get('state')!, nonce: u.searchParams.get('nonce') ?? '', url: u }; };
const google = (nonce: string, o: Record<string, unknown> = {}) => ({ iss: 'https://accounts.google.com', aud: 'gid', exp: Math.floor(Date.now() / 1000) + 300, nonce, sub: 'g-sub-1', email: 'new@example.test', email_verified: true, name: 'New Buyer', ...o });

test('Google: a verified identity creates an account; the state is single-use; a wrong nonce is refused', async () => {
  const c = new Client();
  const s = await start(c, 'google', '?next=/projects');
  assert.equal(s.url.searchParams.get('code_challenge_method'), 'S256'); assert.equal(s.url.searchParams.get('scope'), 'openid email profile');
  claims = google(s.nonce);
  const r = await c.get(`/auth/google/callback?code=good&state=${s.state}`);
  assert.equal(r.status, 303); assert.equal(r.location, '/welcome/terms?next=%2F%3Fm%3Dwelcome', 'the provider sign-in is not an acceptance of the terms');
  const u = db.prepare("SELECT id, pw_hash, email_verified_at FROM users WHERE email = 'new@example.test'").get() as { id: string; pw_hash: string; email_verified_at: string };
  assert.equal(u.pw_hash, '!', 'no password: sign-in only through the provider'); assert.ok(u.email_verified_at);
  assert.equal((await c.get('/')).location, '/welcome/terms?next=%2F', 'nothing else opens before the terms are accepted');
  const t = await c.get('/welcome/terms?next=%2F%3Fm%3Dwelcome'); assert.match(t.body, /it is not an agreement to Tengvori's terms/);
  assert.equal((await c.post('/welcome/terms', { next: '/?m=welcome', version: '2026-12-13' })).status, 400, 'the box must be ticked');
  assert.equal((await c.post('/welcome/terms', { next: '/?m=welcome', version: '2026-12-13', agree: '1' })).location, '/?m=welcome');
  assert.match((await c.get('/')).body, /Good to see you, New\./);
  assert.equal((await c.get(`/auth/google/callback?code=good&state=${s.state}`)).status, 400, 'replayed state');
  assert.equal((await new Client().get(`/auth/google/callback?code=good&state=forged`)).status, 400, 'unknown state');
  const c2 = new Client(); const s2 = await start(c2, 'google');
  claims = google('not-the-nonce', { sub: 'g-sub-2', email: 'other@example.test' });
  assert.equal((await c2.get(`/auth/google/callback?code=good&state=${s2.state}`)).status, 502, 'an ID token for another login attempt is refused');
  assert.equal(db.prepare("SELECT 1 FROM users WHERE email = 'other@example.test'").get(), undefined);
  // the same Google account signs in again to the same user
  const c3 = new Client(); const s3 = await start(c3, 'google'); claims = google(s3.nonce);
  assert.equal((await c3.get(`/auth/google/callback?code=good&state=${s3.state}`)).location, '/');
  assert.equal((db.prepare("SELECT COUNT(*) n FROM users WHERE email = 'new@example.test'").get() as { n: number }).n, 1);
});

test('no takeover by email; unverified email creates nothing; linking needs the owner, unlinking needs the password', async () => {
  // a password account exists for this email
  const owner = new Client(); await owner.get('/signup'); await owner.post('/signup', { name: 'Pat Owner', email: 'pat@example.test', password: 'correct horse battery', terms: '1' });
  const stranger = new Client(); const s = await start(stranger, 'google'); claims = google(s.nonce, { sub: 'g-sub-pat', email: 'pat@example.test' });
  assert.equal((await stranger.get(`/auth/google/callback?code=good&state=${s.state}`)).location, '/login?m=oauth_exists', 'a matching email never signs anyone in');
  assert.equal(db.prepare("SELECT 1 FROM identities WHERE subject = 'g-sub-pat'").get(), undefined);
  // GitHub with no verified email cannot create an account
  ghEmails = [{ email: 'octo@example.test', primary: true, verified: false }];
  const g = new Client(); const gs = await start(g, 'github');
  assert.equal(gs.url.searchParams.get('scope'), 'read:user user:email', 'identity only: no repository scope');
  assert.equal((await g.get(`/auth/github/callback?code=good&state=${gs.state}`)).status, 400);
  // the owner connects GitHub from their signed-in session, then disconnects it with the password
  ghEmails = [{ email: 'pat-gh@example.test', primary: true, verified: true }];
  await owner.get('/account');
  const ls = await start(owner, 'github', '?link=1');
  assert.equal((await owner.get(`/auth/github/callback?code=good&state=${ls.state}`)).location, '/account?m=connected');
  const uid = (db.prepare("SELECT id FROM users WHERE email = 'pat@example.test'").get() as { id: string }).id;
  assert.equal((db.prepare("SELECT user_id FROM identities WHERE provider = 'github' AND subject = '4242'").get() as { user_id: string }).user_id, uid);
  assert.equal((await new Client().get('/auth/github/start?link=1')).status, 403, 'linking needs a signed-in account');
  await owner.get('/account');
  assert.equal((await owner.post('/account/identities/github/unlink', { password: 'wrong password!!' })).status, 400);
  assert.equal((await owner.post('/account/identities/github/unlink', { password: 'correct horse battery' })).location, '/account?m=disconnected');
  assert.equal(db.prepare("SELECT 1 FROM identities WHERE subject = '4242'").get(), undefined);
});

test('login page: provider buttons are live only when configured', async () => {
  const page = await new Client().get('/login');
  assert.match(page.body, /href="\/auth\/google\/start\?next=%2F"/); assert.match(page.body, /href="\/auth\/github\/start\?next=%2F"/);
  const bare = createApp(openDb(':memory:'), { baseUrl: base, dataDir: dir });
  const s2 = createServer((q, s) => { void bare(q, s); }); await new Promise<void>((r) => s2.listen(0, '127.0.0.1', () => r()));
  const a = s2.address(); const b2 = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  const html = await (await fetch(b2 + '/login')).text();
  assert.doesNotMatch(html, /href="\/auth\/google\/start/); assert.match(html, /aria-disabled="true"[^>]*>.*Continue with Google/s);
  assert.equal((await fetch(b2 + '/auth/google/start', { redirect: 'manual' })).status, 404);
  s2.close();
});
