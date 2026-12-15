// QA probe 10 — DOM HUD, markers in scene, score/combo challenges, timeout.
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
await page.waitForTimeout(500);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15000 });
await page.waitForTimeout(300);

const domHud = await page.evaluate(() => {
  const ids = ['hud', 'hud-score', 'hud-combo', 'hud-speed', 'hud-challenge', 'hud-markers', 'hud-feed', 'hud-balance', 'hud-charge', 'hud-tutorial', 'hud-banner', 'hud-trick-pop'];
  const o = {};
  for (const id of ids) { const el = document.querySelector(`[data-testid="${id}"]`); o[id] = el ? { text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 80), hidden: el.hidden, cls: el.className.slice(0, 60) } : null; }
  const m = window.__GT_DEBUG__.scene.getObjectByName('challenge-markers');
  o.markerGroup = m ? { children: m.children.length, visible: m.visible, visibleSlots: m.children.filter(c => c.visible).length, childNames: m.children.slice(0, 3).map(c => c.name) } : null;
  return o;
});
console.log('DOM HUD idle:', JSON.stringify(domHud, null, 1));

// HUD after banked kickflip + markers
await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  g.pulseAction('placeMarker'); g.advance(0.05);
  g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
  g.advance(0.8);
});
await page.waitForTimeout(200);
const comboDom = await page.evaluate(() => { const q = (id) => document.querySelector(`[data-testid="${id}"]`); return { score: q('hud-score')?.textContent, combo: q('hud-combo')?.textContent.replace(/\s+/g, ' ').trim(), comboHidden: q('hud-combo')?.hidden, comboCls: q('hud-combo')?.className, feed: q('hud-feed')?.textContent.replace(/\s+/g, ' ').trim(), speed: q('hud-speed')?.textContent.replace(/\s+/g, ' ').trim(), markers: q('hud-markers')?.textContent.replace(/\s+/g, ' ').trim() }; });
console.log('COMBO DOM:', JSON.stringify(comboDom));
await page.evaluate(() => window.__GRIPTAPE__.advance(1.6));
await page.waitForTimeout(200);
const scoreDom = await page.evaluate(() => { const q = (id) => document.querySelector(`[data-testid="${id}"]`); return { score: q('hud-score')?.textContent, comboHidden: q('hud-combo')?.hidden, comboCls: q('hud-combo')?.className }; });
console.log('BANKED DOM:', JSON.stringify(scoreDom));

// challenge markers in scene + HUD challenge DOM
const markersInfo = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  const m = window.__GT_DEBUG__.scene.getObjectByName('challenge-markers');
  const out = [];
  const before = { visibleSlots: m.children.filter(c => c.visible).length };
  for (const id of ['plaza-marble-warmup', 'plaza-fountain-tapes', 'plaza-promenade-rail-ledger', 'plaza-planter-pop', 'industrial-forklift-footprint']) {
    g.clearVirtual();
    if (g.getState().activeChallengeId) g.cancelChallenge();
    // make sure unlocked for planter-pop
    if (id === 'plaza-planter-pop' && g.startChallenge(id) === false) {
      // complete warmup quickly
      g.startChallenge('plaza-marble-warmup'); g.advance(1 / 60);
      for (const [x, z] of [[0, 22], [-4, 8], [10, 2]]) { g.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' }); g.advance(0.1); }
      g.advance(0.5);
    }
    const ok = g.startChallenge(id); g.advance(0.2);
    out.push({ id, ok, visibleSlots: m.children.filter(c => c.visible).length, active: g.getState().activeChallengeId, hud: g.getState().hud.challenge?.progress, player: { x: +g.getState().player.position.x.toFixed(2), y: +g.getState().player.position.y.toFixed(2), z: +g.getState().player.position.z.toFixed(2), grounded: g.getState().player.grounded } });
    g.cancelChallenge(); g.advance(0.1);
  }
  const after = { visibleSlots: m.children.filter(c => c.visible).length };
  return { before, out, after };
});
console.log('MARKERS SCENE:', JSON.stringify(markersInfo, null, 1));

// Score challenge plaza-first-bank via repeated tre flips
const scoreCh = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  g.clearVirtual();
  if (g.getState().activeChallengeId) g.cancelChallenge();
  const started = g.startChallenge('plaza-first-bank'); g.advance(1 / 60);
  const log = [];
  for (let n = 0; n < 5 && g.getState().activeChallengeId; n++) {
    g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' }); g.advance(0.05);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit'); g.advance(1.0); g.advance(1.6);
    log.push({ n, score: g.getState().score.totalScore, active: g.getState().activeChallengeId, hud: g.getState().hud.challenge?.progress });
  }
  const fin = g.getState();
  return { started, log, xp: fin.hud.progression.xp, card: g.getChallenges().find(c => c.id === 'plaza-first-bank') };
});
console.log('SCORE CHALLENGE:', JSON.stringify(scoreCh, null, 1));

// Timeout fail on downtown-marigold-rush (30 s) + locked/unlocked + cancel
const timeout = await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  g.clearVirtual();
  const before = g.getState();
  const started = g.startChallenge('downtown-marigold-rush'); g.advance(1 / 60);
  const startP = { x: g.getState().player.position.x, y: g.getState().player.position.y, z: g.getState().player.position.z };
  g.advance(30.1);
  const s = g.getState();
  return { started, startP, active: s.activeChallengeId, card: g.getChallenges().find(c => c.id === 'downtown-marigold-rush'), hudChallenge: s.hud.challenge };
});
await page.waitForTimeout(200);
const timeoutToast = await page.evaluate(() => [...document.querySelectorAll('#ui-root *')].filter(el => el.children.length === 0 && /Challenge failed/.test(el.textContent || '')).map(el => el.textContent.trim()).slice(-2));
console.log('TIMEOUT:', JSON.stringify(timeout), 'toast:', JSON.stringify(timeoutToast));

// park-wave-pool-combo: tre flip + long manual + kickflip? try combo
const comboCh = await page.evaluate(() => {
  const g = window.__GRIPTAPE__; const c = () => window.__GT_DEBUG__.controller;
  g.clearVirtual();
  const started = g.startChallenge('park-wave-pool-combo'); g.advance(1 / 60);
  // teleport to clean long lane in park: start of manual challenge world (-98, 6) yaw 0; push & tre
  g.teleportPose({ position: { x: -98, y: 0, z: 6 }, yaw: 0, districtId: 'park' }); g.advance(0.05);
  g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.4); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
  for (let i = 0; i < 150 && c().getState().mode !== 'ground'; i++) g.advance(1 / 120);
  // manual with balance for 3.5s
  g.setVirtualAction('manual', true); g.advance(1 / 60);
  let held = 0, rel = false;
  for (let i = 0; i < 600; i++) {
    const s = c().getState();
    if (s.mode !== 'manual') break;
    held += 1 / 120;
    g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
    if (!rel && held >= 3.2) { g.setVirtualAction('manual', false); rel = true; }
    g.advance(1 / 120);
    if (g.getState().activeChallengeId === null) break;
  }
  g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
  g.advance(2.0);
  const s = g.getState();
  return { started, held: +held.toFixed(2), active: s.activeChallengeId, score: s.score.totalScore, bestCombo: s.score.bestCombo, card: g.getChallenges().find(c => c.id === 'park-wave-pool-combo'), xp: s.hud.progression.xp };
});
console.log('COMBO CHALLENGE:', JSON.stringify(comboCh, null, 1));
console.log('ERRORS:', errors);
await browser.close();
