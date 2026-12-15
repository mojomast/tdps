/**
 * GRIPTAPE — grind lock-on, rail physics and grind balance.
 *
 * Pure, deterministic, Three.js-free. Owned by the tech-tricks agent.
 *
 * OVERVIEW
 * --------
 * - `findEntry(pos, vel, input?)` scans every registered `GrindTarget` segment
 *   and returns the best lock-on candidate (or `null`):
 *     1. Reach: either the 3D distance from a probe at `pos + (0, 0.35, 0)` to
 *        the rail segment is <= radius, OR the horizontal distance to the rail
 *        footprint is <= radius while `pos.y` is inside the vertical window
 *        `[railY - 0.85, railY + 0.75]`.
 *        `radius = max(GRIND.detectionRadius, target.radius)`, plus
 *        `GRIND_INTENT_RADIUS_BONUS` when `input.grind` is true.
 *     2. Approach: let `d = |dot(unit(vel.xz), railUnit.xz)|` (0 = perpendicular,
 *        1 = along the rail). Accepted when `d >= 0.75` (~41.4 deg, aligned) OR
 *        `d <= 0.55` (~33.4 deg around perpendicular, crossing). The gap
 *        `0.55 < d < 0.75` rejects diagonal "scoops" around 45 deg (|cos 45| =
 *        0.707). GRIND.maxApproachAngleSin (0.72, ~46 deg) is the loose outer
 *        alignment cone; the aligned gate is tightened to 0.75 on purpose so a
 *        true 45 deg diagonal is rejected rather than treated as aligned.
 *     3. Speed: horizontal speed must be >= `GRIND.minEntrySpeed`.
 *     4. Ranking: nearest (smallest normalized reach distance) wins; ties are
 *        broken by the larger absolute velocity projection along the rail,
 *        then by target declaration order.
 * - Trick selection at entry (steer < -0.4 = left/A, steer > 0.4 = right/D):
 *     steer < -0.4  -> 'boardslide'
 *     steer >  0.4  -> 'crooked'
 *     otherwise     -> normalized `target.trickId` hint if valid, else '50-50'
 *   The controller may override `entry.trick` (e.g. 'five-0'/'nosegrind' when
 *   manual/nose-manual modifiers are held) before calling `step`; `step` copies
 *   `entry.trick` into `gs.trick` on the first step of a grind.
 *
 * BALANCE (1D inverted pendulum, semi-implicit Euler)
 * ---------------------------------------------------
 *   steer > 0 (right) pushes balance positive; positive tilt accelerates
 *   positive (gravity pushes AWAY from 0), so the player corrects by steering
 *   opposite to the sign of `gs.balance`.
 *
 *     noise   = GRIND.balanceNoise * s * (0.65 + 0.35 * wobble(t))
 *     wobble  = 0.8 * sin(2.4 t + phase) + 0.2 * sin(5.1 t + 2 phase + 0.6)
 *     accel   = balance * GRIND.balanceGravity
 *               + steer * GRIND.balanceInput
 *               + noise
 *               - balanceVel * GRIND.balanceDamping
 *     balanceVel += accel * dt        (semi-implicit: velocity first)
 *     balance    += balanceVel * dt
 *
 *   `t` is `gs.duration` (seconds since lock-on). `s` (+1/-1) and `phase` are
 *   derived deterministically from a hash of `targetId|direction`; the initial
 *   balance is `GRIND_ENTRY_KICK * s` and the initial balance velocity is 0.
 *   Because GrindState has no velocity field, the balance velocity is kept in
 *   a private `Map<targetId, number>` that is reset whenever a grind starts
 *   (`!gs.active` or `gs.duration <= 0`) and dropped when a grind exits.
 *   - Fail: |balance| >= GRIND.balanceFail (stored balance is clamped to +-fail).
 *   - Danger: clamp(|balance| / GRIND.balanceFail, 0, 1).
 *   - With zero steering the deterministic noise reliably pushes the rider past
 *     +-1 in roughly 2.9-3.3 s; sign-aware corrective steering holds forever.
 *
 * SPEED / PROGRESS / EXIT
 * -----------------------
 *   frictionBase(surface): metal 1.0, marble 1.6, concrete 2.4, wood 1.8
 *                          (kind 'coping' is always 1.0).
 *   grade       = clamp((end.y - start.y) / horizontalLength, -0.5, 0.5)
 *   slopeAccel  = grade * direction * PHYSICS.playerGravity
 *   decel       = frictionBase * GRIND.defaultFriction * frictionMul * speedScale
 *                 + slopeAccel
 *   speed       = max(0, speed - decel * dt)
 *   distance   += speed * dt
 *   duration   += dt
 *   progress   += direction * speed * dt / railLength3D
 *
 *   Exit 'bail' when |balance| >= fail, speed <= GRIND_STALL_SPEED (0.2 m/s) or
 *   duration > GRIND.maxGrindTime. Exit 'end' when progress reaches 1
 *   (direction +1) or 0 (direction -1). On any exit `gs.active` is set to false
 *   and progress is clamped to [0, 1]. `balanceDelta` is always
 *   `gs.balance_after - gs.balance_before` for this call (on the first call the
 *   "before" value is whatever `gs.balance` held prior to initialization).
 */
import type { GrindState, GrindTarget, GrindTrickId, Vec3 } from '../contracts';
import { GRIND, PHYSICS } from '../config/tuning';
import { clamp, clamp01 } from '../core/math';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface GrindEntry {
  target: GrindTarget;
  /** Closest point on the rail line (rail-top height at the player's XZ station). */
  point: Vec3;
  /** +1 = travel start -> end, -1 = travel end -> start. */
  direction: 1 | -1;
  trick: GrindTrickId;
  /** Entry speed along the rail (m/s): max(|v . railDir|, 0.7 * horizontal speed). */
  speed: number;
}

export type GrindExit = 'none' | 'end' | 'bail';

export interface GrindStepResult {
  exit: GrindExit;
  /** gs.balance after this call minus gs.balance before this call. */
  balanceDelta: number;
}

export interface GrindExitVelocity {
  velocity: Vec3;
  yaw: number;
}

export interface GrindInput {
  /** Active grind intent (F / RB held or buffered): adds GRIND_INTENT_RADIUS_BONUS to the capture radius. */
  grind?: boolean;
  /** Steering at entry: < -0.4 selects boardslide, > 0.4 selects crooked. */
  steer?: number;
  /** Reserved for controller-side modifiers; does not affect findEntry. */
  jump?: boolean;
}

// ---------------------------------------------------------------------------
// Public tuning constants (module-local; global tuning lives in config/tuning.ts)
// ---------------------------------------------------------------------------

/** Base linear deceleration (m/s^2) per rail surface. Scaled by GRIND.defaultFriction * frictionMul * speedScale. */
export const GRIND_FRICTION: Readonly<Record<GrindTarget['surface'], number>> = {
  metal: 1.0,
  marble: 1.6,
  concrete: 2.4,
  wood: 1.8,
};

/** |cos| at or above this is an "aligned" approach (within ~41.4 deg of the rail). 45 deg diagonals (0.707) are rejected. */
export const GRIND_ALIGNED_DOT_MIN = 0.75;
/** |cos| at or below this is a "crossing" approach (within ~33.4 deg of perpendicular). */
export const GRIND_CROSS_DOT_MAX = 0.55;
/** Fraction of horizontal speed kept on a pure perpendicular lock (projection is 0 there). */
export const GRIND_ENTRY_SPEED_FLOOR = 0.7;
/** Steering magnitude at entry that selects boardslide (left) / crooked (right). */
export const GRIND_TRICK_STEER_THRESHOLD = 0.4;
/** Speed (m/s) at or below which the skater stalls off the rail and bails. */
export const GRIND_STALL_SPEED = 0.2;
/** Deterministic initial balance offset at lock-on (magnitude in balance units, range -1..1). */
export const GRIND_ENTRY_KICK = 0.08;
/** Extra capture radius when input.grind is true. */
export const GRIND_INTENT_RADIUS_BONUS = 0.2;
/** Player reference Y may be this far below the rail top and still lock (horizontal reach test). */
export const GRIND_VERTICAL_WINDOW_BELOW = 0.85;
/** Player reference Y may be this far above the rail top and still lock (horizontal reach test). */
export const GRIND_VERTICAL_WINDOW_ABOVE = 0.75;
/** Probe height added to pos.y for the 3D segment distance reach test. */
export const GRIND_PROBE_HEIGHT = 0.35;

// Balance noise shape (deterministic, see file header).
const NOISE_BIAS = 0.65;
const NOISE_MIX = 0.8;
const NOISE_W1 = 2.4;
const NOISE_W2 = 5.1;
const NOISE_PHASE_OFFSET = 0.6;

const TRICK_IDS: readonly GrindTrickId[] = ['50-50', 'boardslide', 'nosegrind', 'five-0', 'crooked'];
const MAX_RAIL_GRADE = 0.5;

// ---------------------------------------------------------------------------
// Pure helpers (exported for controller / tests)
// ---------------------------------------------------------------------------

export function isGrindTrickId(value: unknown): value is GrindTrickId {
  return typeof value === 'string' && (TRICK_IDS as readonly string[]).includes(value);
}

/**
 * Normalize a free-form `GrindTarget.trickId` hint ("Boardslide", "5-0",
 * "Nose Grind", ...) to a contract `GrindTrickId`, or null if unknown.
 */
export function normalizeGrindTrickId(raw: string | null | undefined): GrindTrickId | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  switch (key) {
    case '50-50':
    case '5050':
      return '50-50';
    case 'boardslide':
    case 'board-slide':
      return 'boardslide';
    case 'nosegrind':
    case 'nose-grind':
      return 'nosegrind';
    case 'five-0':
    case '5-0':
    case 'five-o':
    case '5-o':
    case 'five0':
      return 'five-0';
    case 'crooked':
    case 'crooked-grind':
      return 'crooked';
    default:
      return null;
  }
}

/**
 * Entry trick selection. Steering wins over the target hint:
 *   steer < -0.4 -> 'boardslide'; steer > 0.4 -> 'crooked';
 *   else target.trickId hint if it maps to a GrindTrickId; else '50-50'.
 */
export function selectGrindTrick(target: GrindTarget, steer = 0): GrindTrickId {
  const s = Number.isFinite(steer) ? steer : 0;
  if (s < -GRIND_TRICK_STEER_THRESHOLD) return 'boardslide';
  if (s > GRIND_TRICK_STEER_THRESHOLD) return 'crooked';
  return normalizeGrindTrickId(target.trickId) ?? '50-50';
}

/** Base grinding friction (m/s^2) for a target. 'coping' is always 1.0. */
export function grindFrictionFor(target: GrindTarget): number {
  if (target.kind === 'coping') return 1.0;
  const base = GRIND_FRICTION[target.surface];
  return typeof base === 'number' && Number.isFinite(base) && base >= 0 ? base : 1.0;
}

/** Yaw (radians) whose forward vector `(-sin yaw, 0, -cos yaw)` matches horizontal direction (dx, dz). */
export function yawFromDirection(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface RailMetrics {
  ax: number;
  ay: number;
  az: number;
  dx: number;
  dy: number;
  dz: number;
  /** Horizontal (XZ) length. */
  hLen: number;
  /** 3D length. */
  len: number;
  /** Horizontal unit direction start -> end. */
  ux: number;
  uz: number;
}

function measureRail(target: GrindTarget | null | undefined): RailMetrics | null {
  if (!target || !target.start || !target.end) return null;
  const s = target.start;
  const e = target.end;
  if (
    !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z) ||
    !Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.z)
  ) {
    return null;
  }
  const dx = e.x - s.x;
  const dy = e.y - s.y;
  const dz = e.z - s.z;
  const len = Math.hypot(dx, dy, dz);
  const hLen = Math.hypot(dx, dz);
  // Vertical rails (no horizontal footprint) and zero-length rails are not grindable.
  if (!(len > 1e-4) || !(hLen > 1e-4)) return null;
  return { ax: s.x, ay: s.y, az: s.z, dx, dy, dz, hLen, len, ux: dx / hLen, uz: dz / hLen };
}

/** FNV-1a hash with a final avalanche; stable across runs/platforms. */
function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

interface BalanceSeed {
  sign: 1 | -1;
  phase: number;
}

function balanceSeed(targetId: string, direction: 1 | -1): BalanceSeed {
  const h = hashString(`${targetId}|${direction}`);
  return {
    sign: (h & 1) === 0 ? 1 : -1,
    phase: ((h >>> 1) / 0x80000000) * Math.PI * 2,
  };
}

// ---------------------------------------------------------------------------
// GrindSystem
// ---------------------------------------------------------------------------

export class GrindSystem {
  private targets: GrindTarget[] = [];
  /** Hidden per-grind balance velocity (GrindState has no velocity field). Keyed by target id. */
  private readonly balanceVels = new Map<string, number>();

  constructor(grinds: readonly GrindTarget[]) {
    this.setTargets(grinds);
  }

  /** Replace the set of grindable targets (world load / hot reload). Clears hidden balance state. */
  setTargets(grinds: readonly GrindTarget[]): void {
    this.targets = Array.isArray(grinds) ? grinds.slice() : [];
    this.balanceVels.clear();
  }

  /** Copy of the registered targets. */
  getTargets(): readonly GrindTarget[] {
    return this.targets.slice();
  }

  /** Drop hidden balance velocities (call on controller reset / teleport). */
  reset(): void {
    this.balanceVels.clear();
  }

  /**
   * Find the best lock-on candidate for the skater's current position/velocity.
   * pos = player ground/contact reference point; vel = player velocity (m/s).
   */
  findEntry(pos: Vec3, vel: Vec3, input?: GrindInput): GrindEntry | null {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return null;

    const vx = vel && Number.isFinite(vel.x) ? vel.x : 0;
    const vz = vel && Number.isFinite(vel.z) ? vel.z : 0;
    const speedH = Math.hypot(vx, vz);
    if (!(speedH >= GRIND.minEntrySpeed)) return null;
    const ux = vx / speedH;
    const uz = vz / speedH;

    const wantGrind = input?.grind === true;
    const entrySteer = input && Number.isFinite(input.steer) ? (input.steer as number) : 0;

    let best: GrindEntry | null = null;
    let bestProx = Infinity;
    let bestAlong = -Infinity;

    for (let i = 0; i < this.targets.length; i++) {
      const target = this.targets[i];
      const rail = measureRail(target);
      if (!rail) continue;

      const declaredRadius = Number.isFinite(target.radius) && (target.radius as number) > 0
        ? (target.radius as number)
        : GRIND.detectionRadius;
      const radius = Math.max(GRIND.detectionRadius, declaredRadius) + (wantGrind ? GRIND_INTENT_RADIUS_BONUS : 0);

      // ---- Reach test 1: horizontal distance to the rail footprint + vertical window.
      const relX = pos.x - rail.ax;
      const relZ = pos.z - rail.az;
      const tH = clamp((relX * rail.dx + relZ * rail.dz) / (rail.hLen * rail.hLen), 0, 1);
      const closestX = rail.ax + rail.dx * tH;
      const closestZ = rail.az + rail.dz * tH;
      const railY = rail.ay + rail.dy * tH;
      const hDist = Math.hypot(pos.x - closestX, pos.z - closestZ);
      const horizontalReach =
        hDist <= radius &&
        pos.y >= railY - GRIND_VERTICAL_WINDOW_BELOW &&
        pos.y <= railY + GRIND_VERTICAL_WINDOW_ABOVE;

      // ---- Reach test 2: 3D distance from probe at pos.y + 0.35 to the 3D segment.
      const probeY = pos.y + GRIND_PROBE_HEIGHT;
      const t3 = clamp(
        ((pos.x - rail.ax) * rail.dx + (probeY - rail.ay) * rail.dy + (pos.z - rail.az) * rail.dz) /
          (rail.len * rail.len),
        0,
        1,
      );
      const c3x = rail.ax + rail.dx * t3;
      const c3y = rail.ay + rail.dy * t3;
      const c3z = rail.az + rail.dz * t3;
      const d3 = Math.hypot(pos.x - c3x, probeY - c3y, pos.z - c3z);
      const probeReach = d3 <= radius;

      if (!horizontalReach && !probeReach) continue;

      // ---- Approach gate: aligned along the rail OR crossing it near-perpendicular.
      const along = ux * rail.ux + uz * rail.uz;
      const absDot = Math.abs(along);
      if (!(absDot >= GRIND_ALIGNED_DOT_MIN || absDot <= GRIND_CROSS_DOT_MAX)) continue;

      // ---- Normalized proximity for ranking (smaller = closer).
      let prox = Infinity;
      if (probeReach) prox = d3 / radius;
      if (horizontalReach) prox = Math.min(prox, hDist / radius);

      // ---- Direction and entry speed.
      const vAlong = vx * rail.ux + vz * rail.uz;
      const direction: 1 | -1 = vAlong >= 0 ? 1 : -1;
      const speedAlong = Math.max(Math.abs(vAlong), speedH * GRIND_ENTRY_SPEED_FLOOR);

      const isBetter =
        best === null ||
        prox < bestProx - 1e-9 ||
        (Math.abs(prox - bestProx) <= 1e-9 && Math.abs(vAlong) > bestAlong + 1e-9);
      if (isBetter) {
        bestProx = prox;
        bestAlong = Math.abs(vAlong);
        best = {
          target,
          point: { x: closestX, y: railY, z: closestZ },
          direction,
          trick: selectGrindTrick(target, entrySteer),
          speed: speedAlong,
        };
      }
    }

    return best;
  }

  /**
   * Advance an active grind by dt (clamped to [0, PHYSICS.maxFrameDt]), mutating gs in place.
   * The first call of a grind is detected by `!gs.active || gs.duration <= 0`: gs is then
   * initialized from `entry` (target, trick override, direction, station of entry.point,
   * speed, deterministic kick balance, zero balance velocity).
   */
  step(
    dt: number,
    gs: GrindState,
    entry: GrindEntry,
    steer: number,
    speedScale: number,
    frictionMul: number,
  ): GrindStepResult {
    const target = entry.target;
    const rail = measureRail(target);
    const stepDt = Number.isFinite(dt) ? clamp(dt, 0, PHYSICS.maxFrameDt) : 0;
    const steerIn = Number.isFinite(steer) ? clamp(steer, -1, 1) : 0;
    const scale = Number.isFinite(speedScale) ? clamp(speedScale, 0, 4) : 1;
    const fMul = Number.isFinite(frictionMul) ? clamp(frictionMul, 0, 8) : 1;
    const failAt = Number.isFinite(GRIND.balanceFail) && GRIND.balanceFail > 0 ? GRIND.balanceFail : 1;

    const prevBalance = Number.isFinite(gs.balance) ? clamp(gs.balance, -failAt, failAt) : 0;
    const starting = !gs.active || !(Number.isFinite(gs.duration) && gs.duration > 0);

    if (starting) {
      const dir: 1 | -1 = entry.direction === -1 ? -1 : 1;
      let station = dir === 1 ? 0 : 1;
      if (
        rail &&
        entry.point &&
        Number.isFinite(entry.point.x) &&
        Number.isFinite(entry.point.y) &&
        Number.isFinite(entry.point.z)
      ) {
        const t = (
          (entry.point.x - rail.ax) * rail.dx +
          (entry.point.y - rail.ay) * rail.dy +
          (entry.point.z - rail.az) * rail.dz
        ) / (rail.len * rail.len);
        station = Number.isFinite(t) ? clamp01(t) : station;
      }
      const seed = balanceSeed(target.id, dir);

      gs.active = true;
      gs.targetId = target.id;
      gs.trick = isGrindTrickId(entry.trick) ? entry.trick : '50-50';
      gs.direction = dir;
      gs.progress = station;
      gs.speed = Number.isFinite(entry.speed) ? Math.max(0, entry.speed) : 0;
      gs.balance = GRIND_ENTRY_KICK * seed.sign;
      gs.balanceDanger = clamp01(Math.abs(gs.balance) / failAt);
      gs.duration = 0;
      gs.distance = 0;
      this.balanceVels.set(target.id, 0);
    } else {
      // Sanitize caller-provided state so bad values never produce NaN.
      gs.speed = Number.isFinite(gs.speed) ? Math.max(0, gs.speed) : 0;
      gs.balance = prevBalance;
      gs.progress = Number.isFinite(gs.progress) ? clamp(gs.progress, -0.5, 1.5) : 0;
      gs.duration = Number.isFinite(gs.duration) ? Math.max(0, gs.duration) : 0;
      gs.distance = Number.isFinite(gs.distance) ? Math.max(0, gs.distance) : 0;
      gs.direction = gs.direction === -1 ? -1 : 1;
      if (typeof gs.targetId !== 'string' || gs.targetId.length === 0) gs.targetId = target.id;
      if (!isGrindTrickId(gs.trick)) gs.trick = isGrindTrickId(entry.trick) ? entry.trick : '50-50';
    }

    const key = gs.targetId || target.id;
    const seed = balanceSeed(key, gs.direction);
    const t = gs.duration;

    // ---- 1. Balance (inverted pendulum, semi-implicit Euler).
    const wobble =
      NOISE_MIX * Math.sin(NOISE_W1 * t + seed.phase) +
      (1 - NOISE_MIX) * Math.sin(NOISE_W2 * t + 2 * seed.phase + NOISE_PHASE_OFFSET);
    const noise = GRIND.balanceNoise * seed.sign * (NOISE_BIAS + (1 - NOISE_BIAS) * wobble);

    let balanceVel = this.balanceVels.get(key) ?? 0;
    if (!Number.isFinite(balanceVel)) balanceVel = 0;

    if (stepDt > 0) {
      const accel =
        gs.balance * GRIND.balanceGravity +
        steerIn * GRIND.balanceInput +
        noise -
        balanceVel * GRIND.balanceDamping;
      balanceVel += accel * stepDt;
      if (!Number.isFinite(balanceVel)) balanceVel = 0;
      const nextBalance = gs.balance + balanceVel * stepDt;
      gs.balance = Number.isFinite(nextBalance) ? clamp(nextBalance, -failAt, failAt) : 0;
    }

    // ---- 2. Speed along the rail (surface friction + slope).
    const frictionBase = grindFrictionFor(target);
    const grade = rail ? clamp(rail.dy / rail.hLen, -MAX_RAIL_GRADE, MAX_RAIL_GRADE) : 0;
    const slopeAccel = grade * gs.direction * PHYSICS.playerGravity;
    const decel = frictionBase * GRIND.defaultFriction * fMul * scale + slopeAccel;
    if (stepDt > 0) {
      const nextSpeed = gs.speed - decel * stepDt;
      gs.speed = Number.isFinite(nextSpeed) ? Math.max(0, nextSpeed) : 0;
    }

    // ---- 3. Clocks, distance and progress along the rail.
    const traveled = gs.speed * stepDt;
    gs.distance += traveled;
    gs.duration += stepDt;
    if (rail) {
      gs.progress += (gs.direction * traveled) / rail.len;
    } else {
      gs.progress = gs.direction === 1 ? 1 : 0;
    }

    // ---- 4. Exit conditions (bail takes priority over reaching the end).
    let exit: GrindExit = 'none';
    if (Math.abs(gs.balance) >= failAt) {
      exit = 'bail';
    } else if (gs.speed <= GRIND_STALL_SPEED) {
      exit = 'bail';
    } else if (gs.duration > GRIND.maxGrindTime) {
      exit = 'bail';
    } else if (!rail || (gs.direction === 1 ? gs.progress >= 1 : gs.progress <= 0)) {
      exit = 'end';
    }

    gs.balanceDanger = clamp01(Math.abs(gs.balance) / failAt);
    if (exit !== 'none') {
      gs.active = false;
      gs.progress = clamp01(gs.progress);
      this.balanceVels.delete(key);
    } else {
      this.balanceVels.set(key, balanceVel);
    }

    return { exit, balanceDelta: gs.balance - prevBalance };
  }

  /**
   * Pop exit (F / jump off the rail): direction along the rail times gs.direction,
   * speed = gs.speed * GRIND.popForwardKeep, upward velocity = GRIND.popUpSpeed,
   * yaw aligned with the travel direction along the rail.
   */
  popExit(gs: GrindState, target: GrindTarget): GrindExitVelocity {
    return this.exitVelocity(gs, target, GRIND.popForwardKeep, GRIND.popUpSpeed);
  }

  /**
   * Convenience for the natural 'end' exit: same yaw/direction as popExit,
   * speed = gs.speed * GRIND.endEjectSpeed and no upward pop (y = 0).
   */
  endExit(gs: GrindState, target: GrindTarget): GrindExitVelocity {
    return this.exitVelocity(gs, target, GRIND.endEjectSpeed, 0);
  }

  private exitVelocity(gs: GrindState, target: GrindTarget, speedKeep: number, upSpeed: number): GrindExitVelocity {
    const rail = measureRail(target);
    const up = Number.isFinite(upSpeed) ? Math.max(0, upSpeed) : 0;
    if (!rail) return { velocity: { x: 0, y: up, z: 0 }, yaw: 0 };
    const dir: 1 | -1 = gs.direction === -1 ? -1 : 1;
    const dx = rail.ux * dir;
    const dz = rail.uz * dir;
    const speed = Number.isFinite(gs.speed) ? Math.max(0, gs.speed) : 0;
    const keep = Number.isFinite(speedKeep) ? Math.max(0, speedKeep) : 0;
    const forward = speed * keep;
    const vx = dx * forward;
    const vz = dz * forward;
    return {
      // `=== 0 ? 0` normalizes negative zero so velocity components are clean +0.
      velocity: { x: vx === 0 ? 0 : vx, y: up, z: vz === 0 ? 0 : vz },
      yaw: yawFromDirection(dx, dz),
    };
  }
}
