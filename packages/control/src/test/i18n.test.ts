// Interface language: the browser's language picks Mongolian for visitors, the switch sets a cookie and the account
// setting, errors are shown in the chosen language, and text the buyer wrote is never translated.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-i18n-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

test('language: browser preference, switch with cookie and account setting, translated errors, buyer text untouched', async () => {
  const mnVisitor = await (await fetch(base + '/signup', { headers: { 'accept-language': 'mn-MN,mn;q=0.9' } })).text();
  assert.match(mnVisitor, /<html lang="mn">/); assert.match(mnVisitor, /Tengvori бүртгэл үүсгэх/);
  const enVisitor = await (await fetch(base + '/signup')).text();
  assert.match(enVisitor, /Create your Tengvori account/);
  // switch: cookie for visitors
  const sw = await fetch(base + '/lang?to=mn&next=/login', { redirect: 'manual' });
  assert.equal(sw.headers.get('location'), '/login');
  const ck = sw.headers.getSetCookie().find((c) => c.startsWith('tl='))!.split(';')[0]!;
  assert.match(await (await fetch(base + '/login', { headers: { cookie: ck } })).text(), /Шалгалтын ажлын орчиндоо нэвтэрнэ үү/);
  assert.equal((await fetch(base + '/lang?to=mn&next=//evil.example', { redirect: 'manual' })).headers.get('location'), '/', 'no open redirect');
  // signed-in: signing up in Mongolian stores the setting; errors come in Mongolian; project names stay as written
  const jar = new Map<string, string>([['tl', 'mn']]);
  const ckj = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (r: Response) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); jar.set(p!.slice(0, i), p!.slice(i + 1)); } };
  let r = await fetch(base + '/signup', { headers: { cookie: ckj() } }); keep(r); let csrf = (await r.text()).match(/name="_csrf" value="([^"]+)"/)![1]!;
  r = await fetch(base + '/signup', { method: 'POST', headers: { cookie: ckj(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, name: 'Бат', email: 'bat@example.test', password: 'correct horse battery', terms: '1' }), redirect: 'manual' }); keep(r);
  assert.equal((db.prepare("SELECT locale FROM users WHERE email = 'bat@example.test'").get() as { locale: string }).locale, 'mn');
  jar.delete('tl');
  r = await fetch(base + '/new', { headers: { cookie: ckj() } }); keep(r); const page = await r.text(); csrf = page.match(/name="_csrf" value="([^"]+)"/)![1]!;
  assert.match(page, /Юуг шалгах вэ\?/, 'the account setting applies without the cookie');
  r = await fetch(base + '/new', { method: 'POST', headers: { cookie: ckj(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, url: 'http://10.0.0.1/', purpose: 'accept' }), redirect: 'manual' });
  assert.match(await r.text(), /Хувийн сүлжээн дэх хаягийг шалгах боломжгүй/);
  r = await fetch(base + '/new', { method: 'POST', headers: { cookie: ckj(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, url: 'http://127.0.0.1:9/', purpose: 'accept', name: 'Clinic booking site' }), redirect: 'manual' });
  const home = await (await fetch(base + '/', { headers: { cookie: ckj() } })).text();
  assert.match(home, /Clinic booking site/, 'buyer text is shown as written'); assert.match(home, /Таны төслүүд/); assert.match(home, /Сайн байна уу/);
});
