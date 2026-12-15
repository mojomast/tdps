import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { FirstPersonCamera } from '../src/camera/FirstPersonCamera';
import { SettingsStore } from '../src/core/Settings';
import { CAMERA, MOVEMENT, PHYSICS } from '../src/config/tuning';
import { wrapAngle } from '../src/core/math';
import type {
  BoardState,
  CameraTarget,
  ColliderFilter,
  MovementMode,
  PhysicsQuery,
  PlayerState,
  RayHit,
  ShapeCastHit,
  Vec3,
} from '../src/contracts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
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
    ...overrides,
  };
}

function makeBoard(overrides: Partial<BoardState> = {}): BoardState {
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
    ...overrides,
  };
}

/** Minimal fake PhysicsQuery: returns a sphere-cast hit at `obstacleDistance` along the cast. */
class FakePhysics implements PhysicsQuery {
  obstacleDistance: number | null = null;
  sphereCalls = 0;
  lastOrigin: Vec3 | null = null;
  lastRadius = 0;
  lastMaxDistance = 0;

  raycast(
    _origin: Vec3,
    _direction: Vec3,
    _maxDistance: number,
    _filter?: ColliderFilter,
    _solid?: boolean,
  ): RayHit | null {
    return null;
  }

  castSphere(
    origin: Vec3,
    radius: number,
    direction: Vec3,
    maxDistance: number,
    _filter?: ColliderFilter,
  ): ShapeCastHit | null {
    this.sphereCalls++;
    this.lastOrigin = { x: origin.x, y: origin.y, z: origin.z };
    this.lastRadius = radius;
    this.lastMaxDistance = maxDistance;
    if (this.obstacleDistance === null || this.obstacleDistance > maxDistance) return null;
    const d = this.obstacleDistance;
    return {
      colliderId: 'wall',
      surface: 'concrete',
      point: {
        x: origin.x + direction.x * d,
        y: origin.y + direction.y * d,
        z: origin.z + direction.z * d,
      },
      normal: { x: -direction.x, y: -direction.y, z: -direction.z },
      distance: d,
    };
  }

  overlapSphere(_center: Vec3, _radius: number, _filter?: ColliderFilter): boolean {
    return false;
  }
}

const DT = 1 / 60;
const _fwd = new THREE.Vector3();

function forward(cam: FirstPersonCamera): THREE.Vector3 {
  cam.camera.getWorldDirection(_fwd);
  return _fwd.clone();
}

function close(actual: number, expected: number, eps = 1e-3): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(eps);
}

function run(
  cam: FirstPersonCamera,
  player: Readonly<PlayerState>,
  board: Readonly<BoardState>,
  frames: number,
  dt = DT,
  opts?: { speed?: number; mode?: MovementMode; steer?: number },
): CameraTarget {
  let t = cam.getTarget() as CameraTarget;
  for (let i = 0; i < frames; i++) t = cam.update(dt, player, board, opts);
  return t;
}

function newCam(): { settings: SettingsStore; cam: FirstPersonCamera } {
  const settings = new SettingsStore(null);
  return { settings, cam: new FirstPersonCamera(settings) };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('FirstPersonCamera — construction & default view', () => {
  it('uses contract camera parameters and places the default eye at eyeHeight + forward*eyeForward facing -Z', () => {
    const { cam } = newCam();
    expect(cam.camera.near).toBe(CAMERA.near);
    expect(cam.camera.far).toBe(CAMERA.far);
    expect(cam.camera.rotation.order).toBe('YXZ');

    const player = makePlayer({ position: { x: 2, y: 1.5, z: -3 } });
    const t = cam.update(DT, player, makeBoard());

    expect(t.mode).toBe('ride');
    close(t.position.x, 2, 1e-9);
    close(t.position.y, 1.5 + CAMERA.eyeHeight, 1e-9);
    close(t.position.z, -3 - CAMERA.eyeForward, 1e-9);
    close(cam.camera.position.x, 2, 1e-9);
    close(cam.camera.position.y, 3.16, 1e-9);
    close(cam.camera.position.z, -3 - CAMERA.eyeForward, 1e-9);

    close(t.yaw, 0, 1e-9);
    close(t.pitch, CAMERA.defaultPitch, 1e-9);
    close(t.roll, 0, 1e-9);
    close(t.fov, 95, 1e-9);
    expect(t.shake).toBe(0);

    // Yaw 0 faces -Z (defaultPitch tilts slightly down).
    const f = forward(cam);
    expect(f.z).toBeLessThan(-0.99);
    expect(Math.abs(f.x)).toBeLessThan(1e-9);
    expect(f.y).toBeLessThan(0);
    close(cam.camera.rotation.y, 0, 1e-9);
    close(cam.camera.rotation.x, CAMERA.defaultPitch, 1e-9);

    // getTarget mirrors the last update.
    expect(cam.getTarget()).toBe(t);
  });

  it('resizes the projection aspect ratio safely', () => {
    const { cam } = newCam();
    cam.resize(1920, 1080);
    close(cam.camera.aspect, 16 / 9, 1e-6);
    cam.resize(800, 600);
    close(cam.camera.aspect, 4 / 3, 1e-6);
    cam.resize(0, 0);
    expect(Number.isFinite(cam.camera.aspect)).toBe(true);
    expect(cam.camera.aspect).toBeGreaterThan(0);
    expect(cam.camera.near).toBe(CAMERA.near);
    expect(cam.camera.far).toBe(CAMERA.far);
    for (const el of cam.camera.projectionMatrix.elements) expect(Number.isFinite(el)).toBe(true);
  });
});

describe('FirstPersonCamera — free look', () => {
  it('addLook turns yaw/pitch with CAMERA.lookSensitivity, smooths, and clamps pitch', () => {
    const { cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);

    // A single frame is smoothed (does not jump the whole delta immediately).
    cam.addLook(100, 0);
    const first = cam.update(DT, player, board);
    expect(Math.abs(first.yaw)).toBeGreaterThan(0.01);
    expect(Math.abs(first.yaw)).toBeLessThan(100 * CAMERA.lookSensitivity * 0.9);

    // Converges to mouse-right = look right = negative yaw.
    const settled = run(cam, player, board, 90);
    close(settled.yaw, -100 * CAMERA.lookSensitivity, 1e-3);
    expect(settled.yaw).toBeLessThan(0);
    expect(forward(cam).x).toBeGreaterThan(0.15); // camera now points toward +X (right)

    // Mouse down (positive dy) looks down: pitch decreases.
    cam.snapTo(player);
    cam.addLook(0, 200);
    const down = run(cam, player, board, 90);
    close(down.pitch, CAMERA.defaultPitch - 200 * CAMERA.lookSensitivity, 1e-3);
    close(cam.camera.rotation.x, down.pitch, 1e-9);

    // Pitch clamps at CAMERA.pitchMin / pitchMax.
    cam.addLook(0, 100000);
    close(run(cam, player, board, 90).pitch, CAMERA.pitchMin, 1e-6);
    cam.addLook(0, -200000);
    close(run(cam, player, board, 90).pitch, CAMERA.pitchMax, 1e-6);
    close(cam.camera.rotation.x, CAMERA.pitchMax, 1e-6);
  });

  it('honors settings.invertY for pitch (only) and reads settings live', () => {
    const { settings, cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);

    // Baseline: invertY=false, mouse down looks down.
    cam.addLook(0, 200);
    close(run(cam, player, board, 90).pitch, CAMERA.defaultPitch - 200 * CAMERA.lookSensitivity, 1e-3);

    settings.set('invertY', true);
    cam.snapTo(player);
    cam.addLook(0, 200);
    const inverted = run(cam, player, board, 90);
    close(inverted.pitch, CAMERA.defaultPitch + 200 * CAMERA.lookSensitivity, 1e-3);
    expect(inverted.pitch).toBeGreaterThan(CAMERA.defaultPitch);

    // Yaw is unaffected by invertY.
    cam.snapTo(player);
    cam.addLook(100, 0);
    close(run(cam, player, board, 90).yaw, -100 * CAMERA.lookSensitivity, 1e-3);
  });

  it('snapTo resets look offsets, pitch, posture and supports an absolute view yaw', () => {
    const { cam } = newCam();
    const player = makePlayer({ position: { x: 1, y: 0, z: 2 } });
    const board = makeBoard();
    cam.snapTo(player);

    cam.addLook(300, -150);
    const dirty = run(cam, player, board, 90);
    expect(Math.abs(dirty.yaw)).toBeGreaterThan(0.3);
    expect(Math.abs(dirty.pitch - CAMERA.defaultPitch)).toBeGreaterThan(0.2);

    // snapTo applies immediately, no update() required.
    cam.snapTo(player, Math.PI / 2);
    const abs = cam.getTarget();
    close(abs.yaw, Math.PI / 2, 1e-9);
    close(abs.pitch, CAMERA.defaultPitch, 1e-9);
    close(abs.roll, 0, 1e-9);
    close(abs.position.x, 1, 1e-9);
    close(abs.position.y, CAMERA.eyeHeight, 1e-9);
    close(abs.position.z, 2 - CAMERA.eyeForward, 1e-9);
    expect(forward(cam).x).toBeLessThan(-0.99); // facing -X

    // Absolute yaw is held relative to the unchanged body.
    const held = run(cam, player, board, 60);
    close(held.yaw, Math.PI / 2, 1e-6);

    // snapTo without yaw faces the player's heading.
    cam.snapTo(player);
    close(cam.getTarget().yaw, 0, 1e-9);
    expect(forward(cam).z).toBeLessThan(-0.99);

    const turned = makePlayer({ yaw: Math.PI / 2, position: { x: 1, y: 0, z: 2 } });
    cam.snapTo(turned);
    close(cam.getTarget().yaw, Math.PI / 2, 1e-9);
    expect(forward(cam).x).toBeLessThan(-0.99);
  });

  it('setEnabled(false) freezes look offsets (addLook ignored) until re-enabled', () => {
    const { cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);
    cam.addLook(100, 40);
    const settled = run(cam, player, board, 90);
    const yaw0 = settled.yaw;
    const pitch0 = settled.pitch;

    cam.setEnabled(false);
    cam.addLook(500, -300);
    const frozen = run(cam, player, board, 30);
    close(frozen.yaw, yaw0, 1e-9);
    close(frozen.pitch, pitch0, 1e-9);

    cam.setEnabled(true);
    cam.addLook(100, 0);
    const resumed = run(cam, player, board, 90);
    expect(Math.abs(wrapAngle(resumed.yaw - yaw0))).toBeGreaterThan(0.15);
  });
});

describe('FirstPersonCamera — stability through tricks', () => {
  it('never rolls or pitches with board flipAngle/shoveAngle/pitch/roll/quaternion', () => {
    const { cam } = newCam();
    const player = makePlayer({ speed: 0 });
    cam.snapTo(player);
    const base = { ...run(cam, player, makeBoard(), 30) };
    const basePos = { ...base.position };

    const wildBoard = makeBoard({
      flipAngle: 7.42,
      shoveAngle: -3.1,
      pitch: 0.9,
      roll: -0.7,
      flipProgress: 0.6,
      shoveProgress: 0.4,
      activeTrickId: 'kickflip',
      quaternion: { x: 0.5, y: 0.5, z: 0.5, w: 0.5 },
      grabAmount: 1,
      footFlick: 1,
    });
    const t = cam.update(DT, player, wildBoard);
    close(t.roll, 0, 1e-12);
    close(t.pitch, CAMERA.defaultPitch, 1e-9);
    close(t.yaw, 0, 1e-9);
    close(t.position.x, basePos.x, 1e-9);
    close(t.position.y, basePos.y, 1e-9);
    close(t.position.z, basePos.z, 1e-9);
    close(cam.camera.rotation.z, 0, 1e-12);

    // Even mid-air, with steering held, a flipping board never tilts the camera.
    const airPlayer = makePlayer({
      mode: 'air',
      grounded: false,
      speed: 9,
      position: { x: 0, y: 2, z: -5 },
    });
    cam.snapTo(airPlayer);
    let tAir: CameraTarget = cam.getTarget() as CameraTarget;
    for (let i = 0; i < 90; i++) {
      tAir = cam.update(DT, airPlayer, wildBoard, { steer: 1 });
    }
    close(tAir.roll, 0, 1e-12);
    close(tAir.pitch, CAMERA.defaultPitch, 1e-9);
    close(tAir.yaw, 0, 1e-9);
    close(tAir.position.y, 2 + CAMERA.eyeHeight, 1e-9);
    close(cam.camera.rotation.z, 0, 1e-12);
  });

  it('follows continuous 360 spins and 180 snaps smoothly without wrap glitches; free look stays body-relative', () => {
    const { cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ mode: 'air', grounded: false, speed: 6 });
    cam.snapTo(player);

    // Two full revolutions at 2*PI rad/s (1 rev/s) over 2 s.
    const spinRate = Math.PI * 2;
    let prevYaw = cam.getTarget().yaw;
    let maxStep = 0;
    for (let i = 0; i < 120; i++) {
      player.yaw += spinRate * DT;
      const t = cam.update(DT, player, board);
      const step = Math.abs(wrapAngle(t.yaw - prevYaw));
      maxStep = Math.max(maxStep, step);
      prevYaw = t.yaw;
    }
    expect(maxStep).toBeLessThan(0.25); // smooth follow, no 180/360 flip jump
    const settled = run(cam, player, board, 60);
    close(settled.yaw, wrapAngle(player.yaw), 1e-3);
    close(settled.yaw, 0, 1e-3); // wrapped 4*PI -> 0

    // 180-degree spin over 0.25 s.
    player.yaw = 0;
    cam.snapTo(player);
    for (let i = 0; i < 15; i++) {
      player.yaw += Math.PI / 15;
      cam.update(DT, player, board);
      expect(Number.isFinite(cam.getTarget().yaw)).toBe(true);
    }
    const after180 = run(cam, player, board, 90);
    close(after180.yaw, wrapAngle(Math.PI), 1e-3);

    // Free look offset is relative to the body: rotate body 90 deg, offset persists.
    player.yaw = 0;
    cam.snapTo(player);
    cam.addLook(100, 0);
    const look = run(cam, player, board, 90);
    close(look.yaw, -100 * CAMERA.lookSensitivity, 1e-3);
    player.yaw = Math.PI / 2;
    const turned = run(cam, player, board, 120);
    close(wrapAngle(turned.yaw - Math.PI / 2), -100 * CAMERA.lookSensitivity, 1e-3);
  });
});

describe('FirstPersonCamera — eye height, posture & landing', () => {
  it('landing compression dips the eye and decays back to eye height', () => {
    const { cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);
    close(cam.getTarget().position.y, CAMERA.eyeHeight, 1e-9);

    player.landingCompression = 1;
    const dipped = cam.update(DT, player, board);
    close(dipped.position.y, CAMERA.eyeHeight - CAMERA.landingDip, 1e-9);
    expect(dipped.position.y).toBeLessThan(CAMERA.eyeHeight - 0.1);
    expect(dipped.shake).toBeGreaterThan(0);
    expect(dipped.shake).toBeLessThanOrEqual(1);

    // Simulate the simulation's compression decay (~4.5/s).
    let compression = 1;
    for (let i = 0; i < 90; i++) {
      compression *= Math.exp(-MOVEMENT.landingCompressionDecay * DT);
      player.landingCompression = compression;
      cam.update(DT, player, board);
    }
    expect(compression).toBeLessThan(0.01);
    close(cam.getTarget().position.y, CAMERA.eyeHeight, 2e-3);

    player.landingCompression = 0;
    const recovered = run(cam, player, board, 30);
    close(recovered.position.y, CAMERA.eyeHeight, 1e-9);
    close(recovered.shake, 0, 1e-9);
  });

  it('crouch lowers the eye smoothly and recovers when released', () => {
    const { cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);

    player.crouch = 1;
    const oneFrame = cam.update(DT, player, board);
    expect(oneFrame.position.y).toBeLessThan(CAMERA.eyeHeight);
    expect(oneFrame.position.y).toBeGreaterThan(CAMERA.eyeHeight - CAMERA.crouchLower); // still moving down

    const crouched = run(cam, player, board, 120);
    close(crouched.position.y, CAMERA.eyeHeight - CAMERA.crouchLower, 1e-3);

    player.crouch = 0.5;
    const half = run(cam, player, board, 120);
    close(half.position.y, CAMERA.eyeHeight - CAMERA.crouchLower * 0.5, 1e-3);

    player.crouch = 0;
    const up = run(cam, player, board, 120);
    close(up.position.y, CAMERA.eyeHeight, 1e-3);
  });

  it('grind/manual lower the eye smoothly and add only tiny balance lean', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ grounded: true, speed: 6 });
    cam.snapTo(player);
    close(cam.getTarget().position.y, CAMERA.eyeHeight, 1e-9);

    // Enter grind: eye eases down, never snaps.
    player.mode = 'grind';
    player.grounded = false;
    player.balance = 1;
    const entering = cam.update(DT, player, board);
    expect(entering.position.y).toBeLessThan(CAMERA.eyeHeight);
    expect(entering.position.y).toBeGreaterThan(CAMERA.eyeHeight - CAMERA.grindLower + 1e-4);

    const grinding = run(cam, player, board, 120);
    close(grinding.position.y, CAMERA.eyeHeight - CAMERA.grindLower, 1e-3);
    expect(grinding.roll).toBeLessThanOrEqual(0.025 * settings.get().motionIntensity + 1e-9);
    expect(grinding.roll).toBeGreaterThan(0);
    close(grinding.roll, 0.02 * settings.get().motionIntensity, 2e-3);

    // Manual with opposite balance.
    player.mode = 'manual';
    player.balance = -1;
    const manual = run(cam, player, board, 120);
    close(manual.position.y, CAMERA.eyeHeight - CAMERA.grindLower, 1e-3);
    close(manual.roll, -0.02 * settings.get().motionIntensity, 2e-3);
    expect(Math.abs(manual.roll)).toBeLessThanOrEqual(0.025 * settings.get().motionIntensity + 1e-9);

    // Back to ground at rest: posture recovers (speed 0 so head bob stays off).
    player.mode = 'ground';
    player.grounded = true;
    player.balance = 0;
    player.speed = 0;
    const ground = run(cam, player, board, 120);
    close(ground.position.y, CAMERA.eyeHeight, 1e-3);
    close(ground.roll, 0, 1e-3);
  });

  it('head bob adds subtle vertical + lateral motion only when grounded, moving, enabled and motion allowed', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ speed: 8, grounded: true });

    // Roll/lean off (steer 0, constant yaw) so only bob moves the eye.
    cam.snapTo(player);
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < 180; i++) {
      const t = cam.update(DT, player, board);
      minY = Math.min(minY, t.position.y);
      maxY = Math.max(maxY, t.position.y);
      minX = Math.min(minX, t.position.x);
      maxX = Math.max(maxX, t.position.x);
    }
    const rangeY = maxY - minY;
    const rangeX = maxX - minX;
    expect(rangeY).toBeGreaterThan(CAMERA.bobAmount * 0.8 * 1.4); // clearly present
    expect(rangeY).toBeLessThan(CAMERA.bobAmount * 2.4); // but subtle
    expect(rangeX).toBeGreaterThan(0.005); // lateral sway present
    expect(rangeX).toBeLessThan(rangeY);
    expect(minY).toBeLessThan(CAMERA.eyeHeight);
    expect(maxY).toBeGreaterThan(CAMERA.eyeHeight);

    // settings.headBob = false disables bob.
    settings.set('headBob', false);
    const off = run(cam, player, board, 120);
    close(off.position.y, CAMERA.eyeHeight, 1e-5);
    close(off.position.x, 0, 1e-5);

    // Airborne: no bob even when headBob is on.
    settings.set('headBob', true);
    player.grounded = false;
    player.mode = 'air';
    run(cam, player, board, 90); // let residual blend decay
    let airMin = Infinity;
    let airMax = -Infinity;
    for (let i = 0; i < 60; i++) {
      const t = cam.update(DT, player, board);
      airMin = Math.min(airMin, t.position.y);
      airMax = Math.max(airMax, t.position.y);
    }
    expect(airMax - airMin).toBeLessThan(1e-4);
    close((airMin + airMax) / 2, CAMERA.eyeHeight, 1e-3);

    // Standing still on the ground: no bob.
    player.mode = 'ground';
    player.grounded = true;
    player.speed = 0;
    const still = run(cam, player, board, 60);
    close(still.position.y, CAMERA.eyeHeight, 1e-4);
  });
});

describe('FirstPersonCamera — roll & settings', () => {
  it('steer roll and carve lean stay subtle, lean the right way and are clamped by motionIntensity', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ speed: 10, grounded: true });
    cam.snapTo(player);

    // Steer right at constant yaw: negative roll (leans right).
    const right = run(cam, player, board, 120, DT, { steer: 1 });
    expect(right.roll).toBeLessThan(-0.02);
    close(right.roll, -CAMERA.steerRoll * 0.8, 2e-3);
    close(cam.camera.rotation.z, right.roll, 1e-9);

    // Steer left: positive roll.
    const left = run(cam, player, board, 120, DT, { steer: -1 });
    expect(left.roll).toBeGreaterThan(0.02);
    close(left.roll, CAMERA.steerRoll * 0.8, 2e-3);

    // Hard carve right (steer + yaw decreasing) hits the clamp: 0.075 * motionIntensity.
    const motion = settings.get().motionIntensity;
    for (let i = 0; i < 120; i++) {
      player.yaw -= 2.0 * DT;
      cam.update(DT, player, board, { steer: 1 });
    }
    let t = cam.getTarget() as CameraTarget;
    close(t.roll, -0.075 * motion, 2e-3);
    expect(Math.abs(t.roll)).toBeLessThanOrEqual(0.075 * motion + 1e-9);

    // Higher motion intensity raises the cap but still clamps.
    settings.set('motionIntensity', 1.5);
    for (let i = 0; i < 120; i++) {
      player.yaw -= 2.0 * DT;
      cam.update(DT, player, board, { steer: 1 });
    }
    t = cam.getTarget() as CameraTarget;
    close(t.roll, -0.075 * 1.5, 2e-3);
    expect(Math.abs(t.roll)).toBeLessThanOrEqual(0.075 * 1.5 + 1e-9);

    // Turning without steer still produces a small carve lean (left turn = positive roll).
    settings.set('motionIntensity', 0.8);
    const cam2 = new FirstPersonCamera(settings);
    const p2 = makePlayer({ speed: 10, grounded: true });
    cam2.snapTo(p2);
    for (let i = 0; i < 90; i++) {
      p2.yaw += 1.5 * DT;
      cam2.update(DT, p2, board);
    }
    const carve = cam2.getTarget() as CameraTarget;
    expect(carve.roll).toBeGreaterThan(0.01);
    expect(carve.roll).toBeLessThanOrEqual(0.075 * 0.8 + 1e-9);
  });

  it('settings.cameraRoll=false and low motionIntensity disable roll completely', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ speed: 10, grounded: true });

    cam.snapTo(player);
    for (let i = 0; i < 90; i++) {
      player.yaw -= 2.0 * DT;
      cam.update(DT, player, board, { steer: 1 });
    }
    expect(Math.abs((cam.getTarget() as CameraTarget).roll)).toBeGreaterThan(0.03);

    // Turn roll off: immediately zero and stays zero despite carving.
    settings.set('cameraRoll', false);
    cam.update(DT, player, board, { steer: 1 });
    expect((cam.getTarget() as CameraTarget).roll).toBe(0);
    expect(cam.camera.rotation.z).toBe(0);
    for (let i = 0; i < 60; i++) {
      player.yaw -= 2.0 * DT;
      cam.update(DT, player, board, { steer: 1 });
    }
    expect((cam.getTarget() as CameraTarget).roll).toBe(0);

    // Roll on but motion intensity effectively zero -> disabled.
    settings.set('cameraRoll', true);
    settings.set('motionIntensity', 0.005);
    cam.update(DT, player, board, { steer: 1 });
    expect((cam.getTarget() as CameraTarget).roll).toBe(0);
    settings.set('motionIntensity', 0.02);
    for (let i = 0; i < 60; i++) {
      player.yaw -= 2.0 * DT;
      cam.update(DT, player, board, { steer: 1 });
    }
    expect(Math.abs((cam.getTarget() as CameraTarget).roll)).toBeGreaterThan(0);
    expect(Math.abs((cam.getTarget() as CameraTarget).roll)).toBeLessThanOrEqual(0.075 * 0.02 + 1e-9);
  });

  it('motionIntensity 0 kills roll, bob and shake while keeping a reduced speed-FOV kick', () => {
    const { settings, cam } = newCam();
    settings.set('motionIntensity', 0);
    const board = makeBoard();
    const player = makePlayer({ speed: 10, grounded: true });
    cam.snapTo(player);

    let t: CameraTarget = cam.getTarget() as CameraTarget;
    for (let i = 0; i < 120; i++) {
      player.yaw -= 2.0 * DT;
      t = cam.update(DT, player, board, { steer: 1 });
    }
    expect(t.roll).toBe(0);
    expect(cam.camera.rotation.z).toBe(0);
    close(t.position.y, CAMERA.eyeHeight, 1e-12); // no bob
    expect(t.shake).toBe(0);

    // Speed FOV still applies, scaled by the 0.35 base factor instead of 0.35 + 0.65 * motion.
    player.yaw = 0;
    player.speed = MOVEMENT.maxSpeed;
    const fast = run(cam, player, board, 180);
    const expected = 95 + CAMERA.fovSpeedBoost * 0.35;
    close(fast.fov, expected, 0.02);
    expect(fast.fov).toBeLessThan(95 + CAMERA.fovSpeedBoost * (0.35 + 0.65 * 0.8));
    close(fast.position.y, CAMERA.eyeHeight, 1e-9);
  });
});

describe('FirstPersonCamera — speed FOV', () => {
  it('boosts FOV with speed, respects motionIntensity/settings.fov and clamps to CAMERA.minFov..maxFov', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ speed: 0 });
    cam.snapTo(player);
    close(run(cam, player, board, 60).fov, 95, 1e-6);

    // At fovSpeedStart there is no boost yet.
    player.speed = CAMERA.fovSpeedStart;
    close(run(cam, player, board, 90).fov, 95, 0.01);

    // Top speed: base + fovSpeedBoost * (0.35 + 0.65 * motionIntensity).
    player.speed = MOVEMENT.maxSpeed;
    const motion = settings.get().motionIntensity; // 0.8
    const expectedBoost = CAMERA.fovSpeedBoost * (0.35 + 0.65 * motion);
    const fastFov = run(cam, player, board, 150).fov;
    expect(fastFov).toBeGreaterThan(95 + 5);
    close(fastFov, 95 + expectedBoost, 0.02);
    close(cam.camera.fov, fastFov, 1e-9);

    // Speed between start/end produces a partial boost (smoothstep, not a step).
    // Note: update() reuses its target object, so snapshot scalar values before further updates.
    player.speed = (CAMERA.fovSpeedStart + CAMERA.fovSpeedEnd) / 2;
    const midFov = run(cam, player, board, 150).fov;
    expect(midFov).toBeGreaterThan(95);
    expect(midFov).toBeLessThan(fastFov);

    // Upper clamp: fov 112 stays 112 even at top speed + max motion.
    settings.set('fov', 112);
    settings.set('motionIntensity', 1.5);
    player.speed = MOVEMENT.maxSpeed;
    const clampedHigh = run(cam, player, board, 180);
    close(clampedHigh.fov, CAMERA.maxFov, 1e-4);
    expect(clampedHigh.fov).toBeLessThanOrEqual(CAMERA.maxFov + 1e-9);

    // Lower clamp: fov 72 at rest.
    settings.set('fov', 72);
    player.speed = 0;
    const clampedLow = run(cam, player, board, 180);
    close(clampedLow.fov, CAMERA.minFov, 1e-3);
    expect(clampedLow.fov).toBeGreaterThanOrEqual(CAMERA.minFov - 1e-9);

    // settings motionIntensity 0 -> reduced boost.
    settings.set('fov', 95);
    settings.set('motionIntensity', 0);
    player.speed = MOVEMENT.maxSpeed;
    close(run(cam, player, board, 180).fov, 95 + CAMERA.fovSpeedBoost * 0.35, 0.02);
  });

  it('reduces the speed boost off ground/air, resets smoothly, and accepts opts.speed/mode overrides', () => {
    const { settings, cam } = newCam();
    const board = makeBoard();
    const player = makePlayer({ speed: MOVEMENT.maxSpeed, grounded: true, mode: 'ground' });
    cam.snapTo(player);
    const motion = settings.get().motionIntensity;
    const fullBoost = CAMERA.fovSpeedBoost * (0.35 + 0.65 * motion);
    const groundFov = run(cam, player, board, 150).fov;
    close(groundFov, 95 + fullBoost, 0.02);

    // Switching to grind via opts.mode drops the target; first frame is a smooth partial drop.
    const firstGrind = cam.update(DT, player, board, { mode: 'grind' });
    expect(firstGrind.fov).toBeLessThan(groundFov);
    expect(firstGrind.fov).toBeGreaterThan(95 + fullBoost * 0.35 - 0.01);
    expect(firstGrind.mode).toBe('ride');
    const grindFov = run(cam, player, board, 180, DT, { mode: 'grind' }).fov;
    close(grindFov, 95 + fullBoost * 0.35, 0.02);
    expect(grindFov).toBeLessThan(groundFov - 3);

    const manualFov = run(cam, player, board, 180, DT, { mode: 'manual' }).fov;
    close(manualFov, 95 + fullBoost * 0.4, 0.02);

    const bailFov = run(cam, player, board, 180, DT, { mode: 'bail' }).fov;
    close(bailFov, 95 + fullBoost * 0.15, 0.02);
    expect(bailFov).toBeLessThan(grindFov);

    // Back to ground: recovers smoothly to the boosted ground FOV.
    const recoverMid = cam.update(DT, player, board, { mode: 'ground' }).fov;
    expect(recoverMid).toBeGreaterThan(bailFov);
    const groundAgain = run(cam, player, board, 180, DT, { mode: 'ground' }).fov;
    close(groundAgain, 95 + fullBoost, 0.02);

    // Slow down: resets to base FOV.
    player.speed = 0;
    const slow = run(cam, player, board, 180);
    close(slow.fov, 95, 0.02);

    // opts.speed overrides player.speed (e.g. interpolated speed passed separately).
    const overrideFast = run(cam, player, board, 180, DT, { speed: MOVEMENT.maxSpeed });
    close(overrideFast.fov, 95 + fullBoost, 0.02);
    expect(overrideFast.fov).toBeGreaterThan(100);

    // Air keeps the full boost scaled at 0.85.
    player.speed = 0;
    const overrideAir = run(cam, player, board, 180, DT, { speed: MOVEMENT.maxSpeed, mode: 'air' });
    close(overrideAir.fov, 95 + fullBoost * 0.85, 0.02);
  });

  it('is frame-rate independent for smoothing (60 Hz single steps vs 30 Hz steps)', () => {
    const settings = new SettingsStore(null);
    const a = new FirstPersonCamera(settings);
    const b = new FirstPersonCamera(settings);
    const player = makePlayer({ speed: MOVEMENT.maxSpeed, grounded: true });
    a.snapTo(player);
    b.snapTo(player);
    a.addLook(120, 60);
    b.addLook(120, 60);
    let ta: CameraTarget = a.getTarget() as CameraTarget;
    let tb: CameraTarget = b.getTarget() as CameraTarget;
    for (let i = 0; i < 60; i++) ta = a.update(1 / 60, player, makeBoard());
    for (let i = 0; i < 30; i++) tb = b.update(1 / 30, player, makeBoard());
    close(ta.fov, tb.fov, 0.01);
    close(ta.yaw, tb.yaw, 1e-3);
    close(ta.pitch, tb.pitch, 1e-3);
    close(ta.position.y, tb.position.y, 1e-3);
    expect(Number.isFinite(ta.position.x)).toBe(true);
    expect(Math.abs(ta.position.x - tb.position.x)).toBeLessThan(2e-3);
  });
});

describe('FirstPersonCamera — collision', () => {
  it('sphere-casts from chest height to the eye and pulls in with margin + min distance without entering the rider', () => {
    const settings = new SettingsStore(null);
    const phys = new FakePhysics();
    const cam = new FirstPersonCamera(settings, phys);
    const board = makeBoard();
    const player = makePlayer({ position: { x: 1, y: 0, z: 2 } });
    const anchorY = 1.15;
    const anchor = new THREE.Vector3(1, anchorY, 2);

    // No obstacle: full eye height, cast parameters correct.
    cam.snapTo(player);
    close(cam.getTarget().position.y, CAMERA.eyeHeight, 1e-9);
    expect(phys.sphereCalls).toBeGreaterThan(0);
    expect(phys.lastOrigin).not.toBeNull();
    const o = phys.lastOrigin as Vec3;
    close(o.x, 1, 1e-9);
    close(o.y, anchorY, 1e-9);
    close(o.z, 2, 1e-9);
    close(phys.lastRadius, CAMERA.collisionRadius, 1e-12);
    const fullDist = new THREE.Vector3(1, CAMERA.eyeHeight, 2 - CAMERA.eyeForward).distanceTo(anchor);
    expect(fullDist).toBeGreaterThan(0.4);
    close(phys.lastMaxDistance, fullDist, 1e-6);

    // Obstacle just in front of the eye: pulled in by the safety margin.
    phys.obstacleDistance = 0.42;
    let t = cam.update(DT, player, board);
    let eye = new THREE.Vector3(t.position.x, t.position.y, t.position.z);
    let d = eye.distanceTo(anchor);
    expect(d).toBeLessThan(0.43);
    expect(d).toBeGreaterThan(0.35);
    close(d, 0.4, 1e-6);
    expect(t.position.y).toBeLessThan(CAMERA.eyeHeight);
    // Even fully pulled in, the camera stays above the rider's legs/hips.
    expect(t.position.y).toBeGreaterThan(player.position.y + 1.35);

    // Obstacle very close: clamps to CAMERA.collisionMinDistance (0.32 m from anchor).
    phys.obstacleDistance = 0.05;
    t = cam.update(DT, player, board);
    eye = new THREE.Vector3(t.position.x, t.position.y, t.position.z);
    d = eye.distanceTo(anchor);
    close(d, CAMERA.collisionMinDistance, 1e-6);
    expect(d).toBeGreaterThanOrEqual(CAMERA.collisionMinDistance - 1e-9);
    expect(t.position.y).toBeGreaterThanOrEqual(player.position.y + 0.35);
    // Camera still looks the same way (pulled along the cast line, not rotated).
    close(t.yaw, 0, 1e-9);
    close(t.pitch, CAMERA.defaultPitch, 1e-9);

    // Obstacle beyond the eye: no pull.
    phys.obstacleDistance = 5;
    t = cam.update(DT, player, board);
    close(t.position.y, CAMERA.eyeHeight, 1e-9);

    // Physics optional: omitting it never pulls the camera.
    const camNoPhys = new FirstPersonCamera(settings);
    camNoPhys.snapTo(player);
    close(camNoPhys.getTarget().position.y, CAMERA.eyeHeight, 1e-9);
    const camNullPhys = new FirstPersonCamera(settings, null);
    camNullPhys.snapTo(player);
    close(camNullPhys.getTarget().position.y, CAMERA.eyeHeight, 1e-9);
  });
});

describe('FirstPersonCamera — title orbit & target application', () => {
  it('snaps onto the orbit on the first frame, stays finite, looks near center and returns to ride cleanly', () => {
    const { cam } = newCam();
    const center = { x: 0, y: 0, z: 0 };
    const radius = CAMERA.titleOrbitRadius; // 12
    const height = CAMERA.titleHeight; // 2.3

    // First frame snaps onto the orbit (camera starts at (0, 1.66, 0), must not stay there / fly from origin).
    const t0 = cam.updateOrbit(DT, center, radius, height);
    expect(t0.mode).toBe('title');
    const p0 = new THREE.Vector3(t0.position.x, t0.position.y, t0.position.z);
    for (const v of [p0.x, p0.y, p0.z, t0.yaw, t0.pitch, t0.roll, t0.fov, t0.shake]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    const r0 = Math.hypot(p0.x - center.x, p0.z - center.z);
    expect(r0).toBeGreaterThan(radius * 0.8);
    expect(r0).toBeLessThan(radius * 1.2);
    expect(p0.length()).toBeGreaterThan(radius * 0.9); // snapped to orbit, not near origin
    close(p0.y, height, 0.2);
    expect(t0.fov).toBeGreaterThanOrEqual(58);
    expect(t0.fov).toBeLessThanOrEqual(65);
    expect(t0.roll).toBe(0);
    expect(t0.shake).toBe(0);

    // Camera matches the target and looks toward the centre.
    close(cam.camera.position.x, t0.position.x, 1e-9);
    close(cam.camera.position.z, t0.position.z, 1e-9);
    close(cam.camera.fov, t0.fov, 1e-9);
    const f0 = forward(cam);
    const hf = new THREE.Vector3(f0.x, 0, f0.z).normalize();
    const hc = new THREE.Vector3(-p0.x, 0, -p0.z).normalize();
    expect(hf.dot(hc)).toBeGreaterThan(0.98); // points at the centre horizontally
    expect(f0.y).toBeLessThan(0.02);
    expect(f0.y).toBeGreaterThan(-0.3); // slightly downward, not staring at feet

    // Slow orbit advances smoothly and stays finite on the orbit circle.
    let prev = p0.clone();
    let totalMove = 0;
    let last: CameraTarget = t0;
    for (let i = 0; i < 300; i++) {
      last = cam.updateOrbit(DT, center, radius, height);
      const p = new THREE.Vector3(last.position.x, last.position.y, last.position.z);
      for (const v of [p.x, p.y, p.z, last.yaw, last.pitch, last.fov]) expect(Number.isFinite(v)).toBe(true);
      expect(last.mode).toBe('title');
      expect(last.fov).toBeGreaterThanOrEqual(58);
      expect(last.fov).toBeLessThanOrEqual(65);
      totalMove += p.distanceTo(prev);
      prev = p;
      if (i === 120) {
        const rf = Math.hypot(p.x, p.z);
        expect(rf).toBeGreaterThan(radius * 0.85);
        expect(rf).toBeLessThan(radius * 1.15);
        const f = forward(cam);
        const dot = new THREE.Vector3(f.x, 0, f.z).normalize().dot(new THREE.Vector3(-p.x, 0, -p.z).normalize());
        expect(dot).toBeGreaterThan(0.97);
        expect(f.y).toBeLessThan(0.02);
      }
    }
    expect(totalMove).toBeGreaterThan(4); // ~0.75 rad of arc over 5 s at default speed
    expect(totalMove).toBeLessThan(14); // slow, cinematic
    expect(Math.abs(last.roll)).toBeLessThanOrEqual(1e-9);

    // Returning to ride (as Game does: snapTo + update) clears orbit mode and FOV.
    const player = makePlayer({ position: { x: 3, y: 0, z: 4 } });
    cam.snapTo(player);
    const ride = cam.update(DT, player, makeBoard());
    expect(ride.mode).toBe('ride');
    close(ride.fov, 95, 1e-6);
    close(ride.yaw, 0, 1e-9);
    close(ride.pitch, CAMERA.defaultPitch, 1e-9);
    close(ride.position.x, 3, 1e-9);
    close(ride.position.y, CAMERA.eyeHeight, 1e-9);

    // Re-entering orbit after gameplay snaps again (no stale angle / fly-in).
    const again = cam.updateOrbit(DT, center, radius, height);
    expect(again.mode).toBe('title');
    const rAgain = Math.hypot(again.position.x, again.position.z);
    expect(rAgain).toBeGreaterThan(radius * 0.8);
    expect(rAgain).toBeLessThan(radius * 1.2);
    close(again.position.y, height, 0.25);

    // Sanitizes odd inputs.
    const safe = cam.updateOrbit(DT, { x: NaN, y: 0, z: 0 }, NaN, NaN, 0);
    expect(Number.isFinite(safe.position.x)).toBe(true);
    expect(Number.isFinite(safe.position.y)).toBe(true);
    expect(Number.isFinite(safe.yaw)).toBe(true);
    expect(Number.isFinite(safe.pitch)).toBe(true);
  });

  it('applyTarget copies position/YXZ rotation/FOV and update resumes the ride camera', () => {
    const { cam } = newCam();
    const player = makePlayer();
    cam.snapTo(player);

    const custom: CameraTarget = {
      position: { x: 3, y: 4, z: 5 },
      yaw: 0.7,
      pitch: 0.2,
      roll: -0.05,
      fov: 80,
      shake: 0.3,
      mode: 'replay',
    };
    cam.applyTarget(custom);
    close(cam.camera.position.x, 3, 1e-9);
    close(cam.camera.position.y, 4, 1e-9);
    close(cam.camera.position.z, 5, 1e-9);
    close(cam.camera.rotation.x, 0.2, 1e-9);
    close(cam.camera.rotation.y, 0.7, 1e-9);
    close(cam.camera.rotation.z, -0.05, 1e-9);
    expect(cam.camera.rotation.order).toBe('YXZ');
    close(cam.camera.fov, 80, 1e-9);

    // YXZ forward check: (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)).
    const f = forward(cam);
    close(f.x, -Math.sin(0.7) * Math.cos(0.2), 1e-6);
    close(f.y, Math.sin(0.2), 1e-6);
    close(f.z, -Math.cos(0.7) * Math.cos(0.2), 1e-6);

    // Next update recomputes the ride view.
    const ride = cam.update(DT, player, makeBoard());
    expect(ride.mode).toBe('ride');
    close(ride.fov, 95, 1e-6);
    close(cam.camera.fov, 95, 1e-6);
    close(cam.camera.position.y, CAMERA.eyeHeight, 1e-9);
    close(cam.camera.rotation.z, 0, 1e-9);
  });

  it('dispose is safe and clamps dt to PHYSICS.maxFrameDt for smoothness', () => {
    const { cam } = newCam();
    const player = makePlayer();
    const board = makeBoard();
    cam.snapTo(player);
    // Huge dt should not overshoot or produce NaN.
    const t = cam.update(5, player, board, { steer: 1 });
    expect(Number.isFinite(t.yaw)).toBe(true);
    expect(Number.isFinite(t.pitch)).toBe(true);
    expect(Number.isFinite(t.position.y)).toBe(true);
    expect(PHYSICS.maxFrameDt).toBeLessThan(5);
    const yawBefore = t.yaw;
    const pitchBefore = t.pitch;
    cam.dispose();
    cam.dispose();
    // After dispose, look input is disabled.
    cam.addLook(100, 100);
    const t2 = cam.update(DT, player, board);
    close(t2.yaw, yawBefore, 1e-4);
    close(t2.pitch, pitchBefore, 1e-4);
  });
});
