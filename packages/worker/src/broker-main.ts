// Egress broker container entry: TENGVORI_CONTROL (internal API), TENGVORI_BROKER_TOKEN_FILE, optional PORT (3128).
// Asks the control plane, per job, which destinations are allowed; see broker.ts.
import { readFileSync } from 'node:fs';
import { startBroker, type JobPolicy } from './broker.js';
const control = process.env.TENGVORI_CONTROL ?? '';
const token = (() => { try { return readFileSync(process.env.TENGVORI_BROKER_TOKEN_FILE ?? '', 'utf8').trim(); } catch { return ''; } })();
if (!control || !token) { console.error('TENGVORI_CONTROL and TENGVORI_BROKER_TOKEN_FILE are required'); process.exit(2); }
const authorize = async (jobId: string, jobToken: string): Promise<JobPolicy | null> => {
  if (!/^[\w-]{16}$/.test(jobId)) return null;
  const r = await fetch(`${control}/internal/broker/authorize`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jobId, jobToken }), signal: AbortSignal.timeout(5000) });
  if (!r.ok) return null;
  return ((await r.json()) as { policy: JobPolicy | null }).policy;
};
const port = Number(process.env.PORT || 3128);
startBroker({ authorize, log: (l) => console.log(JSON.stringify({ at: new Date().toISOString(), ...l })) }).listen(port, '0.0.0.0', () => console.log(`egress broker on :${port}, control ${control}`));
