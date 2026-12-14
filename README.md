# Tengvori Inspector

Evidence-based acceptance testing for people who commissioned software and have to decide whether to accept it.

A buyer gives the inspection a website address, and optionally:
- test accounts for each role;
- the contract or statement of work;
- an API description;
- read-only source access.

Tengvori turns what was promised into requirements the buyer approves, checks them in a real browser and through read-only API calls, and returns a decision with evidence. For each requirement the report shows:
- what was promised;
- what works;
- what failed, with screenshots and reproduction steps;
- what could not be verified, and why.

The developer gets a precise fix list. The buyer re-runs the same checks on the corrected build.

- Website: https://tengvori.com
- Application: https://app.tengvori.com
- Sample report (fictional app): https://tengvori.com/example-report/

> **Source-available, not open source.** This repository is published so that anyone can read, build and review the
> code. All rights are reserved (see `LICENSE`); no licence to use, copy or redistribute it is granted.

## Status (December 2026)

| Area | Status |
|---|---|
| Free Website Check (public pages, broken files, phone layout, automated accessibility rules) | **Available** at app.tengvori.com |
| Delivery, Contract and Monitoring inspections (signed-in roles, contract requirements, API checks, source review, schedules) | **Implemented, not on sale.** Payment is switched off; prices on the site are proposals. |
| AI assistance (requirement extraction, proposed checks, explanations, adaptive exploration, failure review) | **Implemented but switched off** in production. Every result on the site was produced without AI. |
| AI source review | **Not implemented** (a model route exists with no caller) |
| GitHub source review (deterministic) | **Implemented**, in verification, pilots only |

Full matrix: [`docs/FEATURE_STATUS.md`](docs/FEATURE_STATUS.md). Known limits: [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).

## Quick start

Requirements:
- Node.js 24 or newer;
- npm;
- `openssl` (used by one test to make a throwaway certificate);
- for browser tests, Playwright's browsers: `npx playwright install chromium firefox webkit`.

```bash
git clone https://github.com/tengvori/inspector-public.git
cd inspector-public
npm ci
npm test                      # builds all packages, then runs the whole suite (node:test)
```

**Run the application locally.** No accounts, keys or external services are needed. Without mail settings no mail is sent and new accounts are verified at once; AI and payments stay off:

```bash
WORKER=inprocess INSPECTOR_DATA=./data PORT=8750 node packages/control/dist/server.js
# open http://127.0.0.1:8750/signup
```

**Run the engine against the fictional clinic app.** This is the synthetic demonstration behind the sample report. It starts the fixture app on loopback, runs a full inspection (public pages, two signed-in roles, read-only API checks, requirements from a sample statement of work), and writes the report and evidence:

```bash
node scripts/example-report.mjs                    # version 1 (seeded defects)
EXAMPLE_VERSION=2 node scripts/example-report.mjs  # version 2 (the fixed build, for the retest comparison)
```

**Build the marketing site and its React islands:**

```bash
npm run site                                       # static site into apps/site/out (uses the committed island bundles)
cd apps/reboot && npm ci && node scripts/data.mjs \
  && npx vite build -c vite.island.config.ts && npx vite build -c vite.island-ssr.config.ts   # rebuild the islands
```

See [`docs/SETUP.md`](docs/SETUP.md) for configuration options and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the pieces fit.

## Repository layout

| Path | What |
|---|---|
| `packages/core` | Plans, scope grants, policy, verifier, report model and catalog (plans and limits) |
| `packages/worker` | Browser worker (Playwright), API checks, document parser, source review, evidence capture |
| `packages/agent` | AI-assisted planning and bounded exploration (off by default) |
| `packages/ai` | Model gateway, budgets, prompts, deterministic fallbacks |
| `packages/control` | Control plane: web app, accounts, workspaces, billing, retention, deletion ledger, monitoring |
| `fixtures/` | Fictional apps used by tests and the demonstration (booking clinic, evaluation apps) |
| `apps/site` | tengvori.com static site generator |
| `apps/reboot` | Design prototypes and the React islands used on the site |
| `scripts/` | Demonstration, QA and audit scripts |

## What was removed from this public copy

See [`docs/REDACTIONS.md`](docs/REDACTIONS.md). In short:
- production deployment scripts and server addresses;
- a real customer example;
- unpublished legal drafts;
- internal reports;
- the evaluation answer key and the sealed benchmark.

The rest of the source is here, and the tests run.
