import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = path.join('test-results', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

type Api = NonNullable<Window['__GRIPTAPE__']>;

async function state(page: Page) {
  return page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState());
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

async function waitFlow(page: Page, flow: string) {
  await page.waitForFunction(
    (f) => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === f,
    flow,
    { timeout: 20_000 },
  );
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(SHOTS, name) });
}

test.describe('GRIPTAPE smoke', () => {
  test('title → free skate → push, carve, ollie, kickflip, marker, replay, pause', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
    });

    await page.goto('/');
    await page.waitForFunction(
      () => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready),
      null,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(1500);
    await shot(page, '01-title.png');

    const initial = await state(page);
    expect(initial.flow).toBe('title');
    expect(initial.errors).toEqual([]);
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
    await expect(page.locator('[data-testid="btn-free-skate"]')).toBeVisible();

    await page.locator('[data-testid="btn-free-skate"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(700);
    await shot(page, '02-start.png');

    const start = await state(page);
    expect(start.flow).toBe('playing');
    expect(start.player.grounded).toBe(true);
    expect(start.districtId).toBe('plaza');

    // --- Push & coast ------------------------------------------------------
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.setVirtualAction('push', true);
      g.advance(3.0);
      g.setVirtualAction('push', false);
    });
    const pushed = await state(page);
    expect(pushed.player.speed).toBeGreaterThan(7);
    expect(pushed.player.position.z).toBeLessThan(start.player.position.z - 8);
    const savedZ = pushed.player.position.z;
    await shot(page, '03-cruise.png');
    const coasted = await state(page);
    expect(coasted.player.position.z).toBeLessThan(savedZ + 1);

    // --- Ollie + kickflip -------------------------------------------------
    // Move to the open connector avenue so the trick test isn't at the mercy of
    // whatever prop lies further along the blind roll-out from the plaza spawn.
    const flipping = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.teleportPose({ position: { x: -40, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
      g.setVirtualAction('push', true);
      g.advance(1.6);
      g.setVirtualAction('push', false);
      g.setVirtualAction('jump', true);
      g.advance(0.45);
      g.setVirtualAction('jump', false);
      g.advance(0.05);
      g.pulseAction('kickflip');
      g.advance(0.12);
      // Capture mid-trick in the same synchronous batch: real frames keep
      // coasting between evaluate calls and can finish the flip before returning.
      return g.getState();
    });
    expect(['air']).toContain(flipping.player.mode);
    expect(flipping.board.activeTrickId).toBe('kickflip');
    await shot(page, '04-kickflip.png');

    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      // Let the kickflip land and the combo bank, braking so we stop before the park gate.
      g.advance(0.55);
      g.setVirtualAction('brake', true);
      g.advance(1.55);
      g.setVirtualAction('brake', false);
    });
    const landed = await state(page);
    expect(landed.player.grounded).toBe(true);
    expect(landed.score.totalScore).toBeGreaterThan(100);
    expect(landed.score.tricksLanded).toBeGreaterThanOrEqual(1);
    expect(landed.hud.trickFeed.some((t) => t.name.toLowerCase().includes('kickflip'))).toBe(true);

    // --- Look down at the board ------------------------------------------
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.injectLook(0, 700);
      g.advance(0.08);
    });
    await page.waitForTimeout(500);
    await shot(page, '05-lookdown.png');
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.injectLook(0, -700);
      g.advance(0.08);
    });

    // --- Session marker ---------------------------------------------------
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.pulseAction('placeMarker');
      g.advance(0.05);
    });
    const placed = await state(page);
    expect(placed.markers).toBe(1);
    const markerPos = placed.player.position;
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.setVirtualAction('push', true);
      g.advance(1.2);
      g.setVirtualAction('push', false);
    });
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      g.pulseAction('returnMarker');
      g.advance(0.1);
    });
    const returned = await state(page);
    expect(Math.hypot(returned.player.position.x - markerPos.x, returned.player.position.z - markerPos.z)).toBeLessThan(1.5);
    expect(returned.hud.mode).toBeDefined();

    // --- Replay -----------------------------------------------------------
    const replayStarted = await api(page, 'startReplay');
    expect(replayStarted).toBe(true);
    await waitFlow(page, 'replay');
    await page.waitForTimeout(1000);
    await shot(page, '06-replay-follow.png');
    await api(page, 'replayCamera');
    await page.waitForTimeout(700);
    await shot(page, '07-replay-orbit.png');
    const replayState = await state(page);
    expect(replayState.replayActive).toBe(true);
    await api(page, 'exitReplay');
    await waitFlow(page, 'playing');

    // --- Pause / challenges via real keyboard (Tab) -----------------------
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await page.waitForTimeout(400);
    await shot(page, '08-challenges.png');
    const paused = await state(page);
    expect(paused.screen).toBe('challenges');
    expect(paused.activeChallengeId).toBeNull();
    await expect(page.locator('[data-testid="screen-challenges"]')).toBeVisible();

    // Resume via Escape (UI back).
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');

    // --- Pause via Escape, inspect pause menu -----------------------------
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="screen-pause"]')).toBeVisible();
    await shot(page, '09-pause.png');
    await page.locator('[data-testid="btn-resume"]').click();
    await waitFlow(page, 'playing');

    const finalState = await state(page);
    expect(finalState.errors).toEqual([]);
    console.log('SMOKE ERRORS:', JSON.stringify(errors));
    expect(errors).toEqual([]);
  });
});
