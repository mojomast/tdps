/**
 * Tidewater Skatepark — pastel concrete wave park on the Marisol Bay coast.
 *
 * OWNER: district/park agent. Local coordinates, +Y up, +X east, +Z south.
 * East gate: x ≈ +42.5, z ∈ [-6, 6], open at ground level.
 * Main spawn: (30, 0, 0), yaw +π/2 (facing -X, west into the park).
 *
 * Every rideable surface sits at y >= 0.02 except ramp entry edges that meet
 * the global ground at y = 0. The bowl is a *raised* flow basin: floor 0.04,
 * coping 1.0, with a smooth keyhole roll-in chute and an access ramp.
 *
 * Layout map (approx):
 *   entry arch @ (42.3, 0), pro shop (30.6, 11.5), bleachers (31.5, -12.4)
 *   funbox (-2, 5) 4×3 @0.9, pyramid (14,-16) @0.8
 *   big quarter + extension: entry x=-31, coping x=-35.2, H 2.4 / 2.85
 *   flow bowl (-16,-20) rim 1.0, chute/access on +X
 *   mini ramp x∈[-3.2,3.2], z∈[-38.6,-25.4], H 1.4, access ramp on +X
 *   roll-in deck (6..12, 26..30) @1.6, stairs +X, hubba on south side
 *   street: manual pads, 3 ledges, 5 flat bars/kinked rails, stair rail
 */
import * as THREE from 'three';
import type {
  DistrictBuild,
  GrindTarget,
  ObstacleDefinition,
  SurfaceKind,
  Vec3,
} from '../../contracts';
import { DistrictKit, eulerQuat } from '../kit/DistrictKit';
import { makeTextTexture, materials } from '../../rendering/Materials';

const DOM = typeof document !== 'undefined';
const HALF_PI = Math.PI / 2;
const DISTRICT = 'park' as const;

// ---------------------------------------------------------------------------
// Palette (matches docs/GAME_DESIGN.md — golden-hour coastal zine)
// ---------------------------------------------------------------------------
const C = {
  cream: '#f1e6d0',
  creamLight: '#f8f0df',
  creamDeep: '#d9cbb1',
  seafoam: '#8fd0c8',
  sea: '#4fae9f',
  teal: '#1f8a8c',
  deepTeal: '#2e5c66',
  navy: '#23455a',
  navyDeep: '#18323f',
  coral: '#ef7c4f',
  coralDeep: '#d95f3c',
  marigold: '#f2b33d',
  sun: '#ffd166',
  sand: '#e6d3ae',
  sandLight: '#f0e1c3',
  ink: '#1f2528',
  white: '#fff8ea',
  pink: '#e3437a',
  lime: '#b9d44a',
} as const;

// ---------------------------------------------------------------------------
// Tiny vector helpers (build-time only — no per-frame cost)
// ---------------------------------------------------------------------------
interface P3 {
  x: number;
  y: number;
  z: number;
}

const p3 = (x: number, y: number, z: number): P3 => ({ x, y, z });
const vsub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const vdot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const vcross = (a: P3, b: P3): P3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const vlerp = (a: P3, b: P3, t: number): P3 => p3(
  a.x + (b.x - a.x) * t,
  a.y + (b.y - a.y) * t,
  a.z + (b.z - a.z) * t,
);
const UP: P3 = p3(0, 1, 0);
const smoothstep = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function rotateY(p: P3, rotY: number): P3 {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return p3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
function rotateNormalY(n: P3, rotY: number): P3 {
  return rotateY(n, rotY);
}

// ---------------------------------------------------------------------------
// Vertex-coloured surface builder. One builder => matching visual + trimesh.
// ---------------------------------------------------------------------------
class SurfBuilder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];
  private readonly colors = new Map<string, THREE.Color>();

  constructor(private readonly uvScale = 0.28) {}

  private color(hex: string): THREE.Color {
    let c = this.colors.get(hex);
    if (!c) {
      c = new THREE.Color(hex);
      this.colors.set(hex, c);
    }
    return c;
  }

  private vertex(p: P3, hex: string): number {
    this.pos.push(p.x, p.y, p.z);
    const c = this.color(hex);
    this.col.push(c.r, c.g, c.b);
    this.uv.push((p.x + p.z * 0.37) * this.uvScale, (p.y + p.z * 0.21) * this.uvScale);
    return this.pos.length / 3 - 1;
  }

  private orientTri(a: P3, b: P3, c: P3, expected: P3): [P3, P3, P3] {
    const n = vcross(vsub(b, a), vsub(c, a));
    if (vdot(n, expected) < 0) return [a, c, b];
    return [a, b, c];
  }

  private orientQuad(a: P3, b: P3, c: P3, d: P3, expected: P3): [P3, P3, P3, P3] {
    const n = vcross(vsub(b, a), vsub(c, a));
    if (vdot(n, expected) < 0) return [a, d, c, b];
    return [a, b, c, d];
  }

  tri(a: P3, b: P3, c: P3, hex: string, expected?: P3): void {
    const [A, B, Cc] = expected ? this.orientTri(a, b, c, expected) : [a, b, c];
    const i0 = this.vertex(A, hex);
    const i1 = this.vertex(B, hex);
    const i2 = this.vertex(Cc, hex);
    this.idx.push(i0, i1, i2);
  }

  quad(a: P3, b: P3, c: P3, d: P3, hex: string, expected?: P3): void {
    let A = a;
    let B = b;
    let Cc = c;
    let D = d;
    if (expected) {
      [A, B, Cc, D] = this.orientQuad(a, b, c, d, expected);
    }
    const i0 = this.vertex(A, hex);
    const i1 = this.vertex(B, hex);
    const i2 = this.vertex(Cc, hex);
    const i3 = this.vertex(D, hex);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  /** Quad whose *top* faces up (used for all rideable surfaces). */
  quadUp(a: P3, b: P3, c: P3, d: P3, hex: string): void {
    this.quad(a, b, c, d, hex, UP);
  }

  triUp(a: P3, b: P3, c: P3, hex: string): void {
    this.tri(a, b, c, hex, UP);
  }

  addBox(
    min: P3,
    max: P3,
    colors: {
      all?: string;
      top?: string;
      bottom?: string;
      west?: string;
      east?: string;
      north?: string;
      south?: string;
    },
  ): void {
    const base = colors.all ?? C.cream;
    const top = colors.top ?? base;
    const bottom = colors.bottom ?? base;
    const west = colors.west ?? base;
    const east = colors.east ?? base;
    const north = colors.north ?? base;
    const south = colors.south ?? base;
    const { x: ax, y: ay, z: az } = min;
    const { x: bx, y: by, z: bz } = max;
    this.quad(p3(ax, by, az), p3(bx, by, az), p3(bx, by, bz), p3(ax, by, bz), top, UP);
    this.quad(p3(ax, ay, az), p3(ax, ay, bz), p3(bx, ay, bz), p3(bx, ay, az), bottom, p3(0, -1, 0));
    this.quad(p3(ax, ay, az), p3(ax, ay, bz), p3(ax, by, bz), p3(ax, by, az), west, p3(-1, 0, 0));
    this.quad(p3(bx, ay, bz), p3(bx, ay, az), p3(bx, by, az), p3(bx, by, bz), east, p3(1, 0, 0));
    this.quad(p3(bx, ay, az), p3(ax, ay, az), p3(ax, by, az), p3(bx, by, az), north, p3(0, 0, -1));
    this.quad(p3(ax, ay, bz), p3(bx, ay, bz), p3(bx, by, bz), p3(ax, by, bz), south, p3(0, 0, 1));
  }

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  build(material: THREE.Material, name: string, castShadow = true, receiveShadow = true): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.idx.slice());
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }

  /** Welded trimesh data in local district space. */
  welded(): { vertices: number[]; indices: number[] } {
    const map = new Map<string, number>();
    const verts: number[] = [];
    const remap: number[] = [];
    for (let i = 0; i < this.pos.length / 3; i++) {
      const x = this.pos[i * 3];
      const y = this.pos[i * 3 + 1];
      const z = this.pos[i * 3 + 2];
      const key = `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
      let j = map.get(key);
      if (j === undefined) {
        j = verts.length / 3;
        map.set(key, j);
        verts.push(x, y, z);
      }
      remap.push(j);
    }
    const ind: number[] = [];
    for (let t = 0; t < this.idx.length; t += 3) {
      const a = remap[this.idx[t]];
      const b = remap[this.idx[t + 1]];
      const c = remap[this.idx[t + 2]];
      if (a !== b && b !== c && a !== c) ind.push(a, b, c);
    }
    return { vertices: verts, indices: ind };
  }
}

// ---------------------------------------------------------------------------
// Materials / textures
// ---------------------------------------------------------------------------
interface ParkMats {
  grain: THREE.Material;
  pool: THREE.Material;
  ground: THREE.Material;
  coping: THREE.Material;
  steel: THREE.Material;
  darkSteel: THREE.Material;
  water: THREE.Material;
  ocean: THREE.Material;
  sand: THREE.Material;
  bark: THREE.Material;
  palm: THREE.Material;
  grass: THREE.Material;
  glass: THREE.Material;
  wood: THREE.Material;
  cream: THREE.Material;
  creamLight: THREE.Material;
  seafoam: THREE.Material;
  coral: THREE.Material;
  marigold: THREE.Material;
  navy: THREE.Material;
  teal: THREE.Material;
  sandFlat: THREE.Material;
  ink: THREE.Material;
  white: THREE.Material;
  pink: THREE.Material;
  glowWarm: THREE.Material;
  glowTeal: THREE.Material;
  benchWood: THREE.Material;
  benchMetal: THREE.Material;
}

function flat(hex: string, roughness = 0.82, metalness = 0.02): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });
}

function drawGrain(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f6f3ec';
  ctx.fillRect(0, 0, w, h);
  let seed = 0x51f15;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1500; i++) {
    const v = 190 + Math.floor(rnd() * 60);
    ctx.fillStyle = `rgba(${v},${v},${v},${0.08 + rnd() * 0.16})`;
    const s = 0.6 + rnd() * 1.9;
    ctx.fillRect(rnd() * w, rnd() * h, s, s);
  }
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = '#b9b4a9';
  ctx.lineWidth = 1;
  for (let i = 0; i < 26; i++) {
    const y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(w * 0.3, y + (rnd() - 0.5) * 8, w * 0.6, y + (rnd() - 0.5) * 8, w, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawPoolTile(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const N = 6;
  const tw = w / N;
  const gap = Math.max(2, w / 180);
  ctx.fillStyle = '#143f47';
  ctx.fillRect(0, 0, w, h);
  let seed = 0x7ea5;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
  const shades = ['#1f8a8c', '#2f9fa0', '#3bb2ad', '#17777b', '#57c2b7', '#2a8f95'];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const col = shades[Math.floor(rnd() * shades.length)];
      ctx.fillStyle = col;
      ctx.fillRect(c * tw + gap, r * tw + gap, tw - gap * 2, tw - gap * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.03 + rnd() * 0.08})`;
      ctx.fillRect(c * tw + gap, r * tw + gap, tw - gap * 2, (tw - gap * 2) * 0.2);
      if (rnd() < 0.22) {
        ctx.fillStyle = 'rgba(8,45,50,0.18)';
        ctx.beginPath();
        ctx.arc(c * tw + tw * (0.3 + rnd() * 0.4), r * tw + tw * (0.3 + rnd() * 0.4), tw * 0.08, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.strokeStyle = 'rgba(210,238,232,0.16)';
  ctx.lineWidth = Math.max(1, gap * 0.5);
  for (let i = 0; i <= N; i++) {
    ctx.beginPath();
    ctx.moveTo(i * tw, 0);
    ctx.lineTo(i * tw, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * tw);
    ctx.lineTo(w, i * tw);
    ctx.stroke();
  }
}

function makeMats(): ParkMats {
  let grainMap: THREE.Texture | null = null;
  let poolMap: THREE.Texture | null = null;
  if (DOM) {
    try {
      grainMap = makeTextTexture(drawGrain, 256, 256, { repeat: [2, 2] });
      poolMap = makeTextTexture(drawPoolTile, 256, 256, { repeat: [1, 1] });
    } catch {
      grainMap = null;
      poolMap = null;
    }
  }
  const grainParams: THREE.MeshStandardMaterialParameters = {
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.01,
  };
  if (grainMap) grainParams.map = grainMap;
  const grain = new THREE.MeshStandardMaterial(grainParams);
  const poolParams: THREE.MeshStandardMaterialParameters = {
    color: poolMap ? '#ffffff' : C.teal,
    roughness: 0.35,
    metalness: 0.02,
  };
  if (poolMap) poolParams.map = poolMap;
  const pool = new THREE.MeshStandardMaterial(poolParams);
  const groundParams: THREE.MeshStandardMaterialParameters = {
    color: '#e9e5da',
    roughness: 0.95,
    metalness: 0,
  };
  if (grainMap) groundParams.map = grainMap;
  const ground = new THREE.MeshStandardMaterial(groundParams);
  const ocean = new THREE.MeshStandardMaterial({
    color: '#2f8391',
    roughness: 0.26,
    metalness: 0.08,
    transparent: true,
    opacity: 0.96,
  });
  return {
    grain,
    pool,
    ground,
    coping: flat('#3dbfb1', 0.34, 0.2),
    steel: materials.brushedSteel,
    darkSteel: materials.steelDark,
    water: materials.water,
    ocean,
    sand: materials.sand,
    bark: materials.bark,
    palm: materials.palmLeaf,
    grass: flat('#93a96c', 0.98, 0),
    glass: materials.glass,
    wood: materials.wood,
    cream: flat(C.cream),
    creamLight: flat(C.creamLight),
    seafoam: flat(C.seafoam),
    coral: flat(C.coral),
    marigold: flat(C.marigold),
    navy: flat(C.navy),
    teal: flat(C.teal),
    sandFlat: flat(C.sand),
    ink: flat(C.ink),
    white: flat(C.white),
    pink: flat(C.pink),
    glowWarm: new THREE.MeshStandardMaterial({
      color: '#ffe6b8',
      emissive: '#ffb85c',
      emissiveIntensity: 1.2,
      roughness: 0.4,
    }),
    glowTeal: new THREE.MeshStandardMaterial({
      color: '#a9f0e6',
      emissive: '#48c9c0',
      emissiveIntensity: 0.9,
      roughness: 0.4,
    }),
    benchWood: flat('#b98556', 0.78, 0),
    benchMetal: flat('#3b4d55', 0.55, 0.35),
  };
}

// ---------------------------------------------------------------------------
// Generic registration helpers
// ---------------------------------------------------------------------------
function addCuboid(
  kit: DistrictKit,
  id: string,
  x: number,
  z: number,
  w: number,
  h: number,
  d: number,
  opts: { y?: number; rotY?: number; surface?: SurfaceKind; tag?: string } = {},
): void {
  const y = opts.y ?? 0;
  kit.colliders.push({
    id,
    shape: 'cuboid',
    surface: opts.surface ?? 'concrete',
    position: { x, y: y + h / 2, z },
    rotation: opts.rotY ? eulerQuat(0, opts.rotY, 0) : undefined,
    halfExtents: { x: w / 2, y: h / 2, z: d / 2 },
    tag: opts.tag ?? 'obstacle',
  });
}

function addTrimesh(
  kit: DistrictKit,
  id: string,
  surface: SurfaceKind,
  data: { vertices: number[]; indices: number[] },
  tag: string,
): void {
  kit.colliders.push({
    id,
    shape: 'trimesh',
    surface,
    position: { x: 0, y: 0, z: 0 },
    vertices: data.vertices,
    indices: data.indices,
    tag,
  });
}

function addGrind(
  kit: DistrictKit,
  id: string,
  kind: GrindTarget['kind'],
  start: P3,
  end: P3,
  opts: {
    radius?: number;
    surface?: GrindTarget['surface'];
    difficulty?: 1 | 2 | 3;
    trickId?: string;
  } = {},
): void {
  kit.grinds.push({
    id,
    kind,
    start: { x: start.x, y: start.y, z: start.z },
    end: { x: end.x, y: end.y, z: end.z },
    radius: opts.radius ?? 0.38,
    surface: opts.surface ?? 'metal',
    difficulty: opts.difficulty ?? 1,
    trickId: opts.trickId,
    districtId: DISTRICT,
  });
}

function addObstacle(kit: DistrictKit, o: Omit<ObstacleDefinition, 'districtId'>): void {
  kit.obstacles.push({ ...o, districtId: DISTRICT });
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  name: string,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

function addCylinderBetween(
  parent: THREE.Object3D,
  a: P3,
  b: P3,
  radius: number,
  material: THREE.Material,
  name: string,
  radialSegments = 8,
  castShadow = true,
): THREE.Mesh {
  const from = new THREE.Vector3(a.x, a.y, a.z);
  const to = new THREE.Vector3(b.x, b.y, b.z);
  const dir = to.clone().sub(from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, Math.max(0.01, len), radialSegments, 1);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.quaternion.copy(q);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Canvas art helpers
// ---------------------------------------------------------------------------
type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

const DISPLAY = 'Impact, Haettenschweiler, "Arial Narrow Bold", "Arial Black", sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = '"Courier New", monospace';

function seedRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function waveStroke(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  amp: number,
  cycles: number,
  phase = 0,
): void {
  ctx.beginPath();
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + Math.sin(t * Math.PI * 2 * cycles + phase) * amp;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function gull(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, s * 0.16);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.15);
  ctx.quadraticCurveTo(x - s * 0.45, y - s * 0.5, x, y);
  ctx.quadraticCurveTo(x + s * 0.45, y - s * 0.5, x + s, y + s * 0.15);
  ctx.stroke();
}

function sunDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  core: string,
  rays = 12,
): void {
  ctx.save();
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = core;
  ctx.lineWidth = Math.max(2, r * 0.09);
  ctx.lineCap = 'round';
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 1.28, y + Math.sin(a) * r * 1.28);
    ctx.lineTo(x + Math.cos(a) * r * (1.6 + (i % 2) * 0.22), y + Math.sin(a) * r * (1.6 + (i % 2) * 0.22));
    ctx.stroke();
  }
  ctx.restore();
}

interface ArtPlaneOptions {
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  draw: DrawFn;
  pxW?: number;
  pxH?: number;
  fallback?: THREE.Material;
  transparent?: boolean;
  doubleSided?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

function addArtPlane(parent: THREE.Object3D, o: ArtPlaneOptions): THREE.Mesh | null {
  let material: THREE.Material | null = null;
  if (DOM) {
    try {
      const texture = makeTextTexture(o.draw, o.pxW ?? 768, o.pxH ?? 256);
      const m = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.8,
        metalness: 0.02,
        transparent: Boolean(o.transparent),
        depthWrite: !o.transparent,
        side: o.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        polygonOffset: Boolean(o.transparent),
        polygonOffsetFactor: o.transparent ? -3 : 0,
        polygonOffsetUnits: o.transparent ? -3 : 0,
        alphaTest: o.transparent ? 0.015 : 0,
      });
      material = m;
    } catch {
      material = o.fallback ?? null;
    }
  } else if (o.fallback) {
    material = o.fallback;
  }
  if (!material) return null;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.width, o.height), material);
  mesh.name = o.name;
  mesh.position.set(o.x, o.y, o.z);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.set(o.rotX ?? 0, o.rotY ?? 0, o.rotZ ?? 0);
  mesh.castShadow = o.castShadow ?? false;
  mesh.receiveShadow = o.receiveShadow ?? false;
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Ground, ocean & boundary
// ---------------------------------------------------------------------------
function addGround(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const apronGeo = new THREE.PlaneGeometry(88, 88);
  const uv = apronGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 14.6, uv.getY(i) * 14.6);
  }
  uv.needsUpdate = true;
  const apron = new THREE.Mesh(apronGeo, mats.ground);
  apron.name = 'park:apron';
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.012, 0);
  apron.receiveShadow = true;
  apron.castShadow = false;
  root.add(apron);

  // Painted concrete + cracks/stains + original ground lettering.
  addArtPlane(root, {
    name: 'park:paint-ground',
    width: 56,
    height: 50,
    x: 12,
    y: 0.025,
    z: 1,
    rotX: -HALF_PI,
    draw: drawGroundPaint,
    pxW: 1792,
    pxH: 1600,
    transparent: true,
    receiveShadow: true,
  });

  // Visual-only ocean + sand beyond the west fence.
  const sandGeo = new THREE.PlaneGeometry(18, 124);
  const sandUv = sandGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < sandUv.count; i++) sandUv.setXY(i, sandUv.getX(i) * 9, sandUv.getY(i) * 34);
  sandUv.needsUpdate = true;
  const sand = new THREE.Mesh(sandGeo, mats.sand);
  sand.name = 'park:beach-sand';
  sand.rotation.x = -Math.PI / 2;
  sand.position.set(-51.8, -0.03, 0);
  sand.receiveShadow = true;
  root.add(sand);

  const oceanGeo = new THREE.PlaneGeometry(260, 300);
  const oceanUv = oceanGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < oceanUv.count; i++) oceanUv.setXY(i, oceanUv.getX(i) * 42, oceanUv.getY(i) * 48);
  oceanUv.needsUpdate = true;
  const ocean = new THREE.Mesh(oceanGeo, mats.ocean);
  ocean.name = 'park:ocean';
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(-190, -0.075, 0);
  ocean.receiveShadow = false;
  root.add(ocean);

  // Foam line at the shoreline.
  const foam = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 120), mats.white);
  foam.name = 'park:shore-foam';
  foam.rotation.x = -HALF_PI;
  foam.position.set(-60.4, -0.062, 0);
  root.add(foam);

  // Sea stacks on the horizon (visual only, far outside play).
  const seaStackGeo = new THREE.ConeGeometry(2.4, 7, 5);
  const seaStacks = new THREE.InstancedMesh(seaStackGeo, flat('#4c7378', 0.98, 0), 5);
  seaStacks.name = 'park:sea-stacks';
  const m = new THREE.Matrix4();
  const stacks: [number, number, number, number][] = [
    [-86, -42, 5.6, 1.0],
    [-102, -18, 7.2, 1.35],
    [-91, 22, 4.4, 0.9],
    [-78, 48, 3.4, 0.75],
    [-116, 6, 8.4, 1.55],
  ];
  for (let i = 0; i < stacks.length; i++) {
    const [x, z, h, s] = stacks[i];
    m.compose(
      new THREE.Vector3(x, -0.07 + h / 2, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 1.1),
      new THREE.Vector3(s, h / 7, s),
    );
    seaStacks.setMatrixAt(i, m);
  }
  seaStacks.instanceMatrix.needsUpdate = true;
  seaStacks.computeBoundingSphere();
  seaStacks.castShadow = false;
  seaStacks.receiveShadow = false;
  root.add(seaStacks);
}

function drawGroundPaint(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const X0 = -16;
  const Z0 = -24;
  const S = 32;
  const px = (x: number): number => (x - X0) * S;
  const py = (z: number): number => (z - Z0) * S;
  const rnd = seedRng(0x71de);
  ctx.clearRect(0, 0, w, h);

  // Saw-cut expansion joints across the concrete slab.
  ctx.save();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(92,86,74,0.26)';
  for (let gx = -16; gx <= 40; gx += 8) {
    ctx.beginPath();
    ctx.moveTo(px(gx), 0);
    ctx.lineTo(px(gx), h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,250,238,0.16)';
    ctx.beginPath();
    ctx.moveTo(px(gx) + 1.6, 0);
    ctx.lineTo(px(gx) + 1.6, h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(92,86,74,0.26)';
  }
  for (let gz = -24; gz <= 26; gz += 8) {
    ctx.beginPath();
    ctx.moveTo(0, py(gz));
    ctx.lineTo(w, py(gz));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,250,238,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, py(gz) + 1.6);
    ctx.lineTo(w, py(gz) + 1.6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(92,86,74,0.26)';
  }
  ctx.restore();

  const line = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    widthM: number,
    color: string,
    alpha = 0.85,
    dashM = 0,
  ): void => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(1, widthM * S);
    ctx.lineCap = 'butt';
    if (dashM > 0) ctx.setLineDash([dashM * S, dashM * 0.75 * S]);
    ctx.beginPath();
    ctx.moveTo(px(x1), py(z1));
    ctx.lineTo(px(x2), py(z2));
    ctx.stroke();
    ctx.restore();
  };

  // Long entry runway lines.
  line(3, -5.2, 39.4, -5.2, 0.26, C.seafoam, 0.98, 1.9);
  line(3, 5.2, 39.4, 5.2, 0.26, C.seafoam, 0.98, 1.9);
  line(19, -5.55, 19, 5.55, 0.18, C.coral, 0.95, 1.5);
  line(28.5, -5.55, 28.5, 5.55, 0.18, C.coral, 0.95, 1.5);

  // Gate approach chevrons (pointing west into the park).
  ctx.save();
  ctx.strokeStyle = C.marigold;
  ctx.lineWidth = 0.34 * S;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const x = 33.4 - i * 2.3;
    for (const z of [-3.4, 3.4]) {
      ctx.beginPath();
      ctx.moveTo(px(x + 1.0), py(z - 1.0));
      ctx.lineTo(px(x), py(z));
      ctx.lineTo(px(x + 1.0), py(z + 1.0));
      ctx.stroke();
    }
  }
  ctx.restore();

  // Giant TIDEWATER lettering, readable from the east gate / spawn.
  ctx.save();
  ctx.translate(px(22.3), py(0));
  ctx.rotate(-HALF_PI);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 94px ${DISPLAY}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(24,50,63,0.72)';
  ctx.strokeText('TIDEWATER', 0, 0);
  ctx.fillStyle = C.creamLight;
  ctx.fillText('TIDEWATER', 0, 0);
  ctx.fillStyle = C.coral;
  ctx.fillRect(-168, 53, 336, 8);
  ctx.fillStyle = C.seafoam;
  ctx.fillRect(-168, 66, 336, 4);
  ctx.restore();

  // Compass sun / skatepark graphic circle in the run-in.
  const cx = px(12.6);
  const cy = py(0);
  const radius = 3.5 * S;
  ctx.save();
  ctx.lineWidth = 0.18 * S;
  ctx.strokeStyle = C.seafoam;
  ctx.globalAlpha = 0.95;
  ctx.setLineDash([0.85 * S, 0.5 * S]);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = 0.11 * S;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  sunDisc(ctx, cx, cy, radius * 0.44, C.marigold, 16);
  ctx.fillStyle = C.navy;
  ctx.font = `700 38px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.translate(cx, cy + 3);
  ctx.rotate(-HALF_PI);
  ctx.fillText('FLOW', 0, 0);
  ctx.restore();
  ctx.font = `700 21px ${MONO}`;
  ctx.fillStyle = C.navy;
  ctx.save();
  ctx.translate(cx, cy + radius + 42);
  ctx.rotate(-HALF_PI);
  ctx.fillText('GRIPTAPE  •  07', 0, 0);
  ctx.restore();
  // ticks
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = 6;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * radius * 1.02, cy + Math.sin(a) * radius * 1.02);
    ctx.lineTo(cx + Math.cos(a) * radius * 1.12, cy + Math.sin(a) * radius * 1.12);
    ctx.stroke();
  }
  ctx.restore();

  // Big painted ring around the central funbox.
  const fx = px(-2);
  const fz = py(5);
  ctx.save();
  ctx.lineWidth = 0.2 * S;
  ctx.strokeStyle = C.seafoam;
  ctx.globalAlpha = 0.88;
  ctx.setLineDash([1.4 * S, 0.7 * S]);
  ctx.beginPath();
  ctx.arc(fx, fz, 6.7 * S, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = 0.08 * S;
  ctx.beginPath();
  ctx.arc(fx, fz, 6.15 * S, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = C.seafoam;
  ctx.font = `700 26px ${DISPLAY}`;
  ctx.textAlign = 'center';
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.save();
    ctx.translate(fx + Math.cos(a) * 7.4 * S, fz + Math.sin(a) * 7.4 * S);
    ctx.rotate(a + HALF_PI);
    ctx.fillText('•••', 0, 0);
    ctx.restore();
  }
  ctx.restore();

  // Hand-painted wave mural on the open floor south of the funbox.
  const wx = px(-4.2);
  const wz = py(17.2);
  ctx.save();
  ctx.lineWidth = 0.17 * S;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = [C.seafoam, C.coral, C.marigold][i];
    ctx.globalAlpha = 0.8;
    waveStroke(ctx, wx - 6.4 * S, wz + i * 0.5 * S, wx + 6.4 * S, (0.55 + i * 0.16) * S, 2.6, i * 0.8);
    ctx.stroke();
  }
  sunDisc(ctx, wx + 5.4 * S, wz - 2.1 * S, 0.7 * S, C.marigold, 10);
  ctx.restore();

  // Roll-in approach arrows.
  ctx.save();
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = 0.3 * S;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const z = 14.0 + i * 1.1;
    ctx.beginPath();
    ctx.moveTo(px(7.7), py(z + 0.5));
    ctx.lineTo(px(9), py(z));
    ctx.lineTo(px(10.3), py(z + 0.5));
    ctx.stroke();
  }
  ctx.restore();

  // Small hand-painted labels (oriented to read from the gate).
  ctx.save();
  ctx.globalAlpha = 0.82;
  ctx.font = `700 20px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const groundLabel = (text: string, x: number, z: number, color: string): void => {
    ctx.save();
    ctx.translate(px(x), py(z));
    ctx.rotate(-HALF_PI);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  groundLabel('SALT AIR / SMOOTH CONCRETE', 6.5, 20.0, C.navy);
  groundLabel('KEEP THE LINE  •  SHARE THE BOWL', -13.2, 21.5, C.coralDeep);
  ctx.restore();

  // Cracks (with pale chipped edges).
  ctx.save();
  for (let i = 0; i < 9; i++) {
    let x = px(-14 + rnd() * 52);
    let y = py(-22 + rnd() * 46);
    let a = rnd() * Math.PI * 2;
    const pts: [number, number][] = [[x, y]];
    const len = 12 + rnd() * 28;
    for (let s = 0; s < len; s++) {
      a += (rnd() - 0.5) * 0.9;
      x += Math.cos(a) * 12;
      y += Math.sin(a) * 12;
      if (x < 2 || y < 2 || x > w - 2 || y > h - 2) break;
      pts.push([x, y]);
    }
    if (pts.length < 3) continue;
    ctx.strokeStyle = 'rgba(78,68,56,0.2)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    pts.forEach(([cx2, cy2], j) => (j === 0 ? ctx.moveTo(cx2, cy2) : ctx.lineTo(cx2, cy2)));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,250,236,0.11)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    pts.forEach(([cx2, cy2], j) => (j === 0 ? ctx.moveTo(cx2 + 1.2, cy2 + 1.2) : ctx.lineTo(cx2 + 1.2, cy2 + 1.2)));
    ctx.stroke();
  }
  ctx.restore();

  // Stains, tyre marks, paint scuffs.
  for (let i = 0; i < 16; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = (1.4 + rnd() * 5.5) * S;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = i % 4 === 0 ? '31,92,102' : i % 4 === 1 ? '217,95,60' : '64,54,42';
    g.addColorStop(0, `rgba(${tone},${0.05 + rnd() * 0.07})`);
    g.addColorStop(1, `rgba(${tone},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.globalAlpha = 0.1;
  ctx.strokeStyle = '#1d1a17';
  ctx.lineWidth = 0.24 * S;
  for (let i = 0; i < 7; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = (2 + rnd() * 3) * S;
    ctx.beginPath();
    ctx.arc(x, y, r, rnd() * Math.PI, rnd() * Math.PI + 1.1 + rnd() * 0.9);
    ctx.stroke();
  }
  ctx.restore();
}

function addBoundary(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const walls = new SurfBuilder();
  const H = 2.4;
  const wallSegments: [number, number, number, number][] = [
    // [x0, z0, x1, z1] footprints
    [-42.8, -42.8, -42.2, -16.0],
    [-42.8, 16.0, -42.2, 42.8],
    [-42.8, -42.8, 42.8, -42.2],
    [-42.8, 42.2, 42.8, 42.8],
    [42.2, -42.8, 42.8, -6.9],
    [42.2, 6.9, 42.8, 42.8],
  ];
  for (const [x0, z0, x1, z1] of wallSegments) {
    walls.addBox(p3(x0, 0, z0), p3(x1, 0.35, z1), { all: C.navyDeep });
    walls.addBox(p3(x0, 0.35, z0), p3(x1, H, z1), { all: C.cream });
    walls.addBox(p3(x0 - 0.08, H, z0 - 0.08), p3(x1 + 0.08, H + 0.16, z1 + 0.08), {
      all: C.seafoam,
      top: C.seafoam,
    });
  }
  // Painted pilasters along the inside of the walls.
  const pilaster = (x: number, z: number, alongX: boolean): void => {
    const w = alongX ? 0.42 : 0.2;
    const d = alongX ? 0.2 : 0.42;
    walls.addBox(
      p3(x - w / 2, 0, z - d / 2),
      p3(x + w / 2, 2.72, z + d / 2),
      { all: C.coral, top: C.marigold },
    );
  };
  for (let x = -36; x <= 36; x += 9) {
    if (Math.abs(x) > 6) pilaster(x, -42.17, true);
    pilaster(x, 42.17, true);
  }
  for (let z = -36; z <= 36; z += 9) {
    if (z < -18 || z > 18) pilaster(-42.17, z, false);
    if (z < -8 || z > 8) pilaster(42.17, z, false);
  }
  const mesh = walls.build(mats.grain, 'park:boundary-wall', false, true);
  root.add(mesh);
  // Tall intentional world-boundary colliders.
  addCuboid(kit, 'park:boundary:west', -42.5, 0, 0.8, 8, 85.6, { tag: 'boundary' });
  addCuboid(kit, 'park:boundary:north', 0, -42.5, 85.6, 8, 0.8, { tag: 'boundary' });
  addCuboid(kit, 'park:boundary:south', 0, 42.5, 85.6, 8, 0.8, { tag: 'boundary' });
  addCuboid(kit, 'park:boundary:east-n', 42.5, -24.65, 0.8, 8, 36.3, { tag: 'boundary' });
  addCuboid(kit, 'park:boundary:east-s', 42.5, 24.65, 0.8, 8, 36.3, { tag: 'boundary' });

  // Ocean-view railing on the west gap.
  const railTop = new SurfBuilder();
  railTop.addBox(p3(-42.55, 1.07, -15.9), p3(-42.35, 1.17, 15.9), { all: C.seafoam, top: C.seafoam });
  railTop.addBox(p3(-42.5, 0.52, -15.9), p3(-42.4, 0.58, 15.9), { all: C.seafoam });
  root.add(railTop.build(mats.grain, 'park:west-railing', false, true));
  const postGeo = new THREE.BoxGeometry(0.14, 1.12, 0.14);
  const posts = new THREE.InstancedMesh(postGeo, mats.seafoam, 9);
  posts.name = 'park:west-railing-posts';
  const m = new THREE.Matrix4();
  for (let i = 0; i < 9; i++) {
    const z = -15.6 + i * 3.9;
    m.makeTranslation(-42.5, 0.56, z);
    posts.setMatrixAt(i, m);
  }
  posts.instanceMatrix.needsUpdate = true;
  posts.computeBoundingSphere();
  posts.castShadow = true;
  posts.receiveShadow = true;
  root.add(posts);

  // Hanging navy pennants on the ocean railing.
  const pennantWords = ['TIDEWATER', 'GRIPTAPE', 'LOW TIDE', 'SALT LINE'];
  for (let i = 0; i < 4; i++) {
    const z = -12 + i * 8;
    addArtPlane(root, {
      name: `park:railing-pennant-${i}`,
      width: 0.78,
      height: 0.95,
      x: -42.3,
      y: 0.6,
      z,
      rotY: HALF_PI,
      draw: (ctx, w, h) => drawPennant(ctx, w, h, pennantWords[i], i),
      pxW: 256,
      pxH: 288,
      fallback: mats.navy,
      doubleSided: true,
      transparent: true,
    });
  }

  // Perimeter murals.
  addArtPlane(root, {
    name: 'park:mural-north-wave',
    width: 15,
    height: 1.85,
    x: 7,
    y: 1.32,
    z: -42.17,
    draw: drawMuralSaltline,
    pxW: 1280,
    pxH: 320,
    fallback: mats.seafoam,
  });
  addArtPlane(root, {
    name: 'park:mural-south-graffiti',
    width: 15,
    height: 1.9,
    x: -8,
    y: 1.32,
    z: 42.17,
    rotY: Math.PI,
    draw: drawMuralGraffiti,
    pxW: 1280,
    pxH: 320,
    fallback: mats.coral,
  });
  addArtPlane(root, {
    name: 'park:mural-south-saltline',
    width: 10,
    height: 1.85,
    x: 23,
    y: 1.32,
    z: 42.17,
    rotY: Math.PI,
    draw: drawMuralLowTide,
    pxW: 1024,
    pxH: 320,
    fallback: mats.navy,
  });
  addArtPlane(root, {
    name: 'park:mural-west-bigwave',
    width: 13,
    height: 1.85,
    x: -42.17,
    y: 1.32,
    z: -27.5,
    rotY: HALF_PI,
    draw: drawMuralBigWave,
    pxW: 1280,
    pxH: 320,
    fallback: mats.teal,
  });
  addArtPlane(root, {
    name: 'park:mural-west-wheels',
    width: 12,
    height: 1.85,
    x: -42.17,
    y: 1.32,
    z: 27.5,
    rotY: HALF_PI,
    draw: drawMuralWheels,
    pxW: 1152,
    pxH: 320,
    fallback: mats.marigold,
  });
  addArtPlane(root, {
    name: 'park:mural-east-griptape',
    width: 10,
    height: 1.85,
    x: 42.17,
    y: 1.32,
    z: -20,
    rotY: -HALF_PI,
    draw: drawMuralGriptape,
    pxW: 1024,
    pxH: 320,
    fallback: mats.navy,
  });
  addArtPlane(root, {
    name: 'park:mural-east-welcome',
    width: 10,
    height: 1.85,
    x: 42.17,
    y: 1.32,
    z: 20,
    rotY: -HALF_PI,
    draw: drawMuralWelcome,
    pxW: 1024,
    pxH: 320,
    fallback: mats.seafoam,
  });
}

// ---------------------------------------------------------------------------
// Entry: arch, pro shop, bleachers
// ---------------------------------------------------------------------------
function addEntryArch(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const b = new SurfBuilder();
  const zc = 6.9;
  for (const s of [-1, 1]) {
    b.addBox(p3(41.9, 0, s * zc - 0.5), p3(42.7, 0.5, s * zc + 0.5), { all: C.marigold });
    b.addBox(p3(41.85, 0.5, s * zc - 0.54), p3(42.75, 4.6, s * zc + 0.54), {
      all: C.coral,
      west: C.cream,
      east: C.coral,
      top: C.cream,
    });
    b.addBox(p3(41.78, 4.6, s * zc - 0.6), p3(42.82, 5.25, s * zc + 0.6), {
      all: C.navy,
      top: C.seafoam,
    });
  }
  b.addBox(p3(41.9, 5.25, -7.4), p3(42.7, 6.45, 7.4), {
    all: C.navy,
    west: C.navy,
    east: C.navy,
    top: C.seafoam,
    bottom: C.navyDeep,
  });
  b.addBox(p3(41.8, 6.45, -7.55), p3(42.8, 6.6, 7.55), { all: C.seafoam, top: C.seafoam });
  const arch = b.build(mats.grain, 'park:entry-arch', true, true);
  root.add(arch);
  addTrimesh(kit, 'park:entry-arch:col', 'concrete', b.welded(), 'structure');
  addObstacle(kit, {
    id: 'park:entry-arch',
    type: 'gate',
    label: 'TIDEWATER SKATEPARK entry arch',
    position: { x: 42.3, y: 6.2, z: 0 },
    size: { x: 1.0, y: 6.6, z: 15 },
    difficulty: 1,
    tags: ['landmark', 'gate', 'entry'],
  });

  addArtPlane(root, {
    name: 'park:arch-sign-east',
    width: 13,
    height: 1.05,
    x: 42.82,
    y: 5.85,
    z: 0,
    rotY: HALF_PI,
    draw: drawArchSign,
    pxW: 1536,
    pxH: 160,
    fallback: mats.navy,
  });
  addArtPlane(root, {
    name: 'park:arch-sign-west',
    width: 13,
    height: 1.05,
    x: 41.78,
    y: 5.85,
    z: 0,
    rotY: -HALF_PI,
    draw: drawArchSign,
    pxW: 1536,
    pxH: 160,
    fallback: mats.navy,
  });
  // Flags on the arch crown.
  for (const s of [-1, 1]) {
    const pole = addMesh(
      root,
      new THREE.CylinderGeometry(0.035, 0.035, 1.8, 6),
      mats.darkSteel,
      `park:arch-flagpole-${s}`,
      true,
      true,
    );
    pole.position.set(42.3, 7.5, s * 3.4);
    addArtPlane(root, {
      name: `park:arch-flag-${s}`,
      width: 1.35,
      height: 0.72,
      x: 42.3 + 0.68,
      y: 7.95,
      z: s * 3.4,
      rotY: s > 0 ? 0 : Math.PI,
      draw: (ctx, w, h) => drawFlag(ctx, w, h, s > 0 ? 'GRIPTAPE' : 'TIDEWATER'),
      pxW: 384,
      pxH: 208,
      fallback: mats.navy,
      doubleSided: true,
      transparent: true,
    });
  }
}

function addKiosk(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const b = new SurfBuilder();
  b.addBox(p3(27.7, 0, 9.4), p3(33.5, 0.16, 13.6), { all: C.sand, top: C.sandLight });
  b.addBox(p3(27.9, 0.16, 9.6), p3(33.3, 0.62, 13.4), { all: C.coral, top: C.coral });
  b.addBox(p3(27.95, 0.62, 9.65), p3(33.25, 2.75, 13.35), {
    all: C.cream,
    west: C.creamLight,
    north: C.creamLight,
    south: C.cream,
    east: C.cream,
    top: C.creamDeep,
  });
  b.addBox(p3(27.7, 2.75, 9.35), p3(33.5, 2.92, 13.65), {
    all: C.navy,
    top: C.seafoam,
    north: C.navy,
  });
  // Window recess and counter.
  b.addBox(p3(29.0, 1.05, 9.56), p3(32.3, 1.95, 9.68), { all: C.navyDeep, north: C.navyDeep });
  b.addBox(p3(28.85, 0.98, 9.45), p3(32.45, 1.08, 9.86), { all: C.marigold, top: C.creamDeep });
  // Small roof vent.
  b.addBox(p3(30.0, 2.92, 11.0), p3(31.1, 3.18, 12.0), { all: C.seafoam, top: C.creamLight });
  root.add(b.build(mats.grain, 'park:kiosk', true, true));
  addTrimesh(kit, 'park:kiosk:col', 'concrete', b.welded(), 'structure');
  addObstacle(kit, {
    id: 'park:kiosk',
    type: 'shop',
    label: 'Low Tide Wheels pro shop',
    position: { x: 30.6, y: 1.4, z: 11.5 },
    size: { x: 5.8, y: 2.9, z: 4.3 },
    difficulty: 1,
    tags: ['landmark', 'shop', 'entry'],
  });

  // Glass pane in the service window (facing the entry).
  addArtPlane(root, {
    name: 'park:kiosk-window-glass',
    width: 3.1,
    height: 0.82,
    x: 30.65,
    y: 1.5,
    z: 9.552,
    rotY: Math.PI,
    draw: (ctx, w, h) => {
      ctx.fillStyle = 'rgba(159,211,221,1)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,248,234,0.5)';
      ctx.fillRect(w * 0.12, 0, w * 0.1, h);
      ctx.fillStyle = 'rgba(239,124,79,0.22)';
      ctx.fillRect(w * 0.68, 0, w * 0.32, h);
    },
    pxW: 512,
    pxH: 128,
    fallback: mats.glass,
  });

  // Striped awning above the service window.
  addArtPlane(root, {
    name: 'park:kiosk-awning',
    width: 3.9,
    height: 1.4,
    x: 30.65,
    y: 2.16,
    z: 8.98,
    rotX: -0.36,
    draw: drawAwning,
    pxW: 512,
    pxH: 208,
    fallback: mats.seafoam,
    doubleSided: true,
    castShadow: true,
  });
  // Roof sign facing the entry path.
  for (const px of [29.0, 32.2]) {
    const post = addMesh(root, new THREE.BoxGeometry(0.08, 0.42, 0.08), mats.darkSteel, 'park:kiosk-sign-post', true, true);
    post.position.set(px, 3.13, 9.85);
  }
  addArtPlane(root, {
    name: 'park:kiosk-sign-roof',
    width: 4.2,
    height: 0.66,
    x: 30.65,
    y: 3.28,
    z: 9.72,
    rotY: Math.PI,
    draw: (ctx, w, h) => drawShopSign(ctx, w, h, 'LOW TIDE WHEELS'),
    pxW: 1024,
    pxH: 128,
    fallback: mats.navy,
    doubleSided: true,
  });
  addArtPlane(root, {
    name: 'park:kiosk-sign-west',
    width: 3.3,
    height: 0.55,
    x: 27.93,
    y: 2.47,
    z: 11.5,
    rotY: -HALF_PI,
    draw: (ctx, w, h) => drawShopSign(ctx, w, h, 'SKATE • WAX • TAPES'),
    pxW: 768,
    pxH: 160,
    fallback: mats.coral,
  });
  addArtPlane(root, {
    name: 'park:kiosk-menu',
    width: 0.62,
    height: 0.86,
    x: 28.45,
    y: 1.52,
    z: 9.6,
    rotY: Math.PI,
    draw: drawMenuBoard,
    pxW: 256,
    pxH: 352,
    fallback: mats.ink,
  });

  // Deck display mounted on the west wall (original, no real brands).
  const deckColors = [C.coral, C.marigold, C.seafoam, C.navy, C.pink];
  for (let i = 0; i < 5; i++) {
    const deck = addMesh(
      root,
      new THREE.BoxGeometry(0.035, 0.78, 0.22),
      flat(deckColors[i], 0.62, 0.03),
      `park:kiosk-deck-${i}`,
      false,
      true,
    );
    deck.position.set(27.86, 1.78, 10.6 + i * 0.52);
    deck.rotation.x = -0.05 + i * 0.018;
    const grip = addMesh(
      root,
      new THREE.BoxGeometry(0.012, 0.74, 0.2),
      mats.darkSteel,
      `park:kiosk-deck-grip-${i}`,
      false,
      false,
    );
    grip.position.set(27.838, 1.78, 10.6 + i * 0.52);
    grip.rotation.x = -0.05 + i * 0.018;
  }

  // Roof flag.
  addMesh(root, new THREE.CylinderGeometry(0.03, 0.03, 3.2, 6), mats.darkSteel, 'park:kiosk-flagpole', true, true)
    .position.set(33.48, 4.5, 9.85);
  addArtPlane(root, {
    name: 'park:kiosk-flag',
    width: 1.25,
    height: 0.68,
    x: 33.48,
    y: 5.42,
    z: 9.85,
    rotY: HALF_PI,
    draw: drawFlag,
    pxW: 384,
    pxH: 208,
    fallback: mats.navy,
    doubleSided: true,
    transparent: true,
  });

  // Warm shop light.
  const light = new THREE.PointLight(0xffc98a, 5, 10, 2);
  light.position.set(30.7, 2.7, 8.6);
  light.name = 'park:kiosk-light';
  root.add(light);
}

function addBleachers(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const b = new SurfBuilder();
  const x0 = 27.5;
  const x1 = 35.5;
  const stepColors = [C.seafoam, C.coral, C.marigold, C.navy];
  for (let i = 0; i < 4; i++) {
    const zFront = -10.2 - i * 1.0;
    const zBack = zFront - 1.0;
    const top = 0.45 * (i + 1);
    b.addBox(p3(x0, 0, zBack), p3(x1, top, zFront), {
      all: C.cream,
      top: C.creamLight,
      south: stepColors[i],
      north: C.creamDeep,
    });
  }
  b.addBox(p3(27.2, 0, -14.65), p3(35.8, 3.6, -14.2), {
    all: C.coral,
    south: C.coral,
    north: C.deepTeal,
    top: C.navy,
  });
  b.addBox(p3(27.1, 3.6, -14.75), p3(35.9, 3.78, -14.1), { all: C.navy, top: C.seafoam });
  root.add(b.build(mats.grain, 'park:bleachers', true, true));
  addTrimesh(kit, 'park:bleachers:col', 'concrete', b.welded(), 'bleacher');
  addObstacle(kit, {
    id: 'park:bleachers',
    type: 'bleachers',
    label: 'Tidewater spectator steps',
    position: { x: 31.5, y: 1.2, z: -12.3 },
    size: { x: 8, y: 3.6, z: 4.4 },
    difficulty: 1,
    tags: ['spectator', 'vantage', 'entry'],
  });
  addArtPlane(root, {
    name: 'park:bleacher-mural',
    width: 7.6,
    height: 1.35,
    x: 31.5,
    y: 2.75,
    z: -14.14,
    draw: drawBleacherMural,
    pxW: 1280,
    pxH: 256,
    fallback: mats.navy,
  });
}

// ---------------------------------------------------------------------------
// Rails & coping
// ---------------------------------------------------------------------------
interface PostInstance {
  x: number;
  y: number;
  z: number;
  h: number;
  ground: number;
}

interface RailSpec {
  id: string;
  label: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  y1: number;
  y2: number;
  radius?: number;
  groundY?: number;
  posts?: boolean;
  postSpacing?: number;
  difficulty?: 1 | 2 | 3;
  surface?: 'metal' | 'concrete' | 'marble' | 'wood';
  kind?: GrindTarget['kind'];
  trickId?: string;
  collidePosts?: boolean;
}

function addRail(
  kit: DistrictKit,
  mats: ParkMats,
  parent: THREE.Object3D,
  posts: PostInstance[],
  o: RailSpec,
): void {
  const r = o.radius ?? 0.032;
  const dx = o.x2 - o.x1;
  const dz = o.z2 - o.z1;
  const flat = Math.hypot(dx, dz);
  if (flat < 0.2) return;
  const from = p3(o.x1, o.y1 - r, o.z1);
  const to = p3(o.x2, o.y2 - r, o.z2);
  addCylinderBetween(parent, from, to, r, mats.steel, o.id, 10, true);
  const dir = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const mid = p3((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  const len = Math.hypot(flat, o.y2 - o.y1);
  kit.colliders.push({
    id: `${o.id}:col`,
    shape: 'cuboid',
    surface: o.surface ?? 'metal',
    position: { x: mid.x, y: mid.y, z: mid.z },
    rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
    halfExtents: { x: r, y: len / 2, z: r },
    tag: 'rail',
  });
  addGrind(kit, `${o.id}:grind`, o.kind ?? 'rail', p3(o.x1, o.y1, o.z1), p3(o.x2, o.y2, o.z2), {
    radius: Math.max(0.34, r + 0.26),
    surface: o.surface ?? 'metal',
    difficulty: o.difficulty ?? 1,
    trickId: o.trickId,
  });
  addObstacle(kit, {
    id: o.id,
    type: 'rail',
    label: o.label,
    position: { x: mid.x, y: Math.max(o.y1, o.y2), z: mid.z },
    size: { x: Math.abs(dx) + r * 2, y: Math.max(o.y1, o.y2), z: Math.abs(dz) + r * 2 },
    difficulty: o.difficulty ?? 1,
    tags: ['grind', 'rail', 'metal'],
  });
  if (o.posts === false) return;
  const spacing = o.postSpacing ?? 2.2;
  const count = Math.max(2, Math.round(flat / spacing) + 1);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const px = o.x1 + dx * t;
    const pz = o.z1 + dz * t;
    const top = o.y1 + (o.y2 - o.y1) * t - r;
    const ground = o.groundY ?? 0;
    const h = top - ground;
    if (h > 0.05) posts.push({ x: px, y: ground, z: pz, h, ground });
  }
}

function addCopingPipe(
  parent: THREE.Object3D,
  mats: ParkMats,
  a: P3,
  b: P3,
  radius = 0.05,
  name = 'park:coping',
): void {
  addCylinderBetween(parent, a, b, radius, mats.coping, name, 10, true);
}

function flushRailInstances(
  kit: DistrictKit,
  mats: ParkMats,
  parent: THREE.Object3D,
  posts: PostInstance[],
  prefix: string,
): void {
  if (posts.length === 0) return;
  const geo = new THREE.CylinderGeometry(0.028, 0.032, 1, 8);
  geo.translate(0, 0.5, 0);
  const inst = new THREE.InstancedMesh(geo, mats.steel, posts.length);
  inst.name = `park:rail-posts:${prefix}`;
  const baseGeo = new THREE.CylinderGeometry(0.085, 0.1, 0.025, 10);
  const bases = new THREE.InstancedMesh(baseGeo, mats.steel, posts.length);
  bases.name = `park:rail-post-bases:${prefix}`;
  const m = new THREE.Matrix4();
  posts.forEach((post, i) => {
    m.compose(
      new THREE.Vector3(post.x, post.y, post.z),
      new THREE.Quaternion(),
      new THREE.Vector3(1, post.h, 1),
    );
    inst.setMatrixAt(i, m);
    m.makeTranslation(post.x, post.ground + 0.0125, post.z);
    bases.setMatrixAt(i, m);
    addCuboid(kit, `park:rail-post:${prefix}:${i}`, post.x, post.z, 0.07, post.h, 0.07, {
      y: post.ground,
      tag: 'rail-post',
      surface: 'metal',
    });
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.castShadow = true;
  inst.receiveShadow = true;
  bases.instanceMatrix.needsUpdate = true;
  bases.computeBoundingSphere();
  bases.castShadow = false;
  bases.receiveShadow = true;
  parent.add(inst);
  parent.add(bases);
}

// ---------------------------------------------------------------------------
// Funbox
// ---------------------------------------------------------------------------
function addFunbox(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const b = new SurfBuilder();
  const x0 = -4;
  const x1 = 0;
  const z0 = 3.5;
  const z1 = 6.5;
  const H = 0.9;
  const L = 2.2;
  const top = C.cream;
  const band = C.seafoam;
  const cheek = C.creamDeep;
  const deckTop = C.creamLight;
  // Core block.
  b.addBox(p3(x0, 0, z0), p3(x1, H, z1), {
    all: top,
    top: deckTop,
    south: C.creamDeep,
    north: C.creamDeep,
    west: C.creamDeep,
    east: C.creamDeep,
  });
  // Bank helper: from foot line to top line, split into 3 painted bands.
  const bankTop = (aFoot: P3, bFoot: P3, aTop: P3, bTop: P3): void => {
    const f: P3[] = [
      vlerp(aFoot, bFoot, 0),
      vlerp(aFoot, bFoot, 0.18),
      vlerp(aFoot, bFoot, 0.82),
      vlerp(aFoot, bFoot, 1),
    ];
    const t: P3[] = [
      vlerp(aTop, bTop, 0),
      vlerp(aTop, bTop, 0.18),
      vlerp(aTop, bTop, 0.82),
      vlerp(aTop, bTop, 1),
    ];
    b.quadUp(f[0], f[1], t[1], t[0], band);
    b.quadUp(f[1], f[2], t[2], t[1], top);
    b.quadUp(f[2], f[3], t[3], t[2], band);
  };
  const cheekTri = (a: P3, c: P3, d: P3, normal: P3): void => {
    b.tri(a, c, d, cheek, normal);
  };
  // North & south banks (width 4).
  bankTop(p3(x0, 0, 1.3), p3(x1, 0, 1.3), p3(x0, H, z0), p3(x1, H, z0));
  cheekTri(p3(x0, 0, 1.3), p3(x0, 0, z0), p3(x0, H, z0), p3(-1, 0, 0));
  cheekTri(p3(x1, 0, 1.3), p3(x1, 0, z0), p3(x1, H, z0), p3(1, 0, 0));
  bankTop(p3(x1, 0, 8.7), p3(x0, 0, 8.7), p3(x1, H, z1), p3(x0, H, z1));
  cheekTri(p3(x0, 0, 8.7), p3(x0, 0, z1), p3(x0, H, z1), p3(-1, 0, 0));
  cheekTri(p3(x1, 0, 8.7), p3(x1, 0, z1), p3(x1, H, z1), p3(1, 0, 0));
  // East & west banks (width 3).
  bankTop(p3(2.2, 0, z0), p3(2.2, 0, z1), p3(x1, H, z0), p3(x1, H, z1));
  cheekTri(p3(2.2, 0, z0), p3(x1, 0, z0), p3(x1, H, z0), p3(0, 0, -1));
  cheekTri(p3(2.2, 0, z1), p3(x1, 0, z1), p3(x1, H, z1), p3(0, 0, 1));
  bankTop(p3(-6.2, 0, z1), p3(-6.2, 0, z0), p3(x0, H, z1), p3(x0, H, z0));
  cheekTri(p3(-6.2, 0, z1), p3(x0, 0, z1), p3(x0, H, z1), p3(0, 0, 1));
  cheekTri(p3(-6.2, 0, z0), p3(x0, 0, z0), p3(x0, H, z0), p3(0, 0, -1));
  root.add(b.build(mats.grain, 'park:funbox', true, true));
  addTrimesh(kit, 'park:funbox:col', 'concrete', b.welded(), 'funbox');
  addObstacle(kit, {
    id: 'park:funbox',
    type: 'funbox',
    label: 'Tidewater funbox',
    position: { x: -2, y: H / 2, z: 5 },
    size: { x: 8.4, y: H, z: 7.4 },
    difficulty: 2,
    tags: ['funbox', 'bank', 'grind', 'transition'],
  });

  // Coping on all four top edges + grind lines.
  const y = H + 0.02;
  const gy = H + 0.06;
  addCopingPipe(root, mats, p3(x0 + 0.02, y, z0 + 0.02), p3(x1 - 0.02, y, z0 + 0.02), 0.04, 'park:funbox-coping-n');
  addCopingPipe(root, mats, p3(x1 - 0.02, y, z1 - 0.02), p3(x0 + 0.02, y, z1 - 0.02), 0.04, 'park:funbox-coping-s');
  addCopingPipe(root, mats, p3(x1 - 0.02, y, z0 + 0.04), p3(x1 - 0.02, y, z1 - 0.04), 0.04, 'park:funbox-coping-e');
  addCopingPipe(root, mats, p3(x0 + 0.02, y, z1 - 0.04), p3(x0 + 0.02, y, z0 + 0.04), 0.04, 'park:funbox-coping-w');
  addGrind(kit, 'park:funbox:grind-n', 'coping', p3(x0 + 0.15, gy, z0 + 0.02), p3(x1 - 0.15, gy, z0 + 0.02), {
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  });
  addGrind(kit, 'park:funbox:grind-s', 'coping', p3(x1 - 0.15, gy, z1 - 0.02), p3(x0 + 0.15, gy, z1 - 0.02), {
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  });
  addGrind(kit, 'park:funbox:grind-e', 'coping', p3(x1 - 0.02, gy, z0 + 0.15), p3(x1 - 0.02, gy, z1 - 0.15), {
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  });
  addGrind(kit, 'park:funbox:grind-w', 'coping', p3(x0 + 0.02, gy, z1 - 0.15), p3(x0 + 0.02, gy, z0 + 0.15), {
    radius: 0.4,
    surface: 'metal',
    difficulty: 1,
  });

  addArtPlane(root, {
    name: 'park:funbox-paint',
    width: 3.75,
    height: 2.75,
    x: -2,
    y: H + 0.006,
    z: 5,
    rotX: -HALF_PI,
    draw: drawFunboxTop,
    pxW: 640,
    pxH: 480,
    transparent: true,
    receiveShadow: true,
  });
}

// ---------------------------------------------------------------------------
// Pyramid / hip
// ---------------------------------------------------------------------------
function addPyramid(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const cx = 14;
  const cz = -16;
  const H = 0.8;
  const T = 0.7;
  const L = 2.4;
  const B = T + L;
  const b = new SurfBuilder();
  const cream = C.cream;

  const face = (
    a: P3,
    bb: P3,
    c: P3,
    d: P3,
    normal: P3,
    acc: string,
  ): void => {
    const f0 = vlerp(a, bb, 0);
    const f1 = vlerp(a, bb, 0.16);
    const f2 = vlerp(a, bb, 0.84);
    const f3 = vlerp(a, bb, 1);
    const t0 = vlerp(d, c, 0);
    const t1 = vlerp(d, c, 0.16);
    const t2 = vlerp(d, c, 0.84);
    const t3 = vlerp(d, c, 1);
    b.quad(f0, f1, t1, t0, acc, normal);
    b.quad(f1, f2, t2, t1, cream, normal);
    b.quad(f2, f3, t3, t2, acc, normal);
  };
  face(p3(cx - B, 0, cz + B), p3(cx + B, 0, cz + B), p3(cx + T, H, cz + T), p3(cx - T, H, cz + T), p3(0, 1, 1), C.seafoam);
  face(p3(cx + B, 0, cz - B), p3(cx - B, 0, cz - B), p3(cx - T, H, cz - T), p3(cx + T, H, cz - T), p3(0, 1, -1), C.coral);
  face(p3(cx + B, 0, cz + B), p3(cx + B, 0, cz - B), p3(cx + T, H, cz - T), p3(cx + T, H, cz + T), p3(1, 1, 0), C.seafoam);
  face(p3(cx - B, 0, cz - B), p3(cx - B, 0, cz + B), p3(cx - T, H, cz + T), p3(cx - T, H, cz - T), p3(-1, 1, 0), C.coral);
  b.quadUp(
    p3(cx - T, H, cz - T),
    p3(cx + T, H, cz - T),
    p3(cx + T, H, cz + T),
    p3(cx - T, H, cz + T),
    C.creamLight,
  );
  root.add(b.build(mats.grain, 'park:pyramid', true, true));
  addTrimesh(kit, 'park:pyramid:col', 'concrete', b.welded(), 'pyramid');
  addObstacle(kit, {
    id: 'park:pyramid',
    type: 'pyramid',
    label: 'Wave hip pyramid',
    position: { x: cx, y: H / 2, z: cz },
    size: { x: B * 2, y: H, z: B * 2 },
    difficulty: 2,
    tags: ['pyramid', 'hip', 'bank', 'grind'],
  });

  // Coping and grinds on the four top edges.
  const y = H + 0.02;
  const gy = H + 0.07;
  const edges: [P3, P3][] = [
    [p3(cx - T, y, cz - T), p3(cx + T, y, cz - T)],
    [p3(cx + T, y, cz - T), p3(cx + T, y, cz + T)],
    [p3(cx + T, y, cz + T), p3(cx - T, y, cz + T)],
    [p3(cx - T, y, cz + T), p3(cx - T, y, cz - T)],
  ];
  edges.forEach(([a, c], i) => {
    addCopingPipe(root, mats, a, c, 0.05, `park:pyramid-coping-${i}`);
    addGrind(
      kit,
      `park:pyramid:grind-${i}`,
      'coping',
      p3(a.x, gy, a.z),
      p3(c.x, gy, c.z),
      { radius: 0.4, surface: 'metal', difficulty: 2 },
    );
  });
}

// ---------------------------------------------------------------------------
// Quarter pipes
// ---------------------------------------------------------------------------
interface QuarterOptions {
  id: string;
  label: string;
  x: number;
  z: number;
  width: number;
  length: number;
  height: number;
  rotY: number;
  difficulty?: 1 | 2 | 3;
  shell?: string;
  /** Flat coping platform behind the lip (metres). */
  deckDepth?: number;
}

function addQuarter(kit: DistrictKit, mats: ParkMats, root: THREE.Group, o: QuarterOptions): void {
  const W = o.width;
  const L = o.length;
  const H = o.height;
  const deckD = o.deckDepth ?? 0.55;
  const lipH = 0.5;
  const segs = 18;
  const rot = o.rotY;
  const origin = p3(o.x, 0, o.z);
  const toWorld = (lx: number, ly: number, lz: number): P3 => {
    const r = rotateY(p3(lx, ly, lz), rot);
    return p3(origin.x + r.x, ly, origin.z + r.z);
  };
  const b = new SurfBuilder();
  const cream = C.cream;
  const edge = C.seafoam;
  const shell = o.shell ?? C.coral;
  const topLip = C.navy;
  const backWall = C.creamDeep;

  // Ride surface: 3 painted bands across the width.
  const bands: [number, number, string][] = [
    [-W / 2, -W / 2 + Math.min(0.5, W * 0.16), edge],
    [-W / 2 + Math.min(0.5, W * 0.16), W / 2 - Math.min(0.5, W * 0.16), cream],
    [W / 2 - Math.min(0.5, W * 0.16), W / 2, edge],
  ];
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const z0 = -L * Math.sin((t0 * Math.PI) / 2);
    const y0 = H * (1 - Math.cos((t0 * Math.PI) / 2));
    const z1 = -L * Math.sin((t1 * Math.PI) / 2);
    const y1 = H * (1 - Math.cos((t1 * Math.PI) / 2));
    for (const [xa, xb, baseColor] of bands) {
      const painted = baseColor === cream && t1 > 0.4 && t0 < 0.56 ? C.coral : baseColor;
      b.quad(
        toWorld(xa, y0, z0),
        toWorld(xb, y0, z0),
        toWorld(xb, y1, z1),
        toWorld(xa, y1, z1),
        painted,
        p3(0, 1, 0),
      );
    }
  }
  // Top cap behind coping.
  b.quad(
    toWorld(-W / 2, H, -L),
    toWorld(W / 2, H, -L),
    toWorld(W / 2, H, -(L + deckD)),
    toWorld(-W / 2, H, -(L + deckD)),
    C.sandLight,
    p3(0, 1, 0),
  );
  // Back lip (front face toward the rider, top, outer face).
  const backZ = -(L + deckD + 0.28);
  b.quad(
    toWorld(-W / 2, H, -(L + deckD)),
    toWorld(W / 2, H, -(L + deckD)),
    toWorld(W / 2, H + lipH, -(L + deckD)),
    toWorld(-W / 2, H + lipH, -(L + deckD)),
    topLip,
    rotateNormalY(p3(0, 0, 1), rot),
  );
  b.quad(
    toWorld(-W / 2, H + lipH, -(L + deckD)),
    toWorld(W / 2, H + lipH, -(L + deckD)),
    toWorld(W / 2, H + lipH, backZ),
    toWorld(-W / 2, H + lipH, backZ),
    C.seafoam,
    p3(0, 1, 0),
  );
  b.quad(
    toWorld(W / 2, 0, backZ),
    toWorld(-W / 2, 0, backZ),
    toWorld(-W / 2, H + lipH, backZ),
    toWorld(W / 2, H + lipH, backZ),
    backWall,
    rotateNormalY(p3(0, 0, -1), rot),
  );
  // Side walls (full profile polygon) at both sides.
  for (const side of [-1, 1]) {
    const x = (side * W) / 2;
    const nrm = rotateNormalY(p3(side, 0, 0), rot);
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const z0 = -L * Math.sin((t0 * Math.PI) / 2);
      const y0 = H * (1 - Math.cos((t0 * Math.PI) / 2));
      const z1 = -L * Math.sin((t1 * Math.PI) / 2);
      const y1 = H * (1 - Math.cos((t1 * Math.PI) / 2));
      const color = t1 > 0.72 ? C.teal : t0 < 0.2 ? C.cream : shell;
      b.quad(
        toWorld(x, 0, z0),
        toWorld(x, 0, z1),
        toWorld(x, y1, z1),
        toWorld(x, y0, z0),
        color,
        nrm,
      );
    }
    // Wall under the top cap + back lip.
    b.quad(
      toWorld(x, 0, -L),
      toWorld(x, 0, backZ),
      toWorld(x, H, backZ),
      toWorld(x, H, -L),
      shell,
      nrm,
    );
    b.quad(
      toWorld(x, H, backZ),
      toWorld(x, H, -(L + deckD)),
      toWorld(x, H + lipH, -(L + deckD)),
      toWorld(x, H + lipH, backZ),
      topLip,
      nrm,
    );
  }
  root.add(b.build(mats.grain, o.id, true, true));
  addTrimesh(kit, `${o.id}:col`, 'concrete', b.welded(), 'quarter');
  addObstacle(kit, {
    id: o.id,
    type: 'quarterpipe',
    label: o.label,
    position: { x: o.x, y: H / 2, z: o.z },
    size: { x: W, y: H, z: L + deckD + 0.28 },
    rotationY: rot,
    difficulty: o.difficulty ?? 2,
    tags: ['quarterpipe', 'transition', 'coping', 'grind'],
  });

  // Coping pipe and grind line.
  const cy = H + 0.025;
  const a = toWorld(-W / 2 - 0.02, cy, -L);
  const c = toWorld(W / 2 + 0.02, cy, -L);
  addCopingPipe(root, mats, a, c, 0.06, `${o.id}:coping`);
  addGrind(
    kit,
    `${o.id}:grind`,
    'coping',
    toWorld(-W / 2 + 0.12, H + 0.085, -L),
    toWorld(W / 2 - 0.12, H + 0.085, -L),
    { radius: 0.46, surface: 'metal', difficulty: o.difficulty ?? 2 },
  );
  // Back lip brand plate.
  const plate = addArtPlane(root, {
    name: `${o.id}:lip-art`,
    width: Math.min(W * 0.92, 6.4),
    height: 0.32,
    x: 0,
    y: H + 0.27,
    z: -(L + deckD) + 0.006,
    rotY: 0,
    draw: (ctx, cw, ch) => drawLipSign(ctx, cw, ch, o.height),
    pxW: 1024,
    pxH: 64,
    fallback: mats.navy,
  });
  if (plate) {
    const r = rotateY(p3(0, 0, -(L + deckD) + 0.006), rot);
    plate.position.set(origin.x + r.x, H + 0.27, origin.z + r.z);
    plate.rotation.y = rot;
  }
}

// ---------------------------------------------------------------------------
// Mini ramp / half pipe
// ---------------------------------------------------------------------------
function addMiniRamp(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const x0 = -3.2;
  const x1 = 3.2;
  const W = x1 - x0;
  const flatZ0 = -34.6;
  const flatZ1 = -29.4;
  const bottomY = 0.03;
  const H = 1.4;
  const TL = 2.4;
  const deckS0 = -27.0;
  const deckS1 = -25.4;
  const deckN0 = -38.6;
  const deckN1 = -37.0;
  const southTop = deckS0;
  const northTop = deckN1;
  const b = new SurfBuilder();
  const cream = C.cream;
  const edge = C.seafoam;
  const shell = C.coral;
  const deckTop = C.seafoam;
  const segs = 16;
  const bands: [number, number, string][] = [
    [x0, x0 + 0.45, edge],
    [x0 + 0.45, x1 - 0.45, cream],
    [x1 - 0.45, x1, edge],
  ];

  const transSample = (south: boolean, s: number): P3 => {
    const z = south
      ? flatZ1 + TL * Math.sin((s * Math.PI) / 2)
      : flatZ0 - TL * Math.sin((s * Math.PI) / 2);
    const y = bottomY + (H - bottomY) * (1 - Math.cos((s * Math.PI) / 2));
    return p3(0, y, z);
  };

  // Flat bottom.
  b.quadUp(p3(x0, bottomY, flatZ0), p3(x1, bottomY, flatZ0), p3(x1, bottomY, flatZ1), p3(x0, bottomY, flatZ1), C.creamDeep);
  // Transitions (both).
  for (const south of [true, false]) {
    for (let i = 0; i < segs; i++) {
      const a0 = transSample(south, i / segs);
      const a1 = transSample(south, (i + 1) / segs);
      for (const [xa, xb, color] of bands) {
        b.quadUp(p3(xa, a0.y, a0.z), p3(xb, a0.y, a0.z), p3(xb, a1.y, a1.z), p3(xa, a1.y, a1.z), color);
      }
    }
  }
  // Decks.
  b.quadUp(p3(x0, H, deckS0), p3(x1, H, deckS0), p3(x1, H, deckS1), p3(x0, H, deckS1), deckTop);
  b.quadUp(p3(x0, H, deckN0), p3(x1, H, deckN0), p3(x1, H, deckN1), p3(x0, H, deckN1), deckTop);
  // Deck outer faces.
  b.quad(p3(x0, 0, deckS1), p3(x1, 0, deckS1), p3(x1, H, deckS1), p3(x0, H, deckS1), shell, p3(0, 0, 1));
  b.quad(p3(x1, 0, deckN0), p3(x0, 0, deckN0), p3(x0, H, deckN0), p3(x1, H, deckN0), shell, p3(0, 0, -1));
  // Side walls follow the full profile.
  for (const side of [-1, 1]) {
    const x = side < 0 ? x0 : x1;
    const nrm = p3(side, 0, 0);
    b.quad(p3(x, 0, deckN0), p3(x, 0, deckN1), p3(x, H, deckN1), p3(x, H, deckN0), shell, nrm);
    b.quad(p3(x, 0, deckS1), p3(x, 0, deckS0), p3(x, H, deckS0), p3(x, H, deckS1), shell, nrm);
    // north transition wall (top follows curve)
    for (let i = 0; i < segs; i++) {
      const s0 = transSample(false, i / segs);
      const s1 = transSample(false, (i + 1) / segs);
      b.quad(p3(x, 0, s0.z), p3(x, 0, s1.z), p3(x, s1.y, s1.z), p3(x, s0.y, s0.z), C.coral, nrm);
      const q0 = transSample(true, i / segs);
      const q1 = transSample(true, (i + 1) / segs);
      b.quad(p3(x, 0, q0.z), p3(x, 0, q1.z), p3(x, q1.y, q1.z), p3(x, q0.y, q0.z), C.coral, nrm);
    }
    b.quad(p3(x, 0, flatZ0), p3(x, 0, flatZ1), p3(x, bottomY, flatZ1), p3(x, bottomY, flatZ0), C.coral, nrm);
  }
  // Access ramp on the east side of the south deck.
  const ax0 = x1;
  const ax1 = 8.4;
  const az0 = -27.0;
  const az1 = -25.4;
  const rampBands: [number, number, string][] = [
    [az0, az0 + 0.25, edge],
    [az0 + 0.25, az0 + 0.6, cream],
    [az0 + 0.6, az1 - 0.6, C.marigold],
    [az1 - 0.6, az1 - 0.25, cream],
    [az1 - 0.25, az1, edge],
  ];
  for (const [za, zb, color] of rampBands) {
    b.quadUp(p3(ax0, H, za), p3(ax1, 0, za), p3(ax1, 0, zb), p3(ax0, H, zb), color);
  }
  // Side cheeks for the access ramp.
  b.tri(p3(ax0, 0, az0), p3(ax1, 0, az0), p3(ax0, H, az0), C.coral, p3(0, 0, -1));
  b.tri(p3(ax0, 0, az1), p3(ax0, H, az1), p3(ax1, 0, az1), C.coral, p3(0, 0, 1));
  root.add(b.build(mats.grain, 'park:miniramp', true, true));
  addTrimesh(kit, 'park:miniramp:col', 'concrete', b.welded(), 'ramp');
  addObstacle(kit, {
    id: 'park:miniramp',
    type: 'miniramp',
    label: 'Seafoam Mini Ramp',
    position: { x: 0, y: 0.7, z: -32 },
    size: { x: 11.6, y: H, z: 13.2 },
    difficulty: 2,
    tags: ['miniramp', 'halfpipe', 'transition', 'coping', 'grind'],
  });

  // Coping + grinds.
  const cy = H + 0.025;
  addCopingPipe(root, mats, p3(x0 - 0.02, cy, deckS0), p3(x1 + 0.02, cy, deckS0), 0.05, 'park:miniramp-coping-south');
  addCopingPipe(root, mats, p3(x0 - 0.02, cy, deckN1), p3(x1 + 0.02, cy, deckN1), 0.05, 'park:miniramp-coping-north');
  addGrind(
    kit,
    'park:miniramp:grind-south',
    'coping',
    p3(x0 + 0.12, H + 0.075, deckS0),
    p3(x1 - 0.12, H + 0.075, deckS0),
    { radius: 0.46, surface: 'metal', difficulty: 2 },
  );
  addGrind(
    kit,
    'park:miniramp:grind-north',
    'coping',
    p3(x0 + 0.12, H + 0.075, deckN1),
    p3(x1 - 0.12, H + 0.075, deckN1),
    { radius: 0.46, surface: 'metal', difficulty: 2 },
  );

  // Deck rails (guard rails at the back of each deck).
  const posts: PostInstance[] = [];
  addRail(kit, mats, root, posts, {
    id: 'park:rail-mini-south',
    label: 'Mini ramp deck rail (S)',
    x1: -2.9,
    z1: -25.45,
    x2: 2.9,
    z2: -25.45,
    y1: 2.25,
    y2: 2.25,
    radius: 0.03,
    groundY: H,
    postSpacing: 2.9,
    difficulty: 2,
    surface: 'metal',
    kind: 'rail',
  });
  addRail(kit, mats, root, posts, {
    id: 'park:rail-mini-north',
    label: 'Mini ramp deck rail (N)',
    x1: -2.9,
    z1: -38.55,
    x2: 2.9,
    z2: -38.55,
    y1: 2.25,
    y2: 2.25,
    radius: 0.03,
    groundY: H,
    postSpacing: 2.9,
    difficulty: 2,
    surface: 'metal',
    kind: 'rail',
  });
  flushRailInstances(kit, mats, root, posts, 'mini');

  addArtPlane(root, {
    name: 'park:miniramp-sign',
    width: 5.8,
    height: 0.95,
    x: 0,
    y: 0.74,
    z: -25.385,
    draw: drawMinirampSign,
    pxW: 1024,
    pxH: 176,
    fallback: mats.navy,
  });
}

// ---------------------------------------------------------------------------
// Raised flow bowl with roll-in chute
// ---------------------------------------------------------------------------
interface BowlRimPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

interface RimSection {
  start: number;
  end: number;
  tag: string;
}

interface BowlRimData {
  points: BowlRimPoint[];
  arcs: RimSection[];
  straights: RimSection[];
}

function bowlRim(): BowlRimData {
  const bx = -16;
  const bz = -20;
  const ax = 6.6;
  const az = 4.8;
  const r = 3.3;
  const points: BowlRimPoint[] = [];
  const push = (x: number, z: number, nx: number, nz: number): void => {
    const last = points[points.length - 1];
    if (last && Math.hypot(last.x - x, last.z - z) < 1e-5) return;
    points.push({ x, z, nx, nz });
  };
  const arc = (cx: number, cz: number, a0: number, a1: number, steps: number, tag: string): RimSection => {
    const start = points.length === 0 ? 0 : points.length - 1;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (a1 - a0) * (i / steps);
      push(cx + r * Math.cos(a), cz + r * Math.sin(a), Math.cos(a), Math.sin(a));
    }
    return { start, end: points.length - 1, tag };
  };
  const straight = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number, tag: string): RimSection => {
    const start = points.length - 1;
    for (let i = 1; i <= 2; i++) {
      const t = i / 2;
      push(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, nx, nz);
    }
    return { start, end: points.length - 1, tag };
  };
  const ceS = { x: bx + ax - r, z: bz + az - r };
  const ceW = { x: bx - ax + r, z: bz + az - r };
  const ceN = { x: bx - ax + r, z: bz - az + r };
  const ceE = { x: bx + ax - r, z: bz - az + r };
  const arcs: RimSection[] = [];
  arcs.push(arc(ceS.x, ceS.z, 0, HALF_PI, 12, 'se'));
  const straights: RimSection[] = [];
  straights.push(straight(bx + ax - r, bz + az, bx - ax + r, bz + az, 0, 1, 'south'));
  arcs.push(arc(ceW.x, ceW.z, HALF_PI, Math.PI, 12, 'sw'));
  straights.push(straight(bx - ax, bz + az - r, bx - ax, bz - az + r, -1, 0, 'west'));
  arcs.push(arc(ceN.x, ceN.z, Math.PI, Math.PI * 1.5, 12, 'nw'));
  straights.push(straight(bx - ax + r, bz - az, bx + ax - r, bz - az, 0, -1, 'north'));
  arcs.push(arc(ceE.x, ceE.z, Math.PI * 1.5, Math.PI * 2, 12, 'ne'));
  return { points, arcs, straights };
}

function addBowl(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const bx = -16;
  const bz = -20;
  const ax = 6.6;
  const az = 4.8;
  const r = 3.3;
  const T = 2.0;
  const D = 1.4;
  const H = 1.0;
  const floorY = 0.04;
  const slot = az - r; // 1.5 — east flat side becomes the chute opening
  const xF = bx + ax - T; // -11.4 inner floor edge
  const xRim = bx + ax; // -9.4
  const xDeck = bx + ax + D; // -8.0
  const xRampEnd = xDeck + 4.5; // -3.5
  const K = 12;
  const rimData = bowlRim();
  const rim = rimData.points;
  const n = rim.length;
  const rings: P3[][] = [];
  for (let k = 0; k <= K; k++) {
    const d = T * (1 - k / K);
    const y = floorY + (H - floorY) * (1 - d / T) ** 2;
    const row: P3[] = [];
    for (const p of rim) {
      row.push(p3(p.x - p.nx * d, y, p.z - p.nz * d));
    }
    rings.push(row);
  }
  const Q: P3[] = rim.map((p) => p3(p.x + p.nx * D, H, p.z + p.nz * D));

  // Interior wall + floor.
  const wall = new SurfBuilder(0.3);
  for (let j = 0; j < n - 1; j++) {
    for (let k = 0; k < K; k++) {
      const a = rings[k][j];
      const b = rings[k][j + 1];
      const c = rings[k + 1][j + 1];
      const dpt = rings[k + 1][j];
      const color = k <= 1 ? C.teal : k === 2 ? C.navy : C.cream;
      wall.quadUp(a, b, c, dpt, color);
    }
  }
  root.add(wall.build(mats.grain, 'park:bowl-wall', true, true));

  const floor = new SurfBuilder(0.65);
  const baseRing = rings[0];
  const center = p3(bx, floorY, bz);
  for (let j = 0; j < n - 1; j++) {
    floor.triUp(center, baseRing[j], baseRing[j + 1], C.teal);
  }
  // Close the east chute junction edge.
  floor.triUp(center, baseRing[n - 1], baseRing[0], C.teal);
  root.add(floor.build(mats.pool, 'park:bowl-floor', false, true));

  // Feature builder: chute, access ramp, deck ring, outer walls, slot walls.
  const f = new SurfBuilder(0.3);
  const cols: [number, number, string][] = [
    [bz - slot, bz - 1.1, C.teal],
    [bz - 1.1, bz + 1.1, C.cream],
    [bz + 1.1, bz + slot, C.teal],
  ];
  const chuteY = (x: number): number => {
    const s = clamp01((x - xF) / (xDeck - xF));
    return floorY + (H - floorY) * smoothstep(s);
  };
  const chuteSteps = 18;
  for (const [za, zb, color] of cols) {
    for (let i = 0; i < chuteSteps; i++) {
      const xa = xF + ((xDeck - xF) * i) / chuteSteps;
      const xb = xF + ((xDeck - xF) * (i + 1)) / chuteSteps;
      f.quadUp(
        p3(xa, chuteY(xa), za),
        p3(xb, chuteY(xb), za),
        p3(xb, chuteY(xb), zb),
        p3(xa, chuteY(xa), zb),
        color,
      );
    }
  }
  // Access ramp, descending east to ground.
  const rampSteps = 8;
  for (const [za, zb, color] of cols) {
    for (let i = 0; i < rampSteps; i++) {
      const xa = xDeck + ((xRampEnd - xDeck) * i) / rampSteps;
      const xb = xDeck + ((xRampEnd - xDeck) * (i + 1)) / rampSteps;
      const ya = H * (1 - i / rampSteps);
      const yb = H * (1 - (i + 1) / rampSteps);
      f.quadUp(p3(xa, ya, za), p3(xb, yb, za), p3(xb, yb, zb), p3(xa, ya, zb), color);
    }
  }
  // Ramp side walls (outward-facing).
  for (const side of [-1, 1]) {
    const z = bz + side * slot;
    const nrm = side > 0 ? p3(0, 0, 1) : p3(0, 0, -1);
    f.tri(p3(xDeck, 0, z), p3(xRampEnd, 0, z), p3(xDeck, H, z), C.coral, nrm);
  }
  // Deck ring: inner coping border + outer sand band.
  for (let j = 0; j < n - 1; j++) {
    const p0 = rim[j];
    const p1 = rim[j + 1];
    const q0 = Q[j];
    const q1 = Q[j + 1];
    const inner0 = p3(p0.x + p0.nx * 0.28, H, p0.z + p0.nz * 0.28);
    const inner1 = p3(p1.x + p1.nx * 0.28, H, p1.z + p1.nz * 0.28);
    f.quadUp(p3(p0.x, H, p0.z), p3(p1.x, H, p1.z), inner1, inner0, C.coral);
    f.quadUp(inner0, inner1, q1, q0, C.sand);
  }
  // Outer island wall: coral base, navy band.
  for (let j = 0; j < n - 1; j++) {
    const q0 = Q[j];
    const q1 = Q[j + 1];
    const nrm = p3(rim[j].nx, 0, rim[j].nz);
    f.quad(p3(q1.x, 0, q1.z), p3(q0.x, 0, q0.z), p3(q0.x, H - 0.22, q0.z), p3(q1.x, H - 0.22, q1.z), C.coral, nrm);
    f.quad(
      p3(q1.x, H - 0.22, q1.z),
      p3(q0.x, H - 0.22, q0.z),
      p3(q0.x, H, q0.z),
      p3(q1.x, H, q1.z),
      C.navy,
      nrm,
    );
  }
  // Slot side walls (facing into the chute) between chute and deck/bowl wall.
  const xSamples: number[] = [];
  for (let k = 0; k <= K; k++) xSamples.push(xF + (T * k) / K);
  for (let i = 1; i <= 5; i++) xSamples.push(xRim + ((xDeck - xRim) * i) / 5);
  for (const side of [-1, 1]) {
    const z = bz + side * slot;
    const nrm = side > 0 ? p3(0, 0, -1) : p3(0, 0, 1);
    for (let i = 0; i < xSamples.length - 1; i++) {
      const xa = xSamples[i];
      const xb = xSamples[i + 1];
      const botA = chuteY(xa);
      const botB = chuteY(xb);
      const topA = xa <= xRim + 1e-5
        ? floorY + (H - floorY) * ((xa - xF) / T) ** 2
        : H;
      const topB = xb <= xRim + 1e-5
        ? floorY + (H - floorY) * ((xb - xF) / T) ** 2
        : H;
      if (topA - botA < 1e-4 && topB - botB < 1e-4) continue;
      const midTopA = botA + (topA - botA) * 0.72;
      const midTopB = botB + (topB - botB) * 0.72;
      f.quad(p3(xa, botA, z), p3(xb, botB, z), p3(xb, midTopB, z), p3(xa, midTopA, z), C.cream, nrm);
      f.quad(p3(xa, midTopA, z), p3(xb, midTopB, z), p3(xb, topB, z), p3(xa, topA, z), C.seafoam, nrm);
    }
  }
  root.add(f.build(mats.grain, 'park:bowl-chute', true, true));

  // One welded collision shell for the whole bowl island.
  const wallData = wall.welded();
  const floorData = floor.welded();
  const featureData = f.welded();
  const vertices = [...wallData.vertices, ...floorData.vertices, ...featureData.vertices];
  const offset1 = wallData.vertices.length / 3;
  const offset2 = offset1 + floorData.vertices.length / 3;
  const indices = [
    ...wallData.indices,
    ...floorData.indices.map((i) => i + offset1),
    ...featureData.indices.map((i) => i + offset2),
  ];
  addTrimesh(kit, 'park:bowl:col', 'concrete', { vertices, indices }, 'bowl');
  addObstacle(kit, {
    id: 'park:bowl',
    type: 'bowl',
    label: 'Tidewater flow bowl',
    position: { x: bx, y: 0.5, z: bz },
    size: { x: (ax + D) * 2, y: H, z: (az + D) * 2 },
    difficulty: 3,
    tags: ['bowl', 'transition', 'coping', 'grind', 'rollin'],
  });
  addObstacle(kit, {
    id: 'park:bowl-ramp',
    type: 'bank',
    label: 'Flow bowl roll-in ramp',
    position: { x: (xDeck + xRampEnd) / 2, y: H / 2, z: bz },
    size: { x: xRampEnd - xDeck, y: H, z: slot * 2 },
    difficulty: 1,
    tags: ['rollin', 'bank', 'access'],
  });

  // Coping pipe along the open rim (from A around to B).
  const curvePts = rim.map((p) => new THREE.Vector3(p.x, H + 0.025, p.z));
  const curve = new PolylineCurve(curvePts);
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(curve, Math.max(64, n * 2), 0.05, 8, false),
    mats.coping,
  );
  tube.name = 'park:bowl-coping';
  tube.castShadow = true;
  tube.receiveShadow = true;
  root.add(tube);
  // End caps where the pipe stops at the chute opening.
  const capGeo = new THREE.SphereGeometry(0.05, 8, 6);
  const caps = new THREE.InstancedMesh(capGeo, mats.coping, 2);
  caps.name = 'park:bowl-coping-caps';
  const capM = new THREE.Matrix4();
  capM.makeTranslation(rim[0].x, H + 0.025, rim[0].z);
  caps.setMatrixAt(0, capM);
  capM.makeTranslation(rim[n - 1].x, H + 0.025, rim[n - 1].z);
  caps.setMatrixAt(1, capM);
  caps.instanceMatrix.needsUpdate = true;
  caps.computeBoundingSphere();
  root.add(caps);

  // Rim grind lines: 3 straights + 6 chords per corner arc (15° each).
  const gy = H + 0.075;
  const pushChord = (label: string, a: BowlRimPoint, b: BowlRimPoint): void => {
    addGrind(kit, `park:bowl:rim:${label}`, 'coping', p3(a.x, gy, a.z), p3(b.x, gy, b.z), {
      radius: 0.5,
      surface: 'metal',
      difficulty: 2,
    });
  };
  for (const section of rimData.straights) {
    const a = rim[section.start];
    const b = rim[section.end];
    pushChord(section.tag, a, b);
  }
  for (const section of rimData.arcs) {
    for (let c = 0; c < 6; c++) {
      const a = rim[section.start + c * 2];
      const b = rim[section.start + c * 2 + 2];
      if (a && b) pushChord(`${section.tag}${c + 1}`, a, b);
    }
  }

  // Pool ladder on the north outer wall (visual).
  const ladder = new SurfBuilder();
  for (const x of [-0.35, 0.35]) {
    ladder.addBox(p3(bx + x - 0.025, 0, -26.32), p3(bx + x + 0.025, H + 0.45, -26.2), { all: '#9aa6a6' });
  }
  for (let i = 0; i < 4; i++) {
    const y = 0.16 + i * 0.27;
    ladder.addBox(p3(bx - 0.36, y, -26.34), p3(bx + 0.36, y + 0.04, -26.28), { all: '#b8c2c0' });
  }
  root.add(ladder.build(mats.grain, 'park:bowl-ladder', false, true));

  // Art: outer wall plaque, floor numbers, coping sign.
  addArtPlane(root, {
    name: 'park:bowl-wall-art',
    width: 5.6,
    height: 0.62,
    x: bx,
    y: 0.44,
    z: bz + az + D + 0.012,
    draw: drawBowlWallSign,
    pxW: 1024,
    pxH: 128,
    fallback: mats.coral,
  });
  addArtPlane(root, {
    name: 'park:bowl-floor-07',
    width: 2.6,
    height: 2.6,
    x: bx - 0.4,
    y: floorY + 0.007,
    z: bz - 0.6,
    rotX: -HALF_PI,
    draw: (ctx, w, h) => drawBowlNumber(ctx, w, h, '07'),
    pxW: 384,
    pxH: 384,
    transparent: true,
    receiveShadow: true,
  });
  addArtPlane(root, {
    name: 'park:bowl-floor-label',
    width: 4.6,
    height: 0.46,
    x: bx,
    y: floorY + 0.008,
    z: bz + 2.15,
    rotX: -HALF_PI,
    draw: (ctx, w, h) => drawBowlFloorLabel(ctx, w, h),
    pxW: 768,
    pxH: 80,
    transparent: true,
    receiveShadow: true,
  });

  // Cool accent light under the deck lip.
  const light = new THREE.PointLight(0x8fe0d6, 10, 11, 2);
  light.position.set(xDeck + 0.4, H + 0.5, bz + 1.2);
  light.name = 'park:bowl-light';
  root.add(light);
}

class PolylineCurve extends THREE.Curve<THREE.Vector3> {
  private readonly lengths: number[] = [];
  private readonly total: number;

  constructor(private readonly points: THREE.Vector3[]) {
    super();
    let acc = 0;
    this.lengths.push(0);
    for (let i = 1; i < points.length; i++) {
      acc += points[i].distanceTo(points[i - 1]);
      this.lengths.push(acc);
    }
    this.total = Math.max(1e-6, acc);
  }

  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const d = clamp01(t) * this.total;
    let i = 1;
    while (i < this.lengths.length - 1 && this.lengths[i] < d) i++;
    const d0 = this.lengths[i - 1];
    const d1 = this.lengths[i];
    const f = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
    return target.copy(this.points[i - 1]).lerp(this.points[i], f);
  }
}

// ---------------------------------------------------------------------------
// Roll-in deck, stairs, hubba
// ---------------------------------------------------------------------------
function addRollIn(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const b = new SurfBuilder();
  const px0 = 6;
  const px1 = 12;
  const pz0 = 26;
  const pz1 = 30;
  const H = 1.6;
  // Platform: lower coral body + navy band + sand top.
  b.addBox(p3(px0, 0, pz0), p3(px1, 1.32, pz1), {
    all: C.coral,
    west: C.coral,
    east: C.coral,
    south: C.coral,
    north: C.cream,
    top: C.cream,
  });
  b.addBox(p3(px0, 1.32, pz0), p3(px1, H, pz1), {
    all: C.navy,
    west: C.navy,
    east: C.navy,
    south: C.navy,
    north: C.cream,
    top: C.sand,
  });
  // Roll-in bank: z 18 -> 26, x 6.5..11.5.
  const rx0 = 6.5;
  const rx1 = 11.5;
  const rz0 = 18;
  const rz1 = 26;
  const bands: [number, number, string][] = [
    [rx0, rx0 + 0.55, C.seafoam],
    [rx0 + 0.55, rx1 - 0.55, C.cream],
    [rx1 - 0.55, rx1, C.seafoam],
  ];
  for (const [xa, xb, color] of bands) {
    b.quadUp(p3(xa, 0, rz0), p3(xb, 0, rz0), p3(xb, H, rz1), p3(xa, H, rz1), color);
  }
  // Bank cheeks.
  for (const [x, nrm] of [[rx0, p3(-1, 0, 0)], [rx1, p3(1, 0, 0)]] as [number, P3][]) {
    b.tri(p3(x, 0, rz0), p3(x, 0, rz1), p3(x, H, rz1), C.coral, nrm);
  }
  // Access bank: x 1.5 -> 6, z 27..29.6.
  const ax0 = 1.5;
  const ax1 = 6;
  const az0 = 27;
  const az1 = 29.6;
  b.quadUp(p3(ax0, 0, az0), p3(ax1, H, az0), p3(ax1, H, az1), p3(ax0, 0, az1), C.cream);
  // Access bank cheeks.
  b.tri(p3(ax0, 0, az0), p3(ax1, H, az0), p3(ax1, 0, az0), C.coral, p3(0, 0, -1));
  b.tri(p3(ax0, 0, az1), p3(ax1, 0, az1), p3(ax1, H, az1), C.coral, p3(0, 0, 1));
  // Stairs: top at 1.6, 8 × rise 0.2 / run 0.34, descending +X.
  const steps = 8;
  const rise = 0.2;
  const run = 0.34;
  const sx0 = px1;
  const sz0 = 26.3;
  const sz1 = 28.3;
  for (let i = 0; i < steps; i++) {
    const top = H - i * rise;
    const x0 = sx0 + i * run;
    const x1 = x0 + run;
    const next = i === steps - 1 ? 0 : top - rise;
    b.quadUp(p3(x0, top, sz0), p3(x1, top, sz0), p3(x1, top, sz1), p3(x0, top, sz1), C.creamLight);
    b.quad(p3(x1, next, sz0), p3(x1, next, sz1), p3(x1, top, sz1), p3(x1, top, sz0), i % 2 ? C.seafoam : C.coral, p3(1, 0, 0));
    b.quad(p3(x0, 0, sz0), p3(x1, 0, sz0), p3(x1, top, sz0), p3(x0, top, sz0), C.cream, p3(0, 0, -1));
    b.quad(p3(x1, 0, sz1), p3(x0, 0, sz1), p3(x0, top, sz1), p3(x1, top, sz1), C.cream, p3(0, 0, 1));
  }
  // Hubba: sloped top beside the stairs.
  const hzA = 28.2;
  const hzB = 29.05;
  const hxTop = 12;
  const hxEnd = 15.2;
  const hyTop = 1.55;
  const hyEnd = 0.45;
  b.quadUp(p3(hxTop, hyTop, hzA), p3(hxTop, hyTop, hzB), p3(hxEnd, hyEnd, hzB), p3(hxEnd, hyEnd, hzA), C.creamLight);
  b.quad(p3(hxTop, 0, hzA), p3(hxEnd, 0, hzA), p3(hxEnd, hyEnd, hzA), p3(hxTop, hyTop, hzA), C.sand, p3(0, 0, -1));
  b.quad(p3(hxEnd, 0, hzB), p3(hxTop, 0, hzB), p3(hxTop, hyTop, hzB), p3(hxEnd, hyEnd, hzB), C.sand, p3(0, 0, 1));
  b.quad(p3(hxEnd, 0, hzA), p3(hxEnd, 0, hzB), p3(hxEnd, hyEnd, hzB), p3(hxEnd, hyEnd, hzA), C.coral, p3(1, 0, 0));
  root.add(b.build(mats.grain, 'park:rollin', true, true));
  addTrimesh(kit, 'park:rollin:col', 'concrete', b.welded(), 'ramp');
  addObstacle(kit, {
    id: 'park:rollin',
    type: 'rollin',
    label: 'Lifeguard roll-in deck',
    position: { x: 9, y: 0.8, z: 28 },
    size: { x: 6, y: H, z: 4 },
    difficulty: 1,
    tags: ['rollin', 'deck', 'entry'],
  });
  addObstacle(kit, {
    id: 'park:rollin:stairs',
    type: 'stairs',
    label: 'Roll-in stairs (8)',
    position: { x: 13.36, y: 0.8, z: 27.3 },
    size: { x: 2.72, y: H, z: 2 },
    difficulty: 1,
    tags: ['stairs', 'hubba'],
  });
  addObstacle(kit, {
    id: 'park:rollin:hubba',
    type: 'hubba',
    label: 'Carving hubba ledge',
    position: { x: 13.6, y: 1.0, z: 28.625 },
    size: { x: 3.2, y: 1.55, z: 0.85 },
    difficulty: 2,
    tags: ['hubba', 'ledge', 'grind'],
  });

  // Hubba grind.
  addGrind(
    kit,
    'park:rollin:hubba:grind',
    'ledge',
    p3(hxTop + 0.15, hyTop - (0.15 / 3.2) * (hyTop - hyEnd) + 0.038, 28.625),
    p3(hxEnd - 0.12, hyEnd + (0.12 / 3.2) * (hyTop - hyEnd) + 0.038, 28.625),
    { radius: 0.38, surface: 'metal', difficulty: 2 },
  );
  // Steel edge strip on the hubba so the grind line reads from a distance.
  addCylinderBetween(
    root,
    p3(hxTop + 0.05, hyTop - (0.05 / 3.2) * (hyTop - hyEnd) + 0.008, 28.625),
    p3(hxEnd + 0.05, hyEnd - (0.05 / 3.2) * (hyTop - hyEnd) + 0.008, 28.625),
    0.03,
    mats.steel,
    'park:rollin-hubba-cap',
    8,
    true,
  );

  // Stair handrail + deck guard rail.
  const posts: PostInstance[] = [];
  addRail(kit, mats, root, posts, {
    id: 'park:rail-stairs',
    label: 'Roll-in stair handrail',
    x1: 12.15,
    z1: 26.55,
    x2: 14.9,
    z2: 26.55,
    y1: 2.32,
    y2: 0.98,
    radius: 0.03,
    groundY: 0,
    postSpacing: 1.4,
    difficulty: 2,
    surface: 'metal',
  });
  addRail(kit, mats, root, posts, {
    id: 'park:rail-rollindeck',
    label: 'Roll-in deck guard rail',
    x1: 6.35,
    z1: 29.85,
    x2: 11.65,
    z2: 29.85,
    y1: 2.5,
    y2: 2.5,
    radius: 0.032,
    groundY: 1.6,
    postSpacing: 1.75,
    difficulty: 2,
    surface: 'metal',
  });
  flushRailInstances(kit, mats, root, posts, 'rollin');

  // Painted deck + roll-in graphics.
  addArtPlane(root, {
    name: 'park:rollin-deck-paint',
    width: 4.6,
    height: 2.7,
    x: 9,
    y: H + 0.008,
    z: 27.9,
    rotX: -HALF_PI,
    draw: drawRollInDeck,
    pxW: 768,
    pxH: 448,
    transparent: true,
    receiveShadow: true,
  });
  const slopeAngle = Math.atan2(H, rz1 - rz0);
  addArtPlane(root, {
    name: 'park:rollin-slope-paint',
    width: 4.1,
    height: 6.2,
    x: 9,
    y: H / 2 + 0.02,
    z: 22.0,
    rotX: -HALF_PI - slopeAngle,
    draw: drawRollInSlope,
    pxW: 640,
    pxH: 960,
    transparent: true,
    receiveShadow: true,
  });
  addArtPlane(root, {
    name: 'park:rollin-back-sign',
    width: 4.8,
    height: 0.6,
    x: 9,
    y: 1.12,
    z: pz1 + 0.012,
    draw: (ctx, w, h) => drawShopSign(ctx, w, h, 'TIDEWATER ROLL-IN 07'),
    pxW: 1024,
    pxH: 128,
    fallback: mats.navy,
  });
  // Branded graphic on the visible east cheek of the roll-in bank.
  addArtPlane(root, {
    name: 'park:rollin-cheek-art',
    width: 2.8,
    height: 0.48,
    x: 11.515,
    y: 0.36,
    z: 23.7,
    rotY: HALF_PI,
    draw: drawRollInCheek,
    pxW: 768,
    pxH: 160,
    fallback: mats.navy,
  });
}

// ---------------------------------------------------------------------------
// Street furniture: manual pads, ledges, rails
// ---------------------------------------------------------------------------
function addStreet(kit: DistrictKit, mats: ParkMats, root: THREE.Group, postSink: PostInstance[]): void {
  // Manual pads (low marble / concrete slabs, no auto-grind).
  kit.ledge({
    id: 'park:manual-tideline',
    label: 'Tide Line manual pad',
    x: 16,
    z: 13.2,
    length: 7,
    width: 2.2,
    height: 0.22,
    rotationY: HALF_PI,
    material: 'marble',
    surface: 'marble',
    grind: false,
    cap: false,
    difficulty: 1,
    kind: 'manualPad',
  });
  kit.ledge({
    id: 'park:manual-lowtide',
    label: 'Low Tide manual pad',
    x: 22,
    z: 9,
    length: 7,
    width: 2,
    height: 0.28,
    material: 'concreteLight',
    surface: 'concrete',
    grind: false,
    cap: false,
    difficulty: 1,
    kind: 'manualPad',
  });
  const stripe = (x: number, y: number, z: number, w: number, d: number, mat: THREE.Material, name: string): void => {
    const m = addMesh(root, new THREE.PlaneGeometry(w, d), mat, name, false, true);
    m.rotation.x = -HALF_PI;
    m.position.set(x, y, z);
  };
  stripe(16, 0.228, 13.2, 5.8, 0.34, mats.seafoam, 'park:manual-tideline-stripe');
  stripe(22, 0.288, 9.0, 0.3, 5.6, mats.coral, 'park:manual-lowtide-stripe');

  // Concrete ledges with steel caps.
  kit.ledge({
    id: 'park:ledge-seawall',
    label: 'Seawall ledge',
    x: -13,
    z: 10.5,
    length: 6.5,
    width: 0.9,
    height: 0.5,
    material: 'concreteLight',
    surface: 'concrete',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });
  kit.ledge({
    id: 'park:ledge-poolside',
    label: 'Poolside ledge',
    x: -22.25,
    z: -6.2,
    length: 6.5,
    width: 0.9,
    height: 0.65,
    rotationY: HALF_PI,
    material: 'concrete',
    surface: 'concrete',
    cap: true,
    difficulty: 2,
    kind: 'ledge',
  });
  kit.ledge({
    id: 'park:ledge-street',
    label: 'Street coping ledge',
    x: 23,
    z: 21.5,
    length: 6,
    width: 0.85,
    height: 0.45,
    material: 'concreteLight',
    surface: 'concrete',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });

  // Flat bars / kinked rails.
  addRail(kit, mats, root, postSink, {
    id: 'park:rail-warmup',
    label: 'Warm-up flat bar',
    x1: 10.5,
    z1: -7.0,
    x2: 16.5,
    z2: -7.0,
    y1: 0.42,
    y2: 0.42,
    radius: 0.03,
    postSpacing: 2.0,
    difficulty: 1,
  });
  addRail(kit, mats, root, postSink, {
    id: 'park:rail-kink-lower',
    label: 'Kinked rail (lower)',
    x1: 17.6,
    z1: -8.8,
    x2: 21.6,
    z2: -8.8,
    y1: 0.5,
    y2: 0.5,
    radius: 0.03,
    postSpacing: 2.0,
    difficulty: 2,
  });
  addRail(kit, mats, root, postSink, {
    id: 'park:rail-kink-upper',
    label: 'Kinked rail (upper)',
    x1: 21.6,
    z1: -8.8,
    x2: 24.2,
    z2: -6.0,
    y1: 0.5,
    y2: 0.82,
    radius: 0.03,
    postSpacing: 1.3,
    difficulty: 2,
  });
  addMesh(
    root,
    new THREE.SphereGeometry(0.036, 8, 6),
    mats.steel,
    'park:rail-kink-joint',
    true,
    true,
  ).position.set(21.6, 0.47, -8.8);
  addRail(kit, mats, root, postSink, {
    id: 'park:rail-intobank',
    label: 'Into-the-bank rail',
    x1: -15.6,
    z1: 5.0,
    x2: -6.8,
    z2: 5.0,
    y1: 0.55,
    y2: 0.55,
    radius: 0.032,
    postSpacing: 2.2,
    difficulty: 2,
  });
  addRail(kit, mats, root, postSink, {
    id: 'park:rail-lowtide',
    label: 'Low Tide bar',
    x1: 14.0,
    z1: 17.0,
    x2: 19.0,
    z2: 17.0,
    y1: 0.34,
    y2: 0.34,
    radius: 0.028,
    postSpacing: 2.5,
    difficulty: 1,
  });
}

// ---------------------------------------------------------------------------
// Props: palms, grass, lamps, cans, benches, fountain, tower
// ---------------------------------------------------------------------------
function addPalms(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const palms: [number, number, number][] = [
    [-40.6, -36.0, 1.12],
    [-40.6, -26.0, 0.95],
    [-40.4, 5.5, 1.0],
    [-40.6, 15.0, 1.04],
    [-40.6, 25.0, 0.9],
    [-40.6, 35.0, 1.08],
    [38.6, -36.0, 1.02],
    [38.6, -28.0, 0.92],
    [38.6, 18.0, 1.06],
    [38.6, 36.0, 0.96],
    [-34.5, 40.0, 1.0],
    [-7.5, 40.0, 1.1],
    [20.5, 40.0, 0.94],
  ];
  const trunkGeo = new THREE.CylinderGeometry(0.13, 0.24, 1, 7, 3);
  trunkGeo.translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, mats.bark, palms.length);
  trunks.name = 'park:palms-trunks';
  const frondGeo = new THREE.ConeGeometry(0.3, 3.1, 4, 1, true);
  frondGeo.translate(0, 1.55, 0);
  const fronds = new THREE.InstancedMesh(frondGeo, mats.palm, palms.length * 10);
  fronds.name = 'park:palms-fronds';
  const nutGeo = new THREE.SphereGeometry(0.2, 8, 6);
  const nuts = new THREE.InstancedMesh(nutGeo, mats.bark, palms.length);
  nuts.name = 'park:palms-nuts';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  palms.forEach(([x, z, scale], i) => {
    const h = 5.0 * scale;
    m.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(scale, h, scale));
    trunks.setMatrixAt(i, m);
    m.makeTranslation(x, h - 0.12, z);
    nuts.setMatrixAt(i, m);
    for (let f = 0; f < 10; f++) {
      const a = (f / 10) * Math.PI * 2 + i * 0.7;
      e.set(0, -a, -1.02 - (f % 2) * 0.16, 'YXZ');
      q.setFromEuler(e);
      const offsetX = Math.cos(a) * 1.05;
      const offsetZ = Math.sin(a) * 1.05;
      m.compose(
        new THREE.Vector3(x + offsetX, h + 0.18, z + offsetZ),
        q,
        new THREE.Vector3(scale, scale, scale * 0.3),
      );
      fronds.setMatrixAt(i * 10 + f, m);
    }
    addCuboid(kit, `park:palm:${i}`, x, z, 0.55, 2.6, 0.55, { tag: 'prop', surface: 'wood' });
  });
  trunks.instanceMatrix.needsUpdate = true;
  trunks.computeBoundingSphere();
  fronds.instanceMatrix.needsUpdate = true;
  fronds.computeBoundingSphere();
  nuts.instanceMatrix.needsUpdate = true;
  nuts.computeBoundingSphere();
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  fronds.castShadow = true;
  fronds.receiveShadow = true;
  nuts.castShadow = false;
  root.add(trunks, fronds, nuts);
}

function addPines(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const pines: [number, number, number][] = [
    [-38.6, 30.5, 1.05],
    [37.4, 30.8, 0.92],
    [27.0, -40.2, 1.0],
    [-7.0, -40.3, 0.88],
  ];
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const trunkMat = flat('#6d5139', 0.95, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pines.length);
  trunks.name = 'park:pine-trunks';
  const coneGeo = new THREE.ConeGeometry(1, 1, 7);
  const coneMat = flat('#3f6b4c', 0.9, 0);
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, pines.length * 3);
  cones.name = 'park:pine-foliage';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  pines.forEach(([x, z, s], i) => {
    const h = 2.2 * s;
    m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, h, s));
    trunks.setMatrixAt(i, m);
    for (let c = 0; c < 3; c++) {
      const cy = 1.25 + c * 1.05;
      const cr = 1.5 - c * 0.42;
      const ch = 1.9 - c * 0.28;
      m.compose(
        new THREE.Vector3(x, (cy + ch * 0.5) * s, z),
        q,
        new THREE.Vector3(cr * s, ch * s, cr * s),
      );
      cones.setMatrixAt(i * 3 + c, m);
    }
    addCuboid(kit, `park:pine:${i}`, x, z, 0.5, 2.4, 0.5, { tag: 'prop', surface: 'wood' });
  });
  trunks.instanceMatrix.needsUpdate = true;
  trunks.computeBoundingSphere();
  cones.instanceMatrix.needsUpdate = true;
  cones.computeBoundingSphere();
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  cones.castShadow = true;
  cones.receiveShadow = true;
  root.add(trunks, cones);
  void mats;
}

function addBeachGrass(root: THREE.Group): void {  const geo = new THREE.BufferGeometry();
  const positions: number[] = [];
  let seed = 0xbeac4;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let b = 0; b < 7; b++) {
    const a = (b / 7) * Math.PI * 2 + rnd() * 0.4;
    const lean = 0.18 + rnd() * 0.22;
    const h = 0.35 + rnd() * 0.3;
    const w = 0.035 + rnd() * 0.02;
    const bx = Math.cos(a) * 0.05;
    const bz = Math.sin(a) * 0.05;
    const tx = bx + Math.cos(a) * lean;
    const tz = bz + Math.sin(a) * lean;
    const px = Math.cos(a + HALF_PI) * w;
    const pz = Math.sin(a + HALF_PI) * w;
    positions.push(
      bx - px, 0, bz - pz, bx + px, 0, bz + pz, tx, h, tz,
      bx + px, 0, bz + pz, bx - px, 0, bz - pz, tx, h, tz,
    );
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const mat = flat('#8fa466', 0.98, 0);
  mat.side = THREE.DoubleSide;
  const tufts: { x: number; z: number; s: number; r: number }[] = [];
  for (let i = 0; i < 34; i++) {
    tufts.push({ x: -41.6 + rnd() * 2.2, z: -40 + rnd() * 78, s: 0.7 + rnd() * 0.9, r: rnd() * 6.28 });
  }
  for (let i = 0; i < 28; i++) {
    tufts.push({ x: -41 + rnd() * 82, z: 41.4 + rnd() * 1.2, s: 0.7 + rnd() * 0.8, r: rnd() * 6.28 });
  }
  for (let i = 0; i < 18; i++) {
    tufts.push({ x: 41.5 + rnd() * 0.9, z: -36 + rnd() * 70, s: 0.6 + rnd() * 0.7, r: rnd() * 6.28 });
  }
  for (let i = 0; i < 10; i++) {
    tufts.push({ x: -30 + rnd() * 60, z: -41.6 + rnd() * 1.2, s: 0.6 + rnd() * 0.8, r: rnd() * 6.28 });
  }
  const inst = new THREE.InstancedMesh(geo, mat, tufts.length);
  inst.name = 'park:beach-grass';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  tufts.forEach((t, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.r);
    m.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s, t.s));
    inst.setMatrixAt(i, m);
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.castShadow = false;
  inst.receiveShadow = true;
  root.add(inst);
}

function addLamps(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const spots: [number, number][] = [
    [37.6, -9.4],
    [36.0, 15.2],
    [21.5, 40.6],
    [-19.5, 40.6],
    [-40.7, -18.5],
    [12.0, -40.7],
  ];
  const poleGeo = new THREE.CylinderGeometry(0.055, 0.085, 4.6, 8);
  poleGeo.translate(0, 2.3, 0);
  const poles = new THREE.InstancedMesh(poleGeo, mats.darkSteel, spots.length);
  poles.name = 'park:lamp-poles';
  const capGeo = new THREE.CylinderGeometry(0.11, 0.17, 0.34, 8);
  capGeo.translate(0, 0.17, 0);
  const caps = new THREE.InstancedMesh(capGeo, mats.steel, spots.length);
  caps.name = 'park:lamp-bases';
  const headGeo = new THREE.SphereGeometry(0.2, 10, 8);
  const heads = new THREE.InstancedMesh(headGeo, mats.glowWarm, spots.length);
  heads.name = 'park:lamp-heads';
  const m = new THREE.Matrix4();
  spots.forEach(([x, z], i) => {
    m.makeTranslation(x, 0, z);
    poles.setMatrixAt(i, m);
    m.makeTranslation(x, 0, z);
    caps.setMatrixAt(i, m);
    m.makeTranslation(x, 4.5, z);
    heads.setMatrixAt(i, m);
    addCuboid(kit, `park:lamp:${i}`, x, z, 0.26, 4.6, 0.26, { tag: 'prop', surface: 'metal' });
  });
  poles.instanceMatrix.needsUpdate = true;
  poles.computeBoundingSphere();
  caps.instanceMatrix.needsUpdate = true;
  caps.computeBoundingSphere();
  heads.instanceMatrix.needsUpdate = true;
  heads.computeBoundingSphere();
  poles.castShadow = true;
  caps.castShadow = false;
  heads.castShadow = false;
  heads.receiveShadow = false;
  root.add(poles, caps, heads);
}

function addBinsAndBenches(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  // Bins.
  const binSpots: [number, number][] = [
    [26.4, 8.7],
    [25.8, -10.7],
    [-9.2, 12.8],
    [1.5, 31.4],
  ];
  const binGeo = new THREE.CylinderGeometry(0.3, 0.27, 0.82, 10);
  const bins = new THREE.InstancedMesh(binGeo, mats.teal, binSpots.length);
  bins.name = 'park:bins';
  const lidGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.09, 10);
  const lids = new THREE.InstancedMesh(lidGeo, mats.marigold, binSpots.length);
  lids.name = 'park:bin-lids';
  const m = new THREE.Matrix4();
  binSpots.forEach(([x, z], i) => {
    m.makeTranslation(x, 0.41, z);
    bins.setMatrixAt(i, m);
    m.makeTranslation(x, 0.865, z);
    lids.setMatrixAt(i, m);
    addCuboid(kit, `park:bin:${i}`, x, z, 0.64, 0.92, 0.64, { tag: 'prop', surface: 'metal' });
  });
  bins.instanceMatrix.needsUpdate = true;
  bins.computeBoundingSphere();
  lids.instanceMatrix.needsUpdate = true;
  lids.computeBoundingSphere();
  bins.castShadow = true;
  bins.receiveShadow = true;
  lids.castShadow = true;
  lids.receiveShadow = true;
  root.add(bins, lids);

  // Benches (baked vertex-colour geometry, instanced).
  const bench = new SurfBuilder();
  bench.addBox(p3(-0.95, 0.42, -0.24), p3(0.95, 0.5, 0.24), { all: '#b98556', top: '#c99766' });
  bench.addBox(p3(-0.95, 0.5, 0.22), p3(0.95, 1.03, 0.3), { all: '#3b4d55', south: '#b98556' });
  bench.addBox(p3(-0.82, 0, -0.19), p3(-0.72, 0.42, 0.19), { all: '#3b4d55' });
  bench.addBox(p3(0.72, 0, -0.19), p3(0.82, 0.42, 0.19), { all: '#3b4d55' });
  bench.addBox(p3(-0.9, 0.93, 0.25), p3(0.9, 1.0, 0.31), { all: '#3b4d55', top: '#b98556' });
  const benchMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
    metalness: 0.02,
  });
  const benchGeo = bench.build(benchMat, 'park:bench-geo').geometry;
  const placements: [number, number, number][] = [
    [-10.5, 41.7, 0],
    [13.5, 41.7, 0],
    [41.55, -22.0, HALF_PI],
  ];
  const benches = new THREE.InstancedMesh(benchGeo, benchMat, placements.length);
  benches.name = 'park:benches';
  const bq = new THREE.Quaternion();
  const bAxis = new THREE.Vector3(0, 1, 0);
  placements.forEach(([x, z, rot], i) => {
    bq.setFromAxisAngle(bAxis, rot);
    m.compose(new THREE.Vector3(x, 0, z), bq, new THREE.Vector3(1, 1, 1));
    benches.setMatrixAt(i, m);
    addCuboid(kit, `park:bench:${i}`, x, z, 2.0, 1.05, 0.7, {
      rotY: rot,
      tag: 'prop',
      surface: 'wood',
    });
  });
  benches.instanceMatrix.needsUpdate = true;
  benches.computeBoundingSphere();
  benches.castShadow = true;
  benches.receiveShadow = true;
  root.add(benches);

  // Water fountain near the gate.
  const fountain = new SurfBuilder();
  fountain.addBox(p3(37.15, 0, 7.65), p3(37.65, 0.78, 8.05), { all: C.cream, top: C.creamDeep });
  fountain.addBox(p3(37.22, 0.78, 7.71), p3(37.58, 1.0, 7.99), { all: C.teal });
  fountain.addBox(p3(37.3, 0.78, 7.6), p3(37.5, 0.92, 7.72), { all: C.cream });
  root.add(fountain.build(mats.grain, 'park:water-fountain', true, true));
  addCuboid(kit, 'park:fountain:col', 37.4, 7.85, 0.62, 1.0, 0.52, { tag: 'prop', surface: 'concrete' });
  const basin = addMesh(
    root,
    new THREE.CylinderGeometry(0.34, 0.29, 0.14, 12),
    mats.creamLight,
    'park:fountain-basin',
    true,
    true,
  );
  basin.position.set(37.4, 0.86, 7.85);
  const water = addMesh(
    root,
    new THREE.CylinderGeometry(0.29, 0.29, 0.015, 12),
    mats.water,
    'park:fountain-water',
    false,
    false,
  );
  water.position.set(37.4, 0.935, 7.85);
}

function addTower(kit: DistrictKit, mats: ParkMats, root: THREE.Group): void {
  const x = -38;
  const z = -38;
  const b = new SurfBuilder();
  b.addBox(p3(x - 1.6, 0, z - 1.6), p3(x + 1.6, 1.9, z + 1.6), {
    all: C.coral,
    north: C.coral,
    south: C.coral,
    west: C.coral,
    east: C.coral,
  });
  b.addBox(p3(x - 1.7, 1.9, z - 1.7), p3(x + 1.7, 2.4, z + 1.7), { all: C.cream, top: C.creamLight });
  b.addBox(p3(x - 2.0, 2.4, z - 2.0), p3(x + 2.0, 2.58, z + 2.0), { all: C.sand, top: C.sandLight });
  b.addBox(p3(x - 1.2, 2.58, z - 1.1), p3(x + 1.2, 4.42, z + 1.1), {
    all: C.creamLight,
    top: C.navy,
    south: C.creamLight,
    north: C.cream,
  });
  // Deck guard rail.
  for (const [ax, az, bx, bz] of [
    [x - 1.95, z - 1.95, x + 1.95, z - 1.95],
    [x - 1.95, z + 1.95, x + 1.95, z + 1.95],
    [x - 1.95, z - 1.95, x - 1.95, z + 1.95],
    [x + 1.95, z - 1.95, x + 1.95, z + 1.95],
  ]) {
    b.addBox(p3(Math.min(ax, bx) - 0.04, 3.25, Math.min(az, bz) - 0.04), p3(Math.max(ax, bx) + 0.04, 3.33, Math.max(az, bz) + 0.04), { all: C.navy });
  }
  for (const [cx, cz] of [
    [x - 1.95, z - 1.95],
    [x + 1.95, z - 1.95],
    [x - 1.95, z + 1.95],
    [x + 1.95, z + 1.95],
  ]) {
    b.addBox(p3(cx - 0.04, 2.58, cz - 0.04), p3(cx + 0.04, 3.33, cz + 0.04), { all: C.navy });
  }
  root.add(b.build(mats.grain, 'park:tower', true, true));
  addTrimesh(kit, 'park:tower:col', 'concrete', b.welded(), 'structure');
  addObstacle(kit, {
    id: 'park:tower',
    type: 'tower',
    label: 'Tidewater lifeguard tower',
    position: { x, y: 2.2, z },
    size: { x: 4, y: 4.6, z: 4 },
    difficulty: 1,
    tags: ['landmark', 'vantage', 'tower'],
  });
  const roof = addMesh(
    root,
    new THREE.ConeGeometry(2.05, 1.15, 4),
    mats.navy,
    'park:tower-roof',
    true,
    true,
  );
  roof.position.set(x, 4.99, z);
  roof.rotation.y = Math.PI / 4;
  addMesh(root, new THREE.CylinderGeometry(0.035, 0.035, 3.3, 6), mats.steel, 'park:tower-flagpole', true, true)
    .position.set(x, 7.1, z);
  addArtPlane(root, {
    name: 'park:tower-flag',
    width: 1.3,
    height: 0.7,
    x,
    y: 8.4,
    z: z + 0.7,
    draw: (ctx, w, h) => drawFlag(ctx, w, h, '07  TIDEWATER'),
    pxW: 384,
    pxH: 208,
    fallback: mats.marigold,
    doubleSided: true,
    transparent: true,
  });
  addArtPlane(root, {
    name: 'park:tower-sign',
    width: 2.9,
    height: 0.52,
    x,
    y: 1.52,
    z: z + 1.61,
    draw: (ctx, w, h) => drawShopSign(ctx, w, h, 'WAVE WATCH 07'),
    pxW: 768,
    pxH: 144,
    fallback: mats.navy,
  });
}

// ---------------------------------------------------------------------------
// Public builder
// ---------------------------------------------------------------------------
export function buildParkDistrict(): DistrictBuild {
  const kit = new DistrictKit(DISTRICT, 'Tidewater Skatepark');
  const mats = makeMats();

  const gGround = new THREE.Group();
  gGround.name = 'park:group-ground';
  const gEntry = new THREE.Group();
  gEntry.name = 'park:group-entry';
  const gStreet = new THREE.Group();
  gStreet.name = 'park:group-street';
  const gTransitions = new THREE.Group();
  gTransitions.name = 'park:group-transitions';
  const gBowl = new THREE.Group();
  gBowl.name = 'park:group-bowl';
  const gRollIn = new THREE.Group();
  gRollIn.name = 'park:group-rollin';
  const gProps = new THREE.Group();
  gProps.name = 'park:group-props';
  kit.root.add(gGround, gEntry, gStreet, gTransitions, gBowl, gRollIn, gProps);

  addGround(kit, mats, gGround);
  addBoundary(kit, mats, gGround);

  addEntryArch(kit, mats, gEntry);
  addKiosk(kit, mats, gEntry);
  addBleachers(kit, mats, gEntry);

  const posts: PostInstance[] = [];
  addFunbox(kit, mats, gStreet);
  addPyramid(kit, mats, gStreet);
  addStreet(kit, mats, gStreet, posts);

  addQuarter(kit, mats, gTransitions, {
    id: 'park:qp-big-main',
    label: 'Big Wave quarter pipe',
    x: -31,
    z: -4.4,
    width: 6.8,
    length: 4.2,
    height: 2.4,
    rotY: HALF_PI,
    difficulty: 2,
    shell: C.coral,
    deckDepth: 1.0,
  });
  addQuarter(kit, mats, gTransitions, {
    id: 'park:qp-big-extension',
    label: 'Big Wave extension',
    x: -31,
    z: -9.4,
    width: 3.2,
    length: 4.2,
    height: 2.85,
    rotY: HALF_PI,
    difficulty: 3,
    shell: C.teal,
    deckDepth: 0.85,
  });
  addArtPlane(gTransitions, {
    name: 'park:qp-big-side-art',
    width: 1.2,
    height: 0.52,
    x: -35.05,
    y: 0.5,
    z: -0.985,
    draw: drawQPSideTag,
    pxW: 512,
    pxH: 224,
    fallback: mats.navy,
  });
  addQuarter(kit, mats, gTransitions, {
    id: 'park:qp-medium',
    label: 'Pelican quarter pipe',
    x: 20,
    z: -35.5,
    width: 7,
    length: 3.0,
    height: 1.5,
    rotY: 0,
    difficulty: 2,
    shell: C.seafoam,
    deckDepth: 0.7,
  });
  addArtPlane(gTransitions, {
    name: 'park:qp-medium-side-art',
    width: 0.95,
    height: 0.4,
    x: 23.515,
    y: 0.35,
    z: -38.45,
    rotY: HALF_PI,
    draw: drawPelicanTag,
    pxW: 384,
    pxH: 160,
    fallback: mats.navy,
  });
  addQuarter(kit, mats, gTransitions, {
    id: 'park:qp-small',
    label: 'Mellow cove quarter',
    x: 27,
    z: 36.0,
    width: 6.4,
    length: 2.6,
    height: 1.0,
    rotY: Math.PI,
    difficulty: 1,
    shell: C.marigold,
    deckDepth: 0.65,
  });
  addMiniRamp(kit, mats, gTransitions);
  addBowl(kit, mats, gBowl);
  addRollIn(kit, mats, gRollIn);
  flushRailInstances(kit, mats, gStreet, posts, 'street');

  addPalms(kit, mats, gProps);
  addPines(kit, mats, gProps);
  addBeachGrass(gProps);
  addLamps(kit, mats, gProps);
  addBinsAndBenches(kit, mats, gProps);
  addTower(kit, mats, gProps);

  // Spawns.
  kit.addSpawn('park:spawn', 'Tidewater entry', 30, 0, 0, HALF_PI, 'spawn');
  kit.addSpawn('park:checkpoint:bowl', 'Flow bowl roll-in', 0.5, 0, -20, HALF_PI, 'checkpoint');
  kit.addSpawn('park:checkpoint:miniramp', 'Seafoam mini ramp', 11, 0, -26.2, HALF_PI, 'checkpoint');
  kit.addSpawn('park:checkpoint:quarter', 'Big Wave quarter', -28, 0, -6, HALF_PI, 'checkpoint');
  kit.addSpawn('park:checkpoint:street', 'Street course', 5.5, 0, 12.5, Math.PI / 4, 'checkpoint');

  // Landmarks.
  kit.addLandmark(
    'park:landmark:arch',
    'Tidewater Entry Arch',
    'Hand-painted gateway to the park, framed by marigold pillars and a navy TIDEWATER sign.',
    42.3,
    6.2,
    0,
    7,
  );
  kit.addLandmark(
    'park:landmark:bowl',
    'Tidewater Flow Bowl',
    'A raised flow basin with teal pool tile, a keyhole roll-in chute and a full coping ring.',
    -16,
    1,
    -20,
    11,
  );
  kit.addLandmark(
    'park:landmark:bigwave',
    'Big Wave Quarter',
    'The west-edge 2.4 m quarter pipe with a 2.85 m extension — the park’s biggest air.',
    -33.5,
    2.4,
    -6,
    8,
  );
  kit.addLandmark(
    'park:landmark:miniramp',
    'Seafoam Mini Ramp',
    'A 1.4 m half-pipe with two decks, guard rails and an easy access ramp on the east.',
    0,
    1.4,
    -32,
    8,
  );
  kit.addLandmark(
    'park:landmark:kiosk',
    'Low Tide Wheels',
    'Pastel pro shop and kiosk beside the entry, stocking wax, decks and tapes.',
    30.6,
    1.5,
    11.5,
    6,
  );
  kit.addLandmark(
    'park:landmark:rollin',
    'Lifeguard Roll-In',
    'A 1.6 m starting deck with a fast bank into the street course, stairs and hubba.',
    9,
    1.6,
    28,
    6,
  );

  // Bounds: generous y to cover the tallest flag and the distant seascape.
  return kit.finalize({
    min: { x: -46, y: -5, z: -46 },
    max: { x: 46, y: 30, z: 46 },
  });
}

// ---------------------------------------------------------------------------
// Shared art routines (DOM only; skipped in node tests)
// ---------------------------------------------------------------------------
function drawArchSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, C.navyDeep);
  grad.addColorStop(1, C.navy);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // Painted wave band.
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.06;
  waveStroke(ctx, 0, h * 0.8, w, h * 0.09, 5, 0.4);
  ctx.stroke();
  ctx.strokeStyle = C.coral;
  waveStroke(ctx, 0, h * 0.9, w, h * 0.06, 4, 2.1);
  ctx.stroke();
  ctx.restore();
  sunDisc(ctx, w - h * 0.65, h * 0.36, h * 0.2, C.marigold, 10);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 ${h * 0.56}px ${DISPLAY}`;
  ctx.fillStyle = C.creamLight;
  ctx.fillText('TIDEWATER', h * 0.35, h * 0.47);
  ctx.font = `700 ${h * 0.33}px ${DISPLAY}`;
  ctx.fillStyle = C.marigold;
  ctx.fillText('SKATEPARK', h * 6.4, h * 0.5);
  ctx.font = `700 ${h * 0.16}px ${MONO}`;
  ctx.fillStyle = C.seafoam;
  ctx.fillText('MARISOL BAY  /  EST. 07  /  ALL WHEELS WELCOME', h * 0.37, h * 0.82);
  // Sticker dots.
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = [C.coral, C.seafoam, C.marigold, C.pink][i % 4];
    ctx.beginPath();
    ctx.arc(w * (0.72 + i * 0.025), h * (0.18 + (i % 3) * 0.07), h * 0.022, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawFlag(ctx: CanvasRenderingContext2D, w: number, h: number, word = 'TIDEWATER'): void {
  ctx.fillStyle = C.navy;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, h * 0.02);
  ctx.lineTo(w * 0.88, h * 0.52);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = C.seafoam;
  ctx.fillRect(0, h * 0.82, w, h * 0.06);
  ctx.save();
  ctx.translate(w * 0.1, h * 0.45);
  ctx.rotate(-0.06);
  ctx.font = `700 ${h * 0.38}px ${DISPLAY}`;
  ctx.fillStyle = C.creamLight;
  ctx.textBaseline = 'middle';
  ctx.fillText(word, 0, 0);
  ctx.font = `700 ${h * 0.12}px ${MONO}`;
  ctx.fillStyle = C.marigold;
  ctx.fillText('GO SKATE • SALT AIR', 0, h * 0.3);
  ctx.restore();
}

function drawPennant(ctx: CanvasRenderingContext2D, w: number, h: number, word: string, idx: number): void {
  const cols = [C.navyDeep, C.navy, C.teal, C.deepTeal];
  ctx.fillStyle = cols[idx % cols.length];
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w * 0.5, h);
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.translate(w * 0.5, h * 0.33);
  ctx.rotate(-HALF_PI);
  ctx.textAlign = 'center';
  ctx.font = `700 ${w * 0.19}px ${DISPLAY}`;
  ctx.fillStyle = C.creamLight;
  ctx.fillText(word, 0, 0);
  ctx.restore();
  ctx.fillStyle = C.marigold;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.24, w * 0.08, 0, Math.PI * 2);
  ctx.fill();
}

function drawMuralSaltline(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.deepTeal;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i % 2 ? C.seafoam : C.coral;
    ctx.lineWidth = h * 0.055;
    waveStroke(ctx, -20, h * (0.28 + i * 0.14), w + 20, h * (0.08 + i * 0.02), 3, i * 0.9);
    ctx.stroke();
  }
  ctx.restore();
  sunDisc(ctx, w * 0.83, h * 0.28, h * 0.14, C.marigold, 12);
  for (let i = 0; i < 3; i++) gull(ctx, w * (0.66 + i * 0.06), h * (0.16 + (i % 2) * 0.09), h * 0.035, C.creamLight);
  // Mid-air skater silhouette grabbing over the wave.
  ctx.save();
  ctx.translate(w * 0.57, h * 0.52);
  ctx.rotate(-0.28);
  ctx.fillStyle = 'rgba(26,22,21,0.92)';
  ctx.beginPath();
  ctx.ellipse(0, 0, h * 0.085, h * 0.2, 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(h * 0.18, -h * 0.24, h * 0.062, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(26,22,21,0.92)';
  ctx.lineWidth = h * 0.05;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-h * 0.01, -h * 0.11);
  ctx.quadraticCurveTo(h * 0.07, h * 0.0, h * 0.03, h * 0.12);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-h * 0.03, -h * 0.09);
  ctx.lineTo(-h * 0.19, -h * 0.20);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-h * 0.04, h * 0.14);
  ctx.lineTo(h * 0.14, h * 0.15);
  ctx.lineTo(h * 0.23, h * 0.01);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-h * 0.06, h * 0.12);
  ctx.lineTo(-h * 0.2, h * 0.22);
  ctx.lineTo(-h * 0.19, h * 0.34);
  ctx.stroke();
  ctx.fillStyle = C.coral;
  ctx.fillRect(-h * 0.3, h * 0.3, h * 0.58, h * 0.045);
  ctx.restore();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.36}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('SALTLINE', w * 0.045, h * 0.42);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.16}px ${MONO}`;
  ctx.fillText('SUPPLY CO.  /  SALT • SUN • SURF', w * 0.05, h * 0.72);
  ctx.fillStyle = C.coral;
  ctx.fillRect(w * 0.045, h * 0.83, w * 0.32, h * 0.06);
}

function drawMuralGraffiti(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, w, h);
  const rnd = seedRng(0x6a1f);
  // Abstract colour blocking.
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = [C.coral, C.seafoam, C.marigold, C.teal, C.pink, C.navy][i % 6];
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.moveTo(rnd() * w, rnd() * h);
    for (let k = 0; k < 4; k++) ctx.lineTo(rnd() * w, rnd() * h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Big outlined wild-style lettering.
  ctx.font = `700 ${h * 0.5}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = h * 0.05;
  ctx.fillStyle = C.marigold;
  ctx.strokeText('GRIPTAPE', w * 0.07, h * 0.43);
  ctx.fillText('GRIPTAPE', w * 0.07, h * 0.43);
  ctx.font = `700 ${h * 0.24}px ${DISPLAY}`;
  ctx.strokeStyle = C.creamLight;
  ctx.lineWidth = h * 0.04;
  ctx.fillStyle = C.coral;
  ctx.strokeText('LOW TIDE CREW', w * 0.12, h * 0.8);
  ctx.fillText('LOW TIDE CREW', w * 0.12, h * 0.8);
  ctx.strokeStyle = C.navy;
  ctx.lineWidth = h * 0.02;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(w * (0.83 + rnd() * 0.08), h * (0.2 + rnd() * 0.6), h * (0.03 + rnd() * 0.05), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.font = `700 ${h * 0.12}px ${MONO}`;
  ctx.fillStyle = C.ink;
  ctx.fillText('WAX POETIC  •  SIDEWALK RADIO  •  07', w * 0.44, h * 0.93);
}

function drawMuralLowTide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.marigold;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = C.coral;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(w * (0.1 + i * 0.16), h * 0.18, h * 0.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = C.navy;
  ctx.font = `700 ${h * 0.34}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('LOW TIDE', w * 0.06, h * 0.4);
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.24}px ${DISPLAY}`;
  ctx.fillText('WHEELS', w * 0.1, h * 0.68);
  // Wheel ring logo.
  ctx.strokeStyle = C.navy;
  ctx.lineWidth = h * 0.055;
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.48, h * 0.22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = h * 0.025;
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.48, h * 0.12, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = C.navy;
  ctx.font = `700 ${h * 0.1}px ${MONO}`;
  ctx.fillText('URETHANE • 101A', w * 0.68, h * 0.85);
}

function drawMuralBigWave(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = C.teal;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h * 0.45);
  ctx.bezierCurveTo(w * 0.18, h * 0.05, w * 0.48, h * 0.12, w * 0.66, h * 0.4);
  ctx.bezierCurveTo(w * 0.75, h * 0.55, w * 0.71, h * 0.76, w * 0.56, h * 0.8);
  ctx.bezierCurveTo(w * 0.68, h * 0.62, w * 0.6, h * 0.5, w * 0.45, h * 0.5);
  ctx.bezierCurveTo(w * 0.3, h * 0.5, w * 0.2, h * 0.7, w * 0.12, h);
  ctx.closePath();
  ctx.fill();
  // Foam curls.
  ctx.strokeStyle = C.creamLight;
  ctx.lineWidth = h * 0.035;
  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(w * 0.6, h * 0.38, h * (0.12 + i * 0.055), Math.PI * 0.8, Math.PI * 1.9);
    ctx.stroke();
  }
  sunDisc(ctx, w * 0.86, h * 0.22, h * 0.11, C.marigold, 12);
  for (let i = 0; i < 3; i++) gull(ctx, w * (0.12 + i * 0.07), h * (0.16 + i * 0.06), h * 0.03, C.navy);
  ctx.fillStyle = C.navy;
  ctx.font = `700 ${h * 0.3}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('BIG WAVE', w * 0.07, h * 0.85);
  ctx.fillStyle = C.coralDeep;
  ctx.font = `700 ${h * 0.12}px ${MONO}`;
  ctx.fillText('2.4 M  /  EXT 2.85 M', w * 0.09, h * 0.96);
}

function drawMuralWheels(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.seafoam;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = C.teal;
  ctx.lineWidth = h * 0.05;
  for (let i = 0; i < 3; i++) {
    waveStroke(ctx, 0, h * (0.2 + i * 0.15), w, h * 0.07, 4, i * 0.8);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = C.navy;
  ctx.font = `700 ${h * 0.3}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('SALT LINE', w * 0.06, h * 0.4);
  ctx.fillStyle = C.coral;
  ctx.font = `700 ${h * 0.17}px ${DISPLAY}`;
  ctx.fillText('SUPPLY  /  TIDEWATER 07', w * 0.07, h * 0.68);
  ctx.strokeStyle = C.navy;
  ctx.lineWidth = h * 0.04;
  ctx.beginPath();
  ctx.arc(w * 0.85, h * 0.4, h * 0.18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = C.creamLight;
  ctx.beginPath();
  ctx.arc(w * 0.85, h * 0.4, h * 0.12, 0, Math.PI * 2);
  ctx.fill();
}

function drawMuralGriptape(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navyDeep;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = C.coral;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h * 0.58);
  ctx.bezierCurveTo(w * 0.2, h * 0.2, w * 0.5, h * 0.75, w * 0.8, h * 0.35);
  ctx.lineTo(w, h * 0.5);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.04;
  waveStroke(ctx, 0, h * 0.72, w, h * 0.08, 4, 0.2);
  ctx.stroke();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.42}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('GRIPTAPE', w * 0.05, h * 0.33);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.13}px ${MONO}`;
  ctx.fillText('SKATE • MAKE • REPEAT  /  LOW TIDE WHEELS', w * 0.06, h * 0.86);
  sunDisc(ctx, w * 0.88, h * 0.18, h * 0.1, C.marigold, 10);
}

function drawMuralWelcome(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = C.seafoam;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(w * (0.65 + (i % 3) * 0.1), h * (0.28 + Math.floor(i / 3) * 0.3), h * 0.13, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = C.coral;
  ctx.font = `700 ${h * 0.34}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('TIDEWATER', w * 0.05, h * 0.34);
  ctx.fillStyle = C.navy;
  ctx.font = `700 ${h * 0.2}px ${DISPLAY}`;
  ctx.fillText('SKATEPARK', w * 0.07, h * 0.62);
  ctx.fillStyle = C.teal;
  ctx.font = `700 ${h * 0.1}px ${MONO}`;
  ctx.fillText('ALL WHEELS WELCOME • HELMETS ON KIDS', w * 0.07, h * 0.84);
  ctx.strokeStyle = C.marigold;
  ctx.lineWidth = h * 0.05;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.8);
  ctx.lineTo(w * 0.92, h * 0.8);
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(w * (0.56 + i * 0.11), h * 0.74);
    ctx.lineTo(w * (0.62 + i * 0.11), h * 0.8);
    ctx.lineTo(w * (0.56 + i * 0.11), h * 0.86);
    ctx.stroke();
  }
}

function drawAwning(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const stripes = 9;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? C.seafoam : C.sand;
    ctx.fillRect((i / stripes) * w, 0, w / stripes + 1, h);
  }
  ctx.fillStyle = C.coral;
  ctx.fillRect(0, h * 0.86, w, h * 0.14);
  ctx.strokeStyle = 'rgba(35,69,90,0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i < stripes; i++) {
    ctx.beginPath();
    ctx.moveTo((i / stripes) * w, 0);
    ctx.lineTo((i / stripes) * w, h * 0.86);
    ctx.stroke();
  }
}

function drawShopSign(ctx: CanvasRenderingContext2D, w: number, h: number, word: string): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = C.seafoam;
  ctx.fillRect(0, h * 0.86, w, h * 0.14);
  ctx.strokeStyle = C.marigold;
  ctx.lineWidth = h * 0.035;
  roundRect(ctx, h * 0.08, h * 0.08, w - h * 0.16, h * 0.76, h * 0.08);
  ctx.stroke();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.44}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(word, h * 0.24, h * 0.46);
  ctx.fillStyle = C.marigold;
  ctx.beginPath();
  ctx.arc(w - h * 0.3, h * 0.47, h * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.coral;
  ctx.beginPath();
  ctx.arc(w - h * 0.3, h * 0.47, h * 0.07, 0, Math.PI * 2);
  ctx.fill();
}

function drawMenuBoard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.ink;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.sand;
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = C.sand;
  ctx.font = `700 ${h * 0.075}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.fillText('LOW TIDE WHEELS', w / 2, h * 0.16);
  ctx.fillStyle = C.seafoam;
  ctx.font = `700 ${h * 0.05}px ${MONO}`;
  const lines = ['WAX ............ 3', 'BEARINGS ....... 18', 'GRIP TAPE ...... 8', 'TIDE CHART ..... free', '', 'GRIPTAPE DECKS', 'SALT LINE TRUCKS'];
  lines.forEach((t, i) => ctx.fillText(t, w / 2, h * (0.26 + i * 0.085)));
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w * 0.15, h * 0.9);
  ctx.lineTo(w * 0.85, h * 0.9);
  ctx.stroke();
}

function drawBleacherMural(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.4;
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.08;
  waveStroke(ctx, 0, h * 0.6, w, h * 0.14, 4, 0.5);
  ctx.stroke();
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = h * 0.05;
  waveStroke(ctx, 0, h * 0.75, w, h * 0.1, 3, 2);
  ctx.stroke();
  ctx.restore();
  sunDisc(ctx, w * 0.85, h * 0.3, h * 0.14, C.marigold, 12);
  for (let i = 0; i < 4; i++) gull(ctx, w * (0.13 + i * 0.05), h * (0.2 + (i % 2) * 0.12), h * 0.03, C.creamLight);
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.42}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('TIDEWATER', w * 0.06, h * 0.4);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.14}px ${MONO}`;
  ctx.fillText('SKATE • SURF • SUNSET  /  EST. 07', w * 0.07, h * 0.8);
}

function drawFunboxTop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  // Big painted sun/wave badge on the platform.
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = 'rgba(239,124,79,0.9)';
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.24, h * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(143,208,200,0.95)';
  ctx.lineWidth = h * 0.03;
  waveStroke(ctx, w * 0.08, h * 0.83, w * 0.92, h * 0.045, 3.2, 0.2);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = 'rgba(35,69,90,0.94)';
  ctx.font = `700 ${h * 0.22}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GRIPTAPE', w / 2, h * 0.24);
  ctx.fillStyle = 'rgba(239,124,79,0.95)';
  ctx.font = `700 ${h * 0.1}px ${MONO}`;
  ctx.fillText('TIDEWATER  •  07', w / 2, h * 0.37);
  ctx.strokeStyle = 'rgba(143,208,200,0.95)';
  ctx.lineWidth = h * 0.055;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const y = h * (0.56 + i * 0.14);
    ctx.beginPath();
    ctx.moveTo(w * 0.16, y + h * 0.05);
    ctx.lineTo(w * 0.5, y - h * 0.05);
    ctx.lineTo(w * 0.84, y + h * 0.05);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(242,179,61,0.95)';
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.85, h * 0.045, 0, Math.PI * 2);
  ctx.fill();
}

function drawMinirampSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = C.seafoam;
  ctx.fillRect(0, h * 0.84, w, h * 0.16);
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = h * 0.09;
  waveStroke(ctx, 0, h * 0.7, w, h * 0.11, 4, 0.3);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.44}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('SEAFOAM MINI', w * 0.05, h * 0.32);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.16}px ${MONO}`;
  ctx.fillText('1.4 M  /  DROP IN  /  PUMP THE TIDE', w * 0.055, h * 0.66);
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = C.creamLight;
    ctx.lineWidth = h * 0.05;
    ctx.beginPath();
    ctx.moveTo(w * (0.86 + i * 0.035), h * 0.2);
    ctx.lineTo(w * (0.9 + i * 0.035), h * 0.5);
    ctx.stroke();
  }
}

function drawRollInDeck(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h * 0.44);
  ctx.strokeStyle = 'rgba(239,124,79,0.95)';
  ctx.lineWidth = h * 0.04;
  ctx.strokeRect(-w * 0.4, -h * 0.3, w * 0.8, h * 0.6);
  ctx.fillStyle = 'rgba(35,69,90,0.92)';
  ctx.font = `700 ${h * 0.14}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.fillText('DROP IN', 0, 0);
  ctx.strokeStyle = 'rgba(143,208,200,0.95)';
  ctx.lineWidth = h * 0.045;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const y = h * (0.18 + i * 0.08);
    ctx.beginPath();
    ctx.moveTo(w * 0.18, y + h * 0.05);
    ctx.lineTo(w * 0.26, y);
    ctx.lineTo(w * 0.34, y + h * 0.05);
    ctx.stroke();
  }
  ctx.font = `700 ${h * 0.065}px ${MONO}`;
  ctx.fillStyle = 'rgba(35,69,90,0.8)';
  ctx.fillText('TIDEWATER  /  TOWER 07', 0, h * 0.22);
  ctx.restore();
}

function drawRollInSlope(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  // Painted edge bands.
  ctx.fillStyle = 'rgba(143,208,200,0.75)';
  ctx.fillRect(0, 0, w * 0.045, h);
  ctx.fillRect(w * 0.955, 0, w * 0.045, h);
  // Big downhill arrow pointing north (up the canvas = down the slope).
  ctx.save();
  ctx.translate(w / 2, h * 0.44);
  ctx.strokeStyle = 'rgba(239,124,79,0.88)';
  ctx.lineWidth = w * 0.055;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const y = h * (0.08 - i * 0.11);
    ctx.beginPath();
    ctx.moveTo(-w * 0.24, y + h * 0.045);
    ctx.lineTo(0, y);
    ctx.lineTo(w * 0.24, y + h * 0.045);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(35,69,90,0.88)';
  ctx.font = `700 ${w * 0.13}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ROLL IN', 0, h * 0.1);
  ctx.fillStyle = 'rgba(242,179,61,0.9)';
  ctx.font = `700 ${w * 0.055}px ${MONO}`;
  ctx.fillText('TIDEWATER SKATEPARK', 0, h * 0.2);
  ctx.restore();
  // Scuffs.
  const rnd = seedRng(0x5051);
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = '#1d1a17';
  ctx.lineWidth = w * 0.02;
  for (let i = 0; i < 10; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * w * 0.3, y + (rnd() - 0.5) * h * 0.15);
    ctx.stroke();
  }
}

function drawRollInCheek(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.08;
  ctx.strokeRect(h * 0.06, h * 0.08, w - h * 0.12, h * 0.84);
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.42}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('ROLL IN', h * 0.24, h * 0.46);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.17}px ${MONO}`;
  ctx.fillText('TIDEWATER 07  •  DROP IN', h * 0.25, h * 0.75);
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = h * 0.06;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const x = w * (0.78 + i * 0.08);
    ctx.beginPath();
    ctx.moveTo(x - h * 0.12, h * 0.2);
    ctx.lineTo(x, h * 0.5);
    ctx.lineTo(x - h * 0.12, h * 0.8);
    ctx.stroke();
  }
}

function drawQPSideTag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.06;
  ctx.strokeRect(h * 0.05, h * 0.07, w - h * 0.1, h * 0.86);
  ctx.strokeStyle = C.coral;
  ctx.lineWidth = h * 0.07;
  ctx.lineCap = 'round';
  waveStroke(ctx, h * 0.16, h * 0.66, w * 0.7, h * 0.1, 2.2, 0.4);
  ctx.stroke();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.26}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('BIG WAVE', h * 0.16, h * 0.32);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.42}px ${DISPLAY}`;
  ctx.fillText('07', w * 0.73, h * 0.4);
  ctx.fillStyle = C.seafoam;
  ctx.font = `700 ${h * 0.13}px ${MONO}`;
  ctx.fillText('COPE  /  FLOW  /  SEND', h * 0.18, h * 0.82);
}

function drawPelicanTag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.marigold;
  ctx.lineWidth = h * 0.055;
  ctx.strokeRect(h * 0.05, h * 0.08, w - h * 0.1, h * 0.84);
  ctx.strokeStyle = C.seafoam;
  ctx.lineWidth = h * 0.08;
  ctx.lineCap = 'round';
  waveStroke(ctx, h * 0.15, h * 0.68, w * 0.85, h * 0.08, 2, 0.2);
  ctx.stroke();
  ctx.fillStyle = C.creamLight;
  ctx.font = `700 ${h * 0.3}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('PELICAN', h * 0.16, h * 0.3);
  ctx.fillStyle = C.marigold;
  ctx.font = `700 ${h * 0.13}px ${MONO}`;
  ctx.fillText('07  /  NORTH COVE', h * 0.17, h * 0.84);
  gull(ctx, w * 0.82, h * 0.22, h * 0.12, C.seafoam);
}

function drawBowlWallSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.marigold;
  ctx.lineWidth = h * 0.04;
  ctx.strokeRect(h * 0.04, h * 0.06, w - h * 0.08, h * 0.88);
  ctx.fillStyle = 'rgba(255,248,234,0.95)';
  ctx.font = `700 ${h * 0.55}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('TIDEWATER FLOW BOWL', w * 0.02, h * 0.42);
  ctx.fillStyle = 'rgba(242,179,61,0.95)';
  ctx.font = `700 ${h * 0.22}px ${MONO}`;
  ctx.fillText('07  •  SALT AIR  •  COPE & FLOW', w * 0.04, h * 0.82);
  ctx.fillStyle = 'rgba(143,208,200,0.9)';
  ctx.beginPath();
  ctx.arc(w * 0.93, h * 0.4, h * 0.22, 0, Math.PI * 2);
  ctx.fill();
}

function drawBowlNumber(ctx: CanvasRenderingContext2D, w: number, h: number, word: string): void {
  ctx.clearRect(0, 0, w, h);
  ctx.font = `700 ${h * 0.62}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = h * 0.035;
  ctx.strokeStyle = 'rgba(255,248,234,0.7)';
  ctx.strokeText(word, w / 2, h / 2);
  ctx.fillStyle = 'rgba(20,63,71,0.85)';
  ctx.fillText(word, w / 2, h / 2);
}

function drawBowlFloorLabel(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.font = `700 ${h * 0.5}px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,248,234,0.8)';
  ctx.fillText('NO GLASS  •  NO RUNNING  •  SHARE THE BOWL', w / 2, h / 2);
}

function drawLipSign(ctx: CanvasRenderingContext2D, w: number, h: number, height: number): void {
  ctx.clearRect(0, 0, w, h);
  // Lip band plaque.
  ctx.fillStyle = 'rgba(35,69,90,0.85)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,248,234,0.95)';
  ctx.font = `700 ${h * 0.55}px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('TIDEWATER', w * 0.02, h * 0.42);
  ctx.fillStyle = 'rgba(143,208,200,0.95)';
  ctx.font = `700 ${h * 0.36}px ${MONO}`;
  ctx.fillText(height >= 2.4 ? 'BIG WAVE  /  COPE  /  SEND IT' : 'FLOW BOWL  /  COPE  /  GRIND', w * 0.28, h * 0.56);
  const bars = 4;
  for (let i = 0; i < bars; i++) {
    ctx.fillStyle = [C.seafoam, C.coral, C.marigold, C.pink][i % 4];
    ctx.fillRect(w * (0.86 + i * 0.03), h * 0.2, h * 0.15, h * 0.6);
  }
}
