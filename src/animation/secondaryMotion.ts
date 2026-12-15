/**
 * Lightweight physics-based secondary motion for procedural character rigs.
 *
 * Research basis (see docs/CHARACTER_RIGGING_RESEARCH.md):
 * - "Follow-through / overlap": soft body parts (torso, shoulders, hands) lag
 *   behind the driven pelvis/feet and overshoot when the drive stops.
 * - Damped spring-damper (Hooke's law + viscous damping), semi-implicit Euler
 *   with fixed sub-steps for stability at low frame rates.
 * - A critically damped-ish pelvis spring tracks landing impacts so the body
 *   compresses after contact instead of moving rigidly with the board.
 *
 * These integrators are deterministic, allocation-free in update() and safe for
 * large dt (clamped + subdivided).
 */

export function springAccel(value: number, velocity: number, target: number, stiffness: number, damping: number): number {
  return (target - value) * stiffness - velocity * damping;
}

/** One-dimensional damped spring. */
export class Spring1D {
  value: number;
  velocity = 0;
  stiffness: number;
  damping: number;
  min: number;
  max: number;

  constructor(stiffness = 120, damping = 16, initial = 0, min = -Infinity, max = Infinity) {
    this.stiffness = Math.max(0, stiffness);
    this.damping = Math.max(0, damping);
    this.value = Number.isFinite(initial) ? initial : 0;
    this.min = min;
    this.max = max;
  }

  reset(value = 0): void {
    this.value = Number.isFinite(value) ? value : 0;
    this.velocity = 0;
  }

  /** Add an instantaneous velocity change (m/s or rad/s depending on use). */
  impulse(dv: number): void {
    if (Number.isFinite(dv)) this.velocity += dv;
  }

  /** Advance toward `target` by `dt` seconds. Returns the new value. */
  update(dt: number, target: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.value;
    const t = Number.isFinite(target) ? target : 0;
    const clampedDt = Math.min(dt, 0.1);
    const steps = Math.max(1, Math.min(8, Math.ceil(clampedDt / (1 / 120))));
    const h = clampedDt / steps;
    let v = this.value;
    let vel = this.velocity;
    for (let i = 0; i < steps; i++) {
      const a = springAccel(v, vel, t, this.stiffness, this.damping);
      vel += a * h;
      v += vel * h;
    }
    if (v < this.min) {
      v = this.min;
      if (vel < 0) vel = 0;
    } else if (v > this.max) {
      v = this.max;
      if (vel > 0) vel = 0;
    }
    this.value = v;
    this.velocity = vel;
    return v;
  }
}

/** Three independent damped springs used for world/root-space inertial lag. */
export class InertialLag3D {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  stiffness: number;
  damping: number;
  limit: number;

  constructor(stiffness = 90, damping = 13, limit = 0.06) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.limit = limit;
  }

  reset(): void {
    this.x = this.y = this.z = 0;
    this.vx = this.vy = this.vz = 0;
  }

  update(dt: number, tx: number, ty: number, tz: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.05);
    // unclamped targets can explode during teleports / resets
    let gx = Number.isFinite(tx) ? tx : 0;
    let gy = Number.isFinite(ty) ? ty : 0;
    let gz = Number.isFinite(tz) ? tz : 0;
    const gl = Math.hypot(gx, gy, gz);
    if (gl > this.limit && gl > 1e-9) {
      const k = this.limit / gl;
      gx *= k;
      gy *= k;
      gz *= k;
    }
    const steps = Math.max(1, Math.min(4, Math.ceil(clampedDt / (1 / 120))));
    const h = clampedDt / steps;
    let x = this.x, y = this.y, z = this.z;
    let vx = this.vx, vy = this.vy, vz = this.vz;
    for (let i = 0; i < steps; i++) {
      vx += ((gx - x) * this.stiffness - vx * this.damping) * h;
      vy += ((gy - y) * this.stiffness - vy * this.damping) * h;
      vz += ((gz - z) * this.stiffness - vz * this.damping) * h;
      x += vx * h;
      y += vy * h;
      z += vz * h;
    }
    const len = Math.hypot(x, y, z);
    if (len > this.limit && len > 1e-9) {
      const k = this.limit / len;
      x *= k; y *= k; z *= k;
    }
    this.x = x; this.y = y; this.z = z;
    this.vx = vx; this.vy = vy; this.vz = vz;
  }
}

/**
 * Converts root-space acceleration into a small opposite hand/torso lag target.
 * `gain` has units of seconds² (lag metres per m/s² of acceleration).
 */
export function inertialOffset(ax: number, ay: number, az: number, gain = 0.004, max = 0.06): [number, number, number] {
  const fx = finiteClamp(-ax * gain, -max, max);
  const fy = finiteClamp(-ay * gain, -max, max);
  const fz = finiteClamp(-az * gain, -max, max);
  const len = Math.hypot(fx, fy, fz);
  if (len > max && len > 1e-9) {
    const k = max / len;
    return [fx * k, fy * k, fz * k];
  }
  return [fx, fy, fz];
}

function finiteClamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < min ? min : v > max ? max : v;
}
