/**
 * GRIPTAPE — OPERATION KICKFLIP loadout engine.
 *
 * Pure data-driven customization: paints, component modules, charms/decals,
 * stickers, and upgrade tiers resolve into weapon runtime stats + appearance.
 * No DOM dependencies; storage access is optional and always try/catch safe.
 */
import type {
  ComponentCategory,
  ComponentDefinition,
  ComponentEffects,
  ElementId,
  LoadoutPreset,
  OperationLoadoutState,
  PaintConfig,
  PaintFinish,
  PaintPattern,
  ResolvedWeaponRuntime,
  StickerPlacement,
  WeaponAppearance,
  WeaponCustomization,
  WeaponDefinition,
  WeaponStats,
} from '../contracts/operation';
import {
  ALL_COMPONENT_CATEGORIES,
  DEFAULT_WEAPON_ID,
  ELEMENT_LABELS,
  RARITY_COLORS,
  RARITY_LABELS,
  WEAPON_DEFINITIONS,
  WEAPON_FAMILIES,
  getWeapon,
  groupWeaponsByFamily,
  weaponsByFamily,
} from './catalog/weapons';
import {
  CATEGORY_LABELS,
  COMPONENT_DEFINITIONS,
  componentsByRarity,
  componentsCompatibleWith,
  componentsForSlot,
  countComponentsByCategory,
  getComponent,
  isComponentCompatibleWith,
} from './catalog/components';

// Re-export catalog helpers so consumers can import everything from loadout.
export {
  CATEGORY_LABELS,
  RARITY_COLORS,
  RARITY_LABELS,
  WEAPON_FAMILIES,
  componentsByRarity,
  componentsCompatibleWith,
  componentsForSlot,
  countComponentsByCategory,
  getComponent,
  getWeapon,
  groupWeaponsByFamily,
  weaponsByFamily,
};
export type { CategoryLabel } from './catalog/components';
export type { WeaponFamilyMeta } from './catalog/weapons';

// ---------------------------------------------------------------------------
// Defaults & constants
// ---------------------------------------------------------------------------

export const LOADOUT_STORAGE_KEY = 'griptape:operation:loadouts:v1';
export const MAX_STICKERS = 12;
export const MAX_WEAPON_NAME_LENGTH = 28;
export const MAX_PRESET_NAME_LENGTH = 32;
export const MAX_UPGRADE_TIER = 3;

export const FINISHES: readonly PaintFinish[] = ['matte', 'metallic', 'pearlescent', 'chrome', 'carbon', 'neon'];
export const PATTERNS: readonly PaintPattern[] = [
  'none',
  'stripes',
  'stars',
  'camo',
  'eagle',
  'flames',
  'halftone',
  'grid',
  'lightning',
];

/** Patriotic red / cream / blue factory paint. */
export const DEFAULT_PAINT: PaintConfig = Object.freeze({
  primary: '#b22234',
  secondary: '#f4ebd0',
  accent: '#1f3a93',
  emissive: '#ffd166',
  finish: 'matte',
  pattern: 'stripes',
  wear: 0.15,
  reactive: false,
});

/** Deterministic ordering for iterating module categories. */
const CATEGORY_ORDER: readonly ComponentCategory[] = ALL_COMPONENT_CATEGORIES;

const MODULE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const STICKER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Normalises #rgb / #rrggbb to lowercase #rrggbb; null when invalid. */
export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let hex = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

/**
 * Cleans a user-entered weapon or preset name: strips control characters and
 * angle brackets, collapses whitespace, clips to `maxLength`, falls back when
 * empty. Mirrors the workbench's sanitizer so both layers agree.
 */
export function sanitizeWeaponName(
  raw: unknown,
  fallback: string = 'Unnamed Ripper',
  maxLength: number = MAX_WEAPON_NAME_LENGTH,
): string {
  const limit = Math.max(1, Math.floor(maxLength));
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = Array.from(text).slice(0, limit).join('').trim();
  if (clipped.length > 0) return clipped;
  const fb = Array.from(String(fallback ?? '').replace(/\s+/g, ' ').trim())
    .slice(0, limit)
    .join('')
    .trim();
  return fb || 'Unnamed Ripper';
}

function cloneSticker(sticker: StickerPlacement): StickerPlacement {
  return { id: sticker.id, x: sticker.x, y: sticker.y, rotation: sticker.rotation, scale: sticker.scale };
}

function cloneCustomization(c: WeaponCustomization): WeaponCustomization {
  const modules: WeaponCustomization['modules'] = {};
  for (const category of CATEGORY_ORDER) {
    const id = c.modules[category];
    if (id !== undefined) modules[category] = id;
  }
  return {
    paint: { ...c.paint },
    modules,
    stickers: c.stickers.map(cloneSticker),
    charmId: c.charmId,
    decalId: c.decalId,
    upgradeTier: c.upgradeTier,
    name: c.name,
  };
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

/** Factory customization for a weapon: patriotic paint, empty modules, no stickers. */
export function createDefaultCustomization(weaponId: string): WeaponCustomization {
  const weapon = getWeapon(weaponId);
  return {
    paint: { ...DEFAULT_PAINT },
    modules: {},
    stickers: [],
    charmId: null,
    decalId: null,
    upgradeTier: 0,
    name: weapon ? weapon.name : 'Unnamed Ripper',
  };
}

function resolveUnlockedWeaponIds(unlockedWeapons?: readonly string[]): string[] {
  if (unlockedWeapons === undefined) return WEAPON_DEFINITIONS.map((weapon) => weapon.id);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const id of unlockedWeapons) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    if (!getWeapon(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) {
    const defaults = WEAPON_DEFINITIONS.filter((weapon) => weapon.unlock.type === 'default').map(
      (weapon) => weapon.id,
    );
    return defaults.length > 0 ? defaults : [DEFAULT_WEAPON_ID];
  }
  return ids;
}

/**
 * Fresh loadout state. With `unlockedWeapons`, only those weapons get saved
 * customizations (and the active weapon is always one of them). Without it,
 * every catalog weapon is initialized so sandbox / full-unlock play works.
 */
export function createDefaultLoadoutState(unlockedWeapons?: readonly string[]): OperationLoadoutState {
  const ids = resolveUnlockedWeaponIds(unlockedWeapons);
  const customizations: Record<string, WeaponCustomization> = {};
  for (const id of ids) customizations[id] = createDefaultCustomization(id);
  const activeWeaponId = ids.includes(DEFAULT_WEAPON_ID) ? DEFAULT_WEAPON_ID : ids[0];
  return {
    version: 1,
    activeWeaponId,
    customizations,
    presets: [],
    favorites: [],
    updatedAt: Date.now(),
  };
}

/** Alias kept for callers that prefer the "defaults" verb. */
export function restoreDefaults(weaponId: string, ownedComponents?: readonly string[]): WeaponCustomization {
  return validateCustomization(weaponId, createDefaultCustomization(weaponId), ownedComponents).sanitized;
}

// ---------------------------------------------------------------------------
// Validation / sanitisation
// ---------------------------------------------------------------------------

export interface CustomizationValidationResult {
  valid: boolean;
  errors: string[];
  sanitized: WeaponCustomization;
}

function sanitizePaintWithErrors(raw: unknown, errors: string[]): PaintConfig {
  const paint: PaintConfig = { ...DEFAULT_PAINT };
  if (raw === undefined || raw === null) return paint;
  if (!isRecord(raw)) {
    errors.push('paint must be an object; restored default paint.');
    return paint;
  }
  for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    const hex = normalizeHexColor(value);
    if (hex) {
      paint[key] = hex;
    } else {
      errors.push(`paint.${key} is not a valid hex colour; restored default.`);
    }
  }
  if (raw.finish !== undefined) {
    if (typeof raw.finish === 'string' && FINISHES.includes(raw.finish as PaintFinish)) {
      paint.finish = raw.finish as PaintFinish;
    } else {
      errors.push('paint.finish is invalid; restored default.');
    }
  }
  if (raw.pattern !== undefined) {
    if (typeof raw.pattern === 'string' && PATTERNS.includes(raw.pattern as PaintPattern)) {
      paint.pattern = raw.pattern as PaintPattern;
    } else {
      errors.push('paint.pattern is invalid; restored default.');
    }
  }
  if (raw.wear !== undefined) {
    if (typeof raw.wear === 'number' && Number.isFinite(raw.wear)) {
      if (raw.wear < 0 || raw.wear > 1) {
        errors.push('paint.wear was out of range; clamped to 0..1.');
        paint.wear = clamp(raw.wear, 0, 1);
      } else {
        paint.wear = round(raw.wear, 3);
      }
    } else {
      errors.push('paint.wear is not a finite number; restored default.');
    }
  }
  if (raw.reactive !== undefined) {
    if (typeof raw.reactive === 'boolean') {
      paint.reactive = raw.reactive;
    } else {
      errors.push('paint.reactive must be a boolean; restored default.');
    }
  }
  return paint;
}

/** Tolerant paint normaliser: never throws, silently falls back to defaults. */
export function sanitizePaint(raw: unknown, fallback: PaintConfig = DEFAULT_PAINT): PaintConfig {
  const base: PaintConfig = { ...fallback };
  if (!isRecord(raw)) return base;
  for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
    const hex = normalizeHexColor(raw[key]);
    if (hex) base[key] = hex;
  }
  if (typeof raw.finish === 'string' && FINISHES.includes(raw.finish as PaintFinish)) {
    base.finish = raw.finish as PaintFinish;
  }
  if (typeof raw.pattern === 'string' && PATTERNS.includes(raw.pattern as PaintPattern)) {
    base.pattern = raw.pattern as PaintPattern;
  }
  if (typeof raw.wear === 'number' && Number.isFinite(raw.wear)) base.wear = clamp(raw.wear, 0, 1);
  if (typeof raw.reactive === 'boolean') base.reactive = raw.reactive;
  return base;
}

function sanitizeStickerId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!STICKER_ID_PATTERN.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

/**
 * Validates and normalises a weapon customization against the weapon, its
 * compatible categories, and (optionally) the owned component inventory.
 *
 * - Unknown / wrong-slot / incompatible / unowned modules are dropped.
 * - Charm and decal ids may be catalog components or opaque workbench ids;
 *   unknown opaque ids are kept as pure cosmetics, catalog ids must match the
 *   right category. Ownership is not enforced for the charmId/decalId fields.
 * - Hex colours are normalised, wear is clamped to 0..1, stickers are clamped
 *   to 12 entries with x/y in 0..1, rotation in -180..180, scale 0.25..3.
 * - Upgrade tier is floored and clamped to the weapon's tier range.
 */
export function validateCustomization(
  weaponId: string,
  customization: WeaponCustomization,
  ownedComponents?: readonly string[],
): CustomizationValidationResult {
  const errors: string[] = [];
  const weapon = getWeapon(weaponId);
  if (!weapon) {
    return {
      valid: false,
      errors: [`Unknown weapon "${String(weaponId)}".`],
      sanitized: createDefaultCustomization(DEFAULT_WEAPON_ID),
    };
  }

  const sanitized = createDefaultCustomization(weapon.id);
  const raw: Record<string, unknown> = isRecord(customization)
    ? (customization as unknown as Record<string, unknown>)
    : {};
  if (!isRecord(customization)) {
    errors.push('Customization must be an object; restored defaults.');
  }

  // Paint ----------------------------------------------------------------
  sanitized.paint = sanitizePaintWithErrors(raw.paint, errors);

  // Modules --------------------------------------------------------------
  const ownedSet = ownedComponents === undefined ? null : new Set(ownedComponents);
  if (raw.modules !== undefined && raw.modules !== null && !isRecord(raw.modules)) {
    errors.push('modules must be an object; dropped all modules.');
  } else if (isRecord(raw.modules)) {
    const rawModules = raw.modules;
    for (const key of Object.keys(rawModules)) {
      const value = rawModules[key];
      if (value === null || value === undefined) continue;
      if (!CATEGORY_ORDER.includes(key as ComponentCategory)) {
        errors.push(`Unknown module slot "${key}"; dropped.`);
        continue;
      }
      const category = key as ComponentCategory;
      if (typeof value !== 'string' || value.trim().length === 0) {
        errors.push(`Module slot "${category}" must hold a component id or null; dropped.`);
        continue;
      }
      const component = getComponent(value);
      if (!component) {
        errors.push(`Module "${value}" in slot "${category}" does not exist; dropped.`);
        continue;
      }
      if (component.category !== category) {
        errors.push(`Component "${value}" belongs in slot "${component.category}", not "${category}"; dropped.`);
        continue;
      }
      if (!weapon.compatibleCategories.includes(category) || !isComponentCompatibleWith(component, weapon)) {
        errors.push(`Component "${component.name}" is not compatible with ${weapon.name}; dropped.`);
        continue;
      }
      if (ownedSet && !ownedSet.has(component.id)) {
        errors.push(`Component "${component.name}" is not owned; dropped.`);
        continue;
      }
      sanitized.modules[category] = component.id;
    }
  }

  // Charm / decal fields --------------------------------------------------
  const cosmeticField = (field: 'charmId' | 'decalId', expected: ComponentCategory): string | null => {
    const value = raw[field];
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') {
      errors.push(`${field} must be a string or null; cleared.`);
      return null;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    if (!MODULE_ID_PATTERN.test(trimmed)) {
      errors.push(`${field} "${trimmed.slice(0, 24)}" is not a valid id; cleared.`);
      return null;
    }
    const component = getComponent(trimmed);
    if (component && component.category !== expected) {
      errors.push(`${field} "${trimmed}" is not a ${expected} component; cleared.`);
      return null;
    }
    return trimmed;
  };
  sanitized.charmId = cosmeticField('charmId', 'charm');
  sanitized.decalId = cosmeticField('decalId', 'decal');

  // Stickers ---------------------------------------------------------------
  if (raw.stickers !== undefined && raw.stickers !== null) {
    if (!Array.isArray(raw.stickers)) {
      errors.push('stickers must be an array; cleared.');
    } else {
      const stickers: StickerPlacement[] = [];
      let limitReported = false;
      for (const item of raw.stickers) {
        if (stickers.length >= MAX_STICKERS) {
          if (!limitReported) {
            errors.push(`Sticker limit is ${MAX_STICKERS}; extra stickers dropped.`);
            limitReported = true;
          }
          break;
        }
        if (!isRecord(item)) {
          errors.push('Sticker entry must be an object; dropped.');
          continue;
        }
        const id = sanitizeStickerId(item.id);
        if (!id) {
          errors.push('Sticker has an invalid id; dropped.');
          continue;
        }
        if (
          typeof item.x !== 'number' ||
          typeof item.y !== 'number' ||
          !Number.isFinite(item.x) ||
          !Number.isFinite(item.y)
        ) {
          errors.push(`Sticker "${id}" needs finite x/y coordinates; dropped.`);
          continue;
        }
        if (item.x < 0 || item.x > 1 || item.y < 0 || item.y > 1) {
          errors.push(`Sticker "${id}" position was out of range; clamped to 0..1.`);
        }
        const x = round(clamp(item.x, 0, 1), 3);
        const y = round(clamp(item.y, 0, 1), 3);

        let rotation = 0;
        if (item.rotation !== undefined) {
          if (typeof item.rotation === 'number' && Number.isFinite(item.rotation)) {
            if (item.rotation < -180 || item.rotation > 180) {
              errors.push(`Sticker "${id}" rotation was out of range; clamped to -180..180.`);
            }
            rotation = round(clamp(item.rotation, -180, 180), 1);
          } else {
            errors.push(`Sticker "${id}" rotation was not a finite number; set to 0.`);
          }
        }
        let scale = 1;
        if (item.scale !== undefined) {
          if (typeof item.scale === 'number' && Number.isFinite(item.scale)) {
            if (item.scale < 0.25 || item.scale > 3) {
              errors.push(`Sticker "${id}" scale was out of range; clamped to 0.25..3.`);
            }
            scale = round(clamp(item.scale, 0.25, 3), 2);
          } else {
            errors.push(`Sticker "${id}" scale was not a finite number; set to 1.`);
          }
        }
        stickers.push({ id, x, y, rotation, scale });
      }
      sanitized.stickers = stickers;
    }
  }

  // Upgrade tier -----------------------------------------------------------
  const maxTier = Math.min(weapon.upgradeTiers.length, MAX_UPGRADE_TIER);
  if (raw.upgradeTier !== undefined) {
    if (typeof raw.upgradeTier === 'number' && Number.isFinite(raw.upgradeTier)) {
      const floored = Math.floor(raw.upgradeTier);
      if (floored !== raw.upgradeTier || floored < 0 || floored > maxTier) {
        errors.push(`upgradeTier must be an integer in 0..${maxTier}; clamped.`);
      }
      sanitized.upgradeTier = clamp(floored, 0, maxTier);
    } else {
      errors.push('upgradeTier must be a finite number; reset to 0.');
    }
  }

  // Name -------------------------------------------------------------------
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') {
      errors.push('name must be a string; restored weapon name.');
    } else {
      sanitized.name = sanitizeWeaponName(raw.name, weapon.name, MAX_WEAPON_NAME_LENGTH);
    }
  }

  return { valid: errors.length === 0, errors, sanitized };
}

/**
 * Tolerant sanitizer: returns only the cleaned customization. Accepts unknown
 * raw input so persisted data can be normalised without throwing.
 */
export function sanitizeCustomization(
  weaponId: string,
  raw: unknown,
  ownedComponents?: readonly string[],
): WeaponCustomization {
  return validateCustomization(weaponId, raw as WeaponCustomization, ownedComponents).sanitized;
}

// ---------------------------------------------------------------------------
// Runtime resolution
// ---------------------------------------------------------------------------

export interface ResolveWeaponOptions {
  /** Inventory used to drop unowned modules; omitted = everything owned. */
  ownedComponents?: readonly string[];
  /** Apply the customization's upgrade tier multipliers (default true). */
  applyUpgradeTier?: boolean;
}

const MULTIPLIER_KEYS = [
  'damageMul',
  'fireRateMul',
  'reloadMul',
  'spreadMul',
  'rangeMul',
  'projectileSpeedMul',
  'splashDamageMul',
  'critMul',
  'knockbackMul',
  'moveSpeedMul',
  'trickPowerMul',
  'styleGainMul',
  'xpMul',
  'scoreMul',
] as const;
type MultiplierKey = (typeof MULTIPLIER_KEYS)[number];

const ADDITIVE_KEYS = [
  'magazineAdd',
  'pelletAdd',
  'pierceAdd',
  'splashRadiusAdd',
  'elementDamage',
  'kickflipCharge',
  'grindEnergyPerSec',
  'manualPowerupExtend',
  'airtimeEnergyBonus',
  'perfectLandingShield',
  'comboGuard',
  'slowMoOnChain',
  'slowMoPower',
  'patrioticTier',
] as const;
type AdditiveKey = (typeof ADDITIVE_KEYS)[number];
type NumericEffectKey = MultiplierKey | AdditiveKey;

const MULTIPLIER_BOUNDS: Record<MultiplierKey, readonly [number, number]> = {
  damageMul: [0.1, 8],
  fireRateMul: [0.2, 3.5],
  reloadMul: [0.2, 3],
  spreadMul: [0.05, 3],
  rangeMul: [0.2, 3],
  projectileSpeedMul: [0.2, 3],
  splashDamageMul: [0.1, 5],
  critMul: [0.3, 4],
  knockbackMul: [0.1, 4],
  moveSpeedMul: [0.4, 2],
  trickPowerMul: [0.4, 3],
  styleGainMul: [0.2, 4],
  xpMul: [0.2, 4],
  scoreMul: [0.2, 4],
};

const ADDITIVE_BOUNDS: Record<AdditiveKey, readonly [number, number]> = {
  magazineAdd: [-30, 150],
  pelletAdd: [-4, 16],
  pierceAdd: [-2, 12],
  splashRadiusAdd: [-5, 15],
  elementDamage: [0, 3],
  kickflipCharge: [0, 2],
  grindEnergyPerSec: [0, 40],
  manualPowerupExtend: [0, 2],
  airtimeEnergyBonus: [0, 2],
  perfectLandingShield: [0, 1],
  comboGuard: [-0.5, 1],
  slowMoOnChain: [0, 1],
  slowMoPower: [0, 2],
  patrioticTier: [0, 4],
};

const MULTIPLIER_SUMMARY_LABELS: Record<MultiplierKey, string> = {
  damageMul: 'damage',
  fireRateMul: 'fire rate',
  reloadMul: 'reload time',
  spreadMul: 'spread',
  rangeMul: 'range',
  projectileSpeedMul: 'projectile speed',
  splashDamageMul: 'splash damage',
  critMul: 'crit multiplier',
  knockbackMul: 'knockback',
  moveSpeedMul: 'move speed',
  trickPowerMul: 'trick power',
  styleGainMul: 'style gain',
  xpMul: 'XP gain',
  scoreMul: 'score gain',
};

/** Final safety envelope applied to every resolved stat. */
export const RESOLVED_STAT_BOUNDS = {
  damage: { min: 0.1, max: 20000 },
  fireInterval: { min: 0.02, max: 5 },
  pelletCount: { min: 1, max: 24 },
  spreadRad: { min: 0, max: 0.6 },
  range: { min: 2, max: 500 },
  magazineSize: { min: 1, max: 500 },
  reloadTime: { min: 0.1, max: 8 },
  projectileSpeed: { min: 0, max: 900 },
  splashRadius: { min: 0, max: 20 },
  splashDamage: { min: 0, max: 5000 },
  chargeTime: { min: 0, max: 5 },
  styleCost: { min: 0, max: 60 },
  stylePerHit: { min: 0, max: 80 },
  knockback: { min: 0, max: 60 },
  pierce: { min: 0, max: 12 },
  critMultiplier: { min: 1, max: 8 },
  moveSpeedMul: { min: 0.4, max: 1.8 },
  trickPowerMul: { min: 0.4, max: 3.5 },
} as const;

function formatNum(value: number): string {
  const rounded = round(value, 2);
  return String(rounded);
}

function signed(value: number, digits = 2): string {
  const rounded = round(value, digits);
  return `${rounded >= 0 ? '+' : ''}${String(rounded)}`;
}

function signedPercent(deltaFraction: number): string {
  const pct = round(deltaFraction * 100, 2);
  return `${pct >= 0 ? '+' : ''}${String(pct)}%`;
}

function collectActiveModules(customization: WeaponCustomization): ComponentDefinition[] {
  const active: ComponentDefinition[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined): void => {
    if (!id || seen.has(id)) return;
    const component = getComponent(id);
    if (!component) return;
    seen.add(id);
    active.push(component);
  };
  for (const category of CATEGORY_ORDER) add(customization.modules[category]);
  // charmId / decalId may reference catalog components; they then contribute
  // effects just like a slotted module (opaque workbench ids add no effects).
  if (customization.charmId) {
    const charm = getComponent(customization.charmId);
    if (charm && charm.category === 'charm') add(charm.id);
  }
  if (customization.decalId) {
    const decal = getComponent(customization.decalId);
    if (decal && decal.category === 'decal') add(decal.id);
  }
  // Apply modules in deterministic catalog order so slot-picked modules and
  // field-picked charm/decal ids always resolve identical effects + notes.
  const order = new Map<string, number>();
  for (let i = 0; i < COMPONENT_DEFINITIONS.length; i++) order.set(COMPONENT_DEFINITIONS[i].id, i);
  active.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return active;
}

function applyStatBounds(weapon: WeaponDefinition, stats: WeaponStats): WeaponStats {
  const base = weapon.baseStats;
  const safe = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);
  const b = RESOLVED_STAT_BOUNDS;
  return {
    damage: round(clamp(safe(stats.damage, base.damage), b.damage.min, b.damage.max), 2),
    fireInterval: round(clamp(safe(stats.fireInterval, base.fireInterval), b.fireInterval.min, b.fireInterval.max), 4),
    pelletCount: Math.round(clamp(safe(stats.pelletCount, base.pelletCount), b.pelletCount.min, b.pelletCount.max)),
    spreadRad: round(clamp(safe(stats.spreadRad, base.spreadRad), b.spreadRad.min, b.spreadRad.max), 4),
    range: round(clamp(safe(stats.range, base.range), b.range.min, b.range.max), 2),
    magazineSize: Math.round(
      clamp(safe(stats.magazineSize, base.magazineSize), b.magazineSize.min, b.magazineSize.max),
    ),
    reloadTime: round(clamp(safe(stats.reloadTime, base.reloadTime), b.reloadTime.min, b.reloadTime.max), 2),
    projectileSpeed:
      base.projectileSpeed === 0
        ? 0
        : round(
            clamp(safe(stats.projectileSpeed, base.projectileSpeed), 1, b.projectileSpeed.max),
            2,
          ),
    splashRadius: round(clamp(safe(stats.splashRadius, base.splashRadius), b.splashRadius.min, b.splashRadius.max), 2),
    splashDamage: round(clamp(safe(stats.splashDamage, base.splashDamage), b.splashDamage.min, b.splashDamage.max), 2),
    element: stats.element,
    chargeTime: round(clamp(safe(stats.chargeTime, base.chargeTime), b.chargeTime.min, b.chargeTime.max), 3),
    styleCost: round(clamp(safe(stats.styleCost, base.styleCost), b.styleCost.min, b.styleCost.max), 2),
    stylePerHit: round(clamp(safe(stats.stylePerHit, base.stylePerHit), b.stylePerHit.min, b.stylePerHit.max), 2),
    knockback: round(clamp(safe(stats.knockback, base.knockback), b.knockback.min, b.knockback.max), 2),
    pierce: Math.round(clamp(safe(stats.pierce, base.pierce), b.pierce.min, b.pierce.max)),
    critMultiplier: round(
      clamp(safe(stats.critMultiplier, base.critMultiplier), b.critMultiplier.min, b.critMultiplier.max),
      3,
    ),
    moveSpeedMul: round(
      clamp(safe(stats.moveSpeedMul, base.moveSpeedMul), b.moveSpeedMul.min, b.moveSpeedMul.max),
      3,
    ),
    trickPowerMul: round(
      clamp(safe(stats.trickPowerMul, base.trickPowerMul), b.trickPowerMul.min, b.trickPowerMul.max),
      3,
    ),
    fireMode: base.fireMode,
  };
}

/**
 * Resolves a weapon customization into concrete runtime stats + appearance.
 * Always returns valid, finite, bounded numbers; invalid/unowned/incompatible
 * modules are silently dropped via `validateCustomization` first.
 */
export function resolveWeaponRuntime(
  weaponId: string,
  customization: WeaponCustomization,
  options: ResolveWeaponOptions = {},
): ResolvedWeaponRuntime {
  const weapon = getWeapon(weaponId) ?? (getWeapon(DEFAULT_WEAPON_ID) as WeaponDefinition);
  const applyUpgradeTier = options.applyUpgradeTier !== false;
  const clean = validateCustomization(weapon.id, customization, options.ownedComponents).sanitized;
  const activeModules = collectActiveModules(clean);

  // Aggregate numeric effects ---------------------------------------------
  const multipliers = {} as Record<MultiplierKey, number>;
  for (const key of MULTIPLIER_KEYS) multipliers[key] = 1;
  const additives = {} as Record<AdditiveKey, number>;
  for (const key of ADDITIVE_KEYS) additives[key] = 0;
  const touched = new Set<NumericEffectKey>();
  const specials: string[] = [];
  const notes: string[] = [];
  let cosmetic: NonNullable<ComponentEffects['cosmetic']> = {};
  let convertedElement: ElementId | null = null;

  for (const component of activeModules) {
    const fx = component.effects;
    for (const key of MULTIPLIER_KEYS) {
      const value = fx[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        multipliers[key] *= value;
        touched.add(key);
      }
    }
    for (const key of ADDITIVE_KEYS) {
      const value = fx[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        additives[key] += value;
        touched.add(key);
      }
    }
    if (fx.element && fx.element !== 'none') {
      convertedElement = fx.element;
      touched.add('elementDamage');
    }
    if (fx.special && !specials.includes(fx.special)) specials.push(fx.special);
    if (fx.notes) {
      for (const line of fx.notes) {
        if (typeof line === 'string' && line.length > 0) notes.push(line);
      }
    }
    if (fx.cosmetic) cosmetic = { ...cosmetic, ...fx.cosmetic };
  }

  // Clamp aggregated numeric effects to sane bounds ------------------------
  const numeric: Partial<Record<NumericEffectKey, number>> = {};
  for (const key of MULTIPLIER_KEYS) {
    const [min, max] = MULTIPLIER_BOUNDS[key];
    multipliers[key] = clamp(multipliers[key], min, max);
    if (touched.has(key)) numeric[key] = round(multipliers[key], 4);
  }
  for (const key of ADDITIVE_KEYS) {
    const [min, max] = ADDITIVE_BOUNDS[key];
    const rawAdd = additives[key];
    const clamped = clamp(rawAdd, min, max);
    // Preserve signed integer fields as integers.
    if (key === 'magazineAdd' || key === 'pelletAdd' || key === 'pierceAdd' || key === 'patrioticTier') {
      additives[key] = Math.round(clamped);
    } else {
      additives[key] = round(clamped, 4);
    }
    if (touched.has(key)) numeric[key] = additives[key];
  }
  const element: ElementId = convertedElement ?? weapon.baseStats.element;

  const effects: ComponentEffects = {
    ...numeric,
    ...(convertedElement ? { element: convertedElement } : {}),
    ...(specials.length > 0 ? { special: specials.join('+') } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    ...(Object.keys(cosmetic).length > 0 ? { cosmetic } : {}),
  };

  // Upgrade tier -----------------------------------------------------------
  const tierIndex = applyUpgradeTier ? clean.upgradeTier : 0;
  const tier = tierIndex > 0 ? weapon.upgradeTiers[tierIndex - 1] : undefined;
  const tierDamageMul = tier ? tier.damageMul : 1;
  const tierStyleMul = tier ? tier.styleMul : 1;

  // Base stats -> modules -> upgrade tier ----------------------------------
  const base = weapon.baseStats;
  const m = multipliers;
  const a = additives;
  const stats = applyStatBounds(weapon, {
    ...base,
    damage: base.damage * m.damageMul * tierDamageMul,
    fireInterval: base.fireInterval / m.fireRateMul,
    pelletCount: base.pelletCount + a.pelletAdd,
    spreadRad: base.spreadRad * m.spreadMul,
    range: base.range * m.rangeMul,
    magazineSize: base.magazineSize + a.magazineAdd,
    reloadTime: base.reloadTime * m.reloadMul,
    projectileSpeed: base.projectileSpeed === 0 ? 0 : base.projectileSpeed * m.projectileSpeedMul,
    splashRadius: base.splashRadius + a.splashRadiusAdd,
    splashDamage: base.splashDamage * m.splashDamageMul,
    element,
    stylePerHit: base.stylePerHit * tierStyleMul,
    knockback: base.knockback * m.knockbackMul,
    pierce: base.pierce + a.pierceAdd,
    critMultiplier: base.critMultiplier * m.critMul,
    moveSpeedMul: base.moveSpeedMul * m.moveSpeedMul,
    trickPowerMul: base.trickPowerMul * m.trickPowerMul * tierStyleMul,
  });

  // Appearance -------------------------------------------------------------
  const colorModule = clean.modules.color ? getComponent(clean.modules.color) : undefined;
  const lightingModule = clean.modules.lighting ? getComponent(clean.modules.lighting) : undefined;
  const colorHints = colorModule?.effects.cosmetic;
  const lightingHints = lightingModule?.effects.cosmetic;
  const colorPattern =
    colorHints?.pattern && PATTERNS.includes(colorHints.pattern as PaintPattern)
      ? (colorHints.pattern as PaintPattern)
      : null;
  const moduleGlow =
    normalizeHexColor(lightingHints?.glowColor) ?? normalizeHexColor(colorHints?.glowColor);
  const effectiveCharm = clean.charmId ?? clean.modules.charm ?? null;
  const effectiveDecal = clean.decalId ?? clean.modules.decal ?? null;

  const appearance: WeaponAppearance = {
    primary: clean.paint.primary,
    secondary: clean.paint.secondary,
    accent: clean.paint.accent,
    emissive: moduleGlow ?? clean.paint.emissive,
    finish: clean.paint.finish,
    pattern: colorPattern ?? clean.paint.pattern,
    wear: clean.paint.wear,
    reactive: clean.paint.reactive,
    charmId: effectiveCharm,
    decalId: effectiveDecal,
    holoId: clean.modules.holo ?? null,
    lightingId: clean.modules.lighting ?? null,
    housingId: clean.modules.housing ?? null,
  };

  // Visual module ids by category -----------------------------------------
  const visualModules: Partial<Record<ComponentCategory, string>> = {};
  for (const component of activeModules) {
    visualModules[component.category] = component.visualId ?? component.id;
  }
  // An opaque charm/decal id still needs to reach the model layer.
  if (effectiveCharm && !visualModules.charm) visualModules.charm = effectiveCharm;
  if (effectiveDecal && !visualModules.decal) visualModules.decal = effectiveDecal;

  // Human-readable summary -------------------------------------------------
  const summary: string[] = [];
  for (const key of MULTIPLIER_KEYS) {
    if (!touched.has(key)) continue;
    const value = multipliers[key];
    if (value === 1) continue;
    summary.push(`${signedPercent(value - 1)} ${MULTIPLIER_SUMMARY_LABELS[key]}`);
  }
  if (convertedElement && convertedElement !== base.element) {
    summary.push(`Element: ${ELEMENT_LABELS[base.element]} -> ${ELEMENT_LABELS[convertedElement]}`);
  }
  if (touched.has('elementDamage') && additives.elementDamage > 0) {
    summary.push(`+${formatNum(additives.elementDamage * 100)}% elemental damage`);
  }
  if (touched.has('magazineAdd') && additives.magazineAdd !== 0) {
    summary.push(`${signed(additives.magazineAdd, 0)} magazine`);
  }
  if (touched.has('pelletAdd') && additives.pelletAdd !== 0) {
    const pellets = additives.pelletAdd;
    summary.push(`${signed(pellets, 0)} pellet${Math.abs(pellets) === 1 ? '' : 's'}`);
  }
  if (touched.has('pierceAdd') && additives.pierceAdd !== 0) {
    summary.push(`${signed(additives.pierceAdd, 0)} pierce`);
  }
  if (touched.has('splashRadiusAdd') && additives.splashRadiusAdd !== 0) {
    summary.push(`${signed(additives.splashRadiusAdd, 2)}m splash radius`);
  }
  if (touched.has('kickflipCharge') && additives.kickflipCharge > 0) {
    summary.push(`Kickflips charge ${formatNum(additives.kickflipCharge * 100)}% of a magazine`);
  }
  if (touched.has('grindEnergyPerSec') && additives.grindEnergyPerSec > 0) {
    summary.push(`Grinding generates +${formatNum(additives.grindEnergyPerSec)} style per second`);
  }
  if (touched.has('manualPowerupExtend') && additives.manualPowerupExtend > 0) {
    summary.push(`+${formatNum(additives.manualPowerupExtend * 100)}% manual power-up duration`);
  }
  if (touched.has('airtimeEnergyBonus') && additives.airtimeEnergyBonus > 0) {
    summary.push(`+${formatNum(additives.airtimeEnergyBonus * 100)}% airtime style energy`);
  }
  if (touched.has('perfectLandingShield') && additives.perfectLandingShield > 0) {
    summary.push(`Perfect landings shield ${formatNum(additives.perfectLandingShield * 100)}% of max health`);
  }
  if (touched.has('comboGuard') && additives.comboGuard !== 0) {
    summary.push(`${signedPercent(additives.comboGuard)} combo guard`);
  }
  if (touched.has('slowMoOnChain') && additives.slowMoOnChain > 0) {
    summary.push(`5+ trick chains slow time by ${formatNum(additives.slowMoOnChain * 100)}%`);
  }
  if (touched.has('slowMoPower') && additives.slowMoPower > 0) {
    summary.push(`+${formatNum(additives.slowMoPower * 100)}% damage during slow-mo`);
  }
  if (touched.has('patrioticTier') && additives.patrioticTier > 0) {
    summary.push(`+${formatNum(additives.patrioticTier)} Patriot tier${additives.patrioticTier === 1 ? '' : 's'}`);
  }
  if (specials.length > 0) {
    summary.push(`Special: ${specials.join(', ')}`);
  }
  if (tier && applyUpgradeTier) {
    summary.push(
      `Upgrade tier ${tierIndex}: ${tier.name} (${signedPercent(tier.damageMul - 1)} damage, ${signedPercent(
        tier.styleMul - 1,
      )} style gain)`,
    );
  } else if (!applyUpgradeTier && clean.upgradeTier > 0) {
    summary.push(`Upgrade tier ${clean.upgradeTier} disabled for this preview`);
  }
  if (summary.length === 0) {
    summary.push('Stock configuration: base stats, no modules installed.');
  }

  return {
    weaponId: weapon.id,
    name: clean.name,
    weapon,
    customization: clean,
    stats,
    effects,
    appearance,
    visualModules,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Runtime comparison
// ---------------------------------------------------------------------------

export interface RuntimeComparisonLine {
  label: string;
  before: number;
  after: number;
  delta: number;
  percent: number;
  better: 'higher' | 'lower' | 'neutral';
}

export interface RuntimeComparison {
  lines: RuntimeComparisonLine[];
}

interface CompareMetric {
  label: string;
  value: (stats: WeaponStats) => number;
  direction: 'higher' | 'lower';
  digits: number;
  percentDigits?: number;
}

const COMPARE_METRICS: readonly CompareMetric[] = [
  { label: 'Damage', value: (s) => s.damage, direction: 'higher', digits: 2 },
  { label: 'Fire Rate', value: (s) => 1 / s.fireInterval, direction: 'higher', digits: 3, percentDigits: 1 },
  { label: 'Magazine Size', value: (s) => s.magazineSize, direction: 'higher', digits: 0 },
  { label: 'Reload Time', value: (s) => s.reloadTime, direction: 'lower', digits: 2 },
  { label: 'Spread', value: (s) => s.spreadRad, direction: 'lower', digits: 4 },
  { label: 'Range', value: (s) => s.range, direction: 'higher', digits: 2 },
  { label: 'Projectile Speed', value: (s) => s.projectileSpeed, direction: 'higher', digits: 2 },
  { label: 'Pellet Count', value: (s) => s.pelletCount, direction: 'higher', digits: 0 },
  { label: 'Critical Multiplier', value: (s) => s.critMultiplier, direction: 'higher', digits: 3 },
  { label: 'Knockback', value: (s) => s.knockback, direction: 'higher', digits: 2 },
  { label: 'Splash Radius', value: (s) => s.splashRadius, direction: 'higher', digits: 2 },
  { label: 'Splash Damage', value: (s) => s.splashDamage, direction: 'higher', digits: 2 },
  { label: 'Pierce', value: (s) => s.pierce, direction: 'higher', digits: 0 },
  { label: 'Charge Time', value: (s) => s.chargeTime, direction: 'lower', digits: 3 },
  { label: 'Move Speed', value: (s) => s.moveSpeedMul, direction: 'higher', digits: 3 },
  { label: 'Trick Power', value: (s) => s.trickPowerMul, direction: 'higher', digits: 3 },
  { label: 'Style per Hit', value: (s) => s.stylePerHit, direction: 'higher', digits: 2 },
  { label: 'Style Cost', value: (s) => s.styleCost, direction: 'lower', digits: 2 },
];

/**
 * Compares two resolved runtimes stat by stat. `better` is the direction that
 * benefits the player when the delta is non-zero, and 'neutral' when equal.
 */
export function compareRuntimes(a: ResolvedWeaponRuntime, b: ResolvedWeaponRuntime): RuntimeComparison {
  const lines: RuntimeComparisonLine[] = COMPARE_METRICS.map((metric) => {
    const rawBefore = metric.value(a.stats);
    const rawAfter = metric.value(b.stats);
    const before = round(rawBefore, metric.digits);
    const after = round(rawAfter, metric.digits);
    const delta = round(after - before, metric.digits);
    const percentDigits = metric.percentDigits ?? 1;
    let percent: number;
    if (rawBefore === 0) {
      percent = rawAfter === 0 ? 0 : 100;
    } else {
      percent = round(((rawAfter - rawBefore) / Math.abs(rawBefore)) * 100, percentDigits);
    }
    const better: RuntimeComparisonLine['better'] =
      before === after ? 'neutral' : metric.direction;
    return { label: metric.label, before, after, delta, percent, better };
  });
  return { lines };
}

// ---------------------------------------------------------------------------
// Deterministic randomizer
// ---------------------------------------------------------------------------

const RANDOM_PALETTE: readonly string[] = [
  '#b22234',
  '#1f3a93',
  '#f4ebd0',
  '#ffd166',
  '#e5613f',
  '#1f8a8c',
  '#7209b7',
  '#4cc9f0',
  '#f472b6',
  '#77c27a',
  '#f2b33d',
  '#e63946',
  '#3a5a40',
  '#7f5539',
  '#2b2d42',
  '#e0fbfc',
];

const RANDOM_ADJECTIVES: readonly string[] = [
  'Liberty',
  'Turbo',
  'Midnight',
  'Quantum',
  'Gritty',
  'Cosmic',
  'Discount',
  'Certified',
  'Maximum',
  'Backroom',
  'Golden',
  'Suspicious',
  'Municipal',
  'Premium',
  'Unlicensed',
  'Certified Pre-Owned',
];

const RANDOM_NOUNS: readonly string[] = [
  'Boomstick',
  'Deckbuster',
  'Problem Solver',
  'Town Hall',
  'Kickflip Kid',
  'Filibuster',
  'Firework',
  'Tax Break',
  'Pothole',
  'Landslide',
  'Veto',
  'Hot Rod',
  'Side Hustle',
  'Stampede',
  'Referendum',
  'Rally',
];

function seedToUint(seed: number | string | undefined): number {
  if (seed === undefined) return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.floor(seed) >>> 0 || 0x9e3779b9;
  }
  const text = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 0x9e3779b9;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

/**
 * Generates a fun, valid, compatible customization. Fully deterministic for a
 * given numeric or string `seed`. Only owned components (when provided) that
 * are compatible with the weapon are considered for module slots.
 */
export function randomizeCustomization(
  weaponId: string,
  ownedComponents?: readonly string[],
  seed?: number | string,
): WeaponCustomization {
  const weapon = getWeapon(weaponId);
  if (!weapon) return createDefaultCustomization(weaponId);
  const rng = mulberry32(seedToUint(seed));
  const ownedSet = ownedComponents === undefined ? null : new Set(ownedComponents);

  // Paint --------------------------------------------------------------
  const primary = pick(rng, RANDOM_PALETTE);
  let secondary = pick(rng, RANDOM_PALETTE);
  if (secondary === primary) {
    secondary = RANDOM_PALETTE[(RANDOM_PALETTE.indexOf(primary) + 5) % RANDOM_PALETTE.length];
  }
  const accent = pick(rng, RANDOM_PALETTE);
  const emissive = pick(rng, RANDOM_PALETTE);
  const paint: PaintConfig = {
    primary,
    secondary,
    accent,
    emissive,
    finish: pick(rng, FINISHES),
    pattern: pick(rng, PATTERNS),
    wear: round(rng() * 0.85, 2),
    reactive: rng() < 0.35,
  };

  // Modules ------------------------------------------------------------
  const modules: WeaponCustomization['modules'] = {};
  let charmId: string | null = null;
  let decalId: string | null = null;
  for (const category of CATEGORY_ORDER) {
    const eligible = COMPONENT_DEFINITIONS.filter(
      (component) =>
        component.category === category &&
        isComponentCompatibleWith(component, weapon) &&
        (ownedSet === null || ownedSet.has(component.id)),
    );
    if (eligible.length === 0) continue;
    const roll = rng();
    const includeChance = category === 'core' || category === 'holo' ? 0.7 : 0.55;
    if (roll >= includeChance) continue;
    const chosen = pick(rng, eligible);
    if (category === 'charm') charmId = chosen.id;
    else if (category === 'decal') decalId = chosen.id;
    else modules[category] = chosen.id;
  }

  // Upgrade tier + name --------------------------------------------------
  const maxTier = Math.min(weapon.upgradeTiers.length, MAX_UPGRADE_TIER);
  const upgradeTier = Math.floor(rng() * (maxTier + 1));
  const adjective = pick(rng, RANDOM_ADJECTIVES);
  const noun = pick(rng, RANDOM_NOUNS);
  const name = sanitizeWeaponName(`${adjective} ${noun}`, weapon.name, MAX_WEAPON_NAME_LENGTH);

  const candidate: WeaponCustomization = {
    paint,
    modules,
    stickers: [],
    charmId,
    decalId,
    upgradeTier,
    name,
  };
  return validateCustomization(weapon.id, candidate, ownedComponents).sanitized;
}

// ---------------------------------------------------------------------------
// Loadout state helpers
// ---------------------------------------------------------------------------

function sanitizePresets(raw: unknown, allowedWeapons: Set<string>): LoadoutPreset[] {
  if (!Array.isArray(raw)) return [];
  const presets: LoadoutPreset[] = [];
  const usedIds = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const weaponId = typeof item.weaponId === 'string' ? item.weaponId : '';
    const weapon = getWeapon(weaponId);
    if (!weapon || !allowedWeapons.has(weaponId)) continue;
    const cleanCustomization = sanitizeCustomization(weaponId, item.customization);
    let id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : '';
    if (!MODULE_ID_PATTERN.test(id)) id = `preset-${weaponId}-${presets.length + 1}`;
    const baseId = id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? item.createdAt
        : Date.now();
    const name = sanitizeWeaponName(item.name, `${weapon.name} Preset`, MAX_PRESET_NAME_LENGTH);
    presets.push({
      id,
      name,
      weaponId,
      customization: cleanCustomization,
      createdAt,
      favorite: Boolean(item.favorite),
    });
  }
  return presets;
}

/**
 * Normalises any persisted/raw value into a valid OperationLoadoutState.
 * Never throws. When `unlockedWeapons` is supplied, customizations, presets,
 * favorites and the active weapon are restricted to that set. Without it, the
 * raw state's own weapon scope is preserved (or all weapons when absent).
 */
export function sanitizeLoadoutState(
  raw: unknown,
  unlockedWeapons?: readonly string[],
): OperationLoadoutState {
  if (!isRecord(raw)) {
    return createDefaultLoadoutState(unlockedWeapons);
  }

  const rawCustomizations = isRecord(raw.customizations) ? raw.customizations : null;
  let ids: string[];
  if (unlockedWeapons !== undefined) {
    ids = resolveUnlockedWeaponIds(unlockedWeapons);
  } else if (rawCustomizations) {
    ids = Object.keys(rawCustomizations).filter(
      (id) => getWeapon(id) !== undefined && Object.prototype.hasOwnProperty.call(rawCustomizations, id),
    );
    if (ids.length === 0) ids = resolveUnlockedWeaponIds(undefined);
  } else {
    ids = resolveUnlockedWeaponIds(undefined);
  }
  const allowed = new Set(ids);

  // Active weapon ----------------------------------------------------------
  let activeWeaponId =
    typeof raw.activeWeaponId === 'string' && allowed.has(raw.activeWeaponId) ? raw.activeWeaponId : '';
  if (!activeWeaponId) {
    activeWeaponId = allowed.has(DEFAULT_WEAPON_ID) ? DEFAULT_WEAPON_ID : ids[0];
  }
  // Make sure the active weapon always has a customization entry.
  if (!ids.includes(activeWeaponId)) ids = [...ids, activeWeaponId];
  if (rawCustomizations && !Object.prototype.hasOwnProperty.call(rawCustomizations, activeWeaponId)) {
    // Active weapon outside the stored scope: add it (it passed the allowed check above).
    allowed.add(activeWeaponId);
  }

  // Customizations ---------------------------------------------------------
  const customizations: Record<string, WeaponCustomization> = {};
  for (const id of ids) {
    const rawValue =
      rawCustomizations && Object.prototype.hasOwnProperty.call(rawCustomizations, id)
        ? rawCustomizations[id]
        : undefined;
    customizations[id] =
      rawValue === undefined
        ? createDefaultCustomization(id)
        : sanitizeCustomization(id, rawValue);
  }

  // Presets / favorites ----------------------------------------------------
  const presets = sanitizePresets(raw.presets, allowed);
  const favorites: string[] = [];
  if (Array.isArray(raw.favorites)) {
    for (const value of raw.favorites) {
      if (typeof value !== 'string' || favorites.includes(value)) continue;
      if (!allowed.has(value) || !getWeapon(value)) continue;
      favorites.push(value);
    }
  }

  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? raw.updatedAt
      : Date.now();

  return {
    version: 1,
    activeWeaponId,
    customizations,
    presets,
    favorites,
    updatedAt,
  };
}

function clonePreset(preset: LoadoutPreset): LoadoutPreset {
  return {
    id: preset.id,
    name: preset.name,
    weaponId: preset.weaponId,
    customization: cloneCustomization(preset.customization),
    createdAt: preset.createdAt,
    ...(preset.favorite !== undefined ? { favorite: preset.favorite } : {}),
  };
}

function cloneState(state: OperationLoadoutState): OperationLoadoutState {
  const customizations: Record<string, WeaponCustomization> = {};
  for (const [id, customization] of Object.entries(state.customizations)) {
    customizations[id] = cloneCustomization(customization);
  }
  return {
    version: 1,
    activeWeaponId: state.activeWeaponId,
    customizations,
    presets: state.presets.map(clonePreset),
    favorites: [...state.favorites],
    updatedAt: state.updatedAt,
  };
}

function nextPresetId(presets: readonly LoadoutPreset[], now: number): string {
  const prefix = `preset-${Math.floor(now).toString(36)}-`;
  let nonce = 0;
  while (presets.some((preset) => preset.id === `${prefix}${nonce}`)) nonce += 1;
  return `${prefix}${nonce}`;
}

/** Returns the stored customization for a weapon, or its default when absent. */
export function getCustomization(state: OperationLoadoutState | null | undefined, weaponId: string): WeaponCustomization {
  const stored =
    state && isRecord(state.customizations) && Object.prototype.hasOwnProperty.call(state.customizations, weaponId)
      ? state.customizations[weaponId]
      : undefined;
  if (stored === undefined) return createDefaultCustomization(weaponId);
  return sanitizeCustomization(weaponId, stored);
}

/** Returns a new state with the weapon's customization validated + saved. */
export function updateWeaponCustomization(
  state: OperationLoadoutState,
  weaponId: string,
  customization: WeaponCustomization,
): OperationLoadoutState {
  const base = sanitizeLoadoutState(state);
  if (!getWeapon(weaponId)) return cloneState(base);
  const clean = sanitizeCustomization(weaponId, customization);
  return {
    ...cloneState(base),
    customizations: { ...base.customizations, [weaponId]: clean },
    updatedAt: Date.now(),
  };
}

/** Snapshots a weapon customization into a named preset. */
export function savePreset(
  state: OperationLoadoutState,
  name: string,
  weaponId: string,
  customization: WeaponCustomization,
): OperationLoadoutState {
  const base = sanitizeLoadoutState(state);
  const weapon = getWeapon(weaponId);
  if (!weapon) return cloneState(base);
  const now = Date.now();
  const cleanCustomization = sanitizeCustomization(weaponId, customization);
  const preset: LoadoutPreset = {
    id: nextPresetId(base.presets, now),
    name: sanitizeWeaponName(name, `${weapon.name} Preset`, MAX_PRESET_NAME_LENGTH),
    weaponId: weapon.id,
    customization: cloneCustomization(cleanCustomization),
    createdAt: now,
    favorite: false,
  };
  return {
    ...cloneState(base),
    presets: [...base.presets.map(clonePreset), preset],
    updatedAt: now,
  };
}

/** Removes a preset by id. Unknown ids leave the state unchanged. */
export function deletePreset(state: OperationLoadoutState, presetId: string): OperationLoadoutState {
  const base = sanitizeLoadoutState(state);
  const exists = base.presets.some((preset) => preset.id === presetId);
  if (!exists) return cloneState(base);
  return {
    ...cloneState(base),
    presets: base.presets.filter((preset) => preset.id !== presetId).map(clonePreset),
    updatedAt: Date.now(),
  };
}

/** Equips a preset: activates its weapon and applies its customization. */
export function applyPreset(state: OperationLoadoutState, presetId: string): OperationLoadoutState {
  const base = sanitizeLoadoutState(state);
  const preset = base.presets.find((item) => item.id === presetId);
  if (!preset) return cloneState(base);
  const weapon = getWeapon(preset.weaponId);
  if (!weapon) return cloneState(base);
  const clean = sanitizeCustomization(weapon.id, preset.customization);
  return {
    ...cloneState(base),
    activeWeaponId: weapon.id,
    customizations: { ...base.customizations, [weapon.id]: clean },
    updatedAt: Date.now(),
  };
}

/**
 * Toggles a favorite. A weapon id toggles membership in `state.favorites`;
 * otherwise a preset id toggles that preset's `favorite` flag.
 */
export function toggleFavorite(state: OperationLoadoutState, id: string): OperationLoadoutState {
  const base = sanitizeLoadoutState(state);
  // Only weapons inside the state's saved scope can be favorited.
  if (getWeapon(id) && Object.prototype.hasOwnProperty.call(base.customizations, id)) {
    const has = base.favorites.includes(id);
    const favorites = has ? base.favorites.filter((item) => item !== id) : [...base.favorites, id];
    return { ...cloneState(base), favorites, updatedAt: Date.now() };
  }
  const presetIndex = base.presets.findIndex((preset) => preset.id === id);
  if (presetIndex >= 0) {
    const presets = base.presets.map((preset, index) =>
      index === presetIndex ? { ...clonePreset(preset), favorite: !preset.favorite } : clonePreset(preset),
    );
    return { ...cloneState(base), presets, updatedAt: Date.now() };
  }
  return cloneState(base);
}

/**
 * Resets the whole loadout: default customizations for the same weapon scope
 * (or the supplied unlocked weapons), empty presets, empty favorites.
 */
export function restoreAllDefaults(
  state?: OperationLoadoutState | null,
  unlockedWeapons?: readonly string[],
): OperationLoadoutState {
  let scope: readonly string[] | undefined = unlockedWeapons;
  if (scope === undefined && state && isRecord(state.customizations)) {
    const keys = Object.keys(state.customizations).filter((id) => getWeapon(id) !== undefined);
    if (keys.length > 0) scope = keys;
  }
  return createDefaultLoadoutState(scope);
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch {
    /* storage access can throw in sandboxed frames or Node */
  }
  return null;
}

/** Serialises a loadout state to JSON (sanitised first; never throws). */
export function serializeOperationLoadout(state: OperationLoadoutState): string {
  try {
    return JSON.stringify(sanitizeLoadoutState(state));
  } catch {
    return JSON.stringify(createDefaultLoadoutState());
  }
}

/**
 * Parses + sanitises a serialized loadout. Bad/empty input yields a fresh
 * default state; never throws.
 */
export function deserializeOperationLoadout(
  raw: string | null | undefined,
  unlockedWeapons?: readonly string[],
): OperationLoadoutState {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return createDefaultLoadoutState(unlockedWeapons);
  }
  try {
    return sanitizeLoadoutState(JSON.parse(raw) as unknown, unlockedWeapons);
  } catch {
    return createDefaultLoadoutState(unlockedWeapons);
  }
}

/**
 * Loads the saved loadout from `storage` (defaults to `localStorage` when
 * available). Missing, corrupt, or throwing storage always returns a valid
 * default state.
 */
export function loadOperationLoadout(
  storage?: Storage | null,
  unlockedWeapons?: readonly string[],
): OperationLoadoutState {
  const store = resolveStorage(storage);
  if (!store) return createDefaultLoadoutState(unlockedWeapons);
  try {
    const raw = store.getItem(LOADOUT_STORAGE_KEY);
    if (raw === null || raw === undefined) return createDefaultLoadoutState(unlockedWeapons);
    return deserializeOperationLoadout(raw, unlockedWeapons);
  } catch {
    return createDefaultLoadoutState(unlockedWeapons);
  }
}

/**
 * Saves the loadout to `storage` (defaults to `localStorage` when available).
 * Sanitises before writing; storage failures are swallowed.
 */
export function saveOperationLoadout(state: OperationLoadoutState, storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(LOADOUT_STORAGE_KEY, serializeOperationLoadout(state));
  } catch {
    /* quota exceeded / private mode / detached storage: ignore */
  }
}
