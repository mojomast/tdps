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
import { CAMERA, PHYSICS } from '../config/tuning';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';

/**
 * Optional per-frame hints for {@link FirstPersonCamera.update}.
 * All fields are optional; sensible values are derived from the player when omitted.
 */
export interface CameraUpdateOptions {
  /** Override forward speed (m/s) used for FOV kick, roll, bob and pull. Defaults to `player.speed`. */
  speed?: number;
  /** Override movement mode. Defaults to `player.mode`. */
  mode?: MovementMode;
  /** Steering axis, -1 = left (A) .. +1 = right (D). Game passes `input.steer`; adds steer lean. */
  steer?: number;
}

/**
 * Hard cap on combined steer / carve / landing / balance roll before `motionIntensity` scaling (radians).
 * Effective cap = MAX_ROLL_BASE * motionIntensity.
 */
const MAX_ROLL_BASE = 0.075;
/** Tiny optional lean while balancing on a grind or manual (radians, before motionIntensity scaling). */
const BALANCE_LEAN = 0.02;
/** Smallest distance the eye is allowed to be pulled toward the head anchor when obstructed. */
const EYE_FLOOR_OFFSET = 0.35;
/** Height above the player's ground reference point where the camera collision sphere cast starts. */
// Start the sweep at chest/neck height: pulling the eye toward a low anchor
// would bury the camera inside the rider's legs when backed against a wall.
const COLLISION_ANCHOR_HEIGHT = 1.15;
/** Extra pull-in beyond the sphere-cast contact distance to keep the near plane clear of surfaces. */
const COLLISION_SAFETY_MARGIN = 0.02;
/** Extra forward eye pull at top speed (metres, scaled by speed + motion factors). */
const SPEED_PULL = 0.035;

const ORBIT_START_ANGLE = 0.7;
const ORBIT_FOV_BASE = 60;
const ORBIT_FOV_SWING = 2.2;
const ORBIT_FOV_MIN = 58;
const ORBIT_FOV_MAX = 65;
const ORBIT_DEFAULT_SPEED = 0.15;

const TWO_PI = Math.PI * 2;

/** Board state is deliberately ignored by the camera (flips/shoves/pitch/roll never move the view). */
const IGNORED_BOARD: Readonly<BoardState> = Object.freeze({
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

function finite(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * GRIPTAPE first-person ride camera + cinematic title orbit.
 *
 * Conventions
 * -----------
 * - `yaw = 0` faces -Z; positive yaw turns left (CCW from above), matching `src/contracts`.
 * - Camera Euler order is `'YXZ'`: world yaw (Y), local pitch (X, positive = look up), view roll (Z).
 * - `addLook` consumes raw, sensitivity-scaled mouse/gamepad deltas: `dx` positive = right,
 *   `dy` positive = down (screen convention). `settings.invertY` is applied here. Pitch is clamped
 *   to `CAMERA.pitchMin..CAMERA.pitchMax`.
 * - Yaw = smoothed, unwrapped body yaw follow + smoothed free-look offset. Free look is relative to
 *   the body, so 180/360 spins never wrap or pop.
 * - Board rotation (`flipAngle`, `shoveAngle`, `pitch`, `roll`, `quaternion`) is never read: the
 *   horizon stays upright through kickflips, shoves, grabs and manuals.
 * - Roll only comes from subtle steer / carve / landing micro-tilt / grind-manual balance lean,
 *   total clamped to `0.075 rad * motionIntensity`, and disabled when `settings.cameraRoll` is off
 *   or `motionIntensity <= 0.01`.
 *
 * Look deltas are accumulated immediately by `addLook`, but the camera (and `getTarget()`) only
 * changes when `update()` (or `snapTo()`) runs. `update()` already calls `applyTarget(target)`;
 * Game may call `applyTarget` again harmlessly, or use it with a replay target.
 *
 * No per-frame heap allocations: the single `CameraTarget` and scratch vectors are reused.
 */
export class FirstPersonCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly settings: SettingsStoreLike;
  private physics: PhysicsQuery | null;
  private enabled = true;

  /** Reused target returned by `update`, `updateOrbit`, and `getTarget`. */
  private readonly target: CameraTarget;

  // --- Free look (relative to body yaw) ---
  private lookYawOffset = 0;
  private smoothLookYaw = 0;
  private lookPitch: number = CAMERA.defaultPitch;
  private smoothPitch: number = CAMERA.defaultPitch;

  // --- Body yaw follow (unwrapped so 360s never wrap) ---
  private bodyYaw = 0;
  private bodyYawTarget = 0;
  private prevPlayerYaw = 0;
  private hasPlayerYaw = false;

  // --- Yaw rate (smoothed, for carve lean) ---
  private prevYawRateYaw = 0;
  private hasPrevYawRate = false;
  private smoothYawRate = 0;

  // --- Posture ---
  private crouchSmooth = 0;
  private grindBlend = 0;
  private bobPhase = 0;
  private bobBlend = 0;

  // --- View effects ---
  private smoothedRoll = 0;
  private smoothedFov: number;

  // --- Title orbit ---
  private orbitInitialized = false;
  private orbitAngle = ORBIT_START_ANGLE;
  private orbitTime = 0;
  private wasOrbit = false;

  // --- Scratch (no per-frame allocations) ---
  private readonly _anchor: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly _dir: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly _eye: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(settings: SettingsStoreLike, physics?: PhysicsQuery | null) {
    this.settings = settings;
    this.physics = physics ?? null;

    const baseFov = this.baseFov();
    this.smoothedFov = baseFov;

    const cam = new THREE.PerspectiveCamera(baseFov, 16 / 9, CAMERA.near, CAMERA.far);
    cam.name = 'FirstPersonCamera';
    cam.rotation.order = 'YXZ';
    cam.position.set(0, CAMERA.eyeHeight, 0);
    cam.rotation.set(CAMERA.defaultPitch, 0, 0, 'YXZ');
    this.camera = cam;

    this.target = {
      position: { x: 0, y: CAMERA.eyeHeight, z: 0 },
      yaw: 0,
      pitch: CAMERA.defaultPitch,
      roll: 0,
      fov: baseFov,
      shake: 0,
      mode: 'ride',
    };
  }

  /** Update the projection aspect ratio (pixel dimensions; guards against zero/NaN). */
  resize(width: number, height: number): void {
    const w = finite(width, 1) > 0 ? finite(width, 1) : 1;
    const h = finite(height, 1) > 0 ? finite(height, 1) : 1;
    const aspect = w / h;
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Accumulate a mouse/gamepad look delta in pixels (already scaled by `settings.mouseSensitivity`
   * through InputManager). `dx > 0` = right; `dy > 0` = down. `settings.invertY` is applied here.
   * Does nothing while disabled via `setEnabled(false)`.
   */
  addLook(dx: number, dy: number): void {
    if (!this.enabled) return;
    const mx = finite(dx, 0);
    const my = finite(dy, 0);
    if (mx === 0 && my === 0) return;
    const s = this.settings.get();
    const sens = CAMERA.lookSensitivity;
    // Mouse right turns clockwise = negative yaw (positive yaw turns left).
    this.lookYawOffset = wrapAngle(this.lookYawOffset - mx * sens);
    // Mouse down looks down = negative pitch. invertY flips the pitch delta only.
    const inv = s.invertY ? -1 : 1;
    this.lookPitch = clamp(this.lookPitch - my * sens * inv, CAMERA.pitchMin, CAMERA.pitchMax);
  }

  /**
   * Snap the view to the player immediately: resets free-look offsets and pitch to defaults,
   * snaps body yaw follow and transient posture, and applies the resulting target.
   * If `yaw` is given, the absolute view yaw is set to it (by offsetting relative to the body),
   * otherwise the view faces the player's heading.
   */
  snapTo(player: Readonly<PlayerState>, yaw?: number): void {
    const pyaw = finite(player.yaw, 0);

    this.bodyYaw = pyaw;
    this.bodyYawTarget = pyaw;
    this.prevPlayerYaw = pyaw;
    this.hasPlayerYaw = true;

    this.prevYawRateYaw = pyaw;
    this.hasPrevYawRate = true;
    this.smoothYawRate = 0;

    const absYaw = typeof yaw === 'number' && Number.isFinite(yaw) ? yaw : null;
    this.lookYawOffset = absYaw === null ? 0 : wrapAngle(absYaw - pyaw);
    this.smoothLookYaw = this.lookYawOffset;

    this.lookPitch = CAMERA.defaultPitch;
    this.smoothPitch = CAMERA.defaultPitch;

    this.smoothedRoll = 0;
    this.crouchSmooth = clamp(finite(player.crouch, 0), 0, 1);
    const mode = player.mode;
    this.grindBlend = mode === 'grind' || mode === 'manual' ? 1 : 0;
    this.bobPhase = 0;
    this.bobBlend = 0;

    this.orbitInitialized = false;
    this.wasOrbit = false;

    this.smoothedFov = this.baseFov();

    // Immediately place the camera (dt = 0 keeps all smoothing state at its snapped values).
    this.update(0, player, IGNORED_BOARD);
  }

  /**
   * Advance the first-person camera and apply it to `this.camera`.
   *
   * @param dt Real render delta in seconds (clamped to `PHYSICS.maxFrameDt`).
   * @param player Interpolated player presentation state.
   * @param board Ignored on purpose — board flip/shove/pitch/roll never affect the camera.
   * @param opts Optional speed / mode / steer hints.
   */
  update(
    dt: number,
    player: Readonly<PlayerState>,
    board: Readonly<BoardState>,
    opts?: CameraUpdateOptions,
  ): CameraTarget {
    void board; // Intentionally unused: camera must stay stable through every board trick.

    const s = this.settings.get();
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, PHYSICS.maxFrameDt) : 0;

    const mode: MovementMode = opts?.mode ?? player.mode;
    const rawSpeed = opts?.speed !== undefined ? opts.speed : player.speed;
    const speed = Math.max(0, finite(rawSpeed, 0));
    const steer = clamp(finite(opts?.steer, 0), -1, 1);

    const motion = clamp(finite(s.motionIntensity, 0), 0, 1.5);
    const baseFov = clamp(finite(s.fov, CAMERA.defaultFov), CAMERA.minFov, CAMERA.maxFov);
    const rollEnabled = s.cameraRoll === true && motion > 0.01;
    const bobEnabled = s.headBob === true && motion > 0.01;

    const px = finite(player.position.x, 0);
    const py = finite(player.position.y, 0);
    const pz = finite(player.position.z, 0);
    const pyaw = finite(player.yaw, 0);

    // Leaving the title orbit: resync follow state so the first ride frame does not sweep from orbit yaw.
    if (this.wasOrbit) {
      this.wasOrbit = false;
      this.hasPlayerYaw = false;
      this.hasPrevYawRate = false;
      this.smoothYawRate = 0;
      this.smoothedRoll = 0;
      this.smoothPitch = clamp(this.lookPitch, CAMERA.pitchMin, CAMERA.pitchMax);
      this.smoothLookYaw = this.lookYawOffset;
    }
    this.orbitInitialized = false;

    // 1. Body yaw follow — accumulate shortest-arc deltas into an unwrapped target.
    if (!this.hasPlayerYaw) {
      this.bodyYaw = pyaw;
      this.bodyYawTarget = pyaw;
      this.prevPlayerYaw = pyaw;
      this.hasPlayerYaw = true;
    } else {
      const dyaw = wrapAngle(pyaw - this.prevPlayerYaw);
      if (dyaw !== 0) {
        this.bodyYawTarget += dyaw;
        this.prevPlayerYaw = pyaw;
      }
    }
    this.bodyYaw += (this.bodyYawTarget - this.bodyYaw) * damp(CAMERA.lookSmooth, d);

    // 2. Smoothed body yaw rate for carve lean (clamped so 180 snaps never kick the horizon).
    let rawYawRate = 0;
    if (this.hasPrevYawRate) {
      const dy = wrapAngle(pyaw - this.prevYawRateYaw);
      rawYawRate = d > 1e-6 ? clamp(dy / d, -3, 3) : 0;
    }
    this.prevYawRateYaw = pyaw;
    this.hasPrevYawRate = true;
    this.smoothYawRate += (rawYawRate - this.smoothYawRate) * damp(12, d);

    // 3. Free-look offsets (smoothed).
    const targetPitch = clamp(this.lookPitch, CAMERA.pitchMin, CAMERA.pitchMax);
    this.smoothPitch += (targetPitch - this.smoothPitch) * damp(CAMERA.lookSmooth, d);
    this.smoothPitch = clamp(this.smoothPitch, CAMERA.pitchMin, CAMERA.pitchMax);
    const dOff = wrapAngle(this.lookYawOffset - this.smoothLookYaw);
    this.smoothLookYaw = wrapAngle(this.smoothLookYaw + dOff * damp(CAMERA.lookSmooth, d));
    const viewYaw = wrapAngle(this.bodyYaw + this.smoothLookYaw);

    // 4. Posture & mode.
    const grounded = player.grounded === true && mode === 'ground';
    const balanceMode = mode === 'grind' || mode === 'manual';
    const crouch = clamp(finite(player.crouch, 0), 0, 1);
    this.crouchSmooth += (crouch - this.crouchSmooth) * damp(CAMERA.positionSmooth, d);
    this.grindBlend += ((balanceMode ? 1 : 0) - this.grindBlend) * damp(7, d);
    const landing = mode === 'bail' ? 0 : clamp(finite(player.landingCompression, 0), 0, 1);
    const balance = clamp(finite(player.balance, 0), -1, 1);

    // 5. Head bob: only grounded, rolling, enabled and with motion allowed. Phase advances with speed.
    const bobAllowed = bobEnabled && grounded && speed > 0.3;
    this.bobBlend += ((bobAllowed ? 1 : 0) - this.bobBlend) * damp(10, d);
    if (bobAllowed) {
      this.bobPhase += CAMERA.bobFrequency * (0.4 + 0.45 * Math.min(speed, 16)) * d;
      if (this.bobPhase >= TWO_PI) this.bobPhase %= TWO_PI;
    }
    const bobSpeed = smoothstep(0.6, 7.5, speed);
    const bobAmp = CAMERA.bobAmount * this.bobBlend * bobSpeed * motion;
    const bobY = Math.sin(this.bobPhase * 2) * bobAmp;
    const bobLateral = Math.sin(this.bobPhase) * bobAmp * 0.55;

    // 6. Roll: steer lean + carve lean (grounded), landing micro-tilt, grind/manual balance lean.
    const maxRoll = MAX_ROLL_BASE * motion;
    if (rollEnabled) {
      const speedFactor = smoothstep(0.6, 9, speed);
      let rawRoll = 0;
      if (grounded) {
        // steer +1 = carve right => negative roll (clockwise, lean right).
        rawRoll += -steer * CAMERA.steerRoll * speedFactor;
        rawRoll += clamp(this.smoothYawRate / 2.6, -1, 1) * CAMERA.carveLean * speedFactor;
      }
      if (balanceMode) rawRoll += balance * BALANCE_LEAN;
      if (mode !== 'bail') {
        rawRoll += clamp(balance * 0.6 + steer * 0.5, -1, 1) * landing * CAMERA.landingRoll;
      }
      const rollTarget = clamp(rawRoll * motion, -maxRoll, maxRoll);
      this.smoothedRoll += (rollTarget - this.smoothedRoll) * damp(12, d);
      this.smoothedRoll = clamp(this.smoothedRoll, -maxRoll, maxRoll);
    } else {
      this.smoothedRoll = 0;
    }

    // 7. Speed FOV: base FOV + smoothstep(speed) boost scaled by motion and reduced off ground/air.
    const fovT = smoothstep(CAMERA.fovSpeedStart, CAMERA.fovSpeedEnd, speed);
    const motionFov = 0.35 + 0.65 * motion;
    const modeFovScale =
      mode === 'ground' ? 1 : mode === 'air' ? 0.85 : mode === 'grind' ? 0.35 : mode === 'manual' ? 0.4 : 0.15;
    const speedBoost = fovT * CAMERA.fovSpeedBoost * motionFov * modeFovScale;
    const targetFov = clamp(baseFov + speedBoost, CAMERA.minFov, CAMERA.maxFov);
    this.smoothedFov += (targetFov - this.smoothedFov) * damp(6, d);
    this.smoothedFov = clamp(this.smoothedFov, CAMERA.minFov, CAMERA.maxFov);

    // 8. Desired eye position: player.position + up*eyeHeight + forward*eyeForward (+ posture/bob).
    const sinY = Math.sin(pyaw);
    const cosY = Math.cos(pyaw);
    const fx = -sinY;
    const fz = -cosY;
    const rx = cosY;
    const rz = -sinY;
    const pull = fovT * modeFovScale * SPEED_PULL * motionFov;
    const forwardOffset = CAMERA.eyeForward + pull;
    const lateralOffset = CAMERA.eyeSide + bobLateral;
    const eye = this._eye;
    eye.x = px + fx * forwardOffset + rx * lateralOffset;
    eye.y =
      py +
      CAMERA.eyeHeight -
      CAMERA.crouchLower * this.crouchSmooth -
      CAMERA.grindLower * this.grindBlend -
      landing * CAMERA.landingDip +
      bobY;
    eye.z = pz + fz * forwardOffset + rz * lateralOffset;

    // 9. Collision: sphere cast from player.position + (0, 1.15, 0) toward the desired eye.
    const physics = this.physics;
    if (physics !== null) {
      const anchor = this._anchor;
      anchor.x = px;
      anchor.y = py + COLLISION_ANCHOR_HEIGHT;
      anchor.z = pz;
      let ox = eye.x - anchor.x;
      let oy = eye.y - anchor.y;
      let oz = eye.z - anchor.z;
      const dist = Math.sqrt(ox * ox + oy * oy + oz * oz);
      if (dist > 1e-5) {
        const inv = 1 / dist;
        ox *= inv;
        oy *= inv;
        oz *= inv;
        const dir = this._dir;
        dir.x = ox;
        dir.y = oy;
        dir.z = oz;
        const hit = physics.castSphere(anchor, CAMERA.collisionRadius, dir, dist);
        if (hit !== null && Number.isFinite(hit.distance) && hit.distance < dist) {
          const allowed = Math.min(
            dist,
            Math.max(CAMERA.collisionMinDistance, hit.distance - COLLISION_SAFETY_MARGIN),
          );
          eye.x = anchor.x + dir.x * allowed;
          eye.y = anchor.y + dir.y * allowed;
          eye.z = anchor.z + dir.z * allowed;
        }
      }
    }
    // Never let the eye sink below the player's ground reference point by more than the hard floor.
    const eyeFloor = py + EYE_FLOOR_OFFSET;
    if (eye.y < eyeFloor) eye.y = eyeFloor;

    // 10. Commit target & apply.
    const t = this.target;
    t.position.x = eye.x;
    t.position.y = eye.y;
    t.position.z = eye.z;
    t.yaw = viewYaw;
    t.pitch = this.smoothPitch;
    t.roll = this.smoothedRoll;
    t.fov = this.smoothedFov;
    // Minimal micro-shake signal for VFX/audio only; the camera itself is never shaken.
    t.shake = clamp((landing * 0.55 + fovT * modeFovScale * 0.2) * motion, 0, 1);
    t.mode = 'ride';
    this.applyTarget(t);
    return t;
  }

  /** Last computed camera target (reused object; treat as read-only). */
  getTarget(): Readonly<CameraTarget> {
    return this.target;
  }

  /** Enable/disable free-look input. When disabled, `addLook` is ignored and look offsets freeze. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled === true;
  }

  /**
   * Slow cinematic title/orbit camera around `center`.
   * - First call after construction, after `snapTo`, or after any `update` snaps immediately onto the orbit
   *   (no fly-in from the origin).
   * - `speed` is angular velocity in rad/s (default 0.15 ≈ 42 s per revolution).
   * - Applies the target to `this.camera` and returns it with `mode: 'title'`.
   */
  updateOrbit(
    dt: number,
    center: Vec3,
    radius: number,
    height: number,
    speed: number = ORBIT_DEFAULT_SPEED,
  ): CameraTarget {
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, PHYSICS.maxFrameDt) : 0;
    const cx = finite(center.x, 0);
    const cy = finite(center.y, 0);
    const cz = finite(center.z, 0);
    const baseRadius = Math.max(0.5, finite(radius, CAMERA.titleOrbitRadius));
    const h = finite(height, CAMERA.titleHeight);
    const angSpeed = finite(speed, ORBIT_DEFAULT_SPEED);

    if (!this.orbitInitialized) {
      this.orbitInitialized = true;
      this.orbitAngle = ORBIT_START_ANGLE;
      this.orbitTime = 0;
    }
    this.orbitTime += d;
    this.orbitAngle = wrapAngle(this.orbitAngle + angSpeed * d);

    const t = this.orbitTime;
    const angle = this.orbitAngle;
    // Slow breathing of radius + vertical bob for a handheld, cinematic feel.
    const breathe = 1 + Math.sin(t * 0.21) * 0.04;
    const r = baseRadius * breathe;
    const px = cx + Math.cos(angle) * r;
    const pz = cz + Math.sin(angle) * r;
    const py = cy + h + Math.sin(t * 0.45) * 0.12;

    // Look slightly above the centre with a gentle lateral drift toward landmarks.
    const driftX = Math.sin(t * 0.27) * Math.min(1.2, baseRadius * 0.07);
    const driftZ = Math.cos(t * 0.21) * Math.min(0.8, baseRadius * 0.05);
    const lookX = cx + driftX;
    const lookY = cy + h * 0.42 + 0.25 + Math.sin(t * 0.31) * 0.1;
    const lookZ = cz + driftZ;

    const dx = lookX - px;
    const dy = lookY - py;
    const dz = lookZ - pz;
    const horizontal = Math.hypot(dx, dz);
    const yaw = wrapAngle(Math.atan2(-dx, -dz));
    const pitch = Math.atan2(dy, horizontal);
    const fov = clamp(ORBIT_FOV_BASE + Math.sin(t * 0.19) * ORBIT_FOV_SWING, ORBIT_FOV_MIN, ORBIT_FOV_MAX);

    const target = this.target;
    target.position.x = px;
    target.position.y = py;
    target.position.z = pz;
    target.yaw = yaw;
    target.pitch = pitch;
    target.roll = 0;
    target.fov = fov;
    target.shake = 0;
    target.mode = 'title';

    this.wasOrbit = true;
    this.applyTarget(target);
    return target;
  }

  /** Copy a target (position, YXZ orientation, FOV) onto `this.camera`. */
  applyTarget(target: CameraTarget): void {
    const cam = this.camera;
    cam.position.set(
      finite(target.position.x, 0),
      finite(target.position.y, 0),
      finite(target.position.z, 0),
    );
    cam.rotation.set(
      finite(target.pitch, 0),
      finite(target.yaw, 0),
      finite(target.roll, 0),
      'YXZ',
    );
    const fov = finite(target.fov, CAMERA.defaultFov);
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }

  /** No owned GPU/audio resources; detaches physics and disables look. Safe to call on teardown. */
  dispose(): void {
    this.physics = null;
    this.enabled = false;
  }

  private baseFov(): number {
    const s = this.settings.get();
    return clamp(finite(s.fov, CAMERA.defaultFov), CAMERA.minFov, CAMERA.maxFov);
  }
}
