// Product truth audit §4: source review through the GitHub App flow, against a SIMULATED GitHub API on loopback (signed
// app JWT verified, installation token scoped per job). The real GitHub App is registered in production, but no real
// repository is read here. The synthetic repository holds known problems, some of which the product does not claim to
// detect; the audit records which ones it reports.   npm run build && node scripts/truth-audit/github-audit.mjs
import { createServer } from 'node:http';
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { harness } from './lib.mjs';
import { startEvalApp } from '../../fixtures/eval-apps/server.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHA = 'a'.repeat(40), TOKEN = 'ghs_' + 'Q'.repeat(36);
const FILES = {
  'package.json': JSON.stringify({ name: 'clinic', dependencies: { express: '^4.0.0' }, scripts: { postinstall: 'node setup.js' } }),
  'README.md': '# Clinic\nnpm install && npm start\n',
  '.env': 'DATABASE_URL=postgres://clinic:clinic-prod-pass@db/clinic\n',
  'config/prod.json': '{"stripe":"sk_live_51HxQwErTyUiOpAsDfGhJkL"}',
  'src/server.js': [
    "const DB_PASSWORD = 'hunter2-production';             // hard-coded credential in code",
    "app.get('/admin/export', (req, res) => res.send(all())); // no authorisation check",
    "try { charge(card) } catch (e) {}                          // swallowed error",
    "function total(items) { return items[0].price }           // business bug: ignores quantity and other items",
  ].join('\n'),
};
const bsha = (p) => createHash('sha1').update(p).digest('hex');
let revoked = false; const tokenRequests = [];
const gh = createServer((q, s) => { let body = ''; q.on('data', (d) => (body += d)).on('end', () => {
  const u = new URL(q.url, 'http://x'); const json = (o, st = 200) => { s.writeHead(st, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
  const auth = String(q.headers.authorization ?? '').slice(7);
  if (q.method === 'POST' && u.pathname === '/app/installations/42/access_tokens') {
    if (revoked) return json({ message: 'Not Found' }, 404);   // the owner uninstalled the app on GitHub
    const [hd, pl, sig] = auth.split('.');
    if (!createVerify('RSA-SHA256').update(`${hd}.${pl}`).verify(publicKey, Buffer.from(sig, 'base64url'))) return json({}, 401);
    tokenRequests.push(JSON.parse(body || '{}')); return json({ token: TOKEN, expires_at: new Date(Date.now() + 3600e3).toISOString() });
  }
  if (q.method === 'POST' && u.pathname === '/login/oauth/access_token') { const b = JSON.parse(body); return json(b.code === 'good' ? { access_token: 'gho_user' } : { error: 'bad' }); }
  if (u.pathname === '/user/installations') return json({ installations: [{ id: 42 }] });
  if (auth !== TOKEN) return json({}, 401);
  if (u.pathname === '/installation/repositories') return json({ repositories: [{ id: 7, name: 'clinic', full_name: 'acme/clinic', owner: { login: 'acme' }, default_branch: 'main', private: true }] });
  if (u.pathname === '/repos/acme/clinic/commits/main') return json({ sha: SHA });
  if (u.pathname === `/repos/acme/clinic/git/trees/${SHA}`) return json({ truncated: false, tree: Object.entries(FILES).map(([path, c]) => ({ path, type: 'blob', size: c.length, sha: bsha(path) })) });
  const m = u.pathname.match(/blobs\/([0-9a-f]{40})$/); const f = m && Object.entries(FILES).find(([p]) => bsha(p) === m[1]);
  if (f) return json({ content: Buffer.from(f[1]).toString('base64'), encoding: 'base64', size: f[1].length });
  json({}, 404);
}); });
await new Promise((r) => gh.listen(0, '127.0.0.1', r));
const ghBase = `http://127.0.0.1:${gh.address().port}`;
const github = { appId: '123', slug: 'tengvori-audit', clientId: 'cid', clientSecret: 'csec', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), apiBase: ghBase, webBase: ghBase };
const H = await harness('github', { github });
const fx = await startEvalApp({ domain: 'clinic' });
const out = {};
const c = await H.signup('gh-audit@example.test');
const { pid, org } = await H.project(c, fx.origin, 'Clinic with source');
H.credit(org, 'contract', 5);
const page = await c.get(`/p/${pid}/source`);
out.sourcePage = H.text(page.body).slice(0, 600);
const state = decodeURIComponent(page.body.match(/installations\/new\?state=([^"&]+)/)?.[1] ?? '');
out.install = (await c.get(`/github/callback?installation_id=42&setup_action=install&code=good&state=${encodeURIComponent(state)}`)).status;
await c.get(`/p/${pid}/source`); await c.post(`/p/${pid}/source/select`, { repo: 'acme/clinic' });
out.pinned = H.text((await c.get(`/p/${pid}/source`)).body).match(/pinned to [0-9a-f]{12}[^.]*/)?.[0];
await c.get(`/p/${pid}/source`); await c.post(`/p/${pid}/source/deployed`, { commit: SHA.slice(0, 12) });
H.say(`install ${out.install}; ${out.pinned}`);
const r1 = await H.run(c, pid);
const src = (r1.report?.requirements ?? []).filter((q) => q.id.startsWith('SC-'));
out.run1 = { state: r1.state, charged: !!r1.entitlement_id, requirements: src.map((q) => ({ id: q.id, status: q.status, reason: q.reason })), findings: (r1.report?.findings ?? []).filter((f) => /^S-/.test(f.id)).map((f) => ({ title: f.title, observed: f.observed })), tokenScope: tokenRequests.at(-1) };
const reportText = JSON.stringify(r1.report ?? {});
out.leaks = { stripeKeyInReport: reportText.includes('sk_live_51Hx'), passwordInReport: reportText.includes('hunter2'), tokenInReport: reportText.includes(TOKEN) };
out.notReported = { hardCodedPasswordInJs: !/server\.js/.test(reportText), missingAuthorisation: !/authori[sz]ation check|admin\/export/.test(reportText), swallowedError: !/swallow|catch/.test(reportText), businessBugInCode: !/quantity|total\(/.test(reportText) };
H.say(`run 1: ${r1.state} · ${src.map((q) => `${q.id}=${q.status}`).join(', ')}`);
H.say(`   findings: ${out.run1.findings.map((f) => `${f.title} [${f.observed}]`).join(' | ')}`);
H.say(`   not reported: ${JSON.stringify(out.notReported)} · values leaked into report: ${JSON.stringify(out.leaks)} · token scope ${JSON.stringify(out.run1.tokenScope)}`);
H.save('report-1.json', r1.report);
await H.shot(c, `/p/${pid}/source`, 'source-page'); await H.shot(c, `/p/${pid}/i/${r1.jid}/report`, 'source-report');
// the owner uninstalls the app on GitHub (Tengvori is not told; the next token request fails)
revoked = true;
const r2 = await H.run(c, pid);
out.afterUninstall = (r2.report?.requirements ?? []).filter((q) => q.id.startsWith('SC-')).map((q) => `${q.id}=${q.status}: ${q.reason}`);
out.afterUninstallPage = H.text((await c.get(`/p/${pid}/source`)).body).slice(0, 300);
H.say(`after uninstall on GitHub: ${r2.state} · ${out.afterUninstall.slice(0, 2).join(' · ')}`);
H.say(`   source page then says: ${out.afterUninstallPage.slice(0, 200)}`);
// disconnect in Tengvori
await c.get(`/p/${pid}/source`); await c.post(`/p/${pid}/source/disconnect`, {}); revoked = false;
const r3 = await H.run(c, pid);
out.afterDisconnect = (r3.report?.requirements ?? []).filter((q) => q.id.startsWith('SC-')).length;
H.say(`after disconnect: ${out.afterDisconnect} source requirement(s) in the next report`);
H.save('github-audit.json', out);
gh.close(); await fx.close(); await H.close();
