// Requirements from the buyer's documents: upload → isolated parse (no network) → extraction (AI with the buyer's
// consent, otherwise rules) → buyer review and approval → approved list used by inspection plans. Document content,
// parsed text and extracted requirements are encrypted at rest; plaintext exists only briefly in the parser spool.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREVIEW_DOCUMENTS, type AccountedSegment, type Access, type ApiSpec, type ExtractedRequirement, type Importance, type ParsedDocument, type Requirement, type WebsiteCheck } from '@tengvori/core';
import { BudgetExceeded, ProviderError, accountDocument, buyerQuestions, dependenciesOf, extractRequirements, flagsOf, revisionDiff, ruleExtract, sectionDigests, usd, type BuyerQuestion, type RevisionDiff } from '@tengvori/ai';
import { type Db, newId, now, tx } from './db.js';
import { HttpError, all, first, html, redirect, type Upload } from './web.js';
import { aiFeature } from './aiops.js';
import { currentPlan } from './billing.js';
import { atLeast } from './auth.js';
import { DOCUMENT_MODES, eraseDocument, type DocumentMode } from './retention.js';
import { button, h, page, post, when } from './views.js';
import { audit, projectOf, type Config, type Ctx, type Route } from './app.js';
import { wizardFrame, requirementsExtras } from './wizard.js';

export interface ApprovedRequirement {
  id: string; statement: string; excerpt: string; importance: Importance; method: ExtractedRequirement['method']; access: Access;
  acceptance: string[]; extractor: 'ai' | 'rule'; source: { documentId: string; document: string; page?: number; section?: string };
  /** the buyer chose a standard website check to decide this requirement */
  check?: WebsiteCheck;
  /** defined terms and sections it depends on, and what it contains (phase 1.6); offered as unclear (phase 2) */
  dependsOn?: string[]; flags?: string[]; unclear?: boolean;
}
interface DocRow { id: string; org_id: string; project_id: string; filename: string; size: number; kind: string | null; pages: number | null; truncated: number; state: string; error: string | null; ai_consent: number; extractor: string | null; model: string | null; ai_note: string | null; ai_cost_micros: number; rejected_count: number; extracted_enc: Uint8Array | null; parsed_enc: Uint8Array | null; created_at: string }
interface Extracted { requirements: ExtractedRequirement[]; rejected: { reason: string; item: string }[]; accounted?: AccountedSegment[]; definitions?: { term: string; text: string }[];
  /** phase 4.1: a digest of every numbered clause and annex (what a new version compares), and questions for the buyer */
  sections?: Record<string, string>; questions?: BuyerQuestion[] }

const API_ALLOWED = /\.(json|ya?ml)$/i;
const ALLOWED = /\.(pdf|docx|txt|md)$/i;
const LIMITS = { perProject: 5, perWorkspacePerDay: 20, maxBytes: 10 * 1024 * 1024 };
const PARSE_TIMEOUT_MS = 3 * 60_000;
const docFile = (cfg: Config, id: string) => join(cfg.dataDir, 'documents', `${id}.sealed`);
const vault = (cfg: Config) => { if (!cfg.vault) throw new HttpError(503, 'Document storage is not configured.'); return cfg.vault; };

/** Store the sealed upload, hand a plaintext copy to the parser spool (or parse here in development). */
export async function submitDocument(db: Db, cfg: Config, p: { id: string; org_id: string }, userId: string, up: Upload, consent: boolean, purpose: 'requirements' | 'api' = 'requirements'): Promise<string> {
  const name = up.filename.replace(/[^\w.\- ()А-Яа-яЁёӨөҮү]/g, '_').slice(-120);
  if (purpose === 'requirements' && !ALLOWED.test(name)) throw new HttpError(400, 'Upload a PDF, Word (.docx) or plain-text file.');
  if (purpose === 'api' && !API_ALLOWED.test(name)) throw new HttpError(400, 'Upload the API description as a .json, .yaml or .yml file.');
  if (up.data.length > LIMITS.maxBytes) throw new HttpError(413, 'The file is larger than 10 MB.');
  if ((db.prepare(`SELECT COUNT(*) n FROM documents WHERE project_id = ? AND state != 'deleted' AND purpose = ?`).get(p.id, purpose) as { n: number }).n >= LIMITS.perProject) throw new HttpError(400, `A project can hold ${LIMITS.perProject} documents during early access. Delete one first.`);
  if ((db.prepare('SELECT COUNT(*) n FROM documents WHERE org_id = ? AND created_at > ?').get(p.org_id, new Date(Date.now() - 864e5).toISOString()) as { n: number }).n >= LIMITS.perWorkspacePerDay) throw new HttpError(429, 'Too many documents today. Try again tomorrow.');
  // the plan's contract-document allowance per project (phase 1.6); without a paid plan a preview allowance, so the buyer
  // can see the coverage before buying. The buyer's own typed list is not a contract document.
  if (purpose === 'requirements' && name !== TYPED) {
    const allowed = docAllowance(db, p.org_id, p.id).documents;
    const n = (db.prepare(`SELECT COUNT(*) n FROM documents WHERE project_id = ? AND state != 'deleted' AND purpose = 'requirements' AND filename != ?`).get(p.id, TYPED) as { n: number }).n;
    if (n >= allowed) throw new HttpError(400, `Your plan reads up to ${allowed} contract document(s) per project. Delete an earlier version first, or choose a plan with more documents.`);
  }
  const id = newId();
  mkdirSync(join(cfg.dataDir, 'documents'), { recursive: true });
  writeFileSync(docFile(cfg, id), vault(cfg).seal(up.data), { mode: 0o600 });
  db.prepare(`INSERT INTO documents (id, org_id, project_id, filename, size, state, ai_consent, uploaded_by, created_at, updated_at, purpose) VALUES (?, ?, ?, ?, ?, 'parsing', ?, ?, ?, ?, ?)`).run(id, p.org_id, p.id, name, up.data.length, consent ? 1 : 0, userId, now(), now(), purpose);
  if (cfg.spoolDir) {
    mkdirSync(join(cfg.spoolDir, 'in'), { recursive: true });
    writeFileSync(join(cfg.spoolDir, 'in', `${id}.meta.json`), JSON.stringify({ filename: name, purpose }), { mode: 0o640 });
    writeFileSync(join(cfg.spoolDir, 'in', `${id}.bin`), up.data, { mode: 0o640 });
  } else {
    // development and tests only: no parser sandbox configured
    const { parseDocument, parseOpenApi, ParseError } = await import('@tengvori/worker');
    try { await parsed(db, cfg, id, purpose === 'api' ? { ok: true, spec: parseOpenApi(up.data, name) } : { ok: true, document: await parseDocument(up.data, name) }); }
    catch (e) { await parsed(db, cfg, id, { ok: false, error: e instanceof ParseError ? e.message : 'The document could not be read.' }); }
  }
  return id;
}

/** Collect parser results from the spool and time out stuck documents. Called every second by the server. */
export async function pumpDocuments(db: Db, cfg: Config) {
  if (!cfg.spoolDir) return;
  const rows = db.prepare(`SELECT id, created_at FROM documents WHERE state = 'parsing'`).all() as { id: string; created_at: string }[];
  for (const r of rows) {
    const out = join(cfg.spoolDir, 'out', `${r.id}.json`);
    if (existsSync(out)) {
      let res: { ok: boolean; document?: ParsedDocument; spec?: ApiSpec; error?: string };
      try { res = JSON.parse(readFileSync(out, 'utf8')) as typeof res; } catch { res = { ok: false, error: 'The document could not be read.' }; }
      for (const f of [out, join(cfg.spoolDir, 'in', `${r.id}.bin`), join(cfg.spoolDir, 'in', `${r.id}.meta.json`)]) rmSync(f, { force: true });
      await parsed(db, cfg, r.id, res);
    } else if (Date.parse(r.created_at) < Date.now() - PARSE_TIMEOUT_MS) {
      for (const f of [join(cfg.spoolDir, 'in', `${r.id}.bin`), join(cfg.spoolDir, 'in', `${r.id}.meta.json`)]) rmSync(f, { force: true });
      db.prepare(`UPDATE documents SET state = 'failed', error = 'Reading the document took too long.', updated_at = ? WHERE id = ?`).run(now(), r.id);
    }
  }
}

async function parsed(db: Db, cfg: Config, id: string, res: { ok: boolean; document?: ParsedDocument; spec?: ApiSpec; error?: string }) {
  // an API description is kept only in its parsed form: the original may carry keys, tokens or scripts
  if ((db.prepare('SELECT purpose FROM documents WHERE id = ?').get(id) as { purpose: string } | undefined)?.purpose === 'api') rmSync(docFile(cfg, id), { force: true });
  if (res.ok && res.spec) { db.prepare(`UPDATE documents SET state = 'ready', kind = 'openapi', parsed_enc = ?, updated_at = ? WHERE id = ?`).run(vault(cfg).sealJson(res.spec), now(), id); return; }
  if (!res.ok || !res.document) { db.prepare(`UPDATE documents SET state = 'failed', error = ?, updated_at = ? WHERE id = ?`).run((res.error ?? 'The document could not be read.').slice(0, 200), now(), id); return; }
  const d = res.document;
  db.prepare(`UPDATE documents SET state = 'extracting', sha256 = ?, kind = ?, pages = ?, truncated = ?, parsed_enc = ?, updated_at = ? WHERE id = ?`).run(d.sha256, d.kind, d.pages, d.truncated ? 1 : 0, vault(cfg).sealJson(d), now(), id);
  await extract(db, cfg, id, d);
}

/** The buyer's own typed list is stored as a plain-text document with this name (wizard "describe what should work"). */
export const TYPED = 'described-requirements.txt';
/** AI extraction when the buyer consented and AI is on; rule-based otherwise or when AI is unavailable. */
/** Contract documents and pages a project may use: the paid plan's catalog figures, or the free preview allowance. */
export function docAllowance(db: Db, orgId: string, projectId: string | null): { documents: number; pages: number } {
  const { product: pr, entitlement } = currentPlan(db, orgId, Date.now(), projectId);
  return entitlement && pr.limits.contractDocuments ? { documents: pr.limits.contractDocuments, pages: pr.limits.contractPages } : { ...PREVIEW_DOCUMENTS };
}
async function extract(db: Db, cfg: Config, id: string, d: ParsedDocument) {
  const row = db.prepare('SELECT org_id, project_id, ai_consent FROM documents WHERE id = ?').get(id) as { org_id: string; project_id: string; ai_consent: number };
  let result: Extracted, extractor = 'rule', model: string | null = null, note: string | null = null, cost = 0;
  // pages beyond the plan are not read, and the buyer is told so (never a silent cut)
  const pageCap = docAllowance(db, row.org_id, row.project_id).pages;
  const capNote = d.pages && d.pages > pageCap ? `Only the first ${pageCap} of ${d.pages} pages were read (plan limit).` : null;
  if (capNote) d = { ...d, blocks: d.blocks.filter((b) => (b.page ?? 1) <= pageCap), truncated: true };
  // AI reading of documents is part of the paid products (and always allowed for the synthetic demo)
  const aiPlan = currentPlan(db, row.org_id).product.features.documentsAi;
  // the document's own consent AND the workspace's standing consent (withdrawing it stops queued extractions too)
  const orgConsent = !!(db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(row.org_id) as { ai_consent_at: string | null } | undefined)?.ai_consent_at;
  if (row.ai_consent && orgConsent && cfg.ai && aiFeature(db, 'extract') && aiPlan) {
    try {
      const r = await extractRequirements({ gateway: cfg.ai.gateway, orgId: row.org_id, jobId: null, model: cfg.ai.routes.extract_requirements }, d);
      result = { requirements: r.requirements, rejected: r.rejected }; extractor = 'ai'; model = cfg.ai.routes.extract_requirements; cost = r.costMicros;
    } catch (e) {
      note = e instanceof BudgetExceeded ? 'The AI budget for this month is used up, so requirements were found by rules.' : e instanceof ProviderError ? 'The AI service was unavailable, so requirements were found by rules.' : 'AI extraction failed, so requirements were found by rules.';
      result = { requirements: ruleExtract(d, { everyLine: d.filename === TYPED }), rejected: [] };
    }
  } else {
    note = !row.ai_consent ? 'You chose not to use AI, so requirements were found by rules.' : !aiPlan ? 'Reading documents with AI is part of the paid inspections, so requirements were found by rules.' : !cfg.ai || !aiFeature(db, 'extract') ? 'AI is not available yet, so requirements were found by rules.' : !orgConsent ? 'This workspace has not allowed AI processing (Settings), so requirements were found by rules.' : 'AI is not available yet, so requirements were found by rules.';
    result = { requirements: ruleExtract(d, { everyLine: d.filename === TYPED }), rejected: [] };
  }
  // every sentence is accounted for (phase 1.6): possible and ambiguous requirements are offered, the rest listed with a reason
  const acc = accountDocument(d, result.requirements);
  const dep = (r: ExtractedRequirement): ExtractedRequirement => ({ ...r, ...(acc.ambiguousIds.includes(r.id) ? { candidate: 'ambiguous' as const } : {}), flags: r.flags ?? flagsOf(r.excerpt), dependsOn: dependenciesOf(r.excerpt, acc.definitions) });
  result = { ...result, requirements: [...result.requirements.map(dep), ...acc.candidates.map(dep)].slice(0, 400), accounted: acc.accounted, definitions: acc.definitions };
  // contract intelligence without AI (phase 4.1): clause digests for revisions, and questions where the text is unclear,
  // contradicts itself or points to material that is not in the document
  result = { ...result, sections: sectionDigests(d), questions: buyerQuestions(d, result.requirements, acc.definitions) };
  if (capNote) note = note ? `${capNote} ${note}` : capNote;
  db.prepare(`UPDATE documents SET state = 'ready', extractor = ?, model = ?, ai_note = ?, ai_cost_micros = ?, rejected_count = ?, extracted_enc = ?, updated_at = ? WHERE id = ?`)
    .run(extractor, model, note, cost, result.rejected.length, vault(cfg).sealJson(result), now(), id);
}

/** The latest approved requirement list of a project (empty when none was approved). */
export function approvedRequirements(db: Db, cfg: Config, projectId: string): { version: number; items: ApprovedRequirement[] } {
  const r = db.prepare('SELECT version, requirements_enc FROM requirement_sets WHERE project_id = ? ORDER BY version DESC LIMIT 1').get(projectId) as { version: number; requirements_enc: Uint8Array } | undefined;
  if (!r || !cfg.vault) return { version: 0, items: [] };
  return { version: r.version, items: cfg.vault.openJson<ApprovedRequirement[]>(r.requirements_enc) };
}
/** Plan requirements from the approved list. Browser items stay NOT_TESTED until an approved check covers them. */
export function planRequirements(items: ApprovedRequirement[]): Requirement[] {
  return items.map((a) => ({ id: a.id, statement: a.statement.slice(0, 500), importance: a.importance, ...(a.unclear ? { unclear: true } : {}), ...(a.check ? { method: 'website' as const, check: a.check } : { method: a.method }),
    source: { kind: 'document' as const, ref: [a.source.document, a.source.page !== undefined ? `page ${a.source.page}` : '', a.source.section ?? ''].filter(Boolean).join(' · ').slice(0, 200) } }));
}

/** Standard website checks a buyer can attach to a requirement, with a keyword suggestion (always shown as a suggestion). */
export const CHECK_TEXT: Record<WebsiteCheck, string> = { availability: 'Website check: pages load without errors', errors: 'Website check: page files load without browser errors', mobile: 'Website check: pages fit phones and tablets', accessibility: 'Website check: automated accessibility rules' };
const CHECK_MN: Record<WebsiteCheck, string> = { availability: 'Вэбсайтын шалгалт: хуудсууд алдаагүй ачаалагдана', errors: 'Вэбсайтын шалгалт: хуудасны файлууд алдаагүй ачаалагдана', mobile: 'Вэбсайтын шалгалт: гар утас, таблетад багтана', accessibility: 'Вэбсайтын шалгалт: хүртээмжийн автомат дүрэм' };
export function suggestCheck(text: string): WebsiteCheck | null {
  const t = text.toLowerCase();
  if (/(contrast|readab|accessib|screen reader|alt text|wcag|тодосгол|уншихад хялбар)/.test(t)) return 'accessibility';
  if (/(javascript error|console|broken image|files? load|script error)/.test(t)) return 'errors';
  if (/(page[s]? (must |should )?load|loads? without error|no broken link|404|available online|нээгдэх|ачаалагдах)/.test(t)) return 'availability';
  if (/(phone|mobile|tablet|screen size|responsive|sideways|утас|гар утас|таблет)/.test(t)) return 'mobile';
  return null;
}

const METHOD_TEXT: Record<string, [string, string]> = { browser: ['Checked by using the website or app', 'Вэбсайт, аппыг ашиглан шалгана'], api: ['Needs API access', 'API хандалт хэрэгтэй'], source: ['Needs read-only access to the code', 'Кодод унших хандалт хэрэгтэй'], manual: ['Needs a person to confirm', 'Хүн баталгаажуулах шаардлагатай'] };
const ACCESS_TEXT: Record<string, [string, string]> = { public: ['public pages', 'нийтийн хуудас'], test_account: ['a test account', 'тест бүртгэл'], api_credentials: ['API credentials', 'API нэвтрэх мэдээлэл'], repository: ['the code repository', 'кодын сан'], none: ['nothing technical', 'техникийн юу ч шаардахгүй'] };
const DOC_STATE: Record<string, [string, string]> = { parsing: ['Reading the document…', 'Баримтыг уншиж байна…'], extracting: ['Finding requirements…', 'Шаардлага хайж байна…'], ready: ['Ready for your review', 'Хянахад бэлэн'], failed: ['Could not be read', 'Уншиж чадсангүй'], deleted: ['Deleted', 'Устгасан'] };
/** Notes written at extraction time are stored in English; this gives their Mongolian wording. */
const NOTE_MN: Record<string, string> = {
  'You chose not to use AI, so requirements were found by rules.': 'Та AI ашиглахгүй гэж сонгосон тул шаардлагыг дүрмээр олсон.',
  'Reading documents with AI is part of the paid inspections, so requirements were found by rules.': 'Баримтыг AI-аар унших нь төлбөртэй шалгалтын хэсэг тул шаардлагыг дүрмээр олсон.',
  'AI is not available yet, so requirements were found by rules.': 'AI хараахан боломжгүй тул шаардлагыг дүрмээр олсон.',
  'The AI budget for this month is used up, so requirements were found by rules.': 'Энэ сарын AI төсөв дууссан тул шаардлагыг дүрмээр олсон.',
  'The AI service was unavailable, so requirements were found by rules.': 'AI үйлчилгээ боломжгүй байсан тул шаардлагыг дүрмээр олсон.',
  'AI extraction failed, so requirements were found by rules.': 'AI-аар задалж чадаагүй тул шаардлагыг дүрмээр олсон.',
};
const loc = (c: Ctx, page?: number, section?: string) => [page !== undefined ? c.l(`page ${page}`, `${page}-р хуудас`) : '', section ?? ''].filter(Boolean).join(' · ');

export const DOC_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/requirements$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const docs = c.db.prepare(`SELECT * FROM documents WHERE project_id = ? AND state != 'deleted' AND purpose = 'requirements' ORDER BY created_at DESC`).all(p.id) as unknown as DocRow[];
    const set = approvedRequirements(c.db, c.cfg, p.id);
    const busy = docs.some((d) => d.state === 'parsing' || d.state === 'extracting');
    const can = atLeast(p.role, 'reviewer');
    // the AI option is offered only when the plan includes it AND AI is actually switched on (never implied when it is off)
    const aiPlan = currentPlan(c.db, p.org_id, Date.now(), p.id).product.features.documentsAi; const aiOn = aiPlan && !!c.cfg.ai && aiFeature(c.db, 'extract');
    return html(page(c.l('Requirements', 'Шаардлага'), wizardFrame(c, p, 2, `<div class="pagehead"><div><p class="eyebrow">${h(p.name)}</p><h1>${c.l('What was promised?', 'Юу амласан бэ?')}</h1><p class="lead">${c.l('Add the contract, statement of work or feature list you agreed with your developer. We find the requirements in it; you decide which ones the inspection should check.', 'Хөгжүүлэгчтэйгээ тохирсон гэрээ, ажлын даалгавар эсвэл боломжийн жагсаалтаа нэмнэ үү. Бид тэндээс шаардлагуудыг олно; алийг нь шалгахыг та шийднэ.')}</p></div></div>
${set.items.length ? `<section class="card"><h2>${c.l(`Approved requirements (${set.items.length})`, `Батлагдсан шаардлага (${set.items.length})`)}</h2><p class="muted">${c.l(`Version ${set.version}. They are part of the next inspection. Items that need a test account, API access or a person are shown as not yet verified until that is available.`, `${set.version}-р хувилбар. Дараагийн шалгалтад орно. Тест бүртгэл, API хандалт эсвэл хүн шаардсан зүйлс тэр нь бэлэн болтол “хараахан баталгаажаагүй” гэж харагдана.`)}</p><ul class="ticks">${set.items.slice(0, 12).map((r) => `<li>${h(r.statement)} <small class="muted">· ${h(c.l(...METHOD_TEXT[r.method]!))}</small></li>`).join('')}</ul>${set.items.length > 12 ? `<p class="muted">${c.l(`${set.items.length - 12} more.`, `Бусад ${set.items.length - 12}.`)}</p>` : ''}</section>` : ''}
<section class="card"><h2>${c.l('Documents', 'Баримтууд')}</h2>${docs.length ? `<div class="list">${docs.map((d) => `<a class="item" href="/p/${p.id}/d/${d.id}"><div><strong>${h(d.filename)}</strong><small>${(d.size / 1024).toFixed(0)} KB · ${when(d.created_at)}${d.pages ? ` · ${c.l(`${d.pages} pages`, `${d.pages} хуудас`)}` : ''}</small></div><div><span class="b b-${d.state === 'ready' ? 'ok' : d.state === 'failed' ? 'bad' : 'warn'}">${h(c.l(...DOC_STATE[d.state]!))}</span></div></a>`).join('')}</div>` : `<p class="muted">${c.l('No documents yet.', 'Баримт хараахан алга.')}</p>`}</section>
${can ? `<section class="card"><h2>${c.l('Add a document', 'Баримт нэмэх')}</h2><form method="post" action="/p/${p.id}/requirements/upload" enctype="multipart/form-data"><input type="hidden" name="_csrf" value="${h(c.token)}">
<label class="field"><span>${c.l('PDF, Word (.docx) or text file, up to 10 MB', 'PDF, Word (.docx) эсвэл текст файл, 10 MB хүртэл')}</span><input type="file" name="file" accept=".pdf,.docx,.txt,.md" required></label>
${aiOn ? `<label class="check"><input type="checkbox" name="ai" value="1"> <span>${c.l('Use AI to find the requirements. The document text is sent to Anthropic, our AI provider, which deletes it within 30 days and does not use it for training. Without this, requirements are found by simple rules and you review them the same way.', 'Шаардлагыг AI-аар олох. Баримтын текстийг манай AI үйлчилгээ үзүүлэгч Anthropic руу илгээнэ; тэд 30 хоногийн дотор устгадаг, сургалтад ашигладаггүй. Үүнийг сонгохгүй бол шаардлагыг энгийн дүрмээр олох бөгөөд та адилхан хянана.')}</span></label>` : `<p class="muted small">${aiPlan ? c.l('Reading documents with AI is switched off right now. Requirements are found by simple text rules and you approve each one.', 'Баримтыг AI-аар унших одоогоор унтраалттай. Шаардлагыг энгийн текстийн дүрмээр олох бөгөөд та бүрийг батална.') : c.l('Requirements are found by simple rules; reading documents with AI is part of the paid inspections.', 'Шаардлагыг энгийн дүрмээр олно; баримтыг AI-аар унших нь төлбөртэй шалгалтын хэсэг.')}</p>`}
<p class="muted small">${c.l('Do not upload documents with patient records, card numbers, passwords or other secrets. Files are stored encrypted and you can delete them at any time.', 'Өвчтөний бүртгэл, картын дугаар, нууц үг болон бусад нууц мэдээлэлтэй баримт бүү оруулаарай. Файлыг шифрлэж хадгалах бөгөөд хүссэн үедээ устгаж болно.')}</p>${button(c.l('Upload and find requirements', 'Оруулаад шаардлага олох'))}</form></section>` : ''}${requirementsExtras(c, p)}`, { back: `/p/${p.id}/permission`, next: `/p/${p.id}/setup/access` }), c.nav('new', busy ? 3 : undefined), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/requirements\/upload$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot add documents.');
    const up = c.form.files.file; if (!up) throw new HttpError(400, 'Choose a file.');
    const consent = first(c.form, 'ai') === '1';
    const id = await submitDocument(c.db, c.cfg, p, c.user!.id, up, consent);
    audit(c, p.org_id, 'document.uploaded', `${id} ${consent ? 'ai' : 'rules'}`);
    return redirect(`/p/${p.id}/d/${id}`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/d\/([\w-]{16})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const d = c.db.prepare(`SELECT * FROM documents WHERE id = ? AND project_id = ? AND state != 'deleted' AND purpose = 'requirements'`).get(c.params[1]!, p.id) as DocRow | undefined;
    if (!d) throw new HttpError(404, 'There is no such document.');
    const mn = c.lang === 'mn';
    const head = `<p class="eyebrow">${h(p.name)} · <a href="/p/${p.id}/requirements">${c.l('Requirements', 'Шаардлага')}</a></p><h1>${h(d.filename)}</h1>`;
    const del = atLeast(p.role, 'reviewer') ? `<a class="btn ghost small" href="/p/${p.id}/d/${d.id}/delete">${c.l('Delete this document…', 'Энэ баримтыг устгах…')}</a>` : '';
    if (d.state === 'parsing' || d.state === 'extracting') return html(page(c.l('Document', 'Баримт'), `${head}<p class="lead"><span class="b b-warn">${h(c.l(...DOC_STATE[d.state]!))}</span> ${c.l('This page refreshes by itself.', 'Энэ хуудас өөрөө шинэчлэгдэнэ.')}</p>`, c.nav('home', 3), c.msg));
    if (d.state === 'failed') return html(page(c.l('Document', 'Баримт'), `${head}<p class="notice">${h(d.error ?? c.l('The document could not be read.', 'Баримтыг уншиж чадсангүй.'))}</p><p>${del}</p>`, c.nav('home'), c.msg));
    const ex = vault(c.cfg).openJson<Extracted>(d.extracted_enc!);
    const prevItems = approvedRequirements(c.db, c.cfg, p.id).items.filter((a) => a.source.documentId === d.id);
    const current = new Set(prevItems.map((a) => a.id)); const prevCheck = new Map(prevItems.filter((a) => a.check).map((a) => [a.id, a.check!]));
    const fresh = current.size === 0;
    const IMP: Record<Importance, string> = { critical: c.l('Critical', 'Ноцтой'), important: c.l('Important', 'Чухал'), nice: c.l('Nice to have', 'Байвал зохилтой') };
    const imp = (id: string, v: Importance) => `<select name="imp_${id}" aria-label="${c.l('Importance', 'Ач холбогдол')}">${(['critical', 'important', 'nice'] as Importance[]).map((x) => `<option value="${x}"${x === v ? ' selected' : ''}>${IMP[x]}</option>`).join('')}</select>`;
    const FLAG: Record<string, [string, string]> = { negative: ['must not', 'хориглол'], condition: ['condition', 'нөхцөл'], exception: ['exception', 'үл хамаарах'], money: ['money', 'мөнгө'], percent: ['percent', 'хувь'], date: ['date/time', 'огноо/цаг'], calculation: ['calculation', 'тооцоолол'], cross_reference: ['refers elsewhere', 'өөр заалт руу заана'] };
    const rows = ex.requirements.map((r) => `<div class="req${r.candidate ? ' req-cand' : ''}"><label class="check"><input type="checkbox" name="inc" value="${r.id}"${(fresh && !r.candidate) || current.has(r.id) ? ' checked' : ''}> <span><strong>${c.l('Include', 'Оруулах')}</strong>${r.candidate === 'potential' ? ` <span class="pill pill-warn">${c.l('Possible requirement (no "must"): confirm it', 'Боломжит шаардлага ("ёстой" үггүй): баталгаажуулна уу')}</span>` : r.candidate === 'ambiguous' ? ` <span class="pill pill-warn">${c.l('Unclear: say what it means before it can be checked', 'Тодорхойгүй: шалгахаас өмнө утгыг нь тодорхойлно уу')}</span>` : ''}${(r.flags ?? []).map((f) => ` <span class="pill pill-muted">${h(c.l(...(FLAG[f] ?? [f, f])))}</span>`).join('')}${(r.dependsOn ?? []).length ? ` <span class="pill pill-muted">${c.l('depends on', 'хамаарал')}: ${h((r.dependsOn ?? []).map((x) => x.replace(/^(term|ref):/, '')).join(', '))}</span>` : ''}</span></label>
<blockquote>${h(r.excerpt)}<cite>${h(loc(c, r.location.page, r.location.section) || c.l('document', 'баримт'))}</cite></blockquote>
<label class="field"><span>${c.l('In plain words', 'Энгийн үгээр')}${r.extractor === 'ai' ? c.l(' (written by AI, edit if needed)', ' (AI бичсэн, шаардлагатай бол засна уу)') : ''}</span><input name="txt_${r.id}" value="${h(r.interpretation)}" maxlength="300"></label>
<div class="req-meta">${imp(r.id, r.importance)} <span class="muted small">${h(c.l(...METHOD_TEXT[r.method]!))} · ${c.l('needs', 'хэрэгтэй:')} ${h(c.l(...ACCESS_TEXT[r.access]!))}</span></div>
${r.method === 'browser' ? (() => { const sug = suggestCheck(r.excerpt + ' ' + r.interpretation); const cur = prevCheck.get(r.id) ?? (fresh ? sug : null); return `<label class="field"><span>${c.l('How to check it', 'Хэрхэн шалгах')}</span><select name="chk_${r.id}"><option value="">${c.l('Not automated yet (shown as not tested)', 'Хараахан автоматжаагүй (“шалгаагүй” гэж харагдана)')}</option>${(Object.keys(CHECK_TEXT) as WebsiteCheck[]).map((k) => `<option value="${k}"${k === cur ? ' selected' : ''}>${h(mn ? CHECK_MN[k] : CHECK_TEXT[k])}${k === sug ? c.l(' (suggested)', ' (санал болгож буй)') : ''}</option>`).join('')}</select></label>`; })() : ''}
${r.acceptance.length ? `<p class="muted small"><strong>${c.l('Suggested ways to check (AI suggestion, not from your document):', 'Шалгах санал (AI-ийн санал, таны баримтаас биш):')}</strong> ${r.acceptance.map(h).join(' · ')}</p>` : ''}</div>`).join('');
    const found = ex.requirements.filter((r) => !r.candidate).length, cand = ex.requirements.length - found;
    return html(page(c.l('Review requirements', 'Шаардлага хянах'), `${head}
<p class="lead">${d.extractor === 'ai' ? c.l(`${found} requirement(s) found with AI (${h(d.model ?? '')}, cost ${usd(d.ai_cost_micros)}).`, `AI-аар ${found} шаардлага олсон (${h(d.model ?? '')}, зардал ${usd(d.ai_cost_micros)}).`) : c.l(`${found} requirement(s) found by rules.`, `Дүрмээр ${found} шаардлага олсон.`)} ${cand ? c.l(`${cand} more sentence(s) may be requirements (marked below, not selected). `, `Өөр ${cand} өгүүлбэр шаардлага байж магадгүй (доор тэмдэглэсэн, сонгоогүй). `) : ''}${c.l('Choose the ones the inspection should check. The quoted text is copied word for word from your document.', 'Шалгалтад оруулахыг нь сонгоно уу. Ишлэлийг таны баримтаас үгчлэн хуулсан.')}</p>
${d.ai_note ? `<p class="notice">${h(mn ? NOTE_MN[d.ai_note] ?? d.ai_note : d.ai_note)}</p>` : ''}${d.rejected_count ? `<p class="muted small">${c.l(`${d.rejected_count} AI suggestion(s) were left out because they could not be matched word for word to your document.`, `AI-ийн ${d.rejected_count} саналыг таны баримттай үгчлэн тааруулж чадаагүй тул хассан.`)}</p>` : ''}${d.truncated ? `<p class="notice">${c.l('Only the first part of this long document was read.', 'Энэ урт баримтын зөвхөн эхний хэсгийг уншсан.')}</p>` : ''}
${questionsCard(c, ex)}${revisionCard(c, p.id, d.id)}${accountCard(c, ex)}${ex.requirements.length ? post(`/p/${p.id}/d/${d.id}/approve`, c.token, `${rows}${replaceChoice(c, p.id, d.id)}${atLeast(p.role, 'reviewer') ? button(c.l('Approve selected requirements', 'Сонгосон шаардлагыг батлах')) : ''}`, 'reqs') : `<p class="notice">${c.l('No requirements were found. If the document is a scan, upload a text version.', 'Шаардлага олдсонгүй. Хэрэв баримт скан бол текст хувилбарыг оруулна уу.')}</p>`}
<p class="actions">${del}</p>`, c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/d\/([\w-]{16})\/approve$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot approve requirements.');
    const d = c.db.prepare(`SELECT * FROM documents WHERE id = ? AND project_id = ? AND state = 'ready'`).get(c.params[1]!, p.id) as DocRow | undefined;
    if (!d) throw new HttpError(404, 'There is no such document.');
    const ex = vault(c.cfg).openJson<Extracted>(d.extracted_enc!);
    const inc = new Set(all(c.form, 'inc'));
    const chosen: ApprovedRequirement[] = ex.requirements.filter((r) => inc.has(r.id)).map((r) => {
      const imp = first(c.form, `imp_${r.id}`) as Importance;
      const txt = first(c.form, `txt_${r.id}`).trim().slice(0, 300);
      const chk = first(c.form, `chk_${r.id}`) as WebsiteCheck;
      return { ...(r.candidate === 'ambiguous' ? { unclear: true } : {}), ...(r.dependsOn?.length ? { dependsOn: r.dependsOn } : {}), ...(r.flags?.length ? { flags: r.flags } : {}), id: r.id, statement: txt || r.interpretation, excerpt: r.excerpt, importance: ['critical', 'important', 'nice'].includes(imp) ? imp : r.importance, method: r.method, access: r.access, acceptance: r.acceptance, extractor: r.extractor, ...(r.method === 'browser' && chk in CHECK_TEXT ? { check: chk } : {}),
        source: { documentId: d.id, document: d.filename, ...(r.location.page !== undefined ? { page: r.location.page } : {}), ...(r.location.section ? { section: r.location.section } : {}) } };
    });
    // a new version of an earlier document replaces that document's requirements (phase 1.5: a corrected contract);
    // approved guided checks follow a requirement whose words did not change
    const replaces = first(c.form, 'replaces');
    const v = tx(c.db, () => {
      const prev = approvedRequirements(c.db, c.cfg, p.id);
      const old = replaces && replaces !== d.id ? prev.items.filter((a) => a.source.documentId === replaces) : [];
      const items = [...prev.items.filter((a) => a.source.documentId !== d.id && !old.includes(a)), ...chosen];
      // a carried check needs the buyer's approval again when a definition the requirement uses, or a clause or annex it
      // refers to, changed (phase 4.1: a price changed in Annex B while the main wording "the price in Annex B" did not)
      const rev = old.length ? documentRevision(c, p.id, d.id, replaces) : null;
      for (const n of chosen) {
        const o = old.find((a) => a.excerpt === n.excerpt); if (!o) continue;
        const because = rev?.diff.affected.find((a) => a.requirement.excerpt === n.excerpt)?.because ?? [];
        carryChecks(c.db, p.id, o.id, n.id, because.length ? because.join('; ') : null);
      }
      c.db.prepare('INSERT INTO requirement_sets (id, org_id, project_id, version, requirements_enc, count, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(newId(), p.org_id, p.id, prev.version + 1, vault(c.cfg).sealJson(items), items.length, c.user!.id, now());
      return prev.version + 1;
    });
    audit(c, p.org_id, 'requirements.approved', `v${v} ${chosen.length} from ${d.id}`);
    return redirect(`/p/${p.id}/requirements?m=approved`);
  } },
  // phase 2.1: a document deletion states, before it runs, what goes and what stays; three levels to choose from
  { method: 'GET', path: /^\/p\/([\w-]{16})\/d\/([\w-]{16})\/delete$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot delete documents.');
    const d = c.db.prepare(`SELECT id, filename FROM documents WHERE id = ? AND project_id = ? AND state != 'deleted'`).get(c.params[1]!, p.id) as { id: string; filename: string } | undefined;
    if (!d) throw new HttpError(404, 'There is no such document.');
    const reqs = c.cfg.vault ? approvedRequirements(c.db, c.cfg, p.id).items.filter((a) => a.source.documentId === d.id) : [];
    const reports = (c.db.prepare(`SELECT COUNT(*) n FROM jobs WHERE project_id = ? AND report_json IS NOT NULL`).get(p.id) as { n: number }).n;
    const opt = (v: string, title: string, gone: string, stays: string, checked = false) => `<label class="choice"><input type="radio" name="mode" value="${v}" required${checked ? ' checked' : ''}> <span><strong>${title}</strong><br><span class="small">${c.l('Deleted', 'Устгагдана')}: ${gone}</span><br><span class="small muted">${c.l('Stays', 'Үлдэнэ')}: ${stays}</span></span></label>`;
    const body = `<p class="eyebrow">${h(p.name)} · <a href="/p/${p.id}/d/${d.id}">${h(d.filename)}</a></p><h1>${c.l('Delete this document', 'Энэ баримтыг устгах')}</h1>
<p class="lead">${c.l(`${reqs.length} approved requirement(s) come from this document; ${reports} report(s) of this project exist.`, `Энэ баримтаас ${reqs.length} батлагдсан шаардлага гарсан; энэ төсөлд ${reports} тайлан бий.`)}</p>
${post(`/p/${p.id}/d/${d.id}/delete`, c.token, `<fieldset class="choices"><legend>${c.l('What should be deleted?', 'Юуг устгах вэ?')}</legend>
${opt('original', c.l('Only the original document', 'Зөвхөн эх баримт'), c.l('the uploaded file, its full text and the list of suggested requirements; quotes from the document inside approved requirements', 'оруулсан файл, бүтэн текст, санал болгосон шаардлагын жагсаалт; батлагдсан шаардлага доторх баримтаас иш татсан хэсэг'), c.l('the requirements you approved (your wording), their checks, and every report as it was delivered', 'таны баталсан шаардлага (таны үг), тэдгээрийн шалгалт, хүргэсэн бүх тайлан хэвээр'))}
${opt('derived', c.l('The document and what was derived from it', 'Баримт ба түүнээс гаргасан мэдээлэл'), c.l(`all of the above, the ${reqs.length} requirement(s) in every approved version, and the checks, questions and promises built on them`, `дээрх бүгд, бүх батлагдсан хувилбар дахь ${reqs.length} шаардлага, түүн дээр суурилсан шалгалт, асуулт, амлалт`), c.l('reports already delivered, which still quote the requirement wording', 'өмнө хүргэсэн тайлан (шаардлагын үгийг иш татсаар байна)'), true)}
${opt('reports', c.l('The document, what was derived from it, and its wording in earlier reports', 'Баримт, гаргасан мэдээлэл, өмнөх тайлан дахь үг'), c.l('all of the above, and the requirement wording in earlier plans and reports, replaced by "Requirement text removed"', 'дээрх бүгд, өмнөх төлөвлөгөө, тайлан дахь шаардлагын үгийг «Шаардлагын текстийг устгасан» болгож солино'), c.l('in each report: requirement ids, results, dates, evidence references and the screenshots of your software (until they expire)', 'тайлан бүрт: шаардлагын дугаар, үр дүн, огноо, нотолгооны холбоос, таны програмын дэлгэцийн зураг (хугацаа дуустал)'))}
</fieldset>
<p class="small muted">${c.l('To remove everything, including the reports, delete the whole project instead:', 'Тайлан зэрэг бүгдийг устгах бол бүхэл төслийг устгана:')} <a href="/p/${p.id}/delete">${c.l('Delete the project', 'Төслийг устгах')}</a>. ${c.l('The activity log keeps that a document was deleted (who, when, which level), never its content. Backups that still hold it expire within 30 days and are cleaned again if restored.', 'Үйлдлийн бүртгэлд баримт устгасан (хэн, хэзээ, ямар түвшинд) гэж үлдэнэ, агуулга нь үлдэхгүй. Түүнийг агуулсан backup 30 хоногт устах бөгөөд сэргээвэл дахин цэвэрлэгдэнэ.')}</p>
${button(c.l('Delete', 'Устгах'), 'btn danger')}`)}`;
    return html(page(c.l('Delete document', 'Баримт устгах'), body, c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/d\/([\w-]{16})\/delete$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot delete documents.');
    const d = c.db.prepare(`SELECT id FROM documents WHERE id = ? AND project_id = ? AND state != 'deleted'`).get(c.params[1]!, p.id) as { id: string } | undefined;
    if (!d) throw new HttpError(404, 'There is no such document.');
    if (c.cfg.spoolDir) for (const f of [join(c.cfg.spoolDir, 'in', `${d.id}.bin`), join(c.cfg.spoolDir, 'in', `${d.id}.meta.json`), join(c.cfg.spoolDir, 'out', `${d.id}.json`)]) rmSync(f, { force: true });
    // the chosen level is recorded with the deletion marker, which survives a backup restore (phase 2.1)
    const mode = first(c.form, 'mode') as DocumentMode;
    if (!DOCUMENT_MODES.includes(mode)) throw new HttpError(400, c.l('Choose what should be deleted.', 'Юуг устгахаа сонгоно уу.'));
    eraseDocument(c.db, c.cfg, p.id, d.id, c.user!.id, mode);
    audit(c, p.org_id, 'document.deleted', `${d.id} ${mode}`);
    return redirect(`/p/${p.id}/requirements?m=deleted`);
  } },
];

/** Per requirements document of a project: how its sentences were accounted for, and how many possible or unclear
 *  requirements the buyer has not decided yet (phase 1.6 whole-document coverage). */
export function documentAccount(db: Db, cfg: Config, pid: string): { id: string; filename: string; total: number; counts: Record<string, number>; undecided: number }[] {
  if (!cfg.vault) return [];
  const items = approvedRequirements(db, cfg, pid).items;
  const approved = new Set(items.map((x) => x.id)); const used = new Set(items.map((x) => x.source.documentId));
  const docs = db.prepare(`SELECT id, filename, extracted_enc FROM documents WHERE project_id = ? AND purpose = 'requirements' AND state = 'ready' ORDER BY created_at`).all(pid) as { id: string; filename: string; extracted_enc: Uint8Array | null }[];
  // an earlier version replaced by a newer approved document no longer asks for decisions
  const replaced = (i: number) => !used.has(docs[i]!.id) && docs.slice(i + 1).some((n) => used.has(n.id));
  return docs.filter((x, i) => x.extracted_enc && !replaced(i)).map((x) => {
    const ex = cfg.vault!.openJson<Extracted>(x.extracted_enc!); const a = ex.accounted ?? [];
    const counts: Record<string, number> = {}; for (const s of a) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    return { id: x.id, filename: x.filename, total: a.length, counts, undecided: ex.requirements.filter((r) => r.candidate && !approved.has(r.id)).length };
  });
}
/** Every requirement and possible requirement in the project's current documents, and whether it is approved (phase 4.6
 *  obligation register). An earlier version replaced by a newer approved document is left out, as in documentAccount. */
export function documentItems(db: Db, cfg: Config, pid: string): { id: string; excerpt: string; candidate?: 'potential' | 'ambiguous'; approved: boolean; importance: string }[] {
  if (!cfg.vault) return [];
  const items = approvedRequirements(db, cfg, pid).items; const approved = new Set(items.map((x) => x.id)); const used = new Set(items.map((x) => x.source.documentId));
  const docs = db.prepare(`SELECT id, extracted_enc FROM documents WHERE project_id = ? AND purpose = 'requirements' AND state = 'ready' ORDER BY created_at`).all(pid) as { id: string; extracted_enc: Uint8Array | null }[];
  const replaced = (i: number) => !used.has(docs[i]!.id) && docs.slice(i + 1).some((n) => used.has(n.id));
  return docs.filter((x, i) => x.extracted_enc && !replaced(i)).flatMap((x) => cfg.vault!.openJson<Extracted>(x.extracted_enc!).requirements
    .map((r) => ({ id: r.id, excerpt: r.excerpt, ...(r.candidate ? { candidate: r.candidate } : {}), approved: approved.has(r.id), importance: r.importance })));
}
/** Every sentence of the document and the class it ended in: nothing is skipped silently (phase 1.6). */
const KIND_TEXT: Record<AccountedSegment['kind'], [string, string]> = { requirement: ['Requirement', 'Шаардлага'], potential: ['Possible requirement', 'Боломжит шаардлага'], ambiguous: ['Unclear', 'Тодорхойгүй'], definition: ['Definition', 'Тодорхойлолт'], context: ['Context', 'Контекст'], excluded: ['Not a software check', 'Програмын шалгалт биш'], unreadable: ['Unreadable', 'Уншигдаагүй'] };
function accountCard(c: Ctx, ex: Extracted): string {
  const a = ex.accounted ?? []; if (!a.length) return '';
  const n = (k: AccountedSegment['kind']) => a.filter((x) => x.kind === k).length;
  const open = n('potential') + n('ambiguous');
  return `<section class="card" id="account"><h2>${c.l('Every sentence of the document', 'Баримтын бүх өгүүлбэр')}</h2><p>${c.l(`${a.length} sentence(s) and table row(s) read: every one is in exactly one group below.`, `${a.length} өгүүлбэр, хүснэгтийн мөр уншсан: тус бүр доорх нэг бүлэгт орсон.`)}</p>
${(() => { const kinds = Object.keys(KIND_TEXT) as AccountedSegment['kind'][]; const tone = (k: string) => (k === 'requirement' ? 'ok' : k === 'potential' || k === 'ambiguous' ? 'warn' : 'muted');
  // one segment per sentence and a legend of the groups that occur (no zero counters, B2)
  return `<div class="cv-bar" role="img" aria-label="${h(kinds.filter((k) => n(k)).map((k) => `${n(k)} ${c.l(...KIND_TEXT[k])}`).join(', '))}">${[...a].sort((x, y) => kinds.indexOf(x.kind) - kinds.indexOf(y.kind)).map((x) => `<i class="cv-${tone(x.kind)}"></i>`).join('')}</div><ul class="cv-legend">${kinds.filter((k) => n(k)).map((k) => `<li class="cv-l-${tone(k)}"><b>${n(k)}</b> ${h(c.l(...KIND_TEXT[k]))}</li>`).join('')}</ul>`; })()}
${open ? `<p class="notice">${c.l(`${open} sentence(s) may be requirements but are not selected: review them in the list below before you approve. Coverage is never shown as complete while they are undecided.`, `${open} өгүүлбэр шаардлага байж магадгүй ч сонгогдоогүй: батлахаасаа өмнө доорх жагсаалтаас хянана уу. Шийдэгдээгүй байх хугацаанд хамрах хүрээг бүрэн гэж харуулахгүй.`)}</p>` : ''}
<details><summary>${c.l('Sentences that are not requirements, and why', 'Шаардлага биш өгүүлбэрүүд, шалтгаан')}</summary><div class="tbl-wrap"><table class="tbl"><tbody>${a.filter((x) => !['requirement', 'potential', 'ambiguous'].includes(x.kind)).slice(0, 300).map((x) => `<tr><td><span class="pill pill-muted">${h(c.l(...KIND_TEXT[x.kind]))}</span></td><td>${h(x.text)}<div class="muted small">${h(x.reason)}</div></td></tr>`).join('')}</tbody></table></div></details></section>`;
}
/** Questions for the buyer before approval (phase 4.1): unclear quality words, possible contradictions, material the
 *  document refers to but does not contain, and terms written as defined but never defined. */
function questionsCard(c: Ctx, ex: Extracted): string {
  const q = ex.questions ?? []; if (!q.length) return '';
  const K: Record<BuyerQuestion['kind'], [string, string]> = { ambiguous: ['Unclear', 'Тодорхойгүй'], contradiction: ['Possible contradiction', 'Зөрчилтэй байж магадгүй'], missing_reference: ['Missing material', 'Дутуу материал'], undefined_term: ['Undefined term', 'Тодорхойлоогүй нэр томьёо'] };
  return `<section class="card" id="questions"><h2>${c.l(`Questions before you approve (${q.length})`, `Батлахаас өмнөх асуулт (${q.length})`)}</h2><p class="muted small">${c.l('Found by rules in the text, not by AI. Answer them by rewriting the plain-words line of a requirement, leaving one out, or uploading the missing material. They never change a requirement by themselves.', 'Текстээс дүрмээр олсон, AI биш. Шаардлагын «энгийн үгээр» мөрийг засах, шаардлагыг хасах эсвэл дутуу материалыг оруулж хариулна уу. Асуулт өөрөө шаардлагыг өөрчлөхгүй.')}</p><ul class="qlist">${q.map((x) => `<li><span class="pill pill-warn">${h(c.l(...K[x.kind]))}</span> ${h(c.lang === 'mn' ? x.mn : x.en)}</li>`).join('')}</ul></section>`;
}
/** A document as a version for comparison; clause digests are recomputed from the parsed text for documents read before 4.1. */
function versionOf(c: Ctx, id: string): Parameters<typeof revisionDiff>[0] | null {
  const ex = docExtracted(c, id); if (!ex) return null;
  let sections = ex.sections;
  if (!sections) { const r = c.db.prepare('SELECT parsed_enc FROM documents WHERE id = ?').get(id) as { parsed_enc: Uint8Array | null } | undefined; sections = r?.parsed_enc ? sectionDigests(vault(c.cfg).openJson<ParsedDocument>(r.parsed_enc)) : {}; }
  return { requirements: ex.requirements, definitions: ex.definitions ?? [], sections };
}
/** What changed against the previous requirements document of the project (phase 4.1 revisions). */
export function documentRevision(c: Ctx, pid: string, did: string, previous?: string): { previous: { id: string; filename: string }; diff: RevisionDiff } | null {
  const me = c.db.prepare('SELECT created_at FROM documents WHERE id = ?').get(did) as { created_at: string } | undefined; if (!me) return null;
  const prev = (previous ? c.db.prepare(`SELECT id, filename FROM documents WHERE id = ? AND project_id = ? AND state = 'ready' AND purpose = 'requirements'`).get(previous, pid)
    : c.db.prepare(`SELECT id, filename FROM documents WHERE project_id = ? AND id != ? AND state = 'ready' AND purpose = 'requirements' AND created_at <= ? ORDER BY created_at DESC LIMIT 1`).get(pid, did, me.created_at)) as { id: string; filename: string } | undefined;
  if (!prev) return null;
  const a = versionOf(c, prev.id), b = versionOf(c, did); if (!a || !b) return null;
  return { previous: prev, diff: revisionDiff(a, b) };
}
function revisionCard(c: Ctx, pid: string, did: string): string {
  const r = documentRevision(c, pid, did); if (!r) return '';
  const { diff: d } = r; const n = d.added.length + d.removed.length + d.changed.length + d.affected.length;
  const li = (s: string) => `<li>${s}</li>`; const q = (s: string) => `“${h(s.length > 140 ? `${s.slice(0, 139)}…` : s)}”`;
  return `<section class="card" id="revision"><h2>${c.l(`Compared with ${h(r.previous.filename)}`, `${h(r.previous.filename)}-тай харьцуулахад`)}</h2>
<div class="counts"><div class="${d.added.length ? 'warn' : 'muted'}"><span>${c.l('Added', 'Нэмэгдсэн')}</span><b>${d.added.length}</b></div><div class="${d.removed.length ? 'warn' : 'muted'}"><span>${c.l('Removed', 'Хасагдсан')}</span><b>${d.removed.length}</b></div><div class="${d.changed.length ? 'warn' : 'muted'}"><span>${c.l('Changed', 'Өөрчлөгдсөн')}</span><b>${d.changed.length}</b></div><div class="${d.affected.length ? 'bad' : 'muted'}"><span>${c.l('Same words, depends on a change', 'Үг нь адил, хамаарах зүйл нь өөрчлөгдсөн')}</span><b>${d.affected.length}</b></div><div class="ok"><span>${c.l('Unchanged', 'Өөрчлөгдөөгүй')}</span><b>${d.unchanged.length - d.affected.length}</b></div></div>
${n ? `<ul class="qlist">${d.changed.map((x) => li(`${c.l('Changed', 'Өөрчлөгдсөн')}: ${q(x.to.excerpt)}${x.values.length ? ` <span class="muted small">(${h(x.values.join(', '))})</span>` : ''}`)).join('')}${d.affected.map((x) => li(`${c.l('Needs approval again', 'Дахин батлах шаардлагатай')}: ${q(x.requirement.excerpt)} <span class="muted small">(${h(x.because.join('; '))})</span>`)).join('')}${d.added.map((x) => li(`${c.l('Added', 'Нэмэгдсэн')}: ${q(x.excerpt)}`)).join('')}${d.removed.map((x) => li(`${c.l('Removed', 'Хасагдсан')}: ${q(x.excerpt)}`)).join('')}</ul>
<p class="muted small">${c.l('If this document replaces the earlier one, choose it below: checks of unchanged requirements carry over, and those whose referenced clause, annex or definition changed need your approval again.', 'Энэ баримт өмнөхийг орлох бол доор сонгоно уу: өөрчлөгдөөгүй шаардлагын шалгалт шилжинэ, харин хамаарах заалт, хавсралт, тодорхойлолт нь өөрчлөгдсөн шаардлагын шалгалтыг дахин батлах хэрэгтэй.')}</p>` : `<p class="muted">${c.l('No differences in the requirements.', 'Шаардлагад ялгаа алга.')}</p>`}</section>`;
}
const replaceChoice = (c: Ctx, pid: string, did: string) => {
  const docs = c.db.prepare(`SELECT id, filename FROM documents WHERE project_id = ? AND id != ? AND state = 'ready' ORDER BY created_at`).all(pid, did) as { id: string; filename: string }[];
  return docs.length ? `<label class="field"><span>${c.l('This document is a new version of', 'Энэ баримт дараахын шинэ хувилбар')}</span><select name="replaces"><option value="">${c.l('No: add its requirements to the others', 'Үгүй: шаардлагыг бусадтай нь нэмнэ')}</option>${docs.map((x) => `<option value="${h(x.id)}">${h(x.filename)} ${c.l('(its requirements are replaced)', '(шаардлага нь солигдоно)')}</option>`).join('')}</select></label>` : '';
};
/** Approved guided checks of an unchanged requirement move to its new id (same words in the new document version). */
const docExtracted = (c: Ctx, docId: string) => { const r = c.db.prepare('SELECT extracted_enc FROM documents WHERE id = ?').get(docId) as { extracted_enc: Uint8Array | null } | undefined; return r?.extracted_enc ? vault(c.cfg).openJson<Extracted>(r.extracted_enc) : null; };
function carryChecks(db: Db, pid: string, from: string, to: string, reapprove: string | null = null) {
  const rows = db.prepare(`SELECT * FROM template_checks WHERE project_id = ? AND requirement_id = ? AND state = 'approved'`).all(pid, from) as { id: string; org_id: string; template: string; values_json: string; case_json: string; created_by: string | null; decided_by: string | null; decided_at: string | null }[];
  for (const r of rows) {
    const tc = JSON.parse(r.case_json) as { requirementIds: string[] }; tc.requirementIds = tc.requirementIds.map((x) => (x === from ? to : x));
    db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_via, created_at, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), pid, r.org_id, to, r.template, r.values_json, JSON.stringify(tc), reapprove ? 'proposed' : 'approved', r.created_by, reapprove ? `carried, needs approval: ${reapprove}`.slice(0, 200) : 'carried', now(), reapprove ? null : r.decided_by, reapprove ? null : r.decided_at);
  }
}

/** Every requirement the buyer approved for a project: document requirements plus answered clarification questions
 *  (each answer is its own buyer-approved criterion; "not sure" answers add nothing and stay visibly unverified). */
export function projectRequirements(db: Db, cfg: Config, projectId: string): Requirement[] {
  const rows = db.prepare(`SELECT id, requirement_id, requirement_text, question, answer FROM clarifications WHERE project_id = ? AND superseded_at IS NULL AND answer IS NOT NULL AND answer_kind != 'unsure' ORDER BY created_at`).all(projectId) as { id: string; requirement_id: string; requirement_text: string; question: string; answer: string }[];
  const answered: Requirement[] = rows.map((r) => ({ id: `CQ-${r.id.slice(0, 8)}`, statement: `${r.requirement_text} — ${r.question} ${r.answer}`.slice(0, 500), importance: 'important', method: 'browser', source: { kind: 'buyer_answer', ref: `answer to a clarification of ${r.requirement_id}` } }));
  return [...planRequirements(approvedRequirements(db, cfg, projectId).items), ...answered];
}
