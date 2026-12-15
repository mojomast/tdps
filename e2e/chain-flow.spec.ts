import { test, expect, type Page } from '@playwright/test';

type Api = NonNullable<Window['__GRIPTAPE__']>;

async function boot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(
    () => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready),
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(900);
  await page.locator('[data-testid="btn-free-skate"]').click();
  await page.waitForFunction(
    () => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing',
    null,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(300);
}

test('chain flow: same-tick pop+flip, queued double flip, buffered land-into-manual, ground F snap', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await boot(page);

  // --- 1. Same-tick release-jump + kickflip starts the flip on the first air tick ---
  const popFlip = await page.evaluate(() => {
    const w = window as unknown as { __GRIPTAPE__: Api; __GT_DEBUG__: any };
    const g = w.__GRIPTAPE__;
    const d = w.__GT_DEBUG__;
    const p = () => d.controller.getState();
    g.clearVirtual();
    g.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
    g.advance(0.08);
    g.setVirtualAction('push', true); g.advance(1.2); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.42);
    // Release and press the flip in the same input sample.
    g.setVirtualAction('jump', false); g.pulseAction('kickflip'); g.advance(1 / 120);
    const modeAfterPop = p().mode;
    g.advance(0.05);
    const active = d.controller.getBoard().activeTrickId;
    g.advance(2.0);
    return {
      modeAfterPop,
      active,
      grounded: p().grounded,
      mode: p().mode,
      feed: g.getState().hud.trickFeed.map((t: any) => t.name),
    };
  });
  console.log('CHAIN POP+FLIP', JSON.stringify(popFlip));
  expect(popFlip.modeAfterPop).toBe('air');
  expect(popFlip.active).toBe('kickflip');
  expect(popFlip.mode).toBe('ground');
  expect(popFlip.feed.some((n: string) => /kickflip/i.test(n))).toBe(true);

  // --- 2. Two flips queued in one full-charge ollie ---
  const doubleFlip = await page.evaluate(() => {
    const w = window as unknown as { __GRIPTAPE__: Api; __GT_DEBUG__: any };
    const g = w.__GRIPTAPE__;
    const d = w.__GT_DEBUG__;
    const p = () => d.controller.getState();
    g.clearVirtual();
    g.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
    g.advance(0.08);
    g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false);
    g.advance(1 / 120);
    g.pulseAction('kickflip'); g.advance(1 / 120);
    g.pulseAction('heelflip'); // queued while kickflip is active
    let midActive: string | null = null;
    let midTrick: string | null = null;
    for (let i = 0; i < 200 && p().mode === 'air'; i++) {
      g.advance(1 / 120);
      if (!midActive && d.controller.getBoard().activeTrickId === 'heelflip') midActive = 'heelflip';
      if (!midTrick && g.getState().hud.comboEntries.some((e: any) => /heelflip/i.test(e.name))) midTrick = 'heelflip';
    }
    const landed = {
      mode: p().mode,
      grounded: p().grounded,
      feed: g.getState().hud.trickFeed.map((t: any) => t.name),
      combo: g.getState().hud.comboEntries.map((e: any) => e.name),
      comboScore: g.getState().hud.comboScore,
    };
    g.setVirtualAction('brake', true); g.advance(1.7); g.setVirtualAction('brake', false);
    const banked = g.getState().score;
    return { midActive, midTrick, landed, banked, bail: g.getState().errors };
  });
  console.log('CHAIN DOUBLE FLIP', JSON.stringify(doubleFlip));
  expect(doubleFlip.midActive).toBe('heelflip');
  expect(doubleFlip.midTrick).toBe('heelflip');
  expect(doubleFlip.landed.mode).toBe('ground');
  expect(doubleFlip.landed.grounded).toBe(true);
  expect(doubleFlip.landed.combo.filter((n: string) => /kickflip/i.test(n)).length).toBeGreaterThanOrEqual(1);
  expect(doubleFlip.landed.combo.filter((n: string) => /heelflip/i.test(n)).length).toBeGreaterThanOrEqual(1);
  expect(doubleFlip.landed.comboScore).toBeGreaterThan(200);
  expect(doubleFlip.banked.tricksLanded).toBeGreaterThanOrEqual(2);
  expect(doubleFlip.banked.totalScore).toBeGreaterThan(250);

  // --- 3. Buffered manual: press manual before touchdown -> lands into manual combo ---
  const manualChain = await page.evaluate(() => {
    const w = window as unknown as { __GRIPTAPE__: Api; __GT_DEBUG__: any };
    const g = w.__GRIPTAPE__;
    const d = w.__GT_DEBUG__;
    const p = () => d.controller.getState();
    g.clearVirtual();
    g.teleportPose({ position: { x: -38, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
    g.advance(0.08);
    g.setVirtualAction('push', true); g.advance(1.5); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false);
    g.advance(1 / 120);
    g.pulseAction('kickflip');
    g.advance(0.33); // kickflip completes (~0.30 s)
    g.advance(0.17); // ~0.50 s airborne, under 0.2 s before touchdown
    g.setVirtualAction('manual', true); // buffered manual press before landing
    let manualSeen = false;
    for (let i = 0; i < 80; i++) {
      g.advance(1 / 120);
      if (p().mode === 'manual') { manualSeen = true; break; }
    }
    const entries = g.getState().hud.comboEntries.map((e: any) => e.name);
    const comboScore = g.getState().hud.comboScore;
    // Balance through the manual briefly so it is a real held manual.
    for (let i = 0; i < 20 && p().mode === 'manual'; i++) {
      const b = d.controller.getState().balance;
      g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * b)), 0, 0);
      g.advance(1 / 120);
    }
    g.setVirtualAxes(0, 0, 0);
    g.setVirtualAction('manual', false);
    g.advance(0.3);
    const after = p().mode;
    g.setVirtualAction('brake', true); g.advance(1.8); g.setVirtualAction('brake', false);
    const score = g.getState().score;
    return { manualSeen, entries, comboScore, after, totalScore: score.totalScore, tricksLanded: score.tricksLanded };
  });
  console.log('CHAIN MANUAL', JSON.stringify(manualChain));
  expect(manualChain.manualSeen).toBe(true);
  expect(manualChain.entries[0]).toMatch(/kickflip/i);
  expect(manualChain.entries.some((n: string) => /manual/i.test(n))).toBe(true);
  expect(manualChain.comboScore).toBeGreaterThan(150);
  expect(manualChain.totalScore).toBeGreaterThan(250);
  expect(manualChain.tricksLanded).toBeGreaterThanOrEqual(2);

  // --- 4. Ground F snap onto North rail without an ollie ---
  const groundSnap = await page.evaluate(() => {
    const w = window as unknown as { __GRIPTAPE__: Api; __GT_DEBUG__: any };
    const g = w.__GRIPTAPE__;
    const d = w.__GT_DEBUG__;
    const p = () => d.controller.getState();
    g.clearVirtual();
    g.teleportPose({ position: { x: 11.4, y: 0, z: -30.25 }, yaw: -Math.PI / 2, districtId: 'plaza' });
    g.advance(0.08);
    g.setVirtualAction('push', true); g.advance(1.0); g.setVirtualAction('push', false);
    const beforeMode = p().mode;
    g.setVirtualAction('grind', true); g.pulseAction('grind'); g.advance(1 / 120);
    const mode = p().mode;
    const id = p().grindTargetId;
    g.setVirtualAction('grind', false);
    g.clearVirtual();
    return { beforeMode, mode, id };
  });
  console.log('CHAIN GROUND SNAP', JSON.stringify(groundSnap));
  expect(groundSnap.beforeMode).toBe('ground');
  expect(groundSnap.mode).toBe('grind');
  expect(groundSnap.id).toBeTruthy();

  console.log('CHAIN ERRORS', JSON.stringify(errors));
  expect(errors).toEqual([]);
});

test('ARC-inspired physics: skater scatters dynamic props and bails with active-ragdoll tumble', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await boot(page);

  const result = await page.evaluate(async () => {
    const w = window as unknown as { __GRIPTAPE__: Api; __GT_DEBUG__: any };
    const g = w.__GRIPTAPE__;
    const d = w.__GT_DEBUG__;
    const p = () => d.controller.getState();
    const propsBefore = d.dynamicProps.getSnapshots();
    g.clearVirtual();
    // Plaza spawn-side can cluster at (3.2..3.9, 21.7..23.2): push straight through it.
    g.teleportPose({ position: { x: 3.35, y: 0, z: 25.6 }, yaw: 0, districtId: 'plaza' });
    g.advance(0.1);
    g.setVirtualAction('push', true);
    g.advance(1.9);
    g.setVirtualAction('push', false);
    g.advance(0.4);
    const propsAfterHit = d.dynamicProps.getSnapshots();
    let moved = 0;
    let awake = 0;
    let maxSpeed = 0;
    for (let i = 0; i < propsBefore.length; i++) {
      const b = propsBefore[i];
      const a = propsAfterHit[i];
      const dist = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);
      if (dist > 0.35) moved++;
      if (a.awake) awake++;
      maxSpeed = Math.max(maxSpeed, Math.hypot(a.velocity.x, a.velocity.y, a.velocity.z));
    }
    const propCount = propsBefore.length;
    const propMeshes = d.dynamicProps.group.children.map((c: any) => ({ name: c.name, count: c.count }));

    // Now wipe out on a too-late 360 flip in the open connector and sample the active ragdoll.
    g.clearVirtual();
    g.teleportPose({ position: { x: -42, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
    g.advance(0.1);
    g.setVirtualAction('push', true); g.advance(1.6); g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false);
    g.advance(0.52);
    g.pulseAction('kickflip'); g.advance(1 / 120); g.pulseAction('shoveit');
    let bailed = false;
    for (let i = 0; i < 80; i++) {
      g.advance(1 / 120);
      if (p().mode === 'bail') { bailed = true; break; }
    }
    // Let a couple of render frames advance the visual ragdoll solver while bailing.
    await new Promise((r) => setTimeout(r, 180));
    const ragMid = d.rig.getRagdollDebug();
    const railRig = d.rig.getDebugState();
    g.advance(1.4);
    await new Promise((r) => setTimeout(r, 350));
    const ragAfter = d.rig.getRagdollDebug();
    const modeAfter = p().mode;
    return {
      propCount,
      propMeshes,
      moved,
      awake,
      maxSpeed,
      bailed,
      ragMid,
      ragAfter,
      bailPoseMid: railRig.pose.bail,
      modeAfter,
    };
  });
  console.log('ARC PHYSICS', JSON.stringify(result));
  expect(result.propCount).toBeGreaterThanOrEqual(24);
  expect(result.propMeshes.length).toBe(3);
  expect(result.moved).toBeGreaterThanOrEqual(1);
  expect(result.maxSpeed).toBeGreaterThan(0.2);
  expect(result.bailed).toBe(true);
  expect(result.ragMid.active).toBe(true);
  expect(Math.abs(result.ragMid.roll) + Math.abs(result.ragMid.pitch)).toBeGreaterThan(0.08);
  for (const v of Object.values(result.ragMid)) {
    if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  }
  expect(result.modeAfter).toBe('ground');
  console.log('ARC ERRORS', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
