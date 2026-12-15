// QA gameplay probe (exploratory) — runs against the preview server.
// Usage: node scripts/qa-gameplay-probe.mjs [url]
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(600);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);

const dump = await page.evaluate(() => {
  const w = window.__GRIPTAPE__.getWorld();
  return {
    grindsPlaza: w.grinds.filter((g) => Math.abs(g.start.x) < 46 && Math.abs(g.start.z) < 46),
    spawns: w.spawns,
    obstacles: w.obstacles.filter((o) => /rail|terrace|stair|ramp|planter|manual|ledge/i.test(`${o.id} ${o.label} ${o.type}`)).slice(0, 80),
    colliderCount: w.colliderCount,
  };
});
console.log('PLAZA GRINDS:', JSON.stringify(dump.grindsPlaza, null, 1));
console.log('SPAWNS:', JSON.stringify(dump.spawns));
console.log('OBSTACLES:', JSON.stringify(dump.obstacles, null, 1));
console.log('ERRORS:', errors);
await browser.close();
