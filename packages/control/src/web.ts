// HTTP plumbing for DNA Studio: request parsing with hard size limits, cookies, responses and security headers.
// No framework: every byte that comes in is bounded and every response gets the same headers.
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MAX_FORM_BYTES = 1024 * 1024;          // ordinary forms
export const MAX_UPLOAD_BYTES = 11 * 1024 * 1024;   // multipart uploads (requirement documents up to 10 MB + overhead)

export class HttpError extends Error {
  constructor(public status: number, message: string, public location?: string) { super(message); }
}

export interface Upload { filename: string; contentType: string; data: Buffer }
export interface Form { fields: Record<string, string[]>; files: Record<string, Upload> }

export const first = (f: Form, name: string): string => f.fields[name]?.[0] ?? '';
export const all = (f: Form, name: string): string[] => f.fields[name] ?? [];

export function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) { reject(new HttpError(413, 'The upload is too large.')); req.resume(); return; }
    const chunks: Buffer[] = []; let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'The upload is too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function addField(fields: Record<string, string[]>, k: string, v: string) {
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
  (fields[k] ??= []).push(v);
}

/** application/x-www-form-urlencoded or multipart/form-data. Anything else is refused. */
export async function parseForm(req: IncomingMessage): Promise<Form> {
  const type = String(req.headers['content-type'] || '');
  const fields: Record<string, string[]> = Object.create(null);
  const files: Record<string, Upload> = Object.create(null);
  if (type.startsWith('application/x-www-form-urlencoded')) {
    const body = await readBody(req, MAX_FORM_BYTES);
    for (const [k, v] of new URLSearchParams(body.toString('utf8'))) addField(fields, k, v);
    return { fields, files };
  }
  const m = type.match(/^multipart\/form-data;\s*boundary=(?:"([^"]{1,70})"|([^\s;]{1,70}))/i);
  if (!m) throw new HttpError(415, 'Unsupported form encoding.');
  const body = await readBody(req, MAX_UPLOAD_BYTES);
  const boundary = Buffer.from('--' + (m[1] ?? m[2]));
  let pos = body.indexOf(boundary);
  let parts = 0;
  while (pos !== -1) {
    const start = pos + boundary.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const next = body.indexOf(boundary, start);
    if (next === -1) break;
    if (++parts > 200) throw new HttpError(413, 'Too many form fields.');
    const part = body.subarray(start + 2, next - 2);               // strip CRLF after boundary and before the next one
    const sep = part.indexOf('\r\n\r\n');
    if (sep !== -1) {
      const head = part.subarray(0, sep).toString('utf8');
      const data = part.subarray(sep + 4);
      const name = head.match(/name="([^"]{1,100})"/i)?.[1];
      const filename = head.match(/filename="([^"]{0,255})"/i)?.[1];
      const ctype = head.match(/content-type:\s*([^\r\n]{1,100})/i)?.[1] ?? 'application/octet-stream';
      if (name && name !== '__proto__') {
        if (filename !== undefined) { if (filename) files[name] = { filename, contentType: ctype, data }; }
        else addField(fields, name, data.toString('utf8'));
      }
    }
    pos = next;
  }
  return { fields, files };
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const k = part.slice(0, i).trim(); if (k && !(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim()); }
  }
  return out;
}

export interface CookieOpts { secure: boolean; maxAgeSeconds?: number }
export function cookie(name: string, value: string, o: CookieOpts): string {
  return [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', o.secure ? 'Secure' : '', o.maxAgeSeconds !== undefined ? `Max-Age=${o.maxAgeSeconds}` : ''].filter(Boolean).join('; ');
}

export const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";

export function baseHeaders(secure: boolean): Record<string, string> {
  const h: Record<string, string> = {
    'content-security-policy': CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    // the app is private by nature; the public site is tengvori.com
    'x-robots-tag': 'noindex, nofollow',
  };
  if (secure) h['strict-transport-security'] = 'max-age=31536000';
  return h;
}

export interface Reply { status: number; headers: Record<string, string | string[]>; body: string | Buffer }

export const html = (body: string, status = 200): Reply => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body });
export const redirect = (to: string): Reply => ({ status: 303, headers: { location: to, 'cache-control': 'no-store' }, body: '' });
export const download = (name: string, type: string, body: string | Buffer): Reply => ({ status: 200, headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, '_')}"`, 'cache-control': 'no-store' }, body });

export function send(res: ServerResponse, r: Reply, secure: boolean, extraCookies: string[] = []) {
  const headers: Record<string, string | string[]> = { ...baseHeaders(secure), ...r.headers };
  if (extraCookies.length) headers['set-cookie'] = extraCookies;
  res.writeHead(r.status, headers);
  res.end(r.body);
}
