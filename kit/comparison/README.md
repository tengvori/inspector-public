# Comparison kit: the same contract, the same two builds, the same rubric

This kit compares ways of deciding whether to accept a commissioned web application. Every compared path gets the same inputs:
- the same fictional contract;
- the same defective build (version 1) and corrected build (version 2);
- the same tasks, time limits and roles.

Results are scored against one answer key. It measures matched tasks only. Untested comparisons are recorded as `UNKNOWN`, and documentation is never presented as a hands-on result.

## What is in it

| File | What it is |
|---|---|
| `contract.md` | The fictional statement of work for "Example Dental" (synthetic clinic booking site) |
| `tasks.md` | The three tasks, time limits, roles and allowed tools |
| `rubric.md` | What is counted and how: defects found, false accusations, wrong passes, retest accuracy, time, manual minutes, cost |
| `answer-key.json` | Ground truth per build. **Development set: exposed.** It is derived from the fixture source (`fixtures/booking-app/server.mjs`, `GROUND_TRUTH` plus the two API defects described there), so anyone who reads the source knows it. |
| `results-template.csv` | One row per path × task × build, to be filled in by the person running the path |
| `../../scripts/comparison/score.mjs` | Scores result rows against the answer key, with 95% Wilson intervals |

## The builds

```bash
node -e "import('@tengvori/fixture-booking-app').then(async (m) => { const a = await m.startFixture({ version: 1, port: 4101 }); const b = await m.startFixture({ version: 2, port: 4102 }); console.log(a.origin, b.origin); })"
```

Both builds listen on 127.0.0.1 only, and the synthetic accounts are in the fixture source.

## Paths compared

| Path | How it runs | Status in this repository |
|---|---|---|
| Manual checklist baseline | A person follows `tasks.md` with a browser and the contract; time is measured | Template only; **UNKNOWN** until a person runs it |
| Tengvori guided (deterministic, no AI) | The hand-prepared plan of `scripts/example-report.mjs`, run against both builds | **Measured, exposed:** `node scripts/comparison/score.mjs` scores the two published example reports |
| Tengvori AI-assisted | AI-proposed checks, approved by a person | **UNKNOWN:** AI is switched off, and no paid model call is authorised |
| Other products | Their own workflows on the same builds | **UNKNOWN:** no sign-ups, uploads or paid access. See `competitors.md` for what their public documentation says. |

## Measured so far (exposed development set; not an accuracy claim)

| Path | Build | Defects found | False accusations | Wrong passes | Healthy items verified | Not checked |
|---|---|---|---|---|---|---|
| Tengvori guided, read-only example plan (`score.mjs`) | v1 | 7 / 8 | 0 | 0 | 0 / 2 | double booking, confirmation, cancel |
| | v2 | 2 / 3 | 0 | 0 | 5 / 7 | same; retest 7 / 8 |
| Tengvori guided with templates and the synthetic write grant (`run-guided.mjs`), run 2 (`2d5724f`) | v1 | 7 / 8 | 0 | 0 | 1 / 2 | double booking, cancel |
| | v2 | 2 / 3 | 0 | **1 (critical)** | 5 / 7 | double booking, cancel; retest 7 / 8 |
| The same, run 3 (stricter confirmation, wording-free duplicate check; real browser) | v1 | **8 / 8** | 0 | 0 | 1 / 2 | cancel |
| | v2 | 2 / 3 | 0 | **0** | 6 / 7 | confirmation (undecided: a person decides), cancel; retest 8 / 8 |

**Run 3 (founder decision: stricter confirmation).** Version 2's "Status: Booked" is now a status label, not a confirmation: the check is undecided and asks a person, so the critical wrong pass is gone (it is not counted as a found defect either). Clause 2.2 now has a guided check that needs no refusal wording (`duplicate_prevention` without text = `duplicateRefused`): version 1's double booking is found and version 2's refusal is verified. **Still exposed:** the kit author wrote both the change and the fixture, so this shows the pipeline, not accuracy; fresh held-out scenarios are in the run 3 benchmark.

**What run 2 showed (kept for the record):**
1. Both booking-flow defects were missed. Double booking (clause 2.2) has no guided check: the duplicate template needs the refusal wording, and a buyer of version 1 cannot know it.
2. The wording-free confirmation check accepted version 2's "Status: Booked" as a confirmation. The fixture treats the removed "Booking confirmed" message as a regression, so this counts as a **critical wrong pass** under this key.
3. The oracle is **not tuned to this key**. Tightening it is a product decision, which must then be evaluated on a set its author has not seen.

The kit also exposed a verifier defect: a passing `confirmationShown` check was reported as "none of the checks looks for confirmation". It is fixed in `packages/core/src/promises.ts`, with a test.

## Rules

- **Label every result** as `exposed` (the author knows the answers), `replayed`, `scripted`, `real-model` or `held-out`. Exposed and replayed results show that the pipeline works. They never prove accuracy.
- **Independent evidence** needs a fixture and an answer key written by someone else, frozen before any run, with the code, models, prompts, budgets, seeds and scoring frozen too. This kit's fixture cannot be that, because its answers are in the public source.
- **Count everything:** setup, reviewer and support minutes. Unsupported tasks are recorded separately; never as zero.
- **Claim superiority only for measured, matched tasks.** The proposed stretch goal is at least 30% less buyer time, with equal or better correctness and evidence quality. It has not been measured.
