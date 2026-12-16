// Run 4 P1: best-effort masking of free text that leaves the workspace in a share report. It catches common personal and
// secret patterns (contact details, credentials, tokens, identifiers, URL parameters; English and Mongolian). It cannot
// recognise every confidential fact, so the share report is an allowlist first (free text is excluded unless the user
// includes it) and this pass is a second line, shown to the user in a preview before anything is downloaded.

export type RedactionKind = 'email' | 'phone' | 'url_parameter' | 'credential' | 'token' | 'card' | 'national_id' | 'ip' | 'identifier';
export interface Redacted { text: string; hits: Partial<Record<RedactionKind, number>> }

// order matters: specific shapes first (tokens, bearer values, URL parameters), generic number shapes last
const RULES: [RedactionKind, RegExp, string][] = [
  ['token', /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub[_]pat_[A-Za-z0-9_]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/g, '[redacted token]'],
  ['credential', /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, 'Bearer [redacted token]'],
  // query strings and fragments of addresses: their values often carry ids, tokens and contact details
  ['url_parameter', /(\bhttps?:\/\/[^\s?#"'<>]+|(?<![\w/])\/[\w./-]*)\?[^\s"'<>#]*(#[^\s"'<>]*)?/g, '$1?[redacted parameters]'],
  ['email', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[redacted email]'],
  // "password: x", "token=x", "api key x": the value after a secret's name (an already masked value is left alone)
  ['credential', /\b(pass(?:word|wd|code)?|pwd|secret|api[\s_-]?key|access[\s_-]?key|token|auth(?:orization)?|session(?:[\s_-]?id)?|cookie|private[\s_-]?key)\b(\s*(?:[:=]|is)\s*|\s+)(?!\[|Bearer\b)("[^"]{1,200}"|'[^']{1,200}'|[^\s,;]{3,200})/giu, '$1$2[redacted secret]'],
  ['credential', /(нууц\s*үг|түлхүүр|токен)(\s*[:=]?\s*)(?!\[)([^\s,;]{3,200})/giu, '$1$2[нууцалсан]'],
  // Mongolian civil registration number: two Cyrillic letters and eight digits
  ['national_id', /(?<![\p{L}\p{N}])[А-ЯЁӨҮ]{2}\s?\d{8}(?![\p{L}\p{N}])/gu, '[redacted registration number]'],
  ['card', /\b(?:\d[ -]?){12,18}\d\b/g, '[redacted card or account number]'],
  ['phone', /(?<![\w.])(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}(?![\w.])/g, '[redacted phone]'],
  ['ip', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted address]'],
  ['identifier', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{24,}\b|\b[A-Za-z0-9+/_-]{32,}={0,2}(?![\w])/gi, '[redacted identifier]'],
];

/** A phone-shaped match that is really a time, a date, a price or a short number is kept: "09:00", "2026-12-20", "50 000". */
const notPhone = (m: string) => { const d = m.replace(/\D/g, ''); return d.length < 7 || /^\d{4}-\d{2}-\d{2}$/.test(m.trim()) || /^\d{1,3}( \d{3})+$/.test(m.trim()); };
/** Payment card numbers pass the Luhn check; other long digit runs are left to the phone and identifier rules. */
const luhn = (d: string) => { if (d.length < 13 || d.length > 19) return false; let sum = 0; for (let i = 0; i < d.length; i++) { let x = Number(d[d.length - 1 - i]); if (i % 2) { x *= 2; if (x > 9) x -= 9; } sum += x; } return sum % 10 === 0; };

export function redactText(s: string): Redacted {
  let text = s; const hits: Redacted['hits'] = {};
  for (const [kind, re, to] of RULES) {
    text = text.replace(re, (...args) => {
      const m = args[0] as string;
      if (kind === 'phone' && notPhone(m)) return m;
      if (kind === 'card' && !luhn(m.replace(/\D/g, ''))) return m;
      hits[kind] = (hits[kind] ?? 0) + 1;
      return to.replace(/\$(\d)/g, (_, i: string) => { const g = args[Number(i)]; return typeof g === 'string' ? g : ''; });
    });
    re.lastIndex = 0;
  }
  return { text, hits };
}
