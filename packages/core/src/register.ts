// Obligation register (phase 4.6): one row per obligation the buyer's documents contain, from the clause to its latest
// verdict, with exactly one state and, for every state short of verified, the reason and the next action. Pure and
// deterministic; it reads what the documents, approvals, readiness and reports already say and never changes a verdict:
//   - no PASS from absent evidence (only a passing check gives "verified");
//   - no FAIL from failed discovery ("not found" and "possible gap" are never failures);
//   - a machine failure a person still has to decide is "human review", not a confirmed failure;
//   - critical obligations that are not verified stay listed on their own, whatever the overall coverage.
import type { Result } from './types.js';

export type RegisterState = 'verified' | 'confirmed_failure' | 'human_review' | 'blocked' | 'not_found' | 'possible_gap' | 'untested' | 'out_of_scope';
export type NextAction = 'none' | 'fix_and_retest' | 'review_finding' | 'give_access' | 'recovery_run' | 'locate_feature' | 'add_check' | 'run_inspection' | 'person_judges' | 'decide_inclusion' | 'clarify';
export type Readiness = 'ready' | 'website_check' | 'no_check' | 'needs_access' | 'needs_person';
export interface RegisterInput {
  /** every requirement or possible requirement found in the buyer's documents; `approved` when it is in the approved list */
  documentItems: { id: string; excerpt: string; candidate?: 'potential' | 'ambiguous'; approved: boolean; importance?: string }[];
  /** the approved requirements (from documents and typed by the buyer) with their readiness for the next inspection */
  requirements: { id: string; statement: string; importance: string; readiness: Readiness; unclear?: boolean }[];
  /** reports, newest first; only buyer requirements are read */
  runs: { jobId: string; at: string; stopReason?: string; requirements: { id: string; status: Result; reason: string; state?: string; label?: string }[] }[];
  /** what the latest inspection saw (paths, titles, control names, readable text), for possible gaps */
  inventory?: { pages: { path: string; title?: string; controls?: { name?: string }[]; text?: string }[] } | null;
}
export interface RegisterRow {
  id: string; statement: string; importance: string; state: RegisterState; reason: string; next: NextAction;
  last?: { jobId: string; at: string; status: Result };
  /** against the previous inspection that checked it */
  trend?: 'fixed' | 'regressed' | 'persistent' | 'new_failure' | 'still_verified';
}
export interface Register {
  rows: RegisterRow[];
  /** exact counts: found in documents (plus typed requirements), approved, with a check that can run, attempted by an inspection, verified */
  funnel: { found: number; approved: number; testable: number; attempted: number; proven: number };
  byState: Record<RegisterState, number>;
  criticalOpen: RegisterRow[];
}

const BLOCKED = /access|credential|sign-?in|log ?in|password|permission|test account|not approved|not open|revoked|expired|second step|outside the authorised scope|blocked/i;
const OURS = /tengvori|worker|broker|proxy|time budget|timed? ?out|could not run|platform|provider/i;
const NOT_FOUND = /not found|could not (?:be )?f(?:ind|ound)|no (?:such )?(?:element|control|link|button|page)|did not appear|was not visible|never appeared|no matching|404/i;
const STOP = new Set('the a an and or of to in on for with by at from as is are be will shall must should can may not no this that each every any all its their our your which who when if than then there per via into within up out has have was were been after before also only able customers customer users user page site system software'.split(' '));
const keywords = (s: string) => [...new Set(s.toLowerCase().replace(/[^\p{L}\d\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w)))];

export function obligationRegister(input: RegisterInput): Register {
  const approvedIds = new Set(input.requirements.map((r) => r.id));
  const seen = input.inventory?.pages.length ? input.inventory.pages.map((p) => [p.path, p.title ?? '', ...(p.controls ?? []).map((c) => c.name ?? ''), p.text ?? ''].join(' ').toLowerCase()).join('\n') : null;
  const rows: RegisterRow[] = [];
  for (const q of input.requirements) {
    const results = input.runs.map((r) => ({ run: r, x: r.requirements.find((y) => y.id === q.id) })).filter((r) => r.x);
    const cur = results[0]; const prev = results[1];
    const row: RegisterRow = { id: q.id, statement: q.statement, importance: q.importance, state: 'untested', reason: '', next: 'run_inspection', ...(cur ? { last: { jobId: cur.run.jobId, at: cur.run.at, status: cur.x!.status } } : {}) };
    const st = cur?.x?.status; const why = cur?.x?.reason ?? '';
    if (!cur) {
      Object.assign(row, q.readiness === 'needs_person' ? { state: 'untested', reason: 'only a person can judge it', next: 'person_judges' }
        : q.readiness === 'needs_access' ? { state: 'blocked', reason: 'the check needs test access or an approved test-data change', next: 'give_access' }
        : q.readiness === 'no_check' ? { state: 'untested', reason: 'no approved check covers it yet', next: 'add_check' }
        : { state: 'untested', reason: 'not inspected yet', next: 'run_inspection' });
    } else if (st === 'PASS') Object.assign(row, { state: 'verified', reason: why || 'a passing check showed it', next: 'none' });
    else if (st === 'FAIL') Object.assign(row, cur.x!.state === 'rejected' ? { state: 'untested', reason: 'a person rejected the machine failure; it is not verified either', next: 'run_inspection' }
      : cur.x!.state === 'under_review' || cur.x!.state === 'needs_evidence' || cur.x!.label === 'observed' || cur.x!.label === 'suggested'
      ? { state: 'human_review', reason: why || 'a machine failure a person has to decide', next: 'review_finding' }
      : { state: 'confirmed_failure', reason: why, next: 'fix_and_retest' });
    else if (st === 'MANUAL_REQUIRED') Object.assign(row, { state: 'untested', reason: why || 'only a person can judge it', next: 'person_judges' });
    else if (st === 'NOT_APPLICABLE') Object.assign(row, { state: 'out_of_scope', reason: why || 'not applicable to this software', next: 'none' });
    // run 3: an undecided check that names a person (a status label instead of a confirmation) goes to a person, like a disputed failure
    else if (st === 'INCONCLUSIVE' && /a person should decide/i.test(why)) Object.assign(row, { state: 'human_review', reason: why, next: 'review_finding' });
    else if (st === 'BLOCKED_ACCESS' || BLOCKED.test(why)) Object.assign(row, { state: 'blocked', reason: why, next: 'give_access' });
    else if (OURS.test(why) || OURS.test(cur.run.stopReason ?? '')) Object.assign(row, { state: 'blocked', reason: why || 'the inspection stopped on our side', next: 'recovery_run' });
    else if (NOT_FOUND.test(why)) Object.assign(row, { state: 'not_found', reason: why, next: 'locate_feature' });
    else Object.assign(row, { state: 'untested', reason: why || 'not verified', next: q.readiness === 'no_check' ? 'add_check' : 'run_inspection' });
    // a possible gap: the latest inspection read pages but none of them mentions what the requirement is about. It is a
    // question for the developer ("where is it?"), never a failure: discovery can miss a feature behind a sign-in or a menu.
    if ((row.state === 'not_found' || (row.state === 'untested' && row.next !== 'person_judges')) && seen) {
      const k = keywords(q.statement); const hits = k.filter((w) => seen.includes(w));
      if (k.length >= 2 && hits.length / k.length < 0.34) Object.assign(row, { state: 'possible_gap', reason: `none of the ${input.inventory!.pages.length} page(s) the last inspection read mention ${k.filter((w) => !hits.includes(w)).slice(0, 3).map((w) => `"${w}"`).join(', ')}; it may be missing or outside what was inspected`, next: 'locate_feature' });
    }
    if (q.unclear && row.state !== 'verified' && row.state !== 'confirmed_failure') { row.next = 'clarify'; row.reason = `${row.reason ? `${row.reason}; ` : ''}its wording was approved as unclear`; }
    if (cur && prev) {
      const a = prev.x!.status, b = cur.x!.status;
      row.trend = a === 'FAIL' && b === 'PASS' ? 'fixed' : a === 'PASS' && b === 'FAIL' ? 'regressed' : a === 'FAIL' && b === 'FAIL' ? 'persistent' : a === 'PASS' && b === 'PASS' ? 'still_verified' : b === 'FAIL' ? 'new_failure' : undefined;
      if (!row.trend) delete row.trend;
    } else if (cur && cur.x!.status === 'FAIL') row.trend = 'new_failure';
    rows.push(row);
  }
  // found in documents but left out by the buyer (out of scope), or still undecided (a decision is needed)
  const docOnly = input.documentItems.filter((d) => !d.approved && !approvedIds.has(d.id));
  for (const d of docOnly) rows.push({ id: d.id, statement: d.excerpt, importance: d.importance ?? 'important', state: d.candidate ? 'human_review' : 'out_of_scope', reason: d.candidate ? (d.candidate === 'ambiguous' ? 'an unclear sentence that may be a requirement: decide what it means or leave it out' : 'a sentence that may be a requirement: include it or leave it out') : 'found in the document and left out of the approved requirements', next: d.candidate ? 'decide_inclusion' : 'none' });
  const byState = Object.fromEntries((['verified', 'confirmed_failure', 'human_review', 'blocked', 'not_found', 'possible_gap', 'untested', 'out_of_scope'] as RegisterState[]).map((s) => [s, rows.filter((r) => r.state === s).length])) as Record<RegisterState, number>;
  const approvedRows = rows.filter((r) => approvedIds.has(r.id));
  const typed = input.requirements.filter((r) => !input.documentItems.some((d) => d.id === r.id)).length;
  return {
    rows, byState,
    funnel: { found: input.documentItems.length + typed, approved: input.requirements.length, testable: input.requirements.filter((r) => r.readiness === 'ready' || r.readiness === 'website_check').length,
      attempted: approvedRows.filter((r) => r.last && !['NOT_TESTED', 'CANCELLED'].includes(r.last.status)).length, proven: approvedRows.filter((r) => r.state === 'verified').length },
    criticalOpen: approvedRows.filter((r) => r.importance === 'critical' && r.state !== 'verified'),
  };
}
