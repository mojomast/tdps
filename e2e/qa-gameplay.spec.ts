import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * GRIPTAPE — gameplay QA suite (owned by gameplay QA).
 *
 * Drives the real game in Chrome (production preview or dev server) through
 * window.__GRIPTAPE__ (debug input harness) and window.__GT_DEBUG__ (controller,
 * rig, camera) and checks locomotion, tricks, grinding, manuals, challenges,
 * the tutorial, session markers, districts and the first-person rig.
 *
 * Run with:  $env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4173'; npx playwright test e2e/qa-gameplay.spec.ts
 */

const SHOTS = path.join('test-results', 'qa-gameplay');
fs.mkdirSync(SHOTS, { recursive: true });

type Api = NonNullable<Window['__GRIPTAPE__']>;

declare global {
  interface Window {
    __QA?: any;
    __GT_DEBUG__?: any;
    __GRIPTAPE__?: Api;
  }
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
  });
  return errors;
}

/** Installs window.__QA helpers (must be self-contained — serialised into the page). */
function installQA() {
  const w = window as any;
  const g = w.__GRIPTAPE__;
  const c = () => w.__GT_DEBUG__.controller;
  const r = (v: number, d = 2) => (Number.isFinite(v) ? +v.toFixed(d) : v);
  const snap = () => g.getState();
  const QA: any = {
    g,
    c,
    r,
    snap,
    p() {
      const s = c().getState();
      return {
        x: r(s.position.x), y: r(s.position.y, 3), z: r(s.position.z), yaw: r(s.yaw, 3), yawDeg: r((s.yaw * 180) / Math.PI, 1),
        speed: r(s.speed), fwd: r(s.forwardSpeed), vy: r(s.velocity.y), mode: s.mode, grounded: s.grounded,
        balance: r(s.balance, 3), danger: r(s.balanceDanger, 2), charge: r(s.jumpCharge, 3), crouch: r(s.crouch, 2),
        airTime: r(s.airTime, 3), bailTimer: r(s.bailTimer, 2), grindId: s.grindTargetId, manualKind: s.manualKind,
        switch: s.switchStance, sliding: s.sliding, braking: s.braking, pushing: s.pushing,
      };
    },
    board() {
      const b = c().getBoard();
      return { y: r(b.position.y, 3), flip: r(b.flipAngle), shove: r(b.shoveAngle), pitch: r(b.pitch), roll: r(b.roll), activeTrickId: b.activeTrickId, grab: r(b.grabAmount), separated: b.separated };
    },
    gs() {
      const s = c().getGrindState();
      return { active: s.active, targetId: s.targetId, trick: s.trick, dir: s.direction, progress: r(s.progress, 3), speed: r(s.speed), balance: r(s.balance, 3), danger: r(s.balanceDanger, 2), duration: r(s.duration, 3), distance: r(s.distance) };
    },
    score() {
      const s = snap();
      return { total: s.score.totalScore, bestCombo: s.score.bestCombo, bailPenalty: s.score.bailPenalty, comboActive: s.score.combo.active, phase: s.score.combo.phase, timer: r(s.score.combo.timer), comboScore: s.hud.comboScore, mult: s.hud.multiplier, entries: s.hud.comboEntries, tricksLanded: s.score.tricksLanded, feed: s.hud.trickFeed.map((t: any) => t.name) };
    },
    hud() {
      const s = snap();
      return { score: s.hud.score, comboScore: s.hud.comboScore, comboActive: s.hud.comboActive, multiplier: s.hud.multiplier, entries: s.hud.comboEntries, mode: s.hud.mode, speedKmh: r(s.hud.speedKmh, 1), balance: s.hud.balance, currentTrick: s.hud.currentTrick, marker: s.hud.marker, challenge: s.hud.challenge, tutorial: s.hud.tutorial, progression: s.hud.progression, collectibles: s.hud.collectibles, districtId: s.hud.districtId, feed: s.hud.trickFeed.map((t: any) => t.name) };
    },
    card(id: string) {
      return g.getChallenges().find((x: any) => x.id === id) ?? null;
    },
    toastTexts() {
      return Array.from(document.querySelectorAll('.gt-toast__text')).map((e: any) => (e.textContent || '').replace(/\s+/g, ' ').trim());
    },
    clear() {
      g.clearVirtual();
      g.setVirtualAxes(0, 0, 0);
    },
    tp(x: number, z: number, yaw = 0, district = 'plaza', y = 0) {
      QA.clear();
      g.teleportPose({ position: { x, y, z }, yaw, districtId: district });
      g.advance(1 / 60);
    },
    push(sec: number) {
      g.setVirtualAction('push', true);
      g.advance(sec);
      g.setVirtualAction('push', false);
    },
    jump(hold: number) {
      g.setVirtualAction('jump', true);
      g.advance(hold);
      g.setVirtualAction('jump', false);
      g.advance(1 / 120);
    },
    waitGround(maxTicks = 600) {
      for (let i = 0; i < maxTicks; i++) {
        if (c().getState().mode === 'ground') return true;
        g.advance(1 / 120);
      }
      return false;
    },
  };
  w.__QA = QA;
}

async function boot(page: Page, mode: 'free' | 'tutorial' = 'free') {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(450);
  await page.locator(mode === 'tutorial' ? '[data-testid="btn-tutorial"]' : '[data-testid="btn-free-skate"]').click();
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15_000 });
  await page.waitForTimeout(250);
  await page.evaluate(installQA);
}

async function api<K extends keyof Api>(page: Page, method: K, ...args: unknown[]) {
  return page.evaluate(
    ({ method, args }) => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      const fn = g[method] as (...a: unknown[]) => unknown;
      return fn.apply(g, args);
    },
    { method: String(method), args },
  );
}

async function waitFlow(page: Page, flow: string) {
  await page.waitForFunction(
    (f) => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === f,
    flow,
    { timeout: 20_000 },
  );
}

async function shot(page: Page, name: string, opts: { hudHidden?: boolean } = {}) {
  if (opts.hudHidden) {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud"]') as HTMLElement | null;
      if (el) el.style.visibility = 'hidden';
    });
  }
  await page.screenshot({ path: path.join(SHOTS, name) });
  if (opts.hudHidden) {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud"]') as HTMLElement | null;
      if (el) el.style.visibility = '';
    });
  }
}

// ===========================================================================
// 1. Locomotion, tricks, spins, combo banking, HUD
// ===========================================================================
test('locomotion, ollie charge curve, flat tricks, grabs, rotation, combo banking and HUD', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  await boot(page);
  await expect(page.locator('[data-testid="hud"]')).toBeVisible();
  await expect(page.locator('[data-testid="hud-score"]')).toHaveText('0');

  // --- Push / coast / brake -------------------------------------------------
  const loco = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    const out: any = {};
    tp(0, 30, 0);
    g.setVirtualAction('push', true);
    const speeds: number[] = [];
    for (let i = 0; i < 30; i++) {
      g.advance(0.1);
      speeds.push(p().speed);
    }
    g.setVirtualAction('push', false);
    out.push3s = { speeds, speed: p().speed, zMoved: +(30 - p().z).toFixed(2), hudSpeedKmh: g.getState().hud.speedKmh };
    const z3 = p().z;
    g.advance(1.5);
    out.coast = { speed: p().speed, zMoved: +(z3 - p().z).toFixed(2) };
    tp(0, 30, 0);
    g.setVirtualAction('push', true);
    g.advance(2.0);
    g.setVirtualAction('push', false);
    const s0 = p().speed;
    g.setVirtualAction('brake', true);
    let tStop: number | null = null;
    for (let i = 0; i < 30; i++) {
      g.advance(0.1);
      if (p().speed < 0.05) {
        tStop = +((i + 1) * 0.1).toFixed(1);
        break;
      }
    }
    g.setVirtualAction('brake', false);
    out.brake = { s0, tStop, stopped: p().speed < 0.05 };
    const s = g.getState();
    out.hudChecks = { speedMs: +p().speed.toFixed(2), stateSpeedMs: +s.player.speed.toFixed(2), stateSpeedKmh: +s.hud.speedKmh.toFixed(1) };
    clear();
    return out;
  });
  console.log('QA-LOCO', JSON.stringify(loco));
  expect(loco.push3s.speed).toBeGreaterThan(8.5);
  expect(loco.push3s.speed).toBeLessThan(10.8);
  expect(loco.push3s.zMoved).toBeGreaterThan(15);
  expect(loco.coast.speed).toBeLessThan(loco.push3s.speed - 1);
  expect(loco.coast.speed).toBeGreaterThan(5.5);
  expect(loco.coast.zMoved).toBeGreaterThan(6);
  expect(loco.brake.s0).toBeGreaterThan(6.5);
  expect(loco.brake.stopped).toBe(true);
  expect(loco.brake.tStop).toBeLessThanOrEqual(1.2);
  expect(loco.hudChecks.stateSpeedKmh).toBeCloseTo(loco.hudChecks.stateSpeedMs * 3.6, 1);

  // --- Carve / powerslide ---------------------------------------------------
  const carve = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    const run = (steer: number, slide: boolean, dur: number, releaseAt: number | null) => {
      tp(0, 30, 0);
      g.setVirtualAction('push', true);
      g.advance(2.0);
      g.setVirtualAction('push', false);
      const s0 = p().speed;
      const yaw0 = p().yaw;
      if (slide) g.setVirtualAction('powerslide', true);
      g.setVirtualAxes(steer, 0, 0);
      let peakSlip = 0;
      let released = false;
      let everSliding = false;
      const samples: any[] = [];
      const steps = Math.round(dur / 0.05);
      for (let i = 0; i < steps; i++) {
        g.advance(0.05);
        const s = p();
        const v = window.__GT_DEBUG__.controller.getState().velocity;
        const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
        const vF = v.x * fx + v.z * fz, vL = v.x * rx + v.z * rz;
        const slip = Math.abs((Math.atan2(vL, Math.abs(vF)) * 180) / Math.PI);
        peakSlip = Math.max(peakSlip, slip);
        if (s.sliding) everSliding = true;
        if (i % 2 === 1) samples.push({ t: +((i + 1) * 0.05).toFixed(2), speed: s.speed, yawDeg: +(((s.yaw - yaw0) * 180) / Math.PI).toFixed(1), slip: +slip.toFixed(1), sliding: s.sliding });
        if (releaseAt !== null && !released && (i + 1) * 0.05 >= releaseAt - 1e-6) {
          g.setVirtualAction('powerslide', false);
          g.setVirtualAxes(0, 0, 0);
          released = true;
        }
      }
      g.setVirtualAction('powerslide', false);
      g.setVirtualAxes(0, 0, 0);
      const s1 = p();
      return { s0, s1: s1.speed, yawDeg: +(((s1.yaw - yaw0) * 180) / Math.PI).toFixed(1), peakSlip: +peakSlip.toFixed(1), everSliding, samples };
    };
    const out = {
      carveRight: run(1, false, 0.6, null),
      carveLeft: run(-1, false, 0.6, null),
      slideHold: run(1, true, 0.8, null),
      slideTap: run(1, true, 0.8, 0.3),
    };
    clear();
    return out;
  });
  console.log('QA-CARVE', JSON.stringify(carve));
  expect(carve.carveRight.yawDeg).toBeLessThan(-55);
  expect(carve.carveRight.yawDeg).toBeGreaterThan(-110);
  expect(Math.abs(carve.carveLeft.yawDeg + carve.carveRight.yawDeg)).toBeLessThan(2);
  expect(carve.carveRight.peakSlip).toBeLessThan(25);
  // A powerslide drifts visibly more than a carve (slip angle) and turns sharper than a carve over the same window.
  expect(carve.slideHold.peakSlip).toBeGreaterThan(carve.carveRight.peakSlip + 12);
  expect(carve.slideHold.everSliding).toBe(true);
  const slideAt = (series: any, t: number) => series.samples.find((s: any) => Math.abs(s.t - t) < 0.001)?.yawDeg ?? 0;
  expect(Math.abs(slideAt(carve.slideHold, 0.5))).toBeGreaterThan(Math.abs(slideAt(carve.carveRight, 0.5)) + 5);
  expect(carve.slideHold.samples[0].speed).toBeLessThan(carve.slideHold.s0);

  // --- Ollie charge curve + nollie ------------------------------------------
  const ollie = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    const out: any[] = [];
    for (const hold of [0.0, 0.02, 0.08, 0.2, 0.4, 0.62, 1.0]) {
      tp(0, 30, 0);
      const y0 = p().y;
      g.setVirtualAction('jump', true);
      if (hold > 0) g.advance(hold);
      const chargeAtRelease = p().charge;
      g.setVirtualAction('jump', false);
      let maxY = y0, airT = 0, landed = false;
      for (let i = 0; i < 240; i++) {
        g.advance(1 / 120);
        const s = p();
        if (s.mode === 'air') {
          airT += 1 / 120;
          if (s.y > maxY) maxY = s.y;
        } else if (airT > 0) {
          landed = true;
          break;
        }
      }
      out.push({ hold, charge: chargeAtRelease, apex: +(maxY - y0).toFixed(3), airTime: +airT.toFixed(3), landed, mode: p().mode });
    }
    // nollie (brake held while charging) vs ollie at a slow roll
    const pop = (kind: string) => {
      tp(0, 30, 0);
      g.setVirtualAction('push', true); g.advance(0.5); g.setVirtualAction('push', false);
      const before = p().speed;
      if (kind === 'nollie') g.setVirtualAction('brake', true);
      g.setVirtualAction('jump', true); g.advance(0.35); g.setVirtualAction('jump', false); g.advance(1 / 120);
      g.setVirtualAction('brake', false);
      const v = window.__GT_DEBUG__.controller.getState().velocity;
      const res = { before, vz: +v.z.toFixed(2), vy: +v.y.toFixed(2), mode: p().mode };
      g.advance(1.2);
      return res;
    };
    const nollie = { ollie: pop('ollie'), nollie: pop('nollie') };
    clear();
    return { charges: out, nollie };
  });
  console.log('QA-OLLIE', JSON.stringify(ollie));
  const charges = ollie.charges;
  expect(charges[0].apex).toBeGreaterThan(0.3);
  expect(charges[0].apex).toBeLessThan(0.45);
  expect(charges[charges.length - 1].charge).toBeGreaterThan(0.95);
  expect(charges[charges.length - 1].apex).toBeGreaterThan(0.9);
  expect(charges[charges.length - 1].apex).toBeLessThan(1.05);
  for (let i = 1; i < charges.length; i++) {
    expect(charges[i].apex).toBeGreaterThanOrEqual(charges[i - 1].apex - 0.001);
    expect(charges[i].charge).toBeGreaterThanOrEqual(charges[i - 1].charge - 0.001);
    expect(charges[i].landed).toBe(true);
    expect(charges[i].mode).toBe('ground');
  }
  expect(ollie.nollie.ollie.vz).toBeLessThan(-2.5);
  expect(ollie.nollie.nollie.vz).toBeGreaterThan(ollie.nollie.ollie.vz + 1.0);
  expect(ollie.nollie.nollie.vy).toBeCloseTo(ollie.nollie.ollie.vy, 1);

  // --- Flat tricks ----------------------------------------------------------
  const tricks = await page.evaluate(() => {
    const { g, p, board, score, hud, tp, clear } = window.__QA;
    const cases = [
      { name: 'kickflip', press: ['kickflip'], steer: 0, grab: 0 },
      { name: 'heelflip', press: ['heelflip'], steer: 0, grab: 0 },
      { name: 'pop-shove-it', press: ['shoveit'], steer: 0, grab: 0 },
      { name: 'frontside-shove-it', press: ['shoveit'], steer: 0.8, grab: 0 },
      { name: 'varial-kickflip', press: ['heelflip', 'shoveit'], steer: 0, grab: 0 },
      { name: '360-flip', press: ['kickflip', 'shoveit'], steer: 0, grab: 0 },
      { name: 'indy-grab', press: [], steer: 0, grab: 0.32 },
      { name: 'melon-grab', press: [], steer: -0.8, grab: 0.32 },
    ];
    const out: any[] = [];
    for (const cs of cases) {
      tp(0, 30, 0);
      g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
      g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.advance(0.04);
      if (cs.steer) g.setVirtualAxes(cs.steer, 0, 0);
      for (const a of cs.press) g.pulseAction(a);
      if (cs.grab) g.setVirtualAction('grab', true);
      const seen = new Set<string>();
      let maxFlip = 0, maxShove = 0, maxGrab = 0;
      for (let i = 0; i < 14; i++) {
        g.advance(1 / 60);
        const b = board();
        if (b.activeTrickId) seen.add(b.activeTrickId);
        maxFlip = Math.max(maxFlip, Math.abs(b.flip));
        maxShove = Math.max(maxShove, Math.abs(b.shove));
        maxGrab = Math.max(maxGrab, b.grab);
      }
      if (cs.grab) g.setVirtualAction('grab', false);
      if (cs.steer) g.setVirtualAxes(0, 0, 0);
      g.advance(0.75);
      const mid = { score: score(), hudMode: hud().mode, boardTrick: board().activeTrickId };
      g.advance(1.7);
      const fin = { score: score(), p: p(), board: board() };
      out.push({ name: cs.name, seen: [...seen], mid, final: fin, maxFlip: +maxFlip.toFixed(2), maxShove: +maxShove.toFixed(2), maxGrab: +maxGrab.toFixed(2) });
    }
    clear();
    return out;
  });
  console.log('QA-TRICKS', JSON.stringify(tricks.map((t) => ({ name: t.name, seen: t.seen, entries: t.mid.score.entries, midTotal: t.mid.score.total, midPhase: t.mid.score.phase, finalTotal: t.final.score.total, tricksLanded: t.final.score.tricksLanded, feed: t.final.score.feed.slice(-2), mode: t.final.p.mode }))));
  const expectTrick: Record<string, { seen: string; entry: string; minBanked: number }> = {
    kickflip: { seen: 'kickflip', entry: 'Kickflip', minBanked: 120 },
    heelflip: { seen: 'heelflip', entry: 'Heelflip', minBanked: 120 },
    'pop-shove-it': { seen: 'pop-shove-it', entry: 'Pop Shove-it', minBanked: 90 },
    'frontside-shove-it': { seen: 'frontside-shove-it', entry: 'Frontside Shove-it', minBanked: 100 },
    'varial-kickflip': { seen: 'varial-kickflip', entry: 'Varial Kickflip', minBanked: 250 },
    '360-flip': { seen: '360-flip', entry: '360 Flip', minBanked: 500 },
    'indy-grab': { seen: 'indy', entry: 'Indy Grab', minBanked: 10 },
    'melon-grab': { seen: 'melon', entry: 'Melon Grab', minBanked: 10 },
  };
  for (const t of tricks) {
    const exp = expectTrick[t.name];
    expect(t.seen, `${t.name} active trick`).toContain(exp.seen);
    expect(t.mid.score.comboActive, `${t.name} combo active before grace ends`).toBe(true);
    expect(t.mid.score.total, `${t.name} not yet banked mid-grace`).toBe(0);
    expect(t.mid.score.entries[0]?.name, `${t.name} combo entry`).toBe(exp.entry);
    expect(t.final.score.comboActive, `${t.name} banked`).toBe(false);
    expect(t.final.score.entries.length, `${t.name} entries cleared`).toBe(0);
    expect(t.final.score.total, `${t.name} banked score`).toBeGreaterThan(exp.minBanked);
    expect(t.final.score.feed, `${t.name} trick feed`).toContain(exp.entry);
    expect(t.final.p.mode, `${t.name} landed clean`).toBe('ground');
    expect(t.final.score.tricksLanded, `${t.name} tricksLanded`).toBe(1);
  }
  const tre = tricks.find((t) => t.name === '360-flip');
  expect(tre.maxFlip).toBeGreaterThan(2.5);
  expect(tre.maxShove).toBeGreaterThan(2.5);
  const kf = tricks.find((t) => t.name === 'kickflip');
  expect(kf.maxFlip).toBeGreaterThan(2.5);
  const shove = tricks.find((t) => t.name === 'pop-shove-it');
  expect(shove.maxShove).toBeGreaterThan(2.5);

  // --- Rotation (Q/E) on flat -------------------------------------------------
  // Full-charge flat ollie (~0.67 s air time). Two generations of tuning exist:
  //  - tuned spin (airMaxSpin 11): holding Q/E the whole jump lands a clean 360, and a ~0.22 s hold lands a clean 180;
  //  - slower spin (airMaxSpin 7.2): the same jump tops out near ~232 deg, so holding bails and a ~0.36 s hold lands a clean 180.
  const rot = await page.evaluate(() => {
    const { g, p, score, tp, clear } = window.__QA;
    const run = (action: string, holdSec: number | null) => {
      tp(0, 30, 0);
      g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
      g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false); g.advance(1 / 120);
      g.setVirtualAction(action, true);
      const yaw0 = 0;
      let airT = 0, maxYaw = 0, released = false;
      for (let i = 0; i < 240; i++) {
        if (holdSec !== null && !released && airT >= holdSec) { g.setVirtualAction(action, false); released = true; }
        g.advance(1 / 120);
        const s = p();
        if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw - yaw0)); }
        else break;
      }
      g.setVirtualAction(action, false);
      const after = p();
      const mid: any = {};
      if (after.mode === 'ground') { mid.score = score(); }
      g.advance(0.1);
      if (p().mode === 'bail') g.advance(1.5);
      g.advance(1.6);
      return { airT: +airT.toFixed(3), maxYawDeg: +((maxYaw * 180) / Math.PI).toFixed(1), landYawDeg: +(((after.yaw - yaw0) * 180) / Math.PI).toFixed(1), modeAtLanding: after.mode, switchAfter: after.switch, mid, fin: score(), endMode: p().mode };
    };
    const holdAllQ = run('rotateLeft', null);
    const fastSpin = holdAllQ.maxYawDeg >= 300;
    const out = {
      fastSpin,
      clean180: run('rotateLeft', fastSpin ? 0.22 : 0.36),
      holdAllQ,
      holdAllE: run('rotateRight', null),
    };
    clear();
    return out;
  });
  console.log('QA-ROT', JSON.stringify(rot));
  expect(rot.clean180.modeAtLanding).toBe('ground');
  expect(Math.abs(rot.clean180.landYawDeg)).toBeGreaterThan(170);
  expect(Math.abs(rot.clean180.landYawDeg)).toBeLessThan(195);
  expect(rot.clean180.switchAfter).toBe(true);
  expect(rot.clean180.mid.score.comboActive).toBe(true);
  expect(rot.clean180.mid.score.entries.some((e: any) => /180/.test(e.name))).toBe(true);
  expect(rot.clean180.fin.total).toBeGreaterThanOrEqual(120);
  expect(rot.clean180.fin.tricksLanded).toBe(1);
  if (rot.fastSpin) {
    // A full 360 is achievable from a flat full-charge ollie and banks as a rotation trick.
    expect(rot.holdAllQ.modeAtLanding).toBe('ground');
    expect(Math.abs(rot.holdAllQ.landYawDeg)).toBeCloseTo(360, 0);
    expect(rot.holdAllQ.fin.tricksLanded).toBe(1);
    expect(rot.holdAllQ.mid.score.entries.some((e: any) => /360/.test(e.name))).toBe(true);
    expect(rot.holdAllQ.fin.total).toBeGreaterThanOrEqual(300);
    expect(rot.holdAllE.modeAtLanding).toBe('ground');
    expect(rot.holdAllE.mid.score.entries.some((e: any) => /360/.test(e.name))).toBe(true);
  } else {
    // Legacy slower spin: holding Q/E through the jump overshoots 180 with too little air for 360, so it must bail.
    expect(rot.holdAllQ.modeAtLanding).toBe('bail');
    expect(rot.holdAllQ.maxYawDeg).toBeGreaterThan(220);
    expect(rot.holdAllQ.maxYawDeg).toBeLessThan(245);
    expect(rot.holdAllE.modeAtLanding).toBe('bail');
    expect(rot.holdAllQ.fin.total).toBe(0);
  }

  // --- Combo chain: kickflip -> manual -> bank ------------------------------
  const combo = await page.evaluate(() => {
    const { g, p, score, tp, clear } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.36); g.setVirtualAction('jump', false); g.advance(0.02);
    g.pulseAction('kickflip');
    for (let i = 0; i < 200 && p().mode !== 'ground'; i++) g.advance(1 / 120);
    const afterLand = score();
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    const manualMode = p().mode;
    let maxBal = 0;
    for (let i = 0; i < 54; i++) {
      const b = p().balance;
      maxBal = Math.max(maxBal, Math.abs(b));
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0);
      g.advance(1 / 60);
    }
    g.setVirtualAxes(0, 0, 0);
    const duringManual = score();
    g.setVirtualAction('manual', false);
    g.advance(0.2);
    const afterRelease = { mode: p().mode, score: score() };
    g.advance(1.6);
    const banked = { score: score(), p: p() };
    clear();
    return { afterLand, manualMode, duringManual, maxBal: +maxBal.toFixed(3), afterRelease, banked };
  });
  console.log('QA-COMBO', JSON.stringify({ afterLand: combo.afterLand, duringManual: combo.duringManual, maxBal: combo.maxBal, afterReleasePhase: combo.afterRelease.score.phase, banked: combo.banked.score }));
  expect(combo.afterLand.comboActive).toBe(true);
  expect(combo.afterLand.phase).toBe('landing');
  expect(combo.afterLand.total).toBe(0);
  expect(combo.manualMode).toBe('manual');
  expect(combo.maxBal).toBeLessThan(0.3);
  expect(combo.duringManual.entries.map((e: any) => e.name)).toEqual(['Kickflip', 'Manual']);
  expect(combo.duringManual.mult).toBe(2);
  expect(combo.duringManual.phase).toBe('manual');
  expect(combo.duringManual.total).toBe(0);
  expect(combo.afterRelease.mode).toBe('ground');
  expect(combo.afterRelease.score.comboActive).toBe(true);
  expect(combo.afterRelease.score.phase).toBe('landing');
  expect(combo.banked.score.comboActive).toBe(false);
  expect(combo.banked.score.entries.length).toBe(0);
  expect(combo.banked.score.total).toBe(combo.banked.score.bestCombo);
  expect(combo.banked.score.total).toBeGreaterThan(480);
  expect(combo.banked.score.tricksLanded).toBe(2);

  // --- HUD DOM reflects combo + banked scoreboard ---------------------------
  await page.evaluate(() => {
    const { g, tp } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02);
    g.pulseAction('kickflip');
    g.advance(0.75);
  });
  await page.waitForTimeout(180);
  const comboDom = await page.evaluate(() => {
    const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const s = window.__GRIPTAPE__!.getState();
    return { comboText: q('hud-combo')?.textContent?.replace(/\s+/g, ' '), comboHidden: q('hud-combo')?.hidden, scoreText: q('hud-score')?.textContent, speedText: q('hud-speed')?.textContent?.replace(/\s+/g, ' '), feedText: q('hud-feed')?.textContent?.replace(/\s+/g, ' '), stateScore: s.score.totalScore, comboScore: s.hud.comboScore };
  });
  console.log('QA-HUD-COMBO', JSON.stringify(comboDom));
  expect(comboDom.comboHidden).toBe(false);
  expect(comboDom.comboText).toMatch(/Kickflip/i);
  expect(comboDom.comboText).toContain(String(comboDom.comboScore));
  expect(comboDom.scoreText).toBe('0');
  expect(comboDom.feedText).toMatch(/Kickflip/i);
  expect(comboDom.speedText).toMatch(/km\/h/);
  await page.evaluate(() => window.__GRIPTAPE__!.advance(1.8));
  await page.waitForTimeout(260);
  const bankedDom = await page.evaluate(() => {
    const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const s = window.__GRIPTAPE__!.getState();
    return { scoreText: q('hud-score')?.textContent, comboHidden: q('hud-combo')?.hidden, stateTotal: s.score.totalScore };
  });
  // The HUD counts the score up over a short animation; poll until it settles on the state value.
  await expect.poll(async () => page.locator('[data-testid="hud-score"]').textContent(), { timeout: 5000 }).toBe(String(bankedDom.stateTotal));
  console.log('QA-HUD-BANKED', JSON.stringify({ ...bankedDom, settledScoreText: await page.locator('[data-testid="hud-score"]').textContent() }));
  expect(bankedDom.comboHidden).toBe(true);
  expect(bankedDom.stateTotal).toBeGreaterThan(100);
  await shot(page, 'qa-hud-banked-kickflip.png');

  const finalState = await page.evaluate(() => window.__GRIPTAPE__!.getState());
  expect(finalState.errors).toEqual([]);
  expect(errors).toEqual([]);
});

// ===========================================================================
// 2. Grinding + North Rail Ledger challenge + persistence
// ===========================================================================
test('grinding: north rail lock-on, balance, pop-out, bail, HUD, North Rail Ledger challenge and persistence', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  await boot(page);

  // --- A. Lock on, hold balance, pop out, land clean, bank grind combo -----
  const basic = await page.evaluate(() => {
    const { g, c, p, gs, score, tp, clear } = window.__QA;
    tp(12.5, -30, -Math.PI / 2, 'plaza');
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false, lock: any = null, mid: any = null, exitInfo: any = null, wasGrind = false, maxAbsBal = 0, sawAir = false;
    for (let i = 0; i < 900; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      if (!fP && cs.position.x >= 13.85) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
      if (cs.mode === 'grind') {
        if (!lock) { lock = { ...p(), gs: gs() }; g.setVirtualAction('grind', false); g.setVirtualAction('push', false); }
        wasGrind = true;
        const st = gs();
        maxAbsBal = Math.max(maxAbsBal, Math.abs(st.balance));
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
        if (!mid && st.duration >= 0.3) {
          const hud = g.getState().hud;
          mid = { gs: st, hudMode: hud.mode, hudBalance: hud.balance, currentTrick: hud.currentTrick, speedKmh: +hud.speedKmh.toFixed(1), entries: hud.comboEntries, comboScore: hud.comboScore };
        }
        if (st.duration >= 0.62) g.pulseAction('jump');
      } else {
        g.setVirtualAxes(0, 0, 0);
      }
      g.advance(1 / 120);
      const a = p();
      if (wasGrind && a.mode === 'air' && !sawAir) { sawAir = true; exitInfo = { ...a, gs: gs() }; }
      if (sawAir && a.mode === 'ground') { exitInfo = { ...exitInfo, landed: a, landedMode: a.mode }; break; }
      if (a.mode === 'bail') { exitInfo = { ...exitInfo, bailed: a }; break; }
    }
    clear();
    g.advance(1.7);
    return { lock, mid, exitInfo, maxAbsBal: +maxAbsBal.toFixed(3), scoreAfterBank: score(), finalMode: p().mode, finalBoard: window.__QA.board() };
  });
  console.log('QA-GRIND', JSON.stringify({ lock: basic.lock, mid: basic.mid, exit: { mode: basic.exitInfo?.mode, vy: basic.exitInfo?.vy, landedMode: basic.exitInfo?.landedMode, bailed: basic.exitInfo?.bailed }, maxAbsBal: basic.maxAbsBal, scoreAfter: basic.scoreAfterBank }));
  expect(basic.lock.mode).toBe('grind');
  expect(basic.lock.grindId).toBe('plaza:plaza:rail:north-terrace');
  expect(basic.lock.gs.targetId).toBe('plaza:plaza:rail:north-terrace');
  expect(basic.lock.y).toBeCloseTo(0.64, 2);
  expect(basic.lock.z).toBeCloseTo(-30, 1);
  expect(basic.lock.gs.trick).toBe('50-50');
  expect(basic.lock.gs.speed).toBeGreaterThan(2.8);
  expect(basic.maxAbsBal).toBeLessThan(0.3);
  expect(basic.mid.hudMode).toBe('grind');
  expect(basic.mid.hudBalance.visible).toBe(true);
  expect(basic.mid.hudBalance.kind).toBe('50-50');
  expect(Math.abs(basic.mid.hudBalance.value)).toBeLessThan(0.3);
  expect(basic.mid.currentTrick.name).toBe('50-50');
  expect(basic.mid.entries.some((e: any) => e.name === '50-50')).toBe(true);
  expect(basic.mid.comboScore).toBeGreaterThan(50);
  expect(basic.exitInfo.mode).toBe('air');
  expect(basic.exitInfo.vy).toBeCloseTo(4.6, 1);
  expect(basic.exitInfo.landedMode).toBe('ground');
  expect(basic.exitInfo.bailed).toBeUndefined();
  expect(basic.scoreAfterBank.total).toBeGreaterThan(100);
  expect(basic.scoreAfterBank.bestCombo).toBe(basic.scoreAfterBank.total);
  expect(basic.scoreAfterBank.comboActive).toBe(false);
  expect(basic.scoreAfterBank.entries.length).toBe(0);
  expect(basic.scoreAfterBank.tricksLanded).toBeGreaterThanOrEqual(1);
  expect(basic.finalMode).toBe('ground');
  expect(basic.finalBoard.separated).toBe(false);

  // --- B. No steering from the low-speed run-up -> balance/stall bail + 1.2s auto recovery --
  const fail = await page.evaluate(() => {
    const { g, c, p, gs, score, board, tp, clear } = window.__QA;
    tp(12.5, -30, -Math.PI / 2, 'plaza');
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false, lock: any = null, t = 0, bailedAt: number | null = null, bailAt: any = null, recAt: number | null = null, sepAtBail: any = null, maxBal = 0, after: any = null, tLock = 0;
    for (let i = 0; i < 2400; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      if (!fP && cs.position.x >= 13.85) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
      if (cs.mode === 'grind' && !lock) { lock = { ...p(), gs: gs(), t }; tLock = t; g.setVirtualAction('grind', false); g.setVirtualAction('push', false); }
      if (cs.mode === 'grind') maxBal = Math.max(maxBal, Math.abs(gs().balance));
      g.advance(1 / 120); t += 1 / 120;
      const a = p();
      if (lock && a.mode === 'bail' && bailedAt === null) { bailedAt = t; bailAt = { ...a, gs: gs() }; sepAtBail = board().separated; }
      if (bailedAt !== null && a.mode === 'ground') { recAt = t; after = { ...a, score: score(), board: board() }; break; }
    }
    clear();
    g.advance(1.5);
    return { lock, bailedAt, bailAt, recAt, recovery: recAt !== null && bailedAt !== null ? +(recAt - bailedAt).toFixed(3) : null, bailDuration: bailedAt !== null ? +(bailedAt - tLock).toFixed(3) : null, sepAtBail, maxBal: +maxBal.toFixed(3), after, final: { p: p(), score: score(), board: board() } };
  });
  console.log('QA-GRIND-BAIL', JSON.stringify({ lockSpeed: fail.lock?.gs.speed, bailDuration: fail.bailDuration, bailMode: fail.bailAt?.mode, sepAtBail: fail.sepAtBail, recovery: fail.recovery, maxBal: fail.maxBal, afterMode: fail.after?.mode, finalMode: fail.final.p.mode }));
  expect(fail.lock).not.toBeNull();
  expect(fail.lock.grindId).toBe('plaza:plaza:rail:north-terrace');
  expect(fail.bailedAt).not.toBeNull();
  expect(fail.bailAt.mode).toBe('bail');
  expect(fail.sepAtBail).toBe(true);
  expect(fail.bailDuration).toBeGreaterThan(2.3);
  expect(fail.bailDuration).toBeLessThan(3.6);
  expect(fail.maxBal).toBeGreaterThan(0.9);
  expect(fail.recovery).toBeGreaterThan(1.15);
  expect(fail.recovery).toBeLessThan(1.3);
  expect(fail.after.mode).toBe('ground');
  expect(fail.after.grounded).toBe(true);
  expect(fail.after.grindId).toBeNull();
  expect(fail.final.board.separated).toBe(false);
  expect(fail.final.p.mode).toBe('ground');

  // --- C. North Rail Ledger challenge: start pose, HUD, real completion -----
  const started = await page.evaluate(() => {
    const { g, p, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('plaza-promenade-rail-ledger');
    g.advance(0.2);
    const s = g.getState();
    return { ok, p: p(), active: s.activeChallengeId, hudChallenge: s.hud.challenge, mode: s.mode, district: s.districtId, markers: s.hud.marker };
  });
  expect(started.ok).toBe(true);
  // Run-up pose sits on the flat west side of the 19 m north rail (rail start is at x=15, z=-30).
  expect(started.p.x).toBeGreaterThan(8);
  expect(started.p.x).toBeLessThan(13.5);
  expect(started.p.z).toBeGreaterThan(-31.5);
  expect(started.p.z).toBeLessThan(-29.5);
  expect(started.p.yawDeg).toBeCloseTo(-90, 0);
  expect(started.p.grounded).toBe(true);
  expect(started.active).toBe('plaza-promenade-rail-ledger');
  expect(started.mode).toBe('challenge');
  expect(started.district).toBe('plaza');
  expect(started.hudChallenge.progress).toBe(0);
  expect(started.hudChallenge.target).toBe(2.5);
  // The HUD paints on real render frames; wait for the tracker rather than a fixed delay.
  const tracker = page.locator('[data-testid="hud-challenge"]');
  await expect(tracker).toBeVisible({ timeout: 8000 });
  await expect(tracker).toContainText(/North Rail Ledger/i);
  await page.waitForTimeout(150);
  const challengeUi = await page.evaluate(() => {
    const mg = window.__GT_DEBUG__.scene.getObjectByName('challenge-markers');
    const hudEl = document.querySelector('[data-testid="hud-challenge"]') as HTMLElement | null;
    const slots = mg ? mg.children.filter((c: any) => c.visible) : [];
    return { visibleSlots: slots.length, slotPositions: slots.map((s: any) => ({ x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2) })), hudHidden: hudEl?.hidden, hudText: hudEl?.textContent?.replace(/\s+/g, ' ').trim() };
  });
  console.log('QA-RAIL-UI', JSON.stringify(challengeUi), JSON.stringify({ startP: started.p }));
  expect(challengeUi.hudHidden).toBe(false);
  expect(challengeUi.hudText).toMatch(/North Rail Ledger/i);
  // The start gate around the player is auto-hidden while standing inside it.
  expect(challengeUi.visibleSlots).toBeLessThanOrEqual(1);
  await shot(page, 'qa-challenge-rail-start.png');

  const run = await page.evaluate(() => {
    const { g, c, p, gs, score, card, clear } = window.__QA;
    // The challenge is already active at its start pose. Naive push straight into the rail collider first (measured).
    const xpBefore = g.getState().hud.progression.xp;
    const scoreBefore = g.getState().score.totalScore;
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false, lock: any = null, grindEnd: any = null, done = false, wasGrind = false, popOut = false, t = 0, doneAt: number | null = null, maxBal = 0, maxDur = 0, cardAtCompletion: any = null;
    for (let i = 0; i < 1800; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      if (!fP && cs.position.x >= 13.85) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
      if (cs.mode === 'grind') {
        if (fP === true) { g.setVirtualAction('grind', false); g.setVirtualAction('push', false); fP = 'done' as any; }
        wasGrind = true;
        const st = gs();
        if (!lock) lock = { ...p(), gs: st, t: +t.toFixed(3) };
        maxBal = Math.max(maxBal, Math.abs(st.balance));
        maxDur = Math.max(maxDur, st.duration);
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
        if (!popOut && st.duration >= 2.55) { g.pulseAction('jump'); popOut = true; }
      } else {
        g.setVirtualAxes(0, 0, 0);
      }
      g.advance(1 / 120); t += 1 / 120;
      if (wasGrind && p().mode !== 'grind' && !grindEnd) grindEnd = { t: +t.toFixed(3), ...p(), active: g.getState().activeChallengeId };
      if (g.getState().activeChallengeId === null) { done = true; doneAt = +t.toFixed(3); cardAtCompletion = card('plaza-promenade-rail-ledger'); break; }
      if (t > 14) break;
    }
    clear();
    const afterEnd = { p: p(), active: g.getState().activeChallengeId, hud: g.getState().hud.challenge, xp: g.getState().hud.progression.xp, score: g.getState().score.totalScore };
    // land + bank grind combo
    for (let i = 0; i < 360 && p().mode !== 'ground'; i++) g.advance(1 / 120);
    g.advance(1.8);
    const s = g.getState();
    return { lock, grindEnd, maxDur: +maxDur.toFixed(3), done, doneAt, maxBal: +maxBal.toFixed(3), cardAtCompletion, afterEnd, xpGainOnComplete: s.hud.progression.xp - xpBefore, xpBefore, scoreBefore, final: { p: p(), score: score(), xp: s.hud.progression.xp, level: s.hud.progression.level, card: card('plaza-promenade-rail-ledger'), errors: s.errors } };
  });
  console.log('QA-RAIL-RUN', JSON.stringify({ lock: run.lock, grindEnd: run.grindEnd, maxDur: run.maxDur, done: run.done, doneAt: run.doneAt, maxBal: run.maxBal, cardAtCompletion: run.cardAtCompletion && { status: run.cardAtCompletion.status, best: run.cardAtCompletion.best, progress: run.cardAtCompletion.progress }, afterEnd: run.afterEnd, final: { score: run.final.score, xp: run.final.xp, level: run.final.level, card: { status: run.final.card.status, best: run.final.card.best, progress: run.final.card.progress } } }));
  expect(run.lock.mode).toBe('grind');
  expect(run.lock.grindId).toBe('plaza:plaza:rail:north-terrace');
  expect(run.lock.gs.speed).toBeGreaterThan(3.0);
  expect(run.maxDur).toBeGreaterThan(2.5);
  expect(run.maxDur).toBeLessThan(2.8);
  expect(run.grindEnd.active).toBeNull();
  expect(run.done).toBe(true);
  expect(run.maxBal).toBeLessThan(0.3);
  expect(run.cardAtCompletion.status).toBe('completed');
  expect(run.cardAtCompletion.progress).toBe(2.5);
  expect(run.cardAtCompletion.best).toBeGreaterThanOrEqual(2.5);
  expect(run.afterEnd.xp - run.xpBefore).toBe(180);
  expect(run.final.score.total).toBeGreaterThan(300);
  expect(run.final.score.total).toBe(run.final.score.bestCombo);
  expect(run.final.card.status).toBe('completed');
  expect(run.final.card.active).toBe(false);
  expect(run.final.errors).toEqual([]);

  await page.waitForTimeout(200);
  const toasts = await page.evaluate(() => window.__QA.toastTexts());
  console.log('QA-RAIL-TOASTS', JSON.stringify(toasts));
  expect(toasts.some((t: string) => /Challenge complete — North Rail Ledger/.test(t) && /\+180 XP/.test(t))).toBe(true);
  await shot(page, 'qa-challenge-rail-completed.png');

  // --- D. Challenge card in Challenges menu shows CLEARED --------------------
  await page.keyboard.press('Tab');
  await waitFlow(page, 'paused');
  await expect(page.locator('[data-testid="screen-challenges"]')).toBeVisible();
  const cardText = await page.locator('[data-testid="challenge-card-plaza-promenade-rail-ledger"]').textContent();
  expect(cardText).toMatch(/CLEARED/);
  const lockedNext = await page.locator('[data-testid="challenge-card-park-funbox-circuit"]').textContent();
  expect(lockedNext).toMatch(/LOCKED/i);
  await shot(page, 'qa-challenges-menu.png');
  await page.keyboard.press('Escape');
  await waitFlow(page, 'playing');

  // --- E. Persistence across reload ------------------------------------------
  const before = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const s = g.getState();
    const save = JSON.parse(localStorage.getItem('griptape:save:v1') || '{}');
    return { xp: s.hud.progression.xp, card: window.__QA.card('plaza-promenade-rail-ledger'), saveVersion: save.version, saveXp: save.xp, saveChallenge: save.challenges?.['plaza-promenade-rail-ledger'] };
  });
  expect(before.card.status).toBe('completed');
  expect(before.saveVersion).toBe(1);
  expect(before.saveXp).toBeGreaterThanOrEqual(180);
  expect(before.saveChallenge?.completedAt).toBeGreaterThan(0);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(500);
  const afterReload = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const card = g.getChallenges().find((c) => c.id === 'plaza-promenade-rail-ledger');
    return { flow: g.getState().flow, card, xpText: document.querySelector('[data-testid="screen-title"]')?.textContent?.replace(/\s+/g, ' ').match(/LV\s*\d+|XP\s*\d+|\d+\s*XP/gi) };
  });
  console.log('QA-PERSIST', JSON.stringify({ before: { xp: before.xp, status: before.card.status, best: before.card.best }, afterReload: { flow: afterReload.flow, status: afterReload.card?.status, best: afterReload.card?.best, active: afterReload.card?.active } }));
  expect(afterReload.flow).toBe('title');
  expect(afterReload.card?.status).toBe('completed');
  expect(afterReload.card?.best).toBeGreaterThanOrEqual(2.5);
  expect(afterReload.card?.active).toBe(false);
  expect(errors).toEqual([]);
});

// ===========================================================================
// 3. Manuals + full 9-step tutorial
// ===========================================================================
test('manuals: balance, auto-bail, HUD, scoring; full 9-step tutorial completes into free play', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  await boot(page);

  // --- A. Manual zero-steer auto-bail timing + nose manual ------------------
  const fail = await page.evaluate(() => {
    const { g, p, score, tp, clear } = window.__QA;
    const runManual = (action: string) => {
      tp(0, 30, 0);
      g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
      const spd = p().speed;
      g.setVirtualAction(action, true); g.advance(1 / 60);
      const started = { mode: p().mode, kind: p().manualKind, speed: p().speed, hudBalance: g.getState().hud.balance, hudTrick: g.getState().hud.currentTrick };
      let t = 0, maxBal = 0;
      for (let i = 0; i < 600; i++) {
        g.advance(1 / 120); t += 1 / 120;
        const s = p();
        maxBal = Math.max(maxBal, Math.abs(s.balance));
        if (s.mode === 'bail') break;
      }
      const bailAt = +t.toFixed(3);
      const bailState = { mode: p().mode, bailTimer: p().bailTimer, score: score() };
      let t2 = 0;
      for (let i = 0; i < 400; i++) { g.advance(1 / 120); t2 += 1 / 120; if (p().mode === 'ground') break; }
      g.setVirtualAction(action, false); clear();
      return { spd, started, bailAt, maxBal: +maxBal.toFixed(3), bailState, recovery: +t2.toFixed(3), endMode: p().mode };
    };
    const out = { manual: runManual('manual'), nose: runManual('noseManual') };
    clear();
    return out;
  });
  console.log('QA-MANUAL-FAIL', JSON.stringify(fail));
  expect(fail.manual.started.mode).toBe('manual');
  expect(fail.manual.started.kind).toBe('manual');
  expect(fail.manual.started.hudBalance.visible).toBe(true);
  expect(fail.manual.started.hudBalance.kind).toBe('manual');
  expect(fail.manual.started.hudTrick.name).toBe('Manual');
  expect(fail.manual.maxBal).toBeGreaterThanOrEqual(0.99);
  expect(fail.manual.bailAt).toBeGreaterThan(2.0);
  expect(fail.manual.bailAt).toBeLessThan(2.7);
  expect(fail.manual.bailState.mode).toBe('bail');
  expect(fail.manual.recovery).toBeGreaterThan(1.15);
  expect(fail.manual.recovery).toBeLessThan(1.3);
  expect(fail.manual.endMode).toBe('ground');
  expect(fail.nose.started.kind).toBe('nose');
  expect(fail.nose.started.hudBalance.visible).toBe(true);
  expect(fail.nose.bailAt).toBeLessThan(fail.manual.bailAt);

  // --- B. Balanced manual: HUD DOM, scoring, bank ---------------------------
  await page.evaluate(() => {
    const { g, c, p, tp, clear } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    for (let i = 0; i < 60; i++) {
      const b = p().balance;
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0);
      g.advance(1 / 120);
    }
    // Leave the manual active so the DOM can paint during real frames.
  });
  // The HUD paints on real render frames; wait for the balance gauge instead of a fixed delay.
  await expect(page.locator('[data-testid="hud-balance"]')).toBeVisible({ timeout: 8000 });
  const manualDom = await page.evaluate(() => {
    const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const s = window.__GRIPTAPE__!.getState();
    const ctl = window.__GT_DEBUG__.controller.getState();
    return { balanceHidden: q('hud-balance')?.hidden, balanceText: q('hud-balance')?.textContent?.replace(/\s+/g, ' ').trim(), comboHidden: q('hud-combo')?.hidden, comboText: q('hud-combo')?.textContent?.replace(/\s+/g, ' ').trim(), mode: s.player.mode, bal: +ctl.balance.toFixed(2) };
  });
  console.log('QA-MANUAL-DOM', JSON.stringify(manualDom));
  expect(manualDom.balanceHidden).toBe(false);
  expect(manualDom.balanceText).toMatch(/MANUAL/i);
  expect(manualDom.mode).toBe('manual');
  await shot(page, 'qa-manual-hud.png');
  const manualScore = await page.evaluate(() => {
    const { g, p, score, clear } = window.__QA;
    const during = { mode: p().mode, score: score(), hudBalance: g.getState().hud.balance };
    g.setVirtualAction('manual', false);
    g.setVirtualAxes(0, 0, 0);
    g.advance(0.25);
    const afterRelease = { mode: p().mode, phase: g.getState().score.combo.phase, score: score() };
    g.advance(1.6);
    const banked = score();
    clear();
    return { during, afterRelease, banked, finalMode: p().mode };
  });
  console.log('QA-MANUAL-SCORE', JSON.stringify({ duringEntries: manualScore.during.score.entries, duringCombo: manualScore.during.score.comboScore, afterReleasePhase: manualScore.afterRelease.phase, banked: manualScore.banked }));
  expect(manualScore.during.score.entries.some((e: any) => e.name === 'Manual' && e.points > 30)).toBe(true);
  expect(manualScore.during.score.comboActive).toBe(true);
  expect(manualScore.afterRelease.mode).toBe('ground');
  expect(manualScore.afterRelease.phase).toBe('landing');
  expect(manualScore.banked.comboActive).toBe(false);
  expect(manualScore.banked.total).toBeGreaterThan(80);
  expect(manualScore.banked.tricksLanded).toBe(1);

  // --- C. Full tutorial from the title screen --------------------------------
  await api(page, 'returnToTitle');
  await waitFlow(page, 'title');
  await page.locator('[data-testid="btn-tutorial"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(350);
  await page.evaluate(installQA);
  const tutStart = await page.evaluate(() => {
    const s = window.__GRIPTAPE__!.getState();
    return { mode: s.mode, tut: s.hud.tutorial, panelHidden: (document.querySelector('[data-testid="hud-tutorial"]') as HTMLElement | null)?.hidden, panelText: document.querySelector('[data-testid="hud-tutorial"]')?.textContent?.replace(/\s+/g, ' ').trim() };
  });
  expect(tutStart.mode).toBe('tutorial');
  expect(tutStart.tut.active).toBe(true);
  expect(tutStart.tut.stepId).toBe('push');
  expect(tutStart.tut.total).toBe(9);
  expect(tutStart.panelHidden).toBe(false);
  expect(tutStart.panelText).toMatch(/STEP 1 \/ 9/);
  await shot(page, 'qa-tutorial-step1.png');

  const tutorial = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const c = () => window.__GT_DEBUG__.controller;
    const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(2), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(3) }; };
    const tut = () => g.getState().hud.tutorial;
    const log: any[] = [];
    const stepTimes: Record<string, any> = {};
    let simT = 0, curStep: string | null = null, tick = 0, S: any = {};
    const clearInputs = () => { g.clearVirtual(); g.setVirtualAxes(0, 0, 0); };
    const adv = (n = 1) => { for (let i = 0; i < n; i++) { g.advance(1 / 120); simT += 1 / 120; tick++; } };
    const mark = (msg: any) => log.push({ t: +simT.toFixed(2), step: curStep, ...msg });
    const MAX = 30000;

    while (tick < MAX) {
      const t = tut();
      if (!t) { mark({ event: 'no-tutorial' }); break; }
      if (t.completed) { mark({ event: 'completed' }); break; }
      if (t.stepId !== curStep) {
        curStep = t.stepId;
        stepTimes[curStep] = { start: +simT.toFixed(2) };
        clearInputs();
        S = { sub: 0, tries: 0, timer: 0 };
        mark({ event: 'enter', title: t.title, instr: t.instruction.slice(0, 46), p: p() });
      }
      if (t.successFlash > 0) {
        if (!stepTimes[curStep].flashAt) { stepTimes[curStep].flashAt = +simT.toFixed(2); mark({ event: 'flash', p: p() }); }
        clearInputs();
        adv();
        continue;
      }
      const s = p();
      switch (curStep) {
        case 'push':
          g.setVirtualAction('push', true); adv(); break;
        case 'carve':
          g.setVirtualAction('push', true); g.setVirtualAxes(0.7, 0, 0); adv(); break;
        case 'brake':
          g.setVirtualAction('push', false); g.setVirtualAxes(0, 0, 0);
          if (s.speed > 0.2) g.setVirtualAction('brake', true);
          else { g.setVirtualAction('brake', false); g.setVirtualAction('push', true); }
          adv(); break;
        case 'ollie':
          if (S.sub === 0) { g.setVirtualAction('push', false); g.setVirtualAction('brake', false); g.setVirtualAction('jump', true); S.sub = 1; S.timer = 0; adv(); }
          else if (S.sub === 1) { S.timer += 1 / 120; if (S.timer >= 0.3) { g.setVirtualAction('jump', false); S.sub = 2; mark({ event: 'ollie-release' }); } adv(); }
          else adv();
          break;
        case 'flip':
          if (S.sub === 0) {
            if (s.mode === 'air') { adv(); break; }
            if (s.speed < 4.5) { g.setVirtualAction('push', true); adv(); break; }
            g.setVirtualAction('push', false); g.setVirtualAction('jump', true); S.sub = 1; S.timer = 0; adv(); break;
          }
          if (S.sub === 1) { S.timer += 1 / 120; if (S.timer >= 0.34) { g.setVirtualAction('jump', false); S.sub = 2; S.timer = 0; } adv(); break; }
          if (S.sub === 2) { S.timer += 1 / 120; if (S.timer >= 0.03) { g.pulseAction('kickflip'); S.sub = 3; } adv(); break; }
          if (S.sub === 3) { if (s.mode === 'ground') { S.sub = 0; S.tries++; } adv(); break; }
          break;
        case 'grind': {
          // Teleport-assisted: reposition to the Start Line ledge run-up (-8.46..-1.54, y=0.43, z=21.5).
          if (S.sub === 0) {
            clearInputs();
            g.teleportPose({ position: { x: -13.5, y: 0, z: 21.5 }, yaw: -Math.PI / 2, districtId: 'plaza' });
            adv(2);
            S = { sub: 1, tries: S.tries, el: 0, timer: 0, popped: false, jh: 0, fPressed: false, locked: false, wasGrind: false, didPop: false, maxBal: 0, gStart: null, gEnd: null };
            mark({ event: 'grind-attempt', tries: S.tries, p: p() });
            break;
          }
          const cs = c().getState();
          if (S.sub === 1) {
            S.el += 1 / 120;
            g.setVirtualAction('push', true);
            if (!S.popped && cs.position.x >= -10.4) { g.setVirtualAction('jump', true); S.popped = true; S.jh = 0; }
            else if (S.popped && S.jh >= 0 && cs.mode !== 'grind') { S.jh += 1 / 120; if (S.jh >= 0.1) { g.setVirtualAction('jump', false); S.jh = -1; } }
            if (!S.fPressed && cs.position.x >= -9.7) { g.setVirtualAction('grind', true); g.pulseAction('grind'); S.fPressed = true; }
            if (cs.mode === 'grind') {
              g.setVirtualAction('grind', false); g.setVirtualAction('push', false);
              S.locked = true; S.wasGrind = true;
              const gs = c().getGrindState();
              if (!S.gStart) { S.gStart = { x: +cs.position.x.toFixed(2), speed: +gs.speed.toFixed(2), trick: gs.trick }; mark({ event: 'grind-locked', gStart: S.gStart }); }
              S.maxBal = Math.max(S.maxBal, Math.abs(gs.balance));
              g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * gs.balance)), 0, 0);
              if (!S.didPop && gs.duration >= 0.5) { g.pulseAction('jump'); S.didPop = true; }
            } else if (S.wasGrind) {
              g.setVirtualAxes(0, 0, 0);
              S.gEnd = { x: +cs.position.x.toFixed(2), mode: cs.mode, dur: +c().getGrindState().duration.toFixed(2) };
              S.sub = 2; mark({ event: 'grind-exit', gEnd: S.gEnd, maxBal: +S.maxBal.toFixed(3) });
            } else if (S.el > 0.5 && cs.speed < 0.15 && !S.popped) { S.sub = 2; S.gEnd = { failed: 'stopped' }; }
            else if (cs.position.x > -8.0 && !S.wasGrind) { S.sub = 2; S.gEnd = { failed: 'passed-rail' }; }
            adv(); break;
          }
          if (S.sub === 2) {
            clearInputs(); adv(1);
            if (p().mode === 'ground') {
              if (!S.locked || (S.gEnd && S.gEnd.mode === 'bail')) { S.tries++; S.sub = 0; }
              else { S.sub = 3; mark({ event: 'grind-landed', p: p(), tries: S.tries }); }
            } else if (p().mode === 'air') { S.timer += 1 / 120; if (S.timer > 3) { S.tries++; S.sub = 0; } }
            break;
          }
          adv(); break;
        }
        case 'manual':
          if (S.sub === 0) {
            clearInputs();
            g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
            adv(2); S.sub = 1; mark({ event: 'manual-setup', p: p() }); break;
          }
          if (S.sub === 1) {
            if (s.mode === 'air') { adv(); break; }
            if (s.speed < 6.0) { g.setVirtualAction('push', true); adv(); break; }
            g.setVirtualAction('push', false); g.setVirtualAction('manual', true); adv(1);
            S.sub = 2; S.held = 0; S.maxBal = 0; S.rel = false;
            mark({ event: 'manual-start', p: p(), kind: c().getState().manualKind });
            break;
          }
          if (S.sub === 2) {
            const cur = p();
            if (cur.mode !== 'manual') { S.tries++; S.sub = 0; break; }
            S.maxBal = Math.max(S.maxBal, Math.abs(cur.balance));
            S.held += 1 / 120;
            g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * cur.balance)), 0, 0);
            if (!S.rel && S.held >= 0.55) { g.setVirtualAction('manual', false); S.rel = true; mark({ event: 'manual-release', held: +S.held.toFixed(2), maxBal: +S.maxBal.toFixed(3) }); }
            adv();
            if (S.rel && p().mode !== 'manual') S.sub = 3;
            break;
          }
          clearInputs(); adv(); break;
        case 'combo':
          if (S.sub === 0) {
            clearInputs();
            g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
            adv(2); S.sub = 1; S.timer = 0; mark({ event: 'combo-setup', p: p() }); break;
          }
          if (S.sub === 1) {
            g.setVirtualAction('push', true); S.timer += 1 / 120;
            if (s.speed >= 7.5 || S.timer > 1.2) { g.setVirtualAction('push', false); g.setVirtualAction('jump', true); S.sub = 2; S.timer = 0; }
            adv(); break;
          }
          if (S.sub === 2) { S.timer += 1 / 120; if (S.timer >= 0.36) { g.setVirtualAction('jump', false); S.sub = 3; S.timer = 0; } adv(); break; }
          if (S.sub === 3) { S.timer += 1 / 120; if (S.timer >= 0.02) { g.pulseAction('kickflip'); S.sub = 4; } adv(); break; }
          if (S.sub === 4) {
            if (p().mode === 'ground') { g.setVirtualAction('manual', true); adv(1); S.sub = 5; S.held = 0; S.rel = false; mark({ event: 'combo-manual-start', entries: g.getState().hud.comboEntries }); break; }
            adv(); break;
          }
          if (S.sub === 5) {
            const cur = p();
            if (cur.mode !== 'manual') { S.sub = 6; break; }
            S.held += 1 / 120;
            g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * cur.balance)), 0, 0);
            if (!S.rel && S.held >= 0.6) { g.setVirtualAction('manual', false); S.rel = true; mark({ event: 'combo-manual-release', held: +S.held.toFixed(2), entries: g.getState().hud.comboEntries, comboScore: g.getState().hud.comboScore }); }
            adv(); break;
          }
          clearInputs(); adv(); break;
        case 'marker':
          if (S.sub === 0) { g.pulseAction('placeMarker'); adv(10); S.sub = 1; mark({ event: 'marker-placed', markers: g.getState().markers, stepAfter: tut()?.stepId }); break; }
          if (S.sub === 1) {
            g.setVirtualAction('push', true); S.timer += 1 / 120;
            if (S.timer > 0.8) { g.setVirtualAction('push', false); g.pulseAction('returnMarker'); adv(10); S.sub = 2; mark({ event: 'marker-returned', markers: g.getState().markers, p: p() }); }
            else adv();
            break;
          }
          adv(); break;
        default: adv(); break;
      }
    }
    clearInputs();
    const fin = g.getState();
    return { log, tick, simT: +simT.toFixed(2), stepTimes, finalTut: fin.hud.tutorial, finalState: { mode: fin.mode, flow: fin.flow, screen: fin.screen, score: fin.score.totalScore, xp: fin.hud.progression.xp, markers: fin.markers, errors: fin.errors, hint: fin.hud.hint, tricksLanded: fin.score.tricksLanded } };
  });
  console.log('QA-TUTORIAL-TIMES', JSON.stringify(tutorial.stepTimes));
  console.log('QA-TUTORIAL-LOG', JSON.stringify(tutorial.log));
  console.log('QA-TUTORIAL-FINAL', JSON.stringify({ tick: tutorial.tick, simT: tutorial.simT, finalTut: tutorial.finalTut, finalState: tutorial.finalState }));
  const stepOrder = ['push', 'carve', 'brake', 'ollie', 'flip', 'grind', 'manual', 'combo', 'marker'];
  expect(Object.keys(tutorial.stepTimes)).toEqual(stepOrder);
  for (const id of stepOrder) {
    expect(tutorial.stepTimes[id].flashAt, `tutorial step ${id} completed`).toBeDefined();
    expect(tutorial.stepTimes[id].flashAt).toBeGreaterThanOrEqual(tutorial.stepTimes[id].start);
  }
  expect(tutorial.finalTut.completed).toBe(true);
  expect(tutorial.finalTut.active).toBe(false);
  expect(tutorial.finalTut.stepIndex).toBe(8);
  expect(tutorial.finalState.markers).toBe(1);
  expect(tutorial.finalState.errors).toEqual([]);
  expect(tutorial.finalState.hint).toBeTruthy();
  const grindLog = tutorial.log.find((l: any) => l.event === 'grind-locked');
  expect(grindLog?.gStart?.speed).toBeGreaterThan(3.5);
  expect(tutorial.log.find((l: any) => l.event === 'marker-returned')).toBeTruthy();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'qa-tutorial-complete.png') });

  // After completion the tutorial is inactive and the game is effectively free play.
  const after = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const s0 = g.getState();
    window.__QA.tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
    const s = g.getState();
    const panel = document.querySelector('[data-testid="hud-tutorial"]') as HTMLElement | null;
    // finishing paper: tutorial is skippable/restartable with H
    g.pulseAction('tutorial'); g.advance(1 / 30);
    const restarted = g.getState().hud.tutorial;
    g.clearVirtual();
    return { activeAfter: s0.hud.tutorial.active, completedFlag: s0.hud.tutorial.completed, mode: s.mode, speedAfterPush: +s.player.speed.toFixed(2), hint: s.hud.hint, panelHidden: panel?.hidden, restartedStep: restarted?.stepId, restartedActive: restarted?.active };
  });
  console.log('QA-TUTORIAL-AFTER', JSON.stringify(after));
  expect(after.activeAfter).toBe(false);
  expect(after.completedFlag).toBe(true);
  expect(after.speedAfterPush).toBeGreaterThan(3.5);
  expect(after.restartedActive).toBe(true);
  expect(after.restartedStep).toBe('push');
  expect(errors).toEqual([]);
});

// ===========================================================================
// 4. Challenges battery
// ===========================================================================
test('challenges: start poses & markers, 12 kinds completed, locks, timeout, cancel, restart, unlock, persistence', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = trackErrors(page);
  await boot(page);

  // --- Initial card states / prerequisites ----------------------------------
  const initial = await page.evaluate(() => {
    const cards = window.__GRIPTAPE__!.getChallenges();
    const byId = (id: string) => cards.find((c: any) => c.id === id);
    return {
      total: cards.length,
      locked: cards.filter((c: any) => c.status === 'locked').map((c: any) => c.id),
      funbox: byId('park-funbox-circuit'),
      planter: byId('plaza-planter-pop'),
      tre: byId('industrial-rust-belt-tre'),
      neon: byId('downtown-neon-ledger'),
      precision: byId('waterfront-tidepool-precision'),
    };
  });
  console.log('QA-CH-INITIAL', JSON.stringify(initial));
  expect(initial.total).toBe(25);
  expect(initial.locked.sort()).toEqual([
    'downtown-eight-stair-handoff', 'downtown-neon-ledger', 'industrial-container-canyon', 'industrial-rust-belt-tre',
    'park-funbox-circuit', 'plaza-planter-pop', 'waterfront-sunset-stack', 'waterfront-tidepool-precision',
  ].sort());
  expect(initial.funbox.lockedReason).toMatch(/Tidewater Balance Test/);

  // Locked challenge cannot start; toast explains why.
  const lockedStart = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const ok = g.startChallenge('park-funbox-circuit');
    return { ok, active: g.getState().activeChallengeId, flow: g.getState().flow };
  });
  expect(lockedStart.ok).toBe(false);
  expect(lockedStart.active).toBeNull();
  await page.waitForTimeout(160);
  const lockedToast = await page.evaluate(() => window.__QA.toastTexts());
  expect(lockedToast.some((t: string) => /Locked/.test(t))).toBe(true);

  // --- Start teleports + world markers for several kinds ---------------------
  const kindStarts: { id: string; slots: number; start: { x: number; y: number; z: number }; grounded: boolean; district: string; xpBefore: number }[] = [];
  // Markers: collectible/zone/checkpoint beacons render around the player (the start gate under the player is auto-hidden).
  for (const [id, expectSlots] of [['plaza-fountain-tapes', 4], ['park-tidewater-balance', 0], ['industrial-forklift-footprint', 1], ['downtown-marigold-rush', 4]] as const) {
    const r = await page.evaluate((cid) => {
      const { g, p, clear } = window.__QA;
      clear();
      const ok = g.startChallenge(cid);
      g.advance(0.2);
      const s = g.getState();
      return { ok, p: p(), active: s.activeChallengeId, district: s.districtId, grounded: s.player.grounded, mode: s.mode };
    }, id);
    expect(r.ok, `start ${id}`).toBe(true);
    expect(r.active).toBe(id);
    expect(r.grounded).toBe(true);
    expect(r.p.y).toBeGreaterThan(-0.1);
    expect(r.p.y).toBeLessThan(0.5);
    // The tracker + world markers paint on real render frames (the first frame in a new district can be slow).
    const tracker = page.locator('[data-testid="hud-challenge"]');
    await expect(tracker).toBeVisible({ timeout: 8000 });
    await expect.poll(async () => page.evaluate(() => {
      const mg = window.__GT_DEBUG__.scene.getObjectByName('challenge-markers');
      return mg ? mg.children.filter((c: any) => c.visible).length : 0;
    }), { timeout: 5000 }).toBeGreaterThanOrEqual(expectSlots);
    const ui = await page.evaluate(() => {
      const mg = window.__GT_DEBUG__.scene.getObjectByName('challenge-markers');
      const slots = mg ? mg.children.filter((c: any) => c.visible) : [];
      const hudEl = document.querySelector('[data-testid="hud-challenge"]') as HTMLElement | null;
      return { slots: slots.length, hudHidden: hudEl?.hidden, hudText: hudEl?.textContent?.replace(/\s+/g, ' ').trim() };
    });
    await page.screenshot({ path: path.join(SHOTS, `qa-challenge-start-${id}.png`) });
    console.log('QA-CH-START', id, JSON.stringify({ p: r.p, district: r.district, slots: ui.slots, hudText: ui.hudText }));
    expect(ui.hudHidden).toBe(false);
    expect(ui.hudText).toBeTruthy();
    expect(ui.slots, `${id} markers in scene`).toBeGreaterThanOrEqual(expectSlots);
    kindStarts.push({ id, slots: ui.slots, start: r.p, grounded: r.grounded, district: r.district, xpBefore: 0 });
  }
  const expectedStarts: Record<string, { x: number; z: number; district: string }> = {
    'plaza-fountain-tapes': { x: 0, z: 26, district: 'plaza' },
    'park-tidewater-balance': { x: -98, z: 6, district: 'park' },
    'industrial-forklift-footprint': { x: 108, z: 30, district: 'industrial' },
    'downtown-marigold-rush': { x: 0, z: -74, district: 'downtown' },
  };
  for (const ks of kindStarts) {
    const ex = expectedStarts[ks.id];
    expect(ks.district, `${ks.id} district`).toBe(ex.district);
    if (ks.id === 'industrial-forklift-footprint') {
      // The loading-square start pose stands 8 m from the zone centre (108, 0, 22) and faces it.
      expect(Math.hypot(ks.start.x - 108, ks.start.z - 22), `${ks.id} start distance to zone`).toBeCloseTo(8, 0);
    } else {
      expect(ks.start.x, `${ks.id} start x`).toBeCloseTo(ex.x, 0);
      expect(ks.start.z, `${ks.id} start z`).toBeCloseTo(ex.z, 0);
    }
  }

  // --- 1. Manual challenge (park-tidewater-balance, 2.5 s) -------------------
  const parkManual = await page.evaluate(() => {
    const { g, c, p, card, clear } = window.__QA;
    clear();
    const xp0 = g.getState().hud.progression.xp;
    const ok = g.startChallenge('park-tidewater-balance');
    g.advance(1 / 60);
    g.setVirtualAction('push', true);
    let t = 0;
    for (let i = 0; i < 300; i++) { g.advance(1 / 120); t += 1 / 120; if (p().speed >= 6.2) break; }
    g.setVirtualAction('push', false);
    const speedAtManual = p().speed;
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    let held = 0, maxBal = 0, midHud: any = null;
    for (let i = 0; i < 900 && p().mode === 'manual'; i++) {
      const s = p();
      maxBal = Math.max(maxBal, Math.abs(s.balance));
      if (i === 90) { const st = g.getState(); midHud = { progress: st.hud.challenge?.progress, balance: st.hud.balance, currentTrick: st.hud.currentTrick }; }
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
      held += 1 / 120;
      if (held >= 2.68) g.setVirtualAction('manual', false);
      g.advance(1 / 120);
      if (g.getState().activeChallengeId === null) break;
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
    const afterComplete = { active: g.getState().activeChallengeId, xp: g.getState().hud.progression.xp, card: card('park-tidewater-balance'), p: p() };
    g.advance(1.5);
    const s = g.getState();
    return { ok, speedAtManual, held: +held.toFixed(2), maxBal: +maxBal.toFixed(3), midHud, afterComplete, xpGain: s.hud.progression.xp - xp0, final: { score: s.score.totalScore, xp: s.hud.progression.xp, unlockedFunbox: card('park-funbox-circuit'), xpAfterBank: s.hud.progression.xp }, bankedScore: s.score.totalScore };
  });
  console.log('QA-CH-PARK-MANUAL', JSON.stringify(parkManual));
  expect(parkManual.ok).toBe(true);
  expect(parkManual.speedAtManual).toBeGreaterThan(6);
  expect(parkManual.maxBal).toBeLessThan(0.3);
  expect(parkManual.midHud.balance.visible).toBe(true);
  expect(parkManual.midHud.currentTrick.name).toBe('Manual');
  expect(parkManual.afterComplete.active).toBeNull();
  expect(parkManual.afterComplete.card.status).toBe('completed');
  expect(parkManual.afterComplete.card.progress).toBe(2.5);
  expect(parkManual.afterComplete.card.best).toBeGreaterThanOrEqual(2.5);
  expect(parkManual.afterComplete.xp - parkManual.bankedScore * 0).toBeGreaterThan(0);
  expect(parkManual.final.unlockedFunbox.status).toBe('available');
  expect(parkManual.final.score).toBeGreaterThan(250);
  await page.waitForTimeout(160);
  const manualToasts = await page.evaluate(() => window.__QA.toastTexts());
  console.log('QA-CH-MANUAL-TOASTS', JSON.stringify(manualToasts));
  expect(manualToasts.some((t: string) => /Challenge complete — Tidewater Balance Test/.test(t) && /\+180 XP/.test(t))).toBe(true);

  // --- 2. Waterfront manual (4 s) --------------------------------------------
  const waterManual = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const xp0 = g.getState().hud.progression.xp;
    const ok = g.startChallenge('waterfront-seawall-balance');
    g.advance(1 / 60);
    g.setVirtualAction('push', true);
    for (let i = 0; i < 300; i++) { g.advance(1 / 120); if (p().speed >= 6.4) break; }
    g.setVirtualAction('push', false);
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    let held = 0, maxBal = 0, levelBefore = g.getState().hud.progression.level;
    for (let i = 0; i < 1200 && p().mode === 'manual'; i++) {
      const s = p();
      maxBal = Math.max(maxBal, Math.abs(s.balance));
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
      held += 1 / 120;
      if (held >= 4.15) g.setVirtualAction('manual', false);
      g.advance(1 / 120);
      if (g.getState().activeChallengeId === null) break;
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
    const cardNow = card('waterfront-seawall-balance');
    g.advance(1.5);
    const s = g.getState();
    return { ok, held: +held.toFixed(2), maxBal: +maxBal.toFixed(3), card: cardNow, xpGain: s.hud.progression.xp - xp0, levelBefore, levelAfter: s.hud.progression.level, xp: s.hud.progression.xp };
  });
  console.log('QA-CH-WATER-MANUAL', JSON.stringify(waterManual));
  expect(waterManual.ok).toBe(true);
  expect(waterManual.maxBal).toBeLessThan(0.3);
  expect(waterManual.held).toBeGreaterThanOrEqual(4.0);
  expect(waterManual.card.status).toBe('completed');
  expect(waterManual.card.best).toBeGreaterThanOrEqual(4);
  expect(waterManual.levelAfter).toBeGreaterThanOrEqual(waterManual.levelBefore);

  // Unlock toast check (captured right after a completion that unlocks another card).
  const unlockToasts = await page.evaluate(() => window.__QA.toastTexts());
  console.log('QA-CH-UNLOCK-TOASTS', JSON.stringify(unlockToasts));

  // --- 3. Trick challenge: kickflip ------------------------------------------
  const kick = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const xp0 = g.getState().hud.progression.xp;
    const ok = g.startChallenge('park-kickflip-tide');
    g.advance(1 / 60);
    const start = p();
    g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
    let t = 0, doneAt: number | null = null;
    for (let i = 0; i < 300; i++) { g.advance(1 / 120); t += 1 / 120; if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; } }
    const cardNow = card('park-kickflip-tide');
    const scoreNow = g.getState().score.totalScore;
    g.advance(1.6);
    const s = g.getState();
    return { ok, start, doneAt, card: cardNow, xpGain: s.hud.progression.xp - xp0, banked: s.score.totalScore, feed: s.hud.trickFeed.slice(-2), tricksLanded: s.score.tricksLanded };
  });
  console.log('QA-CH-KICKFLIP', JSON.stringify(kick));
  expect(kick.ok).toBe(true);
  expect(kick.start.x).toBeCloseTo(-98, 0);
  expect(kick.start.z).toBeCloseTo(6, 0);
  expect(kick.doneAt).not.toBeNull();
  expect(kick.card.status).toBe('completed');
  expect(kick.card.best).toBeGreaterThan(90);
  expect(kick.feed.some((f: any) => f.name === 'Kickflip')).toBe(true);
  expect(kick.banked).toBeGreaterThan(120);

  // --- 4. Explore + 5. Collectible + 6. Line (real steering) ------------------
  const explore = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('park-concrete-postcards'); g.advance(1 / 60);
    const prog: number[] = [];
    for (const [x, z] of [[-110, 5], [-99, 27], [-138, -6]]) {
      g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'park' }); g.advance(0.15);
      prog.push(g.getState().hud.challenge?.progress ?? -1);
    }
    const s = g.getState(); g.advance(0.5);
    return { ok, prog, active: s.activeChallengeId, card: card('park-concrete-postcards') };
  });
  console.log('QA-CH-EXPLORE', JSON.stringify(explore));
  expect(explore.ok).toBe(true);
  expect(explore.prog).toEqual([1, 2, -1]);
  expect(explore.active).toBeNull();
  expect(explore.card.status).toBe('completed');
  expect(explore.card.best).toBe(3);

  const collect = await page.evaluate(() => {
    const { g, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('plaza-fountain-tapes'); g.advance(1 / 60);
    const log: any[] = [];
    for (const [x, z] of [[-2, 14], [8, 10], [-16, 10], [0, 24]]) {
      g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' }); g.advance(0.1);
      const s = g.getState();
      log.push({ active: s.activeChallengeId, progress: s.hud.challenge?.progress ?? null, collected: s.hud.collectibles });
    }
    g.advance(0.5);
    return { ok, log, card: card('plaza-fountain-tapes'), active: g.getState().activeChallengeId };
  });
  console.log('QA-CH-COLLECT', JSON.stringify(collect));
  expect(collect.ok).toBe(true);
  expect(collect.log.map((l: any) => l.collected.collected)).toEqual([1, 2, 3, 4]);
  expect(collect.log[3].collected).toEqual({ collected: 4, total: 4 });
  expect(collect.log[3].active).toBeNull();
  expect(collect.card.status).toBe('completed');
  expect(collect.card.best).toBe(4);

  const line = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('plaza-marble-warmup'); g.advance(1 / 60);
    const targets = [[0, 22], [-4, 8], [10, 2]];
    const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
    let ti = 0, t = 0, hits: any[] = [], maxSpeed = 0;
    g.setVirtualAction('push', true);
    for (let i = 0; i < 2400 && ti < targets.length; i++) {
      const s = p();
      maxSpeed = Math.max(maxSpeed, s.speed);
      const [tx, tz] = targets[ti];
      const dx = tx - s.x, dz = tz - s.z;
      if (Math.hypot(dx, dz) < 2.2) { hits.push({ cp: ti + 1, t: +t.toFixed(2), pos: [s.x, s.z], speed: s.speed }); ti++; if (ti >= targets.length) break; continue; }
      const desiredYaw = Math.atan2(-dx, -dz);
      const err = wrap(desiredYaw - s.yaw);
      g.setVirtualAxes(Math.max(-1, Math.min(1, -err * 2.2)), 0, 0);
      g.advance(1 / 120); t += 1 / 120;
      if (g.getState().activeChallengeId === null) break;
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('push', false);
    const s = g.getState();
    return { ok, hits, time: +t.toFixed(2), maxSpeed: +maxSpeed.toFixed(2), active: s.activeChallengeId, card: card('plaza-marble-warmup'), errors: s.errors };
  });
  console.log('QA-CH-LINE', JSON.stringify(line));
  expect(line.ok).toBe(true);
  expect(line.hits.length).toBeGreaterThanOrEqual(2);
  expect(line.hits[0].cp).toBe(1);
  expect(line.hits[1].cp).toBe(2);
  expect(line.active).toBeNull();
  expect(line.time).toBeLessThan(10);
  expect(line.card.status).toBe('completed');
  expect(line.card.best).toBeCloseTo(line.time, 0);

  // --- 7. Gap: plaza-planter-pop (now unlocked by Marble Warm-Up) -----------
  const planter = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const unlocked = card('plaza-planter-pop').status;
    const ok = g.startChallenge('plaza-planter-pop'); g.advance(1 / 60);
    const start = { ...p(), district: g.getState().districtId };
    // assisted: teleport to the stair-top runway and jump off the lip
    g.teleportPose({ position: { x: 12, y: 0.85, z: -12.5 }, yaw: Math.PI, districtId: 'plaza' }); g.advance(0.05);
    g.setVirtualAction('push', true);
    let jumped = false, jh = 0, t = 0, maxAir = 0, airStartZ: number | null = null, landed: any = null, doneAt: number | null = null;
    for (let i = 0; i < 720; i++) {
      const s = p();
      if (!jumped && s.z >= -10.3) { g.setVirtualAction('jump', true); jumped = true; jh = 0; }
      if (jumped && jh >= 0) { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      g.advance(1 / 120); t += 1 / 120;
      const a = p();
      if (a.mode === 'air') { maxAir = Math.max(maxAir, a.airTime); if (airStartZ === null) airStartZ = a.z; }
      if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(2); landed = { ...a }; break; }
    }
    clear();
    const s = g.getState();
    return { unlocked, ok, start, airStartZ, maxAir: +maxAir.toFixed(3), landed, doneAt, card: card('plaza-planter-pop'), xp: s.hud.progression.xp, active: s.activeChallengeId, errors: s.errors };
  });
  console.log('QA-CH-GAP', JSON.stringify(planter));
  expect(planter.unlocked).toBe('available');
  expect(planter.ok).toBe(true);
  expect(planter.start.x).toBeCloseTo(12, 0);
  expect(planter.start.z).toBeCloseTo(4, 0);
  expect(planter.start.yawDeg).toBeCloseTo(0, 0);
  expect(planter.maxAir).toBeGreaterThanOrEqual(0.32);
  expect(planter.doneAt).not.toBeNull();
  expect(planter.active).toBeNull();
  expect(planter.card.status).toBe('completed');
  expect(planter.card.best).toBe(5);

  // --- 8. Race: park-funbox-circuit (unlocked by manual) ---------------------
  const race = await page.evaluate(() => {
    const { g, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('park-funbox-circuit'); g.advance(1 / 60);
    const start = window.__QA.p();
    const log: any[] = [];
    for (const [x, z] of [[-86, 2], [-96, 8], [-106, 4], [-112, -6]]) {
      g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'park' }); g.advance(0.15);
      log.push({ active: g.getState().activeChallengeId, prog: g.getState().hud.challenge?.progress ?? null });
    }
    g.advance(0.5);
    return { ok, start, log, card: card('park-funbox-circuit'), active: g.getState().activeChallengeId };
  });
  console.log('QA-CH-RACE', JSON.stringify(race));
  expect(race.ok).toBe(true);
  expect(race.start.x).toBeCloseTo(-78, 0);
  expect(race.start.z).toBeCloseTo(0, 0);
  expect(race.log.map((l: any) => l.prog)).toEqual([1, 2, 3, null]);
  expect(race.active).toBeNull();
  expect(race.card.status).toBe('completed');
  expect(race.card.best).toBeLessThan(34);

  // --- 9. Grind challenge: industrial-dockyard-rail-haul ---------------------
  const railHaul = await page.evaluate(() => {
    const { g, c, p, gs, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('industrial-dockyard-rail-haul'); g.advance(1 / 60);
    const start = p();
    // Assisted: teleport to the north apron low bar run-up (rail x 103.5..113.5, y 0.42, z 3)
    g.teleportPose({ position: { x: 99.5, y: 0, z: 3 }, yaw: -Math.PI / 2, districtId: 'industrial' }); g.advance(1 / 60);
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false, lock: any = null, endInfo: any = null, maxBal = 0, wasGrind = false, popOut = false, t = 0, doneAt: number | null = null, maxDur = 0;
    for (let i = 0; i < 1800; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 102.3) { g.setVirtualAction('jump', true); popped = true; }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.1) { g.setVirtualAction('jump', false); jh = -1; } }
      if (!fP && cs.position.x >= 102.8) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
      if (cs.mode === 'grind') {
        if (fP === true) { g.setVirtualAction('grind', false); g.setVirtualAction('push', false); fP = 'done' as any; }
        wasGrind = true;
        const st = gs();
        if (!lock) lock = { ...p(), gs: st };
        maxBal = Math.max(maxBal, Math.abs(st.balance));
        maxDur = Math.max(maxDur, st.duration);
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
        if (!popOut && st.duration >= 2.55) { g.pulseAction('jump'); popOut = true; }
      } else g.setVirtualAxes(0, 0, 0);
      g.advance(1 / 120); t += 1 / 120;
      if (wasGrind && p().mode !== 'grind' && !endInfo) endInfo = { ...p(), t: +t.toFixed(3) };
      if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; }
      if (t > 12) break;
    }
    clear();
    for (let i = 0; i < 360 && p().mode !== 'ground'; i++) g.advance(1 / 120);
    g.advance(1.6);
    const s = g.getState();
    return { ok, start, lock, endInfo, maxDur: +maxDur.toFixed(3), maxBal: +maxBal.toFixed(3), doneAt, card: card('industrial-dockyard-rail-haul'), active: s.activeChallengeId, unlockedTre: card('industrial-rust-belt-tre').status, errors: s.errors };
  });
  console.log('QA-CH-RAILHAUL', JSON.stringify(railHaul));
  expect(railHaul.ok).toBe(true);
  expect(railHaul.start.x).toBeCloseTo(96, 0);
  expect(railHaul.start.z).toBeCloseTo(14, 0);
  expect(railHaul.lock?.grindId).toBe('industrial:rail:apron:low');
  expect(railHaul.maxDur).toBeGreaterThan(2.5);
  expect(railHaul.maxDur).toBeLessThan(2.8);
  expect(railHaul.maxBal).toBeLessThan(0.3);
  expect(railHaul.doneAt).not.toBeNull();
  expect(railHaul.active).toBeNull();
  expect(railHaul.card.status).toBe('completed');
  expect(railHaul.card.best).toBeGreaterThanOrEqual(2.5);
  expect(railHaul.unlockedTre).toBe('available');

  // --- 10. Trick challenge: 360 flip (unlocked) ------------------------------
  const tre = await page.evaluate(() => {
    const { g, p, board, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('industrial-rust-belt-tre'); g.advance(1 / 60);
    const start = { ...p(), district: g.getState().districtId };
    g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.38); g.setVirtualAction('jump', false); g.advance(0.02);
    g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
    const seen = new Set<string>();
    let t = 0, doneAt: number | null = null;
    for (let i = 0; i < 300; i++) {
      const b = board();
      if (b.activeTrickId) seen.add(b.activeTrickId);
      g.advance(1 / 120); t += 1 / 120;
      if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; }
    }
    const cardNow = card('industrial-rust-belt-tre');
    const feed = g.getState().hud.trickFeed.slice(-2);
    g.advance(1.7);
    const s = g.getState();
    return { ok, start, seen: [...seen], doneAt, card: cardNow, feed, banked: s.score.totalScore, mode: p().mode };
  });
  console.log('QA-CH-TRE', JSON.stringify(tre));
  expect(tre.ok).toBe(true);
  expect(tre.start.district).toBe('industrial');
  expect(tre.start.grounded).toBe(true);
  expect(tre.start.y).toBeLessThan(0.4);
  expect(tre.seen).toContain('360-flip');
  expect(tre.doneAt).not.toBeNull();
  expect(tre.card.status).toBe('completed');
  expect(tre.feed.some((f: any) => f.name === '360 Flip')).toBe(true);
  expect(tre.banked).toBeGreaterThan(500);

  // --- 11. Precision: industrial-forklift-footprint --------------------------
  // The start pose faces the loading square from 8 m away; ride forward, pop, and land inside the zone.
  const prec = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('industrial-forklift-footprint'); g.advance(1 / 60);
    const start = { ...p(), district: g.getState().districtId };
    const zone = { x: 108, z: 22 }; // loading square outside the yard office
    g.setVirtualAction('push', true);
    let jumped = false, jh = 0, t = 0, landed: any = null, doneAt: number | null = null, jumpDist = 0;
    for (let i = 0; i < 720; i++) {
      const s = p();
      if (!jumped && Math.hypot(s.x - zone.x, s.z - zone.z) <= 4.6) { g.setVirtualAction('jump', true); jumped = true; jh = 0; jumpDist = Math.hypot(s.x - zone.x, s.z - zone.z); }
      if (jumped && jh >= 0) { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      g.advance(1 / 120); t += 1 / 120;
      const a = p();
      if (jumped && jh === -1 && a.mode === 'ground' && !landed) landed = { ...a, distToZone: +Math.hypot(a.x - zone.x, a.z - zone.z).toFixed(2) };
      if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(2); break; }
      if (t > 5.5) break;
    }
    clear();
    g.advance(0.5);
    return { ok, start, jumpDist: +jumpDist.toFixed(2), landed, doneAt, card: card('industrial-forklift-footprint'), active: g.getState().activeChallengeId };
  });
  console.log('QA-CH-PRECISION', JSON.stringify(prec));
  expect(prec.ok).toBe(true);
  expect(prec.start.district).toBe('industrial');
  expect(prec.start.grounded).toBe(true);
  // start stands 8 m from the zone centre
  expect(Math.hypot(prec.start.x - 108, prec.start.z - 22)).toBeCloseTo(8, 0);
  expect(prec.landed).not.toBeNull();
  expect(prec.landed.distToZone).toBeLessThan(2.8);
  expect(prec.doneAt).not.toBeNull();
  expect(prec.active).toBeNull();
  expect(prec.card.status).toBe('completed');
  expect(prec.card.best).toBeGreaterThan(20);

  // --- 12. Score challenge: plaza-first-bank (2200 banked) -------------------
  const scoreCh = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('plaza-first-bank'); g.advance(1 / 60);
    const log: any[] = [];
    for (let n = 0; n < 6 && g.getState().activeChallengeId; n++) {
      g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' }); g.advance(0.05);
      g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
      g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02);
      g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
      g.advance(1.0); g.advance(1.6);
      log.push({ n, bankedTotal: g.getState().score.totalScore, active: g.getState().activeChallengeId, progress: g.getState().hud.challenge?.progress ?? null });
    }
    const cardNow = card('plaza-first-bank');
    clear();
    return { ok, log, card: cardNow, active: g.getState().activeChallengeId };
  });
  console.log('QA-CH-SCORE', JSON.stringify(scoreCh));
  expect(scoreCh.ok).toBe(true);
  expect(scoreCh.log[0].progress).toBeGreaterThan(500);
  expect(scoreCh.active).toBeNull();
  expect(scoreCh.card.status).toBe('completed');
  expect(scoreCh.card.best).toBeGreaterThanOrEqual(2200);

  // --- 13. Combo challenge: park-wave-pool-combo (2200 in one combo) ---------
  const comboCh = await page.evaluate(() => {
    const { g, p, c, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('park-wave-pool-combo'); g.advance(1 / 60);
    g.teleportPose({ position: { x: -98, y: 0, z: 6 }, yaw: 0, districtId: 'park' }); g.advance(0.05);
    g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02);
    g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
    for (let i = 0; i < 160 && c().getState().mode !== 'ground'; i++) g.advance(1 / 120);
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    let held = 0, rel = false, maxBal = 0, midEntries: any = null, doneAt: number | null = null, t = 0;
    for (let i = 0; i < 900 && c().getState().mode === 'manual'; i++) {
      const s = c().getState();
      maxBal = Math.max(maxBal, Math.abs(s.balance));
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
      held += 1 / 120; t += 1 / 120;
      if (!rel && held >= 5.2) { g.setVirtualAction('manual', false); rel = true; if (!midEntries) midEntries = g.getState().hud.comboEntries; }
      g.advance(1 / 120);
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
    const entriesAtRelease = g.getState().hud.comboEntries;
    const comboScoreAtRelease = g.getState().hud.comboScore;
    for (let i = 0; i < 300 && g.getState().activeChallengeId; i++) { g.advance(1 / 120); t += 1 / 120; }
    if (g.getState().activeChallengeId === null) doneAt = +t.toFixed(2);
    const s = g.getState();
    return { ok, held: +held.toFixed(2), maxBal: +maxBal.toFixed(3), entriesAtRelease, comboScoreAtRelease, midEntries, doneAt, card: card('park-wave-pool-combo'), active: s.activeChallengeId, bestCombo: s.score.bestCombo, score: s.score.totalScore };
  });
  console.log('QA-CH-COMBO', JSON.stringify(comboCh));
  expect(comboCh.ok).toBe(true);
  expect(comboCh.maxBal).toBeLessThan(0.35);
  expect(comboCh.entriesAtRelease.map((e: any) => e.name)).toEqual(['360 Flip', 'Manual']);
  expect(comboCh.comboScoreAtRelease).toBeGreaterThan(2000);
  expect(comboCh.active).toBeNull();
  expect(comboCh.card.status).toBe('completed');
  expect(comboCh.card.best).toBeGreaterThanOrEqual(2200);
  expect(comboCh.score).toBeGreaterThanOrEqual(2200);

  // --- 14. Timeout failure, cancel, restart, unlock chain --------------------
  const timeout = await page.evaluate(() => {
    const { g, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('downtown-marigold-rush'); g.advance(1 / 60);
    const start = window.__QA.p();
    g.advance(15); g.advance(15.2);
    const s = g.getState();
    return { ok, start, active: s.activeChallengeId, card: card('downtown-marigold-rush'), hud: s.hud.challenge };
  });
  expect(timeout.ok).toBe(true);
  expect(timeout.start.x).toBeCloseTo(0, 0);
  expect(timeout.start.z).toBeCloseTo(-74, 0);
  expect(timeout.active).toBeNull();
  expect(timeout.card.status).toBe('available');
  expect(timeout.card.best).toBe(0);
  await page.waitForTimeout(200);
  const failToasts = await page.evaluate(() => window.__QA.toastTexts());
  console.log('QA-CH-TIMEOUT', JSON.stringify({ card: timeout.card, toasts: failToasts }));
  expect(failToasts.some((t: string) => /Challenge failed — Marigold Rush/.test(t))).toBe(true);
  await shot(page, 'qa-challenge-timeout.png');

  // Complete Marigold Rush (race) to unlock the next tier; verify unlock chain.
  const rush = await page.evaluate(() => {
    const { g, card, clear } = window.__QA;
    clear();
    const ok = g.startChallenge('downtown-marigold-rush'); g.advance(1 / 60);
    const prog: number[] = [];
    for (const [x, z] of [[0, -80], [-3, -96], [4, -112], [0, -128]]) {
      g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'downtown' }); g.advance(0.15);
      prog.push(g.getState().hud.challenge?.progress ?? -1);
    }
    const s = g.getState(); g.advance(0.5);
    return { ok, prog, active: s.activeChallengeId, card: card('downtown-marigold-rush'), eightStair: card('downtown-eight-stair-handoff').status, neon: card('downtown-neon-ledger').status };
  });
  console.log('QA-CH-RUSH', JSON.stringify(rush));
  expect(rush.ok).toBe(true);
  expect(rush.prog).toEqual([1, 2, 3, -1]);
  expect(rush.active).toBeNull();
  expect(rush.card.status).toBe('completed');
  expect(rush.eightStair).toBe('available');
  expect(rush.neon).toBe('available');

  // Cancel + restart run
  const cancelRestart = await page.evaluate(() => {
    const { g, p, card, clear } = window.__QA;
    clear();
    const started = g.startChallenge('downtown-neon-ledger'); g.advance(1 / 60);
    const startP = p();
    const beforeCancel = { active: g.getState().activeChallengeId, card: card('downtown-neon-ledger').status };
    g.cancelChallenge(); g.advance(2 / 120);
    const afterCancel = { active: g.getState().activeChallengeId, card: card('downtown-neon-ledger'), mode: g.getState().mode };
    // restart during an active challenge
    g.startChallenge('downtown-neon-ledger'); g.advance(1 / 60);
    g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false); g.advance(0.4);
    const beforeRestart = { p: p(), timeLeft: +g.getState().hud.challenge.timeLeft.toFixed(1), active: g.getState().activeChallengeId };
    g.restartRun(); g.advance(1 / 30);
    const afterRestart = { p: p(), timeLeft: +g.getState().hud.challenge.timeLeft.toFixed(1), active: g.getState().activeChallengeId, card: card('downtown-neon-ledger'), mode: g.getState().mode };
    g.cancelChallenge(); g.advance(2 / 120);
    clear();
    return { started, startP, beforeCancel, afterCancel, beforeRestart, afterRestart, afterFinalCancel: g.getState().activeChallengeId };
  });
  console.log('QA-CH-CANCEL-RESTART', JSON.stringify(cancelRestart));
  expect(cancelRestart.started).toBe(true);
  expect(cancelRestart.startP.x).toBeCloseTo(0, 0);
  expect(cancelRestart.startP.z).toBeCloseTo(-74, 0);
  expect(cancelRestart.beforeCancel.active).toBe('downtown-neon-ledger');
  expect(cancelRestart.afterCancel.active).toBeNull();
  expect(cancelRestart.afterCancel.card.active).toBe(false);
  expect(cancelRestart.also = cancelRestart.afterCancel.card.status).toBe('available');
  expect(cancelRestart.beforeRestart.timeLeft).toBeLessThan(118);
  expect(cancelRestart.afterRestart.active).toBe('downtown-neon-ledger');
  expect(cancelRestart.afterRestart.timeLeft).toBeCloseTo(120, 0);
  expect(cancelRestart.afterRestart.p.x).toBeCloseTo(0, 0);
  expect(cancelRestart.afterRestart.p.z).toBeCloseTo(-74, 0);
  expect(cancelRestart.afterRestart.p.speed).toBe(0);
  expect(cancelRestart.afterRestart.card.status).toBe('active');
  expect(cancelRestart.afterFinalCancel).toBeNull();

  // --- 15. Persistence across reload -----------------------------------------
  const completedIds = ['park-tidewater-balance', 'waterfront-seawall-balance', 'park-kickflip-tide', 'park-concrete-postcards', 'plaza-fountain-tapes', 'plaza-marble-warmup', 'plaza-planter-pop', 'park-funbox-circuit', 'industrial-dockyard-rail-haul', 'industrial-rust-belt-tre', 'industrial-forklift-footprint', 'plaza-first-bank', 'park-wave-pool-combo', 'downtown-marigold-rush'];
  const beforeReload = await page.evaluate((ids) => {
    const g = window.__GRIPTAPE__!;
    const s = g.getState();
    const cards = g.getChallenges();
    return { xp: s.hud.progression.xp, level: s.hud.progression.level, statuses: Object.fromEntries(ids.map((id) => [id, cards.find((c: any) => c.id === id)?.status])), save: JSON.parse(localStorage.getItem('griptape:save:v1') || '{}') };
  }, completedIds);
  console.log('QA-CH-BEFORE-RELOAD', JSON.stringify({ xp: beforeReload.xp, level: beforeReload.level, statuses: beforeReload.statuses, saveVersion: beforeReload.save.version, saveLevel: beforeReload.save.level, saveChallenges: Object.keys(beforeReload.save.challenges || {}).length }));
  for (const id of completedIds) expect(beforeReload.statuses[id], `${id} completed before reload`).toBe('completed');
  expect(beforeReload.xp).toBeGreaterThan(3000);
  expect(beforeReload.level).toBeGreaterThanOrEqual(4);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(500);
  const afterReload = await page.evaluate((ids) => {
    const g = window.__GRIPTAPE__!;
    const cards = g.getChallenges();
    const save = JSON.parse(localStorage.getItem('griptape:save:v1') || '{}');
    return { flow: g.getState().flow, statuses: Object.fromEntries(ids.map((id) => [id, cards.find((c: any) => c.id === id)?.status])), unlockedDecks: save.unlockedDecks?.length, saveXp: save.xp, level: save.level };
  }, completedIds);
  console.log('QA-CH-AFTER-RELOAD', JSON.stringify(afterReload));
  expect(afterReload.flow).toBe('title');
  for (const id of completedIds) expect(afterReload.statuses[id], `${id} completed after reload`).toBe('completed');
  expect(afterReload.saveXp).toBe(beforeReload.xp);
  expect(afterReload.level).toBeGreaterThanOrEqual(4);
  expect(afterReload.unlockedDecks).toBeGreaterThanOrEqual(2);
  expect(errors).toEqual([]);
});

// ===========================================================================
// 5. Session markers
// ===========================================================================
test('session markers: cap, labels, recycle, return accuracy, air rejection, combo cancel, HUD', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  await boot(page);

  // R with no markers
  await page.evaluate(() => {
    const { g, clear } = window.__QA;
    clear();
    g.pulseAction('returnMarker');
    g.advance(0.05);
  });
  await page.waitForTimeout(160);
  const noMarker = await page.evaluate(() => ({ toasts: window.__QA.toastTexts(), markers: window.__GRIPTAPE__!.getState().markers }));
  expect(noMarker.markers).toBe(0);
  expect(noMarker.toasts.some((t: string) => /No session marker yet/.test(t))).toBe(true);

  const place = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    clear();
    const spots: [number, number, number][] = [[0, 30, 0], [2, 26, 0.3], [-4, 22, -0.2], [8, 12, 0.5], [-10, 8, 1.0]];
    const out: any[] = [];
    for (const [x, z, yaw] of spots) {
      tp(x, z, yaw);
      const before = p();
      g.pulseAction('placeMarker'); g.advance(0.05);
      const s = g.getState();
      out.push({ at: { x, z, yaw }, before, count: s.markers, marker: s.hud.marker, p: p() });
    }
    // 6th marker recycles the oldest slot
    tp(5, 28, 0.7);
    g.pulseAction('placeMarker'); g.advance(0.05);
    const sixth = { count: g.getState().markers, marker: g.getState().hud.marker, p: p() };
    clear();
    return { out, sixth };
  });
  console.log('QA-MARKERS-PLACE', JSON.stringify({ counts: place.out.map((o: any) => o.count), labels: place.out.map((o: any) => o.marker.placedLabel), sixth: place.sixth }));
  for (let i = 0; i < 5; i++) {
    expect(place.out[i].count).toBe(i + 1);
    expect(place.out[i].marker.placedLabel).toBe(`Marker ${i + 1}`);
    expect(place.out[i].marker.count).toBe(i + 1);
    expect(place.out[i].p.x).toBeCloseTo(place.out[i].at.x, 1);
    expect(place.out[i].p.z).toBeCloseTo(place.out[i].at.z, 1);
  }
  expect(place.out[4].marker.markers.map((m: any) => m.id)).toEqual(['marker-1', 'marker-2', 'marker-3', 'marker-4', 'marker-5']);
  expect(place.sixth.count).toBe(5);
  expect(place.sixth.marker.count).toBe(5);
  expect(place.sixth.marker.placedLabel).toBe('Marker 1');
  expect(place.sixth.marker.markers.map((m: any) => m.id)).toEqual(['marker-2', 'marker-3', 'marker-4', 'marker-5', 'marker-6']);
  expect(place.sixth.marker.markers.map((m: any) => m.label)).toEqual(['Marker 2', 'Marker 3', 'Marker 4', 'Marker 5', 'Marker 1']);

  // The HUD paints on real render frames; poll until the markers HUD reflects the 5 saved markers.
  await expect.poll(async () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="hud-markers"]') as HTMLElement | null;
    return { hidden: el?.hidden, text: el?.textContent?.replace(/\s+/g, ' ').trim(), count: el?.getAttribute('data-count') };
  }), { timeout: 8000 }).toMatchObject({ hidden: false, count: '5' });
  const domAfterSix = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hud-markers"]') as HTMLElement | null;
    return { hidden: el?.hidden, text: el?.textContent?.replace(/\s+/g, ' ').trim(), count: el?.getAttribute('data-count') };
  });
  console.log('QA-MARKERS-DOM', JSON.stringify(domAfterSix));
  expect(domAfterSix.hidden).toBe(false);
  expect(domAfterSix.count).toBe('5');
  expect(domAfterSix.text).toMatch(/5\/5/);
  expect(domAfterSix.text).toMatch(/ACTIVE · MARKER 1/);
  await shot(page, 'qa-markers-hud.png');

  // Return to active marker (exact pose), twice
  const ret = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    tp(-15, 25, 0);
    g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
    const before = p();
    g.pulseAction('returnMarker'); g.advance(0.1);
    const after1 = { p: p(), marker: g.getState().hud.marker };
    // same active marker again from elsewhere
    g.teleportPose({ position: { x: 4, y: 0, z: 26 }, yaw: 0, districtId: 'plaza' }); g.advance(0.1);
    g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false); g.advance(0.1);
    const before2 = p();
    g.pulseAction('returnMarker'); g.advance(0.1);
    const after2 = { p: p() };
    clear();
    return { before, after1, before2, after2 };
  });
  console.log('QA-MARKERS-RETURN', JSON.stringify(ret));
  expect(ret.before.x).toBeCloseTo(-15, 0);
  expect(Math.hypot(ret.after1.p.x - 5, ret.after1.p.z - 28)).toBeLessThan(0.15);
  expect(ret.after1.p.yaw).toBeCloseTo(0.7, 2);
  expect(ret.after1.p.speed).toBe(0);
  expect(ret.after1.p.mode).toBe('ground');
  expect(ret.after1.marker.returnFlash).toBeGreaterThan(0);
  expect(Math.hypot(ret.after2.p.x - 5, ret.after2.p.z - 28)).toBeLessThan(0.15);
  expect(ret.after2.p.yaw).toBeCloseTo(0.7, 2);

  // Reject placement in the air
  const air = await page.evaluate(() => {
    const { g, p, tp, clear } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.3); g.setVirtualAction('jump', false); g.advance(0.08);
    const airP = p();
    g.pulseAction('placeMarker'); g.advance(0.05);
    const res = { airP, mode: p().mode, count: g.getState().markers, marker: g.getState().hud.marker };
    g.advance(1.2); clear();
    return res;
  });
  expect(air.mode).toBe('air');
  expect(air.count).toBe(5);
  expect(air.marker.markers.map((m: any) => m.id)).toEqual(['marker-2', 'marker-3', 'marker-4', 'marker-5', 'marker-6']);
  await page.waitForTimeout(160);
  const airToast = await page.evaluate(() => window.__QA.toastTexts());
  expect(airToast.some((t: string) => /Land before planting a marker/.test(t))).toBe(true);

  // Combo cancel on return (no bank, no penalty, no exploit)
  const comboCancel = await page.evaluate(() => {
    const { g, p, score, tp, clear } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
    for (let i = 0; i < 160 && p().mode !== 'ground'; i++) g.advance(1 / 120);
    const before = score();
    g.pulseAction('returnMarker'); g.advance(0.1);
    const after = score();
    // Wait past the grace window at the marker: the cancelled combo must NOT bank.
    g.advance(2.0);
    const later = score();
    return { before, after, later, p: p() };
  });
  console.log('QA-MARKERS-COMBO', JSON.stringify({ before: { total: comboCancel.before.total, comboActive: comboCancel.before.comboActive, comboScore: comboCancel.before.comboScore, phase: comboCancel.before.phase }, after: { total: comboCancel.after.total, comboActive: comboCancel.after.comboActive, comboScore: comboCancel.after.comboScore, bailPenalty: comboCancel.after.bailPenalty }, later: { total: comboCancel.later.total, bestCombo: comboCancel.later.bestCombo, bailPenalty: comboCancel.later.bailPenalty } }));
  expect(comboCancel.before.comboActive).toBe(true);
  expect(comboCancel.before.total).toBe(0);
  expect(comboCancel.before.comboScore).toBeGreaterThan(100);
  expect(comboCancel.after.comboActive).toBe(false);
  expect(comboCancel.after.comboScore).toBe(0);
  expect(comboCancel.after.total).toBe(0);
  expect(comboCancel.after.bailPenalty).toBe(0);
  expect(comboCancel.later.total).toBe(0);
  expect(comboCancel.later.bestCombo).toBe(0);
  expect(Math.hypot(comboCancel.p.x - 5, comboCancel.p.z - 28)).toBeLessThan(0.15);

  const bankedThenCancel = await page.evaluate(() => {
    const { g, p, score, tp, clear } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
    g.advance(0.8); g.advance(1.7);
    const banked = score();
    g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
    for (let i = 0; i < 160 && p().mode !== 'ground'; i++) g.advance(1 / 120);
    const preReturn = score();
    g.pulseAction('returnMarker'); g.advance(1.8);
    const postReturn = score();
    clear();
    return { banked, preReturn, postReturn };
  });
  console.log('QA-MARKERS-BANKED', JSON.stringify({ banked: bankedThenCancel.banked.total, preReturn: { total: bankedThenCancel.preReturn.total, comboActive: bankedThenCancel.preReturn.comboActive, comboScore: bankedThenCancel.preReturn.comboScore }, postReturn: { total: bankedThenCancel.postReturn.total, bestCombo: bankedThenCancel.postReturn.bestCombo, comboActive: bankedThenCancel.postReturn.comboActive, bailPenalty: bankedThenCancel.postReturn.bailPenalty } }));
  expect(bankedThenCancel.banked.total).toBeGreaterThan(100);
  expect(bankedThenCancel.preReturn.comboActive).toBe(true);
  expect(bankedThenCancel.preReturn.total).toBe(bankedThenCancel.banked.total);
  expect(bankedThenCancel.postReturn.comboActive).toBe(false);
  expect(bankedThenCancel.postReturn.total).toBe(bankedThenCancel.banked.total);
  expect(bankedThenCancel.postReturn.bestCombo).toBe(bankedThenCancel.banked.bestCombo);
  expect(bankedThenCancel.postReturn.bailPenalty).toBe(0);

  const finalState = await page.evaluate(() => window.__GRIPTAPE__!.getState());
  expect(finalState.errors).toEqual([]);
  expect(errors).toEqual([]);
});

// ===========================================================================
// 6. Districts & fast travel
// ===========================================================================
test('districts and fast travel: grounded spawns, stable riding, run reset, challenge block', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  await boot(page);

  const res = await page.evaluate(() => {
    const { g, p, tp, score, card, clear } = window.__QA;
    const out: any = { travels: [] };
    clear();
    // put score, xp and a marker on the board first
    tp(0, 30, 0);
    g.pulseAction('placeMarker'); g.advance(0.05);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
    g.advance(0.8); g.advance(1.7);
    const beforeTravel = { score: g.getState().score.totalScore, bestCombo: g.getState().score.bestCombo, markers: g.getState().markers, xp: g.getState().hud.progression.xp };
    out.beforeTravel = beforeTravel;

    // fast travel is blocked during an active challenge
    g.startChallenge('plaza-first-bank'); g.advance(0.1);
    g.teleport('park'); g.advance(0.1);
    out.blockedDuringChallenge = { active: g.getState().activeChallengeId, district: g.getState().districtId };
    out.blockedToasts = [...document.querySelectorAll('.gt-toast__text')].map((e: any) => (e.textContent || '').trim());
    g.cancelChallenge(); g.advance(0.1);
    clear();

    for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
      g.clearVirtual();
      g.teleport(id); g.advance(0.45);
      const s0 = g.getState();
      const p0 = p();
      const during = [];
      clear();
      g.setVirtualAction('push', true); g.advance(2.2); g.setVirtualAction('push', false);
      const mid = p();
      let minY = 9, maxY = -9, nan = false, bailed = false;
      g.setVirtualAction('push', true);
      for (let i = 0; i < 60; i++) {
        g.advance(0.05);
        const q = p();
        if (!Number.isFinite(q.x + q.y + q.z)) nan = true;
        minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
        if (q.mode === 'bail') bailed = true;
      }
      g.setVirtualAction('push', false);
      const end = p();
      const s1 = g.getState();
      out.travels.push({ id, districtOk: s0.districtId === id, p0, mid, end, minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), nan, bailed, score: s1.score.totalScore, bestCombo: s1.score.bestCombo, markers: s1.markers, xp: s1.hud.progression.xp, errors: s1.errors, draws: s1.drawCalls, tris: s1.triangles });
      clear();
    }
    return out;
  });
  console.log('QA-DISTRICTS', JSON.stringify(res));
  expect(res.beforeTravel.score).toBeGreaterThan(100);
  expect(res.beforeTravel.markers).toBe(1);
  expect(res.blockedDuringChallenge.active).toBe('plaza-first-bank');
  expect(res.blockedDuringChallenge.district).toBe('plaza');
  // Fast-travel spawn = the district's first spawn in the world spawn list.
  const worldSpawns = await page.evaluate(() => window.__GRIPTAPE__!.getWorld().spawns);
  const expectedSpawn: Record<string, { x: number; z: number; y: number }> = {};
  for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
    const s = worldSpawns.find((sp: any) => sp.districtId === id)!;
    expectedSpawn[id] = { x: s.position.x, z: s.position.z, y: s.position.y };
  }
  expect(expectedSpawn.plaza.x).toBeCloseTo(0, 0);
  expect(expectedSpawn.park.x).toBeCloseTo(-78, 0);
  expect(expectedSpawn.industrial.x).toBeCloseTo(76, 0);
  expect(expectedSpawn.downtown.z).toBeCloseTo(-72, 0);
  expect(expectedSpawn.waterfront.z).toBeCloseTo(74, 0);
  for (const t of res.travels) {
    expect(t.districtOk, `${t.id} district`).toBe(true);
    expect(t.p0.grounded, `${t.id} spawn grounded`).toBe(true);
    expect(t.p0.x, `${t.id} spawn x`).toBeCloseTo(expectedSpawn[t.id].x, 0);
    expect(t.p0.z, `${t.id} spawn z`).toBeCloseTo(expectedSpawn[t.id].z, 0);
    expect(t.p0.y, `${t.id} spawn y`).toBeCloseTo(expectedSpawn[t.id].y, 1);
    expect(t.nan, `${t.id} finite`).toBe(false);
    expect(t.bailed, `${t.id} no bail while cruising`).toBe(false);
    expect(t.minY, `${t.id} never falls through`).toBeGreaterThan(-0.2);
    expect(t.maxY, `${t.id} stays near grade`).toBeLessThan(1.5);
    expect(Math.hypot(t.end.x - t.p0.x, t.end.z - t.p0.z), `${t.id} travels`).toBeGreaterThan(15);
    expect(t.score, `${t.id} fast travel resets run score`).toBe(0);
    expect(t.bestCombo, `${t.id} fast travel resets best combo`).toBe(0);
    expect(t.markers, `${t.id} markers persist`).toBe(1);
    expect(t.errors).toEqual([]);
  }
  console.log('QA-DISTRICTS-BLOCK', JSON.stringify({ blocked: res.blockedDuringChallenge, toasts: res.blockedToasts }));
  expect(res.blockedToasts.some((t: string) => /Finish or cancel the active challenge before travelling/.test(t))).toBe(true);

  // Visual evidence: screenshot each district fast-travel view.
  for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
    await page.evaluate((d) => {
      const g = window.__GRIPTAPE__!;
      g.clearVirtual();
      g.teleport(d);
      g.advance(0.05);
    }, id);
    await page.waitForTimeout(600);
    await shot(page, `qa-district-${id}.png`);
  }
  expect(errors).toEqual([]);
});

// ===========================================================================
// 7. Player rig visuals + screenshots
// ===========================================================================
test('player rig: finite transforms and coherent first-person visuals across states + replay', async ({ page }) => {
  test.setTimeout(210_000);
  const errors = trackErrors(page);
  await boot(page);

  await page.evaluate(() => {
    const w = window as any;
    const QA = w.__QA;
    QA.rigSummary = () => {
      const dbg = w.__GT_DEBUG__;
      const rig = dbg.rig, cam = dbg.camera, ctrl = dbg.controller;
      const ds = rig.getDebugState();
      const board = ctrl.getBoard(), player = ctrl.getState();
      let meshes = 0, finite = true, nanNames: string[] = [];
      rig.group.updateMatrixWorld(true);
      rig.group.traverse((o: any) => {
        if (o.isMesh) meshes++;
        const e = o.matrixWorld.elements;
        for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { finite = false; if (nanNames.length < 4) nanNames.push(o.name || o.uuid); }
      });
      const camBoardDist = Math.hypot(cam.position.x - board.position.x, cam.position.y - board.position.y, cam.position.z - board.position.z);
      const r = (v: number, d = 2) => +v.toFixed(d);
      return {
        player: { mode: player.mode, y: r(player.position.y, 3), speed: r(player.speed), crouch: r(player.crouch), charge: r(player.jumpCharge), balance: r(player.balance, 3), manualKind: player.manualKind, grind: player.grindTargetId },
        board: { y: r(board.position.y, 3), activeTrickId: board.activeTrickId, flip: r(board.flipAngle), shove: r(board.shoveAngle), pitch: r(board.pitch), roll: r(board.roll), grab: r(board.grabAmount), separated: board.separated },
        rig: { meshCount: ds.meshCount, firstPerson: ds.firstPerson, headVisible: ds.headVisible, groupVisible: ds.groupVisible, boardSteer: r(ds.boardSteer, 3), boardBob: r(ds.boardBob, 3), wheelSpin: r(ds.wheelSpin), pose: { crouch: r(ds.pose.crouch, 2), charge: r(ds.pose.charge, 2), air: r(ds.pose.air, 2), tuck: r(ds.pose.tuck, 2), grab: r(ds.pose.grab, 2), grind: r(ds.pose.grind, 2), manual: r(ds.pose.manual, 2), bail: r(ds.pose.bail, 2), landing: r(ds.pose.landing, 2), flipPush: r(ds.pose.flipPush, 2), shovePush: r(ds.pose.shovePush, 2) }, reachErrorLegs: r(Math.max(ds.rider.reachErrorLegs[0], ds.rider.reachErrorLegs[1]), 3), reachErrorArms: r(Math.max(ds.rider.reachErrorArms[0], ds.rider.reachErrorArms[1]), 3) },
        meshes, finite, nanNames, camPos: { x: r(cam.position.x), y: r(cam.position.y), z: r(cam.position.z) }, camBoardDist: r(camBoardDist), camPitch: r(cam.rotation.x),
      };
    };
  });

  const results: Record<string, any> = {};

  // A. Spawn lookdown
  await page.evaluate(() => {
    const { g, tp, c } = window.__QA;
    tp(0, 30, 0);
    g.advance(0.15);
    g.injectLook(0, 900);
    g.advance(0.15);
  });
  await page.waitForTimeout(200);
  await shot(page, 'qa-rig-01-lookdown-spawn.png', { hudHidden: true });
  results.spawnLookdown = await page.evaluate(() => window.__QA.rigSummary());
  await page.screenshot({ path: path.join(SHOTS, 'qa-rig-02-lookdown-spawn-hud.png') });

  // B. Cruise + push lookdown
  await page.evaluate(() => {
    const { g, tp } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false);
    g.advance(0.05);
  });
  await shot(page, 'qa-rig-03-cruise.png');
  results.cruise = await page.evaluate(() => window.__QA.rigSummary());
  await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, 900); g.advance(0.15); });
  await shot(page, 'qa-rig-04-push-lookdown.png', { hudHidden: true });
  results.pushLookdown = await page.evaluate(() => window.__QA.rigSummary());

  // C. Crouch / charge lookdown, then kickflip lookdown
  const chargeKick = await page.evaluate(() => {
    const { g, p, board, tp, clear } = window.__QA;
    clear();
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.injectLook(0, 850); g.advance(0.1);
    g.setVirtualAction('jump', true); g.advance(0.66);
    return { charge: p().charge, crouch: p().crouch, mode: p().mode };
  });
  await shot(page, 'qa-rig-05-crouch-charge-lookdown.png', { hudHidden: true });
  results.crouch = await page.evaluate(() => window.__QA.rigSummary());
  const kickMid = await page.evaluate(() => {
    const { g, p, board, c } = window.__QA;
    g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(0.14);
    return { mode: p().mode, activeTrickId: board().activeTrickId, flipAngle: board().flip, airTime: p().airTime };
  });
  await shot(page, 'qa-rig-06-kickflip-lookdown.png', { hudHidden: true });
  results.kickflip = { mid: kickMid, after: await page.evaluate(() => window.__QA.rigSummary()) };
  await page.evaluate(() => { const { g, p, clear } = window.__QA; for (let i = 0; i < 240 && p().mode === 'air'; i++) g.advance(1 / 120); g.advance(1.2); g.injectLook(0, -850); g.advance(0.1); clear(); });

  // D. Grab lookdown (hold grab while airborne)
  const grabState = await page.evaluate(() => {
    const { g, p, board, tp } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.injectLook(0, 850); g.advance(0.1);
    g.setVirtualAction('jump', true); g.advance(0.55); g.setVirtualAction('jump', false); g.advance(0.03);
    g.setVirtualAction('grab', true); g.advance(0.14);
    return { mode: p().mode, activeTrickId: board().activeTrickId, grabAmount: board().grab, airTime: p().airTime };
  });
  await shot(page, 'qa-rig-07-grab-lookdown.png', { hudHidden: true });
  results.grab = { mid: grabState, after: await page.evaluate(() => window.__QA.rigSummary()) };
  await page.evaluate(() => { const { g, p, clear } = window.__QA; g.setVirtualAction('grab', false); for (let i = 0; i < 240 && p().mode === 'air'; i++) g.advance(1 / 120); g.advance(1.2); g.injectLook(0, -850); g.advance(0.1); clear(); });

  // E. Manual lookdown
  const manualMid = await page.evaluate(() => {
    const { g, p, tp, c } = window.__QA;
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.setVirtualAction('manual', true); g.advance(1 / 60);
    for (let i = 0; i < 40; i++) { const b = c().getState().balance; g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0); g.advance(1 / 120); }
    g.injectLook(0, 900); g.advance(0.12);
    return { mode: p().mode, manualKind: p().manualKind, balance: p().balance };
  });
  await shot(page, 'qa-rig-08-manual-lookdown.png', { hudHidden: true });
  results.manual = { mid: manualMid, after: await page.evaluate(() => window.__QA.rigSummary()) };
  await page.evaluate(() => { const { g, clear } = window.__QA; g.setVirtualAction('manual', false); g.setVirtualAxes(0, 0, 0); g.injectLook(0, -900); g.advance(1.2); clear(); });

  // F. Grind (north rail, assisted): forward + lookdown screenshots
  const grindMid = await page.evaluate(() => {
    const { g, c, p, tp, clear, gs } = window.__QA;
    tp(12.5, -30, -Math.PI / 2, 'plaza');
    g.setVirtualAction('push', true);
    let popped = false, jh = 0, fP = false;
    for (let i = 0; i < 400; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; }
      if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
      if (!fP && cs.position.x >= 13.85) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
      if (cs.mode === 'grind') {
        g.setVirtualAction('grind', false); g.setVirtualAction('push', false);
        const st = gs();
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
        if (st.duration >= 0.55) return { mode: p().mode, grindId: p().grindId, trick: st.trick, duration: st.duration };
      }
      g.advance(1 / 120);
    }
    return { mode: p().mode, failed: true };
  });
  await shot(page, 'qa-rig-09-grind.png');
  results.grind = { mid: grindMid, after: await page.evaluate(() => window.__QA.rigSummary()) };
  await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, 900); g.advance(0.12); });
  await shot(page, 'qa-rig-10-grind-lookdown.png', { hudHidden: true });
  results.grindLookdown = await page.evaluate(() => window.__QA.rigSummary());
  await page.evaluate(() => {
    const { g, p, clear } = window.__QA;
    g.injectLook(0, -900); g.pulseAction('jump');
    for (let i = 0; i < 300 && p().mode !== 'ground' && p().mode !== 'bail'; i++) g.advance(1 / 120);
    g.advance(1.6); clear();
  });

  // G. Bail (incomplete trick landing) then auto-recovery
  const bailMid = await page.evaluate(() => {
    const { g, p, board, tp, clear } = window.__QA;
    clear();
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false); g.advance(0.02);
    g.advance(0.52);
    // Start a 360 flip far too late to reach the late-catch window before touchdown -> bail on landing.
    g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
    for (let i = 0; i < 240; i++) { g.advance(1 / 120); if (p().mode === 'bail') break; }
    g.advance(0.1);
    return { mode: p().mode, separated: board().separated, bailTimer: p().bailTimer, flip: board().flip, shove: board().shove };
  });
  await shot(page, 'qa-rig-11-bail.png');
  results.bail = { mid: bailMid, after: await page.evaluate(() => window.__QA.rigSummary()) };
  await page.evaluate(() => { const { g } = window.__QA; g.advance(2.2); });
  await page.waitForTimeout(750);
  results.afterBail = await page.evaluate(() => window.__QA.rigSummary());

  // H. Replay orbit camera (third-person silhouette)
  await page.evaluate(() => {
    const { g, tp, clear } = window.__QA;
    clear();
    tp(0, 30, 0);
    g.setVirtualAction('push', true); g.advance(2.2); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(0.7);
  });
  await page.evaluate(() => { window.__GRIPTAPE__!.startReplay(); });
  await waitFlow(page, 'replay');
  await page.waitForTimeout(450);
  await page.evaluate(() => { window.__GRIPTAPE__!.replayCamera(); });
  await page.waitForTimeout(650);
  await page.evaluate(() => { window.__GRIPTAPE__!.replayToggle(); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, 'qa-rig-12-replay-orbit.png') });
  results.replay = await page.evaluate(() => ({ flow: window.__GRIPTAPE__!.getState().flow, rig: window.__QA.rigSummary() }));
  await page.evaluate(() => { window.__GRIPTAPE__!.exitReplay(); });
  await waitFlow(page, 'playing');
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.__GRIPTAPE__!.teleport('plaza'); });

  // --- Assertions -------------------------------------------------------------
  const finiteCheck = (name: string, s: any) => {
    expect(s.finite, `${name}: rig transforms finite`).toBe(true);
    expect(s.nanNames, `${name}: no NaN matrices`).toEqual([]);
    expect(s.meshes, `${name}: mesh count within rig budget`).toBeGreaterThanOrEqual(32);
    expect(s.meshes, `${name}: mesh count within rig budget`).toBeLessThanOrEqual(70);
    expect(s.rig.meshCount, `${name}: debug mesh count`).toBe(s.meshes);
    expect(s.rig.groupVisible, `${name}: rig visible`).toBe(true);
    expect(s.rig.firstPerson, `${name}: first person`).toBe(true);
    expect(s.rig.headVisible, `${name}: head hidden in first person`).toBe(false);
    expect(s.rig.reachErrorLegs, `${name}: feet reach legs`).toBeLessThan(0.08);
    expect(s.rig.reachErrorArms, `${name}: hands reach arms`).toBeLessThan(0.08);
    expect(s.camBoardDist, `${name}: camera above board`).toBeGreaterThan(0.9);
  };
  console.log('QA-RIG', JSON.stringify(results, null, 1));

  finiteCheck('spawnLookdown', results.spawnLookdown);
  expect(results.spawnLookdown.camPitch).toBeLessThan(-1.2);
  expect(results.spawnLookdown.rig.boardSteer).toBe(0);
  expect(results.spawnLookdown.board.separated).toBe(false);

  finiteCheck('cruise', results.cruise);
  expect(results.cruise.player.speed).toBeGreaterThan(5);
  expect(results.cruise.rig.wheelSpin).toBeGreaterThan(50);
  expect(Math.abs(results.cruise.rig.boardSteer)).toBeLessThan(0.05);

  finiteCheck('pushLookdown', results.pushLookdown);
  expect(results.pushLookdown.camPitch).toBeLessThan(-1.2);

  finiteCheck('crouch', results.crouch);
  expect(chargeKick.charge).toBeGreaterThan(0.9);
  expect(chargeKick.crouch).toBeGreaterThan(0.9);
  expect(results.crouch.rig.pose.crouch).toBeGreaterThan(0.9);
  expect(results.crouch.camPos.y).toBeLessThan(1.55);

  finiteCheck('kickflip', results.kickflip.after);
  expect(kickMid.mode).toBe('air');
  expect(kickMid.activeTrickId).toBe('kickflip');
  expect(kickMid.flipAngle).toBeGreaterThan(0.5);

  finiteCheck('grab', results.grab.after);
  expect(grabState.mode).toBe('air');
  expect(grabState.activeTrickId).toBe('indy');
  expect(grabState.grabAmount).toBeGreaterThan(0.5);

  finiteCheck('manual', results.manual.after);
  expect(manualMid.mode).toBe('manual');
  expect(results.manual.after.rig.pose.manual).toBeGreaterThan(0.2);

  expect(grindMid.mode).toBe('grind');
  expect(grindMid.grindId).toBe('plaza:plaza:rail:north-terrace');
  expect(grindMid.trick).toBe('50-50');
  finiteCheck('grind', results.grind.after);
  expect(results.grind.after.rig.pose.grind).toBeGreaterThan(0.2);
  expect(results.grind.after.player.y).toBeCloseTo(0.64, 2);
  finiteCheck('grindLookdown', results.grindLookdown);
  expect(results.grindLookdown.camPitch).toBeLessThan(-1.2);

  expect(bailMid.mode).toBe('bail');
  expect(bailMid.separated).toBe(true);
  finiteCheck('bail', results.bail.after);
  expect(results.bail.after.board.separated).toBe(true);
  expect(results.bail.after.rig.pose.bail).toBeGreaterThan(0.0);
  expect(results.bail.after.camBoardDist).toBeGreaterThan(1.6);

  finiteCheck('afterBail', results.afterBail);
  expect(results.afterBail.player.mode).toBe('ground');
  expect(results.afterBail.board.separated).toBe(false);
  expect(results.afterBail.board.y).toBeCloseTo(results.afterBail.player.y + 0.095, 1);
  expect(results.afterBail.rig.pose.bail).toBeLessThan(0.05);

  expect(results.replay.flow).toBe('replay');
  expect(results.replay.rig.finite).toBe(true);
  expect(results.replay.rig.rig.firstPerson).toBe(false);
  expect(results.replay.rig.rig.headVisible).toBe(true);
  expect(results.replay.rig.rig.groupVisible).toBe(true);
  expect(results.replay.rig.camBoardDist).toBeGreaterThan(2.0);

  const finalState = await page.evaluate(() => window.__GRIPTAPE__!.getState());
  expect(finalState.errors).toEqual([]);
  expect(errors).toEqual([]);
});
