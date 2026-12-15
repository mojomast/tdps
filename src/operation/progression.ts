/**
 * GRIPTAPE: OPERATION KICKFLIP — persistent mastery, unlocks, garage upgrades
 * and campaign mission progression.
 *
 * Persistence follows the same rules as the base ProgressionSystem: saves are
 * treated as untrusted input and sanitised field by field; storage failures
 * never throw into gameplay. No real-money purchases exist — the currency is
 * "Style Cash" earned only by playing.
 */
import type {
  ComponentDefinition,
  DistrictId,
  GarageUpgradeDef,
  MissionResult,
  MissionRewards,
  OperationMastery,
  OperationModeId,
  OperationProgressionView,
  UnlockRequirement,
  WeaponDefinition,
} from '../contracts';
import { DISTRICT_IDS } from '../config/districts';
import { CHAPTERS, MISSIONS, getMission, ratingCurrencyBonus } from './campaign';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const OPERATION_SAVE_KEY = 'griptape:operation:v1';
export const OPERATION_SAVE_VERSION = 1;
/** Repeat completions of the same mission grant this fraction of XP / currency. */
export const REPEAT_REWARD_FACTOR = 0.35;
/** Equipment XP granted per mission = this fraction of the mission's XP reward (per weapon). */
export const EQUIPMENT_XP_SHARE = 0.25;
/** Base equipment XP for level 2; level N needs EQUIPMENT_XP_BASE * (N - 1)^2 XP. */
export const EQUIPMENT_XP_BASE = 200;
export const MAX_SKATE_LEVEL = 25;
export const MAX_EQUIPMENT_LEVEL = 20;

export const OPERATION_MODE_IDS: readonly OperationModeId[] = [
  'free',
  'campaign',
  'freedom-run',
  'last-board-standing',
  'trick-or-die',
  'sandbox',
];

export const REPUTATION_DISTRICTS: readonly (DistrictId | 'fortress')[] = [...DISTRICT_IDS, 'fortress'];

/**
 * Skate mastery titles by level. Title index = min(level - 1, length - 1), so
 * levels 12+ share the top title "Uncle Sam's Favorite Menace".
 */
export const SKATE_TITLES: readonly string[] = [
  'Sidewalk Regular',
  'Curb Apprentice',
  'Plaza Local',
  'Ledge Technician',
  'Rail Whisperer',
  'Marigold Flow',
  'Dockyard Legend',
  'Coral Bay Icon',
  'Marisol Bay Hall of Fame',
  'Grip Tape Guerrilla',
  'Operation Kickflip Commander',
  'Uncle Sam\'s Favorite Menace',
];

/** Level at which each title in SKATE_TITLES becomes active. */
export const SKATE_TITLE_LEVELS: readonly number[] = SKATE_TITLES.map((_, index) => index + 1);

/** Reputation gained per rating on first completion (repeat runs earn 35%). */
const REPUTATION_BY_RATING: Record<MissionResult['rating'], number> = { S: 20, A: 14, B: 9, C: 4 };

const RATING_RANK: Record<MissionResult['rating'], number> = { C: 0, B: 1, A: 2, S: 3 };

export const GARAGE_UPGRADES: GarageUpgradeDef[] = [
  {
    id: 'garage-workbench',
    name: 'Deluxe Workbench',
    description: 'Expand the workbench into a full gunsmithing station with room for every module.',
    cost: 400,
    requiresLevel: 1,
    effect: 'Unlocks the expanded workbench bench layout and extra visual upgrade stages.',
    icon: '🔧',
  },
  {
    id: 'garage-mirror',
    name: 'Gold-Lit Mirror',
    description: 'A backstage mirror with warm bulbs for previewing loadouts and bailing with dignity.',
    cost: 350,
    requiresLevel: 1,
    effect: 'Adds a cosmetic mirror station with pose previews and a hat rack.',
    icon: '🪞',
  },
  {
    id: 'garage-music-system',
    name: 'Wall of Sound',
    description: 'Stack the garage sound system high enough to rattle the roll-up door.',
    cost: 450,
    requiresLevel: 1,
    effect: 'Upgrades the garage music player with the full OPERATION KICKFLIP mixtape.',
    icon: '🎵',
  },
  {
    id: 'garage-practice-ramp',
    name: 'Garage Practice Ramp',
    description: 'A roll-in ramp and grind rail just outside the garage door for warming up between missions.',
    cost: 500,
    requiresLevel: 2,
    effect: 'Adds a practice ramp and rail outside the garage entrance.',
    icon: '🛹',
  },
  {
    id: 'garage-tv',
    name: 'Pirate Broadcast TV',
    description: 'Turns the dusty garage television into a pirate news feed with resistance updates.',
    cost: 500,
    requiresLevel: 2,
    effect: 'Adds a broadcast TV station showing chapter briefings and boss intel.',
    icon: '📺',
  },
  {
    id: 'garage-trophy-shelf',
    name: 'Trophy Shelf Expansion',
    description: 'More shelves for the trophies you liberated, plus a tiny velvet rope nobody respects.',
    cost: 600,
    requiresLevel: 2,
    effect: 'Displays boss trophies and chapter medals in the garage.',
    icon: '🏆',
  },
  {
    id: 'garage-display-wall',
    name: 'Deck Display Wall',
    description: 'Mount your favourite decks and legendary weapons behind shatterproof glass.',
    cost: 550,
    requiresLevel: 3,
    effect: 'Adds a collectible display wall for decks, weapons and secrets.',
    icon: '🖼️',
  },
  {
    id: 'garage-mission-intel',
    name: 'Mission Intel Board',
    description: 'A corkboard of tips, maps and red string that reveals where the secrets hide.',
    cost: 700,
    requiresLevel: 3,
    effect: 'Reveals hidden secret markers and optional objective hints on the mission map.',
    icon: '🗺️',
  },
  {
    id: 'garage-armor-rack',
    name: 'Armor Rack',
    description: 'A reinforced rack for shield plates and tactical grip tape.',
    cost: 650,
    requiresLevel: 4,
    effect: 'Boosts starting shield in combat missions.',
    icon: '🛡️',
  },
  {
    id: 'garage-arcade-cabinet',
    name: 'Kickflip Arcade Cabinet',
    description: 'A lovingly restored arcade cabinet that only plays skate games and accepts no quarters.',
    cost: 800,
    requiresLevel: 4,
    effect: 'Adds a playable-style arcade cabinet and high-score board to the garage.',
    icon: '🕹️',
  },
];

// ---------------------------------------------------------------------------
// Derived curves & helpers
// ---------------------------------------------------------------------------

/** XP required to advance FROM `level` to `level + 1`. Level 1 needs 250 XP. */
export function xpForSkateLevel(level: number): number {
  if (!Number.isFinite(level) || level < 1 || level >= MAX_SKATE_LEVEL) return 0;
  return Math.round(250 * Math.pow(Math.floor(level), 1.35));
}

/** Total XP required to reach `level` from zero. */
export function totalSkateXpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 1) return 0;
  const cap = Math.min(MAX_SKATE_LEVEL, Math.floor(level));
  let total = 0;
  for (let l = 1; l < cap; l++) total += Math.round(250 * Math.pow(l, 1.35));
  return total;
}

/** Highest skate level whose cumulative XP requirement fits in `xp`. */
export function skateLevelForXp(xp: number): number {
  const safe = Number.isFinite(xp) && xp > 0 ? xp : 0;
  let level = 1;
  let remaining = safe;
  while (level < MAX_SKATE_LEVEL) {
    const cost = Math.round(250 * Math.pow(level, 1.35));
    if (remaining < cost) break;
    remaining -= cost;
    level++;
  }
  return level;
}

/** Title for a skate level; levels beyond the title table keep the final title. */
export function skateTitleForLevel(level: number): string {
  const safe = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  return SKATE_TITLES[Math.min(safe, SKATE_TITLES.length) - 1] ?? SKATE_TITLES[SKATE_TITLES.length - 1];
}

/** Equipment level for accumulated weapon XP (level N requires 200 * (N - 1)^2 XP). */
export function equipmentLevelForXp(xp: number): number {
  const safe = Number.isFinite(xp) && xp > 0 ? xp : 0;
  return Math.min(MAX_EQUIPMENT_LEVEL, 1 + Math.floor(Math.sqrt(safe / EQUIPMENT_XP_BASE)));
}

export function createDefaultMastery(): OperationMastery {
  return {
    skateXp: 0,
    skateLevel: 1,
    equipmentXp: {},
    districtReputation: {
      plaza: 0,
      park: 0,
      industrial: 0,
      downtown: 0,
      waterfront: 0,
      fortress: 0,
    },
    garageLevel: 1,
    unlockedUpgrades: [],
    currency: 0,
    styleRank: 0,
    totalEliminations: 0,
    totalStyleEarned: 0,
    missionsCompleted: {},
    bossesDefeated: [],
    collectedSecrets: [],
    ownedWeapons: [],
    ownedComponents: [],
    selectedMode: 'campaign',
    sandboxSettings: {
      difficulty: 'normal',
      infiniteResources: false,
      gravityMul: 1,
      timeScale: 1,
      enemyDensity: 1,
      invincible: false,
    },
  };
}

/**
 * Evaluate an unlock requirement against mastery state, ignoring explicit
 * ownership. `currency` requirements are never satisfied here — they must be
 * bought through `OperationProgression.canUnlock` / `tryPurchaseUnlock`.
 * `challenge` requirements are satisfied when a completed mission carries that
 * id (mirroring the orchestrator's `isMissionUnlocked`); `collection` checks
 * `collectedSecrets` for `challengeId`, or every campaign secret when no
 * challengeId is given (e.g. the legendary "discover every hidden secret" gun).
 */
export function requirementSatisfied(
  mastery: Readonly<OperationMastery>,
  req: UnlockRequirement | undefined | null,
): boolean {
  if (!req) return true;
  switch (req.type) {
    case 'default':
      return true;
    case 'level':
      return mastery.skateLevel >= Math.max(1, Math.floor(req.level ?? 1));
    case 'mission':
      return !!req.missionId && mastery.missionsCompleted[req.missionId]?.success === true;
    case 'boss':
      return !!req.bossId && mastery.bossesDefeated.includes(req.bossId);
    case 'style-rank': {
      const threshold = Number.isFinite(req.level)
        ? (req.level as number)
        : Number.isFinite(req.cost)
          ? (req.cost as number)
          : 0;
      return threshold <= 0 ? true : mastery.styleRank >= threshold;
    }
    case 'collection': {
      if (req.challengeId) return mastery.collectedSecrets.includes(req.challengeId);
      const desc = (req.description ?? '').toLowerCase();
      if (desc.includes('s rating')) {
        return MISSIONS.every(
          (mission) => mastery.missionsCompleted[mission.id]?.success === true
            && mastery.missionsCompleted[mission.id]?.rating === 'S',
        );
      }
      const secretMissions = MISSIONS.filter((mission) => !!mission.secret);
      if (secretMissions.length === 0) return false;
      return secretMissions.every((mission) => mastery.collectedSecrets.includes(mission.secret!.id));
    }
    case 'challenge':
      return !!req.challengeId && mastery.missionsCompleted[req.challengeId]?.success === true;
    case 'currency':
      return false;
    default:
      return false;
  }
}

export function isWeaponDefinition(
  def: WeaponDefinition | ComponentDefinition,
): def is WeaponDefinition {
  return typeof def === 'object' && def !== null && 'baseStats' in def;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AddXpResult {
  leveledUp: boolean;
  newLevel: number;
}

export interface AddEquipmentXpResult {
  leveledUp: boolean;
  level: number;
}

export interface RecordMissionResultOptions {
  /** Weapons used during the mission; each gains equipment XP. */
  weaponIds?: string[];
  /** Boss defeated during the mission (boss missions also infer from mission.bossId). */
  defeatedBossId?: string;
}

export interface OperationProgressionResult {
  newUnlocks: string[];
  currencyEarned: number;
  leveledUp: boolean;
  /** Catalogue items that became unlockable from passive requirements (level/mission/boss/...). */
  masteryUnlocked?: string[];
}

export interface GarageUpgradeView extends GarageUpgradeDef {
  purchased: boolean;
  affordable: boolean;
  levelMet: boolean;
}

export interface OperationProgressionOptions {
  now?: () => number;
  /** Optional catalogues let rewards be sorted into weapons vs components immediately. */
  weapons?: readonly WeaponDefinition[];
  components?: readonly ComponentDefinition[];
}

// ---------------------------------------------------------------------------
// Sanitisation helpers
// ---------------------------------------------------------------------------

const RESERVED_IDS = new Set(['__proto__', 'prototype', 'constructor']);
const SANDBOX_DIFFICULTIES = new Set(['easy', 'normal', 'hard', 'absurd']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function safeNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function safeCount(value: unknown, fallback = 0): number {
  return Math.floor(safeNonNegative(value, fallback));
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeId(value: unknown, maxLength = 128): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maxLength
    && !RESERVED_IDS.has(value)
    ? value
    : null;
}

function uniqueIds(values: readonly unknown[], limit = 512): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const id = sanitizeId(value);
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
    return holder.localStorage ?? null;
  } catch {
    return null;
  }
}

function sanitizeRewards(raw: unknown): MissionRewards {
  const src = isRecord(raw) ? raw : {};
  const rewards: MissionRewards = {
    xp: safeCount(src.xp),
    currency: safeCount(src.currency),
    unlocks: Array.isArray(src.unlocks) ? uniqueIds(src.unlocks) : [],
  };
  if (isRecord(src.ratingBonus)) {
    rewards.ratingBonus = {
      s: safeCount(src.ratingBonus.s),
      a: safeCount(src.ratingBonus.a),
      b: safeCount(src.ratingBonus.b),
    };
  }
  return rewards;
}

function sanitizeMissionResult(raw: unknown, fallbackMissionId = ''): MissionResult | null {
  if (!isRecord(raw)) return null;
  const missionId = sanitizeId(raw.missionId) ?? sanitizeId(fallbackMissionId);
  if (!missionId) return null;
  const rating: MissionResult['rating'] =
    raw.rating === 'S' || raw.rating === 'A' || raw.rating === 'B' || raw.rating === 'C'
      ? raw.rating
      : 'C';
  return {
    missionId,
    success: raw.success === true,
    rating,
    score: safeCount(raw.score),
    timeSeconds: safeNonNegative(raw.timeSeconds),
    enemiesDefeated: safeCount(raw.enemiesDefeated),
    tricksLanded: safeCount(raw.tricksLanded),
    optionalCompleted: safeCount(raw.optionalCompleted),
    optionalTotal: safeCount(raw.optionalTotal),
    rewards: sanitizeRewards(raw.rewards),
    newUnlocks: Array.isArray(raw.newUnlocks) ? uniqueIds(raw.newUnlocks) : [],
    secretFound: raw.secretFound === true,
  };
}

function sanitizeSandbox(
  raw: Record<string, unknown>,
  base: OperationMastery['sandboxSettings'],
): OperationMastery['sandboxSettings'] {
  const next = { ...base };
  if (typeof raw.difficulty === 'string' && SANDBOX_DIFFICULTIES.has(raw.difficulty)) {
    next.difficulty = raw.difficulty as OperationMastery['sandboxSettings']['difficulty'];
  }
  if (typeof raw.infiniteResources === 'boolean') next.infiniteResources = raw.infiniteResources;
  if (typeof raw.invincible === 'boolean') next.invincible = raw.invincible;
  if (isFiniteNumber(raw.gravityMul)) next.gravityMul = clampNumber(raw.gravityMul, 0, 5);
  if (isFiniteNumber(raw.timeScale)) next.timeScale = clampNumber(raw.timeScale, 0.1, 3);
  if (isFiniteNumber(raw.enemyDensity)) next.enemyDensity = clampNumber(raw.enemyDensity, 0, 3);
  return next;
}

/** True when `candidate` is a better stored result than `current`. */
function isBetterResult(candidate: MissionResult, current: MissionResult): boolean {
  const rankDiff = RATING_RANK[candidate.rating] - RATING_RANK[current.rating];
  if (rankDiff !== 0) return rankDiff > 0;
  if (candidate.optionalCompleted !== current.optionalCompleted) {
    return candidate.optionalCompleted > current.optionalCompleted;
  }
  if (candidate.score !== current.score) return candidate.score > current.score;
  if (candidate.secretFound !== current.secretFound) return candidate.secretFound;
  return candidate.timeSeconds < current.timeSeconds;
}

function copyResult(result: MissionResult): MissionResult {
  return {
    ...result,
    rewards: sanitizeRewards(result.rewards),
    newUnlocks: [...result.newUnlocks],
  };
}

// ---------------------------------------------------------------------------
// OperationProgression
// ---------------------------------------------------------------------------

/**
 * Persistent OPERATION KICKFLIP mastery. The save is loaded automatically in
 * the constructor and every mutation is saved immediately (when storage is
 * available). Pass `null` for an in-memory instance.
 */
export class OperationProgression {
  private readonly storage: Storage | null;
  private readonly now: () => number;
  private weapons: readonly WeaponDefinition[] | null;
  private components: readonly ComponentDefinition[] | null;
  private mastery: OperationMastery;

  constructor(storage?: Storage | null, options: OperationProgressionOptions = {}) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
    this.now = options.now ?? (() => Date.now());
    this.weapons = options.weapons ? [...options.weapons] : null;
    this.components = options.components ? [...options.components] : null;
    this.mastery = createDefaultMastery();
    this.load();
  }

  // --- persistence ---------------------------------------------------------

  /**
   * Load mastery from storage. Corrupted, unreadable, non-object or
   * newer-version saves fall back to defaults (returns false). Returns true
   * when a save was parsed and sanitised.
   */
  load(): boolean {
    if (!this.storage) return false;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(OPERATION_SAVE_KEY);
    } catch {
      this.mastery = createDefaultMastery();
      return false;
    }
    if (!raw) {
      this.mastery = createDefaultMastery();
      return false;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.mastery = createDefaultMastery();
      return false;
    }
    if (!isRecord(parsed)) {
      this.mastery = createDefaultMastery();
      return false;
    }
    const version = typeof parsed.version === 'number' && Number.isFinite(parsed.version)
      ? Math.floor(parsed.version)
      : 0;
    // Newer saves are left untouched rather than silently downgraded.
    if (version > OPERATION_SAVE_VERSION) return false;
    const rawMastery = isRecord(parsed.mastery) ? parsed.mastery : parsed;
    this.mastery = this.sanitizeMastery(rawMastery);
    return true;
  }

  /** Persist the current mastery. Storage failures are swallowed. */
  save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(
        OPERATION_SAVE_KEY,
        JSON.stringify({ version: OPERATION_SAVE_VERSION, mastery: this.mastery }),
      );
    } catch {
      // Quota/security errors must never break gameplay.
    }
  }

  /** Wipe mastery back to defaults and remove the save slot. */
  reset(): void {
    this.mastery = createDefaultMastery();
    if (this.storage) {
      try {
        this.storage.removeItem(OPERATION_SAVE_KEY);
      } catch {
        // Ignore storage failures.
      }
    }
  }

  getMastery(): Readonly<OperationMastery> {
    return this.mastery;
  }

  // --- XP, currency, style, reputation --------------------------------------

  /**
   * Add skate XP. Returns whether the skate level increased and the new level.
   * `source` is accepted for call-site bookkeeping (quests, tricks, missions).
   */
  addXp(amount: number, source?: string): AddXpResult {
    void source;
    const before = this.mastery.skateLevel;
    if (!Number.isFinite(amount) || amount <= 0) {
      return { leveledUp: false, newLevel: before };
    }
    this.mastery.skateXp = safeNonNegative(this.mastery.skateXp + amount);
    this.mastery.skateLevel = skateLevelForXp(this.mastery.skateXp);
    const leveledUp = this.mastery.skateLevel > before;
    this.save();
    return { leveledUp, newLevel: this.mastery.skateLevel };
  }

  /** Add XP to a weapon's equipment track. */
  addEquipmentXp(weaponId: string, amount: number): AddEquipmentXpResult {
    const id = sanitizeId(weaponId);
    if (!id) return { leveledUp: false, level: 1 };
    const previousXp = this.mastery.equipmentXp[id] ?? 0;
    const before = equipmentLevelForXp(previousXp);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { leveledUp: false, level: before };
    }
    const nextXp = previousXp + amount;
    this.mastery.equipmentXp[id] = nextXp;
    const level = equipmentLevelForXp(nextXp);
    this.save();
    return { leveledUp: level > before, level };
  }

  /** Equipment level for a weapon id (1 when untouched). */
  getEquipmentLevel(weaponId: string): number {
    const id = sanitizeId(weaponId);
    if (!id) return 1;
    return equipmentLevelForXp(this.mastery.equipmentXp[id] ?? 0);
  }

  /** Add Style Cash. Returns the new balance. */
  addCurrency(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return this.mastery.currency;
    const gain = Math.floor(amount);
    if (gain <= 0) return this.mastery.currency;
    this.mastery.currency += gain;
    this.save();
    return this.mastery.currency;
  }

  /** Spend Style Cash. Returns false when the amount is invalid or unaffordable. */
  spendCurrency(amount: number): boolean {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const cost = Math.ceil(amount);
    if (this.mastery.currency < cost) return false;
    this.mastery.currency -= cost;
    this.save();
    return true;
  }

  /** Add (or subtract, clamped at 0) district reputation. Returns the new total. */
  addReputation(district: DistrictId | 'fortress', amount: number): number {
    if (!REPUTATION_DISTRICTS.includes(district)) {
      return 0;
    }
    const current = this.mastery.districtReputation[district] ?? 0;
    if (!Number.isFinite(amount) || amount === 0) return current;
    const next = Math.max(0, current + amount);
    this.mastery.districtReputation[district] = next;
    this.save();
    return next;
  }

  /** Accumulate style points (feeds style-rank requirements). Returns the new rank total. */
  recordStyle(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return this.mastery.styleRank;
    this.mastery.styleRank = safeNonNegative(this.mastery.styleRank + amount);
    this.mastery.totalStyleEarned = safeNonNegative(this.mastery.totalStyleEarned + amount);
    this.save();
    return this.mastery.styleRank;
  }

  /** Record one or more eliminations. Returns the new total. */
  recordElimination(count = 1): number {
    if (!Number.isFinite(count) || count <= 0) return this.mastery.totalEliminations;
    this.mastery.totalEliminations = safeCount(this.mastery.totalEliminations + count);
    this.save();
    return this.mastery.totalEliminations;
  }

  /** Record a collected campaign secret. Returns true if newly added. */
  recordSecret(id: string): boolean {
    const safe = sanitizeId(id);
    if (!safe || this.mastery.collectedSecrets.includes(safe)) return false;
    this.mastery.collectedSecrets.push(safe);
    this.save();
    return true;
  }

  // --- ownership & unlock requirements --------------------------------------

  ownsWeapon(id: string): boolean {
    return typeof id === 'string' && this.mastery.ownedWeapons.includes(id);
  }

  ownsComponent(id: string): boolean {
    return typeof id === 'string' && this.mastery.ownedComponents.includes(id);
  }

  /** Explicitly grant a weapon (mission reward/admin). True when newly added. */
  unlockWeapon(id: string): boolean {
    const safe = sanitizeId(id);
    if (!safe || this.mastery.ownedWeapons.includes(safe)) return false;
    this.mastery.ownedWeapons.push(safe);
    this.save();
    return true;
  }

  /** Explicitly grant a component (mission reward/admin). True when newly added. */
  unlockComponent(id: string): boolean {
    const safe = sanitizeId(id);
    if (!safe || this.mastery.ownedComponents.includes(safe)) return false;
    this.mastery.ownedComponents.push(safe);
    this.save();
    return true;
  }

  /**
   * A weapon is unlocked when explicitly owned OR its requirement is passively
   * satisfied (default/level/mission/boss/style-rank/collection). Currency
   * items unlock only once purchased and appear in `ownedWeapons`.
   */
  isWeaponUnlocked(def: WeaponDefinition): boolean {
    if (!def || !sanitizeId(def.id)) return false;
    if (this.ownsWeapon(def.id)) return true;
    return this.isRequirementUnlocked(def.unlock);
  }

  /** Component counterpart of `isWeaponUnlocked`. */
  isComponentUnlocked(def: ComponentDefinition): boolean {
    if (!def || !sanitizeId(def.id)) return false;
    if (this.ownsComponent(def.id)) return true;
    return this.isRequirementUnlocked(def.unlock);
  }

  /**
   * True when `tryPurchaseUnlock(def)` would currently succeed: the item is
   * not yet owned, and either its currency cost is affordable or its passive
   * requirement is already satisfied (a free claim).
   */
  canUnlock(def: WeaponDefinition | ComponentDefinition): boolean {
    if (!def || !sanitizeId(def.id)) return false;
    const owned = isWeaponDefinition(def) ? this.ownsWeapon(def.id) : this.ownsComponent(def.id);
    if (owned) return false;
    const req = def.unlock;
    if (req?.type === 'currency') {
      return this.mastery.currency >= Math.max(0, Math.floor(req.cost ?? 0));
    }
    return this.isRequirementUnlocked(req);
  }

  /**
   * Claim/purchase a weapon or component unlock. Currency items deduct
   * `unlock.cost`; passive requirements are claimed for free once satisfied.
   * Returns false if already owned, unaffordable or not yet earned.
   */
  tryPurchaseUnlock(def: WeaponDefinition | ComponentDefinition): boolean {
    if (!def || !sanitizeId(def.id) || !this.canUnlock(def)) return false;
    const weapon = isWeaponDefinition(def);
    const req = def.unlock;
    if (req?.type === 'currency') {
      const cost = Math.max(0, Math.floor(req.cost ?? 0));
      if (this.mastery.currency < cost) return false;
      if (cost > 0) this.mastery.currency -= cost;
    }
    if (weapon) this.mastery.ownedWeapons.push(def.id);
    else this.mastery.ownedComponents.push(def.id);
    this.save();
    return true;
  }

  /**
   * Add every catalogue item whose unlock requirement is now satisfied to the
   * owned lists (starter `default` items, level/mission/boss rewards, etc.).
   * Also reconciles ids that were previously sorted as weapons by default
   * (mission reward unlock lists are mixed) once real catalogues are known.
   */
  syncUnlockedCatalog(
    weapons: readonly WeaponDefinition[],
    components: readonly ComponentDefinition[],
  ): { newWeapons: string[]; newComponents: string[] } {
    this.weapons = [...weapons];
    this.components = [...components];
    return this.syncCatalogInternal(true);
  }

  // --- campaign results -----------------------------------------------------

  /**
   * Apply a successful mission result:
   * - first completion grants 100% XP/currency; repeats grant 35%;
   * - rating bonus is added only if the result did not already include it
   *   (CampaignSystem.complete() bakes it into rewards.currency; hand-built
   *   results carrying only the base mission currency get it added here);
   * - reward unlocks / newUnlocks are added to owned weapons/components;
   * - bosses, secrets, reputation (mission district), equipment XP and the
   *   stored best MissionResult are updated;
   * - `masteryUnlocked` lists catalogue items newly unlocked by requirements.
   */
  recordMissionResult(
    result: MissionResult,
    options: RecordMissionResultOptions = {},
  ): OperationProgressionResult {
    const outcome: OperationProgressionResult = {
      newUnlocks: [],
      currencyEarned: 0,
      leveledUp: false,
      masteryUnlocked: [],
    };
    if (!result || result.success !== true) return outcome;
    const mission = getMission(result.missionId);
    if (!mission) return outcome;
    const sanitized = sanitizeMissionResult(result, mission.id);
    if (!sanitized) return outcome;

    const mastery = this.mastery;
    const firstTime = mastery.missionsCompleted[mission.id]?.success !== true;
    const factor = firstTime ? 1 : REPEAT_REWARD_FACTOR;

    // XP and currency (rating bonus applied at most once).
    const bonus = ratingCurrencyBonus(mission.rewards, sanitized.rating);
    const reportedCurrency = sanitized.rewards.currency;
    const fullCurrency = reportedCurrency === mission.rewards.currency && bonus > 0
      ? reportedCurrency + bonus
      : reportedCurrency;
    const xpEarned = Math.round(sanitized.rewards.xp * factor);
    const currencyEarned = Math.round(fullCurrency * factor);

    const beforeLevel = mastery.skateLevel;
    if (xpEarned > 0) {
      mastery.skateXp = safeNonNegative(mastery.skateXp + xpEarned);
      mastery.skateLevel = skateLevelForXp(mastery.skateXp);
    }
    outcome.leveledUp = mastery.skateLevel > beforeLevel;
    if (currencyEarned > 0) mastery.currency += currencyEarned;
    outcome.currencyEarned = currencyEarned;

    // Reward unlocks (weapons and components share one id list).
    const unlockIds = uniqueIds([...sanitized.rewards.unlocks, ...sanitized.newUnlocks]);
    for (const id of unlockIds) {
      const kind = this.classifyUnlock(id);
      const targetList = kind === 'component' ? mastery.ownedComponents : mastery.ownedWeapons;
      const otherList = kind === 'component' ? mastery.ownedWeapons : mastery.ownedComponents;
      if (targetList.includes(id) || otherList.includes(id)) continue;
      targetList.push(id);
      outcome.newUnlocks.push(id);
    }

    // Equipment XP for the weapons used in the mission.
    const weaponIds = uniqueIds(options.weaponIds ?? []);
    if (xpEarned > 0 && weaponIds.length > 0) {
      const equipXp = Math.max(1, Math.round(xpEarned * EQUIPMENT_XP_SHARE));
      for (const weaponId of weaponIds) {
        const previous = mastery.equipmentXp[weaponId] ?? 0;
        mastery.equipmentXp[weaponId] = previous + equipXp;
      }
    }

    // Bosses (explicit + inferred from a boss mission) and secrets.
    const bossIds = uniqueIds([options.defeatedBossId ?? '', mission.bossId ?? '']);
    for (const bossId of bossIds) {
      if (!mastery.bossesDefeated.includes(bossId)) mastery.bossesDefeated.push(bossId);
    }
    if (sanitized.secretFound && mission.secret && !mastery.collectedSecrets.includes(mission.secret.id)) {
      mastery.collectedSecrets.push(mission.secret.id);
    }

    // Store the best successful result for this mission.
    const prior = mastery.missionsCompleted[mission.id];
    const stored: MissionResult = {
      ...sanitized,
      missionId: mission.id,
      rewards: sanitizeRewards(sanitized.rewards),
      newUnlocks: [...sanitized.newUnlocks],
    };
    mastery.missionsCompleted[mission.id] = prior && prior.success && !isBetterResult(stored, prior)
      ? prior
      : stored;

    // District reputation.
    const reputationGain = Math.round(REPUTATION_BY_RATING[sanitized.rating] * factor);
    if (reputationGain > 0) {
      const district = mission.districtId;
      mastery.districtReputation[district] = safeNonNegative(
        (mastery.districtReputation[district] ?? 0) + reputationGain,
      );
    }

    // Completing a campaign mission selects campaign mode.
    mastery.selectedMode = 'campaign';

    // Passive catalogue unlocks that just became available.
    const synced = this.syncCatalogInternal(false);
    outcome.masteryUnlocked = [...synced.newWeapons, ...synced.newComponents];

    this.save();
    return outcome;
  }

  /** Alias of `recordMissionResult`. */
  completeMission(
    result: MissionResult,
    options: RecordMissionResultOptions = {},
  ): OperationProgressionResult {
    return this.recordMissionResult(result, options);
  }

  // --- garage ---------------------------------------------------------------

  /** Buy a garage upgrade if it exists, is not owned, meets level and is affordable. */
  purchaseGarageUpgrade(id: string): boolean {
    const upgrade = GARAGE_UPGRADES.find((candidate) => candidate.id === id);
    if (!upgrade) return false;
    const mastery = this.mastery;
    if (mastery.unlockedUpgrades.includes(upgrade.id)) return false;
    if (mastery.skateLevel < upgrade.requiresLevel) return false;
    if (mastery.currency < upgrade.cost) return false;
    mastery.currency -= upgrade.cost;
    mastery.unlockedUpgrades.push(upgrade.id);
    mastery.garageLevel = 1 + mastery.unlockedUpgrades.length;
    this.save();
    return true;
  }

  /** Garage upgrades with purchase/affordability/level flags for UI. */
  getGarageUpgrades(): GarageUpgradeView[] {
    const mastery = this.mastery;
    return GARAGE_UPGRADES.map((upgrade) => ({
      ...upgrade,
      purchased: mastery.unlockedUpgrades.includes(upgrade.id),
      affordable: mastery.currency >= upgrade.cost,
      levelMet: mastery.skateLevel >= upgrade.requiresLevel,
    }));
  }

  // --- modes, sandbox & view ------------------------------------------------

  setSelectedMode(mode: OperationModeId): boolean {
    if (!OPERATION_MODE_IDS.includes(mode)) return false;
    if (this.mastery.selectedMode === mode) return true;
    this.mastery.selectedMode = mode;
    this.save();
    return true;
  }

  /** Merge a partial sandbox settings patch, clamping values to safe ranges. */
  updateSandbox(
    partial: Partial<OperationMastery['sandboxSettings']>,
  ): OperationMastery['sandboxSettings'] {
    const src = isRecord(partial) ? partial : {};
    this.mastery.sandboxSettings = sanitizeSandbox(src, this.mastery.sandboxSettings);
    this.save();
    return { ...this.mastery.sandboxSettings };
  }

  /**
   * Aggregated progression view. `totalWeapons` / `totalComponents` are the
   * catalogue sizes supplied by the caller (orchestrator); owned counts come
   * from the owned lists (run `syncUnlockedCatalog` first for accuracy).
   */
  getView(totalWeapons = 0, totalComponents = 0): OperationProgressionView {
    const mastery = this.mastery;
    const unlockedMissionIds = MISSIONS
      .filter((mission) => !mission.unlockRequirement || requirementSatisfied(mastery, mission.unlockRequirement))
      .map((mission) => mission.id);
    const completedChapterIds = CHAPTERS
      .filter((chapter) => chapter.missionIds.every((id) => mastery.missionsCompleted[id]?.success === true))
      .map((chapter) => chapter.id);
    const nextSkateXp = mastery.skateLevel >= MAX_SKATE_LEVEL
      ? 0
      : Math.max(0, totalSkateXpForLevel(mastery.skateLevel + 1) - mastery.skateXp);
    return {
      mastery,
      skateTitle: skateTitleForLevel(mastery.skateLevel),
      nextSkateXp,
      unlockedMissionIds,
      completedChapterIds,
      defeatedBossIds: [...mastery.bossesDefeated],
      totalWeapons: safeCount(totalWeapons),
      ownedWeapons: mastery.ownedWeapons.length,
      totalComponents: safeCount(totalComponents),
      ownedComponents: mastery.ownedComponents.length,
      // `purchased` is an extra convenience flag consumed by the garage UI
      // (GarageUpgradeDef-compatible; UI also falls back to mastery.unlockedUpgrades).
      garageUpgrades: GARAGE_UPGRADES.map((upgrade) => ({
        ...upgrade,
        purchased: mastery.unlockedUpgrades.includes(upgrade.id),
      })),
    };
  }

  // --- internals ------------------------------------------------------------

  private isRequirementUnlocked(req: UnlockRequirement | undefined): boolean {
    if (!req || req.type === 'default') return true;
    if (req.type === 'currency') return false;
    if (req.type === 'collection') return this.collectionRequirementSatisfied(req);
    return requirementSatisfied(this.mastery, req);
  }

  /**
   * Catalogue-aware evaluation of `collection` requirements (meta-achievements
   * such as "all 15 secrets", "S rating on all missions", "own every weapon",
   * "own at least 80 components", "unlock all lighting/presentation parts").
   * Only explicit owned lists are consulted so this can never recurse into
   * `isWeaponUnlocked` / `isComponentUnlocked`.
   */
  private collectionRequirementSatisfied(req: UnlockRequirement): boolean {
    const mastery = this.mastery;
    if (req.challengeId) return mastery.collectedSecrets.includes(req.challengeId);
    const desc = (req.description ?? '').toLowerCase();
    const ownedWeapons = new Set(mastery.ownedWeapons);
    const ownedComponents = new Set(mastery.ownedComponents);

    if (desc.includes('secret')) {
      const secretMissions = MISSIONS.filter((mission) => !!mission.secret);
      return secretMissions.length > 0
        && secretMissions.every((mission) => mastery.collectedSecrets.includes(mission.secret!.id));
    }
    if (desc.includes('s rating')) {
      return MISSIONS.every(
        (mission) => mastery.missionsCompleted[mission.id]?.success === true
          && mastery.missionsCompleted[mission.id]?.rating === 'S',
      );
    }
    const componentMatch = /at least (\d+)\s+different components/.exec(desc);
    if (componentMatch) return mastery.ownedComponents.length >= Number(componentMatch[1]);
    if (desc.includes('every weapon')) {
      const levelMatch = /garage level (\d+)/.exec(desc);
      if (levelMatch && mastery.garageLevel < Number(levelMatch[1])) return false;
      if (!this.weapons || this.weapons.length === 0) return false;
      // Exclude weapons that share this same "own every weapon" gate so the
      // check is not self-referential.
      const relevant = this.weapons.filter(
        (weapon) => !(
          weapon.unlock?.type === 'collection'
          && (weapon.unlock.description ?? '') === (req.description ?? '')
        ),
      );
      return relevant.length > 0 && relevant.every((weapon) => ownedWeapons.has(weapon.id));
    }
    if (desc.includes('lighting and presentation')) {
      if (!this.components || this.components.length === 0) return false;
      const relevant = this.components.filter(
        (component) => component.category === 'lighting' || component.category === 'presentation',
      );
      return relevant.length > 0 && relevant.every((component) => ownedComponents.has(component.id));
    }
    if (desc.includes('campaign on hard')) {
      if (mastery.sandboxSettings.difficulty !== 'hard') return false;
      if (!this.weapons || this.weapons.length === 0) return false;
      const families = new Set<string>();
      for (const weapon of this.weapons) if (ownedWeapons.has(weapon.id)) families.add(weapon.family);
      return families.size >= 9;
    }
    // Unknown collection wording: fall back to all hidden secrets.
    const secretMissions = MISSIONS.filter((mission) => !!mission.secret);
    return secretMissions.length > 0
      && secretMissions.every((mission) => mastery.collectedSecrets.includes(mission.secret!.id));
  }

  private classifyUnlock(id: string): 'weapon' | 'component' {
    const isComponent = this.components?.some((component) => component.id === id) ?? false;
    const isWeapon = this.weapons?.some((weapon) => weapon.id === id) ?? false;
    if (isComponent && !isWeapon) return 'component';
    return 'weapon';
  }

  private syncCatalogInternal(save: boolean): { newWeapons: string[]; newComponents: string[] } {
    const newWeapons: string[] = [];
    const newComponents: string[] = [];
    const weapons = this.weapons;
    const components = this.components;
    if (!weapons && !components) return { newWeapons, newComponents };
    const mastery = this.mastery;
    const weaponIds = new Set((weapons ?? []).map((weapon) => weapon.id));
    const componentIds = new Set((components ?? []).map((component) => component.id));
    let changed = false;

    // Reconcile mixed reward ids that were tentatively stored as weapons.
    if (weapons && components) {
      for (let i = mastery.ownedWeapons.length - 1; i >= 0; i--) {
        const id = mastery.ownedWeapons[i];
        if (componentIds.has(id) && !weaponIds.has(id)) {
          mastery.ownedWeapons.splice(i, 1);
          if (!mastery.ownedComponents.includes(id)) mastery.ownedComponents.push(id);
          changed = true;
        }
      }
      for (let i = mastery.ownedComponents.length - 1; i >= 0; i--) {
        const id = mastery.ownedComponents[i];
        if (weaponIds.has(id) && !componentIds.has(id)) {
          mastery.ownedComponents.splice(i, 1);
          if (!mastery.ownedWeapons.includes(id)) mastery.ownedWeapons.push(id);
          changed = true;
        }
      }
    }

    for (const weapon of weapons ?? []) {
      if (mastery.ownedWeapons.includes(weapon.id)) continue;
      if (this.isWeaponUnlocked(weapon)) {
        mastery.ownedWeapons.push(weapon.id);
        newWeapons.push(weapon.id);
        changed = true;
      }
    }
    for (const component of components ?? []) {
      if (mastery.ownedComponents.includes(component.id)) continue;
      if (this.isComponentUnlocked(component)) {
        mastery.ownedComponents.push(component.id);
        newComponents.push(component.id);
        changed = true;
      }
    }

    if (changed && save) this.save();
    return { newWeapons, newComponents };
  }

  private sanitizeMastery(raw: Record<string, unknown>): OperationMastery {
    const state = createDefaultMastery();
    state.skateXp = safeNonNegative(raw.skateXp);
    state.skateLevel = skateLevelForXp(state.skateXp);

    if (isRecord(raw.equipmentXp)) {
      for (const [key, value] of Object.entries(raw.equipmentXp)) {
        const id = sanitizeId(key);
        if (!id) continue;
        const xp = safeNonNegative(value);
        if (xp > 0) state.equipmentXp[id] = xp;
      }
    }

    if (isRecord(raw.districtReputation)) {
      for (const district of REPUTATION_DISTRICTS) {
        state.districtReputation[district] = safeNonNegative(raw.districtReputation[district]);
      }
    }

    if (Array.isArray(raw.unlockedUpgrades)) {
      const known = new Set(GARAGE_UPGRADES.map((upgrade) => upgrade.id));
      state.unlockedUpgrades = uniqueIds(raw.unlockedUpgrades).filter((id) => known.has(id));
    }
    state.garageLevel = 1 + state.unlockedUpgrades.length;

    state.currency = safeCount(raw.currency);
    state.styleRank = safeNonNegative(raw.styleRank);
    state.totalEliminations = safeCount(raw.totalEliminations);
    state.totalStyleEarned = safeNonNegative(raw.totalStyleEarned);

    if (isRecord(raw.missionsCompleted)) {
      for (const [rawId, entry] of Object.entries(raw.missionsCompleted)) {
        const id = sanitizeId(rawId);
        if (!id) continue;
        const result = sanitizeMissionResult(entry, id);
        if (result && result.success) state.missionsCompleted[id] = result;
      }
    }

    state.bossesDefeated = Array.isArray(raw.bossesDefeated) ? uniqueIds(raw.bossesDefeated) : [];
    state.collectedSecrets = Array.isArray(raw.collectedSecrets) ? uniqueIds(raw.collectedSecrets) : [];
    state.ownedWeapons = Array.isArray(raw.ownedWeapons) ? uniqueIds(raw.ownedWeapons) : [];
    state.ownedComponents = Array.isArray(raw.ownedComponents) ? uniqueIds(raw.ownedComponents) : [];

    if (typeof raw.selectedMode === 'string' && (OPERATION_MODE_IDS as readonly string[]).includes(raw.selectedMode)) {
      state.selectedMode = raw.selectedMode as OperationModeId;
    }

    if (isRecord(raw.sandboxSettings)) {
      state.sandboxSettings = sanitizeSandbox(raw.sandboxSettings, state.sandboxSettings);
    }

    return state;
  }
}

/** Convenience helper: return a mission result copy with the rating bonus applied if missing. */
export function withFullRatingRewards(result: MissionResult): MissionResult {
  const copy = copyResult(result);
  const mission = getMission(copy.missionId);
  if (!mission || !copy.success) return copy;
  if (copy.rewards.currency === mission.rewards.currency) {
    copy.rewards.currency += ratingCurrencyBonus(mission.rewards, copy.rating);
  }
  return copy;
}
