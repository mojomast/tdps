import { expect, test } from '@playwright/test';

test('Hunted: defend, pause, get caught, retry, and return to Free Skate', async ({ page }) => {
  test.setTimeout(240_000);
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
  await page.mouse.click(640, 360);
  await expect(page.locator('.hunt-item').filter({ hasText: 'Double-barrel shotgun' })).toContainText('×11');
  await page.waitForFunction(() => (window as any).__GT_DEBUG__.scene.children.some((child: any) =>
    child.getObjectByName('combat:gore')?.count > 0));
  await page.keyboard.press('p');
  await page.mouse.down({ button: 'right' });
  await expect(page.locator('.hunt-reticle.aiming')).toBeVisible();
  await expect(page.locator('.hunt-item').filter({ hasText: 'Molotov cocktail' })).toContainText('×6');
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.hunt-item').filter({ hasText: 'Molotov cocktail' })).toContainText('×5');
  await page.evaluate(() => window.__GRIPTAPE__!.pause());
  await page.getByTestId('btn-title').click();
  await expect(hud).toHaveCount(0);
  await page.getByTestId('btn-free-skate').click();
  const state = await page.evaluate(() => window.__GRIPTAPE__!.getState());
  expect(state.mode).toBe('free');
  expect(state.cameraView).toBe('first');
  expect([...state.errors, ...errors]).toEqual([]);
});
