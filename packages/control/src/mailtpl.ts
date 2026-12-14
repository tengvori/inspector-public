// Branded transactional mail: one table-based HTML layout (no scripts, no web fonts, no tracking pixels) plus the
// plain-text alternative, built from the same content. Every variable is escaped here; callers pass plain strings.
// Links are passed through unchanged (auth links carry their token after "#", which never reaches a server).
import type { Mail } from './mail.js';

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** The logo is a public, versioned PNG on the website (2× for sharp rendering); the alt text carries the name. */
export const MAIL_LOGO = 'https://tengvori.com/assets/logo-light@2x.png';

export interface MailSpec {
  kind: string; to: string; subject: string;
  preheader: string;
  heading: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  /** a small facts table, e.g. baseline vs new run; values are plain text */
  facts?: [string, string][];
  /** text shown after the button, e.g. expiry and "ignore if not you" */
  note?: string;
  /** shown under the button for clients that hide buttons; defaults to the CTA URL */
  fallback?: string;
  /** extra plain-text lines appended in the text part only (e.g. a code to paste) */
  textExtra?: string[];
  footer: 'Account notification' | 'Workspace notification' | 'Security notification' | 'Operational alert';
}

export function branded(s: MailSpec): Mail {
  const facts = s.facts?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 22px;border:1px solid #E5E5EA;border-radius:8px">${s.facts.map(([k, v], i) => `<tr><td style="padding:10px 14px;font-size:14px;color:#62626E;${i ? 'border-top:1px solid #EDEDF0;' : ''}">${esc(k)}</td><td style="padding:10px 14px;font-size:14px;color:#111114;font-weight:600;text-align:right;${i ? 'border-top:1px solid #EDEDF0;' : ''}">${esc(v)}</td></tr>`).join('')}</table>` : '';
  const button = s.cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 22px"><tr><td style="border-radius:8px;background:#17171B"><a href="${esc(s.cta.url)}" style="display:inline-block;padding:13px 22px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:8px">${esc(s.cta.label)}</a></td></tr></table>` : '';
  const fallbackUrl = s.fallback ?? s.cta?.url;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(s.subject)}</title></head>
<body style="margin:0;padding:0;background:#F5F5F7;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#F5F5F7">${esc(s.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F5F7"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
<tr><td style="padding:0 4px 18px"><img src="${MAIL_LOGO}" width="156" height="40" alt="Tengvori" style="display:block;border:0;width:148px;height:39px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:bold;color:#111114"></td></tr>
<tr><td style="background:#FFFFFF;border:1px solid #E5E5EA;border-radius:14px;padding:34px 32px;font-family:Arial,Helvetica,sans-serif;color:#111114">
<h1 style="margin:0 0 16px;font-size:28px;line-height:1.2;font-weight:bold;color:#111114">${esc(s.heading)}</h1>
${s.paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#303037">${esc(p)}</p>`).join('')}
${facts}${button}
${s.note ? `<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#62626E">${esc(s.note)}</p>` : ''}
${fallbackUrl ? `<p style="margin:0;font-size:12px;line-height:1.5;color:#71717C">If the button does not work, copy this address into your browser:<br><span style="color:#17171B;word-break:break-all">${esc(fallbackUrl)}</span></p>` : ''}
</td></tr>
<tr><td style="padding:18px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#71717C">Tengvori · ${esc(s.footer)}. You receive this because of activity on your Tengvori Inspector account; it is not marketing.<br>Questions: <a href="mailto:support@tengvori.com" style="color:#62626E">support@tengvori.com</a> · Security: <a href="mailto:security@tengvori.com" style="color:#62626E">security@tengvori.com</a> · <a href="https://tengvori.com/privacy/" style="color:#62626E">Privacy</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    s.heading, '',
    ...s.paragraphs.flatMap((p) => [p, '']),
    ...(s.facts?.length ? [...s.facts.map(([k, v]) => `${k}: ${v}`), ''] : []),
    ...(s.cta ? [`${s.cta.label}:`, s.cta.url, ''] : []),
    ...(s.textExtra?.length ? [...s.textExtra, ''] : []),
    ...(s.note ? [s.note, ''] : []),
    '— Tengvori Inspector',
    `${s.footer}. Questions: support@tengvori.com · Security: security@tengvori.com`,
  ].join('\n');
  return { kind: s.kind, to: s.to, subject: s.subject, text, html };
}
