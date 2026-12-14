// Settings and two-step sign-in (product-experience §8): with two-step verification on, a password alone does not sign
// in; the code challenge is single-use, limited in attempts and refuses replayed codes; changing the password signs out
// other sessions; the profile name can be changed; secrets are sealed with the vault.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { totpAt } from '../auth.js';
import { qrMatrix } from '../qr.js';
import { Vault } from '../vault.js';
import { memoryMailer } from '../mail.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-set-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
const mailer = memoryMailer();
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, vault: Vault.random(), mailer });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('settings: profile, two-step sign-in with single-use challenge and no code replay, password change signs out others', async () => {
  const a = new Client(); await a.get('/signup'); await a.post('/signup', { name: 'Sam Setter', email: 'sam@example.test', password: 'correct horse battery', terms: '1' });
  await a.get('/account'); assert.equal((await a.post('/account/profile', { name: 'Sam Renamed' })).status, 303);
  assert.match((await a.get('/account')).body, /Sam Renamed/);
  // appearance: light, dark or the device's setting, applied to every page through <html data-theme>
  assert.doesNotMatch((await a.get('/')).body, /data-theme=/, 'the device setting by default');
  assert.equal((await a.post('/account/theme', { theme: 'dark' })).status, 303);
  assert.match((await a.get('/projects')).body, /<html lang="en" data-theme="dark">/);
  assert.equal((await a.post('/account/theme', { theme: 'purple' })).status, 400);
  await a.post('/account/theme', { theme: 'system' });
  for (const t of ['security', 'connections', 'ai', 'data']) assert.equal((await a.get(`/account?tab=${t}`)).status, 200, t);
  // turn on two-step verification; the stored secret is sealed, not plain
  const enrol = (await a.get('/account?tab=security&enrol=1')).body;
  const secret = enrol.match(/name="secret" value="([A-Z2-7]{32})"/)![1]!;
  assert.match(enrol, /<div class="qr"><svg [^>]*aria-label="QR code for your authenticator app"/, 'the key is offered as a QR code, drawn on the page');
  assert.doesNotMatch(enrol, /<img[^>]+(qr|chart)/i, 'no third-party QR image service sees the secret');
  const m = qrMatrix(`otpauth://totp/Tengvori:sam%40example.test?secret=${secret}&issuer=Tengvori&digits=6&period=30`);
  assert.equal(m.length, 45, 'version 7 for an otpauth link of this length');
  for (const [x, y] of [[0, 0], [38, 0], [0, 38]] as [number, number][]) // finder patterns: dark ring, light ring, dark centre
    assert.deepEqual([m[y]![x], m[y + 1]![x + 1], m[y + 3]![x + 3]], [true, false, true]);
  const step = Math.floor(Date.now() / 30_000);
  assert.equal((await a.post('/account/mfa/enable', { secret, code: '000000' })).status, 400, 'a wrong code does not turn it on');
  assert.equal((await a.post('/account/mfa/enable', { secret, code: totpAt(secret, step) })).status, 303);
  assert.match((db.prepare("SELECT totp_secret FROM users WHERE email = 'sam@example.test'").get() as { totp_secret: string }).totp_secret, /^vault:/);
  // a second device: the password leads to the code step, not to a session
  const b = new Client(); await b.get('/login');
  const pw = await b.post('/login', { email: 'sam@example.test', password: 'correct horse battery', next: '/projects' });
  assert.match(pw.location ?? '', /^\/login\/code\?t=/);
  assert.equal((await b.get('/')).status, 303, 'not signed in yet');
  const t = decodeURIComponent(pw.location!.split('t=')[1]!);
  await b.get(pw.location!);
  const replay = await b.post('/login/code', { t, code: totpAt(secret, step) });
  assert.equal(replay.status, 303, 'the code used to turn it on cannot be replayed');
  assert.match(replay.location ?? '', /\/login\/code\?t=.*m=code_wrong/, 'a wrong code shows the form again, keeping the challenge');
  const ok = await b.post('/login/code', { t, code: totpAt(secret, step + 1) });
  assert.equal(ok.location, '/projects');
  assert.equal((await b.get('/projects')).status, 200);
  assert.equal((await b.post('/login/code', { t, code: totpAt(secret, step + 1) })).status, 400, 'the challenge is single-use');
  // changing the password on device A signs device B out
  await a.get('/account?tab=security');
  assert.equal((await a.post('/account/password', { current: 'wrong password!!', password: 'a brand new passphrase' })).status, 400);
  assert.equal((await a.post('/account/password', { current: 'correct horse battery', password: 'a brand new passphrase' })).status, 303);
  assert.equal((await b.get('/projects')).status, 303, 'other sessions are signed out');
  assert.equal((await a.get('/projects')).status, 200, 'this session continues');
});

test('forgot password: same answer for unknown addresses, single-use link from the email, weak password keeps the link, all sessions end', async () => {
  const a = new Client(); await a.get('/signup'); await a.post('/signup', { name: 'Fay Forgot', email: 'fay@example.test', password: 'original passphrase', terms: '1' });
  assert.match((await new Client().get('/login')).body, /href="\/forgot"/, 'the sign-in page links to the reset');
  const b = new Client(); await b.get('/forgot');
  const before = mailer.sent.length;
  assert.equal((await b.post('/forgot', { email: 'nobody@example.test' })).location, '/forgot/sent');
  assert.equal(mailer.sent.length, before, 'no email for an unknown address');
  assert.equal((await b.post('/forgot', { email: 'Fay@Example.test' })).location, '/forgot/sent', 'the same answer for a real account');
  const mail = mailer.sent.at(-1)!; assert.equal(mail.to, 'fay@example.test');
  const t = mail.text.match(/\/reset#([A-Za-z0-9_-]{43})/)![1]!;
  await b.get('/reset');
  assert.equal((await b.post('/reset', { t, password: 'short' })).status, 400, 'a weak password is refused');
  assert.equal((await b.post('/reset', { t, password: 'a fresh new passphrase' })).location, '/login?m=reset', 'the link still works after the refusal');
  assert.equal((await b.post('/reset', { t, password: 'another new passphrase' })).status, 400, 'single-use');
  assert.equal((await a.get('/projects')).status, 303, 'every session ended');
  const c = new Client(); await c.get('/login');
  assert.equal((await c.post('/login', { email: 'fay@example.test', password: 'original passphrase' })).status, 400, 'the old password no longer works');
  assert.equal((await c.post('/login', { email: 'fay@example.test', password: 'a fresh new passphrase' })).status, 303);
  // requests per address are limited
  for (let i = 0; i < 3; i++) await b.post('/forgot', { email: 'limit@example.test' });
  assert.equal((await b.post('/forgot', { email: 'limit@example.test' })).status, 429);
});
