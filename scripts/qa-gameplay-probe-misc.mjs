// QA probe 8 — session markers, districts/fast travel, rig sanity.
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
    p() { const s = c().getState(); return { x: +s.position.x.toFixed(2), y: +s.position.y.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(3), speed: +s.speed.toFixed(2), mode: s.mode, grounded: s.grounded, balance: +s.balance.toFixed(2) }; },
    st() { const s = g.getState(); return { flow: s.flow, mode: s.mode, activeChallengeId: s.activeChallengeId, score: s.score.totalScore, bestCombo: s.score.bestCombo, xp: s.hud.progression.xp, markers: s.markers, markerHud: s.hud.marker, districtId: s.districtId, errors: s.errors, comboActive: s.score.combo.active, comboScore: s.hud.comboScore, bailPenalty: s.score.bailPenalty }; },
    toasts() { return [...document.querySelectorAll('#ui-root *')].filter(el => el.children.length === 0 && el.textContent && el.classList.contains('toast') || el.matches?.('.toast, [class*="toast__"]')).map(el => el.textContent.trim()).filter(Boolean).slice(-4); },
    domMarkers() { const el = document.querySelector('[data-testid="hud-markers"]'); return el ? { text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 160), hidden: el.hidden, count: el.getAttribute('data-count'), cls: el.className } : null; },
    push(sec) { g.setVirtualAction('push', true); g.advance(sec); g.setVirtualAction('push', false); },
    toastEls() { return [...document.querySelectorAll('[role="status"], [role="alert"], .toast, [data-testid="toast"]')].map(e => e.textContent.replace(/\s+/g, ' ').trim()).slice(-5); },
  };
  window.__QA = H;
});

// ---------- 1. Session markers ----------
const markers = await page.evaluate(() => {
  const { g, p, st, domMarkers, toastEls } = window.__QA;
  const out = {};
  g.clearVirtual();
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  out.initial = { markers: g.getState().markers, markerHud: st().markerHud, dom: domMarkers() };
  // R with no marker
  g.pulseAction('returnMarker'); g.advance(0.05);
  out.returnNoMarker = { toasts: toastEls(), st: { markers: st().markers } };
  // place 5 markers at distinct spots
  const spots = [[0, 30, 0], [2, 26, 0.3], [-4, 22, -0.2], [8, 12, 0.5], [-10, 8, 1.0]];
  out.placed = [];
  for (let i = 0; i < spots.length; i++) {
    const [x, z, yaw] = spots[i];
    g.teleportPose({ position: { x, y: 0, z }, yaw, districtId: 'plaza' });
    g.advance(0.1);
    g.pulseAction('placeMarker'); g.advance(0.05);
    const s = st();
    out.placed.push({ i, p: p(), count: s.markers, hud: s.markerHud, dom: domMarkers() });
  }
  // 6th marker: recycle oldest
  g.teleportPose({ position: { x: 5, y: 0, z: 28 }, yaw: 0.7, districtId: 'plaza' });
  g.advance(0.1);
  g.pulseAction('placeMarker'); g.advance(0.05);
  out.sixth = { p: p(), st: st(), dom: domMarkers(), toasts: toastEls() };
  // return to active (6th)
  g.teleportPose({ position: { x: -15, y: 0, z: 25 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
  const before = p();
  g.pulseAction('returnMarker'); g.advance(0.1);
  out.returnActive = { before, after: p(), st: st(), dom: domMarkers() };
  // return again from elsewhere -> same active marker
  g.teleportPose({ position: { x: 12, y: 0, z: 20 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(0.8); g.setVirtualAction('push', false);
  g.pulseAction('returnMarker'); g.advance(0.1);
  out.returnAgain = { after: p() };
  // marker in air rejected
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.3); g.setVirtualAction('jump', false); g.advance(0.08);
  const airP = p();
  g.pulseAction('placeMarker'); g.advance(0.05);
  out.airReject = { airP, markers: g.getState().markers, mode: p().mode, toasts: toastEls() };
  g.advance(1.2); g.clearVirtual();
  // Combo cancel on return: kickflip landing, combo active, press R
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
  for (let i = 0; i < 120 && p().mode !== 'ground'; i++) g.advance(1 / 120);
  const comboBefore = st();
  g.pulseAction('returnMarker'); g.advance(0.1);
  const comboAfter = st();
  out.comboCancel = { comboBefore: { score: comboBefore.score, comboActive: comboBefore.comboActive, comboScore: comboBefore.comboScore, bailPenalty: comboBefore.bailPenalty, entries: g.getState().hud.comboEntries }, comboAfter: { score: comboAfter.score, comboActive: comboAfter.comboActive, comboScore: comboAfter.comboScore, bailPenalty: comboAfter.bailPenalty, entries: g.getState().hud.comboEntries, p: p() } };
  // Now banked score then combo + return
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
  g.advance(0.8); g.advance(1.6);
  const banked = st();
  g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip');
  for (let i = 0; i < 120 && p().mode !== 'ground'; i++) g.advance(1 / 120);
  const preReturn2 = st();
  g.pulseAction('returnMarker'); g.advance(1.8);
  const postReturn2 = st();
  out.bankedThenCancel = { banked: { score: banked.score, bestCombo: banked.bestCombo }, preReturn: { score: preReturn2.score, comboActive: preReturn2.comboActive, comboScore: preReturn2.comboScore }, postReturn: { score: postReturn2.score, comboActive: postReturn2.comboActive, comboScore: postReturn2.comboScore, bailPenalty: postReturn2.bailPenalty } };
  // Marker during grind rejected? place is grounded check
  return out;
});
console.log('MARKERS:', JSON.stringify(markers, null, 1));

// ---------- 2. Fast travel / districts ----------
const districts = await page.evaluate(() => {
  const { g, p, st, toastEls } = window.__QA;
  const out = { travels: [] };
  g.clearVirtual();
  // fast travel blocked during active challenge
  g.startChallenge('plaza-first-bank'); g.advance(0.1);
  g.teleport('park'); g.advance(0.1);
  out.fastTravelDuringChallenge = { st: { active: st().activeChallengeId, district: st().districtId }, toasts: toastEls() };
  g.cancelChallenge(); g.advance(0.1);
  g.clearVirtual();
  // ensure some score & markers exist; then fast travel resets run
  g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
  g.advance(0.1);
  g.pulseAction('placeMarker'); g.advance(0.05);
  g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
  g.setVirtualAction('jump', true); g.advance(0.34); g.setVirtualAction('jump', false); g.advance(0.02); g.pulseAction('kickflip'); g.advance(2.6);
  out.beforeTravel = { score: st().score, bestCombo: st().bestCombo, markers: st().markers, xp: st().xp };
  for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
    g.teleport(id); g.advance(0.4);
    const s0 = g.getState(); const p0 = p();
    g.clearVirtual();
    // push forward 2.2s, then left carve, check stability
    g.setVirtualAction('push', true); g.advance(2.2); g.setVirtualAction('push', false);
    const mid = p();
    let minY = 9, maxY = -9, nan = false, bailed = false;
    g.setVirtualAction('push', true);
    for (let i = 0; i < 60; i++) { g.advance(0.05); const q = p(); if (!Number.isFinite(q.x + q.y + q.z)) nan = true; minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); if (q.mode === 'bail') bailed = true; }
    g.setVirtualAction('push', false);
    const end = p(); const s1 = g.getState();
    out.travels.push({ id, start: p0, districtOk: s0.districtId === id, p0grounded: p0.grounded, afterPush: { x: mid.x, z: mid.z, y: mid.y, speed: mid.speed }, end: { x: end.x, z: end.z, y: end.y, mode: end.mode }, minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), nan, bailed, score: s1.score.totalScore, bestCombo: s1.score.bestCombo, markers: s1.markers, errors: s1.errors });
    g.clearVirtual();
  }
  return out;
});
console.log('DISTRICTS:', JSON.stringify(districts, null, 1));
console.log('ERRORS:', errors);
await browser.close();
