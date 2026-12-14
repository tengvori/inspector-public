// axe after every entrance animation has finished (C hero settles in about 3.5 s).
import { chromium } from 'playwright'; import { readFileSync } from 'node:fs';
const AXE = readFileSync(new URL('../../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const u of ['/c/', '/c/#/mn/']) { await p.goto('http://127.0.0.1:4317' + u, { waitUntil: 'load' }); await p.waitForTimeout(4500); await p.evaluate(AXE);
  console.log(u, JSON.stringify(await p.evaluate(async () => (await axe.run(document)).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => x.id)))); }
await b.close();
