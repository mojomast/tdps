/**
 * GRIPTAPE — OPERATION KICKFLIP component catalog.
 *
 * 120 unlockable components: 8 in each of the 15 ComponentCategory values,
 * spanning all six rarity tiers. Includes the named trick/energy modules
 * (Kickflip Capacitor, Grind Generator, Manual Transmitter, Airtime Amplifier,
 * Perfect Landing Core, Combo Preserver, Timeline Distorter, Patriot Processor)
 * and a set of charm/decal definitions whose ids match the workbench's cosmetic
 * catalog so either picker maps cleanly onto real effects.
 *
 * Pure data + pure lookup helpers. Validated at module load; no side effects.
 */
import { RARITY_TIERS } from '../../contracts/operation';
import type {
  ComponentCategory,
  ComponentDefinition,
  ComponentEffects,
  RarityTier,
  UnlockRequirement,
  WeaponDefinition,
  WeaponFamilyId,
} from '../../contracts/operation';
import { ALL_COMPONENT_CATEGORIES, WEAPON_FAMILY_IDS, getWeapon } from './weapons';

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

export const COMPONENT_CATEGORIES: readonly ComponentCategory[] = ALL_COMPONENT_CATEGORIES;

export const MIN_COMPONENT_COUNT = 108;
export const MIN_COMPONENTS_PER_CATEGORY = 7;
export const MIN_LEGENDARY_COMPONENTS = 10;

export interface CategoryLabel {
  label: string;
  description: string;
}

export const CATEGORY_LABELS: Record<ComponentCategory, CategoryLabel> = {
  holo: {
    label: 'Holo Sight',
    description: 'Projected reticles, rangefinders, and smart-link optics that float above the slide.',
  },
  core: {
    label: 'Core',
    description: 'Reactor hearts and processors that reshape damage, fire rate, and style output.',
  },
  power_cell: {
    label: 'Power Cell',
    description: 'Magazines, capacitors, and battery packs: capacity, reload speed, and discharge rate.',
  },
  elemental: {
    label: 'Elemental',
    description: 'Muzzle converters that turn ordinary rounds into fire, ice, shock, time, or freedom.',
  },
  arcade_fx: {
    label: 'Arcade FX',
    description: 'Hit markers, confetti, scanlines, and other score-chasing arcade flourishes.',
  },
  trick_amp: {
    label: 'Trick Amp',
    description: 'Land tricks, charge the weapon: kickflips, manuals, and airtime become ammunition.',
  },
  momentum: {
    label: 'Momentum',
    description: 'Grind generators, flywheels, and speed converters that turn flow into firepower.',
  },
  combo: {
    label: 'Combo Tech',
    description: 'Combo preservers, slow-motion distorter fields, and chain governors.',
  },
  housing: {
    label: 'Housing',
    description: 'Physical shells, stocks, shrouds, and fairings bolted to the outside.',
  },
  decal: {
    label: 'Decal',
    description: 'Animated paint-on graphics that wrap the shell and shimmer while you skate.',
  },
  charm: {
    label: 'Charm',
    description: 'Dangling lucky trinkets that jingle, glow, and nudge your stats.',
  },
  lighting: {
    label: 'Lighting',
    description: 'Underglow, strobes, auras, and beat-synced reactive light rigs.',
  },
  presentation: {
    label: 'Presentation',
    description: 'Nameplates, freeze-frames, and cut-ins that decide how your weapon enters a room.',
  },
  sound: {
    label: 'Sound Profile',
    description: 'Replacement sound packs: chimes, screeches, vinyl scratches, and full anthems.',
  },
  color: {
    label: 'Color Lab',
    description: 'Preset colour schemes and reactive finishes that repaint patterns and glow.',
  },
};

const CATEGORY_DEFAULT_COLORS: Record<ComponentCategory, string> = {
  holo: '#4cc9f0',
  core: '#f2b33d',
  power_cell: '#77c27a',
  elemental: '#fb923c',
  arcade_fx: '#f472b6',
  trick_amp: '#b678ee',
  momentum: '#58a8e6',
  combo: '#e879f9',
  housing: '#b9ab96',
  decal: '#e5613f',
  charm: '#ffd166',
  lighting: '#fde047',
  presentation: '#f8fafc',
  sound: '#c9a227',
  color: '#b22234',
};

// ---------------------------------------------------------------------------
// Unlock + factory helpers
// ---------------------------------------------------------------------------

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

interface ComponentSeed {
  id: string;
  name: string;
  category: ComponentCategory;
  rarity: RarityTier;
  description: string;
  unlock: UnlockRequirement;
  effects: ComponentEffects;
  compatibleFamilies?: readonly WeaponFamilyId[];
  color?: string;
}

function defineComponent(seed: ComponentSeed): ComponentDefinition {
  const isTopTier = seed.rarity === 'legendary' || seed.rarity === 'unconstitutionally-powerful';
  const def: ComponentDefinition = {
    id: seed.id,
    name: seed.name,
    category: seed.category,
    rarity: seed.rarity,
    description: seed.description,
    unlock: seed.unlock,
    effects: seed.effects,
    legendary: isTopTier,
    visualId: seed.id,
    color: seed.color ?? CATEGORY_DEFAULT_COLORS[seed.category],
  };
  if (seed.compatibleFamilies && seed.compatibleFamilies.length > 0) {
    def.compatibleFamilies = [...seed.compatibleFamilies];
  }
  return def;
}

const n = (notes: readonly string[]): readonly string[] => notes;

// ---------------------------------------------------------------------------
// The 120 components (explicitly authored, 8 per category)
// ---------------------------------------------------------------------------

const RAW_COMPONENTS: ComponentDefinition[] = [
  // ================================ HOLO ==================================
  defineComponent({
    id: 'holo-liberty-reticle',
    name: 'Liberty Reticle',
    category: 'holo',
    rarity: 'common',
    description: 'A floating gold star reticle that projects just above the muzzle and politely points at whatever is ruining the vibe.',
    unlock: unlock.default('Standard-issue optic bundled with every workbench license.'),
    effects: {
      spreadMul: 0.94,
      cosmetic: { glowColor: '#ffd166', presentation: 'reticle-liberty' },
      notes: n(['Projected star reticle tightens spread by 6%.']),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'holo-eagle-rangefinder',
    name: 'Eagle-Eye Rangefinder',
    category: 'holo',
    rarity: 'uncommon',
    description: 'A long blue holo lens that reads distances out loud in a judgmental whisper and highlights targets two rooftops away.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      rangeMul: 1.1,
      critMul: 1.05,
      spreadMul: 1.04,
      cosmetic: { glowColor: '#58a8e6', presentation: 'rangefinder' },
      notes: n(['+10% range and +5% crit multiplier.', 'Wider holo lens costs 4% spread.']),
    },
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'holo-ammo-odometer',
    name: 'Ammo Odometer Holo',
    category: 'holo',
    rarity: 'uncommon',
    description: 'A rolling green counter that ticks down each round with the smug satisfaction of a rental car odometer.',
    unlock: unlock.mission('ch1-m2', 'Complete mission ch1-m2, "The Great Deck Heist".'),
    effects: {
      magazineAdd: 1,
      reloadMul: 0.93,
      cosmetic: { glowColor: '#77c27a', presentation: 'odometer' },
      notes: n(['+1 magazine and 7% faster reloads because you always know exactly what is left.']),
    },
    compatibleFamilies: ['rapid', 'heavy', 'scatter'],
    color: '#77c27a',
  }),
  defineComponent({
    id: 'holo-trick-telemetry',
    name: 'Trick Telemetry HUD',
    category: 'holo',
    rarity: 'rare',
    description: 'Live airtime, rotation, and balance graphs projected in violet. It cannot land tricks for you, but it can judge them in real time.',
    unlock: unlock.styleRank(3, 'Reach Style Rank 3.'),
    effects: {
      trickPowerMul: 1.06,
      styleGainMul: 1.04,
      cosmetic: { glowColor: '#b678ee', presentation: 'telemetry' },
      notes: n(['+6% trick power and +4% style gain while the HUD narrates your airtime.']),
    },
    color: '#b678ee',
  }),
  defineComponent({
    id: 'holo-sector-seven-starmap',
    name: 'Sector Seven Starmap',
    category: 'holo',
    rarity: 'rare',
    description: 'A cyan celestial chart of Marisol Bay overlaid on your sight. The stars are inaccurate, but the ballistics telemetry is not.',
    unlock: unlock.currency(1800, 'Purchase from the workbench for $1,800.'),
    effects: {
      rangeMul: 1.08,
      projectileSpeedMul: 1.08,
      fireRateMul: 0.97,
      cosmetic: { glowColor: '#4cc9f0', presentation: 'starmap' },
      notes: n(['+8% range and +8% projectile speed.', 'Delicate optics slow fire rate by 3%.']),
    },
    compatibleFamilies: ['pulse', 'precision', 'elemental', 'experimental'],
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'holo-threat-bingo',
    name: 'Threat Bingo Holo',
    category: 'holo',
    rarity: 'epic',
    description: 'A five-by-five bingo card that fills in as enemies perform predictable attack patterns. Completing a row pays a score bonus and a brief feeling of superiority.',
    unlock: unlock.challenge('challenge-street-bingo', 'Complete the challenge "Street Bingo" with a 15x combo.'),
    effects: {
      critMul: 1.12,
      scoreMul: 1.05,
      spreadMul: 1.08,
      cosmetic: { glowColor: '#f2b33d', presentation: 'bingo' },
      notes: n(['+12% crit multiplier and +5% score.', 'The bingo card is distracting: +8% spread.']),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'holo-constitution-ticker',
    name: 'Constitution Ticker',
    category: 'holo',
    rarity: 'legendary',
    description: 'A golden scrolling preamble that crawls across your sight, underlining weak points in calligraphy. It is legally binding and also quite large.',
    unlock: unlock.collection('Discover all 15 hidden chapter secrets in Marisol Bay.'),
    effects: {
      critMul: 1.2,
      fireRateMul: 1.06,
      styleGainMul: 1.08,
      spreadMul: 1.05,
      cosmetic: { glowColor: '#ffd166', presentation: 'ticker', emissivePulse: 0.5 },
      notes: n([
        '+20% crit multiplier, +6% fire rate and +8% style gain.',
        'A scrolling preamble occupies part of your sight: +5% spread.',
      ]),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'holo-omniscience-oracle',
    name: 'Omniscience Oracle Sight',
    category: 'holo',
    rarity: 'legendary',
    description: 'A precognitive lens that renders where your shot will land three seconds before you take it, including the part where you regret it.',
    unlock: unlock.boss('admiral-buzzkill', 'Defeat Admiral Buzzkill in Chapter 4.'),
    effects: {
      spreadMul: 0.6,
      critMul: 1.15,
      rangeMul: 1.12,
      moveSpeedMul: 0.97,
      cosmetic: { glowColor: '#00f5d4', presentation: 'oracle', emissivePulse: 0.6 },
      notes: n([
        'Predicts recoil: 40% tighter spread, +15% crit multiplier and +12% range.',
        'Heavy predictive lens slows you by 3%.',
      ]),
    },
    color: '#00f5d4',
  }),

  // ================================ CORE ==================================
  defineComponent({
    id: 'core-sparkplug',
    name: 'Sparkplug Core',
    category: 'core',
    rarity: 'common',
    description: 'A dependable little ignition core that smells faintly of ozone and gets the job done without asking for a pension.',
    unlock: unlock.default('Standard-issue heart of every workbench starter build.'),
    effects: {
      damageMul: 1.04,
      fireRateMul: 1.03,
      reloadMul: 1.06,
      notes: n(['+4% damage and +3% fire rate.', 'Runs hot: reloads take 6% longer.']),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'core-overclock-reactor',
    name: 'Overclock Reactor',
    category: 'core',
    rarity: 'uncommon',
    description: 'Somebody removed the limiter and wrote "faster" on the casing in marker. The reactor has taken this as a personal challenge.',
    unlock: unlock.level(4, 'Reach Skate Level 4.'),
    effects: {
      fireRateMul: 1.12,
      damageMul: 0.93,
      reloadMul: 1.08,
      notes: n(['+12% fire rate.', 'Shaves 7% damage and reloads 8% slower to feed the redline.']),
    },
    color: '#ff6257',
  }),
  defineComponent({
    id: 'core-eco-governor',
    name: 'Eco Governor Core',
    category: 'core',
    rarity: 'uncommon',
    description: 'A sensible green core that schedules every discharge in advance. It is calm, efficient, and refuses to work on weekends.',
    unlock: unlock.currency(900, 'Purchase from the workbench for $900.'),
    effects: {
      damageMul: 1.08,
      fireRateMul: 0.9,
      reloadMul: 0.92,
      notes: n(['+8% damage and 8% faster reloads.', 'Conservative timing cuts fire rate by 10%.']),
    },
    color: '#77c27a',
  }),
  defineComponent({
    id: 'core-audit-loop',
    name: 'Audit-Loop Core',
    category: 'core',
    rarity: 'rare',
    description: 'A blue core that reconciles every round in triplicate. Two rounds are always held in escrow pending review, but the ones that clear hit like a subpoena.',
    unlock: unlock.mission('ch1-m1', 'Complete mission ch1-m1, "Occupy the Pavement".'),
    effects: {
      damageMul: 1.1,
      critMul: 1.08,
      magazineAdd: -2,
      notes: n(['+10% damage and +8% crit multiplier.', 'Two rounds are held in escrow: -2 magazine.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'pulse'],
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'core-null-gyro',
    name: 'Null-Gyro Core',
    category: 'core',
    rarity: 'rare',
    description: 'A stabilized cyan core that keeps every round pointed exactly where you meant, more or less, give or take physics.',
    unlock: unlock.mission('ch2-m1', 'Complete mission ch2-m1, "Rescue on the Loading Dock".'),
    effects: {
      spreadMul: 0.75,
      projectileSpeedMul: 1.1,
      pierceAdd: 1,
      damageMul: 0.96,
      notes: n([
        'Gyro stabilizer cuts spread by 25%, boosts projectile speed 10% and lets rounds pierce one extra target.',
        'Adds weight: -4% damage.',
      ]),
    },
    compatibleFamilies: ['pulse', 'precision', 'rapid', 'experimental'],
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'core-patriot-processor',
    name: 'Patriot Processor',
    category: 'core',
    rarity: 'epic',
    description: 'An energy core with a tiny flag folded inside. It whispers "USA! USA!" on every trigger pull and has never once read the room.',
    unlock: unlock.challenge('challenge-patriot-protocol', 'Complete the challenge "Patriot Protocol" without bailing.'),
    effects: {
      damageMul: 1.1,
      fireRateMul: 0.96,
      styleGainMul: 1.1,
      patrioticTier: 1,
      cosmetic: { glowColor: '#f43f5e', pattern: 'stars', emissivePulse: 0.4 },
      notes: n([
        '+10% damage, +10% style gain and +1 Patriot tier (bonus damage while airborne over open ground).',
        'Patriotic duty cycles fire rate down 4%.',
      ]),
    },
    color: '#b22234',
  }),
  defineComponent({
    id: 'core-fusion-filibuster',
    name: 'Fusion Filibuster Core',
    category: 'core',
    rarity: 'legendary',
    description: 'A furnace-orange fusion core that refuses to stop producing power until every last objection has been heard. It has never heard the last objection.',
    unlock: unlock.mission('ch3-m3', 'Complete mission ch3-m3, "Filibuster at Full Speed".'),
    effects: {
      damageMul: 1.18,
      fireRateMul: 0.9,
      magazineAdd: 8,
      reloadMul: 1.05,
      special: 'core-overflow',
      notes: n([
        '+18% damage and +8 magazine.',
        'Talks itself hoarse: -10% fire rate and +5% reload time.',
        'Special: eliminations while the magazine is over half full vent a burst of fusion plasma.',
      ]),
    },
    compatibleFamilies: ['heavy', 'rapid', 'pulse', 'elemental'],
    color: '#f77f00',
  }),
  defineComponent({
    id: 'core-liberty-fusion-heart',
    name: 'Liberty Fusion Heart',
    category: 'core',
    rarity: 'unconstitutionally-powerful',
    description: 'A miniature star wrapped in red, white, and blue shielding. Engineers insist it is perfectly safe; the star has declined to comment.',
    unlock: unlock.collection('Earn an S rating on all 15 campaign missions.'),
    effects: {
      damageMul: 1.3,
      fireRateMul: 1.08,
      critMul: 1.15,
      styleGainMul: 1.15,
      knockbackMul: 1.2,
      special: 'core-liberty-overdrive',
      cosmetic: { glowColor: '#ffd166', emissivePulse: 0.7 },
      notes: n([
        '+30% damage, +8% fire rate, +15% crit multiplier and style gain, +20% knockback.',
        'Special: every fifth elimination releases a freedom shockwave that staggers nearby enemies.',
      ]),
    },
    color: '#ffd166',
  }),

  // ============================= POWER CELL ===============================
  defineComponent({
    id: 'power-cell-standard',
    name: 'Standard-Issue Battery',
    category: 'power_cell',
    rarity: 'common',
    description: 'A beige battery with a sticker that says "FRESH?" in handwriting nobody recognizes. It has two more rounds in it than the last one.',
    unlock: unlock.default('Found in the workbench drawer next to nine thousand loose screws.'),
    effects: {
      magazineAdd: 2,
      reloadMul: 1.04,
      notes: n(['+2 magazine.', 'Slightly slower reload (+4%).']),
    },
    color: '#b9ab96',
  }),
  defineComponent({
    id: 'power-cell-long-life',
    name: 'Long-Life Cell',
    category: 'power_cell',
    rarity: 'uncommon',
    description: 'A steady green cell rated for six extra shots and one very long bus ride. It sips power instead of gulping it.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      magazineAdd: 6,
      fireRateMul: 0.95,
      notes: n(['+6 magazine.', '-5% fire rate for the steady discharge.']),
    },
    color: '#77c27a',
  }),
  defineComponent({
    id: 'power-cell-rapid-discharge',
    name: 'Rapid-Discharge Pack',
    category: 'power_cell',
    rarity: 'uncommon',
    description: 'A compact yellow pack of tiny capacitors that dump their entire charge in a hurry and then look slightly embarrassed about it.',
    unlock: unlock.currency(1100, 'Purchase from the workbench for $1,100.'),
    effects: {
      fireRateMul: 1.1,
      magazineAdd: -3,
      reloadMul: 0.94,
      notes: n(['+10% fire rate and 6% faster reloads.', 'Smaller cells: -3 magazine.']),
    },
    compatibleFamilies: ['sidearms', 'pulse', 'rapid', 'elemental'],
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'power-cell-deep-cycle',
    name: 'Deep-Cycle Megacell',
    category: 'power_cell',
    rarity: 'rare',
    description: 'A blue marine-grade battery bank that adds a dozen rounds and roughly one breezeblock of mass. It is very proud of its capacity.',
    unlock: unlock.level(6, 'Reach Skate Level 6.'),
    effects: {
      magazineAdd: 12,
      reloadMul: 1.15,
      moveSpeedMul: 0.97,
      notes: n(['+12 magazine.', 'Heavy cells reload 15% slower and slow you by 3%.']),
    },
    compatibleFamilies: ['heavy', 'rapid', 'pulse', 'scatter'],
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'power-cell-volt-stack',
    name: 'Volt-Stack Supercell',
    category: 'power_cell',
    rarity: 'rare',
    description: 'Layered cyan wafers that push each round out of the barrel with a small, enthusiastic lightning bolt.',
    unlock: unlock.mission('ch2-m3', 'Complete mission ch2-m3, "The Forklift King\'s Cargo".'),
    effects: {
      fireRateMul: 1.08,
      projectileSpeedMul: 1.12,
      magazineAdd: -2,
      notes: n(['+8% fire rate and +12% projectile speed.', 'Voltage overhead: -2 magazine.']),
    },
    compatibleFamilies: ['pulse', 'elemental', 'experimental', 'rapid'],
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'power-cell-thermal',
    name: 'Thermal Cell',
    category: 'power_cell',
    rarity: 'epic',
    description: 'An orange heat-sink cell wrapped in warning tape. The warning tape is mostly decorative, which is exactly what the warning tape says.',
    unlock: unlock.boss('forklift-king', 'Defeat the Forklift King in Chapter 2.'),
    effects: {
      magazineAdd: 10,
      damageMul: 1.06,
      reloadMul: 1.12,
      fireRateMul: 0.96,
      notes: n(['+10 magazine and +6% damage.', 'Thermal throttling: -4% fire rate and +12% reload time.']),
    },
    compatibleFamilies: ['heavy', 'elemental', 'rapid'],
    color: '#fb923c',
  }),
  defineComponent({
    id: 'power-cell-big-battery-bill',
    name: 'Big Battery Bill',
    category: 'power_cell',
    rarity: 'legendary',
    description: 'A sweeping forty-round battery bill that was passed at two in the morning. It includes funding for faster reloads, a bridge to nowhere, and two earmarks for more battery.',
    unlock: unlock.currency(6500, 'Purchase from the workbench for $6,500.'),
    effects: {
      magazineAdd: 40,
      reloadMul: 0.8,
      fireRateMul: 0.9,
      moveSpeedMul: 0.96,
      notes: n([
        '+40 magazine and 20% faster reloads.',
        'A large omnibus of a battery: -10% fire rate and -4% move speed.',
      ]),
    },
    compatibleFamilies: ['heavy', 'rapid', 'pulse', 'scatter', 'legendary'],
    color: '#ff6257',
  }),
  defineComponent({
    id: 'power-cell-quantum-capacitor',
    name: 'Quantum Capacitor Cell',
    category: 'power_cell',
    rarity: 'unconstitutionally-powerful',
    description: 'A violet capacitor that begins reloading in every possible timeline at once and simply keeps the version where it already finished.',
    unlock: unlock.challenge('challenge-quantum-kickflip', 'Score 100,000 points in one combo during the challenge "Quantum Kickflip".'),
    effects: {
      magazineAdd: 24,
      fireRateMul: 1.15,
      reloadMul: 0.7,
      projectileSpeedMul: 1.1,
      special: 'cell-quantum-reload',
      cosmetic: { glowColor: '#e879f9', emissivePulse: 0.8 },
      notes: n([
        '+24 magazine, +15% fire rate, 30% faster reloads and +10% projectile speed.',
        'Special: reloads begin in every timeline at once; canceling a reload refunds 10% of the magazine.',
      ]),
    },
    color: '#e879f9',
  }),

  // ============================== ELEMENTAL ===============================
  defineComponent({
    id: 'elemental-arc-tap',
    name: 'Arc Tap Converter',
    category: 'elemental',
    rarity: 'common',
    description: 'A bolt-on spark gap that turns every round into a lightly seasoned static shock. It is less "lightning" and more "aggressive carpet".',
    unlock: unlock.default('A starter converter included with the elemental safety pamphlet.'),
    effects: {
      element: 'shock',
      elementDamage: 0.15,
      damageMul: 0.97,
      notes: n(['Converts all damage to Shock with +15% elemental damage.', 'Diverted energy costs 3% base damage.']),
    },
    color: '#fde047',
  }),
  defineComponent({
    id: 'elemental-capsaicin',
    name: 'Capsaicin Converter',
    category: 'elemental',
    rarity: 'uncommon',
    description: 'An orange nozzle insert that injects a pepper extract so hot it has its own legal representation. Ignites targets and your sense of smell.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      element: 'fire',
      elementDamage: 0.22,
      damageMul: 0.96,
      notes: n(['Converts all damage to Fire with +22% elemental damage.', 'Heat bloom costs 4% base damage; ignited enemies burn over time.']),
    },
    color: '#fb923c',
  }),
  defineComponent({
    id: 'elemental-cryo-coil',
    name: 'Cryo Coil Converter',
    category: 'elemental',
    rarity: 'uncommon',
    description: 'A frost-blue coil that flash-freezes each round on the way out. It slows enemies down and makes them dramatically easier to shatter.',
    unlock: unlock.currency(1500, 'Purchase from the workbench for $1,500.'),
    effects: {
      element: 'ice',
      elementDamage: 0.2,
      fireRateMul: 0.95,
      notes: n(['Converts all damage to Ice with +20% elemental damage.', 'Frozen cycling slows fire rate by 5%; chilled enemies move slower.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'pulse', 'precision', 'heavy', 'legendary'],
    color: '#7dd3fc',
  }),
  defineComponent({
    id: 'elemental-bio-sludge',
    name: 'Bio-Sludge Converter',
    category: 'elemental',
    rarity: 'rare',
    description: 'A lime-green siphon that marinates rounds in a mystery slurry. The label lists the ingredients as "yes" and the effects as "lingering".',
    unlock: unlock.mission('ch2-m2', 'Complete mission ch2-m2, "Night Shift at the Trick Warehouse".'),
    effects: {
      element: 'toxic',
      elementDamage: 0.26,
      damageMul: 0.94,
      reloadMul: 1.06,
      notes: n([
        'Converts all damage to Toxic with +26% elemental damage.',
        'Sticky slurry: -6% base damage and +6% reload time; toxic clouds linger.',
      ]),
    },
    compatibleFamilies: ['rapid', 'scatter', 'heavy', 'elemental', 'experimental'],
    color: '#a3e635',
  }),
  defineComponent({
    id: 'elemental-gravity-well',
    name: 'Gravity Well Converter',
    category: 'elemental',
    rarity: 'rare',
    description: 'An indigo ring that gives every round its own tiny center of gravity. Targets hit by it feel suddenly nostalgic for the floor.',
    unlock: unlock.mission('ch4-m1', 'Complete mission ch4-m1, "Trophies of the Unfun".'),
    effects: {
      element: 'gravity',
      elementDamage: 0.24,
      splashRadiusAdd: 0.5,
      projectileSpeedMul: 0.9,
      notes: n([
        'Converts all damage to Gravity with +24% elemental damage and +0.5m splash radius.',
        'Heavy rounds travel 10% slower; hit enemies are dragged toward impact points.',
      ]),
    },
    compatibleFamilies: ['heavy', 'elemental', 'experimental', 'legendary'],
    color: '#818cf8',
  }),
  defineComponent({
    id: 'elemental-chronon',
    name: 'Chronon Converter',
    category: 'elemental',
    rarity: 'epic',
    description: 'An amber hourglass valve that loads each round with a sliver of borrowed time. Enemies hit by it arrive at their next mistake slightly early.',
    unlock: unlock.level(11, 'Reach Skate Level 11.'),
    effects: {
      element: 'time',
      elementDamage: 0.3,
      fireRateMul: 0.9,
      styleGainMul: 1.08,
      notes: n([
        'Converts all damage to Time with +30% elemental damage and +8% style gain.',
        'Temporal drag: -10% fire rate; slowed enemies drop extra style orbs.',
      ]),
    },
    compatibleFamilies: ['precision', 'experimental', 'elemental', 'legendary'],
    color: '#fbbf24',
  }),
  defineComponent({
    id: 'elemental-qubit',
    name: 'Qubit Converter',
    category: 'elemental',
    rarity: 'legendary',
    description: 'A magenta emitter that entangles each round with a version of itself that already hit. Both versions insist they did the work.',
    unlock: unlock.challenge('challenge-superposition', 'Land three different flip tricks in one combo during "Superposition".'),
    effects: {
      element: 'quantum',
      elementDamage: 0.4,
      critMul: 1.1,
      spreadMul: 1.12,
      notes: n([
        'Converts all damage to Quantum with +40% elemental damage and +10% crit multiplier.',
        'Probability spread: +12% spread; quantum hits randomly duplicate or phase through shields.',
      ]),
    },
    color: '#e879f9',
  }),
  defineComponent({
    id: 'elemental-freedom',
    name: 'Freedom Converter',
    category: 'elemental',
    rarity: 'unconstitutionally-powerful',
    description: 'A red-white-and-blue chamber that converts ammunition into pure, weaponized liberty. Diplomatic relations with nearby walls have been suspended indefinitely.',
    unlock: unlock.collection('Own at least 80 different components.'),
    effects: {
      element: 'freedom',
      elementDamage: 0.5,
      damageMul: 1.08,
      splashRadiusAdd: 0.8,
      styleGainMul: 1.1,
      special: 'element-freedom-burst',
      cosmetic: { glowColor: '#f43f5e', emissivePulse: 0.8, pattern: 'stars' },
      notes: n([
        'Converts all damage to Freedom with +50% elemental damage.',
        '+8% base damage, +0.8m splash radius and +10% style gain.',
        'Special: every 10th shot releases a bald eagle of pure light that seeks the nearest enemy.',
      ]),
    },
    color: '#f43f5e',
  }),

  // =============================== ARCADE FX ==============================
  defineComponent({
    id: 'arcade-hit-sprites',
    name: 'Hit-Marker Sprites',
    category: 'arcade_fx',
    rarity: 'common',
    description: 'Sprinkle-style hit markers that pop into confetti whenever a round connects. Purely cosmetic, apart from the score counter that mysteriously rounds up.',
    unlock: unlock.default('Enabled by default on every workbench build, because of course it is.'),
    effects: {
      scoreMul: 1.03,
      cosmetic: { presentation: 'hit-sprites', glowColor: '#ffd166' },
      notes: n(['+3% score; every hit pops a crisp comic-style hit marker.']),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'arcade-pixel-confetti',
    name: 'Pixel Confetti Burst',
    category: 'arcade_fx',
    rarity: 'uncommon',
    description: 'Eliminations detonate into a burst of square pink confetti rendered at a loving 320 by 180 resolution.',
    unlock: unlock.level(2, 'Reach Skate Level 2.'),
    effects: {
      styleGainMul: 1.05,
      spreadMul: 1.03,
      cosmetic: { presentation: 'pixel-confetti', glowColor: '#f472b6' },
      notes: n(['+5% style gain from every elimination.', 'Confetti in your eye: +3% spread.']),
    },
    color: '#f472b6',
  }),
  defineComponent({
    id: 'arcade-slot-machine',
    name: 'Combo Counter Slot Machine',
    category: 'arcade_fx',
    rarity: 'uncommon',
    description: 'Your combo counter becomes a three-reel slot machine. Triple sevens do nothing mechanical, but they feel enormous.',
    unlock: unlock.currency(1300, 'Purchase from the workbench for $1,300.'),
    effects: {
      scoreMul: 1.08,
      xpMul: 1.05,
      reloadMul: 1.05,
      cosmetic: { presentation: 'slot-machine', glowColor: '#f2b33d' },
      notes: n(['+8% score and +5% XP.', 'Waiting for the reels: +5% reload time.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'pulse', 'scatter', 'legendary'],
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'arcade-crt-muzzle',
    name: 'CRT Scanline Muzzle',
    category: 'arcade_fx',
    rarity: 'rare',
    description: 'Every muzzle flash arrives with rolling scanlines and a faint cathode hum, as if your weapon is being broadcast from 1987.',
    unlock: unlock.mission('ch1-m1', 'Complete mission ch1-m1, "Occupy the Pavement".'),
    effects: {
      fireRateMul: 1.05,
      xpMul: 1.06,
      cosmetic: { presentation: 'crt-muzzle', glowColor: '#4cc9f0', emissivePulse: 0.5 },
      notes: n(['+5% fire rate and +6% XP; muzzle flashes render as CRT scanlines.']),
    },
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'arcade-boss-bumper',
    name: 'Boss Pinball Bumper',
    category: 'arcade_fx',
    rarity: 'rare',
    description: 'Boss health bars get pinball bumpers bolted to their sides. Every hit rings a bell, flashes 10,000 points, and is legally distinct from any real machine.',
    unlock: unlock.boss('forklift-king', 'Defeat the Forklift King in Chapter 2.'),
    effects: {
      scoreMul: 1.12,
      damageMul: 0.97,
      cosmetic: { presentation: 'pinball-bumper', glowColor: '#ff6257', emissivePulse: 0.6 },
      notes: n(['+12% score from boss and elite eliminations.', 'Flashy bumper adds weight: -3% damage.']),
    },
    compatibleFamilies: ['scatter', 'heavy', 'pulse', 'legendary'],
    color: '#ff6257',
  }),
  defineComponent({
    id: 'arcade-8bit-explosions',
    name: '8-Bit Explosion Pack',
    category: 'arcade_fx',
    rarity: 'epic',
    description: 'Replaces every detonation with a chunky sprite-sheet fireball, complete with a synthesized "boom" that the neighbours can hear in their fillings.',
    unlock: unlock.mission('ch3-m2', 'Complete mission ch3-m2, "The People Demand a Half-Pipe".'),
    effects: {
      splashRadiusAdd: 0.6,
      splashDamageMul: 1.12,
      scoreMul: 1.06,
      styleGainMul: 1.06,
      cosmetic: { presentation: '8bit-explosions', glowColor: '#77c27a' },
      notes: n(['+0.6m splash radius, +12% splash damage, +6% score and style gain.']),
    },
    compatibleFamilies: ['heavy', 'scatter', 'elemental', 'experimental', 'legendary'],
    color: '#77c27a',
  }),
  defineComponent({
    id: 'arcade-high-score-fireworks',
    name: 'High-Score Fireworks',
    category: 'arcade_fx',
    rarity: 'legendary',
    description: 'A full arcade attract-mode light show fires off every time you clear a room. The frame rate forgives you; the style meter showers you with points.',
    unlock: unlock.styleRank(9, 'Reach Style Rank 9.'),
    effects: {
      styleGainMul: 1.15,
      scoreMul: 1.15,
      xpMul: 1.1,
      reloadMul: 1.08,
      cosmetic: { presentation: 'high-score-fireworks', glowColor: '#f2b33d', emissivePulse: 0.8 },
      notes: n([
        '+15% style gain, +15% score and +10% XP.',
        'Every elimination triggers a fireworks display; +8% reload time while it plays.',
      ]),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'arcade-continue-screen',
    name: 'Continue? Screen',
    category: 'arcade_fx',
    rarity: 'unconstitutionally-powerful',
    description: 'When a combo would be lost, a giant glowing countdown appears and gives you nine seconds to press your luck. Arcade rules now apply to real life.',
    unlock: unlock.challenge('challenge-arcade-perfect', 'Clear "Arcade Perfect" without continuing.'),
    effects: {
      scoreMul: 1.25,
      xpMul: 1.2,
      comboGuard: 0.35,
      special: 'arcade-continue',
      cosmetic: { presentation: 'continue-screen', glowColor: '#ff6257', emissivePulse: 0.9 },
      notes: n([
        '+25% score and +20% XP.',
        'Special: once per run, a wiped combo offers a 9-second CONTINUE countdown instead of vanishing.',
      ]),
    },
    color: '#ff6257',
  }),

  // =============================== TRICK AMP ==============================
  defineComponent({
    id: 'trick-heelflip-dynamo',
    name: 'Heelflip Dynamo',
    category: 'trick_amp',
    rarity: 'common',
    description: 'A tiny dynamo that spins whenever your front foot flicks forward. It is not powerful, but it is extremely proud of every heelflip.',
    unlock: unlock.default('A rookie trick-amp handed out with the first workbench voucher.'),
    effects: {
      kickflipCharge: 0.05,
      styleGainMul: 1.03,
      notes: n(['Heelflips charge the weapon by 5% of a magazine.', '+3% style gain.']),
    },
    color: '#b9ab96',
  }),
  defineComponent({
    id: 'trick-manual-transmitter',
    name: 'Manual Transmitter',
    category: 'trick_amp',
    rarity: 'uncommon',
    description: 'A balanced little radio module tuned to the exact frequency of a squeaky wheel. Holds your manual longer and stretches every power-up you ride through.',
    unlock: unlock.level(2, 'Reach Skate Level 2.'),
    effects: {
      manualPowerupExtend: 0.25,
      trickPowerMul: 1.05,
      notes: n(['Manual balance lasts 25% longer and manual tricks extend active power-ups by 25%.', '+5% trick power.']),
    },
    color: '#77c27a',
  }),
  defineComponent({
    id: 'trick-big-air-battery',
    name: 'Big Air Battery',
    category: 'trick_amp',
    rarity: 'uncommon',
    description: 'A chunky airtime cell that charges faster the longer you stay off the ground. It considers the ground a personal insult.',
    unlock: unlock.currency(1200, 'Purchase from the workbench for $1,200.'),
    effects: {
      airtimeEnergyBonus: 0.12,
      kickflipCharge: 0.04,
      notes: n(['+12% style energy from airtime and flip tricks charge 4% of a magazine.']),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'trick-kickflip-capacitor',
    name: 'Kickflip Capacitor',
    category: 'trick_amp',
    rarity: 'rare',
    description: 'A compact cyan capacitor that stores one clean kickflip worth of charge and spends it on your next trigger pull. It has turned the board into a magazine.',
    unlock: unlock.level(5, 'Reach Skate Level 5.'),
    effects: {
      kickflipCharge: 0.18,
      styleGainMul: 1.06,
      fireRateMul: 0.97,
      cosmetic: { glowColor: '#4cc9f0', emissivePulse: 0.4 },
      notes: n([
        'Kickflips charge the weapon by 18% of a magazine.',
        '+6% style gain.',
        'Capacitor hum: -3% fire rate.',
      ]),
    },
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'trick-airtime-amplifier',
    name: 'Airtime Amplifier',
    category: 'trick_amp',
    rarity: 'rare',
    description: 'A blue amplifier that rewards every second spent above the coping. The longer the hang time, the louder the style meter gets.',
    unlock: unlock.mission('ch2-m1', 'Complete mission ch2-m1, "Rescue on the Loading Dock".'),
    effects: {
      airtimeEnergyBonus: 0.2,
      trickPowerMul: 1.08,
      moveSpeedMul: 0.97,
      notes: n([
        '+20% style energy from airtime and +8% trick power.',
        'Bulky heatsink housing: -3% move speed.',
      ]),
    },
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'trick-grind-to-trick-relay',
    name: 'Grind-to-Trick Relay',
    category: 'trick_amp',
    rarity: 'rare',
    description: 'A relay that banks the sound of trucks on steel and converts it into charge the moment you pop off a rail into a flip.',
    unlock: unlock.challenge('challenge-grind-relay', 'Chain three grinds into flip tricks in one combo during "Grind Relay".'),
    effects: {
      grindEnergyPerSec: 2,
      kickflipCharge: 0.06,
      trickPowerMul: 1.04,
      notes: n(['+2 grind energy per second, flip tricks after grinds charge 6% of a magazine, +4% trick power.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'pulse', 'legendary'],
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'trick-perfect-landing-core',
    name: 'Perfect Landing Core',
    category: 'trick_amp',
    rarity: 'epic',
    description: 'A violet landing computer that deploys a brief energy shield whenever your bolts touch down perfectly. It also quietly charges the weapon out of respect for your knees.',
    unlock: unlock.mission('ch3-m3', 'Complete mission ch3-m3, "Filibuster at Full Speed".'),
    effects: {
      perfectLandingShield: 0.3,
      kickflipCharge: 0.05,
      moveSpeedMul: 1.02,
      cosmetic: { glowColor: '#b678ee', emissivePulse: 0.4 },
      notes: n([
        'Perfect landings grant a shield worth 30% of max health.',
        'Landing any flip trick also charges 5% of a magazine.',
        '+2% move speed.',
      ]),
    },
    color: '#b678ee',
  }),
  defineComponent({
    id: 'trick-infinite-ollie-loop',
    name: 'Infinite Ollie Loop',
    category: 'trick_amp',
    rarity: 'unconstitutionally-powerful',
    description: 'An impossible gold loop that feeds every flip trick back into itself. Physicists have asked you to stop; the style meter has asked you to keep going.',
    unlock: unlock.challenge('challenge-infinite-ollie', 'Land 50 flip tricks in a single run during "Infinite Ollie".'),
    effects: {
      kickflipCharge: 0.35,
      airtimeEnergyBonus: 0.3,
      perfectLandingShield: 0.25,
      trickPowerMul: 1.2,
      moveSpeedMul: 0.95,
      special: 'trick-infinite-ollie',
      cosmetic: { glowColor: '#f2b33d', emissivePulse: 0.8 },
      notes: n([
        'Every flip trick charges 35% of a magazine; +30% airtime energy and +20% trick power.',
        'Perfect landings shield 25% of max health.',
        'Special: repeating the same flip never reduces its charge, but the heavy loop slows you 5%.',
      ]),
    },
    color: '#f2b33d',
  }),

  // =============================== MOMENTUM ===============================
  defineComponent({
    id: 'momentum-converter',
    name: 'Momentum Converter',
    category: 'momentum',
    rarity: 'common',
    description: 'A basic kinetic converter that siphons a trickle of style energy whenever you grind. It is small, reliable, and smells like a train set.',
    unlock: unlock.default('A starter momentum module bolted under every workbench bench.'),
    effects: {
      grindEnergyPerSec: 1.5,
      styleGainMul: 1.03,
      notes: n(['Grinding generates 1.5 style energy per second.', '+3% style gain.']),
    },
    color: '#b9ab96',
  }),
  defineComponent({
    id: 'momentum-grind-generator',
    name: 'Grind Generator',
    category: 'momentum',
    rarity: 'uncommon',
    description: 'A green alternator that hums louder the longer you stay on a rail. Every grind pours energy into the style tank while the trucks sing.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      grindEnergyPerSec: 5,
      kickflipCharge: 0.03,
      moveSpeedMul: 0.99,
      cosmetic: { glowColor: '#77c27a', emissivePulse: 0.3 },
      notes: n([
        'Grinding generates 5 style energy per second and trick exits charge 3% of a magazine.',
        'Alternator drag: -1% move speed.',
      ]),
    },
    color: '#77c27a',
  }),
  defineComponent({
    id: 'momentum-rail-boost-flywheel',
    name: 'Rail-Boost Flywheel',
    category: 'momentum',
    rarity: 'uncommon',
    description: 'A spinning blue flywheel that keeps your speed up between rails. It is heavy enough to cost a little trick flourish and fast enough to make you forget.',
    unlock: unlock.currency(950, 'Purchase from the workbench for $950.'),
    effects: {
      grindEnergyPerSec: 3,
      moveSpeedMul: 1.05,
      trickPowerMul: 0.96,
      notes: n(['+3 grind energy per second and +5% move speed.', 'Spinning mass costs 4% trick power.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'legendary'],
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'momentum-downhill-dynamo',
    name: 'Downhill Dynamo',
    category: 'momentum',
    rarity: 'rare',
    description: 'A cyan dynamo that converts steep hills into pure velocity. It does not care how you get back up; that is a you problem.',
    unlock: unlock.level(6, 'Reach Skate Level 6.'),
    effects: {
      moveSpeedMul: 1.1,
      trickPowerMul: 1.04,
      damageMul: 0.96,
      notes: n(['+10% move speed and +4% trick power.', 'Speed over stopping power: -4% damage.']),
    },
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'momentum-pump-prime',
    name: 'Pump-Prime Converter',
    category: 'momentum',
    rarity: 'rare',
    description: 'A green pump module that tops up energy on every transition and slightly loosens your aim, because who has time to sight properly when going this fast?',
    unlock: unlock.mission('ch1-m3', 'Complete mission ch1-m3, "Citation for the Commissioner".'),
    effects: {
      moveSpeedMul: 1.05,
      airtimeEnergyBonus: 0.12,
      reloadMul: 0.95,
      spreadMul: 1.05,
      notes: n(['+5% move speed, +12% airtime energy and 5% faster reloads.', 'Sketchy pumping: +5% spread.']),
    },
    compatibleFamilies: ['sidearms', 'scatter', 'rapid', 'pulse', 'legendary'],
    color: '#77c27a',
  }),
  defineComponent({
    id: 'momentum-slappy-turbo',
    name: 'Slappy Turbo',
    category: 'momentum',
    rarity: 'epic',
    description: 'A violet turbo that spools up from curb slaps and parking blocks. The worst the spot, the faster it spins; it is basically powered by disrespect.',
    unlock: unlock.boss('fun-police-commissioner', 'Defeat the Fun Police Commissioner in Chapter 1.'),
    effects: {
      grindEnergyPerSec: 6,
      kickflipCharge: 0.08,
      fireRateMul: 1.06,
      styleGainMul: 1.06,
      notes: n(['+6 grind energy per second, +8% flip-trick charge, +6% fire rate and style gain.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'pulse', 'experimental', 'legendary'],
    color: '#b678ee',
  }),
  defineComponent({
    id: 'momentum-continental-drift',
    name: 'Continental Drift Drive',
    category: 'momentum',
    rarity: 'legendary',
    description: 'A red-hot drive train that moves with the tectonic confidence of an entire landmass. It is fast, it is powerful, and it does not corner so much as negotiate.',
    unlock: unlock.challenge('challenge-continental-drift', 'Hold a 20x combo while moving for 60 seconds in "Continental Drift".'),
    effects: {
      moveSpeedMul: 1.16,
      trickPowerMul: 1.12,
      grindEnergyPerSec: 4,
      spreadMul: 1.12,
      reloadMul: 1.08,
      cosmetic: { glowColor: '#ff6257', emissivePulse: 0.5 },
      notes: n([
        '+16% move speed, +12% trick power and +4 grind energy per second.',
        'Moving the whole continent: +12% spread and +8% reload time.',
      ]),
    },
    color: '#ff6257',
  }),
  defineComponent({
    id: 'momentum-perpetual-motion',
    name: 'Perpetual Motion Machine',
    category: 'momentum',
    rarity: 'legendary',
    description: 'A golden flywheel that appears to generate energy from nothing, which is impossible, illegal, and extremely helpful on a long combo.',
    unlock: unlock.styleRank(14, 'Reach Style Rank 14.'),
    effects: {
      moveSpeedMul: 1.08,
      grindEnergyPerSec: 8,
      airtimeEnergyBonus: 0.25,
      manualPowerupExtend: 0.15,
      fireRateMul: 1.05,
      reloadMul: 0.9,
      cosmetic: { glowColor: '#f2b33d', emissivePulse: 0.7 },
      notes: n([
        '+8% move speed, +8 grind energy per second, +25% airtime energy and +15% manual power-up duration.',
        '+5% fire rate and 10% faster reloads.',
      ]),
    },
    color: '#f2b33d',
  }),

  // ================================ COMBO =================================
  defineComponent({
    id: 'combo-multiplier-gasket',
    name: 'Multiplier Gasket',
    category: 'combo',
    rarity: 'common',
    description: 'A rubber gasket that keeps a tiny sliver of your combo from leaking out when the timer runs dry. It is not much, but it is yours.',
    unlock: unlock.default('A basic combo-saver included with the workbench toolkit.'),
    effects: {
      comboGuard: 0.04,
      notes: n(['Preserves 4% of a combo when the timer runs out.']),
    },
    color: '#b9ab96',
  }),
  defineComponent({
    id: 'combo-variety-pack',
    name: 'Variety Pack Processor',
    category: 'combo',
    rarity: 'uncommon',
    description: 'A green chip that pays a small bonus whenever you switch trick categories instead of mashing the same flip forty times.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      styleGainMul: 1.06,
      xpMul: 1.04,
      scoreMul: 1.04,
      notes: n(['+6% style gain and +4% XP and score for mixing up trick categories.']),
    },
    color: '#77c27a',
  }),
  defineComponent({
    id: 'combo-bank-or-bust',
    name: 'Bank-or-Bust Chip',
    category: 'combo',
    rarity: 'uncommon',
    description: 'A high-stakes yellow chip that boosts every banked combo and quietly removes some of your safety net. The house always wins, unless you are the house.',
    unlock: unlock.currency(1700, 'Purchase from the workbench for $1,700.'),
    effects: {
      scoreMul: 1.1,
      comboGuard: -0.05,
      damageMul: 0.97,
      notes: n(['+10% banked score.', 'High stakes: 5% less combo protection and -3% damage.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'pulse', 'precision', 'legendary'],
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'combo-preserver',
    name: 'Combo Preserver',
    category: 'combo',
    rarity: 'rare',
    description: 'A blue jar of lightning that catches a full fifth of your combo before it hits the pavement. It cannot save your dignity, but it can save your multiplier.',
    unlock: unlock.level(7, 'Reach Skate Level 7.'),
    effects: {
      comboGuard: 0.2,
      styleGainMul: 1.04,
      fireRateMul: 0.97,
      cosmetic: { glowColor: '#58a8e6', emissivePulse: 0.3 },
      notes: n([
        'Preserves 20% of a combo when it would otherwise drop.',
        '+4% style gain.',
        'Backup capacitors: -3% fire rate.',
      ]),
    },
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'combo-chain-governor',
    name: 'Chain-Reaction Governor',
    category: 'combo',
    rarity: 'rare',
    description: 'A cyan governor that keeps long chains smooth and reloads brisk, as if the whole combo were running on a freshly oiled chain.',
    unlock: unlock.mission('ch2-m1', 'Complete mission ch2-m1, "Rescue on the Loading Dock".'),
    effects: {
      styleGainMul: 1.08,
      comboGuard: 0.08,
      reloadMul: 0.94,
      notes: n(['+8% style gain, +8% combo guard and 6% faster reloads.']),
    },
    color: '#4cc9f0',
  }),
  defineComponent({
    id: 'combo-bail-proof-bumper',
    name: 'Bail-Proof Bumper',
    category: 'combo',
    rarity: 'epic',
    description: 'A violet bumper made from recycled pool noodles and stubbornness. It cushions your combination and your knees, at a small cost to stopping power.',
    unlock: unlock.mission('ch3-m1', 'Complete mission ch3-m1, "Sticker the Vote".'),
    effects: {
      comboGuard: 0.15,
      perfectLandingShield: 0.15,
      moveSpeedMul: 1.03,
      damageMul: 0.95,
      notes: n([
        '+15% combo guard, perfect landings grant a 15% shield and +3% move speed.',
        'Soft bumper pads: -5% damage.',
      ]),
    },
    compatibleFamilies: ['sidearms', 'scatter', 'pulse', 'experimental', 'legendary'],
    color: '#b678ee',
  }),
  defineComponent({
    id: 'combo-timeline-distorter',
    name: 'Timeline Distorter',
    category: 'combo',
    rarity: 'legendary',
    description: 'A violet distortion coil that slows the world to a crawl whenever your combo chain gets long enough. Time is a suggestion; your combo is a commitment.',
    unlock: unlock.boss('supreme-director-null', 'Defeat Supreme Director Null in Chapter 5.'),
    effects: {
      slowMoOnChain: 0.35,
      slowMoPower: 0.2,
      comboGuard: 0.1,
      fireRateMul: 0.94,
      cosmetic: { glowColor: '#e879f9', emissivePulse: 0.7 },
      notes: n([
        'Chains of 5+ tricks slow time by 35% for 2 seconds and boost damage during slow-mo by 20%.',
        '+10% combo guard.',
        'Temporal drag: -6% fire rate.',
      ]),
    },
    color: '#e879f9',
  }),
  defineComponent({
    id: 'combo-perpetual-combo-engine',
    name: 'Perpetual Combo Engine',
    category: 'combo',
    rarity: 'unconstitutionally-powerful',
    description: 'An engine that treats the combo timer as a polite opening offer. Half of every combo survives a bail, and the rest of it keeps time slow enough to rebuild.',
    unlock: unlock.styleRank(15, 'Reach Style Rank 15.'),
    effects: {
      comboGuard: 0.5,
      slowMoOnChain: 0.25,
      slowMoPower: 0.15,
      styleGainMul: 1.2,
      scoreMul: 1.15,
      damageMul: 1.05,
      special: 'combo-perpetual-engine',
      cosmetic: { glowColor: '#ff6257', emissivePulse: 0.8 },
      notes: n([
        'Preserves 50% of a combo on a bail and slows time on every 5-trick chain.',
        '+20% style gain, +15% score and +5% damage.',
        'Special: the combo timer never drops below 2 seconds while you are airborne.',
      ]),
    },
    color: '#ff6257',
  }),

  // =============================== HOUSING ================================
  defineComponent({
    id: 'housing-ollie-ply',
    name: 'Ollie-Ply Skate Deck Housing',
    category: 'housing',
    rarity: 'common',
    description: 'A seven-ply maple shell with a grip-tape cheek rest. It is light, it is fast, and it splinters if you look at it sternly.',
    unlock: unlock.default('Cut from a retired deck in the garage scrap pile.'),
    effects: {
      moveSpeedMul: 1.03,
      damageMul: 0.97,
      notes: n(['Seven-ply maple shell: +3% move speed.', 'Light and hollow: -3% damage.']),
    },
    color: '#d9a441',
  }),
  defineComponent({
    id: 'housing-liberty-bell',
    name: 'Liberty Bell Shell',
    category: 'housing',
    rarity: 'uncommon',
    description: 'A flared bronze shell shaped like a certain famous cracked bell. It splits every shot into one extra pellet and rings like a dinner bell on every trigger pull.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      knockbackMul: 1.12,
      pelletAdd: 1,
      spreadMul: 1.1,
      fireRateMul: 0.97,
      notes: n([
        '+12% knockback and +1 pellet from the flared bronze bell.',
        'Wider bell pattern: +10% spread.',
        'Cracked acoustics: -3% fire rate.',
      ]),
    },
    compatibleFamilies: ['scatter', 'heavy', 'sidearms', 'legendary'],
    color: '#b08d57',
  }),
  defineComponent({
    id: 'housing-carbon-weave',
    name: 'Carbon-Weave Stock',
    category: 'housing',
    rarity: 'uncommon',
    description: 'A matte carbon stock that is stiff, light, and expensive-looking. It keeps your groups tight and your posture slightly slower.',
    unlock: unlock.currency(1250, 'Purchase from the workbench for $1,250.'),
    effects: {
      spreadMul: 0.9,
      moveSpeedMul: 0.98,
      notes: n(['Rigid weave tightens spread by 10%.', 'Stiff stock costs 2% move speed.']),
    },
    compatibleFamilies: ['rapid', 'pulse', 'precision', 'sidearms'],
    color: '#495057',
  }),
  defineComponent({
    id: 'housing-chrome-bumper',
    name: 'Chrome Bumper Housing',
    category: 'housing',
    rarity: 'rare',
    description: 'Mirror-polished bumpers that make your weapon look like it won a beauty pageant and hit like it won the fight afterward. Heavy, shiny, and worth it.',
    unlock: unlock.mission('ch1-m2', 'Complete mission ch1-m2, "The Great Deck Heist".'),
    effects: {
      knockbackMul: 1.1,
      critMul: 1.06,
      moveSpeedMul: 0.96,
      notes: n(['+10% knockback and +6% crit multiplier.', 'Heavy chrome plating: -4% move speed.']),
      cosmetic: { glowColor: '#e2e8f0', emissivePulse: 0.3 },
    },
    color: '#cbd5e1',
  }),
  defineComponent({
    id: 'housing-vault-door',
    name: 'Vault-Door Casing',
    category: 'housing',
    rarity: 'rare',
    description: 'A reinforced green casing built from a decommissioned vault door. It hits harder, blasts wider, and slows you down like you are carrying the vault.',
    unlock: unlock.mission('ch2-m3', 'Complete mission ch2-m3, "The Forklift King\'s Cargo".'),
    effects: {
      damageMul: 1.08,
      splashRadiusAdd: 0.3,
      moveSpeedMul: 0.93,
      reloadMul: 1.1,
      notes: n([
        '+8% damage and +0.3m splash radius from the reinforced breech.',
        'Very heavy door: -7% move speed and +10% reload time.',
      ]),
    },
    compatibleFamilies: ['heavy', 'scatter', 'precision', 'legendary'],
    color: '#1b4332',
  }),
  defineComponent({
    id: 'housing-eagle-talon-shroud',
    name: 'Eagle-Talon Rail Shroud',
    category: 'housing',
    rarity: 'epic',
    description: 'A gold aerodynamic shroud shaped like a diving talon. Rounds leave the barrel faster, fly farther, and look considerably more intimidating doing it.',
    unlock: unlock.boss('admiral-buzzkill', 'Defeat Admiral Buzzkill in Chapter 4.'),
    effects: {
      rangeMul: 1.12,
      projectileSpeedMul: 1.08,
      spreadMul: 0.94,
      moveSpeedMul: 0.98,
      notes: n([
        'Aerodynamic talon shroud: +12% range, +8% projectile speed and 6% tighter spread.',
        '-2% move speed.',
      ]),
    },
    compatibleFamilies: ['rapid', 'pulse', 'precision', 'heavy', 'legendary'],
    color: '#c9a227',
  }),
  defineComponent({
    id: 'housing-presidential-seal',
    name: 'Presidential Seal Grip',
    category: 'housing',
    rarity: 'legendary',
    description: 'A rosewood and gold-filigree grip embossed with a seal that is definitely not official. It makes every shot feel like a press release.',
    unlock: unlock.styleRank(11, 'Reach Style Rank 11.'),
    effects: {
      styleGainMul: 1.14,
      critMul: 1.1,
      spreadMul: 0.92,
      cosmetic: { glowColor: '#ffd166', emissivePulse: 0.4 },
      notes: n(['Gold-filigree grip: +14% style gain, +10% crit multiplier and 8% tighter spread.']),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'housing-bald-eagle-gold',
    name: 'Bald Eagle Gold Plate',
    category: 'housing',
    rarity: 'unconstitutionally-powerful',
    description: 'A solid gold eagle welded across the entire receiver, wings spread, beak daring gravity to file a complaint. The gold is real. So are the stats.',
    unlock: unlock.collection('Own every weapon in the arsenal.'),
    effects: {
      damageMul: 1.12,
      critMul: 1.15,
      styleGainMul: 1.1,
      moveSpeedMul: 0.94,
      reloadMul: 1.06,
      cosmetic: { glowColor: '#f2b33d', emissivePulse: 0.6 },
      notes: n([
        '+12% damage, +15% crit multiplier and +10% style gain.',
        'Solid-gold plumage: -6% move speed and +6% reload time.',
      ]),
    },
    color: '#f2b33d',
  }),

  // ================================ DECAL =================================
  defineComponent({
    id: 'decal-stripes',
    name: 'Twin Stripes',
    category: 'decal',
    rarity: 'common',
    description: 'Two no-nonsense racing bands down the housing. They add zero speed, but they look fast enough that the scoreboard occasionally believes it.',
    unlock: unlock.default('Stuck to the side of every rental launcher in Marisol Bay.'),
    effects: {
      styleGainMul: 1.02,
      cosmetic: { decal: 'stripes', pattern: 'stripes' },
      notes: n(['+2% style gain; animated racing stripes run along the shell.']),
    },
    color: '#e5613f',
  }),
  defineComponent({
    id: 'decal-stars',
    name: 'Star Spangled',
    category: 'decal',
    rarity: 'uncommon',
    description: 'Scattered animated stars in a bold repeat that twinkle whenever you land a trick. Festive, loud, and visible from a reasonable distance.',
    unlock: unlock.level(2, 'Reach Skate Level 2.'),
    effects: {
      styleGainMul: 1.03,
      xpMul: 1.03,
      cosmetic: { decal: 'stars', pattern: 'stars', emissivePulse: 0.3 },
      notes: n(['+3% style gain and +3% XP; stars pulse with each landed trick.']),
    },
    color: '#1f8a8c',
  }),
  defineComponent({
    id: 'decal-camo',
    name: 'Couch Camo',
    category: 'decal',
    rarity: 'uncommon',
    description: 'Blotchy camouflage lifted from a grandma\'s sofa. Enemies lose track of you for a half second, which is exactly enough time to steady your aim.',
    unlock: unlock.currency(700, 'Purchase from the workbench for $700.'),
    effects: {
      spreadMul: 0.96,
      moveSpeedMul: 1.02,
      cosmetic: { decal: 'camo', pattern: 'camo' },
      notes: n(['Blending in steadies your aim: 4% tighter spread and +2% move speed.']),
    },
    compatibleFamilies: ['sidearms', 'scatter', 'rapid', 'heavy', 'legendary'],
    color: '#4f5a3a',
  }),
  defineComponent({
    id: 'decal-halftone',
    name: 'Zine Halftone',
    category: 'decal',
    rarity: 'rare',
    description: 'Comic-book print dots that shimmer and drift like a freshly photocopied zine. The ink is technically still wet.',
    unlock: unlock.mission('ch1-m2', 'Complete mission ch1-m2, "The Great Deck Heist".'),
    effects: {
      styleGainMul: 1.05,
      scoreMul: 1.04,
      cosmetic: { decal: 'halftone', pattern: 'halftone' },
      notes: n(['+5% style gain and +4% score; halftone dots ripple after every hit.']),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'decal-flames',
    name: 'Burnout Flames',
    category: 'decal',
    rarity: 'rare',
    description: 'Licensed parking-lot flames with an animated heat shimmer. They make the weapon run hotter and slightly harder to reload with dignity.',
    unlock: unlock.level(6, 'Reach Skate Level 6.'),
    effects: {
      fireRateMul: 1.05,
      moveSpeedMul: 1.03,
      reloadMul: 1.06,
      cosmetic: { decal: 'flames', pattern: 'flames', emissivePulse: 0.5 },
      notes: n(['+5% fire rate and +3% move speed.', 'Hot paint smells terrible: +6% reload time.']),
    },
    compatibleFamilies: ['rapid', 'scatter', 'elemental', 'sidearms', 'legendary'],
    color: '#a8412f',
  }),
  defineComponent({
    id: 'decal-lightning',
    name: 'Static Bolt',
    category: 'decal',
    rarity: 'epic',
    description: 'Zig-zag bolts painted in conductive lacquer that crackle between the shells. Every round carries a little extra charge, and a little extra attitude.',
    unlock: unlock.mission('ch3-m1', 'Complete mission ch3-m1, "Sticker the Vote".'),
    effects: {
      elementDamage: 0.1,
      fireRateMul: 1.04,
      pierceAdd: 1,
      cosmetic: { decal: 'lightning', pattern: 'lightning', emissivePulse: 0.6 },
      notes: n(['+10% elemental damage, +4% fire rate and +1 pierce from the charged lacquer.']),
    },
    compatibleFamilies: ['pulse', 'elemental', 'experimental', 'rapid', 'legendary'],
    color: '#2a1e3f',
  }),
  defineComponent({
    id: 'decal-grid',
    name: 'Synth Grid',
    category: 'decal',
    rarity: 'legendary',
    description: 'A retro-future wireframe grid that scrolls across the housing in time with the soundtrack. It is an entire aesthetic and it is scoring points for you.',
    unlock: unlock.challenge('challenge-synth-grid', 'Complete "Synth Grid" with a 30x combo and no bails.'),
    effects: {
      scoreMul: 1.12,
      xpMul: 1.1,
      styleGainMul: 1.08,
      cosmetic: { decal: 'grid', pattern: 'grid', emissivePulse: 0.7 },
      notes: n(['+12% score, +10% XP and +8% style gain while the grid pulses.']),
    },
    color: '#241b3a',
  }),
  defineComponent({
    id: 'decal-eagle',
    name: 'Freedom Eagle',
    category: 'decal',
    rarity: 'legendary',
    description: 'A full wingspan heraldic eagle that unfurls across the housing whenever you land a trick. Subtle as a parade, effective as a tariff.',
    unlock: unlock.styleRank(12, 'Reach Style Rank 12.'),
    effects: {
      critMul: 1.12,
      styleGainMul: 1.1,
      patrioticTier: 1,
      cosmetic: { decal: 'eagle', pattern: 'eagle', emissivePulse: 0.5 },
      notes: n(['+12% crit multiplier, +10% style gain and +1 Patriot tier.']),
    },
    color: '#1e2a44',
  }),

  // ================================ CHARM =================================
  defineComponent({
    id: 'lucky-urethane',
    name: 'Lucky Urethane',
    category: 'charm',
    rarity: 'common',
    description: 'A retired skate wheel that survived one too many stair sets, now dangling from your trigger guard. It rolls with the punches and adds a little push.',
    unlock: unlock.default('Found rolling down the plaza steps and adopted immediately.'),
    effects: {
      moveSpeedMul: 1.03,
      trickPowerMul: 1.02,
      cosmetic: { charm: 'wheel' },
      notes: n(['A retired skate wheel: +3% move speed and +2% trick power.']),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'boardwalk-frank',
    name: 'Boardwalk Frank',
    category: 'charm',
    rarity: 'uncommon',
    description: 'A tiny dangling hotdog with a dream and suspiciously bright mustard. Do not eat the charm. It is a load-bearing snack.',
    unlock: unlock.level(2, 'Reach Skate Level 2.'),
    effects: {
      styleGainMul: 1.04,
      reloadMul: 0.97,
      cosmetic: { charm: 'hotdog' },
      notes: n(['A charm that is also a snack: +4% style gain and 3% faster reloads.']),
    },
    color: '#d8643a',
  }),
  defineComponent({
    id: 'garage-axe',
    name: 'Garage Axe',
    category: 'charm',
    rarity: 'uncommon',
    description: 'A miniature guitar for the solo you will never actually play. It swings against the receiver in three chords and makes every burst feel like an encore.',
    unlock: unlock.currency(800, 'Purchase from the workbench for $800.'),
    effects: {
      fireRateMul: 1.04,
      trickPowerMul: 1.03,
      cosmetic: { charm: 'guitar' },
      notes: n(['Three chords, one van: +4% fire rate and +3% trick power.']),
    },
    compatibleFamilies: ['rapid', 'scatter', 'pulse', 'legendary'],
    color: '#e5613f',
  }),
  defineComponent({
    id: 'mixtape-charm',
    name: 'Mixtape Charm',
    category: 'charm',
    rarity: 'rare',
    description: 'A dangling cassette containing 45 minutes of songs you pretend you discovered first. Side A pumps XP, Side B pumps score, and the rewind pumps style.',
    unlock: unlock.mission('ch1-m1', 'Complete mission ch1-m1, "Occupy the Pavement".'),
    effects: {
      xpMul: 1.06,
      scoreMul: 1.05,
      trickPowerMul: 1.04,
      cosmetic: { charm: 'cassette' },
      notes: n(['Side A: +6% XP. Side B: +5% score. Rewind: +4% trick power.']),
    },
    color: '#1f8a8c',
  }),
  defineComponent({
    id: 'liberty-star',
    name: 'Liberty Star',
    category: 'charm',
    rarity: 'rare',
    description: 'A five-pointed good-luck charm that jingles in a patriotic key whenever you round a corner. Purely decorative, claims the charm, unconvincingly.',
    unlock: unlock.mission('ch2-m2', 'Complete mission ch2-m2, "Night Shift at the Trick Warehouse".'),
    effects: {
      critMul: 1.08,
      styleGainMul: 1.05,
      cosmetic: { charm: 'star', emissivePulse: 0.3 },
      notes: n(['A five-pointed good-luck charm: +8% crit multiplier and +5% style gain.']),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'grip-skull',
    name: 'Grip Skull',
    category: 'charm',
    rarity: 'rare',
    description: 'A hand-painted resin skull with a tiny sticker of its own. It glares at enemies for you, which is intimidating and also a little heavy.',
    unlock: unlock.level(5, 'Reach Skate Level 5.'),
    effects: {
      damageMul: 1.06,
      moveSpeedMul: 0.98,
      cosmetic: { charm: 'skull' },
      notes: n(['Intimidation factor: +6% damage.', 'Solid resin: -2% move speed.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'heavy', 'legendary'],
    color: '#e9e4d8',
  }),
  defineComponent({
    id: 'tiny-bell',
    name: 'Pocket Liberty Bell',
    category: 'charm',
    rarity: 'epic',
    description: 'Let freedom ring, quietly, against the trigger guard. Every jingle adds a little knockback and a lot of style, and costs a little aim.',
    unlock: unlock.boss('fun-police-commissioner', 'Defeat the Fun Police Commissioner in Chapter 1.'),
    effects: {
      knockbackMul: 1.15,
      styleGainMul: 1.08,
      spreadMul: 1.04,
      cosmetic: { charm: 'bell', emissivePulse: 0.3 },
      notes: n([
        'Let freedom ring: +15% knockback and +8% style gain.',
        'Constant jingling: +4% spread.',
      ]),
    },
    color: '#d9a441',
  }),
  defineComponent({
    id: 'brass-eagle',
    name: 'Brass Eagle',
    category: 'charm',
    rarity: 'legendary',
    description: 'Brass talons, wings spread, permanently disappointed in your aim. It still boosts every shot, because deep down it believes in you.',
    unlock: unlock.challenge('challenge-brass-eagle', 'Land an elimination from at least 40 metres in "Brass Eagle".'),
    effects: {
      critMul: 1.15,
      rangeMul: 1.1,
      styleGainMul: 1.1,
      patrioticTier: 1,
      cosmetic: { charm: 'eagle', emissivePulse: 0.5 },
      notes: n(['Brass talons: +15% crit multiplier, +10% range, +10% style gain and +1 Patriot tier.']),
    },
    color: '#d9a441',
  }),

  // =============================== LIGHTING ===============================
  defineComponent({
    id: 'lighting-underglow',
    name: 'Red-White-Blue Underglow',
    category: 'lighting',
    rarity: 'common',
    description: 'A simple strip of red, white, and blue LEDs that makes every dark alley look like a municipal holiday.',
    unlock: unlock.default('Plugged into the workbench USB hub by default.'),
    effects: {
      styleGainMul: 1.03,
      cosmetic: { glowColor: '#3b82f6', emissivePulse: 0.5 },
      notes: n(['Patriotic underglow: +3% style gain.']),
    },
    color: '#3b82f6',
  }),
  defineComponent({
    id: 'lighting-strobe-muzzle',
    name: 'Strobe Muzzle Light',
    category: 'lighting',
    rarity: 'uncommon',
    description: 'A harsh white strobe that fires with every shot. Enemies flinch, your crits improve, and your retinas file a complaint.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      critMul: 1.05,
      spreadMul: 1.04,
      cosmetic: { glowColor: '#f8fafc', emissivePulse: 0.8 },
      notes: n(['Strobing muzzle flash: +5% crit multiplier.', 'Blinding afterimages: +4% spread.']),
    },
    color: '#f8fafc',
  }),
  defineComponent({
    id: 'lighting-ember-heat',
    name: 'Ember Heat Glow',
    category: 'lighting',
    rarity: 'uncommon',
    description: 'Orange coils that glow like a dying campfire and make every elemental round feel a little more personal.',
    unlock: unlock.currency(1000, 'Purchase from the workbench for $1,000.'),
    effects: {
      elementDamage: 0.08,
      styleGainMul: 1.03,
      cosmetic: { glowColor: '#fb923c', emissivePulse: 0.4 },
      notes: n(['Heat-tinted coils: +8% elemental damage and +3% style gain.']),
    },
    compatibleFamilies: ['elemental', 'heavy', 'scatter', 'experimental', 'legendary'],
    color: '#fb923c',
  }),
  defineComponent({
    id: 'lighting-cryo-aura',
    name: 'Cryo Aura Light',
    category: 'lighting',
    rarity: 'rare',
    description: 'An ice-blue aura that spills a soft frosty halo over the barrel. It keeps your hands steady and your reloads shivery-fast.',
    unlock: unlock.mission('ch2-m2', 'Complete mission ch2-m2, "Night Shift at the Trick Warehouse".'),
    effects: {
      spreadMul: 0.94,
      reloadMul: 0.96,
      cosmetic: { glowColor: '#7dd3fc', emissivePulse: 0.35 },
      notes: n(['Cold blue aura steadies aim: 6% tighter spread and 4% faster reloads.']),
    },
    color: '#7dd3fc',
  }),
  defineComponent({
    id: 'lighting-arc-strobe',
    name: 'Arc Flash Strobe',
    category: 'lighting',
    rarity: 'rare',
    description: 'Yellow-white arcs jump between two little prongs every time you squeeze the trigger, supercharging the firing cycle.',
    unlock: unlock.mission('ch3-m1', 'Complete mission ch3-m1, "Sticker the Vote".'),
    effects: {
      fireRateMul: 1.05,
      projectileSpeedMul: 1.06,
      cosmetic: { glowColor: '#fde047', emissivePulse: 0.9 },
      notes: n(['Arc-charged strobes: +5% fire rate and +6% projectile speed.']),
    },
    compatibleFamilies: ['pulse', 'rapid', 'elemental', 'experimental', 'legendary'],
    color: '#fde047',
  }),
  defineComponent({
    id: 'lighting-beat-sync',
    name: 'Beat-Synced Rail Lights',
    category: 'lighting',
    rarity: 'epic',
    description: 'Pink rail lights that pulse to the soundtrack in your head, which is also somehow the soundtrack in everyone else\'s head. The battery drain is real.',
    unlock: unlock.boss('senator-no-fun', 'Defeat Senator No-Fun in Chapter 3.'),
    effects: {
      styleGainMul: 1.08,
      trickPowerMul: 1.05,
      moveSpeedMul: 0.98,
      cosmetic: { glowColor: '#ec4899', emissivePulse: 0.75 },
      notes: n([
        'Lights pulse to the soundtrack: +8% style gain and +5% trick power.',
        'Battery drain: -2% move speed.',
      ]),
    },
    color: '#ec4899',
  }),
  defineComponent({
    id: 'lighting-blacklight-tracer',
    name: 'Blacklight Tracer Kit',
    category: 'lighting',
    rarity: 'legendary',
    description: 'Ultraviolet tracers that make weak points glow like a bowling alley in 1979. Aim gets tighter, crits get meaner, and your teeth look incredible.',
    unlock: unlock.challenge('challenge-blacklight', 'Complete "Blacklight" with 40 critical hits.'),
    effects: {
      critMul: 1.1,
      spreadMul: 0.9,
      cosmetic: { glowColor: '#a855f7', emissivePulse: 0.6 },
      notes: n(['UV tracers paint weak points: +10% crit multiplier and 10% tighter spread.']),
    },
    color: '#a855f7',
  }),
  defineComponent({
    id: 'lighting-disco-beacon',
    name: 'Disco Floor Beacon',
    category: 'lighting',
    rarity: 'legendary',
    description: 'A spinning pink beacon that turns every elimination into a three-second dance floor. Nobody knows where it is plugged in, least of all the reload mechanism.',
    unlock: unlock.collection('Unlock all lighting and presentation components.'),
    effects: {
      styleGainMul: 1.14,
      scoreMul: 1.1,
      fireRateMul: 1.04,
      reloadMul: 1.1,
      cosmetic: { glowColor: '#f472b6', emissivePulse: 1 },
      notes: n([
        'Every elimination starts a disco: +14% style gain, +10% score and +4% fire rate.',
        'Finding the plug takes longer: +10% reload time.',
      ]),
    },
    color: '#f472b6',
  }),

  // ============================= PRESENTATION =============================
  defineComponent({
    id: 'presentation-nameplate',
    name: 'Elimination Nameplate',
    category: 'presentation',
    rarity: 'common',
    description: 'Every elimination gets a dramatic lower-third title card with your name, a nickname you did not choose, and a small chyron.',
    unlock: unlock.default('Enabled automatically the first time you clear a room.'),
    effects: {
      scoreMul: 1.04,
      cosmetic: { presentation: 'nameplate' },
      notes: n(['+4% score; every elimination gets a dramatic title card.']),
    },
    color: '#b9ab96',
  }),
  defineComponent({
    id: 'presentation-newspaper-ticker',
    name: 'Newspaper Headline Ticker',
    category: 'presentation',
    rarity: 'uncommon',
    description: 'A rolling news ticker reports your rampage with increasingly alarmed headlines and a surprisingly generous experience bonus.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      xpMul: 1.05,
      scoreMul: 1.03,
      cosmetic: { presentation: 'headline-ticker' },
      notes: n(['+5% XP and +3% score from relentless media coverage.']),
    },
    color: '#e9e4d8',
  }),
  defineComponent({
    id: 'presentation-comic-stamp',
    name: 'Comic Burst Stamp',
    category: 'presentation',
    rarity: 'uncommon',
    description: 'A halftone "POW!" stamp pops over every elimination, complete with a jagged speech bubble. Reading it costs you a fraction of a second on reloads.',
    unlock: unlock.currency(1100, 'Purchase from the workbench for $1,100.'),
    effects: {
      styleGainMul: 1.05,
      reloadMul: 1.04,
      cosmetic: { presentation: 'comic-stamp' },
      notes: n(['+5% style gain from comic-book hit stamps.', 'Reading the sound effects: +4% reload time.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'scatter', 'pulse', 'legendary'],
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'presentation-camera-flash',
    name: 'Camera Flash Confetti',
    category: 'presentation',
    rarity: 'rare',
    description: 'Paparazzi flashbulbs and confetti cannons go off every time you land a trick. The flash is gorgeous and temporarily in your eyes.',
    unlock: unlock.mission('ch1-m3', 'Complete mission ch1-m3, "Citation for the Commissioner".'),
    effects: {
      xpMul: 1.08,
      styleGainMul: 1.05,
      spreadMul: 1.03,
      cosmetic: { presentation: 'camera-flash', emissivePulse: 0.6 },
      notes: n(['+8% XP and +5% style gain.', 'The flash is in your eyes: +3% spread.']),
    },
    color: '#f8fafc',
  }),
  defineComponent({
    id: 'presentation-gavel-slam',
    name: 'Gavel Slam Transition',
    category: 'presentation',
    rarity: 'rare',
    description: 'Every elimination ends with a thunderous gavel slam and a shouted "ORDER IN THE COURT". Enemies are knocked back by sheer procedure.',
    unlock: unlock.mission('ch3-m3', 'Complete mission ch3-m3, "Filibuster at Full Speed".'),
    effects: {
      knockbackMul: 1.1,
      styleGainMul: 1.06,
      cosmetic: { presentation: 'gavel-slam' },
      notes: n(['+10% knockback and +6% style gain on elimination transitions.']),
    },
    compatibleFamilies: ['heavy', 'scatter', 'sidearms', 'legendary'],
    color: '#b08d57',
  }),
  defineComponent({
    id: 'presentation-hero-landing',
    name: 'Hero Landing Freeze-Frame',
    category: 'presentation',
    rarity: 'epic',
    description: 'Perfect landings trigger a slow-motion freeze-frame with a dramatic camera orbit and a completely unearned wind effect.',
    unlock: unlock.mission('ch4-m2', 'Complete mission ch4-m2, "Coast Down, Law Down".'),
    effects: {
      scoreMul: 1.1,
      styleGainMul: 1.08,
      moveSpeedMul: 0.97,
      cosmetic: { presentation: 'hero-landing' },
      notes: n([
        '+10% score and +8% style gain from freeze-frame landings.',
        'Dramatic pauses: -3% move speed.',
      ]),
    },
    compatibleFamilies: ['sidearms', 'pulse', 'experimental', 'legendary'],
    color: '#58a8e6',
  }),
  defineComponent({
    id: 'presentation-eagle-cut-in',
    name: 'Eagle Scream Cut-In',
    category: 'presentation',
    rarity: 'legendary',
    description: 'A full-screen anime-style cut-in of a screaming bald eagle flashes across the HUD on every high-style elimination. It is ludicrous. It is also very effective.',
    unlock: unlock.styleRank(8, 'Reach Style Rank 8.'),
    effects: {
      scoreMul: 1.12,
      styleGainMul: 1.12,
      critMul: 1.08,
      cosmetic: { presentation: 'eagle-cut-in', emissivePulse: 0.6 },
      notes: n(['+12% score and style gain, +8% crit multiplier whenever the eagle cut-in fires.']),
    },
    color: '#ffd166',
  }),
  defineComponent({
    id: 'presentation-july-finale',
    name: 'Fourth of July Finale',
    category: 'presentation',
    rarity: 'unconstitutionally-powerful',
    description: 'Every elimination triggers a full municipal fireworks finale with a brass band, three encores, and a small parade. Local noise ordinances have been relocated.',
    unlock: unlock.challenge('challenge-fourth-of-july', 'Complete the challenge "Fourth of July" with a rating of A or better.'),
    effects: {
      scoreMul: 1.2,
      styleGainMul: 1.2,
      xpMul: 1.15,
      splashRadiusAdd: 0.5,
      cosmetic: { presentation: 'july-finale', emissivePulse: 0.9 },
      notes: n([
        'Every elimination ends with a full fireworks finale: +20% score and style gain, +15% XP and +0.5m splash radius.',
      ]),
    },
    color: '#ff6257',
  }),

  // ================================= SOUND ================================
  defineComponent({
    id: 'sound-liberty-chime',
    name: 'Liberty Bell Chime',
    category: 'sound',
    rarity: 'common',
    description: 'Replaces the reload click with a cracked bronze bell ringing in a slightly different key than the one you expected.',
    unlock: unlock.default('Pre-installed on every workbench sound board.'),
    effects: {
      styleGainMul: 1.03,
      cosmetic: { soundProfile: 'liberty-chime' },
      notes: n(['+3% style gain; every reload rings a cracked bronze bell.']),
    },
    color: '#d9a441',
  }),
  defineComponent({
    id: 'sound-eagle-screech',
    name: 'Eagle Screech Reload',
    category: 'sound',
    rarity: 'uncommon',
    description: 'A piercing eagle screech punctuates every reload, startling enemies and somehow making the process 5% faster out of sheer urgency.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      reloadMul: 0.95,
      cosmetic: { soundProfile: 'eagle-screech' },
      notes: n(['Reloads 5% faster when punctuated by a piercing eagle screech.']),
    },
    color: '#c9a227',
  }),
  defineComponent({
    id: 'sound-typewriter',
    name: 'Typewriter Trigger',
    category: 'sound',
    rarity: 'uncommon',
    description: 'Each shot clicks like a mechanical typewriter carriage return, complete with a tiny bell at the end of every burst.',
    unlock: unlock.currency(850, 'Purchase from the workbench for $850.'),
    effects: {
      fireRateMul: 1.04,
      spreadMul: 0.97,
      cosmetic: { soundProfile: 'typewriter' },
      notes: n(['Crisp mechanical clacks: +4% fire rate and 3% tighter spread.']),
    },
    compatibleFamilies: ['sidearms', 'rapid', 'precision', 'pulse', 'legendary'],
    color: '#7f5539',
  }),
  defineComponent({
    id: 'sound-vinyl-scratch',
    name: 'Vinyl Record Scratch',
    category: 'sound',
    rarity: 'rare',
    description: 'Every trick transition lands with a DJ scratch from a record that skips in exactly the right places. The style meter eats it up.',
    unlock: unlock.mission('ch1-m2', 'Complete mission ch1-m2, "The Great Deck Heist".'),
    effects: {
      trickPowerMul: 1.06,
      styleGainMul: 1.04,
      cosmetic: { soundProfile: 'vinyl-scratch' },
      notes: n(['+6% trick power and +4% style gain.']),
    },
    color: '#1b1c1e',
  }),
  defineComponent({
    id: 'sound-gavel-bang',
    name: 'Gavel Bang',
    category: 'sound',
    rarity: 'rare',
    description: 'The report of your weapon is replaced by a walnut gavel slamming down, followed by a faint "so ordered" echo.',
    unlock: unlock.mission('ch3-m2', 'Complete mission ch3-m2, "The People Demand a Half-Pipe".'),
    effects: {
      knockbackMul: 1.12,
      critMul: 1.04,
      cosmetic: { soundProfile: 'gavel-bang' },
      notes: n(['Order in the court: +12% knockback and +4% crit multiplier.']),
    },
    compatibleFamilies: ['heavy', 'scatter', 'sidearms', 'legendary'],
    color: '#b08d57',
  }),
  defineComponent({
    id: 'sound-synthwave-pew',
    name: 'Synthwave Pew',
    category: 'sound',
    rarity: 'epic',
    description: 'Every shot is a glorious analog synth "pew" with a long gated reverb tail that makes the whole skatepark feel like a neon montage.',
    unlock: unlock.challenge('challenge-synthwave', 'Complete "Synthwave" with a 20x combo while the music is playing.'),
    effects: {
      fireRateMul: 1.06,
      projectileSpeedMul: 1.08,
      reloadMul: 1.04,
      cosmetic: { soundProfile: 'synthwave-pew', emissivePulse: 0.5 },
      notes: n(['+6% fire rate and +8% projectile speed.', 'Long reverb tail: +4% reload time.']),
    },
    compatibleFamilies: ['pulse', 'rapid', 'elemental', 'experimental', 'legendary'],
    color: '#e879f9',
  }),
  defineComponent({
    id: 'sound-airhorn-hype',
    name: 'Airhorn Hype Pack',
    category: 'sound',
    rarity: 'legendary',
    description: 'Every trigger pull, reload, and trick is scored by an airhorn. It is obnoxious. It is also wildly motivating and nobody can hear you coming.',
    unlock: unlock.styleRank(7, 'Reach Style Rank 7.'),
    effects: {
      styleGainMul: 1.15,
      moveSpeedMul: 1.04,
      xpMul: 1.05,
      spreadMul: 1.03,
      cosmetic: { soundProfile: 'airhorn-hype', emissivePulse: 0.5 },
      notes: n([
        '+15% style gain, +4% move speed and +5% XP.',
        'Nobody can hear your footsteps or your aim: +3% spread.',
      ]),
    },
    color: '#f2b33d',
  }),
  defineComponent({
    id: 'sound-orchestral-anthem',
    name: 'Orchestral Anthem Pack',
    category: 'sound',
    rarity: 'legendary',
    description: 'A full brass-and-strings arrangement plays whenever you fire, building to a triumphant crescendo every time you clear a room. The conductor takes no breaks.',
    unlock: unlock.collection('Complete the campaign on Hard with every weapon family represented.'),
    effects: {
      damageMul: 1.06,
      styleGainMul: 1.1,
      critMul: 1.08,
      xpMul: 1.08,
      cosmetic: { soundProfile: 'orchestral-anthem', emissivePulse: 0.4 },
      notes: n(['Full brass and strings: +6% damage, +10% style gain, +8% crit multiplier and XP.']),
    },
    color: '#ffd166',
  }),

  // ================================= COLOR ================================
  defineComponent({
    id: 'color-liberty-standard',
    name: 'Liberty Standard',
    category: 'color',
    rarity: 'common',
    description: 'Patriotic red, cream, and blue stripes over a warm gold glow. The official paint scheme of people who own at least one flag-themed item.',
    unlock: unlock.default('The factory paint scheme applied at the workbench.'),
    effects: {
      styleGainMul: 1.02,
      cosmetic: { pattern: 'stripes', glowColor: '#ffd166', emissivePulse: 0.2 },
      notes: n(['+2% style gain; applies a stripes pattern and gold emissive glow.']),
    },
    color: '#b22234',
  }),
  defineComponent({
    id: 'color-midnight-patriot',
    name: 'Midnight Patriot',
    category: 'color',
    rarity: 'uncommon',
    description: 'Deep navy with subtle star speckles and a low amber glow. It is the paint job of someone who patrols the boardwalk after midnight.',
    unlock: unlock.level(3, 'Reach Skate Level 3.'),
    effects: {
      spreadMul: 0.96,
      xpMul: 1.03,
      cosmetic: { pattern: 'stars', glowColor: '#ffd166', emissivePulse: 0.3 },
      notes: n(['Dark matte finish in low light: 4% tighter spread and +3% XP.']),
    },
    compatibleFamilies: ['precision', 'sidearms', 'pulse', 'experimental', 'legendary'],
    color: '#1e2a44',
  }),
  defineComponent({
    id: 'color-eagle-gold',
    name: 'Eagle Gold',
    category: 'color',
    rarity: 'uncommon',
    description: 'A gleaming gold leaf scheme with a giant eagle across both flanks and enough shine to blind a passing drone.',
    unlock: unlock.currency(1600, 'Purchase from the workbench for $1,600.'),
    effects: {
      critMul: 1.06,
      moveSpeedMul: 0.98,
      cosmetic: { pattern: 'eagle', glowColor: '#ffd166', emissivePulse: 0.4 },
      notes: n(['+6% crit multiplier.', 'Gold leaf is heavy: -2% move speed.']),
    },
    color: '#d4af37',
  }),
  defineComponent({
    id: 'color-camo-caucus',
    name: 'Camo Caucus',
    category: 'color',
    rarity: 'rare',
    description: 'Blotchy green camouflage designed for hiding behind a podium. Tightens your groups by making the weapon feel like it belongs in the park.',
    unlock: unlock.mission('ch2-m1', 'Complete mission ch2-m1, "Rescue on the Loading Dock".'),
    effects: {
      spreadMul: 0.93,
      styleGainMul: 1.04,
      cosmetic: { pattern: 'camo', glowColor: '#a3e635', emissivePulse: 0.2 },
      notes: n(['Blends with the skatepark: 7% tighter spread and +4% style gain.']),
    },
    compatibleFamilies: ['scatter', 'sidearms', 'heavy', 'precision', 'legendary'],
    color: '#4f5a3a',
  }),
  defineComponent({
    id: 'color-neon-filibuster',
    name: 'Neon Filibuster',
    category: 'color',
    rarity: 'rare',
    description: 'A purple grid scheme that glows so bright it could be seen from the back of the chamber. You will not be able to see anything else, either.',
    unlock: unlock.mission('ch4-m2', 'Complete mission ch4-m2, "Coast Down, Law Down".'),
    effects: {
      fireRateMul: 1.06,
      spreadMul: 1.05,
      cosmetic: { pattern: 'grid', glowColor: '#00f5d4', emissivePulse: 0.9 },
      notes: n(['Cranked neon glow: +6% fire rate.', 'Glare: +5% spread.']),
    },
    color: '#7209b7',
  }),
  defineComponent({
    id: 'color-vaporwave-voter',
    name: 'Vaporwave Voter',
    category: 'color',
    rarity: 'epic',
    description: 'A pink-and-teal grid sunset scheme with palm tree silhouettes that are legally distinct from any specific beach. It feels like 1984 and 2016 at the same time.',
    unlock: unlock.challenge('challenge-vaporwave', 'Complete "Vaporwave" with a 10-trick combo using only style tricks.'),
    effects: {
      styleGainMul: 1.1,
      xpMul: 1.08,
      reloadMul: 1.05,
      cosmetic: { pattern: 'grid', glowColor: '#f472b6', emissivePulse: 0.7 },
      notes: n(['+10% style gain and +8% XP.', 'Nostalgia delay: +5% reload time.']),
    },
    color: '#f472b6',
  }),
  defineComponent({
    id: 'color-chrome-amendment',
    name: 'Chrome Amendment',
    category: 'color',
    rarity: 'legendary',
    description: 'A mirror-chrome finish inlaid with white lightning that makes your weapon look like a freshly ratified constitutional article with a spoiler.',
    unlock: unlock.styleRank(13, 'Reach Style Rank 13.'),
    effects: {
      critMul: 1.12,
      knockbackMul: 1.1,
      styleGainMul: 1.06,
      cosmetic: { pattern: 'lightning', glowColor: '#e2e8f0', emissivePulse: 0.6 },
      notes: n(['Mirror chrome with lightning inlays: +12% crit multiplier, +10% knockback and +6% style gain.']),
    },
    color: '#cbd5e1',
  }),
  defineComponent({
    id: 'color-stars-stripes-forever',
    name: 'Stars & Stripes Forever',
    category: 'color',
    rarity: 'unconstitutionally-powerful',
    description: 'An animated stars-and-stripes paint job that ripples like a flag in a stiff breeze, even indoors, even in space. You can hear it if you look closely.',
    unlock: unlock.collection('Reach Garage Level 10 and own every weapon in the arsenal.'),
    effects: {
      damageMul: 1.1,
      styleGainMul: 1.15,
      critMul: 1.08,
      patrioticTier: 2,
      cosmetic: { pattern: 'stars', glowColor: '#f43f5e', emissivePulse: 1 },
      notes: n([
        '+10% damage, +15% style gain, +8% crit multiplier and +2 Patriot tiers.',
        'The paint job is technically a national anthem.',
      ]),
    },
    color: '#b22234',
  }),
];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const UNLOCK_TYPES: readonly UnlockRequirement['type'][] = [
  'default',
  'level',
  'mission',
  'boss',
  'currency',
  'challenge',
  'style-rank',
  'collection',
];

interface EffectBound {
  min: number;
  max: number;
  integer?: boolean;
}

/** Sane range for every numeric ComponentEffects field. */
export const COMPONENT_EFFECT_BOUNDS: Record<string, EffectBound> = {
  damageMul: { min: 0.2, max: 3 },
  fireRateMul: { min: 0.2, max: 3 },
  magazineAdd: { min: -50, max: 100, integer: true },
  reloadMul: { min: 0.2, max: 3 },
  spreadMul: { min: 0.2, max: 3 },
  rangeMul: { min: 0.2, max: 3 },
  projectileSpeedMul: { min: 0.2, max: 3 },
  pelletAdd: { min: -3, max: 6, integer: true },
  pierceAdd: { min: -3, max: 6, integer: true },
  splashRadiusAdd: { min: -5, max: 6 },
  splashDamageMul: { min: 0.2, max: 3 },
  critMul: { min: 0.2, max: 3 },
  knockbackMul: { min: 0.2, max: 3 },
  elementDamage: { min: 0, max: 2 },
  styleGainMul: { min: 0.2, max: 3 },
  xpMul: { min: 0.2, max: 3 },
  scoreMul: { min: 0.2, max: 3 },
  kickflipCharge: { min: 0, max: 1 },
  grindEnergyPerSec: { min: 0, max: 30 },
  manualPowerupExtend: { min: 0, max: 2 },
  airtimeEnergyBonus: { min: 0, max: 2 },
  perfectLandingShield: { min: 0, max: 1 },
  comboGuard: { min: -0.5, max: 1 },
  slowMoOnChain: { min: 0, max: 1 },
  slowMoPower: { min: 0, max: 1 },
  patrioticTier: { min: 0, max: 5, integer: true },
  moveSpeedMul: { min: 0.4, max: 2 },
  trickPowerMul: { min: 0.4, max: 2.5 },
};

const ELEMENT_IDS: readonly string[] = [
  'none',
  'fire',
  'ice',
  'shock',
  'toxic',
  'gravity',
  'time',
  'quantum',
  'freedom',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function validateUnlock(req: UnlockRequirement, bad: (message: string) => void): void {
  if (!isRecord(req) || !UNLOCK_TYPES.includes(req.type)) {
    bad('unlock.type is invalid');
    return;
  }
  if (typeof req.description !== 'string' || req.description.trim().length < 5) {
    bad('unlock.description is required');
  }
  switch (req.type) {
    case 'level':
    case 'style-rank':
      if (!(typeof req.level === 'number' && Number.isInteger(req.level) && req.level > 0)) {
        bad(`unlock type "${req.type}" needs a positive integer level`);
      }
      break;
    case 'mission':
      if (typeof req.missionId !== 'string' || req.missionId.length === 0) bad('mission unlock needs missionId');
      break;
    case 'boss':
      if (typeof req.bossId !== 'string' || req.bossId.length === 0) bad('boss unlock needs bossId');
      break;
    case 'challenge':
      if (typeof req.challengeId !== 'string' || req.challengeId.length === 0) {
        bad('challenge unlock needs challengeId');
      }
      break;
    case 'currency':
      if (!(typeof req.cost === 'number' && Number.isFinite(req.cost) && req.cost > 0 && req.cost <= 100000)) {
        bad('currency unlock needs a positive finite cost');
      }
      break;
    default:
      break;
  }
}

/** Returns human-readable rule violations for one component (empty = valid). */
export function validateComponentDefinition(def: ComponentDefinition): string[] {
  const errors: string[] = [];
  const tag = def.id || '<missing-id>';
  const bad = (message: string): void => {
    errors.push(`${tag}: ${message}`);
  };

  if (!KEBAB.test(def.id)) bad('id must be kebab-case');
  if (typeof def.name !== 'string' || def.name.trim().length === 0) bad('name is required');
  if (!ALL_COMPONENT_CATEGORIES.includes(def.category)) bad(`unknown category "${String(def.category)}"`);
  if (!RARITY_TIERS.includes(def.rarity)) bad(`unknown rarity "${String(def.rarity)}"`);
  if (typeof def.description !== 'string' || def.description.trim().length < 15) {
    bad('description must be at least 15 characters');
  }
  validateUnlock(def.unlock, bad);

  if (!isRecord(def.effects)) {
    bad('effects missing');
  } else {
    const effects = def.effects;
    const keys = Object.keys(effects);
    if (keys.length === 0) bad('effects must not be empty');
    for (const [key, value] of Object.entries(effects)) {
      if (key === 'element') {
        if (typeof value !== 'string' || !ELEMENT_IDS.includes(value)) bad(`effects.element "${String(value)}" is invalid`);
        continue;
      }
      if (key === 'special') {
        if (typeof value !== 'string' || !KEBAB.test(value)) bad('effects.special must be a kebab-case rule id');
        continue;
      }
      if (key === 'notes') {
        if (!Array.isArray(value) || value.some((line) => typeof line !== 'string' || line.trim().length === 0)) {
          bad('effects.notes must be an array of non-empty strings');
        }
        continue;
      }
      if (key === 'cosmetic') {
        if (!isRecord(value)) {
          bad('effects.cosmetic must be an object');
          continue;
        }
        if (value.glowColor !== undefined && (typeof value.glowColor !== 'string' || !HEX_COLOR.test(value.glowColor))) {
          bad('effects.cosmetic.glowColor must be #rrggbb');
        }
        if (
          value.emissivePulse !== undefined &&
          !(typeof value.emissivePulse === 'number' && Number.isFinite(value.emissivePulse) && value.emissivePulse >= 0 && value.emissivePulse <= 3)
        ) {
          bad('effects.cosmetic.emissivePulse must be within 0..3');
        }
        for (const hint of ['pattern', 'charm', 'decal', 'soundProfile', 'presentation'] as const) {
          if (value[hint] !== undefined && (typeof value[hint] !== 'string' || value[hint].length === 0)) {
            bad(`effects.cosmetic.${hint} must be a non-empty string`);
          }
        }
        continue;
      }
      const bound = COMPONENT_EFFECT_BOUNDS[key];
      if (!bound) {
        bad(`unknown effects field "${key}"`);
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        bad(`effects.${key} must be a finite number`);
        continue;
      }
      if (value < bound.min || value > bound.max) {
        bad(`effects.${key}=${value} outside [${bound.min}, ${bound.max}]`);
      }
      if (bound.integer && !Number.isInteger(value)) bad(`effects.${key}=${value} must be an integer`);
    }
  }

  if (def.compatibleFamilies !== undefined) {
    if (!Array.isArray(def.compatibleFamilies)) {
      bad('compatibleFamilies must be an array when provided');
    } else {
      const seen = new Set<WeaponFamilyId>();
      for (const family of def.compatibleFamilies) {
        if (!WEAPON_FAMILY_IDS.includes(family)) bad(`unknown compatible family "${String(family)}"`);
        if (seen.has(family)) bad(`duplicate compatible family "${family}"`);
        seen.add(family);
      }
    }
  }

  if (def.visualId !== undefined && !KEBAB.test(def.visualId)) bad('visualId must be kebab-case');
  if (def.color !== undefined && !HEX_COLOR.test(def.color)) bad('color must be #rrggbb');
  return errors;
}

/** Validates the whole component catalog (rules, uniqueness, counts, tiers). Empty = valid. */
export function validateComponentCatalog(
  components: readonly ComponentDefinition[] = COMPONENT_DEFINITIONS,
): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const byCategory = new Map<ComponentCategory, number>();
  const byRarity = new Map<RarityTier, number>();
  let legendaryCount = 0;

  for (const component of components) {
    errors.push(...validateComponentDefinition(component));
    if (ids.has(component.id)) errors.push(`duplicate component id "${component.id}"`);
    ids.add(component.id);
    const nameKey = component.name.trim().toLowerCase();
    if (names.has(nameKey)) errors.push(`duplicate component name "${component.name}"`);
    names.add(nameKey);
    byCategory.set(component.category, (byCategory.get(component.category) ?? 0) + 1);
    byRarity.set(component.rarity, (byRarity.get(component.rarity) ?? 0) + 1);
    if (component.legendary) legendaryCount += 1;
  }

  if (components.length < MIN_COMPONENT_COUNT) {
    errors.push(`catalog has ${components.length} components; expected at least ${MIN_COMPONENT_COUNT}`);
  }
  for (const category of ALL_COMPONENT_CATEGORIES) {
    const count = byCategory.get(category) ?? 0;
    if (count < MIN_COMPONENTS_PER_CATEGORY) {
      errors.push(`category "${category}" has ${count} components; expected at least ${MIN_COMPONENTS_PER_CATEGORY}`);
    }
  }
  for (const rarity of RARITY_TIERS) {
    if ((byRarity.get(rarity) ?? 0) === 0) errors.push(`rarity "${rarity}" has no components`);
  }
  if (legendaryCount < MIN_LEGENDARY_COMPONENTS) {
    errors.push(`catalog has ${legendaryCount} legendary components; expected at least ${MIN_LEGENDARY_COMPONENTS}`);
  }
  return errors;
}

function finalizeComponentCatalog(raw: ComponentDefinition[]): readonly ComponentDefinition[] {
  const errors = validateComponentCatalog(raw);
  if (errors.length > 0) {
    throw new Error(`Invalid component catalog:\n${errors.join('\n')}`);
  }
  return Object.freeze(raw.map((component) => Object.freeze(component)));
}

// ---------------------------------------------------------------------------
// Public component exports
// ---------------------------------------------------------------------------

/** All 120 components in category order. Validated and frozen at module load. */
export const COMPONENT_DEFINITIONS: readonly ComponentDefinition[] = finalizeComponentCatalog(RAW_COMPONENTS);

/** Lookup by id. Prefer `getComponent(id)` to stay safe against prototype keys. */
export const COMPONENT_BY_ID: Readonly<Record<string, ComponentDefinition>> = Object.freeze(
  Object.fromEntries(COMPONENT_DEFINITIONS.map((component) => [component.id, component])),
);

/** Components grouped by category (all 15 keys always present). */
export const COMPONENTS_BY_CATEGORY: Readonly<Record<ComponentCategory, readonly ComponentDefinition[]>> =
  Object.freeze(
    ALL_COMPONENT_CATEGORIES.reduce(
      (acc, category) => {
        acc[category] = Object.freeze(COMPONENT_DEFINITIONS.filter((c) => c.category === category));
        return acc;
      },
      {} as Record<ComponentCategory, readonly ComponentDefinition[]>,
    ),
  );

/** Safe component lookup. */
export function getComponent(id: string): ComponentDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(COMPONENT_BY_ID, id) ? COMPONENT_BY_ID[id] : undefined;
}

/** Whether a component may be installed on a weapon (category + family rules). */
export function isComponentCompatibleWith(component: ComponentDefinition, weapon: WeaponDefinition): boolean {
  if (!weapon.compatibleCategories.includes(component.category)) return false;
  const families = component.compatibleFamilies;
  if (!families || families.length === 0) return true;
  return families.includes(weapon.family);
}

/** All components that can legally be installed on a weapon (accepts weapon or weapon id). */
export function componentsCompatibleWith(weapon: WeaponDefinition | string): ComponentDefinition[] {
  const def = typeof weapon === 'string' ? getWeapon(weapon) : weapon;
  if (!def) return [];
  return COMPONENT_DEFINITIONS.filter((component) => isComponentCompatibleWith(component, def));
}

/** All components of a rarity tier, in catalog order. */
export function componentsByRarity(rarity: RarityTier): ComponentDefinition[] {
  return COMPONENT_DEFINITIONS.filter((component) => component.rarity === rarity);
}

/**
 * Components for a workbench slot. With `weaponId`, only modules compatible
 * with that weapon's categories + family are returned. Unknown weapon ids
 * return an empty list rather than throwing.
 */
export function componentsForSlot(category: ComponentCategory, weaponId?: string): ComponentDefinition[] {
  const inCategory = COMPONENTS_BY_CATEGORY[category];
  if (!inCategory) return [];
  if (weaponId === undefined) return [...inCategory];
  const weapon = getWeapon(weaponId);
  if (!weapon) return [];
  return inCategory.filter((component) => isComponentCompatibleWith(component, weapon));
}

/** Counts unique, valid owned component ids per category (unknown ids ignored). */
export function countComponentsByCategory(ownedComponents: readonly string[]): Record<ComponentCategory, number> {
  const counts = {} as Record<ComponentCategory, number>;
  for (const category of ALL_COMPONENT_CATEGORIES) counts[category] = 0;
  const seen = new Set<string>();
  for (const id of ownedComponents) {
    if (seen.has(id)) continue;
    const component = getComponent(id);
    if (!component) continue;
    seen.add(id);
    counts[component.category] += 1;
  }
  return counts;
}
