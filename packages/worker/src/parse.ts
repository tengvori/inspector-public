// Requirements document parser. Runs in its own sandbox without network (parse-main.ts); also importable for tests.
// The file type comes from the content, not the name; PDF scripting, XFA and font loading are off; DOCX is read with a
// minimal zip reader that refuses archive bombs, macro-enabled documents and anything but the main document part.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import type { ParsedDocument } from '@tengvori/core';

export const PARSE_LIMITS = { maxBytes: 10 * 1024 * 1024, maxTextBytes: 2 * 1024 * 1024, maxPages: 80, maxChars: 400_000, maxXmlBytes: 20 * 1024 * 1024, maxZipEntries: 2000, maxRatio: 200 };
export class ParseError extends Error {}

type Kind = ParsedDocument['kind'];
export function detectKind(buf: Buffer, filename: string): Kind {
  const ext = (filename.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1]) ?? '';
  let kind: Kind;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') kind = 'pdf';
  else if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) kind = 'docx';
  else if (buf.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') throw new ParseError('Old Word files (.doc) and password-protected documents are not supported. Save it as .docx or PDF.');
  else kind = 'text';
  const expected: Record<Kind, string[]> = { pdf: ['pdf'], docx: ['docx'], text: ['txt', 'md', 'text'] };
  if (!expected[kind].includes(ext)) throw new ParseError(`The file content does not match its name (.${ext || '?'}). Upload a PDF, DOCX or plain-text file.`);
  return kind;
}

export async function parseDocument(buf: Buffer, filename: string): Promise<ParsedDocument> {
  if (buf.length === 0) throw new ParseError('The file is empty.');
  if (buf.length > PARSE_LIMITS.maxBytes) throw new ParseError('The file is larger than 10 MB.');
  const kind = detectKind(buf, filename);
  const base = { sha256: createHash('sha256').update(buf).digest('hex'), filename: filename.slice(0, 200), kind };
  let r: { blocks: ParsedDocument['blocks']; pages: number | null; truncated: boolean };
  try { r = kind === 'pdf' ? await parsePdf(buf) : kind === 'docx' ? parseDocx(buf) : parseText(buf); }
  catch (e) { if (e instanceof RangeError) throw new ParseError('The file is damaged.'); throw e; }
  let chars = 0; const blocks: ParsedDocument['blocks'] = []; let truncated = r.truncated;
  for (const b of r.blocks) { if (chars + b.text.length > PARSE_LIMITS.maxChars) { truncated = true; break; } chars += b.text.length; blocks.push(b); }
  if (!blocks.length) throw new ParseError(kind === 'pdf' ? 'No text was found. Scanned PDFs (images of pages) are not supported yet.' : 'No text was found in the document.');
  return { ...base, pages: r.pages, truncated, blocks };
}

// ── sections: numbered headings ("2.1 Booking"), markdown headings, short ALL-CAPS lines ──
const HEADING = /^(?:#{1,4}\s+(.{2,80})|(\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+[^\s].{1,78})|([A-ZА-ЯЁӨҮ][A-ZА-ЯЁӨҮ0-9 ,&/-]{3,60}))$/u;
function toBlocks(lines: string[], page?: number, start?: string): { blocks: ParsedDocument['blocks']; section: string | undefined } {
  const blocks: ParsedDocument['blocks'] = []; let section = start; let para: string[] = [];
  const flush = () => { const t = para.join(' ').replace(/\s+/g, ' ').trim(); if (t) blocks.push({ text: t, ...(page !== undefined ? { page } : {}), ...(section ? { section } : {}) }); para = []; };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const m = line.length <= 80 ? line.match(HEADING) : null;
    if (m) { flush(); section = (m[1] ?? m[2] ?? m[3] ?? line).trim().slice(0, 80); continue; }
    if (/^([-*•·▪◦]|\d{1,2}[.)]|[a-zа-я][.)])\s+/u.test(line)) flush();   // list items are separate statements
    para.push(line);
  }
  flush();
  return { blocks, section };
}

function parseText(buf: Buffer) {
  if (buf.length > PARSE_LIMITS.maxTextBytes) throw new ParseError('Plain-text files can be at most 2 MB.');
  if (buf.includes(0)) throw new ParseError('This does not look like a text file.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new ParseError('Text files must be UTF-8 encoded.'); }
  return { blocks: toBlocks(text.replace(/^﻿/, '').split(/\r?\n/)).blocks, pages: null, truncated: false };
}

async function parsePdf(buf: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // pdf.js 6 has no eval path and never runs document JavaScript; XFA forms and font loading are off as well
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: false, verbosity: 0, useWorkerFetch: false, isOffscreenCanvasSupported: false });
  let doc;
  try { doc = await task.promise; }
  catch (e) { await task.destroy(); throw new ParseError(/password/i.test(String((e as Error).message)) ? 'Password-protected PDFs are not supported.' : 'The PDF could not be read.'); }
  const pages = doc.numPages, n = Math.min(pages, PARSE_LIMITS.maxPages);
  const blocks: ParsedDocument['blocks'] = []; let section: string | undefined;
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const lines: string[] = []; let cur = '';
    for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) { cur += it.str ?? ''; if (it.hasEOL) { lines.push(cur); cur = ''; } }
    if (cur) lines.push(cur);
    const r = toBlocks(lines, i, section); blocks.push(...r.blocks); section = r.section;
    page.cleanup();
  }
  await task.destroy();
  return { blocks, pages, truncated: pages > n };
}

// ── DOCX: zip central directory → word/document.xml only ──
interface Entry { name: string; method: number; csize: number; usize: number; offset: number }
function zipEntries(buf: Buffer): Entry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ParseError('The DOCX file is damaged.');
  const count = buf.readUInt16LE(eocd + 10), cdOffset = buf.readUInt32LE(eocd + 16);
  if (count > PARSE_LIMITS.maxZipEntries) throw new ParseError('The DOCX file has too many parts.');
  const out: Entry[] = []; let p = cdOffset; let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ParseError('The DOCX file is damaged.');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    total += usize;
    if (total > 100 * 1024 * 1024 || (csize > 0 && usize / csize > PARSE_LIMITS.maxRatio && usize > 1024 * 1024)) throw new ParseError('The DOCX file expands to an unsafe size.');
    out.push({ name, method, csize, usize, offset });
    p += 46 + nlen + elen + clen;
  }
  return out;
}
function readEntry(buf: Buffer, e: Entry, max: number): Buffer {
  if (e.usize > max) throw new ParseError('The document is too large.');
  if (buf.readUInt32LE(e.offset) !== 0x04034b50) throw new ParseError('The DOCX file is damaged.');
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const data = buf.subarray(start, start + e.csize);
  if (e.method === 0) return Buffer.from(data);
  if (e.method !== 8) throw new ParseError('The DOCX file uses an unsupported compression.');
  try { return inflateRawSync(data, { maxOutputLength: max }); } catch { throw new ParseError('The document is too large or damaged.'); }
}
const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d) % 0x110000)).replace(/&#x([0-9a-f]+);/gi, (_, x: string) => String.fromCodePoint(parseInt(x, 16) % 0x110000)).replace(/&amp;/g, '&');
function parseDocx(buf: Buffer) {
  const entries = zipEntries(buf);
  const ct = entries.find((e) => e.name === '[Content_Types].xml');
  if (!ct) throw new ParseError('This is not a Word document.');
  const types = readEntry(buf, ct, 1024 * 1024).toString('utf8');
  if (/macroEnabled|vbaProject/i.test(types) || entries.some((e) => /vbaProject\.bin$/i.test(e.name))) throw new ParseError('Macro-enabled documents are not accepted. Save it as a normal .docx.');
  if (!/wordprocessingml\.document\.main\+xml/.test(types)) throw new ParseError('This is not a Word document.');
  const main = entries.find((e) => e.name === 'word/document.xml');
  if (!main) throw new ParseError('The Word document has no text part.');
  const xml = readEntry(buf, main, PARSE_LIMITS.maxXmlBytes).toString('utf8');
  const blocks: ParsedDocument['blocks'] = []; let section: string | undefined;
  for (const m of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const p = m[0];
    const style = p.match(/<w:pStyle w:val="([^"]{1,40})"/)?.[1] ?? '';
    const text = unxml(p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<[^>]+>/g, (_, t: string | undefined) => t ?? '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (/^(Heading\d|Title|Гарчиг)/i.test(style) && text.length <= 120) { section = text.slice(0, 80); continue; }
    blocks.push({ text, ...(section ? { section } : {}) });
  }
  return { blocks, pages: null, truncated: false };
}
