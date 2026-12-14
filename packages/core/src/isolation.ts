// Requirement isolation (directive 2026-12-14b §1).
//
// A test case may serve several requirements ("Mug opens from the list and shows its list price" serves "every product
// page works" and "list and page prices agree"), but every assertion speaks only for the promise it can show. Which
// requirement owns an assertion is decided here by code, never by the requirement ids or the "covers" claims a model
// wrote: the assertion must be able to show one of that requirement's obligations (linkPlausible: the requirement's own
// words, its independently computed or approved test-data value, the record the case acted on, the action it performs),
// and the case must act as the person the requirement is about.
//
// Consequences:
//   - an assertion that shows only another requirement's expected value (its oracle or approved test-data value) is
//     removed from the case before it runs (isolateCases): it was inserted into the wrong case;
//   - a failed assertion counts against a requirement only when that requirement owns it (requirementFailure). A price
//     check of S6 inside a case that also serves S5 fails S6, never S5 (the 2026-12-14 S5 false finding);
//   - page health (HTTP status, script errors) is a precondition shared by every requirement the case serves.
import { linkPlausible, oracleValues, sameWord, words } from './obligations.js';
import type { OracleValue } from './oracle.js';
import type { InspectionPlan, Obligation, Requirement, TestCase } from './types.js';

export interface AssertionOwner {
  index: number;
  /** requirements of this case the assertion can show */
  owners: string[];
  /** requirements of the plan, outside this case, that only explain it */
  foreign: string[];
  /** page health, shared by every requirement of the case */
  shared: boolean;
  why: string;
}

const SHARED = new Set(['httpOk', 'noConsoleErrors']);
const VALUE_LINK = /independently computed|approved test-data/;
type Values = Map<string, OracleValue | { error: string }>;
const valueOf = (values: Values, o: Obligation) => { const v = values.get(o.id); return v && !('error' in v) ? v : undefined; };

/** Test roles of the plan that a requirement names ("Staff can see every booking" names Staff). */
export function namedRoles(plan: Pick<InspectionPlan, 'access' | 'cases'>, q: Pick<Requirement, 'statement'>): string[] {
  const roles = [...new Set([...(plan.access ?? []).map((a) => a.role), ...plan.cases.map((c) => c.role).filter((r): r is string => !!r)])];
  const said = words(q.statement);
  return roles.filter((r) => { const rw = words(r); return rw.length > 0 && rw.every((w) => said.some((s) => sameWord(s, w))); });
}

/** Why case `c` cannot show obligation `o` as the person the requirement is about, if it cannot. A refusal or permission
 *  is tested as somebody else on purpose ("patients cannot open the staff page"), so it binds no actor. */
function actorProblem(plan: InspectionPlan, q: Requirement, o: Obligation, c: TestCase): string | null {
  if (o.kind === 'refusal' || o.kind === 'permission') return null;
  const named = namedRoles(plan, q);
  if (!named.length || named.includes(c.role ?? '')) return null;
  return `${q.id} is about ${named.join(' or ')}, but the case acts as ${c.role ?? 'an anonymous visitor'}`;
}

/** Which requirements each assertion of case `c` belongs to. Requirements without compiled obligations (plans made
 *  without the compiler) cannot be told apart: every requirement of the case owns every assertion, as before. */
export function assertionOwners(plan: InspectionPlan, c: TestCase, values: Values = oracleValues(plan)): AssertionOwner[] {
  const obs = plan.obligations ?? [];
  const compiled = new Set(obs.map((o) => o.requirementId));
  const legacy = c.requirementIds.filter((id) => !compiled.has(id));
  return c.assertions.map((a, i) => {
    if (SHARED.has(a.kind)) return { index: i, owners: [...c.requirementIds], foreign: [], shared: true, why: 'page health: a precondition of every requirement the case serves' };
    const owners: string[] = [...legacy], foreign: string[] = [], whys: string[] = [];
    for (const q of plan.requirements) {
      if (!compiled.has(q.id)) continue;
      const mine = c.requirementIds.includes(q.id);
      let hit: string | null = null, valued = false, blocked: string | null = null;
      for (const o of obs.filter((x) => x.requirementId === q.id)) {
        const l = linkPlausible(o, c, i, valueOf(values, o), plan.syntheticValues, plan.fixtureFacts ?? {});
        if (!l.ok) continue;
        const actor = actorProblem(plan, q, o, c);
        if (actor) { blocked ??= actor; continue; }
        hit ??= `${o.id}: ${l.why}`;
        if (VALUE_LINK.test(l.why)) { valued = true; hit = `${o.id}: ${l.why}`; break; }
      }
      // another requirement claims an assertion only by its own expected value (computed independently or approved test
      // data). Shared words do not: requirements of one application share their vocabulary ("Booked" is about the
      // schedule of C4 and also shares a word with "book a free time" of C1), and a generic link ("something is absent",
      // "the action ran") fits every refusal or action of the plan.
      if (hit && mine) { owners.push(q.id); whys.push(hit); }
      else if (hit && valued) foreign.push(q.id);
      else if (blocked && mine) whys.push(blocked);
    }
    const why = owners.length ? whys.join('; ') || 'no compiled promises to tell requirements apart'
      : foreign.length ? `shows only a promise of ${foreign.join(', ')}, which this case does not serve`
      : whys.join('; ') || 'shows no promise of the requirements this case serves';
    return { index: i, owners, foreign, shared: false, why };
  });
}

export interface IsolationChange { caseId: string; removedAssertions: { index: number; assertion: string; belongsTo: string[] }[] }

/**
 * Before a plan runs: take out of every case the assertions that show only the expected value of a requirement the case
 * does not serve. Requirement ids stay as the planner set them: dropping one would hand a check written for it to the
 * case's other requirement. "covers" is renumbered.
 */
export function isolateCases(plan: InspectionPlan): { plan: InspectionPlan; changes: IsolationChange[] } {
  const values = oracleValues(plan);
  const changes: IsolationChange[] = [];
  const cases = plan.cases.map((c) => {
    if (c.explore) return c;
    const drop = assertionOwners(plan, c, values).filter((o) => !o.shared && !o.owners.length && o.foreign.length);
    if (!drop.length) return c;
    const keep = c.assertions.map((_, i) => i).filter((i) => !drop.some((d) => d.index === i));
    const renum = new Map(keep.map((oldI, newI) => [oldI, newI]));
    changes.push({ caseId: c.id, removedAssertions: drop.map((d) => ({ index: d.index, assertion: JSON.stringify(c.assertions[d.index]), belongsTo: d.foreign })) });
    const covers = c.covers?.map((x) => ({ ...x, assertions: x.assertions.filter((i) => renum.has(i)).map((i) => renum.get(i)!) })).filter((x) => x.assertions.length);
    return { ...c, assertions: keep.map((i) => c.assertions[i]!), ...(c.covers ? { covers } : {}) };
  });
  return { plan: { ...plan, cases }, changes };
}

/** Does a failed assertion count against requirement `q`? Only when `q` owns it. A check no requirement of the case can
 *  claim counts against the case's requirement only when the case serves exactly one (the evidence review then judges
 *  that weak link); in a case serving several it cannot be told which requirement it speaks about, so it decides none. */
export function countsAgainst(o: AssertionOwner, q: string, c: TestCase): boolean {
  if (o.owners.includes(q)) return true;
  return !o.owners.length && !o.foreign.length && c.requirementIds.length === 1 && c.requirementIds[0] === q;
}

/** The failed assertions of a case that count against requirement `q`, and why the others do not. */
export function requirementFailure(own: AssertionOwner[], failed: number[], q: string, c: TestCase): { against: number[]; elsewhere: string } {
  const against = failed.filter((i) => own[i] && countsAgainst(own[i]!, q, c));
  const others = failed.filter((i) => !against.includes(i)).map((i) => {
    const o = own[i]; const to = o ? [...o.owners, ...o.foreign].filter((x) => x !== q) : [];
    return `check ${i + 1} ${to.length ? `belongs to ${[...new Set(to)].join(', ')}` : 'shows no promise of this requirement'}`;
  });
  return { against, elsewhere: others.join('; ') };
}
