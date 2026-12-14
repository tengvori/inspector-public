// English content for pricing, security, developers, company and policy routes.
// The policy pages state current practice and say plainly that they are under legal review.
import { APP, HELLO, SECURITY } from './lib.mjs';

const CTA = [`${APP}/signup`, 'Start an inspection'];

export const pages = {
  pricing: {
    url: '/pricing/', trail: [['/pricing/', 'Pricing']],
    title: 'Pricing — Tengvori', desc: 'Choose the right inspection for your software. The website check is free; paid inspections are proposed prices while pilots run.',
    eyebrow: 'Pricing', h1: 'Choose the right inspection for your software.',
    lede: 'One free check to see the format, one-time inspections for an acceptance decision, and a monthly plan when you want the checks repeated.',
    ctas: [CTA, ['/example-report/', 'See what you get', true]], note: 'Live payment is switched off. Prices below are proposals and nothing is charged.',
    viz: { kind: 'rows', head: 'What you pay for', rows: [['Website check', 'ok', 'Free'], ['One-time inspection', 'wait', 'Proposed'], ['Monitoring plan', 'wait', 'Proposed'], ['Retests', 'ok', 'Included']], note: 'Taxes, if any, are shown separately at checkout.' },
    sections: [
      { k: 'slot', slot: 'plans' },
      { k: 'table', alt: true, h2: 'What is included', p: 'An inspection credit covers one project. Retests of the same approved plan are included.', cols: ['', 'Website check', 'One-time inspection', 'Monitoring'], rows: [
        ['Public pages', 'Yes', 'Yes', 'Yes'],
        ['Signed-in roles', 'No', 'Pilot', 'Pilot'],
        ['Contract requirements', 'No', 'Pilot', 'Pilot'],
        ['API checks', 'No', 'Pilot', 'Pilot'],
        ['Scheduled reruns', 'No', 'No', 'Weekly (4 a month)'],
        ['Evidence retention', '30 days', '90 days (Contract: 180 days)', '90 days'],
      ] },
      { k: 'cards', h2: 'How billing behaves', items: [
        ['check', 'Credits, not surprises', 'A one-time inspection is a credit you spend when you choose. Credits are consumed once, even if two inspections start at the same moment.'],
        ['repeat', 'Subscriptions are separate', 'A monitoring subscription renews monthly and can be cancelled at any time; access continues to the end of the paid period.'],
        ['shield', 'Expiry never deletes your data', 'When a plan ends, monitoring stops and reports stay. Nothing you already paid for is taken away.'],
      ] },
    ],
    faq: [
      ['Why can I not buy yet?', 'Live payment stays switched off until our launch gates pass, including an independent security review and the AI accuracy work. The merchant account and the purchase, refund and cancellation flows were tested in a sandbox on 2026-12-12.'],
      ['How do refunds work?', 'A credit can be refunded in full within 14 days if the inspection has not started, and always when a failure was our fault. See the refund policy.'],
      ['Will prices change?', 'They may, after the pilots. Prices are shown before any purchase, and a purchase is never charged without your confirmation.'],
    ],
    related: [['/product/', 'Product', 'What each inspection covers.'], ['/refund/', 'Refunds', 'When money comes back.'], ['/contact/', 'Contact', 'Ask about a pilot.']],
    band: { h: 'Start free, decide later.', p: 'The website check needs nothing but a link, and shows you the real report format.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Open the example report', href2: '/example-report/' },
  },

  security: {
    url: '/security/', trail: [['/security/', 'Security']],
    title: 'Security — Tengvori', desc: 'How inspections are isolated, how test access is protected, and what happens to your evidence.',
    eyebrow: 'Security', h1: 'Your software. Your access. Your evidence.',
    lede: 'An inspection needs access to your software. That access is narrow, encrypted, time-limited and revocable — and every inspection runs in its own sandbox.',
    ctas: [['/privacy/', 'Read the privacy notice'], ['/docs/limits/', 'Limits and errors', true]],
    viz: { kind: 'rows', head: 'Containment', rows: [['Fresh sandbox per inspection', 'ok', 'Always'], ['Private networks reachable', 'bad', 'Never'], ['Write requests on live systems', 'bad', 'Blocked'], ['Credentials shown again', 'bad', 'Never']] },
    sections: [
      { k: 'feat', h2: 'How an inspection is contained', items: [
        ['shield', 'Isolated execution', 'Each inspection runs in a fresh sandbox with its own kernel layer and limits on time, memory and network. Our own infrastructure and private address ranges are unreachable from it.'],
        ['key', 'Encrypted credentials', 'Test accounts and API keys are encrypted with a key held outside the database, handed only to the worker running your inspection, and deleted after 30 days or on revocation.'],
        ['eye', 'Evidence handling', 'Screenshots show what the page showed. Secrets are masked, and evidence is kept for the retention period of your plan, then deleted.'],
        ['user', 'Account protection', 'Password sign-in with two-step verification, Google and GitHub sign-in, session invalidation on password change, and step-up verification for administrative access.'],
      ] },
      { k: 'ticks', alt: true, h2: 'What an inspection will never do', items: [
        'Attempt to break security, guess passwords or bypass second-factor sign-in.',
        'Make real payments or send messages to your customers.',
        'Change data on a live system — write checks need a test environment you approve.',
        'Use your personal credentials: dedicated test accounts only.',
      ] },
      { k: 'cards', h2: 'Operating practice', items: [
        ['clock', 'Backups and restore', 'Encrypted backups run on a schedule, with restores tested on a separate host.'],
        ['bell', 'Monitoring', 'The service is watched from two places, including one outside its own host, with alerts to our team.'],
        ['send', 'Reporting a problem', `Security reports go to ${SECURITY}. We answer, and we tell you what we changed.`],
      ] },
    ],
    limits: [
      'An inspection report is not a security certification and does not replace a penetration test.',
      'An independent security review of the platform is an open launch requirement; it has not been completed yet.',
      'AI processing runs only with workspace consent and is currently switched off in production.',
    ],
    related: [['/privacy/', 'Privacy', 'What we store and for how long.'], ['/subprocessors/', 'Subprocessors', 'Who else touches data.'], ['/acceptable-use/', 'Acceptable use', 'What may be inspected.']],
    band: { h: 'Questions about access or data?', p: 'Ask before you sign up. We answer specifics, including what we cannot do yet.', cta: 'Contact us', href: '/contact/', cta2: 'Read the security model', href2: '/docs/limits/' },
  },

  developers: {
    url: '/developers/', trail: [['/developers/', 'Developers']],
    title: 'Developers — Tengvori', desc: 'What a developer is asked for, what Tengvori will never do to a live system, and where the technical documentation is.',
    eyebrow: 'Developers', h1: 'Everything your developer needs, on one page.',
    lede: 'The person who built the software gets one private link. No account, no sales call: test accounts, the pages each role may open, and the API description.',
    ctas: [['/docs/', 'Open the documentation'], ['/docs/test-access/', 'Test access', true]],
    viz: { kind: 'rows', head: 'Handover page', rows: [['Environment: test or live', 'ok', 'Ready'], ['Test account per role', 'ok', 'Ready'], ['Pages each role may open', 'ok', 'Ready'], ['API description', 'wait', 'Optional'], ['Repository access', 'wait', 'Pilot']] },
    sections: [
      { k: 'feat', h2: 'What we ask for, and why', items: [
        ['user', 'A test account per role', 'So role checks are real: the patient account must not open the admin page. Dedicated test accounts only — never a real customer’s login.'],
        ['list', 'The page map', 'Which pages each role may and may not open. This is what turns "it looked fine" into a verifiable statement.'],
        ['plug', 'An API description', 'OpenAPI, Swagger or a Postman collection, plus a read-only key if you want API checks.'],
        ['code', 'Repository access, optionally', 'A read-only GitHub App on selected repositories, pinned to one commit. Source review is in verification and runs only in pilots.'],
      ] },
      { k: 'ticks', alt: true, h2: 'Guarantees for the developer', items: [
        'Credentials are encrypted and never shown again — not to the buyer, not to us.',
        'On a live system, requests that would change data are blocked.',
        'Accounts expire after 30 days and can be revoked at any time.',
        'Tool errors on our side are reported as our errors, never as defects in your code.',
        'Findings include steps, expected and observed behaviour, so they are reproducible rather than arguable.',
      ] },
      { k: 'cards', h2: 'Technical documentation', items: [
        ['doc', 'Test access', 'How a project, a plan and a report fit together.'],
        ['key', 'Credentials', 'How the test accounts and API keys you provide are encrypted, limited to one inspection and expire.'],
        ['plug', 'API import and limits', 'Supported description formats, size limits and error codes.'],
      ] },
    ],
    related: [['/docs/', 'Documentation', 'The full technical reference.'], ['/product/api-testing/', 'API testing', 'What is checked against your description.'], ['/security/', 'Security', 'Isolation and credential handling.']],
    band: { h: 'Building the software, not buying it?', p: 'Run an inspection on your own delivery and hand the client a clean report.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Read the docs', href2: '/docs/' },
  },

  about: {
    url: '/about/', trail: [['/about/', 'About']],
    title: 'About — Tengvori', desc: 'Why Tengvori exists, who builds it, and how we decide what to claim.',
    eyebrow: 'Company', h1: 'Built for the side of the table with the invoice.',
    lede: 'Tengvori is an independent product from Ulaanbaatar, Mongolia, built by someone who has delivered software for clients — and seen how little evidence usually changes hands.',
    ctas: [['/contact/', 'Contact us'], ['/changelog/', 'See what shipped', true]],
    viz: { kind: 'rows', head: 'What we will not do', rows: [['Claim a feature before it works', 'bad', 'Never'], ['Hide what was not checked', 'bad', 'Never'], ['Let AI decide a verdict', 'bad', 'Never'], ['Publish measured limits', 'ok', 'Always']] },
    sections: [
      { k: 'prose', h2: 'Why this exists', items: [
        ['The gap', 'When a business commissions software, the person paying usually cannot verify what was delivered. The developer says it works. The buyer clicks around for ten minutes and signs. Everything after that is a disagreement without evidence.'],
        ['The approach', 'Tengvori turns promises into checks, runs them against the working software, and keeps a screenshot of every claim. The buyer decides acceptance; we only supply evidence and the honest boundary of what was covered.'],
        ['How we decide what to claim', 'A capability is described as available only when it runs in production for customers. Everything else says "pilot" or "in verification". When our own measurements are unflattering — such as how many planted defects the AI currently finds — we publish them.'],
      ] },
      { k: 'cards', alt: true, h2: 'Facts', items: [
        ['globe', 'Where we are', 'Ulaanbaatar, Mongolia. Inspection data is stored on our own server; encrypted backups are held off-site.'],
        ['user', 'Who builds it', 'Amarbold Bazarsuren, with Tengvori as the single product. Support and security mail reach a person, not a queue.'],
        ['clock', 'How old it is', 'The inspector shipped its first production release in December 2026 and is in early access.'],
      ] },
    ],
    related: [['/changelog/', 'Changelog', 'What shipped, and when.'], ['/contact/', 'Contact', 'Talk to us.'], ['/security/', 'Security', 'How we handle access.']],
    band: { h: 'Tell us about your delivery.', p: 'We will say honestly what can be verified today and what cannot.', cta: 'Contact us', href: '/contact/', cta2: 'Start an inspection', href2: `${APP}/signup` },
  },

  contact: {
    url: '/contact/', trail: [['/contact/', 'Contact']],
    title: 'Contact — Tengvori', desc: 'Email for pilots, support, security reports and billing questions.',
    eyebrow: 'Contact', h1: 'Talk to the people who built it.',
    lede: 'There is no call centre. Mail reaches the person who writes the software, usually within one business day.',
    ctas: [[`mailto:${HELLO}`, 'Email us'], ['/docs/', 'Read the docs', true]],
    viz: { kind: 'rows', head: 'Where to write', rows: [['Pilots and sales', 'ok', HELLO], ['Support', 'ok', HELLO], ['Security reports', 'ok', SECURITY], ['Billing', 'ok', HELLO]] },
    sections: [
      { k: 'cards', h2: 'Before you write', items: [
        ['doc', 'Have a link ready', 'The address of the software and one sentence about what was promised is enough to tell you what can be checked.'],
        ['shield', 'Security reports', `Send details to ${SECURITY}. We reply, fix, and tell you what changed.`],
        ['clock', 'Response time', 'Usually one business day; Ulaanbaatar time (UTC+8).'],
      ] },
      { k: 'ticks', alt: true, h2: 'We will tell you plainly', items: [
        'Whether your delivery can be inspected today, or only in a pilot.',
        'What your developer will be asked for.',
        'What an inspection will not cover.',
      ] },
    ],
    related: [['/pricing/', 'Pricing', 'What an inspection costs.'], ['/how-it-works/', 'How it works', 'The five steps.'], ['/security/', 'Security', 'Access and data handling.']],
    band: { h: 'Ready when you are.', p: 'Start with the free website check, or write to us about a pilot.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Email us', href2: `mailto:${HELLO}` },
  },

  changelog: {
    url: '/changelog/', trail: [['/changelog/', 'Changelog']],
    title: 'Changelog — Tengvori', desc: 'What shipped in Tengvori Inspector, in order, including the things that are still open.',
    eyebrow: 'Changelog', h1: 'What shipped, and what is still open.',
    lede: 'Dated entries for the product as it is built. Open items are listed too, because a changelog that only contains good news is marketing.',
    ctas: [['/product/', 'See the product'], ['/about/', 'About us', true]],
    viz: { kind: 'rows', head: 'Current state', rows: [['Free website check', 'ok', 'Live'], ['Google and GitHub sign-in', 'ok', 'Live'], ['Live billing', 'wait', 'Off'], ['Production AI', 'wait', 'Off']] },
    sections: [{ k: 'slot', slot: 'changelog' }],
    related: [['/product/', 'Product', 'What each capability does.'], ['/pricing/', 'Pricing', 'Plans and what they include.'], ['/contact/', 'Contact', 'Ask what is next.']],
    band: { h: 'Follow along.', p: 'New capabilities are announced here first, with their real status.', cta: 'Start an inspection', href: `${APP}/signup`, cta2: 'Contact us', href2: '/contact/' },
  },

  // ── policies ──────────────────────────────────────────────────────────────
  terms: {
    url: '/terms/', trail: [['/terms/', 'Terms']],
    title: 'Terms of service — Tengvori', desc: 'The terms that apply to inspections, accounts, authorisation, payment and liability.',
    eyebrow: 'Policies', h1: 'Terms of service.',
    lede: 'These terms describe how Tengvori Inspector is provided today. They are under legal review; material changes are announced by email and published here.',
    note: 'Operator: Amarbold Bazarsuren, Ulaanbaatar, Mongolia. Last changed 13 December 2026.',
    sections: [
      { k: 'prose', items: [
        ['1. The service', 'Tengvori Inspector checks websites and web applications against requirements you provide and produces a report with evidence. A report describes what was checked, under the stated scope, at the stated time. It is not a security certification, a legal opinion, or a statement that the software is free of defects. You decide acceptance.'],
        ['2. Your account', 'You must be 18 or older and able to bind the business you represent. Keep your sign-in secret; you are responsible for activity in your workspace. You may sign in with a password, with Google or with GitHub, and you may add two-step verification.'],
        ['3. Authorisation to inspect', 'You may add only software you own or are authorised in writing to have tested, and you confirm this for every project. Test accounts must be dedicated test accounts, not real people’s accounts. During early access we approve every website before its first inspection. We may refuse, pause or stop any inspection.'],
        ['4. What we will not do', 'We do not attempt to break security, guess passwords, bypass CAPTCHA or second-factor sign-in, make real payments, send messages to your customers, or change data on live systems. On live systems inspections are read-only, apart from signing in with the test accounts you provide.'],
        ['5. AI', 'Some features use an AI provider (Anthropic) and run only with your workspace’s consent. AI output is labelled and never decides a result. Production AI is currently switched off. See the privacy notice.'],
        ['6. Prices and payment', 'Prices are shown before purchase and nothing is charged without your confirmation. Payments are processed by Polar, which acts as merchant of record. A one-time inspection covers one project and includes the retests stated at purchase. Subscriptions renew monthly until cancelled; cancellation takes effect at the end of the paid period. Live payment is currently switched off.'],
        ['7. Refunds', 'See the refund policy.'],
        ['8. Your content', 'You keep all rights to your documents, code and reports, and you grant us only the rights needed to perform the service. Content is deleted according to the retention periods in the privacy notice.'],
        ['9. Liability', 'We are not liable for decisions you make based on a report, or for defects outside the inspection scope shown in the report. Our total liability is limited to the amount you paid in the twelve months before the claim. Nothing excludes liability that cannot be excluded by law.'],
        ['10. Suspension and termination', 'We may suspend accounts that break these terms or the acceptable use policy. You may delete your account at any time; deletion removes your workspace data according to the privacy notice.'],
        ['11. Changes', 'Material changes are announced by email at least 14 days before they apply.'],
        ['12. Law and disputes', 'These terms are governed by the law of Mongolia, with the courts of Ulaanbaatar competent for disputes, unless mandatory consumer law gives you a different forum.'],
      ] },
    ],
    related: [['/privacy/', 'Privacy', 'What we store and why.'], ['/refund/', 'Refunds', 'When money comes back.'], ['/acceptable-use/', 'Acceptable use', 'What may be inspected.']],
  },

  refund: {
    url: '/refund/', trail: [['/refund/', 'Refunds']],
    title: 'Refund policy — Tengvori', desc: 'When an inspection credit or a subscription is refunded, and how to ask.',
    eyebrow: 'Policies', h1: 'Refund policy.',
    lede: 'Short version: if we failed, you get your money back. If access was never provided, you get a retest, not a refund.',
    note: 'Under legal review. Live payment is currently switched off. Last changed 13 December 2026.',
    sections: [
      { k: 'prose', items: [
        ['Before an inspection starts', 'A purchased inspection credit is refunded in full on request within 14 days of purchase, as long as no inspection has started.'],
        ['Service fault', 'If an inspection fails because of our error, or paid scope could not be inspected for a reason we caused, we restore the credit or refund it — your choice.'],
        ['Access not provided', 'If the inspection ran but parts were blocked because test access or documents were missing, those parts are reported as not verified. That is not a refund reason; use an included retest once the access exists.'],
        ['Completed inspection', 'Once a complete report has been delivered there is no refund, except for a service fault.'],
        ['Subscriptions', 'Cancel at any time. Access continues to the end of the paid month and there are no partial-month refunds, except for service faults.'],
        ['How to ask', `Email ${HELLO} with your workspace and order. Refunds are returned through Polar to the original payment method.`],
      ] },
    ],
    related: [['/pricing/', 'Pricing', 'What each plan includes.'], ['/terms/', 'Terms', 'The full agreement.'], ['/contact/', 'Contact', 'Ask a billing question.']],
  },

  acceptableUse: {
    url: '/acceptable-use/', trail: [['/acceptable-use/', 'Acceptable use']],
    title: 'Acceptable use — Tengvori', desc: 'What may be inspected, what may never be, and how authorisation is checked.',
    eyebrow: 'Policies', h1: 'Acceptable use.',
    lede: 'An inspection tool in the wrong hands is an attack tool. These rules are not decoration: breaking them ends the account.',
    note: 'Under legal review. Last changed 13 December 2026.',
    sections: [
      { k: 'prose', items: [
        ['Only software you may test', 'You may inspect only software you own or are authorised in writing to test. We may ask for proof of that authorisation, and during early access we approve every website before its first inspection.'],
        ['Never', 'Do not use Tengvori to test software without authorisation or to collect data about other people; to supply real customers’ credentials or personal data as test accounts; to target payment, banking, medical-device, critical-infrastructure or government systems without our prior written agreement; to perform attacks, load testing or large-scale scraping; to change data on live systems; or to upload malware or content you have no right to share.'],
        ['What we do about abuse', 'We may pause or stop inspections, suspend the workspace, and inform the affected owner. Serious abuse is reported to the appropriate authorities.'],
        ['Reporting', `If you believe your software was inspected without authorisation, write to ${SECURITY} and we will act on it.`],
      ] },
    ],
    related: [['/terms/', 'Terms', 'The full agreement.'], ['/security/', 'Security', 'How inspections are contained.'], ['/contact/', 'Contact', 'Report a concern.']],
  },

  subprocessors: {
    url: '/subprocessors/', trail: [['/subprocessors/', 'Subprocessors']],
    title: 'Subprocessors — Tengvori', desc: 'Every third party that can process inspection data, what they receive and when.',
    eyebrow: 'Policies', h1: 'Who else can touch your data.',
    lede: 'Most of the time, nobody. This table lists every third party that can receive inspection data, what they receive and the condition under which it happens.',
    note: 'Current as of 13 December 2026. Changes are announced 30 days in advance.',
    sections: [
      { k: 'table', cols: ['Subprocessor', 'Purpose', 'Data', 'Location', 'When'], rows: [
        ['Tengvori server (operator-run)', 'Hosting the application, database and evidence', 'All inspection data', 'Mongolia', 'Always'],
        ['Anthropic PBC', 'AI requirement extraction and explanations', 'Document excerpts, finding text', 'USA', 'Only with workspace AI consent, while AI is switched on'],
        ['GitHub, Inc.', 'Reading repositories you connect', 'Repository contents at a pinned commit', 'USA', 'Only when you connect GitHub'],
        ['Polar Software Inc.', 'Payments as merchant of record', 'Name, email, payment data held by Polar', 'USA / EU', 'Only for purchases (live billing is off)'],
        ['Resend', 'Transactional email', 'Email address and message content', 'USA / EU', 'Account and notification email'],
        ['Off-site backup host (operator-run)', 'Encrypted backup copies', 'Encrypted database and evidence', 'Germany', 'Scheduled backups'],
      ], note: 'Test-account passwords and API keys are never sent to an AI provider.' },
    ],
    related: [['/privacy/', 'Privacy', 'What we store and for how long.'], ['/security/', 'Security', 'How data is protected.'], ['/terms/', 'Terms', 'The full agreement.']],
  },
};
