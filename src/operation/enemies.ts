/**
 * GRIPTAPE — OPERATION KICKFLIP · NULL FRONT enemy & boss system.
 *
 * OWNER: Team F+N (enemies/bosses).
 *
 * - `ENEMY_ARCHETYPES`: 10 original comic-book NULL FRONT enemies.
 * - `EnemySystem`: self-contained procedural 3D actors (Three primitives),
 *   finite-state-machine AI, telegraphs, projectiles, ground telegraph rings,
 *   boss kits, phases, enrage visuals, HUD snapshots and events.
 *
 * Determinism: no Math.random / Date.now anywhere. Ids, phase offsets, strafe
 * directions and timers are derived from a per-instance spawn serial. Two
 * EnemySystem instances fed identical spawns + updates produce identical state.
 *
 * Fairness: every enemy/boss attack enters `telegraph` first (snapshot
 * `telegraph` runs 0..1), and only deals player damage after the telegraph
 * completes. `ctx.bulletTime` never gates damage — the host Game owns player
 * invincibility; `ctx.timeScale` scales simulation speed.
 */
import * as THREE from 'three';
import { makePerson, wardrobeSize } from '../hunted/Wardrobe';
import type {
  ArenaDefinition,
  BossDefinition,
  ElementId,
  EnemyAiState,
  EnemyArchetypeDef,
  EnemyArchetypeId,
  EnemySnapshot,
  MissionHudState,
  Vec3,
  WaveDef,
} from '../contracts';
import { BOSS_ATTACKS, BOSS_DEFINITIONS, BOSS_BY_ID, getBoss } from './bosses';
import type { HitZone } from './HitZones';

// ---------------------------------------------------------------------------
// Enemy archetypes (exactly 10)
// ---------------------------------------------------------------------------

/** The ten NULL FRONT enemy archetypes. */
export const ENEMY_ARCHETYPES: readonly EnemyArchetypeDef[] = Object.freeze([
  {
    id: 'goon',
    name: 'Permit Inspector Goon',
    title: 'Rubber-Stamp Bruiser',
    behavior: 'chase',
    health: 40,
    speed: 3.6,
    radius: 0.55,
    height: 1.85,
    damage: 8,
    attackRange: 1.9,
    attackCooldown: 1.3,
    telegraphTime: 0.55,
    score: 100,
    styleReward: 10,
    colors: { body: '#34558b', accent: '#f2b33d', emissive: '#ffb347' },
    silhouette: 'goon',
    description:
      'A clipboard-wielding busybody who believes every ollie requires a stamped Form 12-B. Swings a mean lamination pouch and cites bylaws he invented this morning.',
  },
  {
    id: 'enforcer',
    name: 'Compliance Enforcer',
    title: 'Citation Marksman',
    behavior: 'ranged',
    health: 55,
    speed: 2.9,
    radius: 0.6,
    height: 1.95,
    damage: 10,
    attackRange: 16,
    attackCooldown: 1.8,
    telegraphTime: 0.7,
    score: 150,
    styleReward: 15,
    colors: { body: '#5b3f8c', accent: '#ff7a59', emissive: '#ff7a45' },
    silhouette: 'enforcer',
    description:
      'A towering stack of violations in a trench coat. Keeps his distance, adjusts his visor, and fires slow citation orbs that hurt your health and your permanent record.',
  },
  {
    id: 'robot_guard',
    name: 'Null-Bot Mk II',
    title: 'Automated Busybody',
    behavior: 'strafe',
    health: 80,
    speed: 2.4,
    radius: 0.7,
    height: 2.15,
    damage: 14,
    attackRange: 2.3,
    attackCooldown: 1.9,
    telegraphTime: 0.8,
    score: 200,
    styleReward: 18,
    colors: { body: '#7d8a99', accent: '#3ba7c4', emissive: '#57e6ff' },
    silhouette: 'robot',
    description:
      'A repurposed parking-enforcement robot that patrols in tidy little arcs and files everything under "J" for "Juvenile Skateboard Menace". Its hugs are technically classified as heavy melee.',
  },
  {
    id: 'drone',
    name: 'Censor Drone',
    title: 'Aerial Fun Inspector',
    behavior: 'hover',
    health: 30,
    speed: 4.2,
    radius: 0.5,
    height: 1.15,
    damage: 7,
    attackRange: 14,
    attackCooldown: 1.6,
    telegraphTime: 0.6,
    score: 125,
    styleReward: 12,
    colors: { body: '#4f5d75', accent: '#ff4f8b', emissive: '#ff4f8b' },
    silhouette: 'drone',
    description:
      'Hovers three metres up, beeps disapprovingly at your tricks, and blurs anything it catches on camera. Its eye is basically a bouncy ball with a grudge.',
  },
  {
    id: 'shield_robot',
    name: 'Red-Tape Shield Unit',
    title: 'Mobile Permit Office',
    behavior: 'shield',
    health: 95,
    speed: 2.2,
    radius: 0.75,
    height: 2.05,
    damage: 13,
    attackRange: 2.2,
    attackCooldown: 1.9,
    telegraphTime: 0.7,
    score: 225,
    styleReward: 20,
    colors: { body: '#8a6d3b', accent: '#e0b84c', emissive: '#ffc93c' },
    silhouette: 'shield',
    description:
      'Carries a riot shield made entirely of laminated approval forms. Shots from the front get 85% "returned for corrections" — flank it, splash it, or stagger it to drop its guard, then bash back.',
  },
  {
    id: 'heavy_mech',
    name: 'Municipal Heavy Mech',
    title: 'Zoning Enforcement Platform',
    behavior: 'mech',
    health: 190,
    speed: 1.7,
    radius: 1.25,
    height: 3.3,
    damage: 22,
    attackRange: 4.6,
    attackCooldown: 2.8,
    telegraphTime: 1.0,
    score: 400,
    styleReward: 35,
    colors: { body: '#59636e', accent: '#e2703a', emissive: '#ff8a3d' },
    silhouette: 'mech',
    description:
      'A walking demolition permit with hydraulic fists. Slow, loud, and enormously proud of its ground slam — watch the big orange ring, then be somewhere else.',
  },
  {
    id: 'rival_skater',
    name: 'Rival Skater: Chad Conformity',
    title: 'Sponsored by the Status Quo',
    behavior: 'rush',
    health: 65,
    speed: 5.2,
    radius: 0.55,
    height: 1.9,
    damage: 12,
    attackRange: 2.0,
    attackCooldown: 1.5,
    telegraphTime: 0.55,
    score: 220,
    styleReward: 22,
    colors: { body: '#c0392b', accent: '#f1c40f', emissive: '#ff5f4a' },
    silhouette: 'skater',
    description:
      'Says "sick trick, bro" while secretly measuring your deck for code violations. Carves aggressive slaloms around you and shoves anyone who forgets to wear a helmet — or wears a helmet wrong.',
  },
  {
    id: 'jetpack',
    name: 'Jetpack Bureaucrat',
    title: 'Airspace Permit Officer',
    behavior: 'fly',
    health: 48,
    speed: 3.8,
    radius: 0.55,
    height: 2.05,
    damage: 9,
    attackRange: 15,
    attackCooldown: 1.7,
    telegraphTime: 0.65,
    score: 200,
    styleReward: 18,
    colors: { body: '#2f4858', accent: '#e8c547', emissive: '#ffe066' },
    silhouette: 'jetpack',
    description:
      'Believes the sky above the skatepark is restricted airspace requiring a Form 88-J. Hovers at four metres, clutches a briefcase of denials, and lobs slow memo orbs at your head.',
  },
  {
    id: 'rollerblade',
    name: 'Rollerblade Commando',
    title: 'Inline Enforcement Squad',
    behavior: 'charge',
    health: 70,
    speed: 5.8,
    radius: 0.55,
    height: 1.85,
    damage: 14,
    attackRange: 2.1,
    attackCooldown: 1.4,
    telegraphTime: 0.5,
    score: 240,
    styleReward: 22,
    colors: { body: '#1f7a6c', accent: '#ffb000', emissive: '#3dffdf' },
    silhouette: 'blader',
    description:
      'The last surviving member of the 1996 Inline Citation Task Force — and furious that rollerblades never went away for him. Winds up in a crouch, then charges in a straight line. Sidestep it and it needs a moment to turn around.',
  },
  {
    id: 'elite_agent',
    name: 'Deputy Director of Silencing',
    title: 'Special Agent, Fun Suppression',
    behavior: 'ranged',
    health: 140,
    speed: 3.6,
    radius: 0.7,
    height: 2.05,
    damage: 16,
    attackRange: 18,
    attackCooldown: 1.6,
    telegraphTime: 0.6,
    score: 350,
    styleReward: 30,
    colors: { body: '#1c1f2b', accent: '#c9a227', emissive: '#ff3df0' },
    silhouette: 'elite',
    description:
      'A sharp-suited fixer from Null\'s inner circle who fires three-round bursts of suppressed paperwork and dashes in to "renegotiate your privileges". Every third attack is a dash — keep moving sideways.',
  },
]);

/** Lookup by archetype id. */
export const ENEMY_BY_ID: Readonly<Record<string, EnemyArchetypeDef>> = Object.freeze(
  Object.fromEntries(ENEMY_ARCHETYPES.map((def) => [def.id, def])),
);

/** Safe lookup helper; returns null for unknown ids (including 'boss'). */
export function getEnemyArchetype(id: string): EnemyArchetypeDef | null {
  return Object.prototype.hasOwnProperty.call(ENEMY_BY_ID, id) ? ENEMY_BY_ID[id] : null;
}

export const ENEMY_ARCHETYPE_IDS: readonly EnemyArchetypeId[] = Object.freeze(
  ENEMY_ARCHETYPES.map((def) => def.id),
);

// ---------------------------------------------------------------------------
// Public event / option / result types
// ---------------------------------------------------------------------------

export type EnemySystemQuality = 'low' | 'medium' | 'high' | 'ultra';

/** Actor-local axes: facing -Z, left -X, right +X. */
export type EnemyHitZone = HitZone;

export function isHumanoidEnemy(id: EnemyArchetypeId): boolean {
  return id === 'goon' || id === 'enforcer' || id === 'rival_skater' ||
    id === 'jetpack' || id === 'rollerblade' || id === 'elite_agent';
}

const ZONE_DAMAGE: Record<EnemyHitZone, number> = {
  head: 1.75, torso: 1, leftArm: 0.75, rightArm: 0.75, leftLeg: 0.85, rightLeg: 0.85,
};

export interface EnemySpawnedEvent {
  type: 'enemy:spawned';
  id: string;
  archetypeId: EnemyArchetypeId;
  position: Vec3;
  boss: boolean;
  bossId?: string;
}

export interface EnemyTelegraphEvent {
  type: 'enemy:telegraph';
  id: string;
  archetypeId: EnemyArchetypeId;
  attack: string;
  duration: number;
  position: Vec3;
  boss: boolean;
}

export interface EnemyAttackEvent {
  type: 'enemy:attack';
  id: string;
  archetypeId: EnemyArchetypeId;
  attack: string;
  position: Vec3;
  boss: boolean;
}

export interface EnemyDamagedEvent {
  type: 'enemy:damaged';
  hitZone?: EnemyHitZone;
  id: string;
  archetypeId: EnemyArchetypeId;
  damage: number;
  health: number;
  maxHealth: number;
  shieldBlocked: boolean;
  element: ElementId;
  crit: boolean;
  position: Vec3;
}

export interface EnemyDefeatedEvent {
  type: 'enemy:defeated';
  id: string;
  archetypeId: EnemyArchetypeId;
  bossId?: string;
  position: Vec3;
  score: number;
  styleReward: number;
  boss: boolean;
  /** Emissive accent colour (hex) for defeat VFX. */
  color?: string;
}

export interface BossPhaseChangeEvent {
  type: 'boss:phaseChange';
  id: string;
  bossId: string;
  /** 1-based phase number (matches HUD `phase` and snapshot `bossPhase`). */
  phase: number;
  /** 0-based index into `boss.phases`. */
  phaseIndex: number;
  phaseName: string;
  health: number;
  maxHealth: number;
  position: Vec3;
}

export interface BossDefeatedEvent {
  type: 'boss:defeated';
  id: string;
  bossId: string;
  position: Vec3;
  score: number;
  styleReward: number;
}

export interface EnemyProjectileEvent {
  type: 'enemy:projectile';
  id: string;
  ownerId: string;
  kind: string;
  status: 'spawn' | 'hit' | 'expire';
  position: Vec3;
}

export interface EnemyStaggerEvent {
  type: 'enemy:stagger';
  id: string;
  archetypeId: EnemyArchetypeId;
  duration: number;
  position: Vec3;
}

export type EnemySystemEvent =
  | EnemySpawnedEvent
  | EnemyTelegraphEvent
  | EnemyAttackEvent
  | EnemyDamagedEvent
  | EnemyDefeatedEvent
  | BossPhaseChangeEvent
  | BossDefeatedEvent
  | EnemyProjectileEvent
  | EnemyStaggerEvent;

export interface EnemySystemOptions {
  scene?: THREE.Scene;
  onPlayerDamage?: (amount: number, from: Vec3, sourceId: string) => void;
  onEvent?: (event: EnemySystemEvent) => void;
  quality?: EnemySystemQuality;
}

export interface EnemyUpdateContext {
  playerPosition: Vec3;
  playerVelocity: Vec3;
  playerYaw: number;
  playerMode?: string;
  timeScale?: number;
  /** Accepted for host symmetry; does NOT suppress damage (Game owns invincibility). */
  bulletTime?: boolean;
}

export interface SpawnEnemyOptions {
  isBoss?: boolean;
  bossId?: string;
  healthOverride?: number;
  scale?: number;
}

export interface EnemyDamageOptions {
  /** Direct humanoid impacts only. Splash, status ticks and machines are unzoned. */
  hitZone?: EnemyHitZone;
  element?: ElementId;
  fromPosition?: Vec3;
  crit?: boolean;
  splash?: boolean;
}

export interface EnemyDamageResult {
  /** Health damage actually applied after mitigation (0 if fully absorbed by a shield). */
  damage: number;
  killed: boolean;
  position: Vec3;
  /** True when a shield robot's frontal guard reduced the hit. */
  shieldBlocked: boolean;
  /** Damage absorbed by a boss energy shield (e.g. Podium Shield), if any. */
  absorbed?: number;
}

export interface RadiusDamageOptions {
  element?: ElementId;
  crit?: boolean;
  /** Exclude these actor ids (e.g. the player's own summon / grenade owner). */
  excludeIds?: readonly string[];
  /** Linear falloff from 100% at centre to 50% at the rim. */
  falloff?: boolean;
}

export interface EnemyProjectileSnapshot {
  id: string;
  position: Vec3;
  velocity: Vec3;
  active: boolean;
}

// ---------------------------------------------------------------------------
// Small math / colour helpers
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;
const GLOW_BASE = 1.8;
const PROJECTILE_HIT_RADIUS = 0.6;
const DEATH_DURATION = 0.75;
const REACTION_DURATION = 0.4;
const BOSS_DEATH_DURATION = 1.4;
const MAX_ACTORS = 48;
const MAX_SUMMONS = 5;
const STRIKE_RING_BURST = 0.34;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function copyVec(v: Readonly<Vec3>): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function hexToNumber(hex: string): number {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) return parseInt(hex.slice(1), 16);
  return 0xffffff;
}

function finiteVec(v: Readonly<Vec3> | undefined | null): boolean {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

// ---------------------------------------------------------------------------
// Shared procedural geometry cache (unit-sized primitives, scaled per mesh)
// ---------------------------------------------------------------------------

type GeoKey = 'box' | 'sphere' | 'sphereLo' | 'cyl' | 'cone' | 'torus' | 'octa' | 'ring' | 'disc';

let sharedGeometries: Partial<Record<GeoKey, THREE.BufferGeometry>> | null = null;

function getGeometry(key: GeoKey): THREE.BufferGeometry {
  if (!sharedGeometries) sharedGeometries = {};
  let g = sharedGeometries[key];
  if (!g) {
    switch (key) {
      case 'box':
        g = new THREE.BoxGeometry(1, 1, 1);
        break;
      case 'sphere':
        g = new THREE.SphereGeometry(0.5, 12, 9);
        break;
      case 'sphereLo':
        g = new THREE.IcosahedronGeometry(0.5, 1);
        break;
      case 'cyl':
        g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
        break;
      case 'cone':
        g = new THREE.ConeGeometry(0.5, 1, 10);
        break;
      case 'torus':
        g = new THREE.TorusGeometry(0.5, 0.085, 8, 20);
        break;
      case 'octa':
        g = new THREE.OctahedronGeometry(0.5, 0);
        break;
      case 'ring':
        g = new THREE.RingGeometry(0.84, 1, 40);
        break;
      case 'disc':
        g = new THREE.CircleGeometry(1, 32);
        break;
    }
    g.name = `enemy-geo-${key}`;
    sharedGeometries[key] = g;
  }
  return g;
}

// ---------------------------------------------------------------------------
// Material + mesh helpers
// ---------------------------------------------------------------------------

interface MatSet {
  body: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  all: THREE.MeshStandardMaterial[];
  glows: THREE.MeshStandardMaterial[];
}

const SKIN_COLOR = '#e9b98d';
const DARK_COLOR = '#20222e';

function makeMat(hex: string, roughness: number, metalness: number, glow = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: hex,
    roughness,
    metalness,
    flatShading: true,
    emissive: glow ? hex : '#000000',
    emissiveIntensity: glow ? GLOW_BASE : 0,
  });
  return mat;
}

function createMatSet(colors: { body: string; accent: string; emissive: string }): MatSet {
  const body = makeMat(colors.body, 0.58, 0.16);
  const accent = makeMat(colors.accent, 0.5, 0.28);
  const dark = makeMat(DARK_COLOR, 0.72, 0.22);
  const glow = makeMat(colors.emissive, 0.3, 0.05, true);
  const skin = makeMat(SKIN_COLOR, 0.78, 0.02);
  return { body, accent, dark, glow, skin, all: [body, accent, dark, glow, skin], glows: [glow] };
}

interface PartRot {
  rx?: number;
  ry?: number;
  rz?: number;
}

function addPart(
  parent: THREE.Object3D,
  geoKey: GeoKey,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  rot?: PartRot,
): THREE.Mesh {
  const mesh = new THREE.Mesh(getGeometry(geoKey), mat);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  if (rot) {
    if (rot.rx !== undefined) mesh.rotation.x = rot.rx;
    if (rot.ry !== undefined) mesh.rotation.y = rot.ry;
    if (rot.rz !== undefined) mesh.rotation.z = rot.rz;
  }
  parent.add(mesh);
  return mesh;
}

function addPivot(parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

// ---------------------------------------------------------------------------
// Model rigs
// ---------------------------------------------------------------------------

interface SpinRef {
  obj: THREE.Object3D;
  axis: 'x' | 'y';
  /** rad/s for rotors, wheel radius (m) for rollers. */
  speed: number;
}

interface ModelRig {
  person?: ReturnType<typeof makePerson>;
  root: THREE.Group;
  body: THREE.Group;
  upper?: { torso: THREE.Group; head: THREE.Group };
  legs: THREE.Group[];
  arms: THREE.Group[];
  spinners: SpinRef[];
  flames: THREE.Mesh[];
  shield: THREE.Group | null;
  fork: THREE.Group | null;
  bubble: THREE.Mesh | null;
  bubbleMat: THREE.MeshBasicMaterial | null;
}

function newRig(): ModelRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  return {
    root,
    body,
    legs: [],
    arms: [],
    spinners: [],
    flames: [],
    shield: null,
    fork: null,
    bubble: null,
    bubbleMat: null,
  };
}

const HALF_PI = Math.PI / 2;

function buildStreetRig(def: EnemyArchetypeDef, mats: MatSet, serial: number): ModelRig {
  const rig = newRig();
  const person = makePerson((serial * 5) % wardrobeSize);
  rig.person = person;
  rig.body.name = 'streetBody';
  const { root, hips, torso, head, limbs, material } = person;
  const flying = def.id === 'jetpack';
  const riding = def.id === 'rival_skater';
  const skating = def.id === 'rollerblade';
  const base = riding ? 0.18 : skating ? 0.09 : 0;
  root.traverse(o => {
    if (o instanceof THREE.Mesh) o.geometry.rotateY(Math.PI);
  });
  root.scale.y *= (def.height - base) / 1.94;
  root.scale.x *= 1.16;
  hips.position.y = flying ? -0.37 : 0.9;
  root.position.y = base;
  rig.body.add(root);
  rig.upper = { torso, head };
  head.name = 'head';
  torso.name = 'torso';
  material.emissive.copy(mats.glow.emissive).multiplyScalar(0.08);
  mats.all.push(material);
  mats.glows.push(material);
  // The pursuit rig looks along +Z, while Operation uses -Z. Keep the
  // animation's left/right labels in Operation coordinates after turning it.
  for (const { sign, arm, leg, shin } of [...limbs].reverse()) {
    arm.position.x *= -1;
    leg.position.x *= -1;
    arm.name = sign > 0 ? 'leftArm' : 'rightArm';
    leg.name = sign > 0 ? 'leftLeg' : 'rightLeg';
    rig.arms.push(arm);
    rig.legs.push(leg);
    if (skating) {
      for (const z of [-0.075, 0.16]) {
        const wheel = addPart(shin, 'cyl', mats.glow, 0, -0.516, -z, 0.14, 0.08, 0.14, { rz: HALF_PI });
        rig.spinners.push({ obj: wheel, axis: 'x', speed: 0.07 });
      }
    }
    if (flying) {
      addPart(torso, 'cyl', mats.dark, sign * 0.16, 0.34, 0.21, 0.21, 0.61, 0.21);
      rig.flames.push(addPart(torso, 'cone', mats.glow, sign * 0.16, -0.12, 0.21, 0.17, 0.32, 0.17, { rx: Math.PI }));
    }
  }
  if (riding) {
    addPart(rig.body, 'box', mats.accent, 0, 0.15, 0, 0.52, 0.06, 1.06);
    for (const z of [-0.36, 0.36]) {
      const wheel = addPart(rig.body, 'cyl', mats.dark, 0, 0.07, z, 0.15, 0.42, 0.15, { rz: HALF_PI });
      rig.spinners.push({ obj: wheel, axis: 'x', speed: 0.08 });
    }
  }
  // Role-coloured armband keeps enemy classes readable across outfits.
  addPart(rig.arms[0], 'cyl', mats.glow, 0, -0.155, 0, 0.18, 0.062, 0.18);
  return rig;
}

// Keep mesh coordinates in model space; rotate the whole outfit at the hips
// and the head (including hats/visors) independently at the neck.
function addUpperBody(rig: ModelRig, neckY: number) {
  const torso = addPivot(rig.body, 0, 0, 0);
  torso.pivot = new THREE.Vector3(0, rig.legs[0].position.y, 0);
  const head = addPivot(torso, 0, 0, 0);
  head.pivot = new THREE.Vector3(0, neckY, 0);
  rig.upper = { torso, head };
  return rig.upper;
}

function buildEnemyRig(silhouette: EnemyArchetypeDef['silhouette'], m: MatSet): ModelRig {
  const rig = newRig();
  let body = rig.body;

  switch (silhouette) {
    case 'enforcer': {
      // Long-coated compliance marksman with a ticket cannon.
      const legL = addPivot(body, -0.15, 0.92, 0);
      addPart(legL, 'box', m.dark, 0, -0.46, 0, 0.21, 0.92, 0.26);
      const legR = addPivot(body, 0.15, 0.92, 0);
      addPart(legR, 'box', m.dark, 0, -0.46, 0, 0.21, 0.92, 0.26);
      rig.legs.push(legL, legR);
      const upper = addUpperBody(rig, 1.71);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 1.36, 0.02, 0.64, 0.82, 0.38);
      addPart(body, 'box', m.body, 0, 0.92, 0.22, 0.54, 0.62, 0.14);
      addPart(body, 'box', m.accent, -0.42, 1.68, 0, 0.26, 0.2, 0.46);
      addPart(body, 'box', m.accent, 0.42, 1.68, 0, 0.26, 0.2, 0.46);
      addPart(upper.head, 'sphere', m.skin, 0, 1.9, -0.02, 0.44, 0.48, 0.44);
      addPart(upper.head, 'box', m.dark, 0, 2.08, 0, 0.44, 0.2, 0.46);
      addPart(upper.head, 'box', m.glow, 0, 1.96, -0.235, 0.34, 0.07, 0.05);
      const armL = addPivot(body, -0.42, 1.62, 0);
      addPart(armL, 'box', m.body, 0, -0.3, 0, 0.18, 0.6, 0.2);
      const armR = addPivot(body, 0.42, 1.62, 0);
      addPart(armR, 'box', m.body, 0, -0.3, 0, 0.18, 0.6, 0.2);
      addPart(armR, 'cyl', m.dark, 0, -0.52, -0.22, 0.2, 0.62, 0.2, { rx: HALF_PI });
      addPart(armR, 'sphere', m.glow, 0, -0.52, -0.56, 0.14, 0.14, 0.14);
      rig.arms.push(armL, armR);
      break;
    }
    case 'robot': {
      // Boxy Null-Bot with chest core and hammer fists.
      const legL = addPivot(body, -0.2, 0.92, 0);
      addPart(legL, 'box', m.dark, 0, -0.46, 0, 0.3, 0.92, 0.34);
      addPart(legL, 'box', m.accent, 0, -0.88, -0.08, 0.34, 0.16, 0.5);
      const legR = addPivot(body, 0.2, 0.92, 0);
      addPart(legR, 'box', m.dark, 0, -0.46, 0, 0.3, 0.92, 0.34);
      addPart(legR, 'box', m.accent, 0, -0.88, -0.08, 0.34, 0.16, 0.5);
      rig.legs.push(legL, legR);
      addPart(body, 'box', m.dark, 0, 0.98, 0, 0.62, 0.24, 0.42);
      addPart(body, 'box', m.body, 0, 1.42, 0, 0.9, 0.8, 0.52);
      addPart(body, 'box', m.glow, 0, 1.48, -0.28, 0.28, 0.2, 0.06);
      addPart(body, 'box', m.body, 0, 2.02, 0, 0.44, 0.34, 0.4);
      addPart(body, 'box', m.glow, 0, 2.04, -0.215, 0.36, 0.09, 0.05);
      addPart(body, 'box', m.accent, -0.58, 1.72, 0, 0.3, 0.3, 0.44);
      addPart(body, 'box', m.accent, 0.58, 1.72, 0, 0.3, 0.3, 0.44);
      const armL = addPivot(body, -0.58, 1.58, 0);
      addPart(armL, 'box', m.dark, 0, -0.35, 0, 0.22, 0.7, 0.26);
      addPart(armL, 'box', m.accent, 0, -0.77, -0.02, 0.32, 0.3, 0.34);
      const armR = addPivot(body, 0.58, 1.58, 0);
      addPart(armR, 'box', m.dark, 0, -0.35, 0, 0.22, 0.7, 0.26);
      addPart(armR, 'box', m.accent, 0, -0.77, -0.02, 0.32, 0.3, 0.34);
      rig.arms.push(armL, armR);
      break;
    }
    case 'drone': {
      // Hovering censor eye with four rotors (centred on root y=0).
      addPart(body, 'sphere', m.body, 0, 0, 0, 0.9, 0.66, 1.05);
      addPart(body, 'sphere', m.glow, 0, 0, -0.48, 0.32, 0.32, 0.2);
      addPart(body, 'torus', m.accent, 0, 0, -0.44, 0.56, 0.56, 0.4);
      addPart(body, 'box', m.accent, 0, 0.34, 0.1, 0.08, 0.24, 0.55);
      addPart(body, 'octa', m.glow, 0, -0.36, 0, 0.16, 0.16, 0.16);
      const corners: Array<[number, number, number]> = [
        [-1, -1, Math.PI / 4],
        [1, -1, -Math.PI / 4],
        [-1, 1, -Math.PI / 4],
        [1, 1, Math.PI / 4],
      ];
      for (const [sx, sz, ry] of corners) {
        addPart(body, 'box', m.accent, sx * 0.38, 0.08, sz * 0.3, 0.72, 0.06, 0.09, { ry });
        const rotor = addPart(body, 'cyl', m.dark, sx * 0.58, 0.17, sz * 0.46, 0.5, 0.06, 0.5);
        rig.spinners.push({ obj: rotor, axis: 'y', speed: sx * sz > 0 ? 18 : -18 });
      }
      break;
    }
    case 'shield': {
      // Riot-shield robot: big laminated slab on the front (-Z).
      const legL = addPivot(body, -0.2, 0.9, 0);
      addPart(legL, 'box', m.dark, 0, -0.45, 0, 0.3, 0.9, 0.34);
      const legR = addPivot(body, 0.2, 0.9, 0);
      addPart(legR, 'box', m.dark, 0, -0.45, 0, 0.3, 0.9, 0.34);
      rig.legs.push(legL, legR);
      addPart(body, 'box', m.body, 0, 1.38, 0, 0.84, 0.78, 0.48);
      addPart(body, 'box', m.glow, 0, 1.46, -0.26, 0.22, 0.16, 0.06);
      addPart(body, 'box', m.body, 0, 1.96, 0, 0.4, 0.3, 0.36);
      addPart(body, 'box', m.glow, 0, 1.98, -0.2, 0.32, 0.08, 0.05);
      const armL = addPivot(body, -0.54, 1.64, 0);
      addPart(armL, 'box', m.dark, 0, -0.3, 0, 0.2, 0.6, 0.24);
      const armR = addPivot(body, 0.54, 1.64, 0);
      addPart(armR, 'box', m.dark, 0, -0.3, 0, 0.2, 0.6, 0.24);
      addPart(armR, 'box', m.accent, 0.04, -0.72, -0.05, 0.1, 0.5, 0.1);
      rig.arms.push(armL, armR);
      const shield = new THREE.Group();
      shield.position.set(0.05, 1.16, -0.62);
      addPart(shield, 'box', m.accent, 0, 0, 0, 1.2, 1.85, 0.14);
      addPart(shield, 'box', m.body, 0, -0.02, -0.085, 0.86, 1.4, 0.05);
      addPart(shield, 'box', m.glow, 0, 0, -0.12, 0.1, 1.42, 0.04);
      body.add(shield);
      rig.shield = shield;
      break;
    }
    case 'mech': {
      // Wide municipal mech with shoulder pods and hammer fists.
      const legL = addPivot(body, -0.5, 1.12, 0);
      addPart(legL, 'cyl', m.dark, 0, -0.35, 0, 0.42, 0.75, 0.42);
      addPart(legL, 'box', m.accent, 0, -0.9, -0.1, 0.56, 0.34, 0.92);
      const legR = addPivot(body, 0.5, 1.12, 0);
      addPart(legR, 'cyl', m.dark, 0, -0.35, 0, 0.42, 0.75, 0.42);
      addPart(legR, 'box', m.accent, 0, -0.9, -0.1, 0.56, 0.34, 0.92);
      rig.legs.push(legL, legR);
      addPart(body, 'box', m.body, 0, 2.12, 0, 1.65, 1.15, 1.05);
      addPart(body, 'sphere', m.body, 0, 2.76, -0.05, 0.92, 0.62, 0.92);
      addPart(body, 'box', m.glow, 0, 2.7, -0.46, 0.72, 0.12, 0.08);
      addPart(body, 'box', m.accent, -1.08, 2.5, 0, 0.62, 0.66, 0.74);
      addPart(body, 'box', m.accent, 1.08, 2.5, 0, 0.62, 0.66, 0.74);
      addPart(body, 'sphere', m.glow, 0, 2.14, -0.55, 0.42, 0.42, 0.14);
      addPart(body, 'cyl', m.dark, 0.44, 3.04, 0.4, 0.2, 0.5, 0.2);
      const armL = addPivot(body, -1.14, 2.32, 0);
      addPart(armL, 'box', m.dark, 0, -0.45, 0, 0.38, 0.95, 0.42);
      addPart(armL, 'box', m.accent, 0, -1.0, -0.06, 0.58, 0.52, 0.66);
      const armR = addPivot(body, 1.14, 2.32, 0);
      addPart(armR, 'box', m.dark, 0, -0.45, 0, 0.38, 0.95, 0.42);
      addPart(armR, 'box', m.accent, 0, -1.0, -0.06, 0.58, 0.52, 0.66);
      rig.arms.push(armL, armR);
      break;
    }
    case 'skater': {
      // Rival skater standing on a board with backwards cap and shades.
      addPart(body, 'box', m.accent, 0, 0.17, 0, 0.36, 0.06, 1.1);
      const wheelF = addPart(body, 'cyl', m.dark, 0, 0.08, -0.36, 0.18, 0.38, 0.18, { rz: HALF_PI });
      const wheelR = addPart(body, 'cyl', m.dark, 0, 0.08, 0.36, 0.18, 0.38, 0.18, { rz: HALF_PI });
      rig.spinners.push({ obj: wheelF, axis: 'x', speed: 0.09 }, { obj: wheelR, axis: 'x', speed: 0.09 });
      const legL = addPivot(body, -0.15, 0.98, 0);
      addPart(legL, 'box', m.dark, 0, -0.38, 0, 0.19, 0.78, 0.22);
      const legR = addPivot(body, 0.15, 0.98, 0);
      addPart(legR, 'box', m.dark, 0, -0.38, 0, 0.19, 0.78, 0.22);
      rig.legs.push(legL, legR);
      const upper = addUpperBody(rig, 1.58);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 1.3, 0, 0.52, 0.64, 0.34);
      const armL = addPivot(body, -0.34, 1.52, 0);
      addPart(armL, 'box', m.accent, 0, -0.3, 0, 0.15, 0.58, 0.17);
      const armR = addPivot(body, 0.34, 1.52, 0);
      addPart(armR, 'box', m.accent, 0, -0.3, 0, 0.15, 0.58, 0.17);
      rig.arms.push(armL, armR);
      addPart(upper.head, 'sphere', m.skin, 0, 1.78, 0, 0.44, 0.48, 0.44);
      addPart(upper.head, 'box', m.accent, 0, 1.98, 0.02, 0.38, 0.12, 0.4);
      addPart(upper.head, 'box', m.accent, 0, 1.93, 0.24, 0.32, 0.05, 0.24);
      addPart(upper.head, 'box', m.glow, 0, 1.8, -0.2, 0.3, 0.07, 0.05);
      break;
    }
    case 'jetpack': {
      // Hovering bureaucrat with twin jet tanks (centred on root y=0).
      for (const side of [-1, 1]) {
        const leg = addPivot(body, side * 0.15, -0.36, 0.02);
        addPart(leg, 'box', m.dark, 0, -0.32, 0, 0.21, 0.64, 0.24);
        rig.legs.push(leg);
      }
      const upper = addUpperBody(rig, 0.32);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 0.02, 0, 0.58, 0.66, 0.36);
      addPart(body, 'box', m.accent, 0, 0.08, -0.2, 0.1, 0.34, 0.05);
      for (const side of [-1, 1]) {
        const arm = addPivot(body, side * 0.37, 0.28, -0.02);
        addPart(arm, 'box', m.body, 0, -0.26, 0, 0.15, 0.52, 0.18, { rz: side * 0.12 });
        rig.arms.push(arm);
      }
      addPart(upper.head, 'sphere', m.skin, 0, 0.52, 0, 0.44, 0.48, 0.44);
      addPart(upper.head, 'box', m.glow, 0, 0.54, -0.2, 0.28, 0.07, 0.05);
      addPart(body, 'cyl', m.accent, -0.23, 0.08, 0.3, 0.3, 0.66, 0.3);
      addPart(body, 'cyl', m.accent, 0.23, 0.08, 0.3, 0.3, 0.66, 0.3);
      addPart(body, 'cone', m.dark, -0.23, -0.36, 0.3, 0.24, 0.26, 0.24, { rx: Math.PI });
      addPart(body, 'cone', m.dark, 0.23, -0.36, 0.3, 0.24, 0.26, 0.24, { rx: Math.PI });
      const flameL = addPart(body, 'cone', m.glow, -0.23, -0.64, 0.3, 0.2, 0.4, 0.2, { rx: Math.PI });
      const flameR = addPart(body, 'cone', m.glow, 0.23, -0.64, 0.3, 0.2, 0.4, 0.2, { rx: Math.PI });
      rig.flames.push(flameL, flameR);
      addPart(body, 'box', m.accent, 0, -0.36, -0.36, 0.52, 0.36, 0.12);
      break;
    }
    case 'blader': {
      // Crouched inline commando with glowing wheel strips.
      const legL = addPivot(body, -0.18, 0.88, 0);
      addPart(legL, 'box', m.dark, 0, -0.28, -0.05, 0.21, 0.62, 0.25);
      addPart(legL, 'box', m.accent, 0, -0.6, -0.1, 0.16, 0.12, 0.66);
      addPart(legL, 'cyl', m.glow, 0, -0.68, -0.1, 0.2, 0.2, 0.2, { rz: HALF_PI });
      const legR = addPivot(body, 0.18, 0.88, 0);
      addPart(legR, 'box', m.dark, 0, -0.28, -0.05, 0.21, 0.62, 0.25);
      addPart(legR, 'box', m.accent, 0, -0.6, -0.1, 0.16, 0.12, 0.66);
      const wheelR = addPart(legR, 'cyl', m.glow, 0, -0.68, -0.1, 0.2, 0.2, 0.2, { rz: HALF_PI });
      rig.legs.push(legL, legR);
      rig.spinners.push({ obj: wheelR, axis: 'x', speed: 0.1 });
      const upper = addUpperBody(rig, 1.5);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 1.24, 0.04, 0.54, 0.62, 0.36, { rx: -0.14 });
      addPart(body, 'box', m.accent, 0, 1.4, -0.06, 0.64, 0.3, 0.42);
      addPart(upper.head, 'sphere', m.skin, 0, 1.66, -0.06, 0.4, 0.44, 0.4);
      addPart(upper.head, 'sphere', m.body, 0, 1.78, -0.02, 0.5, 0.36, 0.54);
      addPart(upper.head, 'box', m.glow, 0, 1.68, -0.25, 0.32, 0.08, 0.06);
      const armL = addPivot(body, -0.36, 1.44, 0);
      addPart(armL, 'box', m.accent, 0, -0.27, 0, 0.16, 0.54, 0.18);
      const armR = addPivot(body, 0.36, 1.44, 0);
      addPart(armR, 'box', m.accent, 0, -0.27, 0, 0.16, 0.54, 0.18);
      addPart(armR, 'box', m.dark, 0.02, -0.48, -0.16, 0.1, 0.62, 0.1, { rx: 0.4 });
      rig.arms.push(armL, armR);
      break;
    }
    case 'elite': {
      // Sharp-suited agent with glowing shades and a suppressed blaster.
      const legL = addPivot(body, -0.16, 0.96, 0);
      addPart(legL, 'box', m.dark, 0, -0.48, 0, 0.21, 0.94, 0.26);
      addPart(legL, 'box', m.accent, 0, -0.92, -0.07, 0.23, 0.14, 0.4);
      const legR = addPivot(body, 0.16, 0.96, 0);
      addPart(legR, 'box', m.dark, 0, -0.48, 0, 0.21, 0.94, 0.26);
      addPart(legR, 'box', m.accent, 0, -0.92, -0.07, 0.23, 0.14, 0.4);
      rig.legs.push(legL, legR);
      const upper = addUpperBody(rig, 1.68);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 1.38, 0, 0.58, 0.72, 0.36);
      addPart(body, 'box', m.accent, 0, 1.44, -0.19, 0.18, 0.46, 0.05);
      addPart(body, 'box', m.body, 0, 0.88, 0.2, 0.46, 0.54, 0.1);
      addPart(body, 'box', m.glow, 0, 1.04, -0.195, 0.16, 0.08, 0.05);
      const armL = addPivot(body, -0.37, 1.62, 0);
      addPart(armL, 'box', m.body, 0, -0.3, 0, 0.17, 0.62, 0.19);
      const armR = addPivot(body, 0.37, 1.62, 0);
      addPart(armR, 'box', m.body, 0, -0.3, 0, 0.17, 0.62, 0.19);
      addPart(armR, 'cyl', m.dark, 0, -0.6, -0.24, 0.12, 0.46, 0.12, { rx: HALF_PI });
      addPart(armR, 'sphere', m.glow, 0, -0.6, -0.48, 0.13, 0.13, 0.13);
      rig.arms.push(armL, armR);
      addPart(upper.head, 'sphere', m.skin, 0, 1.88, 0, 0.44, 0.5, 0.44);
      addPart(upper.head, 'box', m.dark, 0, 2.06, 0.02, 0.34, 0.14, 0.38);
      addPart(upper.head, 'box', m.glow, 0, 1.9, -0.21, 0.32, 0.07, 0.05);
      break;
    }
    case 'goon':
    default: {
      // Pot-bellied permit inspector with cap, glasses and clipboard.
      const legL = addPivot(body, -0.18, 0.86, 0);
      addPart(legL, 'box', m.dark, 0, -0.43, 0, 0.25, 0.86, 0.3);
      const legR = addPivot(body, 0.18, 0.86, 0);
      addPart(legR, 'box', m.dark, 0, -0.43, 0, 0.25, 0.86, 0.3);
      rig.legs.push(legL, legR);
      const upper = addUpperBody(rig, 1.58);
      body = upper.torso;
      addPart(body, 'box', m.body, 0, 1.26, 0, 0.74, 0.72, 0.46);
      addPart(body, 'sphere', m.body, 0, 1.1, -0.12, 0.78, 0.66, 0.62);
      addPart(body, 'box', m.accent, 0, 0.94, 0, 0.78, 0.11, 0.5);
      addPart(body, 'box', m.accent, 0, 1.3, -0.245, 0.12, 0.36, 0.05);
      addPart(upper.head, 'sphere', m.skin, 0, 1.78, -0.02, 0.48, 0.52, 0.48);
      addPart(upper.head, 'cyl', m.accent, 0, 2.0, 0, 0.56, 0.14, 0.56);
      addPart(upper.head, 'box', m.dark, 0, 1.94, -0.24, 0.36, 0.06, 0.22);
      addPart(upper.head, 'box', m.glow, 0, 1.82, -0.255, 0.24, 0.06, 0.05);
      const armL = addPivot(body, -0.46, 1.54, 0);
      addPart(armL, 'box', m.body, 0, -0.31, 0, 0.19, 0.62, 0.22);
      const armR = addPivot(body, 0.46, 1.54, 0);
      addPart(armR, 'box', m.body, 0, -0.31, 0, 0.19, 0.62, 0.22);
      addPart(armR, 'box', m.accent, 0, -0.6, -0.18, 0.38, 0.46, 0.07);
      addPart(armR, 'box', m.glow, 0, -0.4, -0.23, 0.16, 0.06, 0.04);
      rig.arms.push(armL, armR);
      break;
    }
  }
  if (rig.upper) {
    rig.upper.head.name = 'head';
    rig.upper.torso.name = 'torso';
    rig.arms[0].name = 'leftArm';
    rig.arms[1].name = 'rightArm';
    rig.legs[0].name = 'leftLeg';
    rig.legs[1].name = 'rightLeg';
  }
  return rig;
}

function buildBossRig(model: BossDefinition['model'], m: MatSet): ModelRig {
  const rig = newRig();
  const body = rig.body;

  switch (model) {
    case 'commissioner': {
      // Bulky fun-police titan: peaked cap, visor, badge, megaphone.
      const legL = addPivot(body, -0.32, 1.05, 0);
      addPart(legL, 'box', m.dark, 0, -0.52, 0, 0.44, 1.04, 0.48);
      const legR = addPivot(body, 0.32, 1.05, 0);
      addPart(legR, 'box', m.dark, 0, -0.52, 0, 0.44, 1.04, 0.48);
      rig.legs.push(legL, legR);
      addPart(body, 'box', m.body, 0, 1.7, 0, 1.34, 1.2, 0.82);
      addPart(body, 'sphere', m.body, 0, 1.48, -0.2, 1.4, 1.08, 1.0);
      addPart(body, 'box', m.dark, 0, 1.06, 0, 1.4, 0.16, 0.88);
      addPart(body, 'box', m.glow, 0, 1.06, -0.46, 0.26, 0.17, 0.07);
      addPart(body, 'octa', m.glow, 0.4, 1.98, -0.43, 0.28, 0.34, 0.1);
      addPart(body, 'box', m.accent, -0.84, 2.3, 0, 0.46, 0.16, 0.64);
      addPart(body, 'box', m.accent, 0.84, 2.3, 0, 0.46, 0.16, 0.64);
      addPart(body, 'sphere', m.skin, 0, 2.62, -0.02, 0.68, 0.72, 0.68);
      addPart(body, 'box', m.glow, 0, 2.65, -0.33, 0.52, 0.13, 0.09);
      addPart(body, 'cyl', m.body, 0, 2.94, 0, 0.82, 0.22, 0.84);
      addPart(body, 'box', m.dark, 0, 2.88, -0.38, 0.6, 0.08, 0.34);
      addPart(body, 'sphere', m.glow, 0, 2.32, -0.43, 0.14, 0.14, 0.1);
      const armL = addPivot(body, -0.86, 2.26, 0);
      addPart(armL, 'box', m.body, 0, -0.45, 0, 0.36, 0.9, 0.38);
      addPart(armL, 'sphere', m.skin, 0, -0.95, 0, 0.4, 0.4, 0.4);
      const armR = addPivot(body, 0.86, 2.26, 0);
      addPart(armR, 'box', m.body, 0, -0.42, 0, 0.36, 0.84, 0.38);
      addPart(armR, 'cone', m.accent, 0, -0.58, -0.5, 0.72, 0.7, 0.72, { rx: HALF_PI });
      addPart(armR, 'sphere', m.glow, 0, -0.58, -0.82, 0.34, 0.34, 0.14);
      rig.arms.push(armL, armR);
      break;
    }
    case 'forklift-king': {
      // Forklift chassis with mast, forks, driver and glowing crown.
      addPart(body, 'box', m.body, 0, 0.92, 0.1, 1.95, 0.7, 2.5);
      addPart(body, 'box', m.dark, 0, 1.15, 1.05, 1.75, 0.95, 0.6);
      const wheelPos: Array<[number, number]> = [
        [-0.98, -0.78],
        [0.98, -0.78],
        [-0.98, 0.78],
        [0.98, 0.78],
      ];
      for (const [wx, wz] of wheelPos) {
        const wheel = addPart(body, 'cyl', m.dark, wx, 0.46, wz, 0.86, 0.34, 0.86, { rz: HALF_PI });
        rig.spinners.push({ obj: wheel, axis: 'x', speed: 0.43 });
      }
      addPart(body, 'box', m.dark, -0.56, 1.85, -1.15, 0.16, 2.4, 0.18);
      addPart(body, 'box', m.dark, 0.56, 1.85, -1.15, 0.16, 2.4, 0.18);
      addPart(body, 'box', m.accent, 0, 2.3, -1.15, 1.32, 0.16, 0.2);
      addPart(body, 'cyl', m.glow, 0, 2.56, -1.15, 0.26, 0.3, 0.26);
      const fork = new THREE.Group();
      addPart(fork, 'box', m.dark, 0, 1.2, -1.42, 1.2, 0.6, 0.16);
      addPart(fork, 'box', m.accent, -0.36, 0.9, -1.9, 0.2, 0.12, 1.05);
      addPart(fork, 'box', m.accent, 0.36, 0.9, -1.9, 0.2, 0.12, 1.05);
      body.add(fork);
      rig.fork = fork;
      addPart(body, 'box', m.dark, 0, 1.44, 0.35, 0.95, 0.24, 0.85);
      addPart(body, 'box', m.dark, 0, 1.88, 0.38, 0.66, 0.66, 0.44);
      addPart(body, 'sphere', m.skin, 0, 2.34, 0.36, 0.52, 0.56, 0.52);
      addPart(body, 'box', m.accent, 0, 2.16, 0.14, 0.34, 0.2, 0.14);
      addPart(body, 'cyl', m.glow, 0, 2.64, 0.36, 0.56, 0.14, 0.56);
      addPart(body, 'cone', m.glow, 0, 2.86, 0.36, 0.2, 0.36, 0.2);
      addPart(body, 'cone', m.glow, -0.2, 2.78, 0.36, 0.14, 0.26, 0.14);
      addPart(body, 'cone', m.glow, 0.2, 2.78, 0.36, 0.14, 0.26, 0.14);
      break;
    }
    case 'senator': {
      // Rostrum-mounted legislator mech with microphones, wig and gavel.
      addPart(body, 'box', m.dark, 0, 0.2, 0, 1.8, 0.4, 1.5);
      addPart(body, 'box', m.body, 0, 1.0, 0, 1.5, 1.2, 1.2);
      addPart(body, 'octa', m.glow, 0, 1.05, -0.61, 0.42, 0.5, 0.1);
      addPart(body, 'box', m.accent, 0, 1.66, 0, 1.6, 0.14, 1.3);
      addPart(body, 'box', m.dark, -0.98, 0.6, 0.1, 0.32, 0.9, 0.54);
      addPart(body, 'box', m.dark, 0.98, 0.6, 0.1, 0.32, 0.9, 0.54);
      addPart(body, 'box', m.body, 0, 1.86, 0, 1.3, 0.26, 0.95);
      addPart(body, 'box', m.accent, 0, 2.08, -0.5, 0.95, 0.46, 0.12);
      addPart(body, 'cyl', m.dark, -0.22, 2.3, -0.42, 0.05, 0.44, 0.05, { rx: -0.45 });
      addPart(body, 'cyl', m.dark, 0.22, 2.3, -0.42, 0.05, 0.44, 0.05, { rx: -0.45 });
      addPart(body, 'sphere', m.glow, -0.22, 2.49, -0.52, 0.11, 0.11, 0.11);
      addPart(body, 'sphere', m.glow, 0.22, 2.49, -0.52, 0.11, 0.11, 0.11);
      addPart(body, 'box', m.body, 0, 2.42, 0.16, 0.9, 0.86, 0.52);
      addPart(body, 'box', m.accent, 0, 2.44, 0.12, 0.2, 0.9, 0.56, { rz: 0.55 });
      addPart(body, 'sphere', m.skin, 0, 3.0, 0.14, 0.58, 0.64, 0.58);
      addPart(body, 'box', m.accent, 0, 3.24, 0.2, 0.66, 0.24, 0.46);
      addPart(body, 'box', m.glow, 0, 3.02, -0.17, 0.42, 0.08, 0.06);
      const armL = addPivot(body, -0.52, 2.7, 0.14);
      addPart(armL, 'box', m.dark, 0, -0.44, 0, 0.24, 0.9, 0.26);
      addPart(armL, 'sphere', m.skin, 0, -0.92, 0, 0.26, 0.26, 0.26);
      const armR = addPivot(body, 0.52, 2.7, 0.14);
      addPart(armR, 'box', m.dark, 0, -0.44, 0, 0.24, 0.9, 0.26);
      addPart(armR, 'box', m.accent, 0.16, -0.95, -0.12, 0.08, 0.7, 0.08);
      addPart(armR, 'box', m.accent, 0.16, -1.25, -0.12, 0.5, 0.28, 0.28);
      rig.arms.push(armL, armR);
      break;
    }
    case 'admiral': {
      // Walking flagship with broadside cannons, admiral hat and dangling anchor.
      addPart(body, 'box', m.dark, -0.7, 0.45, 0.45, 0.32, 0.9, 0.46);
      addPart(body, 'box', m.dark, 0.7, 0.45, 0.45, 0.32, 0.9, 0.46);
      addPart(body, 'box', m.body, 0, 1.5, 0, 1.9, 0.95, 2.1);
      addPart(body, 'cone', m.accent, 0, 1.48, -1.42, 1.3, 0.9, 1.1, { rx: -HALF_PI });
      addPart(body, 'box', m.body, 0, 2.35, 0.1, 0.95, 0.86, 0.82);
      addPart(body, 'cyl', m.dark, 0, 2.95, 0.36, 0.4, 0.5, 0.4);
      addPart(body, 'sphere', m.glow, -0.96, 1.6, -0.25, 0.16, 0.16, 0.16);
      addPart(body, 'sphere', m.glow, 0.96, 1.6, -0.25, 0.16, 0.16, 0.16);
      addPart(body, 'box', m.dark, 0, 2.98, 0.02, 0.64, 0.56, 0.42);
      addPart(body, 'sphere', m.skin, 0, 3.42, -0.02, 0.48, 0.52, 0.48);
      addPart(body, 'cyl', m.body, 0, 3.7, 0, 0.68, 0.18, 0.7);
      addPart(body, 'box', m.accent, 0, 3.64, -0.2, 0.54, 0.07, 0.34);
      const cannonPos: Array<[number, number]> = [
        [-1.05, -0.35],
        [-1.05, 0.35],
        [1.05, -0.35],
        [1.05, 0.35],
      ];
      for (const [cx, cz] of cannonPos) {
        addPart(body, 'cyl', m.dark, cx, 1.52, cz, 0.26, 0.62, 0.26, { rz: HALF_PI });
      }
      const anchor = addPivot(body, -1.05, 2.3, -0.2);
      addPart(anchor, 'box', m.dark, 0, -0.5, 0, 0.12, 1.1, 0.12);
      addPart(anchor, 'box', m.accent, 0, -1.25, 0, 0.2, 0.95, 0.2);
      addPart(anchor, 'box', m.accent, 0, -1.02, 0, 0.78, 0.15, 0.15);
      addPart(anchor, 'box', m.accent, -0.34, -1.68, 0, 0.55, 0.16, 0.22, { rz: 0.85 });
      addPart(anchor, 'box', m.accent, 0.34, -1.68, 0, 0.55, 0.16, 0.22, { rz: -0.85 });
      rig.arms.push(anchor);
      break;
    }
    case 'supreme-director':
    default: {
      // Tall geometric monolith with gold eagle motifs, halo and floating shards.
      addPart(body, 'box', m.dark, 0, 0.2, 0, 1.7, 0.4, 1.4);
      addPart(body, 'box', m.body, 0, 1.95, 0, 1.15, 3.0, 0.85);
      addPart(body, 'box', m.accent, 0, 0.78, 0, 1.24, 0.14, 0.94);
      addPart(body, 'box', m.accent, 0, 2.96, 0, 1.24, 0.14, 0.94);
      addPart(body, 'box', m.glow, 0, 1.9, -0.45, 0.3, 1.8, 0.1);
      addPart(body, 'octa', m.body, 0, 3.92, 0, 0.84, 1.05, 0.8);
      addPart(body, 'box', m.glow, 0, 3.98, -0.36, 0.38, 0.08, 0.06);
      addPart(body, 'torus', m.accent, 0, 4.32, 0, 1.5, 1.5, 1.2, { rx: HALF_PI });
      addPart(body, 'octa', m.accent, -1.0, 2.75, 0.05, 0.36, 0.78, 0.3);
      addPart(body, 'octa', m.accent, 1.0, 2.75, 0.05, 0.36, 0.78, 0.3);
      addPart(body, 'octa', m.glow, -1.28, 2.15, 0.15, 0.28, 0.52, 0.24);
      addPart(body, 'octa', m.glow, 1.28, 2.15, 0.15, 0.28, 0.52, 0.24);
      // Gold eagle chest motif.
      addPart(body, 'octa', m.accent, 0, 2.62, -0.5, 0.3, 0.5, 0.14);
      addPart(body, 'box', m.accent, -0.36, 2.72, -0.5, 0.56, 0.14, 0.1, { rz: 0.5 });
      addPart(body, 'box', m.accent, -0.36, 2.5, -0.5, 0.42, 0.12, 0.1, { rz: -0.3 });
      addPart(body, 'box', m.accent, 0.36, 2.72, -0.5, 0.56, 0.14, 0.1, { rz: -0.5 });
      addPart(body, 'box', m.accent, 0.36, 2.5, -0.5, 0.42, 0.12, 0.1, { rz: 0.3 });
      // Floating geometric arms.
      addPart(body, 'box', m.dark, -1.02, 1.6, -0.12, 0.26, 1.15, 0.3);
      addPart(body, 'box', m.dark, 1.02, 1.6, -0.12, 0.26, 1.15, 0.3);
      addPart(body, 'box', m.glow, -1.02, 0.95, -0.12, 0.24, 0.24, 0.28);
      addPart(body, 'box', m.glow, 1.02, 0.95, -0.12, 0.24, 0.24, 0.28);
      break;
    }
  }
  return rig;
}

// ---------------------------------------------------------------------------
// Boss attack kits (canonical names shared with bosses.ts)
// ---------------------------------------------------------------------------

type AttackKind =
  | 'melee'
  | 'shoot'
  | 'burst'
  | 'slam'
  | 'dash'
  | 'fan'
  | 'ring'
  | 'fogwall'
  | 'strike'
  | 'shield'
  | 'summon';

interface BossSummonSpec {
  archetypeId: EnemyArchetypeId;
  count: number;
  healthOverride: number;
  scale: number;
}

interface BossAttackSpec {
  name: string;
  kind: AttackKind;
  telegraph: number;
  recover: number;
  damage: number;
  radius?: number;
  projectileCount?: number;
  /** Fan cone angle (rad) or fog-wall width (m). */
  spread?: number;
  projectileSpeed?: number;
  projectileRadius?: number;
  projectileKind?: string;
  gravity?: number;
  strikeDelay?: number;
  dashSpeed?: number;
  dashTime?: number;
  hitRadius?: number;
  shieldAmount?: number;
  summon?: BossSummonSpec;
}

interface BossKit {
  baseSpeed: number;
  idealRange: number;
  attacks: Record<string, BossAttackSpec>;
}

const CA = BOSS_ATTACKS['fun-police-commissioner'];
const FA = BOSS_ATTACKS['forklift-king'];
const SA = BOSS_ATTACKS['senator-no-fun'];
const AA = BOSS_ATTACKS['admiral-buzzkill'];
const NA = BOSS_ATTACKS['supreme-director-null'];

const BOSS_KITS: Record<string, BossKit> = {
  'fun-police-commissioner': {
    baseSpeed: 3.0,
    idealRange: 5.8,
    attacks: {
      [CA.slam]: { name: CA.slam, kind: 'slam', telegraph: 0.88, recover: 0.7, damage: 20, radius: 6.5 },
      [CA.dash]: { name: CA.dash, kind: 'dash', telegraph: 0.72, recover: 0.65, damage: 18, dashSpeed: 15, dashTime: 0.55, hitRadius: 1.9 },
      [CA.barrage]: { name: CA.barrage, kind: 'fan', telegraph: 0.66, recover: 0.55, damage: 9, projectileCount: 5, spread: 0.9, projectileSpeed: 10.5, projectileRadius: 0.24, projectileKind: 'ticket' },
    },
  },
  'forklift-king': {
    baseSpeed: 3.2,
    idealRange: 6.2,
    attacks: {
      [FA.charge]: { name: FA.charge, kind: 'dash', telegraph: 0.78, recover: 0.7, damage: 24, dashSpeed: 18, dashTime: 0.6, hitRadius: 2.2 },
      [FA.barrage]: { name: FA.barrage, kind: 'fan', telegraph: 0.66, recover: 0.55, damage: 11, projectileCount: 3, spread: 0.5, projectileSpeed: 12, projectileRadius: 0.34, projectileKind: 'crate', gravity: 7 },
      [FA.slam]: { name: FA.slam, kind: 'strike', telegraph: 0.55, recover: 0.55, damage: 22, radius: 4.6, strikeDelay: 0.92 },
    },
  },
  'senator-no-fun': {
    baseSpeed: 2.6,
    idealRange: 9.5,
    attacks: {
      [SA.barrage]: { name: SA.barrage, kind: 'fan', telegraph: 0.72, recover: 0.6, damage: 10, projectileCount: 7, spread: 1.15, projectileSpeed: 12.5, projectileRadius: 0.22, projectileKind: 'beam' },
      [SA.shield]: { name: SA.shield, kind: 'shield', telegraph: 0.5, recover: 0.4, damage: 0, shieldAmount: 55 },
      [SA.drones]: { name: SA.drones, kind: 'summon', telegraph: 0.72, recover: 0.5, damage: 0, summon: { archetypeId: 'drone', count: 2, healthOverride: 26, scale: 0.85 } },
    },
  },
  'admiral-buzzkill': {
    baseSpeed: 2.8,
    idealRange: 10.5,
    attacks: {
      [AA.barrage]: { name: AA.barrage, kind: 'fan', telegraph: 0.72, recover: 0.65, damage: 10, projectileCount: 6, spread: 1.4, projectileSpeed: 11, projectileRadius: 0.24, projectileKind: 'shell' },
      [AA.slam]: { name: AA.slam, kind: 'strike', telegraph: 0.66, recover: 0.55, damage: 24, radius: 4.2, strikeDelay: 0.9 },
      [AA.fog]: { name: AA.fog, kind: 'fogwall', telegraph: 0.78, recover: 0.6, damage: 8, projectileCount: 7, spread: 2.05, projectileSpeed: 5.6, projectileRadius: 0.3, projectileKind: 'fog' },
    },
  },
  'supreme-director-null': {
    baseSpeed: 3.0,
    idealRange: 9.5,
    attacks: {
      [NA.orbs]: { name: NA.orbs, kind: 'ring', telegraph: 0.76, recover: 0.7, damage: 11, projectileCount: 10, projectileSpeed: 8.5, projectileRadius: 0.26, projectileKind: 'null-orb' },
      [NA.shockwave]: { name: NA.shockwave, kind: 'strike', telegraph: 0.72, recover: 0.6, damage: 26, radius: 5.0, strikeDelay: 1.0 },
      [NA.clones]: { name: NA.clones, kind: 'summon', telegraph: 0.72, recover: 0.55, damage: 0, summon: { archetypeId: 'drone', count: 2, healthOverride: 40, scale: 0.9 } },
    },
  },
};

const FALLBACK_KIT: BossKit = { baseSpeed: 2.8, idealRange: 8, attacks: {} };

// ---------------------------------------------------------------------------
// Runtime structures
// ---------------------------------------------------------------------------

interface PendingStrike {
  x: number;
  z: number;
  radius: number;
  delay: number;
  timer: number;
  damage: number;
  resolved: boolean;
  ring: number;
}

interface EnemyActor {
  id: string;
  def: EnemyArchetypeDef;
  archetypeId: EnemyArchetypeId;
  name: string;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  health: number;
  maxHealth: number;
  radius: number;
  height: number;
  state: EnemyAiState;
  stateTimer: number;
  spawnDuration: number;
  alive: boolean;
  isBoss: boolean;
  bossId: string | null;
  bossDef: BossDefinition | null;
  /** 0-based phase index. */
  phaseIndex: number;
  baseSpeed: number;
  speed: number;
  damage: number;
  attackDamage: number;
  attackRange: number;
  attackCooldown: number;
  telegraphTime: number;
  cooldown: number;
  telegraph: number;
  telegraphDuration: number;
  telegraphRadius: number;
  attackKind: AttackKind;
  attackLabel: string;
  attackTimer: number;
  attackDuration: number;
  currentSpec: BossAttackSpec | null;
  shotsRemaining: number;
  shotTimer: number;
  shotInterval: number;
  dashVx: number;
  dashVz: number;
  dashSpeed: number;
  dashTime: number;
  hitRadius: number;
  hasDealtDamage: boolean;
  attackCycle: number;
  lungeSpeed: number;
  meleeReach: number;
  slamRadius: number;
  staggerTimer: number;
  slowTimer: number;
  slowFactor: number;
  burnTimer: number;
  burnDps: number;
  burnTick: number;
  poisonTimer: number;
  poisonDps: number;
  poisonTick: number;
  hitFlash: number;
  reaction?: { zone: EnemyHitZone; age: number };
  stumbleTimer: number;
  ringFlash: number;
  guardActive: boolean;
  guardBroken: boolean;
  shieldPoints: number;
  maxShieldPoints: number;
  phaseOffset: number;
  thinkTimer: number;
  strafeDir: number;
  idealRange: number;
  walkPhase: number;
  flightHeight: number;
  shotSpeed: number;
  shotRadius: number;
  shotKind: string;
  ringAngle: number;
  deadTimer: number;
  deadDuration: number;
  visualScale: number;
  matSet: MatSet;
  rig: ModelRig;
  ringGroup: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  fillMesh: THREE.Mesh;
  emissiveHex: number;
  strikes: PendingStrike[];
  summons: string[];
}

interface ProjectileSlot {
  active: boolean;
  id: string;
  ownerId: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  damage: number;
  gravity: number;
  life: number;
  age: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
}

interface RingFxSlot {
  active: boolean;
  mode: 'fill' | 'burst';
  timer: number;
  duration: number;
  radius: number;
  color: number;
  group: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  fillMesh: THREE.Mesh;
}

interface ArenaRuntime {
  center: Vec3;
  radius: number;
  floorY: number;
  spawns: Vec3[];
  explicit: boolean;
}

interface ProjectileLaunch {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  damage: number;
  radius: number;
  kind: string;
  gravity: number;
  colorHex: number;
  ownerId: string;
  life?: number;
}

// ---------------------------------------------------------------------------
// EnemySystem
// ---------------------------------------------------------------------------

const RING_FX_COUNT = 20;

export class EnemySystem {
  readonly group: THREE.Group;

  private readonly scene: THREE.Scene | null;
  private readonly onPlayerDamage: ((amount: number, from: Vec3, sourceId: string) => void) | null;
  private readonly onEvent: ((event: EnemySystemEvent) => void) | null;
  private quality: EnemySystemQuality;
  private shadowsEnabled: boolean;

  private readonly actors = new Map<string, EnemyActor>();
  private arena: ArenaRuntime = {
    center: { x: 0, y: 0, z: 0 },
    radius: 120,
    floorY: 0,
    spawns: [],
    explicit: false,
  };

  private readonly projectileGroup: THREE.Group;
  private readonly ringPoolGroup: THREE.Group;
  private readonly projectiles: ProjectileSlot[] = [];
  private readonly rings: RingFxSlot[] = [];
  private readonly projectilePoolSize: number;
  private projectileCursor = 0;
  private ringCursor = 0;

  private serial = 0;
  private projectileSerial = 0;
  private time = 0;
  private disposed = false;

  // Sanitised player fields for the current update (no per-step allocations).
  private playerX = 0;
  private playerY = 0;
  private playerZ = 0;
  private playerYaw = 0;

  constructor(options: EnemySystemOptions = {}) {
    this.scene = options.scene ?? null;
    this.onPlayerDamage = options.onPlayerDamage ?? null;
    this.onEvent = options.onEvent ?? null;
    const quality: EnemySystemQuality =
      options.quality === 'low' || options.quality === 'medium' || options.quality === 'ultra' ? options.quality : 'high';
    this.quality = quality;
    this.shadowsEnabled = quality === 'high' || quality === 'ultra';
    this.projectilePoolSize = quality === 'low' ? 32 : quality === 'medium' ? 48 : 64;

    this.group = new THREE.Group();
    this.group.name = 'enemy-system';

    this.ringPoolGroup = new THREE.Group();
    this.ringPoolGroup.name = 'enemy-ground-telegraphs';
    this.group.add(this.ringPoolGroup);

    this.projectileGroup = new THREE.Group();
    this.projectileGroup.name = 'enemy-projectiles';
    this.group.add(this.projectileGroup);

    for (let i = 0; i < RING_FX_COUNT; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      ringMat.fog = false;
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      fillMat.fog = false;
      const g = new THREE.Group();
      g.name = `enemy-ring-${i}`;
      const fillMesh = new THREE.Mesh(getGeometry('disc'), fillMat);
      fillMesh.rotation.x = -HALF_PI;
      fillMesh.renderOrder = 2;
      const ringMesh = new THREE.Mesh(getGeometry('ring'), ringMat);
      ringMesh.rotation.x = -HALF_PI;
      ringMesh.position.y = 0.004;
      ringMesh.renderOrder = 3;
      g.add(fillMesh, ringMesh);
      g.visible = false;
      this.ringPoolGroup.add(g);
      this.rings.push({
        active: false,
        mode: 'fill',
        timer: 0,
        duration: 1,
        radius: 1,
        color: 0xffffff,
        group: g,
        ringMat,
        fillMat,
        ringMesh,
        fillMesh,
      });
    }

    for (let i = 0; i < this.projectilePoolSize; i++) {
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 2.4,
        roughness: 0.35,
        metalness: 0.1,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(getGeometry('sphereLo'), material);
      mesh.visible = false;
      mesh.name = `enemy-projectile-${i}`;
      this.projectileGroup.add(mesh);
      this.projectiles.push({
        active: false,
        id: '',
        ownerId: '',
        kind: '',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 0.2,
        damage: 0,
        gravity: 0,
        life: 4,
        age: 0,
        mesh,
        material,
      });
    }

    if (this.scene) this.scene.add(this.group);
  }

  // -------------------------------------------------------------------------
  // Quality (host settings subscription)
  // -------------------------------------------------------------------------

  /** Adjusts shadow casting for living actors; safe to call at any time. */
  setQuality(quality: EnemySystemQuality): void {
    if (this.disposed) return;
    const q: EnemySystemQuality =
      quality === 'low' || quality === 'medium' || quality === 'ultra' ? quality : 'high';
    this.quality = q;
    this.shadowsEnabled = q === 'high' || q === 'ultra';
    for (const actor of this.actors.values()) {
      actor.rig.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (obj === actor.rig.bubble) return;
        mesh.castShadow = this.shadowsEnabled;
      });
    }
  }

  /** Current quality tier. */
  getQuality(): EnemySystemQuality {
    return this.quality;
  }

  // -------------------------------------------------------------------------
  // Arena
  // -------------------------------------------------------------------------

  setArena(arena: ArenaDefinition | null): void {
    if (this.disposed) return;
    if (!arena) {
      this.arena = { center: { x: 0, y: 0, z: 0 }, radius: 120, floorY: 0, spawns: [], explicit: false };
    } else {
      const center = finiteVec(arena.center) ? copyVec(arena.center) : { x: 0, y: 0, z: 0 };
      const radius = clamp(num(arena.radius, 30), 3, 400);
      const floorY = num(arena.floorY, 0);
      const spawns: Vec3[] = [];
      if (Array.isArray(arena.enemySpawns)) {
        for (const s of arena.enemySpawns) {
          if (finiteVec(s)) spawns.push(copyVec(s));
        }
      }
      this.arena = { center, radius, floorY, spawns, explicit: true };
    }
    // Re-home living/dead actors into the new bounds immediately.
    for (const actor of this.actors.values()) {
      this.clampActorToArena(actor);
    }
  }

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------

  spawnEnemy(archetypeId: EnemyArchetypeId, position: Vec3, opts?: SpawnEnemyOptions): EnemySnapshot {
    if (this.disposed) return this.dummySnapshot(archetypeId, position);
    const pos = finiteVec(position) ? position : { x: this.arena.center.x, y: this.arena.floorY, z: this.arena.center.z };
    const bossLookup = opts?.bossId ? getBoss(opts.bossId) : null;
    const wantBoss = archetypeId === 'boss' || opts?.isBoss === true || bossLookup !== null;
    if (wantBoss) {
      const boss = bossLookup ?? BOSS_BY_ID['fun-police-commissioner'] ?? BOSS_DEFINITIONS[0];
      const actor = this.createBossActor(boss, pos.x, pos.z, {
        scale: opts?.scale,
        healthOverride: opts?.healthOverride,
      });
      return this.snapshotOf(actor);
    }
    const def = ENEMY_BY_ID[archetypeId] ?? ENEMY_BY_ID['goon'];
    const actor = this.createRegularActor(def, pos.x, pos.z, {
      scale: opts?.scale,
      healthOverride: opts?.healthOverride,
      spawnDelay: 0,
    });
    return this.snapshotOf(actor);
  }

  spawnWave(wave: WaveDef, arena: ArenaDefinition): string[] {
    const ids: string[] = [];
    if (this.disposed || !wave || !Array.isArray(wave.entries)) return ids;
    this.setArena(arena);
    const spawnPoints = this.arena.spawns.length > 0 ? this.arena.spawns : this.defaultSpawnOffsets();
    const playerSpawn = this.resolvePlayerSpawn(arena);
    let k = 0;
    for (const entry of wave.entries) {
      if (!entry) continue;
      if (entry.archetypeId === 'boss') continue; // bosses are spawned via spawnBoss
      const def = ENEMY_BY_ID[entry.archetypeId] ?? ENEMY_BY_ID['goon'];
      const count = Math.max(0, Math.floor(num(entry.count, 0)));
      const delay = Math.max(0, num(entry.delay, 0));
      for (let i = 0; i < count; i++) {
        if (this.actors.size >= MAX_ACTORS) break;
        const base = spawnPoints[k % spawnPoints.length];
        const ring = Math.floor(k / spawnPoints.length);
        let ox = base.x;
        let oz = base.z;
        if (ring > 0) {
          ox += Math.cos(k * 2.399963) * (0.85 + 0.35 * ring);
          oz += Math.sin(k * 2.399963) * (0.85 + 0.35 * ring);
        }
        let wx = this.arena.center.x + ox;
        let wz = this.arena.center.z + oz;
        // Never drop a wave on top of the player's spawn point.
        const pdx = wx - playerSpawn.x;
        const pdz = wz - playerSpawn.z;
        if (Math.hypot(pdx, pdz) < 4.5) {
          wx = 2 * this.arena.center.x - wx;
          wz = 2 * this.arena.center.z - wz;
          if (Math.hypot(wx - playerSpawn.x, wz - playerSpawn.z) < 4.5) {
            wx = this.arena.center.x;
            wz = this.arena.center.z - Math.min(this.arena.radius * 0.45, 6);
          }
        }
        const actor = this.createRegularActor(def, wx, wz, { scale: 1, spawnDelay: delay });
        ids.push(actor.id);
        k++;
      }
    }
    return ids;
  }

  spawnBoss(bossId: string, arena: ArenaDefinition): EnemySnapshot | null {
    if (this.disposed) return null;
    const boss = getBoss(bossId);
    if (!boss) return null;
    if (arena) this.setArena(arena);
    const dz = -Math.min(8, this.arena.radius * 0.32);
    const actor = this.createBossActor(boss, this.arena.center.x, this.arena.center.z + dz, { scale: 1 });
    return this.snapshotOf(actor);
  }

  clear(): void {
    for (const actor of Array.from(this.actors.values())) {
      this.removeActor(actor);
    }
    this.actors.clear();
    for (const p of this.projectiles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const r of this.rings) this.deactivateRing(r);
    this.projectileCursor = 0;
    this.ringCursor = 0;
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  getSnapshots(): EnemySnapshot[] {
    const out: EnemySnapshot[] = [];
    for (const actor of this.actors.values()) out.push(this.snapshotOf(actor));
    return out;
  }

  getAliveCount(): number {
    let n = 0;
    for (const actor of this.actors.values()) if (actor.alive) n++;
    return n;
  }

  getBossHud(): MissionHudState['boss'] {
    for (const actor of this.actors.values()) {
      if (!actor.alive || !actor.isBoss || !actor.bossDef) continue;
      const boss = actor.bossDef;
      const phase = boss.phases[clamp(actor.phaseIndex, 0, boss.phases.length - 1)];
      return {
        id: boss.id,
        name: boss.name,
        title: boss.title,
        health: actor.health,
        maxHealth: actor.maxHealth,
        phase: actor.phaseIndex + 1,
        phaseName: phase ? phase.name : '',
      };
    }
    return null;
  }

  getProjectiles(): EnemyProjectileSnapshot[] {
    const out: EnemyProjectileSnapshot[] = [];
    for (const p of this.projectiles) {
      if (!p.active) continue;
      out.push({
        id: p.id,
        position: { x: p.x, y: p.y, z: p.z },
        velocity: { x: p.vx, y: p.vy, z: p.vz },
        active: true,
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Damage
  // -------------------------------------------------------------------------

  takeDamage(id: string, amount: number, opts?: EnemyDamageOptions): EnemyDamageResult | null {
    if (this.disposed) return null;
    const actor = this.actors.get(id);
    if (!actor || !actor.alive) return null;
    return this.applyDamage(actor, amount, opts ?? {}, 0, false);
  }

  damageInRadius(center: Vec3, radius: number, amount: number, opts?: RadiusDamageOptions): number {
    if (this.disposed || !finiteVec(center)) return 0;
    const r = Math.max(0, num(radius, 0));
    const base = Math.max(0, num(amount, 0));
    if (r <= 0 || base <= 0) return 0;
    const exclude = opts?.excludeIds;
    // Collect first so shock chains / deaths cannot mutate the target list mid-scan.
    const targets: EnemyActor[] = [];
    for (const actor of this.actors.values()) {
      if (!actor.alive) continue;
      if (exclude && exclude.includes(actor.id)) continue;
      const dx = actor.position.x - center.x;
      const dz = actor.position.z - center.z;
      const dy = actor.position.y + actor.height * 0.5 - center.y;
      // Generous vertical check so ground explosions reach hovering drones.
      if (Math.hypot(dx, dz) <= r + actor.radius && Math.abs(dy) <= r + actor.height + 1.5) {
        targets.push(actor);
      }
    }
    let total = 0;
    for (const actor of targets) {
      if (!actor.alive) continue;
      let dmg = base;
      if (opts?.falloff) {
        const d = Math.hypot(actor.position.x - center.x, actor.position.z - center.z);
        const t = clamp01(d / r);
        dmg = base * (1 - 0.5 * t);
      }
      const res = this.applyDamage(
        actor,
        dmg,
        {
          element: opts?.element ?? 'none',
          crit: opts?.crit ?? false,
          splash: true,
          fromPosition: center,
        },
        0,
        false,
      );
      total += res.damage;
    }
    return total;
  }

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------

  update(dt: number, ctx: EnemyUpdateContext): void {
    if (this.disposed) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.1);
    const rawScale = ctx && typeof ctx.timeScale === 'number' && Number.isFinite(ctx.timeScale) ? ctx.timeScale : 1;
    const scale = clamp(rawScale, 0, 4);
    const stepDt = clampedDt * scale;
    if (stepDt <= 0) return;

    const pp = ctx?.playerPosition;
    this.playerX = num(pp?.x, 0);
    this.playerY = num(pp?.y, 0);
    this.playerZ = num(pp?.z, 0);
    this.playerYaw = num(ctx?.playerYaw, 0);

    const sub = Math.min(8, Math.max(1, Math.ceil(stepDt / 0.05)));
    const h = stepDt / sub;
    for (let i = 0; i < sub; i++) this.step(h);
    this.updateVisuals(stepDt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    for (const p of this.projectiles) {
      p.mesh.removeFromParent();
      p.material.dispose();
    }
    for (const r of this.rings) {
      r.group.removeFromParent();
      r.ringMat.dispose();
      r.fillMat.dispose();
    }
    this.projectiles.length = 0;
    this.rings.length = 0;
    this.ringPoolGroup.removeFromParent();
    this.projectileGroup.removeFromParent();
    this.group.removeFromParent();
    if (this.scene) {
      this.scene.remove(this.group);
    }
    this.disposed = true;
  }

  // -------------------------------------------------------------------------
  // Simulation step
  // -------------------------------------------------------------------------

  private readonly removalScratch: EnemyActor[] = [];

  private step(h: number): void {
    this.time += h;
    const removals = this.removalScratch;
    removals.length = 0;
    for (const actor of this.actors.values()) {
      if (actor.alive) {
        this.tickStatus(actor, h);
        if (actor.alive) {
          switch (actor.state) {
            case 'spawn':
              this.updateSpawn(actor, h);
              break;
            case 'idle':
              this.updateIdle(actor, h);
              break;
            case 'chase':
              this.updateChase(actor, h);
              break;
            case 'telegraph':
              this.updateTelegraph(actor, h);
              break;
            case 'attack':
              this.updateAttack(actor, h);
              break;
            case 'stagger':
              this.updateStagger(actor, h);
              break;
            default:
              break;
          }
          if (actor.alive) this.moveAndClamp(actor, h);
          if (actor.alive && actor.strikes.length > 0) this.tickStrikes(actor, h);
        }
      }
      if (!actor.alive) {
        actor.deadTimer += h;
        if (actor.deadTimer >= actor.deadDuration) removals.push(actor);
      }
    }
    for (const actor of removals) this.removeActor(actor);
    this.updateProjectiles(h);
    this.updateRings(h);
  }

  private tickStatus(actor: EnemyActor, h: number): void {
    if (actor.stumbleTimer > 0) actor.stumbleTimer = Math.max(0, actor.stumbleTimer - h);
    if (actor.reaction) {
      actor.reaction.age += h;
      if (actor.reaction.age >= REACTION_DURATION) actor.reaction = undefined;
    }
    if (actor.hitFlash > 0) actor.hitFlash = Math.max(0, actor.hitFlash - h);
    if (actor.ringFlash > 0) actor.ringFlash = Math.max(0, actor.ringFlash - h);
    if (actor.cooldown > 0) actor.cooldown = Math.max(0, actor.cooldown - h);
    if (actor.slowTimer > 0) {
      actor.slowTimer = Math.max(0, actor.slowTimer - h);
      if (actor.slowTimer <= 0) actor.slowFactor = 1;
    }
    if (actor.burnTimer > 0 && actor.alive) {
      actor.burnTimer = Math.max(0, actor.burnTimer - h);
      actor.burnTick -= h;
      if (actor.burnTick <= 0) {
        actor.burnTick = 0.5;
        const dmg = Math.max(0.5, actor.burnDps * 0.5);
        this.applyDot(actor, dmg, 'fire');
        if (!actor.alive) return;
        if (actor.burnTimer <= 0) {
          actor.burnTimer = 0;
          actor.burnDps = 0;
        }
      }
    }
    if (actor.poisonTimer > 0 && actor.alive) {
      actor.poisonTimer = Math.max(0, actor.poisonTimer - h);
      actor.poisonTick -= h;
      if (actor.poisonTick <= 0) {
        actor.poisonTick = 0.5;
        const dmg = Math.max(0.5, actor.poisonDps * 0.5);
        this.applyDot(actor, dmg, 'toxic');
        if (!actor.alive) return;
        if (actor.poisonTimer <= 0) {
          actor.poisonTimer = 0;
          actor.poisonDps = 0;
        }
      }
    }
  }

  private applyDot(actor: EnemyActor, amount: number, element: ElementId): void {
    if (!actor.alive || !Number.isFinite(amount) || amount <= 0) return;
    actor.health = Math.max(0, actor.health - amount);
    actor.hitFlash = Math.max(actor.hitFlash, 0.1);
    const pos = copyVec(actor.position);
    this.emit({
      type: 'enemy:damaged',
      id: actor.id,
      archetypeId: actor.archetypeId,
      damage: amount,
      health: actor.health,
      maxHealth: actor.maxHealth,
      shieldBlocked: false,
      element,
      crit: false,
      position: pos,
    });
    if (actor.health <= 0) {
      this.killActor(actor);
    } else if (actor.isBoss) {
      this.checkBossPhase(actor);
    }
  }

  private applyDamage(
    actor: EnemyActor,
    amount: number,
    opts: EnemyDamageOptions,
    chainDepth: number,
    isDot: boolean,
  ): EnemyDamageResult {
    const pos = copyVec(actor.position);
    if (!actor.alive) return { damage: 0, killed: false, position: pos, shieldBlocked: false };
    const raw = num(amount, 0);
    if (raw <= 0) return { damage: 0, killed: false, position: pos, shieldBlocked: false };

    const element: ElementId = opts.element ?? 'none';
    let mul = 1;
    let slowFactor = 0;
    let slowTime = 0;
    let stagger = 0;
    switch (element) {
      case 'fire':
        mul = 1.25;
        break;
      case 'ice':
        mul = 1.0;
        slowFactor = 0.45;
        slowTime = 1.8;
        break;
      case 'shock':
        mul = 1.15;
        stagger = 0.45;
        break;
      case 'toxic':
        mul = 1.05;
        break;
      case 'gravity':
        mul = 1.1;
        stagger = 1.1;
        break;
      case 'time':
        mul = 1.0;
        slowFactor = 0.3;
        slowTime = 2.6;
        break;
      case 'quantum':
        mul = actor.isBoss ? 1.5 : 1.2;
        break;
      case 'freedom':
        mul = 1.3;
        stagger = 0.4;
        break;
      default:
        mul = 1;
        break;
    }
    if (opts.crit) mul *= 2;

    const hitZone = !opts.splash && !isDot && isHumanoidEnemy(actor.archetypeId) && opts.hitZone && Object.hasOwn(ZONE_DAMAGE, opts.hitZone)
      ? opts.hitZone : undefined;
    if (hitZone) mul *= ZONE_DAMAGE[hitZone];

    let final = raw * mul;
    let shieldBlocked = false;

    // Shield robot: frontal guard reduces incoming damage by 85%.
    if (
      actor.archetypeId === 'shield_robot' &&
      actor.guardActive &&
      !opts.splash &&
      element !== 'freedom' &&
      opts.fromPosition
    ) {
      const fx = -Math.sin(actor.yaw);
      const fz = -Math.cos(actor.yaw);
      let sx = opts.fromPosition.x - actor.position.x;
      let sz = opts.fromPosition.z - actor.position.z;
      const len = Math.hypot(sx, sz);
      if (len > 1e-4) {
        sx /= len;
        sz /= len;
        const dot = fx * sx + fz * sz;
        if (dot > 0.25) {
          final *= 0.15;
          shieldBlocked = true;
        }
      }
    }

    // Boss energy shields (Podium Shield) absorb damage before health.
    let absorbed = 0;
    if (!isDot && actor.shieldPoints > 0) {
      absorbed = Math.min(actor.shieldPoints, final);
      actor.shieldPoints = Math.max(0, actor.shieldPoints - absorbed);
      if (actor.shieldPoints <= 0) {
        actor.shieldPoints = 0;
        actor.maxShieldPoints = 0;
      }
    }

    const hpDamage = Math.max(0, final - absorbed);
    actor.health = Math.max(0, actor.health - hpDamage);
    actor.hitFlash = Math.max(actor.hitFlash, 0.2);
    const killed = actor.health <= 0;
    if (hitZone && hpDamage > 0) {
      actor.reaction = { zone: hitZone, age: 0 };
      if (actor.flightHeight === 0 && (hitZone === 'leftLeg' || hitZone === 'rightLeg')) {
        actor.stumbleTimer = 0.36;
      }
    }

    this.emit({
      type: 'enemy:damaged',
      ...(hitZone && { hitZone }),
      id: actor.id,
      archetypeId: actor.archetypeId,
      damage: hpDamage,
      health: actor.health,
      maxHealth: actor.maxHealth,
      shieldBlocked,
      element,
      crit: opts.crit === true,
      position: pos,
    });

    // Element status effects only land when damage reaches the target's hull.
    if (!killed && hpDamage > 0) {
      if (element === 'fire') {
        actor.burnTimer = Math.max(actor.burnTimer, 2.4);
        actor.burnDps = Math.max(actor.burnDps, raw * 0.12);
        if (actor.burnTick <= 0) actor.burnTick = 0.5;
      } else if (element === 'toxic') {
        actor.poisonTimer = Math.max(actor.poisonTimer, 3.0);
        actor.poisonDps = Math.max(actor.poisonDps, raw * 0.08);
        if (actor.poisonTick <= 0) actor.poisonTick = 0.5;
      } else if (element === 'ice' || element === 'time') {
        const bossFactor = actor.isBoss ? 0.6 : 1;
        const sf = actor.isBoss ? Math.max(0.65, 1 - (1 - slowFactor) * 0.5) : slowFactor;
        if (actor.slowTimer > 0) {
          actor.slowFactor = Math.min(actor.slowFactor, sf);
          actor.slowTimer = Math.max(actor.slowTimer, slowTime * bossFactor);
        } else {
          actor.slowFactor = sf;
          actor.slowTimer = slowTime * bossFactor;
        }
      } else if (stagger > 0) {
        this.enterStagger(actor, stagger);
      }
    }

    const result: EnemyDamageResult = {
      damage: hpDamage,
      killed,
      position: pos,
      shieldBlocked,
    };
    if (absorbed > 0) result.absorbed = absorbed;

    if (killed) {
      this.killActor(actor, hitZone);
    } else if (actor.isBoss) {
      this.checkBossPhase(actor);
    } else if (actor.guardBroken && actor.state !== 'stagger') {
      actor.guardBroken = false;
      actor.guardActive = true;
    }

    // Shock chains to up to two nearby enemies (50% raw, splash-style, no recursion).
    if (element === 'shock' && chainDepth === 0 && !killed) {
      const chainTargets: EnemyActor[] = [];
      for (const other of this.actors.values()) {
        if (other === actor || !other.alive) continue;
        const dx = other.position.x - actor.position.x;
        const dz = other.position.z - actor.position.z;
        const d = Math.hypot(dx, dz);
        if (d <= 4.5) chainTargets.push(other);
      }
      chainTargets.sort((a, b) => {
        const da = Math.hypot(a.position.x - actor.position.x, a.position.z - actor.position.z);
        const db = Math.hypot(b.position.x - actor.position.x, b.position.z - actor.position.z);
        return da - db || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });
      const limit = Math.min(2, chainTargets.length);
      for (let i = 0; i < limit; i++) {
        const target = chainTargets[i];
        if (!target.alive) continue;
        this.applyDamage(
          target,
          raw * 0.5,
          { element: 'shock', splash: true, fromPosition: pos },
          1,
          false,
        );
      }
    }

    return result;
  }

  private enterStagger(actor: EnemyActor, seconds: number): void {
    if (!actor.alive || actor.state === 'dead') return;
    let dur = Math.max(0.05, seconds);
    if (actor.isBoss) dur *= 0.35;
    else if (actor.def.id === 'heavy_mech') dur *= 0.55;
    actor.staggerTimer = Math.max(actor.staggerTimer, dur);
    if (actor.state === 'stagger') return;
    this.cancelStrikes(actor);
    actor.state = 'stagger';
    actor.stateTimer = 0;
    actor.telegraph = 0;
    actor.attackTimer = 0;
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    if (actor.archetypeId === 'shield_robot') {
      actor.guardBroken = true;
      actor.guardActive = false;
    }
    this.emit({
      type: 'enemy:stagger',
      id: actor.id,
      archetypeId: actor.archetypeId,
      duration: actor.staggerTimer,
      position: copyVec(actor.position),
    });
  }

  private killActor(actor: EnemyActor, hitZone?: EnemyHitZone): void {
    if (!actor.alive) return;
    if (!hitZone) actor.reaction = undefined;
    actor.alive = false;
    actor.health = 0;
    actor.state = 'dead';
    actor.stateTimer = 0;
    actor.deadTimer = 0;
    actor.telegraph = 0;
    actor.velocity.x = 0;
    actor.velocity.y = 0;
    actor.velocity.z = 0;
    actor.guardActive = false;
    actor.shieldPoints = 0;
    actor.maxShieldPoints = 0;
    actor.burnTimer = 0;
    actor.poisonTimer = 0;
    actor.slowTimer = 0;
    actor.strikes.length = 0;
    actor.ringFlash = 0;
    actor.ringGroup.visible = false;

    for (const mat of actor.matSet.all) {
      mat.transparent = true;
      mat.opacity = 1;
      mat.needsUpdate = true;
    }

    const score = actor.isBoss && actor.bossDef ? actor.bossDef.score : actor.def.score;
    const styleReward = actor.isBoss && actor.bossDef ? actor.bossDef.styleReward : actor.def.styleReward;
    const pos = copyVec(actor.position);
    // A stylised pop ring at the point of defeat.
    this.burstRingAt(actor.position.x, this.arena.floorY + 0.05, actor.position.z, Math.max(1.2, actor.radius * 2.2), actor.emissiveHex);

    this.emit({
      type: 'enemy:defeated',
      id: actor.id,
      archetypeId: actor.archetypeId,
      bossId: actor.bossId ?? undefined,
      position: pos,
      score,
      styleReward,
      boss: actor.isBoss,
      color: actor.isBoss && actor.bossDef ? actor.bossDef.colors.emissive : actor.def.colors.emissive,
    });
    if (actor.isBoss && actor.bossId) {
      this.emit({
        type: 'boss:defeated',
        id: actor.id,
        bossId: actor.bossId,
        position: pos,
        score,
        styleReward,
      });
    }
  }

  private checkBossPhase(actor: EnemyActor): void {
    const boss = actor.bossDef;
    if (!boss || !actor.alive) return;
    const kit = BOSS_KITS[boss.id] ?? FALLBACK_KIT;
    while (actor.phaseIndex < boss.phases.length - 1) {
      const next = boss.phases[actor.phaseIndex + 1];
      const ratio = actor.maxHealth > 0 ? actor.health / actor.maxHealth : 0;
      if (ratio > next.healthThreshold + 1e-9) break;
      actor.phaseIndex += 1;
      this.cancelStrikes(actor);
      if (actor.state === 'telegraph' || actor.state === 'attack') {
        actor.state = 'chase';
        actor.stateTimer = 0;
        actor.attackTimer = 0;
        actor.telegraph = 0;
        actor.currentSpec = null;
        actor.velocity.x = 0;
        actor.velocity.z = 0;
      }
      actor.speed = kit.baseSpeed * next.speedMul;
      actor.cooldown = Math.max(actor.cooldown, 0.85 / next.speedMul);
      this.burstRingAt(
        actor.position.x,
        this.arena.floorY + 0.05,
        actor.position.z,
        Math.max(2.2, actor.radius * 2.2),
        actor.emissiveHex,
      );
      this.emit({
        type: 'boss:phaseChange',
        id: actor.id,
        bossId: boss.id,
        phase: actor.phaseIndex + 1,
        phaseIndex: actor.phaseIndex,
        phaseName: next.name,
        health: actor.health,
        maxHealth: actor.maxHealth,
        position: copyVec(actor.position),
      });
    }
  }

  // -------------------------------------------------------------------------
  // State machine
  // -------------------------------------------------------------------------

  private updateSpawn(actor: EnemyActor, h: number): void {
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    actor.stateTimer += h;
    if (actor.stateTimer < 0) return;
    if (actor.stateTimer >= actor.spawnDuration) {
      // Brief readable idle beat (e.g. boss taunt wind-up) before engaging.
      actor.state = 'idle';
      actor.stateTimer = 0;
    }
  }

  private updateIdle(actor: EnemyActor, h: number): void {
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    actor.stateTimer += h;
    if (actor.stateTimer >= 0.3) {
      actor.state = 'chase';
      actor.stateTimer = 0;
    }
  }

  private updateChase(actor: EnemyActor, h: number): void {
    const dx = this.playerX - actor.position.x;
    const dz = this.playerZ - actor.position.z;
    const dist = Math.hypot(dx, dz) || 1e-4;
    const dirX = dx / dist;
    const dirZ = dz / dist;

    actor.thinkTimer -= h;
    if (actor.thinkTimer <= 0) {
      actor.thinkTimer = 2.2 + (actor.phaseOffset % 1.3);
      actor.strafeDir = -actor.strafeDir;
    }

    if (actor.isBoss) {
      this.updateBossChase(actor, dist, dirX, dirZ);
      return;
    }

    const slow = actor.slowTimer > 0 ? actor.slowFactor : 1;
    // A missed step slows pursuit but never cancels an attack or replaces a stronger slow.
    const speed = actor.speed * Math.min(slow, 1 - 0.7 * clamp01(actor.stumbleTimer / 0.24));
    let vx = 0;
    let vz = 0;
    const def = actor.def;

    switch (def.behavior) {
      case 'chase': {
        if (dist > actor.attackRange * 0.82) {
          vx = dirX * speed;
          vz = dirZ * speed;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (dist <= actor.attackRange && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'melee', 'melee', actor.telegraphTime, actor.radius * 1.7 + 0.4, actor.damage);
          return;
        }
        break;
      }
      case 'strafe': {
        // Robot guard patrol: weaving advance, then a heavy two-fisted melee.
        const weave = Math.sin(this.time * 1.9 + actor.phaseOffset) * 0.45 * actor.strafeDir;
        if (dist > actor.attackRange * 0.8) {
          let mx = dirX + -dirZ * weave;
          let mz = dirZ + dirX * weave;
          const ml = Math.hypot(mx, mz) || 1;
          mx /= ml;
          mz /= ml;
          vx = mx * speed;
          vz = mz * speed;
        } else {
          vx = -dirZ * actor.strafeDir * speed * 0.35;
          vz = dirX * actor.strafeDir * speed * 0.35;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (dist <= actor.attackRange && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'melee', 'heavy-melee', actor.telegraphTime, actor.radius * 1.7 + 0.5, actor.damage);
          return;
        }
        break;
      }
      case 'ranged': {
        const ideal = actor.idealRange;
        if (dist > actor.attackRange * 0.92) {
          vx = dirX * speed;
          vz = dirZ * speed;
        } else if (dist > ideal + 1.2) {
          vx = dirX * speed * 0.85;
          vz = dirZ * speed * 0.85;
        } else if (dist < ideal - 2.2) {
          vx = -dirX * speed * 0.85 - dirZ * actor.strafeDir * speed * 0.3;
          vz = -dirZ * speed * 0.85 + dirX * actor.strafeDir * speed * 0.3;
        } else {
          vx = -dirZ * actor.strafeDir * speed * 0.7;
          vz = dirX * actor.strafeDir * speed * 0.7;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (actor.cooldown <= 0 && dist <= actor.attackRange) {
          if (def.id === 'elite_agent') {
            const cycle = actor.attackCycle % 3;
            actor.attackCycle += 1;
            if (cycle === 2) {
              actor.dashVx = dirX;
              actor.dashVz = dirZ;
              actor.dashSpeed = 16;
              actor.dashTime = 0.42;
              actor.hitRadius = 1.35;
              this.beginTelegraph(actor, 'dash', 'agent-dash', actor.telegraphTime, 1.6, actor.damage);
              return;
            }
            this.beginTelegraph(actor, 'burst', 'agent-burst', actor.telegraphTime, actor.radius * 1.7, actor.damage);
            return;
          }
          this.beginTelegraph(actor, 'shoot', 'orb-shot', actor.telegraphTime, actor.radius * 1.7, actor.damage);
          return;
        }
        break;
      }
      case 'hover':
      case 'fly': {
        const ideal = actor.idealRange;
        if (dist > ideal + 1.5) {
          vx = dirX * speed;
          vz = dirZ * speed;
        } else if (dist < ideal - 2.5) {
          vx = -dirX * speed * 0.8;
          vz = -dirZ * speed * 0.8;
        } else {
          vx = -dirZ * actor.strafeDir * speed * 0.8;
          vz = dirX * actor.strafeDir * speed * 0.8;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (actor.cooldown <= 0 && dist <= actor.attackRange) {
          this.beginTelegraph(
            actor,
            'shoot',
            def.id === 'jetpack' ? 'jetpack-shot' : 'drone-shot',
            actor.telegraphTime,
            actor.radius * 1.7,
            actor.damage,
          );
          return;
        }
        break;
      }
      case 'shield': {
        if (dist > actor.attackRange * 0.8) {
          vx = dirX * speed;
          vz = dirZ * speed;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (dist <= actor.attackRange && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'melee', 'shield-bash', actor.telegraphTime, actor.radius * 1.7 + 0.5, actor.damage);
          return;
        }
        break;
      }
      case 'mech': {
        if (dist > actor.slamRadius * 0.8) {
          vx = dirX * speed;
          vz = dirZ * speed;
        }
        actor.yaw = Math.atan2(-dirX, -dirZ);
        if (dist <= actor.slamRadius * 0.95 && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'slam', 'ground-slam', actor.telegraphTime, actor.slamRadius, actor.damage);
          return;
        }
        break;
      }
      case 'rush': {
        const weave = Math.sin(this.time * 3.4 + actor.phaseOffset) * 0.85 * actor.strafeDir;
        let mx = dirX + -dirZ * weave;
        let mz = dirZ + dirX * weave;
        const ml = Math.hypot(mx, mz) || 1;
        mx /= ml;
        mz /= ml;
        vx = mx * speed;
        vz = mz * speed;
        actor.yaw = dist <= actor.attackRange + 0.35 ? Math.atan2(-dirX, -dirZ) : Math.atan2(-mx, -mz);
        if (dist <= actor.attackRange + 0.35 && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'melee', 'rush-shove', actor.telegraphTime, actor.radius * 1.7 + 0.5, actor.damage);
          return;
        }
        break;
      }
      case 'charge': {
        if (dist <= actor.attackRange + 0.25 && actor.cooldown <= 0) {
          this.beginTelegraph(actor, 'melee', 'skate-check', actor.telegraphTime, actor.radius * 1.7 + 0.5, actor.damage);
          return;
        }
        if (actor.cooldown <= 0 && dist >= 2.6 && dist <= 9.5) {
          actor.dashVx = dirX;
          actor.dashVz = dirZ;
          actor.dashSpeed = 13.5;
          actor.dashTime = 0.48;
          actor.hitRadius = 1.3;
          actor.yaw = Math.atan2(-dirX, -dirZ);
          this.beginTelegraph(actor, 'dash', 'blade-charge', actor.telegraphTime, 1.7, actor.damage);
          return;
        }
        const weave = Math.sin(this.time * 3.0 + actor.phaseOffset) * 0.6 * actor.strafeDir;
        let mx = dirX + -dirZ * weave;
        let mz = dirZ + dirX * weave;
        const ml = Math.hypot(mx, mz) || 1;
        mx /= ml;
        mz /= ml;
        vx = mx * speed;
        vz = mz * speed;
        actor.yaw = dist <= actor.attackRange + 1.5 ? Math.atan2(-dirX, -dirZ) : Math.atan2(-mx, -mz);
        break;
      }
      default: {
        vx = dirX * speed;
        vz = dirZ * speed;
        actor.yaw = Math.atan2(-dirX, -dirZ);
        break;
      }
    }

    actor.velocity.x = vx;
    actor.velocity.z = vz;
  }

  private updateBossChase(actor: EnemyActor, dist: number, dirX: number, dirZ: number): void {
    const boss = actor.bossDef;
    if (!boss) return;
    const kit = BOSS_KITS[boss.id] ?? FALLBACK_KIT;
    const slow = actor.slowTimer > 0 ? actor.slowFactor : 1;
    const speed = actor.speed * slow;
    const ideal = kit.idealRange;
    let vx = 0;
    let vz = 0;
    if (dist > ideal) {
      vx = dirX * speed;
      vz = dirZ * speed;
    } else if (dist < ideal * 0.55) {
      vx = -dirX * speed * 0.6;
      vz = -dirZ * speed * 0.6;
    } else {
      vx = -dirZ * actor.strafeDir * speed * 0.5;
      vz = dirX * actor.strafeDir * speed * 0.5;
    }
    actor.velocity.x = vx;
    actor.velocity.z = vz;
    actor.yaw = Math.atan2(-dirX, -dirZ);
    if (actor.cooldown <= 0) {
      const spec = this.chooseBossAttack(actor, dist);
      if (spec) this.startBossTelegraph(actor, spec, dirX, dirZ);
    }
  }

  private chooseBossAttack(actor: EnemyActor, dist: number): BossAttackSpec | null {
    const boss = actor.bossDef;
    if (!boss) return null;
    const kit = BOSS_KITS[boss.id] ?? FALLBACK_KIT;
    const phase = boss.phases[clamp(actor.phaseIndex, 0, boss.phases.length - 1)];
    if (!phase) return null;
    const names = phase.attacks;
    const n = names.length;
    for (let i = 0; i < n; i++) {
      const idx = (actor.attackCycle + i) % n;
      const spec = kit.attacks[names[idx]];
      if (!spec) continue;
      if (spec.kind === 'slam' && dist > (spec.radius ?? 4) * 0.92) continue;
      if (spec.kind === 'dash' && dist < 2.2) continue;
      if (spec.kind === 'summon' && this.countSummons(actor) >= 4) continue;
      if (spec.kind === 'shield' && actor.maxShieldPoints > 0 && actor.shieldPoints > actor.maxShieldPoints * 0.5) continue;
      if (this.actors.size >= MAX_ACTORS && spec.kind === 'summon') continue;
      actor.attackCycle = idx + 1;
      return spec;
    }
    return null;
  }

  private startBossTelegraph(actor: EnemyActor, spec: BossAttackSpec, dirX: number, dirZ: number): void {
    const boss = actor.bossDef;
    if (!boss) return;
    const phase = boss.phases[clamp(actor.phaseIndex, 0, boss.phases.length - 1)];
    const speedMul = phase ? phase.speedMul : 1;
    const tele = Math.max(0.32, spec.telegraph / Math.sqrt(speedMul));
    actor.currentSpec = spec;
    actor.attackDamage = spec.damage * (phase ? phase.damageMul : 1);
    let ringRadius = actor.radius * 1.8;
    if (spec.kind === 'slam') {
      actor.slamRadius = spec.radius ?? 4.5;
      ringRadius = actor.slamRadius;
    } else if (spec.kind === 'dash') {
      actor.dashVx = dirX;
      actor.dashVz = dirZ;
      actor.dashSpeed = spec.dashSpeed ?? 14;
      actor.dashTime = spec.dashTime ?? 0.5;
      actor.hitRadius = spec.hitRadius ?? 1.8;
      actor.yaw = Math.atan2(-dirX, -dirZ);
      ringRadius = actor.hitRadius + 0.7;
    } else if (spec.kind === 'strike') {
      ringRadius = actor.radius * 1.8;
    } else if (spec.kind === 'summon' || spec.kind === 'shield') {
      ringRadius = actor.radius * 2.0;
    } else {
      ringRadius = actor.radius * 1.9;
    }
    this.beginTelegraph(actor, spec.kind, spec.name, tele, ringRadius, actor.attackDamage);
  }

  private beginTelegraph(
    actor: EnemyActor,
    kind: AttackKind,
    label: string,
    duration: number,
    ringRadius: number,
    damage: number,
  ): void {
    actor.state = 'telegraph';
    actor.stateTimer = 0;
    actor.telegraph = 0;
    actor.telegraphDuration = Math.max(0.05, duration);
    actor.telegraphRadius = Math.max(0.4, ringRadius);
    actor.attackKind = kind;
    actor.attackLabel = label;
    actor.attackDamage = Math.max(0, damage);
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    actor.hasDealtDamage = false;
    actor.ringFlash = 0;
    this.emit({
      type: 'enemy:telegraph',
      id: actor.id,
      archetypeId: actor.archetypeId,
      attack: label,
      duration: actor.telegraphDuration,
      position: copyVec(actor.position),
      boss: actor.isBoss,
    });
  }

  private updateTelegraph(actor: EnemyActor, h: number): void {
    const dx = this.playerX - actor.position.x;
    const dz = this.playerZ - actor.position.z;
    const dist = Math.hypot(dx, dz) || 1e-4;
    const dirX = dx / dist;
    const dirZ = dz / dist;

    actor.stateTimer += h;
    const progress = clamp01(actor.stateTimer / actor.telegraphDuration);
    actor.telegraph = progress;

    if (actor.attackKind === 'dash') {
      // Boss dashes track for the first half of the telegraph, then commit.
      if (actor.isBoss && progress <= 0.5) {
        actor.dashVx = dirX;
        actor.dashVz = dirZ;
      }
      actor.yaw = Math.atan2(-actor.dashVx, -actor.dashVz);
    } else {
      actor.yaw = Math.atan2(-dirX, -dirZ);
    }
    actor.velocity.x = 0;
    actor.velocity.z = 0;

    if (actor.stateTimer >= actor.telegraphDuration) {
      actor.telegraph = 1;
      actor.state = 'attack';
      actor.stateTimer = 0;
      actor.attackTimer = 0;
      actor.hasDealtDamage = false;
      this.emit({
        type: 'enemy:attack',
        id: actor.id,
        archetypeId: actor.archetypeId,
        attack: actor.attackLabel,
        position: copyVec(actor.position),
        boss: actor.isBoss,
      });
      this.beginAttack(actor);
    }
  }

  private beginAttack(actor: EnemyActor): void {
    const dx = this.playerX - actor.position.x;
    const dz = this.playerZ - actor.position.z;
    const dist = Math.hypot(dx, dz) || 1e-4;
    const kind = actor.attackKind;

    switch (kind) {
      case 'melee': {
        actor.attackDuration = 0.36;
        const reach = actor.attackRange + actor.meleeReach;
        if (dist <= reach && this.verticalInReach(actor)) {
          this.hitPlayer(actor, actor.attackDamage);
        }
        const fx = -Math.sin(actor.yaw);
        const fz = -Math.cos(actor.yaw);
        actor.velocity.x = fx * actor.lungeSpeed;
        actor.velocity.z = fz * actor.lungeSpeed;
        break;
      }
      case 'shoot': {
        actor.attackDuration = 0.28;
        this.launchAimed(actor, 1, 0, actor.shotSpeed, actor.shotRadius, actor.shotKind, 0);
        break;
      }
      case 'burst': {
        actor.attackDuration = 0.62;
        actor.shotsRemaining = 2;
        actor.shotInterval = 0.11;
        actor.shotTimer = actor.shotInterval;
        this.launchAimed(actor, 1, 0, actor.shotSpeed, actor.shotRadius, actor.shotKind, 0);
        break;
      }
      case 'slam': {
        actor.attackDuration = 0.5;
        actor.ringFlash = 0.32;
        if (dist <= actor.slamRadius + 0.25 && this.verticalInReach(actor)) {
          this.hitPlayer(actor, actor.attackDamage);
        }
        break;
      }
      case 'dash': {
        actor.attackDuration = actor.dashTime + 0.35;
        actor.velocity.x = actor.dashVx * actor.dashSpeed;
        actor.velocity.z = actor.dashVz * actor.dashSpeed;
        actor.ringFlash = 0.3;
        break;
      }
      case 'fan':
      case 'ring':
      case 'fogwall':
      case 'shield':
      case 'summon':
      case 'strike': {
        const spec = actor.currentSpec;
        if (actor.isBoss && spec) this.beginBossSpecialAttack(actor, spec);
        else actor.attackDuration = 0.4;
        break;
      }
      default:
        actor.attackDuration = 0.3;
        break;
    }

    if (actor.isBoss && kind !== 'burst' && kind !== 'shoot' && kind !== 'melee') {
      const boss = actor.bossDef;
      const phase = boss ? boss.phases[clamp(actor.phaseIndex, 0, boss.phases.length - 1)] : null;
      const spec = actor.currentSpec;
      const recover = spec && phase ? Math.max(0.15, spec.recover / phase.speedMul) : 0.5;
      if (kind === 'dash') actor.attackDuration = actor.dashTime + recover;
      else if (kind === 'slam') actor.attackDuration = 0.2 + recover;
      else actor.attackDuration = Math.max(0.2, recover);
    }
  }

  private beginBossSpecialAttack(actor: EnemyActor, spec: BossAttackSpec): void {
    switch (spec.kind) {
      case 'fan': {
        const count = Math.max(1, Math.floor(spec.projectileCount ?? 3));
        this.launchAimed(
          actor,
          count,
          spec.spread ?? 0.8,
          spec.projectileSpeed ?? 10,
          spec.projectileRadius ?? 0.24,
          spec.projectileKind ?? 'orb',
          spec.gravity ?? 0,
        );
        break;
      }
      case 'ring': {
        const count = Math.max(1, Math.floor(spec.projectileCount ?? 8));
        const offset = actor.ringAngle;
        actor.ringAngle = (actor.ringAngle + Math.PI / count) % TAU;
        this.launchRing(
          actor,
          count,
          offset,
          spec.projectileSpeed ?? 8.5,
          spec.projectileRadius ?? 0.26,
          spec.projectileKind ?? 'null-orb',
        );
        break;
      }
      case 'fogwall': {
        this.launchFogWall(actor, spec);
        break;
      }
      case 'shield': {
        const amount = (spec.shieldAmount ?? 50) * (1 + actor.phaseIndex * 0.2);
        actor.maxShieldPoints = amount;
        actor.shieldPoints = amount;
        actor.ringFlash = 0.32;
        break;
      }
      case 'summon': {
        const sum = spec.summon;
        if (sum && this.actors.size < MAX_ACTORS) {
          const aliveSummons = this.countSummons(actor);
          const room = Math.max(0, Math.min(sum.count, MAX_SUMMONS - aliveSummons, MAX_ACTORS - this.actors.size));
          for (let i = 0; i < room; i++) {
            const angle = actor.phaseOffset + (i / Math.max(1, room)) * TAU + actor.walkPhase;
            const r = actor.radius + 1.7 + i * 0.9;
            const sx = actor.position.x + Math.cos(angle) * r;
            const sz = actor.position.z + Math.sin(angle) * r;
            const def = ENEMY_BY_ID[sum.archetypeId] ?? ENEMY_BY_ID['drone'];
            const add = this.createRegularActor(def, sx, sz, {
              scale: sum.scale,
              healthOverride: sum.healthOverride,
              spawnDelay: 0,
            });
            actor.summons.push(add.id);
          }
        }
        actor.ringFlash = 0.32;
        break;
      }
      case 'strike': {
        const radius = Math.max(1, spec.radius ?? 4.2);
        const delay = Math.max(0.45, spec.strikeDelay ?? 0.9);
        const floorY = this.arena.floorY;
        const cx = this.arena.center.x;
        const cz = this.arena.center.z;
        const maxR = Math.max(0.5, this.arena.radius - radius - 0.3);
        let tx = this.playerX;
        let tz = this.playerZ;
        let dx = tx - cx;
        let dz = tz - cz;
        let d = Math.hypot(dx, dz);
        if (d > maxR) {
          const s = maxR / (d || 1);
          tx = cx + dx * s;
          tz = cz + dz * s;
        }
        tx = clamp(tx, cx - maxR, cx + maxR);
        tz = clamp(tz, cz - maxR, cz + maxR);
        d = Math.hypot(tx - cx, tz - cz);
        if (d > maxR) {
          tx = cx + ((tx - cx) / (d || 1)) * maxR;
          tz = cz + ((tz - cz) / (d || 1)) * maxR;
        }
        const ring = this.acquireRing(tx, floorY + 0.05, tz, radius, delay, actor.emissiveHex);
        actor.strikes.push({
          x: tx,
          z: tz,
          radius,
          delay,
          timer: 0,
          damage: actor.attackDamage,
          resolved: false,
          ring,
        });
        break;
      }
      default:
        break;
    }
  }

  private updateAttack(actor: EnemyActor, h: number): void {
    actor.stateTimer += h;
    actor.attackTimer += h;
    const px = this.playerX;
    const pz = this.playerZ;

    switch (actor.attackKind) {
      case 'dash': {
        if (actor.attackTimer <= actor.dashTime) {
          actor.velocity.x = actor.dashVx * actor.dashSpeed;
          actor.velocity.z = actor.dashVz * actor.dashSpeed;
          if (!actor.hasDealtDamage) {
            const d = Math.hypot(px - actor.position.x, pz - actor.position.z);
            if (d <= actor.hitRadius + 0.15 && this.verticalInReach(actor)) {
              actor.hasDealtDamage = true;
              this.hitPlayer(actor, actor.attackDamage);
              actor.velocity.x *= 0.25;
              actor.velocity.z *= 0.25;
            }
          }
        } else {
          actor.velocity.x = 0;
          actor.velocity.z = 0;
        }
        break;
      }
      case 'burst': {
        actor.velocity.x = 0;
        actor.velocity.z = 0;
        actor.shotTimer -= h;
        if (actor.shotsRemaining > 0 && actor.shotTimer <= 0) {
          this.launchAimed(actor, 1, 0, actor.shotSpeed, actor.shotRadius, actor.shotKind, 0);
          actor.shotsRemaining -= 1;
          actor.shotTimer += actor.shotInterval;
        }
        break;
      }
      case 'melee': {
        if (actor.attackTimer >= 0.16) {
          actor.velocity.x = 0;
          actor.velocity.z = 0;
        }
        break;
      }
      default: {
        actor.velocity.x = 0;
        actor.velocity.z = 0;
        break;
      }
    }

    if (actor.attackTimer >= actor.attackDuration) {
      this.finishAttack(actor);
    }
  }

  private finishAttack(actor: EnemyActor): void {
    actor.state = 'chase';
    actor.stateTimer = 0;
    actor.attackTimer = 0;
    actor.telegraph = 0;
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    if (actor.isBoss) {
      const boss = actor.bossDef;
      const phase = boss ? boss.phases[clamp(actor.phaseIndex, 0, boss.phases.length - 1)] : null;
      actor.cooldown = Math.max(0.35, 1.05 / (phase ? phase.speedMul : 1));
      actor.currentSpec = null;
    } else {
      actor.cooldown = Math.max(0.15, actor.attackCooldown);
    }
  }

  private updateStagger(actor: EnemyActor, h: number): void {
    actor.velocity.x = 0;
    actor.velocity.z = 0;
    actor.staggerTimer = Math.max(0, actor.staggerTimer - h);
    actor.stateTimer += h;
    if (actor.staggerTimer <= 0) {
      actor.staggerTimer = 0;
      actor.state = 'chase';
      actor.stateTimer = 0;
      actor.cooldown = Math.max(actor.cooldown, 0.25);
      if (actor.archetypeId === 'shield_robot') {
        actor.guardBroken = false;
        actor.guardActive = true;
      }
    }
  }

  private moveAndClamp(actor: EnemyActor, h: number): void {
    if (!Number.isFinite(actor.velocity.x)) actor.velocity.x = 0;
    if (!Number.isFinite(actor.velocity.z)) actor.velocity.z = 0;
    actor.position.x += actor.velocity.x * h;
    actor.position.z += actor.velocity.z * h;
    const clamped = this.clampActorToArena(actor);
    if (clamped && actor.state === 'chase') {
      actor.strafeDir = -actor.strafeDir;
    }
  }

  /** Clamps actor inside the arena circle and pins its height. Returns true if clamped. */
  private clampActorToArena(actor: EnemyActor): boolean {
    const c = this.arena.center;
    const maxR = Math.max(0.3, this.arena.radius - actor.radius - 0.1);
    const dx = actor.position.x - c.x;
    const dz = actor.position.z - c.z;
    const d = Math.hypot(dx, dz);
    let clamped = false;
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) {
      actor.position.x = c.x;
      actor.position.z = c.z;
      clamped = true;
    } else if (d > maxR) {
      const s = maxR / d;
      actor.position.x = c.x + dx * s;
      actor.position.z = c.z + dz * s;
      clamped = true;
    }
    actor.position.y = this.arena.floorY + (actor.flightHeight > 0 ? actor.flightHeight : 0);
    return clamped;
  }

  private tickStrikes(actor: EnemyActor, h: number): void {
    for (let i = actor.strikes.length - 1; i >= 0; i--) {
      const s = actor.strikes[i];
      if (s.resolved) {
        actor.strikes.splice(i, 1);
        continue;
      }
      s.timer += h;
      if (s.timer >= s.delay) {
        s.resolved = true;
        if (actor.alive) {
          const d = Math.hypot(this.playerX - s.x, this.playerZ - s.z);
          const dy = Math.abs(this.playerY - (this.arena.floorY + 1.0));
          if (d <= s.radius + 0.1 && dy <= 3.0) {
            this.hitPlayer(actor, s.damage, s.x, this.arena.floorY + 0.5, s.z);
          }
        }
        actor.strikes.splice(i, 1);
      }
    }
  }

  private cancelStrikes(actor: EnemyActor): void {
    for (const s of actor.strikes) {
      this.burstRing(s.ring);
    }
    actor.strikes.length = 0;
  }

  private verticalInReach(actor: EnemyActor): boolean {
    const dy = Math.abs(this.playerY - actor.position.y);
    const limit = actor.flightHeight > 0 ? actor.flightHeight + 2.8 : actor.height * 0.5 + 2.4;
    return dy <= limit;
  }

  // -------------------------------------------------------------------------
  // Player hit + projectiles
  // -------------------------------------------------------------------------

  private hitPlayer(actor: EnemyActor, amount: number, fromX?: number, fromY?: number, fromZ?: number): void {
    const dmg = Math.max(0, num(amount, 0));
    if (dmg <= 0 || !this.onPlayerDamage) return;
    const fx = fromX ?? actor.position.x;
    const fy = fromY ?? actor.position.y + actor.height * 0.5;
    const fz = fromZ ?? actor.position.z;
    this.onPlayerDamage(dmg, { x: fx, y: fy, z: fz }, actor.id);
  }

  private muzzlePosition(actor: EnemyActor): { x: number; y: number; z: number } {
    const fx = -Math.sin(actor.yaw);
    const fz = -Math.cos(actor.yaw);
    const off = actor.radius + 0.35;
    let y: number;
    if (actor.flightHeight > 0) y = actor.position.y - 0.15;
    else if (actor.isBoss) y = actor.position.y + actor.height * 0.62;
    else y = actor.position.y + actor.height * 0.58;
    return { x: actor.position.x + fx * off, y, z: actor.position.z + fz * off };
  }

  private launchAimed(
    actor: EnemyActor,
    count: number,
    spread: number,
    speed: number,
    radius: number,
    kind: string,
    gravity: number,
  ): void {
    const origin = this.muzzlePosition(actor);
    const tx = this.playerX;
    const ty = this.playerY + 0.92;
    const tz = this.playerZ;
    let dx = tx - origin.x;
    let dy = ty - origin.y;
    let dz = tz - origin.z;
    const d3 = Math.hypot(dx, dy, dz) || 1e-4;
    dx /= d3;
    dy /= d3;
    dz /= d3;
    const baseAng = Math.atan2(dx, dz);
    const horiz = Math.hypot(dx, dz);
    const horizDist = Math.hypot(tx - origin.x, tz - origin.z) || 1e-4;
    const spd = Math.max(1, speed);
    const n = Math.max(1, count);
    for (let i = 0; i < n; i++) {
      const off = n > 1 ? (i / (n - 1) - 0.5) * spread : 0;
      const a = baseAng + off;
      const hx = Math.sin(a);
      const hz = Math.cos(a);
      let vx: number;
      let vy: number;
      let vz: number;
      if (gravity > 0) {
        const t = Math.max(0.15, horizDist / spd);
        vx = hx * spd;
        vz = hz * spd;
        vy = (ty - origin.y) / t + 0.5 * gravity * t;
      } else {
        vx = hx * spd * horiz;
        vz = hz * spd * horiz;
        vy = dy * spd;
      }
      this.spawnProjectile({
        x: origin.x,
        y: origin.y,
        z: origin.z,
        vx,
        vy,
        vz,
        speed: spd,
        damage: Math.max(0, actor.attackDamage),
        radius,
        kind,
        gravity,
        colorHex: actor.emissiveHex,
        ownerId: actor.id,
      });
    }
  }

  private launchRing(
    actor: EnemyActor,
    count: number,
    offset: number,
    speed: number,
    radius: number,
    kind: string,
  ): void {
    const origin = this.muzzlePosition(actor);
    // Null-orb rings travel at torso height so grounded skaters can dodge through the gaps.
    origin.y = this.arena.floorY + 1.05;
    const n = Math.max(1, count);
    const spd = Math.max(1, speed);
    for (let i = 0; i < n; i++) {
      const a = offset + (i / n) * TAU;
      const hx = Math.sin(a);
      const hz = Math.cos(a);
      this.spawnProjectile({
        x: origin.x + hx * (actor.radius * 0.5),
        y: origin.y,
        z: origin.z + hz * (actor.radius * 0.5),
        vx: hx * spd,
        vy: 0,
        vz: hz * spd,
        speed: spd,
        damage: Math.max(0, actor.attackDamage),
        radius,
        kind,
        gravity: 0,
        colorHex: actor.emissiveHex,
        ownerId: actor.id,
        life: 4.5,
      });
    }
  }

  private launchFogWall(actor: EnemyActor, spec: BossAttackSpec): void {
    const dx = this.playerX - actor.position.x;
    const dz = this.playerZ - actor.position.z;
    const d = Math.hypot(dx, dz) || 1e-4;
    const hx = dx / d;
    const hz = dz / d;
    const px = -hz;
    const pz = hx;
    const count = Math.max(1, Math.floor(spec.projectileCount ?? 5));
    const width = spec.spread ?? 2;
    const spd = Math.max(1, spec.projectileSpeed ?? 5.6);
    const radius = spec.projectileRadius ?? 0.3;
    const start = actor.radius + 0.9;
    const y = this.arena.floorY + 1.05;
    for (let i = 0; i < count; i++) {
      const off = count > 1 ? (i / (count - 1) - 0.5) * width : 0;
      this.spawnProjectile({
        x: actor.position.x + hx * start + px * off,
        y,
        z: actor.position.z + hz * start + pz * off,
        vx: hx * spd,
        vy: 0,
        vz: hz * spd,
        speed: spd,
        damage: Math.max(0, actor.attackDamage),
        radius,
        kind: spec.projectileKind ?? 'fog',
        gravity: 0,
        colorHex: actor.emissiveHex,
        ownerId: actor.id,
        life: 4.5,
      });
    }
  }

  private spawnProjectile(launch: ProjectileLaunch): void {
    const pool = this.projectiles;
    if (pool.length === 0) return;
    let slot: ProjectileSlot | null = null;
    for (let i = 0; i < pool.length; i++) {
      const idx = (this.projectileCursor + i) % pool.length;
      if (!pool[idx].active) {
        slot = pool[idx];
        this.projectileCursor = (idx + 1) % pool.length;
        break;
      }
    }
    if (!slot) {
      slot = pool[this.projectileCursor % pool.length];
      this.projectileCursor = (this.projectileCursor + 1) % pool.length;
    }
    const id = `proj-${++this.projectileSerial}`;
    slot.active = true;
    slot.id = id;
    slot.ownerId = launch.ownerId;
    slot.kind = launch.kind;
    slot.x = launch.x;
    slot.y = launch.y;
    slot.z = launch.z;
    slot.vx = num(launch.vx, 0);
    slot.vy = num(launch.vy, 0);
    slot.vz = num(launch.vz, 0);
    slot.radius = Math.max(0.08, num(launch.radius, 0.22));
    slot.damage = Math.max(0, num(launch.damage, 0));
    slot.gravity = num(launch.gravity, 0);
    slot.life = Math.max(0.2, num(launch.life, 5));
    slot.age = 0;
    slot.material.color.setHex(launch.colorHex);
    slot.material.emissive.setHex(launch.colorHex);
    slot.mesh.position.set(slot.x, slot.y, slot.z);
    slot.mesh.scale.setScalar(slot.radius * 2.4);
    slot.mesh.rotation.set(0, 0, 0);
    slot.mesh.visible = true;
    this.emit({
      type: 'enemy:projectile',
      id,
      ownerId: launch.ownerId,
      kind: launch.kind,
      status: 'spawn',
      position: { x: slot.x, y: slot.y, z: slot.z },
    });
  }

  private updateProjectiles(h: number): void {
    const tx = this.playerX;
    const ty = this.playerY + 0.92;
    const tz = this.playerZ;
    const floorLimit = this.arena.floorY + 0.1;
    const c = this.arena.center;
    const maxDist = this.arena.radius + 6;
    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.age += h;
      if (p.gravity !== 0) p.vy -= p.gravity * h;
      p.x += p.vx * h;
      p.y += p.vy * h;
      p.z += p.vz * h;

      const dx = p.x - tx;
      const dy = p.y - ty;
      const dz = p.z - tz;
      let hit = false;
      let expire = false;
      if (dx * dx + dy * dy + dz * dz <= PROJECTILE_HIT_RADIUS * PROJECTILE_HIT_RADIUS) {
        hit = true;
        expire = true;
      } else if (p.age >= p.life) {
        expire = true;
      } else if (p.y <= floorLimit) {
        expire = true;
      } else {
        const bx = p.x - c.x;
        const bz = p.z - c.z;
        if (bx * bx + bz * bz > maxDist * maxDist) expire = true;
      }

      if (hit) {
        const from: Vec3 = { x: p.x, y: p.y, z: p.z };
        if (this.onPlayerDamage && p.damage > 0) this.onPlayerDamage(p.damage, from, p.ownerId);
        this.emit({
          type: 'enemy:projectile',
          id: p.id,
          ownerId: p.ownerId,
          kind: p.kind,
          status: 'hit',
          position: from,
        });
      } else if (expire) {
        this.emit({
          type: 'enemy:projectile',
          id: p.id,
          ownerId: p.ownerId,
          kind: p.kind,
          status: 'expire',
          position: { x: p.x, y: p.y, z: p.z },
        });
      }

      if (expire) {
        p.active = false;
        p.mesh.visible = false;
      } else {
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.y += h * 6;
        p.mesh.rotation.x += h * 4;
        const s = p.radius * (2.4 + 0.25 * Math.sin(p.age * 18));
        p.mesh.scale.setScalar(s);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Ground ring FX pool
  // -------------------------------------------------------------------------

  private acquireRing(x: number, y: number, z: number, radius: number, duration: number, colorHex: number): number {
    const slots = this.rings;
    if (slots.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < slots.length; i++) {
      const probe = (this.ringCursor + i) % slots.length;
      if (!slots[probe].active) {
        idx = probe;
        break;
      }
    }
    if (idx < 0) idx = this.ringCursor % slots.length;
    this.ringCursor = (idx + 1) % slots.length;
    const slot = slots[idx];
    slot.active = true;
    slot.mode = 'fill';
    slot.timer = 0;
    slot.duration = Math.max(0.1, num(duration, 1));
    slot.radius = Math.max(0.2, num(radius, 1));
    slot.color = colorHex;
    slot.ringMat.color.setHex(colorHex);
    slot.fillMat.color.setHex(colorHex);
    slot.ringMat.opacity = 0.35;
    slot.fillMat.opacity = 0;
    slot.group.position.set(x, y, z);
    slot.group.visible = true;
    slot.ringMesh.scale.set(slot.radius, slot.radius, 1);
    slot.fillMesh.scale.set(slot.radius * 0.12, slot.radius * 0.12, 1);
    return idx;
  }

  private burstRingAt(x: number, y: number, z: number, radius: number, colorHex: number): void {
    const idx = this.acquireRing(x, y, z, radius, 0.1, colorHex);
    if (idx >= 0) {
      const slot = this.rings[idx];
      slot.mode = 'burst';
      slot.timer = 0;
    }
  }

  private burstRing(idx: number): void {
    if (idx < 0 || idx >= this.rings.length) return;
    const slot = this.rings[idx];
    if (!slot.active) return;
    slot.mode = 'burst';
    slot.timer = 0;
  }

  private deactivateRing(slot: RingFxSlot): void {
    slot.active = false;
    slot.group.visible = false;
    slot.ringMat.opacity = 0;
    slot.fillMat.opacity = 0;
  }

  private updateRings(h: number): void {
    for (const slot of this.rings) {
      if (!slot.active) continue;
      slot.timer += h;
      if (slot.mode === 'fill') {
        const p = clamp01(slot.timer / slot.duration);
        const fr = slot.radius * (0.12 + 0.88 * p);
        slot.fillMesh.scale.set(fr, fr, 1);
        slot.fillMat.opacity = 0.08 + 0.26 * p;
        slot.ringMat.opacity = 0.5 + 0.3 * (0.5 + 0.5 * Math.sin(slot.timer * 16));
        if (slot.timer >= slot.duration) {
          slot.mode = 'burst';
          slot.timer = 0;
        }
      } else {
        const p = clamp01(slot.timer / STRIKE_RING_BURST);
        const rr = slot.radius * (1 + 0.3 * p);
        slot.ringMesh.scale.set(rr, rr, 1);
        slot.fillMesh.scale.set(rr, rr, 1);
        slot.ringMat.opacity = 0.9 * (1 - p);
        slot.fillMat.opacity = 0.3 * (1 - p);
        if (slot.timer >= STRIKE_RING_BURST) {
          this.deactivateRing(slot);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Actor construction
  // -------------------------------------------------------------------------

  private baseActorVisual(
    selectedRig: ModelRig,
    matSet: MatSet,
    isBoss: boolean,
    radius: number,
    height: number,
    emissiveHex: number,
  ): {
    ringGroup: THREE.Group;
    ringMat: THREE.MeshBasicMaterial;
    fillMat: THREE.MeshBasicMaterial;
    ringMesh: THREE.Mesh;
    fillMesh: THREE.Mesh;
  } {
    selectedRig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = this.shadowsEnabled;
        mesh.receiveShadow = false;
      }
    });

    if (isBoss) {
      const bubbleMat = new THREE.MeshBasicMaterial({
        color: emissiveHex,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      bubbleMat.fog = false;
      const bubble = new THREE.Mesh(getGeometry('sphere'), bubbleMat);
      bubble.name = 'boss-shield-bubble';
      bubble.position.set(0, height * 0.5, 0);
      bubble.scale.set(radius * 2.5, height * 1.12, radius * 2.5);
      bubble.visible = false;
      bubble.renderOrder = 4;
      selectedRig.body.add(bubble);
      selectedRig.bubble = bubble;
      selectedRig.bubbleMat = bubbleMat;
    }

    const ringMat = new THREE.MeshBasicMaterial({
      color: emissiveHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    ringMat.fog = false;
    const fillMat = new THREE.MeshBasicMaterial({
      color: emissiveHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    fillMat.fog = false;
    const ringGroup = new THREE.Group();
    ringGroup.name = 'actor-telegraph-ring';
    const fillMesh = new THREE.Mesh(getGeometry('disc'), fillMat);
    fillMesh.rotation.x = -HALF_PI;
    fillMesh.renderOrder = 2;
    const ringMesh = new THREE.Mesh(getGeometry('ring'), ringMat);
    ringMesh.rotation.x = -HALF_PI;
    ringMesh.position.y = 0.004;
    ringMesh.renderOrder = 3;
    ringGroup.add(fillMesh, ringMesh);
    ringGroup.visible = false;
    this.group.add(ringGroup);
    return { ringGroup, ringMat, fillMat, ringMesh, fillMesh };
  }

  private createRegularActor(
    def: EnemyArchetypeDef,
    x: number,
    z: number,
    opts: { scale?: number; healthOverride?: number; spawnDelay?: number },
  ): EnemyActor {
    const serial = ++this.serial;
    const scale = clamp(num(opts.scale, 1), 0.3, 3);
    const radius = def.radius * scale;
    const height = def.height * scale;
    const maxHealth = Math.max(1, num(opts.healthOverride, def.health));
    const matSet = createMatSet(def.colors);
    const rig = isHumanoidEnemy(def.id) ? buildStreetRig(def, matSet, serial) : buildEnemyRig(def.silhouette, matSet);
    const emissiveHex = hexToNumber(def.colors.emissive);
    const ring = this.baseActorVisual(rig, matSet, false, radius, height, emissiveHex);
    this.group.add(rig.root);

    let idealRange = 0;
    let flightHeight = 0;
    let lungeSpeed = 0;
    let meleeReach = 0.35;
    let slamRadius = 0;
    let shotSpeed = 10;
    let shotRadius = 0.22;
    let shotKind = 'orb';
    switch (def.id) {
      case 'goon':
        lungeSpeed = 4.5;
        meleeReach = 0.3;
        break;
      case 'enforcer':
        idealRange = 9.5;
        shotSpeed = 10.5;
        shotRadius = 0.24;
        shotKind = 'citation';
        break;
      case 'robot_guard':
        lungeSpeed = 3.2;
        meleeReach = 0.35;
        break;
      case 'drone':
        idealRange = 7;
        flightHeight = 3.0;
        shotSpeed = 9.5;
        shotRadius = 0.22;
        shotKind = 'drone-orb';
        break;
      case 'shield_robot':
        lungeSpeed = 5.0;
        meleeReach = 0.55;
        break;
      case 'heavy_mech':
        slamRadius = 4.4;
        meleeReach = 0;
        break;
      case 'rival_skater':
        lungeSpeed = 9.0;
        meleeReach = 0.45;
        break;
      case 'jetpack':
        idealRange = 6.5;
        flightHeight = 4.2;
        shotSpeed = 10.5;
        shotRadius = 0.22;
        shotKind = 'memo';
        break;
      case 'rollerblade':
        lungeSpeed = 7.0;
        meleeReach = 0.45;
        break;
      case 'elite_agent':
        idealRange = 9.0;
        shotSpeed = 12;
        shotRadius = 0.2;
        shotKind = 'agent-orb';
        break;
      default:
        break;
    }

    const spawnDelay = Math.max(0, num(opts.spawnDelay, 0));
    const actor: EnemyActor = {
      id: `enemy-${serial}`,
      def,
      archetypeId: def.id,
      name: def.name,
      position: {
        x,
        y: this.arena.floorY + flightHeight,
        z,
      },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      health: maxHealth,
      maxHealth,
      radius,
      height,
      state: 'spawn',
      stateTimer: -spawnDelay,
      spawnDuration: 0.5,
      alive: true,
      isBoss: false,
      bossId: null,
      bossDef: null,
      phaseIndex: 0,
      baseSpeed: def.speed,
      speed: def.speed,
      damage: def.damage,
      attackDamage: def.damage,
      attackRange: def.attackRange,
      attackCooldown: def.attackCooldown,
      telegraphTime: def.telegraphTime,
      cooldown: 0.45 + ((serial * 0.23) % 0.75),
      telegraph: 0,
      telegraphDuration: 1,
      telegraphRadius: Math.max(0.6, radius * 1.7),
      attackKind: 'melee',
      attackLabel: 'melee',
      attackTimer: 0,
      attackDuration: 0.35,
      currentSpec: null,
      shotsRemaining: 0,
      shotTimer: 0,
      shotInterval: 0.11,
      dashVx: 0,
      dashVz: 0,
      dashSpeed: 0,
      dashTime: 0,
      hitRadius: 0,
      hasDealtDamage: false,
      attackCycle: 0,
      lungeSpeed,
      meleeReach,
      slamRadius,
      staggerTimer: 0,
      slowTimer: 0,
      slowFactor: 1,
      burnTimer: 0,
      burnDps: 0,
      burnTick: 0,
      poisonTimer: 0,
      poisonDps: 0,
      poisonTick: 0,
      hitFlash: 0,
      stumbleTimer: 0,
      ringFlash: 0,
      guardActive: def.id === 'shield_robot',
      guardBroken: false,
      shieldPoints: 0,
      maxShieldPoints: 0,
      phaseOffset: (serial * 2.399963229728653) % TAU,
      thinkTimer: 2.2 + ((serial * 0.37) % 1.3),
      strafeDir: serial % 2 === 0 ? 1 : -1,
      idealRange,
      walkPhase: 0,
      flightHeight,
      shotSpeed,
      shotRadius,
      shotKind,
      ringAngle: 0,
      deadTimer: 0,
      deadDuration: DEATH_DURATION,
      visualScale: scale,
      matSet,
      rig,
      ringGroup: ring.ringGroup,
      ringMat: ring.ringMat,
      fillMat: ring.fillMat,
      ringMesh: ring.ringMesh,
      fillMesh: ring.fillMesh,
      emissiveHex,
      strikes: [],
      summons: [],
    };

    // Face the arena centre at spawn (so shield robots present their guard sensibly).
    const cdx = this.arena.center.x - actor.position.x;
    const cdz = this.arena.center.z - actor.position.z;
    actor.yaw = Math.atan2(-cdx, -cdz);
    this.clampActorToArena(actor);
    // Clamp may have altered x/z; keep the yaw pointing inward/outward deterministically.
    this.actors.set(actor.id, actor);

    this.emit({
      type: 'enemy:spawned',
      id: actor.id,
      archetypeId: actor.archetypeId,
      position: copyVec(actor.position),
      boss: false,
    });
    return actor;
  }

  private createBossActor(
    boss: BossDefinition,
    x: number,
    z: number,
    opts: { scale?: number; healthOverride?: number },
  ): EnemyActor {
    const serial = ++this.serial;
    const kit = BOSS_KITS[boss.id] ?? FALLBACK_KIT;
    const scale = clamp(num(opts?.scale, 1), 0.5, 2);
    const radius = boss.radius * scale;
    const height = boss.height * scale;
    const maxHealth = Math.max(1, num(opts?.healthOverride, boss.health));
    const matSet = createMatSet(boss.colors);
    const rig = buildBossRig(boss.model, matSet);
    const emissiveHex = hexToNumber(boss.colors.emissive);
    const ring = this.baseActorVisual(rig, matSet, true, radius, height, emissiveHex);
    this.group.add(rig.root);

    const def: EnemyArchetypeDef = {
      id: 'boss',
      name: boss.name,
      title: boss.title,
      behavior: 'boss',
      health: boss.health,
      speed: kit.baseSpeed,
      radius: boss.radius,
      height: boss.height,
      damage: 0,
      attackRange: kit.idealRange,
      attackCooldown: 1.1,
      telegraphTime: 0.8,
      score: boss.score,
      styleReward: boss.styleReward,
      colors: boss.colors,
      silhouette: 'boss',
      description: boss.description,
    };

    const actor: EnemyActor = {
      id: `enemy-${serial}`,
      def,
      archetypeId: 'boss',
      name: boss.name,
      position: {
        x,
        y: this.arena.floorY,
        z,
      },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      health: maxHealth,
      maxHealth,
      radius,
      height,
      state: 'spawn',
      stateTimer: 0,
      spawnDuration: 1.1,
      alive: true,
      isBoss: true,
      bossId: boss.id,
      bossDef: boss,
      phaseIndex: 0,
      baseSpeed: kit.baseSpeed,
      speed: kit.baseSpeed * (boss.phases[0]?.speedMul ?? 1),
      damage: 0,
      attackDamage: 0,
      attackRange: kit.idealRange,
      attackCooldown: 1.1,
      telegraphTime: 0.8,
      cooldown: 1.0,
      telegraph: 0,
      telegraphDuration: 1,
      telegraphRadius: Math.max(1.4, radius * 1.8),
      attackKind: 'slam',
      attackLabel: '',
      attackTimer: 0,
      attackDuration: 0.5,
      currentSpec: null,
      shotsRemaining: 0,
      shotTimer: 0,
      shotInterval: 0.12,
      dashVx: 0,
      dashVz: 0,
      dashSpeed: 0,
      dashTime: 0,
      hitRadius: 0,
      hasDealtDamage: false,
      attackCycle: 0,
      lungeSpeed: 0,
      meleeReach: 0,
      slamRadius: 0,
      staggerTimer: 0,
      slowTimer: 0,
      slowFactor: 1,
      burnTimer: 0,
      burnDps: 0,
      burnTick: 0,
      poisonTimer: 0,
      poisonDps: 0,
      poisonTick: 0,
      hitFlash: 0,
      stumbleTimer: 0,
      ringFlash: 0,
      guardActive: false,
      guardBroken: false,
      shieldPoints: 0,
      maxShieldPoints: 0,
      phaseOffset: (serial * 2.399963229728653) % TAU,
      thinkTimer: 2.6,
      strafeDir: serial % 2 === 0 ? 1 : -1,
      idealRange: kit.idealRange,
      walkPhase: 0,
      flightHeight: 0,
      shotSpeed: 10,
      shotRadius: 0.24,
      shotKind: 'orb',
      ringAngle: 0,
      deadTimer: 0,
      deadDuration: BOSS_DEATH_DURATION,
      visualScale: scale,
      matSet,
      rig,
      ringGroup: ring.ringGroup,
      ringMat: ring.ringMat,
      fillMat: ring.fillMat,
      ringMesh: ring.ringMesh,
      fillMesh: ring.fillMesh,
      emissiveHex,
      strikes: [],
      summons: [],
    };

    actor.yaw = 0;
    this.clampActorToArena(actor);
    this.actors.set(actor.id, actor);
    this.emit({
      type: 'enemy:spawned',
      id: actor.id,
      archetypeId: 'boss',
      position: copyVec(actor.position),
      boss: true,
      bossId: boss.id,
    });
    return actor;
  }

  private removeActor(actor: EnemyActor): void {
    this.actors.delete(actor.id);
    actor.rig.root.removeFromParent();
    actor.rig.person?.root.traverse(o => {
      if (o instanceof THREE.Mesh && o.material === actor.rig.person?.material) o.geometry.dispose();
    });
    actor.ringGroup.removeFromParent();
    for (const mat of actor.matSet.all) mat.dispose();
    actor.ringMat.dispose();
    actor.fillMat.dispose();
    if (actor.rig.bubbleMat) actor.rig.bubbleMat.dispose();
    actor.strikes.length = 0;
    actor.summons.length = 0;
  }

  private countSummons(actor: EnemyActor): number {
    let n = 0;
    for (let i = actor.summons.length - 1; i >= 0; i--) {
      const add = this.actors.get(actor.summons[i]);
      if (add && add.alive) n++;
      else actor.summons.splice(i, 1);
    }
    return n;
  }

  private snapshotOf(actor: EnemyActor): EnemySnapshot {
    const snap: EnemySnapshot = {
      id: actor.id,
      archetypeId: actor.archetypeId,
      name: actor.name,
      position: { x: actor.position.x, y: actor.position.y, z: actor.position.z },
      velocity: { x: actor.velocity.x, y: 0, z: actor.velocity.z },
      yaw: actor.yaw,
      health: actor.health,
      maxHealth: actor.maxHealth,
      state: actor.state,
      isBoss: actor.isBoss,
      telegraph: actor.telegraph,
      alive: actor.alive,
    };
    if (actor.isBoss && actor.bossId) {
      snap.bossId = actor.bossId;
      snap.bossPhase = actor.phaseIndex + 1;
    }
    const person = actor.rig.person;
    if (person) snap.build = {
      width: person.root.scale.x * actor.visualScale,
      height: person.root.scale.y * actor.visualScale,
      hipY: (person.root.position.y + person.hips.position.y * person.root.scale.y) * actor.visualScale,
    };
    if (actor.archetypeId === 'shield_robot') {
      snap.shield = actor.guardActive ? 1 : 0;
    } else if (actor.isBoss && actor.shieldPoints > 0) {
      snap.shield = actor.shieldPoints;
    }
    return snap;
  }

  private dummySnapshot(archetypeId: EnemyArchetypeId, position: Vec3): EnemySnapshot {
    const def = ENEMY_BY_ID[archetypeId] ?? ENEMY_BY_ID['goon'];
    const pos = finiteVec(position) ? copyVec(position) : { x: 0, y: 0, z: 0 };
    return {
      id: 'disposed',
      archetypeId: def.id,
      name: def.name,
      position: pos,
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      health: 0,
      maxHealth: def.health,
      state: 'dead',
      isBoss: false,
      telegraph: 0,
      alive: false,
    };
  }

  private defaultSpawnOffsets(): Vec3[] {
    const r = Math.max(3, this.arena.radius * 0.55);
    const out: Vec3[] = [];
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      out.push({ x: Math.cos(a) * r, y: 0, z: Math.sin(a) * r });
    }
    return out;
  }

  private resolvePlayerSpawn(arena: ArenaDefinition): Vec3 {
    const c = this.arena.center;
    const p = arena?.playerSpawn;
    if (!finiteVec(p)) return { x: c.x, y: this.arena.floorY, z: c.z + this.arena.radius * 0.35 };
    const relX = c.x + p.x;
    const relZ = c.z + p.z;
    if (Math.hypot(relX - c.x, relZ - c.z) <= this.arena.radius * 1.15) {
      return { x: relX, y: this.arena.floorY, z: relZ };
    }
    return { x: p.x, y: this.arena.floorY, z: p.z };
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  private emit(event: EnemySystemEvent): void {
    if (this.onEvent) this.onEvent(event);
  }

  // -------------------------------------------------------------------------
  // Visual animation
  // -------------------------------------------------------------------------

  /** Layer a fast impact and a slower catch over this frame's fresh locomotion pose. */
  private poseImpact(actor: EnemyActor, age: number): void {
    const { upper, arms, legs, body } = actor.rig;
    if (!upper) return;
    const { head, torso } = upper;
    head.rotation.set(0, 0, 0);
    torso.rotation.set(0, 0, 0);
    if (!actor.reaction) return;

    const { zone } = actor.reaction;
    const side = zone === 'leftArm' || zone === 'leftLeg' ? -1 : 1;
    const index = side < 0 ? 0 : 1;
    const t = clamp01(age / REACTION_DURATION);
    const kick = Math.sin(HALF_PI * clamp01(t * 7)) * (1 - t) ** 2 * 1.35;
    const catchup = Math.sin(t * Math.PI) * (1 - t);
    switch (zone) {
      case 'head':
        head.rotation.set(0.62 * kick - 0.38 * catchup, 0.34 * kick, -0.16 * kick);
        torso.rotation.x = 0.26 * catchup;
        break;
      case 'torso':
        torso.rotation.set(0.42 * kick - 0.32 * catchup, -0.2 * kick, 0);
        head.rotation.x = -0.32 * kick;
        arms[0].rotation.z -= 0.42 * catchup;
        arms[1].rotation.z += 0.42 * catchup;
        break;
      case 'leftArm':
      case 'rightArm':
        arms[index].rotation.z += side * (1.08 * kick + 0.26 * catchup);
        arms[index].rotation.x -= 0.76 * kick;
        torso.rotation.y = -side * 0.38 * kick;
        torso.rotation.z = side * 0.18 * catchup;
        break;
      case 'leftLeg':
      case 'rightLeg':
        legs[index].rotation.x += 1.12 * kick - 0.56 * catchup;
        legs[index].rotation.z += side * 0.38 * kick;
        // Compress the stance around the feet and throw out the opposite arm.
        body.scale.y -= 0.18 * catchup;
        torso.rotation.set(-0.46 * catchup, 0, -side * 0.28 * kick);
        arms[1 - index].rotation.z -= side * 1.3 * catchup;
        break;
    }
  }

  private poseDefeat(actor: EnemyActor, p: number): void {
    const { root, body, arms, legs } = actor.rig;
    const zone = actor.reaction!.zone;
    const side = zone === 'leftArm' || zone === 'leftLeg' ? -1 : 1;
    const forward = zone === 'leftLeg' || zone === 'rightLeg';
    const fall = clamp01(p / 0.62);
    const arc = Math.sin(Math.PI * fall);
    const landing = Math.sin(Math.PI * clamp01((p - 0.62) / 0.22));
    const scale = actor.visualScale * Math.max(0.001, 1 - clamp01((p - 0.7) / 0.3) ** 2);
    // Tip from the feet, bounce once, then fade. Airborne actors drop into the same landing.
    const lift = (0.23 * fall + 0.34 * arc + 0.09 * landing) * scale;
    root.position.set(actor.position.x, actor.position.y - actor.flightHeight * fall ** 2 + lift, actor.position.z);
    root.rotation.set(0, actor.yaw + side * fall * 0.56, 0);
    root.scale.setScalar(scale);
    body.position.set(0, 0, 0);
    body.scale.setScalar(1);
    body.rotation.set((forward ? -1 : 1) * (HALF_PI * fall ** 1.5 - 0.11 * landing), 0, -side * arc * 0.26);
    for (let i = 0; i < 2; i++) {
      const dir = i === 0 ? -1 : 1;
      arms[i].rotation.set(dir * arc * 0.52, 0, dir * (0.68 * fall + 0.93 * arc));
      legs[i].rotation.set(-dir * arc * 0.38, 0, dir * 0.24 * fall);
    }
    this.poseImpact(actor, actor.deadTimer);
  }

  private updateVisuals(h: number): void {
    const t = this.time;
    for (const actor of this.actors.values()) {
      const rig = actor.rig;
      const root = rig.root;
      const body = rig.body;
      const ringGroup = actor.ringGroup;
      const showTele = actor.alive && actor.state === 'telegraph';
      const showFlash = actor.alive && actor.ringFlash > 0;

      if (showTele || showFlash) {
        ringGroup.visible = true;
        ringGroup.position.set(actor.position.x, this.arena.floorY + 0.045, actor.position.z);
        const rr = Math.max(0.4, actor.telegraphRadius);
        if (showTele) {
          const p = actor.telegraph;
          actor.ringMesh.scale.set(rr, rr, 1);
          actor.ringMat.opacity = 0.4 + 0.45 * p;
          const fr = rr * Math.max(0.06, p);
          actor.fillMesh.scale.set(fr, fr, 1);
          actor.fillMat.opacity = 0.16 + 0.24 * p;
        } else {
          const p = 1 - clamp01(actor.ringFlash / 0.32);
          const fr = rr * (1 + 0.32 * p);
          actor.ringMesh.scale.set(fr, fr, 1);
          actor.ringMat.opacity = 0.85 * (1 - p);
          actor.fillMesh.scale.set(fr, fr, 1);
          actor.fillMat.opacity = 0.28 * (1 - p);
        }
      } else {
        ringGroup.visible = false;
      }

      if (rig.bubble && rig.bubbleMat) {
        const show = actor.alive && actor.shieldPoints > 0;
        rig.bubble.visible = show;
        if (show) rig.bubbleMat.opacity = 0.13 + 0.05 * Math.sin(t * 8 + actor.phaseOffset);
      }

      if (!actor.alive) {
        // Stylised defeat: pop, spin, shrink, spark, fade.
        const p = clamp01(actor.deadTimer / Math.max(0.05, actor.deadDuration));
        root.visible = p < 0.999;
        if (actor.reaction) {
          this.poseDefeat(actor, p);
        } else {
          const hop = Math.sin(Math.min(1, p * 1.5) * Math.PI) * (actor.isBoss ? 1.1 : 0.65);
          root.position.set(actor.position.x, actor.position.y + hop, actor.position.z);
          root.rotation.set(0, actor.yaw + p * TAU * (actor.isBoss ? 2 : 3), Math.sin(p * Math.PI) * 0.45);
          const pop = 1 + 0.25 * Math.sin(Math.min(1, p * 2.2) * Math.PI);
          const shrink = Math.max(0.001, 1 - Math.pow(p, 1.7));
          root.scale.setScalar(actor.visualScale * pop * shrink);
          body.position.set(0, 0, 0);
          body.rotation.set(p * 0.6, p * TAU, 0);
          body.scale.setScalar(1);
        }
        const opacity = 1 - clamp01((p - 0.55) / 0.45);
        for (const mat of actor.matSet.all) mat.opacity = opacity;
        const gi = GLOW_BASE * (2.2 + 2 * Math.sin(p * 26 + actor.phaseOffset));
        for (const mat of actor.matSet.glows) mat.emissiveIntensity = gi;
        if (rig.bubble) rig.bubble.visible = false;
        if (rig.shield) rig.shield.visible = true;
        continue;
      }

      root.visible = true;
      root.position.set(actor.position.x, actor.position.y, actor.position.z);
      root.rotation.set(0, actor.yaw, 0);
      let rootScale = actor.visualScale;
      if (actor.state === 'spawn') {
        if (actor.stateTimer < 0) {
          root.visible = false;
          ringGroup.visible = false;
          continue;
        }
        const sp = clamp01(actor.stateTimer / Math.max(0.05, actor.spawnDuration));
        const ease = 1 - Math.pow(1 - sp, 3);
        rootScale = actor.visualScale * (0.2 + 0.8 * ease) * (1 + 0.1 * Math.sin(sp * Math.PI));
        root.position.y = actor.position.y + (1 - ease) * 0.35;
      }
      root.scale.setScalar(rootScale);
      if (actor.state === 'stagger') {
        root.rotation.z = Math.sin(t * 26 + actor.phaseOffset) * 0.06;
      }

      const speed = Math.hypot(actor.velocity.x, actor.velocity.z);
      const moveAmt = actor.state === 'chase' && speed > 0.15 ? clamp01(speed / Math.max(1, actor.speed)) : 0;
      actor.walkPhase += h * (3 + speed * 2.0);
      const swing = Math.sin(actor.walkPhase) * moveAmt;
      const tele = actor.state === 'telegraph' ? actor.telegraph : 0;
      const atkP =
        actor.state === 'attack' ? clamp01(actor.attackTimer / Math.max(0.08, Math.min(actor.attackDuration, 0.7))) : 0;

      const hover = actor.flightHeight > 0 ? Math.sin(t * 2.3 + actor.phaseOffset) * 0.16 : 0;
      const bob = moveAmt * Math.abs(Math.sin(actor.walkPhase)) * 0.05;
      let bodyY = hover + bob;
      let bodyRX = 0;
      let bodyRZ = 0;
      if (actor.state === 'telegraph') {
        bodyY += -0.04 - 0.06 * tele;
        bodyRX = Math.sin(t * 46 + actor.phaseOffset) * 0.025 * tele;
        bodyRZ = Math.cos(t * 39 + actor.phaseOffset) * 0.025 * tele;
      } else if (actor.state === 'attack') {
        if (actor.attackKind === 'dash') {
          bodyRX = 0.22;
          bodyY += 0.06;
        } else if (actor.attackKind === 'slam') {
          bodyY += Math.sin(Math.min(1, atkP * 2.5) * Math.PI) * 0.18;
        } else {
          bodyRX = -0.14 * Math.sin(atkP * Math.PI);
        }
      } else if (actor.state === 'stagger') {
        bodyRX = -0.16;
        bodyRZ = Math.sin(t * 24 + actor.phaseOffset) * 0.2;
      } else if (actor.flightHeight > 0) {
        bodyRX += clamp(speed * 0.035, 0, 0.3);
        bodyRZ += Math.sin(actor.walkPhase * 0.5) * 0.06;
      }
      body.position.set(0, bodyY, 0);
      body.rotation.set(bodyRX, 0, bodyRZ);
      if (actor.isBoss) {
        const ph = actor.phaseIndex;
        body.scale.setScalar(1 + 0.03 * ph + 0.02 * ph * Math.sin(t * 7 + actor.phaseOffset));
      } else {
        body.scale.setScalar(1);
      }

      // Legs.
      for (let i = 0; i < rig.legs.length; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        let angle = swing * dir * 0.68;
        if (actor.state === 'telegraph') angle += -0.22 * tele;
        else if (actor.state === 'attack' && actor.attackKind === 'slam') {
          angle += 0.25 * Math.sin(Math.min(1, atkP * 2.4) * Math.PI);
        }
        rig.legs[i].rotation.set(actor.flightHeight > 0 ? 0 : angle, 0, 0);
      }

      // Arms.
      for (let i = 0; i < rig.arms.length; i++) {
        const dir = i % 2 === 0 ? -1 : 1;
        let angle = -swing * dir * 0.5 + Math.sin(t * 1.8 + actor.phaseOffset + i) * 0.05;
        if (actor.state === 'telegraph') {
          if (actor.attackKind === 'slam') angle += -1.35 * tele;
          else if (actor.attackKind === 'shield') angle += -0.9 * tele;
          else angle += -0.75 * tele;
        } else if (actor.state === 'attack') {
          if (actor.attackKind === 'melee') angle += -1.9 * Math.sin(Math.min(1, atkP * 1.6) * Math.PI);
          else if (actor.attackKind === 'slam') angle += 0.85 * Math.sin(Math.min(1, atkP * 2.2) * Math.PI);
          else if (actor.attackKind === 'dash') angle += -1.15;
          else angle += -1.25 * Math.sin(Math.min(1, atkP * 2) * Math.PI);
        } else if (actor.state === 'stagger') {
          angle += 0.75;
        }
        rig.arms[i].rotation.set(actor.flightHeight > 0 ? 0 : angle, 0, 0);
      }
      if (rig.person) {
        for (const limb of rig.person.limbs) {
          const riding = actor.archetypeId === 'rival_skater';
          const bend = riding ? 0.32 : actor.flightHeight ? 0.56 : 0.08 + Math.max(0, -limb.leg.rotation.x) * 0.95;
          limb.shin.rotation.x = -bend;
          limb.leg.rotation.x = riding ? 0.16 : limb.leg.rotation.x + bend * 0.45;
          limb.arm.rotation.x += 0.16 - limb.leg.rotation.x * 1.1;
          limb.arm.rotation.z = -limb.sign * 0.12;
        }
      }
      if (rig.upper) this.poseImpact(actor, actor.reaction?.age ?? 0);

      // Spinners (rotors / wheels).
      for (const sp of rig.spinners) {
        if (sp.axis === 'y') {
          sp.obj.rotation.y += h * sp.speed;
        } else {
          sp.obj.rotation.x -= (Math.max(speed, 0.0001) * h * 0.6) / Math.max(0.05, sp.speed) * 0.08;
        }
      }

      // Jetpack flames.
      for (let i = 0; i < rig.flames.length; i++) {
        const fl = rig.flames[i];
        const pulse = 0.8 + 0.3 * Math.sin(t * 28 + actor.phaseOffset + i * 1.7);
        fl.scale.set(0.2 * (0.9 + 0.12 * pulse), 0.4 * pulse, 0.2 * (0.9 + 0.12 * pulse));
      }

      // Shield robot guard slab.
      if (rig.shield && actor.archetypeId === 'shield_robot') {
        const broken = !actor.guardActive;
        rig.shield.position.set(0.05, broken ? 0.78 : 1.16 + Math.sin(t * 2 + actor.phaseOffset) * 0.02, broken ? -0.36 : -0.62);
        rig.shield.rotation.x = broken ? 1.05 + Math.sin(t * 9 + actor.phaseOffset) * 0.06 : 0;
      }

      // Forklift forks.
      if (rig.fork) {
        const lift =
          actor.state === 'attack' && actor.attackKind === 'dash'
            ? 0.28
            : actor.state === 'telegraph' && actor.attackKind === 'dash'
              ? 0.18 * tele
              : 0;
        rig.fork.position.y = lift;
      }

      // Emissive glow: telegraph build-up, enrage pulse, hit flash.
      let boost = 1;
      if (tele > 0) boost += 1.5 * tele + 0.35 * Math.sin(t * (18 + 16 * tele) + actor.phaseOffset) * tele;
      if (actor.state === 'attack') boost += 1.25 * (1 - atkP);
      if (actor.state === 'stagger') boost += 0.45 + 0.3 * Math.sin(t * 22 + actor.phaseOffset);
      boost += actor.hitFlash * 5;
      if (actor.isBoss) boost += 0.35 + actor.phaseIndex * (0.75 + 0.3 * Math.sin(t * 7.5 + actor.phaseOffset));
      const gi = GLOW_BASE * Math.max(0.25, boost);
      for (const mat of actor.matSet.glows) mat.emissiveIntensity = gi;
    }
  }
}
