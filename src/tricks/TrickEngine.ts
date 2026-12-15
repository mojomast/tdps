import type { InputSnapshot, TrickDefinition, TrickState, TrickStatus } from '../contracts';
import { clamp01 } from '../core/math';
import { TRICKS } from '../config/tuning';
import {
  getTrickDefinition,
  TRICK_DEFINITION_MAP,
  TRICK_DEFINITIONS,
} from './trickDefinitions';

/**
 * Per-step context handed to `TrickEngine.step` by SkateController.
 * Mirrors docs/CONTRACTS.md ("Trick engine").
 */
export type TrickInputContext = {
  tick: number;
  airTime: number;
  speed: number;
  steer: number;
  /** Body yaw change this step (radians). Positive = left/CCW = frontside. */
  yawDelta: number;
  /** input.actions.grab (held). */
  grabbing: boolean;
  input: InputSnapshot;
  /** false when grind/manual/grounded; engine cancels air attempts. */
  airborne: boolean;
  /**
   * Optional estimated seconds until touchdown. Used to decide whether a queued
   * follow-up flip has enough air left to at least reach the late-catch threshold.
   * Omit in pure trick-engine tests to allow queuing unconditionally.
   */
  timeToLand?: number;
};

export interface TrickEngineOutput {
  /** Tricks started this step (new tricks and combo upgrades). */
  started: TrickState[];
  /** Tricks fully rotated / caught / released / landed this step (scoring-ready, status='landed'). */
  completed: TrickState[];
  /** Primary active trick for visuals/BoardState (active flip/shove, else active grab). */
  active: TrickState | null;
  /** True when an active attempt could not complete or the landing was not clean. */
  failed: boolean;
  /**
   * Extension to the contract output (optional so contract literals stay valid):
   * non-scoring entries dropped this step or at landing (missed rotation on a
   * dirty landing, incomplete flip/shove at landing, sub-minimum grabs).
   * Always populated by TrickEngine; never contains status='landed' or points > 0.
   */
  missed?: TrickState[];
}

type OutputWithMissed = TrickEngineOutput & { missed: TrickState[] };

type ActiveKind = 'flip' | 'grab';
type ComboBase = 'kickflip' | 'heelflip' | 'shoveit';

interface QueuedFlip {
  kick: boolean;
  heel: boolean;
  shove: boolean;
  steer: number;
}

interface ActiveRecord {
  kind: ActiveKind;
  defId: string;
  elapsed: number;
  duration: number;
  /** ctx.airTime when the (current) timeline started; drives catch quality. */
  startAirTime: number;
  /** First input of a possible combo, while its upgrade window is open. */
  comboBase: ComboBase | null;
  comboTimeLeft: number;
  /** Air yaw accumulated while this trick was active. */
  yaw: number;
  seq: number;
}

const TIME_EPS = 1e-9;
/** |steer| above this turns a shove-it into a Frontside Shove-it. */
const SHOVE_FRONTSIDE_STEER = 0.35;
/** steer below this selects Melon over Indy while grabbing. */
const MELON_STEER = -0.3;

/** Flip/shove quality = 0.9 .. 1.15 depending on how early in the jump it was started. */
const FLIP_QUALITY_MIN = 0.9;
const FLIP_QUALITY_SPAN = TRICKS.catchQualityBonus + 0.05; // 0.25 -> [0.90, 1.15]

/** Grab quality = 0.9 (at grabMinTime) .. 1.15 (held >= 1s). */
const GRAB_QUALITY_MIN = 0.9;
const GRAB_QUALITY_SPAN = 0.25;
const GRAB_FULL_QUALITY_TIME = 1.0;

/** Rotations beyond 540 reuse the 540 definition and scale quality by +0.5 per extra 180. */
const EXTRA_ROTATION_QUALITY_STEP = 0.5;

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

function requireDefinition(id: string): TrickDefinition {
  const def = getTrickDefinition(id);
  if (!def) throw new Error(`[TrickEngine] Unknown trick definition: ${id}`);
  return def;
}

function createOutput(): OutputWithMissed {
  return { started: [], completed: [], active: null, failed: false, missed: [] };
}

/**
 * Flip catch quality. Starting a flip right after takeoff (airTime <= earlyFlipMinAirTime)
 * earns the full bonus; late starts lose the bonus linearly across (duration + catchWindow).
 */
function flipTimingQuality(startAirTime: number, duration: number): number {
  const span = duration + TRICKS.catchWindow;
  const late = Math.max(0, startAirTime - TRICKS.earlyFlipMinAirTime);
  const timing = span > 0 ? clamp01(1 - late / span) : 1;
  return round4(FLIP_QUALITY_MIN + FLIP_QUALITY_SPAN * timing);
}

/** Grab hold quality ramps from 0.9 at grabMinTime to 1.15 at 1.0 s of hold. */
function grabHoldQuality(held: number): number {
  const span = GRAB_FULL_QUALITY_TIME - TRICKS.grabMinTime;
  const t = span > 0 ? clamp01((held - TRICKS.grabMinTime) / span) : 1;
  return round4(GRAB_QUALITY_MIN + GRAB_QUALITY_SPAN * t);
}

/** Picks the rotation definition id for a snapped number of 180-degree turns. */
function rotationTier(turns: number): '180' | '360' | '540' {
  if (turns >= 3) return '540';
  if (turns === 2) return '360';
  return '180';
}

function rotationState(
  def: TrickDefinition,
  status: TrickStatus,
  quality: number,
  points: number,
  yaw: number,
): TrickState {
  return Object.freeze({
    defId: def.id,
    name: def.name,
    category: def.category,
    baseScore: def.baseScore,
    status,
    elapsed: 0,
    duration: def.duration,
    progress: 1,
    flipProgress: 0,
    shoveProgress: 0,
    quality,
    points,
    rotationYaw: yaw,
    caught: status === 'landed',
  });
}

/**
 * Deterministic, pure-TS trick state machine for GRIPTAPE.
 *
 * Input scheme (also documented in the report):
 * - kickflip (LMB)                    -> Kickflip
 * - heelflip (RMB)                    -> Heelflip
 * - shoveit (MMB / B), |steer| <= .35 -> Pop Shove-it
 * - shoveit, |steer| > .35            -> Frontside Shove-it
 * - kickflip + shoveit, same tick or second press within TRICKS.comboInputWindow (either order)
 *                                     -> 360 Flip (upgrades/restarts timeline)
 * - heelflip + shoveit, same tick or within comboInputWindow (either order)
 *                                     -> Varial Kickflip
 * - grab held in air                  -> Indy Grab (steer < -0.3 switches to Melon Grab)
 * - body yaw while airborne           -> snapped to nearest 180 at land(): FS (positive) / BS (negative)
 *
 * At most one flip/shove and one grab are active at a time (<= TRICKS.maxActiveTricks);
 * grab may run concurrently with a flip. Primary = flip/shove else grab.
 */
export class TrickEngine {
  readonly definitions: ReadonlyMap<string, TrickDefinition> = TRICK_DEFINITION_MAP;

  private flip: ActiveRecord | null = null;
  private grab: ActiveRecord | null = null;
  private queuedFlip: QueuedFlip | null = null;
  private yawAccum = 0;
  private nextSeq = 0;

  constructor() {
    // Stateless configuration only; all mutable state lives in the fields above.
  }

  getDefinitions(): readonly TrickDefinition[] {
    return TRICK_DEFINITIONS;
  }

  /** Clear all active tricks, combo windows and accumulated yaw. */
  reset(): void {
    this.flip = null;
    this.grab = null;
    this.queuedFlip = null;
    this.yawAccum = 0;
    this.nextSeq = 0;
  }

  /**
   * Cancel active attempts (grind entry / bail / reset) without scoring.
   * Also clears accumulated yaw so a later air attempt starts from zero.
   */
  cancelAir(): void {
    this.flip = null;
    this.grab = null;
    this.queuedFlip = null;
    this.yawAccum = 0;
  }

  /**
   * Advance one fixed step.
   * When ctx.airborne is false all active attempts and accumulated yaw are cancelled
   * without scoring and an empty output is returned (failed=false).
   */
  step(dt: number, ctx: TrickInputContext): TrickEngineOutput {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const out = createOutput();

    if (!ctx.airborne) {
      this.cancelAir();
      return out;
    }

    const yawStep = Number.isFinite(ctx.yawDelta) ? ctx.yawDelta : 0;
    const airTime = Number.isFinite(ctx.airTime) ? ctx.airTime : 0;
    this.yawAccum += yawStep;

    const pressed = ctx.input.pressed;
    const pressedKick = pressed.has('kickflip');
    const pressedHeel = pressed.has('heelflip');
    const pressedShove = pressed.has('shoveit');

    // --- 1. Flip / shove / combo recognition ---------------------------------
    if (this.flip) {
      // Only a partner press inside the combo window can upgrade the running trick.
      const upgradeId = this.comboUpgradeFor(this.flip, pressedKick, pressedHeel, pressedShove);
      if (upgradeId) {
        const def = requireDefinition(upgradeId);
        this.flip.defId = def.id;
        this.flip.elapsed = 0;
        this.flip.duration = def.duration;
        this.flip.startAirTime = airTime;
        this.flip.comboBase = null;
        this.flip.comboTimeLeft = 0;
        this.queuedFlip = null;
        out.started.push(this.activeState(this.flip));
      } else if (pressedKick || pressedHeel || pressedShove) {
        // THPS-style trick storage: remember one follow-up flip/shove pressed
        // while a flip is running; it starts the moment the active flip completes
        // if enough air remains to reach the late-catch threshold.
        this.queuedFlip = { kick: pressedKick, heel: pressedHeel, shove: pressedShove, steer: ctx.steer };
      }
    } else if (
      (pressedKick || pressedHeel || pressedShove) &&
      this.activeCount() < TRICKS.maxActiveTricks
    ) {
      const rec = this.startFlip(pressedKick, pressedHeel, pressedShove, ctx.steer, airTime);
      this.flip = rec;
      out.started.push(this.activeState(rec));
    }

    // --- 2. Grab: start / variant switch / release ---------------------------
    if (ctx.grabbing) {
      const wantId = ctx.steer < MELON_STEER ? 'melon' : 'indy';
      if (this.grab) {
        if (this.grab.defId !== wantId) {
          // Steering switches Indy <-> Melon while held; held time is preserved.
          requireDefinition(wantId);
          this.grab.defId = wantId;
        }
      } else if (this.activeCount() < TRICKS.maxActiveTricks) {
        const def = requireDefinition(wantId);
        const rec: ActiveRecord = {
          kind: 'grab',
          defId: def.id,
          elapsed: 0,
          duration: 0,
          startAirTime: airTime,
          comboBase: null,
          comboTimeLeft: 0,
          yaw: 0,
          seq: this.nextSeq++,
        };
        this.grab = rec;
        out.started.push(this.activeState(rec));
      }
    } else if (this.grab) {
      const rec = this.grab;
      this.grab = null;
      const def = requireDefinition(rec.defId);
      if (rec.elapsed >= TRICKS.grabMinTime - TIME_EPS) {
        const quality = grabHoldQuality(rec.elapsed);
        const points = Math.round(def.baseScore * rec.elapsed * quality);
        out.completed.push(this.completedState(rec, def, quality, points));
      } else {
        out.missed.push(this.missedState(rec, def));
      }
    }

    // --- 3. Advance timelines ------------------------------------------------
    if (this.flip) {
      const rec = this.flip;
      rec.elapsed += safeDt;
      rec.yaw += yawStep;
      if (rec.comboTimeLeft > 0) {
        rec.comboTimeLeft = Math.max(0, rec.comboTimeLeft - safeDt);
      }
      const def = requireDefinition(rec.defId);
      const fullyRotated = rec.elapsed >= def.duration - TIME_EPS;
      // Never complete before a minimal amount of real air time has elapsed.
      const caught = airTime >= TRICKS.earlyFlipMinAirTime - TIME_EPS;
      if (fullyRotated && caught) {
        const quality = flipTimingQuality(rec.startAirTime, def.duration);
        const points = Math.round(def.baseScore * quality);
        out.completed.push(this.completedState(rec, def, quality, points));
        this.flip = null;
      }
    }
    // --- 3b. Start a queued follow-up flip once the active one completes -----
    if (!this.flip && this.queuedFlip) {
      const q = this.queuedFlip;
      this.queuedFlip = null;
      if (this.activeCount() < TRICKS.maxActiveTricks && this.queuedFlipFits(q, ctx.timeToLand)) {
        const rec = this.startFlip(q.kick, q.heel, q.shove, q.steer, airTime);
        // Buffered follow-ups are separate tricks (no retroactive combo upgrade).
        rec.comboBase = null;
        rec.comboTimeLeft = 0;
        this.flip = rec;
        out.started.push(this.activeState(rec));
      }
    }
    if (this.grab) {
      this.grab.elapsed += safeDt;
      this.grab.yaw += yawStep;
    }

    out.active = this.primarySnapshot();
    out.failed = false;
    return out;
  }

  /**
   * Resolve a landing. Call this INSTEAD of step() on the landing tick (before any
   * step with airborne=false), otherwise active tricks and yaw have already been cancelled.
   *
   * - clean=false: every active trick becomes missed, any snapped rotation is marked
   *   missed (never scored), failed=true, completed=[].
   * - clean=true: an active grab with held >= grabMinTime completes, a shorter grab is
   *   dropped; an active flip/shove at >= lateCatchMinProgress completes with reduced
   *   late-catch quality, otherwise it is missed and sets failed=true; nonzero net yaw
   *   rounds to the nearest 180 and adds a landed FS/BS rotation trick.
   *   Tricks completed earlier in flight were already returned by step() and are not
   *   returned again (prevents double scoring). Queued follow-ups not yet started are
   *   discarded on landing.
   */
  land(clean: boolean): TrickEngineOutput {
    const out = createOutput();
    const flip = this.flip;
    const grab = this.grab;
    const yaw = this.yawAccum;

    this.flip = null;
    this.grab = null;
    this.queuedFlip = null;
    this.yawAccum = 0;

    // Defensive: non-finite yaw can never create a rotation trick.
    const safeYaw = Number.isFinite(yaw) ? yaw : 0;
    const signedTurns = Math.round(safeYaw / Math.PI);
    const turns = Math.abs(signedTurns);
    const rotationDef =
      turns >= 1
        ? requireDefinition(
            `${signedTurns > 0 ? 'frontside' : 'backside'}-${rotationTier(turns)}`,
          )
        : null;

    if (!clean) {
      if (flip) out.missed.push(this.missedState(flip, requireDefinition(flip.defId)));
      if (grab) out.missed.push(this.missedState(grab, requireDefinition(grab.defId)));
      if (rotationDef) out.missed.push(rotationState(rotationDef, 'missed', 0, 0, safeYaw));
      out.active = null;
      out.failed = true;
      return out;
    }

    let failed = false;

    if (flip) {
      // Still active at landing => timeline did not finish before touchdown.
      // A flip that is nearly complete earns a reduced-quality late catch
      // instead of slamming, keeping trick chains alive (OlliOlli-style
      // "reward clean, don't punish near-misses with a full bail").
      const def = requireDefinition(flip.defId);
      const progress = def.duration > 0 ? flip.elapsed / def.duration : 1;
      if (def.duration > 0 && progress >= TRICKS.lateCatchMinProgress - TIME_EPS) {
        const quality = round4(flipTimingQuality(flip.startAirTime, def.duration) * TRICKS.lateCatchQuality);
        const points = Math.round(def.baseScore * quality);
        out.completed.push(this.completedState(flip, def, quality, points));
      } else {
        out.missed.push(this.missedState(flip, def));
        failed = true;
      }
    }

    if (grab) {
      const def = requireDefinition(grab.defId);
      if (grab.elapsed >= TRICKS.grabMinTime - TIME_EPS) {
        const quality = grabHoldQuality(grab.elapsed);
        const points = Math.round(def.baseScore * grab.elapsed * quality);
        out.completed.push(this.completedState(grab, def, quality, points));
      } else {
        out.missed.push(this.missedState(grab, def));
      }
    }

    if (rotationDef) {
      const extraTurns = turns > 3 ? turns - 3 : 0;
      // 180/360/540 use quality 1.0; 720+ (no dedicated definition) scales quality by +0.5 per extra 180.
      const quality = round4(1 + extraTurns * EXTRA_ROTATION_QUALITY_STEP);
      const points = Math.round(rotationDef.baseScore * quality);
      out.completed.push(rotationState(rotationDef, 'landed', quality, points, safeYaw));
    }

    out.active = null;
    out.failed = failed;
    return out;
  }

  /** Snapshot of active tricks in start order (fresh frozen copies). */
  getActive(): readonly TrickState[] {
    const recs: ActiveRecord[] = [];
    if (this.flip) recs.push(this.flip);
    if (this.grab) recs.push(this.grab);
    recs.sort((a, b) => a.seq - b.seq);
    return Object.freeze(recs.map((rec) => this.activeState(rec)));
  }

  /** Active flip/shove if present, else active grab, else null (fresh frozen copy). */
  getPrimary(): TrickState | null {
    return this.primarySnapshot();
  }

  /** Net air yaw accumulated since takeoff / last resolution (radians). */
  getAccumulatedYaw(): number {
    return this.yawAccum;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private activeCount(): number {
    return (this.flip ? 1 : 0) + (this.grab ? 1 : 0);
  }

  private resolveFlipChoice(
    kick: boolean,
    heel: boolean,
    shove: boolean,
    steer: number,
  ): { defId: string; comboBase: ComboBase | null } {
    if (shove && (kick || heel)) {
      // Same-tick combos: kick+shove -> 360 Flip (kick wins if all three are pressed).
      return { defId: kick ? '360-flip' : 'varial-kickflip', comboBase: null };
    }
    if (kick) return { defId: 'kickflip', comboBase: 'kickflip' };
    if (heel) return { defId: 'heelflip', comboBase: 'heelflip' };
    return {
      defId: Math.abs(steer) > SHOVE_FRONTSIDE_STEER ? 'frontside-shove-it' : 'pop-shove-it',
      comboBase: 'shoveit',
    };
  }

  private queuedFlipFits(q: QueuedFlip, timeToLand: number | undefined): boolean {
    if (timeToLand === undefined || !Number.isFinite(timeToLand)) return true;
    const choice = this.resolveFlipChoice(q.kick, q.heel, q.shove, q.steer);
    const def = requireDefinition(choice.defId);
    const needed = def.duration * TRICKS.lateCatchMinProgress;
    return timeToLand + TIME_EPS >= needed;
  }

  private startFlip(
    kick: boolean,
    heel: boolean,
    shove: boolean,
    steer: number,
    airTime: number,
  ): ActiveRecord {
    const { defId, comboBase } = this.resolveFlipChoice(kick, heel, shove, steer);
    const def = requireDefinition(defId);
    return {
      kind: 'flip',
      defId: def.id,
      elapsed: 0,
      duration: def.duration,
      startAirTime: airTime,
      comboBase,
      comboTimeLeft: comboBase ? TRICKS.comboInputWindow : 0,
      yaw: 0,
      seq: this.nextSeq++,
    };
  }

  private comboUpgradeFor(
    rec: ActiveRecord,
    kick: boolean,
    heel: boolean,
    shove: boolean,
  ): string | null {
    if (!rec.comboBase || rec.comboTimeLeft <= 0) return null;
    if (rec.comboBase === 'shoveit') {
      if (kick) return '360-flip';
      if (heel) return 'varial-kickflip';
      return null;
    }
    if (rec.comboBase === 'kickflip') return shove ? '360-flip' : null;
    if (rec.comboBase === 'heelflip') return shove ? 'varial-kickflip' : null;
    return null;
  }

  private primarySnapshot(): TrickState | null {
    if (this.flip) return this.activeState(this.flip);
    if (this.grab) return this.activeState(this.grab);
    return null;
  }

  private activeState(rec: ActiveRecord): TrickState {
    const def = requireDefinition(rec.defId);
    const timed = rec.kind === 'flip' && def.duration > 0;
    const progress = timed ? clamp01(rec.elapsed / def.duration) : 0;
    return Object.freeze({
      defId: def.id,
      name: def.name,
      category: def.category,
      baseScore: def.baseScore,
      status: 'active' as const,
      elapsed: rec.elapsed,
      duration: def.duration,
      progress,
      flipProgress: timed && def.flipTurns > 0 ? progress : 0,
      shoveProgress: timed && def.shoveTurns > 0 ? progress : 0,
      quality: 0,
      points: 0,
      rotationYaw: rec.yaw,
      caught: false,
    });
  }

  private completedState(
    rec: ActiveRecord,
    def: TrickDefinition,
    quality: number,
    points: number,
  ): TrickState {
    const timed = rec.kind === 'flip' && def.duration > 0;
    return Object.freeze({
      defId: def.id,
      name: def.name,
      category: def.category,
      baseScore: def.baseScore,
      status: 'landed' as const,
      elapsed: rec.elapsed,
      duration: def.duration,
      progress: timed ? 1 : 0,
      flipProgress: timed && def.flipTurns > 0 ? 1 : 0,
      shoveProgress: timed && def.shoveTurns > 0 ? 1 : 0,
      quality,
      points,
      rotationYaw: rec.yaw,
      caught: true,
    });
  }

  private missedState(rec: ActiveRecord, def: TrickDefinition): TrickState {
    const timed = rec.kind === 'flip' && def.duration > 0;
    const progress = timed ? clamp01(rec.elapsed / def.duration) : 0;
    return Object.freeze({
      defId: def.id,
      name: def.name,
      category: def.category,
      baseScore: def.baseScore,
      status: 'missed' as const,
      elapsed: rec.elapsed,
      duration: def.duration,
      progress,
      flipProgress: timed && def.flipTurns > 0 ? progress : 0,
      shoveProgress: timed && def.shoveTurns > 0 ? progress : 0,
      quality: 0,
      points: 0,
      rotationYaw: rec.yaw,
      caught: false,
    });
  }
}
