import { test, expect, type Page } from '@playwright/test';

type Api = NonNullable<Window['__GRIPTAPE__']>;

async function state(page: Page) {
  return page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState());
}

async function pad(
  page: Page,
  axes: [number, number, number, number],
  pressed: number[],
) {
  await page.evaluate(
    ({ axes, pressed }) => {
      const w = window as unknown as { __padSet: (a: number[], p: number[]) => void };
      w.__padSet(axes, pressed);
    },
    { axes, pressed },
  );
}

async function advance(page: Page, seconds: number) {
  await page.evaluate((s) => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.advance(s), seconds);
}

test('Xbox THPS gamepad: auto-push, carve/spin 360s, flips, manual flick, start pause', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  // Deterministic fake standard-mapping Xbox pad polled by InputManager.
  await page.addInitScript(() => {
    const padState = {
      axes: [0, 0, 0, 0],
      pressed: new Set<number>(),
    };
    (window as unknown as { __padSet: (a: number[], p: number[]) => void }).__padSet = (axes, pressed) => {
      padState.axes = axes.slice();
      padState.pressed = new Set(pressed);
    };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
          index: 0,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          axes: padState.axes.slice(),
          buttons: Array.from({ length: 17 }, (_, i) => {
            const p = padState.pressed.has(i);
            return { pressed: p, touched: p, value: p ? 1 : 0 };
          }),
        },
      ],
    });
  });

  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(1400);
  await page.evaluate(() => localStorage.removeItem('griptape:cameraView'));
  await page.locator('[data-testid="btn-free-skate"]').click();
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 20_000 });
  await page.waitForTimeout(400);

  // Teleport to a clean flat lane and latch the pad by nudging the left stick.
  await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
    g.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' });
  });
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.15);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 2.6);
  let s = await state(page);
  // Auto-push: no button held, skater rolls at THPS-style cruise speed.
  expect(s.player.speed).toBeGreaterThan(6);
  expect(s.player.position.x).toBeLessThan(-50);
  console.log('AUTOPUSH', JSON.stringify({ speed: s.player.speed, z: s.player.position.z }));

  // --- Carve a 360 on the ground with the left stick alone -----------------
  await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' }));
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.1);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 1.8);
  const yaw0 = (await state(page)).player.yaw;
  await pad(page, [-0.95, 0, 0, 0], []);
  await advance(page, 2.3);
  await pad(page, [0, 0, 0, 0], []);
  s = await state(page);
  const carveDelta = Math.abs(s.player.yaw - yaw0);
  const carveSpeed = s.player.speed;
  console.log('CARVE360', JSON.stringify({ carveDelta, carveSpeed, mode: s.player.mode }));
  expect(carveDelta).toBeGreaterThan(Math.PI * 1.6);
  expect(carveSpeed).toBeGreaterThan(3.5);

  // --- Powerslide 360 (LB + left stick) ------------------------------------
  await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' }));
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.1);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 2.0);
  const yawP0 = (await state(page)).player.yaw;
  await pad(page, [-0.95, 0, 0, 0], [4]);
  await advance(page, 1.7);
  s = await state(page);
  const slideYaw = Math.abs(s.player.yaw - yawP0);
  console.log('SLIDE360', JSON.stringify({ slideYaw, speed: s.player.speed, sliding: s.player.sliding }));
  expect(slideYaw).toBeGreaterThan(Math.PI * 1.55);
  expect(s.player.speed).toBeGreaterThan(2.8);
  await pad(page, [0, 0, 0, 0], []);

  // --- Air 360 with left stick spin + clean switch landing ------------------
  await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.teleportPose({ position: { x: -45, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' }));
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.1);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 2.0);
  // A held = crouch/charge; release = pop. Immediately hold LS left to spin.
  await pad(page, [0, 0, 0, 0], [0]);
  await advance(page, 0.62);
  await pad(page, [-0.95, 0, 0, 0], []);
  await advance(page, 0.9);
  s = await state(page);
  console.log('AIR360', JSON.stringify({ switch: s.player.switchStance, mode: s.player.mode, yaw: s.player.yaw, score: s.score.totalScore, feed: s.hud.trickFeed.map((t) => t.name) }));
  expect(s.hud.trickFeed.some((t) => /360/i.test(t.name))).toBe(true);
  // A full 360 lands regular (two 180s); 180 landings land switch.
  expect(s.player.switchStance).toBe(false);
  expect(s.player.mode).not.toBe('bail');

  // --- X button flips (neutral kickflip, Right heelflip) --------------------
  await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.teleportPose({ position: { x: -42, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' }));
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.1);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 2.0);
  await pad(page, [0, 0, 0, 0], [0]);
  await advance(page, 0.42);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 0.05);
  await pad(page, [0, 0, 0, 0], [2]); // X neutral = kickflip
  await advance(page, 0.06);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 0.7); // land
  await pad(page, [0, 0, 0, 0], [5]); // RB brake on the ground so we stop before the park gate
  await advance(page, 1.7); // > 1.35 s combo bank grace after touchdown
  await pad(page, [0, 0, 0, 0], []);
  s = await state(page);
  expect(s.hud.trickFeed.some((t) => t.name === 'Kickflip')).toBe(true);
  expect(s.score.totalScore).toBeGreaterThan(60);

  // --- THPS manual flick: LS Up then Down latches, A pops out ---------------
  await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.teleportPose({ position: { x: -38, y: 0, z: 0 }, yaw: Math.PI / 2, districtId: 'plaza' }));
  await pad(page, [0.25, 0, 0, 0], []);
  await advance(page, 0.1);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 1.8); // auto-roll up to manual speed
  await pad(page, [0, -0.9, 0, 0], []);
  await advance(page, 0.02);
  await pad(page, [0, 0.9, 0, 0], []);
  await advance(page, 0.12);
  s = await state(page);
  console.log('MANUAL', JSON.stringify({ mode: s.player.mode, kind: s.player.manualKind, speed: s.player.speed }));
  expect(s.player.mode).toBe('manual');
  expect(s.player.speed).toBeGreaterThan(5);
  await pad(page, [0, 0, 0, 0], []);
  await advance(page, 0.25);
  s = await state(page);
  expect(s.player.mode).toBe('manual'); // latched without holding
  await pad(page, [0, 0, 0, 0], [0]); // A pops out of manual
  await advance(page, 0.08);
  s = await state(page);
  expect(s.player.mode).toBe('air');

  // --- Start button pauses ---------------------------------------------------
  await advance(page, 1.2);
  await pad(page, [0, 0, 0, 0], [9]);
  await advance(page, 0.03);
  await pad(page, [0, 0, 0, 0], []);
  await page.waitForTimeout(300);
  s = await state(page);
  expect(s.flow).toBe('paused');

  console.log('PAD ERRORS:', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
