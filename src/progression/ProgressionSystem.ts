import type {
  ChallengeProgress,
  DeckSkin,
  DistrictId,
  EventBusLike,
  ProgressionView,
  WheelOption,
} from '../contracts';
import { SCORING } from '../config/tuning';
import { buildChallengeDefinitions } from '../challenges/definitions';
import { clamp01 } from '../core/math';
import { ACHIEVEMENT_DEFS, DECK_SKINS, WHEEL_OPTIONS } from './DeckSkins';
import type { AchievementDef } from './DeckSkins';

export const SAVE_KEY = 'griptape:save:v1';
export const SAVE_VERSION = 1;
/** Play time between automatic save flushes (seconds). */
export const SAVE_INTERVAL_SECONDS = 5;
export const MAX_LEVEL = 100;

const timedIds = new Set(buildChallengeDefinitions()
  .filter(def => def.kind === 'race' || def.kind === 'line').map(def => def.id));

function mergeBest(id: string, best: number, value: number): number {
  const next = safeNonNegative(value);
  return timedIds.has(id) && best && next ? Math.min(best, next) : Math.max(best, next);
}

export interface ProgressionChallengeState {
  /** Fastest seconds for lines and races; highest metric for all other goals. */
  best: number;
  /** Unix timestamp in milliseconds. */
  completedAt?: number;
}

export interface ProgressionClothing {
  shirt: string;
  pants: string;
  shoes: string;
  hat: string;
}

export interface ProgressionStats {
  totalDistance: number;
  totalTricks: number;
  totalGrinds: number;
  bailCount: number;
  playSeconds: number;
  districtsVisited: DistrictId[];
  /** Achievement id -> unlocked-at Unix milliseconds. */
  achievements: Record<string, number>;
}

/**
 * Persisted progression state. Everything here is treated as untrusted when
 * read back from storage and is sanitised field by field.
 */
export interface ProgressionState {
  version: number;
  xp: number;
  level: number;
  bestScore: number;
  bestCombo: number;
  challenges: Record<string, ProgressionChallengeState>;
  collected: Record<string, string[]>;
  equippedDeckId: string;
  equippedWheelId: string;
  clothing: ProgressionClothing;
  unlockedDecks: string[];
  stats: ProgressionStats;
}

export const DEFAULT_DECK_ID = 'griptape-original';
export const DEFAULT_WHEEL_ID = 'cream';
export const DEFAULT_CLOTHING: Readonly<ProgressionClothing> = {
  shirt: '#1f8a8c',
  pants: '#2c3a44',
  shoes: '#f5ead6',
  hat: '#e5613f',
};

const DISTRICT_IDS: readonly DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];
const RESERVED_IDS = new Set(['__proto__', 'prototype', 'constructor']);
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Level titles. Level 9 and above share the Hall of Fame title. */
export const LEVEL_TITLES: readonly string[] = [
  'Sidewalk Regular',
  'Curb Apprentice',
  'Plaza Local',
  'Ledge Technician',
  'Rail Whisperer',
  'Marigold Flow',
  'Dockyard Legend',
  'Coral Bay Icon',
  'Marisol Bay Hall of Fame',
];

/**
 * XP required to advance *from* `level` to `level + 1`.
 * Level 1 is free, level 2 costs 250 XP, then the curve ramps smoothly.
 */
export function xpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 1) return 0;
  const n = Math.min(MAX_LEVEL, Math.floor(level));
  return Math.max(1, Math.round(250 * Math.pow(n - 1, 1.35)));
}

/** Total XP required to reach `level` from zero. */
export function totalXpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 1) return 0;
  const n = Math.min(MAX_LEVEL, Math.floor(level));
  let total = 0;
  for (let l = 2; l <= n; l++) total += xpForLevel(l);
  return total;
}

/** Highest level whose cumulative XP requirement fits in `xp`. */
export function levelForXp(xp: number): number {
  const safeXp = Number.isFinite(xp) && xp > 0 ? xp : 0;
  let level = 1;
  let remaining = safeXp;
  while (level < MAX_LEVEL) {
    const cost = xpForLevel(level + 1);
    if (remaining < cost) break;
    remaining -= cost;
    level++;
  }
  return level;
}

export function titleForLevel(level: number): string {
  const safe = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  return LEVEL_TITLES[Math.min(safe, LEVEL_TITLES.length) - 1] ?? LEVEL_TITLES[LEVEL_TITLES.length - 1];
}

export interface LevelInfo {
  level: number;
  title: string;
  progress: number;
  xpIntoLevel: number;
  xpForNext: number;
}

function createDefaultState(): ProgressionState {
  return {
    version: SAVE_VERSION,
    xp: 0,
    level: 1,
    bestScore: 0,
    bestCombo: 0,
    challenges: {},
    collected: {},
    equippedDeckId: DEFAULT_DECK_ID,
    equippedWheelId: DEFAULT_WHEEL_ID,
    clothing: { ...DEFAULT_CLOTHING },
    unlockedDecks: DECK_SKINS.filter((deck) => deck.unlockLevel <= 1).map((deck) => deck.id),
    stats: {
      totalDistance: 0,
      totalTricks: 0,
      totalGrinds: 0,
      bailCount: 0,
      playSeconds: 0,
      districtsVisited: [],
      achievements: {},
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function safeCount(value: unknown): number {
  return Math.floor(safeNonNegative(value));
}

function safeTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

function isValidColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

function sanitizeId(value: unknown, maxLength = 128): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maxLength
    && !RESERVED_IDS.has(value)
    ? value
    : null;
}

function uniqueIds(values: readonly unknown[], maxLength = 160, limit = 256): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const id = sanitizeId(value, maxLength);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    if (result.length >= limit) break;
  }
  return result;
}

function resolveDefaultStorage(): Storage | null {
  try {
    // Avoid touching Node's experimental localStorage getter during SSR/tests.
    if (typeof window === 'undefined') return null;
    const holder = globalThis as { localStorage?: Storage };
    const storage = holder.localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/**
 * XP, unlocks, equipment, challenge results, personal bests and achievements.
 *
 * Event subscriptions (only after `init()`):
 * - `combo:banked`     -> XP (`round(comboScore * SCORING.xpPerScore)`), best score/combo
 * - `challenge:completed` -> completion timestamp + best, one-time XP per challenge id
 * - `trick:completed`  -> totalTricks
 * - `grind:end`        -> totalGrinds and grind distance on success
 * - `player:bail`      -> bailCount
 * - `district:entered` -> districtsVisited
 *
 * `trick:completed` is the single source for totalTricks; `combo:banked.trickCount`
 * is deliberately ignored to avoid double counting. Challenge XP must not also
 * be granted by Game.
 */
export class ProgressionSystem {
  private readonly events: EventBusLike;
  private readonly storage: Storage | null;
  private state: ProgressionState;
  private listeners: Array<(state: Readonly<ProgressionState>) => void> = [];
  private eventUnsubs: Array<() => void> = [];
  private initialized = false;
  private dirty = false;
  private saveTimer = 0;

  constructor(events: EventBusLike, storage?: Storage | null) {
    this.events = events;
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
    this.state = createDefaultState();
  }

  /** Load the save and subscribe to gameplay events. Safe to call repeatedly. */
  init(): void {
    if (this.initialized) return;
    this.load();
    this.recomputeDerived();
    this.validateEquipment();
    this.unlockAchievements();
    this.subscribeEvents();
    this.initialized = true;
  }

  getState(): Readonly<ProgressionState> {
    return this.state;
  }

  getLevelInfo(xp?: number): LevelInfo {
    const value = xp === undefined ? this.state.xp : safeNonNegative(xp);
    const level = levelForXp(value);
    const base = totalXpForLevel(level);
    const xpForNext = level >= MAX_LEVEL ? 0 : xpForLevel(level + 1);
    const xpIntoLevel = Math.max(0, value - base);
    const progress = xpForNext <= 0 ? 1 : clamp01(xpIntoLevel / xpForNext);
    return {
      level,
      title: titleForLevel(level),
      progress,
      xpIntoLevel,
      xpForNext,
    };
  }

  getView(challengesTotal?: number): ProgressionView {
    const info = this.getLevelInfo();
    const completed = this.countCompletedChallenges();
    const total = challengesTotal === undefined
      ? Object.keys(this.state.challenges).length
      : safeCount(challengesTotal);

    return {
      xp: this.state.xp,
      level: info.level,
      title: info.title,
      levelProgress: info.progress,
      xpIntoLevel: info.xpIntoLevel,
      xpForNext: info.xpForNext,
      bestScore: this.state.bestScore,
      bestCombo: this.state.bestCombo,
      decks: DECK_SKINS.map((deck) => ({
        ...deck,
        unlocked: this.isDeckUnlocked(deck),
        equipped: deck.id === this.state.equippedDeckId,
      })),
      wheels: WHEEL_OPTIONS.map((wheel) => ({
        ...wheel,
        unlocked: this.isWheelUnlocked(wheel),
        equipped: wheel.id === this.state.equippedWheelId,
      })),
      clothing: {
        equippedDeckId: this.state.equippedDeckId,
        equippedWheelId: this.state.equippedWheelId,
        shirt: this.state.clothing.shirt,
        pants: this.state.clothing.pants,
        shoes: this.state.clothing.shoes,
        hat: this.state.clothing.hat,
      },
      stats: {
        totalDistance: this.state.stats.totalDistance,
        totalTricks: this.state.stats.totalTricks,
        totalGrinds: this.state.stats.totalGrinds,
        bailCount: this.state.stats.bailCount,
        playSeconds: this.state.stats.playSeconds,
        bestCombo: this.state.bestCombo,
        bestScore: this.state.bestScore,
        challengesCompleted: completed,
        challengesTotal: total,
        districtsVisited: [...this.state.stats.districtsVisited],
      },
      achievements: ACHIEVEMENT_DEFS.map((def) => {
        const unlockedAt = this.state.stats.achievements[def.id];
        return {
          id: def.id,
          name: def.name,
          description: def.description,
          unlocked: unlockedAt !== undefined,
          ...(unlockedAt !== undefined ? { unlockedAt } : {}),
        };
      }),
      canEquip: true,
    };
  }

  addXp(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.state.xp = safeNonNegative(this.state.xp + amount);
    this.commit();
  }

  /**
   * Merge challenge progress supplied by ChallengeSystem/Game.
   *
   * - `completedAt` is never downgraded; the first recorded timestamp wins.
   * - Unset times (zero) cannot replace a recorded finish.
   * - `collected` arrays are unioned per challenge id.
   * - No XP is granted here; `challenge:completed` events own the one-time XP.
   */
  setChallengeProgress(progress: readonly ChallengeProgress[], collected?: Record<string, string[]>): void {
    let changed = false;
    const now = Date.now();

    for (const entry of progress) {
      const id = sanitizeId(entry?.id);
      if (!id) continue;
      const existing = this.state.challenges[id];
      const best = mergeBest(id, existing?.best ?? 0, entry.best);
      let completedAt = existing?.completedAt;
      const incomingAt = safeTimestamp(entry.completedAt);
      if (incomingAt !== undefined) {
        // Keep the first recorded completion; never overwrite it with a later one.
        if (completedAt === undefined) completedAt = incomingAt;
      } else if (completedAt === undefined && entry.status === 'completed') {
        completedAt = now;
      }

      if (best !== existing?.best || completedAt !== existing?.completedAt) {
        this.state.challenges[id] = completedAt === undefined ? { best } : { best, completedAt };
        changed = true;
      }
    }

    if (collected) {
      for (const [rawId, ids] of Object.entries(collected)) {
        const challengeId = sanitizeId(rawId);
        if (!challengeId || !Array.isArray(ids)) continue;
        const previous = this.state.collected[challengeId] ?? [];
        const next = uniqueIds([...previous, ...ids]);
        if (
          next.length !== previous.length
          || this.state.collected[challengeId] === undefined
          || next.some((id, i) => id !== previous[i])
        ) {
          this.state.collected[challengeId] = next;
          changed = true;
        }
      }
    }

    if (changed) this.commit();
  }

  equipDeck(id: string): boolean {
    const deck = DECK_SKINS.find((candidate) => candidate.id === id);
    if (!deck || !this.isDeckUnlocked(deck)) return false;
    if (this.state.equippedDeckId === deck.id) return true;
    this.state.equippedDeckId = deck.id;
    this.commit();
    return true;
  }

  equipWheel(id: string): boolean {
    const wheel = WHEEL_OPTIONS.find((candidate) => candidate.id === id);
    if (!wheel || !this.isWheelUnlocked(wheel)) return false;
    if (this.state.equippedWheelId === wheel.id) return true;
    this.state.equippedWheelId = wheel.id;
    this.commit();
    return true;
  }

  equipClothing(colors: { shirt?: string; pants?: string; shoes?: string; hat?: string }): boolean {
    const keys: (keyof ProgressionClothing)[] = ['shirt', 'pants', 'shoes', 'hat'];
    for (const key of keys) {
      const value = colors[key];
      if (value !== undefined && !isValidColor(value)) return false;
    }

    let changed = false;
    for (const key of keys) {
      const value = colors[key];
      if (value !== undefined && this.state.clothing[key] !== value) {
        this.state.clothing[key] = value;
        changed = true;
      }
    }
    if (changed) this.commit();
    return true;
  }

  recordRun(bankedScore: number, bestCombo: number): void {
    const score = safeNonNegative(bankedScore);
    const combo = safeNonNegative(bestCombo);
    let changed = false;
    if (score > this.state.bestScore) {
      this.state.bestScore = score;
      changed = true;
    }
    if (combo > this.state.bestCombo) {
      this.state.bestCombo = combo;
      changed = true;
    }
    if (changed) this.commit();
  }

  markDistrictVisited(id: DistrictId): void {
    if (!DISTRICT_IDS.includes(id)) return;
    if (this.state.stats.districtsVisited.includes(id)) return;
    this.state.stats.districtsVisited.push(id);
    this.commit();
  }

  /** Rolling distance. Saves are throttled through `tick` because this can run often. */
  addDistance(m: number): void {
    if (!Number.isFinite(m) || m <= 0) return;
    this.state.stats.totalDistance = safeNonNegative(this.state.stats.totalDistance + m);
    this.dirty = true;
  }

  tick(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.state.stats.playSeconds = safeNonNegative(this.state.stats.playSeconds + dt);
    this.saveTimer += dt;
    this.dirty = true;

    if (this.saveTimer >= SAVE_INTERVAL_SECONDS) {
      this.unlockAchievements();
      this.save();
      this.notify();
    }
  }

  save(): void {
    this.saveTimer = 0;
    if (!this.storage) {
      this.dirty = false;
      return;
    }
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.state));
      this.dirty = false;
    } catch {
      // Quota/security errors must never break gameplay.
    }
  }

  subscribe(listener: (state: Readonly<ProgressionState>) => void): () => void {
    this.listeners.push(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    };
  }

  resetProgress(): void {
    this.state = createDefaultState();
    this.recomputeDerived();
    this.dirty = false;
    this.saveTimer = 0;
    if (this.storage) {
      try {
        this.storage.removeItem(SAVE_KEY);
      } catch {
        // Ignore storage failures.
      }
    }
    this.notify();
  }

  dispose(): void {
    for (const unsubscribe of this.eventUnsubs) {
      try {
        unsubscribe();
      } catch {
        // Ignore already-cleared busses.
      }
    }
    this.eventUnsubs = [];
    if (this.dirty) this.save();
    this.listeners = [];
    this.initialized = false;
  }

  private subscribeEvents(): void {
    if (this.eventUnsubs.length > 0) return;
    this.eventUnsubs.push(
      this.events.on('combo:banked', (event) => {
        this.handleComboBanked(event.points, event.total, event.comboScore);
      }),
      this.events.on('challenge:completed', (event) => {
        this.handleChallengeCompleted(event.id, event.xp, event.score);
      }),
      this.events.on('trick:completed', () => {
        this.state.stats.totalTricks = safeCount(this.state.stats.totalTricks + 1);
        this.commit();
      }),
      this.events.on('grind:end', (event) => {
        if (!event.success) return;
        this.state.stats.totalGrinds = safeCount(this.state.stats.totalGrinds + 1);
        this.state.stats.totalDistance = safeNonNegative(this.state.stats.totalDistance + safeNonNegative(event.distance));
        this.commit();
      }),
      this.events.on('player:bail', () => {
        this.state.stats.bailCount = safeCount(this.state.stats.bailCount + 1);
        this.commit();
      }),
      this.events.on('district:entered', (event) => {
        this.markDistrictVisited(event.districtId);
      }),
    );
  }

  private handleComboBanked(points: number, total: number, comboScore: number): void {
    const safePoints = safeNonNegative(points);
    const safeComboScore = safeNonNegative(comboScore);
    this.state.bestScore = Math.max(this.state.bestScore, safeNonNegative(total));
    this.state.bestCombo = Math.max(this.state.bestCombo, safePoints, safeComboScore);

    const xpBase = safeComboScore > 0 ? safeComboScore : safePoints;
    const gained = Math.round(xpBase * SCORING.xpPerScore);
    if (gained > 0) {
      this.state.xp = safeNonNegative(this.state.xp + gained);
    }
    this.commit();
  }

  private handleChallengeCompleted(id: string, xp: number, score: number): void {
    const challengeId = sanitizeId(id);
    if (!challengeId) return;

    const existing = this.state.challenges[challengeId];
    const firstCompletion = existing?.completedAt === undefined;
    const best = mergeBest(challengeId, existing?.best ?? 0, score);
    const completedAt = existing?.completedAt ?? Date.now();
    this.state.challenges[challengeId] = { best, completedAt };

    if (firstCompletion) {
      this.state.xp = safeNonNegative(this.state.xp + safeNonNegative(xp));
    }
    this.commit();
  }

  private isDeckUnlocked(deck: DeckSkin): boolean {
    if (this.state.level < deck.unlockLevel) return false;
    if (deck.requiredChallenge) {
      return this.state.challenges[deck.requiredChallenge]?.completedAt !== undefined;
    }
    return true;
  }

  private isWheelUnlocked(wheel: WheelOption): boolean {
    return this.state.level >= wheel.unlockLevel;
  }

  private recomputeDerived(): void {
    this.state.level = levelForXp(this.state.xp);
    this.state.unlockedDecks = DECK_SKINS
      .filter((deck) => this.isDeckUnlocked(deck))
      .map((deck) => deck.id);
  }

  private validateEquipment(): void {
    const deck = DECK_SKINS.find((candidate) => candidate.id === this.state.equippedDeckId);
    if (!deck || !this.isDeckUnlocked(deck)) {
      this.state.equippedDeckId = DEFAULT_DECK_ID;
    }
    const wheel = WHEEL_OPTIONS.find((candidate) => candidate.id === this.state.equippedWheelId);
    if (!wheel || !this.isWheelUnlocked(wheel)) {
      this.state.equippedWheelId = DEFAULT_WHEEL_ID;
    }
  }

  private countCompletedChallenges(): number {
    let count = 0;
    for (const id of Object.keys(this.state.challenges)) {
      if (this.state.challenges[id]?.completedAt !== undefined) count++;
    }
    return count;
  }

  private unlockAchievements(now = Date.now()): boolean {
    let changed = false;
    for (const def of ACHIEVEMENT_DEFS as readonly AchievementDef[]) {
      if (this.state.stats.achievements[def.id] !== undefined) continue;
      let passed = false;
      try {
        passed = def.check(this.state);
      } catch {
        passed = false;
      }
      if (passed) {
        this.state.stats.achievements[def.id] = now;
        changed = true;
      }
    }
    return changed;
  }

  private commit(): void {
    this.recomputeDerived();
    this.unlockAchievements();
    this.save();
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.state);
      } catch (error) {
        console.error('[ProgressionSystem] subscriber failed', error);
      }
    }
  }

  private load(): void {
    if (!this.storage) return;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(SAVE_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    const version = typeof parsed.version === 'number' && Number.isFinite(parsed.version)
      ? Math.floor(parsed.version)
      : 0;
    // Newer saves are left untouched rather than silently downgraded.
    if (version > SAVE_VERSION) return;

    this.state = this.sanitizeState(parsed);
  }

  private sanitizeState(raw: Record<string, unknown>): ProgressionState {
    const state = createDefaultState();
    state.xp = safeNonNegative(raw.xp);
    state.bestScore = safeNonNegative(raw.bestScore);
    state.bestCombo = safeNonNegative(raw.bestCombo);

    const equippedDeck = sanitizeId(raw.equippedDeckId);
    if (equippedDeck) state.equippedDeckId = equippedDeck;
    const equippedWheel = sanitizeId(raw.equippedWheelId);
    if (equippedWheel) state.equippedWheelId = equippedWheel;

    if (isRecord(raw.clothing)) {
      for (const key of ['shirt', 'pants', 'shoes', 'hat'] as const) {
        const value = raw.clothing[key];
        if (isValidColor(value)) state.clothing[key] = value;
      }
    }

    if (isRecord(raw.challenges)) {
      for (const [rawId, entry] of Object.entries(raw.challenges)) {
        const id = sanitizeId(rawId);
        if (!id || !isRecord(entry)) continue;
        const best = safeNonNegative(entry.best);
        const completedAt = safeTimestamp(entry.completedAt);
        state.challenges[id] = completedAt === undefined ? { best } : { best, completedAt };
      }
    }

    if (isRecord(raw.collected)) {
      for (const [rawId, ids] of Object.entries(raw.collected)) {
        const id = sanitizeId(rawId);
        if (!id || !Array.isArray(ids)) continue;
        state.collected[id] = uniqueIds(ids);
      }
    }

    const rawStats = isRecord(raw.stats) ? raw.stats : {};
    state.stats.totalDistance = safeNonNegative(rawStats.totalDistance);
    state.stats.totalTricks = safeCount(rawStats.totalTricks);
    state.stats.totalGrinds = safeCount(rawStats.totalGrinds);
    state.stats.bailCount = safeCount(rawStats.bailCount);
    state.stats.playSeconds = safeNonNegative(rawStats.playSeconds);

    if (Array.isArray(rawStats.districtsVisited)) {
      const visited = new Set<DistrictId>();
      for (const value of rawStats.districtsVisited) {
        if (typeof value === 'string' && DISTRICT_IDS.includes(value as DistrictId)) {
          visited.add(value as DistrictId);
        }
      }
      state.stats.districtsVisited = [...visited];
    }

    if (isRecord(rawStats.achievements)) {
      const known = new Set(ACHIEVEMENT_DEFS.map((def) => def.id));
      for (const [id, value] of Object.entries(rawStats.achievements)) {
        const at = safeTimestamp(value);
        if (known.has(id) && at !== undefined) state.stats.achievements[id] = at;
      }
    }

    return state;
  }
}
