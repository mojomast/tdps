/**
 * GRIPTAPE — OPERATION KICKFLIP expansion contracts.
 *
 * OWNER: orchestrator only. All expansion modules import these types so that
 * independently developed systems (weapons, workbench, combat, enemies,
 * campaign, UI, audio, VFX) integrate without circular dependencies.
 */
import type { DistrictId, Vec3 } from './index';

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

export type OperationModeId =
  | 'free'
  | 'campaign'
  | 'freedom-run'
  | 'last-board-standing'
  | 'trick-or-die'
  | 'sandbox';

export interface OperationModeDefinition {
  id: OperationModeId;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  /** Whether combat / enemies / weapons are active in this mode. */
  combat: boolean;
  /** Short control hints shown in the mode card. */
  bullets: string[];
}

// ---------------------------------------------------------------------------
// Rarity / unlocks
// ---------------------------------------------------------------------------

export type RarityTier =
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'epic'
  | 'legendary'
  | 'unconstitutionally-powerful';

export const RARITY_TIERS: readonly RarityTier[] = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'unconstitutionally-powerful',
] as const;

export interface UnlockRequirement {
  type: 'default' | 'level' | 'mission' | 'boss' | 'currency' | 'challenge' | 'style-rank' | 'collection';
  level?: number;
  missionId?: string;
  bossId?: string;
  challengeId?: string;
  cost?: number;
  description: string;
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

export type WeaponFamilyId =
  | 'sidearms'
  | 'rapid'
  | 'scatter'
  | 'pulse'
  | 'precision'
  | 'heavy'
  | 'elemental'
  | 'experimental'
  | 'legendary';

export type WeaponFireMode =
  | 'semi'
  | 'auto'
  | 'burst'
  | 'charge'
  | 'beam'
  | 'scatter'
  | 'continuous'
  | 'lob';

export type ElementId =
  | 'none'
  | 'fire'
  | 'ice'
  | 'shock'
  | 'toxic'
  | 'gravity'
  | 'time'
  | 'quantum'
  | 'freedom';

export type WeaponSilhouette =
  | 'pistol'
  | 'pocket-pistol'
  | 'revolver'
  | 'derringer'
  | 'smg'
  | 'twin-smg'
  | 'assault-rifle'
  | 'carbine'
  | 'burst-carbine'
  | 'shotgun'
  | 'sawed-shotgun'
  | 'drum-shotgun'
  | 'flare-shotgun'
  | 'pulse-rifle'
  | 'pulse-carbine'
  | 'arc-carbine'
  | 'rail-carbine'
  | 'sniper'
  | 'marksman-rifle'
  | 'beam-rifle'
  | 'laser-cannon'
  | 'minigun'
  | 'launcher'
  | 'drum-cannon'
  | 'chain-cannon'
  | 'flamer'
  | 'cryo-thrower'
  | 'tesla-coil'
  | 'chem-sprayer'
  | 'gravity-gun'
  | 'chrono-device'
  | 'quantum-rifle'
  | 'vault-cannon'
  | 'monument-gun'
  | 'eagle-launcher'
  | 'dispenser'
  | 'gdp-cannon';

export interface WeaponStats {
  damage: number;
  /** Seconds between shots (auto/semi). */
  fireInterval: number;
  /** Projectiles per trigger pull (shotguns / split). */
  pelletCount: number;
  /** Cone spread in radians. */
  spreadRad: number;
  /** Effective range in metres. */
  range: number;
  magazineSize: number;
  reloadTime: number;
  /** Projectile speed in m/s (0 for hitscan/beam). */
  projectileSpeed: number;
  splashRadius: number;
  splashDamage: number;
  element: ElementId;
  chargeTime: number;
  /** Style energy cost per shot (0 = free; guns use ammo). */
  styleCost: number;
  /** Style energy generated per hit/elimination. */
  stylePerHit: number;
  knockback: number;
  pierce: number;
  critMultiplier: number;
  /** Multiplier on skater speed while weapon is equipped. */
  moveSpeedMul: number;
  /** Multiplier on trick score / style gain while equipped. */
  trickPowerMul: number;
  fireMode: WeaponFireMode;
}

export interface WeaponModelSpec {
  silhouette: WeaponSilhouette;
  /** Dominant colours (hex) used by procedural materials. */
  primary: string;
  secondary: string;
  accent: string;
  emissive: string;
  /** Relative dimensions for silhouette scaling (metres-ish). */
  length: number;
  width: number;
  height: number;
  /** Optional distinctive trim flags. */
  flags: readonly string[];
}

export interface WeaponDefinition {
  id: string;
  name: string;
  family: WeaponFamilyId;
  rarity: RarityTier;
  description: string;
  /** Short humorous magazine-style pull quote / tagline. */
  tagline: string;
  baseStats: WeaponStats;
  /** Free-form special rule id consumed by combat (e.g. 'ricochet', 'time-slow'). */
  special: string;
  specialDescription: string;
  unlock: UnlockRequirement;
  model: WeaponModelSpec;
  audioProfile: string;
  vfxProfile: string;
  /** Component categories this weapon accepts (subset of all categories). */
  compatibleCategories: readonly ComponentCategory[];
  /** Upgrade track rank (cosmetic + small stat scaling), 0..3. */
  upgradeTiers: readonly { name: string; description: string; damageMul: number; styleMul: number }[];
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

export type ComponentCategory =
  | 'holo'
  | 'core'
  | 'power_cell'
  | 'elemental'
  | 'arcade_fx'
  | 'trick_amp'
  | 'momentum'
  | 'combo'
  | 'housing'
  | 'decal'
  | 'charm'
  | 'lighting'
  | 'presentation'
  | 'sound'
  | 'color';

export interface ComponentEffects {
  damageMul?: number;
  fireRateMul?: number;
  magazineAdd?: number;
  reloadMul?: number;
  spreadMul?: number;
  rangeMul?: number;
  projectileSpeedMul?: number;
  pelletAdd?: number;
  pierceAdd?: number;
  splashRadiusAdd?: number;
  splashDamageMul?: number;
  critMul?: number;
  knockbackMul?: number;
  element?: ElementId;
  elementDamage?: number;
  styleGainMul?: number;
  xpMul?: number;
  scoreMul?: number;
  /** Trick-amp modules grant weapon charge when specific tricks land. */
  kickflipCharge?: number;
  grindEnergyPerSec?: number;
  manualPowerupExtend?: number;
  airtimeEnergyBonus?: number;
  perfectLandingShield?: number;
  comboGuard?: number;
  slowMoOnChain?: number;
  slowMoPower?: number;
  patrioticTier?: number;
  moveSpeedMul?: number;
  trickPowerMul?: number;
  /** Combat special rules added by the component. */
  special?: string;
  /** Cosmetic hints consumed by model/workbench. */
  cosmetic?: {
    emissivePulse?: number;
    glowColor?: string;
    pattern?: string;
    charm?: string;
    decal?: string;
    soundProfile?: string;
    presentation?: string;
  };
  /** Free-form display lines for tooltips. */
  notes?: readonly string[];
}

export interface ComponentDefinition {
  id: string;
  name: string;
  category: ComponentCategory;
  rarity: RarityTier;
  description: string;
  unlock: UnlockRequirement;
  effects: ComponentEffects;
  /** Families compatible; omitted/empty = all families. */
  compatibleFamilies?: readonly WeaponFamilyId[];
  legendary?: boolean;
  /** Model hook id for visible modules. */
  visualId?: string;
  color?: string;
}

// ---------------------------------------------------------------------------
// Customization / loadouts
// ---------------------------------------------------------------------------

export type PaintFinish = 'matte' | 'metallic' | 'pearlescent' | 'chrome' | 'carbon' | 'neon';
export type PaintPattern =
  | 'none'
  | 'stripes'
  | 'stars'
  | 'camo'
  | 'eagle'
  | 'flames'
  | 'halftone'
  | 'grid'
  | 'lightning';

export interface PaintConfig {
  primary: string;
  secondary: string;
  accent: string;
  emissive: string;
  finish: PaintFinish;
  pattern: PaintPattern;
  /** 0..1 scratches/chipped paint. */
  wear: number;
  /** Animated reactive colour cycling. */
  reactive: boolean;
}

export interface StickerPlacement {
  id: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
}

export interface WeaponCustomization {
  paint: PaintConfig;
  /** Selected component id per category (null = empty). */
  modules: Partial<Record<ComponentCategory, string | null>>;
  stickers: StickerPlacement[];
  charmId: string | null;
  decalId: string | null;
  /** Upgrade tier index into weapon.upgradeTiers. */
  upgradeTier: number;
  name: string;
}

export interface LoadoutPreset {
  id: string;
  name: string;
  weaponId: string;
  customization: WeaponCustomization;
  createdAt: number;
  favorite?: boolean;
}

export interface OperationLoadoutState {
  version: 1;
  activeWeaponId: string;
  /** Per-weapon saved customizations. */
  customizations: Record<string, WeaponCustomization>;
  presets: LoadoutPreset[];
  favorites: string[];
  updatedAt: number;
}

export interface WeaponAppearance {
  primary: string;
  secondary: string;
  accent: string;
  emissive: string;
  finish: PaintFinish;
  pattern: PaintPattern;
  wear: number;
  reactive: boolean;
  charmId: string | null;
  decalId: string | null;
  holoId: string | null;
  lightingId: string | null;
  housingId: string | null;
}

export interface ResolvedWeaponRuntime {
  weaponId: string;
  name: string;
  weapon: WeaponDefinition;
  customization: WeaponCustomization;
  stats: WeaponStats;
  effects: ComponentEffects;
  appearance: WeaponAppearance;
  /** Active visual module ids by category for models/workbench. */
  visualModules: Partial<Record<ComponentCategory, string>>;
  /** Human-readable comparison lines (before/after module effects). */
  summary: readonly string[];
}

// ---------------------------------------------------------------------------
// Style energy & abilities
// ---------------------------------------------------------------------------

export type AbilityId =
  | 'bullet-time'
  | 'freedom-overdrive'
  | 'eagle-vision'
  | 'gravity-vacation'
  | 'american-dream';

export interface AbilityDefinition {
  id: AbilityId;
  name: string;
  tagline: string;
  description: string;
  energyCost: number;
  duration: number;
  cooldown: number;
  keyHint: string;
  color: string;
}

export interface StyleEnergyState {
  energy: number;
  maxEnergy: number;
  /** Current trick/combat combo growth 0..1 (display). */
  heat: number;
  /** Total style earned this run. */
  totalEarned: number;
  /** Active ability time remaining keyed by ability id (seconds). */
  active: Partial<Record<AbilityId, number>>;
  /** Cooldown time remaining keyed by ability id (seconds). */
  cooldowns: Partial<Record<AbilityId, number>>;
  /** Whether the player is currently moving (Trick or Die drains when false). */
  moving: boolean;
  /** Style score-level multiplier (e.g. 1.0..5.0) from chains. */
  multiplier: number;
}

// ---------------------------------------------------------------------------
// Enemies & bosses
// ---------------------------------------------------------------------------

export type EnemyArchetypeId =
  | 'goon'
  | 'enforcer'
  | 'robot_guard'
  | 'drone'
  | 'shield_robot'
  | 'heavy_mech'
  | 'rival_skater'
  | 'jetpack'
  | 'rollerblade'
  | 'elite_agent'
  | 'boss';

export type EnemyBehavior =
  | 'chase'
  | 'ranged'
  | 'strafe'
  | 'hover'
  | 'shield'
  | 'charge'
  | 'rush'
  | 'fly'
  | 'mech'
  | 'boss';

export interface EnemyArchetypeDef {
  id: EnemyArchetypeId;
  name: string;
  title: string;
  behavior: EnemyBehavior;
  health: number;
  speed: number;
  radius: number;
  height: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  telegraphTime: number;
  score: number;
  styleReward: number;
  /** Stylised comic colours + silhouette hint for procedural models. */
  colors: { body: string; accent: string; emissive: string };
  silhouette: 'goon' | 'enforcer' | 'robot' | 'drone' | 'shield' | 'mech' | 'skater' | 'jetpack' | 'blader' | 'elite' | 'boss';
  description: string;
}

export type EnemyAiState = 'spawn' | 'idle' | 'chase' | 'attack' | 'telegraph' | 'stagger' | 'dead';

export interface EnemySnapshot {
  build?: { width: number; height: number; hipY: number };
  id: string;
  archetypeId: EnemyArchetypeId;
  name: string;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  health: number;
  maxHealth: number;
  state: EnemyAiState;
  isBoss: boolean;
  bossId?: string;
  bossPhase?: number;
  shield?: number;
  telegraph: number; // 0..1 progress
  alive: boolean;
}

export interface BossPhaseDef {
  index: number;
  name: string;
  healthThreshold: number; // enters at or below this fraction
  speedMul: number;
  damageMul: number;
  attacks: string[];
  taunt: string;
}

export interface BossDefinition {
  id: string;
  name: string;
  title: string;
  chapterId: string;
  tagline: string;
  description: string;
  health: number;
  radius: number;
  height: number;
  colors: { body: string; accent: string; emissive: string };
  model: 'commissioner' | 'forklift-king' | 'senator' | 'admiral' | 'supreme-director';
  phases: BossPhaseDef[];
  attacks: string[];
  score: number;
  styleReward: number;
  defeatLine: string;
  rewards: MissionRewards;
}

// ---------------------------------------------------------------------------
// Campaign / missions / arenas
// ---------------------------------------------------------------------------

export interface MissionRewards {
  xp: number;
  currency: number;
  unlocks: string[];
  /** Rating -> bonus currency. */
  ratingBonus?: { s: number; a: number; b: number };
}

export interface RadioLine {
  speaker: string;
  text: string;
  /** Emit when mission elapsed >= atSeconds (or via trigger id). */
  at?: number;
  trigger?: 'start' | 'wave' | 'boss' | 'objective' | 'complete' | 'low-health' | 'combo';
  duration: number;
}

export type MissionObjectiveType =
  | 'eliminate'
  | 'trick'
  | 'score'
  | 'grind'
  | 'manual'
  | 'gap'
  | 'spin'
  | 'collect'
  | 'survive'
  | 'reach'
  | 'boss';

export interface MissionObjectiveDef {
  id: string;
  type: MissionObjectiveType;
  label: string;
  target: number;
  optional?: boolean;
  trickId?: string;
  /** Arena-local world coordinates for reach/collect objectives. */
  position?: Vec3;
  radius?: number;
  description?: string;
}

export interface WaveEntry {
  archetypeId: EnemyArchetypeId;
  count: number;
  delay?: number;
}

export interface WaveDef {
  id: string;
  label: string;
  entries: WaveEntry[];
  /** Optional upgrade choices shown between waves (Last Board Standing). */
  upgradeChoices?: string[];
}

export interface ArenaDefinition {
  id: string;
  name: string;
  /** World-space centre. */
  center: Vec3;
  /** Radius of the playable arena (soft boundary). */
  radius: number;
  floorY: number;
  districtId?: DistrictId | 'fortress';
  /** Course/arena environment preset consumed by OperationEnvironment. */
  preset: 'plaza' | 'industrial' | 'downtown' | 'waterfront' | 'fortress' | 'garage' | 'open';
  /** Spawn anchors relative to `center` (world offsets). */
  playerSpawn: Vec3;
  enemySpawns: Vec3[];
  collectibleSpawns?: Vec3[];
  /** Optional extra platforms/obstacles generated for this arena. */
  platforms?: { offset: Vec3; size: Vec3; kind: 'platform' | 'ramp' | 'rail' }[];
}

export interface MissionDefinition {
  id: string;
  chapterId: string;
  order: number;
  title: string;
  codename: string;
  districtId: DistrictId | 'fortress';
  locationName: string;
  briefing: string;
  /** Comic-style mission stamp. */
  stamp: string;
  radio: RadioLine[];
  objectives: MissionObjectiveDef[];
  optionalObjectives: MissionObjectiveDef[];
  waves: WaveDef[];
  bossId?: string;
  arena: ArenaDefinition;
  rewards: MissionRewards;
  musicTrack: string;
  modifiers?: string[];
  unlockRequirement?: UnlockRequirement;
  /** Hidden collectible secret id + arena-local position. */
  secret?: { id: string; label: string; position: Vec3; radius: number };
}

export interface ChapterDefinition {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  districtId: DistrictId | 'fortress';
  locationName: string;
  description: string;
  tagline: string;
  color: string;
  missionIds: string[];
  bossId: string;
  unlockRequirement?: UnlockRequirement;
}

export interface MissionResult {
  missionId: string;
  success: boolean;
  rating: 'S' | 'A' | 'B' | 'C';
  score: number;
  timeSeconds: number;
  enemiesDefeated: number;
  tricksLanded: number;
  optionalCompleted: number;
  optionalTotal: number;
  rewards: MissionRewards;
  newUnlocks: string[];
  secretFound: boolean;
}

// ---------------------------------------------------------------------------
// Progression / economy
// ---------------------------------------------------------------------------

export interface OperationMastery {
  skateXp: number;
  skateLevel: number;
  equipmentXp: Record<string, number>;
  districtReputation: Record<DistrictId | 'fortress', number>;
  garageLevel: number;
  unlockedUpgrades: string[];
  currency: number;
  styleRank: number;
  totalEliminations: number;
  totalStyleEarned: number;
  missionsCompleted: Record<string, MissionResult>;
  bossesDefeated: string[];
  collectedSecrets: string[];
  ownedWeapons: string[];
  ownedComponents: string[];
  selectedMode: OperationModeId;
  sandboxSettings: {
    difficulty: 'easy' | 'normal' | 'hard' | 'absurd';
    infiniteResources: boolean;
    gravityMul: number;
    timeScale: number;
    enemyDensity: number;
    invincible: boolean;
  };
}

export interface OperationProgressionView {
  mastery: OperationMastery;
  skateTitle: string;
  nextSkateXp: number;
  unlockedMissionIds: string[];
  completedChapterIds: string[];
  defeatedBossIds: string[];
  totalWeapons: number;
  ownedWeapons: number;
  totalComponents: number;
  ownedComponents: number;
  garageUpgrades: GarageUpgradeDef[];
}

export interface GarageUpgradeDef {
  id: string;
  name: string;
  description: string;
  cost: number;
  requiresLevel: number;
  effect: string;
  icon: string;
}

// ---------------------------------------------------------------------------
// Garage / environment
// ---------------------------------------------------------------------------

export type GarageStationId =
  | 'workbench'
  | 'deck-bench'
  | 'mission-map'
  | 'music-player'
  | 'television'
  | 'mirror'
  | 'practice'
  | 'arcade'
  | 'trophy-shelf'
  | 'display-wall';

export interface GarageStation {
  id: GarageStationId;
  label: string;
  description: string;
  /** Interaction radius in metres. */
  radius: number;
  position: Vec3;
  unlockedByDefault: boolean;
}

export interface GarageUpgradeState {
  id: string;
  purchased: boolean;
  visualStage: number;
}

// ---------------------------------------------------------------------------
// Combat snapshots / HUD payloads
// ---------------------------------------------------------------------------

export interface WeaponHudState {
  weaponId: string;
  weaponName: string;
  family: WeaponFamilyId;
  rarity: RarityTier;
  ammo: number;
  magazineSize: number;
  reloading: boolean;
  reloadProgress: number;
  fireMode: WeaponFireMode;
  element: ElementId;
  charge: number;
  special: string;
  nextWeaponName: string;
  appearance: WeaponAppearance;
}

export interface MissionHudState {
  mode: OperationModeId;
  missionId: string | null;
  missionTitle: string;
  chapterTitle: string;
  stamp: string;
  timeSeconds: number;
  timeLimit?: number;
  objectives: { id: string; label: string; progress: number; target: number; completed: boolean; optional: boolean }[];
  waveLabel: string | null;
  waveIndex: number;
  waveCount: number;
  enemiesRemaining: number;
  boss: { id: string; name: string; title: string; health: number; maxHealth: number; phase: number; phaseName: string } | null;
  radio: { speaker: string; text: string; remaining: number } | null;
  comboAnnouncement: { text: string; remaining: number; tier: number } | null;
  score: number;
  pendingUpgradeChoices: string[] | null;
}

export interface OperationHudState {
  active: boolean;
  mode: OperationModeId;
  style: StyleEnergyState;
  weapon: WeaponHudState | null;
  mission: MissionHudState | null;
  playerHealth: number;
  playerMaxHealth: number;
  shield: number;
  overdrive: number;
  eagleVision: boolean;
  gravityMul: number;
  timeScale: number;
  sandbox: boolean;
  hint: string | null;
  fps: number;
}

/** Final per-frame frame input for the expansion systems. */
export interface OperationFrameInput {
  fireHeld: boolean;
  firePressed: boolean;
  aimHeld: boolean;
  reloadPressed: boolean;
  abilityPressed: AbilityId | null;
  cycleWeapon: -1 | 0 | 1;
  interactPressed: boolean;
}

/** Callback surface the integrated Game passes to OperationKickflip components. */
export interface OperationHostBridge {
  toast(text: string, tone?: 'info' | 'success' | 'warning', duration?: number): void;
  playCue(cue: string, intensity?: number): void;
  teleportPlayer(position: Vec3, yaw: number, districtId?: DistrictId | 'fortress'): void;
  openWorkbench(weaponId?: string): void;
  closeWorkbench(): void;
  startMission(missionId: string): void;
  finishMission(result: MissionResult): void;
  openGarage(): void;
  closeGarage(): void;
  startMode(mode: OperationModeId, options?: { missionId?: string; sandbox?: Partial<OperationMastery['sandboxSettings']> }): void;
  exitToTitle(): void;
  openMissionSelect(): void;
  saveOperation(): void;
}
