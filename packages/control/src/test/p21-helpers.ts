// Shared synthetic fixtures for the phase 2.1 tests: disposable directories and databases, tenants, projects, documents,
// and a "backup then restore" helper that replaces the database file with an older copy (as a restore does).
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, newId, now, type Db } from '../db.js';
import '../app.js';
import { Vault } from '../vault.js';

export const vault = Vault.random();
export function tenant(db: Db, org: string, user: string, email: string) {
  db.prepare('INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)').run(org, 'W', now());
  db.prepare('INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, ?, ?)').run(user, email, 'U', 'x', now(), now());
  db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(org, user, now());
}
export function project(db: Db, dir: string, org: string, pid: string, report = '{"requirements":[]}') {
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES (?, ?, 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(pid, org, now());
  const jid = newId();
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES (?, ?, ?, 1, ?, 'd', ?)`).run(`pl${pid}`, org, pid, report, now());
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, report_json) VALUES (?, ?, ?, ?, 'g', 1, 'completed', ?, ?, ?)`).run(jid, org, pid, `pl${pid}`, now(), now(), report);
  mkdirSync(join(dir, 'evidence', jid), { recursive: true }); writeFileSync(join(dir, 'evidence', jid, 'shot.jpg'), 'x');
  return jid;
}
export const DOC_STATEMENT = 'The clinic receives an SMS for every new booking';
export const DOC_EXCERPT = 'Clause 4.2: the system shall send an SMS to the clinic for every booking';
export function documentWithRequirements(db: Db, dir: string, org: string, pid: string) {
  const did = newId();
  db.prepare(`INSERT INTO documents (id, org_id, project_id, filename, size, state, ai_consent, created_at, updated_at, purpose, parsed_enc, extracted_enc) VALUES (?, ?, ?, 'sow.md', 10, 'ready', 0, ?, ?, 'requirements', ?, ?)`)
    .run(did, org, pid, now(), now(), vault.sealJson({ blocks: [] }), vault.sealJson({ requirements: [] }));
  mkdirSync(join(dir, 'documents'), { recursive: true }); writeFileSync(join(dir, 'documents', `${did}.sealed`), 'sealed');
  const items = [{ id: 'R-aaaaaa', statement: DOC_STATEMENT, excerpt: DOC_EXCERPT, source: { documentId: did } }, { id: 'R-bbbbbb', statement: 'typed by the buyer', source: { documentId: 'other' } }];
  for (const v of [1, 2]) db.prepare('INSERT INTO requirement_sets (id, org_id, project_id, version, requirements_enc, count, approved_at) VALUES (?, ?, ?, ?, ?, 2, ?)').run(newId(), org, pid, v, vault.sealJson(items), now());
  db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_at) VALUES (?, ?, ?, 'R-aaaaaa', 'page_available', '{}', '{}', 'approved', NULL, ?)`).run(newId(), pid, org, now());
  return did;
}
/** A disposable data directory with a file database; cleans up even when the test fails. */
export function withDir(name: string, fn: (dir: string, path: string) => void | Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), `tv-p21-${name}-`));
    try { await fn(dir, join(dir, 'inspector.db')); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  };
}
/** Takes a consistent copy of the database file (the backup). */
export function backup(db: Db, path: string, to: string) { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); copyFileSync(path, to); }
/** Replaces the database with an older copy, as a restore does, and opens it (migrations run as at start-up). */
export function restore(from: string, path: string): Db {
  copyFileSync(from, path); rmSync(path + '-wal', { force: true }); rmSync(path + '-shm', { force: true });
  return openDb(path);
}
export const count = (db: Db, sql: string, ...a: string[]) => Number((db.prepare(sql).get(...a) as { n: number }).n);
