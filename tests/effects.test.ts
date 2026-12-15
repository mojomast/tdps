import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { BoardState, PlayerState, QualityLevel, Vec3 } from '../src/contracts';
import { EventBus } from '../src/core/EventBus';
import {
  EFFECTS_MAX_SPEED_LINES,
  EffectsSystem,
  getEffectsQualityConfig,
  type EffectsStats,
} from '../src/effects';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: v3(),
    velocity: v3(),
    yaw: 0,
    forwardSpeed: 0,
    speed: 0,
    mode: 'ground',
    grounded: true,
    groundNormal: v3(0, 1, 0),
    surface: 'concrete',
    crouch: 0,
    jumpCharge: 0,
    airTime: 0,
    coyoteTime: 0,
    jumpBuffer: 0,
    landingCompression: 0,
    bailTimer: 0,
    switchStance: false,
    pushing: false,
    braking: false,
    sliding: false,
    balance: 0,
    balanceDanger: 0,
    grindTargetId: null,
    manualKind: 'none',
    distance: 0,
    stanceVisual: 'regular',
    ...overrides,
  };
}

function makeBoard(overrides: Partial<BoardState> = {}): BoardState {
  return {
    position: v3(0, 0.095, 0),
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    velocity: v3(),
    flipAngle: 0,
    shoveAngle: 0,
    pitch: 0,
    roll: 0,
    activeTrickId: null,
    flipProgress: 0,
    shoveProgress: 0,
    grabAmount: 0,
    footFlick: 0,
    separated: false,
    ...overrides,
  };
}

function makeCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(95, 16 / 9, 0.045, 430);
  camera.position.set(0, 1.66, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

const DT = 1 / 60;

function tick(
  fx: EffectsSystem,
  frames: number,
  player: Readonly<PlayerState>,
  board: Readonly<BoardState>,
  camera?: THREE.Camera,
): void {
  for (let i = 0; i < frames; i++) fx.update(DT, player, board, camera);
}

function expectBounded(stats: EffectsStats): void {
  expect(Number.isFinite(stats.totalActive)).toBe(true);
  expect(stats.dustActive).toBeGreaterThanOrEqual(0);
  expect(stats.dustActive).toBeLessThanOrEqual(stats.dustCapacity);
  expect(stats.sparksActive).toBeLessThanOrEqual(stats.sparksCapacity);
  expect(stats.glowActive).toBeLessThanOrEqual(stats.glowCapacity);
  expect(stats.ringsActive).toBeLessThanOrEqual(stats.ringsCapacity);
  expect(stats.speedLinesActive).toBeLessThanOrEqual(stats.speedLineCapacity);
  expect(stats.totalActive).toBe(
    stats.dustActive +
      stats.sparksActive +
      stats.glowActive +
      stats.ringsActive +
      stats.speedLinesActive,
  );
}

function expectFiniteChildren(fx: EffectsSystem): void {
  for (const child of fx.group.children) {
    expect(Number.isFinite(child.position.x + child.position.y + child.position.z)).toBe(true);
    expect(Number.isFinite(child.matrix.elements[0] + child.matrix.elements[5])).toBe(true);
  }
}

// ---------------------------------------------------------------------------
// Construction & quality
// ---------------------------------------------------------------------------

describe('EffectsSystem — construction and quality', () => {
  it('constructs headlessly without document, attaches to scene and scales pool capacities', () => {
    expect(typeof document).toBe('undefined');
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events);

    expect(fx.group).toBeInstanceOf(THREE.Group);
    expect(scene.children).toContain(fx.group);
    expect(fx.group.children.length).toBeGreaterThan(0);
    expect(fx.getQuality()).toBe('high');

    const initial = fx.getStats();
    expect(initial.quality).toBe('high');
    expect(initial.disposed).toBe(false);
    expect(initial.totalActive).toBe(0);
    expect(initial.dustCapacity).toBe(320);
    expect(initial.sparksCapacity).toBe(260);
    expect(initial.glowCapacity).toBe(120);
    expect(initial.ringsCapacity).toBe(12);
    expect(initial.speedLineCapacity).toBe(15);
    expectFiniteChildren(fx);

    const expected: Record<
      QualityLevel,
      readonly [number, number, number, number, number, number]
    > = {
      low: [80, 65, 30, 3, 0, 0.25],
      medium: [176, 143, 66, 7, 8, 0.55],
      high: [320, 260, 120, 12, 15, 1],
      ultra: [416, 338, 156, 16, 20, 1.3],
    };

    for (const q of ['low', 'medium', 'high', 'ultra'] as QualityLevel[]) {
      fx.setQuality(q);
      const cfg = getEffectsQualityConfig(q);
      expect([
        cfg.dust,
        cfg.sparks,
        cfg.glow,
        cfg.rings,
        cfg.speedLines,
        cfg.rateScale,
      ]).toEqual(expected[q]);

      const st = fx.getStats();
      expect(st.quality).toBe(q);
      expect(st.dustCapacity).toBe(cfg.dust);
      expect(st.sparksCapacity).toBe(cfg.sparks);
      expect(st.glowCapacity).toBe(cfg.glow);
      expect(st.ringsCapacity).toBe(cfg.rings);
      expect(st.speedLineCapacity).toBe(cfg.speedLines);
      expectBounded(st);
    }

    fx.dispose();
    expect(scene.children).not.toContain(fx.group);
    expect(fx.getStats().disposed).toBe(true);
  });

  it('uses 25 / 55 / 100 / 130 percent particle budgets and clamps speed lines', () => {
    const high = getEffectsQualityConfig('high');
    const low = getEffectsQualityConfig('low');
    const medium = getEffectsQualityConfig('medium');
    const ultra = getEffectsQualityConfig('ultra');

    expect(low.dust / high.dust).toBeCloseTo(0.25, 5);
    expect(medium.dust / high.dust).toBeCloseTo(0.55, 5);
    expect(ultra.dust / high.dust).toBeCloseTo(1.3, 5);
    expect(low.sparks / high.sparks).toBeCloseTo(0.25, 5);
    expect(medium.glow / high.glow).toBeCloseTo(0.55, 5);
    expect(ultra.rings / high.rings).toBeCloseTo(1.3, 1);

    expect(low.speedLines).toBe(0);
    expect(low.speedLineOpacity).toBe(0);
    expect(medium.speedLines).toBeGreaterThanOrEqual(8);
    expect(high.speedLines).toBeGreaterThanOrEqual(8);
    expect(ultra.speedLines).toBeLessThanOrEqual(EFFECTS_MAX_SPEED_LINES);
    expect(EFFECTS_MAX_SPEED_LINES).toBeLessThanOrEqual(20);

    // Invalid runtime quality falls back to high instead of throwing.
    expect(getEffectsQualityConfig('bogus' as QualityLevel).quality).toBe('high');
  });

  it('accepts an explicit quality constructor argument', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'low');
    expect(fx.getQuality()).toBe('low');
    const st = fx.getStats();
    expect(st.dustCapacity).toBe(80);
    expect(st.speedLineCapacity).toBe(0);
    fx.dispose();
  });
});

// ---------------------------------------------------------------------------
// Event bursts, continuous effects and lifetimes
// ---------------------------------------------------------------------------

describe('EffectsSystem — events and continuous effects', () => {
  it('handles land / grind:start / bail events with bounded pools and all effects expire', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'high');
    const restPlayer = makePlayer();
    const restBoard = makeBoard();

    fx.update(DT, restPlayer, restBoard, camera);

    // Landing: clean heavy landing -> dust burst + soft ring + flash ring.
    events.emit('player:land', {
      impact: 8.2,
      clean: true,
      surface: 'concrete',
      position: v3(0, 0, -1.5),
      airTime: 0.95,
      rotationResidual: 0.02,
    });
    let st = fx.getStats();
    expect(st.dustActive).toBeGreaterThan(0);
    expect(st.ringsActive).toBe(2);
    expectBounded(st);

    tick(fx, 6, restPlayer, restBoard, camera);
    expectFiniteChildren(fx);

    // Grind start on a metal rail + continuous grind state.
    events.emit('grind:start', {
      targetId: 'rail-1',
      speed: 10,
      surface: 'metal',
      position: v3(0, 0.45, -2),
      trick: '50-50',
    });
    const grindPlayer = makePlayer({
      mode: 'grind',
      grounded: false,
      grindTargetId: 'rail-1',
      speed: 10,
      forwardSpeed: 10,
      velocity: v3(0, 0, -10),
      position: v3(0, 0.45, -2),
    });
    const grindBoard = makeBoard({
      position: v3(0, 0.54, -2),
      velocity: v3(0, 0, -10),
    });
    tick(fx, 30, grindPlayer, grindBoard, camera);
    st = fx.getStats();
    expect(st.sparksActive).toBeGreaterThan(0);
    expect(st.glowActive).toBeGreaterThan(0);
    expectBounded(st);
    expectFiniteChildren(fx);

    events.emit('grind:end', {
      targetId: 'rail-1',
      duration: 0.5,
      distance: 5,
      success: true,
      position: v3(0, 0.45, -7),
      speed: 10,
      reason: 'popped',
    });

    // Bail.
    events.emit('player:bail', { reason: 'impact', impact: 8, position: v3(0, 0, -3) });
    fx.update(DT, restPlayer, restBoard, camera);
    st = fx.getStats();
    expect(st.dustActive).toBeGreaterThan(0);
    expectBounded(st);
    expectFiniteChildren(fx);

    // Everything is finite: with no new events and a stationary player all
    // particles, rings and streaks expire.
    tick(fx, 240, restPlayer, restBoard, camera);
    st = fx.getStats();
    expect(st.totalActive).toBe(0);
    expect(st.dustActive).toBe(0);
    expect(st.sparksActive).toBe(0);
    expect(st.glowActive).toBe(0);
    expect(st.ringsActive).toBe(0);
    expect(st.speedLinesActive).toBe(0);

    fx.dispose();
  });

  it('emits surface-specific grind sparks: metal is brighter/sparkier than concrete', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');

    const runGrind = (surface: 'metal' | 'concrete' | 'wood' | 'marble', speed: number, frames: number): EffectsStats => {
      fx.reset();
      const p = makePlayer({
        mode: 'grind',
        grounded: false,
        grindTargetId: `rail-${surface}`,
        speed,
        forwardSpeed: speed,
        velocity: v3(0, 0, -speed),
        position: v3(0, 0.45, -2),
        surface: 'concrete',
      });
      const b = makeBoard({
        position: v3(0, 0.54, -2),
        velocity: v3(0, 0, -speed),
      });
      events.emit('grind:start', {
        targetId: `rail-${surface}`,
        speed,
        surface,
        position: v3(0, 0.45, -2),
        trick: '50-50',
      });
      tick(fx, frames, p, b);
      return fx.getStats();
    };

    const metalFast = runGrind('metal', 12, 60);
    const concrete = runGrind('concrete', 12, 60);
    const wood = runGrind('wood', 12, 60);
    const metalSlow = runGrind('metal', 2.4, 60);

    // Metal: sparks + glow sprites, no dust.
    expect(metalFast.sparksActive).toBeGreaterThan(concrete.sparksActive);
    expect(metalFast.sparksActive).toBeGreaterThan(0);
    expect(metalFast.glowActive).toBeGreaterThan(0);
    expect(metalFast.dustActive).toBe(0);
    // Concrete / wood: fewer short sparks + dust puffs, no glow sprites.
    expect(concrete.sparksActive).toBeGreaterThan(0);
    expect(concrete.dustActive).toBeGreaterThan(0);
    expect(concrete.glowActive).toBe(0);
    expect(wood.dustActive).toBeGreaterThan(0);
    expect(wood.glowActive).toBe(0);
    expect(wood.sparksActive).toBeLessThanOrEqual(concrete.sparksActive + 1);
    // Slow metal grind is restrained compared to the fast one.
    expect(metalSlow.sparksActive).toBeLessThan(metalFast.sparksActive);
    expect(metalSlow.sparksActive).toBeLessThanOrEqual(4);
    expectBounded(metalFast);
    expectBounded(concrete);

    fx.dispose();
  });

  it('landing dust/rings scale with impact, surface and clean flag', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');
    const restPlayer = makePlayer();
    const restBoard = makeBoard();

    // Light, non-clean landing: a little dust + one soft ring.
    events.emit('player:land', {
      impact: 1.2,
      clean: false,
      surface: 'concrete',
      position: v3(0, 0, 0),
      airTime: 0.15,
      rotationResidual: 0.4,
    });
    const light = fx.getStats();
    expect(light.ringsActive).toBe(1);
    expect(light.dustActive).toBeGreaterThan(0);

    // Heavy, clean landing: larger burst + soft ring + flash ring.
    fx.reset();
    events.emit('player:land', {
      impact: 8.6,
      clean: true,
      surface: 'wood',
      position: v3(3, 0, 4),
      airTime: 1.0,
      rotationResidual: 0,
    });
    const heavy = fx.getStats();
    expect(heavy.ringsActive).toBe(2);
    expect(heavy.dustActive).toBeGreaterThan(light.dustActive);
    expectBounded(heavy);

    // Every defined surface is safe, including plastic ('none') and dirt.
    for (const surface of ['concrete', 'asphalt', 'marble', 'wood', 'metal', 'brick', 'tile', 'plastic', 'dirt', 'coping'] as const) {
      fx.reset();
      events.emit('player:land', {
        impact: 5,
        clean: true,
        surface,
        position: v3(0, 0, 0),
        airTime: 0.5,
        rotationResidual: 0,
      });
      const st = fx.getStats();
      expect(st.dustActive).toBeGreaterThan(0);
      expect(st.ringsActive).toBe(2);
      expectBounded(st);
    }

    tick(fx, 1, restPlayer, restBoard);
    expectFiniteChildren(fx);
    fx.dispose();
  });

  it('emits powerslide smoke, initial slide puffs and subtle pushing wheel dust', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');

    // Continuous powerslide smoke along velocity.
    const slidePlayer = makePlayer({
      sliding: true,
      grounded: true,
      pushing: false,
      speed: 7,
      forwardSpeed: 7,
      velocity: v3(0, 0, -7),
      surface: 'asphalt',
    });
    const slideBoard = makeBoard({ velocity: v3(0, 0, -7), position: v3(0, 0.095, -0.5) });
    tick(fx, 30, slidePlayer, slideBoard);
    expect(fx.getStats().dustActive).toBeGreaterThan(0);

    // player:slide event adds an immediate visual burst at the board.
    fx.reset();
    fx.update(DT, slidePlayer, slideBoard);
    expect(fx.getStats().dustActive).toBe(0);
    events.emit('player:slide', { surface: 'asphalt', speed: 7 });
    expect(fx.getStats().dustActive).toBeGreaterThanOrEqual(3);
    expectBounded(fx.getStats());

    // Pushing fast on asphalt/concrete emits occasional wheel wisps.
    fx.reset();
    const pushPlayer = makePlayer({
      pushing: true,
      grounded: true,
      speed: 6,
      forwardSpeed: 6,
      velocity: v3(0, 0, -6),
      surface: 'asphalt',
    });
    const pushBoard = makeBoard({ velocity: v3(0, 0, -6) });
    let maxWheelDust = 0;
    for (let i = 0; i < 180; i++) {
      fx.update(DT, pushPlayer, pushBoard);
      maxWheelDust = Math.max(maxWheelDust, fx.getStats().dustActive);
    }
    expect(maxWheelDust).toBeGreaterThan(0);

    // No wheel dust on plastic, when not pushing, or at low speed.
    for (const variant of [
      { ...pushPlayer, surface: 'plastic' as const },
      { ...pushPlayer, pushing: false },
      { ...pushPlayer, speed: 1.5, velocity: v3(0, 0, -1.5) },
    ]) {
      fx.reset();
      let dust = 0;
      for (let i = 0; i < 90; i++) {
        fx.update(DT, variant, pushBoard);
        dust = Math.max(dust, fx.getStats().dustActive);
      }
      expect(dust).toBe(0);
    }

    // Standstill with no effects active stays completely clean.
    fx.reset();
    tick(fx, 60, makePlayer(), makeBoard());
    expect(fx.getStats().totalActive).toBe(0);
    fx.dispose();
  });

  it('spawns gold confetti, large-combo amber sparkle and trick catch flash at board', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');
    const p = makePlayer({ position: v3(1, 0, 2) });
    const b = makeBoard({ position: v3(1, 0.095, 2) });
    fx.update(DT, p, b);

    // Small combo: no sparkle.
    events.emit('combo:banked', { points: 50, multiplier: 1, total: 50, comboScore: 50, trickCount: 1 });
    expect(fx.getStats().glowActive).toBe(0);

    // Large combo: tiny amber sparkle.
    events.emit('combo:banked', { points: 900, multiplier: 5, total: 900, comboScore: 900, trickCount: 5 });
    const comboGlow = fx.getStats().glowActive;
    expect(comboGlow).toBeGreaterThan(0);
    expect(comboGlow).toBeLessThanOrEqual(10);
    expectBounded(fx.getStats());

    // Trick completed: minimal pale flash.
    fx.reset();
    fx.update(DT, p, b);
    events.emit('trick:completed', {
      trickId: 't1',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 100,
      quality: 1,
    });
    const trickGlow = fx.getStats().glowActive;
    expect(trickGlow).toBeGreaterThan(0);
    expect(trickGlow).toBeLessThanOrEqual(6);

    // Challenge completed: short gold confetti burst near the player
    // (normal-blended flecks in the dust pool so they stay gold against sky).
    fx.reset();
    fx.update(DT, p, b);
    events.emit('challenge:completed', {
      id: 'c1',
      name: 'First Line',
      xp: 250,
      score: 500,
      time: 12,
    });
    const confetti = fx.getStats().dustActive;
    expect(fx.getStats().glowActive).toBe(0);
    expect(confetti).toBeGreaterThanOrEqual(10);
    expect(confetti).toBeLessThanOrEqual(36);
    expectBounded(fx.getStats());

    fx.dispose();
  });

  it('emits bail dust and debris for every bail reason without requiring prior state', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');
    const restPlayer = makePlayer();
    const restBoard = makeBoard();

    // Emitting before the first update must not throw and should still burst.
    expect(() =>
      events.emit('player:bail', { reason: 'rotation', impact: 0, position: v3(2, 0, -4) }),
    ).not.toThrow();
    const st = fx.getStats();
    expect(st.dustActive).toBeGreaterThan(0);
    expectBounded(st);

    fx.reset();
    fx.update(DT, makePlayer({ surface: 'wood' }), makeBoard());
    events.emit('player:bail', { reason: 'impact', impact: 9, position: v3(0, 0, 0) });
    const heavy = fx.getStats();
    expect(heavy.dustActive).toBeGreaterThan(0);
    expect(heavy.ringsActive).toBe(1);
    expectBounded(heavy);
    tick(fx, 10, restPlayer, restBoard);
    expectFiniteChildren(fx);
    fx.dispose();
  });
});

// ---------------------------------------------------------------------------
// Speed lines
// ---------------------------------------------------------------------------

describe('EffectsSystem — speed lines', () => {
  it('requires a camera, triggers above ~10 m/s, strengthens past 15 m/s and is off on low', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'high');
    const fast = makePlayer({ speed: 20, forwardSpeed: 20, velocity: v3(0, 0, -20) });
    const fastBoard = makeBoard({ velocity: v3(0, 0, -20) });

    // Without any camera, speed lines are skipped entirely.
    tick(fx, 60, fast, fastBoard);
    expect(fx.getStats().speedLinesActive).toBe(0);

    // setCamera supplies the camera for subsequent updates.
    fx.reset();
    fx.setCamera(camera);
    tick(fx, 60, fast, fastBoard);
    let st = fx.getStats();
    expect(st.speedLinesActive).toBeGreaterThan(0);
    expect(st.speedLinesActive).toBeLessThanOrEqual(st.speedLineCapacity);
    expectBounded(st);

    // Below the ~10 m/s threshold nothing spawns.
    fx.reset();
    const cruise = makePlayer({ speed: 8, forwardSpeed: 8, velocity: v3(0, 0, -8) });
    tick(fx, 120, cruise, makeBoard({ velocity: v3(0, 0, -8) }), camera);
    expect(fx.getStats().speedLinesActive).toBe(0);

    // Low quality disables speed lines and culls any active ones.
    fx.reset();
    tick(fx, 45, fast, fastBoard, camera);
    expect(fx.getStats().speedLinesActive).toBeGreaterThan(0);
    fx.setQuality('low');
    st = fx.getStats();
    expect(st.speedLinesActive).toBe(0);
    expect(st.speedLineCapacity).toBe(0);
    expectBounded(st);
    tick(fx, 45, fast, fastBoard, camera);
    expect(fx.getStats().speedLinesActive).toBe(0);

    fx.dispose();
  });

  it('accepts the camera through update(), aligns to it, and keeps the view centre clear', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'high');
    const camera = makeCamera();
    // Offset the camera and rotate slightly to prove streaks follow the camera.
    camera.position.set(12, 4.2, -30);
    camera.rotation.set(0.08, 0.6, 0);
    camera.updateMatrixWorld(true);

    const fast = makePlayer({ speed: 22, forwardSpeed: 22, velocity: v3(0, 0, -22) });
    const fastBoard = makeBoard({ velocity: v3(0, 0, -22) });
    tick(fx, 50, fast, fastBoard, camera);

    const st = fx.getStats();
    expect(st.speedLinesActive).toBeGreaterThan(0);
    expect(st.speedLinesActive).toBeLessThanOrEqual(15);

    const lines = fx.group.children.find((c) => c.name === 'fx-speed-lines') as
      | THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>
      | undefined;
    expect(lines).toBeDefined();
    if (!lines) return;
    expect(lines.visible).toBe(true);

    // The line object's local matrix equals the camera world matrix (group is
    // at identity), so attribute positions are camera-local.
    for (let i = 0; i < 16; i++) {
      expect(lines.matrix.elements[i]).toBeCloseTo(camera.matrixWorld.elements[i], 4);
    }

    const pos = lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = lines.geometry.getAttribute('color') as THREE.BufferAttribute;
    const pa = pos.array as Float32Array;
    const ca = col.array as Float32Array;
    const pe = camera.projectionMatrix.elements;
    let activeChecked = 0;
    for (let i = 0; i < lines.geometry.getAttribute('position').count / 2; i++) {
      const o = i * 6;
      const colSum =
        ca[o] + ca[o + 1] + ca[o + 2] + ca[o + 3] + ca[o + 4] + ca[o + 5];
      if (colSum <= 0) continue;
      activeChecked++;
      const d0 = -pa[o + 2];
      const d1 = -pa[o + 5];
      expect(d0).toBeGreaterThan(0.5);
      expect(d1).toBeGreaterThan(0.5);
      // Normalised-device radius of the inner tip: >= 0.62 keeps the centre clear.
      const rIn = Math.hypot((pa[o] * pe[0]) / d0, (pa[o + 1] * pe[5]) / d0);
      const rOut = Math.hypot((pa[o + 3] * pe[0]) / d1, (pa[o + 4] * pe[5]) / d1);
      expect(rIn).toBeGreaterThanOrEqual(0.62);
      expect(rOut).toBeGreaterThan(rIn);
      expect(Number.isFinite(pa[o] + pa[o + 1] + pa[o + 2] + pa[o + 3] + pa[o + 4] + pa[o + 5])).toBe(true);
    }
    expect(activeChecked).toBe(st.speedLinesActive);

    // Speed lines do not spawn while bailing.
    fx.reset();
    const bailing = makePlayer({ mode: 'bail', speed: 22, velocity: v3(0, 0, -22) });
    tick(fx, 60, bailing, fastBoard, camera);
    expect(fx.getStats().speedLinesActive).toBe(0);

    fx.dispose();
  });

  it('stronger speed past 15 m/s produces more active streaks and more speed increases emission', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'ultra');

    const activeAt = (speed: number): number => {
      fx.reset();
      const p = makePlayer({ speed, forwardSpeed: speed, velocity: v3(0, 0, -speed) });
      const b = makeBoard({ velocity: v3(0, 0, -speed) });
      // Run long enough to reach steady state, sample the max active count.
      let peak = 0;
      for (let i = 0; i < 90; i++) {
        fx.update(DT, p, b, camera);
        peak = Math.max(peak, fx.getStats().speedLinesActive);
      }
      return peak;
    };

    const at12 = activeAt(12);
    const at16 = activeAt(16);
    const at24 = activeAt(24);
    expect(at12).toBeGreaterThan(0);
    expect(at16).toBeGreaterThan(at12);
    expect(at24).toBeGreaterThan(at16);
    expect(at24).toBeLessThanOrEqual(EFFECTS_MAX_SPEED_LINES);

    fx.dispose();
  });
});

// ---------------------------------------------------------------------------
// Pool caps, quality switching, reset & dispose
// ---------------------------------------------------------------------------

describe('EffectsSystem — pool caps, reset and disposal', () => {
  it('respects pool caps under heavy event spam and culls on quality downgrade', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'ultra');
    const rest = makePlayer();
    const restBoard = makeBoard();
    const fast = makePlayer({ speed: 24, forwardSpeed: 24, velocity: v3(0, 0, -24) });
    const fastBoard = makeBoard({ velocity: v3(0, 0, -24) });

    fx.update(DT, rest, restBoard, camera);

    for (let i = 0; i < 200; i++) {
      events.emit('player:land', {
        impact: 9 + (i % 4),
        clean: i % 2 === 0,
        surface: i % 3 === 0 ? 'wood' : i % 3 === 1 ? 'metal' : 'dirt',
        position: v3(i * 0.13, 0, -i * 0.21),
        airTime: 0.9,
        rotationResidual: 0,
      });
      events.emit('player:bail', {
        reason: 'impact',
        impact: 11,
        position: v3(-i * 0.11, 0, i * 0.17),
      });
      events.emit('challenge:completed', {
        id: `c${i}`,
        name: 'Spam',
        xp: 100,
        score: 500,
        time: 5,
      });
      events.emit('combo:banked', {
        points: 1500,
        multiplier: 8,
        total: 1500,
        comboScore: 1500,
        trickCount: 7,
      });
      events.emit('trick:completed', {
        trickId: `t${i}`,
        name: 'Kickflip',
        definitionId: 'kickflip',
        category: 'flip',
        points: 100,
        quality: 1,
      });
      events.emit('player:slide', { surface: 'asphalt', speed: 9 });
      events.emit('grind:start', {
        targetId: 'rail-spam',
        speed: 12,
        surface: 'metal',
        position: v3(0, 0.4, 0),
        trick: '50-50',
      });

      // Alternate still frames with fast ticks so speed lines saturate too.
      if (i % 4 === 0) fx.update(DT, fast, fastBoard, camera);
      else if (i % 3 === 0) fx.update(DT, rest, restBoard, camera);

      const st = fx.getStats();
      expectBounded(st);
      if (i === 60) {
        // By now every pool should have been driven hard; verify saturation
        // without exceeding caps.
        expect(st.dustActive + st.sparksActive + st.glowActive + st.ringsActive).toBeGreaterThan(0);
      }
    }

    const ultraStats = fx.getStats();
    expect(ultraStats.dustCapacity).toBe(416);
    expect(ultraStats.sparksCapacity).toBe(338);
    expect(ultraStats.glowCapacity).toBe(156);
    expect(ultraStats.ringsCapacity).toBe(16);
    expect(ultraStats.speedLineCapacity).toBe(20);
    expectBounded(ultraStats);

    // Downgrade while everything is saturated: active counts must fit the low
    // budgets immediately.
    fx.setQuality('low');
    const lowStats = fx.getStats();
    expect(lowStats.dustCapacity).toBe(80);
    expect(lowStats.sparksCapacity).toBe(65);
    expect(lowStats.glowCapacity).toBe(30);
    expect(lowStats.ringsCapacity).toBe(3);
    expect(lowStats.speedLineCapacity).toBe(0);
    expect(lowStats.speedLinesActive).toBe(0);
    expectBounded(lowStats);

    // Upgrading again works and respects the new caps.
    fx.setQuality('medium');
    tick(fx, 30, fast, fastBoard, camera);
    expectBounded(fx.getStats());
    expect(fx.getStats().speedLinesActive).toBeGreaterThan(0);

    fx.dispose();
  });

  it('keeps rings bounded when many landings overlap', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const fx = new EffectsSystem(scene, events, 'medium');
    for (let i = 0; i < 100; i++) {
      events.emit('player:land', {
        impact: 8,
        clean: true,
        surface: 'concrete',
        position: v3(0, 0, 0),
        airTime: 0.8,
        rotationResidual: 0,
      });
      const st = fx.getStats();
      expect(st.ringsActive).toBeLessThanOrEqual(st.ringsCapacity);
      expect(st.ringsActive).toBeLessThanOrEqual(7);
    }
    expect(fx.getStats().ringsActive).toBe(7);
    fx.dispose();
  });

  it('reset clears all active effects without touching subscriptions', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'high');
    const fast = makePlayer({ speed: 22, velocity: v3(0, 0, -22) });
    const fastBoard = makeBoard({ velocity: v3(0, 0, -22) });
    const slidePlayer = makePlayer({ sliding: true, speed: 8, velocity: v3(0, 0, -8) });
    const slideBoard = makeBoard({ velocity: v3(0, 0, -8) });

    fx.update(DT, slidePlayer, slideBoard, camera);
    events.emit('player:land', {
      impact: 9,
      clean: true,
      surface: 'wood',
      position: v3(0, 0, 0),
      airTime: 1,
      rotationResidual: 0,
    });
    events.emit('challenge:completed', { id: 'c', name: 'n', xp: 1, score: 1, time: 1 });
    tick(fx, 30, fast, fastBoard, camera);
    events.emit('combo:banked', { points: 900, multiplier: 5, total: 900, comboScore: 900, trickCount: 5 });
    fx.update(DT, fast, fastBoard, camera);
    expect(fx.getStats().totalActive).toBeGreaterThan(0);

    fx.reset();
    const cleared = fx.getStats();
    expect(cleared.totalActive).toBe(0);
    expect(cleared.dustActive).toBe(0);
    expect(cleared.sparksActive).toBe(0);
    expect(cleared.glowActive).toBe(0);
    expect(cleared.ringsActive).toBe(0);
    expect(cleared.speedLinesActive).toBe(0);
    expectBounded(cleared);
    expect(scene.children).toContain(fx.group);

    // Subscriptions still work after reset.
    events.emit('player:land', {
      impact: 6,
      clean: false,
      surface: 'concrete',
      position: v3(0, 0, 0),
      airTime: 0.5,
      rotationResidual: 0,
    });
    expect(fx.getStats().dustActive).toBeGreaterThan(0);

    fx.dispose();
  });

  it('dispose unsubscribes, detaches from the scene, is idempotent and safe afterward', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'high');
    const p = makePlayer({ speed: 20, velocity: v3(0, 0, -20) });
    const b = makeBoard({ velocity: v3(0, 0, -20) });
    tick(fx, 20, p, b, camera);
    events.emit('player:land', {
      impact: 8,
      clean: true,
      surface: 'concrete',
      position: v3(0, 0, 0),
      airTime: 0.8,
      rotationResidual: 0,
    });
    expect(fx.getStats().totalActive).toBeGreaterThan(0);

    fx.dispose();
    const after = fx.getStats();
    expect(after.disposed).toBe(true);
    expect(after.totalActive).toBe(0);
    expect(scene.children).not.toContain(fx.group);

    // Events arriving after disposal are ignored (unsubscribed) and never throw.
    expect(() => {
      events.emit('player:land', {
        impact: 9,
        clean: true,
        surface: 'metal',
        position: v3(0, 0, 0),
        airTime: 1,
        rotationResidual: 0,
      });
      events.emit('grind:start', {
        targetId: 'r',
        speed: 9,
        surface: 'metal',
        position: v3(0, 0, 0),
        trick: '50-50',
      });
      events.emit('grind:end', {
        targetId: 'r',
        duration: 1,
        distance: 5,
        success: true,
        position: v3(0, 0, 0),
        speed: 9,
        reason: 'ended',
      });
      events.emit('player:bail', { reason: 'balance', impact: 0, position: v3(0, 0, 0) });
      events.emit('player:slide', { surface: 'concrete', speed: 8 });
      events.emit('player:reset', { reason: 'manual', position: v3(0, 0, 0) });
      events.emit('challenge:completed', { id: 'x', name: 'x', xp: 1, score: 1, time: 1 });
      events.emit('combo:banked', { points: 999, multiplier: 5, total: 999, comboScore: 999, trickCount: 5 });
      events.emit('trick:completed', {
        trickId: 'x',
        name: 'x',
        definitionId: 'x',
        category: 'flip',
        points: 1,
        quality: 1,
      });
    }).not.toThrow();
    expect(fx.getStats().totalActive).toBe(0);

    // Methods are safe no-ops after disposal.
    expect(() => fx.update(DT, p, b, camera)).not.toThrow();
    expect(() => fx.setQuality('ultra')).not.toThrow();
    expect(() => fx.setCamera(camera)).not.toThrow();
    expect(() => fx.reset()).not.toThrow();
    expect(() => fx.dispose()).not.toThrow();
    expect(fx.getStats().totalActive).toBe(0);
  });

  it('survives invalid dt and non-finite event payloads without poisoning state', () => {
    const scene = new THREE.Scene();
    const events = new EventBus();
    const camera = makeCamera();
    const fx = new EffectsSystem(scene, events, 'high');
    const p = makePlayer({ speed: 20, velocity: v3(0, 0, -20) });
    const b = makeBoard({ velocity: v3(0, 0, -20) });

    expect(() => fx.update(Number.NaN, p, b, camera)).not.toThrow();
    expect(() => fx.update(-1, p, b, camera)).not.toThrow();
    expect(() => fx.update(0, p, b, camera)).not.toThrow();
    expect(() => fx.update(Number.POSITIVE_INFINITY, p, b, camera)).not.toThrow();

    events.emit('player:land', {
      impact: Number.NaN,
      clean: true,
      surface: 'concrete',
      position: v3(Number.NaN, 0, Number.NaN),
      airTime: Number.NaN,
      rotationResidual: 0,
    });
    events.emit('player:bail', {
      reason: 'fall',
      impact: Number.NaN,
      position: v3(Number.NaN, Number.NaN, Number.NaN),
    });
    events.emit('grind:start', {
      targetId: 'r',
      speed: Number.NaN,
      surface: 'metal',
      position: v3(Number.NaN, 0, 0),
      trick: '50-50',
    });
    const st = fx.getStats();
    expectBounded(st);
    fx.update(DT, p, b, camera);
    expectBounded(fx.getStats());
    expectFiniteChildren(fx);

    // A large dt flushes all finite effects cleanly.
    fx.update(5, makePlayer(), makeBoard(), camera);
    expect(fx.getStats().totalActive).toBe(0);

    fx.dispose();
  });
});
