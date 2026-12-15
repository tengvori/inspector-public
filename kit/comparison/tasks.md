# Tasks

Every path gets the same three tasks, in this order. Time starts when the person opens the contract and ends when they write their decision. Setup counts too: accounts, tools and test data.

| Task | Build | Deliverable | Time limit |
|---|---|---|---|
| T1 Decide | Version 1 | Accept or do not accept, with the reasons | 60 min |
| T2 Defects | Version 1 | Every defect against the contract, each with evidence (a screenshot, a recorded response or reproduction steps) | Included in T1 |
| T3 Retest | Version 2 | For each T2 defect: fixed, still failing or not comparable; plus any new defect | 30 min |

**Roles available:**
- a patient account;
- a staff account;
- the API token.

All three are synthetic and listed in the fixture source.

**Not allowed:** changing the builds, reading the fixture source during the tasks, or reading `answer-key.json` before scoring.

**Record:**
- the start and end time of each task;
- manual minutes, meaning a person's hands-on time;
- anything the path could not do. Mark it as unsupported, not as passed.
