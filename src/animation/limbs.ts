/**
 * GRIPTAPE — limb IK helpers (owner: rig agent).
 *
 * Pure, allocation-free when an `out` result is supplied. Used by the rider
 * rig to plant feet on the deck and to guide hands to balance / grab targets.
 * No Three.js dependency so the math is unit-testable in node.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface TwoBoneIKResult {
  /** Middle joint (knee / elbow) position. */
  joint: Vec3Like;
  /** Clamped end-effector position (equals target when reachable). */
  end: Vec3Like;
  /** Distance from root to the (clamped) end effector. */
  reach: number;
  /** Raw distance from root to the requested target. */
  targetDistance: number;
  /** True when the requested target was inside the reachable annulus. */
  reached: boolean;
}

export function createIKResult(): TwoBoneIKResult {
  return {
    joint: { x: 0, y: 0, z: 0 },
    end: { x: 0, y: 0, z: 0 },
    reach: 0,
    targetDistance: 0,
    reached: false,
  };
}

function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Analytic two-bone IK.
 *
 * @param root        Anchor joint (hip / shoulder) in any consistent space.
 * @param target      Desired end-effector (ankle / wrist) position.
 * @param pole        Direction hint for the middle joint (knee / elbow); only
 *                    its component perpendicular to root→target is used.
 * @param upperLength Length of the first bone (root → joint).
 * @param lowerLength Length of the second bone (joint → end).
 * @param out         Optional reusable result object (avoids allocations).
 */
export function solveTwoBoneIK(
  root: Readonly<Vec3Like>,
  target: Readonly<Vec3Like>,
  pole: Readonly<Vec3Like>,
  upperLength: number,
  lowerLength: number,
  out?: TwoBoneIKResult,
): TwoBoneIKResult {
  const res = out ?? createIKResult();
  const upper = Math.max(1e-4, finite(upperLength, 1));
  const lower = Math.max(1e-4, finite(lowerLength, 1));

  const rx = finite(root.x);
  const ry = finite(root.y);
  const rz = finite(root.z);
  const dx = finite(target.x) - rx;
  const dy = finite(target.y) - ry;
  const dz = finite(target.z) - rz;

  const rawDist = Math.hypot(dx, dy, dz);
  let nx = 0;
  let ny = -1;
  let nz = 0;
  if (rawDist > 1e-9) {
    nx = dx / rawDist;
    ny = dy / rawDist;
    nz = dz / rawDist;
  }

  const minReach = Math.abs(upper - lower) + 1e-4;
  const maxReach = upper + lower - 1e-4;
  const dist = Math.min(maxReach, Math.max(minReach, rawDist));
  const reached = rawDist >= Math.abs(upper - lower) - 1e-4 && rawDist <= upper + lower + 1e-4;

  // Law of cosines: angle at the root between root→target and root→joint.
  const cosA = Math.min(1, Math.max(-1, (upper * upper + dist * dist - lower * lower) / (2 * upper * dist)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Pole projected onto the plane perpendicular to root→target.
  const px = finite(pole.x);
  const py = finite(pole.y);
  const pz = finite(pole.z);
  const dot = px * nx + py * ny + pz * nz;
  let qx = px - nx * dot;
  let qy = py - ny * dot;
  let qz = pz - nz * dot;
  let ql = Math.hypot(qx, qy, qz);
  if (ql < 1e-6) {
    // Degenerate pole: fall back to a stable perpendicular of n.
    // cross(n, (0,1,0)) = (-nz, 0, nx)
    qx = -nz;
    qy = 0;
    qz = nx;
    ql = Math.hypot(qx, qy, qz);
    if (ql < 1e-6) {
      // n is parallel to Y: use +X as the fallback pole.
      qx = 1;
      qy = 0;
      qz = 0;
      ql = 1;
    }
  }
  qx /= ql;
  qy /= ql;
  qz /= ql;

  const along = upper * cosA;
  const out_ = upper * sinA;

  res.joint.x = rx + nx * along + qx * out_;
  res.joint.y = ry + ny * along + qy * out_;
  res.joint.z = rz + nz * along + qz * out_;
  res.end.x = rx + nx * dist;
  res.end.y = ry + ny * dist;
  res.end.z = rz + nz * dist;
  res.reach = dist;
  res.targetDistance = rawDist;
  res.reached = reached;
  return res;
}

/** Smooth 0→1 curve with zero derivative at both ends. */
export function easeInOut(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/** Sinusoidal bump: 0 at t=0 and t=1, 1 at t=0.5. */
export function bump(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.sin(Math.PI * x);
}

/** Frame-rate independent exponential approach toward a target. */
export function approach(current: number, target: number, rate: number, dt: number): number {
  if (!Number.isFinite(current)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target)) return current;
  const d = Math.max(0, dt);
  const k = 1 - Math.exp(-Math.max(0, rate) * d);
  return current + (target - current) * k;
}

/** Clamp a scalar to [min, max]. */
export function clampTo(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
