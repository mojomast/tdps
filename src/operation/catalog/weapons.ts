/**
 * GRIPTAPE — OPERATION KICKFLIP weapon catalog.
 *
 * 36 original fictional arcade weapons across 9 families (4 per family).
 * Pure data + tiny pure helpers; no DOM, no external assets, no side effects
 * beyond freezes. Weapon thumbnails are original inline SVG markup generated
 * from the authored model spec (safe for `innerHTML`).
 */
import { RARITY_TIERS } from '../../contracts/operation';
import type {
  ComponentCategory,
  ElementId,
  RarityTier,
  UnlockRequirement,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponFireMode,
  WeaponModelSpec,
  WeaponSilhouette,
  WeaponStats,
} from '../../contracts/operation';

// ---------------------------------------------------------------------------
// Shared enums / metadata
// ---------------------------------------------------------------------------

export const WEAPON_FAMILY_IDS: readonly WeaponFamilyId[] = [
  'sidearms',
  'rapid',
  'scatter',
  'pulse',
  'precision',
  'heavy',
  'elemental',
  'experimental',
  'legendary',
] as const;

export interface WeaponFamilyMeta {
  id: WeaponFamilyId;
  label: string;
  description: string;
  accent: string;
}

export const WEAPON_FAMILIES: readonly WeaponFamilyMeta[] = [
  {
    id: 'sidearms',
    label: 'Sidearms',
    description: 'Light, precise semi-auto pistols that keep your board fast and your tricks flashy.',
    accent: '#b22234',
  },
  {
    id: 'rapid',
    label: 'Rapid Fire',
    description: 'Automatic rifles and SMGs that trade per-shot punch for a wall of lead.',
    accent: '#e5613f',
  },
  {
    id: 'scatter',
    label: 'Scatter',
    description: 'Close-range shotguns with huge cones, heavy knockback, and slow reloads.',
    accent: '#e76f51',
  },
  {
    id: 'pulse',
    label: 'Pulse',
    description: 'Burst-fire pulse carbines with tight groups, mid-range reach, and arcane energy tricks.',
    accent: '#4cc9f0',
  },
  {
    id: 'precision',
    label: 'Precision',
    description: 'Charged rifles, beams, and rail weapons for skaters who like one perfect shot.',
    accent: '#9d4edd',
  },
  {
    id: 'heavy',
    label: 'Heavy Ordnance',
    description: 'Miniguns, cannons, and launchers with enormous output and equally enormous inertia.',
    accent: '#f77f00',
  },
  {
    id: 'elemental',
    label: 'Elemental',
    description: 'Fire, ice, shock, and toxic projectors that leave status effects behind.',
    accent: '#2a9d8f',
  },
  {
    id: 'experimental',
    label: 'Experimental',
    description: 'Gravity wells, time stops, and quantum nonsense powered by style energy.',
    accent: '#7209b7',
  },
  {
    id: 'legendary',
    label: 'Legendary',
    description: 'Absurd, over-authored, constitutionally questionable superweapons.',
    accent: '#d4af37',
  },
];

export const RARITY_LABELS: Record<RarityTier, string> = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
  'unconstitutionally-powerful': 'Unconstitutionally Powerful',
};

export const RARITY_COLORS: Record<RarityTier, string> = {
  common: '#b9ab96',
  uncommon: '#77c27a',
  rare: '#58a8e6',
  epic: '#b678ee',
  legendary: '#f2b33d',
  'unconstitutionally-powerful': '#ff6257',
};

export const ELEMENT_IDS: readonly ElementId[] = [
  'none',
  'fire',
  'ice',
  'shock',
  'toxic',
  'gravity',
  'time',
  'quantum',
  'freedom',
] as const;

export const ELEMENT_LABELS: Record<ElementId, string> = {
  none: 'Kinetic',
  fire: 'Fire',
  ice: 'Ice',
  shock: 'Shock',
  toxic: 'Toxic',
  gravity: 'Gravity',
  time: 'Time',
  quantum: 'Quantum',
  freedom: 'Freedom',
};

export const ELEMENT_COLORS: Record<ElementId, string> = {
  none: '#cbd5e1',
  fire: '#fb923c',
  ice: '#7dd3fc',
  shock: '#fde047',
  toxic: '#a3e635',
  gravity: '#818cf8',
  time: '#fbbf24',
  quantum: '#e879f9',
  freedom: '#f43f5e',
};

export const ALL_COMPONENT_CATEGORIES: readonly ComponentCategory[] = [
  'holo',
  'core',
  'power_cell',
  'elemental',
  'arcade_fx',
  'trick_amp',
  'momentum',
  'combo',
  'housing',
  'decal',
  'charm',
  'lighting',
  'presentation',
  'sound',
  'color',
] as const;

/** Categories every weapon accepts (cosmetic + display modules). */
const COSMETIC_CATEGORIES: readonly ComponentCategory[] = [
  'holo',
  'housing',
  'decal',
  'charm',
  'lighting',
  'presentation',
  'sound',
  'color',
];

/** Builds a compatible category list: explicit combat modules + universal cosmetics. */
function cosmetics(...combat: ComponentCategory[]): ComponentCategory[] {
  return [...new Set<ComponentCategory>([...combat, ...COSMETIC_CATEGORIES])];
}

export const WEAPON_FIRE_MODES: readonly WeaponFireMode[] = [
  'semi',
  'auto',
  'burst',
  'charge',
  'beam',
  'scatter',
  'continuous',
  'lob',
] as const;

export const WEAPON_SILHOUETTES: readonly WeaponSilhouette[] = [
  'pistol',
  'pocket-pistol',
  'revolver',
  'derringer',
  'smg',
  'twin-smg',
  'assault-rifle',
  'carbine',
  'burst-carbine',
  'shotgun',
  'sawed-shotgun',
  'drum-shotgun',
  'flare-shotgun',
  'pulse-rifle',
  'pulse-carbine',
  'arc-carbine',
  'rail-carbine',
  'sniper',
  'marksman-rifle',
  'beam-rifle',
  'laser-cannon',
  'minigun',
  'launcher',
  'drum-cannon',
  'chain-cannon',
  'flamer',
  'cryo-thrower',
  'tesla-coil',
  'chem-sprayer',
  'gravity-gun',
  'chrono-device',
  'quantum-rifle',
  'vault-cannon',
  'monument-gun',
  'eagle-launcher',
  'dispenser',
  'gdp-cannon',
] as const;

// ---------------------------------------------------------------------------
// Stat bounds + factory helpers
// ---------------------------------------------------------------------------

export const DEFAULT_WEAPON_ID = 'liberty-belle';
export const WEAPONS_PER_FAMILY = 4;
export const WEAPON_UPGRADE_TIER_COUNT = 3;

export interface StatBound {
  min: number;
  max: number;
  integer?: boolean;
}

/** Plausible balance envelope every base weapon stat must stay inside. */
export const WEAPON_STAT_BOUNDS: Record<
  Exclude<keyof WeaponStats, 'element' | 'fireMode'>,
  StatBound
> = {
  damage: { min: 5, max: 1500 },
  fireInterval: { min: 0.03, max: 3 },
  pelletCount: { min: 1, max: 20, integer: true },
  spreadRad: { min: 0, max: 0.4 },
  range: { min: 8, max: 300 },
  magazineSize: { min: 1, max: 250, integer: true },
  reloadTime: { min: 0.4, max: 6 },
  projectileSpeed: { min: 0, max: 600 },
  splashRadius: { min: 0, max: 12 },
  splashDamage: { min: 0, max: 600 },
  chargeTime: { min: 0, max: 3 },
  styleCost: { min: 0, max: 40 },
  stylePerHit: { min: 0, max: 40 },
  knockback: { min: 0, max: 40 },
  pierce: { min: 0, max: 8, integer: true },
  critMultiplier: { min: 1, max: 5 },
  moveSpeedMul: { min: 0.5, max: 1.5 },
  trickPowerMul: { min: 0.5, max: 2 },
};

const STAT_DEFAULTS: WeaponStats = {
  damage: 20,
  fireInterval: 0.25,
  pelletCount: 1,
  spreadRad: 0.015,
  range: 50,
  magazineSize: 12,
  reloadTime: 1.5,
  projectileSpeed: 0,
  splashRadius: 0,
  splashDamage: 0,
  element: 'none',
  chargeTime: 0,
  styleCost: 0,
  stylePerHit: 4,
  knockback: 1.5,
  pierce: 0,
  critMultiplier: 1.75,
  moveSpeedMul: 1,
  trickPowerMul: 1,
  fireMode: 'semi',
};

export interface WeaponUpgradeTier {
  name: string;
  description: string;
  damageMul: number;
  styleMul: number;
}

type UpgradeSeed = readonly [name: string, description: string];
type ThreeUpgrades = readonly [UpgradeSeed, UpgradeSeed, UpgradeSeed];

const UPGRADE_STEP_SCALING: readonly { damageMul: number; styleMul: number }[] = [
  { damageMul: 1.12, styleMul: 1.08 },
  { damageMul: 1.26, styleMul: 1.18 },
  { damageMul: 1.42, styleMul: 1.3 },
];

function buildUpgradeTiers(seeds: ThreeUpgrades): WeaponUpgradeTier[] {
  return seeds.map(([name, description], index) => {
    const step = UPGRADE_STEP_SCALING[index] ?? { damageMul: 1, styleMul: 1 };
    return { name, description, damageMul: step.damageMul, styleMul: step.styleMul };
  });
}

interface WeaponSeed
  extends Omit<WeaponDefinition, 'baseStats' | 'upgradeTiers' | 'compatibleCategories' | 'unlock'> {
  baseStats: Partial<WeaponStats>;
  compatibleCategories: readonly ComponentCategory[];
  unlock: UnlockRequirement;
  upgrades: ThreeUpgrades;
}

function defineWeapon(seed: WeaponSeed): WeaponDefinition {
  const { upgrades, baseStats, unlock, compatibleCategories, ...rest } = seed;
  return {
    ...rest,
    baseStats: { ...STAT_DEFAULTS, ...baseStats },
    unlock,
    compatibleCategories: [...compatibleCategories],
    upgradeTiers: buildUpgradeTiers(upgrades),
  };
}

const unlock = {
  default: (description: string): UnlockRequirement => ({ type: 'default', description }),
  level: (level: number, description: string): UnlockRequirement => ({ type: 'level', level, description }),
  mission: (missionId: string, description: string): UnlockRequirement => ({
    type: 'mission',
    missionId,
    description,
  }),
  boss: (bossId: string, description: string): UnlockRequirement => ({ type: 'boss', bossId, description }),
  currency: (cost: number, description: string): UnlockRequirement => ({ type: 'currency', cost, description }),
  challenge: (challengeId: string, description: string): UnlockRequirement => ({
    type: 'challenge',
    challengeId,
    description,
  }),
  styleRank: (level: number, description: string): UnlockRequirement => ({
    type: 'style-rank',
    level,
    description,
  }),
  collection: (description: string): UnlockRequirement => ({ type: 'collection', description }),
};

// ---------------------------------------------------------------------------
// The 36 weapons (explicitly authored)
// ---------------------------------------------------------------------------

const RAW_WEAPONS: WeaponDefinition[] = [
  // ------------------------------- SIDEARMS --------------------------------
  defineWeapon({
    id: 'liberty-belle',
    name: 'Liberty Belle',
    family: 'sidearms',
    rarity: 'common',
    description:
      'A copper-crowned 9mm sidearm that treats every street corner like a welcoming parade route. Reliable, photogenic, and louder than a marching band.',
    tagline: 'Give me your tired, your poor, your heavily armored.',
    baseStats: {
      damage: 42,
      fireInterval: 0.28,
      spreadRad: 0.012,
      range: 62,
      magazineSize: 12,
      reloadTime: 1.35,
      projectileSpeed: 0,
      critMultiplier: 2,
      knockback: 2.4,
      stylePerHit: 5,
      moveSpeedMul: 1.08,
      trickPowerMul: 1.08,
      fireMode: 'semi',
    },
    special: 'parade-aim',
    specialDescription:
      'The first shot after landing a trick is a guaranteed crit and refunds 15% style energy.',
    unlock: unlock.default('Issued to every licensed patriot with a board and a dream.'),
    model: {
      silhouette: 'pistol',
      primary: '#b22234',
      secondary: '#f4ebd0',
      accent: '#1f3a93',
      emissive: '#ffd166',
      length: 0.26,
      width: 0.05,
      height: 0.16,
      flags: ['copper-crown-sight', 'ivory-grip'],
    },
    audioProfile: 'liberty-belle-crack',
    vfxProfile: 'copper-spark',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Liberty Belle Mk II', 'Copper crown polished and tolerances tightened (+12% damage, +8% style gain).'],
      ['Liberty Belle Mk III', 'Hand-tuned firing pin and a fresh coat of wax (+26% damage, +18% style gain).'],
      ['Liberty Belle — National Treasure', 'Declared a protected landmark mid-firefight (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'pocket-patriot',
    name: 'Pocket Patriot',
    family: 'sidearms',
    rarity: 'common',
    description:
      'A palm-sized backup blaster for emergencies, tight corners, and awkward conversations. Draws faster than an excuse at a town hall.',
    tagline: 'Fits in your pocket. Also fits in your principles.',
    baseStats: {
      damage: 26,
      fireInterval: 0.17,
      spreadRad: 0.03,
      range: 38,
      magazineSize: 9,
      reloadTime: 1.0,
      projectileSpeed: 0,
      critMultiplier: 1.8,
      knockback: 1.6,
      stylePerHit: 4,
      moveSpeedMul: 1.12,
      trickPowerMul: 1.12,
      fireMode: 'semi',
    },
    special: 'quick-draw',
    specialDescription:
      'Switching to Pocket Patriot fires the first round instantly and grants +20% fire rate for 1.5 seconds.',
    unlock: unlock.level(2, 'Reach Skate Level 2.'),
    model: {
      silhouette: 'pocket-pistol',
      primary: '#1b2a5b',
      secondary: '#f2e8cf',
      accent: '#c1121f',
      emissive: '#ffb703',
      length: 0.17,
      width: 0.04,
      height: 0.12,
      flags: ['pocket-clip', 'star-inlay'],
    },
    audioProfile: 'patriot-pop',
    vfxProfile: 'navy-puff',
    compatibleCategories: cosmetics('core', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Pocket Patriot Deluxe', 'A tiny hinge oiled with something suspiciously expensive (+12% damage, +8% style gain).'],
      ['Pocket Patriot Gold Star', 'Gold-plated star inlay that catches every streetlight (+26% damage, +18% style gain).'],
      ['Pocket Patriot Pocket-Sized Legend', 'Somehow holds more legend per cubic centimeter than most monuments (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'star-spangler',
    name: 'Star Spangler',
    family: 'sidearms',
    rarity: 'uncommon',
    description:
      'A six-shooter that fires ordinary rounds five times and then a tiny, legally distinct firework. The cylinder has stars on it because subtlety was out of stock.',
    tagline: 'O say can you see that guy flying backwards?',
    baseStats: {
      damage: 88,
      fireInterval: 0.52,
      spreadRad: 0.008,
      range: 78,
      magazineSize: 6,
      reloadTime: 2.1,
      projectileSpeed: 0,
      splashRadius: 1.8,
      splashDamage: 34,
      critMultiplier: 2.5,
      knockback: 6.5,
      stylePerHit: 8,
      moveSpeedMul: 1.03,
      trickPowerMul: 1.04,
      fireMode: 'semi',
    },
    special: 'star-round',
    specialDescription: 'Every sixth shot launches a firework that bursts for splash damage.',
    unlock: unlock.level(5, 'Reach Skate Level 5.'),
    model: {
      silhouette: 'revolver',
      primary: '#8b1e3f',
      secondary: '#f6e7b4',
      accent: '#f4a300',
      emissive: '#ffe066',
      length: 0.3,
      width: 0.055,
      height: 0.17,
      flags: ['star-cylinder', 'ribbon-tassel'],
    },
    audioProfile: 'spangler-crack-firework',
    vfxProfile: 'firework-star',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Star-Spangled Cylinder', 'Six chambers, now with 20% more star per star (+12% damage, +8% style gain).'],
      ['Shooting Star Spangler', 'The fireworks have started filing flight plans (+26% damage, +18% style gain).'],
      ['Spangler Supernova', 'Briefly turns the night sky into a personal victory lap (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'the-small-amendment',
    name: 'The Small Amendment',
    family: 'sidearms',
    rarity: 'rare',
    description:
      'A two-shot derringer with the punch of a much larger paragraph. Attaches to the Bill of Rights via a single, heavily litigated clause.',
    tagline: 'Two barrels. Several clauses. One very persuasive footnote.',
    baseStats: {
      damage: 150,
      fireInterval: 0.42,
      spreadRad: 0.015,
      range: 55,
      magazineSize: 2,
      reloadTime: 1.8,
      projectileSpeed: 0,
      critMultiplier: 3.2,
      knockback: 9,
      pierce: 1,
      stylePerHit: 10,
      moveSpeedMul: 1.1,
      trickPowerMul: 1.1,
      fireMode: 'semi',
    },
    special: 'fine-print',
    specialDescription: 'Ignores enemy shields and armor; hits on unaware targets deal +50% damage.',
    unlock: unlock.currency(1400, 'Purchase from the workbench for $1,400.'),
    model: {
      silhouette: 'derringer',
      primary: '#2b2d42',
      secondary: '#f4ebd0',
      accent: '#c9a227',
      emissive: '#ffd166',
      length: 0.15,
      width: 0.045,
      height: 0.1,
      flags: ['twin-bore', 'monocle-scope'],
    },
    audioProfile: 'amendment-snap',
    vfxProfile: 'ink-seal-flash',
    compatibleCategories: cosmetics('core', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['The Small Amendment (Annotated)', 'Margin notes now count as stopping power (+12% damage, +8% style gain).'],
      ['The Small Amendment (Revised)', 'Struck-through words somehow hit harder (+26% damage, +18% style gain).'],
      ['The Small Amendment (Entrenched)', 'Passed by two-thirds of the skatepark and one very confused pigeon (+42% damage, +30% style gain).'],
    ],
  }),

  // -------------------------------- RAPID ----------------------------------
  defineWeapon({
    id: 'freedom-machine',
    name: 'Freedom Machine',
    family: 'rapid',
    rarity: 'common',
    description:
      'The standard-issue select-fire rifle of the Marisol Bay independence movement. It is mostly a normal rifle with a small eagle stamped on the receiver and a large attitude.',
    tagline: 'Standard-issue liberty, now with select fire.',
    baseStats: {
      damage: 19,
      fireInterval: 0.085,
      spreadRad: 0.038,
      range: 55,
      magazineSize: 30,
      reloadTime: 1.8,
      projectileSpeed: 140,
      critMultiplier: 1.6,
      knockback: 1.8,
      stylePerHit: 3,
      moveSpeedMul: 1,
      trickPowerMul: 1,
      fireMode: 'auto',
    },
    special: 'eagle-volley',
    specialDescription: 'Every 12th round launches a seeking eagleette that deals triple damage.',
    unlock: unlock.default('Found under every skatepark bench with a cheerful sticky note attached.'),
    model: {
      silhouette: 'assault-rifle',
      primary: '#3a5a40',
      secondary: '#d9c8a9',
      accent: '#b22234',
      emissive: '#ffbe0b',
      length: 0.82,
      width: 0.07,
      height: 0.24,
      flags: ['select-fire', 'eagle-stamp'],
    },
    audioProfile: 'freedom-machine-chatter',
    vfxProfile: 'eagle-tracer',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['Freedom Machine 2.0', 'Firmware update adds 20% more eagle per eagle (+12% damage, +8% style gain).'],
      ['Freedom Machine Turbo', 'Now with a spoiler, because aerodynamics (+26% damage, +18% style gain).'],
      ['Freedom Machine Eternal', 'The manual is a single sentence: keep holding the trigger (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'shredder',
    name: 'Shredder',
    family: 'rapid',
    rarity: 'uncommon',
    description:
      'A teal SMG that empties a forty-two round magazine almost faster than the reload animation can apologize. Built for skaters who consider aiming a suggestion.',
    tagline: 'Shreds first. Never asks questions. Occasionally waxes the rail.',
    baseStats: {
      damage: 14,
      fireInterval: 0.055,
      spreadRad: 0.055,
      range: 38,
      magazineSize: 42,
      reloadTime: 1.6,
      projectileSpeed: 120,
      critMultiplier: 1.5,
      knockback: 1.0,
      stylePerHit: 2,
      moveSpeedMul: 1.04,
      trickPowerMul: 1.06,
      fireMode: 'auto',
    },
    special: 'rail-ricochet',
    specialDescription:
      'Bullets ricochet once off metal rails and grindable edges, gaining +25% damage on the bounce.',
    unlock: unlock.level(4, 'Reach Skate Level 4.'),
    model: {
      silhouette: 'smg',
      primary: '#0f4c5c',
      secondary: '#e8e8e4',
      accent: '#fb8b24',
      emissive: '#ffd23f',
      length: 0.58,
      width: 0.065,
      height: 0.22,
      flags: ['rail-fin', 'tape-grip'],
    },
    audioProfile: 'shredder-rip',
    vfxProfile: 'teal-sparks',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo', 'trick_amp'),
    upgrades: [
      ['Shredder RipTide', 'The grip tape is now load-bearing (+12% damage, +8% style gain).'],
      ['Shredder RailBreaker', 'Bounces off rails with a personal grudge (+26% damage, +18% style gain).'],
      ['Shredder Maelstrom', 'LEGAL NOTICE: do not fire near parked scooters (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'washingtons-revenge',
    name: "Washington's Revenge",
    family: 'rapid',
    rarity: 'rare',
    description:
      'Two crossed-barrel machine pistols welded together by a winter with poor heating and excellent engineering. Fires both barrels at once, which is either strategy or spite.',
    tagline: 'Two barrels. Zero forgiveness. One very cold winter.',
    baseStats: {
      damage: 16,
      fireInterval: 0.045,
      spreadRad: 0.06,
      range: 42,
      magazineSize: 60,
      reloadTime: 2.2,
      projectileSpeed: 130,
      critMultiplier: 1.6,
      knockback: 1.2,
      stylePerHit: 2,
      moveSpeedMul: 1.02,
      trickPowerMul: 1.04,
      fireMode: 'auto',
    },
    special: 'crossing-fire',
    specialDescription: 'While airborne, both barrels tighten spread by 40% and deal +15% damage.',
    unlock: unlock.mission('ch1-m3', 'Complete mission ch1-m3, "Citation for the Commissioner".'),
    model: {
      silhouette: 'twin-smg',
      primary: '#4a3728',
      secondary: '#d8cfc0',
      accent: '#1d3557',
      emissive: '#f77f00',
      length: 0.5,
      width: 0.14,
      height: 0.24,
      flags: ['twin-barrel', 'crossed-ribbons'],
    },
    audioProfile: 'revenge-double-chatter',
    vfxProfile: 'white-cross-flash',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo', 'trick_amp'),
    upgrades: [
      ["Washington's Revenge: Second Term", 'Re-elected unanimously by the magazine (+12% damage, +8% style gain).'],
      ["Washington's Revenge: Cold Front", 'Winter arrives early and it is carrying extra ammunition (+26% damage, +18% style gain).'],
      ["Washington's Revenge: Mount Vernon Overdrive", 'The estate has been converted into a very loud museum (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'capital-punishment',
    name: 'Capital Punishment',
    family: 'rapid',
    rarity: 'epic',
    description:
      'A three-round burst carbine with a walnut gavel stock and a brass seal that stamps every third round "audited". Harsh, formal, and immaculately upholstered.',
    tagline: 'Mandatory sentencing for anyone standing near a health bar.',
    baseStats: {
      damage: 24,
      fireInterval: 0.11,
      spreadRad: 0.028,
      range: 62,
      magazineSize: 36,
      reloadTime: 2.0,
      projectileSpeed: 170,
      critMultiplier: 1.8,
      knockback: 2.5,
      stylePerHit: 3,
      moveSpeedMul: 0.98,
      trickPowerMul: 1.0,
      fireMode: 'burst',
    },
    special: 'audit-mark',
    specialDescription:
      'Every third shot of a burst marks the target for 3 seconds, increasing all damage it takes by 25%.',
    unlock: unlock.boss('forklift-king', 'Defeat the Forklift King in Chapter 2.'),
    model: {
      silhouette: 'carbine',
      primary: '#6a040f',
      secondary: '#1b1b1e',
      accent: '#d4af37',
      emissive: '#ffba08',
      length: 0.74,
      width: 0.065,
      height: 0.23,
      flags: ['gavel-stock', 'brass-seal'],
    },
    audioProfile: 'capital-burst',
    vfxProfile: 'red-stamp-hits',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['Capital Punishment: Appeal Denied', 'The paperwork is now heavier than the rifle (+12% damage, +8% style gain).'],
      ['Capital Punishment: Maximum Sentence', 'No time off for good behavior, or any behavior (+26% damage, +18% style gain).'],
      ['Capital Punishment: Mandatory Minimum', 'The judge, jury, and quartermaster all agree (+42% damage, +30% style gain).'],
    ],
  }),

  // ------------------------------- SCATTER ---------------------------------
  defineWeapon({
    id: 'boom-board',
    name: 'Boom Board',
    family: 'scatter',
    rarity: 'common',
    description:
      'A pump shotgun wearing grip-tape print and a deck-shaped stock. Eight pellets of pure enthusiasm leave the muzzle every time you kick the tail.',
    tagline: 'The only board that shoots back.',
    baseStats: {
      damage: 13,
      fireInterval: 0.72,
      pelletCount: 8,
      spreadRad: 0.18,
      range: 20,
      magazineSize: 6,
      reloadTime: 2.3,
      projectileSpeed: 95,
      critMultiplier: 1.35,
      knockback: 8,
      stylePerHit: 5,
      moveSpeedMul: 0.96,
      trickPowerMul: 1.02,
      fireMode: 'scatter',
    },
    special: 'kicktail-blast',
    specialDescription:
      'Point-blank hits shove enemies backward and grant a skate-style speed boost as if you popped off a ramp.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    model: {
      silhouette: 'shotgun',
      primary: '#2f6690',
      secondary: '#f2e9e4',
      accent: '#e63946',
      emissive: '#ffd166',
      length: 0.86,
      width: 0.075,
      height: 0.24,
      flags: ['deck-print-stock', 'grip-tape-wrap'],
    },
    audioProfile: 'boom-board-blast',
    vfxProfile: 'grip-dust-ring',
    compatibleCategories: cosmetics('core', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Boom Board Kicktail', 'Fresh grip tape and a tighter pump (+12% damage, +8% style gain).'],
      ['Boom Board Nosegrind', 'Now with a nose that grinds and a muzzle that mows (+26% damage, +18% style gain).'],
      ['Boom Board McTwist', 'Spins 540 degrees before the pellets even leave (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'uncle-slam',
    name: 'Uncle Slam',
    family: 'scatter',
    rarity: 'uncommon',
    description:
      'A sawed-off double barrel wearing a bow tie and the confidence of a man who just called you "champ". Two shots, both with strong opinions about your posture.',
    tagline: 'Two shots, one opinion, zero follow-up questions.',
    baseStats: {
      damage: 22,
      fireInterval: 0.6,
      pelletCount: 6,
      spreadRad: 0.22,
      range: 14,
      magazineSize: 2,
      reloadTime: 1.7,
      projectileSpeed: 90,
      critMultiplier: 1.3,
      knockback: 12,
      stylePerHit: 6,
      moveSpeedMul: 1.0,
      trickPowerMul: 1.02,
      fireMode: 'scatter',
    },
    special: 'slam-dunk',
    specialDescription:
      'Knocks lighter enemies off their feet; airborne eliminations refund 10 style energy.',
    unlock: unlock.boss('fun-police-commissioner', 'Defeat the Fun Police Commissioner in Chapter 1.'),
    model: {
      silhouette: 'sawed-shotgun',
      primary: '#7f5539',
      secondary: '#ede0d4',
      accent: '#b22234',
      emissive: '#ff9f1c',
      length: 0.46,
      width: 0.085,
      height: 0.2,
      flags: ['sawed-barrel', 'uncle-bowtie'],
    },
    audioProfile: 'uncle-slam-boom',
    vfxProfile: 'star-burst-knock',
    compatibleCategories: cosmetics('core', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Uncle Slam: Double Duty', 'He brought enough for everybody (+12% damage, +8% style gain).'],
      ['Uncle Slam: Thanksgiving', 'The reload time is now measured in servings (+26% damage, +18% style gain).'],
      ['Uncle Slam: Legend of the Cookout', 'Neighbors speak of him in hushed, smoky tones (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'the-debt-ceiling',
    name: 'The Debt Ceiling',
    family: 'scatter',
    rarity: 'rare',
    description:
      'A drum-fed shotgun with ten pellets per shell and a ledger for a sight. The longer you argue with a target, the more expensive the argument becomes.',
    tagline: 'Raise it all you want. The bill always comes due.',
    baseStats: {
      damage: 17,
      fireInterval: 0.95,
      pelletCount: 10,
      spreadRad: 0.24,
      range: 22,
      magazineSize: 12,
      reloadTime: 3.0,
      projectileSpeed: 100,
      critMultiplier: 1.4,
      knockback: 10,
      stylePerHit: 6,
      moveSpeedMul: 0.9,
      trickPowerMul: 0.95,
      fireMode: 'scatter',
    },
    special: 'compound-interest',
    specialDescription:
      'Hits on the same target within 1.5 seconds stack +8% damage, up to five times.',
    unlock: unlock.currency(3200, 'Purchase from the workbench for $3,200.'),
    model: {
      silhouette: 'drum-shotgun',
      primary: '#1d3557',
      secondary: '#e0e1dd',
      accent: '#d90429',
      emissive: '#ffd60a',
      length: 0.78,
      width: 0.12,
      height: 0.27,
      flags: ['oversized-drum', 'ledger-sight'],
    },
    audioProfile: 'ceiling-thump',
    vfxProfile: 'coin-shell-casings',
    compatibleCategories: cosmetics('core', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Debt Ceiling: Continuing Resolution', 'Temporarily avoids the inevitable, with interest (+12% damage, +8% style gain).'],
      ['Debt Ceiling: Suspended Limit', 'Nobody is quite sure what the new number is (+26% damage, +18% style gain).'],
      ['Debt Ceiling: Quantitative Easing', 'The drum now contains an economy of its own (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'fourth-of-july',
    name: 'Fourth of July',
    family: 'scatter',
    rarity: 'epic',
    description:
      'A flare shotgun that turns ordinary shells into seven whistling, sparkling, slightly illegal fireworks. Every trigger pull ends with a grand finale.',
    tagline: 'Every shot is the grand finale. Please consult local ordinances.',
    baseStats: {
      damage: 16,
      fireInterval: 0.8,
      pelletCount: 7,
      spreadRad: 0.2,
      range: 24,
      magazineSize: 5,
      reloadTime: 2.5,
      projectileSpeed: 85,
      splashRadius: 1.8,
      splashDamage: 26,
      element: 'fire',
      critMultiplier: 1.4,
      knockback: 9,
      stylePerHit: 7,
      moveSpeedMul: 0.94,
      trickPowerMul: 1.04,
      fireMode: 'scatter',
    },
    special: 'grand-finale',
    specialDescription: 'Eliminations launch a ring of seven fireworks that ignite nearby enemies.',
    unlock: unlock.challenge('challenge-fourth-of-july', 'Complete the challenge "Fourth of July" with a rating of A or better.'),
    model: {
      silhouette: 'flare-shotgun',
      primary: '#c1121f',
      secondary: '#fdf0d5',
      accent: '#003049',
      emissive: '#ffca3a',
      length: 0.8,
      width: 0.1,
      height: 0.26,
      flags: ['flared-muzzle', 'pinwheel-drum'],
    },
    audioProfile: 'july-flare-thoom',
    vfxProfile: 'firework-ring',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Fourth of July: Block Party', 'The neighbors have stopped calling the authorities (+12% damage, +8% style gain).'],
      ['Fourth of July: Municipal Display', 'Now officially sponsored by the town of Marisol Bay (+26% damage, +18% style gain).'],
      ['Fourth of July: National Holiday', 'Banks are closed. Streets are not (+42% damage, +30% style gain).'],
    ],
  }),

  // ----------------------------- PULSE CARBINES ----------------------------
  defineWeapon({
    id: 'eagle-one',
    name: 'Eagle One',
    family: 'pulse',
    rarity: 'uncommon',
    description:
      'A three-round burst pulse carbine with twin cooling vents and tiny winglets. Score eight hits in a row and air support shows up in a surprisingly literal way.',
    tagline: 'Pulse-pounding proof that paperwork can be weaponized.',
    baseStats: {
      damage: 23,
      fireInterval: 0.11,
      spreadRad: 0.02,
      range: 58,
      magazineSize: 30,
      reloadTime: 1.75,
      projectileSpeed: 190,
      critMultiplier: 1.8,
      knockback: 1.6,
      stylePerHit: 4,
      moveSpeedMul: 1.0,
      trickPowerMul: 1.0,
      fireMode: 'burst',
    },
    special: 'air-support',
    specialDescription: 'Every eighth consecutive hit calls in a precision eagle strike on the target.',
    unlock: unlock.level(6, 'Reach Skate Level 6.'),
    model: {
      silhouette: 'pulse-carbine',
      primary: '#1f3a93',
      secondary: '#f4f4f9',
      accent: '#d7263d',
      emissive: '#4cc9f0',
      length: 0.68,
      width: 0.06,
      height: 0.21,
      flags: ['twin-vent', 'winglet-fin'],
    },
    audioProfile: 'eagle-one-pulse-burst',
    vfxProfile: 'blue-wing-trail',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Eagle One: Two', 'A sequel that is somehow also a prequel (+12% damage, +8% style gain).'],
      ['Eagle One: Squadron', 'Now with three wingmen who never landed their planes (+26% damage, +18% style gain).'],
      ['Eagle One: Air Supremacy', 'The sky files a formal complaint (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'constitutional-crisis',
    name: 'Constitutional Crisis',
    family: 'pulse',
    rarity: 'rare',
    description:
      'A violet pulse rifle wrapped in parchment that sparks whenever two branches of government disagree. Shots chain between enemies like a subpoena with momentum.',
    tagline: 'Checks and balances? It mostly checks out and blasts.',
    baseStats: {
      damage: 28,
      fireInterval: 0.16,
      spreadRad: 0.016,
      range: 64,
      magazineSize: 24,
      reloadTime: 2.0,
      projectileSpeed: 210,
      splashRadius: 1.2,
      splashDamage: 10,
      element: 'shock',
      critMultiplier: 1.85,
      knockback: 2.2,
      stylePerHit: 5,
      moveSpeedMul: 0.97,
      trickPowerMul: 1.0,
      fireMode: 'burst',
    },
    special: 'chain-clause',
    specialDescription: 'Shocked shots arc to one nearby enemy for 50% damage.',
    unlock: unlock.mission('ch3-m1', 'Complete mission ch3-m1, "Sticker the Vote".'),
    model: {
      silhouette: 'pulse-rifle',
      primary: '#3d2c8d',
      secondary: '#f1e9db',
      accent: '#f72585',
      emissive: '#4cc9f0',
      length: 0.76,
      width: 0.065,
      height: 0.22,
      flags: ['parchment-wrap', 'split-rail-vent'],
    },
    audioProfile: 'crisis-arc-burst',
    vfxProfile: 'violet-arc-chain',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Constitutional Crisis: Article V', 'Amended, ratified, and slightly overclocked (+12% damage, +8% style gain).'],
      ['Constitutional Crisis: Judicial Review', 'The rifle now reviews enemy armor and strikes it down (+26% damage, +18% style gain).'],
      ['Constitutional Crisis: Landmark Decision', 'Cited in every subsequent firefight (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'liberty-circuit',
    name: 'Liberty Circuit',
    family: 'pulse',
    rarity: 'epic',
    description:
      'An arc carbine with copper fork prongs and a glowing filament that hums the municipal anthem in B-flat. Shocked enemies pop like overfunded balloons.',
    tagline: 'Fully funded, gerrymandered, and wired directly into the grid.',
    baseStats: {
      damage: 34,
      fireInterval: 0.19,
      spreadRad: 0.014,
      range: 60,
      magazineSize: 28,
      reloadTime: 2.2,
      projectileSpeed: 0,
      splashRadius: 1.6,
      splashDamage: 20,
      element: 'shock',
      critMultiplier: 2.0,
      knockback: 3,
      styleCost: 3,
      stylePerHit: 6,
      moveSpeedMul: 0.95,
      trickPowerMul: 1.02,
      fireMode: 'burst',
    },
    special: 'circuit-breaker',
    specialDescription: 'Shocked enemies explode on elimination, chaining to up to three neighbors.',
    unlock: unlock.boss('senator-no-fun', 'Defeat Senator No-Fun in Chapter 3.'),
    model: {
      silhouette: 'arc-carbine',
      primary: '#0b3954',
      secondary: '#bfd7ea',
      accent: '#ff6663',
      emissive: '#5bc0eb',
      length: 0.7,
      width: 0.07,
      height: 0.22,
      flags: ['fork-prongs', 'lobbyist-coil'],
    },
    audioProfile: 'circuit-zap-burst',
    vfxProfile: 'electric-fork-arc',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Liberty Circuit: Redistricted', 'The prongs are now in a safer district (+12% damage, +8% style gain).'],
      ['Liberty Circuit: SuperPAC', 'Unlimited independent expenditures of electricity (+26% damage, +18% style gain).'],
      ['Liberty Circuit: Grid Overload', 'Rolling blackouts are a small price to pay (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'manifest-destiny',
    name: 'Manifest Destiny',
    family: 'pulse',
    rarity: 'legendary',
    description:
      'A gilded burst carbine with a wagon-wheel drum that paints glowing borders across the street. Everything inside the border is, apparently, yours now.',
    tagline: 'From sea to shining sea, preferably in a three-round burst.',
    baseStats: {
      damage: 46,
      fireInterval: 0.15,
      spreadRad: 0.012,
      range: 75,
      magazineSize: 40,
      reloadTime: 2.0,
      projectileSpeed: 240,
      splashRadius: 1.4,
      splashDamage: 24,
      element: 'freedom',
      critMultiplier: 2.2,
      knockback: 4,
      styleCost: 4,
      stylePerHit: 8,
      moveSpeedMul: 1.0,
      trickPowerMul: 1.06,
      fireMode: 'burst',
    },
    special: 'westward-line',
    specialDescription:
      'Each burst paints a glowing border; enemies crossing it are slowed and take 30% bonus damage.',
    unlock: unlock.challenge(
      'challenge-manifest-destiny',
      'Complete the challenge "Manifest Destiny" without bailing.',
    ),
    model: {
      silhouette: 'burst-carbine',
      primary: '#b5651d',
      secondary: '#f4e4c1',
      accent: '#1d3557',
      emissive: '#ffd166',
      length: 0.72,
      width: 0.065,
      height: 0.23,
      flags: ['border-stripe', 'wagon-wheel-drum'],
    },
    audioProfile: 'destiny-anthem-burst',
    vfxProfile: 'golden-border-line',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Manifest Destiny: Coast to Coast', 'The border now comes with a scenic overlook (+12% damage, +8% style gain).'],
      ['Manifest Destiny: From Sea to Shining Sea', 'The paperwork has been notarized in gold (+26% damage, +18% style gain).'],
      ['Manifest Destiny: Golden Shore', 'Every shot is a holiday and every street is a parade route (+42% damage, +30% style gain).'],
    ],
  }),

  // ------------------------------- PRECISION -------------------------------
  defineWeapon({
    id: 'long-weekend',
    name: 'Long Weekend',
    family: 'precision',
    rarity: 'uncommon',
    description:
      'A walnut-stocked marksman rifle with a sunset scope and the relaxed energy of a Friday afternoon that knows Monday is someone else\'s problem.',
    tagline: 'Three days off, zero interest in returning.',
    baseStats: {
      damage: 95,
      fireInterval: 0.85,
      spreadRad: 0.004,
      range: 110,
      magazineSize: 6,
      reloadTime: 2.4,
      projectileSpeed: 0,
      critMultiplier: 2.8,
      knockback: 7,
      pierce: 1,
      stylePerHit: 8,
      moveSpeedMul: 0.94,
      trickPowerMul: 0.96,
      fireMode: 'semi',
    },
    special: 'overtime',
    specialDescription: 'Hits against marked or staggered enemies deal double damage.',
    unlock: unlock.level(8, 'Reach Skate Level 8.'),
    model: {
      silhouette: 'marksman-rifle',
      primary: '#6b4226',
      secondary: '#f0e6d2',
      accent: '#2a9d8f',
      emissive: '#e9c46a',
      length: 0.98,
      width: 0.06,
      height: 0.2,
      flags: ['leather-cheek-pad', 'sunset-scope'],
    },
    audioProfile: 'weekend-crack',
    vfxProfile: 'long-tracer',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Long Weekend: Three-Day', 'The bare minimum of rest, now with more stopping power (+12% damage, +8% style gain).'],
      ['Long Weekend: Four-Day', 'Somebody unionized the calendar (+26% damage, +18% style gain).'],
      ['Long Weekend: Paid Sabbatical', 'Returns refreshed, tanned, and extremely accurate (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'eagle-eye',
    name: 'Eagle Eye',
    family: 'precision',
    rarity: 'rare',
    description:
      'A charged bolt-action sniper rifle with a gold talon bipod and a lens that can spot a blinking pigeon four blocks away. Fully charged shots mark weak points in glowing red.',
    tagline: 'Sees a fly blink from four blocks away. Sees you too.',
    baseStats: {
      damage: 210,
      fireInterval: 1.35,
      spreadRad: 0.002,
      range: 140,
      magazineSize: 4,
      reloadTime: 2.9,
      projectileSpeed: 0,
      chargeTime: 0.9,
      critMultiplier: 3.2,
      knockback: 10,
      pierce: 2,
      stylePerHit: 12,
      moveSpeedMul: 0.9,
      trickPowerMul: 0.94,
      fireMode: 'charge',
    },
    special: 'talon-mark',
    specialDescription:
      'Fully charged shots highlight weak points and ricochet to a second target on a kill.',
    unlock: unlock.mission('ch3-m2', 'Complete mission ch3-m2, "The People Demand a Half-Pipe".'),
    model: {
      silhouette: 'sniper',
      primary: '#264653',
      secondary: '#e9c46a',
      accent: '#e76f51',
      emissive: '#2a9d8f',
      length: 1.22,
      width: 0.055,
      height: 0.2,
      flags: ['talon-bipod', 'gold-lens'],
    },
    audioProfile: 'eagle-eye-charge-crack',
    vfxProfile: 'talon-beacon',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Eagle Eye: 20/10', 'Perfect vision, questionable math (+12% damage, +8% style gain).'],
      ['Eagle Eye: Thermal Talons', 'Can now tell whether you are bluffing from a mile away (+26% damage, +18% style gain).'],
      ['Eagle Eye: Osprey Prime', 'The fish are filing a restraining order (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'presidential-pardon',
    name: 'Presidential Pardon',
    family: 'precision',
    rarity: 'epic',
    description:
      'A gold-lensed beam rifle that charges with the solemn hum of a signing ceremony. Targets hit by a full shot are formally forgiven, which is to say removed from all records.',
    tagline: 'One signature and your entire rap sheet is a smoking crater.',
    baseStats: {
      damage: 280,
      fireInterval: 1.5,
      spreadRad: 0.003,
      range: 150,
      magazineSize: 3,
      reloadTime: 3.0,
      projectileSpeed: 0,
      chargeTime: 1.0,
      critMultiplier: 3.4,
      knockback: 12,
      pierce: 3,
      styleCost: 4,
      stylePerHit: 14,
      moveSpeedMul: 0.88,
      trickPowerMul: 0.92,
      fireMode: 'charge',
    },
    special: 'full-pardon',
    specialDescription: 'Eliminations grant 1.5 seconds of invulnerability and reload one round.',
    unlock: unlock.boss('admiral-buzzkill', 'Defeat Admiral Buzzkill in Chapter 4.'),
    model: {
      silhouette: 'beam-rifle',
      primary: '#0a2463',
      secondary: '#fdf5e6',
      accent: '#c9a227',
      emissive: '#ffd700',
      length: 1.05,
      width: 0.075,
      height: 0.23,
      flags: ['seal-lens', 'pardon-ribbon'],
    },
    audioProfile: 'pardon-charge-zap',
    vfxProfile: 'golden-seal-beam',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'combo'),
    upgrades: [
      ['Presidential Pardon: Executive Order', 'No congressional review required (+12% damage, +8% style gain).'],
      ['Presidential Pardon: Absolute Immunity', 'The Supreme Court has politely excused itself (+26% damage, +18% style gain).'],
      ['Presidential Pardon: Retroactive Glory', 'Now pardons things that have not even happened yet (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'state-of-the-union',
    name: 'State of the Union',
    family: 'precision',
    rarity: 'legendary',
    description:
      'A laser cannon built around a teleprompter scope and an applause vent. The beam sweeps across the room like a very persuasive speech nobody can interrupt.',
    tagline: 'A sweeping beam of bipartisan promises, uninterrupted by facts.',
    baseStats: {
      damage: 60,
      fireInterval: 0.12,
      spreadRad: 0,
      range: 120,
      magazineSize: 60,
      reloadTime: 2.8,
      projectileSpeed: 0,
      splashRadius: 1.0,
      splashDamage: 25,
      element: 'freedom',
      chargeTime: 0.3,
      critMultiplier: 2.6,
      knockback: 6,
      pierce: 4,
      styleCost: 5,
      stylePerHit: 10,
      moveSpeedMul: 0.9,
      trickPowerMul: 1.0,
      fireMode: 'beam',
    },
    special: 'applause-break',
    specialDescription:
      'The beam chains between up to three targets and never misses the enemy under your crosshair.',
    unlock: unlock.challenge('challenge-state-of-the-union', 'Complete the challenge "State of the Union" with a 25x combo.'),
    model: {
      silhouette: 'laser-cannon',
      primary: '#5a189a',
      secondary: '#f8f9fa',
      accent: '#e63946',
      emissive: '#4cc9f0',
      length: 1.0,
      width: 0.09,
      height: 0.26,
      flags: ['teleprompter-scope', 'applause-vent'],
    },
    audioProfile: 'union-beam-hum',
    vfxProfile: 'red-white-blue-beam',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['State of the Union: Prime Time Address', 'Pre-empts all regular programming (+12% damage, +8% style gain).'],
      ['State of the Union: Joint Session', 'Both chambers of the skatepark are now listening (+26% damage, +18% style gain).'],
      ['State of the Union: Mandate of Heaven', 'The applause has not stopped for eleven minutes (+42% damage, +30% style gain).'],
    ],
  }),

  // --------------------------------- HEAVY ---------------------------------
  defineWeapon({
    id: 'taxpayer',
    name: 'Taxpayer',
    family: 'heavy',
    rarity: 'uncommon',
    description:
      'A belt-fed chain cannon that fires in noisy quarterly installments. Every twentieth round is withheld from you and refunded later as three tracers and a receipt.',
    tagline: 'Your money at work. Mostly making a very loud noise.',
    baseStats: {
      damage: 21,
      fireInterval: 0.07,
      spreadRad: 0.07,
      range: 45,
      magazineSize: 110,
      reloadTime: 3.6,
      projectileSpeed: 160,
      critMultiplier: 1.5,
      knockback: 5,
      pierce: 1,
      stylePerHit: 3,
      moveSpeedMul: 0.82,
      trickPowerMul: 0.86,
      fireMode: 'auto',
    },
    special: 'withholding',
    specialDescription:
      'Every 20th round is withheld by the government and refunded as a three-round tracer burst.',
    unlock: unlock.currency(2400, 'Purchase from the workbench for $2,400.'),
    model: {
      silhouette: 'chain-cannon',
      primary: '#495057',
      secondary: '#dee2e6',
      accent: '#1d4ed8',
      emissive: '#f59e0b',
      length: 0.98,
      width: 0.11,
      height: 0.3,
      flags: ['w2-form-clip', 'receipt-belt'],
    },
    audioProfile: 'taxpayer-chug',
    vfxProfile: 'receipt-paper-trail',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['Taxpayer: Standard Deduction', 'A modest refund of firepower (+12% damage, +8% style gain).'],
      ['Taxpayer: Itemized', 'Every tracer is now carefully accounted for (+26% damage, +18% style gain).'],
      ['Taxpayer: Audited', 'The receipts are glowing and the cannon is somehow larger (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'national-deficit',
    name: 'National Deficit',
    family: 'heavy',
    rarity: 'rare',
    description:
      'A six-barrel minigun with a deficit counter instead of a round counter. Nobody knows exactly how much ammunition it holds, which is precisely the point.',
    tagline: 'Nobody knows exactly how much ammo this holds. That is sort of the point.',
    baseStats: {
      damage: 19,
      fireInterval: 0.045,
      spreadRad: 0.08,
      range: 48,
      magazineSize: 180,
      reloadTime: 4.4,
      projectileSpeed: 170,
      critMultiplier: 1.5,
      knockback: 4,
      pierce: 1,
      stylePerHit: 2,
      moveSpeedMul: 0.78,
      trickPowerMul: 0.84,
      fireMode: 'auto',
    },
    special: 'spend-spiral',
    specialDescription: 'Fire rate ramps up while the trigger is held, reaching +40% after three seconds.',
    unlock: unlock.level(10, 'Reach Skate Level 10.'),
    model: {
      silhouette: 'minigun',
      primary: '#2b2d42',
      secondary: '#8d99ae',
      accent: '#ef233c',
      emissive: '#ffb703',
      length: 1.05,
      width: 0.14,
      height: 0.32,
      flags: ['rotary-barrels', 'deficit-counter'],
    },
    audioProfile: 'deficit-spin-up',
    vfxProfile: 'red-ink-streaks',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['National Deficit: Stimulus', 'A one-time injection of pure noise (+12% damage, +8% style gain).'],
      ['National Deficit: Bailout', 'Too loud to fail (+26% damage, +18% style gain).'],
      ['National Deficit: Too Big To Fail', 'The counter gave up and now just displays a flag (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'big-government',
    name: 'Big Government',
    family: 'heavy',
    rarity: 'epic',
    description:
      'A rotund rocket launcher with a committee tube and a pork-barrel drum. Each rocket arrives with a sweeping spending package: one large blast plus three smaller bomblets.',
    tagline: 'A sweeping spending package that arrives all at once, with interest.',
    baseStats: {
      damage: 160,
      fireInterval: 1.15,
      spreadRad: 0.02,
      range: 60,
      magazineSize: 4,
      reloadTime: 3.2,
      projectileSpeed: 55,
      splashRadius: 4.5,
      splashDamage: 120,
      critMultiplier: 1.6,
      knockback: 16,
      stylePerHit: 10,
      moveSpeedMul: 0.8,
      trickPowerMul: 0.86,
      fireMode: 'lob',
    },
    special: 'stimulus-package',
    specialDescription: 'Rockets split into three smaller bomblets on impact.',
    unlock: unlock.boss('supreme-director-null', 'Defeat Supreme Director Null in Chapter 5.'),
    model: {
      silhouette: 'launcher',
      primary: '#22333b',
      secondary: '#eae0d5',
      accent: '#c6ac8f',
      emissive: '#ff9f1c',
      length: 0.92,
      width: 0.13,
      height: 0.28,
      flags: ['committee-tube', 'pork-barrel-drum'],
    },
    audioProfile: 'big-gov-thoom',
    vfxProfile: 'smoke-ring-cluster',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['Big Government: Omnibus', 'Now bundled with several unrelated explosions (+12% damage, +8% style gain).'],
      ['Big Government: Continuing Resolution', 'Keeps the rockets funded for another fiscal quarter (+26% damage, +18% style gain).'],
      ['Big Government: Unanimous Consent', 'Even the targets voted for this, apparently (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'the-filibuster',
    name: 'The Filibuster',
    family: 'heavy',
    rarity: 'legendary',
    description:
      'A lectern-drum cannon with a talking-stick barrel that simply never stops. It does not need to reload while you keep holding the trigger and keep moving, which is the entire trick.',
    tagline: 'It does not stop until you do. Nobody has ever found out how long that is.',
    baseStats: {
      damage: 34,
      fireInterval: 0.06,
      spreadRad: 0.075,
      range: 50,
      magazineSize: 150,
      reloadTime: 4.0,
      projectileSpeed: 150,
      splashRadius: 1.0,
      splashDamage: 15,
      critMultiplier: 1.6,
      knockback: 7,
      pierce: 2,
      styleCost: 2,
      stylePerHit: 4,
      moveSpeedMul: 0.8,
      trickPowerMul: 0.9,
      fireMode: 'continuous',
    },
    special: 'talk-forever',
    specialDescription: 'Never reloads while the trigger stays held and you keep moving.',
    unlock: unlock.mission('ch4-m2', 'Complete mission ch4-m2, "Coast Down, Law Down".'),
    model: {
      silhouette: 'drum-cannon',
      primary: '#3c2f2f',
      secondary: '#d6ccc2',
      accent: '#7f5539',
      emissive: '#ffd166',
      length: 0.95,
      width: 0.15,
      height: 0.3,
      flags: ['lectern-drum', 'talking-stick'],
    },
    audioProfile: 'filibuster-drone',
    vfxProfile: 'speech-scroll-smoke',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'combo'),
    upgrades: [
      ['The Filibuster: Cloture Denied', 'The motion to stop talking fails, 51 to 49 (+12% damage, +8% style gain).'],
      ['The Filibuster: Unanimous Objection', 'Reads the entire phone book into the record (+26% damage, +18% style gain).'],
      ['The Filibuster: Record Hold', 'Twenty-six hours and still going strong (+42% damage, +30% style gain).'],
    ],
  }),

  // ------------------------------- ELEMENTAL -------------------------------
  defineWeapon({
    id: 'heatwave',
    name: 'Heatwave',
    family: 'elemental',
    rarity: 'uncommon',
    description:
      'A pilot-flame projector with a caged nozzle and a thermometer that gave up at "yes". Short range, big plume, and a burning sensation that lingers after the conversation ends.',
    tagline: 'Global warming? In this economy? It is more of a local amenity.',
    baseStats: {
      damage: 11,
      fireInterval: 0.05,
      spreadRad: 0.09,
      range: 18,
      magazineSize: 90,
      reloadTime: 2.6,
      projectileSpeed: 32,
      splashRadius: 1.2,
      splashDamage: 4,
      element: 'fire',
      critMultiplier: 1.3,
      knockback: 1.0,
      styleCost: 1,
      stylePerHit: 3,
      moveSpeedMul: 0.92,
      trickPowerMul: 1.0,
      fireMode: 'continuous',
    },
    special: 'scorch',
    specialDescription: 'Ignited enemies burn over time and spread fire to nearby allies on death.',
    unlock: unlock.level(7, 'Reach Skate Level 7.'),
    model: {
      silhouette: 'flamer',
      primary: '#e85d04',
      secondary: '#ffba08',
      accent: '#6a040f',
      emissive: '#ff5400',
      length: 0.84,
      width: 0.1,
      height: 0.25,
      flags: ['pilot-flame', 'heat-cage'],
    },
    audioProfile: 'heatwave-roar',
    vfxProfile: 'orange-flame-plume',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Heatwave: Hot Flash', 'The thermostat goes up to eleven now (+12% damage, +8% style gain).'],
      ['Heatwave: Scorcher', 'Sidewalks are advised to seek shade (+26% damage, +18% style gain).'],
      ['Heatwave: Solar Blitz', 'A small sun files a cease-and-desist (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'frostbite',
    name: 'Frostbite',
    family: 'elemental',
    rarity: 'rare',
    description:
      'A twin-dewar cryo-thrower with an icicle nozzle that makes winter a strictly local phenomenon. Chilled targets slow down, shiver, and then shatter when something heavier hits them.',
    tagline: 'Winter is coming. It is coming out of this nozzle, specifically.',
    baseStats: {
      damage: 9,
      fireInterval: 0.055,
      spreadRad: 0.1,
      range: 20,
      magazineSize: 80,
      reloadTime: 2.8,
      projectileSpeed: 30,
      splashRadius: 1.4,
      splashDamage: 3,
      element: 'ice',
      critMultiplier: 1.5,
      knockback: 2.0,
      styleCost: 1,
      stylePerHit: 4,
      moveSpeedMul: 0.94,
      trickPowerMul: 1.0,
      fireMode: 'continuous',
    },
    special: 'deep-freeze',
    specialDescription:
      'Chilled enemies slow down and shatter for bonus damage from heavy or explosive hits.',
    unlock: unlock.mission('ch2-m2', 'Complete mission ch2-m2, "Night Shift at the Trick Warehouse".'),
    model: {
      silhouette: 'cryo-thrower',
      primary: '#48cae4',
      secondary: '#e0fbfc',
      accent: '#0077b6',
      emissive: '#90e0ef',
      length: 0.82,
      width: 0.115,
      height: 0.27,
      flags: ['twin-dewars', 'icicle-nozzle'],
    },
    audioProfile: 'frostbite-hiss',
    vfxProfile: 'ice-crystal-plume',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Frostbite: Cold Snap', 'The forecast calls for scattered teeth (+12% damage, +8% style gain).'],
      ['Frostbite: Polar Vortex', 'The harbor is now technically a glacier (+26% damage, +18% style gain).'],
      ['Frostbite: Absolute Zero', 'Thermodynamics has left the chat (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'thunder-truck',
    name: 'Thunder Truck',
    family: 'elemental',
    rarity: 'epic',
    description:
      'A tesla coil wedged into a monster-truck horn, wrapped in mudflap tassels and raw voltage. Charges briefly, then honks a chain of lightning through up to four very surprised enemies.',
    tagline: 'Zero emissions. Maximum honk. Please do not lick the bumper.',
    baseStats: {
      damage: 75,
      fireInterval: 0.55,
      spreadRad: 0.01,
      range: 42,
      magazineSize: 14,
      reloadTime: 2.4,
      projectileSpeed: 0,
      splashRadius: 2.4,
      splashDamage: 45,
      element: 'shock',
      chargeTime: 0.4,
      critMultiplier: 1.8,
      knockback: 5,
      styleCost: 2,
      stylePerHit: 7,
      moveSpeedMul: 0.9,
      trickPowerMul: 1.02,
      fireMode: 'charge',
    },
    special: 'rolling-thunder',
    specialDescription: 'Lightning chains between up to four enemies and stuns them briefly.',
    unlock: unlock.currency(5200, 'Purchase from the workbench for $5,200.'),
    model: {
      silhouette: 'tesla-coil',
      primary: '#3a0ca3',
      secondary: '#f72585',
      accent: '#4cc9f0',
      emissive: '#b5179e',
      length: 0.72,
      width: 0.16,
      height: 0.3,
      flags: ['truck-horn-coil', 'mudflap-tassels'],
    },
    audioProfile: 'thunder-truck-honk-zap',
    vfxProfile: 'chain-lightning-arc',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Thunder Truck: Monster Lift', 'Lifted suspension, lifted voltage (+12% damage, +8% style gain).'],
      ['Thunder Truck: Storm Rig', 'Now comes with its own severe weather advisory (+26% damage, +18% style gain).'],
      ['Thunder Truck: Rolling Blackout', 'The power company sends its regards (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'chemical-romance',
    name: 'Chemical Romance',
    family: 'elemental',
    rarity: 'legendary',
    description:
      'A garden-sprayer turned toxic heartthrob, complete with a bubbling heart valve and a lime-green gauge. Its clouds linger, stack five deep, and burst into confetti when ignited.',
    tagline: 'The only relationship where the sparks are technically a controlled substance.',
    baseStats: {
      damage: 15,
      fireInterval: 0.06,
      spreadRad: 0.11,
      range: 22,
      magazineSize: 70,
      reloadTime: 2.6,
      projectileSpeed: 28,
      splashRadius: 2.0,
      splashDamage: 8,
      element: 'toxic',
      critMultiplier: 1.4,
      knockback: 1.5,
      styleCost: 2,
      stylePerHit: 5,
      moveSpeedMul: 0.95,
      trickPowerMul: 1.04,
      fireMode: 'continuous',
    },
    special: 'toxic-affair',
    specialDescription:
      'Toxic clouds linger and stack up to five times, then detonate in confetti when hit by fire or explosions.',
    unlock: unlock.styleRank(10, 'Reach Style Rank 10.'),
    model: {
      silhouette: 'chem-sprayer',
      primary: '#588157',
      secondary: '#dad7cd',
      accent: '#9b2226',
      emissive: '#c7f000',
      length: 0.78,
      width: 0.12,
      height: 0.27,
      flags: ['heart-valve', 'bubbling-gauge'],
    },
    audioProfile: 'romance-gurgle',
    vfxProfile: 'lime-toxic-cloud',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'momentum', 'trick_amp', 'combo'),
    upgrades: [
      ['Chemical Romance: Situationship', 'Labels are complicated, toxins are not (+12% damage, +8% style gain).'],
      ['Chemical Romance: Exclusive', 'Now seeing only one skatepark (+26% damage, +18% style gain).'],
      ['Chemical Romance: Ride or Die', 'Has already picked out matching gas masks (+42% damage, +30% style gain).'],
    ],
  }),

  // ------------------------------ EXPERIMENTAL -----------------------------
  defineWeapon({
    id: 'gravity-violation',
    name: 'Gravity Violation',
    family: 'experimental',
    rarity: 'rare',
    description:
      'A horn-dish gravity gun stabilized by a floating gyro that never quite agrees which way is down. Fires a collapsing well that gathers enemies together before politely detonating.',
    tagline: 'Local ordinance clearly states gravity is optional above three metres.',
    baseStats: {
      damage: 60,
      fireInterval: 0.9,
      spreadRad: 0.02,
      range: 45,
      magazineSize: 6,
      reloadTime: 2.6,
      projectileSpeed: 48,
      splashRadius: 3.2,
      splashDamage: 55,
      element: 'gravity',
      chargeTime: 0.5,
      critMultiplier: 1.7,
      knockback: 12,
      styleCost: 4,
      stylePerHit: 8,
      moveSpeedMul: 1.02,
      trickPowerMul: 1.1,
      fireMode: 'lob',
    },
    special: 'zero-g-well',
    specialDescription: 'Launches a collapsing well that drags enemies into a cluster before detonating.',
    unlock: unlock.mission('ch4-m1', 'Complete mission ch4-m1, "Trophies of the Unfun".'),
    model: {
      silhouette: 'gravity-gun',
      primary: '#4361ee',
      secondary: '#f8f9fa',
      accent: '#7209b7',
      emissive: '#4cc9f0',
      length: 0.86,
      width: 0.13,
      height: 0.26,
      flags: ['horn-dish', 'floating-gyro'],
    },
    audioProfile: 'gravity-violation-wub',
    vfxProfile: 'violet-well-rings',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Gravity Violation: Misdemeanor', 'A ticket and a stern warning from physics (+12% damage, +8% style gain).'],
      ['Gravity Violation: Felony', 'Bail is set at one very large number (+26% damage, +18% style gain).'],
      ['Gravity Violation: Contempt of Physics', 'Newton has recused himself from the case (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'time-out',
    name: 'Time Out',
    family: 'experimental',
    rarity: 'epic',
    description:
      'A brass hourglass device with clock-hand antennae that charges into a localized two-and-a-half-second pause. Enemies and their bullets are grounded; you are very much not.',
    tagline: 'You are grounded. Also, so is time, for about two and a half seconds.',
    baseStats: {
      damage: 40,
      fireInterval: 1.6,
      spreadRad: 0.03,
      range: 36,
      magazineSize: 3,
      reloadTime: 3.2,
      projectileSpeed: 0,
      splashRadius: 3.6,
      splashDamage: 30,
      element: 'time',
      chargeTime: 1.2,
      critMultiplier: 1.5,
      knockback: 6,
      styleCost: 8,
      stylePerHit: 10,
      moveSpeedMul: 1.05,
      trickPowerMul: 1.18,
      fireMode: 'charge',
    },
    special: 'time-slow',
    specialDescription:
      'Stops enemies and their projectiles inside the field for 2.5 seconds while you keep full speed.',
    unlock: unlock.level(13, 'Reach Skate Level 13.'),
    model: {
      silhouette: 'chrono-device',
      primary: '#b08968',
      secondary: '#ede6e3',
      accent: '#7f5539',
      emissive: '#ffd166',
      length: 0.62,
      width: 0.14,
      height: 0.24,
      flags: ['clock-hand', 'hourglass-core'],
    },
    audioProfile: 'timeout-chime-warp',
    vfxProfile: 'clock-ring-distortion',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Time Out: Five More Minutes', 'Negotiated with the clock, terms unclear (+12% damage, +8% style gain).'],
      ['Time Out: Detention', 'The clock now writes passes to nowhere (+26% damage, +18% style gain).'],
      ['Time Out: Grounded Until Further Notice', 'Time itself has been sent to its room (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'quantum-kickflip',
    name: 'Quantum Kickflip',
    family: 'experimental',
    rarity: 'legendary',
    description:
      'A purple quantum rifle ringed with orbiting probability loops. Every shot exists in two places at once until impact, and landing a kickflip reloads a quarter of the magazine because physics is a skateboard now.',
    tagline: 'Is the board flipping or is the universe? Yes.',
    baseStats: {
      damage: 45,
      fireInterval: 0.5,
      spreadRad: 0.015,
      range: 65,
      magazineSize: 18,
      reloadTime: 2.2,
      projectileSpeed: 130,
      splashRadius: 1.8,
      splashDamage: 30,
      element: 'quantum',
      chargeTime: 0.35,
      critMultiplier: 2.2,
      knockback: 3,
      pierce: 2,
      styleCost: 5,
      stylePerHit: 9,
      moveSpeedMul: 1.08,
      trickPowerMul: 1.35,
      fireMode: 'charge',
    },
    special: 'superposition',
    specialDescription:
      'Every shot exists in two places until impact; landing a kickflip reloads 25% of the magazine.',
    unlock: unlock.challenge(
      'challenge-quantum-kickflip',
      'Score 100,000 points in a single combo during the challenge "Quantum Kickflip".',
    ),
    model: {
      silhouette: 'quantum-rifle',
      primary: '#7209b7',
      secondary: '#e0aaff',
      accent: '#00f5d4',
      emissive: '#f15bb5',
      length: 0.8,
      width: 0.075,
      height: 0.24,
      flags: ['orbiting-rings', 'half-pipe-stock'],
    },
    audioProfile: 'kickflip-quantum-warp',
    vfxProfile: 'probability-flip-trail',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Quantum Kickflip: Heelflip Entanglement', 'Two tricks, one wavefunction (+12% damage, +8% style gain).'],
      ['Quantum Kickflip: Superposition Grind', 'On the rail and off the rail at the same time (+26% damage, +18% style gain).'],
      ["Quantum Kickflip: Schrodinger's Landing", 'Both a clean landing and a bail until the judges look (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'the-federal-reserve',
    name: 'The Federal Reserve',
    family: 'experimental',
    rarity: 'legendary',
    description:
      'A vault-door shroud wrapped around a bullion-fed rotary printer that fires an endless stream of freshly minted bills. Ammo is free while your style meter is at least half full, which is economics.',
    tagline: 'It just prints more. Nobody has found the off switch.',
    baseStats: {
      damage: 16,
      fireInterval: 0.04,
      spreadRad: 0.06,
      range: 55,
      magazineSize: 240,
      reloadTime: 3.8,
      projectileSpeed: 150,
      critMultiplier: 1.6,
      knockback: 3.5,
      pierce: 1,
      stylePerHit: 5,
      moveSpeedMul: 0.96,
      trickPowerMul: 1.06,
      fireMode: 'continuous',
    },
    special: 'money-printer',
    specialDescription:
      'Ammo is free while style is at least half full; every 100th round fires a golden bullion grenade.',
    unlock: unlock.collection('Discover every hidden secret collectible in Marisol Bay.'),
    model: {
      silhouette: 'vault-cannon',
      primary: '#1b4332',
      secondary: '#d8f3dc',
      accent: '#d4af37',
      emissive: '#ffe066',
      length: 1.0,
      width: 0.16,
      height: 0.3,
      flags: ['vault-door-shroud', 'bullion-feed'],
    },
    audioProfile: 'reserve-money-whir',
    vfxProfile: 'bill-confetti-tracers',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['The Federal Reserve: Rate Cut', 'Borrowing is cheap and bullets are cheaper (+12% damage, +8% style gain).'],
      ['The Federal Reserve: Quantitative Easing', 'The printer now has a printer (+26% damage, +18% style gain).'],
      ['The Federal Reserve: Infinite Liquidity', 'The money supply is now measured in skyscrapers (+42% damage, +30% style gain).'],
    ],
  }),

  // ------------------------------- LEGENDARY -------------------------------
  defineWeapon({
    id: 'the-constitution',
    name: 'The Constitution',
    family: 'legendary',
    rarity: 'unconstitutionally-powerful',
    description:
      'A marble-and-parchment monument cannon that fires a single, fully charged column of supreme law. Seven articles in the magazine, twenty-seven amendments of stopping power, and a preamble that slows time.',
    tagline: 'Seven articles, twenty-seven amendments, zero notes.',
    baseStats: {
      damage: 320,
      fireInterval: 1.6,
      spreadRad: 0,
      range: 200,
      magazineSize: 7,
      reloadTime: 3.6,
      projectileSpeed: 0,
      splashRadius: 3.0,
      splashDamage: 120,
      element: 'freedom',
      chargeTime: 0.9,
      critMultiplier: 3.8,
      knockback: 20,
      pierce: 7,
      styleCost: 6,
      stylePerHit: 20,
      moveSpeedMul: 0.95,
      trickPowerMul: 1.15,
      fireMode: 'charge',
    },
    special: 'supreme-law',
    specialDescription:
      'Fully charged shots pierce everything, refund a round on multi-kills, and briefly slow time.',
    unlock: unlock.challenge(
      'challenge-founding-documents',
      'Earn an S rating in every chapter trial and complete the challenge "Founding Documents".',
    ),
    model: {
      silhouette: 'monument-gun',
      primary: '#f4e9cd',
      secondary: '#1d3557',
      accent: '#b08d57',
      emissive: '#ffd166',
      length: 1.1,
      width: 0.12,
      height: 0.34,
      flags: ['obelisk-barrel', 'parchment-wings'],
    },
    audioProfile: 'constitution-organ-charge',
    vfxProfile: 'parchment-beam-freedom',
    compatibleCategories: cosmetics(
      'core',
      'power_cell',
      'elemental',
      'arcade_fx',
      'trick_amp',
      'momentum',
      'combo',
    ),
    upgrades: [
      ['The Constitution: Bill of Rights', 'Ten new features nobody asked for and everyone needed (+12% damage, +8% style gain).'],
      ['The Constitution: Reconstruction Amendments', 'Rebuilt stronger, louder, and more equal (+26% damage, +18% style gain).'],
      ['The Constitution: Living Document', 'It grows. It adapts. It files for a trademark (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'bald-eagle-9000',
    name: 'Bald Eagle 9000',
    family: 'legendary',
    rarity: 'legendary',
    description:
      'A shoulder-mounted eagle-launcher with gilded wing pods. The 9000 is not a model number; it is the number of eagles that fit, and the beaks are still screaming as they swoop back for a second pass.',
    tagline: 'The 9000 is not a model number. It is the number of eagles we could fit.',
    baseStats: {
      damage: 130,
      fireInterval: 0.3,
      spreadRad: 0.025,
      range: 90,
      magazineSize: 9,
      reloadTime: 3.0,
      projectileSpeed: 120,
      splashRadius: 4.0,
      splashDamage: 110,
      element: 'freedom',
      critMultiplier: 2.4,
      knockback: 18,
      pierce: 1,
      styleCost: 5,
      stylePerHit: 16,
      moveSpeedMul: 0.98,
      trickPowerMul: 1.08,
      fireMode: 'burst',
    },
    special: 'eagle-swarm',
    specialDescription:
      'Launches homing bald eagles that screech patriotic static and swoop back for a second pass.',
    unlock: unlock.mission('ch5-m2', 'Complete mission ch5-m2, "The Ultimate Trick Gauntlet".'),
    model: {
      silhouette: 'eagle-launcher',
      primary: '#6f1d1b',
      secondary: '#f5f3f4',
      accent: '#c9a227',
      emissive: '#ffd700',
      length: 1.05,
      width: 0.15,
      height: 0.32,
      flags: ['wing-pods', 'beak-sensor'],
    },
    audioProfile: 'eagle9000-screech-launch',
    vfxProfile: 'golden-eagle-swarm',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Bald Eagle 9000: Talon Upgrade', 'Sharper claws, brighter future (+12% damage, +8% style gain).'],
      ['Bald Eagle 9000: Nesting Instinct', 'The eagles have begun building nests in the launcher (+26% damage, +18% style gain).'],
      ['Bald Eagle 9000: Continental Airspace', 'All flights are now eagles. All eagles are now angry (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'freedom-dispenser',
    name: 'Freedom Dispenser',
    family: 'legendary',
    rarity: 'legendary',
    description:
      'A vending-machine-cannon with a coin mechanism and a snack slot. It alternates bullets, fireworks, and warm apple pies, dispensing approximately one serving of liberty per trigger pull.',
    tagline: 'Insert skateboard. Receive freedom. No change given.',
    baseStats: {
      damage: 38,
      fireInterval: 0.09,
      spreadRad: 0.03,
      range: 65,
      magazineSize: 100,
      reloadTime: 2.8,
      projectileSpeed: 180,
      splashRadius: 2.2,
      splashDamage: 40,
      element: 'freedom',
      critMultiplier: 2.0,
      knockback: 5,
      pierce: 2,
      styleCost: 3,
      stylePerHit: 12,
      moveSpeedMul: 1.02,
      trickPowerMul: 1.12,
      fireMode: 'continuous',
    },
    special: 'liberty-stream',
    specialDescription:
      'Alternates bullets, fireworks, and snack-sized apple pies that heal 5 health.',
    unlock: unlock.challenge(
      'challenge-freedom-overdrive',
      'Earn 50,000 style in a single Freedom Run during the challenge "Freedom Overdrive".',
    ),
    model: {
      silhouette: 'dispenser',
      primary: '#c1121f',
      secondary: '#fdf0d5',
      accent: '#003049',
      emissive: '#ffd166',
      length: 0.92,
      width: 0.18,
      height: 0.33,
      flags: ['snack-slot', 'coin-mech-arm'],
    },
    audioProfile: 'dispenser-whir-pop',
    vfxProfile: 'patriotic-confetti-stream',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['Freedom Dispenser: Free Refill', 'The coin slot now accepts high-fives (+12% damage, +8% style gain).'],
      ['Freedom Dispenser: Value Size', 'Supersized freedom, for a limited time only (+26% damage, +18% style gain).'],
      ['Freedom Dispenser: Endless Aisle', 'Aisle seven is just more dispensers as far as the eye can see (+42% damage, +30% style gain).'],
    ],
  }),
  defineWeapon({
    id: 'the-entire-gdp',
    name: 'The Entire GDP',
    family: 'legendary',
    rarity: 'unconstitutionally-powerful',
    description:
      'A gold-breeched treasury cannon that consumes its single round slow enough to require a full charge, then fires a continent-sized column of pure spending. Hit anything and its net worth is added to your score.',
    tagline: 'Costs one entire gross domestic product per trigger pull. Batteries not included; they were privatized.',
    baseStats: {
      damage: 900,
      fireInterval: 2.4,
      spreadRad: 0,
      range: 300,
      magazineSize: 1,
      reloadTime: 4.5,
      projectileSpeed: 0,
      splashRadius: 10,
      splashDamage: 450,
      element: 'freedom',
      chargeTime: 1.8,
      critMultiplier: 4.5,
      knockback: 35,
      pierce: 8,
      styleCost: 12,
      stylePerHit: 30,
      moveSpeedMul: 0.86,
      trickPowerMul: 1.0,
      fireMode: 'charge',
    },
    special: 'fiscal-cannon',
    specialDescription:
      'Consumes the whole magazine to fire a continent-sized column of pure spending; hits add the target\'s net worth to your score.',
    unlock: unlock.currency(9999999, 'Purchase from the workbench for $9,999,999.'),
    model: {
      silhouette: 'gdp-cannon',
      primary: '#1b4332',
      secondary: '#f4d35e',
      accent: '#0d1b2a',
      emissive: '#ffe066',
      length: 1.35,
      width: 0.2,
      height: 0.4,
      flags: ['gold-bar-breech', 'treasury-seal'],
    },
    audioProfile: 'gdp-cataclysm',
    vfxProfile: 'golden-column-shockwave',
    compatibleCategories: cosmetics('core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo'),
    upgrades: [
      ['The Entire GDP: Annual Growth', 'The cannon now prints its own fiscal stimulus (+12% damage, +8% style gain).'],
      ['The Entire GDP: World Bank', 'The cannon has been promoted to an international institution (+26% damage, +18% style gain).'],
      ['The Entire GDP: Universal Basic Firepower', 'Every skater receives one free existential event (+42% damage, +30% style gain).'],
    ],
  }),
];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Returns a list of human-readable rule violations for one weapon (empty = valid). */
export function validateWeaponDefinition(def: WeaponDefinition): string[] {
  const errors: string[] = [];
  const tag = def.id || '<missing-id>';
  const bad = (message: string): void => {
    errors.push(`${tag}: ${message}`);
  };

  if (!KEBAB.test(def.id)) bad('id must be kebab-case');
  if (typeof def.name !== 'string' || def.name.trim().length === 0) bad('name is required');
  if (!WEAPON_FAMILY_IDS.includes(def.family)) bad(`unknown family "${String(def.family)}"`);
  if (!RARITY_TIERS.includes(def.rarity)) bad(`unknown rarity "${String(def.rarity)}"`);
  if (typeof def.description !== 'string' || def.description.trim().length < 20) {
    bad('description must be at least 20 characters');
  }
  if (typeof def.tagline !== 'string' || def.tagline.trim().length < 8) {
    bad('tagline must be at least 8 characters');
  }
  if (!KEBAB.test(def.special)) bad('special rule id must be kebab-case');
  if (typeof def.specialDescription !== 'string' || def.specialDescription.trim().length < 10) {
    bad('specialDescription must be at least 10 characters');
  }

  // Stats --------------------------------------------------------------
  const stats: unknown = def.baseStats;
  if (!isRecord(stats)) {
    bad('baseStats missing');
  } else {
    for (const key of Object.keys(WEAPON_STAT_BOUNDS) as (keyof typeof WEAPON_STAT_BOUNDS)[]) {
      const value = stats[key];
      const bound = WEAPON_STAT_BOUNDS[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        bad(`baseStats.${key} must be a finite number`);
        continue;
      }
      if (value < bound.min || value > bound.max) {
        bad(`baseStats.${key}=${value} outside [${bound.min}, ${bound.max}]`);
      }
      if (bound.integer && !Number.isInteger(value)) {
        bad(`baseStats.${key}=${value} must be an integer`);
      }
    }
    if (!ELEMENT_IDS.includes(def.baseStats.element)) bad('baseStats.element is not a known element');
    if (!WEAPON_FIRE_MODES.includes(def.baseStats.fireMode)) bad('baseStats.fireMode is not a known mode');
    if (def.baseStats.fireMode === 'charge' && !(def.baseStats.chargeTime > 0)) {
      bad('charge fire mode requires chargeTime > 0');
    }
    if (def.baseStats.fireMode === 'scatter' && def.baseStats.pelletCount < 2) {
      bad('scatter fire mode requires pelletCount >= 2');
    }
  }

  // Unlock -------------------------------------------------------------
  const unlockTypes: UnlockRequirement['type'][] = [
    'default',
    'level',
    'mission',
    'boss',
    'currency',
    'challenge',
    'style-rank',
    'collection',
  ];
  if (!isRecord(def.unlock) || !unlockTypes.includes(def.unlock.type)) {
    bad('unlock.type is invalid');
  } else {
    if (typeof def.unlock.description !== 'string' || def.unlock.description.trim().length < 5) {
      bad('unlock.description is required');
    }
    switch (def.unlock.type) {
      case 'level':
      case 'style-rank':
        if (!(typeof def.unlock.level === 'number' && def.unlock.level > 0 && Number.isInteger(def.unlock.level))) {
          bad(`unlock type "${def.unlock.type}" needs a positive integer level`);
        }
        break;
      case 'mission':
        if (!def.unlock.missionId) bad('mission unlock needs missionId');
        break;
      case 'boss':
        if (!def.unlock.bossId) bad('boss unlock needs bossId');
        break;
      case 'challenge':
        if (!def.unlock.challengeId) bad('challenge unlock needs challengeId');
        break;
      case 'currency':
        if (!(typeof def.unlock.cost === 'number' && def.unlock.cost > 0 && Number.isFinite(def.unlock.cost))) {
          bad('currency unlock needs a positive cost');
        }
        break;
      default:
        break;
    }
  }

  // Model --------------------------------------------------------------
  const model: unknown = def.model;
  if (!isRecord(model)) {
    bad('model missing');
  } else {
    if (!WEAPON_SILHOUETTES.includes(def.model.silhouette)) {
      bad(`unknown silhouette "${String(def.model.silhouette)}"`);
    }
    for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
      if (!HEX_COLOR.test(def.model[key])) bad(`model.${key} must be a #rrggbb hex colour`);
    }
    for (const key of ['length', 'width', 'height'] as const) {
      const value = def.model[key];
      if (!(typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 3)) {
        bad(`model.${key} must be a positive finite dimension (<= 3m)`);
      }
    }
    if (!Array.isArray(def.model.flags) || def.model.flags.length === 0) {
      bad('model.flags should list at least one trim flag');
    }
  }

  if (!KEBAB.test(def.audioProfile)) bad('audioProfile must be kebab-case');
  if (!KEBAB.test(def.vfxProfile)) bad('vfxProfile must be kebab-case');

  // Categories ---------------------------------------------------------
  if (!Array.isArray(def.compatibleCategories) || def.compatibleCategories.length === 0) {
    bad('compatibleCategories must not be empty');
  } else {
    const seen = new Set<ComponentCategory>();
    for (const category of def.compatibleCategories) {
      if (!ALL_COMPONENT_CATEGORIES.includes(category)) bad(`unknown category "${String(category)}"`);
      if (seen.has(category)) bad(`duplicate category "${category}"`);
      seen.add(category);
    }
    for (const required of ['holo', 'housing', 'decal', 'charm', 'lighting', 'sound', 'color'] as const) {
      if (!seen.has(required)) bad(`compatibleCategories missing cosmetic slot "${required}"`);
    }
  }

  // Upgrade tiers ------------------------------------------------------
  if (!Array.isArray(def.upgradeTiers) || def.upgradeTiers.length !== WEAPON_UPGRADE_TIER_COUNT) {
    bad(`upgradeTiers must contain exactly ${WEAPON_UPGRADE_TIER_COUNT} tiers`);
  } else {
    let previousDamage = 1;
    let previousStyle = 1;
    def.upgradeTiers.forEach((tier, index) => {
      if (typeof tier.name !== 'string' || tier.name.trim().length === 0) bad(`upgradeTiers[${index}].name required`);
      if (typeof tier.description !== 'string' || tier.description.trim().length === 0) {
        bad(`upgradeTiers[${index}].description required`);
      }
      if (!(Number.isFinite(tier.damageMul) && tier.damageMul > previousDamage && tier.damageMul <= 2)) {
        bad(`upgradeTiers[${index}].damageMul must rise above ${previousDamage} and stay <= 2`);
      }
      if (!(Number.isFinite(tier.styleMul) && tier.styleMul > previousStyle && tier.styleMul <= 2)) {
        bad(`upgradeTiers[${index}].styleMul must rise above ${previousStyle} and stay <= 2`);
      }
      previousDamage = tier.damageMul;
      previousStyle = tier.styleMul;
    });
  }

  return errors;
}

/** Validates the whole catalog (structure, uniqueness, family counts). Empty = valid. */
export function validateWeaponCatalog(
  weapons: readonly WeaponDefinition[] = WEAPON_DEFINITIONS,
): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const familyCounts = new Map<WeaponFamilyId, number>();

  for (const weapon of weapons) {
    errors.push(...validateWeaponDefinition(weapon));
    if (ids.has(weapon.id)) errors.push(`duplicate weapon id "${weapon.id}"`);
    ids.add(weapon.id);
    const nameKey = weapon.name.trim().toLowerCase();
    if (names.has(nameKey)) errors.push(`duplicate weapon name "${weapon.name}"`);
    names.add(nameKey);
    familyCounts.set(weapon.family, (familyCounts.get(weapon.family) ?? 0) + 1);
  }

  for (const family of WEAPON_FAMILY_IDS) {
    const count = familyCounts.get(family) ?? 0;
    if (count !== WEAPONS_PER_FAMILY) {
      errors.push(`family "${family}" has ${count} weapons; expected ${WEAPONS_PER_FAMILY}`);
    }
  }
  return errors;
}

function finalizeCatalog(raw: WeaponDefinition[]): readonly WeaponDefinition[] {
  const errors = validateWeaponCatalog(raw);
  if (errors.length > 0) {
    throw new Error(`Invalid weapon catalog:\n${errors.join('\n')}`);
  }
  return Object.freeze(raw.map((weapon) => Object.freeze(weapon)));
}

// ---------------------------------------------------------------------------
// Public weapon exports
// ---------------------------------------------------------------------------

/** All 36 weapons in family order. Frozen at module load; validated on startup. */
export const WEAPON_DEFINITIONS: readonly WeaponDefinition[] = finalizeCatalog(RAW_WEAPONS);

/** Lookup by id. Prefer `getWeapon(id)` to stay safe against prototype keys. */
export const WEAPON_BY_ID: Readonly<Record<string, WeaponDefinition>> = Object.freeze(
  Object.fromEntries(WEAPON_DEFINITIONS.map((weapon) => [weapon.id, weapon])),
);

/** Safe weapon lookup. */
export function getWeapon(id: string): WeaponDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, id) ? WEAPON_BY_ID[id] : undefined;
}

/** Weapons belonging to one family, in catalog order. */
export function weaponsByFamily(family: WeaponFamilyId): WeaponDefinition[] {
  return WEAPON_DEFINITIONS.filter((weapon) => weapon.family === family);
}

/** Groups any weapon list by family (all 9 keys always present). */
export function groupWeaponsByFamily(
  weapons: readonly WeaponDefinition[] = WEAPON_DEFINITIONS,
): Record<WeaponFamilyId, WeaponDefinition[]> {
  const groups = {} as Record<WeaponFamilyId, WeaponDefinition[]>;
  for (const family of WEAPON_FAMILY_IDS) groups[family] = [];
  for (const weapon of weapons) groups[weapon.family].push(weapon);
  return groups;
}

// ---------------------------------------------------------------------------
// Inline SVG thumbnails (original art, safe for innerHTML)
// ---------------------------------------------------------------------------

export const WEAPON_THUMBNAIL_VIEWBOX = '0 0 160 72';

interface ArtPalette {
  body: string;
  alt: string;
  accent: string;
  glow: string;
  dark: string;
}

const ART_DARK = '#111827';

function sr(x: number, y: number, w: number, h: number, fill: string, rx = 2, extra = ''): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${extra}/>`;
}
function sp(points: string, fill: string, extra = ''): string {
  return `<polygon points="${points}" fill="${fill}"${extra}/>`;
}
function sc(cx: number, cy: number, rad: number, fill: string, extra = ''): string {
  return `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}"${extra}/>`;
}
function se(cx: number, cy: number, rx: number, ry: number, fill: string, extra = ''): string {
  return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"${extra}/>`;
}
function sl(x1: number, y1: number, x2: number, y2: number, stroke: string, width = 2, extra = ''): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"${extra}/>`;
}
function sPath(d: string, fill: string, extra = ''): string {
  return `<path d="${d}" fill="${fill}"${extra}/>`;
}
function ring(cx: number, cy: number, rx: number, ry: number, stroke: string, width = 2, extra = ''): string {
  return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
}

const SILHOUETTE_ART: Record<WeaponSilhouette, (g: ArtPalette) => string> = {
  pistol: (g) =>
    [
      sr(48, 22, 60, 14, g.body, 4),
      sr(104, 26, 16, 6, g.dark, 2),
      sr(100, 21, 4, 4, g.glow, 1),
      sp('62,36 82,36 76,58 56,58', g.alt),
      sc(74, 36, 4, g.dark),
      sc(67, 30, 2.5, g.accent),
      sl(84, 36, 92, 42, g.accent, 2),
    ].join(''),
  'pocket-pistol': (g) =>
    [
      sr(64, 26, 36, 12, g.body, 4),
      sr(98, 29, 10, 6, g.dark, 2),
      sp('66,38 80,38 74,54 60,54', g.alt),
      sc(72, 32, 2.5, g.glow),
      sr(104, 27, 3, 3, g.glow, 1),
      sc(82, 30, 1.8, g.accent),
    ].join(''),
  revolver: (g) =>
    [
      sp('50,34 70,34 62,60 40,56', g.alt),
      sr(40, 24, 54, 13, g.body, 3),
      sc(80, 31, 10, g.accent),
      sc(80, 31, 5, g.dark),
      sc(80, 31, 2, g.glow),
      sr(88, 26, 42, 8, g.body, 2),
      sr(126, 24, 4, 4, g.glow, 1),
      sl(46, 38, 58, 40, g.accent, 2),
    ].join(''),
  derringer: (g) =>
    [
      sp('54,26 92,24 106,28 106,36 88,42 62,40 48,34', g.body),
      sr(102, 27, 14, 4, g.dark, 2),
      sr(102, 33, 12, 4, g.dark, 2),
      sp('54,38 72,40 66,58 44,54 46,44', g.alt),
      sc(66, 30, 2.5, g.glow),
      sc(60, 34, 2, g.accent),
    ].join(''),
  smg: (g) =>
    [
      sr(34, 24, 16, 5, g.alt, 2),
      sr(48, 22, 50, 15, g.body, 4),
      sr(96, 26, 20, 7, g.dark, 2),
      sr(64, 37, 10, 24, g.alt, 2),
      sp('78,37 90,37 86,52 76,52', g.accent),
      sc(110, 29.5, 2.5, g.glow),
      sl(52, 26, 86, 26, g.glow, 1.5),
    ].join(''),
  'twin-smg': (g) =>
    [
      sr(40, 13, 40, 10, g.body, 3),
      sr(80, 16, 16, 5, g.dark, 2),
      sr(50, 23, 8, 15, g.alt, 2),
      sc(90, 18.5, 2, g.glow),
      sr(62, 49, 40, 10, g.body, 3),
      sr(102, 52, 16, 5, g.dark, 2),
      sr(72, 41, 8, 8, g.alt, 2),
      sc(112, 54.5, 2, g.glow),
      sl(46, 16, 72, 16, g.accent, 1.5),
      sl(68, 52, 94, 52, g.accent, 1.5),
    ].join(''),
  'assault-rifle': (g) =>
    [
      sp('20,26 48,22 50,36 30,46', g.alt),
      sr(48, 21, 56, 15, g.body, 4),
      sr(104, 26, 32, 7, g.dark, 2),
      sr(84, 18, 26, 5, g.accent, 2),
      sp('64,36 78,36 74,58 62,58', g.accent),
      sp('84,36 94,36 98,52 88,52', g.alt),
      sl(104, 22, 130, 22, g.glow, 1.5),
      sc(134, 29.5, 2.5, g.glow),
    ].join(''),
  carbine: (g) =>
    [
      sp('26,28 50,20 54,34 34,48', g.alt),
      sr(50, 22, 52, 14, g.body, 4),
      sr(102, 26, 30, 6, g.dark, 2),
      sr(78, 19, 22, 4, g.accent, 2),
      sp('60,36 72,36 68,56 58,56', g.alt),
      sr(84, 36, 10, 14, g.accent, 2),
      sc(134, 29, 2.5, g.glow),
      sr(128, 20, 3, 7, g.glow, 1),
    ].join(''),
  'burst-carbine': (g) =>
    [
      sp('30,26 54,20 58,38 34,44', g.alt),
      sr(54, 20, 58, 16, g.body, 4),
      sr(112, 25, 24, 7, g.dark, 2),
      sr(42, 36, 10, 22, g.accent, 2),
      sp('66,36 78,36 74,52 64,52', g.accent),
      sr(92, 26, 4, 4, g.glow, 1),
      sr(100, 26, 4, 4, g.glow, 1),
      sr(108, 26, 4, 4, g.glow, 1),
    ].join(''),
  shotgun: (g) =>
    [
      sp('14,26 48,20 52,32 24,46', g.alt),
      sr(48, 22, 52, 14, g.body, 4),
      sr(100, 25, 44, 8, g.dark, 3),
      sr(84, 34, 30, 7, g.alt, 3),
      sl(124, 20, 126, 25, g.glow, 2),
      sr(56, 36, 8, 14, g.accent, 2),
      sc(140, 29, 2.5, g.glow),
    ].join(''),
  'sawed-shotgun': (g) =>
    [
      sp('42,32 58,24 66,40 50,52', g.alt),
      sr(58, 22, 44, 16, g.body, 4),
      sr(102, 24, 22, 6, g.dark, 2),
      sr(102, 32, 22, 6, g.dark, 2),
      sp('50,38 64,38 58,60 44,56', g.accent),
      sc(126, 27, 2, g.glow),
      sc(126, 35, 2, g.glow),
    ].join(''),
  'drum-shotgun': (g) =>
    [
      sp('16,28 48,20 52,34 26,46', g.alt),
      sr(48, 21, 48, 15, g.body, 4),
      sr(96, 25, 40, 9, g.dark, 3),
      sc(72, 46, 15, g.accent),
      sc(72, 46, 10, g.dark),
      sc(72, 46, 5, g.body),
      sp('52,36 62,36 58,54 48,54', g.alt),
      sc(140, 29.5, 2.5, g.glow),
      sc(72, 46, 2.5, g.glow),
    ].join(''),
  'flare-shotgun': (g) =>
    [
      sp('18,26 48,20 52,34 28,46', g.alt),
      sr(48, 22, 50, 15, g.body, 4),
      sp('98,25 122,25 142,14 142,46 122,35 98,35', g.dark),
      sp('128,22 142,16 142,44 128,38', g.glow),
      sp('58,37 70,37 66,58 54,58', g.accent),
      sc(138, 30, 3, g.glow),
    ].join(''),
  'pulse-rifle': (g) =>
    [
      sr(34, 23, 18, 6, g.alt, 2),
      sr(50, 20, 54, 17, g.body, 5),
      sr(104, 24, 36, 9, g.dark, 3),
      sc(78, 28.5, 4, g.glow),
      sc(88, 28.5, 4, g.glow),
      sc(98, 28.5, 4, g.glow),
      sr(116, 22, 4, 13, g.accent, 1),
      sr(126, 22, 4, 13, g.accent, 1),
      sc(140, 28.5, 2.5, g.glow),
      sp('62,37 74,37 70,56 58,56', g.accent),
    ].join(''),
  'pulse-carbine': (g) =>
    [
      sp('32,28 54,20 58,36 38,44', g.alt),
      sr(54, 20, 48, 15, g.body, 5),
      sr(102, 25, 24, 7, g.dark, 3),
      sr(74, 35, 10, 18, g.accent, 2),
      sr(62, 24, 34, 3, g.glow, 1),
      sc(130, 28.5, 2.5, g.glow),
      sl(106, 25, 106, 32, g.accent, 2),
    ].join(''),
  'arc-carbine': (g) =>
    [
      sr(50, 24, 48, 15, g.body, 5),
      sr(98, 27, 12, 8, g.dark, 2),
      sp('110,22 132,22 124,31 110,31', g.accent),
      sp('110,40 132,40 124,31 110,31', g.accent),
      sl(112, 31, 134, 31, g.glow, 3),
      sc(76, 31.5, 4, g.glow),
      sc(86, 31.5, 4, g.glow),
      sp('58,38 72,38 68,58 54,58', g.alt),
      sp('34,26 50,20 52,34 38,38', g.alt),
    ].join(''),
  'rail-carbine': (g) =>
    [
      sr(40, 22, 44, 16, g.body, 4),
      sp('38,28 52,20 56,36 42,42', g.alt),
      sr(84, 22, 58, 3, g.accent, 1),
      sr(84, 35, 58, 3, g.accent, 1),
      sr(84, 27, 48, 6, g.glow, 2),
      sr(100, 17, 12, 5, g.dark, 1),
      sr(118, 17, 12, 5, g.dark, 1),
      sc(144, 30.5, 3, g.glow),
      sp('58,38 70,38 66,58 54,58', g.accent),
    ].join(''),
  sniper: (g) =>
    [
      sp('12,26 46,20 50,34 22,46', g.alt),
      sr(48, 22, 48, 14, g.body, 4),
      sr(96, 28, 54, 5, g.dark, 2),
      sr(72, 13, 34, 8, g.accent, 4),
      sc(107, 17, 4, g.dark),
      sc(107, 17, 2, g.glow),
      sc(140, 30.5, 2.5, g.glow),
      sp('56,36 68,36 64,54 52,54', g.alt),
      sl(136, 33, 142, 46, g.accent, 1.5),
      sl(128, 33, 120, 46, g.accent, 1.5),
    ].join(''),
  'marksman-rifle': (g) =>
    [
      sp('16,28 46,20 50,34 26,48', g.alt),
      sr(46, 22, 46, 14, g.body, 4),
      sr(92, 27, 46, 6, g.dark, 2),
      sr(70, 14, 26, 7, g.accent, 3),
      sc(96, 17.5, 2.5, g.glow),
      sr(78, 36, 10, 16, g.accent, 2),
      sp('58,36 68,36 64,54 54,54', g.alt),
      sr(134, 22, 3, 6, g.glow, 1),
      sc(140, 30, 2.5, g.glow),
    ].join(''),
  'beam-rifle': (g) =>
    [
      sp('26,28 48,22 52,36 32,44', g.alt),
      sr(48, 21, 44, 16, g.body, 5),
      sp('92,20 118,12 118,48 92,40', g.dark),
      sc(112, 30, 9, g.glow),
      sc(112, 30, 5, g.alt),
      sl(118, 30, 146, 30, g.glow, 3),
      sr(56, 37, 10, 18, g.accent, 2),
      sr(68, 30, 10, 5, g.glow, 2),
    ].join(''),
  'laser-cannon': (g) =>
    [
      sp('24,26 46,20 50,36 30,46', g.alt),
      sr(46, 18, 50, 22, g.body, 5),
      sr(96, 20, 30, 18, g.dark, 3),
      sp('126,16 144,10 144,48 126,42', g.accent),
      sr(132, 22, 8, 14, g.glow, 2),
      sl(60, 16, 66, 12, g.accent, 3),
      sl(72, 16, 78, 12, g.accent, 3),
      sl(84, 16, 90, 12, g.accent, 3),
      sp('58,40 70,40 66,60 54,60', g.accent),
    ].join(''),
  minigun: (g) =>
    [
      sc(88, 30, 12, g.accent),
      sc(88, 30, 7, g.dark),
      sr(96, 20, 42, 5, g.dark, 2),
      sr(96, 27.5, 44, 5, g.dark, 2),
      sr(96, 35, 42, 5, g.dark, 2),
      sr(134, 19, 4, 6, g.glow, 1),
      sr(134, 26.5, 4, 6, g.glow, 1),
      sr(134, 34, 4, 6, g.glow, 1),
      sr(48, 22, 34, 14, g.body, 4),
      sp('50,36 62,36 58,58 46,54', g.alt),
      sr(62, 40, 22, 14, g.alt, 3),
      sp('34,26 48,20 50,32 38,38', g.alt),
      sr(66, 44, 14, 3, g.glow, 1),
      sr(66, 50, 14, 2, g.glow, 1),
    ].join(''),
  launcher: (g) =>
    [
      sp('10,28 42,20 46,34 20,48', g.alt),
      sr(42, 20, 60, 20, g.body, 6),
      sp('100,20 122,12 122,48 100,40', g.dark),
      sc(118, 30, 8, g.glow),
      sc(118, 30, 4, g.dark),
      sr(100, 28, 28, 4, g.accent, 1),
      sp('56,40 68,40 64,58 52,58', g.accent),
      sc(82, 40, 4, g.accent),
      sl(126, 30, 148, 30, g.glow, 3),
    ].join(''),
  'drum-cannon': (g) =>
    [
      sp('14,28 44,20 48,34 24,46', g.alt),
      sr(44, 20, 44, 18, g.body, 5),
      sr(88, 22, 46, 16, g.dark, 4),
      sc(112, 30, 6, g.glow),
      sc(72, 44, 16, g.accent),
      sc(72, 44, 10, g.dark),
      sc(72, 44, 4, g.glow),
      sp('52,36 62,36 58,54 48,54', g.alt),
      sc(140, 30, 2.5, g.glow),
    ].join(''),
  'chain-cannon': (g) =>
    [
      sr(46, 20, 52, 18, g.body, 5),
      sr(98, 18, 36, 5, g.dark, 2),
      sr(98, 26, 38, 5, g.dark, 2),
      sr(98, 34, 36, 5, g.dark, 2),
      sc(112, 18, 2.5, g.glow),
      sc(112, 27, 2.5, g.glow),
      sc(112, 36, 2.5, g.glow),
      sr(60, 38, 26, 8, g.alt, 3),
      sc(64, 42, 2, g.accent),
      sc(70, 42, 2, g.accent),
      sc(76, 42, 2, g.accent),
      sc(82, 42, 2, g.accent),
      sp('52,46 64,46 60,60 48,60', g.accent),
      sp('26,26 46,20 48,34 34,42', g.alt),
      sr(56, 14, 26, 4, g.alt, 2),
    ].join(''),
  flamer: (g) =>
    [
      sc(56, 40, 12, g.alt),
      sc(56, 40, 6, g.dark),
      sc(40, 36, 8, g.accent),
      sr(62, 24, 36, 13, g.body, 4),
      sr(98, 27, 30, 7, g.dark, 3),
      sp('128,24 146,16 146,48 128,38', g.accent),
      sp('136,26 148,22 148,44 136,40', g.glow),
      sp('66,37 78,37 74,56 62,56', g.accent),
      sPath('M 40,44 C 44,56 54,58 62,52', 'none', ` stroke="${g.accent}" stroke-width="3"`),
    ].join(''),
  'cryo-thrower': (g) =>
    [
      sc(50, 28, 10, g.alt),
      sc(50, 28, 4, g.glow),
      sc(50, 48, 10, g.accent),
      sc(50, 48, 4, g.glow),
      sr(58, 26, 42, 14, g.body, 4),
      sr(100, 29, 26, 7, g.dark, 3),
      sp('126,24 148,14 142,32 148,50 126,40', g.glow),
      sc(118, 32.5, 3, g.accent),
      sl(132, 20, 140, 14, g.alt, 2),
      sl(134, 32, 146, 32, g.alt, 2),
      sl(132, 45, 140, 50, g.alt, 2),
      sr(64, 40, 10, 15, g.accent, 2),
    ].join(''),
  'tesla-coil': (g) =>
    [
      sp('28,28 48,20 52,36 34,44', g.alt),
      sr(46, 20, 38, 18, g.body, 5),
      sc(90, 29, 10, g.accent),
      sc(90, 29, 6, g.dark),
      sc(105, 29, 8, g.accent),
      sc(105, 29, 4, g.glow),
      sc(120, 29, 11, g.glow),
      sc(120, 29, 6, g.dark),
      sl(120, 18, 120, 8, g.glow, 2),
      sl(129, 24, 138, 18, g.glow, 2),
      sl(129, 34, 138, 40, g.glow, 2),
      sc(58, 38, 5, g.accent),
      sp('52,38 64,38 60,56 48,56', g.alt),
      sr(36, 38, 12, 6, g.accent, 2),
    ].join(''),
  'chem-sprayer': (g) =>
    [
      sr(44, 22, 28, 36, g.alt, 5),
      sr(48, 14, 12, 8, g.accent, 2),
      sc(58, 40, 8, g.dark),
      sc(58, 40, 4, g.glow),
      sl(72, 28, 86, 28, g.accent, 3),
      sr(84, 24, 38, 7, g.body, 3),
      sp('122,20 148,12 142,27 148,42 122,34', g.glow),
      sl(96, 20, 96, 24, g.accent, 2),
      sl(106, 20, 106, 24, g.accent, 2),
      sp('72,34 84,34 80,52 68,52', g.dark),
    ].join(''),
  'gravity-gun': (g) =>
    [
      sp('26,28 50,20 54,36 32,44', g.alt),
      sr(48, 20, 42, 18, g.body, 5),
      sp('90,24 118,12 144,8 144,54 118,50 90,38', g.dark),
      sp('98,26 118,18 138,14 138,48 118,44 98,36', g.accent),
      sc(118, 31, 7, g.glow),
      ring(118, 31, 16, 5, g.glow, 2),
      ring(118, 31, 5, 16, g.glow, 2),
      sp('56,38 68,38 64,56 52,56', g.accent),
      sc(62, 16, 5, g.glow),
    ].join(''),
  'chrono-device': (g) =>
    [
      sc(110, 30, 15, g.alt),
      sc(110, 30, 11, g.dark),
      sc(110, 30, 2.5, g.glow),
      sl(110, 30, 110, 21, g.glow, 2),
      sl(110, 30, 118, 34, g.glow, 2),
      sl(110, 15, 110, 11, g.accent, 2),
      sl(125, 30, 129, 30, g.accent, 2),
      sl(110, 45, 110, 49, g.accent, 2),
      sl(95, 30, 91, 30, g.accent, 2),
      sr(46, 22, 46, 16, g.body, 5),
      sp('28,28 46,20 48,34 34,42', g.alt),
      sp('58,36 70,36 66,56 54,56', g.accent),
      sl(46, 16, 40, 8, g.accent, 2),
      sc(39, 7, 3, g.glow),
      sr(70, 18, 6, 5, g.accent, 1),
    ].join(''),
  'quantum-rifle': (g) =>
    [
      sp('24,30 46,20 52,30 46,40 28,36', g.alt),
      sr(46, 22, 42, 16, g.body, 4),
      ring(90, 30, 22, 11, g.accent, 2),
      ring(90, 30, 11, 22, g.glow, 2),
      ring(90, 30, 24, 20, g.alt, 1.5, ' transform="rotate(35 90 30)"'),
      sc(90, 30, 5, g.glow),
      sr(108, 27, 26, 6, g.dark, 3),
      sr(130, 25, 12, 10, g.body, 3),
      sp('56,38 68,38 64,56 52,56', g.accent),
      sc(113, 30, 2, g.glow),
      sc(124, 12, 2.5, g.glow),
    ].join(''),
  'vault-cannon': (g) =>
    [
      sp('20,28 42,20 46,34 26,44', g.alt),
      sr(40, 18, 52, 24, g.body, 5),
      sc(108, 32, 22, g.accent),
      sc(108, 32, 17, g.dark),
      sc(108, 32, 11, g.body),
      sc(108, 32, 4, g.glow),
      sl(108, 32, 124, 32, g.alt, 2.5),
      sl(108, 32, 116, 46, g.alt, 2.5),
      sl(108, 32, 100, 46, g.alt, 2.5),
      sl(108, 32, 92, 32, g.alt, 2.5),
      sl(108, 32, 100, 18, g.alt, 2.5),
      sl(108, 32, 116, 18, g.alt, 2.5),
      sp('52,42 64,42 60,58 48,58', g.accent),
      sr(48, 12, 8, 6, g.accent, 2),
    ].join(''),
  'monument-gun': (g) =>
    [
      sp('24,28 46,20 50,36 30,44', g.alt),
      sr(46, 22, 40, 18, g.body, 4),
      sp('88,12 106,12 102,46 92,46', g.alt),
      sr(96, 4, 3, 8, g.glow, 1),
      sr(92, 44, 12, 6, g.accent, 2),
      sp('58,40 70,40 66,58 54,58', g.accent),
      ring(74, 28, 9, 9, g.glow, 2),
      sl(64, 28, 84, 28, g.glow, 2),
      sp('106,22 132,16 132,42 106,36', 'none', ` stroke="${g.accent}" stroke-width="2"`),
      sc(122, 29, 4, g.glow),
      sr(58, 12, 14, 6, g.accent, 2),
    ].join(''),
  'eagle-launcher': (g) =>
    [
      sp('22,30 44,22 48,36 28,44', g.alt),
      sr(44, 22, 52, 16, g.body, 5),
      sr(96, 24, 34, 11, g.dark, 4),
      sc(132, 29.5, 6, g.glow),
      sp('58,18 74,4 80,16 92,8 88,20 70,22', g.alt),
      sp('70,22 96,14 98,22 78,27', g.accent),
      sc(62, 13, 2, g.glow),
      sc(88, 11, 2, g.glow),
      sp('56,38 68,38 64,56 52,56', g.accent),
      sc(102, 40, 4, g.accent),
    ].join(''),
  dispenser: (g) =>
    [
      sr(40, 14, 58, 42, g.body, 6),
      sr(48, 20, 28, 14, g.dark, 3),
      sr(50, 22, 24, 8, g.glow, 2),
      sc(86, 24, 3, g.accent),
      sc(86, 34, 3, g.accent),
      sc(86, 44, 3, g.glow),
      sr(48, 40, 30, 9, g.alt, 3),
      sp('98,22 114,22 114,36 106,36 106,28 98,28', g.accent),
      sr(112, 26, 10, 5, g.dark, 2),
      sp('118,18 130,12 132,22 120,28', g.alt),
      sc(138, 24, 3, g.glow),
      sp('44,56 56,56 54,62 42,62', g.accent),
      sp('84,56 96,56 94,62 82,62', g.accent),
    ].join(''),
  'gdp-cannon': (g) =>
    [
      sr(30, 22, 48, 22, g.body, 5),
      sr(36, 14, 12, 8, g.accent, 1),
      sr(50, 14, 12, 8, g.accent, 1),
      sr(44, 8, 12, 6, g.alt, 1),
      sc(108, 33, 22, g.accent),
      sc(108, 33, 17, g.dark),
      sc(108, 33, 12, g.glow),
      sc(108, 33, 6, g.body),
      sp('36,44 48,44 44,60 32,60', g.alt),
      sr(70, 16, 16, 6, g.alt, 2),
      sl(76, 13, 76, 8, g.glow, 2),
      sc(136, 20, 3, g.glow),
      sc(138, 46, 2.5, g.glow),
    ].join(''),
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function gradientId(weaponId: string): string {
  return `grip-${weaponId.replace(/[^a-zA-Z0-9-]/g, '')}`;
}

function fallbackThumbnailSvg(weaponId: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${WEAPON_THUMBNAIL_VIEWBOX}" role="img" aria-label="Unknown weapon" data-weapon="${escapeXml(weaponId)}">` +
    `<title>Unknown weapon</title>` +
    `<rect width="160" height="72" rx="12" fill="#0b1220"/>` +
    `<circle cx="80" cy="36" r="18" fill="none" stroke="#64748b" stroke-width="2" stroke-dasharray="4 4"/>` +
    `<text x="80" y="42" text-anchor="middle" font-family="monospace" font-size="18" fill="#94a3b8">?</text>` +
    `</svg>`
  );
}

/**
 * Original inline SVG markup thumbnail for a weapon (safe for `innerHTML`).
 * Colors and silhouette come from the authored model spec; unknown ids get a
 * neutral placeholder.
 */
export function weaponThumbnailSvg(weaponId: string): string {
  const weapon = getWeapon(weaponId);
  if (!weapon) return fallbackThumbnailSvg(weaponId);
  const gid = gradientId(weapon.id);
  const palette: ArtPalette = {
    body: `url(#${gid})`,
    alt: weapon.model.secondary,
    accent: weapon.model.accent,
    glow: weapon.model.emissive,
    dark: ART_DARK,
  };
  const art = SILHOUETTE_ART[weapon.model.silhouette](palette);
  const safeName = escapeXml(weapon.name);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${WEAPON_THUMBNAIL_VIEWBOX}" role="img" aria-label="${safeName}" data-weapon="${escapeXml(weapon.id)}">` +
    `<title>${safeName}</title>` +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${weapon.model.primary}"/>` +
    `<stop offset="0.55" stop-color="${weapon.model.primary}"/>` +
    `<stop offset="1" stop-color="${weapon.model.secondary}"/>` +
    `</linearGradient></defs>` +
    `<rect width="160" height="72" rx="12" fill="#0b1220"/>` +
    `<ellipse cx="84" cy="36" rx="64" ry="24" fill="${weapon.model.emissive}" opacity="0.10"/>` +
    `<line x1="10" y1="64" x2="150" y2="64" stroke="${weapon.model.accent}" stroke-width="2" opacity="0.55" stroke-linecap="round"/>` +
    `<g>${art}</g>` +
    `<rect x="0.75" y="0.75" width="158.5" height="70.5" rx="11.25" fill="none" stroke="${weapon.model.accent}" stroke-width="1.5" opacity="0.45"/>` +
    `</svg>`
  );
}
