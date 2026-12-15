// Debug part B: no-steer grind bail on apron rail from x=97.
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(400);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(250);
const out = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  const out = [];
  for (const startX of [97, 99.5]) {
    g.clearVirtual();
    g.teleportPose({ position: { x: startX, y: 0, z: 3 }, yaw: -Math.PI / 2, districtId: 'industrial' });
    g.advance(1 / 60);
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false, t = 0, locked = false, log = [];
    for (let i = 0; i < 500; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 102.3) { g.setVirtualAction('jump', true); popped = true; log.push({ ev: 'jumpDown', t: +t.toFixed(3), x: +cs.position.x.toFixed(2), mode: cs.mode, spd: +cs.speed.toFixed(2) }); }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.1) { g.setVirtualAction('jump', false); jh = -1; log.push({ ev: 'jumpUp', t: +t.toFixed(3), x: +cs.position.x.toFixed(2), mode: cs.mode, spd: +cs.speed.toFixed(2) }); } }
      if (!fP && cs.position.x >= 102.8) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; log.push({ ev: 'F', t: +t.toFixed(3), x: +cs.position.x.toFixed(2), mode: cs.mode, spd: +cs.speed.toFixed(2) }); }
      if (cs.mode === 'grind') { locked = true; log.push({ ev: 'LOCK', t: +t.toFixed(3), x: +cs.position.x.toFixed(2) }); break; }
      g.advance(1 / 120); t += 1 / 120;
      if (i % 24 === 0 && log.length < 40) log.push({ ev: 'tick', t: +t.toFixed(2), x: +c().getState().position.x.toFixed(2), y: +c().getState().position.y.toFixed(2), mode: c().getState().mode, spd: +c().getState().speed.toFixed(2) });
      if (c().getState().position.x > 105) break;
    }
    g.clearVirtual();
    out.push({ startX, locked, log });
  }
  return out;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
