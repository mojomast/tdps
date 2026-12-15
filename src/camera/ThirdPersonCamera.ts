import * as THREE from 'three';
import type {
  BoardState,
  CameraTarget,
  MovementMode,
  PhysicsQuery,
  PlayerState,
  SettingsStoreLike,
  Vec3,
} from '../contracts';
import { CAMERA } from '../config/tuning';
import { clamp, clamp01, damp, forwardFromYaw, lerp, smoothstep, wrapAngle } from '../core/math';

export interface ThirdPersonUpdateOptions {
  shoulderView?: boolean;
  holdLook?: boolean;
  steer?: number;
  speed?: number;
  mode?: MovementMode;
}

const DISTANCE = 4.2;
const MIN_COLLISION_DISTANCE = 0.85;
const PIVOT_HEIGHT = 1.15;
const LOOK_HEIGHT = 1.0;
const LOOK_AHEAD = 0.72;
const BASE_ELEVATION = 0.285;
const MIN_ELEVATION = -0.08;
const MAX_ELEVATION = 1.02;
const ELEVATION_OFFSET_MIN = -0.42;
const ELEVATION_OFFSET_MAX = 0.82;
const BASE_FOV_FACTOR = 0.8;
const MIN_FOV = 67;
const MAX_FOV = 97;
const COLLISION_RADIUS = 0.27;
const COLLISION_MARGIN = 0.12;
const GROUND_MARGIN = 0.34;
// THPS-style follow: a slightly lazy swing behind the direction of travel.
const BODY_FOLLOW_RATE = 7.2;
const POSITION_SMOOTH_RATE = 14;
const FOV_SMOOTH_RATE = 6;
const AUTO_RECENTER_DELAY = 0.32;
const AUTO_RECENTER_RATE = 3.4;
const AIR_FOLLOW_BLEND = 0.2;
const GROUND_FOLLOW_BLEND = 0.88;
const MANUAL_FOLLOW_BLEND = 0.72;

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function smoothAngle(current: number, target: number, rate: number, dt: number): number {
  return current + wrapAngle(target - current) * damp(rate, dt);
}

/**
 * Spring-arm third-person orbit camera for GRIPTAPE.
 *
 * - Orbits an upper-body pivot at shoulder height and keeps the skater framed
 *   slightly low/off-centre so terrain ahead stays readable.
 * - Mouse / right stick orbits freely; the camera gently re-centres behind the
 *   skater's heading after a short delay while rolling forward.
 * - A sphere-cast spring arm (and a ground probe) keep the camera out of walls
 *   and below-ground zones.
 * - Board flip/shove rotations never roll the camera; only subtle steer lean
 *   and landing compression are applied (scaled by settings.motionIntensity).
 *
 * The camera writes into the shared THREE.PerspectiveCamera owned by Game so
 * switching between first- and third-person is instantaneous.
 */
export class ThirdPersonCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly settings: SettingsStoreLike;
  private readonly physics: PhysicsQuery | null;
  private enabled = true;

  private yawOffset = 0;
  private elevationOffset = 0;
  private bodyYaw = 0;
  private clock = 0;
  private lastLookTime = -999;
  private fovCurrent = 76;
  private initialized = false;
  private collisionDistance = DISTANCE;

  private readonly target: CameraTarget = {
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    fov: 76,
    shake: 0,
    mode: 'orbit',
  };

  private readonly _pivot = { x: 0, y: 0, z: 0 };
  private readonly _lookAt = { x: 0, y: 0, z: 0 };
  private readonly _desired = { x: 0, y: 0, z: 0 };
  private readonly _dir = { x: 0, y: 0, z: 0 };
  private readonly _smoothed = { x: 0, y: 0, z: 0 };
  private hasSmoothed = false;

  constructor(camera: THREE.PerspectiveCamera, settings: SettingsStoreLike, physics?: PhysicsQuery | null) {
    this.camera = camera;
    this.settings = settings;
    this.physics = physics ?? null;
  }

  resize(width: number, height: number): void {
    if (!this.camera.isPerspectiveCamera) return;
    const w = Math.max(1, finite(width, 1280));
    const h = Math.max(1, finite(height, 720));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled === true;
  }

  /** Mouse delta in raw (already sensitivity-scaled) pixels. */
  addLook(dx: number, dy: number): void {
    if (!this.enabled) return;
    const sens = clamp(finite(this.settings.get().mouseSensitivity, 1), 0.1, 3);
    const x = finite(dx, 0) * sens;
    const y = finite(dy, 0) * sens;
    if (x === 0 && y === 0) return;
    const invert = this.settings.get().invertY ? -1 : 1;
    this.yawOffset = wrapAngle(this.yawOffset - x * CAMERA.lookSensitivity);
    this.elevationOffset = clamp(
      this.elevationOffset + y * CAMERA.lookSensitivity * invert,
      ELEVATION_OFFSET_MIN,
      ELEVATION_OFFSET_MAX,
    );
    this.lastLookTime = this.clock;
  }

  snapTo(player: Readonly<PlayerState>, yaw?: number): void {
    const pyaw = finite(player.yaw, 0);
    this.bodyYaw = pyaw;
    this.yawOffset = typeof yaw === 'number' && Number.isFinite(yaw) ? wrapAngle(yaw - pyaw) : 0;
    this.elevationOffset = 0;
    this.lastLookTime = this.clock - 999;
    this.hasSmoothed = false;
    this.collisionDistance = DISTANCE;
    this.target.mode = 'orbit';
    this.update(0, player, DUMMY_BOARD);
  }

  getTarget(): Readonly<CameraTarget> {
    return this.target;
  }

  update(
    dt: number,
    player: Readonly<PlayerState>,
    _board: Readonly<BoardState>,
    opts?: ThirdPersonUpdateOptions,
  ): CameraTarget {
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    const s = this.settings.get();
    const motion = clamp(finite(s.motionIntensity, 0.8), 0, 1.5);
    this.clock += d;

    const py = finite(player.position.y, 0);
    const px = finite(player.position.x, 0);
    const pz = finite(player.position.z, 0);
    const speed = Math.max(0, finite(opts?.speed ?? player.speed, 0));
    const crouch = clamp01(finite(player.crouch, 0));
    const landing = clamp01(finite(player.landingCompression, 0));
    const air = player.mode === 'air' ? 1 : 0;
    const bail = player.mode === 'bail' ? 1 : 0;
    const steer = clamp(finite(opts?.steer ?? 0, 0), -1, 1);
    const mode: MovementMode = opts?.mode ?? player.mode;
    const playerYaw = finite(player.yaw, this.bodyYaw);

    // THPS-style follow heading. In Tony Hawk games the camera rides behind the
    // direction of travel rather than rigidly behind the character's facing:
    // carving arcs sweep the view around, landing a 180 to switch/fakie keeps the
    // camera looking where you are going, and air spins swing the view partway
    // with the body. Real free-look (right stick / mouse) temporarily orbits the
    // skater, then eases back behind travel once released.
    const velX = finite(player.velocity.x, 0);
    const velZ = finite(player.velocity.z, 0);
    const travelSpeed = Math.hypot(velX, velZ);
    let followTargetYaw = playerYaw;
    if (travelSpeed > 1.5 && mode !== 'grind' && mode !== 'bail') {
      const velYaw = Math.atan2(-velX, -velZ);
      const blend =
        mode === 'air' ? AIR_FOLLOW_BLEND : mode === 'manual' ? MANUAL_FOLLOW_BLEND : GROUND_FOLLOW_BLEND;
      followTargetYaw = playerYaw + wrapAngle(velYaw - playerYaw) * blend;
    }

    if (d > 0) {
      this.bodyYaw = smoothAngle(this.bodyYaw, followTargetYaw, BODY_FOLLOW_RATE, d);
      const idleLook = this.clock - this.lastLookTime;
      if (!opts?.holdLook && idleLook > AUTO_RECENTER_DELAY && Math.abs(this.yawOffset) > 0.001) {
        // Steering or airborne: snap back quickly like a THPS follow camera.
        // Idle/free-roam: a gentle drift back so the player can still pose the view.
        const activeRide = Math.abs(steer) > 0.12 || mode === 'air' || speed > 5;
        const rate = activeRide ? AUTO_RECENTER_RATE * 2.0 : speed > 1.2 ? AUTO_RECENTER_RATE : AUTO_RECENTER_RATE * 0.35;
        this.yawOffset *= Math.exp(-rate * d);
        if (activeRide) this.elevationOffset *= Math.exp(-2.2 * d);
      }
    }

    const totalYaw = this.bodyYaw + this.yawOffset;
    const elevation = clamp(BASE_ELEVATION + this.elevationOffset, MIN_ELEVATION, MAX_ELEVATION);
    const cosE = Math.cos(elevation);
    const sinE = Math.sin(elevation);

    // Upper-body pivot. Crouching, landing compression and grabs lower it.
    const pivotY = py + PIVOT_HEIGHT - 0.24 * crouch - 0.12 * landing - 0.08 * bail;
    this._pivot.x = px;
    this._pivot.y = pivotY;
    this._pivot.z = pz;

    // Look ahead along the camera's travel heading so the skater sits in the
    // lower-centre of frame and upcoming lines stay readable (even when riding
    // fakie/switch after a 180).
    const orbitFwd = forwardFromYaw(totalYaw);
    // Offset the camera and sight line together so Terry stays left of the reticle.
    // Include the lateral displacement in the collision sweep, even near walls.
    const shoulder = opts?.shoulderView ? 1.27 : 0;
    const armLength = opts?.shoulderView ? 3.25 : DISTANCE;
    const sideX = -orbitFwd.z * shoulder, sideZ = orbitFwd.x * shoulder;
    const fwdAir = air * 0.1;
    const lookX = px + orbitFwd.x * (LOOK_AHEAD + fwdAir);
    const lookY = py + LOOK_HEIGHT - 0.16 * crouch - 0.06 * landing;
    const lookZ = pz + orbitFwd.z * (LOOK_AHEAD + fwdAir);
    this._lookAt.x = lookX + sideX * 0.68;
    this._lookAt.y = lookY + shoulder * 0.48;
    this._lookAt.z = lookZ + sideZ * 0.68;

    // Desired camera position on an orbit sphere behind the total yaw.
    const desiredX = this._pivot.x - orbitFwd.x * armLength * cosE + sideX;
    const desiredY = this._pivot.y + armLength * sinE;
    const desiredZ = this._pivot.z - orbitFwd.z * armLength * cosE + sideZ;
    this._desired.x = desiredX;
    this._desired.y = desiredY;
    this._desired.z = desiredZ;

    // Spring-arm collision: sphere-cast from pivot toward the ideal eye.
    let ox = desiredX - this._pivot.x;
    let oy = desiredY - this._pivot.y;
    let oz = desiredZ - this._pivot.z;
    const full = Math.hypot(ox, oy, oz);
    let allowed = full;
    if (full > 1e-5) {
      ox /= full;
      oy /= full;
      oz /= full;
      const physics = this.physics;
      if (physics) {
        const hit = physics.castSphere(this._pivot, COLLISION_RADIUS, { x: ox, y: oy, z: oz }, full);
        if (hit && Number.isFinite(hit.distance) && hit.distance < full) {
          allowed = Math.max(MIN_COLLISION_DISTANCE, hit.distance - COLLISION_MARGIN);
        }
      }
    }
    // Smooth zoom in quickly, ease back out so walls don't pop the frame.
    if (d > 0) {
      this.collisionDistance =
        allowed < this.collisionDistance
          ? lerp(this.collisionDistance, allowed, damp(22, d))
          : lerp(this.collisionDistance, allowed, damp(4.5, d));
    } else {
      this.collisionDistance = allowed;
    }
    const distance = clamp(this.collisionDistance, MIN_COLLISION_DISTANCE, full);

    const camX = this._pivot.x + ox * distance;
    let camY = this._pivot.y + oy * distance;
    const camZ = this._pivot.z + oz * distance;

    // Ground/ceiling safety: never let the camera drop into the pavement.
    if (this.physics) {
      const floorHit = this.physics.raycast(
        { x: camX, y: camY + 1.2, z: camZ },
        { x: 0, y: -1, z: 0 },
        8,
        undefined,
        true,
      );
      if (floorHit) camY = Math.max(camY, floorHit.point.y + GROUND_MARGIN);
    } else {
      camY = Math.max(camY, py + GROUND_MARGIN);
    }

    // Position smoothing; snap on first frame / after teleports.
    if (!this.hasSmoothed || d === 0) {
      this._smoothed.x = camX;
      this._smoothed.y = camY;
      this._smoothed.z = camZ;
      this.hasSmoothed = true;
    } else {
      const k = damp(POSITION_SMOOTH_RATE, d);
      this._smoothed.x = lerp(this._smoothed.x, camX, k);
      this._smoothed.y = lerp(this._smoothed.y, camY, k);
      this._smoothed.z = lerp(this._smoothed.z, camZ, k);
    }

    // Aim at the look target; derive yaw/pitch in the project's convention.
    const dx = this._lookAt.x - this._smoothed.x;
    const dy = this._lookAt.y - this._smoothed.y;
    const dz = this._lookAt.z - this._smoothed.z;
    const horizontal = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dx, -dz);
    const pitch = clamp(Math.atan2(dy, Math.max(horizontal, 1e-5)), -1.15, 0.95);

    const speed01 = smoothstep(5, 19, speed);
    const baseFov = clamp(finite(s.fov, CAMERA.defaultFov) * BASE_FOV_FACTOR, MIN_FOV, 88);
    const fovTarget = clamp(
      baseFov + speed01 * CAMERA.fovSpeedBoost * 0.55 * (0.45 + 0.55 * motion),
      MIN_FOV,
      MAX_FOV,
    );
    this.fovCurrent = d > 0 ? lerp(this.fovCurrent, fovTarget, damp(FOV_SMOOTH_RATE, d)) : fovTarget;

    const rollEnabled = s.cameraRoll && motion > 0.01;
    const roll = rollEnabled ? -steer * 0.028 * (0.4 + 0.6 * smoothstep(1, 12, speed)) * Math.min(motion, 1) : 0;

    const t = this.target;
    t.position.x = this._smoothed.x;
    t.position.y = this._smoothed.y;
    t.position.z = this._smoothed.z;
    t.yaw = yaw;
    t.pitch = pitch;
    t.roll = roll;
    t.fov = this.fovCurrent;
    t.shake = clamp((landing * 0.5 + speed01 * 0.12) * motion, 0, 1);
    t.mode = 'orbit';
    this.applyTarget(t);
    return t;
  }

  applyTarget(target: CameraTarget): void {
    const cam = this.camera;
    const f = (v: number, fb = 0) => (Number.isFinite(v) ? v : fb);
    cam.position.set(f(target.position.x), f(target.position.y), f(target.position.z));
    cam.rotation.order = 'YXZ';
    cam.rotation.set(f(target.pitch), f(target.yaw), f(target.roll), 'YXZ');
    const fov = clamp(f(target.fov, 76), 30, 130);
    if (Math.abs(cam.fov - fov) > 1e-4) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  /** World-space distance the camera currently sits from its pivot (useful for tests/QA). */
  getCollisionDistance(): number {
    return this.collisionDistance;
  }

  dispose(): void {
    this.enabled = false;
    this.hasSmoothed = false;
  }
}

const DUMMY_BOARD: Readonly<BoardState> = Object.freeze({
  position: { x: 0, y: 0, z: 0 },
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
});
