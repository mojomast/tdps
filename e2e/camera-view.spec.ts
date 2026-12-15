import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = path.join('test-results', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
type Api = NonNullable<Window['__GRIPTAPE__']>;

async function state(page: Page) {
  return page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState());
}
async function waitFlow(page: Page, flow: string) {
  await page.waitForFunction(
    (f) => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === f,
    flow,
    { timeout: 20_000 },
  );
}

test('third-person camera toggle, pause fast-travel, tutorial skip', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(1400);
  await page.evaluate(() => localStorage.removeItem('griptape:cameraView'));
  await page.locator('[data-testid="btn-free-skate"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(500);
  expect((await state(page)).cameraView).toBe('first');

  // --- Real key P toggles to third person and back -------------------------
  await page.keyboard.press('KeyP');
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState().cameraView === 'third');
  await page.waitForTimeout(600);
  const third = await page.evaluate(() => {
    const d = (window as unknown as { __GT_DEBUG__: { camera: { position: { x: number; y: number; z: number } } } }).__GT_DEBUG__;
    const s = window.__GRIPTAPE__!.getState();
    const cam = d.camera.position;
    const p = s.player.position;
    return { dist: Math.hypot(cam.x - p.x, cam.z - p.z), y: cam.y, view: s.cameraView };
  });
  expect(third.view).toBe('third');
  expect(third.dist).toBeGreaterThan(2.4);
  expect(third.y).toBeGreaterThan(1.4);
  await page.screenshot({ path: path.join(SHOTS, '15-third-person.png') });

  // Push + kickflip in third person, confirm rig visible and score still works.
  await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    g.setVirtualAction('push', true);
    g.advance(2.0);
    g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true);
    g.advance(0.45);
    g.setVirtualAction('jump', false);
    g.advance(0.05);
    g.pulseAction('kickflip');
    g.advance(0.16);
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(SHOTS, '16-third-person-air.png') });
  await page.evaluate(() => window.__GRIPTAPE__!.advance(2.8));
  const afterTrick = await state(page);
  expect(afterTrick.score.totalScore).toBeGreaterThan(80);
  expect(afterTrick.cameraView).toBe('third');

  // Switch back to first person with P.
  await page.keyboard.press('KeyP');
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState().cameraView === 'first');
  const first = await page.evaluate(() => {
    const d = (window as unknown as { __GT_DEBUG__: { camera: { position: { x: number; y: number; z: number } } } }).__GT_DEBUG__;
    const s = window.__GRIPTAPE__!.getState();
    return Math.hypot(d.camera.position.x - s.player.position.x, d.camera.position.z - s.player.position.z);
  });
  expect(first).toBeLessThan(0.6);

  // --- Pause → fast travel to Tidewater Skatepark -------------------------
  await page.keyboard.press('Escape');
  await waitFlow(page, 'paused');
  await expect(page.locator('[data-testid="screen-pause"]')).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, '17-pause-travel.png') });
  await expect(page.locator('[data-testid="btn-travel-park"]')).toBeVisible();
  await page.locator('[data-testid="btn-travel-park"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(500);
  const traveled = await state(page);
  expect(traveled.districtId).toBe('park');
  expect(traveled.player.grounded).toBe(true);
  expect(traveled.hud.districtId).toBe('park');

  // --- Tutorial skip button ------------------------------------------------
  await page.keyboard.press('Escape');
  await waitFlow(page, 'paused');
  await page.locator('[data-testid="btn-title"]').click();
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
  await page.locator('[data-testid="btn-tutorial"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(400);
  await expect(page.locator('[data-testid="btn-skip-tutorial"]')).toBeVisible();
  // Pointer lock keeps clicks on the canvas, so the tutorial skip shortcut is Backspace.
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(500);
  const skipped = await state(page);
  expect(skipped.flow).toBe('playing');
  expect(skipped.hud.tutorial).toBeNull();
  expect(skipped.mode).toBe('free');

  console.log('CAMERA/FLOW ERRORS:', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
