// Obligation review (directive 2026-12-13 §2). Each browser requirement is split into its individual promises by the
// deterministic compiler (no model in production): what is promised, where or when, by whom, the expected value and
// how it is computed, the evidence that can show it, and open questions. The buyer approves, edits, rejects an added
// suggestion or hands an item to the developer. Every change is a new version; a change after checks were approved
// discards those AI checks so nothing runs against an outdated reading. Approving promises approves what will be
// checked: it is never a result. The next inspection plan carries the latest promises, so a requirement passes only
// when every mandatory promise was shown.
import { createHash } from 'node:crypto';
import { finalizeObligations, needsOracle, type Obligation, type Requirement, type TestCase } from '@tengvori/core';
import { type Db, newId, now } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { atLeast } from './auth.js';
import { button, field, h, page, post, when } from './views.js';
import { audit, projectOf, type Ctx, type Route } from './app.js';
import { projectRequirements } from './documents.js';

export type ObligationStatus = 'proposed' | 'approved' | 'rejected' | 'delegated';
interface Version { id: string; requirement_id: string; version: number; statement_digest: string; obligations_json: string; statuses_json: string; state: 'draft' | 'approved'; created_by: string | null; created_at: string; approved_by: string | null; approved_at: string | null; note: string }
const digestOf = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 24);
const latest = (db: Db, pid: string, rid: string) => db.prepare('SELECT * FROM obligation_versions WHERE project_id = ? AND requirement_id = ? ORDER BY version DESC LIMIT 1').get(pid, rid) as Version | undefined;

/** Where an obligation comes from, in the buyer's terms: their own words, an added suggestion, or their edit. */
export const sourceOf = (o: Obligation): 'grounded' | 'suggestion' | 'buyer' => (o.origin === 'buyer' ? 'buyer' : o.origin === 'coverage_review' ? 'suggestion' : 'grounded');

/** Compile (or recompile after the requirement's wording changed) and return the current version per requirement. */
export function ensureCompiled(db: Db, p: { id: string; org_id: string }, reqs: Requirement[]): Map<string, Version> {
  const out = new Map<string, Version>();
  for (const q of reqs.filter((r) => r.method === 'browser')) {
    const cur = latest(db, p.id, q.id), d = digestOf(q.statement);
    if (cur && cur.statement_digest === d) { out.set(q.id, cur); continue; }
    const obligations = finalizeObligations(q, []).obligations;
    const v: Version = { id: newId(), requirement_id: q.id, version: (cur?.version ?? 0) + 1, statement_digest: d, obligations_json: JSON.stringify(obligations),
      statuses_json: JSON.stringify(Object.fromEntries(obligations.map((o) => [o.id, 'proposed']))), state: 'draft', created_by: null, created_at: now(), approved_by: null, approved_at: null, note: cur ? 'the requirement changed: compiled again' : 'compiled' };
    insert(db, p, v);
    if (cur) invalidateChecks(db, p, q.id, null);
    out.set(q.id, v);
  }
  return out;
}
function insert(db: Db, p: { id: string; org_id: string }, v: Version) {
  db.prepare('INSERT INTO obligation_versions (id, project_id, org_id, requirement_id, version, statement_digest, obligations_json, statuses_json, state, created_by, created_at, approved_by, approved_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(v.id, p.id, p.org_id, v.requirement_id, v.version, v.statement_digest, v.obligations_json, v.statuses_json, v.state, v.created_by, v.created_at, v.approved_by, v.approved_at, v.note);
}
/** Approved AI checks that read an older version of these promises are discarded: they are proposed again on demand. */
function invalidateChecks(db: Db, p: { id: string; org_id: string }, requirementId: string, userId: string | null): number {
  let n = 0;
  for (const pr of db.prepare(`SELECT id, cases_json, approved_json FROM plan_proposals WHERE project_id = ? AND state IN ('draft','approved')`).all(p.id) as { id: string; cases_json: string; approved_json: string | null }[]) {
    const cases = JSON.parse(pr.approved_json ?? pr.cases_json) as TestCase[];
    if (cases.some((c) => c.requirementIds.includes(requirementId))) { db.prepare(`UPDATE plan_proposals SET state = 'discarded' WHERE id = ?`).run(pr.id); n++; }
  }
  if (n) db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, ?, ?, ?, ?)').run(p.org_id, userId, 'checks.invalidated', `${requirementId}: promises changed (${n} proposal(s))`, now());
  return n;
}

/** The promises the next plan carries: the latest version of each browser requirement, rejected suggestions left out. */
export function planObligations(db: Db, p: { id: string; org_id: string }, reqs: Requirement[]): Obligation[] {
  return [...ensureCompiled(db, p, reqs).values()].flatMap((v) => { const st = JSON.parse(v.statuses_json) as Record<string, ObligationStatus>; return (JSON.parse(v.obligations_json) as Obligation[]).filter((o) => st[o.id] !== 'rejected'); });
}

const KIND: Record<Obligation['kind'], [string, string]> = { action: ['the user can do it', 'хэрэглэгч хийж чадна'], outcome: ['a result follows', 'үр дүн гарна'], visible: ['something is shown', 'харагдана'], value: ['a value is shown', 'утга харагдана'],
  persisted: ['it is kept after reopening', 'дахин нээхэд хадгалагдсан'], refusal: ['it is refused', 'татгалзана'], permission: ['only allowed users can', 'зөвхөн эрхтэй хэрэглэгч'], message: ['a message appears', 'мессеж гарна'], navigation: ['it leads to a page', 'хуудас руу шилжинэ'] };
const SRC: Record<ReturnType<typeof sourceOf>, [string, string]> = { grounded: ['from your words', 'таны үгнээс'], suggestion: ['added so every part is checked — a suggestion', 'бүх хэсгийг шалгахын тулд нэмсэн — санал'], buyer: ['your edit', 'таны засвар'] };
const STATUS: Record<ObligationStatus, [string, string]> = { proposed: ['needs your review', 'таны хяналт хэрэгтэй'], approved: ['approved for checking', 'шалгахаар батлагдсан'], rejected: ['rejected', 'татгалзсан'], delegated: ['asked from the developer', 'хөгжүүлэгчээс асуусан'] };
const EVIDENCE: Record<Obligation['evidence'], [string, string]> = { browser: ['browser check', 'хөтчийн шалгалт'], api: ['API check', 'API шалгалт'], source: ['source review', 'кодын хяналт'], manual: ['a person must check', 'хүн шалгана'] };
const oracleText = (c: Ctx, o: Obligation) => (o.oracle ? c.l(`computed independently (${o.oracle.type}) from the requirement and approved test data, never read from the page`, `шаардлага, батлагдсан тест өгөгдлөөс бие даан тооцно (${o.oracle.type}); хуудаснаас уншихгүй`) : o.expected ? h(o.expected) : '');

function requirementCard(c: Ctx, pid: string, q: Requirement, v: Version, can: boolean): string {
  const st = JSON.parse(v.statuses_json) as Record<string, ObligationStatus>; const obs = JSON.parse(v.obligations_json) as Obligation[];
  const open = obs.filter((o) => st[o.id] !== 'rejected' && ((needsOracle(o) && !o.oracle) || st[o.id] === 'delegated'));
  const row = (o: Obligation) => {
    const s = st[o.id] ?? 'proposed', src = sourceOf(o);
    const meta = [c.l(KIND[o.kind][0], KIND[o.kind][1]), o.trigger || o.precondition ? `${c.l('when', 'хэзээ')}: ${h([o.precondition, o.trigger].filter(Boolean).join('; '))}` : '', o.actor ? `${c.l('who', 'хэн')}: ${h(o.actor)}` : '',
      oracleText(c, o) ? `${c.l('expected', 'хүлээгдэх')}: ${oracleText(c, o)}` : '', c.l(EVIDENCE[o.evidence][0], EVIDENCE[o.evidence][1]), c.l(SRC[src][0], SRC[src][1]), o.mandatory ? c.l('required', 'заавал') : c.l('optional', 'сонголтот')].filter(Boolean).join(' · ');
    const act = (what: string, label: string, cls = 'btn small ghost') => post(`/p/${pid}/obligations/${encodeURIComponent(q.id)}/${encodeURIComponent(o.id)}/${what}`, c.token, `<input type="hidden" name="version" value="${v.version}">${button(label, cls)}`, 'inline');
    return `<div class="rowi"><div class="grow"><strong>${h(o.text)}</strong> <span class="pill ${s === 'approved' ? 'pill-ok' : s === 'rejected' ? 'pill-muted' : ''}">${c.l(STATUS[s][0], STATUS[s][1])}</span><small>${meta}</small>
${can && s !== 'rejected' ? `<details><summary>${c.l('Edit', 'Засах')}</summary>${post(`/p/${pid}/obligations/${encodeURIComponent(q.id)}/${encodeURIComponent(o.id)}/edit`, c.token, `<input type="hidden" name="version" value="${v.version}">${field(c.l('What is promised', 'Юу амласан'), 'text', { value: o.text, required: true, max: 200 })}${field(c.l('Where or when', 'Хаана эсвэл хэзээ'), 'when', { value: o.trigger ?? '', max: 200 })}${field(c.l('Who', 'Хэн'), 'actor', { value: o.actor ?? '', max: 80 })}${button(c.l('Save as a new version', 'Шинэ хувилбараар хадгалах'), 'btn small')}`)}</details>` : ''}</div>
${can && s !== 'rejected' ? `${src === 'suggestion' ? act('reject', c.l('Reject suggestion', 'Саналыг татгалзах')) : ''}${s !== 'delegated' ? act('delegate', c.l('Ask my developer', 'Хөгжүүлэгчээс асуух')) : ''}` : ''}</div>`;
  };
  return `<section class="card" id="req-${h(q.id)}"><div class="row between"><h2>${h(q.statement)}</h2><span class="pill ${v.state === 'approved' ? 'pill-ok' : ''}">${v.state === 'approved' ? c.l(`Approved · version ${v.version}`, `Батлагдсан · ${v.version}-р хувилбар`) : c.l(`Needs your approval · version ${v.version}`, `Таны баталгаа хэрэгтэй · ${v.version}-р хувилбар`)}</span></div>
<p class="fine">${h(q.id)} · ${h(v.note)} · ${when(v.created_at)}${v.approved_at ? ` · ${c.l('approved', 'батласан')} ${when(v.approved_at)}` : ''}</p>
<div class="rows">${obs.map(row).join('')}</div>
${open.length ? `<div class="notice"><strong>${c.l('Open questions', 'Нээлттэй асуулт')}</strong><ul>${open.map((o) => `<li>${h(o.text)}: ${st[o.id] === 'delegated' ? c.l('your developer was asked; until they answer it stays not verified', 'хөгжүүлэгчээс асуусан; хариулах хүртэл баталгаажаагүй үлдэнэ') : c.l('no independent expected value yet: tell us the value or the rule, otherwise it stays not verified', 'бие даасан хүлээгдэх утга алга: утга эсвэл дүрмийг хэлнэ үү, эс бөгөөс баталгаажаагүй үлдэнэ')}</li>`).join('')}</ul></div>` : ''}
${can && v.state !== 'approved' ? post(`/p/${pid}/obligations/${encodeURIComponent(q.id)}/approve`, c.token, `<input type="hidden" name="version" value="${v.version}">${button(c.l('Approve these promises for checking', 'Эдгээр амлалтыг шалгахаар батлах'), 'btn btn-dark small')}`) : ''}</section>`;
}

/** The card on the plan review page: how many requirements' promises are approved, with a link to review them. */
export function obligationCard(c: Ctx, p: { id: string; org_id: string }): string {
  const reqs = projectRequirements(c.db, c.cfg, p.id).filter((r) => r.method === 'browser'); if (!reqs.length) return '';
  const vs = [...ensureCompiled(c.db, p, reqs).values()]; const ok = vs.filter((v) => v.state === 'approved').length;
  return `<section class="card"><h2>${c.l('What each requirement promises', 'Шаардлага бүр юу амласан')}</h2><p>${c.l(`${ok} of ${vs.length} requirement(s) have approved promises. Approving promises decides what is checked; nothing is checked until the inspection runs.`, `${vs.length} шаардлагаас ${ok}-ийн амлалт батлагдсан. Амлалтыг батлах нь юуг шалгахыг тодорхойлно; шалгалт ажиллах хүртэл юу ч шалгагдаагүй.`)}</p><p><a class="btn small ghost" href="/p/${p.id}/obligations">${c.l('Review promises', 'Амлалтуудыг хянах')}</a></p></section>`;
}

function change(c: Ctx, mutate: (o: Obligation[], st: Record<string, ObligationStatus>) => string) {
  const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
  const rid = decodeURIComponent(c.params[1]!);
  const q = projectRequirements(c.db, c.cfg, p.id).find((r) => r.id === rid && r.method === 'browser'); if (!q) throw new HttpError(404, 'No such requirement.');
  const cur = ensureCompiled(c.db, p, [q]).get(rid)!;
  // edits are made against the version the buyer saw
  if (String(cur.version) !== first(c.form, 'version')) throw new HttpError(409, c.l('These promises changed meanwhile. Review the new version.', 'Эдгээр амлалт өөрчлөгдсөн. Шинэ хувилбарыг хянана уу.'));
  const obs = JSON.parse(cur.obligations_json) as Obligation[], st = JSON.parse(cur.statuses_json) as Record<string, ObligationStatus>;
  const note = mutate(obs, st);
  const approve = note === 'approved';
  insert(c.db, p, { ...cur, id: newId(), version: cur.version + 1, obligations_json: JSON.stringify(obs), statuses_json: JSON.stringify(st), state: approve ? 'approved' : 'draft',
    created_by: c.user!.id, created_at: now(), approved_by: approve ? c.user!.id : null, approved_at: approve ? now() : null, note });
  if (!approve) invalidateChecks(c.db, p, rid, c.user!.id);
  audit(c, p.org_id, `obligations.${approve ? 'approved' : 'changed'}`, `${rid} v${cur.version + 1}: ${note}`);
  return redirect(`/p/${p.id}/obligations#req-${encodeURIComponent(rid)}`);
}
const itemOf = (obs: Obligation[], c: Ctx) => { const id = decodeURIComponent(c.params[2]!); const o = obs.find((x) => x.id === id); if (!o) throw new HttpError(404, 'No such promise.'); return o; };

export const OBLIGATION_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/obligations$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const can = atLeast(p.role, 'reviewer');
    const reqs = projectRequirements(c.db, c.cfg, p.id).filter((r) => r.method === 'browser');
    const vs = ensureCompiled(c.db, p, reqs);
    return html(page(c.l('Review promises', 'Амлалтуудыг хянах'), `<div class="rb rb-page ob"><header class="rb-pagehead"><p class="rb-eyebrow"><span>${h(p.name)}</span></p><h1>${c.l('What each requirement promises.', 'Шаардлага бүр юу амласан бэ.')}</h1>
<nav class="rb-actions"><a class="btn small" href="/p/${p.id}/review">${c.l('Back to the plan', 'Төлөвлөгөө рүү буцах')}</a><a class="btn ghost small" href="/p/${p.id}/coverage">${c.l('Contract coverage', 'Гэрээний хамрах хүрээ')}</a></nav></header>
<p class="cv-lead">${c.l('Each requirement is split into the individual promises it makes. A requirement passes only when every required promise is shown. Approving promises decides what is checked — it is not a result.', 'Шаардлага бүрийг доторх амлалтуудад нь задалсан. Шаардлага бүх заавал амлалт нь харагдсан үед л тэнцэнэ. Амлалтыг батлах нь юуг шалгахыг тодорхойлно — үр дүн биш.')}</p>
${reqs.length ? `<ol class="ob-key"><li><b>${c.l('Promise', 'Амлалт')}</b> ${c.l('one thing the requirement says must happen', 'шаардлагын заасан нэг зүйл')}</li><li><b>${c.l('Approve', 'Батлах')}</b> ${c.l('decides what is checked, never the result', 'юу шалгахыг шийднэ, үр дүнг биш')}</li><li><b>${c.l('Ask the developer', 'Хөгжүүлэгчээс асуух')}</b> ${c.l('when you are not sure what is meant', 'юу гэсэн үг болох нь тодорхойгүй үед')}</li></ol>${reqs.map((q) => requirementCard(c, p.id, q, vs.get(q.id)!, can)).join('')}` : `<section class="rb-section cv-empty"><h2>${c.l('No promises to review yet', 'Хянах амлалт хараахан алга')}</h2><p>${c.l('No requirements need a browser check yet.', 'Хөтчөөр шалгах шаардлага хараахан алга.')} ${c.l('Promises appear here when a requirement describes something a person does in the browser, like booking or cancelling.', 'Шаардлага хөтчөөр хийх үйлдлийг (захиалах, цуцлах гэх мэт) тайлбарласан үед амлалтууд энд гарна.')}</p><p><a class="btn btn-dark" href="/p/${p.id}/requirements">${c.l('Add requirements', 'Шаардлага нэмэх')} →</a></p></section>`}</div>`, c.nav(), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/obligations\/([^/]{1,60})\/approve$/, need: 'user', handler: (c) => change(c, (obs, st) => {
    for (const o of obs) if (st[o.id] === 'proposed') st[o.id] = 'approved';
    return 'approved';
  }) },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/obligations\/([^/]{1,60})\/([^/]{1,60})\/edit$/, need: 'user', handler: (c) => change(c, (obs, st) => {
    const o = itemOf(obs, c); const text = first(c.form, 'text').trim(), whenText = first(c.form, 'when').trim(), actor = first(c.form, 'actor').trim();
    if (!text || text.length > 200 || whenText.length > 200 || actor.length > 80) throw new HttpError(400, 'Write what is promised (at most 200 characters).');
    // the requirement's own words (span) stay the source; the buyer's wording, place and actor are what is checked for
    o.text = text; if (whenText) o.trigger = whenText; else delete o.trigger; if (actor) o.actor = actor; else delete o.actor;
    o.origin = 'buyer'; st[o.id] = 'proposed';
    return `edited ${o.id}`;
  }) },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/obligations\/([^/]{1,60})\/([^/]{1,60})\/reject$/, need: 'user', handler: (c) => change(c, (obs, st) => {
    const o = itemOf(obs, c);
    if (sourceOf(o) !== 'suggestion') throw new HttpError(400, c.l('Promises in your own words cannot be rejected; edit them, or change the requirement.', 'Таны өөрийн үгээрх амлалтыг татгалзах боломжгүй; засах эсвэл шаардлагаа өөрчилнө үү.'));
    st[o.id] = 'rejected'; return `rejected suggestion ${o.id}`;
  }) },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/obligations\/([^/]{1,60})\/([^/]{1,60})\/delegate$/, need: 'user', handler: (c) => change(c, (obs, st) => {
    const o = itemOf(obs, c); st[o.id] = 'delegated'; return `asked the developer about ${o.id}`;
  }) },
];
