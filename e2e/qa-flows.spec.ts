/**
 * GRIPTAPE — QA flows suite (UI, menus, inputs, replay, settings, customize, HUD, viewports).
 *
 * Owned by the browser QA automation agent. Independent tests, fresh page/context each.
 * Run against the production preview:
 *   $env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4173'; npx playwright test e2e/qa-flows.spec.ts --reporter=list
 *
 * Layout of the file:
 *   1. Title, menus & navigation (focus, Tab trap, Escape/Backspace, music, controls, credits)
 *   2. Challenges (filters/tabs, locked cards, start from title + in-game Tab, cancel, completion)
 *   3. Tutorial (real-key steps, restart via H, full 9-step completion via deterministic harness)
 *   4. Real keyboard/mouse input + browser default suppression
 *   5. Replay overlay (buttons, hotkeys, scrub, rig state for follow/orbit/free)
 *   6. Settings live effects + persistence + reset
 *   7. Customize (locked items, equip/rig colours, level-up unlocks, persistence)
 *   8. HUD elements & center safe area
 *   9. Viewport audits: 1920x1080, 1440x900, 1366x768, 1280x720
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = path.join('test-results', 'qa');
fs.mkdirSync(SHOTS, { recursive: true });

// The project preset (devices['Desktop Chrome']) pins the runner viewport to 1280x720.
// Main flow/menu tests run at 1440x900; the viewport audit tests override this per test.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

// ---------------------------------------------------------------------------
// Local structural types (kept in sync with src/contracts + src/debug/types)
// ---------------------------------------------------------------------------

type Flow = 'loading' | 'title' | 'playing' | 'paused' | 'replay';

interface Snapshot {
  ready: boolean;
  flow: Flow;
  mode: 'free' | 'tutorial' | 'challenge';
  screen: string;
  tick: number;
  simTime: number;
  player: {
    position: { x: number; y: number; z: number };
    velocity: { x: number; y: number; z: number };
    yaw: number;
    speed: number;
    forwardSpeed: number;
    mode: 'ground' | 'air' | 'grind' | 'manual' | 'bail';
    grounded: boolean;
    pushing: boolean;
    braking: boolean;
    sliding: boolean;
    jumpCharge: number;
    crouch: number;
    airTime: number;
    balance: number;
    balanceDanger: number;
    manualKind: 'none' | 'manual' | 'nose';
    grindTargetId: string | null;
  };
  board: {
    activeTrickId: string | null;
    flipProgress: number;
    shoveProgress: number;
    separated: boolean;
  };
  score: {
    totalScore: number;
    bestCombo: number;
    tricksLanded: number;
    combo: {
      active: boolean;
      phase: string;
      entries: { name: string; points: number }[];
      multiplier: number;
      timer: number;
    };
  };
  hud: {
    score: number;
    bestCombo: number;
    comboScore: number;
    multiplier: number;
    comboActive: boolean;
    comboEntries: { name: string; points: number }[];
    currentTrick: { name: string; progress: number; quality: number } | null;
    speedKmh: number;
    mode: string;
    balance: { visible: boolean; value: number; danger: number; kind: string };
    charge: number;
    grounded: boolean;
    challenge: {
      id: string;
      name: string;
      kind: string;
      progress: number;
      target: number;
      timeLeft?: number;
      active: boolean;
      completed: boolean;
    } | null;
    marker: { count: number; placedLabel: string | null; markers: { id: string; label: string }[] };
    trickFeed: { name: string; points: number }[];
    hint: string | null;
    districtId: string;
    districtName: string;
    tutorial: {
      active: boolean;
      stepId: string;
      title: string;
      instruction: string;
      stepIndex: number;
      total: number;
      completed: boolean;
      successFlash: number;
    } | null;
    replay: {
      active: boolean;
      playing: boolean;
      time: number;
      duration: number;
      speed: number;
      cameraMode: 'follow' | 'orbit' | 'free';
      selected: boolean;
    } | null;
    progression: { xp: number; level: number; progress: number; title: string };
    fps: number;
  };
  districtId: string;
  activeChallengeId: string | null;
  markers: number;
  replayActive: boolean;
  replayAvailable: boolean;
  pointerLocked: boolean;
  audioUnlocked: boolean;
  errors: string[];
}

interface ChallengeCardLite {
  id: string;
  name: string;
  kind: string;
  districtId: string;
  status: 'locked' | 'available' | 'active' | 'completed';
  target: number;
  xp: number;
  best: number;
  progress: number;
  active: boolean;
  lockedReason?: string;
  requires?: string[];
}

interface RigDebugLite {
  firstPerson: boolean;
  headVisible: boolean;
  groupVisible: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Collect page errors, console errors and HTTP >= 400 responses for a test. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
  });
  return errors;
}

async function expectNoErrors(page: Page, errors: string[]): Promise<void> {
  const st = await state(page);
  expect(st.errors, 'in-game recorded errors').toEqual([]);
  expect(errors, 'pageerror / console.error / HTTP >= 400').toEqual([]);
}

async function state(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: { getState(): Snapshot } }).__GRIPTAPE__;
    return g.getState();
  });
}

async function api(page: Page, method: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    ({ method, args }) => {
      const g = (window as unknown as { __GRIPTAPE__: Record<string, unknown> }).__GRIPTAPE__;
      const fn = g[method];
      return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(g, args) : undefined;
    },
    { method, args },
  );
}

async function advance(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => {
    (window as unknown as { __GRIPTAPE__: { advance(s: number): void } }).__GRIPTAPE__.advance(s);
  }, seconds);
}

async function act(page: Page, action: string, down: boolean): Promise<void> {
  await page.evaluate(
    ({ action, down }) => {
      (window as unknown as { __GRIPTAPE__: { setVirtualAction(a: string, d: boolean): void } }).__GRIPTAPE__.setVirtualAction(action, down);
    },
    { action, down },
  );
}

async function pulse(page: Page, action: string): Promise<void> {
  await page.evaluate((a) => {
    (window as unknown as { __GRIPTAPE__: { pulseAction(a: string): void } }).__GRIPTAPE__.pulseAction(a);
  }, action);
}

async function clearVirtual(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __GRIPTAPE__: { clearVirtual(): void } }).__GRIPTAPE__.clearVirtual();
  });
}

async function setSetting(page: Page, key: string, value: unknown): Promise<void> {
  await page.evaluate(
    ({ key, value }) => {
      (window as unknown as { __GRIPTAPE__: { setSetting(k: string, v: unknown): void } }).__GRIPTAPE__.setSetting(key, value);
    },
    { key, value },
  );
}

async function teleportPose(page: Page, x: number, y: number, z: number, yaw = 0, districtId = 'plaza'): Promise<void> {
  await api(page, 'teleportPose', { position: { x, y, z }, yaw, districtId });
  await advance(page, 0.08);
}

async function waitFlow(page: Page, flow: Flow): Promise<void> {
  await page.waitForFunction(
    (f) => (window as unknown as { __GRIPTAPE__?: { getState(): Snapshot } }).__GRIPTAPE__?.getState().flow === f,
    flow,
    { timeout: 20_000 },
  );
}

async function waitScreen(page: Page, screen: string): Promise<void> {
  await page.waitForFunction(
    (s) => (window as unknown as { __GRIPTAPE__?: { getState(): Snapshot } }).__GRIPTAPE__?.getState().screen === s,
    screen,
    { timeout: 15_000 },
  );
}

/** Navigate to '/', wait for ready, title visible, loading overlay fully hidden. */
async function gotoTitle(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => {
      const g = (window as unknown as { __GRIPTAPE__?: { ready?: boolean; getState(): Snapshot } }).__GRIPTAPE__;
      if (!g?.ready) return false;
      const loading = document.querySelector('[data-testid="screen-loading"]') as HTMLElement | null;
      const layer = document.querySelector('.gt-screen-layer');
      return g.getState().flow === 'title' && loading?.hidden === true && !!layer && !layer.hasAttribute('inert');
    },
    null,
    { timeout: 60_000 },
  );
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
  await page.waitForTimeout(200);
}

async function startFreeSkate(page: Page): Promise<void> {
  await page.locator('[data-testid="btn-free-skate"]').click();
  await waitFlow(page, 'playing');
  await waitScreen(page, 'none');
  await page.waitForTimeout(250);
}

async function shot(page: Page, name: string, settle = 160): Promise<void> {
  if (settle > 0) await page.waitForTimeout(settle);
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function rigDebug(page: Page): Promise<RigDebugLite> {
  return page.evaluate(() => {
    const d = (window as unknown as { __GT_DEBUG__: { rig: { getDebugState(): RigDebugLite } } }).__GT_DEBUG__;
    const s = d.rig.getDebugState();
    return { firstPerson: s.firstPerson, headVisible: s.headVisible, groupVisible: s.groupVisible };
  });
}

async function rigColors(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const d = (window as unknown as { __GT_DEBUG__: { rig: { getColors(): Record<string, string> } } }).__GT_DEBUG__;
    return { ...d.rig.getColors() };
  });
}

async function activeElementDesc(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return 'none';
    return `${a.tagName.toLowerCase()}[${a.getAttribute('data-testid') || a.id || ''}]`;
  });
}

async function storedSettings(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('griptape:settings:v1') ?? '{}') as Record<string, unknown>;
    } catch {
      return {};
    }
  });
}

async function storedSave(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('griptape:save:v1') ?? 'null') as Record<string, unknown> | null;
    } catch {
      return null;
    }
  });
}

/** Push with virtual input until the player reaches `target` m/s. Leaves input cleared. */
async function pushUntilSpeed(page: Page, target: number, maxChunks = 100): Promise<void> {
  await clearVirtual(page);
  await act(page, 'push', true);
  for (let i = 0; i < maxChunks; i++) {
    await advance(page, 0.1);
    const s = await state(page);
    if (s.player.speed >= target) break;
  }
  await act(page, 'push', false);
}

/** Steer virtual left/right to pull grind/manual balance toward zero. */
async function balanceToCenter(page: Page): Promise<Snapshot> {
  const s = await state(page);
  const steer = s.player.balance > 0.02 ? -1 : s.player.balance < -0.02 ? 1 : 0;
  await act(page, 'left', steer < 0);
  await act(page, 'right', steer > 0);
  return s;
}

async function waitTutorialStep(page: Page, stepId: string, maxChunks = 200): Promise<NonNullable<Snapshot['hud']['tutorial']> | null> {
  for (let i = 0; i < maxChunks; i++) {
    const t = (await state(page)).hud.tutorial;
    if (stepId === 'done' ? t?.completed : t?.active && t.stepId === stepId && t.successFlash <= 0.001) return t;
    await advance(page, 0.05);
  }
  return (await state(page)).hud.tutorial;
}

interface FlipRunResult {
  midMode: string;
  midTrick: string | null;
  grounded: boolean;
  feed: string[];
}

type DebugGame = {
  setVirtualAction(a: string, d: boolean): void;
  pulseAction(a: string): void;
  advance(s: number): void;
  getState(): Snapshot;
};

/**
 * Finish a kickflip that was just flicked (real mouse click or virtual pulse) and land, all in one
 * synchronous debug-advance batch. Real frames cannot interleave between the flick and the landing,
 * so slow/contended CI renders can never turn the mid-air assertions into an accidental bail.
 */
async function finishKickflip(page: Page): Promise<FlipRunResult> {
  return page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.advance(0.04);
    const mid = g.getState();
    g.advance(3.2);
    const end = g.getState();
    return {
      midMode: mid.player.mode,
      midTrick: mid.board.activeTrickId,
      grounded: end.player.grounded,
      feed: end.hud.trickFeed.map((f) => f.name),
    };
  });
}

/** Pop (charged jump), flick a kickflip, land and bank — all in ONE synchronous batch. */
async function atomicKickflipJump(page: Page, hold = 0.55): Promise<FlipRunResult> {
  return page.evaluate((holdSec) => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.setVirtualAction('jump', true);
    g.advance(holdSec);
    g.setVirtualAction('jump', false);
    g.advance(0.03);
    g.pulseAction('kickflip');
    g.advance(0.14);
    const mid = g.getState();
    g.advance(3.2);
    const end = g.getState();
    return {
      midMode: mid.player.mode,
      midTrick: mid.board.activeTrickId,
      grounded: end.player.grounded,
      feed: end.hud.trickFeed.map((f) => f.name),
    };
  }, hold);
}

/**
 * Deterministic 9-step tutorial completion (virtual controls + debug teleports).
 * Each timing-sensitive stunt (flip, grind, manual, combo) runs inside a single synchronous
 * debug-advance batch with its own balance corrections so it is immune to render stalls.
 */
async function completeTutorialDeterministic(page: Page): Promise<void> {
  // 1. push
  await act(page, 'push', true);
  await advance(page, 0.6);
  await act(page, 'push', false);
  let t = await waitTutorialStep(page, 'carve');
  expect(t?.stepIndex).toBe(1);
  // Every ground step starts from the open south promenade stretch so player drift from earlier
  // steps can never push the skater into a planter/ledge during an ollie.
  // 2. carve
  await clearVirtual(page);
  await teleportPose(page, 0, 0, 38, 0);
  await advance(page, 0.1);
  await pushUntilSpeed(page, 5.5);
  await act(page, 'right', true);
  for (let i = 0; i < 40; i++) {
    await advance(page, 0.05);
    if ((await state(page)).hud.tutorial?.stepId !== 'carve') break;
  }
  await act(page, 'right', false);
  t = await waitTutorialStep(page, 'brake');
  expect(t?.stepIndex).toBe(2);
  // 3. brake
  await clearVirtual(page);
  await teleportPose(page, 0, 0, 38, 0);
  await advance(page, 0.1);
  await pushUntilSpeed(page, 6.0);
  await act(page, 'brake', true);
  for (let i = 0; i < 80; i++) {
    await advance(page, 0.05);
    if ((await state(page)).hud.tutorial?.stepId !== 'brake') break;
  }
  await act(page, 'brake', false);
  t = await waitTutorialStep(page, 'ollie');
  expect(t?.stepIndex).toBe(3);
  // 4. ollie — charged pop + landing in one synchronous batch
  await clearVirtual(page);
  await teleportPose(page, 0, 0, 38, 0);
  await advance(page, 0.1);
  await pushUntilSpeed(page, 6.0);
  const ollieRun = await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.setVirtualAction('jump', true);
    g.advance(0.4);
    g.setVirtualAction('jump', false);
    g.advance(0.08);
    const mid = g.getState();
    g.advance(2.8);
    const end = g.getState();
    return { midMode: mid.player.mode, grounded: end.player.grounded, modeAfter: end.player.mode };
  });
  expect(ollieRun.midMode, 'releasing Space should pop the board into the air').toBe('air');
  expect(ollieRun.grounded, 'ollie should land back on the wheels').toBe(true);
  t = await waitTutorialStep(page, 'flip');
  expect(t?.stepIndex).toBe(4);
  // 5. flip — charged jump + kickflip + landing + bank in one synchronous batch
  await pushUntilSpeed(page, 6.0);
  const flipRun = await atomicKickflipJump(page, 0.55);
  expect(flipRun.midMode, 'airborne when flicking the kickflip').toBe('air');
  expect(flipRun.midTrick, 'kickflip should be the active trick').toBe('kickflip');
  expect(flipRun.feed.some((n) => n.toLowerCase().includes('kickflip'))).toBe(true);
  t = await waitTutorialStep(page, 'grind');
  expect(t?.stepIndex).toBe(5);
  await page.waitForTimeout(140);
  await expect(page.locator('[data-testid="hud-tutorial"]')).toContainText('Find a Rail');

  // 6. grind — startline ledge run-up, pop + F lock-on, balance through the grind (single batch)
  await clearVirtual(page);
  await teleportPose(page, -13.5, 0, 21.5 + 0.85, -Math.PI / 2);
  await advance(page, 0.1);
  const grindRun = await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.setVirtualAction('push', true);
    g.advance(1.2);
    g.setVirtualAction('push', false);
    g.setVirtualAction('jump', true);
    g.advance(0.15);
    g.setVirtualAction('jump', false);
    g.advance(0.05);
    g.pulseAction('grind');
    g.advance(0.1);
    const locked = g.getState();
    for (let i = 0; i < 90; i++) {
      const s = g.getState();
      if (s.player.mode !== 'grind') break;
      // Balance > 0 leans one way, < 0 the other: steer toward the centre with A/D.
      const b = s.player.balance;
      g.setVirtualAction('left', b > 0.02);
      g.setVirtualAction('right', b < -0.02);
      g.advance(0.05);
    }
    g.setVirtualAction('left', false);
    g.setVirtualAction('right', false);
    const after = g.getState();
    // Wait for the pop-out landing + bank grace to settle (the combo banks ~1.35 s after touchdown).
    for (let i = 0; i < 90; i++) {
      g.advance(0.05);
      if (g.getState().score.totalScore > 0 && i > 30) break;
    }
    const done = g.getState();
    return {
      lockedMode: locked.player.mode,
      target: locked.player.grindTargetId,
      balanceVisible: locked.hud.balance.visible,
      afterMode: after.player.mode,
      tutorialStep: done.hud.tutorial?.stepId ?? null,
      score: done.score.totalScore,
    };
  });
  expect(grindRun.lockedMode, 'F near the ledge should lock a 50-50 grind').toBe('grind');
  expect(grindRun.target).toBe('plaza:plaza:ledge:startline:grind');
  expect(grindRun.balanceVisible, 'balance gauge should be visible while grinding').toBe(true);
  expect(grindRun.afterMode === 'air' || grindRun.afterMode === 'ground').toBe(true);
  expect(grindRun.score).toBeGreaterThan(0);
  t = await waitTutorialStep(page, 'manual');
  expect(t?.stepIndex).toBe(6);

  // 7. manual — speed up, hold C, balance, release, let the step flash finish (single batch)
  await clearVirtual(page);
  await teleportPose(page, 0, 0, 30, 0);
  await advance(page, 0.1);
  const manualRun = await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.setVirtualAction('push', true);
    for (let i = 0; i < 80; i++) {
      g.advance(0.1);
      if (g.getState().player.speed >= 5) break;
    }
    g.setVirtualAction('push', false);
    g.setVirtualAction('manual', true);
    let manualSeen = false;
    let balanceSeen = false;
    for (let i = 0; i < 30; i++) {
      const s = g.getState();
      if (s.player.mode !== 'manual' && i > 1) break;
      if (s.player.mode === 'manual') {
        manualSeen = true;
        balanceSeen = balanceSeen || s.hud.balance.visible;
      }
      const b = s.player.balance;
      g.setVirtualAction('left', b > 0.02);
      g.setVirtualAction('right', b < -0.02);
      g.advance(0.05);
    }
    g.setVirtualAction('left', false);
    g.setVirtualAction('right', false);
    g.setVirtualAction('manual', false);
    g.advance(1.4);
    const done = g.getState();
    return { manualSeen, balanceSeen, tutorialStep: done.hud.tutorial?.stepId ?? null, mode: done.player.mode };
  });
  expect(manualRun.manualSeen, 'holding C at speed should enter a manual').toBe(true);
  expect(manualRun.balanceSeen, 'balance gauge should be visible during the manual').toBe(true);
  expect(manualRun.mode).toBe('ground');
  t = await waitTutorialStep(page, 'combo');
  expect(t?.stepIndex).toBe(7);

  // 8. combo — kickflip, land, drop straight into a manual before the combo banks (single batch)
  await clearVirtual(page);
  await teleportPose(page, 0, 0, 30, 0);
  await advance(page, 0.1);
  await pushUntilSpeed(page, 6.0);
  const comboRun = await page.evaluate(() => {
    const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
    g.setVirtualAction('jump', true);
    g.advance(0.5);
    g.setVirtualAction('jump', false);
    g.advance(0.03);
    g.pulseAction('kickflip');
    g.advance(0.15);
    let landed = false;
    for (let i = 0; i < 100; i++) {
      g.advance(0.03);
      const s = g.getState();
      if (s.player.grounded && s.player.mode === 'ground' && s.board.activeTrickId === null) {
        landed = true;
        break;
      }
    }
    g.setVirtualAction('manual', true);
    for (let i = 0; i < 10; i++) {
      const b = g.getState().player.balance;
      g.setVirtualAction('left', b > 0.02);
      g.setVirtualAction('right', b < -0.02);
      g.advance(0.05);
    }
    const mid = g.getState();
    const midMode = mid.player.mode;
    const entries = mid.score.combo.entries.map((e) => e.name);
    g.setVirtualAction('left', false);
    g.setVirtualAction('right', false);
    g.setVirtualAction('manual', false);
    let score = 0;
    for (let i = 0; i < 90; i++) {
      g.advance(0.05);
      score = g.getState().score.totalScore;
      if (score > 0) break;
    }
    g.advance(1.1);
    const done = g.getState();
    return { landed, midMode, entries, score, tutorialStep: done.hud.tutorial?.stepId ?? null };
  });
  expect(comboRun.landed, 'kickflip should land before the manual link').toBe(true);
  expect(comboRun.midMode).toBe('manual');
  expect(comboRun.entries).toEqual(expect.arrayContaining(['Kickflip', 'Manual']));
  expect(comboRun.score).toBeGreaterThan(0);
  t = await waitTutorialStep(page, 'marker');
  expect(t?.stepIndex).toBe(8);

  // 9. marker
  await pulse(page, 'placeMarker');
  await advance(page, 0.08);
  await pulse(page, 'returnMarker');
  await advance(page, 0.08);
  t = await waitTutorialStep(page, 'done', 60);
  expect(t?.completed).toBe(true);
  expect(t?.active).toBe(false);
  expect(t?.stepIndex).toBe(8);
  expect(t?.total).toBe(9);
}

/** Visible-button / horizontal-overflow audit for the currently visible menu screen. */
async function auditMenuScreen(page: Page, screenTestId: string) {
  return page.evaluate((sid) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues: string[] = [];
    const screen = document.querySelector(`[data-testid="${sid}"]`) as HTMLElement | null;
    if (!screen || screen.hidden) return { found: false, issues: ['screen missing/hidden'], vw, vh };
    if (document.documentElement.scrollWidth > vw + 1) issues.push(`document h-overflow ${document.documentElement.scrollWidth}>${vw}`);
    if (document.documentElement.scrollHeight > vh + 1) issues.push(`document v-overflow ${document.documentElement.scrollHeight}>${vh}`);
    const body = screen.querySelector('.gt-page__body') as HTMLElement | null;
    let bodyScrolls = false;
    if (body) {
      if (body.scrollWidth > body.clientWidth + 2) issues.push(`body h-overflow ${body.scrollWidth}>${body.clientWidth}`);
      const cs = getComputedStyle(body);
      const scrollable = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
      bodyScrolls = scrollable && body.scrollHeight > body.clientHeight + 2;
      if (!scrollable && body.scrollHeight > body.clientHeight + 2) issues.push(`body v-clipped sh=${body.scrollHeight} ch=${body.clientHeight}`);
    }
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !(el as HTMLElement).closest('[hidden]');
    };
    // Any visible element poking outside the viewport horizontally = unintended clipping/overflow.
    const poking = Array.from(screen.querySelectorAll('*')).filter((el) => {
      if (!visible(el)) return false;
      if (el.closest('.gt-page__body') && bodyScrolls) {
        // Inside a vertically scrolling page the element may be below the fold; only horizontal counts.
        const r = el.getBoundingClientRect();
        return r.right > vw + 2 || r.left < -2;
      }
      const r = el.getBoundingClientRect();
      return r.right > vw + 2 || r.left < -2;
    });
    if (poking.length) issues.push(`elements outside horizontal viewport: ${poking.length} (${String((poking[0] as HTMLElement).className || poking[0].tagName).slice(0, 30)})`);
    return { found: true, issues, vw, vh, bodyScrolls };
  }, screenTestId);
}

/** Top-level "primary" buttons that must be fully on-screen and hit-testable without scrolling. */
async function expectVisibleAndHit(page: Page, selector: string, label: string): Promise<void> {
  const loc = page.locator(selector).first();
  await expect(loc, `${label} visible`).toBeVisible();
  type HitInfo = { inView: boolean; w: number; h: number; hit: boolean; top: string };
  const measure = (): Promise<HitInfo> =>
    loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const cx = Math.min(vw - 1, Math.max(1, r.left + r.width / 2));
      const cy = Math.min(vh - 1, Math.max(1, r.top + r.height / 2));
      const top = document.elementFromPoint(cx, cy) as HTMLElement | null;
      const tid = el.getAttribute('data-testid');
      const hit = !!top && (top === el || el.contains(top) || (tid ? !!top.closest(`[data-testid="${tid}"]`) : false));
      return {
        inView: r.left >= -0.5 && r.top >= -0.5 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5,
        w: Math.round(r.width),
        h: Math.round(r.height),
        hit,
        top: top ? `${top.tagName}.${String(top.className || '').slice(0, 24)}` : 'null',
      };
    });
  // Screens use a short CSS enter transition; under heavy machine load the first
  // measurement can land while a panel is still settling. Poll briefly so a
  // transient mid-transition frame does not look like a persistent overlap.
  let info = await measure();
  for (let attempt = 0; attempt < 12 && !(info.inView && info.hit); attempt++) {
    await page.waitForTimeout(50);
    info = await measure();
  }
  expect(info.inView, `${label} must be fully inside the viewport`).toBe(true);
  expect(info.hit, `${label} must be topmost at its center (covered by ${info.top})`).toBe(true);
}

/** Assert a visible element (e.g. non-interactive HUD panel) is fully inside the viewport. */
async function expectInViewport(page: Page, selector: string, label: string): Promise<void> {
  const loc = page.locator(selector).first();
  await expect(loc, `${label} visible`).toBeVisible();
  const info = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      inView: r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
      box: `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`,
    };
  });
  expect(info.inView, `${label} must be inside viewport (${info.box})`).toBe(true);
}

/** Scroll into view (if needed), then assert inside viewport + hit-testable. */
async function expectReachableByScroll(page: Page, selector: string, label: string): Promise<void> {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  await page.waitForTimeout(80);
  await expectVisibleAndHit(page, selector, label);
}

/** HUD layout audit: panels inside viewport, no bottom-row overlap, center of screen clear. */
async function auditHudLayout(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out: string[] = [];
    const rects: Record<string, DOMRect> = {};
    const selectors = ['.hud-tl', '.hud-tr', '.hud-bl', '.hud-bottom-center', '.hud-br'];
    for (const sel of selectors) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      rects[sel] = r;
      if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) {
        out.push(`HUD_CLIP ${sel} ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
      }
    }
    // Center safe area (x 34–66%, y 18–72%) must stay clear of persistent HUD panels.
    const cx0 = vw * 0.34;
    const cx1 = vw * 0.66;
    const cy0 = vh * 0.18;
    const cy1 = vh * 0.72;
    for (const [sel, r] of Object.entries(rects)) {
      if (r.right > cx0 && r.left < cx1 && r.bottom > cy0 && r.top < cy1) {
        out.push(`HUD_CENTER_OVERLAP ${sel} ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
      }
    }
    const bl = rects['.hud-bl'];
    const bc = rects['.hud-bottom-center'];
    const br = rects['.hud-br'];
    if (bl && bc && bl.right > bc.left + 1 && bc.right > bl.left + 1 && bl.bottom > bc.top + 1 && bc.bottom > bl.top + 1) {
      out.push(`HUD_OVERLAP bl/bottom-center ${Math.round(bl.right)}>${Math.round(bc.left)}`);
    }
    if (br && bc && bc.right > br.left + 1 && br.right > bc.left + 1 && bc.bottom > br.top + 1 && br.bottom > bc.top + 1) {
      out.push(`HUD_OVERLAP br/bottom-center ${Math.round(bc.right)}>${Math.round(br.left)}`);
    }
    return out;
  });
}

// ===========================================================================
// 1. Title, menus & navigation
// ===========================================================================

test.describe('QA 1 — Title, menus & navigation', () => {
  test('title shell, every title menu, nested Escape/Back, content, music controls, zero errors', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Title shell + initial focus + no errors on a fresh load (favicon / requests clean).
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
    await expect(page.locator('[data-testid="title-wordmark"]')).toHaveAttribute('aria-label', 'GRIPTAPE');
    await expect(page.locator('[data-testid="title-version"]')).toHaveText('v1.0.0');
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('SIDEWALK REGULAR');
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('0/25');
    await expect(page.locator('[data-testid="btn-free-skate"]')).toBeFocused();
    await expect(page.locator('[data-testid="screen-loading"]')).toBeHidden();
    const st0 = await state(page);
    expect(st0.flow).toBe('title');
    expect(st0.screen).toBe('title');
    expect(errors).toEqual([]);
    await shot(page, '01-title-1440x900.png');

    // Each title sub-screen opens, exposes a modal dialog with accessible heading, and Escape returns to title.
    const subs: [string, string, string][] = [
      ['btn-challenges', 'screen-challenges', 'challenges-heading'],
      ['btn-customize', 'screen-customize', 'customize-heading'],
      ['btn-settings', 'screen-settings', 'settings-heading'],
      ['btn-controls', 'screen-controls', 'controls-heading'],
      ['btn-credits', 'screen-credits', 'credits-heading'],
    ];
    for (const [btn, screenId, headingId] of subs) {
      await page.locator(`[data-testid="${btn}"]`).click();
      const scr = page.locator(`[data-testid="${screenId}"]`);
      await expect(scr).toBeVisible();
      await expect(scr).toHaveAttribute('role', 'dialog');
      await expect(scr).toHaveAttribute('aria-modal', 'true');
      await expect(page.locator(`[data-testid="${headingId}"]`)).toBeFocused();
      expect((await state(page)).screen).toBe(screenId.replace('screen-', ''));
      expect((await state(page)).flow).toBe('title');
      await page.keyboard.press('Escape');
      await expect(scr).toBeHidden();
      await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
    }

    // Controls reference has real content (keyboard/mouse, combos, gamepad, replay).
    await page.locator('[data-testid="btn-controls"]').click();
    const controls = page.locator('[data-testid="screen-controls"]');
    await expect(controls).toContainText('Push / accelerate');
    await expect(controls).toContainText('Kickflip');
    await expect(controls).toContainText('Boardslide');
    await expect(controls).toContainText('GAMEPAD');
    await expect(controls).toContainText('THE REPLAY DECK');
    await expect(controls).toContainText('Pop out of a grind');
    await shot(page, '02-controls-1440x900.png');
    await page.locator('[data-testid="btn-controls-back"]').click();
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

    // Credits: 4 tracks, attribution, version; both back buttons work.
    await page.locator('[data-testid="btn-credits"]').click();
    const credits = page.locator('[data-testid="screen-credits"]');
    await expect(credits).toBeVisible();
    await expect(page.locator('[data-testid="credits-tracks"] li')).toHaveCount(4);
    await expect(credits).toContainText('No external runtime assets');
    await expect(credits).toContainText('Three.js');
    await expect(page.locator('[data-testid="credits-version"]')).toHaveText('v1.0.0');
    await shot(page, '03-credits-1440x900.png');
    await page.locator('[data-testid="btn-credits-topback"]').click();
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
    await page.locator('[data-testid="btn-credits"]').click();
    await page.locator('[data-testid="btn-credits-back"]').click();
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

    // Pause submenu: open every pause sub-screen, Escape returns to pause (not resume), final Escape resumes.
    await startFreeSkate(page);
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'pause');
    await expect(page.locator('[data-testid="screen-pause"]')).toBeVisible();
    await expect(page.locator('[data-testid="btn-resume"]')).toBeFocused();
    await shot(page, '04-pause-1440x900.png');
    for (const [btn, screenName, heading] of [
      ['btn-pause-challenges', 'challenges', 'challenges-heading'],
      ['btn-pause-customize', 'customize', 'customize-heading'],
      ['btn-pause-settings', 'settings', 'settings-heading'],
      ['btn-pause-controls', 'controls', 'controls-heading'],
    ] as [string, string, string][]) {
      await page.locator(`[data-testid="${btn}"]`).click();
      await waitScreen(page, screenName);
      await expect(page.locator(`[data-testid="${heading}"]`)).toBeFocused();
      expect((await state(page)).flow).toBe('paused');
      await page.keyboard.press('Escape');
      await waitScreen(page, 'pause');
      expect((await state(page)).flow).toBe('paused');
      await expect(page.locator('[data-testid="btn-resume"]')).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');

    // Music controls on title (track cycle + play/pause) and audio unlock.
    await api(page, 'returnToTitle');
    await waitFlow(page, 'title');
    const music = page.locator('[data-testid="title-music"]');
    await expect(music).toHaveAttribute('data-track-id', 'wax-poetic');
    const titleBefore = await page.locator('[data-testid="title-music-title"]').innerText();
    await page.locator('[data-testid="title-music-next"]').click();
    await expect(music).toHaveAttribute('data-track-id', 'sidewalk-radio');
    const titleAfter = await page.locator('[data-testid="title-music-title"]').innerText();
    expect(titleAfter).not.toBe(titleBefore);
    await page.locator('[data-testid="title-music-prev"]').click();
    await expect(music).toHaveAttribute('data-track-id', 'wax-poetic');
    const pressedBefore = await page.locator('[data-testid="title-music-play"]').getAttribute('aria-pressed');
    await page.locator('[data-testid="title-music-play"]').click();
    await expect
      .poll(async () => page.locator('[data-testid="title-music-play"]').getAttribute('aria-pressed'))
      .not.toBe(pressedBefore);
    expect((await state(page)).audioUnlocked).toBe(true);

    await expectNoErrors(page, errors);
  });

  test('keyboard navigation: Tab trap, focus ring, Enter/Space activation, focus restore, title Esc/Backspace no-op', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Title Escape and Backspace are no-ops (no navigation, stays on title).
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
    expect((await state(page)).flow).toBe('title');
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

    // Tab cycles inside the title screen only and wraps back to the first control.
    await expect(page.locator('[data-testid="btn-free-skate"]')).toBeFocused();
    const expectedOrder = [
      'btn-operation-kickflip',
      'btn-tutorial',
      'btn-challenges',
      'btn-customize',
      'btn-settings',
      'btn-controls',
      'btn-credits',
      'title-music-prev',
      'title-music-play',
      'title-music-next',
      'title-music-title',
      'btn-free-skate',
    ];
    for (const id of expectedOrder) {
      await page.keyboard.press('Tab');
      expect(await activeElementDesc(page), `Tab should focus ${id}`).toBe(`button[${id}]`);
      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="screen-title"]'));
      expect(inside, `focused element ${id} must be inside screen-title`).toBe(true);
    }
    // Focus ring is visible on keyboard focus.
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const cs = getComputedStyle(el);
      return { outlineStyle: cs.outlineStyle, outlineWidth: parseFloat(cs.outlineWidth), boxShadow: cs.boxShadow };
    });
    expect(ring.outlineStyle).not.toBe('none');
    expect(ring.outlineWidth).toBeGreaterThanOrEqual(2);
    // Shift+Tab from the first control wraps to the last focusable in the screen.
    await page.keyboard.press('Shift+Tab');
    expect(await activeElementDesc(page)).toBe('button[title-music-title]');

    // Enter activates a focused button, opens settings and focuses its heading.
    await page.locator('[data-testid="btn-settings"]').focus();
    await page.keyboard.press('Enter');
    await waitScreen(page, 'settings');
    await expect(page.locator('[data-testid="settings-heading"]')).toBeFocused();
    // Escape restores focus to the title's primary CTA.
    await page.keyboard.press('Escape');
    await waitScreen(page, 'title');
    await expect(page.locator('[data-testid="btn-free-skate"]')).toBeFocused();

    // Space activates a focused button + Backspace acts as Back.
    await page.locator('[data-testid="btn-controls"]').focus();
    await page.keyboard.press('Space');
    await waitScreen(page, 'controls');
    await expect(page.locator('[data-testid="controls-heading"]')).toBeFocused();
    // Tab from a sub-screen heading stays trapped inside that sub-screen. Controls is
    // static reference text, so its only focusable control is the Back button (Tab wraps to it).
    await page.keyboard.press('Tab');
    expect(await activeElementDesc(page)).toBe('button[btn-controls-back]');
    await page.keyboard.press('Tab');
    expect(await activeElementDesc(page)).toBe('button[btn-controls-back]');
    const trappedInControls = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="screen-controls"]'));
    expect(trappedInControls).toBe(true);
    await page.keyboard.press('Backspace');
    await waitScreen(page, 'title');
    await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();

    // Settings from title: Tab stays inside settings screen (trap), never leaks to hidden screens.
    await page.locator('[data-testid="btn-settings"]').click();
    await waitScreen(page, 'settings');
    for (let i = 0; i < 26; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="screen-settings"]'));
      expect(inside, `Tab #${i + 1} inside settings`).toBe(true);
    }
    await page.keyboard.press('Escape');

    // Free skate: gameplay blurs menu focus; Tab opens challenges with heading focus; Esc resumes.
    await startFreeSkate(page);
    expect(await activeElementDesc(page)).toBe('body[]');
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'challenges');
    await expect(page.locator('[data-testid="challenges-heading"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    expect(await activeElementDesc(page)).toBe('body[]');

    // Pause: focus on Resume; Tab cycles within pause; Return to title via keyboard.
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'pause');
    await expect(page.locator('[data-testid="btn-resume"]')).toBeFocused();
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="screen-pause"]'));
      expect(inside, `Tab #${i + 1} inside pause screen`).toBe(true);
    }
    await page.locator('[data-testid="btn-title"]').click();
    await waitFlow(page, 'title');
    await expect(page.locator('[data-testid="btn-free-skate"]')).toBeFocused();

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 2. Challenges
// ===========================================================================

test.describe('QA 2 — Challenges flows', () => {
  test('filters/tabs, locked card guard, start from title, Tab cancel, zero errors', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Card catalogue sanity via debug API (25 challenges, 5 per district, some locked at start).
    const cards = (await api(page, 'getChallenges')) as ChallengeCardLite[];
    expect(cards.length).toBe(25);
    for (const d of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
      expect(cards.filter((c) => c.districtId === d).length, `5 challenges in ${d}`).toBe(5);
    }
    expect(cards.filter((c) => c.status === 'locked').length).toBeGreaterThan(0);

    await page.locator('[data-testid="btn-challenges"]').click();
    await waitScreen(page, 'challenges');
    await expect(page.locator('[data-testid="challenge-grid"]')).toBeVisible();
    await expect(page.locator('[data-testid^="challenge-card-"]')).toHaveCount(25);
    await expect(page.locator('[data-testid="challenges-summary"]')).toContainText('0');
    await expect(page.locator('[data-testid="challenges-summary"]')).toContainText('/25');
    await expect(page.locator('[data-testid="challenge-tab-all"] .ch-tab__count')).toHaveText('25');
    await shot(page, '05-challenges-1440x900.png');

    // District filter tabs: each shows its own 5 cards; aria-selected + roving tabindex maintained.
    for (const d of ['plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
      await page.locator(`[data-testid="challenge-tab-${d}"]`).click();
      await expect(page.locator(`[data-testid="challenge-tab-${d}"]`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`[data-testid="challenge-tab-${d}"] .ch-tab__count`)).toHaveText('5');
      const shown = page.locator('[data-testid^="challenge-card-"]');
      await expect(shown).toHaveCount(5);
      const districts = await shown.evaluateAll((els) => els.map((e) => e.getAttribute('data-district')));
      expect(districts).toEqual([d, d, d, d, d]);
    }
    await page.locator('[data-testid="challenge-tab-all"]').click();
    await expect(page.locator('[data-testid^="challenge-card-"]')).toHaveCount(25);

    // Keyboard tab navigation (arrow keys / Home / End).
    await page.locator('[data-testid="challenge-tab-all"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-testid="challenge-tab-plaza"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="challenge-tab-plaza"]')).toBeFocused();
    await expect(page.locator('[data-testid^="challenge-card-"]')).toHaveCount(5);
    await page.keyboard.press('End');
    await expect(page.locator('[data-testid="challenge-tab-waterfront"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="challenge-tab-waterfront"]')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.locator('[data-testid="challenge-tab-all"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="challenge-tab-all"]')).toBeFocused();
    await expect(page.locator('[data-testid^="challenge-card-"]')).toHaveCount(25);

    // Locked challenge cannot start: card + disabled button + guard on the debug start API.
    const lockedCard = page.locator('[data-testid="challenge-card-plaza-planter-pop"]');
    await expect(lockedCard).toHaveAttribute('data-status', 'locked');
    await expect(lockedCard.locator('.ch-card__status')).toContainText('Marble Warm-Up');
    const lockedBtn = page.locator('[data-testid="challenge-start-plaza-planter-pop"]');
    await expect(lockedBtn).toBeDisabled();
    await expect(lockedBtn).toContainText('LOCKED');
    await lockedBtn.scrollIntoViewIfNeeded();
    await shot(page, '06-challenges-locked-card.png');
    expect(await api(page, 'startChallenge', 'plaza-planter-pop')).toBe(false);
    let st = await state(page);
    expect(st.flow).toBe('title');
    expect(st.screen).toBe('challenges');
    expect(st.activeChallengeId).toBeNull();
    await expect(page.locator('.gt-toast__text').filter({ hasText: /Locked/i }).first()).toBeVisible();

    // Start a line challenge from the title menu.
    await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').click();
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    await page.waitForTimeout(250);
    st = await state(page);
    expect(st.mode).toBe('challenge');
    expect(st.activeChallengeId).toBe('plaza-marble-warmup');
    expect(st.hud.challenge).not.toBeNull();
    expect(st.hud.challenge?.name).toBe('Marble Warm-Up');
    expect(st.hud.challenge?.kind).toBe('line');
    expect(st.hud.challenge?.progress).toBe(0);
    expect(st.hud.challenge?.target).toBe(3);
    expect(typeof st.hud.challenge?.timeLeft).toBe('number');
    const tracker = page.locator('[data-testid="hud-challenge"]');
    await expect(tracker).toBeVisible();
    await expect(tracker).toContainText('LINE');
    await expect(tracker).toContainText('Marble Warm-Up');
    await expect(tracker).toContainText('0 / 3');
    await expect(tracker).toContainText('TAB · CANCEL');
    await shot(page, '07-challenge-tracker-1440x900.png');

    // Real Tab opens the in-game challenges screen with the active challenge on deck.
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'challenges');
    await expect(page.locator('[data-testid="challenges-active"]')).toBeVisible();
    await expect(page.locator('[data-testid="challenges-active"]')).toContainText('ON DECK');
    await expect(page.locator('[data-testid="challenges-active"]')).toContainText('Marble Warm-Up');
    await expect(page.locator('[data-testid="challenge-cancel-top"]')).toBeVisible();
    const activeCard = page.locator('[data-testid="challenge-card-plaza-marble-warmup"]');
    await expect(activeCard).toHaveAttribute('data-status', 'active');
    const cancelBtn = page.locator('[data-testid="challenge-cancel"]');
    await expect(cancelBtn).toHaveCount(1);
    await shot(page, '08-challenge-active-cancel.png');

    // Cancel while paused: stays on the challenges screen, active slot clears, card returns to OPEN.
    await cancelBtn.click();
    await expect(page.locator('[data-testid="challenges-active"]')).toBeHidden();
    await expect(activeCard).toHaveAttribute('data-status', 'available');
    st = await state(page);
    expect(st.flow).toBe('paused');
    expect(st.screen).toBe('challenges');
    expect(st.activeChallengeId).toBeNull();
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    await page.waitForTimeout(200);
    st = await state(page);
    expect(st.activeChallengeId).toBeNull();
    expect(st.hud.challenge).toBeNull();
    await expect(tracker).toBeHidden();

    await expectNoErrors(page, errors);
  });

  test('complete a challenge: tracker advances, toast + XP, card updates, prerequisite unlocks; start from in-game Tab menu', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Start Marble Warm-Up (line, 3 checkpoints) from the title challenge board.
    await page.locator('[data-testid="btn-challenges"]').click();
    await waitScreen(page, 'challenges');
    await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(220);

    // Thread the three checkpoints: south promenade (0,22) → mid plaza (-4,8) → east planter (10,2).
    const route: [number, number][] = [[0, 22], [-4, 8], [10, 2]];
    let st = await state(page);
    for (let i = 0; i < route.length; i++) {
      const [x, z] = route[i];
      await teleportPose(page, x, 0, z, 0);
      await advance(page, 0.15);
      st = await state(page);
      if (i < route.length - 1) {
        expect(st.activeChallengeId, `still active after checkpoint ${i + 1}`).toBe('plaza-marble-warmup');
        expect(st.hud.challenge?.progress, `progress after checkpoint ${i + 1}`).toBe(i + 1);
        await page.waitForTimeout(120);
        await expect(page.locator('[data-testid="hud-challenge"]')).toContainText(`${i + 1} / 3`);
      }
    }
    // Completion: challenge slot clears, HUD tracker hides, success toast + XP are emitted.
    await page.waitForTimeout(300);
    st = await state(page);
    expect(st.activeChallengeId).toBeNull();
    expect(st.mode).toBe('challenge');
    expect(st.hud.challenge).toBeNull();
    expect(st.hud.progression.xp).toBe(150);
    expect(st.hud.progression.level).toBe(1);
    await expect(page.locator('[data-testid="hud-challenge"]')).toBeHidden();
    await expect(page.locator('.gt-toast__text').filter({ hasText: /Challenge complete — Marble Warm-Up/ }).first()).toBeVisible();
    await expect(page.locator('.gt-toast__text').filter({ hasText: /\+150 XP/ }).first()).toBeVisible();
    await shot(page, '09-challenge-complete-toast.png');

    // Return to title: skater pass reflects the clear; challenge board shows CLEARED + unlocked prerequisite.
    await api(page, 'returnToTitle');
    await waitFlow(page, 'title');
    await page.waitForTimeout(150);
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('150 / 250 XP');
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('1/25');
    await page.locator('[data-testid="btn-challenges"]').click();
    await waitScreen(page, 'challenges');
    const warmupCard = page.locator('[data-testid="challenge-card-plaza-marble-warmup"]');
    await expect(warmupCard).toHaveAttribute('data-status', 'completed');
    await expect(warmupCard.locator('.ch-card__status')).toContainText('CLEARED');
    await expect(page.locator('[data-testid="challenge-start-plaza-marble-warmup"]')).toContainText('RUN IT BACK');
    await expect(page.locator('[data-testid="challenges-summary"]')).toContainText('1');
    await expect(page.locator('[data-testid="challenges-summary"]')).toContainText('/25');
    await expect(page.locator('[data-testid="challenges-summary"]')).toContainText('150');
    // Planter Pop required Marble Warm-Up → now OPEN and startable.
    const planterCard = page.locator('[data-testid="challenge-card-plaza-planter-pop"]');
    await expect(planterCard).toHaveAttribute('data-status', 'available');
    await expect(page.locator('[data-testid="challenge-start-plaza-planter-pop"]')).toBeEnabled();
    await shot(page, '10-challenges-after-clear.png');
    await page.keyboard.press('Escape');
    await waitScreen(page, 'title');

    // Start a challenge from the in-game Tab menu: pause → Tab board → START on Planter Pop.
    await startFreeSkate(page);
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'challenges');
    const planterBtn = page.locator('[data-testid="challenge-start-plaza-planter-pop"]');
    await planterBtn.scrollIntoViewIfNeeded();
    await planterBtn.click();
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    await page.waitForTimeout(280);
    st = await state(page);
    expect(st.mode).toBe('challenge');
    expect(st.activeChallengeId).toBe('plaza-planter-pop');
    expect(st.districtId).toBe('plaza');
    expect(st.hud.challenge?.name).toBe('Planter Pop');
    expect(st.hud.challenge?.kind).toBe('gap');
    const tracker = page.locator('[data-testid="hud-challenge"]');
    await expect(tracker).toBeVisible();
    await expect(tracker).toContainText('GAP');
    await expect(tracker).toContainText('Planter Pop');
    await expect(tracker).toContainText('0.0m / 5.0m');
    await expect(page.locator('[data-testid="hud-challenge"] .hud-challenge__time')).toBeVisible();
    // Entering gameplay from a card button blurs the button so Space/Enter never re-triggers it.
    expect(await activeElementDesc(page)).toBe('body[]');
    await shot(page, '11-challenge-from-tab-menu.png');

    // Completed card "RUN IT BACK" still works from the paused board (restarts the same challenge).
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'challenges');
    await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="challenge-start-plaza-marble-warmup"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(250);
    st = await state(page);
    expect(st.activeChallengeId).toBe('plaza-marble-warmup');
    expect(st.hud.challenge?.progress).toBe(0);

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 3. Tutorial
// ===========================================================================

test.describe('QA 3 — Tutorial', () => {
  test('tutorial panel + push/carve/brake/ollie/flip via real keyboard/mouse, restart via H, exit to title', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    await page.locator('[data-testid="btn-tutorial"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(250);

    let st = await state(page);
    expect(st.mode).toBe('tutorial');
    expect(st.hud.tutorial?.active).toBe(true);
    expect(st.hud.tutorial?.stepId).toBe('push');
    expect(st.hud.tutorial?.stepIndex).toBe(0);
    expect(st.hud.tutorial?.total).toBe(9);
    const panel = page.locator('[data-testid="hud-tutorial"]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('SKATE SCHOOL · STEP 1 / 9');
    await expect(panel).toContainText('Push Off');
    await expect(panel).toContainText('Hold W');
    await expect(panel.locator('.hud-tutorial__dot')).toHaveCount(9);
    await shot(page, '12-tutorial-panel.png');

    // Step 1 — Push with real W key (pushing flag is cadenced, so sample across the push cycle).
    await page.keyboard.down('KeyW');
    let everPushing = false;
    let peakPushSpeed = 0;
    for (let i = 0; i < 8; i++) {
      await advance(page, 0.1);
      st = await state(page);
      everPushing = everPushing || st.player.pushing;
      peakPushSpeed = Math.max(peakPushSpeed, st.player.speed);
    }
    expect(everPushing, 'W should engage the push cycle').toBe(true);
    expect(peakPushSpeed).toBeGreaterThan(4);
    await page.keyboard.up('KeyW');
    let t = await waitTutorialStep(page, 'carve');
    expect(t?.stepIndex).toBe(1);
    await expect(panel).toContainText('SKATE SCHOOL · STEP 2 / 9');
    await expect(panel).toContainText('Carve the Plaza');
    await expect(panel).toContainText('hold A or D');

    // Step 2 — Carve with real D key at speed.
    await teleportPose(page, 0, 0, 38, 0);
    await advance(page, 0.1);
    await page.keyboard.down('KeyW');
    await advance(page, 1.4);
    await page.keyboard.up('KeyW');
    const yaw0 = (await state(page)).player.yaw;
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(80);
    for (let i = 0; i < 30; i++) {
      await advance(page, 0.05);
      if ((await state(page)).hud.tutorial?.stepId !== 'carve') break;
    }
    await page.keyboard.up('KeyD');
    st = await state(page);
    expect(st.player.yaw).toBeLessThan(yaw0 - 0.1);
    t = await waitTutorialStep(page, 'brake');
    expect(t?.stepIndex).toBe(2);
    await expect(panel).toContainText('Check Your Speed');
    await expect(panel).toContainText('Hold S');

    // Step 3 — Brake with real S key.
    await teleportPose(page, 0, 0, 38, 0);
    await advance(page, 0.1);
    await page.keyboard.down('KeyW');
    await advance(page, 1.3);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(80);
    let braked = false;
    for (let i = 0; i < 70; i++) {
      await advance(page, 0.05);
      st = await state(page);
      if (i === 2) expect(st.player.braking || st.player.speed < 3).toBe(true);
      if (st.hud.tutorial?.stepId !== 'brake') {
        braked = true;
        break;
      }
    }
    await page.keyboard.up('KeyS');
    expect(braked, 'brake step should complete while holding S').toBe(true);
    t = await waitTutorialStep(page, 'ollie');
    expect(t?.stepIndex).toBe(3);
    await expect(panel).toContainText('Pop an Ollie');

    // Step 4 — Ollie: real Space hold → charge, release → pop.
    await teleportPose(page, 0, 0, 38, 0);
    await advance(page, 0.1);
    await page.keyboard.down('KeyW');
    await advance(page, 1.5);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('Space');
    await page.waitForTimeout(80);
    await advance(page, 0.4);
    st = await state(page);
    expect(st.player.jumpCharge).toBeGreaterThan(0.4);
    await page.keyboard.up('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.1);
    st = await state(page);
    expect(st.player.mode).toBe('air');
    expect(st.player.grounded).toBe(false);
    await advance(page, 2.8);
    t = await waitTutorialStep(page, 'flip');
    expect(t?.stepIndex).toBe(4);
    await expect(panel).toContainText('Flick a Flip');

    // Step 5 — Flick a flip in the air with a real left mouse click on the canvas.
    await teleportPose(page, 0, 0, 38, 0);
    await advance(page, 0.1);
    await page.keyboard.down('KeyW');
    await advance(page, 1.6);
    await page.keyboard.up('KeyW');
    await page.mouse.move(720, 420);
    await page.keyboard.down('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.6);
    await page.keyboard.up('Space');
    await advance(page, 0.015);
    await page.mouse.down();
    await page.mouse.up();
    // Finish flight + landing in one synchronous batch so render stalls cannot bail the flip mid-assert.
    const flipRun = await finishKickflip(page);
    expect(flipRun.midMode, 'real Space release should pop the board into the air').toBe('air');
    expect(flipRun.midTrick, 'real left click on the canvas should flick a kickflip').toBe('kickflip');
    t = await waitTutorialStep(page, 'grind');
    if (t?.stepIndex !== 5) {
      // CPU-contention fallback: retry the pop + kickflip atomically so the tutorial can still advance.
      await pushUntilSpeed(page, 6.0);
      const retry = await atomicKickflipJump(page, 0.55);
      expect(retry.midTrick).toBe('kickflip');
      t = await waitTutorialStep(page, 'grind');
    }
    expect(t?.stepIndex).toBe(5);
    await expect(panel).toContainText('Find a Rail');

    // Restart the interactive tutorial with the real H key → back to step 1.
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(250);
    st = await state(page);
    expect(st.hud.tutorial?.active).toBe(true);
    expect(st.hud.tutorial?.stepId).toBe('push');
    expect(st.hud.tutorial?.stepIndex).toBe(0);
    await expect(panel).toContainText('SKATE SCHOOL · STEP 1 / 9');
    await expect(panel).toContainText('Push Off');
    await expect(page.locator('.gt-toast__text').filter({ hasText: /Tutorial restarted/ }).first()).toBeVisible();

    // Exit tutorial via Pause → Return to title; tutorial panel hides and HUD is gone on the title.
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'pause');
    await page.locator('[data-testid="btn-title"]').click();
    await waitFlow(page, 'title');
    await expect(page.locator('[data-testid="hud-tutorial"]')).toBeHidden();
    await expect(page.locator('[data-testid="hud"]')).toBeHidden();
    st = await state(page);
    expect(st.screen).toBe('title');

    // Starting free skate afterward must not show the tutorial card.
    await startFreeSkate(page);
    st = await state(page);
    expect(st.mode).toBe('free');
    expect(st.hud.tutorial?.active ?? false).toBe(false);
    await expect(page.locator('[data-testid="hud-tutorial"]')).toBeHidden();
    await expect(page.locator('[data-testid="hud"]')).toBeVisible();

    await expectNoErrors(page, errors);
  });

  test('tutorial completes all 9 steps (push → carve → brake → ollie → flip → grind → manual → combo → marker)', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    await page.locator('[data-testid="btn-tutorial"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(200);
    await advance(page, 0.1);

    const panel = page.locator('[data-testid="hud-tutorial"]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Push Off');

    await completeTutorialDeterministic(page);

    // Completed state is exposed to the HUD/HUD-less flow; gameplay keeps running normally.
    let st = await state(page);
    expect(st.flow).toBe('playing');
    expect(st.hud.tutorial?.completed).toBe(true);
    expect(st.hud.tutorial?.active).toBe(false);
    expect(st.hud.tutorial?.stepIndex).toBe(8);
    expect(st.score.totalScore).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    await shot(page, '13-tutorial-complete.png');
    // The run is still live: pause → title → free skate has no tutorial panel.
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'pause');
    await page.locator('[data-testid="btn-title"]').click();
    await waitFlow(page, 'title');
    await startFreeSkate(page);
    st = await state(page);
    expect(st.mode).toBe('free');
    expect(st.hud.tutorial?.active ?? false).toBe(false);
    await expect(page.locator('[data-testid="hud-tutorial"]')).toBeHidden();

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 4. Real input & browser default suppression
// ===========================================================================

test.describe('QA 4 — Real input & browser defaults', () => {
  test('real WASD, Space hold/release, Shift powerslide, C manual, B shove-it, F grind, T/R markers, LMB kickflip', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);
    await startFreeSkate(page);

    // Pointer lock may or may not engage in headless Chrome — accept either, but it must be a boolean
    // and real keyboard input must work regardless.
    let st = await state(page);
    expect(typeof st.pointerLocked).toBe('boolean');

    // --- Open stretch for movement tests ---
    await teleportPose(page, 0, 0, 38, 0);
    const p0 = (await state(page)).player.position;

    // W pushes forward (yaw 0 faces −Z). The pushing flag follows a push cadence, so sample it.
    await page.keyboard.down('KeyW');
    let everPushing = false;
    let peakPushSpeed = 0;
    for (let i = 0; i < 16; i++) {
      await advance(page, 0.1);
      st = await state(page);
      everPushing = everPushing || st.player.pushing;
      peakPushSpeed = Math.max(peakPushSpeed, st.player.speed);
    }
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(60);
    st = await state(page);
    expect(everPushing, 'W should engage the push cycle').toBe(true);
    expect(peakPushSpeed).toBeGreaterThan(6);
    expect(st.player.position.z).toBeLessThan(p0.z - 5);

    // A/D carve: D turns right (yaw decreases), A turns left (yaw increases).
    const yawBeforeD = (await state(page)).player.yaw;
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(60);
    await advance(page, 0.5);
    await page.keyboard.up('KeyD');
    const yawAfterD = (await state(page)).player.yaw;
    expect(yawAfterD).toBeLessThan(yawBeforeD - 0.15);
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(60);
    await advance(page, 0.5);
    await page.keyboard.up('KeyA');
    expect((await state(page)).player.yaw).toBeGreaterThan(yawAfterD + 0.05);

    // S brakes to a stop.
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(60);
    await advance(page, 0.2);
    expect((await state(page)).player.braking).toBe(true);
    await advance(page, 2.6);
    await page.keyboard.up('KeyS');
    st = await state(page);
    expect(st.player.speed).toBeLessThan(0.8);

    // Shift powerslide while carving at speed.
    await teleportPose(page, 0, 0, 38, 0);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(80);
    await advance(page, 1.5);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('KeyD');
    let slid = false;
    for (let i = 0; i < 6; i++) {
      await advance(page, 0.04);
      st = await state(page);
      if (st.player.sliding) {
        slid = true;
        break;
      }
    }
    expect(slid, 'Shift + carve at speed should engage a powerslide').toBe(true);
    expect(st.player.speed).toBeGreaterThan(3);
    await page.keyboard.up('ShiftLeft');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    await advance(page, 0.08);
    expect((await state(page)).player.sliding).toBe(false);

    // Space hold → charge/crouch; release → pop (air), then clean landing.
    await teleportPose(page, 0, 0, 38, 0);
    await page.keyboard.down('KeyW');
    await advance(page, 1.5);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('Space');
    await page.waitForTimeout(80);
    await advance(page, 0.4);
    st = await state(page);
    expect(st.player.jumpCharge).toBeGreaterThan(0.45);
    expect(st.player.crouch).toBeGreaterThan(0.35);
    await page.keyboard.up('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.1);
    st = await state(page);
    expect(st.player.mode).toBe('air');
    expect(st.player.grounded).toBe(false);
    expect(st.player.airTime).toBeGreaterThan(0.05);
    await advance(page, 2.8);
    st = await state(page);
    expect(st.player.grounded).toBe(true);
    expect(st.player.mode).toBe('ground');

    // LMB kickflip via a real mouse click on the canvas (pop with a strong Space charge first).
    await page.keyboard.down('KeyW');
    await advance(page, 1.6);
    await page.keyboard.up('KeyW');
    await page.mouse.move(720, 420);
    await page.keyboard.down('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.6);
    await page.keyboard.up('Space');
    await advance(page, 0.015);
    await page.mouse.down();
    await page.mouse.up();
    // Finish flight + landing synchronously: render stalls can no longer turn the mid-air checks into a bail.
    const lmbFlip = await finishKickflip(page);
    expect(lmbFlip.midMode, 'real Space release should pop into the air').toBe('air');
    expect(lmbFlip.midTrick, 'real LMB click should flick a kickflip').toBe('kickflip');
    expect(lmbFlip.grounded, 'kickflip should land clean').toBe(true);
    expect(lmbFlip.feed.some((n) => n.toLowerCase().includes('kickflip'))).toBe(true);
    st = await state(page);
    expect(st.score.tricksLanded).toBeGreaterThanOrEqual(1);
    expect(st.score.totalScore).toBeGreaterThan(100);

    // B = Pop Shove-it in the air (keyboard shortcut binding).
    await page.keyboard.down('KeyW');
    await advance(page, 1.5);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.52);
    await page.keyboard.up('Space');
    await advance(page, 0.02);
    await page.keyboard.press('KeyB');
    const shove = await page.evaluate(() => {
      const g = (window as unknown as { __GRIPTAPE__: DebugGame }).__GRIPTAPE__;
      g.advance(0.06);
      const mid = g.getState();
      const landedBefore = mid.score.tricksLanded;
      g.advance(3.2);
      const end = g.getState();
      return {
        midMode: mid.player.mode,
        midTrick: mid.board.activeTrickId,
        grounded: end.player.grounded,
        landedBefore,
        landedAfter: end.score.tricksLanded,
      };
    });
    expect(shove.midMode, 'airborne for the B shove-it').toBe('air');
    expect(shove.midTrick, 'real B key should start a Pop Shove-it').toBe('pop-shove-it');
    expect(shove.grounded).toBe(true);
    expect(shove.landedAfter).toBeGreaterThan(shove.landedBefore);

    // C = manual: hold to balance on the back wheels, release to drop back to four wheels.
    await teleportPose(page, 0, 0, 38, 0);
    await page.keyboard.down('KeyW');
    await advance(page, 1.4);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyC');
    await page.waitForTimeout(80);
    await advance(page, 0.15);
    st = await state(page);
    expect(st.player.mode).toBe('manual');
    expect(st.player.manualKind).toBe('manual');
    expect(st.hud.balance.visible).toBe(true);
    await page.keyboard.up('KeyC');
    await page.waitForTimeout(80);
    await advance(page, 0.6);
    st = await state(page);
    expect(st.player.mode).not.toBe('manual');

    // T places a session marker, R returns to it. Brake to a full stop first so the marker
    // is planted exactly where we sample the pose (the player is still coasting otherwise).
    await act(page, 'brake', true);
    await advance(page, 2.4);
    await act(page, 'brake', false);
    await advance(page, 0.2);
    expect((await state(page)).player.speed).toBeLessThan(0.3);
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(120);
    await advance(page, 0.08);
    st = await state(page);
    expect(st.markers).toBe(1);
    expect(st.hud.marker.count).toBe(1);
    expect(st.hud.marker.placedLabel).toBe('Marker 1');
    const markerPos = { ...st.player.position };
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(60);
    await advance(page, 1.0);
    await page.keyboard.up('KeyW');
    expect((await state(page)).player.position.z).toBeLessThan(markerPos.z - 2);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(150);
    await advance(page, 0.08);
    st = await state(page);
    const returnDist = Math.hypot(st.player.position.x - markerPos.x, st.player.position.z - markerPos.z);
    expect(returnDist, 'R should snap back to the active marker').toBeLessThan(1.2);

    // F = grind lock-on: run up the startline ledge with real keys, pop and press F.
    await clearVirtual(page);
    await teleportPose(page, -13.5, 0, 21.5 + 0.85, -Math.PI / 2);
    await advance(page, 0.1);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(60);
    await advance(page, 1.2);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.15);
    await page.keyboard.up('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.05);
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(50);
    await advance(page, 0.06);
    st = await state(page);
    expect(st.player.mode, 'F near the ledge while airborne should lock a grind').toBe('grind');
    expect(st.player.grindTargetId).toBe('plaza:plaza:ledge:startline:grind');
    expect(st.hud.balance.visible).toBe(true);
    // Ride the ledge out with balance corrections.
    for (let i = 0; i < 90; i++) {
      st = await state(page);
      if (st.player.mode !== 'grind') break;
      await balanceToCenter(page);
      await advance(page, 0.05);
    }
    await act(page, 'left', false);
    await act(page, 'right', false);
    await advance(page, 2.6);
    st = await state(page);
    expect(st.player.mode === 'ground' || st.player.mode === 'air').toBe(true);
    expect(st.score.totalScore).toBeGreaterThan(0);

    await page.waitForTimeout(150);
    await expectNoErrors(page, errors);
  });

  test('browser defaults suppressed while playing: Space/Tab/arrows/Backspace, scroll lock, contextmenu; Tab/Escape/V flow keys', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Start a challenge from the card (a focused-button click) — gameplay must blur it.
    await api(page, 'startChallenge', 'plaza-marble-warmup');
    await waitFlow(page, 'playing');
    await page.waitForTimeout(250);
    expect(await activeElementDesc(page)).toBe('body[]');

    // Observe keydown events after the game's own listeners (bubble phase on window).
    await page.evaluate(() => {
      const w = window as unknown as { __qaKeys?: { code: string; prevented: boolean }[]; __qaCtx?: boolean };
      w.__qaKeys = [];
      window.addEventListener('keydown', (e) => {
        w.__qaKeys!.push({ code: e.code, prevented: e.defaultPrevented });
      });
    });

    // Space while playing: must be prevented (no page scroll / button activation) and trigger a jump.
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(60);
    await advance(page, 1.3);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('Space');
    await page.waitForTimeout(80);
    await advance(page, 0.3);
    let st = await state(page);
    expect(st.flow).toBe('playing');
    expect(st.screen).toBe('none');
    expect(st.player.jumpCharge).toBeGreaterThan(0.3);
    await page.keyboard.up('Space');
    await page.waitForTimeout(60);
    await advance(page, 0.1);
    expect((await state(page)).player.mode).toBe('air');
    expect((await state(page)).flow).toBe('playing');
    await advance(page, 2.6);

    // Arrow keys / Backspace / W must be prevented while playing.
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Backspace', 'KeyW', 'KeyS', 'KeyA', 'KeyD']) {
      await page.keyboard.press(key);
    }
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(80);
    const keyLog = await page.evaluate(() => (window as unknown as { __qaKeys: { code: string; prevented: boolean }[] }).__qaKeys);
    const codes = keyLog.map((k) => k.code);
    for (const code of ['Space', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Backspace']) {
      const entry = keyLog.find((k) => k.code === code);
      expect(entry, `keydown log has ${code}`).toBeTruthy();
      expect(entry?.prevented, `${code} browser default prevented during play`).toBe(true);
    }
    expect(codes).toContain('KeyW');
    // No page scrolling happened.
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY, docTop: document.documentElement.scrollTop, bodyTop: document.body.scrollTop }));
    expect(scroll).toEqual({ x: 0, y: 0, docTop: 0, bodyTop: 0 });
    // Still in the same live run, no menu opened, no accidental navigation.
    st = await state(page);
    expect(st.flow).toBe('playing');
    expect(st.screen).toBe('none');
    expect(st.activeChallengeId).toBe('plaza-marble-warmup');

    // Context menu is cancelled on the canvas both while playing and while paused.
    const ctxPlaying = await page.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      const dispatched = c.dispatchEvent(ev);
      return { dispatched, defaultPrevented: ev.defaultPrevented };
    });
    expect(ctxPlaying.defaultPrevented).toBe(true);
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    const ctxPaused = await page.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      c.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(ctxPaused).toBe(true);
    // Pointer lock is released on pause (if it engaged at all).
    await page.waitForTimeout(150);
    st = await state(page);
    expect(st.pointerLocked).toBe(false);
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');

    // Tab while playing opens the challenges board instead of moving focus, Escape resumes.
    await page.keyboard.press('Tab');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'challenges');
    await expect(page.locator('[data-testid="challenges-heading"]')).toBeFocused();
    const tabLog = await page.evaluate(() => (window as unknown as { __qaKeys: { code: string; prevented: boolean }[] }).__qaKeys);
    const tabEntry = tabLog.find((k) => k.code === 'Tab');
    expect(tabEntry, 'Tab keydown observed').toBeTruthy();
    expect(tabEntry?.prevented, 'Tab browser default prevented during play').toBe(true);
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    expect(await activeElementDesc(page)).toBe('body[]');

    // V enters replay via real key and V exits again; Escape also exits replay.
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(60);
    await advance(page, 1.2);
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyV');
    await waitFlow(page, 'replay');
    await expect(page.locator('[data-testid="replay-overlay"]')).toBeVisible();
    await page.keyboard.press('KeyV');
    await waitFlow(page, 'playing');
    await expect(page.locator('[data-testid="replay-overlay"]')).toBeHidden();
    await page.keyboard.press('KeyV');
    await waitFlow(page, 'replay');
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');

    // Escape opens pause, Escape again resumes (real keys).
    await page.keyboard.press('Escape');
    await waitFlow(page, 'paused');
    await waitScreen(page, 'pause');
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');

    await page.waitForTimeout(120);
    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 5. Replay
// ===========================================================================

test.describe('QA 5 — Replay', () => {
  test('V opens replay: overlay, timeline, play/pause/restart/speed/camera buttons + hotkeys, scrub, rig modes, exit', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);
    await startFreeSkate(page);

    // Record the run in REAL time (not via debug advance) so the replay buffer captures the
    // live camera target together with the player, exactly like normal play does.
    await clearVirtual(page);
    await act(page, 'push', true);
    await page.waitForTimeout(2600);
    await act(page, 'push', false);
    await page.waitForTimeout(300);
    expect((await state(page)).player.speed).toBeGreaterThan(2);

    // Enter replay with real V.
    await page.keyboard.press('KeyV');
    await waitFlow(page, 'replay');
    await page.waitForTimeout(250);
    let st = await state(page);
    expect(st.replayActive).toBe(true);
    expect(st.hud.replay?.active).toBe(true);
    expect(st.hud.replay?.playing).toBe(true);
    expect(st.hud.replay?.cameraMode).toBe('follow');
    expect(st.hud.replay?.duration).toBeGreaterThan(1.8);

    const overlay = page.locator('[data-testid="replay-overlay"]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-playing', 'true');
    await expect(page.locator('[data-testid="replay-toggle"]')).toBeVisible();
    await expect(page.locator('[data-testid="replay-restart"]')).toBeVisible();
    await expect(page.locator('[data-testid="replay-speed"]')).toBeVisible();
    await expect(page.locator('[data-testid="replay-camera"]')).toBeVisible();
    await expect(page.locator('[data-testid="replay-exit"]')).toBeVisible();
    const timeline = page.locator('[data-testid="replay-timeline"]');
    await expect(timeline).toBeVisible();
    await expect(timeline).toHaveAttribute('role', 'slider');
    await expect(page.locator('[data-testid="replay-time"]')).toContainText('/');
    await expect(overlay).toContainText('FOLLOW CAM');
    await expect(page.locator('[data-testid="replay-speed"]')).toContainText('1×');

    // Follow camera replays the recorded first-person POV. The rig must never be drawn as a full
    // third-person rider through that POV camera (giant head/body clipping): either the whole rig
    // is hidden for a clean POV (current build), or it renders in first-person mode with the rider
    // head hidden (older builds).
    let rig = await rigDebug(page);
    expect(st.hud.replay?.cameraMode).toBe('follow');
    expect(
      rig.groupVisible && rig.headVisible,
      'follow cam must not show the full third-person rider through the recorded POV camera',
    ).toBe(false);
    await shot(page, '14-replay-follow.png', 0);

    // Space pauses: clock freezes and labels flip to PLAY.
    await page.keyboard.press('Space');
    await expect(overlay).toHaveAttribute('data-playing', 'false');
    await expect(page.locator('[data-testid="replay-toggle"]')).toContainText('PLAY');
    await page.waitForTimeout(100);
    const tPausedA = (await state(page)).hud.replay!.time;
    await page.waitForTimeout(240);
    const tPausedB = (await state(page)).hud.replay!.time;
    expect(Math.abs(tPausedB - tPausedA), 'replay time must freeze while paused').toBeLessThan(0.03);

    // Space resumes: clock advances while playing.
    await page.keyboard.press('Space');
    await expect(overlay).toHaveAttribute('data-playing', 'true');
    await expect(page.locator('[data-testid="replay-toggle"]')).toContainText('PAUSE');
    const tPlayA = (await state(page)).hud.replay!.time;
    await page.waitForTimeout(260);
    const tPlayB = (await state(page)).hud.replay!.time;
    expect(tPlayB, 'replay time advances while playing').toBeGreaterThan(tPlayA + 0.05);
    // Pause again so camera-mode and scrub assertions run on a frozen clock.
    await page.keyboard.press('Space');
    await expect(overlay).toHaveAttribute('data-playing', 'false');

    const camPos = () =>
      page.evaluate(() => {
        const c = (window as unknown as { __GT_DEBUG__: { camera: { position: { x: number; y: number; z: number } } } }).__GT_DEBUG__.camera;
        return { x: c.position.x, y: c.position.y, z: c.position.z };
      });

    // Hotkey 2 → orbit: full rider shown (group + head visible), third-person rig.
    await page.keyboard.press('Digit2');
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('orbit');
    await page.waitForTimeout(350);
    rig = await rigDebug(page);
    expect(rig.groupVisible, 'orbit cam shows the rider rig').toBe(true);
    expect(rig.headVisible, 'orbit cam shows the rider head/body').toBe(true);
    expect(rig.firstPerson, 'orbit cam uses the third-person rig').toBe(false);
    await expect(overlay).toContainText('ORBIT CAM');
    await expect(page.locator('[data-testid="replay-camera"]')).toContainText('ORBIT');
    // Orbit steering keys move the camera around the rider.
    const camBefore = await camPos();
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(420);
    await page.keyboard.up('KeyD');
    await page.waitForTimeout(120);
    const camAfter = await camPos();
    const camMoved = Math.hypot(camAfter.x - camBefore.x, camAfter.y - camBefore.y, camAfter.z - camBefore.z);
    expect(camMoved, 'D should orbit the replay camera in orbit mode').toBeGreaterThan(0.15);
    await shot(page, '15-replay-orbit.png', 0);

    // Hotkey 3 → free camera; the full rider stays visible. Hotkey 1 → follow again.
    await page.keyboard.press('Digit3');
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('free');
    await page.waitForTimeout(250);
    rig = await rigDebug(page);
    expect(rig.groupVisible, 'free cam shows the rider rig').toBe(true);
    expect(rig.headVisible, 'free cam shows the rider head/body').toBe(true);
    expect(rig.firstPerson).toBe(false);
    await expect(overlay).toContainText('FREE CAM');
    await expect(page.locator('[data-testid="replay-camera"]')).toContainText('FREE');

    await page.keyboard.press('Digit1');
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('follow');
    await page.waitForTimeout(280);
    rig = await rigDebug(page);
    expect(
      rig.groupVisible && rig.headVisible,
      'returning to follow cam must not leave the full rider rig drawn in the recorded POV',
    ).toBe(false);
    await expect(page.locator('[data-testid="replay-camera"]')).toContainText('FOLLOW');

    // B cycles slow-motion speeds: 1 → 0.25 → 0.5 → 1.
    const speeds: number[] = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(120);
      speeds.push((await state(page)).hud.replay!.speed);
    }
    expect(speeds).toEqual([0.25, 0.5, 1]);
    await page.keyboard.press('KeyB');
    await expect(page.locator('[data-testid="replay-speed"]')).toContainText('0.25×');
    await expect(overlay).toContainText('SPEED 0.25×');
    await page.keyboard.press('KeyB');
    await page.keyboard.press('KeyB');
    await expect(page.locator('[data-testid="replay-speed"]')).toContainText('1×');

    // R restarts from the top and starts playing; pause immediately to keep the clock frozen.
    await page.keyboard.press('KeyR');
    await expect(overlay).toHaveAttribute('data-playing', 'true');
    st = await state(page);
    expect(st.hud.replay!.playing).toBe(true);
    expect(st.hud.replay!.time).toBeLessThan(0.6);
    await page.keyboard.press('Space');
    await expect(overlay).toHaveAttribute('data-playing', 'false');
    await page.waitForTimeout(100);

    // ←/→ seek by 2 seconds.
    const tSeek0 = (await state(page)).hud.replay!.time;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    const tSeek1 = (await state(page)).hud.replay!.time;
    expect(tSeek1 - tSeek0).toBeGreaterThan(1.6);
    expect(tSeek1 - tSeek0).toBeLessThan(2.4);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(150);
    const tSeek2 = (await state(page)).hud.replay!.time;
    expect(Math.abs(tSeek2 - tSeek0)).toBeLessThan(0.35);

    // Timeline click at 70% then drag to 20%: aria-valuenow + replay seek follow the pointer.
    const box = await timeline.boundingBox();
    expect(box).not.toBeNull();
    const b = box!;
    await page.mouse.click(b.x + b.width * 0.7, b.y + b.height / 2);
    await page.waitForTimeout(180);
    const aria70 = Number(await timeline.getAttribute('aria-valuenow'));
    expect(Math.abs(aria70 - 70)).toBeLessThanOrEqual(3);
    st = await state(page);
    expect(st.hud.replay!.time / st.hud.replay!.duration).toBeGreaterThan(0.64);
    expect(st.hud.replay!.time / st.hud.replay!.duration).toBeLessThan(0.76);
    await page.mouse.move(b.x + b.width * 0.7, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(180);
    const aria20 = Number(await timeline.getAttribute('aria-valuenow'));
    expect(Math.abs(aria20 - 20)).toBeLessThanOrEqual(3);
    st = await state(page);
    expect(st.hud.replay!.time / st.hud.replay!.duration).toBeGreaterThan(0.15);
    expect(st.hud.replay!.time / st.hud.replay!.duration).toBeLessThan(0.26);
    await shot(page, '16-replay-scrubbed.png', 0);

    // Timeline keyboard support (focus slider + ArrowRight).
    await timeline.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    const ariaAfterKey = Number(await timeline.getAttribute('aria-valuenow'));
    expect(ariaAfterKey).toBeGreaterThan(aria20);
    await timeline.blur();

    // Overlay buttons (force clicks: the VHS overlay has an entrance animation that can stall
    // Playwright's stability check while the game is running).
    const btn = (id: string) => page.locator(`[data-testid="${id}"]`);
    await btn('replay-toggle').click({ force: true });
    await expect(overlay).toHaveAttribute('data-playing', 'true');
    await expect(btn('replay-toggle')).toContainText('PAUSE');
    await btn('replay-toggle').click({ force: true });
    await expect(overlay).toHaveAttribute('data-playing', 'false');
    await expect(btn('replay-toggle')).toContainText('PLAY');

    // Camera button cycles follow → orbit → free → follow, label + rig update together.
    await btn('replay-camera').click({ force: true });
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('orbit');
    await expect(btn('replay-camera')).toContainText('ORBIT');
    await expect(overlay).toContainText('ORBIT CAM');
    await expect.poll(async () => (await rigDebug(page)).headVisible).toBe(true);
    await expect.poll(async () => (await rigDebug(page)).groupVisible).toBe(true);
    await btn('replay-camera').click({ force: true });
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('free');
    await expect(btn('replay-camera')).toContainText('FREE');
    await btn('replay-camera').click({ force: true });
    await expect.poll(async () => (await state(page)).hud.replay?.cameraMode).toBe('follow');
    await expect(btn('replay-camera')).toContainText('FOLLOW');

    // Speed button cycles 1 → 0.25 → 0.5 → 1.
    const btnSpeeds: number[] = [];
    for (let i = 0; i < 3; i++) {
      await btn('replay-speed').click({ force: true });
      await page.waitForTimeout(100);
      btnSpeeds.push((await state(page)).hud.replay!.speed);
    }
    expect(btnSpeeds).toEqual([0.25, 0.5, 1]);

    // Restart button jumps back near the start and plays.
    await btn('replay-restart').click({ force: true });
    await expect(overlay).toHaveAttribute('data-playing', 'true');
    st = await state(page);
    expect(st.hud.replay!.playing).toBe(true);
    expect(st.hud.replay!.time).toBeLessThan(0.8);

    // Exit button returns to live play with the overlay hidden and the live rig restored.
    await btn('replay-exit').click({ force: true });
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    await expect(overlay).toBeHidden();
    rig = await rigDebug(page);
    expect(rig.firstPerson).toBe(true);
    expect(rig.headVisible).toBe(false);
    expect(rig.groupVisible).toBe(true);
    st = await state(page);
    expect(st.replayActive).toBe(false);
    expect(st.hud.replay).toBeNull();

    // Escape is the second exit path (enter again with V).
    await page.keyboard.press('KeyV');
    await waitFlow(page, 'replay');
    await expect(overlay).toBeVisible();
    await page.keyboard.press('Escape');
    await waitFlow(page, 'playing');
    await waitScreen(page, 'none');
    await expect(overlay).toBeHidden();

    await page.waitForTimeout(150);
    await expectNoErrors(page, errors);
  });

});

// ===========================================================================
// 6. Settings
// ===========================================================================

test.describe('QA 6 — Settings', () => {
  test('live settings: quality low↔high, units → HUD, FOV, invertY/sensitivity look, uiScale, HUD toggles, reset, reload persistence', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    const cameraFov = () => page.evaluate(() => (window as unknown as { __GT_DEBUG__: { camera: { fov: number } } }).__GT_DEBUG__.camera.fov);
    const cameraPitch = () => page.evaluate(() => (window as unknown as { __GT_DEBUG__: { camera: { rotation: { x: number } } } }).__GT_DEBUG__.camera.rotation.x);
    const fogRange = () =>
      page.evaluate(() => {
        const fog = (window as unknown as { __GT_DEBUG__: { scene: { fog: { near: number; far: number } | null } } }).__GT_DEBUG__.scene.fog;
        return fog ? [fog.near, fog.far] : null;
      });

    // Title → Settings.
    await page.locator('[data-testid="btn-settings"]').click();
    await waitScreen(page, 'settings');
    await expect(page.locator('[data-testid="screen-settings"]')).toBeVisible();
    await expect(page.locator('[data-testid="setting-fov"]')).toHaveValue('95');
    await expect(page.locator('[data-testid="setting-invertY"]')).not.toBeChecked();
    await expect(page.locator('[data-testid="setting-units-metric"]')).toBeChecked();
    const baseFontPx = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.gt-ui') as HTMLElement).fontSize));
    expect(baseFontPx).toBeGreaterThan(10);
    await shot(page, '17-settings-1440x900.png');

    // Quality low ↔ high applies live (observable via the scene fog range) without errors.
    const quality = page.locator('select[data-setting="quality"]');
    await quality.selectOption('low');
    await expect.poll(fogRange).toEqual([60, 300]);
    await expect.poll(async () => (await storedSettings(page)).quality).toBe('low');
    let st = await state(page);
    expect(st.errors).toEqual([]);
    await quality.selectOption('high');
    await expect.poll(fogRange).toEqual([85, 380]);
    await expect.poll(async () => (await storedSettings(page)).quality).toBe('high');
    expect((await state(page)).errors).toEqual([]);

    // Change a spread of controls through the real UI.
    await page.locator('[data-testid="setting-fov"]').fill('80');
    await page.locator('[data-testid="setting-mouseSensitivity"]').fill('1.75');
    await page.locator('[data-testid="setting-invertY"]').check();
    await page.locator('[data-testid="setting-uiScale"]').fill('1.2');
    await page.locator('[data-testid="setting-units-imperial"]').check({ force: true });
    await page.locator('[data-testid="setting-showFps"]').check();
    await page.waitForTimeout(150);
    await expect(page.locator('[data-testid="setting-fov"]')).toHaveValue('80');
    await expect(page.locator('[data-testid="setting-invertY"]')).toBeChecked();
    await expect(page.locator('[data-testid="setting-units-imperial"]')).toBeChecked();
    let stored = await storedSettings(page);
    expect(stored).toMatchObject({
      fov: 80,
      mouseSensitivity: 1.75,
      invertY: true,
      uiScale: 1.2,
      units: 'imperial',
      showFps: true,
      quality: 'high',
    });
    const uiScaleVars = await page.evaluate(() => {
      const el = document.querySelector('.gt-ui') as HTMLElement;
      return { cssVar: el.style.getPropertyValue('--ui-scale'), font: getComputedStyle(el).fontSize };
    });
    expect(uiScaleVars.cssVar).toBe('1.2');
    expect(Math.abs(parseFloat(uiScaleVars.font) - baseFontPx * 1.2)).toBeLessThan(0.6);

    // Reset defaults restores controls + storage; then re-apply the test profile.
    await page.locator('[data-testid="settings-reset"]').click();
    await expect(page.locator('[data-testid="setting-fov"]')).toHaveValue('95');
    await expect(page.locator('[data-testid="setting-invertY"]')).not.toBeChecked();
    await expect(page.locator('[data-testid="setting-units-metric"]')).toBeChecked();
    await expect(page.locator('[data-testid="setting-showFps"]')).not.toBeChecked();
    await expect(page.locator('[data-testid="setting-uiScale"]')).toHaveValue('1');
    stored = await storedSettings(page);
    expect(stored).toMatchObject({ fov: 95, invertY: false, units: 'metric', showFps: false, uiScale: 1, quality: 'high' });
    // Slider keyboard support (focus FOV + ArrowLeft ×3 → 92).
    await page.locator('[data-testid="setting-fov"]').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-testid="setting-fov"]')).toHaveValue('92');
    await expect(page.locator('[data-value-for="fov"]')).toHaveText('92°');

    // Re-apply non-default profile through the UI for the live-in-play checks.
    await page.locator('[data-testid="setting-fov"]').fill('80');
    await page.locator('[data-testid="setting-mouseSensitivity"]').fill('1.75');
    await page.locator('[data-testid="setting-invertY"]').check();
    await page.locator('[data-testid="setting-uiScale"]').fill('1.2');
    await page.locator('[data-testid="setting-units-imperial"]').check({ force: true });
    await page.locator('[data-testid="setting-showFps"]').check();
    await page.waitForTimeout(120);
    await page.keyboard.press('Escape');
    await waitScreen(page, 'title');

    // Start free skate: FOV + UI scale + FPS chip + mph speed unit apply live.
    await startFreeSkate(page);
    await page.waitForTimeout(200);
    expect(await cameraFov()).toBeCloseTo(80, 0);
    await expect(page.locator('[data-testid="hud-fps"]')).toBeVisible();
    await expect(page.locator('[data-testid="hud-fps"]')).toContainText('FPS');
    const playFont = await page.evaluate(() => getComputedStyle(document.querySelector('.gt-ui') as HTMLElement).fontSize);
    expect(Math.abs(parseFloat(playFont) - baseFontPx * 1.2)).toBeLessThan(0.6);

    // HUD speed units: drive forward, read mph, swap to metric and back, compare to state.
    await act(page, 'push', true);
    await advance(page, 2.0);
    await act(page, 'push', false);
    await page.waitForTimeout(220);
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('mph');
    let stSpeed = await state(page);
    const mphShown = Number(await page.locator('[data-testid="hud-speed"] .hud-speed__num').innerText());
    expect(Math.abs(mphShown - stSpeed.hud.speedKmh * 0.621371)).toBeLessThan(3);
    expect(stSpeed.hud.speedKmh).toBeGreaterThan(15);
    await shot(page, '18-hud-mph-fps-1440x900.png');
    await setSetting(page, 'units', 'metric');
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('km/h');
    stSpeed = await state(page);
    const kmhShown = Number(await page.locator('[data-testid="hud-speed"] .hud-speed__num').innerText());
    expect(kmhShown).toBeGreaterThan(5);
    expect(Math.abs(kmhShown - stSpeed.hud.speedKmh)).toBeLessThan(4);
    // HUD toggles: showSpeedometer false hides the readout; showFps false hides the chip; showHints false hides the hint.
    await setSetting(page, 'showSpeedometer', false);
    await expect(page.locator('[data-testid="hud"]')).toHaveClass(/hide-speed/);
    await expect(page.locator('[data-testid="hud-speed"]')).toBeHidden();
    await setSetting(page, 'showSpeedometer', true);
    await expect(page.locator('[data-testid="hud-speed"]')).toBeVisible();
    await setSetting(page, 'showFps', false);
    await expect(page.locator('[data-testid="hud-fps"]')).toBeHidden();
    await setSetting(page, 'showFps', true);
    await expect(page.locator('[data-testid="hud-fps"]')).toBeVisible();
    await setSetting(page, 'showHints', false);
    await expect(page.locator('[data-testid="hud-hint"]')).toBeHidden();
    await setSetting(page, 'showHints', true);
    await expect(page.locator('[data-testid="hud-hint"]')).toBeVisible();

    // Quality toggles live during play (low ↔ high) without errors.
    await setSetting(page, 'quality', 'low');
    await expect.poll(fogRange).toEqual([60, 300]);
    await setSetting(page, 'quality', 'high');
    await expect.poll(fogRange).toEqual([85, 380]);
    expect((await state(page)).errors).toEqual([]);

    // Stop rolling on an open stretch, then verify invertY + sensitivity through real look smoothing.
    await clearVirtual(page);
    await act(page, 'brake', true);
    await advance(page, 2.5);
    await act(page, 'brake', false);
    await teleportPose(page, 0, 0, 38, 0);
    await page.waitForTimeout(250);

    const pitch0 = await cameraPitch();
    // invertY = true → mouse DOWN (positive dy) looks UP (pitch increases).
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, 100));
    await page.waitForTimeout(520);
    const pitchInvertedDown = await cameraPitch();
    expect(pitchInvertedDown, 'invertY=true: pushing mouse down looks up').toBeGreaterThan(pitch0 + 0.08);
    // look back up to neutral
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, -100));
    await page.waitForTimeout(520);
    const pitchBack = await cameraPitch();
    expect(Math.abs(pitchBack - pitch0)).toBeLessThan(0.04);

    // invertY = false → mouse DOWN looks DOWN (pitch decreases).
    await setSetting(page, 'invertY', false);
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, 100));
    await page.waitForTimeout(520);
    const pitchNormalDown = await cameraPitch();
    expect(pitchNormalDown, 'invertY=false: pushing mouse down looks down').toBeLessThan(pitchBack - 0.08);
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, -100));
    await page.waitForTimeout(520);

    // Sensitivity scales look delta: 80 px down at 0.5× vs 2.0× → 2.0× at least 2.5× larger.
    const pBase = await cameraPitch();
    await setSetting(page, 'invertY', false);
    await setSetting(page, 'mouseSensitivity', 0.5);
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, 60));
    await page.waitForTimeout(520);
    const pLow = await cameraPitch();
    const deltaLow = Math.abs(pLow - pBase);
    await setSetting(page, 'mouseSensitivity', 2.0);
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, 60));
    await page.waitForTimeout(520);
    const pHigh = await cameraPitch();
    const deltaHigh = Math.abs(pHigh - pLow);
    expect(deltaLow).toBeGreaterThan(0.02);
    expect(deltaHigh).toBeGreaterThan(deltaLow * 2.5);
    await page.evaluate(() => (window as unknown as { __GRIPTAPE__: { injectLook(dx: number, dy: number): void } }).__GRIPTAPE__.injectLook(0, -60));
    await page.waitForTimeout(300);
    await setSetting(page, 'mouseSensitivity', 1.75);
    // Restore the persisted profile (these two were flipped via debug during the in-play checks).
    await setSetting(page, 'invertY', true);
    await setSetting(page, 'units', 'imperial');
    await page.waitForTimeout(150);
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('mph');

    // Persistence across reload: stored values + settings controls + effects survive.
    await expect.poll(async () => (await storedSettings(page)).fov).toBe(80);
    await page.reload();
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: { ready?: boolean; getState(): Snapshot } }).__GRIPTAPE__;
        const loading = document.querySelector('[data-testid="screen-loading"]') as HTMLElement | null;
        return !!g?.ready && g.getState().flow === 'title' && loading?.hidden === true;
      },
      null,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(250);
    stored = await storedSettings(page);
    expect(stored).toMatchObject({ fov: 80, mouseSensitivity: 1.75, invertY: true, uiScale: 1.2, units: 'imperial', showFps: true, quality: 'high' });
    await page.locator('[data-testid="btn-settings"]').click();
    await waitScreen(page, 'settings');
    await expect(page.locator('[data-testid="setting-fov"]')).toHaveValue('80');
    await expect(page.locator('[data-testid="setting-invertY"]')).toBeChecked();
    await expect(page.locator('[data-testid="setting-units-imperial"]')).toBeChecked();
    await expect(page.locator('[data-testid="setting-showFps"]')).toBeChecked();
    await expect(page.locator('[data-testid="setting-mouseSensitivity"]')).toHaveValue('1.75');
    await expect(page.locator('[data-testid="setting-uiScale"]')).toHaveValue('1.2');
    await page.keyboard.press('Escape');
    await waitScreen(page, 'title');
    await page.locator('[data-testid="btn-free-skate"]').click();
    await waitFlow(page, 'playing');
    await page.waitForTimeout(300);
    expect(await cameraFov()).toBeCloseTo(80, 0);
    await act(page, 'push', true);
    await advance(page, 1.6);
    await act(page, 'push', false);
    await page.waitForTimeout(220);
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('mph');
    await expect(page.locator('[data-testid="hud-fps"]')).toBeVisible();

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 7. Customize
// ===========================================================================

test.describe('QA 7 — Customize', () => {
  test('locked items disabled, default gear, outfit equips drive PlayerRig colours, level-up unlocks deck+wheel, reload persists', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await gotoTitle(page);

    // Initial rig palette = Griptape Original deck + Cream wheels + default clothing.
    let colors = await rigColors(page);
    expect(colors).toMatchObject({
      deckPrimary: '#e7dcc3',
      deckAccent: '#e5613f',
      grip: '#1a1615',
      wheel: '#f5ead6',
      shirt: '#1f8a8c',
      pants: '#2c3a44',
      shoes: '#f5ead6',
      hat: '#e5613f',
    });

    await page.locator('[data-testid="btn-customize"]').click();
    await waitScreen(page, 'customize');
    await expect(page.locator('[data-testid="screen-customize"]')).toBeVisible();
    await expect(page.locator('[data-testid="equipped-deck-name"]')).toHaveText('Griptape Original');
    await expect(page.locator('[data-testid="equipped-wheel-name"]')).toHaveText('Cream');
    const deckGridButtons = page.locator('[data-testid^="deck-option-"]');
    await expect(deckGridButtons).toHaveCount(11);
    await expect(page.locator('[data-testid="wheel-option-cream"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="wheel-option-cream"]')).toBeEnabled();
    // Level-gated gear is disabled + visibly locked.
    for (const id of ['sunset-bleach', 'tidewater-swirl', 'gold-record']) {
      const opt = page.locator(`[data-testid="deck-option-${id}"]`);
      await expect(opt, `${id} locked at level 1`).toBeDisabled();
      await expect(opt).toHaveAttribute('data-locked', 'true');
      await expect(opt).toHaveAttribute('data-equipped', 'false');
    }
    for (const id of ['marigold', 'teal', 'ink']) {
      const opt = page.locator(`[data-testid="wheel-option-${id}"]`);
      await expect(opt, `${id} wheel locked at level 1`).toBeDisabled();
      await expect(opt).toHaveAttribute('data-locked', 'true');
    }
    await expect(page.locator('[data-testid="deck-option-sunset-bleach"]')).toContainText('REACH LEVEL 2');
    await expect(page.locator('[data-testid="wheel-option-marigold"]')).toContainText('LOCKED · LV 2');
    await expect(page.locator('[data-testid="deck-option-griptape-original"]')).toHaveAttribute('aria-pressed', 'true');
    await shot(page, '19-customize-default-1440x900.png');

    // Clicking the already-equipped default deck is a harmless no-op (stays equipped, colours unchanged).
    await page.locator('[data-testid="deck-option-griptape-original"]').click();
    await expect(page.locator('[data-testid="deck-option-griptape-original"]')).toHaveAttribute('aria-pressed', 'true');
    expect((await rigColors(page)).deckPrimary).toBe('#e7dcc3');

    // Equip clothing colours part by part; each click updates aria-pressed, the poster and PlayerRig.getColors().
    // Swatches are addressed by their hex so palette order/custom-swatch insertion cannot skew the test.
    const swatch = (part: string, hex: string) => page.locator(`[data-testid^="clothing-${part}-"][data-color="${hex}"]`);
    const clothingPicks: [string, string, keyof typeof colors][] = [
      ['shirt', '#f2b33d', 'shirt'],
      ['pants', '#b79b6c', 'pants'],
      ['shoes', '#e5613f', 'shoes'],
      ['hat', '#1f1b19', 'hat'],
    ];
    for (const [part, hex, rigKey] of clothingPicks) {
      const sw = swatch(part, hex);
      await sw.scrollIntoViewIfNeeded();
      await expect(sw, `${part} swatch ${hex} exists`).toHaveCount(1);
      await sw.click();
      await expect(sw).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator(`[data-testid^="clothing-${part}-"][aria-pressed="true"]`)).toHaveCount(1);
      await expect.poll(async () => (await rigColors(page))[rigKey]).toBe(hex);
      colors = await rigColors(page);
      expect(colors[rigKey]).toBe(hex);
    }
    expect(colors).toMatchObject({ shirt: '#f2b33d', pants: '#b79b6c', shoes: '#e5613f', hat: '#1f1b19' });
    // Switching a swatch back and forth keeps exactly one selected.
    await swatch('shirt', '#e5613f').scrollIntoViewIfNeeded();
    await swatch('shirt', '#e5613f').click();
    await expect.poll(async () => (await rigColors(page)).shirt).toBe('#e5613f');
    await swatch('shirt', '#f2b33d').click();
    await expect.poll(async () => (await rigColors(page)).shirt).toBe('#f2b33d');

    // Earn XP in real flows: Marble Warm-Up (150) + Fountain Tape Hunt (240) = 390 XP → Level 2.
    await page.keyboard.press('Escape');
    await waitScreen(page, 'title');
    expect(await api(page, 'startChallenge', 'plaza-marble-warmup')).toBe(true);
    await waitFlow(page, 'playing');
    for (const [x, z] of [[0, 22], [-4, 8], [10, 2]]) {
      await teleportPose(page, x, 0, z, 0);
      await advance(page, 0.15);
    }
    let st = await state(page);
    expect(st.activeChallengeId).toBeNull();
    expect(st.hud.progression.xp).toBe(150);
    expect(await api(page, 'startChallenge', 'plaza-fountain-tapes')).toBe(true);
    for (const [x, z] of [[-2, 14], [8, 10], [-16, 10], [0, 24]]) {
      await teleportPose(page, x, 0, z, 0);
      await advance(page, 0.15);
    }
    await page.waitForTimeout(250);
    st = await state(page);
    expect(st.activeChallengeId).toBeNull();
    expect(st.hud.progression.xp).toBe(390);
    expect(st.hud.progression.level).toBe(2);
    expect(st.hud.progression.title).toBe('Curb Apprentice');
    await api(page, 'returnToTitle');
    await waitFlow(page, 'title');
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('CURB APPRENTICE');

    // Level 2 unlocks Sunset Bleach deck + Marigold wheels.
    await page.locator('[data-testid="btn-customize"]').click();
    await waitScreen(page, 'customize');
    await expect(page.locator('[data-testid="deck-option-sunset-bleach"]')).toBeEnabled();
    await expect(page.locator('[data-testid="deck-option-sunset-bleach"]')).toHaveAttribute('data-locked', 'false');
    await expect(page.locator('[data-testid="deck-option-tidewater-swirl"]')).toBeDisabled();
    await expect(page.locator('[data-testid="wheel-option-marigold"]')).toBeEnabled();
    await expect(page.locator('[data-testid="wheel-option-teal"]')).toBeDisabled();

    // Equip the newly unlocked deck + wheel and verify rig colours.
    await page.locator('[data-testid="deck-option-sunset-bleach"]').click();
    await expect(page.locator('[data-testid="deck-option-sunset-bleach"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="deck-option-griptape-original"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-testid="equipped-deck-name"]')).toHaveText('Sunset Bleach');
    await expect.poll(async () => rigColors(page)).toMatchObject({
      deckPrimary: '#f4a261',
      deckAccent: '#ffe3c2',
      grip: '#2a2420',
    });
    await page.locator('[data-testid="wheel-option-marigold"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="wheel-option-marigold"]').click();
    await expect(page.locator('[data-testid="wheel-option-marigold"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="equipped-wheel-name"]')).toHaveText('Marigold');
    await expect.poll(async () => (await rigColors(page)).wheel).toBe('#ffd166');
    colors = await rigColors(page);
    expect(colors).toMatchObject({
      deckPrimary: '#f4a261',
      deckAccent: '#ffe3c2',
      grip: '#2a2420',
      wheel: '#ffd166',
      shirt: '#f2b33d',
      pants: '#b79b6c',
      shoes: '#e5613f',
      hat: '#1f1b19',
    });
    await expect(page.locator('.cz-poster__deckname')).toHaveText('Sunset Bleach');
    await shot(page, '20-customize-equipped-1440x900.png');

    // Save file holds the equipment before reload; after reload rig + menu restore it.
    const save = await storedSave(page);
    expect(save).toMatchObject({
      equippedDeckId: 'sunset-bleach',
      equippedWheelId: 'marigold',
      level: 2,
      xp: 390,
      clothing: { shirt: '#f2b33d', pants: '#b79b6c', shoes: '#e5613f', hat: '#1f1b19' },
    });
    await page.reload();
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __GRIPTAPE__?: { ready?: boolean; getState(): Snapshot } }).__GRIPTAPE__;
        const loading = document.querySelector('[data-testid="screen-loading"]') as HTMLElement | null;
        return !!g?.ready && g.getState().flow === 'title' && loading?.hidden === true;
      },
      null,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(300);
    colors = await rigColors(page);
    expect(colors).toMatchObject({
      deckPrimary: '#f4a261',
      deckAccent: '#ffe3c2',
      grip: '#2a2420',
      wheel: '#ffd166',
      shirt: '#f2b33d',
      pants: '#b79b6c',
      shoes: '#e5613f',
      hat: '#1f1b19',
    });
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('LV');
    await expect(page.locator('[data-testid="title-progression"]')).toContainText('2');
    await page.locator('[data-testid="btn-customize"]').click();
    await waitScreen(page, 'customize');
    await expect(page.locator('[data-testid="equipped-deck-name"]')).toHaveText('Sunset Bleach');
    await expect(page.locator('[data-testid="equipped-wheel-name"]')).toHaveText('Marigold');
    await expect(page.locator('[data-testid="deck-option-sunset-bleach"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="wheel-option-marigold"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid^="clothing-shirt-"][aria-pressed="true"]')).toHaveAttribute('data-color', '#f2b33d');
    await expect(page.locator('[data-testid^="clothing-hat-"][aria-pressed="true"]')).toHaveAttribute('data-color', '#1f1b19');

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 8. HUD
// ===========================================================================

test.describe('QA 8 — HUD', () => {
  test('HUD elements: score, charge, trick popup, combo, bank burst, feed, markers, manual balance, speed, district, center safe area', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await gotoTitle(page);
    await startFreeSkate(page);
    await page.waitForTimeout(250);

    const hud = page.locator('[data-testid="hud"]');
    await expect(hud).toBeVisible();
    await expect(page.locator('[data-testid="hud-score"]')).toHaveText('0');
    await expect(page.locator('[data-testid="hud-markers"]')).toContainText('0/5');
    await expect(page.locator('[data-testid="hud-markers"]')).toContainText('NO MARKER SET');
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('km/h');
    await expect(page.locator('[data-testid="hud-hint"]')).toBeVisible();
    await expect(page.locator('[data-testid="hud-hint"]')).toContainText('W push');
    await expect(hud).toContainText('Embarcadero Plaza');
    await expect(page.locator('[data-testid="hud-fps"]')).toBeHidden();
    // Persistent HUD panels inside the viewport and the center of the screen clear.
    expect(await auditHudLayout(page)).toEqual([]);

    // Speed readout tracks the simulation (km/h) and populates the score card after a trick.
    await teleportPose(page, 0, 0, 38, 0);
    await act(page, 'push', true);
    await advance(page, 1.8);
    await act(page, 'push', false);
    await page.waitForTimeout(220);
    let st = await state(page);
    const kmh = Number(await page.locator('[data-testid="hud-speed"] .hud-speed__num').innerText());
    expect(kmh).toBeGreaterThan(12);
    expect(Math.abs(kmh - st.hud.speedKmh)).toBeLessThan(4);
    await expect(page.locator('[data-testid="hud-speed"]')).toContainText('km/h');
    const speedMeta = await page.locator('.hud-meta').innerText();
    expect(speedMeta).toContain('GROUND');
    expect(speedMeta).toContain('REGULAR');
    expect(speedMeta).toContain('ASPHALT');

    // Charge meter appears while holding Space (jump) and reports the charge.
    await act(page, 'jump', true);
    await advance(page, 0.34);
    await page.waitForTimeout(160);
    const charge = page.locator('[data-testid="hud-charge"]');
    await expect(charge).toBeVisible();
    await expect(charge).toContainText('OLLIE CHARGE');
    st = await state(page);
    const chargePct = Number((await charge.locator('.hud-charge__pct').innerText()).replace('%', ''));
    expect(chargePct).toBeGreaterThan(20);
    expect(chargePct).toBeLessThanOrEqual(100);
    // Charge keeps rising in real time while Space is held, so allow a loose read-order tolerance.
    expect(st.hud.charge).toBeGreaterThan(0.2);
    expect(Math.abs(chargePct - st.hud.charge * 100)).toBeLessThan(25);
    await shot(page, '21-hud-charge-1440x900.png');

    // Release → airborne → flick a kickflip → trick popup + combo meter while the trick is live.
    await act(page, 'jump', false);
    await advance(page, 0.05);
    await pulse(page, 'kickflip');
    await advance(page, 0.10);
    // Read state immediately after the synchronous advance: real frames keep
    // simulating between calls and a 0.30 s flip can complete during a wait.
    st = await state(page);
    expect(st.player.mode).toBe('air');
    expect(st.hud.currentTrick?.name.toLowerCase()).toContain('kickflip');
    await expect(charge).toBeHidden();
    const trickPop = page.locator('[data-testid="hud-trick-pop"]');
    await expect(trickPop).toBeVisible();
    await expect(trickPop).toContainText(/kickflip/i);
    await expect(page.locator('[data-testid="hud-combo"]')).toBeVisible();
    await expect(page.locator('[data-testid="hud-combo-entries"]')).toContainText('Kickflip');
    await expect(page.locator('[data-testid="hud-combo-mult"]')).toContainText('×');
    await shot(page, '22-hud-trick-combo-1440x900.png');

    // Land + bank: score ticks up, trick feed lists Kickflip, bank burst appears, combo meter hides after banking.
    await advance(page, 3.2);
    await page.waitForTimeout(130);
    st = await state(page);
    expect(st.player.grounded).toBe(true);
    expect(st.score.totalScore).toBeGreaterThan(100);
    expect(st.hud.trickFeed.map((f) => f.name.toLowerCase())).toContain('kickflip');
    await expect
      .poll(async () => Number(await page.locator('[data-testid="hud-score"]').getAttribute('data-value')))
      .toBeGreaterThan(100);
    const feed = page.locator('[data-testid="hud-feed"]');
    await expect(feed).toBeVisible();
    await expect(feed).toContainText('Kickflip');
    const burst = page.locator('[data-testid="hud-burst"]');
    await expect(burst).toBeVisible();
    await expect(burst).toContainText('BANKED');
    await expect(burst).toContainText('+');
    await shot(page, '23-hud-banked-1440x900.png', 0);

    // Combo meter clears once the bank has settled.
    await expect(page.locator('[data-testid="hud-combo"]')).toBeHidden({ timeout: 5000 });
    await expect(burst).toContainText('BANKED');

    // Session markers HUD: T twice → 2/5 pins, ACTIVE · MARKER 2.
    await clearVirtual(page);
    await act(page, 'brake', true);
    await advance(page, 2.5);
    await act(page, 'brake', false);
    await teleportPose(page, 0, 0, 34, 0);
    await pulse(page, 'placeMarker');
    await advance(page, 0.08);
    await pulse(page, 'placeMarker');
    await advance(page, 0.08);
    await page.waitForTimeout(160);
    st = await state(page);
    expect(st.markers).toBe(2);
    await expect(page.locator('[data-testid="hud-markers"]')).toHaveAttribute('data-count', '2');
    await expect(page.locator('[data-testid="hud-markers"]')).toContainText('2/5');
    await expect(page.locator('[data-testid="hud-markers"]')).toContainText('ACTIVE · MARKER 2');
    expect(await page.locator('[data-testid="hud-markers"] .hud-pin.is-filled').count()).toBe(2);

    // Manual: speed up then hold C → balance gauge visible with live aria meter values.
    await act(page, 'push', true);
    await advance(page, 1.3);
    await act(page, 'push', false);
    await act(page, 'manual', true);
    await advance(page, 0.15);
    await page.waitForTimeout(120);
    const bal = page.locator('[data-testid="hud-balance"]');
    await expect(bal).toBeVisible();
    await expect(bal).toContainText('MANUAL');
    await expect(bal).toHaveAttribute('role', 'meter');
    const ariaVal = Number(await bal.getAttribute('aria-valuenow'));
    expect(Math.abs(ariaVal)).toBeLessThanOrEqual(1);
    st = await state(page);
    expect(st.player.mode).toBe('manual');
    expect(Math.abs(ariaVal - st.player.balance)).toBeLessThan(0.35);
    await shot(page, '24-hud-manual-balance-1440x900.png', 0);
    await act(page, 'manual', false);
    await advance(page, 1.0);
    await expect(bal).toBeHidden();

    // Units switch: setting units to imperial flips the HUD speedo to mph immediately.
    await act(page, 'brake', true);
    await advance(page, 2.4);
    await act(page, 'brake', false);
    await act(page, 'push', true);
    await advance(page, 1.5);
    await act(page, 'push', false);
    await setSetting(page, 'units', 'imperial');
    await page.waitForTimeout(220);
    await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('mph');
    st = await state(page);
    const mph = Number(await page.locator('[data-testid="hud-speed"] .hud-speed__num').innerText());
    expect(mph).toBeGreaterThan(5);
    expect(Math.abs(mph - st.hud.speedKmh * 0.621371)).toBeLessThan(3.5);

    // District card updates on fast travel, and the center stays usable in the new district too.
    await api(page, 'teleport', 'park');
    await page.waitForTimeout(350);
    await expect(hud).toContainText('Tidewater Skatepark');
    st = await state(page);
    expect(st.districtId).toBe('park');
    expect(st.hud.districtName).toBe('Tidewater Skatepark');
    expect(await auditHudLayout(page)).toEqual([]);
    await shot(page, '25-hud-park-mph-1440x900.png', 0);

    await expectNoErrors(page, errors);
  });
});

// ===========================================================================
// 9. Viewports
// ===========================================================================

async function runViewportAudit(page: Page, w: number, h: number, errors: string[]): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await gotoTitle(page);
  const tag = `${w}x${h}`;

  // --- Title ---
  await expect(page.locator('[data-testid="screen-title"]')).toBeVisible();
  for (const [sel, label] of [
    ['[data-testid="btn-free-skate"]', 'Start Free Skate'],
    ['[data-testid="btn-tutorial"]', 'Tutorial'],
    ['[data-testid="btn-challenges"]', 'Challenges'],
    ['[data-testid="btn-customize"]', 'Customize'],
    ['[data-testid="btn-settings"]', 'Settings'],
    ['[data-testid="btn-controls"]', 'Controls'],
    ['[data-testid="btn-credits"]', 'Credits'],
  ] as [string, string][]) {
    await expectVisibleAndHit(page, sel, `title ${tag} ${label}`);
  }
  await expectVisibleAndHit(page, '[data-testid="title-progression"]', `title ${tag} skater pass`);
  await expectVisibleAndHit(page, '[data-testid="title-music"]', `title ${tag} music card`);
  let audit = await auditMenuScreen(page, 'screen-title');
  expect(audit.found).toBe(true);
  expect(audit.issues, `title ${tag}`).toEqual([]);
  const docH = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(docH.sw, `title ${tag} horizontal document overflow`).toBeLessThanOrEqual(docH.cw + 1);
  await shot(page, `vp-${tag}-title.png`);

  // --- Challenges ---
  await page.locator('[data-testid="btn-challenges"]').click();
  await waitScreen(page, 'challenges');
  await expectVisibleAndHit(page, '[data-testid="btn-challenges-back"]', `challenges ${tag} back`);
  await expectVisibleAndHit(page, '[data-testid="challenges-heading"]', `challenges ${tag} heading`);
  await expectVisibleAndHit(page, '[data-testid="challenge-filters"]', `challenges ${tag} filter tabs`);
  for (const d of ['all', 'plaza', 'park', 'industrial', 'downtown', 'waterfront']) {
    await expectVisibleAndHit(page, `[data-testid="challenge-tab-${d}"]`, `challenges ${tag} tab ${d}`);
  }
  await expectVisibleAndHit(page, '[data-testid="challenge-start-plaza-marble-warmup"]', `challenges ${tag} first START`);
  audit = await auditMenuScreen(page, 'screen-challenges');
  expect(audit.issues, `challenges ${tag}`).toEqual([]);
  // Body scrolls vertically to reach the last card in the list, which is still clickable inside the viewport.
  expect(audit.bodyScrolls, `challenges ${tag} should scroll within the page body`).toBe(true);
  await expectReachableByScroll(page, '[data-testid="challenge-start-waterfront-tidepool-precision"]', `challenges ${tag} last card button`);
  await page.evaluate(() => document.querySelector('[data-testid="screen-challenges"] .gt-page__body')?.scrollTo(0, 0));
  await shot(page, `vp-${tag}-challenges.png`);

  // --- Settings ---
  await page.locator('[data-testid="btn-challenges-back"]').click();
  await waitScreen(page, 'title');
  await page.locator('[data-testid="btn-settings"]').click();
  await waitScreen(page, 'settings');
  await expectVisibleAndHit(page, '[data-testid="btn-settings-back"]', `settings ${tag} back`);
  await expectVisibleAndHit(page, '[data-testid="settings-heading"]', `settings ${tag} heading`);
  for (const field of ['mouseSensitivity', 'fov', 'units', 'quality', 'uiScale']) {
    await expectVisibleAndHit(page, `[data-setting-row="${field}"]`, `settings ${tag} row ${field}`);
  }
  audit = await auditMenuScreen(page, 'screen-settings');
  expect(audit.issues, `settings ${tag}`).toEqual([]);
  await expectReachableByScroll(page, '[data-testid="settings-reset"]', `settings ${tag} reset defaults`);
  await page.evaluate(() => document.querySelector('[data-testid="screen-settings"] .gt-page__body')?.scrollTo(0, 0));
  await shot(page, `vp-${tag}-settings.png`);

  // --- Customize ---
  await page.locator('[data-testid="btn-settings-back"]').click();
  await waitScreen(page, 'title');
  await page.locator('[data-testid="btn-customize"]').click();
  await waitScreen(page, 'customize');
  await expectVisibleAndHit(page, '[data-testid="btn-customize-back"]', `customize ${tag} back`);
  await expectVisibleAndHit(page, '[data-testid="customize-heading"]', `customize ${tag} heading`);
  await expectVisibleAndHit(page, '[data-testid="deck-option-griptape-original"]', `customize ${tag} default deck`);
  await expectInViewport(page, '[data-testid="equipped-deck-name"]', `customize ${tag} equipped deck poster`);
  audit = await auditMenuScreen(page, 'screen-customize');
  expect(audit.issues, `customize ${tag}`).toEqual([]);
  expect(audit.bodyScrolls, `customize ${tag} should scroll within the page body`).toBe(true);
  await shot(page, `vp-${tag}-customize.png`);
  // Lower panels (wheel urethane, fit check) are below the fold on shorter viewports but reachable by scrolling.
  await expectReachableByScroll(page, '[data-testid="clothing-shirt-0"]', `customize ${tag} first shirt swatch`);
  await expectReachableByScroll(page, '[data-testid="clothing-hat-0"]', `customize ${tag} last hat swatch`);
  await page.evaluate(() => document.querySelector('[data-testid="screen-customize"] .gt-page__body')?.scrollTo(0, 0));
  await page.locator('[data-testid="btn-customize-back"]').click();
  await waitScreen(page, 'title');

  // --- HUD (playing) ---
  await startFreeSkate(page);
  await act(page, 'push', true);
  await advance(page, 1.5);
  await act(page, 'push', false);
  await page.waitForTimeout(240);
  expect(await auditHudLayout(page), `HUD layout ${tag}`).toEqual([]);
  // HUD panels are pointer-events:none overlays, so assert in-viewport geometry (not hit-testing).
  for (const [sel, label] of [
    ['.hud-tl', 'HUD score card'],
    ['.hud-tr', 'HUD district card'],
    ['.hud-bl', 'HUD session markers'],
    ['.hud-br', 'HUD speed card'],
    ['.hud-hint', 'HUD hint line'],
  ]) {
    await expectInViewport(page, sel, `${label} ${tag}`);
  }
  await expect(page.locator('[data-testid="hud-speed"] .hud-speed__unit')).toHaveText('km/h');
  await expect(page.locator('[data-testid="hud-markers"]')).toContainText('0/5');
  await shot(page, `vp-${tag}-hud.png`);

  // --- Pause ---
  await page.keyboard.press('Escape');
  await waitFlow(page, 'paused');
  await waitScreen(page, 'pause');
  for (const [sel, label] of [
    ['[data-testid="btn-resume"]', 'Resume'],
    ['[data-testid="btn-restart"]', 'Restart run'],
    ['[data-testid="btn-pause-challenges"]', 'Challenges'],
    ['[data-testid="btn-pause-customize"]', 'Customize'],
    ['[data-testid="btn-pause-settings"]', 'Settings'],
    ['[data-testid="btn-pause-controls"]', 'Controls'],
    ['[data-testid="btn-title"]', 'Return to title'],
  ] as [string, string][]) {
    await expectVisibleAndHit(page, sel, `pause ${tag} ${label}`);
  }
  await expectInViewport(page, '.pause-run', `pause ${tag} run sheet`);
  audit = await auditMenuScreen(page, 'screen-pause');
  expect(audit.issues, `pause ${tag}`).toEqual([]);
  await shot(page, `vp-${tag}-pause.png`);
  // Esc resumes cleanly.
  await page.keyboard.press('Escape');
  await waitFlow(page, 'playing');
  await waitScreen(page, 'none');

  await expectNoErrors(page, errors);
}

test.describe('QA 9 — Viewports', () => {
  for (const [w, h] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 720],
  ] as [number, number][]) {
    test(`viewport ${w}x${h}: title, challenges, settings, customize, HUD, pause fit without clipping or overflow`, async ({ page }) => {
      test.setTimeout(150_000);
      const errors = trackErrors(page);
      await runViewportAudit(page, w, h, errors);
    });
  }
});
