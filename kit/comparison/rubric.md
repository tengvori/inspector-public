# Rubric

The answer key lists contract items (`answer-key.json`). Each item is either a **defect** or **works** in each build. A path's verdict on an item is one of:
- `defect`
- `works`
- `not_checked`
- `unsupported`

| Measure | Definition |
|---|---|
| Defects found (recall) | Defect items the path called `defect`, divided by all defect items in the build |
| False accusations | Items that work but that the path called `defect`. Precision is the share of `defect` verdicts that were real defects. |
| Wrong passes | Defect items the path called `works`. **Critical:** any wrong pass on an item marked critical. |
| Healthy verification | Working items the path called `works`. Abstaining (`not_checked`) is not credit. |
| Abstention | Items the path did not check, or could not check |
| Retest accuracy | For items that are defects in version 1, whether the version 2 verdict matches the key (fixed or still failing). New defects in version 2 count under recall for version 2. |
| Evidence | Each `defect` verdict has a reproducible piece of evidence: yes or no |
| Time to first trustworthy decision | Minutes from opening the contract to a T1 decision that the key does not contradict |
| Manual minutes | A person's hands-on time, setup included |
| Cost per verified item | Money spent, divided by the items whose verdict matches the key |

**Reporting:**
- Report numerators and denominators, with 95% Wilson intervals.
- Report results by build and by item.
- When a denominator is zero, report `UNKNOWN`.
- A small perfect sample does not prove accuracy.
