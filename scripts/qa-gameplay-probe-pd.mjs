// Probe PD manual balance controller: stability + heading drift.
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
  const s0 = () => { const s = c().getState(); return { x: s.position.x, z: s.position.z, yaw: s.yaw, speed: s.speed, mode: s.mode, balance: s.balance }; };
  const test = (id, kp, kd, kYaw, holdTarget) => {
    g.clearVirtual();
    document.querySelectorAll('.gt-toast').forEach(e => e.remove());
    g.startChallenge(id); g.advance(1 / 60);
    g.setVirtualAction('push', true);
    for (let i = 0; i < 300; i++) { g.advance(1 / 120); if (s0().speed >= 6.4) break; }
    g.setVirtualAction('push', false);
    const start = s0();
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    let held = 0, prevB = 0, maxBal = 0, maxSteer = 0, dt = 1 / 120, rel = false, doneAt = null;
    for (let i = 0; i < 1200 && s0().mode === 'manual'; i++) {
      const s = s0();
      const rate = (s.balance - prevB) / dt; prevB = s.balance;
      let dyaw = s.yaw - start.yaw; while (dyaw > Math.PI) dyaw -= 2 * Math.PI; while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
      const steer = Math.max(-1, Math.min(1, -(kp * s.balance + kd * rate) + kYaw * dyaw));
      maxBal = Math.max(maxBal, Math.abs(s.balance)); maxSteer = Math.max(maxSteer, Math.abs(steer));
      g.setVirtualAxes(steer, 0, 0);
      held += dt;
      if (!rel && held >= holdTarget) { g.setVirtualAction('manual', false); rel = true; }
      g.advance(dt);
      if (g.getState().activeChallengeId === null) { doneAt = +held.toFixed(2); break; }
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
    const end = s0();
    const card = g.getChallenges().find(x => x.id === id);
    g.advance(1.5); g.clearVirtual();
    return { id, kp, kd, kYaw, held: +held.toFixed(2), doneAt, maxBal: +maxBal.toFixed(3), maxSteer: +maxSteer.toFixed(2), yawDriftDeg: +((end.yaw - start.yaw) * 180 / Math.PI).toFixed(1), distDrift: +Math.hypot(end.x - start.x, end.z - start.z).toFixed(1), endMode: s0().mode, cardStatus: card.status, best: card.best };
  };
  const out = [];
  for (const [kp, kd, ky] of [[2.4, 0.9, 0.9], [2.4, 0.9, 1.6], [3.0, 1.2, 1.4]]) {
    out.push(test('park-tidewater-balance', kp, kd, ky, 2.7));
    out.push(test('waterfront-seawall-balance', kp, kd, ky, 4.2));
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
