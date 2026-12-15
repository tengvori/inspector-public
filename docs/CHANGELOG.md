# Change log (public copy)

The detailed history stays in the private repository. Main milestones:

| Date | Milestone |
|---|---|
| 2026-12-15 | First public source export |
| 2026-12-15 | **Evidence retention:** each inspection keeps the period and storage it was bought with after its credit is used or its plan ends; included retests keep their purchased limits; read-only retention dry run for releases |
| 2026-12-15 | **Site and pricing:** value-first pricing, "See what Tengvori can detect" showcase, AI transparency section; site islands rendered at build time (CLS on phones from about 1.7 to about 0.1) |
| 2026-12-14 | Design B: new application styling and command menu; dark marketing site with interactive islands |
| 2026-12-14 | Deletion and revocation ledger that survives database restores; terms step for OAuth users |
| 2026-12-13 | Google and GitHub sign-in; team invitations; two-step verification and account recovery |
| 2026-12-12 | Inspection wizard with clarification; weekly monitoring with regression alerts; read-only GitHub App |
| 2026-12-11 | Tengvori Inspector replaces the earlier Business DNA product |
| 2026-12-15 | **Independent review fixes (phase 2.7):** retests are counted per purchased inspection or per Monitoring month, and a retest beyond them runs only as an explicit new inspection; evidence over a storage allowance is removed strictly oldest first; screenshots are bounded at capture with atomic byte reservations, and the report says which were not kept. Reproduction: `node scripts/repro-27.mjs`; tests: `packages/control/src/test/phase27-*.test.ts` |
| 2026-12-16 | **Run 3 (independent review fixes):** evidence files are replaced all-or-nothing and every evidence item that cannot be shown says why; a status label such as "Status: Booked" is no longer accepted as a confirmation (a person decides); duplicate prevention can be checked without knowing the refusal wording; contract values keep their currency and impossible dates are asked about instead of rolled over; findings get developer responses and buyer decisions with history, a side-by-side retest and a share-safe export. Reproduction: `node scripts/repro-run3.mjs`; tests: `packages/*/src/test/run3-*.test.ts` |
