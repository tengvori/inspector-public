# What this public copy leaves out, and why

This repository is a clean export of the private Tengvori Inspector repository. Its history starts at the export commit, so no earlier history is published. The categories below are excluded. Everything else is the same source the production service is built from.

| Category | Excluded | Reason |
|---|---|---|
| Production deployment | `deploy/` (deploy, install, backup, monitoring, nginx scripts and unit files); only the worker `Dockerfile` is kept | Contains server addresses, paths and operational procedures |
| Real customer example | `apps/site/src/examples/<real customer>/` | A real website's records and screenshots. The site uses the synthetic example only, and the build no longer needs the private one. The code path that would publish such an example (on an explicit flag, with its data present) stays in `apps/site/build.mjs`. |
| Legal drafts | `apps/site/legal-en.mjs`, `apps/site/legal-mn.mjs` (replaced by empty stubs) | Unpublished drafts pending legal review. The published legal pages on tengvori.com are generated from the stubbed build. |
| Internal documentation | `docs/` (phase reports, audits, evidence logs, screenshots, evaluation runs) | Operational details and internal reviews. Public docs in `docs/` replace them. |
| Evaluation answer key | `fixtures/eval-apps/scenarios.mjs` | Ground truth (including a held-out split) for evaluating the AI-assisted inspection. The fictional apps themselves are included, because the tests use them. |
| Sealed benchmark | `scripts/bench/`, `scripts/eval.mjs`, `fixtures/bench-run3/` (run-3 domain suite: answers and defect lists) | Benchmark runner inputs and truth files. Publishing them would invalidate independent evaluation. |
| Scripts tied to production | `scripts/restore-verify.mjs`, `scripts/phase21-lifecycle.mjs`, `scripts/truth-audit/api-audit.mjs`, `scripts/release-kit.sh`, `scripts/public-export.sh` | Reference production paths or private files |
| Test key material | The worker's TLS test key and certificate | The https test now generates a throwaway certificate per run |
| Local build state | `*.tsbuildinfo`, `node_modules`, `dist`, `out` | Generated |

No credentials, keys, customer data, payment records or private correspondence are included. Test strings that look like keys (for example `sk_live_ABCDEF`) are fakes that check the redaction and secret-scan features.

One test reads a recorded evaluation run that includes held-out cases (`packages/core/src/test/compiler.test.ts`, "the recorded false passes"). In this copy that record is absent, so the test is reported as **skipped** with that reason. All other tests run.
| Operational rehearsals | `scripts/phase3-rehearsal/` | Backup / restore rehearsal driver with production paths and host layout (synthetic data only, but operational). |
