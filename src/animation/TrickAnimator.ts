/**
 * GRIPTAPE â€” procedural animation state machine for the rider rig.
 *
 * Consumes read-only PlayerState / BoardState snapshots and produces a
 * normalized RigPose (weights + phases) consumed by RiderBody / BoardModel.
 * Deterministic, frame-rate independent (damped), zero per-frame allocations.
 * Owner: rig agent.
 */
import type { BoardState, PlayerState, StanceVisual } from '../contracts';
import { BOARD, MOVEMENT } from '../config/tuning';
import { clamp, clamp01, smoothstep, wrapAngle } from '../core/math';
import { approach } from './limbs';

export interface RigPose {
  /** Accumulated animation clock (seconds). */
  time: number;
  /** +1 = regular (left foot forward), -1 = goofy/switch (right foot forward). */
  stance: number;
  /** 0..1 normalized ground speed. */
  speedNorm: number;

  // --- Carving -------------------------------------------------------------
  /** -1..1 smoothed carve signal; +1 = turning/leaning left. */
  carve: number;
  /** Smoothed yaw rate (rad/s). */
  yawRate: number;

  // --- Push cycle ----------------------------------------------------------
  pushPhase: number;
  pushWeight: number;
  /** Back-foot push target in rider yaw frame (x already mirrored by stance). */
  pushFootX: number;
  pushFootY: number;
  pushFootZ: number;
  pushFootYaw: number;
  pushFootPitch: number;
  /** -0.35..1 arm counter-swing driven by the push. */
  armSwing: number;

  // --- Body loads ----------------------------------------------------------
  crouch: number;
  charge: number;
  landing: number;
  air: number;
  airTime: number;
  tuck: number;
  /** 0..1 brief leg-extension pop just after leaving the ground. */
  pop: number;

  // --- Board tricks --------------------------------------------------------
  /** 0..1 how far the feet are lifted off / unweighted from the deck. */
  feetLift: number;
  /** 0..1 flick pulse (peaks early in a flip). */
  flipPush: number;
  /** -1 = kickflip (toe-side flick), +1 = heelflip (heel-side flick). */
  flickDir: number;
  /** 0..1 shove scoop pulse. */
  shovePush: number;
  /** 0..1 shove lift envelope. */
  shoveLift: number;
  /** 0..1 grab blend. */
  grab: number;
  /** +1 = right hand grabs, -1 = left hand grabs (rider frame). */
  grabHand: number;

  // --- Grind / manual --------------------------------------------------------
  grind: number;
  manual: number;
  manualNose: number;
  sway: number;
  danger: number;

  // --- Bail ------------------------------------------------------------------
  bail: number;
  bailTime: number;

  // --- Board -----------------------------------------------------------------
  /** Accumulated wheel spin in radians. */
  wheelSpin: number;
  /** Vertical micro-bob of the deck/trucks (metres). */
  bob: number;
  /** Extra head yaw for third-person (radians). */
  headYaw: number;
}

function num(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function stanceTarget(s: StanceVisual): number {
  return s === 'regular' ? 1 : -1;
}

export class TrickAnimator {
  readonly pose: RigPose = {
    time: 0,
    stance: 1,
    speedNorm: 0,
    carve: 0,
    yawRate: 0,
    pushPhase: 0,
    pushWeight: 0,
    pushFootX: 0.185,
    pushFootY: 0.139,
    pushFootZ: -0.05,
    pushFootYaw: 0.1,
    pushFootPitch: 0,
    armSwing: 0,
    crouch: 0,
    charge: 0,
    landing: 0,
    air: 0,
    airTime: 0,
    tuck: 0,
    pop: 0,
    feetLift: 0,
    flipPush: 0,
    flickDir: -1,
    shovePush: 0,
    shoveLift: 0,
    grab: 0,
    grabHand: 1,
    grind: 0,
    manual: 0,
    manualNose: 0,
    sway: 0,
    danger: 0,
    bail: 0,
    bailTime: 0,
    wheelSpin: 0,
    bob: 0,
    headYaw: 0,
  };

  // Internal (non-pose) state.
  private initialized = false;
  private prevYaw = 0;
  private prevDistance: number | null = null;
  private wasPushing = false;
  private wasAir = false;
  private lastTrickIdRaw: string | null = null;
  private trickIdNorm = '';
  private airTimePeak = 0;
  private landPulse = 0;
  private popPulse = 0;
  private stanceSet = false;

  reset(): void {
    const p = this.pose;
    p.time = 0;
    p.stance = 1;
    p.speedNorm = 0;
    p.carve = 0;
    p.yawRate = 0;
    p.pushPhase = 0;
    p.pushWeight = 0;
    p.pushFootX = 0.185;
    p.pushFootY = 0.139;
    p.pushFootZ = -0.05;
    p.pushFootYaw = 0.1;
    p.pushFootPitch = 0;
    p.armSwing = 0;
    p.crouch = 0;
    p.charge = 0;
    p.landing = 0;
    p.air = 0;
    p.airTime = 0;
    p.tuck = 0;
    p.pop = 0;
    p.feetLift = 0;
    p.flipPush = 0;
    p.flickDir = -1;
    p.shovePush = 0;
    p.shoveLift = 0;
    p.grab = 0;
    p.grabHand = 1;
    p.grind = 0;
    p.manual = 0;
    p.manualNose = 0;
    p.sway = 0;
    p.danger = 0;
    p.bail = 0;
    p.bailTime = 0;
    p.wheelSpin = 0;
    p.bob = 0;
    p.headYaw = 0;
    this.initialized = false;
    this.prevYaw = 0;
    this.prevDistance = null;
    this.wasPushing = false;
    this.wasAir = false;
    this.lastTrickIdRaw = null;
    this.trickIdNorm = '';
    this.airTimePeak = 0;
    this.landPulse = 0;
    this.popPulse = 0;
    this.stanceSet = false;
  }

  /**
   * Advance animation and fill `pose`. `dt` should be the render delta in
   * seconds (clamped internally to 0..0.1).
   */
  update(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>): Readonly<RigPose> {
    const p = this.pose;
    let d = num(dt, 0);
    if (d < 0) d = 0;
    if (d > 0.1) d = 0.1;
    p.time += d;

    const sTarget = stanceTarget(player.stanceVisual);
    if (!this.stanceSet) {
      p.stance = sTarget;
      this.stanceSet = true;
    } else {
      p.stance = approach(p.stance, sTarget, 9, d);
      if (Math.abs(p.stance - sTarget) < 0.02) p.stance = sTarget;
    }

    const grounded = !!player.grounded;
    const mode = player.mode;
    const speed = Math.max(0, num(player.speed, 0));
    p.speedNorm = approach(p.speedNorm, clamp01(speed / 11), 6, d);

    // --- Carve / steering ---------------------------------------------------
    const yaw = num(player.yaw, 0);
    if (!this.initialized) {
      this.prevYaw = yaw;
      this.prevDistance = num(player.distance, 0);
      this.wasPushing = !!player.pushing;
      this.wasAir = mode === 'air' || (!grounded && mode !== 'bail' && mode !== 'grind' && mode !== 'manual');
      this.initialized = true;
    }
    const yawDelta = wrapAngle(yaw - this.prevYaw);
    const yawRateRaw = d > 1e-4 ? clamp(yawDelta / d, -10, 10) : 0;
    this.prevYaw = yaw;
    p.yawRate = approach(p.yawRate, yawRateRaw, 12, d);

    const vx = num(player.velocity.x, 0);
    const vz = num(player.velocity.z, 0);
    const lateral = vx * Math.cos(yaw) - vz * Math.sin(yaw);
    const speedFactor = clamp01(speed / 3);
    const groundCarve = grounded || mode === 'grind' || mode === 'manual' ? 1 : 0.28;
    const carveRaw = clamp((p.yawRate * 0.36 + lateral * 0.085) * groundCarve, -1, 1) * speedFactor;
    p.carve = approach(p.carve, carveRaw, 7.5, d);
    if (Math.abs(p.carve) < 0.0005) p.carve = 0;

    // --- Push cycle ---------------------------------------------------------
    const canPush = !!player.pushing && grounded && mode === 'ground';
    const pushing = canPush;
    if (pushing && !this.wasPushing) p.pushPhase = 0;
    this.wasPushing = pushing;
    p.pushWeight = approach(p.pushWeight, pushing ? 1 : 0, pushing ? 11 : 8, d);
    if (!pushing && p.pushWeight < 0.015) {
      p.pushWeight = 0;
      p.pushPhase = 0;
    }
    if (pushing && p.pushWeight > 0.001) {
      p.pushPhase += d / Math.max(0.1, MOVEMENT.pushInterval);
      if (p.pushPhase >= 1) p.pushPhase -= Math.floor(p.pushPhase);
    }
    this.computePushFoot(p, sTarget);

    // --- Crouch / charge ----------------------------------------------------
    const crouchRaw = clamp01(Math.max(num(player.crouch, 0), num(player.jumpCharge, 0) * 0.8));
    p.crouch = approach(p.crouch, crouchRaw, 12, d);
    p.charge = approach(p.charge, clamp01(num(player.jumpCharge, 0)), 14, d);

    // --- Air / landing ------------------------------------------------------
    const isAir = mode === 'air' || (!grounded && mode !== 'bail' && mode !== 'grind' && mode !== 'manual');
    if (isAir && !this.wasAir) {
      // Ollie/nollie pop: legs snap straight for an instant before tucking.
      this.popPulse = 1;
    }
    if (isAir) {
      this.airTimePeak = Math.max(this.airTimePeak, num(player.airTime, 0));
    } else {
      if (this.wasAir && mode !== 'bail' && mode !== 'grind') {
        // Synthetic impact pulse even if controller leaves landingCompression at 0.
        this.landPulse = Math.max(this.landPulse, 0.32 + 0.4 * clamp01(this.airTimePeak / 0.55));
      }
      this.airTimePeak = 0;
    }
    this.wasAir = isAir;

    p.air = approach(p.air, isAir ? 1 : 0, isAir ? 14 : 9, d);
    p.airTime = isAir ? num(player.airTime, 0) : 0;

    this.landPulse *= Math.exp(-5.2 * d);
    if (this.landPulse < 0.002) this.landPulse = 0;
    p.landing = clamp01(Math.max(num(player.landingCompression, 0), this.landPulse));

    this.popPulse *= Math.exp(-11 * d);
    if (this.popPulse < 0.003) this.popPulse = 0;
    p.pop = this.popPulse;

    const tuckRaw = p.air * clamp01(0.22 + num(player.airTime, 0) * 2.1) + p.grab * 0.45;
    p.tuck = approach(p.tuck, clamp01(tuckRaw - this.popPulse * 0.35), 9, d);

    // --- Flip / shove flicks --------------------------------------------------
    const airborneForTricks = isAir;
    // Normalize the trick id only when it changes (avoids per-frame string allocs).
    const rawTrickId = typeof board.activeTrickId === 'string' ? board.activeTrickId : '';
    if (rawTrickId !== this.lastTrickIdRaw) {
      this.lastTrickIdRaw = rawTrickId;
      this.trickIdNorm = rawTrickId.toLowerCase();
    }
    const trickId = this.trickIdNorm;
    const fp = clamp01(num(board.flipProgress, 0));
    const sp = clamp01(num(board.shoveProgress, 0));
    const footFlick = clamp01(num(board.footFlick, 0));

    let flipActive = airborneForTricks && fp > 0.002 && fp < 0.998;
    let flipP = fp;
    if (!flipActive && airborneForTricks && fp <= 0.002 && footFlick > 0.01 && (trickId.includes('flip') || trickId.length === 0)) {
      flipActive = true;
      flipP = footFlick;
    }
    if (trickId.includes('heelflip')) p.flickDir = 1;
    else if (trickId.includes('kickflip') || trickId.includes('flip')) p.flickDir = -1;

    const flipLiftTarget = flipActive ? Math.pow(Math.max(0, Math.sin(Math.PI * clamp01(flipP / 0.94))), 0.72) : 0;
    const flipPulse = flipActive && flipP < 0.58 ? Math.sin(Math.PI * clamp01(flipP / 0.58)) : 0;
    // footFlick is the controller's start/catch pulse; layer it on so the foot
    // visibly snaps even on the frames before progress ramps up.
    const flipPushTarget = flipActive ? Math.max(flipPulse, footFlick * 0.5) : 0;

    const shoveActive = airborneForTricks && sp > 0.002 && sp < 0.998;
    const shoveLiftTarget = shoveActive ? Math.pow(Math.max(0, Math.sin(Math.PI * clamp01(sp / 0.94))), 0.75) : 0;
    const shovePulse = shoveActive && sp < 0.62 ? Math.sin(Math.PI * clamp01(sp / 0.62)) : 0;
    const shovePushTarget = shoveActive ? Math.max(shovePulse, footFlick * 0.6) : 0;

    p.feetLift = approach(p.feetLift, Math.max(flipLiftTarget, shoveLiftTarget), 26, d);
    if (p.feetLift < 0.002) p.feetLift = 0;
    p.flipPush = approach(p.flipPush, flipPushTarget, 30, d);
    if (p.flipPush < 0.003) p.flipPush = 0;
    p.shoveLift = approach(p.shoveLift, shoveLiftTarget, 26, d);
    if (p.shoveLift < 0.002) p.shoveLift = 0;
    p.shovePush = approach(p.shovePush, shovePushTarget, 30, d);
    if (p.shovePush < 0.003) p.shovePush = 0;

    // --- Grab -----------------------------------------------------------------
    const grabTarget = clamp01(num(board.grabAmount, 0));
    p.grab = approach(p.grab, grabTarget, grabTarget > p.grab ? 16 : 10, d);
    if (p.grab < 0.004) p.grab = 0;
    const isMelon = trickId.includes('melon');
    p.grabHand = isMelon ? -sTarget : sTarget;

    // --- Grind / manual -------------------------------------------------------
    p.grind = approach(p.grind, mode === 'grind' ? 1 : 0, mode === 'grind' ? 12 : 9, d);
    if (p.grind < 0.004) p.grind = 0;
    p.manual = approach(p.manual, mode === 'manual' ? 1 : 0, mode === 'manual' ? 12 : 9, d);
    if (p.manual < 0.004) p.manual = 0;
    p.manualNose = approach(p.manualNose, player.manualKind === 'nose' ? 1 : 0, 10, d);
    const swayTarget = clamp(num(player.balance, 0), -1, 1);
    p.sway = approach(p.sway, swayTarget, 9, d);
    p.danger = approach(p.danger, clamp01(num(player.balanceDanger, 0)), 8, d);

    // --- Bail -----------------------------------------------------------------
    const bailTarget = mode === 'bail' || !!board.separated ? 1 : 0;
    p.bail = approach(p.bail, bailTarget, bailTarget > p.bail ? 9 : 7, d);
    if (p.bail < 0.004) p.bail = 0;
    if (p.bail > 0) p.bailTime += d;
    else p.bailTime = 0;

    // --- Wheel spin -----------------------------------------------------------
    const dist = num(player.distance, 0);
    const r = BOARD.wheelRadius;
    // Signed rolling speed = board velocity along the board's horizontal nose
    // direction. Falls back to the authoritative distance counter if the board
    // velocity snapshot is unavailable (tests / custom controllers).
    const q = board.quaternion;
    const qx = num(q.x, 0);
    const qy = num(q.y, 0);
    const qz = num(q.z, 0);
    const qw = num(q.w, 1);
    let fx = -2 * (qx * qz + qw * qy);
    let fz = -(1 - 2 * (qx * qx + qy * qy));
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-4) {
      fx /= fl;
      fz /= fl;
    } else {
      fx = -Math.sin(yaw);
      fz = -Math.cos(yaw);
    }
    const bv = board.velocity;
    let ds = (num(bv.x, 0) * fx + num(bv.z, 0) * fz) * d;
    if (Math.abs(ds) < 1e-7 && this.prevDistance !== null) {
      const delta = dist - this.prevDistance;
      if (Number.isFinite(delta) && Math.abs(delta) < 6) ds = delta;
    }
    this.prevDistance = dist;
    p.wheelSpin += ds / r;
    if (!Number.isFinite(p.wheelSpin)) p.wheelSpin = 0;

    // --- Board micro-bob --------------------------------------------------------
    const onBoard = board.separated ? 0 : 1;
    const rollBob = 0.0011 * Math.sin(dist * 9.5 + p.time * 3.1) * clamp01(speed / 2);
    const pushBob = 0.0015 * Math.sin(p.pushPhase * Math.PI * 2) * p.pushWeight * clamp01(Math.sin(p.pushPhase * Math.PI) * 2.5);
    p.bob = clamp((rollBob + pushBob) * onBoard, -0.004, 0.004);

    // --- Head look --------------------------------------------------------------
    p.headYaw = clamp(-p.yawRate * 0.055 - p.carve * 0.1, -0.25, 0.25);

    return p;
  }

  private computePushFoot(p: RigPose, sTarget: number): void {
    // Anchor stance direction to the target stance so the pushing side is
    // always the tail-side foot (right for regular, left for goofy/switch).
    const s = p.stance >= 0 ? 1 : -1;
    void sTarget;
    const phase = clamp01(p.pushPhase);
    if (phase < 0.6) {
      const u = phase / 0.6;
      const eased = u * 0.72 + 0.28 * (u * u * (3 - 2 * u));
      p.pushFootZ = -0.05 + (0.31 - -0.05) * eased;
      const heel = smoothstep(0.8, 1, u) * 0.5;
      p.pushFootPitch = -heel;
      p.pushFootX = s * 0.185;
      p.pushFootYaw = 0.1 * s;
      p.pushFootY = 0.139 + Math.sin(-p.pushFootPitch) * 0.08;
      p.armSwing = Math.sin(Math.PI * clamp01(u / 0.9));
    } else {
      const t = (phase - 0.6) / 0.4;
      const e = t * t * (3 - 2 * t);
      p.pushFootZ = 0.31 + (-0.05 - 0.31) * e;
      const lift = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.85) * 0.15;
      p.pushFootX = s * (0.185 + Math.sin(Math.PI * t) * 0.05);
      p.pushFootPitch = -0.5 * (1 - smoothstep(0, 0.42, t)) - 0.16 * Math.sin(Math.PI * t);
      p.pushFootYaw = 0.1 * s + Math.sin(Math.PI * t) * 0.24 * s;
      p.pushFootY = 0.139 + lift + Math.sin(-p.pushFootPitch) * 0.08;
      p.armSwing = -0.28 * Math.sin(Math.PI * t);
    }
    p.armSwing *= p.pushWeight;
  }
}
