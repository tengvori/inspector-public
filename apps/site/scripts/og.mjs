// Render apps/site/src/og.html to brand/og-default.png (1200×630) using the automation browser on port 9334.
//   node apps/site/scripts/og.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/worka/Documents/Work/Upwork/');
const puppeteer = require('puppeteer-core');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src', 'og.html');
const DEST = path.join(HERE, '..', '..', '..', 'brand', 'og-default.png');

const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9334', defaultViewport: null, protocolTimeout: 120000 });
const p = await b.newPage();
await p.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
await p.goto(pathToFileURL(SRC).href, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((r) => setTimeout(r, 1200));
const s = await p.createCDPSession();
const shot = await s.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } });
fs.writeFileSync(DEST, Buffer.from(shot.data, 'base64'));
await p.close();
b.disconnect();
console.log('wrote ' + DEST + ' (' + fs.statSync(DEST).size + ' bytes)');
