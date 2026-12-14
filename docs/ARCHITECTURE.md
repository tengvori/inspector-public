# Architecture

```
buyer ─ browser ─► control plane (packages/control) ──► SQLite (accounts, projects, plans, jobs, reports, ledger)
                        │  approves plan + scope grant          ▲
                        ▼                                       │ report + evidence
                   job queue (lease) ───► worker (packages/worker) ── Playwright browser / API client
                                               │  only inside the approved scope grant
                                               ▼
                                        target website / API (read-only by default)
```

## Components

### Control plane (`packages/control`)

Server-rendered web application (no client framework). Strict CSP; one small script for the command menu.

**Workspaces, roles and access:**
- workspaces, roles (owner, admin, reviewer, developer), sessions, two-step verification;
- OAuth sign-in (Google, GitHub);
- invitations, and developer hand-over links that let a developer add test accounts without the buyer sharing passwords.

**Inspection flow:**
- **Wizard:** address → permission → requirements → review → plan approval.
- **Inputs:** requirements come from typed lists or uploaded documents, parsed in an isolated parser (PDF, Word, text) and extracted by rules, or by AI when switched on and consented. API descriptions (OpenAPI) and GitHub repositories (read-only, pinned to a commit) are optional inputs.
- **Jobs:** leased to workers. A failed or cancelled job that ran no check gives its credit back.

**Billing:**
- a plan catalog (`packages/core/src/catalog.ts`);
- entitlements (credits and subscriptions);
- payment-provider webhooks with signature checks and idempotency;
- reconciliation.

Payment is switched off in production.

**Retention (`retention.ts`):**
- Runs at start-up and every hour.
- Each inspection keeps the evidence period and storage its product was bought with, even after the credit is used or the plan ends.
- Monitoring runs share their subscription's pool; free checks share a free pool.
- A read-only dry run (`retention-dryrun.js`) reports what a release would remove (counts and bytes only).

**Deletion ledger (`ledger.ts`):** project, workspace, account and document deletions and revocations are written to a hash-chained, fsync'd log before they happen. A database restored from an older backup re-applies them at start-up.

### Worker (`packages/worker`)

Runs Playwright in a sandbox (in production: an unprivileged container with a read-only root and resource limits, behind an egress broker that only allows the approved origins).

**Every action is checked against the scope grant:**
- origins;
- action class (passive, sign-in, synthetic writes on fixtures);
- page, request, step and time budgets.

Data-changing requests are refused by default.

**What it does:**
- **Website checks:** availability, broken files, script errors, phone/tablet layout, automated accessibility rules (axe), mixed content.
- **Signed-in roles:** allowed and denied pages per role, repeated to rule out chance.
- **Requirement checks:** from approved templates.
- **API checks:** status, schema and approved business values; read-only.
- **Source review:** manifests, lockfiles, tests, CI, environment templates, secret patterns (values never kept), mock data.
- **Evidence:** screenshots with timestamps, the observed values and reproduction steps.

### Core (`packages/core`)

Types and pure logic shared by the control plane and the worker:
- plans, scope grants, policy validation;
- the verifier that turns observations into verdicts;
- the report model and HTML report;
- the catalog.

**Verdicts are deterministic:**
- PASS needs a check that ran and evidence;
- a requirement with no check stays "not checked";
- a failure on our side is "inspection incomplete", never a defect of the buyer's software.

### AI (`packages/ai`, `packages/agent`)

**The model gateway enforces:**
- per-organisation and per-run budgets;
- untrusted-input framing;
- a deterministic fallback for every task.

**Five feature switches** (extract, plan, adaptive, review, explain), each off by default. Each also needs the workspace's consent and, for documents, the document's own consent.

**What AI never does:**
- approve a plan;
- widen a scope;
- change ground truth;
- declare a verdict.

### Site (`apps/site`, `apps/reboot`)

- **Site:** a static generator for tengvori.com in English and Mongolian.
- **Islands:**
  - The interactive parts (home workbench, pricing guide, "See what Tengvori can detect") are React islands built from `apps/reboot`.
  - At build time they are rendered into declarative shadow roots, so the full content is in the HTML.
  - The browser bundle then hydrates them.
- **Sample report:** produced by the real engine against a fictional clinic app (`fixtures/booking-app`, `scripts/example-report.mjs`).
