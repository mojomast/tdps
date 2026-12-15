// QA probe 1 — locomotion & tricks measurements.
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

// Install shared QA helpers in the page.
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
    p() { const s = c().getState(); return { x: s.position.x, y: s.position.y, z: s.position.z, yaw: s.yaw, speed: s.speed, fwd: s.forwardSpeed, mode: s.mode, grounded: s.grounded, vy: s.velocity.y, charge: s.jumpCharge, balance: s.balance, sliding: s.sliding, braking: s.braking, pushing: s.pushing, switch: s.switchStance, surface: s.surface, airTime: s.airTime, grindTargetId: s.grindTargetId, manualKind: s.manualKind }; },
    board() { const b = c().getBoard(); return { y: b.position.y, flipAngle: b.flipAngle, shoveAngle: b.shoveAngle, pitch: b.pitch, roll: b.roll, activeTrickId: b.activeTrickId, grabAmount: b.grabAmount, separated: b.separated }; },
    hud() { const s = g.getState(); return { score: s.score.totalScore, comboActive: s.score.combo.active, comboPhase: s.score.combo.phase, comboScore: s.hud.comboScore, mult: s.hud.multiplier, entries: s.hud.comboEntries, tricksLanded: s.score.tricksLanded, bestCombo: s.score.bestCombo, feed: s.hud.trickFeed.slice(-4).map(t => t.name), mode: s.hud.mode, balance: s.hud.balance, charge: s.hud.charge }; },
    push(sec) { g.setVirtualAction('push', true); g.advance(sec); g.setVirtualAction('push', false); },
  };
  window.__QA = H;
});

async function ev(fn, arg) {
  return page.evaluate(fn, arg);
}

// ---------- 1. Push / coast / brake ----------
const loco = await ev(() => {
  const { g, reset, p, hud } = window.__QA;
  const out = {};
  reset(0, 30, 0);
  const speeds = [];
  g.setVirtualAction('push', true);
  for (let i = 0; i < 30; i++) { g.advance(0.1); speeds.push(+p().speed.toFixed(2)); }
  g.setVirtualAction('push', false);
  out.push3s = { speeds, end: p(), zMoved: 30 - p().z };
  const z0 = p().z;
  g.advance(1.5);
  out.coast1_5s = { speed: p().speed, zMoved: +(z0 - p().z).toFixed(2) };
  reset(0, 30, 0);
  window.__QA.push(2.0);
  out.push2s = { speed: p().speed, zMoved: +(30 - p().z).toFixed(2) };
  const s0 = p().speed;
  g.setVirtualAction('brake', true);
  const brakeSpeeds = [];
  for (let i = 0; i < 16; i++) { g.advance(0.1); brakeSpeeds.push(+p().speed.toFixed(2)); }
  g.setVirtualAction('brake', false);
  out.brake = { s0: +s0.toFixed(2), speeds: brakeSpeeds, stopped: p().speed < 0.05 };
  return out;
});
console.log('LOCO:', JSON.stringify(loco, null, 1));

// ---------- 2. Carve / powerslide ----------
const carve = await ev(() => {
  const { g, reset, p } = window.__QA;
  const out = {};
  for (const [label, steer, slide] of [['carveRight', 1, false], ['carveLeft', -1, false], ['slideRight', 1, true], ['slideLeft', -1, true]]) {
    reset(0, 30, 0);
    window.__QA.push(2.0);
    const a = p();
    if (slide) g.setVirtualAction('powerslide', true);
    g.setVirtualAxes(steer, 0, 0);
    g.advance(1.0);
    const b = p();
    const c = window.__QA.c();
    const v = c.getState().velocity;
    const yaw = b.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const vF = v.x * fx + v.z * fz, vL = v.x * rx + v.z * rz;
    const slip = Math.atan2(vL, Math.abs(vF)) * 180 / Math.PI;
    out[label] = { yawDeltaDeg: +((b.yaw - a.yaw) * 180 / Math.PI).toFixed(1), spd0: +a.speed.toFixed(2), spd1: +b.speed.toFixed(2), sliding: b.sliding, vF: +vF.toFixed(2), vL: +vL.toFixed(2), slipDeg: +slip.toFixed(1), slidingFlag: c.getState().sliding };
    g.setVirtualAction('powerslide', false);
    g.setVirtualAxes(0, 0, 0);
  }
  return out;
});
console.log('CARVE/SLIDE:', JSON.stringify(carve, null, 1));

// ---------- 3. Ollie charge heights ----------
const ollie = await ev(() => {
  const { g, reset, p } = window.__QA;
  const out = [];
  for (const hold of [0.0, 0.02, 0.08, 0.2, 0.4, 0.62, 1.0]) {
    reset(0, 30, 0);
    const y0 = p().y;
    g.setVirtualAction('jump', true);
    if (hold > 0) g.advance(hold);
    const chargeAtRelease = p().charge;
    g.setVirtualAction('jump', false);
    let maxY = y0, airT = 0, chargeMax = 0, landed = false, apexCharge = 0;
    for (let i = 0; i < 200; i++) {
      g.advance(1 / 120);
      const s = p();
      if (s.mode === 'air') { airT += 1 / 120; if (s.y > maxY) { maxY = s.y; apexCharge = chargeAtRelease; } }
      else if (airT > 0) { landed = true; break; }
    }
    out.push({ hold, chargeAtRelease: +(+chargeAtRelease).toFixed(3), apexAboveGround: +(maxY - y0).toFixed(3), airTime: +airT.toFixed(3), landed, landedMode: p().mode });
  }
  return out;
});
console.log('OLLIE:', JSON.stringify(ollie, null, 1));

// ---------- 4. Nollie check ----------
const nollie = await ev(() => {
  const { g, reset, p } = window.__QA;
  const out = {};
  // ollie at slow roll
  for (const kind of ['ollie', 'nollie']) {
    reset(0, 30, 0);
    window.__QA.push(0.5);
    const a = p();
    if (kind === 'nollie') g.setVirtualAction('brake', true);
    g.setVirtualAction('jump', true);
    g.advance(0.35);
    g.setVirtualAction('jump', false);
    g.advance(1 / 120);
    g.setVirtualAction('brake', false);
    const b = p();
    out[kind] = { speedBefore: +a.speed.toFixed(2), vAfterPop: { x: +window.__QA.c().getState().velocity.x.toFixed(2), y: +window.__QA.c().getState().velocity.y.toFixed(2), z: +window.__QA.c().getState().velocity.z.toFixed(2) }, mode: b.mode };
    g.advance(1.2);
  }
  return out;
});
console.log('NOLLIE:', JSON.stringify(nollie, null, 1));

// ---------- 5. Tricks ----------
const tricks = await ev(() => {
  const { g, reset, p, board, hud } = window.__QA;
  const out = [];
  const cases = [
    { name: 'kickflip', press: ['kickflip'], delay: 0.04, holdGrab: 0 },
    { name: 'heelflip', press: ['heelflip'], delay: 0.04, holdGrab: 0 },
    { name: 'pop-shove-it', press: ['shoveit'], delay: 0.04, holdGrab: 0 },
    { name: 'frontside-shove-it', press: ['shoveit'], delay: 0.04, steer: 0.8, holdGrab: 0 },
    { name: 'varial-kickflip', press: ['heelflip', 'shoveit'], delay: 0.04, holdGrab: 0 },
    { name: '360-flip', press: ['kickflip', 'shoveit'], delay: 0.04, holdGrab: 0 },
    { name: 'indy-grab', press: [], delay: 0, holdGrab: 0.32 },
    { name: 'melon-grab', press: [], delay: 0, steer: -0.8, holdGrab: 0.32 },
  ];
  for (const cs of cases) {
    reset(0, 30, 0);
    window.__QA.push(1.8);
    g.setVirtualAction('jump', true);
    g.advance(0.34);
    g.setVirtualAction('jump', false);
    g.advance(0.02);
    if (cs.delay) g.advance(cs.delay);
    if (cs.steer) g.setVirtualAxes(cs.steer, 0, 0);
    for (const a of cs.press) g.pulseAction(a);
    if (cs.holdGrab) g.setVirtualAction('grab', true);
    let seen = new Set(), maxFlip = 0, maxShove = 0, maxGrab = 0, flipAngleMax = 0, shoveAngleMax = 0, maxH = 0;
    for (let i = 0; i < 14; i++) {
      g.advance(1 / 60);
      const b = board();
      if (b.activeTrickId) seen.add(b.activeTrickId);
      maxFlip = Math.max(maxFlip, Math.abs(b.flipAngle)); maxShove = Math.max(maxShove, Math.abs(b.shoveAngle)); maxGrab = Math.max(maxGrab, b.grabAmount);
    }
    if (cs.holdGrab) g.setVirtualAction('grab', false);
    if (cs.steer) g.setVirtualAxes(0, 0, 0);
    g.advance(0.9);
    const mid = { hud: hud(), p: p() };
    g.advance(1.6);
    const fin = { hud: hud(), p: p(), board: board() };
    out.push({ name: cs.name, seen: [...seen], midScore: mid.hud, finalScore: fin.hud, mode: fin.p.mode, maxFlip: +maxFlip.toFixed(2), maxShove: +maxShove.toFixed(2), maxGrab: +maxGrab.toFixed(2) });
  }
  return out;
});
console.log('TRICKS:', JSON.stringify(tricks, null, 1));
console.log('ERRORS:', errors);
await browser.close();
