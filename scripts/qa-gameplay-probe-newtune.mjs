// Probe current source (dev) for retuned spin/carve/powerslide after 11:33 tuning changes.
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(900);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);
const res = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), yawDeg: +((s.yaw * 180) / Math.PI).toFixed(1), speed: +s.speed.toFixed(2), mode: s.mode, switch: s.switchStance, grounded: s.grounded, sliding: s.sliding }; };
  const tp = (x = 0, z = 30, yaw = 0, d = 'plaza', y = 0) => { g.clearVirtual(); g.teleportPose({ position: { x, y, z }, yaw, districtId: d }); g.advance(1 / 60); };
  const out = {};
  // rotations: hold all Q, hold all E, release at various times
  const rot = (action, holdSec) => {
    tp();
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false); g.advance(1 / 120);
    g.setVirtualAction(action, true);
    let airT = 0, maxYaw = 0, rel = false, t2 = 0;
    for (let i = 0; i < 300; i++) {
      if (holdSec !== null && !rel && airT >= holdSec) { g.setVirtualAction(action, false); rel = true; }
      g.advance(1 / 120); airT += 1 / 120;
      const s = p();
      if (s.mode === 'air') maxYaw = Math.max(maxYaw, Math.abs(s.yaw));
      else { t2 = airT; break; }
    }
    g.setVirtualAction(action, false);
    const after = p();
    g.advance(0.1);
    const stillBail = p().mode === 'bail';
    g.advance(1.6);
    const s = g.getState();
    return { holdSec, airT: +t2.toFixed(3), maxYawDeg: +((maxYaw * 180) / Math.PI).toFixed(1), landMode: after.mode, landYawDeg: after.yawDeg, switch: after.switch, bail: stillBail, total: s.score.totalScore, tricksLanded: s.score.tricksLanded, feed: s.hud.trickFeed.slice(-2).map((t) => t.name) };
  };
  out.rotHoldQ = rot('rotateLeft', null);
  out.rotHoldE = rot('rotateRight', null);
  out.rotRelease = [0.16, 0.22, 0.28, 0.34, 0.4, 0.46, 0.52, 0.58].map((h) => rot('rotateLeft', h));
  // carve/powerslide
  const slide = (steer, slideFlag, dur) => {
    tp();
    g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false);
    const s0 = p().speed, yaw0 = p().yaw; if (slideFlag) g.setVirtualAction('powerslide', true);
    g.setVirtualAxes(steer, 0, 0);
    const samples = []; let peakSlip = 0;
    for (let i = 0; i < Math.round(dur / 0.1); i++) {
      g.advance(0.1); const s = p(); const v = c().getState().velocity;
      const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
      const vF = v.x * fx + v.z * fz, vL = v.x * rx + v.z * rz; const slip = Math.abs(Math.atan2(vL, Math.abs(vF)) * 180 / Math.PI); peakSlip = Math.max(peakSlip, slip);
      samples.push({ t: +((i + 1) * 0.1).toFixed(1), speed: s.speed, yawDeg: +(((s.yaw - yaw0) * 180) / Math.PI).toFixed(1), slip: +slip.toFixed(1), sliding: s.sliding });
    }
    g.setVirtualAction('powerslide', false); g.setVirtualAxes(0, 0, 0);
    return { s0, peakSlip: +peakSlip.toFixed(1), samples };
  };
  out.carve = slide(1, false, 0.6);
  out.slide = slide(1, true, 0.8);
  g.clearVirtual();
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
