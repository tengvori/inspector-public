// What Tengvori's security observations cover, mapped to OWASP ASVS 5.0 chapters (Tengvori's own mapping, versioned; not
// an ASVS assessment or certification). Each entry says HOW something is looked at: a passive observation of visited
// pages, a static finding in the source, a check in an authorised test environment, a person's review, or not at all.
// "Nothing found" in a passive or static entry never means the area is secure.
export const SECURITY_MAP_VERSION = 'tengvori-asvs-map/1 (OWASP ASVS 5.0.0 chapters, 2026-12-13)';
export type SecurityCoverage = 'passive_observation' | 'static_source' | 'test_environment_check' | 'manual_review' | 'unsupported';
export const SECURITY_COVERAGE: { chapter: string; area: string; coverage: SecurityCoverage[]; what: string }[] = [
  { chapter: 'V1', area: 'Encoding and sanitization', coverage: ['unsupported'], what: 'No injection or output-encoding tests are run.' },
  { chapter: 'V2', area: 'Validation and business logic', coverage: ['test_environment_check'], what: 'Approved business rules (limits, refusals, calculations) are checked as requirements in a test environment.' },
  { chapter: 'V3', area: 'Web frontend security', coverage: ['passive_observation'], what: 'Response headers (Strict-Transport-Security, Content-Security-Policy, X-Content-Type-Options) are observed on visited pages; third-party script origins are listed.' },
  { chapter: 'V4', area: 'API and web service', coverage: ['test_environment_check'], what: 'Documented secured GET operations must refuse requests without a key (401/403); responses are checked against the documented schema.' },
  { chapter: 'V5', area: 'File handling', coverage: ['unsupported'], what: 'Uploads are not tested.' },
  { chapter: 'V6', area: 'Authentication', coverage: ['manual_review'], what: 'Sign-in with the provided test accounts is observed (second step and CAPTCHA are reported, never bypassed); password policy and brute-force protection are not tested.' },
  { chapter: 'V7', area: 'Session management', coverage: ['unsupported'], what: 'Session expiry, fixation and logout are not tested.' },
  { chapter: 'V8', area: 'Authorization', coverage: ['test_environment_check'], what: 'Per role: pages that must open and pages that must be refused, each failure repeated once before it is reported.' },
  { chapter: 'V9', area: 'Self-contained tokens', coverage: ['unsupported'], what: 'Not tested.' },
  { chapter: 'V10', area: 'OAuth and OIDC', coverage: ['unsupported'], what: 'Not tested in inspected software.' },
  { chapter: 'V11', area: 'Cryptography', coverage: ['unsupported'], what: 'Not tested.' },
  { chapter: 'V12', area: 'Secure communication', coverage: ['passive_observation'], what: 'HTTPS and HSTS on visited pages are observed.' },
  { chapter: 'V13', area: 'Configuration', coverage: ['static_source'], what: 'Committed secrets (location only, never the value), committed environment files, lockfiles and install scripts in the selected repositories.' },
  { chapter: 'V14', area: 'Data protection', coverage: ['manual_review'], what: 'Requires a person; read-only inspections block data-changing requests and list them.' },
  { chapter: 'V15', area: 'Secure coding and architecture', coverage: ['static_source', 'manual_review'], what: 'Presence of automated tests and setup instructions; nothing is built or run.' },
  { chapter: 'V16', area: 'Security logging and error handling', coverage: ['passive_observation'], what: 'Browser errors and failed resources on visited pages are observed.' },
  { chapter: 'V17', area: 'WebRTC', coverage: ['unsupported'], what: 'Not tested.' },
];
