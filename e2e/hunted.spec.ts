import { expect, test } from '@playwright/test';

test('Hunted: defend, pause, get caught, retry, and return to Free Skate', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.waitForFunction(() => window.__GRIPTAPE__?.ready);
  await page.getByTestId('btn-hunted').click({ timeout: 90_000 });
  const hud = page.getByTestId('hunt-hud');
  await expect(hud).toContainText('plainclothes CIA agents');
  const snapshot = await page.evaluate(() => {
    const game = window.__GRIPTAPE__!;
    game.pulseAction('returnMarker');
    game.advance(0.25);
    const state = game.getState();
    game.pause();
    game.advance(10);
    return [state.mode, state.cameraView, state.markers, game.getState().tick === state.tick];
  });
  expect(snapshot).toEqual(['hunted', 'third', 0, true]);
  await expect(page.getByTestId('pause-travel')).toBeHidden();
  await page.evaluate(() => {
    const game = window.__GRIPTAPE__!;
    game.resume();
    game.advance(20);
  });
  await expect(page.getByRole('heading', { name: 'Caught' })).toBeVisible();
  await expect(page.getByTestId('screen-pause')).toContainText('1 agent repelled');
  await expect(page.getByTestId('btn-resume')).toBeHidden();
  await page.getByTestId('btn-restart').click();
  await expect(hud).toContainText('PULSE READY');
  await page.evaluate(() => {
    const game = window.__GRIPTAPE__!;
    game.pulseAction('placeMarker');
    game.advance(0.1);
    game.pulseAction('replay');
    game.advance(0.1);
  });
  await expect(page.locator('.hunt-item').filter({ hasText: 'Double-barrel shotgun' })).toContainText('×1');
  await expect(page.locator('.hunt-item').filter({ hasText: 'Molotov cocktail' })).toContainText('×1');
  await page.evaluate(() => window.__GRIPTAPE__!.pause());
  await page.getByTestId('btn-title').click();
  await expect(hud).toHaveCount(0);
  await page.getByTestId('btn-free-skate').click();
  const state = await page.evaluate(() => window.__GRIPTAPE__!.getState());
  expect(state.mode).toBe('free');
  expect(state.cameraView).toBe('first');
  expect([...state.errors, ...errors]).toEqual([]);
});
