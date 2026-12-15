// QA probe 5 — manuals + challenges completion.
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
    p() { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(3), danger: +s.balanceDanger.toFixed(2), bailTimer: +s.bailTimer.toFixed(2), manualKind: s.manualKind, switch: s.switchStance }; },
    st() { const s = g.getState(); return { flow: s.flow, mode: s.mode, activeChallengeId: s.activeChallengeId, hudChallenge: s.hud.challenge, score: s.score.totalScore, xp: s.hud.progression.xp, level: s.hud.progression.level, districtId: s.districtId, errors: s.errors }; },
    card(id) { const x = g.getChallenges().find((c) => c.id === id); return x ? { id: x.id, status: x.status, best: x.best, progress: x.progress, active: x.active, lockedReason: x.lockedReason } : null; },
    toasts() { return [...document.querySelectorAll('#ui-root *')].filter(el => /Challenge complete|Challenge failed|Challenge:|Locked|unlock|level/i.test(el.textContent || '') && el.children.length === 0).map(el => el.textContent.trim()).slice(-6); },
    push(sec) { g.setVirtualAction('push', true); g.advance(sec); g.setVirtualAction('push', false); },
    fullJump(hold = 0.62) { g.setVirtualAction('jump', true); g.advance(hold); g.setVirtualAction('jump', false); g.advance(1 / 120); },
  };
  window.__QA = H;
});

// ---------- 0. Manual zero-steer auto-bail timing (free play) ----------
const manualFail = await page.evaluate(() => {
  const { g, p, c } = window.__QA;
  g.clearVirtual();
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(1 / 60);
  window.__QA.push(1.5);
  g.setVirtualAction('manual', true);
  g.advance(1 / 60);
  const started = { mode: p().mode, speed: p().speed };
  let t = 0, bailed = false, maxBal = 0, trace = [];
  for (let i = 0; i < 600; i++) {
    g.advance(1 / 120); t += 1 / 120;
    const s = p();
    maxBal = Math.max(maxBal, Math.abs(s.balance));
    if (i % 30 === 0) trace.push({ t: +t.toFixed(2), bal: s.balance, spd: s.speed, mode: s.mode });
    if (s.mode === 'bail') { bailed = true; break; }
  }
  g.setVirtualAction('manual', false);
  const bailAt = t;
  let recAt = null; let t2 = 0;
  for (let i = 0; i < 400; i++) { g.advance(1 / 120); t2 += 1 / 120; if (p().mode === 'ground') { recAt = t2; break; } }
  g.clearVirtual();
  // nose manual zero steer
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(1 / 60);
  window.__QA.push(1.5);
  g.setVirtualAction('noseManual', true);
  g.advance(1 / 60);
  let t3 = 0, bailedNose = false;
  for (let i = 0; i < 600; i++) { g.advance(1 / 120); t3 += 1 / 120; if (p().mode === 'bail') { bailedNose = true; break; } }
  g.setVirtualAction('noseManual', false); g.clearVirtual();
  if (p().mode === 'bail') { for (let i = 0; i < 200; i++) g.advance(1 / 120); }
  return { started, bailed, bailAt: +bailAt.toFixed(3), maxBal: +maxBal.toFixed(3), recovery: recAt !== null ? +recAt.toFixed(3) : null, trace, nose: { bailed: bailedNose, bailAt: +t3.toFixed(3) } };
});
console.log('MANUAL ZERO-STEER:', JSON.stringify(manualFail));

// ---------- 1. Manual challenge (closed-loop balance, release after target) ----------
async function manualChallenge(id, holdSec) {
  return page.evaluate(({ id, holdSec }) => {
    const { g, p, st, card, c } = window.__QA;
    g.clearVirtual();
    const started = g.startChallenge(id);
    g.advance(1 / 60);
    const startP = p();
    const startSt = st();
    // push to speed
    g.setVirtualAction('push', true);
    let t = 0;
    for (let i = 0; i < 240; i++) { g.advance(1 / 120); t += 1 / 120; if (p().speed >= 6.2) break; }
    g.setVirtualAction('push', false);
    const spdAtManualStart = p().speed;
    g.setVirtualAction('manual', true);
    g.advance(1 / 60);
    const manualStart = { p: p(), t: +t.toFixed(2) };
    let held = 0, maxBal = 0, doneAt = null, hudSeen = null;
    for (let i = 0; i < 1200; i++) {
      const s = p();
      if (s.mode !== 'manual') break;
      maxBal = Math.abs(s.balance) > maxBal ? Math.abs(s.balance) : maxBal;
      if (i === 60) hudSeen = { balance: g.getState().hud.balance, currentTrick: g.getState().hud.currentTrick, hudChallenge: g.getState().hud.challenge };
      const steer = Math.max(-1, Math.min(1, -2.4 * s.balance));
      g.setVirtualAxes(steer, 0, 0);
      held += 1 / 120;
      if (held >= holdSec) { g.setVirtualAction('manual', false); }
      g.advance(1 / 120);
      if (g.getState().activeChallengeId === null && doneAt === null) { doneAt = +held.toFixed(3); break; }
    }
    g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
    const after = { p: p(), st: st(), t: +held.toFixed(3) };
    g.advance(1.5);
    return { id, started, startP, startSt: { mode: startSt.mode, activeChallengeId: startSt.activeChallengeId, district: startSt.districtId }, spdAtManualStart: +spdAtManualStart.toFixed(2), manualStart, held: +held.toFixed(3), doneAt, maxBal: +maxBal.toFixed(3), hudSeen, after, final: st(), card: card(id) };
  }, { id, holdSec });
}
const m1 = await manualChallenge('park-tidewater-balance', 2.68);
console.log('MANUAL CHALLENGE park:', JSON.stringify(m1, null, 1));
const unlockCheck = await page.evaluate(() => ({ funbox: window.__QA.card('park-funbox-circuit'), toasts: window.__QA.toasts(), cards: window.__GRIPTAPE__.getChallenges().filter(c => c.status !== 'locked').map(c => `${c.id}:${c.status}`) }));
console.log('AFTER PARK MANUAL:', JSON.stringify(unlockCheck, null, 1));
const m2 = await manualChallenge('waterfront-seawall-balance', 4.15);
console.log('MANUAL CHALLENGE waterfront:', JSON.stringify(m2, null, 1));

// ---------- 2. Trick challenges: kickflip & tre flip (need rail-haul first) ----------
const kick = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  g.getState().activeChallengeId && g.cancelChallenge();
  const started = g.startChallenge('park-kickflip-tide');
  g.advance(1 / 60);
  const startP = p(); const startSt = st();
  g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
  window.__QA.fullJump(0.34); g.advance(0.02); g.pulseAction('kickflip');
  let doneAt = null, t = 0;
  for (let i = 0; i < 300; i++) { g.advance(1 / 120); t += 1 / 120; if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; } }
  const after = { p: p(), st: st() };
  g.advance(1.6);
  return { started, startP, startSt: { mode: startSt.mode, active: startSt.activeChallengeId, district: startSt.districtId }, doneAt, after, final: st(), card: card('park-kickflip-tide') };
});
console.log('KICKFLIP CHALLENGE:', JSON.stringify(kick, null, 1));

// ---------- 3. Explore postcards ----------
const explore = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('park-concrete-postcards');
  g.advance(1 / 60);
  const cps = [[-110, 5], [-99, 27], [-138, -6]];
  const log = [];
  for (const [x, z] of cps) {
    g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'park' });
    g.advance(0.15);
    log.push({ x, z, p: p(), active: g.getState().activeChallengeId, prog: g.getState().hud.challenge?.progress });
  }
  const fin = st(); const cd = card('park-concrete-postcards');
  g.advance(1);
  return { started, log, fin, cd };
});
console.log('EXPLORE POSTCARDS:', JSON.stringify(explore, null, 1));

// ---------- 4. Collectible tapes ----------
const collect = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('plaza-fountain-tapes');
  g.advance(1 / 60);
  const items = [[-2, 14], [8, 10], [-16, 10], [0, 24]];
  const log = [];
  for (const [x, z] of items) {
    g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' });
    g.advance(0.1);
    const s = g.getState();
    log.push({ x, z, playerXZ: [+p().x.toFixed(2), +p().z.toFixed(2)], y: p().y, active: s.activeChallengeId, progress: s.hud.challenge?.progress, collectedHud: s.hud.collectibles });
  }
  const fin = st(); const cd = card('plaza-fountain-tapes');
  g.advance(1);
  return { started, log, fin, cd };
});
console.log('COLLECT TAPES:', JSON.stringify(collect, null, 1));

// ---------- 5. Line challenge: real push/steer closed loop ----------
const line = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('plaza-marble-warmup');
  g.advance(1 / 60);
  const startP = p();
  const targets = [[0, 22], [-4, 8], [10, 2]];
  let ti = 0, t = 0, log = [], steerLog = [];
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  g.setVirtualAction('push', true);
  for (let i = 0; i < 2400 && ti < targets.length; i++) {
    const s = p();
    const [tx, tz] = targets[ti];
    const dx = tx - s.x, dz = tz - s.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 2.2) { log.push({ hit: ti, t: +t.toFixed(2), pos: [s.x, s.z], speed: s.speed, active: g.getState().activeChallengeId }); ti++; if (ti >= targets.length) break; continue; }
    const desiredYaw = Math.atan2(-dx, -dz);
    const err = wrap(desiredYaw - s.yaw);
    const steer = Math.max(-1, Math.min(1, -err * 2.2));
    g.setVirtualAxes(steer, 0, 0);
    if (i % 30 === 0) steerLog.push({ t: +t.toFixed(2), pos: [+s.x.toFixed(1), +s.z.toFixed(1)], yawDeg: +(s.yaw * 180 / Math.PI).toFixed(0), errDeg: +(err * 180 / Math.PI).toFixed(0), steer: +steer.toFixed(2), spd: +s.speed.toFixed(1), mode: s.mode, cp: g.getState().hud.challenge?.progress });
    g.advance(1 / 120); t += 1 / 120;
    if (g.getState().activeChallengeId === null) break;
  }
  g.setVirtualAxes(0, 0, 0); g.setVirtualAction('push', false);
  const fin = st(); const cd = card('plaza-marble-warmup');
  return { started, startP, log, steerLog, finishT: +t.toFixed(2), fin, cd, endP: p() };
});
console.log('LINE WARMUP:', JSON.stringify(line, null, 1));

// ---------- 6. Gap planter pop (after warmup) ----------
const gap = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const warm = window.__QA.card('plaza-marble-warmup');
  const started = g.startChallenge('plaza-planter-pop');
  g.advance(1 / 60);
  const startP = p(); const startSt = g.getState();
  // assisted: teleport to top of stairs, run+jump off
  g.teleportPose({ position: { x: 12, y: 0.85, z: -12.5 }, yaw: Math.PI, districtId: 'plaza' });
  g.advance(0.1);
  const top = p();
  g.setVirtualAction('push', true);
  let popped = false, t = 0, log = [], landed = null, doneAt = null;
  for (let i = 0; i < 600; i++) {
    const s = p();
    if (!popped && s.z >= -10.6) { g.setVirtualAction('jump', true); popped = true; }
    if (popped && s.mode === 'air') g.setVirtualAction('jump', false);
    g.advance(1 / 120); t += 1 / 120;
    const a = p();
    if (i % 12 === 0) log.push({ t: +t.toFixed(2), x: a.x, y: a.y, z: a.z, mode: a.mode, air: +window.__QA.c().getState().airTime.toFixed(2), active: g.getState().activeChallengeId });
    if (popped && a.mode === 'ground' && !landed) { landed = { t: +t.toFixed(2), x: a.x, y: a.y, z: a.z, active: g.getState().activeChallengeId, st: st() }; break; }
  }
  g.clearVirtual();
  const cd = card('plaza-planter-pop');
  g.advance(0.5);
  return { warm, started, startP, startSt: { mode: startSt.mode, active: startSt.activeChallengeId, district: startSt.districtId }, top, landed, cd, log: log.slice(0, 30), fin: st() };
});
console.log('GAP PLANTER POP:', JSON.stringify(gap, null, 1));
console.log('ERRORS:', errors);
await browser.close();
