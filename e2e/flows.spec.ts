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
async function api<K extends keyof Api>(page: Page, method: K, ...args: unknown[]) {
  return page.evaluate(
    ({ method, args }) => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      const fn = g[method] as (...a: unknown[]) => unknown;
      return fn.apply(g, args);
    },
    { method: String(method), args },
  );
}
async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, name) });
}

test('menus, settings, customize, tutorial, challenges', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });

  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(1400);

  // --- Customize from title ---------------------------------------------
  await page.locator('[data-testid="btn-customize"]').click();
  await expect(page.locator('[data-testid="screen-customize"]')).toBeVisible();
  await shot(page, '10-customize.png');
  const lockedDeck = page.locator('[data-testid="deck-grid"] button').nth(1);
  await expect(lockedDeck).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

  // --- Settings from title ----------------------------------------------
  await page.locator('[data-testid="btn-settings"]').click();
  await expect(page.locator('[data-testid="screen-settings"]')).toBeVisible();
  await shot(page, '11-settings.png');
  const invert = page.locator('[data-setting="invertY"]');
  await invert.check();
  await expect(invert).toBeChecked();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('griptape:settings:v1') ?? '{}'));
  expect(stored.invertY).toBe(true);
  await invert.uncheck();
  // Change quality via select and back
  const quality = page.locator('select[data-setting="quality"]');
  await quality.selectOption('medium');
  await page.waitForTimeout(300);
  const storedQ = await page.evaluate(() => JSON.parse(localStorage.getItem('griptape:settings:v1') ?? '{}'));
  expect(storedQ.quality).toBe('medium');
  await quality.selectOption('high');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

  // --- Controls ---------------------------------------------------------
  await page.locator('[data-testid="btn-controls"]').click();
  await expect(page.locator('[data-testid="screen-controls"]')).toBeVisible();
  await shot(page, '12-controls.png');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

  // --- Credits ----------------------------------------------------------
  await page.locator('[data-testid="btn-credits"]').click();
  await expect(page.locator('[data-testid="screen-credits"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

  // --- Tutorial ---------------------------------------------------------
  await page.locator('[data-testid="btn-tutorial"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(500);
  let st = await state(page);
  expect(st.hud.tutorial?.active).toBe(true);
  expect(st.audioUnlocked).toBe(true);
  await shot(page, '13-tutorial.png');
  // Complete push step (speed > threshold)
  await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
    g.setVirtualAction('push', true);
    g.advance(1.8);
    g.setVirtualAction('push', false);
    g.advance(1.2);
  });
  st = await state(page);
  expect(st.hud.tutorial?.stepIndex).toBeGreaterThanOrEqual(1);
  // skip the rest and return to title
  await api(page, 'returnToTitle');
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

  // --- Challenges menu + start a line challenge -------------------------
  await page.locator('[data-testid="btn-challenges"]').click();
  await expect(page.locator('[data-testid="screen-challenges"]')).toBeVisible();
  await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').click();
  await waitFlow(page, 'playing');
  await page.waitForTimeout(700);
  st = await state(page);
  expect(st.activeChallengeId).toBe('plaza-marble-warmup');
  expect(st.hud.challenge?.name).toBe('Marble Warm-Up');
  await shot(page, '14-challenge-active.png');

  // Cancel challenge through Tab -> challenges screen
  await page.keyboard.press('Tab');
  await waitFlow(page, 'paused');
  await expect(page.locator('[data-testid="screen-challenges"]')).toBeVisible();
  const cancel = page.locator('[data-testid="challenge-cancel"]');
  if (await cancel.count()) {
    await cancel.first().click();
  } else {
    await page.locator('[data-testid="challenge-cancel-top"]').click();
  }
  st = await state(page);
  expect(st.activeChallengeId).toBeNull();
  console.log('FLOW ERRORS:', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
