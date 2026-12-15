import { test, expect, type Page } from '@playwright/test';

/**
 * GRIPTAPE — gameplay QA: defect-watch tests.
 *
 * Each test states the behaviour a player reasonably expects. It measures the
 * real game, logs its numbers with the prefix "QA-FINDING", and calls
 * `test.fail(condition, ...)`:
 *   - while the defect is present the test is an EXPECTED failure (suite stays green);
 *   - once the build fixes the behaviour the test runs as a normal test and passes
 *     (a regression guard).
 *
 * Note: Playwright flags a `test.fail` test as "passed unexpectedly" if it
 * starts passing without the condition being recomputed — here the condition is
 * evaluated from the measured data on every run, so fixed builds simply pass.
 */

type Api = NonNullable<Window['__GRIPTAPE__']>;

async function boot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(450);
  await page.locator('[data-testid="btn-free-skate"]').click();
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15_000 });
  await page.waitForTimeout(250);
}

test.describe('QA findings — defect watch', () => {
  test('F-01 flat-ground 360 spin: holding Q/E through a full-charge ollie lands a clean 360', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const res = await page.evaluate(() => {
      const g = window.__GRIPTAPE__!;
      const c = () => (window as any).__GT_DEBUG__.controller;
      const run = (action: string) => {
        g.clearVirtual();
        g.teleportPose({ position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza' });
        g.advance(1 / 60);
        g.setVirtualAction('push', true); g.advance(1.8); g.setVirtualAction('push', false);
        // full-charge ollie (hold 0.62 s = max charge)
        g.setVirtualAction('jump', true); g.advance(0.62); g.setVirtualAction('jump', false); g.advance(1 / 120);
        g.setVirtualAction(action, true);
        let airT = 0, maxYaw = 0, landMode: string | null = null, landYaw = 0;
        for (let i = 0; i < 300; i++) {
          g.advance(1 / 120);
          const s = c().getState();
          if (s.mode === 'air') { airT += 1 / 120; maxYaw = Math.max(maxYaw, Math.abs(s.yaw)); }
          else { landMode = s.mode; landYaw = s.yaw; break; }
        }
        g.setVirtualAction(action, false);
        g.advance(0.1);
        const entries = g.getState().hud.comboEntries.map((e: any) => e.name);
        g.advance(1.6); g.clearVirtual();
        return { airT: +airT.toFixed(3), maxYawDeg: +((maxYaw * 180) / Math.PI).toFixed(1), landMode, landYawDeg: +((landYaw * 180) / Math.PI).toFixed(1), entries, tricksLanded: g.getState().score.tricksLanded, total: g.getState().score.totalScore };
      };
      return { q: run('rotateLeft'), e: run('rotateRight') };
    });
    console.log('QA-FINDING F-01', JSON.stringify(res));
    // A clean 360 needs the skater to rotate at least ~325 deg before landing (the remaining gap is closed by landing snap assist).
    const works = (r: any) =>
      r.maxYawDeg >= 325 && r.landMode === 'ground' && r.tricksLanded >= 1 &&
      Math.abs(Math.abs(r.landYawDeg) - 360) <= 12 && r.entries.some((n: string) => /360/.test(n));
    const fixed = works(res.q) && works(res.e);
    test.fail(!fixed, 'QA-F01: a full-charge flat ollie reaches only ~232 deg; holding Q/E lands at ~235 deg (outside +-35.5 deg tolerance) and bails, so 360/540 need an artificial 2 m+ drop.');
    for (const r of [res.q, res.e]) {
      expect(r.maxYawDeg, 'max spin available in a flat full-charge ollie').toBeGreaterThanOrEqual(325);
      expect(r.landMode, 'holding Q/E through the jump should land clean').toBe('ground');
      expect(Math.abs(r.landYawDeg), 'landed rotation').toBeGreaterThanOrEqual(348);
      expect(r.tricksLanded, 'a 360 rotation trick should be credited').toBeGreaterThanOrEqual(1);
      expect(r.entries.some((n: string) => /360/.test(n)), '360 rotation entry').toBe(true);
    }
  });

  test('F-02 grind & manual challenges show live progress while the trick is held', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const res = await page.evaluate(() => {
      const g = window.__GRIPTAPE__!;
      const c = () => (window as any).__GT_DEBUG__.controller;
      const gs = () => c().getGrindState();
      // --- grind: North Rail Ledger (target 2.5 s); lock on from the rail run-up and hold a balanced grind past 1.8 s.
      g.clearVirtual();
      const started = g.startChallenge('plaza-promenade-rail-ledger');
      g.advance(0.1);
      g.setVirtualAction('push', true);
      let popped = false, jh = 0, fP = false, lock = false, mid: any = null, t = 0, doneAt: number | null = null;
      for (let i = 0; i < 1200; i++) {
        const cs = c().getState();
        if (!popped && cs.position.x >= 13.4) { g.setVirtualAction('jump', true); popped = true; }
        if (popped && jh >= 0 && cs.mode !== 'grind') { jh += 1 / 120; if (jh >= 0.2) { g.setVirtualAction('jump', false); jh = -1; } }
        if (!fP && cs.position.x >= 14.2) { g.setVirtualAction('grind', true); g.pulseAction('grind'); fP = true; }
        if (cs.mode === 'grind') {
          if (!lock) { lock = true; g.setVirtualAction('grind', false); g.setVirtualAction('push', false); }
          const st = gs();
          g.setVirtualAxes(Math.max(-1, Math.min(1, -2.2 * st.balance)), 0, 0);
          if (!mid && st.duration >= 1.8) {
            const s = g.getState();
            mid = { elapsedInGrind: +st.duration.toFixed(2), target: s.hud.challenge?.target, hudProgress: s.hud.challenge?.progress, comboScore: s.hud.comboScore };
          }
          if (st.duration >= 2.62) g.pulseAction('jump');
        } else g.setVirtualAxes(0, 0, 0);
        g.advance(1 / 120); t += 1 / 120;
        if (g.getState().activeChallengeId === null) { doneAt = +t.toFixed(2); break; }
        if (t > 12) break;
      }
      g.clearVirtual();
      g.advance(1.8);

      // --- manual: Tidewater Balance Test (target 2.5 s); balanced manual sampled at 1.8 s.
      g.clearVirtual();
      g.startChallenge('park-tidewater-balance'); g.advance(1 / 60);
      g.setVirtualAction('push', true);
      for (let i = 0; i < 300; i++) { g.advance(1 / 120); if (c().getState().speed >= 6.2) break; }
      g.setVirtualAction('push', false);
      g.setVirtualAction('manual', true); g.advance(1 / 60);
      let held = 0, manualMid: any = null, manualDone = false;
      for (let i = 0; i < 900 && c().getState().mode === 'manual'; i++) {
        const s = c().getState();
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
        held += 1 / 120;
        if (held >= 2.68) g.setVirtualAction('manual', false);
        if (!manualMid && held >= 1.8) {
          const st = g.getState();
          manualMid = { elapsedInManual: +held.toFixed(2), target: st.hud.challenge?.target, hudProgress: st.hud.challenge?.progress };
        }
        g.advance(1 / 120);
        if (g.getState().activeChallengeId === null) { manualDone = true; break; }
      }
      g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false); g.clearVirtual();
      g.advance(1.2);
      return { grind: { started, locked: lock, mid, doneAt }, manual: { manualMid, manualDone } };
    });
    console.log('QA-FINDING F-02', JSON.stringify(res));
    const live = res.grind.mid.hudProgress > 1.0 && res.manual.manualMid.hudProgress > 1.0;
    test.fail(!live, 'QA-F02: for grind/manual duration challenges the challenge HUD progress stays at 0 until the grind/manual ends successfully; at 1.8 s of a 2.5 s target hud.challenge.progress is still 0.');
    expect(res.grind.mid.hudProgress, 'grind HUD progress at 1.8 s of a 2.5 s target').toBeGreaterThan(1.0);
    expect(res.manual.manualMid.hudProgress, 'manual HUD progress at 1.8 s of a 2.5 s target').toBeGreaterThan(1.0);
  });

  test('F-03 unlocking a new challenge notifies the player (not only the completion toast)', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const res = await page.evaluate(() => {
      const g = window.__GRIPTAPE__!;
      const c = () => (window as any).__GT_DEBUG__.controller;
      g.clearVirtual();
      const before = { xp: g.getState().hud.progression.xp, level: g.getState().hud.progression.level, funbox: g.getChallenges().find((x: any) => x.id === 'park-funbox-circuit')?.status };
      g.startChallenge('park-tidewater-balance'); g.advance(1 / 60);
      document.querySelectorAll('.gt-toast').forEach((e) => e.remove());
      g.setVirtualAction('push', true);
      for (let i = 0; i < 300; i++) { g.advance(1 / 120); if (c().getState().speed >= 6.2) break; }
      g.setVirtualAction('push', false);
      g.setVirtualAction('manual', true); g.advance(1 / 60);
      let held = 0;
      for (let i = 0; i < 900 && c().getState().mode === 'manual'; i++) {
        const s = c().getState();
        g.setVirtualAxes(Math.max(-1, Math.min(1, -2.4 * s.balance)), 0, 0);
        held += 1 / 120; if (held >= 2.68) g.setVirtualAction('manual', false);
        const prev = g.getState().activeChallengeId;
        g.advance(1 / 120);
        if (prev && g.getState().activeChallengeId === null) break;
      }
      g.setVirtualAxes(0, 0, 0); g.setVirtualAction('manual', false);
      const toasts = [...document.querySelectorAll('.gt-toast__text')].map((e: any) => (e.textContent || '').trim());
      const after = { xp: g.getState().hud.progression.xp, level: g.getState().hud.progression.level, funbox: g.getChallenges().find((x: any) => x.id === 'park-funbox-circuit')?.status };
      g.advance(1.5); g.clearVirtual();
      return { before, after, toasts };
    });
    console.log('QA-FINDING F-03', JSON.stringify(res));
    // The unlock really happened...
    expect(res.before.funbox).toBe('locked');
    expect(res.after.funbox).toBe('available');
    // ...so the player should have been told about it.
    const notified = res.toasts.some((t: string) => /unlock|new challenge|level up|reach(ed)? level/i.test(t));
    test.fail(!notified, 'QA-F03: completing Tidewater Balance Test unlocks Funbox Circuit (locked -> available), but the only toast is "Challenge complete — Tidewater Balance Test · +180 XP". No unlock/level-up notification exists.');
    expect(notified, `toasts: ${JSON.stringify(res.toasts)}`).toBe(true);
  });
});
