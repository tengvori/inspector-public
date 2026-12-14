// Parser sandbox entry (no network). Reads one uploaded document from /spool/in (<id>.bin + <id>.meta.json, read-only),
// writes the parsed text or an error to /spool/out/<id>.json, then exits so the next document gets a fresh sandbox.
import { readdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, ParseError } from './parse.js';
import { parseOpenApi } from './openapi.js';

const SPOOL = process.env.TENGVORI_SPOOL ?? '/spool';
const IN = join(SPOOL, 'in'), OUT = join(SPOOL, 'out');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function once(): Promise<boolean> {
  const next = readdirSync(IN).filter((f) => /^[\w-]{16}\.bin$/.test(f)).map((f) => f.slice(0, 16)).find((id) => !existsSync(join(OUT, `${id}.json`)));
  if (!next) return false;
  let result: unknown;
  try {
    const meta = JSON.parse(readFileSync(join(IN, `${next}.meta.json`), 'utf8')) as { filename: string; purpose?: string };
    const timer = new Promise<never>((_, rej) => setTimeout(() => rej(new ParseError('Reading the document took too long.')), 60_000));
    const bytes = readFileSync(join(IN, `${next}.bin`));
    result = meta.purpose === 'api' ? { ok: true, spec: parseOpenApi(bytes, String(meta.filename)) } : { ok: true, document: await Promise.race([parseDocument(bytes, String(meta.filename)), timer]) };
  } catch (e) { result = { ok: false, error: e instanceof ParseError ? e.message : 'The document could not be read.' }; }
  writeFileSync(join(OUT, `${next}.json.tmp`), JSON.stringify(result));
  renameSync(join(OUT, `${next}.json.tmp`), join(OUT, `${next}.json`));
  return true;
}

console.log(`parser watching ${IN}`);
for (;;) {
  const did = await once().catch((e) => { console.error(new Date().toISOString(), 'parser', String(e)); return false; });
  if (did && process.env.TENGVORI_ONE_JOB === '1') process.exit(0);
  if (!did) await sleep(1000);
}
