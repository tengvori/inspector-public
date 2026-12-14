// Sign in with Google (OpenID Connect) or GitHub (OAuth) — product-experience directive §8. Authorization code flow
// with a single-use state, PKCE (S256) and, for Google, a nonce and a fully verified ID token (RS256 signature from
// the provider's JWKS, issuer, audience, expiry, nonce). An identity is bound by the provider's immutable subject;
// accounts are never merged because an email matches. GitHub sign-in is separate from the GitHub App: it asks only
// for the user's identity and verified email and never grants repository access.
import { revoke } from './retention.js';
import { createHash, createPublicKey, randomBytes, verify as verifySig } from 'node:crypto';
import { type Db, newId, now, tx } from './db.js';
import { HttpError, first, redirect } from './web.js';
import { createSession, sha256, verifyPassword } from './auth.js';
import { cookie } from './web.js';
import { audit, COOKIE, safeNext, type Ctx, type Route } from './app.js';
import { beginTwoStep, hasTotp } from './settings.js';

export interface OAuthClient { clientId: string; clientSecret: string }
export interface OAuthConfig {
  google?: OAuthClient; github?: OAuthClient;
  /** endpoints (overridable for tests); defaults are the providers' public endpoints */
  googleAuthorize?: string; googleToken?: string; googleJwks?: string; githubWeb?: string; githubApi?: string;
}
type Provider = 'google' | 'github';
const STATE_MS = 10 * 60_000;
const b64url = (b: Buffer) => b.toString('base64url');
export const configured = (o: OAuthConfig | undefined, p: Provider) => !!o?.[p]?.clientId && !!o[p]!.clientSecret;
const ep = (o: OAuthConfig) => ({
  gAuth: o.googleAuthorize ?? 'https://accounts.google.com/o/oauth2/v2/auth', gToken: o.googleToken ?? 'https://oauth2.googleapis.com/token', gJwks: o.googleJwks ?? 'https://www.googleapis.com/oauth2/v3/certs',
  ghWeb: o.githubWeb ?? 'https://github.com', ghApi: o.githubApi ?? 'https://api.github.com',
});

/** Verify a Google ID token: RS256 signature against the JWKS, issuer, audience, expiry and the nonce we sent. */
export async function verifyIdToken(idToken: string, jwksUrl: string, audience: string, nonce: string, at = Date.now()): Promise<{ sub: string; email: string | null; emailVerified: boolean; name: string | null }> {
  const parts = idToken.split('.'); if (parts.length !== 3) throw new Error('malformed ID token');
  const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('unexpected token algorithm');
  const jwks = await fetch(jwksUrl, { signal: AbortSignal.timeout(10_000), redirect: 'error' }).then((r) => r.json() as Promise<{ keys: (Record<string, unknown> & { kid: string })[] }>);
  const jwk = jwks.keys.find((k) => k.kid === header.kid); if (!jwk) throw new Error('unknown signing key');
  const ok = verifySig('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk as never, format: 'jwk' }), Buffer.from(parts[2]!, 'base64url'));
  if (!ok) throw new Error('bad token signature');
  const c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as { iss?: string; aud?: string | string[]; exp?: number; nonce?: string; sub?: string; email?: string; email_verified?: boolean | string; name?: string };
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Error('wrong issuer');
  if (!(Array.isArray(c.aud) ? c.aud.includes(audience) : c.aud === audience)) throw new Error('wrong audience');
  if (typeof c.exp !== 'number' || c.exp * 1000 < at - 60_000) throw new Error('token expired');
  if (!c.nonce || c.nonce !== nonce) throw new Error('nonce mismatch');
  if (!c.sub) throw new Error('no subject');
  return { sub: c.sub, email: c.email?.toLowerCase() ?? null, emailVerified: c.email_verified === true || c.email_verified === 'true', name: c.name ?? null };
}

/** Exchange the code and return the provider's stable subject and verified email (never an unverified one). */
async function identify(o: OAuthConfig, p: Provider, code: string, st: { verifier: string; nonce: string }, redirectUri: string): Promise<{ sub: string; email: string | null; name: string | null }> {
  const e = ep(o), cl = o[p]!;
  if (p === 'google') {
    const r = await fetch(e.gToken, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15_000), redirect: 'error',
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: cl.clientId, client_secret: cl.clientSecret, redirect_uri: redirectUri, code_verifier: st.verifier }) }).then((x) => x.json() as Promise<{ id_token?: string }>);
    if (!r.id_token) throw new Error('no ID token');
    const t = await verifyIdToken(r.id_token, e.gJwks, cl.clientId, st.nonce);
    return { sub: t.sub, email: t.emailVerified ? t.email : null, name: t.name };
  }
  const tok = await fetch(`${e.ghWeb}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000), redirect: 'error',
    body: JSON.stringify({ client_id: cl.clientId, client_secret: cl.clientSecret, code, redirect_uri: redirectUri, code_verifier: st.verifier }) }).then((x) => x.json() as Promise<{ access_token?: string }>);
  if (!tok.access_token) throw new Error('no access token');
  const h = { authorization: `Bearer ${tok.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'tengvori-inspector' };
  const user = await fetch(`${e.ghApi}/user`, { headers: h, signal: AbortSignal.timeout(15_000), redirect: 'error' }).then((x) => x.json() as Promise<{ id?: number; name?: string; login?: string }>);
  if (typeof user.id !== 'number') throw new Error('no GitHub user id');
  const emails = await fetch(`${e.ghApi}/user/emails`, { headers: h, signal: AbortSignal.timeout(15_000), redirect: 'error' }).then((x) => (x.ok ? x.json() as Promise<{ email: string; primary: boolean; verified: boolean }[]> : []));
  const primary = Array.isArray(emails) ? emails.find((m) => m.primary && m.verified) : undefined;
  return { sub: String(user.id), email: primary?.email.toLowerCase() ?? null, name: user.name || user.login || null };
}

const label = (p: Provider) => (p === 'google' ? 'Google' : 'GitHub');
const signIn = (c: Ctx, userId: string) => { const s = createSession(c.db, userId); c.setCookies.push(cookie(COOKIE(c.secure), s.token, { secure: c.secure, maxAgeSeconds: 14 * 86400 })); };

export const OAUTH_ROUTES: Route[] = [
  { method: 'GET', path: /^\/auth\/(google|github)\/start$/, need: 'public', handler: (c) => {
    const p = c.params[0] as Provider, o = c.cfg.oauth;
    if (!o || !configured(o, p)) throw new HttpError(404, c.l(`Sign-in with ${label(p)} is not set up yet.`, `${label(p)}-ээр нэвтрэх хараахан тохируулагдаагүй.`));
    const link = c.url.searchParams.get('link') === '1';
    if (link && !c.user) throw new HttpError(403, 'Sign in first.');
    const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32)), nonce = b64url(randomBytes(16));
    c.db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(Date.now() - STATE_MS);
    c.db.prepare('INSERT INTO oauth_states (state_hash, provider, verifier, nonce, next, link_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(sha256(state), p, verifier, nonce, safeNext(c.url.searchParams.get('next')), link ? c.user!.id : null, Date.now());
    const challenge = b64url(createHash('sha256').update(verifier).digest()), e = ep(o), redirectUri = `${c.cfg.baseUrl}/auth/${p}/callback`;
    const url = p === 'google'
      ? `${e.gAuth}?${new URLSearchParams({ client_id: o.google!.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })}`
      : `${e.ghWeb}/login/oauth/authorize?${new URLSearchParams({ client_id: o.github!.clientId, redirect_uri: redirectUri, scope: 'read:user user:email', state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'true' })}`;
    return redirect(url);
  } },
  { method: 'GET', path: /^\/auth\/(google|github)\/callback$/, need: 'public', handler: async (c) => {
    const p = c.params[0] as Provider, o = c.cfg.oauth;
    if (!o || !configured(o, p)) throw new HttpError(404, 'There is no such page.');
    const state = c.url.searchParams.get('state') ?? '', code = c.url.searchParams.get('code') ?? '';
    // single use: the state row is taken before anything else happens (a replay finds nothing)
    const st = tx(c.db, () => { const r = c.db.prepare('SELECT * FROM oauth_states WHERE state_hash = ? AND provider = ?').get(sha256(state), p) as { verifier: string; nonce: string; next: string; link_user_id: string | null; created_at: number } | undefined; if (r) c.db.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(sha256(state)); return r; });
    if (!st || st.created_at < Date.now() - STATE_MS) throw new HttpError(400, c.l('This sign-in link expired or was already used. Start again.', 'Нэвтрэх холбоосын хугацаа дууссан эсвэл ашиглагдсан. Дахин эхлүүлнэ үү.'));
    if (c.url.searchParams.get('error') || !code) return redirect('/login?m=oauth_cancelled');
    let who: { sub: string; email: string | null; name: string | null };
    try { who = await identify(o, p, code, st, `${c.cfg.baseUrl}/auth/${p}/callback`); }
    catch { throw new HttpError(502, c.l(`${label(p)} did not confirm the sign-in. Try again.`, `${label(p)} нэвтрэлтийг баталгаажуулсангүй. Дахин оролдоно уу.`)); }
    const bound = c.db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(p, who.sub) as { user_id: string } | undefined;
    if (st.link_user_id) {
      // connecting from Settings: only to the account that started it, and never an identity bound elsewhere
      if (!c.user || c.user.id !== st.link_user_id) throw new HttpError(403, 'Sign in to the account you are connecting.');
      if (bound && bound.user_id !== c.user.id) throw new HttpError(409, c.l(`This ${label(p)} account is already connected to another Tengvori account.`, `Энэ ${label(p)} бүртгэл өөр Tengvori бүртгэлтэй холбогдсон байна.`));
      if (!bound) c.db.prepare('INSERT INTO identities (provider, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)').run(p, who.sub, c.user.id, who.email, now());
      audit(c, null, 'identity.linked', p); return redirect('/account?m=connected');
    }
    if (bound) {
      c.db.prepare('UPDATE identities SET last_used_at = ? WHERE provider = ? AND subject = ?').run(now(), p, who.sub);
      if (c.user) revoke(c.db, c.cfg, 'session', c.user.sessionHash, c.user.id);
      // a provider sign-in does not skip two-step verification
      if (hasTotp(c, bound.user_id)) return redirect(beginTwoStep(c, bound.user_id, st.next));
      signIn(c, bound.user_id); return redirect(st.next);
    }
    if (!who.email) throw new HttpError(400, c.l(`${label(p)} did not share a verified email address, so an account cannot be created.`, `${label(p)} баталгаажсан имэйл хуваалцаагүй тул бүртгэл үүсгэх боломжгүй.`));
    // an existing account with this email is never taken over: its owner signs in and connects the provider
    if (c.db.prepare('SELECT 1 FROM users WHERE email = ?').get(who.email)) return redirect(`/login?m=oauth_exists`);
    const userId = newId(), orgId = newId(), name = (who.name || who.email.split('@')[0]!).slice(0, 120);
    tx(c.db, () => {
      // no password: "!" never matches a password hash, so this account signs in only through its provider
      c.db.prepare('INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at, locale, terms_required) VALUES (?, ?, ?, ?, ?, ?, ?, 1)').run(userId, who.email, name, '!', now(), now(), c.lang);
      c.db.prepare('INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)').run(orgId, `${name}'s workspace`.slice(0, 120), now());
      c.db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(orgId, userId, 'owner', now());
      c.db.prepare('INSERT INTO identities (provider, subject, user_id, email, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)').run(p, who.sub, userId, who.email, now(), now());
      // the provider's authorisation is not an acceptance of the terms: /welcome/terms asks for it before anything else
    });
    signIn(c, userId); return redirect('/welcome/terms?next=%2F%3Fm%3Dwelcome');
  } },
  { method: 'POST', path: /^\/account\/identities\/(google|github)\/unlink$/, need: 'user', handler: async (c) => {
    const p = c.params[0] as Provider;
    const u = c.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(c.user!.id) as { pw_hash: string };
    const others = (c.db.prepare('SELECT COUNT(*) n FROM identities WHERE user_id = ? AND provider <> ?').get(c.user!.id, p) as { n: number }).n;
    // never lock the owner out: an account keeps at least one way to sign in
    if (u.pw_hash === '!' && others === 0) throw new HttpError(400, c.l('This is your only way to sign in. Set a password first.', 'Энэ нь таны нэвтрэх цорын ганц арга. Эхлээд нууц үг тохируулна уу.'));
    if (u.pw_hash !== '!' && !(await verifyPassword(first(c.form, 'password'), u.pw_hash))) throw new HttpError(400, c.l('Enter your current password to disconnect.', 'Салгахын тулд одоогийн нууц үгээ оруулна уу.'));
    c.db.prepare('DELETE FROM identities WHERE user_id = ? AND provider = ?').run(c.user!.id, p);
    audit(c, null, 'identity.unlinked', p); return redirect('/account?m=disconnected');
  } },
];
export type { Db };
