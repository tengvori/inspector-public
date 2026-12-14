// Separate worker process (production): shares the database, runs browsers, never serves HTTP.
import { join } from 'node:path';
import { openDb } from './db.js';
import { workerLoop } from './worker.js';
const dataDir = process.env.INSPECTOR_DATA || 'data';
const ac = new AbortController();
process.on('SIGTERM', () => ac.abort()); process.on('SIGINT', () => ac.abort());
void workerLoop(openDb(join(dataDir, 'inspector.db')), { dataDir, baseUrl: process.env.INSPECTOR_BASE_URL || 'http://127.0.0.1:8750' }, `worker-${process.pid}`, ac.signal);
