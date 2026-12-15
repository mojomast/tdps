/**
 * GRIPTAPE — OPERATION KICKFLIP: Style Energy + special abilities.
 *
 * OWNERSHIP: Team A+H. This module is pure simulation logic (no DOM / Three).
 *
 * STYLE ENERGY MODEL
 * ------------------
 * - Energy is clamped to [0, maxEnergy] (default 100) and starts at 60% so
 *   special abilities are usable early in a run.
 * - `totalEarned` only grows (gross style energy earned this run).
 * - `heat` (0..1) tracks recent chain activity and decays exponentially
 *   (tau = 8 s). `multiplier = clamp(1 + 4 * heat, 1, 5)` is the chain
 *   multiplier (1.0 .. 5.0) used by scoring / HUD.
 * - Every energy gain goes through one pipeline:
 *     gain = raw * styleGainMul * (trickOrDie ? TRICK_OR_DIE.styleGainMul : 1)
 *                * (1 + 0.1 * patrioticTier)
 *   clamped to the remaining tank. `drainEvents()` / `onEvent` report side
 *   effects (weapon charge, shield, ability start/stop, slow-mo pulse, combo
 *   guard) so the Game can route them without this module knowing about
 *   weapons, shields or the EventBus's closed GameEvent union.
 * - `tick(dt, ctx)` receives UNSCALED simulation dt. Active ability timers,
 *   cooldowns and the timeline-distorter slow-mo pulse all decrement in that
 *   simulation dt; the Game applies the resulting `getModifiers().timeScale`
 *   to the rest of the world.
 *
 * ABILITIES (keys 1-5)
 * --------------------
 *   1 bullet-time       30 energy, 5 s, 14 s cooldown (from activation): world timeScale 0.35
 *   2 freedom-overdrive 40 energy, 8 s, 20 s cooldown: score x2, speed x1.18
 *   3 eagle-vision      25 energy, 10 s, 15 s cooldown: highlights enemies, score x1.1
 *   4 gravity-vacation  35 energy, 9 s, 18 s cooldown: gravity x0.35, speed x1.03, airtime style x2
 *   5 american-dream    70 energy, 6 s, 30 s cooldown: score x1.5, speed x1.1, gravity x0.7, immune to Trick-or-Die drain
 *
 * Cooldowns start at activation (`cooldowns[id] = def.cooldown`, and every
 * shipped ability has cooldown >= duration), so the next activation is
 * possible `def.cooldown` seconds after the previous one.
 */
import type {
  AbilityDefinition,
  AbilityId,
  ComponentEffects,
  EventBusLike,
  GameEvent,
  StyleEnergyState,
  TrickCategory,
} from '../contracts';
import { clamp, clamp01 } from '../core/math';
import { TRICK_OR_DIE } from './modes';

// ---------------------------------------------------------------------------
// Public constants
// ---------------------------------------------------------------------------

export const STYLE_DEFAULT_MAX_ENERGY = 100;
export const STYLE_MIN_MAX_ENERGY = 10;
export const STYLE_MAX_MAX_ENERGY = 1000;
export const STYLE_START_ENERGY_FRACTION = 0.6;
export const STYLE_MAX_MULTIPLIER = 5;
/** Exponential decay time constant for `heat` (seconds). */
export const STYLE_HEAT_DECAY_TAU = 8;
/** Timeline distorter slow-mo pulse duration (seconds). */
export const SLOW_MO_PULSE_DURATION = 1.5;
export const SLOW_MO_MIN_POWER = 0.1;
export const SLOW_MO_MAX_POWER = 0.7;
/** Fallback slow-mo strength when `slowMoOnChain` is set but `slowMoPower` is 0. */
export const DEFAULT_SLOW_MO_POWER = 0.25;
/** Maximum combo-guard charges bankable at once. */
export const MAX_COMBO_GUARD_CHARGES = 3;
/** Default max health used to convert perfectLandingShield fraction -> shield points. */
export const STYLE_DEFAULT_MAX_HEALTH = 100;
/** Perfect-landing window: soft impact + tiny rotation residual. */
export const PERFECT_LANDING_MAX_IMPACT = 2.4;
export const PERFECT_LANDING_MAX_ROTATION_RESIDUAL = 0.1;

/** Base style energy per trick category (before points/quality scaling). */
export const TRICK_CATEGORY_ENERGY: Readonly<Record<TrickCategory, number>> = Object.freeze({
  flip: 6,
  shove: 5,
  grab: 6,
  grind: 5,
  manual: 5,
  rotation: 5,
  ollie: 2,
  gap: 10,
});

export const ABILITY_IDS: readonly AbilityId[] = Object.freeze([
  'bullet-time',
  'freedom-overdrive',
  'eagle-vision',
  'gravity-vacation',
  'american-dream',
]);

/** Static modifiers contributed by each ability while active. */
export interface AbilityEffectSpec {
  timeScale?: number;
  gravityMul?: number;
  scoreMul?: number;
  speedMul?: number;
  eagleVision?: boolean;
  airtimeEnergyMul?: number;
  immuneToDrain?: boolean;
  screenTint?: string;
}

export const ABILITY_EFFECTS: Readonly<Record<AbilityId, Readonly<AbilityEffectSpec>>> = Object.freeze({
  'bullet-time': Object.freeze({ timeScale: 0.35, screenTint: '#45d6ff' }),
  'freedom-overdrive': Object.freeze({ scoreMul: 2, speedMul: 1.18, screenTint: '#ffd447' }),
  'eagle-vision': Object.freeze({ scoreMul: 1.1, eagleVision: true, screenTint: '#ffb347' }),
  'gravity-vacation': Object.freeze({
    gravityMul: 0.35,
    speedMul: 1.03,
    airtimeEnergyMul: 2,
    screenTint: '#b388ff',
  }),
  'american-dream': Object.freeze({
    scoreMul: 1.5,
    speedMul: 1.1,
    gravityMul: 0.7,
    immuneToDrain: true,
    screenTint: '#ff3b4f',
  }),
});

/** Tint priority when several abilities are active at once. */
const TINT_PRIORITY: readonly AbilityId[] = Object.freeze([
  'american-dream',
  'bullet-time',
  'freedom-overdrive',
  'eagle-vision',
  'gravity-vacation',
]);

/**
 * The five special abilities. Energy costs, durations, cooldowns, key hints
 * (keys 1-5) and colours line up with the operation contracts.
 */
export const ABILITY_DEFINITIONS: readonly AbilityDefinition[] = Object.freeze(
  (
    [
      {
        id: 'bullet-time',
        name: 'Bullet Time',
        tagline: 'Everyone else can wait.',
        description:
          'Dilates the world to 35% speed while you keep skating at full pace. Line up tricks and shots in glorious slow motion.',
        energyCost: 30,
        duration: 5,
        cooldown: 14,
        keyHint: '1',
        color: '#45d6ff',
      },
      {
        id: 'freedom-overdrive',
        name: 'Freedom Overdrive',
        tagline: 'Double the score. Zero paperwork.',
        description:
          'Doubles all score and style points and boosts skating speed by 18%. Freedom is mandatory.',
        energyCost: 40,
        duration: 8,
        cooldown: 20,
        keyHint: '2',
        color: '#ffd447',
      },
      {
        id: 'eagle-vision',
        name: 'Eagle Vision',
        tagline: 'The eagle sees all. Mostly your combo.',
        description:
          'Highlights enemies, weak points and collectibles through cover, grants +10% score and paints the world in freedom orange.',
        energyCost: 25,
        duration: 10,
        cooldown: 15,
        keyHint: '3',
        color: '#ffb347',
      },
      {
        id: 'gravity-vacation',
        name: 'Gravity Vacation',
        tagline: 'A well-earned break from Newton.',
        description:
          'Cuts gravity to 35% for floaty airs, doubles airtime style energy and adds a small speed boost.',
        energyCost: 35,
        duration: 9,
        cooldown: 18,
        keyHint: '4',
        color: '#b388ff',
      },
      {
        id: 'american-dream',
        name: 'American Dream',
        tagline: 'Two point five houses, one skateboard.',
        description:
          'The ultimate flex: +50% score, +10% speed, 30% lighter gravity and complete immunity to Trick-or-Die drain.',
        energyCost: 70,
        duration: 6,
        cooldown: 30,
        keyHint: '5',
        color: '#ff3b4f',
      },
    ] as const
  ).map((def) => Object.freeze({ ...def })) as AbilityDefinition[],
);

const ABILITY_BY_ID: Readonly<Record<AbilityId, AbilityDefinition>> = (() => {
  const out = {} as Record<AbilityId, AbilityDefinition>;
  for (const def of ABILITY_DEFINITIONS) out[def.id] = def;
  return out;
})();

/** Look up an ability definition (undefined for unknown ids at runtime). */
export function getAbilityDefinition(id: AbilityId): AbilityDefinition | undefined {
  return ABILITY_BY_ID[id];
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * Side effects surfaced through `drainEvents()` / `onEvent`.
 * - `weapon-charge.amount` is a fraction of a magazine/charge unit (same
 *   units as ComponentEffects.kickflipCharge, e.g. 0.05 = 5%).
 * - `shield.amount` is shield points (perfectLandingShield fraction × maxHealth).
 * - `ability-extended.added` is seconds added to an active ability.
 */
export type StyleSystemEvent =
  | { type: 'weapon-charge'; amount: number; source: 'kickflip' }
  | { type: 'shield'; amount: number; source: 'perfect-landing' }
  | { type: 'ability'; id: AbilityId; active: boolean; remaining: number }
  | { type: 'slow-mo-pulse'; duration: number; power: number; chain: number }
  | { type: 'combo-guard'; chargesLeft: number; protectedPoints: number }
  | { type: 'ability-extended'; id: AbilityId; added: number };

/**
 * Fully resolved, sanitized component effects consumed by the style system.
 * Units follow ComponentEffects in the catalog:
 * - kickflipCharge: fraction of a magazine per kickflip (0.05 = 5%)
 * - grindEnergyPerSec: extra style energy per second while grinding
 * - manualPowerupExtend: fraction added to active ability timers on a landed manual (0.25 = +25%)
 * - airtimeEnergyBonus: fractional bonus to landing airtime energy and flip-trick energy (0.12 = +12%)
 * - perfectLandingShield: fraction of max health granted as shield on a perfect landing (0.3 = 30%)
 * - comboGuard: fractional guard charge per chain activity; whole part = starting charges
 * - slowMoOnChain: slow-mo meter fill per chain activity (1.0 = one pulse; 0.35 = pulse every ~3 activities)
 * - slowMoPower: slow-mo strength (0.2 = world timeScale 0.8 during a pulse)
 * - patrioticTier: flat tiers adding +10% style gain each
 */
export interface ResolvedStyleEffects {
  styleGainMul: number;
  kickflipCharge: number;
  grindEnergyPerSec: number;
  manualPowerupExtend: number;
  airtimeEnergyBonus: number;
  perfectLandingShield: number;
  comboGuard: number;
  slowMoOnChain: number;
  slowMoPower: number;
  patrioticTier: number;
}

export interface StyleSystemOptions {
  maxEnergy?: number;
  trickOrDie?: boolean;
  /** Optional bus. ONLY `ui:toast` is ever emitted (closed GameEvent union). */
  events?: EventBusLike;
  /** Immediate callback mirror of the `drainEvents()` queue. */
  onEvent?: (event: StyleSystemEvent) => void;
  /** Called every tick while Trick-or-Die drain is active (energy first, then health via Game). */
  onDrain?: (drainedEnergy: number, dt: number, energyEmpty: boolean) => void;
  /** Initial energy fraction 0..1 (default 0.6). */
  startEnergyFraction?: number;
  /** Max health used to turn perfectLandingShield fractions into shield points (default 100). */
  maxHealth?: number;
}

export interface StyleTickContext {
  moving: boolean;
  speed: number;
  trickTimeScale?: number;
  gameTimeScale?: number;
}

export interface AbilityActivationResult {
  ok: boolean;
  reason?: 'unknown-ability' | 'already-active' | 'cooldown' | 'insufficient-energy';
}

export interface AbilityRuntimeState {
  id: AbilityId;
  name: string;
  keyHint: string;
  color: string;
  energyCost: number;
  duration: number;
  cooldown: number;
  active: boolean;
  activeRemaining: number;
  cooldownRemaining: number;
  /** 0..1 energy meter fraction. */
  energyFraction: number;
  affordable: boolean;
  /** Not active, not cooling down, and enough energy. */
  ready: boolean;
  blockedReason: AbilityActivationResult['reason'] | null;
}

export interface StyleModifiers {
  /** World/enemy time scale (bullet-time and timeline-distorter slow-mo pulse). */
  timeScale: number;
  gravityMul: number;
  scoreMul: number;
  speedMul: number;
  eagleVision: boolean;
  screenTint: string | null;
  /** Seconds remaining of Freedom Overdrive (0 when inactive). */
  overdrive: number;
  americanDream: boolean;
  bulletTime: boolean;
  /** Timeline distorter pulse remaining seconds (0 when inactive). */
  slowMoPulse: number;
  /** Slow-mo strength of the active pulse (0..1, 0 when inactive). */
  slowMoPower: number;
  /** Multiplier applied to airtime landing style (x2 during Gravity Vacation). */
  airtimeEnergyMul: number;
  /** True while Trick-or-Die cannot drain energy (American Dream active). */
  immuneToTrickOrDie: boolean;
  /** Active abilities with remaining seconds (HUD / viewmodel convenience). */
  active: Partial<Record<AbilityId, number>>;
}

export interface ComboGuardState {
  /** Maximum bankable charges (0 when no comboGuard effect, otherwise 3). */
  max: number;
  charges: number;
  /** Progress (0..1) toward the next charge from fractional comboGuard accumulation. */
  meter: number;
  /** Fractional guard charge accumulated per chain activity. */
  rechargeRate: number;
  active: boolean;
}

export interface ComboAnnouncement {
  text: string;
  /** 1 (small) .. 5 (ludicrous). */
  tier: number;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const TRICK_CATEGORY_SET: ReadonlySet<string> = new Set<string>([
  'flip',
  'shove',
  'grab',
  'grind',
  'manual',
  'rotation',
  'ollie',
  'gap',
]);

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nonNeg(value: unknown, fallback = 0): number {
  return Math.max(0, finiteOr(value, fallback));
}

/** Resolve a trick category from either a category id or a trick name. */
export function resolveTrickCategory(categoryOrName: TrickCategory | string): TrickCategory {
  const raw = typeof categoryOrName === 'string' ? categoryOrName.trim().toLowerCase() : '';
  if (TRICK_CATEGORY_SET.has(raw)) return raw as TrickCategory;
  if (/gap/.test(raw)) return 'gap';
  if (/grind|50-?50|boardslide|nosegrind|5-?0|crooked/.test(raw)) return 'grind';
  if (/manual/.test(raw)) return 'manual';
  if (/grab|indy|melon/.test(raw)) return 'grab';
  if (/ollie|nollie/.test(raw)) return 'ollie';
  if (/kickflip|heelflip|flip|tre\b|varial/.test(raw)) return 'flip';
  if (/shove/.test(raw)) return 'shove';
  if (/180|360|540|spin|rotation/.test(raw)) return 'rotation';
  return 'flip';
}

/**
 * Raw style energy for a completed trick BEFORE loadout multipliers.
 *   (categoryBase + clamp(points,0,5000) * 0.02) * clamp(quality, 0.5, 2), capped at 40.
 * Examples: Kickflip 100 pts q1 -> 8; 360 Flip 400 pts -> 14; Gap 150 pts -> 13.
 * Accepts either a TrickCategory or a trick name as first argument.
 */
export function calculateTrickStyle(
  categoryOrName: TrickCategory | string,
  points: number,
  quality = 1,
): number {
  const category = resolveTrickCategory(categoryOrName);
  const base = TRICK_CATEGORY_ENERGY[category] ?? 5;
  const pts = clamp(finiteOr(points, 0), 0, 5000);
  const q = clamp(finiteOr(quality, 1), 0.5, 2);
  const value = clamp((base + pts * 0.02) * q, 0, 40);
  return Math.round(value * 100) / 100;
}

/** Resolve/sanitize component effects for the style system. */
export function resolveStyleEffects(effects?: ComponentEffects | null): ResolvedStyleEffects {
  const e = effects ?? {};
  return {
    styleGainMul: clamp(finiteOr(e.styleGainMul, 1), 0.1, 10),
    kickflipCharge: clamp(nonNeg(e.kickflipCharge), 0, 5),
    grindEnergyPerSec: clamp(nonNeg(e.grindEnergyPerSec), 0, 100),
    manualPowerupExtend: clamp(nonNeg(e.manualPowerupExtend), 0, 5),
    airtimeEnergyBonus: clamp(nonNeg(e.airtimeEnergyBonus), 0, 5),
    perfectLandingShield: clamp(nonNeg(e.perfectLandingShield), 0, 10),
    comboGuard: clamp(nonNeg(e.comboGuard), 0, 10),
    slowMoOnChain: clamp(nonNeg(e.slowMoOnChain), 0, 20),
    slowMoPower: clamp(nonNeg(e.slowMoPower), 0, SLOW_MO_MAX_POWER),
    patrioticTier: Math.floor(clamp(nonNeg(e.patrioticTier), 0, 10)),
  };
}

/** True for kickflips, varial kickflips and 360 flips (tre flips). */
export function isKickflipTrick(trickId: string, definitionId = '', name = ''): boolean {
  const probe = `${trickId} ${definitionId} ${name}`.toLowerCase();
  return /kickflip|tre-?flip|360-?flip/.test(probe);
}

// COMBO CALLOUTS — deterministic, tiered, aggressively patriotic.
export const COMBO_CALLOUTS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze([
    'SIDEWALK STARTER KIT',
    'PAPER ROUTE HUSTLE',
    'CURB APPEAL',
    'MILD PATRIOTISM',
    'SUBURBAN SHUFFLE',
    'NICE LITTLE SCRAP',
  ]),
  Object.freeze([
    'LIBERTY BELL RINGER',
    'APPLE PIE AIRTIME',
    'EAGLE SCOUT SLAM',
    'FREEDOM SEQUENCE',
    'STARS AND STRIPES SLAM',
    'MAIN STREET MENACE',
  ]),
  Object.freeze([
    "UNCLE SAM'S PAPERBOY",
    'MANIFEST DESTINY LINE',
    'BALD EAGLE BONANZA',
    'DECLARATION OF SLICKNESS',
    'CONSTITUTIONAL COMBO',
    'PURSUIT OF HAPPINESS GRIND',
  ]),
  Object.freeze([
    'BALD EAGLE COMBO',
    'FREEDOM OVERLOAD',
    'STATUE OF LIBERTY SLAM',
    'WASHINGTON MONUMENT MASTERPIECE',
    'STAR-SPANGLED SHOWSTOPPER',
    'FOURTH OF JULY JAM',
  ]),
  Object.freeze([
    'AMERICAN DREAM SEQUENCE',
    'UNCLE SAM SLAM',
    'EAGLE SCREECH SUPREME',
    'CONGRESSIONAL MEDAL OF SICKNESS',
    'RED WHITE AND RAD',
    'MANIFEST DESTINY OVERDRIVE',
  ]),
]);

/**
 * Deterministic combo callout. Tier rises with score, combo length and trick
 * variety (categories); text cycles through a tier-specific callout list.
 */
export function comboAnnouncement(
  comboCount: number,
  score: number,
  categories?: readonly (TrickCategory | string)[],
): ComboAnnouncement {
  const count = Math.max(0, Math.floor(finiteOr(comboCount, 0)));
  const safeScore = Math.max(0, finiteOr(score, 0));
  let variety = 0;
  if (categories && categories.length > 0) {
    const seen = new Set<string>();
    for (const c of categories) {
      if (typeof c === 'string' && c.length > 0) seen.add(c.toLowerCase());
    }
    variety = seen.size;
  }
  const power = safeScore + count * 110 + Math.max(0, variety - 1) * 180;
  const tier = power < 260 ? 1 : power < 750 ? 2 : power < 1700 ? 3 : power < 3600 ? 4 : 5;
  const list = COMBO_CALLOUTS[tier - 1] ?? COMBO_CALLOUTS[0];
  const varietyBoost = variety >= 4 ? 1 : 0;
  const index = (((count + Math.floor(safeScore / 100) + tier + varietyBoost) % list.length) + list.length) % list.length;
  return { tier, text: list[index] };
}

function zeroAbilities(): Record<AbilityId, number> {
  return {
    'bullet-time': 0,
    'freedom-overdrive': 0,
    'eagle-vision': 0,
    'gravity-vacation': 0,
    'american-dream': 0,
  };
}

// ---------------------------------------------------------------------------
// StyleEnergySystem
// ---------------------------------------------------------------------------

export class StyleEnergySystem {
  private readonly maxEnergy: number;
  private readonly maxHealth: number;
  private readonly trickOrDie: boolean;
  private readonly startFraction: number;
  private readonly events?: EventBusLike;
  private readonly onEvent?: (event: StyleSystemEvent) => void;
  private readonly onDrain?: (drainedEnergy: number, dt: number, energyEmpty: boolean) => void;

  private energy: number;
  private heat = 0;
  private totalEarned = 0;
  private moving = false;
  private active: Record<AbilityId, number> = zeroAbilities();
  private cooldowns: Record<AbilityId, number> = zeroAbilities();
  private effects: ResolvedStyleEffects = resolveStyleEffects(undefined);
  private guardCharges = 0;
  private guardMeter = 0;
  private slowMoPulse = 0;
  private slowMoPower = 0;
  private slowMoMeter = 0;
  private chainCount = 0;
  private draining = false;
  private clock = 0;
  private lastReason = 'init';
  private eventQueue: StyleSystemEvent[] = [];

  constructor(options: StyleSystemOptions = {}) {
    this.maxEnergy = clamp(
      finiteOr(options.maxEnergy, STYLE_DEFAULT_MAX_ENERGY),
      STYLE_MIN_MAX_ENERGY,
      STYLE_MAX_MAX_ENERGY,
    );
    this.maxHealth = clamp(finiteOr(options.maxHealth, STYLE_DEFAULT_MAX_HEALTH), 1, 100000);
    this.trickOrDie = options.trickOrDie === true;
    this.startFraction = clamp01(finiteOr(options.startEnergyFraction, STYLE_START_ENERGY_FRACTION));
    this.events = options.events;
    this.onEvent = options.onEvent;
    this.onDrain = options.onDrain;
    this.energy = this.maxEnergy * this.startFraction;
  }

  // --- Queries -------------------------------------------------------------

  /** True while Trick-or-Die is draining energy this tick. */
  get isDraining(): boolean {
    return this.draining;
  }

  /** True when the energy tank is empty. */
  get energyEmpty(): boolean {
    return this.energy <= 1e-9;
  }

  get trickOrDieEnabled(): boolean {
    return this.trickOrDie;
  }

  get clockSeconds(): number {
    return this.clock;
  }

  get lastGainReason(): string {
    return this.lastReason;
  }

  getEffects(): ResolvedStyleEffects {
    return { ...this.effects };
  }

  /** Chain multiplier derived from heat (1.0 .. 5.0). */
  getMultiplier(): number {
    return clamp(1 + (STYLE_MAX_MULTIPLIER - 1) * this.heat, 1, STYLE_MAX_MULTIPLIER);
  }

  getState(): StyleEnergyState {
    const active: Partial<Record<AbilityId, number>> = {};
    const cooldowns: Partial<Record<AbilityId, number>> = {};
    for (const id of ABILITY_IDS) {
      if (this.active[id] > 0) active[id] = this.active[id];
      if (this.cooldowns[id] > 0) cooldowns[id] = this.cooldowns[id];
    }
    return {
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      heat: this.heat,
      totalEarned: this.totalEarned,
      active,
      cooldowns,
      moving: this.moving,
      multiplier: this.getMultiplier(),
    };
  }

  getEnergy(): number {
    return this.energy;
  }

  isActive(id: AbilityId): boolean {
    return (this.active[id] ?? 0) > 0;
  }

  getActiveRemaining(id: AbilityId): number {
    return this.active[id] ?? 0;
  }

  getCooldownRemaining(id: AbilityId): number {
    return this.cooldowns[id] ?? 0;
  }

  getComboGuard(): ComboGuardState {
    const enabled = this.effects.comboGuard > 0;
    return {
      max: enabled ? MAX_COMBO_GUARD_CHARGES : 0,
      charges: this.guardCharges,
      meter: this.guardMeter,
      rechargeRate: enabled ? this.effects.comboGuard - Math.floor(this.effects.comboGuard) : 0,
      active: this.guardCharges > 0,
    };
  }

  getStatus(): {
    slowMoPulse: number;
    slowMoPower: number;
    slowMoMeter: number;
    chainCount: number;
    guardCharges: number;
    guardMeter: number;
  } {
    return {
      slowMoPulse: this.slowMoPulse,
      slowMoPower: this.slowMoPower,
      slowMoMeter: this.slowMoMeter,
      chainCount: this.chainCount,
      guardCharges: this.guardCharges,
      guardMeter: this.guardMeter,
    };
  }

  /** Per-ability runtime view for HUD rendering (in key order 1-5). */
  getAbilityState(): AbilityRuntimeState[] {
    const energyFraction = clamp01(this.energy / this.maxEnergy);
    return ABILITY_DEFINITIONS.map((def) => {
      const activeRemaining = this.active[def.id] ?? 0;
      const cooldownRemaining = this.cooldowns[def.id] ?? 0;
      const affordable = this.energy + 1e-9 >= def.energyCost;
      const isActiveNow = activeRemaining > 0;
      const onCooldown = cooldownRemaining > 0;
      let blockedReason: AbilityRuntimeState['blockedReason'] = null;
      if (isActiveNow) blockedReason = 'already-active';
      else if (onCooldown) blockedReason = 'cooldown';
      else if (!affordable) blockedReason = 'insufficient-energy';
      return {
        id: def.id,
        name: def.name,
        keyHint: def.keyHint,
        color: def.color,
        energyCost: def.energyCost,
        duration: def.duration,
        cooldown: def.cooldown,
        active: isActiveNow,
        activeRemaining,
        cooldownRemaining,
        energyFraction,
        affordable,
        ready: blockedReason === null,
        blockedReason,
      };
    });
  }

  /** Combined modifiers from all active abilities + timeline-distorter pulse. */
  getModifiers(): StyleModifiers {
    let timeScale = 1;
    let gravityMul = 1;
    let scoreMul = 1;
    let speedMul = 1;
    let eagleVision = false;
    let airtimeEnergyMul = 1;
    let immuneToTrickOrDie = false;
    let screenTint: string | null = null;

    const bulletTime = this.active['bullet-time'] > 0;
    const overdrive = this.active['freedom-overdrive'] > 0 ? this.active['freedom-overdrive'] : 0;
    const americanDream = this.active['american-dream'] > 0;

    for (const id of ABILITY_IDS) {
      if (this.active[id] <= 0) continue;
      const spec = ABILITY_EFFECTS[id];
      if (spec.timeScale !== undefined) timeScale = Math.min(timeScale, spec.timeScale);
      if (spec.gravityMul !== undefined) gravityMul *= spec.gravityMul;
      if (spec.scoreMul !== undefined) scoreMul *= spec.scoreMul;
      if (spec.speedMul !== undefined) speedMul *= spec.speedMul;
      if (spec.eagleVision) eagleVision = true;
      if (spec.airtimeEnergyMul !== undefined) airtimeEnergyMul *= spec.airtimeEnergyMul;
      if (spec.immuneToDrain) immuneToTrickOrDie = true;
    }

    if (this.slowMoPulse > 0) {
      timeScale = Math.min(timeScale, clamp(1 - this.slowMoPower, 0.1, 1));
    }

    for (const id of TINT_PRIORITY) {
      if (this.active[id] > 0) {
        const tint = ABILITY_EFFECTS[id].screenTint;
        if (tint) {
          screenTint = tint;
          break;
        }
      }
    }

    const active: Partial<Record<AbilityId, number>> = {};
    for (const id of ABILITY_IDS) {
      if (this.active[id] > 0) active[id] = this.active[id];
    }

    return {
      timeScale,
      gravityMul,
      scoreMul,
      speedMul,
      eagleVision,
      screenTint,
      overdrive,
      americanDream,
      bulletTime,
      slowMoPulse: this.slowMoPulse,
      slowMoPower: this.slowMoPulse > 0 ? this.slowMoPower : 0,
      airtimeEnergyMul,
      immuneToTrickOrDie,
      active,
    };
  }

  /** Preview trick energy (before clamping to tank, after loadout multipliers). */
  getTrickEnergyPreview(categoryOrName: TrickCategory | string, points: number, quality = 1): number {
    const raw = calculateTrickStyle(categoryOrName, points, quality);
    return raw * this.gainMultiplier();
  }

  // --- Lifecycle / configuration ------------------------------------------

  reset(): void {
    this.energy = this.maxEnergy * this.startFraction;
    this.heat = 0;
    this.totalEarned = 0;
    this.moving = false;
    this.active = zeroAbilities();
    this.cooldowns = zeroAbilities();
    this.guardCharges = this.initialGuardCharges(this.effects.comboGuard);
    this.guardMeter = 0;
    this.slowMoPulse = 0;
    this.slowMoPower = 0;
    this.slowMoMeter = 0;
    this.chainCount = 0;
    this.draining = false;
    this.clock = 0;
    this.lastReason = 'reset';
    this.eventQueue = [];
  }

  private initialGuardCharges(comboGuard: number): number {
    if (!(comboGuard > 0)) return 0;
    return clamp(Math.floor(comboGuard), 0, MAX_COMBO_GUARD_CHARGES);
  }

  setLoadoutEffects(effects?: ComponentEffects | null): void {
    const next = resolveStyleEffects(effects);
    const previousInitial = this.initialGuardCharges(this.effects.comboGuard);
    const nextInitial = this.initialGuardCharges(next.comboGuard);
    this.effects = next;
    if (next.comboGuard <= 0) {
      this.guardCharges = 0;
      this.guardMeter = 0;
    } else {
      this.guardCharges = clamp(
        this.guardCharges + (nextInitial - previousInitial),
        0,
        MAX_COMBO_GUARD_CHARGES,
      );
    }
  }

  // --- Energy intake -------------------------------------------------------

  private gainMultiplier(): number {
    let mul = this.effects.styleGainMul;
    if (this.trickOrDie) mul *= TRICK_OR_DIE.styleGainMul;
    mul *= 1 + 0.1 * this.effects.patrioticTier;
    return mul;
  }

  private grant(rawBase: number, heatBoost: number, reason: string): number {
    if (!Number.isFinite(rawBase) || rawBase <= 0) return 0;
    const gross = rawBase * this.gainMultiplier();
    if (!Number.isFinite(gross) || gross <= 0) return 0;
    const before = this.energy;
    this.energy = clamp(before + gross, 0, this.maxEnergy);
    const gained = this.energy - before;
    this.totalEarned += gained;
    if (heatBoost > 0) this.heat = clamp01(this.heat + heatBoost);
    this.lastReason = reason;
    return gained;
  }

  /** Add energy from an arbitrary source (applies loadout multipliers, clamps). */
  addEnergy(amount: number, reason = 'manual'): number {
    const base = finiteOr(amount, 0);
    if (base <= 0) return 0;
    const heatBoost = clamp(0.03 + 0.04 * Math.min(1, base / 25), 0.03, 0.08);
    return this.grant(base, heatBoost, reason);
  }

  /** Combat hit style trickle (default 1 raw style per hit). */
  onCombatHit(amount = 1): number {
    return this.grant(nonNeg(amount, 0), 0.045, 'combat-hit');
  }

  /** Elimination style reward from an enemy archetype/boss. */
  registerElimination(styleReward: number): number {
    const reward = finiteOr(styleReward, 0);
    if (reward <= 0) return 0;
    return this.grant(clamp(reward * 0.25, 2, 25), 0.14, 'elimination');
  }

  /**
   * Kickflip landed -> queue `weapon-charge` for trick-amp modules. The amount
   * is a fraction of a magazine/charge unit (ComponentEffects.kickflipCharge,
   * e.g. 0.05 = 5%). Returns the fraction emitted (0 without the effect).
   */
  onKickflipLanded(): number {
    const amount = this.effects.kickflipCharge;
    if (amount <= 0) return 0;
    this.pushEvent({ type: 'weapon-charge', amount, source: 'kickflip' });
    return amount;
  }

  /** Continuous grind style (base + component grindEnergyPerSec). */
  onGrindTick(dt: number, active: boolean): number {
    if (!active || !Number.isFinite(dt) || dt <= 0) return 0;
    const step = Math.min(dt, 60);
    const rate = TRICK_OR_DIE.grindEnergyPerSec + this.effects.grindEnergyPerSec;
    return this.grant(rate * step, 0.05 * step, 'grind-tick');
  }

  /** Continuous manual style (base boosted by manualPowerupExtend). */
  onManualActive(dt: number, active: boolean): number {
    if (!active || !Number.isFinite(dt) || dt <= 0) return 0;
    const step = Math.min(dt, 60);
    const rate = TRICK_OR_DIE.manualEnergyPerSec * (1 + 0.25 * this.effects.manualPowerupExtend);
    return this.grant(rate * step, 0.04 * step, 'manual-tick');
  }

  /**
   * Feed a Game event. Energy-generating events return the energy actually
   * added (after clamping); all other events return 0.
   */
  handleGameEvent(event: GameEvent): number {
    if (!event || typeof event !== 'object') return 0;
    switch (event.type) {
      case 'trick:completed': {
        let base = calculateTrickStyle(event.category, event.points, event.quality);
        // airtimeEnergyBonus also boosts flip tricks ("airtime and flip tricks").
        if (event.category === 'flip' && this.effects.airtimeEnergyBonus > 0) {
          base *= 1 + this.effects.airtimeEnergyBonus;
        }
        const isFlip = isKickflipTrick(
          String(event.trickId ?? ''),
          String(event.definitionId ?? ''),
          String(event.name ?? ''),
        );
        const gained = this.grant(base, 0.1, 'trick');
        this.registerChainActivity();
        if (isFlip) this.onKickflipLanded();
        return gained;
      }
      case 'player:land': {
        if (!event.clean) {
          this.heat = clamp01(this.heat * 0.85);
          return 0;
        }
        const airTime = clamp(nonNeg(event.airTime), 0, 12);
        const mods = this.getModifiers();
        const rawAirtime = Math.min(10, airTime * 2.5 * mods.airtimeEnergyMul);
        const airtimePart = rawAirtime * (1 + this.effects.airtimeEnergyBonus);
        const perfect =
          nonNeg(event.impact) <= PERFECT_LANDING_MAX_IMPACT &&
          Math.abs(finiteOr(event.rotationResidual, 0)) <= PERFECT_LANDING_MAX_ROTATION_RESIDUAL;
        const base = 2 + airtimePart + (perfect ? 4 : 0);
        const gained = this.grant(base, perfect ? 0.14 : 0.07, perfect ? 'perfect-landing' : 'landing');
        if (perfect && this.effects.perfectLandingShield > 0) {
          // perfectLandingShield is a fraction of max health (0.3 -> 30 shield points at 100 HP).
          const shieldPoints = Math.max(1, Math.round(this.effects.perfectLandingShield * this.maxHealth));
          this.pushEvent({
            type: 'shield',
            amount: shieldPoints,
            source: 'perfect-landing',
          });
        }
        return gained;
      }
      case 'grind:start': {
        return this.grant(1.5, 0.04, 'grind-start');
      }
      case 'grind:end': {
        if (!event.success) {
          this.heat = clamp01(this.heat * 0.7);
          return 0;
        }
        const duration = clamp(nonNeg(event.duration), 0, 60);
        const distance = clamp(nonNeg(event.distance), 0, 2000);
        const base = 2 + Math.min(10, duration * 1.4 + distance * 0.1);
        const gained = this.grant(base, 0.1, 'grind');
        this.registerChainActivity();
        return gained;
      }
      case 'manual:start': {
        return this.grant(1, 0.03, 'manual-start');
      }
      case 'manual:end': {
        if (!event.success) {
          this.heat = clamp01(this.heat * 0.7);
          return 0;
        }
        const duration = clamp(nonNeg(event.duration), 0, 90);
        const base = 1.5 + Math.min(8, duration * 0.9);
        const gained = this.grant(base, 0.08, 'manual');
        this.registerChainActivity();
        this.extendActiveAbilities(this.effects.manualPowerupExtend);
        return gained;
      }
      case 'combo:banked': {
        const total = Math.max(
          0,
          finiteOr(event.total, 0),
          finiteOr(event.comboScore, 0),
          nonNeg(event.points) * nonNeg(event.multiplier, 1),
        );
        const tricks = Math.max(0, Math.floor(nonNeg(event.trickCount)));
        const base = clamp(2 + total * 0.006 + tricks * 0.8, 2, 28);
        const gained = this.grant(base, clamp(0.12 + tricks * 0.02, 0.12, 0.35), 'combo');
        this.registerChainActivity();
        return gained;
      }
      case 'combo:lost': {
        this.heat = clamp01(this.heat * 0.4);
        if (this.heat < 0.05) this.chainCount = 0;
        return 0;
      }
      case 'player:bail': {
        this.heat = clamp01(this.heat * 0.25);
        this.chainCount = 0;
        return 0;
      }
      case 'trick:started':
      default:
        return 0;
    }
  }

  /**
   * Called by the orchestrator when a combo is about to be discarded. Charges
   * come from the whole part of `comboGuard` at loadout time plus fractional
   * `comboGuard` accumulation per chain activity (up to 3 banked charges).
   * Consumes one charge and protects the combo (returns true); the caller must
   * then skip its combo loss.
   */
  tryProtectCombo(event: { type: 'combo:lost'; points: number }): boolean {
    const points = finiteOr(event?.points, 0);
    if (this.guardCharges <= 0 || points <= 0) return false;
    this.guardCharges -= 1;
    this.heat = clamp01(this.heat + 0.15);
    this.pushEvent({
      type: 'combo-guard',
      chargesLeft: this.guardCharges,
      protectedPoints: points,
    });
    this.emitToast('COMBO SAVED — CONSTITUTIONAL GUARD!', 'success', 1.8);
    return true;
  }

  // --- Abilities -----------------------------------------------------------

  activate(id: AbilityId): AbilityActivationResult {
    const def = ABILITY_BY_ID[id];
    if (!def) return { ok: false, reason: 'unknown-ability' };
    if ((this.active[id] ?? 0) > 0) return { ok: false, reason: 'already-active' };
    if ((this.cooldowns[id] ?? 0) > 0) return { ok: false, reason: 'cooldown' };
    if (this.energy + 1e-9 < def.energyCost) return { ok: false, reason: 'insufficient-energy' };

    this.energy = Math.max(0, this.energy - def.energyCost);
    this.active[id] = def.duration;
    this.cooldowns[id] = Math.max(def.cooldown, def.duration);
    this.chainCount = 0; // ability activation is not a chain trigger
    this.pushEvent({ type: 'ability', id, active: true, remaining: def.duration });
    this.emitToast(`${def.name.toUpperCase()} — ${def.tagline}`, 'success', 1.8);
    return { ok: true };
  }

  /**
   * Early-cancel an active ability (does not refund energy or cooldown).
   * Returns true when the ability was active.
   */
  consume(id: AbilityId): boolean {
    if (!(id in this.active)) return false;
    if ((this.active[id] ?? 0) <= 0) return false;
    this.active[id] = 0;
    this.pushEvent({ type: 'ability', id, active: false, remaining: 0 });
    return true;
  }

  // --- Simulation tick -----------------------------------------------------

  tick(dt: number, ctx: StyleTickContext): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 60);
    this.clock += step;

    // Ability timers + cooldowns decrement in simulation dt.
    for (const id of ABILITY_IDS) {
      if (this.active[id] > 0) {
        this.active[id] = Math.max(0, this.active[id] - step);
        if (this.active[id] <= 0) {
          this.active[id] = 0;
          this.pushEvent({ type: 'ability', id, active: false, remaining: 0 });
        }
      }
      if (this.cooldowns[id] > 0) {
        this.cooldowns[id] = Math.max(0, this.cooldowns[id] - step);
        if (this.cooldowns[id] <= 1e-9) this.cooldowns[id] = 0;
      }
    }

    // Timeline distorter pulse.
    if (this.slowMoPulse > 0) {
      this.slowMoPulse = Math.max(0, this.slowMoPulse - step);
      if (this.slowMoPulse <= 0) {
        this.slowMoPulse = 0;
        this.slowMoPower = 0;
      }
    }

    this.moving = ctx?.moving === true;
    const speed = nonNeg(ctx?.speed, 0);
    const immune = this.trickOrDie && this.isAbilityDriveImmune();
    const movingFast = this.moving && speed >= TRICK_OR_DIE.minSpeed;

    // Heat decay (exponential, frame-rate independent; faster while draining).
    const drainingNow = this.trickOrDie && !immune && !movingFast;
    const heatTau = drainingNow ? 4 : STYLE_HEAT_DECAY_TAU;
    this.heat *= Math.exp(-step / heatTau);
    if (this.heat < 0.001) this.heat = 0;
    if (this.heat < 0.02) this.chainCount = 0;

    if (this.trickOrDie) {
      if (!immune && !movingFast) {
        this.draining = true;
        const before = this.energy;
        this.energy = Math.max(0, this.energy - TRICK_OR_DIE.drainPerSec * step);
        const drained = before - this.energy;
        const energyEmpty = this.energy <= 1e-9;
        if (this.onDrain) {
          try {
            this.onDrain(drained, step, energyEmpty);
          } catch (err) {
            console.error('[StyleEnergySystem] onDrain callback failed', err);
          }
        }
      } else {
        this.draining = false;
        if (!immune) {
          // Continuous movement flow: deliberately tiny so tricks matter.
          this.grant(TRICK_OR_DIE.flowEnergyPerSec * step, 0.01 * step, 'flow');
        }
      }
    } else {
      this.draining = false;
    }
  }

  // --- Event queue / toasts ------------------------------------------------

  /** Returns and clears queued side-effect events since the last drain. */
  drainEvents(): StyleSystemEvent[] {
    if (this.eventQueue.length === 0) return [];
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }

  /** Read the queue without clearing it. */
  peekEvents(): readonly StyleSystemEvent[] {
    return this.eventQueue;
  }

  // --- Internals -----------------------------------------------------------

  private isAbilityDriveImmune(): boolean {
    return (this.active['american-dream'] ?? 0) > 0;
  }

  private pushEvent(event: StyleSystemEvent): void {
    this.eventQueue.push(event);
    if (this.eventQueue.length > 64) this.eventQueue.splice(0, this.eventQueue.length - 64);
    if (this.onEvent) {
      try {
        this.onEvent(event);
      } catch (err) {
        console.error('[StyleEnergySystem] onEvent callback failed', err);
      }
    }
  }

  private emitToast(text: string, tone: 'info' | 'success' | 'warning' = 'info', duration = 1.6): void {
    if (!this.events) return;
    try {
      this.events.emit('ui:toast', { text, tone, duration });
    } catch (err) {
      console.error('[StyleEnergySystem] toast emit failed', err);
    }
  }

  /**
   * One link in the style chain (trick landed, successful grind/manual, combo
   * banked). Fills the combo-guard and slow-mo meters from fractional
   * component effects.
   */
  private registerChainActivity(): void {
    this.chainCount += 1;

    // Combo guard: fractional comboGuard accumulates charges (max 3 banked).
    const guard = this.effects.comboGuard;
    if (guard > 0) {
      const rate = guard - Math.floor(guard);
      if (rate > 0) {
        this.guardMeter += rate;
        while (this.guardMeter >= 1 - 1e-9) {
          this.guardMeter = Math.max(0, this.guardMeter - 1);
          if (this.guardCharges < MAX_COMBO_GUARD_CHARGES) {
            this.guardCharges += 1;
          } else {
            this.guardMeter = 0;
            break;
          }
        }
      }
    }

    // Timeline distorter: fractional slowMoOnChain accumulates pulse triggers.
    const slowFill = this.effects.slowMoOnChain;
    if (slowFill > 0) {
      this.slowMoMeter += slowFill;
      if (this.slowMoMeter >= 1 - 1e-9) {
        this.slowMoMeter = Math.max(0, this.slowMoMeter - 1);
        const rawPower = this.effects.slowMoPower > 0 ? this.effects.slowMoPower : DEFAULT_SLOW_MO_POWER;
        const power = clamp(rawPower, SLOW_MO_MIN_POWER, SLOW_MO_MAX_POWER);
        this.slowMoPower = power;
        this.slowMoPulse = Math.max(this.slowMoPulse, SLOW_MO_PULSE_DURATION);
        this.pushEvent({
          type: 'slow-mo-pulse',
          duration: this.slowMoPulse,
          power,
          chain: this.chainCount,
        });
      }
    }
  }

  /**
   * manualPowerupExtend is a fraction (0.25 -> +25%). Extends every active
   * ability's remaining time by that fraction, capped at duration + 10 s.
   */
  private extendActiveAbilities(fraction: number): void {
    if (!Number.isFinite(fraction) || fraction <= 0) return;
    const mult = 1 + fraction;
    for (const id of ABILITY_IDS) {
      if (this.active[id] <= 0) continue;
      const maxAllowed = ABILITY_BY_ID[id].duration + 10;
      const next = Math.min(maxAllowed, this.active[id] * mult);
      const added = next - this.active[id];
      if (added > 1e-9) {
        this.active[id] = next;
        this.pushEvent({ type: 'ability-extended', id, added });
      }
    }
  }
}
