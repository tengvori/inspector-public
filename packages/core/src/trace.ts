// Requirement-to-evidence traceability across channels (directive 2026-12-13 §5). For every approved promise of every
// requirement the buyer approved: which evidence shows it, which contradicts it, and which could not be obtained —
// browser assertions (runtime), documented read-only API observations (runtime), static source review (static, with the
// deployed version verified, declared or unknown) and a person's review (human). Nothing here decides a verdict; it
// records what the verdicts rest on, in one typed shape.
import { failureLinks } from './obligations.js';
import type { InspectionPlan, Observations } from './types.js';
import type { Verified } from './verifier.js';

export type TraceChannel = 'browser' | 'api' | 'source' | 'human';
export interface TraceEvidence {
  channel: TraceChannel; nature: 'runtime' | 'static' | 'human';
  /** case#assertion, API check id, repo@commit:path, or review decision */
  ref: string; says: 'shows' | 'contradicts' | 'unavailable'; detail: string;
  /** static evidence only: whether the reviewed commit is the one running */
  deployed?: 'verified' | 'declared' | 'unknown';
  evidence?: string[];
}
export interface TraceRow { requirementId: string; obligationId: string | null; promise: string; mandatory: boolean; status: 'shown' | 'contradicted' | 'not_shown' | 'unavailable'; evidence: TraceEvidence[] }
export interface HumanDecision { kind: 'requirement' | 'finding'; id: string; requirementIds: string[]; decision: 'confirmed' | 'rejected' | 'needs_evidence'; reason: string; at: string }

export const traceStatus = (ev: TraceEvidence[]): TraceRow['status'] => {
  const rejected = ev.some((e) => e.channel === 'human' && /^review rejected/.test(e.ref));
  const machine = ev.filter((e) => e.channel !== 'human');
  if (!rejected && machine.some((e) => e.says === 'contradicts')) return 'contradicted';
  if (!rejected && machine.some((e) => e.says === 'shows')) return 'shown';
  return machine.length && machine.every((e) => e.says === 'unavailable') ? 'unavailable' : 'not_shown';
};

export function traceability(plan: InspectionPlan, obs: Observations, v: Verified, human: HumanDecision[] = []): TraceRow[] {
  const rows: TraceRow[] = [];
  const evidenceOf = (caseId: string, index: number) => [...new Set(obs.cases.filter((o) => o.caseId === caseId).flatMap((o) => o.assertions.filter((a) => a.index === index && a.evidence).map((a) => a.evidence!)))];
  const failedLinks = new Map<string, TraceEvidence[]>();
  for (const c of plan.cases.filter((x) => !x.explore)) {
    if (v.cases.find((x) => x.caseId === c.id)?.status !== 'FAIL') continue;
    const last = obs.cases.filter((o) => o.caseId === c.id).sort((a, b) => a.attempt - b.attempt)[0];
    for (const l of failureLinks(plan, c, (last?.assertions ?? []).filter((a) => a.observed === false).map((a) => a.index))) {
      const key = l.obligation ?? `${c.requirementIds[0]}:`;
      const list = failedLinks.get(key) ?? []; list.push({ channel: 'browser', nature: 'runtime', ref: `${c.id}#${l.index + 1}`, says: 'contradicts', detail: l.why, evidence: evidenceOf(c.id, l.index) }); failedLinks.set(key, list);
    }
  }
  for (const q of plan.requirements.filter((r) => r.source.kind !== 'default_check')) {
    const r = v.requirements.find((x) => x.requirementId === q.id); if (!r) continue;
    const hum = human.filter((d) => d.requirementIds.includes(q.id)).map((d): TraceEvidence => ({ channel: 'human', nature: 'human', ref: `review ${d.decision} (${d.kind} ${d.id})`, says: d.decision === 'confirmed' ? (r.status === 'FAIL' ? 'contradicts' : 'shows') : 'unavailable', detail: d.reason }));
    if (q.method === 'browser' && r.obligations?.length) {
      for (const o of r.obligations) {
        const ev: TraceEvidence[] = [];
        if (o.covered && o.by) { const [cid, n] = o.by.split('#'); ev.push({ channel: 'browser', nature: 'runtime', ref: o.by, says: 'shows', detail: o.why, evidence: evidenceOf(cid!, Number(n) - 1) }); }
        ev.push(...(failedLinks.get(o.id) ?? []));
        const ob = (plan.obligations ?? []).find((x) => x.id === o.id);
        if (!ev.length && ob && ob.evidence !== 'browser') ev.push({ channel: ob.evidence === 'api' ? 'api' : ob.evidence === 'source' ? 'source' : 'human', nature: ob.evidence === 'source' ? 'static' : ob.evidence === 'manual' ? 'human' : 'runtime', ref: '-', says: 'unavailable', detail: `needs ${ob.evidence} evidence, which is not linked to promises yet` });
        if (!ev.length) ev.push({ channel: 'browser', nature: 'runtime', ref: '-', says: 'unavailable', detail: o.why });
        ev.push(...hum);
        rows.push({ requirementId: q.id, obligationId: o.id, promise: o.text, mandatory: o.mandatory, status: traceStatus(ev), evidence: ev });
      }
      continue;
    }
    const ev: TraceEvidence[] = [];
    if (q.method === 'browser') {
      for (const cid of r.caseIds) { const st = v.cases.find((x) => x.caseId === cid)?.status; ev.push({ channel: 'browser', nature: 'runtime', ref: cid, says: st === 'PASS' ? 'shows' : st === 'FAIL' ? 'contradicts' : 'unavailable', detail: v.cases.find((x) => x.caseId === cid)?.reason ?? r.reason }); }
    } else if (q.method === 'access') {
      ev.push({ channel: 'browser', nature: 'runtime', ref: `access ${q.accessCheck?.role ?? ''} ${q.accessCheck?.kind ?? ''}`.trim(), says: r.status === 'PASS' ? 'shows' : r.status === 'FAIL' ? 'contradicts' : 'unavailable', detail: r.reason,
        evidence: (obs.access ?? []).filter((a) => a.role === q.accessCheck?.role && a.evidence).map((a) => a.evidence!).slice(0, 6) });
    } else if (q.method === 'api') {
      for (const id of q.apiChecks ?? []) {
        const c = plan.api?.checks.find((x) => x.id === id); const o = (obs.api ?? []).filter((x) => x.checkId === id).sort((a, b) => b.attempt - a.attempt)[0];
        ev.push(!c || !o ? { channel: 'api', nature: 'runtime', ref: id, says: 'unavailable', detail: !c ? 'the check was not run (no API access or not approved)' : 'no answer was recorded' }
          : { channel: 'api', nature: 'runtime', ref: `${id} ${c.method} ${c.path}`, says: o.status !== null && c.expectStatus.includes(o.status) && !o.schemaErrors.length ? 'shows' : o.error && o.status === null ? 'unavailable' : 'contradicts', detail: o.status === null ? o.error ?? 'no answer' : `HTTP ${o.status}${o.schemaErrors.length ? `; ${o.schemaErrors[0]}` : ''}` });
      }
      if (!(q.apiChecks ?? []).length) ev.push({ channel: 'api', nature: 'runtime', ref: '-', says: 'unavailable', detail: 'no API check covers it' });
    } else if (q.method === 'source') {
      const repos = (obs.source?.repos ?? []).filter((x) => !x.error);
      const deployed: TraceEvidence['deployed'] = obs.source?.deployed.state === 'declared' ? 'declared' : 'unknown';
      if (!repos.length) ev.push({ channel: 'source', nature: 'static', ref: '-', says: 'unavailable', detail: obs.source ? 'the repository could not be read' : 'no repository access was provided' });
      for (const x of repos) ev.push({ channel: 'source', nature: 'static', ref: `${x.repo}@${x.sha.slice(0, 12)}${q.sourceCheck === 'secrets' && x.secrets[0] ? `:${x.secrets[0].path}:${x.secrets[0].line}` : ''}`, says: r.status === 'PASS' ? 'shows' : r.status === 'FAIL' ? 'contradicts' : 'unavailable', detail: r.reason, deployed });
    } else {
      ev.push({ channel: 'browser', nature: 'runtime', ref: '-', says: r.status === 'PASS' ? 'shows' : r.status === 'FAIL' ? 'contradicts' : 'unavailable', detail: r.reason });
    }
    ev.push(...hum);
    rows.push({ requirementId: q.id, obligationId: null, promise: q.statement, mandatory: true, status: traceStatus(ev), evidence: ev });
  }
  return rows;
}
