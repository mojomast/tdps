// QA probe 4 — grind completion, pop-out, approach lines, ramp surfacing.
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(500);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);

await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  const c = () => window.__GT_DEBUG__.controller;
  const H = {
    g, c,
    p() { const s = c().getState(); return { x: +s.position.x.toFixed(3), y: +s.position.y.toFixed(3), z: +s.position.z.toFixed(3), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), vy: +s.velocity.y.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(3), danger: +s.balanceDanger.toFixed(2), grindTargetId: s.grindTargetId, manualKind: s.manualKind, surface: s.surface }; },
    gs() { const s = c().getGrindState(); return { active: s.active, target: s.targetId, trick: s.trick, dir: s.direction, progress: +s.progress.toFixed(3), speed: +s.speed.toFixed(2), balance: +s.balance.toFixed(3), danger: +s.balanceDanger.toFixed(2), duration: +s.duration.toFixed(3), distance: +s.distance.toFixed(2) }; },
    ch(id) { const s = g.getState(); return { activeChallengeId: s.activeChallengeId, hud: s.hud.challenge, score: s.score.totalScore, xp: s.hud.progression.xp, level: s.hud.progression.level, card: g.getChallenges().find(x => x.id === id), bestCombo: s.score.bestCombo, tricksLanded: s.score.tricksLanded }; },
  };
  window.__QA = H;
});

// 0) Ramp surfacing around north ramp
const ramp = await page.evaluate(() => {
  const { g, c } = window.__QA;
  const out = { alongX_at_z_m30: [], alongZ_at_x_12: [], alongZ_at_x_13_5: [] };
  const probe = (x, z) => { g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' }); g.advance(1 / 60); g.advance(0.3); const s = c().getState(); return { x, z, y: +s.position.y.toFixed(2), ny: +s.groundNormal.y.toFixed(2), mode: s.mode }; };
  for (const x of [9, 10, 11, 12, 13, 14, 14.5]) out.alongX_at_z_m30.push(probe(x, -30));
  for (const z of [-34, -33, -32, -31.5, -31, -30.5, -30, -29.5, -29, -28.5, -28, -27.5, -27]) out.alongZ_at_x_12.push(probe(12, z));
  for (const z of [-32.5, -32, -31.5, -31, -30.5, -30, -29.5, -29, -28.5, -28]) out.alongZ_at_x_13_5.push(probe(13.5, z));
  return out;
});
console.log('RAMP PROBE alongX z=-30:', JSON.stringify(ramp.alongX_at_z_m30));
console.log('RAMP PROBE alongZ x=12:', JSON.stringify(ramp.alongZ_at_x_12));
console.log('RAMP PROBE alongZ x=13.5:', JSON.stringify(ramp.alongZ_at_x_13_5));

// 1) Full challenge run with pop-out after target duration
const runPopOut = async (popOutAt, steerGain, label, approachFromX = null) => page.evaluate(({ popOutAt, steerGain, label, approachFromX }) => {
  const { g, p, gs, ch, c } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('plaza-promenade-rail-ledger');
  g.advance(1 / 60);
  if (approachFromX !== null) {
    g.teleportPose({ position: { x: approachFromX, y: 0, z: -30 }, yaw: -Math.PI / 2, districtId: 'plaza' });
    g.advance(1 / 60);
  }
  const startP = p();
  const startCh = ch('plaza-promenade-rail-ledger');
  g.setVirtualAction('push', true);
  let t = 0, popped = false, jumpHold = 0, fPressed = false, grindStart = null, grindEnd = null, wasGrind = false, challengeDoneAt = null, popOutTriggered = false;
  let maxAbsBal = 0, balSamples = [];
  for (let i = 0; i < 1800; i++) {
    const cs = c().getState();
    // trigger pop around x threshold
    if (!popped && approachFromX === null && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; jumpHold = 0; }
    else if (!popped && approachFromX !== null && cs.position.x >= approachFromX + 5.6) { g.setVirtualAction('jump', true); popped = true; jumpHold = 0; }
    if (popped && jumpHold >= 0 && cs.mode !== 'grind') {
      jumpHold += 1 / 120;
      if (jumpHold >= 0.2) { g.setVirtualAction('jump', false); jumpHold = -1; }
    }
    if (!fPressed && cs.position.x >= (approachFromX === null ? 13.9 : approachFromX + 6.3)) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fPressed = true; }
    // release grind hold after lock so F doesn't exit
    if (fPressed && cs.mode === 'grind') { g.setVirtualAction('grind', false); fPressed = 'done'; }
    if (cs.mode === 'grind') {
      wasGrind = true;
      const gst = c().getGrindState();
      maxAbsBal = Math.max(maxAbsBal, Math.abs(gst.balance));
      if (i % 30 === 0) balSamples.push(+gst.balance.toFixed(3));
      if (!grindStart) grindStart = { t: +t.toFixed(3), ...p(), gs: gs() };
      const steer = steerGain === 0 ? 0 : Math.max(-1, Math.min(1, -steerGain * gst.balance));
      g.setVirtualAxes(steer, 0, 0);
      if (popOutAt !== null && !popOutTriggered && gst.duration >= popOutAt) { g.pulseAction('jump'); popOutTriggered = true; }
    } else {
      g.setVirtualAxes(0, 0, 0);
    }
    g.advance(1 / 120); t += 1 / 120;
    const a = p();
    if (wasGrind && a.mode !== 'grind' && !grindEnd) { grindEnd = { t: +t.toFixed(3), ...a, gs: gs(), ch: ch('plaza-promenade-rail-ledger') }; }
    const st = g.getState();
    if (st.activeChallengeId === null && challengeDoneAt === null && i > 10) { challengeDoneAt = +t.toFixed(3); break; }
    if (t > 14) break;
  }
  g.clearVirtual(); g.setVirtualAction('push', false); g.setVirtualAction('grind', false); g.setVirtualAction('jump', false); g.setVirtualAxes(0, 0, 0);
  const afterEnd = { p: p(), ch: ch('plaza-promenade-rail-ledger') };
  g.clearVirtual();
  // let landing + bank play out
  g.setVirtualAction('push', false);
  for (let i = 0; i < 240; i++) { g.advance(1 / 120); if (p().mode === 'ground') break; }
  g.advance(1.8);
  return { label, started, startP, startCh: { hud: startCh.hud?.progress, xp: startCh.xp, card: startCh.card?.status }, grindStart, grindEnd, challengeDoneAt, maxAbsBal: +maxAbsBal.toFixed(3), balSamples, afterEnd, final: { p: p(), ch: ch('plaza-promenade-rail-ledger') } };
}, { popOutAt, steerGain, label, approachFromX });

const r1 = await runPopOut(2.55, 2.2, 'start→push→pop→F→assist→popout@2.55');
console.log('RUN popout:', JSON.stringify(r1, null, 1));
// wait for toast? check DOM toast
const toast1 = await page.locator('[data-testid="toast"], .toast, [class*="toast"]').allTextContents().catch(() => []);
console.log('TOASTS:', JSON.stringify(toast1));

const r2 = await runPopOut(null, 2.2, 'start→push→pop→F→assist→ride to end', 4.5);
console.log('RUN approach far:', JSON.stringify(r2, null, 1));

const r3 = await runPopOut(null, 0, 'start→push→pop→F→NO steer→ride', null);
console.log('RUN no steer:', JSON.stringify(r3, null, 1));

// 4) Persistence: xp before reload, card status after reload
const beforeReload = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  const s = g.getState();
  return { xp: s.hud.progression.xp, level: s.hud.progression.level, card: g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger'), unlocks: g.getChallenges().filter(c => c.status !== 'locked' && c.id.startsWith('plaza-planter')).map(c => c.id), save: localStorage.getItem('griptape:save:v1')?.slice(0, 400) };
});
console.log('BEFORE RELOAD:', JSON.stringify(beforeReload, null, 1));
await page.reload();
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(600);
const afterReload = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  const card = g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger');
  const pl = g.getChallenges().find(x => x.id === 'plaza-planter-pop');
  return { card, planterPop: pl ? { id: pl.id, status: pl.status, lockedReason: pl.lockedReason } : null, xpTitle: document.querySelector('[data-testid="screen-title"]')?.textContent?.includes('XP') };
});
console.log('AFTER RELOAD:', JSON.stringify(afterReload, null, 1));
console.log('ERRORS:', errors);
await browser.close();
