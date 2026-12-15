// QA probe 7 — full 9-step tutorial via inputs/assisted actions (v2: flash-aware driver).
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
await page.waitForTimeout(700);
await page.locator('[data-testid="btn-tutorial"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);

const result = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  const c = () => window.__GT_DEBUG__.controller;
  const p = () => { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(2), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(3), airTime: +s.airTime.toFixed(3) }; };
  const tut = () => g.getState().hud.tutorial;
  const log = [];
  const stepTimes = {};
  let simT = 0, curStep = null, tick = 0;
  const clearInputs = () => { g.clearVirtual(); g.setVirtualAxes(0, 0, 0); };
  const adv = (n = 1) => { for (let i = 0; i < n; i++) { g.advance(1 / 120); simT += 1 / 120; tick++; } };
  function mark(msg) { log.push({ t: +simT.toFixed(2), step: curStep, ...msg }); }

  // per-step state
  let S = {};
  function enterStep(step) {
    clearInputs();
    S = { t0: simT, sub: 0, tries: 0, timer: 0, done: false };
    mark({ event: 'enter', title: tut()?.title, instr: tut()?.instruction?.slice(0, 50), p: p() });
  }
  const MAX = 30000;

  while (tick < MAX) {
    const t = tut();
    if (!t) { mark({ event: 'no-tutorial' }); break; }
    if (t.completed) { mark({ event: 'completed' }); break; }
    if (t.stepId !== curStep) { curStep = t.stepId; stepTimes[curStep] = { start: +simT.toFixed(2) }; enterStep(curStep); }
    if (!stepTimes[curStep].flashStart && t.successFlash > 0) { stepTimes[curStep].flashStart = +simT.toFixed(2); mark({ event: 'flash', p: p() }); }
    if (t.successFlash > 0) { clearInputs(); adv(); continue; }
    const s = p();

    switch (curStep) {
      case 'push': {
        g.setVirtualAction('push', true);
        adv();
        break;
      }
      case 'carve': {
        g.setVirtualAction('push', true);
        g.setVirtualAxes(0.7, 0, 0);
        adv();
        break;
      }
      case 'brake': {
        g.setVirtualAction('push', false);
        g.setVirtualAxes(0, 0, 0);
        // only brake while speed present (if stopped before step completes, push again)
        if (s.speed > 0.2) g.setVirtualAction('brake', true);
        else { g.setVirtualAction('brake', false); g.setVirtualAction('push', true); }
        adv();
        break;
      }
      case 'ollie': {
        g.setVirtualAction('push', false); g.setVirtualAction('brake', false); g.setVirtualAxes(0, 0, 0);
        if (S.sub === 0) { g.setVirtualAction('jump', true); S.sub = 1; S.timer = 0; adv(); }
        else if (S.sub === 1) { S.timer += 1 / 120; if (S.timer >= 0.3) { g.setVirtualAction('jump', false); S.sub = 2; mark({ event: 'ollie-release' }); } adv(); }
        else adv();
        break;
      }
      case 'flip': {
        // jump with kickflip, retry if needed
        if (S.sub === 0) {
          // ensure grounded
          if (s.mode === 'air') { adv(); break; }
          if (s.speed < 4.5) { g.setVirtualAction('push', true); g.setVirtualAxes(0, 0, 0); adv(); break; }
          g.setVirtualAction('push', false);
          g.setVirtualAction('jump', true); S.sub = 1; S.timer = 0; adv(); break;
        }
        if (S.sub === 1) { S.timer += 1 / 120; if (S.timer >= 0.34) { g.setVirtualAction('jump', false); S.sub = 2; S.timer = 0; } adv(); break; }
        if (S.sub === 2) { S.timer += 1 / 120; if (S.timer >= 0.03) { g.pulseAction('kickflip'); S.sub = 3; } adv(); break; }
        if (S.sub === 3) { if (s.mode === 'ground') { S.sub = 0; S.tries++; mark({ event: 'flip-retry', tries: S.tries }); } adv(); break; }
        break;
      }
      case 'grind': {
        if (S.sub === 0) {
          // teleport-assisted to startline ledge run-up
          clearInputs();
          g.teleportPose({ position: { x: -13.5, y: 0, z: 21.5 }, yaw: -Math.PI / 2, districtId: 'plaza' });
          adv(2);
          S.sub = 1; S.timer = 0; S.popped = false; S.jh = 0; S.fPressed = false; S.locked = false; S.wasGrind = false; S.gStart = null; S.gEnd = null; S.maxBal = 0; S.didPop = false; S.el = 0;
          mark({ event: 'grind-attempt', tries: S.tries, p: p() });
          break;
        }
        const cs = c().getState();
        if (S.sub === 1) {
          S.el = (S.el ?? 0) + 1 / 120;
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
            S.gEnd = { x: +cs.position.x.toFixed(2), mode: cs.mode, dur: +c().getGrindState().duration.toFixed(2), speed: +cs.speed.toFixed(2) };
            S.sub = 2; mark({ event: 'grind-exit', gEnd: S.gEnd, maxBal: +S.maxBal.toFixed(3) });
          } else {
            // failed attempt? running into wall or stopped
            if (S.el > 0.5 && cs.speed < 0.15 && !S.popped) { S.sub = 2; S.gEnd = { failed: 'stopped', x: +cs.position.x.toFixed(2) }; }
            if (cs.position.x > -8.0 && !S.wasGrind) { S.sub = 2; S.gEnd = { failed: 'passed-rail', x: +cs.position.x.toFixed(2) }; }
          }
          adv();
          break;
        }
        if (S.sub === 2) {
          clearInputs();
          adv(1);
          if (p().mode === 'ground') {
            if (!S.locked || (S.gEnd && S.gEnd.mode === 'bail')) { S.tries++; S.sub = 0; } else { S.sub = 3; S.timer = 0; mark({ event: 'grind-landed', p: p(), tries: S.tries }); }
          } else if (p().mode === 'air') { S.timer += 1 / 120; if (S.timer > 3) { S.tries++; S.sub = 0; } }
          break;
        }
        if (S.sub === 3) { adv(); break; }
        break;
      }
      case 'manual': {
        if (S.sub === 0) {
          clearInputs();
          g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
          adv(2);
          S.sub = 1; mark({ event: 'manual-setup', p: p() });
          break;
        }
        if (S.sub === 1) {
          if (s.mode === 'air') { adv(); break; }
          if (s.speed < 6.0) { g.setVirtualAction('push', true); adv(); break; }
          g.setVirtualAction('push', false);
          g.setVirtualAction('manual', true);
          adv(1);
          S.sub = 2; S.held = 0; S.maxBal = 0; S.rel = false;
          mark({ event: 'manual-start', p: p(), kind: c().getState().manualKind });
          break;
        }
        if (S.sub === 2) {
          const cur = p();
          if (cur.mode !== 'manual') { mark({ event: 'manual-ended-early', p: cur, held: +S.held.toFixed(2) }); S.tries++; S.sub = 0; break; }
          S.maxBal = Math.max(S.maxBal, Math.abs(cur.balance));
          S.held += 1 / 120;
          g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * cur.balance)), 0, 0);
          if (!S.rel && S.held >= 0.55) { g.setVirtualAction('manual', false); S.rel = true; mark({ event: 'manual-release', held: +S.held.toFixed(2), maxBal: +S.maxBal.toFixed(3), p: cur }); }
          adv();
          if (S.rel && p().mode !== 'manual') S.sub = 3;
          break;
        }
        if (S.sub === 3) { clearInputs(); adv(); break; }
        break;
      }
      case 'combo': {
        if (S.sub === 0) {
          clearInputs();
          g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
          adv(2);
          S.sub = 1; S.timer = 0; mark({ event: 'combo-setup', p: p() });
          break;
        }
        if (S.sub === 1) {
          g.setVirtualAction('push', true);
          S.timer += 1 / 120;
          if (s.speed >= 7.5 || S.timer > 1.2) { g.setVirtualAction('push', false); g.setVirtualAction('jump', true); S.sub = 2; S.timer = 0; }
          adv(); break;
        }
        if (S.sub === 2) {
          S.timer += 1 / 120;
          if (S.timer >= 0.36) { g.setVirtualAction('jump', false); S.sub = 3; S.timer = 0; }
          adv(); break;
        }
        if (S.sub === 3) {
          S.timer += 1 / 120;
          if (S.timer >= 0.02) { g.pulseAction('kickflip'); S.sub = 4; }
          adv(); break;
        }
        if (S.sub === 4) {
          if (p().mode === 'ground') { g.setVirtualAction('manual', true); adv(1); S.sub = 5; S.held = 0; S.rel = false; S.maxBal = 0; mark({ event: 'combo-manual-start', entries: g.getState().hud.comboEntries, mode: p().mode }); break; }
          adv(); break;
        }
        if (S.sub === 5) {
          const cur = p();
          if (cur.mode !== 'manual') { S.sub = 6; break; }
          S.held += 1 / 120; S.maxBal = Math.max(S.maxBal, Math.abs(cur.balance));
          g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * cur.balance)), 0, 0);
          if (!S.rel && S.held >= 0.6) { g.setVirtualAction('manual', false); S.rel = true; mark({ event: 'combo-manual-release', held: +S.held.toFixed(2), entries: g.getState().hud.comboEntries, comboScore: g.getState().hud.comboScore }); }
          adv(); break;
        }
        if (S.sub === 6) { clearInputs(); adv(); break; }
        break;
      }
      case 'marker': {
        if (S.sub === 0) { g.pulseAction('placeMarker'); adv(10); S.sub = 1; mark({ event: 'marker-placed', markers: g.getState().markers, tut: tut()?.stepId, flash: tut()?.successFlash }); break; }
        if (S.sub === 1) { g.setVirtualAction('push', true); S.timer += 1 / 120; if (S.timer > 0.8) { g.setVirtualAction('push', false); g.pulseAction('returnMarker'); adv(10); S.sub = 2; mark({ event: 'marker-returned', markers: g.getState().markers, p: p() }); } else adv(); break; }
        if (S.sub === 2) { adv(); break; }
        break;
      }
      default: adv(); break;
    }
    // log step time when step changes next iteration by loop; capture flash start
    if (tut()?.stepId !== curStep && !stepTimes[curStep].flashStart) stepTimes[curStep].flashStart = +simT.toFixed(2);
  }
  clearInputs();
  const fin = g.getState();
  return {
    log, tick, simT: +simT.toFixed(2), stepTimes,
    finalTut: fin.hud.tutorial,
    finalState: { mode: fin.mode, flow: fin.flow, screen: fin.screen, score: fin.score.totalScore, xp: fin.hud.progression.xp, markers: fin.markers, errors: fin.errors, hint: fin.hud.hint, tricksLanded: fin.score.tricksLanded },
  };
});
console.log('TUTORIAL LOG:');
for (const l of result.log) console.log(JSON.stringify(l));
console.log('STEP TIMES:', JSON.stringify(result.stepTimes));
console.log('FINAL:', JSON.stringify({ tick: result.tick, simT: result.simT, finalTut: result.finalTut, finalState: result.finalState }, null, 1));

const after = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  g.clearVirtual();
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(1 / 60);
  g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
  const s = g.getState();
  const panel = document.querySelector('[data-testid="hud-tutorial"]');
  return { mode: s.mode, speed: +s.player.speed.toFixed(2), tut: s.hud.tutorial, panelHidden: panel ? panel.hidden : null, panelText: panel ? panel.textContent.slice(0, 160) : null, hint: s.hud.hint, activeChallengeId: s.activeChallengeId, markerCount: s.markers };
});
console.log('AFTER COMPLETION:', JSON.stringify(after));
await page.waitForTimeout(300);
await page.screenshot({ path: 'test-results/qa-gameplay/probe-tutorial-complete.png' });
console.log('ERRORS:', errors);
await browser.close();
