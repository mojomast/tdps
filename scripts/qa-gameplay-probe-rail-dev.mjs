// Probe new rail-ledger run-up against dev server (live src).
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url);
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(900);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);

const res = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, balance: +s.balance.toFixed(3) }; };
  const gs = () => c().getGrindState();
  const out = {};
  g.clearVirtual();
  const ok = g.startChallenge('plaza-promenade-rail-ledger');
  g.advance(0.1);
  out.start = { ok, p: p(), active: g.getState().activeChallengeId };
  // Try 1: naive hold push (no pop, no F) for 2s
  g.setVirtualAction('push', true);
  const trace = [];
  for (let i = 0; i < 40; i++) { g.advance(0.05); if (i % 4 === 0) trace.push({ t: +((i + 1) * 0.05).toFixed(2), ...p() }); }
  g.setVirtualAction('push', false);
  out.naivePush = trace;
  g.clearVirtual(); g.cancelChallenge(); g.advance(0.1);

  // Try 2: real run: push, pop near rail (x>=13.4 hold 0.2), F at 14.2, steer balance, ride to end (no pop-out)
  g.startChallenge('plaza-promenade-rail-ledger'); g.advance(0.1);
  g.setVirtualAction('push', true);
  let popped = false, jh = 0, fP = false, lock = null, end = null, maxBal = 0, t = 0, doneAt = null, wasGrind = false, maxDur = 0;
  for (let i = 0; i < 2400; i++) {
    const cs = c().getState();
    if (!popped && cs.position.x >= 13.4) { g.setVirtualAction('jump', true); popped = true; }
    if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
    if (!fP && cs.position.x >= 14.2) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
    if (cs.mode === 'grind') {
      if (!lock) { lock = { ...p(), entry: gs().speed, t: +t.toFixed(2) }; g.setVirtualAction('grind', false); g.setVirtualAction('push', false); }
      wasGrind = true;
      const st = gs(); maxDur = Math.max(maxDur, st.duration); maxBal = Math.max(maxBal, Math.abs(st.balance));
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
    } else g.setVirtualAxes(0, 0, 0);
    g.advance(1 / 120); t += 1 / 120;
    const a = p();
    if (wasGrind && a.mode !== 'grind' && !end) end = { ...a, t: +t.toFixed(2), st: g.getState().activeChallengeId, card: g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger') };
    if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(2); break; }
    if (t > 18) break;
  }
  g.clearVirtual();
  out.rideOut = { lock, maxDur: +maxDur.toFixed(2), maxBal: +maxBal.toFixed(2), end, doneAt, card: g.getChallenges().find(x => x.id === 'plaza-promenade-rail-ledger'), final: p() };
  return out;
});
console.log(JSON.stringify(res, null, 1));
console.log('ERRORS', errors);
await browser.close();
