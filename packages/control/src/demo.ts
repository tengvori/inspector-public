// Synthetic demo: a fictional clinic app (the test fixture, with seeded defects) that runs inside the worker's own
// sandbox on its loopback address, so anyone can try a full inspection, including signed-in checks, without touching a
// real system. The project, its permission and its test accounts are created here; nothing reaches the internet.
import { passiveGrant } from '@tengvori/core';
import { type Db, newId, now, tx } from './db.js';
import { HttpError, redirect } from './web.js';
import { audit, orgOf, type Config, type Route } from './app.js';
import { signedInGrant } from './handover.js';

export const DEMO_ORIGIN = 'http://127.0.0.1:8901';
/** Synthetic accounts of the demo app (published in the fixture; they open nothing real). */
const DEMO_ACCOUNTS = [
  { role: 'Patient', username: 'patient@example.test', password: 'Synthetic-Patient-1', allowed: ['/account'], denied: ['/admin'] },
  { role: 'Clinic staff', username: 'staff@example.test', password: 'Synthetic-Staff-1', allowed: ['/admin'], denied: [] },
];

export function createDemo(db: Db, cfg: Config, orgId: string, userId: string): string {
  if (!cfg.vault) throw new HttpError(503, 'Secure storage is not configured.');
  const existing = db.prepare('SELECT id FROM projects WHERE org_id = ? AND origin = ?').get(orgId, DEMO_ORIGIN) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = newId(), gid = newId();
  tx(db, () => {
    db.prepare(`INSERT INTO approved_targets (origin, kind, note, approved_at) VALUES (?, 'synthetic', 'built-in demo inside the worker sandbox', ?) ON CONFLICT(origin) DO NOTHING`).run(DEMO_ORIGIN, now());
    db.prepare('INSERT INTO projects (id, org_id, name, purpose, url, origin, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, orgId, 'Example Dental — synthetic demo', 'accept', DEMO_ORIGIN + '/', DEMO_ORIGIN, userId, now());
    const g1 = passiveGrant(gid, DEMO_ORIGIN, 30, { allowLoopback: true, environment: 'local_fixture' });
    db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)').run(gid, orgId, id, JSON.stringify(g1), 'synthetic demo', userId, now());
    db.prepare(`INSERT INTO test_access (project_id, org_id, env_kind, software_version, notes, attested_by, attested_at) VALUES (?, ?, 'production', 'demo v1', 'synthetic demo', 'demo', ?)`).run(id, orgId, now());
    for (const a of DEMO_ACCOUNTS) db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, crawl, added_by_kind, added_at, expires_at) VALUES (?, ?, ?, ?, '/login', ?, ?, ?, 1, 'buyer', ?, ?)`)
      .run(newId(), orgId, id, a.role, cfg.vault!.sealJson({ username: a.username, password: a.password }), JSON.stringify(a.allowed), JSON.stringify(a.denied), now(), new Date(Date.now() + 365 * 864e5).toISOString());
    const g2 = signedInGrant(g1, 'production', 30);
    db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(gid, g2.version, orgId, id, JSON.stringify(g2), 'synthetic demo; signed-in checks (read-only)', userId, new Date(Date.now() + 1).toISOString());
  });
  return id;
}

export const DEMO_ROUTES: Route[] = [
  { method: 'POST', path: /^\/demo$/, need: 'user', handler: (c) => {
    const { orgId } = orgOf(c);
    const id = createDemo(c.db, c.cfg, orgId, c.user!.id);
    audit(c, orgId, 'demo.created', id);
    return redirect(`/p/${id}/review`);
  } },
];
