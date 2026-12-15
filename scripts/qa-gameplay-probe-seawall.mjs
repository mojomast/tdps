// Probe waterfront seawall manual challenge on current build.
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(500);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);
const res = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(2), speed: +s.speed.toFixed(2), mode: s.mode, balance: +s.balance.toFixed(3), vy: +s.velocity.y.toFixed(2), grounded: s.grounded }; };
  g.clearVirtual();
  const ok = g.startChallenge('waterfront-seawall-balance'); g.advance(1 / 60);
  const out = { start: p(), active: g.getState().activeChallengeId };
  g.setVirtualAction('push', true);
  const pushLog = [];
  for (let i = 0; i < 400; i++) { g.advance(1 / 120); if (i % 24 === 0) pushLog.push(p()); if (p().speed >= 6.4) break; }
  g.setVirtualAction('push', false);
  out.pushLog = pushLog; out.atManualStart = p();
  g.setVirtualAction('manual', true); g.advance(1 / 60);
  let held = 0; const log = [];
  for (let i = 0; i < 900 && p().mode === 'manual'; i++) {
    const s = p(); g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
    held += 1 / 120; if (held >= 4.15) g.setVirtualAction('manual', false);
    g.advance(1 / 120);
    if (i % 60 === 0) log.push({ t: +held.toFixed(2), ...p() });
    if (g.getState().activeChallengeId === null) break;
  }
  out.manualLog = log; out.held = +held.toFixed(2); out.endP = p(); out.active = g.getState().activeChallengeId; out.hud = g.getState().hud.challenge; out.card = g.getChallenges().find(c => c.id === 'waterfront-seawall-balance');
  g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
