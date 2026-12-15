// Probe current build for findings: flat 360, live grind/manual progress, unlock toasts, powerslide.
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
  const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, balance: +s.balance.toFixed(3) }; };
  const out = {};
  const tp = (x, z, yaw = 0, d = 'plaza', y = 0) => { g.clearVirtual(); g.teleportPose({ position: { x, y, z }, yaw, districtId: d }); g.advance(1 / 60); };

  // 1. flat 360 spin: full-charge ollie, hold Q whole jump
  tp(0, 30, 0);
  g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false); g.advance(1 / 120);
  g.setVirtualAction('rotateLeft', true);
  let airT = 0, maxYaw = 0, landMode = null, landYaw = 0;
  for (let i = 0; i < 240; i++) { g.advance(1 / 120); const s = p(); if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw)); } else { landMode = s.mode; landYaw = s.yaw * 180 / Math.PI; break; } }
  g.setVirtualAction('rotateLeft', false);
  out.flat360 = { airT: +airT.toFixed(3), maxYawDeg: +(maxYaw * 180 / Math.PI).toFixed(1), landMode, landYawDeg: +landYaw.toFixed(1) };
  g.advance(2.0); g.clearVirtual();

  // 2. live grind challenge progress (North Rail Ledger, new run-up 9.5,-30.9)
  g.clearVirtual();
  g.startChallenge('plaza-promenade-rail-ledger'); g.advance(0.1);
  g.setVirtualAction('push', true);
  let popped = false, jh = 0, fP = false, mid = null, lock = false, lockedAt = 0, t = 0;
  for (let i = 0; i < 900; i++) {
    const cs = c().getState();
    if (!popped && cs.position.x >= 13.4) { g.setVirtualAction('jump', true); popped = true; }
    if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
    if (!fP && cs.position.x >= 14.2) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
    if (cs.mode === 'grind') {
      if (!lock) { lock = true; lockedAt = t; g.setVirtualAction('grind', false); g.setVirtualAction('push', false); }
      const gst = c().getGrindState();
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * gst.balance)), 0, 0);
      if (!mid && gst.duration >= 1.8) { const s = g.getState(); mid = { duration: +gst.duration.toFixed(2), hudProgress: s.hud.challenge?.progress, hudText: document.querySelector('[data-testid="hud-challenge"]')?.textContent?.replace(/\s+/g, ' ').trim(), challengeProgress: s.hud.challenge?.progress }; }
      if (gst.duration >= 2.6) { g.pulseAction('jump'); }
    } else g.setVirtualAxes(0, 0, 0);
    g.advance(1 / 120); t += 1 / 120;
    if (g.getState().activeChallengeId === null) break;
  }
  g.clearVirtual(); g.advance(0.3);
  out.grindProgress = { lock, mid, activeAfter: g.getState().activeChallengeId, xp: g.getState().hud.progression.xp, card: g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger') };
  g.advance(1.6);

  // 3. unlock notification: check toasts right after completing park manual (unlocks Funbox Circuit & level)
  g.clearVirtual();
  document.querySelectorAll('.gt-toast').forEach(e => e.remove());
  const xp0 = g.getState().hud.progression.xp;
  g.startChallenge('park-tidewater-balance'); g.advance(1 / 60);
  g.setVirtualAction('push', true); for (let i = 0; i < 300; i++) { g.advance(1 / 120); if (p().speed >= 6.2) break; } g.setVirtualAction('push', false);
  g.setVirtualAction('manual', true); g.advance(1 / 60);
  let held = 0;
  for (let i = 0; i < 900 && p().mode === 'manual'; i++) {
    const s = p(); g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
    held += 1 / 120; if (held >= 2.68) g.setVirtualAction('manual', false);
    const before = g.getState().activeChallengeId; g.advance(1 / 120);
    if (before && g.getState().activeChallengeId === null) break;
  }
  g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
  out.unlock = {
    toasts: [...document.querySelectorAll('.gt-toast__text')].map(e => e.textContent.trim()),
    funbox: g.getChallenges().find(c => c.id === 'park-funbox-circuit')?.status,
    levelBefore: 1, xpAfter: g.getState().hud.progression.xp, levelAfter: g.getState().hud.progression.level,
  };

  // 4. powerslide samples (current tuning)
  tp(0, 30, 0);
  g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false);
  const s0 = p().speed; g.setVirtualAction('powerslide', true); g.setVirtualAxes(1, 0, 0);
  const samples = [];
  for (let i = 0; i < 16; i++) { g.advance(0.05); const s = p(); const v = c().getState().velocity; const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw); const vF = v.x * fx + v.z * fz, vL = v.x * rx + v.z * rz; samples.push({ t: +((i + 1) * 0.05).toFixed(2), speed: s.speed, yawDeg: +((s.yaw) * 180 / Math.PI).toFixed(0), slip: +(Math.atan2(vL, Math.abs(vF)) * 180 / Math.PI).toFixed(1), sliding: s.sliding }); }
  g.setVirtualAction('powerslide', false); g.setVirtualAxes(0, 0, 0);
  out.slide = { s0, samples };
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
