// OpenAPI 3.x / Swagger 2.0 reader for the no-network parser sandbox. Only local "#/..." references are followed (no
// remote fetches), with depth and size limits; YAML aliases are capped. The result is the small, closed ApiSpec shape.
import { parse as parseYaml } from 'yaml';
import type { ApiOperation, ApiSpec, JsonSchema } from '@tengvori/core';
import { ParseError } from './parse.js';

const MAX_BYTES = 2 * 1024 * 1024, MAX_OPS = 300, MAX_DEPTH = 20;
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseOpenApi(buf: Buffer, filename: string): ApiSpec {
  if (buf.length > MAX_BYTES) throw new ParseError('The API description is larger than 2 MB.');
  if (!/\.(json|ya?ml)$/i.test(filename)) throw new ParseError('Upload the API description as a .json, .yaml or .yml file.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); } catch { throw new ParseError('The API description must be UTF-8 text.'); }
  let doc: unknown;
  try { doc = text.trimStart().startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50, prettyErrors: false }); }
  catch { throw new ParseError('The API description could not be read as JSON or YAML.'); }
  if (!isObj(doc)) throw new ParseError('This is not an API description.');
  if (isPostman(doc)) return parsePostman(doc);
  const v3 = typeof doc.openapi === 'string' && doc.openapi.startsWith('3.'), v2 = doc.swagger === '2.0';
  if (!v3 && !v2) throw new ParseError('Only OpenAPI 3, Swagger 2.0 and Postman collection v2 descriptions are supported.');
  // references outside this document are never fetched; both kinds are counted for the preview
  const external = new Set<string>(), unresolved = new Set<string>();
  const deref = (v: unknown, depth = 0): unknown => {
    if (!isObj(v) || typeof v.$ref !== 'string') return v;
    if (!v.$ref.startsWith('#/')) { external.add(v.$ref.slice(0, 200)); return undefined; }
    if (depth > MAX_DEPTH) { unresolved.add(v.$ref.slice(0, 200)); return undefined; }
    let cur: unknown = doc;
    for (const part of v.$ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))) { if (!isObj(cur)) { unresolved.add(v.$ref.slice(0, 200)); return undefined; } cur = cur[part]; }
    if (cur === undefined) { unresolved.add(v.$ref.slice(0, 200)); return undefined; }
    return deref(cur, depth + 1);
  };
  const schema = (raw: unknown, depth = 0, seen = new Set<unknown>()): JsonSchema | undefined => {
    const s = deref(raw); if (!isObj(s) || depth > MAX_DEPTH || seen.has(s)) return undefined;
    const next = new Set(seen).add(s);
    if (Array.isArray(s.oneOf) || Array.isArray(s.anyOf) || s.not) return undefined;        // not checked: no false failures
    const out: JsonSchema = {};
    if (Array.isArray(s.allOf)) {
      for (const part of s.allOf) { const p = schema(part, depth + 1, next); if (!p) return undefined; Object.assign(out, { ...p, properties: { ...out.properties, ...p.properties }, required: [...(out.required ?? []), ...(p.required ?? [])] }); }
    }
    if (typeof s.type === 'string' || Array.isArray(s.type)) out.type = s.type as string | string[];
    if (s.nullable === true || s['x-nullable'] === true) out.nullable = true;
    if (Array.isArray(s.enum)) out.enum = s.enum.slice(0, 50);
    if (Array.isArray(s.required)) out.required = [...new Set([...(out.required ?? []), ...s.required.filter((x): x is string => typeof x === 'string')])];
    if (isObj(s.properties)) { out.properties = { ...out.properties }; for (const [k, p] of Object.entries(s.properties).slice(0, 200)) { const ps = schema(p, depth + 1, next); if (ps) out.properties[k] = ps; } }
    if (s.items !== undefined) { const it = schema(s.items, depth + 1, next); if (it) out.items = it; }
    return out;
  };
  const example = (p: Obj): string | undefined => {
    const s = (deref(p.schema) ?? {}) as Obj;
    const ex = p.example ?? (isObj(p.examples) ? (Object.values(p.examples).map((e) => (isObj(deref(e)) ? (deref(e) as Obj).value : undefined)).find((x) => x !== undefined)) : undefined) ?? s.example ?? s.default ?? (Array.isArray(s.enum) ? s.enum[0] : undefined) ?? p['x-example'];
    return ex === undefined || ex === null || typeof ex === 'object' ? undefined : String(ex).slice(0, 100);
  };
  const globalSecured = Array.isArray(doc.security) && doc.security.length > 0;
  const servers = v3 ? (Array.isArray(doc.servers) ? doc.servers.map((s) => (isObj(s) && typeof s.url === 'string' ? s.url : '')).filter(Boolean).slice(0, 5) : [])
    : typeof doc.host === 'string' ? [`${(Array.isArray(doc.schemes) && doc.schemes[0]) || 'https'}://${doc.host}${typeof doc.basePath === 'string' ? doc.basePath : ''}`] : typeof doc.basePath === 'string' ? [doc.basePath] : [];
  const ops: ApiOperation[] = []; let truncated = false;
  for (const [path, item] of Object.entries(isObj(doc.paths) ? doc.paths : {})) {
    const pi = deref(item); if (!isObj(pi) || !path.startsWith('/')) continue;
    const shared = Array.isArray(pi.parameters) ? pi.parameters : [];
    for (const m of METHODS) {
      const op = pi[m]; if (!isObj(op)) continue;
      if (ops.length >= MAX_OPS) { truncated = true; break; }
      const params = [...shared, ...(Array.isArray(op.parameters) ? op.parameters : [])].map((p) => deref(p)).filter(isObj)
        .filter((p) => p.in === 'path' || p.in === 'query').map((p) => ({ name: String(p.name).slice(0, 80), in: p.in as 'path' | 'query', required: p.in === 'path' || p.required === true, ...(example(p) !== undefined ? { example: example(p)! } : {}) }));
      const responses = Object.entries(isObj(op.responses) ? op.responses : {}).slice(0, 20).map(([status, r]) => {
        const rr = deref(r) as Obj | undefined; let js: JsonSchema | undefined;
        if (isObj(rr)) js = v3 ? (isObj(rr.content) && isObj(rr.content['application/json']) ? schema((rr.content['application/json'] as Obj).schema) : undefined) : schema(rr.schema);
        return { status: String(status), ...(js ? { jsonSchema: js } : {}) };
      });
      const secured = Array.isArray(op.security) ? op.security.length > 0 : globalSecured;
      ops.push({ method: m.toUpperCase(), path: path.slice(0, 300), ...(typeof op.operationId === 'string' ? { operationId: op.operationId.slice(0, 80) } : {}), ...(typeof op.summary === 'string' ? { summary: op.summary.slice(0, 120) } : {}), secured, params, responses });
    }
  }
  if (!ops.length) throw new ParseError('The API description lists no operations.');
  const info = isObj(doc.info) ? doc.info : {};
  const schemes = v3 ? (isObj(doc.components) && isObj((doc.components as Obj).securitySchemes) ? (doc.components as Obj).securitySchemes as Obj : {}) : isObj(doc.securityDefinitions) ? doc.securityDefinitions : {};
  const authTypes = [...new Set(Object.values(schemes).map((x) => deref(x)).filter(isObj).map((x) => String(x.type ?? '') + (x.scheme ? ` ${String(x.scheme)}` : '') + (x.in ? ` in ${String(x.in)}` : '')).filter(Boolean))].slice(0, 10).map((x) => x.slice(0, 60));
  return { title: String(info.title ?? 'API').slice(0, 120), version: String(info.version ?? '').slice(0, 40), servers, operations: ops, truncated,
    format: v3 ? 'openapi3' : 'swagger2', authTypes, ignored: { scripts: 0, credentials: 0, externalRefs: external.size, unresolvedRefs: unresolved.size, unresolvedVariables: [] } };
}

// ── Postman collection v2.0 / v2.1 ──
// A collection is read as data only: pre-request and test scripts are counted and dropped (never run, never stored),
// credentials (auth blocks, Authorization / API-key / cookie headers, token-like query values) are counted and dropped
// (keys are added separately into the vault), and collection variables are used only as a base URL, never otherwise.
const SECRET_HEADER = /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token)$/i;
const SECRET_QUERY = /^(api[_-]?key|key|token|access[_-]?token|secret|client[_-]?secret|password|sig|signature)$/i;
const isPostman = (doc: Obj) => isObj(doc.info) && typeof (doc.info as Obj).schema === 'string' && /schema\.(getpostman|postman)\.com\/json\/collection\/v2\.[01]/.test(String((doc.info as Obj).schema)) && Array.isArray(doc.item);

function parsePostman(doc: Obj): ApiSpec {
  const info = doc.info as Obj;
  let scripts = 0, credentials = 0, truncated = false;
  const unresolvedVars = new Set<string>(), authTypes = new Set<string>(), servers = new Set<string>();
  // only variables whose value is a plain http(s) base address are used, and only for the host part
  const baseVars = new Map<string, string>();
  for (const v of Array.isArray(doc.variable) ? doc.variable.slice(0, 200) : []) {
    if (isObj(v) && typeof v.key === 'string' && typeof v.value === 'string' && /^https?:\/\/[^\s/?#@]+(\/[^\s?#@]*)?$/i.test(v.value)) baseVars.set(v.key, v.value.replace(/\/+$/, ''));
  }
  const countScripts = (o: Obj) => { if (Array.isArray(o.event)) scripts += o.event.filter((e) => isObj(e) && isObj(e.script)).length; };
  const authOf = (a: unknown): string | null => {
    if (!isObj(a) || typeof a.type !== 'string') return null;
    if (a.type === 'noauth') return 'noauth';
    // a block with any filled-in value carried a credential; only its type is kept
    const block = a[a.type];
    if (Array.isArray(block) ? block.some((x) => isObj(x) && x.value !== undefined && x.value !== '') : isObj(block) && Object.keys(block).length) credentials++;
    authTypes.add(a.type.slice(0, 30));
    return a.type;
  };
  const collectionAuth = authOf(doc.auth);
  countScripts(doc);
  const ops: ApiOperation[] = [];
  const walk = (items: unknown[], inherited: string | null, depth: number) => {
    if (depth > 10) { truncated = true; return; }
    for (const it of items.slice(0, 1000)) {
      if (!isObj(it)) continue;
      countScripts(it);
      if (Array.isArray(it.item)) { walk(it.item, authOf(it.auth) ?? inherited, depth + 1); continue; }
      const rq = it.request; if (!isObj(rq) && typeof rq !== 'string') continue;
      if (ops.length >= MAX_OPS) { truncated = true; return; }
      const r: Obj = typeof rq === 'string' ? { url: rq, method: 'GET' } : rq;
      const method = String(r.method ?? 'GET').toUpperCase();
      if (!/^(GET|PUT|POST|DELETE|PATCH|HEAD|OPTIONS)$/.test(method)) continue;
      const auth = authOf(r.auth) ?? inherited;
      for (const hd of Array.isArray(r.header) ? r.header : []) if (isObj(hd) && typeof hd.key === 'string' && SECRET_HEADER.test(hd.key) && hd.value) credentials++;
      // URL: string or { raw, protocol, host[], path[], query[] }
      const u = isObj(r.url) ? r.url : { raw: typeof r.url === 'string' ? r.url : '' };
      const raw = String(u.raw ?? '');
      let hostPart = Array.isArray(u.host) ? u.host.join('.') : '', pathSegs: string[] = Array.isArray(u.path) ? u.path.map((x) => (isObj(x) ? String(x.value ?? '') : String(x))) : [];
      if (!hostPart || !pathSegs.length) {
        const m = /^(\{\{[^}]+\}\}|https?:\/\/[^/?#]+)?([^?#]*)/i.exec(raw.trim())!;
        if (!hostPart) hostPart = m[1] ?? '';
        if (!pathSegs.length) pathSegs = (m[2] ?? '').split('/').filter(Boolean);
      }
      // host: a base-address variable resolves; any other variable stays unresolved
      const hv = /^\{\{([^}]+)\}\}$/.exec(hostPart.trim());
      if (hv) { const b = baseVars.get(hv[1]!); if (b) servers.add(b); else unresolvedVars.add(hv[1]!.slice(0, 60)); }
      else if (/^https?:\/\//i.test(hostPart)) servers.add(hostPart.replace(/\/+$/, ''));
      else if (hostPart) servers.add(`${u.protocol === 'http' ? 'http' : 'https'}://${hostPart}`);
      const params: ApiOperation['params'] = [];
      const path = '/' + pathSegs.map((seg) => {
        const pv = /^:(\w{1,80})$/.exec(seg) ?? /^\{\{(\w{1,80})\}\}$/.exec(seg);
        if (pv) { if (!params.some((x) => x.name === pv[1])) params.push({ name: pv[1]!, in: 'path', required: true }); return `{${pv[1]}}`; }
        return seg.replace(/\{\{[^}]*\}\}/g, (x) => { unresolvedVars.add(x.slice(2, -2).slice(0, 60)); return x; });
      }).join('/');
      for (const q of Array.isArray(u.query) ? u.query.slice(0, 30) : []) {
        if (!isObj(q) || typeof q.key !== 'string' || q.disabled === true) continue;
        const secret = SECRET_QUERY.test(q.key);
        if (secret && q.value) credentials++;
        const ex = !secret && typeof q.value === 'string' && q.value && !/\{\{/.test(q.value) ? q.value.slice(0, 100) : undefined;
        params.push({ name: q.key.slice(0, 80), in: 'query', required: false, ...(ex !== undefined ? { example: ex } : {}) });
      }
      const responses = (Array.isArray(it.response) ? it.response : []).filter(isObj).map((x) => String(x.code ?? '')).filter((x) => /^\d{3}$/.test(x));
      ops.push({ method, path: path.slice(0, 300), ...(typeof it.name === 'string' ? { summary: it.name.slice(0, 120) } : {}), secured: !!auth && auth !== 'noauth', params, responses: [...new Set(responses)].slice(0, 20).map((status) => ({ status })) });
    }
  };
  walk(doc.item as unknown[], collectionAuth, 0);
  if (!ops.length) throw new ParseError('The Postman collection lists no requests.');
  return { title: String(info.name ?? 'API').slice(0, 120), version: '', servers: [...servers].slice(0, 5), operations: ops, truncated, format: 'postman2',
    authTypes: [...authTypes].filter((x) => x !== 'noauth').slice(0, 10), ignored: { scripts, credentials, externalRefs: 0, unresolvedRefs: 0, unresolvedVariables: [...unresolvedVars].slice(0, 20) } };
}
