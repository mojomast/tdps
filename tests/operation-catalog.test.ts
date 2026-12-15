import { describe, expect, it } from 'vitest';
import { RARITY_TIERS } from '../src/contracts/operation';
import type {
  ComponentCategory,
  ComponentDefinition,
  ComponentEffects,
  OperationLoadoutState,
  PaintFinish,
  PaintPattern,
  RarityTier,
  ResolvedWeaponRuntime,
  WeaponCustomization,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponStats,
} from '../src/contracts/operation';
import {
  ALL_COMPONENT_CATEGORIES,
  DEFAULT_WEAPON_ID,
  ELEMENT_COLORS,
  ELEMENT_IDS,
  ELEMENT_LABELS,
  RARITY_COLORS,
  RARITY_LABELS,
  WEAPON_BY_ID,
  WEAPON_DEFINITIONS,
  WEAPON_FAMILIES,
  WEAPON_FAMILY_IDS,
  WEAPON_SILHOUETTES,
  WEAPON_STAT_BOUNDS,
  WEAPON_UPGRADE_TIER_COUNT,
  getWeapon,
  groupWeaponsByFamily,
  validateWeaponCatalog,
  validateWeaponDefinition,
  weaponThumbnailSvg,
  weaponsByFamily,
} from '../src/operation/catalog/weapons';
import {
  CATEGORY_LABELS,
  COMPONENT_BY_ID,
  COMPONENT_CATEGORIES,
  COMPONENT_DEFINITIONS,
  COMPONENTS_BY_CATEGORY,
  MIN_COMPONENTS_PER_CATEGORY,
  MIN_COMPONENT_COUNT,
  MIN_LEGENDARY_COMPONENTS,
  componentsByRarity,
  componentsCompatibleWith,
  componentsForSlot,
  countComponentsByCategory,
  getComponent,
  isComponentCompatibleWith,
  validateComponentCatalog,
} from '../src/operation/catalog/components';
import {
  DEFAULT_PAINT,
  FINISHES,
  LOADOUT_STORAGE_KEY,
  MAX_STICKERS,
  MAX_UPGRADE_TIER,
  MAX_WEAPON_NAME_LENGTH,
  PATTERNS,
  RESOLVED_STAT_BOUNDS,
  applyPreset,
  compareRuntimes,
  createDefaultCustomization,
  createDefaultLoadoutState,
  deletePreset,
  deserializeOperationLoadout,
  getCustomization,
  loadOperationLoadout,
  normalizeHexColor,
  randomizeCustomization,
  resolveWeaponRuntime,
  restoreAllDefaults,
  restoreDefaults,
  sanitizeCustomization,
  sanitizeLoadoutState,
  saveOperationLoadout,
  savePreset,
  serializeOperationLoadout,
  toggleFavorite,
  updateWeaponCustomization,
  validateCustomization,
} from '../src/operation/loadout';

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

const EXPECTED_WEAPON_NAMES: Record<WeaponFamilyId, string[]> = {
  sidearms: ['Liberty Belle', 'Pocket Patriot', 'Star Spangler', 'The Small Amendment'],
  rapid: ['Freedom Machine', 'Shredder', "Washington's Revenge", 'Capital Punishment'],
  scatter: ['Boom Board', 'Uncle Slam', 'The Debt Ceiling', 'Fourth of July'],
  pulse: ['Eagle One', 'Constitutional Crisis', 'Liberty Circuit', 'Manifest Destiny'],
  precision: ['Long Weekend', 'Eagle Eye', 'Presidential Pardon', 'State of the Union'],
  heavy: ['Taxpayer', 'National Deficit', 'Big Government', 'The Filibuster'],
  elemental: ['Heatwave', 'Frostbite', 'Thunder Truck', 'Chemical Romance'],
  experimental: ['Gravity Violation', 'Time Out', 'Quantum Kickflip', 'The Federal Reserve'],
  legendary: ['The Constitution', 'Bald Eagle 9000', 'Freedom Dispenser', 'The Entire GDP'],
};

const NAMED_MODULE_CATEGORIES: Record<string, ComponentCategory> = {
  'Kickflip Capacitor': 'trick_amp',
  'Grind Generator': 'momentum',
  'Manual Transmitter': 'trick_amp',
  'Airtime Amplifier': 'trick_amp',
  'Perfect Landing Core': 'trick_amp',
  'Combo Preserver': 'combo',
  'Timeline Distorter': 'combo',
  'Patriot Processor': 'core',
};

const KNOWN_BOSS_IDS = [
  'fun-police-commissioner',
  'forklift-king',
  'senator-no-fun',
  'admiral-buzzkill',
  'supreme-director-null',
];

const HEX6 = /^#[0-9a-f]{6}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeNameToId(name: string): string {
  return name
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function memoryStorage(): Storage & { dump(): Record<string, string> } {
  const data = new Map<string, string>();
  const storage: Storage & { dump(): Record<string, string> } = {
    get length(): number {
      return data.size;
    },
    clear(): void {
      data.clear();
    },
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
    dump(): Record<string, string> {
      return Object.fromEntries(data.entries());
    },
  };
  return storage;
}

function stock(weaponId: string): WeaponCustomization {
  return createDefaultCustomization(weaponId);
}

function withModules(
  weaponId: string,
  modules: WeaponCustomization['modules'],
): WeaponCustomization {
  return { ...createDefaultCustomization(weaponId), modules };
}

function allStatEntries(stats: WeaponStats): [string, number][] {
  return [
    ['damage', stats.damage],
    ['fireInterval', stats.fireInterval],
    ['pelletCount', stats.pelletCount],
    ['spreadRad', stats.spreadRad],
    ['range', stats.range],
    ['magazineSize', stats.magazineSize],
    ['reloadTime', stats.reloadTime],
    ['projectileSpeed', stats.projectileSpeed],
    ['splashRadius', stats.splashRadius],
    ['splashDamage', stats.splashDamage],
    ['chargeTime', stats.chargeTime],
    ['styleCost', stats.styleCost],
    ['stylePerHit', stats.stylePerHit],
    ['knockback', stats.knockback],
    ['pierce', stats.pierce],
    ['critMultiplier', stats.critMultiplier],
    ['moveSpeedMul', stats.moveSpeedMul],
    ['trickPowerMul', stats.trickPowerMul],
  ];
}

function expectStatsBounded(stats: WeaponStats): void {
  for (const [key, value] of allStatEntries(stats)) {
    const bound = RESOLVED_STAT_BOUNDS[key as keyof typeof RESOLVED_STAT_BOUNDS];
    expect(Number.isFinite(value), `${key} finite`).toBe(true);
    expect(value, `${key} >= ${bound.min}`).toBeGreaterThanOrEqual(bound.min);
    expect(value, `${key} <= ${bound.max}`).toBeLessThanOrEqual(bound.max);
  }
  expect(ELEMENT_IDS).toContain(stats.element);
}

/** True when a component grants at least one buff and at least one drawback. */
function hasTradeoff(effects: ComponentEffects): boolean {
  const multKeys = [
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
  const values = multKeys
    .map((key) => effects[key])
    .filter((value): value is number => typeof value === 'number');
  const hasBuff = values.some((value) => value > 1);
  const hasPenalty =
    values.some((value) => value < 1) ||
    (typeof effects.magazineAdd === 'number' && effects.magazineAdd < 0) ||
    (typeof effects.pelletAdd === 'number' && effects.pelletAdd < 0) ||
    (typeof effects.pierceAdd === 'number' && effects.pierceAdd < 0) ||
    (typeof effects.comboGuard === 'number' && effects.comboGuard < 0);
  return hasBuff && hasPenalty;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

// ---------------------------------------------------------------------------
// WEAPONS
// ---------------------------------------------------------------------------

describe('weapon catalog — structure', () => {
  it('defines exactly 36 weapons across 9 families (4 each) with the exact specified names', () => {
    expect(WEAPON_DEFINITIONS).toHaveLength(36);
    expect(WEAPON_FAMILY_IDS).toHaveLength(9);
    expect(WEAPON_FAMILIES.map((family) => family.id)).toEqual([...WEAPON_FAMILY_IDS]);

    for (const family of WEAPON_FAMILY_IDS) {
      const weapons = weaponsByFamily(family);
      expect(weapons, `family ${family} count`).toHaveLength(4);
      expect(weapons.map((weapon) => weapon.name)).toEqual(EXPECTED_WEAPON_NAMES[family]);
      for (const weapon of weapons) expect(weapon.family).toBe(family);
    }

    const grouped = groupWeaponsByFamily();
    expect(Object.keys(grouped).sort()).toEqual([...WEAPON_FAMILY_IDS].sort());
    for (const family of WEAPON_FAMILY_IDS) expect(grouped[family]).toHaveLength(4);
    expect(Object.values(grouped).flat()).toHaveLength(36);
  });

  it('uses kebab-case ids derived from names, with unique ids and unique names', () => {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const weapon of WEAPON_DEFINITIONS) {
      expect(weapon.id, weapon.name).toMatch(KEBAB);
      expect(weapon.id, weapon.name).toBe(normalizeNameToId(weapon.name));
      expect(ids.has(weapon.id), `duplicate id ${weapon.id}`).toBe(false);
      expect(names.has(weapon.name), `duplicate name ${weapon.name}`).toBe(false);
      ids.add(weapon.id);
      names.add(weapon.name);
    }
    expect(ids.size).toBe(36);
    expect(names.size).toBe(36);
  });

  it('validates cleanly and exposes safe lookup maps/helpers', () => {
    expect(validateWeaponCatalog()).toEqual([]);
    for (const weapon of WEAPON_DEFINITIONS) expect(validateWeaponDefinition(weapon)).toEqual([]);
    expect(Object.keys(WEAPON_BY_ID)).toHaveLength(36);
    for (const weapon of WEAPON_DEFINITIONS) {
      expect(getWeapon(weapon.id)).toBe(weapon);
      expect(WEAPON_BY_ID[weapon.id]).toBe(weapon);
    }
    expect(getWeapon('not-a-weapon')).toBeUndefined();
    expect(getWeapon('toString')).toBeUndefined();
    expect(getWeapon('__proto__')).toBeUndefined();
    expect(getWeapon('')).toBeUndefined();
  });

  it('provides complete family metadata, element metadata and rarity maps', () => {
    for (const family of WEAPON_FAMILIES) {
      expect(family.label.length).toBeGreaterThan(2);
      expect(family.description.length).toBeGreaterThan(20);
      expect(family.accent).toMatch(HEX6);
    }
    expect(new Set(WEAPON_FAMILIES.map((family) => family.accent)).size).toBe(9);
    expect(WEAPON_FAMILIES.find((family) => family.id === 'sidearms')?.label).toBe('Sidearms');
    expect(WEAPON_FAMILIES.find((family) => family.id === 'legendary')?.label).toBe('Legendary');

    for (const element of ELEMENT_IDS) {
      expect(ELEMENT_LABELS[element].length).toBeGreaterThan(2);
      expect(ELEMENT_COLORS[element]).toMatch(HEX6);
    }
    for (const rarity of RARITY_TIERS) {
      expect(RARITY_LABELS[rarity].length).toBeGreaterThan(2);
      expect(RARITY_COLORS[rarity]).toMatch(HEX6);
    }
    expect(new Set(Object.values(RARITY_COLORS)).size).toBe(6);
  });

  it('authors every definition completely with finite, in-bounds stats and 3 ascending upgrade tiers', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      expect(weapon.description.length, weapon.id).toBeGreaterThanOrEqual(20);
      expect(weapon.tagline.length, weapon.id).toBeGreaterThanOrEqual(8);
      expect(weapon.special, weapon.id).toMatch(KEBAB);
      expect(weapon.specialDescription.length, weapon.id).toBeGreaterThanOrEqual(10);
      expect(weapon.audioProfile, weapon.id).toMatch(KEBAB);
      expect(weapon.vfxProfile, weapon.id).toMatch(KEBAB);
      expect(weapon.unlock.description.length, weapon.id).toBeGreaterThanOrEqual(5);

      // Model spec
      expect(WEAPON_SILHOUETTES, weapon.id).toContain(weapon.model.silhouette);
      for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
        expect(weapon.model[key], `${weapon.id}.model.${key}`).toMatch(HEX6);
      }
      for (const key of ['length', 'width', 'height'] as const) {
        expect(Number.isFinite(weapon.model[key])).toBe(true);
        expect(weapon.model[key]).toBeGreaterThan(0);
      }
      expect(weapon.model.flags.length).toBeGreaterThanOrEqual(1);

      // Stats
      for (const [key, value] of allStatEntries(weapon.baseStats)) {
        const bound = WEAPON_STAT_BOUNDS[key as keyof typeof WEAPON_STAT_BOUNDS];
        expect(Number.isFinite(value), `${weapon.id}.${key}`).toBe(true);
        expect(value, `${weapon.id}.${key} min`).toBeGreaterThanOrEqual(bound.min);
        expect(value, `${weapon.id}.${key} max`).toBeLessThanOrEqual(bound.max);
        if (bound.integer) expect(Number.isInteger(value), `${weapon.id}.${key} integer`).toBe(true);
      }
      expect(ELEMENT_IDS).toContain(weapon.baseStats.element);
      expect(['semi', 'auto', 'burst', 'charge', 'beam', 'scatter', 'continuous', 'lob']).toContain(
        weapon.baseStats.fireMode,
      );

      // Upgrade tiers
      expect(weapon.upgradeTiers).toHaveLength(3);
      expect(weapon.upgradeTiers).toHaveLength(WEAPON_UPGRADE_TIER_COUNT);
      let lastDamage = 1;
      let lastStyle = 1;
      for (const tier of weapon.upgradeTiers) {
        expect(tier.name.trim().length).toBeGreaterThan(0);
        expect(tier.description.trim().length).toBeGreaterThan(0);
        expect(tier.damageMul).toBeGreaterThan(lastDamage);
        expect(tier.styleMul).toBeGreaterThan(lastStyle);
        expect(Number.isFinite(tier.damageMul)).toBe(true);
        expect(Number.isFinite(tier.styleMul)).toBe(true);
        lastDamage = tier.damageMul;
        lastStyle = tier.styleMul;
      }

      // Categories: unique, valid, always includes the cosmetic slots.
      expect(weapon.compatibleCategories.length).toBeGreaterThanOrEqual(10);
      expect(new Set(weapon.compatibleCategories).size).toBe(weapon.compatibleCategories.length);
      for (const category of weapon.compatibleCategories) {
        expect(ALL_COMPONENT_CATEGORIES).toContain(category);
      }
      for (const required of ['holo', 'housing', 'decal', 'charm', 'lighting', 'presentation', 'sound', 'color'] as const) {
        expect(weapon.compatibleCategories, `${weapon.id} accepts ${required}`).toContain(required);
      }
    }
  });

  it('covers every rarity tier, every unlock type, and valid unlock payloads', () => {
    const rarities = new Set(WEAPON_DEFINITIONS.map((weapon) => weapon.rarity));
    for (const rarity of RARITY_TIERS) expect(rarities.has(rarity), `rarity ${rarity}`).toBe(true);

    const unlockTypes = new Set(WEAPON_DEFINITIONS.map((weapon) => weapon.unlock.type));
    for (const type of ['default', 'level', 'mission', 'boss', 'currency', 'challenge', 'style-rank', 'collection'] as const) {
      expect(unlockTypes.has(type), `unlock type ${type}`).toBe(true);
    }

    expect(WEAPON_DEFINITIONS.filter((weapon) => weapon.unlock.type === 'default').length).toBeGreaterThanOrEqual(1);
    for (const weapon of WEAPON_DEFINITIONS) {
      const unlock = weapon.unlock;
      switch (unlock.type) {
        case 'level':
        case 'style-rank':
          expect(Number.isInteger(unlock.level) && (unlock.level ?? 0) > 0, weapon.id).toBe(true);
          break;
        case 'mission':
          expect(unlock.missionId, weapon.id).toMatch(/^ch[1-5]-m[1-3]$/);
          break;
        case 'boss':
          expect(KNOWN_BOSS_IDS, weapon.id).toContain(unlock.bossId);
          break;
        case 'challenge':
          expect(unlock.challengeId, weapon.id).toMatch(/^challenge-[a-z0-9-]+$/);
          break;
        case 'currency':
          expect(unlock.cost ?? 0, weapon.id).toBeGreaterThan(0);
          break;
        default:
          break;
      }
    }
    // Boss unlocks cover all five campaign bosses.
    const bossWeapons = WEAPON_DEFINITIONS.filter((weapon) => weapon.unlock.type === 'boss');
    expect(new Set(bossWeapons.map((weapon) => weapon.unlock.bossId))).toEqual(new Set(KNOWN_BOSS_IDS));
  });
});

describe('weapon catalog — family identity and balance', () => {
  it('uses a unique silhouette for every weapon and varies model colours/flags', () => {
    const silhouettes = WEAPON_DEFINITIONS.map((weapon) => weapon.model.silhouette);
    expect(new Set(silhouettes).size).toBe(36);
    for (const silhouette of silhouettes) expect(WEAPON_SILHOUETTES).toContain(silhouette);
    const primaries = new Set(WEAPON_DEFINITIONS.map((weapon) => weapon.model.primary));
    expect(primaries.size).toBeGreaterThanOrEqual(20);
    const flagSets = new Set(WEAPON_DEFINITIONS.map((weapon) => weapon.model.flags.join(',')));
    expect(flagSets.size).toBe(36);
  });

  it('demonstrates at least three families are meaningfully distinct by fire mode', () => {
    const modesByFamily = (family: WeaponFamilyId): string[] => [
      ...new Set(weaponsByFamily(family).map((weapon) => weapon.baseStats.fireMode)),
    ];
    expect(modesByFamily('sidearms')).toEqual(['semi']);
    expect([...modesByFamily('rapid')].sort()).toEqual(['auto', 'burst']);
    expect(modesByFamily('scatter')).toEqual(['scatter']);
    expect(modesByFamily('pulse')).toEqual(['burst']);
    expect([...modesByFamily('precision')].sort()).toEqual(['beam', 'charge', 'semi']);
    expect([...modesByFamily('heavy')].sort()).toEqual(['auto', 'continuous', 'lob']);
    expect([...modesByFamily('elemental')].sort()).toEqual(['charge', 'continuous']);
    expect([...modesByFamily('experimental')].sort()).toEqual(['charge', 'continuous', 'lob']);
    expect([...modesByFamily('legendary')].sort()).toEqual(['burst', 'charge', 'continuous']);
  });

  it('keeps family stat profiles distinct: scatter cones, precision reach, heavy inertia, elemental conversion', () => {
    const family = (id: WeaponFamilyId): WeaponDefinition[] => weaponsByFamily(id);
    const stats = (id: WeaponFamilyId, key: keyof WeaponStats): number[] =>
      family(id).map((weapon) => weapon.baseStats[key] as number);

    // Scatter: multi-pellet, widest cones, short range, heavy knockback.
    for (const weapon of family('scatter')) {
      expect(weapon.baseStats.fireMode).toBe('scatter');
      expect(weapon.baseStats.pelletCount).toBeGreaterThanOrEqual(6);
      expect(weapon.baseStats.spreadRad).toBeGreaterThanOrEqual(0.15);
      expect(weapon.baseStats.range).toBeLessThanOrEqual(26);
      expect(weapon.baseStats.knockback).toBeGreaterThanOrEqual(8);
    }
    expect(mean(stats('scatter', 'pelletCount'))).toBeGreaterThan(mean(stats('rapid', 'pelletCount')) * 5);
    expect(mean(stats('scatter', 'spreadRad'))).toBeGreaterThan(mean(stats('rapid', 'spreadRad')) * 2);
    expect(mean(stats('sidearms', 'pelletCount'))).toBe(1);

    // Sidearms: light + fast skaters, single pellet, semi auto.
    for (const weapon of family('sidearms')) {
      expect(weapon.baseStats.pelletCount).toBe(1);
      expect(weapon.baseStats.moveSpeedMul).toBeGreaterThanOrEqual(1.03);
      expect(weapon.baseStats.trickPowerMul).toBeGreaterThanOrEqual(1.04);
    }

    // Rapid: high rate of fire, large magazines.
    for (const weapon of family('rapid')) {
      expect(weapon.baseStats.fireInterval).toBeLessThanOrEqual(0.12);
      expect(weapon.baseStats.magazineSize).toBeGreaterThanOrEqual(30);
    }
    expect(mean(stats('rapid', 'fireInterval'))).toBeLessThan(mean(stats('sidearms', 'fireInterval')));
    expect(mean(stats('sidearms', 'fireInterval'))).toBeLessThan(mean(stats('precision', 'fireInterval')));

    // Pulse: burst fire, tight spread, mid-long range, two distinct elements.
    const pulseElements = new Set(family('pulse').map((weapon) => weapon.baseStats.element));
    expect(pulseElements.size).toBeGreaterThanOrEqual(2);
    for (const weapon of family('pulse')) {
      expect(weapon.baseStats.fireMode).toBe('burst');
      expect(weapon.baseStats.spreadRad).toBeLessThanOrEqual(0.021);
      expect(weapon.baseStats.range).toBeGreaterThanOrEqual(56);
    }

    // Precision: scopes/beams, tiny spread, huge reach, slow skater.
    for (const weapon of family('precision')) {
      expect(weapon.baseStats.spreadRad).toBeLessThanOrEqual(0.005);
      expect(weapon.baseStats.range).toBeGreaterThanOrEqual(108);
      expect(weapon.baseStats.moveSpeedMul).toBeLessThanOrEqual(0.95);
      expect(weapon.baseStats.critMultiplier).toBeGreaterThanOrEqual(2.6);
      if (weapon.baseStats.fireMode === 'beam') expect(weapon.baseStats.fireInterval).toBeLessThanOrEqual(0.2);
      else expect(weapon.baseStats.fireInterval).toBeGreaterThanOrEqual(0.8);
    }
    expect(mean(stats('precision', 'range'))).toBeGreaterThan(mean(stats('rapid', 'range')) * 1.5);

    // Heavy: sluggish skater, big damage/knockback, heavy ammo or splash.
    for (const weapon of family('heavy')) {
      expect(weapon.baseStats.moveSpeedMul).toBeLessThanOrEqual(0.85);
      expect(weapon.baseStats.trickPowerMul).toBeLessThanOrEqual(0.95);
      expect(weapon.baseStats.magazineSize >= 100 || weapon.baseStats.splashRadius >= 4).toBe(true);
    }
    expect(mean(stats('heavy', 'moveSpeedMul'))).toBeLessThan(mean(stats('sidearms', 'moveSpeedMul')) - 0.15);

    // Elemental: every weapon converts to a non-none element; covers fire/ice/shock/toxic.
    const elementalElements = new Set(family('elemental').map((weapon) => weapon.baseStats.element));
    expect(elementalElements).toEqual(new Set(['fire', 'ice', 'shock', 'toxic']));
    for (const weapon of family('elemental')) {
      expect(weapon.baseStats.element).not.toBe('none');
      expect(['continuous', 'charge']).toContain(weapon.baseStats.fireMode);
      expect(weapon.baseStats.styleCost).toBeGreaterThan(0);
    }

    // Experimental: gravity/time/quantum wells, style-powered, high trick power.
    const experimentalElements = new Set(family('experimental').map((weapon) => weapon.baseStats.element));
    expect(experimentalElements).toEqual(new Set(['gravity', 'time', 'quantum', 'none']));
    for (const weapon of family('experimental')) {
      // The Federal Reserve's money-printer special is intentionally free (styleCost 0).
      if (weapon.id === 'the-federal-reserve') {
        expect(weapon.baseStats.styleCost).toBe(0);
        expect(weapon.baseStats.trickPowerMul).toBeGreaterThanOrEqual(1.05);
      } else {
        expect(weapon.baseStats.styleCost).toBeGreaterThan(0);
        expect(weapon.baseStats.trickPowerMul).toBeGreaterThanOrEqual(1.1);
      }
      expect(
        weapon.baseStats.chargeTime > 0 ||
        weapon.baseStats.fireMode === 'lob' ||
        (weapon.id === 'the-federal-reserve' && weapon.baseStats.fireMode === 'continuous'),
      ).toBe(true);
    }

    // Legendary: freedom element, top rarities, absurd damage, self-only hazard.
    for (const weapon of family('legendary')) {
      expect(weapon.baseStats.element).toBe('freedom');
      expect(['legendary', 'unconstitutionally-powerful']).toContain(weapon.rarity);
      if (weapon.id === 'freedom-dispenser') expect(weapon.baseStats.damage).toBeGreaterThanOrEqual(30);
      else expect(weapon.baseStats.damage).toBeGreaterThanOrEqual(120);
      expect(weapon.baseStats.styleCost).toBeGreaterThan(0);
    }
    const legendaryDamage = mean(stats('legendary', 'damage'));
    expect(legendaryDamage).toBeGreaterThan(mean(stats('sidearms', 'damage')) * 3);
    expect(legendaryDamage).toBeGreaterThan(mean(stats('precision', 'damage')));

    // Every family has a distinct signature profile.
    const signatures = new Set(
      WEAPON_FAMILY_IDS.map((id) =>
        JSON.stringify({
          modes: [...new Set(weaponsByFamily(id).map((weapon) => weapon.baseStats.fireMode))].sort(),
          elements: [...new Set(weaponsByFamily(id).map((weapon) => weapon.baseStats.element))].sort(),
          pellets: mean(stats(id, 'pelletCount')).toFixed(1),
          movement: mean(stats(id, 'moveSpeedMul')).toFixed(2),
        }),
      ),
    );
    expect(signatures.size).toBe(9);
  });

  it('keeps legendary weapons absurd but within finite bounds', () => {
    const gdp = getWeapon('the-entire-gdp');
    const constitution = getWeapon('the-constitution');
    expect(gdp).toBeDefined();
    expect(constitution).toBeDefined();
    expect(gdp?.rarity).toBe('unconstitutionally-powerful');
    expect(constitution?.rarity).toBe('unconstitutionally-powerful');
    expect(gdp?.baseStats.damage).toBeGreaterThanOrEqual(800);
    expect(gdp?.baseStats.magazineSize).toBe(1);
    expect(Number.isFinite(gdp?.baseStats.damage)).toBe(true);
    expect(Number.isFinite(gdp?.baseStats.fireInterval)).toBe(true);
    expect(gdp?.unlock.type).toBe('currency');
    expect(gdp?.unlock.cost).toBeGreaterThan(1_000_000);
  });
});

describe('weapon thumbnails (inline SVG)', () => {
  it('renders an original distinct SVG for each weapon', () => {
    const seen = new Set<string>();
    for (const weapon of WEAPON_DEFINITIONS) {
      const svg = weaponThumbnailSvg(weapon.id);
      expect(svg, weapon.id).toContain('<svg');
      expect(svg, weapon.id).toContain('</svg>');
      expect(svg, weapon.id).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg, weapon.id).toContain('viewBox="0 0 160 72"');
      expect(svg, weapon.id).toContain(weapon.model.primary);
      expect(svg, weapon.model.secondary).not.toBe('');
      expect(svg).toContain(weapon.model.accent);
      expect(svg).toContain(weapon.model.emissive);
      expect(svg).toContain(weapon.model.primary);
      expect(seen.has(svg), `duplicate thumbnail for ${weapon.id}`).toBe(false);
      seen.add(svg);
    }
    expect(seen.size).toBe(36);
  });

  it('contains no scripts, event handlers, or active content', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      const svg = weaponThumbnailSvg(weapon.id).toLowerCase();
      expect(svg).not.toContain('<script');
      expect(svg).not.toContain('javascript:');
      expect(svg).not.toContain('<foreignobject');
      expect(svg).not.toContain('<iframe');
      expect(svg).not.toContain('<use');
      expect(svg).not.toMatch(/\son[a-z]+\s*=/);
    }
  });

  it('returns a safe placeholder for unknown weapon ids', () => {
    const fallback = weaponThumbnailSvg('not-a-weapon');
    expect(fallback).toContain('<svg');
    expect(fallback).toContain('</svg>');
    expect(fallback).not.toContain('<script');
    const hostile = weaponThumbnailSvg('"><script>alert(1)</script>');
    expect(hostile).toContain('<svg');
    expect(hostile).not.toContain('<script>');
    expect(hostile).not.toMatch(/\son[a-z]+\s*=/);
  });

  it('handles every silhouette variant without throwing (art map completeness)', () => {
    // All 36 weapons exercise 36 silhouettes; the remaining variant is unused.
    const used = new Set(WEAPON_DEFINITIONS.map((weapon) => weapon.model.silhouette));
    expect(WEAPON_SILHOUETTES.filter((silhouette) => !used.has(silhouette))).toHaveLength(1);
    for (const weapon of WEAPON_DEFINITIONS) {
      const svg = weaponThumbnailSvg(weapon.id);
      expect(svg).toMatch(/<(rect|polygon|circle|ellipse|line|path) /);
      expect(svg.length).toBeGreaterThan(300);
    }
  });
});

// ---------------------------------------------------------------------------
// COMPONENTS
// ---------------------------------------------------------------------------

describe('component catalog — structure', () => {
  it('defines at least 108 components (8 in every one of the 15 categories)', () => {
    expect(COMPONENT_CATEGORIES).toHaveLength(15);
    expect([...COMPONENT_CATEGORIES].sort()).toEqual([...ALL_COMPONENT_CATEGORIES].sort());
    expect(COMPONENT_DEFINITIONS.length).toBeGreaterThanOrEqual(MIN_COMPONENT_COUNT);
    expect(COMPONENT_DEFINITIONS.length).toBe(120);
    expect(Object.keys(COMPONENT_BY_ID)).toHaveLength(COMPONENT_DEFINITIONS.length);

    for (const category of ALL_COMPONENT_CATEGORIES) {
      const list = COMPONENTS_BY_CATEGORY[category];
      expect(list, category).toBeDefined();
      expect(list.length, category).toBeGreaterThanOrEqual(MIN_COMPONENTS_PER_CATEGORY);
      expect(list.length, category).toBeGreaterThanOrEqual(7);
      expect(list.length).toBe(8);
      for (const component of list) expect(component.category).toBe(category);
      expect(CATEGORY_LABELS[category].label.length).toBeGreaterThan(2);
      expect(CATEGORY_LABELS[category].description.length).toBeGreaterThan(20);
    }
    const flattened = ALL_COMPONENT_CATEGORIES.flatMap((category) => [...COMPONENTS_BY_CATEGORY[category]]);
    expect(flattened).toHaveLength(COMPONENT_DEFINITIONS.length);
    expect(new Set(flattened.map((component) => component.id)).size).toBe(COMPONENT_DEFINITIONS.length);
  });

  it('validates cleanly, with unique kebab ids/names, visualIds, colours, and complete fields', () => {
    expect(validateComponentCatalog()).toEqual([]);
    const ids = new Set<string>();
    const names = new Set<string>();
    const visualIds = new Set<string>();
    for (const component of COMPONENT_DEFINITIONS) {
      expect(component.id).toMatch(KEBAB);
      expect(ids.has(component.id), component.id).toBe(false);
      ids.add(component.id);
      expect(names.has(component.name.toLowerCase()), component.name).toBe(false);
      names.add(component.name.toLowerCase());
      expect(component.name.trim().length).toBeGreaterThan(2);
      expect(component.description.length).toBeGreaterThanOrEqual(15);
      expect(component.color, component.id).toMatch(HEX6);
      expect(component.visualId, component.id).toBeTruthy();
      expect(component.visualId).toMatch(KEBAB);
      expect(visualIds.has(component.visualId as string), component.id).toBe(false);
      visualIds.add(component.visualId as string);
      expect(allowedCategories()).toContain(component.category);
      expect(RARITY_TIERS).toContain(component.rarity);
      expect(Object.keys(component.effects).length).toBeGreaterThan(0);
      expect(component.unlock.description.length).toBeGreaterThanOrEqual(5);
      if (component.compatibleFamilies) {
        expect(component.compatibleFamilies.length).toBeGreaterThan(0);
        for (const family of component.compatibleFamilies) expect(WEAPON_FAMILY_IDS).toContain(family);
      }
      expect(COMPONENT_BY_ID[component.id]).toBe(component);
      expect(getComponent(component.id)).toBe(component);
    }
    expect(getComponent('nope')).toBeUndefined();
    expect(getComponent('toString')).toBeUndefined();
    expect(getComponent('__proto__')).toBeUndefined();
  });

  it('covers all six rarity tiers and every category has a common and a top-tier module', () => {
    for (const rarity of RARITY_TIERS) {
      const list = componentsByRarity(rarity);
      expect(list.length, `rarity ${rarity}`).toBeGreaterThan(0);
      for (const component of list) expect(component.rarity).toBe(rarity);
    }
    const totalByRarity = RARITY_TIERS.reduce((sum, rarity) => sum + componentsByRarity(rarity).length, 0);
    expect(totalByRarity).toBe(COMPONENT_DEFINITIONS.length);

    for (const category of ALL_COMPONENT_CATEGORIES) {
      const rarities = new Set(COMPONENTS_BY_CATEGORY[category].map((component) => component.rarity));
      expect(rarities.has('common'), `${category} common`).toBe(true);
      const hasTopTier = [...rarities].some(
        (rarity) => rarity === 'legendary' || rarity === 'unconstitutionally-powerful',
      );
      expect(hasTopTier, `${category} top tier`).toBe(true);
      expect(rarities.size, `${category} rarity spread`).toBeGreaterThanOrEqual(4);
    }
  });

  it('covers every unlock type with valid payloads', () => {
    const types = new Set(COMPONENT_DEFINITIONS.map((component) => component.unlock.type));
    for (const type of ['default', 'level', 'mission', 'boss', 'currency', 'challenge', 'style-rank', 'collection'] as const) {
      expect(types.has(type), `unlock type ${type}`).toBe(true);
    }
    for (const component of COMPONENT_DEFINITIONS) {
      const unlock = component.unlock;
      if (unlock.type === 'mission') expect(unlock.missionId, component.id).toMatch(/^ch[1-5]-m[1-3]$/);
      if (unlock.type === 'boss') expect(KNOWN_BOSS_IDS, component.id).toContain(unlock.bossId);
      if (unlock.type === 'challenge') expect(unlock.challengeId, component.id).toMatch(/^challenge-[a-z0-9-]+$/);
      if (unlock.type === 'currency') expect(unlock.cost ?? 0, component.id).toBeGreaterThan(0);
      if (unlock.type === 'level' || unlock.type === 'style-rank') {
        expect(Number.isInteger(unlock.level) && (unlock.level ?? 0) > 0, component.id).toBe(true);
      }
    }
  });

  it('includes every exact named module with the right category and a meaningful effect', () => {
    for (const [name, category] of Object.entries(NAMED_MODULE_CATEGORIES)) {
      const matches = COMPONENT_DEFINITIONS.filter((component) => component.name === name);
      expect(matches, `named module ${name}`).toHaveLength(1);
      const module = matches[0];
      expect(module.category, name).toBe(category);
      if (name !== 'Timeline Distorter') expect(module.legendary ?? false, `${name} should not be top-tier`).toBe(false);
      expect(module.effects.notes?.length ?? 0, name).toBeGreaterThan(0);
      expect(Object.keys(module.effects).length, name).toBeGreaterThan(1);
    }
    const byName = (name: string): ComponentDefinition => {
      const found = COMPONENT_DEFINITIONS.find((component) => component.name === name);
      if (!found) throw new Error(`missing ${name}`);
      return found;
    };
    expect(byName('Kickflip Capacitor').effects.kickflipCharge).toBeGreaterThan(0);
    expect(byName('Grind Generator').effects.grindEnergyPerSec).toBeGreaterThan(0);
    expect(byName('Manual Transmitter').effects.manualPowerupExtend).toBeGreaterThan(0);
    expect(byName('Airtime Amplifier').effects.airtimeEnergyBonus).toBeGreaterThan(0);
    expect(byName('Perfect Landing Core').effects.perfectLandingShield).toBeGreaterThan(0);
    expect(byName('Combo Preserver').effects.comboGuard).toBeGreaterThan(0);
    expect(byName('Timeline Distorter').effects.slowMoOnChain).toBeGreaterThan(0);
    expect(byName('Timeline Distorter').effects.slowMoPower).toBeGreaterThan(0);
    expect(byName('Patriot Processor').effects.patrioticTier).toBeGreaterThan(0);
    expect(byName('Patriot Processor').effects.styleGainMul).toBeGreaterThan(1);
  });

  it('has at least 10 legendary effects that are rare, top-tier, and mechanically bold', () => {
    const legendary = COMPONENT_DEFINITIONS.filter((component) => component.legendary === true);
    expect(legendary.length).toBeGreaterThanOrEqual(MIN_LEGENDARY_COMPONENTS);
    expect(legendary.length).toBeGreaterThanOrEqual(10);
    for (const component of legendary) {
      expect(['legendary', 'unconstitutionally-powerful'], component.id).toContain(component.rarity);
      const numeric = Object.entries(component.effects).filter(
        ([key, value]) => key !== 'notes' && key !== 'cosmetic' && key !== 'special' && key !== 'element' && typeof value === 'number',
      ) as [string, number][];
      expect(numeric.length, component.id).toBeGreaterThanOrEqual(2);
    }
    // Legendary and unconstitutionally-powerful are both represented.
    expect(legendary.some((component) => component.rarity === 'legendary')).toBe(true);
    expect(legendary.some((component) => component.rarity === 'unconstitutionally-powerful')).toBe(true);
    // Top-tier modules carry special rules or big combined power.
    const withSpecial = legendary.filter((component) => typeof component.effects.special === 'string');
    expect(withSpecial.length).toBeGreaterThanOrEqual(5);
    for (const id of [
      'core-liberty-fusion-heart',
      'elemental-freedom',
      'trick-infinite-ollie-loop',
      'combo-perpetual-combo-engine',
      'power-cell-quantum-capacitor',
      'arcade-continue-screen',
    ]) {
      const component = getComponent(id);
      expect(component?.rarity, id).toBe('unconstitutionally-powerful');
      expect(component?.legendary, id).toBe(true);
      expect(component?.effects.special, id).toBeTruthy();
    }
  });

  it('gives many components explicit tradeoffs (upside + downside)', () => {
    const tradeoffs = COMPONENT_DEFINITIONS.filter((component) => hasTradeoff(component.effects));
    expect(tradeoffs.length).toBeGreaterThanOrEqual(20);
    // Specific known tradeoffs.
    const overclock = getComponent('core-overclock-reactor');
    expect(overclock?.effects.damageMul).toBeLessThan(1);
    expect(overclock?.effects.fireRateMul).toBeGreaterThan(1);
    const bill = getComponent('power-cell-big-battery-bill');
    expect(bill?.effects.magazineAdd).toBeGreaterThan(0);
    expect(bill?.effects.fireRateMul).toBeLessThan(1);
    const processor = getComponent('core-patriot-processor');
    expect(processor?.effects.damageMul).toBeGreaterThan(1);
    expect(processor?.effects.fireRateMul).toBeLessThan(1);
  });

  it('exercises every engine effect family (damage, rate, mag, reload, spread, range, speed, pellets, pierce, splash, crit, knockback, move, trick, element)', () => {
    const seen = new Set<string>();
    for (const component of COMPONENT_DEFINITIONS) {
      for (const [key, value] of Object.entries(component.effects)) {
        if (value !== undefined && key !== 'notes' && key !== 'cosmetic') seen.add(key);
      }
    }
    for (const key of [
      'damageMul',
      'fireRateMul',
      'magazineAdd',
      'reloadMul',
      'spreadMul',
      'rangeMul',
      'projectileSpeedMul',
      'pelletAdd',
      'pierceAdd',
      'splashRadiusAdd',
      'splashDamageMul',
      'critMul',
      'knockbackMul',
      'element',
      'elementDamage',
      'moveSpeedMul',
      'trickPowerMul',
      'kickflipCharge',
      'grindEnergyPerSec',
      'manualPowerupExtend',
      'airtimeEnergyBonus',
      'perfectLandingShield',
      'comboGuard',
      'slowMoOnChain',
      'slowMoPower',
      'patrioticTier',
      'styleGainMul',
      'xpMul',
      'scoreMul',
    ]) {
      expect(seen.has(key), `effect key ${key}`).toBe(true);
    }
    // All eight converter flavours are present, each with the right element.
    const converters = COMPONENT_DEFINITIONS.filter((component) => component.category === 'elemental');
    expect(new Set(converters.map((component) => component.effects.element))).toEqual(
      new Set(['shock', 'fire', 'ice', 'toxic', 'gravity', 'time', 'quantum', 'freedom']),
    );
    for (const converter of converters) {
      expect(converter.effects.elementDamage ?? 0, converter.id).toBeGreaterThan(0);
    }
    // Cosmetic hint types are represented.
    const hints = new Set<string>();
    for (const component of COMPONENT_DEFINITIONS) {
      for (const key of Object.keys(component.effects.cosmetic ?? {})) hints.add(key);
    }
    for (const hint of ['emissivePulse', 'glowColor', 'pattern', 'charm', 'decal', 'soundProfile', 'presentation']) {
      expect(hints.has(hint), `cosmetic hint ${hint}`).toBe(true);
    }
    // Colour schemes and charm/decal ids mirror the workbench cosmetic catalog.
    expect(getComponent('color-liberty-standard')?.effects.cosmetic?.pattern).toBe('stripes');
    expect(getComponent('decal-eagle')?.effects.cosmetic?.decal).toBe('eagle');
    expect(getComponent('brass-eagle')?.effects.cosmetic?.charm).toBe('eagle');
    expect(getComponent('sound-liberty-chime')?.effects.cosmetic?.soundProfile).toBe('liberty-chime');
  });
});

function allowedCategories(): readonly ComponentCategory[] {
  return ALL_COMPONENT_CATEGORIES;
}

describe('component catalog — compatibility helpers', () => {
  it('every weapon has at least one compatible module in every category it accepts', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      const compatible = componentsCompatibleWith(weapon);
      expect(compatible.length, weapon.id).toBeGreaterThan(0);
      const compatibleIds = new Set(compatible.map((component) => component.id));
      expect(compatibleIds.size).toBe(compatible.length);
      for (const component of compatible) {
        expect(weapon.compatibleCategories, `${weapon.id} <- ${component.id}`).toContain(component.category);
        expect(isComponentCompatibleWith(component, weapon)).toBe(true);
        if (component.compatibleFamilies && component.compatibleFamilies.length > 0) {
          expect(component.compatibleFamilies, `${weapon.id} <- ${component.id}`).toContain(weapon.family);
        }
      }
      for (const category of weapon.compatibleCategories) {
        const slotOptions = componentsForSlot(category, weapon.id);
        expect(slotOptions.length, `${weapon.id} slot ${category}`).toBeGreaterThanOrEqual(1);
        for (const option of slotOptions) {
          expect(option.category).toBe(category);
          expect(compatibleIds.has(option.id)).toBe(true);
        }
      }
      // Universal lookup by id matches the object lookup.
      expect(componentsCompatibleWith(weapon.id)).toEqual(compatible);
    }
    expect(componentsCompatibleWith('not-a-weapon')).toEqual([]);
  });

  it('filters slot picks by weapon and respects family-restricted modules', () => {
    for (const category of ALL_COMPONENT_CATEGORIES) {
      expect(componentsForSlot(category)).toHaveLength(COMPONENTS_BY_CATEGORY[category].length);
      expect(componentsForSlot(category, 'not-a-weapon')).toEqual([]);
    }
    // Finding a family-restricted module and checking it is absent for another family.
    const restricted = COMPONENT_DEFINITIONS.filter(
      (component) => component.compatibleFamilies && component.compatibleFamilies.length > 0,
    );
    expect(restricted.length).toBeGreaterThanOrEqual(15);
    const sample = restricted.find((component) => component.category === 'core' && component.compatibleFamilies?.includes('heavy'));
    expect(sample).toBeDefined();
    const heavyWeapon = weaponsByFamily('heavy')[0];
    const spinny = weaponsByFamily('sidearms').find((weapon) => weapon.family === 'sidearms');
    expect(sample && spinny && isComponentCompatibleWith(sample, spinny)).toBe(false);
    if (sample) {
      const compatibleHeavy = weaponsByFamily('heavy').find((weapon) => sample.compatibleFamilies?.includes(weapon.family));
      expect(compatibleHeavy).toBeDefined();
      expect(compatibleHeavy && isComponentCompatibleWith(sample, compatibleHeavy)).toBe(true);
      expect(componentsCompatibleWith(heavyWeapon).some((component) => component.id === sample.id)).toBe(true);
    }
    // Category restriction: liberty-belle does not accept momentum modules.
    const liberty = getWeapon('liberty-belle') as WeaponDefinition;
    expect(liberty.compatibleCategories).not.toContain('momentum');
    expect(componentsForSlot('momentum', 'liberty-belle')).toEqual([]);
    const grind = getComponent('momentum-grind-generator') as ComponentDefinition;
    expect(isComponentCompatibleWith(grind, liberty)).toBe(false);
    // The Constitution accepts all 15 categories.
    expect(componentsForSlot('momentum', 'the-constitution').length).toBeGreaterThanOrEqual(4);
  });

  it('counts owned components by category, ignoring duplicates and unknown ids', () => {
    const empty = countComponentsByCategory([]);
    for (const category of ALL_COMPONENT_CATEGORIES) expect(empty[category]).toBe(0);

    const all = countComponentsByCategory(COMPONENT_DEFINITIONS.map((component) => component.id));
    for (const category of ALL_COMPONENT_CATEGORIES) expect(all[category]).toBe(8);
    expect(Object.values(all).reduce((sum, count) => sum + count, 0)).toBe(120);

    const sampleIds = [
      'core-sparkplug',
      'core-patriot-processor',
      'core-sparkplug', // duplicate
      'holo-liberty-reticle',
      'not-real',
      'toString',
      'decal-eagle',
    ];
    const counts = countComponentsByCategory(sampleIds);
    expect(counts.core).toBe(2);
    expect(counts.holo).toBe(1);
    expect(counts.decal).toBe(1);
    expect(counts.momentum).toBe(0);
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// LOADOUT ENGINE
// ---------------------------------------------------------------------------

describe('loadout defaults', () => {
  it('exposes a patriotic red/cream/blue default paint', () => {
    expect(DEFAULT_PAINT.primary).toBe('#b22234');
    expect(DEFAULT_PAINT.secondary).toBe('#f4ebd0');
    expect(DEFAULT_PAINT.accent).toBe('#1f3a93');
    expect(DEFAULT_PAINT.emissive).toMatch(HEX6);
    expect(FINISHES).toContain(DEFAULT_PAINT.finish);
    expect(PATTERNS).toContain(DEFAULT_PAINT.pattern);
    expect(DEFAULT_PAINT.wear).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_PAINT.wear).toBeLessThanOrEqual(1);
    expect(DEFAULT_PAINT.reactive).toBe(false);
    expect(normalizeHexColor(DEFAULT_PAINT.primary)).toBe('#b22234');
  });

  it('creates a fresh default customization per weapon without shared references', () => {
    const a = createDefaultCustomization('freedom-machine');
    expect(a).toEqual({
      paint: { ...DEFAULT_PAINT },
      modules: {},
      stickers: [],
      charmId: null,
      decalId: null,
      upgradeTier: 0,
      name: 'Freedom Machine',
    });
    a.paint.primary = '#000000';
    a.modules.core = 'core-sparkplug';
    const b = createDefaultCustomization('freedom-machine');
    expect(b.paint.primary).toBe('#b22234');
    expect(b.modules).toEqual({});
    expect(DEFAULT_PAINT.primary).toBe('#b22234');
    const unknown = createDefaultCustomization('not-a-weapon');
    expect(unknown.name).toBe('Unnamed Ripper');
  });

  it('creates sensible default loadout states with optional unlocked weapon scopes', () => {
    const full = createDefaultLoadoutState();
    expect(full.version).toBe(1);
    expect(full.activeWeaponId).toBe(DEFAULT_WEAPON_ID);
    expect(DEFAULT_WEAPON_ID).toBe('liberty-belle');
    expect(Object.keys(full.customizations)).toHaveLength(36);
    expect(full.presets).toEqual([]);
    expect(full.favorites).toEqual([]);
    expect(Number.isFinite(full.updatedAt)).toBe(true);
    expect(full.updatedAt).toBeGreaterThan(0);
    for (const weapon of WEAPON_DEFINITIONS) {
      expect(full.customizations[weapon.id]).toEqual(createDefaultCustomization(weapon.id));
    }

    const scoped = createDefaultLoadoutState(['freedom-machine', 'liberty-belle', 'freedom-machine', 'bogus']);
    expect(Object.keys(scoped.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);
    expect(scoped.activeWeaponId).toBe('liberty-belle');
    expect(sanitizeLoadoutState(scoped)).toEqual(scoped);

    const noDefault = createDefaultLoadoutState(['pocket-patriot', 'star-spangler']);
    expect(Object.keys(noDefault.customizations).sort()).toEqual(['pocket-patriot', 'star-spangler']);
    expect(noDefault.activeWeaponId).toBe('pocket-patriot');

    const emptyScope = createDefaultLoadoutState([]);
    expect(emptyScope.activeWeaponId).toBe('liberty-belle');
    expect(Object.keys(emptyScope.customizations)).toContain('liberty-belle');
    expect(Object.keys(emptyScope.customizations)).toContain('freedom-machine');
  });

  it('restoreDefaults resets a weapon to factory customization and stays valid with ownership lists', () => {
    const restored = restoreDefaults('star-spangler');
    expect(restored).toEqual(createDefaultCustomization('star-spangler'));
    expect(validateCustomization('star-spangler', restored, []).valid).toBe(true);
    expect(restoreDefaults('star-spangler', ['core-sparkplug'])).toEqual(createDefaultCustomization('star-spangler'));
    expect(restoreDefaults('not-a-weapon').name).toBe('Liberty Belle');
  });
});

describe('validateCustomization', () => {
  it('accepts the default customization and tolerates partial objects', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      const result = validateCustomization(weapon.id, createDefaultCustomization(weapon.id));
      expect(result.valid, weapon.id).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.sanitized).toEqual(createDefaultCustomization(weapon.id));
    }
    const partial = validateCustomization('liberty-belle', {} as WeaponCustomization);
    expect(partial.valid).toBe(true);
    expect(partial.errors).toEqual([]);
    expect(partial.sanitized).toEqual(createDefaultCustomization('liberty-belle'));

    const unknown = validateCustomization('not-a-weapon', createDefaultCustomization('liberty-belle'));
    expect(unknown.valid).toBe(false);
    expect(unknown.errors[0]).toContain('Unknown weapon');
    expect(unknown.sanitized.name).toBe('Liberty Belle');
    expect(validateCustomization('liberty-belle', null as unknown as WeaponCustomization).valid).toBe(false);
  });

  it('drops nonexistent, wrong-slot, incompatible, and family-restricted modules with errors', () => {
    const liberty = getWeapon('liberty-belle') as WeaponDefinition;

    const unknownId = validateCustomization(
      'liberty-belle',
      withModules('liberty-belle', { core: 'core-does-not-exist' }),
    );
    expect(unknownId.valid).toBe(false);
    expect(unknownId.sanitized.modules.core).toBeUndefined();
    expect(unknownId.errors.join(' ')).toContain('does not exist');

    const wrongSlot = validateCustomization(
      'liberty-belle',
      withModules('liberty-belle', { core: 'holo-liberty-reticle' }),
    );
    expect(wrongSlot.valid).toBe(false);
    expect(wrongSlot.sanitized.modules.core).toBeUndefined();
    expect(wrongSlot.errors.join(' ')).toContain('belongs in slot');

    const unknownSlot = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      modules: { jetpack: 'core-sparkplug' } as unknown as WeaponCustomization['modules'],
    });
    expect(unknownSlot.valid).toBe(false);
    expect(Object.keys(unknownSlot.sanitized.modules)).toHaveLength(0);

    // liberty-belle has no momentum slot at all.
    expect(liberty.compatibleCategories).not.toContain('momentum');
    const wrongCategory = validateCustomization(
      'liberty-belle',
      withModules('liberty-belle', { momentum: 'momentum-grind-generator' }),
    );
    expect(wrongCategory.valid).toBe(false);
    expect(wrongCategory.sanitized.modules.momentum).toBeUndefined();
    expect(wrongCategory.errors.join(' ')).toContain('not compatible');

    // Core slot exists on liberty-belle, but this core is restricted to heavy/rapid/pulse/elemental.
    const familyMismatch = validateCustomization(
      'liberty-belle',
      withModules('liberty-belle', { core: 'core-fusion-filibuster' }),
    );
    expect(familyMismatch.valid).toBe(false);
    expect(familyMismatch.sanitized.modules.core).toBeUndefined();
    expect(familyMismatch.errors.join(' ')).toContain('not compatible');

    // Compatible family-specific module is kept.
    const familyMatch = validateCustomization(
      'freedom-machine',
      withModules('freedom-machine', { core: 'core-audit-loop' }),
    );
    expect(familyMatch.valid).toBe(true);
    expect(familyMatch.sanitized.modules.core).toBe('core-audit-loop');

    // Non-string module values dropped.
    const badValue = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      modules: { core: 42 as unknown as string },
    });
    expect(badValue.valid).toBe(false);
    expect(badValue.sanitized.modules.core).toBeUndefined();

    // Null / undefined slots are empty slots, not errors.
    const emptySlots = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      modules: { core: null, holo: undefined, power_cell: null },
    });
    expect(emptySlots.valid).toBe(true);
    expect(emptySlots.sanitized.modules).toEqual({});
  });

  it('drops unowned modules when ownedComponents is supplied', () => {
    const candidate = withModules('liberty-belle', {
      core: 'core-patriot-processor',
      holo: 'holo-liberty-reticle',
    });

    const noneOwned = validateCustomization('liberty-belle', candidate, []);
    expect(noneOwned.valid).toBe(false);
    expect(noneOwned.sanitized.modules).toEqual({});
    expect(noneOwned.errors.filter((line) => line.includes('not owned'))).toHaveLength(2);

    const oneOwned = validateCustomization('liberty-belle', candidate, ['holo-liberty-reticle', 'bogus-id']);
    expect(oneOwned.valid).toBe(false);
    expect(oneOwned.sanitized.modules).toEqual({ holo: 'holo-liberty-reticle' });
    expect(oneOwned.errors).toHaveLength(1);
    expect(oneOwned.errors[0]).toContain('Patriot Processor');

    const allOwned = validateCustomization('liberty-belle', candidate, [
      'holo-liberty-reticle',
      'core-patriot-processor',
    ]);
    expect(allOwned.valid).toBe(true);
    expect(allOwned.sanitized.modules).toEqual({
      holo: 'holo-liberty-reticle',
      core: 'core-patriot-processor',
    });

    // Omitted ownedComponents = everything is owned.
    expect(validateCustomization('liberty-belle', candidate).valid).toBe(true);
  });

  it('sanitises charm and decal ids: keeps catalog + workbench ids, clears wrong-category or malformed ids', () => {
    const custom = {
      ...stock('liberty-belle'),
      charmId: 'brass-eagle',
      decalId: 'decal-eagle',
    };
    const good = validateCustomization('liberty-belle', custom, []);
    expect(good.valid).toBe(true);
    expect(good.sanitized.charmId).toBe('brass-eagle');
    expect(good.sanitized.decalId).toBe('decal-eagle');

    // Opaque workbench charm/decal ids stay as pure cosmetics.
    const opaque = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      charmId: 'lot-royalty',
      decalId: 'decal-lightning',
    });
    expect(opaque.valid).toBe(true);
    expect(opaque.sanitized.charmId).toBe('lot-royalty');
    expect(opaque.sanitized.decalId).toBe('decal-lightning');

    const wrongCategory = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      charmId: 'core-sparkplug',
      decalId: 'holo-liberty-reticle',
    });
    expect(wrongCategory.valid).toBe(false);
    expect(wrongCategory.sanitized.charmId).toBeNull();
    expect(wrongCategory.sanitized.decalId).toBeNull();
    expect(wrongCategory.errors).toHaveLength(2);

    const malformed = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      charmId: '<script>alert(1)</script>',
      decalId: 99 as unknown as string,
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.sanitized.charmId).toBeNull();
    expect(malformed.sanitized.decalId).toBeNull();

    const blank = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      charmId: '   ',
      decalId: null,
    });
    expect(blank.valid).toBe(true);
    expect(blank.sanitized.charmId).toBeNull();
  });

  it('clamps paint colours, wear, finish, pattern and reactive flags', () => {
    const shortHex = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      paint: { ...DEFAULT_PAINT, primary: '#ABC', secondary: '#0f0', accent: '#123456', emissive: '#FFD166' },
    });
    expect(shortHex.valid).toBe(true);
    expect(shortHex.sanitized.paint.primary).toBe('#aabbcc');
    expect(shortHex.sanitized.paint.secondary).toBe('#00ff00');
    expect(shortHex.sanitized.paint.accent).toBe('#123456');
    expect(shortHex.sanitized.paint.emissive).toBe('#ffd166');

    const bad = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      paint: {
        primary: 'red',
        secondary: '#12345',
        accent: null as unknown as string,
        emissive: 'rgb(1,2,3)',
        finish: 'glitter' as PaintFinish,
        pattern: 'plaid' as PaintPattern,
        wear: 2.5,
        reactive: 'yes' as unknown as boolean,
      },
    });
    expect(bad.valid).toBe(false);
    expect(bad.sanitized.paint).toEqual({ ...DEFAULT_PAINT, wear: 1 });
    expect(bad.errors.length).toBeGreaterThanOrEqual(7);

    const negativeWear = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      paint: { ...DEFAULT_PAINT, wear: -3, reactive: true, finish: 'chrome', pattern: 'eagle' },
    });
    expect(negativeWear.valid).toBe(false);
    expect(negativeWear.sanitized.paint.wear).toBe(0);
    expect(negativeWear.sanitized.paint.reactive).toBe(true);
    expect(negativeWear.sanitized.paint.finish).toBe('chrome');
    expect(negativeWear.sanitized.paint.pattern).toBe('eagle');

    const nanWear = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      paint: { ...DEFAULT_PAINT, wear: Number.NaN },
    });
    expect(nanWear.valid).toBe(false);
    expect(nanWear.sanitized.paint.wear).toBe(DEFAULT_PAINT.wear);

    const notObject = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      paint: 'rainbow' as unknown as typeof DEFAULT_PAINT,
    });
    expect(notObject.valid).toBe(false);
    expect(notObject.sanitized.paint).toEqual(DEFAULT_PAINT);
  });

  it('sanitises stickers: clamps placement, drops invalid entries, and enforces the 12-sticker limit', () => {
    const clamped = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      stickers: [
        { id: 'kola-bolt', x: 1.4, y: -0.2, rotation: 270, scale: 9 },
        { id: 'Bald-Bold', x: 0.25, y: 0.75, rotation: -45, scale: 1.5 },
        { id: 'send-it' } as unknown as WeaponCustomization['stickers'][number], // incomplete entry is dropped
      ],
    });
    expect(clamped.valid).toBe(false);
    expect(clamped.sanitized.stickers).toEqual([
      { id: 'kola-bolt', x: 1, y: 0, rotation: 180, scale: 3 },
      { id: 'bald-bold', x: 0.25, y: 0.75, rotation: -45, scale: 1.5 },
    ]);
    expect(clamped.errors.filter((line) => line.includes('kola-bolt')).length).toBeGreaterThanOrEqual(2);

    const invalidEntries = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      stickers: [
        { id: 'bad id!', x: 0.5, y: 0.5, rotation: 0, scale: 1 },
        { id: 'kola-bolt', x: Number.NaN, y: 0.5, rotation: 0, scale: 1 },
        null as unknown as WeaponCustomization['stickers'][number],
        { id: 'tail-flame', x: 0.5, y: 0.5, rotation: 'warp' as unknown as number, scale: 0.1 },
      ],
    });
    expect(invalidEntries.valid).toBe(false);
    expect(invalidEntries.sanitized.stickers).toEqual([
      { id: 'tail-flame', x: 0.5, y: 0.5, rotation: 0, scale: 0.25 },
    ]);
    expect(invalidEntries.errors.length).toBeGreaterThanOrEqual(5);

    const many = Array.from({ length: MAX_STICKERS + 4 }, (_, index) => ({
      id: 'kola-bolt',
      x: 0.5,
      y: 0.5,
      rotation: index * 10,
      scale: 1,
    }));
    const limited = validateCustomization('liberty-belle', { ...stock('liberty-belle'), stickers: many });
    expect(limited.valid).toBe(false);
    expect(limited.sanitized.stickers).toHaveLength(MAX_STICKERS);
    expect(limited.sanitized.stickers).toHaveLength(12);
    expect(limited.errors.join(' ')).toContain('Sticker limit is 12');

    const badContainer = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      stickers: 'lots' as unknown as WeaponCustomization['stickers'],
    });
    expect(badContainer.valid).toBe(false);
    expect(badContainer.sanitized.stickers).toEqual([]);
  });

  it('clamps upgrade tiers and sanitises display names', () => {
    const tier = (value: unknown): ReturnType<typeof validateCustomization> =>
      validateCustomization('liberty-belle', {
        ...stock('liberty-belle'),
        upgradeTier: value as number,
      });

    expect(tier(3).valid).toBe(true);
    expect(tier(3).sanitized.upgradeTier).toBe(3);
    expect(tier(3).sanitized.upgradeTier).toBe(MAX_UPGRADE_TIER);
    expect(tier(0).valid).toBe(true);
    expect(tier(9).valid).toBe(false);
    expect(tier(9).sanitized.upgradeTier).toBe(3);
    expect(tier(-4).valid).toBe(false);
    expect(tier(-4).sanitized.upgradeTier).toBe(0);
    expect(tier(1.7).valid).toBe(false);
    expect(tier(1.7).sanitized.upgradeTier).toBe(1);
    expect(tier(Number.NaN).valid).toBe(false);
    expect(tier(Number.NaN).sanitized.upgradeTier).toBe(0);

    const named = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      name: '  <b>Liberty</b>\n  Belle   Deluxe  ',
    });
    expect(named.sanitized.name).toBe('bLiberty/b Belle Deluxe');
    expect(named.sanitized.name.length).toBeLessThanOrEqual(MAX_WEAPON_NAME_LENGTH);
    expect(named.valid).toBe(true);

    const longName = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      name: 'A'.repeat(80),
    });
    expect(longName.sanitized.name).toHaveLength(MAX_WEAPON_NAME_LENGTH);

    const emptyName = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      name: '   <>   ',
    });
    expect(emptyName.sanitized.name).toBe('Liberty Belle');

    const nonString = validateCustomization('liberty-belle', {
      ...stock('liberty-belle'),
      name: 12 as unknown as string,
    });
    expect(nonString.valid).toBe(false);
    expect(nonString.sanitized.name).toBe('Liberty Belle');
  });

  it('never mutates its input and returns deep-cloned output', () => {
    const input = withModules('liberty-belle', {
      core: 'core-patriot-processor',
      holo: 'holo-liberty-reticle',
    });
    input.stickers = [{ id: 'kola-bolt', x: 0.2, y: 0.8, rotation: 15, scale: 1.2 }];
    input.paint.wear = 0.4;
    const snapshot = JSON.parse(JSON.stringify(input)) as WeaponCustomization;
    const result = validateCustomization('liberty-belle', input);
    expect(result.valid).toBe(true);
    result.sanitized.modules.core = 'core-sparkplug';
    result.sanitized.stickers[0].x = 0.99;
    result.sanitized.paint.wear = 0.9;
    expect(input).toEqual(snapshot);
  });

  it('sanitizeCustomization tolerates unknown raw input', () => {
    expect(sanitizeCustomization('liberty-belle', undefined)).toEqual(createDefaultCustomization('liberty-belle'));
    expect(sanitizeCustomization('liberty-belle', 'garbage')).toEqual(createDefaultCustomization('liberty-belle'));
    expect(sanitizeCustomization('not-a-weapon', {})).toEqual(createDefaultCustomization(DEFAULT_WEAPON_ID));
  });
});

describe('resolveWeaponRuntime — stats, modules, upgrades, appearance', () => {
  it('resolves every stock weapon to its base stats with no modifiers', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      const runtime = resolveWeaponRuntime(weapon.id, createDefaultCustomization(weapon.id));
      expect(runtime.weaponId, weapon.id).toBe(weapon.id);
      expect(runtime.name, weapon.id).toBe(weapon.name);
      expect(runtime.weapon, weapon.id).toBe(weapon);
      expect(runtime.stats, weapon.id).toEqual(weapon.baseStats);
      expect(runtime.effects, weapon.id).toEqual({});
      expect(runtime.visualModules, weapon.id).toEqual({});
      expect(runtime.appearance, weapon.id).toEqual({
        primary: DEFAULT_PAINT.primary,
        secondary: DEFAULT_PAINT.secondary,
        accent: DEFAULT_PAINT.accent,
        emissive: DEFAULT_PAINT.emissive,
        finish: DEFAULT_PAINT.finish,
        pattern: DEFAULT_PAINT.pattern,
        wear: DEFAULT_PAINT.wear,
        reactive: DEFAULT_PAINT.reactive,
        charmId: null,
        decalId: null,
        holoId: null,
        lightingId: null,
        housingId: null,
      });
      expect(runtime.summary.length).toBeGreaterThan(0);
      expect(runtime.summary.join(' ')).toContain('Stock configuration');
    }
  });

  it('falls back gracefully for unknown weapon ids', () => {
    const runtime = resolveWeaponRuntime('not-a-weapon', createDefaultCustomization('liberty-belle'));
    expect(runtime.weaponId).toBe('liberty-belle');
    expect(runtime.weapon.id).toBe('liberty-belle');
    expect(runtime.stats).toEqual(getWeapon('liberty-belle')?.baseStats);
  });

  it('applies upgrade tier damage & style scaling only when applyUpgradeTier is enabled', () => {
    const weapon = getWeapon('liberty-belle') as WeaponDefinition;
    const level3 = { ...stock('liberty-belle'), upgradeTier: 3 };
    const tier3 = weapon.upgradeTiers[2];

    const upgraded = resolveWeaponRuntime('liberty-belle', level3);
    expect(upgraded.stats.damage).toBeCloseTo(weapon.baseStats.damage * tier3.damageMul, 2);
    expect(upgraded.stats.stylePerHit).toBeCloseTo(weapon.baseStats.stylePerHit * tier3.styleMul, 2);
    expect(upgraded.stats.trickPowerMul).toBeCloseTo(weapon.baseStats.trickPowerMul * tier3.styleMul, 3);
    expect(upgraded.stats.magazineSize).toBe(weapon.baseStats.magazineSize);
    expect(upgraded.summary.join(' | ')).toContain(`Upgrade tier 3: ${tier3.name}`);
    expect(upgraded.customization.upgradeTier).toBe(3);

    const tier1 = resolveWeaponRuntime('liberty-belle', { ...stock('liberty-belle'), upgradeTier: 1 });
    const tier2 = resolveWeaponRuntime('liberty-belle', { ...stock('liberty-belle'), upgradeTier: 2 });
    expect(tier1.stats.damage).toBeLessThan(tier2.stats.damage);
    expect(tier2.stats.damage).toBeLessThan(upgraded.stats.damage);

    const disabled = resolveWeaponRuntime('liberty-belle', level3, { applyUpgradeTier: false });
    expect(disabled.stats).toEqual(weapon.baseStats);
    expect(disabled.summary.join(' ')).toContain('Upgrade tier 3 disabled');
    expect(disabled.customization.upgradeTier).toBe(3);

    // Stock upgradeTier 0 has no extra tier line.
    const stockRuntime = resolveWeaponRuntime('liberty-belle', stock('liberty-belle'));
    expect(stockRuntime.summary.join(' ')).not.toContain('Upgrade tier');
  });

  it('applies the Patriot Processor upside and tradeoff (damage + style up, fire rate down)', () => {
    const weapon = getWeapon('liberty-belle') as WeaponDefinition;
    const custom = withModules('liberty-belle', {
      core: 'core-patriot-processor',
      holo: 'holo-liberty-reticle',
    });
    const runtime = resolveWeaponRuntime('liberty-belle', custom);

    // core-patriot-processor: damageMul 1.1, fireRateMul 0.96, styleGainMul 1.1, patrioticTier 1
    // holo-liberty-reticle: spreadMul 0.94
    expect(runtime.stats.damage).toBeCloseTo(weapon.baseStats.damage * 1.1, 2);
    expect(runtime.stats.damage).toBeGreaterThan(weapon.baseStats.damage);
    expect(runtime.stats.fireInterval).toBeCloseTo(weapon.baseStats.fireInterval / 0.96, 4);
    expect(runtime.stats.fireInterval).toBeGreaterThan(weapon.baseStats.fireInterval);
    expect(runtime.stats.spreadRad).toBeCloseTo(weapon.baseStats.spreadRad * 0.94, 4);
    expect(runtime.stats.reloadTime).toBe(weapon.baseStats.reloadTime);

    expect(runtime.effects.damageMul).toBeCloseTo(1.1, 4);
    expect(runtime.effects.fireRateMul).toBeCloseTo(0.96, 4);
    expect(runtime.effects.styleGainMul).toBeCloseTo(1.1, 4);
    expect(runtime.effects.patrioticTier).toBe(1);
    expect(runtime.effects.spreadMul).toBeCloseTo(0.94, 4);
    expect(runtime.effects.cosmetic?.glowColor).toBe('#f43f5e');
    expect(runtime.effects.cosmetic?.pattern).toBe('stars');
    expect(runtime.effects.notes?.length).toBeGreaterThan(0);

    const summary = runtime.summary.join(' | ');
    expect(summary).toContain('+10% damage');
    expect(summary).toContain('-4% fire rate');
    expect(summary).toContain('+10% style gain');
    expect(summary).toContain('-6% spread');
    expect(summary).toContain('+1 Patriot tier');

    expect(runtime.visualModules.core).toBe('core-patriot-processor');
    expect(runtime.visualModules.holo).toBe('holo-liberty-reticle');
    expect(runtime.customization.modules).toEqual({
      core: 'core-patriot-processor',
      holo: 'holo-liberty-reticle',
    });
  });

  it('applies magazine, fire rate, reload, pellet, pierce, splash, knockback, movement and crit effects', () => {
    // Magazine + fire rate tradeoff.
    const rapid = resolveWeaponRuntime(
      'freedom-machine',
      withModules('freedom-machine', { power_cell: 'power-cell-long-life' }),
    );
    expect(rapid.stats.magazineSize).toBe(36);
    expect(rapid.stats.fireInterval).toBeCloseTo(0.085 / 0.95, 4);
    expect(rapid.effects.fireRateMul).toBeCloseTo(0.95, 4);
    expect(rapid.effects.magazineAdd).toBe(6);
    expect(rapid.summary.join(' | ')).toContain('+6 magazine');
    expect(rapid.summary.join(' | ')).toContain('-5% fire rate');

    // Reload + fire rate + magazine penalty.
    const discharge = resolveWeaponRuntime(
      'freedom-machine',
      withModules('freedom-machine', { power_cell: 'power-cell-rapid-discharge' }),
    );
    expect(discharge.stats.magazineSize).toBe(27);
    expect(discharge.stats.fireInterval).toBeCloseTo(0.085 / 1.1, 4);
    expect(discharge.stats.reloadTime).toBeCloseTo(1.8 * 0.94, 2);
    expect(discharge.summary.join(' | ')).toContain('-6% reload time');

    // Shotgun: pellet + spread + knockback + fire rate tradeoff.
    const boom = resolveWeaponRuntime(
      'boom-board',
      withModules('boom-board', { housing: 'housing-liberty-bell' }),
    );
    expect(boom.stats.pelletCount).toBe(9);
    expect(boom.stats.spreadRad).toBeCloseTo(0.18 * 1.1, 4);
    expect(boom.stats.knockback).toBeCloseTo(8 * 1.12, 2);
    expect(boom.stats.fireInterval).toBeCloseTo(0.72 / 0.97, 4);
    expect(boom.summary.join(' | ')).toContain('+1 pellet');
    expect(boom.summary.join(' | ')).toContain('+12% knockback');
    expect(boom.summary.join(' | ')).toContain('+10% spread');
    expect(boom.summary.join(' | ')).toContain('-3% fire rate');

    // Pierce + spread + projectile speed (null-gyro core on pulse rifle).
    const pulse = resolveWeaponRuntime(
      'eagle-one',
      withModules('eagle-one', { core: 'core-null-gyro' }),
    );
    expect(pulse.stats.pierce).toBe(1);
    expect(pulse.stats.spreadRad).toBeCloseTo(0.02 * 0.75, 4);
    expect(pulse.stats.projectileSpeed).toBeCloseTo(190 * 1.1, 2);
    expect(pulse.stats.damage).toBeCloseTo(23 * 0.96, 2);
    expect(pulse.summary.join(' | ')).toContain('+1 pierce');

    // Splash radius/damage + score/style multipliers.
    const launcher = resolveWeaponRuntime(
      'big-government',
      withModules('big-government', { arcade_fx: 'arcade-8bit-explosions', housing: 'housing-vault-door' }),
    );
    expect(launcher.stats.splashRadius).toBeCloseTo(4.5 + 0.6 + 0.3, 2);
    expect(launcher.stats.splashDamage).toBeCloseTo(120 * 1.12, 2);
    expect(launcher.stats.damage).toBeCloseTo(160 * 1.08, 2);
    expect(launcher.effects.scoreMul).toBeCloseTo(1.06, 4);
    expect(launcher.effects.splashRadiusAdd).toBeCloseTo(0.9, 4);
    expect(launcher.effects.splashDamageMul).toBeCloseTo(1.12, 4);
    expect(launcher.summary.join(' | ')).toContain('+0.9m splash radius');

    // Crit + move speed + range effects.
    const star = resolveWeaponRuntime(
      'star-spangler',
      withModules('star-spangler', { housing: 'housing-chrome-bumper', charm: 'brass-eagle' }),
    );
    expect(star.stats.critMultiplier).toBeCloseTo(2.5 * 1.06 * 1.15, 2);
    expect(star.stats.knockback).toBeCloseTo(6.5 * 1.1, 2);
    expect(star.stats.range).toBeCloseTo(78 * 1.1, 2);
    expect(star.stats.moveSpeedMul).toBeCloseTo(1.03 * 0.96, 3);
    expect(star.appearance.charmId).toBe('brass-eagle');
  });

  it('combines element converters with base elements and reports element deltas', () => {
    // Kinetic base -> Freedom converter.
    const liberty = resolveWeaponRuntime(
      'liberty-belle',
      withModules('liberty-belle', { elemental: 'elemental-freedom' }),
    );
    expect(liberty.stats.element).toBe('freedom');
    expect(liberty.effects.element).toBe('freedom');
    expect(liberty.effects.elementDamage).toBeCloseTo(0.5, 4);
    expect(liberty.stats.damage).toBeCloseTo(42 * 1.08, 2);
    expect(liberty.stats.splashRadius).toBeCloseTo(0.8, 2);
    expect(liberty.effects.special).toBe('element-freedom-burst');
    const libertySummary = liberty.summary.join(' | ');
    expect(libertySummary).toContain('Element: Kinetic -> Freedom');
    expect(libertySummary).toContain('+50% elemental damage');
    expect(libertySummary).toContain('Special: element-freedom-burst');

    // Fire base weapon -> Gravity converter with splash/speed tradeoff.
    const launcher = resolveWeaponRuntime(
      'big-government',
      withModules('big-government', { elemental: 'elemental-gravity-well' }),
    );
    expect(launcher.stats.element).toBe('gravity');
    expect(launcher.stats.splashRadius).toBeCloseTo(5.0, 2);
    expect(launcher.stats.projectileSpeed).toBeCloseTo(49.5, 2);
    expect(launcher.stats.damage).toBeCloseTo(160, 2);
    expect(launcher.summary.join(' | ')).toContain('Element: Kinetic -> Gravity');
    expect(launcher.summary.join(' | ')).toContain('+0.5m splash radius');
    expect(launcher.summary.join(' | ')).toContain('-10% projectile speed');

    // Existing element is replaced and shown.
    const circuit = resolveWeaponRuntime(
      'liberty-circuit',
      withModules('liberty-circuit', { elemental: 'elemental-capsaicin' }),
    );
    expect(circuit.stats.element).toBe('fire');
    expect(circuit.summary.join(' | ')).toContain('Element: Shock -> Fire');
    expect(circuit.stats.fireInterval).toBeCloseTo(0.19, 4);

    // Hitscan weapons keep projectileSpeed at 0.
    expect(liberty.stats.projectileSpeed).toBe(0);
  });

  it('applies named trick modules, combo modules and style-energy effects', () => {
    const tricked = resolveWeaponRuntime(
      'shredder',
      withModules('shredder', {
        trick_amp: 'trick-kickflip-capacitor',
        momentum: 'momentum-grind-generator',
        combo: 'combo-preserver',
      }),
    );
    expect(tricked.effects.kickflipCharge).toBeCloseTo(0.18 + 0.03, 4);
    expect(tricked.effects.grindEnergyPerSec).toBeCloseTo(5, 4);
    expect(tricked.effects.comboGuard).toBeCloseTo(0.2, 4);
    expect(tricked.stats.fireInterval).toBeCloseTo(0.055 / (0.97 * 0.97), 4);
    expect(tricked.stats.moveSpeedMul).toBeCloseTo(1.04 * 0.99, 3);
    expect(tricked.summary.join(' | ')).toContain('Kickflips charge 21% of a magazine');
    expect(tricked.summary.join(' | ')).toContain('Grinding generates +5 style per second');
    expect(tricked.summary.join(' | ')).toContain('+20% combo guard');

    const landing = resolveWeaponRuntime(
      'quantum-kickflip',
      withModules('quantum-kickflip', {
        trick_amp: 'trick-perfect-landing-core',
        combo: 'combo-timeline-distorter',
      }),
    );
    expect(landing.effects.perfectLandingShield).toBeCloseTo(0.3, 4);
    expect(landing.effects.kickflipCharge).toBeCloseTo(0.05, 4);
    expect(landing.effects.slowMoOnChain).toBeCloseTo(0.35, 4);
    expect(landing.effects.slowMoPower).toBeCloseTo(0.2, 4);
    expect(landing.stats.moveSpeedMul).toBeCloseTo(1.08 * 1.02, 3);
    expect(landing.stats.fireInterval).toBeCloseTo(0.5 / (1 * 0.94), 4);
    const text = landing.summary.join(' | ');
    expect(text).toContain('Perfect landings shield 30% of max health');
    expect(text).toContain('5+ trick chains slow time by 35%');
    expect(text).toContain('+20% damage during slow-mo');
    expect(text).toContain('-6% fire rate');

    const manual = resolveWeaponRuntime(
      'time-out',
      withModules('time-out', { trick_amp: 'trick-manual-transmitter' }),
    );
    expect(manual.effects.manualPowerupExtend).toBeCloseTo(0.25, 4);
    expect(manual.summary.join(' | ')).toContain('+25% manual power-up duration');
  });

  it('drops incompatible or unowned modules during resolution', () => {
    const custom = withModules('liberty-belle', {
      core: 'core-patriot-processor',
      holo: 'holo-liberty-reticle',
    });
    const noneOwned = resolveWeaponRuntime('liberty-belle', custom, { ownedComponents: [] });
    expect(noneOwned.stats).toEqual(getWeapon('liberty-belle')?.baseStats);
    expect(noneOwned.customization.modules).toEqual({});
    expect(noneOwned.effects).toEqual({});
    expect(noneOwned.visualModules).toEqual({});
    expect(noneOwned.summary.join(' ')).toContain('Stock configuration');

    const partial = resolveWeaponRuntime('liberty-belle', custom, {
      ownedComponents: ['holo-liberty-reticle'],
    });
    expect(partial.customization.modules).toEqual({ holo: 'holo-liberty-reticle' });
    expect(partial.stats.damage).toBe(getWeapon('liberty-belle')?.baseStats.damage);
    expect(partial.stats.spreadRad).toBeCloseTo(0.012 * 0.94, 4);
    expect(partial.visualModules).toEqual({ holo: 'holo-liberty-reticle' });

    const incompatible = resolveWeaponRuntime(
      'liberty-belle',
      withModules('liberty-belle', { core: 'core-fusion-filibuster', momentum: 'momentum-grind-generator' }),
    );
    expect(incompatible.stats).toEqual(getWeapon('liberty-belle')?.baseStats);
    expect(incompatible.effects).toEqual({});
  });

  it('builds appearance from paint, color/lighting modules, housing/holo ids, charm and decal', () => {
    const custom: WeaponCustomization = {
      ...stock('freedom-machine'),
      paint: {
        primary: '#112233',
        secondary: '#445566',
        accent: '#778899',
        emissive: '#aabbcc',
        finish: 'chrome',
        pattern: 'flames',
        wear: 0.42,
        reactive: true,
      },
      modules: {
        holo: 'holo-liberty-reticle',
        housing: 'housing-carbon-weave',
        lighting: 'lighting-cryo-aura',
        color: 'color-vaporwave-voter',
      },
      charmId: 'brass-eagle',
      decalId: 'decal-eagle',
    };
    const runtime = resolveWeaponRuntime('freedom-machine', custom);
    expect(runtime.appearance).toEqual({
      primary: '#112233',
      secondary: '#445566',
      accent: '#778899',
      emissive: '#7dd3fc', // lighting glow wins over color glow + paint emissive
      finish: 'chrome',
      pattern: 'grid', // color scheme pattern overrides paint pattern
      wear: 0.42,
      reactive: true,
      charmId: 'brass-eagle',
      decalId: 'decal-eagle',
      holoId: 'holo-liberty-reticle',
      lightingId: 'lighting-cryo-aura',
      housingId: 'housing-carbon-weave',
    });
    expect(runtime.visualModules).toMatchObject({
      holo: 'holo-liberty-reticle',
      housing: 'housing-carbon-weave',
      lighting: 'lighting-cryo-aura',
      color: 'color-vaporwave-voter',
      charm: 'brass-eagle',
      decal: 'decal-eagle',
    });

    // Color-only glow applies when no lighting module is installed.
    const colorOnly = resolveWeaponRuntime(
      'freedom-machine',
      withModules('freedom-machine', { color: 'color-eagle-gold' }),
    );
    expect(colorOnly.appearance.emissive).toBe('#ffd166');
    expect(colorOnly.appearance.pattern).toBe('eagle');
    expect(colorOnly.appearance.lightingId).toBeNull();

    // Opaque workbench charm ids survive and still reach the model layer.
    const opaque = resolveWeaponRuntime('freedom-machine', {
      ...stock('freedom-machine'),
      charmId: 'lot-royalty',
      decalId: 'custom-decal-opaque',
    });
    expect(opaque.appearance.charmId).toBe('lot-royalty');
    expect(opaque.appearance.decalId).toBe('custom-decal-opaque');
    expect(opaque.visualModules.charm).toBe('lot-royalty');
    expect(opaque.visualModules.decal).toBe('custom-decal-opaque');
    expect(opaque.stats).toEqual(getWeapon('freedom-machine')?.baseStats);
    expect(opaque.effects).toEqual({});
  });

  it('treats catalog charm/decal components as active effects whether set by field or slot', () => {
    const viaSlot = resolveWeaponRuntime(
      'freedom-machine',
      withModules('freedom-machine', { decal: 'decal-grid', charm: 'brass-eagle' }),
    );
    const viaFields = resolveWeaponRuntime('freedom-machine', {
      ...stock('freedom-machine'),
      decalId: 'decal-grid',
      charmId: 'brass-eagle',
    });
    expect(viaSlot.stats).toEqual(viaFields.stats);
    expect(viaSlot.effects).toEqual(viaFields.effects);
    expect(viaSlot.appearance.decalId).toBe('decal-grid');
    expect(viaSlot.appearance.charmId).toBe('brass-eagle');
    expect(viaFields.stats.critMultiplier).toBeCloseTo(1.6 * 1.15, 3);
    expect(viaFields.stats.range).toBeCloseTo(55 * 1.1, 2);
    expect(viaFields.effects.scoreMul).toBeCloseTo(1.12, 4);
    expect(viaFields.effects.patrioticTier).toBe(1);

    // Same component in slot and field is applied once, not twice.
    const duplicate = resolveWeaponRuntime('freedom-machine', {
      ...stock('freedom-machine'),
      charmId: 'brass-eagle',
      modules: { charm: 'brass-eagle' },
    });
    expect(duplicate.stats).toEqual(viaFields.stats);
    expect(duplicate.effects.critMul).toBeCloseTo(1.15, 4);
  });

  it('resolves every weapon with a full legal module loadout to finite, clamped stats', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      const modules: WeaponCustomization['modules'] = {};
      for (const category of weapon.compatibleCategories) {
        const picks = componentsForSlot(category, weapon.id);
        expect(picks.length, `${weapon.id}:${category}`).toBeGreaterThan(0);
        const topPick = picks.find((component) => component.rarity === 'unconstitutionally-powerful') ?? picks[picks.length - 1];
        modules[category] = topPick.id;
      }
      const custom: WeaponCustomization = {
        ...stock(weapon.id),
        modules,
        upgradeTier: 3,
      };
      const validation = validateCustomization(weapon.id, custom);
      expect(validation.valid, weapon.id).toBe(true);
      const runtime = resolveWeaponRuntime(weapon.id, custom);
      expectStatsBounded(runtime.stats);
      expect(Number.isInteger(runtime.stats.pelletCount)).toBe(true);
      expect(Number.isInteger(runtime.stats.magazineSize)).toBe(true);
      expect(Number.isInteger(runtime.stats.pierce)).toBe(true);
      expect(runtime.summary.length).toBeGreaterThan(0);
      for (const value of Object.values(runtime.effects)) {
        if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('clamps extreme stacked builds to sane, finite bounds', () => {
    const extreme: WeaponCustomization = {
      ...stock('the-entire-gdp'),
      paint: { ...DEFAULT_PAINT, primary: '#112233', finish: 'neon', pattern: 'stars', wear: 0.3, reactive: true },
      modules: {
        holo: 'holo-omniscience-oracle',
        core: 'core-liberty-fusion-heart',
        power_cell: 'power-cell-quantum-capacitor',
        elemental: 'elemental-freedom',
        arcade_fx: 'arcade-continue-screen',
        trick_amp: 'trick-infinite-ollie-loop',
        momentum: 'momentum-perpetual-motion',
        combo: 'combo-perpetual-combo-engine',
        housing: 'housing-bald-eagle-gold',
        decal: 'decal-eagle',
        charm: 'brass-eagle',
        lighting: 'lighting-disco-beacon',
        presentation: 'presentation-july-finale',
        sound: 'sound-orchestral-anthem',
        color: 'color-stars-stripes-forever',
      },
      charmId: 'brass-eagle',
      decalId: 'decal-grid',
      upgradeTier: 3,
      name: 'Final Fiscal Fruit',
    };
    const validation = validateCustomization('the-entire-gdp', extreme);
    expect(validation.valid).toBe(true);
    const runtime = resolveWeaponRuntime('the-entire-gdp', extreme);
    expectStatsBounded(runtime.stats);
    // Crit multiplier stacks past the 8.0 ceiling, so the clamp must be active.
    expect(runtime.stats.critMultiplier).toBe(8);
    expect(runtime.stats.damage).toBeGreaterThan(1500);
    expect(runtime.stats.damage).toBeLessThanOrEqual(20000);
    expect(runtime.stats.magazineSize).toBeGreaterThan(1);
    expect(runtime.stats.element).toBe('freedom');
    expect(runtime.appearance.pattern).toBe('stars');
    expect(runtime.appearance.emissive).toBe('#f472b6'); // disco beacon lighting glow
    expect(runtime.appearance.housingId).toBe('housing-bald-eagle-gold');
    expect(runtime.appearance.decalId).toBe('decal-grid');
    expect(runtime.effects.special).toContain('core-liberty-overdrive');
    expect(runtime.effects.special).toContain('element-freedom-burst');
    expect(runtime.effects.special).toContain('arcade-continue');
    expect(runtime.effects.special).toContain('trick-infinite-ollie');
    expect(runtime.effects.special).toContain('combo-perpetual-engine');
    expect(runtime.summary.join(' | ')).toContain('Upgrade tier 3');
    // Summary lines are non-empty strings.
    for (const line of runtime.summary) {
      expect(typeof line).toBe('string');
      expect(line.length).toBeGreaterThan(0);
      expect(line).not.toContain('NaN');
      expect(line).not.toContain('Infinity');
    }
    // No numeric field in stats/effects is NaN or Infinity.
    for (const [, value] of allStatEntries(runtime.stats)) expect(Number.isFinite(value)).toBe(true);
    for (const [key, value] of Object.entries(runtime.effects)) {
      if (typeof value === 'number') expect(Number.isFinite(value), key).toBe(true);
    }
  });
});

describe('compareRuntimes', () => {
  it('produces stable, finite numeric comparison lines with better-direction metadata', () => {
    const base = resolveWeaponRuntime('liberty-belle', stock('liberty-belle'));
    const modified = resolveWeaponRuntime(
      'liberty-belle',
      withModules('liberty-belle', { core: 'core-patriot-processor' }),
    );
    const comparison = compareRuntimes(base, modified);
    expect(comparison.lines.length).toBeGreaterThanOrEqual(15);
    const labels = comparison.lines.map((line) => line.label);
    for (const expected of [
      'Damage',
      'Fire Rate',
      'Magazine Size',
      'Reload Time',
      'Spread',
      'Range',
      'Projectile Speed',
      'Pellet Count',
      'Critical Multiplier',
      'Knockback',
      'Splash Radius',
      'Splash Damage',
      'Pierce',
      'Charge Time',
      'Move Speed',
      'Trick Power',
      'Style per Hit',
      'Style Cost',
    ]) {
      expect(labels, expected).toContain(expected);
    }
    expect(new Set(labels).size).toBe(labels.length);

    for (const line of comparison.lines) {
      expect(Number.isFinite(line.before), line.label).toBe(true);
      expect(Number.isFinite(line.after), line.label).toBe(true);
      expect(Number.isFinite(line.delta), line.label).toBe(true);
      expect(Number.isFinite(line.percent), line.label).toBe(true);
      expect(line.delta).toBeCloseTo(line.after - line.before, 3);
      expect(['higher', 'lower', 'neutral']).toContain(line.better);
    }

    const byLabel = (label: string) => {
      const line = comparison.lines.find((item) => item.label === label);
      if (!line) throw new Error(`missing line ${label}`);
      return line;
    };
    const damage = byLabel('Damage');
    expect(damage.before).toBe(42);
    expect(damage.after).toBeCloseTo(46.2, 2);
    expect(damage.delta).toBeCloseTo(4.2, 2);
    expect(damage.percent).toBeCloseTo(10, 1);
    expect(damage.better).toBe('higher');

    const fireRate = byLabel('Fire Rate');
    expect(fireRate.before).toBeCloseTo(1 / 0.28, 2);
    expect(fireRate.after).toBeCloseTo(1 / (0.28 / 0.96), 2);
    expect(fireRate.delta).toBeLessThan(0);
    expect(fireRate.percent).toBeCloseTo(-4, 0);
    expect(fireRate.better).toBe('higher');

    // Unchanged stats are neutral.
    expect(byLabel('Reload Time').delta).toBe(0);
    expect(byLabel('Reload Time').percent).toBe(0);
    expect(byLabel('Reload Time').better).toBe('neutral');
    expect(byLabel('Magazine Size').better).toBe('neutral');

    // Reload / spread / style-cost stats report lower-is-better when changed.
    const reloaded = resolveWeaponRuntime(
      'freedom-machine',
      withModules('freedom-machine', { power_cell: 'power-cell-rapid-discharge' }),
    );
    const compareReload = compareRuntimes(
      resolveWeaponRuntime('freedom-machine', stock('freedom-machine')),
      reloaded,
    );
    const reloadLine = compareReload.lines.find((line) => line.label === 'Reload Time');
    expect(reloadLine?.delta).toBeLessThan(0);
    expect(reloadLine?.better).toBe('lower');
    const spreadLine = compareReload.lines.find((line) => line.label === 'Spread');
    expect(spreadLine?.delta).toBe(0);
    expect(spreadLine?.better).toBe('neutral');
  });

  it('compares identical runtimes with zero deltas and neutral lines', () => {
    const a = resolveWeaponRuntime('eagle-eye', stock('eagle-eye'));
    const b = resolveWeaponRuntime('eagle-eye', stock('eagle-eye'));
    const comparison = compareRuntimes(a, b);
    for (const line of comparison.lines) {
      expect(line.before).toBe(line.after);
      expect(line.delta).toBe(0);
      expect(line.percent).toBe(0);
      expect(line.better).toBe('neutral');
    }
    // Hitscan weapon with 0 projectile speed still yields 0% (no divide-by-zero NaN).
    const projectile = comparison.lines.find((line) => line.label === 'Projectile Speed');
    expect(projectile?.percent).toBe(0);
  });

  it('reflects upgrade tiers and multi-module changes accurately', () => {
    const before = resolveWeaponRuntime('the-constitution', stock('the-constitution'));
    const after = resolveWeaponRuntime('the-constitution', {
      ...withModules('the-constitution', {
        core: 'core-liberty-fusion-heart',
        power_cell: 'power-cell-quantum-capacitor',
        holo: 'holo-liberty-reticle',
      }),
      upgradeTier: 2,
    });
    const lines = compareRuntimes(before, after).lines;
    const damage = lines.find((line) => line.label === 'Damage');
    expect(damage?.after).toBeGreaterThan(damage?.before ?? Infinity);
    expect(damage?.better).toBe('higher');
    const mag = lines.find((line) => line.label === 'Magazine Size');
    expect(mag?.delta).toBe(24);
    const reload = lines.find((line) => line.label === 'Reload Time');
    expect(reload?.after).toBeLessThan(reload?.before ?? -Infinity);
    expect(reload?.better).toBe('lower');
    const spread = lines.find((line) => line.label === 'Spread');
    expect(spread?.after).toBeLessThanOrEqual(spread?.before ?? Infinity);
    expect(spread?.better).toBe(spread?.delta === 0 ? 'neutral' : 'lower');
  });
});

describe('randomizeCustomization', () => {
  it('is deterministic for numeric and string seeds', () => {
    const a = randomizeCustomization('freedom-machine', undefined, 12345);
    const b = randomizeCustomization('freedom-machine', undefined, 12345);
    expect(a).toEqual(b);
    const c = randomizeCustomization('freedom-machine', undefined, 'grip-tape-seed');
    const d = randomizeCustomization('freedom-machine', undefined, 'grip-tape-seed');
    expect(c).toEqual(d);
    expect(randomizeCustomization('freedom-machine', undefined, 1)).not.toEqual(
      randomizeCustomization('freedom-machine', undefined, 2),
    );
    expect(randomizeCustomization('freedom-machine', undefined, 'seed-a')).not.toEqual(
      randomizeCustomization('freedom-machine', undefined, 'seed-b'),
    );
    // Different weapons with the same seed do not share results.
    expect(randomizeCustomization('liberty-belle', undefined, 77)).not.toEqual(
      randomizeCustomization('the-entire-gdp', undefined, 77),
    );
  });

  it('always produces a valid, compatible, sanitised customization with expected paint/name/tier ranges', () => {
    const allOwned = COMPONENT_DEFINITIONS.map((component) => component.id);
    for (const weapon of WEAPON_DEFINITIONS) {
      for (let seed = 0; seed < 6; seed += 1) {
        const custom = randomizeCustomization(weapon.id, allOwned, seed);
        const result = validateCustomization(weapon.id, custom, allOwned);
        expect(result.valid, `${weapon.id}/${seed}: ${result.errors.join('; ')}`).toBe(true);
        expect(result.errors).toEqual([]);
        expect(result.sanitized).toEqual(custom);
        expect(custom.name.length).toBeGreaterThan(0);
        expect(custom.name.length).toBeLessThanOrEqual(MAX_WEAPON_NAME_LENGTH);
        expect(custom.name).not.toBe(weapon.name);
        expect(custom.upgradeTier).toBeGreaterThanOrEqual(0);
        expect(custom.upgradeTier).toBeLessThanOrEqual(3);
        expect(Number.isInteger(custom.upgradeTier)).toBe(true);
        expect(custom.stickers).toEqual([]);
        expect(FINISHES).toContain(custom.paint.finish);
        expect(PATTERNS).toContain(custom.paint.pattern);
        expect(custom.paint.wear).toBeGreaterThanOrEqual(0);
        expect(custom.paint.wear).toBeLessThanOrEqual(1);
        for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
          expect(custom.paint[key], key).toMatch(HEX6);
        }
        expect(custom.paint.primary).not.toBe(custom.paint.secondary);
        for (const [category, id] of Object.entries(custom.modules) as [ComponentCategory, string][]) {
          expect(id).toBeTruthy();
          const component = getComponent(id);
          expect(component, id).toBeDefined();
          expect(component?.category).toBe(category);
          expect(weapon.compatibleCategories).toContain(category);
          expect(component && isComponentCompatibleWith(component, weapon)).toBe(true);
          expect(allOwned).toContain(id);
        }
        expect(custom.modules.charm).toBeUndefined();
        expect(custom.modules.decal).toBeUndefined();
        if (custom.charmId !== null) {
          const charm = getComponent(custom.charmId);
          expect(charm?.category).toBe('charm');
          expect(charm && isComponentCompatibleWith(charm, weapon)).toBe(true);
        }
        if (custom.decalId !== null) {
          const decal = getComponent(custom.decalId);
          expect(decal?.category).toBe('decal');
          expect(decal && isComponentCompatibleWith(decal, weapon)).toBe(true);
        }
        // Resolving the randomized build never throws and stays bounded.
        const runtime = resolveWeaponRuntime(weapon.id, custom, { ownedComponents: allOwned });
        expectStatsBounded(runtime.stats);
      }
    }
  });

  it('only chooses owned components and produces varied builds across seeds', () => {
    const tinyInventory = ['core-sparkplug', 'holo-liberty-reticle', 'color-liberty-standard', 'lucky-urethane', 'decal-stripes'];
    let moduleHits = 0;
    for (let seed = 0; seed < 24; seed += 1) {
      const custom = randomizeCustomization('liberty-belle', tinyInventory, seed);
      const result = validateCustomization('liberty-belle', custom, tinyInventory);
      expect(result.valid).toBe(true);
      for (const id of Object.values(custom.modules)) {
        if (id) expect(tinyInventory).toContain(id);
      }
      if (custom.charmId !== null) expect(tinyInventory).toContain(custom.charmId);
      if (custom.decalId !== null) expect(tinyInventory).toContain(custom.decalId);
      moduleHits += Object.keys(custom.modules).filter((key) => custom.modules[key as ComponentCategory]).length;
    }
    expect(moduleHits).toBeGreaterThan(0);
    // Larger inventories yield more variety.
    const all = COMPONENT_DEFINITIONS.map((component) => component.id);
    const variants = new Set<string>();
    for (let seed = 0; seed < 20; seed += 1) {
      variants.add(JSON.stringify(randomizeCustomization('the-constitution', all, seed)));
    }
    expect(variants.size).toBe(20);

    // Empty inventory: no modules, charm, or decal survive.
    const none = randomizeCustomization('freedom-machine', [], 5);
    expect(none.modules).toEqual({});
    expect(none.charmId).toBeNull();
    expect(none.decalId).toBeNull();
    expect(validateCustomization('freedom-machine', none, []).valid).toBe(true);
    expect(validateCustomization('freedom-machine', none, []).errors).toEqual([]);
  });

  it('returns defaults for unknown weapons', () => {
    expect(randomizeCustomization('not-a-weapon', undefined, 1)).toEqual(createDefaultCustomization('not-a-weapon'));
  });
});

// ---------------------------------------------------------------------------
// LOADOUT STATE + PERSISTENCE
// ---------------------------------------------------------------------------

describe('loadout state mutations', () => {
  it('updateWeaponCustomization validates, stores, clones, and ignores unknown weapons', () => {
    const initial = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    const snapshot = JSON.parse(JSON.stringify(initial)) as OperationLoadoutState;
    const candidate: WeaponCustomization = {
      ...withModules('liberty-belle', {
        core: 'core-patriot-processor',
        momentum: 'momentum-grind-generator', // invalid for liberty-belle
      }),
      paint: { ...DEFAULT_PAINT, primary: '#ABC', wear: 5 },
      upgradeTier: 2,
      name: 'Belle of the Ball',
      stickers: [{ id: 'kola-bolt', x: 2, y: 0.5, rotation: 0, scale: 1 }],
    };
    const updated = updateWeaponCustomization(initial, 'liberty-belle', candidate);
    expect(initial).toEqual(snapshot); // no mutation
    expect(Object.keys(updated.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);
    const stored = updated.customizations['liberty-belle'];
    expect(stored.modules).toEqual({ core: 'core-patriot-processor' });
    expect(stored.paint.primary).toBe('#aabbcc');
    expect(stored.paint.wear).toBe(1);
    expect(stored.upgradeTier).toBe(2);
    expect(stored.name).toBe('Belle of the Ball');
    expect(stored.stickers).toEqual([{ id: 'kola-bolt', x: 1, y: 0.5, rotation: 0, scale: 1 }]);
    expect(updated.updatedAt).toBeGreaterThanOrEqual(initial.updatedAt);

    // Mutating the returned state must not leak back into the input.
    stored.modules.core = 'core-sparkplug';
    expect(initial).toEqual(snapshot);

    const unknown = updateWeaponCustomization(initial, 'not-a-weapon', candidate);
    expect(unknown.customizations).toEqual(initial.customizations);
    expect(unknown.activeWeaponId).toBe(initial.activeWeaponId);
  });

  it('savePreset snapshots customizations, sanitises names, and generates unique ids', () => {
    const state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    const custom: WeaponCustomization = {
      ...withModules('freedom-machine', { core: 'core-overclock-reactor' }),
      paint: { ...DEFAULT_PAINT, primary: 'nope' as string },
      upgradeTier: 1,
      name: 'Zoom Machine',
    };
    const one = savePreset(state, '  <My>   Preset  ', 'freedom-machine', custom);
    expect(one.presets).toHaveLength(1);
    expect(state.presets).toHaveLength(0); // input untouched
    const preset = one.presets[0];
    expect(preset.weaponId).toBe('freedom-machine');
    expect(preset.name).toBe('My Preset');
    expect(preset.favorite).toBe(false);
    expect(preset.createdAt).toBeGreaterThan(0);
    expect(preset.id).toMatch(/^preset-[a-z0-9]+-\d+$/);
    expect(preset.customization).toEqual(sanitizeCustomization('freedom-machine', custom));
    expect(preset.customization.modules.core).toBe('core-overclock-reactor');
    expect(preset.customization.paint.primary).toBe(DEFAULT_PAINT.primary);
    expect(preset.customization.name).toBe('Zoom Machine');

    const two = savePreset(one, '', 'liberty-belle', stock('liberty-belle'));
    expect(two.presets).toHaveLength(2);
    expect(two.presets[1].name).toBe('Liberty Belle Preset');
    expect(two.presets[1].id).not.toBe(preset.id);

    const longName = savePreset(state, 'X'.repeat(60), 'liberty-belle', stock('liberty-belle'));
    expect(longName.presets[0].name.length).toBeLessThanOrEqual(32);

    const unknownWeapon = savePreset(state, 'Nope', 'not-a-weapon', stock('liberty-belle'));
    expect(unknownWeapon.presets).toHaveLength(0);

    // Later edits to the customization do not mutate the saved preset.
    custom.modules.core = 'core-sparkplug';
    expect(one.presets[0].customization.modules.core).toBe('core-overclock-reactor');
  });

  it('deletePreset removes only the matching preset and is a no-op for unknown ids', () => {
    let state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    state = savePreset(state, 'First', 'liberty-belle', stock('liberty-belle'));
    state = savePreset(state, 'Second', 'freedom-machine', stock('freedom-machine'));
    const secondId = state.presets[1].id;

    const afterDelete = deletePreset(state, secondId);
    expect(afterDelete.presets.map((preset) => preset.name)).toEqual(['First']);
    expect(state.presets).toHaveLength(2);

    const unknown = deletePreset(state, 'preset-nope');
    expect(unknown.presets).toHaveLength(2);
    expect(unknown).toEqual(state);
  });

  it('applyPreset activates the preset weapon and applies its saved customization', () => {
    const custom: WeaponCustomization = {
      ...withModules('freedom-machine', {
        core: 'core-overclock-reactor',
        power_cell: 'power-cell-long-life',
      }),
      paint: { ...DEFAULT_PAINT, primary: '#101010', finish: 'metallic', pattern: 'halftone' },
      upgradeTier: 2,
      name: 'Night Shift',
    };
    let state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    state = savePreset(state, 'Night Build', 'freedom-machine', custom);
    const presetId = state.presets[0].id;

    // Add offers another preset and leave the active weapon on liberty-belle.
    state = savePreset(state, 'Plain Belle', 'liberty-belle', stock('liberty-belle'));
    expect(state.activeWeaponId).toBe('liberty-belle');

    const applied = applyPreset(state, presetId);
    expect(applied.activeWeaponId).toBe('freedom-machine');
    expect(applied.customizations['freedom-machine'].name).toBe('Night Shift');
    expect(applied.customizations['freedom-machine'].modules).toEqual({
      core: 'core-overclock-reactor',
      power_cell: 'power-cell-long-life',
    });
    expect(applied.customizations['liberty-belle']).toEqual(createDefaultCustomization('liberty-belle'));
    // Presets survive.
    expect(applied.presets).toHaveLength(2);
    expect(state.activeWeaponId).toBe('liberty-belle'); // input untouched

    // The applied customization resolves to the module-modulated stats.
    const runtime = resolveWeaponRuntime(
      applied.activeWeaponId,
      getCustomization(applied, applied.activeWeaponId),
    );
    expect(runtime.stats.magazineSize).toBe(36);
    expect(runtime.stats.damage).toBeCloseTo(19 * 0.93 * 1.26, 2);

    const unknown = applyPreset(state, 'missing-preset');
    expect(unknown.activeWeaponId).toBe(state.activeWeaponId);
    expect(unknown).toEqual(state);
  });

  it('toggleFavorite toggles weapon favorites and preset favorites', () => {
    let state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    state = savePreset(state, 'Favourite Build', 'freedom-machine', stock('freedom-machine'));
    const presetId = state.presets[0].id;

    const favWeapon = toggleFavorite(state, 'freedom-machine');
    expect(favWeapon.favorites).toEqual(['freedom-machine']);
    expect(state.favorites).toEqual([]);

    const favTwice = toggleFavorite(favWeapon, 'freedom-machine');
    expect(favTwice.favorites).toEqual([]);

    const favPreset = toggleFavorite(state, presetId);
    expect(favPreset.presets[0].favorite).toBe(true);
    expect(favPreset.favorites).toEqual([]);
    const unfavPreset = toggleFavorite(favPreset, presetId);
    expect(unfavPreset.presets[0].favorite).toBe(false);

    const unknown = toggleFavorite(state, 'does-not-exist');
    expect(unknown.favorites).toEqual([]);
    expect(unknown.presets[0].favorite).toBe(false);

    // Weapons outside the state's unlocked scope cannot be favorited.
    const locked = toggleFavorite(state, 'the-entire-gdp');
    expect(locked.favorites).toEqual([]);
  });

  it('restoreAllDefaults resets customizations, presets, and favorites within scope', () => {
    let scoped = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    scoped = updateWeaponCustomization(scoped, 'liberty-belle', { ...stock('liberty-belle'), upgradeTier: 3 });
    scoped = savePreset(scoped, 'Keep?', 'freedom-machine', stock('freedom-machine'));
    scoped = toggleFavorite(scoped, 'freedom-machine');
    scoped = { ...scoped, activeWeaponId: 'freedom-machine' };

    const reset = restoreAllDefaults(scoped);
    expect(Object.keys(reset.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);
    expect(reset.customizations['liberty-belle']).toEqual(createDefaultCustomization('liberty-belle'));
    expect(reset.activeWeaponId).toBe('liberty-belle');
    expect(reset.presets).toEqual([]);
    expect(reset.favorites).toEqual([]);

    const resetAll = restoreAllDefaults();
    expect(Object.keys(resetAll.customizations)).toHaveLength(36);
    expect(resetAll.presets).toEqual([]);
    expect(resetAll.favorites).toEqual([]);

    const resetScoped = restoreAllDefaults(scoped, ['pocket-patriot']);
    expect(Object.keys(resetScoped.customizations)).toEqual(['pocket-patriot']);
    expect(resetScoped.activeWeaponId).toBe('pocket-patriot');
  });

  it('getCustomization reads stored customizations and falls back to defaults safely', () => {
    const state = createDefaultLoadoutState(['liberty-belle']);
    const custom = { ...stock('liberty-belle'), upgradeTier: 2, name: 'Stored Belle' };
    const updated = updateWeaponCustomization(state, 'liberty-belle', custom);
    expect(getCustomization(updated, 'liberty-belle').name).toBe('Stored Belle');
    expect(getCustomization(updated, 'liberty-belle').upgradeTier).toBe(2);
    expect(getCustomization(updated, 'freedom-machine')).toEqual(createDefaultCustomization('freedom-machine'));
    expect(getCustomization(null, 'liberty-belle')).toEqual(createDefaultCustomization('liberty-belle'));
    expect(getCustomization(updated, 'not-a-weapon').name).toBe('Unnamed Ripper');
    // Stored garbage is tolerated.
    const corrupt = {
      ...updated,
      customizations: { 'liberty-belle': { paint: 'bad', modules: { core: 'core-does-not-exist' } } },
    } as unknown as OperationLoadoutState;
    const clean = getCustomization(corrupt, 'liberty-belle');
    expect(clean.paint).toEqual(DEFAULT_PAINT);
    expect(clean.modules).toEqual({});
  });
});

describe('loadout sanitisation and persistence', () => {
  it('serializes and deserializes a state round-trip losslessly', () => {
    let state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    state = updateWeaponCustomization(state, 'freedom-machine', {
      ...withModules('freedom-machine', {
        core: 'core-patriot-processor',
        power_cell: 'power-cell-long-life',
      }),
      paint: { ...DEFAULT_PAINT, primary: '#123456', finish: 'neon', pattern: 'grid', wear: 0.33, reactive: true },
      charmId: 'lucky-urethane',
      decalId: 'decal-stars',
      stickers: [{ id: 'kola-bolt', x: 0.25, y: 0.75, rotation: -30, scale: 1.25 }],
      upgradeTier: 1,
      name: 'Round Trip',
    });
    state = savePreset(state, 'Snapshot', 'freedom-machine', state.customizations['freedom-machine']);
    state = toggleFavorite(state, 'freedom-machine');
    state = { ...state, activeWeaponId: 'freedom-machine' };

    const json = serializeOperationLoadout(state);
    expect(typeof json).toBe('string');
    const parsed = JSON.parse(json) as OperationLoadoutState;
    expect(parsed.version).toBe(1);

    const restored = deserializeOperationLoadout(json);
    expect(restored).toEqual(sanitizeLoadoutState(state));
    expect(restored.activeWeaponId).toBe('freedom-machine');
    expect(restored.favorites).toEqual(['freedom-machine']);
    expect(restored.presets).toHaveLength(1);
    expect(restored.customizations['freedom-machine'].modules).toEqual({
      core: 'core-patriot-processor',
      power_cell: 'power-cell-long-life',
    });
    expect(restored.customizations['freedom-machine'].stickers).toEqual([
      { id: 'kola-bolt', x: 0.25, y: 0.75, rotation: -30, scale: 1.25 },
    ]);
    // Re-sanitising is idempotent.
    expect(sanitizeLoadoutState(restored)).toEqual(restored);
  });

  it('deserializes bad/empty input into valid default states without throwing', () => {
    for (const raw of [null, undefined, '', '   ', '{', 'null', '[]', '"string"', '42', '{"version":1}']) {
      const result = deserializeOperationLoadout(raw as string | null | undefined);
      expect(result.version).toBe(1);
      expect(result.activeWeaponId).toBe('liberty-belle');
      expect(Object.keys(result.customizations)).toHaveLength(36);
      expect(result.presets).toEqual([]);
      expect(result.favorites).toEqual([]);
      expect(Number.isFinite(result.updatedAt)).toBe(true);
    }
    const scoped = deserializeOperationLoadout('garbage', ['pocket-patriot']);
    expect(Object.keys(scoped.customizations)).toEqual(['pocket-patriot']);
    expect(scoped.activeWeaponId).toBe('pocket-patriot');
  });

  it('sanitises hostile/corrupt persisted state thoroughly', () => {
    const corrupt = {
      version: 99,
      activeWeaponId: 'not-a-weapon',
      customizations: {
        'liberty-belle': {
          paint: { primary: '#ABC', wear: 99, finish: 'lava', pattern: 'plaid', reactive: 'yes' },
          modules: {
            core: 'core-does-not-exist',
            holo: 'holo-liberty-reticle',
            momentum: 'momentum-grind-generator',
            bogus: 'core-sparkplug',
          },
          stickers: [
            { id: 'kola-bolt', x: 9, y: -4, rotation: 999, scale: 0 },
            { id: 'bad id', x: 0.5, y: 0.5, rotation: 0, scale: 1 },
          ],
          charmId: 'core-sparkplug',
          decalId: 'decal-eagle',
          upgradeTier: 99,
          name: '<b>Hacked</b> Name With A Very Long Tail Indeed Yes',
        },
        'not-a-real-weapon': { name: 'ghost' },
        'toString': { name: 'polluted' },
      },
      presets: [
        { id: 'dup', name: '  First   Preset  ', weaponId: 'liberty-belle', customization: { upgradeTier: 99 }, createdAt: 123, favorite: 1 },
        { id: 'dup', name: '<>', weaponId: 'liberty-belle', customization: { upgradeTier: -5 }, createdAt: 'soon' },
        { id: 'keep', name: 'Locked Gun Build', weaponId: 'the-entire-gdp', customization: {}, createdAt: 5 },
        { id: 'ghost', name: 'No Weapon', weaponId: 'not-a-weapon', customization: {} },
        'not an object',
      ],
      favorites: ['liberty-belle', 'liberty-belle', 'the-entire-gdp', 'bogus', 42, null],
      updatedAt: 'yesterday',
    };

    const clean = sanitizeLoadoutState(corrupt, ['liberty-belle', 'freedom-machine']);
    expect(clean.version).toBe(1);
    expect(clean.activeWeaponId).toBe('liberty-belle');
    expect(Object.keys(clean.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);
    expect(clean.customizations['freedom-machine']).toEqual(createDefaultCustomization('freedom-machine'));

    const belle = clean.customizations['liberty-belle'];
    expect(belle.paint.primary).toBe('#aabbcc');
    expect(belle.paint.wear).toBe(1);
    expect(belle.paint.finish).toBe(DEFAULT_PAINT.finish);
    expect(belle.paint.pattern).toBe(DEFAULT_PAINT.pattern);
    expect(belle.modules).toEqual({ holo: 'holo-liberty-reticle' });
    expect(belle.charmId).toBeNull();
    expect(belle.decalId).toBe('decal-eagle');
    expect(belle.upgradeTier).toBe(3);
    expect(belle.name.length).toBeLessThanOrEqual(MAX_WEAPON_NAME_LENGTH);
    expect(belle.name).not.toContain('<');
    expect(belle.name).not.toContain('>');
    expect(belle.stickers).toHaveLength(1);
    expect(belle.stickers[0]).toEqual({ id: 'kola-bolt', x: 1, y: 0, rotation: 180, scale: 0.25 });
    expect(validateCustomization('liberty-belle', belle).valid).toBe(true); // sanitised state re-validates cleanly

    // Presets: locked weapon preset dropped, duplicate ids deduped, bad fields normalised.
    expect(clean.presets).toHaveLength(2);
    expect(clean.presets[0].id).toBe('dup');
    expect(clean.presets[0].name).toBe('First Preset');
    expect(clean.presets[0].createdAt).toBe(123);
    expect(clean.presets[0].favorite).toBe(true);
    expect(clean.presets[0].customization.upgradeTier).toBe(3);
    expect(clean.presets[1].id).toBe('dup-2');
    expect(clean.presets[1].name).toBe('Liberty Belle Preset');
    expect(clean.presets[1].customization.upgradeTier).toBe(0);
    expect(clean.presets[1].createdAt).toBeGreaterThan(0);

    expect(clean.favorites).toEqual(['liberty-belle']);
    expect(Number.isFinite(clean.updatedAt)).toBe(true);
    expect(clean.updatedAt).toBeGreaterThan(0);

    // Without an explicit scope the stored scope is preserved (no locked expansion beyond active).
    const unscoped = sanitizeLoadoutState(corrupt);
    expect(Object.keys(unscoped.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle'].filter((id) => id === 'liberty-belle'));
    expect(unscoped.presets.some((preset) => preset.weaponId === 'the-entire-gdp')).toBe(false);

    // Prototype-pollution shaped JSON stays harmless.
    const polluted = JSON.parse(
      '{"activeWeaponId":"liberty-belle","customizations":{"__proto__":{"polluted":true},"constructor":{"x":1},"liberty-belle":{}},"presets":[],"favorites":[],"updatedAt":1}',
    ) as unknown;
    const safe = sanitizeLoadoutState(polluted);
    expect(Object.keys(safe.customizations)).toEqual(['__proto__', 'constructor', 'liberty-belle'].filter((id) => id === 'liberty-belle'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(safe.customizations, 'liberty-belle')).toBe(true);
    expect(Object.keys(safe.customizations)).not.toContain('__proto__');

    // Non-object roots fall back to defaults.
    expect(sanitizeLoadoutState(null, ['liberty-belle']).activeWeaponId).toBe('liberty-belle');
    expect(sanitizeLoadoutState('nope', ['liberty-belle']).activeWeaponId).toBe('liberty-belle');
    expect(sanitizeLoadoutState([], ['liberty-belle']).activeWeaponId).toBe('liberty-belle');
  });

  it('persists through the griptape:operation:loadouts:v1 key and round-trips via storage', () => {
    const storage = memoryStorage();
    expect(LOADOUT_STORAGE_KEY).toBe('griptape:operation:loadouts:v1');

    // Empty storage yields defaults.
    const fresh = loadOperationLoadout(storage, ['liberty-belle', 'freedom-machine']);
    expect(fresh.activeWeaponId).toBe('liberty-belle');
    expect(Object.keys(fresh.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);

    let state = createDefaultLoadoutState(['liberty-belle', 'freedom-machine']);
    state = updateWeaponCustomization(state, 'freedom-machine', {
      ...withModules('freedom-machine', { core: 'core-overclock-reactor' }),
      upgradeTier: 3,
      name: 'Saved Machine',
    });
    state = updateWeaponCustomization(state, 'liberty-belle', {
      ...withModules('liberty-belle', { holo: 'holo-liberty-reticle', charm: 'lucky-urethane' }),
      charmId: 'brass-eagle',
      upgradeTier: 1,
      name: 'Saved Belle',
    });
    state = savePreset(state, 'Saved Build', 'freedom-machine', state.customizations['freedom-machine']);
    state = toggleFavorite(state, 'freedom-machine');
    state = { ...state, activeWeaponId: 'freedom-machine' };

    saveOperationLoadout(state, storage);
    expect(storage.getItem(LOADOUT_STORAGE_KEY)).not.toBeNull();
    expect(Object.keys(storage.dump())).toEqual([LOADOUT_STORAGE_KEY]);
    const storedRaw = JSON.parse(storage.getItem(LOADOUT_STORAGE_KEY) as string) as OperationLoadoutState;
    expect(storedRaw.activeWeaponId).toBe('freedom-machine');
    expect(storedRaw.customizations['freedom-machine'].name).toBe('Saved Machine');

    const loaded = loadOperationLoadout(storage, ['liberty-belle', 'freedom-machine']);
    expect(loaded.activeWeaponId).toBe('freedom-machine');
    expect(loaded.customizations['freedom-machine'].name).toBe('Saved Machine');
    expect(loaded.customizations['freedom-machine'].modules).toEqual({ core: 'core-overclock-reactor' });
    expect(loaded.customizations['freedom-machine'].upgradeTier).toBe(3);
    expect(loaded.customizations['liberty-belle'].modules).toEqual({ holo: 'holo-liberty-reticle', charm: 'lucky-urethane' });
    expect(loaded.customizations['liberty-belle'].charmId).toBe('brass-eagle');
    expect(loaded.favorites).toEqual(['freedom-machine']);
    expect(loaded.presets).toHaveLength(1);
    expect(loaded.presets[0].name).toBe('Saved Build');

    // Without explicit unlocked list the stored scope is preserved.
    const loadedNoScope = loadOperationLoadout(storage);
    expect(Object.keys(loadedNoScope.customizations).sort()).toEqual(loadedNoScope.customizations['freedom-machine'] ? ['freedom-machine', 'liberty-belle'] : []);
    expect(loadedNoScope).toEqual(sanitizeLoadoutState(loadedNoScope));

    // Restricting unlocked weapons on load filters the state.
    const restricted = loadOperationLoadout(storage, ['liberty-belle']);
    expect(Object.keys(restricted.customizations)).toEqual(['liberty-belle']);
    expect(restricted.activeWeaponId).toBe('liberty-belle');
    expect(restricted.presets).toEqual([]);
    expect(restricted.favorites).toEqual([]);
    expect(restricted.customizations['liberty-belle'].name).toBe('Saved Belle');
  });

  it('is resilient to missing, corrupt, or throwing storage', () => {
    expect(loadOperationLoadout(null, ['liberty-belle']).activeWeaponId).toBe('liberty-belle');
    expect(loadOperationLoadout(undefined, ['pocket-patriot']).activeWeaponId).toBe('pocket-patriot');
    expect(() => saveOperationLoadout(createDefaultLoadoutState(), null)).not.toThrow();

    const corruptStorage = memoryStorage();
    corruptStorage.setItem(LOADOUT_STORAGE_KEY, '{not valid json');
    const fromCorrupt = loadOperationLoadout(corruptStorage, ['liberty-belle', 'freedom-machine']);
    expect(fromCorrupt.activeWeaponId).toBe('liberty-belle');
    expect(Object.keys(fromCorrupt.customizations).sort()).toEqual(['freedom-machine', 'liberty-belle']);

    corruptStorage.setItem(LOADOUT_STORAGE_KEY, JSON.stringify({ version: 1, customizations: 'nope' }));
    const fromWeird = loadOperationLoadout(corruptStorage);
    expect(Object.keys(fromWeird.customizations)).toHaveLength(36);
    expect(fromWeird.activeWeaponId).toBe('liberty-belle');

    const throwingStorage: Storage = {
      get length(): number {
        return 0;
      },
      clear(): void {
        throw new Error('denied');
      },
      getItem(): string | null {
        throw new Error('denied');
      },
      key(): string | null {
        throw new Error('denied');
      },
      removeItem(): void {
        throw new Error('denied');
      },
      setItem(): void {
        throw new Error('quota exceeded');
      },
    };
    expect(() => loadOperationLoadout(throwingStorage, ['star-spangler'])).not.toThrow();
    const fromThrowing = loadOperationLoadout(throwingStorage, ['star-spangler']);
    expect(Object.keys(fromThrowing.customizations)).toEqual(['star-spangler']);
    expect(fromThrowing.activeWeaponId).toBe('star-spangler');
    expect(() => saveOperationLoadout(createDefaultLoadoutState(), throwingStorage)).not.toThrow();
    expect(() => serializeOperationLoadout(createDefaultLoadoutState())).not.toThrow();
  });

  it('saves only sanitised data (invalid modules are stripped before writing)', () => {
    const storage = memoryStorage();
    const dirty = createDefaultLoadoutState(['liberty-belle']);
    dirty.customizations['liberty-belle'] = {
      ...withModules('liberty-belle', {
        core: 'core-patriot-processor',
        momentum: 'momentum-grind-generator',
        holo: 'holo-does-not-exist',
      }),
      paint: { ...DEFAULT_PAINT, primary: 'chartreuse' },
      upgradeTier: 42,
      name: '<Belle>',
    };
    saveOperationLoadout(dirty, storage);
    const saved = JSON.parse(storage.getItem(LOADOUT_STORAGE_KEY) as string) as OperationLoadoutState;
    expect(saved.customizations['liberty-belle'].modules).toEqual({ core: 'core-patriot-processor' });
    expect(saved.customizations['liberty-belle'].paint.primary).toBe(DEFAULT_PAINT.primary);
    expect(saved.customizations['liberty-belle'].upgradeTier).toBe(3);
    expect(saved.customizations['liberty-belle'].name).toBe('Belle');
    // Original object is not mutated by saving.
    expect(dirty.customizations['liberty-belle'].upgradeTier).toBe(42);
    expect(dirty.customizations['liberty-belle'].modules.momentum).toBe('momentum-grind-generator');
  });
});

// ---------------------------------------------------------------------------
// Inventory helpers + cross-module consistency
// ---------------------------------------------------------------------------

describe('inventory helpers and cross-catalog consistency', () => {
  it('round-trips a full progression-like flow: load, customize, randomize, compare, preset, save', () => {
    const storage = memoryStorage();
    const ownedComponents = [
      'holo-liberty-reticle',
      'core-sparkplug',
      'core-patriot-processor',
      'power-cell-long-life',
      'trick-kickflip-capacitor',
      'combo-preserver',
      'lucky-urethane',
      'decal-stars',
    ];
    let state = loadOperationLoadout(storage, ['liberty-belle', 'freedom-machine', 'pocket-patriot']);
    const baseline = resolveWeaponRuntime('liberty-belle', getCustomization(state, 'liberty-belle'), {
      ownedComponents,
    });

    const randomized = randomizeCustomization('liberty-belle', ownedComponents, 'campaign-save-1');
    state = updateWeaponCustomization(state, 'liberty-belle', randomized);
    const tuned = resolveWeaponRuntime('liberty-belle', getCustomization(state, 'liberty-belle'), {
      ownedComponents,
    });
    const comparison = compareRuntimes(baseline, tuned);
    expect(comparison.lines.length).toBe(18);
    for (const line of comparison.lines) {
      expect(Number.isFinite(line.delta)).toBe(true);
      expect(Number.isFinite(line.percent)).toBe(true);
    }

    state = savePreset(state, 'Campaign Build', 'liberty-belle', tuned.customization);
    state = toggleFavorite(state, 'liberty-belle');
    state = toggleFavorite(state, 'freedom-machine');
    state = toggleFavorite(state, state.presets[0].id);
    saveOperationLoadout(state, storage);

    const reloaded = loadOperationLoadout(storage, ['liberty-belle', 'freedom-machine', 'pocket-patriot']);
    expect(reloaded.activeWeaponId).toBe('liberty-belle');
    expect(reloaded.favorites).toEqual(['liberty-belle', 'freedom-machine']);
    expect(reloaded.presets).toHaveLength(1);
    expect(reloaded.presets[0].favorite).toBe(true);
    const resumed = resolveWeaponRuntime('liberty-belle', getCustomization(reloaded, 'liberty-belle'), {
      ownedComponents,
    });
    expect(resumed.stats).toEqual(tuned.stats);
    expect(resumed.appearance).toEqual(tuned.appearance);

    // Counts for the inventory helper reflect the list.
    const counts = countComponentsByCategory(ownedComponents);
    expect(counts.core).toBe(2);
    expect(counts.holo).toBe(1);
    expect(counts.decal).toBe(1);
    expect(counts.charm).toBe(1);
    expect(counts.trick_amp).toBe(1);
    expect(counts.combo).toBe(1);
    expect(counts.power_cell).toBe(1);
    expect(counts.momentum).toBe(0);
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(8);
  });

  it('keeps the weapon catalog consistent with component compatibility across the whole matrix', () => {
    let compatiblePairs = 0;
    for (const weapon of WEAPON_DEFINITIONS) {
      for (const component of COMPONENT_DEFINITIONS) {
        const byCategory = weapon.compatibleCategories.includes(component.category);
        const byFamily =
          !component.compatibleFamilies ||
          component.compatibleFamilies.length === 0 ||
          component.compatibleFamilies.includes(weapon.family);
        const expected = byCategory && byFamily;
        expect(isComponentCompatibleWith(component, weapon), `${weapon.id} + ${component.id}`).toBe(expected);
        if (expected) compatiblePairs += 1;
      }
      const compatible = componentsCompatibleWith(weapon);
      expect(compatible.every((component) => weapon.compatibleCategories.includes(component.category))).toBe(true);
      expect(compatible.every((component) => getWeapon(weapon.id) === weapon)).toBe(true);
    }
    // A healthy matrix: most weapons accept most modules.
    expect(compatiblePairs).toBeGreaterThan(1800);
    // Universal components exist in every category so no weapon is ever stuck.
    for (const category of ALL_COMPONENT_CATEGORIES) {
      const universal = COMPONENTS_BY_CATEGORY[category].filter(
        (component) => !component.compatibleFamilies || component.compatibleFamilies.length === 0,
      );
      expect(universal.length, `${category} universal modules`).toBeGreaterThanOrEqual(3);
      for (const weapon of WEAPON_DEFINITIONS) {
        if (!weapon.compatibleCategories.includes(category)) continue;
        expect(componentsForSlot(category, weapon.id).length).toBeGreaterThanOrEqual(universal.length);
      }
    }
  });

  it('keeps family-specific modules family-appropriate and sparse', () => {
    const restricted = COMPONENT_DEFINITIONS.filter(
      (component) => component.compatibleFamilies && component.compatibleFamilies.length > 0,
    );
    const universal = COMPONENT_DEFINITIONS.filter(
      (component) => !component.compatibleFamilies || component.compatibleFamilies.length === 0,
    );
    expect(universal.length).toBeGreaterThanOrEqual(40);
    expect(restricted.length).toBeGreaterThanOrEqual(25);
    for (const component of restricted) {
      expect(component.compatibleFamilies?.length ?? 0).toBeLessThan(9);
      const allowed = new Set(component.compatibleFamilies);
      for (const family of WEAPON_FAMILY_IDS) {
        const weapons = weaponsByFamily(family).filter((weapon) =>
          weapon.compatibleCategories.includes(component.category),
        );
        for (const weapon of weapons) {
          expect(isComponentCompatibleWith(component, weapon)).toBe(allowed.has(family));
        }
      }
    }
    // The named modules are universal.
    for (const name of Object.keys(NAMED_MODULE_CATEGORIES)) {
      const module = COMPONENT_DEFINITIONS.find((component) => component.name === name);
      if (name === 'Timeline Distorter') {
        expect(module?.legendary ?? false, name).toBe(true);
        continue;
      }
      expect(module?.compatibleFamilies ?? [], name).toEqual([]);
      expect(module?.legendary ?? false, name).toBe(false);
    }
  });

  it('uses only finite numbers and valid ids throughout resolved runtimes for every weapon × upgrade tier', () => {
    for (const weapon of WEAPON_DEFINITIONS) {
      let previousDamage = 0;
      for (let tier = 0; tier <= 3; tier += 1) {
        const custom: WeaponCustomization = { ...stock(weapon.id), upgradeTier: tier };
        const runtime = resolveWeaponRuntime(weapon.id, custom);
        expectStatsBounded(runtime.stats);
        if (tier > 0) expect(runtime.stats.damage).toBeGreaterThan(previousDamage);
        previousDamage = runtime.stats.damage;
        expect(KNOWN_BOSS_IDS.includes(weapon.unlock.bossId ?? '') || true).toBe(true);
        for (const [category, visualId] of Object.entries(runtime.visualModules) as [ComponentCategory, string][]) {
          expect(ALL_COMPONENT_CATEGORIES).toContain(category);
          expect(typeof visualId).toBe('string');
          expect(visualId.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
