// Control-plane storage (ADR-004): node:sqlite behind small helpers, portable SQL, forward-only migrations.
// Jobs are durable: a state machine with leases and heartbeats so a lost worker never duplicates side effects.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { RETENTION_SQL } from './retention-sql.js';

export type Db = DatabaseSync;
export const newId = () => randomBytes(12).toString('base64url');
export const now = () => new Date().toISOString();

/** Append-only: never edit, reorder or insert before an existing entry (incident 2026-12-12 07:52 UTC); migrations.lock.json pins each one. */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, pw_hash TEXT NOT NULL,
     created_at TEXT NOT NULL, email_verified_at TEXT, totp_secret TEXT, totp_last_step INTEGER,
     theme TEXT NOT NULL DEFAULT 'system', locale TEXT NOT NULL DEFAULT 'en');
   CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL,
     created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, expires_at TEXT NOT NULL, stepup_at TEXT);
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE login_failures (key TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX login_failures_key ON login_failures(key, at);
   CREATE TABLE email_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL,
     email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
   CREATE TABLE mail_log (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, recipient TEXT NOT NULL, at TEXT NOT NULL, result TEXT NOT NULL);
   CREATE TABLE mail_suppressed (recipient TEXT PRIMARY KEY COLLATE NOCASE, reason TEXT NOT NULL, at TEXT NOT NULL);
   CREATE TABLE platform_admins (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, granted_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');

   CREATE TABLE orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
   CREATE TABLE memberships (org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('viewer','reviewer','admin','owner')), created_at TEXT NOT NULL, PRIMARY KEY (org_id, user_id));
   CREATE TABLE projects (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
     purpose TEXT NOT NULL CHECK (purpose IN ('accept','fix','monitor')), url TEXT NOT NULL, origin TEXT NOT NULL,
     created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL);
   CREATE INDEX projects_org ON projects(org_id);

   -- what the customer authorised; immutable rows, a change creates a new version
   CREATE TABLE scope_grants (id TEXT NOT NULL, version INTEGER NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, grant_json TEXT NOT NULL, attestation TEXT NOT NULL,
     granted_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, revoked_at TEXT, PRIMARY KEY (id, version));
   CREATE TABLE plans (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     revision INTEGER NOT NULL, plan_json TEXT NOT NULL, digest TEXT NOT NULL, approved_by TEXT REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT NOT NULL,
     UNIQUE (project_id, revision));

   CREATE TABLE jobs (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     plan_id TEXT NOT NULL REFERENCES plans(id), grant_id TEXT NOT NULL, grant_version INTEGER NOT NULL, retest_of TEXT REFERENCES jobs(id) ON DELETE SET NULL,
     state TEXT NOT NULL CHECK (state IN ('queued','running','completed','partial','failed','cancelled','expired')),
     created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT,
     lease_owner TEXT, lease_until INTEGER, attempts INTEGER NOT NULL DEFAULT 0, cancel_requested INTEGER NOT NULL DEFAULT 0, stop_reason TEXT,
     report_json TEXT, evidence_json TEXT);
   CREATE INDEX jobs_state ON jobs(state, created_at);
   CREATE INDEX jobs_project ON jobs(project_id, created_at);
   CREATE TABLE job_events (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
   CREATE INDEX job_events_job ON job_events(job_id, id);
   CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id TEXT, user_id TEXT, action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);`,
  // shared-host gate: until the isolation gate passes, browsers only open origins a platform admin approved
  `CREATE TABLE approved_targets (origin TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('founder_owned','pilot','synthetic')),
     note TEXT NOT NULL DEFAULT '', approved_by TEXT REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT NOT NULL, revoked_at TEXT);
   CREATE TABLE platform_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, changed_by TEXT, changed_at TEXT NOT NULL);
   ALTER TABLE jobs ADD COLUMN job_token_hash TEXT;
   ALTER TABLE jobs ADD COLUMN metrics_json TEXT;`,
  // AI cost control: one row per model request (no prompt content), open budget reservations, per-workspace settings
  `CREATE TABLE ai_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, org_id TEXT NOT NULL, job_id TEXT, purpose TEXT NOT NULL, model TEXT NOT NULL,
     provider TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, retries INTEGER NOT NULL,
     estimated_micros INTEGER NOT NULL, actual_micros INTEGER NOT NULL, latency_ms INTEGER NOT NULL, ok INTEGER NOT NULL, error_kind TEXT, request_id TEXT, pricing_version TEXT NOT NULL);
   CREATE INDEX ai_usage_org ON ai_usage(org_id, at);
   CREATE INDEX ai_usage_at ON ai_usage(at);
   CREATE TABLE ai_reservations (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, job_id TEXT, purpose TEXT NOT NULL, micros INTEGER NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE org_settings (org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, ai_budget_micros INTEGER, ai_consent_at TEXT, ai_consent_by TEXT);`,
  // requirement documents (content encrypted with the vault key) and the buyer-approved requirement list per project
  `CREATE TABLE documents (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     filename TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT, kind TEXT, pages INTEGER, truncated INTEGER NOT NULL DEFAULT 0,
     state TEXT NOT NULL CHECK (state IN ('parsing','extracting','ready','failed','deleted')), error TEXT,
     ai_consent INTEGER NOT NULL DEFAULT 0, extractor TEXT, model TEXT, ai_note TEXT, ai_cost_micros INTEGER NOT NULL DEFAULT 0, rejected_count INTEGER NOT NULL DEFAULT 0,
     parsed_enc BLOB, extracted_enc BLOB, uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
   CREATE INDEX documents_project ON documents(project_id, created_at);
   CREATE TABLE requirement_sets (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     version INTEGER NOT NULL, requirements_enc BLOB NOT NULL, count INTEGER NOT NULL, approved_by TEXT REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT NOT NULL, UNIQUE (project_id, version));`,
  // Level B: developer handover links, the declared test environment and test identities (secrets encrypted)
  `CREATE TABLE handovers (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     token_hash TEXT NOT NULL UNIQUE, developer_email TEXT, created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, last_submitted_at TEXT);
   CREATE TABLE test_access (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     env_kind TEXT NOT NULL CHECK (env_kind IN ('staging','production')), software_version TEXT, notes TEXT, attested_by TEXT NOT NULL, attested_at TEXT NOT NULL);
   CREATE TABLE test_identities (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     role TEXT NOT NULL, login_path TEXT NOT NULL, secret_enc BLOB, allowed_json TEXT NOT NULL, denied_json TEXT NOT NULL, crawl INTEGER NOT NULL DEFAULT 1,
     added_by_kind TEXT NOT NULL CHECK (added_by_kind IN ('developer','buyer')), added_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
   CREATE INDEX test_identities_project ON test_identities(project_id);`,
  // API inspection: OpenAPI descriptions reuse the document pipeline; the API credential and the approved checks
  `ALTER TABLE documents ADD COLUMN purpose TEXT NOT NULL DEFAULT 'requirements';
   CREATE TABLE api_credentials (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     secret_enc BLOB, added_by_kind TEXT NOT NULL, added_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
   CREATE TABLE api_plans (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     document_id TEXT NOT NULL, plan_enc BLOB NOT NULL, count INTEGER NOT NULL, approved_by TEXT REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT NOT NULL);`,
  // entitlements from the plan catalog: one-time inspection credits and subscriptions (pilot grants now; the payment
  // provider's verified webhooks later). Webhook ids are stored for idempotency. Jobs record what they were charged to.
  `CREATE TABLE entitlements (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, product_id TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('credit','subscription')), status TEXT NOT NULL CHECK (status IN ('active','past_due','cancelled','expired','revoked')),
     credits_total INTEGER NOT NULL DEFAULT 0, credits_used INTEGER NOT NULL DEFAULT 0, period_start TEXT, period_end TEXT, grace_until TEXT,
     cancel_at_period_end INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL CHECK (source IN ('pilot','admin','polar')), external_id TEXT UNIQUE, note TEXT NOT NULL DEFAULT '',
     created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX entitlements_org ON entitlements(org_id, status);
   CREATE TABLE entitlement_events (id INTEGER PRIMARY KEY AUTOINCREMENT, entitlement_id TEXT, org_id TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
   CREATE TABLE billing_webhooks (id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL, result TEXT NOT NULL);
   ALTER TABLE jobs ADD COLUMN entitlement_id TEXT;
   ALTER TABLE jobs ADD COLUMN product_id TEXT;`,
  // source review: the GitHub App installation of a project and the repositories chosen, pinned to commits
  `CREATE TABLE source_links (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     installation_id TEXT NOT NULL, repos_json TEXT NOT NULL DEFAULT '[]', deployed_commit TEXT, deployed_by TEXT, connected_by TEXT, updated_at TEXT NOT NULL);`,
  // retention: deletion tombstones (ids only) and evidence expiry
  RETENTION_SQL,
  // corrections are appended to a finished report, never written into it
  `CREATE TABLE report_corrections (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('withdrawn')), reason TEXT NOT NULL, by_user TEXT, at TEXT NOT NULL);`,
  // AI plan proposals (draft -> approved by the buyer) and the page inventory each inspection saw
  `CREATE TABLE plan_proposals (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     state TEXT NOT NULL CHECK (state IN ('draft','approved','discarded')), cases_json TEXT NOT NULL, rejected_json TEXT NOT NULL, business_json TEXT, approved_json TEXT,
     cost_micros INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT);
   ALTER TABLE jobs ADD COLUMN inventory_json TEXT;`,
  // payment-provider sandbox tests are kept apart from real purchases
  `ALTER TABLE entitlements ADD COLUMN sandbox INTEGER NOT NULL DEFAULT 0;`,
  // Business Monitoring: one schedule per project (local hour in the buyer's time zone) and the scheduled runs with
  // the transitions found against the previous run
  `CREATE TABLE schedules (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     cadence TEXT NOT NULL CHECK (cadence IN ('daily','weekly')), weekday INTEGER NOT NULL DEFAULT 1, hour INTEGER NOT NULL, tz TEXT NOT NULL,
     state TEXT NOT NULL CHECK (state IN ('active','paused')), pause_reason TEXT, next_run_at TEXT, roles_json TEXT NOT NULL DEFAULT '[]',
     created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX schedules_due ON schedules(state, next_run_at);
   CREATE TABLE schedule_runs (job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     org_id TEXT NOT NULL, due_at TEXT NOT NULL, baseline_job_id TEXT, evaluated_at TEXT, transitions_json TEXT, alerted INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX schedule_runs_project ON schedule_runs(project_id, due_at);`,
  // monitoring alerts as a durable outbox: an alert that could not be mailed is retried, never lost or sent twice
  `ALTER TABLE schedule_runs ADD COLUMN mailed_at TEXT;
   ALTER TABLE schedule_runs ADD COLUMN mail_attempts INTEGER NOT NULL DEFAULT 0;
   UPDATE schedule_runs SET mailed_at = evaluated_at WHERE alerted = 1;`,
  // structured corrections: a report is withdrawn (do not rely on it) or corrected (its verdict or labels were
  // misleading; observations stand), optionally superseded by a later report; the people it concerns are notified
  `CREATE TABLE report_corrections_v2 (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('withdrawn','corrected')), reason TEXT NOT NULL, reason_mn TEXT, by_user TEXT, at TEXT NOT NULL,
     superseded_by TEXT REFERENCES jobs(id) ON DELETE SET NULL, notified_at TEXT);
   INSERT INTO report_corrections_v2 (id, job_id, kind, reason, by_user, at) SELECT id, job_id, kind, reason, by_user, at FROM report_corrections;
   DROP TABLE report_corrections;
   ALTER TABLE report_corrections_v2 RENAME TO report_corrections;
   CREATE INDEX report_corrections_job ON report_corrections(job_id, at);`,
  // buyer clarification: plain-language questions about unclear requirements; an answered question becomes a
  // buyer-approved acceptance criterion, "not sure" leaves only the dependent checks unverified
  `CREATE TABLE clarifications (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     requirement_id TEXT NOT NULL, requirement_text TEXT NOT NULL, question TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', choices_json TEXT NOT NULL,
     answer TEXT, answer_kind TEXT CHECK (answer_kind IN ('choice','text','unsure')), answered_by TEXT REFERENCES users(id) ON DELETE SET NULL, answered_at TEXT,
     source TEXT NOT NULL CHECK (source IN ('ai')), created_at TEXT NOT NULL, superseded_at TEXT);
   CREATE INDEX clarifications_project ON clarifications(project_id, created_at);`,
  // sign-in with Google or GitHub: an identity is bound by the provider's immutable subject, never merged by email;
  // a login attempt is a single-use state with PKCE verifier and nonce, valid for ten minutes
  `CREATE TABLE identities (provider TEXT NOT NULL CHECK (provider IN ('google','github')), subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     email TEXT, created_at TEXT NOT NULL, last_used_at TEXT, PRIMARY KEY (provider, subject));
   CREATE INDEX identities_user ON identities(user_id);
   CREATE TABLE oauth_states (state_hash TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT NOT NULL, nonce TEXT NOT NULL, next TEXT NOT NULL, link_user_id TEXT REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);`,
  // two-step sign-in: after the password, a single-use challenge (five minutes) waits for the authenticator code
  `CREATE TABLE login_challenges (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, next TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);`,
  // team invitations (single-use link for one email address, 7 days) and the workspace a person last switched to
  `CREATE TABLE invites (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('viewer','reviewer','admin')), invited_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_at TEXT, revoked_at TEXT);
   ALTER TABLE users ADD COLUMN current_org_id TEXT;`,
  // billing acceptance: the provider's own modification time orders events that arrive late; a refund that arrives before
  // its order is remembered so the late order never creates a credit; the reconciler records when it last ran
  `ALTER TABLE entitlements ADD COLUMN provider_updated_at TEXT;
   CREATE TABLE billing_refunds (order_id TEXT PRIMARY KEY, received_at TEXT NOT NULL);`,
  // archived projects stay intact (reports, evidence, requirements) but are hidden from lists and cannot start inspections
  `ALTER TABLE projects ADD COLUMN archived_at TEXT;`,
  // AI-assisted pilot: an inspection that ran AI-proposed checks stays a draft until a Tengvori reviewer has looked at it
  `ALTER TABLE jobs ADD COLUMN review_state TEXT;
   ALTER TABLE jobs ADD COLUMN reviewed_by TEXT;
   ALTER TABLE jobs ADD COLUMN reviewed_at TEXT;`,
  // AI-assisted review, per item (directive 2026-12-13 §6): provenance of AI-proposed checks recorded by the server (every
  // check of a stored plan came from an approved AI proposal until now, so they are back-filled as AI); append-only
  // decisions per finding and requirement; time-limited per-inspection reviewer assignments; the workspace's consent
  `CREATE TABLE provenance (plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('case','obligation')), item_id TEXT NOT NULL,
     source TEXT NOT NULL CHECK (source IN ('ai','buyer','deterministic')), ref TEXT, created_at TEXT NOT NULL, PRIMARY KEY (plan_id, kind, item_id));
   INSERT INTO provenance (plan_id, kind, item_id, source, ref, created_at)
     SELECT p.id, 'case', json_extract(c.value, '$.id'), 'ai', 'back-filled', p.approved_at FROM plans p, json_each(p.plan_json, '$.cases') c WHERE json_extract(c.value, '$.id') IS NOT NULL;
   CREATE TABLE review_decisions (id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, item_kind TEXT NOT NULL CHECK (item_kind IN ('finding','requirement')), item_id TEXT NOT NULL,
     decision TEXT NOT NULL CHECK (decision IN ('confirmed','rejected','needs_evidence')), reason TEXT NOT NULL, evidence_json TEXT NOT NULL, reviewer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
     independent INTEGER NOT NULL, previous_id TEXT, at TEXT NOT NULL);
   CREATE INDEX review_decisions_job ON review_decisions(job_id, item_kind, item_id);
   CREATE TABLE review_assignments (id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     granted_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
   CREATE INDEX review_assignments_user ON review_assignments(user_id);
   ALTER TABLE org_settings ADD COLUMN review_consent_at TEXT;
   UPDATE jobs SET review_state = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE review_state = 'reviewed';`,
  // billing scope (directive 2026-12-13 §8): a monitoring subscription belongs to one project, fixed when it is bought
  `ALTER TABLE entitlements ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
   CREATE INDEX entitlements_project ON entitlements(project_id);`,
  // test-environment control grants (directive 2026-12-13 §3): buyer-approved exact operations, confirmed by the developer
  `CREATE TABLE control_grants (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     control_json TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending_developer','confirmed','revoked')), approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
     approved_at TEXT NOT NULL, confirmed_at TEXT, statement TEXT, sandbox_payments INTEGER NOT NULL DEFAULT 0, revoked_at TEXT, created_at TEXT NOT NULL);
   CREATE INDEX control_grants_project ON control_grants(project_id);`,
  // obligation review (directive 2026-12-13 §2): versioned promises per requirement, approved by the buyer
  `CREATE TABLE obligation_versions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     requirement_id TEXT NOT NULL, version INTEGER NOT NULL, statement_digest TEXT NOT NULL, obligations_json TEXT NOT NULL, statuses_json TEXT NOT NULL,
     state TEXT NOT NULL CHECK (state IN ('draft','approved')), created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
     approved_by TEXT REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT, note TEXT NOT NULL DEFAULT '', UNIQUE (project_id, requirement_id, version));`,
  // product completion phase 1: AI-assisted adaptive inspections (mode 'agent') are orchestrated by the control plane, which
  // runs the agent's browser phases as child jobs (normal worker leases, never charged) and keeps their raw observations;
  // a repeat of an approved inspection reuses its exact plan; the payment provider's customer id opens its portal;
  // an unused credit restored after a failure on Tengvori's side is recorded once per job
  `ALTER TABLE jobs ADD COLUMN mode TEXT NOT NULL DEFAULT 'approved';
   ALTER TABLE jobs ADD COLUMN parent_job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE;
   ALTER TABLE jobs ADD COLUMN approved_plan_id TEXT;
   ALTER TABLE jobs ADD COLUMN obs_json TEXT;
   ALTER TABLE jobs ADD COLUMN agent_json TEXT;
   ALTER TABLE jobs ADD COLUMN repeat_of TEXT;
   ALTER TABLE jobs ADD COLUMN credit_restored_at TEXT;
   CREATE INDEX jobs_parent ON jobs(parent_job_id);
   ALTER TABLE entitlements ADD COLUMN customer_id TEXT;`,
  // phase 1.5: guided template checks prepared by a reviewer or developer (no AI needed), approved by the buyer; and the
  // buyer's informed confirmation of partial coverage on a job
  `CREATE TABLE template_checks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     requirement_id TEXT NOT NULL, template TEXT NOT NULL, values_json TEXT NOT NULL, case_json TEXT NOT NULL,
     state TEXT NOT NULL CHECK (state IN ('proposed','approved','rejected')), created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_via TEXT NOT NULL DEFAULT 'workspace',
     created_at TEXT NOT NULL, decided_by TEXT REFERENCES users(id) ON DELETE SET NULL, decided_at TEXT);
   CREATE INDEX template_checks_project ON template_checks(project_id, state);
   ALTER TABLE jobs ADD COLUMN coverage_ack TEXT;`,
  // phase 2: document deletions get markers too; legal notices and agreements as versioned events (who, which version and
  // language, notice or agreement, when; never backfilled); privacy requests with a due date; optional marketing off by
  // default; the GitHub connection's state from verified events or reconciliation
  `CREATE TABLE deletions_v2 (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('project','workspace','account','document')), target_id TEXT NOT NULL,
     requested_by TEXT, requested_at TEXT NOT NULL, completed_at TEXT);
   INSERT INTO deletions_v2 SELECT id, kind, target_id, requested_by, requested_at, completed_at FROM deletions;
   DROP TABLE deletions;
   ALTER TABLE deletions_v2 RENAME TO deletions;
   CREATE TABLE legal_events (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, doc TEXT NOT NULL, version TEXT NOT NULL,
     lang TEXT NOT NULL CHECK (lang IN ('en','mn')), kind TEXT NOT NULL CHECK (kind IN ('notice_shown','agreed','withdrawn')), purpose TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX legal_events_user ON legal_events(user_id, doc);
   CREATE TABLE privacy_requests (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, org_id TEXT REFERENCES orgs(id) ON DELETE SET NULL,
     kind TEXT NOT NULL CHECK (kind IN ('access','export','correction','deletion','objection','ai_withdrawal','other')), details TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL CHECK (state IN ('received','in_progress','done','refused')), due_at TEXT NOT NULL, created_at TEXT NOT NULL, closed_at TEXT, outcome TEXT);
   ALTER TABLE users ADD COLUMN marketing_opt_in_at TEXT;
   ALTER TABLE source_links ADD COLUMN state TEXT NOT NULL DEFAULT 'connected';
   ALTER TABLE source_links ADD COLUMN state_reason TEXT;
   ALTER TABLE source_links ADD COLUMN state_at TEXT;
   CREATE TABLE github_events (delivery_id TEXT PRIMARY KEY, event TEXT NOT NULL, action TEXT NOT NULL, installation_id TEXT, received_at TEXT NOT NULL, result TEXT NOT NULL);`,
  // phase 2.1: the ledger also records revocations (credentials, API keys, GitHub, consents, reviewers, sessions, members,
  // developer links, control grants, approved targets, invitations) and the document deletion mode; the database keeps the
  // ledger head it last reconciled with (seq NULL = a database that predates the ledger, so its history is unknown);
  // secrets can be held for fresh confirmation after a restore; Google/GitHub accounts accept the terms explicitly;
  // privacy and refund requests keep a status history; policy-change notices are scheduled and delivered with a record
  `CREATE TABLE deletions_v3 (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('project','workspace','account','document','credential','api_key','github',
       'ai_consent','review_consent','reviewer','session','sessions','membership','handover','control_grant','target','invite')),
     target_id TEXT NOT NULL, requested_by TEXT, requested_at TEXT NOT NULL, completed_at TEXT, detail TEXT);
   INSERT INTO deletions_v3 SELECT id, kind, target_id, requested_by, requested_at, completed_at, NULL FROM deletions;
   DROP TABLE deletions;
   ALTER TABLE deletions_v3 RENAME TO deletions;
   CREATE TABLE ledger_state (k TEXT PRIMARY KEY, seq INTEGER, h TEXT, at TEXT NOT NULL);
   INSERT INTO ledger_state (k, seq, h, at) SELECT 'head', CASE WHEN EXISTS (SELECT 1 FROM users) THEN NULL ELSE 0 END, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
   ALTER TABLE test_identities ADD COLUMN reconfirm_required_at TEXT;
   ALTER TABLE api_credentials ADD COLUMN reconfirm_required_at TEXT;
   ALTER TABLE users ADD COLUMN terms_required INTEGER NOT NULL DEFAULT 0;
   UPDATE users SET terms_required = 1 WHERE pw_hash = '!' AND NOT EXISTS (SELECT 1 FROM legal_events e WHERE e.user_id = users.id AND e.doc = 'terms' AND e.kind = 'agreed');
   CREATE TABLE privacy_request_events (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES privacy_requests(id) ON DELETE CASCADE,
     state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', by_user TEXT REFERENCES users(id) ON DELETE SET NULL, at TEXT NOT NULL);
   INSERT INTO privacy_request_events (request_id, state, note, at) SELECT id, 'received', '', created_at FROM privacy_requests;
   CREATE TABLE refund_requests (id TEXT PRIMARY KEY, org_id TEXT REFERENCES orgs(id) ON DELETE SET NULL, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
     entitlement_id TEXT, reason TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('received','in_review','approved','refused','refunded_externally')),
     decision TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE refund_request_events (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES refund_requests(id) ON DELETE CASCADE,
     state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', by_user TEXT REFERENCES users(id) ON DELETE SET NULL, at TEXT NOT NULL);
   CREATE TABLE policy_notices (id TEXT PRIMARY KEY, doc TEXT NOT NULL, version TEXT NOT NULL, summary_en TEXT NOT NULL, summary_mn TEXT NOT NULL,
     effective_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('draft','sent','cancelled')), created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL, sent_at TEXT, UNIQUE (doc, version));
   CREATE TABLE policy_notice_deliveries (notice_id TEXT NOT NULL REFERENCES policy_notices(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     lang TEXT NOT NULL, result TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (notice_id, user_id));`,
  // 31 (phase 2.7): what each run used (charge_kind: base = one inspection of a credit or of the month, retest = one
  // included retest, recovery = free re-run after a stop on our side; NULL = free check), and evidence captured at
  // upload time against the plan's storage allowance (bytes reserved; screenshots not kept because the allowance was full).
  // Earlier charged rows: a run without retest_of used an inspection, one with it a retest.
  `ALTER TABLE jobs ADD COLUMN charge_kind TEXT;
   UPDATE jobs SET charge_kind = CASE WHEN retest_of IS NULL THEN 'base' ELSE 'retest' END WHERE entitlement_id IS NOT NULL AND parent_job_id IS NULL;
   ALTER TABLE jobs ADD COLUMN evidence_bytes INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE jobs ADD COLUMN evidence_omitted INTEGER NOT NULL DEFAULT 0;`,
  // 32 (run 3, phase 4.7): developer responses and buyer resolutions on findings, append-only, beside the report (never
  // inside it, never changing a verdict); deleted with the inspection
  `CREATE TABLE finding_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, finding_id TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('developer_response','buyer_resolution')), state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
     by_user TEXT REFERENCES users(id) ON DELETE SET NULL, role TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX finding_notes_job ON finding_notes(job_id, id);`,
];

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
  const row = db.prepare('SELECT v FROM schema_version').get() as { v: number } | undefined;
  let v = row?.v ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (v) VALUES (0)').run();
  for (; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    // a failed migration is rolled back as a whole and the file released (phase 2.2), so the next start retries it cleanly
    try { db.exec(MIGRATIONS[v]!); db.prepare('UPDATE schema_version SET v = ?').run(v + 1); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); db.close(); throw e; }
  }
  return db;
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ── durable job queue ──
export const LEASE_MS = 60_000;

/** Atomically lease the oldest queued job (or one whose lease expired while running) for `worker`. */
/** Lease the oldest job of the requested kinds. Workers lease browser jobs ('approved', including the child runs of an
 *  AI-assisted inspection); only the control plane's orchestrator leases 'agent' jobs (it holds the AI gateway). */
export function leaseJob(db: Db, worker: string, at = Date.now(), modes: ('approved' | 'agent')[] = ['approved']): { id: string } | null {
  return tx(db, () => {
    if (executionPaused(db)) return null;
    const j = db.prepare(`SELECT id FROM jobs WHERE ((state = 'queued') OR (state = 'running' AND lease_until < ?)) AND mode IN (${modes.map(() => '?').join(',')}) ORDER BY created_at LIMIT 1`).get(at, ...modes) as { id: string } | undefined;
    if (!j) return null;
    db.prepare(`UPDATE jobs SET state = 'running', lease_owner = ?, lease_until = ?, attempts = attempts + 1, started_at = COALESCE(started_at, ?) WHERE id = ?`).run(worker, at + LEASE_MS, now(), j.id);
    event(db, j.id, 'state', `started by worker ${worker}`);
    return j;
  });
}
export function heartbeat(db: Db, jobId: string, worker: string): boolean {
  // a lease that already expired cannot be renewed (the job may have been handed to another worker)
  return db.prepare(`UPDATE jobs SET lease_until = ? WHERE id = ? AND lease_owner = ? AND state = 'running' AND lease_until >= ?`).run(Date.now() + LEASE_MS, jobId, worker, Date.now()).changes === 1;
}
export function finishJob(db: Db, jobId: string, worker: string, state: 'completed' | 'partial' | 'failed' | 'cancelled', stopReason: string, report?: unknown, evidence?: unknown): boolean {
  const ok = tx(db, () => {
    const r = db.prepare(`UPDATE jobs SET state = ?, finished_at = ?, stop_reason = ?, report_json = ?, evidence_json = ?, lease_owner = NULL, lease_until = NULL WHERE id = ? AND lease_owner = ? AND state = 'running'`)
      .run(state, now(), stopReason, report === undefined ? null : JSON.stringify(report), evidence === undefined ? null : JSON.stringify(evidence), jobId, worker);
    if (r.changes === 1) event(db, jobId, 'state', `${state}: ${stopReason}`);
    return r.changes === 1;
  });
  if (ok && (state === 'failed' || state === 'cancelled')) onUnfinished?.(db, jobId, stopReason);
  return ok;
}
/** Hook for billing (set by billing.ts): a failed or cancelled job may give its unused credit back. */
let onUnfinished: ((db: Db, jobId: string, why: string) => void) | null = null;
export const setUnfinishedHook = (f: (db: Db, jobId: string, why: string) => void) => { onUnfinished = f; };
// ── platform switches and the shared-host target gate ──
export const setting = (db: Db, key: string): string | null => (db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
export const setSetting = (db: Db, key: string, value: string, by: string | null) => db.prepare('INSERT INTO platform_settings (key, value, changed_by, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, changed_by = excluded.changed_by, changed_at = excluded.changed_at').run(key, value, by, now());
/** Global emergency stop: no job is leased and running jobs are told to stop at their next heartbeat. */
export const executionPaused = (db: Db) => setting(db, 'execution_paused') === '1';
export type TargetKind = 'founder_owned' | 'pilot' | 'synthetic';
export const targetApproval = (db: Db, origin: string): { kind: TargetKind; approved_at: string } | null =>
  (db.prepare('SELECT kind, approved_at FROM approved_targets WHERE origin = ? AND revoked_at IS NULL').get(origin) as { kind: TargetKind; approved_at: string } | undefined) ?? null;

export const event = (db: Db, jobId: string, kind: string, text: string) => db.prepare('INSERT INTO job_events (job_id, at, kind, text) VALUES (?, ?, ?, ?)').run(jobId, now(), kind, text.slice(0, 500));
