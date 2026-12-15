/**
 * GRIPTAPE — Coral Bay Boardwalk (waterfront district).
 *
 * Local coordinates, ocean toward +Z. Ground contract: global flat static ground
 * at y=0, every district-owned rideable top surface is at y >= 0.02.
 *
 * Key map (district-local):
 *   North gate ................ x[-6,6], z=-42 (open, y=0 connector threshold)
 *   Main spawn ................ (0, 0.02, -30), yaw PI (faces +Z / sunset)
 *   Coral Bay sun arch ........ (0, 2.46 sign centre, -23)
 *   Central boardwalk ......... x[-14,14], z[-36.5, 32.4], wood top 0.02
 *   Arcade plaza / west ....... x[-42,-14], terracotta pavers 0.02
 *   East promenade / beach .... x[14,42], pale pavers 0.02
 *   Seawall + barrier ......... z=32.4, collider height 1.35 (open teal railing)
 *   Pier deck ................. x[-5.2,5.2], z[14,35.4], top 0.02
 *   Pier entry arch ........... z=13.6, sign "CORAL BAY PIER"
 *   Pier funbox ............... (0, 0.89 top, 25.8), width 3.4, length 5.8
 *   Pier flat bar ............. x=-3.05, z[17.5,23.5], top 0.62
 *   Downhill sprint ........... x[19,28], z[-28,-4], top 2.46 -> 0.02 (smoothstep)
 *   Downhill rails ............ x=19.18 / 27.82, top 3.02 -> 0.58
 *   Raised top deck ........... x[17,38], z[-36,-28], top 2.46, access bank east
 *   Top deck drop ............. west edge opening z[-34,-30], 2.44 m drop
 *   Seaside handrail .......... x[-34,-18], z=27.2, top 1.03 (16 m)
 *   Seawall ledges ............ z=30.7, west x[-41,-15], east x[29,41], top 0.60
 *   Beach quarter pipe ........ entry x=-9.8, top coping x=-14.4, z[20,27]
 *   Kinked rail ............... x[10,18.5], z=3, top 0.62 -> 1.0 -> 0.62
 *   Coral Bay Arcade .......... west facade x=-27.7, z[-16.5,0.5]
 *   Saltline Supply ........... west facade x=-26, z[4.5,16.5]
 *   Grit & Gold ............... west facade x=-21.25, z[19.5,26.5]
 *   Coral Bay Motel ........... west facade x=-31.05, z[-34.5,-25.5]
 *   Low Tide Wheels ........... kiosk (-20,-22)
 *   Coral Bay Kites ........... kiosk (33,16.5)
 *   Lifeguard tower ........... (16, 28.7)
 *   Giant deck chair .......... (33, 6)
 *   Kook Proof billboard ...... (40, -12), faces west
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
import { DistrictKit, eulerQuat } from '../kit/DistrictKit';
import { materials, makeTextTexture } from '../../rendering/Materials';

// ---------------------------------------------------------------------------
// Constants & palette
// ---------------------------------------------------------------------------

const DISTRICT: DistrictId = 'waterfront';
const DECK_Y = 0.02;
const SEAWALL_Z = 32.4;
const PIER_Z0 = 14;
const PIER_Z1 = 35.4;
const PIER_HALF = 5.2;
const RAMP_TOP_Z = -28;
const RAMP_BOTTOM_Z = -4;
const RAMP_TOP_Y = 2.46;
const RAMP_BOTTOM_Y = DECK_Y;
const RAMP_WIDTH = 9;
const RAMP_CENTER_X = 23.5;
const PLATFORM_MIN_X = 17;
const PLATFORM_MAX_X = 38;
const PLATFORM_MIN_Z = -36;
const PLATFORM_MAX_Z = -28;

const PAL = {
  coral: '#f08d62',
  marigold: '#ecbf6b',
  teal: '#2c8c94',
  cream: '#f6ead8',
  dusk: '#385170',
  pink: '#e98a9f',
  lime: '#b9d44a',
  seafoam: '#8fd0c8',
  ink: '#1d2a2d',
  sand: '#e7c88e',
  deepTeal: '#1d6a72',
} as const;

type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
type Facing = 'north' | 'south' | 'east' | 'west';

const FACING_YAW: Record<Facing, number> = {
  south: 0,
  east: Math.PI / 2,
  north: Math.PI,
  west: -Math.PI / 2,
};

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

// ---------------------------------------------------------------------------
// Materials (district-owned pastel paints + procedural textures)
// ---------------------------------------------------------------------------

const paintCache = new Map<string, THREE.MeshStandardMaterial>();

function paint(color: string, roughness = 0.82, metalness = 0.02): THREE.MeshStandardMaterial {
  const key = `${color}:${roughness}:${metalness}`;
  const hit = paintCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  paintCache.set(key, m);
  return m;
}

const neonCache = new Map<string, THREE.MeshStandardMaterial>();

function neon(color: string, intensity = 1.7): THREE.MeshStandardMaterial {
  const key = `${color}:${intensity}`;
  const hit = neonCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.35,
    metalness: 0.08,
  });
  neonCache.set(key, m);
  return m;
}

function makeCanvasTexture(draw: DrawFn, w: number, h: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const tex = makeTextTexture(draw, w, h, { srgb: true });
    tex.anisotropy = 4;
    return tex;
  } catch {
    return null;
  }
}

function repeatTexture(tex: THREE.Texture, x: number, y: number): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(x, y);
  tex.needsUpdate = true;
  return tex;
}

interface DeckMaterials {
  boardwalk: THREE.Material;
  pier: THREE.Material;
  ramp: THREE.Material;
  upperDeck: THREE.Material;
  westPlaza: THREE.Material;
  eastPlaza: THREE.Material;
  sand: THREE.Material;
}

function createDeckMaterials(): DeckMaterials {
  const plankTex = makeCanvasTexture(drawPlankDeck, 1024, 1024);
  let boardwalk: THREE.Material = materials.wood;
  let pier: THREE.Material = materials.wood;
  let ramp: THREE.Material = materials.wood;
  let upperDeck: THREE.Material = materials.wood;

  if (plankTex) {
    repeatTexture(plankTex, 7, 17);
    boardwalk = new THREE.MeshStandardMaterial({
      map: plankTex,
      roughness: 0.82,
      metalness: 0.01,
      color: 0xffffff,
    });

    const pierTex = plankTex.clone();
    repeatTexture(pierTex, 2.4, 4.6);
    pier = new THREE.MeshStandardMaterial({
      map: pierTex,
      roughness: 0.8,
      metalness: 0.01,
      color: 0xf1dfc9,
    });

    const rampTex = plankTex.clone();
    repeatTexture(rampTex, 2.2, 6);
    ramp = new THREE.MeshStandardMaterial({
      map: rampTex,
      roughness: 0.8,
      metalness: 0.01,
      color: 0xf6e2c8,
    });

    const upperTex = plankTex.clone();
    repeatTexture(upperTex, 5, 2);
    upperDeck = new THREE.MeshStandardMaterial({
      map: upperTex,
      roughness: 0.8,
      metalness: 0.01,
      color: 0xf3e0c8,
    });
  }

  const westTex = makeCanvasTexture((ctx, w, h) => drawPaverPlaza(ctx, w, h, 'west'), 1024, 1024);
  const eastTex = makeCanvasTexture((ctx, w, h) => drawPaverPlaza(ctx, w, h, 'east'), 1024, 1024);
  let westPlaza: THREE.Material = materials.tile;
  let eastPlaza: THREE.Material = materials.concreteLight;
  if (westTex) {
    repeatTexture(westTex, 7, 20);
    westPlaza = new THREE.MeshStandardMaterial({ map: westTex, roughness: 0.74, metalness: 0.02 });
  }
  if (eastTex) {
    repeatTexture(eastTex, 8, 22);
    eastPlaza = new THREE.MeshStandardMaterial({ map: eastTex, roughness: 0.78, metalness: 0.02 });
  }

  const sandTex = makeCanvasTexture(drawSand, 1024, 1024);
  let sand: THREE.Material = materials.sand;
  if (sandTex) {
    repeatTexture(sandTex, 8, 4);
    sand = new THREE.MeshStandardMaterial({ map: sandTex, roughness: 0.96, metalness: 0 });
  }

  return {
    boardwalk,
    pier,
    ramp,
    upperDeck,
    westPlaza,
    eastPlaza,
    sand,
  };
}

// ---------------------------------------------------------------------------
// Procedural drawings
// ---------------------------------------------------------------------------

function drawPlankDeck(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const rnd = mulberry32(0xc0ba1);
  const rows = 16;
  const rowH = h / rows;
  const colors = ['#a06a42', '#8e5735', '#b27a4d', '#7e4f31', '#99623c', '#ac7447'];
  ctx.fillStyle = '#8d5838';
  ctx.fillRect(0, 0, w, h);

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
    ctx.fillRect(0, y, w, rowH + 1);

    // grain
    for (let g = 0; g < 16; g++) {
      const gy = y + rnd() * rowH;
      ctx.strokeStyle = `rgba(${40 + Math.floor(rnd() * 40)},${22 + Math.floor(rnd() * 22)},${12 + Math.floor(rnd() * 14)},${0.08 + rnd() * 0.18})`;
      ctx.lineWidth = 1 + rnd() * 1.4;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(w * 0.25, gy + (rnd() - 0.5) * 5, w * 0.7, gy + (rnd() - 0.5) * 6, w, gy + (rnd() - 0.5) * 3);
      ctx.stroke();
    }

    // staggered butt joints + nail heads
    const joints = 2 + Math.floor(rnd() * 2);
    for (let j = 0; j < joints; j++) {
      const jx = rnd() * w;
      ctx.strokeStyle = 'rgba(38,22,13,0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(jx, y + 2);
      ctx.lineTo(jx, y + rowH - 2);
      ctx.stroke();
      for (const side of [-1, 1]) {
        const nx = jx + side * 9;
        ctx.fillStyle = 'rgba(28,20,15,0.78)';
        ctx.beginPath();
        ctx.arc(nx, y + rowH * 0.5, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,238,205,0.25)';
        ctx.beginPath();
        ctx.arc(nx - 0.7, y + rowH * 0.5 - 0.7, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // row seam
    ctx.strokeStyle = 'rgba(46,26,15,0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, y + 1);
    ctx.lineTo(w, y + 1);
    ctx.stroke();

    // knots / wear
    if (rnd() < 0.35) {
      const kx = rnd() * w;
      const ky = y + rowH * 0.55;
      ctx.strokeStyle = 'rgba(52,29,16,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 7 + rnd() * 8, 2.5 + rnd() * 2.5, rnd() * 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // sun-bleached wear and salt stains
  for (let i = 0; i < 44; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rx = 10 + rnd() * 95;
    const ry = 4 + rnd() * 24;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, `rgba(255,235,200,${0.03 + rnd() * 0.05})`);
    g.addColorStop(1, 'rgba(255,235,200,0)');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPaverPlaza(ctx: CanvasRenderingContext2D, w: number, h: number, variant: 'west' | 'east'): void {
  const rnd = mulberry32(variant === 'west' ? 0x9a71 : 0x5ea1);
  ctx.fillStyle = variant === 'west' ? '#7d4f3d' : '#8f8c80';
  ctx.fillRect(0, 0, w, h);

  const cols = variant === 'west' ? 4 : 5;
  const rows = variant === 'west' ? 6 : 6;
  const cw = w / cols;
  const ch = h / rows;
  const westColors = ['#e9c09a', '#f0d4b2', '#d99574', '#f6ead8', '#e5b28a', '#c97b5c'];
  const eastColors = ['#e7dfcd', '#f1e7d4', '#d3c9b8', '#c5d6d0', '#f5ecdc', '#d8c7ad'];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 5;
      const y = r * ch + 5;
      ctx.fillStyle = (variant === 'west' ? westColors : eastColors)[Math.floor(rnd() * 6)];
      ctx.fillRect(x, y, cw - 10, ch - 10);
      // tile wear / mottling
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = `rgba(${40 + Math.floor(rnd() * 60)},${40 + Math.floor(rnd() * 40)},${30 + Math.floor(rnd() * 40)},${0.02 + rnd() * 0.05})`;
        ctx.fillRect(x + rnd() * (cw - 14), y + rnd() * (ch - 14), 3 + rnd() * 30, 2 + rnd() * 9);
      }
    }
  }

  // hairline cracks + grime
  for (let i = 0; i < 13; i++) {
    ctx.strokeStyle = 'rgba(50,40,34,0.22)';
    ctx.lineWidth = 1 + rnd() * 0.8;
    let x = rnd() * w;
    let y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 7; s++) {
      x += (rnd() - 0.5) * 38;
      y += 8 + rnd() * 22;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // coral inlay border reflection on the west plaza
  if (variant === 'west') {
    ctx.strokeStyle = 'rgba(240,141,98,0.32)';
    ctx.lineWidth = 7;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  }
}

function drawSand(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const rnd = mulberry32(0x5a7d);
  ctx.fillStyle = '#e3c58d';
  ctx.fillRect(0, 0, w, h);
  // tonal drifts
  for (let i = 0; i < 26; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = 30 + rnd() * 150;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${i % 2 ? '246,222,177' : '196,164,112'},${0.08 + rnd() * 0.12})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // wind ripples
  for (let i = 0; i < 34; i++) {
    const y = rnd() * h;
    ctx.strokeStyle = `rgba(161,126,78,${0.06 + rnd() * 0.1})`;
    ctx.lineWidth = 1.2 + rnd() * 2.2;
    ctx.beginPath();
    for (let x = 0; x <= w; x += w / 20) {
      const yy = y + Math.sin((x / w) * Math.PI * 4 + i) * (2 + rnd() * 5);
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  // shell grit / pebbles
  for (let i = 0; i < 240; i++) {
    const warm = i % 5 === 0;
    ctx.fillStyle = warm
      ? `rgba(246,234,216,${0.2 + rnd() * 0.4})`
      : `rgba(${112 + Math.floor(rnd() * 40)},${88 + Math.floor(rnd() * 30)},${58 + Math.floor(rnd() * 22)},${0.14 + rnd() * 0.32})`;
    const r = 0.8 + rnd() * 2.4;
    ctx.beginPath();
    ctx.ellipse(rnd() * w, rnd() * h, r, r * (0.5 + rnd() * 0.5), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // a few footprints
  for (let i = 0; i < 9; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    ctx.fillStyle = 'rgba(133,104,66,0.18)';
    ctx.beginPath();
    ctx.ellipse(x, y, 6 + rnd() * 3, 3 + rnd() * 2, -0.35 + rnd() * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 10, y + 12, 5 + rnd() * 2, 2.5 + rnd() * 1.5, -0.35 + rnd() * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawOcean(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const rnd = mulberry32(0x5ea5);
  // v=1 (canvas top) is the near shore, canvas bottom is the far horizon.
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#3f9aa0');
  grad.addColorStop(0.25, '#3d959b');
  grad.addColorStop(0.6, '#79b6b2');
  grad.addColorStop(0.85, '#e8bb92');
  grad.addColorStop(1, '#fbd09e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Broad stylised swell bands; denser + tighter toward the horizon.
  for (let i = 0; i < 56; i++) {
    const t = i / 56;
    const y = t * h;
    const amp = 5 + (1 - t) * 18;
    const thick = 2 + (1 - t) * 7;
    ctx.strokeStyle = `rgba(${i % 3 === 0 ? '220,245,238' : '255,210,166'},${0.05 + (1 - t) * 0.12})`;
    ctx.lineWidth = thick;
    ctx.beginPath();
    for (let x = 0; x <= w; x += w / 24) {
      const yy = y + Math.sin((x / w) * Math.PI * 4 + t * 8.5) * amp;
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }

  // Sun glint path, slightly west of centre (sunset over the sea).
  const pathX = w * 0.47;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  // broad warm reflection column so the water reads from the pier centreline
  const column = ctx.createLinearGradient(pathX - w * 0.1, 0, pathX + w * 0.1, 0);
  column.addColorStop(0, 'rgba(255,208,150,0)');
  column.addColorStop(0.5, 'rgba(255,224,178,0.16)');
  column.addColorStop(1, 'rgba(255,208,150,0)');
  ctx.fillStyle = column;
  ctx.fillRect(0, 0, w, h * 0.9);
  for (let i = 0; i < 150; i++) {
    const t = i / 150;
    const y = h * (0.02 + t * 0.87);
    const spread = 14 + t * 156;
    const rw = spread * (0.2 + rnd() * 0.7);
    const rh = 1.5 + rnd() * 4.5;
    ctx.fillStyle = `rgba(255,${192 + Math.floor(rnd() * 48)},${124 + Math.floor(rnd() * 55)},${0.14 + rnd() * (0.38 - t * 0.16)})`;
    ctx.beginPath();
    ctx.ellipse(pathX + (rnd() - 0.5) * spread * 1.6, y, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // sharp sparkles
  for (let i = 0; i < 300; i++) {
    const t = rnd();
    const y = h * (0.03 + t * 0.83);
    const spread = 18 + t * 122;
    ctx.fillStyle = `rgba(255,240,206,${0.2 + rnd() * 0.58})`;
    ctx.fillRect(pathX + (rnd() - 0.5) * spread, y, 2 + rnd() * 13, 1 + rnd() * 2.5);
  }
  ctx.restore();

  // Whitewater / foam close to the seawall (top edge).
  ctx.fillStyle = 'rgba(238,248,240,0.22)';
  ctx.fillRect(0, 0, w, 8);
  for (let i = 0; i < 38; i++) {
    ctx.strokeStyle = `rgba(245,252,245,${0.08 + rnd() * 0.18})`;
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    const y = 4 + rnd() * 44;
    const x = rnd() * w;
    ctx.arc(x, y, 10 + rnd() * 45, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  // Warm haze at the horizon.
  const haze = ctx.createLinearGradient(0, h * 0.77, 0, h);
  haze.addColorStop(0, 'rgba(250,196,150,0)');
  haze.addColorStop(1, 'rgba(255,210,168,0.82)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, h * 0.77, w, h * 0.23);
}

/** Transparent additive glitter overlay: a widening sunset path that reads from the pier. */
function drawSunGlitter(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const rnd = mulberry32(0x9111);
  const cx = w * 0.5;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 760; i++) {
    const t = rnd();
    const y = t * h;
    const width = w * (0.08 + (1 - t) * 0.34);
    const x = cx + (rnd() - 0.5) * width * 1.1;
    const len = 2 + rnd() * (6 + (1 - t) * 46);
    const alpha = (0.08 + rnd() * 0.45) * (0.45 + (1 - t) * 0.55);
    ctx.fillStyle = `rgba(255,${216 + Math.floor(rnd() * 34)},${160 + Math.floor(rnd() * 60)},${alpha})`;
    ctx.fillRect(x, y, len, 1 + rnd() * 3);
  }
  // broad warm wash down the path
  const wash = ctx.createLinearGradient(cx - w * 0.2, 0, cx + w * 0.2, 0);
  wash.addColorStop(0, 'rgba(255,214,160,0)');
  wash.addColorStop(0.5, 'rgba(255,226,180,0.20)');
  wash.addColorStop(1, 'rgba(255,214,160,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(cx - w * 0.24, h * 0.02, w * 0.48, h * 0.9);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Shared sign / texture helpers
// ---------------------------------------------------------------------------

const unitPlane = new THREE.PlaneGeometry(1, 1);
const unitBox = new THREE.BoxGeometry(1, 1, 1);

interface SignOptions {
  draw: DrawFn;
  width: number;
  height: number;
  x: number;
  y: number;
  z: number;
  facing?: Facing;
  rotY?: number;
  background: string;
  neon?: boolean;
  backToBack?: boolean;
}

function makeSignMaterial(opts: SignOptions): THREE.Material {
  const pxW = 768;
  const pxH = Math.max(96, Math.round((pxW * opts.height) / opts.width));
  const tex = makeCanvasTexture(opts.draw, pxW, pxH);
  if (!tex) return paint(opts.background, 0.72, 0.02);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.62,
    metalness: 0.02,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: tex,
    emissiveIntensity: 0.12,
  });
  if (opts.neon) {
    mat.emissiveIntensity = 0.62;
  }
  return mat;
}

function addSign(kit: DistrictKit, opts: SignOptions): THREE.Mesh {
  const yaw = opts.rotY ?? FACING_YAW[opts.facing ?? 'south'];
  const mat = makeSignMaterial(opts);
  const mesh = new THREE.Mesh(unitPlane, mat);
  mesh.scale.set(opts.width, opts.height, 1);
  mesh.position.set(opts.x, opts.y, opts.z);
  mesh.rotation.y = yaw;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = `sign:${opts.width.toFixed(1)}x${opts.height.toFixed(1)}`;
  kit.root.add(mesh);

  if (opts.backToBack) {
    const back = new THREE.Mesh(unitPlane, mat);
    back.scale.set(opts.width, opts.height, 1);
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    back.position.set(opts.x - nx * 0.04, opts.y, opts.z - nz * 0.04);
    back.rotation.y = yaw + Math.PI;
    back.castShadow = false;
    back.receiveShadow = false;
    kit.root.add(back);
  }
  return mesh;
}

/** Fills a sign board, adds a painted border and a little grain. */
function paintBoard(ctx: CanvasRenderingContext2D, w: number, h: number, bg: string, border: string, line = 10): void {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = border;
  ctx.lineWidth = line;
  ctx.strokeRect(line / 2, line / 2, w - line, h - line);
  const rnd = mulberry32(0x5167);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.012 + rnd() * 0.03})`;
    ctx.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 60, 1 + rnd() * 5);
  }
}

function signText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight = '900',
  align: CanvasTextAlign = 'center',
  family = '"Arial Narrow", Impact, sans-serif',
): void {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function neonText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  glow: string,
  align: CanvasTextAlign = 'center',
): void {
  ctx.save();
  ctx.font = `900 ${size}px "Arial Narrow", Impact, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = glow;
  ctx.shadowBlur = size * 0.28;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.shadowBlur = size * 0.08;
  ctx.fillStyle = '#fff6e6';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawSunRays(ctx: CanvasRenderingContext2D, cx: number, cy: number, r0: number, r1: number, count: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const spread = (Math.PI * 2) / count * 0.36;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a - spread) * r0, cy + Math.sin(a - spread) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a + spread) * r0, cy + Math.sin(a + spread) * r0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawArchSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.teal, 12);
  ctx.fillStyle = PAL.coral;
  ctx.fillRect(0, 0, w, h * 0.13);
  drawSunRays(ctx, w * 0.5, h * 0.55, h * 0.2, h * 0.55, 18, 'rgba(236,191,107,0.55)');
  ctx.fillStyle = PAL.marigold;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.55, h * 0.2, 0, Math.PI * 2);
  ctx.fill();
  signText(ctx, 'CORAL BAY', w * 0.5, h * 0.46, h * 0.42, PAL.dusk);
  signText(ctx, 'B O A R D W A L K', w * 0.5, h * 0.74, h * 0.16, PAL.coral, '700');
  ctx.strokeStyle = PAL.teal;
  ctx.lineWidth = h * 0.025;
  ctx.beginPath();
  ctx.moveTo(w * 0.08, h * 0.88);
  for (let x = 0; x <= 1; x += 0.04) {
    ctx.lineTo(w * (0.08 + x * 0.84), h * 0.88 + Math.sin(x * Math.PI * 6) * h * 0.035);
  }
  ctx.stroke();
}

function drawArchBackSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.marigold, PAL.dusk, 12);
  ctx.fillStyle = 'rgba(246,234,216,0.34)';
  ctx.fillRect(0, 0, w, h * 0.18);
  signText(ctx, 'MEET YOU AT THE SUNSET', w * 0.5, h * 0.49, h * 0.28, PAL.dusk);
  signText(ctx, 'C O R A L   B A Y', w * 0.5, h * 0.76, h * 0.16, PAL.cream, '700');
}

function drawPierSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.dusk, 12);
  ctx.fillStyle = PAL.teal;
  ctx.fillRect(0, h * 0.78, w, h * 0.22);
  drawSunRays(ctx, w * 0.845, h * 0.5, h * 0.1, h * 0.34, 12, 'rgba(240,141,98,0.6)');
  signText(ctx, 'CORAL BAY PIER', w * 0.46, h * 0.45, h * 0.4, PAL.dusk);
  signText(ctx, 'SUNSET POINT  ·  EST. 1978', w * 0.46, h * 0.75, h * 0.12, PAL.coral, '700');
  signText(ctx, 'TACKLE · ICE · POSTCARDS', w * 0.46, h * 0.89, h * 0.1, PAL.cream, '600');
}

function drawArcadeSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#1d3244';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ff3d8e';
  ctx.lineWidth = 7;
  ctx.strokeRect(7, 7, w - 14, h - 14);
  ctx.strokeStyle = '#33e6f2';
  ctx.lineWidth = 2;
  ctx.strokeRect(15, 15, w - 30, h - 30);
  neonText(ctx, 'CORAL BAY', w * 0.5, h * 0.38, h * 0.38, '#ff9dc3', '#ff3d8e');
  neonText(ctx, 'ARCADE', w * 0.5, h * 0.72, h * 0.4, '#b9f7ff', '#33e6f2');
  signText(ctx, 'PLAY  ·  SKATE  ·  REPEAT', w * 0.5, h * 0.92, h * 0.075, '#f6ead8', '600');
}

function drawSaltlineSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.teal, PAL.cream, 10);
  ctx.fillStyle = 'rgba(246,234,216,0.1)';
  for (let i = 0; i < 6; i++) ctx.fillRect(0, h * (0.1 + i * 0.14), w, h * 0.04);
  signText(ctx, 'SALTLINE', w * 0.5, h * 0.39, h * 0.4, PAL.cream);
  signText(ctx, 'S U P P L Y', w * 0.5, h * 0.66, h * 0.2, PAL.marigold, '700');
  signText(ctx, 'SURF  ·  SAND  ·  GOOD WAX', w * 0.5, h * 0.85, h * 0.09, PAL.cream, '600');
  ctx.strokeStyle = PAL.coral;
  ctx.lineWidth = h * 0.04;
  ctx.beginPath();
  ctx.moveTo(w * 0.06, h * 0.94);
  ctx.lineTo(w * 0.94, h * 0.94);
  ctx.stroke();
}

function drawLowTideSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.dusk, 9);
  signText(ctx, 'LOW TIDE', w * 0.5, h * 0.34, h * 0.36, PAL.dusk);
  signText(ctx, 'WHEELS', w * 0.5, h * 0.61, h * 0.35, PAL.coral);
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i % 2 ? PAL.teal : PAL.marigold;
    ctx.lineWidth = h * 0.035;
    ctx.beginPath();
    ctx.arc(w * (0.2 + i * 0.2), h * 0.83, h * 0.08, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawGritSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.coral, PAL.marigold, 10);
  signText(ctx, 'GRIT & GOLD', w * 0.5, h * 0.4, h * 0.35, PAL.cream);
  signText(ctx, 'BURGERS  ·  FRIES  ·  SUNSETS', w * 0.5, h * 0.68, h * 0.11, PAL.dusk, '700');
  ctx.fillStyle = PAL.marigold;
  ctx.beginPath();
  ctx.arc(w * 0.9, h * 0.38, h * 0.16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.dusk;
  ctx.lineWidth = h * 0.025;
  ctx.beginPath();
  ctx.arc(w * 0.9, h * 0.38, h * 0.16, 0, Math.PI * 2);
  ctx.stroke();
}

function drawIceCreamSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.pink, PAL.cream, 9);
  signText(ctx, 'MARISOL', w * 0.5, h * 0.33, h * 0.34, PAL.cream);
  signText(ctx, 'FREEZE', w * 0.5, h * 0.62, h * 0.39, PAL.dusk);
  signText(ctx, 'SOFT SERVE  ·  SHAKES', w * 0.5, h * 0.84, h * 0.085, PAL.cream, '700');
}

function drawKitesSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.teal, PAL.marigold, 9);
  const kite = (cx: number, cy: number, r: number, color: string): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.7, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r * 0.7, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = PAL.cream;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.moveTo(cx - r * 0.7, cy);
    ctx.lineTo(cx + r * 0.7, cy);
    ctx.stroke();
  };
  kite(w * 0.13, h * 0.38, h * 0.23, PAL.coral);
  kite(w * 0.87, h * 0.55, h * 0.18, PAL.cream);
  signText(ctx, 'CORAL BAY', w * 0.5, h * 0.36, h * 0.24, PAL.cream);
  signText(ctx, 'KITES', w * 0.5, h * 0.62, h * 0.36, PAL.marigold);
  signText(ctx, 'LET IT FLY', w * 0.5, h * 0.84, h * 0.085, PAL.cream, '700');
}

function drawMoteLSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.teal, 10);
  ctx.fillStyle = PAL.coral;
  ctx.fillRect(0, 0, w, h * 0.14);
  signText(ctx, 'CORAL BAY', w * 0.5, h * 0.39, h * 0.28, PAL.dusk);
  signText(ctx, 'MOTEL', w * 0.5, h * 0.67, h * 0.44, PAL.coral);
  signText(ctx, 'VACANCY  ·  OCEAN VIEW', w * 0.5, h * 0.86, h * 0.075, PAL.teal, '700');
}

function drawVacancySign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#1d2a2d';
  ctx.fillRect(0, 0, w, h);
  neonText(ctx, 'VACANCY', w * 0.5, h * 0.5, h * 0.55, '#ffd6c1', '#ff6a5e');
}

function drawRestroomSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.teal, 8);
  signText(ctx, 'PUBLIC', w * 0.5, h * 0.3, h * 0.25, PAL.dusk);
  signText(ctx, 'RESTROOMS', w * 0.5, h * 0.58, h * 0.32, PAL.teal);
  signText(ctx, 'RINSE  ·  REPEAT', w * 0.5, h * 0.82, h * 0.1, PAL.coral, '700');
}

function drawKioskSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.coral, 9);
  signText(ctx, 'PIER KIOSK', w * 0.5, h * 0.38, h * 0.33, PAL.dusk);
  signText(ctx, 'BAIT · ICE · POSTCARDS', w * 0.5, h * 0.68, h * 0.115, PAL.teal, '700');
  signText(ctx, 'OPEN TILL THE SUN GOES DOWN', w * 0.5, h * 0.86, h * 0.075, PAL.coral, '700');
}

function drawSunsetPointSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.dusk, PAL.marigold, 8);
  signText(ctx, 'SUNSET POINT', w * 0.5, h * 0.39, h * 0.4, PAL.cream);
  signText(ctx, 'END OF THE BOARDWALK  →', w * 0.5, h * 0.72, h * 0.13, PAL.marigold, '700');
}

function drawKookSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, PAL.dusk);
  g.addColorStop(0.6, '#b75f6c');
  g.addColorStop(1, PAL.coral);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  drawSunRays(ctx, w * 0.82, h * 0.36, h * 0.16, h * 0.55, 20, 'rgba(236,191,107,0.55)');
  ctx.fillStyle = PAL.marigold;
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.36, h * 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.cream;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  signText(ctx, 'KOOK', w * 0.28, h * 0.35, h * 0.34, PAL.cream);
  signText(ctx, 'PROOF', w * 0.27, h * 0.67, h * 0.34, PAL.marigold);
  signText(ctx, 'SUNSCREEN  ·  SPF 50', w * 0.34, h * 0.86, h * 0.1, PAL.cream, '700');
  signText(ctx, 'STAY KOOKLESS', w * 0.72, h * 0.8, h * 0.08, PAL.cream, '700');
}

function drawGriptapePoster(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#151719';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = PAL.marigold;
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.5, w * 0.38, h * 0.33, -0.2, 0, Math.PI * 2);
  ctx.fill();
  signText(ctx, 'GRIPTAPE', w * 0.5, h * 0.48, h * 0.27, '#17181a');
  signText(ctx, 'MARISOL BAY', w * 0.5, h * 0.7, h * 0.09, '#5b3d1e', '700');
  signText(ctx, 'SKATE  ·  CREATE  ·  REPEAT', w * 0.5, h * 0.87, h * 0.065, PAL.cream, '600');
}

function drawSurfPoster(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, PAL.cream, PAL.teal, 8);
  ctx.fillStyle = PAL.teal;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.52, w * 0.14, h * 0.32, -0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAL.coral;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.52, w * 0.08, h * 0.25, -0.14, 0, Math.PI * 2);
  ctx.fill();
  signText(ctx, 'SALT IN', w * 0.5, h * 0.16, h * 0.13, PAL.dusk, '900');
  signText(ctx, 'YOUR HAIR', w * 0.5, h * 0.87, h * 0.12, PAL.dusk, '900');
}

function drawMenuSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, '#243a36', PAL.marigold, 7);
  signText(ctx, 'SUNSET STAGE', w * 0.5, h * 0.3, h * 0.32, PAL.marigold);
  signText(ctx, 'LIVE  ·  LOCAL  ·  LOUD', w * 0.5, h * 0.6, h * 0.13, PAL.cream, '700');
  signText(ctx, 'TONIGHT: THE CORMORANTS', w * 0.5, h * 0.79, h * 0.09, PAL.coral, '700');
}

function drawChalkboard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  paintBoard(ctx, w, h, '#243a36', PAL.cream, 7);
  signText(ctx, 'TODAY', w * 0.5, h * 0.18, h * 0.18, PAL.marigold, '700');
  signText(ctx, 'FISH TACOS', w * 0.5, h * 0.4, h * 0.18, PAL.cream, '900');
  signText(ctx, 'SALT & LIME', w * 0.5, h * 0.58, h * 0.13, PAL.cream, '700');
  signText(ctx, 'COLD SODA', w * 0.5, h * 0.75, h * 0.14, PAL.marigold, '700');
  signText(ctx, '$6', w * 0.5, h * 0.9, h * 0.1, PAL.coral, '900');
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function matrixAt(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rotY = 0): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    q,
    new THREE.Vector3(sx, sy, sz),
  );
}

function addGroundPlane(
  kit: DistrictKit,
  w: number,
  d: number,
  x: number,
  z: number,
  y: number,
  material: THREE.Material,
  name: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(unitPlane, material);
  mesh.scale.set(w, d, 1);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  mesh.name = name;
  kit.root.add(mesh);
  return mesh;
}

function deckCollider(
  kit: DistrictKit,
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  surface: SurfaceKind,
  tag: string,
  top = DECK_Y,
): void {
  kit.colliders.push({
    id,
    shape: 'cuboid',
    surface,
    position: { x, y: top - 0.02, z },
    halfExtents: { x: w / 2, y: 0.02, z: d / 2 },
    tag,
  });
}

interface GuardOptions {
  id: string;
  label?: string;
  x1: number;
  z1: number;
  surfaceY1: number;
  x2: number;
  z2: number;
  surfaceY2: number;
  height: number;
  radius?: number;
  pickets?: boolean;
  midBar?: boolean;
  grind?: boolean;
  difficulty?: 1 | 2 | 3;
  tag?: string;
  color?: THREE.Material;
  obstacle?: boolean;
}

interface BuildState {
  windowSpots: WindowSpot[];
  pickets: THREE.Matrix4[];
  railPosts: THREE.Matrix4[];
  pilings: THREE.Matrix4[];
  palmTrunks: THREE.Matrix4[];
  palmCrowns: THREE.Matrix4[];
  lanternPoles: THREE.Matrix4[];
  lanternFrames: THREE.Matrix4[];
  lanternGlows: THREE.Matrix4[];
  bulbs: THREE.Matrix4[];
  buoys: THREE.Matrix4[];
  plinths: THREE.Matrix4[];
  benchSeatsAndBacks: THREE.Matrix4[];
  benchLegs: THREE.Matrix4[];
  planterCaps: THREE.Matrix4[];
  planterShrubsA: THREE.Matrix4[];
  planterShrubsB: THREE.Matrix4[];
}

function newState(): BuildState {
  return {
    windowSpots: [],
    pickets: [],
    railPosts: [],
    pilings: [],
    palmTrunks: [],
    palmCrowns: [],
    lanternPoles: [],
    lanternFrames: [],
    lanternGlows: [],
    bulbs: [],
    buoys: [],
    plinths: [],
    benchSeatsAndBacks: [],
    benchLegs: [],
    planterCaps: [],
    planterShrubsA: [],
    planterShrubsB: [],
  };
}

/**
 * Visible open-metal safety railing: top tube (optionally grindable), mid bar,
 * vertical pickets, and a continuous vertical barrier collider. This is the
 * barrier used at the ocean edge, the pier edges and the raised deck.
 */
function addGuardRail(kit: DistrictKit, state: BuildState, o: GuardOptions): void {
  const radius = o.radius ?? 0.036;
  const color = o.color ?? materials.brushedSteel;
  const mx = (o.x1 + o.x2) / 2;
  const mz = (o.z1 + o.z2) / 2;
  const dx = o.x2 - o.x1;
  const dz = o.z2 - o.z1;
  const dy = o.surfaceY2 - o.surfaceY1;
  const flatLen = Math.hypot(dx, dz);
  if (flatLen < 0.05) return;
  const len = Math.hypot(flatLen, dy);
  const yaw = Math.atan2(dx, dz);
  const pitch = -Math.atan2(dy, flatLen);
  const topY1 = o.surfaceY1 + o.height;
  const topY2 = o.surfaceY2 + o.height;

  const top = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 10), color);
  top.rotation.x = Math.PI / 2;
  const topGroup = new THREE.Group();
  topGroup.add(top);
  topGroup.position.set(mx, (topY1 + topY2) / 2, mz);
  topGroup.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  top.castShadow = true;
  top.receiveShadow = true;
  kit.root.add(topGroup);

  if (o.midBar !== false) {
    const midRadius = radius * 0.62;
    const midH = o.height * 0.53;
    const midLen = Math.hypot(flatLen, dy);
    const mid = new THREE.Mesh(new THREE.CylinderGeometry(midRadius, midRadius, midLen, 8), color);
    mid.rotation.x = Math.PI / 2;
    const midGroup = new THREE.Group();
    midGroup.add(mid);
    midGroup.position.set(
      mx,
      (o.surfaceY1 + o.surfaceY2) / 2 + midH,
      mz,
    );
    midGroup.quaternion.copy(topGroup.quaternion);
    mid.castShadow = false;
    kit.root.add(midGroup);
  }

  if (o.pickets !== false) {
    const count = Math.max(2, Math.round(flatLen / 0.46));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const px = o.x1 + dx * t;
      const pz = o.z1 + dz * t;
      const base = o.surfaceY1 + dy * t;
      const h = o.height;
      state.pickets.push(matrixAt(px, base + h / 2, pz, 0.04, h, 0.04, yaw));
    }
  }

  // Continuous solid barrier, split into <=4 m vertical panels that follow the
  // deck height so a slope barrier never leaves a walk-through gap.
  const panels = Math.max(1, Math.ceil(flatLen / 4));
  for (let i = 0; i < panels; i++) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    const px = o.x1 + dx * ((t0 + t1) / 2);
    const pz = o.z1 + dz * ((t0 + t1) / 2);
    const base = o.surfaceY1 + dy * ((t0 + t1) / 2);
    const segLen = (flatLen / panels) + 0.12;
    kit.colliders.push({
      id: `${o.id}:barrier:${i}`,
      shape: 'cuboid',
      surface: 'metal',
      position: { x: px, y: base + o.height / 2, z: pz },
      rotation: eulerQuat(0, yaw, 0),
      halfExtents: { x: 0.07, y: o.height / 2, z: segLen / 2 },
      tag: o.tag ?? 'railing',
    });
  }

  if (o.grind) {
    kit.grinds.push({
      id: `${o.id}:grind`,
      kind: 'rail',
      start: { x: o.x1, y: topY1, z: o.z1 },
      end: { x: o.x2, y: topY2, z: o.z2 },
      radius: Math.max(0.3, radius + 0.22),
      surface: 'metal',
      difficulty: o.difficulty ?? 1,
      districtId: DISTRICT,
    });
  }

  if (o.obstacle !== false) {
    kit.obstacles.push({
      id: o.id,
      districtId: DISTRICT,
      type: 'rail',
      label: o.label ?? 'Railing',
      position: { x: mx, y: Math.max(o.surfaceY1, o.surfaceY2), z: mz },
      size: { x: flatLen, y: o.height, z: 0.16 },
      rotationY: yaw,
      difficulty: o.difficulty ?? 1,
      tags: o.grind ? ['grind', 'rail', 'barrier'] : ['rail', 'barrier'],
    });
  }
}

function addRailPosts(
  state: BuildState,
  x1: number,
  z1: number,
  topY1: number,
  x2: number,
  z2: number,
  topY2: number,
  baseAt: (t: number, x: number, z: number) => number,
  spacing = 2.2,
  radius = 0.03,
): void {
  const flatLen = Math.hypot(x2 - x1, z2 - z1);
  const count = Math.max(2, Math.ceil(flatLen / spacing));
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const x = x1 + (x2 - x1) * t;
    const z = z1 + (z2 - z1) * t;
    const top = topY1 + (topY2 - topY1) * t;
    const base = baseAt(t, x, z);
    const h = Math.max(0.08, top - base);
    state.railPosts.push(matrixAt(x, base + h / 2, z, radius, h, radius));
  }
}

/**
 * Solid wedge (funbox ramp): top rises from yLow at zLow to yHigh at zHigh.
 * Visual top is wood, sides/end are painted, collider is a closed trimesh.
 */
interface WedgeOptions {
  id: string;
  x: number;
  width: number;
  zLow: number;
  zHigh: number;
  yLow: number;
  yHigh: number;
  topMaterial: THREE.Material;
  sideMaterial: THREE.Material;
  tag?: string;
}

function addWedge(kit: DistrictKit, o: WedgeOptions): void {
  const w = o.width / 2;
  const base = DECK_Y;
  const xL = o.x - w;
  const xR = o.x + w;
  const vertices = new Float32Array([
    xL, o.yLow, o.zLow,
    xR, o.yLow, o.zLow,
    xR, o.yHigh, o.zHigh,
    xL, o.yHigh, o.zHigh,
    xL, base, o.zLow,
    xR, base, o.zLow,
    xR, base, o.zHigh,
    xL, base, o.zHigh,
  ]);
  const indices = new Uint32Array([
    // top (upward)
    0, 2, 1, 0, 3, 2,
    // low end (only if the low edge is above the deck; normally flush)
    0, 1, 5, 0, 5, 4,
    // high end
    3, 6, 2, 3, 7, 6,
    // left side
    0, 4, 7, 0, 7, 3,
    // right side
    1, 2, 6, 1, 6, 5,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    xL, o.yLow, o.zLow,
    xR, o.yLow, o.zLow,
    xR, o.yHigh, o.zHigh,
    xL, o.yHigh, o.zHigh,
  ]), 3));
  topGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  topGeo.setIndex([0, 2, 1, 0, 3, 2]);
  topGeo.computeVertexNormals();
  const topMesh = new THREE.Mesh(topGeo, o.topMaterial);
  topMesh.receiveShadow = true;
  topMesh.castShadow = true;
  kit.root.add(topMesh);

  const sideGeo = new THREE.BufferGeometry();
  sideGeo.setAttribute('position', geo.getAttribute('position'));
  sideGeo.setIndex(new THREE.Uint32BufferAttribute(Array.from(indices).slice(6), 1));
  sideGeo.computeVertexNormals();
  const sideMesh = new THREE.Mesh(sideGeo, o.sideMaterial);
  sideMesh.position.y = 0.001;
  sideMesh.castShadow = true;
  sideMesh.receiveShadow = true;
  kit.root.add(sideMesh);

  kit.colliders.push({
    id: `${o.id}:col`,
    shape: 'trimesh',
    surface: 'wood',
    position: { x: 0, y: 0, z: 0 },
    vertices,
    indices,
    tag: o.tag ?? 'funbox-ramp',
  });
}

/**
 * District signature downhill: 24 m long, 9 m wide smoothstep bank from the
 * 2.46 m deck down to the boardwalk. Returns the analytic surface height.
 */
function buildSpeedRamp(kit: DistrictKit, mat: DeckMaterials): (z: number) => number {
  const half = RAMP_WIDTH / 2;
  const xMin = RAMP_CENTER_X - half;
  const xMax = RAMP_CENTER_X + half;
  const segs = 22;
  const yAt = (t: number): number =>
    RAMP_BOTTOM_Y + (RAMP_TOP_Y - RAMP_BOTTOM_Y) * (1 - smoothstep(t));
  const zAt = (t: number): number => RAMP_TOP_Z + (RAMP_BOTTOM_Z - RAMP_TOP_Z) * t;

  const topPos: number[] = [];
  const topUv: number[] = [];
  const topIdx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = zAt(t);
    const y = yAt(t);
    topPos.push(xMin, y, z, xMax, y, z);
    topUv.push(0, t, 1, t);
    if (i < segs) {
      const a = i * 2;
      topIdx.push(a, a + 3, a + 1, a, a + 2, a + 3);
    }
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUv, 2));
  topGeo.setIndex(topIdx);
  topGeo.computeVertexNormals();
  const topMesh = new THREE.Mesh(topGeo, mat.ramp);
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;
  topMesh.name = 'waterfront:speed-ramp:top';
  kit.root.add(topMesh);

  // Painted edge ribbons for readability at speed.
  const ribbonPos: number[] = [];
  const ribbonIdx: number[] = [];
  let vi = 0;
  for (const side of [-1, 1]) {
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = zAt(t);
      const y = yAt(t) + 0.006;
      const x0 = side < 0 ? xMin + 0.04 : xMax - 0.26;
      const x1 = x0 + 0.22;
      ribbonPos.push(x0, y, z, x1, y, z);
      if (i < segs) {
        ribbonIdx.push(vi, vi + 3, vi + 1, vi, vi + 2, vi + 3);
      }
      vi += 2;
    }
  }
  const ribbonGeo = new THREE.BufferGeometry();
  ribbonGeo.setAttribute('position', new THREE.Float32BufferAttribute(ribbonPos, 3));
  ribbonGeo.setIndex(ribbonIdx);
  ribbonGeo.computeVertexNormals();
  const ribbon = new THREE.Mesh(ribbonGeo, paint(PAL.marigold, 0.6, 0.05));
  ribbon.receiveShadow = true;
  kit.root.add(ribbon);

  // Side skirts and top back wall (solid painted concrete under the wood).
  const sidePos: number[] = [];
  const sideIdx: number[] = [];
  let si = 0;
  const addSideWall = (x: number, flip: boolean): void => {
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = zAt(t);
      const y = yAt(t);
      sidePos.push(x, DECK_Y, z, x, y, z);
      if (i < segs) {
        const a = si + i * 2;
        if (flip) sideIdx.push(a, a + 1, a + 3, a, a + 3, a + 2);
        else sideIdx.push(a, a + 3, a + 1, a, a + 2, a + 3);
      }
    }
    si += (segs + 1) * 2;
  };
  addSideWall(xMin, false);
  addSideWall(xMax, true);
  // back wall at the top edge
  const backStart = si;
  sidePos.push(xMin, DECK_Y, RAMP_TOP_Z, xMin, RAMP_TOP_Y, RAMP_TOP_Z);
  sidePos.push(xMax, DECK_Y, RAMP_TOP_Z, xMax, RAMP_TOP_Y, RAMP_TOP_Z);
  sideIdx.push(backStart, backStart + 1, backStart + 3, backStart, backStart + 3, backStart + 2);
  const sideGeo = new THREE.BufferGeometry();
  sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  sideGeo.setIndex(sideIdx);
  sideGeo.computeVertexNormals();
  const skirtMat = new THREE.MeshStandardMaterial({
    color: PAL.teal,
    roughness: 0.76,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });
  const sideMesh = new THREE.Mesh(sideGeo, skirtMat);
  sideMesh.position.z = 0.006;
  sideMesh.castShadow = true;
  sideMesh.receiveShadow = true;
  kit.root.add(sideMesh);

  // Collision trimesh: top + side skirts + back wall (closed from the sides).
  const colliderVerts: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = zAt(t);
    const y = yAt(t);
    colliderVerts.push(xMin, y, z, xMax, y, z);
  }
  const colliderIdx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    colliderIdx.push(a, a + 3, a + 1, a, a + 2, a + 3);
  }
  const baseStart = colliderVerts.length / 3;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = zAt(t);
    colliderVerts.push(xMin, DECK_Y, z, xMax, DECK_Y, z);
  }
  for (let i = 0; i < segs; i++) {
    const lt = i * 2;
    const rt = lt + 1;
    const lt2 = lt + 2;
    const rt2 = lt + 3;
    const lb = baseStart + i * 2;
    const rb = lb + 1;
    const lb2 = lb + 2;
    const rb2 = lb + 3;
    colliderIdx.push(lb, lt, lt2, lb, lt2, lb2);
    colliderIdx.push(rb, rb2, rt2, rb, rt2, rt);
  }
  colliderIdx.push(baseStart, baseStart + 1, baseStart + 3, baseStart, baseStart + 3, baseStart + 2);

  kit.colliders.push({
    id: 'waterfront:speed-ramp:col',
    shape: 'trimesh',
    surface: 'wood',
    position: { x: 0, y: 0, z: 0 },
    vertices: colliderVerts,
    indices: colliderIdx,
    tag: 'downhill',
  });

  kit.obstacles.push({
    id: 'waterfront:speed-ramp',
    districtId: DISTRICT,
    type: 'downhill',
    label: 'Sunset Sprint downhill',
    position: { x: RAMP_CENTER_X, y: RAMP_BOTTOM_Y, z: (RAMP_TOP_Z + RAMP_BOTTOM_Z) / 2 },
    size: { x: RAMP_WIDTH, y: RAMP_TOP_Y - RAMP_BOTTOM_Y, z: RAMP_BOTTOM_Z - RAMP_TOP_Z },
    difficulty: 2,
    tags: ['downhill', 'speed', 'bank', 'ramp'],
  });

  return (z: number): number => {
    const t = clamp((z - RAMP_TOP_Z) / (RAMP_BOTTOM_Z - RAMP_TOP_Z), 0, 1);
    return yAt(t);
  };
}

// ---------------------------------------------------------------------------
// Buildings / windows / awnings
// ---------------------------------------------------------------------------

interface WindowSpot {
  x: number;
  y: number;
  z: number;
  rotY: number;
  color: THREE.Color;
}

const WINDOW_COLORS = ['#f7dfb2', '#9fd3dd', '#f2b57c', '#e9a37e', '#cfe6d9'] as const;

interface BuildingOptions {
  id: string;
  label: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  facing: Facing;
  body: string;
  trim: string;
  roof?: string;
  rows: number;
  cols: number;
  windowStartY?: number;
  windowStepY?: number;
  windowW?: number;
  windowH?: number;
  doorOffset?: number;
  awning?: { a: string; b: string; depth?: number; y?: number };
  balconies?: boolean;
  neonStrips?: boolean;
  sign?: {
    draw: DrawFn;
    width: number;
    height: number;
    y: number;
    neon?: boolean;
    backToBack?: boolean;
  };
  extraSign?: {
    draw: DrawFn;
    width: number;
    height: number;
    y: number;
    offset: number;
    facing?: Facing;
    neon?: boolean;
  };
}

interface FacadePoint {
  x: number;
  z: number;
  rotY: number;
  normalX: number;
  normalZ: number;
  widthAlong: number;
}

function facadePoint(o: { x: number; z: number; w: number; d: number; facing: Facing }, offset = 0): FacadePoint {
  const rotY = FACING_YAW[o.facing];
  switch (o.facing) {
    case 'east':
      return { x: o.x + o.w / 2 + 0.04 + offset, z: o.z, rotY, normalX: 1, normalZ: 0, widthAlong: o.d };
    case 'west':
      return { x: o.x - o.w / 2 - 0.04 - offset, z: o.z, rotY, normalX: -1, normalZ: 0, widthAlong: o.d };
    case 'south':
      return { x: o.x, z: o.z + o.d / 2 + 0.04 + offset, rotY, normalX: 0, normalZ: 1, widthAlong: o.w };
    default:
      return { x: o.x, z: o.z - o.d / 2 - 0.04 - offset, rotY, normalX: 0, normalZ: -1, widthAlong: o.w };
  }
}

function addBuilding(kit: DistrictKit, state: BuildState, o: BuildingOptions): void {
  kit.box({
    id: `${o.id}:body`,
    w: o.w,
    h: o.h,
    d: o.d,
    x: o.x,
    y: DECK_Y,
    z: o.z,
    material: paint(o.body),
    surface: 'brick',
    tag: 'building',
  });

  const roofColor = o.roof ?? PAL.dusk;
  // cornice / roof trim
  kit.box({
    id: `${o.id}:cornice`,
    w: o.w + 0.5,
    h: 0.32,
    d: o.d + 0.5,
    x: o.x,
    z: o.z,
    centerY: DECK_Y + o.h + 0.16,
    material: paint(roofColor),
    collide: false,
    castShadow: true,
  });

  // plinth (instanced globally with the other building plinths)
  state.plinths.push(matrixAt(o.x, DECK_Y + 0.17, o.z, o.w + 0.18, 0.34, o.d + 0.18));

  const front = facadePoint(o);
  const doorOffset = o.doorOffset ?? 0;

  // door (a painted timber slab just proud of the facade)
  if (o.facing === 'east' || o.facing === 'west') {
    kit.box({
      id: `${o.id}:door`,
      w: 0.12,
      h: 2.45,
      d: 1.5,
      x: front.x,
      y: DECK_Y,
      z: o.z + doorOffset,
      material: materials.woodDark,
      collide: false,
      castShadow: false,
    });
  } else {
    kit.box({
      id: `${o.id}:door`,
      w: 1.5,
      h: 2.45,
      d: 0.12,
      x: o.x + doorOffset,
      y: DECK_Y,
      z: front.z,
      material: materials.woodDark,
      collide: false,
      castShadow: false,
    });
  }

  // shop windows
  const rows = Math.max(1, o.rows);
  const cols = Math.max(1, o.cols);
  const stepA = front.widthAlong / (cols + 1);
  const startY = o.windowStartY ?? 2.25;
  const stepY = o.windowStepY ?? 1.55;
  const winW = o.windowW ?? 1.15;
  const winH = o.windowH ?? 1.35;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const along = -front.widthAlong / 2 + stepA * (c + 1);
      let wx = o.x;
      let wz = o.z;
      if (o.facing === 'east' || o.facing === 'west') wz = o.z + along;
      else wx = o.x + along;
      const color = new THREE.Color(WINDOW_COLORS[(r * cols + c + o.id.length) % WINDOW_COLORS.length]);
      state.windowSpots.push({
        x: wx,
        y: DECK_Y + startY + r * stepY,
        z: wz,
        rotY: front.rotY,
        color,
      });
      // window sill + shutters: six tiny painted blocks per opening would add
      // draw calls, so the sill is one thin box per building row instead.
      void winW;
      void winH;
    }
  }

  // painted sill band under the lowest window row
  for (let r = 0; r < Math.min(1, rows); r++) {
    const y = DECK_Y + startY + r * stepY - 0.78;
    if (o.facing === 'east' || o.facing === 'west') {
      kit.box({
        id: `${o.id}:sill:${r}`,
        w: 0.18,
        h: 0.1,
        d: front.widthAlong * 0.82,
        x: front.x + front.normalX * 0.01,
        z: o.z,
        centerY: y,
        material: paint(o.trim),
        collide: false,
        castShadow: false,
      });
    } else {
      kit.box({
        id: `${o.id}:sill:${r}`,
        w: front.widthAlong * 0.82,
        h: 0.1,
        d: 0.18,
        x: o.x,
        z: front.z + front.normalZ * 0.01,
        centerY: y,
        material: paint(o.trim),
        collide: false,
        castShadow: false,
      });
    }
  }

  if (o.awning) {
    const depth = o.awning.depth ?? 1.8;
    const ay = o.awning.y ?? 3.35;
    const mat = makeAwningMaterial(o.awning.a, o.awning.b);
    const mesh = new THREE.Mesh(unitBox, mat);
    if (o.facing === 'east' || o.facing === 'west') {
      mesh.scale.set(depth, 0.08, front.widthAlong * 0.78);
      mesh.position.set(front.x + front.normalX * (depth / 2), DECK_Y + ay, o.z);
      mesh.rotation.z = front.normalX > 0 ? -0.2 : 0.2;
    } else {
      mesh.scale.set(front.widthAlong * 0.78, 0.08, depth);
      mesh.position.set(o.x, DECK_Y + ay, front.z + front.normalZ * (depth / 2));
      mesh.rotation.x = front.normalZ > 0 ? 0.2 : -0.2;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    kit.root.add(mesh);
  }

  if (o.sign) {
    addSign(kit, {
      draw: o.sign.draw,
      width: o.sign.width,
      height: o.sign.height,
      x: front.x + front.normalX * 0.09,
      y: DECK_Y + o.sign.y,
      z: front.z + front.normalZ * 0.09,
      rotY: front.rotY,
      background: o.trim,
      neon: o.sign.neon,
      backToBack: o.sign.backToBack,
    });
  }

  if (o.extraSign) {
    const f = o.facing;
    const signFront = facadePoint(o, 0.12);
    const along = o.extraSign.offset;
    const sx = f === 'east' || f === 'west' ? signFront.x : o.x + along;
    const sz = f === 'east' || f === 'west' ? o.z + along : signFront.z;
    addSign(kit, {
      draw: o.extraSign.draw,
      width: o.extraSign.width,
      height: o.extraSign.height,
      x: sx,
      y: DECK_Y + o.extraSign.y,
      z: sz,
      rotY: signFront.rotY,
      background: o.trim,
      neon: o.extraSign.neon,
    });
  }

  if (o.neonStrips) {
    for (const [yy, zz, mat] of [
      [DECK_Y + o.h - 0.9, 0, neon('#ff3d8e', 1.8)],
      [DECK_Y + 3.1, 0, neon('#33e6f2', 1.6)],
    ] as const) {
      const strip = new THREE.Mesh(unitBox, mat);
      strip.scale.set(0.09, 0.09, o.d * 0.75);
      strip.position.set(front.x + front.normalX * 0.1, yy, o.z + zz);
      kit.root.add(strip);
    }
  }

  if (o.balconies) {
    for (let r = 0; r < 3; r++) {
      const yy = DECK_Y + 3.2 + r * 1.75;
      const slab = new THREE.Mesh(unitBox, paint(o.trim, 0.75, 0.02));
      slab.scale.set(1.25, 0.12, o.d * 0.9);
      slab.position.set(front.x + front.normalX * 0.65, yy, o.z);
      slab.castShadow = true;
      slab.receiveShadow = true;
      kit.root.add(slab);
      const rail = new THREE.Mesh(unitBox, materials.brushedSteel);
      rail.scale.set(0.06, 0.06, o.d * 0.88);
      rail.position.set(front.x + front.normalX * 1.24, yy + 0.95, o.z);
      rail.castShadow = true;
      kit.root.add(rail);
      for (let k = 0; k < 4; k++) {
        const post = new THREE.Mesh(unitBox, materials.brushedSteel);
        post.scale.set(0.05, 0.95, 0.05);
        post.position.set(
          front.x + front.normalX * 1.24,
          yy + 0.47,
          o.z - o.d * 0.4 + (o.d * 0.8 * k) / 3,
        );
        kit.root.add(post);
      }
    }
  }

  kit.obstacles.push({
    id: o.id,
    districtId: DISTRICT,
    type: 'building',
    label: o.label,
    position: { x: o.x, y: DECK_Y, z: o.z },
    size: { x: o.w, y: o.h, z: o.d },
    rotationY: 0,
    difficulty: 1,
    tags: ['architecture', 'coastal'],
  });
}

const awningCache = new Map<string, THREE.Material>();

function makeAwningMaterial(a: string, b: string): THREE.Material {
  const key = `${a}:${b}`;
  const hit = awningCache.get(key);
  if (hit) return hit;
  const tex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = a;
    ctx.fillRect(0, 0, w, h);
    const stripes = 8;
    ctx.fillStyle = b;
    for (let i = 0; i < stripes; i += 2) {
      ctx.fillRect((i / stripes) * w, 0, (w / stripes) * 0.86, h);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(0, 0, w, h * 0.2);
    ctx.strokeStyle = 'rgba(30,30,30,0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }, 256, 128);
  let mat: THREE.Material;
  if (tex) {
    repeatTexture(tex, 3, 1);
    mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.78,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });
  } else {
    mat = paint(a, 0.8, 0.02);
  }
  awningCache.set(key, mat);
  return mat;
}

// ---------------------------------------------------------------------------
// Small props
// ---------------------------------------------------------------------------

function addPlanter(
  kit: DistrictKit,
  state: BuildState,
  x: number,
  z: number,
  opts: { id: string; label: string; grind?: boolean; palm?: boolean } = { id: 'planter', label: 'Planter' },
): void {
  const size = 1.35;
  const h = 0.55;
  kit.box({
    id: `${opts.id}:pot`,
    w: size,
    h,
    d: size,
    x,
    y: DECK_Y,
    z,
    material: materials.terracotta,
    surface: 'brick',
    tag: 'obstacle',
  });
  state.planterCaps.push(matrixAt(x, DECK_Y + h + 0.035, z, size + 0.08, 0.07, size + 0.08));
  state.planterShrubsA.push(matrixAt(x, DECK_Y + h + 0.5, z, 1, 0.9, 1));
  state.planterShrubsB.push(matrixAt(x + 0.28, DECK_Y + h + 0.35, z - 0.22, 0.7, 0.75, 0.7));
  if (opts.grind) {
    kit.grinds.push({
      id: `${opts.id}:grind`,
      kind: 'ledge',
      start: { x: x - size / 2 + 0.08, y: DECK_Y + h + 0.08, z },
      end: { x: x + size / 2 - 0.08, y: DECK_Y + h + 0.08, z },
      radius: 0.3,
      surface: 'concrete',
      difficulty: 1,
      districtId: DISTRICT,
    });
  }
  kit.obstacles.push({
    id: opts.id,
    districtId: DISTRICT,
    type: 'planter',
    label: opts.label,
    position: { x, y: DECK_Y, z },
    size: { x: size, y: h, z: size },
    difficulty: 1,
    tags: ['ledge', 'planter', 'gap'],
  });
}

function addBench(kit: DistrictKit, state: BuildState, x: number, z: number, rotY: number, id: string, label: string): void {
  state.benchSeatsAndBacks.push(matrixAt(x, 0.46, z, 1.9, 0.09, 0.48, rotY));
  for (const s of [-1, 1]) {
    const lx = Math.cos(rotY) * s * 0.72;
    const lz = -Math.sin(rotY) * s * 0.72;
    state.benchLegs.push(matrixAt(x + lx, 0.24, z + lz, 0.08, 0.44, 0.4, rotY));
  }
  const bx = Math.sin(rotY) * 0.25;
  const bz = Math.cos(rotY) * 0.25;
  state.benchSeatsAndBacks.push(matrixAt(x + bx, 0.7, z + bz, 1.9, 0.5, 0.08, rotY));
  kit.colliders.push({
    id: `${id}:col`,
    shape: 'cuboid',
    surface: 'wood',
    position: { x, y: 0.48, z },
    rotation: eulerQuat(0, rotY, 0),
    halfExtents: { x: 1.0, y: 0.48, z: 0.32 },
    tag: 'bench',
  });
  kit.obstacles.push({
    id,
    districtId: DISTRICT,
    type: 'bench',
    label,
    position: { x, y: DECK_Y, z },
    size: { x: 2.0, y: 0.9, z: 0.6 },
    rotationY: rotY,
    difficulty: 1,
    tags: ['bench', 'seating'],
  });
}

function addTrashCan(kit: DistrictKit, x: number, z: number): void {
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.85, 10), materials.teal);
  can.position.set(x, 0.445, z);
  can.castShadow = true;
  can.receiveShadow = true;
  kit.root.add(can);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.08, 10), materials.steelDark);
  lid.position.set(x, 0.91, z);
  lid.castShadow = true;
  kit.root.add(lid);
  kit.colliders.push({
    id: `waterfront:trash:${x.toFixed(1)}:${z.toFixed(1)}`,
    shape: 'cylinder',
    surface: 'metal',
    position: { x, y: 0.45, z },
    radius: 0.32,
    halfHeight: 0.45,
    tag: 'prop',
  });
}

function addBollard(kit: DistrictKit, x: number, z: number): void {
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.95, 8), materials.teal);
  b.position.set(x, 0.495, z);
  b.castShadow = true;
  b.receiveShadow = true;
  kit.root.add(b);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 5), materials.brushedSteel);
  cap.position.set(x, 0.97, z);
  cap.castShadow = true;
  kit.root.add(cap);
  kit.colliders.push({
    id: `waterfront:bollard:${x.toFixed(1)}`,
    shape: 'cylinder',
    surface: 'metal',
    position: { x, y: 0.5, z },
    radius: 0.2,
    halfHeight: 0.5,
    tag: 'prop',
  });
}

function addPalm(state: BuildState, x: number, z: number, height: number, scale: number, seed: number): void {
  state.palmTrunks.push(matrixAt(x, DECK_Y + height / 2, z, scale, height, scale));
  state.palmCrowns.push(matrixAt(
    x + Math.sin(seed) * 0.15 * scale,
    DECK_Y + height,
    z + Math.cos(seed) * 0.15 * scale,
    scale * (1.9 + (seed - Math.floor(seed)) * 0.4),
    scale * (1.8 + (seed * 0.7 - Math.floor(seed * 0.7)) * 0.5),
    scale * (1.9 + (seed * 0.3 - Math.floor(seed * 0.3)) * 0.4),
    seed,
  ));
}

// ---------------------------------------------------------------------------
// Ocean / skyline dressing
// ---------------------------------------------------------------------------

function buildOcean(kit: DistrictKit, state: BuildState): void {
  const waterTex = makeCanvasTexture(drawOcean, 1024, 1024);
  let waterMat: THREE.Material;
  if (waterTex) {
    waterMat = new THREE.MeshBasicMaterial({ map: waterTex, toneMapped: true });
  } else {
    waterMat = new THREE.MeshStandardMaterial({
      color: PAL.deepTeal,
      roughness: 0.18,
      metalness: 0.2,
    });
  }
  const ocean = new THREE.Mesh(unitPlane, waterMat);
  ocean.scale.set(268, 178, 1);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(0, -0.03, SEAWALL_Z + 89);
  ocean.receiveShadow = false;
  ocean.name = 'waterfront:ocean';
  kit.root.add(ocean);

  // additive static sun-glitter path (node-safe: skipped when canvas is absent)
  const glitterTex = makeCanvasTexture(drawSunGlitter, 512, 1024);
  if (glitterTex) {
    const glitterMat = new THREE.MeshBasicMaterial({
      map: glitterTex,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: true,
    });
    const glitter = new THREE.Mesh(unitPlane, glitterMat);
    glitter.scale.set(80, 160, 1);
    glitter.rotation.x = -Math.PI / 2;
    glitter.position.set(-8, -0.02, 118);
    glitter.name = 'waterfront:sun-glitter';
    kit.root.add(glitter);
  }

  // horizon haze band above the sea (fakes atmospheric perspective cheaply)
  const hazeMat = new THREE.MeshBasicMaterial({
    color: 0xf5c59c,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const haze = new THREE.Mesh(unitPlane, hazeMat);
  haze.scale.set(268, 9, 1);
  haze.position.set(0, 3.2, 199);
  haze.rotation.y = Math.PI;
  haze.name = 'waterfront:ocean-haze';
  kit.root.add(haze);

  // distant headlands
  const islandMat = new THREE.MeshStandardMaterial({
    color: 0x4c6975,
    roughness: 1,
    metalness: 0,
  });
  const islandMatFar = new THREE.MeshStandardMaterial({
    color: 0x6f8790,
    roughness: 1,
    metalness: 0,
  });
  const headlands: [number, number, number, number, boolean][] = [
    [-98, 168, 68, 18, false],
    [88, 176, 54, 14, true],
  ];
  for (const [x, z, width, h, far] of headlands) {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(width / 2, h, 5 + (h % 3), 1),
      far ? islandMatFar : islandMat,
    );
    cone.position.set(x, h / 2 - 0.2, z);
    cone.rotation.y = x * 0.17;
    cone.scale.z = 0.42;
    kit.root.add(cone);
  }

  // distant lighthouse silhouette
  const lighthouseMat = new THREE.MeshStandardMaterial({ color: 0xf0d6b4, roughness: 0.85 });
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.5, 9, 8), lighthouseMat);
  tower.position.set(109, 7.8, 178);
  kit.root.add(tower);
  const lampRoom = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.1, 8), neon('#ffd7a0', 0.6));
  lampRoom.position.set(109, 12.6, 178);
  kit.root.add(lampRoom);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.1, 8), paint(PAL.dusk));
  cap.position.set(109, 13.8, 178);
  kit.root.add(cap);

  // sailboats
  const sailMat = new THREE.MeshStandardMaterial({
    color: 0xf8ead1,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const hullMat = paint(PAL.dusk, 0.7, 0.03);
  const boats: [number, number, number, number][] = [
    [-42, 59, 0.35, 1.0],
    [28, 78, -0.3, 1.3],
  ];
  for (const [x, z, rot, scale] of boats) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(unitBox, hullMat);
    hull.scale.set(2.6 * scale, 0.28 * scale, 0.8 * scale);
    hull.position.y = 0.1 * scale;
    g.add(hull);
    const sailGeo = new THREE.BufferGeometry();
    sailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0.15, 0,
      0, 3.1, 0,
      1.4, 0.35, 0,
    ]), 3));
    sailGeo.setIndex([0, 1, 2]);
    sailGeo.computeVertexNormals();
    const sail = new THREE.Mesh(sailGeo, sailMat);
    sail.scale.setScalar(scale);
    sail.position.x = -0.2;
    g.add(sail);
    g.position.set(x, -0.05, z);
    g.rotation.y = rot;
    kit.root.add(g);
  }

  // buoys (one instanced mesh)
  for (const [x, z] of [[-18, 44], [22, 52], [-6, 68], [52, 48], [-58, 58]] as const) {
    state.buoys.push(matrixAt(x, 0.12, z, 0.42, 0.42, 0.42));
  }
  // one tall channel marker
  const marker = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.35, 3.4, 8), paint(PAL.teal, 0.7, 0.03));
  marker.position.set(-24, 1.6, 46);
  kit.root.add(marker);
  const markerTop = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.7, 8), paint(PAL.marigold));
  markerTop.position.set(-24, 3.6, 46);
  kit.root.add(markerTop);

  // seagulls — one cheap line mesh for the whole flock
  const gullPos: number[] = [];
  const gulls: [number, number, number, number][] = [
    [-60, 12, 40, 1.2], [-45, 10, 58, 0.9], [-12, 14, 46, 1.5],
    [8, 11, 64, 1.0], [36, 15, 48, 1.3], [52, 9, 70, 0.8],
    [-22, 18, 84, 0.7], [18, 16, 92, 0.6],
  ];
  for (const [x, y, z, s] of gulls) {
    gullPos.push(x - 1.2 * s, y, z, x, y + 0.25 * s, z + 0.1);
    gullPos.push(x, y + 0.25 * s, z + 0.1, x + 1.2 * s, y, z);
  }
  const gullGeo = new THREE.BufferGeometry();
  gullGeo.setAttribute('position', new THREE.Float32BufferAttribute(gullPos, 3));
  const gullMat = new THREE.LineBasicMaterial({ color: 0xf6efe2 });
  const flock = new THREE.LineSegments(gullGeo, gullMat);
  flock.name = 'waterfront:seagulls';
  kit.root.add(flock);
}

// ---------------------------------------------------------------------------
// Seawall + ocean barrier
// ---------------------------------------------------------------------------

function buildSeawall(kit: DistrictKit, state: BuildState): void {
  // Low teal concrete plinth with a tall open metal railing: keeps the ocean
  // visible from eye level while the collider remains a solid 1.35 m barrier.
  for (const [id, from, to] of [
    ['west', -45, -PIER_HALF],
    ['east', PIER_HALF, 45],
  ] as const) {
    const len = to - from;
    const cx = (from + to) / 2;
    kit.box({
      id: `waterfront:seawall:${id}`,
      w: len,
      h: 0.58,
      d: 0.62,
      x: cx,
      y: -0.08,
      z: SEAWALL_Z,
      material: paint(PAL.teal, 0.78, 0.03),
      surface: 'concrete',
      tag: 'ocean-barrier',
      castShadow: true,
    });
    kit.box({
      id: `waterfront:seawall-cap:${id}`,
      w: len,
      h: 0.08,
      d: 0.75,
      x: cx,
      z: SEAWALL_Z,
      centerY: DECK_Y + 0.52,
      material: materials.cream,
      collide: false,
      castShadow: false,
    });
    addGuardRail(kit, state, {
      id: `waterfront:seawall-rail:${id}`,
      label: 'Seawall railing',
      x1: from,
      z1: SEAWALL_Z,
      surfaceY1: DECK_Y + 0.48,
      x2: to,
      z2: SEAWALL_Z,
      surfaceY2: DECK_Y + 0.48,
      height: 0.85,
      radius: 0.028,
      pickets: true,
      midBar: false,
      grind: false,
      tag: 'ocean-barrier',
      color: paint(PAL.deepTeal, 0.55, 0.28),
      obstacle: false,
    });
  }

  // Invisible jump-out insurance: a 4 m thin boundary just outside the visible
  // railings. Flat-ground jumps can never reach it; it only catches a rider who
  // launches from a grind rail or ledge and would otherwise land on the (invisible)
  // global ground plane over the water. This is an intentional world bound, not
  // a play-lane collider.
  const safetyTag = 'ocean-safety';
  const addSafety = (id: string, x: number, z: number, w: number, d: number): void => {
    kit.colliders.push({
      id: `waterfront:ocean-safety:${id}`,
      shape: 'cuboid',
      surface: 'concrete',
      position: { x, y: (DECK_Y + 4.0) / 2, z },
      halfExtents: { x: w / 2, y: (4.0 - DECK_Y) / 2, z: d / 2 },
      tag: safetyTag,
    });
  };
  addSafety('west', -25.1, SEAWALL_Z + 0.34, 39.8, 0.12);
  addSafety('east', 25.1, SEAWALL_Z + 0.34, 39.8, 0.12);
  addSafety('pier-west', -PIER_HALF - 0.14, 34.0, 0.12, 3.2);
  addSafety('pier-east', PIER_HALF + 0.14, 34.0, 0.12, 3.2);
  addSafety('pier-end', 0, PIER_Z1 + 0.18, PIER_HALF * 2 + 0.28, 0.12);

  // Painted "no diving" sign, an original coastal detail.
  addSign(kit, {
    draw: (ctx, w, h) => {
      paintBoard(ctx, w, h, PAL.cream, PAL.coral, 8);
      signText(ctx, 'NO DIVING', w * 0.5, h * 0.36, h * 0.3, PAL.coral);
      signText(ctx, 'SKATE THE WALL · NOT THE WATER', w * 0.5, h * 0.68, h * 0.085, PAL.dusk, '700');
      signText(ctx, 'CORAL BAY PARKS', w * 0.5, h * 0.85, h * 0.065, PAL.teal, '600');
    },
    width: 2.6,
    height: 0.9,
    x: -9.5,
    y: 1.0,
    z: SEAWALL_Z - 0.38,
    facing: 'north',
    background: PAL.cream,
  });

  // Continuous lower ledge in front of the wall: a seaside grind line.
  // West side sits under the long seaside handrail; east side leaves the
  // downhill run-out completely clear.
  kit.ledge({
    id: 'waterfront:seawall-ledge-west',
    label: 'Seawall ledge (west)',
    x: -28,
    z: 30.7,
    length: 26,
    width: 0.9,
    height: 0.56,
    baseY: DECK_Y,
    rotationY: Math.PI / 2,
    material: materials.woodDark,
    surface: 'wood',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });
  kit.ledge({
    id: 'waterfront:seawall-ledge-east',
    label: 'Seawall ledge (east)',
    x: 35,
    z: 30.7,
    length: 12,
    width: 0.9,
    height: 0.56,
    baseY: DECK_Y,
    rotationY: Math.PI / 2,
    material: materials.woodDark,
    surface: 'wood',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });
}

// ---------------------------------------------------------------------------
// Pier
// ---------------------------------------------------------------------------

function buildPier(kit: DistrictKit, state: BuildState, mat: DeckMaterials): void {
  const length = PIER_Z1 - PIER_Z0;
  const centerZ = (PIER_Z0 + PIER_Z1) / 2;

  // Main deck visual: wood planks, laid 1 mm above the boardwalk at the root
  // and 0.02 above the base at the over-water section.
  const deck = new THREE.Mesh(unitPlane, mat.pier);
  deck.scale.set(PIER_HALF * 2, length, 1);
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(0, DECK_Y + 0.003, centerZ);
  deck.receiveShadow = true;
  deck.name = 'waterfront:pier:deck';
  kit.root.add(deck);

  // deck edge trim
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:pier:trim:${side}`,
      w: 0.16,
      h: 0.18,
      d: length,
      x: side * (PIER_HALF - 0.08),
      y: DECK_Y - 0.02,
      z: centerZ,
      material: materials.woodDark,
      collide: false,
      castShadow: false,
    });
  }

  // rideable pier deck over the water (boardwalk deck covers z < 32.4)
  deckCollider(kit, 'waterfront:pier:deck-col', 0, (SEAWALL_Z + PIER_Z1) / 2, PIER_HALF * 2, PIER_Z1 - SEAWALL_Z, 'wood', 'pier:deck');

  // pilings (instanced, mostly hidden by the deck until you reach the end)
  for (let z = PIER_Z0 + 1.2; z <= PIER_Z1 + 0.4; z += 2.4) {
    for (const side of [-1, 1]) {
      state.pilings.push(matrixAt(side * (PIER_HALF - 0.18), -0.52, z, 0.19, 1.0, 0.19));
    }
  }
  // cross beams under the over-water section
  for (const z of [SEAWALL_Z + 0.9, 34.4]) {
    kit.box({
      id: `waterfront:pier:beam:${z.toFixed(1)}`,
      w: PIER_HALF * 2 - 0.3,
      h: 0.18,
      d: 0.22,
      x: 0,
      y: -0.32,
      z,
      material: materials.woodDark,
      collide: false,
      castShadow: false,
    });
  }

  // side railings: open metal, continuous collider, grindable top rail
  for (const side of [-1, 1]) {
    addGuardRail(kit, state, {
      id: `waterfront:pier-rail:${side < 0 ? 'west' : 'east'}`,
      label: `Pier railing (${side < 0 ? 'west' : 'east'})`,
      x1: side * (PIER_HALF - 0.1),
      z1: PIER_Z0,
      surfaceY1: DECK_Y,
      x2: side * (PIER_HALF - 0.1),
      z2: PIER_Z1,
      surfaceY2: DECK_Y,
      height: 1.15,
      radius: 0.034,
      pickets: true,
      midBar: true,
      grind: true,
      difficulty: 2,
      tag: 'ocean-barrier',
      obstacle: true,
    });
  }

  // end railing — the final ocean stop
  addGuardRail(kit, state, {
    id: 'waterfront:pier-end-rail',
    label: 'Pier end railing',
    x1: -PIER_HALF + 0.1,
    z1: PIER_Z1,
    surfaceY1: DECK_Y,
    x2: PIER_HALF - 0.1,
    z2: PIER_Z1,
    surfaceY2: DECK_Y,
    height: 1.15,
    radius: 0.034,
    pickets: true,
    midBar: true,
    grind: true,
    difficulty: 2,
    tag: 'ocean-barrier',
    obstacle: true,
  });

  // pier entry arch: sign is high enough to leave the deck open
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:pier-arch:post:${side}`,
      w: 0.38,
      h: 5.4,
      d: 0.38,
      x: side * 6.1,
      y: DECK_Y,
      z: 13.65,
      material: paint(PAL.dusk, 0.7, 0.1),
      surface: 'metal',
      tag: 'arch',
    });
  }
  kit.box({
    id: 'waterfront:pier-arch:beam',
    w: 12.6,
    h: 0.34,
    d: 0.42,
    x: 0,
    z: 13.65,
    centerY: DECK_Y + 5.0,
    material: paint(PAL.dusk, 0.7, 0.1),
    collide: false,
    castShadow: true,
  });
  addSign(kit, {
    draw: drawPierSign,
    width: 10.4,
    height: 2.2,
    x: 0,
    y: DECK_Y + 4.35,
    z: 13.42,
    facing: 'north',
    background: PAL.cream,
    backToBack: true,
  });
  addSign(kit, {
    draw: drawSunsetPointSign,
    width: 2.9,
    height: 0.9,
    x: -3.0,
    y: DECK_Y + 2.85,
    z: PIER_Z1 + 0.08,
    facing: 'north',
    background: PAL.dusk,
  });
  // sign posts behind the end railing (outside the reachable deck)
  for (const px of [-4.2, -1.8]) {
    const p = new THREE.Mesh(unitBox, materials.steelDark);
    p.scale.set(0.08, 3.4, 0.08);
    p.position.set(px, DECK_Y + 1.7, PIER_Z1 + 0.2);
    kit.root.add(p);
  }

  // pier flat bar (west lane)
  kit.rail({
    id: 'waterfront:pier-flat-bar',
    label: 'Pier flat bar',
    x1: -3.05,
    z1: 17.5,
    x2: -3.05,
    z2: 23.5,
    y1: 0.62,
    y2: 0.62,
    radius: 0.035,
    groundY: DECK_Y,
    posts: false,
    material: materials.brushedSteel,
    surface: 'metal',
    difficulty: 1,
  });
  addRailPosts(state, -3.05, 17.5, 0.62, -3.05, 23.5, 0.62, () => DECK_Y, 2.0, 0.03);
  addBench(kit, state, 3.65, 20.8, Math.PI / 2, 'waterfront:pier-bench', 'Pier bench');
  addTrashCan(kit, 4.3, 18.2);

  // pier funbox: wedge up -> 3.4 m wide box -> wedge down
  const boxTop = DECK_Y + 0.87;
  kit.box({
    id: 'waterfront:pier-funbox:box',
    w: 3.4,
    h: 0.87,
    d: 2.2,
    x: 0,
    y: DECK_Y,
    z: 25.8,
    material: materials.woodDark,
    surface: 'wood',
    tag: 'funbox',
    castShadow: true,
    obstacle: {
      type: 'funbox',
      label: 'Pier funbox',
      difficulty: 1,
      tags: ['funbox', 'pier', 'transition'],
    },
  });
  addWedge(kit, {
    id: 'waterfront:pier-funbox:up',
    x: 0,
    width: 3.4,
    zLow: 22.9,
    zHigh: 24.7,
    yLow: DECK_Y,
    yHigh: boxTop,
    topMaterial: mat.pier,
    sideMaterial: paint(PAL.coral, 0.72, 0.03),
    tag: 'funbox-ramp',
  });
  addWedge(kit, {
    id: 'waterfront:pier-funbox:down',
    x: 0,
    width: 3.4,
    zLow: 26.9,
    zHigh: 28.7,
    yLow: boxTop,
    yHigh: DECK_Y,
    topMaterial: mat.pier,
    sideMaterial: paint(PAL.teal, 0.72, 0.03),
    tag: 'funbox-ramp',
  });
  // metal box edges (visual) + grind lines
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:pier-funbox:edge:${side}`,
      w: 0.08,
      h: 0.05,
      d: 2.2,
      x: side * 1.7,
      z: 25.8,
      centerY: boxTop + 0.02,
      material: materials.coping,
      collide: false,
      castShadow: false,
    });
    kit.grinds.push({
      id: `waterfront:pier-funbox:grind:${side}`,
      kind: 'ledge',
      start: { x: side * 1.7, y: boxTop + 0.04, z: 24.7 },
      end: { x: side * 1.7, y: boxTop + 0.04, z: 26.9 },
      radius: 0.32,
      surface: 'metal',
      difficulty: 2,
      districtId: DISTRICT,
    });
    kit.obstacles.push({
      id: `waterfront:pier-funbox-edge:${side}`,
      districtId: DISTRICT,
      type: 'ledge',
      label: 'Pier funbox edge',
      position: { x: side * 1.7, y: boxTop, z: 25.8 },
      size: { x: 0.08, y: 0.05, z: 2.2 },
      difficulty: 2,
      tags: ['grind', 'ledge', 'pier'],
    });
  }

  // small end kiosk on the east side of the end platform
  kit.box({
    id: 'waterfront:pier-kiosk:body',
    w: 2.4,
    h: 2.35,
    d: 2.1,
    x: 3.7,
    y: DECK_Y,
    z: 33.6,
    material: paint(PAL.cream, 0.8, 0.01),
    surface: 'wood',
    tag: 'kiosk',
  });
  kit.box({
    id: 'waterfront:pier-kiosk:roof',
    w: 2.9,
    h: 0.16,
    d: 2.6,
    x: 3.7,
    z: 33.6,
    centerY: DECK_Y + 2.43,
    material: paint(PAL.coral, 0.72, 0.02),
    collide: false,
    castShadow: true,
  });
  addSign(kit, {
    draw: drawKioskSign,
    width: 2.25,
    height: 0.82,
    x: 3.7,
    y: DECK_Y + 2.72,
    z: 32.53,
    facing: 'north',
    background: PAL.cream,
  });
  kit.box({
    id: 'waterfront:pier-kiosk:counter',
    w: 2.5,
    h: 0.1,
    d: 0.55,
    x: 3.7,
    z: 32.4,
    centerY: DECK_Y + 1.05,
    material: materials.wood,
    collide: false,
    castShadow: true,
  });
  kit.obstacles.push({
    id: 'waterfront:pier-kiosk',
    districtId: DISTRICT,
    type: 'kiosk',
    label: 'Pier kiosk',
    position: { x: 3.7, y: DECK_Y, z: 33.6 },
    size: { x: 2.4, y: 2.35, z: 2.1 },
    difficulty: 1,
    tags: ['architecture', 'kiosk', 'pier'],
  });

  // telescope at the end, pointing at the sunset
  const tripod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.1, 6), materials.steelDark);
  tripod.position.set(-3.8, DECK_Y + 0.55, 34.55);
  kit.root.add(tripod);
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.72, 10), materials.brushedSteel);
  scope.rotation.x = Math.PI / 2;
  scope.rotation.z = -0.05;
  scope.position.set(-3.8, DECK_Y + 1.08, 34.35);
  scope.castShadow = true;
  kit.root.add(scope);
  kit.colliders.push({
    id: 'waterfront:telescope',
    shape: 'cylinder',
    surface: 'metal',
    position: { x: -3.8, y: DECK_Y + 0.55, z: 34.55 },
    radius: 0.28,
    halfHeight: 0.55,
    tag: 'prop',
  });

  // life ring on the west railing post near the entry
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.08, 6, 12), paint(PAL.coral, 0.7, 0.02));
  ring.position.set(-PIER_HALF + 0.2, DECK_Y + 0.75, 15.6);
  ring.rotation.y = Math.PI / 2;
  ring.castShadow = true;
  kit.root.add(ring);
}

// ---------------------------------------------------------------------------
// Downhill sprint + raised deck
// ---------------------------------------------------------------------------

function buildDownhill(kit: DistrictKit, state: BuildState, mat: DeckMaterials): void {
  const surfaceAt = buildSpeedRamp(kit, mat);

  // raised deck / launch platform
  kit.box({
    id: 'waterfront:top-deck',
    w: PLATFORM_MAX_X - PLATFORM_MIN_X,
    h: RAMP_TOP_Y - DECK_Y,
    d: PLATFORM_MAX_Z - PLATFORM_MIN_Z,
    x: (PLATFORM_MIN_X + PLATFORM_MAX_X) / 2,
    y: DECK_Y,
    z: (PLATFORM_MIN_Z + PLATFORM_MAX_Z) / 2,
    material: paint(PAL.deepTeal, 0.78, 0.03),
    surface: 'wood',
    tag: 'platform',
    castShadow: true,
  });
  addGroundPlane(
    kit,
    PLATFORM_MAX_X - PLATFORM_MIN_X - 0.1,
    PLATFORM_MAX_Z - PLATFORM_MIN_Z - 0.1,
    (PLATFORM_MIN_X + PLATFORM_MAX_X) / 2,
    (PLATFORM_MIN_Z + PLATFORM_MAX_Z) / 2,
    RAMP_TOP_Y + 0.004,
    mat.upperDeck,
    'waterfront:top-deck:planks',
  );
  // fascia
  for (const [id, x, z, w, d] of [
    ['north', (PLATFORM_MIN_X + PLATFORM_MAX_X) / 2, PLATFORM_MIN_Z, PLATFORM_MAX_X - PLATFORM_MIN_X + 0.3, 0.22],
    ['east', PLATFORM_MAX_X, (PLATFORM_MIN_Z + PLATFORM_MAX_Z) / 2, 0.22, PLATFORM_MAX_Z - PLATFORM_MIN_Z],
    ['south', (PLATFORM_MIN_X + PLATFORM_MAX_X) / 2, PLATFORM_MAX_Z, PLATFORM_MAX_X - PLATFORM_MIN_X, 0.22],
  ] as const) {
    kit.box({
      id: `waterfront:top-deck:fascia:${id}`,
      w,
      h: 0.22,
      d,
      x,
      z,
      centerY: RAMP_TOP_Y - (id === 'south' ? 0.27 : 0.08),
      material: paint(PAL.coral, 0.72, 0.02),
      collide: false,
      castShadow: true,
    });
  }
  // visible support columns only in the open bays (never in the ramp mouths)
  for (const x of [18.0, 29.3, 30.7, 37.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, RAMP_TOP_Y - DECK_Y, 8), materials.woodDark);
    post.position.set(x, DECK_Y + (RAMP_TOP_Y - DECK_Y) / 2, PLATFORM_MAX_Z - 0.15);
    post.castShadow = true;
    kit.root.add(post);
  }
  // murals in the visible gaps under the deck
  addMuralPanel(kit, -1, 18.1, PLATFORM_MAX_Z + 0.02, 1.6, 1.7, 0.45);
  addMuralPanel(kit, 1, 29.9, PLATFORM_MAX_Z + 0.02, 3.0, 1.7, 0.45);
  addMuralPanel(kit, -1, 37.25, PLATFORM_MAX_Z + 0.02, 1.3, 1.5, 0.5);
  // north and west faces are big visible silhouettes from the gate/boardwalk
  addMuralPanel(kit, 1, 27.4, PLATFORM_MIN_Z - 0.02, 6.4, 1.75, 0.4);
  const westMural = new THREE.Mesh(unitBox, materials.mural);
  westMural.scale.set(0.08, 1.7, 2.0);
  westMural.position.set(PLATFORM_MIN_X - 0.02, 1.25, -29.5);
  westMural.receiveShadow = true;
  kit.root.add(westMural);

  // access bank on the east side, rising north to the platform
  kit.bank({
    id: 'waterfront:access-bank',
    label: 'Top deck access bank',
    x: 34,
    z: -6,
    width: 5,
    length: 22,
    height: RAMP_TOP_Y - DECK_Y,
    baseY: DECK_Y,
    material: paint(PAL.cream, 0.8, 0.02),
    surface: 'concrete',
    profile: 'bank',
    segments: 1,
    rotationY: 0,
  });
  // handrails along the access bank
  for (const side of [-1, 1]) {
    const x = 34 + side * 2.42;
    addGuardRail(kit, state, {
      id: `waterfront:access-rail:${side}`,
      label: 'Access bank handrail',
      x1: x,
      z1: -6,
      surfaceY1: DECK_Y,
      x2: x,
      z2: -28,
      surfaceY2: RAMP_TOP_Y,
      height: 1.0,
      radius: 0.03,
      pickets: true,
      midBar: false,
      grind: false,
      tag: 'railing',
      obstacle: false,
    });
  }

  // downhill edge rails (grindable), mounted just inside the ramp surface
  const railWestX = RAMP_CENTER_X - RAMP_WIDTH / 2 + 0.18;
  const railEastX = RAMP_CENTER_X + RAMP_WIDTH / 2 - 0.18;
  for (const [id, x] of [['west', railWestX], ['east', railEastX]] as const) {
    kit.rail({
      id: `waterfront:downhill-rail:${id}`,
      label: `Downhill rail (${id})`,
      x1: x,
      z1: RAMP_TOP_Z,
      x2: x,
      z2: RAMP_BOTTOM_Z,
      y1: RAMP_TOP_Y + 0.56,
      y2: RAMP_BOTTOM_Y + 0.56,
      radius: 0.035,
      groundY: DECK_Y,
      posts: false,
      material: materials.brushedSteel,
      surface: 'metal',
      difficulty: 2,
    });
    addRailPosts(
      state,
      x,
      RAMP_TOP_Z,
      RAMP_TOP_Y + 0.56,
      x,
      RAMP_BOTTOM_Z,
      RAMP_BOTTOM_Y + 0.56,
      (_t, _x, z) => surfaceAt(z),
      2.8,
      0.03,
    );
  }

  // top deck guardrails; leave the launch edge and the west drop open
  addGuardRail(kit, state, {
    id: 'waterfront:top-deck-rail:north',
    label: 'Top deck railing',
    x1: PLATFORM_MIN_X,
    z1: PLATFORM_MIN_Z + 0.15,
    surfaceY1: RAMP_TOP_Y,
    x2: PLATFORM_MAX_X,
    z2: PLATFORM_MIN_Z + 0.15,
    surfaceY2: RAMP_TOP_Y,
    height: 1.0,
    pickets: true,
    midBar: false,
    grind: false,
    tag: 'railing',
    obstacle: false,
  });
  addGuardRail(kit, state, {
    id: 'waterfront:top-deck-rail:east',
    label: 'Top deck railing',
    x1: PLATFORM_MAX_X - 0.15,
    z1: PLATFORM_MIN_Z,
    surfaceY1: RAMP_TOP_Y,
    x2: PLATFORM_MAX_X - 0.15,
    z2: PLATFORM_MAX_Z,
    surfaceY2: RAMP_TOP_Y,
    height: 1.0,
    pickets: true,
    midBar: false,
    grind: false,
    tag: 'railing',
    obstacle: false,
  });
  for (const [id, x1, x2] of [
    ['south-west', PLATFORM_MIN_X, 19],
    ['south-gap', 28, 31.5],
    ['south-east', 36.5, PLATFORM_MAX_X],
  ] as const) {
    addGuardRail(kit, state, {
      id: `waterfront:top-deck-rail:${id}`,
      label: 'Top deck railing',
      x1,
      z1: PLATFORM_MAX_Z - 0.15,
      surfaceY1: RAMP_TOP_Y,
      x2,
      z2: PLATFORM_MAX_Z - 0.15,
      surfaceY2: RAMP_TOP_Y,
      height: 1.0,
      pickets: true,
      midBar: false,
      grind: false,
      tag: 'railing',
      obstacle: false,
    });
  }
  // west edge has a 4 m drop opening
  for (const [id, z1, z2] of [
    ['north', PLATFORM_MIN_Z, -34],
    ['south', -30, PLATFORM_MAX_Z],
  ] as const) {
    addGuardRail(kit, state, {
      id: `waterfront:top-deck-rail:west-${id}`,
      label: 'Top deck railing',
      x1: PLATFORM_MIN_X + 0.15,
      z1,
      surfaceY1: RAMP_TOP_Y,
      x2: PLATFORM_MIN_X + 0.15,
      z2,
      surfaceY2: RAMP_TOP_Y,
      height: 1.0,
      pickets: true,
      midBar: false,
      grind: false,
      tag: 'railing',
      obstacle: false,
    });
  }
  // small painted launch lip at the drop opening (visual only, no bump)
  kit.box({
    id: 'waterfront:top-deck-drop-lip',
    w: 0.55,
    h: 0.012,
    d: 4,
    x: PLATFORM_MIN_X - 0.15,
    y: RAMP_TOP_Y,
    z: -32,
    material: materials.woodDark,
    surface: 'wood',
    tag: 'drop-lip',
    collide: false,
    castShadow: false,
  });
  kit.obstacles.push({
    id: 'waterfront:top-deck-drop',
    districtId: DISTRICT,
    type: 'drop',
    label: 'Top deck drop-in',
    position: { x: PLATFORM_MIN_X - 0.4, y: RAMP_TOP_Y, z: -32 },
    size: { x: 0.8, y: 2.44, z: 4 },
    difficulty: 2,
    tags: ['drop', 'gap', 'downhill'],
  });
  // painted warning chevrons at the drop lip
  addGroundDecal(kit, PLATFORM_MIN_X + 0.6, RAMP_TOP_Y + 0.008, -32, 1.0, 3.6, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(240,141,98,0.9)';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(0, h * (0.1 + i * 0.23), w, h * 0.08);
    }
  }, 'drop-warning');

  // Sunset Sprint start banner (high enough to read and see the downhill line)
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:sprint-banner:post:${side}`,
      w: 0.22,
      h: 3.9,
      d: 0.22,
      x: RAMP_CENTER_X + side * (RAMP_WIDTH / 2 + 0.28),
      y: RAMP_TOP_Y,
      z: PLATFORM_MAX_Z - 0.3,
      material: materials.steelDark,
      surface: 'metal',
      tag: 'arch',
    });
  }
  addSign(kit, {
    draw: (ctx, w, h) => {
      paintBoard(ctx, w, h, PAL.ink, PAL.marigold, 8);
      signText(ctx, 'SUNSET SPRINT', w * 0.5, h * 0.38, h * 0.38, PAL.marigold);
      signText(ctx, 'DROP IN · 24 M · 18+ M/S', w * 0.5, h * 0.68, h * 0.12, PAL.cream, '700');
      signText(ctx, 'CORAL BAY BOARDWALK', w * 0.5, h * 0.85, h * 0.075, PAL.coral, '700');
    },
    width: 9.4,
    height: 1.5,
    x: RAMP_CENTER_X,
    y: RAMP_TOP_Y + 3.15,
    z: PLATFORM_MAX_Z - 0.34,
    facing: 'north',
    background: PAL.ink,
  });

  // top deck lounge props + viewpoint
  addBench(kit, state, 20.5, -34.6, 0, 'waterfront:top-deck-bench:a', 'Sunset deck bench');
  addBench(kit, state, 24.5, -34.6, 0, 'waterfront:top-deck-bench:b', 'Sunset deck bench');
  addSign(kit, {
    draw: (ctx, w, h) => {
      paintBoard(ctx, w, h, PAL.teal, PAL.marigold, 8);
      signText(ctx, 'SUNSET SPRINT', w * 0.5, h * 0.33, h * 0.27, PAL.cream);
      signText(ctx, 'LOOK LEFT  →  OCEAN', w * 0.5, h * 0.63, h * 0.15, PAL.marigold, '700');
      signText(ctx, 'TAKE THE RAIL · HOLD F', w * 0.5, h * 0.83, h * 0.1, PAL.cream, '600');
    },
    width: 4.2,
    height: 1.2,
    x: 33.5,
    y: RAMP_TOP_Y + 2.15,
    z: -28.3,
    facing: 'north',
    background: PAL.teal,
  });
}

// ---------------------------------------------------------------------------
// Rails, ledges, features on the promenade
// ---------------------------------------------------------------------------

function buildPromenadeFeatures(kit: DistrictKit, state: BuildState, mat: DeckMaterials): void {
  // long seaside handrail (16 m) — the signature ocean grind
  kit.rail({
    id: 'waterfront:seaside-handrail',
    label: 'Seaside handrail',
    x1: -34,
    z1: 29.1,
    x2: -18,
    z2: 29.1,
    y1: 1.03,
    y2: 1.03,
    radius: 0.036,
    groundY: DECK_Y,
    posts: false,
    material: materials.brushedSteel,
    surface: 'metal',
    difficulty: 1,
  });
  addRailPosts(state, -34, 29.1, 1.03, -18, 29.1, 1.03, () => DECK_Y, 2.0, 0.032);

  // kinked rail on the east promenade
  kit.rail({
    id: 'waterfront:kinked-rail:a',
    label: 'Kinked rail (rise)',
    x1: 10,
    z1: 3,
    x2: 14.2,
    z2: 3,
    y1: 0.62,
    y2: 1.02,
    radius: 0.035,
    groundY: DECK_Y,
    posts: false,
    material: materials.brushedSteel,
    surface: 'metal',
    difficulty: 2,
  });
  addRailPosts(state, 10, 3, 0.62, 14.2, 3, 1.02, () => DECK_Y, 2.0, 0.03);
  kit.rail({
    id: 'waterfront:kinked-rail:b',
    label: 'Kinked rail (drop)',
    x1: 14.2,
    z1: 3,
    x2: 18.5,
    z2: 3,
    y1: 1.02,
    y2: 0.62,
    radius: 0.035,
    groundY: DECK_Y,
    posts: false,
    material: materials.brushedSteel,
    surface: 'metal',
    difficulty: 2,
  });
  addRailPosts(state, 14.2, 3, 1.02, 18.5, 3, 0.62, () => DECK_Y, 2.0, 0.03);

  // low ledge on the east side
  kit.ledge({
    id: 'waterfront:low-ledge',
    label: 'Tide line low ledge',
    x: 11,
    z: -2,
    length: 6,
    width: 0.55,
    height: 0.36,
    baseY: DECK_Y,
    material: materials.terracotta,
    surface: 'wood',
    cap: true,
    difficulty: 1,
    kind: 'ledge',
  });

  // bench ledge line on the west plaza
  kit.ledge({
    id: 'waterfront:bench-ledge:a',
    label: 'Bench ledge 1',
    x: -10.5,
    z: 8,
    length: 2.6,
    width: 0.62,
    height: 0.42,
    baseY: DECK_Y,
    material: materials.wood,
    surface: 'wood',
    cap: false,
    difficulty: 1,
    kind: 'ledge',
  });
  kit.ledge({
    id: 'waterfront:bench-ledge:b',
    label: 'Bench ledge 2',
    x: -10.5,
    z: 11.2,
    length: 2.6,
    width: 0.62,
    height: 0.42,
    baseY: DECK_Y,
    material: materials.wood,
    surface: 'wood',
    cap: false,
    difficulty: 1,
    kind: 'ledge',
  });

  // planters / planter gaps
  addPlanter(kit, state, -11, -5.2, { id: 'waterfront:planter:a', label: 'Boardwalk planter', grind: true });
  addPlanter(kit, state, -11, -1.2, { id: 'waterfront:planter:b', label: 'Boardwalk planter', grind: true });
  addPlanter(kit, state, -11, 2.8, { id: 'waterfront:planter:c', label: 'Boardwalk planter', grind: false });
  addPlanter(kit, state, 10.6, 17, { id: 'waterfront:planter:d', label: 'Tide planter', grind: true });
  addPlanter(kit, state, 10.6, 20.5, { id: 'waterfront:planter:e', label: 'Tide planter', grind: false });

  // beach quarter pipe near the arcade
  kit.bank({
    id: 'waterfront:beach-quarter',
    label: 'Beach quarter pipe',
    x: -9.8,
    z: 23.5,
    width: 7,
    length: 4.6,
    height: 1.25,
    baseY: DECK_Y,
    material: paint('#f1e2c4', 0.82, 0.02),
    surface: 'concrete',
    profile: 'quarter',
    segments: 14,
    rotationY: Math.PI / 2,
  });
  const copingX = -9.8 - 4.6 - 0.02;
  const coping = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 7.0, 8),
    materials.coping,
  );
  coping.rotation.x = Math.PI / 2;
  coping.position.set(copingX, DECK_Y + 1.25, 23.5);
  coping.castShadow = true;
  kit.root.add(coping);
  // three curved painted ribs give the untextured transition a designed look
  const ribPositions: number[] = [];
  const ribIndices: number[] = [];
  let ribBase = 0;
  for (const zc of [21.0, 23.5, 26.0]) {
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const x = -9.8 - 4.6 * Math.sin((t * Math.PI) / 2) + 0.018;
      const y = DECK_Y + 1.25 * (1 - Math.cos((t * Math.PI) / 2)) + 0.008;
      ribPositions.push(x, y, zc - 0.06, x, y, zc + 0.06);
      if (i < 18) {
        const a = ribBase + i * 2;
        ribIndices.push(a, a + 3, a + 1, a, a + 2, a + 3);
      }
    }
    ribBase += 19 * 2;
  }
  const ribGeo = new THREE.BufferGeometry();
  ribGeo.setAttribute('position', new THREE.Float32BufferAttribute(ribPositions, 3));
  ribGeo.setIndex(ribIndices);
  ribGeo.computeVertexNormals();
  const ribMesh = new THREE.Mesh(
    ribGeo,
    new THREE.MeshStandardMaterial({
      color: PAL.coral,
      roughness: 0.7,
      metalness: 0.02,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  ribMesh.receiveShadow = true;
  kit.root.add(ribMesh);
  kit.grinds.push({
    id: 'waterfront:beach-quarter:coping',
    kind: 'coping',
    start: { x: copingX, y: DECK_Y + 1.29, z: 20 },
    end: { x: copingX, y: DECK_Y + 1.29, z: 27 },
    radius: 0.34,
    surface: 'metal',
    difficulty: 2,
    districtId: DISTRICT,
  });
  kit.obstacles.push({
    id: 'waterfront:beach-quarter:coping',
    districtId: DISTRICT,
    type: 'coping',
    label: 'Beach quarter coping',
    position: { x: copingX, y: DECK_Y + 1.27, z: 23.5 },
    size: { x: 0.1, y: 0.08, z: 7 },
    difficulty: 2,
    tags: ['grind', 'coping', 'transition'],
  });

  // manual pad on the east promenade, clear of the downhill run-out
  kit.box({
    id: 'waterfront:manual-pad',
    w: 4.5,
    h: 0.24,
    d: 7,
    x: 12,
    y: DECK_Y,
    z: -14,
    material: materials.terracotta,
    surface: 'tile',
    tag: 'manualPad',
    obstacle: {
      type: 'manualPad',
      label: 'Tide line manual pad',
      difficulty: 1,
      tags: ['manual', 'pad'],
    },
  });
  addGroundPlane(kit, 4.2, 6.7, 12, -14, DECK_Y + 0.245, paint(PAL.teal, 0.7, 0.02), 'waterfront:manual-pad:top');

  // promenade benches and bins
  addBench(kit, state, 8.9, -2.5, -Math.PI / 2, 'waterfront:bench:a', 'Promenade bench');
  addBench(kit, state, -18.5, 14.5, Math.PI / 2, 'waterfront:bench:b', 'Promenade bench');
  addTrashCan(kit, 8.9, -8);
  addTrashCan(kit, -8.9, 12.5);
  addBollard(kit, -8.5, -38.5);
  addBollard(kit, 8.5, -38.5);

  // North gate threshold visual strip (connector ground remains at y=0)
  // North service apron (keeps the gate approach and platform edge grounded).
  addGroundPlane(kit, 90, 6.4, 0, -39.3, 0.01, materials.asphaltCracked, 'waterfront:north-apron');
  addGroundPlane(kit, 12, 6.5, 0, -39.3, 0.014, materials.concreteLight, 'waterfront:gate-apron');

  // grass-turf strips? Coral Bay is a boardwalk: add a few warm painterly
  // asphalt strips at the northern connector threshold instead.
  const threshold = new THREE.Mesh(unitBox, materials.asphaltCracked);
  threshold.scale.set(12.2, 0.02, 0.4);
  threshold.position.set(0, 0.01, -36.3);
  kit.root.add(threshold);
}

function addGroundDecal(
  kit: DistrictKit,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  draw: DrawFn,
  name: string,
): void {
  const tex = makeCanvasTexture(draw, 512, Math.max(128, Math.round((512 * d) / w)));
  if (!tex) return;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    roughness: 0.8,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(unitPlane, mat);
  mesh.scale.set(w, d, 1);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.renderOrder = 2;
  mesh.name = `decal:${name}`;
  kit.root.add(mesh);
}

function addPaintedDecals(kit: DistrictKit): void {
  // Arrow toward the sea (texture arrow points down = +Z after the -X rotation)
  addGroundDecal(kit, 0, DECK_Y + 0.006, -26.5, 4.2, 6.4, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(246,234,216,0.74)';
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.92);
    ctx.lineTo(w * 0.78, h * 0.6);
    ctx.lineTo(w * 0.61, h * 0.6);
    ctx.lineTo(w * 0.61, h * 0.16);
    ctx.lineTo(w * 0.39, h * 0.16);
    ctx.lineTo(w * 0.39, h * 0.6);
    ctx.lineTo(w * 0.22, h * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(56,81,112,0.5)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(240,141,98,0.7)';
    ctx.fillRect(w * 0.24, h * 0.88, w * 0.52, h * 0.025);
    // sand/wear scratches let the plank texture show through the paint
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    const rnd = mulberry32(0xa330);
    for (let i = 0; i < 34; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.2 + rnd() * 0.55})`;
      ctx.fillRect(
        w * (0.24 + rnd() * 0.52),
        h * (0.2 + rnd() * 0.62),
        2 + rnd() * w * 0.06,
        1 + rnd() * 3,
      );
    }
    ctx.restore();
  }, 'sunset-arrow');

  // Painted sun
  addGroundDecal(kit, 4.8, DECK_Y + 0.006, -7, 4, 4, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    drawSunRays(ctx, w / 2, h / 2, w * 0.17, w * 0.46, 16, 'rgba(236,191,107,0.82)');
    ctx.fillStyle = 'rgba(240,141,98,0.95)';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }, 'painted-sun');

  // Painted heart
  addGroundDecal(kit, -4.6, DECK_Y + 0.006, 3.5, 3, 3, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(233,138,159,0.92)';
    ctx.beginPath();
    const cx = w / 2;
    const cy = h * 0.52;
    ctx.moveTo(cx, h * 0.84);
    ctx.bezierCurveTo(w * 0.05, h * 0.55, w * 0.12, h * 0.12, cx, h * 0.34);
    ctx.bezierCurveTo(w * 0.88, h * 0.12, w * 0.95, h * 0.55, cx, h * 0.84);
    ctx.fill();
    ctx.strokeStyle = 'rgba(246,234,216,0.75)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }, 'painted-heart');

  // Skate scuffs
  addGroundDecal(kit, -5.8, DECK_Y + 0.006, -12, 5.5, 2.6, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rnd = mulberry32(0x5ca7e);
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = `rgba(35,31,28,${0.08 + rnd() * 0.24})`;
      ctx.lineWidth = 1 + rnd() * 2.2;
      const y = rnd() * h;
      ctx.beginPath();
      ctx.moveTo(rnd() * w * 0.4, y);
      ctx.quadraticCurveTo(w * 0.5, y + (rnd() - 0.5) * 12, w * (0.6 + rnd() * 0.35), y + (rnd() - 0.5) * 7);
      ctx.stroke();
    }
  }, 'skate-scuffs');

  // GRIPTAPE deck graphic on the pier approach
  addGroundDecal(kit, 0, DECK_Y + 0.007, 9.5, 3.6, 2.6, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(26,22,21,0.88)';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.5, w * 0.46, h * 0.4, -0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(236,191,107,0.95)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fillStyle = 'rgba(246,234,216,0.95)';
    ctx.font = `900 ${h * 0.28}px "Arial Narrow", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GRIPTAPE', w * 0.5, h * 0.47);
    ctx.fillStyle = 'rgba(236,191,107,0.9)';
    ctx.font = `700 ${h * 0.1}px "Courier New", monospace`;
    ctx.fillText('MARISOL BAY', w * 0.5, h * 0.67);
  }, 'griptape-deck');
}

// ---------------------------------------------------------------------------
// Architecture & landmarks
// ---------------------------------------------------------------------------

function addMuralPanel(
  kit: DistrictKit,
  variant: number,
  x: number,
  z: number,
  w: number,
  h: number,
  y: number,
): void {
  const materialsList = [materials.graffitiA, materials.graffitiB, materials.graffitiC, materials.mural];
  const mat = materialsList[Math.abs(variant) % materialsList.length];
  const panel = new THREE.Mesh(unitBox, mat);
  panel.scale.set(w, h, 0.08);
  panel.position.set(x, y + h / 2, z);
  panel.receiveShadow = true;
  kit.root.add(panel);
}

function buildArchitecture(kit: DistrictKit, state: BuildState): void {
  // --- Coral Bay Arcade ---------------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:arcade',
    label: 'Coral Bay Arcade',
    x: -33.2,
    z: -8,
    w: 11,
    d: 17,
    h: 7.4,
    facing: 'east',
    body: '#31566b',
    trim: '#f08d62',
    roof: '#1f3d4d',
    rows: 2,
    cols: 5,
    windowStartY: 2.55,
    windowStepY: 1.45,
    doorOffset: -5,
    awning: { a: '#2c8c94', b: '#f6ead8', depth: 2.0, y: 3.55 },
    neonStrips: true,
    sign: { draw: drawArcadeSign, width: 8.0, height: 1.9, y: 5.85, neon: true },
    extraSign: {
      draw: drawGriptapePoster,
      width: 2.1,
      height: 1.5,
      y: 2.7,
      offset: 6.2,
    },
  });
  // arcade cabinet props under the awning
  for (let i = 0; i < 3; i++) {
    kit.box({
      id: `waterfront:arcade:cabinet:${i}`,
      w: 0.75,
      h: 1.65,
      d: 0.7,
      x: -27.0,
      y: DECK_Y,
      z: -12.2 + i * 1.2,
      material: [materials.neonPink, materials.neonCyan, materials.gold][i],
      collide: true,
      castShadow: true,
      tag: 'prop',
    });
  }

  // --- Saltline Supply ----------------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:saltline',
    label: 'Saltline Supply',
    x: -31,
    z: 10.5,
    w: 10,
    d: 12,
    h: 5.4,
    facing: 'east',
    body: '#f6ead8',
    trim: '#2c8c94',
    roof: '#2c8c94',
    rows: 2,
    cols: 3,
    windowStartY: 2.2,
    windowStepY: 1.5,
    doorOffset: 2.2,
    awning: { a: '#f08d62', b: '#f6ead8', depth: 1.9, y: 3.1 },
    sign: { draw: drawSaltlineSign, width: 7.0, height: 1.6, y: 4.35 },
    extraSign: { draw: drawSurfPoster, width: 1.7, height: 2.2, y: 2.4, offset: -4.0 },
  });
  addSurfBoardRack(kit, -24.7, 10.2);

  // --- Grit & Gold --------------------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:grit',
    label: 'Grit & Gold',
    x: -25,
    z: 23,
    w: 7.5,
    d: 7,
    h: 4.4,
    facing: 'east',
    body: '#f08d62',
    trim: '#f6ead8',
    roof: '#ecbf6b',
    rows: 1,
    cols: 2,
    windowStartY: 2.4,
    doorOffset: 0,
    awning: { a: '#ecbf6b', b: '#f08d62', depth: 1.8, y: 2.7 },
    sign: { draw: drawGritSign, width: 5.8, height: 1.4, y: 3.55 },
  });
  addPicnicTable(kit, -19.5, 21.5);
  addPicnicTable(kit, -19.5, 25.0);
  addSign(kit, {
    draw: drawChalkboard,
    width: 1.1,
    height: 1.7,
    x: -19.9,
    y: DECK_Y + 0.87,
    z: 18.6,
    facing: 'north',
    background: '#243a36',
  });
  kit.colliders.push({
    id: 'waterfront:grit-chalkboard',
    shape: 'cuboid',
    surface: 'wood',
    position: { x: -19.9, y: DECK_Y + 0.87, z: 18.6 },
    halfExtents: { x: 0.55, y: 0.85, z: 0.07 },
    tag: 'prop',
  });

  // --- Coral Bay Motel ----------------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:motel',
    label: 'Coral Bay Motel',
    x: -36.8,
    z: -30,
    w: 11.5,
    d: 9,
    h: 9.4,
    facing: 'east',
    body: '#f2c9b7',
    trim: '#2c8c94',
    roof: '#385170',
    rows: 3,
    cols: 4,
    windowStartY: 2.4,
    windowStepY: 1.75,
    doorOffset: 0,
    balconies: true,
    sign: { draw: drawMoteLSign, width: 7.6, height: 1.2, y: 8.55 },
  });

  // --- Low Tide Wheels kiosk ---------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:low-tide',
    label: 'Low Tide Wheels',
    x: -20,
    z: -22,
    w: 4.6,
    d: 4.2,
    h: 3.4,
    facing: 'east',
    body: '#ecbf6b',
    trim: '#385170',
    roof: '#385170',
    rows: 1,
    cols: 1,
    windowStartY: 2.1,
    doorOffset: 0.2,
    awning: { a: '#2c8c94', b: '#f6ead8', depth: 1.5, y: 2.45 },
    sign: { draw: drawLowTideSign, width: 3.8, height: 1.1, y: 3.0 },
  });
  // skate deck display board
  for (let i = 0; i < 3; i++) {
    const deck = new THREE.Mesh(unitBox, [materials.orange, materials.teal, materials.pink][i]);
    deck.scale.set(0.07, 1.35, 0.24);
    deck.position.set(-17.55, DECK_Y + 1.45, -23.3 + i * 0.55);
    deck.rotation.z = 0.16;
    deck.castShadow = true;
    kit.root.add(deck);
  }

  // --- Public restrooms / pavilion ---------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:restrooms',
    label: 'Public restrooms',
    x: -14,
    z: -36.5,
    w: 7.5,
    d: 4,
    h: 3.2,
    facing: 'south',
    body: '#8fc6c3',
    trim: '#f6ead8',
    roof: '#f08d62',
    rows: 1,
    cols: 2,
    windowStartY: 2.2,
    doorOffset: 0,
    sign: { draw: drawRestroomSign, width: 4.5, height: 0.95, y: 2.85 },
  });

  // --- Marisol Freeze ice cream stand ------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:ice-cream',
    label: 'Marisol Freeze',
    x: -14,
    z: 15,
    w: 3.6,
    d: 3.2,
    h: 3.3,
    facing: 'east',
    body: '#e98a9f',
    trim: '#f6ead8',
    roof: '#ecbf6b',
    rows: 1,
    cols: 1,
    windowStartY: 2.1,
    doorOffset: 0,
    awning: { a: '#f6ead8', b: '#2c8c94', depth: 1.4, y: 2.5 },
    sign: { draw: drawIceCreamSign, width: 3.2, height: 1.0, y: 3.05 },
  });

  // --- Coral Bay Kites kiosk ---------------------------------------------
  addBuilding(kit, state, {
    id: 'waterfront:kites',
    label: 'Coral Bay Kites',
    x: 33,
    z: 16.5,
    w: 5,
    d: 4.5,
    h: 3.4,
    facing: 'west',
    body: '#2c8c94',
    trim: '#ecbf6b',
    roof: '#f6ead8',
    rows: 1,
    cols: 2,
    windowStartY: 2.1,
    doorOffset: 0,
    awning: { a: '#f08d62', b: '#f6ead8', depth: 1.5, y: 2.5 },
    sign: { draw: drawKitesSign, width: 4.4, height: 1.2, y: 3.05 },
  });
  // kite flag poles (tall beach poles, planted in the sand)
  for (let i = 0; i < 2; i++) {
    const px = 31.8 + i * 2.2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 6.8, 6), materials.steelDark);
    pole.position.set(px, DECK_Y + 3.4, 18.9);
    pole.castShadow = true;
    kit.root.add(pole);
    kit.colliders.push({
      id: `waterfront:kite-pole:${i}`,
      shape: 'cylinder',
      surface: 'metal',
      position: { x: px, y: DECK_Y + 3.4, z: 18.9 },
      radius: 0.06,
      halfHeight: 3.4,
      tag: 'prop',
    });
    const flagGeo = new THREE.BufferGeometry();
    flagGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      px, DECK_Y + 6.65, 18.9,
      px, DECK_Y + 5.75, 18.9,
      px + 1.1, DECK_Y + 6.3, 18.9,
    ]), 3));
    flagGeo.computeVertexNormals();
    const flag = new THREE.Mesh(
      flagGeo,
      new THREE.MeshStandardMaterial({
        color: [PAL.coral, PAL.lime][i],
        roughness: 0.8,
        side: THREE.DoubleSide,
      }),
    );
    kit.root.add(flag);
  }

  // --- Sunset Stage -------------------------------------------------------
  kit.box({
    id: 'waterfront:stage:base',
    w: 6.5,
    h: 0.42,
    d: 4.2,
    x: -23,
    y: DECK_Y,
    z: -29.2,
    material: materials.woodDark,
    surface: 'wood',
    tag: 'stage',
    obstacle: {
      type: 'stage',
      label: 'Sunset Stage',
      difficulty: 1,
      tags: ['stage', 'ledge', 'community'],
    },
  });
  kit.box({
    id: 'waterfront:stage:backdrop',
    w: 6.5,
    h: 3.0,
    d: 0.16,
    x: -23,
    y: DECK_Y + 0.42,
    z: -31.2,
    material: materials.mural,
    surface: 'wood',
    tag: 'stage',
  });
  addSign(kit, {
    draw: drawMenuSign,
    width: 3.1,
    height: 0.85,
    x: -23,
    y: DECK_Y + 2.85,
    z: -31.08,
    facing: 'south',
    background: '#243a36',
  });
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:stage:speaker:${side}`,
      w: 0.55,
      h: 1.1,
      d: 0.5,
      x: -23 + side * 2.5,
      y: DECK_Y + 0.42,
      z: -29.0,
      material: materials.black,
      collide: true,
      castShadow: true,
      tag: 'prop',
    });
  }

  // --- Kook Proof billboard ----------------------------------------------
  for (const z of [-15.6, -8.4]) {
    kit.box({
      id: `waterfront:kook-post:${z}`,
      w: 0.36,
      h: 6.9,
      d: 0.36,
      x: 40,
      y: DECK_Y,
      z,
      material: materials.steelDark,
      surface: 'metal',
      tag: 'billboard',
    });
  }
  kit.box({
    id: 'waterfront:kook-board',
    w: 0.22,
    h: 3.4,
    d: 8.8,
    x: 39.85,
    y: DECK_Y + 5.0,
    z: -12,
    material: paint(PAL.dusk, 0.8, 0.02),
    collide: false,
    castShadow: true,
  });
  addSign(kit, {
    draw: drawKookSign,
    width: 8.6,
    height: 3.2,
    x: 39.71,
    y: DECK_Y + 6.7,
    z: -12,
    facing: 'west',
    background: PAL.dusk,
  });
  kit.obstacles.push({
    id: 'waterfront:kook-billboard',
    districtId: DISTRICT,
    type: 'billboard',
    label: 'Kook Proof billboard',
    position: { x: 40, y: DECK_Y, z: -12 },
    size: { x: 0.4, y: 6.9, z: 8.8 },
    difficulty: 1,
    tags: ['landmark', 'signage'],
  });

  // --- Changing cabins ----------------------------------------------------
  for (let i = 0; i < 3; i++) {
    const x = 30.2 + i * 3.2;
    kit.box({
      id: `waterfront:cabin:${i}`,
      w: 2.4,
      h: 2.7,
      d: 2.6,
      x,
      y: DECK_Y,
      z: 23.4,
      material: [paint('#f08d62'), paint('#2c8c94'), paint('#ecbf6b')][i],
      surface: 'wood',
      tag: 'cabin',
    });
    kit.box({
      id: `waterfront:cabin-roof:${i}`,
      w: 2.75,
      h: 0.16,
      d: 2.95,
      x,
      z: 23.4,
      centerY: DECK_Y + 2.78,
      material: materials.cream,
      collide: false,
      castShadow: true,
    });
    const door = new THREE.Mesh(unitBox, materials.woodDark);
    door.scale.set(0.8, 2.05, 0.07);
    door.position.set(x, DECK_Y + 1.03, 22.06);
    kit.root.add(door);
  }
  addSign(kit, {
    draw: (ctx, w, h) => {
      paintBoard(ctx, w, h, PAL.cream, PAL.teal, 8);
      signText(ctx, 'CHANGING', w * 0.5, h * 0.4, h * 0.3, PAL.dusk);
      signText(ctx, 'CABINS 1 · 2 · 3', w * 0.5, h * 0.7, h * 0.16, PAL.coral, '700');
    },
    width: 3.2,
    height: 0.5,
    x: 33.4,
    y: DECK_Y + 2.4,
    z: 21.97,
    facing: 'north',
    background: PAL.cream,
  });

  // --- Lifeguard tower ----------------------------------------------------
  buildLifeguardTower(kit, 16, 28.7);

  // --- Giant deck chair ---------------------------------------------------
  buildGiantDeckChair(kit, 33, 6);

  // --- Coral Bay sunburst gateway arch -----------------------------------
  buildBoardwalkArch(kit, 0, -23);
}

function addSurfBoardRack(kit: DistrictKit, x: number, z: number): void {
  const shape = new THREE.Shape();
  shape.moveTo(0, -1.15);
  shape.bezierCurveTo(0.3, -0.8, 0.32, 0.45, 0, 1.15);
  shape.bezierCurveTo(-0.32, 0.45, -0.3, -0.8, 0, -1.15);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.018,
    bevelThickness: 0.015,
    steps: 1,
  });
  const colors = [PAL.coral, PAL.marigold, PAL.teal, PAL.cream];
  for (let i = 0; i < 4; i++) {
    const board = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: colors[i],
      roughness: 0.56,
      metalness: 0.02,
    }));
    board.position.set(x + i * 0.0, 1.18, z - 1.8 + i * 1.2);
    board.rotation.y = Math.PI / 2;
    board.rotation.z = 0.16;
    board.castShadow = true;
    kit.root.add(board);
  }
  // rack rails
  for (const y of [0.65, 1.55]) {
    kit.box({
      id: `waterfront:surf-rack:rail:${y}`,
      w: 0.55,
      h: 0.07,
      d: 4.8,
      x: x - 0.2,
      y: DECK_Y + y,
      z,
      material: materials.woodDark,
      collide: false,
      castShadow: true,
    });
  }
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:surf-rack:leg:${side}`,
      w: 0.12,
      h: 1.9,
      d: 0.12,
      x: x - 0.2,
      y: DECK_Y,
      z: z + side * 2.2,
      material: materials.woodDark,
      collide: false,
      castShadow: true,
    });
  }
  kit.colliders.push({
    id: 'waterfront:surf-rack-col',
    shape: 'cuboid',
    surface: 'wood',
    position: { x: x - 0.1, y: DECK_Y + 0.95, z },
    halfExtents: { x: 0.55, y: 0.95, z: 2.5 },
    tag: 'prop',
  });
  kit.obstacles.push({
    id: 'waterfront:surf-rack',
    districtId: DISTRICT,
    type: 'prop',
    label: 'Saltline surfboard rack',
    position: { x, y: DECK_Y, z },
    size: { x: 1.2, y: 2.3, z: 5 },
    difficulty: 1,
    tags: ['prop', 'surf', 'landmark'],
  });
}

function addPicnicTable(kit: DistrictKit, x: number, z: number): void {
  const top = new THREE.Mesh(unitBox, materials.wood);
  top.scale.set(1.8, 0.1, 1.0);
  top.position.set(x, 0.78, z);
  top.castShadow = true;
  top.receiveShadow = true;
  kit.root.add(top);
  for (const side of [-1, 1]) {
    const seat = new THREE.Mesh(unitBox, materials.wood);
    seat.scale.set(1.8, 0.09, 0.4);
    seat.position.set(x, 0.48, z + side * 0.88);
    seat.castShadow = true;
    kit.root.add(seat);
    const legs = new THREE.Mesh(unitBox, materials.steelDark);
    legs.scale.set(1.3, 0.46, 0.08);
    legs.position.set(x, 0.24, z + side * 0.45);
    kit.root.add(legs);
  }
  kit.colliders.push({
    id: `waterfront:picnic:${x.toFixed(1)}:${z.toFixed(1)}`,
    shape: 'cuboid',
    surface: 'wood',
    position: { x, y: 0.5, z },
    halfExtents: { x: 0.95, y: 0.5, z: 1.1 },
    tag: 'prop',
  });
}

function buildLifeguardTower(kit: DistrictKit, x: number, z: number): void {
  // solid storage base keeps the footprint free of invisible walls
  kit.box({
    id: 'waterfront:lifeguard:base',
    w: 3.4,
    h: 1.3,
    d: 3.0,
    x,
    y: DECK_Y,
    z,
    material: paint(PAL.teal, 0.78, 0.03),
    surface: 'wood',
    tag: 'lifeguard',
  });
  for (const [dx, dz] of [[-1.4, -1.2], [1.4, -1.2], [-1.4, 1.2], [1.4, 1.2]] as const) {
    const leg = new THREE.Mesh(unitBox, materials.woodDark);
    leg.scale.set(0.18, 2.2, 0.18);
    leg.position.set(x + dx, DECK_Y + 1.3 + 1.1, z + dz);
    leg.castShadow = true;
    kit.root.add(leg);
  }
  kit.box({
    id: 'waterfront:lifeguard:platform',
    w: 4.0,
    h: 0.18,
    d: 3.6,
    x,
    y: DECK_Y + 3.5,
    z,
    material: materials.wood,
    collide: false,
    castShadow: true,
  });
  kit.box({
    id: 'waterfront:lifeguard:cabin',
    w: 2.6,
    h: 1.6,
    d: 2.0,
    x,
    y: DECK_Y + 3.68,
    z: z + 0.25,
    material: paint(PAL.cream, 0.8, 0.01),
    surface: 'wood',
    collide: false,
    castShadow: true,
  });
  // windows facing the sea
  for (const dx of [-0.65, 0.65]) {
    const win = new THREE.Mesh(unitPlane, materials.glass);
    win.scale.set(0.7, 0.75, 1);
    win.position.set(x + dx, DECK_Y + 4.45, z + 1.27);
    kit.root.add(win);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.15, 1.0, 4), paint(PAL.coral, 0.72, 0.02));
  roof.position.set(x, DECK_Y + 5.9, z + 0.25);
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  kit.root.add(roof);
  // railing
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(unitBox, materials.brushedSteel);
    rail.scale.set(4.0, 0.06, 0.06);
    rail.position.set(x, DECK_Y + 4.45, z + side * 1.75);
    kit.root.add(rail);
  }
  // flagpole
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 2.3, 6), materials.steelDark);
  pole.position.set(x - 1.7, DECK_Y + 5.8, z - 1.2);
  kit.root.add(pole);
  const flagGeo = new THREE.BufferGeometry();
  flagGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    x - 1.7, DECK_Y + 6.9, z - 1.2,
    x - 1.7, DECK_Y + 6.15, z - 1.2,
    x - 0.4, DECK_Y + 6.55, z - 1.2,
  ]), 3));
  flagGeo.computeVertexNormals();
  const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({
    color: PAL.coral,
    roughness: 0.8,
    side: THREE.DoubleSide,
  }));
  kit.root.add(flag);

  kit.obstacles.push({
    id: 'waterfront:lifeguard',
    districtId: DISTRICT,
    type: 'landmark',
    label: 'Coral Bay lifeguard tower',
    position: { x, y: DECK_Y, z },
    size: { x: 4, y: 6.4, z: 3.6 },
    difficulty: 1,
    tags: ['landmark', 'coastal', 'tower'],
  });
}

function buildGiantDeckChair(kit: DistrictKit, x: number, z: number): void {
  // low sand pad; the chair is open underneath so riders can walk beneath it
  kit.box({
    id: 'waterfront:giant-chair:plinth',
    w: 5.6,
    h: 0.12,
    d: 4.6,
    x,
    y: DECK_Y,
    z,
    material: materials.sand,
    surface: 'concrete',
    tag: 'sculpture',
  });
  const seat = new THREE.Mesh(unitBox, materials.wood);
  seat.scale.set(5.0, 0.34, 3.2);
  seat.position.set(x, DECK_Y + 2.25, z + 0.2);
  seat.rotation.x = 0.1;
  seat.castShadow = true;
  seat.receiveShadow = true;
  kit.root.add(seat);
  kit.colliders.push({
    id: 'waterfront:giant-chair:seat-col',
    shape: 'cuboid',
    surface: 'wood',
    position: { x, y: DECK_Y + 2.25, z: z + 0.2 },
    rotation: eulerQuat(0.1, 0, 0),
    halfExtents: { x: 2.5, y: 0.17, z: 1.6 },
    tag: 'sculpture',
  });
  const back = new THREE.Mesh(unitBox, materials.wood);
  back.scale.set(5.0, 4.3, 0.4);
  back.position.set(x, DECK_Y + 4.25, z - 1.9);
  back.rotation.x = -0.16;
  back.castShadow = true;
  kit.root.add(back);
  kit.colliders.push({
    id: 'waterfront:giant-chair:back-col',
    shape: 'cuboid',
    surface: 'wood',
    position: { x, y: DECK_Y + 4.25, z: z - 1.9 },
    rotation: eulerQuat(-0.16, 0, 0),
    halfExtents: { x: 2.5, y: 2.15, z: 0.2 },
    tag: 'sculpture',
  });
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(unitBox, materials.wood);
    arm.scale.set(0.42, 0.3, 3.4);
    arm.position.set(x + side * 2.3, DECK_Y + 2.9, z + 0.3);
    arm.castShadow = true;
    kit.root.add(arm);
    for (const front of [-1, 1]) {
      const leg = new THREE.Mesh(unitBox, materials.woodDark);
      leg.scale.set(0.34, 1.96, 0.34);
      leg.position.set(x + side * 2.15, DECK_Y + 0.12 + 0.98, z + front * 1.2);
      leg.castShadow = true;
      kit.root.add(leg);
      kit.colliders.push({
        id: `waterfront:giant-chair:leg:${side}:${front}`,
        shape: 'cuboid',
        surface: 'wood',
        position: { x: x + side * 2.15, y: DECK_Y + 0.12 + 0.98, z: z + front * 1.2 },
        halfExtents: { x: 0.17, y: 0.98, z: 0.17 },
        tag: 'sculpture',
      });
    }
  }
  // striped towel draped over the front of the back
  const towelTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = PAL.cream;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = PAL.coral;
    for (let i = 0; i < 5; i++) ctx.fillRect(0, (i / 5) * h, w, h * 0.1);
    ctx.fillStyle = PAL.teal;
    for (let i = 0; i < 5; i++) ctx.fillRect(0, (i / 5 + 0.055) * h, w, h * 0.035);
  }, 256, 256);
  const towelMat = towelTex
    ? new THREE.MeshStandardMaterial({ map: towelTex, roughness: 0.85, side: THREE.DoubleSide })
    : paint(PAL.coral);
  const towel = new THREE.Mesh(unitPlane, towelMat);
  towel.scale.set(2.2, 3.3, 1);
  towel.position.set(x + 0.4, DECK_Y + 4.25, z - 1.62);
  towel.rotation.x = -0.16;
  towel.rotation.y = 0.02;
  kit.root.add(towel);
  // wordmark board at the foot of the chair
  addSign(kit, {
    draw: (ctx, w, h) => {
      paintBoard(ctx, w, h, PAL.marigold, PAL.coral, 8);
      signText(ctx, 'BIG CHAIR', w * 0.5, h * 0.4, h * 0.28, PAL.dusk);
      signText(ctx, 'SMALL PROBLEMS', w * 0.5, h * 0.68, h * 0.13, PAL.coral, '700');
      signText(ctx, 'CORAL BAY', w * 0.5, h * 0.85, h * 0.07, PAL.dusk, '700');
    },
    width: 3.4,
    height: 0.9,
    x,
    y: DECK_Y + 0.52,
    z: z + 2.34,
    facing: 'south',
    background: PAL.marigold,
  });
  kit.obstacles.push({
    id: 'waterfront:giant-chair',
    districtId: DISTRICT,
    type: 'landmark',
    label: 'Giant deck chair',
    position: { x, y: DECK_Y, z },
    size: { x: 5.6, y: 6.6, z: 4.6 },
    difficulty: 1,
    tags: ['landmark', 'sculpture', 'photo'],
  });
}

function sunburstGeometry(inner: number, outer: number, spikes: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const segments = 28;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    pos.push(0, 0, 0, Math.cos(a0) * inner, Math.sin(a0) * inner, 0, Math.cos(a1) * inner, Math.sin(a1) * inner, 0);
  }
  for (let i = 0; i < spikes; i++) {
    const a = (i / spikes) * Math.PI * 2;
    const spread = ((Math.PI * 2) / spikes) * 0.25;
    const r = i % 2 === 0 ? outer : outer * 0.66;
    pos.push(
      Math.cos(a - spread) * inner, Math.sin(a - spread) * inner, 0,
      Math.cos(a) * r, Math.sin(a) * r, 0,
      Math.cos(a + spread) * inner, Math.sin(a + spread) * inner, 0,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildBoardwalkArch(kit: DistrictKit, x: number, z: number): void {
  for (const side of [-1, 1]) {
    kit.box({
      id: `waterfront:arch:post:${side}`,
      w: 0.62,
      h: 6.8,
      d: 0.62,
      x: x + side * 10.2,
      y: DECK_Y,
      z,
      material: paint(PAL.teal, 0.7, 0.05),
      surface: 'wood',
      tag: 'arch',
    });
    // small coral base blocks
    kit.box({
      id: `waterfront:arch:base:${side}`,
      w: 1.1,
      h: 0.55,
      d: 1.1,
      x: x + side * 10.2,
      y: DECK_Y,
      z,
      material: paint(PAL.coral, 0.78, 0.02),
      collide: false,
      castShadow: true,
    });
  }
  kit.box({
    id: 'waterfront:arch:beam',
    w: 21.0,
    h: 0.44,
    d: 0.66,
    x,
    z,
    centerY: DECK_Y + 6.1,
    material: paint(PAL.coral, 0.74, 0.02),
    collide: false,
    castShadow: true,
  });
  const rays = new THREE.Mesh(
    sunburstGeometry(1.75, 4.1, 18),
    new THREE.MeshStandardMaterial({
      color: PAL.marigold,
      emissive: PAL.marigold,
      emissiveIntensity: 0.2,
      roughness: 0.6,
      side: THREE.DoubleSide,
    }),
  );
  rays.position.set(x, DECK_Y + 7.8, z - 0.02);
  rays.rotation.y = Math.PI;
  kit.root.add(rays);
  const sun = new THREE.Mesh(new THREE.CircleGeometry(1.8, 24), neon(PAL.marigold, 0.35));
  sun.position.set(x, DECK_Y + 7.8, z - 0.06);
  sun.rotation.y = Math.PI;
  kit.root.add(sun);
  addSign(kit, {
    draw: drawArchSign,
    width: 9.2,
    height: 2.35,
    x,
    y: DECK_Y + 6.55,
    z: z - 0.22,
    facing: 'north',
    background: PAL.cream,
  });
  addSign(kit, {
    draw: drawArchBackSign,
    width: 9.2,
    height: 2.35,
    x,
    y: DECK_Y + 6.55,
    z: z + 0.22,
    facing: 'south',
    background: PAL.marigold,
  });
  // pennants on the beam
  const flagMats = [neon(PAL.coral, 0.1), neon(PAL.teal, 0.1), neon(PAL.marigold, 0.1), neon(PAL.lime, 0.1)];
  for (let i = 0; i < 4; i++) {
    const fx = x - 7.2 + i * 4.8;
    const flagGeo = new THREE.BufferGeometry();
    flagGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      fx, DECK_Y + 6.0, z + 0.28,
      fx, DECK_Y + 5.55, z + 0.28,
      fx + 0.5, DECK_Y + 5.8, z + 0.28,
    ]), 3));
    flagGeo.computeVertexNormals();
    const flag = new THREE.Mesh(flagGeo, flagMats[i % flagMats.length]);
    kit.root.add(flag);
  }
}

// ---------------------------------------------------------------------------
// Beach dressing / palms / lights
// ---------------------------------------------------------------------------

function buildBeachDressing(kit: DistrictKit, state: BuildState, mat: DeckMaterials): void {
  // sand aprons (visual, the rideable collider remains the promenade deck)
  addGroundPlane(kit, 29, 20.4, 25.0, 21.7, DECK_Y + 0.006, mat.sand, 'waterfront:sand:east');
  addGroundPlane(kit, 14.5, 10.5, -17.2, 24.2, DECK_Y + 0.006, mat.sand, 'waterfront:sand:west');
  addGroundPlane(kit, 11, 11, 33, 6, DECK_Y + 0.006, mat.sand, 'waterfront:sand:big-chair');

  // a few hand-painted tidal streaks on the sand
  addGroundDecal(kit, 24, DECK_Y + 0.008, 26.2, 16, 6, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rnd = mulberry32(0xbeac4);
    for (let i = 0; i < 12; i++) {
      ctx.strokeStyle = `rgba(120,92,60,${0.05 + rnd() * 0.1})`;
      ctx.lineWidth = 1 + rnd() * 3;
      ctx.beginPath();
      for (let x = 0; x <= w; x += w / 12) {
        const y = h * (0.2 + rnd() * 0.7) + Math.sin((x / w) * Math.PI * 3 + i) * h * 0.05;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }, 'tidal-lines');

  // beach umbrella + towels
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.6, 6), materials.woodDark);
  pole.position.set(17.3, DECK_Y + 1.3, 24.5);
  pole.castShadow = true;
  kit.root.add(pole);
  kit.colliders.push({
    id: 'waterfront:beach-umbrella',
    shape: 'cylinder',
    surface: 'wood',
    position: { x: 17.3, y: DECK_Y + 1.3, z: 24.5 },
    radius: 0.07,
    halfHeight: 1.3,
    tag: 'prop',
  });
  const canopyGeo = new THREE.ConeGeometry(1.55, 0.55, 8, 1, true);
  const canopy = new THREE.Mesh(canopyGeo, paint(PAL.coral, 0.7, 0.02));
  canopy.position.set(17.3, DECK_Y + 2.55, 24.5);
  canopy.castShadow = true;
  kit.root.add(canopy);
  const canopyBand = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.55, 0.18, 8, 1, true), materials.cream);
  canopyBand.position.set(17.3, DECK_Y + 2.3, 24.5);
  kit.root.add(canopyBand);
  const towelMats = [materials.pink, materials.yellow] as const;
  let towelIndex = 0;
  for (const [x, z, rot] of [[18.6, 23.5, 0.1], [16.1, 23.2, -0.3]] as const) {
    const towel = new THREE.Mesh(unitPlane, towelMats[towelIndex % towelMats.length]);
    towelIndex += 1;
    towel.scale.set(0.9, 1.9, 1);
    towel.rotation.order = 'YXZ';
    towel.rotation.y = rot;
    towel.rotation.x = -Math.PI / 2;
    towel.position.set(x, DECK_Y + 0.012, z);
    kit.root.add(towel);
  }

  // footprints (simplified, painted)
  addGroundDecal(kit, 20, DECK_Y + 0.009, 25.5, 5, 4.5, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rnd = mulberry32(0xf007);
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = `rgba(110,82,54,${0.06 + rnd() * 0.1})`;
      const x = (i % 6) * w * 0.16 + rnd() * 8;
      const y = Math.floor(i / 6) * h * 0.3 + rnd() * 6;
      ctx.beginPath();
      ctx.ellipse(x, y, 5 + rnd() * 4, 2 + rnd() * 3, -0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 'footprints');

  // palms framing the walk and the beaches
  const palms: [number, number, number, number][] = [
    [-10.2, -26, 5.6, 1.0],
    [10.2, -26, 5.2, 0.95],
    [-11.2, -9, 4.8, 0.9],
    [11.0, -5.5, 5.5, 1.0],
    [-12.4, 17.8, 5.9, 1.05],
    [10.0, 14.2, 4.9, 0.9],
    [-20.0, 28.2, 5.2, 0.95],
    [12.2, 30.0, 5.7, 1.0],
    [-38.5, 17.0, 4.6, 0.85],
    [37.0, 21.5, 4.8, 0.9],
    [14.2, 29.6, 4.4, 0.85],
    [-7.6, 30.2, 4.8, 0.9],
  ];
  for (let i = 0; i < palms.length; i++) {
    const [px, pz, h, s] = palms[i];
    addPalm(state, px, pz, h, s, i * 1.37 + 0.4);
    kit.colliders.push({
      id: `waterfront:palm:${i}`,
      shape: 'cylinder',
      surface: 'wood',
      position: { x: px, y: DECK_Y + h / 2, z: pz },
      radius: 0.27 * s,
      halfHeight: h / 2,
      tag: 'palm',
    });
  }

  // trash cans near the beach
  addTrashCan(kit, 15.0, 21.5);
}

function buildLanternsAndLights(kit: DistrictKit, state: BuildState): void {
  // boardwalk lantern poles + overhead string lights
  const zs = [-30, -18, -6, 6, 18, 28];
  for (const z of zs) {
    for (const side of [-1, 1]) {
      const x = side * 9.6;
      state.lanternPoles.push(matrixAt(x, DECK_Y + 2.1, z, 1, 4.2, 1));
      state.lanternFrames.push(matrixAt(x, DECK_Y + 4.35, z, 0.36, 0.62, 0.36));
      state.lanternGlows.push(matrixAt(x, DECK_Y + 4.35, z, 0.25, 0.42, 0.25));
      kit.colliders.push({
        id: `waterfront:lantern:${side}:${z}`,
        shape: 'cylinder',
        surface: 'metal',
        position: { x, y: DECK_Y + 2.1, z },
        radius: 0.09,
        halfHeight: 2.1,
        tag: 'prop',
      });
    }
  }

  const wirePts: THREE.Vector3[][] = [];
  for (const z of [-18, -6, 6, 18]) {
    const pts: THREE.Vector3[] = [];
    const bulbs = 13;
    for (let i = 0; i < bulbs; i++) {
      const t = i / (bulbs - 1);
      const x = -9.6 + t * 19.2;
      const sag = Math.sin(t * Math.PI) * 0.5;
      const y = DECK_Y + 4.15 - sag;
      pts.push(new THREE.Vector3(x, y, z));
      if (i > 0 && i < bulbs - 1) {
        state.bulbs.push(matrixAt(x, y - 0.1, z, 0.075, 0.075, 0.075));
      }
    }
    wirePts.push(pts);
  }
  const wireMat = new THREE.LineBasicMaterial({ color: 0x23383a });
  for (const pts of wirePts) {
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, wireMat);
    line.name = 'waterfront:string-light-wire';
    kit.root.add(line);
  }

  // two cheap warm point lights only; everything else is emissive.
  const arcadeLight = new THREE.PointLight(0xff9f74, 22, 16, 2);
  arcadeLight.position.set(-26.5, 3.6, -8);
  arcadeLight.name = 'waterfront:arcade-light';
  kit.root.add(arcadeLight);
  const pierLight = new THREE.PointLight(0xffc27a, 14, 14, 2);
  pierLight.position.set(0, 4.1, 14.2);
  pierLight.name = 'waterfront:pier-light';
  kit.root.add(pierLight);

  // neon "OPEN" sign by the arcade door (emissive, no extra light)
  addSign(kit, {
    draw: (ctx, w, h) => {
      ctx.fillStyle = '#1d2a2d';
      ctx.fillRect(0, 0, w, h);
      neonText(ctx, 'OPEN', w * 0.5, h * 0.52, h * 0.52, '#ffd9c8', '#ff3d8e');
    },
    width: 1.5,
    height: 0.7,
    x: -27.55,
    y: DECK_Y + 3.0,
    z: -13.2,
    facing: 'east',
    background: '#1d2a2d',
    neon: true,
  });
}

// ---------------------------------------------------------------------------
// Instance flushing
// ---------------------------------------------------------------------------

function addInstanced(
  kit: DistrictKit,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  opts: { castShadow?: boolean; receiveShadow?: boolean; colors?: THREE.Color[]; name: string },
): void {
  if (matrices.length === 0) return;
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
  if (opts.colors && opts.colors.length === matrices.length) {
    for (let i = 0; i < opts.colors.length; i++) mesh.setColorAt(i, opts.colors[i]);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.computeBoundingSphere();
  mesh.name = opts.name;
  kit.root.add(mesh);
}

function flushInstances(kit: DistrictKit, state: BuildState): void {
  // windows: shared dark frame + warm/teal glass, two draw calls total
  if (state.windowSpots.length) {
    const frameGeo = new THREE.PlaneGeometry(1.22, 1.52);
    const frameMat = paint('#2b3a3e', 0.7, 0.1);
    const frameMatrices = state.windowSpots.map((s) =>
      matrixAt(s.x, s.y, s.z, 1, 1, 1, s.rotY),
    );
    addInstanced(kit, frameGeo, frameMat, frameMatrices, {
      name: 'waterfront:window-frames',
      castShadow: false,
      receiveShadow: false,
    });
    const glassGeo = new THREE.PlaneGeometry(1.02, 1.32);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.35,
      emissive: 0x2b1a0c,
      emissiveIntensity: 0.18,
    });
    const glassMatrices = state.windowSpots.map((s) =>
      matrixAt(
        s.x + Math.sin(s.rotY) * 0.012,
        s.y,
        s.z + Math.cos(s.rotY) * 0.012,
        1,
        1,
        1,
        s.rotY,
      ),
    );
    addInstanced(kit, glassGeo, glassMat, glassMatrices, {
      name: 'waterfront:window-glass',
      castShadow: false,
      receiveShadow: false,
      colors: state.windowSpots.map((s) => s.color),
    });
  }

  // railing pickets
  addInstanced(kit, unitBox, materials.brushedSteel, state.pickets, {
    name: 'waterfront:railing-pickets',
    castShadow: true,
    receiveShadow: false,
  });

  // rail posts
  const postGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
  addInstanced(kit, postGeo, materials.brushedSteel, state.railPosts, {
    name: 'waterfront:rail-posts',
    castShadow: true,
    receiveShadow: false,
  });

  // pier pilings
  const pilingGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
  addInstanced(kit, pilingGeo, materials.woodDark, state.pilings, {
    name: 'waterfront:pier-pilings',
    castShadow: false,
    receiveShadow: false,
  });

  // building plinths: one draw call for every foundation band
  addInstanced(kit, unitBox, materials.concreteDark, state.plinths, {
    name: 'waterfront:building-plinths',
    castShadow: false,
    receiveShadow: true,
  });

  // benches: seats + backs share a unit-box mesh, legs share another
  addInstanced(kit, unitBox, materials.wood, state.benchSeatsAndBacks, {
    name: 'waterfront:bench-slats',
    castShadow: true,
    receiveShadow: true,
  });
  addInstanced(kit, unitBox, materials.steelDark, state.benchLegs, {
    name: 'waterfront:bench-legs',
    castShadow: true,
    receiveShadow: false,
  });

  // planter caps + shrubs
  addInstanced(kit, unitBox, materials.cream, state.planterCaps, {
    name: 'waterfront:planter-caps',
    castShadow: false,
    receiveShadow: true,
  });
  const shrubGeo = new THREE.IcosahedronGeometry(0.62, 0);
  addInstanced(kit, shrubGeo, materials.palmLeaf, state.planterShrubsA, {
    name: 'waterfront:planter-shrubs-a',
    castShadow: true,
    receiveShadow: true,
  });
  addInstanced(kit, shrubGeo, materials.green, state.planterShrubsB, {
    name: 'waterfront:planter-shrubs-b',
    castShadow: true,
    receiveShadow: true,
  });

  // palms: one trunk mesh + one crown mesh for all trees
  const trunkGeo = new THREE.CylinderGeometry(0.17, 0.26, 1, 7, 1);
  addInstanced(kit, trunkGeo, materials.bark, state.palmTrunks, {
    name: 'waterfront:palm-trunks',
    castShadow: true,
    receiveShadow: true,
  });
  const crownGeo = buildPalmCrownGeometry();
  addInstanced(kit, crownGeo, materials.palmLeaf, state.palmCrowns, {
    name: 'waterfront:palm-crowns',
    castShadow: true,
    receiveShadow: true,
  });

  // lanterns
  const lanternPoleGeo = new THREE.CylinderGeometry(0.055, 0.08, 1, 7);
  addInstanced(kit, lanternPoleGeo, materials.steelDark, state.lanternPoles, {
    name: 'waterfront:lantern-poles',
    castShadow: true,
    receiveShadow: true,
  });
  addInstanced(kit, unitBox, materials.steelDark, state.lanternFrames, {
    name: 'waterfront:lantern-frames',
    castShadow: true,
    receiveShadow: true,
  });
  addInstanced(
    kit,
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffd7a0 }),
    state.lanternGlows,
    { name: 'waterfront:lantern-glows', castShadow: false, receiveShadow: false },
  );

  // string light bulbs
  addInstanced(
    kit,
    new THREE.SphereGeometry(1, 6, 4),
    new THREE.MeshBasicMaterial({ color: 0xffe0ad }),
    state.bulbs,
    { name: 'waterfront:string-light-bulbs', castShadow: false, receiveShadow: false },
  );

  // ocean buoys
  addInstanced(
    kit,
    new THREE.SphereGeometry(1, 7, 5),
    paint(PAL.coral, 0.6, 0.03),
    state.buoys,
    { name: 'waterfront:buoys', castShadow: false, receiveShadow: false },
  );
}

function buildPalmCrownGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2;
    const droop = i % 2 === 0 ? 0.45 : 0.85;
    const len = 1.5 + (i % 3) * 0.25;
    const tipX = Math.cos(a) * len;
    const tipZ = Math.sin(a) * len;
    const tipY = 0.2 - droop;
    const midX = Math.cos(a) * len * 0.5;
    const midZ = Math.sin(a) * len * 0.5;
    const midY = 0.28;
    pos.push(
      0, 0.04, 0,
      Math.cos(a + 0.12) * len * 0.5, midY, Math.sin(a + 0.12) * len * 0.5,
      Math.cos(a - 0.1) * len * 0.52, midY + 0.08, Math.sin(a - 0.1) * len * 0.52,
    );
    pos.push(
      Math.cos(a - 0.1) * len * 0.52, midY + 0.08, Math.sin(a - 0.1) * len * 0.52,
      Math.cos(a + 0.12) * len * 0.5, midY, Math.sin(a + 0.12) * len * 0.5,
      tipX, tipY, tipZ,
    );
    void midX;
    void midZ;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------

export function buildWaterfrontDistrict(): DistrictBuild {
  const kit = new DistrictKit(DISTRICT, 'Coral Bay Boardwalk');
  const state = newState();
  const mats = createDeckMaterials();

  // --- ground decks -------------------------------------------------------
  addGroundPlane(kit, 28, 68.9, 0, -2.05, DECK_Y, mats.boardwalk, 'waterfront:boardwalk-deck');
  addGroundPlane(kit, 31, 68.9, -29.5, -2.05, DECK_Y, mats.westPlaza, 'waterfront:west-plaza');
  addGroundPlane(kit, 31, 68.9, 29.5, -2.05, DECK_Y, mats.eastPlaza, 'waterfront:east-plaza');
  // dark seam strips between the surfaces
  for (const x of [-14, 14]) {
    const seam = new THREE.Mesh(unitBox, materials.woodDark);
    seam.scale.set(0.22, 0.018, 68.9);
    seam.position.set(x, DECK_Y + 0.001, -2.05);
    kit.root.add(seam);
  }
  deckCollider(kit, 'waterfront:deck:boardwalk', 0, -2.05, 28, 68.9, 'wood', 'ground:boardwalk');
  deckCollider(kit, 'waterfront:deck:west', -29.5, -2.05, 31, 68.9, 'tile', 'ground:plaza');
  deckCollider(kit, 'waterfront:deck:east', 29.5, -2.05, 31, 68.9, 'tile', 'ground:plaza');

  // Painted lane lines in the central corridor.
  for (const side of [-1, 1]) {
    const line = new THREE.Mesh(unitBox, paint(PAL.marigold, 0.7, 0.02));
    line.scale.set(0.14, 0.012, 44);
    line.position.set(side * 6.4, DECK_Y + 0.003, -11);
    kit.root.add(line);
  }

  // --- composition & features --------------------------------------------
  buildArchitecture(kit, state);
  buildSeawall(kit, state);
  buildPromenadeFeatures(kit, state, mats);
  buildDownhill(kit, state, mats);
  buildPier(kit, state, mats);
  buildBeachDressing(kit, state, mats);
  buildLanternsAndLights(kit, state);
  addPaintedDecals(kit);
  buildOcean(kit, state);
  flushInstances(kit, state);

  // --- spawns -------------------------------------------------------------
  kit.addSpawn('waterfront:spawn', 'Coral Bay gate', 0, DECK_Y, -30, Math.PI, 'spawn');
  kit.addSpawn('waterfront:spawn:boardwalk', 'Boardwalk promenade', 0, DECK_Y, -6, Math.PI, 'checkpoint');
  kit.addSpawn('waterfront:spawn:arcade', 'Arcade plaza', -20, DECK_Y, 4, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('waterfront:spawn:downhill', 'Sunset Sprint top', RAMP_CENTER_X, RAMP_TOP_Y, -31.5, Math.PI, 'checkpoint');
  kit.addSpawn('waterfront:spawn:pier', 'Coral Bay Pier', 0, DECK_Y, 18.5, Math.PI, 'checkpoint');
  kit.addSpawn('waterfront:spawn:beach', 'Beach walk', 12, DECK_Y, 23, Math.PI, 'checkpoint');

  // --- landmarks ----------------------------------------------------------
  kit.addLandmark(
    'waterfront:coral-bay-arch',
    'Coral Bay Sunburst Arch',
    'Painted gateway framing the boardwalk and the pier beyond.',
    0,
    DECK_Y,
    -23,
    10,
  );
  kit.addLandmark(
    'waterfront:coral-bay-pier',
    'Coral Bay Pier',
    'A wooden pier reaching into the sunset, with a funbox, flat bar and end kiosk.',
    0,
    DECK_Y,
    14,
    8,
  );
  kit.addLandmark(
    'waterfront:lifeguard-tower',
    'Coral Bay Lifeguard Tower',
    'Coral roof, cream cabin and a flag that points at the sunset.',
    16,
    DECK_Y,
    28.7,
    6,
  );
  kit.addLandmark(
    'waterfront:giant-deck-chair',
    'The Big Chair',
    'A giant deck chair on the sand. A photo spot and a very obvious bad idea.',
    33,
    DECK_Y,
    6,
    7,
  );
  kit.addLandmark(
    'waterfront:arcade',
    'Coral Bay Arcade',
    'Neon, cabinets and the warmest light on the boardwalk.',
    -26.5,
    DECK_Y,
    -8,
    6,
  );
  kit.addLandmark(
    'waterfront:sunset-point',
    'Sunset Point',
    'The end of the pier: ocean wind, gulls, and the last light of the day.',
    0,
    DECK_Y,
    34.5,
    6,
  );

  return kit.finalize({
    min: { x: -46, y: -5, z: -42 },
    max: { x: 46, y: 32, z: 36 },
  });
}
