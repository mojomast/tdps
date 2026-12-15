import { expect, test } from '@playwright/test';

test('Operation pickups equip for one run, follow camera cuts, and leave the saved selection intact', async ({ page }) => {
  test.setTimeout(200_000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto('/');
  await page.waitForFunction(() => window.__GRIPTAPE__?.ready);
  const first = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const { operation: op, scene } = (window as any).__GT_DEBUG__;
    g.startOperationMode('last-board-standing');
    g.setCameraView('third');
    const cards = scene.children.filter((o: any) => o.name.startsWith('run-drop:'));
    const ids = cards.map((o: any) => o.name.slice(9));
    const save = op.loadoutState.activeWeaponId;
    const card = cards.find((o: any) => !op.unlockedWeaponIds().includes(o.name.slice(9))) ?? cards[0];
    if (!card) throw new Error('no weapon cards at spawn');
    g.teleportPose({ position: { ...card.position }, yaw: 0 });
    g.advance(0.05);
    return { ids, save, pickup: card.name.slice(9), equipped: op.combat.getHudState().weaponId, visible: card.visible };
  });
  expect(new Set(first.ids).size).toBe(3);
  expect(first.equipped).toBe(first.pickup);
  expect(first.visible).toBe(false);
  await page.waitForFunction(() => {
    const { scene } = (window as any).__GT_DEBUG__;
    const mount = scene.getObjectByName('operationCarry');
    return mount.visible && mount.children.length === 1;
  });
  await page.evaluate(() => window.__GRIPTAPE__!.setCameraView('first'));
  await page.waitForFunction(() => {
    const { scene, operation } = (window as any).__GT_DEBUG__;
    return !scene.getObjectByName('operationCarry').visible && operation.viewmodel.group.visible;
  });
  const after = await page.evaluate(() => {
    const g = window.__GRIPTAPE__!;
    const { operation: op, scene } = (window as any).__GT_DEBUG__;
    const count = () => scene.children.filter((o: any) => o.name.startsWith('run-drop:')).length;
    g.startOperationMode('last-board-standing');
    const equipped = op.combat.getHudState().weaponId;
    const collected = op.collected.size;
    const cards = count();
    g.startOperationMission('ch1-m1');
    const campaign = count();
    g.startOperationMode('freedom-run');
    const downhill = count();
    op.ctx.startFreeSkate();
    return { equipped, collected, cards, campaign, downhill, free: count() };
  });
  expect(after).toMatchObject({ equipped: first.save, collected: 0, cards: 3, campaign: 3, free: 0 });
  expect(after.downhill).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
