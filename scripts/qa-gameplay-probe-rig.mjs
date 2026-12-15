// QA probe 9 — player rig sanity + screenshots for lookdown / tricks / districts.
import { chromium } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const SHOTS = path.join('test-results', 'qa-gameplay');
fs.mkdirSync(SHOTS, { recursive: true });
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
    p() { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(2), bailTimer: +s.bailTimer.toFixed(2) }; },
    hideHud(h) { const el = document.querySelector('[data-testid="hud"]'); if (el) el.style.visibility = h ? 'hidden' : ''; },
    rigSummary() {
      const dbg = window.__GT_DEBUG__;
      const rig = dbg.rig; const cam = dbg.camera; const ctrl = dbg.controller;
      const ds = typeof rig.getDebugState === 'function' ? rig.getDebugState() : null;
      const camPos = cam.position; const board = ctrl.getBoard(); const player = ctrl.getState();
      let meshes = 0, finite = true, nanNames = [];
      rig.group.updateMatrixWorld(true);
      rig.group.traverse((o) => {
        if (o.isMesh) meshes++;
        const e = o.matrixWorld.elements;
        for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { finite = false; if (nanNames.length < 4) nanNames.push(o.name || o.uuid); }
      });
      const camBoardDist = Math.hypot(camPos.x - board.position.x, camPos.y - board.position.y, camPos.z - board.position.z);
      return {
        player: { mode: player.mode, y: +player.position.y.toFixed(2), speed: +player.speed.toFixed(2), crouch: +player.crouch.toFixed(2), charge: +player.jumpCharge.toFixed(2), balance: +player.balance.toFixed(2), manualKind: player.manualKind, grind: player.grindTargetId },
        board: { y: +board.position.y.toFixed(2), activeTrickId: board.activeTrickId, flip: +board.flipAngle.toFixed(2), shove: +board.shoveAngle.toFixed(2), pitch: +board.pitch.toFixed(2), roll: +board.roll.toFixed(2), grab: +board.grabAmount.toFixed(2), separated: board.separated },
        rig: ds ? { meshCount: ds.meshCount, firstPerson: ds.firstPerson, headVisible: ds.headVisible, groupVisible: ds.groupVisible, boardSteer: +(+ds.boardSteer).toFixed(3), boardBob: +(+ds.boardBob).toFixed(3), wheelSpin: +(+ds.wheelSpin).toFixed(2), pose: ds.pose, riderKeys: ds.rider ? Object.keys(ds.rider) : null } : null,
        meshes, finite, nanNames, camPos: { x: +camPos.x.toFixed(2), y: +camPos.y.toFixed(2), z: +camPos.z.toFixed(2) }, camBoardDist: +camBoardDist.toFixed(2), camPitch: +cam.rotation.x.toFixed(2),
      };
    },
  };
  window.__QA = H;
});

const results = {};
async function shot(name, hudHidden) {
  await page.evaluate((h) => window.__QA.hideHud(h), !!hudHidden);
  await page.screenshot({ path: path.join(SHOTS, name) });
  await page.evaluate(() => window.__QA.hideHud(false));
}

// A. spawn + lookdown
await page.evaluate(() => {
  const { g, c } = window.__QA;
  g.clearVirtual();
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.2);
  g.injectLook(0, 900);
  g.advance(0.15);
});
await page.waitForTimeout(350);
await shot('01-lookdown-spawn.png', true);
results.spawnLookdown = await page.evaluate(() => ({ rig: window.__QA.rigSummary(), st: window.__QA.p() }));
await page.screenshot({ path: path.join(SHOTS, '02-lookdown-spawn-hud.png') });
// reset look
await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, -900); g.advance(0.15); });

// B. push/cruise
await page.evaluate(() => {
  const { g } = window.__QA;
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(2.0); g.setVirtualAction('push', false);
  g.advance(0.05);
});
await shot('03-cruise.png', false);
results.cruise = await page.evaluate(() => window.__QA.rigSummary());

// C. push lookdown
await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, 900); g.advance(0.15); });
await shot('04-push-lookdown.png', true);
results.pushLookdown = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, -900); g.advance(0.1); });

// D. crouch/charge lookdown
await page.evaluate(() => {
  const { g } = window.__QA;
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
  g.injectLook(0, 850); g.advance(0.1);
  g.setVirtualAction('jump', true); g.advance(0.5);
});
await shot('05-crouch-charge-lookdown.png', true);
results.crouch = await page.evaluate(() => window.__QA.rigSummary());

// E. kickflip lookdown (continue charge -> release -> flick)
await page.evaluate(() => {
  const { g } = window.__QA;
  g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(0.14);
});
await shot('06-kickflip-lookdown.png', true);
results.kickflip = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.advance(1.8); g.injectLook(0, -850); g.advance(0.1); });

// F. grab lookdown
await page.evaluate(() => {
  const { g } = window.__QA;
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
  g.injectLook(0, 850); g.advance(0.1);
  g.setVirtualAction('jump', true); g.advance(0.55); g.setVirtualAction('jump', false); g.advance(0.03);
  g.setVirtualAction('grab', true); g.advance(0.16);
});
await shot('07-grab-lookdown.png', true);
results.grab = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.setVirtualAction('grab', false); g.advance(1.5); g.injectLook(0, -850); g.advance(0.1); });

// G. bail (rotation) - no lookdown
await page.evaluate(() => {
  const { g } = window.__QA;
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.6); g.setVirtualAction('jump', false); g.advance(0.02);
  g.setVirtualAction('rotateLeft', true);
  for (let i = 0; i < 200; i++) { g.advance(1 / 120); if (window.__GT_DEBUG__.controller.getState().mode === 'bail') break; }
  g.setVirtualAction('rotateLeft', false);
  g.advance(0.1);
});
await shot('08-bail.png', false);
results.bail = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.advance(2.2); });
results.afterBail = await page.evaluate(() => window.__QA.rigSummary());

// H. grind (north rail, assisted) with lookdown shot
await page.evaluate(() => {
  const { g, c } = window.__QA;
  g.clearVirtual();
  g.teleportPose({ position: { x: 12.5, y: 0, z: -30 }, yaw: -Math.PI / 2, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true);
  let popped = false, jh = 0, fP = false;
  for (let i = 0; i < 400; i++) {
    const cs = c().getState();
    if (!popped && cs.position.x >= 13.05) { g.setVirtualAction('jump', true); popped = true; }
    if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
    if (!fP && cs.position.x >= 13.9) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
    if (cs.mode === 'grind') { g.setVirtualAction('grind', false); g.setVirtualAction('push', false); const gs = c().getGrindState(); g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * gs.balance)), 0, 0); if (gs.duration >= 0.55) break; }
    g.advance(1 / 120);
  }
});
await shot('09-grind.png', false);
results.grind = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.injectLook(0, 900); g.advance(0.12); });
await shot('10-grind-lookdown.png', true);
results.grindLookdown = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g, c } = window.__QA; /* pop out and land */ g.injectLook(0, -900); g.pulseAction('jump'); for (let i = 0; i < 200; i++) { g.advance(1 / 120); if (c().getState().mode === 'ground') break; } g.advance(0.5); g.clearVirtual(); });

// I. manual lookdown
await page.evaluate(() => {
  const { g, c } = window.__QA;
  g.clearVirtual();
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
  g.setVirtualAction('manual', true); g.advance(1 / 60);
  for (let i = 0; i < 40; i++) { const b = c().getState().balance; g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0); g.advance(1 / 120); }
  g.injectLook(0, 900); g.advance(0.12);
});
await shot('11-manual-lookdown.png', true);
results.manualLookdown = await page.evaluate(() => window.__QA.rigSummary());
await page.evaluate(() => { const { g } = window.__QA; g.setVirtualAction('manual', false); g.setVirtualAxes(0, 0, 0); g.injectLook(0, -900); g.advance(1.2); g.clearVirtual(); });

// J. replay orbit camera (full rider visible)
await page.evaluate(() => {
  const { g } = window.__QA;
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1); g.setVirtualAction('push', true); g.advance(2.2); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(0.6);
});
// start replay via API and switch camera
await page.evaluate(() => { window.__GRIPTAPE__.startReplay(); });
await page.waitForTimeout(500);
await page.evaluate(() => { const g = window.__GRIPTAPE__; g.replayCamera(); });
await page.waitForTimeout(700);
await page.evaluate(() => { const g = window.__GRIPTAPE__; g.replayToggle(); });
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(SHOTS, '12-replay-orbit.png') });
results.replay = await page.evaluate(() => { const s = window.__GRIPTAPE__.getState(); return { flow: s.flow, rig: window.__QA.rigSummary() }; });
await page.evaluate(() => { window.__GRIPTAPE__.exitReplay(); });
await page.waitForTimeout(300);
await page.evaluate(() => { window.__GRIPTAPE__.teleport('plaza'); });

// K. district shots
for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
  await page.evaluate((d) => { const g = window.__GRIPTAPE__; g.clearVirtual(); g.teleport(d); g.advance(0.05); }, id);
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(SHOTS, `13-district-${id}.png`) });
  results['district_' + id] = await page.evaluate(() => window.__QA.rigSummary());
}
console.log(JSON.stringify(results, null, 1));
console.log('ERRORS:', errors);
await browser.close();
