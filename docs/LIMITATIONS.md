# Known limitations

**Scope of a result:**
- A report covers only the checks it lists, run in the stated environment at the stated time.
- It is not a security certification, a legal opinion or a guarantee of software quality. The acceptance decision is the buyer's.

**What stays unverified:**
- Requirements that no approved check covers stay "not checked".
- Missing features are not inferred: a feature nobody wrote down is not guessed.

**AI:**
- AI assistance is switched off in production.
- Its quality has not been independently evaluated yet; the evaluation answer key and the sealed benchmark are deliberately not public.

**Evidence storage:**
- Storage is not capped while an inspection is capturing.
- Storage limits are applied by the retention run (at start-up and hourly), and evidence of a purchased one-time inspection is never cut for size.
- A bounded capture policy is planned.

**Monitoring:** runs share their subscription's storage, so above 1000 MB the oldest runs lose their evidence before their 90 days are up. The latest run is always kept.

**Signed-in checks:** they run in production only on approved targets (synthetic or owner-approved) until the isolation review is complete.

**Not yet verified:** real iPhone/Safari behaviour and a manual screen-reader pass of the web application.
