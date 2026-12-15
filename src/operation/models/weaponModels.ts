/**
 * GRIPTAPE — OPERATION KICKFLIP procedural weapon models + live appearance engine.
 *
 * Every WeaponSilhouette in the contract (and therefore every one of the 36
 * catalog weapons) gets its own hand-tuned, geometry-distinct procedural model
 * built from cached Three.js primitives. Models are cheap enough for the
 * workbench preview, first-person viewmodel and enemy hands (~10-28 meshes,
 * 6 shared region materials) and support live paint/finish/pattern/wear/module
 * updates that are idempotent and leak-free.
 *
 * Conventions:
 *  - Group origin sits at the grip / centre of mass, barrel points toward -Z.
 *  - `group.scale` is set to `userData.baseScale` at build time (relative to
 *    the catalog's `model.length`). All internal coordinates are in "design
 *    units" before that uniform scale.
 *  - `userData.muzzle` is a local-space THREE.Vector3 (pre-scale, pre-recoil).
 *  - `userData.length` is the effective (scaled) length in metres-ish units.
 *  - Appearance textures are procedural DataTextures (<= 64x64) so the module
 *    runs headless in Node without `document` or WebGL.
 */
import * as THREE from 'three';
import {
  RARITY_TIERS,
  type PaintFinish,
  type PaintPattern,
  type WeaponAppearance,
  type WeaponDefinition,
  type WeaponFamilyId,
  type WeaponModelSpec,
  type WeaponSilhouette,
} from '../../contracts/operation';
import { WEAPON_BY_ID, WEAPON_DEFINITIONS, getWeapon } from '../catalog/weapons';

// ---------------------------------------------------------------------------
// Shared small utilities
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

type Region = 'primary' | 'secondary' | 'accent' | 'emissive' | 'dark' | 'steel';

const REGION_NAMES: readonly Region[] = ['primary', 'secondary', 'accent', 'emissive', 'dark', 'steel'];

type BuilderDef = Pick<WeaponDefinition, 'id' | 'name' | 'family' | 'rarity'> & { model: WeaponModelSpec };

type SilhouetteRecipe = (b: ModelBuilder, c: BuildCtx) => void;

interface BuildCtx {
  def: BuilderDef;
  L: number;
  variant: number;
  tier: number;
  hash: number;
}

interface ChargeAnim {
  obj: THREE.Object3D;
  basePos: THREE.Vector3;
  baseScale: THREE.Vector3;
  baseRotZ: number;
  axis: 'x' | 'y' | 'z';
  lift: number;
  scale: number;
  spin: number;
}

interface ClockHandAnim {
  obj: THREE.Object3D;
  baseRotX: number;
  speed: number;
}

interface RotOpts {
  rx?: number;
  ry?: number;
  rz?: number;
  parent?: THREE.Object3D;
}

interface ChargeOpts {
  lift?: number;
  scale?: number;
  spin?: number;
  axis?: 'x' | 'y' | 'z';
}

interface GripOpts {
  x?: number;
  y?: number;
  z?: number;
  len?: number;
  tilt?: number;
  width?: number;
  depth?: number;
  region?: Region;
}

interface ModuleRecord {
  id: string;
  sig: string;
  group: THREE.Group;
}

type ModuleKind = 'charm' | 'decal' | 'holo' | 'lighting' | 'housing';

const MODULE_KINDS: readonly ModuleKind[] = ['charm', 'decal', 'holo', 'lighting', 'housing'];

const FINISHES: readonly PaintFinish[] = ['matte', 'metallic', 'pearlescent', 'chrome', 'carbon', 'neon'];
const PATTERNS: readonly PaintPattern[] = [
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

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\)|hsla?\([\d.,\s%deg]+\)|[a-z]{3,20})$/i;

/** Accept only simple, safe CSS colour strings; fall back otherwise. */
function safeColorString(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  if (!v || v.length > 45) return fallback;
  if (!COLOR_RE.test(v)) return fallback;
  try {
    // Verify the colour actually parses to a finite RGB triple.
    const c = new THREE.Color(v);
    if (!Number.isFinite(c.r + c.g + c.b)) return fallback;
    return v;
  } catch {
    return fallback;
  }
}

function rarityTierIndex(rarity: string | undefined): number {
  const idx = RARITY_TIERS.indexOf(rarity as (typeof RARITY_TIERS)[number]);
  return idx < 0 ? 0 : idx;
}

// ---------------------------------------------------------------------------
// Weapon lookup + defaults
// ---------------------------------------------------------------------------

function lookupWeapon(id: string): BuilderDef | undefined {
  if (typeof id === 'string' && id.length > 0) {
    const raw = WEAPON_BY_ID as unknown;
    if (raw && typeof raw === 'object') {
      const asMap = raw as { get?: (key: string) => unknown };
      if (typeof asMap.get === 'function') {
        const hit = asMap.get(id) as BuilderDef | undefined;
        if (hit) return hit;
      }
      if (Object.prototype.hasOwnProperty.call(raw, id)) {
        const hit = (raw as Record<string, BuilderDef>)[id];
        if (hit) return hit;
      }
    }
    try {
      const viaGetter = getWeapon(id) as BuilderDef | undefined;
      if (viaGetter) return viaGetter;
    } catch {
      /* ignore catalog lookup errors */
    }
    try {
      const found = (WEAPON_DEFINITIONS as readonly BuilderDef[]).find((w) => w && w.id === id);
      if (found) return found;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

function fallbackDef(id: string): BuilderDef {
  const h = hashString(id || 'unknown');
  const palette = [
    ['#b22234', '#f4ebd0', '#1f3a93', '#ffd166'],
    ['#2b6cb0', '#e2e8f0', '#f6ad55', '#7fe7ff'],
    ['#3d4a3a', '#c9b28b', '#ff8c42', '#b6ff6b'],
  ][h % 3];
  return {
    id: id || 'unknown-weapon',
    name: id || 'Unknown Weapon',
    family: 'sidearms' as WeaponFamilyId,
    rarity: 'common',
    model: {
      silhouette: 'pistol',
      primary: palette[0],
      secondary: palette[1],
      accent: palette[2],
      emissive: palette[3],
      length: 0.4,
      width: 0.1,
      height: 0.2,
      flags: [],
    },
  };
}

function resolveWeapon(id: string): BuilderDef {
  return lookupWeapon(id) ?? fallbackDef(id);
}

function baseAppearanceFromDef(def: BuilderDef): WeaponAppearance {
  const m = def.model;
  return {
    primary: safeColorString(m?.primary, '#5b6b7c'),
    secondary: safeColorString(m?.secondary, '#2e3742'),
    accent: safeColorString(m?.accent, '#ffb347'),
    emissive: safeColorString(m?.emissive, '#7fe7ff'),
    finish: 'matte',
    pattern: 'none',
    wear: 0,
    reactive: false,
    charmId: null,
    decalId: null,
    holoId: null,
    lightingId: null,
    housingId: null,
  };
}

function normalizeStringId(value: unknown, fallback: string | null): string | null {
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  if (value === null) return null;
  return fallback;
}

function normalizeAppearance(base: WeaponAppearance, partial?: Partial<WeaponAppearance> | null): WeaponAppearance {
  const p = partial && typeof partial === 'object' ? partial : {};
  const finish = FINISHES.includes(p.finish as PaintFinish) ? (p.finish as PaintFinish) : base.finish;
  const pattern = PATTERNS.includes(p.pattern as PaintPattern) ? (p.pattern as PaintPattern) : base.pattern;
  return {
    primary: safeColorString(p.primary, base.primary),
    secondary: safeColorString(p.secondary, base.secondary),
    accent: safeColorString(p.accent, base.accent),
    emissive: safeColorString(p.emissive, base.emissive),
    finish,
    pattern,
    wear: clamp01(finiteOr(p.wear, base.wear)),
    reactive: typeof p.reactive === 'boolean' ? p.reactive : base.reactive,
    charmId: normalizeStringId(p.charmId, base.charmId),
    decalId: normalizeStringId(p.decalId, base.decalId),
    holoId: normalizeStringId(p.holoId, base.holoId),
    lightingId: normalizeStringId(p.lightingId, base.lightingId),
    housingId: normalizeStringId(p.housingId, base.housingId),
  };
}

// ---------------------------------------------------------------------------
// ModelBuilder — cached primitives + 6 region materials
// ---------------------------------------------------------------------------

class ModelBuilder {
  readonly root: THREE.Group;
  readonly kick: THREE.Group;
  readonly regions: Record<Region, THREE.MeshStandardMaterial>;
  readonly paintMaterials: Record<'primary' | 'secondary' | 'accent', THREE.MeshPhysicalMaterial>;
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly charge: ChargeAnim[] = [];
  readonly spinObjects: THREE.Object3D[] = [];
  readonly clockHands: ClockHandAnim[] = [];
  readonly L: number;
  readonly def: BuilderDef;
  readonly muzzle = new THREE.Vector3(0, 0, -0.5);
  muzzleSet = false;
  meshCount = 0;

  private readonly cache = new Map<string, THREE.BufferGeometry>();
  private parent: THREE.Object3D;

  constructor(def: BuilderDef, L: number) {
    this.def = def;
    this.L = L;
    this.root = new THREE.Group();
    this.root.name = `weapon:${def.id}`;
    this.kick = new THREE.Group();
    this.kick.name = 'weapon:kick';
    this.root.add(this.kick);
    this.parent = this.kick;

    const spec = def.model ?? fallbackDef(def.id).model;
    const phys = (color: string, roughness: number, metalness: number, name: string): THREE.MeshPhysicalMaterial =>
      new THREE.MeshPhysicalMaterial({
        color: safeColorString(color, '#7a8490'),
        roughness,
        metalness,
        clearcoat: 0,
        clearcoatRoughness: 0.2,
        envMapIntensity: 0.6,
        name,
      });

    this.paintMaterials = {
      primary: phys(spec.primary, 0.55, 0.25, 'paint-primary'),
      secondary: phys(spec.secondary, 0.55, 0.25, 'paint-secondary'),
      accent: phys(spec.accent, 0.45, 0.35, 'paint-accent'),
    };
    const emissiveColor = safeColorString(spec.emissive, '#ffe28a');
    this.regions = {
      primary: this.paintMaterials.primary,
      secondary: this.paintMaterials.secondary,
      accent: this.paintMaterials.accent,
      emissive: new THREE.MeshStandardMaterial({
        color: emissiveColor,
        emissive: emissiveColor,
        emissiveIntensity: 1.5,
        roughness: 0.35,
        metalness: 0.15,
        name: 'paint-emissive',
      }),
      dark: new THREE.MeshStandardMaterial({
        color: '#1b1c20',
        roughness: 0.78,
        metalness: 0.25,
        name: 'paint-dark',
      }),
      steel: new THREE.MeshStandardMaterial({
        color: '#9aa3ad',
        roughness: 0.32,
        metalness: 0.85,
        name: 'paint-steel',
      }),
    };
  }

  // --- geometry cache -------------------------------------------------------

  private cached<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    let g = this.cache.get(key);
    if (!g) {
      g = make();
      g.name = key;
      this.cache.set(key, g);
      this.geometries.push(g);
    }
    return g as T;
  }

  private finish(
    mesh: THREE.Mesh,
    region: Region,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    parent?: THREE.Object3D,
  ): THREE.Mesh {
    mesh.material = this.regions[region];
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.name = `part-${this.meshCount}-${mesh.geometry.name.split('|')[0]}-${region}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    (parent ?? this.parent).add(mesh);
    this.meshCount++;
    return mesh;
  }

  group(name: string, x = 0, y = 0, z = 0, parent?: THREE.Object3D): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    (parent ?? this.parent).add(g);
    return g;
  }

  /** Temporarily parent subsequent parts into a sub-group (always restore with setParent(kick)). */
  setParent(parent: THREE.Object3D): void {
    this.parent = parent;
  }

  // --- primitives -----------------------------------------------------------

  box(w: number, h: number, d: number, x: number, y: number, z: number, region: Region, opts: RotOpts = {}): THREE.Mesh {
    const key = `box|${round4(w)}|${round4(h)}|${round4(d)}`;
    const g = this.cached(key, () => new THREE.BoxGeometry(w, h, d));
    return this.finish(new THREE.Mesh(g), region, x, y, z, opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, opts.parent);
  }

  /** Cylinder along Z. `rRear` is the +Z end radius, `rFront` the -Z (muzzle side) end radius. */
  cylZ(
    rRear: number,
    rFront: number,
    len: number,
    x: number,
    y: number,
    z: number,
    region: Region,
    seg = 12,
    opts: { parent?: THREE.Object3D; rz?: number } = {},
  ): THREE.Mesh {
    const key = `cylZ|${round4(rRear)}|${round4(rFront)}|${round4(len)}|${seg}`;
    const g = this.cached(key, () => new THREE.CylinderGeometry(rRear, rFront, len, seg, 1));
    return this.finish(new THREE.Mesh(g), region, x, y, z, Math.PI / 2, 0, opts.rz ?? 0, opts.parent);
  }

  /** Cylinder along X. `rPos` is the +X end radius, `rNeg` the -X end radius. */
  cylX(
    rPos: number,
    rNeg: number,
    len: number,
    x: number,
    y: number,
    z: number,
    region: Region,
    seg = 10,
    opts: { parent?: THREE.Object3D } = {},
  ): THREE.Mesh {
    const key = `cylX|${round4(rPos)}|${round4(rNeg)}|${round4(len)}|${seg}`;
    const g = this.cached(key, () => new THREE.CylinderGeometry(rPos, rNeg, len, seg, 1));
    return this.finish(new THREE.Mesh(g), region, x, y, z, 0, 0, -Math.PI / 2, opts.parent);
  }

  /** Upright cylinder along Y. `rTop` is the +Y end radius. */
  cylY(
    rTop: number,
    rBot: number,
    len: number,
    x: number,
    y: number,
    z: number,
    region: Region,
    seg = 10,
    opts: { parent?: THREE.Object3D } = {},
  ): THREE.Mesh {
    const key = `cylY|${round4(rTop)}|${round4(rBot)}|${round4(len)}|${seg}`;
    const g = this.cached(key, () => new THREE.CylinderGeometry(rTop, rBot, len, seg, 1));
    return this.finish(new THREE.Mesh(g), region, x, y, z, 0, 0, 0, opts.parent);
  }

  sphere(
    radius: number,
    x: number,
    y: number,
    z: number,
    region: Region,
    opts: { sx?: number; sy?: number; sz?: number; parent?: THREE.Object3D } = {},
  ): THREE.Mesh {
    const key = `sph|${round4(radius)}`;
    const g = this.cached(key, () => new THREE.SphereGeometry(radius, 12, 8));
    const m = this.finish(new THREE.Mesh(g), region, x, y, z, 0, 0, 0, opts.parent);
    m.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    return m;
  }

  torus(
    R: number,
    tube: number,
    x: number,
    y: number,
    z: number,
    region: Region,
    opts: {
      arc?: number;
      rx?: number;
      ry?: number;
      rz?: number;
      seg?: number;
      tubeSeg?: number;
      parent?: THREE.Object3D;
    } = {},
  ): THREE.Mesh {
    const arc = opts.arc ?? TAU;
    const seg = opts.seg ?? 16;
    const tubeSeg = opts.tubeSeg ?? 8;
    const key = `torus|${round4(R)}|${round4(tube)}|${round4(arc)}|${seg}|${tubeSeg}`;
    const g = this.cached(key, () => new THREE.TorusGeometry(R, tube, tubeSeg, seg, arc));
    return this.finish(
      new THREE.Mesh(g),
      region,
      x,
      y,
      z,
      opts.rx ?? 0,
      opts.ry ?? 0,
      opts.rz ?? 0,
      opts.parent,
    );
  }

  capsuleZ(radius: number, len: number, x: number, y: number, z: number, region: Region, opts: { parent?: THREE.Object3D } = {}): THREE.Mesh {
    const key = `capZ|${round4(radius)}|${round4(len)}`;
    const g = this.cached(key, () => new THREE.CapsuleGeometry(radius, len, 4, 10));
    return this.finish(new THREE.Mesh(g), region, x, y, z, Math.PI / 2, 0, 0, opts.parent);
  }

  octa(radius: number, x: number, y: number, z: number, region: Region, opts: { parent?: THREE.Object3D } = {}): THREE.Mesh {
    const key = `octa|${round4(radius)}`;
    const g = this.cached(key, () => new THREE.OctahedronGeometry(radius, 0));
    return this.finish(new THREE.Mesh(g), region, x, y, z, 0, 0, 0, opts.parent);
  }

  tube(
    points: readonly (readonly [number, number, number])[],
    radius: number,
    region: Region,
    opts: { closed?: boolean; parent?: THREE.Object3D; seg?: number } = {},
  ): THREE.Mesh {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      opts.closed ?? false,
      'catmullrom',
      0.4,
    );
    const g = new THREE.TubeGeometry(curve, opts.seg ?? 20, radius, 6, opts.closed ?? false);
    g.name = 'tube';
    this.geometries.push(g);
    return this.finish(new THREE.Mesh(g), region, 0, 0, 0, 0, 0, 0, opts.parent);
  }

  /** Unique-geometry clock hand: thin in X, length along +Y from a pivot at the origin. */
  hand(len: number, width: number, thick: number, x: number, y: number, z: number, region: Region, rotX: number): THREE.Mesh {
    const g = new THREE.BoxGeometry(thick, len, width);
    g.translate(0, len * 0.42, 0);
    g.name = 'clock-hand';
    this.geometries.push(g);
    const m = this.finish(new THREE.Mesh(g), region, x, y, z, rotX, 0, 0);
    return m;
  }

  // --- animation registration ----------------------------------------------

  addCharge(obj: THREE.Object3D, opts: ChargeOpts = {}): void {
    this.charge.push({
      obj,
      basePos: obj.position.clone(),
      baseScale: obj.scale.clone(),
      baseRotZ: obj.rotation.z,
      axis: opts.axis ?? 'z',
      lift: opts.lift ?? 0,
      scale: opts.scale ?? 0.25,
      spin: opts.spin ?? 0,
    });
  }

  addSpin(obj: THREE.Object3D): void {
    this.spinObjects.push(obj);
  }

  addClockHand(obj: THREE.Object3D, baseRotX: number, speed: number): void {
    this.clockHands.push({ obj, baseRotX, speed });
  }

  setMuzzle(x: number, y: number, z: number): void {
    this.muzzle.set(x, y, z);
    this.muzzleSet = true;
  }
}

// ---------------------------------------------------------------------------
// Shared detail helpers
// ---------------------------------------------------------------------------

function addGrip(b: ModelBuilder, c: BuildCtx, opts: GripOpts = {}): void {
  const L = c.L;
  const x = opts.x ?? 0;
  const len = opts.len ?? L * 0.16;
  const y = opts.y ?? -L * 0.125;
  const z = opts.z ?? L * 0.065;
  const tilt = opts.tilt ?? -0.26;
  const w = opts.width ?? L * 0.05;
  const d = opts.depth ?? L * 0.065;
  b.box(w, len, d, x, y, z, opts.region ?? 'dark', { rx: tilt });
  b.box(w * 1.06, len * 0.52, d * 0.36, x, y - len * 0.04, z - d * 0.34, 'accent', { rx: tilt });
}

function addTriggerGuard(b: ModelBuilder, c: BuildCtx, x = 0, y = -c.L * 0.045, z = c.L * 0.015): void {
  const R = c.L * 0.042;
  const arc = Math.PI * 1.25;
  b.torus(R, c.L * 0.008, x, y, z, 'dark', { arc, rz: -Math.PI / 2 - arc / 2, seg: 14, tubeSeg: 6 });
}

function addMuzzleRing(
  b: ModelBuilder,
  c: BuildCtx,
  x: number,
  y: number,
  z: number,
  radius: number,
  region: Region = 'accent',
  lift = radius * 1.1,
): THREE.Mesh {
  const ring = b.torus(radius, Math.max(0.004, radius * 0.22), x, y, z, region, { seg: 18, tubeSeg: 6 });
  b.addCharge(ring, { axis: 'z', lift: -lift, scale: 0.35, spin: 4 });
  return ring;
}

// ---------------------------------------------------------------------------
// Design lengths per silhouette (before catalog `model.length` scaling)
// ---------------------------------------------------------------------------

const DESIGN_LENGTHS: Record<WeaponSilhouette, number> = {
  pistol: 0.34,
  'pocket-pistol': 0.24,
  revolver: 0.36,
  derringer: 0.22,
  smg: 0.5,
  'twin-smg': 0.5,
  'assault-rifle': 0.8,
  carbine: 0.66,
  'burst-carbine': 0.7,
  shotgun: 0.95,
  'sawed-shotgun': 0.6,
  'drum-shotgun': 0.85,
  'flare-shotgun': 0.82,
  'pulse-rifle': 0.86,
  'pulse-carbine': 0.62,
  'arc-carbine': 0.7,
  'rail-carbine': 0.92,
  sniper: 1.0,
  'marksman-rifle': 0.95,
  'beam-rifle': 1.0,
  'laser-cannon': 0.9,
  minigun: 1.0,
  launcher: 1.0,
  'drum-cannon': 1.0,
  'chain-cannon': 1.0,
  flamer: 0.85,
  'cryo-thrower': 0.85,
  'tesla-coil': 0.8,
  'chem-sprayer': 0.8,
  'gravity-gun': 0.8,
  'chrono-device': 0.75,
  'quantum-rifle': 0.95,
  'vault-cannon': 1.0,
  'monument-gun': 1.0,
  'eagle-launcher': 1.0,
  dispenser: 0.7,
  'gdp-cannon': 1.0,
};

// ---------------------------------------------------------------------------
// Silhouette recipes — every entry is a distinct mechanical composition.
// ---------------------------------------------------------------------------

const SILHOUETTE_RECIPES: Record<WeaponSilhouette, SilhouetteRecipe> = {
  // 1. Pistol — classic slide/frame semi-auto with serrations, rail and hammer.
  pistol: (b, c) => {
    const L = c.L;
    b.box(L * 0.24, L * 0.24, L * 0.95, 0, L * 0.15, -L * 0.1, 'primary');
    b.box(L * 0.2, L * 0.15, L * 0.72, 0, L * 0.02, L * 0.03, 'secondary');
    b.cylZ(L * 0.065, L * 0.065, L * 0.16, 0, L * 0.15, -L * 0.6, 'steel', 12);
    addMuzzleRing(b, c, 0, L * 0.15, -L * 0.66, L * 0.07);
    addGrip(b, c);
    addTriggerGuard(b, c);
    b.box(L * 0.05, L * 0.06, L * 0.08, 0, L * 0.3, L * 0.25, 'accent');
    b.box(L * 0.03, L * 0.055, L * 0.06, 0, L * 0.3, -L * 0.5, 'accent');
    const serrations = 2 + c.variant;
    for (let i = 0; i < serrations; i++) {
      b.box(L * 0.26, L * 0.1, L * 0.022, 0, L * 0.15, L * 0.17 + i * L * 0.07, 'dark');
    }
    b.box(L * 0.13, L * 0.06, L * 0.34, 0, -L * 0.06, -L * 0.16, 'dark');
    b.box(L * 0.05, L * 0.09, L * 0.07, 0, L * 0.23, L * 0.36, 'steel', { rx: 0.5 });
    b.setMuzzle(0, L * 0.15, -L * 0.72);
  },

  // 2. Pocket pistol — stubby rounded slide, laser nub, pearl badge.
  'pocket-pistol': (b, c) => {
    const L = c.L;
    b.capsuleZ(L * 0.12, L * 0.42, 0, L * 0.14, -L * 0.1, 'primary');
    b.box(L * 0.22, L * 0.16, L * 0.55, 0, 0, L * 0.02, 'secondary');
    b.cylZ(L * 0.055, L * 0.055, L * 0.1, 0, L * 0.14, -L * 0.46, 'steel', 10);
    addMuzzleRing(b, c, 0, L * 0.14, -L * 0.53, L * 0.065);
    b.box(L * 0.1, L * 0.07, L * 0.16, 0, -L * 0.02, -L * 0.38, 'dark');
    b.sphere(L * 0.035, 0, -L * 0.02, -L * 0.47, 'emissive');
    addGrip(b, c, { len: L * 0.16, y: -L * 0.14, z: L * 0.12 });
    b.sphere(L * 0.038, 0, -L * 0.14, L * 0.105, 'accent', { sz: 0.45 });
    addTriggerGuard(b, c, 0, -L * 0.05, L * 0.02);
    b.box(L * 0.05, L * 0.035, L * 0.4, 0, L * 0.265, -L * 0.1, 'steel');
    b.sphere(L * 0.02, 0, L * 0.285, -L * 0.46, 'accent');
    b.setMuzzle(0, L * 0.14, -L * 0.6);
  },

  // 3. Revolver — exposed fluted chamber, long barrel, top strap, hammer spur.
  revolver: (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.085, L * 0.085, L * 0.62, 0, L * 0.12, -L * 0.32, 'steel', 12);
    b.box(L * 0.06, L * 0.06, L * 0.62, 0, L * 0.215, -L * 0.32, 'primary');
    b.cylZ(L * 0.045, L * 0.045, L * 0.42, 0, -L * 0.005, -L * 0.26, 'dark', 10);
    b.cylZ(L * 0.17, L * 0.17, L * 0.26, 0, L * 0.09, L * 0.03, 'secondary', 14);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      b.cylZ(
        L * 0.035,
        L * 0.035,
        L * 0.05,
        Math.cos(a) * L * 0.095,
        L * 0.09 + Math.sin(a) * L * 0.095,
        L * 0.16,
        'dark',
        8,
      );
    }
    b.cylZ(L * 0.03, L * 0.03, L * 0.06, 0, L * 0.09, L * 0.165, 'accent', 10);
    b.box(L * 0.07, L * 0.1, L * 0.08, 0, L * 0.22, L * 0.25, 'steel', { rx: 0.6 });
    b.box(L * 0.14, L * 0.14, L * 0.32, 0, L * 0.03, L * 0.04, 'secondary');
    b.box(L * 0.09, L * 0.05, L * 0.34, 0, L * 0.27, -L * 0.02, 'primary');
    addGrip(b, c, { len: L * 0.19, y: -L * 0.13, z: L * 0.13, tilt: -0.38 });
    addTriggerGuard(b, c);
    b.box(L * 0.04, L * 0.06, L * 0.05, 0, L * 0.31, -L * 0.56, 'accent');
    addMuzzleRing(b, c, 0, L * 0.12, -L * 0.65, L * 0.07);
    b.setMuzzle(0, L * 0.12, -L * 0.68);
  },

  // 4. Derringer — over/under twin barrels, hinged breech, spur grip.
  derringer: (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.11, L * 0.11, L * 0.52, 0, L * 0.15, -L * 0.12, 'steel', 12);
    b.cylZ(L * 0.11, L * 0.11, L * 0.52, 0, -L * 0.04, -L * 0.12, 'steel', 12);
    b.box(L * 0.07, L * 0.06, L * 0.5, 0, L * 0.055, -L * 0.12, 'primary');
    b.box(L * 0.3, L * 0.4, L * 0.24, 0, L * 0.055, L * 0.18, 'secondary');
    b.cylX(L * 0.04, L * 0.04, L * 0.36, 0, -L * 0.12, L * 0.22, 'accent', 10);
    b.box(L * 0.07, L * 0.12, L * 0.08, 0, L * 0.3, L * 0.26, 'steel', { rx: 0.55 });
    addGrip(b, c, { len: L * 0.2, y: -L * 0.17, z: L * 0.27, tilt: -0.5 });
    b.sphere(L * 0.06, 0, -L * 0.3, L * 0.33, 'accent');
    b.sphere(L * 0.03, 0, L * 0.3, -L * 0.34, 'accent');
    addMuzzleRing(b, c, 0, L * 0.15, -L * 0.4, L * 0.085);
    b.torus(L * 0.085, L * 0.02, 0, -L * 0.04, -L * 0.4, 'steel', { seg: 14, tubeSeg: 6 });
    b.setMuzzle(0, L * 0.15, -L * 0.44);
  },

  // 5. SMG — boxy receiver, long stick mag, folded wire stock.
  smg: (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.22, L * 0.66, 0, L * 0.06, L * 0.02, 'primary');
    b.box(L * 0.12, L * 0.06, L * 0.6, 0, L * 0.2, -L * 0.04, 'secondary');
    b.cylZ(L * 0.055, L * 0.055, L * 0.3, 0, L * 0.09, -L * 0.46, 'steel', 10);
    b.cylZ(L * 0.085, L * 0.085, L * 0.12, 0, L * 0.09, -L * 0.62, 'dark', 10);
    addMuzzleRing(b, c, 0, L * 0.09, -L * 0.69, L * 0.085);
    b.box(L * 0.1, L * 0.52, L * 0.16, 0, -L * 0.24, -L * 0.12, 'secondary', { rx: 0.12 });
    b.box(L * 0.12, L * 0.06, L * 0.19, 0, -L * 0.49, -L * 0.15, 'accent', { rx: 0.12 });
    addGrip(b, c, { z: L * 0.2, y: -L * 0.1 });
    b.box(L * 0.04, L * 0.05, L * 0.36, -L * 0.07, L * 0.07, L * 0.36, 'dark');
    b.box(L * 0.04, L * 0.05, L * 0.36, L * 0.07, L * 0.07, L * 0.36, 'dark');
    b.box(L * 0.2, L * 0.2, L * 0.045, 0, L * 0.07, L * 0.54, 'dark');
    b.cylX(L * 0.03, L * 0.03, L * 0.14, L * 0.13, L * 0.14, -L * 0.06, 'steel', 8);
    b.box(L * 0.07, L * 0.18, L * 0.1, 0, -L * 0.1, -L * 0.28, 'dark', { rx: 0.15 });
    b.box(L * 0.08, L * 0.07, L * 0.05, 0, L * 0.265, L * 0.12, 'dark');
    b.box(L * 0.03, L * 0.08, L * 0.03, 0, L * 0.265, -L * 0.52, 'accent');
    addTriggerGuard(b, c);
    b.box(L * 0.015, L * 0.08, L * 0.3, L * 0.105, L * 0.06, L * 0.02, 'accent');
    b.setMuzzle(0, L * 0.09, -L * 0.74);
  },

  // 6. Twin SMG — mirrored receivers, two barrels, two mags, shared bridge.
  'twin-smg': (b, c) => {
    const L = c.L;
    for (const s of [-1, 1]) {
      const x = s * L * 0.17;
      b.box(L * 0.14, L * 0.2, L * 0.6, x, L * 0.06, L * 0.02, 'primary');
      b.cylZ(L * 0.045, L * 0.045, L * 0.24, x, L * 0.1, -L * 0.42, 'steel', 10);
      addMuzzleRing(b, c, x, L * 0.1, -L * 0.55, L * 0.065);
      b.box(L * 0.08, L * 0.4, L * 0.13, x, -L * 0.2, -L * 0.08, 'secondary', { rx: 0.14 });
      b.box(L * 0.05, L * 0.15, L * 0.06, x, -L * 0.12, L * 0.14, 'dark', { rx: -0.25 });
      b.box(L * 0.05, L * 0.07, L * 0.05, x, L * 0.24, -L * 0.14, 'dark');
    }
    b.box(L * 0.26, L * 0.16, L * 0.3, 0, L * 0.08, L * 0.02, 'secondary');
    b.box(L * 0.06, L * 0.24, L * 0.08, 0, -L * 0.12, L * 0.2, 'dark');
    b.box(L * 0.4, L * 0.05, L * 0.1, 0, L * 0.23, L * 0.06, 'accent');
    b.box(L * 0.3, L * 0.03, L * 0.04, 0, -L * 0.02, L * 0.14, 'dark');
    b.box(L * 0.07, L * 0.12, L * 0.02, 0, -L * 0.12, L * 0.235, 'accent');
    b.setMuzzle(L * 0.17, L * 0.1, -L * 0.6);
  },

  // 7. Assault rifle — long railed receiver, vented handguard, curved magazine.
  'assault-rifle': (b, c) => {
    const L = c.L;
    b.box(L * 0.15, L * 0.2, L * 0.5, 0, L * 0.04, L * 0.06, 'primary');
    b.box(L * 0.13, L * 0.16, L * 0.44, 0, L * 0.04, -L * 0.4, 'secondary');
    for (let i = 0; i < 3; i++) {
      b.box(L * 0.145, L * 0.035, L * 0.06, 0, L * 0.04, -L * 0.28 - i * L * 0.12, 'accent');
    }
    b.cylZ(L * 0.04, L * 0.04, L * 0.36, 0, L * 0.06, -L * 0.72, 'steel', 10);
    b.cylZ(L * 0.07, L * 0.07, L * 0.14, 0, L * 0.06, -L * 0.93, 'dark', 12);
    addMuzzleRing(b, c, 0, L * 0.06, -L * 1.04, L * 0.075);
    b.box(L * 0.11, L * 0.17, L * 0.3, 0, L * 0.01, L * 0.44, 'secondary');
    b.box(L * 0.13, L * 0.22, L * 0.05, 0, 0, L * 0.61, 'dark');
    b.cylZ(L * 0.03, L * 0.03, L * 0.18, 0, L * 0.05, L * 0.32, 'steel', 8);
    b.box(L * 0.09, L * 0.3, L * 0.13, 0, -L * 0.18, -L * 0.04, 'secondary', { rx: 0.18 });
    if (c.variant === 0) {
      b.box(L * 0.09, L * 0.22, L * 0.12, 0, -L * 0.38, L * 0.01, 'secondary', { rx: 0.45 });
      b.box(L * 0.1, L * 0.04, L * 0.14, 0, -L * 0.5, L * 0.05, 'accent', { rx: 0.45 });
    } else if (c.variant === 1) {
      b.box(L * 0.09, L * 0.28, L * 0.12, 0, -L * 0.36, -L * 0.02, 'dark', { rx: 0.28 });
      b.box(L * 0.1, L * 0.04, L * 0.13, 0, -L * 0.51, -L * 0.07, 'accent', { rx: 0.28 });
    } else {
      b.cylZ(L * 0.095, L * 0.095, L * 0.2, 0, -L * 0.26, -L * 0.06, 'accent', 14);
      b.box(L * 0.1, L * 0.16, L * 0.14, 0, -L * 0.16, -L * 0.04, 'secondary', { rx: 0.1 });
    }
    addGrip(b, c, { z: L * 0.22, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.box(L * 0.09, L * 0.05, L * 0.5, 0, L * 0.17, -L * 0.02, 'dark');
    b.box(L * 0.1, L * 0.1, L * 0.07, 0, L * 0.24, L * 0.16, 'dark');
    b.box(L * 0.03, L * 0.13, L * 0.04, 0, L * 0.215, -L * 0.56, 'dark');
    b.cylX(L * 0.028, L * 0.028, L * 0.2, 0, L * 0.15, L * 0.12, 'steel', 8);
    b.box(L * 0.05, L * 0.05, L * 0.08, 0, -L * 0.02, -L * 0.82, 'dark');
    b.setMuzzle(0, L * 0.06, -L * 1.08);
  },

  // 8. Carbine — wood-furniture style stock, red-dot housing, straight mag.
  carbine: (b, c) => {
    const L = c.L;
    b.box(L * 0.16, L * 0.2, L * 0.46, 0, L * 0.04, L * 0.04, 'primary');
    b.box(L * 0.13, L * 0.2, L * 0.34, 0, 0, L * 0.38, 'secondary');
    b.box(L * 0.14, L * 0.22, L * 0.05, 0, 0, L * 0.56, 'accent');
    b.box(L * 0.14, L * 0.15, L * 0.34, 0, L * 0.04, -L * 0.3, 'secondary');
    b.box(L * 0.148, L * 0.025, L * 0.26, 0, L * 0.07, -L * 0.3, 'accent');
    b.cylZ(L * 0.042, L * 0.042, L * 0.36, 0, L * 0.05, -L * 0.6, 'steel', 10);
    b.cylZ(L * 0.06, L * 0.075, L * 0.1, 0, L * 0.05, -L * 0.8, 'dark', 10);
    addMuzzleRing(b, c, 0, L * 0.05, -L * 0.87, L * 0.075);
    b.box(L * 0.09, L * 0.28, L * 0.12, 0, -L * 0.15, -L * 0.02, 'secondary', { rx: 0.08 });
    addGrip(b, c, { z: L * 0.2, y: -L * 0.11 });
    addTriggerGuard(b, c);
    b.box(L * 0.1, L * 0.05, L * 0.18, 0, L * 0.17, L * 0.02, 'dark');
    b.box(L * 0.11, L * 0.12, L * 0.14, 0, L * 0.24, L * 0.02, 'dark');
    b.box(L * 0.08, L * 0.09, L * 0.015, 0, L * 0.24, -L * 0.055, 'emissive');
    b.torus(L * 0.04, L * 0.01, L * 0.085, -L * 0.02, L * 0.42, 'accent', { ry: Math.PI / 2, seg: 12, tubeSeg: 6 });
    b.box(L * 0.03, L * 0.04, L * 0.1, L * 0.09, L * 0.1, L * 0.02, 'steel');
    b.setMuzzle(0, L * 0.05, -L * 0.9);
  },

  // 9. Burst carbine — triple stacked barrels, burst counter, skeleton stock.
  'burst-carbine': (b, c) => {
    const L = c.L;
    b.box(L * 0.16, L * 0.2, L * 0.44, 0, L * 0.05, L * 0.06, 'primary');
    b.cylZ(L * 0.115, L * 0.115, L * 0.3, 0, L * 0.07, -L * 0.3, 'secondary', 12);
    b.cylZ(L * 0.03, L * 0.03, L * 0.42, 0, L * 0.14, -L * 0.5, 'steel', 8);
    b.cylZ(L * 0.03, L * 0.03, L * 0.42, -L * 0.06, L * 0.0, -L * 0.5, 'steel', 8);
    b.cylZ(L * 0.03, L * 0.03, L * 0.42, L * 0.06, L * 0.0, -L * 0.5, 'steel', 8);
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.47, L * 0.11);
    b.box(L * 0.14, L * 0.12, L * 0.2, 0, -L * 0.1, -L * 0.06, 'dark');
    b.box(L * 0.1, L * 0.04, L * 0.08, 0, -L * 0.1, -L * 0.17, 'emissive');
    b.box(L * 0.035, L * 0.045, L * 0.4, -L * 0.085, L * 0.08, L * 0.4, 'steel');
    b.box(L * 0.035, L * 0.045, L * 0.4, L * 0.085, L * 0.08, L * 0.4, 'steel');
    b.box(L * 0.21, L * 0.19, L * 0.045, 0, L * 0.03, L * 0.6, 'dark');
    addGrip(b, c);
    addTriggerGuard(b, c);
    b.box(L * 0.07, L * 0.045, L * 0.4, 0, L * 0.18, 0, 'dark');
    b.cylX(L * 0.04, L * 0.04, L * 0.04, L * 0.09, L * 0.03, L * 0.12, 'accent', 10);
    b.box(L * 0.09, L * 0.26, L * 0.12, 0, -L * 0.17, L * 0.04, 'secondary', { rx: 0.1 });
    b.setMuzzle(0, L * 0.07, -L * 0.73);
  },

  // 10. Shotgun — long barrel over tube magazine, ribbed pump forend.
  shotgun: (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.045, L * 0.045, L * 0.85, 0, L * 0.1, -L * 0.36, 'steel', 12);
    b.cylZ(L * 0.038, L * 0.038, L * 0.62, 0, 0, -L * 0.3, 'dark', 10);
    b.box(L * 0.09, L * 0.13, L * 0.04, 0, L * 0.05, -L * 0.62, 'accent');
    b.cylZ(L * 0.075, L * 0.075, L * 0.24, 0, 0, -L * 0.34, 'secondary', 10);
    b.torus(L * 0.08, L * 0.016, 0, 0, -L * 0.42, 'dark', { seg: 14, tubeSeg: 6 });
    b.torus(L * 0.08, L * 0.016, 0, 0, -L * 0.26, 'dark', { seg: 14, tubeSeg: 6 });
    b.box(L * 0.16, L * 0.22, L * 0.34, 0, L * 0.07, L * 0.12, 'primary');
    b.box(L * 0.13, L * 0.24, L * 0.4, 0, -L * 0.02, L * 0.44, 'secondary', { rx: 0.1 });
    b.box(L * 0.14, L * 0.28, L * 0.05, 0, -L * 0.06, L * 0.64, 'dark');
    b.sphere(L * 0.03, 0, L * 0.17, -L * 0.74, 'accent');
    addTriggerGuard(b, c);
    b.box(L * 0.06, L * 0.02, L * 0.14, 0, -L * 0.04, L * 0.02, 'emissive');
    b.cylY(L * 0.022, L * 0.022, L * 0.1, -L * 0.086, L * 0.07, L * 0.06, 'accent', 8);
    b.cylY(L * 0.022, L * 0.022, L * 0.1, -L * 0.086, L * 0.07, L * 0.12, 'accent', 8);
    addMuzzleRing(b, c, 0, L * 0.1, -L * 0.8, L * 0.05);
    b.setMuzzle(0, L * 0.1, -L * 0.83);
  },

  // 11. Sawed shotgun — fat stub barrels, short spur stock, side shell carrier.
  'sawed-shotgun': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.085, L * 0.085, L * 0.55, 0, L * 0.13, -L * 0.2, 'steel', 12);
    b.cylZ(L * 0.06, L * 0.06, L * 0.36, 0, 0, -L * 0.16, 'dark', 10);
    const topRing = b.torus(L * 0.1, L * 0.022, 0, L * 0.13, -L * 0.37, 'accent', { seg: 16, tubeSeg: 6 });
    b.addCharge(topRing, { lift: -L * 0.06, scale: 0.3, spin: 4 });
    b.torus(L * 0.07, L * 0.018, 0, 0, -L * 0.35, 'steel', { seg: 14, tubeSeg: 6 });
    b.box(L * 0.22, L * 0.2, L * 0.26, 0, L * 0.06, L * 0.08, 'primary');
    b.cylX(L * 0.04, L * 0.04, L * 0.28, 0, -L * 0.01, L * 0.1, 'accent', 10);
    addGrip(b, c, { len: L * 0.17, y: -L * 0.14, z: L * 0.2, tilt: -0.42 });
    b.box(L * 0.07, L * 0.05, L * 0.075, 0, -L * 0.13, L * 0.2, 'secondary', { rx: -0.42 });
    b.box(L * 0.04, L * 0.08, L * 0.2, 0, L * 0.1, L * 0.3, 'secondary', { rx: -0.3 });
    b.box(L * 0.12, L * 0.2, L * 0.04, 0, L * 0.02, L * 0.42, 'dark');
    for (let i = 0; i < 3; i++) {
      b.cylY(L * 0.028, L * 0.028, L * 0.11, -L * 0.13, L * 0.06, L * (0.02 + i * 0.06), 'accent', 8);
    }
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.13, -L * 0.49);
  },

  // 12. Drum shotgun — triple barrel cluster fed by a fat side drum.
  'drum-shotgun': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.045, L * 0.045, L * 0.7, 0, L * 0.14, -L * 0.28, 'steel', 10);
    b.cylZ(L * 0.045, L * 0.045, L * 0.7, -L * 0.07, 0, -L * 0.28, 'steel', 10);
    b.cylZ(L * 0.045, L * 0.045, L * 0.7, L * 0.07, 0, -L * 0.28, 'steel', 10);
    b.box(L * 0.3, L * 0.26, L * 0.05, 0, L * 0.07, -L * 0.56, 'accent');
    b.box(L * 0.3, L * 0.26, L * 0.05, 0, L * 0.07, -L * 0.3, 'dark');
    b.cylX(L * 0.2, L * 0.2, L * 0.16, 0, -L * 0.1, -L * 0.1, 'secondary', 16);
    b.cylX(L * 0.06, L * 0.06, L * 0.2, 0, -L * 0.1, -L * 0.1, 'accent', 12);
    b.cylX(L * 0.1, L * 0.1, L * 0.03, 0, -L * 0.1, -L * 0.1, 'dark', 12);
    b.box(L * 0.18, L * 0.22, L * 0.34, 0, L * 0.07, L * 0.16, 'primary');
    b.box(L * 0.14, L * 0.16, L * 0.16, 0, -L * 0.06, -L * 0.4, 'dark');
    b.box(L * 0.13, L * 0.24, L * 0.38, 0, 0, L * 0.48, 'secondary', { rx: 0.08 });
    b.box(L * 0.15, L * 0.28, L * 0.05, 0, -L * 0.01, L * 0.68, 'dark');
    addGrip(b, c, { z: L * 0.25, y: -L * 0.11 });
    addTriggerGuard(b, c);
    b.sphere(L * 0.03, 0, L * 0.24, -L * 0.6, 'accent');
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.64, L * 0.13);
    b.setMuzzle(0, L * 0.07, -L * 0.67);
  },

  // 13. Flare shotgun — wide flared bell, top flare tube, break hinge.
  'flare-shotgun': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.07, L * 0.085, L * 0.7, 0, L * 0.1, -L * 0.28, 'steel', 12);
    b.cylZ(L * 0.075, L * 0.12, L * 0.14, 0, L * 0.1, -L * 0.66, 'primary', 14);
    addMuzzleRing(b, c, 0, L * 0.1, -L * 0.735, L * 0.12);
    b.sphere(L * 0.05, 0, L * 0.1, -L * 0.68, 'emissive', { sz: 0.4 });
    b.cylZ(L * 0.055, L * 0.055, L * 0.42, 0, L * 0.24, -L * 0.16, 'secondary', 10);
    b.cylZ(L * 0.06, L * 0.03, L * 0.08, 0, L * 0.24, -L * 0.4, 'accent', 10);
    b.box(L * 0.06, L * 0.12, L * 0.22, L * 0.12, L * 0.05, L * 0.08, 'dark');
    b.box(L * 0.17, L * 0.22, L * 0.36, 0, L * 0.06, L * 0.12, 'primary');
    b.cylX(L * 0.05, L * 0.05, L * 0.24, 0, -L * 0.01, L * 0.04, 'accent', 10);
    b.box(L * 0.13, L * 0.24, L * 0.42, 0, -L * 0.02, L * 0.46, 'secondary', { rx: 0.12 });
    b.box(L * 0.15, L * 0.3, L * 0.05, 0, -L * 0.06, L * 0.68, 'dark');
    addGrip(b, c, { z: L * 0.24, y: -L * 0.11 });
    addTriggerGuard(b, c);
    b.box(L * 0.04, L * 0.07, L * 0.06, 0, L * 0.29, -L * 0.5, 'accent');
    b.setMuzzle(0, L * 0.1, -L * 0.78);
  },

  // 14. Pulse rifle — capsule body, three glowing coils, fork emitter.
  'pulse-rifle': (b, c) => {
    const L = c.L;
    b.capsuleZ(L * 0.12, L * 0.56, 0, L * 0.07, L * 0.02, 'primary');
    b.box(L * 0.2, L * 0.14, L * 0.5, 0, L * 0.04, L * 0.04, 'secondary');
    for (let i = 0; i < 3; i++) {
      const coil = b.torus(L * 0.17, L * 0.028, 0, L * 0.07, -L * 0.28 - i * L * 0.12, 'emissive', { seg: 20, tubeSeg: 6 });
      b.addCharge(coil, { spin: i % 2 === 0 ? 3 : -3, scale: 0.25 });
    }
    b.cylZ(L * 0.055, L * 0.04, L * 0.26, 0, L * 0.07, -L * 0.6, 'steel', 10);
    b.box(L * 0.03, L * 0.05, L * 0.16, -L * 0.06, L * 0.07, -L * 0.7, 'accent');
    b.box(L * 0.03, L * 0.05, L * 0.16, L * 0.06, L * 0.07, -L * 0.7, 'accent');
    b.box(L * 0.025, L * 0.025, L * 0.34, -L * 0.115, L * 0.1, 0, 'emissive');
    b.box(L * 0.025, L * 0.025, L * 0.34, L * 0.115, L * 0.1, 0, 'emissive');
    b.cylX(L * 0.085, L * 0.085, L * 0.2, 0, -L * 0.07, -L * 0.08, 'accent', 12);
    b.box(L * 0.13, L * 0.045, L * 0.16, 0, -L * 0.17, -L * 0.08, 'emissive');
    b.box(L * 0.03, L * 0.1, L * 0.18, 0, L * 0.22, L * 0.1, 'accent', { rx: 0.35 });
    b.box(L * 0.035, L * 0.045, L * 0.34, -L * 0.055, L * 0.06, L * 0.42, 'secondary');
    b.box(L * 0.035, L * 0.045, L * 0.34, L * 0.055, L * 0.06, L * 0.42, 'secondary');
    b.box(L * 0.15, L * 0.2, L * 0.05, 0, L * 0.03, L * 0.58, 'dark');
    addGrip(b, c, { z: L * 0.25, y: -L * 0.09 });
    addTriggerGuard(b, c);
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.67, L * 0.08);
    b.setMuzzle(0, L * 0.07, -L * 0.8);
  },

  // 15. Pulse carbine — short capsule body, twin coils, tripod emitter prongs.
  'pulse-carbine': (b, c) => {
    const L = c.L;
    b.capsuleZ(L * 0.115, L * 0.34, 0, L * 0.07, 0, 'primary');
    b.box(L * 0.19, L * 0.13, L * 0.34, 0, L * 0.03, L * 0.02, 'secondary');
    for (let i = 0; i < 2; i++) {
      const coil = b.torus(L * 0.16, L * 0.026, 0, L * 0.07, -L * 0.2 - i * L * 0.12, 'emissive', { seg: 18, tubeSeg: 6 });
      b.addCharge(coil, { spin: i === 0 ? 3 : -3, scale: 0.25 });
    }
    b.cylZ(L * 0.05, L * 0.035, L * 0.22, 0, L * 0.07, -L * 0.44, 'steel', 10);
    b.box(L * 0.03, L * 0.06, L * 0.16, -L * 0.055, L * 0.07, -L * 0.58, 'accent');
    b.box(L * 0.03, L * 0.06, L * 0.16, L * 0.055, L * 0.07, -L * 0.58, 'accent');
    b.box(L * 0.03, L * 0.03, L * 0.14, 0, L * 0.13, -L * 0.57, 'accent');
    b.cylY(L * 0.06, L * 0.06, L * 0.11, 0, L * 0.19, L * 0.1, 'accent', 12);
    b.sphere(L * 0.035, 0, L * 0.26, L * 0.1, 'emissive');
    b.box(L * 0.045, L * 0.13, L * 0.2, L * 0.115, L * 0.02, L * 0.02, 'dark');
    b.box(L * 0.015, L * 0.07, L * 0.14, L * 0.14, L * 0.02, L * 0.02, 'emissive');
    b.box(L * 0.1, L * 0.16, L * 0.22, 0, L * 0.02, L * 0.36, 'secondary');
    b.box(L * 0.13, L * 0.2, L * 0.045, 0, L * 0.02, L * 0.49, 'dark');
    addGrip(b, c, { z: L * 0.2, y: -L * 0.08 });
    addTriggerGuard(b, c);
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.52, L * 0.07);
    b.setMuzzle(0, L * 0.07, -L * 0.68);
  },

  // 16. Arc carbine — stepped tesla coil stack and forked lightning prongs.
  'arc-carbine': (b, c) => {
    const L = c.L;
    b.box(L * 0.16, L * 0.2, L * 0.46, 0, L * 0.05, L * 0.04, 'primary');
    b.cylZ(L * 0.045, L * 0.045, L * 0.46, 0, L * 0.09, -L * 0.36, 'steel', 10);
    const radii = [0.13, 0.15, 0.17];
    for (let i = 0; i < 3; i++) {
      const coil = b.torus(L * radii[i], L * 0.026, 0, L * 0.09, -L * 0.2 - i * L * 0.1, i === 1 ? 'emissive' : 'accent', {
        seg: 18,
        tubeSeg: 6,
      });
      b.addCharge(coil, { spin: i % 2 === 0 ? 2.5 : -2.5, scale: 0.2 });
    }
    b.box(L * 0.035, L * 0.08, L * 0.3, -L * 0.085, L * 0.09, -L * 0.62, 'accent');
    b.box(L * 0.035, L * 0.08, L * 0.3, L * 0.085, L * 0.09, -L * 0.62, 'accent');
    b.sphere(L * 0.045, -L * 0.085, L * 0.09, -L * 0.77, 'emissive');
    b.sphere(L * 0.045, L * 0.085, L * 0.09, -L * 0.77, 'emissive');
    b.sphere(L * 0.075, -L * 0.13, L * 0.13, L * 0.02, 'accent');
    b.sphere(L * 0.075, L * 0.13, L * 0.13, L * 0.02, 'accent');
    b.cylX(L * 0.025, L * 0.025, L * 0.26, 0, L * 0.13, L * 0.02, 'steel', 8);
    b.cylY(L * 0.045, L * 0.045, L * 0.14, 0, L * 0.2, L * 0.1, 'dark', 10);
    b.sphere(L * 0.035, 0, L * 0.28, L * 0.1, 'emissive');
    b.box(L * 0.035, L * 0.05, L * 0.38, -L * 0.075, L * 0.08, L * 0.42, 'secondary');
    b.box(L * 0.035, L * 0.05, L * 0.38, L * 0.075, L * 0.08, L * 0.42, 'secondary');
    b.box(L * 0.19, L * 0.17, L * 0.045, 0, L * 0.05, L * 0.6, 'dark');
    addGrip(b, c, { z: L * 0.22, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.09, -L * 0.82);
  },

  // 17. Rail carbine — twin long parallel rails, side capacitors, breech block.
  'rail-carbine': (b, c) => {
    const L = c.L;
    b.box(L * 0.045, L * 0.055, L * 0.92, L * 0.045, L * 0.1, -L * 0.1, 'accent');
    b.box(L * 0.045, L * 0.055, L * 0.92, -L * 0.045, L * 0.1, -L * 0.1, 'steel');
    for (const z of [-0.45, -0.2, 0.02]) {
      b.box(L * 0.15, L * 0.03, L * 0.045, 0, L * 0.1, L * z, 'dark');
    }
    b.box(L * 0.18, L * 0.24, L * 0.3, 0, L * 0.06, L * 0.22, 'primary');
    b.box(L * 0.2, L * 0.05, L * 0.12, 0, L * 0.16, L * 0.22, 'accent');
    for (const s of [-1, 1]) {
      const cap = b.cylX(L * 0.07, L * 0.07, L * 0.1, s * L * 0.13, L * 0.02, L * 0.14, 'emissive', 12);
      b.addCharge(cap, { axis: 'x', lift: s * L * 0.02, scale: 0.15 });
    }
    b.box(L * 0.02, L * 0.08, L * 0.18, L * 0.093, L * 0.05, L * 0.22, 'emissive');
    b.cylZ(L * 0.045, L * 0.045, L * 0.24, 0, L * 0.22, L * 0.06, 'dark', 10);
    b.cylZ(L * 0.03, L * 0.03, L * 0.02, 0, L * 0.22, -L * 0.07, 'emissive', 10);
    b.box(L * 0.12, L * 0.2, L * 0.36, 0, L * 0.01, L * 0.5, 'secondary');
    b.box(L * 0.14, L * 0.24, L * 0.05, 0, 0, L * 0.7, 'dark');
    addGrip(b, c, { z: L * 0.32, y: -L * 0.1 });
    addTriggerGuard(b, c);
    addMuzzleRing(b, c, 0, L * 0.1, -L * 0.57, L * 0.085);
    b.setMuzzle(0, L * 0.1, -L * 0.62);
  },

  // 18. Sniper — extra-long barrel, big scope, bipod, bolt handle, cheek pad.
  sniper: (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.04, L * 0.04, L * 0.88, 0, L * 0.08, -L * 0.38, 'steel', 12);
    b.box(L * 0.11, L * 0.11, L * 0.16, 0, L * 0.08, -L * 0.945, 'dark');
    b.box(L * 0.13, L * 0.03, L * 0.05, 0, L * 0.08, -L * 0.95, 'accent');
    addMuzzleRing(b, c, 0, L * 0.08, -L * 1.04, L * 0.075);
    b.box(L * 0.15, L * 0.2, L * 0.42, 0, L * 0.06, L * 0.16, 'primary');
    b.box(L * 0.13, L * 0.16, L * 0.36, 0, L * 0.04, -L * 0.16, 'secondary');
    b.box(L * 0.1, L * 0.05, L * 0.24, 0, L * 0.15, L * 0.42, 'accent');
    b.box(L * 0.12, L * 0.22, L * 0.36, 0, 0, L * 0.46, 'secondary', { rx: 0.06 });
    b.box(L * 0.14, L * 0.28, L * 0.05, 0, -L * 0.01, L * 0.66, 'dark');
    b.cylZ(L * 0.05, L * 0.05, L * 0.44, 0, L * 0.25, -L * 0.04, 'dark', 12);
    b.cylZ(L * 0.07, L * 0.085, L * 0.12, 0, L * 0.25, -L * 0.3, 'dark', 14);
    b.cylZ(L * 0.075, L * 0.055, L * 0.1, 0, L * 0.25, L * 0.22, 'dark', 12);
    b.cylZ(L * 0.07, L * 0.07, L * 0.014, 0, L * 0.25, -L * 0.365, 'emissive', 14);
    b.cylZ(L * 0.06, L * 0.06, L * 0.014, 0, L * 0.25, L * 0.275, 'emissive', 14);
    b.box(L * 0.075, L * 0.1, L * 0.05, 0, L * 0.19, -L * 0.14, 'steel');
    b.box(L * 0.075, L * 0.1, L * 0.05, 0, L * 0.19, L * 0.08, 'steel');
    b.cylX(L * 0.025, L * 0.025, L * 0.12, L * 0.11, L * 0.1, L * 0.1, 'steel', 8);
    b.sphere(L * 0.045, L * 0.18, L * 0.1, L * 0.1, 'accent');
    b.box(L * 0.09, L * 0.2, L * 0.14, 0, -L * 0.1, L * 0.04, 'secondary');
    b.box(L * 0.1, L * 0.04, L * 0.15, 0, -L * 0.21, L * 0.04, 'accent');
    b.box(L * 0.025, L * 0.3, L * 0.025, -L * 0.12, -L * 0.05, -L * 0.56, 'dark', { rz: -0.35 });
    b.box(L * 0.025, L * 0.3, L * 0.025, L * 0.12, -L * 0.05, -L * 0.56, 'dark', { rz: 0.35 });
    addGrip(b, c, { z: L * 0.26, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.08, -L * 1.08);
  },

  // 19. Marksman rifle — mid scope, side rangefinder, wood stock, compensator.
  'marksman-rifle': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.038, L * 0.038, L * 0.75, 0, L * 0.07, -L * 0.34, 'steel', 10);
    b.cylZ(L * 0.06, L * 0.06, L * 0.14, 0, L * 0.07, -L * 0.76, 'dark', 12);
    b.box(L * 0.09, L * 0.02, L * 0.06, 0, L * 0.07, -L * 0.76, 'accent');
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.85, L * 0.07);
    b.box(L * 0.16, L * 0.2, L * 0.44, 0, L * 0.05, L * 0.1, 'primary');
    b.box(L * 0.13, L * 0.22, L * 0.4, 0, 0, L * 0.46, 'secondary', { rx: 0.07 });
    b.box(L * 0.11, L * 0.05, L * 0.22, 0, L * 0.15, L * 0.44, 'accent');
    b.box(L * 0.14, L * 0.26, L * 0.05, 0, -L * 0.02, L * 0.66, 'dark');
    b.cylZ(L * 0.05, L * 0.05, L * 0.3, 0, L * 0.24, -L * 0.02, 'dark', 12);
    b.cylZ(L * 0.065, L * 0.075, L * 0.08, 0, L * 0.24, -L * 0.21, 'dark', 14);
    b.cylZ(L * 0.068, L * 0.05, L * 0.07, 0, L * 0.24, L * 0.165, 'dark', 12);
    b.cylZ(L * 0.062, L * 0.062, L * 0.012, 0, L * 0.24, -L * 0.254, 'emissive', 14);
    b.box(L * 0.06, L * 0.07, L * 0.14, L * 0.1, L * 0.18, -L * 0.08, 'secondary');
    b.box(L * 0.015, L * 0.035, L * 0.05, L * 0.132, L * 0.18, -L * 0.13, 'emissive');
    b.box(L * 0.09, L * 0.24, L * 0.13, 0, -L * 0.13, -L * 0.02, 'secondary', { rx: 0.22 });
    b.box(L * 0.085, L * 0.16, L * 0.12, 0, -L * 0.27, L * 0.045, 'dark', { rx: 0.55 });
    b.box(L * 0.1, L * 0.035, L * 0.12, 0, -L * 0.35, L * 0.085, 'accent', { rx: 0.55 });
    addGrip(b, c, { z: L * 0.24, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.torus(L * 0.035, L * 0.009, L * 0.075, -L * 0.02, L * 0.56, 'dark', { ry: Math.PI / 2, seg: 12, tubeSeg: 6 });
    b.setMuzzle(0, L * 0.07, -L * 0.89);
  },

  // 20. Beam rifle — flared focus bell, big lens, cooling fins, power pack.
  'beam-rifle': (b, c) => {
    const L = c.L;
    b.box(L * 0.16, L * 0.2, L * 0.5, 0, L * 0.05, L * 0.08, 'primary');
    b.cylZ(L * 0.09, L * 0.09, L * 0.42, 0, L * 0.08, -L * 0.32, 'secondary', 12);
    b.cylZ(L * 0.09, L * 0.16, L * 0.18, 0, L * 0.08, -L * 0.62, 'steel', 14);
    b.cylZ(L * 0.135, L * 0.135, L * 0.025, 0, L * 0.08, -L * 0.718, 'emissive', 14);
    const rim = b.torus(L * 0.15, L * 0.024, 0, L * 0.08, -L * 0.715, 'accent', { seg: 20, tubeSeg: 6 });
    b.addCharge(rim, { lift: -L * 0.04, scale: 0.3, spin: 3 });
    for (const z of [-0.16, -0.24, -0.32]) {
      b.torus(L * 0.125, L * 0.018, 0, L * 0.08, L * z, z === -0.24 ? 'accent' : 'dark', { seg: 16, tubeSeg: 6 });
    }
    b.box(L * 0.17, L * 0.16, L * 0.3, 0, -L * 0.12, L * 0.08, 'dark');
    b.box(L * 0.02, L * 0.07, L * 0.2, L * 0.085, -L * 0.11, L * 0.08, 'emissive');
    b.cylY(L * 0.045, L * 0.045, L * 0.16, -L * 0.105, -L * 0.12, L * 0.08, 'accent', 10);
    b.cylY(L * 0.045, L * 0.045, L * 0.16, L * 0.105, -L * 0.12, L * 0.08, 'accent', 10);
    b.cylZ(L * 0.05, L * 0.05, L * 0.34, 0, L * 0.22, L * 0.02, 'dark', 10);
    b.sphere(L * 0.04, 0, L * 0.22, -L * 0.17, 'emissive');
    b.box(L * 0.12, L * 0.2, L * 0.34, 0, L * 0.01, L * 0.42, 'secondary');
    b.box(L * 0.14, L * 0.26, L * 0.05, 0, -L * 0.01, L * 0.61, 'dark');
    addGrip(b, c, { z: L * 0.28, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.08, -L * 0.78);
  },

  // 21. Laser cannon — fat cooled barrel, floating focus crystal in a claw.
  'laser-cannon': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.13, L * 0.1, L * 0.62, 0, L * 0.09, -L * 0.32, 'secondary', 14);
    for (let i = 0; i < 3; i++) {
      const ring = b.torus(L * 0.15, L * 0.025, 0, L * 0.09, -L * 0.12 - i * L * 0.16, 'accent', { seg: 20, tubeSeg: 6 });
      b.addCharge(ring, { lift: -L * 0.015, scale: 0.12, spin: i % 2 === 0 ? 2 : -2 });
    }
    b.cylZ(L * 0.1, L * 0.155, L * 0.08, 0, L * 0.09, -L * 0.65, 'steel', 14);
    const crystal = b.octa(L * 0.11, 0, L * 0.09, -L * 0.72, 'emissive');
    b.addCharge(crystal, { lift: 0, scale: 0.25, spin: 3 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + Math.PI / 2;
      b.box(L * 0.025, L * 0.045, L * 0.16, Math.cos(a) * L * 0.14, L * 0.09 + Math.sin(a) * L * 0.14, -L * 0.64, 'dark', {
        rz: a,
      });
    }
    b.box(L * 0.22, L * 0.26, L * 0.4, 0, L * 0.05, L * 0.18, 'primary');
    b.cylX(L * 0.09, L * 0.09, L * 0.14, -L * 0.17, L * 0.03, L * 0.16, 'accent', 12);
    b.cylX(L * 0.09, L * 0.09, L * 0.14, L * 0.17, L * 0.03, L * 0.16, 'accent', 12);
    b.box(L * 0.05, L * 0.025, L * 0.44, 0, L * 0.245, -L * 0.32, 'emissive');
    b.torus(L * 0.09, L * 0.025, 0, L * 0.2, L * 0.22, 'dark', { arc: Math.PI, seg: 14, tubeSeg: 6 });
    b.box(L * 0.1, L * 0.2, L * 0.14, 0, L * 0.02, L * 0.42, 'dark');
    b.box(L * 0.16, L * 0.26, L * 0.05, 0, 0, L * 0.5, 'secondary');
    addGrip(b, c, { z: L * 0.34, y: -L * 0.12, len: L * 0.14 });
    addTriggerGuard(b, c);
    b.box(L * 0.05, L * 0.16, L * 0.06, 0, -L * 0.12, -L * 0.08, 'dark', { rx: 0.1 });
    b.box(L * 0.052, L * 0.06, L * 0.02, 0, -L * 0.14, -L * 0.115, 'accent', { rx: 0.1 });
    b.box(L * 0.02, L * 0.08, L * 0.14, -L * 0.112, L * 0.05, L * 0.18, 'emissive');
    b.box(L * 0.02, L * 0.08, L * 0.14, L * 0.112, L * 0.05, L * 0.18, 'emissive');
    const collar = b.torus(L * 0.17, L * 0.024, 0, L * 0.09, -L * 0.62, 'accent', { seg: 20, tubeSeg: 6 });
    b.addCharge(collar, { lift: -L * 0.05, scale: 0.2, spin: 2.5 });
    b.setMuzzle(0, L * 0.09, -L * 0.84);
  },

  // 22. Minigun — six-barrel rotary cluster, motor housing, drum + feed chute.
  minigun: (b, c) => {
    const L = c.L;
    const spin = b.group('spin', 0, L * 0.07, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      b.cylZ(L * 0.028, L * 0.028, L * 0.62, Math.cos(a) * L * 0.075, Math.sin(a) * L * 0.075, -L * 0.28, 'steel', 8, {
        parent: spin,
      });
    }
    b.cylZ(L * 0.135, L * 0.135, L * 0.045, 0, 0, -L * 0.56, 'dark', 16, { parent: spin });
    b.cylZ(L * 0.135, L * 0.135, L * 0.045, 0, 0, -L * 0.22, 'dark', 16, { parent: spin });
    b.cylZ(L * 0.04, L * 0.04, L * 0.62, 0, 0, -L * 0.24, 'steel', 10, { parent: spin });
    b.addSpin(spin);
    b.box(L * 0.3, L * 0.32, L * 0.3, 0, L * 0.07, L * 0.12, 'primary');
    b.box(L * 0.24, L * 0.26, L * 0.08, 0, L * 0.07, -L * 0.04, 'accent');
    b.cylX(L * 0.2, L * 0.2, L * 0.16, 0, -L * 0.18, L * 0.16, 'secondary', 16);
    b.cylX(L * 0.07, L * 0.07, L * 0.2, 0, -L * 0.18, L * 0.16, 'accent', 12);
    b.tube(
      [
        [L * 0.1, -L * 0.14, L * 0.16],
        [L * 0.2, -L * 0.04, L * 0.14],
        [L * 0.18, L * 0.1, L * 0.1],
        [L * 0.12, L * 0.14, L * 0.08],
      ],
      L * 0.028,
      'dark',
    );
    addGrip(b, c, { z: L * 0.34, y: -L * 0.12 });
    b.torus(L * 0.11, L * 0.025, 0, L * 0.22, L * 0.08, 'dark', { arc: Math.PI, seg: 16, tubeSeg: 6 });
    b.box(L * 0.02, L * 0.05, L * 0.18, -L * 0.152, L * 0.07, L * 0.12, 'emissive');
    b.box(L * 0.02, L * 0.05, L * 0.18, L * 0.152, L * 0.07, L * 0.12, 'emissive');
    addMuzzleRing(b, c, 0, L * 0.07, -L * 0.6, L * 0.15);
    b.setMuzzle(0, L * 0.07, -L * 0.63);
  },

  // 23. Launcher — fat tube with flared rims, ladder sight, rocket nose.
  launcher: (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.13, L * 0.13, L * 0.92, 0, L * 0.08, -L * 0.08, 'primary', 16);
    const rim = b.torus(L * 0.135, L * 0.03, 0, L * 0.08, -L * 0.54, 'accent', { seg: 20, tubeSeg: 6 });
    b.addCharge(rim, { lift: -L * 0.08, scale: 0.15, spin: 2 });
    b.cylZ(L * 0.16, L * 0.13, L * 0.1, 0, L * 0.08, L * 0.42, 'dark', 16);
    b.torus(L * 0.14, L * 0.022, 0, L * 0.08, -L * 0.34, 'accent', { seg: 18, tubeSeg: 6 });
    b.torus(L * 0.14, L * 0.022, 0, L * 0.08, L * 0.14, 'accent', { seg: 18, tubeSeg: 6 });
    b.box(L * 0.2, L * 0.22, L * 0.18, 0, L * 0.04, L * 0.3, 'secondary');
    b.box(L * 0.1, L * 0.2, L * 0.24, 0, 0, L * 0.55, 'secondary', { rx: 0.05 });
    b.box(L * 0.13, L * 0.26, L * 0.05, 0, 0, L * 0.69, 'dark');
    addGrip(b, c, { z: L * 0.24, y: -L * 0.15, len: L * 0.14 });
    addTriggerGuard(b, c, 0, -L * 0.11, L * 0.18);
    b.box(L * 0.05, L * 0.15, L * 0.06, 0, -L * 0.11, -L * 0.12, 'dark');
    b.box(L * 0.052, L * 0.06, L * 0.02, 0, -L * 0.13, -L * 0.155, 'accent');
    b.box(L * 0.04, L * 0.14, L * 0.05, 0, L * 0.25, L * 0.06, 'dark', { rx: -0.2 });
    b.box(L * 0.12, L * 0.035, L * 0.035, 0, L * 0.27, L * 0.05, 'accent');
    b.sphere(L * 0.09, 0, L * 0.08, -L * 0.5, 'emissive', { sz: 0.5 });
    b.box(L * 0.05, L * 0.06, L * 0.2, L * 0.14, L * 0.14, 0, 'dark');
    b.setMuzzle(0, L * 0.08, -L * 0.58);
  },

  // 24. Drum cannon — huge side drum, fat barrel, huge boxy muzzle brake.
  'drum-cannon': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.11, L * 0.11, L * 0.5, 0, L * 0.1, -L * 0.32, 'steel', 14);
    b.box(L * 0.32, L * 0.28, L * 0.18, 0, L * 0.1, -L * 0.62, 'dark');
    b.box(L * 0.34, L * 0.05, L * 0.05, 0, L * 0.1, -L * 0.62, 'accent');
    b.box(L * 0.04, L * 0.2, L * 0.1, -L * 0.18, L * 0.1, -L * 0.62, 'accent');
    b.box(L * 0.04, L * 0.2, L * 0.1, L * 0.18, L * 0.1, -L * 0.62, 'accent');
    const band = b.torus(L * 0.12, L * 0.026, 0, L * 0.1, -L * 0.12, 'accent', { seg: 18, tubeSeg: 6 });
    b.addCharge(band, { lift: -L * 0.06, scale: 0.18, spin: 3 });
    b.box(L * 0.26, L * 0.3, L * 0.4, 0, L * 0.06, L * 0.1, 'primary');
    b.cylX(L * 0.24, L * 0.24, L * 0.2, 0, -L * 0.16, L * 0.1, 'secondary', 18);
    b.cylX(L * 0.07, L * 0.07, L * 0.22, 0, -L * 0.16, L * 0.1, 'accent', 12);
    b.cylX(L * 0.15, L * 0.15, L * 0.02, L * 0.11, -L * 0.16, L * 0.1, 'dark', 14);
    b.box(L * 0.05, L * 0.06, L * 0.14, L * 0.135, L * 0.1, L * 0.08, 'emissive');
    b.torus(L * 0.1, L * 0.025, 0, L * 0.22, L * 0.06, 'dark', { arc: Math.PI, seg: 16, tubeSeg: 6 });
    b.box(L * 0.2, L * 0.3, L * 0.06, 0, L * 0.06, L * 0.37, 'secondary', { rx: -0.15 });
    b.box(L * 0.18, L * 0.16, L * 0.05, 0, -L * 0.02, L * 0.42, 'dark');
    addGrip(b, c, { z: L * 0.26, y: -L * 0.14, len: L * 0.14 });
    addTriggerGuard(b, c, 0, -L * 0.09, L * 0.2);
    b.box(L * 0.06, L * 0.16, L * 0.07, 0, -L * 0.12, -L * 0.1, 'dark', { rx: 0.12 });
    b.box(L * 0.062, L * 0.06, L * 0.02, 0, -L * 0.14, -L * 0.138, 'accent', { rx: 0.12 });
    b.setMuzzle(0, L * 0.1, -L * 0.77);
  },

  // 25. Chain cannon — rotary barrels, exposed side sprocket + chain links, ammo box.
  'chain-cannon': (b, c) => {
    const L = c.L;
    const spin = b.group('spin', 0, L * 0.08, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      b.cylZ(L * 0.027, L * 0.027, L * 0.58, Math.cos(a) * L * 0.08, Math.sin(a) * L * 0.08, -L * 0.3, 'steel', 8, {
        parent: spin,
      });
    }
    b.cylZ(L * 0.14, L * 0.14, L * 0.045, 0, 0, -L * 0.57, 'dark', 16, { parent: spin });
    b.cylZ(L * 0.14, L * 0.14, L * 0.045, 0, 0, -L * 0.26, 'dark', 16, { parent: spin });
    b.cylZ(L * 0.035, L * 0.035, L * 0.5, 0, 0, -L * 0.24, 'accent', 10, { parent: spin });
    b.addSpin(spin);
    b.box(L * 0.34, L * 0.34, L * 0.36, 0, L * 0.08, L * 0.08, 'primary');
    b.cylX(L * 0.14, L * 0.14, L * 0.06, L * 0.2, L * 0.08, L * 0.08, 'accent', 12);
    b.cylX(L * 0.05, L * 0.05, L * 0.08, L * 0.2, L * 0.08, L * 0.08, 'dark', 10);
    b.torus(L * 0.11, L * 0.022, L * 0.23, L * 0.08, L * 0.08, 'dark', { ry: Math.PI / 2, seg: 16, tubeSeg: 6 });
    for (let i = 0; i < 3; i++) {
      b.box(L * 0.04, L * 0.06, L * 0.08, L * 0.17, L * (0.16 + i * 0.06), L * 0.16, 'steel');
    }
    b.box(L * 0.2, L * 0.24, L * 0.26, -L * 0.2, L * 0.02, L * 0.2, 'secondary');
    b.tube(
      [
        [-L * 0.2, L * 0.16, L * 0.2],
        [-L * 0.2, L * 0.3, L * 0.14],
        [-L * 0.12, L * 0.28, L * 0.1],
      ],
      L * 0.03,
      'dark',
    );
    b.cylY(L * 0.04, L * 0.05, L * 0.16, -L * 0.1, L * 0.28, L * 0.14, 'dark', 10);
    b.cylY(L * 0.04, L * 0.05, L * 0.16, L * 0.1, L * 0.28, L * 0.14, 'dark', 10);
    addGrip(b, c, { z: L * 0.34, y: -L * 0.12, len: L * 0.14 });
    b.box(L * 0.22, L * 0.18, L * 0.05, 0, L * 0.14, L * 0.31, 'dark');
    b.box(L * 0.02, L * 0.06, L * 0.16, -L * 0.175, L * 0.08, -L * 0.04, 'emissive');
    b.box(L * 0.02, L * 0.06, L * 0.16, L * 0.175, L * 0.08, -L * 0.04, 'emissive');
    addMuzzleRing(b, c, 0, L * 0.08, -L * 0.62, L * 0.155);
    b.setMuzzle(0, L * 0.08, -L * 0.65);
  },

  // 26. Flamer — twin fuel tanks, nozzle, pilot light, heat shield, hose.
  flamer: (b, c) => {
    const L = c.L;
    b.box(L * 0.18, L * 0.2, L * 0.42, 0, L * 0.06, L * 0.08, 'primary');
    b.cylZ(L * 0.045, L * 0.045, L * 0.34, 0, L * 0.08, -L * 0.3, 'steel', 12);
    b.cylZ(L * 0.045, L * 0.085, L * 0.1, 0, L * 0.08, -L * 0.52, 'dark', 14);
    b.sphere(L * 0.045, L * 0.13, L * 0.02, -L * 0.5, 'emissive');
    b.tube(
      [
        [L * 0.13, L * 0.05, -L * 0.1],
        [L * 0.13, L * 0.03, -L * 0.3],
        [L * 0.13, L * 0.02, -L * 0.47],
      ],
      L * 0.015,
      'accent',
    );
    b.torus(L * 0.085, L * 0.02, 0, L * 0.08, -L * 0.26, 'accent', { seg: 16, tubeSeg: 6 });
    const heat = b.torus(L * 0.085, L * 0.02, 0, L * 0.08, -L * 0.36, 'accent', { seg: 16, tubeSeg: 6 });
    b.addCharge(heat, { lift: -L * 0.03, scale: 0.2, spin: 3 });
    b.capsuleZ(L * 0.085, L * 0.34, -L * 0.09, -L * 0.12, L * 0.2, 'secondary');
    b.capsuleZ(L * 0.085, L * 0.34, L * 0.09, -L * 0.12, L * 0.2, 'secondary');
    b.torus(L * 0.09, L * 0.018, -L * 0.09, -L * 0.12, L * 0.2, 'accent', { seg: 16, tubeSeg: 6 });
    b.torus(L * 0.09, L * 0.018, L * 0.09, -L * 0.12, L * 0.2, 'accent', { seg: 16, tubeSeg: 6 });
    b.tube(
      [
        [L * 0.09, -L * 0.06, -L * 0.02],
        [L * 0.13, -L * 0.02, -L * 0.08],
        [L * 0.09, L * 0.06, -L * 0.14],
      ],
      L * 0.025,
      'dark',
    );
    b.torus(L * 0.055, L * 0.015, L * 0.12, L * 0.06, L * 0.06, 'accent', { ry: Math.PI / 2, seg: 14, tubeSeg: 6 });
    b.box(L * 0.1, L * 0.17, L * 0.24, 0, L * 0.02, L * 0.42, 'secondary');
    b.box(L * 0.12, L * 0.22, L * 0.045, 0, 0, L * 0.56, 'dark');
    addGrip(b, c, { z: L * 0.24, y: -L * 0.11 });
    addTriggerGuard(b, c);
    b.box(L * 0.05, L * 0.14, L * 0.06, 0, -L * 0.1, -L * 0.14, 'dark', { rx: 0.12 });
    addMuzzleRing(b, c, 0, L * 0.08, -L * 0.6, L * 0.085);
    b.setMuzzle(0, L * 0.08, -L * 0.63);
  },

  // 27. Cryo thrower — fat cryo tank, frosted cooling fins, wide bell, prongs.
  'cryo-thrower': (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.22, L * 0.42, 0, L * 0.05, L * 0.08, 'primary');
    b.cylZ(L * 0.07, L * 0.07, L * 0.3, 0, L * 0.08, -L * 0.26, 'steel', 12);
    b.cylZ(L * 0.075, L * 0.14, L * 0.12, 0, L * 0.08, -L * 0.46, 'secondary', 16);
    const lip = b.torus(L * 0.14, L * 0.026, 0, L * 0.08, -L * 0.52, 'accent', { seg: 20, tubeSeg: 6 });
    b.addCharge(lip, { lift: -L * 0.06, scale: 0.3, spin: 3 });
    for (let i = 0; i < 3; i++) {
      const fin = b.torus(L * 0.1, L * 0.02, 0, L * 0.08, -L * 0.18 - i * L * 0.08, i === 1 ? 'emissive' : 'accent', {
        seg: 16,
        tubeSeg: 6,
      });
      if (i === 1) b.addCharge(fin, { lift: 0, scale: 0.15, spin: -2 });
    }
    b.box(L * 0.03, L * 0.03, L * 0.1, -L * 0.09, L * 0.08, -L * 0.58, 'emissive');
    b.box(L * 0.03, L * 0.03, L * 0.1, L * 0.09, L * 0.08, -L * 0.58, 'emissive');
    b.capsuleZ(L * 0.115, L * 0.34, 0, -L * 0.13, L * 0.02, 'secondary');
    b.torus(L * 0.12, L * 0.022, 0, -L * 0.13, -L * 0.02, 'accent', { seg: 18, tubeSeg: 6 });
    b.torus(L * 0.12, L * 0.022, 0, -L * 0.13, L * 0.2, 'accent', { seg: 18, tubeSeg: 6 });
    b.cylY(L * 0.035, L * 0.035, L * 0.08, 0, -L * 0.02, L * 0.3, 'dark', 8);
    b.tube(
      [
        [0, -L * 0.04, L * 0.3],
        [L * 0.11, -L * 0.02, L * 0.2],
        [L * 0.11, L * 0.06, -L * 0.02],
        [L * 0.06, L * 0.06, -L * 0.14],
      ],
      L * 0.028,
      'dark',
    );
    b.cylZ(L * 0.065, L * 0.065, L * 0.24, 0, L * 0.21, L * 0.04, 'accent', 12);
    b.box(L * 0.03, L * 0.02, L * 0.16, 0, L * 0.277, L * 0.04, 'emissive');
    b.box(L * 0.11, L * 0.2, L * 0.3, 0, L * 0.02, L * 0.44, 'secondary');
    b.box(L * 0.13, L * 0.24, L * 0.045, 0, 0, L * 0.62, 'dark');
    addGrip(b, c, { z: L * 0.31, y: -L * 0.14, len: L * 0.15 });
    addTriggerGuard(b, c, 0, -L * 0.09, L * 0.3);
    b.setMuzzle(0, L * 0.08, -L * 0.63);
  },

  // 28. Tesla coil — mast with shrinking coil rings, terminal torus + electrode orbs.
  'tesla-coil': (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.2, L * 0.46, 0, L * 0.02, L * 0.05, 'primary');
    b.cylX(L * 0.08, L * 0.08, L * 0.26, 0, L * 0.02, L * 0.16, 'accent', 12);
    addGrip(b, c, { z: L * 0.28, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.box(L * 0.1, L * 0.18, L * 0.26, 0, L * 0.02, L * 0.4, 'secondary');
    b.box(L * 0.12, L * 0.22, L * 0.045, 0, 0, L * 0.55, 'dark');
    b.cylZ(L * 0.1, L * 0.13, L * 0.5, 0, L * 0.12, -L * 0.08, 'steel', 12);
    const coilR = [0.21, 0.18, 0.155, 0.135];
    for (let i = 0; i < 4; i++) {
      const coil = b.torus(L * coilR[i], L * 0.025, 0, L * 0.12, -L * 0.3 + i * L * 0.1, i % 2 === 1 ? 'emissive' : 'accent', {
        seg: 20,
        tubeSeg: 6,
      });
      if (i >= 2) b.addCharge(coil, { lift: -L * 0.03, scale: 0.2, spin: i % 2 === 0 ? 2.5 : -2.5 });
    }
    const terminal = b.torus(L * 0.24, L * 0.03, 0, L * 0.12, -L * 0.38, 'emissive', { seg: 22, tubeSeg: 6 });
    b.addCharge(terminal, { lift: -L * 0.02, scale: 0.2, spin: 1.5 });
    b.sphere(L * 0.045, 0, L * 0.3, -L * 0.42, 'emissive');
    b.sphere(L * 0.045, -L * 0.12, L * 0.05, -L * 0.42, 'emissive');
    b.sphere(L * 0.045, L * 0.12, L * 0.05, -L * 0.42, 'emissive');
    b.cylZ(L * 0.02, L * 0.02, L * 0.12, 0, L * 0.12, -L * 0.42, 'dark', 8);
    b.setMuzzle(0, L * 0.12, -L * 0.48);
  },

  // 29. Chem sprayer — globe tank with glowing bubbles, fan nozzle, filter, pump.
  'chem-sprayer': (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.22, L * 0.4, 0, L * 0.06, L * 0.08, 'primary');
    b.sphere(L * 0.17, 0, -L * 0.11, L * 0.06, 'secondary', { sz: 1.2 });
    b.torus(L * 0.18, L * 0.022, 0, -L * 0.11, L * 0.06, 'accent', { seg: 20, tubeSeg: 6 });
    b.sphere(L * 0.035, L * 0.08, -L * 0.06, -L * 0.11, 'emissive');
    b.sphere(L * 0.035, -L * 0.09, -L * 0.1, -L * 0.085, 'emissive');
    b.sphere(L * 0.035, 0, -L * 0.21, -L * 0.095, 'emissive');
    b.cylZ(L * 0.055, L * 0.055, L * 0.3, 0, L * 0.09, -L * 0.28, 'steel', 12);
    b.cylZ(L * 0.06, L * 0.12, L * 0.1, 0, L * 0.09, -L * 0.47, 'dark', 14);
    const fan = b.sphere(L * 0.09, 0, L * 0.09, -L * 0.54, 'emissive', { sx: 1.5, sy: 0.35, sz: 0.45 });
    b.addCharge(fan, { lift: -L * 0.02, scale: 0.2, spin: 2 });
    b.cylZ(L * 0.07, L * 0.07, L * 0.2, -L * 0.12, L * 0.06, L * 0.02, 'dark', 10);
    b.cylZ(L * 0.075, L * 0.075, L * 0.03, -L * 0.12, L * 0.06, -L * 0.09, 'accent', 10);
    b.box(L * 0.18, L * 0.05, L * 0.05, 0, L * 0.19, L * 0.16, 'dark');
    b.tube(
      [
        [0, -L * 0.24, 0],
        [0, -L * 0.27, -L * 0.16],
        [0, L * 0.01, -L * 0.3],
        [0, L * 0.06, -L * 0.33],
      ],
      L * 0.03,
      'dark',
    );
    b.cylX(L * 0.05, L * 0.05, L * 0.04, L * 0.115, L * 0.06, L * 0.08, 'accent', 12);
    b.box(L * 0.1, L * 0.18, L * 0.24, 0, L * 0.02, L * 0.38, 'secondary');
    b.box(L * 0.12, L * 0.22, L * 0.045, 0, 0, L * 0.5, 'dark');
    addGrip(b, c, { z: L * 0.3, y: -L * 0.13, len: L * 0.14 });
    addTriggerGuard(b, c, 0, -L * 0.08, L * 0.3);
    b.setMuzzle(0, L * 0.09, -L * 0.6);
  },

  // 30. Gravity gun — emitter orb inside three gravity rings, radial claw prongs, gyros.
  'gravity-gun': (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.22, L * 0.42, 0, L * 0.04, L * 0.14, 'primary');
    b.cylZ(L * 0.08, L * 0.08, L * 0.36, 0, L * 0.08, -L * 0.2, 'secondary', 12);
    const orb = b.sphere(L * 0.085, 0, L * 0.08, -L * 0.4, 'emissive');
    b.addCharge(orb, { lift: 0, scale: 0.25 });
    const ringZ = [-0.36, -0.44, -0.5];
    for (let i = 0; i < 3; i++) {
      const ring = b.torus(L * 0.22, L * 0.022, 0, L * 0.08, L * ringZ[i], i === 1 ? 'emissive' : 'accent', {
        seg: 22,
        tubeSeg: 6,
      });
      b.addCharge(ring, { lift: -L * 0.03, scale: 0.3, spin: i % 2 === 0 ? 3 : -3 });
    }
    b.torus(L * 0.2, L * 0.018, 0, L * 0.06, 0, 'steel', { rx: Math.PI / 2, seg: 22, tubeSeg: 6 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + Math.PI / 2;
      b.box(L * 0.035, L * 0.035, L * 0.24, Math.cos(a) * L * 0.14, L * 0.08 + Math.sin(a) * L * 0.14, -L * 0.34, 'dark', {
        rz: a,
      });
    }
    b.sphere(L * 0.055, -L * 0.14, L * 0.1, L * 0.04, 'accent');
    b.sphere(L * 0.055, L * 0.14, L * 0.1, L * 0.04, 'accent');
    b.cylX(L * 0.025, L * 0.025, L * 0.28, 0, L * 0.1, L * 0.04, 'steel', 8);
    b.cylZ(L * 0.07, L * 0.07, L * 0.14, 0, L * 0.05, L * 0.38, 'accent', 12);
    b.sphere(L * 0.06, 0, L * 0.05, L * 0.46, 'dark');
    addGrip(b, c, { z: L * 0.24, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.box(L * 0.05, L * 0.13, L * 0.06, 0, -L * 0.05, -L * 0.08, 'dark', { rx: 0.12 });
    b.setMuzzle(0, L * 0.08, -L * 0.54);
  },

  // 31. Chrono device — side clock dial with spinning hands, orbit rings, lens bell.
  'chrono-device': (b, c) => {
    const L = c.L;
    b.box(L * 0.2, L * 0.22, L * 0.36, 0, L * 0.05, L * 0.12, 'primary');
    b.cylZ(L * 0.1, L * 0.12, L * 0.3, 0, L * 0.08, -L * 0.18, 'secondary', 12);
    b.cylZ(L * 0.12, L * 0.16, L * 0.1, 0, L * 0.08, -L * 0.38, 'steel', 14);
    b.cylZ(L * 0.13, L * 0.13, L * 0.02, 0, L * 0.08, -L * 0.435, 'emissive', 14);
    const orbitA = b.torus(L * 0.19, L * 0.02, 0, L * 0.08, -L * 0.2, 'accent', { seg: 20, tubeSeg: 6 });
    b.addCharge(orbitA, { lift: -L * 0.02, scale: 0.25, spin: 2.5 });
    const orbitB = b.torus(L * 0.16, L * 0.02, 0, L * 0.08, -L * 0.3, 'emissive', { seg: 20, tubeSeg: 6 });
    b.addCharge(orbitB, { lift: -L * 0.03, scale: 0.25, spin: -3 });
    b.cylX(L * 0.13, L * 0.13, L * 0.035, -L * 0.12, L * 0.1, L * 0.08, 'accent', 18);
    b.cylX(L * 0.105, L * 0.105, L * 0.04, -L * 0.14, L * 0.1, L * 0.08, 'dark', 18);
    const hourHand = b.hand(L * 0.07, L * 0.02, L * 0.012, -L * 0.165, L * 0.1, L * 0.08, 'emissive', 0.6);
    const minuteHand = b.hand(L * 0.1, L * 0.016, L * 0.012, -L * 0.165, L * 0.1, L * 0.08, 'steel', -1.7);
    b.addClockHand(hourHand, 0.6, 0.6);
    b.addClockHand(minuteHand, -1.7, 2.4);
    b.sphere(L * 0.04, -L * 0.17, L * 0.1, L * 0.08, 'accent');
    b.octa(L * 0.055, 0, L * 0.22, L * 0.06, 'emissive');
    b.torus(L * 0.05, L * 0.014, 0, L * 0.17, L * 0.06, 'accent', { rx: Math.PI / 2, seg: 14, tubeSeg: 6 });
    b.torus(L * 0.06, L * 0.018, L * 0.12, L * 0.05, L * 0.16, 'accent', { ry: Math.PI / 2, seg: 14, tubeSeg: 6 });
    b.box(L * 0.11, L * 0.2, L * 0.28, 0, L * 0.02, L * 0.42, 'secondary');
    b.box(L * 0.13, L * 0.24, L * 0.045, 0, 0, L * 0.58, 'dark');
    addGrip(b, c, { z: L * 0.28, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.08, -L * 0.47);
  },

  // 32. Quantum rifle — four long emitter prongs around a floating octahedron + orbits.
  'quantum-rifle': (b, c) => {
    const L = c.L;
    b.box(L * 0.16, L * 0.2, L * 0.46, 0, L * 0.05, L * 0.08, 'primary');
    b.cylZ(L * 0.06, L * 0.06, L * 0.36, 0, L * 0.08, -L * 0.2, 'secondary', 12);
    for (let i = 0; i < 2; i++) {
      b.torus(L * 0.12, L * 0.022, 0, L * 0.08, -L * 0.1 - i * L * 0.14, 'accent', { seg: 18, tubeSeg: 6 });
    }
    b.box(L * 0.03, L * 0.035, L * 0.42, -L * 0.155, L * 0.08, -L * 0.44, 'steel');
    b.box(L * 0.03, L * 0.035, L * 0.42, L * 0.155, L * 0.08, -L * 0.44, 'steel');
    b.box(L * 0.035, L * 0.03, L * 0.42, 0, L * 0.235, -L * 0.44, 'steel');
    b.box(L * 0.035, L * 0.03, L * 0.42, 0, -L * 0.075, -L * 0.44, 'steel');
    const crystal = b.octa(L * 0.1, 0, L * 0.08, -L * 0.46, 'emissive');
    b.addCharge(crystal, { lift: 0, scale: 0.25, spin: 3 });
    const orbitA = b.torus(L * 0.15, L * 0.016, 0, L * 0.08, -L * 0.46, 'emissive', { rx: Math.PI / 2, seg: 22, tubeSeg: 6 });
    b.addCharge(orbitA, { lift: 0, scale: 0.2, spin: 4 });
    const orbitB = b.torus(L * 0.15, L * 0.016, 0, L * 0.08, -L * 0.46, 'accent', { ry: Math.PI / 2, seg: 22, tubeSeg: 6 });
    b.addCharge(orbitB, { lift: 0, scale: 0.2, spin: -4 });
    b.sphere(L * 0.07, -L * 0.13, L * 0.08, L * 0.06, 'accent');
    b.sphere(L * 0.07, L * 0.13, L * 0.08, L * 0.06, 'accent');
    b.cylX(L * 0.02, L * 0.02, L * 0.26, 0, L * 0.08, L * 0.06, 'steel', 8);
    b.box(L * 0.035, L * 0.05, L * 0.34, -L * 0.07, L * 0.07, L * 0.42, 'secondary');
    b.box(L * 0.035, L * 0.05, L * 0.34, L * 0.07, L * 0.07, L * 0.42, 'secondary');
    b.box(L * 0.18, L * 0.18, L * 0.045, 0, L * 0.05, L * 0.58, 'dark');
    addGrip(b, c, { z: L * 0.26, y: -L * 0.09 });
    addTriggerGuard(b, c);
    const ring = b.torus(L * 0.18, L * 0.02, 0, L * 0.08, -L * 0.56, 'accent', { seg: 22, tubeSeg: 6 });
    b.addCharge(ring, { lift: -L * 0.04, scale: 0.15, spin: 2 });
    b.setMuzzle(0, L * 0.08, -L * 0.7);
  },

  // 33. Vault cannon — giant round vault door with spoked wheel, bolts, protruding bore.
  'vault-cannon': (b, c) => {
    const L = c.L;
    b.box(L * 0.34, L * 0.34, L * 0.46, 0, L * 0.06, L * 0.12, 'primary');
    b.cylZ(L * 0.26, L * 0.26, L * 0.07, 0, L * 0.06, -L * 0.2, 'steel', 20);
    const rim = b.torus(L * 0.255, L * 0.025, 0, L * 0.06, -L * 0.235, 'accent', { seg: 24, tubeSeg: 6 });
    b.addCharge(rim, { lift: -L * 0.05, scale: 0.12, spin: 1.5 });
    b.torus(L * 0.14, L * 0.025, 0, L * 0.06, -L * 0.255, 'accent', { seg: 20, tubeSeg: 6 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI;
      b.box(L * 0.03, L * 0.26, L * 0.02, 0, L * 0.06, -L * 0.255, 'dark', { rz: a });
    }
    b.cylZ(L * 0.075, L * 0.075, L * 0.3, 0, L * 0.06, -L * 0.42, 'steel', 14);
    const muzzleRing = b.torus(L * 0.09, L * 0.022, 0, L * 0.06, -L * 0.56, 'emissive', { seg: 18, tubeSeg: 6 });
    b.addCharge(muzzleRing, { lift: -L * 0.05, scale: 0.3, spin: 3 });
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i / 4) * TAU;
      b.sphere(L * 0.035, Math.cos(a) * L * 0.2, L * 0.06 + Math.sin(a) * L * 0.2, -L * 0.24, 'dark');
    }
    b.cylY(L * 0.03, L * 0.03, L * 0.12, -L * 0.19, L * 0.06 - L * 0.13, -L * 0.24, 'dark', 8);
    b.cylY(L * 0.03, L * 0.03, L * 0.12, -L * 0.19, L * 0.06 + L * 0.13, -L * 0.24, 'dark', 8);
    b.cylZ(L * 0.06, L * 0.06, L * 0.04, L * 0.15, L * 0.19, -L * 0.255, 'emissive', 12);
    b.box(L * 0.24, L * 0.26, L * 0.06, 0, L * 0.06, L * 0.37, 'secondary');
    b.cylX(L * 0.03, L * 0.03, L * 0.24, 0, L * 0.06, L * 0.42, 'accent', 10);
    addGrip(b, c, { z: L * 0.24, y: -L * 0.14, len: L * 0.13 });
    addTriggerGuard(b, c, 0, -L * 0.13, L * 0.23);
    b.box(L * 0.06, L * 0.15, L * 0.07, 0, -L * 0.27, -L * 0.2, 'dark');
    b.setMuzzle(0, L * 0.06, -L * 0.62);
  },

  // 34. Monument gun — tapering square obelisk with pyramid tip, torch and flanking columns.
  'monument-gun': (b, c) => {
    const L = c.L;
    b.cylZ(L * 0.13, L * 0.09, L * 0.9, 0, L * 0.1, -L * 0.18, 'primary', 4, { rz: Math.PI / 4 });
    b.cylZ(L * 0.085, L * 0.003, L * 0.2, 0, L * 0.1, -L * 0.73, 'accent', 4, { rz: Math.PI / 4 });
    b.box(L * 0.3, L * 0.28, L * 0.26, 0, L * 0.08, L * 0.22, 'secondary');
    b.box(L * 0.24, L * 0.22, L * 0.08, 0, L * 0.1, -L * 0.04, 'accent');
    b.box(L * 0.03, L * 0.02, L * 0.7, 0, L * 0.235, -L * 0.18, 'accent');
    b.box(L * 0.02, L * 0.03, L * 0.7, -L * 0.135, L * 0.1, -L * 0.18, 'accent');
    b.box(L * 0.02, L * 0.03, L * 0.7, L * 0.135, L * 0.1, -L * 0.18, 'accent');
    const band = b.torus(L * 0.14, L * 0.028, 0, L * 0.1, -L * 0.42, 'accent', { seg: 18, tubeSeg: 6 });
    b.addCharge(band, { lift: -L * 0.04, scale: 0.2, spin: 2 });
    b.cylY(L * 0.07, L * 0.05, L * 0.08, 0, L * 0.25, L * 0.06, 'accent', 12);
    b.sphere(L * 0.07, 0, L * 0.35, L * 0.06, 'emissive', { sy: 1.4 });
    b.cylZ(L * 0.03, L * 0.03, L * 0.36, -L * 0.13, -L * 0.06, -L * 0.08, 'steel', 10);
    b.cylZ(L * 0.03, L * 0.03, L * 0.36, L * 0.13, -L * 0.06, -L * 0.08, 'steel', 10);
    b.box(L * 0.16, L * 0.22, L * 0.3, 0, L * 0.02, L * 0.48, 'secondary');
    b.box(L * 0.2, L * 0.26, L * 0.05, 0, L * 0.02, L * 0.65, 'dark');
    addGrip(b, c, { z: L * 0.3, y: -L * 0.1 });
    addTriggerGuard(b, c);
    b.setMuzzle(0, L * 0.1, -L * 0.87);
  },

  // 35. Eagle launcher — spread feathered wings, white head + beak, tail fan, wing pods.
  'eagle-launcher': (b, c) => {
    const L = c.L;
    b.capsuleZ(L * 0.13, L * 0.34, 0, L * 0.08, L * 0.08, 'primary');
    b.sphere(L * 0.15, 0, L * 0.06, -L * 0.14, 'secondary', { sz: 0.9 });
    b.sphere(L * 0.11, 0, L * 0.2, -L * 0.3, 'secondary');
    b.cylZ(L * 0.055, L * 0.003, L * 0.14, 0, L * 0.19, -L * 0.44, 'accent', 10);
    b.sphere(L * 0.022, -L * 0.095, L * 0.225, -L * 0.33, 'emissive');
    b.sphere(L * 0.022, L * 0.095, L * 0.225, -L * 0.33, 'emissive');
    for (const s of [-1, 1]) {
      const wing = b.group(s < 0 ? 'wing-left' : 'wing-right', s * L * 0.1, L * 0.12, L * 0.02);
      b.box(L * 0.42, L * 0.035, L * 0.26, s * L * 0.27, 0, 0, 'primary', { parent: wing });
      b.box(L * 0.4, L * 0.028, L * 0.2, s * L * 0.65, 0, L * 0.04, 'primary', { parent: wing });
      b.box(L * 0.16, L * 0.022, L * 0.07, s * L * 0.86, 0, -L * 0.06, 'secondary', { parent: wing });
      b.box(L * 0.16, L * 0.022, L * 0.07, s * L * 0.86, 0, L * 0.09, 'secondary', { parent: wing });
      b.cylZ(L * 0.06, L * 0.06, L * 0.34, s * L * 0.42, -L * 0.07, L * 0.02, 'dark', 10, { parent: wing });
      b.torus(L * 0.06, L * 0.018, s * L * 0.42, -L * 0.07, -L * 0.155, 'accent', { seg: 14, tubeSeg: 6, parent: wing });
    }
    b.box(L * 0.1, L * 0.03, L * 0.24, -L * 0.07, L * 0.06, L * 0.46, 'secondary', { ry: -0.3 });
    b.box(L * 0.1, L * 0.03, L * 0.24, L * 0.07, L * 0.06, L * 0.46, 'secondary', { ry: 0.3 });
    b.box(L * 0.11, L * 0.03, L * 0.26, 0, L * 0.06, L * 0.48, 'secondary');
    b.sphere(L * 0.05, -L * 0.1, -L * 0.04, -L * 0.1, 'accent');
    b.sphere(L * 0.05, L * 0.1, -L * 0.04, -L * 0.1, 'accent');
    b.cylZ(L * 0.075, L * 0.075, L * 0.5, 0, -L * 0.12, -L * 0.08, 'secondary', 12);
    addMuzzleRing(b, c, 0, -L * 0.12, -L * 0.35, L * 0.085);
    b.setMuzzle(0, -L * 0.12, -L * 0.53);
  },

  // 36. Dispenser — cabinet with glowing display, gumball globe, triple nozzles, tray, crank.
  dispenser: (b, c) => {
    const L = c.L;
    b.box(L * 0.34, L * 0.3, L * 0.44, 0, L * 0.08, L * 0.06, 'primary');
    b.box(L * 0.24, L * 0.13, L * 0.02, 0, L * 0.11, -L * 0.165, 'emissive');
    b.box(L * 0.05, L * 0.07, L * 0.02, L * 0.11, L * 0.09, -L * 0.168, 'dark');
    b.sphere(L * 0.16, 0, L * 0.3, L * 0.08, 'accent');
    b.torus(L * 0.14, L * 0.02, 0, L * 0.245, L * 0.08, 'dark', { rx: Math.PI / 2, seg: 18, tubeSeg: 6 });
    for (const x of [-0.09, 0, 0.09]) {
      b.cylZ(L * 0.045, L * 0.035, L * 0.16, L * x, -L * 0.09, -L * 0.16, 'steel', 10);
      b.cylZ(L * 0.035, L * 0.06, L * 0.05, L * x, -L * 0.09, -L * 0.265, 'accent', 10);
    }
    b.box(L * 0.3, L * 0.025, L * 0.14, 0, -L * 0.15, -L * 0.2, 'secondary', { rx: 0.15 });
    b.cylX(L * 0.05, L * 0.05, L * 0.05, L * 0.2, L * 0.08, L * 0.02, 'accent', 10);
    b.box(L * 0.03, L * 0.12, L * 0.035, L * 0.235, L * 0.02, L * 0.02, 'dark', { rz: -0.4 });
    b.box(L * 0.16, L * 0.2, L * 0.14, 0, L * 0.06, L * 0.32, 'secondary');
    b.box(L * 0.18, L * 0.24, L * 0.04, 0, L * 0.04, L * 0.41, 'dark');
    addGrip(b, c, { z: L * 0.22, y: -L * 0.14, len: L * 0.15 });
    addTriggerGuard(b, c, 0, -L * 0.08, L * 0.22);
    b.setMuzzle(0, -L * 0.09, -L * 0.32);
  },

  // 37. GDP cannon — giant globe with continents + armillary rings, protruding cannon, money stacks.
  'gdp-cannon': (b, c) => {
    const L = c.L;
    b.sphere(L * 0.26, 0, L * 0.1, -L * 0.14, 'primary');
    b.sphere(L * 0.09, L * 0.1125, L * 0.225, -L * 0.325, 'accent', { sx: 1.15, sy: 0.6, sz: 0.5 });
    b.sphere(L * 0.08, -L * 0.175, L * 0.1375, -L * 0.315, 'accent', { sx: 0.6, sy: 1.0, sz: 0.5 });
    b.sphere(L * 0.07, L * 0.013, L * 0.314, -L * 0.271, 'accent', { sx: 1.3, sy: 0.4, sz: 0.6 });
    const equator = b.torus(L * 0.275, L * 0.018, 0, L * 0.1, -L * 0.14, 'accent', { rx: Math.PI / 2, seg: 24, tubeSeg: 6 });
    b.addCharge(equator, { lift: 0, scale: 0.1, spin: 2 });
    const meridian = b.torus(L * 0.275, L * 0.018, 0, L * 0.1, -L * 0.14, 'accent', { ry: Math.PI / 2, seg: 24, tubeSeg: 6 });
    b.addCharge(meridian, { lift: 0, scale: 0.1, spin: -2 });
    b.cylZ(L * 0.095, L * 0.085, L * 0.34, 0, L * 0.1, -L * 0.46, 'steel', 14);
    b.cylZ(L * 0.13, L * 0.13, L * 0.1, 0, L * 0.1, -L * 0.64, 'dark', 16);
    const muzzleRing = b.torus(L * 0.14, L * 0.026, 0, L * 0.1, -L * 0.695, 'emissive', { seg: 20, tubeSeg: 6 });
    b.addCharge(muzzleRing, { lift: -L * 0.05, scale: 0.3, spin: 3 });
    b.box(L * 0.16, L * 0.1, L * 0.3, 0, -L * 0.12, -L * 0.12, 'dark');
    b.box(L * 0.04, L * 0.24, L * 0.1, -L * 0.22, 0, -L * 0.12, 'secondary');
    b.box(L * 0.04, L * 0.24, L * 0.1, L * 0.22, 0, -L * 0.12, 'secondary');
    b.box(L * 0.26, L * 0.28, L * 0.44, 0, L * 0.06, L * 0.16, 'secondary');
    b.box(L * 0.3, L * 0.32, L * 0.05, 0, L * 0.06, L * 0.03, 'accent');
    b.box(L * 0.3, L * 0.32, L * 0.05, 0, L * 0.06, L * 0.28, 'accent');
    b.box(L * 0.12, L * 0.05, L * 0.08, -L * 0.06, L * 0.245, L * 0.14, 'accent');
    b.box(L * 0.1, L * 0.07, L * 0.08, L * 0.07, L * 0.255, L * 0.14, 'accent');
    b.box(L * 0.2, L * 0.025, L * 0.04, 0, L * 0.305, L * 0.14, 'emissive');
    b.box(L * 0.12, L * 0.2, L * 0.28, 0, L * 0.02, L * 0.44, 'secondary');
    b.box(L * 0.14, L * 0.24, L * 0.05, 0, 0, L * 0.6, 'dark');
    addGrip(b, c, { z: L * 0.34, y: -L * 0.12, len: L * 0.14 });
    addTriggerGuard(b, c, 0, -L * 0.13, L * 0.3);
    b.setMuzzle(0, L * 0.1, -L * 0.76);
  },
};

// ---------------------------------------------------------------------------
// Appearance engine — procedural DataTextures (no canvas / DOM dependency)
// ---------------------------------------------------------------------------

const SURFACE_TEX_SIZE = 64;

interface FinishConfig {
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  iridescence: number;
  envMapIntensity: number;
  darkRoughness: number;
  darkMetalness: number;
  steelRoughness: number;
  steelMetalness: number;
}

const FINISH_CONFIG: Record<PaintFinish, FinishConfig> = {
  matte: {
    roughness: 0.85,
    metalness: 0,
    clearcoat: 0,
    clearcoatRoughness: 0.2,
    iridescence: 0,
    envMapIntensity: 0.45,
    darkRoughness: 0.9,
    darkMetalness: 0.12,
    steelRoughness: 0.45,
    steelMetalness: 0.55,
  },
  metallic: {
    roughness: 0.35,
    metalness: 0.85,
    clearcoat: 0.2,
    clearcoatRoughness: 0.25,
    iridescence: 0,
    envMapIntensity: 1.1,
    darkRoughness: 0.5,
    darkMetalness: 0.6,
    steelRoughness: 0.3,
    steelMetalness: 0.9,
  },
  pearlescent: {
    roughness: 0.26,
    metalness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.14,
    iridescence: 0.9,
    envMapIntensity: 1.2,
    darkRoughness: 0.4,
    darkMetalness: 0.3,
    steelRoughness: 0.28,
    steelMetalness: 0.85,
  },
  chrome: {
    roughness: 0.12,
    metalness: 1,
    clearcoat: 0.35,
    clearcoatRoughness: 0.08,
    iridescence: 0,
    envMapIntensity: 1.6,
    darkRoughness: 0.2,
    darkMetalness: 1,
    steelRoughness: 0.12,
    steelMetalness: 1,
  },
  carbon: {
    roughness: 0.42,
    metalness: 0.35,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
    iridescence: 0,
    envMapIntensity: 0.9,
    darkRoughness: 0.5,
    darkMetalness: 0.3,
    steelRoughness: 0.3,
    steelMetalness: 0.85,
  },
  neon: {
    roughness: 0.38,
    metalness: 0.25,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
    iridescence: 0,
    envMapIntensity: 0.7,
    darkRoughness: 0.6,
    darkMetalness: 0.2,
    steelRoughness: 0.35,
    steelMetalness: 0.7,
  },
};

function makeDataTexture(
  rgba: Uint8Array,
  size: number,
  name: string,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  tex.name = name;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function eagleMask(x: number, y: number, size: number): boolean {
  const s = ((x + 0.5) / size) * 2 - 1;
  const t = ((y + 0.5) / size) * 2 - 1;
  const ax = Math.abs(s);
  // body
  if ((s / 0.085) ** 2 + ((t - 0.08) / 0.34) ** 2 < 1) return true;
  // head + hooked beak pointing right
  if (s * s + (t + 0.3) ** 2 < 0.1 * 0.1) return true;
  if (s > 0 && s < 0.2 && Math.abs(t + 0.3 + (s - 0.02) * 0.55) < 0.035 * (1 - s / 0.22)) return true;
  // spread wings swept upward, scalloped trailing edge
  if (ax > 0.06 && ax < 0.95) {
    const yc = -0.04 - 0.4 * ax;
    const hw = 0.14 * (1 - ax * 0.45);
    const scallop = 0.035 * Math.max(0, Math.sin(ax * 34));
    if (t > yc - hw && t < yc + hw - scallop) return true;
  }
  // tail fan
  if (t > 0.34 && t < 0.72) {
    const k = (t - 0.34) / 0.38;
    if (ax < 0.04 + 0.22 * k) return true;
  }
  return false;
}

function patternLuminance(pattern: PaintPattern, x: number, y: number, size: number): number {
  switch (pattern) {
    case 'stripes': {
      return (x + y) % 20 < 8 ? 82 : 255;
    }
    case 'stars': {
      const cell = size / 4;
      const cx = (x % cell) - cell / 2 + 0.5;
      const cy = (y % cell) - cell / 2 + 0.5;
      const r = Math.hypot(cx, cy);
      const R = cell * 0.42;
      const a = Math.atan2(cy, cx);
      const starR = R * (0.44 + 0.56 * Math.pow(Math.abs(Math.cos(2.5 * a)), 0.55));
      return r < starR ? 255 : 148;
    }
    case 'camo': {
      const n =
        Math.sin(x * 0.19 + 1.3) * Math.cos(y * 0.17 - 0.4) +
        0.6 * Math.sin((x + y) * 0.11 + 2.1) +
        0.35 * Math.cos((x - y) * 0.27);
      return n > 0.55 ? 58 : n > 0.05 ? 120 : n > -0.5 ? 188 : 242;
    }
    case 'eagle':
      return eagleMask(x, y, size) ? 40 : 214;
    case 'flames': {
      const fb = 1 - (y + 0.5) / size;
      const hgt =
        0.24 + 0.2 * Math.sin(x * 0.32 + 0.5) + 0.14 * Math.sin(x * 0.77 + 1.9) + 0.08 * Math.sin(x * 1.7);
      if (fb < hgt * 0.52) return 255;
      if (fb < hgt + 0.05 * Math.sin(x * 1.1 + y * 0.3)) return 212;
      return 74;
    }
    case 'halftone': {
      const gx = (x % 6) - 2.5;
      const gy = (y % 6) - 2.5;
      const r = Math.hypot(gx, gy);
      const scale = 0.15 + 0.75 * ((x + y) / (size * 2 - 2));
      const radius = 0.55 + scale * 2.35;
      return r < radius ? 58 : 230;
    }
    case 'grid': {
      if (x % 32 < 2 || y % 32 < 2) return 42;
      if (x % 10 < 2 || y % 10 < 2) return 92;
      return 228;
    }
    case 'lightning': {
      const bx = 32 + 11 * Math.sin(y * 0.31) + 5 * Math.sin(y * 0.83 + 1.3);
      const d = Math.abs(x - bx);
      if (d < 2.2) return 255;
      if (d < 4.4) return 180;
      if (y >= 26 && y < 58) {
        const bx2 = 32 + 11 * Math.sin(26 * 0.31) + 5 * Math.sin(26 * 0.83 + 1.3) + (y - 26) * 0.9;
        const d2 = Math.abs(x - bx2);
        if (d2 < 1.4) return 240;
        if (d2 < 2.8) return 150;
      }
      return 84;
    }
    default:
      return 255;
  }
}

function makeSurfaceTexture(pattern: PaintPattern, wear: number, seed: number): THREE.DataTexture {
  const SIZE = SURFACE_TEX_SIZE;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const lum = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      lum[y * SIZE + x] = pattern === 'none' ? 255 : patternLuminance(pattern, x, y, SIZE);
    }
  }
  if (wear > 0.015) {
    const rng = mulberry32(seed ^ 0x51ed270b);
    const count = Math.round(4 + wear * 26);
    for (let i = 0; i < count; i++) {
      const x0 = rng() * SIZE;
      const y0 = rng() * SIZE;
      const ang = rng() * Math.PI;
      const len = (5 + rng() * 16) * (0.6 + wear * 0.8);
      const target = rng() < 0.62 ? 255 : 46;
      const strength = 0.35 + rng() * 0.55 * (0.5 + wear * 0.5);
      const thick = rng() < 0.3 ? 2 : 1;
      const steps = Math.ceil(len * 1.5);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const cx = x0 + Math.cos(ang) * len * t;
        const cy = y0 + Math.sin(ang) * len * t;
        for (let ox = 0; ox < thick; ox++) {
          for (let oy = 0; oy < thick; oy++) {
            const px = (((Math.floor(cx) + ox) % SIZE) + SIZE) % SIZE;
            const py = (((Math.floor(cy) + oy) % SIZE) + SIZE) % SIZE;
            const idx = py * SIZE + px;
            lum[idx] += (target - lum[idx]) * strength;
          }
        }
      }
    }
  }
  for (let i = 0; i < SIZE * SIZE; i++) {
    const v = clamp(Math.round(lum[i]), 0, 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const directional = pattern === 'stripes' || pattern === 'flames' || pattern === 'lightning';
  return makeDataTexture(
    data,
    SIZE,
    `weapon-surface-${pattern}-${Math.round(wear * 100)}`,
    true,
    directional ? 3 : 2,
    directional ? 1 : 2,
  );
}

function makeCarbonTexture(): THREE.DataTexture {
  const SIZE = 16;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const twill = ((Math.floor(x / 2) + Math.floor(y / 2)) & 1) === 0;
      const fine = ((x & 1) ^ (y & 1)) === 0;
      const v = twill ? (fine ? 80 : 105) : fine ? 175 : 205;
      const idx = (y * SIZE + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return makeDataTexture(data, SIZE, 'weapon-carbon-weave', false, 6, 6);
}

// ---------------------------------------------------------------------------
// User data shape stored on the model group
// ---------------------------------------------------------------------------

interface WeaponUserData {
  [key: string]: unknown;
  weaponId: string;
  weaponName: string;
  family: string;
  rarity: string;
  silhouette: WeaponSilhouette;
  designLength: number;
  baseScale: number;
  length: number;
  muzzle: THREE.Vector3;
  materials: THREE.MeshStandardMaterial[];
  regions: Record<Region, THREE.MeshStandardMaterial>;
  paintMaterials: Record<'primary' | 'secondary' | 'accent', THREE.MeshPhysicalMaterial>;
  baseAppearance: WeaponAppearance;
  appearance: WeaponAppearance;
  emissiveBase: number;
  emissiveColor: THREE.Color;
  accentEmissiveBase: number;
  accentEmissiveColor: THREE.Color;
  reactive: boolean;
  bounds: { min: THREE.Vector3; max: THREE.Vector3 };
  kick: THREE.Group;
  charge: ChargeAnim[];
  spinObjects: THREE.Object3D[];
  clockHands: ClockHandAnim[];
  anim: { clock: number; recoil: number; spin: number; firing: number; charge: number };
  modulesApplied: ModuleKind[];
  moduleGroups: Record<ModuleKind, ModuleRecord | null>;
  modSig: Record<ModuleKind, string>;
  surfaceTexture: THREE.DataTexture | null;
  surfaceSig: string;
  carbonTexture: THREE.Texture | null;
  textures: THREE.Texture[];
  ownedGeometries: THREE.BufferGeometry[];
  meshCount: number;
  disposed: boolean;
}

type PrepareFunction = (group: THREE.Group, appearance: WeaponAppearance | Partial<WeaponAppearance>) => void;

// ---------------------------------------------------------------------------
// Module kit + builders (charm / decal / holo / lighting / housing)
// ---------------------------------------------------------------------------

interface ModuleKit {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
  mesh: (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x?: number,
    y?: number,
    z?: number,
    rx?: number,
    ry?: number,
    rz?: number,
    sx?: number,
    sy?: number,
    sz?: number,
  ) => THREE.Mesh;
}

function createModuleKit(kind: ModuleKind, id: string, x = 0, y = 0, z = 0): ModuleKit {
  const group = new THREE.Group();
  group.name = `module:${kind}`;
  group.position.set(x, y, z);
  group.userData.moduleKind = kind;
  group.userData.moduleId = id;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const mesh: ModuleKit['mesh'] = (geo, mat, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    m.name = `module-${kind}-part`;
    group.add(m);
    return m;
  };
  return { group, geometries, materials, textures, mesh };
}

function kitStandard(
  kit: ModuleKit,
  color: string | number,
  roughness = 0.45,
  metalness = 0.35,
  emissive: string | number = 0x000000,
  emissiveIntensity = 0,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity });
  mat.name = 'module-material';
  kit.materials.push(mat);
  return mat;
}

function kitBox(
  kit: ModuleKit,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const g = new THREE.BoxGeometry(w, h, d);
  g.name = 'module-box';
  kit.geometries.push(g);
  return kit.mesh(g, mat, x, y, z, rx, ry, rz);
}

function buildCharmModule(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, id: string, L: number): ModuleKit {
  const anchorX = bounds.min.x - Math.max(L * 0.02, 0.008);
  const anchorY = bounds.min.y + (bounds.max.y - bounds.min.y) * 0.55;
  const anchorZ = bounds.max.z * 0.45;
  const kit = createModuleKit('charm', id, anchorX, anchorY, anchorZ);
  const h = hashString(id);
  const palette = ['#ffd24a', '#ff5d5d', '#5ee7ff', '#b48cff', '#8dff7a', '#ffffff', '#ff9f43', '#ff7ad9'];
  const c1 = palette[h % palette.length];
  const c2 = palette[(h >>> 3) % palette.length];
  const u = Math.max(L * 0.052, 0.018);
  const chainLen = Math.max(L * 0.1, 0.04);
  const dark = kitStandard(kit, '#3a3f47', 0.4, 0.85);
  const gold = kitStandard(kit, c1, 0.3, 0.75, c1, 0.12);
  const accent = kitStandard(kit, c2, 0.35, 0.6, c2, 0.1);
  const white = kitStandard(kit, '#f3efe4', 0.5, 0.15);

  // Hook loop + chain.
  const hookG = new THREE.TorusGeometry(u * 0.42, u * 0.13, 6, 12);
  hookG.name = 'module-charm-hook';
  kit.geometries.push(hookG);
  kit.mesh(hookG, dark, 0, 0, 0, 0, Math.PI / 2, 0);
  const chainG = new THREE.CylinderGeometry(u * 0.1, u * 0.1, chainLen, 6);
  chainG.name = 'module-charm-chain';
  kit.geometries.push(chainG);
  kit.mesh(chainG, dark, 0, -chainLen / 2, 0);

  const drop = -chainLen - u * 1.1;
  const variant = (h >>> 5) % 6;
  if (variant === 0) {
    // Star
    const g = new THREE.OctahedronGeometry(u * 1.15, 0);
    kit.geometries.push(g);
    kit.mesh(g, gold, 0, drop, 0);
  } else if (variant === 1) {
    // Spread-eagle
    const bodyG = new THREE.SphereGeometry(u * 0.55, 8, 6);
    kit.geometries.push(bodyG);
    kit.mesh(bodyG, white, 0, drop, 0, 0, 0, 0, 1, 1.5, 0.8);
    const wingG = new THREE.BoxGeometry(u * 1.5, u * 0.28, u * 0.7);
    kit.geometries.push(wingG);
    kit.mesh(wingG, gold, -u * 0.85, drop + u * 0.1, 0, 0, 0, 0.3);
    kit.mesh(wingG, gold, u * 0.85, drop + u * 0.1, 0, 0, 0, -0.3);
  } else if (variant === 2) {
    // Skull
    const skullG = new THREE.SphereGeometry(u * 0.85, 10, 8);
    kit.geometries.push(skullG);
    kit.mesh(skullG, white, 0, drop, 0);
    const jawG = new THREE.BoxGeometry(u * 0.8, u * 0.55, u * 0.65);
    kit.geometries.push(jawG);
    kit.mesh(jawG, white, 0, drop - u * 0.85, 0);
    const eyeG = new THREE.SphereGeometry(u * 0.2, 6, 5);
    kit.geometries.push(eyeG);
    kit.mesh(eyeG, accent, -u * 0.32, drop + u * 0.1, -u * 0.72);
    kit.mesh(eyeG, accent, u * 0.32, drop + u * 0.1, -u * 0.72);
  } else if (variant === 3) {
    // Lucky dice
    const dieG = new THREE.BoxGeometry(u * 1.3, u * 1.3, u * 1.3);
    kit.geometries.push(dieG);
    kit.mesh(dieG, white, 0, drop, 0, 0.3, 0.5, 0.2);
    const pipG = new THREE.SphereGeometry(u * 0.18, 6, 5);
    kit.geometries.push(pipG);
    kit.mesh(pipG, gold, 0, drop + u * 0.6, 0);
    kit.mesh(pipG, accent, -u * 0.42, drop - u * 0.42, 0.5);
  } else if (variant === 4) {
    // Lightning bolt
    const segG = new THREE.BoxGeometry(u * 0.38, u * 1.15, u * 0.24);
    kit.geometries.push(segG);
    kit.mesh(segG, gold, -u * 0.2, drop + u * 0.35, 0, 0, 0, 0.45);
    kit.mesh(segG, accent, u * 0.22, drop - u * 0.35, 0, 0, 0, 0.45);
  } else {
    // Liberty coin
    const coinG = new THREE.CylinderGeometry(u * 0.9, u * 0.9, u * 0.26, 14);
    kit.geometries.push(coinG);
    kit.mesh(coinG, gold, 0, drop, 0, 0, 0, Math.PI / 2);
    const emblemG = new THREE.SphereGeometry(u * 0.36, 8, 6);
    kit.geometries.push(emblemG);
    kit.mesh(emblemG, accent, 0, drop, 0, 0, 0, 0, 0.4, 1, 1);
  }
  return kit;
}

function buildDecalModule(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, id: string, L: number): ModuleKit {
  const w = Math.max(L * 0.2, 0.055);
  const h = Math.max(L * 0.15, 0.042);
  const kit = createModuleKit(
    'decal',
    id,
    bounds.max.x * 0.6 + 0.004,
    (bounds.min.y + bounds.max.y) * 0.5 + L * 0.04,
    (bounds.min.z + bounds.max.z) * 0.44,
  );
  kit.group.rotation.y = Math.PI / 2;
  const hh = hashString(id);
  const palette = ['#ffd24a', '#ff5d5d', '#f4ebd0', '#3478f6', '#5ee7ff', '#b48cff', '#8dff7a', '#ff9f43'];
  const cols = [
    new THREE.Color(palette[hh % palette.length]),
    new THREE.Color(palette[(hh >>> 4) % palette.length]),
    new THREE.Color(palette[(hh >>> 8) % palette.length]),
    new THREE.Color(palette[(hh >>> 12) % palette.length]),
  ];

  const plane = new THREE.PlaneGeometry(w, h, 2, 2);
  plane.name = 'module-decal-plane';
  const pos = plane.attributes.position;
  const colAttr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ix = pos.getX(i) >= 0 ? 1 : 0;
    const iy = pos.getY(i) >= 0 ? 1 : 0;
    const c = cols[(ix + iy * 2 + (hh % 4)) % 4];
    colAttr[i * 3] = c.r;
    colAttr[i * 3 + 1] = c.g;
    colAttr[i * 3 + 2] = c.b;
  }
  plane.setAttribute('color', new THREE.BufferAttribute(colAttr, 3));
  kit.geometries.push(plane);
  const plateMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.2,
    emissive: cols[0].clone().multiplyScalar(0.3),
    emissiveIntensity: 0.6,
    side: THREE.DoubleSide,
  });
  plateMat.name = 'module-decal-plate';
  kit.materials.push(plateMat);
  kit.mesh(plane, plateMat, 0.002, 0, 0);

  const backMat = kitStandard(kit, '#15171b', 0.6, 0.4);
  const backG = new THREE.BoxGeometry(w * 1.1, h * 1.24, 0.008);
  kit.geometries.push(backG);
  kit.mesh(backG, backMat, -0.002, 0, 0);
  return kit;
}

function buildHoloModule(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, id: string, colors: WeaponAppearance, L: number): ModuleKit {
  const u = Math.max(L * 0.065, 0.02);
  const kit = createModuleKit('holo', id, 0, bounds.max.y + L * 0.012, (bounds.min.z + bounds.max.z) * 0.42);
  const h = hashString(id);
  const frameCol = h % 2 === 0 ? colors.accent : colors.secondary;
  const dark = kitStandard(kit, '#17191d', 0.5, 0.6);
  const frame = kitStandard(kit, frameCol, 0.3, 0.75);
  const lensMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colors.emissive),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  lensMat.name = 'module-holo-lens';
  kit.materials.push(lensMat);

  kitBox(kit, u * 2.1, u * 0.3, u * 1.3, dark, 0, u * 0.15, 0);
  kitBox(kit, u * 0.24, u * 1.1, u * 0.45, frame, -u * 0.9, u * 0.8, 0);
  kitBox(kit, u * 0.24, u * 1.1, u * 0.45, frame, u * 0.9, u * 0.8, 0);
  kitBox(kit, u * 2.1, u * 0.22, u * 0.45, frame, 0, u * 1.4, 0);
  const lensG = new THREE.PlaneGeometry(u * 1.55, u * 0.85);
  lensG.name = 'module-holo-lens-plane';
  kit.geometries.push(lensG);
  const lens = kit.mesh(lensG, lensMat, 0, u * 0.8, 0);
  lens.castShadow = false;
  lens.receiveShadow = false;
  const dotG = new THREE.SphereGeometry(u * 0.1, 6, 5);
  kit.geometries.push(dotG);
  kit.mesh(dotG, frame, 0, u * 0.8, -u * 0.05);
  return kit;
}

function buildLightingModule(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, id: string, L: number): ModuleKit {
  const h = hashString(id);
  const palette = ['#39e6ff', '#ff4fd8', '#b6ff3b', '#ffb03a', '#9d7bff', '#ff5252', '#ffffff', '#4dffb8'];
  const col = palette[h % palette.length];
  const midZ = (bounds.min.z + bounds.max.z) * 0.42;
  const len = Math.max((bounds.max.z - bounds.min.z) * 0.36, L * 0.22);
  const thick = Math.max(L * 0.035, 0.012);
  const pad = 0.004;
  const kit = createModuleKit('lighting', id);
  const glow = kitStandard(kit, col, 0.3, 0.1, col, 2.2);
  const housing = kitStandard(kit, '#14161a', 0.55, 0.5);
  const y = bounds.min.y + (bounds.max.y - bounds.min.y) * 0.42;
  const xL = bounds.min.x - pad * 0.5;
  const xR = bounds.max.x + pad * 0.5;

  kitBox(kit, thick, thick * 0.9, len, housing, xL, y, midZ);
  kitBox(kit, thick * 0.7, thick * 0.55, len * 0.86, glow, xL - thick * 0.4, y, midZ);
  kitBox(kit, thick, thick * 0.9, len, housing, xR, y, midZ);
  kitBox(kit, thick * 0.7, thick * 0.55, len * 0.86, glow, xR + thick * 0.4, y, midZ);
  const width = Math.max((bounds.max.x - bounds.min.x) * 0.55, L * 0.08);
  kitBox(kit, width, thick * 0.9, thick, housing, 0, y, bounds.max.z + pad * 0.6);
  kitBox(kit, width * 0.85, thick * 0.5, thick * 0.7, glow, 0, y, bounds.max.z + pad * 1.2);
  return kit;
}

function buildHousingModule(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, id: string, colors: WeaponAppearance, L: number): ModuleKit {
  const h = hashString(id);
  const variant = h % 3;
  const kit = createModuleKit('housing', id);
  const midY = (bounds.min.y + bounds.max.y) * 0.5;
  const height = Math.max(bounds.max.y - bounds.min.y, L * 0.16);
  const depth = Math.max(L * 0.22, 0.05);
  const pad = Math.max(L * 0.02, 0.006);
  const shellMat = kitStandard(kit, variant === 1 ? colors.primary : colors.secondary, 0.55, 0.35);
  const trimMat = kitStandard(kit, variant === 2 ? colors.accent : colors.secondary, 0.4, 0.55);

  if (variant === 0) {
    // Solid butt stock + cheek riser.
    kitBox(kit, Math.max(L * 0.11, 0.035), height * 0.42, depth, shellMat, 0, midY * 0.85, bounds.max.z + depth * 0.38);
    kitBox(kit, Math.max(L * 0.13, 0.04), height * 0.5, pad * 1.4, trimMat, 0, midY * 0.85, bounds.max.z + depth * 0.88 + pad);
    kitBox(kit, Math.max(L * 0.07, 0.024), height * 0.12, depth * 0.6, trimMat, 0, midY * 0.85 + height * 0.26, bounds.max.z + depth * 0.28);
  } else if (variant === 1) {
    // Bullpup shell hugging the rear + top plate.
    kitBox(kit, Math.max(L * 0.16, 0.05), height * 0.34, depth * 1.15, shellMat, 0, midY * 0.9, bounds.max.z + depth * 0.3);
    kitBox(kit, pad * 1.6, height * 0.24, depth * 0.8, trimMat, Math.max(bounds.max.x * 0.72, L * 0.05), midY * 0.95, bounds.max.z * 0.72);
    kitBox(kit, Math.max(L * 0.12, 0.04), pad * 1.6, depth * 0.3, trimMat, 0, midY * 0.9 - height * 0.18, bounds.max.z + depth * 0.2);
  } else {
    // Armored shell wrap + twin side pods.
    kitBox(kit, Math.max(L * 0.13, 0.04), height * 0.36, depth * 0.9, shellMat, 0, midY * 0.95, bounds.max.z + depth * 0.22);
    kitBox(kit, pad * 1.6, height * 0.3, depth * 0.78, trimMat, -Math.max(bounds.max.x * 0.75, L * 0.05), midY * 0.95, bounds.max.z * 0.66);
    kitBox(kit, pad * 1.6, height * 0.3, depth * 0.78, trimMat, Math.max(bounds.max.x * 0.75, L * 0.05), midY * 0.95, bounds.max.z * 0.66);
  }
  return kit;
}

function buildModule(
  ud: WeaponUserData,
  kind: ModuleKind,
  id: string,
  colors: WeaponAppearance,
): ModuleKit | null {
  switch (kind) {
    case 'charm':
      return buildCharmModule(ud.bounds, id, ud.designLength);
    case 'decal':
      return buildDecalModule(ud.bounds, id, ud.designLength);
    case 'holo':
      return buildHoloModule(ud.bounds, id, colors, ud.designLength);
    case 'lighting':
      return buildLightingModule(ud.bounds, id, ud.designLength);
    case 'housing':
      return buildHousingModule(ud.bounds, id, colors, ud.designLength);
    default:
      return null;
  }
}

function syncModules(ud: WeaponUserData, a: WeaponAppearance): void {
  const ids: Record<ModuleKind, string | null> = {
    charm: a.charmId,
    decal: a.decalId,
    holo: a.holoId,
    lighting: a.lightingId,
    housing: a.housingId,
  };
  for (const kind of MODULE_KINDS) {
    const id = ids[kind];
    const current = ud.moduleGroups[kind];
    if (!id) {
      if (current) {
        current.group.parent?.remove(current.group);
        disposeTree(current.group);
        ud.moduleGroups[kind] = null;
        ud.modSig[kind] = '';
      }
      continue;
    }
    const sig = `${kind}|${id}|${a.primary}|${a.secondary}|${a.accent}|${a.emissive}|${round4(ud.designLength)}`;
    if (current && ud.modSig[kind] === sig) continue;
    if (current) {
      current.group.parent?.remove(current.group);
      disposeTree(current.group);
      ud.moduleGroups[kind] = null;
      ud.modSig[kind] = '';
    }
    const kit = buildModule(ud, kind, id, a);
    if (!kit) continue;
    ud.kick.add(kit.group);
    ud.moduleGroups[kind] = { id, sig, group: kit.group };
    ud.modSig[kind] = sig;
  }
  ud.modulesApplied = MODULE_KINDS.filter((k) => ud.moduleGroups[k] !== null);
}

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) n++;
  });
  return n;
}

// ---------------------------------------------------------------------------
// Resource disposal
// ---------------------------------------------------------------------------

const MATERIAL_TEXTURE_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'displacementMap',
  'emissiveMap',
  'envMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'specularColorMap',
  'specularIntensityMap',
  'thicknessMap',
  'transmissionMap',
] as const;

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  const record = mat as unknown as Record<string, unknown>;
  for (const key of MATERIAL_TEXTURE_KEYS) {
    const value = record[key];
    if (value && (value as THREE.Texture).isTexture) out.add(value as THREE.Texture);
  }
}

/** Dispose geometries, materials and textures under `root` (deduplicated). Does not detach `root`. */
function disposeTree(root: THREE.Object3D, extraTextures?: Iterable<THREE.Texture | null | undefined>): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const carrier = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (carrier.geometry && typeof carrier.geometry.dispose === 'function') geos.add(carrier.geometry);
    const m = carrier.material;
    if (m) {
      const list = Array.isArray(m) ? m : [m];
      for (const mat of list) {
        if (!mat) continue;
        mats.add(mat);
        collectMaterialTextures(mat, texs);
      }
    }
  });
  if (extraTextures) {
    for (const t of extraTextures) {
      if (t && typeof t.dispose === 'function') texs.add(t);
    }
  }
  for (const g of geos) {
    try {
      g.dispose();
    } catch {
      /* ignore */
    }
  }
  for (const m of mats) {
    try {
      m.dispose();
    } catch {
      /* ignore */
    }
  }
  for (const t of texs) {
    try {
      t.dispose();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Public: buildWeaponModel
// ---------------------------------------------------------------------------

function buildFromDefinition(def: BuilderDef, silhouette: WeaponSilhouette, appearance?: WeaponAppearance | Partial<WeaponAppearance>): THREE.Group {
  const designLength = DESIGN_LENGTHS[silhouette] ?? 0.6;
  const builder = new ModelBuilder(def, designLength);
  const ctx: BuildCtx = {
    def,
    L: designLength,
    variant: hashString(def.id) % 3,
    tier: rarityTierIndex(def.rarity),
    hash: hashString(def.id),
  };
  const recipe = SILHOUETTE_RECIPES[silhouette] ?? SILHOUETTE_RECIPES.pistol;
  recipe(builder, ctx);

  if (!builder.muzzleSet) {
    builder.setMuzzle(0, designLength * 0.06, -designLength * 0.55);
  }

  const root = builder.root;
  const kick = builder.kick;
  root.updateMatrixWorld(true);
  const boundsBox = new THREE.Box3().setFromObject(kick);
  if (boundsBox.isEmpty() || !Number.isFinite(boundsBox.min.x + boundsBox.max.x)) {
    boundsBox.set(
      new THREE.Vector3(-designLength * 0.1, -designLength * 0.1, -designLength * 0.5),
      new THREE.Vector3(designLength * 0.1, designLength * 0.1, designLength * 0.5),
    );
  }

  const modelLength = finiteOr(def.model?.length, 0);
  const baseScale = modelLength > 0 ? clamp(modelLength / designLength, 0.45, 2.2) : 1;
  root.scale.setScalar(baseScale);

  const baseApp = baseAppearanceFromDef(def);
  const ud: WeaponUserData = {
    weaponId: def.id,
    weaponName: def.name,
    family: def.family,
    rarity: def.rarity,
    silhouette,
    designLength,
    baseScale,
    length: designLength * baseScale,
    muzzle: builder.muzzle.clone(),
    materials: REGION_NAMES.map((r) => builder.regions[r]),
    regions: builder.regions,
    paintMaterials: builder.paintMaterials,
    baseAppearance: baseApp,
    appearance: baseApp,
    emissiveBase: 1.5,
    emissiveColor: new THREE.Color(baseApp.emissive),
    accentEmissiveBase: 0,
    accentEmissiveColor: new THREE.Color(0, 0, 0),
    reactive: false,
    bounds: { min: boundsBox.min.clone(), max: boundsBox.max.clone() },
    kick,
    charge: builder.charge,
    spinObjects: builder.spinObjects,
    clockHands: builder.clockHands,
    anim: { clock: 0, recoil: 0, spin: 0, firing: 0, charge: 0 },
    modulesApplied: [],
    moduleGroups: { charm: null, decal: null, holo: null, lighting: null, housing: null },
    modSig: { charm: '', decal: '', holo: '', lighting: '', housing: '' },
    surfaceTexture: null,
    surfaceSig: '',
    carbonTexture: null,
    textures: [],
    ownedGeometries: builder.geometries,
    meshCount: builder.meshCount,
    disposed: false,
  };
  root.userData = ud;
  applyWeaponAppearance(root, appearance ?? baseApp);
  return root;
}

/**
 * Build a procedural model for a catalog weapon. Unknown ids fall back to the
 * catalog lookup / a generic pistol so the workbench never crashes.
 */
export function buildWeaponModel(
  weaponId: string,
  appearance?: WeaponAppearance | Partial<WeaponAppearance>,
): THREE.Group {
  const def = resolveWeapon(weaponId);
  const silhouetteCandidate = def.model?.silhouette as WeaponSilhouette | undefined;
  const silhouette: WeaponSilhouette =
    silhouetteCandidate && SILHOUETTE_RECIPES[silhouetteCandidate] ? silhouetteCandidate : 'pistol';
  return buildFromDefinition(def, silhouette, appearance);
}

/** Build a synthetic display model directly from a silhouette (covers all 37 contract silhouettes). */
export function buildSilhouetteModel(
  silhouette: WeaponSilhouette,
  appearance?: WeaponAppearance | Partial<WeaponAppearance>,
): THREE.Group {
  const sil: WeaponSilhouette = SILHOUETTE_RECIPES[silhouette] ? silhouette : 'pistol';
  const h = hashString(`silhouette:${sil}`);
  const palettes: readonly (readonly [string, string, string, string])[] = [
    ['#b22234', '#f4ebd0', '#1f3a93', '#ffd166'],
    ['#2f6fed', '#dfe7f2', '#ffb347', '#7fe7ff'],
    ['#3f7a4b', '#d8c39a', '#ff8c42', '#b6ff6b'],
    ['#4c3a78', '#d6c9f0', '#ffd24a', '#d59bff'],
    ['#8a2f2f', '#2c2f36', '#f2b33d', '#ff7a5c'],
  ];
  const pal = palettes[h % palettes.length];
  const def: BuilderDef = {
    id: `silhouette-${sil}`,
    name: sil,
    family: 'experimental',
    rarity: 'rare',
    model: {
      silhouette: sil,
      primary: pal[0],
      secondary: pal[1],
      accent: pal[2],
      emissive: pal[3],
      length: DESIGN_LENGTHS[sil] * 0.8,
      width: 0.1,
      height: 0.2,
      flags: [],
    },
  };
  return buildFromDefinition(def, sil, appearance);
}

// ---------------------------------------------------------------------------
// Public: applyWeaponAppearance
// ---------------------------------------------------------------------------

/**
 * Apply paint, finish, pattern, wear, reactive mode and cosmetic modules live.
 * Idempotent: repeated calls with the same appearance reuse existing resources,
 * unchanged modules are kept, changed modules are rebuilt and disposed cleanly.
 */
export const applyWeaponAppearance: PrepareFunction = (group, appearanceInput) => {
  if (!group || !group.userData || !group.userData.regions) return;
  const ud = group.userData as WeaponUserData;
  if (ud.disposed) return;
  const a = normalizeAppearance(ud.baseAppearance, appearanceInput);
  ud.appearance = a;
  ud.reactive = !!a.reactive;

  const cfg = FINISH_CONFIG[a.finish] ?? FINISH_CONFIG.matte;
  const finish = FINISH_CONFIG[a.finish] ? a.finish : 'matte';
  const wear = a.wear;

  const primary = new THREE.Color(a.primary);
  const secondary = new THREE.Color(a.secondary);
  const accent = new THREE.Color(a.accent);
  const emissive = new THREE.Color(a.emissive);
  const wornDark = new THREE.Color('#0a0a0c');
  const darkCol = new THREE.Color(finish === 'carbon' ? '#0d0e11' : finish === 'neon' ? '#0a0b10' : '#1b1c20');
  const steelCol = new THREE.Color(
    finish === 'chrome' ? '#eef2f6' : finish === 'matte' ? '#8e959d' : finish === 'neon' ? '#6b7480' : '#a9b2bc',
  );

  if (finish === 'neon') {
    primary.lerp(new THREE.Color('#0b0c12'), 0.72);
    secondary.lerp(new THREE.Color('#0b0c12'), 0.72);
  } else if (finish === 'carbon') {
    primary.lerp(new THREE.Color('#14161a'), 0.16);
    secondary.lerp(new THREE.Color('#14161a'), 0.16);
  }
  if (wear > 0) {
    primary.lerp(wornDark, wear * 0.2);
    secondary.lerp(wornDark, wear * 0.2);
    accent.lerp(wornDark, wear * 0.14);
  }

  // --- surface + carbon textures -------------------------------------------
  // Reuse the existing DataTexture when pattern + wear are unchanged so repeated
  // live-preview applies do not churn GPU textures.
  const wantsSurface = a.pattern !== 'none' || wear >= 0.02;
  const surfaceSig = wantsSurface ? `${a.pattern}|${round4(wear)}` : '';
  if (surfaceSig !== ud.surfaceSig) {
    if (ud.surfaceTexture) {
      const idx = ud.textures.indexOf(ud.surfaceTexture);
      if (idx >= 0) ud.textures.splice(idx, 1);
      try {
        ud.surfaceTexture.dispose();
      } catch {
        /* ignore */
      }
      ud.surfaceTexture = null;
    }
    if (wantsSurface) {
      const tex = makeSurfaceTexture(
        a.pattern,
        wear,
        hashString(ud.weaponId) ^ ((a.pattern.length + 1) * 2654435761),
      );
      ud.surfaceTexture = tex;
      ud.textures.push(tex);
    }
    ud.surfaceSig = surfaceSig;
  }
  const surface: THREE.DataTexture | null = ud.surfaceTexture;

  let carbon: THREE.DataTexture | null = null;
  if (finish === 'carbon') {
    if (!ud.carbonTexture) {
      ud.carbonTexture = makeCarbonTexture();
      ud.textures.push(ud.carbonTexture);
    }
    carbon = ud.carbonTexture as THREE.DataTexture;
  }

  // --- paint regions --------------------------------------------------------
  const configurePaint = (
    mat: THREE.MeshPhysicalMaterial,
    color: THREE.Color,
    role: 'primary' | 'secondary' | 'accent',
  ): void => {
    mat.color.copy(color);
    mat.roughness = clamp(cfg.roughness + wear * 0.28 + (role === 'accent' ? 0.04 : 0), 0.04, 1);
    mat.metalness = clamp(cfg.metalness + (role === 'accent' ? 0.06 : 0), 0, 1);
    mat.clearcoat = cfg.clearcoat;
    mat.clearcoatRoughness = cfg.clearcoatRoughness;
    mat.iridescence = cfg.iridescence;
    mat.iridescenceIOR = cfg.iridescence > 0 ? 1.6 : 1.3;
    mat.iridescenceThicknessMinimum = 120;
    mat.iridescenceThicknessMaximum = 520;
    mat.envMapIntensity = cfg.envMapIntensity;
    if (finish === 'pearlescent') {
      mat.emissive.copy(color).lerp(accent, 0.55);
      mat.emissiveIntensity = 0.22;
    } else if (finish === 'neon' && role === 'accent') {
      mat.emissive.copy(color);
      mat.emissiveIntensity = 0.9;
    } else {
      mat.emissive.setRGB(0, 0, 0);
      mat.emissiveIntensity = 0;
    }

    // Map (pattern + wear) on primary/secondary; accent stays clean.
    const wantMap = role === 'accent' ? null : surface;
    const wantCarbon = carbon;
    const mapChanged = mat.map !== wantMap;
    const carbonChanged = mat.roughnessMap !== wantCarbon || mat.bumpMap !== wantCarbon;
    mat.map = wantMap;
    mat.roughnessMap = wantCarbon;
    mat.bumpMap = wantCarbon;
    mat.bumpScale = wantCarbon ? 0.6 : 1;
    // Bump the material version whenever the bound texture object changes so
    // WebGL refreshes map uniforms (no shader recompile for texture -> texture).
    if (mapChanged || carbonChanged) mat.needsUpdate = true;
  };

  const pm = ud.paintMaterials;
  configurePaint(pm.primary, primary, 'primary');
  configurePaint(pm.secondary, secondary, 'secondary');
  configurePaint(pm.accent, accent, 'accent');
  // Remember the accent strip's resting emissive state so reactive/charge glow
  // can modulate it and later restore it cleanly.
  ud.accentEmissiveBase = finish === 'neon' ? 0.9 : 0;
  ud.accentEmissiveColor.copy(finish === 'neon' ? pm.accent.emissive : new THREE.Color(0, 0, 0));

  // --- emissive / dark / steel regions -------------------------------------
  const emMat = ud.regions.emissive;
  const emBase = finish === 'neon' ? 3.2 : finish === 'pearlescent' ? 1.9 : 1.5;
  emMat.color.copy(emissive);
  emMat.emissive.copy(emissive);
  emMat.emissiveIntensity = emBase;
  emMat.roughness = finish === 'matte' ? 0.5 : finish === 'chrome' ? 0.15 : 0.32;
  emMat.metalness = finish === 'chrome' ? 0.9 : 0.15;
  ud.emissiveBase = emBase;
  ud.emissiveColor.copy(emissive);

  const darkMat = ud.regions.dark;
  darkMat.color.copy(darkCol).lerp(wornDark, wear * 0.1);
  darkMat.roughness = clamp(cfg.darkRoughness + wear * 0.15, 0.05, 1);
  darkMat.metalness = cfg.darkMetalness;
  {
    const carbonChanged = darkMat.roughnessMap !== carbon || darkMat.bumpMap !== carbon;
    darkMat.roughnessMap = carbon;
    darkMat.bumpMap = carbon;
    if (carbonChanged) darkMat.needsUpdate = true;
  }

  const steelMat = ud.regions.steel;
  steelMat.color.copy(steelCol).lerp(new THREE.Color('#6c737c'), wear * 0.3);
  steelMat.roughness = clamp(cfg.steelRoughness + wear * 0.2, 0.04, 1);
  steelMat.metalness = cfg.steelMetalness;

  // --- cosmetic modules -----------------------------------------------------
  syncModules(ud, a);
  ud.meshCount = countMeshes(group);
};

// ---------------------------------------------------------------------------
// Public: updateWeaponModel
// ---------------------------------------------------------------------------

export interface WeaponModelAnimState {
  time?: number;
  firing?: number;
  recoil?: number;
  charge?: number;
  spin?: number;
  reactive?: boolean;
}

/**
 * Animate reactive emissive cycling, charge rings/glow, rotary barrel spin,
 * recoil kick recovery, clock hands and charm sway.
 *
 * `updateWeaponModel(group, dt, state?)` is the primary signature. For
 * backwards compatibility with the workbench preview helper, the legacy form
 * `updateWeaponModel(group, dt, time: number, appearance)` is also accepted.
 */
export function updateWeaponModel(
  group: THREE.Group,
  dt: number,
  state?: WeaponModelAnimState | number | null,
  legacyAppearance?: Partial<WeaponAppearance> | null,
): void {
  if (!group || !group.userData) return;
  const ud = group.userData as WeaponUserData;
  if (ud.disposed || !ud.anim) return;

  let s: WeaponModelAnimState;
  if (typeof state === 'number') {
    s = { time: state };
    if (legacyAppearance && typeof legacyAppearance === 'object' && typeof legacyAppearance.reactive === 'boolean') {
      s.reactive = legacyAppearance.reactive;
    }
  } else {
    s = state && typeof state === 'object' ? state : {};
  }

  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  const anim = ud.anim;
  const time = typeof s.time === 'number' && Number.isFinite(s.time) ? s.time : anim.clock + step;
  anim.clock = Number.isFinite(time) ? time : 0;

  const firingIn = typeof s.firing === 'number' && Number.isFinite(s.firing) ? clamp01(s.firing) : null;
  anim.firing = firingIn !== null ? firingIn : anim.firing * Math.exp(-step * 10);
  if (!Number.isFinite(anim.firing)) anim.firing = 0;

  const recoilIn = typeof s.recoil === 'number' && Number.isFinite(s.recoil) ? clamp01(s.recoil) : null;
  anim.recoil = recoilIn !== null ? recoilIn : Math.max(anim.firing * 0.55, anim.recoil * Math.exp(-step * 12));
  if (!Number.isFinite(anim.recoil)) anim.recoil = 0;

  anim.charge =
    typeof s.charge === 'number' && Number.isFinite(s.charge) ? clamp01(s.charge) : 0;

  const spinTarget =
    typeof s.spin === 'number' && Number.isFinite(s.spin)
      ? clamp(s.spin, -80, 80)
      : anim.firing > 0.02
        ? 28
        : 0;
  const ease = step > 0 ? 1 - Math.exp(-step * 9) : 0;
  anim.spin += (spinTarget - anim.spin) * ease;
  if (!Number.isFinite(anim.spin)) anim.spin = 0;

  // Recoil kick (inner group only — the caller owns the root transform).
  const L = Math.max(0.05, finiteOr(ud.designLength, 0.5));
  const kick = ud.kick;
  if (kick) {
    kick.position.z = anim.recoil * L * 0.055;
    kick.rotation.x = anim.recoil * 0.045;
    if (!Number.isFinite(kick.position.z + kick.rotation.x)) {
      kick.position.z = 0;
      kick.rotation.x = 0;
    }
  }

  // Charge rings / crystals.
  for (const part of ud.charge ?? []) {
    if (!part || !part.obj) continue;
    part.obj.position.copy(part.basePos);
    part.obj.position[part.axis] += part.lift * anim.charge;
    part.obj.scale.copy(part.baseScale).multiplyScalar(1 + part.scale * anim.charge + anim.firing * 0.04);
    if (part.spin !== 0) {
      part.obj.rotation.z = part.baseRotZ + part.spin * anim.charge * anim.clock;
    }
    if (!Number.isFinite(part.obj.position.x + part.obj.position.y + part.obj.position.z)) {
      part.obj.position.copy(part.basePos);
    }
    if (!Number.isFinite(part.obj.scale.x + part.obj.scale.y + part.obj.scale.z)) {
      part.obj.scale.copy(part.baseScale);
    }
  }

  // Rotary barrels.
  for (const spinner of ud.spinObjects ?? []) {
    if (!spinner) continue;
    const next = spinner.rotation.z + anim.spin * step;
    spinner.rotation.z = Number.isFinite(next) ? next % TAU : 0;
  }

  // Chrono clock hands.
  const hands = ud.clockHands ?? [];
  for (let i = 0; i < hands.length; i++) {
    const hand = hands[i];
    if (!hand || !hand.obj) continue;
    const next = hand.baseRotX + anim.clock * hand.speed * (1 + anim.charge * 4);
    hand.obj.rotation.x = Number.isFinite(next) ? next : hand.baseRotX;
  }

  // Charm sway.
  const charm = ud.moduleGroups?.charm?.group;
  if (charm) {
    const rz = Math.sin(anim.clock * 2.4) * 0.14 - anim.recoil * 0.55;
    const rx = Math.sin(anim.clock * 1.7 + 0.6) * 0.08 + anim.recoil * 0.25;
    charm.rotation.z = Number.isFinite(rz) ? rz : 0;
    charm.rotation.x = Number.isFinite(rx) ? rx : 0;
  }

  // Emissive reactive pulse / charge + firing glow.
  const reactiveOn = s.reactive === false ? false : s.reactive === true || !!ud.reactive;
  const base = Math.max(0.2, finiteOr(ud.emissiveBase, 1.5));
  const boost = 1 + anim.charge * 1.6 + anim.firing * 1.2;
  const hsl = { h: 0, s: 0, l: 0 };
  (ud.emissiveColor ?? new THREE.Color('#ffffff')).getHSL(hsl);
  const hue = (((hsl.h + anim.clock * 0.18) % 1) + 1) % 1;
  const pulse = 0.78 + 0.22 * Math.sin(anim.clock * 5.2);

  const emMat = ud.regions?.emissive;
  if (emMat) {
    if (reactiveOn) {
      emMat.emissive.setHSL(hue, Math.max(0.6, hsl.s), 0.56);
      emMat.color.setHSL(hue, Math.max(0.6, hsl.s), 0.6);
      emMat.emissiveIntensity = base * pulse * boost;
    } else {
      emMat.emissive.copy(ud.emissiveColor);
      emMat.color.copy(ud.emissiveColor);
      emMat.emissiveIntensity = base * boost;
    }
    if (!Number.isFinite(emMat.emissiveIntensity)) emMat.emissiveIntensity = base;
  }

  // Accent rings / panels glow with reactive paint and charge even on models
  // that do not carry a dedicated emissive part, so feedback is always visible.
  const accentMat = ud.paintMaterials?.accent;
  if (accentMat) {
    const accentBase = Math.max(0, finiteOr(ud.accentEmissiveBase, 0));
    if (reactiveOn) {
      accentMat.emissive.setHSL(hue, Math.max(0.65, hsl.s), 0.58);
      accentMat.emissiveIntensity = (0.45 + 0.35 * pulse) * (1 + anim.charge * 0.9 + anim.firing * 0.7);
    } else {
      if (ud.accentEmissiveColor) accentMat.emissive.copy(ud.accentEmissiveColor);
      accentMat.emissiveIntensity = accentBase * (1 + anim.charge * 0.6 + anim.firing * 0.4);
    }
    if (!Number.isFinite(accentMat.emissiveIntensity)) accentMat.emissiveIntensity = accentBase;
  }
}

// ---------------------------------------------------------------------------
// Public: getMuzzleWorld
// ---------------------------------------------------------------------------

/** World-space muzzle position (uses `userData.muzzle` through `group.localToWorld`). */
export function getMuzzleWorld(group: THREE.Group, out?: THREE.Vector3): THREE.Vector3 {
  const result = out ?? new THREE.Vector3();
  if (!group) return result.set(0, 0, 0);
  const ud = group.userData as Partial<WeaponUserData> | undefined;
  const m = ud && ud.muzzle;
  if (m && typeof m.x === 'number' && Number.isFinite(m.x + m.y + m.z)) {
    result.set(m.x, m.y, m.z);
  } else {
    result.set(0, 0.05, -finiteOr(ud?.designLength, 0.5) * 0.55);
  }
  group.updateWorldMatrix(true, false);
  group.localToWorld(result);
  if (!Number.isFinite(result.x + result.y + result.z)) result.set(0, 0, 0);
  return result;
}

// ---------------------------------------------------------------------------
// Public: disposeWeaponModel
// ---------------------------------------------------------------------------

/** Dispose every geometry/material/texture owned by the model and empty the group. Idempotent. */
export function disposeWeaponModel(group: THREE.Group): void {
  if (!group) return;
  const ud = group.userData as Partial<WeaponUserData> | undefined;
  disposeTree(group, ud?.textures ?? []);
  if (ud) {
    for (const kind of MODULE_KINDS) {
      if (ud.moduleGroups) ud.moduleGroups[kind] = null;
      if (ud.modSig) ud.modSig[kind] = '';
    }
    if (Array.isArray(ud.modulesApplied)) ud.modulesApplied.length = 0;
    if (Array.isArray(ud.ownedGeometries)) ud.ownedGeometries.length = 0;
    if (Array.isArray(ud.charge)) ud.charge.length = 0;
    if (Array.isArray(ud.spinObjects)) ud.spinObjects.length = 0;
    if (Array.isArray(ud.clockHands)) ud.clockHands.length = 0;
    if (Array.isArray(ud.textures)) ud.textures.length = 0;
    ud.surfaceTexture = null;
    ud.surfaceSig = '';
    ud.carbonTexture = null;
    ud.reactive = false;
    ud.meshCount = 0;
    ud.disposed = true;
  }
  if (group.parent) group.parent.remove(group);
  group.clear();
}

// ---------------------------------------------------------------------------
// Public: getModelStats + silhouette list (diagnostics / tests)
// ---------------------------------------------------------------------------

export interface WeaponModelStats {
  weaponId: string;
  silhouette: WeaponSilhouette;
  meshes: number;
  geometries: number;
  materials: number;
  triangles: number;
  length: number;
  baseScale: number;
  muzzle: { x: number; y: number; z: number };
  bounds: {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
  };
}

/** Build, measure and dispose a weapon model (handy for tests / tuning tools). */
export function getModelStats(
  weaponId: string,
  appearance?: WeaponAppearance | Partial<WeaponAppearance>,
): WeaponModelStats {
  const model = buildWeaponModel(weaponId, appearance);
  const ud = model.userData as WeaponUserData;
  const geos = new Set<THREE.BufferGeometry>();
  let meshes = 0;
  let triangles = 0;
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      meshes++;
      geos.add(mesh.geometry);
      const g = mesh.geometry;
      const positions = g.attributes?.position;
      triangles += g.index ? g.index.count / 3 : (positions?.count ?? 0) / 3;
    }
  });
  const stats: WeaponModelStats = {
    weaponId: ud.weaponId,
    silhouette: ud.silhouette,
    meshes,
    geometries: geos.size,
    materials: ud.materials.length,
    triangles: Math.round(triangles),
    length: ud.length,
    baseScale: ud.baseScale,
    muzzle: { x: ud.muzzle.x, y: ud.muzzle.y, z: ud.muzzle.z },
    bounds: {
      min: { x: ud.bounds.min.x, y: ud.bounds.min.y, z: ud.bounds.min.z },
      max: { x: ud.bounds.max.x, y: ud.bounds.max.y, z: ud.bounds.max.z },
    },
  };
  disposeWeaponModel(model);
  return stats;
}

/** All silhouettes that have a dedicated procedural recipe (37). */
export const MODEL_SILHOUETTES: readonly WeaponSilhouette[] = Object.keys(
  SILHOUETTE_RECIPES,
) as WeaponSilhouette[];
