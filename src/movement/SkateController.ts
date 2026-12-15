/**
 * GRIPTAPE — authoritative skateboard + rider simulation.
 *
 * ONE controlled hybrid-arcade body. Fixed-step `step(dt, input, ctx?)` at 120 Hz.
 * Owns: push/coast/carve/brake/powerslide, slope gravity + pumping, ollie/nollie
 * charge + buffer + coyote time, air control + Q/E body spin, trick visuals driven
 * by TrickEngine, landing (impact + rotation alignment + switch), grind entry/exit
 * via GrindSystem, manuals via ManualSystem, bails with separated board + auto
 * recovery to the last safe pose, out-of-bounds reset, wall collision, events.
 *
 * Coordinate conventions (see contracts): +Y up, yaw 0 faces -Z, positive yaw
 * turns LEFT, forward = (-sin yaw, 0, -cos yaw), right = (cos yaw, 0, -sin yaw).
 * Board-local: nose -Z, tail +Z, up +Y, right +X.
 */
import type {
  ActionName,
  BailReason,
  BoardState,
  ContactState,
  EventBusLike,
  GameEvent,
  GrindState,
  GrindTarget,
  InputSnapshot,
  InterpolatedPlayer,
  ManualKind,
  ManualState,
  MovementMode,
  PhysicsQuery,
  PlayerState,
  Quat,
  SpawnPose,
  SurfaceKind,
  TrickState,
  Vec3,
} from '../contracts';
import { BOARD, GRIND, MANUAL, MOVEMENT, PHYSICS, SURFACE_DEFINITIONS, TRICKS } from '../config/tuning';
import { clamp, clamp01, damp, lerp, lerpAngle, smoothstep } from '../core/math';
import { TrickEngine } from '../tricks/TrickEngine';
import type { TrickEngineOutput } from '../tricks/TrickEngine';
import { GrindSystem } from '../grinding/GrindSystem';
import type { GrindEntry } from '../grinding/GrindSystem';
import { ManualSystem } from '../balance/ManualSystem';
import { LOCAL } from './constants';

export interface ControllerDeps {
  physics: PhysicsQuery;
  events: EventBusLike;
  /** Optional injection for tests; otherwise the controller creates its own. */
  trickEngine?: TrickEngine;
  /** Optional injection; otherwise constructed lazily and fed by setGrinds(). */
  grindSystem?: GrindSystem;
  manualSystem?: ManualSystem;
}

/** Optional partial state override for tests / deterministic harness. Documented dev helper. */
export interface ControllerDebugState {
  position?: Vec3;
  velocity?: Vec3;
  yaw?: number;
  mode?: MovementMode;
  grounded?: boolean;
  airTime?: number;
  coyoteTime?: number;
  /** Reference yaw for landing rotation checks; defaults to current yaw when entering air. */
  launchYaw?: number;
  charging?: boolean;
  chargeTime?: number;
  jumpCharge?: number;
  bailTimer?: number;
  airSpinVel?: number;
  switchStance?: boolean;
  landingCompression?: number;
  crouch?: number;
  manualBalance?: number;
  contactsSurface?: SurfaceKind;
  contactsGroundNormal?: Vec3;
  jumpBuffer?: number;
  pushCooldown?: number;
}

type ResetReason = Extract<GameEvent, { type: 'player:reset' }>['reason'];

const RESET_REASONS: ReadonlySet<string> = new Set(['marker', 'manual', 'bail', 'fall', 'menu', 'challenge']);

function mapResetReason(reason: string | undefined): ResetReason {
  if (reason && RESET_REASONS.has(reason)) return reason as ResetReason;
  return 'manual';
}

// ---------------------------------------------------------------------------
// Scratch objects (module-level, reused every step — no per-step allocation)
// ---------------------------------------------------------------------------
const S_ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
const S_DOWN: Vec3 = { x: 0, y: -1, z: 0 };
const S_DIR: Vec3 = { x: 0, y: 0, z: 0 };

const HIT_VALID = [false, false, false, false, false];
const HIT_DIST = [0, 0, 0, 0, 0];
const HIT_NX = [0, 0, 0, 0, 0];
const HIT_NY = [0, 0, 0, 0, 0];
const HIT_NZ = [0, 0, 0, 0, 0];
const HIT_SURFACE: SurfaceKind[] = ['concrete', 'concrete', 'concrete', 'concrete', 'concrete'];
const HIT_COLLIDER = ['', '', '', '', ''];

const Q0: Quat = { x: 0, y: 0, z: 0, w: 1 };
const Q1: Quat = { x: 0, y: 0, z: 0, w: 1 };
const Q2: Quat = { x: 0, y: 0, z: 0, w: 1 };
const Q3: Quat = { x: 0, y: 0, z: 0, w: 1 };

interface ProbeResult {
  found: boolean;
  groundY: number;
  distance: number;
  nx: number;
  ny: number;
  nz: number;
  surface: SurfaceKind;
  colliderId: string;
}

interface WallOut {
  x: number;
  z: number;
  hit: boolean;
  nx: number;
  ny: number;
  nz: number;
}

interface BailBoardState {
  pos: Vec3;
  vel: Vec3;
  flip: number;
  shove: number;
  roll: number;
  flipVel: number;
  shoveVel: number;
  rollVel: number;
}

interface TrickIdQueue {
  ids: string[];
}

// ---------------------------------------------------------------------------
// Small math helpers (allocation-free variants)
// ---------------------------------------------------------------------------
function setQuatYaw(out: Quat, yaw: number): void {
  const h = yaw * 0.5;
  out.x = 0;
  out.y = Math.sin(h);
  out.z = 0;
  out.w = Math.cos(h);
}

function setQuatAxisX(out: Quat, angle: number): void {
  const h = angle * 0.5;
  out.x = Math.sin(h);
  out.y = 0;
  out.z = 0;
  out.w = Math.cos(h);
}

function setQuatAxisY(out: Quat, angle: number): void {
  const h = angle * 0.5;
  out.x = 0;
  out.y = Math.sin(h);
  out.z = 0;
  out.w = Math.cos(h);
}

function setQuatAxisZ(out: Quat, angle: number): void {
  const h = angle * 0.5;
  out.x = 0;
  out.y = 0;
  out.z = Math.sin(h);
  out.w = Math.cos(h);
}

/** out = a * b (b applied first, then a). Safe if out aliases a or b. */
function qMul(out: Quat, a: Readonly<Quat>, b: Readonly<Quat>): void {
  const ax = a.x, ay = a.y, az = a.z, aw = a.w;
  const bx = b.x, by = b.y, bz = b.z, bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
}

function normalizeQuat(out: Quat, q: Readonly<Quat>): void {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (!(l > 1e-8)) {
    out.x = 0; out.y = 0; out.z = 0; out.w = 1;
    return;
  }
  out.x = q.x / l; out.y = q.y / l; out.z = q.z / l; out.w = q.w / l;
}

/** Shortest-arc quaternion rotating unit vector a onto unit vector b. */
function setQuatFromUnitVectors(out: Quat, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
  const dot = ax * bx + ay * by + az * bz;
  if (dot > 0.999999) {
    out.x = 0; out.y = 0; out.z = 0; out.w = 1;
    return;
  }
  if (dot < -0.999999) {
    // 180° about an axis orthogonal to a
    let px = 0, py = 0, pz = 0;
    if (Math.abs(ax) < 0.9) { px = 0; py = -az; pz = ay; } else { px = az; py = 0; pz = -ax; }
    const pl = Math.hypot(px, py, pz) || 1;
    out.x = px / pl; out.y = py / pl; out.z = pz / pl; out.w = 0;
    return;
  }
  // r = a × b
  const rx = ay * bz - az * by;
  const ry = az * bx - ax * bz;
  const rz = ax * by - ay * bx;
  out.x = rx; out.y = ry; out.z = rz; out.w = 1 + dot;
  normalizeQuat(out, out);
}

function slerpQuat(out: Quat, a: Readonly<Quat>, b: Readonly<Quat>, t: number): void {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    out.x = a.x + (bx - a.x) * t;
    out.y = a.y + (by - a.y) * t;
    out.z = a.z + (bz - a.z) * t;
    out.w = a.w + (bw - a.w) * t;
    normalizeQuat(out, out);
    return;
  }
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sin0 = Math.sin(theta0);
  const s0 = Math.sin((1 - t) * theta0) / sin0;
  const s1 = Math.sin(t * theta0) / sin0;
  out.x = a.x * s0 + bx * s1;
  out.y = a.y * s0 + by * s1;
  out.z = a.z * s0 + bz * s1;
  out.w = a.w * s0 + bw * s1;
  normalizeQuat(out, out);
}

function moveToward(cur: number, target: number, maxDelta: number): number {
  const d = target - cur;
  if (d > maxDelta) return cur + maxDelta;
  if (d < -maxDelta) return cur - maxDelta;
  return target;
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

// ---------------------------------------------------------------------------
// State clone helpers
// ---------------------------------------------------------------------------
function clonePlayer(src: Readonly<PlayerState>): PlayerState {
  return {
    position: { x: src.position.x, y: src.position.y, z: src.position.z },
    velocity: { x: src.velocity.x, y: src.velocity.y, z: src.velocity.z },
    yaw: src.yaw,
    forwardSpeed: src.forwardSpeed,
    speed: src.speed,
    mode: src.mode,
    grounded: src.grounded,
    groundNormal: { x: src.groundNormal.x, y: src.groundNormal.y, z: src.groundNormal.z },
    surface: src.surface,
    crouch: src.crouch,
    jumpCharge: src.jumpCharge,
    airTime: src.airTime,
    coyoteTime: src.coyoteTime,
    jumpBuffer: src.jumpBuffer,
    landingCompression: src.landingCompression,
    bailTimer: src.bailTimer,
    switchStance: src.switchStance,
    pushing: src.pushing,
    braking: src.braking,
    sliding: src.sliding,
    balance: src.balance,
    balanceDanger: src.balanceDanger,
    grindTargetId: src.grindTargetId,
    manualKind: src.manualKind,
    distance: src.distance,
    stanceVisual: src.stanceVisual,
  };
}

function copyPlayer(dst: PlayerState, src: Readonly<PlayerState>): void {
  dst.position.x = src.position.x; dst.position.y = src.position.y; dst.position.z = src.position.z;
  dst.velocity.x = src.velocity.x; dst.velocity.y = src.velocity.y; dst.velocity.z = src.velocity.z;
  dst.yaw = src.yaw;
  dst.forwardSpeed = src.forwardSpeed;
  dst.speed = src.speed;
  dst.mode = src.mode;
  dst.grounded = src.grounded;
  dst.groundNormal.x = src.groundNormal.x; dst.groundNormal.y = src.groundNormal.y; dst.groundNormal.z = src.groundNormal.z;
  dst.surface = src.surface;
  dst.crouch = src.crouch;
  dst.jumpCharge = src.jumpCharge;
  dst.airTime = src.airTime;
  dst.coyoteTime = src.coyoteTime;
  dst.jumpBuffer = src.jumpBuffer;
  dst.landingCompression = src.landingCompression;
  dst.bailTimer = src.bailTimer;
  dst.switchStance = src.switchStance;
  dst.pushing = src.pushing;
  dst.braking = src.braking;
  dst.sliding = src.sliding;
  dst.balance = src.balance;
  dst.balanceDanger = src.balanceDanger;
  dst.grindTargetId = src.grindTargetId;
  dst.manualKind = src.manualKind;
  dst.distance = src.distance;
  dst.stanceVisual = src.stanceVisual;
}

function cloneBoard(src: Readonly<BoardState>): BoardState {
  return {
    position: { x: src.position.x, y: src.position.y, z: src.position.z },
    quaternion: { x: src.quaternion.x, y: src.quaternion.y, z: src.quaternion.z, w: src.quaternion.w },
    velocity: { x: src.velocity.x, y: src.velocity.y, z: src.velocity.z },
    flipAngle: src.flipAngle,
    shoveAngle: src.shoveAngle,
    pitch: src.pitch,
    roll: src.roll,
    activeTrickId: src.activeTrickId,
    flipProgress: src.flipProgress,
    shoveProgress: src.shoveProgress,
    grabAmount: src.grabAmount,
    footFlick: src.footFlick,
    separated: src.separated,
  };
}

function copyBoard(dst: BoardState, src: Readonly<BoardState>): void {
  dst.position.x = src.position.x; dst.position.y = src.position.y; dst.position.z = src.position.z;
  dst.quaternion.x = src.quaternion.x; dst.quaternion.y = src.quaternion.y; dst.quaternion.z = src.quaternion.z; dst.quaternion.w = src.quaternion.w;
  dst.velocity.x = src.velocity.x; dst.velocity.y = src.velocity.y; dst.velocity.z = src.velocity.z;
  dst.flipAngle = src.flipAngle;
  dst.shoveAngle = src.shoveAngle;
  dst.pitch = src.pitch;
  dst.roll = src.roll;
  dst.activeTrickId = src.activeTrickId;
  dst.flipProgress = src.flipProgress;
  dst.shoveProgress = src.shoveProgress;
  dst.grabAmount = src.grabAmount;
  dst.footFlick = src.footFlick;
  dst.separated = src.separated;
}

// ---------------------------------------------------------------------------
// SkateController
// ---------------------------------------------------------------------------
export class SkateController {
  private readonly physics: PhysicsQuery;
  private readonly events: EventBusLike;
  private readonly trickEngine: TrickEngine;
  private readonly grindSystem: GrindSystem;
  private readonly manualSystem: ManualSystem;

  // Authoritative state objects (mutated internally, returned read-only).
  private readonly player: PlayerState;
  private readonly board: BoardState;
  private readonly contacts: ContactState;
  private readonly grindState: GrindState;
  private readonly manualState: ManualState;

  // Previous fixed-step snapshots for getInterpolated().
  private readonly prevPlayer: PlayerState;
  private readonly prevBoard: BoardState;

  // Spawn/safety.
  private lastSafePose: SpawnPose;
  private lastSafeTimer = 0;

  // Time/tick.
  private tick = 0;
  private time = 0;

  // Grounding.
  private readonly smoothNormal: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly lastGroundNormal: Vec3 = { x: 0, y: 1, z: 0 };
  private normalInitialized = false;
  private groundSurface: SurfaceKind = 'concrete';
  private readonly probe: ProbeResult = {
    found: false, groundY: 0, distance: 0, nx: 0, ny: 1, nz: 0, surface: 'concrete', colliderId: '',
  };
  private readonly wallOut: WallOut = { x: 0, z: 0, hit: false, nx: 0, ny: 0, nz: 0 };
  private stepWallHit = false;
  private stepWallNx = 0;
  private stepWallNz = 0;
  private readonly wallNormalObj: Vec3 = { x: 0, y: 0, z: 0 };

  // Push / slide.
  private pushCooldown = 0;
  private pushAnimTimer = 0;
  private sliding = false;
  /** Progressive steering so digital keys carve in fluid arcs. */
  private steerSmoothed = 0;
  /** OPERATION KICKFLIP Gravity Vacation multiplier (1 = normal). */
  private gravityScale = 1;
  /** Gamepad manual (THPS flick / LT) stays latched until pop, brake or bail. */
  private manualLatched = false;

  // Jump / charge / air.
  private charging = false;
  private chargeTime = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private bufferHoldTime = 0;
  private airTimeAccum = 0;
  private launchYaw = 0;
  private airSpinVel = 0;
  private airGap: number = LOCAL.airGroundGap;
  private landingLockTimer = 0;
  private landingCompression = 0;
  private ollieKick = 0;

  // Trick tracking.
  private activeTrick: TrickState | null = null;
  private trickSeq = 0;
  private readonly trickIdQueues = new Map<string, TrickIdQueue>();

  // Grind.
  private activeGrindTarget: GrindTarget | null = null;
  private activeGrindEntry: GrindEntry | null = null;
  private grindYaw = 0;
  private grindBufferTimer = 0;
  private grindLockout = 0;
  private readonly grindQuery = { grind: true, steer: 0, jump: false };

  // Manual.
  private manualReleaseTimer = 0;

  // Chain input buffers (combo flow): pre-landing manual, pre-pop flip presses.
  private manualBufferTimer = 0;
  private manualBufferKind: ManualKind = 'manual';
  private trickBufferTimer = 0;
  private readonly trickBufferActions = new Set<ActionName>();

  // Bail.
  private bailTimer = 0;
  private readonly bailBoard: BailBoardState = {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    flip: 0, shove: 0, roll: 0, flipVel: 0, shoveVel: 0, rollVel: 0,
  };

  constructor(deps: ControllerDeps) {
    this.physics = deps.physics;
    this.events = deps.events;
    this.trickEngine = deps.trickEngine ?? new TrickEngine();
    this.grindSystem = deps.grindSystem ?? new GrindSystem([]);
    this.manualSystem = deps.manualSystem ?? new ManualSystem();

    this.player = {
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
    };
    this.board = {
      position: { x: 0, y: BOARD.rideHeight, z: 0 },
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
    };
    this.contacts = {
      grounded: true,
      groundNormal: { x: 0, y: 1, z: 0 },
      surface: 'concrete',
      distance: 0,
      slopeAngle: 0,
      wallNormal: null,
    };
    this.grindState = {
      active: false,
      targetId: null,
      trick: '50-50',
      direction: 1,
      progress: 0,
      speed: 0,
      balance: 0,
      balanceDanger: 0,
      duration: 0,
      distance: 0,
    };
    this.manualState = {
      active: false,
      kind: 'none',
      balance: 0,
      balanceDanger: 0,
      duration: 0,
    };
    this.prevPlayer = clonePlayer(this.player);
    this.prevBoard = cloneBoard(this.board);
    this.lastSafePose = { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
  }

  // =========================================================================
  // Public API (per CONTRACTS.md)
  // =========================================================================

  /** Set world grind targets once at world load (or replace them). */
  setGrinds(grinds: readonly GrindTarget[]): void {
    this.grindSystem.setTargets(grinds);
  }

  /** OPERATION KICKFLIP: scales player gravity (Gravity Vacation / sandbox). */
  setGravityScale(scale: number): void {
    this.gravityScale = clamp(finiteOr(scale, 1), 0.15, 2.5);
  }

  getGravityScale(): number {
    return this.gravityScale;
  }

  reset(spawn: SpawnPose, opts?: { preserveRun?: boolean; emit?: boolean; reason?: string }): void {
    this.performReset(spawn, opts);
  }

  /** Advance authoritative simulation one fixed step. */
  step(dt: number, input: InputSnapshot, ctx?: { time?: number; tick?: number }): void {
    let stepDt = Number.isFinite(dt) && dt > 0 ? dt : PHYSICS.fixedDt;
    if (stepDt > 0.1) stepDt = 0.1;
    if (ctx?.tick !== undefined && Number.isFinite(ctx.tick)) this.tick = ctx.tick;
    else this.tick += 1;
    if (ctx?.time !== undefined && Number.isFinite(ctx.time)) this.time = ctx.time;
    else this.time += stepDt;

    // Previous snapshot for interpolation.
    copyPlayer(this.prevPlayer, this.player);
    copyBoard(this.prevBoard, this.board);

    const p = this.player;
    const startX = p.position.x;
    const startZ = p.position.z;

    // --- Prologue: global timers ------------------------------------------
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - stepDt);
    this.grindLockout = Math.max(0, this.grindLockout - stepDt);
    this.grindBufferTimer = Math.max(0, this.grindBufferTimer - stepDt);
    this.landingLockTimer = Math.max(0, this.landingLockTimer - stepDt);
    this.manualBufferTimer = Math.max(0, this.manualBufferTimer - stepDt);
    this.trickBufferTimer = Math.max(0, this.trickBufferTimer - stepDt);
    if (this.trickBufferTimer <= 0) this.trickBufferActions.clear();
    if (this.landingCompression > 0) {
      this.landingCompression *= Math.exp(-MOVEMENT.landingCompressionDecay * stepDt);
      if (this.landingCompression < 0.001) this.landingCompression = 0;
    }
    // Buffer a grind press so F can be hit slightly before reaching a rail
    // (also consumed on the ground for a THPS-style snap-on, or just after landing).
    if (p.mode !== 'grind' && input.pressed.has('grind')) {
      this.grindBufferTimer = LOCAL.grindBufferTime;
    }
    // Buffer a manual press made before touchdown (or during a grind pop) so
    // "land into manual" chains feel like THPS buffered manuals.
    if (p.mode !== 'manual' && (p.mode === 'air' || p.mode === 'grind')) {
      if (input.pressed.has('manual')) {
        this.manualBufferKind = 'manual';
        this.manualBufferTimer = LOCAL.manualBufferTime;
      } else if (input.pressed.has('noseManual')) {
        this.manualBufferKind = 'nose';
        this.manualBufferTimer = LOCAL.manualBufferTime;
      }
    }
    // Buffer flip/shove presses made while not airborne (ground, manual, grind)
    // so popping and pressing a trick together — or pressing just before pop —
    // starts the trick on the first airborne step instead of losing the edge.
    if (p.mode !== 'air' && p.mode !== 'bail') {
      let capturedTrick = false;
      if (input.pressed.has('kickflip')) { this.trickBufferActions.add('kickflip'); capturedTrick = true; }
      if (input.pressed.has('heelflip')) { this.trickBufferActions.add('heelflip'); capturedTrick = true; }
      if (input.pressed.has('shoveit')) { this.trickBufferActions.add('shoveit'); capturedTrick = true; }
      if (capturedTrick) this.trickBufferTimer = LOCAL.trickBufferTime;
    }

    // Trick engine is only driven while airborne; cancel attempts otherwise.
    if (p.mode !== 'air') {
      this.trickEngine.cancelAir();
      this.activeTrick = null;
      this.trickIdQueues.clear();
    }

    this.stepWallHit = false;

    // --- Mode dispatch ----------------------------------------------------
    switch (p.mode) {
      case 'ground':
        this.stepGround(stepDt, input);
        break;
      case 'manual':
        if (!this.manualState.active) {
          p.mode = 'ground';
          this.stepGround(stepDt, input);
        } else {
          this.stepManual(stepDt, input);
        }
        break;
      case 'air':
        this.stepAir(stepDt, input);
        break;
      case 'grind':
        this.stepGrind(stepDt, input);
        break;
      case 'bail':
        this.stepBail(stepDt, input);
        break;
      default:
        p.mode = 'ground';
        this.stepGround(stepDt, input);
        break;
    }

    // --- Distance rolled --------------------------------------------------
    const moved = Math.hypot(p.position.x - startX, p.position.z - startZ);
    if (p.mode !== 'bail' && Number.isFinite(moved) && moved < 5) p.distance += moved;

    // --- Out-of-bounds reset ----------------------------------------------
    if (
      Number.isFinite(p.position.y) &&
      (p.position.y < MOVEMENT.fallResetY || Math.hypot(p.position.x, p.position.z) > MOVEMENT.worldRadius)
    ) {
      this.performReset(this.safePoseCopy(), { emit: true, reason: 'fall', preserveRun: true });
    } else if (!Number.isFinite(p.position.x) || !Number.isFinite(p.position.y) || !Number.isFinite(p.position.z)) {
      this.performReset(this.safePoseCopy(), { emit: false, preserveRun: true });
    }

    this.finalize(stepDt);
    this.ensureFinite();
  }

  getState(): Readonly<PlayerState> {
    return this.player;
  }

  getBoard(): Readonly<BoardState> {
    return this.board;
  }

  getContacts(): Readonly<ContactState> {
    return this.contacts;
  }

  getGrindState(): Readonly<GrindState> {
    return this.grindState;
  }

  getManualState(): Readonly<ManualState> {
    return this.manualState;
  }

  getActiveTrick(): Readonly<TrickState> | null {
    return this.activeTrick;
  }

  getTrickEngine(): TrickEngine {
    return this.trickEngine;
  }

  /** Interpolated presentation snapshot between previous and current fixed state. */
  getInterpolated(alpha: number): InterpolatedPlayer {
    const a = clamp01(Number.isFinite(alpha) ? alpha : 0);
    const prevP = this.prevPlayer;
    const curP = this.player;
    const pl = clonePlayer(curP);
    pl.position.x = lerp(prevP.position.x, curP.position.x, a);
    pl.position.y = lerp(prevP.position.y, curP.position.y, a);
    pl.position.z = lerp(prevP.position.z, curP.position.z, a);
    pl.velocity.x = lerp(prevP.velocity.x, curP.velocity.x, a);
    pl.velocity.y = lerp(prevP.velocity.y, curP.velocity.y, a);
    pl.velocity.z = lerp(prevP.velocity.z, curP.velocity.z, a);
    pl.yaw = lerpAngle(prevP.yaw, curP.yaw, a);
    pl.forwardSpeed = lerp(prevP.forwardSpeed, curP.forwardSpeed, a);
    pl.speed = lerp(prevP.speed, curP.speed, a);
    pl.crouch = lerp(prevP.crouch, curP.crouch, a);
    pl.jumpCharge = lerp(prevP.jumpCharge, curP.jumpCharge, a);
    pl.airTime = lerp(prevP.airTime, curP.airTime, a);
    pl.coyoteTime = lerp(prevP.coyoteTime, curP.coyoteTime, a);
    pl.jumpBuffer = lerp(prevP.jumpBuffer, curP.jumpBuffer, a);
    pl.landingCompression = lerp(prevP.landingCompression, curP.landingCompression, a);
    pl.bailTimer = lerp(prevP.bailTimer, curP.bailTimer, a);
    pl.balance = lerp(prevP.balance, curP.balance, a);
    pl.balanceDanger = lerp(prevP.balanceDanger, curP.balanceDanger, a);
    pl.distance = lerp(prevP.distance, curP.distance, a);

    const prevB = this.prevBoard;
    const curB = this.board;
    const bd = cloneBoard(curB);
    bd.position.x = lerp(prevB.position.x, curB.position.x, a);
    bd.position.y = lerp(prevB.position.y, curB.position.y, a);
    bd.position.z = lerp(prevB.position.z, curB.position.z, a);
    slerpQuat(bd.quaternion, prevB.quaternion, curB.quaternion, a);
    bd.velocity.x = lerp(prevB.velocity.x, curB.velocity.x, a);
    bd.velocity.y = lerp(prevB.velocity.y, curB.velocity.y, a);
    bd.velocity.z = lerp(prevB.velocity.z, curB.velocity.z, a);
    bd.flipAngle = lerp(prevB.flipAngle, curB.flipAngle, a);
    bd.shoveAngle = lerp(prevB.shoveAngle, curB.shoveAngle, a);
    bd.pitch = lerp(prevB.pitch, curB.pitch, a);
    bd.roll = lerp(prevB.roll, curB.roll, a);
    bd.flipProgress = lerp(prevB.flipProgress, curB.flipProgress, a);
    bd.shoveProgress = lerp(prevB.shoveProgress, curB.shoveProgress, a);
    bd.grabAmount = lerp(prevB.grabAmount, curB.grabAmount, a);
    bd.footFlick = lerp(prevB.footFlick, curB.footFlick, a);

    return { player: pl, board: bd, alpha: a };
  }

  /** Last safe grounded pose for bail recovery (copy). */
  getLastSafePose(): SpawnPose {
    return {
      position: { x: this.lastSafePose.position.x, y: this.lastSafePose.position.y, z: this.lastSafePose.position.z },
      yaw: this.lastSafePose.yaw,
      districtId: this.lastSafePose.districtId,
      label: this.lastSafePose.label,
    };
  }

  /** Silent reposition (no events). zeroVelocity defaults to true. */
  teleport(spawn: SpawnPose, opts?: { zeroVelocity?: boolean }): void {
    const keepVel = opts?.zeroVelocity === false;
    const vx = this.player.velocity.x, vy = this.player.velocity.y, vz = this.player.velocity.z;
    this.performReset(spawn, { emit: false, preserveRun: true });
    if (keepVel) {
      this.player.velocity.x = vx; this.player.velocity.y = vy; this.player.velocity.z = vz;
      this.board.velocity.x = vx; this.board.velocity.y = vy; this.board.velocity.z = vz;
      copyPlayer(this.prevPlayer, this.player);
      copyBoard(this.prevBoard, this.board);
    }
  }

  /**
   * Dev/test helper: directly override parts of authoritative state.
   * Not used by gameplay. Keeps contacts, launch yaw and interpolation snapshots coherent.
   */
  debugSetState(partial: ControllerDebugState): void {
    const p = this.player;
    const prevMode = p.mode;
    if (partial.position) {
      p.position.x = finiteOr(partial.position.x, p.position.x);
      p.position.y = finiteOr(partial.position.y, p.position.y);
      p.position.z = finiteOr(partial.position.z, p.position.z);
    }
    if (partial.velocity) {
      p.velocity.x = finiteOr(partial.velocity.x, 0);
      p.velocity.y = finiteOr(partial.velocity.y, 0);
      p.velocity.z = finiteOr(partial.velocity.z, 0);
    }
    if (partial.yaw !== undefined && Number.isFinite(partial.yaw)) p.yaw = partial.yaw;
    if (partial.mode) p.mode = partial.mode;
    if (partial.airTime !== undefined) this.airTimeAccum = Math.max(0, finiteOr(partial.airTime, 0));
    if (partial.coyoteTime !== undefined) this.coyoteTimer = Math.max(0, finiteOr(partial.coyoteTime, 0));
    if (partial.launchYaw !== undefined) this.launchYaw = partial.launchYaw;
    else if (partial.mode === 'air' && prevMode !== 'air') this.launchYaw = p.yaw;
    if (partial.charging !== undefined) this.charging = partial.charging;
    if (partial.chargeTime !== undefined) this.chargeTime = Math.max(0, partial.chargeTime);
    if (partial.jumpCharge !== undefined) p.jumpCharge = clamp01(partial.jumpCharge);
    if (partial.bailTimer !== undefined) this.bailTimer = Math.max(0, partial.bailTimer);
    if (partial.airSpinVel !== undefined) this.airSpinVel = partial.airSpinVel;
    if (partial.switchStance !== undefined) p.switchStance = partial.switchStance;
    if (partial.landingCompression !== undefined) this.landingCompression = clamp01(partial.landingCompression);
    if (partial.crouch !== undefined) p.crouch = clamp01(partial.crouch);
    if (partial.contactsSurface) {
      this.contacts.surface = partial.contactsSurface;
      this.groundSurface = partial.contactsSurface;
      p.surface = partial.contactsSurface;
    }
    if (partial.jumpBuffer !== undefined) this.jumpBufferTimer = Math.max(0, partial.jumpBuffer);
    if (partial.pushCooldown !== undefined) this.pushCooldown = partial.pushCooldown;
    if (partial.contactsGroundNormal) {
      const n = partial.contactsGroundNormal;
      const l = Math.hypot(n.x, n.y, n.z) || 1;
      const nx = n.x / l, ny = n.y / l, nz = n.z / l;
      this.smoothNormal.x = nx; this.smoothNormal.y = ny; this.smoothNormal.z = nz;
      this.lastGroundNormal.x = nx; this.lastGroundNormal.y = ny; this.lastGroundNormal.z = nz;
      this.contacts.groundNormal.x = nx; this.contacts.groundNormal.y = ny; this.contacts.groundNormal.z = nz;
      p.groundNormal.x = nx; p.groundNormal.y = ny; p.groundNormal.z = nz;
      this.normalInitialized = true;
    }
    if (partial.manualBalance !== undefined && this.manualState.active) {
      this.manualState.balance = partial.manualBalance;
    }
    if (p.mode === 'air' || p.mode === 'bail') {
      this.contacts.grounded = false;
      p.grounded = false;
      if (p.mode === 'air') this.normalInitialized = this.contacts.groundNormal.y > 0.99 && partial.contactsGroundNormal !== undefined;
    } else if (partial.grounded !== undefined) {
      this.contacts.grounded = partial.grounded;
      p.grounded = partial.grounded;
    } else if (partial.mode === 'ground' || partial.mode === 'manual') {
      this.contacts.grounded = true;
      p.grounded = true;
    }
    if (partial.mode === 'bail') {
      const bb = this.bailBoard;
      bb.pos.x = p.position.x; bb.pos.y = p.position.y + BOARD.rideHeight; bb.pos.z = p.position.z;
      bb.vel.x = p.velocity.x; bb.vel.y = p.velocity.y; bb.vel.z = p.velocity.z;
      bb.flip = 0; bb.shove = 0; bb.roll = 0; bb.flipVel = 4; bb.shoveVel = 2; bb.rollVel = 1.5;
      if (partial.bailTimer === undefined) this.bailTimer = Math.max(this.bailTimer, MOVEMENT.bailDuration);
      this.board.separated = true;
    }
    this.finalize(0);
    copyPlayer(this.prevPlayer, this.player);
    copyBoard(this.prevBoard, this.board);
  }

  // =========================================================================
  // Emit helpers
  // =========================================================================
  private emit<K extends GameEvent['type']>(type: K, event: Omit<Extract<GameEvent, { type: K }>, 'type'>): void {
    this.events.emit(type, { ...event, type } as Extract<GameEvent, { type: K }>);
  }

  private emitTrickStarted(started: readonly TrickState[] | undefined): void {
    if (!started) return;
    for (const t of started) {
      if (!t) continue;
      const id = `${t.defId}:${++this.trickSeq}`;
      let q = this.trickIdQueues.get(t.defId);
      if (!q) { q = { ids: [] }; this.trickIdQueues.set(t.defId, q); }
      q.ids.push(id);
      this.emit('trick:started', {
        trickId: id,
        name: t.name,
        definitionId: t.defId,
        category: t.category,
      });
    }
  }

  private emitTrickCompleted(completed: readonly TrickState[] | undefined): void {
    if (!completed) return;
    for (const t of completed) {
      if (!t) continue;
      let id: string | undefined;
      const q = this.trickIdQueues.get(t.defId);
      if (q && q.ids.length > 0) id = q.ids.shift();
      if (!id) id = `${t.defId}:${++this.trickSeq}`;
      this.emit('trick:completed', {
        trickId: id,
        name: t.name,
        definitionId: t.defId,
        category: t.category,
        points: finiteOr(t.points, 0),
        quality: finiteOr(t.quality, 1),
      });
    }
  }

  private processTrickOutput(out: TrickEngineOutput | null | undefined): void {
    if (!out) {
      this.activeTrick = null;
      return;
    }
    this.emitTrickStarted(out.started);
    this.emitTrickCompleted(out.completed);
    this.activeTrick = out.active ?? null;
  }

  // =========================================================================
  // Reset / recovery plumbing
  // =========================================================================
  private safePoseCopy(): SpawnPose {
    return {
      position: { x: this.lastSafePose.position.x, y: this.lastSafePose.position.y, z: this.lastSafePose.position.z },
      yaw: this.lastSafePose.yaw,
      districtId: this.lastSafePose.districtId,
      label: this.lastSafePose.label,
    };
  }

  private performReset(spawn: SpawnPose, opts?: { preserveRun?: boolean; emit?: boolean; reason?: string }): void {
    const p = this.player;
    const b = this.board;
    const c = this.contacts;

    const sx = finiteOr(spawn.position.x, 0);
    const sy = finiteOr(spawn.position.y, 0);
    const sz = finiteOr(spawn.position.z, 0);
    const syaw = finiteOr(spawn.yaw, 0);
    const districtId = spawn.districtId ?? this.lastSafePose.districtId;
    const label = spawn.label ?? this.lastSafePose.label;

    // Probe the ground at the spawn so ramps/spawn heights settle cleanly.
    this.probeGroundAt(sx, sy, sz, syaw, LOCAL.groundProbeDown);
    let gy = sy;
    let nx = 0, ny = 1, nz = 0;
    let surface: SurfaceKind = 'concrete';
    let groundOk = false;
    if (this.probe.found) {
      const dy = this.probe.groundY - sy;
      if (dy >= -0.66 && dy <= 0.35) {
        gy = this.probe.groundY;
        nx = this.probe.nx; ny = this.probe.ny; nz = this.probe.nz;
        surface = this.probe.surface;
        groundOk = true;
      }
    }
    this.smoothNormal.x = nx; this.smoothNormal.y = ny; this.smoothNormal.z = nz;
    this.lastGroundNormal.x = nx; this.lastGroundNormal.y = ny; this.lastGroundNormal.z = nz;
    this.normalInitialized = groundOk;
    this.groundSurface = surface;

    // Player.
    p.position.x = sx; p.position.y = gy; p.position.z = sz;
    p.velocity.x = 0; p.velocity.y = 0; p.velocity.z = 0;
    p.yaw = syaw;
    p.forwardSpeed = 0;
    p.speed = 0;
    p.mode = groundOk ? 'ground' : 'air';
    p.grounded = groundOk;
    p.groundNormal.x = nx; p.groundNormal.y = ny; p.groundNormal.z = nz;
    p.surface = surface;
    p.crouch = 0;
    p.jumpCharge = 0;
    p.airTime = 0;
    p.coyoteTime = 0;
    p.jumpBuffer = 0;
    p.landingCompression = 0;
    p.bailTimer = 0;
    p.switchStance = false;
    p.pushing = false;
    p.braking = false;
    p.sliding = false;
    p.balance = 0;
    p.balanceDanger = 0;
    p.grindTargetId = null;
    p.manualKind = 'none';
    if (!opts?.preserveRun) p.distance = 0;
    p.stanceVisual = 'regular';

    // Contacts.
    c.grounded = groundOk;
    c.groundNormal.x = nx; c.groundNormal.y = ny; c.groundNormal.z = nz;
    c.surface = surface;
    c.distance = 0;
    c.slopeAngle = Math.acos(clamp(ny, -1, 1));
    c.wallNormal = null;

    // Board.
    b.position.x = sx; b.position.y = gy + BOARD.rideHeight; b.position.z = sz;
    setQuatYaw(b.quaternion, syaw);
    normalizeQuat(b.quaternion, b.quaternion);
    b.velocity.x = 0; b.velocity.y = 0; b.velocity.z = 0;
    b.flipAngle = 0; b.shoveAngle = 0; b.pitch = 0; b.roll = 0;
    b.activeTrickId = null;
    b.flipProgress = 0; b.shoveProgress = 0; b.grabAmount = 0; b.footFlick = 0;
    b.separated = false;

    // Grind / manual state objects.
    const gs = this.grindState;
    gs.active = false; gs.targetId = null; gs.trick = '50-50'; gs.direction = 1;
    gs.progress = 0; gs.speed = 0; gs.balance = 0; gs.balanceDanger = 0; gs.duration = 0; gs.distance = 0;
    this.activeGrindTarget = null;
    this.activeGrindEntry = null;
    this.grindYaw = syaw;
    const ms = this.manualState;
    ms.active = false; ms.kind = 'none'; ms.balance = 0; ms.balanceDanger = 0; ms.duration = 0;
    this.manualReleaseTimer = 0;

    // Systems.
    this.trickEngine.reset();
    this.manualSystem.reset();
    this.grindSystem.reset();
    this.trickIdQueues.clear();
    this.activeTrick = null;

    // Internals.
    this.airTimeAccum = 0;
    this.airSpinVel = 0;
    this.launchYaw = syaw;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.bufferHoldTime = 0;
    this.charging = false;
    this.chargeTime = 0;
    this.pushCooldown = 0;
    this.pushAnimTimer = 0;
    this.grindBufferTimer = 0;
    this.grindLockout = 0;
    this.landingLockTimer = 0;
    this.landingCompression = 0;
    this.sliding = false;
    this.steerSmoothed = 0;
    this.manualLatched = false;
    this.manualBufferTimer = 0;
    this.trickBufferTimer = 0;
    this.trickBufferActions.clear();
    this.bailTimer = 0;
    this.ollieKick = 0;
    this.lastSafeTimer = 0;
    this.airGap = LOCAL.airGroundGap;
    this.stepWallHit = false;
    const bb = this.bailBoard;
    bb.pos.x = sx; bb.pos.y = gy + BOARD.rideHeight; bb.pos.z = sz;
    bb.vel.x = 0; bb.vel.y = 0; bb.vel.z = 0;
    bb.flip = 0; bb.shove = 0; bb.roll = 0; bb.flipVel = 0; bb.shoveVel = 0; bb.rollVel = 0;

    // Last safe pose.
    const safe = this.lastSafePose;
    safe.position.x = sx; safe.position.y = gy; safe.position.z = sz;
    safe.yaw = syaw;
    if (districtId !== undefined) safe.districtId = districtId;
    if (label !== undefined) safe.label = label;

    // Interpolation snapshots.
    copyPlayer(this.prevPlayer, p);
    copyBoard(this.prevBoard, b);

    if (opts?.emit !== false) {
      this.emit('player:reset', { reason: mapResetReason(opts?.reason), position: { x: sx, y: gy, z: sz } });
    }
  }

  // =========================================================================
  // Ground probe + wall resolution
  // =========================================================================

  /**
   * 5-ray ground probe (center + 4 footprint corners) from refY + 0.35 downward.
   * Writes into `this.probe`. Center hit is preferred (true height under the
   * reference point); corner hits are used as a fallback (edges/ledges) and to
   * blend normals on planar-ish contacts.
   */
  private probeGroundAt(x: number, refY: number, z: number, yaw: number, maxDist: number): void {
    const oy = refY + LOCAL.groundProbeUp;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    for (let i = 0; i < 5; i++) {
      HIT_VALID[i] = false;
      let offF = 0, offR = 0;
      if (i > 0) {
        const sF = i === 1 || i === 4 ? 1 : -1;
        const sR = i === 1 || i === 2 ? 1 : -1;
        offF = sF * LOCAL.cornerLong;
        offR = sR * LOCAL.cornerSide;
      }
      S_ORIGIN.x = x + fx * offF + rx * offR;
      S_ORIGIN.y = oy;
      S_ORIGIN.z = z + fz * offF + rz * offR;
      const hit = this.physics.raycast(S_ORIGIN, S_DOWN, maxDist);
      if (!hit) continue;
      if (!Number.isFinite(hit.distance) || hit.distance < 0 || hit.distance > maxDist + 1e-4) continue;
      if (!(hit.normal.y >= LOCAL.minGroundNormalY)) continue;
      const nl = Math.hypot(hit.normal.x, hit.normal.y, hit.normal.z);
      if (!(nl > 1e-6)) continue;
      HIT_VALID[i] = true;
      HIT_DIST[i] = hit.distance;
      HIT_NX[i] = hit.normal.x / nl;
      HIT_NY[i] = hit.normal.y / nl;
      HIT_NZ[i] = hit.normal.z / nl;
      HIT_SURFACE[i] = hit.surface;
      HIT_COLLIDER[i] = hit.colliderId;
    }

    const pr = this.probe;
    let primary = -1;
    if (HIT_VALID[0]) {
      primary = 0;
    } else {
      let best = Infinity;
      for (let i = 1; i < 5; i++) {
        if (HIT_VALID[i] && HIT_DIST[i] < best) { best = HIT_DIST[i]; primary = i; }
      }
    }
    if (primary < 0) {
      pr.found = false;
      pr.groundY = refY;
      pr.distance = 0;
      pr.nx = 0; pr.ny = 1; pr.nz = 0;
      pr.colliderId = '';
      return;
    }
    const pnx = HIT_NX[primary], pny = HIT_NY[primary], pnz = HIT_NZ[primary];
    let sx = pnx, sy = pny, sz = pnz;
    if (primary === 0) {
      for (let i = 1; i < 5; i++) {
        if (!HIT_VALID[i]) continue;
        if (Math.abs(HIT_DIST[i] - HIT_DIST[0]) > 0.12) continue;
        const d = HIT_NX[i] * pnx + HIT_NY[i] * pny + HIT_NZ[i] * pnz;
        if (d < 0.88) continue;
        sx += HIT_NX[i]; sy += HIT_NY[i]; sz += HIT_NZ[i];
      }
    } else {
      for (let i = 1; i < 5; i++) {
        if (i === primary || !HIT_VALID[i]) continue;
        if (HIT_DIST[i] > HIT_DIST[primary] + LOCAL.cornerNormalWindow) continue;
        const d = HIT_NX[i] * pnx + HIT_NY[i] * pny + HIT_NZ[i] * pnz;
        if (d < 0.7) continue;
        sx += HIT_NX[i]; sy += HIT_NY[i]; sz += HIT_NZ[i];
      }
    }
    const sl = Math.hypot(sx, sy, sz);
    if (sl > 1e-6) { sx /= sl; sy /= sl; sz /= sl; } else { sx = pnx; sy = pny; sz = pnz; }
    if (sy < LOCAL.minGroundNormalY) { sx = pnx; sy = pny; sz = pnz; }
    pr.found = true;
    pr.groundY = oy - HIT_DIST[primary];
    pr.distance = HIT_DIST[primary];
    pr.nx = sx; pr.ny = sy; pr.nz = sz;
    pr.surface = HIT_SURFACE[primary];
    pr.colliderId = HIT_COLLIDER[primary];
  }

  /**
   * Sweep the body cylinder-ish (spheres at chest/head height, radius 0.26)
   * along a horizontal displacement with 3 slide iterations. Writes final XZ
   * into this.wallOut and records the first blocking wall normal.
   */
  private resolveWalls(x: number, baseY: number, z: number, dx: number, dz: number): void {
    const out = this.wallOut;
    out.x = x; out.z = z; out.hit = false; out.nx = 0; out.ny = 0; out.nz = 0;
    let remX = dx, remZ = dz;
    for (let iter = 0; iter < LOCAL.wallMaxIterations; iter++) {
      const dist = Math.hypot(remX, remZ);
      if (dist < 1e-6) { remX = 0; remZ = 0; break; }
      const dirX = remX / dist, dirZ = remZ / dist;
      let hitDist = Infinity;
      let hitNx = 0, hitNy = 0, hitNz = 0;
      let bestDist = Infinity;
      for (let h = 0; h < 2; h++) {
        const hy = baseY + (h === 0 ? LOCAL.wallLowHeight : LOCAL.wallHighHeight);
        S_ORIGIN.x = out.x; S_ORIGIN.y = hy; S_ORIGIN.z = out.z;
        S_DIR.x = dirX; S_DIR.y = 0; S_DIR.z = dirZ;
        const hit = this.physics.castSphere(S_ORIGIN, LOCAL.wallRadius, S_DIR, dist + LOCAL.wallSkin);
        if (!hit) continue;
        if (!Number.isFinite(hit.distance) || hit.distance > dist + LOCAL.wallSkin + 1e-4) continue;
        if (hit.distance < bestDist) {
          bestDist = hit.distance;
          hitDist = hit.distance;
          hitNx = hit.normal.x; hitNy = hit.normal.y; hitNz = hit.normal.z;
        }
      }
      if (hitDist === Infinity) {
        out.x += remX; out.z += remZ; remX = 0; remZ = 0;
        break;
      }
      // Walkable slopes / floors hit by the low sphere are ignored as walls.
      if (hitNy > LOCAL.wallSlopeIgnoreY) {
        out.x += remX; out.z += remZ; remX = 0; remZ = 0;
        break;
      }
      const nl = Math.hypot(hitNx, hitNz);
      if (!(nl > 1e-4)) {
        out.x += remX; out.z += remZ; remX = 0; remZ = 0;
        break;
      }
      const nx = hitNx / nl, nz = hitNz / nl;
      const dn = dirX * nx + dirZ * nz;
      if (dn >= 0) {
        // Normal does not oppose movement: ignore.
        out.x += remX; out.z += remZ; remX = 0; remZ = 0;
        break;
      }
      const allowed = Math.max(0, Math.min(dist, hitDist - LOCAL.wallSkin));
      out.x += dirX * allowed;
      out.z += dirZ * allowed;
      if (!out.hit) {
        out.hit = true; out.nx = nx; out.ny = 0; out.nz = nz;
      }
      let restX = remX - dirX * allowed;
      let restZ = remZ - dirZ * allowed;
      const rn = restX * nx + restZ * nz;
      if (rn < 0) { restX -= nx * rn; restZ -= nz * rn; }
      remX = restX * LOCAL.wallSlideKeep;
      remZ = restZ * LOCAL.wallSlideKeep;
    }
    // Drop any leftover movement after max iterations (prevents tunneling).
    if (out.hit) {
      this.stepWallHit = true;
      this.stepWallNx = out.nx;
      this.stepWallNz = out.nz;
    }
  }

  // =========================================================================
  // Ground / manual shared motion solver
  // =========================================================================
  private chargeFromTime(t: number): number {
    const span = MOVEMENT.chargeMaxTime - MOVEMENT.chargeMinTime;
    if (!(span > 1e-6)) return t >= MOVEMENT.chargeMinTime ? 1 : 0;
    return clamp01((t - MOVEMENT.chargeMinTime) / span);
  }

  /**
   * Integrates ground/manual rolling motion on the smoothed ground plane:
   * carve yaw + lateral grip + powerslide, brake, push cadence, rolling drag,
   * slope gravity, transition pump, wall sweep, 5-ray ground follow / detach.
   */
  private simulateGroundMotion(dt: number, input: InputSnapshot, allowPush: boolean, allowSlide: boolean): void {
    const p = this.player;
    const steerTarget = clamp(finiteOr(input.steer, 0), -1, 1);
    this.steerSmoothed = moveToward(this.steerSmoothed, steerTarget, LOCAL.steerResponseRate * dt);
    const steer = this.steerSmoothed;
    const usingPad = input.gamepad === true || input.gamepadActive === true;
    const n = this.smoothNormal;
    const def = SURFACE_DEFINITIONS[this.groundSurface] ?? SURFACE_DEFINITIONS.concrete;

    // Timers local to rolling motion.
    this.pushCooldown = Math.max(0, this.pushCooldown - dt);
    if (this.pushAnimTimer > 0) this.pushAnimTimer = Math.max(0, this.pushAnimTimer - dt);

    // --- 1. Project current velocity onto the ground plane -----------------
    let vx = p.velocity.x, vy = p.velocity.y, vz = p.velocity.z;
    let vn = vx * n.x + vy * n.y + vz * n.z;
    vx -= n.x * vn; vy -= n.y * vn; vz -= n.z * vn;
    let hs = Math.hypot(vx, vz);

    // --- 2. Powerslide state ----------------------------------------------
    const brakeIn = clamp(Math.max(finiteOr(input.brakeAxis, 0), input.actions.brake ? 1 : 0), 0, 1);
    const braking = brakeIn > 0.05;
    const wantSlide = allowSlide && input.actions.powerslide && !braking && hs >= MOVEMENT.powerslideMinSpeed;
    if (wantSlide && !this.sliding) {
      this.sliding = true;
      this.emit('player:slide', { surface: this.groundSurface, speed: hs });
    } else if (!wantSlide) {
      this.sliding = false;
    }
    const sliding = this.sliding;

    // --- 3. Carve / steer yaw ---------------------------------------------
    const low = smoothstep(MOVEMENT.carveMinSpeed, LOCAL.carveFullSpeed, hs);
    const high = 1 - (1 - MOVEMENT.carveHighSpeedFactor) * smoothstep(MOVEMENT.carveHighSpeedStart, MOVEMENT.carveHighSpeedEnd, hs);
    const speedFactor = low * high;
    let turnRate = MOVEMENT.carveRate * speedFactor + MOVEMENT.standstillPivotRate * (1 - low);
    if (sliding) turnRate *= MOVEMENT.powerslideCarveFactor;
    const yawDelta = -steer * turnRate * dt;
    if (yawDelta !== 0) p.yaw += yawDelta;

    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);

    // --- 4. Lateral grip (carving momentum + drift) ------------------------
    // Rolling wheels redirect momentum (centripetal force, no work) instead of
    // deleting it: remember entry speed so grip can realign the velocity vector
    // without scrubbing speed exponentially. Real speed loss comes from rolling
    // drag, powerslide friction, braking and slopes below.
    const speedBeforeGrip = Math.hypot(vx, vz);
    let vF = vx * fx + vz * fz;
    let vL = vx * rx + vz * rz;
    const gripRate = sliding
      ? Math.max(MOVEMENT.driftGrip, MOVEMENT.lateralGrip * def.carveGrip * MOVEMENT.powerslideGrip)
      : MOVEMENT.lateralGrip * def.carveGrip;
    vL *= Math.exp(-gripRate * dt);
    if (sliding) {
      // Cap the drift angle so powerslides never spin out.
      const maxLat = Math.tan(MOVEMENT.powerslideMaxSlideAngle) * Math.max(Math.abs(vF), 0.5);
      const absL = Math.abs(vL);
      if (absL > maxLat) {
        vL = Math.sign(vL) * (maxLat + (absL - maxLat) * Math.exp(-18 * dt));
      }
    }

    // Grip redirects velocity toward the new heading; keep most of the speed
    // magnitude so long carves and powerslide 360s flow instead of bogging down.
    const speedAfterGrip = Math.hypot(vF, vL);
    if (speedBeforeGrip > 0.6 && speedAfterGrip > 0.1) {
      const targetSpeed = Math.min(speedBeforeGrip * (sliding ? 0.998 : 0.9995), MOVEMENT.maxSpeed);
      const redirectBlend = sliding ? 0.96 : 0.99;
      const corrected = speedAfterGrip + (targetSpeed - speedAfterGrip) * redirectBlend;
      if (corrected > speedAfterGrip) {
        const k = corrected / speedAfterGrip;
        vF *= k;
        vL *= k;
      }
    }

    // --- 5. Brake / powerslide scrub --------------------------------------
    if (braking) {
      const dec = MOVEMENT.brakeDecel * brakeIn * dt;
      const mag = Math.hypot(vF, vL);
      if (mag <= dec) { vF = 0; vL = 0; }
      else { const s = (mag - dec) / mag; vF *= s; vL *= s; }
    } else if (sliding) {
      // Powerslides scrub speed (wheels sideways) in addition to lateral grip loss.
      const dec = MOVEMENT.powerslideDecel * dt;
      const mag = Math.hypot(vF, vL);
      if (mag <= dec) { vF = 0; vL = 0; }
      else { const s = (mag - dec) / mag; vF *= s; vL *= s; }
    }

    // Rebuild horizontal velocity from forward/lateral components.
    vx = fx * vF + rx * vL;
    vz = fz * vF + rz * vL;

    // --- 6. Push cadence + impulse / stroke accel -------------------------
    // THPS-style gamepad flow: no push button is required; the skater keeps a
    // comfortable cruise automatically while grounded and below cruise speed.
    const autoPush =
      usingPad &&
      allowPush &&
      !braking &&
      !this.sliding &&
      !this.charging &&
      vF < LOCAL.autoPushSpeed;
    const pushHeld =
      (input.actions.push || finiteOr(input.pushAxis, 0) > 0.1 || autoPush) && !braking;
    const pushActive = allowPush && pushHeld;
    if (pushActive) {
      // Tangent direction along heading on the ground plane.
      let ftx = fx - n.x * (fx * n.x + fz * n.z);
      let fty = -n.y * (fx * n.x + fz * n.z);
      let ftz = fz - n.z * (fx * n.x + fz * n.z);
      const fl = Math.hypot(ftx, fty, ftz) || 1;
      ftx /= fl; fty /= fl; ftz /= fl;
      // Continuous stroke acceleration during the push animation.
      if (this.pushAnimTimer > 0 && vF < MOVEMENT.pushMaxSpeed) {
        const room = MOVEMENT.pushMaxSpeed - vF;
        const a = Math.min(MOVEMENT.pushAccel * LOCAL.pushStrokeAccelScale * def.pushGrip * dt, room);
        vx += ftx * a; vy += fty * a; vz += ftz * a;
        vF = Math.hypot(vx, vz);
      }
      // Discrete push every pushInterval.
      if (this.pushCooldown <= 0 && vF < MOVEMENT.pushMaxSpeed) {
        const impulse = MOVEMENT.pushImpulse * def.pushGrip;
        const newF = Math.min(MOVEMENT.pushMaxSpeed, vF + impulse);
        const delta = Math.max(0, newF - vF);
        vx += ftx * delta; vy += fty * delta; vz += ftz * delta;
        this.pushCooldown = MOVEMENT.pushInterval;
        this.pushAnimTimer = MOVEMENT.pushDuration;
        hs = Math.hypot(vx, vz);
        this.emit('player:push', { speed: hs });
      }
    }

    // --- 7. Rolling resistance --------------------------------------------
    const vmag = Math.hypot(vx, vy, vz);
    if (vmag > 1e-5) {
      const dec = (MOVEMENT.rollResistance + def.rollDrag * Math.hypot(vx, vz)) * dt;
      if (dec >= vmag) { vx = 0; vy = 0; vz = 0; }
      else { const f = (vmag - dec) / vmag; vx *= f; vy *= f; vz *= f; }
    }

    // --- 8. Slope gravity (tangential, capped by slopeMax) ----------------
    const G = PHYSICS.playerGravity * this.gravityScale;
    const ny = clamp(n.y, 0, 1);
    const sinTheta = Math.sqrt(Math.max(0, 1 - ny * ny));
    let gtx = 0, gtz = 0;
    if (sinTheta >= MOVEMENT.minSlopeToAccel) {
      const k = MOVEMENT.slopeAccel * Math.min(1, MOVEMENT.slopeMax / sinTheta);
      gtx = G * ny * n.x * k;
      const gty = -G * sinTheta * sinTheta * k;
      gtz = G * ny * n.z * k;
      vx += gtx * dt;
      vy += gty * dt;
      vz += gtz * dt;
    }

    // --- 9. Transition pumping (carving downhill) -------------------------
    if (sinTheta > 0.03 && Math.abs(steer) > LOCAL.pumpMinSteer && !braking && Math.hypot(vx, vz) > 2) {
      // Only when the velocity points downhill (along the tangential gravity).
      if (gtx * vx + gtz * vz > 0) {
        const h = Math.hypot(vx, vz) || 1;
        const pump = LOCAL.pumpAccel * Math.min(1, sinTheta / 0.3) * Math.abs(steer) * dt;
        vx += (vx / h) * pump;
        vz += (vz / h) * pump;
      }
    }

    // --- 9b. Carve flow: leaning into a long arc carries speed instead of
    // bleeding it to lateral grip (capped below pushMaxSpeed so pushing still matters).
    if (allowPush && !sliding && !braking && Math.abs(steer) > 0.25) {
      const hsp = Math.hypot(vx, vz);
      if (hsp > 3 && hsp < LOCAL.carveFlowMaxSpeed) {
        const flow = LOCAL.carveFlowAccel * Math.abs(steer) * dt;
        vx += (vx / hsp) * flow;
        vz += (vz / hsp) * flow;
      }
    }

    // --- 10. Speed clamps + low speed stop --------------------------------
    hs = Math.hypot(vx, vz);
    if (hs > MOVEMENT.maxSpeed) {
      const s = MOVEMENT.maxSpeed / hs;
      vx *= s; vz *= s;
      hs = MOVEMENT.maxSpeed;
    }
    if (!pushActive && !braking && sinTheta < 0.01 && hs < LOCAL.stopSpeedEpsilon) {
      vx = 0; vz = 0;
      vy = 0;
    }

    // --- 11. Wall sweep + ground follow -----------------------------------
    const prevX = p.position.x, prevY = p.position.y, prevZ = p.position.z;
    this.resolveWalls(prevX, prevY, prevZ, vx * dt, vz * dt);
    const wall = this.wallOut;
    if (wall.hit) {
      const vn2 = vx * wall.nx + vz * wall.nz;
      if (vn2 < 0) { vx -= wall.nx * vn2; vz -= wall.nz * vn2; }
      vx *= LOCAL.wallSlideKeep; vz *= LOCAL.wallSlideKeep;
    }

    this.probeGroundAt(wall.x, prevY, wall.z, p.yaw, LOCAL.groundProbeDown);
    const pr = this.probe;
    const deltaY = pr.found ? pr.groundY - prevY : -999;

    p.pushing = pushActive && this.pushAnimTimer > 0 && !braking;
    p.braking = braking;
    p.sliding = sliding;

    if (pr.found && deltaY <= LOCAL.maxStepUp && deltaY >= -LOCAL.snapDown) {
      // Stay attached.
      if (deltaY > 0.02) {
        // Distinguish a true step-up (curb) from simply riding uphill: predict the
        // ground height change along the current slope plane. Only abrupt extra
        // rise (a lip/curb) damps speed; smooth slopes keep their momentum.
        const prevNy = Math.max(0.2, n.y);
        const predicted = -(n.x * (wall.x - prevX) + n.z * (wall.z - prevZ)) / prevNy;
        if (deltaY - predicted > LOCAL.stepUpAbruptRise) {
          vx *= LOCAL.stepUpSpeedKeep;
          vz *= LOCAL.stepUpSpeedKeep;
        }
      }
      p.position.x = wall.x;
      p.position.y = pr.groundY;
      p.position.z = wall.z;

      // Smooth ground normal; snap on sharp transitions.
      const dot = this.smoothNormal.x * pr.nx + this.smoothNormal.y * pr.ny + this.smoothNormal.z * pr.nz;
      if (!this.normalInitialized || dot < LOCAL.normalSnapDot) {
        this.smoothNormal.x = pr.nx; this.smoothNormal.y = pr.ny; this.smoothNormal.z = pr.nz;
      } else {
        const k = damp(LOCAL.groundNormalRate, dt);
        let bx = this.smoothNormal.x + (pr.nx - this.smoothNormal.x) * k;
        let by = this.smoothNormal.y + (pr.ny - this.smoothNormal.y) * k;
        let bz = this.smoothNormal.z + (pr.nz - this.smoothNormal.z) * k;
        const bl = Math.hypot(bx, by, bz) || 1;
        this.smoothNormal.x = bx / bl; this.smoothNormal.y = by / bl; this.smoothNormal.z = bz / bl;
      }
      this.normalInitialized = true;
      this.groundSurface = pr.surface;
      this.lastGroundNormal.x = this.smoothNormal.x;
      this.lastGroundNormal.y = this.smoothNormal.y;
      this.lastGroundNormal.z = this.smoothNormal.z;

      // Re-project velocity onto the (smoothed) ground plane.
      const nsn = this.smoothNormal;
      const vn3 = vx * nsn.x + vy * nsn.y + vz * nsn.z;
      vx -= nsn.x * vn3; vy -= nsn.y * vn3; vz -= nsn.z * vn3;
      p.velocity.x = vx; p.velocity.y = vy; p.velocity.z = vz;

      const c = this.contacts;
      c.grounded = true;
      c.groundNormal.x = nsn.x; c.groundNormal.y = nsn.y; c.groundNormal.z = nsn.z;
      c.surface = pr.surface;
      c.distance = 0;
      c.slopeAngle = Math.acos(clamp(nsn.y, -1, 1));
    } else {
      // Left the ground: detach into the air with current tangent velocity.
      p.position.x = wall.x;
      p.position.y = prevY + vy * dt;
      p.position.z = wall.z;
      p.velocity.x = vx; p.velocity.y = vy; p.velocity.z = vz;
      const c = this.contacts;
      c.grounded = false;
      c.distance = LOCAL.airGroundGap;
      if (pr.found && pr.groundY <= p.position.y) c.distance = p.position.y - pr.groundY;
      this.lastGroundNormal.x = this.smoothNormal.x;
      this.lastGroundNormal.y = this.smoothNormal.y;
      this.lastGroundNormal.z = this.smoothNormal.z;
      c.groundNormal.x = this.smoothNormal.x; c.groundNormal.y = this.smoothNormal.y; c.groundNormal.z = this.smoothNormal.z;
      p.mode = 'air';
      p.grounded = false;
      this.airTimeAccum = 0;
      this.coyoteTimer = MOVEMENT.coyoteTime;
      this.launchYaw = p.yaw;
      this.airSpinVel = 0;
      this.normalInitialized = false;
      this.airGap = c.distance;
      this.pushAnimTimer = 0;
      p.pushing = false;
      this.sliding = false;
      p.sliding = false;
      this.activeTrick = null;
    }
  }

  // =========================================================================
  // Ground mode
  // =========================================================================
  private stepGround(dt: number, input: InputSnapshot): void {
    const p = this.player;
    const jumpHeld = input.actions.jump;
    const steerIn = clamp(finiteOr(input.steer, 0), -1, 1);

    // --- Jump charge / release --------------------------------------------
    if (!this.charging && input.pressed.has('jump')) {
      this.charging = true;
      this.chargeTime = 0;
      this.jumpBufferTimer = 0;
    }
    if (this.charging) {
      const releasedNow = !jumpHeld || input.released.has('jump');
      if (!releasedNow) {
        this.chargeTime = Math.min(MOVEMENT.chargeMaxTime, this.chargeTime + dt);
      } else {
        const charge = this.chargeFromTime(this.chargeTime);
        this.charging = false;
        this.chargeTime = 0;
        this.executeOllie(charge, input);
        return;
      }
    }

    // --- Rolling motion ----------------------------------------------------
    this.simulateGroundMotion(dt, input, true, true);

    if (p.mode !== 'ground') {
      // Detached from an edge; charging survives during coyote time (handled in air).
      return;
    }
    if (!this.contacts.grounded) return;

    // --- Stance switch -----------------------------------------------------
    if (input.pressed.has('switchStance')) {
      p.switchStance = !p.switchStance;
    }

    // --- THPS-style ground grind snap (buffered F press) -------------------
    // Pressing F while rolling near a low rail/ledge locks on without requiring
    // an ollie first; the same buffer catches a press made just before landing.
    if (!this.charging && this.grindBufferTimer > 0 && this.grindLockout <= 0) {
      this.grindQuery.steer = steerIn;
      this.grindQuery.jump = jumpHeld;
      const entry = this.grindSystem.findEntry(p.position, p.velocity, this.grindQuery);
      if (entry) {
        this.applyGrindModifiers(entry, steerIn, input);
        this.enterGrind(entry);
        return;
      }
    }

    // --- Manual entry ------------------------------------------------------
    if (!this.charging) {
      this.tryEnterManual(input);
    }
  }

  // =========================================================================
  // Air mode
  // =========================================================================
  private stepAir(dt: number, input: InputSnapshot): void {
    const p = this.player;
    const steer = clamp(finiteOr(input.steer, 0), -1, 1);

    this.airTimeAccum += dt;
    this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    // --- Jump press / coyote charge / buffer -------------------------------
    const jumpHeld = input.actions.jump;
    if (input.pressed.has('jump')) {
      this.jumpBufferTimer = MOVEMENT.jumpBuffer;
      this.bufferHoldTime = 0;
      if (this.coyoteTimer > 0 && !this.charging) {
        this.charging = true;
        this.chargeTime = 0;
      }
    }
    if (this.charging) {
      if (this.coyoteTimer > 0) {
        const releasedNow = !jumpHeld || input.released.has('jump');
        if (!releasedNow) {
          this.chargeTime = Math.min(MOVEMENT.chargeMaxTime, this.chargeTime + dt);
        } else {
          const charge = this.chargeFromTime(this.chargeTime);
          this.charging = false;
          this.chargeTime = 0;
          this.executeOllie(charge, input);
          return;
        }
      } else {
        // Coyote window expired while holding: cancel charge, buffer may still live briefly.
        this.charging = false;
        this.chargeTime = 0;
      }
    }
    if (this.jumpBufferTimer > 0 && jumpHeld) {
      this.bufferHoldTime = Math.min(MOVEMENT.chargeMaxTime + 0.25, this.bufferHoldTime + dt);
    }

    // --- Q/E body spin + A/D air steer ------------------------------------
    const spinIn = (input.actions.rotateLeft ? 1 : 0) - (input.actions.rotateRight ? 1 : 0);
    if (spinIn !== 0) {
      const target = spinIn * MOVEMENT.airMaxSpin;
      this.airSpinVel = moveToward(this.airSpinVel, target, MOVEMENT.airSpinAccel * LOCAL.airSpinAccelBoost * dt);
    } else {
      this.airSpinVel *= Math.exp(-MOVEMENT.airSpinDamping * LOCAL.airSpinDampBoost * dt);
      if (Math.abs(this.airSpinVel) < 0.01) this.airSpinVel = 0;
    }
    const airSteerRate = MOVEMENT.airSteerSpinFactor * MOVEMENT.airControl * LOCAL.airSteerCombine;
    const yawDelta = this.airSpinVel * dt - steer * airSteerRate * dt;
    p.yaw += yawDelta;

    // --- Gravity + drag -----------------------------------------------------
    let vx = p.velocity.x, vy = p.velocity.y, vz = p.velocity.z;
    const effGravity = PHYSICS.playerGravity * this.gravityScale;
    vy -= effGravity * dt;
    const dragF = Math.max(0, 1 - MOVEMENT.airDrag * dt);
    vx *= dragF; vy *= dragF; vz *= dragF;
    let hs = Math.hypot(vx, vz);
    if (hs > MOVEMENT.airMaxSpeed) {
      const s = MOVEMENT.airMaxSpeed / hs;
      vx *= s; vz *= s;
      hs = MOVEMENT.airMaxSpeed;
    }
    p.velocity.x = vx; p.velocity.y = vy; p.velocity.z = vz;

    // --- Buffered trick input (same-tick pop + flip, manual/grind pop chains) --
    let trickInput = input;
    if (this.trickBufferActions.size > 0) {
      const pressed = new Set(input.pressed);
      for (const action of this.trickBufferActions) pressed.add(action);
      trickInput = { ...input, pressed };
      this.trickBufferActions.clear();
      this.trickBufferTimer = 0;
    }

    // Rough remaining airtime for queued follow-up flips (only start a queued
    // flip if it can at least reach the late-catch threshold before touchdown).
    let timeToLand: number | undefined;
    const gapGuess = this.airGap;
    if (Number.isFinite(gapGuess) && gapGuess > 0 && gapGuess < 25) {
      const grav = effGravity;
      timeToLand = (Math.max(0, vy) + Math.sqrt(Math.max(0, vy * vy + 2 * grav * gapGuess))) / grav;
    }

    // --- Trick engine (every air step) -------------------------------------
    const trickOut = this.trickEngine.step(dt, {
      tick: this.tick,
      airTime: this.airTimeAccum,
      speed: hs,
      steer,
      yawDelta,
      grabbing: input.actions.grab,
      input: trickInput,
      airborne: true,
      timeToLand,
    });
    this.processTrickOutput(trickOut);

    // --- Horizontal sweep + landing probe ----------------------------------
    const px = p.position.x, py = p.position.y, pz = p.position.z;
    let nx = px + vx * dt;
    let nz = pz + vz * dt;
    const ny = py + vy * dt;
    this.resolveWalls(px, ny, pz, nx - px, nz - pz);
    const wall = this.wallOut;
    nx = wall.x; nz = wall.z;
    if (wall.hit) {
      const vn = vx * wall.nx + vz * wall.nz;
      if (vn < 0) { vx -= wall.nx * vn; vz -= wall.nz * vn; }
      vx *= LOCAL.wallSlideKeep; vz *= LOCAL.wallSlideKeep;
    }
    p.velocity.x = vx; p.velocity.z = vz;

    let probed = false;
    if (vy <= 0.05 && this.landingLockTimer <= 0) {
      const travelDown = Math.max(0, py - ny);
      this.probeGroundAt(nx, py, nz, p.yaw, LOCAL.groundProbeUp + travelDown + LOCAL.landingProbeReachExtra);
      probed = true;
      const pr = this.probe;
      // Touchdown: ground is at/below the previous feet (we were above it) and
      // we reached it this step (allow a tiny embed for downhill skim).
      if (pr.found && pr.groundY <= py + LOCAL.maxStepUp && pr.groundY >= ny - LOCAL.landingEmbedTol) {
        this.handleLanding(nx, nz, input);
        return;
      }
    }

    // Still airborne.
    p.position.x = nx; p.position.y = ny; p.position.z = nz;
    p.velocity.y = vy;
    const c = this.contacts;
    c.grounded = false;
    c.groundNormal.x = this.lastGroundNormal.x; c.groundNormal.y = this.lastGroundNormal.y; c.groundNormal.z = this.lastGroundNormal.z;
    c.surface = this.groundSurface;
    c.slopeAngle = Math.acos(clamp(this.lastGroundNormal.y, -1, 1));
    c.distance = this.airGap;
    if (probed) {
      const pr = this.probe;
      if (pr.found && pr.groundY <= ny) {
        this.airGap = ny - pr.groundY;
      } else {
        this.airGap = LOCAL.airGroundGap;
      }
      c.distance = this.airGap;
    }

    // --- Grind entry (buffered F press) ------------------------------------
    if (this.grindBufferTimer > 0 && this.grindLockout <= 0) {
      this.grindQuery.steer = steer;
      this.grindQuery.jump = input.actions.jump;
      const entry = this.grindSystem.findEntry(p.position, p.velocity, this.grindQuery);
      if (entry) {
        this.applyGrindModifiers(entry, steer, input);
        this.enterGrind(entry);
        return;
      }
    }
  }

  /**
   * Trick modifiers at grind entry: steer picks boardslide/crooked (GrindSystem).
   * With no horizontal steer: keyboard C = 5-0, X = nosegrind; on a gamepad
   * holding Left Stick / D-pad Up with Y = nosegrind, Down with Y = 5-0.
   */
  private applyGrindModifiers(entry: GrindEntry, steer: number, input: InputSnapshot): void {
    if (Math.abs(steer) > 0.4) return;
    const usingPad = input.gamepad === true || input.gamepadActive === true;
    if (input.actions.manual || input.pressed.has('manual')) entry.trick = 'five-0';
    else if (input.actions.noseManual || input.pressed.has('noseManual')) entry.trick = 'nosegrind';
    else if (usingPad && input.actions.down && !input.actions.up) entry.trick = 'five-0';
    else if (usingPad && input.actions.up && !input.actions.down) entry.trick = 'nosegrind';
  }

  // =========================================================================
  // Ollie / pop
  // =========================================================================
  private executeOllie(charge: number, input: InputSnapshot, forceKind?: 'ollie' | 'nollie'): void {
    const p = this.player;
    charge = clamp01(finiteOr(charge, 0));
    const n = this.contacts.groundNormal;
    const nlx = Math.hypot(n.x, n.y, n.z) || 1;
    const nx = n.x / nlx, ny = n.y / nlx, nz = n.z / nlx;
    const def = SURFACE_DEFINITIONS[this.groundSurface] ?? SURFACE_DEFINITIONS.concrete;

    const brakeHeld = input.actions.brake || finiteOr(input.brakeAxis, 0) > 0.5;
    const noseContext = this.manualState.active && this.manualState.kind === 'nose';
    const kind: 'ollie' | 'nollie' = forceKind ?? (noseContext || brakeHeld ? 'nollie' : 'ollie');

    // Tangent velocity on the launch surface.
    let vx = p.velocity.x, vy = p.velocity.y, vz = p.velocity.z;
    const vn = vx * nx + vy * ny + vz * nz;
    vx -= nx * vn; vy -= ny * vn; vz -= nz * vn;

    // Pop direction: blend of world up and the ground normal.
    let dx = nx * LOCAL.popNormalBlend;
    let dy = 1 - LOCAL.popNormalBlend + ny * LOCAL.popNormalBlend;
    let dz = nz * LOCAL.popNormalBlend;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;

    const popSpeed = lerp(MOVEMENT.ollieMinSpeed, MOVEMENT.ollieMaxSpeed, charge) * def.jumpScale;
    vx += dx * popSpeed;
    vy += dy * popSpeed;
    vz += dz * popSpeed;

    // Charged pop adds a touch of forward drive (nollie drives off the nose).
    const fwdBoost = LOCAL.ollieForwardBoost * charge;
    const fwdSign = kind === 'nollie' ? -1 : 1;
    vx += -Math.sin(p.yaw) * fwdBoost * fwdSign;
    vz += -Math.cos(p.yaw) * fwdBoost * fwdSign;

    if (vy < MOVEMENT.airMinPopSpeed) vy = MOVEMENT.airMinPopSpeed;

    hsClamp: {
      const h = Math.hypot(vx, vz);
      if (h > MOVEMENT.maxSpeed) {
        const s = MOVEMENT.maxSpeed / h;
        vx *= s; vz *= s;
        break hsClamp;
      }
    }

    p.velocity.x = vx; p.velocity.y = vy; p.velocity.z = vz;
    p.mode = 'air';
    p.grounded = false;
    p.grindTargetId = null;
    p.manualKind = 'none';
    p.jumpCharge = 0;
    p.airTime = 0;
    p.coyoteTime = 0;
    p.jumpBuffer = 0;
    p.pushing = false;
    p.braking = false;
    p.sliding = false;
    p.landingCompression = 0;
    this.contacts.grounded = false;
    this.contacts.distance = LOCAL.airGroundGap;
    this.contacts.wallNormal = null;
    this.normalInitialized = false;
    this.lastGroundNormal.x = nx; this.lastGroundNormal.y = ny; this.lastGroundNormal.z = nz;

    if (this.manualState.active) {
      // Safety: callers normally end manuals explicitly before popping.
      this.endManual(true);
    }

    this.charging = false;
    this.chargeTime = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.bufferHoldTime = 0;
    this.airTimeAccum = 0;
    this.launchYaw = p.yaw;
    this.airSpinVel = 0;
    this.airGap = LOCAL.airGroundGap;
    this.pushAnimTimer = 0;
    this.sliding = false;
    this.ollieKick = kind === 'nollie' ? -0.8 : 1;
    this.activeTrick = null;
    this.trickIdQueues.clear();
    this.trickEngine.cancelAir();

    this.emit('player:jump', { kind, charge });
  }

  // =========================================================================
  // Landing
  // =========================================================================
  private handleLanding(nx: number, nz: number, input: InputSnapshot): void {
    const p = this.player;
    const pr = this.probe;
    const nlx = Math.hypot(pr.nx, pr.ny, pr.nz) || 1;
    const nxN = pr.nx / nlx, nyN = pr.ny / nlx, nzN = pr.nz / nlx;

    const vx = p.velocity.x, vy = p.velocity.y, vz = p.velocity.z;
    const impact = Math.max(0, -(vx * nxN + vy * nyN + vz * nzN));

    p.position.x = nx;
    p.position.y = pr.groundY;
    p.position.z = nz;

    // Rotation alignment relative to launch yaw (nearest multiple of π: 180s land switch).
    const rel = p.yaw - this.launchYaw;
    const k = Math.round(rel / Math.PI);
    const residualSigned = rel - k * Math.PI;
    const absRes = Math.abs(residualSigned);
    const alignOk = absRes <= MOVEMENT.landingYawTolerance;
    const impactOk = impact <= MOVEMENT.bailImpactSpeed;
    const cleanCandidate = alignOk && impactOk;
    const airTime = this.airTimeAccum;

    // Ask the trick engine to land once.
    const trickOut = this.trickEngine.land(cleanCandidate);
    const finalClean = cleanCandidate && !trickOut.failed;

    // Ground contact state (set before events so listeners see coherent state).
    this.smoothNormal.x = nxN; this.smoothNormal.y = nyN; this.smoothNormal.z = nzN;
    this.lastGroundNormal.x = nxN; this.lastGroundNormal.y = nyN; this.lastGroundNormal.z = nzN;
    this.normalInitialized = true;
    this.groundSurface = pr.surface;
    const c = this.contacts;
    c.grounded = true;
    c.groundNormal.x = nxN; c.groundNormal.y = nyN; c.groundNormal.z = nzN;
    c.surface = pr.surface;
    c.distance = 0;
    c.slopeAngle = Math.acos(clamp(nyN, -1, 1));

    // Emit landing BEFORE trick completions / bail. (Contract: player:land before bail events.)
    this.emit('player:land', {
      impact,
      clean: finalClean,
      surface: pr.surface,
      position: { x: nx, y: pr.groundY, z: nz },
      airTime,
      rotationResidual: absRes,
    });

    // Reset transient air state.
    this.airTimeAccum = 0;
    this.coyoteTimer = 0;
    this.charging = false;
    this.chargeTime = 0;
    this.airSpinVel = 0;
    this.sliding = false;
    this.pushAnimTimer = 0;
    this.airGap = 0;
    this.activeTrick = null;

    if (!finalClean) {
      let reason: BailReason = 'rotation';
      if (!impactOk) reason = 'impact';
      else if (!alignOk) reason = 'rotation';
      else reason = 'rotation';
      this.trickIdQueues.clear();
      this.bail(reason, impact, input);
      return;
    }

    // Emit trick completions from land() (rotation tricks etc.).
    this.emitTrickStarted(trickOut.started);
    this.emitTrickCompleted(trickOut.completed);
    this.trickIdQueues.clear();

    // Clean landing.
    p.mode = 'ground';
    p.grounded = true;
    p.grindTargetId = null;
    p.manualKind = 'none';
    p.airTime = 0;
    p.jumpCharge = 0;

    // Yaw snap + automatic switch on clean 180s.
    if (absRes <= MOVEMENT.landingSnapAssist) {
      p.yaw = this.launchYaw + k * Math.PI;
      if (((k % 2) + 2) % 2 === 1) {
        p.switchStance = !p.switchStance;
      }
    } else {
      // Sketchy but within tolerance: nudge toward alignment, no auto-switch.
      p.yaw = this.launchYaw + k * Math.PI + residualSigned * 0.4;
    }
    p.stanceVisual = p.switchStance ? 'switch' : 'regular';

    // Project velocity onto ground plane + speed retention.
    let tvx = vx - nxN * (vx * nxN + vy * nyN + vz * nzN);
    let tvy = vy - nyN * (vx * nxN + vy * nyN + vz * nzN);
    let tvz = vz - nzN * (vx * nxN + vy * nyN + vz * nzN);
    let keep = MOVEMENT.landingSpeedKeep;
    if (impact > MOVEMENT.heavyLandingSpeed) keep *= LOCAL.hardLandingExtraKeep;
    if (absRes > MOVEMENT.landingSnapAssist) keep *= LOCAL.sketchyLandingKeep;
    tvx *= keep; tvy *= keep; tvz *= keep;
    const th = Math.hypot(tvx, tvz);
    if (th > MOVEMENT.maxSpeed) {
      const s = MOVEMENT.maxSpeed / th;
      tvx *= s; tvz *= s;
      tvy *= s;
    }
    p.velocity.x = tvx; p.velocity.y = tvy; p.velocity.z = tvz;

    // Landing compression + lock.
    const comp = clamp(LOCAL.landingCompressBase + (1 - LOCAL.landingCompressBase) * (impact / MOVEMENT.bailImpactSpeed), 0, 1);
    this.landingCompression = Math.max(this.landingCompression, comp);
    this.landingLockTimer = MOVEMENT.landingLockTime;

    this.launchYaw = p.yaw;

    // Buffered jump → immediate pop on landing.
    if (this.jumpBufferTimer > 0) {
      const charge = Math.max(LOCAL.jumpBufferMinCharge, this.chargeFromTime(this.bufferHoldTime));
      this.jumpBufferTimer = 0;
      this.bufferHoldTime = 0;
      this.manualBufferTimer = 0;
      this.executeOllie(charge, input);
      return;
    }

    // Buffered manual → land straight into a manual (THPS buffered-manual flow).
    if (this.manualBufferTimer > 0 && p.mode === 'ground') {
      const kind = this.manualBufferKind;
      this.manualBufferTimer = 0;
      this.beginManual(kind, input);
    }
  }

  // =========================================================================
  // Grind
  // =========================================================================
  private railDirection(out: Vec3): number {
    const t = this.activeGrindTarget;
    if (!t) { out.x = 0; out.y = 0; out.z = -1; return 0; }
    const dx = t.end.x - t.start.x, dy = t.end.y - t.start.y, dz = t.end.z - t.start.z;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-5)) { out.x = 0; out.y = 0; out.z = -1; return 0; }
    out.x = dx / len; out.y = dy / len; out.z = dz / len;
    return len;
  }

  private readonly railDir: Vec3 = { x: 0, y: 0, z: -1 };
  private readonly railPos: Vec3 = { x: 0, y: 0, z: 0 };

  private pointOnRail(progress: number): Vec3 {
    const t = this.activeGrindTarget;
    const out = this.railPos;
    if (!t) { out.x = 0; out.y = 0; out.z = 0; return out; }
    const s = clamp01(progress);
    out.x = t.start.x + (t.end.x - t.start.x) * s;
    out.y = t.start.y + (t.end.y - t.start.y) * s;
    out.z = t.start.z + (t.end.z - t.start.z) * s;
    return out;
  }

  private enterGrind(entry: GrindEntry): void {
    const p = this.player;
    const target = entry.target;
    if (!target) return;
    const dx = target.end.x - target.start.x;
    const dy = target.end.y - target.start.y;
    const dz = target.end.z - target.start.z;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-5)) return;
    this.activeGrindTarget = target;
    this.activeGrindEntry = entry;

    // Progress from the entry point projected onto the segment.
    const s = ((entry.point.x - target.start.x) * dx + (entry.point.y - target.start.y) * dy + (entry.point.z - target.start.z) * dz) / (len * len);
    const progress = clamp01(Number.isFinite(s) ? s : 0);

    const gs = this.grindState;
    const dir = entry.direction === -1 ? -1 : 1;
    gs.active = true;
    gs.targetId = target.id;
    gs.trick = entry.trick ?? '50-50';
    gs.direction = dir;
    gs.progress = progress;
    gs.speed = Math.max(0, finiteOr(entry.speed, Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z)));
    gs.balance = 0;
    gs.balanceDanger = 0;
    gs.duration = 0;
    gs.distance = 0;

    const pos = this.pointOnRail(progress);
    p.position.x = pos.x; p.position.y = pos.y; p.position.z = pos.z;

    const ux = dx / len, uy = dy / len, uz = dz / len;
    const tx = ux * dir, ty = uy * dir, tz = uz * dir;
    p.velocity.x = tx * gs.speed;
    p.velocity.y = ty * gs.speed;
    p.velocity.z = tz * gs.speed;
    const hx = Math.hypot(tx, tz);
    this.grindYaw = hx > 1e-5 ? Math.atan2(-tx, -tz) : p.yaw;
    p.yaw = this.grindYaw;

    p.mode = 'grind';
    p.grounded = false;
    p.grindTargetId = target.id;
    p.manualKind = 'none';
    p.balance = 0;
    p.balanceDanger = 0;
    p.jumpCharge = 0;
    p.airTime = 0;
    p.coyoteTime = 0;
    p.jumpBuffer = 0;
    p.pushing = false;
    p.braking = false;
    p.sliding = false;

    const c = this.contacts;
    c.grounded = false;
    c.groundNormal.x = 0; c.groundNormal.y = 1; c.groundNormal.z = 0;
    c.surface = target.surface;
    c.distance = 0;
    c.slopeAngle = 0;
    c.wallNormal = null;
    this.lastGroundNormal.x = 0; this.lastGroundNormal.y = 1; this.lastGroundNormal.z = 0;
    this.smoothNormal.x = 0; this.smoothNormal.y = 1; this.smoothNormal.z = 0;
    this.normalInitialized = false;

    this.airTimeAccum = 0;
    this.launchYaw = p.yaw;
    this.airSpinVel = 0;
    this.coyoteTimer = 0;
    this.charging = false;
    this.chargeTime = 0;
    this.jumpBufferTimer = 0;
    this.bufferHoldTime = 0;
    this.grindBufferTimer = 0;
    this.manualBufferTimer = 0;
    this.trickBufferTimer = 0;
    this.trickBufferActions.clear();
    this.pushAnimTimer = 0;
    this.sliding = false;
    this.ollieKick = 0;
    this.activeTrick = null;
    this.trickEngine.cancelAir();
    this.trickIdQueues.clear();

    this.emit('grind:start', {
      targetId: target.id,
      speed: gs.speed,
      surface: target.surface,
      position: { x: pos.x, y: pos.y, z: pos.z },
      trick: gs.trick,
    });
  }

  private clearGrind(): void {
    const gs = this.grindState;
    gs.active = false;
    gs.targetId = null;
    gs.trick = '50-50';
    gs.direction = 1;
    gs.progress = 0;
    gs.speed = 0;
    gs.balance = 0;
    gs.balanceDanger = 0;
    gs.duration = 0;
    gs.distance = 0;
    this.activeGrindTarget = null;
    this.activeGrindEntry = null;
  }

  private beginAirAfterGrind(yaw: number): void {
    const p = this.player;
    p.mode = 'air';
    p.grounded = false;
    p.yaw = yaw;
    p.grindTargetId = null;
    p.balance = 0;
    p.balanceDanger = 0;
    p.manualKind = 'none';
    p.airTime = 0;
    p.coyoteTime = 0;
    p.jumpBuffer = 0;
    p.pushing = false;
    p.braking = false;
    p.sliding = false;
    p.jumpCharge = 0;
    this.airTimeAccum = 0;
    this.launchYaw = yaw;
    this.grindYaw = yaw;
    this.airSpinVel = 0;
    this.coyoteTimer = 0;
    this.charging = false;
    this.chargeTime = 0;
    this.jumpBufferTimer = 0;
    this.bufferHoldTime = 0;
    this.pushAnimTimer = 0;
    this.grindBufferTimer = 0;
    this.grindLockout = LOCAL.grindEndLockout;
    this.sliding = false;
    this.ollieKick = 0;
    this.activeTrick = null;
    this.airGap = LOCAL.airGroundGap;
    this.normalInitialized = false;
    this.contacts.grounded = false;
    this.contacts.distance = LOCAL.airGroundGap;
    this.lastGroundNormal.x = 0; this.lastGroundNormal.y = 1; this.lastGroundNormal.z = 0;
    this.smoothNormal.x = 0; this.smoothNormal.y = 1; this.smoothNormal.z = 0;
    this.trickEngine.cancelAir();
    this.trickIdQueues.clear();
  }

  private stepGrind(dt: number, input: InputSnapshot): void {
    const p = this.player;
    const gs = this.grindState;
    const target = this.activeGrindTarget;
    const entry = this.activeGrindEntry;
    if (!target || !entry) {
      this.clearGrind();
      p.mode = 'ground';
      return;
    }
    p.pushing = false;
    p.braking = false;
    p.sliding = false;
    p.manualKind = 'none';
    p.jumpCharge = 0;

    const steer = clamp(finiteOr(input.steer, 0), -1, 1);
    const res = this.grindSystem.step(dt, gs, entry, steer, 1, GRIND.defaultFriction);
    gs.progress = clamp01(finiteOr(gs.progress, gs.progress));
    gs.speed = Math.max(0, finiteOr(gs.speed, 0));
    gs.balance = clamp(finiteOr(gs.balance, 0), -2, 2);
    gs.balanceDanger = clamp01(finiteOr(gs.balanceDanger, 0));
    gs.duration = Math.max(0, finiteOr(gs.duration, 0));
    gs.distance = Math.max(0, finiteOr(gs.distance, 0));

    // Position/yaw/velocity follow the rail line.
    this.railDirection(this.railDir);
    const pos = this.pointOnRail(gs.progress);
    p.position.x = pos.x; p.position.y = pos.y; p.position.z = pos.z;
    const dir = gs.direction === -1 ? -1 : 1;
    p.velocity.x = this.railDir.x * dir * gs.speed;
    p.velocity.y = this.railDir.y * dir * gs.speed;
    p.velocity.z = this.railDir.z * dir * gs.speed;
    p.yaw = this.grindYaw;
    p.balance = gs.balance;
    p.balanceDanger = gs.balanceDanger;
    p.grounded = false;
    this.contacts.grounded = false;
    this.contacts.surface = target.surface;
    this.contacts.distance = 0;
    this.contacts.wallNormal = null;
    this.groundSurface = target.surface;

    // Determine exit.
    const popPressed = input.pressed.has('jump') || input.pressed.has('grind');
    let exitKind: 'none' | 'end' | 'bail' | 'popped' = 'none';
    if (res.exit === 'bail' || Math.abs(gs.balance) >= GRIND.balanceFail) exitKind = 'bail';
    else if (res.exit === 'end' || gs.duration >= GRIND.maxGrindTime) exitKind = 'end';
    else if (popPressed || this.jumpBufferTimer > 0) exitKind = 'popped';

    if (exitKind === 'none') return;

    const endPos = { x: p.position.x, y: p.position.y, z: p.position.z };
    const endSpeed = gs.speed;
    const targetId = gs.targetId ?? target.id;
    const duration = gs.duration;
    const distance = gs.distance;

    if (exitKind === 'bail') {
      this.emit('grind:end', {
        targetId, duration, distance, success: false, position: endPos, speed: endSpeed, reason: 'bail',
      });
      this.clearGrind();
      this.bail('balance', 0, input);
      return;
    }

    if (exitKind === 'end') {
      this.clearGrind();
      const ejSpeed = endSpeed * GRIND.endEjectSpeed;
      p.velocity.x = this.railDir.x * dir * ejSpeed;
      p.velocity.y = this.railDir.y * dir * ejSpeed;
      p.velocity.z = this.railDir.z * dir * ejSpeed;
      this.beginAirAfterGrind(this.grindYaw);
      this.emit('grind:end', {
        targetId, duration, distance, success: true, position: endPos, speed: ejSpeed, reason: 'ended',
      });
      return;
    }

    // Popped out.
    const pop = this.grindSystem.popExit(gs, target);
    let pvx = pop.velocity.x, pvy = pop.velocity.y, pvz = pop.velocity.z;
    if (!Number.isFinite(pvx) || !Number.isFinite(pvy) || !Number.isFinite(pvz)) {
      pvx = this.railDir.x * dir * endSpeed * GRIND.popForwardKeep;
      pvy = GRIND.popUpSpeed;
      pvz = this.railDir.z * dir * endSpeed * GRIND.popForwardKeep;
    }
    const popYaw = Number.isFinite(pop.yaw) ? pop.yaw : this.grindYaw;
    const poppedSpeed = Math.hypot(pvx, pvz);
    this.clearGrind();
    p.velocity.x = pvx; p.velocity.y = pvy; p.velocity.z = pvz;
    this.beginAirAfterGrind(popYaw);
    this.emit('grind:end', {
      targetId, duration, distance, success: true, position: endPos, speed: poppedSpeed, reason: 'popped',
    });
  }

  // =========================================================================
  // Manual
  // =========================================================================
  private tryEnterManual(input: InputSnapshot): boolean {
    let kind: ManualKind | null = null;
    if (input.pressed.has('manual')) kind = 'manual';
    else if (input.pressed.has('noseManual')) kind = 'nose';
    if (!kind) return false;
    return this.beginManual(kind, input);
  }

  private beginManual(kind: ManualKind, input: InputSnapshot): boolean {
    const p = this.player;
    if (kind !== 'manual' && kind !== 'nose') return false;
    if (p.mode !== 'ground' || !this.contacts.grounded) return false;
    if (this.charging) return false;
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    if (speed < MANUAL.minSpeed) return false;

    const ms = this.manualState;
    ms.active = true;
    ms.kind = kind;
    ms.balance = 0;
    ms.balanceDanger = 0;
    ms.duration = 0;
    p.mode = 'manual';
    p.manualKind = kind;
    p.balance = 0;
    p.balanceDanger = 0;
    this.manualReleaseTimer = 0;
    this.manualBufferTimer = 0;
    this.manualSystem.reset();
    // Gamepad manual (THPS Up-Down / Down-Up flick or hold LT) stays balanced
    // until the player pops, brakes, bails or rolls off — no button hold needed.
    this.manualLatched = input.gamepad === true || input.gamepadActive === true;
    this.emit('manual:start', { kind: kind === 'nose' ? 'nose' : 'manual' });
    return true;
  }

  /** Emits manual:end and clears manual state. Safe to call when not active. */
  private endManual(success: boolean): void {
    const ms = this.manualState;
    if (!ms.active) return;
    const kind = ms.kind === 'nose' ? 'nose' : 'manual';
    const duration = ms.duration;
    this.emit('manual:end', { kind, duration, success });
    ms.active = false;
    ms.kind = 'none';
    ms.balance = 0;
    ms.balanceDanger = 0;
    ms.duration = 0;
    const p = this.player;
    p.manualKind = 'none';
    p.balance = 0;
    p.balanceDanger = 0;
    this.manualReleaseTimer = 0;
    this.manualLatched = false;
    this.manualSystem.reset();
  }

  private stepManual(dt: number, input: InputSnapshot): void {
    const p = this.player;
    const ms = this.manualState;
    const kind = ms.kind === 'nose' ? 'nose' : 'manual';
    const steer = clamp(finiteOr(input.steer, 0), -1, 1);

    // Jump press: clean exit then immediate pop (min 0.25 charge).
    if (input.pressed.has('jump')) {
      const charge = Math.max(LOCAL.manualJumpCharge, p.jumpCharge);
      this.endManual(true);
      this.executeOllie(charge, input, kind === 'nose' ? 'nollie' : undefined);
      return;
    }

    // Gamepad latch: RB (brake) or a powerslide press drops out of the manual
    // cleanly; otherwise the manual holds until pop/bail/edge.
    if (this.manualLatched && (input.pressed.has('brake') || input.pressed.has('powerslide'))) {
      this.endManual(true);
      p.mode = 'ground';
      return;
    }

    // Key release with a small grace period (MANUAL.exitGrace).
    const held =
      this.manualLatched ||
      (kind === 'manual' ? input.actions.manual : input.actions.noseManual);
    if (!held) {
      this.manualReleaseTimer += dt;
      if (this.manualReleaseTimer > MANUAL.exitGrace) {
        this.endManual(true);
        p.mode = 'ground';
        return;
      }
    } else {
      this.manualReleaseTimer = 0;
    }

    // Rolling physics keep running (no pushing/sliding during manuals).
    this.simulateGroundMotion(dt, input, false, false);
    if (p.mode !== 'manual') {
      // Rolled off an edge / detached into the air: finish manual cleanly.
      this.endManual(true);
      return;
    }

    // Balance pendulum.
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    const upd = this.manualSystem.update(dt, kind, ms.balance, steer, speed, true);
    ms.balance = finiteOr(upd.balance, ms.balance);
    ms.balanceDanger = clamp01(finiteOr(upd.danger, Math.abs(ms.balance)));
    ms.duration += dt;
    p.balance = ms.balance;
    p.balanceDanger = ms.balanceDanger;

    if (upd.failed || Math.abs(ms.balance) >= MANUAL.balanceFail) {
      this.endManual(false);
      this.bail('manual', 0, input);
      return;
    }
    if (speed < MANUAL.minSpeed * LOCAL.manualLowSpeedExit || ms.duration >= MANUAL.maxManualTime) {
      this.endManual(true);
      p.mode = 'ground';
      return;
    }
  }

  // =========================================================================
  // Bail
  // =========================================================================
  private bail(reason: BailReason, impact: number, _input?: InputSnapshot): void {
    const p = this.player;
    if (p.mode === 'bail') return;

    // Clean sub-mode state without emitting additional end events.
    this.grindState.active = false; this.grindState.targetId = null; this.grindState.balance = 0; this.grindState.balanceDanger = 0;
    this.activeGrindTarget = null;
    this.activeGrindEntry = null;
    this.manualState.active = false; this.manualState.kind = 'none'; this.manualState.balance = 0; this.manualState.balanceDanger = 0; this.manualState.duration = 0;
    this.manualReleaseTimer = 0;
    this.manualLatched = false;
    this.manualBufferTimer = 0;
    this.trickBufferTimer = 0;
    this.trickBufferActions.clear();
    this.manualSystem.reset();
    this.trickEngine.cancelAir();
    this.trickIdQueues.clear();
    this.activeTrick = null;

    p.mode = 'bail';
    p.grounded = false;
    p.grindTargetId = null;
    p.manualKind = 'none';
    p.balance = 0;
    p.balanceDanger = 0;
    p.jumpCharge = 0;
    p.crouch = 0;
    p.airTime = 0;
    p.coyoteTime = 0;
    p.jumpBuffer = 0;
    p.pushing = false;
    p.braking = false;
    p.sliding = false;
    this.charging = false;
    this.chargeTime = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.bufferHoldTime = 0;
    this.grindBufferTimer = 0;
    this.airSpinVel = 0;
    this.pushAnimTimer = 0;
    this.sliding = false;
    this.ollieKick = 0;
    this.airTimeAccum = 0;
    this.landingCompression = 0;
    this.bailTimer = MOVEMENT.bailDuration;
    p.bailTimer = this.bailTimer;
    this.contacts.grounded = false;
    this.contacts.wallNormal = null;
    this.contacts.distance = 0;

    // Separate board: ballistic toss (deterministic, no RNG).
    const bb = this.bailBoard;
    const b = this.board;
    bb.pos.x = p.position.x;
    bb.pos.y = p.position.y + BOARD.rideHeight;
    bb.pos.z = p.position.z;
    const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
    const rgtX = Math.cos(p.yaw), rgtZ = -Math.sin(p.yaw);
    const speedH = clamp(Math.hypot(p.velocity.x, p.velocity.z), 0, 16);
    const sideSign = Math.sin(p.yaw * 3.1 + 0.7) >= 0 ? 1 : -1;
    const fwdToss = 0.9 + speedH * 0.08;
    const sideToss = LOCAL.bailBoardSideToss * sideSign;
    bb.vel.x = p.velocity.x * 0.6 + fwdX * fwdToss + rgtX * sideToss;
    bb.vel.y = Math.min(MOVEMENT.bailBoardBounce, 1.5 + speedH * 0.09);
    bb.vel.z = p.velocity.z * 0.6 + fwdZ * fwdToss + rgtZ * sideToss;
    bb.flip = 0; bb.shove = 0; bb.roll = b.roll;
    bb.flipVel = (8 + speedH * 0.5) * sideSign;
    bb.shoveVel = 3.2 * sideSign;
    bb.rollVel = 2.4 * sideSign;
    b.separated = true;
    b.activeTrickId = null;
    b.flipProgress = 0; b.shoveProgress = 0; b.grabAmount = 0; b.footFlick = 0;

    this.emit('player:bail', {
      reason,
      impact: Math.max(0, finiteOr(impact, 0)),
      position: { x: p.position.x, y: p.position.y, z: p.position.z },
    });
  }

  private stepBail(dt: number, _input: InputSnapshot): void {
    const p = this.player;
    const G = PHYSICS.playerGravity;
    const c = this.contacts;
    this.bailTimer = Math.max(0, this.bailTimer - dt);

    // --- Rider: ballistic skid, ignores control ---------------------------
    let vx = p.velocity.x, vy = p.velocity.y, vz = p.velocity.z;
    vy -= G * dt;
    const px = p.position.x, py = p.position.y, pz = p.position.z;
    let nx = px + vx * dt, nz = pz + vz * dt, ny = py + vy * dt;
    this.resolveWalls(px, ny, pz, nx - px, nz - pz);
    nx = this.wallOut.x; nz = this.wallOut.z;
    if (this.wallOut.hit) {
      const vn = vx * this.wallOut.nx + vz * this.wallOut.nz;
      if (vn < 0) { vx -= this.wallOut.nx * vn; vz -= this.wallOut.nz * vn; }
    }
    if (vy <= 0.05) {
      const travelDown = Math.max(0, py - ny);
      this.probeGroundAt(nx, py, nz, p.yaw, LOCAL.groundProbeUp + travelDown + LOCAL.landingProbeReachExtra);
      const pr = this.probe;
      if (pr.found && pr.groundY <= py + LOCAL.maxStepUp && pr.groundY >= ny - LOCAL.landingEmbedTol) {
        ny = pr.groundY;
        if (vy < 0) vy = -vy > 2.5 ? -vy * LOCAL.bailRiderRestitution : 0;
        // Ground skid friction.
        c.groundNormal.x = pr.nx; c.groundNormal.y = pr.ny; c.groundNormal.z = pr.nz;
        const dec = MOVEMENT.bailSkid * dt;
        const h = Math.hypot(vx, vz);
        if (h <= dec) { vx = 0; vz = 0; } else { const s = (h - dec) / h; vx *= s; vz *= s; }
        c.surface = pr.surface;
        this.groundSurface = pr.surface;
      }
    }
    p.position.x = nx; p.position.y = ny; p.position.z = nz;
    p.velocity.x = vx; p.velocity.y = vy; p.velocity.z = vz;
    c.grounded = false;
    c.distance = 0;
    c.wallNormal = this.wallOut.hit ? { x: this.wallOut.nx, y: 0, z: this.wallOut.nz } : null;

    // --- Separated board: ballistic, bounces & settles ---------------------
    const bb = this.bailBoard;
    bb.vel.y -= G * dt;
    bb.pos.x += bb.vel.x * dt;
    bb.pos.y += bb.vel.y * dt;
    bb.pos.z += bb.vel.z * dt;
    bb.flip += bb.flipVel * dt;
    bb.shove += bb.shoveVel * dt;
    bb.roll += bb.rollVel * dt;

    S_ORIGIN.x = bb.pos.x;
    S_ORIGIN.y = bb.pos.y + 0.25;
    S_ORIGIN.z = bb.pos.z;
    const bHit = this.physics.raycast(S_ORIGIN, S_DOWN, 2.5);
    if (bHit && bHit.normal.y >= LOCAL.minGroundNormalY && Number.isFinite(bHit.distance) && bHit.distance >= 0) {
      const floorY = bb.pos.y + 0.25 - bHit.distance + LOCAL.bailBoardDeckHalf;
      if (bb.pos.y <= floorY) {
        bb.pos.y = floorY;
        if (bb.vel.y < 0) {
          const bounce = -bb.vel.y * LOCAL.bailBoardRestitution;
          bb.vel.y = bounce > 0.7 ? Math.min(MOVEMENT.bailBoardBounce, bounce) : 0;
        }
        const dec = LOCAL.bailBoardGroundFriction * dt;
        const h = Math.hypot(bb.vel.x, bb.vel.z);
        if (h <= dec) { bb.vel.x = 0; bb.vel.z = 0; } else { const s = (h - dec) / h; bb.vel.x *= s; bb.vel.z *= s; }
        const spinDecay = Math.exp(-LOCAL.bailBoardSpinDecay * dt);
        bb.flipVel *= spinDecay;
        bb.shoveVel *= spinDecay;
        bb.rollVel *= spinDecay;
      }
    }
    // Keep the board inside the world until recovery.
    if (bb.pos.y < MOVEMENT.fallResetY) {
      bb.pos.x = p.position.x; bb.pos.y = p.position.y + BOARD.rideHeight; bb.pos.z = p.position.z;
      bb.vel.x = 0; bb.vel.y = 0; bb.vel.z = 0;
    }
    if (Math.hypot(bb.pos.x, bb.pos.z) > MOVEMENT.worldRadius) {
      bb.pos.x = p.position.x; bb.pos.z = p.position.z;
      bb.vel.x = 0; bb.vel.z = 0;
    }

    // --- Auto recover ------------------------------------------------------
    if (this.bailTimer <= 0) {
      const safe = this.safePoseCopy();
      this.emit('player:recovered', { position: { x: safe.position.x, y: safe.position.y, z: safe.position.z } });
      this.performReset(safe, { emit: true, reason: 'bail', preserveRun: true });
    }
  }

  // =========================================================================
  // Finalize: derived player fields, board visuals, last safe pose
  // =========================================================================
  private finalize(dt: number): void {
    const p = this.player;
    const c = this.contacts;
    const b = this.board;

    p.stanceVisual = p.switchStance ? 'switch' : 'regular';
    const onSurface = p.mode === 'ground' || p.mode === 'manual';
    p.grounded = onSurface && c.grounded;
    p.groundNormal.x = c.groundNormal.x; p.groundNormal.y = c.groundNormal.y; p.groundNormal.z = c.groundNormal.z;
    p.surface = c.surface;

    const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
    p.forwardSpeed = p.velocity.x * fwdX + p.velocity.z * fwdZ;
    p.speed = Math.hypot(p.velocity.x, p.velocity.z);
    p.airTime = p.mode === 'air' ? this.airTimeAccum : 0;
    p.coyoteTime = this.coyoteTimer > 0 ? this.coyoteTimer : 0;
    p.jumpBuffer = this.jumpBufferTimer > 0 ? this.jumpBufferTimer : 0;
    p.bailTimer = p.mode === 'bail' ? Math.max(0, this.bailTimer) : 0;
    p.grindTargetId = p.mode === 'grind' ? this.grindState.targetId : null;
    p.manualKind = p.mode === 'manual' && this.manualState.active ? this.manualState.kind : 'none';

    // Jump charge display field.
    if (this.charging && p.mode !== 'bail' && p.mode !== 'grind' && p.mode !== 'manual') {
      p.jumpCharge = this.chargeFromTime(this.chargeTime);
    } else if (!this.charging) {
      if (p.mode === 'ground' || p.mode === 'manual') {
        p.jumpCharge = Math.max(0, p.jumpCharge - dt * 6);
      } else {
        p.jumpCharge = 0;
      }
    }

    // Mode flags.
    if (p.mode !== 'ground' && p.mode !== 'manual') {
      p.pushing = false;
      p.braking = false;
      p.sliding = false;
    }
    if (p.mode === 'grind') {
      p.balance = this.grindState.balance;
      p.balanceDanger = this.grindState.balanceDanger;
    } else if (p.mode === 'manual') {
      p.balance = this.manualState.balance;
      p.balanceDanger = this.manualState.balanceDanger;
    } else {
      p.balance = 0;
      p.balanceDanger = 0;
    }

    // Crouch: charge ramps 0→1, otherwise smooth toward pose target / compression.
    let crouchTarget = 0;
    if (this.charging) {
      crouchTarget = p.jumpCharge;
      p.crouch = clamp01(p.jumpCharge);
    } else {
      if (p.mode === 'air') crouchTarget = LOCAL.airTuckCrouch;
      else if (p.mode === 'grind') crouchTarget = LOCAL.grindCrouch;
      else if (p.mode === 'bail') crouchTarget = LOCAL.bailCrouch;
      else crouchTarget = Math.max(0, this.landingCompression) * 0.85;
      if (dt > 0) {
        p.crouch += (crouchTarget - p.crouch) * damp(LOCAL.crouchRate, dt);
      }
    }
    p.crouch = clamp01(p.crouch);
    p.landingCompression = clamp01(this.landingCompression);

    if (this.ollieKick !== 0) {
      this.ollieKick *= dt > 0 ? Math.exp(-LOCAL.ollieKickDecay * dt) : 1;
      if (Math.abs(this.ollieKick) < 0.002) this.ollieKick = 0;
    }

    // Wall normal contact.
    if (this.stepWallHit) {
      this.wallNormalObj.x = this.stepWallNx;
      this.wallNormalObj.y = 0;
      this.wallNormalObj.z = this.stepWallNz;
      c.wallNormal = this.wallNormalObj;
    } else {
      c.wallNormal = null;
    }

    // Board visuals.
    if (p.mode === 'bail') {
      this.syncBailBoard();
    } else {
      this.updateBoardVisuals(dt);
    }

    // Last safe pose sampling (grounded, stable, not grinding/manual, slope ≤ 25°).
    if (this.lastSafeTimer > 0) this.lastSafeTimer = Math.max(0, this.lastSafeTimer - dt);
    if (
      p.mode === 'ground' &&
      c.grounded &&
      p.speed > LOCAL.lastSafeMinSpeed &&
      c.slopeAngle <= LOCAL.lastSafeMaxSlope &&
      this.lastSafeTimer <= 0
    ) {
      const safe = this.lastSafePose;
      safe.position.x = p.position.x;
      safe.position.y = p.position.y;
      safe.position.z = p.position.z;
      safe.yaw = p.yaw;
      this.lastSafeTimer = LOCAL.lastSafeInterval;
    }
  }

  private updateBoardVisuals(dt: number): void {
    const p = this.player;
    const b = this.board;
    b.separated = false;

    // Board center rides at rideHeight above the reference point (on the rail line when grinding).
    const yOff = p.mode === 'grind' ? LOCAL.grindBoardOffset : BOARD.rideHeight;
    b.position.x = p.position.x;
    b.position.y = p.position.y + yOff;
    b.position.z = p.position.z;
    b.velocity.x = p.velocity.x;
    b.velocity.y = p.velocity.y;
    b.velocity.z = p.velocity.z;

    // Trick driven visuals.
    let flipAngle = 0;
    let shoveAngle = 0;
    let grabTarget = 0;
    let flickTarget = 0;
    b.activeTrickId = null;
    b.flipProgress = 0;
    b.shoveProgress = 0;
    const active = this.activeTrick;
    if (active) {
      const def = this.trickEngine.definitions.get(active.defId);
      b.activeTrickId = active.defId;
      b.flipProgress = clamp01(finiteOr(active.flipProgress, 0));
      b.shoveProgress = clamp01(finiteOr(active.shoveProgress, 0));
      if (def) {
        const flipTurns = Math.max(0, def.flipTurns || 0);
        const shoveTurns = Math.max(0, def.shoveTurns || 0);
        const flipSign = def.flipAxis === 'heel' ? -1 : 1;
        flipAngle = b.flipProgress * flipTurns * Math.PI * 2 * flipSign;
        shoveAngle = b.shoveProgress * shoveTurns * Math.PI * 2;
        if (def.category === 'grab' || def.grab) {
          grabTarget = clamp01(active.elapsed / Math.max(0.05, TRICKS.grabMinTime));
        }
        if (flipTurns > 0 || shoveTurns > 0) {
          const pr = clamp01(finiteOr(active.progress, 0));
          flickTarget = pr < 0.3 ? 1 - pr / 0.3 : pr > 0.7 ? (pr - 0.7) / 0.3 : 0;
        }
      }
    }
    b.flipAngle = flipAngle;
    b.shoveAngle = shoveAngle;
    if (dt > 0) {
      const gk = damp(18, dt);
      b.grabAmount += (clamp01(grabTarget) - b.grabAmount) * gk;
      b.footFlick += (clamp01(flickTarget) - b.footFlick) * damp(30, dt);
    }
    if (b.grabAmount < 0.001) b.grabAmount = 0;
    if (b.footFlick < 0.001) b.footFlick = 0;

    // Pitch / roll pose targets.
    let pitchT = 0;
    let rollT = 0;
    const grabAmt = clamp01(b.grabAmount);
    if (p.mode === 'air') {
      pitchT += 0.05;
    } else if (p.mode === 'manual') {
      const bal = finiteOr(this.manualState.balance, 0);
      if (this.manualState.kind === 'manual') pitchT += 0.135 + bal * 0.045;
      else if (this.manualState.kind === 'nose') pitchT += -0.135 + bal * 0.045;
    } else if (p.mode === 'grind') {
      const trick = this.grindState.trick;
      if (trick === 'boardslide') {
        b.shoveAngle = shoveAngle + Math.PI * 0.5;
      } else if (trick === 'nosegrind') {
        pitchT = -0.1;
      } else if (trick === 'five-0') {
        pitchT = 0.12;
      } else if (trick === 'crooked') {
        pitchT = 0.08;
        rollT = 0.09;
      }
    } else if (p.mode === 'ground') {
      // Lean into carves from lateral slip (small, visual only).
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const lat = p.velocity.x * rx + p.velocity.z * rz;
      rollT += clamp(lat * 0.03, -0.13, 0.13);
    }
    if (grabAmt > 0.001) {
      const grabKind = active ? this.trickEngine.definitions.get(active.defId)?.grab : undefined;
      rollT += (grabKind === 'melon' ? -0.24 : 0.22) * grabAmt;
      pitchT += 0.06 * grabAmt;
    }
    pitchT += 0.17 * this.ollieKick;

    if (dt > 0) {
      const pk = damp(LOCAL.boardPoseRate, dt);
      b.pitch += (pitchT - b.pitch) * pk;
      b.roll += (rollT - b.roll) * pk;
    } else {
      // Debug/reset sync: no smoothing.
      if (p.mode === 'air' && b.pitch === 0) b.pitch = pitchT;
    }

    // Quaternion: slope alignment * yaw * pitch(X) * roll(Z) * shove(Y) * flip(Z).
    // Nose = -Z, so positive pitch raises the nose; local Z is the board's long axis.
    const onSlope = (p.mode === 'ground' || p.mode === 'manual') && this.contacts.grounded;
    if (onSlope) {
      const sn = this.smoothNormal;
      setQuatFromUnitVectors(Q0, 0, 1, 0, sn.x, sn.y, sn.z);
    } else {
      Q0.x = 0; Q0.y = 0; Q0.z = 0; Q0.w = 1;
    }
    setQuatYaw(Q1, p.yaw);
    qMul(Q2, Q0, Q1);                 // slope * yaw
    setQuatAxisX(Q1, b.pitch);
    qMul(Q3, Q2, Q1);                 // * pitch
    setQuatAxisZ(Q1, b.roll);
    qMul(Q2, Q3, Q1);                 // * roll
    setQuatAxisY(Q1, b.shoveAngle);
    qMul(Q3, Q2, Q1);                 // * shove
    setQuatAxisZ(Q1, b.flipAngle);
    qMul(Q0, Q3, Q1);                 // * flip
    normalizeQuat(b.quaternion, Q0);
  }

  private syncBailBoard(): void {
    const b = this.board;
    const bb = this.bailBoard;
    const p = this.player;
    b.separated = true;
    b.position.x = bb.pos.x; b.position.y = bb.pos.y; b.position.z = bb.pos.z;
    b.velocity.x = bb.vel.x; b.velocity.y = bb.vel.y; b.velocity.z = bb.vel.z;
    b.flipAngle = bb.flip;
    b.shoveAngle = bb.shove;
    b.pitch = 0;
    b.roll = bb.roll;
    b.activeTrickId = null;
    b.flipProgress = 0;
    b.shoveProgress = 0;
    b.grabAmount = 0;
    b.footFlick = 0;

    Q0.x = 0; Q0.y = 0; Q0.z = 0; Q0.w = 1;
    setQuatYaw(Q1, p.yaw);
    qMul(Q2, Q0, Q1);
    setQuatAxisX(Q1, b.pitch);
    qMul(Q3, Q2, Q1);
    setQuatAxisZ(Q1, b.roll);
    qMul(Q2, Q3, Q1);
    setQuatAxisY(Q1, b.shoveAngle);
    qMul(Q3, Q2, Q1);
    setQuatAxisZ(Q1, b.flipAngle);
    qMul(Q0, Q3, Q1);
    normalizeQuat(b.quaternion, Q0);
  }

  // =========================================================================
  // Finite-state safety net
  // =========================================================================
  private ensureFinite(): void {
    const p = this.player;
    const b = this.board;
    const posOk =
      Number.isFinite(p.position.x) && Number.isFinite(p.position.y) && Number.isFinite(p.position.z) &&
      Number.isFinite(p.yaw) && Number.isFinite(p.velocity.x) && Number.isFinite(p.velocity.y) && Number.isFinite(p.velocity.z);
    if (!posOk) {
      this.performReset(this.safePoseCopy(), { emit: false, preserveRun: true });
    }
    p.position.x = finiteOr(p.position.x, 0);
    p.position.y = finiteOr(p.position.y, 0);
    p.position.z = finiteOr(p.position.z, 0);
    p.velocity.x = finiteOr(p.velocity.x, 0);
    p.velocity.y = finiteOr(p.velocity.y, 0);
    p.velocity.z = finiteOr(p.velocity.z, 0);
    p.yaw = finiteOr(p.yaw, 0);
    p.forwardSpeed = finiteOr(p.forwardSpeed, 0);
    p.speed = clamp(finiteOr(p.speed, 0), 0, 100);
    p.crouch = clamp01(finiteOr(p.crouch, 0));
    p.jumpCharge = clamp01(finiteOr(p.jumpCharge, 0));
    p.airTime = Math.max(0, finiteOr(p.airTime, 0));
    p.coyoteTime = Math.max(0, finiteOr(p.coyoteTime, 0));
    p.jumpBuffer = Math.max(0, finiteOr(p.jumpBuffer, 0));
    p.landingCompression = clamp01(finiteOr(p.landingCompression, 0));
    p.bailTimer = Math.max(0, finiteOr(p.bailTimer, 0));
    p.balance = finiteOr(p.balance, 0);
    p.balanceDanger = clamp01(finiteOr(p.balanceDanger, 0));
    p.distance = Math.max(0, finiteOr(p.distance, 0));
    p.groundNormal.x = finiteOr(p.groundNormal.x, 0);
    p.groundNormal.y = finiteOr(p.groundNormal.y, 1);
    p.groundNormal.z = finiteOr(p.groundNormal.z, 0);

    const c = this.contacts;
    c.groundNormal.x = finiteOr(c.groundNormal.x, 0);
    c.groundNormal.y = finiteOr(c.groundNormal.y, 1);
    c.groundNormal.z = finiteOr(c.groundNormal.z, 0);
    c.distance = Math.max(0, finiteOr(c.distance, 0));
    c.slopeAngle = clamp(finiteOr(c.slopeAngle, 0), 0, Math.PI);

    this.smoothNormal.x = finiteOr(this.smoothNormal.x, 0);
    this.smoothNormal.y = finiteOr(this.smoothNormal.y, 1);
    this.smoothNormal.z = finiteOr(this.smoothNormal.z, 0);

    const bPosOk = Number.isFinite(b.position.x) && Number.isFinite(b.position.y) && Number.isFinite(b.position.z) && Number.isFinite(b.position.x);
    const qOk = Number.isFinite(b.quaternion.x) && Number.isFinite(b.quaternion.y) && Number.isFinite(b.quaternion.z) && Number.isFinite(b.quaternion.w);
    if (!bPosOk || !qOk) {
      b.position.x = p.position.x; b.position.y = p.position.y + BOARD.rideHeight; b.position.z = p.position.z;
      setQuatYaw(b.quaternion, p.yaw);
    }
    const ql = Math.hypot(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    if (!(ql > 1e-6)) { setQuatYaw(b.quaternion, p.yaw); }
    else if (Math.abs(ql - 1) > 1e-4) normalizeQuat(b.quaternion, b.quaternion);
    b.velocity.x = finiteOr(b.velocity.x, 0);
    b.velocity.y = finiteOr(b.velocity.y, 0);
    b.velocity.z = finiteOr(b.velocity.z, 0);
    b.flipAngle = finiteOr(b.flipAngle, 0);
    b.shoveAngle = finiteOr(b.shoveAngle, 0);
    b.pitch = finiteOr(b.pitch, 0);
    b.roll = finiteOr(b.roll, 0);
    b.flipProgress = clamp01(finiteOr(b.flipProgress, 0));
    b.shoveProgress = clamp01(finiteOr(b.shoveProgress, 0));
    b.grabAmount = clamp01(finiteOr(b.grabAmount, 0));
    b.footFlick = clamp01(finiteOr(b.footFlick, 0));

    const gs = this.grindState;
    gs.progress = clamp01(finiteOr(gs.progress, 0));
    gs.speed = Math.max(0, finiteOr(gs.speed, 0));
    gs.balance = finiteOr(gs.balance, 0);
    gs.balanceDanger = clamp01(finiteOr(gs.balanceDanger, 0));
    gs.duration = Math.max(0, finiteOr(gs.duration, 0));
    gs.distance = Math.max(0, finiteOr(gs.distance, 0));
    const ms = this.manualState;
    ms.balance = finiteOr(ms.balance, 0);
    ms.balanceDanger = clamp01(finiteOr(ms.balanceDanger, 0));
    ms.duration = Math.max(0, finiteOr(ms.duration, 0));
  }
}
