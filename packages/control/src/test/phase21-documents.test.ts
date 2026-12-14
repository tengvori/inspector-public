// Phase 2.1 §3: three levels of document deletion, each stating beforehand what goes and what stays, and each surviving a
// restore. Disposable synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import '../app.js';
import { openDb, type Db } from '../db.js';
import { eraseDocument, reconcileDeletions, REMOVED_WORDING } from '../retention.js';
import { DOC_EXCERPT, DOC_STATEMENT, backup, count, documentWithRequirements, project, restore, tenant, vault, withDir } from './p21-helpers.js';

const report = JSON.stringify({ requirements: [{ id: 'R-aaaaaa', statement: DOC_STATEMENT, status: 'FAIL', reason: 'no SMS observed', evidence: ['E1'] }, { id: 'R-bbbbbb', statement: 'typed by the buyer', status: 'PASS' }] });
const items = (db: Db) => (db.prepare('SELECT requirements_enc FROM requirement_sets ORDER BY version').all() as { requirements_enc: Uint8Array }[]).map((s) => vault.openJson<{ id: string; statement: string; excerpt?: string }[]>(s.requirements_enc));
const reportOf = (db: Db) => (db.prepare(`SELECT report_json FROM jobs WHERE project_id = 'p1'`).get() as { report_json: string }).report_json;

test('original: the file and full text go; approved requirements (without quotes), checks and reports stay', withDir('orig', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1', report); const did = documentWithRequirements(db, dir, 'o1', 'p1');
    eraseDocument(db, cfg, 'p1', did, 'u1', 'original');
    assert.equal(existsSync(join(dir, 'documents', `${did}.sealed`)), false);
    assert.deepEqual({ ...db.prepare('SELECT state, parsed_enc, extracted_enc FROM documents WHERE id = ?').get(did) }, { state: 'deleted', parsed_enc: null, extracted_enc: null });
    for (const v of items(db)) { assert.deepEqual(v.map((x) => x.id), ['R-aaaaaa', 'R-bbbbbb']); assert.equal(v[0]!.excerpt, '', 'the verbatim quote is gone'); assert.equal(v[0]!.statement, DOC_STATEMENT); }
    assert.equal(count(db, 'SELECT COUNT(*) n FROM template_checks'), 1, 'the check stays');
    assert.equal(reportOf(db), report, 'the delivered report is unchanged');
  } finally { db.close(); }
}));

test('derived: also the requirements in every version and their checks; the report still quotes the wording', withDir('derived', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1', report); const did = documentWithRequirements(db, dir, 'o1', 'p1');
    eraseDocument(db, cfg, 'p1', did, 'u1', 'derived');
    for (const v of items(db)) assert.deepEqual(v.map((x) => x.id), ['R-bbbbbb']);
    assert.equal(count(db, 'SELECT COUNT(*) n FROM template_checks'), 0);
    assert.match(reportOf(db), new RegExp(DOC_STATEMENT), 'stated beforehand: delivered reports keep the wording');
  } finally { db.close(); }
}));

test('reports: the wording is replaced in plans and reports; ids, results and evidence references stay; a restore re-applies it', withDir('reports', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1', report); const did = documentWithRequirements(db, dir, 'o1', 'p1');
    backup(db, path, join(dir, 'before.db'));
    eraseDocument(db, cfg, 'p1', did, 'u1', 'reports');
    const check = (d: Db) => {
      const r = JSON.parse(reportOf(d)) as { requirements: { id: string; statement: string; status: string; evidence?: string[] }[] };
      assert.deepEqual(r.requirements[0], { id: 'R-aaaaaa', statement: REMOVED_WORDING, status: 'FAIL', reason: 'no SMS observed', evidence: ['E1'] });
      assert.equal(r.requirements[1]!.statement, 'typed by the buyer', 'other requirements untouched');
      assert.doesNotMatch((d.prepare(`SELECT plan_json FROM plans WHERE project_id = 'p1'`).get() as { plan_json: string }).plan_json, new RegExp(DOC_STATEMENT));
      for (const t of ['plans', 'jobs']) assert.doesNotMatch(JSON.stringify(d.prepare(`SELECT * FROM ${t}`).all()), new RegExp(DOC_EXCERPT.slice(0, 20)));
    };
    check(db);
    assert.equal((db.prepare(`SELECT detail FROM deletions WHERE kind = 'document'`).get() as { detail: string }).detail, 'reports', 'the level is recorded');
    db.close(); db = restore(join(dir, 'before.db'), path);
    assert.match(reportOf(db), new RegExp(DOC_STATEMENT), 'the restored copy holds the wording');
    reconcileDeletions(db, cfg); check(db);
  } finally { db.close(); }
}));
