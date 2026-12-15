# Feature status

**Status words:**

| Status | Meaning |
|---|---|
| **Available** | Live and usable today |
| **Implemented, off** | Code and tests exist; switched off in production |
| **In verification** | Works on test targets; offered only in pilots |
| **Not implemented** | No code path |

| Capability | Status | Notes |
|---|---|---|
| Website Check: public pages, broken files, script errors, phone/tablet layout, axe rules | Available (free) | Up to 10 pages, 5 minutes |
| Signed-in roles: who can open what | Implemented, off (paid) | Delivery 3 roles, Contract 5. Test accounts are added through a developer hand-over link. |
| Requirements from a contract or notes | Implemented (rules). The AI path is implemented, off. | Every sentence accounted for; buyer approval required; version comparison |
| Checks from approved templates (expected value, page available, …) | Implemented | No AI needed |
| API checks from an OpenAPI description | Implemented, off (paid) | Read-only; status, schema, approved business values |
| GitHub source review (deterministic) | In verification | Read-only GitHub App, pinned commit, plan file and size limits |
| AI source review | Not implemented | — |
| Retests: same plan or latest approvals | Implemented | Included retests keep the purchased limits |
| Monitoring: weekly schedule, regression and recovery alerts | Implemented, off (paid) | 4 runs a month; daily schedule refused for paid plans |
| AI: extract, plan, adaptive, review, explain | Implemented, off | Each needs the switch, workspace consent and budget |
| Payments (credits, subscriptions, refunds via provider webhooks) | Implemented, off | Checkout disabled; prices are proposals |
| Deletion and revocation ledger | Available | Re-applies deletions after a database restore |
| Evidence retention by purchased product | Available | 30 / 90 / 180 / 90 days; read-only dry run before releases |

## Limits per inspection

From `packages/core/src/catalog.ts`; enforced in code and covered by tests.

| | Website Check | Delivery | Contract | Monitoring |
|---|---|---|---|---|
| Pages | 10 | 50 | 100 | 50 |
| Browser time | 5 min | 30 min | 60 min | 30 min per run (120 a month) |
| Test-account roles | — | 3 | 5 | 3 |
| API checks | — | 20 | 60 | 30 |
| Contract documents / pages read per document | preview 1 / 20 | 1 / 20 | 3 / 80 | 1 / 20 |
| Retests included | — | 2 per inspection | 3 per inspection | 8 per month |
| Evidence kept | 30 days, 25 MB shared | 90 days, 200 MB | 180 days, 500 MB | 90 days, 1000 MB per subscription |
