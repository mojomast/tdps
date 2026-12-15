import { expect, test } from '@playwright/test';

test('Operation: short clicks damage enemies, show feedback, and only one soundtrack runs', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.waitForFunction(() => window.__GRIPTAPE__?.ready);
  await page.evaluate(() => window.__GRIPTAPE__!.startOperationMode('sandbox'));
  await page.waitForFunction(() => (window as any).__GT_DEBUG__.operation.opAudio.getDebugState().musicPlaying);
  const proof = await page.evaluate(async () => {
    const game = window.__GRIPTAPE__!;
    const { operation: op, controller, camera } = (window as any).__GT_DEBUG__;
    const p = controller.getState().position;
    op.enemies.clear();
    const enemy = op.enemies.spawnEnemy('goon', { x: p.x + 5, y: p.y, z: p.z });
    // Look sideways relative to the board. Deliver both edges before the next tick.
    camera.lookAt(p.x + 5, p.y + 0.9, p.z);
    const canvas = document.getElementById('game-canvas')!;
    for (const type of ['mousedown', 'mouseup']) {
      canvas.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true }));
    }
    game.advance(0.08);
    const after = op.enemies.getSnapshots().find((e: any) => e.id === enemy.id);
    // Capture transient feedback on the next render, before Playwright's polling delay.
    await new Promise(requestAnimationFrame);
    return {
      hit: document.querySelector('.ok-hud__crosshair')?.getAttribute('data-hit'),
      particles: op.ctx.scene.getObjectByName('combat:gore').count,
      before: enemy.health, after: after?.health ?? 0,
      shots: op.combat.getState().shotsFired, damage: op.combat.getState().damageDealt,
      base: op.ctx.audio.musicEngine.isPlaying(), mission: op.opAudio.getDebugState().musicPlaying,
    };
  });
  expect(proof).toMatchObject({ shots: 1, base: false, mission: true });
  expect(proof.damage).toBeGreaterThan(0);
  expect(proof.after).toBeLessThan(proof.before);
  expect(proof.hit, JSON.stringify(proof)).toMatch(/−\d+|KO!/);
  expect(proof.particles).toBeGreaterThan(0);
  await page.evaluate(() => window.__GRIPTAPE__!.pause());
  await page.waitForFunction(() => !(window as any).__GT_DEBUG__.operation.opAudio.getDebugState().musicPlaying);
  await page.evaluate(() => window.__GRIPTAPE__!.resume());
  await page.waitForFunction(() => (window as any).__GT_DEBUG__.operation.opAudio.getDebugState().musicPlaying);
  const restored = await page.evaluate(() => {
    const op = (window as any).__GT_DEBUG__.operation;
    const overlap = op.ctx.audio.musicEngine.isPlaying();
    op.ctx.startFreeSkate();
    return [overlap, op.ctx.audio.musicEngine.isPlaying(), op.opAudio.getDebugState().musicPlaying];
  });
  expect(restored).toEqual([false, true, false]);
  expect(errors).toEqual([]);
});
