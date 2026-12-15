/**
 * GRIPTAPE — Marigold Street (downtown district)
 *
 * A lively late-90s coastal commercial corridor: neon-ish storefronts, a
 * faded art-deco cinema, an 8-stair hubba, Beacon Parking's two-level deck,
 * a bus shelter, a looping service alley and a gentle speed table.
 *
 * Local coordinates: ground y=0; +X east, +Z south; spawn faces -Z (north)
 * toward the Marigold Theatre. The south gate (z≈42, x∈[-6,6]) stays open.
 *
 * Owner: downtown district agent. Only this file + its test are edited.
 */
import * as THREE from 'three';
import type {
  ColliderSpec,
  DistrictBuild,
  DistrictId,
  GrindTarget,
  ObstacleDefinition,
  SurfaceKind,
  Vec3,
} from '../../contracts';
import { DistrictKit } from '../kit/DistrictKit';
import { materials, makeTextTexture } from '../../rendering/Materials';
import type { MaterialKey } from '../../rendering/Materials';

const DISTRICT_ID: DistrictId = 'downtown';
const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';

const WALK = 0.14;
const ROAD = 0.012;

// Key layout anchors (also documented in the QA map at the bottom of the file).
const SPAWN = { x: 0, z: 32 };
const STAIR_TOP_Z = -11.5;
const STAIR_TOP_Y = 1.5;
const PARKING = { x0: 20, x1: 40, z0: 0, z1: 16, deckY: 3.6 };
const ALLEY = { x0: -34, x1: -12.5, z0: 0, z1: 4.4 };

// ---------------------------------------------------------------------------
// Small math / formatting helpers
// ---------------------------------------------------------------------------

function quatY(rotY: number): { x: number; y: number; z: number; w: number } {
  const h = rotY * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

/** Rotate a local XZ offset by a Y rotation (Three.js' rotation convention). */
function rotXZ(x: number, z: number, rotY: number): [number, number] {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return [x * c + z * s, -x * s + z * c];
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ---------------------------------------------------------------------------
// Collider helpers
// ---------------------------------------------------------------------------

interface BoxColliderOptions {
  surface?: SurfaceKind;
  tag?: string;
  rotationY?: number;
}

function addBoxCollider(
  kit: DistrictKit,
  id: string,
  x: number,
  yCenter: number,
  z: number,
  w: number,
  h: number,
  d: number,
  opts: BoxColliderOptions = {},
): void {
  kit.colliders.push({
    id,
    shape: 'cuboid',
    surface: opts.surface ?? 'concrete',
    position: { x, y: yCenter, z },
    rotation: opts.rotationY ? quatY(opts.rotationY) : undefined,
    halfExtents: { x: w / 2, y: h / 2, z: d / 2 },
    tag: opts.tag ?? 'obstacle',
  });
}

function addObstacle(
  kit: DistrictKit,
  id: string,
  type: string,
  label: string,
  x: number,
  y: number,
  z: number,
  size: Vec3,
  difficulty: 1 | 2 | 3,
  tags: string[],
): void {
  kit.obstacles.push({
    id,
    districtId: DISTRICT_ID,
    type,
    label,
    position: { x, y, z },
    size,
    difficulty,
    tags,
  } satisfies ObstacleDefinition);
}

function addGrind(
  kit: DistrictKit,
  id: string,
  kind: GrindTarget['kind'],
  start: Vec3,
  end: Vec3,
  surface: GrindTarget['surface'],
  radius: number,
  difficulty: 1 | 2 | 3,
  trickId?: string,
): void {
  kit.grinds.push({
    id,
    kind,
    start,
    end,
    radius,
    surface,
    difficulty,
    trickId,
    districtId: DISTRICT_ID,
  });
}

/** Visual box, no collider. `y` is the bottom. */
function visualBox(
  kit: DistrictKit,
  o: {
    w: number;
    h: number;
    d: number;
    x: number;
    y: number;
    z: number;
    material: THREE.Material | MaterialKey;
    rotationX?: number;
    rotationY?: number;
    rotationZ?: number;
    castShadow?: boolean;
    receiveShadow?: boolean;
    name?: string;
  },
): THREE.Mesh {
  return kit.box({
    w: o.w,
    h: o.h,
    d: o.d,
    x: o.x,
    y: o.y,
    z: o.z,
    material: o.material,
    rotationX: o.rotationX,
    rotationY: o.rotationY,
    rotationZ: o.rotationZ,
    collide: false,
    castShadow: o.castShadow ?? true,
    receiveShadow: o.receiveShadow ?? true,
    id: o.name,
  });
}

// ---------------------------------------------------------------------------
// Instanced-mesh batching
// ---------------------------------------------------------------------------

interface InstanceItem {
  matrix: THREE.Matrix4;
  color?: THREE.Color;
}

class Batch {
  private readonly items: InstanceItem[] = [];

  constructor(
    readonly geometry: THREE.BufferGeometry,
    readonly material: THREE.Material,
  ) {}

  add(
    x: number,
    y: number,
    z: number,
    opts: {
      rotX?: number;
      rotY?: number;
      rotZ?: number;
      sx?: number;
      sy?: number;
      sz?: number;
      color?: string;
    } = {},
  ): void {
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0, 'YXZ'),
    );
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      quat,
      new THREE.Vector3(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1),
    );
    this.items.push({ matrix, color: opts.color ? new THREE.Color(opts.color) : undefined });
  }

  get count(): number {
    return this.items.length;
  }

  build(root: THREE.Group, castShadow = true, receiveShadow = true): THREE.InstancedMesh | null {
    if (this.items.length === 0) return null;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, this.items.length);
    let hasColor = false;
    for (const item of this.items) {
      if (item.color) hasColor = true;
    }
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      mesh.setMatrixAt(i, item.matrix);
      if (hasColor) mesh.setColorAt(i, item.color ?? WHITE);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    root.add(mesh);
    return mesh;
  }
}

const WHITE = new THREE.Color(0xffffff);

// ---------------------------------------------------------------------------
// Canvas / sign helpers (node-safe: draw closures are only run in a browser)
// ---------------------------------------------------------------------------

type Draw2D = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

interface CanvasMatOptions {
  fallback?: string;
  side?: THREE.Side;
  glow?: boolean;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
}

function makeCanvasMaterial(draw: Draw2D, texW: number, texH: number, opts: CanvasMatOptions = {}): THREE.Material {
  if (!HAS_DOM) {
    return new THREE.MeshStandardMaterial({
      color: opts.fallback ?? '#d8d0bd',
      emissive: new THREE.Color(opts.fallback ?? '#d8d0bd'),
      emissiveIntensity: opts.glow ? 0.18 : 0.03,
      roughness: opts.roughness ?? 0.8,
      metalness: opts.metalness ?? 0.05,
      side: opts.side ?? THREE.FrontSide,
    });
  }
  const tex = makeTextTexture(draw, Math.max(32, Math.round(texW)), Math.max(32, Math.round(texH)));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: opts.emissiveIntensity ?? (opts.glow ? 0.38 : 0),
    roughness: opts.roughness ?? 0.62,
    metalness: opts.metalness ?? 0.04,
    side: opts.side ?? THREE.FrontSide,
  });
  if (opts.glow) {
    mat.emissiveMap = tex;
  }
  return mat;
}

function makeSignMesh(width: number, height: number, draw: Draw2D, opts: CanvasMatOptions = {}): THREE.Mesh {
  const texW = clamp(Math.round(width * 52), 128, 1024);
  const texH = clamp(Math.round(texW * (height / width)), 48, 1024);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    makeCanvasMaterial(draw, texW, texH, { glow: true, ...opts }),
  );
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

function placeSign(
  root: THREE.Group,
  mesh: THREE.Mesh,
  x: number,
  y: number,
  z: number,
  rotY = 0,
): THREE.Mesh {
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  root.add(mesh);
  return mesh;
}

function fillFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number,
  weight: string,
  color: string,
  family = 'Impact, "Arial Black", "Arial Narrow", sans-serif',
): void {
  let size = maxHeight;
  do {
    ctx.font = `${weight} ${Math.round(size)}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth || size <= 9) break;
    size -= 2;
  } while (size > 9);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function grain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  count: number,
  colors: string[],
  minR = 0.5,
  maxR = 2.4,
  alpha = 0.16,
): void {
  const rnd = mulberry32(seed);
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[i % colors.length];
    const radius = minR + rnd() * (maxR - minR);
    ctx.beginPath();
    ctx.arc(rnd() * w, rnd() * h, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBrandPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  o: {
    title: string;
    sub?: string;
    bg: string;
    fg: string;
    accent: string;
    neon?: boolean;
    seed?: number;
  },
): void {
  ctx.fillStyle = o.bg;
  ctx.fillRect(0, 0, w, h);
  // Painted border + bolts.
  ctx.strokeStyle = o.accent;
  ctx.lineWidth = Math.max(3, h * 0.035);
  ctx.strokeRect(h * 0.05, h * 0.06, w - h * 0.1, h - h * 0.12);
  const rnd = mulberry32(o.seed ?? hashString(o.title));
  ctx.fillStyle = o.accent;
  for (let i = 0; i < 8; i++) {
    const x = h * 0.06 + rnd() * (w - h * 0.12);
    const y = h * 0.08 + rnd() * (h - h * 0.16);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1, h * 0.008), 0, Math.PI * 2);
    ctx.fill();
  }
  if (o.neon) {
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = o.accent;
    ctx.fillRect(w * 0.06, h * 0.2, w * 0.88, h * 0.58);
    ctx.restore();
  }
  const subHeight = o.sub ? h * 0.22 : 0;
  fillFittedText(ctx, o.title, w * 0.5, h * (o.sub ? 0.42 : 0.52), w * 0.88, h * 0.47, '900', o.fg);
  if (o.sub) {
    fillFittedText(
      ctx,
      o.sub,
      w * 0.5,
      h * 0.77,
      w * 0.82,
      Math.max(12, subHeight),
      '700',
      o.accent,
      '"Arial Narrow", Arial, sans-serif',
    );
  }
  grain(ctx, w, h, (o.seed ?? 7) + 3, Math.min(220, Math.round(w * 0.16)), [o.fg, o.accent], 0.4, 1.6, 0.08);
}

function drawVerticalPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  o: { word: string; bg: string; fg: string; accent: string },
): void {
  ctx.fillStyle = o.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = o.accent;
  ctx.lineWidth = Math.max(3, w * 0.035);
  ctx.strokeRect(w * 0.1, h * 0.015, w * 0.8, h * 0.97);
  const letters = [...o.word.toUpperCase()];
  const cell = (h * 0.9) / Math.max(1, letters.length);
  for (let i = 0; i < letters.length; i++) {
    fillFittedText(
      ctx,
      letters[i],
      w * 0.5,
      h * 0.085 + cell * (i + 0.5),
      w * 0.66,
      cell * 0.82,
      '900',
      o.fg,
    );
  }
  // Warm bulb dots down both edges.
  ctx.fillStyle = o.accent;
  for (let i = 0; i < letters.length; i++) {
    const y = h * 0.085 + cell * (i + 0.5);
    ctx.beginPath();
    ctx.arc(w * 0.18, y, w * 0.025, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(w * 0.82, y, w * 0.025, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStorefront(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  o: {
    seed: number;
    interiorA: string;
    interiorB: string;
    accent: string;
    door: 'left' | 'right';
    decks?: boolean;
    records?: boolean;
    groceries?: boolean;
  },
): void {
  const rnd = mulberry32(o.seed);
  // Ink frame.
  ctx.fillStyle = '#171311';
  ctx.fillRect(0, 0, w, h);
  const frame = Math.round(h * 0.06);
  const glassX = frame;
  const glassY = frame;
  const glassW = w - frame * 2;
  const glassH = h - frame * 2;
  const gradient = ctx.createLinearGradient(0, glassY, 0, glassY + glassH);
  gradient.addColorStop(0, o.interiorA);
  gradient.addColorStop(0.56, o.interiorB);
  gradient.addColorStop(1, '#6e4635');
  ctx.fillStyle = gradient;
  ctx.fillRect(glassX, glassY, glassW, glassH);

  // Warm interior pendant lamps.
  for (let i = 0; i < 4; i++) {
    const lx = glassX + glassW * (0.16 + i * 0.22);
    ctx.strokeStyle = 'rgba(26,22,21,0.72)';
    ctx.lineWidth = Math.max(1, h * 0.008);
    ctx.beginPath();
    ctx.moveTo(lx, glassY);
    ctx.lineTo(lx, glassY + glassH * 0.26);
    ctx.stroke();
    ctx.fillStyle = '#ffe1a0';
    ctx.beginPath();
    ctx.arc(lx, glassY + glassH * 0.32, Math.max(2, h * 0.026), 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#ffcf7a';
    ctx.beginPath();
    ctx.arc(lx, glassY + glassH * 0.32, h * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Interior silhouettes: counter, shelves, plants.
  ctx.fillStyle = 'rgba(42,29,24,0.5)';
  ctx.fillRect(glassX + glassW * 0.06, glassY + glassH * 0.62, glassW * 0.42, glassH * 0.2);
  const shelfCount = 3;
  for (let s = 0; s < shelfCount; s++) {
    const sy = glassY + glassH * (0.45 + s * 0.11);
    ctx.fillStyle = 'rgba(31,23,20,0.38)';
    ctx.fillRect(glassX + glassW * 0.56, sy, glassW * 0.35, Math.max(2, h * 0.018));
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = ['#f2b33d', '#e3437a', '#2f8f9a', '#f5ead6', '#7a3ea8'][i % 5];
      const sw = Math.max(2, glassW * 0.024);
      ctx.fillRect(glassX + glassW * (0.58 + i * 0.06), sy - h * 0.055, sw, h * 0.05);
    }
  }
  if (o.decks) {
    for (let i = 0; i < 4; i++) {
      const dx = glassX + glassW * (0.13 + i * 0.09);
      ctx.save();
      ctx.translate(dx, glassY + glassH * 0.56);
      ctx.rotate(-0.12 + i * 0.06);
      ctx.fillStyle = ['#e3437a', '#f2b33d', '#2f8f9a', '#f5ead6'][i % 4];
      ctx.fillRect(0, 0, glassW * 0.045, glassH * 0.18);
      ctx.fillStyle = '#1a1615';
      ctx.fillRect(glassW * 0.008, glassH * 0.05, glassW * 0.029, glassH * 0.02);
      ctx.restore();
    }
  }
  if (o.records) {
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = '#1a1615';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(glassX + glassW * (0.64 + i * 0.045), glassY + glassH * 0.37, glassW * 0.03, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (o.groceries) {
    ctx.fillStyle = '#2f8f9a';
    ctx.fillRect(glassX + glassW * 0.1, glassY + glassH * 0.75, glassW * 0.3, glassH * 0.09);
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = ['#f2b33d', '#8fd0c8', '#e3437a'][i % 3];
      ctx.beginPath();
      ctx.arc(glassX + glassW * (0.13 + i * 0.05), glassY + glassH * 0.73, h * 0.023, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Plant silhouettes.
  ctx.strokeStyle = '#274f3c';
  ctx.lineWidth = Math.max(2, h * 0.01);
  for (let i = 0; i < 3; i++) {
    const px = glassX + glassW * (0.5 + i * 0.11);
    const py = glassY + glassH * 0.82;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(px - 10, py - h * 0.08, px - 4, py - h * 0.16);
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(px + 12, py - h * 0.07, px + 6, py - h * 0.18);
    ctx.stroke();
  }

  // Door with a push bar.
  const doorW = glassW * 0.2;
  const doorX = o.door === 'left' ? glassX + glassW * 0.03 : glassX + glassW * 0.77;
  ctx.fillStyle = 'rgba(21,26,27,0.9)';
  ctx.fillRect(doorX, glassY + glassH * 0.28, doorW, glassH * 0.72);
  ctx.strokeStyle = o.accent;
  ctx.lineWidth = Math.max(2, h * 0.012);
  ctx.strokeRect(doorX, glassY + glassH * 0.28, doorW, glassH * 0.72);
  ctx.fillStyle = o.accent;
  ctx.fillRect(doorX + doorW * 0.14, glassY + glassH * 0.58, doorW * 0.72, Math.max(2, h * 0.018));
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(doorX + doorW * 0.2, glassY + glassH * 0.46, Math.max(2, h * 0.012), 0, Math.PI * 2);
  ctx.fill();

  // Mullions.
  ctx.fillStyle = '#171311';
  for (let i = 1; i < 4; i++) {
    ctx.fillRect(glassX + (glassW / 4) * i - Math.max(1, w * 0.003), glassY, Math.max(2, w * 0.006), glassH);
  }
  // Reflection streaks.
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#fff7e2';
  ctx.beginPath();
  ctx.moveTo(glassX, glassY + glassH * 0.15);
  ctx.lineTo(glassX + glassW * 0.38, glassY);
  ctx.lineTo(glassX + glassW * 0.24, glassY + glassH);
  ctx.lineTo(glassX, glassY + glassH * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // Kickplate.
  ctx.fillStyle = '#24201d';
  ctx.fillRect(glassX, glassY + glassH * 0.94, glassW, glassH * 0.06);
  // OPEN light.
  ctx.fillStyle = 'rgba(26,22,21,0.8)';
  ctx.fillRect(glassX + glassW * 0.42, glassY + glassH * 0.08, glassW * 0.16, glassH * 0.09);
  fillFittedText(
    ctx,
    'OPEN',
    glassX + glassW * 0.5,
    glassY + glassH * 0.125,
    glassW * 0.14,
    glassH * 0.07,
    '700',
    o.accent,
  );
  // Fine grain.
  grain(ctx, w, h, o.seed + 17, 160, ['#fff3d4', '#1a1615'], 0.4, 1.5, 0.08);
}

function drawWindowTexture(ctx: CanvasRenderingContext2D, w: number, h: number, lit: boolean, seed: number): void {
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#2b2622';
  ctx.fillRect(0, 0, w, h);
  const frame = Math.round(w * 0.09);
  const gradient = ctx.createLinearGradient(0, frame, 0, h - frame);
  if (lit) {
    gradient.addColorStop(0, '#ffdca6');
    gradient.addColorStop(0.55, '#ffc47e');
    gradient.addColorStop(1, '#a96a43');
  } else {
    gradient.addColorStop(0, '#7fb8c9');
    gradient.addColorStop(0.42, '#355f6c');
    gradient.addColorStop(1, '#1c3038');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(frame, frame, w - frame * 2, h - frame * 2);
  // Mullions.
  ctx.fillStyle = '#2b2622';
  ctx.fillRect(w * 0.48, frame, Math.max(2, w * 0.04), h - frame * 2);
  ctx.fillRect(frame, h * 0.46, w - frame * 2, Math.max(2, h * 0.03));
  // Curtain / blinds.
  if (lit) {
    ctx.fillStyle = 'rgba(88,54,36,0.35)';
    ctx.fillRect(frame, frame, (w - frame * 2) * 0.24, h - frame * 2);
    // Desk lamp silhouette.
    ctx.fillStyle = '#4a3224';
    ctx.beginPath();
    ctx.arc(w * 0.72, h * 0.7, w * 0.07, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Cloud reflection.
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#ffe6c4';
    ctx.beginPath();
    ctx.ellipse(w * 0.66, h * 0.25, w * 0.28, h * 0.09, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Sill.
  ctx.fillStyle = '#5c5046';
  ctx.fillRect(0, h - Math.max(3, h * 0.045), w, Math.max(3, h * 0.045));
  grain(ctx, w, h, seed + 9, 70, lit ? ['#fff0cb', '#7a4e33'] : ['#cfe3e8', '#142731'], 0.4, 1.2, 0.1);
  void rnd;
}

function drawAwningTexture(ctx: CanvasRenderingContext2D, w: number, h: number, a: string, b: string): void {
  ctx.fillStyle = b;
  ctx.fillRect(0, 0, w, h);
  const stripe = w / 10;
  ctx.fillStyle = a;
  for (let i = 0; i < 10; i += 2) ctx.fillRect(i * stripe, 0, stripe, h);
  // Seam shading and subtle dirt.
  ctx.fillStyle = 'rgba(26,22,21,0.18)';
  ctx.fillRect(0, h * 0.86, w, h * 0.14);
  grain(ctx, w, h, 23, 80, ['#1a1615', '#fff3d4'], 0.4, 1.4, 0.06);
}

function drawPosterTexture(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, title: string): void {
  const rnd = mulberry32(seed);
  const palettes = [
    { bg: '#173b46', fg: '#ffd166', accent: '#e3437a' },
    { bg: '#f2b33d', fg: '#1a1615', accent: '#2f8f9a' },
    { bg: '#e3437a', fg: '#fff3d4', accent: '#2e667c' },
    { bg: '#f5ead6', fg: '#1a1615', accent: '#e5613f' },
  ];
  const pal = palettes[seed % palettes.length];
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  // Sun / wave geometry.
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.arc(w * 0.68, h * 0.3, w * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.fg;
  for (let i = 0; i < 4; i++) {
    ctx.globalAlpha = 0.2 + i * 0.14;
    ctx.fillRect(0, h * (0.56 + i * 0.08), w, h * 0.04);
  }
  ctx.globalAlpha = 1;
  // Skater silhouette.
  ctx.strokeStyle = pal.fg;
  ctx.lineWidth = Math.max(4, w * 0.025);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.3, h * 0.66);
  ctx.lineTo(w * 0.36, h * 0.48);
  ctx.lineTo(w * 0.48, h * 0.42);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w * 0.36, h * 0.52);
  ctx.lineTo(w * 0.5, h * 0.58);
  ctx.moveTo(w * 0.38, h * 0.6);
  ctx.lineTo(w * 0.3, h * 0.72);
  ctx.stroke();
  ctx.fillStyle = pal.fg;
  ctx.fillRect(w * 0.24, h * 0.72, w * 0.34, h * 0.035);
  ctx.beginPath();
  ctx.arc(w * 0.27, h * 0.775, w * 0.045, 0, Math.PI * 2);
  ctx.arc(w * 0.55, h * 0.775, w * 0.045, 0, Math.PI * 2);
  ctx.fill();
  // Title + border.
  ctx.strokeStyle = pal.fg;
  ctx.lineWidth = Math.max(3, w * 0.02);
  ctx.strokeRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9);
  ctx.save();
  ctx.translate(w * 0.5, h * 0.16);
  ctx.rotate(-0.03);
  fillFittedText(ctx, title, 0, 0, w * 0.8, h * 0.11, '900', pal.fg);
  ctx.restore();
  fillFittedText(
    ctx,
    'SIDEWALK SALE • MARISOL BAY',
    w * 0.5,
    h * 0.9,
    w * 0.8,
    h * 0.05,
    '700',
    pal.accent,
    '"Arial Narrow", Arial, sans-serif',
  );
  // Tape corners.
  ctx.fillStyle = 'rgba(238,224,192,0.55)';
  ctx.fillRect(0, 0, w * 0.2, h * 0.06);
  ctx.fillRect(w * 0.8, h * 0.94, w * 0.2, h * 0.06);
  grain(ctx, w, h, seed + 7, 90, ['#1a1615', '#fff3d4'], 0.4, 1.6, 0.1);
  void rnd;
}

function drawMuralTexture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  title: string,
  palette: [string, string, string, string],
): void {
  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, w, h);
  const rnd = mulberry32(seed);
  // Abstract sun / hills.
  ctx.fillStyle = palette[1];
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.28, Math.min(w, h) * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = palette[2];
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w * (0.1 + i * 0.05), h * (0.6 + rnd() * 0.08));
    ctx.lineTo(w * (0.36 + i * 0.12), h);
    ctx.closePath();
    ctx.fill();
  }
  // Skateboard / rays.
  ctx.strokeStyle = palette[3];
  ctx.lineWidth = Math.max(4, w * 0.008);
  for (let i = 0; i < 7; i++) {
    const a = -0.9 + i * 0.3;
    ctx.beginPath();
    ctx.moveTo(w * 0.72, h * 0.28);
    ctx.lineTo(w * 0.72 + Math.cos(a) * w * 0.32, h * 0.28 + Math.sin(a) * h * 0.42);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(-0.12);
  ctx.fillStyle = palette[1];
  ctx.fillRect(-w * 0.16, -h * 0.035, w * 0.32, h * 0.07);
  ctx.fillStyle = palette[3];
  ctx.fillRect(-w * 0.14, -h * 0.05, w * 0.28, h * 0.018);
  ctx.restore();
  fillFittedText(ctx, title, w * 0.5, h * 0.79, w * 0.86, h * 0.13, '900', palette[1]);
  grain(ctx, w, h, seed + 23, 140, [palette[0], palette[1], '#1a1615'], 0.5, 2.2, 0.08);
}

// ---------------------------------------------------------------------------
// Custom wedge geometry (ramps, hubba, speed table)
// ---------------------------------------------------------------------------

interface WedgePoint {
  z: number;
  y: number;
}

interface WedgeOptions {
  id: string;
  x: number;
  z: number;
  width: number;
  baseY?: number;
  rotationY?: number;
  points: WedgePoint[];
  material: THREE.Material;
  surface: SurfaceKind;
  tag: string;
  openHigh?: boolean;
  openLow?: boolean;
  castShadow?: boolean;
}

/**
 * Extrudes a profile along X into a closed-ish solid. The profile should list
 * points with decreasing z so the top faces get upward normals. Sides and
 * bottom are included; end caps can be left open where a landing abuts.
 */
function addWedge(kit: DistrictKit, o: WedgeOptions): THREE.Mesh {
  const W = o.width / 2;
  const pts = o.points;
  const n = pts.length;
  const positions: number[] = [];
  const indices: number[] = [];

  // Top vertices: left/right for each profile point.
  for (const p of pts) {
    positions.push(-W, p.y, p.z, W, p.y, p.z);
  }
  // Base vertices mirrored at y=0.
  const baseStart = n * 2;
  for (const p of pts) {
    positions.push(-W, 0, p.z, W, 0, p.z);
  }
  const top = (i: number): number => i * 2;
  const topR = (i: number): number => i * 2 + 1;
  const base = (i: number): number => baseStart + i * 2;
  const baseR = (i: number): number => baseStart + i * 2 + 1;

  for (let i = 0; i < n - 1; i++) {
    // Top surface (z decreases along the profile, so this winds upward).
    indices.push(top(i), topR(i), topR(i + 1));
    indices.push(top(i), topR(i + 1), top(i + 1));
    // Left side.
    indices.push(top(i), base(i), base(i + 1));
    indices.push(top(i), base(i + 1), top(i + 1));
    // Right side.
    indices.push(topR(i), topR(i + 1), baseR(i + 1));
    indices.push(topR(i), baseR(i + 1), baseR(i));
    // Bottom.
    indices.push(base(i), baseR(i), baseR(i + 1));
    indices.push(base(i), baseR(i + 1), base(i + 1));
  }
  if (!o.openLow) {
    indices.push(top(0), topR(0), baseR(0));
    indices.push(top(0), baseR(0), base(0));
  }
  if (!o.openHigh) {
    const last = n - 1;
    indices.push(top(last), base(last), baseR(last));
    indices.push(top(last), baseR(last), topR(last));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, o.material);
  mesh.position.set(o.x, o.baseY ?? 0, o.z);
  mesh.rotation.y = o.rotationY ?? 0;
  mesh.castShadow = o.castShadow ?? true;
  mesh.receiveShadow = true;
  mesh.name = o.id;
  kit.root.add(mesh);

  kit.colliders.push({
    id: `${o.id}:col`,
    shape: 'trimesh',
    surface: o.surface,
    position: { x: o.x, y: o.baseY ?? 0, z: o.z },
    rotation: o.rotationY ? quatY(o.rotationY) : undefined,
    vertices: positions,
    indices,
    tag: o.tag,
  } satisfies ColliderSpec);

  return mesh;
}

// ---------------------------------------------------------------------------
// Props & rail helpers
// ---------------------------------------------------------------------------

function addRailWithPosts(
  kit: DistrictKit,
  postBatch: Batch,
  o: {
    id: string;
    label?: string;
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    y1: number;
    y2: number;
    radius?: number;
    groundY?: number;
    surface?: 'metal' | 'concrete' | 'marble' | 'wood';
    difficulty?: 1 | 2 | 3;
    trickId?: string;
    postSpacing?: number;
    groundAt?: (t: number) => number;
  },
): void {
  kit.rail({
    id: o.id,
    label: o.label,
    x1: o.x1,
    z1: o.z1,
    x2: o.x2,
    z2: o.z2,
    y1: o.y1,
    y2: o.y2,
    radius: o.radius ?? 0.032,
    groundY: o.groundY ?? 0,
    posts: false,
    surface: o.surface ?? 'metal',
    difficulty: o.difficulty ?? 1,
    trickId: o.trickId,
  });
  const flatLen = Math.hypot(o.x2 - o.x1, o.z2 - o.z1);
  const spacing = o.postSpacing ?? 2.4;
  const count = Math.max(2, Math.round(flatLen / spacing) + 1);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const px = o.x1 + (o.x2 - o.x1) * t;
    const pz = o.z1 + (o.z2 - o.z1) * t;
    const top = o.y1 + (o.y2 - o.y1) * t;
    const ground = o.groundAt ? o.groundAt(t) : (o.groundY ?? 0);
    const h = Math.max(0.12, top - ground);
    postBatch.add(px, ground + h / 2, pz, { sy: h });
  }
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export function buildDowntownDistrict(): DistrictBuild {
  const kit = new DistrictKit(DISTRICT_ID, 'Marigold Street');
  const root = kit.root;
  root.userData.tagline = 'Neon storefronts, alleys and a hillside of handrails.';

  // --- Shared custom materials ------------------------------------------------
  const wedgeConcrete = new THREE.MeshStandardMaterial({
    color: '#b8b1a2',
    roughness: 0.93,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const wedgeConcreteDark = new THREE.MeshStandardMaterial({
    color: '#8b877d',
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const wedgeAsphalt = new THREE.MeshStandardMaterial({
    color: '#3d4142',
    roughness: 0.97,
    metalness: 0.01,
    side: THREE.DoubleSide,
  });
  const bulbMaterial = new THREE.MeshBasicMaterial({ color: '#ffddb0' });
  const neonPinkMaterial = new THREE.MeshBasicMaterial({ color: '#ff5f9c' });
  const windowLitMaterial = makeCanvasMaterial(
    (ctx, w, h) => drawWindowTexture(ctx, w, h, true, 11),
    128,
    192,
    { fallback: '#ffd9a0', glow: true, emissiveIntensity: 0.5, roughness: 0.45 },
  );
  const windowDarkMaterial = makeCanvasMaterial(
    (ctx, w, h) => drawWindowTexture(ctx, w, h, false, 29),
    128,
    192,
    { fallback: '#315966', glow: false, roughness: 0.38 },
  );

  // --- Shared geometries for instancing --------------------------------------
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitPost = new THREE.CylinderGeometry(0.045, 0.05, 1, 6);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);
  const windowGeo = new THREE.PlaneGeometry(1.1, 1.5);
  const lampPoleGeo = new THREE.CylinderGeometry(0.075, 0.11, 5.3, 8);
  const lampArmGeo = new THREE.BoxGeometry(1.6, 0.08, 0.08);
  const lampHeadGeo = new THREE.BoxGeometry(0.55, 0.16, 0.3);
  const carWheelGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.22, 12);
  const planterGeo = new THREE.BoxGeometry(1, 1, 1);
  const flowerGeo = new THREE.SphereGeometry(0.08, 5, 4);
  const coneGeo = new THREE.ConeGeometry(0.24, 0.65, 8);
  const meterPoleGeo = new THREE.CylinderGeometry(0.035, 0.045, 1.0, 6);
  const meterHeadGeo = new THREE.BoxGeometry(0.22, 0.28, 0.14);
  const newsBoxGeo = new THREE.BoxGeometry(0.55, 0.9, 0.45);
  const trashBodyGeo = new THREE.CylinderGeometry(0.32, 0.28, 0.9, 10);
  const trashLidGeo = new THREE.CylinderGeometry(0.35, 0.33, 0.08, 10);
  const hydrantBodyGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.55, 8);
  const hydrantCapGeo = new THREE.CylinderGeometry(0.1, 0.14, 0.18, 8);

  const batches = {
    windowsLit: new Batch(windowGeo, windowLitMaterial),
    windowsDark: new Batch(windowGeo, windowDarkMaterial),
    whitePaint: new Batch(unitBox, materials.white),
    yellowPaint: new Batch(unitBox, materials.yellow),
    lampPoles: new Batch(lampPoleGeo, materials.steelDark),
    lampArms: new Batch(lampArmGeo, materials.steelDark),
    lampHeads: new Batch(lampHeadGeo, bulbMaterial),
    lampBulbs: new Batch(unitSphere, bulbMaterial),
    lampBanners: new Batch(new THREE.PlaneGeometry(1.05, 0.7), makeCanvasMaterial(
      (ctx, w, h) => {
        ctx.fillStyle = '#3b1f36';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f2b33d';
        ctx.lineWidth = 8;
        ctx.strokeRect(6, 6, w - 12, h - 12);
        fillFittedText(ctx, 'MARIGOLD', w / 2, h * 0.45, w * 0.84, h * 0.28, '900', '#f5ead6');
        fillFittedText(ctx, 'STREET', w / 2, h * 0.72, w * 0.7, h * 0.2, '700', '#e3437a');
      },
      256,
      160,
      { fallback: '#3b1f36', glow: true, emissiveIntensity: 0.25 },
    )),
    planterBoxes: new Batch(planterGeo, materials.terracotta),
    treeTrunks: new Batch(new THREE.CylinderGeometry(0.11, 0.16, 1, 6), materials.bark),
    treeCrownsA: new Batch(new THREE.IcosahedronGeometry(1, 1), materials.green),
    treeCrownsB: new Batch(new THREE.IcosahedronGeometry(1, 1), materials.palmLeaf),
    flowers: new Batch(flowerGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' })),
    benchSeats: new Batch(unitBox, materials.wood),
    benchBacks: new Batch(unitBox, materials.woodDark),
    benchLegs: new Batch(unitBox, materials.steelDark),
    trashBodies: new Batch(trashBodyGeo, materials.steelDark),
    trashLids: new Batch(trashLidGeo, materials.steel),
    hydrantBodies: new Batch(hydrantBodyGeo, materials.red),
    hydrantCaps: new Batch(hydrantCapGeo, materials.gold),
    newsBoxes: new Batch(newsBoxGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7 })),
    trafficLenses: new Batch(new THREE.BoxGeometry(0.28, 0.24, 0.06), new THREE.MeshBasicMaterial({ color: '#ffffff' })),
    meterPoles: new Batch(meterPoleGeo, materials.steelDark),
    meterHeads: new Batch(meterHeadGeo, materials.steel),
    cones: new Batch(coneGeo, materials.orange),
    coneBases: new Batch(unitBox, materials.orange),
    railPosts: new Batch(unitPost, materials.brushedSteel),
    stringBulbs: new Batch(unitSphere, bulbMaterial),
    lanterns: new Batch(unitSphere, new THREE.MeshBasicMaterial({ color: '#ffffff' })),
    parkingPillars: new Batch(unitBox, materials.concrete),
    carWheels: new Batch(carWheelGeo, materials.rubber),
  };

  // =========================================================================
  // 1. Street, crossings, sidewalks and speed table
  // =========================================================================

  function addApron(
    x: number,
    z: number,
    w: number,
    d: number,
    materialKey: MaterialKey,
    y = 0.004,
  ): void {
    kit.box({
      w,
      h: 0.02,
      d,
      x,
      z,
      y,
      material: materialKey,
      collide: false,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // Main street asphalt (visual only; global ground collider is at y=0).
  addApron(0, 3, 14, 78, 'asphalt', 0.0);
  // Cross streets at z=±19 (z bands ±16..±22).
  addApron(0, 19, 92, 6, 'asphaltCracked', 0.001);
  addApron(0, -19, 92, 6, 'asphaltCracked', 0.001);
  // Alley and rear service lane.
  addApron((ALLEY.x0 + ALLEY.x1) / 2, (ALLEY.z0 + ALLEY.z1) / 2, ALLEY.x1 - ALLEY.x0, ALLEY.z1 - ALLEY.z0, 'asphalt', 0.001);
  addApron(-36, 0, 4, 32, 'asphaltCracked', 0.001);
  // Parking ground floor.
  kit.box({
    w: 20,
    h: 0.02,
    d: 16,
    x: 30,
    z: 8,
    y: 0.002,
    material: 'polishedConcrete',
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });

  // Raised sidewalks and plazas. Each is a visible slab with a cuboid top.
  function addWalk(
    id: string,
    x: number,
    z: number,
    w: number,
    d: number,
    material: MaterialKey = 'concreteLight',
    height = WALK,
  ): void {
    kit.box({
      id,
      w,
      h: height,
      d,
      x,
      z,
      y: 0,
      material,
      surface: 'concrete',
      tag: 'sidewalk',
    });
  }

  // West sidewalks (the alley mouth is a ground-level gap).
  addWalk('downtown:walk:w-south', -9.75, 32, 5.5, 20);
  addWalk('downtown:walk:w-mid', -9.75, 10.2, 5.5, 11.6);
  addWalk('downtown:walk:w-hardware', -9.75, -8, 5.5, 16);
  addWalk('downtown:walk:w-north', -9.75, -29, 5.5, 14);
  addWalk('downtown:walk:w-theatre', -15.25, -29, 5.5, 14);

  // East sidewalks and the broad theatre/radio plaza.
  addWalk('downtown:walk:e-south', 9.75, 32, 5.5, 20);
  addWalk('downtown:walk:e-mid', 9.75, 0, 5.5, 32);
  addWalk('downtown:walk:e-north', 9.75, -29, 5.5, 14);
  addWalk('downtown:walk:e-plaza', 18.25, -18, 11.5, 36);
  addWalk('downtown:walk:e-parking', 16.25, 8, 7.5, 16);

  // Painted curb nosing strips.
  function addCurbPaint(x: number, z: number, length: number): void {
    batches.whitePaint.add(x, WALK + 0.01, z, { sx: 0.09, sy: 0.035, sz: length });
  }
  addCurbPaint(-6.99, 32, 19.6);
  addCurbPaint(-6.99, 10.2, 11.2);
  addCurbPaint(-6.99, -8, 15.6);
  addCurbPaint(-6.99, -29, 13.6);
  addCurbPaint(6.99, 32, 19.6);
  addCurbPaint(6.99, 0, 31.6);
  addCurbPaint(6.99, -29, 13.6);

  // Speed table (a gentle full-width hump at z≈10.5).
  addWedge(kit, {
    id: 'downtown:speed-table',
    x: 0,
    z: 10.5,
    width: 12,
    points: [
      { z: 1.3, y: 0 },
      { z: 0.78, y: 0.16 },
      { z: -0.78, y: 0.16 },
      { z: -1.3, y: 0 },
    ],
    material: wedgeAsphalt,
    surface: 'asphalt',
    tag: 'speedhump',
    openLow: true,
    openHigh: true,
    castShadow: false,
  });
  addObstacle(
    kit,
    'downtown:obstacle:speed-table',
    'bank',
    'Marigold speed table',
    0,
    0.16,
    10.5,
    { x: 12, y: 0.16, z: 2.6 },
    1,
    ['bank', 'speed', 'crossing'],
  );
  // White chevrons on the crest.
  for (let i = -2; i <= 2; i++) {
    batches.whitePaint.add(i * 2.1, 0.168, 10.5, { sx: 0.9, sy: 0.01, sz: 0.55 });
  }

  // Lane markings (all instanced paint).
  function addLaneDashes(x: number, color: Batch): void {
    for (let z = -33; z <= 40; z += 6.2) {
      if (z > 13 && z < 25) continue;
      if (z > -25 && z < -13) continue;
      color.add(x, 0.026, z, { sx: 0.13, sy: 0.006, sz: 2.7 });
    }
  }
  addLaneDashes(3.55, batches.whitePaint);
  addLaneDashes(-3.55, batches.whitePaint);
  batches.yellowPaint.add(0.16, 0.027, 3, { sx: 0.12, sy: 0.006, sz: 72 });
  batches.yellowPaint.add(-0.16, 0.027, 3, { sx: 0.12, sy: 0.006, sz: 72 });

  // Crosswalk zebra bars at both cross streets.
  for (const cz of [19, -19]) {
    for (let i = 0; i < 8; i++) {
      const x = -5.6 + i * 1.6;
      batches.whitePaint.add(x, 0.03, cz, { sx: 0.64, sy: 0.008, sz: 3.8 });
    }
    // Stop bars just outside the crossing.
    batches.whitePaint.add(0, 0.03, cz + Math.sign(cz) * 3.4, { sx: 12, sy: 0.008, sz: 0.22 });
  }

  // Manhole covers (visual).
  const manholeMat = materials.steelDark;
  for (const [x, z] of [
    [0.9, 14.2],
    [-2.6, 1.8],
    [3.2, -29],
  ] as const) {
    const manhole = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.02, 18), manholeMat);
    manhole.position.set(x, ROAD + 0.016, z);
    manhole.receiveShadow = true;
    root.add(manhole);
  }

  // =========================================================================
  // 2. Storefront rows
  // =========================================================================

  interface ShopSpec {
    key: string;
    name: string;
    sub: string;
    side: 'west' | 'east';
    z0: number;
    z1: number;
    height: number;
    depth: number;
    wall: MaterialKey;
    trim: MaterialKey;
    accent: string;
    awningA: string;
    awningB: string;
    frontX?: number;
    blade?: boolean;
    balcony?: boolean;
    roofAC?: boolean;
    seed: number;
    interiorA: string;
    interiorB: string;
    door: 'left' | 'right';
    decks?: boolean;
    records?: boolean;
    groceries?: boolean;
    signBg: string;
    signFg: string;
    bladeWord?: string;
  }

  const shops: ShopSpec[] = [
    {
      key: 'poe',
      name: 'POE & CO.',
      sub: 'COFFEE ROASTERS',
      side: 'west',
      z0: 22,
      z1: 38,
      height: 9.5,
      depth: 12,
      wall: 'brick',
      trim: 'cream',
      accent: '#f2b33d',
      awningA: '#f2b33d',
      awningB: '#f5ead6',
      blade: true,
      balcony: true,
      roofAC: true,
      seed: 101,
      interiorA: '#ffdca6',
      interiorB: '#b06c3f',
      door: 'right',
      signBg: '#1f4a3a',
      signFg: '#f5ead6',
      bladeWord: 'POE',
    },
    {
      key: 'wax',
      name: 'WAX POETIC',
      sub: 'RECORDS & WAX',
      side: 'west',
      z0: 4.4,
      z1: 9.5,
      height: 7.2,
      depth: 13,
      wall: 'cream',
      trim: 'pink',
      accent: '#e3437a',
      awningA: '#e3437a',
      awningB: '#f5ead6',
      seed: 202,
      interiorA: '#ffcf9e',
      interiorB: '#8b4461',
      door: 'left',
      records: true,
      signBg: '#311b2f',
      signFg: '#f5ead6',
    },
    {
      key: 'kook',
      name: 'KOOK PROOF',
      sub: 'SUNSCREEN & SUPPLY',
      side: 'west',
      z0: 9.5,
      z1: 14,
      height: 8.4,
      depth: 10,
      wall: 'teal',
      trim: 'yellow',
      accent: '#ffd166',
      awningA: '#2f8f9a',
      awningB: '#ffd166',
      seed: 303,
      interiorA: '#ffdca6',
      interiorB: '#3e8c8e',
      door: 'right',
      groceries: true,
      signBg: '#133d47',
      signFg: '#ffd166',
    },
    {
      key: 'hardware',
      name: 'MARIGOLD HARDWARE',
      sub: 'TOOLS • PAINT • KEYS',
      side: 'west',
      z0: -14,
      z1: 0,
      height: 11.5,
      depth: 13,
      wall: 'brickWarm',
      trim: 'gold',
      accent: '#f2b33d',
      awningA: '#f2b33d',
      awningB: '#1a1615',
      roofAC: true,
      seed: 404,
      interiorA: '#ffe3b0',
      interiorB: '#9c5b37',
      door: 'left',
      groceries: true,
      signBg: '#2d241e',
      signFg: '#ffd166',
    },
    {
      key: 'saltline',
      name: 'SALTLINE SUPPLY',
      sub: 'OUTFITTERS',
      side: 'west',
      z0: -36,
      z1: -24,
      height: 8.2,
      depth: 8.5,
      frontX: -17,
      wall: 'pink',
      trim: 'cream',
      accent: '#2f8f9a',
      awningA: '#2f8f9a',
      awningB: '#f5ead6',
      seed: 505,
      interiorA: '#ffe0b0',
      interiorB: '#b26b70',
      door: 'right',
      signBg: '#1f3b43',
      signFg: '#f5ead6',
    },
    {
      key: 'grit',
      name: 'GRIT & GOLD',
      sub: 'BURGERS • FRIES',
      side: 'east',
      z0: 22,
      z1: 29,
      height: 8.6,
      depth: 11,
      wall: 'brick',
      trim: 'cream',
      accent: '#f2b33d',
      awningA: '#c94833',
      awningB: '#f5ead6',
      seed: 606,
      interiorA: '#ffd18c',
      interiorB: '#a84930',
      door: 'left',
      signBg: '#2b1b18',
      signFg: '#ffd166',
    },
    {
      key: 'curb',
      name: 'CURB APPEAL',
      sub: 'SKATE CO. • EST. 1998',
      side: 'east',
      z0: 29,
      z1: 38,
      height: 12.5,
      depth: 11,
      wall: 'teal',
      trim: 'gold',
      accent: '#f2b33d',
      awningA: '#f2b33d',
      awningB: '#2f8f9a',
      blade: true,
      balcony: true,
      roofAC: true,
      seed: 707,
      interiorA: '#ffe0ad',
      interiorB: '#2f757d',
      door: 'right',
      decks: true,
      signBg: '#122f36',
      signFg: '#ffd166',
      bladeWord: 'CURB',
    },
    {
      key: 'radio',
      name: 'SIDEWALK RADIO',
      sub: '101.3 FM • ON AIR',
      side: 'east',
      z0: -14,
      z1: -3.4,
      height: 10.5,
      depth: 12,
      frontX: 24,
      wall: 'cream',
      trim: 'pink',
      accent: '#e3437a',
      awningA: '#e3437a',
      awningB: '#7a3ea8',
      blade: true,
      roofAC: false,
      seed: 808,
      interiorA: '#ffd2a1',
      interiorB: '#76445c',
      door: 'left',
      records: true,
      signBg: '#2b1d2b',
      signFg: '#f5ead6',
      bladeWord: 'ON AIR',
    },
  ];

  const awningCache = new Map<string, THREE.Material>();
  function awningMaterial(a: string, b: string): THREE.Material {
    const key = `${a}|${b}`;
    const cached = awningCache.get(key);
    if (cached) return cached;
    const mat = makeCanvasMaterial(
      (ctx, w, h) => drawAwningTexture(ctx, w, h, a, b),
      256,
      64,
      { fallback: a, glow: false, roughness: 0.82, side: THREE.DoubleSide },
    );
    awningCache.set(key, mat);
    return mat;
  }

  for (const shop of shops) {
    const width = shop.z1 - shop.z0;
    const zc = (shop.z0 + shop.z1) / 2;
    const outward = shop.side === 'west' ? 1 : -1;
    const frontX = shop.frontX ?? (shop.side === 'west' ? -12.5 : 12.5);
    const bodyX = frontX + (shop.side === 'west' ? -shop.depth / 2 : shop.depth / 2);

    // Solid building body.
    kit.box({
      id: `downtown:bldg:${shop.key}`,
      w: shop.depth,
      h: shop.height,
      d: width,
      x: bodyX,
      y: 0,
      z: zc,
      material: shop.wall,
      surface: shop.wall === 'brick' || shop.wall === 'brickWarm' ? 'brick' : 'concrete',
      tag: 'building',
      castShadow: true,
      receiveShadow: true,
    });

    // Big warm storefront window (canvas includes door, interior, reflections).
    // Saltline's raised stoop hides the lower wall, so that shopfront starts above it.
    const storefrontH = shop.key === 'saltline' ? 2.0 : 2.5;
    const storefrontY = shop.key === 'saltline' ? WALK + 0.82 + storefrontH / 2 : WALK + 1.45;
    const storefront = makeSignMesh(
      Math.max(2.6, width * 0.82),
      storefrontH,
      (ctx, w, h) =>
        drawStorefront(ctx, w, h, {
          seed: shop.seed,
          interiorA: shop.interiorA,
          interiorB: shop.interiorB,
          accent: shop.accent,
          door: shop.door,
          decks: shop.decks,
          records: shop.records,
          groceries: shop.groceries,
        }),
      {
        fallback: shop.interiorA,
        glow: true,
        emissiveIntensity: 0.32,
        roughness: 0.38,
        metalness: 0.12,
      },
    );
    placeSign(
      root,
      storefront,
      frontX + outward * 0.075,
      storefrontY,
      zc,
      outward > 0 ? Math.PI / 2 : -Math.PI / 2,
    );

    // Striped awning, tilted toward the street.
    const awning = kit.box({
      w: 1.25,
      h: 0.12,
      d: width * 0.8,
      x: frontX + outward * 0.62,
      y: 2.94,
      z: zc,
      material: awningMaterial(shop.awningA, shop.awningB),
      rotationZ: -0.12 * outward,
      collide: false,
      castShadow: true,
      receiveShadow: true,
    });
    awning.name = `awning:${shop.key}`;

    // Sign band above the awning.
    const signW = Math.max(2.6, width * 0.72);
    const brand = makeSignMesh(
      signW,
      0.95,
      (ctx, w, h) =>
        drawBrandPanel(ctx, w, h, {
          title: shop.name,
          sub: shop.sub,
          bg: shop.signBg,
          fg: shop.signFg,
          accent: shop.accent,
          seed: shop.seed,
          neon: shop.key === 'radio' || shop.key === 'curb',
        }),
      { fallback: shop.signBg, glow: true, emissiveIntensity: 0.42 },
    );
    placeSign(root, brand, frontX + outward * 0.085, 4.05, zc, outward > 0 ? Math.PI / 2 : -Math.PI / 2);

    // Thin metal backing strip gives the painted sign a physical edge.
    // (The awning + cornice carry enough depth; the sign plane stays flush.)

    // Cornice and parapet.
    visualBox(kit, {
      w: 0.45,
      h: 0.3,
      d: width + 0.36,
      x: frontX + outward * 0.16,
      y: shop.height - 0.32,
      z: zc,
      material: shop.trim,
      name: `cornice:${shop.key}`,
    });
    visualBox(kit, {
      w: 0.22,
      h: 0.62,
      d: width + 0.08,
      x: frontX + outward * 0.02,
      y: shop.height,
      z: zc,
      material: shop.wall,
      name: `parapet:${shop.key}`,
    });

    // Upper-floor windows (instanced planes).
    const cols = Math.max(2, Math.round(width / 2.5));
    const margin = 1.15;
    const span = Math.max(0.4, width - margin * 2);
    let floor = 0;
    for (let y = 4.45; y <= shop.height - 1.2; y += 2.55, floor++) {
      for (let c = 0; c < cols; c++) {
        const t = cols === 1 ? 0.5 : c / (cols - 1);
        const z = shop.z0 + margin + span * t;
        const lit = (floor * 3 + c + shop.seed) % 5 === 0;
        const batch = lit ? batches.windowsLit : batches.windowsDark;
        batch.add(frontX + outward * 0.04, y, z, {
          rotY: outward > 0 ? Math.PI / 2 : -Math.PI / 2,
          sx: 1,
          sy: 1,
        });
      }
    }

    // Blade sign (perpendicular to the facade, readable down the street).
    if (shop.blade) {
      const word = shop.bladeWord ?? shop.name.split(' ')[0];
      const bladeX = frontX + outward * 0.55;
      const bladeZ = shop.z0 + Math.min(1.35, width * 0.22);
      const blade = makeSignMesh(
        0.92,
        2.5,
        (ctx, w, h) =>
          drawVerticalPanel(ctx, w, h, {
            word,
            bg: '#1a1615',
            fg: shop.accent,
            accent: shop.signFg,
          }),
        { fallback: shop.accent, glow: true, emissiveIntensity: 0.7, side: THREE.DoubleSide },
      );
      placeSign(root, blade, bladeX, 5.8, bladeZ, 0);
    }

    // Balcony for two of the taller shops.
    if (shop.balcony) {
      const bx = frontX + outward * 0.48;
      visualBox(kit, {
        w: 1.0,
        h: 0.14,
        d: Math.min(4.4, width * 0.48),
        x: bx,
        y: 6.1,
        z: zc,
        material: 'concreteLight',
        name: `balcony:${shop.key}`,
      });
      const balconyW = Math.min(4.4, width * 0.48);
      visualBox(kit, {
        w: 0.06,
        h: 0.06,
        d: balconyW,
        x: frontX + outward * 0.98,
        y: 7.06,
        z: zc,
        material: 'brushedSteel',
        castShadow: false,
        name: `balcony-rail:${shop.key}`,
      });
    }

    // Rooftop AC box.
    if (shop.roofAC) {
      const ax = bodyX - 0.16 * shop.depth;
      const az = zc - 0.18 * width;
      visualBox(kit, {
        w: 1.4,
        h: 0.8,
        d: 1.1,
        x: ax,
        y: shop.height,
        z: az,
        material: 'steel',
        name: `roofac:${shop.key}`,
      });
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 10), materials.steelDark);
      fan.rotation.z = Math.PI / 2;
      fan.position.set(ax, shop.height + 0.48, az + 0.3);
      root.add(fan);
    }
  }

  // Side-wall windows on a few visible cross-street elevations.
  for (const [x, y, z, rotY] of [
    [-16, 5.2, 21.96, Math.PI],
    [-20.5, 5.2, 21.96, Math.PI],
    [-17.5, 8.2, 21.96, Math.PI],
    [-22, 6.0, -14.04, 0],
    [17.5, 6.2, 38.04, 0],
    [20.5, 6.2, 38.04, 0],
    [17.5, 9.4, 38.04, 0],
    [-28, 3.8, 4.36, Math.PI],
    [-31, 3.8, 4.36, Math.PI],
    [-28, 3.8, 0.04, 0],
    [-31, 3.8, 0.04, 0],
    [-37.96, 4.2, -6, Math.PI / 2],
    [-37.96, 4.2, 6, Math.PI / 2],
  ] as const) {
    batches.windowsDark.add(x, y, z, { rotY });
  }

  // =========================================================================
  // 3. Theatre / Marquee landmark (north end)
  // =========================================================================

  kit.box({
    id: 'downtown:theatre-body',
    w: 36,
    h: 15,
    d: 10,
    x: 0,
    y: 0,
    z: -41,
    material: 'marble',
    surface: 'marble',
    tag: 'building',
  });
  // Art-deco side towers.
  for (const side of [-1, 1]) {
    kit.box({
      id: `downtown:theatre-tower:${side > 0 ? 'e' : 'w'}`,
      w: 4.6,
      h: 17.6,
      d: 10.4,
      x: side * 15.5,
      y: 0,
      z: -40.8,
      material: 'cream',
      surface: 'concrete',
      tag: 'building',
    });
    // Neon vertical pinstripes.
    for (let i = 0; i < 3; i++) {
      visualBox(kit, {
        w: 0.08,
        h: 6.5,
        d: 0.08,
        x: side * 15.5 + (i - 1) * 0.6,
        y: 9.4,
        z: -35.57,
        material: 'neonCyan',
        castShadow: false,
        name: `theatre-pin:${side}:${i}`,
      });
    }
  }
  // Horizontal deco bands.
  for (const y of [6.4, 9.2]) {
    visualBox(kit, {
      w: 35,
      h: 0.22,
      d: 0.32,
      x: 0,
      y,
      z: -35.82,
      material: 'gold',
      castShadow: false,
      name: `theatre-band:${y}`,
    });
  }

  // Glowing lobby doors (canvas).
  const theatreDoor = makeSignMesh(
    9.2,
    3.4,
    (ctx, w, h) => {
      ctx.fillStyle = '#1a1210';
      ctx.fillRect(0, 0, w, h);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#ffdca6');
      g.addColorStop(0.5, '#e8a35e');
      g.addColorStop(1, '#5d2e22');
      ctx.fillStyle = g;
      ctx.fillRect(w * 0.04, h * 0.06, w * 0.92, h * 0.94);
      for (let i = 0; i < 4; i++) {
        const x = w * (0.06 + i * 0.225);
        ctx.fillStyle = 'rgba(25,18,16,0.9)';
        ctx.fillRect(x, h * 0.25, w * 0.19, h * 0.75);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 5;
        ctx.strokeRect(x, h * 0.25, w * 0.19, h * 0.75);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(x + w * 0.04, h * 0.56, w * 0.11, 4);
      }
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(w * 0.04, h * 0.06, w * 0.92, h * 0.035);
      fillFittedText(ctx, 'PALACE', w * 0.5, h * 0.15, w * 0.55, h * 0.12, '900', '#3a2417');
      grain(ctx, w, h, 31, 80, ['#ffd166', '#1a1615'], 0.4, 1.4, 0.08);
    },
    { fallback: '#e8a35e', glow: true, emissiveIntensity: 0.45 },
  );
  placeSign(root, theatreDoor, 0, 1.9, -35.94, 0);

  // Marquee canopy + fascia.
  kit.box({
    id: 'downtown:theatre-canopy',
    w: 14,
    h: 0.45,
    d: 3.4,
    x: 0,
    y: 4.4,
    z: -34.3,
    material: 'paintedMetal',
    surface: 'metal',
    tag: 'canopy',
  });
  visualBox(kit, {
    w: 14.4,
    h: 0.16,
    d: 3.6,
    x: 0,
    y: 4.85,
    z: -34.3,
    material: 'gold',
    castShadow: false,
    name: 'theatre-canopy-cap',
  });
  const marquee = makeSignMesh(
    13,
    0.78,
    (ctx, w, h) => {
      ctx.fillStyle = '#1a1615';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 5;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      fillFittedText(ctx, 'MARIGOLD', w * 0.5, h * 0.42, w * 0.8, h * 0.5, '900', '#ffd166');
      fillFittedText(ctx, 'THEATRE • NOW SHOWING', w * 0.5, h * 0.76, w * 0.75, h * 0.22, '700', '#e3437a', '"Arial Narrow", Arial, sans-serif');
      // Bulb dots.
      ctx.fillStyle = '#fff3d4';
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        ctx.arc(w * (0.04 + i * 0.054), h * 0.08, Math.max(2, h * 0.025), 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { fallback: '#ffd166', glow: true, emissiveIntensity: 0.7 },
  );
  placeSign(root, marquee, 0, 4.64, -32.58, 0);

  // Canopy bulbs (instanced).
  for (let i = 0; i < 15; i++) {
    batches.stringBulbs.add(-6.7 + i * 0.96, 4.34, -32.72, { sx: 0.075, sy: 0.075, sz: 0.075 });
  }

  // Vertical blade sign: PALACE.
  const palaceBlade = makeSignMesh(
    1.55,
    7.4,
    (ctx, w, h) => drawVerticalPanel(ctx, w, h, {
      word: 'PALACE',
      bg: '#20141c',
      fg: '#ff7aa8',
      accent: '#ffd166',
    }),
    { fallback: '#ff5f9c', glow: true, emissiveIntensity: 0.8, side: THREE.DoubleSide },
  );
  placeSign(root, palaceBlade, 13.2, 9.1, -35.28, 0);
  visualBox(kit, {
    w: 1.0,
    h: 0.07,
    d: 0.07,
    x: 13.2,
    y: 12.84,
    z: -35.6,
    material: 'steelDark',
    castShadow: false,
    name: 'palace-bracket',
  });

  // Movie poster cases.
  for (const [x, title, seed] of [
    [-7.2, 'MIDNIGHT TIDE', 13],
    [7.2, 'SALT & NEON', 27],
  ] as const) {
    const poster = makeSignMesh(
      1.25,
      1.85,
      (ctx, w, h) => drawPosterTexture(ctx, w, h, seed, title),
      { fallback: '#173b46', glow: true, emissiveIntensity: 0.3 },
    );
    placeSign(root, poster, x, 2.25, -35.9, 0);
  }

  // Ticket booth (solid, off to the west side of the entrance).
  kit.box({
    id: 'downtown:ticket-booth',
    w: 2.2,
    h: 1.1,
    d: 2.0,
    x: -9.8,
    y: WALK,
    z: -33.2,
    material: 'cream',
    surface: 'concrete',
    tag: 'obstacle',
  });
  kit.box({
    id: 'downtown:ticket-glass',
    w: 1.85,
    h: 1.2,
    d: 1.65,
    x: -9.8,
    y: WALK + 1.1,
    z: -33.2,
    material: 'glass',
    surface: 'concrete',
    tag: 'obstacle',
  });
  kit.box({
    id: 'downtown:ticket-roof',
    w: 2.5,
    h: 0.16,
    d: 2.3,
    x: -9.8,
    y: WALK + 2.3,
    z: -33.2,
    material: 'gold',
    surface: 'concrete',
    tag: 'obstacle',
  });
  const ticketSign = makeSignMesh(
    2.2,
    0.55,
    (ctx, w, h) => {
      ctx.fillStyle = '#1a1615';
      ctx.fillRect(0, 0, w, h);
      fillFittedText(ctx, 'TICKETS', w * 0.5, h * 0.5, w * 0.84, h * 0.6, '900', '#ffd166');
    },
    { fallback: '#ffd166', glow: true, emissiveIntensity: 0.5 },
  );
  placeSign(root, ticketSign, -9.8, WALK + 2.52, -32.15, 0);

  // Marquee flags.
  for (const x of [-7.4, 7.4]) {
    visualBox(kit, {
      w: 0.07,
      h: 1.6,
      d: 0.07,
      x,
      y: 4.9,
      z: -32.8,
      material: 'steelDark',
      castShadow: false,
      name: `flagpole:${x}`,
    });
    const flagGeo = new THREE.BufferGeometry();
    flagGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [0, 0, 0, x > 0 ? -0.7 : 0.7, -0.5, 0, 0, -1.0, 0],
        3,
      ),
    );
    flagGeo.computeVertexNormals();
    const flag = new THREE.Mesh(flagGeo, new THREE.MeshBasicMaterial({ color: '#e3437a', side: THREE.DoubleSide }));
    flag.position.set(x, 6.5, -32.8);
    root.add(flag);
  }

  // Theatre-side mural, visible from the east forecourt.
  const theatreMural = makeSignMesh(
    8.5,
    4.6,
    (ctx, w, h) =>
      drawMuralTexture(ctx, w, h, 44, 'SEE YOU AT THE MOVIES', ['#2b1b2b', '#ff7aa8', '#2f8f9a', '#ffd166']),
    { fallback: '#2b1b2b', glow: true, emissiveIntensity: 0.2 },
  );
  placeSign(root, theatreMural, 18.03, 4.8, -40.5, Math.PI / 2);

  // =========================================================================
  // 4. Stair hub, stage bank, hubba and the 4-stair side stoop
  // =========================================================================

  // Raised stage platform (solid concrete, top 1.5 m above local ground).
  kit.box({
    id: 'downtown:stage-platform',
    w: 8.5,
    h: STAIR_TOP_Y - WALK,
    d: 7.5,
    x: 16.75,
    y: WALK,
    z: -15.25,
    material: 'concrete',
    surface: 'concrete',
    tag: 'stage',
  });
  // Stage east parapet / grind ledge.
  kit.ledge({
    id: 'downtown:stage-coping',
    label: 'Stage coping',
    x: 20.85,
    z: -15.25,
    length: 7.5,
    width: 0.32,
    height: 0.3,
    baseY: STAIR_TOP_Y,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'ledge',
  });

  // 8 stairs descending toward +Z from the stage edge.
  kit.stairs({
    id: 'downtown:stairs8',
    label: 'Marigold 8-stair',
    x: 15,
    z: STAIR_TOP_Z,
    width: 5,
    steps: 8,
    rise: 0.17,
    run: 0.34,
    baseY: WALK,
    material: 'concrete',
    surface: 'concrete',
    rails: false,
  });
  // Wide handrails down the stairs, with instanced supports that follow the steps.
  const stairsRun = 8 * 0.34;
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:stairs8:rail:w',
    label: '8-stair rail (west)',
    x1: 12.38,
    z1: STAIR_TOP_Z,
    x2: 12.38,
    z2: STAIR_TOP_Z + stairsRun,
    y1: STAIR_TOP_Y + 0.8,
    y2: WALK + 0.8,
    groundY: WALK,
    difficulty: 2,
    groundAt: (t) => STAIR_TOP_Y + (WALK - STAIR_TOP_Y) * t,
  });
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:stairs8:rail:e',
    label: '8-stair rail (east)',
    x1: 17.62,
    z1: STAIR_TOP_Z,
    x2: 17.62,
    z2: STAIR_TOP_Z + stairsRun,
    y1: STAIR_TOP_Y + 0.8,
    y2: WALK + 0.8,
    groundY: WALK,
    difficulty: 2,
    groundAt: (t) => STAIR_TOP_Y + (WALK - STAIR_TOP_Y) * t,
  });

  // Hubba ledge beside the stairs (sloped concrete + steel coping).
  addWedge(kit, {
    id: 'downtown:hubba',
    x: 19,
    z: -8.78,
    width: 1.1,
    points: [
      { z: 0, y: 0.55 },
      { z: -2.72, y: STAIR_TOP_Y },
    ],
    material: wedgeConcreteDark,
    surface: 'concrete',
    tag: 'hubba',
    openLow: false,
    openHigh: true,
  });
  const hubbaAngle = Math.atan2(STAIR_TOP_Y - 0.55, 2.72);
  const hubbaCoping = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.045, Math.hypot(2.72, STAIR_TOP_Y - 0.55)), materials.brushedSteel);
  hubbaCoping.position.set(19, (STAIR_TOP_Y + 0.55) / 2 + 0.035, -10.14);
  hubbaCoping.rotation.x = hubbaAngle;
  hubbaCoping.castShadow = true;
  root.add(hubbaCoping);
  addGrind(
    kit,
    'downtown:hubba:grind',
    'ledge',
    { x: 19, y: STAIR_TOP_Y + 0.02, z: -11.5 },
    { x: 19, y: 0.57, z: -8.78 },
    'metal',
    0.34,
    2,
    'boardslide',
  );
  addObstacle(
    kit,
    'downtown:obstacle:hubba',
    'hubba',
    '8-stair hubba',
    19,
    1.1,
    -10.14,
    { x: 1.1, y: 1.0, z: 2.72 },
    2,
    ['ledge', 'hubba', 'grind', 'stairs'],
  );

  // Access bank from the theatre forecourt up to the stage.
  addWedge(kit, {
    id: 'downtown:stage-bank',
    x: 15,
    z: -24.5,
    width: 4.5,
    baseY: WALK,
    rotationY: Math.PI,
    points: [
      { z: 0, y: 0 },
      { z: -5.5, y: STAIR_TOP_Y - WALK },
    ],
    material: wedgeConcrete,
    surface: 'concrete',
    tag: 'bank',
    openHigh: true,
    openLow: true,
  });
  addObstacle(
    kit,
    'downtown:obstacle:stage-bank',
    'bank',
    'Stage access bank',
    15,
    WALK,
    -24.5,
    { x: 4.5, y: STAIR_TOP_Y - WALK, z: 5.5 },
    1,
    ['bank', 'transition', 'access'],
  );

  // 4-stair side stoop at Saltline Supply.
  kit.box({
    id: 'downtown:saltline-porch',
    w: 1.5,
    h: 0.68,
    d: 3.9,
    x: -16.25,
    y: WALK,
    z: -32.25,
    material: 'concreteLight',
    surface: 'concrete',
    tag: 'stage',
  });
  kit.stairs({
    id: 'downtown:stairs4',
    label: 'Saltline 4-stair',
    x: -15.5,
    z: -32.25,
    width: 3,
    steps: 4,
    rise: 0.17,
    run: 0.32,
    rotationY: Math.PI / 2,
    baseY: WALK,
    material: 'concrete',
    surface: 'concrete',
    rails: false,
  });
  const fourRun = 4 * 0.32;
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:stairs4:rail:n',
    label: '4-stair rail (north)',
    x1: -15.5,
    z1: -32.25 - 1.62,
    x2: -15.5 + fourRun,
    z2: -32.25 - 1.62,
    y1: WALK + 0.68 + 0.8,
    y2: WALK + 0.8,
    groundY: WALK,
    difficulty: 1,
    groundAt: (t) => WALK + 0.68 + (WALK - (WALK + 0.68)) * t,
  });
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:stairs4:rail:s',
    label: '4-stair rail (south)',
    x1: -15.5,
    z1: -32.25 + 1.62,
    x2: -15.5 + fourRun,
    z2: -32.25 + 1.62,
    y1: WALK + 0.68 + 0.8,
    y2: WALK + 0.8,
    groundY: WALK,
    difficulty: 1,
    groundAt: (t) => WALK + 0.68 + (WALK - (WALK + 0.68)) * t,
  });

  // Marble forecourt ledge (east side).
  kit.ledge({
    id: 'downtown:forecourt-ledge',
    label: 'Theatre forecourt ledge',
    x: 19,
    z: -26,
    length: 6,
    width: 0.7,
    height: 0.45,
    baseY: WALK,
    material: 'marble',
    cap: true,
    difficulty: 1,
  });

  // =========================================================================
  // 5. Beacon Parking deck, annex roof gap and vehicle ramp
  // =========================================================================

  // Open ground-floor deck slab.
  kit.box({
    id: 'downtown:parking-slab',
    w: 20,
    h: 0.4,
    d: 16,
    x: 30,
    z: 8,
    centerY: 3.4,
    material: 'concrete',
    surface: 'concrete',
    tag: 'parking-deck',
  });
  // Perimeter fascia beams (visual support).
  visualBox(kit, {
    w: 0.25,
    h: 0.35,
    d: 16,
    x: 20.1,
    y: 3.05,
    z: 8,
    material: 'concreteDark',
    name: 'parking-west-fascia',
  });
  visualBox(kit, {
    w: 19.8,
    h: 0.35,
    d: 0.25,
    x: 29.9,
    y: 3.05,
    z: 15.9,
    material: 'concreteDark',
    name: 'parking-south-fascia',
  });

  // Pillars (instanced visuals + individual colliders).
  for (const px of [24, 31, 38]) {
    for (const pz of [4.5, 11.5]) {
      batches.parkingPillars.add(px, 1.6, pz, { sx: 0.55, sy: 3.2, sz: 0.55 });
      addBoxCollider(kit, `downtown:parking-pillar:${px}:${pz}`, px, 1.6, pz, 0.55, 3.2, 0.55, {
        tag: 'pillar',
        surface: 'concrete',
      });
    }
  }

  // Deck edge copings / parapets (grindable), with a drop gap on the west side.
  kit.ledge({
    id: 'downtown:parking-coping:w1',
    label: 'Parking deck coping west (north)',
    x: 20,
    z: 3.65,
    length: 6.3,
    width: 0.35,
    height: 0.32,
    baseY: PARKING.deckY,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'curb',
  });
  kit.ledge({
    id: 'downtown:parking-coping:w2',
    label: 'Parking deck coping west (south)',
    x: 20,
    z: 13.35,
    length: 4.3,
    width: 0.35,
    height: 0.32,
    baseY: PARKING.deckY,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'curb',
  });
  kit.ledge({
    id: 'downtown:parking-coping:s',
    label: 'Parking deck coping south',
    x: 26.17,
    z: 16,
    length: 11.65,
    width: 0.35,
    height: 0.32,
    baseY: PARKING.deckY,
    rotationY: Math.PI / 2,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'curb',
  });
  kit.ledge({
    id: 'downtown:parking-coping:n1',
    label: 'Parking deck coping north (west)',
    x: 21.17,
    z: 0,
    length: 1.65,
    width: 0.35,
    height: 0.32,
    baseY: PARKING.deckY,
    rotationY: Math.PI / 2,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'curb',
  });
  kit.ledge({
    id: 'downtown:parking-coping:n2',
    label: 'Parking deck coping north (east)',
    x: 35.25,
    z: 0,
    length: 6.5,
    width: 0.35,
    height: 0.32,
    baseY: PARKING.deckY,
    rotationY: Math.PI / 2,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'curb',
  });
  // Long flat bar on the deck's east edge.
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:parking-rail',
    label: 'Beacon deck rail',
    x1: 39.6,
    z1: 2.5,
    x2: 39.6,
    z2: 13.5,
    y1: PARKING.deckY + 0.78,
    y2: PARKING.deckY + 0.78,
    groundY: PARKING.deckY,
    difficulty: 2,
  });

  // Vehicle ramp up the east side; open high edge meets the landing.
  addWedge(kit, {
    id: 'downtown:parking-ramp',
    x: 42.5,
    z: 16,
    width: 5,
    points: [
      { z: 0, y: 0 },
      { z: -16, y: PARKING.deckY },
    ],
    material: wedgeConcrete,
    surface: 'concrete',
    tag: 'ramp',
    openHigh: true,
    openLow: true,
  });
  addObstacle(
    kit,
    'downtown:obstacle:parking-ramp',
    'bank',
    'Beacon Parking vehicle ramp',
    42.5,
    0,
    16,
    { x: 5, y: PARKING.deckY, z: 16 },
    1,
    ['ramp', 'bank', 'access'],
  );

  // Top landing / bridge to the deck, with a supporting wall beneath.
  // The landing starts at z=0 (the ramp's high edge) so there is no up-riding lip,
  // and overlaps the deck edge at x=39..40.
  kit.box({
    id: 'downtown:parking-landing',
    w: 6,
    h: 0.4,
    d: 2.5,
    x: 42,
    z: -1.25,
    centerY: 3.4,
    material: 'concrete',
    surface: 'concrete',
    tag: 'parking-deck',
  });
  kit.box({
    id: 'downtown:parking-landing-wall',
    w: 6,
    h: 3.2,
    d: 2.5,
    x: 42,
    y: 0,
    z: -1.25,
    material: 'concreteDark',
    surface: 'concrete',
    tag: 'wall',
  });
  // Landing guard rails (visual + thin colliders) around the three drop edges;
  // the south edge stays open to the ramp and the deck.
  for (const o of [
    { x: 42, z: -2.42, w: 6, d: 0.16 },
    { x: 39.05, z: -1.25, w: 0.16, d: 2.4 },
    { x: 44.9, z: -1.25, w: 0.16, d: 2.4 },
  ] as const) {
    visualBox(kit, {
      w: o.w,
      h: 0.9,
      d: o.d,
      x: o.x,
      y: 3.6,
      z: o.z,
      material: 'steelDark',
      name: 'landing-rail',
    });
    addBoxCollider(kit, `downtown:landing-rail:${o.x}:${o.z}`, o.x, 4.05, o.z, o.w, 0.9, o.d, {
      surface: 'metal',
      tag: 'rail',
    });
  }

  // Adjacent low annex roof, a 1.2 m gap from the deck north edge.
  kit.box({
    id: 'downtown:annex',
    w: 10,
    h: 3.0,
    d: 2.2,
    x: 27,
    y: 0,
    z: -2.3,
    material: 'brickWarm',
    surface: 'brick',
    tag: 'building',
  });
  // Low roof parapets away from the gap landing.
  addBoxCollider(kit, 'downtown:annex-parapet-n', 27, 3.18, -3.32, 10, 0.36, 0.18, {
    surface: 'concrete',
    tag: 'parapet',
  });
  visualBox(kit, {
    w: 10,
    h: 0.36,
    d: 0.18,
    x: 27,
    y: 3.0,
    z: -3.32,
    material: 'concreteLight',
    name: 'annex-parapet-n',
  });
  // Low grindable ledge on the annex roof's east edge.
  kit.ledge({
    id: 'downtown:annex-ledge',
    label: 'Annex roof ledge',
    x: 31.65,
    z: -2.3,
    length: 1.8,
    width: 0.3,
    height: 0.18,
    baseY: 3.0,
    material: 'concreteLight',
    cap: true,
    difficulty: 2,
    kind: 'ledge',
  });
  addObstacle(
    kit,
    'downtown:obstacle:parking-gap',
    'gap',
    'Beacon deck to annex roof gap',
    27,
    3.3,
    -0.6,
    { x: 10, y: 0.6, z: 1.2 },
    2,
    ['gap', 'drop', 'roof'],
  );

  // Deck top light strips.
  for (const z of [4, 12]) {
    visualBox(kit, {
      w: 0.18,
      h: 0.06,
      d: 6,
      x: 30.5,
      y: 3.98,
      z,
      material: 'neonCyan',
      castShadow: false,
      name: 'deck-light',
    });
  }
  // (Under-deck practical strips keep the bays readable without extra PointLights.)

  // Painted bay lines on the deck.
  for (let i = 0; i < 4; i++) {
    batches.whitePaint.add(24 + i * 5, 3.615, 9.5, { sx: 0.1, sy: 0.008, sz: 11 });
  }
  batches.whitePaint.add(30, 3.615, 8, { sx: 17, sy: 0.008, sz: 0.14 });

  // BEACON PARKING signs.
  const beaconFacade = makeSignMesh(
    10,
    1.2,
    (ctx, w, h) => {
      ctx.fillStyle = '#14333d';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#6ff0e0';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      fillFittedText(ctx, 'BEACON PARKING', w * 0.5, h * 0.42, w * 0.82, h * 0.42, '900', '#f5ead6');
      fillFittedText(ctx, 'OPEN 24 HRS • LEVEL 2', w * 0.5, h * 0.76, w * 0.6, h * 0.2, '700', '#ffd166', '"Arial Narrow", Arial, sans-serif');
    },
    { fallback: '#14333d', glow: true, emissiveIntensity: 0.55 },
  );
  placeSign(root, beaconFacade, 19.9, 2.9, 9, -Math.PI / 2);
  const beaconBlade = makeSignMesh(
    1.5,
    3.8,
    (ctx, w, h) => {
      ctx.fillStyle = '#14333d';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 5;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      fillFittedText(ctx, 'B', w * 0.5, h * 0.36, w * 0.6, h * 0.42, '900', '#ffd166');
      fillFittedText(ctx, 'BEACON', w * 0.5, h * 0.76, w * 0.8, h * 0.14, '700', '#6ff0e0', '"Arial Narrow", Arial, sans-serif');
    },
    { fallback: '#ffd166', glow: true, emissiveIntensity: 0.8, side: THREE.DoubleSide },
  );
  placeSign(root, beaconBlade, 19.55, 6.05, 1.2, 0);
  visualBox(kit, {
    w: 0.08,
    h: 3.6,
    d: 0.08,
    x: 19.55,
    y: 3.6,
    z: 1.2,
    material: 'steelDark',
    castShadow: false,
    name: 'beacon-blade-post',
  });

  // Bay numbers on the pillars.
  for (const [px, pz, label] of [
    [24, 4.5, 'B1'],
    [31, 4.5, 'B3'],
    [38, 4.5, 'B5'],
  ] as const) {
    const bay = makeSignMesh(
      0.55,
      0.4,
      (ctx, w, h) => {
        ctx.fillStyle = '#f5ead6';
        ctx.fillRect(0, 0, w, h);
        fillFittedText(ctx, label, w * 0.5, h * 0.5, w * 0.7, h * 0.65, '900', '#14333d');
      },
      { fallback: '#f5ead6', glow: false },
    );
    placeSign(root, bay, px - 0.31, 1.6, pz, -Math.PI / 2);
  }

  // =========================================================================
  // 6. Marigold Alley, rear service lane and west backlot
  // =========================================================================

  // Rear service blocks that continue the alley walls west of the shops.
  kit.box({
    id: 'downtown:alley-block:n',
    w: 8.5,
    h: 6.6,
    d: 9.6,
    x: -29.75,
    y: 0,
    z: 9.2,
    material: 'concreteDark',
    surface: 'concrete',
    tag: 'building',
  });
  kit.box({
    id: 'downtown:alley-block:s',
    w: 8.5,
    h: 7.2,
    d: 14,
    x: -29.75,
    y: 0,
    z: -7,
    material: 'brickWarm',
    surface: 'brick',
    tag: 'building',
  });
  // West side of the rear lane.
  kit.box({
    id: 'downtown:rear-west',
    w: 8,
    h: 8.5,
    d: 32,
    x: -42,
    y: 0,
    z: 0,
    material: 'brick',
    surface: 'brick',
    tag: 'building',
  });

  // Alley walls' cornices/trims.
  for (const [x, z, w, d] of [
    [-29.75, 4.42, 8.5, 0.2],
    [-29.75, -0.02, 8.5, 0.2],
    [-37.98, 0, 0.2, 32],
  ] as const) {
    visualBox(kit, {
      w,
      h: 0.24,
      d,
      x,
      y: 5.5,
      z,
      material: 'cream',
      castShadow: false,
      name: 'alley-cornice',
    });
  }

  // Alley loading ledge (against the south wall).
  kit.ledge({
    id: 'downtown:alley-ledge',
    label: 'Alley loading ledge',
    x: -17.75,
    z: 0.45,
    length: 5,
    width: 0.7,
    height: 0.5,
    baseY: 0,
    rotationY: Math.PI / 2,
    material: 'concreteDark',
    cap: true,
    difficulty: 2,
    kind: 'ledge',
  });
  // Alley flat bar (parallel to the south wall, clear passage on the north side).
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:alley-rail',
    label: 'Alley flat bar',
    x1: -28,
    z1: 0.95,
    x2: -23,
    z2: 0.95,
    y1: 0.62,
    y2: 0.62,
    groundY: 0,
    difficulty: 1,
    trickId: '50-50',
  });
  addObstacle(
    kit,
    'downtown:obstacle:alley-line',
    'ledge',
    'Marigold Alley line',
    -22,
    0.55,
    1.6,
    { x: 14, y: 0.7, z: 3.6 },
    2,
    ['alley', 'ledge', 'rail', 'shortcut'],
  );

  // Dumpsters (against alternating walls, keeping ≥3 m passage).
  for (const [x, z, rot] of [
    [-30.8, 0.58, 0],
    [-28.3, 3.82, 0],
  ] as const) {
    kit.box({
      id: `downtown:dumpster:${x}`,
      w: 2.2,
      h: 1.15,
      d: 0.9,
      x,
      y: 0,
      z,
      rotationY: rot,
      material: 'green',
      surface: 'metal',
      tag: 'obstacle',
    });
    visualBox(kit, {
      w: 2.28,
      h: 0.1,
      d: 0.98,
      x,
      y: 1.15,
      z,
      material: 'steelDark',
      name: 'dumpster-lid',
    });
  }

  // Fire escape platforms (visual, above head height).
  for (const [y, x] of [
    [3.4, -18.5],
    [5.4, -18.5],
    [7.4, -18.5],
  ] as const) {
    visualBox(kit, {
      w: 3.4,
      h: 0.1,
      d: 0.9,
      x,
      y,
      z: 4.05,
      material: 'steelDark',
      castShadow: true,
      name: 'fire-escape-platform',
    });
  }
  // Wall pipes and AC boxes.
  for (const [x, z, rot] of [
    [-26.5, 4.15, 0],
    [-24, 4.15, 0],
    [-25.5, 0.2, 0],
  ] as const) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 5.8, 7), materials.rust);
    pipe.position.set(x, 2.9, z);
    pipe.castShadow = true;
    root.add(pipe);
    void rot;
  }
  for (const [x, y, z] of [
    [-23.5, 2.8, 4.12],
    [-31.5, 2.6, 4.12],
    [-21.5, 4.1, 0.28],
  ] as const) {
    visualBox(kit, {
      w: 0.8,
      h: 0.55,
      d: 0.45,
      x,
      y,
      z,
      material: 'steel',
      name: 'alley-ac',
    });
  }
  // Steam vent (visual).
  const grate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 1.1), materials.steelDark);
  grate.position.set(-26.2, 0.03, 2.2);
  grate.receiveShadow = true;
  root.add(grate);
  const steamMat = new THREE.MeshBasicMaterial({
    color: '#dfeef0',
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const steam = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.4, 8, 1, true), steamMat);
  steam.position.set(-26.2, 1.3, 2.2);
  root.add(steam);

  // Alley murals and posters.
  const alleyMural = makeSignMesh(
    9,
    4.4,
    (ctx, w, h) =>
      drawMuralTexture(ctx, w, h, 71, 'MARIGOLD ALLEY', ['#241b2a', '#ffd166', '#e3437a', '#8fd0c8']),
    { fallback: '#241b2a', glow: true, emissiveIntensity: 0.22 },
  );
  placeSign(root, alleyMural, -19.2, 3.4, 0.04, 0);
  const waxMural = makeSignMesh(
    7.5,
    4.2,
    (ctx, w, h) =>
      drawMuralTexture(ctx, w, h, 88, 'WAX POETIC', ['#1d3d44', '#e3437a', '#f2b33d', '#f5ead6']),
    { fallback: '#1d3d44', glow: true, emissiveIntensity: 0.18 },
  );
  placeSign(root, waxMural, -22.5, 3.2, 4.36, Math.PI);
  // Rear lane mural.
  const rearMural = makeSignMesh(
    11,
    4,
    (ctx, w, h) =>
      drawMuralTexture(ctx, w, h, 113, 'REAR SERVICE • 77', ['#3a1f1a', '#f2b33d', '#2f8f9a', '#f5ead6']),
    { fallback: '#3a1f1a', glow: true, emissiveIntensity: 0.18 },
  );
  placeSign(root, rearMural, -37.94, 4.2, 1, Math.PI / 2);
  // Garage doors on the rear building.
  for (const z of [-9, 8]) {
    const garage = makeSignMesh(
      4.6,
      3.2,
      (ctx, w, h) => {
        ctx.fillStyle = '#726c62';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#3b3833';
        ctx.lineWidth = 5;
        for (let i = 0; i < 12; i++) {
          ctx.beginPath();
          ctx.moveTo(0, (h / 12) * i);
          ctx.lineTo(w, (h / 12) * i);
          ctx.stroke();
        }
        ctx.fillStyle = '#f2b33d';
        ctx.fillRect(w * 0.08, h * 0.85, w * 0.84, h * 0.05);
      },
      { fallback: '#726c62', glow: false, roughness: 0.8 },
    );
    placeSign(root, garage, -37.94, 1.7, z, Math.PI / 2);
  }
  // Entrance blade sign + wall stencil.
  const alleyArrow = makeSignMesh(
    2.4,
    0.9,
    (ctx, w, h) => {
      ctx.fillStyle = '#1a1615';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 4;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      fillFittedText(ctx, 'MARIGOLD ALLEY', w * 0.58, h * 0.38, w * 0.8, h * 0.3, '900', '#f5ead6');
      fillFittedText(ctx, '◀ SHORTCUT', w * 0.5, h * 0.7, w * 0.7, h * 0.22, '700', '#ffd166', '"Arial Narrow", Arial, sans-serif');
    },
    { fallback: '#1a1615', glow: true, emissiveIntensity: 0.3, side: THREE.DoubleSide },
  );
  placeSign(root, alleyArrow, -12.32, 3.15, 4.5, Math.PI / 2);
  visualBox(kit, {
    w: 0.08,
    h: 0.07,
    d: 1.2,
    x: -12.6,
    y: 3.62,
    z: 4.5,
    material: 'steelDark',
    castShadow: false,
    name: 'alley-sign-bracket',
  });

  // Wheatpaste cluster near the alley mouth.
  const wheat = makeSignMesh(
    1.05,
    1.45,
    (ctx, w, h) => drawPosterTexture(ctx, w, h, 5, 'MARIGOLD'),
    { fallback: '#f2b33d', glow: true, emissiveIntensity: 0.25 },
  );
  placeSign(root, wheat, -13.6, 2.35, 0.04, 0);
  const wheat2 = makeSignMesh(
    0.95,
    1.3,
    (ctx, w, h) => drawPosterTexture(ctx, w, h, 6, 'LOW TIDE'),
    { fallback: '#173b46', glow: true, emissiveIntensity: 0.25 },
  );
  placeSign(root, wheat2, -15.0, 2.2, 0.1, 0);

  // Rear lane loading dock (leaves 3.1 m passage).
  kit.ledge({
    id: 'downtown:rear-loading-ledge',
    label: 'Rear loading dock ledge',
    x: -37.55,
    z: -6,
    length: 7,
    width: 0.9,
    height: 0.9,
    baseY: 0,
    material: 'concreteDark',
    cap: true,
    difficulty: 2,
    kind: 'ledge',
  });
  const rearSign = makeSignMesh(
    3.4,
    0.8,
    (ctx, w, h) => {
      ctx.fillStyle = '#2b1b18';
      ctx.fillRect(0, 0, w, h);
      fillFittedText(ctx, 'LOADING', w * 0.5, h * 0.5, w * 0.8, h * 0.55, '900', '#ffd166');
    },
    { fallback: '#ffd166', glow: true, emissiveIntensity: 0.3 },
  );
  placeSign(root, rearSign, -37.9, 3.3, -6, Math.PI / 2);

  // Rear lane utility/AC boxes.
  for (const [x, z] of [
    [-34.45, 11.5],
    [-34.45, -12.5],
  ] as const) {
    kit.box({
      id: `downtown:rear-utility:${z}`,
      w: 0.7,
      h: 1.2,
      d: 1.4,
      x,
      y: 0,
      z,
      material: 'paintedMetal',
      surface: 'metal',
      tag: 'obstacle',
    });
  }

  // =========================================================================
  // 7. Street furniture, bus shelter, vehicles, lamps, banners and gate
  // =========================================================================

  // --- Bus shelter ----------------------------------------------------------
  const shelter = { x: 9.4, z: -6.5, w: 2.4, d: 4.2, roofY: 2.6 };
  for (const [px, pz] of [
    [shelter.x - 1.0, shelter.z - 1.9],
    [shelter.x + 1.0, shelter.z - 1.9],
    [shelter.x - 1.0, shelter.z + 1.9],
    [shelter.x + 1.0, shelter.z + 1.9],
  ] as const) {
    kit.box({
      id: `downtown:shelter-post:${px}:${pz}`,
      w: 0.09,
      h: 2.46,
      d: 0.09,
      x: px,
      y: WALK,
      z: pz,
      material: 'steelDark',
      surface: 'metal',
      tag: 'shelter-post',
    });
  }
  // Roof is dressing only ("roof not floor"): visible, no collider.
  visualBox(kit, {
    w: shelter.w,
    h: 0.12,
    d: shelter.d,
    x: shelter.x,
    y: shelter.roofY,
    z: shelter.z,
    material: 'paintedMetal',
    name: 'downtown:shelter-roof',
  });
  // Back glass and end panels.
  kit.box({
    id: 'downtown:shelter-glass-back',
    w: 0.04,
    h: 2.25,
    d: 3.7,
    x: 10.35,
    y: WALK + 0.15,
    z: shelter.z,
    material: 'glass',
    surface: 'concrete',
    tag: 'shelter-glass',
  });
  for (const pz of [shelter.z - 1.9, shelter.z + 1.9]) {
    kit.box({
      id: `downtown:shelter-glass-end:${pz}`,
      w: 1.75,
      h: 2.25,
      d: 0.04,
      x: 9.45,
      y: WALK + 0.15,
      z: pz,
      material: 'glass',
      surface: 'concrete',
      tag: 'shelter-glass',
    });
  }
  // Bench inside.
  kit.box({
    id: 'downtown:shelter-bench',
    w: 0.55,
    h: 0.12,
    d: 2.6,
    x: 9.85,
    y: 0.52,
    z: shelter.z,
    material: 'wood',
    surface: 'wood',
    tag: 'bench',
  });
  for (const pz of [shelter.z - 1.0, shelter.z + 1.0]) {
    visualBox(kit, {
      w: 0.45,
      h: 0.42,
      d: 0.08,
      x: 9.85,
      y: WALK,
      z: pz,
      material: 'steelDark',
      castShadow: false,
      name: 'shelter-bench-leg',
    });
  }
  // Route sign.
  const routeSign = makeSignMesh(
    1.7,
    0.55,
    (ctx, w, h) => {
      ctx.fillStyle = '#14333d';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 4;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      fillFittedText(ctx, 'MARIGOLD LOCAL', w * 0.5, h * 0.38, w * 0.8, h * 0.32, '900', '#f5ead6');
      fillFittedText(ctx, '101.3', w * 0.5, h * 0.72, w * 0.4, h * 0.24, '700', '#ffd166');
    },
    { fallback: '#14333d', glow: true, emissiveIntensity: 0.4 },
  );
  placeSign(root, routeSign, 9.4, 2.28, shelter.z - 2.05, 0);
  // Emissive strip under the shelter roof.
  visualBox(kit, {
    w: 0.07,
    h: 0.05,
    d: 3.4,
    x: 9.35,
    y: 2.52,
    z: shelter.z,
    material: 'neonCyan',
    castShadow: false,
    name: 'shelter-strip',
  });

  // --- Bus-stop rail --------------------------------------------------------
  addRailWithPosts(kit, batches.railPosts, {
    id: 'downtown:bus-rail',
    label: 'Bus stop rail',
    x1: 10.3,
    z1: 1.8,
    x2: 10.3,
    z2: 6.2,
    y1: WALK + 0.56,
    y2: WALK + 0.56,
    groundY: WALK,
    difficulty: 1,
  });

  // --- Curb grind copings ---------------------------------------------------
  visualBox(kit, {
    w: 0.1,
    h: 0.025,
    d: 11,
    x: -6.98,
    y: WALK,
    z: 28.5,
    material: 'brushedSteel',
    castShadow: false,
    name: 'west-curb-coping',
  });
  addGrind(
    kit,
    'downtown:curb:west',
    'curb',
    { x: -6.98, y: WALK + 0.016, z: 23 },
    { x: -6.98, y: WALK + 0.016, z: 34 },
    'metal',
    0.28,
    1,
    '50-50',
  );
  visualBox(kit, {
    w: 0.1,
    h: 0.025,
    d: 12,
    x: 6.98,
    y: WALK,
    z: -8,
    material: 'brushedSteel',
    castShadow: false,
    name: 'east-curb-coping',
  });
  addGrind(
    kit,
    'downtown:curb:east',
    'curb',
    { x: 6.98, y: WALK + 0.016, z: -14 },
    { x: 6.98, y: WALK + 0.016, z: -2 },
    'metal',
    0.28,
    1,
    '50-50',
  );

  // --- Radio plaza planter ledge -------------------------------------------
  kit.ledge({
    id: 'downtown:radio-planter',
    label: 'Radio plaza planter ledge',
    x: 22.9,
    z: -5.5,
    length: 4,
    width: 0.8,
    height: 0.45,
    baseY: WALK,
    material: 'terracotta',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });
  // Flowers on the planter.
  for (let i = 0; i < 10; i++) {
    batches.flowers.add(22.9 + (i % 2) * 0.22 - 0.11, WALK + 0.55, -7.3 + i * 0.38, {
      sx: 1,
      sy: 1,
      sz: 1,
      color: i % 3 === 0 ? '#ff7aa8' : i % 3 === 1 ? '#ffd166' : '#8fd0c8',
    });
  }

  // --- Benches --------------------------------------------------------------
  const benches = [
    { x: 22.7, z: -10.2, rot: -Math.PI / 2, grind: true },
    { x: -9.2, z: 24.8, rot: Math.PI / 2, grind: false },
    { x: 8.8, z: -30.0, rot: -Math.PI / 2, grind: false },
  ] as const;
  for (const bench of benches) {
    const y = WALK;
    batches.benchSeats.add(bench.x, y + 0.55, bench.z, { rotY: bench.rot, sx: 1.9, sy: 0.1, sz: 0.55 });
    const [bx, bz] = rotXZ(0, -0.23, bench.rot);
    batches.benchBacks.add(bench.x + bx, y + 0.83, bench.z + bz, {
      rotY: bench.rot,
      sx: 1.9,
      sy: 0.45,
      sz: 0.08,
    });
    for (const lx of [-0.75, 0.75]) {
      const [ax, az] = rotXZ(lx, 0, bench.rot);
      batches.benchLegs.add(bench.x + ax, y + 0.275, bench.z + az, {
        rotY: bench.rot,
        sx: 0.08,
        sy: 0.55,
        sz: 0.48,
      });
    }
    // Seat and back are separate colliders: the seat top must stay grindable.
    addBoxCollider(kit, `downtown:bench-seat:${bench.x}:${bench.z}`, bench.x, y + 0.3, bench.z, 1.9, 0.6, 0.6, {
      surface: 'wood',
      tag: 'bench',
      rotationY: bench.rot,
    });
    addBoxCollider(
      kit,
      `downtown:bench-back:${bench.x}:${bench.z}`,
      bench.x + bx,
      y + 0.83,
      bench.z + bz,
      1.9,
      0.45,
      0.1,
      { surface: 'wood', tag: 'bench', rotationY: bench.rot },
    );
    if (bench.grind) {
      const [sx, sz] = rotXZ(-0.9, 0, bench.rot);
      const [ex, ez] = rotXZ(0.9, 0, bench.rot);
      addGrind(
        kit,
        'downtown:bench-grind',
        'ledge',
        { x: bench.x + sx, y: y + 0.61, z: bench.z + sz },
        { x: bench.x + ex, y: y + 0.61, z: bench.z + ez },
        'wood',
        0.3,
        1,
        'boardslide',
      );
      addObstacle(
        kit,
        'downtown:obstacle:bench',
        'ledge',
        'Radio plaza bench',
        bench.x,
        y + 0.55,
        bench.z,
        { x: 1.9, y: 0.85, z: 0.6 },
        1,
        ['ledge', 'grind', 'bench'],
      );
    }
  }

  // --- Planters and trees ---------------------------------------------------
  const planterSpots = [
    { x: -10.2, z: 27.0, s: 1.05, kind: 0 },
    { x: -10.2, z: 6.8, s: 0.92, kind: 1 },
    { x: -10.2, z: -9.5, s: 1.0, kind: 2 },
    { x: 10.2, z: 33.0, s: 1.12, kind: 1 },
    { x: 10.2, z: -12.5, s: 0.95, kind: 0 },
    { x: 10.2, z: -25.5, s: 1.0, kind: 2 },
  ] as const;
  for (const p of planterSpots) {
    batches.planterBoxes.add(p.x, WALK + 0.275, p.z, { sx: 1.8, sy: 0.55, sz: 1.8 });
    addBoxCollider(kit, `downtown:planter:${p.x}:${p.z}`, p.x, WALK + 0.275, p.z, 1.8, 0.55, 1.8, {
      surface: 'concrete',
      tag: 'planter',
    });
    const trunkH = 2.5 * p.s;
    batches.treeTrunks.add(p.x, WALK + 0.55 + trunkH / 2, p.z, { sy: trunkH, sx: p.s, sz: p.s });
    addBoxCollider(
      kit,
      `downtown:tree-trunk:${p.x}:${p.z}`,
      p.x,
      WALK + 0.55 + trunkH / 2,
      p.z,
      0.24 * p.s,
      trunkH,
      0.24 * p.s,
      { surface: 'wood', tag: 'tree' },
    );
    const crownY = WALK + 0.55 + trunkH;
    batches.treeCrownsA.add(p.x, crownY, p.z, { sx: 1.25 * p.s, sy: 1.0 * p.s, sz: 1.25 * p.s });
    if (p.kind !== 2) {
      batches.treeCrownsB.add(p.x + 0.35 * p.s, crownY + 0.55 * p.s, p.z, {
        sx: 0.85 * p.s,
        sy: 0.7 * p.s,
        sz: 0.85 * p.s,
      });
    }
    for (let i = 0; i < 3; i++) {
      batches.flowers.add(p.x + (i - 1) * 0.45, WALK + 0.58, p.z + (i % 2 === 0 ? 0.35 : -0.35), {
        sx: 1,
        sy: 1,
        sz: 1,
        color: i === 0 ? '#ffd166' : i === 1 ? '#ff7aa8' : '#8fd0c8',
      });
    }
  }

  // --- Trash cans -----------------------------------------------------------
  for (const [x, z] of [
    [10.55, -3.6],
    [-10.5, 29.5],
    [22.4, -17.5],
  ] as const) {
    batches.trashBodies.add(x, WALK + 0.45, z);
    batches.trashLids.add(x, WALK + 0.93, z);
    addBoxCollider(kit, `downtown:trash:${x}:${z}`, x, WALK + 0.47, z, 0.7, 0.94, 0.7, {
      surface: 'metal',
      tag: 'trash',
    });
  }

  // --- Hydrants -------------------------------------------------------------
  for (const [x, z] of [
    [8.1, 15.4],
    [-8.2, -13.4],
  ] as const) {
    batches.hydrantBodies.add(x, WALK + 0.275, z);
    batches.hydrantCaps.add(x, WALK + 0.62, z);
    addBoxCollider(kit, `downtown:hydrant:${x}:${z}`, x, WALK + 0.4, z, 0.4, 0.8, 0.4, {
      surface: 'metal',
      tag: 'hydrant',
    });
  }

  // --- Newspaper boxes ------------------------------------------------------
  for (const [x, z, color] of [
    [10.85, -2.4, '#e3437a'],
    [10.85, 0.4, '#2f8f9a'],
    [-10.75, 10.6, '#f2b33d'],
  ] as const) {
    batches.newsBoxes.add(x, WALK + 0.45, z, { color });
    addBoxCollider(kit, `downtown:news:${x}:${z}`, x, WALK + 0.47, z, 0.55, 0.95, 0.45, {
      surface: 'metal',
      tag: 'newsbox',
    });
  }

  // --- Parking meters -------------------------------------------------------
  for (const [x, z] of [
    [7.45, 26.0],
    [7.45, 31.0],
    [-7.45, -2.5],
    [-7.45, 35.0],
  ] as const) {
    batches.meterPoles.add(x, WALK + 0.5, z);
    batches.meterHeads.add(x, WALK + 1.08, z);
    addBoxCollider(kit, `downtown:meter:${x}:${z}`, x, WALK + 0.65, z, 0.16, 1.3, 0.16, {
      surface: 'metal',
      tag: 'meter',
    });
  }

  // --- Utility boxes --------------------------------------------------------
  for (const [x, z] of [
    [10.8, 12.5],
    [-10.8, -12.4],
  ] as const) {
    kit.box({
      id: `downtown:utility:${x}:${z}`,
      w: 1.1,
      h: 1.25,
      d: 0.65,
      x,
      y: WALK,
      z,
      material: 'paintedMetal',
      surface: 'metal',
      tag: 'utility',
    });
    const sticker = makeSignMesh(
      0.85,
      0.7,
      (ctx, w, h) => drawPosterTexture(ctx, w, h, x > 0 ? 19 : 20, 'CITY'),
      { fallback: '#e3437a', glow: true, emissiveIntensity: 0.18 },
    );
    placeSign(root, sticker, x - 0.56, WALK + 0.79, z, -Math.PI / 2);
  }

  // --- Cones (outside the main riding lane) ---------------------------------
  for (const [x, z] of [
    [4.5, 7.5],
    [5.0, 12.5],
    [-4.5, 9.2],
  ] as const) {
    batches.cones.add(x, 0.33, z);
    batches.coneBases.add(x, 0.04, z, { sx: 0.55, sy: 0.06, sz: 0.55 });
    addBoxCollider(kit, `downtown:cone:${x}:${z}`, x, 0.35, z, 0.45, 0.7, 0.45, {
      surface: 'plastic',
      tag: 'cone',
    });
  }

  // --- Bike rack & bicycle --------------------------------------------------
  for (let i = 0; i < 2; i++) {
    const hoop = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.035, 6, 14, Math.PI),
      materials.brushedSteel,
    );
    hoop.position.set(13.3, WALK + 0.42, -24 + i * 0.9);
    hoop.castShadow = true;
    root.add(hoop);
  }
  addBoxCollider(kit, 'downtown:bike-rack', 13.3, WALK + 0.4, -23.55, 0.4, 0.85, 2.2, {
    surface: 'metal',
    tag: 'bike-rack',
  });
  // Simple bicycle leaning by the rack.
  for (const wz of [-24.2, -22.8]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.035, 6, 16), materials.rubber);
    wheel.position.set(12.9, WALK + 0.36, wz);
    wheel.rotation.y = Math.PI / 2;
    wheel.castShadow = true;
    root.add(wheel);
  }
  for (const [x1, y1, z1, x2, y2, z2] of [
    [12.9, WALK + 0.36, -24.2, 12.9, WALK + 0.78, -23.2],
    [12.9, WALK + 0.78, -23.2, 12.9, WALK + 0.36, -22.8],
    [12.9, WALK + 0.62, -23.9, 12.9, WALK + 0.9, -23.9],
  ] as const) {
    const len = Math.hypot(x2 - x1, y2 - y1, z2 - z1);
    const frame = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 6), materials.teal);
    frame.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    frame.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x2 - x1, y2 - y1, z2 - z1).normalize());
    frame.castShadow = true;
    root.add(frame);
  }
  addBoxCollider(kit, 'downtown:bicycle', 12.9, WALK + 0.5, -23.5, 0.22, 1.0, 2.0, {
    surface: 'metal',
    tag: 'bicycle',
  });

  // --- Parked cars/van ------------------------------------------------------
  function addVehicle(
    key: string,
    x: number,
    z: number,
    rotY: number,
    color: MaterialKey,
    van: boolean,
  ): void {
    const length = van ? 5.2 : 4.2;
    const bodyH = van ? 1.65 : 0.62;
    const bodyY = van ? 0.25 : 0.28;
    kit.box({
      id: `downtown:vehicle:${key}`,
      w: 1.9,
      h: bodyH,
      d: length,
      x,
      y: bodyY,
      z,
      rotationY: rotY,
      material: color,
      surface: 'metal',
      tag: 'vehicle',
    });
    const [cx, cz] = rotXZ(0, van ? -0.8 : -0.1, rotY);
    const cabinW = van ? 1.82 : 1.62;
    const cabinH = van ? 0.7 : 0.5;
    const cabinD = van ? 2.4 : 2.0;
    visualBox(kit, {
      w: cabinW,
      h: cabinH,
      d: cabinD,
      x: x + cx,
      y: bodyY + bodyH,
      z: z + cz,
      material: color,
      rotationY: rotY,
      name: `cabin:${key}`,
    });
    addBoxCollider(
      kit,
      `downtown:vehicle-cabin:${key}`,
      x + cx,
      bodyY + bodyH + cabinH / 2,
      z + cz,
      cabinW,
      cabinH,
      cabinD,
      { surface: 'metal', tag: 'vehicle', rotationY: rotY },
    );
    const [wx, wz] = rotXZ(0, van ? -0.8 : -0.1, rotY);
    visualBox(kit, {
      w: van ? 1.72 : 1.54,
      h: van ? 0.42 : 0.32,
      d: van ? 2.1 : 1.7,
      x: x + wx,
      y: bodyY + bodyH + (van ? 0.36 : 0.26),
      z: z + wz,
      material: 'glass',
      rotationY: rotY,
      name: `windows:${key}`,
    });
    for (const [lx, lz] of [
      [-0.82, length * 0.31],
      [0.82, length * 0.31],
      [-0.82, -length * 0.31],
      [0.82, -length * 0.31],
    ] as const) {
      const [ax, az] = rotXZ(lx, lz, rotY);
      batches.carWheels.add(x + ax, 0.31, z + az, { rotZ: Math.PI / 2 });
    }
    // Headlights.
    const [hx, hz] = rotXZ(0.62, -length / 2 + 0.02, rotY);
    visualBox(kit, {
      w: 0.32,
      h: 0.14,
      d: 0.04,
      x: x + hx,
      y: bodyY + 0.3,
      z: z + hz,
      material: 'yellow',
      rotationY: rotY,
      castShadow: false,
      name: `headlight:${key}`,
    });
  }
  addVehicle('car-a', 5.7, 27.5, 0, 'teal', false);
  addVehicle('car-b', -5.7, -3.5, 0, 'cream', false);
  addVehicle('van-a', -5.7, 34, Math.PI, 'red', true);

  // --- Street lamps (instanced) --------------------------------------------
  const lampSpots: Array<{ x: number; z: number; side: 1 | -1 }> = [
    { x: -8.7, z: -30, side: 1 },
    { x: -8.7, z: -4, side: 1 },
    { x: -8.7, z: 24, side: 1 },
    { x: -8.7, z: 38, side: 1 },
    { x: 8.7, z: -28, side: -1 },
    { x: 8.7, z: 0, side: -1 },
    { x: 8.7, z: 28, side: -1 },
    { x: 8.7, z: 40, side: -1 },
  ];
  for (const spot of lampSpots) {
    batches.lampPoles.add(spot.x, WALK + 2.65, spot.z);
    batches.lampArms.add(spot.x + spot.side * 0.8, WALK + 5.28, spot.z);
    batches.lampHeads.add(spot.x + spot.side * 1.55, WALK + 5.18, spot.z);
    batches.lampBulbs.add(spot.x + spot.side * 1.55, WALK + 5.06, spot.z, {
      sx: 0.08,
      sy: 0.08,
      sz: 0.08,
    });
    // Small vertical street banners on half the posts.
    if (spot.z === -30 || spot.z === 0 || spot.z === 28 || spot.z === 38) {
      batches.lampBanners.add(spot.x + spot.side * 0.42, WALK + 3.95, spot.z, {
        rotY: spot.side > 0 ? Math.PI / 2 : -Math.PI / 2,
      });
    }
    addBoxCollider(kit, `downtown:lamp:${spot.x}:${spot.z}`, spot.x, WALK + 2.65, spot.z, 0.2, 5.3, 0.2, {
      surface: 'metal',
      tag: 'lamp',
    });
  }

  // --- Traffic lights -------------------------------------------------------
  function addTrafficLight(x: number, z: number, dir: 1 | -1): void {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 4.8, 8), materials.steelDark);
    pole.position.set(x, WALK + 2.4, z);
    pole.castShadow = true;
    root.add(pole);
    addBoxCollider(kit, `downtown:traffic-pole:${x}:${z}`, x, WALK + 2.4, z, 0.22, 4.8, 0.22, {
      surface: 'metal',
      tag: 'traffic-light',
    });
    visualBox(kit, {
      w: 3.6,
      h: 0.11,
      d: 0.11,
      x: x + dir * 1.8,
      y: WALK + 4.55,
      z,
      material: 'steelDark',
      name: 'traffic-arm',
    });
    visualBox(kit, {
      w: 0.5,
      h: 1.3,
      d: 0.4,
      x: x + dir * 3.25,
      y: WALK + 3.85,
      z,
      material: 'steelDark',
      name: 'traffic-head',
    });
    for (const [oy, color] of [
      [1.08, '#e5613f'],
      [0.68, '#ffd166'],
      [0.3, '#8fd0c8'],
    ] as const) {
      batches.trafficLenses.add(x + dir * 3.25, WALK + 3.85 + oy - 0.65, z + 0.22, { color });
    }
  }
  addTrafficLight(8.7, 22.5, -1);
  addTrafficLight(-8.7, -22.5, 1);

  // --- Grit & Gold sidewalk menu board -------------------------------------
  visualBox(kit, {
    w: 0.08,
    h: 0.98,
    d: 0.72,
    x: 11.55,
    y: WALK + 0.28,
    z: 25.6,
    material: 'woodDark',
    name: 'menu-board-panel',
  });
  const menuBoard = makeSignMesh(
    0.66,
    0.9,
    (ctx, w, h) => {
      ctx.fillStyle = '#201714';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f2b33d';
      ctx.lineWidth = 5;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      fillFittedText(ctx, 'GRIT', w * 0.5, h * 0.17, w * 0.74, h * 0.13, '900', '#f5ead6');
      fillFittedText(ctx, '& GOLD', w * 0.5, h * 0.32, w * 0.8, h * 0.13, '900', '#ffd166');
      fillFittedText(ctx, 'GOLD STANDARD', w * 0.5, h * 0.55, w * 0.8, h * 0.08, '700', '#e3437a', '"Arial Narrow", Arial, sans-serif');
      fillFittedText(ctx, 'BURGER + FRIES', w * 0.5, h * 0.68, w * 0.75, h * 0.06, '600', '#f5ead6', '"Arial Narrow", Arial, sans-serif');
      fillFittedText(ctx, '$9.98', w * 0.5, h * 0.84, w * 0.55, h * 0.11, '900', '#ffd166');
    },
    { fallback: '#201714', glow: true, emissiveIntensity: 0.24 },
  );
  placeSign(root, menuBoard, 11.49, WALK + 0.79, 25.6, -Math.PI / 2);
  addBoxCollider(kit, 'downtown:menu-board', 11.55, WALK + 0.63, 25.6, 0.6, 1.26, 0.72, {
    surface: 'wood',
    tag: 'menu',
  });

  // --- Small newsstand kiosk at the theatre forecourt corner --------------
  kit.box({
    id: 'downtown:newsstand',
    w: 1.6,
    h: 1.2,
    d: 1.6,
    x: 12.3,
    y: WALK,
    z: -30.5,
    material: 'teal',
    surface: 'concrete',
    tag: 'kiosk',
  });
  visualBox(kit, {
    w: 2.1,
    h: 0.16,
    d: 2.1,
    x: 12.3,
    y: WALK + 1.2,
    z: -30.5,
    material: 'yellow',
    name: 'kiosk-roof',
  });

  // --- Banners across the street -------------------------------------------
  function addStreetBanner(
    key: string,
    z: number,
    title: string,
    sub: string,
    bg: string,
    fg: string,
    accent: string,
  ): void {
    const banner = makeSignMesh(
      13,
      1.35,
      (ctx, w, h) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 7;
        ctx.strokeRect(5, 5, w - 10, h - 10);
        fillFittedText(ctx, title, w * 0.5, h * 0.42, w * 0.84, h * 0.42, '900', fg);
        fillFittedText(ctx, sub, w * 0.5, h * 0.75, w * 0.7, h * 0.2, '700', accent, '"Arial Narrow", Arial, sans-serif');
        ctx.fillStyle = 'rgba(245,234,214,0.7)';
        for (const x of [w * 0.04, w * 0.96]) {
          ctx.beginPath();
          ctx.arc(x, h * 0.5, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      { fallback: bg, glow: true, emissiveIntensity: 0.32, side: THREE.DoubleSide },
    );
    placeSign(root, banner, 0, 6.35, z, 0);
    const wireMat = new THREE.LineBasicMaterial({ color: '#2b2622' });
    const wireGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-12.4, 6.5, z),
      new THREE.Vector3(12.4, 6.5, z),
    ]);
    root.add(new THREE.Line(wireGeo, wireMat));
  }
  addStreetBanner('banner-a', 23.5, 'MARIGOLD STREET', 'SHOP • SKATE • EAT LOCAL', '#221828', '#f5ead6', '#f2b33d');
  addStreetBanner('banner-b', -2.5, 'SIDEWALK RADIO', '101.3 FM • MARISOL BAY', '#132f38', '#f5ead6', '#e3437a');
  // East anchor for the mid-block banner (the west end ties to Marigold Hardware).
  kit.box({
    id: 'downtown:banner-pole',
    w: 0.16,
    h: 7.4,
    d: 0.16,
    x: 12.4,
    y: WALK,
    z: -2.5,
    material: 'steelDark',
    surface: 'metal',
    tag: 'pole',
  });

  // --- String lights across street + alley ---------------------------------
  function addStringLights(x0: number, z0: number, x1: number, z1: number, y: number, count: number, sag: number): void {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      points.push(new THREE.Vector3(
        x0 + (x1 - x0) * t,
        y - Math.sin(t * Math.PI) * sag,
        z0 + (z1 - z0) * t,
      ));
    }
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: '#2b2622' }),
    );
    root.add(line);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      const yy = y - Math.sin(t * Math.PI) * sag - 0.08;
      batches.stringBulbs.add(x, yy, z, { sx: 0.055, sy: 0.055, sz: 0.055 });
    }
  }
  addStringLights(-12.45, -8, 11.4, -8, 6.1, 26, 0.65);
  addStringLights(-12.45, 14, 11.4, 14, 6.25, 24, 0.55);
  // Light poles anchor the east ends of the two street spans.
  for (const pz of [-8, 14]) {
    kit.box({
      id: `downtown:string-light-pole:${pz}`,
      w: 0.14,
      h: 6.6,
      d: 0.14,
      x: 11.4,
      y: WALK,
      z: pz,
      material: 'steelDark',
      surface: 'metal',
      tag: 'pole',
    });
  }
  // Alley spans run wall-to-wall across the 4.4 m service canyon.
  for (let i = 0; i < 4; i++) {
    const sx = -29 + i * 4;
    addStringLights(sx, 0.18, sx, 4.22, 3.3, 8, 0.35);
  }

  // --- Paper lanterns hung beneath the theatre marquee ---------------------
  for (let i = 0; i < 9; i++) {
    const x = -7 + i * 1.75;
    batches.lanterns.add(x, 3.9 - Math.sin((i / 8) * Math.PI) * 0.3, -34.7, {
      sx: 0.2,
      sy: 0.26,
      sz: 0.2,
      color: i % 3 === 0 ? '#ff7aa8' : i % 3 === 1 ? '#ffd166' : '#8fd0c8',
    });
  }
  const lanternWire = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-7, 4.15, -34.7),
      new THREE.Vector3(7, 4.15, -34.7),
    ]),
    new THREE.LineBasicMaterial({ color: '#2b2622' }),
  );
  root.add(lanternWire);

  // --- Gate pylons + overhead sign -----------------------------------------
  for (const side of [-1, 1]) {
    kit.box({
      id: `downtown:gate-pylon:${side}`,
      w: 0.7,
      h: 7,
      d: 0.7,
      x: side * 7.8,
      y: 0,
      z: 41,
      material: 'brickWarm',
      surface: 'brick',
      tag: 'gate',
    });
    visualBox(kit, {
      w: 0.9,
      h: 0.3,
      d: 0.9,
      x: side * 7.8,
      y: 7,
      z: 41,
      material: 'gold',
      name: 'gate-cap',
    });
  }
  const gateSign = makeSignMesh(
    14.4,
    1.55,
    (ctx, w, h) => {
      ctx.fillStyle = '#241b2a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f2b33d';
      ctx.lineWidth = 7;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      fillFittedText(ctx, 'MARIGOLD STREET', w * 0.5, h * 0.43, w * 0.84, h * 0.45, '900', '#ffd166');
      fillFittedText(ctx, 'EST. 1998 • MARISOL BAY', w * 0.5, h * 0.76, w * 0.6, h * 0.17, '700', '#f5ead6', '"Arial Narrow", Arial, sans-serif');
      ctx.fillStyle = '#e3437a';
      for (let i = 0; i < 16; i++) {
        ctx.beginPath();
        ctx.roundRect(w * (0.04 + i * 0.058), h * 0.11, w * 0.025, h * 0.08, 3);
        ctx.fill();
      }
    },
    { fallback: '#241b2a', glow: true, emissiveIntensity: 0.4 },
  );
  placeSign(root, gateSign, 0, 6.15, 41.3, 0);
  // A second front-facing plane carries the readable reverse side (a single
  // DoubleSide plane would show mirrored lettering from downtown).
  const gateSignBack = gateSign.clone();
  placeSign(root, gateSignBack, 0, 6.15, 41.27, Math.PI);
  // Gate wire details.
  const gateWire = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-7.8, 6.95, 41),
      new THREE.Vector3(7.8, 6.95, 41),
    ]),
    new THREE.LineBasicMaterial({ color: '#2b2622' }),
  );
  root.add(gateWire);

  // --- Edge backlot buildings (frame the district, not part of the play) ----
  const backlots: Array<{ key: string; x: number; z: number; w: number; d: number; h: number; mat: MaterialKey }> = [
    { key: 'sw', x: -41, z: 32, w: 10, d: 16, h: 9, mat: 'brickWarm' },
    { key: 'nw', x: -41, z: -32, w: 10, d: 16, h: 8.4, mat: 'teal' },
    { key: 'se', x: 41, z: 32, w: 10, d: 16, h: 7.6, mat: 'cream' },
    { key: 'ne', x: 41, z: -32, w: 10, d: 16, h: 9.2, mat: 'brick' },
  ];
  const backlotWindowMat = new THREE.MeshStandardMaterial({
    color: '#284d5c',
    roughness: 0.28,
    metalness: 0.35,
    emissive: new THREE.Color('#ffcf8a'),
    emissiveIntensity: 0.24,
  });
  const backlotWindowGeo = new THREE.PlaneGeometry(1.05, 1.4);
  // One instanced draw call covers every backlot window (4 buildings × 3 × 3).
  const backlotWindows = new THREE.InstancedMesh(backlotWindowGeo, backlotWindowMat, backlots.length * 9);
  backlotWindows.name = 'downtown:backlot-windows';
  const backlotM = new THREE.Matrix4();
  const backlotQ = new THREE.Quaternion();
  const backlotPos = new THREE.Vector3();
  const backlotScale = new THREE.Vector3(1, 1, 1);
  let backlotWinIndex = 0;
  for (const b of backlots) {
    kit.box({
      id: `downtown:backlot:${b.key}`,
      w: b.w,
      h: b.h,
      d: b.d,
      x: b.x,
      y: 0,
      z: b.z,
      material: b.mat,
      surface: 'concrete',
      tag: 'building',
    });
    // Row of simple glazed windows on the inward-facing facade so the frame
    // buildings read as inhabited backlots rather than blank slabs.
    const inward = b.x < 0 ? 1 : -1;
    const faceX = b.x + inward * (b.w / 2 + 0.03);
    const rotY = inward > 0 ? Math.PI / 2 : -Math.PI / 2;
    backlotQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        backlotPos.set(faceX, 2.35 + row * 2.35, b.z - 4.2 + col * 4.2);
        backlotM.compose(backlotPos, backlotQ, backlotScale);
        backlotWindows.setMatrixAt(backlotWinIndex++, backlotM);
      }
    }
  }
  backlotWindows.instanceMatrix.needsUpdate = true;
  root.add(backlotWindows);
  // Backlot signs visible from the cross streets.
  const backlotSign = makeSignMesh(
    7,
    1.2,
    (ctx, w, h) => drawBrandPanel(ctx, w, h, {
      title: 'MARISOL STORAGE',
      sub: 'REAR ENTRANCE',
      bg: '#2c4a4e',
      fg: '#f5ead6',
      accent: '#f2b33d',
      seed: 12,
    }),
    { fallback: '#2c4a4e', glow: true, emissiveIntensity: 0.25 },
  );
  placeSign(root, backlotSign, -35.94, 4.5, 32, Math.PI / 2);

  // --- Rooftop radio billboard (Sidewalk Radio landmark) -------------------
  const radioRoofY = 10.5;
  for (const px of [24.8, 31.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.1, 8), materials.steelDark);
    post.position.set(px, radioRoofY + 1.05, -3.2);
    post.castShadow = true;
    root.add(post);
  }
  kit.box({
    id: 'downtown:radio-billboard-frame',
    w: 9,
    h: 3.4,
    d: 0.28,
    x: 28,
    y: radioRoofY + 1.9,
    z: -3.2,
    material: 'steelDark',
    surface: 'metal',
    tag: 'billboard',
  });
  const radioBillboard = makeSignMesh(
    8.7,
    3.1,
    (ctx, w, h) => {
      ctx.fillStyle = '#1a1615';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#e3437a';
      ctx.lineWidth = 6;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      fillFittedText(ctx, 'SIDEWALK RADIO', w * 0.5, h * 0.32, w * 0.8, h * 0.28, '900', '#f5ead6');
      fillFittedText(ctx, '101.3 FM', w * 0.5, h * 0.56, w * 0.6, h * 0.28, '900', '#ff7aa8');
      // Equalizer bars.
      for (let i = 0; i < 14; i++) {
        const bh = h * (0.08 + (i % 5) * 0.035);
        ctx.fillStyle = i % 2 === 0 ? '#6ff0e0' : '#ffd166';
        ctx.fillRect(w * (0.08 + i * 0.06), h * 0.87 - bh, w * 0.035, bh);
      }
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(w * 0.9, h * 0.15, 8, 0, Math.PI * 2);
      ctx.fill();
    },
    { fallback: '#1a1615', glow: true, emissiveIntensity: 0.55, side: THREE.DoubleSide },
  );
  placeSign(root, radioBillboard, 28, radioRoofY + 3.6, -3.05, 0);
  // Antenna mast.
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 5, 6), materials.steelDark);
  mast.position.set(34, radioRoofY + 2.5, -8);
  mast.castShadow = true;
  root.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), neonPinkMaterial);
  beacon.position.set(34, radioRoofY + 5.05, -8);
  root.add(beacon);
  // ON AIR blade on the radio facade.
  const onAir = makeSignMesh(
    1.1,
    2.0,
    (ctx, w, h) => drawVerticalPanel(ctx, w, h, {
      word: 'ON AIR',
      bg: '#321a2a',
      fg: '#ff7aa8',
      accent: '#ffd166',
    }),
    { fallback: '#ff7aa8', glow: true, emissiveIntensity: 0.75, side: THREE.DoubleSide },
  );
  placeSign(root, onAir, 23.35, 6.4, -4.2, 0);
  visualBox(kit, {
    w: 0.9,
    h: 0.06,
    d: 0.06,
    x: 23.7,
    y: 7.35,
    z: -4.2,
    material: 'steelDark',
    castShadow: false,
    name: 'onair-bracket',
  });

  // --- Murals/posters on street-facing walls -------------------------------
  const radioMural = makeSignMesh(
    8,
    4.6,
    (ctx, w, h) => drawMuralTexture(ctx, w, h, 55, 'TURN IT UP', ['#173b46', '#ffd166', '#e3437a', '#8fd0c8']),
    { fallback: '#173b46', glow: true, emissiveIntensity: 0.22 },
  );
  placeSign(root, radioMural, 23.9, 6.6, -9.4, -Math.PI / 2);
  // Poe ghost sign on the cross-street wall.
  const poeMural = makeSignMesh(
    7,
    3.4,
    (ctx, w, h) => drawMuralTexture(ctx, w, h, 63, 'POE & CO. COFFEE', ['#301b1a', '#f2b33d', '#e3437a', '#f5ead6']),
    { fallback: '#301b1a', glow: true, emissiveIntensity: 0.2 },
  );
  placeSign(root, poeMural, -17.5, 5.2, 21.94, Math.PI);
  // Wheatpaste posters near the flagship and transit stop.
  const posterSpots: Array<{ x: number; y: number; z: number; rot: number; seed: number; title: string }> = [
    { x: 12.35, y: 2.35, z: 31.3, rot: -Math.PI / 2, seed: 3, title: 'SKATE JAM' },
    { x: 12.35, y: 2.35, z: 36.1, rot: -Math.PI / 2, seed: 4, title: 'MARIGOLD' },
    { x: 23.85, y: 2.5, z: -12.2, rot: -Math.PI / 2, seed: 5, title: 'ON AIR' },
    { x: -12.35, y: 2.2, z: 12.7, rot: Math.PI / 2, seed: 6, title: 'WAX' },
  ];
  for (const p of posterSpots) {
    const mesh = makeSignMesh(
      1.0,
      1.45,
      (ctx, w, h) => drawPosterTexture(ctx, w, h, p.seed, p.title),
      { fallback: '#f2b33d', glow: true, emissiveIntensity: 0.22 },
    );
    placeSign(root, mesh, p.x, p.y, p.z, p.rot);
  }

  // --- Water tower on the hardware roof (skyline flavor) -------------------
  const towerX = -20.5;
  const towerZ = -7;
  const hardwareRoof = 11.5;
  for (const [ox, oz] of [
    [-1.1, -1.1],
    [1.1, -1.1],
    [-1.1, 1.1],
    [1.1, 1.1],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.2, 6), materials.steelDark);
    leg.position.set(towerX + ox, hardwareRoof + 1.1, towerZ + oz);
    leg.castShadow = true;
    root.add(leg);
  }
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.4, 12), materials.rust);
  tank.position.set(towerX, hardwareRoof + 3.4, towerZ);
  tank.castShadow = true;
  root.add(tank);
  const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.65, 0.8, 12), materials.steelDark);
  tankRoof.position.set(towerX, hardwareRoof + 5.0, towerZ);
  tankRoof.castShadow = true;
  root.add(tankRoof);

  // =========================================================================
  // 8. Build instanced batches
  // =========================================================================
  batches.windowsLit.build(root, false, false);
  batches.windowsDark.build(root, false, false);
  batches.whitePaint.build(root, false, true);
  batches.yellowPaint.build(root, false, true);
  batches.lampPoles.build(root, true, false);
  batches.lampArms.build(root, true, false);
  batches.lampHeads.build(root, false, false);
  batches.lampBulbs.build(root, false, false);
  batches.lampBanners.build(root, false, false);
  batches.planterBoxes.build(root, true, true);
  batches.treeTrunks.build(root, true, true);
  batches.treeCrownsA.build(root, true, true);
  batches.treeCrownsB.build(root, true, true);
  batches.flowers.build(root, false, false);
  batches.benchSeats.build(root, true, true);
  batches.benchBacks.build(root, true, true);
  batches.benchLegs.build(root, true, true);
  batches.trashBodies.build(root, true, true);
  batches.trashLids.build(root, true, true);
  batches.hydrantBodies.build(root, true, true);
  batches.hydrantCaps.build(root, true, true);
  batches.newsBoxes.build(root, true, true);
  batches.trafficLenses.build(root, false, false);
  batches.meterPoles.build(root, true, false);
  batches.meterHeads.build(root, true, false);
  batches.cones.build(root, true, false);
  batches.coneBases.build(root, false, true);
  batches.railPosts.build(root, true, false);
  batches.stringBulbs.build(root, false, false);
  batches.lanterns.build(root, false, false);
  batches.parkingPillars.build(root, true, true);
  batches.carWheels.build(root, true, true);

  // =========================================================================
  // 9. Practical lights (3 max) & atmosphere
  // =========================================================================
  const marqueeLight = new THREE.PointLight('#ffcf9a', 18, 18, 2);
  marqueeLight.position.set(0, 4.0, -33.3);
  marqueeLight.castShadow = false;
  root.add(marqueeLight);

  const alleyLight = new THREE.PointLight('#ffb067', 12, 13, 2);
  alleyLight.position.set(-22, 3.1, 2.1);
  alleyLight.castShadow = false;
  root.add(alleyLight);

  const deckLight = new THREE.PointLight('#cfe9ef', 9, 14, 2);
  deckLight.position.set(30, 2.65, 8);
  deckLight.castShadow = false;
  root.add(deckLight);

  // A few small warm practical lamps (emissive only, no PointLight).
  for (const [x, z] of [
    [-10.4, 2.2],
    [10.2, 2.2],
    [-31, 3.9],
  ] as const) {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), bulbMaterial);
    bulb.position.set(x, 3.25, z);
    root.add(bulb);
  }

  // =========================================================================
  // 10. Spawns, landmarks, extra obstacle metadata
  // =========================================================================

  kit.addSpawn('downtown:spawn', 'Marigold Street spawn', SPAWN.x, 0, SPAWN.z, 0, 'spawn');
  kit.addSpawn('downtown:mid', 'Mid-street checkpoint', 0, 0, 6, 0, 'checkpoint');
  kit.addSpawn('downtown:alley', 'Marigold Alley checkpoint', -23, 0, 2.2, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('downtown:parking', 'Beacon Parking deck checkpoint', 30, PARKING.deckY, 10, Math.PI / 2, 'checkpoint');
  kit.addSpawn('downtown:north', 'North end checkpoint', 0, 0, -28, Math.PI, 'checkpoint');
  kit.addSpawn('downtown:theatre', 'Theatre forecourt fast travel', 0, 0, -32, 0, 'fasttravel');

  kit.addLandmark(
    'downtown:theatre-landmark',
    'Marigold Theatre',
    'Faded art-deco cinema with a glowing marquee, PALACE blade sign and a forecourt stage.',
    0,
    8,
    -38,
    17,
  );
  kit.addLandmark(
    'downtown:radio-landmark',
    'Sidewalk Radio 101.3',
    'Rooftop billboard and ON AIR studio above the set-back east plaza.',
    28,
    13,
    -8,
    14,
  );
  kit.addLandmark(
    'downtown:parking-landmark',
    'Beacon Parking',
    'Two-level concrete deck: ride the east ramp, grind the copings, gap to the annex roof.',
    30,
    4,
    8,
    14,
  );
  kit.addLandmark(
    'downtown:stairs-landmark',
    'Marigold Stair Hub',
    'Eight stairs, twin handrails, sloped hubba and a stage bank return.',
    15,
    1.5,
    -10.2,
    9,
  );
  kit.addLandmark(
    'downtown:alley-landmark',
    'Marigold Alley',
    'A 4.4 m service alley loop with a loading ledge, flat bar, dumpsters and string lights.',
    -22,
    2,
    2.2,
    12,
  );
  kit.addLandmark(
    'downtown:gate-landmark',
    'South Gate',
    'Marigold Street gateway from the plaza side; keep the corridor clear.',
    0,
    6,
    41,
    8,
  );

  addObstacle(
    kit,
    'downtown:obstacle:stairs8',
    'stairs',
    '8-stair hubba set',
    15,
    1.5,
    -10.2,
    { x: 9, y: 1.5, z: 3.0 },
    3,
    ['stairs', 'handrail', 'hubba', 'landmark'],
  );
  addObstacle(
    kit,
    'downtown:obstacle:stairs4',
    'stairs',
    'Saltline 4-stair stoop',
    -14.85,
    0.82,
    -32.25,
    { x: 1.5, y: 0.82, z: 3.2 },
    1,
    ['stairs', 'handrail', 'shopfront'],
  );
  addObstacle(
    kit,
    'downtown:obstacle:bus-shelter',
    'shelter',
    'Marigold Local bus shelter',
    9.4,
    2.6,
    -6.5,
    { x: 2.4, y: 2.7, z: 4.2 },
    1,
    ['bench', 'roof', 'transit', 'gap'],
  );
  addObstacle(
    kit,
    'downtown:obstacle:alley-entrance',
    'alley',
    'Marigold Alley entrance',
    -12.6,
    2,
    2.2,
    { x: 1, y: 4, z: 4.4 },
    1,
    ['alley', 'shortcut', 'loop'],
  );

  // Final sanity: keep ids unique (protects against copy/paste during future edits).
  const colliderIds = new Set<string>();
  for (const c of kit.colliders) {
    if (!c.id) continue;
    if (colliderIds.has(c.id)) {
      throw new Error(`duplicate downtown collider id: ${c.id}`);
    }
    colliderIds.add(c.id);
  }
  const grindIds = new Set<string>();
  for (const g of kit.grinds) {
    if (grindIds.has(g.id)) {
      throw new Error(`duplicate downtown grind id: ${g.id}`);
    }
    grindIds.add(g.id);
  }

  return kit.finalize({
    min: { x: -46, y: -5, z: -46 },
    max: { x: 46, y: 36, z: 46 },
  });
}

/*
 * QA COORDINATE MAP — Marigold Street (district-local; y=ground unless noted)
 * --------------------------------------------------------------------------
 * Spawn:            downtown:spawn (0, 0, 32) yaw 0 (faces -Z / theatre)
 * Mid checkpoint:   downtown:mid (0, 0, 6)
 * North checkpoint: downtown:north (0, 0, -28) yaw π
 * Alley checkpoint: downtown:alley (-23, 0, 2.2) yaw -π/2 (faces east)
 * Deck checkpoint:  downtown:parking (30, 3.6, 10) yaw π/2 (faces west)
 * Fast travel:      downtown:theatre (0, 0, -32) yaw 0
 *
 * Theatre:          facade z=-36, body x∈[-18,18], z∈[-46,-36], roof 15 m
 *                  marquee canopy y 4.4–4.85; PALACE blade at (13.2, 9.1, -35.3)
 * Stage/8-stair:    stage x∈[12.5,21], z∈[-19,-11.5], top y=1.5
 *                  top edge z=-11.5; 8 × 0.17 rise / 0.34 run; bottom z=-8.78
 *                  handrails x=12.38 / 17.62; hubba x=19, z=-8.78…-11.5
 *                  stage return bank entry z=-24.5, top z=-19
 * 4-stair:          Saltline porch x∈[-17,-15.5], z≈[-34.2,-30.3], top y=0.82
 *                  stairs descend east to x=-14.22; rails z=-33.87 / -30.63
 * Parking deck:     x∈[20,40], z∈[0,16], deck top y=3.6 (slab 3.2–3.6)
 *                  west drop gap z∈[6.8,11.2]; north gap x∈[22,32]
 *                  annex roof y=3.0, x∈[22,32], z∈[-3.4,-1.2]
 *                  vehicle ramp x∈[40,45], entry z=16, top z=0
 *                  landing x∈[39,45], z∈[-2.5,0]; pillars x=24/31/38, z=4.5/11.5
 * Alley:            x∈[-34,-12.5], z∈[0,4.4]; rear lane x∈[-38,-34], z∈[-16,16]
 *                  loading ledge x≈-17.75, z≈0.45; flat bar z=0.95, x∈[-28,-23]
 * Bus shelter:      x≈9.4, z≈-6.5; roof top y=2.72 (no collider); bench y≈0.64
 * Bus-stop rail:    x=10.3, z∈[1.8,6.2], top y=0.70
 * Radio billboard:  rooftop x=28, z=-3.2, panel y≈12.4–15.8 (ON AIR blade x≈23.35)
 * Gate:             pylons x=±7.8, z=41; sign y≈6.15; open corridor x∈[-6,6]
 * Speed table:      z∈[9.2,11.8], x∈[-6,6], crest y=0.16
 * Street:           roadway x∈[-7,7]; sidewalks/plazas top y=0.14
 */
