/**
 * GRIPTAPE — ScoringSystem
 *
 * Event-driven combo / scoring state machine. Owns the authoritative run score,
 * the currently building combo, grace timers and continuous grind/manual accrual.
 *
 * FORMULAS
 * -------
 * - Entry points: `floor(rawPoints × repeatFactor)` (min 1 for positive trick base),
 *   where `repeatFactor = max(0.15, repeatPenalty ^ priorSameTrickCountInCombo)`.
 *   Repeats still add an entry and grow the multiplier.
 * - Multiplier: `min(maxMultiplier, 1 + multiplierStep × entries.length)` (1.5, 2.0, 2.5, … capped 12).
 * - Variety bonus: `min(maxVarietyBonus, varietyBonus × (distinctCategories − 1))` (0.2 / 0.4 / 0.6 cap).
 * - Combo score: `round(sum(entry.points) × multiplier × (1 + varietyBonus))`.
 * - Grind accrual: per-tick `grindScorePerSecond × trickRateMul`, applied through the entry's
 *   repeat factor; entry.points grow live. `grind:end` only true-ups the elapsed time
 *   (never double counts).
 * - Manual accrual: `MANUAL.manualScoreRate` / `MANUAL.noseScoreRate` per tick (an override of
 *   `SCORING.manualScorePerSecond` shifts both rates by the override delta), same repeat factor.
 * - Grace / banking: clean `player:land` (with an active combo), successful `manual:end` and
 *   successful `grind:end` all start a `landingGrace` timer. The timer only counts down while
 *   the combo is active and not in `grind`/`manual`/`tricks` (airborne) phase; during
 *   grind/manual/trick phases `timer` is held at `maxTimer`. When it reaches 0 the combo banks.
 *
 * BALL / PENALTY
 * --------------
 * - `player:bail` always deducts `floor(bailPenalty × comboBailPenaltyFactor)` from `totalScore`
 *   (floored at 0) and adds the actually deducted amount to `state.bailPenalty`. If a combo was
 *   active it is discarded and `combo:lost` is emitted with the combo score that was at risk.
 * - `player:reset` is intentionally ignored: auto-bail recovery keeps the run score. Only
 *   `resetRun()` (new run) clears stats.
 */
import type {
  ComboEntry,
  ComboState,
  EventBusLike,
  GameEvent,
  GrindTrickId,
  ScoreState,
  TrickCategory,
} from '../contracts';
import { GRIND, MANUAL, SCORING } from '../config/tuning';

// ---------------------------------------------------------------------------
// Public tuning / helper types
// ---------------------------------------------------------------------------

/** Writable/number-widened mirror of `SCORING`. `typeof SCORING` is assignable to it. */
export interface ScoringTuning {
  multiplierStep: number;
  maxMultiplier: number;
  comboBankDelay: number;
  landingGrace: number;
  grindScorePerSecond: number;
  manualScorePerSecond: number;
  grindDifficultyBonus: readonly number[];
  repeatPenalty: number;
  varietyBonus: number;
  maxVarietyBonus: number;
  cleanLandingBonus: number;
  perfectLandingBonus: number;
  bailPenalty: number;
  comboBailPenaltyFactor: number;
  gapBaseScore: number;
  trickCountBonus: number;
  xpPerScore: number;
  xpPerChallenge: number;
}

export type ScoringTuningOverrides = Partial<ScoringTuning>;

/** Per-grind-trick base points and accrual rate multiplier (event lacks target difficulty). */
export interface GrindTrickInfo {
  readonly name: string;
  readonly base: number;
  readonly rateMul: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const BASE_TUNING: ScoringTuning = { ...SCORING };

/** Repeated tricks never drop below 15% of their raw value. */
export const REPEAT_PENALTY_FLOOR = 0.15;

/** Hard ceiling for a single entry so absurd input cannot overflow totals. */
const MAX_ENTRY_POINTS = 1_000_000_000;

/** Absorbs float drift from 120 Hz accumulation before flooring. */
const FLOOR_EPSILON = 1e-6;
const ROUND_EPSILON = 1e-9;
const TIMER_EPSILON = 1e-9;

const TRICK_CATEGORIES: readonly TrickCategory[] = [
  'flip', 'shove', 'grab', 'grind', 'manual', 'rotation', 'ollie', 'gap',
];
const CATEGORY_SET: ReadonlySet<string> = new Set<string>(TRICK_CATEGORIES);

/**
 * Small grind-trick table used because `grind:start` carries no target difficulty
 * or base score. Rate = SCORING.grindScorePerSecond × rateMul.
 */
export const GRIND_TRICK_INFO: Readonly<Record<GrindTrickId, GrindTrickInfo>> = {
  '50-50': { name: '50-50', base: 25, rateMul: 1 },
  boardslide: { name: 'Boardslide', base: 30, rateMul: 1.15 },
  nosegrind: { name: 'Nosegrind', base: 35, rateMul: 1.25 },
  'five-0': { name: '5-0 Grind', base: 30, rateMul: 1.15 },
  crooked: { name: 'Crooked Grind', base: 40, rateMul: 1.3 },
};
const DEFAULT_GRIND_INFO: GrindTrickInfo = { name: 'Grind', base: 25, rateMul: 1 };

// ---------------------------------------------------------------------------
// Pure helpers (exported for UI / Game / tests)
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Floor a computed score value with a tiny epsilon so 240×(1/120) sums stay exact. */
function floorPoints(value: number): number {
  if (!isFiniteNumber(value) || value <= 0) return 0;
  return Math.floor(value + FLOOR_EPSILON);
}

/** Sanitize raw caller/event points: reject non-finite/non-positive, floor, cap. */
function sanitizePoints(value: number): number {
  if (!isFiniteNumber(value) || value <= 0) return 0;
  return Math.min(MAX_ENTRY_POINTS, Math.floor(value));
}

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback;
  return trimmed.length > 80 ? trimmed.slice(0, 80) : trimmed;
}

function asCategory(value: unknown): TrickCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value) ? (value as TrickCategory) : 'flip';
}

function safeAdd(a: number, b: number): number {
  const sum = a + b;
  if (!isFiniteNumber(sum)) return Number.MAX_SAFE_INTEGER;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(sum));
}

/** Stable key fragment for trick ids / names ("Nose Manual" → "nose-manual"). */
export function normalizeTrickKey(value: string): string {
  if (typeof value !== 'string') return '';
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function entryKey(category: TrickCategory, id: string): string {
  return `${category}:${normalizeTrickKey(id) || 'entry'}`;
}

/** Cumulative repeat factor: `max(0.15, repeatPenalty ^ repeatCount)`. */
export function repeatFactor(
  repeatCount: number,
  repeatPenalty: number = BASE_TUNING.repeatPenalty,
): number {
  const n = isFiniteNumber(repeatCount) ? Math.max(0, Math.floor(repeatCount)) : 0;
  if (n === 0) return 1;
  const p = clampNumber(isFiniteNumber(repeatPenalty) ? repeatPenalty : BASE_TUNING.repeatPenalty, 0, 1);
  return Math.max(REPEAT_PENALTY_FLOOR, Math.pow(p, n));
}

/** `min(maxMultiplier, 1 + multiplierStep × entryCount)`, never below 1. */
export function calculateMultiplier(
  entryCount: number,
  tuning: Pick<ScoringTuning, 'multiplierStep' | 'maxMultiplier'> = BASE_TUNING,
): number {
  const count = isFiniteNumber(entryCount) ? Math.max(0, Math.floor(entryCount)) : 0;
  const step = isFiniteNumber(tuning.multiplierStep)
    ? Math.max(0, tuning.multiplierStep)
    : BASE_TUNING.multiplierStep;
  const max = isFiniteNumber(tuning.maxMultiplier)
    ? Math.max(1, tuning.maxMultiplier)
    : BASE_TUNING.maxMultiplier;
  return Math.max(1, Math.min(max, 1 + step * count));
}

/** `min(maxVarietyBonus, varietyBonus × (distinctCategories − 1))`. */
export function calculateVarietyBonus(
  entries: readonly Pick<ComboEntry, 'category'>[],
  tuning: Pick<ScoringTuning, 'varietyBonus' | 'maxVarietyBonus'> = BASE_TUNING,
): number {
  const categories = new Set<TrickCategory>();
  for (const entry of entries) categories.add(entry.category);
  const beyondFirst = Math.max(0, categories.size - 1);
  const per = isFiniteNumber(tuning.varietyBonus)
    ? Math.max(0, tuning.varietyBonus)
    : BASE_TUNING.varietyBonus;
  const cap = isFiniteNumber(tuning.maxVarietyBonus)
    ? Math.max(0, tuning.maxVarietyBonus)
    : BASE_TUNING.maxVarietyBonus;
  return Math.min(cap, per * beyondFirst);
}

/** Rounded current combo value: `basePoints × multiplier × (1 + varietyBonus)`. */
export function calculateComboScore(
  combo: Pick<ComboState, 'entries' | 'basePoints' | 'multiplier'>,
  tuning: Pick<ScoringTuning, 'varietyBonus' | 'maxVarietyBonus'> = BASE_TUNING,
): number {
  const base = isFiniteNumber(combo.basePoints) ? Math.max(0, combo.basePoints) : 0;
  const multiplier = isFiniteNumber(combo.multiplier) ? Math.max(1, combo.multiplier) : 1;
  const variety = calculateVarietyBonus(combo.entries, tuning);
  const total = base * multiplier * (1 + variety);
  if (!isFiniteNumber(total)) return Number.MAX_SAFE_INTEGER;
  return Math.round(total + ROUND_EPSILON);
}

function pickNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number = Number.MAX_SAFE_INTEGER,
): number {
  if (!isFiniteNumber(value)) return fallback;
  return clampNumber(value, min, max);
}

function resolveTuning(overrides?: ScoringTuningOverrides): ScoringTuning {
  const o = overrides ?? {};
  const d = BASE_TUNING;
  return {
    multiplierStep: pickNumber(o.multiplierStep, d.multiplierStep, 0),
    maxMultiplier: pickNumber(o.maxMultiplier, d.maxMultiplier, 1),
    comboBankDelay: pickNumber(o.comboBankDelay, d.comboBankDelay, 0),
    landingGrace: pickNumber(o.landingGrace, d.landingGrace, 0),
    grindScorePerSecond: pickNumber(o.grindScorePerSecond, d.grindScorePerSecond, 0),
    manualScorePerSecond: pickNumber(o.manualScorePerSecond, d.manualScorePerSecond, 0),
    grindDifficultyBonus: Array.isArray(o.grindDifficultyBonus)
      ? [...o.grindDifficultyBonus]
      : d.grindDifficultyBonus,
    repeatPenalty: pickNumber(o.repeatPenalty, d.repeatPenalty, 0, 1),
    varietyBonus: pickNumber(o.varietyBonus, d.varietyBonus, 0),
    maxVarietyBonus: pickNumber(o.maxVarietyBonus, d.maxVarietyBonus, 0),
    cleanLandingBonus: pickNumber(o.cleanLandingBonus, d.cleanLandingBonus, 0),
    perfectLandingBonus: pickNumber(o.perfectLandingBonus, d.perfectLandingBonus, 0),
    bailPenalty: pickNumber(o.bailPenalty, d.bailPenalty, 0),
    comboBailPenaltyFactor: pickNumber(o.comboBailPenaltyFactor, d.comboBailPenaltyFactor, 0),
    gapBaseScore: pickNumber(o.gapBaseScore, d.gapBaseScore, 0),
    trickCountBonus: pickNumber(o.trickCountBonus, d.trickCountBonus, 0),
    xpPerScore: pickNumber(o.xpPerScore, d.xpPerScore, 0),
    xpPerChallenge: pickNumber(o.xpPerChallenge, d.xpPerChallenge, 0),
  };
}

function createEmptyCombo(): ComboState {
  return {
    active: false,
    phase: 'none',
    entries: [],
    basePoints: 0,
    multiplier: 1,
    timer: 0,
    maxTimer: 0,
    grindSeconds: 0,
    manualSeconds: 0,
    airSeconds: 0,
    lastCategory: null,
  };
}

function createEmptyScoreState(): ScoreState {
  return {
    totalScore: 0,
    bestCombo: 0,
    bestSingleTrick: 0,
    combo: createEmptyCombo(),
    lastBanked: null,
    bailPenalty: 0,
    tricksLanded: 0,
  };
}

// ---------------------------------------------------------------------------
// Event payload aliases
// ---------------------------------------------------------------------------

type TrickCompletedEvent = Extract<GameEvent, { type: 'trick:completed' }>;
type GrindStartEvent = Extract<GameEvent, { type: 'grind:start' }>;
type GrindEndEvent = Extract<GameEvent, { type: 'grind:end' }>;
type ManualStartEvent = Extract<GameEvent, { type: 'manual:start' }>;
type ManualEndEvent = Extract<GameEvent, { type: 'manual:end' }>;
type LandEvent = Extract<GameEvent, { type: 'player:land' }>;
type BailEvent = Extract<GameEvent, { type: 'player:bail' }>;

/** Internal handle for a grind/manual entry whose points grow in `tick`. */
interface ActiveAccrual {
  entry: ComboEntry;
  rawBase: number;
  accruedRaw: number;
  factor: number;
  /** Un-penalised points per second. */
  ratePerSecond: number;
  /** Maximum seconds of accrual credited (GRIND.maxGrindTime / MANUAL.maxManualTime). */
  maxDuration: number;
}

// ---------------------------------------------------------------------------
// ScoringSystem
// ---------------------------------------------------------------------------

export class ScoringSystem {
  private readonly events: EventBusLike;
  private readonly tuning: ScoringTuning;
  private readonly state: ScoreState;
  /** Occurrence count per combo entry key (category + trick id/name) for repeat penalties. */
  private readonly repeatCounts = new Map<string, number>();
  private activeGrind: ActiveAccrual | null = null;
  private activeManual: ActiveAccrual | null = null;
  /** Simulation clock advanced only by `tick(dt)`, used for `lastBanked.at`. */
  private clock = 0;
  /**
   * Clock of the most recent clean landing (or -1). Tricks completed at that exact
   * clock — i.e. in the same fixed step, before any tick or jump — were created by
   * the landing itself (rotation bonuses), so they keep/enter 'landing' phase.
   */
  private cleanLandClock = -1;
  private unsubscribers: (() => void)[] = [];
  private disposed = false;

  constructor(events: EventBusLike, opts?: { tuning?: ScoringTuningOverrides }) {
    this.events = events;
    this.tuning = resolveTuning(opts?.tuning);
    this.state = createEmptyScoreState();

    // NOTE: never subscribe to our own `combo:banked` / `combo:lost`, nor to
    // `player:reset` (auto-bail recovery keeps the run score; only resetRun clears it).
    this.unsubscribers = [
      events.on('trick:completed', (e) => this.onTrickCompleted(e)),
      events.on('grind:start', (e) => this.onGrindStart(e)),
      events.on('grind:end', (e) => this.onGrindEnd(e)),
      events.on('manual:start', (e) => this.onManualStart(e)),
      events.on('manual:end', (e) => this.onManualEnd(e)),
      events.on('player:land', (e) => this.onLand(e)),
      events.on('player:jump', () => this.onJump()),
      events.on('player:bail', (e) => this.onBail(e)),
    ];
  }

  private get combo(): ComboState {
    return this.state.combo;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Advance simulation by `dt` seconds: grows grind/manual entries and counts
   * down the landing-grace timer, banking the combo when it expires.
   */
  tick(dt: number): void {
    if (this.disposed) return;
    if (!isFiniteNumber(dt) || dt <= 0) return;
    this.clock += dt;

    const c = this.combo;
    if (!c.active) return;

    if (this.activeGrind) {
      this.accrue(this.activeGrind, dt);
      c.grindSeconds += dt;
      return;
    }

    if (this.activeManual) {
      this.accrue(this.activeManual, dt);
      c.manualSeconds += dt;
      return;
    }

    if (c.phase === 'landing') {
      c.timer = Math.max(0, c.timer - dt);
      if (c.timer <= TIMER_EPSILON) {
        c.timer = 0;
        this.bankCurrentCombo();
      }
    }
  }

  /** Read-only live view of the run score and current combo. Do not mutate. */
  getState(): Readonly<ScoreState> {
    return this.state;
  }

  /** Current value of the active combo (0 when inactive): rounded base × mult × (1 + variety). */
  getComboScore(): number {
    if (!this.combo.active) return 0;
    return calculateComboScore(this.combo, this.tuning);
  }

  /** Clear the run score, stats, penalties and any active combo. Emits nothing. Clock is preserved. */
  resetRun(): void {
    this.activeGrind = null;
    this.activeManual = null;
    this.cleanLandClock = -1;
    this.repeatCounts.clear();
    this.state.totalScore = 0;
    this.state.bestCombo = 0;
    this.state.bestSingleTrick = 0;
    this.state.lastBanked = null;
    this.state.bailPenalty = 0;
    this.state.tricksLanded = 0;
    this.clearCombo();
  }

  /**
   * Add a gap bonus as a `gap`-category combo entry. `emit` (default true) emits a
   * `ui:toast` ("<label> +<points>"); no fake `trick:completed` event is emitted.
   */
  addGapBonus(label: string, points: number, emit: boolean = true): void {
    if (this.disposed) return;
    const raw = sanitizePoints(points);
    if (raw <= 0) return;
    const safeLabel = cleanName(label, 'Gap');
    this.addTrickEntry(safeLabel, 'gap', raw);
    if (emit !== false) {
      this.emit('ui:toast', {
        type: 'ui:toast',
        text: `${safeLabel} +${raw}`,
        tone: 'success',
        duration: 1.6,
      });
    }
  }

  /** Directly add a combo entry (e.g. gaps, scripted bonuses). Invalid points are ignored. */
  addTrickEntry(name: string, category: TrickCategory, points: number): void {
    if (this.disposed) return;
    const raw = sanitizePoints(points);
    if (raw <= 0) return;
    const safeName = cleanName(name, 'Trick');
    const cat = asCategory(category);
    const trickId = normalizeTrickKey(safeName) || 'trick';
    const key = entryKey(cat, trickId);
    this.appendEntry(key, trickId, safeName, cat, raw);
    this.enterTrickPhase();
  }

  /** Force-bank the active combo immediately (no-op when inactive). Emits `combo:banked`. */
  bankCombo(): void {
    if (this.disposed) return;
    this.bankCurrentCombo();
  }

  /**
   * Cancel the active combo without banking it (e.g. returning to a session marker).
   * - `penalty = false` (default): discard silently — no penalty, no events.
   * - `penalty = true`: forfeit like a bail (penalty deducted, `combo:lost` emitted).
   * No-op when no combo is active.
   */
  cancelCombo(penalty: boolean = false, reason: string = 'cancelled'): void {
    if (this.disposed) return;
    if (!this.combo.active) return;
    if (penalty) {
      this.loseCombo(reason);
      return;
    }
    this.clearCombo();
  }

  /**
   * Forfeit the active combo without a `player:bail` event: clears the combo,
   * applies the bail penalty (floor 0) and emits `combo:lost` with the points at risk.
   * No-op when no combo is active.
   */
  loseCombo(reason: string = 'bail'): void {
    if (this.disposed) return;
    if (!this.combo.active) return;
    const atRisk = calculateComboScore(this.combo, this.tuning);
    this.applyBailPenalty();
    this.clearCombo();
    this.emit('combo:lost', { type: 'combo:lost', points: atRisk, reason: this.cleanReason(reason) });
  }

  /** Unsubscribe from the EventBus and make the system inert. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const offs = this.unsubscribers;
    this.unsubscribers = [];
    for (const off of offs) {
      try {
        off();
      } catch {
        // A custom bus may throw if already cleared; disposal must still finish.
      }
    }
    this.activeGrind = null;
    this.activeManual = null;
  }

  // -------------------------------------------------------------------------
  // Event handlers
  // -------------------------------------------------------------------------

  private onTrickCompleted(e: TrickCompletedEvent): void {
    if (this.disposed) return;
    const raw = sanitizePoints(e.points);
    if (raw <= 0) return;

    const name = cleanName(e.name, 'Trick');
    const idSource = cleanName(e.definitionId, '') || cleanName(e.trickId, '') || name;
    const trickId = normalizeTrickKey(idSource) || normalizeTrickKey(name) || 'trick';
    const category = asCategory(e.category);
    const key = entryKey(category, idSource);

    this.appendEntry(key, trickId, name, category, raw);
    this.enterTrickPhase();
  }

  private onGrindStart(e: GrindStartEvent): void {
    if (this.disposed) return;
    const rawTrick = typeof e.trick === 'string' ? e.trick.trim() : '';
    const trickId = normalizeTrickKey(rawTrick) || '50-50';
    const table = GRIND_TRICK_INFO as Readonly<Record<string, GrindTrickInfo | undefined>>;
    const info = table[trickId] ?? { ...DEFAULT_GRIND_INFO, name: cleanName(rawTrick, 'Grind') };
    const rawBase = sanitizePoints(info.base);
    const rate = Math.max(0, this.tuning.grindScorePerSecond * info.rateMul);

    // A new grind supersedes any previous grind/manual still marked active; its
    // entry keeps the points already accrued.
    this.activeGrind = null;
    this.activeManual = null;
    this.cleanLandClock = -1;

    const key = entryKey('grind', trickId);
    const { entry, factor } = this.appendEntry(key, trickId, cleanName(info.name, 'Grind'), 'grind', rawBase);
    this.activeGrind = {
      entry,
      rawBase,
      accruedRaw: 0,
      factor,
      ratePerSecond: rate,
      maxDuration: GRIND.maxGrindTime,
    };
    this.combo.phase = 'grind';
    this.resetTimer(this.tuning.landingGrace);
  }

  private onGrindEnd(e: GrindEndEvent): void {
    if (this.disposed) return;
    const active = this.activeGrind;
    if (!active) return; // already cleared by bail/reset, or a stale event
    this.activeGrind = null;

    if (e.success) {
      // True-up from the authoritative duration (never reduces ticked accrual, so no double count).
      this.trueUpAccrual(active, e.duration);
      this.updateAccrualEntry(active);
      this.refreshDerived();
      this.beginGrace();
    } else {
      this.updateAccrualEntry(active);
      this.refreshDerived();
      // Failure is followed by player:bail, which loses the combo. In the meantime
      // hold the combo unbankable (timer 0, not in 'landing').
      this.combo.phase = 'tricks';
      this.combo.timer = 0;
    }
  }

  private onManualStart(e: ManualStartEvent): void {
    if (this.disposed) return;
    const isNose = e.kind === 'nose';
    const trickId = isNose ? 'nose-manual' : 'manual';
    const name = isNose ? 'Nose Manual' : 'Manual';
    // SCORING has one manual rate while MANUAL holds the real-time manual/nose rates.
    // Default to MANUAL's rates; an override of tuning.manualScorePerSecond shifts both.
    const baseRate = isNose ? MANUAL.noseScoreRate : MANUAL.manualScoreRate;
    const rateOffset = this.tuning.manualScorePerSecond - BASE_TUNING.manualScorePerSecond;
    const rate = Math.max(0, baseRate + rateOffset);

    this.activeGrind = null;
    this.activeManual = null;
    this.cleanLandClock = -1;

    const key = entryKey('manual', trickId);
    const { entry, factor } = this.appendEntry(key, trickId, name, 'manual', 0);
    this.activeManual = {
      entry,
      rawBase: 0,
      accruedRaw: 0,
      factor,
      ratePerSecond: rate,
      maxDuration: MANUAL.maxManualTime,
    };
    this.combo.phase = 'manual';
    this.resetTimer(this.tuning.landingGrace);
  }

  private onManualEnd(e: ManualEndEvent): void {
    if (this.disposed) return;
    const active = this.activeManual;
    if (!active) return;
    this.activeManual = null;

    if (e.success) {
      this.trueUpAccrual(active, e.duration);
      this.updateAccrualEntry(active);
      this.refreshDerived();
      this.beginGrace();
    } else {
      this.updateAccrualEntry(active);
      this.refreshDerived();
      this.combo.phase = 'tricks';
      this.combo.timer = 0;
    }
  }

  private onJump(): void {
    if (this.disposed) return;
    // Jumping closes the "tricks created by the landing" window.
    this.cleanLandClock = -1;
  }

  private onLand(e: LandEvent): void {
    if (this.disposed) return;
    const c = this.combo;
    if (e.clean !== true) return; // dirty landing is followed by player:bail

    // Remember the landing instant even when no combo is active yet: a rotation
    // trick emitted right after this event (same step) starts in 'landing' phase.
    this.cleanLandClock = this.clock;
    if (!c.active) return;

    // A landing on the ground supersedes any stale grind/manual accrual.
    this.activeGrind = null;
    this.activeManual = null;
    const air = isFiniteNumber(e.airTime) && e.airTime > 0 ? e.airTime : 0;
    c.airSeconds += air;
    this.beginGrace();
  }

  private onBail(e: BailEvent): void {
    if (this.disposed) return;
    const wasActive = this.combo.active;
    const atRisk = wasActive ? calculateComboScore(this.combo, this.tuning) : 0;
    // A bail always costs the penalty (floor 0), even when no combo was building.
    this.applyBailPenalty();
    this.clearCombo();
    if (wasActive) {
      this.emit('combo:lost', { type: 'combo:lost', points: atRisk, reason: this.cleanReason(e.reason) });
    }
  }

  /** Deduct the bail penalty from totalScore (floor 0) and track it; returns the amount deducted. */
  private applyBailPenalty(): number {
    const nominal = this.tuning.bailPenalty * this.tuning.comboBailPenaltyFactor;
    const penalty = isFiniteNumber(nominal) && nominal > 0 ? Math.floor(nominal) : 0;
    const applied = Math.min(Math.max(0, this.state.totalScore), penalty);
    this.state.totalScore = Math.max(0, this.state.totalScore - applied);
    this.state.bailPenalty += applied;
    return applied;
  }

  private cleanReason(reason: unknown): string {
    return typeof reason === 'string' && reason.length > 0 ? reason : 'bail';
  }

  // -------------------------------------------------------------------------
  // Combo phase helpers
  // -------------------------------------------------------------------------

  /** Clean landing / successful manual or grind exit starts the landing grace window. */
  private beginGrace(): void {
    if (!this.combo.active) return;
    this.combo.phase = 'landing';
    this.resetTimer(this.tuning.landingGrace);
  }

  private resetTimer(seconds: number): void {
    const grace = isFiniteNumber(seconds) && seconds > 0 ? seconds : 0;
    this.combo.timer = grace;
    this.combo.maxTimer = grace;
  }

  /**
   * A trick/gap entry puts the combo in 'tricks' (held timer) unless inside
   * grind/manual, or unless it was completed at the exact instant of a clean
   * landing (same fixed step, e.g. rotation bonuses from TrickEngine.land):
   * then the skater is already on the ground and the combo stays in 'landing'
   * so the grace timer can run and bank it.
   */
  private enterTrickPhase(): void {
    const c = this.combo;
    if (this.activeGrind) {
      c.phase = 'grind';
      return;
    }
    if (this.activeManual) {
      c.phase = 'manual';
      return;
    }
    c.phase = this.cleanLandClock >= 0 && this.cleanLandClock === this.clock ? 'landing' : 'tricks';
    this.resetTimer(this.tuning.landingGrace);
  }

  // -------------------------------------------------------------------------
  // Entry / combo mutation internals
  // -------------------------------------------------------------------------

  private ensureCombo(): void {
    if (!this.combo.active) this.startCombo();
  }

  private startCombo(): void {
    const c = this.combo;
    c.active = true;
    c.phase = 'none';
    c.entries = [];
    c.basePoints = 0;
    c.multiplier = 1;
    c.timer = 0;
    c.maxTimer = 0;
    c.grindSeconds = 0;
    c.manualSeconds = 0;
    c.airSeconds = 0;
    c.lastCategory = null;
    this.repeatCounts.clear();
    this.activeGrind = null;
    this.activeManual = null;
  }

  private clearCombo(): void {
    const c = this.combo;
    c.active = false;
    c.phase = 'none';
    c.entries = [];
    c.basePoints = 0;
    c.multiplier = 1;
    c.timer = 0;
    c.maxTimer = 0;
    c.grindSeconds = 0;
    c.manualSeconds = 0;
    c.airSeconds = 0;
    c.lastCategory = null;
    this.repeatCounts.clear();
    this.activeGrind = null;
    this.activeManual = null;
    this.cleanLandClock = -1;
  }

  /**
   * Append an entry to the active combo, applying the repeat penalty.
   * Returns the entry and the repeat factor applied to it (also used for accrual).
   */
  private appendEntry(
    key: string,
    trickId: string,
    name: string,
    category: TrickCategory,
    rawBase: number,
  ): { entry: ComboEntry; factor: number } {
    this.ensureCombo();
    const prior = this.repeatCounts.get(key) ?? 0;
    this.repeatCounts.set(key, prior + 1);
    const factor = repeatFactor(prior, this.tuning.repeatPenalty);
    const points = rawBase > 0 ? Math.max(1, floorPoints(rawBase * factor)) : 0;

    const entry: ComboEntry = { trickId, name, points, category, repeatCount: prior };
    this.combo.entries.push(entry);
    this.combo.lastCategory = category;
    this.refreshDerived();
    return { entry, factor };
  }

  /** Recompute `basePoints` (sum of adjusted entry points) and `multiplier`. */
  private refreshDerived(): void {
    const c = this.combo;
    let sum = 0;
    for (const entry of c.entries) sum += entry.points;
    c.basePoints = sum;
    c.multiplier = calculateMultiplier(c.entries.length, this.tuning);
  }

  // -------------------------------------------------------------------------
  // Continuous accrual (grind / manual)
  // -------------------------------------------------------------------------

  /** Accrue `ratePerSecond × dt` (capped at maxDuration), grow the entry and refresh totals. */
  private accrue(active: ActiveAccrual, dt: number): void {
    const cap = active.ratePerSecond * active.maxDuration;
    active.accruedRaw = Math.min(cap, active.accruedRaw + active.ratePerSecond * dt);
    this.updateAccrualEntry(active);
    this.refreshDerived();
  }

  /** Authoritative `grind:end` / `manual:end` duration fills any accrual not yet ticked. */
  private trueUpAccrual(active: ActiveAccrual, duration: number): void {
    if (!isFiniteNumber(duration) || duration <= 0) return;
    const capped = Math.min(duration, active.maxDuration);
    const fromDuration = active.ratePerSecond * capped;
    if (fromDuration > active.accruedRaw) active.accruedRaw = fromDuration;
  }

  /** Entry points = floor((rawBase + accruedRaw) × repeatFactor), monotonic. */
  private updateAccrualEntry(active: ActiveAccrual): void {
    const rawTotal = active.rawBase + active.accruedRaw;
    if (rawTotal <= 0) return;
    let points = floorPoints(rawTotal * active.factor);
    if (active.rawBase > 0 && points < 1) points = 1;
    if (points > active.entry.points) {
      active.entry.points = Math.min(points, MAX_ENTRY_POINTS);
    }
  }

  // -------------------------------------------------------------------------
  // Banking / emitting
  // -------------------------------------------------------------------------

  private bankCurrentCombo(): void {
    const c = this.combo;
    if (!c.active) return;
    if (c.entries.length === 0) {
      this.clearCombo();
      return;
    }
    this.refreshDerived();

    const comboScore = calculateComboScore(c, this.tuning);
    const multiplier = c.multiplier;
    const trickCount = c.entries.length;

    let bestTrick = 0;
    let landedTricks = 0;
    for (const entry of c.entries) {
      if (entry.points > bestTrick) bestTrick = entry.points;
      if (entry.category !== 'gap') landedTricks++;
    }

    this.state.totalScore = safeAdd(this.state.totalScore, comboScore);
    if (comboScore > this.state.bestCombo) this.state.bestCombo = comboScore;
    if (bestTrick > this.state.bestSingleTrick) this.state.bestSingleTrick = bestTrick;
    this.state.tricksLanded += landedTricks;
    this.state.lastBanked = {
      points: comboScore,
      multiplier,
      total: this.state.totalScore,
      at: this.clock,
    };

    // Emit after state is fully updated so listeners observe settled state;
    // clearCombo() also makes any re-entrant bankCombo()/tick() a safe no-op.
    this.clearCombo();
    this.emit('combo:banked', {
      type: 'combo:banked',
      points: comboScore,
      multiplier,
      total: this.state.totalScore,
      comboScore,
      trickCount,
    });
  }

  private emit<K extends GameEvent['type']>(
    type: K,
    event: Extract<GameEvent, { type: K }>,
  ): void {
    if (this.disposed) return;
    this.events.emit(type, event);
  }
}
