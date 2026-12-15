/**
 * GRIPTAPE: OPERATION KICKFLIP — environment, garage hub, floating fortress,
 * arena dressing and destructible propaganda scenery.
 *
 * Coordinate conventions
 * ----------------------
 * - World coordinates are metres, Y up. Garage colliders/visuals live around
 *   GARAGE_CENTER with the roll-up door facing north (-Z) at GARAGE_DOOR_Z.
 * - The fortress floats at FORTRESS_ARENA_CENTER; its deck top sits at
 *   FORTRESS_FLOOR_Y. Nothing below the deck is collidable.
 * - ArenaDefinition points (`playerSpawn`, `enemySpawns`, `collectibleSpawns`,
 *   `platforms[].offset`) are arena-local offsets: world = center + local
 *   (x/z) and floorY + local.y (see campaign.ts). `platforms[].offset` is the
 *   descriptor CENTRE and `size` is full extents.
 *
 * Node / headless safety: everything here uses plain Three.js primitives,
 * merged vertex-coloured BufferGeometries and shared registry materials. Canvas
 * sign textures are only generated when `document` exists; tests run without a
 * DOM and fall back to flat coloured materials.
 */
import * as THREE from 'three';
import type {
  ArenaDefinition,
  ColliderSpec,
  GarageStation,
  GarageStationId,
  PhysicsQuery,
  SurfaceKind,
  Vec3,
} from '../contracts';
import { materials, makeTextTexture } from '../rendering/Materials';
import {
  FORTRESS_ARENA_CENTER,
  FORTRESS_FLOOR_Y,
  FORTRESS_RADIUS,
  GARAGE_CENTER,
  GARAGE_DOOR_Z,
  GARAGE_HALF_EXTENTS,
  GARAGE_STATION_POSITIONS,
} from './constants';

// ---------------------------------------------------------------------------
// Public constants
// ---------------------------------------------------------------------------

/** Clear opening width of the garage roll-up door (centred on GARAGE_CENTER.x). */
export const GARAGE_DOOR_GAP = 3.8;
/** Clear opening height under the collidable door lintel. */
export const GARAGE_DOOR_HEIGHT = 3.6;
/** Wall/roof shell thickness outside GARAGE_HALF_EXTENTS. */
export const GARAGE_WALL_THICKNESS = 0.24;
/** Highest garage level the visual evolution handles (inputs are clamped). */
export const MAX_GARAGE_LEVEL = 4;
/** Ring-out cap for concurrent destructible entities. */
export const MAX_DESTRUCTIBLES = 16;
/** Fortress spawn pad sits this far south (+Z) of FORTRESS_ARENA_CENTER. */
export const FORTRESS_SPAWN_Z_OFFSET = 6;

export const DESTRUCTIBLE_KINDS = ['crate', 'barricade', 'speaker', 'billboard'] as const;

// ---------------------------------------------------------------------------
// Small math / validation helpers
// ---------------------------------------------------------------------------

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isFiniteVec3(v: Partial<Vec3> | null | undefined): v is Vec3 {
  return !!v && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.z);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash01(v: number): number {
  const s = Math.sin(v * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** FNV-1a 32-bit string hash (deterministic across runs). */
function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Seeded PRNG (same generator the rendering layer uses). */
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

function hashRandom(seed: number, index: number): number {
  const s = hash01(seed * 0.000001 + index * 17.13 + 3.71);
  return s - Math.floor(s);
}

// ---------------------------------------------------------------------------
// Palette (cartoon "Golden Hour Skate Zine" accents)
// ---------------------------------------------------------------------------

const COL = {
  ink: 0x22242a,
  charcoal: 0x34373d,
  slate: 0x4b525b,
  steel: 0x9aa3ab,
  steelLight: 0xc9d0d5,
  cream: 0xf2e6cf,
  paper: 0xf5ead6,
  teal: 0x238086,
  tealDark: 0x1a5e66,
  sea: 0x2f8f9a,
  seafoam: 0x8fd0c8,
  coral: 0xe5613f,
  red: 0xd23d32,
  marigold: 0xf2b33d,
  yellow: 0xf6c945,
  gold: 0xf0b63a,
  goldDark: 0xc48a22,
  goldLight: 0xffe08a,
  hotPink: 0xe3437a,
  purple: 0x6c3f9e,
  lime: 0xb9d44a,
  wood: 0xa06d3f,
  woodLight: 0xc08a55,
  woodDark: 0x5a3925,
  plywood: 0xd2a66b,
  cyanGlow: 0x4fe8f2,
  pinkGlow: 0xff5fa2,
  warmGlow: 0xffe2a8,
} as const;

// ---------------------------------------------------------------------------
// Vertex-colour geometry merging
// ---------------------------------------------------------------------------

interface ColorPart {
  geometry: THREE.BufferGeometry;
  color: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const _mergeC = new THREE.Color();
const _mergeM = new THREE.Matrix4();
const _mergeQ = new THREE.Quaternion();
const _mergeE = new THREE.Euler();
const _mergeP = new THREE.Vector3();
const _mergeS = new THREE.Vector3();

/**
 * Merge simple primitives into one vertex-coloured, non-indexed BufferGeometry.
 * Part geometries are disposed after merging. Positions, rotations (Euler XYZ)
 * and scales are baked into the merged vertices.
 */
function mergeColoredParts(parts: readonly ColorPart[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const part of parts) {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    _mergeP.set(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    _mergeE.set(part.rx ?? 0, part.ry ?? 0, part.rz ?? 0);
    _mergeQ.setFromEuler(_mergeE);
    _mergeS.set(part.sx ?? 1, part.sy ?? 1, part.sz ?? 1);
    _mergeM.compose(_mergeP, _mergeQ, _mergeS);
    g.applyMatrix4(_mergeM);
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    _mergeC.setHex(part.color);
    const r = _mergeC.r, gg = _mergeC.g, b = _mergeC.b;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (norm) {
        let nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-8) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 1; nz = 0; }
        normals.push(nx, ny, nz);
      } else {
        normals.push(0, 1, 0);
      }
      colors.push(r, gg, b);
    }
    g.dispose();
    part.geometry.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

// Primitive part factories (rotation args in rx, ry, rz order, radians).

function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0): ColorPart {
  return { geometry: new THREE.BoxGeometry(w, h, d), color, x, y, z, ry, rx, rz };
}

function cyl(rTop: number, rBot: number, h: number, color: number, x = 0, y = 0, z = 0, seg = 10, rx = 0, ry = 0, rz = 0): ColorPart {
  return { geometry: new THREE.CylinderGeometry(rTop, rBot, h, seg), color, x, y, z, rx, ry, rz };
}

function cone(r: number, h: number, color: number, x = 0, y = 0, z = 0, seg = 8, rx = 0, ry = 0, rz = 0): ColorPart {
  return { geometry: new THREE.ConeGeometry(r, h, seg), color, x, y, z, rx, ry, rz };
}

function sph(r: number, color: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seg = 10): ColorPart {
  const heightSeg = Math.max(5, Math.round(seg * 0.7));
  return { geometry: new THREE.SphereGeometry(r, seg, heightSeg), color, x, y, z, sx, sy, sz };
}

/** Flat horizontal ellipse disc (CylinderGeometry scaled in X/Z). */
function flatCyl(rx: number, rz: number, h: number, color: number, x: number, y: number, z: number, seg = 18, ry = 0): ColorPart {
  return { geometry: new THREE.CylinderGeometry(1, 1, h, seg), color, x, y, z, sx: rx, sy: 1, sz: rz, ry };
}

function ringPart(inner: number, outer: number, color: number, x: number, y: number, z: number, seg = 24): ColorPart {
  return { geometry: new THREE.RingGeometry(Math.max(0.0001, inner), outer, seg, 1), color, x, y, z, rx: -Math.PI / 2 };
}

/** Triangular wedge: base at local y=0, low edge at z=+d/2, high edge at z=-d/2 (height h). */
function makeWedgeGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const hw = w / 2, hd = d / 2;
  const A = [-hw, 0, hd], B = [hw, 0, hd], C = [hw, 0, -hd], D = [-hw, 0, -hd];
  const E = [-hw, h, -hd], F = [hw, h, -hd];
  const tris: number[][] = [
    // top slope (A, B, F, E)
    A, B, F, A, F, E,
    // high vertical face (D, E, F, C) outward -Z
    D, E, F, D, F, C,
    // bottom (A, D, C, B) outward -Y
    A, D, C, A, C, B,
    // left side (A, E, D) outward -X
    A, E, D,
    // right side (B, C, F) outward +X
    B, C, F,
  ];
  const positions = new Float32Array(tris.length * 3);
  tris.forEach((v, i) => { positions[i * 3] = v[0]; positions[i * 3 + 1] = v[1]; positions[i * 3 + 2] = v[2]; });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function wedgePart(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, ry = 0): ColorPart {
  return { geometry: makeWedgeGeometry(w, h, d), color, x, y, z, ry };
}

/** Extruded 5-point star in the XY plane, extruded +Z by `depth`, tip pointing +Y. */
function starGeometry(outer: number, inner: number, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1, steps: 1 });
}

/** Append a flat chevron (two arms meeting at a tip) pointing along (fx, fz). */
function chevronParts(
  parts: ColorPart[],
  cx: number, cy: number, cz: number,
  fx: number, fz: number,
  width: number, depth: number, bar: number, thick: number, color: number,
): void {
  const fl = Math.hypot(fx, fz) || 1;
  const ux = fx / fl, uz = fz / fl;
  const rx = -uz, rz = ux;
  const tipX = cx + ux * depth * 0.45;
  const tipZ = cz + uz * depth * 0.45;
  for (const side of [-1, 1]) {
    const tailX = cx - ux * depth * 0.35 + rx * side * width * 0.5;
    const tailZ = cz - uz * depth * 0.35 + rz * side * width * 0.5;
    const dx = tipX - tailX, dz = tipZ - tailZ;
    const len = Math.hypot(dx, dz) || 0.01;
    const ry = Math.atan2(-dz / len, dx / len);
    parts.push(box(len, thick, bar, color, (tailX + tipX) / 2, cy, (tailZ + tipZ) / 2, ry));
  }
}

// ---------------------------------------------------------------------------
// Sign / canvas material helper (DOM optional)
// ---------------------------------------------------------------------------

interface SignMaterialResult {
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  texture: THREE.Texture | null;
  hasTexture: boolean;
}

function makeSignMaterial(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w: number,
  h: number,
  fallbackColor: string,
  opts: { basic?: boolean; doubleSide?: boolean; repeating?: [number, number] } = {},
): SignMaterialResult {
  const side = opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  if (typeof document !== 'undefined') {
    try {
      const texture = makeTextTexture(draw, w, h, {
        srgb: true,
        ...(opts.repeating ? { repeat: opts.repeating } : {}),
      });
      if (opts.basic) {
        const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, side });
        return { material, texture, hasTexture: true };
      }
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        emissive: 0xffffff,
        emissiveMap: texture,
        emissiveIntensity: 0.24,
        roughness: 0.64,
        metalness: 0.02,
        side,
      });
      return { material, texture, hasTexture: true };
    } catch {
      /* fall through to flat fallback */
    }
  }
  if (opts.basic) {
    const material = new THREE.MeshBasicMaterial({ color: fallbackColor, toneMapped: false, side });
    return { material, texture: null, hasTexture: false };
  }
  const base = new THREE.Color(fallbackColor);
  const material = new THREE.MeshStandardMaterial({
    color: base,
    emissive: base.clone().multiplyScalar(0.22),
    emissiveIntensity: 1,
    roughness: 0.64,
    metalness: 0.04,
    side,
  });
  return { material, texture: null, hasTexture: false };
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, outer: number, inner: number, points: number, color: string, rotation = -Math.PI / 2,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rotation + (i * Math.PI) / points;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number, y: number,
  size: number,
  color: string,
  opts: { align?: CanvasTextAlign; weight?: string; stroke?: string; strokeWidth?: number; italic?: boolean } = {},
): void {
  ctx.save();
  ctx.font = `${opts.italic ? 'italic ' : ''}${opts.weight ?? '900'} ${size}px "Arial Black", Impact, sans-serif`;
  ctx.textAlign = opts.align ?? 'center';
  ctx.textBaseline = 'middle';
  if (opts.stroke) {
    ctx.lineWidth = opts.strokeWidth ?? 8;
    ctx.strokeStyle = opts.stroke;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Garage stations helpers
// ---------------------------------------------------------------------------

interface StationInfo {
  id: GarageStationId;
  label: string;
  description: string;
  radius: number;
  unlockedByDefault: boolean;
}

const STATION_INFO: readonly StationInfo[] = [
  {
    id: 'workbench',
    label: 'Workbench',
    description: 'Swap weapon components, tune loadouts and keep every barrel slightly over-engineered.',
    radius: 1.7,
    unlockedByDefault: true,
  },
  {
    id: 'deck-bench',
    label: 'Deck Bench',
    description: 'Grip, sticker and swap decks before dropping in.',
    radius: 1.7,
    unlockedByDefault: true,
  },
  {
    id: 'mission-map',
    label: 'Mission Map',
    description: 'Plan the next operation and launch missions across Marisol Bay.',
    radius: 1.8,
    unlockedByDefault: true,
  },
  {
    id: 'music-player',
    label: 'Boombox',
    description: 'Flip through tracks and keep the garage soundtrack loud.',
    radius: 1.6,
    unlockedByDefault: true,
  },
  {
    id: 'television',
    label: 'Static TV',
    description: 'Tune in for pirate broadcasts, stock panics and questionable news.',
    radius: 1.7,
    unlockedByDefault: true,
  },
  {
    id: 'mirror',
    label: 'Mirror',
    description: 'Check your fit and preview rider style before heading out.',
    radius: 1.5,
    unlockedByDefault: true,
  },
  {
    id: 'practice',
    label: 'Practice Rail',
    description: 'Warm up grinds and ollies on the rail outside the roll-up door.',
    radius: 2.2,
    unlockedByDefault: true,
  },
  {
    id: 'arcade',
    label: 'Arcade Cabinet',
    description: 'Blow off steam on the arcade cabinet and chase the high score.',
    radius: 1.7,
    unlockedByDefault: true,
  },
  {
    id: 'trophy-shelf',
    label: 'Trophy Shelf',
    description: 'Show off trophies and medals liberated from the Null Front.',
    radius: 1.6,
    unlockedByDefault: true,
  },
  {
    id: 'display-wall',
    label: 'Display Wall',
    description: 'Admire collected decks and absurdly powerful weapons behind glass.',
    radius: 1.7,
    unlockedByDefault: true,
  },
];

/** All ten garage stations with world positions copied from constants. */
export function getGarageStations(): GarageStation[] {
  return STATION_INFO.map((info) => ({
    id: info.id,
    label: info.label,
    description: info.description,
    radius: info.radius,
    position: { ...GARAGE_STATION_POSITIONS[info.id] },
    unlockedByDefault: info.unlockedByDefault,
  }));
}

/** True when `position` is inside the garage interior bounds (incl. roof volume). */
export function isInsideGarage(position: Vec3): boolean {
  if (!isFiniteVec3(position)) return false;
  const dx = position.x - GARAGE_CENTER.x;
  const dz = position.z - GARAGE_CENTER.z;
  const dy = position.y - GARAGE_CENTER.y;
  return (
    Math.abs(dx) <= GARAGE_HALF_EXTENTS.x + 0.05 &&
    dz >= -GARAGE_HALF_EXTENTS.z - 0.05 &&
    dz <= GARAGE_HALF_EXTENTS.z + 0.05 &&
    dy >= -0.25 &&
    dy <= GARAGE_HALF_EXTENTS.y * 2 + 0.25
  );
}

/** Paved apron in front of the roll-up door that contains the practice rail station. */
function isInPracticeApron(position: Vec3): boolean {
  if (!isFiniteVec3(position)) return false;
  const dx = position.x - GARAGE_CENTER.x;
  const dz = position.z - GARAGE_DOOR_Z;
  const dy = position.y - GARAGE_CENTER.y;
  return (
    Math.abs(dx) <= GARAGE_HALF_EXTENTS.x + 0.05 &&
    dz >= -5.0 &&
    dz <= 0.25 &&
    Math.abs(dy) <= 2.5
  );
}

/**
 * Nearest garage station within reach of the player.
 * - Horizontal distance must be within `station.radius + extraRadius`.
 * - Vertical difference must be at most 2.5 m.
 * - The player must be inside the garage (interior stations) or on the
 *   practice apron in front of the door (practice rail only).
 */
export function findNearbyGarageStation(
  playerPosition: Vec3,
  stations: readonly GarageStation[],
  extraRadius = 0,
): GarageStation | null {
  if (!isFiniteVec3(playerPosition) || !Array.isArray(stations)) return null;
  const extra = isFiniteNumber(extraRadius) ? Math.max(0, extraRadius) : 0;
  const inGarage = isInsideGarage(playerPosition);
  const inApron = !inGarage && isInPracticeApron(playerPosition);
  if (!inGarage && !inApron) return null;
  let best: GarageStation | null = null;
  let bestDist = Infinity;
  for (const station of stations) {
    if (!station || !isFiniteVec3(station.position)) continue;
    if (!inGarage && station.id !== 'practice') continue;
    if (Math.abs(playerPosition.y - station.position.y) > 2.5) continue;
    const dist = Math.hypot(playerPosition.x - station.position.x, playerPosition.z - station.position.z);
    const reach = Math.max(0, isFiniteNumber(station.radius) ? station.radius : 0) + extra;
    if (dist <= reach && dist < bestDist) {
      bestDist = dist;
      best = station;
    }
  }
  return best;
}

function stationLocal(id: GarageStationId): Vec3 {
  const p = GARAGE_STATION_POSITIONS[id];
  return { x: p.x - GARAGE_CENTER.x, y: p.y - GARAGE_CENTER.y, z: p.z - GARAGE_CENTER.z };
}

/** Shift station-local parts into garage-local coordinates. */
function toGarage(parts: readonly ColorPart[], id: GarageStationId): ColorPart[] {
  const o = stationLocal(id);
  return parts.map((p) => ({ ...p, x: (p.x ?? 0) + o.x, y: (p.y ?? 0) + o.y, z: (p.z ?? 0) + o.z }));
}

// ---------------------------------------------------------------------------
// Garage station part builders (station-local coords; front faces -Z)
// ---------------------------------------------------------------------------

function trophyParts(x: number, y: number, z: number, s: number, cup: number, accent: number, star = false): ColorPart[] {
  const p: ColorPart[] = [];
  p.push(box(0.2 * s, 0.07 * s, 0.2 * s, COL.ink, x, y + 0.035 * s, z));
  p.push(box(0.15 * s, 0.03 * s, 0.15 * s, accent, x, y + 0.085 * s, z));
  p.push(cyl(0.03 * s, 0.045 * s, 0.12 * s, cup, x, y + 0.16 * s, z, 8));
  p.push(cyl(0.1 * s, 0.05 * s, 0.17 * s, cup, x, y + 0.3 * s, z, 10));
  p.push(cyl(0.105 * s, 0.105 * s, 0.022 * s, accent, x, y + 0.385 * s, z, 10));
  p.push(box(0.028 * s, 0.11 * s, 0.04 * s, cup, x - 0.115 * s, y + 0.31 * s, z));
  p.push(box(0.028 * s, 0.11 * s, 0.04 * s, cup, x + 0.115 * s, y + 0.31 * s, z));
  if (star) p.push(box(0.06 * s, 0.06 * s, 0.06 * s, accent, x, y + 0.44 * s, z, 0, 0, Math.PI / 4));
  return p;
}

/** Hanging skateboard deck (vertical, mounted on a wall/rack). */
function wallDeckParts(x: number, y: number, z: number, deckColor: number, stripeColor: number): ColorPart[] {
  return [
    box(0.24, 0.62, 0.035, deckColor, x, y, z),
    cyl(0.12, 0.12, 0.035, deckColor, x, y + 0.31, z, 10, Math.PI / 2),
    cyl(0.12, 0.12, 0.035, deckColor, x, y - 0.31, z, 10, Math.PI / 2),
    box(0.09, 0.34, 0.014, stripeColor, x, y, z - 0.022),
    box(0.2, 0.035, 0.02, COL.steel, x, y + 0.17, z - 0.024),
    box(0.2, 0.035, 0.02, COL.steel, x, y - 0.17, z - 0.024),
  ];
}

type BlasterKind = 'pistol' | 'smg' | 'rifle' | 'launcher' | 'legendary';

/** Blocky, toy-like "freedom blaster" silhouettes for the display wall. */
function blasterParts(kind: BlasterKind, x: number, y: number, z: number, glowOut?: ColorPart[]): ColorPart[] {
  const p: ColorPart[] = [];
  const steel = COL.slate;
  switch (kind) {
    case 'pistol':
      p.push(box(0.3, 0.12, 0.06, COL.teal, x, y, z));
      p.push(box(0.16, 0.06, 0.06, steel, x + 0.2, y + 0.02, z));
      p.push(box(0.05, 0.09, 0.07, COL.coral, x + 0.3, y + 0.02, z));
      p.push(box(0.09, 0.2, 0.06, COL.woodDark, x - 0.08, y - 0.14, z, 0, 0, 0.22));
      p.push(box(0.1, 0.035, 0.04, COL.marigold, x + 0.02, y + 0.085, z));
      break;
    case 'smg':
      p.push(box(0.42, 0.13, 0.06, COL.coral, x, y, z));
      p.push(box(0.22, 0.05, 0.05, steel, x + 0.3, y + 0.02, z));
      p.push(box(0.2, 0.06, 0.05, steel, x - 0.28, y, z));
      p.push(box(0.07, 0.2, 0.05, COL.marigold, x + 0.04, y - 0.15, z));
      p.push(box(0.08, 0.16, 0.06, COL.woodDark, x - 0.12, y - 0.12, z, 0, 0, 0.2));
      p.push(box(0.14, 0.03, 0.065, COL.teal, x + 0.12, y + 0.07, z));
      break;
    case 'rifle':
      p.push(box(0.5, 0.13, 0.06, COL.coral, x, y, z));
      p.push(box(0.3, 0.05, 0.05, steel, x + 0.36, y + 0.02, z));
      p.push(box(0.24, 0.14, 0.06, COL.woodDark, x - 0.36, y - 0.03, z));
      p.push(box(0.08, 0.2, 0.05, COL.marigold, x + 0.02, y - 0.15, z));
      p.push(cyl(0.045, 0.045, 0.26, COL.ink, x + 0.05, y + 0.12, z, 8, 0, 0, Math.PI / 2));
      p.push(box(0.08, 0.16, 0.06, COL.woodDark, x - 0.14, y - 0.12, z, 0, 0, 0.2));
      p.push(box(0.46, 0.03, 0.065, COL.teal, x, y + 0.075, z));
      break;
    case 'launcher':
      p.push(cyl(0.11, 0.11, 0.8, steel, x, y, z, 12, 0, 0, Math.PI / 2));
      p.push(cyl(0.14, 0.14, 0.08, COL.marigold, x + 0.4, y, z, 12, 0, 0, Math.PI / 2));
      p.push(cyl(0.125, 0.125, 0.06, COL.coral, x - 0.4, y, z, 12, 0, 0, Math.PI / 2));
      p.push(cyl(0.15, 0.15, 0.14, COL.lime, x - 0.02, y - 0.14, z, 12));
      p.push(box(0.08, 0.18, 0.06, COL.ink, x - 0.2, y - 0.15, z));
      p.push(box(0.3, 0.05, 0.065, COL.teal, x + 0.02, y + 0.11, z));
      break;
    case 'legendary':
      // Compact gold blaster: spans x-0.34 .. x+0.36 (0.70 wide), y-0.2 .. y+0.13.
      p.push(box(0.38, 0.14, 0.06, COL.gold, x, y, z));
      p.push(box(0.22, 0.06, 0.055, COL.goldLight, x + 0.28, y + 0.02, z));
      p.push(box(0.14, 0.15, 0.06, COL.goldDark, x - 0.27, y - 0.02, z));
      p.push(box(0.07, 0.18, 0.05, COL.marigold, x + 0.02, y - 0.13, z));
      p.push(box(0.08, 0.16, 0.06, COL.woodDark, x - 0.13, y - 0.11, z, 0, 0, 0.2));
      p.push(box(0.14, 0.035, 0.065, COL.goldDark, x + 0.06, y + 0.085, z));
      if (glowOut) {
        glowOut.push(box(0.14, 0.045, 0.075, COL.cyanGlow, x + 0.13, y + 0.025, z - 0.006));
        glowOut.push(box(0.055, 0.09, 0.07, COL.cyanGlow, x - 0.03, y, z - 0.006));
      }
      break;
  }
  return p;
}

function buildWorkbenchParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  const topY = 0.94;
  const topW = 2.0, topD = 0.82;
  body.push(box(topW, 0.1, topD, COL.woodLight, 0, topY, 0));
  body.push(box(topW + 0.04, 0.05, 0.06, COL.woodDark, 0, topY - 0.07, -topD / 2));
  body.push(box(topW + 0.04, 0.05, 0.06, COL.woodDark, 0, topY - 0.07, topD / 2));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.push(box(0.1, 0.9, 0.1, COL.slate, sx * 0.9, 0.45, sz * 0.3));
  body.push(box(1.84, 0.05, 0.6, COL.wood, 0, 0.28, 0));
  // Crate + toolbox under the bench.
  body.push(box(0.55, 0.34, 0.45, COL.coral, -0.45, 0.17, 0.02));
  body.push(box(0.57, 0.05, 0.47, COL.ink, -0.45, 0.36, 0.02));
  body.push(box(0.5, 0.3, 0.42, COL.wood, 0.35, 0.15, 0.02));
  body.push(box(0.52, 0.05, 0.44, COL.woodDark, 0.35, 0.31, 0.02));
  // Pegboard + frame.
  body.push(box(2.0, 1.25, 0.06, COL.plywood, 0, 1.7, 0.39));
  body.push(box(2.08, 0.07, 0.09, COL.woodDark, 0, 2.345, 0.39));
  body.push(box(2.08, 0.07, 0.09, COL.woodDark, 0, 1.055, 0.39));
  body.push(box(0.07, 1.25, 0.09, COL.woodDark, -1.02, 1.7, 0.39));
  body.push(box(0.07, 1.25, 0.09, COL.woodDark, 1.02, 1.7, 0.39));
  // Peg dots.
  for (let ix = 0; ix < 6; ix++) for (let iy = 0; iy < 3; iy++) {
    body.push(box(0.025, 0.025, 0.02, COL.woodDark, -0.82 + ix * 0.33, 1.25 + iy * 0.42, 0.355));
  }
  // Hanging tools.
  body.push(box(0.07, 0.5, 0.04, COL.steel, -0.78, 1.72, 0.34));
  body.push(box(0.17, 0.12, 0.05, COL.steel, -0.78, 1.99, 0.34));
  body.push(box(0.06, 0.42, 0.04, COL.woodLight, -0.46, 1.68, 0.34));
  body.push(box(0.26, 0.11, 0.07, COL.steel, -0.46, 1.92, 0.34));
  const driverColors = [COL.coral, COL.teal, COL.marigold];
  driverColors.forEach((c, i) => {
    const dx = -0.18 + i * 0.14;
    body.push(box(0.06, 0.16, 0.05, c, dx, 1.78, 0.34));
    body.push(box(0.025, 0.28, 0.03, COL.steel, dx, 1.56, 0.34));
  });
  body.push(box(0.26, 0.06, 0.05, COL.marigold, 0.52, 1.95, 0.34));
  body.push(box(0.07, 0.34, 0.05, COL.marigold, 0.52, 1.76, 0.34));
  body.push(cyl(0.16, 0.16, 0.03, COL.steel, 0.9, 1.74, 0.35, 12, Math.PI / 2));
  body.push(cyl(0.05, 0.05, 0.05, COL.marigold, 0.9, 1.74, 0.335, 8, Math.PI / 2));
  // Overhead shelf with jars.
  body.push(box(2.0, 0.06, 0.3, COL.wood, 0, 2.44, 0.27));
  body.push(box(0.06, 0.18, 0.24, COL.woodDark, -0.8, 2.36, 0.3));
  body.push(box(0.06, 0.18, 0.24, COL.woodDark, 0.8, 2.36, 0.3));
  body.push(box(0.16, 0.22, 0.16, COL.teal, -0.66, 2.58, 0.27));
  body.push(box(0.18, 0.03, 0.18, COL.ink, -0.66, 2.705, 0.27));
  body.push(cyl(0.07, 0.07, 0.2, COL.marigold, -0.42, 2.57, 0.27, 8));
  body.push(box(0.22, 0.16, 0.18, COL.coral, 0.72, 2.55, 0.27));
  body.push(box(0.16, 0.24, 0.16, COL.seafoam, 0.45, 2.59, 0.27));
  // Monitors on stands.
  body.push(box(0.28, 0.04, 0.2, COL.charcoal, -0.36, 1.01, 0.2));
  body.push(box(0.08, 0.22, 0.08, COL.charcoal, -0.36, 1.09, 0.24));
  body.push(box(0.6, 0.4, 0.06, COL.ink, -0.36, 1.34, 0.2));
  glow.push(box(0.5, 0.31, 0.02, 0x57d8e6, -0.36, 1.345, 0.165));
  glow.push(box(0.3, 0.035, 0.02, 0xf5ead6, -0.36, 1.45, 0.152));
  glow.push(box(0.22, 0.03, 0.02, 0xf2b33d, -0.4, 1.38, 0.152));
  glow.push(box(0.34, 0.03, 0.02, 0xf5ead6, -0.36, 1.31, 0.152));
  body.push(box(0.28, 0.04, 0.2, COL.charcoal, 0.34, 1.01, 0.2));
  body.push(box(0.08, 0.2, 0.08, COL.charcoal, 0.34, 1.08, 0.24));
  body.push(box(0.46, 0.34, 0.06, COL.ink, 0.34, 1.3, 0.2));
  glow.push(box(0.37, 0.26, 0.02, 0xffb45e, 0.34, 1.305, 0.165));
  glow.push(box(0.22, 0.03, 0.02, COL.ink, 0.34, 1.36, 0.152));
  // Toolbox on the table.
  body.push(box(0.5, 0.3, 0.34, COL.coral, 0.72, 1.14, -0.14));
  body.push(box(0.52, 0.06, 0.36, COL.ink, 0.72, 1.32, -0.14));
  body.push(box(0.24, 0.05, 0.05, COL.steel, 0.72, 1.375, -0.14));
  body.push(box(0.06, 0.08, 0.02, COL.marigold, 0.72, 1.25, -0.315));
  // Vise + loose parts.
  body.push(box(0.16, 0.14, 0.2, COL.slate, -0.76, 1.04, -0.22));
  body.push(box(0.22, 0.06, 0.1, COL.steel, -0.76, 1.125, -0.26));
  body.push(cyl(0.02, 0.02, 0.3, COL.steel, -0.76, 1.08, -0.34, 6, 0, 0, Math.PI / 2));
  body.push(cyl(0.06, 0.06, 0.04, COL.ink, 0.1, 1.01, -0.25, 8));
  body.push(box(0.12, 0.03, 0.08, COL.steel, 0.3, 1.005, -0.28, 0.4));
  body.push(box(0.14, 0.06, 0.1, COL.marigold, -0.06, 1.02, -0.3));
  // Stool.
  body.push(cyl(0.19, 0.19, 0.07, COL.coral, 0.55, 0.52, -0.74, 12));
  body.push(cyl(0.03, 0.03, 0.48, COL.slate, 0.55, 0.25, -0.74, 6));
  body.push(cyl(0.16, 0.16, 0.04, COL.slate, 0.55, 0.02, -0.74, 10));
  // Glow: under-shelf strip + power LED.
  glow.push(box(1.9, 0.04, 0.04, 0xffe0a8, 0, 2.39, 0.13));
  glow.push(box(0.03, 0.03, 0.02, 0x66ff88, 0.6, 1.13, 0.165));
  return { body, glow };
}

function buildDeckBenchParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  const topY = 0.94;
  body.push(box(2.0, 0.1, 0.82, COL.wood, 0, topY, 0));
  body.push(box(2.04, 0.05, 0.06, COL.woodDark, 0, topY - 0.07, -0.41));
  body.push(box(2.04, 0.05, 0.06, COL.woodDark, 0, topY - 0.07, 0.41));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.push(box(0.1, 0.9, 0.1, COL.slate, sx * 0.9, 0.45, sz * 0.3));
  body.push(box(1.84, 0.05, 0.6, COL.woodLight, 0, 0.28, 0));
  body.push(box(0.6, 0.2, 0.4, COL.ink, 0.2, 0.2, 0));
  body.push(box(0.5, 0.14, 0.36, COL.seafoam, 0.2, 0.37, 0));
  // Deck rack behind the bench.
  for (const sx of [-1, 1]) body.push(box(0.08, 2.3, 0.08, COL.slate, sx * 0.95, 1.15, 0.45));
  body.push(box(2.0, 0.08, 0.08, COL.slate, 0, 2.26, 0.45));
  body.push(box(1.9, 0.05, 0.05, COL.steel, 0, 1.36, 0.43));
  body.push(box(1.9, 0.04, 0.04, COL.steel, 0, 2.06, 0.43));
  const decks: Array<[number, number, number]> = [
    [-0.66, COL.hotPink, COL.yellow],
    [-0.22, COL.teal, COL.cream],
    [0.22, COL.marigold, COL.ink],
    [0.66, COL.purple, COL.lime],
  ];
  for (const [dx, dc, sc] of decks) {
    body.push(box(0.24, 0.62, 0.035, dc, dx, 1.72, 0.33));
    body.push(cyl(0.12, 0.12, 0.035, dc, dx, 2.03, 0.33, 10, Math.PI / 2));
    body.push(cyl(0.12, 0.12, 0.035, dc, dx, 1.41, 0.33, 10, Math.PI / 2));
    body.push(box(0.09, 0.34, 0.014, sc, dx, 1.72, 0.308));
    body.push(box(0.2, 0.035, 0.02, COL.steel, dx, 1.87, 0.306));
    body.push(box(0.2, 0.035, 0.02, COL.steel, dx, 1.57, 0.306));
  }
  // Board being assembled on the bench.
  body.push(box(0.26, 0.035, 0.8, COL.woodLight, -0.5, 1.08, -0.02));
  body.push(box(0.22, 0.05, 0.08, COL.steel, -0.5, 1.055, -0.26));
  body.push(box(0.22, 0.05, 0.08, COL.steel, -0.5, 1.055, 0.22));
  for (const sz of [-0.26, 0.22]) for (const sx of [-0.145, 0.145]) {
    body.push(cyl(0.06, 0.06, 0.05, COL.cream, -0.5 + sx, 1.04, sz, 8, 0, 0, Math.PI / 2));
  }
  body.push(box(0.2, 0.012, 0.56, COL.coral, -0.5, 1.1, -0.02));
  // Grip tape roll + deck stack.
  body.push(cyl(0.1, 0.1, 0.46, COL.ink, 0.02, 1.09, 0.2, 12, 0, 0, Math.PI / 2));
  body.push(cyl(0.03, 0.03, 0.48, COL.cream, 0.02, 1.09, 0.2, 8, 0, 0, Math.PI / 2));
  body.push(box(0.25, 0.028, 0.78, COL.coral, 0.5, 1.005, 0.08, 0.08));
  body.push(box(0.25, 0.028, 0.78, COL.seafoam, 0.52, 1.035, 0.08, -0.05));
  body.push(box(0.25, 0.028, 0.78, COL.marigold, 0.5, 1.065, 0.08, 0.12));
  // Spray-can crate on the floor.
  body.push(box(0.42, 0.36, 0.42, COL.woodDark, 0.88, 0.18, -0.62));
  body.push(box(0.44, 0.05, 0.44, COL.wood, 0.88, 0.37, -0.62));
  const spray: Array<[number, number, number]> = [[0.8, -0.66, COL.hotPink], [0.93, -0.6, COL.teal], [0.86, -0.52, COL.marigold]];
  for (const [sx, sz, c] of spray) {
    body.push(cyl(0.045, 0.045, 0.22, c, sx, 0.5, sz, 8));
    body.push(cyl(0.02, 0.02, 0.04, COL.cream, sx, 0.63, sz, 6));
  }
  // Stool.
  body.push(cyl(0.19, 0.19, 0.07, COL.teal, 0.3, 0.52, -0.82, 12));
  body.push(cyl(0.03, 0.03, 0.48, COL.slate, 0.3, 0.25, -0.82, 6));
  body.push(cyl(0.16, 0.16, 0.04, COL.slate, 0.3, 0.02, -0.82, 10));
  glow.push(box(1.7, 0.03, 0.03, 0x7fe6ef, 0, 1.08, 0.47));
  return { body, glow };
}

function buildMissionMapParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Table.
  body.push(box(1.9, 0.08, 1.08, COL.woodDark, 0, 0.92, 0));
  body.push(box(1.98, 0.05, 0.08, COL.wood, 0, 0.9, -0.52));
  body.push(box(1.98, 0.05, 0.08, COL.wood, 0, 0.9, 0.52));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.push(box(0.1, 0.9, 0.1, COL.wood, sx * 0.82, 0.45, sz * 0.42));
  body.push(box(1.5, 0.06, 0.07, COL.wood, 0, 0.18, 0));
  // Map sheet + sea + islands + grid.
  body.push(box(1.76, 0.025, 0.94, 0xece0c6, 0, 0.9725, 0));
  body.push(flatCyl(0.56, 0.34, 0.02, 0x2f7f8f, -0.28, 0.995, 0.05, 20));
  body.push(flatCyl(0.3, 0.24, 0.02, 0x3a95a0, 0.46, 0.995, -0.2, 16));
  body.push(flatCyl(0.2, 0.14, 0.03, COL.marigold, -0.2, 1.005, 0.1, 14));
  body.push(flatCyl(0.14, 0.1, 0.03, COL.coral, -0.56, 1.005, 0.24, 12));
  body.push(flatCyl(0.16, 0.12, 0.03, COL.lime, 0.42, 1.005, -0.22, 12));
  for (const gx of [-0.6, -0.2, 0.2, 0.6]) body.push(box(0.014, 0.012, 0.86, 0xf2e8d2, gx, 1.0, 0));
  for (const gz of [-0.2, 0.25]) body.push(box(1.7, 0.012, 0.014, 0xf2e8d2, 0, 1.0, gz));
  // Route dashes + pins.
  const route: Array<[number, number]> = [[-0.56, 0.24], [-0.4, 0.14], [-0.3, 0.06], [-0.2, 0.1], [0.02, -0.05], [0.22, -0.14], [0.42, -0.22]];
  route.forEach(([rx, rz], i) => body.push(box(0.07, 0.025, 0.05, i % 2 === 0 ? COL.ink : COL.marigold, rx, 1.015, rz, i * 0.7)));
  const pins: Array<[number, number, number]> = [[-0.2, 0.1, COL.coral], [0.42, -0.22, COL.coral], [-0.56, 0.24, COL.marigold]];
  for (const [px, pz, c] of pins) {
    body.push(cyl(0.016, 0.016, 0.15, COL.steel, px, 1.075, pz, 6));
    body.push(box(0.1, 0.1, 0.03, c, px, 1.16, pz, 0.6));
  }
  // Rolled blueprints + radio + mug.
  body.push(cyl(0.04, 0.04, 0.62, 0xf2e8d2, 0.32, 1.03, -0.33, 8, 0, 0, Math.PI / 2));
  body.push(cyl(0.045, 0.045, 0.05, COL.ink, 0.1, 1.03, -0.33, 8, 0, 0, Math.PI / 2));
  body.push(cyl(0.035, 0.035, 0.56, COL.seafoam, 0.36, 1.075, -0.27, 8, 0, 0, Math.PI / 2));
  body.push(box(0.2, 0.09, 0.14, COL.ink, -0.76, 1.02, 0.3));
  body.push(cyl(0.01, 0.01, 0.3, COL.steel, -0.84, 1.2, 0.31, 5));
  body.push(box(0.08, 0.04, 0.02, COL.marigold, -0.76, 1.03, 0.225));
  body.push(cyl(0.055, 0.048, 0.1, COL.cream, 0.74, 1.03, 0.32, 10));
  // Hanging lamp.
  body.push(cyl(0.014, 0.014, 2.0, COL.ink, 0, 4.15, 0.05, 5));
  body.push(cyl(0.12, 0.4, 0.28, COL.coral, 0, 3.05, 0.05, 14));
  glow.push(sph(0.11, 0xffe6ad, 0, 2.9, 0.05, 1, 1, 1, 10));
  // Stools.
  for (const [sx, sz, c] of [[-0.6, -0.85, COL.teal], [0.62, -0.82, COL.coral]] as Array<[number, number, number]>) {
    body.push(cyl(0.19, 0.19, 0.07, c, sx, 0.52, sz, 12));
    body.push(cyl(0.03, 0.03, 0.48, COL.slate, sx, 0.25, sz, 6));
    body.push(cyl(0.16, 0.16, 0.04, COL.slate, sx, 0.02, sz, 10));
  }
  return { body, glow };
}

function buildMusicPlayerParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Rolling cart.
  body.push(box(0.56, 0.6, 0.9, COL.woodDark, 0.06, 0.36, 0));
  body.push(box(0.64, 0.06, 0.98, COL.wood, 0.06, 0.69, 0));
  for (const dz of [-0.36, 0, 0.36]) body.push(box(0.02, 0.09, 0.6, COL.wood, 0.345, 0.36, dz * 0.9));
  for (const cx of [-0.12, 0.24]) for (const cz of [-0.36, 0.36]) body.push(cyl(0.05, 0.05, 0.05, COL.ink, 0.06 + cx, 0.05, cz, 8, 0, 0, Math.PI / 2));
  // Boombox facing +X (toward the garage centre).
  body.push(box(0.26, 0.4, 0.78, COL.ink, 0.06, 0.96, 0));
  body.push(box(0.03, 0.34, 0.7, COL.charcoal, 0.2, 0.96, 0));
  for (const sz of [-0.23, 0.23]) {
    body.push(cyl(0.125, 0.125, 0.05, COL.slate, 0.235, 0.96, sz, 14, 0, 0, Math.PI / 2));
    body.push(cyl(0.09, 0.09, 0.055, COL.coral, 0.24, 0.96, sz, 12, 0, 0, Math.PI / 2));
    body.push(cyl(0.05, 0.05, 0.06, COL.steel, 0.247, 0.96, sz, 10, 0, 0, Math.PI / 2));
  }
  body.push(box(0.025, 0.14, 0.18, COL.slate, 0.22, 1.0, 0));
  body.push(box(0.015, 0.07, 0.1, 0xf2e8d2, 0.234, 1.0, 0));
  const btns: Array<[number, number]> = [[-0.08, COL.marigold], [0.0, COL.coral], [0.08, COL.cream], [0.15, COL.teal]];
  for (const [bz, c] of btns) body.push(box(0.02, 0.045, 0.04, c, 0.222, 0.88, bz));
  // Handle + antenna.
  body.push(box(0.06, 0.05, 0.5, COL.steel, 0.06, 1.26, 0));
  body.push(box(0.05, 0.12, 0.05, COL.steel, 0.06, 1.19, -0.24));
  body.push(box(0.05, 0.12, 0.05, COL.steel, 0.06, 1.19, 0.24));
  body.push(box(0.07, 0.06, 0.07, COL.slate, 0.0, 1.19, 0.3));
  body.push(cyl(0.01, 0.012, 0.62, COL.steel, -0.04, 1.5, 0.36, 5, 0, 0, -0.4));
  // Vinyl crate beside the cart.
  body.push(box(0.42, 0.36, 0.42, COL.marigold, 0.85, 0.18, 0.48));
  body.push(box(0.44, 0.05, 0.44, COL.coral, 0.85, 0.37, 0.48));
  const sleeves = [COL.hotPink, COL.teal, COL.cream, COL.purple, COL.coral];
  sleeves.forEach((c, i) => {
    body.push(box(0.035, 0.36, 0.34, c, 0.68 + i * 0.075, 0.42, 0.48, (i % 2 === 0 ? 1 : -1) * 0.1));
  });
  // On Air sign frame on the wall (wall is station-local x = -1.4).
  body.push(box(0.03, 0.32, 1.03, COL.ink, -1.375, 1.75, 0.0));
  glow.push(box(0.05, 0.24, 0.95, 0xff4d6d, -1.345, 1.75, 0.0));
  for (const dz of [-0.3, -0.12, 0.06, 0.24]) glow.push(box(0.02, 0.045, 0.11, 0xfff1d6, -1.315, 1.75, dz));
  glow.push(box(0.02, 0.03, 0.03, 0x66ff88, 0.25, 1.1, -0.23));
  glow.push(box(0.02, 0.03, 0.03, 0x66ff88, 0.25, 1.1, -0.18));
  return { body, glow };
}

function buildTelevisionParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Rug rings.
  body.push(flatCyl(1.15, 0.95, 0.02, 0x5c3a8a, 0.12, 0.01, -0.15, 22));
  body.push(flatCyl(0.88, 0.72, 0.024, COL.marigold, 0.12, 0.012, -0.15, 22));
  body.push(flatCyl(0.68, 0.55, 0.028, 0x6c3f9e, 0.12, 0.014, -0.15, 22));
  // Crate stand.
  body.push(box(0.72, 0.55, 1.12, COL.woodDark, 0.98, 0.275, 0.05));
  body.push(box(0.8, 0.05, 1.2, COL.wood, 0.98, 0.575, 0.05));
  body.push(box(0.02, 0.4, 0.9, COL.wood, 0.615, 0.28, 0.05));
  body.push(box(0.02, 0.08, 0.8, COL.woodLight, 0.61, 0.12, 0.05));
  // CRT TV body (front faces -X toward the room).
  body.push(box(0.6, 0.7, 0.92, 0xc9c0b2, 0.96, 0.97, 0.05));
  for (const sz of [-0.32, 0.42]) body.push(box(0.16, 0.05, 0.12, COL.ink, 0.9, 0.6, sz));
  body.push(box(0.06, 0.62, 0.86, 0x4a4640, 0.63, 0.97, 0.05));
  body.push(box(0.08, 0.46, 0.6, 0x9c9385, 1.31, 0.97, 0.05));
  body.push(box(0.3, 0.02, 0.5, COL.ink, 0.97, 1.325, 0.05));
  // Control knobs + grille.
  body.push(cyl(0.04, 0.04, 0.04, COL.slate, 0.61, 1.08, 0.39, 10, 0, 0, Math.PI / 2));
  body.push(cyl(0.04, 0.04, 0.04, COL.slate, 0.61, 0.93, 0.39, 10, 0, 0, Math.PI / 2));
  for (let i = 0; i < 4; i++) body.push(box(0.02, 0.025, 0.14, COL.charcoal, 0.6, 0.7 + i * 0.045, 0.38));
  // Bunny-ear antenna.
  body.push(box(0.14, 0.05, 0.24, COL.ink, 0.98, 1.35, 0.05));
  body.push(box(0.022, 0.62, 0.022, COL.steel, 0.98, 1.66, -0.1, 0, -0.5, 0));
  body.push(box(0.022, 0.62, 0.022, COL.steel, 0.98, 1.66, 0.2, 0, 0.5, 0));
  body.push(sph(0.035, COL.marigold, 0.98, 1.94, -0.25, 1, 1, 1, 8));
  body.push(sph(0.035, COL.marigold, 0.98, 1.94, 0.35, 1, 1, 1, 8));
  // VHS stack + remote.
  const vhs: Array<[number, number, number]> = [[0.618, 0, COL.ink], [0.653, 0.004, COL.coral], [0.688, -0.004, COL.teal]];
  vhs.forEach(([vy, ry, c]) => body.push(box(0.34, 0.035, 0.12, c, 0.98, vy, -0.49, ry)));
  body.push(box(0.06, 0.03, 0.2, COL.ink, 0.35, 0.03, -0.5, 0.4));
  // Bean bag + popcorn.
  body.push(sph(0.5, COL.teal, 0.0, 0.23, -0.95, 1.05, 0.62, 1.05, 12));
  body.push(box(0.16, 0.03, 0.16, COL.coral, 0.0, 0.53, -0.95));
  body.push(cyl(0.12, 0.085, 0.13, COL.cream, 0.78, 0.065, -0.86, 10));
  body.push(sph(0.05, 0xf7e6b0, 0.74, 0.14, -0.88, 1, 0.8, 1, 7));
  body.push(sph(0.045, COL.marigold, 0.82, 0.145, -0.84, 1, 0.8, 1, 7));
  body.push(sph(0.04, 0xf7e6b0, 0.79, 0.16, -0.91, 1, 0.8, 1, 7));
  glow.push(box(0.02, 0.03, 0.03, 0x66ff88, 0.6, 0.76, 0.29));
  return { body, glow };
}

function buildMirrorParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  const gold = 0xd8a23c;
  // Base + feet (against the back wall, facing -Z).
  body.push(box(1.3, 0.14, 0.5, COL.woodDark, 0, 0.07, 0.66));
  for (const sx of [-1, 1]) body.push(box(0.16, 0.08, 0.56, COL.woodDark, sx * 0.55, 0.04, 0.66));
  // Frame.
  for (const sx of [-1, 1]) body.push(box(0.14, 1.95, 0.1, gold, sx * 0.55, 1.2, 0.74));
  body.push(box(1.24, 0.12, 0.1, gold, 0, 2.2, 0.74));
  body.push(box(0.8, 0.14, 0.14, gold, 0, 2.34, 0.74));
  body.push(box(1.24, 0.12, 0.12, gold, 0, 0.25, 0.74));
  body.push(box(0.22, 0.16, 0.12, COL.woodLight, -0.56, 0.15, 0.74));
  body.push(box(0.22, 0.16, 0.12, COL.woodLight, 0.56, 0.15, 0.74));
  // Back panel (glass is a separate glossy mesh).
  body.push(box(1.02, 2.05, 0.06, COL.woodDark, 0, 1.2, 0.805));
  // Vanity bulbs around the frame (glow).
  const bulbCol = 0xfff0c4;
  for (const bx of [-0.42, -0.21, 0, 0.21, 0.42]) glow.push(box(0.1, 0.1, 0.05, bulbCol, bx, 2.2, 0.675));
  for (const bx of [-0.55, 0.55]) {
    for (const by of [0.5, 0.95, 1.4, 1.85]) glow.push(box(0.1, 0.1, 0.05, bulbCol, bx, by, 0.675));
  }
  // Small shelf with brushes/towels on the side.
  body.push(box(0.34, 0.05, 0.26, COL.wood, 0.82, 0.95, 0.66));
  body.push(box(0.05, 0.2, 0.2, COL.woodDark, 0.97, 0.86, 0.66));
  body.push(cyl(0.05, 0.045, 0.14, COL.hotPink, 0.76, 1.045, 0.66, 8));
  body.push(cyl(0.045, 0.04, 0.12, COL.seafoam, 0.86, 1.035, 0.64, 8));
  return { body, glow };
}

function coneDecoration(x: number, z: number): ColorPart[] {
  return [
    box(0.34, 0.04, 0.34, COL.ink, x, 0.02, z),
    cone(0.17, 0.44, COL.coral, x, 0.27, z, 10),
    cyl(0.105, 0.135, 0.09, COL.cream, x, 0.3, z, 10),
  ];
}

function buildPracticeParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Painted target pad on the promenade.
  body.push(flatCyl(1.7, 1.7, 0.02, 0x2f8f9a, 0, 0.011, 0, 26));
  body.push(flatCyl(1.5, 1.5, 0.024, 0xe7dcc6, 0, 0.012, 0, 26));
  body.push(flatCyl(1.32, 1.32, 0.028, 0x2f8f9a, 0, 0.013, 0, 26));
  body.push(flatCyl(1.04, 1.04, 0.03, 0xe7dcc6, 0, 0.014, 0, 26));
  // Painted arrows on the pad pointing at the rail.
  for (const dz of [0.45, 0.05]) {
    chevronParts(body, -0.22, 0.036, dz + 0.18, 0, -1, 0.55, 0.34, 0.11, 0.012, COL.teal);
    chevronParts(body, 0.22, 0.036, dz + 0.18, 0, -1, 0.55, 0.34, 0.11, 0.012, COL.teal);
  }
  // Low flat practice rail (along X, 4.4 m).
  body.push(cyl(0.035, 0.035, 4.4, COL.steelLight, 0, 0.42, -0.05, 10, 0, 0, Math.PI / 2));
  body.push(cyl(0.052, 0.052, 0.18, COL.marigold, -2.24, 0.42, -0.05, 10, 0, 0, Math.PI / 2));
  body.push(cyl(0.052, 0.052, 0.18, COL.marigold, 2.24, 0.42, -0.05, 10, 0, 0, Math.PI / 2));
  for (const px of [-1.7, -0.6, 0.6, 1.7]) {
    body.push(cyl(0.028, 0.03, 0.42, COL.slate, px, 0.21, -0.05, 8));
    body.push(box(0.24, 0.035, 0.2, COL.slate, px, 0.018, -0.05));
  }
  body.push(...coneDecoration(-2.65, 0.55));
  body.push(...coneDecoration(2.65, 0.55));
  glow.push(box(2.6, 0.025, 0.025, COL.cyanGlow, 0, 0.365, -0.05));
  return { body, glow };
}

function buildArcadeParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  const cx = 0.05;
  // Cabinet body.
  body.push(box(0.92, 1.95, 0.72, 0x332457, cx, 0.975, 0.42));
  body.push(box(0.96, 0.12, 0.76, COL.ink, cx, 0.06, 0.42));
  body.push(box(0.98, 0.08, 0.78, COL.ink, cx, 1.975, 0.42));
  body.push(box(0.9, 0.04, 0.02, COL.marigold, cx, 1.7, 0.045));
  // Side panels + diagonal stripes.
  for (const side of [-1, 1]) {
    const px = cx + side * 0.47;
    body.push(box(0.025, 1.45, 0.62, COL.hotPink, px, 1.02, 0.42));
    body.push(box(0.03, 0.15, 0.86, COL.marigold, px + side * 0.004, 1.38, 0.42, 0, 0.55));
    body.push(box(0.03, 0.11, 0.86, 0x5fe8e8, px + side * 0.004, 1.05, 0.42, 0, 0.55));
    body.push(box(0.03, 0.15, 0.86, COL.ink, px + side * 0.004, 0.66, 0.42, 0, 0.55));
  }
  // Coin door.
  body.push(box(0.26, 0.3, 0.04, COL.slate, cx, 0.56, 0.045));
  body.push(box(0.05, 0.1, 0.02, COL.marigold, cx - 0.06, 0.59, 0.02));
  body.push(box(0.05, 0.1, 0.02, COL.marigold, cx + 0.06, 0.59, 0.02));
  // Control deck + controls.
  body.push(box(0.94, 0.1, 0.5, COL.ink, cx, 1.04, -0.03, 0, -0.3));
  body.push(box(0.94, 0.12, 0.05, COL.hotPink, cx, 0.99, -0.25));
  body.push(cyl(0.04, 0.04, 0.03, COL.slate, -0.2, 1.1, -0.05, 8));
  body.push(cyl(0.018, 0.018, 0.16, COL.steel, -0.2, 1.18, -0.06, 6));
  body.push(sph(0.055, COL.coral, -0.2, 1.28, -0.07, 1, 1, 1, 10));
  const buttonCols = [COL.marigold, COL.hotPink, 0x5fe8e8, COL.lime];
  const buttonPos: Array<[number, number]> = [[0.03, -0.02], [0.15, -0.02], [0.27, -0.02], [0.1, -0.15]];
  buttonCols.forEach((c, i) => body.push(cyl(0.04, 0.04, 0.035, c, buttonPos[i][0], 1.115, buttonPos[i][1], 10)));
  // Screen bezel, marquee panel, top trim.
  body.push(box(0.86, 0.58, 0.08, COL.ink, cx, 1.5, 0.04));
  glow.push(box(0.68, 0.4, 0.02, 0x53d7ff, cx, 1.5, -0.008));
  glow.push(box(0.14, 0.05, 0.012, COL.marigold, cx - 0.14, 1.56, -0.022));
  glow.push(box(0.1, 0.07, 0.012, COL.hotPink, cx - 0.02, 1.48, -0.022));
  glow.push(box(0.12, 0.04, 0.012, COL.lime, cx + 0.16, 1.53, -0.022));
  glow.push(box(0.06, 0.06, 0.012, 0xffffff, cx + 0.16, 1.44, -0.022));
  body.push(box(0.86, 0.2, 0.05, 0xf2e6cf, cx, 1.8, 0.035));
  body.push(box(0.16, 0.12, 0.02, COL.coral, cx - 0.26, 1.8, 0.0));
  body.push(box(0.16, 0.12, 0.02, COL.marigold, cx + 0.26, 1.8, 0.0));
  // Tiny pixel star on the marquee.
  body.push(box(0.07, 0.07, 0.02, COL.hotPink, cx, 1.8, 0.0, 0, 0, Math.PI / 4));
  // Stool.
  body.push(cyl(0.2, 0.2, 0.07, COL.coral, cx, 0.54, -1.0, 12));
  body.push(cyl(0.03, 0.03, 0.5, COL.slate, cx, 0.27, -1.0, 6));
  body.push(cyl(0.16, 0.16, 0.04, COL.slate, cx, 0.02, -1.0, 10));
  // Token cup on the control deck.
  body.push(cyl(0.05, 0.04, 0.08, COL.steel, 0.38, 1.15, -0.02, 8));
  return { body, glow };
}

function buildTrophyShelfParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Unit against the back wall.
  body.push(box(1.86, 2.75, 0.05, 0x26343c, 0, 1.825, 0.255));
  for (const sx of [-0.9, 0.9]) body.push(box(0.08, 3.0, 0.36, COL.wood, sx, 1.65, 0.1));
  body.push(box(1.88, 0.45, 0.38, COL.woodDark, 0, 0.225, 0.1));
  for (const sx of [-0.44, 0.44]) {
    body.push(box(0.8, 0.28, 0.03, COL.wood, sx, 0.235, -0.095));
    body.push(box(0.2, 0.04, 0.03, COL.marigold, sx, 0.25, -0.12));
  }
  body.push(box(2.0, 0.12, 0.42, COL.woodDark, 0, 3.27, 0.1));
  body.push(box(2.04, 0.05, 0.44, 0xd8a23c, 0, 3.355, 0.1));
  for (const sy of [1.15, 1.8, 2.45]) {
    body.push(box(1.76, 0.055, 0.32, COL.wood, 0, sy, 0.1));
    body.push(box(1.76, 0.035, 0.03, 0xd8a23c, 0, sy - 0.02, -0.055));
  }
  // Base trophies (3 cups + skater statue + pennant plaque).
  body.push(...trophyParts(-0.68, 1.1775, 0.08, 1.0, COL.gold, COL.marigold));
  body.push(...trophyParts(0.68, 1.1775, 0.08, 0.95, COL.gold, COL.coral, true));
  body.push(...trophyParts(-0.68, 1.8275, 0.08, 0.95, COL.steelLight, COL.teal, true));
  // Skater figurine at shelf 2 centre.
  body.push(box(0.24, 0.06, 0.24, COL.ink, 0, 1.8575, 0.08));
  body.push(box(0.16, 0.03, 0.16, COL.marigold, 0, 1.9, 0.08));
  body.push(box(0.1, 0.2, 0.08, COL.coral, 0, 2.05, 0.08));
  body.push(sph(0.07, COL.cream, 0, 2.2, 0.08, 1, 1, 1, 8));
  body.push(box(0.05, 0.14, 0.06, COL.tealDark, -0.05, 1.98, 0.08, 0, 0, 0.25));
  body.push(box(0.05, 0.14, 0.06, COL.tealDark, 0.05, 1.98, 0.08, 0, 0, -0.25));
  body.push(box(0.1, 0.025, 0.36, COL.ink, 0, 1.94, 0.08));
  // Small pennant plaque.
  body.push(box(0.3, 0.22, 0.04, COL.coral, 0.24, 2.02, 0.17, 0, 0, 0.1));
  body.push(box(0.18, 0.04, 0.03, COL.cream, 0.24, 2.04, 0.145, 0, 0, 0.1));
  // Base glow: warm strip under the top cap.
  glow.push(box(1.7, 0.035, 0.035, COL.warmGlow, 0, 3.18, -0.055));
  return { body, glow };
}

function buildDisplayWallParts(): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  // Base cabinet.
  body.push(box(2.1, 0.85, 0.5, COL.woodDark, 0, 0.425, 0.03));
  body.push(box(2.16, 0.05, 0.54, COL.wood, 0, 0.875, 0.03));
  for (const sx of [-0.5, 0.5]) {
    body.push(box(0.92, 0.6, 0.03, 0x1f5b60, sx, 0.4, -0.225));
    body.push(box(0.28, 0.045, 0.03, COL.marigold, sx, 0.5, -0.245));
  }
  // Backboard + frame.
  body.push(box(2.05, 2.42, 0.06, 0x1d2a38, 0, 2.2, 0.21));
  body.push(box(2.2, 0.1, 0.12, 0xd8a23c, 0, 3.41, 0.2));
  body.push(box(2.2, 0.08, 0.12, 0xd8a23c, 0, 0.995, 0.2));
  for (const sx of [-1.055, 1.055]) body.push(box(0.1, 2.42, 0.12, 0xd8a23c, sx, 2.2, 0.2));
  // Dark filler rail between cabinet top and frame bottom rail.
  body.push(box(2.1, 0.14, 0.12, COL.ink, 0, 0.93, 0.19));
  // Header plate.
  body.push(box(2.14, 0.32, 0.08, COL.ink, 0, 3.63, 0.2));
  body.push(box(1.74, 0.06, 0.09, COL.marigold, 0, 3.63, 0.165));
  // Peg hooks.
  for (const hx of [-0.72, -0.24, 0.24, 0.72]) for (const hy of [3.02, 2.28, 1.5]) {
    body.push(box(0.04, 0.04, 0.05, COL.steel, hx, hy, 0.165));
  }
  // Base items: deck, comic pistol, star emblem.
  body.push(...wallDeckParts(-0.72, 2.62, 0.145, COL.hotPink, COL.yellow));
  body.push(...blasterParts('pistol', 0.68, 2.82, 0.145));
  body.push(box(0.2, 0.2, 0.05, COL.marigold, 0.68, 2.42, 0.145, 0, 0, Math.PI / 4));
  body.push(box(0.12, 0.12, 0.055, COL.coral, 0.68, 2.42, 0.14, 0, 0, Math.PI / 4));
  glow.push(box(1.9, 0.04, 0.04, COL.warmGlow, 0, 3.34, 0.14));
  return { body, glow };
}

// ---------------------------------------------------------------------------
// Garage structure + floor parts
// ---------------------------------------------------------------------------

function buildGarageStructureParts(): ColorPart[] {
  const p: ColorPart[] = [];
  const hx = GARAGE_HALF_EXTENTS.x, hz = GARAGE_HALF_EXTENTS.z, hy = GARAGE_HALF_EXTENTS.y;
  const T = GARAGE_WALL_THICKNESS;
  const H = hy * 2; // 5.2
  const gapHalf = GARAGE_DOOR_GAP / 2;
  const outerX = hx + T;
  const outerZ = hz + T;

  // --- Shell (matches collider layout exactly) -----------------------------
  p.push(box(T, H, outerZ * 2, COL.teal, -hx - T / 2, H / 2, 0));
  p.push(box(T, H, outerZ * 2, COL.teal, hx + T / 2, H / 2, 0));
  p.push(box(hx * 2, H, T, COL.tealDark, 0, H / 2, hz + T / 2));
  const wingW = outerX - gapHalf;
  const wingCx = (outerX + gapHalf) / 2;
  p.push(box(wingW, H, T, COL.teal, -wingCx, H / 2, -hz - T / 2));
  p.push(box(wingW, H, T, COL.teal, wingCx, H / 2, -hz - T / 2));
  const lintelH = H - GARAGE_DOOR_HEIGHT;
  p.push(box(GARAGE_DOOR_GAP, lintelH, T, COL.tealDark, 0, GARAGE_DOOR_HEIGHT + lintelH / 2, -hz - T / 2));
  p.push(box(outerX * 2, T, outerZ * 2, COL.charcoal, 0, H + T / 2, 0));

  // --- Roof corrugation ribs + fascia --------------------------------------
  for (const rx of [-4.2, -2.8, -1.4, 0, 1.4, 2.8, 4.2]) {
    p.push(box(0.16, 0.07, outerZ * 2 - 0.3, 0x3d4047, rx, H + T + 0.035, 0));
  }
  p.push(box(outerX * 2 + 0.1, 0.2, 0.08, COL.coral, 0, H + T - 0.1, -outerZ - 0.03));
  p.push(box(outerX * 2 + 0.1, 0.2, 0.08, COL.coral, 0, H + T - 0.1, outerZ + 0.03));
  // AC unit + vent on the roof.
  p.push(box(1.0, 0.56, 0.9, COL.steel, -4.1, H + T + 0.28, 3.2));
  p.push(box(1.04, 0.06, 0.94, COL.slate, -4.1, H + T + 0.58, 3.2));
  for (let i = 0; i < 4; i++) p.push(box(0.7, 0.04, 0.03, COL.charcoal, -4.1, H + T + 0.16 + i * 0.09, 2.74));
  p.push(cyl(0.14, 0.16, 0.5, COL.slate, 3.4, H + T + 0.25, 3.9, 8));
  p.push(cyl(0.24, 0.24, 0.07, COL.steel, 3.4, H + T + 0.52, 3.9, 10));

  // --- Interior corrugated ribs + skirting ---------------------------------
  const rib = 0x2a7e85;
  for (let z = -4.0; z <= 4.01; z += 0.5) {
    p.push(box(0.05, H - 0.5, 0.1, rib, -hx + 0.025, 2.65, z));
    p.push(box(0.05, H - 0.5, 0.1, rib, hx - 0.025, 2.65, z));
  }
  for (let x = -4.8; x <= 4.81; x += 0.6) {
    p.push(box(0.1, H - 0.5, 0.05, 0x226b72, x, 2.65, hz - 0.025));
  }
  for (const bx of [2.38, 2.92, 3.46, 4.0, 4.54]) {
    p.push(box(0.1, H - 0.5, 0.05, rib, bx, 2.65, -hz + 0.025));
    p.push(box(0.1, H - 0.5, 0.05, rib, -bx, 2.65, -hz + 0.025));
    // exterior front ribs
    p.push(box(0.1, H - 0.8, 0.04, 0x1f6168, bx, 2.6, -hz - T - 0.02));
    p.push(box(0.1, H - 0.8, 0.04, 0x1f6168, -bx, 2.6, -hz - T - 0.02));
  }
  p.push(box(0.05, 0.28, hz * 2, COL.ink, -hx + 0.025, 0.14, 0));
  p.push(box(0.05, 0.28, hz * 2, COL.ink, hx - 0.025, 0.14, 0));
  p.push(box(hx * 2, 0.28, 0.05, COL.ink, 0, 0.14, hz - 0.025));
  p.push(box(wingW - 0.35, 0.28, 0.05, COL.ink, -wingCx, 0.14, -hz + 0.025));
  p.push(box(wingW - 0.35, 0.28, 0.05, COL.ink, wingCx, 0.14, -hz + 0.025));

  // --- Corner posts + exterior banding -------------------------------------
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    p.push(box(0.28, H + T, 0.28, COL.slate, sx * (hx + T - 0.08), (H + T) / 2, sz * (hz + T - 0.08)));
    p.push(box(0.34, 0.2, 0.34, COL.cream, sx * (hx + T - 0.08), 0.1, sz * (hz + T - 0.08)));
  }
  p.push(box(outerX * 2, 0.26, 0.06, COL.coral, 0, 4.3, -hz - T - 0.03));
  p.push(box(outerX * 2, 0.06, 0.07, COL.cream, 0, 4.47, -hz - T - 0.035));
  p.push(box(outerX * 2, 0.06, 0.07, COL.cream, 0, 4.13, -hz - T - 0.035));

  // --- Door frame + hazard stripes -----------------------------------------
  for (const side of [-1, 1]) {
    const cx = side * (gapHalf + 0.12);
    p.push(box(0.24, 3.84, 0.32, COL.ink, cx, 1.92, -hz - T / 2 - 0.02));
    for (let i = 0; i < 4; i++) {
      p.push(box(0.26, 0.1, 0.02, COL.yellow, cx, 0.38 + i * 0.32, -hz - T / 2 - 0.19, 0, 0, 0.5));
    }
  }
  p.push(box(GARAGE_DOOR_GAP + 0.48, 0.24, 0.32, COL.ink, 0, 3.72, -hz - T / 2 - 0.02));
  // Doorbell / keypad + exterior sconces.
  p.push(box(0.16, 0.24, 0.06, COL.slate, gapHalf + 0.6, 1.5, -hz - T - 0.05));
  p.push(box(0.06, 0.06, 0.03, 0x66ff88, gapHalf + 0.6, 1.56, -hz - T - 0.085));
  p.push(box(0.16, 0.26, 0.1, COL.ink, -2.45, 2.95, -hz - T - 0.04));
  p.push(box(0.16, 0.26, 0.1, COL.ink, 2.45, 2.95, -hz - T - 0.04));

  // --- Roll-up shutter (partially raised overhead, clear below 3.84 m) -----
  p.push(box(4.2, 0.34, 0.36, COL.slate, 0, H - 0.14, -hz - T / 2 - 0.08));
  for (let i = 0; i < 9; i++) p.push(box(0.14, 0.26, 0.03, 0x2e3238, -1.92 + i * 0.48, H - 0.14, -hz - T / 2 - 0.27));
  p.push(box(3.76, 0.09, 0.08, COL.ink, 0, 3.865, -hz - T / 2 + 0.04));
  p.push(box(0.26, 0.045, 0.05, COL.marigold, -0.8, 3.865, -hz - T / 2 + 0.09));
  p.push(box(0.26, 0.045, 0.05, COL.marigold, 0.8, 3.865, -hz - T / 2 + 0.09));
  for (let i = 0; i < 8; i++) {
    p.push(box(3.74, 0.115, 0.05, i % 2 === 0 ? COL.steel : 0x7d868e, 0, 3.97 + i * 0.135, -hz - T / 2 + 0.04));
  }
  // Exterior doorstep slab.
  p.push(box(4.6, 0.04, 1.4, 0x8a8780, 0, 0.02, -hz - T - 0.72));

  // --- Roof sign supports + flag pole + roof rails -------------------------
  for (const sx of [-2.5, 2.5]) p.push(box(0.14, 1.8, 0.14, COL.slate, sx, H + T + 0.9, -4.05));
  p.push(box(5.6, 0.1, 0.1, COL.slate, 0, 7.1, -4.05));
  p.push(cyl(0.035, 0.045, 3.0, COL.steel, 4.5, H + T + 1.5, -3.2, 8));
  p.push(sph(0.07, COL.gold, 4.5, H + T + 3.03, -3.2, 1, 1, 1, 8));

  // --- Floor: checker tiles at the entrance + painted arrows ---------------
  const tile = 0.8;
  for (let ix = 0; ix < 8; ix++) for (let iz = 0; iz < 2; iz++) {
    const c = (ix + iz) % 2 === 0 ? 0xece0c8 : 0x2b2e34;
    p.push(box(tile, 0.045, tile, c, -3.2 + tile * (ix + 0.5), 0.0225, -4.35 + tile * (iz + 0.5)));
  }
  p.push(box(6.44, 0.04, 0.08, COL.coral, 0, 0.022, -2.74));
  for (let i = 0; i < 3; i++) {
    const z = -2.35 + i * 0.38;
    chevronParts(p, 0, 0.05, z, 0, 1, 0.56, 0.42, 0.13, 0.014, i === 1 ? 0xefe9dc : COL.marigold);
  }
  return p;
}

// ---------------------------------------------------------------------------
// Garage evolution parts (garage-local coordinates)
// ---------------------------------------------------------------------------

function buildTierParts(tier: 1 | 2 | 3 | 4): { body: ColorPart[]; glow: ColorPart[] } {
  const body: ColorPart[] = [];
  const glow: ColorPart[] = [];
  const trophy = (parts: ColorPart[]) => body.push(...toGarage(parts, 'trophy-shelf'));
  const display = (parts: ColorPart[], g?: ColorPart[]) => {
    body.push(...toGarage(parts, 'display-wall'));
    if (g && g.length) glow.push(...toGarage(g, 'display-wall'));
  };
  const practice = (parts: ColorPart[]) => body.push(...toGarage(parts, 'practice'));
  const practiceGlow = (parts: ColorPart[]) => glow.push(...toGarage(parts, 'practice'));
  const arcadeGlow = (parts: ColorPart[]) => glow.push(...toGarage(parts, 'arcade'));

  if (tier === 1) {
    // Two more gold cups on the top shelf.
    trophy(trophyParts(-0.34, 1.1775, 0.08, 0.9, COL.gold, COL.marigold));
    trophy(trophyParts(0.34, 1.1775, 0.08, 0.9, COL.gold, COL.marigold));
    // Extra deck + comic SMG on the display wall.
    const g: ColorPart[] = [];
    display([...wallDeckParts(-0.24, 2.62, 0.145, COL.teal, COL.cream), ...blasterParts('smg', -0.62, 1.82, 0.145)], g);
    glow.push(...toGarage(g, 'display-wall'));
    // Door lintel decal stripe.
    body.push(box(3.6, 0.16, 0.04, COL.coral, 0, 4.0, -4.68));
    // Ceiling string lights across the bay.
    body.push(box(8.4, 0.025, 0.025, COL.ink, 0, 5.0, 0.7));
    for (let i = 0; i < 9; i++) glow.push(box(0.11, 0.13, 0.11, i % 2 === 0 ? 0xffe2a8 : 0xfff3d0, -4.0 + i, 4.9, 0.7));
    // Cyan neon door trim.
    glow.push(box(3.7, 0.07, 0.07, COL.cyanGlow, 0, 3.5, -4.7));
    glow.push(box(0.07, 2.4, 0.07, COL.cyanGlow, -2.02, 1.55, -4.81));
    glow.push(box(0.07, 2.4, 0.07, COL.cyanGlow, 2.02, 1.55, -4.81));
    // Trophy shelf spotlight.
    glow.push(...toGarage([box(1.7, 0.035, 0.035, COL.warmGlow, 0, 1.1, -0.07)], 'trophy-shelf'));
  } else if (tier === 2) {
    // Trophies: silver + large gold cup.
    trophy(trophyParts(0.68, 1.8275, 0.08, 0.95, COL.steelLight, COL.teal, true));
    trophy(trophyParts(-0.38, 2.4775, 0.08, 1.25, COL.gold, COL.coral, true));
    // Display: purple deck + coral rifle.
    const g: ColorPart[] = [];
    display([...wallDeckParts(0.24, 2.62, 0.145, COL.purple, COL.lime), ...blasterParts('rifle', -0.48, 1.27, 0.145)], g);
    glow.push(...toGarage(g, 'display-wall'));
    // Practice: second pink rail + kicker wedge (station-local z=+1.05 is garage z -6.55).
    const kickH = 0.36, kickD = 1.2;
    const kickLen = Math.hypot(kickH, kickD);
    practice([
      cyl(0.035, 0.035, 3.6, COL.pinkGlow, 0, 0.72, 1.05, 10, 0, 0, Math.PI / 2),
      cyl(0.052, 0.052, 0.16, COL.marigold, -1.84, 0.72, 1.05, 10, 0, 0, Math.PI / 2),
      cyl(0.052, 0.052, 0.16, COL.marigold, 1.84, 0.72, 1.05, 10, 0, 0, Math.PI / 2),
      cyl(0.028, 0.03, 0.72, COL.slate, -1.5, 0.36, 1.05, 8),
      cyl(0.028, 0.03, 0.72, COL.slate, -0.5, 0.36, 1.05, 8),
      cyl(0.028, 0.03, 0.72, COL.slate, 0.5, 0.36, 1.05, 8),
      cyl(0.028, 0.03, 0.72, COL.slate, 1.5, 0.36, 1.05, 8),
      box(0.22, 0.035, 0.18, COL.slate, -1.5, 0.018, 1.05),
      box(0.22, 0.035, 0.18, COL.slate, -0.5, 0.018, 1.05),
      box(0.22, 0.035, 0.18, COL.slate, 0.5, 0.018, 1.05),
      box(0.22, 0.035, 0.18, COL.slate, 1.5, 0.018, 1.05),
      wedgePart(0.9, kickH, kickD, COL.plywood, -2.95, 0, 0.05, 0),
      box(0.7, 0.04, kickLen * 0.8, COL.marigold, -2.95, kickH / 2 + 0.012 * (kickD / kickLen), 0.05 + 0.012 * (kickH / kickLen), 0, Math.atan2(kickH, kickD)),
    ]);
    practiceGlow([box(2.6, 0.03, 0.03, 0xff8fc0, 0, 0.66, 1.05)]);
    // Bay 2: awning expansion on the east wall (visual only, outside the shell).
    const bayX = GARAGE_HALF_EXTENTS.x + GARAGE_WALL_THICKNESS; // 5.44
    body.push(box(2.8, 0.14, 5.4, COL.slate, bayX + 1.4, 3.15, 0.8));
    body.push(box(2.9, 0.08, 0.12, COL.coral, bayX + 1.4, 3.1, -1.92));
    for (const px of [bayX + 0.18, bayX + 2.62]) for (const pz of [-1.75, 3.35]) {
      body.push(box(0.12, 3.15, 0.12, COL.slate, px, 1.575, pz));
    }
    body.push(box(0.16, 0.95, 2.4, COL.coral, bayX + 2.68, 2.85, 0.8));
    for (let i = 0; i < 4; i++) body.push(box(0.18, 0.5, 0.24, i % 2 === 0 ? COL.cream : COL.teal, bayX + 2.72, 2.85, -0.1 + i * 0.6));
    body.push(box(0.7, 0.6, 0.7, COL.wood, bayX + 2.1, 0.3, 2.6));
    body.push(box(0.52, 0.4, 0.52, COL.teal, bayX + 2.1, 0.8, 2.58));
    body.push(cyl(0.3, 0.34, 0.82, COL.marigold, bayX + 2.0, 0.41, 0.9, 12));
    body.push(box(0.05, 0.8, 0.26, COL.hotPink, bayX + 2.0, 0.42, -1.2, 0.25, 0, 0.18));
    // Arcade marquee glow + side tubes.
    arcadeGlow([
      box(0.1, 0.11, 0.02, COL.pinkGlow, -0.2, 1.8, -0.002),
      box(0.1, 0.11, 0.02, COL.cyanGlow, -0.07, 1.8, -0.002),
      box(0.1, 0.11, 0.02, 0xffd166, 0.06, 1.8, -0.002),
      box(0.1, 0.11, 0.02, COL.cyanGlow, 0.19, 1.8, -0.002),
      box(0.1, 0.11, 0.02, COL.pinkGlow, 0.32, 1.8, -0.002),
      box(0.03, 1.15, 0.06, COL.cyanGlow, -0.445, 1.25, 0.3),
      box(0.03, 1.15, 0.06, COL.cyanGlow, 0.545, 1.25, 0.3),
    ]);
    // Bay string lights.
    glow.push(box(2.3, 0.05, 0.05, COL.warmGlow, bayX + 1.4, 3.02, -1.6));
    glow.push(box(2.3, 0.05, 0.05, COL.warmGlow, bayX + 1.4, 3.02, 3.2));
  } else if (tier === 3) {
    trophy(trophyParts(0.0, 1.1775, 0.08, 0.85, COL.gold, COL.teal, true));
    trophy(trophyParts(0.38, 2.4775, 0.08, 1.15, COL.steelLight, COL.teal));
    const g: ColorPart[] = [];
    display([...blasterParts('launcher', 0.5, 1.24, 0.145)], g);
    glow.push(...toGarage(g, 'display-wall'));
    // Practice: manual pad + pro rail extension.
    practice([
      box(3.0, 0.4, 0.55, COL.teal, 0, 0.2, 2.25),
      box(3.06, 0.05, 0.6, COL.steelLight, 0, 0.4, 2.25),
      box(0.5, 0.22, 0.57, COL.cream, -0.8, 0.22, 2.25),
      box(0.5, 0.22, 0.57, COL.marigold, 0.8, 0.22, 2.25),
      cyl(0.035, 0.035, 2.0, COL.marigold, 3.5, 0.55, 0, 10, 0, 0, Math.PI / 2),
      cyl(0.052, 0.052, 0.14, COL.ink, 4.48, 0.55, 0, 8, 0, 0, Math.PI / 2),
      cyl(0.028, 0.03, 0.55, COL.slate, 4.3, 0.275, 0, 8),
      box(0.22, 0.035, 0.18, COL.slate, 4.3, 0.018, 0),
    ]);
    practiceGlow([
      box(2.8, 0.035, 0.035, COL.cyanGlow, 0, 0.35, 2.53),
      box(1.6, 0.03, 0.03, 0xffd166, 3.5, 0.49, 0),
    ]);
    // Roof skylights + AC.
    const roofTop = GARAGE_HALF_EXTENTS.y * 2 + GARAGE_WALL_THICKNESS;
    for (const sx of [-2.6, 2.6]) {
      body.push(box(1.3, 0.12, 2.2, COL.ink, sx, roofTop + 0.06, 1.95));
      body.push(box(1.1, 0.13, 2.0, 0x7fd0d8, sx, roofTop + 0.07, 1.95));
    }
    // Arcade wall sign + dance floor tiles.
    arcadeGlow([
      box(1.3, 0.28, 0.06, 0xff4d8d, 0.05, 2.62, 0.76),
      box(0.14, 0.1, 0.03, 0x8ff4ff, -0.32, 2.62, 0.725),
      box(0.14, 0.1, 0.03, 0x8ff4ff, -0.16, 2.62, 0.725),
      box(0.14, 0.1, 0.03, 0x8ff4ff, 0.0, 2.62, 0.725),
      box(0.14, 0.1, 0.03, 0x8ff4ff, 0.16, 2.62, 0.725),
      box(0.14, 0.1, 0.03, 0x8ff4ff, 0.32, 2.62, 0.725),
      box(0.34, 0.03, 0.34, COL.pinkGlow, -0.14, 0.03, -0.35),
      box(0.34, 0.03, 0.34, COL.cyanGlow, 0.24, 0.03, -0.35),
      box(0.34, 0.03, 0.34, 0xffd166, -0.14, 0.03, -0.66),
      box(0.34, 0.03, 0.34, 0xb07cff, 0.24, 0.03, -0.66),
    ]);
    // Roof neon bands (front/back).
    glow.push(box(10.5, 0.08, 0.08, COL.cyanGlow, 0, roofTop + 0.18, -4.58));
    glow.push(box(10.5, 0.08, 0.08, COL.pinkGlow, 0, roofTop + 0.18, 4.58));
  } else {
    // Tier 4: champion trophy, legendary gold blaster, roof loft rail + bunting.
    trophy(trophyParts(0.34, 1.8275, 0.08, 0.9, COL.gold, COL.marigold, true));
    trophy(trophyParts(0.0, 2.4775, 0.08, 1.5, COL.gold, COL.hotPink, true));
    const g: ColorPart[] = [];
    display([...blasterParts('legendary', 0.22, 1.84, 0.145, g)], g);
    glow.push(...toGarage(g, 'display-wall'));
    const roofTop = GARAGE_HALF_EXTENTS.y * 2 + GARAGE_WALL_THICKNESS;
    // Rooftop rail / loft edge.
    for (const rx of [-4.6, -2.3, 0, 2.3, 4.6]) body.push(box(0.09, 0.85, 0.09, COL.slate, rx, roofTop + 0.425, 4.15));
    body.push(box(9.4, 0.08, 0.08, COL.marigold, 0, roofTop + 0.89, 4.15));
    body.push(box(0.7, 0.6, 0.7, COL.coral, 4.2, roofTop + 0.3, 3.2));
    body.push(box(0.5, 0.4, 0.5, COL.teal, 4.15, roofTop + 0.82, 3.18));
    // Interior bunting across the front bay.
    body.push(box(7.2, 0.025, 0.025, COL.ink, 0, 4.86, -4.0));
    const bunting = [COL.coral, COL.marigold, COL.teal, COL.hotPink, COL.cream];
    for (let i = 0; i < 9; i++) body.push(box(0.2, 0.2, 0.03, bunting[i % bunting.length], -3.2 + i * 0.8, 4.72, -4.0, 0, 0, Math.PI / 4));
    // Glow: roof side halo, party bulbs, shelf + display strips.
    glow.push(box(0.08, 0.08, 9.0, COL.cyanGlow, -5.34, roofTop + 0.18, 0));
    glow.push(box(0.08, 0.08, 9.0, COL.pinkGlow, 5.34, roofTop + 0.18, 0));
    for (let i = 0; i < 7; i++) {
      glow.push(box(0.12, 0.12, 0.12, i % 2 === 0 ? 0xffe2a8 : 0x5fe8e8, -2.4 + i * 0.8, roofTop + 0.36, 4.15));
    }
    glow.push(...toGarage([box(1.7, 0.04, 0.04, COL.warmGlow, 0, 3.19, -0.06)], 'trophy-shelf'));
    glow.push(...toGarage([box(1.9, 0.04, 0.04, COL.warmGlow, 0, 3.35, 0.13)], 'display-wall'));
  }
  return { body, glow };
}

type UpgradeVisualKey = 'neon' | 'arcade' | 'display' | 'bay';

function classifyUpgrades(ids: readonly string[] | undefined): Record<UpgradeVisualKey, boolean> {
  const flags: Record<UpgradeVisualKey, boolean> = { neon: false, arcade: false, display: false, bay: false };
  if (!Array.isArray(ids)) return flags;
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const id = raw.toLowerCase();
    if (/neon|light|sign|mirror|music|sound|tv/.test(id)) flags.neon = true;
    if (/arcade|game|cabinet/.test(id)) flags.arcade = true;
    if (/display|weapon|rack|armory|trophy|shelf|workbench|armor|bench/.test(id)) flags.display = true;
    if (/bay|expansion|loft|storage|ramp|rail|practice|intel/.test(id)) flags.bay = true;
  }
  return flags;
}

function buildUpgradeVisual(key: UpgradeVisualKey): { parts: ColorPart[]; glow: boolean } {
  if (key === 'neon') {
    // Gold-lit mirror bulbs, wall-of-sound bars, TV broadcast glow, intel lights.
    const parts: ColorPart[] = [];
    const mirror = toGarage(
      [
        // extra top row + lower side bulbs
        box(0.1, 0.1, 0.05, 0xfff0c4, 0, 2.34, 0.66),
        box(0.1, 0.1, 0.05, 0xfff0c4, -0.3, 2.33, 0.66),
        box(0.1, 0.1, 0.05, 0xfff0c4, 0.3, 2.33, 0.66),
        box(0.1, 0.1, 0.05, 0xfff0c4, -0.55, 0.28, 0.675),
        box(0.1, 0.1, 0.05, 0xfff0c4, 0.55, 0.28, 0.675),
      ],
      'mirror',
    );
    parts.push(...mirror);
    const music = toGarage(
      [
        box(0.03, 0.5, 0.03, COL.pinkGlow, 0.23, 1.45, -0.38),
        box(0.03, 0.34, 0.03, COL.cyanGlow, 0.23, 1.55, -0.3),
        box(0.03, 0.62, 0.03, COL.cyanGlow, 0.23, 1.4, -0.46),
        box(0.04, 0.3, 0.5, 0xffd166, 0.23, 0.76, 0),
      ],
      'music-player',
    );
    parts.push(...music);
    const tv = toGarage(
      [
        box(2.6, 0.05, 0.05, COL.cyanGlow, 0.98, 2.35, 0.6),
        box(0.05, 2.4, 0.05, COL.pinkGlow, 0.98, 1.2, 0.68),
        box(0.05, 1.2, 0.05, COL.cyanGlow, 0.5, 1.2, 0.68),
      ],
      'television',
    );
    parts.push(...tv);
    const map = toGarage(
      [
        box(0.08, 0.05, 0.08, 0xffd166, -0.2, 1.24, 0.1),
        box(0.08, 0.05, 0.08, COL.pinkGlow, 0.42, 1.24, -0.22),
        box(0.08, 0.05, 0.08, COL.cyanGlow, -0.56, 1.24, 0.24),
        box(1.7, 0.03, 0.03, 0xffd166, 0, 0.86, -0.5),
      ],
      'mission-map',
    );
    parts.push(...map);
    return { parts, glow: true };
  }
  if (key === 'arcade') {
    const parts: ColorPart[] = [
      box(0.05, 1.35, 0.05, COL.cyanGlow, -0.47, 1.25, -0.03),
      box(0.05, 1.35, 0.05, 0xff8570, 0.57, 1.25, -0.03),
      box(0.92, 0.06, 0.06, COL.cyanGlow, 0.05, 2.07, 0.06),
      box(0.86, 0.035, 0.035, 0xffd166, 0.05, 0.93, -0.2),
      box(0.18, 0.06, 0.03, COL.cyanGlow, 0.05, 0.72, 0.02),
      box(0.12, 0.12, 0.03, COL.pinkGlow, 0.05, 1.8, -0.004),
    ];
    return { parts: toGarage(parts, 'arcade'), glow: true };
  }
  if (key === 'display') {
    const g: ColorPart[] = [];
    const out: ColorPart[] = [];
    // Display wall: extra seafoam deck, gold blaster on the header, star plaque,
    // armor plates over the base cabinet.
    out.push(...toGarage([
      ...wallDeckParts(0.24, 1.82, 0.145, COL.seafoam, COL.pinkGlow),
      ...blasterParts('legendary', 0.3, 3.26, 0.145, g),
      box(0.24, 0.24, 0.05, COL.marigold, -0.52, 3.22, 0.145, 0, 0, Math.PI / 4),
      box(0.14, 0.14, 0.055, COL.coral, -0.52, 3.22, 0.14, 0, 0, Math.PI / 4),
      box(0.34, 0.42, 0.05, COL.steel, -0.5, 0.42, -0.255),
      box(0.3, 0.08, 0.06, COL.coral, -0.5, 0.5, -0.26),
      box(0.34, 0.42, 0.05, COL.tealDark, 0.5, 0.42, -0.255),
      box(0.3, 0.08, 0.06, COL.marigold, 0.5, 0.5, -0.26),
    ], 'display-wall'));
    // Extra trophies on the lowest shelf corners.
    out.push(...toGarage([
      ...trophyParts(-0.72, 2.4775, 0.08, 0.8, COL.gold, COL.teal),
      ...trophyParts(0.72, 2.4775, 0.08, 0.8, COL.gold, COL.coral, true),
    ], 'trophy-shelf'));
    // Workbench: extra tool chest on the bench + hanging tools.
    out.push(...toGarage([
      box(0.44, 0.24, 0.3, COL.teal, -0.55, 1.12, 0.16),
      box(0.46, 0.05, 0.32, COL.ink, -0.55, 1.26, 0.16),
      box(0.1, 0.05, 0.05, COL.marigold, -0.55, 1.3, 0.16),
      box(0.05, 0.3, 0.05, COL.steel, 0.78, 1.76, 0.34),
      box(0.18, 0.06, 0.05, COL.coral, 0.78, 1.93, 0.34),
    ], 'workbench'));
    return { parts: out, glow: false };
  }
  // bay: practice ramp + extra crates/barrel + spare rail.
  const bayX = GARAGE_HALF_EXTENTS.x + GARAGE_WALL_THICKNESS;
  const parts: ColorPart[] = [
    box(0.7, 0.6, 0.7, COL.coral, bayX + 2.0, 0.3, -0.5),
    box(0.52, 0.42, 0.52, COL.wood, bayX + 2.0, 0.81, -0.48),
    cyl(0.32, 0.36, 0.84, COL.teal, bayX + 1.9, 0.42, 0.28, 12),
    wedgePart(1.2, 0.5, 1.8, COL.plywood, bayX + 1.25, 0, 2.85, 0),
    box(1.0, 0.05, 0.08, COL.marigold, bayX + 1.25, 0.51, 2.05),
    // Spare practice rail outside the door (right side of the apron).
    cyl(0.032, 0.032, 2.2, COL.pinkGlow, 2.9, 0.5, -6.4, 8, 0, 0, Math.PI / 2),
    cyl(0.05, 0.05, 0.14, COL.marigold, 1.84, 0.5, -6.4, 8, 0, 0, Math.PI / 2),
    cyl(0.05, 0.05, 0.14, COL.marigold, 3.96, 0.5, -6.4, 8, 0, 0, Math.PI / 2),
    cyl(0.028, 0.03, 0.5, COL.slate, 2.25, 0.25, -6.4, 8),
    cyl(0.028, 0.03, 0.5, COL.slate, 3.55, 0.25, -6.4, 8),
    box(0.22, 0.035, 0.18, COL.slate, 2.25, 0.018, -6.4),
    box(0.22, 0.035, 0.18, COL.slate, 3.55, 0.018, -6.4),
  ];
  return { parts, glow: false };
}

// ---------------------------------------------------------------------------
// Fortress layout + collider builders
// ---------------------------------------------------------------------------

/**
 * Deck collider footprint: five long cuboids crossing at the centre with 36°
 * rotation steps (10 radial arms). Their union covers a full disc of radius
 * 20.2 m, bulges to ~21.2 m between arms and every corner stays inside 21.66 m
 * (< FORTRESS_RADIUS). Visual deck radius is 20.4 m.
 */
const FORTRESS_DECK = {
  rectCount: 5,
  rectHalfWidth: 7.8,
  rectHalfLength: 20.2,
  thickness: 1.2,
} as const;

const FORTRESS_LAYOUT = {
  tower: { x: -9, z: -11, baseHalf: 3.3, baseH: 2.0, shaftHalf: 2.5, shaftTop: 15.0, capTop: 15.7 },
  eagle: { x: 7, z: -12, half: 1.9, top: 2.6 },
  westDeck: { x: -13, z: 2.5, hx: 2.25, hz: 2.75, top: 1.2 },
  eastDeck: { x: 13, z: 7.5, hx: 2.1, hz: 2.3, top: 1.0 },
  westRamp: { x: -13, zLow: 8.45, width: 2.4, depth: 3.2, height: 1.2 },
  eastRamp: { x: 13, zLow: 12.8, width: 2.2, depth: 3.0, height: 1.0 },
  rails: [
    { id: 'south', x1: -4.5, z1: 11.5, x2: 4.5, z2: 11.5, top: 0.75 },
    { id: 'west', x1: -4.5, z1: -4.0, x2: -4.5, z2: 5.0, top: 0.65 },
    { id: 'north', x1: 2.0, z1: -5.5, x2: 9.0, z2: -5.5, top: 0.85 },
  ],
  ledges: [
    { id: 'west', x: -6.5, z: 9.5, hx: 2.5, hy: 0.275, hz: 0.4, top: 0.55, ry: 0.3 },
    { id: 'east', x: 6.5, z: 1.5, hx: 0.4, hy: 0.25, hz: 2.2, top: 0.5, ry: 0 },
  ],
  pylons: [
    { x: -13.5, z: -8.5 },
    { x: 13.5, z: -8.5 },
  ],
  dishPedestal: { x: -14.5, z: -2.5, half: 1.0, top: 1.0 },
  billboard: { x: 14.5, z: -1.5, postZ: [-3.6, 0.6] as const },
  spawn: { x: 0, z: FORTRESS_SPAWN_Z_OFFSET },
} as const;

function buildGarageColliders(): ColliderSpec[] {
  const cx = GARAGE_CENTER.x, cy = GARAGE_CENTER.y, cz = GARAGE_CENTER.z;
  const hx = GARAGE_HALF_EXTENTS.x, hy = GARAGE_HALF_EXTENTS.y, hz = GARAGE_HALF_EXTENTS.z;
  const T = GARAGE_WALL_THICKNESS;
  const H = hy * 2;
  const gapHalf = GARAGE_DOOR_GAP / 2;
  const outerX = hx + T;
  const wallCy = cy + H / 2;
  const wallHy = H / 2;
  const out: ColliderSpec[] = [];
  out.push({
    id: 'garage:wall:left', shape: 'cuboid', surface: 'concrete',
    position: { x: cx - hx - T / 2, y: wallCy, z: cz },
    halfExtents: { x: T / 2, y: wallHy, z: hz + T }, tag: 'garage',
  });
  out.push({
    id: 'garage:wall:right', shape: 'cuboid', surface: 'concrete',
    position: { x: cx + hx + T / 2, y: wallCy, z: cz },
    halfExtents: { x: T / 2, y: wallHy, z: hz + T }, tag: 'garage',
  });
  out.push({
    id: 'garage:wall:back', shape: 'cuboid', surface: 'concrete',
    position: { x: cx, y: wallCy, z: cz + hz + T / 2 },
    halfExtents: { x: hx, y: wallHy, z: T / 2 }, tag: 'garage',
  });
  const wingW = outerX - gapHalf;
  const wingCx = (outerX + gapHalf) / 2;
  const frontZ = cz - hz - T / 2;
  out.push({
    id: 'garage:wall:front-left', shape: 'cuboid', surface: 'concrete',
    position: { x: cx - wingCx, y: wallCy, z: frontZ },
    halfExtents: { x: wingW / 2, y: wallHy, z: T / 2 }, tag: 'garage',
  });
  out.push({
    id: 'garage:wall:front-right', shape: 'cuboid', surface: 'concrete',
    position: { x: cx + wingCx, y: wallCy, z: frontZ },
    halfExtents: { x: wingW / 2, y: wallHy, z: T / 2 }, tag: 'garage',
  });
  const lintelH = H - GARAGE_DOOR_HEIGHT;
  out.push({
    id: 'garage:wall:lintel', shape: 'cuboid', surface: 'concrete',
    position: { x: cx, y: cy + GARAGE_DOOR_HEIGHT + lintelH / 2, z: frontZ },
    halfExtents: { x: gapHalf, y: lintelH / 2, z: T / 2 }, tag: 'garage',
  });
  out.push({
    id: 'garage:roof', shape: 'cuboid', surface: 'metal',
    position: { x: cx, y: cy + H + T / 2, z: cz },
    halfExtents: { x: outerX, y: T / 2, z: hz + T }, tag: 'garage',
  });
  return out;
}

function buildFortressColliders(): ColliderSpec[] {
  const cx = FORTRESS_ARENA_CENTER.x, cz = FORTRESS_ARENA_CENTER.z, F = FORTRESS_FLOOR_Y;
  const out: ColliderSpec[] = [];
  const add = (
    id: string, surface: SurfaceKind, x: number, y: number, z: number, hx: number, hy: number, hz: number, rotY = 0,
  ): void => {
    const spec: ColliderSpec = {
      id: `fortress:${id}`,
      shape: 'cuboid',
      surface,
      position: { x, y, z },
      halfExtents: { x: hx, y: hy, z: hz },
      tag: 'fortress',
    };
    if (rotY !== 0) spec.rotation = { x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) };
    out.push(spec);
  };

  // --- Deck: 5 overlapping flat-topped slabs form a near-circular footprint --
  const D = FORTRESS_DECK;
  const deckY = F - D.thickness / 2;
  const deckHy = D.thickness / 2;
  for (let i = 0; i < D.rectCount; i++) {
    const rot = (i * Math.PI) / D.rectCount; // 0°, 36°, 72°, 108°, 144°
    add(`deck:slice${i}`, 'concrete', cx, deckY, cz, D.rectHalfWidth, deckHy, D.rectHalfLength, rot);
  }

  const L = FORTRESS_LAYOUT;
  // --- Tower + eagle pedestal ------------------------------------------------
  add('tower:base', 'concrete', cx + L.tower.x, F + L.tower.baseH / 2, cz + L.tower.z, L.tower.baseHalf, L.tower.baseH / 2, L.tower.baseHalf);
  const shaftH = L.tower.shaftTop - L.tower.baseH;
  add('tower:shaft', 'concrete', cx + L.tower.x, F + L.tower.baseH + shaftH / 2, cz + L.tower.z, L.tower.shaftHalf, shaftH / 2, L.tower.shaftHalf);
  add('eagle:pedestal', 'marble', cx + L.eagle.x, F + L.eagle.top / 2, cz + L.eagle.z, L.eagle.half, L.eagle.top / 2, L.eagle.half);

  // --- Raised side decks -----------------------------------------------------
  add('deck:west-platform', 'marble', cx + L.westDeck.x, F + L.westDeck.top / 2, cz + L.westDeck.z, L.westDeck.hx, L.westDeck.top / 2, L.westDeck.hz);
  add('deck:east-platform', 'marble', cx + L.eastDeck.x, F + L.eastDeck.top / 2, cz + L.eastDeck.z, L.eastDeck.hx, L.eastDeck.top / 2, L.eastDeck.hz);

  // --- Ramps as 3 stepped flat cuboids each ----------------------------------
  const addRampSteps = (id: string, x: number, zLow: number, width: number, depth: number, height: number): void => {
    const steps = 3;
    const stepDepth = depth / steps;
    for (let s = 0; s < steps; s++) {
      const h = (height * (s + 1)) / steps;
      const zc = zLow - stepDepth * (s + 0.5);
      add(`${id}:step${s}`, 'wood', cx + x, F + h / 2, cz + zc, width / 2, h / 2, stepDepth / 2);
    }
  };
  addRampSteps('ramp:west', L.westRamp.x, L.westRamp.zLow, L.westRamp.width, L.westRamp.depth, L.westRamp.height);
  addRampSteps('ramp:east', L.eastRamp.x, L.eastRamp.zLow, L.eastRamp.width, L.eastRamp.depth, L.eastRamp.height);

  // --- Ledges ----------------------------------------------------------------
  for (const lg of L.ledges) {
    add(`ledge:${lg.id}`, lg.id === 'east' ? 'wood' : 'marble', cx + lg.x, F + lg.hy, cz + lg.z, lg.hx, lg.hy, lg.hz, lg.ry);
  }

  // --- Rails -----------------------------------------------------------------
  for (const rl of L.rails) {
    const alongX = Math.abs(rl.x2 - rl.x1) >= Math.abs(rl.z2 - rl.z1);
    const len = alongX ? Math.abs(rl.x2 - rl.x1) : Math.abs(rl.z2 - rl.z1);
    add(
      `rail:${rl.id}`, 'metal',
      cx + (rl.x1 + rl.x2) / 2, F + rl.top - 0.05, cz + (rl.z1 + rl.z2) / 2,
      alongX ? len / 2 : 0.07, 0.05, alongX ? 0.07 : len / 2,
    );
  }

  // --- Pylons, dish pedestal, billboard posts --------------------------------
  L.pylons.forEach((py, i) => add(`pylon:${i}`, 'concrete', cx + py.x, F + 2.1, cz + py.z, 0.9, 2.1, 0.9));
  add('dish:pedestal', 'concrete', cx + L.dishPedestal.x, F + L.dishPedestal.top / 2, cz + L.dishPedestal.z, L.dishPedestal.half, L.dishPedestal.top / 2, L.dishPedestal.half);
  L.billboard.postZ.forEach((pz, i) => add(`billboard:post${i}`, 'metal', cx + L.billboard.x, F + 3.5, cz + pz, 0.2, 3.5, 0.2));

  return out;
}

// ---------------------------------------------------------------------------
// Fortress visual part builders (fortress-local coords; deck top at y=0)
// ---------------------------------------------------------------------------

const FORTRESS_GLOW_CYAN = 0x5fe8e8;

function satDishParts(x: number, y: number, z: number, s: number, tilt: number): ColorPart[] {
  return [
    cyl(0.08 * s, 0.11 * s, 1.5 * s, COL.slate, x, y + 0.75 * s, z, 8),
    sph(0.9 * s, 0xe7e1d4, x, y + 2.05 * s, z, 1, 0.32, 1, 12),
    cyl(0.035 * s, 0.035 * s, 0.85 * s, COL.slate, x, y + 2.28 * s, z + 0.28 * s, 6, tilt),
    sph(0.12 * s, COL.coral, x, y + 2.5 * s, z + 0.56 * s, 1, 1, 1, 8),
  ];
}

function buildFortressStructureParts(): ColorPart[] {
  const p: ColorPart[] = [];
  const L = FORTRESS_LAYOUT;
  const F = FORTRESS_FLOOR_Y;
  const gold = 0xd8a23c;

  // --- Deck rim: outer skirt, hazard plates and edge bollards ---------------
  p.push(ringPart(20.4, 21.0, 0x3a3f47, 0, -0.03, 0, 48));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const c = i % 2 === 0 ? COL.marigold : COL.ink;
    p.push(box(1.5, 0.035, 0.72, c, Math.cos(a) * 19.95, 0.03, Math.sin(a) * 19.95, a + Math.PI / 2));
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    const bx = Math.cos(a) * 20.15, bz = Math.sin(a) * 20.15;
    p.push(cyl(0.06, 0.08, 0.52, COL.slate, bx, 0.26, bz, 8));
    p.push(cyl(0.09, 0.09, 0.06, COL.marigold, bx, 0.03, bz, 8));
  }
  // Deck accent ring around the centre.
  p.push(ringPart(10.3, 10.45, COL.marigold, 0, 0.014, 0, 40));

  // --- Spawn pad (rings) at local (0, 0, 6) ----------------------------------
  const sp = L.spawn;
  p.push(flatCyl(2.3, 2.3, 0.02, 0x2a2e35, sp.x, 0.01, sp.z, 28));
  p.push(flatCyl(2.05, 2.05, 0.026, COL.marigold, sp.x, 0.013, sp.z, 28));
  p.push(flatCyl(1.85, 1.85, 0.032, 0xe7dcc6, sp.x, 0.016, sp.z, 28));
  p.push(flatCyl(1.68, 1.68, 0.036, 0x2a2e35, sp.x, 0.018, sp.z, 28));

  // --- Underside: dark plate, floating rock, smaller chunks ----------------
  p.push(flatCyl(19.9, 19.9, 0.7, 0x2c2a2b, 0, -1.35, 0, 28));
  p.push(cone(16.5, 8.5, 0x453c35, 0, -5.4, 0, 7, Math.PI));
  p.push(cone(3.4, 5.2, 0x3b332d, 9.5, -3.8, 4.5, 6, Math.PI, 0.3));
  p.push(cone(4.2, 6.2, 0x50463d, -8.5, -4.3, -6.0, 6, Math.PI, -0.4));
  p.push(cone(2.8, 5.0, 0x3a322c, 3.5, -7.2, -7.5, 6, Math.PI, 0.2));
  p.push(cone(2.6, 4.2, 0x463d35, -10.5, -3.3, 7.0, 6, Math.PI));
  p.push(cone(2.2, 3.8, 0x3e352f, 2.0, -3.1, 11.0, 6, Math.PI));

  // --- Jet thrusters (visual only, no colliders below the deck) -------------
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const tx = Math.cos(a) * 8.6, tz = Math.sin(a) * 8.6;
    p.push(flatCyl(1.45, 1.45, 0.3, COL.steel, tx, -1.25, tz, 14));
    p.push(cyl(1.0, 1.25, 1.5, 0x3c4149, tx, -2.1, tz, 12));
    p.push(cyl(0.95, 1.3, 0.55, COL.ink, tx, -3.1, tz, 12));
    p.push(cyl(1.32, 1.32, 0.12, COL.marigold, tx, -2.82, tz, 12));
  }

  // --- Brutalist "NULL FRONT" tower -----------------------------------------
  const tx = L.tower.x, tz = L.tower.z;
  p.push(box(6.6, 2.0, 6.6, 0x35383e, tx, 1.0, tz));
  p.push(box(6.8, 0.24, 6.8, 0x24272c, tx, 0.5, tz));
  p.push(box(6.8, 0.24, 6.8, 0x24272c, tx, 1.8, tz));
  p.push(box(5.0, 12.0, 5.0, 0x444952, tx, 8.0, tz)); // y 2..14
  for (const y of [4.0, 7.2, 10.2, 13.2]) p.push(box(5.3, 0.26, 5.3, 0x2e3238, tx, y, tz));
  for (const sx of [-2.3, 2.3]) p.push(box(0.5, 12.0, 0.14, 0x565c66, tx + sx, 8.0, tz + 2.53));
  p.push(box(6.2, 0.9, 6.2, 0x2b2f35, tx, 14.45, tz)); // y 14.0..14.9
  p.push(box(4.2, 0.9, 4.2, 0x3a3f47, tx, 15.23, tz)); // y 14.78..15.68
  p.push(box(4.4, 0.14, 4.4, gold, tx, L.tower.capTop - 0.07, tz)); // top at capTop (15.7)
  // Roof mast + roof dish.
  p.push(cyl(0.08, 0.13, 3.2, COL.slate, tx, L.tower.capTop + 1.6, tz - 0.4, 6));
  p.push(box(0.5, 0.08, 0.08, COL.slate, tx, L.tower.capTop + 2.4, tz - 0.4));
  p.push(...satDishParts(tx - 1.5, L.tower.capTop, tz - 1.0, 0.8, -1.0));
  // Tower facade sign backing.
  p.push(box(4.6, 1.7, 0.12, COL.ink, tx, 12.95, tz + 2.56));
  p.push(box(4.7, 0.07, 0.14, gold, tx, 13.83, tz + 2.56));
  p.push(box(4.7, 0.07, 0.14, gold, tx, 12.07, tz + 2.56));
  // Ticker mounting rings.
  p.push(cyl(3.95, 3.95, 0.07, COL.ink, tx, 7.06, tz, 24));
  p.push(cyl(3.95, 3.95, 0.07, COL.ink, tx, 6.14, tz, 24));

  // --- Eagle pedestal --------------------------------------------------------
  const ex = L.eagle.x, ez = L.eagle.z;
  p.push(box(4.2, 0.6, 4.2, 0x3b3f46, ex, 0.3, ez));
  p.push(box(3.4, 0.8, 3.4, 0x4b5058, ex, 1.0, ez));
  p.push(box(2.6, 1.0, 2.6, 0x5b616a, ex, 1.9, ez));
  p.push(box(3.0, 0.2, 3.0, gold, ex, 2.5, ez));
  p.push(box(3.06, 0.1, 3.06, 0x2e3238, ex, 0.6, ez));
  p.push(box(3.46, 0.1, 3.46, 0x2e3238, ex, 1.4, ez));

  // --- Raised side decks + ramps + rail trims -------------------------------
  const wd = L.westDeck;
  p.push(box(wd.hx * 2, wd.top, wd.hz * 2, 0x5b616a, wd.x, wd.top / 2, wd.z));
  p.push(box(wd.hx * 2 - 0.5, 0.04, wd.hz * 2 - 0.5, 0x7b838d, wd.x, wd.top - 0.02, wd.z));
  p.push(box(wd.hx * 2 + 0.04, 0.16, 0.05, COL.marigold, wd.x, 0.14, wd.z + wd.hz + 0.02));
  p.push(box(0.05, 0.16, wd.hz * 2 + 0.04, COL.marigold, wd.x + wd.hx + 0.02, 0.14, wd.z));
  p.push(box(0.05, 0.16, wd.hz * 2 + 0.04, COL.ink, wd.x + wd.hx + 0.02, 0.34, wd.z));
  const ed = L.eastDeck;
  p.push(box(ed.hx * 2, ed.top, ed.hz * 2, 0x5b616a, ed.x, ed.top / 2, ed.z));
  p.push(box(ed.hx * 2 - 0.5, 0.04, ed.hz * 2 - 0.5, 0x7b838d, ed.x, ed.top - 0.02, ed.z));
  p.push(box(ed.hx * 2 + 0.04, 0.16, 0.05, COL.marigold, ed.x, 0.12, ed.z - ed.hz - 0.02));
  p.push(box(0.05, 0.16, ed.hz * 2 + 0.04, COL.marigold, ed.x - ed.hx - 0.02, 0.12, ed.z));
  p.push(box(0.05, 0.16, ed.hz * 2 + 0.04, COL.ink, ed.x - ed.hx - 0.02, 0.3, ed.z));

  // Ramps: wood wedges matching the stepped colliders.
  for (const [ramp, color, stripe] of [[L.westRamp, 0xa06d3f, COL.marigold], [L.eastRamp, 0x2f7f86, 0xefe9dc]] as const) {
    const zc = ramp.zLow - ramp.depth / 2;
    p.push(wedgePart(ramp.width, ramp.height, ramp.depth, color, ramp.x, 0, zc, 0));
    const theta = Math.atan2(ramp.height, ramp.depth);
    const slopeLen = Math.hypot(ramp.height, ramp.depth);
    const nx = ramp.depth / slopeLen, ny = ramp.height / slopeLen;
    p.push(box(ramp.width * 0.28, 0.04, slopeLen * 0.78, stripe, ramp.x, ramp.height / 2 + ny * 0.015, zc + nx * 0.015, 0, theta));
    for (const side of [-1, 1]) {
      p.push(box(0.12, 0.1, slopeLen * 0.9, COL.ink, ramp.x + side * (ramp.width / 2 + 0.02), ramp.height / 2, zc, 0, theta));
    }
  }

  // Rails: pipes + posts + base plates.
  const railColors = [COL.coral, COL.cyanGlow, COL.marigold];
  L.rails.forEach((rl, idx) => {
    const alongX = Math.abs(rl.x2 - rl.x1) >= Math.abs(rl.z2 - rl.z1);
    const cx = (rl.x1 + rl.x2) / 2, cz = (rl.z1 + rl.z2) / 2;
    const len = alongX ? Math.abs(rl.x2 - rl.x1) : Math.abs(rl.z2 - rl.z1);
    const barY = rl.top - 0.055;
    const rColor = railColors[idx % railColors.length];
    p.push(cyl(0.055, 0.055, len, rColor, cx, barY, cz, 10, alongX ? 0 : Math.PI / 2, 0, alongX ? Math.PI / 2 : 0));
    for (const end of [-1, 1]) {
      const ex = alongX ? cx + end * (len / 2 + 0.03) : cx;
      const ez = alongX ? cz : cz + end * (len / 2 + 0.03);
      p.push(cyl(0.085, 0.085, 0.12, COL.ink, ex, barY, ez, 8, alongX ? 0 : Math.PI / 2, 0, alongX ? Math.PI / 2 : 0));
    }
    for (const t of alongX ? [-0.36, 0, 0.36] : [-0.36, 0, 0.36]) {
      const px = alongX ? cx + len * t : cx;
      const pz = alongX ? cz : cz + len * t;
      p.push(cyl(0.04, 0.048, rl.top - 0.1, COL.slate, px, (rl.top - 0.1) / 2, pz, 8));
      p.push(flatCyl(0.16, 0.16, 0.035, COL.ink, px, 0.018, pz, 10));
    }
  });

  // Ledges.
  const ledgeCols: Array<[number, number]> = [[0xcfc4ad, 0xe6dcc8], [0xa06d3f, 0xd2a66b]];
  L.ledges.forEach((lg, i) => {
    const [bodyCol, topCol] = ledgeCols[i % ledgeCols.length];
    const bodyH = lg.top - 0.06;
    p.push(box(lg.hx * 2, bodyH, lg.hz * 2, bodyCol, lg.x, bodyH / 2, lg.z, lg.ry));
    p.push(box(lg.hx * 2 + 0.06, 0.06, lg.hz * 2 + 0.06, topCol, lg.x, lg.top - 0.03, lg.z, lg.ry));
    p.push(box(lg.hx * 2 + 0.08, 0.035, lg.hz * 2 + 0.08, COL.steel, lg.x, lg.top - 0.02, lg.z, lg.ry));
  });

  // Pylons with gold caps.
  for (const py of L.pylons) {
    p.push(box(1.8, 3.9, 1.8, 0x3c4149, py.x, 1.95, py.z));
    p.push(box(1.84, 0.18, 1.84, 0x2a2e35, py.x, 0.3, py.z));
    p.push(box(1.84, 0.18, 1.84, 0x2a2e35, py.x, 2.3, py.z));
    p.push(box(2.1, 0.3, 2.1, gold, py.x, 4.05, py.z));
    // Banner plate facing centre.
    p.push(box(1.2, 1.7, 0.06, COL.ink, py.x, 2.4, py.z + 0.93));
    p.push(box(0.8, 0.2, 0.02, COL.coral, py.x, 2.9, py.z + 0.97));
    p.push(box(0.56, 0.14, 0.02, COL.cream, py.x, 2.55, py.z + 0.97));
    p.push(box(0.36, 0.12, 0.02, COL.marigold, py.x, 2.25, py.z + 0.97));
  }

  // Dish pedestal + big dish on the west side.
  const dp = L.dishPedestal;
  p.push(box(dp.half * 2, dp.top, dp.half * 2, 0x50555d, dp.x, dp.top / 2, dp.z));
  p.push(box(dp.half * 2 + 0.12, 0.16, dp.half * 2 + 0.12, COL.marigold, dp.x, dp.top + 0.02, dp.z));
  p.push(...satDishParts(dp.x, dp.top, dp.z, 1.6, -0.95));

  // Standalone billboard frame + posts on the east side.
  const bb = L.billboard;
  p.push(box(8.0, 4.2, 0.35, 0x2a2d33, bb.x, 6.6, bb.z));
  p.push(box(8.2, 0.16, 0.42, COL.marigold, bb.x, 8.68, bb.z));
  p.push(box(8.2, 0.16, 0.42, COL.marigold, bb.x, 4.52, bb.z));
  for (const pz of bb.postZ) {
    p.push(box(0.32, 7.2, 0.32, COL.slate, bb.x, 3.6, pz));
    p.push(box(0.7, 0.24, 0.7, 0x2a2e35, bb.x, 0.12, pz));
  }
  p.push(box(0.16, 0.16, 4.4, COL.slate, bb.x, 2.0, bb.z));
  p.push(box(0.16, 0.16, 4.4, COL.slate, bb.x, 3.2, bb.z));

  // Flag poles.
  const flagPoles: Array<[number, number, number]> = [[8.5, 9.5, 5.2], [-11.8, -4.0, 5.0], [3.5, 13.5, 4.8]];
  for (const [fx, fz, fh] of flagPoles) {
    p.push(cyl(0.07, 0.1, fh, COL.steel, fx, fh / 2, fz, 8));
    p.push(sph(0.11, COL.gold, fx, fh + 0.06, fz, 1, 1, 1, 8));
    p.push(cyl(0.2, 0.24, 0.14, COL.slate, fx, 0.07, fz, 8));
  }

  void F;
  return p;
}

function buildFortressGoldParts(): ColorPart[] {
  const p: ColorPart[] = [];
  const ex = FORTRESS_LAYOUT.eagle.x, ez = FORTRESS_LAYOUT.eagle.z;
  const G = COL.gold, GL = COL.goldLight, GD = COL.goldDark;
  // Body / chest / neck / head (pedestal top is y=2.6).
  p.push(sph(0.95, G, ex, 4.1, ez, 0.85, 1.35, 0.9, 12));
  p.push(sph(0.62, GL, ex, 4.3, ez + 0.55, 0.9, 1.1, 0.7, 10));
  p.push(cyl(0.34, 0.46, 0.8, G, ex, 5.2, ez + 0.28, 10, 0.3));
  p.push(sph(0.46, GL, ex, 5.68, ez + 0.58, 1, 0.95, 1.05, 10));
  p.push(cone(0.16, 0.52, 0xe08a2e, ex, 5.62, ez + 1.08, 8, Math.PI / 2 + 0.2));
  // Brow tufts.
  p.push(box(0.14, 0.12, 0.4, G, ex - 0.28, 5.9, ez + 0.5));
  p.push(box(0.14, 0.12, 0.4, G, ex + 0.28, 5.9, ez + 0.5));
  // Spread wings (right + left).
  for (const side of [-1, 1]) {
    const s = side;
    p.push(box(3.0, 0.3, 1.05, G, ex + s * 1.55, 5.02, ez, 0, 0, s * 0.5));
    p.push(box(2.3, 0.26, 0.9, GL, ex + s * 3.3, 5.95, ez, 0, 0, s * 0.22));
    const feathers: Array<[number, number, number]> = [
      [1.4, 1.15, G],
      [2.0, 1.3, GD],
      [2.7, 1.45, G],
      [3.5, 1.55, GL],
    ];
    for (const [fx, fy, fc] of feathers) {
      p.push(box(0.3, 1.25, 0.14, fc, ex + s * fx, fy, ez, 0, 0, s * 0.28));
    }
  }
  // Tail feathers.
  p.push(box(0.34, 1.5, 0.18, G, ex - 0.45, 3.15, ez - 0.62, 0, 0.35));
  p.push(box(0.34, 1.6, 0.18, GD, ex, 3.02, ez - 0.75, 0, 0.35));
  p.push(box(0.34, 1.5, 0.18, G, ex + 0.45, 3.15, ez - 0.62, 0, 0.35));
  // Talons gripping the pedestal.
  p.push(box(0.3, 0.22, 0.56, GD, ex - 0.45, 2.71, ez + 0.2));
  p.push(box(0.3, 0.22, 0.56, GD, ex + 0.45, 2.71, ez + 0.2));
  p.push(box(0.26, 0.2, 0.5, G, ex - 0.45, 2.7, ez - 0.2));
  p.push(box(0.26, 0.2, 0.5, G, ex + 0.45, 2.7, ez - 0.2));
  return p;
}

function buildFortressGlowParts(): ColorPart[] {
  const p: ColorPart[] = [];
  const L = FORTRESS_LAYOUT;
  const cx = FORTRESS_ARENA_CENTER.x, cz = FORTRESS_ARENA_CENTER.z, F = FORTRESS_FLOOR_Y;

  // Edge bollard caps.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    p.push(box(0.12, 0.1, 0.12, i % 2 === 0 ? FORTRESS_GLOW_CYAN : 0xffd166, Math.cos(a) * 20.15, 0.57, Math.sin(a) * 20.15, -a));
  }

  // Spawn pad ring + north-pointing arrows.
  const sp = L.spawn;
  p.push(ringPart(1.78, 1.98, FORTRESS_GLOW_CYAN, sp.x, 0.05, sp.z, 32));
  const arrowZ = [sp.z - 2.6, sp.z - 4.1, sp.z - 5.6];
  arrowZ.forEach((az, i) => {
    chevronParts(p, sp.x, 0.06, az, 0, -1, 0.95, 0.7, 0.17, 0.035, i % 2 === 0 ? FORTRESS_GLOW_CYAN : 0xffd166);
  });

  // Tower window slits (south face) + base row.
  const tx = L.tower.x, tz = L.tower.z;
  for (let i = 0; i < 5; i++) {
    p.push(box(0.42, 0.22, 0.05, 0xffd98a, tx - 2.4 + i * 1.2, 1.12, tz + L.tower.baseHalf + 0.03));
  }
  const rows: Array<[number, number[]]> = [
    [4.5, [0xffdf9a, 0xffdf9a, FORTRESS_GLOW_CYAN, 0xffdf9a, 0xffdf9a]],
    [8.7, [0xffdf9a, 0x3e4650, 0xffdf9a, 0xffdf9a, FORTRESS_GLOW_CYAN]],
    [11.15, [FORTRESS_GLOW_CYAN, 0xffdf9a, 0xffdf9a, 0xff6b8a, 0xffdf9a]],
  ];
  for (const [ry, cols] of rows) {
    cols.forEach((c, i) => {
      p.push(box(0.34, 0.85, 0.05, c, tx - 1.8 + i * 0.9, ry, tz + L.tower.shaftHalf + 0.035));
    });
  }
  // Side window strip on the east face of the shaft.
  for (let i = 0; i < 3; i++) p.push(box(0.05, 0.7, 0.3, FORTRESS_GLOW_CYAN, tx + L.tower.shaftHalf + 0.035, 8.7, tz - 1.2 + i * 1.2));

  // Rooftop neon crown + mast beacon.
  const capTop = L.tower.capTop;
  p.push(box(4.4, 0.1, 0.1, FORTRESS_GLOW_CYAN, tx, capTop + 0.08, tz + 2.22));
  p.push(box(4.4, 0.1, 0.1, FORTRESS_GLOW_CYAN, tx, capTop + 0.08, tz - 2.22));
  p.push(box(0.1, 0.1, 4.4, COL.pinkGlow, tx - 2.22, capTop + 0.08, tz));
  p.push(box(0.1, 0.1, 4.4, COL.pinkGlow, tx + 2.22, capTop + 0.08, tz));
  p.push(box(0.26, 0.26, 0.26, 0xff4040, tx, capTop + 3.3, tz - 0.4));

  // Eagle eyes.
  const ex = L.eagle.x, ez = L.eagle.z;
  p.push(box(0.1, 0.075, 0.06, FORTRESS_GLOW_CYAN, ex - 0.22, 5.78, ez + 1.0));
  p.push(box(0.1, 0.075, 0.06, FORTRESS_GLOW_CYAN, ex + 0.22, 5.78, ez + 1.0));

  // Pylon beacons.
  for (const py of L.pylons) p.push(box(0.32, 0.2, 0.32, 0xff4040, py.x, 4.32, py.z));

  // Thruster flames (apex down).
  for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const fx = Math.cos(a) * 8.6, fz = Math.sin(a) * 8.6;
    p.push(cone(0.85, 1.7, FORTRESS_GLOW_CYAN, fx, -4.15, fz, 10, Math.PI));
    p.push(cone(0.42, 1.0, 0xffffff, fx, -3.95, fz, 8, Math.PI));
  }

  // Dish feed tips.
  const dp = L.dishPedestal;
  p.push(box(0.18, 0.18, 0.18, FORTRESS_GLOW_CYAN, dp.x, dp.top + 2.5 * 1.6, dp.z + 0.56 * 1.6));
  p.push(box(0.12, 0.12, 0.12, FORTRESS_GLOW_CYAN, tx - 1.5, capTop + 2.5 * 0.8, tz - 1.0 + 0.56 * 0.8));

  // Rail LED strips.
  const railCols = [FORTRESS_GLOW_CYAN, COL.pinkGlow, 0xffd166];
  L.rails.forEach((rl, idx) => {
    const alongX = Math.abs(rl.x2 - rl.x1) >= Math.abs(rl.z2 - rl.z1);
    const rcx = (rl.x1 + rl.x2) / 2, rcz = (rl.z1 + rl.z2) / 2;
    const len = (alongX ? Math.abs(rl.x2 - rl.x1) : Math.abs(rl.z2 - rl.z1)) * 0.82;
    p.push(box(alongX ? len : 0.035, 0.035, alongX ? 0.035 : len, railCols[idx % railCols.length], rcx, rl.top - 0.15, rcz));
  });

  // Raised deck edge strips.
  const wd = L.westDeck, ed = L.eastDeck;
  p.push(box(wd.hx * 2 - 0.2, 0.06, 0.06, FORTRESS_GLOW_CYAN, wd.x, wd.top - 0.07, wd.z + wd.hz + 0.055));
  p.push(box(ed.hx * 2 - 0.2, 0.06, 0.06, COL.pinkGlow, ed.x, ed.top - 0.07, ed.z - ed.hz - 0.055));

  // Billboard underglow + tower facade accent bars.
  p.push(box(7.6, 0.07, 0.07, 0xffd166, L.billboard.x, 4.4, L.billboard.z + 0.21));
  void cx; void cz; void F;
  return p;
}

// ---------------------------------------------------------------------------
// Canonical fortress spawn
// ---------------------------------------------------------------------------

/** Default fortress spawn: on the spawn pad, 6 m south of FORTRESS_ARENA_CENTER at floor height. */
export function getFortressSpawnPosition(): Vec3 {
  return {
    x: FORTRESS_ARENA_CENTER.x,
    y: FORTRESS_FLOOR_Y,
    z: FORTRESS_ARENA_CENTER.z + FORTRESS_SPAWN_Z_OFFSET,
  };
}

// ---------------------------------------------------------------------------
// DestructibleScenery
// ---------------------------------------------------------------------------

export type DestructibleKind = (typeof DESTRUCTIBLE_KINDS)[number];

export interface DestructibleSnapshot {
  id: string;
  kind: DestructibleKind;
  position: Vec3;
  health: number;
  maxHealth: number;
  alive: boolean;
  score: number;
}

interface DestructibleKindDef {
  radius: number;
  health: number;
  score: number;
  chunks: number;
  spawnHeight: number;
  colors: readonly number[];
}

const DESTRUCTIBLE_DEFS: Record<DestructibleKind, DestructibleKindDef> = {
  crate: { radius: 0.7, health: 35, score: 25, chunks: 10, spawnHeight: 0.5, colors: [0xd09a52, 0x6b4526, 0xffd166, 0xd23d32] },
  barricade: { radius: 1.0, health: 45, score: 40, chunks: 11, spawnHeight: 0.6, colors: [0xd63a2f, 0x1f2126, 0xf2e6cf, 0xf6c445] },
  speaker: { radius: 0.9, health: 55, score: 60, chunks: 11, spawnHeight: 0.9, colors: [0x2b2e34, 0xd23d32, 0xf2e6cf, 0x9aa3ab] },
  billboard: { radius: 1.2, health: 70, score: 80, chunks: 12, spawnHeight: 1.2, colors: [0xf5ead6, 0xd23d32, 0x4b525b, 0x1f2126] },
};

const MAX_DEBRIS = 192;
const DEBRIS_GRAVITY = 18;
const DESTRUCTIBLE_HIT_FLASH_TIME = 0.16;

function buildCrateGeometry(): THREE.BufferGeometry {
  const p: ColorPart[] = [];
  p.push(box(0.9, 0.9, 0.9, 0xd09a52, 0, 0.45, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(box(0.11, 0.94, 0.11, 0x6b4526, sx * 0.41, 0.45, sz * 0.41));
  p.push(box(0.94, 0.1, 0.94, 0x6b4526, 0, 0.86, 0));
  p.push(box(0.94, 0.1, 0.94, 0x6b4526, 0, 0.05, 0));
  p.push(box(1.04, 0.09, 0.05, 0x6b4526, 0, 0.45, -0.47, 0, 0, 0.78));
  p.push(box(1.04, 0.09, 0.05, 0x6b4526, 0, 0.45, 0.47, 0, 0, -0.78));
  p.push({ geometry: starGeometry(0.3, 0.125, 0.05), color: 0xffd166, x: 0, y: 0.47, z: -0.5 });
  p.push({ geometry: starGeometry(0.3, 0.125, 0.05), color: 0xffd166, x: 0, y: 0.47, z: 0.45 });
  p.push({ geometry: starGeometry(0.26, 0.11, 0.04), color: 0xffd166, x: 0, y: 0.925, z: 0.02, rx: -Math.PI / 2 });
  p.push(box(0.62, 0.07, 0.06, 0xd23d32, 0, 0.2, -0.475));
  p.push(box(0.62, 0.07, 0.06, 0xd23d32, 0, 0.2, 0.475));
  return mergeColoredParts(p);
}

function buildBarricadeGeometry(): THREE.BufferGeometry {
  const p: ColorPart[] = [];
  const W = 1.9;
  for (const sx of [-0.72, 0.72]) {
    p.push(box(0.1, 1.15, 0.08, 0x1f2126, sx, 0.52, -0.2, 0, 0.28));
    p.push(box(0.1, 1.15, 0.08, 0x1f2126, sx, 0.52, 0.2, 0, -0.28));
    p.push(box(0.14, 0.07, 0.66, 0x1f2126, sx, 0.06, 0));
  }
  for (const y of [0.82, 0.48]) {
    const n = 8;
    const segW = W / n;
    for (let i = 0; i < n; i++) {
      const c = i % 2 === 0 ? 0xd63a2f : 0x1f2126;
      p.push(box(segW + 0.006, 0.24, 0.09, c, -W / 2 + segW / 2 + i * segW, y, -0.16, 0, 0.18));
    }
  }
  p.push(box(0.8, 0.2, 0.07, 0xf2e6cf, 0, 1.1, -0.05));
  p.push(box(0.6, 0.055, 0.025, 0x1f2126, 0, 1.13, -0.095));
  p.push(box(0.42, 0.045, 0.025, 0xd63a2f, 0, 1.06, -0.095));
  for (const sx of [-0.72, 0.72]) {
    p.push(cyl(0.065, 0.065, 0.03, 0x1f2126, sx, 1.13, -0.03, 8));
    p.push(cyl(0.07, 0.09, 0.09, 0xf6c445, sx, 1.19, -0.03, 10));
  }
  return mergeColoredParts(p);
}

function buildSpeakerGeometry(): THREE.BufferGeometry {
  const p: ColorPart[] = [];
  // Stacked cabinets.
  p.push(box(0.72, 0.56, 0.62, 0x2b2e34, 0, 0.28, 0));
  p.push(box(0.56, 0.42, 0.5, 0x353941, 0, 0.8, 0));
  p.push(cyl(0.19, 0.19, 0.06, 0xd23d32, 0, 0.3, -0.32, 14, Math.PI / 2));
  p.push(cyl(0.08, 0.08, 0.07, 0xf2e6cf, 0, 0.3, -0.34, 10, Math.PI / 2));
  p.push(cyl(0.13, 0.13, 0.06, 0x9aa3ab, 0, 0.8, -0.27, 12, Math.PI / 2));
  p.push(box(0.76, 0.07, 0.66, 0x1f2126, 0, 0.04, 0));
  // Pole + horn.
  p.push(cyl(0.05, 0.06, 0.75, 0x9aa3ab, 0, 1.36, 0.02, 8));
  p.push(cyl(0.11, 0.11, 0.3, 0x2b2e34, 0, 1.72, 0.0, 10, -0.6));
  p.push(cyl(0.46, 0.13, 0.62, 0xf2e6cf, 0, 1.95, -0.16, 14, -0.6));
  p.push(cyl(0.25, 0.2, 0.16, 0xd23d32, 0, 2.05, -0.225, 14, -0.6));
  p.push(cyl(0.48, 0.48, 0.06, 0xd23d32, 0, 2.2, -0.34, 14, -0.6));
  p.push(cyl(0.37, 0.37, 0.035, 0x1f2126, 0, 2.235, -0.365, 14, -0.6));
  // Side megaphone + flags + antenna.
  p.push(cyl(0.16, 0.055, 0.3, 0xd23d32, 0.36, 1.2, -0.2, 10, -1.05));
  p.push(cyl(0.012, 0.012, 0.55, 0x9aa3ab, -0.3, 1.65, 0.05, 5));
  p.push(box(0.22, 0.14, 0.03, 0xf2e6cf, -0.42, 1.84, 0.05));
  p.push(box(0.2, 0.05, 0.03, 0x1f2126, -0.42, 1.84, 0.05));
  p.push(box(0.3, 0.1, 0.04, 0x1f2126, 0, 0.62, -0.32));
  p.push(box(0.22, 0.06, 0.045, 0xf6c445, 0, 0.62, -0.325));
  return mergeColoredParts(p);
}

function buildBillboardGeometry(): THREE.BufferGeometry {
  const p: ColorPart[] = [];
  for (const sx of [-0.72, 0.72]) {
    p.push(box(0.11, 1.55, 0.11, 0x4b525b, sx, 0.775, 0));
    p.push(box(0.32, 0.08, 0.32, 0x22242a, sx, 0.04, 0));
  }
  p.push(box(1.9, 1.0, 0.1, 0xf5ead6, 0, 1.72, 0));
  p.push(box(1.98, 0.08, 0.12, 0xd23d32, 0, 2.22, 0));
  p.push(box(1.98, 0.08, 0.12, 0xd23d32, 0, 1.22, 0));
  for (const sx of [-0.94, 0.94]) p.push(box(0.08, 1.0, 0.12, 0xd23d32, sx, 1.72, 0));
  // Prohibition ring (left) + diagonal slash + crossed-out skateboard icon.
  const cx = -0.52, cy = 1.72, r = 0.3;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    p.push(box(0.16, 0.07, 0.05, 0xd23d32, cx + Math.cos(a) * r, cy + Math.sin(a) * r, -0.065, 0, 0, a + Math.PI / 2));
  }
  p.push(box(0.56, 0.07, 0.055, 0xd23d32, cx, cy, -0.072, 0, 0, Math.PI / 4));
  p.push(box(0.36, 0.07, 0.045, 0x22242a, cx, cy, -0.048));
  p.push(cyl(0.045, 0.045, 0.045, 0x22242a, cx - 0.18, cy, -0.048, 8, Math.PI / 2));
  p.push(cyl(0.045, 0.045, 0.045, 0x22242a, cx + 0.18, cy, -0.048, 8, Math.PI / 2));
  // "NO SKATING" text bars on the right.
  const tx = 0.42;
  p.push(box(0.72, 0.17, 0.06, 0x22242a, tx, 1.95, -0.06));
  p.push(box(0.62, 0.15, 0.06, 0x22242a, tx - 0.04, 1.7, -0.06));
  p.push(box(0.44, 0.055, 0.06, 0xd23d32, tx, 1.42, -0.06));
  p.push(box(0.3, 0.045, 0.06, 0x22242a, tx + 0.05, 1.31, -0.06));
  // Cross brace behind the panel.
  p.push(box(1.5, 0.07, 0.06, 0x4b525b, 0, 1.08, 0.02));
  return mergeColoredParts(p);
}

interface DestructibleEntity {
  id: string;
  kind: DestructibleKind;
  index: number;
  pos: THREE.Vector3;
  radius: number;
  health: number;
  maxHealth: number;
  alive: boolean;
  score: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  flash: number;
  seed: number;
}

interface DebrisChunk {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  rot: THREE.Vector3;
  scale: THREE.Vector3;
  size: number;
  age: number;
  ttl: number;
  floorY: number;
  bounces: number;
}

type SpawnDefinition =
  | { type: 'arena'; arena: ArenaDefinition }
  | { type: 'set'; districtId: string; center: Vec3; count: number };

function cloneMinimalArena(arena: ArenaDefinition): ArenaDefinition {
  const src = arena ?? ({} as ArenaDefinition);
  const center = isFiniteVec3(src.center) ? { ...src.center } : { x: 0, y: 0, z: 0 };
  const clampVec = (v: Vec3): Vec3 => (isFiniteVec3(v) ? { ...v } : { x: 0, y: 0, z: 0 });
  return {
    id: typeof src.id === 'string' && src.id ? src.id : 'arena',
    name: typeof src.name === 'string' ? src.name : '',
    center,
    radius: isFiniteNumber(src.radius) && src.radius > 0 ? src.radius : 0,
    floorY: isFiniteNumber(src.floorY) ? src.floorY : center.y,
    districtId: src.districtId,
    preset: src.preset ?? 'open',
    playerSpawn: clampVec(src.playerSpawn),
    enemySpawns: Array.isArray(src.enemySpawns) ? src.enemySpawns.filter(isFiniteVec3).map((v) => ({ ...v })) : [],
    collectibleSpawns: Array.isArray(src.collectibleSpawns) ? src.collectibleSpawns.filter(isFiniteVec3).map((v) => ({ ...v })) : [],
    platforms: Array.isArray(src.platforms) ? src.platforms.map((pl) => ({ offset: { ...pl.offset }, size: { ...pl.size }, kind: pl.kind })) : undefined,
  };
}

/** True when a fortress-local point (x,z) with clearance r hits a solid fortress structure. */
function collidesFortressObstacle(lx: number, lz: number, r: number): boolean {
  const L = FORTRESS_LAYOUT;
  const hitBox = (x: number, z: number, hx: number, hz: number): boolean =>
    Math.abs(lx - x) <= hx + r && Math.abs(lz - z) <= hz + r;
  if (hitBox(L.tower.x, L.tower.z, L.tower.baseHalf, L.tower.baseHalf)) return true;
  if (hitBox(L.eagle.x, L.eagle.z, L.eagle.half, L.eagle.half)) return true;
  if (hitBox(L.westDeck.x, L.westDeck.z, L.westDeck.hx, L.westDeck.hz)) return true;
  if (hitBox(L.eastDeck.x, L.eastDeck.z, L.eastDeck.hx, L.eastDeck.hz)) return true;
  for (const py of L.pylons) if (hitBox(py.x, py.z, 0.95, 0.95)) return true;
  if (hitBox(L.dishPedestal.x, L.dishPedestal.z, 1.0, 1.0)) return true;
  for (const bp of L.billboard.postZ) if (hitBox(L.billboard.x, bp, 0.25, 0.25)) return true;
  if (hitBox(L.westRamp.x, L.westRamp.zLow - L.westRamp.depth / 2, L.westRamp.width / 2, L.westRamp.depth / 2)) return true;
  if (hitBox(L.eastRamp.x, L.eastRamp.zLow - L.eastRamp.depth / 2, L.eastRamp.width / 2, L.eastRamp.depth / 2)) return true;
  for (const lg of L.ledges) {
    const hx = lg.ry === 0 ? lg.hx : Math.abs(Math.cos(lg.ry)) * lg.hx + Math.abs(Math.sin(lg.ry)) * lg.hz;
    const hz = lg.ry === 0 ? lg.hz : Math.abs(Math.sin(lg.ry)) * lg.hx + Math.abs(Math.cos(lg.ry)) * lg.hz;
    if (hitBox(lg.x, lg.z, hx, hz)) return true;
  }
  return false;
}

/**
 * Satirical, non-graphic destructible propaganda props placed around arenas.
 * Static and non-blocking until damaged; destruction emits deterministic
 * ballistic debris chunks and returns a score value.
 */
export class DestructibleScenery {
  readonly group = new THREE.Group();

  private readonly entities: DestructibleEntity[] = [];
  private readonly entityMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly kindGeometries: Record<DestructibleKind, THREE.BufferGeometry>;
  private readonly debrisGeometry: THREE.BufferGeometry;
  private readonly debrisMaterial: THREE.MeshStandardMaterial;
  private debrisMesh: THREE.InstancedMesh | null = null;
  private readonly debris: DebrisChunk[] = [];
  private readonly debrisMax: number = MAX_DEBRIS;
  private activeDebris = 0;
  private debrisCursor = 0;
  private setDef: SpawnDefinition | null = null;
  private disposed = false;
  private debrisDirty = false;

  private readonly _p = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _e = new THREE.Euler();
  private readonly _s = new THREE.Vector3();
  private readonly _m = new THREE.Matrix4();
  private readonly _c = new THREE.Color();
  private readonly _zeroM = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(options: { scene?: THREE.Scene } = {}) {
    this.group.name = 'operation:destructibles';
    this.kindGeometries = {
      crate: buildCrateGeometry(),
      barricade: buildBarricadeGeometry(),
      speaker: buildSpeakerGeometry(),
      billboard: buildBillboardGeometry(),
    };
    this.debrisGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.12 });
    for (let i = 0; i < this.debrisMax; i++) {
      this.debris.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        size: 0.15,
        age: 0,
        ttl: 2.4,
        floorY: 0,
        bounces: 0,
      });
    }
    if (options.scene) options.scene.add(this.group);
  }

  // --- Spawning --------------------------------------------------------------

  /**
   * Spawn a deterministic mission set around the arena edge, enemy spawns and
   * collectibles. Positions stay inside `radius - 3`, at least 3 m clear of the
   * player spawn, and never overlap each other. Replaces any previous set.
   */
  spawnArenaSet(arena: ArenaDefinition): number {
    if (this.disposed || !arena) return 0;
    const def: SpawnDefinition = { type: 'arena', arena: cloneMinimalArena(arena) };
    this.clear();
    const a = def.arena;
    const cx = a.center.x, cz = a.center.z, floorY = a.floorY;
    const R = isFiniteNumber(a.radius) && a.radius > 0 ? a.radius : 0;
    if (R < 4) {
      this.setDef = def;
      return 0;
    }
    const placeR = R - 3;
    const seedKey = `${a.id}|${a.preset}|${R}`;
    const seed = hashString(seedKey);
    const rng = mulberry32(seed);
    const target = clamp(Math.round(R * 0.5), 4, 12);
    const edgeCount = clamp(Math.round(R * 0.3), 4, 8);
    const kindShift = Math.floor(rng() * 4);
    const angle0 = rng() * Math.PI * 2;
    const isFortress = a.preset === 'fortress';

    const toWorld = (local: Vec3): Vec3 => ({ x: cx + local.x, y: floorY + local.y, z: cz + local.z });
    const playerWorld = toWorld(a.playerSpawn);
    const enemyWorlds = a.enemySpawns.map(toWorld);
    const collectibleWorlds = (a.collectibleSpawns ?? []).map(toWorld);
    const key = typeof a.id === 'string' && a.id ? a.id : 'arena';

    interface Candidate { x: number; z: number; }
    const candidates: Candidate[] = [];
    // 1. Arena edge ring.
    for (let i = 0; i < edgeCount; i++) {
      const ang = angle0 + (i / edgeCount) * Math.PI * 2 + (rng() - 0.5) * 0.18;
      const rr = placeR * (0.9 + rng() * 0.06);
      candidates.push({ x: cx + Math.cos(ang) * rr, z: cz + Math.sin(ang) * rr });
    }
    // 2. Around enemy spawns.
    for (let i = 0; i < enemyWorlds.length; i++) {
      const e = enemyWorlds[i];
      const relX = e.x - cx, relZ = e.z - cz;
      const d = Math.hypot(relX, relZ);
      const dirX = d > 0.5 ? -relX / d : Math.cos(i * 1.7);
      const dirZ = d > 0.5 ? -relZ / d : Math.sin(i * 1.7);
      const ang = (rng() - 0.5) * 1.4;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const ox = (dirX * ca - dirZ * sa) * 2.2;
      const oz = (dirX * sa + dirZ * ca) * 2.2;
      candidates.push({ x: e.x + ox, z: e.z + oz });
    }
    // 3. Near collectibles.
    for (let i = 0; i < collectibleWorlds.length; i++) {
      const c = collectibleWorlds[i];
      const ang = rng() * Math.PI * 2;
      candidates.push({ x: c.x + Math.cos(ang) * 1.6, z: c.z + Math.sin(ang) * 1.6 });
    }
    // 4. Inner ring to fill the target count.
    const innerCount = Math.max(0, target - edgeCount);
    for (let i = 0; i < innerCount + 6 && candidates.length < 48; i++) {
      const ang = angle0 + 0.37 + (i / Math.max(1, innerCount)) * Math.PI * 2;
      const rr = placeR * (0.56 + (rng() - 0.5) * 0.08);
      candidates.push({ x: cx + Math.cos(ang) * rr, z: cz + Math.sin(ang) * rr });
    }

    let accepted = 0;
    for (const cand of candidates) {
      if (accepted >= target || accepted >= MAX_DESTRUCTIBLES) break;
      if (!Number.isFinite(cand.x) || !Number.isFinite(cand.z)) continue;
      const dxC = cand.x - cx, dzC = cand.z - cz;
      if (Math.hypot(dxC, dzC) > placeR + 1e-6) continue;
      // Keep the garage hub clear if the arena overlaps it.
      if (Math.abs(cand.x - GARAGE_CENTER.x) <= GARAGE_HALF_EXTENTS.x + 1.5 &&
          Math.abs(cand.z - GARAGE_CENTER.z) <= GARAGE_HALF_EXTENTS.z + 1.5) continue;
      // Avoid fortress structures when the arena sits on the floating deck.
      if (isFortress) {
        const lx = cand.x - FORTRESS_ARENA_CENTER.x;
        const lz = cand.z - FORTRESS_ARENA_CENTER.z;
        if (Math.hypot(lx, lz) > FORTRESS_RADIUS - 2.4) continue;
        if (collidesFortressObstacle(lx, lz, 1.25)) continue;
      }
      const kind = DESTRUCTIBLE_KINDS[(accepted + kindShift) % DESTRUCTIBLE_KINDS.length];
      const def2 = DESTRUCTIBLE_DEFS[kind];
      // Never within 3 m of the player spawn.
      if (Math.hypot(cand.x - playerWorld.x, cand.z - playerWorld.z) < 3.0 + def2.radius * 0.25) continue;
      let overlaps = false;
      for (const e of this.entities) {
        const minDist = e.radius + def2.radius + 0.35;
        if (Math.hypot(cand.x - e.pos.x, cand.z - e.pos.z) < minDist) { overlaps = true; break; }
      }
      if (overlaps) continue;
      const index = this.entities.length;
      const id = `${key}:d${index}`;
      const yaw = rng() * Math.PI * 2;
      this.spawnEntity(kind, id, index, { x: cand.x, y: floorY, z: cand.z }, yaw, hashString(`${seedKey}|${index}`) >>> 0);
      accepted++;
      this.setDef = def;
    }
    this.setDef = def;
    this.ensureDebrisMesh();
    this.refreshDebrisMesh();
    return accepted;
  }

  /** Spawn a deterministic ring set around `center` (district free-roam dressing). */
  spawnSet(districtId: string, center: Vec3, count = 6): number {
    if (this.disposed || !isFiniteVec3(center)) return 0;
    const safeCount = clamp(Number.isFinite(count) ? Math.floor(count) : 6, 0, MAX_DESTRUCTIBLES);
    const safeKey = typeof districtId === 'string' && districtId ? districtId : 'district';
    const def: SpawnDefinition = { type: 'set', districtId: safeKey, center: { ...center }, count: safeCount };
    this.clear();
    this.setDef = def;
    if (safeCount <= 0) return 0;
    const seedKey = `${safeKey}|${safeCount}|${center.x}|${center.y}|${center.z}`;
    const rng = mulberry32(hashString(seedKey));
    const ringR = clamp((safeCount * 2.75 * 1.38) / (Math.PI * 2), 2.6, 14);
    const angle0 = rng() * Math.PI * 2;
    const kindShift = Math.floor(rng() * 4);
    for (let i = 0; i < safeCount; i++) {
      const ang = angle0 + (i / safeCount) * Math.PI * 2;
      const rr = ringR + (rng() - 0.5) * 0.5;
      const kind = DESTRUCTIBLE_KINDS[(i + kindShift) % DESTRUCTIBLE_KINDS.length];
      const id = `${safeKey}:d${i}`;
      const x = center.x + Math.cos(ang) * rr;
      const z = center.z + Math.sin(ang) * rr;
      this.spawnEntity(kind, id, i, { x, y: center.y, z }, -ang + Math.PI / 2, hashString(`${seedKey}|${i}`) >>> 0);
    }
    this.ensureDebrisMesh();
    this.refreshDebrisMesh();
    return safeCount;
  }

  private spawnEntity(kind: DestructibleKind, id: string, index: number, position: Vec3, yaw: number, seed: number): void {
    const def = DESTRUCTIBLE_DEFS[kind];
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.16,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    const mesh = new THREE.Mesh(this.kindGeometries[kind], material);
    mesh.name = `destructible:${id}`;
    mesh.position.set(position.x, position.y, position.z);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.entityMaterials.push(material);
    const entity: DestructibleEntity = {
      id, kind, index,
      pos: new THREE.Vector3(position.x, position.y, position.z),
      radius: def.radius,
      health: def.health,
      maxHealth: def.health,
      alive: true,
      score: def.score,
      mesh, material,
      flash: 0,
      seed,
    };
    this.entities.push(entity);
  }

  // --- Queries / damage ------------------------------------------------------

  private snapshotOf(e: DestructibleEntity): DestructibleSnapshot {
    return {
      id: e.id,
      kind: e.kind,
      position: { x: e.pos.x, y: e.pos.y, z: e.pos.z },
      health: e.health,
      maxHealth: e.maxHealth,
      alive: e.alive,
      score: e.score,
    };
  }

  getSnapshots(): DestructibleSnapshot[] {
    return this.entities.map((e) => this.snapshotOf(e));
  }

  getAliveCount(): number {
    let n = 0;
    for (const e of this.entities) if (e.alive) n++;
    return n;
  }

  /** Number of active debris chunks (tests / debug). */
  getDebrisCount(): number {
    return this.activeDebris;
  }

  private applyDamage(e: DestructibleEntity, amount: number): { destroyed: boolean; snapshot: DestructibleSnapshot; score: number } {
    e.health = Math.max(0, e.health - amount);
    if (e.health <= 0) {
      e.health = 0;
      e.alive = false;
      e.flash = 0;
      e.mesh.visible = false;
      e.mesh.scale.setScalar(1);
      e.material.emissive.setRGB(0, 0, 0);
      e.material.emissiveIntensity = 0;
      this.shatter(e);
      return { destroyed: true, snapshot: this.snapshotOf(e), score: e.score };
    }
    e.flash = 1;
    e.material.emissive.setRGB(1, 0.82, 0.55);
    e.material.emissiveIntensity = 1.1;
    return { destroyed: false, snapshot: this.snapshotOf(e), score: 0 };
  }

  /** Damage one entity by id. */
  hit(id: string, amount: number): { destroyed: boolean; snapshot: DestructibleSnapshot | null; score: number } {
    if (this.disposed || typeof id !== 'string' || !isFiniteNumber(amount) || amount <= 0) {
      return { destroyed: false, snapshot: null, score: 0 };
    }
    const e = this.entities.find((candidate) => candidate.id === id);
    if (!e) return { destroyed: false, snapshot: null, score: 0 };
    if (!e.alive) return { destroyed: false, snapshot: this.snapshotOf(e), score: 0 };
    const res = this.applyDamage(e, amount);
    return { destroyed: res.destroyed, snapshot: res.snapshot, score: res.score };
  }

  /**
   * Area damage. Entities whose horizontal centre is within `radius + entity.radius`
   * (and within a generous vertical band) take `amount` damage.
   */
  damageAt(center: Vec3, radius: number, amount: number): { destroyed: DestructibleSnapshot[]; damaged: DestructibleSnapshot[]; score: number } {
    const destroyed: DestructibleSnapshot[] = [];
    const damaged: DestructibleSnapshot[] = [];
    let score = 0;
    if (this.disposed || !isFiniteVec3(center) || !isFiniteNumber(radius) || !isFiniteNumber(amount)) {
      return { destroyed, damaged, score };
    }
    if (radius < 0 || amount <= 0) return { destroyed, damaged, score };
    for (const e of this.entities) {
      if (!e.alive) continue;
      const dx = e.pos.x - center.x, dz = e.pos.z - center.z;
      if (Math.hypot(dx, dz) > radius + e.radius) continue;
      if (Math.abs(e.pos.y - center.y) > 2.5 + radius) continue;
      const res = this.applyDamage(e, amount);
      if (res.destroyed) { destroyed.push(res.snapshot); score += res.score; }
      else damaged.push(res.snapshot);
    }
    return { destroyed, damaged, score };
  }

  // --- Debris ----------------------------------------------------------------

  private ensureDebrisMesh(): void {
    if (this.debrisMesh) {
      if (this.debrisMesh.parent !== this.group) this.group.add(this.debrisMesh);
      return;
    }
    const mesh = new THREE.InstancedMesh(this.debrisGeometry, this.debrisMaterial, this.debrisMax);
    mesh.name = 'destructibles:debris';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.debrisMax; i++) {
      mesh.setMatrixAt(i, this._zeroM);
      mesh.setColorAt(i, this._c.setRGB(1, 1, 1));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.debrisMesh = mesh;
    this.group.add(mesh);
  }

  private allocateDebrisSlot(): number {
    for (let i = 0; i < this.debrisMax; i++) {
      const idx = (this.debrisCursor + i) % this.debrisMax;
      if (!this.debris[idx].active) {
        this.debrisCursor = (idx + 1) % this.debrisMax;
        return idx;
      }
    }
    // Pool is full: recycle the oldest chunk (closest to expiring).
    let best = 0;
    let bestRemaining = Infinity;
    for (let i = 0; i < this.debrisMax; i++) {
      const rem = this.debris[i].ttl - this.debris[i].age;
      if (rem < bestRemaining) { bestRemaining = rem; best = i; }
    }
    this.debrisCursor = (best + 1) % this.debrisMax;
    return best;
  }

  private shatter(e: DestructibleEntity): void {
    const def = DESTRUCTIBLE_DEFS[e.kind];
    const chunks = def.chunks;
    const seed = e.seed;
    for (let i = 0; i < chunks; i++) {
      const slot = this.allocateDebrisSlot();
      const c = this.debris[slot];
      if (!c.active) this.activeDebris++;
      const r1 = hashRandom(seed, i * 7 + 1);
      const r2 = hashRandom(seed, i * 7 + 2);
      const r3 = hashRandom(seed, i * 7 + 3);
      const r4 = hashRandom(seed, i * 7 + 4);
      const r5 = hashRandom(seed, i * 7 + 5);
      const ang = ((i + r1 * 0.8) / chunks) * Math.PI * 2 + e.index;
      const speed = 1.4 + r2 * 2.6;
      c.active = true;
      c.pos.set(
        e.pos.x + Math.cos(ang) * (0.15 + r3 * 0.35) * e.radius,
        e.pos.y + def.spawnHeight * (0.45 + r4 * 0.75),
        e.pos.z + Math.sin(ang) * (0.15 + r3 * 0.35) * e.radius,
      );
      c.vel.set(
        Math.cos(ang) * speed,
        2.4 + r5 * 3.4,
        Math.sin(ang) * speed,
      );
      c.angVel.set((r1 - 0.5) * 11, (r2 - 0.5) * 9, (r3 - 0.5) * 11);
      c.rot.set(r1 * 6.28, r2 * 6.28, r3 * 6.28);
      c.size = (0.11 + r4 * 0.14) * (e.kind === 'billboard' ? 0.9 : 1);
      c.scale.set(1 + r1 * 0.9, 0.55 + r5 * 0.7, 0.65 + r2 * 0.7);
      c.age = 0;
      c.ttl = 2.15 + r3 * 0.65; // 2.15..2.8 s
      c.floorY = e.pos.y;
      c.bounces = 0;
      const col = def.colors[(i + Math.floor(r1 * 3)) % def.colors.length];
      if (this.debrisMesh) this.debrisMesh.setColorAt(slot, this._c.setHex(col));
    }
    if (this.debrisMesh?.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.debrisDirty = true;
    // Publish fresh chunk matrices immediately so debris is visible before the next update().
    this.refreshDebrisMesh();
  }

  private refreshDebrisMesh(): void {
    const mesh = this.debrisMesh;
    if (!mesh) return;
    for (let i = 0; i < this.debrisMax; i++) {
      const c = this.debris[i];
      if (!c.active) {
        mesh.setMatrixAt(i, this._zeroM);
        continue;
      }
      this._e.set(c.rot.x, c.rot.y, c.rot.z);
      this._q.setFromEuler(this._e);
      this._p.copy(c.pos);
      let s = c.size;
      const shrinkStart = c.ttl - 0.6;
      if (c.age > shrinkStart) s *= Math.max(0, 1 - (c.age - shrinkStart) / 0.6);
      if (c.age < 0.1) s *= 0.6 + (c.age / 0.1) * 0.4;
      this._s.set(s * c.scale.x, s * c.scale.y, s * c.scale.z);
      this._m.compose(this._p, this._q, this._s);
      mesh.setMatrixAt(i, this._m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.debrisDirty = false;
  }

  // --- Lifecycle -------------------------------------------------------------

  update(dt: number, _playerPosition?: Vec3): void {
    if (this.disposed) return;
    const h = isFiniteNumber(dt) ? clamp(dt, 0, 0.1) : 0;

    // Hit flash decay.
    for (const e of this.entities) {
      if (!e.alive || e.flash <= 0) continue;
      e.flash = Math.max(0, e.flash - h / DESTRUCTIBLE_HIT_FLASH_TIME);
      if (e.flash <= 0) {
        e.material.emissiveIntensity = 0;
        e.material.emissive.setRGB(0, 0, 0);
        e.mesh.scale.setScalar(1);
      } else {
        e.material.emissiveIntensity = 0.35 + e.flash * 1.1;
        e.mesh.scale.setScalar(1 + e.flash * 0.06);
      }
    }

    // Debris integration.
    if (this.activeDebris > 0) {
      const drag = Math.exp(-0.35 * h);
      const floorSpread = Math.exp(-3.4 * h);
      for (let i = 0; i < this.debrisMax; i++) {
        const c = this.debris[i];
        if (!c.active) continue;
        c.age += h;
        if (c.age >= c.ttl) {
          c.active = false;
          this.activeDebris = Math.max(0, this.activeDebris - 1);
          continue;
        }
        c.vel.y -= DEBRIS_GRAVITY * h;
        c.vel.x *= drag;
        c.vel.z *= drag;
        c.pos.x += c.vel.x * h;
        c.pos.y += c.vel.y * h;
        c.pos.z += c.vel.z * h;
        c.rot.x += c.angVel.x * h;
        c.rot.y += c.angVel.y * h;
        c.rot.z += c.angVel.z * h;
        const half = c.size * c.scale.y * 0.5;
        const rest = c.floorY + half;
        if (c.pos.y <= rest) {
          c.pos.y = rest;
          if (c.vel.y < 0) {
            const impact = -c.vel.y;
            c.vel.y = impact > 1.2 ? impact * 0.36 : 0;
            if (impact > 1.2) c.bounces++;
          }
          c.vel.x *= floorSpread;
          c.vel.z *= floorSpread;
          c.angVel.x *= 0.62;
          c.angVel.y *= 0.62;
          c.angVel.z *= 0.62;
          if (c.bounces > 3) {
            c.angVel.set(0, 0, 0);
            c.vel.x = 0;
            c.vel.z = 0;
          }
        }
        // Clamp any non-finite state defensively.
        if (!Number.isFinite(c.pos.x) || !Number.isFinite(c.pos.y) || !Number.isFinite(c.pos.z)) {
          c.active = false;
          this.activeDebris = Math.max(0, this.activeDebris - 1);
        }
      }
      this.debrisDirty = true;
    }
    if (this.debrisDirty) this.refreshDebrisMesh();
  }

  /** Restore the current set: all entities alive, debris cleared. */
  reset(): void {
    if (this.disposed) return;
    if (!this.setDef) return;
    const def = this.setDef;
    if (def.type === 'arena') this.spawnArenaSet(def.arena);
    else this.spawnSet(def.districtId, def.center, def.count);
  }

  /** Remove all entities, debris and the active set definition. */
  clear(): void {
    for (const e of this.entities) {
      if (e.mesh.parent === this.group) this.group.remove(e.mesh);
    }
    this.entities.length = 0;
    for (const mat of this.entityMaterials) mat.dispose();
    this.entityMaterials.length = 0;
    for (let i = 0; i < this.debrisMax; i++) this.debris[i].active = false;
    this.activeDebris = 0;
    this.debrisCursor = 0;
    if (this.debrisMesh) {
      if (this.debrisMesh.parent === this.group) this.group.remove(this.debrisMesh);
      this.debrisMesh = null;
    }
    this.debrisDirty = false;
    this.setDef = null;
  }

  dispose(): void {
    if (this.disposed) {
      if (this.group.parent) this.group.parent.remove(this.group);
      this.group.clear();
      return;
    }
    this.clear();
    this.disposed = true;
    (Object.keys(this.kindGeometries) as DestructibleKind[]).forEach((k) => this.kindGeometries[k].dispose());
    this.debrisGeometry.dispose();
    this.debrisMaterial.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }
}

// ---------------------------------------------------------------------------
// Arena platform descriptors (offset = centre, size = full extents)
// ---------------------------------------------------------------------------

interface ArenaPiece {
  index: number;
  kind: 'platform' | 'ramp' | 'rail';
  ox: number; oy: number; oz: number;
  sx: number; sy: number; sz: number;
}

function getArenaPieces(arena: ArenaDefinition | null | undefined): ArenaPiece[] {
  const out: ArenaPiece[] = [];
  if (!arena || !Array.isArray(arena.platforms)) return out;
  arena.platforms.forEach((raw, index) => {
    if (!raw || !isFiniteVec3(raw.offset) || !isFiniteVec3(raw.size)) return;
    const kind: ArenaPiece['kind'] = raw.kind === 'ramp' || raw.kind === 'rail' ? raw.kind : 'platform';
    let sx = Math.min(Math.abs(raw.size.x), 80);
    let sy = Math.min(Math.abs(raw.size.y), 40);
    let sz = Math.min(Math.abs(raw.size.z), 80);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return;
    if (kind === 'rail') {
      const horiz = Math.max(sx, sz);
      const thick = clamp(Math.min(sx, sz), 0.08, 0.5);
      if (horiz < 0.4) return;
      sy = Math.max(sy, 0.16);
      if (sx >= sz) { sx = horiz; sz = thick; } else { sz = horiz; sx = thick; }
    } else if (kind === 'ramp') {
      if (sx < 0.3 || sz < 0.5 || sy < 0.12) return;
    } else {
      if (sx < 0.2 || sz < 0.2) return;
      if (sy < 0.06) sy = 0.06;
    }
    out.push({ index, kind, ox: raw.offset.x, oy: raw.offset.y, oz: raw.offset.z, sx, sy, sz });
  });
  return out;
}

function buildArenaColliders(arena: ArenaDefinition): ColliderSpec[] {
  if (!arena) return [];
  const cx = isFiniteNumber(arena.center?.x) ? arena.center.x : 0;
  const cz = isFiniteNumber(arena.center?.z) ? arena.center.z : 0;
  const floorY = isFiniteNumber(arena.floorY) ? arena.floorY : (isFiniteNumber(arena.center?.y) ? arena.center.y : 0);
  const key = typeof arena.id === 'string' && arena.id ? arena.id : 'arena';
  const out: ColliderSpec[] = [];
  for (const piece of getArenaPieces(arena)) {
    const px = cx + piece.ox;
    const py = floorY + piece.oy;
    const pz = cz + piece.oz;
    if (piece.kind === 'platform') {
      out.push({
        id: `arena:${key}:platform:${piece.index}`,
        shape: 'cuboid',
        surface: 'concrete',
        position: { x: px, y: py, z: pz },
        halfExtents: { x: piece.sx / 2, y: piece.sy / 2, z: piece.sz / 2 },
        tag: 'arena',
      });
    } else if (piece.kind === 'ramp') {
      // Bounding box centre is (px, py, pz); wedge base is at py - sy/2 and the
      // sloped top runs from +Z (low) to -Z (high). A tilted slab approximates it.
      const baseY = py - piece.sy / 2;
      const theta = Math.atan2(piece.sy, piece.sz);
      const slopeLen = Math.hypot(piece.sy, piece.sz);
      const thickness = clamp(piece.sy * 0.55, 0.22, 0.6);
      const cy = baseY + piece.sy / 2 - (thickness * piece.sz) / (2 * slopeLen);
      const czz = pz - (thickness * piece.sy) / (2 * slopeLen);
      out.push({
        id: `arena:${key}:ramp:${piece.index}`,
        shape: 'cuboid',
        surface: 'wood',
        position: { x: px, y: cy, z: czz },
        rotation: { x: Math.sin(theta / 2), y: 0, z: 0, w: Math.cos(theta / 2) },
        halfExtents: { x: piece.sx / 2, y: thickness / 2, z: slopeLen / 2 },
        tag: 'arena',
      });
    } else {
      // Thin bar collider centred on the rail top (local top = oy + sy/2).
      out.push({
        id: `arena:${key}:rail:${piece.index}`,
        shape: 'cuboid',
        surface: 'metal',
        position: { x: px, y: py + piece.sy / 2 - 0.05, z: pz },
        halfExtents: { x: piece.sx / 2, y: 0.05, z: piece.sz / 2 },
        tag: 'arena',
      });
    }
  }
  return out;
}

function arenaSignature(arena: ArenaDefinition | null): string | null {
  if (!arena) return null;
  try {
    return JSON.stringify([
      arena.id, arena.preset, arena.center, arena.radius, arena.floorY, arena.playerSpawn, arena.platforms ?? null,
    ]);
  } catch {
    return `${String(arena.id)}:${String(arena.preset)}`;
  }
}

// ---------------------------------------------------------------------------
// Disposal helpers
// ---------------------------------------------------------------------------

const SHARED_MATERIALS: ReadonlySet<THREE.Material> = new Set(Object.values(materials));

function disposeObject3D(root: THREE.Object3D, disposedMaterials?: Set<THREE.Material>): void {
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const inst = mesh as THREE.InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) if (m) mats.add(m);
  });
  for (const m of mats) {
    if (SHARED_MATERIALS.has(m)) continue;
    if (disposedMaterials?.has(m)) continue;
    disposedMaterials?.add(m);
    const std = m as THREE.MeshStandardMaterial;
    const map = std.map ?? null;
    const emissiveMap = std.emissiveMap ?? null;
    if (map) map.dispose();
    if (emissiveMap && emissiveMap !== map) emissiveMap.dispose();
    m.dispose();
  }
}

// ---------------------------------------------------------------------------
// OperationEnvironment
// ---------------------------------------------------------------------------

export interface OperationEnvironmentOptions {
  scene?: THREE.Scene;
  /** Reserved for host-side physics queries (colliders are returned via getColliders()). */
  physics?: PhysicsQuery;
}

export interface OperationEnvironmentUpdateContext {
  playerPosition?: Vec3;
  arena?: ArenaDefinition | null;
  active?: boolean;
}

/**
 * Owns the persistent OPERATION KICKFLIP set dressing: garage hub, floating
 * Null Front fortress, dynamic mission-arena dressing and destructibles.
 */
export class OperationEnvironment {
  readonly group: THREE.Group;
  readonly destructibles: DestructibleScenery;

  private readonly physics?: PhysicsQuery;
  private readonly garageGroup: THREE.Group;
  private readonly fortressGroup: THREE.Group;
  private readonly arenaGroup: THREE.Group;

  private readonly vcMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly goldMat: THREE.MeshStandardMaterial;
  private readonly clothMat: THREE.MeshStandardMaterial;
  private readonly mirrorMat: THREE.MeshStandardMaterial;
  private readonly tvScreenMat: THREE.MeshBasicMaterial;
  private readonly tvScreenBase: THREE.Color;
  private readonly tickerMat: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
  private readonly tickerTex: THREE.Texture | null;
  private readonly tickerBase: THREE.Color;

  private readonly colliders: ColliderSpec[];
  private readonly tierGroups: Array<THREE.Group | null> = [null, null, null, null, null];
  private readonly upgradeGroups = new Map<UpgradeVisualKey, THREE.Group>();
  private readonly flags: Array<{ mesh: THREE.Mesh; baseY: number; phase: number; speed: number; amp: number }> = [];

  private garageLevel = 0;
  private arenaGlowMat: THREE.MeshBasicMaterial | null = null;
  private currentArenaKey: string | null = null;
  private currentArenaRef: ArenaDefinition | null = null;
  private arenaPrepared = false;
  private time = 0;
  private disposed = false;

  constructor(options: OperationEnvironmentOptions = {}) {
    this.physics = options.physics;
    this.group = new THREE.Group();
    this.group.name = 'operation:environment';

    this.vcMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.18 });
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.goldMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.86 });
    this.clothMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.0, side: THREE.DoubleSide });
    this.mirrorMat = new THREE.MeshStandardMaterial({ color: 0xcfeaf2, roughness: 0.05, metalness: 0.92, envMapIntensity: 1.5 });

    // TV static screen material (canvas noise in the browser, flat cyan in node).
    const tvSign = makeSignMaterial(
      (ctx, w, h) => {
        ctx.fillStyle = '#0d1b22';
        ctx.fillRect(0, 0, w, h);
        let s = 1337;
        const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
        for (let i = 0; i < 900; i++) {
          const v = 90 + Math.floor(rnd() * 165);
          ctx.fillStyle = `rgb(${v},${Math.min(255, v + 20)},${Math.min(255, v + 30)})`;
          ctx.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 2 + Math.floor(rnd() * 5), 1 + Math.floor(rnd() * 3));
        }
        for (let y = 0; y < h; y += 6) {
          ctx.fillStyle = 'rgba(0,0,0,0.22)';
          ctx.fillRect(0, y, w, 2);
        }
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.fillRect(0, Math.floor(h * 0.42), w, 4);
        ctx.fillStyle = '#e3437a';
        ctx.fillRect(w * 0.08, h * 0.08, w * 0.3, 14);
        drawText(ctx, 'CH 05', w * 0.9, h * 0.9, 22, '#f2b33d', { align: 'right' });
      },
      256, 192, '#9fd3dd', { basic: true },
    );
    this.tvScreenMat = tvSign.material as THREE.MeshBasicMaterial;
    this.tvScreenBase = tvSign.hasTexture ? new THREE.Color(0xffffff) : new THREE.Color('#9fd3dd');

    // Neon stock ticker material (scrolling cylinder band in the browser).
    const ticker = makeSignMaterial(
      (ctx, w, h) => {
        ctx.fillStyle = '#07161c';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#0e2a33';
        ctx.fillRect(0, h * 0.08, w, h * 0.84);
        drawText(ctx, 'NULL FRONT ▲ +404%   FREEDOM ▼ -99%   BUY OWN OBEY ▲   STOCK OF THE DAY: COMPLIANCE   NULL FRONT ▲ +404%', w / 2, h / 2, h * 0.52, '#5fe8e8', { align: 'center' });
        ctx.fillStyle = '#ff5fa2';
        ctx.fillRect(0, 0, w, 5);
        ctx.fillRect(0, h - 5, w, 5);
      },
      1024, 128, '#173c46', { basic: true, doubleSide: true, repeating: [3, 1] },
    );
    this.tickerMat = ticker.material;
    this.tickerTex = ticker.texture;
    this.tickerBase = ticker.hasTexture ? new THREE.Color(0xffffff) : new THREE.Color('#173c46');

    // Static colliders (garage + fortress) are computed once in world coords.
    this.colliders = [...buildGarageColliders(), ...buildFortressColliders()];

    // Dynamic arena dressing group.
    this.arenaGroup = new THREE.Group();
    this.arenaGroup.name = 'operation:arena-dressing';

    // Persistent set pieces.
    this.garageGroup = this.buildGarage();
    this.fortressGroup = this.buildFortress();
    this.group.add(this.garageGroup);
    this.group.add(this.fortressGroup);
    this.group.add(this.arenaGroup);

    // Destructibles live under the environment root.
    this.destructibles = new DestructibleScenery();
    this.group.add(this.destructibles.group);

    if (options.scene) options.scene.add(this.group);
    this.setGarageLevel(0);
  }

  // --- Public API ------------------------------------------------------------

  /** Static world-space colliders for the garage hub and floating fortress. */
  getColliders(): ColliderSpec[] {
    return this.colliders.map((c) => ({
      ...c,
      position: { ...c.position },
      halfExtents: c.halfExtents ? { ...c.halfExtents } : undefined,
      rotation: c.rotation ? { ...c.rotation } : undefined,
    }));
  }

  /** Default fortress spawn pad position (on the deck, south of arena centre, facing north). */
  getFortressSpawnPosition(): Vec3 {
    return getFortressSpawnPosition();
  }

  getGarageLevel(): number {
    return this.garageLevel;
  }

  /**
   * Visibly evolve the garage. `level` is clamped to 0..MAX_GARAGE_LEVEL; each
   * tier reveals more trophies, neon, arcade lights, practice rails, display
   * items, decals and bay/roof expansion pieces. Purchased upgrade ids reveal
   * additional pieces mapped by keyword (mirror/music/tv → neon group, arcade →
   * arcade group, display/trophy/workbench/armor → display group, practice/
   * ramp/bay/storage/intel → bay group).
   */
  setGarageLevel(level: number, purchasedUpgradeIds?: readonly string[]): void {
    const lv = isFiniteNumber(level) ? clamp(Math.floor(level), 0, MAX_GARAGE_LEVEL) : 0;
    this.garageLevel = lv;
    for (let t = 1; t <= MAX_GARAGE_LEVEL; t++) {
      const g = this.tierGroups[t];
      if (g) g.visible = lv >= t;
    }
    const flags = classifyUpgrades(purchasedUpgradeIds);
    for (const [key, g] of this.upgradeGroups) g.visible = flags[key];
  }

  /**
   * Toggle arena-specific dressing. `null` clears the dynamic arena group.
   * Fortress/garage/open presets skip generic arch/banner dressing (the
   * fortress and hub already exist); any `arena.platforms` are always built.
   */
  prepareArena(arena: ArenaDefinition | null): void {
    if (this.disposed) return;
    if (arena === this.currentArenaRef && this.arenaPrepared) return;
    const key = arenaSignature(arena);
    this.currentArenaRef = arena ?? null;
    this.arenaPrepared = true;
    if (key !== null && key === this.currentArenaKey) return;
    this.clearArenaDressing();
    this.currentArenaKey = key;
    if (!arena) return;
    const root = this.buildArenaDressing(arena);
    if (root) this.arenaGroup.add(root);
  }

  /** Colliders for generated `arena.platforms` (platforms, ramps, rails). */
  getArenaColliders(arena: ArenaDefinition): ColliderSpec[] {
    return buildArenaColliders(arena);
  }

  update(dt: number, ctx?: OperationEnvironmentUpdateContext): void {
    if (this.disposed) return;
    if (ctx && ctx.arena !== undefined) this.prepareArena(ctx.arena);
    if (ctx && ctx.active === false) return;
    const h = isFiniteNumber(dt) ? clamp(dt, 0, 0.1) : 0;
    this.time += h;
    const t = this.time;

    // TV static flicker.
    const frame = Math.floor(t * 18);
    const flicker = 0.66 + 0.34 * hash01(frame * 1.37 + 4.2) + (hash01(frame * 0.713 + 9.1) > 0.9 ? 0.22 : 0);
    this.tvScreenMat.color.copy(this.tvScreenBase).multiplyScalar(flicker);

    // Neon breathing.
    this.glowMat.color.setScalar(0.9 + 0.1 * Math.sin(t * 2.4));
    if (this.arenaGlowMat) this.arenaGlowMat.color.setScalar(0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * 4.2)));

    // Stock ticker scroll / pulse.
    if (this.tickerTex) this.tickerTex.offset.x = (t * 0.06) % 1;
    this.tickerMat.color.copy(this.tickerBase).multiplyScalar(0.84 + 0.16 * Math.sin(t * 3.4));

    // Flags sway around their poles.
    for (const f of this.flags) {
      f.mesh.rotation.y = f.baseY + Math.sin(t * f.speed + f.phase) * f.amp;
      f.mesh.rotation.z = Math.sin(t * f.speed * 1.37 + f.phase + 1.1) * 0.07;
    }

    this.destructibles.update(h, ctx?.playerPosition);
  }

  dispose(): void {
    if (this.disposed) {
      if (this.group.parent) this.group.parent.remove(this.group);
      this.group.clear();
      return;
    }
    this.disposed = true;
    // Destructibles own their geometries/materials.
    this.destructibles.dispose();
    if (this.destructibles.group.parent) this.destructibles.group.parent.remove(this.destructibles.group);
    this.arenaGlowMat = null;
    this.currentArenaRef = null;
    this.currentArenaKey = null;
    const disposedMats = new Set<THREE.Material>();
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      disposeObject3D(child, disposedMats);
    }
    this.flags.length = 0;
    this.upgradeGroups.clear();
    for (let i = 0; i < this.tierGroups.length; i++) this.tierGroups[i] = null;
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }

  // --- Internal: garage build ------------------------------------------------

  private meshFromParts(
    name: string, parts: readonly ColorPart[], material: THREE.Material, castShadow = true, receiveShadow = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(mergeColoredParts(parts), material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }

  private addSign(
    parent: THREE.Object3D, name: string, w: number, h: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, fallback: string,
    x: number, y: number, z: number, ry: number, doubleSide = false,
  ): THREE.Mesh {
    // Canvas aspect follows the plane aspect so browser-drawn text is never stretched.
    const cw = 768;
    const ch = clamp(Math.round((cw * h) / Math.max(0.01, w)), 48, 768);
    const res = makeSignMaterial(draw, cw, ch, fallback, { doubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), res.material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  private buildGarage(): THREE.Group {
    const garage = new THREE.Group();
    garage.name = 'garage';
    garage.position.set(GARAGE_CENTER.x, GARAGE_CENTER.y, GARAGE_CENTER.z);

    const W = GARAGE_HALF_EXTENTS.x;
    const D = GARAGE_HALF_EXTENTS.z;
    const T = GARAGE_WALL_THICKNESS;
    const roofTop = GARAGE_HALF_EXTENTS.y * 2 + T; // 5.44

    // --- Shell + floor parts (single merged mesh) ----------------------------
    const structureParts = buildGarageStructureParts();
    garage.add(this.meshFromParts('garage:structure', structureParts, this.vcMat));

    // Wood floor accent (shared procedural material, not disposed by us).
    const woodFloor = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.04, 7.0), materials.wood);
    woodFloor.name = 'garage:floor-wood';
    woodFloor.position.set(0, 0.02, 0.8);
    woodFloor.castShadow = false;
    woodFloor.receiveShadow = true;
    garage.add(woodFloor);

    // --- Stations ------------------------------------------------------------
    const glowParts: ColorPart[] = [];
    const builders: Record<GarageStationId, () => { body: ColorPart[]; glow: ColorPart[] }> = {
      workbench: buildWorkbenchParts,
      'deck-bench': buildDeckBenchParts,
      'mission-map': buildMissionMapParts,
      'music-player': buildMusicPlayerParts,
      television: buildTelevisionParts,
      mirror: buildMirrorParts,
      practice: buildPracticeParts,
      arcade: buildArcadeParts,
      'trophy-shelf': buildTrophyShelfParts,
      'display-wall': buildDisplayWallParts,
    };
    for (const id of Object.keys(builders) as GarageStationId[]) {
      const parts = builders[id]();
      const local = stationLocal(id);
      const mesh = this.meshFromParts(`garage:station:${id}`, parts.body, this.vcMat);
      mesh.position.set(local.x, local.y, local.z);
      garage.add(mesh);
      if (parts.glow.length) glowParts.push(...toGarage(parts.glow, id));
    }

    // Base glow: ceiling tubes + exterior sconces.
    for (const gz of [-2.2, 0.6]) glowParts.push(box(8.6, 0.06, 0.06, 0xfff1d0, 0, 4.92, gz));
    glowParts.push(box(0.14, 0.24, 0.08, COL.warmGlow, -2.45, 2.95, -D - T - 0.1));
    glowParts.push(box(0.14, 0.24, 0.08, COL.warmGlow, 2.45, 2.95, -D - T - 0.1));
    const glowMesh = this.meshFromParts('garage:glow', glowParts, this.glowMat, false, false);
    garage.add(glowMesh);

    // --- TV screen (animated static) -----------------------------------------
    const tvLocal = stationLocal('television');
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.46), this.tvScreenMat);
    tvScreen.name = 'garage:tv-screen';
    tvScreen.position.set(tvLocal.x + 0.585, 1.01, tvLocal.z - 0.04);
    tvScreen.rotation.y = -Math.PI / 2;
    tvScreen.castShadow = false;
    tvScreen.receiveShadow = false;
    garage.add(tvScreen);

    // --- Mirror glass ---------------------------------------------------------
    const mirrorLocal = stationLocal('mirror');
    const mirrorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.94, 1.85, 0.03), this.mirrorMat);
    mirrorGlass.name = 'garage:mirror-glass';
    mirrorGlass.position.set(mirrorLocal.x, 1.2, mirrorLocal.z + 0.745);
    mirrorGlass.castShadow = false;
    mirrorGlass.receiveShadow = false;
    garage.add(mirrorGlass);

    // --- Roof sign + posters --------------------------------------------------
    this.addSign(
      garage, 'garage:sign:roof', 6.2, 1.5,
      (ctx, w, h) => {
        ctx.fillStyle = '#123e44';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e5613f';
        ctx.lineWidth = h * 0.06;
        ctx.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h * 0.9);
        drawStar(ctx, h * 0.55, h / 2, h * 0.32, h * 0.14, 5, '#f2b33d');
        drawText(ctx, 'GRIPTAPE', w * 0.5, h * 0.42, h * 0.44, '#f5ead6', { stroke: '#1a1615', strokeWidth: h * 0.06 });
        drawText(ctx, 'GARAGE', w * 0.56, h * 0.78, h * 0.3, '#f2b33d', { stroke: '#1a1615', strokeWidth: h * 0.045 });
        drawStar(ctx, w - h * 0.55, h / 2, h * 0.26, h * 0.11, 5, '#33e6f2');
      },
      '#e5613f', 0, 6.55, -4.2, Math.PI,
    );
    this.addSign(
      garage, 'garage:poster:zine', 1.45, 1.15,
      (ctx, w, h) => {
        ctx.fillStyle = '#f5ead6';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#e3437a';
        ctx.fillRect(0, 0, w, h * 0.24);
        drawText(ctx, 'SKATE ZINE', w / 2, h * 0.12, h * 0.11, '#f5ead6');
        drawText(ctx, 'ISSUE 05', w * 0.28, h * 0.4, h * 0.095, '#1a1615');
        drawText(ctx, 'KICKFLIP', w * 0.66, h * 0.62, h * 0.1, '#1f8a8c', { italic: true });
        drawText(ctx, 'THE MAYOR', w * 0.5, h * 0.84, h * 0.085, '#e5613f');
        drawStar(ctx, w * 0.84, h * 0.38, h * 0.065, h * 0.028, 5, '#f2b33d');
      },
      '#f2b33d', -W + 0.075, 2.8, 0.4, Math.PI / 2,
    );
    this.addSign(
      garage, 'garage:poster:rules', 1.5, 1.1,
      (ctx, w, h) => {
        ctx.fillStyle = '#1f5f66';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f2b33d';
        ctx.lineWidth = h * 0.02;
        ctx.strokeRect(h * 0.02, h * 0.02, w - h * 0.04, h - h * 0.04);
        drawText(ctx, 'GARAGE RULES', w / 2, h * 0.2, h * 0.1, '#f5ead6');
        drawText(ctx, '1. OLLIE IN', w / 2, h * 0.4, h * 0.08, '#f2b33d', { align: 'center' });
        drawText(ctx, '2. NO COPS', w / 2, h * 0.56, h * 0.08, '#ff6b8a', { align: 'center' });
        drawText(ctx, '3. KICKFLIP OUT', w / 2, h * 0.71, h * 0.08, '#8fd0c8', { align: 'center' });
        drawText(ctx, '4. FIX THE DOOR', w / 2, h * 0.86, h * 0.065, '#f5ead6', { align: 'center' });
      },
      '#1f5f66', W - 0.055, 3.05, 0.3, -Math.PI / 2,
    );

    // --- Garage flag on the roof ---------------------------------------------
    const flagCloth = this.meshFromParts('garage:flag', flagClothParts([COL.coral, COL.cream, COL.coral], 1.5, 0.8), this.clothMat, true, false);
    flagCloth.position.set(4.5, roofTop + 2.9, -3.2);
    garage.add(flagCloth);
    this.flags.push({ mesh: flagCloth, baseY: 0.5, phase: 0.2, speed: 1.85, amp: 0.24 });

    // --- Warm interior light (single PointLight for the whole garage) --------
    const light = new THREE.PointLight(0xffb067, 26, 15, 2);
    light.name = 'garage:light';
    light.position.set(0, 4.3, 0.1);
    garage.add(light);

    // --- Evolution groups (built once, toggled by setGarageLevel) ------------
    for (let tier = 1 as 1 | 2 | 3 | 4; tier <= MAX_GARAGE_LEVEL; tier = (tier + 1) as 1 | 2 | 3 | 4) {
      const parts = buildTierParts(tier);
      const g = new THREE.Group();
      g.name = `garage:evolution:t${tier}`;
      if (parts.body.length) g.add(this.meshFromParts(`garage:evolution:t${tier}:body`, parts.body, this.vcMat));
      if (parts.glow.length) g.add(this.meshFromParts(`garage:evolution:t${tier}:glow`, parts.glow, this.glowMat, false, false));
      g.visible = false;
      garage.add(g);
      this.tierGroups[tier] = g;
      if (tier === MAX_GARAGE_LEVEL) break;
    }
    for (const key of ['neon', 'arcade', 'display', 'bay'] as UpgradeVisualKey[]) {
      const res = buildUpgradeVisual(key);
      const g = new THREE.Group();
      g.name = `garage:evolution:up-${key}`;
      g.add(this.meshFromParts(
        `garage:evolution:up-${key}:mesh`, res.parts, res.glow ? this.glowMat : this.vcMat, !res.glow, !res.glow,
      ));
      g.visible = false;
      garage.add(g);
      this.upgradeGroups.set(key, g);
    }
    return garage;
  }

  // --- Internal: fortress build ----------------------------------------------

  private buildFortress(): THREE.Group {
    const fortress = new THREE.Group();
    fortress.name = 'fortress';
    fortress.position.set(FORTRESS_ARENA_CENTER.x, FORTRESS_ARENA_CENTER.y, FORTRESS_ARENA_CENTER.z);
    const localF = FORTRESS_FLOOR_Y - FORTRESS_ARENA_CENTER.y; // 0 with shipped constants

    // Main deck: top surface exactly at FORTRESS_FLOOR_Y (local y = 0).
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(20.4, 19.7, 1.2, 36), materials.polishedConcrete);
    deck.name = 'fortress:deck';
    deck.position.set(0, localF - 0.6, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    fortress.add(deck);

    // Merged structure / gold eagle / glow.
    fortress.add(this.meshFromParts('fortress:structure', buildFortressStructureParts(), this.vcMat));
    fortress.add(this.meshFromParts('fortress:gold', buildFortressGoldParts(), this.goldMat));
    fortress.add(this.meshFromParts('fortress:glow', buildFortressGlowParts(), this.glowMat, false, false));

    // "NULL FRONT" facade sign.
    this.addSign(
      fortress, 'fortress:sign:nullfront', 4.4, 1.5,
      (ctx, w, h) => {
        ctx.fillStyle = '#101318';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#d8a23c';
        ctx.lineWidth = h * 0.04;
        ctx.strokeRect(h * 0.03, h * 0.03, w - h * 0.06, h * 0.94);
        drawText(ctx, 'NULL FRONT', w / 2, h * 0.42, h * 0.42, '#f5ead6', { stroke: '#d23d32', strokeWidth: h * 0.055 });
        drawText(ctx, 'OWN NOTHING · OBEY EVERYTHING', w / 2, h * 0.8, h * 0.13, '#f2b33d');
        drawStar(ctx, h * 0.24, h / 2, h * 0.11, h * 0.045, 5, '#d23d32');
        drawStar(ctx, w - h * 0.24, h / 2, h * 0.11, h * 0.045, 5, '#d23d32');
      },
      '#1b1e24', FORTRESS_LAYOUT.tower.x, 12.95, FORTRESS_LAYOUT.tower.z + 2.635, 0,
    );

    // Standalone "NO SKATING" billboard on the east side.
    this.addSign(
      fortress, 'fortress:sign:billboard', 7.6, 3.8,
      (ctx, w, h) => {
        ctx.fillStyle = '#14171c';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#d23d32';
        ctx.fillRect(0, 0, w, h * 0.14);
        drawText(ctx, 'NO SKATING', w / 2, h * 0.43, h * 0.4, '#f5ead6', { stroke: '#111317', strokeWidth: h * 0.05 });
        drawText(ctx, 'NO FREEDOM · NO FUN', w / 2, h * 0.68, h * 0.17, '#f2b33d');
        drawText(ctx, 'NULL FRONT OWNS THE NIGHT', w / 2, h * 0.86, h * 0.115, '#ff6b8a');
        // Prohibition badge.
        ctx.strokeStyle = '#d23d32';
        ctx.lineWidth = h * 0.06;
        ctx.beginPath();
        ctx.arc(h * 0.22, h * 0.43, h * 0.18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(h * 0.22 - h * 0.127, h * 0.43 - h * 0.127);
        ctx.lineTo(h * 0.22 + h * 0.127, h * 0.43 + h * 0.127);
        ctx.stroke();
        ctx.strokeStyle = '#d8a23c';
        ctx.lineWidth = h * 0.02;
        ctx.strokeRect(h * 0.03, h * 0.14 + h * 0.02, w - h * 0.06, h * 0.86 - h * 0.05);
      },
      '#7a1f1c', FORTRESS_LAYOUT.billboard.x, 6.6, FORTRESS_LAYOUT.billboard.z + 0.19, 0,
    );

    // Neon stock ticker band around the tower.
    const ticker = new THREE.Mesh(
      new THREE.CylinderGeometry(3.9, 3.9, 0.8, 24, 1, true),
      this.tickerMat,
    );
    ticker.name = 'fortress:ticker';
    ticker.position.set(FORTRESS_LAYOUT.tower.x, 6.6, FORTRESS_LAYOUT.tower.z);
    ticker.castShadow = false;
    ticker.receiveShadow = false;
    fortress.add(ticker);

    // Flags (animated cloth meshes).
    const flagDefs: Array<{ x: number; z: number; poleH: number; baseY: number; colors: [number, number, number]; phase: number }> = [
      { x: 8.5, z: 9.5, poleH: 5.2, baseY: -2.4, colors: [COL.coral, COL.cream, COL.coral], phase: 0.0 },
      { x: -11.8, z: -4.0, poleH: 5.0, baseY: 0.9, colors: [COL.ink, COL.gold, COL.ink], phase: 1.3 },
      { x: 3.5, z: 13.5, poleH: 4.8, baseY: -0.7, colors: [COL.cyanGlow, COL.cream, COL.pinkGlow], phase: 2.4 },
    ];
    for (const fd of flagDefs) {
      const cloth = this.meshFromParts('fortress:flag', flagClothParts(fd.colors, 1.9, 1.1), this.clothMat, true, false);
      cloth.position.set(fd.x, localF + fd.poleH - 0.08, fd.z);
      cloth.rotation.y = fd.baseY;
      fortress.add(cloth);
      this.flags.push({ mesh: cloth, baseY: fd.baseY, phase: fd.phase, speed: 2.0, amp: 0.28 });
    }
    return fortress;
  }

  // --- Internal: arena dressing ----------------------------------------------

  private clearArenaDressing(): void {
    this.arenaGlowMat = null;
    const disposedMats = new Set<THREE.Material>();
    for (const child of [...this.arenaGroup.children]) {
      this.arenaGroup.remove(child);
      disposeObject3D(child, disposedMats);
    }
  }

  private buildArenaDressing(arena: ArenaDefinition): THREE.Group | null {
    const cx = isFiniteNumber(arena.center?.x) ? arena.center.x : 0;
    const cz = isFiniteNumber(arena.center?.z) ? arena.center.z : 0;
    const radius = isFiniteNumber(arena.radius) && arena.radius > 0 ? arena.radius : 18;
    const floorY = isFiniteNumber(arena.floorY) ? arena.floorY : (isFiniteNumber(arena.center?.y) ? arena.center.y : 0);

    const root = new THREE.Group();
    root.name = `arena:${typeof arena.id === 'string' && arena.id ? arena.id : 'unknown'}`;
    root.position.set(cx, floorY, cz);

    const body: ColorPart[] = [];
    const glowParts: ColorPart[] = [];
    let signMesh: THREE.Mesh | null = null;

    const preset = arena.preset;
    const generic = preset !== 'fortress' && preset !== 'garage' && preset !== 'open';

    if (generic) {
      // Spawn anchor is arena-local (world = center + local, floorY + local.y).
      const rawSpawn = isFiniteVec3(arena.playerSpawn) ? arena.playerSpawn : { x: 0, y: 0, z: 0 };
      let slx = rawSpawn.x, slz = rawSpawn.z;
      const sDist = Math.hypot(slx, slz);
      if (sDist > radius * 0.86) {
        const k = (radius * 0.86) / (sDist || 1);
        slx *= k; slz *= k;
      }
      let ux: number, uz: number;
      if (sDist < 0.01) { ux = 0; uz = 1; } else { ux = slx / sDist; uz = slz / sDist; }

      // --- Start arch (2.4 m in front of the spawn, toward the centre) ------
      let ax = slx - ux * 2.4;
      let az = slz - uz * 2.4;
      const archR = Math.hypot(ax, az);
      if (archR > radius * 0.95) {
        const k = (radius * 0.95) / (archR || 1);
        ax *= k; az *= k;
      }
      const yaw = Math.atan2(ux, uz);
      const pillarX = clamp(radius * 0.22, 1.3, 3.0);
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const rot = (lx: number, lz: number): { x: number; z: number } => ({
        x: lx * cosY + lz * sinY,
        z: -lx * sinY + lz * cosY,
      });
      const place = (lx: number, ly: number, lz: number): { x: number; y: number; z: number } => {
        const r = rot(lx, lz);
        return { x: ax + r.x, y: ly, z: az + r.z };
      };
      const archBase = 0x2d3a56, archTrim = 0xf2b33d, archAccent = 0xe3437a;
      for (const side of [-1, 1]) {
        const p1 = place(side * pillarX, 0, 0);
        body.push(box(0.42, 4.45, 0.42, archBase, p1.x, 2.225, p1.z, yaw));
        body.push(box(0.74, 0.42, 0.74, archTrim, p1.x, 0.21, p1.z, yaw));
        body.push(box(0.5, 0.24, 0.5, archAccent, p1.x, 4.5, p1.z, yaw));
        const g1 = place(side * pillarX, 0, 0.235);
        glowParts.push(box(0.11, 3.2, 0.05, FORTRESS_GLOW_CYAN, g1.x, 2.3, g1.z, yaw));
        // Hanging pennant from the crossbar.
        const pen = place(side * (pillarX - 0.55), 0, 0);
        body.push(box(0.46, 0.9, 0.07, side < 0 ? archAccent : 0x238086, pen.x, 3.95, pen.z, yaw));
      }
      const bar = place(0, 0, 0);
      body.push(box(pillarX * 2 + 0.75, 0.8, 0.55, archBase, bar.x, 4.85, bar.z, yaw));
      body.push(box(pillarX * 2 + 1.05, 0.16, 0.68, archTrim, bar.x, 5.3, bar.z, yaw));
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const c = place(side * (pillarX + 0.12 - i * 0.28), 0, 0);
          body.push(box(0.28, 0.8, 0.58, i % 2 === 0 ? 0xefe9dc : 0x22242a, c.x, 4.85, c.z, yaw));
        }
      }
      const underBar = place(0, 0, 0.3);
      glowParts.push(box(pillarX * 2 - 0.5, 0.07, 0.07, FORTRESS_GLOW_CYAN, underBar.x, 4.42, underBar.z, yaw));
      // Start line checker under the arch.
      const cols = 10;
      const cell = (pillarX * 2) / cols;
      for (let i = 0; i < cols; i++) for (let j = 0; j < 2; j++) {
        const c = place(-pillarX + cell * (i + 0.5), 0, -0.24 + j * 0.48);
        body.push(box(cell, 0.03, 0.48, (i + j) % 2 === 0 ? 0xefe9dc : 0x22242a, c.x, 0.025, c.z, yaw));
      }
      // Arch sign mesh (faces the spawn).
      const sp = place(0, 0, 0.288);
      const signW = Math.max(2.2, pillarX * 2 - 0.3);
      const signH = clamp(signW * 0.14, 0.45, 0.72);
      const arenaName = typeof arena.name === 'string' && arena.name ? arena.name : 'OPERATION KICKFLIP';
      signMesh = this.addSign(
        root, 'arena:arch-sign', signW, signH,
        (ctx, w, h) => {
          ctx.fillStyle = '#1b2440';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#e3437a';
          ctx.fillRect(0, 0, w, h * 0.12);
          ctx.fillRect(0, h * 0.88, w, h * 0.12);
          drawText(ctx, arenaName.toUpperCase(), w / 2, h * 0.37, h * 0.36, '#f5ead6', { stroke: '#111317', strokeWidth: h * 0.05 });
          drawText(ctx, 'OPERATION KICKFLIP', w / 2, h * 0.73, h * 0.17, '#f2b33d');
          drawStar(ctx, h * 0.4, h / 2, h * 0.2, h * 0.085, 5, '#33e6f2');
          drawStar(ctx, w - h * 0.4, h / 2, h * 0.2, h * 0.085, 5, '#33e6f2');
        },
        '#e3437a', 0, 0, 0, 0, false,
      );
      signMesh.position.set(sp.x, 4.85, sp.z);
      signMesh.rotation.y = yaw;

      // --- Ring of comic banner poles around the arena edge -----------------
      const bannerCols = [0xe3437a, 0x238086, 0xf2b33d, 0x6c3f9e, 0x3fc6d4, 0xe5613f];
      const bannerRing = Math.max(2.2, radius * 0.86);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.45;
        const bx = Math.cos(a) * bannerRing, bz = Math.sin(a) * bannerRing;
        if (Math.hypot(bx - ax, bz - az) < 1.7) continue;
        if (Math.hypot(bx - slx, bz - slz) < 1.5) continue;
        body.push(cyl(0.045, 0.065, 3.6, COL.slate, bx, 1.8, bz, 6));
        body.push(cyl(0.16, 0.2, 0.12, COL.slate, bx, 0.06, bz, 8));
        body.push(sph(0.1, COL.gold, bx, 3.68, bz, 1, 1, 1, 8));
        body.push(box(0.07, 1.55, 0.66, bannerCols[i % bannerCols.length], bx, 2.72, bz, a));
        body.push(box(0.08, 0.18, 0.56, 0xefe9dc, bx, 2.42, bz, a));
        body.push(box(0.085, 0.1, 0.3, 0x1a1615, bx, 2.8, bz, a));
      }

      // --- Boost pads with animated glow chevrons toward the centre ---------
      if (radius >= 7) {
        const padR = radius * 0.52;
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          const px = Math.cos(a) * padR, pz = Math.sin(a) * padR;
          if (Math.hypot(px - ax, pz - az) < 2.4) continue;
          if (Math.hypot(px - slx, pz - slz) < 2.0) continue;
          const fx = -Math.cos(a), fz = -Math.sin(a);
          const colA = i % 2 === 0 ? FORTRESS_GLOW_CYAN : 0xffd166;
          body.push(box(1.9, 0.04, 2.4, 0x2e3238, px, 0.02, pz, Math.atan2(fx, fz)));
          body.push(box(2.0, 0.025, 0.1, colA, px, 0.045, pz, Math.atan2(fx, fz)));
          chevronParts(glowParts, px + fx * 0.55, 0.058, pz + fz * 0.55, fx, fz, 0.92, 0.62, 0.17, 0.03, colA);
          chevronParts(glowParts, px - fx * 0.42, 0.058, pz - fz * 0.42, fx, fz, 0.92, 0.62, 0.17, 0.03, colA);
        }
      }
    }

    // --- Optional arena.platforms (any preset): visuals + matching colliders --
    const pieces = getArenaPieces(arena);
    const palette = [0x9b968c, 0x2f7f86, 0xa06d3f, 0xc9583c, 0x5c4387, 0x3f7f9a];
    for (const piece of pieces) {
      const col = palette[piece.index % palette.length];
      if (piece.kind === 'platform') {
        // Descriptor offset is the box centre.
        body.push(box(piece.sx, piece.sy, piece.sz, col, piece.ox, piece.oy, piece.oz));
        body.push(box(piece.sx + 0.06, 0.06, piece.sz + 0.06, COL.marigold, piece.ox, piece.oy + piece.sy / 2 - 0.03, piece.oz));
        glowParts.push(box(piece.sx * 0.86, 0.04, 0.04, FORTRESS_GLOW_CYAN, piece.ox, piece.oy + piece.sy / 2 + 0.008, piece.oz + piece.sz / 2 - 0.08));
        body.push(box(0.18, piece.sy, 0.06, COL.ink, piece.ox - piece.sx / 2 + 0.12, piece.oy, piece.oz + piece.sz / 2 + 0.012));
        body.push(box(0.18, piece.sy, 0.06, COL.ink, piece.ox + piece.sx / 2 - 0.12, piece.oy, piece.oz + piece.sz / 2 + 0.012));
      } else if (piece.kind === 'ramp') {
        // Wedge base sits at oy - sy/2; rises toward -Z.
        const baseY = piece.oy - piece.sy / 2;
        body.push(wedgePart(piece.sx, piece.sy, piece.sz, col, piece.ox, baseY, piece.oz, 0));
        const theta = Math.atan2(piece.sy, piece.sz);
        const slopeLen = Math.hypot(piece.sy, piece.sz);
        const nx = piece.sz / slopeLen, ny = piece.sy / slopeLen;
        body.push(box(piece.sx * 0.7, 0.045, slopeLen * 0.84, COL.marigold, piece.ox, piece.oy + ny * 0.012, piece.oz + nx * 0.012, 0, theta));
        for (const side of [-1, 1]) {
          body.push(box(0.1, 0.1, slopeLen * 0.92, COL.ink, piece.ox + side * (piece.sx / 2 + 0.02), piece.oy, piece.oz, 0, theta));
        }
      } else {
        // Rail: bar centred on the top of its box descriptor (top = oy + sy/2).
        const alongX = piece.sx >= piece.sz;
        const len = alongX ? piece.sx : piece.sz;
        const barY = piece.oy + piece.sy / 2 - 0.05;
        const bottomY = piece.oy - piece.sy / 2;
        const postH = Math.max(0.04, piece.sy - 0.1);
        const rColor = piece.index % 2 === 0 ? COL.coral : COL.cyanGlow;
        const r = alongX ? [0, 0, Math.PI / 2] as const : [Math.PI / 2, 0, 0] as const;
        body.push(cyl(0.05, 0.05, len, rColor, piece.ox, barY, piece.oz, 8, r[0], r[1], r[2]));
        for (const t of [-0.36, 0, 0.36]) {
          const px = alongX ? piece.ox + len * t : piece.ox;
          const pz = alongX ? piece.oz : piece.oz + len * t;
          body.push(box(0.08, postH, 0.08, COL.slate, px, bottomY + postH / 2, pz));
        }
        for (const end of [-1, 1]) {
          const ex = alongX ? piece.ox + end * (len / 2 - 0.04) : piece.ox;
          const ez = alongX ? piece.oz : piece.oz + end * (len / 2 - 0.04);
          body.push(box(alongX ? 0.14 : 0.12, 0.14, alongX ? 0.12 : 0.14, COL.marigold, ex, barY, ez));
        }
      }
    }

    if (body.length) {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.2 });
      const mesh = new THREE.Mesh(mergeColoredParts(body), mat);
      mesh.name = 'arena:structure';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
    if (glowParts.length) {
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
      const mesh = new THREE.Mesh(mergeColoredParts(glowParts), mat);
      mesh.name = 'arena:glow';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      root.add(mesh);
      this.arenaGlowMat = mat;
    }
    if (root.children.length === 0) return null;
    return root;
  }
}

/** Animated striped flag cloth: origin at the pole attach point, extends +X. */
function flagClothParts(colors: readonly number[], width: number, height: number): ColorPart[] {
  const parts: ColorPart[] = [];
  const stripeH = height / colors.length;
  colors.forEach((color, i) => {
    parts.push(box(width, stripeH - 0.012, 0.04, color, 0.06 + width / 2, -0.05 - stripeH * (i + 0.5), 0));
  });
  return parts;
}
