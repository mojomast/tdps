import { describe, expect, it } from 'vitest';
import type { GrindState, GrindTarget, ManualKind, Vec3 } from '../src/contracts';
import { GRIND, MANUAL, PHYSICS } from '../src/config/tuning';
import { clamp, forwardFromYaw } from '../src/core/math';
import {
  GRIND_ALIGNED_DOT_MIN,
  GRIND_CROSS_DOT_MAX,
  GRIND_ENTRY_KICK,
  GRIND_ENTRY_SPEED_FLOOR,
  GRIND_FRICTION,
  GRIND_STALL_SPEED,
  GrindSystem,
  grindFrictionFor,
  normalizeGrindTrickId,
  selectGrindTrick,
  type GrindEntry,
} from '../src/grinding/GrindSystem';
import * as grindingIndex from '../src/grinding';
import {
  MANUAL_NOSE_GRAVITY_SCALE,
  ManualSystem,
  type ManualUpdateResult,
} from '../src/balance/ManualSystem';
import * as balanceIndex from '../src/balance';

const DT = PHYSICS.fixedDt;

// ---------------------------------------------------------------------------
// Fixtures & helpers
// ---------------------------------------------------------------------------

function railTarget(over: Partial<GrindTarget> = {}): GrindTarget {
  return {
    id: 'rail-1',
    kind: 'rail',
    start: { x: 0, y: 0, z: 0 },
    end: { x: 10, y: 0, z: 0 },
    surface: 'metal',
    ...over,
  };
}

function makeGrindState(over: Partial<GrindState> = {}): GrindState {
  return {
    active: false,
    targetId: null,
    trick: '50-50',
    direction: 1,
    progress: 0,
    speed: 0,
    balance: 0,
    balanceDanger: 0,
    duration: 0,
    distance: 0,
    ...over,
  };
}

/** Horizontal velocity with signed cosine `dot` to a +X rail (dot=1 along, dot=0 crossing). */
function velAtDot(speed: number, dot: number): Vec3 {
  const perp = Math.sqrt(Math.max(0, 1 - dot * dot));
  return { x: speed * dot, y: 0, z: speed * perp };
}

/** Sign-aware proportional balance controller (steer opposite to tilt). */
function balancePController(balance: number): number {
  return clamp(-1.2 * balance, -1, 1);
}

function mustEntry(sys: GrindSystem, pos: Vec3, vel: Vec3): GrindEntry {
  const entry = sys.findEntry(pos, vel);
  if (!entry) throw new Error('expected a grind entry');
  return entry;
}

function runGrind(
  sys: GrindSystem,
  entry: GrindEntry,
  steerFn: (gs: GrindState) => number,
  opts: { speedScale?: number; frictionMul?: number; maxSeconds?: number; dt?: number } = {},
) {
  const dt = opts.dt ?? DT;
  const speedScale = opts.speedScale ?? 1;
  const frictionMul = opts.frictionMul ?? 1;
  const maxSteps = Math.ceil((opts.maxSeconds ?? 12) / dt);
  const gs = makeGrindState();
  let result = sys.step(dt, gs, entry, clamp(steerFn(gs), -1, 1), speedScale, frictionMul);
  const timeline: number[] = [gs.balance];
  let steps = 1;
  let maxAbsBalance = Math.abs(gs.balance);
  while (result.exit === 'none' && steps < maxSteps) {
    result = sys.step(dt, gs, entry, clamp(steerFn(gs), -1, 1), speedScale, frictionMul);
    timeline.push(gs.balance);
    maxAbsBalance = Math.max(maxAbsBalance, Math.abs(gs.balance));
    steps++;
  }
  return { gs, result, steps, timeline, maxAbsBalance };
}

function simulateManual(
  ms: ManualSystem,
  kind: ManualKind,
  steerFn: (balance: number, elapsed: number) => number,
  opts: { speed?: number; maxTime?: number; dt?: number; startBalance?: number } = {},
) {
  const dt = opts.dt ?? DT;
  const speed = opts.speed ?? 6;
  const maxTime = opts.maxTime ?? 10;
  const steps = Math.ceil(maxTime / dt);
  let balance = opts.startBalance ?? 0;
  let danger = 0;
  let failed = false;
  let elapsed = 0;
  let maxAbs = Math.abs(balance);
  for (let i = 0; i < steps; i++) {
    const steer = clamp(steerFn(balance, elapsed), -1, 1);
    const res = ms.update(dt, kind, balance, steer, speed, true);
    // Output contract: always finite numbers and a boolean.
    expect(Number.isFinite(res.balance)).toBe(true);
    expect(Number.isFinite(res.danger)).toBe(true);
    expect(res.danger).toBeGreaterThanOrEqual(0);
    expect(res.danger).toBeLessThanOrEqual(1);
    expect(Math.abs(res.balance)).toBeLessThanOrEqual(MANUAL.balanceFail + 1e-12);
    balance = res.balance;
    danger = res.danger;
    failed = res.failed;
    elapsed += dt;
    maxAbs = Math.max(maxAbs, Math.abs(balance));
    if (failed) break;
  }
  return { balance, danger, failed, elapsed, maxAbs };
}

// ---------------------------------------------------------------------------
// Re-exports
// ---------------------------------------------------------------------------

describe('module re-exports', () => {
  it('exposes GrindSystem and ManualSystem from their folder index files', () => {
    expect(typeof grindingIndex.GrindSystem).toBe('function');
    expect(typeof grindingIndex.selectGrindTrick).toBe('function');
    expect(typeof grindingIndex.normalizeGrindTrickId).toBe('function');
    expect(typeof balanceIndex.ManualSystem).toBe('function');
    expect(balanceIndex.MANUAL_NOSE_GRAVITY_SCALE).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// GrindSystem.findEntry
// ---------------------------------------------------------------------------

describe('GrindSystem.findEntry', () => {
  const rail = railTarget();
  const sys = new GrindSystem([rail]);

  it('locks on when approaching along the rail and snaps to the rail line', () => {
    const entry = sys.findEntry({ x: 3, y: 0, z: 0.3 }, { x: 7, y: 0, z: 0 });
    expect(entry).not.toBeNull();
    expect(entry!.target).toBe(rail);
    expect(entry!.direction).toBe(1);
    expect(entry!.trick).toBe('50-50');
    expect(entry!.speed).toBeCloseTo(7, 10);
    expect(entry!.point.x).toBeCloseTo(3, 10);
    expect(entry!.point.y).toBeCloseTo(0, 10);
    expect(entry!.point.z).toBeCloseTo(0, 10);
  });

  it('returns direction -1 when travelling end -> start and speed is the along-rail projection', () => {
    const entry = mustEntry(sys, { x: 7, y: 0.1, z: -0.2 }, { x: -9, y: 0, z: 0 });
    expect(entry.direction).toBe(-1);
    expect(entry.point.x).toBeCloseTo(7, 10);
    expect(entry.point.z).toBeCloseTo(0, 10);
    expect(entry.speed).toBeCloseTo(9, 10);

    // 30 degrees off the rail: speed = |v . railDir| (projection), not full speed.
    const angled = mustEntry(sys, { x: 4, y: 0, z: 0.2 }, { x: 8 * Math.cos(Math.PI / 6), y: 0, z: 8 * Math.sin(Math.PI / 6) });
    expect(angled.direction).toBe(1);
    expect(angled.speed).toBeCloseTo(8 * Math.cos(Math.PI / 6), 10);
  });

  it('accepts perpendicular / crossing approaches with a speed floor (never zero)', () => {
    const entry = mustEntry(sys, { x: 4, y: 0, z: 0.5 }, { x: 0, y: 0, z: -8 });
    expect(entry.target).toBe(rail);
    expect(entry.direction).toBe(1); // zero projection resolves to start -> end
    expect(entry.speed).toBeCloseTo(8 * GRIND_ENTRY_SPEED_FLOOR, 10);
    expect(entry.speed).toBeGreaterThan(0);
    expect(entry.point.x).toBeCloseTo(4, 10);
    expect(entry.point.z).toBeCloseTo(0, 10);

    // Slight reverse component flips the direction.
    const back = mustEntry(sys, { x: 4, y: 0, z: 0.5 }, { x: -1, y: 0, z: -7 });
    expect(back.direction).toBe(-1);
    expect(back.speed).toBeCloseTo(Math.hypot(1, 7) * GRIND_ENTRY_SPEED_FLOOR, 10);

    // 60 degrees off the rail (cos = 0.5 <= CROSS_DOT_MAX) is accepted as a crossing.
    const sixty = sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, 0.5));
    expect(sixty).not.toBeNull();
    expect(sixty!.speed).toBeCloseTo(8 * GRIND_ENTRY_SPEED_FLOOR, 10);
  });

  it('rejects diagonal scoops around 45 degrees and enforces the band boundaries', () => {
    // 45 degrees: |cos| = 0.7071 sits in the rejected gap.
    expect(Math.SQRT1_2).toBeGreaterThan(GRIND_CROSS_DOT_MAX);
    expect(Math.SQRT1_2).toBeLessThan(GRIND_ALIGNED_DOT_MIN);
    const d = (8 * Math.SQRT1_2);
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, { x: d, y: 0, z: d })).toBeNull();
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, { x: -d, y: 0, z: d })).toBeNull();
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, { x: d, y: 0, z: -d })).toBeNull();
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, { x: -d, y: 0, z: -d })).toBeNull();

    // 50 degrees diagonal (cos = 0.643) is also rejected.
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, Math.cos(50 * Math.PI / 180)))).toBeNull();

    // Just inside the aligned band -> accepted; just outside -> rejected.
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, GRIND_ALIGNED_DOT_MIN + 0.01))).not.toBeNull();
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, GRIND_ALIGNED_DOT_MIN - 0.01))).toBeNull();
    // Just inside the crossing band -> accepted; just outside -> rejected.
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, GRIND_CROSS_DOT_MAX - 0.01))).not.toBeNull();
    expect(sys.findEntry({ x: 4, y: 0, z: 0.2 }, velAtDot(8, GRIND_CROSS_DOT_MAX + 0.01))).toBeNull();
  });

  it('rejects approaches that are too slow or purely vertical', () => {
    expect(sys.findEntry({ x: 3, y: 0, z: 0 }, { x: GRIND.minEntrySpeed - 0.05, y: 0, z: 0 })).toBeNull();
    expect(sys.findEntry({ x: 3, y: 0, z: 0 }, { x: GRIND.minEntrySpeed, y: 0, z: 0 })).not.toBeNull();
    expect(sys.findEntry({ x: 3, y: 0, z: 0 }, { x: 0, y: 12, z: 0 })).toBeNull();
    expect(sys.findEntry({ x: 3, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toBeNull();
  });

  it('rejects targets that are too far horizontally, past the rail end, or vertically out of reach', () => {
    // Horizontal cutoff for GRIND.detectionRadius (0.78): z=0.9 is too far without grind intent.
    expect(GRIND.detectionRadius).toBeCloseTo(0.78, 10);
    expect(sys.findEntry({ x: 3, y: 0, z: 0.9 }, { x: 8, y: 0, z: 0 })).toBeNull();
    // Longitudinal overshoot past the end counts toward distance.
    expect(sys.findEntry({ x: 11, y: 0, z: 0 }, { x: 8, y: 0, z: 0 })).toBeNull();
    expect(sys.findEntry({ x: -1, y: 0, z: 0 }, { x: 8, y: 0, z: 0 })).toBeNull();

    // 3 m high rail cannot be locked from the ground next to it.
    const highRail = railTarget({ id: 'high', start: { x: 0, y: 3, z: 0 }, end: { x: 10, y: 3, z: 0 } });
    const highSys = new GrindSystem([highRail]);
    expect(highSys.findEntry({ x: 3, y: 0, z: 0.1 }, { x: 8, y: 0, z: 0 })).toBeNull();
    // Airborne at rail height is fine.
    expect(highSys.findEntry({ x: 3, y: 3.5, z: 0.2 }, { x: 8, y: 0, z: 0 })).not.toBeNull();

    // 1 m high rail: vertical window [railY - 0.85, railY + 0.75] and 3D probe at pos.y + 0.35.
    const lowRail = railTarget({ id: 'low', start: { x: 0, y: 1, z: 0 }, end: { x: 10, y: 1, z: 0 } });
    const lowSys = new GrindSystem([lowRail]);
    // Horizontal window fails (0.1 < 0.15) but the probe (y=0.45) is close enough in 3D.
    expect(lowSys.findEntry({ x: 3, y: 0.1, z: 0.1 }, { x: 8, y: 0, z: 0 })).not.toBeNull();
    // Below the window and too far diagonally for the probe -> rejected.
    expect(lowSys.findEntry({ x: 3, y: 0.05, z: 0.7 }, { x: 8, y: 0, z: 0 })).toBeNull();
    // Inside the upper window (railY + 0.75 = 1.75) -> accepted via horizontal reach.
    expect(lowSys.findEntry({ x: 3, y: 1.7, z: 0.1 }, { x: 8, y: 0, z: 0 })).not.toBeNull();
    // Above the upper window -> rejected.
    expect(lowSys.findEntry({ x: 3, y: 1.8, z: 0.1 }, { x: 8, y: 0, z: 0 })).toBeNull();
  });

  it('grants a slightly larger radius when input.grind is true and honors larger target.radius', () => {
    const edge = 0.9; // between 0.78 and 0.78 + 0.2
    expect(sys.findEntry({ x: 3, y: 0, z: edge }, { x: 8, y: 0, z: 0 })).toBeNull();
    const withIntent = sys.findEntry({ x: 3, y: 0, z: edge }, { x: 8, y: 0, z: 0 }, { grind: true, steer: 0, jump: false });
    expect(withIntent).not.toBeNull();
    expect(sys.findEntry({ x: 3, y: 0, z: 1.05 }, { x: 8, y: 0, z: 0 }, { grind: true, steer: 0, jump: false })).toBeNull();
    expect(sys.findEntry({ x: 3, y: 0, z: edge }, { x: 8, y: 0, z: 0 }, { grind: false, steer: 0, jump: false })).toBeNull();

    // target.radius larger than detectionRadius widens the capture zone.
    const fat = railTarget({ id: 'ledge', kind: 'ledge', radius: 1.5, surface: 'marble' });
    const fatSys = new GrindSystem([fat]);
    expect(fatSys.findEntry({ x: 3, y: 0, z: 1.4 }, { x: 8, y: 0, z: 0 })).not.toBeNull();
    expect(fatSys.findEntry({ x: 3, y: 0, z: 1.7 }, { x: 8, y: 0, z: 0 })).toBeNull();
    // radius smaller than detectionRadius never shrinks below detectionRadius.
    const thin = railTarget({ id: 'thin', radius: 0.2 });
    const thinSys = new GrindSystem([thin]);
    expect(thinSys.findEntry({ x: 3, y: 0, z: 0.5 }, { x: 8, y: 0, z: 0 })).not.toBeNull();
  });

  it('selects the nearest valid target and breaks proximity ties by the largest rail projection', () => {
    const near = railTarget({ id: 'near', start: { x: 0, y: 0, z: 0 }, end: { x: 10, y: 0, z: 0 } });
    const far = railTarget({ id: 'far', start: { x: 0, y: 0, z: 0.5 }, end: { x: 10, y: 0, z: 0.5 } });
    const both = new GrindSystem([far, near]);
    // z=0.15 → 0.15 from 'near', 0.35 from 'far'.
    expect(mustEntry(both, { x: 3, y: 0, z: 0.15 }, { x: 8, y: 0, z: 0 }).target.id).toBe('near');
    // z=0.35 → 0.15 from 'far', 0.35 from 'near'.
    expect(mustEntry(both, { x: 3, y: 0, z: 0.35 }, { x: 8, y: 0, z: 0 }).target.id).toBe('far');

    // Crossing rails through the origin: equal proximity, velocity mostly along X picks the X rail.
    const xRail = railTarget({ id: 'x-rail', start: { x: -5, y: 0, z: 0 }, end: { x: 5, y: 0, z: 0 } });
    const zRail = railTarget({ id: 'z-rail', start: { x: 0, y: 0, z: -5 }, end: { x: 0, y: 0, z: 5 } });
    const cross = new GrindSystem([zRail, xRail]);
    const pickX = mustEntry(cross, { x: 0.3, y: 0, z: -0.3 }, { x: 8, y: 0, z: -1 });
    expect(pickX.target.id).toBe('x-rail');
    const pickZ = mustEntry(cross, { x: 0.3, y: 0, z: -0.3 }, { x: 1, y: 0, z: -8 });
    expect(pickZ.target.id).toBe('z-rail');
    // Perfect 45 degree diagonal across the crossing is rejected for both rails.
    expect(cross.findEntry({ x: 0, y: 0, z: 0 }, { x: 6, y: 0, z: 6 })).toBeNull();

    // Exact ties keep declaration order.
    const dupA = railTarget({ id: 'dup-a' });
    const dupB = railTarget({ id: 'dup-b' });
    expect(mustEntry(new GrindSystem([dupA, dupB]), { x: 3, y: 0, z: 0 }, { x: 8, y: 0, z: 0 }).target.id).toBe('dup-a');
  });

  it('skips degenerate/invalid targets and supports setTargets replacement', () => {
    const vertical = railTarget({ id: 'vertical', start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 5, z: 0 } });
    const zero = railTarget({ id: 'zero', start: { x: 2, y: 0, z: 0 }, end: { x: 2, y: 0, z: 0 } });
    const nanRail = railTarget({ id: 'nan', start: { x: NaN, y: 0, z: 0 }, end: { x: 10, y: 0, z: 0 } });
    const bad = new GrindSystem([vertical, zero, nanRail]);
    expect(bad.findEntry({ x: 0, y: 1, z: 0.2 }, { x: 6, y: 0, z: 0 })).toBeNull();
    expect(bad.findEntry({ x: 2, y: 0, z: 0.2 }, { x: 6, y: 0, z: 0 })).toBeNull();

    const good = railTarget({ id: 'good' });
    bad.setTargets([good]);
    expect(bad.getTargets()).toHaveLength(1);
    expect(mustEntry(bad, { x: 3, y: 0, z: 0.1 }, { x: 6, y: 0, z: 0 }).target.id).toBe('good');

    // Bad inputs return null rather than NaN entries.
    expect(bad.findEntry({ x: NaN, y: 0, z: 0 }, { x: 8, y: 0, z: 0 })).toBeNull();
    expect(bad.findEntry({ x: 3, y: 0, z: 0 }, { x: NaN, y: 0, z: 0 })).toBeNull();
    // A single NaN horizontal component is treated as 0 (z velocity still crosses the rail).
    const nanVx = bad.findEntry({ x: 3, y: 0, z: 0 }, { x: NaN, y: 0, z: 5 });
    expect(nanVx).not.toBeNull();
    expect(nanVx!.speed).toBeCloseTo(5 * GRIND_ENTRY_SPEED_FLOOR, 10);
  });

  it('computes the snap point on sloped rails at the player horizontal station', () => {
    const sloped = railTarget({ id: 'sloped', start: { x: 0, y: 2, z: 0 }, end: { x: 10, y: 1, z: 0 } });
    const slopedSys = new GrindSystem([sloped]);
    const entry = mustEntry(slopedSys, { x: 4, y: 1.6, z: 0.1 }, { x: 8, y: 0, z: 0 });
    expect(entry.point.x).toBeCloseTo(4, 10);
    expect(entry.point.y).toBeCloseTo(1.6, 10);
    expect(entry.point.z).toBeCloseTo(0, 10);
    // Velocity along a diagonal horizontal rail keeps its horizontal direction.
    const diag = railTarget({ id: 'diag', start: { x: 1, y: 2, z: 1 }, end: { x: 4, y: 2, z: 5 } });
    const diagSys = new GrindSystem([diag]);
    const diagEntry = mustEntry(diagSys, { x: 2.5, y: 2, z: 3 }, { x: 6, y: 0, z: 8 });
    expect(diagEntry.direction).toBe(1);
    expect(diagEntry.speed).toBeCloseTo(10, 10);
    expect(diagEntry.point.x).toBeCloseTo(2.5, 10);
    expect(diagEntry.point.z).toBeCloseTo(3, 10);
  });
});

// ---------------------------------------------------------------------------
// Trick selection
// ---------------------------------------------------------------------------

describe('grind trick selection', () => {
  const sys = new GrindSystem([railTarget({ id: 'plain' })]);
  const pos = { x: 3, y: 0, z: 0 };
  const vel = { x: 8, y: 0, z: 0 };

  it('defaults to 50-50 and maps entry steering to boardslide (left) / crooked (right)', () => {
    expect(mustEntry(sys, pos, vel).trick).toBe('50-50');
    expect(sys.findEntry(pos, vel, { grind: true, steer: 0, jump: false })!.trick).toBe('50-50');
    expect(sys.findEntry(pos, vel, { grind: true, steer: -0.6, jump: false })!.trick).toBe('boardslide');
    expect(sys.findEntry(pos, vel, { grind: true, steer: 0.6, jump: false })!.trick).toBe('crooked');
    expect(sys.findEntry(pos, vel, { grind: true, steer: -1, jump: false })!.trick).toBe('boardslide');
    expect(sys.findEntry(pos, vel, { grind: true, steer: 1, jump: false })!.trick).toBe('crooked');
    // Threshold is strictly < -0.4 / > 0.4.
    expect(sys.findEntry(pos, vel, { grind: true, steer: -0.4, jump: false })!.trick).toBe('50-50');
    expect(sys.findEntry(pos, vel, { grind: true, steer: 0.4, jump: false })!.trick).toBe('50-50');
    expect(sys.findEntry(pos, vel, { grind: true, steer: -0.41, jump: false })!.trick).toBe('boardslide');
    expect(sys.findEntry(pos, vel, { grind: true, steer: 0.41, jump: false })!.trick).toBe('crooked');
  });

  it('uses a valid target.trickId hint when steering is neutral, and lets steering override it', () => {
    const hinted = new GrindSystem([railTarget({ id: 'hinted', trickId: 'nosegrind' })]);
    expect(mustEntry(hinted, pos, vel).trick).toBe('nosegrind');
    expect(hinted.findEntry(pos, vel, { grind: true, steer: 0, jump: false })!.trick).toBe('nosegrind');
    expect(hinted.findEntry(pos, vel, { grind: true, steer: -0.7, jump: false })!.trick).toBe('boardslide');
    expect(hinted.findEntry(pos, vel, { grind: true, steer: 0.7, jump: false })!.trick).toBe('crooked');

    // Hint normalization accepts world-authored spellings.
    expect(selectGrindTrick(railTarget({ trickId: 'Boardslide' }), 0)).toBe('boardslide');
    expect(selectGrindTrick(railTarget({ trickId: '5-0' }), 0)).toBe('five-0');
    expect(selectGrindTrick(railTarget({ trickId: 'Nose Grind' }), 0)).toBe('nosegrind');
    expect(selectGrindTrick(railTarget({ trickId: 'Crooked Grind' }), 0)).toBe('crooked');
    expect(selectGrindTrick(railTarget({ trickId: '50-50' }), 0)).toBe('50-50');
    expect(selectGrindTrick(railTarget({ trickId: 'method-air' }), 0)).toBe('50-50');
    expect(selectGrindTrick(railTarget({ trickId: undefined }), NaN)).toBe('50-50');
    expect(normalizeGrindTrickId('  boardslide ')).toBe('boardslide');
    expect(normalizeGrindTrickId(undefined)).toBeNull();
    expect(normalizeGrindTrickId(null)).toBeNull();
  });

  it('lets the controller override entry.trick and copies it into gs on the first step', () => {
    const target = railTarget({ id: 'override' });
    const s = new GrindSystem([target]);
    const entry = mustEntry(s, { x: 2, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
    entry.trick = 'nosegrind'; // e.g. controller saw manual/nose-manual modifiers
    const gs = makeGrindState({ trick: 'boardslide' });
    s.step(DT, gs, entry, 0, 1, 1);
    expect(gs.trick).toBe('nosegrind');
    // Later steps keep the state's trick even if entry is mutated.
    entry.trick = 'crooked';
    s.step(DT, gs, entry, 0, 1, 1);
    expect(gs.trick).toBe('nosegrind');
  });
});

// ---------------------------------------------------------------------------
// Grind friction table
// ---------------------------------------------------------------------------

describe('grind friction', () => {
  it('exposes the surface table metal 1.0, marble 1.6, concrete 2.4, wood 1.8 and coping 1.0', () => {
    expect(GRIND_FRICTION).toEqual({ metal: 1.0, marble: 1.6, concrete: 2.4, wood: 1.8 });
    expect(grindFrictionFor(railTarget({ surface: 'metal' }))).toBe(1.0);
    expect(grindFrictionFor(railTarget({ surface: 'marble' }))).toBe(1.6);
    expect(grindFrictionFor(railTarget({ surface: 'concrete' }))).toBe(2.4);
    expect(grindFrictionFor(railTarget({ surface: 'wood' }))).toBe(1.8);
    expect(grindFrictionFor(railTarget({ kind: 'coping', surface: 'concrete' }))).toBe(1.0);
  });

  it('applies base friction per surface, scaled by speedScale and frictionMul', () => {
    const cases: { surface: GrindTarget['surface']; base: number }[] = [
      { surface: 'metal', base: 1.0 },
      { surface: 'marble', base: 1.6 },
      { surface: 'concrete', base: 2.4 },
      { surface: 'wood', base: 1.8 },
    ];
    for (const c of cases) {
      const target = railTarget({ id: `friction-${c.surface}`, surface: c.surface, end: { x: 300, y: 0, z: 0 } });
      const s = new GrindSystem([target]);
      const entry = mustEntry(s, { x: 1, y: 0, z: 0 }, { x: 20, y: 0, z: 0 });

      // Baseline: speedScale = 1, frictionMul = 1.
      let gs = makeGrindState();
      s.step(DT, gs, entry, 0, 1, 1);
      expect(gs.speed).toBeCloseTo(20 - c.base * DT, 10);

      // speedScale 2 * frictionMul 0.5 = 1 -> same as baseline.
      gs = makeGrindState();
      s.step(DT, gs, entry, 0, 2, 0.5);
      expect(gs.speed).toBeCloseTo(20 - c.base * DT, 10);

      // frictionMul 3 -> 3x the deceleration.
      gs = makeGrindState();
      s.step(DT, gs, entry, 0, 1, 3);
      expect(gs.speed).toBeCloseTo(20 - c.base * 3 * DT, 10);

      // frictionMul 0 -> no friction at all.
      gs = makeGrindState();
      s.step(DT, gs, entry, 0, 0, 0);
      expect(gs.speed).toBe(20);
    }

    // Coping uses 1.0 even when surface says concrete.
    const coping = railTarget({ id: 'coping-f', kind: 'coping', surface: 'concrete', end: { x: 300, y: 0, z: 0 } });
    const cs = new GrindSystem([coping]);
    const ce = mustEntry(cs, { x: 1, y: 0, z: 0 }, { x: 20, y: 0, z: 0 });
    const cgs = makeGrindState();
    cs.step(DT, cgs, ce, 0, 1, 1);
    expect(cgs.speed).toBeCloseTo(20 - 1.0 * DT, 10);
  });
});

// ---------------------------------------------------------------------------
// GrindSystem.step — state, progress, exits, balance
// ---------------------------------------------------------------------------

describe('GrindSystem.step', () => {
  it('initializes a fresh GrindState from the entry (station, direction, trick, speed, kick balance)', () => {
    const target = railTarget({ id: 'init' });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 3, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
    const gs = makeGrindState();
    const r = sys.step(DT, gs, entry, 0, 1, 1);

    expect(r.exit).toBe('none');
    expect(gs.active).toBe(true);
    expect(gs.targetId).toBe('init');
    expect(gs.trick).toBe('50-50');
    expect(gs.direction).toBe(1);
    // Starts at the entry station (x=3 of a 10 m rail), not at 0.
    expect(gs.progress).toBeCloseTo(0.3 + (gs.speed * DT) / 10, 10);
    const expectedSpeed = 8 - GRIND_FRICTION.metal * DT;
    expect(gs.speed).toBeCloseTo(expectedSpeed, 10);
    expect(gs.distance).toBeCloseTo(expectedSpeed * DT, 10);
    expect(gs.duration).toBeCloseTo(DT, 10);
    // First-step balance is the deterministic entry kick plus one integration step.
    expect(Math.abs(gs.balance)).toBeGreaterThan(GRIND_ENTRY_KICK - 1e-6);
    expect(Math.abs(gs.balance)).toBeLessThan(GRIND_ENTRY_KICK + 1e-3);
    expect(gs.balanceDanger).toBeCloseTo(Math.abs(gs.balance) / GRIND.balanceFail, 12);
    // Fresh state had balance 0, so delta equals the new balance.
    expect(r.balanceDelta).toBeCloseTo(gs.balance, 10);
  });

  it('initializes progress from the entry station when locking mid-rail in reverse', () => {
    const sys = new GrindSystem([railTarget({ id: 'reverse-init' })]);
    const entry = mustEntry(sys, { x: 7, y: 0, z: 0 }, { x: -8, y: 0, z: 0 });
    expect(entry.direction).toBe(-1);
    const gs = makeGrindState();
    const r = sys.step(DT, gs, entry, 0, 1, 1);
    expect(r.exit).toBe('none');
    expect(gs.direction).toBe(-1);
    const expectedSpeed = 8 - GRIND_FRICTION.metal * DT;
    expect(gs.speed).toBeCloseTo(expectedSpeed, 10);
    expect(gs.progress).toBeCloseTo(0.7 - (expectedSpeed * DT) / 10, 10);
  });

  it('keeps balanceDelta equal to the per-step change in gs.balance under steering', () => {
    const sys = new GrindSystem([railTarget({ id: 'delta', end: { x: 200, y: 0, z: 0 } })]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
    const gs = makeGrindState();
    let previous = gs.balance; // 0 on a fresh state
    let result = sys.step(DT, gs, entry, 0, 1, 1);
    expect(result.balanceDelta).toBeCloseTo(gs.balance - previous, 10);
    previous = gs.balance;
    for (let i = 0; i < 240; i++) {
      const steer = balancePController(gs.balance);
      result = sys.step(DT, gs, entry, steer, 1, 1);
      expect(result.balanceDelta).toBeCloseTo(gs.balance - previous, 10);
      expect(gs.balanceDanger).toBeCloseTo(clamp(Math.abs(gs.balance) / GRIND.balanceFail, 0, 1), 12);
      expect(Math.abs(gs.balance)).toBeLessThanOrEqual(GRIND.balanceFail);
      expect(Number.isFinite(gs.speed)).toBe(true);
      previous = gs.balance;
      if (result.exit !== 'none') break;
    }
  });

  it('advances along the rail and exits with "end" at progress 1 (forward)', () => {
    const target = railTarget({ id: 'end-forward' }); // 10 m metal rail
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
    const { gs, result, maxAbsBalance } = runGrind(sys, entry, (s) => balancePController(s.balance), { maxSeconds: 6 });
    expect(result.exit).toBe('end');
    expect(gs.active).toBe(false);
    expect(gs.progress).toBe(1);
    expect(gs.direction).toBe(1);
    expect(gs.distance).toBeGreaterThan(9.99);
    expect(gs.distance).toBeLessThan(10.05);
    // Metal friction 1.0 m/s^2: v_end^2 = 8^2 - 2*1*10 = 44.
    expect(gs.speed).toBeCloseTo(Math.sqrt(44), 1);
    // t = (v0 - v_end) / a = (8 - 6.633) / 1 = 1.367 s.
    expect(gs.duration).toBeCloseTo(8 - Math.sqrt(44), 1);
    expect(maxAbsBalance).toBeLessThan(0.6);
    expect(gs.balanceDanger).toBeLessThan(0.6);
  });

  it('exits at progress 0 when travelling in reverse, using only the remaining rail length', () => {
    const target = railTarget({ id: 'end-reverse' }); // entry at x=7 -> 7 m to travel
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 7, y: 0, z: 0 }, { x: -8, y: 0, z: 0 });
    const { gs, result } = runGrind(sys, entry, (s) => balancePController(s.balance), { maxSeconds: 6 });
    expect(result.exit).toBe('end');
    expect(gs.active).toBe(false);
    expect(gs.progress).toBe(0);
    expect(gs.direction).toBe(-1);
    expect(gs.distance).toBeGreaterThan(6.99);
    expect(gs.distance).toBeLessThan(7.05);
    // v_end^2 = 64 - 2*1*7 = 50; t = 8 - sqrt(50) = 0.929 s.
    expect(gs.speed).toBeCloseTo(Math.sqrt(50), 1);
    expect(gs.duration).toBeCloseTo(8 - Math.sqrt(50), 1);
  });

  it('uses rail slope: downhill maintains/gains speed, uphill loses it faster', () => {
    // 10 m horizontal, drops 1 m (grade -0.10); 3D length = sqrt(101).
    const down = railTarget({ id: 'downhill', start: { x: 0, y: 2, z: 0 }, end: { x: 10, y: 1, z: 0 } });
    const sys = new GrindSystem([down]);
    // Rolling downhill (direction +1): slopeAccel = -0.1 * 1 * 16.5 = -1.65; metal friction 1.0 -> net +0.65 m/s^2.
    const downEntry = mustEntry(sys, { x: 1, y: 1.9, z: 0 }, { x: 8, y: 0, z: 0 });
    let gs = makeGrindState();
    sys.step(DT, gs, downEntry, 0, 1, 1);
    expect(gs.speed).toBeCloseTo(8 + (0.1 * PHYSICS.playerGravity - 1.0) * DT, 9);
    expect(gs.speed).toBeGreaterThan(8);

    // Rolling uphill (direction -1): slopeAccel = +1.65 -> decel = 2.65 m/s^2.
    const upEntry = mustEntry(sys, { x: 9, y: 1.1, z: 0 }, { x: -8, y: 0, z: 0 });
    expect(upEntry.direction).toBe(-1);
    gs = makeGrindState();
    sys.step(DT, gs, upEntry, 0, 1, 1);
    expect(gs.speed).toBeCloseTo(8 - (0.1 * PHYSICS.playerGravity + 1.0) * DT, 9);

    // On concrete the downhill friction (2.4) still exceeds the slope gain (1.65), so it slows, but less than on flat concrete.
    const concreteDown = railTarget({ id: 'concrete-down', surface: 'concrete', start: { x: 0, y: 2, z: 0 }, end: { x: 10, y: 1, z: 0 } });
    const cs = new GrindSystem([concreteDown]);
    const ce = mustEntry(cs, { x: 1, y: 1.9, z: 0 }, { x: 8, y: 0, z: 0 });
    gs = makeGrindState();
    cs.step(DT, gs, ce, 0, 1, 1);
    expect(gs.speed).toBeCloseTo(8 - (2.4 - 0.1 * PHYSICS.playerGravity) * DT, 9);
  });

  it('fails balance with zero steering (deterministic, ~3 s) and stays within [-1, 1]', () => {
    const target = railTarget({ id: 'idle-bail', end: { x: 200, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });

    // Validate invariants while stepping forward.
    const gsA = makeGrindState();
    let rA = sys.step(DT, gsA, entry, 0, 1, 1);
    let steps = 1;
    const timelineA: number[] = [gsA.balance];
    while (rA.exit === 'none' && steps < 120 * 20) {
      rA = sys.step(DT, gsA, entry, 0, 1, 1);
      expect(Number.isFinite(gsA.balance)).toBe(true);
      expect(Math.abs(gsA.balance)).toBeLessThanOrEqual(1);
      expect(gsA.balanceDanger).toBeGreaterThanOrEqual(0);
      expect(gsA.balanceDanger).toBeLessThanOrEqual(1);
      timelineA.push(gsA.balance);
      steps++;
    }
    expect(rA.exit).toBe('bail');
    expect(gsA.active).toBe(false);
    expect(Math.abs(gsA.balance)).toBe(1);
    expect(gsA.balanceDanger).toBe(1);
    expect(gsA.duration).toBeGreaterThan(1.5);
    expect(gsA.duration).toBeLessThan(5.5);
    // Speed was still healthy; the bail was caused by balance, not a stall.
    expect(gsA.speed).toBeGreaterThan(GRIND_STALL_SPEED + 1);

    // Exact same inputs on the same system produce the exact same trajectory.
    const runB = runGrind(sys, entry, () => 0, { maxSeconds: 20 });
    expect(runB.result.exit).toBe('bail');
    expect(runB.gs.duration).toBe(gsA.duration);
    expect(runB.gs.balance).toBe(gsA.balance);
    expect(runB.timeline).toEqual(timelineA);

    // A different target id gets its own deterministic kick/noise phase.
    const other = railTarget({ id: 'idle-bail-2', end: { x: 200, y: 0, z: 0 } });
    const otherSys = new GrindSystem([other]);
    const otherEntry = mustEntry(otherSys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
    const otherRun = runGrind(otherSys, otherEntry, () => 0, { maxSeconds: 20 });
    expect(otherRun.result.exit).toBe('bail');
    // Independent of target id, idle failure still lands in the same ballpark.
    expect(otherRun.gs.duration).toBeGreaterThan(1.5);
    expect(otherRun.gs.duration).toBeLessThan(5.5);
  });

  it('bails from zero steering in a bounded window for every target id/phase', () => {
    for (let i = 0; i < 24; i++) {
      const target = railTarget({ id: `robust-${i}`, end: { x: 400, y: 0, z: 0 } });
      const sys = new GrindSystem([target]);
      const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
      const { gs, result } = runGrind(sys, entry, () => 0, { maxSeconds: 8 });
      expect(result.exit).toBe('bail');
      expect(gs.duration).toBeGreaterThan(1.5);
      expect(gs.duration).toBeLessThan(5.5);
      expect(gs.balanceDanger).toBe(1);
    }
  });

  it('stabilizes indefinitely with sign-aware corrective steering', () => {
    const target = railTarget({ id: 'endless', start: { x: 0, y: 0, z: 0 }, end: { x: 3000, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
    const { gs, result, maxAbsBalance, timeline } = runGrind(sys, entry, (s) => balancePController(s.balance), {
      frictionMul: 0,
      maxSeconds: 8,
    });
    expect(result.exit).toBe('none');
    expect(gs.active).toBe(true);
    expect(gs.duration).toBeCloseTo(8, 2);
    expect(maxAbsBalance).toBeLessThan(0.6);
    expect(gs.balanceDanger).toBeLessThan(0.6);
    expect(timeline.length).toBe(Math.round(8 / DT));
    // No friction: 10 m/s for 8 s -> 80 m.
    expect(gs.distance).toBeCloseTo(80, 1);
    expect(gs.progress).toBeCloseTo(80 / 3000, 6);

    // Bang-bang steering opposite to the tilt also holds.
    const bang = runGrind(sys, entry, (s) => (s.balance > 0.005 ? -0.8 : s.balance < -0.005 ? 0.8 : 0), {
      frictionMul: 0,
      maxSeconds: 6,
    });
    expect(bang.result.exit).toBe('none');
    expect(bang.maxAbsBalance).toBeLessThan(0.3);
  });

  it('recovers a displaced tilt with corrective steering, while steering with the tilt fails faster', () => {
    const target = railTarget({ id: 'recovery', start: { x: 0, y: 0, z: 0 }, end: { x: 3000, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 9, y: 0, z: 0 });

    // Displace balance to +0.4 (tilted right) and steer left (negative): balance must move back toward 0.
    const gs = makeGrindState();
    sys.step(DT, gs, entry, 0, 1, 0);
    gs.balance = 0.4;
    // First step after displacement: old balance 0.4, delta reflects the corrective push.
    let r = sys.step(DT, gs, entry, -1, 1, 0);
    expect(r.balanceDelta).toBeLessThan(0);
    expect(gs.balance).toBeLessThan(0.4);
    for (let i = 0; i < Math.round(1.2 / DT); i++) {
      r = sys.step(DT, gs, entry, balancePController(gs.balance), 1, 0);
      expect(r.exit).toBe('none');
    }
    // Settles near the P-controller equilibrium (noise / (input * kp - gravity) ~ 0.19), far from failing.
    expect(Math.abs(gs.balance)).toBeLessThan(0.25);
    expect(gs.balanceDanger).toBeLessThan(0.25);

    // Wrong-way steering: push in the direction the balance is already falling.
    const idle = runGrind(sys, entry, () => 0, { frictionMul: 0, maxSeconds: 12 });
    const wrong = runGrind(sys, entry, (s) => (s.balance >= 0 ? 1 : -1), { frictionMul: 0, maxSeconds: 12 });
    expect(idle.result.exit).toBe('bail');
    expect(wrong.result.exit).toBe('bail');
    expect(wrong.gs.duration).toBeLessThan(idle.gs.duration);
    expect(wrong.gs.duration).toBeLessThan(1.5);
  });

  it('bails when friction stalls the skater before the rail end', () => {
    const target = railTarget({ id: 'stall', surface: 'concrete', end: { x: 200, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 2.5, y: 0, z: 0 });
    // Concrete 2.4 * frictionMul 5 = 12 m/s^2: 2.5 -> 0.2 m/s in ~0.19 s.
    const { gs, result } = runGrind(sys, entry, (s) => balancePController(s.balance), { frictionMul: 5, maxSeconds: 5 });
    expect(result.exit).toBe('bail');
    expect(gs.active).toBe(false);
    expect(gs.speed).toBeLessThanOrEqual(GRIND_STALL_SPEED);
    expect(gs.duration).toBeLessThan(0.5);
    expect(gs.progress).toBeLessThan(0.05); // nowhere near the end (progress 1)
    expect(gs.distance).toBeGreaterThan(0);
  });

  it('bails after GRIND.maxGrindTime even when perfectly balanced', () => {
    const target = railTarget({ id: 'forever', start: { x: 0, y: 0, z: 0 }, end: { x: 6000, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
    // No friction so balance is the only thing that could bail before the time limit.
    const { gs, result, maxAbsBalance } = runGrind(sys, entry, (s) => balancePController(s.balance), {
      frictionMul: 0,
      maxSeconds: GRIND.maxGrindTime + 3,
    });
    expect(result.exit).toBe('bail');
    expect(gs.active).toBe(false);
    expect(gs.duration).toBeGreaterThan(GRIND.maxGrindTime);
    expect(gs.duration).toBeLessThan(GRIND.maxGrindTime + 0.05);
    expect(maxAbsBalance).toBeLessThan(0.6);
    expect(gs.progress).toBeLessThan(1);
  });

  it('resets hidden balance velocity for each new grind (fresh grind repeats exactly)', () => {
    const target = railTarget({ id: 'repeat', end: { x: 200, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });

    // First grind: run until bail.
    const first = runGrind(sys, entry, () => 0, { maxSeconds: 20 });
    expect(first.result.exit).toBe('bail');
    // Second grind reusing the SAME gs object: mark inactive + duration 0 (as a controller would).
    first.gs.active = false;
    first.gs.duration = 0;
    first.gs.balance = 0;
    first.gs.progress = 0;
    first.gs.speed = 0;
    first.gs.distance = 0;
    let r = sys.step(DT, first.gs, entry, 0, 1, 1);
    const replay: number[] = [first.gs.balance];
    let steps = 1;
    while (r.exit === 'none' && steps < 120 * 20) {
      r = sys.step(DT, first.gs, entry, 0, 1, 1);
      replay.push(first.gs.balance);
      steps++;
    }
    expect(r.exit).toBe('bail');
    expect(first.gs.duration).toBe(first.gs.duration); // finite
    expect(replay).toEqual(first.timeline);
    expect(first.gs.duration).toBeCloseTo(first.timeline.length * DT, 6);

    // reset() clears hidden state without affecting future determinism.
    sys.reset();
    const third = runGrind(sys, entry, () => 0, { maxSeconds: 20 });
    expect(third.timeline).toEqual(first.timeline);
  });

  it('sanitizes non-finite inputs and corrupted state (no NaN, no throw)', () => {
    const target = railTarget({ id: 'guards', end: { x: 100, y: 0, z: 0 } });
    const sys = new GrindSystem([target]);
    const entry = mustEntry(sys, { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });

    // Garbage steering/scale inputs on a fresh state.
    const gs = makeGrindState();
    let r = sys.step(DT, gs, entry, NaN, NaN, NaN);
    expect(r.exit).toBe('none');
    for (const v of [gs.speed, gs.balance, gs.balanceDanger, gs.progress, gs.duration, gs.distance, r.balanceDelta]) {
      expect(Number.isFinite(v)).toBe(true);
    }

    // Corrupted continuation state (duration > 0 so step does not re-initialize).
    gs.duration = 1;
    gs.speed = NaN;
    gs.balance = NaN;
    gs.progress = NaN;
    gs.distance = NaN;
    gs.active = true;
    gs.direction = 1;
    r = sys.step(DT, gs, entry, NaN, -3, Infinity);
    for (const v of [gs.speed, gs.balance, gs.balanceDanger, gs.progress, gs.duration, gs.distance, r.balanceDelta]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(r.exit).toBe('bail'); // speed was NaN -> sanitized to 0 -> stall
    expect(gs.speed).toBe(0);
    expect(Math.abs(gs.balance)).toBeLessThan(0.1); // NaN balance restarted from 0, only one small step applied

    // Zero / negative dt is a no-op for integration.
    const gs2 = makeGrindState();
    sys.step(DT, gs2, entry, 0, 1, 1);
    const snap = { ...gs2 };
    r = sys.step(0, gs2, entry, 0.5, 1, 1);
    expect(r.exit).toBe('none');
    expect(r.balanceDelta).toBe(0);
    expect(gs2.speed).toBe(snap.speed);
    expect(gs2.balance).toBe(snap.balance);
    expect(gs2.progress).toBe(snap.progress);
    expect(gs2.duration).toBe(snap.duration);
    r = sys.step(-5, gs2, entry, 0.5, 1, 1);
    expect(r.exit).toBe('none');
    expect(gs2.duration).toBe(snap.duration);

    // Huge dt is clamped to PHYSICS.maxFrameDt.
    const gs3 = makeGrindState();
    const r3 = sys.step(10, gs3, entry, 0, 1, 1);
    expect(r3.exit).toBe('none');
    expect(gs3.duration).toBeCloseTo(PHYSICS.maxFrameDt, 12);
    expect(Number.isFinite(gs3.speed)).toBe(true);
    expect(Number.isFinite(gs3.balance)).toBe(true);

    // Bad entry speed never yields NaN: 0 m/s bails on stall.
    const badEntry: GrindEntry = { ...entry, speed: NaN };
    const gs4 = makeGrindState();
    const r4 = sys.step(DT, gs4, badEntry, 0, 1, 1);
    expect(r4.exit).toBe('bail');
    expect(gs4.speed).toBe(0);
    expect(Number.isFinite(gs4.balance)).toBe(true);
    expect(Number.isFinite(r4.balanceDelta)).toBe(true);
  });

  it('is deterministic across separate GrindSystem instances', () => {
    const target = railTarget({ id: 'det', end: { x: 300, y: 0, z: 0 } });
    const entryOf = (s: GrindSystem) => mustEntry(s, { x: 2, y: 0, z: 0.1 }, { x: 9, y: 0, z: 0 });
    const a = runGrind(new GrindSystem([target]), entryOf(new GrindSystem([target])), () => 0.15, { maxSeconds: 15 });
    const b = runGrind(new GrindSystem([target]), entryOf(new GrindSystem([target])), () => 0.15, { maxSeconds: 15 });
    expect(a.timeline).toEqual(b.timeline);
    expect(a.result).toEqual(b.result);
    expect(a.gs).toEqual(b.gs);
  });
});

// ---------------------------------------------------------------------------
// GrindSystem.popExit / endExit
// ---------------------------------------------------------------------------

describe('GrindSystem.popExit / endExit', () => {
  it('pops along the rail with upward velocity, forwardKeep speed and aligned yaw', () => {
    const target = railTarget({ id: 'pop' }); // +X, 10 m
    const sys = new GrindSystem([target]);
    const gs = makeGrindState({ active: true, targetId: 'pop', direction: 1, speed: 8, progress: 0.4, balance: 0.1, duration: 0.5 });
    const out = sys.popExit(gs, target);
    expect(out.velocity.x).toBeCloseTo(8 * GRIND.popForwardKeep, 10);
    expect(out.velocity.y).toBeCloseTo(GRIND.popUpSpeed, 10);
    expect(out.velocity.z).toBeCloseTo(0, 10);
    expect(out.velocity.y).toBeCloseTo(4.6, 10);
    // +X travel: forward(yaw) = (-sin yaw, 0, -cos yaw) => yaw = -PI/2.
    expect(out.yaw).toBeCloseTo(-Math.PI / 2, 10);
    const fwd = forwardFromYaw(out.yaw);
    expect(fwd.x).toBeCloseTo(1, 10);
    expect(fwd.z).toBeCloseTo(0, 10);
    // Pure: does not mutate gs.
    expect(gs.speed).toBe(8);
    expect(gs.active).toBe(true);
    expect(gs.duration).toBe(0.5);
  });

  it('reverses for direction -1 and follows diagonal rail yaw', () => {
    const diag = railTarget({ id: 'diag-pop', start: { x: 1, y: 2, z: 1 }, end: { x: 4, y: 2, z: 5 } }); // horizontal unit (0.6, 0.8)
    const sys = new GrindSystem([diag]);
    const gs = makeGrindState({ active: true, targetId: 'diag-pop', direction: 1, speed: 10 });

    const fwdOut = sys.popExit(gs, diag);
    expect(fwdOut.velocity.x).toBeCloseTo(0.6 * 10 * GRIND.popForwardKeep, 10);
    expect(fwdOut.velocity.y).toBeCloseTo(GRIND.popUpSpeed, 10);
    expect(fwdOut.velocity.z).toBeCloseTo(0.8 * 10 * GRIND.popForwardKeep, 10);
    const fwd = forwardFromYaw(fwdOut.yaw);
    expect(fwd.x).toBeCloseTo(0.6, 9);
    expect(fwd.z).toBeCloseTo(0.8, 9);

    gs.direction = -1;
    const backOut = sys.popExit(gs, diag);
    expect(backOut.velocity.x).toBeCloseTo(-0.6 * 10 * GRIND.popForwardKeep, 10);
    expect(backOut.velocity.y).toBeCloseTo(GRIND.popUpSpeed, 10);
    expect(backOut.velocity.z).toBeCloseTo(-0.8 * 10 * GRIND.popForwardKeep, 10);
    const back = forwardFromYaw(backOut.yaw);
    expect(back.x).toBeCloseTo(-0.6, 9);
    expect(back.z).toBeCloseTo(-0.8, 9);
  });

  it('endExit keeps the rail direction/yaw with endEjectSpeed and no upward pop', () => {
    const target = railTarget({ id: 'end-eject', start: { x: 0, y: 2, z: 0 }, end: { x: 0, y: 2, z: -10 } }); // travels -Z
    const sys = new GrindSystem([target]);
    const gs = makeGrindState({ active: true, targetId: 'end-eject', direction: 1, speed: 9 });
    const end = sys.endExit(gs, target);
    expect(end.velocity.x).toBeCloseTo(0, 10);
    expect(end.velocity.y).toBe(0);
    expect(end.velocity.z).toBeCloseTo(-9 * GRIND.endEjectSpeed, 10);
    expect(end.yaw).toBeCloseTo(0, 10); // yaw 0 faces -Z
    const fwd = forwardFromYaw(end.yaw);
    expect(fwd.z).toBeCloseTo(-1, 10);
    // Same yaw as a pop exit in the same direction.
    expect(end.yaw).toBeCloseTo(sys.popExit(gs, target).yaw, 12);
    expect(end.yaw).toBeCloseTo(0, 10);
  });

  it('guards zero/NaN speeds and degenerate targets without NaN', () => {
    const target = railTarget({ id: 'guards-pop' });
    const sys = new GrindSystem([target]);

    const stopped = sys.popExit(makeGrindState({ direction: 1, speed: 0 }), target);
    expect(stopped.velocity).toEqual({ x: 0, y: GRIND.popUpSpeed, z: 0 });
    expect(Number.isFinite(stopped.yaw)).toBe(true);

    const nanSpeed = sys.popExit(makeGrindState({ direction: -1, speed: NaN }), target);
    expect(nanSpeed.velocity.x).toBe(0);
    expect(nanSpeed.velocity.y).toBe(GRIND.popUpSpeed);
    expect(nanSpeed.velocity.z).toBe(0);
    expect(Number.isFinite(nanSpeed.yaw)).toBe(true);

    const degenerate = railTarget({ id: 'degenerate', start: { x: 1, y: 1, z: 1 }, end: { x: 1, y: 1, z: 1 } });
    const degenOut = sys.popExit(makeGrindState({ direction: 1, speed: 8 }), degenerate);
    expect(degenOut.velocity).toEqual({ x: 0, y: GRIND.popUpSpeed, z: 0 });
    expect(degenOut.yaw).toBe(0);
    const degenEnd = sys.endExit(makeGrindState({ direction: 1, speed: 8 }), degenerate);
    expect(degenEnd.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(degenEnd.yaw).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// ManualSystem
// ---------------------------------------------------------------------------

describe('ManualSystem', () => {
  it('fails from zero balance with no steering in ~1.5-2.5 s and clamps outputs', () => {
    const ms = new ManualSystem();
    const r = simulateManual(ms, 'manual', () => 0, { speed: 6, maxTime: 6 });
    expect(r.failed).toBe(true);
    expect(r.elapsed).toBeGreaterThan(1.5);
    expect(r.elapsed).toBeLessThan(2.7);
    expect(r.balance).toBe(1); // manual noise drifts positive -> clamped to +fail
    expect(r.danger).toBe(1);
    expect(ms.getElapsed()).toBeCloseTo(r.elapsed, 1);
    expect(Number.isFinite(ms.getVelocity())).toBe(true);
    expect(Math.abs(ms.getVelocity())).toBeGreaterThan(0);

    // It stays upright for the first half second.
    const early = simulateManual(new ManualSystem(), 'manual', () => 0, { speed: 6, maxTime: 0.5 });
    expect(early.failed).toBe(false);
    expect(Math.abs(early.balance)).toBeLessThan(0.2);
    expect(early.danger).toBeCloseTo(Math.abs(early.balance) / MANUAL.balanceFail, 10);
  });

  it('nose manual is more sensitive and fails sooner than a regular manual', () => {
    const manual = simulateManual(new ManualSystem(), 'manual', () => 0, { speed: 6, maxTime: 6 });
    const nose = simulateManual(new ManualSystem(), 'nose', () => 0, { speed: 6, maxTime: 6 });
    expect(manual.failed).toBe(true);
    expect(nose.failed).toBe(true);
    expect(nose.elapsed).toBeLessThan(manual.elapsed);
    expect(manual.elapsed - nose.elapsed).toBeGreaterThan(0.08);
    expect(nose.balance).toBe(-1); // nose noise drifts negative
    expect(MANUAL_NOSE_GRAVITY_SCALE).toBeGreaterThan(1);

    // Same negative tilt and neutral steer: nose accelerates further away on the very first step.
    const m = new ManualSystem();
    const n = new ManualSystem();
    const mr = m.update(DT, 'manual', -0.45, 0, 6, true);
    const nr = n.update(DT, 'nose', -0.45, 0, 6, true);
    expect(nr.balance).toBeLessThan(mr.balance);
    expect(nr.danger).toBeGreaterThan(mr.danger);
  });

  it('higher speed slightly increases noise (fails no later at speed than at rest)', () => {
    const slow = simulateManual(new ManualSystem(), 'manual', () => 0, { speed: 0, maxTime: 6 });
    const fast = simulateManual(new ManualSystem(), 'manual', () => 0, { speed: 12, maxTime: 6 });
    expect(slow.failed).toBe(true);
    expect(fast.failed).toBe(true);
    expect(fast.elapsed).toBeLessThan(slow.elapsed);
  });

  it('holds manual and nose manual indefinitely with sign-aware corrective steering', () => {
    for (const kind of ['manual', 'nose'] as const) {
      // Smooth proportional steering: steer = clamp(-1.2 * balance).
      const ms = new ManualSystem();
      const held = simulateManual(ms, kind, (b) => -1.2 * b, { speed: 7, maxTime: 8 });
      expect(held.failed).toBe(false);
      expect(held.maxAbs).toBeLessThan(0.6);
      expect(held.danger).toBeLessThan(0.6);
      expect(ms.getElapsed()).toBeGreaterThan(7.9);

      // Bang-bang steering away from the tilt also holds, tightly centered.
      const bang = simulateManual(new ManualSystem(), kind, (b) => (b > 0.01 ? -0.8 : b < -0.01 ? 0.8 : 0), {
        speed: 7,
        maxTime: 6,
      });
      expect(bang.failed).toBe(false);
      expect(bang.maxAbs).toBeLessThan(0.25);
      expect(bang.danger).toBeLessThan(0.25);
    }
  });

  it('recovers a tilted manual with corrective steering, while steering into the tilt fails faster', () => {
    // Start tilted right (+0.4) and steer hard left (negative): balance moves back toward center.
    const ms = new ManualSystem();
    let b = 0.4;
    for (let i = 0; i < Math.round(0.2 / DT); i++) {
      const res = ms.update(DT, 'manual', b, -1, 6, true);
      expect(res.failed).toBe(false);
      b = res.balance;
    }
    expect(b).toBeLessThan(0.38);
    expect(b).toBeGreaterThan(0);

    // Then stabilize with a PD controller (uses the hidden velocity estimated from the returned balance).
    let prev = b;
    let finalAbs = Math.abs(b);
    for (let i = 0; i < Math.round(1.5 / DT); i++) {
      const vel = (b - prev) / DT;
      const steer = clamp(-(1.5 * b + 0.5 * vel), -1, 1);
      prev = b;
      const res = ms.update(DT, 'manual', b, steer, 6, true);
      expect(res.failed).toBe(false);
      b = res.balance;
      finalAbs = Math.abs(b);
    }
    expect(finalAbs).toBeLessThan(0.25);
    expect(Math.abs(b)).toBeLessThan(0.25);

    // Steering with the drift accelerates failure for both variants.
    for (const kind of ['manual', 'nose'] as const) {
      const idle = simulateManual(new ManualSystem(), kind, () => 0, { speed: 6, maxTime: 6 });
      expect(idle.failed).toBe(true);
      const driftSign = Math.sign(idle.balance) || 1;
      const wrong = simulateManual(new ManualSystem(), kind, () => driftSign, { speed: 6, maxTime: 6 });
      expect(wrong.failed).toBe(true);
      expect(wrong.elapsed).toBeLessThan(idle.elapsed);
      expect(wrong.elapsed).toBeLessThan(1.2);
    }
  });

  it('resets velocity and clock when inactive and on false -> true activation edges', () => {
    const ms = new ManualSystem();
    // Build up tilt/velocity while active.
    let r: ManualUpdateResult = ms.update(DT, 'manual', 0, 0.6, 6, true);
    for (let i = 0; i < 40; i++) r = ms.update(DT, 'manual', r.balance, 0.6, 6, true);
    expect(ms.getVelocity()).not.toBe(0);
    expect(ms.getElapsed()).toBeGreaterThan(0.3);

    // Inactive call: never fails, clamps balance, danger from clamped value, clears hidden state.
    const off = ms.update(DT, 'manual', 0.3, 0, 6, false);
    expect(off.balance).toBeCloseTo(0.3, 12);
    expect(off.danger).toBeCloseTo(0.3, 12);
    expect(off.failed).toBe(false);
    expect(ms.getVelocity()).toBe(0);
    expect(ms.getElapsed()).toBe(0);

    const offHigh = ms.update(DT, 'manual', 99, NaN, NaN, false);
    expect(offHigh.failed).toBe(false);
    expect(offHigh.balance).toBe(MANUAL.balanceFail);
    expect(offHigh.danger).toBe(1);
    const offNeg = ms.update(DT, 'manual', -99, NaN, NaN, false);
    expect(offNeg.balance).toBe(-MANUAL.balanceFail);
    expect(offNeg.danger).toBe(1);
    expect(offNeg.failed).toBe(false);

    // After deactivation, the next activation behaves exactly like a fresh instance.
    const fresh = new ManualSystem();
    const afterInactive = simulateManual(ms, 'manual', () => 0, { speed: 6, maxTime: 6 });
    const fromFresh = simulateManual(fresh, 'manual', () => 0, { speed: 6, maxTime: 6 });
    expect(afterInactive.elapsed).toBe(fromFresh.elapsed);
    expect(afterInactive.balance).toBe(fromFresh.balance);

    // Pausing (inactive) resets velocity so an immediate re-activation matches a new instance step for step.
    const a = new ManualSystem();
    a.update(DT, 'manual', 0.2, 0.5, 6, true);
    a.update(DT, 'manual', 0.25, 0.5, 6, true);
    a.update(DT, 'manual', 0, 0, 6, false);
    const c = new ManualSystem();
    expect(a.update(DT, 'manual', 0.2, -0.3, 6, true)).toEqual(c.update(DT, 'manual', 0.2, -0.3, 6, true));

    // reset() clears everything mid-run.
    const mid = new ManualSystem();
    let q = mid.update(DT, 'manual', 0.1, 0.4, 6, true);
    for (let i = 0; i < 20; i++) q = mid.update(DT, 'manual', q.balance, 0.4, 6, true);
    mid.reset();
    expect(mid.getVelocity()).toBe(0);
    expect(mid.getElapsed()).toBe(0);
    const afterReset = simulateManual(mid, 'nose', () => 0, { speed: 6, maxTime: 6 });
    const freshNose = simulateManual(new ManualSystem(), 'nose', () => 0, { speed: 6, maxTime: 6 });
    expect(afterReset.elapsed).toBe(freshNose.elapsed);
    expect(afterReset.balance).toBe(freshNose.balance);
  });

  it('fails after MANUAL.maxManualTime even when perfectly balanced', () => {
    const ms = new ManualSystem();
    const r = simulateManual(ms, 'manual', (b) => -1.2 * b, { speed: 6, maxTime: MANUAL.maxManualTime + 2 });
    expect(r.failed).toBe(true);
    expect(r.elapsed).toBeGreaterThan(MANUAL.maxManualTime - 1e-6);
    expect(r.elapsed).toBeLessThan(MANUAL.maxManualTime + 0.05);
    // The failure was the time limit, not balance.
    expect(Math.abs(r.balance)).toBeLessThan(0.6);
    expect(r.danger).toBeLessThan(0.6);
    expect(ms.getElapsed()).toBeGreaterThan(MANUAL.maxManualTime);
  });

  it('returns finite, clamped values for hostile inputs and boundary balance values', () => {
    const ms = new ManualSystem();

    // Inactive with NaN inputs.
    let r = ms.update(NaN, 'manual', NaN, NaN, NaN, false);
    expect(r.balance).toBe(0);
    expect(r.danger).toBe(0);
    expect(r.failed).toBe(false);

    // Active with NaN inputs: no NaN in output, no failure on the first (zero-length) step.
    ms.reset();
    r = ms.update(NaN, 'manual', NaN, NaN, NaN, true);
    expect(Number.isFinite(r.balance)).toBe(true);
    expect(Number.isFinite(r.danger)).toBe(true);
    expect(r.failed).toBe(false);
    expect(ms.getElapsed()).toBe(0);

    // Negative dt does not integrate.
    r = ms.update(-1, 'manual', 0.1, 0, 6, false);
    expect(r.balance).toBeCloseTo(0.1, 12);
    expect(r.failed).toBe(false);

    // Huge dt is clamped to PHYSICS.maxFrameDt.
    ms.reset();
    r = ms.update(100, 'manual', 0, 0, 6, true);
    expect(Number.isFinite(r.balance)).toBe(true);
    expect(r.failed).toBe(false);
    expect(ms.getElapsed()).toBeCloseTo(PHYSICS.maxFrameDt, 12);

    // Boundary: |balance| >= fail fails immediately and is clamped to +-fail.
    ms.reset();
    r = ms.update(DT, 'manual', 1, 0, 6, true);
    expect(r.failed).toBe(true);
    expect(r.balance).toBe(1);
    expect(r.danger).toBe(1);
    // A new attempt starts after going inactive (or reset), with zero velocity/clock.
    ms.update(DT, 'manual', 0, 0, 6, false);
    r = ms.update(DT, 'manual', -1, 0, 6, true);
    expect(r.failed).toBe(true);
    expect(r.balance).toBe(-1);
    expect(r.danger).toBe(1);

    // Oversized balance input is clamped.
    ms.reset();
    r = ms.update(DT, 'nose', 50, 0, 6, true);
    expect(r.failed).toBe(true);
    expect(r.balance).toBe(1);
    expect(r.danger).toBe(1);

    // Active kind 'none' is treated as a normal manual (still finite / bounded).
    ms.reset();
    const noneRes = simulateManual(ms, 'none', (b) => -1.2 * b, { speed: 6, maxTime: 2 });
    expect(noneRes.failed).toBe(false);
    expect(Number.isFinite(noneRes.balance)).toBe(true);

    // After a failed update, continuing with active=true at the failed balance stays failed (no soft reset).
    const cont = new ManualSystem();
    let k = cont.update(DT, 'manual', 1, 0, 6, true);
    expect(k.failed).toBe(true);
    k = cont.update(DT, 'manual', k.balance, 0, 6, true);
    expect(k.failed).toBe(true);
    expect(k.balance).toBe(1);
  });

  it('is deterministic across instances for identical call sequences', () => {
    const run = () => {
      const ms = new ManualSystem();
      return simulateManual(ms, 'nose', (b, t) => clamp(-1.3 * b + 0.2 * Math.sin(t * 3), -1, 1), {
        speed: 8,
        maxTime: 8,
      });
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a.failed).toBe(false);
  });
});
