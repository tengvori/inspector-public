// Resource measurements for unit economics (INSPECTOR_UNIT_ECONOMICS.md). Inside the sandbox the worker measures what
// it can see reliably (wall time, network bytes, evidence bytes); CPU and peak memory are read by the control plane
// from the container's cgroup on the host (one container per job), keyed by `host`. Missing values stay null.
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';

export interface JobMetrics {
  host: string; wallSeconds: number; netRxBytes: number | null; netTxBytes: number | null; evidenceBytes: number; pages: number; requests: number;
  /** filled in by the control plane from the host cgroup (container lifetime = one job plus its idle start-up) */
  cpuSeconds?: number | null; memoryPeakBytes?: number | null;
}
const read = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };

export function netBytes(): { rx: number | null; tx: number | null } {
  let rx: number | null = null, tx: number | null = null;
  for (const line of (read('/proc/net/dev') ?? '').split('\n').slice(2)) {
    const [name, rest] = line.split(':'); if (!rest || !name || name.trim() === 'lo') continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx = (rx ?? 0) + (f[0] ?? 0); tx = (tx ?? 0) + (f[8] ?? 0);
  }
  return { rx, tx };
}

/** Start measuring; `finish` returns the in-sandbox deltas for one job. */
export function startMeter() {
  const t0 = Date.now(), n0 = netBytes();
  return {
    finish(extra: { evidenceBytes: number; pages: number; requests: number }): JobMetrics {
      const n1 = netBytes();
      return { host: hostname(), wallSeconds: (Date.now() - t0) / 1000,
        netRxBytes: n0.rx !== null && n1.rx !== null ? n1.rx - n0.rx : null, netTxBytes: n0.tx !== null && n1.tx !== null ? n1.tx - n0.tx : null, ...extra };
    },
  };
}
