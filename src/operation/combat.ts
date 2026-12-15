/**
 * GRIPTAPE — OPERATION KICKFLIP: Arcade Combat System.
 *
 * OWNERSHIP: Team A+H. Pure simulation logic — no DOM, no Three.js imports.
 * Deterministic: seeded PRNG for spread patterns, fixed iteration order with
 * explicit id tie-breakers, bounded loops, finite/clamped state everywhere.
 *
 * DESIGN
 * ------
 * - CombatSystem is decoupled from StyleEnergySystem, VFX, audio and the enemy
 *   simulation through `CombatCallbacks` and the `EnemyPort` interface (the
 *   latter is implemented by the Game / EnemyManager). It never imports Three
 *   or touches entities directly.
 * - A single resolved weapon runtime is enough for the core API; registering
 *   multiple runtimes (via `setLoadout([a, b, ...])`) enables weapon cycling
 *   and `equipWeapon(id)` switching. Per-weapon ammo/cooldown is preserved.
 * - Weapon fire modes (WeaponFireMode): semi, auto, burst, charge, beam,
 *   scatter, continuous, lob. Any shot whose `projectileSpeed > 0` (or any
 *   `lob` shot) spawns a simulated projectile that travels against EnemyPort
 *   each step; everything else resolves as an instant hitscan ray.
 * - `ctx.timeScale` (world time scale from bullet time / slow-mo) scales
 *   projectile movement and status-hook durations. Player weapon timers
 *   (cooldown, reload, charge, burst cadence) run on raw `dt`.
 * - `ctx.targetPoint` is the world point the aim ray hit (crosshair target).
 *   It caps hitscan/beam reach (occlusion), supplies the tracer/beam endpoint
 *   and wall-impact VFX, and is the landing target for lobbed projectiles.
 *
 * WEAPON SPECIALS (data-driven via `weapon.special` + `effects.special`)
 * ----------------------------------------------------------------------
 * Every one of the 36 catalog weapon specials has a canonical entry in
 * SPECIAL_RULES (ids match src/operation/catalog/weapons.ts):
 *   parade-aim, quick-draw, star-round, fine-print, eagle-volley,
 *   rail-ricochet, crossing-fire, audit-mark, kicktail-blast, slam-dunk,
 *   compound-interest, grand-finale, air-support, chain-clause,
 *   circuit-breaker, westward-line, overtime, talon-mark, full-pardon,
 *   applause-break, withholding, spend-spiral, stimulus-package,
 *   talk-forever, scorch, deep-freeze, rolling-thunder, toxic-affair,
 *   zero-g-well, time-slow, superposition, money-printer, supreme-law,
 *   eagle-swarm, liberty-stream, fiscal-cannon.
 * Generic/legacy rules (ricochet, explosive, homing, deadeye, ...) and
 * aliases (normalised to kebab-case) are also resolved; unknown ids fall back
 * to a generic identity rule and still fire normally. Behaviour for each rule
 * is documented in SPECIAL_RULES below.
 *
 * APPROXIMATIONS (no wall/rail physics, enemy status or style-energy port):
 * - rail-ricochet bounces enemy-to-enemy via EnemyPort instead of off rails.
 * - kicktail-blast / full-pardon / supreme-law / liberty-stream surface their
 *   non-damage rewards as CombatStepResult requests (speedBoost,
 *   invulnGranted, timeSlowSeconds, healGranted) for the Game to apply.
 * - parade-aim style refund is granted through onStyle at
 *   fraction * 100 (default max style energy) and reported as
 *   styleRefundFraction.
 * - Game-driven inputs: getStyleFraction (money-printer), player mode
 *   (crossing-fire, talk-forever, parade-aim landing), addCharge (trick-amp
 *   weapon charge) and onKickflipLanded (superposition reload).
 */
import type {
  ComponentEffects,
  ElementId,
  PlayerState,
  RarityTier,
  ResolvedWeaponRuntime,
  Vec3,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponFireMode,
  WeaponHudState,
  WeaponStats,
} from '../contracts';
import { clamp, seededRandom } from '../core/math';
import { firstZoneHit, raySphere, type HitZone, type HitZoneSphere } from './HitZones';

// ---------------------------------------------------------------------------
// Public types (EnemyPort / callbacks / VFX)
// ---------------------------------------------------------------------------

export interface EnemyTarget {
  id: string;
  position: Vec3;
  radius: number;
  /** World-space spheres replacing position/radius for direct hits when nonempty. */
  hitZones?: HitZoneSphere[];
  alive: boolean;
  isBoss?: boolean;
  velocity?: Vec3;
}

export interface EnemyDamageOptions {
  element?: ElementId;
  source?: string;
  point?: Vec3;
  hitZone?: HitZone;
  crit?: boolean;
  splash?: boolean;
  /** Set by armor-piercing specials (fine-print). */
  ignoreArmor?: boolean;
  /** Set by armor-piercing specials (fine-print). */
  ignoreShield?: boolean;
}

export interface EnemyDamageResult {
  damage: number;
  killed: boolean;
  position?: Vec3;
}

/** Implemented by the Game / EnemyManager so CombatSystem stays decoupled. */
export interface EnemyPort {
  getAliveEnemies(): EnemyTarget[];
  damageEnemy(
    id: string,
    amount: number,
    opts?: EnemyDamageOptions,
  ): EnemyDamageResult | null;
}

export type CombatVfxEvent =
  | {
      type: 'muzzle';
      weaponId: string;
      position: Vec3;
      direction: Vec3;
      vfxProfile: string;
      element: ElementId;
      scale: number;
    }
  | {
      type: 'tracer';
      weaponId: string;
      from: Vec3;
      to: Vec3;
      element: ElementId;
      vfxProfile: string;
      hit: boolean;
    }
  | {
      type: 'impact';
      weaponId: string;
      position: Vec3;
      element: ElementId;
      targetId?: string;
      crit: boolean;
      splash: boolean;
      vfxProfile: string;
    }
  | {
      type: 'explosion';
      weaponId: string;
      position: Vec3;
      radius: number;
      /** Pre-falloff splash damage at the centre (used for destructible damage). */
      damage: number;
      element: ElementId;
      source: string;
      vfxProfile?: string;
    }
  | {
      type: 'beam';
      weaponId: string;
      from: Vec3;
      to: Vec3;
      element: ElementId;
      hit: boolean;
      targetId?: string;
      vfxProfile: string;
    }
  | {
      type: 'special';
      weaponId: string;
      special: string;
      label: string;
      position: Vec3;
      targetId?: string;
      direction?: Vec3;
    }
  | { type: 'reload'; weaponId: string; position: Vec3; phase: 'start' | 'finish'; vfxProfile?: string }
  | {
      type: 'weapon-switch';
      weaponId: string;
      previousWeaponId: string | null;
      position: Vec3;
      vfxProfile?: string;
    };

export interface CombatCallbacks {
  onVfx?: (event: CombatVfxEvent) => void;
  onStyle?: (amount: number, label: string) => void;
  onAudio?: (profile: string, intensity?: number) => void;
  onToast?: (text: string) => void;
  onHitmarker?: (crit: boolean, killed: boolean) => void;
}

export interface CombatSystemOptions {
  callbacks?: CombatCallbacks;
  /** When provided, only these weapon ids may be cycled to / equipped. Omit = all registered. */
  unlockedWeapons?: readonly string[];
  /**
   * Optional style-energy fraction provider (0..1) used by the money-printer
   * special ("ammo is free while style is at least half full"). Defaults to 1.
   */
  getStyleFraction?: () => number;
}

export interface CombatStepContext {
  player: PlayerState;
  origin: Vec3;
  aimDir: Vec3;
  targetPoint?: Vec3;
  timeScale?: number;
  enemies?: EnemyPort | null;
}

export type CombatStatusKind =
  | 'burn'
  | 'slow'
  | 'freeze'
  | 'shock'
  | 'gravity-pull'
  | 'quantum-mark'
  | 'freedom-mark'
  | 'time-dilation'
  | 'knockback'
  | 'damage-amp';

/**
 * Status hook emitted for the enemy simulation to consume. Hooks tick down in
 * world-scaled dt and are returned (cloned) by `getStatusHooks()`.
 * Magnitudes by kind:
 *  - burn: damage per second
 *  - slow: speed multiplier (e.g. 0.55)
 *  - freeze: 0 (immobilised while remaining > 0)
 *  - shock: chain jump count (secondary = chain damage)
 *  - gravity-pull: pull strength (secondary = radius)
 *  - quantum-mark / freedom-mark / damage-amp: bonus-damage fraction applied
 *    to the marked target (audit-mark, westward-line, talon-mark, fiscal-cannon)
 *  - time-dilation: local time multiplier
 *  - knockback: impulse metres/second (secondary unused)
 */
export interface CombatStatusHook {
  id: string;
  kind: CombatStatusKind;
  element: ElementId;
  targetId: string | null;
  remaining: number;
  magnitude: number;
  secondary?: number;
  direction?: Vec3;
  weaponId: string;
}

export interface SimProjectileSnapshot {
  id: number;
  weaponId: string;
  position: Vec3;
  velocity: Vec3;
  damage: number;
  element: ElementId;
  splashRadius: number;
  splashDamage: number;
  pierceLeft: number;
  ricochetLeft: number;
  traveled: number;
  range: number;
  age: number;
  fuse: number;
  lob: boolean;
}

export interface CombatStepResult {
  weaponId: string | null;
  /** Trigger pulls that produced a shot this step. */
  triggerPulls: number;
  /** Shots fired (trigger shots + continuous damage ticks). */
  shotsFired: number;
  /** Individual pellets / projectiles / continuous ticks launched. */
  pelletsFired: number;
  /** Successful damageEnemy calls (direct + splash + chain + ricochet + gravity). */
  hits: number;
  kills: number;
  crits: number;
  damageDealt: number;
  ammo: number;
  magazineSize: number;
  reloading: boolean;
  reloadProgress: number;
  fired: boolean;
  dryFire: boolean;
  autoReloaded: boolean;
  reloadStarted: boolean;
  weaponSwitched: boolean;
  /** Style energy requested through `onStyle` this step. */
  styleGain: number;
  /** Style energy cost implied by `stats.styleCost` this step (caller deducts). */
  styleCost: number;
  /** Last style label used this step. */
  label: string;
  element: ElementId;
  charge: number;
  special: string;
  firedWeaponId: string | null;
  /** Requested flat style refund fraction of max energy (parade-aim: 0.15). */
  styleRefundFraction: number;
  /** Health requested from special rules (liberty-stream apple pie: +5). */
  healGranted: number;
  /** Requested invulnerability seconds (full-pardon: 1.5). */
  invulnGranted: number;
  /** Requested skate speed-boost seconds (kicktail-blast point-blank: 1.2). */
  speedBoost: number;
  /** Requested world slow-mo pulse seconds (supreme-law charged shots: 1.5). */
  timeSlowSeconds: number;
}

export interface CombatStateSnapshot {
  weaponId: string | null;
  ammo: number;
  reloading: boolean;
  cooldown: number;
  projectiles: SimProjectileSnapshot[];
  projectileCount: number;
  shotsFired: number;
  hits: number;
  damageDealt: number;
  kills: number;
  statusHooks: CombatStatusHook[];
}

export interface CombatRuntimeLimits {
  maxProjectiles: number;
  maxStatusHooks: number;
  lobGravity: number;
  ricochetRange: number;
  ricochetFalloff: number;
  ricochetMaxBounces: number;
  pierceFalloff: number;
  shockChainRange: number;
  shockChainJumps: number;
  gravityWellRadius: number;
  gravityWellDamageMul: number;
  homingRange: number;
  continuousAmmoPerSec: number;
  continuousDefaultTick: number;
  burstDefaultCount: number;
  spinUpTime: number;
  spinDownTime: number;
  spinUpIntervalMul: number;
  spinDownIntervalMul: number;
  chargeMin: number;
  chargeMinPower: number;
  chargeMaxPower: number;
  maxProjectileLife: number;
  splashEdgeFalloff: number;
}

export const COMBAT_LIMITS: Readonly<CombatRuntimeLimits> = Object.freeze({
  maxProjectiles: 256,
  maxStatusHooks: 64,
  lobGravity: 16,
  ricochetRange: 10,
  ricochetFalloff: 0.65,
  ricochetMaxBounces: 3,
  pierceFalloff: 0.85,
  shockChainRange: 6.5,
  shockChainJumps: 2,
  gravityWellRadius: 5.5,
  gravityWellDamageMul: 0.25,
  homingRange: 28,
  continuousAmmoPerSec: 8,
  continuousDefaultTick: 0.08,
  burstDefaultCount: 3,
  spinUpTime: 1.2,
  spinDownTime: 0.8,
  spinUpIntervalMul: 1.25,
  spinDownIntervalMul: 0.8,
  chargeMin: 0.12,
  chargeMinPower: 0.5,
  chargeMaxPower: 2.2,
  maxProjectileLife: 6,
  splashEdgeFalloff: 0.5,
});

// ---------------------------------------------------------------------------
// Small safe math / vector helpers
// ---------------------------------------------------------------------------

const ELEMENTS: ReadonlySet<string> = new Set([
  'none',
  'fire',
  'ice',
  'shock',
  'toxic',
  'gravity',
  'time',
  'quantum',
  'freedom',
]);

const FIRE_MODES: ReadonlySet<string> = new Set([
  'semi',
  'auto',
  'burst',
  'charge',
  'beam',
  'scatter',
  'continuous',
  'lob',
]);

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nonNeg(value: unknown, fallback = 0): number {
  return Math.max(0, finiteOr(value, fallback));
}

function asElement(value: unknown, fallback: ElementId = 'none'): ElementId {
  return typeof value === 'string' && ELEMENTS.has(value) ? (value as ElementId) : fallback;
}

function asFireMode(value: unknown): WeaponFireMode {
  return typeof value === 'string' && FIRE_MODES.has(value) ? (value as WeaponFireMode) : 'semi';
}

function vec(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

function vCopy(v: Readonly<Vec3> | null | undefined, fallback: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  if (!v) return { ...fallback };
  return {
    x: finiteOr(v.x, fallback.x),
    y: finiteOr(v.y, fallback.y),
    z: finiteOr(v.z, fallback.z),
  };
}

function vFinite(v: Readonly<Vec3> | null | undefined): boolean {
  return (
    !!v &&
    typeof v.x === 'number' &&
    typeof v.y === 'number' &&
    typeof v.z === 'number' &&
    Number.isFinite(v.x) &&
    Number.isFinite(v.y) &&
    Number.isFinite(v.z)
  );
}

function vAdd(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vSub(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vScale(a: Readonly<Vec3>, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function vDot(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function vCross(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function vLen(a: Readonly<Vec3>): number {
  return Math.hypot(a.x, a.y, a.z);
}

function vDist(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function vNorm(a: Readonly<Vec3>, fallback: Vec3 = { x: 0, y: 0, z: -1 }): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z);
  if (!Number.isFinite(l) || l < 1e-9) return { ...fallback };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

function vLerp(a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Orthonormal basis (right, up) perpendicular to a unit direction. */
function basisFromDir(dir: Readonly<Vec3>): { right: Vec3; up: Vec3 } {
  const ref = Math.abs(dir.y) > 0.92 ? vec(1, 0, 0) : vec(0, 1, 0);
  const right = vNorm(vCross(dir, ref), vec(1, 0, 0));
  const up = vNorm(vCross(right, dir), vec(0, 1, 0));
  return { right, up };
}

/** Deterministic cone spread: uniform-ish disc of half-angle `spreadRad`. */
function applySpread(
  dir: Readonly<Vec3>,
  spreadRad: number,
  rng: () => number,
  _pelletIndex: number,
): Vec3 {
  if (!(spreadRad > 1e-6)) return { ...dir };
  const angle = spreadRad * Math.sqrt(rng());
  const theta = rng() * Math.PI * 2;
  const { right, up } = basisFromDir(dir);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const lateral = vAdd(vScale(right, Math.cos(theta)), vScale(up, Math.sin(theta)));
  const out = vAdd(vScale(dir, c), vScale(lateral, s));
  return vNorm(out, { ...dir });
}

// ---------------------------------------------------------------------------
// Weapon special rules
// ---------------------------------------------------------------------------

export interface SpecialRule {
  /** Canonical id(s), e.g. "ricochet" or "freedom+incendiary". */
  id: string;
  label: string;
  /** Flat multiplier on direct damage. */
  damageMul: number;
  /** Multiplier on the fire interval (lower = faster). */
  fireRateMul: number;
  /** Multiplier on reload time (lower = faster). */
  reloadMul: number;
  /** Extra rounds in the magazine. */
  magazineAdd: number;
  /** Multiplier on cone spread. */
  spreadMul: number;
  /** Extra pellets per trigger pull. */
  pelletAdd: number;
  /** Extra pierce targets. */
  pierceAdd: number;
  /** Extra ricochet bounces to nearby enemies. */
  ricochet: number;
  /** Guaranteed crit every Nth shot (0 = never). */
  critEvery: number;
  /** Bonus crit multiplier added on top of stats.critMultiplier (e.g. 0.5 -> x1.5). */
  critMul: number;
  /** Shooting the final round of the magazine is a crit with x2 crit multiplier. */
  lastRoundCrit: boolean;
  /** Fully charged shots (charge >= 0.95) always crit. */
  fullChargeCrit: boolean;
  /** Multiplier on charge power. */
  chargeMul: number;
  /** Added splash radius (metres). */
  splashRadiusAdd: number;
  /** Element override (null = keep weapon element). */
  element: ElementId | null;
  /** Flat multiplier applied when the shot has an element. */
  elementBonusMul: number;
  /** Extra status hook applied on direct hits. */
  status: CombatStatusKind | null;
  statusMagnitude: number;
  statusDuration: number;
  /** Deterministic alternating damage multipliers by shot index. */
  alternate: readonly [number, number] | null;
  /** Projectile homing turn rate (0 = none). */
  homing: number;
  /** Multiplier on knockback hooks. */
  knockbackMul: number;
  /** Multiplier on style gained from hits/kills. */
  styleMul: number;
  /** Sustained fire spin-up (chain gun): interval 1.25x -> 0.8x. */
  spinUp: boolean;
  /** Extra rounds per burst. */
  burstAdd: number;
  /** Immediate chain lightning to nearby enemies on hit. */
  chain: boolean;
  chainJumps: number;
  chainMul: number;
  /** Immediate gravity pull damage + pull hook on hit. */
  gravityWell: boolean;
  /** Toast cadence (every Nth trigger shot) + text. */
  toastEvery: number;
  toastText: string | null;

  // --- Catalog weapon specials (see SPECIAL_RULES for the 36 weapon ids) ---
  /** parade-aim: first shot after a trick landing is a guaranteed crit. */
  trickReadyCrit: boolean;
  /** parade-aim: style refund fraction (0.15 = 15% of max style energy). */
  styleRefundFraction: number;
  /** quick-draw: swap grants a 1.5 s +20% fire-rate buff. */
  quickdrawSwap: boolean;
  /** star-round: every Nth shot bursts for splash damage. */
  fireworkEvery: number;
  /** Base splash only fires on triggered shots (star-round). */
  conditionalSplash: boolean;
  /** fine-print: passes ignoreArmor/ignoreShield to EnemyPort. */
  armorPierce: boolean;
  /** fine-print: bonus damage on the first hit against each enemy (0.5 = +50%). */
  firstHitBonus: number;
  /** eagle-volley: every Nth round launches a homing eagleette. */
  volleyEvery: number;
  volleyDamageMul: number;
  /** rail-ricochet: multiplier on ricochet bounce damage (1.25). */
  ricochetBonusMul: number;
  /** crossing-fire: airborne spread x0.6 and damage x1.15. */
  airborneBonus: boolean;
  /** audit-mark / westward-line / talon-mark / fiscal-cannon: every Nth shot marks. */
  markEvery: number;
  markKind: CombatStatusKind;
  markMagnitude: number;
  markDuration: number;
  /** kicktail-blast: point-blank hits request a speed boost and shove harder. */
  pointBlankBoost: boolean;
  /** slam-dunk: flat style energy granted per elimination. */
  killStyleFlat: number;
  /** compound-interest: stacking damage on repeated hits to the same target. */
  stackingDamage: { perStack: number; maxStacks: number; window: number } | null;
  /** grand-finale: eliminations launch a ring of 7 firework bursts. */
  finaleOnKill: boolean;
  /** air-support: eagle strike every Nth consecutive direct hit. */
  streakEvery: number;
  streakDamageMul: number;
  /** circuit-breaker: eliminations explode and chain to 3 neighbours. */
  circuitBreaker: boolean;
  /** talon-mark: ricochet bounces triggered on elimination. */
  ricochetOnKill: number;
  /** full-pardon: eliminations request 1.5 s invulnerability and refund 1 round. */
  pardonOnKill: boolean;
  /** supreme-law: charged shots request slow-mo seconds. */
  slowTimeOnCharged: number;
  /** applause-break: hitscan aim-assist cone in radians. */
  aimAssistCone: number;
  /** withholding: every Nth round is refunded as a hitscan tracer burst. */
  withholdEvery: number;
  withholdBurst: number;
  withholdDamageMul: number;
  /** spend-spiral: fire-rate ramp while the trigger is held. */
  spiralRamp: boolean;
  rampTime: number;
  rampMaxBonus: number;
  /** stimulus-package: bomblets spawned on explosive projectile impact. */
  splitCount: number;
  splitDamageMul: number;
  /** talk-forever: never reload while the trigger is held and the player moves. */
  neverReloadWhileMoving: boolean;
  /** scorch: eliminations spread fire to nearby enemies. */
  scorch: boolean;
  /** deep-freeze: bonus damage against chilled targets (1.3 = +30%). */
  shatterBonus: number;
  /** rolling-thunder: stun (slow) applied on direct hit. */
  stunDuration: number;
  stunMagnitude: number;
  /** toxic-affair: cloud stacks before confetti detonation. */
  toxicCloudStacks: number;
  /** zero-g-well: gravity well radius / damage multiplier overrides. */
  wellRadius: number;
  wellDamageMul: number;
  /** superposition: extra shot copies + their damage multiplier. */
  echoShots: number;
  echoDamageMul: number;
  /** superposition: fraction of magazine reloaded by onKickflipLanded(). */
  kickflipReloadFraction: number;
  /** money-printer: free ammo while style fraction >= 0.5. */
  freeAmmoAboveStyleHalf: boolean;
  goldenEvery: number;
  goldenRadius: number;
  goldenDamageMul: number;
  /** supreme-law / fiscal-cannon: charged shots pierce up to 16 targets. */
  fullChargePierceAll: boolean;
  /** supreme-law: refund a round when 2+ kills land in one step. */
  refundOnMultiKill: boolean;
  /** eagle-swarm: projectiles swoop back for a second pass after impact. */
  swoopBack: boolean;
  /** liberty-stream: continuous ticks cycle bullet -> firework -> apple pie. */
  libertyStream: boolean;
  /** fiscal-cannon: charged shots consume the whole magazine. */
  magazineDump: boolean;
  /** talon-mark: fully charged shots mark the target. */
  talonMark: boolean;
  /** overtime: damage multiplier against marked/slowed/etc. targets (2 = double). */
  markedTargetBonus: number;
  /** Description used by docs/tests. */
  description: string;
}

const DEFAULT_SPECIAL_RULE: SpecialRule = Object.freeze({
  id: 'none',
  label: 'Standard Issue',
  damageMul: 1,
  fireRateMul: 1,
  reloadMul: 1,
  magazineAdd: 0,
  spreadMul: 1,
  pelletAdd: 0,
  pierceAdd: 0,
  ricochet: 0,
  critEvery: 0,
  critMul: 0,
  lastRoundCrit: false,
  fullChargeCrit: false,
  chargeMul: 1,
  splashRadiusAdd: 0,
  element: null,
  elementBonusMul: 1,
  status: null,
  statusMagnitude: 0,
  statusDuration: 0,
  alternate: null,
  homing: 0,
  knockbackMul: 1,
  styleMul: 1,
  spinUp: false,
  burstAdd: 0,
  chain: false,
  chainJumps: 0,
  chainMul: 0,
  gravityWell: false,
  toastEvery: 0,
  toastText: null,
  trickReadyCrit: false,
  styleRefundFraction: 0,
  quickdrawSwap: false,
  fireworkEvery: 0,
  conditionalSplash: false,
  armorPierce: false,
  firstHitBonus: 0,
  volleyEvery: 0,
  volleyDamageMul: 1,
  ricochetBonusMul: 1,
  airborneBonus: false,
  markEvery: 0,
  markKind: 'damage-amp',
  markMagnitude: 0.25,
  markDuration: 3,
  pointBlankBoost: false,
  killStyleFlat: 0,
  stackingDamage: null,
  finaleOnKill: false,
  streakEvery: 0,
  streakDamageMul: 1,
  circuitBreaker: false,
  ricochetOnKill: 0,
  pardonOnKill: false,
  slowTimeOnCharged: 0,
  aimAssistCone: 0,
  withholdEvery: 0,
  withholdBurst: 0,
  withholdDamageMul: 1,
  spiralRamp: false,
  rampTime: 3,
  rampMaxBonus: 0.4,
  splitCount: 0,
  splitDamageMul: 0.45,
  neverReloadWhileMoving: false,
  scorch: false,
  shatterBonus: 1,
  stunDuration: 0,
  stunMagnitude: 1,
  toxicCloudStacks: 0,
  wellRadius: COMBAT_LIMITS.gravityWellRadius,
  wellDamageMul: COMBAT_LIMITS.gravityWellDamageMul,
  echoShots: 0,
  echoDamageMul: 1,
  kickflipReloadFraction: 0,
  freeAmmoAboveStyleHalf: false,
  goldenEvery: 0,
  goldenRadius: 4,
  goldenDamageMul: 8,
  fullChargePierceAll: false,
  refundOnMultiKill: false,
  swoopBack: false,
  libertyStream: false,
  magazineDump: false,
  talonMark: false,
  markedTargetBonus: 1,
  description: 'No special rule.',
});

type SpecialPartial = Partial<Omit<SpecialRule, 'id'>> & { label: string; description: string };

/**
 * Canonical special rules: the 36 catalog weapon specials plus generic/legacy
 * rules used by tests, components and aliases.
 */
export const SPECIAL_RULES: Readonly<Record<string, Readonly<SpecialPartial>>> = Object.freeze({
  none: {
    label: 'Standard Issue',
    description: 'No special rule — pure resolved stats.',
  },
  reliable: {
    label: 'Old Reliable',
    description: '+5% damage, +10% style gain. It just works.',
    damageMul: 1.05,
    styleMul: 1.1,
  },
  'last-word': {
    label: 'Last Word',
    description: 'The final round in the magazine is a guaranteed x2 crit.',
    lastRoundCrit: true,
    critMul: 0,
  },
  'twin-linked': {
    label: 'Twin-Linked',
    description: '+1 pellet per shot, damage x0.9.',
    pelletAdd: 1,
    damageMul: 0.9,
  },
  suppressive: {
    label: 'Suppressive Fire',
    description: 'Fire interval x0.88, +10% style gain.',
    fireRateMul: 0.88,
    styleMul: 1.1,
  },
  deadeye: {
    label: 'Deadeye',
    description: 'Every 3rd shot is a crit (+0.25 crit multiplier).',
    critEvery: 3,
    critMul: 0.25,
  },
  'wide-choke': {
    label: 'Wide Choke',
    description: '+2 pellets, spread x1.15, damage x0.92.',
    pelletAdd: 2,
    spreadMul: 1.15,
    damageMul: 0.92,
  },
  'drum-fed': {
    label: 'Drum Fed',
    description: '+8 rounds per magazine.',
    magazineAdd: 8,
  },
  incendiary: {
    label: 'Incendiary',
    description: 'Fire element, +10% damage, applies a burn (20% of hit damage per second for 3 s).',
    element: 'fire',
    elementBonusMul: 1.1,
    status: 'burn',
    statusMagnitude: 0.2,
    statusDuration: 3,
  },
  flare: {
    label: 'Flare',
    description: 'Fire element, +1.2 m splash, burn on hit, +25% style gain.',
    element: 'fire',
    splashRadiusAdd: 1.2,
    status: 'burn',
    statusMagnitude: 0.18,
    statusDuration: 2.5,
    styleMul: 1.25,
  },
  'pulse-stun': {
    label: 'Pulse Stun',
    description: 'Shock element; direct hits slow enemies to 45% speed for 1.2 s.',
    element: 'shock',
    status: 'slow',
    statusMagnitude: 0.45,
    statusDuration: 1.2,
  },
  'arc-chain': {
    label: 'Arc Chain',
    description: 'Shock element; hits chain to up to 2 nearby enemies for 40% damage (x0.6 each jump).',
    element: 'shock',
    chain: true,
    chainJumps: 2,
    chainMul: 0.4,
  },
  'rail-pierce': {
    label: 'Rail Pierce',
    description: '+2 pierce, +8% damage.',
    pierceAdd: 2,
    damageMul: 1.08,
  },
  overcharge: {
    label: 'Overcharge',
    description: 'Fully charged shots always crit; +25% charge power, +5% damage.',
    fullChargeCrit: true,
    chargeMul: 1.25,
    damageMul: 1.05,
  },
  headshot: {
    label: 'Headshot',
    description: 'Every 2nd shot is a crit (+0.3 crit multiplier).',
    critEvery: 2,
    critMul: 0.3,
  },
  marksman: {
    label: 'Marksman',
    description: '+12% damage, every 3rd shot crits (+0.25 crit multiplier), +10% style gain.',
    damageMul: 1.12,
    critEvery: 3,
    critMul: 0.25,
    styleMul: 1.1,
  },
  'beam-focus': {
    label: 'Beam Focus',
    description: '+12% damage and +1 pierce.',
    damageMul: 1.12,
    pierceAdd: 1,
  },
  explosive: {
    label: 'Explosive',
    description: '+1.5 m splash radius on impact; detonates on projectile expiry.',
    splashRadiusAdd: 1.5,
  },
  'chain-gun': {
    label: 'Chain Gun',
    description: 'Spins up while firing (interval 1.25x -> 0.8x over 1.2 s), +10 magazine, interval x0.95.',
    spinUp: true,
    magazineAdd: 10,
    fireRateMul: 0.95,
  },
  freeze: {
    label: 'Cryo Freeze',
    description: 'Ice element, +15% damage, freezes enemies for 1.2 s and slows afterwards.',
    element: 'ice',
    elementBonusMul: 1.15,
    status: 'freeze',
    statusMagnitude: 0,
    statusDuration: 1.2,
  },
  toxic: {
    label: 'Toxic',
    description: 'Toxic element, +10% damage, poison burn (14% of hit damage per second for 4 s).',
    element: 'toxic',
    elementBonusMul: 1.1,
    status: 'burn',
    statusMagnitude: 0.14,
    statusDuration: 4,
  },
  'gravity-well': {
    label: 'Gravity Well',
    description: 'Gravity element; +0.8 m splash; hits crush nearby enemies within 5.5 m for 25% damage and apply a gravity-pull hook.',
    element: 'gravity',
    gravityWell: true,
    splashRadiusAdd: 0.8,
  },
  'time-slow': {
    label: 'Time Slow',
    description: 'Time element; hits apply time-dilation (30% local speed) for 2.5 s, +20% style gain.',
    element: 'time',
    status: 'time-dilation',
    statusMagnitude: 0.3,
    statusDuration: 2.5,
    styleMul: 1.2,
  },
  quantum: {
    label: 'Quantum Uncertainty',
    description: 'Quantum element; damage alternates deterministically x1.0 / x1.75 each shot and applies a quantum mark.',
    element: 'quantum',
    alternate: [1, 1.75],
    status: 'quantum-mark',
    statusMagnitude: 0.25,
    statusDuration: 4,
  },
  freedom: {
    label: 'Freedom',
    description: 'Freedom element; every 3rd shot crits (+0.5 crit multiplier), +25% style gain, yells FREEDOM every 5 shots.',
    element: 'freedom',
    critEvery: 3,
    critMul: 0.5,
    styleMul: 1.25,
    toastEvery: 5,
    toastText: 'FREEDOM!',
  },
  ricochet: {
    label: 'Ricochet',
    description: 'Hits bounce to up to 2 extra enemies within 10 m for 65% / 42% damage.',
    ricochet: 2,
  },
  'vault-cannon': {
    label: 'Vault Cannon',
    description: '+15% damage, +50% style gain, x1.5 knockback; every 4th shot shouts TREASURY DEPOSIT.',
    damageMul: 1.15,
    styleMul: 1.5,
    knockbackMul: 1.5,
    toastEvery: 4,
    toastText: 'TREASURY DEPOSIT',
  },
  'monument-gun': {
    label: 'Monument Gun',
    description: '+18% damage, +1 pierce, +0.8 m splash, +15% style gain.',
    damageMul: 1.18,
    pierceAdd: 1,
    splashRadiusAdd: 0.8,
    styleMul: 1.15,
  },
  'eagle-launcher': {
    label: 'Eagle Launcher',
    description: 'Freedom element, +1.8 m splash, every 2nd shot crits (+0.5 crit multiplier), +20% style gain.',
    element: 'freedom',
    splashRadiusAdd: 1.8,
    critEvery: 2,
    critMul: 0.5,
    styleMul: 1.2,
    toastEvery: 3,
    toastText: 'EAGLE LAUNCHED',
  },
  dispenser: {
    label: 'Dispenser',
    description: '+12 magazine, +50% style gain, interval x1.12; every 6th shot dispenses a snack.',
    magazineAdd: 12,
    styleMul: 1.5,
    fireRateMul: 1.12,
    toastEvery: 6,
    toastText: 'SNACK DISPENSED',
  },
  'gdp-cannon': {
    label: 'GDP Cannon',
    description: '+25% damage, +1.2 m splash, +30% style gain, every 4th shot crits (+0.25), every 5th yells STIMULUS PACKAGE.',
    damageMul: 1.25,
    splashRadiusAdd: 1.2,
    styleMul: 1.3,
    critEvery: 4,
    critMul: 0.25,
    toastEvery: 5,
    toastText: 'STIMULUS PACKAGE',
  },
  airblast: {
    label: 'Airblast',
    description: 'x2.2 knockback and a knockback hook on hit, +5% style gain.',
    knockbackMul: 2.2,
    status: 'knockback',
    statusMagnitude: 1,
    statusDuration: 0.25,
    styleMul: 1.05,
  },
  burst: {
    label: 'Burst',
    description: 'Burst mode fires 1 extra round per pull.',
    burstAdd: 1,
  },
  plasma: {
    label: 'Plasma',
    description: 'Shock element, +8% damage, plasma burn (10% of hit damage per second for 2.5 s).',
    element: 'shock',
    damageMul: 1.08,
    status: 'burn',
    statusMagnitude: 0.1,
    statusDuration: 2.5,
  },
  homing: {
    label: 'Homing',
    description: 'Projectiles steer toward the nearest enemy within 28 m at 4.5 rad/s; +10% style gain.',
    homing: 4.5,
    styleMul: 1.1,
  },
  siphon: {
    label: 'Siphon',
    description: '+40% style gain on hit, interval x0.95.',
    styleMul: 1.4,
    fireRateMul: 0.95,
  },

  // --------------------- Catalog weapon specials (36) ---------------------
  'parade-aim': {
    label: 'Parade Aim',
    description:
      'The first shot after landing a trick (air/grind/manual -> ground) is a guaranteed crit and requests a 15% style energy refund.',
    trickReadyCrit: true,
    styleRefundFraction: 0.15,
    styleMul: 1.05,
  },
  'quick-draw': {
    label: 'Quick Draw',
    description:
      'Switching to this weapon grants +20% fire rate for 1.5 s and leaves the first round ready immediately.',
    quickdrawSwap: true,
    fireRateMul: 0.93,
  },
  'star-round': {
    label: 'Star Round',
    description:
      'Every 6th shot launches a firework that bursts for splash damage (base splash only triggers on firework shots).',
    fireworkEvery: 6,
    conditionalSplash: true,
    styleMul: 1.05,
  },
  'fine-print': {
    label: 'Fine Print',
    description:
      'Ignores enemy shields and armor (ignoreArmor/ignoreShield flags) and the first hit on each enemy deals +50% damage.',
    armorPierce: true,
    firstHitBonus: 0.5,
  },
  'eagle-volley': {
    label: 'Eagle Volley',
    description: 'Every 12th round launches a seeking eagleette projectile dealing x3 damage.',
    volleyEvery: 12,
    volleyDamageMul: 3,
  },
  'rail-ricochet': {
    label: 'Rail Ricochet',
    description:
      'Hits ricochet once to a nearby enemy with a x1.25 bounce bonus (65% bounce falloff). Environment rail bounces are approximated via EnemyPort.',
    ricochet: 1,
    ricochetBonusMul: 1.25,
  },
  'crossing-fire': {
    label: 'Crossing Fire',
    description: 'While airborne, spread tightens by 40% and damage increases by 15%.',
    airborneBonus: true,
  },
  'audit-mark': {
    label: 'Audit Mark',
    description:
      'Every 3rd shot marks the target for 3 s, increasing all damage it takes by 25% (damage-amp status hook).',
    markEvery: 3,
    markKind: 'damage-amp',
    markMagnitude: 0.25,
    markDuration: 3,
  },
  'kicktail-blast': {
    label: 'Kicktail Blast',
    description:
      'Point-blank hits (<= 6 m) shove harder (x2 knockback) and request a 1.2 s skate speed boost (result.speedBoost).',
    pointBlankBoost: true,
    knockbackMul: 1.5,
  },
  'slam-dunk': {
    label: 'Slam Dunk',
    description: 'Heavy knockback; eliminations refund 10 flat style energy.',
    killStyleFlat: 10,
    knockbackMul: 1.35,
  },
  'compound-interest': {
    label: 'Compound Interest',
    description:
      'Hits on the same target within 1.5 s stack +8% damage each, up to 5 stacks (+40%).',
    stackingDamage: { perStack: 0.08, maxStacks: 5, window: 1.5 },
  },
  'grand-finale': {
    label: 'Grand Finale',
    description:
      'Eliminations launch a ring of 7 firework bursts (1.6 m radius, fire damage) that ignite nearby enemies.',
    finaleOnKill: true,
  },
  'air-support': {
    label: 'Air Support',
    description:
      'Every 8th consecutive direct hit (within 4 s) calls in an eagle strike for x2.5 damage plus splash.',
    streakEvery: 8,
    streakDamageMul: 2.5,
  },
  'chain-clause': {
    label: 'Chain Clause',
    description: 'Shocked hits arc to 1 nearby enemy for 50% damage.',
    chain: true,
    chainJumps: 1,
    chainMul: 0.5,
  },
  'circuit-breaker': {
    label: 'Circuit Breaker',
    description:
      'Shocked eliminations explode for splash damage and chain to up to 3 neighbours.',
    circuitBreaker: true,
  },
  'westward-line': {
    label: 'Westward Line',
    description:
      'Every shot paints the target: +30% damage taken for 2.5 s (damage-amp) and slowed to 60% speed for 2 s.',
    markEvery: 1,
    markKind: 'damage-amp',
    markMagnitude: 0.3,
    markDuration: 2.5,
    status: 'slow',
    statusMagnitude: 0.6,
    statusDuration: 2,
  },
  overtime: {
    label: 'Overtime',
    description:
      'Hits against marked, slowed, frozen, shocked or time-dilated enemies deal double damage.',
    markedTargetBonus: 2,
  },
  'talon-mark': {
    label: 'Talon Mark',
    description:
      'Fully charged shots mark the target (+25% damage taken for 4 s); eliminations ricochet to one extra enemy.',
    talonMark: true,
    ricochetOnKill: 1,
  },
  'full-pardon': {
    label: 'Full Pardon',
    description:
      'Eliminations request 1.5 s of invulnerability (result.invulnGranted) and refund one round to the magazine.',
    pardonOnKill: true,
  },
  'applause-break': {
    label: 'Applause Break',
    description:
      'Beam shots chain to up to 3 targets for 50% damage and snap to enemies within a 3 degree aim cone.',
    chain: true,
    chainJumps: 3,
    chainMul: 0.5,
    aimAssistCone: 0.055,
  },
  withholding: {
    label: 'Withholding',
    description:
      'Every 20th round is withheld and refunded as a 3-round hitscan tracer burst at 70% damage.',
    withholdEvery: 20,
    withholdBurst: 3,
    withholdDamageMul: 0.7,
  },
  'spend-spiral': {
    label: 'Spend Spiral',
    description: 'Fire rate ramps up while the trigger is held, reaching +40% after 3 s.',
    spiralRamp: true,
    rampTime: 3,
    rampMaxBonus: 0.4,
  },
  'stimulus-package': {
    label: 'Stimulus Package',
    description:
      'Explosive rockets split into 3 smaller bomblets on impact (45% damage, 55% blast radius/damage).',
    splitCount: 3,
    splitDamageMul: 0.45,
  },
  'talk-forever': {
    label: 'Talk Forever',
    description: 'Never reloads while the trigger stays held and the player keeps moving.',
    neverReloadWhileMoving: true,
  },
  scorch: {
    label: 'Scorch',
    description:
      'Hits ignite targets (burn for 25% of hit damage per second over 4 s); eliminations spread fire to nearby enemies.',
    scorch: true,
    status: 'burn',
    statusMagnitude: 0.25,
    statusDuration: 4,
  },
  'deep-freeze': {
    label: 'Deep Freeze',
    description:
      'Hits chill enemies (slow to 40% speed for 2.8 s); chilled targets shatter for +30% damage.',
    shatterBonus: 1.3,
    status: 'slow',
    statusMagnitude: 0.4,
    statusDuration: 2.8,
  },
  'rolling-thunder': {
    label: 'Rolling Thunder',
    description:
      'Lightning chains to up to 4 enemies (45% damage) and stuns them (slow to 25% speed for 1 s).',
    chain: true,
    chainJumps: 4,
    chainMul: 0.45,
    stunDuration: 1,
    stunMagnitude: 0.25,
  },
  'toxic-affair': {
    label: 'Toxic Affair',
    description:
      'Toxic hits stack a lingering cloud up to 5 times on a target; the 5th stack detonates in a confetti blast.',
    toxicCloudStacks: 5,
  },
  'zero-g-well': {
    label: 'Zero-G Well',
    description:
      'Launches a collapsing gravity well: detonations crush nearby enemies (6.5 m, 35% damage) and leave a gravity-pull hook before detonating.',
    gravityWell: true,
    wellRadius: 6.5,
    wellDamageMul: 0.35,
  },
  superposition: {
    label: 'Superposition',
    description:
      'Every shot exists in two places (second copy at 72% damage, offset laterally). onKickflipLanded() reloads 25% of the magazine.',
    echoShots: 1,
    echoDamageMul: 0.72,
    kickflipReloadFraction: 0.25,
  },
  'money-printer': {
    label: 'Money Printer',
    description:
      'Ammo is free while style is at least half full (getStyleFraction provider); every 100th round launches a golden bullion grenade (4 m blast, x8 damage).',
    freeAmmoAboveStyleHalf: true,
    goldenEvery: 100,
    goldenRadius: 4,
    goldenDamageMul: 8,
  },
  'supreme-law': {
    label: 'Supreme Law',
    description:
      'Fully charged shots pierce up to 16 targets and request 1.5 s of slow-mo; 2+ eliminations in one step refund a round.',
    fullChargePierceAll: true,
    refundOnMultiKill: true,
    slowTimeOnCharged: 1.5,
  },
  'eagle-swarm': {
    label: 'Eagle Swarm',
    description:
      'Homing projectiles (4.5 rad/s) swoop back for a second pass after their first impact.',
    swoopBack: true,
    homing: 4.5,
  },
  'liberty-stream': {
    label: 'Liberty Stream',
    description:
      'Continuous ticks cycle bullets -> firework (splash + burn) -> apple pie (heals 5 health via result.healGranted).',
    libertyStream: true,
  },
  'fiscal-cannon': {
    label: 'Fiscal Cannon',
    description:
      'Fully charged shots pierce up to 16 targets, mark targets (+35% damage taken for 5 s) and consume the whole magazine.',
    fullChargePierceAll: true,
    magazineDump: true,
    markEvery: 1,
    markKind: 'damage-amp',
    markMagnitude: 0.35,
    markDuration: 5,
  },
});

/** Alias -> canonical rule id. Keys are normalised kebab-case. */
export const SPECIAL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  standard: 'none',
  basic: 'none',
  default: 'none',
  balanced: 'reliable',
  steady: 'reliable',
  'snub-nose': 'quick-draw',
  snub: 'quick-draw',
  concealed: 'quick-draw',
  quickdraw: 'quick-draw',
  'last-shot': 'last-word',
  'final-word': 'last-word',
  'last-stand': 'last-word',
  twin: 'twin-linked',
  akimbo: 'twin-linked',
  'double-tap': 'twin-linked',
  'suppressive-fire': 'suppressive',
  'run-and-gun': 'suppressive',
  'steady-aim': 'deadeye',
  scatter: 'wide-choke',
  buckshot: 'wide-choke',
  'double-barrel': 'wide-choke',
  drum: 'drum-fed',
  'extended-mag': 'drum-fed',
  burn: 'incendiary',
  ignite: 'incendiary',
  flame: 'incendiary',
  starburst: 'flare',
  'signal-flare': 'flare',
  stun: 'pulse-stun',
  concussive: 'pulse-stun',
  arc: 'arc-chain',
  tesla: 'arc-chain',
  'chain-lightning': 'arc-chain',
  chain: 'arc-chain',
  shock: 'arc-chain',
  pierce: 'rail-pierce',
  piercing: 'rail-pierce',
  railgun: 'rail-pierce',
  charged: 'overcharge',
  charge: 'overcharge',
  'charge-up': 'overcharge',
  crit: 'headshot',
  critical: 'headshot',
  weakpoint: 'headshot',
  sniper: 'marksman',
  longshot: 'marksman',
  'marksman-rifle': 'marksman',
  laser: 'beam-focus',
  focus: 'beam-focus',
  'focus-beam': 'beam-focus',
  blast: 'explosive',
  boom: 'explosive',
  grenade: 'explosive',
  launcher: 'explosive',
  minigun: 'chain-gun',
  'spinning-up': 'chain-gun',
  'spin-up': 'chain-gun',
  saw: 'chain-gun',
  cryo: 'freeze',
  frost: 'freeze',
  ice: 'freeze',
  'cryo-thrower': 'freeze',
  poison: 'toxic',
  chem: 'toxic',
  acid: 'toxic',
  venom: 'toxic',
  'black-hole': 'gravity-well',
  singularity: 'gravity-well',
  gravity: 'gravity-well',
  'gravity-pull': 'gravity-well',
  slow: 'time-slow',
  chrono: 'time-slow',
  temporal: 'time-slow',
  'time-dilation': 'time-slow',
  'quantum-uncertainty': 'quantum',
  'quantum-split': 'quantum',
  'freedom-crit': 'freedom',
  liberty: 'freedom',
  patriot: 'freedom',
  eagle: 'freedom',
  'star-spangled': 'freedom',
  bounce: 'ricochet',
  'bank-shot': 'ricochet',
  carom: 'ricochet',
  vault: 'vault-cannon',
  'gold-reserve': 'vault-cannon',
  treasury: 'vault-cannon',
  monument: 'monument-gun',
  obelisk: 'monument-gun',
  landmark: 'monument-gun',
  'eagle-strike': 'eagle-launcher',
  'air-strike': 'eagle-launcher',
  dispense: 'dispenser',
  'supply-drop': 'dispenser',
  vending: 'dispenser',
  gdp: 'gdp-cannon',
  economy: 'gdp-cannon',
  stimulus: 'gdp-cannon',
  wind: 'airblast',
  pressure: 'airblast',
  knockback: 'airblast',
  'three-round-burst': 'burst',
  'burst-fire': 'burst',
  'plasma-burn': 'plasma',
  seeker: 'homing',
  tracking: 'homing',
  drone: 'homing',
  leech: 'siphon',
  vampire: 'siphon',
  lifesteal: 'siphon',
});

/** Normalise a special id ("GravityWell" -> "gravity-well"). */
export function normalizeSpecialId(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Resolve an alias/canonical id to its canonical special table key. */
export function canonicalSpecialId(raw: string): string {
  const norm = normalizeSpecialId(raw);
  if (!norm) return 'none';
  if (norm in SPECIAL_RULES) return norm;
  return SPECIAL_ALIASES[norm] ?? norm;
}

function humanizeSpecial(raw: string): string {
  const norm = normalizeSpecialId(raw);
  if (!norm) return 'Standard Issue';
  return norm
    .split('-')
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

function mergeRule(base: SpecialRule, part: Readonly<SpecialPartial>, canonicalId: string): SpecialRule {
  const out: SpecialRule = {
    ...base,
    id: base.id === 'none' && canonicalId !== 'none' ? canonicalId : `${base.id}+${canonicalId}`,
    label: base.label === 'Standard Issue' ? part.label : `${base.label} + ${part.label}`,
    description: base.description === 'No special rule.' ? part.description : `${base.description} ${part.description}`,
  };
  out.damageMul *= finiteOr(part.damageMul, 1);
  out.fireRateMul *= finiteOr(part.fireRateMul, 1);
  out.reloadMul *= finiteOr(part.reloadMul, 1);
  out.magazineAdd += finiteOr(part.magazineAdd, 0);
  out.spreadMul *= finiteOr(part.spreadMul, 1);
  out.pelletAdd += finiteOr(part.pelletAdd, 0);
  out.pierceAdd += finiteOr(part.pierceAdd, 0);
  out.ricochet = Math.max(out.ricochet, finiteOr(part.ricochet, 0));
  out.critMul += finiteOr(part.critMul, 0);
  out.chargeMul *= finiteOr(part.chargeMul, 1);
  out.splashRadiusAdd += finiteOr(part.splashRadiusAdd, 0);
  out.elementBonusMul *= finiteOr(part.elementBonusMul, 1);
  out.knockbackMul *= finiteOr(part.knockbackMul, 1);
  out.styleMul *= finiteOr(part.styleMul, 1);
  out.chainJumps += finiteOr(part.chainJumps, 0);
  out.chainMul = Math.max(out.chainMul, finiteOr(part.chainMul, 0));
  out.homing = Math.max(out.homing, finiteOr(part.homing, 0));

  if (part.critEvery && part.critEvery > 0) {
    out.critEvery = out.critEvery > 0 ? Math.min(out.critEvery, part.critEvery) : part.critEvery;
  }
  if (part.lastRoundCrit) out.lastRoundCrit = true;
  if (part.fullChargeCrit) out.fullChargeCrit = true;
  if (part.element) out.element = part.element;
  if (part.status) {
    out.status = part.status;
    out.statusMagnitude = finiteOr(part.statusMagnitude, 0);
    out.statusDuration = Math.max(0.05, finiteOr(part.statusDuration, 1));
  }
  if (part.alternate) out.alternate = part.alternate;
  if (part.spinUp) out.spinUp = true;
  out.burstAdd += finiteOr(part.burstAdd, 0);
  if (part.chain) out.chain = true;
  if (part.gravityWell) out.gravityWell = true;
  if (part.toastEvery && part.toastEvery > 0) {
    out.toastEvery = out.toastEvery > 0 ? Math.min(out.toastEvery, part.toastEvery) : part.toastEvery;
    out.toastText = part.toastText ?? out.toastText;
  }

  // --- Catalog specials -----------------------------------------------------
  if (part.trickReadyCrit) out.trickReadyCrit = true;
  out.styleRefundFraction += finiteOr(part.styleRefundFraction, 0);
  if (part.quickdrawSwap) out.quickdrawSwap = true;
  out.fireworkEvery = minPositive(out.fireworkEvery, part.fireworkEvery);
  if (part.conditionalSplash) out.conditionalSplash = true;
  if (part.armorPierce) out.armorPierce = true;
  out.firstHitBonus += finiteOr(part.firstHitBonus, 0);
  out.volleyEvery = minPositive(out.volleyEvery, part.volleyEvery);
  out.volleyDamageMul = Math.max(out.volleyDamageMul, finiteOr(part.volleyDamageMul, 1));
  out.ricochetBonusMul *= finiteOr(part.ricochetBonusMul, 1);
  if (part.airborneBonus) out.airborneBonus = true;
  if (part.markEvery && part.markEvery > 0) {
    out.markEvery = minPositive(out.markEvery, part.markEvery);
    if (part.markKind) out.markKind = part.markKind;
    if (part.markMagnitude !== undefined) out.markMagnitude = finiteOr(part.markMagnitude, out.markMagnitude);
    if (part.markDuration !== undefined) out.markDuration = finiteOr(part.markDuration, out.markDuration);
  }
  if (part.pointBlankBoost) out.pointBlankBoost = true;
  out.killStyleFlat += finiteOr(part.killStyleFlat, 0);
  if (part.stackingDamage) {
    const sd = part.stackingDamage;
    if (!out.stackingDamage) {
      out.stackingDamage = { ...sd };
    } else {
      out.stackingDamage = {
        perStack: out.stackingDamage.perStack + sd.perStack,
        maxStacks: Math.max(out.stackingDamage.maxStacks, sd.maxStacks),
        window: Math.max(out.stackingDamage.window, sd.window),
      };
    }
  }
  if (part.finaleOnKill) out.finaleOnKill = true;
  out.streakEvery = minPositive(out.streakEvery, part.streakEvery);
  out.streakDamageMul = Math.max(out.streakDamageMul, finiteOr(part.streakDamageMul, 1));
  if (part.circuitBreaker) out.circuitBreaker = true;
  out.ricochetOnKill += finiteOr(part.ricochetOnKill, 0);
  if (part.pardonOnKill) out.pardonOnKill = true;
  out.slowTimeOnCharged = Math.max(out.slowTimeOnCharged, finiteOr(part.slowTimeOnCharged, 0));
  out.aimAssistCone = Math.max(out.aimAssistCone, finiteOr(part.aimAssistCone, 0));
  out.withholdEvery = minPositive(out.withholdEvery, part.withholdEvery);
  out.withholdBurst = Math.max(out.withholdBurst, finiteOr(part.withholdBurst, 0));
  if (part.withholdDamageMul !== undefined) {
    out.withholdDamageMul = Math.min(out.withholdDamageMul, finiteOr(part.withholdDamageMul, 1));
  }
  if (part.spiralRamp) out.spiralRamp = true;
  out.rampTime = Math.max(0.1, Math.min(out.rampTime, finiteOr(part.rampTime, out.rampTime)));
  out.rampMaxBonus = Math.max(out.rampMaxBonus, finiteOr(part.rampMaxBonus, 0));
  out.splitCount += finiteOr(part.splitCount, 0);
  out.splitDamageMul = Math.max(out.splitDamageMul, finiteOr(part.splitDamageMul, 0));
  if (part.neverReloadWhileMoving) out.neverReloadWhileMoving = true;
  if (part.scorch) out.scorch = true;
  out.shatterBonus = Math.max(out.shatterBonus, finiteOr(part.shatterBonus, 1));
  if (part.stunDuration && part.stunDuration > 0) {
    out.stunDuration = Math.max(out.stunDuration, part.stunDuration);
    out.stunMagnitude = Math.min(out.stunMagnitude, finiteOr(part.stunMagnitude, 1));
  }
  out.toxicCloudStacks = Math.max(out.toxicCloudStacks, finiteOr(part.toxicCloudStacks, 0));
  out.wellRadius = Math.max(out.wellRadius, finiteOr(part.wellRadius, 0));
  out.wellDamageMul = Math.max(out.wellDamageMul, finiteOr(part.wellDamageMul, 0));
  out.echoShots += finiteOr(part.echoShots, 0);
  if (part.echoDamageMul !== undefined) {
    out.echoDamageMul = Math.min(out.echoDamageMul, finiteOr(part.echoDamageMul, 1));
  }
  out.kickflipReloadFraction += finiteOr(part.kickflipReloadFraction, 0);
  if (part.freeAmmoAboveStyleHalf) out.freeAmmoAboveStyleHalf = true;
  out.goldenEvery = minPositive(out.goldenEvery, part.goldenEvery);
  out.goldenRadius = Math.max(out.goldenRadius, finiteOr(part.goldenRadius, 0));
  out.goldenDamageMul = Math.max(out.goldenDamageMul, finiteOr(part.goldenDamageMul, 0));
  if (part.fullChargePierceAll) out.fullChargePierceAll = true;
  if (part.refundOnMultiKill) out.refundOnMultiKill = true;
  if (part.swoopBack) out.swoopBack = true;
  if (part.libertyStream) out.libertyStream = true;
  if (part.magazineDump) out.magazineDump = true;
  if (part.talonMark) out.talonMark = true;
  out.markedTargetBonus = Math.max(out.markedTargetBonus, finiteOr(part.markedTargetBonus, 1));
  return out;
}

/** min of two "every Nth" counters where 0 means disabled. */
function minPositive(current: number, candidate: number | undefined): number {
  const c = finiteOr(candidate, 0);
  if (c <= 0) return current;
  return current > 0 ? Math.min(current, c) : Math.floor(c);
}

/** Decay per-target stack timers in place (compound-interest / toxic-affair). */
function tickStackMap(map: Map<string, { stacks: number; timer: number }>, dt: number): void {
  if (map.size === 0 || dt <= 0) return;
  for (const [key, rec] of map) {
    rec.timer -= dt;
    if (rec.timer <= 0) map.delete(key);
  }
}

/** Rotate a direction around the world +Y axis by `angle` radians. */
function rotateAroundUp(dir: Readonly<Vec3>, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: dir.x * c + dir.z * s,
    y: dir.y,
    z: -dir.x * s + dir.z * c,
  };
}

/**
 * Resolve one or more special ids into a single merged SpecialRule.
 * Unknown ids produce a generic identity rule with a humanised label.
 */
export function resolveSpecialRule(...specialIds: (string | null | undefined)[]): SpecialRule {
  let rule: SpecialRule = { ...DEFAULT_SPECIAL_RULE };
  let any = false;
  for (const raw of specialIds) {
    if (!raw) continue;
    const canonical = canonicalSpecialId(raw);
    const table = SPECIAL_RULES[canonical];
    if (table) {
      rule = mergeRule(rule, table, canonical);
      any = true;
    } else {
      const fallback: SpecialPartial = {
        label: humanizeSpecial(raw),
        description: `Unrecognised special "${String(raw)}" — generic handling.`,
      };
      rule = mergeRule(rule, fallback, canonical);
      any = true;
    }
  }
  if (!any) return { ...DEFAULT_SPECIAL_RULE };
  return rule;
}

// ---------------------------------------------------------------------------
// Internal weapon instance / state
// ---------------------------------------------------------------------------

interface NormalizedStats {
  damage: number;
  fireInterval: number;
  pelletCount: number;
  spreadRad: number;
  range: number;
  magazineSize: number;
  reloadTime: number;
  projectileSpeed: number;
  splashRadius: number;
  splashDamage: number;
  chargeTime: number;
  styleCost: number;
  stylePerHit: number;
  knockback: number;
  pierce: number;
  critMultiplier: number;
  moveSpeedMul: number;
  trickPowerMul: number;
  fireMode: WeaponFireMode;
  element: ElementId;
}

interface WeaponRuntimeState {
  ammo: number;
  cooldown: number;
  reloading: boolean;
  reloadRemaining: number;
  reloadTotal: number;
  charge: number;
  charging: boolean;
  burstRemaining: number;
  burstTimer: number;
  burstInterval: number;
  continuousTickTimer: number;
  ammoDrain: number;
  continuousFiring: boolean;
  spinUp: number;
  shotCounter: number;
  shotsFired: number;
  pelletsFired: number;
  hits: number;
  kills: number;
  crits: number;
  damageDealt: number;
  /** quick-draw: fire-rate buff seconds after switching to this weapon. */
  swapBuff: number;
  /** parade-aim: set true when a trick landing just happened. */
  trickReady: boolean;
  /** air-support: consecutive direct hits + time since the last one. */
  hitStreak: number;
  streakTimer: number;
  /** spend-spiral: trigger-held seconds driving the fire-rate ramp. */
  spiralTime: number;
  /** Non-charge weapons: kickflip-charge fraction spent for bonus damage next shot. */
  bonusCharge: number;
  /** Rounds refunded by on-kill specials, applied right after the shot's ammo is consumed. */
  pendingAmmoRefund: number;
  /** compound-interest stacks per target. */
  targetStacks: Map<string, { stacks: number; timer: number }>;
  /** toxic-affair cloud stacks per target. */
  cloudStacks: Map<string, { stacks: number; timer: number }>;
  /** fine-print: enemies already hit once by this weapon. */
  firstHitIds: Set<string>;
}

/** Per-shot flags derived from trigger-shot cadence specials. */
interface ShotFlags {
  firework: boolean;
  marked: boolean;
  fullCharge: boolean;
  withhold: boolean;
}

function defaultShotFlags(): ShotFlags {
  return { firework: false, marked: false, fullCharge: false, withhold: false };
}

interface WeaponInstance {
  runtime: ResolvedWeaponRuntime;
  rule: SpecialRule;
  stats: NormalizedStats;
  state: WeaponRuntimeState;
  rngSeed: number;
  rng: () => number;
  vfxProfile: string;
  audioProfile: string;
  displayName: string;
  weaponId: string;
}

interface SimProjectile {
  id: number;
  weaponId: string;
  inst: WeaponInstance;
  vfxProfile: string;
  audioProfile: string;
  position: Vec3;
  velocity: Vec3;
  /** Reference speed kept while homing. */
  speed: number;
  gravity: number;
  range: number;
  traveled: number;
  age: number;
  fuse: number;
  damage: number;
  element: ElementId;
  crit: boolean;
  power: number;
  pierceLeft: number;
  ricochetLeft: number;
  splashRadius: number;
  splashDamage: number;
  lob: boolean;
  homing: number;
  hitIds: string[];
  splashed: boolean;
  specialApplied: boolean;
  flags: ShotFlags;
  /** stimulus-package bomblets never split or ricochet again. */
  isChild: boolean;
  /** eagle-swarm second pass already used. */
  swooped: boolean;
}

interface StepEnv {
  origin: Vec3;
  baseDir: Vec3;
  targetPoint: Vec3 | null;
  targetDist: number | null;
  enemies: EnemyPort | null;
  result: CombatStepResult;
  dt: number;
  dtWorld: number;
  timeScale: number;
  /** Player airborne this step (crossing-fire). */
  airborne: boolean;
  /** Player considered moving this step (talk-forever). */
  moving: boolean;
}

function normalizeStats(runtime: ResolvedWeaponRuntime, rule: SpecialRule): NormalizedStats {
  const s: Partial<WeaponStats> = runtime.stats ?? {};
  const effects: ComponentEffects = runtime.effects ?? {};
  const rawElement = asElement(s.element, 'none');
  let element = asElement(effects.element, 'none') !== 'none' && rawElement === 'none'
    ? asElement(effects.element, 'none')
    : rawElement;
  if (rule.element) element = rule.element;

  const baseMagazine = Math.max(1, Math.floor(finiteOr(s.magazineSize, 12)));
  const magazineSize = Math.max(1, baseMagazine + Math.floor(rule.magazineAdd));
  const baseInterval = Math.max(0.03, finiteOr(s.fireInterval, 0.25));
  const rawReload = Math.max(0.05, finiteOr(s.reloadTime, 1.2));

  return {
    damage: clamp(nonNeg(s.damage, 10), 0, 1e9),
    fireInterval: Math.max(0.03, baseInterval * clamp(rule.fireRateMul, 0.1, 4)),
    pelletCount: clamp(Math.floor(finiteOr(s.pelletCount, 1)) + Math.floor(rule.pelletAdd), 1, 64),
    spreadRad: clamp(nonNeg(s.spreadRad, 0) * clamp(rule.spreadMul, 0, 4), 0, Math.PI),
    range: clamp(finiteOr(s.range, 40), 0.5, 2000),
    magazineSize,
    reloadTime: Math.max(0.05, rawReload * clamp(rule.reloadMul, 0.05, 4)),
    projectileSpeed: Math.max(0, finiteOr(s.projectileSpeed, 0)),
    splashRadius: Math.max(0, finiteOr(s.splashRadius, 0)) + Math.max(0, rule.splashRadiusAdd),
    splashDamage: Math.max(0, finiteOr(s.splashDamage, 0)),
    chargeTime: Math.max(0.05, finiteOr(s.chargeTime, 0.8)),
    styleCost: Math.max(0, finiteOr(s.styleCost, 0)),
    stylePerHit: Math.max(0, finiteOr(s.stylePerHit, 0)),
    knockback: Math.max(0, finiteOr(s.knockback, 0)),
    pierce: clamp(Math.floor(finiteOr(s.pierce, 0)) + Math.floor(rule.pierceAdd), 0, 32),
    critMultiplier: Math.max(1, finiteOr(s.critMultiplier, 2)),
    moveSpeedMul: clamp(finiteOr(s.moveSpeedMul, 1), 0, 4),
    trickPowerMul: Math.max(0, finiteOr(s.trickPowerMul, 1)),
    fireMode: asFireMode(s.fireMode),
    element,
  };
}

function createWeaponState(stats: NormalizedStats): WeaponRuntimeState {
  return {
    ammo: stats.magazineSize,
    cooldown: 0,
    reloading: false,
    reloadRemaining: 0,
    reloadTotal: 0,
    charge: 0,
    charging: false,
    burstRemaining: 0,
    burstTimer: 0,
    burstInterval: 0.05,
    continuousTickTimer: 0,
    ammoDrain: 0,
    continuousFiring: false,
    spinUp: 0,
    shotCounter: 0,
    shotsFired: 0,
    pelletsFired: 0,
    hits: 0,
    kills: 0,
    crits: 0,
    damageDealt: 0,
    swapBuff: 0,
    trickReady: false,
    hitStreak: 0,
    streakTimer: 0,
    spiralTime: 0,
    bonusCharge: 0,
    pendingAmmoRefund: 0,
    targetStacks: new Map(),
    cloudStacks: new Map(),
    firstHitIds: new Set(),
  };
}

function createWeaponInstance(runtime: ResolvedWeaponRuntime): WeaponInstance {
  const weaponId = String(runtime.weaponId ?? runtime.weapon?.id ?? 'weapon');
  const specials = [runtime.weapon?.special, runtime.effects?.special].filter(
    (v, i, arr): v is string => typeof v === 'string' && v.length > 0 && arr.indexOf(v) === i,
  );
  const rule = resolveSpecialRule(...specials);
  const stats = normalizeStats(runtime, rule);
  const seed = (hashString(weaponId) ^ 0x9e3779b9) >>> 0;
  const displayName = String(runtime.name ?? runtime.weapon?.name ?? weaponId);
  return {
    runtime,
    rule,
    stats,
    state: createWeaponState(stats),
    rngSeed: seed,
    rng: seededRandom(seed),
    vfxProfile: String(runtime.weapon?.vfxProfile ?? 'weapon'),
    audioProfile: String(runtime.weapon?.audioProfile ?? 'weapon'),
    displayName,
    weaponId,
  };
}

function resetWeaponInstance(inst: WeaponInstance): void {
  inst.state = createWeaponState(inst.stats);
  inst.rng = seededRandom(inst.rngSeed);
}

function cancelTransientActions(inst: WeaponInstance): void {
  const st = inst.state;
  st.reloading = false;
  st.reloadRemaining = 0;
  st.charging = false;
  st.charge = 0;
  st.burstRemaining = 0;
  st.burstTimer = 0;
  st.continuousTickTimer = 0;
  st.ammoDrain = 0;
  st.continuousFiring = false;
  st.spinUp = 0;
  st.spiralTime = 0;
}

function emptyStepResult(weaponId: string | null = null): CombatStepResult {
  return {
    weaponId,
    triggerPulls: 0,
    shotsFired: 0,
    pelletsFired: 0,
    hits: 0,
    kills: 0,
    crits: 0,
    damageDealt: 0,
    ammo: 0,
    magazineSize: 0,
    reloading: false,
    reloadProgress: 0,
    fired: false,
    dryFire: false,
    autoReloaded: false,
    reloadStarted: false,
    weaponSwitched: false,
    styleGain: 0,
    styleCost: 0,
    label: '',
    element: 'none',
    charge: 0,
    special: '',
    firedWeaponId: null,
    styleRefundFraction: 0,
    healGranted: 0,
    invulnGranted: 0,
    speedBoost: 0,
    timeSlowSeconds: 0,
  };
}

function cloneHook(hook: CombatStatusHook): CombatStatusHook {
  return {
    ...hook,
    direction: hook.direction ? { ...hook.direction } : undefined,
  };
}

function cloneProjectileSnapshot(p: SimProjectile): SimProjectileSnapshot {
  return {
    id: p.id,
    weaponId: p.weaponId,
    position: { ...p.position },
    velocity: { ...p.velocity },
    damage: p.damage,
    element: p.element,
    splashRadius: p.splashRadius,
    splashDamage: p.splashDamage,
    pierceLeft: p.pierceLeft,
    ricochetLeft: p.ricochetLeft,
    traveled: p.traveled,
    range: p.range,
    age: p.age,
    fuse: p.fuse,
    lob: p.lob,
  };
}

// ---------------------------------------------------------------------------
// CombatSystem
// ---------------------------------------------------------------------------

export class CombatSystem {
  private callbacks: CombatCallbacks;
  private unlocked: Set<string> | null;
  private readonly instances = new Map<string, WeaponInstance>();
  private order: string[] = [];
  private currentId: string | null = null;

  private projectiles: SimProjectile[] = [];
  private hooks: CombatStatusHook[] = [];
  private projectileSeq = 0;
  private hookSeq = 0;

  private prevFireHeld = false;
  private prevPlayerMode: PlayerState['mode'] | null = null;
  private lastOrigin: Vec3 = { x: 0, y: 0, z: 0 };
  private lastStep: CombatStepResult = emptyStepResult(null);
  private totalShotsFired = 0;
  private totalHits = 0;
  private totalKills = 0;
  private totalDamageDealt = 0;
  private disposed = false;
  private readonly getStyleFraction?: () => number;

  constructor(options: CombatSystemOptions = {}) {
    this.callbacks = options.callbacks ?? {};
    this.unlocked = options.unlockedWeapons ? new Set(options.unlockedWeapons) : null;
    this.getStyleFraction = options.getStyleFraction;
  }

  // --- Loadout / weapon management ----------------------------------------

  /**
   * Register and equip weapon runtime(s). A single runtime replaces/equips
   * that weapon; an array registers all (in cycle order) and equips the first.
   * Re-using a weapon id updates its resolved runtime and resets that weapon.
   */
  setLoadout(runtime: ResolvedWeaponRuntime | readonly ResolvedWeaponRuntime[]): void {
    if (this.disposed || !runtime) return;
    const list: readonly ResolvedWeaponRuntime[] = Array.isArray(runtime)
      ? runtime
      : [runtime as ResolvedWeaponRuntime];
    let firstId: string | null = null;
    for (const rt of list) {
      if (!rt || !rt.weaponId) continue;
      const inst = createWeaponInstance(rt);
      if (!this.instances.has(inst.weaponId)) this.order.push(inst.weaponId);
      this.instances.set(inst.weaponId, inst);
      if (firstId === null) firstId = inst.weaponId;
    }
    if (firstId !== null) this.switchTo(firstId, this.lastOrigin, true);
  }

  getLoadout(): ResolvedWeaponRuntime | null {
    return this.currentInstance()?.runtime ?? null;
  }

  /** Current weapon's resolved stats after special-rule adjustments (read-only copy). */
  getCurrentStats(): NormalizedStats | null {
    const inst = this.currentInstance();
    return inst ? { ...inst.stats } : null;
  }

  /** Current weapon's resolved special rule. */
  getResolvedSpecial(): SpecialRule | null {
    const inst = this.currentInstance();
    return inst ? { ...inst.rule } : null;
  }

  setUnlockedWeapons(ids: readonly string[]): void {
    this.unlocked = new Set((ids ?? []).filter((id): id is string => typeof id === 'string'));
  }

  private isAllowed(weaponId: string): boolean {
    return this.unlocked === null || this.unlocked.has(weaponId);
  }

  private currentInstance(): WeaponInstance | null {
    if (this.currentId === null) return null;
    return this.instances.get(this.currentId) ?? null;
  }

  private allowedOrder(): string[] {
    return this.order.filter((id) => this.instances.has(id) && this.isAllowed(id));
  }

  private nextAllowedId(fromId: string | null): string | null {
    const allowed = this.allowedOrder();
    if (allowed.length === 0) return null;
    if (fromId === null) return allowed[0];
    const idx = allowed.indexOf(fromId);
    if (idx < 0) return allowed[0];
    return allowed[(idx + 1) % allowed.length];
  }

  private switchTo(weaponId: string, position: Vec3 | null, emit: boolean): WeaponInstance | null {
    const next = this.instances.get(weaponId);
    if (!next) return null;
    const prevId = this.currentId;
    if (prevId === weaponId) return next;
    if (prevId !== null) {
      const prev = this.instances.get(prevId);
      if (prev) cancelTransientActions(prev);
    }
    this.currentId = weaponId;
    this.prevFireHeld = false;
    // quick-draw: equipping starts a 1.5 s +20% fire-rate window immediately.
    if (next.rule.quickdrawSwap) next.state.swapBuff = 1.5;
    if (emit) {
      const pos = vCopy(position ?? this.lastOrigin);
      this.emitVfx({
        type: 'weapon-switch',
        weaponId,
        previousWeaponId: prevId,
        position: pos,
        vfxProfile: next.vfxProfile,
      });
      this.emitAudio(next.audioProfile, 0.5);
    }
    return next;
  }

  /**
   * Cycle to the next (+1) or previous (-1) unlocked registered weapon.
   * `dir = 0` returns the current runtime without switching. Passing `position`
   * anchors the weapon-switch VFX (defaults to the last step's origin).
   */
  cycleWeapon(dir: -1 | 0 | 1, position?: Vec3 | null): ResolvedWeaponRuntime | null {
    if (this.disposed) return null;
    const allowed = this.allowedOrder();
    if (allowed.length === 0) return this.getLoadout();
    if (dir === 0) {
      const cur = this.currentInstance();
      if (cur) return cur.runtime;
      const first = this.switchTo(allowed[0], position ?? null, true);
      return first?.runtime ?? null;
    }
    const curId = this.currentId;
    const idx = curId !== null ? allowed.indexOf(curId) : -1;
    const nextId =
      idx < 0
        ? allowed[0]
        : allowed[(idx + (dir > 0 ? 1 : -1) + allowed.length) % allowed.length];
    if (nextId === curId) return this.getLoadout();
    const next = this.switchTo(nextId, position ?? null, true);
    return next?.runtime ?? null;
  }

  /** Equip a registered + unlocked weapon id. Returns false when unavailable. */
  equipWeapon(weaponId: string, position?: Vec3 | null): boolean {
    if (this.disposed) return false;
    const inst = this.instances.get(weaponId);
    if (!inst || !this.isAllowed(weaponId)) return false;
    if (this.currentId === weaponId) return true;
    this.switchTo(weaponId, position ?? null, true);
    return true;
  }

  /** Reset all weapon states, projectiles, hooks and cumulative stats. Keeps loadouts. */
  reset(): void {
    for (const inst of this.instances.values()) resetWeaponInstance(inst);
    this.projectiles = [];
    this.hooks = [];
    this.projectileSeq = 0;
    this.hookSeq = 0;
    this.prevFireHeld = false;
    this.prevPlayerMode = null;
    this.totalShotsFired = 0;
    this.totalHits = 0;
    this.totalKills = 0;
    this.totalDamageDealt = 0;
    this.lastStep = emptyStepResult(this.currentId);
  }

  /** Begin reloading the current weapon. False when full, already reloading, or empty. */
  reload(position?: Vec3 | null): boolean {
    if (this.disposed) return false;
    const inst = this.currentInstance();
    if (!inst) return false;
    return this.startReload(inst, position ?? this.lastOrigin);
  }

  /**
   * Trick-amp hook: add weapon charge. `amount` is a fraction of a magazine /
   * charge unit (same units as ComponentEffects.kickflipCharge, e.g. 0.05 =
   * 5%). Charge-mode weapons bank it straight into `charge`; other weapons
   * store it in `bonusCharge`, which boosts the next trigger pull's damage by
   * up to +40% and is consumed on fire. Returns the amount actually applied.
   */
  addCharge(amount: number): number {
    if (this.disposed) return 0;
    const inst = this.currentInstance();
    if (!inst) return 0;
    const raw = finiteOr(amount, 0);
    if (raw <= 0) return 0;
    const { state: ws, stats } = inst;
    let applied = 0;
    if (stats.fireMode === 'charge') {
      if (ws.reloading) return 0;
      const before = ws.charge;
      ws.charge = clamp(ws.charge + raw, 0, 1);
      applied = ws.charge - before;
    } else {
      const before = ws.bonusCharge;
      ws.bonusCharge = clamp(ws.bonusCharge + raw, 0, 1);
      applied = ws.bonusCharge - before;
    }
    if (applied > 0) {
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: 'weapon-charge',
        label: 'WEAPON CHARGED',
        position: { ...this.lastOrigin },
      });
    }
    return applied;
  }

  /** Alias for addCharge (Game may call either). */
  chargeWeapon(amount: number): number {
    return this.addCharge(amount);
  }

  /**
   * Kickflip hook for superposition-style specials: reloads a fraction of the
   * magazine (kickflipReloadFraction, 25% for quantum-kickflip) without
   * touching the reload timer. Safe no-op when no weapon uses it.
   */
  onKickflipLanded(): void {
    if (this.disposed) return;
    for (const inst of this.instances.values()) {
      const fraction = inst.rule.kickflipReloadFraction;
      if (!(fraction > 0)) continue;
      const add = Math.max(1, Math.ceil(inst.stats.magazineSize * fraction));
      inst.state.ammo = Math.min(inst.stats.magazineSize, inst.state.ammo + add);
    }
  }

  /** Alias for onKickflipLanded. */
  notifyKickflipLanded(): void {
    this.onKickflipLanded();
  }

  private styleFraction(): number {
    if (!this.getStyleFraction) return 1;
    try {
      return clamp(finiteOr(this.getStyleFraction(), 1), 0, 1);
    } catch {
      return 1;
    }
  }

  /** money-printer: ammo is free while style is at least half full. */
  private isFreeAmmo(inst: WeaponInstance): boolean {
    return inst.rule.freeAmmoAboveStyleHalf && this.styleFraction() >= 0.5;
  }

  /** Consume rounds from the magazine unless the current special makes ammo free. */
  private consumeAmmo(env: StepEnv, inst: WeaponInstance, rounds = 1): number {
    void env;
    const st = inst.state;
    let used = 0;
    if (rounds > 0 && !this.isFreeAmmo(inst)) {
      used = Math.min(st.ammo, rounds);
      st.ammo -= used;
    }
    // Apply any on-kill refunds (full-pardon, supreme-law multi-kill) after consumption.
    if (st.pendingAmmoRefund > 0) {
      const before = st.ammo;
      st.ammo = Math.min(inst.stats.magazineSize, st.ammo + st.pendingAmmoRefund);
      st.pendingAmmoRefund = 0;
      if (st.ammo > before && st.ammo > 0 && st.reloading) {
        st.reloading = false;
        st.reloadRemaining = 0;
        st.reloadTotal = 0;
      }
    }
    return used;
  }

  /** Freeze/unfreeze runtime references and clear all state. */
  dispose(): void {
    this.disposed = true;
    this.instances.clear();
    this.order = [];
    this.currentId = null;
    this.projectiles = [];
    this.hooks = [];
    this.lastStep = emptyStepResult(null);
  }

  // --- Queries -------------------------------------------------------------

  getHudState(): WeaponHudState | null {
    const inst = this.currentInstance();
    if (!inst) return null;
    const { runtime, stats, state, rule } = inst;
    const weapon: WeaponDefinition = runtime.weapon;
    const nextId = this.nextAllowedId(inst.weaponId);
    const nextInst = nextId !== null ? this.instances.get(nextId) : null;
    const nextWeaponName =
      nextInst && nextInst.weaponId !== inst.weaponId ? nextInst.displayName : inst.displayName;
    return {
      weaponId: inst.weaponId,
      weaponName: inst.displayName,
      family: (weapon?.family ?? 'experimental') as WeaponFamilyId,
      rarity: (weapon?.rarity ?? 'common') as RarityTier,
      ammo: state.ammo,
      magazineSize: stats.magazineSize,
      reloading: state.reloading,
      reloadProgress: state.reloading
        ? clamp(1 - state.reloadRemaining / Math.max(1e-6, state.reloadTotal), 0, 1)
        : 0,
      fireMode: stats.fireMode,
      element: stats.element,
      charge: Math.max(clamp(state.charge, 0, 1), clamp(state.bonusCharge, 0, 1)),
      special: String(weapon?.special ?? rule.id),
      nextWeaponName,
      appearance: runtime.appearance,
    };
  }

  getState(): CombatStateSnapshot {
    const inst = this.currentInstance();
    return {
      weaponId: inst?.weaponId ?? null,
      ammo: inst?.state.ammo ?? 0,
      reloading: inst?.state.reloading ?? false,
      cooldown: inst?.state.cooldown ?? 0,
      projectiles: this.projectiles.map(cloneProjectileSnapshot),
      projectileCount: this.projectiles.length,
      shotsFired: this.totalShotsFired,
      hits: this.totalHits,
      damageDealt: this.totalDamageDealt,
      kills: this.totalKills,
      statusHooks: this.getStatusHooks(),
    };
  }

  getLastStepStats(): CombatStepResult {
    return { ...this.lastStep };
  }

  getStatusHooks(): CombatStatusHook[] {
    return this.hooks.map(cloneHook);
  }

  // --- Simulation step -----------------------------------------------------

  step(dtRaw: number, frame: OperationFrameInputLike, ctx: CombatStepContext): CombatStepResult {
    if (this.disposed) {
      this.lastStep = emptyStepResult(null);
      return { ...this.lastStep };
    }
    const dt = clamp(finiteOr(dtRaw, 0), 0, 0.5);
    let inst = this.currentInstance();
    if (!inst) {
      this.lastStep = emptyStepResult(null);
      return { ...this.lastStep };
    }

    const origin = vFinite(ctx?.origin) ? vCopy(ctx.origin) : vCopy(this.lastOrigin);
    this.lastOrigin = { ...origin };
    const timeScale = clamp(finiteOr(ctx?.timeScale, 1), 0.05, 4);
    const dtWorld = dt * timeScale;

    const result = emptyStepResult(inst.weaponId);
    const targetPoint =
      ctx?.targetPoint && vFinite(ctx.targetPoint) ? vCopy(ctx.targetPoint) : null;

    // --- Weapon cycle input ------------------------------------------------
    if (frame?.cycleWeapon === 1 || frame?.cycleWeapon === -1) {
      const before = this.currentId;
      this.cycleWeapon(frame.cycleWeapon, origin);
      if (this.currentId !== before) {
        result.weaponSwitched = true;
        inst = this.currentInstance() ?? inst;
      }
    }
    inst = this.currentInstance() ?? inst;
    const { stats, rule, state: ws } = inst;
    const hudWeapon = inst.runtime.weapon;
    result.weaponId = inst.weaponId;
    result.element = stats.element;
    result.special = String(hudWeapon?.special ?? rule.id);

    // --- Aim ---------------------------------------------------------------
    let baseDir = vNorm(ctx?.aimDir ?? { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -1 });
    if (!vFinite(ctx?.aimDir) || vLen(ctx.aimDir ?? { x: 0, y: 0, z: 0 }) < 1e-6) {
      baseDir = targetPoint
        ? vNorm(vSub(targetPoint, origin), { x: 0, y: 0, z: -1 })
        : { x: 0, y: 0, z: -1 };
    }
    const targetDist = targetPoint ? vDist(origin, targetPoint) : null;

    // Player-derived flags used by catalog specials.
    const player = ctx?.player;
    const airborne = !!player && (player.mode === 'air' || player.grounded === false);
    const moving =
      !!player &&
      (player.speed > 1.2 ||
        player.mode === 'air' ||
        player.mode === 'grind' ||
        player.mode === 'manual' ||
        player.grounded === false);
    if (player && typeof player.mode === 'string') {
      const mode = player.mode;
      // parade-aim arms when the player lands a trick (air/grind/manual -> ground).
      if (
        this.prevPlayerMode !== null &&
        (this.prevPlayerMode === 'air' ||
          this.prevPlayerMode === 'grind' ||
          this.prevPlayerMode === 'manual') &&
        mode === 'ground'
      ) {
        for (const other of this.instances.values()) {
          if (other.rule.trickReadyCrit) other.state.trickReady = true;
        }
      }
      this.prevPlayerMode = mode;
    }

    const env: StepEnv = {
      origin,
      baseDir,
      targetPoint,
      targetDist,
      enemies: ctx?.enemies ?? null,
      result,
      dt,
      dtWorld,
      timeScale,
      airborne,
      moving,
    };

    const fireHeld = frame?.fireHeld === true;
    // firePressed arrives per frame in OperationFrameInput; fireHeld is the
    // held level. justPressed also catches press edges delivered via fireHeld.
    const justPressed = frame?.firePressed === true || (fireHeld && !this.prevFireHeld);

    // --- Timers (player time = raw dt) -------------------------------------
    ws.cooldown = Math.max(0, ws.cooldown - dt);
    if (ws.reloading) {
      ws.reloadRemaining = Math.max(0, ws.reloadRemaining - dt);
      if (ws.reloadRemaining <= 1e-9) this.finishReload(inst, origin);
    }

    // Spin-up (chain gun).
    if (rule.spinUp) {
      const firingNow = fireHeld || justPressed || ws.burstRemaining > 0;
      if (firingNow) ws.spinUp = Math.min(1, ws.spinUp + dt / COMBAT_LIMITS.spinUpTime);
      else ws.spinUp = Math.max(0, ws.spinUp - dt / COMBAT_LIMITS.spinDownTime);
    }

    // quick-draw swap buff.
    if (ws.swapBuff > 0) ws.swapBuff = Math.max(0, ws.swapBuff - dt);

    // air-support streak timeout (4 s without a hit resets the streak).
    if (ws.streakTimer > 0) {
      ws.streakTimer = Math.max(0, ws.streakTimer - dt);
      if (ws.streakTimer <= 0) ws.hitStreak = 0;
    }

    // spend-spiral ramp.
    if (rule.spiralRamp) {
      if (fireHeld || ws.burstRemaining > 0) {
        ws.spiralTime = Math.min(Math.max(0.1, rule.rampTime), ws.spiralTime + dt);
      } else {
        ws.spiralTime = Math.max(0, ws.spiralTime - dt * 2.5);
      }
    }

    // Stack timers (compound-interest, toxic-affair).
    tickStackMap(ws.targetStacks, dt);
    tickStackMap(ws.cloudStacks, dt);

    // --- Explicit reload input --------------------------------------------
    if (frame?.reloadPressed) {
      if (this.startReload(inst, origin)) result.reloadStarted = true;
    }

    // --- Firing rules per mode --------------------------------------------
    switch (stats.fireMode) {
      case 'semi':
      case 'scatter': {
        if (justPressed) this.tryFireOnce(env, inst, 1, false, false);
        break;
      }
      case 'auto':
      case 'beam': {
        if (fireHeld || justPressed) {
          const neverReload = rule.neverReloadWhileMoving && moving;
          if (!ws.reloading && ws.ammo <= 0 && neverReload) {
            ws.ammo = 1;
          }
          if (!ws.reloading && ws.ammo <= 0) {
            if (this.startReload(inst, origin)) {
              result.dryFire = true;
              result.autoReloaded = true;
              result.reloadStarted = true;
            }
          } else {
            const beam = stats.fireMode === 'beam';
            let guard = 0;
            while (
              (fireHeld || justPressed) &&
              !ws.reloading &&
              ws.cooldown <= 1e-9 &&
              (ws.ammo > 0 || neverReload) &&
              guard++ < 16
            ) {
              if (ws.ammo <= 0) ws.ammo = 1;
              this.fireTrigger(env, inst, 1, false, false, beam);
              this.consumeAmmo(env, inst);
              ws.cooldown += this.shotCooldown(inst);
              if (!fireHeld) break;
            }
            // Empty fire while holding the trigger -> auto reload (or never reload while moving).
            if (fireHeld && ws.ammo <= 0 && !ws.reloading) {
              if (neverReload) {
                ws.ammo = 1;
              } else if (this.startReload(inst, origin)) {
                result.dryFire = true;
                result.autoReloaded = true;
                result.reloadStarted = true;
              }
            }
          }
        }
        break;
      }
      case 'burst': {
        this.stepBurst(env, inst, justPressed);
        break;
      }
      case 'charge': {
        this.stepCharge(env, inst, fireHeld, justPressed);
        break;
      }
      case 'continuous': {
        this.stepContinuous(env, inst, fireHeld || justPressed);
        break;
      }
      case 'lob': {
        if (justPressed) this.tryFireOnce(env, inst, 1, false, true);
        break;
      }
      default: {
        if (justPressed) this.tryFireOnce(env, inst, 1, false, false);
        break;
      }
    }

    // --- Status hooks (world time) -----------------------------------------
    if (this.hooks.length > 0 && dtWorld > 0) {
      const kept: CombatStatusHook[] = [];
      for (const hook of this.hooks) {
        hook.remaining -= dtWorld;
        if (hook.remaining > 1e-6) kept.push(hook);
      }
      this.hooks = kept;
    }

    // --- Projectiles (world time) ------------------------------------------
    if (this.projectiles.length > 0) {
      this.stepProjectiles(env, dtWorld);
    }

    // --- Finalize result ----------------------------------------------------
    result.ammo = ws.ammo;
    result.magazineSize = stats.magazineSize;
    result.reloading = ws.reloading;
    result.reloadProgress = ws.reloading
      ? clamp(1 - ws.reloadRemaining / Math.max(1e-6, ws.reloadTotal), 0, 1)
      : 0;
    result.charge = Math.max(clamp(ws.charge, 0, 1), clamp(ws.bonusCharge, 0, 1));
    result.firedWeaponId = result.fired ? inst.weaponId : null;
    if (!result.label) result.label = inst.displayName;

    this.totalShotsFired += result.shotsFired;
    this.prevFireHeld = fireHeld;
    this.lastStep = { ...result };
    return { ...result };
  }

  // --- Firing helpers ------------------------------------------------------

  private shotCooldown(inst: WeaponInstance): number {
    const { stats, rule, state } = inst;
    let interval = stats.fireInterval;
    if (rule.spinUp) {
      const mul =
        COMBAT_LIMITS.spinUpIntervalMul +
        (COMBAT_LIMITS.spinDownIntervalMul - COMBAT_LIMITS.spinUpIntervalMul) * state.spinUp;
      interval *= mul;
    }
    if (rule.quickdrawSwap && state.swapBuff > 0) interval *= 0.8;
    if (rule.spiralRamp) {
      const ramp = clamp(state.spiralTime / Math.max(0.1, rule.rampTime), 0, 1);
      interval /= 1 + Math.max(0, rule.rampMaxBonus) * ramp;
    }
    if (stats.fireMode === 'continuous') interval = 0;
    return Math.max(0, interval);
  }

  private chargePower(inst: WeaponInstance, charge: number): number {
    const c = clamp(charge, 0, 1);
    const base =
      COMBAT_LIMITS.chargeMinPower +
      (COMBAT_LIMITS.chargeMaxPower - COMBAT_LIMITS.chargeMinPower) * c;
    return base * clamp(inst.rule.chargeMul, 0.1, 4);
  }

  private startReload(inst: WeaponInstance, position: Vec3 | null): boolean {
    const { state: ws, stats } = inst;
    if (ws.reloading) return false;
    if (ws.ammo >= stats.magazineSize) return false;
    ws.reloading = true;
    ws.reloadRemaining = stats.reloadTime;
    ws.reloadTotal = stats.reloadTime;
    ws.charging = false;
    ws.charge = 0;
    ws.burstRemaining = 0;
    ws.burstTimer = 0;
    ws.continuousTickTimer = 0;
    ws.ammoDrain = 0;
    ws.continuousFiring = false;
    const pos = vCopy(position ?? this.lastOrigin);
    this.emitVfx({ type: 'reload', weaponId: inst.weaponId, position: pos, phase: 'start', vfxProfile: inst.vfxProfile });
    this.emitAudio(inst.audioProfile, 0.4);
    return true;
  }

  private finishReload(inst: WeaponInstance, position: Vec3 | null): void {
    const { state: ws, stats } = inst;
    ws.reloading = false;
    ws.reloadRemaining = 0;
    ws.reloadTotal = 0;
    ws.ammo = stats.magazineSize;
    ws.ammoDrain = 0;
    ws.burstRemaining = 0;
    ws.burstTimer = 0;
    const pos = vCopy(position ?? this.lastOrigin);
    this.emitVfx({ type: 'reload', weaponId: inst.weaponId, position: pos, phase: 'finish', vfxProfile: inst.vfxProfile });
    this.emitAudio(inst.audioProfile, 0.55);
  }

  /** Semi/scatter/lob style single shot on trigger press. */
  private tryFireOnce(
    env: StepEnv,
    inst: WeaponInstance,
    power: number,
    charged: boolean,
    lob: boolean,
  ): boolean {
    const { state: ws } = inst;
    if (ws.reloading) return false;
    if (ws.cooldown > 1e-9) return false;
    if (ws.ammo <= 0) {
      if (this.startReload(inst, env.origin)) {
        env.result.dryFire = true;
        env.result.autoReloaded = true;
        env.result.reloadStarted = true;
      }
      return false;
    }
    this.fireTrigger(env, inst, power, charged, lob, inst.stats.fireMode === 'beam');
    this.consumeAmmo(env, inst);
    ws.cooldown = this.shotCooldown(inst);
    return true;
  }

  private stepBurst(env: StepEnv, inst: WeaponInstance, justPressed: boolean): void {
    const { state: ws, rule, stats } = inst;
    if (ws.reloading) {
      ws.burstRemaining = 0;
      return;
    }
    const neverReload = rule.neverReloadWhileMoving && env.moving;

    // Advance an already-running burst.
    if (ws.burstRemaining > 0) {
      ws.burstTimer = Math.max(0, ws.burstTimer - env.dt);
    } else if (justPressed && ws.cooldown <= 1e-9) {
      if (ws.ammo <= 0 && neverReload) ws.ammo = 1;
      if (ws.ammo <= 0) {
        if (this.startReload(inst, env.origin)) {
          env.result.dryFire = true;
          env.result.autoReloaded = true;
          env.result.reloadStarted = true;
        }
        return;
      }
      const burstCount = clamp(COMBAT_LIMITS.burstDefaultCount + Math.floor(rule.burstAdd), 2, 16);
      const cycle = Math.max(0.05, this.shotCooldown(inst));
      ws.burstRemaining = burstCount;
      ws.burstInterval = Math.max(0.035, cycle / burstCount);
      ws.burstTimer = 0;
      ws.cooldown = cycle;
    }

    let guard = 0;
    while (ws.burstRemaining > 0 && ws.burstTimer <= 1e-9 && guard++ < 16) {
      if (ws.reloading) break;
      if (ws.ammo <= 0 && neverReload) ws.ammo = 1;
      if (ws.ammo <= 0) {
        ws.burstRemaining = 0;
        if (this.startReload(inst, env.origin)) {
          env.result.dryFire = true;
          env.result.autoReloaded = true;
          env.result.reloadStarted = true;
        }
        break;
      }
      this.fireTrigger(env, inst, 1, false, stats.fireMode === 'lob', false);
      this.consumeAmmo(env, inst);
      ws.burstRemaining -= 1;
      if (ws.burstRemaining > 0) {
        ws.burstTimer += ws.burstInterval;
      } else {
        ws.burstTimer = 0;
      }
    }
  }

  private stepCharge(env: StepEnv, inst: WeaponInstance, fireHeld: boolean, justPressed: boolean): void {
    const { state: ws, rule } = inst;

    if (ws.charging) {
      if (fireHeld) {
        if (!ws.reloading) {
          ws.charge = Math.min(1, ws.charge + env.dt / inst.stats.chargeTime);
        }
        return;
      }
      // Released: fire if charged enough and allowed.
      const charge = ws.charge;
      ws.charging = false;
      ws.charge = 0;
      if (charge < COMBAT_LIMITS.chargeMin) return;
      if (ws.reloading || ws.cooldown > 1e-9) return;
      if (ws.ammo <= 0) {
        if (this.startReload(inst, env.origin)) {
          env.result.dryFire = true;
          env.result.autoReloaded = true;
          env.result.reloadStarted = true;
        }
        return;
      }
      let power = this.chargePower(inst, charge);
      if (rule.magazineDump) power *= 1 + 0.15 * Math.max(0, Math.min(20, ws.ammo - 1));
      this.fireTrigger(env, inst, power, charge >= 0.95, inst.stats.fireMode === 'lob', false, charge);
      const extraDump = rule.magazineDump ? Math.max(0, ws.ammo - 1) : 0;
      this.consumeAmmo(env, inst, 1 + extraDump);
      ws.cooldown = this.shotCooldown(inst);
      return;
    }

    if (ws.reloading) return;

    if (fireHeld) {
      if (ws.cooldown > 1e-9) return;
      if (ws.ammo <= 0) {
        if (this.startReload(inst, env.origin)) {
          env.result.dryFire = true;
          env.result.autoReloaded = true;
          env.result.reloadStarted = true;
        }
        return;
      }
      ws.charging = true;
      // Preserve any charge banked by kickflip trick-amp modules (addCharge).
      ws.charge = Math.min(1, ws.charge + env.dt / inst.stats.chargeTime);
      return;
    }

    // Tap without holding (e.g. synthetic firePressed-only input): weak shot.
    if (justPressed && ws.cooldown <= 1e-9) {
      if (ws.ammo <= 0) {
        if (this.startReload(inst, env.origin)) {
          env.result.dryFire = true;
          env.result.autoReloaded = true;
          env.result.reloadStarted = true;
        }
        return;
      }
      const charge = COMBAT_LIMITS.chargeMin;
      const power = this.chargePower(inst, charge);
      this.fireTrigger(env, inst, power, false, false, false, charge);
      this.consumeAmmo(env, inst);
      ws.cooldown = this.shotCooldown(inst);
    }
  }

  private stepContinuous(env: StepEnv, inst: WeaponInstance, wantFire: boolean): void {
    const { state: ws, stats, rule } = inst;
    if (!wantFire) {
      ws.continuousFiring = false;
      ws.continuousTickTimer = 0;
      ws.ammoDrain = 0;
      return;
    }
    if (ws.reloading) {
      ws.continuousFiring = false;
      return;
    }
    const neverReload = rule.neverReloadWhileMoving && env.moving;
    if (ws.ammo <= 0 && neverReload) {
      ws.ammo = 1;
      ws.ammoDrain = 0;
    }
    if (ws.ammo <= 0) {
      ws.continuousFiring = false;
      ws.continuousTickTimer = 0;
      ws.ammoDrain = 0;
      if (this.startReload(inst, env.origin)) {
        env.result.dryFire = true;
        env.result.autoReloaded = true;
        env.result.reloadStarted = true;
      }
      return;
    }

    const firingStart = !ws.continuousFiring;
    ws.continuousFiring = true;

    // Muzzle + audio once per continuous burst.
    if (firingStart) {
      this.emitVfx({
        type: 'muzzle',
        weaponId: inst.weaponId,
        position: { ...env.origin },
        direction: { ...env.baseDir },
        vfxProfile: inst.vfxProfile,
        element: stats.element,
        scale: 0.7,
      });
      this.emitAudio(inst.audioProfile, 0.5);
    }

    // Ammo drains continuously (8 rounds/sec by default) unless the special makes ammo free.
    if (!this.isFreeAmmo(inst)) {
      ws.ammoDrain += env.dt * COMBAT_LIMITS.continuousAmmoPerSec;
      const whole = Math.floor(ws.ammoDrain);
      if (whole > 0) {
        const used = Math.min(ws.ammo, whole);
        ws.ammo -= used;
        ws.ammoDrain = Math.max(0, ws.ammoDrain - whole);
      }
    }

    const tickInterval = clamp(
      stats.fireInterval > 0 ? Math.min(Math.max(stats.fireInterval, 0.05), 0.25) : COMBAT_LIMITS.continuousDefaultTick,
      0.03,
      0.25,
    );
    ws.continuousTickTimer += env.dt;

    let guard = 0;
    while (ws.continuousTickTimer >= tickInterval && guard++ < 32) {
      ws.continuousTickTimer -= tickInterval;
      this.fireContinuousTick(env, inst, tickInterval);
    }

    if (ws.ammo <= 0) {
      ws.ammoDrain = 0;
      if (neverReload) {
        // talk-forever: never reloads while the trigger is held and the player keeps moving.
        ws.ammo = 1;
      } else {
        ws.continuousFiring = false;
        ws.continuousTickTimer = 0;
        // Out of fuel after a continuous burst: reload immediately unless already.
        if (!ws.reloading) this.startReload(inst, env.origin);
      }
    }
  }

  /**
   * Central trigger-pull shot. `power` scales damage (charge weapons), `charged`
   * is true for fully charged releases, `forceLob` launches an arcing projectile.
   */
  private fireTrigger(
    env: StepEnv,
    inst: WeaponInstance,
    power: number,
    charged: boolean,
    forceLob: boolean,
    beam: boolean,
    chargeAmount = 0,
  ): void {
    const { stats, rule, state: ws } = inst;
    const result = env.result;
    const shotIndex = ws.shotCounter;
    ws.shotCounter += 1;
    const n = shotIndex + 1;

    const freeAmmo = this.isFreeAmmo(inst);
    const fullCharge = charged || chargeAmount >= 0.95;

    // Crit / damage calculation.
    let crit = false;
    let extraCritMul = 0;
    if (rule.critEvery > 0 && shotIndex % rule.critEvery === rule.critEvery - 1) crit = true;
    if (rule.lastRoundCrit && ws.ammo === 1) {
      crit = true;
      extraCritMul = Math.max(extraCritMul, 1);
    }
    if (rule.fullChargeCrit && fullCharge) crit = true;
    // parade-aim: first shot after landing a trick is a guaranteed crit.
    let paradeProc = false;
    if (rule.trickReadyCrit && ws.trickReady) {
      crit = true;
      paradeProc = true;
      ws.trickReady = false;
    }

    const critMultiplier = stats.critMultiplier * (1 + rule.critMul + extraCritMul);
    const altMul = rule.alternate ? rule.alternate[shotIndex % rule.alternate.length] : 1;
    const elemMul = stats.element !== 'none' ? rule.elementBonusMul : 1;
    // crossing-fire: airborne damage +15%.
    const airborneMul = rule.airborneBonus && env.airborne ? 1.15 : 1;
    // Kickflip-charge bank bonus (non-charge weapons): up to +40% on the next shot.
    let chargeBonusMul = 1;
    if (ws.bonusCharge > 0) {
      chargeBonusMul = 1 + 0.4 * ws.bonusCharge;
      ws.bonusCharge = 0;
    }
    const damage = Math.max(
      0,
      stats.damage *
        Math.max(0, power) *
        rule.damageMul *
        elemMul *
        altMul *
        airborneMul *
        chargeBonusMul *
        (crit ? critMultiplier : 1),
    );
    if (crit) {
      result.crits += 1;
      ws.crits += 1;
    }

    result.triggerPulls += 1;
    result.fired = true;
    if (!freeAmmo) result.styleCost += stats.styleCost;
    ws.shotsFired += 1;
    if (chargeAmount > 0) {
      result.charge = clamp(chargeAmount, 0, 1);
    }

    const flags: ShotFlags = {
      firework: rule.fireworkEvery > 0 && n % rule.fireworkEvery === 0,
      marked: rule.markEvery > 0 && n % rule.markEvery === 0,
      fullCharge,
      withhold: rule.withholdEvery > 0 && n % rule.withholdEvery === 0,
    };

    // parade-aim style refund (fraction of max energy; reported + granted via onStyle at 100 max).
    if (paradeProc) {
      result.styleRefundFraction += rule.styleRefundFraction;
      const refundStyle = rule.styleRefundFraction * 100;
      if (refundStyle > 0) {
        result.styleGain += refundStyle;
        result.label = `${inst.displayName} — PARADE AIM`;
        this.emitStyle(refundStyle, result.label);
      }
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'PARADE AIM',
        position: { ...env.origin },
      });
    }

    // Fully charged shot extras.
    if (flags.fullCharge) {
      if (rule.slowTimeOnCharged > 0) {
        result.timeSlowSeconds = Math.max(result.timeSlowSeconds, rule.slowTimeOnCharged);
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: rule.id,
          label: 'SUPREME LAW',
          position: { ...env.origin },
        });
      }
    }

    // Toast cadence (flavor).
    if (rule.toastEvery > 0 && rule.toastText && n % rule.toastEvery === 0) {
      this.emitToast(rule.toastText);
    }

    // Muzzle VFX + audio.
    this.emitVfx({
      type: 'muzzle',
      weaponId: inst.weaponId,
      position: { ...env.origin },
      direction: { ...env.baseDir },
      vfxProfile: inst.vfxProfile,
      element: stats.element,
      scale: clamp(power, 0.5, 3),
    });
    this.emitAudio(inst.audioProfile, clamp(0.55 + 0.2 * power + (crit ? 0.15 : 0), 0, 1));

    // money-printer: every 100th round launches a golden bullion grenade.
    if (rule.goldenEvery > 0 && n % rule.goldenEvery === 0) {
      this.spawnGoldenGrenade(env, inst, damage * Math.max(1, rule.goldenDamageMul), flags, rule.goldenRadius);
      result.shotsFired += 1;
      result.pelletsFired += 1;
      ws.pelletsFired += 1;
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'GOLDEN BULLION',
        position: { ...env.origin },
      });
      this.emitToast('GOLDEN BULLION');
      return;
    }

    // eagle-volley: every 12th round launches a seeking eagleette.
    if (rule.volleyEvery > 0 && n % rule.volleyEvery === 0) {
      this.spawnEagleette(env, inst, env.baseDir, damage * Math.max(1, rule.volleyDamageMul), crit, flags);
      result.shotsFired += 1;
      result.pelletsFired += 1;
      ws.pelletsFired += 1;
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'EAGLEETTE VOLLEY',
        position: { ...env.origin },
      });
      return;
    }

    const pellets = stats.pelletCount;
    const copies = 1 + clamp(Math.floor(rule.echoShots), 0, 4);
    result.shotsFired += 1;
    result.pelletsFired += pellets * copies;
    ws.pelletsFired += pellets * copies;
    const spreadRad = stats.spreadRad * (rule.airborneBonus && env.airborne ? 0.6 : 1);
    const basis = basisFromDir(env.baseDir);

    for (let c = 0; c < copies; c++) {
      const copyDamage = c === 0 ? damage : damage * clamp(rule.echoDamageMul, 0, 4);
      // superposition copies exist slightly to the left/right until impact.
      const copyEnv: StepEnv =
        c === 0
          ? env
          : {
              ...env,
              origin: vAdd(env.origin, vScale(basis.right, (c % 2 === 1 ? 1 : -1) * 0.35 * Math.ceil(c / 2))),
            };
      for (let i = 0; i < pellets; i++) {
        const dir = applySpread(env.baseDir, spreadRad, inst.rng, i);
        if (forceLob) {
          this.spawnLobProjectile(copyEnv, inst, dir, copyDamage, crit, power, flags);
        } else if (stats.projectileSpeed > 0) {
          this.spawnProjectile(copyEnv, inst, dir, copyDamage, crit, power, flags);
        } else {
          this.resolveHitscan(copyEnv, inst, dir, copyDamage, crit, beam, shotIndex, power, flags);
        }
      }
    }

    // withholding: every 20th round refunded as a multi-round tracer burst.
    if (flags.withhold && rule.withholdDamageMul > 0) {
      const count = clamp(Math.floor(rule.withholdBurst), 1, 8);
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'WITHHOLDING REFUND',
        position: { ...env.origin },
      });
      this.emitToast('TAX REFUND');
      const plainFlags: ShotFlags = { firework: false, marked: false, fullCharge: false, withhold: false };
      for (let b = 0; b < count; b++) {
        const offset = (b - (count - 1) / 2) * 0.035;
        const burstDir = rotateAroundUp(env.baseDir, offset);
        this.resolveHitscan(env, inst, burstDir, damage * rule.withholdDamageMul, crit, false, shotIndex, power, plainFlags);
        result.pelletsFired += 1;
        ws.pelletsFired += 1;
      }
    }
  }

  /** One continuous damage tick (fractional DPS applied over `tickInterval`). */
  private fireContinuousTick(env: StepEnv, inst: WeaponInstance, tickInterval: number): void {
    const { stats, rule, state: ws } = inst;
    const result = env.result;
    const shotIndex = ws.shotCounter;
    ws.shotCounter += 1;

    let crit = false;
    if (rule.critEvery > 0 && shotIndex % rule.critEvery === rule.critEvery - 1) crit = true;
    if (crit) {
      result.crits += 1;
      ws.crits += 1;
    }
    const altMul = rule.alternate ? rule.alternate[shotIndex % rule.alternate.length] : 1;
    const elemMul = stats.element !== 'none' ? rule.elementBonusMul : 1;
    const critMultiplier = stats.critMultiplier * (1 + rule.critMul);
    let dmg =
      stats.damage * tickInterval * rule.damageMul * elemMul * altMul * (crit ? critMultiplier : 1);

    // liberty-stream: cycles bullet -> firework -> apple pie (heals 5 health).
    let fireworkProc = false;
    let pieProc = false;
    if (rule.libertyStream) {
      const cycle = shotIndex % 3;
      if (cycle === 1) {
        fireworkProc = true;
        dmg *= 1.4;
      } else if (cycle === 2) {
        pieProc = true;
        dmg *= 0.6;
        result.healGranted += 5;
      }
    }

    result.fired = true;
    result.shotsFired += 1;
    result.pelletsFired += 1;
    ws.shotsFired += 1;
    ws.pelletsFired += 1;
    if (!this.isFreeAmmo(inst)) result.styleCost += stats.styleCost;

    // money-printer: every 100th round launches a golden bullion grenade.
    if (rule.goldenEvery > 0 && (shotIndex + 1) % rule.goldenEvery === 0) {
      this.spawnGoldenGrenade(
        env,
        inst,
        stats.damage * Math.max(1, rule.goldenDamageMul),
        defaultShotFlags(),
        rule.goldenRadius,
      );
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'GOLDEN BULLION',
        position: { ...env.origin },
      });
      this.emitToast('GOLDEN BULLION');
    }
    if (pieProc) {
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'APPLE PIE +5 HP',
        position: { ...env.origin },
      });
    }

    const dir = applySpread(env.baseDir, stats.spreadRad, inst.rng, 0);
    const enemies = this.enemyList(env);
    const wallLimit = this.wallLimit(env);
    const hit = enemies.length > 0
      ? nearestEnemyRay(env.origin, dir, wallLimit, enemies, null)
      : null;

    const endPoint = hit
      ? hit.point
      : env.targetPoint && (env.targetDist ?? Infinity) <= stats.range
        ? { ...env.targetPoint }
        : vAdd(env.origin, vScale(dir, stats.range));

    this.emitVfx({
      type: 'beam',
      weaponId: inst.weaponId,
      from: { ...env.origin },
      to: { ...endPoint },
      element: stats.element,
      hit: !!hit,
      targetId: hit?.enemy.id,
      vfxProfile: inst.vfxProfile,
    });

    if (hit) {
      const dealt = this.dealDamage(env, inst, hit.enemy.id, dmg, {
        element: stats.element,
        point: hit.point,
        hitZone: hit.hitZone,
        crit,
        splash: false,
        styleMul: tickInterval,
      });
      if (dealt) {
        this.emitVfx({
          type: 'impact',
          weaponId: inst.weaponId,
          position: vCopy(dealt.position ?? hit.point),
          element: stats.element,
          targetId: hit.enemy.id,
          crit,
          splash: false,
          vfxProfile: inst.vfxProfile,
        });
        this.applyElementalStatus(env, inst, hit.enemy.id, hit.point, dmg * 4, crit);
        this.applyRuleStatus(env, inst, hit.enemy.id, hit.point, dmg * 4, dir);
        if (fireworkProc) {
          const hitPos = vCopy(dealt.position ?? hit.point);
          this.emitVfx({
            type: 'special',
            weaponId: inst.weaponId,
            special: rule.id,
            label: 'LIBERTY FIREWORK',
            position: hitPos,
            targetId: hit.enemy.id,
          });
          const burstBase = (stats.splashDamage > 0 ? stats.splashDamage : Math.max(8, stats.damage)) * 1.2;
          this.applySplash(
            env,
            inst,
            hitPos,
            Math.max(2.4, stats.splashRadius + 0.4),
            burstBase,
            'fire',
            hit.enemy.id,
            'liberty-firework',
            false,
          );
        }
      }
    } else if (env.targetPoint && (env.targetDist ?? Infinity) <= stats.range) {
      this.emitVfx({
        type: 'impact',
        weaponId: inst.weaponId,
        position: { ...env.targetPoint },
        element: stats.element,
        crit: false,
        splash: false,
        vfxProfile: inst.vfxProfile,
      });
    }
  }

  // --- Damage application --------------------------------------------------

  private enemyList(env: StepEnv): EnemyTarget[] {
    if (!env.enemies) return [];
    let raw: EnemyTarget[];
    try {
      raw = env.enemies.getAliveEnemies() ?? [];
    } catch {
      return [];
    }
    const out: EnemyTarget[] = [];
    for (const e of raw) {
      if (!e || e.alive === false || typeof e.id !== 'string') continue;
      if (!vFinite(e.position)) continue;
      out.push(e);
    }
    return out;
  }

  private wallLimit(env: StepEnv): number {
    const inst = this.currentInstance();
    const range = inst ? inst.stats.range : 100;
    if (env.targetDist !== null) return clamp(env.targetDist + 0.35, 0, range);
    return range;
  }

  private dealDamage(
    env: StepEnv,
    inst: WeaponInstance,
    targetId: string,
    amount: number,
    opts: {
      element: ElementId;
      point: Vec3;
      hitZone?: HitZone;
      crit: boolean;
      splash: boolean;
      styleMul?: number;
      label?: string;
      noStreak?: boolean;
      noKillSpecials?: boolean;
    },
  ): EnemyDamageResult | null {
    if (!env.enemies) return null;
    const { rule, state: ws, stats } = inst;
    let dmg = Number.isFinite(amount) ? Math.max(0, amount) : 0;

    // compound-interest: hits on the same target within the window stack +8% each (max 5).
    if (rule.stackingDamage && !opts.splash) {
      const rec = ws.targetStacks.get(targetId);
      const stacks = rec ? rec.stacks : 0;
      dmg *= 1 + rule.stackingDamage.perStack * stacks;
      ws.targetStacks.set(targetId, {
        stacks: Math.min(rule.stackingDamage.maxStacks, stacks + 1),
        timer: rule.stackingDamage.window,
      });
    }
    // fine-print: first hit on each enemy deals +50%.
    if (rule.firstHitBonus > 0 && !opts.splash && !ws.firstHitIds.has(targetId)) {
      dmg *= 1 + rule.firstHitBonus;
      ws.firstHitIds.add(targetId);
    }
    // overtime: double damage against marked / slowed / frozen / shocked / time-dilated targets.
    if (rule.markedTargetBonus > 1 && !opts.splash) {
      const marked = this.hooks.some(
        (h) =>
          h.targetId === targetId &&
          (h.kind === 'damage-amp' ||
            h.kind === 'slow' ||
            h.kind === 'freeze' ||
            h.kind === 'quantum-mark' ||
            h.kind === 'freedom-mark' ||
            h.kind === 'time-dilation' ||
            h.kind === 'shock'),
      );
      if (marked) {
        dmg *= rule.markedTargetBonus;
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: rule.id,
          label: 'OVERTIME',
          position: vCopy(opts.point),
          targetId,
        });
      }
    }
    // deep-freeze: shatter chilled targets for bonus damage.
    if (rule.shatterBonus > 1) {
      const chilled = this.hooks.some(
        (h) => h.targetId === targetId && (h.kind === 'slow' || h.kind === 'freeze'),
      );
      if (chilled) dmg *= rule.shatterBonus;
    }

    let res: EnemyDamageResult | null = null;
    try {
      res = env.enemies.damageEnemy(targetId, dmg, {
        element: opts.element,
        source: inst.weaponId,
        point: { ...opts.point },
        ...(opts.hitZone && !opts.splash ? { hitZone: opts.hitZone } : {}),
        crit: opts.crit,
        splash: opts.splash,
        ignoreArmor: rule.armorPierce || undefined,
        ignoreShield: rule.armorPierce || undefined,
      });
    } catch {
      res = null;
    }
    if (!res) return null;
    const dealt = Math.max(0, finiteOr(res.damage, 0));
    env.result.hits += 1;
    env.result.damageDealt += dealt;
    this.totalHits += 1;
    this.totalDamageDealt += dealt;
    ws.hits += 1;
    ws.damageDealt += dealt;
    const killed = res.killed === true;
    if (killed) {
      env.result.kills += 1;
      this.totalKills += 1;
      ws.kills += 1;
    }
    // A port may return the enemy centre; keep the actual zone contact for VFX.
    const hitPos = vCopy(opts.hitZone ? opts.point : res.position ?? opts.point);

    this.emitHitmarker(opts.crit, killed);

    const overrides = opts.styleMul ?? 1;
    const baseStyle = stats.stylePerHit;
    const killBonus = killed ? baseStyle * 1.5 + Math.max(0, rule.killStyleFlat) : 0;
    const styleAmount = Math.max(0, (baseStyle + killBonus) * rule.styleMul * overrides);
    if (styleAmount > 0) {
      env.result.styleGain += styleAmount;
      const label =
        killed && rule.killStyleFlat > 0 ? `${inst.displayName} — SLAM DUNK` : opts.label ?? inst.displayName;
      env.result.label = label;
      this.emitStyle(styleAmount, label);
    }

    // toxic-affair: stacking toxic clouds detonate on the Nth application.
    if (rule.toxicCloudStacks > 0 && !opts.splash) {
      const rec = ws.cloudStacks.get(targetId);
      const stacks = (rec ? rec.stacks : 0) + 1;
      if (stacks >= rule.toxicCloudStacks) {
        ws.cloudStacks.delete(targetId);
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: rule.id,
          label: 'CONFETTI DETONATION',
          position: { ...hitPos },
          targetId,
        });
        const blast = Math.max(8, (dealt > 0 ? dealt : dmg) * 0.6);
        this.applySplash(
          env,
          inst,
          hitPos,
          Math.max(2.4, stats.splashRadius),
          blast,
          'toxic',
          targetId,
          'toxic-affair',
        );
      } else {
        ws.cloudStacks.set(targetId, { stacks, timer: 4 });
      }
    }

    // air-support: every Nth consecutive direct hit (within 4 s) calls an eagle strike.
    if (rule.streakEvery > 0 && !opts.splash && !opts.noStreak) {
      ws.hitStreak += 1;
      ws.streakTimer = 4;
      if (ws.hitStreak >= rule.streakEvery) {
        ws.hitStreak = 0;
        const strikeDamage = dmg * Math.max(1, rule.streakDamageMul);
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: rule.id,
          label: 'EAGLE STRIKE',
          position: { ...hitPos },
          targetId,
        });
        this.emitToast('EAGLE STRIKE');
        this.dealDamage(env, inst, targetId, strikeDamage, {
          element: 'freedom',
          point: hitPos,
          crit: true,
          splash: false,
          styleMul: 1.5,
          label: 'EAGLE STRIKE',
          noStreak: true,
          noKillSpecials: true,
        });
        this.applySplash(
          env,
          inst,
          hitPos,
          Math.max(stats.splashRadius, 1.5),
          strikeDamage * 0.5,
          'freedom',
          targetId,
          'eagle-strike',
          false,
        );
      }
    }

    if (killed && !opts.noKillSpecials) {
      this.handleKillSpecials(env, inst, targetId, hitPos, dmg, opts.splash);
    }

    return { damage: dealt, killed, position: hitPos };
  }

  /** Kill-triggered catalog specials (grand-finale, circuit-breaker, scorch, talon-mark, full-pardon...). */
  private handleKillSpecials(
    env: StepEnv,
    inst: WeaponInstance,
    targetId: string,
    position: Vec3,
    dmg: number,
    wasSplash: boolean,
  ): void {
    if (wasSplash) return; // splash kills never cascade kill specials
    const { rule, stats, state: ws } = inst;
    const center = vCopy(position);

    if (rule.finaleOnKill) {
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'GRAND FINALE',
        position: { ...center },
        targetId,
      });
      const ringRadius = 2.4;
      const burstDamage = Math.max(8, stats.splashDamage > 0 ? stats.splashDamage * 0.5 : dmg * 0.35);
      for (let k = 0; k < 7; k++) {
        const angle = (k / 7) * Math.PI * 2;
        const p = {
          x: center.x + Math.cos(angle) * ringRadius,
          y: center.y,
          z: center.z + Math.sin(angle) * ringRadius,
        };
        this.applySplash(env, inst, p, 1.6, burstDamage, 'fire', null, 'grand-finale', k === 0);
      }
    }

    if (rule.circuitBreaker) {
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'CIRCUIT BREAKER',
        position: { ...center },
        targetId,
      });
      const blast = Math.max(8, stats.splashDamage > 0 ? stats.splashDamage : dmg * 0.35);
      this.applySplash(
        env,
        inst,
        center,
        Math.max(2.2, stats.splashRadius),
        blast,
        'shock',
        targetId,
        'circuit-breaker',
        false,
      );
      this.applyChain(env, inst, center, targetId, Math.max(dmg * 0.6, blast), 3);
    }

    if (rule.scorch) {
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'SCORCH SPREAD',
        position: { ...center },
        targetId,
      });
      const blast = Math.max(6, stats.splashDamage > 0 ? stats.splashDamage : dmg * 0.35);
      this.applySplash(env, inst, center, 2.5, blast, 'fire', targetId, 'scorch', false);
    }

    if (rule.ricochetOnKill > 0) {
      this.applyRicochet(env, inst, center, targetId, dmg, new Set([targetId]), rule.ricochetOnKill);
    }

    if (rule.pardonOnKill) {
      if (!this.isFreeAmmo(inst)) ws.pendingAmmoRefund += 1;
      env.result.invulnGranted = Math.max(env.result.invulnGranted, 1.5);
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'FULL PARDON',
        position: { ...center },
        targetId,
      });
    }

    if (rule.refundOnMultiKill && env.result.kills === 2) {
      if (!this.isFreeAmmo(inst)) ws.pendingAmmoRefund += 1;
      this.emitVfx({
        type: 'special',
        weaponId: inst.weaponId,
        special: rule.id,
        label: 'ROUND REFUNDED',
        position: { ...center },
      });
    }
  }

  // --- Hitscan -------------------------------------------------------------

  private resolveHitscan(
    env: StepEnv,
    inst: WeaponInstance,
    dir: Vec3,
    damage: number,
    crit: boolean,
    beam: boolean,
    shotIndex: number,
    power: number,
    flags: ShotFlags = defaultShotFlags(),
  ): void {
    const { stats, rule } = inst;
    const enemies = this.enemyList(env);
    const wallLimit = this.wallLimit(env);
    const range = stats.range;
    const maxTargets = 1 + (flags.fullCharge && rule.fullChargePierceAll ? 16 : stats.pierce);

    // All enemies intersected by the ray up to the wall/range limit.
    const candidates: EnemyRayHit[] = [];
    if (enemies.length > 0 && range > 0) {
      for (const enemy of enemies) {
        const hit = enemyRayHit(env.origin, dir, Math.min(range, wallLimit), enemy);
        if (hit) candidates.push(hit);
      }
      candidates.sort((a, b) => a.t - b.t || (a.enemy.id < b.enemy.id ? -1 : a.enemy.id > b.enemy.id ? 1 : 0));
    }
    // applause-break: never misses the enemy under the crosshair (3 degree cone).
    if (candidates.length === 0 && rule.aimAssistCone > 0 && enemies.length > 0 && range > 0) {
      const assisted = this.findConeTarget(env.origin, dir, Math.min(range, wallLimit), enemies, rule.aimAssistCone);
      if (assisted) candidates.push(assisted);
    }
    const targets = candidates.slice(0, maxTargets);

    let anyHit = false;
    let endpoint: Vec3;
    let lastHitPoint: Vec3 | null = null;
    let firstTargetId: string | undefined;
    let firstHitPoint: Vec3 | null = null;
    const hitIds = new Set<string>();

    if (targets.length === 0) {
      endpoint =
        env.targetPoint && (env.targetDist ?? Infinity) <= range + 1e-6
          ? { ...env.targetPoint }
          : vAdd(env.origin, vScale(dir, range));

      if (beam) {
        this.emitVfx({
          type: 'beam',
          weaponId: inst.weaponId,
          from: { ...env.origin },
          to: { ...endpoint },
          element: stats.element,
          hit: false,
          vfxProfile: inst.vfxProfile,
        });
      } else {
        this.emitVfx({
          type: 'tracer',
          weaponId: inst.weaponId,
          from: { ...env.origin },
          to: { ...endpoint },
          element: stats.element,
          vfxProfile: inst.vfxProfile,
          hit: false,
        });
      }
      if (env.targetPoint && (env.targetDist ?? Infinity) <= range + 1e-6) {
        this.emitVfx({
          type: 'impact',
          weaponId: inst.weaponId,
          position: { ...env.targetPoint },
          element: stats.element,
          crit: false,
          splash: false,
          vfxProfile: inst.vfxProfile,
        });
      }
      return;
    }

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const isFirst = i === 0;
      const targetDamage = damage * (isFirst ? 1 : Math.pow(COMBAT_LIMITS.pierceFalloff, i));
      const point = target.point;
      const res = this.dealDamage(env, inst, target.enemy.id, targetDamage, {
        element: stats.element,
        point,
        hitZone: target.hitZone,
        crit: isFirst ? crit : false,
        splash: false,
      });
      hitIds.add(target.enemy.id);
      if (!res) continue;

      anyHit = true;
      const hitPos = vCopy(res.position ?? point);
      lastHitPoint = hitPos;
      if (isFirst) {
        firstTargetId = target.enemy.id;
        firstHitPoint = hitPos;
      }
      this.emitVfx({
        type: 'impact',
        weaponId: inst.weaponId,
        position: { ...hitPos },
        element: stats.element,
        targetId: target.enemy.id,
        crit: isFirst ? crit : false,
        splash: false,
        vfxProfile: inst.vfxProfile,
      });
      this.applyElementalStatus(env, inst, target.enemy.id, hitPos, targetDamage, crit);
      this.applyRuleStatus(env, inst, target.enemy.id, hitPos, targetDamage, dir);
      this.applyShotFlagsOnHit(env, inst, target.enemy.id, hitPos, targetDamage, flags);
      if (isFirst) {
        this.applyOnHitSpecials(env, inst, target.enemy.id, hitPos, targetDamage, crit, power, hitIds, shotIndex, flags);
      }
    }

    endpoint = lastHitPoint ?? targets[targets.length - 1].point;

    if (beam) {
      this.emitVfx({
        type: 'beam',
        weaponId: inst.weaponId,
        from: { ...env.origin },
        to: { ...endpoint },
        element: stats.element,
        hit: anyHit,
        targetId: firstTargetId,
        vfxProfile: inst.vfxProfile,
      });
    } else {
      this.emitVfx({
        type: 'tracer',
        weaponId: inst.weaponId,
        from: { ...env.origin },
        to: { ...endpoint },
        element: stats.element,
        vfxProfile: inst.vfxProfile,
        hit: anyHit,
      });
    }
  }

  // --- On-hit specials -----------------------------------------------------

  /** Status hooks implied by the weapon element (fire burn, ice slow, etc.). */
  private applyElementalStatus(
    env: StepEnv,
    inst: WeaponInstance,
    targetId: string,
    point: Vec3,
    damage: number,
    crit: boolean,
  ): void {
    const element = inst.stats.element;
    const weaponId = inst.weaponId;
    switch (element) {
      case 'fire':
        this.pushStatusHook({
          kind: 'burn',
          element: 'fire',
          targetId,
          remaining: 3,
          magnitude: Math.max(0.5, damage * 0.15),
          secondary: 1,
          weaponId,
        });
        break;
      case 'ice': {
        const useRule = inst.rule.status === 'slow' || inst.rule.status === 'freeze';
        this.pushStatusHook({
          kind: 'slow',
          element: 'ice',
          targetId,
          remaining: useRule && inst.rule.statusDuration > 0 ? inst.rule.statusDuration : 2.2,
          magnitude: useRule ? clamp(inst.rule.statusMagnitude || 0.4, 0.05, 1) : 0.55,
          secondary: 0.2,
          weaponId,
        });
        break;
      }
      case 'toxic':
        this.pushStatusHook({
          kind: 'burn',
          element: 'toxic',
          targetId,
          remaining: 4,
          magnitude: Math.max(0.4, damage * 0.14),
          secondary: 1,
          weaponId,
        });
        break;
      case 'shock':
        this.pushStatusHook({
          kind: 'shock',
          element: 'shock',
          targetId,
          remaining: 1.5,
          magnitude: COMBAT_LIMITS.shockChainJumps,
          secondary: damage * 0.4,
          weaponId,
        });
        break;
      case 'gravity':
        this.pushStatusHook({
          kind: 'gravity-pull',
          element: 'gravity',
          targetId,
          remaining: 2.2,
          magnitude: 1.8,
          secondary: COMBAT_LIMITS.gravityWellRadius,
          direction: vNorm(vSub(env.origin, point), { x: 0, y: 0, z: 0 }),
          weaponId,
        });
        break;
      case 'time':
        this.pushStatusHook({
          kind: 'time-dilation',
          element: 'time',
          targetId,
          remaining: 2.5,
          magnitude: 0.3,
          secondary: 0,
          weaponId,
        });
        break;
      case 'quantum':
        this.pushStatusHook({
          kind: 'quantum-mark',
          element: 'quantum',
          targetId,
          remaining: 4,
          magnitude: 0.25,
          secondary: 0,
          weaponId,
        });
        break;
      case 'freedom':
        this.pushStatusHook({
          kind: 'freedom-mark',
          element: 'freedom',
          targetId,
          remaining: 4,
          magnitude: Math.max(0.1, damage * 0.25),
          secondary: 0,
          weaponId,
        });
        break;
      default:
        break;
    }
    void crit;
  }

  /** Rule-declared status hook + knockback hook. */
  private applyRuleStatus(
    env: StepEnv,
    inst: WeaponInstance,
    targetId: string,
    point: Vec3,
    damage: number,
    dir: Vec3 | null,
  ): void {
    const rule = inst.rule;
    const weaponId = inst.weaponId;
    if (rule.status) {
      const kind = rule.status;
      let magnitude = rule.statusMagnitude;
      let secondary: number | undefined = 0;
      let remaining = Math.max(0.05, rule.statusDuration || 1);
      if (kind === 'burn') {
        magnitude = Math.max(0.4, damage * (rule.statusMagnitude > 0 ? rule.statusMagnitude : 0.15));
      } else if (kind === 'knockback') {
        magnitude = Math.max(0.1, inst.stats.knockback * rule.knockbackMul * (rule.statusMagnitude || 1));
        remaining = 0.25;
      } else if (kind === 'shock') {
        magnitude = rule.chainJumps || COMBAT_LIMITS.shockChainJumps;
        secondary = damage * (rule.chainMul || 0.4);
      } else if (kind === 'gravity-pull') {
        secondary = COMBAT_LIMITS.gravityWellRadius;
      }
      this.pushStatusHook({
        kind,
        element: inst.stats.element,
        targetId,
        remaining,
        magnitude,
        secondary,
        direction: dir ? vNorm(vSub(point, env.origin), { ...dir }) : undefined,
        weaponId,
      });
    }
    if (inst.stats.knockback > 0 && rule.status !== 'knockback') {
      this.pushStatusHook({
        kind: 'knockback',
        element: 'none',
        targetId,
        remaining: 0.25,
        magnitude: Math.max(0.05, inst.stats.knockback * rule.knockbackMul),
        secondary: 0,
        direction: dir ? vCopy(dir) : undefined,
        weaponId,
      });
    }
  }

  /**
   * Per-shot cadence specials that apply on every direct hit: audit-mark,
   * westward-line, fiscal-cannon (markEvery), talon-mark (charged), rolling
   * thunder stun and kicktail-blast point-blank boost.
   */
  private applyShotFlagsOnHit(
    env: StepEnv,
    inst: WeaponInstance,
    targetId: string,
    point: Vec3,
    _damage: number,
    flags: ShotFlags,
  ): void {
    const { rule, stats } = inst;
    const weaponId = inst.weaponId;

    if (flags.marked) {
      this.pushStatusHook({
        kind: rule.markKind ?? 'damage-amp',
        element: stats.element,
        targetId,
        remaining: Math.max(0.1, rule.markDuration || 3),
        magnitude: Math.max(0.05, rule.markMagnitude || 0.25),
        secondary: 0,
        weaponId,
      });
      this.emitVfx({
        type: 'special',
        weaponId,
        special: rule.id,
        label: 'AUDIT MARK',
        position: { ...point },
        targetId,
      });
    }

    if (rule.talonMark && flags.fullCharge) {
      this.pushStatusHook({
        kind: 'damage-amp',
        element: 'freedom',
        targetId,
        remaining: 4,
        magnitude: 0.25,
        secondary: 0,
        weaponId,
      });
      this.emitVfx({
        type: 'special',
        weaponId,
        special: rule.id,
        label: 'TALON MARK',
        position: { ...point },
        targetId,
      });
    }

    if (rule.stunDuration > 0) {
      this.pushStatusHook({
        kind: 'slow',
        element: 'shock',
        targetId,
        remaining: Math.max(0.1, rule.stunDuration),
        magnitude: clamp(rule.stunMagnitude, 0.05, 1),
        secondary: 0,
        weaponId,
      });
    }

    if (rule.pointBlankBoost) {
      const dist = vDist(env.origin, point);
      if (dist <= 6 + 1e-6) {
        env.result.speedBoost = Math.max(env.result.speedBoost, 1.2);
        this.pushStatusHook({
          kind: 'knockback',
          element: 'none',
          targetId,
          remaining: 0.3,
          magnitude: Math.max(0.1, stats.knockback * rule.knockbackMul * 1.5),
          secondary: 0,
          direction: vNorm(vSub(point, env.origin), { x: 0, y: 0, z: -1 }),
          weaponId,
        });
        this.emitVfx({
          type: 'special',
          weaponId,
          special: rule.id,
          label: 'KICKTAIL BLAST',
          position: { ...point },
          targetId,
        });
      }
    }
  }

  /** Splash, chain lightning, gravity well and ricochet after a direct hit. */
  private applyOnHitSpecials(
    env: StepEnv,
    inst: WeaponInstance,
    primaryTargetId: string,
    point: Vec3,
    damage: number,
    crit: boolean,
    power: number,
    hitIds: Set<string>,
    shotIndex: number,
    flags: ShotFlags = defaultShotFlags(),
  ): void {
    const { stats, rule } = inst;
    const element = stats.element;
    void crit;
    void shotIndex;

    // Splash (direct target excluded — it already took the direct hit).
    // conditionalSplash weapons (star-round) only burst on triggered firework shots.
    const splashAllowed = stats.splashRadius > 0 && (!rule.conditionalSplash || flags.firework);
    if (splashAllowed) {
      if (flags.firework) {
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: rule.id,
          label: 'FIREWORK BURST',
          position: { ...point },
          targetId: primaryTargetId,
        });
      }
      const splashBase =
        stats.splashDamage > 0 ? stats.splashDamage * Math.max(0.5, power) : damage * 0.5;
      this.applySplash(
        env,
        inst,
        point,
        stats.splashRadius,
        splashBase,
        flags.firework ? 'fire' : element,
        primaryTargetId,
        flags.firework ? 'firework' : 'splash',
      );
    }

    // Chain lightning.
    const wantsChain = rule.chain || element === 'shock';
    if (wantsChain) {
      this.applyChain(env, inst, point, primaryTargetId, damage);
    }

    // Gravity well.
    const wantsGravity = rule.gravityWell || element === 'gravity';
    if (wantsGravity) {
      this.applyGravityWell(env, inst, point, primaryTargetId, damage);
    }

    // Ricochet bounces.
    if (rule.ricochet > 0) {
      this.applyRicochet(env, inst, point, primaryTargetId, damage, hitIds, rule.ricochet);
    }
  }

  /** applause-break: nearest enemy inside a narrow cone around the aim ray. */
  private findConeTarget(
    origin: Vec3,
    dir: Vec3,
    maxDist: number,
    enemies: readonly EnemyTarget[],
    coneRad: number,
  ): EnemyRayHit | null {
    const tanCone = Math.tan(clamp(coneRad, 0.001, 0.5));
    let best: EnemyRayHit | null = null;
    for (const enemy of enemies) {
      if (enemy.alive === false) continue;
      const spheres = enemy.hitZones?.length ? enemy.hitZones : [
        { center: enemy.position, radius: Math.max(0.05, finiteOr(enemy.radius, 0.5)), zone: undefined },
      ];
      for (const { center, radius, zone } of spheres) {
        if (!(radius > 0) || !Number.isFinite(radius)) continue;
        const to = vSub(center, origin);
        const along = vDot(to, dir);
        if (along < 0.5 || along > maxDist + 1e-6) continue;
        const lateral = vSub(to, vScale(dir, along));
        if (vLen(lateral) > radius + along * tanCone) continue;
        const t = Math.max(0, (zone ? vLen(to) : along) - radius);
        if (t > maxDist + 1e-6) continue;
        if (!best || t < best.t - 1e-9 || (Math.abs(t - best.t) <= 1e-9 && enemy.id < best.enemy.id)) {
          const point = vAdd(origin, vScale(zone ? vNorm(to) : dir, t));
          best = { enemy, t, point, hitZone: zone };
        }
      }
    }
    return best;
  }

  /**
   * Area damage with linear falloff (100% at centre -> 50% at the edge).
   * Enemies are hit when their centre is within radius + enemy.radius.
   */
  private applySplash(
    env: StepEnv,
    inst: WeaponInstance,
    center: Vec3,
    radius: number,
    baseAmount: number,
    element: ElementId,
    excludeId: string | null,
    source: string,
    emitAudioCue = true,
  ): void {
    if (!env.enemies || !(radius > 0) || !(baseAmount > 0)) return;
    const enemies = this.enemyList(env);
    const candidates: { enemy: EnemyTarget; dist: number }[] = [];
    for (const enemy of enemies) {
      if (enemy.id === excludeId) continue;
      const r = Math.max(0.05, finiteOr(enemy.radius, 0.5));
      const dist = vDist(center, enemy.position);
      if (dist <= radius + r + 1e-6) candidates.push({ enemy, dist });
    }
    candidates.sort((a, b) => a.dist - b.dist || (a.enemy.id < b.enemy.id ? -1 : a.enemy.id > b.enemy.id ? 1 : 0));

    this.emitVfx({
      type: 'explosion',
      weaponId: inst.weaponId,
      position: { ...center },
      radius,
      damage: baseAmount,
      element,
      source,
      vfxProfile: inst.vfxProfile,
    });
    if (emitAudioCue) this.emitAudio(inst.audioProfile, 1.0);

    for (const { enemy, dist } of candidates) {
      const falloff = 1 - COMBAT_LIMITS.splashEdgeFalloff * clamp(dist / radius, 0, 1);
      const dmg = baseAmount * falloff;
      const res = this.dealDamage(env, inst, enemy.id, dmg, {
        element,
        point: center,
        crit: false,
        splash: true,
        styleMul: 0.5,
        label: inst.displayName,
      });
      if (res) {
        this.applyElementalStatus(env, inst, enemy.id, enemy.position, dmg, false);
      }
    }
  }

  /** Chain lightning to nearby enemies; bounded by `jumps`. */
  private applyChain(
    env: StepEnv,
    inst: WeaponInstance,
    originPoint: Vec3,
    excludeId: string | null,
    baseDamage: number,
    jumpsOverride = 0,
  ): void {
    if (!env.enemies) return;
    const { rule, stats } = inst;
    const jumps = clamp(
      jumpsOverride > 0
        ? jumpsOverride
        : Math.max(rule.chain ? rule.chainJumps || COMBAT_LIMITS.shockChainJumps : 0, 1),
      1,
      6,
    );
    const firstMul = rule.chainMul > 0 ? rule.chainMul : 0.4;
    const hitSet = new Set<string>();
    if (excludeId) hitSet.add(excludeId);
    let currentPoint = originPoint;
    let dmg = baseDamage * firstMul;

    this.emitVfx({
      type: 'special',
      weaponId: inst.weaponId,
      special: rule.id === 'none' ? 'shock' : rule.id,
      label: 'CHAIN LIGHTNING',
      position: { ...originPoint },
      targetId: excludeId ?? undefined,
    });

    for (let j = 0; j < jumps; j++) {
      if (j > 0) dmg *= 0.6;
      const enemies = this.enemyList(env);
      let best: EnemyTarget | null = null;
      let bestDist = Infinity;
      for (const enemy of enemies) {
        if (hitSet.has(enemy.id)) continue;
        const dist = vDist(currentPoint, enemy.position);
        const reach = COMBAT_LIMITS.shockChainRange + Math.max(0, finiteOr(enemy.radius, 0.5));
        if (dist > reach + 1e-6) continue;
        if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && best && enemy.id < best.id)) {
          best = enemy;
          bestDist = dist;
        }
      }
      if (!best) break;
      hitSet.add(best.id);
      const targetPos = vCopy(best.position);
      const res = this.dealDamage(env, inst, best.id, dmg, {
        element: 'shock',
        point: targetPos,
        crit: false,
        splash: false,
        styleMul: 0.5,
      });
      this.emitVfx({
        type: 'tracer',
        weaponId: inst.weaponId,
        from: { ...currentPoint },
        to: { ...(res?.position ?? targetPos) },
        element: 'shock',
        vfxProfile: inst.vfxProfile,
        hit: !!res,
      });
      if (res) {
        this.pushStatusHook({
          kind: 'shock',
          element: 'shock',
          targetId: best.id,
          remaining: 1.5,
          magnitude: jumps,
          secondary: dmg,
          weaponId: inst.weaponId,
        });
        if (rule.stunDuration > 0) {
          this.pushStatusHook({
            kind: 'slow',
            element: 'shock',
            targetId: best.id,
            remaining: Math.max(0.1, rule.stunDuration),
            magnitude: clamp(rule.stunMagnitude, 0.05, 1),
            secondary: 0,
            weaponId: inst.weaponId,
          });
        }
      }
      currentPoint = targetPos;
    }
    void stats;
  }

  /** Gravity well: immediate 25% crush damage nearby + gravity-pull hook. */
  private applyGravityWell(
    env: StepEnv,
    inst: WeaponInstance,
    center: Vec3,
    excludeId: string | null,
    baseDamage: number,
  ): void {
    if (!env.enemies) return;
    const radius = Math.max(0.5, inst.rule.wellRadius || COMBAT_LIMITS.gravityWellRadius);
    this.emitVfx({
      type: 'special',
      weaponId: inst.weaponId,
      special: inst.rule.id === 'none' ? 'gravity' : inst.rule.id,
      label: 'GRAVITY WELL',
      position: { ...center },
      targetId: excludeId ?? undefined,
      direction: { x: 0, y: -1, z: 0 },
    });
    this.pushStatusHook({
      kind: 'gravity-pull',
      element: 'gravity',
      targetId: excludeId,
      remaining: 2.2,
      magnitude: 1.8,
      secondary: radius,
      direction: { x: 0, y: -1, z: 0 },
      weaponId: inst.weaponId,
    });
    const enemies = this.enemyList(env);
    const candidates: { enemy: EnemyTarget; dist: number }[] = [];
    for (const enemy of enemies) {
      if (enemy.id === excludeId) continue;
      const r = Math.max(0.05, finiteOr(enemy.radius, 0.5));
      const dist = vDist(center, enemy.position);
      if (dist <= radius + r + 1e-6) candidates.push({ enemy, dist });
    }
    candidates.sort((a, b) => a.dist - b.dist || (a.enemy.id < b.enemy.id ? -1 : a.enemy.id > b.enemy.id ? 1 : 0));
    const dmg = baseDamage * Math.max(0, inst.rule.wellDamageMul || COMBAT_LIMITS.gravityWellDamageMul);
    for (const { enemy } of candidates) {
      this.dealDamage(env, inst, enemy.id, dmg, {
        element: 'gravity',
        point: { ...center },
        crit: false,
        splash: false,
        styleMul: 0.35,
      });
    }
  }

  /** Ricochet: bounce to the nearest not-yet-hit enemies within 10 m. */
  private applyRicochet(
    env: StepEnv,
    inst: WeaponInstance,
    startPoint: Vec3,
    primaryTargetId: string,
    initialDamage: number,
    alreadyHit: Set<string>,
    maxBounces: number,
  ): void {
    if (!env.enemies || maxBounces <= 0) return;
    const hitSet = new Set<string>(alreadyHit);
    hitSet.add(primaryTargetId);
    let from = startPoint;
    let bounced = false;

    for (let b = 0; b < Math.min(maxBounces, COMBAT_LIMITS.ricochetMaxBounces); b++) {
      const enemies = this.enemyList(env);
      let best: EnemyTarget | null = null;
      let bestDist = Infinity;
      for (const enemy of enemies) {
        if (hitSet.has(enemy.id)) continue;
        const r = Math.max(0.05, finiteOr(enemy.radius, 0.5));
        const dist = vDist(from, enemy.position);
        if (dist > COMBAT_LIMITS.ricochetRange + r + 1e-6) continue;
        if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && best && enemy.id < best.id)) {
          best = enemy;
          bestDist = dist;
        }
      }
      if (!best) break;
      hitSet.add(best.id);
      const target = best;
      if (!bounced) {
        bounced = true;
        this.emitVfx({
          type: 'special',
          weaponId: inst.weaponId,
          special: inst.rule.id === 'none' ? 'ricochet' : inst.rule.id,
          label: 'RICOCHET',
          position: { ...startPoint },
          targetId: target.id,
        });
      }
      const dmg =
        initialDamage *
        Math.max(0, inst.rule.ricochetBonusMul || 1) *
        Math.pow(COMBAT_LIMITS.ricochetFalloff, b + 1);
      // An automatic bounce snaps to the closest surface, even if the target's
      // nominal centre lies in a gap between zones.
      let point = vCopy(target.position);
      let hitZone: HitZone | undefined;
      let closest = Infinity;
      for (const { center, radius, zone } of target.hitZones ?? []) {
        if (!(radius > 0) || !Number.isFinite(radius)) continue;
        const to = vSub(center, from);
        const distance = Math.max(0, vLen(to) - radius);
        if (distance < closest) {
          closest = distance;
          point = vAdd(from, vScale(vNorm(to), distance));
          hitZone = zone;
        }
      }
      const res = this.dealDamage(env, inst, target.id, dmg, {
        element: inst.stats.element,
        point,
        hitZone,
        crit: false,
        splash: false,
        styleMul: 0.75,
      });
      const hitPos = vCopy(res?.position ?? point);
      this.emitVfx({
        type: 'tracer',
        weaponId: inst.weaponId,
        from: { ...from },
        to: { ...hitPos },
        element: inst.stats.element,
        vfxProfile: inst.vfxProfile,
        hit: !!res,
      });
      this.emitVfx({
        type: 'impact',
        weaponId: inst.weaponId,
        position: { ...hitPos },
        element: inst.stats.element,
        targetId: target.id,
        crit: false,
        splash: false,
        vfxProfile: inst.vfxProfile,
      });
      if (res) {
        this.applyElementalStatus(env, inst, target.id, hitPos, dmg, false);
      }
      from = hitPos;
    }
  }

  // --- Projectile spawning -------------------------------------------------

  private pushProjectile(p: SimProjectile): void {
    if (this.projectiles.length >= COMBAT_LIMITS.maxProjectiles) {
      this.projectiles.shift();
    }
    this.projectiles.push(p);
  }

  private spawnProjectile(
    env: StepEnv,
    inst: WeaponInstance,
    dir: Vec3,
    damage: number,
    crit: boolean,
    power: number,
    flags: ShotFlags = defaultShotFlags(),
  ): SimProjectile {
    const { stats, rule } = inst;
    const speed = stats.projectileSpeed > 0 ? stats.projectileSpeed : 24;
    const splashRadius = stats.splashRadius;
    let splashDamage = 0;
    if (splashRadius > 0) {
      if (rule.conditionalSplash) {
        splashDamage = flags.firework
          ? stats.splashDamage > 0
            ? stats.splashDamage * Math.max(0.5, power)
            : damage * 0.5
          : 0;
      } else {
        splashDamage =
          stats.splashDamage > 0 ? stats.splashDamage * Math.max(0.5, power) : damage * 0.5;
      }
    }
    this.projectileSeq += 1;
    const p: SimProjectile = {
      id: this.projectileSeq,
      weaponId: inst.weaponId,
      inst,
      vfxProfile: inst.vfxProfile,
      audioProfile: inst.audioProfile,
      position: vAdd(env.origin, vScale(dir, 0.35)),
      velocity: vScale(dir, speed),
      speed,
      gravity: 0,
      range: stats.range,
      traveled: 0,
      age: 0,
      fuse: COMBAT_LIMITS.maxProjectileLife,
      damage,
      element: stats.element,
      crit,
      power,
      pierceLeft: stats.pierce,
      ricochetLeft: rule.ricochet,
      splashRadius,
      splashDamage,
      lob: false,
      homing: rule.homing,
      hitIds: [],
      splashed: false,
      specialApplied: false,
      flags: { ...flags },
      isChild: false,
      swooped: false,
    };
    this.pushProjectile(p);
    return p;
  }

  private spawnLobProjectile(
    env: StepEnv,
    inst: WeaponInstance,
    dir: Vec3,
    damage: number,
    crit: boolean,
    power: number,
    flags: ShotFlags = defaultShotFlags(),
  ): SimProjectile {
    const { stats, rule } = inst;
    const g = COMBAT_LIMITS.lobGravity;
    const speed = stats.projectileSpeed > 0 ? clamp(stats.projectileSpeed, 8, 45) : 16;

    let velocity: Vec3;
    let flightTime: number;
    if (env.targetPoint && vDist(env.targetPoint, env.origin) > 1.0) {
      const dx = env.targetPoint.x - env.origin.x;
      const dy = env.targetPoint.y - env.origin.y;
      const dz = env.targetPoint.z - env.origin.z;
      const horiz = Math.hypot(dx, dz);
      if (horiz > 0.5) {
        const t = clamp(horiz / speed, 0.15, 4);
        velocity = { x: dx / t, y: (dy + 0.5 * g * t * t) / t, z: dz / t };
        flightTime = t;
      } else {
        flightTime = 0.6;
        velocity = { x: 0, y: Math.max(2, speed), z: 0 };
      }
    } else {
      const flat = vNorm({ x: dir.x, y: 0, z: dir.z }, { x: 0, y: 0, z: -1 });
      const hSpeed = speed * 0.85;
      velocity = {
        x: flat.x * hSpeed,
        y: speed * 0.42 + Math.max(0, dir.y) * speed * 0.4,
        z: flat.z * hSpeed,
      };
      const vy = Math.max(1, velocity.y);
      flightTime = clamp((vy + Math.sqrt(vy * vy + 2 * g * 4)) / g, 0.4, 3.5);
    }

    // Lobbed weapons default to a 2.5 m blast even if stats forgot splash.
    let splashRadius = stats.splashRadius;
    if (splashRadius <= 0) splashRadius = 2.5;
    const splashDamage =
      stats.splashDamage > 0 ? stats.splashDamage * Math.max(0.5, power) : damage * 0.75;

    this.projectileSeq += 1;
    const p: SimProjectile = {
      id: this.projectileSeq,
      weaponId: inst.weaponId,
      inst,
      vfxProfile: inst.vfxProfile,
      audioProfile: inst.audioProfile,
      position: vAdd(env.origin, vScale(dir, 0.4)),
      velocity,
      speed: vLen(velocity),
      gravity: g,
      range: stats.range,
      traveled: 0,
      age: 0,
      fuse: clamp(flightTime + 0.04, 0.15, COMBAT_LIMITS.maxProjectileLife),
      damage,
      element: stats.element,
      crit,
      power,
      pierceLeft: stats.pierce,
      ricochetLeft: rule.ricochet,
      splashRadius,
      splashDamage,
      lob: true,
      homing: rule.homing,
      hitIds: [],
      splashed: false,
      specialApplied: false,
      flags: { ...flags },
      isChild: false,
      swooped: false,
    };
    this.pushProjectile(p);
    return p;
  }

  /** eagle-volley: seeking eagleette projectile (homing, triple damage). */
  private spawnEagleette(
    env: StepEnv,
    inst: WeaponInstance,
    fallbackDir: Vec3,
    damage: number,
    crit: boolean,
    flags: ShotFlags,
  ): SimProjectile {
    const { stats } = inst;
    const enemies = this.enemyList(env);
    let dir = fallbackDir;
    let bestDist = Infinity;
    for (const enemy of enemies) {
      const dist = vDist(env.origin, enemy.position);
      if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && dist < Infinity && dir === fallbackDir)) {
        bestDist = dist;
        dir = vNorm(vSub(enemy.position, env.origin), fallbackDir);
      }
    }
    const speed = 85;
    const splashRadius = stats.splashRadius;
    const splashDamage =
      splashRadius > 0
        ? stats.splashDamage > 0
          ? stats.splashDamage * 0.6
          : damage * 0.3
        : 0;
    this.projectileSeq += 1;
    const p: SimProjectile = {
      id: this.projectileSeq,
      weaponId: inst.weaponId,
      inst,
      vfxProfile: inst.vfxProfile,
      audioProfile: inst.audioProfile,
      position: vAdd(env.origin, vScale(dir, 0.5)),
      velocity: vScale(dir, speed),
      speed,
      gravity: 0,
      range: Math.max(stats.range, 80),
      traveled: 0,
      age: 0,
      fuse: 3.2,
      damage,
      element: stats.element,
      crit,
      power: 1,
      pierceLeft: 0,
      ricochetLeft: 0,
      splashRadius,
      splashDamage,
      lob: false,
      homing: 6,
      hitIds: [],
      splashed: false,
      specialApplied: true,
      flags: { ...flags, firework: false, marked: false },
      isChild: false,
      swooped: false,
    };
    this.pushProjectile(p);
    return p;
  }

  /** money-printer: every 100th round is a golden bullion grenade. */
  private spawnGoldenGrenade(
    env: StepEnv,
    inst: WeaponInstance,
    damage: number,
    flags: ShotFlags,
    radius: number,
  ): SimProjectile {
    const flat = vNorm({ x: env.baseDir.x, y: 0, z: env.baseDir.z }, { x: 0, y: 0, z: -1 });
    const speed = 22;
    const velocity: Vec3 = { x: flat.x * speed, y: 11, z: flat.z * speed };
    const g = 14;
    const fuse = 1.35;
    const blastRadius = Math.max(2, radius);
    this.projectileSeq += 1;
    const p: SimProjectile = {
      id: this.projectileSeq,
      weaponId: inst.weaponId,
      inst,
      vfxProfile: inst.vfxProfile,
      audioProfile: inst.audioProfile,
      position: vAdd(env.origin, vScale(env.baseDir, 0.45)),
      velocity,
      speed: vLen(velocity),
      gravity: g,
      range: Math.max(inst.stats.range, 60),
      traveled: 0,
      age: 0,
      fuse,
      damage,
      element: 'freedom',
      crit: false,
      power: 1,
      pierceLeft: 0,
      ricochetLeft: 0,
      splashRadius: blastRadius,
      splashDamage: damage * 0.75,
      lob: true,
      homing: 0,
      hitIds: [],
      splashed: false,
      specialApplied: true,
      flags: { ...flags, firework: false, marked: false, withhold: false },
      isChild: true,
      swooped: false,
    };
    this.pushProjectile(p);
    return p;
  }

  /** stimulus-package: spawn bomblets around a rocket impact point. */
  private spawnBomblets(env: StepEnv, p: SimProjectile, at: Vec3): void {
    const rule = p.inst.rule;
    const count = clamp(Math.floor(rule.splitCount), 0, 8);
    if (count <= 0 || p.isChild) return;
    const g = COMBAT_LIMITS.lobGravity;
    const speed = 5;
    const center = vCopy(at);
    for (let k = 0; k < count; k++) {
      const angle = (k / count) * Math.PI * 2 + 0.35;
      const dir = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
      // Short lob so the bomblets scatter and land around the impact point.
      const velocity: Vec3 = { x: dir.x * speed, y: 4.0, z: dir.z * speed };
      this.projectileSeq += 1;
      const child: SimProjectile = {
        id: this.projectileSeq,
        weaponId: p.weaponId,
        inst: p.inst,
        vfxProfile: p.vfxProfile,
        audioProfile: p.audioProfile,
        position: { ...center },
        velocity,
        speed: vLen(velocity),
        gravity: g,
        range: Math.max(18, p.range * 0.5),
        traveled: 0,
        age: 0,
        fuse: 0.35,
        damage: p.damage * Math.max(0.05, rule.splitDamageMul),
        element: p.element,
        crit: false,
        power: p.power,
        pierceLeft: 0,
        ricochetLeft: 0,
        splashRadius: Math.max(1, p.splashRadius * 0.55),
        splashDamage: Math.max(1, p.splashDamage * 0.55),
        lob: true,
        homing: 0,
        hitIds: [],
        splashed: false,
        specialApplied: true,
        flags: defaultShotFlags(),
        isChild: true,
        swooped: false,
      };
      this.pushProjectile(child);
    }
    this.emitVfx({
      type: 'special',
      weaponId: p.inst.weaponId,
      special: rule.id,
      label: 'STIMULUS BOMBLETS',
      position: { ...center },
    });
    void env;
  }

  // --- Projectile simulation ----------------------------------------------

  private stepProjectiles(env: StepEnv, dtWorld: number): void {
    if (this.projectiles.length === 0) return;
    // Detach the current list so projectiles spawned mid-step (bomblets,
    // golden grenades) are collected separately instead of iterated now.
    const pending = this.projectiles;
    this.projectiles = [];
    const survivors: SimProjectile[] = [];
    const usingEnv: StepEnv = { ...env, dtWorld };

    for (const p of pending) {
      if (!vFinite(p.position) || !vFinite(p.velocity)) continue;

      p.age += dtWorld;
      if (p.age > COMBAT_LIMITS.maxProjectileLife + 1e-6) {
        this.expireProjectile(usingEnv, p, p.position);
        continue;
      }

      // Homing: steer the velocity toward the nearest enemy.
      if (p.homing > 0 && env.enemies && dtWorld > 0) {
        const enemies = this.enemyList(usingEnv);
        let target: EnemyTarget | null = null;
        let bestDist = Infinity;
        for (const enemy of enemies) {
          if (p.hitIds.includes(enemy.id)) continue;
          const dist = vDist(p.position, enemy.position);
          if (dist > COMBAT_LIMITS.homingRange + 1e-6) continue;
          if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && target && enemy.id < target.id)) {
            target = enemy;
            bestDist = dist;
          }
        }
        if (target) {
          const speedNow = Math.max(0.001, vLen(p.velocity));
          const vdir = vScale(p.velocity, 1 / speedNow);
          const desired = vNorm(vSub(target.position, p.position), vdir);
          const t = clamp(p.homing * dtWorld, 0, 1);
          const turned = vNorm(vLerp(vdir, desired, t), vdir);
          p.velocity = vScale(turned, Math.max(p.speed, speedNow));
          p.speed = Math.max(p.speed, speedNow);
        }
      }

      // Gravity.
      if (p.gravity !== 0 && dtWorld > 0) {
        p.velocity = { ...p.velocity, y: p.velocity.y - p.gravity * dtWorld };
      }

      const disp = vScale(p.velocity, dtWorld);
      const dispLen = vLen(disp);
      if (!Number.isFinite(dispLen)) continue;
      const maxMove = Math.min(dispLen, Math.max(0, p.range - p.traveled));
      if (maxMove <= 1e-9) {
        this.expireProjectile(usingEnv, p, p.position);
        continue;
      }
      const dir = vScale(disp, 1 / Math.max(1e-9, dispLen));

      let pos = { ...p.position };
      let remaining = maxMove;
      let alive = true;
      let guard = 0;
      p.speed = vLen(p.velocity);

      while (remaining > 1e-6 && guard++ < 8) {
        const enemies = this.enemyList(usingEnv);
        const hitSet = new Set(p.hitIds);
        const hit = enemies.length > 0
          ? nearestEnemyRay(pos, dir, remaining, enemies, hitSet)
          : null;
        if (!hit) {
          pos = vAdd(pos, vScale(dir, remaining));
          p.traveled += remaining;
          remaining = 0;
          break;
        }
        pos = vAdd(pos, vScale(dir, hit.t));
        p.traveled += hit.t;
        remaining -= hit.t;
        const target = hit.enemy;
        p.hitIds.push(target.id);

        const res = this.dealDamage(usingEnv, p.inst, target.id, p.damage, {
          element: p.element,
          point: hit.point,
          hitZone: hit.hitZone,
          crit: p.crit,
          splash: false,
        });
        const hitPos = vCopy(res?.position ?? hit.point);
        this.emitVfx({
          type: 'impact',
          weaponId: p.inst.weaponId,
          position: { ...hitPos },
          element: p.element,
          targetId: target.id,
          crit: p.crit,
          splash: false,
          vfxProfile: p.vfxProfile,
        });

        if (res) {
          this.applyElementalStatus(usingEnv, p.inst, target.id, hitPos, p.damage, p.crit);
          this.applyRuleStatus(usingEnv, p.inst, target.id, hitPos, p.damage, dir);
          this.applyShotFlagsOnHit(usingEnv, p.inst, target.id, hitPos, p.damage, p.flags);
        }

        // Splash once per projectile (conditionalSplash weapons only burst on triggered shots).
        const splashAllowed =
          p.splashRadius > 0 && (!p.inst.rule.conditionalSplash || p.flags.firework);
        if (!p.splashed && splashAllowed) {
          p.splashed = true;
          if (p.flags.firework) {
            this.emitVfx({
              type: 'special',
              weaponId: p.inst.weaponId,
              special: p.inst.rule.id,
              label: 'FIREWORK BURST',
              position: { ...hitPos },
              targetId: target.id,
            });
          }
          this.applySplash(
            usingEnv,
            p.inst,
            hitPos,
            p.splashRadius,
            p.splashDamage,
            p.flags.firework ? 'fire' : p.element,
            target.id,
            p.flags.firework ? 'firework' : p.lob ? 'lob' : 'splash',
          );
        }

        // Chain / gravity once per projectile.
        if (!p.specialApplied) {
          p.specialApplied = true;
          if (p.inst.rule.chain || p.element === 'shock') {
            this.applyChain(usingEnv, p.inst, hitPos, target.id, p.damage);
          }
          if (p.inst.rule.gravityWell || p.element === 'gravity') {
            this.applyGravityWell(usingEnv, p.inst, hitPos, target.id, p.damage);
          }
        }

        if (p.pierceLeft > 0) {
          p.pierceLeft -= 1;
          p.damage *= COMBAT_LIMITS.pierceFalloff;
          // Continue from the impact point; hitIds excludes the pierced target.
          if (remaining <= 1e-6) break;
          continue;
        }

        // eagle-swarm: swoop back for a second pass after the first impact.
        if (p.inst.rule.swoopBack && !p.swooped && !p.isChild) {
          p.swooped = true;
          p.hitIds = [];
          p.velocity = vScale(p.velocity, -0.75);
          p.speed = Math.max(12, vLen(p.velocity));
          p.fuse = Math.min(COMBAT_LIMITS.maxProjectileLife, Math.max(p.fuse, p.age + 1.6));
          p.flags = defaultShotFlags();
          remaining = 0;
          break;
        }

        // Ricochet on projectile impact (remaining bounces), then stop.
        if (p.ricochetLeft > 0) {
          const bounces = p.ricochetLeft;
          p.ricochetLeft = 0;
          this.applyRicochet(usingEnv, p.inst, hitPos, target.id, p.damage, new Set(p.hitIds), bounces);
        }
        if (!p.isChild && p.inst.rule.splitCount > 0) {
          this.spawnBomblets(usingEnv, p, hitPos);
        }
        alive = false;
        break;
      }

      p.position = pos;

      if (!alive) continue;

      // Range limit.
      if (p.traveled >= p.range - 1e-6) {
        this.expireProjectile(usingEnv, p, p.position);
        continue;
      }
      // Fuse (lob landing / lifetime).
      if (p.age >= p.fuse - 1e-6) {
        this.expireProjectile(usingEnv, p, p.position);
        continue;
      }
      // Fell out of the world.
      if (p.position.y < env.origin.y - 40) {
        this.expireProjectile(usingEnv, p, p.position);
        continue;
      }

      survivors.push(p);
    }

    this.projectiles = survivors.concat(this.projectiles);
  }

  private expireProjectile(env: StepEnv, p: SimProjectile, at: Vec3): void {
    const point = vCopy(at);
    const splashAllowed =
      p.splashRadius > 0 &&
      p.splashDamage > 0 &&
      (!p.inst.rule.conditionalSplash || p.flags.firework);
    if (splashAllowed) {
      this.applySplash(
        env,
        p.inst,
        point,
        p.splashRadius,
        p.splashDamage,
        p.flags.firework ? 'fire' : p.element,
        null,
        p.flags.firework ? 'firework' : p.lob ? 'lob' : 'splash',
      );
      if (!p.specialApplied) {
        p.specialApplied = true;
        if (p.inst.rule.chain || p.element === 'shock') {
          this.applyChain(env, p.inst, point, null, p.damage);
        }
        if (p.inst.rule.gravityWell || p.element === 'gravity') {
          this.applyGravityWell(env, p.inst, point, null, p.damage);
        }
      }
      if (!p.isChild && p.inst.rule.splitCount > 0) {
        this.spawnBomblets(env, p, point);
      }
    } else {
      this.emitVfx({
        type: 'impact',
        weaponId: p.inst.weaponId,
        position: { ...point },
        element: p.element,
        crit: false,
        splash: false,
        vfxProfile: p.vfxProfile,
      });
    }
  }

  // --- Status hooks --------------------------------------------------------

  private pushStatusHook(hook: Omit<CombatStatusHook, 'id'>): void {
    const target = hook.targetId ?? 'area';
    const key = `${hook.kind}|${hook.element}|${target}|${hook.weaponId}`;
    const existing = this.hooks.find(
      (h) => h.kind === hook.kind && h.element === hook.element && (h.targetId ?? 'area') === target && h.weaponId === hook.weaponId,
    );
    if (existing) {
      existing.remaining = Math.max(existing.remaining, Math.max(0.05, hook.remaining));
      existing.magnitude = Math.max(existing.magnitude, hook.magnitude);
      if (hook.secondary !== undefined) existing.secondary = Math.max(existing.secondary ?? 0, hook.secondary);
      if (hook.direction) existing.direction = { ...hook.direction };
      void key;
      return;
    }
    this.hookSeq += 1;
    this.hooks.push({
      id: `hook-${this.hookSeq}`,
      ...hook,
      remaining: Math.max(0.05, hook.remaining),
      direction: hook.direction ? { ...hook.direction } : undefined,
    });
    if (this.hooks.length > COMBAT_LIMITS.maxStatusHooks) {
      this.hooks.splice(0, this.hooks.length - COMBAT_LIMITS.maxStatusHooks);
    }
  }

  // --- Callback plumbing ---------------------------------------------------

  private emitVfx(event: CombatVfxEvent): void {
    if (!this.callbacks.onVfx) return;
    try {
      this.callbacks.onVfx(event);
    } catch (err) {
      console.error('[CombatSystem] onVfx callback failed', err);
    }
  }

  private emitStyle(amount: number, label: string): void {
    if (!this.callbacks.onStyle || !(amount > 0)) return;
    try {
      this.callbacks.onStyle(amount, label);
    } catch (err) {
      console.error('[CombatSystem] onStyle callback failed', err);
    }
  }

  private emitAudio(profile: string, intensity = 0.7): void {
    if (!this.callbacks.onAudio) return;
    try {
      this.callbacks.onAudio(profile, clamp(finiteOr(intensity, 0.7), 0, 2));
    } catch (err) {
      console.error('[CombatSystem] onAudio callback failed', err);
    }
  }

  private emitToast(text: string): void {
    if (!this.callbacks.onToast) return;
    try {
      this.callbacks.onToast(text);
    } catch (err) {
      console.error('[CombatSystem] onToast callback failed', err);
    }
  }

  private emitHitmarker(crit: boolean, killed: boolean): void {
    if (!this.callbacks.onHitmarker) return;
    try {
      this.callbacks.onHitmarker(crit, killed);
    } catch (err) {
      console.error('[CombatSystem] onHitmarker callback failed', err);
    }
  }
}

// ---------------------------------------------------------------------------
// Ray / sphere helpers
// ---------------------------------------------------------------------------

interface EnemyRayHit {
  enemy: EnemyTarget;
  t: number;
  point: Vec3;
  hitZone?: HitZone;
}

function enemyRayHit(origin: Vec3, dir: Vec3, maxDist: number, enemy: EnemyTarget): EnemyRayHit | null {
  if (enemy.hitZones?.length) {
    const hit = firstZoneHit(origin, dir, enemy.hitZones, maxDist + 1e-6);
    if (!hit) return null;
    return { enemy, t: hit.distance, point: vAdd(origin, vScale(dir, hit.distance)), hitZone: hit.zone };
  }
  const radius = Math.max(0.05, finiteOr(enemy.radius, 0.5));
  const t = raySphere(origin, dir, enemy.position, radius);
  if (t === null || t > maxDist + 1e-6) return null;
  return { enemy, t, point: vAdd(origin, vScale(dir, t)) };
}

function nearestEnemyRay(
  origin: Readonly<Vec3>,
  dir: Readonly<Vec3>,
  maxDist: number,
  enemies: readonly EnemyTarget[],
  exclude: ReadonlySet<string> | null,
): EnemyRayHit | null {
  let best: EnemyRayHit | null = null;
  for (const enemy of enemies) {
    if (exclude && exclude.has(enemy.id)) continue;
    if (enemy.alive === false) continue;
    const hit = enemyRayHit(origin, dir, maxDist, enemy);
    if (!hit) continue;
    if (
      !best ||
      hit.t < best.t - 1e-9 ||
      (Math.abs(hit.t - best.t) <= 1e-9 && enemy.id < best.enemy.id)
    ) {
      best = hit;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Local input/type shims (kept structural so CombatSystem does not depend on
// OperationFrameInput being present in older test fixtures)
// ---------------------------------------------------------------------------

/** Structural subset of OperationFrameInput consumed by CombatSystem.step. */
export interface OperationFrameInputLike {
  fireHeld?: boolean;
  firePressed?: boolean;
  reloadPressed?: boolean;
  cycleWeapon?: -1 | 0 | 1;
}
