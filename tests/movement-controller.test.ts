import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  emptyInputSnapshot,
  type ActionName,
  type ColliderSpec,
  type GameEvent,
  type GrindTarget,
  type InputSnapshot,
  type SpawnPose,
  type SurfaceKind,
  type Vec3,
} from '../src/contracts';
import { BOARD, GRIND, MANUAL, MOVEMENT, PHYSICS, SURFACE_DEFINITIONS } from '../src/config/tuning';
import { EventBus } from '../src/core/EventBus';
import { clamp, forwardFromYaw, quatRotateVec, seededRandom } from '../src/core/math';
import { RapierPhysics } from '../src/physics/RapierPhysics';
import { SkateController } from '../src/movement';
import { SkateController as SkateControllerDirect } from '../src/movement/SkateController';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const GROUND: ColliderSpec = {
  id: 'ground',
  shape: 'cuboid',
  surface: 'concrete',
  position: { x: 0, y: -0.5, z: 0 },
  halfExtents: { x: 200, y: 0.5, z: 200 },
  tag: 'ground',
};

function ground(surface: SurfaceKind = 'concrete'): ColliderSpec[] {
  return [{ ...GROUND, surface }];
}

const RAMP_ANGLE = (12 * Math.PI) / 180;
const RAMP_LEN = 40;
const RAMP_HALF_W = 10;
const RAMP_H = RAMP_LEN * Math.tan(RAMP_ANGLE);
const RAMP_TAN = Math.tan(RAMP_ANGLE);

/**
 * Trimesh ramp rising toward +Z in world space: world z=-10 → y=0, world z=30 → y=RAMP_H.
 * Downhill is -Z (yaw 0 faces downhill), uphill is +Z (yaw π).
 */
function rampCollider(): ColliderSpec {
  return {
    id: 'ramp',
    shape: 'trimesh',
    surface: 'concrete',
    position: { x: 0, y: 0, z: -10 },
    vertices: [
      -RAMP_HALF_W, 0, 0,
      RAMP_HALF_W, 0, 0,
      RAMP_HALF_W, RAMP_H, RAMP_LEN,
      -RAMP_HALF_W, RAMP_H, RAMP_LEN,
    ],
    indices: [0, 2, 1, 0, 3, 2],
    tag: 'ramp',
  };
}

interface StepInput {
  held?: Partial<Record<ActionName, boolean>>;
  pressed?: ActionName[];
  released?: ActionName[];
  steer?: number;
  pushAxis?: number;
  brakeAxis?: number;
}

type ActionMap = Record<ActionName, boolean>;

function makeInput(o: StepInput, tick = 0): InputSnapshot {
  const snap = emptyInputSnapshot(tick, tick / PHYSICS.fixedHz);
  const acts = snap.actions as ActionMap;
  if (o.held) {
    for (const k of Object.keys(o.held) as ActionName[]) acts[k] = !!o.held[k];
  }
  const pressed = snap.pressed as Set<ActionName>;
  const released = snap.released as Set<ActionName>;
  if (o.pressed) for (const a of o.pressed) pressed.add(a);
  if (o.released) for (const a of o.released) released.add(a);
  snap.steer = o.steer ?? 0;
  snap.pushAxis = o.pushAxis ?? 0;
  snap.brakeAxis = o.brakeAxis ?? 0;
  return snap;
}

const livePhysics: RapierPhysics[] = [];

afterEach(() => {
  for (const p of livePhysics.splice(0)) p.dispose();
});

beforeAll(async () => {
  // Warm the shared Rapier WASM init once.
  const p = new RapierPhysics();
  await p.init();
  p.dispose();
});

interface RigOptions {
  colliders: ColliderSpec[];
  grinds?: GrindTarget[];
  spawn?: SpawnPose;
}

interface Rig {
  physics: RapierPhysics;
  events: EventBus;
  log: GameEvent[];
  controller: SkateController;
  step: (o?: StepInput, n?: number) => void;
  tick: () => number;
}

async function makeRig(opts: RigOptions): Promise<Rig> {
  const physics = new RapierPhysics();
  livePhysics.push(physics);
  await physics.init();
  physics.addColliders(opts.colliders);
  const events = new EventBus();
  const log: GameEvent[] = [];
  events.onAny((e) => log.push(e));
  const controller = new SkateController({ physics, events });
  if (opts.grinds) controller.setGrinds(opts.grinds);
  const spawn: SpawnPose = opts.spawn ?? { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
  controller.reset(spawn, { emit: false });
  let t = 0;
  const step = (o?: StepInput, n = 1): void => {
    for (let k = 0; k < n; k++) {
      controller.step(PHYSICS.fixedDt, makeInput(o ?? {}, t), { tick: t, time: t / PHYSICS.fixedHz });
      t++;
    }
  };
  return { physics, events, log, controller, step, tick: () => t };
}

function eventsOf<T extends GameEvent['type']>(log: readonly GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return log.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}

function expectFiniteState(controller: SkateController): void {
  const p = controller.getState();
  const b = controller.getBoard();
  const c = controller.getContacts();
  const g = controller.getGrindState();
  const m = controller.getManualState();
  const nums: number[] = [
    p.position.x, p.position.y, p.position.z,
    p.velocity.x, p.velocity.y, p.velocity.z,
    p.yaw, p.forwardSpeed, p.speed, p.crouch, p.jumpCharge, p.airTime, p.coyoteTime, p.jumpBuffer,
    p.landingCompression, p.bailTimer, p.balance, p.balanceDanger, p.distance,
    p.groundNormal.x, p.groundNormal.y, p.groundNormal.z,
    b.position.x, b.position.y, b.position.z,
    b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w,
    b.velocity.x, b.velocity.y, b.velocity.z,
    b.flipAngle, b.shoveAngle, b.pitch, b.roll, b.flipProgress, b.shoveProgress, b.grabAmount, b.footFlick,
    c.groundNormal.x, c.groundNormal.y, c.groundNormal.z, c.distance, c.slopeAngle,
    g.progress, g.speed, g.balance, g.balanceDanger, g.duration, g.distance,
    m.balance, m.balanceDanger, m.duration,
  ];
  if (c.wallNormal) nums.push(c.wallNormal.x, c.wallNormal.y, c.wallNormal.z);
  for (const n of nums) expect(Number.isFinite(n), `non-finite state field: ${n}`).toBe(true);
  expect(Math.hypot(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w)).toBeCloseTo(1, 4);
  expect(p.crouch).toBeGreaterThanOrEqual(0);
  expect(p.crouch).toBeLessThanOrEqual(1);
  expect(p.jumpCharge).toBeGreaterThanOrEqual(0);
  expect(p.jumpCharge).toBeLessThanOrEqual(1);
  expect(b.grabAmount).toBeGreaterThanOrEqual(0);
  expect(b.grabAmount).toBeLessThanOrEqual(1);
  expect(b.footFlick).toBeGreaterThanOrEqual(0);
  expect(b.footFlick).toBeLessThanOrEqual(1);
}

function horizontalSpeed(controller: SkateController): number {
  const v = controller.getState().velocity;
  return Math.hypot(v.x, v.z);
}

function holdPush(rig: Rig, ticks: number, extra: StepInput = {}): void {
  rig.step({ ...extra, held: { ...(extra.held ?? {}), push: true }, pushAxis: 1 }, ticks);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SkateController — baseline state', () => {
  it('exports the contract API from both entry points', () => {
    expect(SkateController).toBe(SkateControllerDirect);
  });

  it('initial state is finite, grounded on flat ground, board nose forward and wheels down', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step();
    const p = rig.controller.getState();
    const b = rig.controller.getBoard();
    const c = rig.controller.getContacts();
    expectFiniteState(rig.controller);
    expect(p.mode).toBe('ground');
    expect(p.grounded).toBe(true);
    expect(c.grounded).toBe(true);
    expect(p.position.y).toBeCloseTo(0, 5);
    expect(c.groundNormal.y).toBeCloseTo(1, 5);
    expect(p.groundNormal.y).toBeCloseTo(1, 5);
    expect(p.surface).toBe('concrete');
    expect(c.surface).toBe('concrete');
    expect(c.slopeAngle).toBeCloseTo(0, 5);
    expect(p.speed).toBe(0);
    expect(b.separated).toBe(false);
    expect(b.position.y).toBeCloseTo(BOARD.rideHeight, 5);
    // Board nose (local -Z) points along forward(yaw) = (0,0,-1); up stays +Y.
    const nose = quatRotateVec(b.quaternion, { x: 0, y: 0, z: -1 });
    const up = quatRotateVec(b.quaternion, { x: 0, y: 1, z: 0 });
    expect(nose.x).toBeCloseTo(0, 4);
    expect(nose.y).toBeCloseTo(0, 4);
    expect(nose.z).toBeCloseTo(-1, 4);
    expect(up.x).toBeCloseTo(0, 4);
    expect(up.y).toBeCloseTo(1, 4);
    expect(up.z).toBeCloseTo(0, 4);
  });
});

describe('SkateController — cruising, pushing, coasting, braking', () => {
  it('push cadence accelerates toward cruise speed (6–9+ m/s in ~2–3 s) and emits player:push', async () => {
    const rig = await makeRig({ colliders: ground() });
    const pushes = () => eventsOf(rig.log, 'player:push');

    holdPush(rig, 180); // 1.5 s
    const s15 = horizontalSpeed(rig.controller);
    holdPush(rig, 60); // 2.0 s
    const s20 = horizontalSpeed(rig.controller);
    holdPush(rig, 120); // 3.0 s
    const s30 = horizontalSpeed(rig.controller);

    expect(s15).toBeGreaterThan(5.0);
    expect(s20).toBeGreaterThan(6.0);
    expect(s20).toBeLessThanOrEqual(MOVEMENT.pushMaxSpeed + 0.05);
    expect(s30).toBeGreaterThanOrEqual(8.5);
    expect(s30).toBeLessThanOrEqual(MOVEMENT.pushMaxSpeed + 0.05);

    const ev = pushes();
    // First push fires immediately, then roughly every pushInterval.
    expect(ev.length).toBeGreaterThanOrEqual(6);
    const expectedCount = Math.floor(3.0 / MOVEMENT.pushInterval) + 1;
    expect(Math.abs(ev.length - expectedCount)).toBeLessThanOrEqual(1);
    for (let i = 1; i < ev.length; i++) {
      expect(ev[i].speed).toBeGreaterThanOrEqual(ev[i - 1].speed - 0.05);
    }
    // Pushing animation flag becomes active again when the next push fires.
    let sawPushing = false;
    for (let i = 0; i < 60 && !sawPushing; i++) {
      rig.step({ held: { push: true }, pushAxis: 1 });
      sawPushing = rig.controller.getState().pushing;
    }
    const st = rig.controller.getState();
    expect(sawPushing).toBe(true);
    expect(st.mode).toBe('ground');
    expect(st.velocity.z).toBeLessThan(-6);
    expectFiniteState(rig.controller);
  });

  it('pushes do nothing above pushMaxSpeed (coast) and coasting decays but stays alive', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 360);
    const fast = horizontalSpeed(rig.controller);
    expect(fast).toBeLessThanOrEqual(MOVEMENT.pushMaxSpeed + 0.05);
    const beforeCount = eventsOf(rig.log, 'player:push').length;
    // Keep holding push while above pushMaxSpeed (set by a downhill-like debug boost).
    rig.controller.debugSetState({ velocity: { x: 0, y: 0, z: -(MOVEMENT.pushMaxSpeed + 3) } });
    holdPush(rig, 60);
    expect(eventsOf(rig.log, 'player:push').length).toBe(beforeCount);
    rig.step();
    expect(rig.controller.getState().pushing).toBe(false);

    // Coast from a known speed.
    const rig2 = await makeRig({ colliders: ground() });
    holdPush(rig2, 300);
    const v0 = horizontalSpeed(rig2.controller);
    rig2.step({}, 240); // 2 s coasting
    const v1 = horizontalSpeed(rig2.controller);
    expect(v1).toBeLessThan(v0);
    expect(v1).toBeGreaterThan(v0 * 0.6); // still rolling fast and alive
    expect(rig2.controller.getState().grounded).toBe(true);
    expect(rig2.controller.getState().pushing).toBe(false);
  });

  it('braking decelerates strongly to a stop without reversing', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 240);
    const v0 = horizontalSpeed(rig.controller);
    expect(v0).toBeGreaterThan(7);
    rig.step({ held: { brake: true }, brakeAxis: 1 }, 160); // 1.33 s
    const p = rig.controller.getState();
    const v1 = horizontalSpeed(rig.controller);
    expect(v1).toBeLessThan(0.35);
    rig.step({ held: { brake: true }, brakeAxis: 1 }, 120); // keep holding S: must not reverse
    const p2 = rig.controller.getState();
    expect(Math.abs(p2.forwardSpeed)).toBeLessThan(0.02);
    expect(horizontalSpeed(rig.controller)).toBeLessThan(0.02);
    expect(p2.position.z).toBeLessThanOrEqual(p.position.z + 0.02);
    expect(p2.braking).toBe(true);
    expect(p2.mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:push').length).toBeGreaterThan(0);
  });

  it('rolling resistance is surface dependent (marble coasts farther than asphalt)', async () => {
    const runCoast = async (surface: SurfaceKind): Promise<number> => {
      const rig = await makeRig({ colliders: ground(surface) });
      holdPush(rig, 300);
      const v0 = horizontalSpeed(rig.controller);
      rig.step({}, 240);
      return horizontalSpeed(rig.controller) / v0;
    };
    const marble = await runCoast('marble');
    const asphalt = await runCoast('asphalt');
    expect(SURFACE_DEFINITIONS.marble.rollDrag).toBeLessThan(SURFACE_DEFINITIONS.asphalt.rollDrag);
    expect(marble).toBeGreaterThan(asphalt + 0.05);
  });
});

describe('SkateController — carving and powerslide', () => {
  it('steering right decreases yaw and curves velocity to the right; left is the opposite', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 150); // ~6-7 m/s
    const yaw0 = rig.controller.getState().yaw;
    const v0 = { ...rig.controller.getState().velocity };
    // Release push, steer right (+1) for 0.4 s.
    rig.step({ steer: 1 }, 48);
    const right = rig.controller.getState();
    expect(right.yaw).toBeLessThan(yaw0 - 0.3);
    // Right at yaw 0 is +X.
    expect(right.velocity.x).toBeGreaterThan(1.0);
    // Velocity mostly follows the new heading.
    const fwd = forwardFromYaw(right.yaw);
    const along = right.velocity.x * fwd.x + right.velocity.z * fwd.z;
    expect(along).toBeGreaterThan(horizontalSpeed(rig.controller) * 0.9);
    expect(horizontalSpeed(rig.controller)).toBeGreaterThan(v0.x === 0 ? 4.5 : 4.5);

    // Left carve from a fresh run.
    const rig2 = await makeRig({ colliders: ground() });
    holdPush(rig2, 150);
    const yawL0 = rig2.controller.getState().yaw;
    rig2.step({ steer: -1 }, 48);
    const left = rig2.controller.getState();
    expect(left.yaw).toBeGreaterThan(yawL0 + 0.3);
    expect(left.velocity.x).toBeLessThan(-1.0);
    expectFiniteState(rig.controller);
  });

  it('powerslide lowers grip, drifts, turns sharper and emits player:slide once on start', async () => {
    const noSlide = await makeRig({ colliders: ground() });
    holdPush(noSlide, 180);
    noSlide.step({ steer: 1 }, 30);
    const yawTurnNoSlide = Math.abs(noSlide.controller.getState().yaw);

    const slide = await makeRig({ colliders: ground() });
    holdPush(slide, 180);
    slide.step({ steer: 1, held: { powerslide: true } }, 30);
    const st = slide.controller.getState();
    const yawTurnSlide = Math.abs(st.yaw);
    expect(st.sliding).toBe(true);
    expect(yawTurnSlide).toBeGreaterThan(yawTurnNoSlide * 1.3);
    const slides = eventsOf(slide.log, 'player:slide');
    expect(slides.length).toBe(1);
    expect(slides[0].surface).toBe('concrete');
    expect(slides[0].speed).toBeGreaterThan(MOVEMENT.powerslideMinSpeed - 0.5);
    // Slip angle (velocity vs heading) grows while sliding but stays capped.
    const fwd = forwardFromYaw(st.yaw);
    const vAlong = st.velocity.x * fwd.x + st.velocity.z * fwd.z;
    const rightX = Math.cos(st.yaw), rightZ = -Math.sin(st.yaw);
    const vLat = st.velocity.x * rightX + st.velocity.z * rightZ;
    const slip = Math.abs(Math.atan2(vLat, Math.max(0.01, vAlong)));
    expect(slip).toBeGreaterThan(0.15);
    expect(slip).toBeLessThan(MOVEMENT.powerslideMaxSlideAngle + 0.25);
    // Continuing to hold Shift does not re-emit; releasing + re-entering does.
    slide.step({ steer: 0, held: { powerslide: true } }, 10);
    expect(eventsOf(slide.log, 'player:slide').length).toBe(1);
    slide.step({ steer: 0 }, 10);
    expect(slide.controller.getState().sliding).toBe(false);
    slide.step({ steer: 0, held: { powerslide: true } }, 2);
    expect(eventsOf(slide.log, 'player:slide').length).toBe(2);
  });

  it('standstill pivot turns slowly without jitter', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ steer: 1 }, 120);
    const p = rig.controller.getState();
    expect(p.yaw).toBeLessThan(-1.0);
    expect(p.yaw).toBeGreaterThan(-1.5);
    expect(horizontalSpeed(rig.controller)).toBeLessThan(0.02);
    expectFiniteState(rig.controller);
  });
});

describe('SkateController — slopes', () => {
  it('accelerates downhill along a ramp and decelerates uphill', async () => {
    const ramp = rampCollider();
    const yOnRamp = (worldZ: number): number => (worldZ + 10) * RAMP_TAN;

    // Downhill: yaw 0 faces -Z; world z=-10 is the bottom of the ramp.
    const down = await makeRig({
      colliders: [ramp],
      spawn: { position: { x: 0, y: yOnRamp(10), z: 10 }, yaw: 0 },
    });
    down.step();
    let p = down.controller.getState();
    expect(p.grounded).toBe(true);
    expect(p.position.y).toBeCloseTo(yOnRamp(10), 2);
    const n = down.controller.getContacts().groundNormal;
    expect(n.y).toBeCloseTo(Math.cos(RAMP_ANGLE), 2);
    expect(n.z).toBeCloseTo(-Math.sin(RAMP_ANGLE), 2);
    expect(down.controller.getContacts().slopeAngle).toBeCloseTo(RAMP_ANGLE, 2);

    down.step({}, 180); // 1.5 s free roll from rest
    p = down.controller.getState();
    expect(horizontalSpeed(down.controller)).toBeGreaterThan(3.0);
    expect(p.velocity.z).toBeLessThan(-3.0);
    expect(p.position.y).toBeCloseTo(yOnRamp(p.position.z), 1);
    expect(p.grounded).toBe(true);

    // Uphill: yaw π faces +Z; start rolling at 8 m/s along the slope.
    const z0 = 0;
    const up = await makeRig({
      colliders: [ramp],
      spawn: { position: { x: 0, y: yOnRamp(z0), z: z0 }, yaw: Math.PI },
    });
    up.step();
    const v0 = 8;
    up.controller.debugSetState({
      velocity: { x: 0, y: Math.sin(RAMP_ANGLE) * v0, z: Math.cos(RAMP_ANGLE) * v0 },
    });
    up.step({}, 72); // 0.6 s
    const sp = horizontalSpeed(up.controller);
    expect(sp).toBeLessThan(v0 - 1.0);
    expect(sp).toBeGreaterThan(v0 - 4.5);
    expect(up.controller.getState().grounded).toBe(true);
    expect(up.controller.getState().position.y).toBeGreaterThan(yOnRamp(z0) + 0.5);
    expect(up.controller.getState().position.z).toBeGreaterThan(1.5);
    expectFiniteState(up.controller);

    // High-speed uphill must not be mistaken for curb step-ups (no per-step speed damping):
    // gravity + rolling drag should only cost a few m/s over 0.5 s.
    const fastUp = await makeRig({
      colliders: [ramp],
      spawn: { position: { x: 0, y: yOnRamp(-6), z: -6 }, yaw: Math.PI },
    });
    fastUp.step();
    const vFast = 20;
    fastUp.controller.debugSetState({
      velocity: { x: 0, y: Math.sin(RAMP_ANGLE) * vFast, z: Math.cos(RAMP_ANGLE) * vFast },
    });
    fastUp.step({}, 60); // 0.5 s
    const spFast = horizontalSpeed(fastUp.controller);
    expect(spFast).toBeGreaterThan(14);
    expect(spFast).toBeLessThan(vFast);
    expect(fastUp.controller.getState().grounded).toBe(true);
    expect(fastUp.controller.getState().position.z).toBeGreaterThan(-6 + 7);
  });

  it('ollie from a slope pops along the blended normal and lands back on the ramp cleanly with speed kept', async () => {
    const ramp = rampCollider();
    const z0 = 4;
    const y0 = (z0 + 10) * RAMP_TAN;
    const rig = await makeRig({ colliders: [ramp], spawn: { position: { x: 0, y: y0, z: z0 }, yaw: 0 } });
    rig.step();
    // Roll downhill at ~5 m/s.
    const v0 = 5;
    rig.controller.debugSetState({
      velocity: { x: 0, y: -Math.sin(RAMP_ANGLE) * v0, z: -Math.cos(RAMP_ANGLE) * v0 },
    });
    rig.step({}, 12);
    // Quick pop.
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 6);
    rig.step({ released: ['jump'] });
    expect(rig.controller.getState().mode).toBe('air');
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    let landed = false;
    for (let i = 0; i < 200 && !landed; i++) {
      rig.step({});
      landed = rig.controller.getState().mode === 'ground';
    }
    expect(landed).toBe(true);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    const p = rig.controller.getState();
    expect(p.position.y).toBeCloseTo((p.position.z + 10) * RAMP_TAN, 1);
    expect(horizontalSpeed(rig.controller)).toBeGreaterThan(v0 * 0.85);
    expectFiniteState(rig.controller);
  });
});

describe('SkateController — ollie, charge, jump buffer and coyote time', () => {
  it('holding jump ~0.5 s then releasing pops an ollie with apex in 0.5–1.0 m and lands cleanly', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    // Charge 0.5 s total (first press tick already counted 1/120 s).
    rig.step({ held: { jump: true } }, 59);
    const charging = rig.controller.getState();
    expect(charging.mode).toBe('ground');
    expect(charging.jumpCharge).toBeGreaterThan(0.7);
    expect(charging.jumpCharge).toBeLessThan(0.85);
    expect(charging.crouch).toBeGreaterThan(0.65);
    expect(charging.crouch).toBeCloseTo(charging.jumpCharge, 2);
    expect(eventsOf(rig.log, 'player:jump').length).toBe(0); // not while still held

    rig.step({ released: ['jump'] });
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    expect(jumps[0].kind).toBe('ollie');
    expect(jumps[0].charge).toBeCloseTo((0.5 - MOVEMENT.chargeMinTime) / (MOVEMENT.chargeMaxTime - MOVEMENT.chargeMinTime), 2);
    let p = rig.controller.getState();
    expect(p.mode).toBe('air');
    expect(p.airTime).toBe(0);
    expect(p.velocity.y).toBeGreaterThan(5.0);

    // Apex + board pitch visuals while airborne.
    let apex = 0;
    let sawNoseUp = false;
    let landed = false;
    for (let i = 0; i < 200 && !landed; i++) {
      rig.step({});
      p = rig.controller.getState();
      const b = rig.controller.getBoard();
      if (p.mode === 'air') {
        apex = Math.max(apex, p.position.y);
        if (b.pitch > 0.02) sawNoseUp = true;
        expect(p.airTime).toBeGreaterThan(0);
      } else {
        landed = true;
      }
    }
    expect(apex).toBeGreaterThan(0.5);
    expect(apex).toBeLessThan(1.0);
    expect(sawNoseUp).toBe(true);
    expect(landed).toBe(true);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(true);
    expect(lands[0].surface).toBe('concrete');
    expect(lands[0].airTime).toBeGreaterThan(0.5);
    expect(lands[0].impact).toBeGreaterThan(3.5);
    expect(lands[0].impact).toBeLessThan(MOVEMENT.bailImpactSpeed);
    expect(lands[0].rotationResidual).toBeLessThan(0.05);
    p = rig.controller.getState();
    expect(p.mode).toBe('ground');
    expect(p.grounded).toBe(true);
    expect(p.position.y).toBeCloseTo(0, 4);
    expect(p.landingCompression).toBeGreaterThan(0);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    // Charge fully cleared after pop.
    expect(p.jumpCharge).toBe(0);
    // Compression decays.
    rig.step({}, 90);
    expect(rig.controller.getState().landingCompression).toBeLessThan(0.05);
    expectFiniteState(rig.controller);
  });

  it('a quick tap gives a low pop at minimum charge', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ released: ['jump'] });
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    expect(jumps[0].charge).toBe(0);
    expect(rig.controller.getState().velocity.y).toBeCloseTo(MOVEMENT.ollieMinSpeed, 3);
    let apex = 0;
    for (let i = 0; i < 140; i++) {
      rig.step({});
      apex = Math.max(apex, rig.controller.getState().position.y);
    }
    const expectedApex = (MOVEMENT.ollieMinSpeed * MOVEMENT.ollieMinSpeed) / (2 * PHYSICS.playerGravity);
    expect(apex).toBeGreaterThan(0.25);
    expect(apex).toBeLessThan(0.55);
    expect(apex).toBeCloseTo(expectedApex, 1);
    expect(eventsOf(rig.log, 'player:land').length).toBe(1);
    expect(rig.controller.getState().mode).toBe('ground');
  });

  it('buffers a jump pressed shortly before landing and pops immediately on touchdown', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ released: ['jump'] });
    expect(eventsOf(rig.log, 'player:jump').length).toBe(1);

    // Fall back down; press jump when close to the ground on the way down.
    let pressed = false;
    let sawLand = false;
    let relTicks = 0;
    for (let i = 0; i < 200; i++) {
      const p = rig.controller.getState();
      if (!pressed && p.mode === 'air' && p.velocity.y < 0 && p.position.y < 0.13) {
        rig.step({ held: { jump: true }, pressed: ['jump'] });
        pressed = true;
        relTicks = 1;
      } else if (pressed && relTicks < 2) {
        rig.step({ released: ['jump'] });
        relTicks++;
      } else {
        rig.step({});
      }
      if (pressed && eventsOf(rig.log, 'player:land').length > 0) sawLand = true;
      if (sawLand && eventsOf(rig.log, 'player:jump').length >= 2) break;
    }
    expect(pressed).toBe(true);
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(2);
    expect(jumps[1].charge).toBeGreaterThanOrEqual(0.2);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(true);
    // The buffered pop happens right after the landing event, same tick.
    const landIdx = rig.log.indexOf(lands[0]);
    const jump2Idx = rig.log.indexOf(jumps[1]);
    expect(jump2Idx).toBeGreaterThan(landIdx);
    expect(rig.controller.getState().mode).toBe('air');
    expect(rig.controller.getState().velocity.y).toBeGreaterThan(MOVEMENT.ollieMinSpeed);
    // It pops again to a real apex.
    let apex2 = 0;
    for (let i = 0; i < 120; i++) {
      rig.step({});
      apex2 = Math.max(apex2, rig.controller.getState().position.y);
    }
    expect(apex2).toBeGreaterThan(0.35);
  });

  it('nollie is triggered when braking is held on the ground; manual-nose context also nollies', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true, brake: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true, brake: true } }, 10);
    rig.step({ held: { brake: true }, released: ['jump'] });
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    expect(jumps[0].kind).toBe('nollie');
    expect(rig.controller.getState().mode).toBe('air');
  });

  it('coyote time allows a jump just after rolling off an edge, but not after the window expires', async () => {
    const plateau: ColliderSpec[] = [
      ground()[0],
      {
        id: 'plateau',
        shape: 'cuboid',
        surface: 'concrete',
        position: { x: 0, y: 0.5, z: -5 },
        halfExtents: { x: 5, y: 0.5, z: 5 },
        tag: 'obstacle',
      },
    ];
    // Plateau top y=1.0 spans z ∈ [-10, 0]. Spawn at z=-1.5 facing +Z (yaw π) and push off the edge.
    const spawn: SpawnPose = { position: { x: 0, y: 1.0, z: -1.5 }, yaw: Math.PI };
    const rig = await makeRig({ colliders: plateau, spawn });
    rig.step();
    expect(rig.controller.getState().position.y).toBeCloseTo(1.0, 3);
    let leftEdgeTick = -1;
    for (let i = 0; i < 240; i++) {
      holdPush(rig, 1);
      if (rig.controller.getState().mode === 'air') { leftEdgeTick = i; break; }
    }
    expect(leftEdgeTick).toBeGreaterThanOrEqual(0);
    const airState = rig.controller.getState();
    expect(airState.coyoteTime).toBeGreaterThan(0.08);
    // Jump during coyote window (release after 2 ticks).
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } });
    rig.step({ released: ['jump'] });
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    expect(jumps[0].kind).toBe('ollie');
    expect(rig.controller.getState().mode).toBe('air');
    // Eventually lands on the lower ground at y=0.
    for (let i = 0; i < 240 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(rig.controller.getState().position.y).toBeCloseTo(0, 2);

    // Second run: once coyote time is over, pressing (and holding) jump in the air
    // only buffers briefly — it must NOT pop, and holding through landing does not pop either.
    const rig2 = await makeRig({ colliders: plateau, spawn });
    rig2.step();
    let left2 = -1;
    for (let i = 0; i < 240; i++) {
      holdPush(rig2, 1);
      if (rig2.controller.getState().mode === 'air') { left2 = i; break; }
    }
    expect(left2).toBeGreaterThanOrEqual(0);
    rig2.step({}, 16); // ~0.133 s > coyoteTime 0.105
    expect(rig2.controller.getState().coyoteTime).toBe(0);
    rig2.step({ held: { jump: true }, pressed: ['jump'] });
    expect(rig2.controller.getState().jumpBuffer).toBeGreaterThan(0);
    for (let i = 0; i < 300 && rig2.controller.getState().mode !== 'ground'; i++) rig2.step({ held: { jump: true } });
    expect(rig2.controller.getState().mode).toBe('ground');
    rig2.step({ released: ['jump'] }, 2);
    expect(eventsOf(rig2.log, 'player:jump').length).toBe(0);
    expect(eventsOf(rig2.log, 'player:land').length).toBe(1);
    expect(eventsOf(rig2.log, 'player:land')[0].clean).toBe(true);
  });
});

describe('SkateController — air control, tricks and board visuals', () => {
  it('Q/E spins body yaw with angular acceleration and damping; A/D gives gentle air steer', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74); // full charge
    rig.step({ released: ['jump'] });
    // Air tick 1: hold rotateLeft (positive yaw = left) for 20 ticks.
    const yawStart = rig.controller.getState().yaw;
    rig.step({ held: { rotateLeft: true } }, 1);
    const yaw1 = rig.controller.getState().yaw;
    rig.step({ held: { rotateLeft: true } }, 19);
    const yaw20 = rig.controller.getState().yaw;
    const d1 = yaw1 - yawStart;
    const dNext = (yaw20 - yaw1) / 19;
    expect(d1).toBeGreaterThan(0);
    expect(dNext).toBeGreaterThan(d1 * 10); // angular velocity ramps up quickly
    // Release: spin damps out, yaw settles.
    rig.step({ released: ['rotateLeft'] }, 100);
    const yawSettledA = rig.controller.getState().yaw;
    rig.step({}, 10);
    const yawSettledB = rig.controller.getState().yaw;
    expect(Math.abs(yawSettledB - yawSettledA)).toBeLessThan(0.03);

    // E spins the other way.
    const rigR = await makeRig({ colliders: ground() });
    rigR.step({ held: { jump: true }, pressed: ['jump'] });
    rigR.step({ held: { jump: true } }, 74);
    rigR.step({ released: ['jump'] });
    const yawR0 = rigR.controller.getState().yaw;
    rigR.step({ held: { rotateRight: true } }, 20);
    expect(rigR.controller.getState().yaw).toBeLessThan(yawR0 - 0.4);

    // A/D air steer: small yaw adjustment (much slower than Q/E).
    const rigS = await makeRig({ colliders: ground() });
    rigS.step({ held: { jump: true }, pressed: ['jump'] });
    rigS.step({ held: { jump: true } }, 74);
    rigS.step({ released: ['jump'] });
    const yawS0 = rigS.controller.getState().yaw;
    rigS.step({ steer: 1 }, 20);
    const dSteer = rigS.controller.getState().yaw - yawS0;
    expect(dSteer).toBeLessThan(-0.05);
    expect(Math.abs(dSteer)).toBeLessThan(0.35);
    expectFiniteState(rig.controller);
  });

  it('kickflip: trick:started/completed events, live flip visuals and clean catch', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74);
    rig.step({ released: ['jump'] });
    // Air tick 1: start a kickflip.
    rig.step({ pressed: ['kickflip'] });
    const started = eventsOf(rig.log, 'trick:started');
    expect(started.length).toBe(1);
    expect(started[0].definitionId).toBe('kickflip');
    expect(started[0].trickId).toMatch(/^kickflip:\d+$/);
    expect(started[0].name).toBe('Kickflip');
    let maxFlipAngle = 0;
    let maxFlick = 0;
    let sawActive = false;
    for (let i = 0; i < 56; i++) {
      rig.step({});
      const b = rig.controller.getBoard();
      maxFlipAngle = Math.max(maxFlipAngle, b.flipAngle);
      maxFlick = Math.max(maxFlick, b.footFlick);
      if (b.activeTrickId === 'kickflip') {
        sawActive = true;
        expect(b.flipProgress).toBeGreaterThan(0);
        expect(b.flipProgress).toBeLessThan(1);
        expect(rig.controller.getActiveTrick()?.defId).toBe('kickflip');
        expect(Math.hypot(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w)).toBeCloseTo(1, 5);
      }
    }
    expect(sawActive).toBe(true);
    expect(maxFlipAngle).toBeGreaterThan(1.0);
    expect(maxFlipAngle).toBeLessThanOrEqual(Math.PI * 2 + 1e-6);
    expect(maxFlick).toBeGreaterThan(0.1);
    const completed = eventsOf(rig.log, 'trick:completed');
    expect(completed.length).toBe(1);
    expect(completed[0].definitionId).toBe('kickflip');
    expect(completed[0].trickId).toBe(started[0].trickId);
    expect(completed[0].points).toBeGreaterThan(0);
    expect(completed[0].quality).toBeGreaterThanOrEqual(0.85);
    expect(rig.controller.getBoard().activeTrickId).toBeNull();
    expect(rig.controller.getBoard().flipAngle).toBe(0);
    // Finish the flight and land clean.
    for (let i = 0; i < 140 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    expect(eventsOf(rig.log, 'trick:completed').length).toBe(1);
  });

  it('grab: holding grab in air runs Indy/Melon via TrickEngine with grabAmount + roll visuals, release completes it', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74);
    rig.step({ released: ['jump'] });
    rig.step({ held: { grab: true }, pressed: ['grab'] });
    const started = eventsOf(rig.log, 'trick:started');
    expect(started.length).toBe(1);
    expect(started[0].definitionId).toBe('indy');
    expect(started[0].category).toBe('grab');
    rig.step({ held: { grab: true } }, 20);
    const b = rig.controller.getBoard();
    expect(rig.controller.getBoard().activeTrickId).toBe('indy');
    expect(b.grabAmount).toBeGreaterThan(0.8);
    expect(b.roll).toBeGreaterThan(0.1);
    expect(rig.controller.getActiveTrick()?.defId).toBe('indy');
    // Release the grab → completes (held > grabMinTime).
    rig.step({ released: ['grab'] });
    const completed = eventsOf(rig.log, 'trick:completed');
    expect(completed.length).toBe(1);
    expect(completed[0].definitionId).toBe('indy');
    expect(completed[0].trickId).toBe(started[0].trickId);
    expect(completed[0].points).toBeGreaterThan(0);
    rig.step({}, 30);
    expect(rig.controller.getBoard().grabAmount).toBeLessThan(0.1);
    for (let i = 0; i < 120 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);

    // Steering left while grabbing switches to Melon (opposite roll tilt).
    const rigM = await makeRig({ colliders: ground() });
    rigM.step({ held: { jump: true }, pressed: ['jump'] });
    rigM.step({ held: { jump: true } }, 74);
    rigM.step({ released: ['jump'] });
    rigM.step({ steer: -0.8, held: { grab: true }, pressed: ['grab'] });
    rigM.step({ steer: -0.8, held: { grab: true } }, 20);
    expect(rigM.controller.getBoard().activeTrickId).toBe('melon');
    expect(rigM.controller.getBoard().roll).toBeLessThan(-0.1);
  });

  it('landing with an unfinished flip bails with reason rotation and does not score the flip', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.55, z: 0 },
      velocity: { x: 0, y: -3.0, z: 0 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.1,
    });
    rig.step({ pressed: ['kickflip'] });
    expect(eventsOf(rig.log, 'trick:started').length).toBe(1);
    let bailed = false;
    for (let i = 0; i < 60; i++) {
      rig.step({});
      if (rig.controller.getState().mode === 'bail') { bailed = true; break; }
    }
    expect(bailed).toBe(true);
    expect(eventsOf(rig.log, 'trick:completed').length).toBe(0);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(false);
    const bails = eventsOf(rig.log, 'player:bail');
    expect(bails.length).toBe(1);
    expect(bails[0].reason).toBe('rotation');
    expect(rig.log.indexOf(lands[0])).toBeLessThan(rig.log.indexOf(bails[0]));
    expect(rig.controller.getBoard().separated).toBe(true);
  });

  it('a real 180 spin landed clean auto-switches stance, snaps yaw and scores the rotation trick', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74); // full charge → ~0.71 s air
    rig.step({ released: ['jump'] });
    // Spin left (frontside) for 28 air ticks (faster THPS-style spin reaches
    // 180° shortly after release), then let it settle to π.
    rig.step({ held: { rotateLeft: true }, pressed: ['rotateLeft'] }, 28);
    rig.step({ released: ['rotateLeft'] });
    let landed = false;
    let spinSeen = 0;
    for (let i = 0; i < 200; i++) {
      spinSeen = rig.controller.getState().yaw;
      rig.step({});
      if (rig.controller.getState().mode === 'ground') { landed = true; break; }
    }
    expect(spinSeen).toBeGreaterThan(2.2);
    expect(landed).toBe(true);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(true);
    expect(lands[0].rotationResidual).toBeLessThan(MOVEMENT.landingSnapAssist);
    expect(lands[0].rotationResidual).toBeGreaterThan(0.02); // a real spin, not a gimme
    const p = rig.controller.getState();
    expect(p.switchStance).toBe(true);
    expect(p.stanceVisual).toBe('switch');
    expect(Math.abs(p.yaw - Math.PI)).toBeLessThan(1e-6);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    const completed = eventsOf(rig.log, 'trick:completed');
    const rot = completed.find((e) => e.category === 'rotation');
    expect(rot).toBeDefined();
    expect(rot!.name).toContain('180');
    expect(rot!.points).toBeGreaterThan(0);
    // Landing on the opposite stance again (another 180) toggles back to regular.
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74);
    rig.step({ released: ['jump'] });
    rig.step({ held: { rotateLeft: true }, pressed: ['rotateLeft'] }, 42);
    rig.step({ released: ['rotateLeft'] });
    for (let i = 0; i < 200 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(rig.controller.getState().switchStance).toBe(false);
    expect(rig.controller.getState().stanceVisual).toBe('regular');
  });

  it('manual landing alignment: clean 180 snap via debug state, and misaligned yaw bails rotation', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 1.2, z: 0 },
      velocity: { x: 0, y: -1, z: 0 },
      yaw: Math.PI - 0.07,
      launchYaw: 0,
      airTime: 0.4,
    });
    for (let i = 0; i < 120 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    const land = eventsOf(rig.log, 'player:land')[0];
    expect(land.clean).toBe(true);
    expect(land.rotationResidual).toBeCloseTo(0.07, 2);
    expect(rig.controller.getState().yaw).toBeCloseTo(Math.PI, 6);
    expect(rig.controller.getState().switchStance).toBe(true);

    const rigBad = await makeRig({ colliders: ground() });
    rigBad.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 1.0, z: 0 },
      velocity: { x: 0, y: -1, z: 0 },
      yaw: 0.9,
      launchYaw: 0,
      airTime: 0.3,
    });
    for (let i = 0; i < 120 && rigBad.controller.getState().mode === 'air'; i++) rigBad.step({});
    expect(eventsOf(rigBad.log, 'player:land')[0].clean).toBe(false);
    expect(eventsOf(rigBad.log, 'player:land')[0].rotationResidual).toBeGreaterThan(MOVEMENT.landingYawTolerance);
    expect(eventsOf(rigBad.log, 'player:bail')[0].reason).toBe('rotation');
    expect(rigBad.controller.getState().mode).toBe('bail');
  });
});

describe('SkateController — bail and recovery', () => {
  it('high impact landing bails (impact), separates the board, and auto-recovers after ~1.2 s', async () => {
    const rig = await makeRig({ colliders: ground() });
    // Establish a last-safe pose away from the origin first.
    holdPush(rig, 240);
    rig.step({}, 30);
    const lastSafe = rig.controller.getLastSafePose();
    expect(Math.hypot(lastSafe.position.x, lastSafe.position.z)).toBeGreaterThan(2);

    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 11, z: 0 },
      velocity: { x: 0, y: -15, z: 0 },
      yaw: lastSafe.yaw,
      launchYaw: lastSafe.yaw,
      airTime: 1.2,
    });
    let bailed = false;
    for (let i = 0; i < 240; i++) {
      rig.step({});
      if (rig.controller.getState().mode === 'bail') { bailed = true; break; }
    }
    expect(bailed).toBe(true);
    const land = eventsOf(rig.log, 'player:land');
    expect(land.length).toBe(1);
    expect(land[0].clean).toBe(false);
    expect(land[0].impact).toBeGreaterThan(MOVEMENT.bailImpactSpeed);
    const bails = eventsOf(rig.log, 'player:bail');
    expect(bails.length).toBe(1);
    expect(bails[0].reason).toBe('impact');
    expect(bails[0].impact).toBeGreaterThan(MOVEMENT.bailImpactSpeed);
    expect(rig.log.indexOf(land[0])).toBeLessThan(rig.log.indexOf(bails[0]));

    // Board is separated and tumble-simulated while bailing.
    const b0 = rig.controller.getBoard();
    expect(b0.separated).toBe(true);
    let maxBoardY = b0.position.y;
    let sawBounce = false;
    let sawBailCrouch = false;
    let prevVy = b0.velocity.y;
    let recoveredAtTick = -1;
    const startTick = rig.tick();
    for (let i = 0; i < 200; i++) {
      rig.step({});
      const st = rig.controller.getState();
      if (st.mode === 'bail') {
        const b = rig.controller.getBoard();
        expect(b.separated).toBe(true);
        maxBoardY = Math.max(maxBoardY, b.position.y);
        if (prevVy < -0.5 && b.velocity.y > 0.3) sawBounce = true;
        prevVy = b.velocity.y;
        expect(st.bailTimer).toBeGreaterThanOrEqual(0);
        expect(st.bailTimer).toBeLessThanOrEqual(MOVEMENT.bailDuration + 0.01);
        expect(st.grounded).toBe(false);
        if (st.crouch > 0.15) sawBailCrouch = true;
      } else if (recoveredAtTick < 0) {
        recoveredAtTick = rig.tick();
        break;
      }
      expectFiniteState(rig.controller);
    }
    expect(recoveredAtTick).toBeGreaterThan(0);
    expect(maxBoardY).toBeGreaterThan(b0.position.y + 0.05);
    expect(sawBounce).toBe(true);
    expect(sawBailCrouch).toBe(true);
    // Recovered after roughly bailDuration (120 Hz).
    const elapsed = (recoveredAtTick - startTick) / PHYSICS.fixedHz;
    expect(elapsed).toBeGreaterThan(MOVEMENT.bailDuration - 0.05);
    expect(elapsed).toBeLessThan(MOVEMENT.bailDuration + 0.05);

    const recovered = eventsOf(rig.log, 'player:recovered');
    expect(recovered.length).toBe(1);
    expect(recovered[0].position.x).toBeCloseTo(lastSafe.position.x, 4);
    expect(recovered[0].position.z).toBeCloseTo(lastSafe.position.z, 4);
    const resets = eventsOf(rig.log, 'player:reset');
    expect(resets.length).toBe(1);
    expect(resets[0].reason).toBe('bail');
    expect(rig.log.indexOf(recovered[0])).toBeLessThan(rig.log.indexOf(resets[0]));

    const p = rig.controller.getState();
    expect(p.mode).toBe('ground');
    expect(p.grounded).toBe(true);
    expect(p.speed).toBe(0);
    expect(p.position.x).toBeCloseTo(lastSafe.position.x, 4);
    expect(p.position.z).toBeCloseTo(lastSafe.position.z, 4);
    expect(p.yaw).toBeCloseTo(lastSafe.yaw, 6);
    expect(rig.controller.getBoard().separated).toBe(false);
    expect(rig.controller.getBoard().activeTrickId).toBeNull();
    // Controls work again after recovery.
    holdPush(rig, 60);
    expect(horizontalSpeed(rig.controller)).toBeGreaterThan(2);
  });

  it('falls out of the world (y < fallResetY or beyond worldRadius) reset to the last safe pose', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 180);
    rig.step({}, 5);
    const safe = rig.controller.getLastSafePose();
    expect(Math.hypot(safe.position.x, safe.position.z)).toBeGreaterThan(1);

    rig.controller.debugSetState({ position: { x: safe.position.x, y: MOVEMENT.fallResetY - 1, z: safe.position.z } });
    rig.step({});
    let resets = eventsOf(rig.log, 'player:reset');
    expect(resets.length).toBe(1);
    expect(resets[0].reason).toBe('fall');
    let p = rig.controller.getState();
    expect(p.mode).toBe('ground');
    expect(p.position.y).toBeCloseTo(safe.position.y, 3);
    expect(p.position.z).toBeCloseTo(safe.position.z, 3);

    rig.controller.debugSetState({ position: { x: MOVEMENT.worldRadius + 5, y: 0, z: 0 } });
    rig.step({});
    resets = eventsOf(rig.log, 'player:reset');
    expect(resets.length).toBe(2);
    expect(resets[1].reason).toBe('fall');
    p = rig.controller.getState();
    expect(Math.hypot(p.position.x, p.position.z)).toBeLessThanOrEqual(MOVEMENT.worldRadius);
    expect(Math.hypot(p.position.x, p.position.z)).toBeGreaterThan(1);
  });
});

describe('SkateController — walls, curbs and tunneling', () => {
  const wallColliders = (): ColliderSpec[] => [
    ...ground(),
    {
      id: 'wall',
      shape: 'cuboid',
      surface: 'concrete',
      position: { x: 3, y: 2, z: 0 },
      halfExtents: { x: 0.1, y: 2, z: 8 },
      tag: 'wall',
    },
  ];

  it('stops at a wall while pushing into it and slides along it when approaching diagonally', async () => {
    const rig = await makeRig({ colliders: wallColliders(), spawn: { position: { x: 0, y: 0, z: 0 }, yaw: -Math.PI / 2 } });
    let maxX = 0;
    let sawWall = false;
    for (let i = 0; i < 240; i++) {
      holdPush(rig, 1);
      maxX = Math.max(maxX, rig.controller.getState().position.x);
      const c = rig.controller.getContacts();
      if (c.wallNormal !== null) {
        sawWall = true;
        expect(c.wallNormal.x).toBeLessThan(-0.9);
        expect(c.wallNormal.y).toBe(0);
      }
    }
    // Wall face is at x = 2.9; body radius 0.26 → center stops ≈ 2.64.
    expect(sawWall).toBe(true);
    expect(maxX).toBeLessThan(2.72);
    expect(maxX).toBeGreaterThan(2.4);
    const p = rig.controller.getState();
    expect(p.velocity.x).toBeLessThan(0.3);
    expectFiniteState(rig.controller);

    // Diagonal slide: start close to the wall, facing mostly into it at an angle.
    const rig2 = await makeRig({ colliders: wallColliders(), spawn: { position: { x: 2.0, y: 0, z: 3 }, yaw: -Math.PI / 2 + 0.5 } });
    holdPush(rig2, 180);
    const p2 = rig2.controller.getState();
    expect(p2.position.x).toBeLessThan(2.72);
    expect(p2.position.z).toBeLessThan(2.5); // slid along -Z from z = 3
  });

  it('does not tunnel through a thin wall at 20+ m/s (ground and air)', async () => {
    const rig = await makeRig({ colliders: wallColliders(), spawn: { position: { x: 0, y: 0, z: 0 }, yaw: -Math.PI / 2 } });
    rig.step();
    rig.controller.debugSetState({ velocity: { x: 20, y: 0, z: 0 } });
    let maxX = 0;
    for (let i = 0; i < 60; i++) {
      rig.step({});
      maxX = Math.max(maxX, rig.controller.getState().position.x);
    }
    expect(maxX).toBeLessThan(2.75);
    expect(rig.controller.getState().position.x).toBeLessThan(2.72);
    expect(rig.controller.getState().position.x).toBeGreaterThan(2.3);

    // Airborne at 24 m/s from further away.
    const rig2 = await makeRig({ colliders: wallColliders(), spawn: { position: { x: 0, y: 0, z: 0 }, yaw: -Math.PI / 2 } });
    rig2.controller.debugSetState({
      mode: 'air',
      position: { x: -1, y: 1.2, z: 0 },
      velocity: { x: 24, y: 0.5, z: 0 },
      yaw: -Math.PI / 2,
      launchYaw: -Math.PI / 2,
    });
    let maxX2 = -Infinity;
    for (let i = 0; i < 60; i++) {
      rig2.step({});
      maxX2 = Math.max(maxX2, rig2.controller.getState().position.x);
    }
    expect(maxX2).toBeLessThan(2.75);
    expectFiniteState(rig2.controller);
  });

  it('steps up low curbs (≤ 0.18 m) and is blocked by taller ledges', async () => {
    const curb: ColliderSpec[] = [
      ...ground(),
      {
        id: 'curb',
        shape: 'cuboid',
        surface: 'concrete',
        position: { x: 3.0, y: 0.075, z: 0 },
        halfExtents: { x: 1.5, y: 0.075, z: 4 },
        tag: 'curb',
      },
    ];
    const rig = await makeRig({ colliders: curb, spawn: { position: { x: 0, y: 0, z: 0 }, yaw: -Math.PI / 2 } });
    let rose = false;
    for (let i = 0; i < 180; i++) {
      holdPush(rig, 1);
      if (rig.controller.getState().position.y > 0.12) { rose = true; break; }
    }
    expect(rose).toBe(true);
    for (let i = 0; i < 40; i++) holdPush(rig, 1);
    const p = rig.controller.getState();
    expect(p.position.y).toBeCloseTo(0.15, 3);
    expect(p.position.x).toBeGreaterThan(1.7);
    expect(p.grounded).toBe(true);
    expect(p.mode).toBe('ground');

    const ledge: ColliderSpec[] = [
      ...ground(),
      {
        id: 'ledge',
        shape: 'cuboid',
        surface: 'concrete',
        position: { x: 3.0, y: 0.25, z: 0 },
        halfExtents: { x: 1.5, y: 0.25, z: 4 },
        tag: 'ledge',
      },
    ];
    const rigL = await makeRig({ colliders: ledge, spawn: { position: { x: 0, y: 0, z: 0 }, yaw: -Math.PI / 2 } });
    let maxXL = 0;
    for (let i = 0; i < 200; i++) {
      holdPush(rigL, 1);
      maxXL = Math.max(maxXL, rigL.controller.getState().position.x);
    }
    // Ledge face at x = 1.5; sphere radius 0.26 → blocked before x ≈ 1.25.
    expect(maxXL).toBeLessThan(1.32);
    expect(rigL.controller.getState().position.y).toBeLessThan(0.05);
  });
});

describe('SkateController — grinding', () => {
  const railStart = { x: 0, y: 0.6, z: 3 };
  const railEnd = { x: 0, y: 0.6, z: -3 };
  const rail: GrindTarget = {
    id: 'test-rail',
    kind: 'rail',
    start: railStart,
    end: railEnd,
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  };

  it('public-API integration: push, pop, press F to lock on, balance, pop out with jump and land clean', async () => {
    const rig = await makeRig({
      colliders: ground(),
      grinds: [rail],
      spawn: { position: { x: 0, y: 0, z: 5.0 }, yaw: 0 },
    });
    // Push toward the rail until close and fast enough.
    let popped = false;
    for (let i = 0; i < 300; i++) {
      holdPush(rig, 1);
      const p = rig.controller.getState();
      if (p.position.z <= 3.75 && p.speed >= 3.0) { popped = true; break; }
    }
    expect(popped).toBe(true);
    // Charge a small pop while still pushing, then release and press F on the next tick.
    rig.step({ held: { push: true, jump: true }, pushAxis: 1, pressed: ['jump'] }, 20);
    rig.step({ held: { push: true }, pushAxis: 1, released: ['jump'] });
    expect(rig.controller.getState().mode).toBe('air');
    rig.step({ held: { grind: true }, pressed: ['grind'] });
    let entered = rig.controller.getState().mode === 'grind';
    for (let i = 0; i < 6 && !entered; i++) {
      rig.step({ held: { grind: true } });
      entered = rig.controller.getState().mode === 'grind';
    }
    expect(entered).toBe(true);
    const starts = eventsOf(rig.log, 'grind:start');
    expect(starts.length).toBe(1);
    expect(starts[0].targetId).toBe('test-rail');
    expect(starts[0].surface).toBe('metal');
    expect(starts[0].trick).toBe('50-50');
    expect(starts[0].speed).toBeGreaterThan(2);
    const gs0 = rig.controller.getGrindState();
    const progress0 = gs0.progress;
    expect(gs0.active).toBe(true);
    expect(gs0.direction).toBe(1);
    expect(progress0).toBeGreaterThanOrEqual(0);
    expect(progress0).toBeLessThan(0.6);
    let p = rig.controller.getState();
    expect(p.mode).toBe('grind');
    expect(p.grindTargetId).toBe('test-rail');
    expect(p.grounded).toBe(false);
    expect(p.position.x).toBeCloseTo(0, 3);
    expect(p.position.y).toBeCloseTo(0.6, 3);
    expect(p.yaw).toBeCloseTo(0, 3);
    expect(p.surface).toBe('metal');
    expect(rig.controller.getBoard().position.y).toBeGreaterThan(0.6);
    expect(rig.controller.getBoard().activeTrickId).toBeNull();
    // Board shove angle for 50-50 stays ~0, balance stays finite.
    expectFiniteState(rig.controller);

    // Grind with corrective steering for 0.4 s; balance must remain in range and progress advances.
    let guard = 0;
    for (let i = 0; i < 48 && rig.controller.getState().mode === 'grind'; i++) {
      const g = rig.controller.getGrindState();
      const steer = clamp(-2.0 * g.balance, -1, 1);
      rig.step({ steer, held: { push: true, powerslide: true, manual: true } }); // trick/manual inputs ignored during grind
      guard++;
      p = rig.controller.getState();
      if (p.mode === 'grind') {
        expect(p.position.x).toBeCloseTo(0, 3);
        expect(p.position.y).toBeCloseTo(0.6, 3);
        expect(p.balance).toBeCloseTo(rig.controller.getGrindState().balance, 6);
        expect(p.grindTargetId).toBe('test-rail');
        expect(rig.controller.getManualState().active).toBe(false);
        expect(rig.controller.getBoard().activeTrickId).toBeNull();
      }
    }
    expect(guard).toBeGreaterThan(10);
    if (rig.controller.getState().mode === 'grind') {
      const gs = rig.controller.getGrindState();
      expect(gs.duration).toBeGreaterThan(0.3);
      expect(gs.distance).toBeGreaterThan(1.0);
      expect(gs.progress).toBeGreaterThan(progress0);
      expect(Math.abs(gs.balance)).toBeLessThan(1);
      // Pop out with jump.
      const beforeSpeed = Math.hypot(rig.controller.getState().velocity.x, rig.controller.getState().velocity.y, rig.controller.getState().velocity.z);
      rig.step({ pressed: ['jump'], held: { jump: true } });
      const ends = eventsOf(rig.log, 'grind:end');
      expect(ends.length).toBe(1);
      expect(ends[0].success).toBe(true);
      expect(ends[0].reason).toBe('popped');
      expect(ends[0].targetId).toBe('test-rail');
      expect(ends[0].duration).toBeGreaterThan(0.3);
      expect(ends[0].speed).toBeGreaterThan(1.5);
      p = rig.controller.getState();
      expect(p.mode).toBe('air');
      expect(p.velocity.y).toBeCloseTo(GRIND.popUpSpeed, 2);
      expect(p.grindTargetId).toBeNull();
      expect(rig.controller.getGrindState().active).toBe(false);
      expect(beforeSpeed).toBeGreaterThan(0);
      expect(eventsOf(rig.log, 'manual:start').length).toBe(0);
      // No re-lock right after exit, and a clean landing back on flat ground.
      let landedClean = false;
      for (let i = 0; i < 200; i++) {
        rig.step({ held: { grind: true, push: true }, pushAxis: 1 });
        if (rig.controller.getState().mode === 'ground') { landedClean = true; break; }
      }
      expect(landedClean).toBe(true);
      expect(eventsOf(rig.log, 'grind:start').length).toBe(1);
      expect(eventsOf(rig.log, 'player:land').length).toBe(1);
      expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
      expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    } else {
      throw new Error('grind exited unexpectedly before pop test');
    }
  });

  it('ejects at the end of the rail (reason ended) keeping speed × endEjectSpeed', async () => {
    const rig = await makeRig({ colliders: ground(), grinds: [rail] });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.85, z: 3.3 },
      velocity: { x: 0, y: 0.4, z: -7.0 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.1,
    });
    rig.step({ held: { grind: true }, pressed: ['grind'] });
    expect(rig.controller.getState().mode).toBe('grind');
    const starts = eventsOf(rig.log, 'grind:start');
    expect(starts.length).toBe(1);
    const entrySpeed = starts[0].speed;
    let ended = false;
    for (let i = 0; i < 240; i++) {
      const g = rig.controller.getGrindState();
      rig.step({ steer: clamp(-2.0 * g.balance, -1, 1) });
      if (rig.controller.getState().mode !== 'grind') { ended = true; break; }
    }
    expect(ended).toBe(true);
    const ends = eventsOf(rig.log, 'grind:end');
    expect(ends.length).toBe(1);
    expect(ends[0].success).toBe(true);
    expect(ends[0].reason).toBe('ended');
    expect(ends[0].distance).toBeGreaterThan(5.5);
    expect(ends[0].speed).toBeLessThan(entrySpeed);
    expect(ends[0].speed).toBeGreaterThan(entrySpeed * GRIND.endEjectSpeed - 1.2);
    const p = rig.controller.getState();
    expect(p.mode).toBe('air');
    expect(p.position.z).toBeCloseTo(-3, 2);
    expect(p.velocity.z).toBeLessThan(-2);
    // Falls to the ground and lands cleanly (aligned, small impact).
    for (let i = 0; i < 240 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
  });

  it('selects grind tricks at entry from steer (boardslide/crooked) and manual modifiers (5-0 / nosegrind)', async () => {
    const cases: { input: StepInput; trick: string }[] = [
      { input: { pressed: ['grind'], held: { grind: true } }, trick: '50-50' },
      { input: { pressed: ['grind'], held: { grind: true }, steer: -0.8 }, trick: 'boardslide' },
      { input: { pressed: ['grind'], held: { grind: true }, steer: 0.8 }, trick: 'crooked' },
      { input: { pressed: ['grind', 'manual'], held: { grind: true, manual: true } }, trick: 'five-0' },
      { input: { pressed: ['grind', 'noseManual'], held: { grind: true, noseManual: true } }, trick: 'nosegrind' },
    ];
    for (const c of cases) {
      const rig = await makeRig({ colliders: ground(), grinds: [rail] });
      rig.controller.debugSetState({
        mode: 'air',
        position: { x: 0, y: 0.85, z: 2.6 },
        velocity: { x: 0, y: 0.4, z: -6.5 },
        yaw: 0,
        launchYaw: 0,
        airTime: 0.1,
      });
      rig.step(c.input);
      expect(rig.controller.getState().mode).toBe('grind');
      const starts = eventsOf(rig.log, 'grind:start');
      expect(starts.length).toBe(1);
      expect(starts[0].trick).toBe(c.trick);
      expect(rig.controller.getGrindState().trick).toBe(c.trick);
      expect(rig.controller.getState().manualKind).toBe('none');
      expect(rig.controller.getManualState().active).toBe(false);
      // One grind step keeps the chosen trick and updates visuals (boardslide twists the board).
      rig.step({});
      expect(rig.controller.getGrindState().trick).toBe(c.trick);
      if (c.trick === 'boardslide') {
        expect(rig.controller.getBoard().shoveAngle).toBeCloseTo(Math.PI / 2, 2);
      }
      expectFiniteState(rig.controller);
    }
  });

  it('bails (balance) when the grind balance fails, emitting grind:end(success=false) before player:bail', async () => {
    const longRail: GrindTarget = {
      id: 'long-rail',
      kind: 'rail',
      start: { x: 0, y: 0.6, z: 3 },
      end: { x: 0, y: 0.6, z: -37 },
      radius: 0.4,
      surface: 'metal',
      difficulty: 2,
    };
    const rig = await makeRig({ colliders: ground(), grinds: [longRail] });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.85, z: 3.2 },
      velocity: { x: 0, y: 0.3, z: -6.5 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.1,
    });
    rig.step({ held: { grind: true }, pressed: ['grind'] });
    expect(rig.controller.getState().mode).toBe('grind');
    let bailed = false;
    let maxAbsBalance = 0;
    for (let i = 0; i < 600; i++) {
      rig.step({});
      if (rig.controller.getState().mode === 'grind') {
        maxAbsBalance = Math.max(maxAbsBalance, Math.abs(rig.controller.getState().balance));
      }
      if (rig.controller.getState().mode === 'bail') { bailed = true; break; }
    }
    expect(bailed).toBe(true);
    expect(maxAbsBalance).toBeGreaterThan(0.6);
    const ends = eventsOf(rig.log, 'grind:end');
    expect(ends.length).toBe(1);
    expect(ends[0].success).toBe(false);
    expect(ends[0].reason).toBe('bail');
    expect(ends[0].duration).toBeGreaterThan(1.5);
    const bails = eventsOf(rig.log, 'player:bail');
    expect(bails.length).toBe(1);
    expect(bails[0].reason).toBe('balance');
    expect(rig.log.indexOf(ends[0])).toBeLessThan(rig.log.indexOf(bails[0]));
    // Auto recovery.
    for (let i = 0; i < 200 && rig.controller.getState().mode === 'bail'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:recovered').length).toBe(1);
    expect(eventsOf(rig.log, 'player:reset')[0].reason).toBe('bail');
  });
});

describe('SkateController — manuals', () => {
  it('enters a manual, balances with steering, exits cleanly on release and records duration', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 64); // ~0.53 s → ~3.6 m/s
    rig.step({ held: { manual: true }, pressed: ['manual'] });
    expect(rig.controller.getState().mode).toBe('manual');
    const starts = eventsOf(rig.log, 'manual:start');
    expect(starts.length).toBe(1);
    expect(starts[0].kind).toBe('manual');
    const ms0 = rig.controller.getManualState();
    expect(ms0.active).toBe(true);
    expect(ms0.kind).toBe('manual');
    expect(rig.controller.getState().manualKind).toBe('manual');

    let heldTicks = 0;
    for (let i = 0; i < 96; i++) {
      const bal = rig.controller.getManualState().balance;
      const steer = clamp(-2.5 * bal, -1, 1);
      rig.step({ steer, held: { manual: true } });
      heldTicks++;
      const p = rig.controller.getState();
      expect(p.mode).toBe('manual');
      expect(p.grounded).toBe(true);
      expect(p.manualKind).toBe('manual');
      expect(Math.abs(rig.controller.getManualState().balance)).toBeLessThan(1);
      const b = rig.controller.getBoard();
      if (heldTicks > 12) expect(b.pitch).toBeGreaterThan(0.05); // tail-down nose-up visual tilt
      expectFiniteState(rig.controller);
    }
    expect(heldTicks).toBe(96);
    const ms1 = rig.controller.getManualState();
    expect(ms1.duration).toBeCloseTo(96 / PHYSICS.fixedHz, 2);
    expect(rig.controller.getState().balance).toBeCloseTo(ms1.balance, 6);
    expect(rig.controller.getState().balanceDanger).toBeCloseTo(ms1.balanceDanger, 6);

    // Release with grace period (MANUAL.exitGrace).
    rig.step({ released: ['manual'] }, 6); // 0.05 s < grace: still manual
    expect(rig.controller.getState().mode).toBe('manual');
    rig.step({}, 14); // past grace
    const p = rig.controller.getState();
    expect(p.mode).toBe('ground');
    expect(p.manualKind).toBe('none');
    expect(p.balance).toBe(0);
    const ends = eventsOf(rig.log, 'manual:end');
    expect(ends.length).toBe(1);
    expect(ends[0].kind).toBe('manual');
    expect(ends[0].success).toBe(true);
    expect(ends[0].duration).toBeGreaterThan(0.85);
    expect(rig.controller.getManualState().active).toBe(false);
    // Manual ended cleanly — no bail, not airborne.
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    expect(p.mode).toBe('ground');
  });

  it('nose manual enters with kind nose, and pressing jump exits cleanly then pops immediately', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 64);
    rig.step({ held: { noseManual: true }, pressed: ['noseManual'] });
    expect(rig.controller.getState().mode).toBe('manual');
    expect(eventsOf(rig.log, 'manual:start')[0].kind).toBe('nose');
    expect(rig.controller.getState().manualKind).toBe('nose');
    rig.step({ held: { noseManual: true } }, 12);
    expect(rig.controller.getBoard().pitch).toBeLessThan(-0.03);
    const ms = rig.controller.getManualState();
    // Jump out of the manual: manual:end(success) then player:jump(nollie), same tick.
    rig.step({ held: { jump: true, noseManual: true }, pressed: ['jump'] });
    const ends = eventsOf(rig.log, 'manual:end');
    expect(ends.length).toBe(1);
    expect(ends[0].success).toBe(true);
    expect(ends[0].kind).toBe('nose');
    expect(ends[0].duration).toBeCloseTo(ms.duration + 12 / PHYSICS.fixedHz, 1);
    const jumps = eventsOf(rig.log, 'player:jump');
    expect(jumps.length).toBe(1);
    expect(jumps[0].kind).toBe('nollie');
    expect(jumps[0].charge).toBeGreaterThanOrEqual(0.25);
    expect(rig.log.indexOf(ends[0])).toBeLessThan(rig.log.indexOf(jumps[0]));
    const p = rig.controller.getState();
    expect(p.mode).toBe('air');
    expect(p.manualKind).toBe('none');
    expect(p.velocity.y).toBeGreaterThan(3.5);
    expect(rig.controller.getManualState().active).toBe(false);
    // Lands cleanly.
    for (let i = 0; i < 200 && rig.controller.getState().mode !== 'ground'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
  });

  it('fails a manual when balance runs out (|balance| ≥ 1): manual:end(success=false) then player:bail(manual)', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 64);
    rig.step({ held: { manual: true }, pressed: ['manual'] });
    expect(rig.controller.getState().mode).toBe('manual');
    let bailed = false;
    let maxAbs = 0;
    for (let i = 0; i < 720; i++) {
      rig.step({ held: { manual: true } }); // no balance input
      if (rig.controller.getState().mode === 'manual') {
        maxAbs = Math.max(maxAbs, Math.abs(rig.controller.getState().balance));
      } else { bailed = true; break; }
    }
    expect(bailed).toBe(true);
    expect(maxAbs).toBeGreaterThan(0.5);
    const ends = eventsOf(rig.log, 'manual:end');
    expect(ends.length).toBe(1);
    expect(ends[0].success).toBe(false);
    const bails = eventsOf(rig.log, 'player:bail');
    expect(bails.length).toBe(1);
    expect(bails[0].reason).toBe('manual');
    expect(rig.log.indexOf(ends[0])).toBeLessThan(rig.log.indexOf(bails[0]));
    expect(rig.controller.getState().mode).toBe('bail');
    expect(rig.controller.getBoard().separated).toBe(true);
    for (let i = 0; i < 220 && rig.controller.getState().mode === 'bail'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:recovered').length).toBe(1);
  });

  it('does not enter a manual below MANUAL.minSpeed and ignores automatic re-entry', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { manual: true }, pressed: ['manual'] });
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'manual:start').length).toBe(0);
    holdPush(rig, 12); // slow roll, still below 1.4 m/s? (approx 1.7 after 0.1s; use fresh check instead)
    const slow = await makeRig({ colliders: ground() });
    slow.step({ pressed: ['manual'], held: { manual: true } }, 30);
    expect(eventsOf(slow.log, 'manual:start').length).toBe(0);
    expect(slow.controller.getState().mode).toBe('ground');
    // Enter then release: holding again without a fresh press edge does not re-enter.
    const rig2 = await makeRig({ colliders: ground() });
    holdPush(rig2, 64);
    rig2.step({ held: { manual: true }, pressed: ['manual'] });
    rig2.step({ released: ['manual'] }, 20);
    expect(rig2.controller.getState().mode).toBe('ground');
    rig2.step({ held: { manual: true } }, 20);
    expect(rig2.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig2.log, 'manual:start').length).toBe(1);
  });
});

describe('SkateController — reset, teleport, interpolation, determinism and robustness', () => {
  it('reset clears modes, tricks, board separation, velocity and emits player:reset with the requested reason', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 120);
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 1, y: 2, z: -2 },
      velocity: { x: 2, y: 3, z: -4 },
      yaw: 0.5,
      launchYaw: 0,
    });
    rig.step({ held: { grab: true }, pressed: ['grab'] });
    expect(eventsOf(rig.log, 'trick:started').length).toBe(1);
    rig.controller.reset({ position: { x: 5, y: 0, z: 6 }, yaw: -0.4, label: 'spawn' }, { reason: 'marker' });
    const p = rig.controller.getState();
    expect(p.mode).toBe('ground');
    expect(p.grounded).toBe(true);
    expect(p.position.x).toBeCloseTo(5, 4);
    expect(p.position.y).toBeCloseTo(0, 4);
    expect(p.position.z).toBeCloseTo(6, 4);
    expect(p.yaw).toBeCloseTo(-0.4, 6);
    expect(p.velocity.x).toBe(0);
    expect(p.velocity.y).toBe(0);
    expect(p.velocity.z).toBe(0);
    expect(p.pushing).toBe(false);
    expect(p.crouch).toBe(0);
    expect(p.jumpCharge).toBe(0);
    expect(p.airTime).toBe(0);
    expect(p.distance).toBe(0);
    expect(p.manualKind).toBe('none');
    expect(p.grindTargetId).toBeNull();
    expect(p.switchStance).toBe(false);
    const b = rig.controller.getBoard();
    expect(b.separated).toBe(false);
    expect(b.activeTrickId).toBeNull();
    expect(b.position.y).toBeCloseTo(BOARD.rideHeight, 4);
    expect(rig.controller.getActiveTrick()).toBeNull();
    expect(rig.controller.getManualState().active).toBe(false);
    expect(rig.controller.getGrindState().active).toBe(false);
    const resets = eventsOf(rig.log, 'player:reset');
    expect(resets.length).toBe(1);
    expect(resets[0].reason).toBe('marker');
    expect(resets[0].position.x).toBeCloseTo(5, 4);
    expect(resets[0].position.z).toBeCloseTo(6, 4);
    const safe = rig.controller.getLastSafePose();
    expect(safe.position.x).toBeCloseTo(5, 4);
    expect(safe.position.z).toBeCloseTo(6, 4);
    expect(safe.yaw).toBeCloseTo(-0.4, 6);
    // emit:false emits nothing, teleport emits nothing.
    const countBefore = rig.log.length;
    rig.controller.reset({ position: { x: 0, y: 0, z: 0 }, yaw: 0 }, { emit: false, preserveRun: true });
    rig.controller.teleport({ position: { x: 1, y: 0, z: 1 }, yaw: 1.2 });
    expect(rig.log.length).toBe(countBefore);
    expect(rig.controller.getState().position.x).toBeCloseTo(1, 4);
    expect(rig.controller.getState().yaw).toBeCloseTo(1.2, 6);
    // After reset the controller is immediately usable again.
    holdPush(rig, 60);
    expect(horizontalSpeed(rig.controller)).toBeGreaterThan(2);
    // Teleport preserves velocity when zeroVelocity:false and board stays coherent.
    rig.controller.teleport({ position: { x: 0, y: 0, z: 0 }, yaw: 0 }, { zeroVelocity: false });
    expect(rig.controller.getBoard().position.x).toBeCloseTo(0, 4);
    expectFiniteState(rig.controller);
  });

  it('last safe pose only samples grounded, non-manual/grind, stable poses on gentle slopes', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 120);
    const safe = rig.controller.getLastSafePose();
    expect(Math.hypot(safe.position.x, safe.position.z)).toBeGreaterThan(1.5);
    expect(safe.position.y).toBeCloseTo(0, 4);
    // While airborne the last safe pose does not move.
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 20);
    rig.step({ released: ['jump'] });
    const safeAtTakeoff = rig.controller.getLastSafePose();
    expect(rig.controller.getState().mode).toBe('air');
    rig.controller.debugSetState({ position: { x: 30, y: 6, z: 30 }, velocity: { x: 0, y: 2, z: 0 } });
    rig.step({}, 5);
    expect(rig.controller.getState().mode).toBe('air');
    expect(rig.controller.getLastSafePose().position.x).toBeCloseTo(safeAtTakeoff.position.x, 4);
    expect(rig.controller.getLastSafePose().position.z).toBeCloseTo(safeAtTakeoff.position.z, 4);
    // While bailing the last safe pose does not move either.
    rig.controller.debugSetState({ mode: 'bail', bailTimer: 1.0 });
    rig.step({}, 10);
    expect(rig.controller.getState().mode).toBe('bail');
    expect(rig.controller.getLastSafePose().position.x).toBeCloseTo(safeAtTakeoff.position.x, 4);
    expect(rig.controller.getLastSafePose().position.z).toBeCloseTo(safeAtTakeoff.position.z, 4);
  });

  it('getInterpolated(alpha) blends position, shortest-angle yaw, quaternion, crouch and balance', async () => {
    const rig = await makeRig({ colliders: ground() });
    holdPush(rig, 100);
    const prevP = { ...rig.controller.getState(), position: { ...rig.controller.getState().position }, velocity: { ...rig.controller.getState().velocity } };
    const prevB = { ...rig.controller.getBoard(), position: { ...rig.controller.getBoard().position }, quaternion: { ...rig.controller.getBoard().quaternion } };
    // One step with steering so yaw + position + board quaternion all change.
    rig.step({ steer: 1, held: { jump: true }, pressed: ['jump'] });
    const curP = rig.controller.getState();
    const curB = rig.controller.getBoard();
    const i0 = rig.controller.getInterpolated(0);
    const i1 = rig.controller.getInterpolated(1);
    const mid = rig.controller.getInterpolated(0.5);
    expect(i0.alpha).toBe(0);
    expect(mid.alpha).toBe(0.5);
    expect(i0.player.position.x).toBeCloseTo(prevP.position.x, 9);
    expect(i0.player.position.z).toBeCloseTo(prevP.position.z, 9);
    expect(i0.player.yaw).toBeCloseTo(prevP.yaw, 9);
    expect(i1.player.position.z).toBeCloseTo(curP.position.z, 9);
    expect(i1.player.yaw).toBeCloseTo(curP.yaw, 9);
    expect(mid.player.position.z).toBeCloseTo((prevP.position.z + curP.position.z) / 2, 9);
    expect(mid.player.position.x).toBeCloseTo((prevP.position.x + curP.position.x) / 2, 9);
    expect(mid.player.crouch).toBeCloseTo((prevP.crouch + curP.crouch) / 2, 9);
    expect(mid.player.yaw).toBeCloseTo((prevP.yaw + curP.yaw) / 2, 6);
    // Board quaternion interpolation is normalized and halfway between.
    expect(Math.hypot(mid.board.quaternion.x, mid.board.quaternion.y, mid.board.quaternion.z, mid.board.quaternion.w)).toBeCloseTo(1, 5);
    expect(mid.board.position.y).toBeCloseTo((prevB.position.y + curB.position.y) / 2, 9);
    // Static (non-interpolated) fields come from current state.
    expect(mid.player.mode).toBe(curP.mode);
    expect(mid.board.activeTrickId).toBe(curB.activeTrickId);

    // Shortest-angle yaw across the ±π wrap.
    rig.controller.debugSetState({ mode: 'air', yaw: Math.PI - 0.05, launchYaw: 0, position: { x: 0, y: 3, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });
    rig.step({ held: { rotateLeft: true } }, 1); // prev.yaw ≈ π-0.05, cur.yaw > π
    const midWrap = rig.controller.getInterpolated(0.5);
    let d = midWrap.player.yaw - (Math.PI - 0.05);
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(0.05);
    const outOfRange = rig.controller.getInterpolated(5);
    expect(outOfRange.alpha).toBe(1);
  });

  it('is deterministic: identical input script produces identical states across repeated runs', async () => {
    const script = (rig: Rig): { x: number; y: number; z: number; yaw: number; vy: number; dist: number; mode: string; qx: number; qy: number; qz: number; qw: number; fb: number; sb: number }[] => {
      const out: ReturnType<typeof script> = [];
      const snap = () => {
        const p = rig.controller.getState();
        const b = rig.controller.getBoard();
        out.push({
          x: p.position.x, y: p.position.y, z: p.position.z, yaw: p.yaw, vy: p.velocity.y,
          dist: p.distance, mode: p.mode, qx: b.quaternion.x, qy: b.quaternion.y, qz: b.quaternion.z, qw: b.quaternion.w,
          fb: b.flipAngle, sb: b.shoveAngle,
        });
      };
      holdPush(rig, 120, { steer: 0.4 });
      snap();
      rig.step({ held: { jump: true, push: true }, pushAxis: 1, pressed: ['jump'], steer: -0.3 }, 40);
      snap();
      rig.step({ held: { push: true }, pushAxis: 1, released: ['jump'], steer: -0.3 });
      rig.step({ pressed: ['kickflip'], steer: 0.2 });
      for (let i = 0; i < 20; i++) {
        if (i === 4) rig.step({ pressed: ['shoveit'], steer: 0.2 });
        else rig.step({ steer: 0.2 });
      }
      snap();
      rig.step({ steer: 0.5, held: { grab: true } }, 20);
      snap();
      rig.step({ held: { brake: true }, steer: 0 }, 160);
      snap();
      return out;
    };
    const a = await makeRig({ colliders: ground() });
    const b = await makeRig({ colliders: ground() });
    const sa = script(a);
    const sb = script(b);
    expect(sa).toEqual(sb);
    expect(eventsOf(a.log, 'player:push').length).toBe(eventsOf(b.log, 'player:push').length);
    expect(eventsOf(a.log, 'trick:started').map((e) => e.definitionId)).toEqual(eventsOf(b.log, 'trick:started').map((e) => e.definitionId));
    // At least one actual trick chain happened in the script (kickflip + shoveit combo).
    expect(eventsOf(a.log, 'trick:started').length).toBeGreaterThanOrEqual(2);
    // Fixed timestep: same number of steps → same outputs (no wall-clock / frame-rate dependence).
    expect(sa[2].y).toBeGreaterThan(0.05);
  });

  it('stays finite and sane over 10 s of seeded random inputs (with rail, jump, tricks, manual, grind, slide)', async () => {
    const rail: GrindTarget = {
      id: 'random-rail',
      kind: 'rail',
      start: { x: 0, y: 0.6, z: 2 },
      end: { x: 0, y: 0.6, z: -6 },
      radius: 0.4,
      surface: 'metal',
      difficulty: 1,
    };
    const rig = await makeRig({ colliders: ground(), grinds: [rail] });
    const rng = seededRandom(0x5eed);
    const toggleable: ActionName[] = ['jump', 'kickflip', 'heelflip', 'shoveit', 'grab', 'manual', 'noseManual', 'grind', 'powerslide', 'brake', 'push'];
    const held: Partial<Record<ActionName, boolean>> = {};
    const modesSeen = new Set<string>();
    const grindsSeen = { start: 0, end: 0 };
    const manualsSeen = { start: 0, end: 0 };
    for (let t = 0; t < 1200; t++) {
      const pressed: ActionName[] = [];
      const released: ActionName[] = [];
      for (const a of toggleable) {
        const cur = !!held[a];
        const pToggle = a === 'jump' ? 0.05 : a === 'manual' || a === 'noseManual' ? 0.02 : a === 'grind' ? 0.08 : a === 'push' ? 0.03 : a === 'brake' ? 0.02 : 0.04;
        if (rng() < pToggle) {
          held[a] = !cur;
          if (!cur) pressed.push(a); else released.push(a);
        }
      }
      // Hold jump for a few ticks when it turns on so charge/pop cycles happen.
      const steer = rng() * 2 - 1;
      const usePush = held.push ? 1 : 0;
      const useBrake = held.brake ? 1 : 0;
      const snapOpts: StepInput = { held: { ...held }, pressed, released, steer, pushAxis: usePush, brakeAxis: useBrake };
      rig.step(snapOpts);
      const p = rig.controller.getState();
      modesSeen.add(p.mode);
      expectFiniteState(rig.controller);
      expect(Math.hypot(p.position.x, p.position.z)).toBeLessThanOrEqual(MOVEMENT.worldRadius + 0.5);
      expect(p.position.y).toBeGreaterThan(MOVEMENT.fallResetY - 0.5);
      expect(p.position.y).toBeLessThan(30);
      expect(Math.abs(p.yaw)).toBeLessThan(5000);
    }
    for (const e of rig.log) {
      if (e.type === 'grind:start') grindsSeen.start++;
      else if (e.type === 'grind:end') grindsSeen.end++;
      else if (e.type === 'manual:start') manualsSeen.start++;
      else if (e.type === 'manual:end') manualsSeen.end++;
    }
    expect(grindsSeen.start).toBe(grindsSeen.end);
    expect(manualsSeen.start).toBe(manualsSeen.end);
    expect(modesSeen.size).toBeGreaterThanOrEqual(2);
    expectFiniteState(rig.controller);
  });

  it('step performance is well within budget on flat ground', async () => {
    const rig = await makeRig({ colliders: ground() });
    // Warm up JIT + Rapier queries.
    holdPush(rig, 240, { steer: 0.3 });
    rig.step({ steer: -0.4 }, 120);
    const N = 600;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      rig.step({ held: { push: true }, pushAxis: 1, steer: Math.sin(i * 0.05) * 0.6 });
    }
    const msPerStep = (performance.now() - t0) / N;
    // Generous CI-safe bound; typical is far below (budget target 0.3 ms).
    expect(msPerStep).toBeLessThan(3.0);
    expectFiniteState(rig.controller);
  });
});

describe('SkateController — combo chaining flow', () => {
  const chainRailStart = { x: 0, y: 0.6, z: 3 };
  const chainRailEnd = { x: 0, y: 0.6, z: -3 };
  const chainRail: GrindTarget = {
    id: 'chain-rail',
    kind: 'rail',
    start: chainRailStart,
    end: chainRailEnd,
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  };

  it('buffers a flip pressed on the same tick as an ollie pop', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74);
    // Release jump (pop) and press kickflip in the same input sample.
    rig.step({ released: ['jump'], pressed: ['kickflip'] });
    expect(rig.controller.getState().mode).toBe('air');
    rig.step({});
    const started = eventsOf(rig.log, 'trick:started');
    expect(started.length).toBe(1);
    expect(started[0].definitionId).toBe('kickflip');
  });

  it('buffers a flip pressed while jumping out of a manual', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'ground',
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: -7 },
      yaw: 0,
    });
    rig.step({ pressed: ['manual'], held: { manual: true } });
    expect(rig.controller.getState().mode).toBe('manual');
    // Jump out of the manual and press kickflip in the same tick.
    rig.step({ pressed: ['jump', 'kickflip'], held: { jump: true } });
    expect(rig.controller.getState().mode).toBe('air');
    rig.step({});
    const started = eventsOf(rig.log, 'trick:started');
    expect(started.map((e) => e.definitionId)).toContain('kickflip');
  });

  it('buffers a flip pressed on the same tick as a grind pop-out', async () => {
    const rig = await makeRig({ colliders: ground(), grinds: [chainRail] });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.85, z: 2.6 },
      velocity: { x: 0, y: 0.4, z: -6.5 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.1,
    });
    rig.step({ pressed: ['grind'], held: { grind: true } });
    expect(rig.controller.getState().mode).toBe('grind');
    rig.step({ pressed: ['jump', 'kickflip'], held: { jump: true } });
    expect(rig.controller.getState().mode).toBe('air');
    rig.step({});
    const started = eventsOf(rig.log, 'trick:started');
    expect(started.map((e) => e.definitionId)).toContain('kickflip');
  });

  it('starts a buffered manual straight out of a clean landing', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.25, z: 0 },
      velocity: { x: 0, y: -1, z: -5 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.2,
    });
    rig.step({ pressed: ['manual'] }); // pressed mid-air, ~0.12 s before touchdown
    let manualSeen = false;
    for (let i = 0; i < 60; i++) {
      rig.step({ held: { manual: true } });
      if (rig.controller.getState().mode === 'manual') { manualSeen = true; break; }
    }
    expect(manualSeen).toBe(true);
    const starts = eventsOf(rig.log, 'manual:start');
    expect(starts.length).toBe(1);
    expect(starts[0].kind).toBe('manual');
    const landIdx = rig.log.findIndex((e) => e.type === 'player:land');
    const manualIdx = rig.log.findIndex((e) => e.type === 'manual:start');
    expect(landIdx).toBeGreaterThanOrEqual(0);
    expect(manualIdx).toBeGreaterThan(landIdx);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
  });

  it('expires an early manual press instead of firing it after a long fall', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 3.0, z: 0 },
      velocity: { x: 0, y: 0, z: -4 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0,
    });
    rig.step({ pressed: ['manual'] }); // > 0.5 s before landing, past the 0.26 s buffer
    for (let i = 0; i < 180 && rig.controller.getState().mode === 'air'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'manual:start').length).toBe(0);
  });

  it('snaps onto a low rail from the ground with a buffered F press (THPS-style)', async () => {
    const rig = await makeRig({ colliders: ground(), grinds: [chainRail] });
    rig.controller.debugSetState({
      mode: 'ground',
      position: { x: 0, y: 0, z: 3.4 },
      velocity: { x: 0, y: 0, z: -5 },
      yaw: 0,
    });
    rig.step({ pressed: ['grind'], held: { grind: true } });
    expect(rig.controller.getState().mode).toBe('grind');
    expect(rig.controller.getState().grindTargetId).toBe('chain-rail');
    expect(rig.controller.getState().position.y).toBeCloseTo(0.6, 3);
    expect(eventsOf(rig.log, 'grind:start').length).toBe(1);
  });

  it('chains two flips in one full-charge ollie by queuing the second press', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.step({ held: { jump: true }, pressed: ['jump'] });
    rig.step({ held: { jump: true } }, 74);
    rig.step({ released: ['jump'] });
    rig.step({ pressed: ['kickflip'] });
    rig.step({ pressed: ['heelflip'] }); // queued while the kickflip is running
    for (let i = 0; i < 200 && rig.controller.getState().mode === 'air'; i++) rig.step({});
    expect(rig.controller.getState().mode).toBe('ground');
    expect(eventsOf(rig.log, 'player:land')[0].clean).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    const completed = eventsOf(rig.log, 'trick:completed').map((e) => e.definitionId);
    expect(completed).toEqual(['kickflip', 'heelflip']);
  });

  it('late-catches a nearly finished flip on landing instead of bailing', async () => {
    const rig = await makeRig({ colliders: ground() });
    rig.controller.debugSetState({
      mode: 'air',
      position: { x: 0, y: 0.53, z: 0 },
      velocity: { x: 0, y: -0.5, z: 0 },
      yaw: 0,
      launchYaw: 0,
      airTime: 0.1,
    });
    rig.step({ pressed: ['kickflip'] });
    let landed = false;
    for (let i = 0; i < 80; i++) {
      rig.step({});
      if (rig.controller.getState().mode === 'ground') { landed = true; break; }
    }
    expect(landed).toBe(true);
    expect(eventsOf(rig.log, 'player:bail').length).toBe(0);
    const lands = eventsOf(rig.log, 'player:land');
    expect(lands.length).toBe(1);
    expect(lands[0].clean).toBe(true);
    const completed = eventsOf(rig.log, 'trick:completed');
    expect(completed.length).toBe(1);
    expect(completed[0].definitionId).toBe('kickflip');
    expect(completed[0].quality).toBeLessThan(0.9);
  });
});
