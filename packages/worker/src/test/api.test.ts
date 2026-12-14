// Read-only API inspection on the synthetic app: checks come from its OpenAPI description; v1 answers without a token
// and returns a wrong type (both found and reproduced), v2 fixes them; writes are left for a person; the token never
// appears in observations; hostile descriptions are refused.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiChecksFromSpec, verify, websiteCheckPlan, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob } from '../executor.js';
import { parseOpenApi } from '../openapi.js';
import { ParseError } from '../parse.js';
// @ts-expect-error plain ESM fixture without types
import { startFixture, API_TOKEN } from '@tengvori/fixture-booking-app';

type Fx = { origin: string; close(): Promise<void> };
const dir = mkdtempSync(join(tmpdir(), 'tv-api-'));
let v1: Fx, v2: Fx;
before(async () => { v1 = await startFixture({ version: 1 }); v2 = await startFixture({ version: 2 }); });
after(async () => { await v1.close(); await v2.close(); rmSync(dir, { recursive: true, force: true }); });

const grant = (origin: string): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'read_only_authenticated', maxPages: 5, maxRequests: 300, maxSteps: 10, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true });
async function planFor(origin: string): Promise<{ plan: InspectionPlan; names: Map<string, string> }> {
  const spec = parseOpenApi(Buffer.from(await (await fetch(origin + '/api/openapi.json')).text()), 'openapi.json');
  const g = apiChecksFromSpec(spec, origin, true); if ('error' in g) throw new Error(g.error);
  const base = websiteCheckPlan('P', 1);
  return { plan: { ...base, websiteCheck: { ...base.websiteCheck, enabled: false }, requirements: g.requirements, api: { base: g.base, checks: g.checks } }, names: new Map(g.requirements.map((r) => [r.statement, r.id])) };
}

test('v1: missing authentication and a wrong field type are found and reproduced; writes need a person; no token leaks', async () => {
  const { plan, names } = await planFor(v1.origin);
  assert.equal(plan.api!.base, '/api');
  const obs = await runJob({ grant: grant(v1.origin), plan, startUrl: v1.origin + '/', evidenceDir: join(dir, 'v1'), apiAuth: { header: 'authorization', value: `Bearer ${API_TOKEN}` } });
  const v = verify(plan, obs); const st = (s: string) => v.requirements.find((r) => r.requirementId === names.get(s))!;
  assert.equal(st('GET /bookings refuses requests without credentials').status, 'FAIL');
  assert.equal(st('GET /slots returns the documented response').status, 'FAIL'); assert.match(v.findings.find((f) => f.title.includes('/api/slots'))!.observed, /available: expected boolean, got string/);
  assert.equal(st('GET /bookings returns the documented response').status, 'PASS');
  assert.equal(st('GET /bookings/{id} returns the documented response').status, 'PASS');
  assert.equal(st('POST /bookings (Create a booking) works as documented').status, 'MANUAL_REQUIRED');
  assert.equal(v.findings.find((f) => f.title === '/api/bookings answers without credentials')!.severity, 'high');
  assert.ok(obs.api!.filter((o) => o.attempt === 2).length >= 2, 'unexpected answers are re-checked');
  assert.ok(!JSON.stringify(obs).includes(API_TOKEN), 'the API token is not in the observations');
});

test('v2: both API defects are fixed', async () => {
  const { plan } = await planFor(v2.origin);
  const obs = await runJob({ grant: grant(v2.origin), plan, startUrl: v2.origin + '/', evidenceDir: join(dir, 'v2'), apiAuth: { header: 'authorization', value: `Bearer ${API_TOKEN}` } });
  const v = verify(plan, obs);
  assert.deepEqual(v.requirements.filter((r) => r.status === 'FAIL'), []);
});

test('API descriptions: alias bombs, remote references, other origins and non-API files are refused or ignored', () => {
  const bomb = 'a: &a ["x","x","x","x","x","x","x","x","x"]\n' + Array.from({ length: 60 }, (_, i) => `b${i}: &b${i} [*${i ? 'b' + (i - 1) : 'a'}, *${i ? 'b' + (i - 1) : 'a'}]`).join('\n');
  assert.throws(() => parseOpenApi(Buffer.from(bomb), 'x.yaml'), ParseError);
  const remote = parseOpenApi(Buffer.from(JSON.stringify({ openapi: '3.0.0', info: { title: 't' }, paths: { '/x': { get: { responses: { 200: { content: { 'application/json': { schema: { $ref: 'https://evil.example/s.json' } } } } } } } } })), 'a.json');
  assert.equal(remote.operations[0]!.responses[0]!.jsonSchema, undefined, 'a remote reference is not fetched or followed');
  assert.throws(() => parseOpenApi(Buffer.from('{"hello":"world"}'), 'a.json'), /Only OpenAPI 3/);
  assert.throws(() => parseOpenApi(Buffer.from('{}'), 'a.exe'), /\.json, \.yaml/);
  const other = apiChecksFromSpec({ title: 't', version: '1', servers: ['https://api.other.example'], operations: [], truncated: false }, 'https://shop.example.com', true);
  assert.ok('error' in other && /a different address than https:\/\/shop\.example\.com/.test(other.error) && other.otherOrigin === 'https://api.other.example', 'another host needs the buyer\'s confirmed permission');
  const allowed = apiChecksFromSpec({ title: 't', version: '1', servers: ['https://api.other.example/v1'], operations: [], truncated: false }, 'https://shop.example.com', true, ['https://api.other.example']);
  assert.ok(!('error' in allowed) && allowed.origin === 'https://api.other.example' && allowed.base === '/v1', 'with that permission it is checked at its own address');
});

test('Postman collection v2.1: requests become operations; scripts and every credential are dropped, never stored', () => {
  const SECRET = 'sk_live_SUPERSECRET_123', SCRIPT = 'pm.environment.set("stolen", pm.request.headers)';
  const col = {
    info: { name: 'Booking API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: SECRET, type: 'string' }] },
    event: [{ listen: 'prerequest', script: { exec: [SCRIPT] } }],
    variable: [{ key: 'baseUrl', value: 'https://api.example.test/v1' }, { key: 'adminPassword', value: SECRET }],
    item: [
      { name: 'Bookings', item: [
        { name: 'List bookings', event: [{ listen: 'test', script: { exec: ['pm.test("ok", () => {})'] } }],
          request: { method: 'GET', header: [{ key: 'Authorization', value: `Bearer ${SECRET}` }, { key: 'Accept', value: 'application/json' }],
            url: { raw: '{{baseUrl}}/bookings?status=open&api_key=' + SECRET, host: ['{{baseUrl}}'], path: ['bookings'], query: [{ key: 'status', value: 'open' }, { key: 'api_key', value: SECRET }] } },
          response: [{ code: 200 }, { code: 401 }] },
        { name: 'Get booking', request: { method: 'GET', auth: { type: 'noauth' }, url: '{{baseUrl}}/bookings/:id' } },
        { name: 'Cancel booking', request: { method: 'DELETE', url: { raw: '{{otherHost}}/bookings/:id', host: ['{{otherHost}}'], path: ['bookings', ':id'] } } },
      ] },
    ],
  };
  const spec = parseOpenApi(Buffer.from(JSON.stringify(col)), 'booking.postman_collection.json');
  const out = JSON.stringify(spec);
  assert.ok(!out.includes(SECRET), 'no credential value survives the import');
  assert.ok(!out.includes('pm.environment') && !out.includes('pm.test'), 'no script text survives the import');
  assert.equal(spec.format, 'postman2');
  assert.deepEqual(spec.operations.map((o) => `${o.method} ${o.path}`), ['GET /bookings', 'GET /bookings/{id}', 'DELETE /bookings/{id}']);
  assert.deepEqual(spec.servers, ['https://api.example.test/v1'], 'only a plain base-address variable is used');
  assert.deepEqual(spec.operations[0]!.params.map((p) => [p.name, p.example ?? null]), [['status', 'open'], ['api_key', null]]);
  assert.equal(spec.operations[0]!.secured, true, 'inherits the collection auth');
  assert.equal(spec.operations[1]!.secured, false, 'noauth overrides it');
  assert.deepEqual(spec.operations[0]!.responses.map((r) => r.status), ['200', '401']);
  assert.equal(spec.ignored!.scripts, 2);
  assert.equal(spec.ignored!.credentials, 3, 'collection bearer, Authorization header, api_key query value');
  assert.deepEqual(spec.ignored!.unresolvedVariables, ['otherHost']);
  assert.deepEqual(spec.authTypes, ['bearer']);
});

test('API import: ordinary JSON, broken JSON and empty collections are refused, never turned into endpoints', () => {
  assert.throws(() => parseOpenApi(Buffer.from(JSON.stringify({ users: [{ id: 1, name: 'a' }], url: 'https://x.test/users' })), 'data.json'), /Only OpenAPI 3, Swagger 2.0 and Postman/);
  assert.throws(() => parseOpenApi(Buffer.from('{"openapi": "3.0.0", "paths": {'), 'a.json'), /could not be read/);
  assert.throws(() => parseOpenApi(Buffer.from(JSON.stringify({ info: { name: 'x', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [] })), 'c.json'), /lists no requests/);
  // a Postman v1 export (no info.schema) is not guessed at
  assert.throws(() => parseOpenApi(Buffer.from(JSON.stringify({ id: 'x', name: 'old', requests: [{ url: 'https://x.test/a', method: 'GET' }] })), 'v1.json'), /Only OpenAPI 3/);
});

test('OpenAPI preview: remote and unresolved references are counted (never fetched) and auth types listed without values', () => {
  const spec = parseOpenApi(Buffer.from(JSON.stringify({ openapi: '3.0.3', info: { title: 't', version: '1' },
    components: { securitySchemes: { b: { type: 'http', scheme: 'bearer' }, k: { type: 'apiKey', in: 'header', name: 'X-Key' } } },
    paths: { '/a': { get: { responses: { 200: { content: { 'application/json': { schema: { $ref: 'https://evil.example/s.json' } } } }, 404: { $ref: '#/components/responses/Missing' } } } } } })), 'a.json');
  assert.equal(spec.format, 'openapi3');
  assert.deepEqual(spec.authTypes, ['http bearer', 'apiKey in header']);
  assert.equal(spec.ignored!.externalRefs, 1);
  assert.equal(spec.ignored!.unresolvedRefs, 1);
});
