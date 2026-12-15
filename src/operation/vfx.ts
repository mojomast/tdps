/**
 * GRIPTAPE — OPERATION KICKFLIP pooled combat & spectacle VFX.
 *
 * `OperationVfx` owns a `THREE.Group` added to the scene and renders:
 *  - pooled additive sprites (glow / star DataTextures) for muzzle flashes,
 *    tracers, impacts, explosions, fireworks, pickups, special bursts and
 *    ability bursts;
 *  - pooled expanding rings (flat ground shockwaves + camera-facing bursts);
 *  - pooled energy beams (core + glow cylinders) and tracers;
 *  - pooled comic starburst callouts (canvas text in the browser, DataTexture
 *    starburst fallback in Node/headless environments);
 *  - an intentionally oversized stylized bald eagle that circles the arena
 *    with flapping wings, sparkle trail and fireworks;
 *  - slow-motion time scaling for the whole system (`setSlowMo`).
 *
 * Everything is pooled at ultra capacity and capped at runtime by quality, so
 * huge event batches never allocate geometry/material/texture resources and
 * `getStats().active` always stays bounded. No external textures, no DOM
 * dependency required for headless tests, finite and safe for any dt.
 */
import * as THREE from 'three';
import type { AbilityId, QualityLevel, Vec3 } from '../contracts';
import type { CombatVfxEvent } from './combat';

export type OperationVfxQuality = QualityLevel;

export interface OperationVfxOptions {
  scene: THREE.Scene;
  quality?: OperationVfxQuality;
}

export interface OperationVfxStats {
  active: number;
  spawned: number;
}

// ---------------------------------------------------------------------------
// Tunables / caps
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;
const UNIT_Y = new THREE.Vector3(0, 1, 0);
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const DEFAULT_DIR: Vec3 = { x: 0, y: 0, z: -1 };

const QUALITY_FRACTION: Record<OperationVfxQuality, number> = {
  low: 0.3,
  medium: 0.6,
  high: 1,
  ultra: 1.25,
};

const MAX_PARTICLES = 320;
const MAX_RINGS = 28;
const MAX_TRACERS = 28;
const MAX_BEAMS = 10;
const MAX_COMICS = 6;
const MAX_FIREWORKS = 10;

const BASE_CAPS = {
  particles: 240,
  rings: 20,
  tracers: 20,
  beams: 8,
  comics: 5,
  fireworks: 8,
} as const;

interface VfxCaps {
  particles: number;
  rings: number;
  tracers: number;
  beams: number;
  comics: number;
  fireworks: number;
}

function capsForQuality(q: OperationVfxQuality): VfxCaps {
  const f = QUALITY_FRACTION[q] ?? 1;
  const scale = (base: number, max: number, min: number): number =>
    Math.min(max, Math.max(min, Math.round(base * f)));
  return {
    particles: scale(BASE_CAPS.particles, MAX_PARTICLES, 20),
    rings: scale(BASE_CAPS.rings, MAX_RINGS, 4),
    tracers: scale(BASE_CAPS.tracers, MAX_TRACERS, 4),
    beams: scale(BASE_CAPS.beams, MAX_BEAMS, 2),
    comics: scale(BASE_CAPS.comics, MAX_COMICS, 2),
    fireworks: scale(BASE_CAPS.fireworks, MAX_FIREWORKS, 2),
  };
}

const ELEMENT_COLORS: Record<string, string> = {
  none: '#ffd27a',
  fire: '#ff7a2a',
  ice: '#6fe3ff',
  shock: '#ffe45c',
  toxic: '#7dff4f',
  gravity: '#b06bff',
  time: '#57d7ff',
  quantum: '#ff6ff2',
  freedom: '#ffd24a',
};

const FIREWORK_COLORS = ['#ff3b4e', '#ffffff', '#3b6bff', '#ffd24a', '#ff4fd8', '#5ee7ff', '#8dff7a'];

// ---------------------------------------------------------------------------
// Small math / conversion helpers
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function vecOf(value: unknown, fallback: Vec3 = ZERO): Vec3 {
  if (value && typeof value === 'object') {
    const v = value as { x?: unknown; y?: unknown; z?: unknown };
    if (
      typeof v.x === 'number' &&
      typeof v.y === 'number' &&
      typeof v.z === 'number' &&
      Number.isFinite(v.x + v.y + v.z)
    ) {
      return { x: v.x, y: v.y, z: v.z };
    }
  }
  return { x: fallback.x, y: fallback.y, z: fallback.z };
}

function optionalVec(value: unknown): Vec3 | null {
  if (value && typeof value === 'object') {
    const v = value as { x?: unknown; y?: unknown; z?: unknown };
    if (
      typeof v.x === 'number' &&
      typeof v.y === 'number' &&
      typeof v.z === 'number' &&
      Number.isFinite(v.x + v.y + v.z)
    ) {
      return { x: v.x, y: v.y, z: v.z };
    }
  }
  return null;
}

function dirOf(value: unknown, fallback: Vec3 = DEFAULT_DIR): Vec3 {
  const v = optionalVec(value);
  if (!v) return { x: fallback.x, y: fallback.y, z: fallback.z };
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: fallback.x, y: fallback.y, z: fallback.z };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function addScaled(a: Vec3, dir: Vec3, dist: number): Vec3 {
  return { x: a.x + dir.x * dist, y: a.y + dir.y * dist, z: a.z + dir.z * dist };
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp01(t) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function elementColor(element: unknown): string {
  return typeof element === 'string' && ELEMENT_COLORS[element] ? ELEMENT_COLORS[element] : ELEMENT_COLORS.none;
}

function profileColors(profile: string, element: unknown): [string, string] {
  const base = new THREE.Color(elementColor(element));
  if (!profile) {
    return [`#${base.getHexString()}`, '#fff2d0'];
  }
  const h = hashString(profile);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  const alt = new THREE.Color().setHSL(
    (((hsl.h + 0.08 + (h % 5) * 0.035) % 1) + 1) % 1,
    clamp(Math.max(0.55, hsl.s), 0, 1),
    0.68,
  );
  // Each weapon vfxProfile nudges the element hue slightly so profiles read uniquely.
  const main = base.clone().lerp(alt, 0.32);
  return [`#${main.getHexString()}`, `#${alt.getHexString()}`];
}

// ---------------------------------------------------------------------------
// Procedural DataTextures (no canvas, no external assets)
// ---------------------------------------------------------------------------

function makeVfxTexture(data: Uint8Array, width: number, height: number, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.name = name;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeRadialTexture(size: number, power: number, name: string): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.min(1, Math.hypot(x - c, y - c) / half);
      const a = Math.pow(1 - r, power);
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(clamp01(a) * 255);
    }
  }
  return makeVfxTexture(data, size, size, name);
}

function makeStarTexture(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - c) / half;
      const dy = (y - c) / half;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const spike =
        Math.pow(Math.abs(Math.cos(2 * ang)), 5) +
        0.55 * Math.pow(Math.abs(Math.cos(2 * (ang + Math.PI / 4))), 9);
      const limit = clamp(0.3 + 0.55 * spike, 0.3, 1);
      const streak = r < limit ? Math.pow(1 - r / limit, 1.5) : 0;
      const core = r < 1 ? Math.pow(1 - r, 3.2) * 0.9 : 0;
      const a = clamp01(Math.max(streak, core));
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  return makeVfxTexture(data, size, size, 'vfx-star');
}

function pointInPolygon(px: number, py: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function makeBurstPolygon(spikes: number, rx: number, ry: number, phase: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * TAU - Math.PI / 2;
    const outer = i % 2 === 0;
    const jitter = outer ? 0.92 + 0.08 * Math.sin(i * 2.3 + phase) : 0.86 + 0.1 * Math.cos(i * 1.7 + phase);
    const k = outer ? 1 : 0.68;
    pts.push([Math.cos(a) * rx * k * jitter, Math.sin(a) * ry * k * jitter]);
  }
  return pts;
}

/** 64x32 comic starburst alpha mask (used headless / as the colored burst in Node). */
function makeBurstTexture(width = 64, height = 32): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const outer = makeBurstPolygon(11, 0.96, 0.92, 0.4);
  const inner = makeBurstPolygon(11, 0.78, 0.74, 0.4);
  const innerSmall = makeBurstPolygon(11, 0.66, 0.6, 0.4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = ((x + 0.5) / width) * 2 - 1;
      const py = ((y + 0.5) / height) * 2 - 1;
      const i = (y * width + x) * 4;
      if (pointInPolygon(px, py, outer)) {
        const border = pointInPolygon(px, py, inner) && !pointInPolygon(px, py, innerSmall);
        const v = border ? 132 : 255;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      } else {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = 0;
      }
    }
  }
  return makeVfxTexture(data, width, height, 'vfx-comic-burst');
}

// ---------------------------------------------------------------------------
// Pool slot shapes
// ---------------------------------------------------------------------------

interface VfxTextures {
  glow: THREE.DataTexture;
  star: THREE.DataTexture;
  burst: THREE.DataTexture;
  all: THREE.DataTexture[];
}

interface ParticleSlot {
  active: boolean;
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  size0: number;
  size1: number;
  life: number;
  age: number;
  alpha: number;
  fadePow: number;
  rot: number;
  spin: number;
}

interface RingSlot {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  r0: number;
  r1: number;
  life: number;
  age: number;
  alpha: number;
  billboard: boolean;
  spin: number;
}

interface TracerSlot {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  width: number;
  length: number;
  life: number;
  age: number;
}

interface BeamSlot {
  active: boolean;
  core: THREE.Mesh;
  glow: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  width: number;
  life: number;
  age: number;
  phase: number;
}

interface ComicSlot {
  active: boolean;
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  canvas: HTMLCanvasElement | null;
  canvasTexture: THREE.CanvasTexture | null;
  age: number;
  life: number;
  baseScale: number;
  rise: number;
  tilt: number;
}

interface FireworkBurst {
  x: number;
  y: number;
  z: number;
  delay: number;
  color: THREE.Color;
  count: number;
  scale: number;
}

interface EagleRig {
  active: boolean;
  group: THREE.Group | null;
  wingL: THREE.Object3D | null;
  wingR: THREE.Object3D | null;
  origin: THREE.Vector3;
  age: number;
  duration: number;
  trailTimer: number;
  ownedGeometries: THREE.BufferGeometry[];
  ownedMaterials: THREE.Material[];
}

// ---------------------------------------------------------------------------
// OperationVfx
// ---------------------------------------------------------------------------

export class OperationVfx {
  readonly group: THREE.Group;

  private readonly scene: THREE.Scene;
  private quality: OperationVfxQuality;
  private caps: VfxCaps;
  private disposed = false;
  private slowMoActive = false;
  private slowMoScale = 1;
  private spawnedCount = 0;

  private readonly rngState: { s: number };
  private readonly textures: VfxTextures;
  private readonly sharedGeometry: {
    ring: THREE.RingGeometry;
    cylinder: THREE.CylinderGeometry;
  };

  private readonly pools: {
    particles: THREE.Group;
    rings: THREE.Group;
    tracers: THREE.Group;
    beams: THREE.Group;
    comics: THREE.Group;
  };

  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private readonly rings: RingSlot[] = [];
  private ringCursor = 0;
  private readonly tracers: TracerSlot[] = [];
  private tracerCursor = 0;
  private readonly beams: BeamSlot[] = [];
  private beamCursor = 0;
  private readonly comics: ComicSlot[] = [];
  private comicCursor = 0;

  private readonly fireworks: FireworkBurst[] = [];
  private readonly eagle: EagleRig;

  private readonly scratchColor = new THREE.Color();
  /** Stable base colour for the current spawn call (never mutated inside particle loops). */
  private readonly scratchColorB = new THREE.Color();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();

  constructor(options: OperationVfxOptions) {
    const scene = options?.scene;
    if (!scene) throw new Error('OperationVfx requires a scene');
    this.scene = scene;
    const q = options.quality;
    this.quality = q === 'low' || q === 'medium' || q === 'high' || q === 'ultra' ? q : 'high';
    this.caps = capsForQuality(this.quality);
    this.rngState = { s: 0x1a2b3c4d };

    this.group = new THREE.Group();
    this.group.name = 'operation-vfx';
    scene.add(this.group);

    this.pools = {
      particles: new THREE.Group(),
      rings: new THREE.Group(),
      tracers: new THREE.Group(),
      beams: new THREE.Group(),
      comics: new THREE.Group(),
    };
    this.pools.particles.name = 'vfx-particles';
    this.pools.rings.name = 'vfx-rings';
    this.pools.tracers.name = 'vfx-tracers';
    this.pools.beams.name = 'vfx-beams';
    this.pools.comics.name = 'vfx-comics';
    this.group.add(
      this.pools.particles,
      this.pools.rings,
      this.pools.tracers,
      this.pools.beams,
      this.pools.comics,
    );

    this.textures = {
      glow: makeRadialTexture(32, 2.2, 'vfx-glow'),
      star: makeStarTexture(32),
      burst: makeBurstTexture(64, 32),
      all: [],
    };
    this.textures.all.push(this.textures.glow, this.textures.star, this.textures.burst);

    this.sharedGeometry = {
      ring: new THREE.RingGeometry(0.82, 1.0, 44),
      cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, false),
    };
    this.sharedGeometry.ring.name = 'vfx-ring-geometry';
    this.sharedGeometry.cylinder.name = 'vfx-beam-geometry';

    this.eagle = {
      active: false,
      group: null,
      wingL: null,
      wingR: null,
      origin: new THREE.Vector3(),
      age: 0,
      duration: 5,
      trailTimer: 0,
      ownedGeometries: [],
      ownedMaterials: [],
    };

    this.buildPools();
  }

  // -------------------------------------------------------------------------
  // Construction helpers
  // -------------------------------------------------------------------------

  private buildPools(): void {
    // Particles (allocated at ultra capacity; runtime caps gate usage).
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.textures.glow,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        toneMapped: false,
        fog: false,
      });
      material.name = `vfx-particle-material-${i}`;
      const sprite = new THREE.Sprite(material);
      sprite.name = `vfx-particle-${i}`;
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 8;
      this.pools.particles.add(sprite);
      this.particles.push({
        active: false,
        sprite,
        material,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        drag: 0,
        size0: 0.1,
        size1: 0.1,
        life: 0.2,
        age: 0,
        alpha: 1,
        fadePow: 1.4,
        rot: 0,
        spin: 0,
      });
    }

    for (let i = 0; i < MAX_RINGS; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      });
      material.name = `vfx-ring-material-${i}`;
      const mesh = new THREE.Mesh(this.sharedGeometry.ring, material);
      mesh.name = `vfx-ring-${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.pools.rings.add(mesh);
      this.rings.push({
        active: false,
        mesh,
        material,
        vx: 0,
        vy: 0,
        vz: 0,
        r0: 0.1,
        r1: 1,
        life: 0.3,
        age: 0,
        alpha: 0.6,
        billboard: false,
        spin: 0,
      });
    }

    for (let i = 0; i < MAX_TRACERS; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      });
      material.name = `vfx-tracer-material-${i}`;
      const mesh = new THREE.Mesh(this.sharedGeometry.cylinder, material);
      mesh.name = `vfx-tracer-${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.pools.tracers.add(mesh);
      this.tracers.push({
        active: false,
        mesh,
        material,
        width: 0.03,
        length: 1,
        life: 0.08,
        age: 0,
      });
    }

    for (let i = 0; i < MAX_BEAMS; i++) {
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      });
      const coreMat = glowMat.clone();
      glowMat.name = `vfx-beam-glow-${i}`;
      coreMat.name = `vfx-beam-core-${i}`;
      const glow = new THREE.Mesh(this.sharedGeometry.cylinder, glowMat);
      const core = new THREE.Mesh(this.sharedGeometry.cylinder, coreMat);
      glow.name = `vfx-beam-glow-mesh-${i}`;
      core.name = `vfx-beam-core-mesh-${i}`;
      for (const m of [glow, core]) {
        m.visible = false;
        m.frustumCulled = false;
        m.renderOrder = 7;
      }
      this.pools.beams.add(glow, core);
      this.beams.push({
        active: false,
        core,
        glow,
        coreMat,
        glowMat,
        width: 0.12,
        life: 0.28,
        age: 0,
        phase: 0,
      });
    }

    for (let i = 0; i < MAX_COMICS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.textures.burst,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
        blending: THREE.NormalBlending,
        toneMapped: false,
        fog: false,
      });
      material.name = `vfx-comic-material-${i}`;
      const sprite = new THREE.Sprite(material);
      sprite.name = `vfx-comic-${i}`;
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 10;
      this.pools.comics.add(sprite);
      this.comics.push({
        active: false,
        sprite,
        material,
        canvas: null,
        canvasTexture: null,
        age: 0,
        life: 1.1,
        baseScale: 1,
        rise: 0.7,
        tilt: 0,
      });
    }
  }

  private buildEagleRig(): void {
    if (this.eagle.group) return;
    const rig = new THREE.Group();
    rig.name = 'vfx-eagle';

    const mkMat = (color: string, roughness: number, metalness: number, emissive = '#000000', ei = 0): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: ei });
      this.eagle.ownedMaterials.push(m);
      return m;
    };
    const white = mkMat('#f5f1e6', 0.72, 0.05);
    const brown = mkMat('#5c3a21', 0.85, 0.05);
    const gold = mkMat('#f2b33d', 0.45, 0.35, '#3a2500', 0.5);
    const dark = mkMat('#17181c', 0.55, 0.25);

    const add = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
      rx = 0,
      ry = 0,
      rz = 0,
      sx = 1,
      sy = 1,
      sz = 1,
    ): THREE.Mesh => {
      geo.name = 'vfx-eagle-part';
      this.eagle.ownedGeometries.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      parent.add(m);
      return m;
    };

    // Body + white chest/head + hooked beak + eyes.
    add(rig, new THREE.SphereGeometry(0.55, 14, 10), brown, 0, 0, 0, 0, 0, 0, 0.82, 0.82, 1.75);
    add(rig, new THREE.SphereGeometry(0.44, 12, 9), white, 0, 0.1, -0.62, 0, 0, 0, 0.86, 0.86, 1.05);
    add(rig, new THREE.SphereGeometry(0.36, 12, 9), white, 0, 0.34, -1.08, 0, 0, 0, 0.95, 0.95, 1.05);
    add(rig, new THREE.ConeGeometry(0.2, 0.56, 9), gold, 0, 0.27, -1.6, -Math.PI / 2, 0, 0);
    add(rig, new THREE.SphereGeometry(0.07, 8, 6), dark, -0.21, 0.42, -1.28);
    add(rig, new THREE.SphereGeometry(0.07, 8, 6), dark, 0.21, 0.42, -1.28);

    // Tail fan.
    for (let i = -1; i <= 1; i++) {
      add(
        rig,
        new THREE.BoxGeometry(0.46, 0.07, 1.15),
        white,
        i * 0.34,
        0.02,
        1.08,
        0.12,
        i * 0.28,
        0,
      );
    }

    // Talons tucked under the body.
    add(rig, new THREE.BoxGeometry(0.18, 0.34, 0.52), gold, -0.3, -0.5, 0.05, 0.25, 0, 0);
    add(rig, new THREE.BoxGeometry(0.18, 0.34, 0.52), gold, 0.3, -0.5, 0.05, 0.25, 0, 0);

    // Wings (pivot at shoulder for flapping).
    const wings: THREE.Group[] = [];
    for (const s of [-1, 1]) {
      const wing = new THREE.Group();
      wing.name = s < 0 ? 'vfx-eagle-wing-left' : 'vfx-eagle-wing-right';
      wing.position.set(s * 0.34, 0.14, 0);
      rig.add(wing);
      wings.push(wing);
      add(wing, new THREE.BoxGeometry(1.45, 0.09, 1.0), brown, s * 0.78, 0, 0.02, 0, 0, s * 0.06);
      add(wing, new THREE.BoxGeometry(1.3, 0.07, 0.8), brown, s * 1.86, 0.01, 0.12, 0, 0, s * 0.02);
      // Trailing primary feathers (white tips).
      const zs = [-0.34, -0.1, 0.14, 0.38];
      for (let i = 0; i < zs.length; i++) {
        add(
          wing,
          new THREE.BoxGeometry(0.95 - i * 0.08, 0.055, 0.27),
          i % 2 === 0 ? white : brown,
          s * (2.32 - i * 0.04),
          0.0,
          zs[i] + 0.12,
          0,
          s * 0.05,
          s * 0.02,
        );
      }
      // Covert feathers near the shoulder for bulk.
      add(wing, new THREE.BoxGeometry(0.7, 0.06, 0.62), white, s * 0.62, 0.03, -0.12, 0, 0, s * 0.05);
    }
    this.eagle.wingL = wings[0];
    this.eagle.wingR = wings[1];

    rig.scale.setScalar(3.1);
    rig.visible = false;
    this.eagle.group = rig;
  }

  private rand(): number {
    let s = this.rngState.s;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rngState.s = s | 0;
    return (s >>> 0) / 4294967296;
  }

  private range(min: number, max: number): number {
    return min + (max - min) * this.rand();
  }

  private setColor(out: THREE.Color, input: unknown, fallback: string): void {
    try {
      if (input instanceof THREE.Color) {
        if (Number.isFinite(input.r + input.g + input.b)) {
          out.copy(input);
          return;
        }
      } else if (typeof input === 'number' && Number.isFinite(input)) {
        out.setHex(clamp(Math.floor(input), 0, 0xffffff));
        return;
      } else if (typeof input === 'string' && input.length > 0) {
        const c = new THREE.Color(input);
        if (Number.isFinite(c.r + c.g + c.b)) {
          out.copy(c);
          return;
        }
      }
    } catch {
      /* fall through to fallback */
    }
    out.set(fallback);
  }

  // -------------------------------------------------------------------------
  // Low-level pooled emitters
  // -------------------------------------------------------------------------

  private emitParticle(
    tex: 'glow' | 'star',
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color,
    size0: number,
    size1: number,
    life: number,
    alpha: number,
    gravity: number,
    drag: number,
    fadePow: number,
    rot = 0,
    spin = 0,
  ): void {
    const cap = this.caps.particles;
    if (cap <= 0) return;
    this.pools.particles.visible = true;
    let index = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.particleCursor + k) % cap;
      const slot = this.particles[i];
      if (slot && !slot.active) {
        index = i;
        break;
      }
    }
    if (index < 0) index = this.particleCursor % cap;
    this.particleCursor = (index + 1) % cap;
    const p = this.particles[index];
    if (!p) return;
    p.active = true;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.drag = drag;
    p.size0 = Math.max(0.001, size0);
    p.size1 = Math.max(0.001, size1);
    p.life = Math.max(0.02, life);
    p.age = 0;
    p.alpha = clamp01(alpha);
    p.fadePow = fadePow;
    p.rot = rot;
    p.spin = spin;
    const sprite = p.sprite;
    sprite.visible = true;
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(Math.max(0.001, size0));
    const material = p.material;
    const map = tex === 'star' ? this.textures.star : this.textures.glow;
    if (material.map !== map) {
      material.map = map;
      // Texture -> texture swap keeps the same shader program but must refresh uniforms.
      material.needsUpdate = true;
    }
    material.color.copy(color);
    material.opacity = clamp01(alpha);
    material.rotation = rot;
  }

  private emitRing(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r0: number,
    r1: number,
    life: number,
    color: THREE.Color,
    alpha: number,
    billboard: boolean,
    spin = 0,
  ): void {
    const cap = this.caps.rings;
    if (cap <= 0) return;
    this.pools.rings.visible = true;
    let index = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.ringCursor + k) % cap;
      const slot = this.rings[i];
      if (slot && !slot.active) {
        index = i;
        break;
      }
    }
    if (index < 0) index = this.ringCursor % cap;
    this.ringCursor = (index + 1) % cap;
    const r = this.rings[index];
    if (!r) return;
    r.active = true;
    r.vx = vx;
    r.vy = vy;
    r.vz = vz;
    r.r0 = Math.max(0.001, r0);
    r.r1 = Math.max(r.r0, r1);
    r.life = Math.max(0.03, life);
    r.age = 0;
    r.alpha = clamp01(alpha);
    r.billboard = billboard;
    r.spin = spin;
    r.mesh.visible = true;
    r.mesh.position.set(x, y, z);
    r.mesh.scale.setScalar(Math.max(0.001, r0));
    if (billboard) {
      r.mesh.quaternion.identity();
    } else {
      r.mesh.rotation.set(-Math.PI / 2, 0, spin * 0.2);
    }
    r.material.color.copy(color);
    r.material.opacity = clamp01(alpha);
  }

  private emitTracerInternal(from: Vec3, to: Vec3, color: THREE.Color, width: number): void {
    const cap = this.caps.tracers;
    if (cap <= 0) return;
    this.pools.tracers.visible = true;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    if (!(length > 1e-4) || !Number.isFinite(length)) return;
    let index = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.tracerCursor + k) % cap;
      const slot = this.tracers[i];
      if (slot && !slot.active) {
        index = i;
        break;
      }
    }
    if (index < 0) index = this.tracerCursor % cap;
    this.tracerCursor = (index + 1) % cap;
    const t = this.tracers[index];
    if (!t) return;
    const inv = 1 / length;
    this.tmpVec.set(dx * inv, dy * inv, dz * inv);
    t.active = true;
    t.width = clamp(width, 0.005, 0.6);
    t.length = length;
    t.life = clamp(0.055 + length * 0.0022, 0.055, 0.14);
    t.age = 0;
    t.mesh.visible = true;
    t.mesh.position.set((from.x + to.x) * 0.5, (from.y + to.y) * 0.5, (from.z + to.z) * 0.5);
    t.mesh.quaternion.setFromUnitVectors(UNIT_Y, this.tmpVec);
    t.mesh.scale.set(t.width, length, t.width);
    t.material.color.copy(color);
    t.material.opacity = 0.95;
  }

  private emitBeamInternal(from: Vec3, to: Vec3, color: THREE.Color, life: number, width?: number): void {
    const cap = this.caps.beams;
    if (cap <= 0) return;
    this.pools.beams.visible = true;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    if (!(length > 1e-4) || !Number.isFinite(length)) return;
    let index = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.beamCursor + k) % cap;
      const slot = this.beams[i];
      if (slot && !slot.active) {
        index = i;
        break;
      }
    }
    if (index < 0) index = this.beamCursor % cap;
    this.beamCursor = (index + 1) % cap;
    const b = this.beams[index];
    if (!b) return;
    const inv = 1 / length;
    this.tmpVec.set(dx * inv, dy * inv, dz * inv);
    const w = clamp(width ?? 0.09 + Math.min(0.12, length * 0.006), 0.02, 1.2);
    b.active = true;
    b.width = w;
    b.life = clamp(life, 0.05, 2.5);
    b.age = 0;
    b.phase = this.rand() * TAU;
    const mx = (from.x + to.x) * 0.5;
    const my = (from.y + to.y) * 0.5;
    const mz = (from.z + to.z) * 0.5;
    for (const mesh of [b.glow, b.core]) {
      mesh.visible = true;
      mesh.position.set(mx, my, mz);
      mesh.quaternion.setFromUnitVectors(UNIT_Y, this.tmpVec);
    }
    b.glow.scale.set(w, length, w);
    b.core.scale.set(w * 0.34, length, w * 0.34);
    b.glowMat.color.copy(color);
    b.glowMat.opacity = 0.52;
    this.scratchColor.copy(color).lerp(new THREE.Color(0xffffff), 0.65);
    b.coreMat.color.copy(this.scratchColor);
    b.coreMat.opacity = 0.95;
  }

  // -------------------------------------------------------------------------
  // Public direct spawners
  // -------------------------------------------------------------------------

  /** Short-lived muzzle flash: star sprite + halo + directional sparks. */
  spawnMuzzleFlash(pos: Vec3, dir: Vec3, color?: string | number, scale = 1): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const d = dirOf(dir, DEFAULT_DIR);
    const s = clamp(num(scale, 1), 0.25, 3);
    const f = QUALITY_FRACTION[this.quality];
    this.setColor(this.scratchColorB, color, '#ffd27a');
    const c = this.scratchColorB;
    const ox = p.x + d.x * 0.06 * s;
    const oy = p.y + d.y * 0.06 * s;
    const oz = p.z + d.z * 0.06 * s;
    this.emitParticle(
      'star',
      ox,
      oy,
      oz,
      d.x * 1.4,
      d.y * 1.4,
      d.z * 1.4,
      c,
      0.52 * s,
      0.14 * s,
      0.065,
      1,
      0,
      0,
      1.2,
      this.rand() * TAU,
      0,
    );
    this.emitParticle('glow', ox, oy, oz, d.x * 0.8, d.y * 0.8, d.z * 0.8, c, 0.36 * s, 0.08 * s, 0.09, 0.75, 0, 0, 1.6);
    const sparks = Math.max(1, Math.round(3 * f));
    const white = new THREE.Color('#fff4d6');
    for (let i = 0; i < sparks; i++) {
      const rx = this.range(-1, 1);
      const ry = this.range(-1, 1);
      const rz = this.range(-1, 1);
      const speed = this.range(1.8, 4.2) * s;
      this.scratchColor.copy(c).lerp(white, this.range(0.15, 0.55));
      this.emitParticle(
        'glow',
        ox,
        oy,
        oz,
        d.x * speed + rx * 1.5,
        d.y * speed + ry * 1.5,
        d.z * speed + rz * 1.5,
        this.scratchColor,
        0.085 * s,
        0.02 * s,
        this.range(0.1, 0.2),
        0.9,
        -2.5,
        2,
        1.4,
      );
    }
  }

  /** Additive tracer cylinder from `from` to `to`. */
  spawnTracer(from: Vec3, to: Vec3, color?: string | number, width = 0.035): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const a = vecOf(from, ZERO);
    const b = vecOf(to, addScaled(a, DEFAULT_DIR, 20));
    this.setColor(this.scratchColor, color, '#ffe9a8');
    this.emitTracerInternal(a, b, this.scratchColor, num(width, 0.035));
  }

  /** Impact spark burst + flash + camera-facing ring. */
  spawnImpact(pos: Vec3, color?: string | number, scale = 1, normal?: Vec3): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const s = clamp(num(scale, 1), 0.25, 3);
    const f = QUALITY_FRACTION[this.quality];
    this.setColor(this.scratchColorB, color, '#ffe6b0');
    const c = this.scratchColorB;
    const n = optionalVec(normal);
    const nd = n ? dirOf(n, DEFAULT_DIR) : null;
    const white = new THREE.Color('#fff6dd');

    // Core flash.
    this.emitParticle(
      'star',
      p.x,
      p.y,
      p.z,
      nd ? nd.x * 0.5 : 0,
      nd ? nd.y * 0.5 : 0,
      nd ? nd.z * 0.5 : 0,
      c,
      0.34 * s,
      0.07 * s,
      0.09,
      1,
      0,
      0,
      1.3,
      this.rand() * TAU,
      0,
    );
    this.emitParticle('glow', p.x, p.y, p.z, 0, 0, 0, c, 0.3 * s, 0.09 * s, 0.12, 0.65, 0, 0, 1.5);

    // Sparks.
    const count = Math.max(2, Math.round(6 * f * Math.min(1.8, s)));
    for (let i = 0; i < count; i++) {
      let vx = this.range(-1, 1);
      let vy = this.range(-0.2, 1);
      let vz = this.range(-1, 1);
      const inv = 1 / Math.max(0.001, Math.hypot(vx, vy, vz));
      vx /= inv;
      vy /= inv;
      vz /= inv;
      if (nd) {
        vx = vx * 0.8 + nd.x * 0.7;
        vy = vy * 0.8 + nd.y * 0.7;
        vz = vz * 0.8 + nd.z * 0.7;
      }
      const speed = this.range(2.2, 6) * s;
      this.scratchColor.copy(c).lerp(white, this.range(0.1, 0.6));
      this.emitParticle(
        'glow',
        p.x,
        p.y,
        p.z,
        vx * speed,
        vy * speed + 0.8,
        vz * speed,
        this.scratchColor,
        0.07 * s,
        0.015,
        this.range(0.22, 0.42),
        0.95,
        -9,
        0.9,
        1.3,
      );
    }

    // Shock ring facing the camera.
    this.scratchColor.copy(c);
    this.emitRing(p.x, p.y, p.z, 0, 0, 0, 0.1 * s, 0.52 * s, 0.18, c, 0.65, true);
  }

  /** Explosion: flash, fireball, sparks, shockwave ring and smoke glow. */
  spawnExplosion(pos: Vec3, radius: number, color?: string | number): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const r = clamp(num(radius, 2.5), 0.3, 20);
    const f = QUALITY_FRACTION[this.quality];
    this.setColor(this.scratchColorB, color, '#ff8a3c');
    const c = this.scratchColorB;
    const hot = new THREE.Color('#ffd166');
    const ember = new THREE.Color('#ff5722');
    const smoke = new THREE.Color('#4a4a52');
    const white = new THREE.Color('#fff3d0');

    // Core flash.
    this.emitParticle('star', p.x, p.y + 0.2, p.z, 0, 0.4, 0, white, r * 1.25, r * 0.25, 0.16, 1, 0, 0, 1.2, this.rand() * TAU);
    this.emitParticle('glow', p.x, p.y + 0.2, p.z, 0, 0.5, 0, c, r * 1.6, r * 0.35, 0.24, 0.85, 0, 0, 1.5);

    // Fireball.
    const fireCount = Math.max(4, Math.round((8 + r * 1.6) * f));
    for (let i = 0; i < fireCount; i++) {
      const theta = this.rand() * TAU;
      const phi = Math.acos(this.range(-0.35, 1));
      const dx = Math.sin(phi) * Math.cos(theta);
      const dy = Math.cos(phi);
      const dz = Math.sin(phi) * Math.sin(theta);
      const speed = this.range(1.4, 4.6) * (0.65 + r * 0.16);
      const pick = this.rand();
      if (pick < 0.5) this.scratchColor.copy(c).lerp(hot, this.range(0.1, 0.6));
      else if (pick < 0.82) this.scratchColor.copy(c).lerp(ember, this.range(0.2, 0.7));
      else this.scratchColor.copy(c).lerp(white, this.range(0.3, 0.8));
      this.emitParticle(
        'glow',
        p.x + dx * r * 0.15,
        p.y + 0.15 + dy * r * 0.12,
        p.z + dz * r * 0.15,
        dx * speed,
        dy * speed + 1.1,
        dz * speed,
        this.scratchColor,
        r * this.range(0.34, 0.5),
        r * 0.12,
        this.range(0.34, 0.68),
        this.range(0.7, 0.95),
        -2.2,
        1.5,
        1.35,
      );
    }

    // High-velocity sparks.
    const sparkCount = Math.max(3, Math.round(9 * f));
    for (let i = 0; i < sparkCount; i++) {
      const theta = this.rand() * TAU;
      const phi = Math.acos(this.range(-0.1, 1));
      const speed = this.range(5.5, 12) * (0.6 + Math.min(1, r * 0.12));
      this.scratchColor.copy(c).lerp(white, this.range(0.25, 0.75));
      this.emitParticle(
        'glow',
        p.x,
        p.y + 0.15,
        p.z,
        Math.sin(phi) * Math.cos(theta) * speed,
        Math.cos(phi) * speed + 1.5,
        Math.sin(phi) * Math.sin(theta) * speed,
        this.scratchColor,
        0.085 + r * 0.006,
        0.02,
        this.range(0.4, 0.8),
        0.95,
        -9.5,
        0.7,
        1.3,
      );
    }

    // Lingering smoke glow (subtle, additive).
    const smokeCount = Math.max(1, Math.round(3 * f));
    for (let i = 0; i < smokeCount; i++) {
      this.scratchColor.copy(smoke).lerp(c, this.range(0, 0.25));
      this.emitParticle(
        'glow',
        p.x + this.range(-0.4, 0.4) * r * 0.3,
        p.y + this.range(0.2, 0.6) * r * 0.3,
        p.z + this.range(-0.4, 0.4) * r * 0.3,
        this.range(-0.4, 0.4),
        this.range(0.6, 1.4),
        this.range(-0.4, 0.4),
        this.scratchColor,
        r * 0.42,
        r * 0.8,
        this.range(0.6, 0.95),
        0.28,
        0.15,
        1.2,
        1.5,
      );
    }

    // Ground shockwave + optional camera-facing shock ring.
    this.scratchColor.copy(c);
    this.emitRing(p.x, p.y + 0.04, p.z, 0, 0, 0, 0.25 * r, 1.65 * r, 0.38, c, 0.8, false);
    this.emitRing(p.x, p.y + 0.2, p.z, 0, 0, 0, 0.15 * r, r * 0.95, 0.24, white, 0.55, true);
  }

  /** Energy beam (core + additive glow cylinder). */
  spawnBeam(from: Vec3, to: Vec3, color?: string | number, life = 0.28): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const a = vecOf(from, ZERO);
    const b = vecOf(to, addScaled(a, DEFAULT_DIR, 20));
    this.setColor(this.scratchColor, color, '#7fe7ff');
    this.emitBeamInternal(a, b, this.scratchColor, num(life, 0.28));
  }

  /** Enemy defeat: burst, ring, sparks and a comic callout. */
  spawnEnemyDefeat(pos: Vec3, color?: string | number): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const f = QUALITY_FRACTION[this.quality];
    this.setColor(this.scratchColorB, color, '#ff5d5d');
    const c = this.scratchColorB;
    const white = new THREE.Color('#fff1d0');

    this.emitParticle('star', p.x, p.y + 0.3, p.z, 0, 0.8, 0, c, 1.1, 0.2, 0.16, 1, 0, 0, 1.3, this.rand() * TAU);
    this.emitParticle('glow', p.x, p.y + 0.3, p.z, 0, 0.6, 0, c, 1.2, 0.2, 0.25, 0.7, 0, 0, 1.5);
    this.emitRing(p.x, p.y + 0.2, p.z, 0, 0.3, 0, 0.35, 2.3, 0.36, c, 0.85, true);
    this.emitRing(p.x, p.y + 0.05, p.z, 0, 0, 0, 0.3, 2.6, 0.42, c, 0.5, false);

    const count = Math.max(4, Math.round(14 * f));
    for (let i = 0; i < count; i++) {
      const theta = this.rand() * TAU;
      const phi = Math.acos(this.range(-0.2, 1));
      const speed = this.range(2.4, 6.4);
      this.scratchColor.copy(c).lerp(white, this.range(0.1, 0.55));
      this.emitParticle(
        'star',
        p.x,
        p.y + 0.35,
        p.z,
        Math.sin(phi) * Math.cos(theta) * speed,
        Math.cos(phi) * speed + 1.8,
        Math.sin(phi) * Math.sin(theta) * speed,
        this.scratchColor,
        0.24,
        0.05,
        this.range(0.38, 0.72),
        0.95,
        -5.5,
        1.1,
        1.3,
        this.rand() * TAU,
        this.range(-4, 4),
      );
    }

    if (this.quality !== 'low') {
      this.scratchColor.copy(c);
      this.spawnComicBurst({ x: p.x, y: p.y + 1.15, z: p.z }, this.pickDefeatText(), `#${this.scratchColor.getHexString()}`);
    }
  }

  private pickDefeatText(): string {
    const lines = ['K.O.!', 'BONK!', 'OUT!', 'WHAM!', 'ZAP!', 'BOOM!', 'FREEDOM!'];
    return lines[Math.floor(this.rand() * lines.length) % lines.length];
  }

  /** Comic starburst callout. Uses canvas text in browsers, DataTexture burst in Node. */
  spawnComicBurst(pos: Vec3, text = 'K.O.!', color: string | number = '#ffd24a'): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const cap = this.caps.comics;
    if (cap <= 0) return;
    this.pools.comics.visible = true;
    let index = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.comicCursor + k) % cap;
      const slot = this.comics[i];
      if (slot && !slot.active) {
        index = i;
        break;
      }
    }
    if (index < 0) index = this.comicCursor % cap;
    this.comicCursor = (index + 1) % cap;
    const slot = this.comics[index];
    if (!slot) return;

    const label = String(text ?? 'K.O.!').slice(0, 22) || 'K.O.!';
    this.setColor(this.scratchColor, color, '#ffd24a');
    slot.active = true;
    slot.age = 0;
    slot.life = 1.15;
    slot.baseScale = 1;
    slot.rise = 0.72;
    slot.tilt = this.range(-0.12, 0.12);
    slot.sprite.visible = true;
    slot.sprite.position.set(p.x, p.y + 0.25, p.z);
    slot.sprite.scale.set(2.6 * 0.55, 1.3 * 0.55, 1);
    slot.material.color.set('#ffffff');
    slot.material.opacity = 1;
    slot.material.rotation = slot.tilt;
    slot.sprite.userData.text = label;

    const ctx = this.ensureComicCanvas(slot);
    if (ctx && slot.canvas && slot.canvasTexture) {
      try {
        this.drawComicText(ctx, slot.canvas.width, slot.canvas.height, label, `#${this.scratchColor.getHexString()}`);
        slot.canvasTexture.needsUpdate = true;
        if (slot.material.map !== slot.canvasTexture) {
          slot.material.map = slot.canvasTexture;
          slot.material.needsUpdate = true;
        }
      } catch {
        if (slot.material.map !== this.textures.burst) {
          slot.material.map = this.textures.burst;
          slot.material.needsUpdate = true;
        }
        slot.material.color.copy(this.scratchColor);
      }
    } else {
      if (slot.material.map !== this.textures.burst) {
        slot.material.map = this.textures.burst;
        slot.material.needsUpdate = true;
      }
      slot.material.color.copy(this.scratchColor);
    }
  }

  private ensureComicCanvas(slot: ComicSlot): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    try {
      if (!slot.canvas) {
        const canvas = document.createElement('canvas');
        canvas.width = 192;
        canvas.height = 96;
        slot.canvas = canvas;
      }
      const ctx = slot.canvas.getContext('2d');
      if (!ctx) return null;
      if (!slot.canvasTexture) {
        const tex = new THREE.CanvasTexture(slot.canvas);
        tex.name = 'vfx-comic-text';
        tex.colorSpace = THREE.SRGBColorSpace;
        slot.canvasTexture = tex;
      }
      return ctx;
    } catch {
      return null;
    }
  }

  private drawComicText(ctx: CanvasRenderingContext2D, w: number, h: number, text: string, color: string): void {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    // Jagged burst backing plate.
    ctx.beginPath();
    const spikes = 14;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * TAU - Math.PI / 2;
      const rad = i % 2 === 0 ? 1 : 0.72;
      const jitter = 0.94 + 0.06 * Math.sin(i * 2.1);
      const x = cx + Math.cos(a) * (w / 2 - 3) * rad * jitter;
      const y = cy + Math.sin(a) * (h / 2 - 3) * rad * jitter;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#12131a';
    ctx.lineJoin = 'round';
    ctx.stroke();
    // Inner highlight ring.
    ctx.beginPath();
    ctx.ellipse(cx, cy, w * 0.32, h * 0.26, 0, 0, TAU);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.stroke();
    // Bold comic lettering.
    const size = clamp(Math.floor((w * 1.62) / Math.max(4, text.length)), 15, 34);
    ctx.font = `italic 900 ${size}px Impact, "Arial Black", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(4, size * 0.2);
    ctx.strokeStyle = '#12131a';
    ctx.strokeText(text, cx, cy + 2);
    ctx.fillStyle = '#fff7e6';
    ctx.fillText(text, cx, cy + 2);
  }

  /** Pickup sparkle: rising star, soft ring, a handful of upward glints. */
  spawnPickup(pos: Vec3, color?: string | number): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const p = vecOf(pos, ZERO);
    const f = QUALITY_FRACTION[this.quality];
    this.setColor(this.scratchColorB, color, '#ffd24a');
    const c = this.scratchColorB;
    const white = new THREE.Color('#fffbe8');

    this.emitRing(p.x, p.y + 0.1, p.z, 0, 0.4, 0, 0.16, 0.85, 0.38, c, 0.8, true);
    this.emitRing(p.x, p.y + 0.03, p.z, 0, 0, 0, 0.12, 0.6, 0.45, c, 0.45, false);
    this.emitParticle('star', p.x, p.y + 0.25, p.z, 0, 1.3, 0, c, 0.46, 0.12, 0.5, 1, 0, 0.8, 1.3, this.rand() * TAU, 2);
    const count = Math.max(2, Math.round(5 * f));
    for (let i = 0; i < count; i++) {
      const theta = this.rand() * TAU;
      const rad = this.range(0.6, 1.5);
      this.scratchColor.copy(c).lerp(white, this.range(0.1, 0.5));
      this.emitParticle(
        'glow',
        p.x + Math.cos(theta) * 0.12,
        p.y + 0.2,
        p.z + Math.sin(theta) * 0.12,
        Math.cos(theta) * rad * 0.5,
        this.range(1.2, 2.4),
        Math.sin(theta) * rad * 0.5,
        this.scratchColor,
        0.14,
        0.03,
        this.range(0.4, 0.7),
        0.9,
        -1.2,
        1.4,
        1.3,
      );
    }
  }

  /** Queue a volley of firework bursts around `origin` (defaults ahead of the player). */
  spawnFireworks(origin?: Vec3): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const o = vecOf(origin, { x: 0, y: 6, z: -8 });
    this.queueFireworks(o, this.quality === 'ultra' ? 7 : this.quality === 'high' ? 5 : this.quality === 'medium' ? 4 : 3);
  }

  private queueFireworks(origin: Vec3, bursts: number, spread = 4.5, height = 6): void {
    const f = QUALITY_FRACTION[this.quality];
    const colors = FIREWORK_COLORS;
    const n = Math.max(1, Math.min(bursts, this.caps.fireworks));
    for (let i = 0; i < n; i++) {
      if (this.fireworks.length >= this.caps.fireworks) break;
      const colHex = colors[(Math.floor(this.rand() * colors.length) + i) % colors.length];
      const color = new THREE.Color(colHex);
      this.fireworks.push({
        x: origin.x + this.range(-spread, spread),
        y: origin.y + height * this.range(0.45, 1.05),
        z: origin.z + this.range(-spread, spread),
        delay: 0.06 + i * 0.15 + this.rand() * 0.22,
        color,
        count: Math.max(6, Math.round(this.range(14, 22) * f)),
        scale: this.range(0.8, 1.3),
      });
    }
  }

  private explodeFirework(f: FireworkBurst): void {
    const white = new THREE.Color('#ffffff');
    const gold = new THREE.Color('#ffd166');
    this.emitParticle('star', f.x, f.y, f.z, 0, 0, 0, f.color, 2.6 * f.scale, 0.3, 0.3, 1, 0, 0, 1.4, this.rand() * TAU);
    this.emitRing(f.x, f.y, f.z, 0, 0, 0, 0.3, 4.4 * f.scale, 0.55, f.color, 0.6, true);
    for (let i = 0; i < f.count; i++) {
      const theta = this.rand() * TAU;
      const z = this.range(-1, 1);
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const speed = this.range(3.4, 7.6) * f.scale;
      const vx = Math.cos(theta) * r * speed;
      const vy = z * speed;
      const vz = Math.sin(theta) * r * speed;
      const pick = this.rand();
      if (pick < 0.58) this.scratchColor.copy(f.color);
      else if (pick < 0.82) this.scratchColor.copy(f.color).lerp(white, 0.7);
      else this.scratchColor.copy(f.color).lerp(gold, 0.6);
      this.emitParticle(
        'glow',
        f.x,
        f.y,
        f.z,
        vx,
        vy,
        vz,
        this.scratchColor,
        this.range(0.26, 0.4) * f.scale,
        0.05,
        this.range(0.7, 1.25),
        0.95,
        -4.4,
        1.15,
        1.25,
      );
    }
  }

  /**
   * Summon an unnecessarily large bald eagle that circles the arena for
   * `duration` seconds with flapping wings, a sparkle trail and fireworks.
   */
  spawnEagle(origin: Vec3, duration = 5): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const o = vecOf(origin, { x: 0, y: 6, z: -8 });
    this.buildEagleRig();
    const rig = this.eagle.group;
    if (!rig) return;
    const e = this.eagle;
    e.active = true;
    e.origin.set(o.x, o.y, o.z);
    e.age = 0;
    e.duration = clamp(num(duration, 5), 1, 20);
    e.trailTimer = 0;
    rig.visible = true;
    rig.position.set(o.x, o.y + 5, o.z - 13);
    if (rig.parent !== this.group) this.group.add(rig);
    this.queueFireworks(o, this.quality === 'ultra' ? 4 : this.quality === 'low' ? 2 : 3, 3.2, 4.5);
  }

  /** Signature burst for each style-energy ability. */
  spawnAbilityBurst(id: AbilityId, origin: Vec3): void {
    if (this.disposed) return;
    this.spawnedCount++;
    const o = vecOf(origin, ZERO);
    const f = QUALITY_FRACTION[this.quality];
    const ability = String(id || '') as AbilityId | string;

    const burst = (colorHex: string, count: number, extra?: { gravity?: number; drag?: number; rise?: number }): void => {
      this.scratchColorB.set(colorHex);
      const base = this.scratchColorB;
      const white = new THREE.Color('#ffffff');
      const gravity = extra?.gravity ?? -1.4;
      const drag = extra?.drag ?? 1.4;
      const rise = extra?.rise ?? 1.6;
      const n = Math.max(4, Math.round(count * f));
      for (let i = 0; i < n; i++) {
        const theta = this.rand() * TAU;
        const speed = this.range(1.6, 4.8);
        this.scratchColor.copy(base).lerp(white, this.range(0, 0.45));
        this.emitParticle(
          'star',
          o.x + this.range(-0.2, 0.2),
          o.y + this.range(-0.1, 0.3),
          o.z + this.range(-0.2, 0.2),
          Math.cos(theta) * speed,
          this.range(0.4, 2.2) * rise * 0.5,
          Math.sin(theta) * speed,
          this.scratchColor,
          this.range(0.22, 0.36),
          0.05,
          this.range(0.55, 1.05),
          0.95,
          gravity,
          drag,
          1.25,
          this.rand() * TAU,
          this.range(-3, 3),
        );
      }
    };

    switch (ability) {
      case 'bullet-time': {
        this.scratchColor.set('#57d7ff');
        const c = this.scratchColor;
        this.emitRing(o.x, o.y, o.z, 0, 0, 0, 0.3, 5.5, 0.9, c, 0.8, true, 0.6);
        this.emitRing(o.x, o.y, o.z, 0, 0, 0, 0.2, 3.2, 0.55, c, 0.9, true, -0.9);
        this.emitRing(o.x, o.y + 0.05, o.z, 0, 0, 0, 0.25, 7.5, 1.3, c, 0.45, false, 0.3);
        this.emitParticle('star', o.x, o.y, o.z, 0, 0.4, 0, c, 1.8, 0.3, 0.35, 1, 0, 0, 1.4, this.rand() * TAU);
        burst('#9bf6ff', 22, { gravity: 0.3, drag: 2.2, rise: 0.8 });
        break;
      }
      case 'freedom-overdrive': {
        const cols = ['#ff3b4e', '#ffffff', '#3b6bff', '#ffd24a'];
        for (let i = 0; i < 4; i++) {
          this.scratchColor.set(cols[i]);
          this.emitRing(o.x, o.y, o.z, 0, 0.5, 0, 0.3 + i * 0.15, 3.4 + i * 1.1, 0.55 + i * 0.1, this.scratchColor, 0.8, i % 2 === 0, i % 2 === 0 ? 0.8 : -0.5);
        }
        burst('#ff3b4e', 16);
        burst('#ffffff', 14);
        burst('#3b6bff', 16);
        this.queueFireworks(o, this.quality === 'low' ? 2 : 4, 3.5, 4);
        if (this.quality !== 'low') this.spawnComicBurst({ x: o.x, y: o.y + 1.4, z: o.z }, 'OVERDRIVE', '#ff3b4e');
        break;
      }
      case 'eagle-vision': {
        const c = new THREE.Color('#ffd24a');
        this.emitRing(o.x, o.y, o.z, 0, 0.2, 0, 0.35, 6.5, 0.85, c, 0.85, true, 0.4);
        this.emitRing(o.x, o.y + 0.05, o.z, 0, 0, 0, 0.25, 9.0, 1.2, c, 0.5, false, 0.2);
        this.emitRing(o.x, o.y, o.z, 0, 0, 0, 0.2, 4.2, 0.6, c, 0.75, true, -0.6);
        this.emitParticle('star', o.x, o.y, o.z, 0, 0.6, 0, c, 1.6, 0.25, 0.32, 1, 0, 0, 1.4, this.rand() * TAU);
        burst('#ffd24a', 24, { gravity: -0.4, drag: 1.2, rise: 1.8 });
        burst('#fff1b8', 12, { gravity: -0.4, drag: 1.2, rise: 1.8 });
        break;
      }
      case 'gravity-vacation': {
        const c = new THREE.Color('#b06bff');
        const c2 = new THREE.Color('#e0b3ff');
        this.emitRing(o.x, o.y, o.z, 0, 0.3, 0, 0.3, 6.2, 0.95, c, 0.85, true, 1.1);
        this.emitRing(o.x, o.y, o.z, 0, 0, 0, 0.2, 4.4, 0.7, c2, 0.8, true, -1.3);
        this.emitRing(o.x, o.y + 0.05, o.z, 0, 0, 0, 0.25, 8.5, 1.35, c, 0.5, false, 0.5);
        this.emitParticle('star', o.x, o.y, o.z, 0, 0.2, 0, c, 2.0, 0.2, 0.36, 1, 0, 0, 1.4, this.rand() * TAU);
        burst('#b06bff', 24, { gravity: 0.9, drag: 2.0, rise: 1.0 });
        burst('#e0b3ff', 12, { gravity: 0.4, drag: 2.4, rise: 0.8 });
        break;
      }
      case 'american-dream': {
        this.queueFireworks(o, this.quality === 'ultra' ? 6 : this.quality === 'low' ? 3 : 4, 5, 7);
        const c = new THREE.Color('#ffd24a');
        this.emitRing(o.x, o.y, o.z, 0, 0.3, 0, 0.35, 6.8, 0.9, c, 0.8, true, 0.5);
        this.emitRing(o.x, o.y + 0.05, o.z, 0, 0, 0, 0.3, 9.5, 1.25, c, 0.5, false, 0.2);
        this.emitParticle('star', o.x, o.y, o.z, 0, 0.6, 0, c, 2.2, 0.3, 0.4, 1, 0, 0, 1.4, this.rand() * TAU);
        burst('#ffd24a', 20, { gravity: -1.0, drag: 1.2, rise: 1.6 });
        burst('#8dff7a', 14, { gravity: -1.0, drag: 1.2, rise: 1.6 });
        burst('#ff3b4e', 12, { gravity: -1.0, drag: 1.2, rise: 1.6 });
        if (this.quality !== 'low') this.spawnComicBurst({ x: o.x, y: o.y + 1.5, z: o.z }, 'AMERICAN DREAM', '#ffd24a');
        break;
      }
      default: {
        const c = new THREE.Color('#ffd24a');
        this.emitRing(o.x, o.y, o.z, 0, 0.2, 0, 0.3, 4.5, 0.7, c, 0.8, true, 0.4);
        this.emitParticle('star', o.x, o.y, o.z, 0, 0.4, 0, c, 1.4, 0.25, 0.3, 1, 0, 0, 1.4, this.rand() * TAU);
        burst('#ffd24a', 16);
        break;
      }
    }
  }

  /**
   * Slow motion for VFX playback. `strength` (0..1) is the fraction of time
   * removed (matching `1 - timeScale`), so 0.8 -> 20% playback speed.
   */
  setSlowMo(active: boolean, strength = 0.5): void {
    if (this.disposed) return;
    this.slowMoActive = !!active;
    const s = clamp01(num(strength, 0.5));
    this.slowMoScale = this.slowMoActive ? clamp(1 - s, 0.08, 1) : 1;
  }

  /** True while slow-motion scaling is engaged. */
  isSlowMo(): boolean {
    return this.slowMoActive;
  }

  // -------------------------------------------------------------------------
  // Event bridge
  // -------------------------------------------------------------------------

  /** Translate a CombatSystem VFX event (or any `{ type, ... }` payload) into effects. */
  handleCombatEvent(event: CombatVfxEvent | { type: string; [k: string]: any }): void {
    if (this.disposed) return;
    try {
      this.processCombatEvent(event);
    } catch {
      /* malformed events must never interrupt combat */
    }
  }

  private processCombatEvent(event: unknown): void {
    if (!event || typeof event !== 'object') return;
    const e = event as Record<string, any>;
    const rawType = typeof e.type === 'string' ? e.type : '';
    if (!rawType) return;
    const type = rawType
      .toLowerCase()
      .replace(/^combat[:./]/, '')
      .replace(/^vfx[:./]/, '');
    const profile = typeof e.vfxProfile === 'string' ? e.vfxProfile : '';
    const element = typeof e.element === 'string' ? e.element : 'none';
    const palette = profileColors(profile, element);
    const explicit = e.color !== undefined && e.color !== null ? optionalColor(e.color) : null;
    const main = explicit ?? palette[0];

    switch (type) {
      case 'muzzle':
      case 'muzzle-flash':
      case 'muzzleflash':
      case 'shot':
      case 'fire': {
        const pos = vecOf(e.position ?? e.pos ?? e.origin, ZERO);
        const dir = dirOf(e.direction ?? e.dir ?? e.forward, DEFAULT_DIR);
        this.spawnMuzzleFlash(pos, dir, main, num(e.scale, 1));
        break;
      }
      case 'tracer':
      case 'projectile': {
        const from = vecOf(e.from ?? e.origin ?? e.position, ZERO);
        const to = vecOf(
          e.to ?? e.end ?? e.target,
          addScaled(from, dirOf(e.direction ?? e.dir, DEFAULT_DIR), num(e.range ?? e.distance, 30)),
        );
        const col = explicit ?? (element !== 'none' ? palette[0] : palette[1]);
        this.spawnTracer(from, to, col, e.hit === true ? 0.05 : 0.034);
        break;
      }
      case 'impact':
      case 'hit': {
        const pos = vecOf(e.position ?? e.pos ?? e.point, ZERO);
        const normal = optionalVec(e.normal);
        const crit = e.crit === true;
        const scale = num(e.scale, 1) * (crit ? 1.45 : 1);
        const col = explicit ?? (crit ? '#fff4c2' : main);
        this.spawnImpact(pos, col, scale, normal ?? undefined);
        if (e.splash === true) this.spawnExplosion(pos, clamp(num(e.radius, 1.15), 0.6, 2.2), main);
        break;
      }
      case 'explosion':
      case 'splash': {
        const pos = vecOf(e.position ?? e.pos, ZERO);
        this.spawnExplosion(pos, num(e.radius, 2.6), explicit ?? (profile ? palette[1] : main));
        break;
      }
      case 'beam': {
        const from = vecOf(e.from ?? e.origin ?? e.position, ZERO);
        const to = vecOf(
          e.to ?? e.end ?? e.target,
          addScaled(from, dirOf(e.direction ?? e.dir, DEFAULT_DIR), num(e.range ?? e.distance, 30)),
        );
        this.spawnBeam(from, to, main, num(e.life, 0.26));
        break;
      }
      case 'special': {
        const pos = vecOf(e.position ?? e.pos ?? e.origin, ZERO);
        const special = typeof e.special === 'string' ? e.special : typeof e.kind === 'string' ? e.kind : 'special';
        const label = typeof e.label === 'string' ? e.label : '';
        const direction = optionalVec(e.direction);
        this.spawnSpecial(pos, special, label, main, palette[1], direction);
        break;
      }
      case 'reload':
      case 'reload-start':
      case 'reload-finish':
      case 'reload-complete':
      case 'reload-end': {
        const pos = vecOf(e.position ?? e.pos, ZERO);
        const finish =
          e.phase === 'finish' ||
          e.phase === 'complete' ||
          type.includes('finish') ||
          type.includes('complete') ||
          type.includes('end');
        this.spawnReloadCue(pos, finish, main);
        break;
      }
      case 'weapon-switch':
      case 'weapon-switched':
      case 'switch': {
        const pos = vecOf(e.position ?? e.pos, ZERO);
        this.spawnSwitchCue(pos, main, palette[1]);
        break;
      }
      case 'enemy-defeat':
      case 'defeat':
      case 'kill':
      case 'elimination': {
        this.spawnEnemyDefeat(vecOf(e.position ?? e.pos, ZERO), explicit ?? '#ff5d5d');
        break;
      }
      case 'pickup':
      case 'collect': {
        this.spawnPickup(vecOf(e.position ?? e.pos, ZERO), main);
        break;
      }
      case 'ability':
      case 'ability-burst': {
        const id = (e.abilityId ?? e.id ?? e.ability ?? 'bullet-time') as AbilityId;
        this.spawnAbilityBurst(id, vecOf(e.origin ?? e.position ?? e.pos, ZERO));
        break;
      }
      case 'comic':
      case 'comic-burst': {
        this.spawnComicBurst(
          vecOf(e.position ?? e.pos ?? e.origin, ZERO),
          typeof e.text === 'string' ? e.text : 'K.O.!',
          main,
        );
        break;
      }
      case 'eagle': {
        this.spawnEagle(vecOf(e.origin ?? e.position ?? e.pos, ZERO), num(e.duration, 5));
        break;
      }
      case 'fireworks': {
        this.spawnFireworks(vecOf(e.origin ?? e.position ?? e.pos, { x: 0, y: 6, z: -8 }));
        break;
      }
      case 'slowmo':
      case 'slow-mo': {
        this.setSlowMo(e.active !== false && e.on !== false && e.enabled !== false, num(e.strength, 0.5));
        break;
      }
      default:
        break;
    }
  }

  private spawnSpecial(
    pos: Vec3,
    special: string,
    label: string,
    color: string,
    altColor: string,
    direction: Vec3 | null,
  ): void {
    this.spawnedCount++;
    const key = `${special} ${label}`.toLowerCase();
    const f = QUALITY_FRACTION[this.quality];
    const dir = direction ? dirOf(direction, DEFAULT_DIR) : DEFAULT_DIR;
    const isParticleBurst = (colorHex: string, count: number, speedMin: number, speedMax: number, gravity: number, size: number): void => {
      this.scratchColorB.set(colorHex);
      const base = this.scratchColorB;
      const white = new THREE.Color('#ffffff');
      const n = Math.max(3, Math.round(count * f));
      for (let i = 0; i < n; i++) {
        const theta = this.rand() * TAU;
        const vx = Math.cos(theta) * this.range(speedMin, speedMax) + dir.x * 2.2;
        const vz = Math.sin(theta) * this.range(speedMin, speedMax) + dir.z * 2.2;
        const vy = this.range(0.3, 1) * this.range(speedMin, speedMax) * 0.55 + dir.y * 1.5;
        this.scratchColor.copy(base).lerp(white, this.range(0, 0.5));
        this.emitParticle('star', pos.x, pos.y, pos.z, vx, vy, vz, this.scratchColor, size, 0.04, this.range(0.4, 0.85), 0.95, gravity, 1.3, 1.3, this.rand() * TAU, this.range(-3, 3));
      }
    };

    if (key.includes('gravity') || key.includes('vortex') || key.includes('blackhole') || key.includes('pull')) {
      this.scratchColor.set('#b06bff');
      const c = this.scratchColor;
      this.emitRing(pos.x, pos.y, pos.z, 0, 0.2, 0, 0.3, 4.2, 0.7, c, 0.85, true, 1.1);
      this.emitRing(pos.x, pos.y, pos.z, 0, 0, 0, 0.2, 2.6, 0.5, new THREE.Color('#e0b3ff'), 0.8, true, -1.4);
      isParticleBurst('#b06bff', 14, 1.5, 4, 0.8, 0.26);
      if (label && this.quality !== 'low' && label.length <= 16) this.spawnComicBurst({ x: pos.x, y: pos.y + 1.1, z: pos.z }, label, '#b06bff');
      return;
    }
    if (key.includes('time') || key.includes('chrono') || key.includes('slow') || key.includes('freeze') || key.includes('ice') || key.includes('cryo')) {
      this.scratchColor.set(key.includes('ice') || key.includes('cryo') ? '#8fe9ff' : '#57d7ff');
      const c = this.scratchColor;
      this.emitRing(pos.x, pos.y, pos.z, 0, 0, 0, 0.25, 3.8, 0.8, c, 0.85, true, 0.7);
      this.emitRing(pos.x, pos.y, pos.z, 0, 0, 0, 0.18, 2.3, 0.5, this.scratchColor, 0.75, true, -0.9);
      isParticleBurst('#9bf6ff', 10, 1.2, 3.2, 0.1, 0.22);
      if (label && this.quality !== 'low' && label.length <= 16) this.spawnComicBurst({ x: pos.x, y: pos.y + 1.1, z: pos.z }, label, '#57d7ff');
      return;
    }
    if (key.includes('freedom') || key.includes('eagle') || key.includes('patriot') || key.includes('star')) {
      this.scratchColor.set('#ffd24a');
      const c = this.scratchColor;
      this.emitRing(pos.x, pos.y, pos.z, 0, 0.2, 0, 0.3, 3.6, 0.65, c, 0.85, true, 0.5);
      this.emitParticle('star', pos.x, pos.y, pos.z, 0, 0.6, 0, c, 1.5, 0.2, 0.3, 1, 0, 0, 1.4, this.rand() * TAU);
      isParticleBurst('#ffd24a', 12, 2, 4.5, -0.8, 0.26);
      if (label && this.quality !== 'low' && label.length <= 16) this.spawnComicBurst({ x: pos.x, y: pos.y + 1.1, z: pos.z }, label, '#ffd24a');
      return;
    }
    if (key.includes('quantum') || key.includes('phase')) {
      this.scratchColor.set('#ff6ff2');
      const c = this.scratchColor;
      this.emitRing(pos.x, pos.y, pos.z, 0, 0, 0, 0.25, 3.2, 0.6, c, 0.85, true, 1.3);
      this.emitRing(pos.x, pos.y, pos.z, 0, 0.1, 0, 0.18, 2.2, 0.45, new THREE.Color('#9d7bff'), 0.8, true, -1.1);
      isParticleBurst('#ff6ff2', 12, 1.8, 4.2, -0.3, 0.24);
      if (label && this.quality !== 'low' && label.length <= 16) this.spawnComicBurst({ x: pos.x, y: pos.y + 1.1, z: pos.z }, label, '#ff6ff2');
      return;
    }
    if (key.includes('ricochet') || key.includes('pierce') || key.includes('bounce')) {
      this.scratchColor.set(color);
      const c = this.scratchColor;
      this.emitParticle('star', pos.x, pos.y, pos.z, dir.x * 1.5, 0.6, dir.z * 1.5, c, 0.55, 0.08, 0.14, 1, -2, 1, 1.3, this.rand() * TAU);
      this.emitRing(pos.x, pos.y, pos.z, 0, 0, 0, 0.12, 1.1, 0.26, c, 0.7, true);
      isParticleBurst(color, 6, 2, 5, -5, 0.16);
      return;
    }
    if (key.includes('nuke') || key.includes('deficit') || key.includes('gdp') || key.includes('detonate') || key.includes('mushroom')) {
      this.spawnExplosion(pos, 5.5, color);
      this.queueFireworks(pos, this.quality === 'low' ? 2 : 4, 4.5, 7);
      if (label && this.quality !== 'low' && label.length <= 16) this.spawnComicBurst({ x: pos.x, y: pos.y + 1.6, z: pos.z }, label, color);
      return;
    }

    // Generic special: ring, star flash, directional particle fan.
    this.scratchColor.set(color);
    const c = this.scratchColor;
    this.emitRing(pos.x, pos.y + 0.1, pos.z, 0, 0.1, 0, 0.22, 2.3, 0.42, c, 0.8, true, 0.6);
    this.emitParticle('star', pos.x, pos.y + 0.1, pos.z, dir.x * 1.2, 0.5, dir.z * 1.2, c, 0.9, 0.15, 0.2, 1, 0, 0, 1.3, this.rand() * TAU);
    isParticleBurst(color, 9, 1.6, 4.2, -4, 0.22);
    this.scratchColor.set(altColor);
    this.emitParticle('glow', pos.x, pos.y + 0.1, pos.z, dir.x * 2, 0.4, dir.z * 2, this.scratchColor, 0.6, 0.15, 0.28, 0.6, 0, 1.5, 1.5);
    if (label && this.quality !== 'low' && label.length <= 16 && !key.includes('ricochet')) {
      this.spawnComicBurst({ x: pos.x, y: pos.y + 1.05, z: pos.z }, label, color);
    }
  }

  private spawnReloadCue(pos: Vec3, finish: boolean, color: string): void {
    this.spawnedCount++;
    this.scratchColorB.set(finish ? '#9dff8a' : color);
    const c = this.scratchColorB;
    const white = new THREE.Color('#ffffff');
    const y = pos.y + 0.25;
    if (finish) {
      this.emitParticle('star', pos.x, y, pos.z, 0, 0.5, 0, c, 0.55, 0.1, 0.16, 1, 0, 0, 1.3, this.rand() * TAU);
      this.emitRing(pos.x, y, pos.z, 0, 0.1, 0, 0.15, 0.8, 0.26, c, 0.75, true);
      const n = Math.max(2, Math.round(4 * QUALITY_FRACTION[this.quality]));
      for (let i = 0; i < n; i++) {
        this.scratchColor.copy(c).lerp(white, this.range(0.1, 0.5));
        this.emitParticle('glow', pos.x, y, pos.z, this.range(-1.2, 1.2), this.range(0.8, 1.8), this.range(-1.2, 1.2), this.scratchColor, 0.1, 0.02, 0.3, 0.9, -3, 1.5, 1.4);
      }
    } else {
      this.emitRing(pos.x, y, pos.z, 0, -0.2, 0, 0.75, 0.28, 0.32, c, 0.55, true);
      this.emitParticle('glow', pos.x, y, pos.z, 0, 0.3, 0, c, 0.4, 0.12, 0.24, 0.55, 0, 0, 1.4);
    }
  }

  private spawnSwitchCue(pos: Vec3, color: string, altColor: string): void {
    this.spawnedCount++;
    const y = pos.y + 0.3;
    this.scratchColorB.set(color);
    const c = this.scratchColorB;
    this.emitRing(pos.x, y, pos.z, 0, 0.3, 0, 0.25, 1.8, 0.32, c, 0.7, true, 0.5);
    this.emitRing(pos.x, pos.y + 0.05, pos.z, 0, 0, 0, 0.2, 1.6, 0.4, c, 0.45, false);
    this.emitParticle('star', pos.x, y, pos.z, 0, 0.7, 0, c, 0.6, 0.12, 0.2, 0.95, 0, 0, 1.3, this.rand() * TAU);
    this.scratchColor.set(altColor);
    this.emitParticle('glow', pos.x, y, pos.z, 0, 0.5, 0, this.scratchColor, 0.55, 0.12, 0.28, 0.65, 0, 0.5, 1.5);
    const n = Math.max(2, Math.round(4 * QUALITY_FRACTION[this.quality]));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + this.rand() * 0.4;
      this.scratchColor.copy(c).lerp(new THREE.Color('#ffffff'), 0.35);
      this.emitParticle('glow', pos.x + Math.cos(a) * 0.25, y, pos.z + Math.sin(a) * 0.25, Math.cos(a) * 1.2, this.range(0.3, 1.1), Math.sin(a) * 1.2, this.scratchColor, 0.12, 0.03, 0.3, 0.85, -1, 1.8, 1.4);
    }
  }

  // -------------------------------------------------------------------------
  // Quality / stats / clear / dispose
  // -------------------------------------------------------------------------

  /** Switch runtime caps without reallocating pools. */
  setQuality(quality: OperationVfxQuality): void {
    if (this.disposed) return;
    if (quality !== 'low' && quality !== 'medium' && quality !== 'high' && quality !== 'ultra') return;
    this.quality = quality;
    this.caps = capsForQuality(quality);
    // Deactivate slots beyond the new caps.
    for (let i = this.caps.particles; i < MAX_PARTICLES; i++) this.deactivateParticle(this.particles[i]);
    for (let i = this.caps.rings; i < MAX_RINGS; i++) this.deactivateRing(this.rings[i]);
    for (let i = this.caps.tracers; i < MAX_TRACERS; i++) this.deactivateTracer(this.tracers[i]);
    for (let i = this.caps.beams; i < MAX_BEAMS; i++) this.deactivateBeam(this.beams[i]);
    for (let i = this.caps.comics; i < MAX_COMICS; i++) this.deactivateComic(this.comics[i]);
    if (this.fireworks.length > this.caps.fireworks) this.fireworks.length = this.caps.fireworks;
  }

  getQuality(): OperationVfxQuality {
    return this.quality;
  }

  /** Current active effect instances and cumulative spawned count. */
  getStats(): OperationVfxStats {
    let active = 0;
    for (let i = 0; i < this.caps.particles; i++) if (this.particles[i]?.active) active++;
    for (let i = 0; i < this.caps.rings; i++) if (this.rings[i]?.active) active++;
    for (let i = 0; i < this.caps.tracers; i++) if (this.tracers[i]?.active) active++;
    for (let i = 0; i < this.caps.beams; i++) if (this.beams[i]?.active) active++;
    for (let i = 0; i < this.caps.comics; i++) if (this.comics[i]?.active) active++;
    active += this.fireworks.length;
    if (this.eagle.active) active += 1;
    return { active, spawned: this.spawnedCount };
  }

  /** Deactivate every pooled effect, pending firework and the eagle. Keeps pools allocated. */
  clear(): void {
    if (this.disposed) return;
    for (let i = 0; i < MAX_PARTICLES; i++) this.deactivateParticle(this.particles[i]);
    for (let i = 0; i < MAX_RINGS; i++) this.deactivateRing(this.rings[i]);
    for (let i = 0; i < MAX_TRACERS; i++) this.deactivateTracer(this.tracers[i]);
    for (let i = 0; i < MAX_BEAMS; i++) this.deactivateBeam(this.beams[i]);
    for (let i = 0; i < MAX_COMICS; i++) this.deactivateComic(this.comics[i]);
    this.particleCursor = 0;
    this.ringCursor = 0;
    this.tracerCursor = 0;
    this.beamCursor = 0;
    this.comicCursor = 0;
    this.fireworks.length = 0;
    for (const pool of Object.values(this.pools)) pool.visible = false;
    this.eagle.active = false;
    this.eagle.age = 0;
    if (this.eagle.group) {
      this.eagle.group.visible = false;
      this.eagle.group.parent?.remove(this.eagle.group);
    }
    this.slowMoActive = false;
    this.slowMoScale = 1;
  }

  /** Release every GPU resource and detach the group from the scene. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    for (const p of this.particles) {
      p.material.dispose();
    }
    for (const r of this.rings) r.material.dispose();
    for (const t of this.tracers) t.material.dispose();
    for (const b of this.beams) {
      b.glowMat.dispose();
      b.coreMat.dispose();
    }
    for (const c of this.comics) {
      c.material.dispose();
      if (c.canvasTexture) c.canvasTexture.dispose();
    }
    this.sharedGeometry.ring.dispose();
    this.sharedGeometry.cylinder.dispose();
    for (const t of this.textures.all) t.dispose();
    if (this.eagle.group) {
      for (const g of this.eagle.ownedGeometries) g.dispose();
      for (const m of this.eagle.ownedMaterials) m.dispose();
      this.eagle.ownedGeometries.length = 0;
      this.eagle.ownedMaterials.length = 0;
      this.eagle.group.clear();
    }
    this.scene.remove(this.group);
    this.group.clear();
  }

  // -------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------

  /** Advance all active effects. Safe for any dt (non-finite/negative = 0, clamped to 0.1 s). */
  update(dt: number, camera?: THREE.Camera): void {
    if (this.disposed) return;
    const raw = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const step = raw * this.slowMoScale;
    if (step <= 0) return;
    if (camera) {
      try {
        camera.updateWorldMatrix(true, false);
      } catch {
        /* ignore detached cameras */
      }
    }

    // --- particles ---------------------------------------------------------
    const pCap = this.caps.particles;
    for (let i = 0; i < pCap; i++) {
      const p = this.particles[i];
      if (!p || !p.active) continue;
      p.age += step;
      if (p.age >= p.life) {
        this.deactivateParticle(p);
        continue;
      }
      const t = p.age / p.life;
      const pos = p.sprite.position;
      pos.x += p.vx * step;
      pos.y += p.vy * step;
      pos.z += p.vz * step;
      p.vy += p.gravity * step;
      const damp = 1 / (1 + p.drag * step);
      p.vx *= damp;
      p.vy *= damp;
      p.vz *= damp;
      const size = p.size0 + (p.size1 - p.size0) * t;
      p.sprite.scale.setScalar(Math.max(0.001, size));
      p.material.opacity = clamp01(p.alpha * Math.pow(Math.max(0, 1 - t), p.fadePow));
      if (p.spin !== 0) {
        p.rot += p.spin * step;
        p.material.rotation = p.rot;
      }
      if (!Number.isFinite(pos.x + pos.y + pos.z + size + p.material.opacity)) {
        this.deactivateParticle(p);
      }
    }

    // --- rings -------------------------------------------------------------
    const rCap = this.caps.rings;
    for (let i = 0; i < rCap; i++) {
      const r = this.rings[i];
      if (!r || !r.active) continue;
      r.age += step;
      if (r.age >= r.life) {
        this.deactivateRing(r);
        continue;
      }
      const t = r.age / r.life;
      const pos = r.mesh.position;
      pos.x += r.vx * step;
      pos.y += r.vy * step;
      pos.z += r.vz * step;
      const eased = 1 - Math.pow(1 - t, 3);
      const radius = r.r0 + (r.r1 - r.r0) * eased;
      r.mesh.scale.setScalar(Math.max(0.001, radius));
      if (r.billboard) {
        if (camera) {
          camera.getWorldQuaternion(this.tmpQuat);
          r.mesh.quaternion.copy(this.tmpQuat);
          if (r.spin !== 0) r.mesh.rotateZ(r.spin * r.age);
        } else {
          r.mesh.rotation.set(0, 0, r.spin * r.age);
        }
      } else {
        r.mesh.rotation.set(-Math.PI / 2, 0, r.spin * r.age);
      }
      r.material.opacity = clamp01(r.alpha * Math.pow(1 - t, 1.6));
      if (!Number.isFinite(pos.x + pos.y + pos.z + radius + r.material.opacity)) {
        this.deactivateRing(r);
      }
    }

    // --- tracers -----------------------------------------------------------
    const tCap = this.caps.tracers;
    for (let i = 0; i < tCap; i++) {
      const t = this.tracers[i];
      if (!t || !t.active) continue;
      t.age += step;
      if (t.age >= t.life) {
        this.deactivateTracer(t);
        continue;
      }
      const u = t.age / t.life;
      t.material.opacity = 0.95 * Math.pow(1 - u, 1.2);
      const w = t.width * (1 - 0.5 * u);
      t.mesh.scale.set(w, t.length, w);
    }

    // --- beams -------------------------------------------------------------
    const bCap = this.caps.beams;
    for (let i = 0; i < bCap; i++) {
      const b = this.beams[i];
      if (!b || !b.active) continue;
      b.age += step;
      if (b.age >= b.life) {
        this.deactivateBeam(b);
        continue;
      }
      const t = b.age / b.life;
      const fade = Math.pow(1 - t, 1.35);
      const flicker = 1 + 0.16 * Math.sin(b.age * 70 + b.phase);
      const w = b.width;
      b.glowMat.opacity = clamp01(0.52 * fade * flicker);
      b.coreMat.opacity = clamp01(0.95 * fade);
      const coreScale = w * 0.34 * (0.75 + 0.35 * (1 - t));
      const glowScale = w * (1 + 0.12 * Math.sin(b.age * 55 + b.phase));
      b.glow.scale.x = glowScale;
      b.glow.scale.z = glowScale;
      b.core.scale.x = coreScale;
      b.core.scale.z = coreScale;
    }

    // --- comic bursts ------------------------------------------------------
    const cCap = this.caps.comics;
    for (let i = 0; i < cCap; i++) {
      const c = this.comics[i];
      if (!c || !c.active) continue;
      c.age += step;
      if (c.age >= c.life) {
        this.deactivateComic(c);
        continue;
      }
      const t = c.age / c.life;
      const pop = t < 0.18 ? easeOutBack(t / 0.18) : 1;
      const settle = 1 + 0.035 * Math.sin(c.age * 18);
      const s = Math.max(0.05, c.baseScale * (0.55 + 0.45 * pop) * settle * (1 - 0.08 * t));
      c.sprite.scale.set(2.6 * s, 1.3 * s, 1);
      c.sprite.position.y += c.rise * step;
      c.material.opacity = t < 0.72 ? 1 : clamp01(1 - (t - 0.72) / 0.28);
      c.material.rotation = c.tilt + Math.sin(c.age * 6) * 0.03;
      if (!Number.isFinite(c.sprite.position.y + s + c.material.opacity)) {
        this.deactivateComic(c);
      }
    }

    // --- pending firework bursts ------------------------------------------
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const f = this.fireworks[i];
      f.delay -= step;
      if (f.delay <= 0) {
        this.fireworks.splice(i, 1);
        this.explodeFirework(f);
      }
    }

    // --- eagle -------------------------------------------------------------
    if (this.eagle.active) this.updateEagle(step);
  }

  private updateEagle(step: number): void {
    const e = this.eagle;
    const rig = e.group;
    if (!rig) {
      e.active = false;
      return;
    }
    e.age += step;
    if (e.age >= e.duration) {
      const o = e.origin;
      this.queueFireworks({ x: o.x, y: o.y + 1, z: o.z }, this.quality === 'low' ? 2 : 4, 5, 7);
      this.emitParticle('star', rig.position.x, rig.position.y, rig.position.z, 0, 0, 0, new THREE.Color('#ffd24a'), 3.4, 0.3, 0.3, 1, 0, 0, 1.4, this.rand() * TAU);
      e.active = false;
      rig.visible = false;
      rig.parent?.remove(rig);
      return;
    }
    const t = clamp01(e.age / e.duration);
    const radius = 13;
    const loop = t * TAU * 1.15 + Math.PI * 0.12;
    const x = e.origin.x + Math.sin(loop) * radius;
    const z = e.origin.z - Math.cos(loop) * radius;
    const y = e.origin.y + 5 + Math.sin(t * Math.PI) * 3.4 + Math.sin(loop * 2) * 0.8;
    rig.position.set(x, y, z);

    // Face travel direction (model forward = -Z).
    const dx = Math.cos(loop);
    const dz = Math.sin(loop);
    rig.rotation.set(Math.sin(t * Math.PI) * 0.12, Math.atan2(-dx, -dz), 0);
    rig.rotateZ(-0.34 + Math.sin(e.age * 2.1) * 0.06);

    // Flap wings.
    const flap = Math.sin(e.age * 9.5);
    if (e.wingL) e.wingL.rotation.z = 0.16 + flap * 0.52;
    if (e.wingR) e.wingR.rotation.z = -0.16 - flap * 0.52;

    // Sparkle trail.
    e.trailTimer -= step;
    let guard = 0;
    while (e.trailTimer <= 0 && guard < 3) {
      e.trailTimer += 0.085;
      guard++;
      const tail = rig.position;
      const gold = new THREE.Color('#ffd24a');
      this.scratchColor.copy(gold).lerp(new THREE.Color('#fff7e0'), this.range(0, 0.6));
      this.emitParticle(
        'star',
        tail.x + this.range(-0.6, 0.6),
        tail.y + this.range(-0.5, 0.5),
        tail.z + this.range(-0.6, 0.6),
        this.range(-0.6, 0.6),
        this.range(-0.5, 0.3),
        this.range(-0.6, 0.6),
        this.scratchColor,
        this.range(0.35, 0.6),
        0.04,
        this.range(0.55, 0.95),
        0.9,
        -0.8,
        1.3,
        1.4,
        this.rand() * TAU,
        this.range(-2, 2),
      );
    }
    if (!Number.isFinite(rig.position.x + rig.position.y + rig.position.z + rig.rotation.y)) {
      e.active = false;
      rig.visible = false;
      rig.parent?.remove(rig);
    }
  }

  // -------------------------------------------------------------------------
  // Slot deactivation
  // -------------------------------------------------------------------------

  private deactivateParticle(p: ParticleSlot | undefined): void {
    if (!p || !p.active) return;
    p.active = false;
    p.sprite.visible = false;
    p.material.opacity = 0;
  }

  private deactivateRing(r: RingSlot | undefined): void {
    if (!r || !r.active) return;
    r.active = false;
    r.mesh.visible = false;
    r.material.opacity = 0;
  }

  private deactivateTracer(t: TracerSlot | undefined): void {
    if (!t || !t.active) return;
    t.active = false;
    t.mesh.visible = false;
    t.material.opacity = 0;
  }

  private deactivateBeam(b: BeamSlot | undefined): void {
    if (!b || !b.active) return;
    b.active = false;
    b.glow.visible = false;
    b.core.visible = false;
    b.glowMat.opacity = 0;
    b.coreMat.opacity = 0;
  }

  private deactivateComic(c: ComicSlot | undefined): void {
    if (!c || !c.active) return;
    c.active = false;
    c.sprite.visible = false;
    c.material.opacity = 0;
  }
}

function optionalColor(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `#${clamp(Math.floor(value), 0, 0xffffff).toString(16).padStart(6, '0')}`;
  }
  if (typeof value === 'string' && value.length > 0) {
    try {
      const c = new THREE.Color(value);
      if (Number.isFinite(c.r + c.g + c.b)) return value;
    } catch {
      return null;
    }
  }
  return null;
}
