// English content for the public routes. Status lines describe the product as it is actually built today:
// the free website check is live, deeper checks run in early-access pilots, source review is in verification,
// live billing and production AI are switched off. Nothing here is aspirational.
import { APP } from './lib.mjs';

const CTA = [`${APP}/signup`, 'Start an inspection'];
const EX = ['/example-report/', 'See an example report', true];

export const ui = { questions: 'Questions' };

export const pages = {
  // ── product ───────────────────────────────────────────────────────────────
  product: {
    url: '/product/', trail: [['/product/', 'Product']],
    title: 'Product — Tengvori', desc: 'Every way Tengvori examines the software you commissioned: behaviour, contract requirements, source, API and monitoring.',
    eyebrow: 'Product', h1: 'Your software, examined from every angle.',
    lede: 'One inspection looks at your software the way a careful buyer would: does it do what was promised, does it hold up behind the screens, and can you prove it?',
    ctas: [CTA, EX], note: 'Free website check available now. Deeper checks run in early-access pilots.',
    viz: { kind: 'shot', file: 'app-inspection-summary.jpg', alt: 'Tengvori inspection report of a fictional clinic app: incomplete, with the issues that need attention and what remains unverified', note: 'Real Tengvori screen. The inspected app is a fictional test clinic with planted problems.' },
    sections: [
      { k: 'feat', h2: 'Five ways to look at the same delivery', p: 'Each capability has its own page with what it checks, what it needs from your developer, and where it stops.', items: [
        ['bolt', 'AI Inspector', 'Plans and runs checks on the working software, in a browser, with screenshots as evidence.'],
        ['doc', 'Contract verification', 'Turns the requirements in your contract or your own words into checks you approve first.'],
        ['code', 'Source review', 'Reads selected repositories at a pinned version to explain the implementation behind the interface.'],
        ['plug', 'API testing', 'Checks the documented API behaviour behind the important workflows, read-only on live systems.'],
        ['bell', 'Business monitoring', 'Repeats approved checks on a schedule and emails you when something that worked stops working.'],
      ] },
      { k: 'table', alt: true, h2: 'What is available today', p: 'We would rather say "not yet" than sell you something that is still being verified.', cols: ['Capability', 'Status', 'What it needs'], rows: [
        ['Website check', 'Available now, free', 'A link and a confirmation that you may test the site'],
        ['Signed-in checks', 'Early-access pilots', 'A dedicated test account per role'],
        ['Contract verification', 'Early-access pilots', 'Your contract, specification or a written list'],
        ['API testing', 'Early-access pilots', 'OpenAPI, Swagger or Postman description and a read-only key'],
        ['Source review', 'In verification', 'Read-only access to selected repositories'],
        ['Business monitoring', 'Scheduler built, plan not on sale', 'An approved inspection to repeat'],
      ], note: 'Paid plans are not on sale yet: prices shown on the pricing page are proposals.' },
      { k: 'cards', h2: 'The same promise behind every capability', items: [
        ['eye', 'Evidence, not opinions', 'Every result points at a recorded observation: a screenshot, a response, a quoted sentence.'],
        ['shield', 'Your access stays yours', 'Dedicated test accounts, read-only on live systems, revocable at any time.'],
        ['list', 'Honest coverage', 'What could not be checked is listed as not verified, never counted as a pass.'],
      ] },
    ],
    limits: [
      'An inspection covers the scope you approve; it is not a security certification and not legal advice.',
      'Nothing is submitted on a live system: requests that would change data are blocked unless you set up a test environment.',
      'A finding counts only when it reproduces. Anything that could not be confirmed is reported as inconclusive.',
    ],
    related: [['/how-it-works/', 'How it works', 'The five steps from delivery to decision.'], ['/pricing/', 'Pricing', 'What each inspection includes.'], ['/security/', 'Security', 'How access and evidence are protected.']],
    band: { h: 'Start with the free website check.', p: 'A link is enough. You will see the real report format within minutes.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Open the example report', href2: '/example-report/' },
  },

  aiInspector: {
    url: '/product/ai-inspector/', trail: [['/product/', 'Product'], ['/product/ai-inspector/', 'AI Inspector']],
    title: 'AI Inspector — Tengvori', desc: 'An inspector that reads what your software is supposed to do, plans the checks, runs them in an isolated browser and records the evidence.',
    eyebrow: 'AI Inspector', h1: 'An inspector that understands what your software is supposed to do.',
    lede: 'You describe the result you paid for. The inspector works out which steps prove it, performs them in an isolated browser and keeps a screenshot of every claim it makes.',
    ctas: [CTA, EX], note: 'AI assists with planning and explanation. It never decides that a check passed.',
    viz: { kind: 'steps', head: 'Inspection in progress', rows: [['Reading the approved requirements', 100], ['Exploring the application', 100], ['Running the planned checks', 72], ['Collecting evidence', 46]], note: 'Illustrative animation, not a live inspection.' },
    sections: [
      { k: 'tl', h2: 'How a check is built', p: 'The inspector never starts from a guess about your business. It starts from the requirement you approved.', items: [
        ['Read the requirement', 'A requirement such as "a customer can book an appointment and receives a confirmation" is split into the observable promises inside it: the booking is stored, and a confirmation is shown.'],
        ['Explore the application', 'The inspector opens the application and maps the pages, forms and roles it can reach with the access you provided.'],
        ['Plan the steps', 'It writes the steps, the expected outcome and where that expectation came from. You see the plan before anything runs.'],
        ['Observe and record', 'Each step runs in an isolated browser. Screenshots, console errors and network responses are kept as evidence.'],
        ['Decide carefully', 'A check passes only when the evidence covers every mandatory promise. Missing evidence is reported as not verified, never as a pass.'],
      ] },
      { k: 'split', alt: true, h2: 'Where the AI stops', p: 'AI helps read documents, plan steps and explain findings in plain language. The verdict comes from deterministic rules over recorded evidence.', ticks: [
        'An expected value is never copied from the element being tested.',
        'A step that produced no assertion can never end as a pass.',
        'An execution error on our side is reported as our error, not as a defect in your software.',
        'Ambiguous requirements are marked unclear for you to decide (as questions, with AI in pilots), never turned into assumptions.',
      ], viz: { kind: 'rows', head: 'Verdict rules', rows: [['Evidence covers the promise', 'ok', 'Pass'], ['Evidence missing', 'wait', 'Not verified'], ['Reproduced failure', 'bad', 'Fail'], ['Our tooling failed', 'wait', 'Tool error']] } },
      { k: 'cards', h2: 'What you get back', items: [
        ['eye', 'Reproducible steps', 'Every finding lists what was done, what was expected, what happened and the screenshot that shows it.'],
        ['repeat', 'A retest that compares', 'The same approved plan runs again on the fix, so results compare like with like.'],
        ['doc', 'A decision, not a dump', 'The report separates what is ready to accept from what needs fixing and what still needs access.'],
      ] },
      { k: 'prose', alt: true, h2: 'How accurate is it, really?', items: [
        ['We measure it, and we publish the number', 'In one run on our own held-out test set (28 scenarios, 2026-12-12, an earlier version), 22 of 23 reported defects were real and 22 of 49 planted defects were found. Precision was high; recall was not. It is not an independent benchmark.'],
        ['What that means for you', 'When the inspector reports a defect, it is almost always a real, reproducible defect with evidence attached. When it reports nothing, that is not proof the software is correct. Every report therefore lists coverage and what was not verified, and no report claims completeness.'],
        ['What we are doing about it', 'Improving recall is the open engineering gate before we sell AI inspections. Deterministic regression tests cover each known miss, and the benchmark is re-run blinded.'],
      ] },
    ],
    limits: [
      'The inspector works through a browser: it sees what a user with the access you provided can see.',
      'It does not attempt to break security, guess passwords or bypass second-factor sign-in.',
      'AI processing runs only with your workspace consent, and is currently switched off in production.',
    ],
    faq: [
      ['Does the AI decide whether my software passed?', 'No. AI plans checks and explains results. The pass or fail comes from deterministic rules applied to recorded evidence, and a check with no evidence is never a pass.'],
      ['Will it change data in my live system?', 'No. On a live system requests that would change data are blocked. Write checks need a test environment you approve.'],
      ['What happens when it does not understand a requirement?', 'It is marked unclear and shown to you: you decide what it means or leave it out. With AI assistance (in pilots) it becomes a question with understandable choices and an "I am not sure" option.'],
    ],
    related: [['/product/contract-verification/', 'Contract verification', 'Where the requirements come from.'], ['/how-it-works/', 'How it works', 'The whole flow, step by step.'], ['/security/', 'Security', 'Isolation, access and evidence.']],
    band: { h: 'See what an inspection reveals.', p: 'The example report shows the real format, including what was not verified.', cta: 'Open the example report', href: '/example-report/', cta2: 'Start an inspection', href2: `${APP}/signup` },
  },

  contractVerification: {
    url: '/product/contract-verification/', trail: [['/product/', 'Product'], ['/product/contract-verification/', 'Contract verification']],
    title: 'Contract verification — Tengvori', desc: 'Turn the requirements in your contract, specification or own words into checks you approve, each with the sentence it came from.',
    eyebrow: 'Contract verification', h1: 'Turn your requirements into verifiable checks.',
    lede: 'Upload the contract, the specification, or simply write what you were promised. Each requirement becomes a check you approve, carrying the sentence it came from.',
    ctas: [CTA, ['/how-it-works/', 'See the flow', true]], note: 'Early-access pilots. We never decide whether a contract was breached.',
    viz: { kind: 'rows', head: 'Requirements found in your document', rows: [['Customers can book online', 'ok', 'Approved'], ['Confirmation email is sent', 'wait', 'Needs your answer'], ['Admin can cancel a booking', 'ok', 'Approved'], ['"Fast and modern design"', 'bad', 'Not testable']], note: 'Each requirement keeps the quoted sentence and page it came from.' },
    sections: [
      { k: 'feat', h2: 'From a document to something you can check', items: [
        ['doc', 'Quoted, not paraphrased', 'Each requirement shows the sentence and page it was extracted from, so you can see it was not invented.'],
        ['check', 'You approve every one', 'Nothing is checked until you accept the requirement list. Edit, remove or add in your own words.'],
        ['user', 'Unclear is marked, not guessed', 'A requirement that cannot be observed — "modern design", "fast" — is marked unclear for you to decide, not quietly turned into a weak test.'],
        ['repeat', 'Versioned criteria', 'Approved criteria are versioned with their provenance, so a retest compares against the same promises.'],
      ] },
      { k: 'tl', alt: true, h2: 'What happens to each requirement', items: [
        ['Extracted', 'Text is read from a PDF, Word file or your own typed list. Document text is processed with AI only if your workspace consented.'],
        ['Classified', 'Every sentence is accounted for: requirements, possible requirements without "must", unclear wording, definitions and contract terms, each listed with the reason.'],
        ['Clarified', 'Where a promise has more than one reasonable reading, you get a short question with real options.'],
        ['Approved', 'Your approved list becomes the scope. The plan you see before the run names each check and its source.'],
        ['Reported', 'Each requirement appears in the report as verified, failed, or not verified with the reason.'],
      ] },
    ],
    limits: [
      'We check requirements against the working software. We do not give a legal opinion and never state that a contract was breached.',
      'Requirements that cannot be observed in the product are reported as not testable, not as failures.',
      'Document text is sent to an AI provider only with your workspace consent; test credentials and API keys never are.',
    ],
    related: [['/product/ai-inspector/', 'AI Inspector', 'How the approved checks are run.'], ['/example-report/', 'Example report', 'How requirements appear in a report.'], ['/privacy/', 'Privacy', 'What happens to your documents.']],
    band: { h: 'Bring the contract you signed.', p: 'We will show you which promises can be verified before you pay for anything.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Ask about a pilot', href2: '/contact/' },
  },

  sourceReview: {
    url: '/product/source-review/', trail: [['/product/', 'Product'], ['/product/source-review/', 'Source review']],
    title: 'Source review — Tengvori', desc: 'Read-only review of selected repositories at a pinned version: what the implementation does, and which risks it carries.',
    eyebrow: 'Source review', h1: 'Understand the implementation behind the interface.',
    lede: 'The screens can look finished while the code behind them is not. With read-only access to the repositories you choose, an inspection can explain what is actually implemented.',
    ctas: [['/contact/', 'Ask about the pilot'], EX], note: 'In verification: the read-only GitHub App is registered and tested on our own fixture repository.',
    viz: { kind: 'rows', head: 'Repository access', rows: [['Selected repositories only', 'ok', 'Read-only'], ['Pinned to one commit', 'ok', 'Fixed'], ['Write access', 'bad', 'Never'], ['Secrets in the repository', 'wait', 'Masked']], note: 'Access is granted by the repository owner and can be revoked at any time.' },
    sections: [
      { k: 'cards', h2: 'What source access adds', items: [
        ['code', 'Shows unfinished work', 'Unfinished-work markers, placeholder code, shipped mock data and hard-coded business values are listed with file and line, so you know what to ask your developer.'],
        ['shield', 'Finds what a browser cannot see', 'Committed secrets, hard-coded passwords and silently swallowed errors do not show up on screen; they are listed with file and line. Authorisation logic in the code is not analysed.'],
        ['list', 'Scoped and pinned', 'The review is pinned to one commit, so findings refer to an exact version your developer can reproduce.'],
      ] },
      { k: 'ticks', alt: true, h2: 'How access is kept narrow', items: [
        'Only the repositories the owner selects, never the whole account.',
        'Read-only: nothing is pushed, no issues or pull requests are created.',
        'Sign-in with GitHub is a separate thing and never grants repository access.',
        'Access is revoked by the owner from GitHub at any time, with no effect on existing reports.',
      ] },
    ],
    limits: [
      'Source review is in verification. It is not sold yet and is offered only inside a pilot.',
      'A review covers the repositories and version you authorise; it is not a full security audit.',
      'We read code to explain behaviour. We do not modify, deploy or publish any part of it.',
    ],
    related: [['/developers/', 'Developer access', 'What your developer is asked for.'], ['/security/', 'Security', 'Isolation and data handling.'], ['/docs/github/', 'GitHub documentation', 'How the read-only app is installed.']],
    band: { h: 'Pilots are open for source review.', p: 'Tell us about your delivery and we will say honestly whether we can help yet.', cta: 'Ask about the pilot', href: '/contact/', cta2: 'See the example report', href2: '/example-report/' },
  },

  apiTesting: {
    url: '/product/api-testing/', trail: [['/product/', 'Product'], ['/product/api-testing/', 'API testing']],
    title: 'API testing — Tengvori', desc: 'Check the documented API behaviour behind your most important workflows, read-only on live systems.',
    eyebrow: 'API testing', h1: 'Verify the behavior behind every important workflow.',
    lede: 'A page can render perfectly while the service behind it returns the wrong thing. Import the API description your developer wrote and we check what it actually answers.',
    ctas: [CTA, ['/docs/api/', 'API description', true]], note: 'Early-access pilots. OpenAPI, Swagger and Postman collections are supported.',
    viz: { kind: 'rows', head: 'API checks', rows: [['GET /appointments — schema', 'ok', 'Matches'], ['GET /appointments/1 — price', 'bad', 'Differs from contract'], ['GET /patients — pagination', 'wait', 'No test data'], ['DELETE /appointments', 'wait', 'Blocked: live system']], note: 'Illustrative. Requests that change data are blocked on live systems.' },
    sections: [
      { k: 'feat', h2: 'What is checked', items: [
        ['plug', 'The description versus reality', 'For documented GET operations, status codes and response shapes are compared with the OpenAPI, Swagger or Postman file, and the business values you approve (prices, dates, statuses) with your requirements.'],
        ['key', 'Authorisation', 'Endpoints that should require a signed-in role are called without one, to see whether they refuse.'],
        ['shield', 'Safety first', 'On a live system only safe, read-only requests run. Anything that would change data is blocked and reported as not verified.'],
        ['doc', 'Evidence you can forward', 'Each finding names the request, the status or value received, and what the description or your requirement expected.'],
      ] },
      { k: 'ticks', alt: true, h2: 'What your developer provides', items: [
        'An API description file, or a link to one: OpenAPI, Swagger or a Postman collection.',
        'A read-only API key or test token, entered on their own private page — never shown back to anyone.',
        'A test environment if you want write operations checked.',
      ] },
    ],
    limits: [
      'We test the documented behaviour. Requests that are not in the description are not checked.',
      'No load testing, no brute force, no attempts to break authentication.',
      'Keys are encrypted, handed only to the worker running your inspection, and deleted after 30 days or on revocation.',
    ],
    related: [['/developers/', 'Developer access', 'The private page your developer fills in.'], ['/docs/api/', 'API import', 'Supported formats and limits.'], ['/product/monitoring/', 'Monitoring', 'Repeat these checks after every update.']],
    band: { h: 'Check the service, not just the screen.', p: 'Start with the free website check and add API access when your developer is ready.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Read the docs', href2: '/docs/api/' },
  },

  monitoring: {
    url: '/product/monitoring/', trail: [['/product/', 'Product'], ['/product/monitoring/', 'Business monitoring']],
    title: 'Business monitoring — Tengvori', desc: 'Repeat approved checks on a schedule and get an email when something that worked stops working.',
    eyebrow: 'Business monitoring', h1: 'Know when something stops working.',
    lede: 'Software does not stay accepted. After every update, the same approved checks run again — so a booking form that quietly breaks on Friday does not wait until Monday.',
    ctas: [['/pricing/', 'See the plans'], EX], note: 'The scheduler is built and running for pilots. The monitoring plan is not on sale yet.',
    viz: { kind: 'rows', head: 'Weekly schedule', rows: [['Booking flow', 'ok', 'Passing 14 days'], ['Payment page', 'bad', 'Failed today'], ['Admin sign-in', 'ok', 'Passing'], ['Contact form', 'wait', 'Paused by you']], note: 'An email goes out on a new failure, not on every run.' },
    sections: [
      { k: 'cards', h2: 'Comparable, not noisy', items: [
        ['repeat', 'The same plan every time', 'Monitoring repeats an inspection you already approved, so a change in the result means a change in your software.'],
        ['bell', 'Email on a new failure', 'You are told when something that passed starts failing — not every time a run completes.'],
        ['shield', 'Our fault is never your bug', 'If our own worker, network or browser fails, the run is marked as a tool error and never reported as a defect in your software.'],
      ] },
      { k: 'ticks', alt: true, h2: 'How it behaves', items: [
        'Weekly schedules at the hour and time zone you choose: four runs a month are included, and the fifth week of a month is skipped.',
        'Runs respect your AI consent, your credits and your spending limits.',
        'Pause any monitor at any time; paused monitors never consume credits.',
        'When an entitlement expires, monitoring stops — your data and past reports stay.',
      ] },
    ],
    limits: [
      'Monitoring repeats approved checks. It is not uptime monitoring and does not replace your server alerting.',
      'A monitored system must keep its test access valid; expired credentials are reported as not verified.',
      'The monitoring plan is proposed, not on sale: nothing is charged until live billing is switched on.',
    ],
    related: [['/product/ai-inspector/', 'AI Inspector', 'How the first inspection is built.'], ['/pricing/', 'Pricing', 'Where monitoring sits in the plans.'], ['/how-it-works/', 'How it works', 'From delivery to decision.']],
    band: { h: 'Watch the workflows that pay your bills.', p: 'Run a first inspection, approve the checks, and the same plan can repeat on a schedule.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'See pricing', href2: '/pricing/' },
  },

  // ── how it works ──────────────────────────────────────────────────────────
  howItWorks: {
    url: '/how-it-works/', trail: [['/how-it-works/', 'How it works']],
    title: 'How it works — Tengvori', desc: 'Five steps from a software delivery to an informed acceptance decision, with your approval at every stage.',
    eyebrow: 'How it works', h1: 'From software delivery to an informed decision.',
    lede: 'Every step tells you what will happen before it happens, and nothing runs without your approval.',
    ctas: [CTA, EX], note: 'No coding needed for any buyer step.',
    viz: { kind: 'shot', file: 'app-plan-review.jpg', alt: 'Tengvori plan review: what will be checked, as which test role, before anything runs', note: 'Real Tengvori screen: the plan you approve before an inspection runs (fictional test clinic).' },
    sections: [
      { k: 'tl', h2: 'The five steps', items: [
        ['1. Add your software', 'Paste the address and confirm you own it or may test it. During early access we approve each website before its first inspection.'],
        ['2. Say what was promised', 'Upload the contract or specification, or write the promises in your own words. Unclear ones come back to you as short questions.'],
        ['3. Give the inspector access', 'Send your developer one private link. They add test accounts per role, the pages each role may and may not open, and the API description. No account needed for them.'],
        ['4. Approve the plan', 'You see exactly what will be checked, with which access, what will not happen and the limits. Nothing starts until you approve.'],
        ['5. Decide, then retest', 'The report separates verified, failed and not verified. Send the action list to your developer, then re-run the same checks on the fix.'],
      ] },
      { k: 'split', alt: true, h2: 'What you approve, you control', p: 'The plan is the contract between you and the inspection: it names every check, the access it uses and the limits that apply.', ticks: [
        'You can remove any check before the run.',
        'Live systems are read-only unless you provide a test environment.',
        'Test accounts expire after 30 days and can be revoked instantly.',
        'An inspection can be stopped at any time; partial evidence is kept and labelled.',
      ], viz: { kind: 'rows', head: 'Plan preview', rows: [['Public pages (14)', 'ok', 'Will run'], ['Signed-in: patient role', 'ok', 'Will run'], ['Payments', 'bad', 'Excluded by you'], ['Write operations', 'wait', 'Blocked: live']] } },
      { k: 'cards', h2: 'What you get at the end', items: [
        ['doc', 'A report you can forward', 'Reproducible steps, expected versus observed, evidence and a suggested fix for each finding.'],
        ['eye', 'A coverage statement', 'What was checked, what could not be, and why — in plain language.'],
        ['repeat', 'A retest', 'The same approved plan, run again on the fix, so you can see what changed.'],
      ] },
    ],
    faq: [
      ['How long does an inspection take?', 'A free website check is usually minutes. A signed-in or contract inspection depends on how many checks you approve and how fast test access is provided.'],
      ['Do I need to involve my developer?', 'Only for deeper checks. The free website check needs nothing from them. For signed-in, API or source checks they fill in one private page.'],
      ['What if my developer refuses to give access?', 'The inspection still runs on what is reachable, and the report marks the rest as not verified. Missing access is never reported as a pass.'],
    ],
    related: [['/product/', 'Product', 'Every capability in detail.'], ['/pricing/', 'Pricing', 'What each inspection includes.'], ['/developers/', 'Developer access', 'The page your developer sees.']],
    band: { h: 'Your first inspection takes a link.', p: 'Start with the free website check and add deeper access when you are ready.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'See an example report', href2: '/example-report/' },
  },

  // ── solutions ─────────────────────────────────────────────────────────────
  solutions: {
    url: '/solutions/', trail: [['/solutions/', 'Solutions']],
    title: 'Solutions — Tengvori', desc: 'Tengvori for business owners, startups accepting an outsourced build, and buyers comparing what was sold with what runs.',
    eyebrow: 'Solutions', h1: 'Evidence for the person who pays the invoice.',
    lede: 'The same inspection answers a different question depending on who is asking. Pick the situation closest to yours.',
    ctas: [CTA, EX],
    viz: { kind: 'rows', head: 'Who asks for a report', rows: [['Owner accepting a delivery', 'ok', 'Most common'], ['Startup accepting an agency build', 'ok', 'Common'], ['Buyer comparing vendors', 'wait', 'Pilot'], ['Developer proving quality', 'ok', 'Supported']] },
    sections: [
      { k: 'feat', h2: 'Three situations we built for', items: [
        ['user', 'Business owners', 'You paid for a website or an app and need to know whether it does what you asked before the final payment.'],
        ['bolt', 'Startups', 'An agency or a freelancer built your product. You need an acceptance record your investors and your next developer can read.'],
        ['scale', 'Software buyers', 'You were shown a demo. You want to know whether the running system matches the promises in the proposal.'],
        ['code', 'And the developers themselves', 'Some developers run an inspection on their own delivery first, and hand the buyer a clean report.'],
      ] },
    ],
    related: [['/solutions/business-owners/', 'Business owners', 'Accept a delivery with evidence.'], ['/solutions/startups/', 'Startups', 'Accept an outsourced build.'], ['/solutions/software-buyers/', 'Software buyers', 'Compare the promise with the product.']],
    band: { h: 'Not sure which fits?', p: 'Describe the delivery in two sentences and we will tell you honestly what can be verified today.', cta: 'Contact us', href: '/contact/', cta2: 'Start an inspection', href2: `${APP}/signup` },
  },

  solBusiness: {
    url: '/solutions/business-owners/', trail: [['/solutions/', 'Solutions'], ['/solutions/business-owners/', 'Business owners']],
    title: 'For business owners — Tengvori', desc: 'You paid for software. Before the final payment, see which promises were kept and which still need evidence.',
    eyebrow: 'Business owners', h1: 'Before the final payment, know what works.',
    lede: 'You commissioned a website or an app. You cannot read the code, and you should not have to take anyone’s word for it.',
    ctas: [CTA, EX], note: 'No technical knowledge needed. The report is written for you, not for programmers.',
    viz: { kind: 'rows', head: 'Acceptance checklist', rows: [['Customers can book online', 'ok', 'Verified'], ['Confirmation is shown', 'bad', 'Failed'], ['Staff can cancel', 'ok', 'Verified'], ['Payments', 'wait', 'Not verified']], note: 'Illustrative example, not a real inspection.' },
    sections: [
      { k: 'cards', h2: 'The three questions you actually have', items: [
        ['check', 'Did I get what I paid for?', 'Each promise from your contract appears as verified, failed or not verified — with evidence.'],
        ['send', 'What do I tell my developer?', 'Findings come with reproducible steps, so the conversation is about facts rather than impressions.'],
        ['repeat', 'Is it fixed now?', 'A retest runs the same approved checks on the update and shows what changed.'],
      ] },
      { k: 'tl', alt: true, h2: 'A typical week', items: [
        ['Monday — the delivery arrives', 'You add the address, upload the contract and confirm you may test the site.'],
        ['Tuesday — access is set up', 'Your developer fills in one private page with test accounts. You approve the plan.'],
        ['Wednesday — the report', 'You read what works, what failed and what could not be checked. You forward the action list.'],
        ['The following week — the retest', 'The same checks run again on the fix. The difference is the evidence you needed.'],
      ] },
    ],
    limits: [
      'A report covers the checks performed within the approved scope — it is not a guarantee that the software is defect-free.',
      'Deeper checks need test access from your developer; without it, those parts are reported as not verified.',
      'We do not decide whether your contract was breached. You decide acceptance.',
    ],
    related: [['/how-it-works/', 'How it works', 'The five steps.'], ['/example-report/', 'Example report', 'Exactly what you receive.'], ['/pricing/', 'Pricing', 'What an inspection costs.']],
    band: { h: 'Accept the work with evidence in hand.', p: 'The website check is free; deeper inspections open in pilots.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Ask about a pilot', href2: '/contact/' },
  },

  solStartups: {
    url: '/solutions/startups/', trail: [['/solutions/', 'Solutions'], ['/solutions/startups/', 'Startups']],
    title: 'For startups — Tengvori', desc: 'Accept an outsourced build with a record you can hand to your investors and to your next developer.',
    eyebrow: 'Startups', h1: 'Accept an outsourced build without guessing.',
    lede: 'An agency delivered your product. You need to know what is real before you pay the last invoice, hire a team, or show it to investors.',
    ctas: [CTA, ['/product/source-review/', 'See source review', true]], note: 'Source review is in verification and offered inside pilots.',
    viz: { kind: 'rows', head: 'Handover readiness', rows: [['Core flows work', 'ok', 'Verified'], ['Roles enforced', 'bad', '2 failures'], ['API matches the docs', 'wait', 'Pilot'], ['Repository review', 'wait', 'In verification']] },
    sections: [
      { k: 'feat', h2: 'What a handover should include', items: [
        ['doc', 'A verified feature list', 'Not a slide of ticks — a list where each item points at the evidence that it works.'],
        ['code', 'An honest look at the code', 'In a pilot, read-only source review explains whether the foundation supports your next six months.'],
        ['plug', 'A working API description', 'If the API does not match its documentation, your next developer pays for it.'],
        ['repeat', 'A baseline for later', 'Approved checks can be repeated after every release, so regressions are caught by machines, not customers.'],
      ] },
      { k: 'ticks', alt: true, h2: 'Useful before a funding conversation', items: [
        'An acceptance report dated before the final payment.',
        'A coverage statement that says plainly what was not verified.',
        'A retest that shows the agency fixed what it promised to fix.',
      ] },
    ],
    limits: [
      'Inspections are not a due-diligence audit and not a security certification.',
      'Source review and API checks require access the current owner can authorise.',
      'Paid plans are not on sale yet; pilots are arranged by email.',
    ],
    related: [['/product/source-review/', 'Source review', 'Read-only, pinned to one version.'], ['/product/api-testing/', 'API testing', 'Does the API match its docs?'], ['/security/', 'Security', 'How access is contained.']],
    band: { h: 'Take over your product with evidence.', p: 'Tell us what was delivered and we will say what can be verified today.', cta: 'Ask about a pilot', href: '/contact/', cta2: 'Start an inspection', href2: `${APP}/signup` },
  },

  solBuyers: {
    url: '/solutions/software-buyers/', trail: [['/solutions/', 'Solutions'], ['/solutions/software-buyers/', 'Software buyers']],
    title: 'For software buyers — Tengvori', desc: 'Compare the system you were sold with the system that actually runs, with evidence for each promise.',
    eyebrow: 'Software buyers', h1: 'Compare what you were sold with what runs.',
    lede: 'A demo is a performance. An inspection is a record: the same promises, checked on the running system, with screenshots.',
    ctas: [CTA, EX], note: 'You must own the software or be authorised in writing to test it.',
    viz: { kind: 'rows', head: 'Proposal versus product', rows: [['"Works on mobile"', 'bad', '3 layout failures'], ['"Role-based access"', 'ok', 'Verified'], ['"Automatic reminders"', 'wait', 'Not verified'], ['"Exports to Excel"', 'ok', 'Verified']], note: 'Illustrative example built from a proposal document.' },
    sections: [
      { k: 'cards', h2: 'What changes in the negotiation', items: [
        ['scale', 'The claim becomes a check', 'Each sentence in the proposal is turned into something observable — or marked as not testable.'],
        ['eye', 'The evidence travels with it', 'Screenshots and steps mean the vendor can reproduce the issue instead of disputing it.'],
        ['clock', 'Timing matters', 'An inspection dated before acceptance is worth more than a complaint after it.'],
      ] },
      { k: 'ticks', alt: true, h2: 'Authorisation comes first', items: [
        'You confirm for every project that you own the software or may test it.',
        'During early access, we approve each website before its first inspection.',
        'We refuse inspections of systems you have no authorisation to test.',
      ] },
    ],
    limits: [
      'Inspections only cover the scope you approve and the access you are entitled to grant.',
      'We never attempt to break security or access another company’s data.',
      'A report is evidence for your decision, not a legal opinion.',
    ],
    related: [['/product/contract-verification/', 'Contract verification', 'From proposal text to checks.'], ['/acceptable-use/', 'Acceptable use', 'What may be inspected.'], ['/example-report/', 'Example report', 'The format you receive.']],
    band: { h: 'Check it before you sign off.', p: 'Start with the free website check; deeper checks open in pilots.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Contact us', href2: '/contact/' },
  },
};
