// QA repro helper (UI/flows findings, run against the production preview):
//   node scripts/qa-flows-repro-bugs.mjs
// Finding 1 (Low): the dedicated HUD challenge-complete banner ([data-testid="hud-banner"]) never
//   becomes visible when a line/collectible challenge completes; completion is surfaced via toasts
//   ("CHECKPOINT n / n", "CHALLENGE COMPLETE — <name> · +XP", "NEW CHALLENGE UNLOCKED — <name>") only.
// Finding 2 (Low, harness quirk): replay follow-cam rig visibility uses a recorded-camera-vs-player
//   distance heuristic; buffers recorded through debug advance() keep a stale camera target, so a
//   follow replay can start showing the full rider rig once playback drifts > 2.1 m from the recorded
//   camera. Real-time play records a live camera target and is unaffected (QA5 records in real time).
import { chromium } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173';
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto(BASE + '/');
await page.waitForFunction(() => Boolean(window.__GRIPTAPE__?.ready), null, { timeout: 60000 });
await page.waitForTimeout(800);

// --- Finding 1: challenge-complete banner never shows -----------------------
await page.evaluate(() => window.__GRIPTAPE__.startChallenge('plaza-marble-warmup'));
await page.waitForTimeout(200);
let bannerVisible = false;
for (const [x, z] of [[0, 22], [-4, 8], [10, 2]]) {
  await page.evaluate(({ x, z }) => {
    window.__GRIPTAPE__.teleportPose({ position: { x, y: 0, z }, yaw: 0, districtId: 'plaza' });
    window.__GRIPTAPE__.advance(0.15);
  }, { x, z });
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(60);
    if (await page.locator('[data-testid="hud-banner"]').isVisible()) bannerVisible = true;
  }
}
const toasts = await page.locator('.gt-toast__text').allInnerTexts();
const active = await page.evaluate(() => window.__GRIPTAPE__.getState().activeChallengeId);
console.log('FINDING 1 — challenge complete:', JSON.stringify({ activeChallengeId: active, bannerVisible, toasts }));

// --- Finding 2: debug-advance replay buffer + follow-cam rig heuristic -------
await page.evaluate(() => window.__GRIPTAPE__.returnToTitle());
await page.waitForTimeout(200);
await page.locator('[data-testid="btn-free-skate"]').click();
await page.waitForFunction(() => window.__GRIPTAPE__.getState().flow === 'playing');
await page.waitForTimeout(200);
await page.evaluate(() => {
  const g = window.__GRIPTAPE__;
  g.setVirtualAction('push', true);
  g.advance(1.6);
  g.setVirtualAction('push', false);
  g.advance(0.4);
});
const rig = () => page.evaluate(() => {
  const s = window.__GT_DEBUG__.rig.getDebugState();
  return { firstPerson: s.firstPerson, headVisible: s.headVisible, groupVisible: s.groupVisible };
});
await page.keyboard.press('KeyV');
await page.waitForFunction(() => window.__GRIPTAPE__.getState().flow === 'replay');
await page.waitForTimeout(300);
const followEarly = { time: await page.evaluate(() => window.__GRIPTAPE__.getState().hud.replay.time), ...(await rig()) };
await page.keyboard.press('Digit2');
await page.waitForTimeout(300);
await page.keyboard.press('Digit3');
await page.waitForTimeout(300);
await page.keyboard.press('Digit1');
await page.waitForTimeout(350);
const followLater = { time: await page.evaluate(() => window.__GRIPTAPE__.getState().hud.replay.time), ...(await rig()) };
console.log('FINDING 2 — debug-advance buffer follow rig:', JSON.stringify({ followEarly, followLater }));

console.log('errors:', JSON.stringify(errors));
await browser.close();
