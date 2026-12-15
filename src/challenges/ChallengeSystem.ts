import type {
  BoardState,
  ChallengeCard,
  ChallengeDefinition,
  ChallengeProgress,
  ChallengeStatus,
  EventBusLike,
  GameEvent,
  HudChallengeState,
  PlayerState,
  Vec3,
} from '../contracts';
import { INTERACTION } from '../config/tuning';
import { buildChallengeDefinitions } from './definitions';

/** Runtime context handed to `ChallengeSystem.tick` each fixed simulation step. */
export interface ChallengeTickContext {
  time: number;
  player: Readonly<PlayerState>;
  board: Readonly<BoardState>;
  /** Live timer / distance while a grind is held (0 when not grinding). */
  grindTime?: number;
  grindDistance?: number;
  /** Live timer while a manual is held (0 when not manualing). */
  manualTime?: number;
}

/** A world-space marker for a start gate, checkpoint, collectible or zone. */
export interface ChallengeWorldMarker {
  id: string;
  kind: 'start' | 'checkpoint' | 'collectible' | 'zone';
  position: Vec3;
  radius: number;
  active: boolean;
  collected?: boolean;
  label?: string;
  order?: number;
}

interface ActiveChallenge {
  definition: ChallengeDefinition;
  elapsed: number;
  /** Raw goal units (points, seconds, metres, checkpoints, items, …). */
  progress: number;
  scoreSum: number;
  bestMetric: number;
  nextCheckpoint: number;
  visited: Set<string>;
  runCollected: Set<string>;
  gapArmed: boolean;
  pendingTrick: boolean;
  pendingTrickPoints: number;
  lastEmittedPct: number;
}

const EPSILON = 1e-6;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function sanitizeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function copyVec(v: Readonly<Vec3>): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function horizontalDistance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function defaultProgress(id: string): ChallengeProgress {
  return { id, status: 'available', best: 0, attempts: 0 };
}

/**
 * Event-driven challenge state machine.
 *
 * IMPORTANT: the constructor subscribes to the supplied `EventBusLike` with
 * `onAny`. Game must emit gameplay events on the bus and must NOT also call
 * `handleEvent` for the same event. `handleEvent` is public for contract
 * compatibility and direct unit-test use only.
 */
export class ChallengeSystem {
  readonly definitions: readonly ChallengeDefinition[];

  private readonly events: EventBusLike;
  private readonly definitionsById = new Map<string, ChallengeDefinition>();
  private readonly progress = new Map<string, ChallengeProgress>();
  private collectedByChallenge: Record<string, string[]> = {};

  private active: ActiveChallenge | null = null;
  private activeId: string | null = null;
  private lastGrounded: Vec3 | null = null;
  private disposed = false;
  private readonly unsubscribe: () => void;

  constructor(events: EventBusLike) {
    this.events = events;
    this.definitions = Object.freeze(buildChallengeDefinitions());
    for (const definition of this.definitions) {
      this.definitionsById.set(definition.id, definition);
      this.progress.set(definition.id, defaultProgress(definition.id));
    }
    this.unsubscribe = events.onAny((event) => this.handleEvent(event));
  }

  /**
   * Restore saved progress/collected state. Unknown challenge ids are ignored;
   * malformed numeric fields fall back to zero. Active runs are never persisted.
   */
  init(
    progress?: readonly ChallengeProgress[],
    collected?: Record<string, string[]>,
  ): void {
    this.active = null;
    this.activeId = null;
    this.lastGrounded = null;
    this.progress.clear();
    for (const definition of this.definitions) {
      this.progress.set(definition.id, defaultProgress(definition.id));
    }
    this.collectedByChallenge = {};

    if (progress) {
      for (const saved of progress) {
        if (!saved || typeof saved.id !== 'string') continue;
        const entry = this.progress.get(saved.id);
        if (!entry) continue;
        const best = Math.max(0, sanitizeNumber(saved.best));
        const attempts = Math.max(0, Math.floor(sanitizeNumber(saved.attempts)));
        const completed =
          saved.completedAt !== undefined || saved.status === 'completed';
        entry.best = best;
        entry.attempts = attempts;
        if (completed) {
          entry.completedAt =
            saved.completedAt !== undefined && Number.isFinite(saved.completedAt)
              ? saved.completedAt
              : 0;
        }
      }
    }

    if (collected) {
      for (const [id, values] of Object.entries(collected)) {
        if (!Array.isArray(values)) continue;
        const unique: string[] = [];
        const seen = new Set<string>();
        for (const value of values) {
          if (typeof value !== 'string' || seen.has(value)) continue;
          seen.add(value);
          unique.push(value);
        }
        if (unique.length > 0) this.collectedByChallenge[id] = unique;
      }
    }
  }

  getProgress(): ChallengeProgress[] {
    return this.definitions.map((definition) => {
      const entry = this.progress.get(definition.id) ?? defaultProgress(definition.id);
      const snapshot: ChallengeProgress = {
        id: definition.id,
        status: this.storedStatusFor(definition),
        best: entry.best,
        attempts: entry.attempts,
      };
      if (entry.completedAt !== undefined) snapshot.completedAt = entry.completedAt;
      return snapshot;
    });
  }

  getCollected(): Record<string, string[]> {
    const copy: Record<string, string[]> = {};
    for (const [id, values] of Object.entries(this.collectedByChallenge)) {
      copy[id] = [...values];
    }
    return copy;
  }

  getActive(): {
    definition: ChallengeDefinition;
    progress: number;
    timeLeft?: number;
    elapsed: number;
  } | null {
    const active = this.active;
    if (!active) return null;
    const result: {
      definition: ChallengeDefinition;
      progress: number;
      timeLeft?: number;
      elapsed: number;
    } = {
      definition: active.definition,
      progress: active.progress,
      elapsed: active.elapsed,
    };
    if (active.definition.timeLimit !== undefined) {
      result.timeLeft = Math.max(0, active.definition.timeLimit - active.elapsed);
    }
    return result;
  }

  /**
   * Start a challenge. Returns null for unknown or locked challenges.
   * A previously active challenge is failed with reason `replaced`.
   * Completed challenges may be replayed; XP granting is Game/Progression's
   * responsibility (the completion event fires each time).
   */
  start(id: string): ChallengeDefinition | null {
    if (this.disposed) return null;
    const definition = this.definitionsById.get(id);
    if (!definition) return null;
    if (this.isLocked(definition)) return null;

    if (this.active) this.cancel('replaced');

    const entry =
      this.progress.get(definition.id) ?? defaultProgress(definition.id);
    entry.attempts += 1;

    const runCollected = new Set<string>();
    if (definition.kind === 'collectible' && entry.completedAt === undefined) {
      const validItems = new Set(
        (definition.collectibles ?? []).map((item) => item.id),
      );
      for (const itemId of this.collectedByChallenge[definition.id] ?? []) {
        if (validItems.has(itemId)) runCollected.add(itemId);
      }
    }

    this.active = {
      definition,
      elapsed: 0,
      progress: runCollected.size,
      scoreSum: 0,
      bestMetric: runCollected.size,
      nextCheckpoint: 0,
      visited: new Set<string>(),
      runCollected,
      gapArmed: false,
      pendingTrick: false,
      pendingTrickPoints: 0,
      lastEmittedPct: -1,
    };
    this.activeId = definition.id;
    this.lastGrounded = null;
    this.events.emit('challenge:started', {
      type: 'challenge:started',
      id: definition.id,
      name: definition.name,
    });
    return definition;
  }

  /** Cancel the active challenge (if any) and emit `challenge:failed`. */
  cancel(reason = 'cancelled'): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.activeId = null;
    this.lastGrounded = null;
    this.events.emit('challenge:failed', {
      type: 'challenge:failed',
      id: active.definition.id,
      reason,
    });
  }

  tick(dt: number, ctx: ChallengeTickContext): void {
    if (this.disposed) return;
    const active = this.active;
    if (!active) return;

    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    active.elapsed += step;

    const definition = active.definition;
    if (
      definition.timeLimit !== undefined &&
      active.elapsed + EPSILON >= definition.timeLimit
    ) {
      this.fail(active, 'timeout');
      return;
    }

    const position = ctx.player.position;
    if (ctx.player.grounded) this.lastGrounded = copyVec(position);

    switch (definition.kind) {
      case 'collectible':
        this.tickCollectibles(active, position);
        break;
      case 'line':
      case 'race':
        this.tickOrderedCheckpoints(active, position);
        break;
      case 'explore':
        this.tickExplore(active, position);
        break;
      case 'gap':
        this.armGap(active, position);
        break;
      default:
        break;
    }

    // Duration / distance grind and manual challenges should show live progress
    // while the trick is still held, not jump from 0 to done at the end.
    if (definition.kind === 'grind') {
      const seconds = definition.tags?.includes('seconds') ?? false;
      const live = Math.max(0, sanitizeNumber(seconds ? ctx.grindTime : ctx.grindDistance, 0));
      if (live > active.bestMetric) {
        active.bestMetric = live;
        active.progress = live;
        this.maybeEmitProgress(active);
      }
    } else if (definition.kind === 'manual') {
      const live = Math.max(0, sanitizeNumber(ctx.manualTime, 0));
      if (live > active.bestMetric) {
        active.bestMetric = live;
        active.progress = live;
        this.maybeEmitProgress(active);
      }
    }
  }

  /**
   * Process one gameplay event. The constructor already subscribes this method
   * to the event bus; Game should emit events rather than invoking it directly.
   */
  handleEvent(event: GameEvent): void {
    if (this.disposed) return;
    switch (event.type) {
      case 'combo:banked':
        this.onComboBanked(event);
        break;
      case 'grind:end':
        this.onGrindEnd(event);
        break;
      case 'manual:end':
        this.onManualEnd(event);
        break;
      case 'trick:completed':
        this.onTrickCompleted(event);
        break;
      case 'player:land':
        this.onPlayerLand(event);
        break;
      case 'player:bail':
        this.onPlayerBail();
        break;
      case 'player:reset':
        this.onPlayerReset();
        break;
      default:
        break;
    }
  }

  getWorldMarkers(): ChallengeWorldMarker[] {
    const active = this.active;
    if (!active) return [];
    const definition = active.definition;
    const markers: ChallengeWorldMarker[] = [];

    if (definition.start) {
      markers.push({
        id: `${definition.id}:start`,
        kind: 'start',
        position: copyVec(definition.start.position),
        radius: INTERACTION.challengeInteractRadius,
        active: true,
        label: definition.name,
      });
    }

    if (definition.kind === 'line' || definition.kind === 'race') {
      const checkpoints = definition.checkpoints ?? [];
      checkpoints.forEach((checkpoint, index) => {
        markers.push({
          id: checkpoint.id,
          kind: 'checkpoint',
          position: copyVec(checkpoint.position),
          radius: checkpoint.radius,
          active: index === active.nextCheckpoint,
          collected: index < active.nextCheckpoint,
          label: checkpoint.label,
          order: index + 1,
        });
      });
    } else if (definition.kind === 'explore') {
      const checkpoints = definition.checkpoints ?? [];
      checkpoints.forEach((checkpoint, index) => {
        const visited = active.visited.has(checkpoint.id);
        markers.push({
          id: checkpoint.id,
          kind: 'zone',
          position: copyVec(checkpoint.position),
          radius: checkpoint.radius,
          active: !visited,
          collected: visited,
          label: checkpoint.label,
          order: index + 1,
        });
      });
    } else if (definition.kind === 'collectible') {
      for (const item of definition.collectibles ?? []) {
        const taken = active.runCollected.has(item.id);
        markers.push({
          id: item.id,
          kind: 'collectible',
          position: copyVec(item.position),
          radius: INTERACTION.collectibleRadius,
          active: !taken,
          collected: taken,
          label: item.label,
        });
      }
    } else if (definition.kind === 'precision' && definition.zone) {
      markers.push({
        id: `${definition.id}:zone`,
        kind: 'zone',
        position: copyVec(definition.zone.center),
        radius: definition.zone.radius,
        active: true,
        label: definition.zone.label,
      });
    } else if (definition.kind === 'gap' && definition.gap) {
      markers.push({
        id: `${definition.id}:takeoff`,
        kind: 'checkpoint',
        position: copyVec(definition.gap.from),
        radius: Math.max(INTERACTION.checkpointRadius, definition.gap.radius),
        active: true,
        label: 'Takeoff',
        order: 1,
      });
      markers.push({
        id: `${definition.id}:landing`,
        kind: 'checkpoint',
        position: copyVec(definition.gap.to),
        radius: Math.max(INTERACTION.checkpointRadius, definition.gap.radius),
        active: true,
        label: 'Landing',
        order: 2,
      });
    }

    return markers;
  }

  getCard(id: string): ChallengeCard | null {
    const definition = this.definitionsById.get(id);
    const entry = this.progress.get(id);
    if (!definition || !entry) return null;
    const status = this.statusFor(definition);
    const active = this.activeId === definition.id ? this.active : null;
    let cardProgress = 0;
    if (active) {
      cardProgress = active.progress;
    } else if (entry.completedAt !== undefined) {
      cardProgress = definition.target;
    }
    const card: ChallengeCard = {
      id: definition.id,
      name: definition.name,
      description: definition.description,
      kind: definition.kind,
      districtId: definition.districtId,
      difficulty: definition.difficulty,
      target: definition.target,
      xp: definition.xp,
      status,
      best: entry.best,
      active: active !== null,
      progress: cardProgress,
    };
    if (definition.timeLimit !== undefined) card.timeLimit = definition.timeLimit;
    if (entry.completedAt !== undefined) card.completedAt = entry.completedAt;
    if (definition.tags) card.tags = [...definition.tags];
    if (status === 'locked') {
      const missing = this.missingPrerequisites(definition);
      if (missing.length > 0) {
        card.lockedReason = `Complete ${missing.map((name) => `“${name}”`).join(', ')} first.`;
      }
    }
    return card;
  }

  getHudChallenge(): HudChallengeState | null {
    const active = this.active;
    if (!active) return null;
    const definition = active.definition;
    const hud: HudChallengeState = {
      id: definition.id,
      name: definition.name,
      description: definition.description,
      kind: definition.kind,
      progress: active.progress,
      target: definition.target,
      active: true,
      completed: false,
    };
    if (definition.timeLimit !== undefined) {
      hud.timeLeft = Math.max(0, definition.timeLimit - active.elapsed);
    }
    return hud;
  }

  isCompleted(id: string): boolean {
    return (this.progress.get(id)?.completedAt ?? undefined) !== undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = null;
    this.activeId = null;
    this.unsubscribe();
  }

  // -------------------------------------------------------------------------
  // Tick helpers
  // -------------------------------------------------------------------------

  private tickCollectibles(active: ActiveChallenge, position: Readonly<Vec3>): void {
    const definition = active.definition;
    const required = Math.max(1, definition.target);
    if (active.runCollected.size >= required) {
      active.progress = active.runCollected.size;
      active.bestMetric = Math.max(active.bestMetric, active.progress);
      this.finish(active, active.runCollected.size);
      return;
    }
    const radius = INTERACTION.collectibleRadius;
    for (const item of definition.collectibles ?? []) {
      if (active.runCollected.has(item.id)) continue;
      const near =
        horizontalDistance(position, item.position) <= radius &&
        Math.abs(position.y - item.position.y) <= 2.2;
      if (!near) continue;

      active.runCollected.add(item.id);
      const saved = this.collectedByChallenge[definition.id] ?? [];
      if (!saved.includes(item.id)) saved.push(item.id);
      this.collectedByChallenge[definition.id] = saved;

      active.progress = active.runCollected.size;
      active.bestMetric = Math.max(active.bestMetric, active.progress);
      this.events.emit('collectible:collected', {
        type: 'collectible:collected',
        id: item.id,
        challengeId: definition.id,
        position: copyVec(item.position),
      });
      this.maybeEmitProgress(active);

      if (
        this.active === active &&
        active.runCollected.size >= required
      ) {
        this.finish(active, active.runCollected.size);
        return;
      }
    }
  }

  private tickOrderedCheckpoints(
    active: ActiveChallenge,
    position: Readonly<Vec3>,
  ): void {
    const definition = active.definition;
    const checkpoints = definition.checkpoints ?? [];
    if (checkpoints.length === 0) return;
    const required = Math.max(1, Math.min(checkpoints.length, definition.target));
    if (active.nextCheckpoint >= required) return;
    const checkpoint = checkpoints[active.nextCheckpoint];
    if (!checkpoint) return;

    const inside =
      horizontalDistance(position, checkpoint.position) <= checkpoint.radius &&
      Math.abs(position.y - checkpoint.position.y) <= 3.5;
    if (!inside) return;

    active.nextCheckpoint += 1;
    active.progress = active.nextCheckpoint;
    active.bestMetric = active.nextCheckpoint;
    this.maybeEmitProgress(active);

    if (this.active === active && active.nextCheckpoint >= required) {
      // Race/line records use elapsed seconds (lower is better).
      this.finish(active, active.elapsed);
    }
  }

  private tickExplore(active: ActiveChallenge, position: Readonly<Vec3>): void {
    const definition = active.definition;
    const checkpoints = definition.checkpoints ?? [];
    const required = Math.max(1, Math.min(checkpoints.length, definition.target));

    for (const checkpoint of checkpoints) {
      if (active.visited.has(checkpoint.id)) continue;
      const inside =
        horizontalDistance(position, checkpoint.position) <= checkpoint.radius &&
        Math.abs(position.y - checkpoint.position.y) <= 5;
      if (!inside) continue;
      active.visited.add(checkpoint.id);
      active.progress = active.visited.size;
      active.bestMetric = active.visited.size;
      this.maybeEmitProgress(active);
      if (this.active === active && active.visited.size >= required) {
        this.finish(active, active.visited.size);
        return;
      }
    }
  }

  private armGap(active: ActiveChallenge, position: Readonly<Vec3>): void {
    const gap = active.definition.gap;
    if (!gap) return;
    // Arm only when actually riding the take-off surface/disc, not from flat
    // ground far below it.
    const dy = position.y - gap.from.y;
    const nearFrom =
      horizontalDistance(position, gap.from) <= gap.radius &&
      dy >= -0.4 &&
      dy <= 0.9;
    if (nearFrom) active.gapArmed = true;
  }

  // -------------------------------------------------------------------------
  // Event handlers
  // -------------------------------------------------------------------------

  private onComboBanked(
    event: Extract<GameEvent, { type: 'combo:banked' }>,
  ): void {
    const active = this.active;
    if (!active) return;
    const definition = active.definition;
    const comboScore = Math.max(0, sanitizeNumber(event.comboScore));
    const trickCount = Math.max(0, Math.floor(sanitizeNumber(event.trickCount)));

    if (definition.kind === 'score') {
      active.scoreSum += comboScore;
      active.progress = active.scoreSum;
      active.bestMetric = Math.max(active.bestMetric, active.scoreSum);
      this.maybeEmitProgress(active);
      if (active.scoreSum >= definition.target) {
        this.finish(active, active.scoreSum);
      }
      return;
    }

    if (definition.kind === 'combo') {
      const byTrickCount = definition.tags?.includes('tricks') ?? false;
      const metric = byTrickCount ? trickCount : comboScore;
      active.bestMetric = Math.max(active.bestMetric, metric);
      active.progress = active.bestMetric;
      this.maybeEmitProgress(active);
      if (metric >= definition.target) {
        this.finish(active, active.bestMetric);
      }
    }
  }

  private onGrindEnd(event: Extract<GameEvent, { type: 'grind:end' }>): void {
    const active = this.active;
    if (!active || !event.success) return;
    const definition = active.definition;
    if (definition.kind !== 'grind') return;
    const seconds = definition.tags?.includes('seconds') ?? false;
    const metric = Math.max(
      0,
      sanitizeNumber(seconds ? event.duration : event.distance),
    );
    active.bestMetric = Math.max(active.bestMetric, metric);
    active.progress = active.bestMetric;
    this.maybeEmitProgress(active);
    if (metric >= definition.target) {
      this.finish(active, active.bestMetric);
    }
  }

  private onManualEnd(event: Extract<GameEvent, { type: 'manual:end' }>): void {
    const active = this.active;
    if (!active || !event.success) return;
    const definition = active.definition;
    if (definition.kind !== 'manual') return;
    const metric = Math.max(0, sanitizeNumber(event.duration));
    active.bestMetric = Math.max(active.bestMetric, metric);
    active.progress = active.bestMetric;
    this.maybeEmitProgress(active);
    if (metric >= definition.target) {
      this.finish(active, active.bestMetric);
    }
  }

  private onTrickCompleted(
    event: Extract<GameEvent, { type: 'trick:completed' }>,
  ): void {
    const active = this.active;
    if (!active) return;
    const definition = active.definition;
    const needsTrickMatch =
      definition.kind === 'trick' ||
      (definition.kind === 'precision' && definition.trickId !== undefined);
    if (!needsTrickMatch || !this.matchesTrick(definition, event)) {
      return;
    }
    active.pendingTrick = true;
    active.pendingTrickPoints = Math.max(
      active.pendingTrickPoints,
      Math.max(0, sanitizeNumber(event.points)),
    );
  }

  private onPlayerLand(
    event: Extract<GameEvent, { type: 'player:land' }>,
  ): void {
    const active = this.active;
    if (!active) return;
    const definition = active.definition;

    if (!event.clean) {
      active.pendingTrick = false;
      active.gapArmed = false;
      return;
    }

    if (definition.kind === 'gap' && definition.gap) {
      this.onGapLanding(active, event);
    } else if (definition.kind === 'precision' && definition.zone) {
      this.onPrecisionLanding(active, event);
    } else if (definition.kind === 'trick' && active.pendingTrick) {
      active.progress = definition.target;
      active.bestMetric = Math.max(1, active.pendingTrickPoints);
      this.finish(active, active.bestMetric);
    }

    if (this.active !== active) return;
    active.pendingTrick = false;
    active.gapArmed = false;
    this.lastGrounded = copyVec(event.position);
  }

  private onGapLanding(
    active: ActiveChallenge,
    event: Extract<GameEvent, { type: 'player:land' }>,
  ): void {
    const definition = active.definition;
    const gap = definition.gap;
    if (!gap) return;
    const minAirTime = gap.minAirTime ?? 0;
    const landedInTo =
      horizontalDistance(event.position, gap.to) <= gap.radius &&
      Math.abs(event.position.y - gap.to.y) <= 3.5;
    let leftFrom = active.gapArmed;
    if (!leftFrom && this.lastGrounded) {
      const takeoffDy = this.lastGrounded.y - gap.from.y;
      leftFrom =
        horizontalDistance(this.lastGrounded, gap.from) <= gap.radius + 0.35 &&
        takeoffDy >= -0.4 &&
        takeoffDy <= 0.9;
    }
    if (event.airTime + EPSILON >= minAirTime && landedInTo && leftFrom) {
      active.progress = definition.target;
      active.bestMetric = horizontalDistance(gap.from, gap.to);
      this.finish(active, active.bestMetric);
    }
  }

  private onPrecisionLanding(
    active: ActiveChallenge,
    event: Extract<GameEvent, { type: 'player:land' }>,
  ): void {
    const definition = active.definition;
    const zone = definition.zone;
    if (!zone) return;
    const distance = horizontalDistance(event.position, zone.center);
    if (distance > zone.radius) return;
    if (Math.abs(event.position.y - zone.center.y) > 3.5) return;
    if (definition.trickId && !active.pendingTrick) return;
    const accuracy = Math.max(
      1,
      Math.round(100 * (1 - clamp01(distance / zone.radius))),
    );
    active.progress = definition.target;
    active.bestMetric = accuracy;
    this.finish(active, accuracy);
  }

  private onPlayerBail(): void {
    const active = this.active;
    if (!active) return;
    active.pendingTrick = false;
    active.gapArmed = false;
    this.lastGrounded = null;
  }

  private onPlayerReset(): void {
    const active = this.active;
    if (!active) return;
    active.pendingTrick = false;
    active.gapArmed = false;
    this.lastGrounded = null;
  }

  // -------------------------------------------------------------------------
  // Completion / progress
  // -------------------------------------------------------------------------

  private finish(active: ActiveChallenge, bestMetric: number): void {
    if (this.active !== active) return;
    const definition = active.definition;
    const elapsed = active.elapsed;

    if (definition.target > 0) {
      active.progress = Math.max(active.progress, definition.target);
    }
    this.maybeEmitProgress(active, true);

    const entry = this.progress.get(definition.id);
    const metric = Number.isFinite(bestMetric) ? Math.max(0, bestMetric) : 0;
    if (entry) {
      if (entry.completedAt === undefined) entry.completedAt = Date.now();
      if (definition.kind === 'race' || definition.kind === 'line') {
        entry.best = entry.best > 0 ? Math.min(entry.best, metric) : metric;
      } else {
        entry.best = Math.max(entry.best, metric);
      }
    }

    // `score` is the recorded best/performance value for the challenge. This
    // matches ProgressionSystem's challenge-best storage and the per-kind unit
    // formatting in the UI (seconds, metres, points, counts). XP is separate.
    this.active = null;
    this.activeId = null;
    this.lastGrounded = null;
    this.events.emit('challenge:completed', {
      type: 'challenge:completed',
      id: definition.id,
      name: definition.name,
      xp: definition.xp,
      score: metric,
      time: Math.round(elapsed * 100) / 100,
    });
  }

  private fail(active: ActiveChallenge, reason: string): void {
    if (this.active !== active) return;
    this.active = null;
    this.activeId = null;
    this.lastGrounded = null;
    this.events.emit('challenge:failed', {
      type: 'challenge:failed',
      id: active.definition.id,
      reason,
    });
  }

  private maybeEmitProgress(active: ActiveChallenge, force = false): void {
    const target = active.definition.target;
    if (target <= 0) return;
    const pct = clamp01(active.progress / target) * 100;
    if (pct <= active.lastEmittedPct) return;
    if (!force && pct - active.lastEmittedPct < 1) return;
    active.lastEmittedPct = pct;
    this.events.emit('challenge:progress', {
      type: 'challenge:progress',
      id: active.definition.id,
      progress: active.progress,
      target,
    });
  }

  // -------------------------------------------------------------------------
  // Status helpers
  // -------------------------------------------------------------------------

  private statusFor(definition: ChallengeDefinition): ChallengeStatus {
    if (this.activeId === definition.id) return 'active';
    return this.storedStatusFor(definition);
  }

  /** Persistable status: active runs are never part of a saved snapshot. */
  private storedStatusFor(definition: ChallengeDefinition): ChallengeStatus {
    if (this.isCompleted(definition.id)) return 'completed';
    if (this.isLocked(definition)) return 'locked';
    return 'available';
  }

  private isLocked(definition: ChallengeDefinition): boolean {
    if (!definition.requires || definition.requires.length === 0) return false;
    return definition.requires.some((id) => !this.isCompleted(id));
  }

  private missingPrerequisites(definition: ChallengeDefinition): string[] {
    const missing: string[] = [];
    for (const id of definition.requires ?? []) {
      if (this.isCompleted(id)) continue;
      missing.push(this.definitionsById.get(id)?.name ?? id);
    }
    return missing;
  }

  private matchesTrick(
    definition: ChallengeDefinition,
    event: Extract<GameEvent, { type: 'trick:completed' }>,
  ): boolean {
    const wanted = definition.trickId;
    if (!wanted) return false;
    const target = wanted.toLowerCase();
    return (
      event.definitionId === wanted ||
      event.definitionId.toLowerCase() === target ||
      event.trickId === wanted ||
      event.name.toLowerCase() === target ||
      event.name.toLowerCase() === wanted.replace(/-/g, ' ')
    );
  }
}
