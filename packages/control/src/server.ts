// Production entry: control plane HTTP server, optionally with an in-process worker (WORKER=inprocess).
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { leaseJob, openDb } from './db.js';
import { createApp } from './app.js';
import { smtpMailer } from './mail.js';
import { workerLoop } from './worker.js';
import { orchestrateOnce } from './agentjob.js';
import { aiRuntime, anthropic } from './aiops.js';
import { Vault } from './vault.js';
import { pumpDocuments } from './documents.js';
import { sweepEvidenceParts } from './capture.js';
import { purgeExpired } from './handover.js';
import { purgeRetention } from './retention.js';
import { ledgerMirrorAlert, recoveryHandler, startupGate } from './recovery.js';
import { backupAlert } from './ops.js';
import { tickSchedules } from './monitoring.js';
import { reconcileBilling, type PolarApi } from './billing.js';
import type { GitHubApp } from './github.js';
import type { OAuthClient, OAuthConfig } from './oauth.js';

const cred = (n: string) => { const f = process.env.CREDENTIALS_DIRECTORY ? join(process.env.CREDENTIALS_DIRECTORY, n) : ''; return f && existsSync(f) ? readFileSync(f, 'utf8').trim() : ''; };
const baseUrl = process.env.INSPECTOR_BASE_URL || 'http://127.0.0.1:8750';
const dataDir = process.env.INSPECTOR_DATA || 'data'; mkdirSync(dataDir, { recursive: true });
const db = openDb(join(dataDir, 'inspector.db'));
const mailUrl = cred('mail-url') || (process.env.INSPECTOR_MAIL_URL_FILE && existsSync(process.env.INSPECTOR_MAIL_URL_FILE) ? readFileSync(process.env.INSPECTOR_MAIL_URL_FILE, 'utf8').trim() : '');
const mailer = mailUrl ? smtpMailer(mailUrl, process.env.INSPECTOR_MAIL_FROM || 'Tengvori <notifications@tengvori.com>', { replyTo: 'support@tengvori.com' }) : undefined;
// shared-host gate: 'approved' (default) runs only origins a platform admin approved; 'open' is for isolated deployments
const targetPolicy = process.env.INSPECTOR_TARGET_POLICY === 'open' ? 'open' as const : 'approved' as const;
// AI: Anthropic key from the systemd credential; requests only go out when the founder switches AI on in platform admin
const aiKey = cred('anthropic-key');
const ai = aiRuntime(db, anthropic(aiKey), process.env.INSPECTOR_AI_ROUTES);
// documents: encrypted with the vault key; parsed by the no-network parser sandbox through the spool directory.
// Without a vault key, document upload is unavailable (never stored unencrypted).
const vaultKey = cred('vault-key');
const vault = vaultKey ? Vault.fromBase64(vaultKey) : undefined;
const spoolDir = process.env.INSPECTOR_SPOOL || undefined;
const polarWebhookSecret = cred('polar-webhook-secret');
const brokerToken = cred('broker-token');
// payment provider API (sandbox for tests, or live): JSON { mode, api, token, products, webhookSecret }
let polarApi: PolarApi | undefined; try { const v = cred('polar-api'); if (v) polarApi = JSON.parse(v) as PolarApi; } catch { console.error('polar-api credential is not valid JSON'); }
// GitHub App for source review: JSON { appId, slug, privateKey } registered by the founder; absent until then
const githubCred = cred('github-app'); let github: GitHubApp | undefined;
try { if (githubCred) github = JSON.parse(githubCred) as GitHubApp; } catch { console.error('github-app credential is not valid JSON'); }
// sign-in providers (each JSON {clientId, clientSecret}); a provider without a credential shows as not set up
const oauth: OAuthConfig = {}; for (const p of ['google', 'github'] as const) { try { const v = cred(`oauth-${p}`); if (v) oauth[p] = JSON.parse(v) as OAuthClient; } catch { console.error(`oauth-${p} credential is not valid JSON`); } }
// a second copy of the deletion ledger on another volume (phase 2.1), recommended in production
const ledgerMirror = process.env.INSPECTOR_LEDGER_MIRROR || undefined;
const common = { oauth, ...(ledgerMirror ? { ledgerMirror } : {}), ...(polarWebhookSecret ? { polarWebhookSecret } : {}), ...(polarApi ? { polarApi } : {}), ...(brokerToken ? { brokerToken } : {}), ...(github ? { github } : {}), baseUrl, dataDir, ...(mailer ? { mailer } : {}), allowLoopbackTargets: process.env.INSPECTOR_ALLOW_LOOPBACK === '1', targetPolicy, ai, aiKeyConfigured: !!aiKey, ...(vault ? { vault } : {}), ...(spoolDir ? { spoolDir } : {}) };
// the deletion ledger is reconciled before anything else runs (phase 2.1); if the history cannot be established, the
// service stays in recovery mode: every request answers 503 and no worker, timer or job starts
const gate = await startupGate(db, { dataDir, ...(ledgerMirror ? { ledgerMirror } : {}), ...(spoolDir ? { spoolDir } : {}), ...(vault ? { vault } : {}) }, mailer);
if (gate.state === 'restricted') {
  const port = Number(process.env.PORT || 8750);
  createServer(recoveryHandler).listen(port, '127.0.0.1', () => console.error(`Tengvori Inspector in RECOVERY MODE on port ${port}: ${gate.problems.join('; ')}`));
  const internalAt = process.env.INSPECTOR_INTERNAL_LISTEN; if (internalAt) { const [host, p] = internalAt.split(':'); createServer(recoveryHandler).listen(Number(p), host); }
} else start();

function start() {
  // expired or revoked test-account secrets are deleted every minute
  setInterval(() => { try { purgeExpired(db); } catch (e) { console.error(new Date().toISOString(), 'purge', e); } }, 60_000).unref();
  // interrupted evidence writes from before a crash: temporary files removed, their inspections' evidence bytes recounted
  try { const s = sweepEvidenceParts(db, dataDir); if (s.removed) console.log(new Date().toISOString(), 'evidence clean-up', JSON.stringify(s)); } catch (e) { console.error(new Date().toISOString(), 'evidence clean-up', e); }
  // plan retention runs hourly
  const retain = () => { try { const r = purgeRetention(db, { dataDir, ...(spoolDir ? { spoolDir } : {}) }); if (r.evidence || r.documents || r.spool) console.log(new Date().toISOString(), 'retention', JSON.stringify(r)); } catch (e) { console.error(new Date().toISOString(), 'retention', e); } };
  retain(); setInterval(retain, 3600_000).unref();
  // payment-provider reconciliation: catches events missed while the service was down (idempotent, ordered, hourly)
  if (polarApi) { const pc = polarApi; const rec = () => { reconcileBilling(db, pc).then((r) => { if (r.applied || r.error) console.log(new Date().toISOString(), 'billing reconcile', JSON.stringify(r)); }).catch((e) => console.error(new Date().toISOString(), 'billing reconcile', e)); }; setTimeout(rec, 60_000).unref(); setInterval(rec, 3600_000).unref(); }
  if (ledgerMirror) setInterval(() => { ledgerMirrorAlert(db, { dataDir, ledgerMirror }, mailer).catch((e) => console.error(new Date().toISOString(), 'ledger mirror alert', e)); }, 3600_000).unref();
  setInterval(() => { backupAlert(db, mailer, dataDir).catch((e) => console.error(new Date().toISOString(), 'backup alert', e)); }, 3600_000).unref();
  // Business Monitoring: start due scheduled runs and compare finished ones, every minute
  let ticking = false;
  setInterval(() => { if (ticking) return; ticking = true; tickSchedules(db, common).then((r) => { if (r.started.length || r.paused.length || r.evaluated.length) console.log(new Date().toISOString(), 'monitoring', JSON.stringify(r)); }).catch((e) => console.error(new Date().toISOString(), 'monitoring', e)).finally(() => { ticking = false; }); }, 60_000).unref();
  let pumping = false;
  setInterval(() => { if (pumping) return; pumping = true; pumpDocuments(db, common).catch((e) => console.error(new Date().toISOString(), 'documents', e)).finally(() => { pumping = false; }); }, 1000).unref();
  // public listener (behind nginx): never serves the worker API
  const app = createApp(db, common);
  const port = Number(process.env.PORT || 8750);
  createServer((q, s) => { void app(q, s); }).listen(port, '127.0.0.1', () => console.log(`Tengvori Inspector on ${baseUrl} (port ${port})`));
  // internal listener on the worker bridge: only /internal/worker/* with the worker token
  const internalAt = process.env.INSPECTOR_INTERNAL_LISTEN; const token = cred('worker-token');
  if (internalAt && token) {
    const [host, p] = internalAt.split(':');
    const internal = createApp(db, { ...common, workerToken: token });
    createServer((q, s) => { if (!(q.url ?? '').startsWith('/internal/worker/') && q.url !== '/internal/broker/authorize') { s.writeHead(404); s.end(); return; } void internal(q, s); }).listen(Number(p), host, () => console.log(`worker API on ${internalAt}`));
  }
  // AI-assisted inspections (mode 'agent'): orchestrated here, where the AI gateway lives; their browser phases run as child
  // jobs on the isolated worker. Does nothing while the 'adaptive' AI feature is off (the default).
  if (process.env.WORKER !== 'inprocess') { let orchestrating = false; setInterval(() => { if (orchestrating) return; orchestrating = true; orchestrateOnce(db, ai, { dataDir }, 'orchestrator', leaseJob).catch((e) => console.error(new Date().toISOString(), 'orchestrator', e)).finally(() => { orchestrating = false; }); }, 5_000).unref(); }
  if (process.env.WORKER === 'inprocess') { const ac = new AbortController(); void workerLoop(db, { dataDir, baseUrl, targetPolicy, ai, ...(github ? { github } : {}), ...(vault ? { vault } : {}), ...(mailer ? { mailer } : {}) }, `inproc-${process.pid}`, ac.signal); }
}
