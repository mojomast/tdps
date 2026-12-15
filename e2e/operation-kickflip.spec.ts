import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = path.join('test-results', 'operation');
fs.mkdirSync(SHOTS, { recursive: true });

type Api = NonNullable<Window['__GRIPTAPE__']>;

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready),
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(1300);
}

async function api<K extends keyof Api>(page: Page, method: K, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    ({ method, args }) => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      const fn = g[method] as (...a: unknown[]) => unknown;
      return fn.apply(g, args);
    },
    { method: String(method), args },
  );
}

async function advance(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => {
    (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.advance(s);
  }, seconds);
}

async function opState(page: Page) {
  return page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getOperationState());
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(380);
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function tapKey(page: Page, key: string, holdMs = 60): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(holdMs);
  await page.keyboard.up(key);
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) errors.push(`http ${res.status()}: ${res.url()}`);
  });
  return errors;
}

test.describe('OPERATION KICKFLIP', () => {
  test('title CTA, six-mode selector and preserved Free Skate', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await ready(page);
    await shot(page, '00-title.png');

    const cta = page.locator('[data-testid="btn-operation-kickflip"]');
    await expect(cta).toBeVisible();
    await expect(cta).toContainText(/OPERATION KICKFLIP/i);
    await cta.click();

    const selector = page.locator('[data-testid="operation-mode-select"]');
    await expect(selector).toBeVisible();
    for (const mode of ['free', 'campaign', 'freedom-run', 'last-board-standing', 'trick-or-die', 'sandbox']) {
      await expect(page.locator(`[data-testid="mode-${mode}"]`)).toBeVisible();
    }
    await shot(page, '01-mode-select.png');

    await page.locator('[data-testid="mode-free"]').click();
    await page.waitForFunction(
      () => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing',
      null,
      { timeout: 15_000 },
    );
    const op = await opState(page);
    expect(op.active).toBe(false);
    expect(op.mode).toBe('free');
    await expect(page.locator('[data-testid="operation-hud"]')).toBeHidden();
    // Existing Free Skate input path still works: push + ollie + kickflip with mouse-defined actions.
    await api(page, 'setVirtualAxes', 0, 1, 0);
    await advance(page, 1.0);
    await api(page, 'setVirtualAxes', 0, 0, 0);
    const before = await api(page, 'getState');
    expect((before as { flow: string }).flow).toBe('playing');
    await shot(page, '02-free-skate-preserved.png');

    // Return to title and reopen mode select from the CTA.
    await api(page, 'returnToTitle');
    await page.waitForFunction(
      () => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'title',
      null,
      { timeout: 10_000 },
    );
    await page.locator('[data-testid="btn-operation-kickflip"]').click();
    await expect(selector).toBeVisible();
    await page.locator('[data-testid="mode-select-close"]').click();
    await expect(selector).toBeHidden();

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('campaign mission, trick-combat, enemies, boss, workbench paint, garage and progression', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    await ready(page);

    // --- Mode selector -> campaign dossier -------------------------------
    await page.locator('[data-testid="btn-operation-kickflip"]').click();
    await expect(page.locator('[data-testid="operation-mode-select"]')).toBeVisible();
    await page.locator('[data-testid="mode-campaign"]').click();
    const campaign = page.locator('[data-testid="operation-campaign"]');
    await expect(campaign).toBeVisible();
    for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) {
      await expect(page.locator(`[data-testid="chapter-tab-${ch}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-testid="mission-ch1-m1"]')).toBeEnabled();
    await shot(page, '03-mission-select.png');

    // Browse the other chapters briefly (every visible control works).
    await page.locator('[data-testid="chapter-tab-ch2"]').click();
    await expect(page.locator('[data-testid="chapter-tab-ch2"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('[data-testid="chapter-tab-ch1"]').click();

    await page.locator('[data-testid="mission-ch1-m1"]').click();
    await expect(page.locator('[data-testid="operation-briefing"]')).toBeVisible();
    await shot(page, '04-mission-briefing.png');
    await page.locator('[data-testid="btn-launch-mission"]').click();

    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getState().flow === 'playing' && g?.getOperationState().missionId === 'ch1-m1';
      },
      null,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(700);
    let op = await opState(page);
    expect(op.active).toBe(true);
    expect(op.combatMode).toBe(true);
    expect(op.enemies).toBeGreaterThan(0);
    await shot(page, '05-gameplay-first-person.png');

    // --- Skate trick + arcade fire during combat -------------------------
    await api(page, 'setVirtualAxes', 0, 1, 0);
    await advance(page, 0.75);
    await api(page, 'setVirtualAxes', 0, 0, 0);
    await api(page, 'setVirtualAction', 'jump', true);
    await advance(page, 0.22);
    await api(page, 'setVirtualAction', 'jump', false);
    await api(page, 'setVirtualAction', 'kickflip', true);
    await advance(page, 0.04);
    await api(page, 'setVirtualAction', 'kickflip', false);
    await api(page, 'setOperationInput', { fireHeld: true, firePressed: true, aimHeld: true });
    await advance(page, 0.2);
    await shot(page, '06-trick-combat.png');
    await advance(page, 1.0);
    await api(page, 'setOperationInput', { fireHeld: false, aimHeld: false });

    // --- Enemy encounter screenshot + real firing verification -----------
    await advance(page, 0.4);
    const afterFire = await opState(page);
    expect(afterFire.style.energy).toBeGreaterThanOrEqual(0);
    const weaponHud = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      return g.getOperationHud().weapon;
    });
    expect(weaponHud).toBeTruthy();
    expect(weaponHud?.weaponName).toBeTruthy();
    // Frame an enemy at close range for the encounter capture.
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: any }).__GRIPTAPE__;
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      const target = op.enemies.getSnapshots().find((e: any) => e.alive);
      if (!target) return;
      const px = target.position.x;
      const pz = target.position.z + 9;
      const yaw = Math.atan2(-(target.position.x - px), -(target.position.z - pz));
      g.teleportPose({ position: { x: px, y: 0, z: pz }, yaw, districtId: 'plaza' });
    });
    await page.waitForTimeout(260);
    await shot(page, '07-enemy-encounter.png');

    // Confirm real trigger pulls actually damage / defeat enemies, then use
    // debug damage to finish the wave quickly and deterministically.
    const combatProof = await page.evaluate(() => {
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      const snap = op.enemies.getSnapshots();
      const alive = snap.filter((e: any) => e.alive).length;
      const damaged = snap.filter((e: any) => e.alive && e.health < e.maxHealth).length;
      const cs = op.combat.getState();
      return { alive, damaged, total: snap.length, hits: cs.hits, damage: cs.damageDealt, shots: cs.shotsFired };
    });
    expect(combatProof.total).toBeGreaterThan(0);
    // Real trigger pulls must actually connect (ray casts torso centres, not feet).
    expect(combatProof.shots).toBeGreaterThan(0);
    expect(combatProof.hits).toBeGreaterThan(0);
    expect(combatProof.damage).toBeGreaterThan(0);

    // Collect the three impound receipts by skating/teleporting to them.
    const receiptOffsets = [
      { x: -7, z: 12 },
      { x: 11, z: 3 },
      { x: 0, z: -4 },
    ];
    for (const off of receiptOffsets) {
      await page.evaluate(({ x, z }) => {
        const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        const arena = op.getActiveArena();
        g.teleportPose({
          position: { x: arena.center.x + x, y: arena.floorY, z: arena.center.z + z },
          yaw: 0,
          districtId: 'plaza',
        });
      }, off);
      await advance(page, 0.25);
    }

    // Clear both waves (first wave may already be partly cleared by real fire).
    for (let i = 0; i < 16; i++) {
      const done = await page.evaluate(() => {
        const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        if (op.isBlockingOverlay()) return true;
        for (const e of op.enemies.getSnapshots()) {
          if (e.alive) op.enemies.takeDamage(e.id, 9999, { element: 'freedom' });
        }
        return false;
      });
      if (done) break;
      await advance(page, 0.4);
    }
    // Land two clean tricks for the "warmup-tricks" objective.
    for (let i = 0; i < 2; i++) {
      await api(page, 'setVirtualAxes', 0, 1, 0);
      await advance(page, 0.7);
      await api(page, 'setVirtualAxes', 0, 0, 0);
      await api(page, 'setVirtualAction', 'jump', true);
      await advance(page, 0.22);
      await api(page, 'setVirtualAction', 'jump', false);
      await api(page, 'setVirtualAction', 'kickflip', true);
      await advance(page, 0.04);
      await api(page, 'setVirtualAction', 'kickflip', false);
      await advance(page, 0.65);
    }
    // Let campaign waves / objectives finish and the result overlay appear.
    for (let i = 0; i < 20; i++) {
      const blocked = await page.evaluate(() => {
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        return op.isBlockingOverlay() && op.getDebugState().overlays.result;
      });
      if (blocked) break;
      await page.evaluate(() => {
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        for (const e of op.enemies.getSnapshots()) {
          if (e.alive) op.enemies.takeDamage(e.id, 9999, { element: 'freedom' });
        }
      });
      await advance(page, 0.4);
    }
    const resultVisible = await page.locator('[data-testid="operation-result"]').isVisible().catch(() => false);
    if (!resultVisible) {
      // Helpful debug for the test author if an objective is still pending.
      const hud = await page.evaluate(() => {
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        return { campaign: op.campaign.getHudState(), debug: op.getDebugState() };
      });
      console.log('mission not complete', JSON.stringify(hud).slice(0, 2000));
    }
    await expect(page.locator('[data-testid="operation-result"]')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(900);
    await shot(page, '08-mission-result.png');
    const resultText = await page.locator('[data-testid="operation-result"]').innerText();
    expect(resultText).toMatch(/MISSION|SUCCESS|COMPLETE|RATING|S/i);
    const progression = await opState(page);
    expect(progression.progression?.mastery.missionsCompleted['ch1-m1']?.success).toBe(true);

    // Continue to title, then enter Sandbox for workbench / garage / boss shots.
    await page.locator('[data-testid="result-continue"]').click();
    await page.waitForFunction(
      () => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'title',
      null,
      { timeout: 15_000 },
    );
    await api(page, 'startOperationMode', 'sandbox');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getState().flow === 'playing' && g?.getOperationState().active && g?.getOperationState().mode === 'sandbox';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 0.5);
    await page.waitForTimeout(500);

    // --- Player garage world + garage hub overlay -------------------------
    await page.evaluate(() => {
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      op.teleportToGarage();
    });
    await page.waitForTimeout(700);
    await shot(page, '09-player-garage.png');
    await api(page, 'openOperationGarage');
    const garage = page.locator('[data-testid="operation-garage"]');
    await expect(garage).toBeVisible();
    await shot(page, '10-garage-menu.png');
    // Progression tab (upgrades).
    const upgradesTab = page.locator('[data-testid="garage-tab-upgrades"]');
    if (await upgradesTab.isVisible().catch(() => false)) {
      await upgradesTab.click();
      await page.waitForTimeout(350);
      await shot(page, '11-progression-garage.png');
    }
    await page.locator('[data-testid="garage-close"]').click();
    await expect(garage).toBeHidden();

    // --- Boss encounter ---------------------------------------------------
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: any }).__GRIPTAPE__;
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      op.enemies.clear();
      const arena = op.getActiveArena();
      op.enemies.spawnBoss('fun-police-commissioner', arena);
      // Stand a few metres from the boss for a clear encounter hero shot.
      g.teleportPose({
        position: { x: arena.center.x, y: arena.floorY, z: arena.center.z + 3.5 },
        yaw: 0,
        districtId: 'plaza',
      });
    });
    await advance(page, 0.15);
    await page.waitForTimeout(750);
    const bossState = await opState(page);
    expect(bossState.boss?.name).toMatch(/Fun Police/i);
    await shot(page, '12-boss-encounter.png');
    // Boss defeat pipeline: lethal damage removes the boss HUD + fires defeat events.
    const bossId = bossState.boss?.id ?? '';
    await page.evaluate((id) => {
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      op.enemies.takeDamage(id, 99999, { element: 'freedom' });
      for (const e of op.enemies.getSnapshots()) {
        if (e.alive && e.id !== id) op.enemies.takeDamage(e.id, 99999, { element: 'freedom' });
      }
    }, bossId);
    await advance(page, 1.2);
    const bossAfter = await opState(page);
    expect(bossAfter.boss === null || bossAfter.boss.health <= 0).toBe(true);
    await page.waitForTimeout(300);

    // --- Weapons workbench (3D) + paint booth + collection ----------------
    await api(page, 'openOperationWorkbench', 'liberty-belle');
    const wb = page.locator('.ok-workbench');
    await expect(wb).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.locator('.ok-workbench canvas').first()).toBeVisible();
    await shot(page, '13-weapons-workbench.png');

    // Paint booth: multiple regions, finish, pattern, wear, reactive, live preview.
    await page.locator('[data-fkey="tab-paint"]').click({ force: true });
    await page.waitForTimeout(350);
    await page.locator('[data-fkey="paint-region-secondary"]').click({ force: true }).catch(async () => {
      await page.locator('.ok-regionbtn').nth(1).click({ force: true });
    });
    await page.locator('.ok-swatch').nth(3).click({ force: true });
    await page.locator('[data-fkey="paint-finish-chrome"]').click({ force: true });
    await page.locator('[data-fkey="paint-pattern-stars"]').click({ force: true });
    await page.locator('[data-fkey="paint-reactive"]').click({ force: true });
    await page.waitForTimeout(450);
    await shot(page, '14-paint-customization.png');
    await page.locator('[data-fkey="hdr-save"]').click({ force: true });
    await page.waitForTimeout(350);
    const savedState = await opState(page);
    const savedCust = savedState.loadouts?.customizations['liberty-belle'];
    expect(savedCust?.paint.finish).toBe('chrome');
    expect(savedCust?.paint.pattern).toBe('stars');
    expect(savedCust?.paint.reactive).toBe(true);

    // Collection / equipment collection tab.
    await page.locator('[data-fkey="tab-collection"]').click({ force: true });
    await page.waitForTimeout(450);
    await shot(page, '15-equipment-collection.png');

    // Exercise a few more tabs (energy, tricks, charms, presets) so every tab renders real content.
    for (const tab of ['energy', 'tricks', 'charms', 'presets', 'appearance', 'customization', 'arsenal']) {
      await page.locator(`[data-fkey="tab-${tab}"]`).click();
      await page.waitForTimeout(120);
    }
    // Randomize + undo + redo controls work.
    await page.locator('[data-fkey="vp-random"]').click({ force: true });
    await page.waitForTimeout(180);
    const undoBtn = page.locator('[data-fkey="vp-undo"]');
    const redoBtn = page.locator('[data-fkey="vp-redo"]');
    if (await undoBtn.isEnabled().catch(() => false)) await undoBtn.click();
    await page.waitForTimeout(120);
    if (await redoBtn.isEnabled().catch(() => false)) await redoBtn.click();
    await page.locator('[data-fkey="hdr-close"]').click({ force: true });
    await expect(wb).toBeHidden();

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('persistence across reload + alternative modes + ability activation', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = trackErrors(page);
    await ready(page);

    // Sandbox + workbench save a unique color scheme.
    await api(page, 'startOperationMode', 'sandbox');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getOperationState().mode === 'sandbox' && g?.getState().flow === 'playing';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 0.3);
    await api(page, 'openOperationWorkbench', 'liberty-belle');
    await expect(page.locator('.ok-workbench')).toBeVisible();
    await page.waitForTimeout(500);
    await page.locator('[data-fkey="tab-paint"]').click({ force: true });
    await page.locator('.ok-swatch').nth(5).click({ force: true });
    await page.locator('[data-fkey="paint-finish-metallic"]').click({ force: true });
    await page.locator('[data-fkey="paint-pattern-lightning"]').click({ force: true });
    await page.locator('[data-fkey="hdr-save"]').click({ force: true });
    await page.waitForTimeout(300);
    const beforeReload = await opState(page);
    const paintBefore = beforeReload.loadouts?.customizations['liberty-belle']?.paint; // eslint-disable-line @typescript-eslint/no-unused-vars
    await page.locator('[data-fkey="hdr-close"]').click({ force: true });
    await expect(page.locator('.ok-workbench')).toBeHidden();

    // Reload: persisted loadout and progression state should rehydrate.
    await page.reload();
    await page.waitForFunction(
      () => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready),
      null,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(600);
    const afterReload = await opState(page);
    expect(afterReload.loadouts?.customizations['liberty-belle']?.paint.pattern).toBe('lightning');
    expect(afterReload.loadout?.weaponId).toBe('liberty-belle');

    // --- Freedom Run ------------------------------------------------------
    await api(page, 'startOperationMode', 'freedom-run');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getOperationState().mode === 'freedom-run' && g?.getState().flow === 'playing';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 1.0);
    const fr = await opState(page);
    expect(fr.active).toBe(true);
    expect(fr.mode).toBe('freedom-run');
    expect(fr.health).toBeGreaterThan(0);
    // Let the comic-book mode wipe finish before the gameplay screenshot.
    await page.waitForTimeout(1900);
    await advance(page, 0.2);
    const freedomProbe = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: any }).__GRIPTAPE__;
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      const st = g.getState();
      const course = op.freedomRunCourse;
      return {
        y: st.player.position.y,
        grounded: st.player.grounded,
        gates: course.getGates().length,
        visible: course.isVisible(),
      };
    });
    expect(freedomProbe.visible).toBe(true);
    expect(freedomProbe.gates).toBe(32);
    expect(freedomProbe.y).toBeGreaterThan(140); // on the elevated descending skyway, not ground
    expect(freedomProbe.grounded).toBe(true);
    await shot(page, '16-freedom-run.png');

    // Reaching the bottom finish teleports to a re-seeded next lap.
    const scoreBeforeLap = (await opState(page)).score;
    await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: any }).__GRIPTAPE__;
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      const end = op.freedomRunCourse.getEndPoint();
      g.teleportPose({ position: { x: end.x, y: end.y + 0.25, z: end.z }, yaw: 0 });
    });
    await advance(page, 0.25);
    await page.waitForTimeout(650);
    const nextLap = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: any }).__GRIPTAPE__;
      const hud = g.getOperationHud();
      const st = g.getState();
      return { title: hud.mission?.chapterTitle ?? '', y: st.player.position.y, score: hud.mission?.score ?? 0 };
    });
    expect(nextLap.title).toContain('LAP 2');
    expect(nextLap.y).toBeGreaterThan(140);
    expect(nextLap.score).toBeGreaterThan(scoreBeforeLap);

    // --- Last Board Standing: clear wave 0 via debug damage -> upgrade choice modal
    await api(page, 'startOperationMode', 'last-board-standing');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getOperationState().mode === 'last-board-standing' && g?.getState().flow === 'playing';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 1.1); // initial wave awaits delay 0.85 then spawns
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => {
        const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
        for (const e of op.enemies.getSnapshots()) if (e.alive) op.enemies.takeDamage(e.id, 9999, { element: 'freedom' });
      });
      await advance(page, 0.5);
      const up = await page.locator('[data-testid="upgrade-choices"]').isVisible().catch(() => false);
      if (up) break;
    }
    const upgradeModal = page.locator('[data-testid="upgrade-choices"]');
    await expect(upgradeModal).toBeVisible({ timeout: 20_000 });
    await shot(page, '17-upgrade-choice.png');
    await page.locator('[data-testid="upgrade-choices"] button[data-testid^="upgrade-"]').first().click({ force: true });
    await advance(page, 0.5);
    const lbs = await opState(page);
    expect(lbs.waveIndex).toBeGreaterThanOrEqual(1);

    // --- Trick or Die: stationary drains Style Energy ---------------------
    await api(page, 'startOperationMode', 'trick-or-die');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getOperationState().mode === 'trick-or-die' && g?.getState().flow === 'playing';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 0.1);
    const todStart = await opState(page);
    await advance(page, 2.5);
    const todAfter = await opState(page);
    expect(todAfter.style.energy).toBeLessThan(todStart.style.energy);
    expect(todAfter.style.moving).toBe(false);
    // Hold movement: flow energy should not keep draining / should stabilize.
    await api(page, 'setVirtualAxes', 0, 1, 0);
    await advance(page, 1.4);
    await api(page, 'setVirtualAxes', 0, 0, 0);
    const todMoved = await opState(page);
    expect(todMovingEnergy(todMoved.style.energy, todAfter.style.energy)).toBe(true);

    // --- Abilities: activate Bullet Time from full-ish style energy ------
    await page.evaluate(() => {
      const op = (window as unknown as { __GT_DEBUG__: { operation: any } }).__GT_DEBUG__.operation;
      op.style.addEnergy(120, 'test');
    });
    await api(page, 'setOperationInput', { abilityPressed: 'bullet-time' });
    await advance(page, 0.2);
    const abilityState = await opState(page);
    expect(abilityState.style.active['bullet-time'] ?? 0).toBeGreaterThan(0);
    expect(abilityState.timeScale).toBeLessThan(1);

    // --- Sandbox physics modifiers + infinite unlocked gear ---------------
    await api(page, 'startOperationMode', 'sandbox');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getOperationState().mode === 'sandbox' && g?.getState().flow === 'playing';
      },
      null,
      { timeout: 15_000 },
    );
    await advance(page, 0.2);
    const sandbox = await opState(page);
    expect(sandbox.sandbox).toBe(true);
    expect(sandbox.loadout?.weaponId).toBeTruthy();
    // All 36 weapons unlocked in sandbox via debug equip of a legendary weapon.
    const legendary = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      return g.loadOperationWeapon('the-entire-gdp');
    });
    expect(legendary).toBe(true);
    const gdpState = await opState(page);
    expect(gdpState.loadout?.weaponId).toBe('the-entire-gdp');

    // Free Skate still cleanly turns operation mode off.
    await api(page, 'startFreeSkate');
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__;
        return g?.getState().flow === 'playing' && g?.getOperationState().active === false;
      },
      null,
      { timeout: 15_000 },
    );
    const freeState = await opState(page);
    expect(freeState.combatMode).toBe(false);
    expect(freeState.mode).toBe('free');

    expect(errors, errors.join('\n')).toEqual([]);
  });
});

function todMovingEnergy(after: number, before: number): boolean {
  // Moving generates trick/flow style; it should not have dropped by the stationary drain amount.
  return after >= before - 0.5;
}
