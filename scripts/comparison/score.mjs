// Comparison kit scoring (phase 5). Scores result rows against kit/comparison/answer-key.json with 95% Wilson intervals.
//   node scripts/comparison/score.mjs                     scores the Tengvori guided path from the two published example
//                                                         reports (version 1 and version 2 of the fictional clinic app)
//   node scripts/comparison/score.mjs results.csv         scores rows in the results-template.csv format
// Output: a table per path and build, plus kit/comparison/score.json. Exposed development set: proves the scoring and
// the pipeline, not accuracy (see kit/comparison/README.md).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY = JSON.parse(readFileSync(join(ROOT, 'kit/comparison/answer-key.json'), 'utf8')).items;

export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, m = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - m), Math.min(1, c + m)];
}

/** Report requirement ids → answer-key items, for the published example plan (scripts/example-report.mjs). */
const MAP = {
  brokenLink: ['WC-AVAILABILITY'], jsError: ['WC-ERRORS'], phoneOverflow: ['WC-MOBILE', 'R-sow002'], imageAlt: ['WC-A11Y'],
  doubleBooking: ['R-sow001'], confirmation: ['R-sow001'], cancel: [], patientSeesStaffDashboard: ['RA-Patient-denied'],
  apiUnauthenticated: ['API-a5fed1', 'API-0470a0'], apiSlotsType: ['API-2bec53'],
};
/** A report's verdict on an answer-key item: defect if any mapped requirement failed, works if all mapped ones passed. */
export function verdictFromReport(report, item) {
  const ids = MAP[item] ?? []; const rs = ids.map((id) => report.requirements.find((r) => r.id === id)).filter(Boolean);
  if (!rs.length) return 'not_checked';
  if (rs.some((r) => r.status === 'FAIL')) return 'defect';
  if (rs.every((r) => r.status === 'PASS')) return 'works';
  return 'not_checked';
}

export function score(rows) {
  const out = [];
  for (const path of [...new Set(rows.map((r) => r.path))]) for (const build of ['v1', 'v2']) {
    const rs = rows.filter((r) => r.path === path && r.build === build); if (!rs.length) continue;
    const truth = (r) => KEY[r.item]?.[build];
    const defects = rs.filter((r) => truth(r) === 'defect'), healthy = rs.filter((r) => truth(r) === 'works');
    const found = defects.filter((r) => r.verdict === 'defect').length, accused = healthy.filter((r) => r.verdict === 'defect').length;
    const wrongPass = defects.filter((r) => r.verdict === 'works'), calledDefect = rs.filter((r) => r.verdict === 'defect').length;
    out.push({ path, build, label: rs[0].label,
      recall: { k: found, n: defects.length, ci: wilson(found, defects.length) },
      precision: { k: calledDefect - accused, n: calledDefect, ci: wilson(calledDefect - accused, calledDefect) },
      falseAccusations: accused, wrongPasses: wrongPass.length, criticalWrongPasses: wrongPass.filter((r) => KEY[r.item]?.critical).length,
      healthyVerified: { k: healthy.filter((r) => r.verdict === 'works').length, n: healthy.length },
      abstained: rs.filter((r) => r.verdict === 'not_checked' || r.verdict === 'unsupported').map((r) => r.item),
      missedDefects: defects.filter((r) => r.verdict !== 'defect').map((r) => r.item) });
  }
  // retest accuracy: items that are defects in v1, judged again in v2
  for (const path of [...new Set(rows.map((r) => r.path))]) {
    const v1 = rows.filter((r) => r.path === path && r.build === 'v1' && KEY[r.item]?.v1 === 'defect');
    const judged = v1.map((r) => rows.find((x) => x.path === path && x.build === 'v2' && x.item === r.item)).filter((x) => x && x.verdict !== 'not_checked' && x.verdict !== 'unsupported');
    const right = judged.filter((x) => x.verdict === KEY[x.item].v2).length;
    const s = out.find((o) => o.path === path && o.build === 'v2'); if (s) s.retest = { k: right, n: v1.length, judged: judged.length, ci: wilson(right, v1.length) };
  }
  return out;
}

const pct = (x) => (x.n ? `${x.k}/${x.n} (${Math.round((x.k / x.n) * 100)}%, 95% CI ${x.ci.map((v) => Math.round(v * 100)).join('–')}%)` : 'UNKNOWN (no items)');
function rowsFromExamples() {
  const rows = [];
  for (const [build, dir] of [['v1', 'synthetic'], ['v2', 'synthetic-v2']]) {
    const rep = JSON.parse(readFileSync(join(ROOT, 'apps/site/src/examples', dir, 'report.json'), 'utf8'));
    for (const item of Object.keys(KEY)) rows.push({ path: 'tengvori-guided', label: 'exposed', build, item, verdict: verdictFromReport(rep, item) });
  }
  return rows;
}
function rowsFromCsv(file) {
  const [head, ...lines] = readFileSync(file, 'utf8').trim().split(/\r?\n/); const cols = head.split(',');
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v.replace(/^"|"$/g, '')]))).filter((r) => r.verdict);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rows = process.argv[2] ? rowsFromCsv(process.argv[2]) : rowsFromExamples();
  const s = score(rows);
  for (const x of s) {
    console.log(`${x.path} ${x.build} [${x.label}] defects found ${pct(x.recall)}; precision ${pct(x.precision)}; false accusations ${x.falseAccusations}; wrong passes ${x.wrongPasses} (critical ${x.criticalWrongPasses}); healthy verified ${x.healthyVerified.k}/${x.healthyVerified.n}; not checked: ${x.abstained.join(', ') || 'none'}; missed: ${x.missedDefects.join(', ') || 'none'}${x.retest ? `; retest ${pct(x.retest)}` : ''}`);
  }
  if (!process.argv[2]) writeFileSync(join(ROOT, 'kit/comparison/score.json'), JSON.stringify({ note: 'exposed development set: the pipeline and scoring work; not an accuracy claim', generatedFrom: 'apps/site/src/examples/{synthetic,synthetic-v2}/report.json', results: s }, null, 1) + '\n');
}
