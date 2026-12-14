// Container entry: TENGVORI_CONTROL (e.g. http://172.31.0.1:8751), TENGVORI_WORKER_TOKEN, optional TENGVORI_WORKER_ID.
// TENGVORI_ONE_JOB=1: exit after one job; the container restart policy brings up a fresh sandbox (new /tmp, new processes).
import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import { remoteLoop } from './remote.js';
const control = process.env.TENGVORI_CONTROL ?? '', token = process.env.TENGVORI_WORKER_TOKEN ?? '';
if (!control || !token) { console.error('TENGVORI_CONTROL and TENGVORI_WORKER_TOKEN are required'); process.exit(2); }
// fail closed: production workers must run under gVisor and send all traffic through the egress broker
if (process.env.TENGVORI_REQUIRE_GVISOR === '1') { let v = ''; try { v = readFileSync('/proc/version', 'utf8'); } catch { /* none */ } if (!/gvisor/i.test(v)) { console.error('refusing to run: the gVisor sandbox is required but not detected'); process.exit(3); } }
const broker = process.env.TENGVORI_BROKER || undefined;
if (process.env.TENGVORI_REQUIRE_BROKER === '1' && !broker) { console.error('refusing to run: TENGVORI_BROKER is required'); process.exit(3); }
const ac = new AbortController();
process.on('SIGTERM', () => ac.abort()); process.on('SIGINT', () => ac.abort());
const oneJob = process.env.TENGVORI_ONE_JOB === '1';
console.log(`worker ${hostname()} polling ${control}${oneJob ? ' (one job per sandbox)' : ''}`);
void remoteLoop({ control, token, workerId: process.env.TENGVORI_WORKER_ID || `w-${hostname()}`, ...(broker ? { broker } : {}) }, ac.signal, oneJob).then(() => process.exit(0));
