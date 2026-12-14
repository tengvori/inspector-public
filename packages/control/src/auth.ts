// Accounts and sessions. Passwords: scrypt (N=2^15, r=8, p=1, 64-byte key, 16-byte salt).
// Session tokens: 32 random bytes in the cookie; only their SHA-256 is stored, so a database copy cannot be replayed.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db.js';
import { newId, now } from './db.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, o: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const SESSION_ABSOLUTE_MS = 14 * 24 * 3600 * 1000;
export const SESSION_IDLE_MS = 3 * 24 * 3600 * 1000;
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('base64url');

const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'password1234', '1234567890', '12345678910', 'qwertyuiop', 'qwerty12345', '1q2w3e4r5t', 'iloveyou12', 'letmein123', 'welcome123', 'admin12345', 'abc1234567', 'passw0rd12', '0987654321', '1111111111', 'aaaaaaaaaa', 'football12', 'baseball12', 'monkey1234', 'dragon1234', 'sunshine12', 'princess12', 'trustno1234', 'changeme12', 'tengvori123', 'tengvori1234']);

/** null when acceptable, otherwise the reason shown to the user. */
export function passwordProblem(pw: string, email: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 200) return 'Use at most 200 characters.';
  if (COMMON.has(pw.toLowerCase())) return 'This password is too common.';
  if (pw.toLowerCase() === email.toLowerCase() || pw.toLowerCase() === email.split('@')[0]?.toLowerCase()) return 'Do not use your email address as the password.';
  if (new Set(pw).size < 4) return 'Use more different characters.';
  return null;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw.normalize('NFKC'), salt, 64, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash to compare against when the email is unknown, so both paths take the same time. */
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString('hex')));

// ── throttling: failures per email and per client address in a sliding 15-minute window ──
const WINDOW_MS = 15 * 60 * 1000;
export const LIMITS = { perEmail: 5, perIp: 20, signupsPerIp: 5 };

export function recentFailures(db: Db, key: string): number {
  const since = Date.now() - WINDOW_MS;
  db.prepare('DELETE FROM login_failures WHERE at < ?').run(since - WINDOW_MS);
  return (db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at >= ?').get(key, since) as { n: number }).n;
}
export const noteFailure = (db: Db, key: string) => db.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').run(key, Date.now());

// ── sessions ──
export interface SessionUser { id: string; email: string; name: string; csrf: string; sessionHash: string; verified: boolean; stepupAt: string | null; theme: 'system' | 'light' | 'dark'; locale: 'en' | 'mn'; /** a Google/GitHub account that has not accepted the terms yet (phase 2.1) */ termsRequired?: boolean }

export function createSession(db: Db, userId: string): { token: string; csrf: string } {
  const t = token(); const csrf = token();
  const at = now();
  db.prepare('INSERT INTO sessions (id_hash, user_id, csrf, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha256(t), userId, csrf, at, at, new Date(Date.now() + SESSION_ABSOLUTE_MS).toISOString());
  return { token: t, csrf };
}

export function loadSession(db: Db, cookieToken: string | undefined): SessionUser | null {
  if (!cookieToken || cookieToken.length > 100) return null;
  const h = sha256(cookieToken);
  const row = db.prepare('SELECT s.user_id, s.csrf, s.last_seen_at, s.expires_at, s.stepup_at, u.email, u.name, u.email_verified_at, u.theme, u.locale, u.terms_required FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?').get(h) as
    { user_id: string; csrf: string; last_seen_at: string; expires_at: string; stepup_at: string | null; email: string; name: string; email_verified_at: string | null; theme: 'system' | 'light' | 'dark'; locale: 'en' | 'mn'; terms_required: number } | undefined;
  if (!row) return null;
  const t = Date.now();
  if (Date.parse(row.expires_at) <= t || Date.parse(row.last_seen_at) + SESSION_IDLE_MS <= t) {
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(h);
    return null;
  }
  if (t - Date.parse(row.last_seen_at) > 60_000) db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').run(now(), h);
  return { id: row.user_id, email: row.email, name: row.name, csrf: row.csrf, sessionHash: h, verified: !!row.email_verified_at, stepupAt: row.stepup_at, theme: row.theme, locale: row.locale, termsRequired: !!row.terms_required };
}

export const endSession = (db: Db, sessionHash: string) => db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sessionHash);
export const endAllSessions = (db: Db, userId: string) => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── roles: each role includes everything below it ──
export const ROLES = ['viewer', 'reviewer', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const atLeast = (role: Role, needed: Role) => ROLES.indexOf(role) >= ROLES.indexOf(needed);
export const ROLE_TEXT: Record<Role, string> = {
  viewer: 'reads projects and reports',
  reviewer: 'also starts inspections and retests, and records decisions',
  admin: 'also manages members, test access and settings',
  owner: 'everything, including billing and deleting the workspace',
};

export async function createUser(db: Db, email: string, name: string, pw: string): Promise<string> {
  const id = newId();
  db.prepare('INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(id, email, name, await hashPassword(pw), now());
  return id;
}

// ── single-use email tokens (confirmation 24 h, password reset 1 h); only the SHA-256 is stored ──
export const EMAIL_TOKEN_MS = { verify: 24 * 3600 * 1000, reset: 3600 * 1000 } as const;
export type EmailPurpose = keyof typeof EMAIL_TOKEN_MS;

export function issueEmailToken(db: Db, userId: string, email: string, purpose: EmailPurpose): string {
  const t = token();
  // a new link replaces older unused links of the same kind
  db.prepare('UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL').run(now(), userId, purpose);
  db.prepare('INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha256(t), userId, purpose, email.toLowerCase(), now(), new Date(Date.now() + EMAIL_TOKEN_MS[purpose]).toISOString());
  return t;
}

/** Marks the token used and returns its user, or null when it is unknown, used, expired, of another kind, or was
 *  issued for an address the account no longer has. */
export function consumeEmailToken(db: Db, t: string, purpose: EmailPurpose): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
  const row = db.prepare('SELECT e.user_id, e.email, e.expires_at, e.used_at, u.email AS current FROM email_tokens e JOIN users u ON u.id = e.user_id WHERE e.token_hash = ? AND e.purpose = ?').get(sha256(t), purpose) as
    { user_id: string; email: string; expires_at: string; used_at: string | null; current: string } | undefined;
  if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now() || row.email !== row.current.toLowerCase()) return null;
  const r = db.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').run(now(), sha256(t));
  return r.changes === 1 ? row.user_id : null;
}

// ── TOTP (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits) for founder administrators ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) { const i = B32.indexOf(ch); if (i < 0) throw new Error('bad base32'); value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32(randomBytes(20));

export function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const o = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The matching time step (one step of clock drift either way), or null. Callers refuse steps at or below the last
 *  one used, so an observed code cannot be replayed. */
export function totpStep(secret: string, code: string, at = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const s = Math.floor(at / 30_000);
  for (const d of [0, -1, 1]) if (safeEqual(totpAt(secret, s + d), code)) return s + d;
  return null;
}

/** The user a still-usable token belongs to, without using it up (to validate a form before consuming the token). */
export function peekEmailToken(db: Db, t: string, purpose: EmailPurpose): { userId: string; email: string } | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
  const row = db.prepare('SELECT e.user_id, e.email, e.expires_at, e.used_at, u.email AS current FROM email_tokens e JOIN users u ON u.id = e.user_id WHERE e.token_hash = ? AND e.purpose = ?').get(sha256(t), purpose) as
    { user_id: string; email: string; expires_at: string; used_at: string | null; current: string } | undefined;
  if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now() || row.email !== row.current.toLowerCase()) return null;
  return { userId: row.user_id, email: row.current };
}

// ── at-rest encryption of administrator TOTP secrets (rc.3): AES-256-GCM with a key that is not in the database
//    (systemd credential "totp-key"); a database copy alone does not reveal the secret. Without a key (development)
//    values stay plain. Stored form: "v1:" + base64(iv 12 | tag 16 | ciphertext).
export function sealSecret(plain: string, key?: Buffer): string {
  if (!key) return plain;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function openSecret(stored: string, key?: Buffer): string {
  if (!stored.startsWith('v1:')) return stored;
  if (!key) throw new Error('an encrypted secret needs the totp-key credential');
  const raw = Buffer.from(stored.slice(3), 'base64');
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
/** Encrypt any plain stored TOTP secrets once a key is configured. Returns how many were converted. */
export function sealStoredSecrets(db: Db, key: Buffer): number {
  const rows = db.prepare(`SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret NOT LIKE 'v1:%'`).all() as { id: string; totp_secret: string }[];
  for (const r of rows) db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(sealSecret(r.totp_secret, key), r.id);
  return rows.length;
}
