import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ThirdPersonCamera } from '../src/camera/ThirdPersonCamera';
import { SettingsStore } from '../src/core/Settings';
import type {
  BoardState,
  ColliderFilter,
  MovementMode,
  PhysicsQuery,
  PlayerState,
  RayHit,
  ShapeCastHit,
  Vec3,
} from '../src/contracts';

function makePlayer(over: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    forwardSpeed: 0,
    speed: 0,
    mode: 'ground',
    grounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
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
    ...over,
  };
}

function makeBoard(over: Partial<BoardState> = {}): BoardState {
  return {
    position: { x: 0, y: 0.095, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    velocity: { x: 0, y: 0, z: 0 },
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
    ...over,
  };
}

class FakePhysics implements PhysicsQuery {
  castDistance: number | null = null;
  floorY: number | null = null;
  castCalls = 0;
  rayCalls = 0;

  raycast(_origin: Vec3, _direction: Vec3, _maxDistance: number, _filter?: ColliderFilter, _solid?: boolean): RayHit | null {
    this.rayCalls++;
    if (this.floorY === null) return null;
    return {
      colliderId: 'floor',
      surface: 'concrete',
      point: { x: 0, y: this.floorY, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      distance: 1,
      tag: 'ground',
    };
  }

  castSphere(): ShapeCastHit | null {
    this.castCalls++;
    if (this.castDistance === null) return null;
    return {
      colliderId: 'wall',
      surface: 'concrete',
      point: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
      distance: this.castDistance,
      tag: 'wall',
    };
  }

  overlapSphere(): boolean {
    return false;
  }
}

function makeCam(physics?: PhysicsQuery | null, settings = new SettingsStore(null)) {
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.045, 430);
  const cam = new ThirdPersonCamera(camera, settings, physics);
  return { cam, camera, settings };
}

function run(cam: ThirdPersonCamera, player: PlayerState, steps: number, dt = 1 / 60, mode?: MovementMode) {
  let t = cam.getTarget();
  for (let i = 0; i < steps; i++) {
    t = cam.update(dt, player, makeBoard(), { speed: player.speed, mode: mode ?? player.mode, steer: 0 });
  }
  return t;
}

describe('ThirdPersonCamera', () => {
  it('snaps behind and above the skater, aimed slightly down toward the look target', () => {
    const { cam, camera } = makeCam();
    const player = makePlayer({ position: { x: 2, y: 0, z: 5 }, yaw: 0 });
    cam.snapTo(player);
    const t = cam.getTarget();
    expect(t.mode).toBe('orbit');
    expect(t.position.x).toBeCloseTo(2, 5);
    expect(t.position.z).toBeGreaterThan(5 + 2.5);
    expect(t.position.y).toBeGreaterThan(1.6);
    expect(t.pitch).toBeLessThan(0);
    expect(t.pitch).toBeGreaterThan(-0.7);
    expect(camera.position.z).toBeCloseTo(t.position.z, 6);
    expect(camera.rotation.order).toBe('YXZ');
  });

  it('orbits with mouse look, clamps elevation, and snaps back on snapTo', () => {
    const { cam } = makeCam();
    const player = makePlayer();
    cam.snapTo(player);
    const before = { ...cam.getTarget(), position: { ...cam.getTarget().position } };
    cam.addLook(200, 0);
    const afterYaw = run(cam, player, 20);
    expect(Math.abs(afterYaw.yaw - before.yaw)).toBeGreaterThan(0.1);
    cam.addLook(0, 5000);
    const high = { ...run(cam, player, 30), position: { ...cam.getTarget().position } };
    cam.addLook(0, -10000);
    const low = { ...run(cam, player, 30), position: { ...cam.getTarget().position } };
    expect(high.position.y).toBeGreaterThan(before.position.y + 0.5);
    expect(low.position.y).toBeLessThan(high.position.y - 0.5);
    expect(low.position.y).toBeGreaterThan(0.2);
    cam.snapTo(player);
    expect(Math.abs(cam.getTarget().yaw)).toBeLessThan(0.02);
  });

  it('follows a spinning skater without collapsing the orbit radius', () => {
    const { cam } = makeCam();
    const player = makePlayer({ speed: 4, forwardSpeed: 4 });
    cam.snapTo(player);
    const spun = { ...player, yaw: Math.PI / 2 };
    const t = run(cam, spun, 90);
    const dx = t.position.x - spun.position.x;
    const dz = t.position.z - spun.position.z;
    const radius = Math.hypot(dx, dz);
    // Facing -X (yaw +PI/2) -> camera should end up on the +X side, behind.
    expect(dx).toBeGreaterThan(2);
    expect(radius).toBeGreaterThan(2.5);
    expect(radius).toBeLessThan(4.5);
    // Facing -X (yaw +PI/2) means the camera looks along -X once settled behind.
    expect(Math.abs(t.yaw - Math.PI / 2)).toBeLessThan(0.25);
  });

  it('spring-arm collision pulls the camera in without clipping the wall', () => {
    const phys = new FakePhysics();
    const { cam } = makeCam(phys);
    const player = makePlayer();
    cam.snapTo(player);
    const wallDistance = 1.4;
    phys.castDistance = wallDistance;
    // Pick a camera where the collision should clamp (looking horizontally
    // through collision offset). Let run settle; expected distance ~ hit-margin.
    const t = run(cam, player, 40);
    const pivot = { x: 0, y: 1.2, z: 0 };
    const d = Math.hypot(t.position.x - pivot.x, t.position.y - pivot.y, t.position.z - pivot.z);
    expect(phys.castCalls).toBeGreaterThan(0);
    expect(cam.getCollisionDistance()).toBeCloseTo(wallDistance - 0.12, 3);
    expect(d).toBeLessThan(2.0);
    expect(d).toBeGreaterThan(0.8);
  });

  it('never lets the camera drop below the probed floor', () => {
    const phys = new FakePhysics();
    phys.floorY = 0.5;
    const { cam } = makeCam(phys);
    const player = makePlayer();
    cam.snapTo(player);
    cam.addLook(0, -10000);
    const t = run(cam, player, 20);
    expect(t.position.y).toBeGreaterThanOrEqual(0.5 + 0.34 - 1e-6);
  });

  it('scales FOV with speed and ignores board flip/shove angles', () => {
    const { cam } = makeCam();
    const slow = makePlayer({ speed: 0 });
    cam.snapTo(slow);
    const fovSlow = run(cam, slow, 60).fov;
    const fast = makePlayer({ speed: 18, forwardSpeed: 18 });
    const targetFast = run(cam, fast, 60);
    expect(targetFast.fov).toBeGreaterThan(fovSlow + 2);
    expect(targetFast.fov).toBeLessThanOrEqual(97);

    const player = makePlayer();
    cam.snapTo(player);
    const a = cam.update(1 / 60, player, makeBoard({ flipAngle: 0, shoveAngle: 0 }), {});
    const aCopy = { ...a, position: { ...a.position } };
    const b = cam.update(1 / 60, player, makeBoard({ flipAngle: 9.4, shoveAngle: 3.1, pitch: 0.6, roll: -0.8 }), {});
    expect(b.pitch).toBeCloseTo(aCopy.pitch, 6);
    expect(b.roll).toBeCloseTo(aCopy.roll, 6);
    expect(b.position.x).toBeCloseTo(aCopy.position.x, 6);
    expect(b.position.z).toBeCloseTo(aCopy.position.z, 6);
  });

  it('respects motionIntensity and cameraRoll accessibility settings', () => {
    const settings = new SettingsStore(null);
    const { cam } = makeCam(null, settings);
    const player = makePlayer({ speed: 10, forwardSpeed: 10 });
    cam.snapTo(player);
    const rolling = cam.update(1 / 60, player, makeBoard(), { steer: 1, speed: 10 });
    expect(Math.abs(rolling.roll)).toBeGreaterThan(0.001);
    settings.set('cameraRoll', false);
    const noRoll = cam.update(1 / 60, player, makeBoard(), { steer: 1, speed: 10 });
    expect(Math.abs(noRoll.roll)).toBeLessThan(1e-9);
    settings.set('cameraRoll', true);
    settings.set('motionIntensity', 0);
    const still = cam.update(1 / 60, player, makeBoard(), { steer: 1, speed: 10 });
    expect(Math.abs(still.roll)).toBeLessThan(1e-9);
  });

  it('rebuilds projection aspect on resize', () => {
    const { cam, camera } = makeCam();
    cam.resize(1024, 768);
    expect(camera.aspect).toBeCloseTo(1024 / 768, 6);
  });
});
