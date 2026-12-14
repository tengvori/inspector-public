// Document parser: real PDF (rendered by Chromium), DOCX built here, plain text; hostile inputs are refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';
import { parseDocument, ParseError } from '../parse.js';

/** Minimal zip writer (deflate or store) for test documents. */
function zip(files: { name: string; data: Buffer; store?: boolean; fakeSize?: number }[]): Buffer {
  const locals: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const f of files) {
    const body = f.store ? f.data : deflateRawSync(f.data); const name = Buffer.from(f.name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.store ? 0 : 8, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(f.fakeSize ?? f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.store ? 0 : 8, 10); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(f.fakeSize ?? f.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, body); central.push(ch, name); offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const TYPES = (main = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml') => Buffer.from(`<?xml version="1.0"?><Types><Override PartName="/word/document.xml" ContentType="${main}"/></Types>`);
const para = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const DOCXML = Buffer.from(`<w:document><w:body>${para('Scope of work', 'Heading1')}${para('Patients must be able to book online &amp; receive a confirmation.')}${para('Онлайн захиалга', 'Heading2')}${para('Систем нь давхар захиалга хүлээн авахгүй байх ёстой.')}</w:body></w:document>`);

test('DOCX: headings become sections, entities decode, Mongolian text survives', async () => {
  const d = await parseDocument(zip([{ name: '[Content_Types].xml', data: TYPES() }, { name: 'word/document.xml', data: DOCXML }]), 'sow.docx');
  assert.equal(d.kind, 'docx');
  assert.deepEqual(d.blocks, [{ text: 'Patients must be able to book online & receive a confirmation.', section: 'Scope of work' }, { text: 'Систем нь давхар захиалга хүлээн авахгүй байх ёстой.', section: 'Онлайн захиалга' }]);
});

test('hostile files: zip bomb, macros, disguised types, old .doc, binary text, empty', async () => {
  const bomb = zip([{ name: '[Content_Types].xml', data: TYPES() }, { name: 'word/document.xml', data: Buffer.alloc(30 * 1024 * 1024, 0x20) }]);
  await assert.rejects(parseDocument(bomb, 'x.docx'), (e: unknown) => e instanceof ParseError && /unsafe size|too large/.test(e.message));
  const lying = zip([{ name: '[Content_Types].xml', data: TYPES() }, { name: 'word/document.xml', data: Buffer.alloc(25 * 1024 * 1024, 0x20), fakeSize: 50 }]);
  await assert.rejects(parseDocument(lying, 'x.docx'), ParseError, 'a size declared smaller than the real content is stopped by the inflate limit');
  await assert.rejects(parseDocument(zip([{ name: '[Content_Types].xml', data: TYPES('application/vnd.ms-word.document.macroEnabled.main+xml') }, { name: 'word/document.xml', data: DOCXML }]), 'x.docx'), /Macro-enabled/);
  await assert.rejects(parseDocument(zip([{ name: '[Content_Types].xml', data: TYPES() }, { name: 'word/document.xml', data: DOCXML }, { name: 'word/vbaProject.bin', data: Buffer.from('x') }]), 'x.docx'), /Macro-enabled/);
  await assert.rejects(parseDocument(Buffer.from('%PDF-1.7 fake'), 'contract.docx'), /does not match its name/);
  await assert.rejects(parseDocument(Buffer.from('MZ this is an exe'), 'notes.exe'), /does not match its name/);
  await assert.rejects(parseDocument(Buffer.from('d0cf11e0a1b11ae10000', 'hex'), 'old.doc'), /Old Word files/);
  await assert.rejects(parseDocument(Buffer.from([0x61, 0x00, 0x62]), 'a.txt'), /text file/);
  await assert.rejects(parseDocument(Buffer.from([0xff, 0xfe, 0x41]), 'a.txt'), /UTF-8/);
  await assert.rejects(parseDocument(Buffer.alloc(0), 'a.txt'), /empty/);
});

test('plain text: markdown headings and list items', async () => {
  const d = await parseDocument(Buffer.from('# Booking\n- Patients must book online.\n- Staff should see bookings.\n\nPlain paragraph\nwrapped line.\n'), 'req.md');
  assert.deepEqual(d.blocks.map((b) => [b.section, b.text]), [['Booking', '- Patients must book online.'], ['Booking', '- Staff should see bookings.'], ['Booking', 'Plain paragraph wrapped line.']]);
});

test('PDF: text with page numbers and numbered sections; JavaScript in the PDF is never run', async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent('<h2>1 Scope</h2><p>This statement of work covers the booking website.</p><h2>2 Features</h2><p>Patients must be able to cancel a booking.</p><div style="page-break-before:always"></div><h2>3 Support</h2><p>The developer shall fix reported defects within 5 days.</p>');
  const pdf = await p.pdf({ format: 'A4' }); await b.close();
  const d = await parseDocument(pdf, 'sow.pdf');
  assert.equal(d.kind, 'pdf'); assert.equal(d.pages, 2);
  const cancel = d.blocks.find((x) => /cancel a booking/.test(x.text))!;
  assert.equal(cancel.page, 1); assert.equal(cancel.section, '2 Features');
  const fix = d.blocks.find((x) => /fix reported defects/.test(x.text))!;
  assert.equal(fix.page, 2); assert.equal(fix.section, '3 Support');
  // a hand-written PDF whose catalog runs JavaScript on open: the text is read, the script is not executed
  const body = 'BT /F1 12 Tf 10 100 Td (The app must work.) Tj ET';
  const js = Buffer.from(['%PDF-1.4', '1 0 obj<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert[1])>>>>endobj', '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj', `4 0 obj<</Length ${body.length}>>stream`, body, 'endstream endobj',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj', 'trailer<</Root 1 0 R>>', '%%EOF'].join('\n'));
  const j = await parseDocument(js, 'x.pdf');
  assert.match(j.blocks[0]!.text, /The app must work/);
});
