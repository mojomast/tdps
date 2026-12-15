// QA probe 2 — rotation, bails, combo, carve/slide fine-grained.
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
    reset(x = 0, z = 30, yaw = 0) {
      g.clearVirtual();
      g.teleportPose({ position: { x, y: 0, z }, yaw, districtId: 'plaza' });
      g.advance(1 / 60);
    },
    p() { const s = c().getState(); return { x: s.position.x, y: s.position.y, z: s.position.z, yaw: s.yaw, speed: s.speed, fwd: s.forwardSpeed, mode: s.mode, grounded: s.grounded, vy: s.velocity.y, yawDeg: s.yaw * 180 / Math.PI, balance: s.balance, bailTimer: s.bailTimer, manualKind: s.manualKind, airTime: s.airTime }; },
    board() { const b = c().getBoard(); return { y: b.position.y, activeTrickId: b.activeTrickId, separated: b.separated, grabAmount: b.grabAmount }; },
    score() { const s = g.getState(); return { total: s.score.totalScore, bestCombo: s.score.bestCombo, bailPenalty: s.score.bailPenalty, comboActive: s.score.combo.active, phase: s.score.combo.phase, timer: +s.score.combo.timer.toFixed(2), comboScore: s.hud.comboScore, mult: s.hud.multiplier, entries: s.hud.comboEntries, tricksLanded: s.score.tricksLanded }; },
    push(sec) { g.setVirtualAction('push', true); g.advance(sec); g.setVirtualAction('push', false); },
    fullJump(hold = 0.62) { g.setVirtualAction('jump', true); g.advance(hold); g.setVirtualAction('jump', false); return 1 / 120; },
  };
  window.__QA = H;
});

// ---------- Rotation on flat ----------
const rot = await page.evaluate(() => {
  const { g, reset, p, fullJump } = window.__QA;
  const out = [];
  for (const [label, dir, holdAll, holdSec] of [
    ['Q-hold-all', 'rotateLeft', true, 0],
    ['E-hold-all', 'rotateRight', true, 0],
    ['Q-release-0.20', 'rotateLeft', false, 0.20],
    ['Q-release-0.26', 'rotateLeft', false, 0.26],
    ['Q-release-0.32', 'rotateLeft', false, 0.32],
    ['Q-release-0.36', 'rotateLeft', false, 0.36],
    ['Q-release-0.40', 'rotateLeft', false, 0.40],
    ['Q-release-0.50', 'rotateLeft', false, 0.50],
    ['Q+D-steer-hold', 'rotateLeft', true, -2],
  ]) {
    reset(0, 30, 0);
    window.__QA.push(1.8);
    const yaw0 = p().yaw;
    fullJump(0.62);
    g.setVirtualAction(dir, true);
    if (label.includes('steer')) g.setVirtualAxes(-1, 0, 0);
    let airT = 0, maxYaw = 0, maxY = 0;
    if (holdAll) {
      for (let i = 0; i < 160; i++) {
        g.advance(1 / 120);
        const s = p();
        if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw - yaw0)); maxY = Math.max(maxY, s.y); }
        else break;
      }
    } else {
      g.advance(holdSec);
      g.setVirtualAction(dir, false);
      for (let i = 0; i < 160; i++) {
        g.advance(1 / 120);
        const s = p();
        if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw - yaw0)); maxY = Math.max(maxY, s.y); }
        else break;
      }
    }
    g.setVirtualAction(dir, false);
    g.setVirtualAxes(0, 0, 0);
    const after = p();
    g.advance(1.6);
    const fin = p();
    const sc = window.__QA.score();
    out.push({ label, airTime: +airT.toFixed(3), airMaxYawDeg: +(maxYaw * 180 / Math.PI).toFixed(1), yawAtLandDeg: +((after.yaw - yaw0) * 180 / Math.PI).toFixed(1), modeAfterLanding: after.mode, finalMode: fin.mode, switchStance: fin.switch, entries: sc.entries, total: sc.total, tricksLanded: sc.tricksLanded, bailPenalty: sc.bailPenalty });
  }
  return out;
});
console.log('ROTATION:', JSON.stringify(rot, null, 1));

// ---------- 180 release timing grid ----------
const grid = await page.evaluate(() => {
  const { g, reset, p, fullJump } = window.__QA;
  const out = [];
  for (const holdSec of [0.12, 0.18, 0.24, 0.28, 0.30, 0.32, 0.34, 0.36, 0.38, 0.42, 0.46, 0.5, 0.55, 0.62]) {
    reset(0, 30, 0);
    window.__QA.push(1.8);
    const yaw0 = p().yaw;
    fullJump(0.62);
    g.setVirtualAction('rotateLeft', true);
    g.advance(holdSec);
    g.setVirtualAction('rotateLeft', false);
    let mode = 'air';
    for (let i = 0; i < 160; i++) { g.advance(1 / 120); if (p().mode !== 'air') { mode = p().mode; break; } }
    const after = p();
    out.push({ holdSec, yawAtLandDeg: +((after.yaw - yaw0) * 180 / Math.PI).toFixed(1), mode, switch: after.switch });
    g.advance(0.1);
    if (p().mode === 'bail') g.advance(1.4);
  }
  return out;
});
console.log('180 GRID:', JSON.stringify(grid));

// ---------- Rotation from a drop (terrace 0.85m) / high platform ----------
const rotDrop = await page.evaluate(() => {
  const { g, reset, p } = window.__QA;
  const out = [];
  for (const dropH of [0.85, 2.0, 3.6, 6.0]) {
    reset(0, 30, 0);
    window.__QA.push(1.8);
    // Set airborne at height above ground with full-charge pop-like upward velocity 5.85
    window.__QA.c().debugSetState({ mode: 'air', position: { x: p().x, y: dropH, z: p().z }, velocity: { x: 0, y: 5.85, z: -7 }, yaw: 0, launchYaw: 0, airTime: 0 });
    const yaw0 = 0;
    g.setVirtualAction('rotateLeft', true);
    let airT = 0, maxYaw = 0;
    for (let i = 0; i < 400; i++) {
      g.advance(1 / 120);
      const s = p();
      if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw - yaw0)); } else break;
    }
    g.setVirtualAction('rotateLeft', false);
    const after = p();
    g.advance(0.2);
    out.push({ dropH, airTime: +airT.toFixed(3), maxYawDeg: +(maxYaw * 180 / Math.PI).toFixed(1), yawAtLandDeg: +(after.yaw * 180 / Math.PI).toFixed(1), modeAfterLanding: after.mode, bailTimer: after.bailTimer });
    if (p().mode === 'bail') g.advance(1.4);
  }
  return out;
});
console.log('ROTATION-DROP:', JSON.stringify(rotDrop));

// ---------- Bail: rotation, recovery timing, score penalty ----------
const bail = await page.evaluate(() => {
  const { g, reset, p, board, score, fullJump } = window.__QA;
  const out = {};
  // bank a kickflip first
  reset(0, 30, 0);
  window.__QA.push(1.8);
  fullJump(0.34); g.advance(0.02); g.pulseAction('kickflip'); g.advance(0.7); g.advance(1.6);
  out.beforeBail = score();
  // Now rotation bail: jump, hold Q the whole way
  g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
  fullJump(0.62);
  g.setVirtualAction('rotateLeft', true);
  let t = 0, bailStart = null, boardSepAtBail = null, recoveredAt = null, safePos = null;
  const trace = [];
  for (let i = 0; i < 400; i++) {
    g.advance(1 / 120);
    t += 1 / 120;
    const s = p();
    const b = board();
    if (s.mode === 'bail' && bailStart === null) { bailStart = t; boardSepAtBail = b.separated; safePos = window.__QA.c().getLastSafePose(); }
    if (s.mode === 'bail' && trace.length < 4 && i % 30 === 0) trace.push({ t: +t.toFixed(2), y: +s.y.toFixed(2), bailTimer: +s.bailTimer.toFixed(2), sep: b.separated });
    if (bailStart !== null && s.mode === 'ground') { recoveredAt = t; break; }
  }
  g.setVirtualAction('rotateLeft', false);
  out.bail = { bailStart: +bailStart.toFixed(3), recoveredAt: +recoveredAt.toFixed(3), recoveryDuration: +(recoveredAt - bailStart).toFixed(3), boardSepAtBail, posAfter: p(), safePos, scoreAfterBail: score(), trace };
  g.advance(1.5);
  out.afterRecoverWait = { mode: p().mode, score: score() };
  // Big-drop impact bail via airborne at y=8
  reset(0, 30, 0);
  window.__QA.c().debugSetState({ mode: 'air', position: { x: 0, y: 8, z: 30 }, velocity: { x: 0, y: 0, z: 0 }, yaw: 0, launchYaw: 0, airTime: 0 });
  let t2 = 0, bailAt = null, recAt = null, detail = null;
  for (let i = 0; i < 500; i++) {
    g.advance(1 / 120); t2 += 1 / 120;
    const s = p();
    if (s.mode === 'bail' && bailAt === null) { bailAt = t2; detail = { bailTimer: s.bailTimer, y: s.y, vy: s.vy }; }
    if (bailAt !== null && s.mode === 'ground') { recAt = t2; break; }
  }
  out.bigDrop = { bailAt: +bailAt.toFixed(3), recoveredAt: +recAt.toFixed(3), recoveryDuration: +(recAt - bailAt).toFixed(3), detail, mode: p().mode, score: score() };
  return out;
});
console.log('BAIL:', JSON.stringify(bail, null, 1));

// ---------- Carve / slide fine-grained ----------
const cs = await page.evaluate(() => {
  const { g, reset, p } = window.__QA;
  const out = [];
  for (const [label, steer, slide, powerslideTap] of [['carve0.3', 1, false], ['carve0.6', 1, false], ['slide-hold-steer', 1, true], ['slide-tap-then-coast', 1, true, true]]) {
    reset(0, 30, 0);
    window.__QA.push(2.0);
    const a = p();
    const samples = [];
    if (slide) g.setVirtualAction('powerslide', true);
    g.setVirtualAxes(steer, 0, 0);
    for (let i = 0; i < (slide ? 8 : 6); i++) {
      g.advance(0.1);
      const s = p();
      const v = window.__QA.c().getState().velocity;
      const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
      const vF = v.x * fx + v.z * fz, vL = v.x * rx + v.z * rz;
      samples.push({ t: +((i + 1) * 0.1).toFixed(1), spd: +s.speed.toFixed(2), yawDeg: +((s.yaw - a.yaw) * 180 / Math.PI).toFixed(1), slipDeg: +(Math.atan2(vL, Math.abs(vF)) * 180 / Math.PI).toFixed(1), sliding: s.sliding });
      if (powerslideTap && i === 2) { g.setVirtualAction('powerslide', false); g.setVirtualAxes(0, 0, 0); }
    }
    g.setVirtualAction('powerslide', false); g.setVirtualAxes(0, 0, 0);
    out.push({ label, s0: +a.speed.toFixed(2), samples });
  }
  return out;
});
console.log('CARVE/SLIDE:', JSON.stringify(cs, null, 1));

// ---------- Combo chain: kickflip -> manual -> bank ----------
const combo = await page.evaluate(() => {
  const { g, reset, p, score } = window.__QA;
  const out = {};
  reset(0, 30, 0);
  window.__QA.push(1.8);
  window.__QA.fullJump(0.36); g.advance(0.02); g.pulseAction('kickflip');
  // wait for landing
  for (let i = 0; i < 100; i++) { g.advance(1 / 120); if (p().mode === 'ground') break; }
  out.afterLand = score();
  // enter manual immediately (hold C)
  g.setVirtualAction('manual', true);
  g.advance(1 / 60);
  out.manualMode = p().mode;
  // closed-loop balance for 0.9 s
  let maxAbsBal = 0;
  for (let i = 0; i < 54; i++) {
    const b = p().balance;
    maxAbsBal = Math.max(maxAbsBal, Math.abs(b));
    g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0);
    g.advance(1 / 60);
  }
  g.setVirtualAxes(0, 0, 0);
  out.duringManual = score();
  out.maxAbsBal = +maxAbsBal.toFixed(3);
  g.setVirtualAction('manual', false);
  g.advance(0.2);
  out.afterManualRelease = { mode: p().mode, score: score() };
  g.advance(1.5);
  out.banked = { score: score(), p: p() };
  return out;
});
console.log('COMBO:', JSON.stringify(combo, null, 1));
console.log('ERRORS:', errors);
await browser.close();
