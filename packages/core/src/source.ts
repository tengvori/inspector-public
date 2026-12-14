// Source review verdicts: static facts read from the selected repositories at pinned commits (nothing executed).
// Source facts describe the code, not the running software; whether the deployed version is that code is recorded
// separately and is never assumed.
import type { Finding, Requirement, RequirementResult, SourceObservation } from './types.js';

/** Standard source requirements added when repositories are connected. */
export const SOURCE_REQUIREMENTS: Requirement[] = [
  { id: 'SC-SECRETS', statement: 'No secrets are committed to the repository', statementMn: 'Кодын санд нууц мэдээлэл commit хийгдээгүй', importance: 'critical', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'secrets' },
  { id: 'SC-ENV', statement: 'No environment files with settings are committed', statementMn: 'Тохиргоотой орчны файл commit хийгдээгүй', importance: 'important', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'env_files' },
  { id: 'SC-TESTS', statement: 'The repository contains automated tests', statementMn: 'Кодын санд автомат тест байгаа', importance: 'important', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'tests' },
  { id: 'SC-LOCK', statement: 'Dependencies are locked to exact versions', statementMn: 'Хамаарлууд яг тодорхой хувилбараар түгжигдсэн', importance: 'nice', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'lockfile' },
  { id: 'SC-README', statement: 'Setup instructions exist', statementMn: 'Суулгах заавар байгаа', importance: 'nice', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'readme' },
  { id: 'SC-BUILD', statement: 'Build configuration is part of the delivery', statementMn: 'Build хийх тохиргоо хүлээлгэн өгсөн кодонд байгаа', importance: 'nice', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'build' },
  { id: 'SC-ENVTEMPLATE', statement: 'An environment template documents the required settings', statementMn: 'Шаардлагатай тохиргоог тайлбарласан орчны загвар файл байгаа', importance: 'nice', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'env_template' },
  { id: 'SC-DEPLOYDOCS', statement: 'Deployment instructions are delivered', statementMn: 'Байршуулах (deploy) заавар хүлээлгэн өгсөн', importance: 'nice', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'deploy_docs' },
  { id: 'SC-COMPLETENESS', statement: 'The code has no unfinished work, placeholders, shipped mock data, empty error handlers or hard-coded business values', statementMn: 'Кодод дуусаагүй ажил, placeholder, mock өгөгдөл, хоосон алдаа барих блок, хатуу бичигдсэн бизнесийн утга байхгүй', importance: 'important', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'completeness' },
  { id: 'SC-DEPLOYED', statement: 'The deployed version is the reviewed commit', statementMn: 'Ажиллаж буй хувилбар нь шалгасан commit мөн', importance: 'important', source: { kind: 'default_check' }, method: 'source', sourceCheck: 'deployed' },
];

export function sourceResult(q: Requirement, src: SourceObservation | undefined, findings: Finding[]): RequirementResult {
  const res = (status: RequirementResult['status'], reason: string): RequirementResult => ({ requirementId: q.id, status, caseIds: [], reason });
  if (!src || !src.repos.length) return res('BLOCKED_ACCESS', 'no repository access was provided');
  const ok = src.repos.filter((r) => !r.error);
  if (!ok.length) return res('ERROR', src.repos[0]!.error ?? 'the repository could not be read');
  const where = (r: { repo: string; sha: string }) => `${r.repo}@${r.sha.slice(0, 12)}`;
  switch (q.sourceCheck) {
    case 'secrets': {
      const hits = ok.flatMap((r) => r.secrets.map((s) => ({ ...s, repo: r })));
      const partial = ok.map((r) => r.limitNote).filter(Boolean).join('; ');
      if (!hits.length) return res('PASS', `no secret-like values in ${ok.reduce((a, r) => a + r.scannedFiles, 0)} scanned configuration and text file(s)${partial ? ` (${partial})` : ''}`);
      findings.push({ id: 'S-SECRETS', title: `Secret-like values are committed (${hits.length})`, severity: 'critical', status: 'FAIL', requirementIds: [q.id], expected: 'No keys, tokens or passwords in the repository', observed: hits.slice(0, 8).map((x) => `${x.kind} in ${x.path}:${x.line}`).join('; '), where: hits.map((x) => where(x.repo)).filter((v, i, a) => a.indexOf(v) === i).join(', '), evidence: [], category: 'security_observation', confidence: 'deterministic',
        steps: hits.slice(0, 5).map((x) => `Open ${x.path} at line ${x.line} in ${where(x.repo)}`), remediation: 'Rotate every exposed key or password now, remove it from the repository and its history, and load secrets from the environment.',
        mn: { title: `Нууц мэдээлэл шиг утга commit хийгдсэн (${hits.length})`, expected: 'Кодын санд түлхүүр, token, нууц үг байхгүй', observed: hits.slice(0, 8).map((x) => `${x.kind} — ${x.path}:${x.line}`).join('; '), steps: hits.slice(0, 5).map((x) => `${where(x.repo)}-д ${x.path} файлын ${x.line}-р мөрийг нээнэ`), remediation: 'Ил гарсан бүх түлхүүр, нууц үгийг нэн даруй солиод кодын сан болон түүхээс устгаж, нууц мэдээллийг орчноос уншдаг болгох.' } });
      return res('FAIL', `${hits.length} secret-like value(s) found`);
    }
    case 'env_files': {
      const env = ok.flatMap((r) => r.envFiles.map((p) => `${p} (${where(r)})`));
      if (!env.length) return res('PASS', 'no committed environment files');
      findings.push({ id: 'S-ENV', title: 'Environment files are committed', severity: 'high', status: 'FAIL', requirementIds: [q.id], expected: 'Only example environment files are committed', observed: env.slice(0, 6).join('; '), where: env[0]!, evidence: [], category: 'security_observation', confidence: 'deterministic', remediation: 'Remove the files, add them to .gitignore and commit an example file without values.',
        mn: { title: 'Орчны файл commit хийгдсэн', expected: 'Зөвхөн жишээ орчны файл commit хийгдэнэ', observed: env.slice(0, 6).join('; '), remediation: 'Файлуудыг устгаж .gitignore-д нэмээд утгагүй жишээ файл commit хийх.' } });
      return res('FAIL', `${env.length} environment file(s)`);
    }
    case 'tests': { const n = ok.reduce((a, r) => a + r.testFiles, 0); return n ? res('PASS', `${n} test file(s) found (not run)`) : res('FAIL', 'no test files found'); }
    case 'lockfile': {
      const missing = ok.filter((r) => r.manifests.length && !r.lockfiles.length).map(where);
      return missing.length ? res('FAIL', `no lockfile in ${missing.join(', ')}`) : res(ok.some((r) => r.manifests.length) ? 'PASS' : 'NOT_APPLICABLE', ok.some((r) => r.manifests.length) ? 'every dependency manifest has a lockfile' : 'no dependency manifest found');
    }
    case 'readme': return ok.every((r) => r.readme) ? res('PASS', 'a README is present') : res('FAIL', 'no README found');
    case 'build': { const f = ok.flatMap((r) => r.structure?.buildFiles ?? []); return f.length ? res('PASS', `build configuration: ${f.slice(0, 4).join(', ')}`) : ok.some((r) => r.manifests.length) ? res('PASS', 'build steps in the dependency manifest') : res('FAIL', 'no build configuration found'); }
    case 'env_template': { const needs = ok.some((r) => r.envFiles.length || r.secrets.length || r.manifests.length); const t = ok.map((r) => r.structure?.envTemplate).find(Boolean); return t ? res('PASS', `environment template ${t}`) : needs ? res('FAIL', 'no .env.example (or similar) documents the settings the software needs') : res('NOT_APPLICABLE', 'no settings found'); }
    case 'deploy_docs': { const d = ok.map((r) => r.structure?.deployDocs).find(Boolean); return d ? res('PASS', `deployment notes in ${d}`) : res('FAIL', 'no deployment instructions found (DEPLOY.md, INSTALL.md or docs/…deploy…)'); }
    case 'completeness': {
      const m = ok.flatMap((r) => (r.markers ?? []).map((x) => ({ ...x, repo: r })));
      if (!m.length) return res('PASS', `no unfinished-work markers in ${ok.reduce((a, r) => a + r.scannedFiles, 0)} scanned file(s)`);
      const K: Record<string, [string, string]> = { todo: ['Unfinished-work markers (TODO/FIXME)', 'Дуусаагүй ажлын тэмдэглэгээ (TODO/FIXME)'], placeholder: ['Placeholder implementations', 'Хийгдээгүй placeholder'], mock_data: ['Mock or fake data in the delivered code', 'Үйлдвэрийн кодонд mock/хуурамч өгөгдөл'], empty_catch: ['Empty error handlers (errors are silently swallowed)', 'Хоосон алдаа барих блок (алдааг чимээгүй залгидаг)'], hardcoded_value: ['Hard-coded business values', 'Хатуу бичигдсэн бизнесийн утга'] };
      for (const kind of Object.keys(K)) {
        const hits = m.filter((x) => x.kind === kind); if (!hits.length) continue;
        // an observation for a person (severity info): it names file and line; it is not a confirmed defect of the running system
        findings.push({ id: `S-OBS-${kind}`, title: `${K[kind]![0]} (${hits.length})`, severity: 'info', status: 'FAIL', requirementIds: [q.id], expected: 'Delivered code is complete', observed: hits.slice(0, 8).map((x) => `${x.path}:${x.line} ${x.text}`).join('; '), where: where(hits[0]!.repo), evidence: [], category: 'functional', confidence: 'deterministic',
          steps: hits.slice(0, 5).map((x) => `Open ${x.path} at line ${x.line} in ${where(x.repo)}`), remediation: 'Ask the developer whether each place is finished; an observation is not a confirmed defect.',
          mn: { title: `${K[kind]![1]} (${hits.length})`, expected: 'Хүлээлгэн өгсөн код бүрэн', observed: hits.slice(0, 8).map((x) => `${x.path}:${x.line} ${x.text}`).join('; '), remediation: 'Хөгжүүлэгчээс газар бүр дууссан эсэхийг асууна уу; ажиглалт нь батлагдсан алдаа биш.' } });
      }
      return res('MANUAL_REQUIRED', `${m.length} observation(s) listed with file and line for a person to review (not confirmed defects)`);
    }
    case 'deployed': return src.deployed.state === 'declared' ? res('MANUAL_REQUIRED', `declared by the developer as ${src.deployed.commit?.slice(0, 12)}; not verified`) : res('NOT_TESTED', 'the deployed version could not be tied to a commit');
    default: return res('MANUAL_REQUIRED', 'needs a person to compare with the code');
  }
}
