// Headless report state shared by the three directions (each renders it differently).
import { useMemo, useState } from 'react';
import { GROUPS, RUNS, finding, ordered, verdict, type Finding, type Requirement, type Run, type Verdict } from './data';

export type Filter = 'all' | Verdict;

export function useReport(initial: { ver?: 'v1' | 'v2'; id?: string } = {}) {
  const [ver, setVer] = useState<'v1' | 'v2'>(initial.ver ?? 'v1');
  const [filter, setFilter] = useState<Filter>('all');
  const run: Run = RUNS[ver];
  const all = useMemo(() => ordered(run.requirements), [run]);
  const list = useMemo(() => (filter === 'all' ? all : all.filter((r) => verdict(r.status) === filter)), [all, filter]);
  const [sel, setSel] = useState<string>(initial.id ?? all[0].id);
  const current: Requirement = run.requirements.find((r) => r.id === sel) ?? list[0] ?? all[0];
  const findings: Finding[] = current.findings.map((id) => finding(run, id)).filter((f): f is Finding => !!f);
  const idx = list.findIndex((r) => r.id === current.id);
  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, items: list.filter((r) => g.match(r.id)) })).filter((g) => g.items.length), [list]);
  const counts: Record<Filter, number> = { all: all.length, failed: run.counts.failed, unchecked: run.counts.notVerified, verified: run.counts.verified };
  const other = RUNS[ver === 'v1' ? 'v2' : 'v1'].requirements.find((r) => r.id === current.id)!;
  return {
    ver, setVer, run, filter, setFilter: (f: Filter) => { setFilter(f); const first = (f === 'all' ? all : all.filter((r) => verdict(r.status) === f))[0]; if (first) setSel(first.id); },
    list, groups, counts, current, findings, sel: current.id, select: setSel,
    next: () => list[idx + 1] && setSel(list[idx + 1].id), prev: () => list[idx - 1] && setSel(list[idx - 1].id), hasNext: idx < list.length - 1, hasPrev: idx > 0, idx,
    retest: { v1: verdict(RUNS.v1.requirements.find((r) => r.id === current.id)!.status), v2: verdict(RUNS.v2.requirements.find((r) => r.id === current.id)!.status), other },
  };
}
export type ReportState = ReturnType<typeof useReport>;

/** Synthetic activity derived from the two runs' timestamps (no invented events). */
export const ACTIVITY = [
  { at: RUNS.v1.generatedAt, kind: 'report', ver: 'v1' },
  { at: RUNS.v2.generatedAt, kind: 'retest', ver: 'v2' },
] as const;
