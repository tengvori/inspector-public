// Schema for retention (kept apart from retention.ts so the database module has no route imports).
export const RETENTION_SQL = `CREATE TABLE deletions (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('project','workspace','account')), target_id TEXT NOT NULL,
     requested_by TEXT, requested_at TEXT NOT NULL, completed_at TEXT);
   ALTER TABLE jobs ADD COLUMN evidence_purged_at TEXT;`;
