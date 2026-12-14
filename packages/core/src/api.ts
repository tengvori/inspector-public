// Read-only API inspection: checks generated deterministically from the developer's OpenAPI description (GET only),
// a small JSON Schema validator, and the verdict for API requirements. Operations that change data are listed for a
// person to confirm; nothing here sends a request.
import type { ApiCheck, ApiObservation, ApiSpec, Finding, JsonSchema, Requirement, RequirementResult } from './types.js';

/** Validate `value` against the supported schema subset; returns readable errors (at most `max`). */
export function validateJson(schema: JsonSchema | undefined, value: unknown, path = '$', errors: string[] = [], max = 10): string[] {
  if (!schema || errors.length >= max) return errors;
  if (value === null && schema.nullable) return errors;
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value;
  if (types.length && !types.some((t) => t === actual || (t === 'number' && actual === 'integer'))) { errors.push(`${path}: expected ${types.join(' or ')}, got ${actual}`); return errors; }
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) errors.push(`${path}: value is not one of the documented values`);
  if (actual === 'object' && value && typeof value === 'object') {
    for (const r of schema.required ?? []) if (!(r in (value as Record<string, unknown>))) { errors.push(`${path}: missing "${r}"`); if (errors.length >= max) return errors; }
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in (value as Record<string, unknown>)) validateJson(s, (value as Record<string, unknown>)[k], `${path}.${k}`, errors, max);
  }
  if (actual === 'array' && schema.items) for (const [i, v] of (value as unknown[]).slice(0, 20).entries()) validateJson(schema.items, v, `${path}[${i}]`, errors, max);
  return errors;
}

const rid = (key: string) => 'API-' + Array.from(key).reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0').slice(0, 6);

/** Turn an OpenAPI description into read-only checks and buyer-readable requirements. Same input, same output. */
// `allowed`: other origins the buyer has confirmed permission for (a separate API host, phase 1.6)
export function apiChecksFromSpec(spec: ApiSpec, origin: string, hasCredentials: boolean, allowed: string[] = []): { base: string; origin?: string; checks: ApiCheck[]; requirements: Requirement[]; skipped: { op: string; reason: string }[] } | { error: string; otherOrigin?: string } {
  let base = '', apiOrigin: string | undefined;
  const server = spec.servers[0] ?? '';
  if (server) {
    if (/^https?:\/\//i.test(server)) { let u: URL; try { u = new URL(server); } catch { return { error: 'The API server address is not valid.' }; } if (u.origin !== origin && !allowed.includes(u.origin)) return { error: `The API runs on ${u.origin}, a different address than ${origin}. Confirm that you may test that address to check it.`, otherOrigin: u.origin };
      if (u.origin !== origin) apiOrigin = u.origin; base = u.pathname.replace(/\/$/, ''); }
    else if (server.startsWith('/')) base = server.replace(/\/$/, '');
  }
  if (base && !/^\/[\w\-./]{0,100}$/.test(base)) return { error: 'The API base path is not supported.' };
  const checks: ApiCheck[] = []; const requirements: Requirement[] = []; const skipped: { op: string; reason: string }[] = [];
  for (const op of spec.operations) {
    const name = `${op.method.toUpperCase()} ${op.path}`;
    if (op.method.toUpperCase() !== 'GET') {
      requirements.push({ id: rid('manual ' + name), statement: `${name}${op.summary ? ` (${op.summary})` : ''} works as documented`, statementMn: `${name}${op.summary ? ` (${op.summary})` : ''} баримтжуулсны дагуу ажиллана`, importance: 'important', source: { kind: 'developer_handover', ref: 'API description' }, method: 'manual' });
      continue;
    }
    let path = op.path; let missing = '';
    for (const p of op.params.filter((x) => x.in === 'path')) { if (p.example === undefined) { missing = p.name; break; } path = path.replace(`{${p.name}}`, encodeURIComponent(p.example)); }
    const query = op.params.filter((x) => x.in === 'query' && x.required);
    for (const q of query) if (q.example === undefined) missing ||= q.name;
    if (missing) { skipped.push({ op: name, reason: `needs an example value for "${missing}"` }); continue; }
    if (query.length) path += '?' + query.map((q) => `${encodeURIComponent(q.name)}=${encodeURIComponent(q.example!)}`).join('&');
    if (!/^\/[^\s]{0,300}$/.test(path)) { skipped.push({ op: name, reason: 'unsupported path' }); continue; }
    if (op.secured && !hasCredentials) { skipped.push({ op: name, reason: 'needs API credentials' }); }
    const ok = op.responses.filter((r) => /^2\d\d$/.test(r.status)).map((r) => Number(r.status));
    const schema = op.responses.find((r) => r.status === '200' || /^2\d\d$/.test(r.status))?.jsonSchema;
    if (!op.secured || hasCredentials) {
      const id = rid('ok ' + name);
      checks.push({ id: `${id}-c`, requirementIds: [id], method: 'GET', path, auth: 'with', expectStatus: ok.length ? ok : [200], ...(schema ? { schema } : {}), ...(op.secured ? { needsCredential: true } : {}) });
      requirements.push({ id, statement: `${name} returns the documented response`, statementMn: `${name} баримтжуулсан хариуг буцаана`, importance: 'important', source: { kind: 'developer_handover', ref: 'API description' }, method: 'api', apiChecks: [`${id}-c`] });
    }
    if (op.secured) {
      const id = rid('noauth ' + name);
      checks.push({ id: `${id}-c`, requirementIds: [id], method: 'GET', path, auth: 'without', expectStatus: [401, 403] });
      requirements.push({ id, statement: `${name} refuses requests without credentials`, statementMn: `${name} нэвтрэх мэдээлэлгүй хүсэлтийг хориглоно`, importance: 'critical', source: { kind: 'developer_handover', ref: 'API description' }, method: 'api', apiChecks: [`${id}-c`] });
    }
    if (checks.length >= 60) { skipped.push({ op: 'remaining operations', reason: 'limit of 60 checks' }); break; }
  }
  return { base, ...(apiOrigin ? { origin: apiOrigin } : {}), checks, requirements, skipped };
}

/** Verdict of an API requirement. A failure must reproduce on a second request. */
export function apiResult(q: Requirement, checks: ApiCheck[], obs: ApiObservation[] | undefined, stopReason: string, findings: Finding[], base: string): RequirementResult {
  const res = (status: RequirementResult['status'], reason: string): RequirementResult => ({ requirementId: q.id, status, caseIds: [], reason });
  const mine = checks.filter((c) => q.apiChecks?.includes(c.id));
  // API checks ran but none is linked to this requirement (a contract sentence is not matched to API operations)
  if (!mine.length) return checks.length && q.source.kind !== 'developer_handover' ? res('NOT_TESTED', 'no approved API check is linked to this requirement') : res('BLOCKED_ACCESS', 'no API access was provided');
  const bad = (c: ApiCheck, o: ApiObservation) => o.status === null || !c.expectStatus.includes(o.status) || o.schemaErrors.length > 0;
  for (const c of mine) {
    const tries = (obs ?? []).filter((o) => o.checkId === c.id).sort((a, b) => a.attempt - b.attempt);
    if (!tries.length) return res(stopReason === 'completed' ? 'NOT_TESTED' : 'INCONCLUSIVE', 'the API request was not sent');
    if (!bad(c, tries[0]!)) continue;
    if (tries.length > 1 && !bad(c, tries[1]!)) return res('INCONCLUSIVE', 'the result changed on a second request');
    const o = tries[0]!;
    if (o.status === null) return res('ERROR', o.error ?? 'no response');
    // the test key itself was refused (expired, revoked on the server, wrong header): an access problem, not a defect
    if (c.auth === 'with' && (o.status === 401 || o.status === 403) && !c.expectStatus.includes(o.status)) return res('BLOCKED_ACCESS', `the API refused the test key (HTTP ${o.status}): it may have expired or been revoked; ask the developer for a working test key`);
    const url = `${base}${c.path}`;
    const observed = !c.expectStatus.includes(o.status) ? `HTTP ${o.status}` : `response does not match the documented format: ${o.schemaErrors.slice(0, 3).join('; ')}`;
    const noAuth = c.auth === 'without';
    findings.push({ id: `F-${c.id}`, title: noAuth ? `${url} answers without credentials` : `${url} does not return the documented response`, severity: noAuth ? 'high' : 'medium', status: 'FAIL', requirementIds: [q.id], expected: `HTTP ${c.expectStatus.join(' or ')}${c.schema ? ' with the documented JSON format' : ''}`, observed, where: url, evidence: [], category: noAuth ? 'access' : 'functional', confidence: 'deterministic',
      steps: [`Send GET ${url}${noAuth ? ' without any credentials' : ' with the test credentials'}`], remediation: noAuth ? 'Require authentication for this endpoint on the server.' : 'Make the response match the API description, or update the description.',
      mn: { title: noAuth ? `${url} нэвтрэх мэдээлэлгүй хүсэлтэд хариулж байна` : `${url} баримтжуулсан хариуг буцаахгүй байна`, expected: `HTTP ${c.expectStatus.join(' эсвэл ')}${c.schema ? ', баримтжуулсан JSON бүтэцтэй' : ''}`, observed, steps: [`${url} хаяг руу ${noAuth ? 'нэвтрэх мэдээлэлгүйгээр' : 'тест нэвтрэх мэдээллээр'} GET хүсэлт илгээнэ`], remediation: noAuth ? 'Энэ endpoint-д сервер талд нэвтрэлт шаардах.' : 'Хариуг API тодорхойлолтод нийцүүлэх, эсвэл тодорхойлолтыг шинэчлэх.' } });
    return res('FAIL', 'reproduced on a second request');
  }
  return res('PASS', `${mine.length} request(s) answered as documented`);
}
