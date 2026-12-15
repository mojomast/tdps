/**
 * GRIPTAPE — procedural active-ragdoll tumble for bails.
 *
 * ARC Raiders-style "physicality first" reaction, adapted for a deterministic
 * browser skateboard game (no neural network, no server physics): canned bail
 * poses are replaced by a lightweight angular rigid-body integrator driven by
 * the skater's actual touchdown velocity, gravity, ground contact, bounce and
 * damping. Limbs lag behind the body with damped springs, so every wipeout
 * settles differently depending on speed, carve side and fall height.
 *
 * Pure TypeScript: deterministic, allocation-free in update(), safe for any dt
 * (clamped to 0.05 s and sub-stepped). Visual-only — authoritative player
 * position/score still lives in SkateController.
 */

export interface ActiveRagdollInput {
  /** 0..1 bail blend from TrickAnimator (1 while bailing). */
  bail: number;
  /** Rider reference height above the ground (metres). */
  height: number;
  /** World velocity of the bailing rider (m/s). */
  velocity: { x: number; y: number; z: number };
  /** Rider heading yaw (radians, 0 = -Z, positive left). */
  yaw: number;
  /** +1 regular / -1 goofy-switch. */
  stance: number;
}

export interface ActiveRagdollDebug {
  active: boolean;
  pitch: number;
  roll: number;
  yaw: number;
  pitchVel: number;
  rollVel: number;
  yawVel: number;
  armFlop: number;
  legFlop: number;
  bounce: number;
  bounces: number;
}

interface Spring {
  value: number;
  vel: number;
  stiffness: number;
  damping: number;
  min: number;
  max: number;
}

function makeSpring(stiffness: number, damping: number, min: number, max: number): Spring {
  return { value: 0, vel: 0, stiffness, damping, min, max };
}

function stepSpring(s: Spring, target: number, dt: number): void {
  const accel = (target - s.value) * s.stiffness - s.vel * s.damping;
  s.vel += accel * dt;
  s.value += s.vel * dt;
  // Sub-step integration is already small (<= 1/120 s) but large render dt can
  // still overshoot; clamp both value and velocity for stability.
  if (!Number.isFinite(s.value) || !Number.isFinite(s.vel)) {
    s.value = 0;
    s.vel = 0;
  }
  if (s.value < s.min) {
    s.value = s.min;
    if (s.vel < 0) s.vel = 0;
  } else if (s.value > s.max) {
    s.value = s.max;
    if (s.vel > 0) s.vel = 0;
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function finite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

// Tumble angle bounds keep the stylised rider readable and out of the floor
// while still allowing a convincing head-over-heels spill.
const MAX_PITCH = 1.35;
const MIN_PITCH = -0.75;
const MAX_ROLL = 1.5;
const MAX_YAW = 0.85;

export class ActiveRagdoll {
  private active = false;
  private time = 0;
  private side = 1;

  private pitch = 0;
  private pitchVel = 0;
  private roll = 0;
  private rollVel = 0;
  private yaw = 0;
  private yawVel = 0;

  private prevVy = 0;
  private bounces = 0;

  private readonly armSpring = makeSpring(62, 9, 0, 1.6);
  private readonly legSpring = makeSpring(54, 8.5, 0, 1.4);
  private readonly bounceSpring = makeSpring(85, 11, -0.12, 0.32);

  private get bailBlend(): number {
    return this._bail;
  }
  private _bail = 0;

  reset(): void {
    this.active = false;
    this.time = 0;
    this.side = 1;
    this.pitch = 0;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;
    this.yaw = 0;
    this.yawVel = 0;
    this.prevVy = 0;
    this.bounces = 0;
    this.armSpring.value = 0;
    this.armSpring.vel = 0;
    this.legSpring.value = 0;
    this.legSpring.vel = 0;
    this.bounceSpring.value = 0;
    this.bounceSpring.vel = 0;
    this._bail = 0;
  }

  /**
   * Trigger the initial tumble impulse from the bail's real velocity.
   * Called automatically on the rising edge of `input.bail`.
   */
  private trigger(input: ActiveRagdollInput): void {
    const vx = finite(input.velocity.x);
    const vy = finite(input.velocity.y);
    const vz = finite(input.velocity.z);
    const yaw = finite(input.yaw);
    const speed = Math.hypot(vx, vz);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const vForward = vx * fx + vz * fz;
    const vRight = vx * rx + vz * rz;

    // Fall toward the side the rider is already drifting; otherwise bail to the
    // heel side (opposite the toe edge) deterministically from the stance.
    let side: number;
    if (Math.abs(vRight) > 0.45) side = vRight >= 0 ? 1 : -1;
    else side = finite(input.stance, 1) >= 0 ? -1 : 1;
    this.side = side;

    // Faster / steeper wipeouts rotate more; forward momentum pitches the body
    // over, lateral drift rolls it, and impact adds a little extra spin.
    const fallSpeed = Math.max(0, -vy);
    this.pitchVel = clamp(1.15 + Math.abs(vForward) * 0.3 + fallSpeed * 0.16, 1.1, 8.2);
    this.rollVel = side * clamp(2.2 + speed * 0.26 + Math.abs(vRight) * 0.35 + fallSpeed * 0.1, 2.0, 8.8);
    this.yawVel = side * clamp(0.7 + speed * 0.17 + Math.abs(vRight) * 0.2, 0.6, 3.6);
    this.armSpring.vel += clamp(2.5 + speed * 0.42, 2.5, 9.5);
    this.legSpring.vel += clamp(2.0 + speed * 0.34, 2.0, 8.0);
    this.bounceSpring.vel += clamp(speed * 0.12 + fallSpeed * 0.22, 0, 4.5);
    this.bounces = 0;
    this.time = 0;
    this.active = true;
  }

  /**
   * Advance the active-ragdoll blend. `dt` is the render delta (clamped and
   * sub-stepped internally so physics stays stable at low frame rates).
   */
  update(dt: number, input: ActiveRagdollInput): void {
    const rawBail = clamp(finite(input.bail), 0, 1);
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    const wasBail = this._bail;
    this._bail = rawBail;

    const rising = rawBail >= 0.08 && wasBail < 0.08;
    if (rising && !this.active) this.trigger(input);

    if (d <= 0) return;

    if (!this.active && rawBail <= 0.001) {
      // Recovery finished once angles and springs have eased back to neutral.
      const settled =
        Math.abs(this.pitch) < 0.001 &&
        Math.abs(this.roll) < 0.001 &&
        Math.abs(this.yaw) < 0.001 &&
        Math.abs(this.pitchVel) + Math.abs(this.rollVel) + Math.abs(this.yawVel) < 0.01 &&
        Math.abs(this.armSpring.value) + Math.abs(this.legSpring.value) + Math.abs(this.bounceSpring.value) < 0.001 &&
        Math.abs(this.armSpring.vel) + Math.abs(this.legSpring.vel) + Math.abs(this.bounceSpring.vel) < 0.01;
      if (settled) {
        this.reset();
        return;
      }
    }

    const steps = Math.max(1, Math.min(4, Math.ceil(d / (1 / 120))));
    const h = d / steps;
    const vy = finite(input.velocity.y);
    const height = finite(input.height, 0);

    for (let i = 0; i < steps; i++) {
      if (!this.active) {
        // Recovery: critically damped ease back toward the neutral riding pose.
        const k = Math.exp(-14 * h);
        this.pitch *= k;
        this.roll *= k;
        this.yaw *= k;
        this.pitchVel *= Math.exp(-16 * h);
        this.rollVel *= Math.exp(-16 * h);
        this.yawVel *= Math.exp(-16 * h);
        stepSpring(this.armSpring, 0, h);
        stepSpring(this.legSpring, 0, h);
        stepSpring(this.bounceSpring, 0, h);
        continue;
      }

      this.time += h;

      // Detect a ground bounce (vertical velocity flips positive while near the
      // floor): the ragdoll loses spin and gains a springy body bounce.
      if (height <= 0.34 && this.prevVy < -1.1 && vy > 0.25) {
        const strength = clamp(Math.abs(this.prevVy) * 0.35, 0.6, 3.2);
        this.pitchVel *= 0.58;
        this.rollVel *= 0.66;
        this.yawVel *= 0.72;
        this.bounceSpring.vel += strength;
        this.armSpring.vel += strength * 0.8;
        this.legSpring.vel += strength * 0.55;
        this.bounces += 1;
      }
      this.prevVy = vy;

      const grounded = height <= 0.26;
      // Ground contact kills spin via sliding friction; air keeps almost all of
      // it (light aerodynamic drag).
      const angDamp = grounded ? 5.2 : 0.35;
      const limbDamp = grounded ? 9.5 : 3.4;
      const damp = Math.exp(-angDamp * h);
      this.pitchVel *= damp;
      this.rollVel *= damp;
      this.yawVel *= damp;

      // Integrate tumble angles.
      this.pitch += this.pitchVel * h;
      this.roll += this.rollVel * h;
      this.yaw += this.yawVel * h;

      // Soft angle limits: bleed velocity instead of hard snapping.
      if (this.pitch > MAX_PITCH) { this.pitch = MAX_PITCH; if (this.pitchVel > 0) this.pitchVel *= -0.15; }
      if (this.pitch < MIN_PITCH) { this.pitch = MIN_PITCH; if (this.pitchVel < 0) this.pitchVel *= -0.15; }
      if (this.roll > MAX_ROLL) { this.roll = MAX_ROLL; if (this.rollVel > 0) this.rollVel *= -0.15; }
      if (this.roll < -MAX_ROLL) { this.roll = -MAX_ROLL; if (this.rollVel < 0) this.rollVel *= -0.15; }
      if (this.yaw > MAX_YAW) { this.yaw = MAX_YAW; if (this.yawVel > 0) this.yawVel *= -0.15; }
      if (this.yaw < -MAX_YAW) { this.yaw = -MAX_YAW; if (this.yawVel < 0) this.yawVel *= -0.15; }

      // Limbs fling outward with angular speed and settle via damped springs.
      const spin = (Math.abs(this.rollVel) + Math.abs(this.pitchVel)) * 0.16;
      const limbTarget = clamp(spin, 0, 1.25) * this._bail;
      const prevArm = this.armSpring.vel;
      const prevLeg = this.legSpring.vel;
      stepSpring(this.armSpring, limbTarget, h);
      stepSpring(this.legSpring, limbTarget * 0.85, h);
      // Extra air drag on the limb springs when airborne so they trail naturally.
      if (!grounded) {
        const airK = Math.exp(-limbDamp * 0.12 * h);
        this.armSpring.vel *= airK;
        this.legSpring.vel *= airK;
      }
      if (!Number.isFinite(prevArm) || !Number.isFinite(prevLeg)) {
        this.armSpring.value = 0;
        this.legSpring.value = 0;
      }
      stepSpring(this.bounceSpring, 0, h);
    }

    // When the bail blend fades out (recovered) the integrator keeps state for a
    // short ease-back instead of snapping to neutral. While the bail pose is
    // still fading the active branch runs briefly so the fall cannot be cut off.
    if (rawBail <= 0.25 && this.active && this.time > 0.15) {
      this.active = false;
      this.time = 0;
    }
  }

  /** Whether the ragdoll is still tumbling under physics. */
  get isActive(): boolean {
    return this.active;
  }

  /** Bail blend used for limb target scaling (exposed for debug/tests). */
  get blend(): number {
    return this.bailBlend;
  }

  get pitchAngle(): number { return this.pitch; }
  get rollAngle(): number { return this.roll; }
  get yawAngle(): number { return this.yaw; }
  get armFlop(): number { return this.armSpring.value; }
  get legFlop(): number { return this.legSpring.value; }
  get bounce(): number { return this.bounceSpring.value; }

  getDebug(): ActiveRagdollDebug {
    return {
      active: this.active,
      pitch: this.pitch,
      roll: this.roll,
      yaw: this.yaw,
      pitchVel: this.pitchVel,
      rollVel: this.rollVel,
      yawVel: this.yawVel,
      armFlop: this.armSpring.value,
      legFlop: this.legSpring.value,
      bounce: this.bounceSpring.value,
      bounces: this.bounces,
    };
  }
}
