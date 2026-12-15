// QA probe 6 — gap, industrial rail haul, tre flip, precision, race, timeout/cancel.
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
    p() { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(3), airTime: +s.airTime.toFixed(3), manualKind: s.manualKind }; },
    st() { const s = g.getState(); return { flow: s.flow, mode: s.mode, activeChallengeId: s.activeChallengeId, hudChallenge: s.hud.challenge ? { id: s.hud.challenge.id, progress: s.hud.challenge.progress, timeLeft: +s.hud.challenge.timeLeft?.toFixed(1) } : null, score: s.score.totalScore, xp: s.hud.progression.xp, level: s.hud.progression.level, districtId: s.districtId, errors: s.errors }; },
    card(id) { const x = g.getChallenges().find((c) => c.id === id); return x ? { id: x.id, status: x.status, best: x.best, progress: x.progress, active: x.active, lockedReason: x.lockedReason } : null; },
    push(sec) { g.setVirtualAction('push', true); g.advance(sec); g.setVirtualAction('push', false); },
    fullJump(hold = 0.62) { g.setVirtualAction('jump', true); g.advance(hold); g.setVirtualAction('jump', false); g.advance(1 / 120); },
  };
  window.__QA = H;
});

// ---------- 1. Gap planter pop: variants ----------
const gap = await page.evaluate(() => {
  const { g, p, st, card, c } = window.__QA;
  const results = [];
  // First complete warmup by teleport? We want to check gap needs warmup; do warmup via start + teleport through checkpoints quickly.
  g.clearVirtual();
  g.startChallenge('plaza-marble-warmup'); g.advance(1 / 60);
  for (const [x, z] of [[0, 22], [-4, 8], [10, 2]]) { g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' }); g.advance(0.1); }
  g.advance(0.5);
  results.push({ warmupCard: card('plaza-marble-warmup') });
  for (const [label, jumpZ, hold, startZ, startYaw, pushTime] of [
    ['top jumpZ=-10.3 hold .2', -10.3, 0.2, -12.5, Math.PI, 0],
    ['top jumpZ=-10.3 hold .45', -10.3, 0.45, -12.5, Math.PI, 0],
    ['top jumpZ=-10.8 no-jump-roll', null, 0, -12.5, Math.PI, 0],
    ['far push 1.0s then pop at -10.4', -10.4, 0.3, -16, Math.PI, 1.0],
  ]) {
    const started = g.startChallenge('plaza-planter-pop');
    g.advance(1 / 60);
    const startP = p();
    g.teleportPose({ position: { x: 12, y: 0.85, z: startZ }, yaw: startYaw, districtId: 'plaza' });
    g.advance(0.05);
    const top = p();
    g.setVirtualAction('push', true);
    let jumped = false, t = 0, jumpHold = 0, maxAir = 0, airStartZ = null, landed = null, result = null;
    const trace = [];
    for (let i = 0; i < 720; i++) {
      const s = p();
      if (!jumped && jumpZ !== null && s.z >= jumpZ) { g.setVirtualAction('jump', true); jumped = true; jumpHold = 0; }
      if (jumped && jumpHold >= 0) {
        jumpHold += 1 / 120;
        if (jumpHold >= hold) { g.setVirtualAction('jump', false); jumpHold = -1; }
      }
      g.advance(1 / 120); t += 1 / 120;
      const a = p();
      if (a.mode === 'air') { maxAir = Math.max(maxAir, a.airTime); if (airStartZ === null) airStartZ = a.z; }
      if (i % 18 === 0 && trace.length < 45) trace.push({ t: +t.toFixed(2), x: a.x, y: a.y, z: a.z, spd: a.speed, mode: a.mode });
      if (jumped && jumpHold === -1 && a.mode !== 'air' && a.mode !== 'ground') { /* noop */ }
      if (maxAir > 0 && a.mode === 'ground') { landed = { t: +t.toFixed(2), ...a, active: g.getState().activeChallengeId }; break; }
      if (a.mode === 'bail') { landed = { t: +t.toFixed(2), bailed: true, ...a }; break; }
      if (g.getState().activeChallengeId === null) break;
    }
    g.clearVirtual(); g.setVirtualAction('push', false); g.setVirtualAction('jump', false);
    const fin = st(); g.advance(0.3);
    results.push({ label, started, startP, startSt: fin, top, airStartZ, maxAir: +maxAir.toFixed(3), landed, trace, card: card('plaza-planter-pop'), fin: st() });
  }
  return results;
});
for (const r of gap) console.log('GAP:', JSON.stringify(r));
console.log('---');

// ---------- 2. Industrial dockyard rail haul: trace natural push from start ----------
const ind = await page.evaluate(() => {
  const { g, p, st } = window.__QA;
  g.clearVirtual();
  if (g.getState().activeChallengeId) g.cancelChallenge();
  const started = g.startChallenge('industrial-dockyard-rail-haul');
  g.advance(1 / 60);
  const startP = p();
  const trace = [];
  g.setVirtualAction('push', true);
  for (let i = 0; i < 70; i++) {
    g.advance(0.05);
    if (i % 2 === 0) trace.push({ t: +((i + 1) * 0.05).toFixed(2), ...p() });
  }
  g.setVirtualAction('push', false);
  g.cancelChallenge();
  return { started, startP, trace };
});
console.log('IND START:', JSON.stringify(ind.startP), JSON.stringify(ind.trace));
const indRail = await page.evaluate(() => {
  const { g, p, st, card, c } = window.__QA;
  const results = [];
  const run = (label, opts) => {
    g.clearVirtual();
    const started = g.startChallenge('industrial-dockyard-rail-haul');
    g.advance(1 / 60);
    // teleport to rail run-up
    g.teleportPose({ position: opts.start, yaw: opts.yaw, districtId: 'industrial' });
    g.advance(1 / 60);
    g.setVirtualAction('push', true);
    let t = 0, popX = null, fX = null, popped = false, jumpHold = 0, fPressed = false, grindStart = null, grindEnd = null, wasGrind = false, maxBal = 0, doneAt = null, popOut = false;
    for (let i = 0; i < 1800; i++) {
      const cs = c().getState();
      if (!popped && cs.position.x >= opts.popAt) { g.setVirtualAction('jump', true); popped = true; jumpHold = 0; }
      if (popped && jumpHold >= 0 && cs.mode !== 'grind') { jumpHold += 1 / 120; if (jumpHold >= opts.hold) { g.setVirtualAction('jump', false); jumpHold = -1; } }
      if (!fPressed && cs.position.x >= opts.fAt) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fPressed = true; }
      if (cs.mode === 'grind') {
        if (fPressed === true) { g.setVirtualAction('grind', false); fPressed = 'done'; }
        wasGrind = true;
        const gst = c().getGrindState();
        maxBal = Math.max(maxBal, Math.abs(gst.balance));
        if (!grindStart) grindStart = { t: +t.toFixed(3), ...p(), entry: gst.speed };
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * gst.balance)), 0, 0);
        if (opts.popOutAt && !popOut && gst.duration >= opts.popOutAt) { g.pulseAction('jump'); popOut = true; }
      } else g.setVirtualAxes(0, 0, 0);
      g.advance(1 / 120); t += 1 / 120;
      const a = p();
      if (wasGrind && a.mode !== 'grind' && !grindEnd) grindEnd = { t: +t.toFixed(3), ...a, ch: g.getState().activeChallengeId, st: st() };
      if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; }
      if (t > 14) break;
    }
    g.clearVirtual();
    const fin = { p: p(), st: st(), card: card('industrial-dockyard-rail-haul') };
    g.advance(1.8);
    return { label, started, grindStart, grindEnd, doneAt, maxBal: +maxBal.toFixed(3), fin, fin2: st() };
  };
  results.push(run('apron low rail entry~5 popout2.55', { start: { x: 99.5, y: 0, z: 3 }, yaw: -Math.PI / 2, popAt: 102.3, hold: 0.1, fAt: 102.8, popOutAt: 2.55 }));
  results.push(run('apron low rail entry~7.5 popout2.55', { start: { x: 97, y: 0, z: 3 }, yaw: -Math.PI / 2, popAt: 102.3, hold: 0.1, fAt: 102.8, popOutAt: 2.55 }));
  return results;
});
for (const r of indRail) console.log('IND RAIL:', JSON.stringify(r));
console.log('---');

// ---------- 3. Tre flip challenge (prereq done) ----------
const tre = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const railCard = card('industrial-dockyard-rail-haul');
  const started = g.startChallenge('industrial-rust-belt-tre');
  g.advance(1 / 60);
  const startP = p();
  const startSt = st();
  if (!started) { g.advance(0.5); return { railCard, started, card: card('industrial-rust-belt-tre') }; }
  g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
  window.__QA.fullJump(0.38); g.advance(0.02); g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
  let doneAt = null, t = 0, seen = new Set();
  for (let i = 0; i < 300; i++) { const b = window.__QA.c().getBoard(); if (b.activeTrickId) seen.add(b.activeTrickId); g.advance(1 / 120); t += 1 / 120; if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(3); break; } }
  const after = { p: p(), st: st(), feed: g.getState().hud.trickFeed.slice(-2) };
  g.advance(1.8);
  return { railCard, started, startP, startSt: { mode: startSt.mode, active: startSt.activeChallengeId, district: startSt.districtId }, seen: [...seen], doneAt, after, final: st(), card: card('industrial-rust-belt-tre') };
});
console.log('TRE FLIP:', JSON.stringify(tre, null, 1));

// ---------- 4. Precision forklift footprint ----------
const prec = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('industrial-forklift-footprint');
  g.advance(1 / 60);
  const startP = p(); const startSt = st();
  // push from (108,30) toward zone (108,22) yaw 0, jump, land inside
  g.setVirtualAction('push', true);
  let jumped = false, t = 0, jh = 0, airMax = 0, landed = null, doneAt = null;
  for (let i = 0; i < 600; i++) {
    const s = p();
    if (!jumped && s.z <= 25.2) { g.setVirtualAction('jump', true); jumped = true; jh = 0; }
    if (jumped && jh >= 0) { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
    g.advance(1 / 120); t += 1 / 120;
    const a = p();
    if (a.mode === 'air') airMax = Math.max(airMax, a.airTime);
    if (jumped && jh === -1 && a.mode === 'ground' && !landed) { landed = { t: +t.toFixed(2), ...a, active: g.getState().activeChallengeId, hud: g.getState().hud.challenge?.progress }; }
    if (landed && (g.getState().activeChallengeId === null || i > 0 && t - landed.t > 0.5)) { doneAt = +t.toFixed(2); break; }
  }
  g.clearVirtual(); g.setVirtualAction('push', false); g.setVirtualAction('jump', false);
  g.advance(1.2);
  return { started, startP, startSt: { mode: startSt.mode, active: startSt.activeChallengeId, district: startSt.districtId }, landed, doneAt, card: card('industrial-forklift-footprint'), fin: st() };
});
console.log('PRECISION:', JSON.stringify(prec, null, 1));

// ---------- 5. Race funbox circuit (prereq done? park manual was not done in this fresh session) ----------
const race = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  let started = g.startChallenge('park-funbox-circuit');
  let locked = !started;
  return { started, locked, card: card('park-funbox-circuit'), st: st() };
});
console.log('RACE start (locked expected):', JSON.stringify(race));
// complete park manual quickly via teleport-assisted manual? Do real manual quick
const race2 = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  g.clearVirtual();
  g.startChallenge('park-tidewater-balance'); g.advance(1 / 60);
  g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
  g.setVirtualAction('manual', true); g.advance(1 / 60);
  let held = 0;
  for (let i = 0; i < 500; i++) { const s = p(); if (s.mode !== 'manual') break; g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0); held += 1 / 120; if (held >= 2.7) g.setVirtualAction('manual', false); g.advance(1 / 120); if (g.getState().activeChallengeId === null) break; }
  g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false); g.clearVirtual();
  g.advance(1.5);
  const manualDone = card('park-tidewater-balance');
  const started = g.startChallenge('park-funbox-circuit');
  g.advance(1 / 60);
  const startP = p(); const startSt = st();
  const cps = [[-86, 2], [-96, 8], [-106, 4], [-112, -6]];
  const log = [];
  for (const [x, z] of cps) {
    g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'park' });
    g.advance(0.15);
    log.push({ x, z, active: g.getState().activeChallengeId, prog: g.getState().hud.challenge?.progress, p: p() });
  }
  const cd = card('park-funbox-circuit'); const fin = st();
  g.advance(1);
  return { manualDone, started, startP, startSt, log, cd, fin };
});
console.log('RACE funbox:', JSON.stringify(race2, null, 1));

// ---------- 6. Timeout, cancel, restart ----------
const flow = await page.evaluate(() => {
  const { g, p, st, card } = window.__QA;
  const out = {};
  g.clearVirtual();
  // timeout: waterfront-boardwalk-flow 45 s
  g.startChallenge('waterfront-boardwalk-flow'); g.advance(1 / 60);
  g.setVirtualAction('push', true); g.advance(3); g.setVirtualAction('push', false);
  g.advance(30); g.advance(14.2);
  out.timeout = { st: st(), card: card('waterfront-boardwalk-flow'), toastText: [...document.querySelectorAll('#ui-root *')].filter(el => el.children.length === 0 && /Challenge failed/i.test(el.textContent || '')).map(el => el.textContent.trim()).slice(-2) };
  g.advance(1);
  // cancel
  const started = g.startChallenge('plaza-first-bank'); g.advance(1 / 60);
  const attemptsBefore = card('plaza-first-bank');
  g.cancelChallenge(); g.advance(1 / 60);
  out.cancel = { started, afterCancel: st(), card: card('plaza-first-bank') };
  // restart during challenge
  g.startChallenge('plaza-first-bank'); g.advance(1 / 60);
  g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false);
  g.advance(0.5);
  const beforeRestart = { p: p(), st: st() };
  g.restartRun(); g.advance(1 / 60);
  out.restart = { beforeRestart, afterRestart: { p: p(), st: st(), card: card('plaza-first-bank') } };
  g.cancelChallenge(); g.advance(1 / 60);
  // restart free run resets score
  return out;
});
console.log('FLOW:', JSON.stringify(flow, null, 1));
console.log('ERRORS:', errors);
await browser.close();
