// QA probe 3 — north rail grind + challenge completion.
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
    pc() { const s = c().getState(); return { x: +s.position.x.toFixed(3), y: +s.position.y.toFixed(3), z: +s.position.z.toFixed(3) }; },
    ch() { const s = g.getState(); return { activeChallengeId: s.activeChallengeId, hud: s.hud.challenge, ended: !s.activeChallengeId, ch: s.hud.challenge, score: s.score.totalScore, xp: s.hud.progression.xp, level: s.hud.progression.level, card: g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger'), errors: s.errors }; },
  };
  window.__QA = H;
});

// 1) Challenge start & naive push trace
const naive = await page.evaluate(() => {
  const { g, p, ch } = window.__QA;
  g.clearVirtual();
  const started = g.startChallenge('plaza-promenade-rail-ledger');
  g.advance(1 / 60);
  const init = { started, p: p(), ch: ch() };
  const trace = [];
  g.setVirtualAction('push', true);
  for (let i = 0; i < 32; i++) { g.advance(0.05); trace.push({ t: +((i + 1) * 0.05).toFixed(2), ...p() }); }
  g.setVirtualAction('push', false);
  return { init, trace, after: p(), ch: ch() };
});
console.log('NAIVE START:', JSON.stringify(naive.init, null, 1));
console.log('NAIVE TRACE:');
for (const t of naive.trace) console.log(JSON.stringify(t));
console.log('NAIVE AFTER:', JSON.stringify(naive.after), JSON.stringify(naive.ch));
console.log('ERRORS so far:', errors);

// 2) Attempts at real-input grind from challenge start, grid over F timing/pop
const attempts = await page.evaluate(() => {
  const { g, p, gs, ch, c } = window.__QA;
  const results = [];
  const runAttempt = (label, opts) => {
    g.clearVirtual();
    if (g.getState().flow === 'title' || g.getState().flow === 'paused') return null;
    const started = g.startChallenge('plaza-promenade-rail-ledger'); // restart challenge resets position
    g.advance(1 / 60);
    g.setVirtualAction('push', true);
    let t = 0, popped = false, fPressed = false, jumpHold = 0, grindStartInfo = null, grindEndInfo = null, wasGrind = false, trace = [];
    let maxAbsBal = 0, landedClean = false, maxY = 0, minY = 9;
    for (let i = 0; i < 1200; i++) {
      const s = p();
      const cs = c().getState();
      // trigger logic
      if (!popped && cs.position.x >= opts.popX) {
        if (opts.popHold > 0) { g.setVirtualAction('jump', true); popped = true; jumpHold = 0; }
        else { popped = true; }
      }
      if (popped && opts.popHold > 0 && jumpHold < opts.popHold) {
        jumpHold += 1 / 120;
        if (jumpHold >= opts.popHold) g.setVirtualAction('jump', false);
      }
      if (!fPressed && cs.position.x >= opts.fX) {
        g.setVirtualAction('grind', true);
        g.pulseAction('grind');
        fPressed = true;
      }
      // steer logic
      if (cs.mode === 'grind') {
        wasGrind = true;
        const b = c().getGrindState().balance;
        maxAbsBal = Math.max(maxAbsBal, Math.abs(b));
        const steer = opts.assist ? Math.max(-1, Math.min(1, -2.2 * b)) : 0;
        g.setVirtualAxes(steer, 0, 0);
        if (opts.popOutAt && c().getGrindState().duration >= opts.popOutAt) {
          // tap jump to pop out
          g.pulseAction('jump');
        }
      } else {
        g.setVirtualAxes(0, 0, 0);
      }
      g.advance(1 / 120);
      t += 1 / 120;
      const a = p();
      maxY = Math.max(maxY, a.y); minY = Math.min(minY, a.y);
      if (a.mode === 'grind' && !grindStartInfo) grindStartInfo = { t: +t.toFixed(3), ...a, gs: gs(), fHeld: fPressed };
      if (wasGrind && a.mode !== 'grind' && !grindEndInfo) grindEndInfo = { t: +t.toFixed(3), ...a, gs: gs() };
      if (i % 12 === 0 && trace.length < 40) trace.push({ t: +t.toFixed(2), x: a.x, y: a.y, mode: a.mode, spd: a.speed, bal: a.balance, dur: gs().duration, prog: gs().progress });
      if (g.getState().activeChallengeId === null && i > 30) break;
      if (t > opts.maxT) break;
    }
    g.clearVirtual();
    g.setVirtualAction('grind', false);
    g.setVirtualAction('push', false);
    g.setVirtualAction('jump', false);
    g.advance(1.6);
    return { label, opts, grindStartInfo, grindEndInfo, maxAbsBal: +maxAbsBal.toFixed(3), maxY: +maxY.toFixed(3), minY: +minY.toFixed(3), finalP: p(), finalGs: gs(), ch: ch(), trace: opts.trace ? trace : undefined };
  };
  // A: no jump, F only
  results.push(runAttempt('push+F@13.6 no-jump no-assist', { popX: 99, popHold: 0, fX: 13.6, assist: false, maxT: 8 }));
  if (g.getState().activeChallengeId) { g.cancelChallenge(); }
  results.push(runAttempt('push+F@13.6 jump0.1 assist', { popX: 13.3, popHold: 0.1, fX: 13.9, assist: true, maxT: 8 }));
  if (g.getState().activeChallengeId) { g.cancelChallenge(); }
  results.push(runAttempt('push+F@14.0 jump0.2 assist', { popX: 13.0, popHold: 0.2, fX: 14.0, assist: true, maxT: 8, trace: true }));
  return results;
});
for (const r of attempts) {
  console.log('ATTEMPT', r.label, '\n  start:', JSON.stringify(r.grindStartInfo), '\n  end:', JSON.stringify(r.grindEndInfo), '\n  maxBal', r.maxAbsBal, 'maxY', r.maxY, 'finalP', JSON.stringify(r.finalP), '\n  ch:', JSON.stringify(r.ch));
  if (r.trace) for (const t of r.trace) console.log('   ', JSON.stringify(t));
}
console.log('ERRORS:', errors);
await browser.close();
