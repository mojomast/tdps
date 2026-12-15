/**
 * GRIPTAPE — shared procedural materials ("Golden Hour Skate Zine").
 *
 * Every material used across districts, props, player rig and VFX comes from
 * the `materials` record exported here. In the browser each surface is built
 * from hand-drawn CanvasTexture maps (color + bump, a few alpha/emissive maps)
 * generated once at import with seeded PRNGs — no network or external assets.
 *
 * Node / SSR safety: when `document` is undefined (vitest node, SSR), the
 * module exports the exact same 48 keys as plain colored MeshStandardMaterials
 * so imports never crash. `makeTextTexture` only touches the DOM when called.
 */
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Palette (documented colors from docs/GAME_DESIGN.md — Golden Hour Skate Zine)
// ---------------------------------------------------------------------------
export const PALETTE = {
  // Light & atmosphere
  sun: '#ffd2a1',
  sunBright: '#ffd7a0',
  sunGlow: '#ffb067',
  skyTop: '#2e667c',
  skyMid: '#f7a477',
  skyHorizon: '#ffcf9e',
  skyZenithDeep: '#183f52',
  fog: '#f2bb92',
  skyFill: '#7fb8c9',
  groundBounce: '#6b4636',
  warm: '#ffb067',
  cool: '#2f6878',
  shadowDeep: '#244656',
  shadowMid: '#385a66',
  shadowDark: '#18303a',
  // Paper & ink
  cream: '#f5ead6',
  ink: '#1a1615',
  // Street-art accents
  coral: '#e5613f',
  brick: '#a8412f',
  teal: '#1f8a8c',
  sea: '#2f8f9a',
  seafoam: '#8fd0c8',
  marigold: '#f2b33d',
  gold: '#ffd166',
  hotPink: '#e3437a',
  purple: '#7a3ea8',
  lime: '#b9d44a',
  // Surfaces
  asphalt: '#3f3e42',
  concrete: '#b5aea0',
  concreteLight: '#d8d0bd',
  concreteDark: '#7c7a74',
  steel: '#c8ced1',
  wood: '#a06d3f',
  bronze: '#c98a4a',
  palmGreen: '#4f8f3f',
  window: '#9fd3dd',
  neonPink: '#ff3d8e',
  neonCyan: '#33e6f2',
} as const;

// ---------------------------------------------------------------------------
// Keys & base specs
// ---------------------------------------------------------------------------
export const MATERIAL_KEYS = [
  'concrete', 'concreteLight', 'concreteDark', 'polishedConcrete',
  'asphalt', 'asphaltCracked',
  'brick', 'brickWarm',
  'marble', 'marbleDark',
  'wood', 'woodDark', 'plywood',
  'steel', 'steelDark', 'brushedSteel', 'rust', 'paintedMetal',
  'gripTape', 'rubber', 'glass', 'tile', 'dirt', 'water', 'coping',
  'white', 'cream', 'red', 'orange', 'teal', 'blue', 'yellow', 'pink', 'purple', 'green', 'black', 'gold',
  'cardboard', 'neonPink', 'neonCyan',
  'sand', 'terracotta', 'palmLeaf', 'bark',
  'graffitiA', 'graffitiB', 'graffitiC', 'mural',
] as const;

export type MaterialKey = (typeof MATERIAL_KEYS)[number];

interface BaseSpec {
  color: string;
  roughness: number;
  metalness: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  depthWrite?: boolean;
}

/** Plain-color parameters, also used as the node/SSR fallback. */
const SPECS: Record<MaterialKey, BaseSpec> = {
  concrete: { color: '#a7a298', roughness: 0.92, metalness: 0 },
  concreteLight: { color: '#cdc4ae', roughness: 0.9, metalness: 0 },
  concreteDark: { color: '#6c6d6b', roughness: 0.93, metalness: 0 },
  polishedConcrete: { color: '#99948b', roughness: 0.36, metalness: 0.04 },
  asphalt: { color: '#3f3e42', roughness: 0.95, metalness: 0 },
  asphaltCracked: { color: '#454448', roughness: 0.95, metalness: 0 },
  brick: { color: '#a8472f', roughness: 0.88, metalness: 0 },
  brickWarm: { color: '#c76c44', roughness: 0.88, metalness: 0 },
  marble: { color: '#eae0cf', roughness: 0.3, metalness: 0.02 },
  marbleDark: { color: '#3f4b54', roughness: 0.3, metalness: 0.03 },
  wood: { color: '#9a6639', roughness: 0.72, metalness: 0 },
  woodDark: { color: '#5a3925', roughness: 0.62, metalness: 0 },
  plywood: { color: '#cfa468', roughness: 0.8, metalness: 0 },
  steel: { color: '#8d969d', roughness: 0.42, metalness: 0.85 },
  steelDark: { color: '#474e56', roughness: 0.48, metalness: 0.8 },
  brushedSteel: { color: '#c8ced1', roughness: 0.26, metalness: 0.95 },
  rust: { color: '#8f4526', roughness: 0.9, metalness: 0.25 },
  paintedMetal: { color: '#e2d8c6', roughness: 0.55, metalness: 0.35 },
  gripTape: { color: '#19191b', roughness: 0.97, metalness: 0 },
  rubber: { color: '#202022', roughness: 0.9, metalness: 0 },
  glass: {
    color: '#9fd3dd', roughness: 0.06, metalness: 0.15,
    transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide,
  },
  tile: { color: '#f0e2cc', roughness: 0.32, metalness: 0.02 },
  dirt: { color: '#8a6948', roughness: 0.98, metalness: 0 },
  water: {
    color: '#2f9aa0', roughness: 0.08, metalness: 0.3,
    transparent: true, opacity: 0.88,
  },
  coping: { color: '#a8dccd', roughness: 0.3, metalness: 0.08 },
  white: { color: '#efe9dc', roughness: 0.7, metalness: 0 },
  cream: { color: '#f1e4cc', roughness: 0.72, metalness: 0 },
  red: { color: '#cc4632', roughness: 0.6, metalness: 0.02 },
  orange: { color: '#ee8334', roughness: 0.6, metalness: 0.02 },
  teal: { color: '#1b8285', roughness: 0.55, metalness: 0.03 },
  blue: { color: '#2c6a9a', roughness: 0.55, metalness: 0.03 },
  yellow: { color: '#efad35', roughness: 0.6, metalness: 0.02 },
  pink: { color: '#dd3a73', roughness: 0.55, metalness: 0.02 },
  purple: { color: '#743aa2', roughness: 0.55, metalness: 0.02 },
  green: { color: '#4a9356', roughness: 0.6, metalness: 0.02 },
  black: { color: '#1c1a1c', roughness: 0.75, metalness: 0.05 },
  gold: { color: '#e6b148', roughness: 0.3, metalness: 0.8 },
  cardboard: { color: '#b98b5c', roughness: 0.92, metalness: 0 },
  neonPink: { color: '#ff3d8a', roughness: 0.4, metalness: 0, emissive: '#ff2478', emissiveIntensity: 1.25 },
  neonCyan: { color: '#3fe0ea', roughness: 0.4, metalness: 0, emissive: '#18d2e2', emissiveIntensity: 1.2 },
  sand: { color: '#e3c58d', roughness: 0.95, metalness: 0 },
  terracotta: { color: '#bf5f40', roughness: 0.86, metalness: 0 },
  palmLeaf: { color: '#4f8f3f', roughness: 0.75, metalness: 0, side: THREE.DoubleSide },
  bark: { color: '#6a4a35', roughness: 0.93, metalness: 0 },
  graffitiA: { color: '#2f8f9a', roughness: 0.85, metalness: 0 },
  graffitiB: { color: '#e3437a', roughness: 0.85, metalness: 0 },
  graffitiC: { color: '#f2b33d', roughness: 0.85, metalness: 0 },
  mural: { color: '#f7a477', roughness: 0.85, metalness: 0 },
};

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------
const HAS_DOM = typeof document !== 'undefined';

/** Textures owned by the shared materials (disposed together). */
const ownedTextures = new Set<THREE.Texture>();
let anisotropy = 4;
const NOISE_SIZE = 128;
const SHARED_PAINT_REPEAT: [number, number] = [2, 2];

// ---------------------------------------------------------------------------
// Node / SSR fallback
// ---------------------------------------------------------------------------
function makeFallbackMaterial(key: MaterialKey): THREE.MeshStandardMaterial {
  const s = SPECS[key];
  return new THREE.MeshStandardMaterial({
    color: s.color,
    roughness: s.roughness,
    metalness: s.metalness,
    emissive: s.emissive ?? '#000000',
    emissiveIntensity: s.emissive ? (s.emissiveIntensity ?? 1) : 0,
    transparent: s.transparent ?? false,
    opacity: s.opacity ?? 1,
    side: s.side ?? THREE.FrontSide,
    depthWrite: s.depthWrite ?? true,
  });
}

// ---------------------------------------------------------------------------
// Deterministic drawing helpers (browser only)
// ---------------------------------------------------------------------------
type Ctx = CanvasRenderingContext2D;
type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function ctxOf(canvas: HTMLCanvasElement): Ctx {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('GRIPTAPE rendering: 2D canvas context unavailable');
  return ctx;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Seamlessly tiling value-noise tile (grayscale, opaque). */
function makeValueTile(
  size: number,
  seed: number,
  baseFreq: number,
  octaves: number,
  gain: number,
  contrast: number,
): HTMLCanvasElement {
  const canvas = makeCanvas(size, size);
  const ctx = ctxOf(canvas);
  const img = ctx.createImageData(size, size);
  const rnd = mulberry32(seed);
  const layers: { period: number; values: Float32Array; amp: number }[] = [];
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const period = baseFreq * (1 << o);
    const values = new Float32Array(period * period);
    for (let i = 0; i < values.length; i++) values[i] = rnd();
    layers.push({ period, values, amp });
    total += amp;
    amp *= gain;
  }
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let sum = 0;
      for (const layer of layers) {
        const p = layer.period;
        const fx = u * p;
        const fy = v * p;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const ix0 = ((x0 % p) + p) % p;
        const iy0 = ((y0 % p) + p) % p;
        const ix1 = (ix0 + 1) % p;
        const iy1 = (iy0 + 1) % p;
        const a = layer.values[iy0 * p + ix0];
        const b = layer.values[iy0 * p + ix1];
        const c = layer.values[iy1 * p + ix0];
        const d = layer.values[iy1 * p + ix1];
        const top = a + (b - a) * sx;
        const bot = c + (d - c) * sx;
        sum += (top + (bot - top) * sy) * layer.amp;
      }
      const n = clamp01(0.5 + (sum / total - 0.5) * contrast);
      const g = Math.round(n * 255);
      const i = (y * size + x) * 4;
      img.data[i] = g;
      img.data[i + 1] = g;
      img.data[i + 2] = g;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

interface NoiseTiles {
  fine: HTMLCanvasElement;
  cloud: HTMLCanvasElement;
  coarse: HTMLCanvasElement;
}

let noiseTiles: NoiseTiles | null = null;

function getNoiseTiles(): NoiseTiles {
  if (!noiseTiles) {
    noiseTiles = {
      fine: makeValueTile(NOISE_SIZE, 1337, 28, 2, 0.55, 1.35),
      cloud: makeValueTile(NOISE_SIZE, 4242, 4, 4, 0.55, 1.55),
      coarse: makeValueTile(NOISE_SIZE, 9001, 8, 3, 0.55, 1.4),
    };
  }
  return noiseTiles;
}

/** Overlays a tiling grayscale noise tile using a composite operation. */
function tileOverlay(
  ctx: Ctx,
  w: number,
  h: number,
  tile: HTMLCanvasElement,
  alpha: number,
  op: GlobalCompositeOperation = 'overlay',
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = op;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

/** Soft radial color blot; optionally wraps across the tile edges. */
function softBlob(
  ctx: Ctx,
  S: number,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
  wrap = true,
  boundsH = S,
): void {
  const draw = (px: number, py: number): void => {
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, rgba(color, alpha));
    g.addColorStop(0.55, rgba(color, alpha * 0.55));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (!wrap) {
    draw(x, y);
    return;
  }
  const xs = [0];
  const ys = [0];
  if (x - r < 0) xs.push(S);
  if (x + r > S) xs.push(-S);
  if (y - r < 0) ys.push(boundsH);
  if (y + r > boundsH) ys.push(-boundsH);
  for (const dx of xs) for (const dy of ys) draw(x + dx, y + dy);
}

/** Speckled grit/aggregate dots. */
function speckle(
  ctx: Ctx,
  rnd: Rng,
  S: number,
  count: number,
  colors: readonly string[],
  rMin: number,
  rMax: number,
  alphaMin: number,
  alphaMax: number,
  h = S,
): void {
  const n = Math.max(0, Math.round(count));
  for (let i = 0; i < n; i++) {
    const color = colors[Math.floor(rnd() * colors.length)];
    const a = alphaMin + rnd() * (alphaMax - alphaMin);
    const r = rMin + rnd() * (rMax - rMin);
    ctx.fillStyle = rgba(color, a);
    const x = rnd() * S;
    const y = rnd() * h;
    if (r < 1) {
      ctx.fillRect(x, y, r * 2, r * 2);
    } else {
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.6 + rnd() * 0.4), rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Jagged crack with recursive branches, kept inside [2, bounds-2] on both axes. */
function drawCrack(
  ctx: Ctx,
  rnd: Rng,
  x: number,
  y: number,
  angle: number,
  length: number,
  width: number,
  style: string,
  depth: number,
  bounds: number,
): void {
  const step = Math.max(4, bounds / 58);
  const pts: [number, number][] = [[x, y]];
  const branches: [number, number, number][] = [];
  let a = angle;
  let px = x;
  let py = y;
  for (let d = 0; d < length; d += step) {
    a += (rnd() - 0.5) * 0.75;
    px += Math.cos(a) * step;
    py += Math.sin(a) * step;
    if (px < 3 || py < 3 || px > bounds - 3 || py > bounds - 3) break;
    pts.push([px, py]);
    if (depth > 0 && rnd() < 0.16) {
      branches.push([px, py, a + (rnd() < 0.5 ? 0.85 : -0.85)]);
    }
  }
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.restore();
  for (const [bx, by, ba] of branches) {
    drawCrack(ctx, rnd, bx, by, ba, length * 0.45, width * 0.72, style, depth - 1, bounds);
  }
}

/** Smooth periodic wave path across the full width (tile-safe horizontally). */
function wavePath(
  ctx: Ctx,
  S: number,
  opts: { y0: number; amp: number; k: number; phase: number; amp2?: number; k2?: number; phase2?: number },
): void {
  const steps = 48;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * S;
    const ang = t * Math.PI * 2;
    const y = opts.y0
      + Math.sin(ang * opts.k + opts.phase) * opts.amp
      + Math.sin(ang * (opts.k2 ?? opts.k * 2) + (opts.phase2 ?? opts.phase * 1.7)) * (opts.amp2 ?? 0);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function strokeWave(
  ctx: Ctx,
  S: number,
  opts: { y0: number; amp: number; k: number; phase: number; amp2?: number; k2?: number; phase2?: number },
  color: string,
  lineWidth: number,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  wavePath(ctx, S, opts);
  ctx.stroke();
  ctx.restore();
}

/** Convert a browser canvas into a registered, shared-material texture. */
function colorTex(
  canvas: HTMLCanvasElement,
  repeat: [number, number],
  opts: { clamp?: boolean; register?: boolean; srgb?: boolean } = {},
): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  if (opts.register !== false) ownedTextures.add(t);
  return t;
}

function bumpTex(canvas: HTMLCanvasElement, repeat: [number, number], clamp = false): THREE.CanvasTexture {
  return colorTex(canvas, repeat, { clamp, srgb: false });
}

// ==== SECTION: GENERATORS ====

// --- Concrete family -------------------------------------------------------
interface ConcretePalette { base: string; light: string; dark: string; stain: string; }

const CONCRETE_PALS: Record<'concrete' | 'concreteLight' | 'concreteDark' | 'polishedConcrete', ConcretePalette> = {
  concrete: { base: '#a7a298', light: '#c9c3b5', dark: '#79756c', stain: '#5f5b53' },
  concreteLight: { base: '#cdc4ae', light: '#e6dcc6', dark: '#a69c86', stain: '#8c8270' },
  concreteDark: { base: '#6c6d6b', light: '#8c8f8c', dark: '#484a4a', stain: '#323536' },
  polishedConcrete: { base: '#99948b', light: '#bdb7ab', dark: '#6f6b63', stain: '#55514b' },
};

const CONCRETE_GRAY: ConcretePalette = { base: '#808080', light: '#b2b2b2', dark: '#585858', stain: '#6a6a6a' };

function drawConcrete(
  size: number,
  seed: number,
  pal: ConcretePalette,
  opts: { polished?: boolean; bump?: boolean } = {},
): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const polished = Boolean(opts.polished);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);

  // Broad mottling / moisture clouds.
  tileOverlay(ctx, S, S, tiles.cloud, 0.55, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.32, 'overlay');

  // Large soft patches.
  const blobCount = polished ? 11 : 8;
  for (let i = 0; i < blobCount; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.12 + rnd() * 0.22), i % 2 ? pal.light : pal.dark, 0.14 + rnd() * 0.12);
  }
  // Darker damp stains.
  for (let i = 0; i < 4; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.05 + rnd() * 0.1), pal.stain, 0.2 + rnd() * 0.1);
  }

  // Vertical pour / rain streaks (wrapped on both axes).
  for (let i = 0; i < 4; i++) {
    const x = rnd() * S;
    const w = S * (0.012 + rnd() * 0.028);
    const y0 = rnd() * S;
    const len = S * (0.2 + rnd() * 0.4);
    for (const dy of [0, -S]) {
      const g = ctx.createLinearGradient(0, y0 + dy, 0, y0 + dy + len);
      g.addColorStop(0, rgba(pal.stain, 0.22));
      g.addColorStop(1, rgba(pal.stain, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x, y0 + dy, w, len);
      ctx.fillRect(x - S, y0 + dy, w, len);
    }
  }

  if (polished) {
    // Trowel swirls: broad, faint arcs catching the light.
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const cx = rnd() * S;
      const cy = rnd() * S;
      const r = S * (0.08 + rnd() * 0.2);
      ctx.strokeStyle = rgba(i % 2 ? pal.light : pal.dark, 0.12 + rnd() * 0.08);
      ctx.lineWidth = S * (0.01 + rnd() * 0.02);
      ctx.beginPath();
      ctx.arc(cx, cy, r, rnd() * Math.PI, rnd() * Math.PI + 1.2 + rnd() * 1.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Exposed aggregate.
  const aggCount = Math.round((S * S) / (polished ? 260 : 130));
  speckle(ctx, rnd, S, aggCount, [pal.light, pal.dark, pal.stain], 0.6, polished ? 1.4 : 2.1, 0.14, 0.42);
  // A few bigger stones / pits.
  speckle(ctx, rnd, S, Math.round(S / 4), [pal.dark, pal.light], 1.4, 2.8, 0.12, 0.3);

  if (!polished) {
    // Subtle formwork joint line (half-offset tiles make it look like panels).
    ctx.strokeStyle = rgba(pal.dark, 0.24);
    ctx.lineWidth = Math.max(1, S / 256);
    ctx.beginPath();
    ctx.moveTo(S * 0.5, 0);
    ctx.lineTo(S * 0.5, S);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.light, 0.14);
    ctx.beginPath();
    ctx.moveTo(S * 0.5 + Math.max(1.5, S / 200), 0);
    ctx.lineTo(S * 0.5 + Math.max(1.5, S / 200), S);
    ctx.stroke();
    // Hairline cracks.
    for (let i = 0; i < 2; i++) {
      drawCrack(
        ctx, rnd, S * (0.15 + rnd() * 0.7), S * (0.1 + rnd() * 0.4),
        Math.PI * 0.5 + (rnd() - 0.5) * 0.8, S * (0.2 + rnd() * 0.3),
        Math.max(1, S / 400), rgba(pal.stain, 0.4), 2, S,
      );
    }
  } else if (!opts.bump) {
    // Gentle glossy streaks.
    for (let i = 0; i < 6; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const len = S * (0.2 + rnd() * 0.35);
      const a = -0.5 + rnd() * 0.3;
      ctx.strokeStyle = rgba(pal.light, 0.14 + rnd() * 0.1);
      ctx.lineWidth = S * (0.008 + rnd() * 0.014);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }

  tileOverlay(ctx, S, S, tiles.fine, opts.bump ? 0.4 : 0.22, 'overlay');
  return canvas;
}

// --- Asphalt ---------------------------------------------------------------
interface AsphaltPalette { base: string; light: string; dark: string; warm: string; crack: string; }

const ASPHALT_PAL: AsphaltPalette = {
  base: '#3f3e42', light: '#8d8a84', dark: '#242427', warm: '#9c8e7a', crack: '#111113',
};
const ASPHALT_CRACKED_PAL: AsphaltPalette = {
  base: '#5d5953', light: '#b9b2a6', dark: '#38342f', warm: '#b7a186', crack: '#1d1a17',
};
const ASPHALT_GRAY: AsphaltPalette = {
  base: '#7c7c7c', light: '#b8b8b8', dark: '#3c3c3c', warm: '#8e8e8e', crack: '#1a1a1a',
};

function drawAsphalt(size: number, seed: number, pal: AsphaltPalette, cracked: boolean, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.45, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.35, 'overlay');

  // Repaired patches / tar squares.
  for (let i = 0; i < 3; i++) {
    const pw = S * (0.18 + rnd() * 0.2);
    const ph = S * (0.12 + rnd() * 0.18);
    const px = rnd() * (S - pw);
    const py = rnd() * (S - ph);
    ctx.save();
    ctx.translate(px + pw / 2, py + ph / 2);
    ctx.rotate((rnd() - 0.5) * 0.14);
    ctx.fillStyle = rgba(i % 2 ? pal.light : pal.dark, 0.13);
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.strokeStyle = rgba(pal.dark, 0.35);
    ctx.lineWidth = Math.max(1.5, S / 220);
    ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
    ctx.restore();
  }

  // Aggregate.
  speckle(ctx, rnd, S, Math.round((S * S) / 100), [pal.light, pal.dark, pal.warm, pal.dark], 0.6, 1.8, 0.2, 0.5);
  speckle(ctx, rnd, S, Math.round(S * 0.4), [pal.light, pal.warm, pal.dark], 1.5, 3.0, 0.14, 0.32);

  // Oil drops & wear.
  for (let i = 0; i < 3; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.05 + rnd() * 0.1), pal.dark, 0.32);
  }

  if (cracked) {
    // Main alligator cracks.
    const cw = Math.max(1.4, S / 230) * (bump ? 1.6 : 1);
    for (let i = 0; i < 4; i++) {
      const cx = S * (0.18 + rnd() * 0.64);
      const cy = S * (0.18 + rnd() * 0.64);
      const ang = rnd() * Math.PI * 2;
      if (!bump) {
        // faint light chipped edge under the crack
        ctx.save();
        ctx.translate(1.2, 1.2);
        drawCrack(ctx, mulberry32(seed + 50 + i), cx, cy, ang, S * (0.2 + rnd() * 0.2), cw * 1.4, rgba(pal.light, 0.25), 2, S);
        ctx.restore();
      }
      drawCrack(ctx, mulberry32(seed + 50 + i), cx, cy, ang, S * (0.2 + rnd() * 0.2), cw, rgba(pal.crack, 0.9), 2, S);
    }
    // Tar-sealed snake lines (slightly raised, smoother).
    for (let i = 0; i < 2; i++) {
      const y0 = rnd() * S;
      strokeWave(ctx, S, {
        y0, amp: S * (0.04 + rnd() * 0.05), k: 1, phase: rnd() * 6.28,
        amp2: S * 0.03, k2: 3, phase2: rnd() * 6.28,
      }, rgba(pal.dark, 0.5), Math.max(3, S / 70));
      if (!bump) {
        strokeWave(ctx, S, {
          y0: y0 - S * 0.006, amp: S * (0.04 + rnd() * 0.05), k: 1, phase: rnd() * 6.28,
          amp2: S * 0.03, k2: 3, phase2: rnd() * 6.28,
        }, rgba(pal.light, 0.12), Math.max(1, S / 240));
      }
    }
  }

  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.45 : 0.3, 'overlay');
  return canvas;
}

// --- Brick -----------------------------------------------------------------
interface BrickPalette { bricks: string[]; mortar: string; shade: string; highlight: string; grime: string; }

const BRICK_PAL: BrickPalette = {
  bricks: ['#a3422b', '#b24f34', '#943b28', '#bb5c3e', '#ac4932', '#893726'],
  mortar: '#cdbba0', shade: '#5a271b', highlight: '#dd9f7d', grime: '#695544',
};
const BRICK_WARM_PAL: BrickPalette = {
  bricks: ['#c1633c', '#cc7146', '#b25532', '#d67f50', '#bf6138', '#a24a2a'],
  mortar: '#e0cba9', shade: '#74361d', highlight: '#efb287', grime: '#84694f',
};
const BRICK_GRAY_PAL: BrickPalette = {
  bricks: ['#b4b4b4', '#c2c2c2', '#a8a8a8', '#cccccc', '#bababa', '#9e9e9e'],
  mortar: '#3a3a3a', shade: '#8a8a8a', highlight: '#e0e0e0', grime: '#707070',
};

function drawBricks(
  size: number,
  seed: number,
  cols: number,
  rows: number,
  pal: BrickPalette,
  bump: boolean,
): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.mortar;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.fine, 0.3, 'overlay');
  tileOverlay(ctx, S, S, tiles.cloud, 0.3, 'soft-light');

  const bw = S / cols;
  const bh = S / rows;
  const gap = Math.max(1.6, bh * 0.13);
  const bevel = Math.max(1, bh * 0.07);

  const paintBrick = (x: number, y: number): void => {
    const bx = x + gap / 2;
    const by = y + gap / 2;
    const w = bw - gap;
    const h = bh - gap;
    const col = pal.bricks[Math.floor(rnd() * pal.bricks.length)];
    ctx.fillStyle = col;
    ctx.fillRect(bx, by, w, h);
    if (bump) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, w, h);
    ctx.clip();
    // top/left highlight, bottom/right shadow bevel
    ctx.fillStyle = rgba(pal.highlight, 0.18 + rnd() * 0.12);
    ctx.fillRect(bx, by, w, bevel);
    ctx.fillStyle = rgba(pal.highlight, 0.12 + rnd() * 0.1);
    ctx.fillRect(bx, by, bevel * 0.8, h);
    ctx.fillStyle = rgba(pal.shade, 0.22 + rnd() * 0.14);
    ctx.fillRect(bx, by + h - bevel, w, bevel);
    ctx.fillStyle = rgba(pal.shade, 0.16 + rnd() * 0.1);
    ctx.fillRect(bx + w - bevel * 0.8, by, bevel * 0.8, h);
    // mottled face
    if (rnd() < 0.75) {
      softBlob(ctx, S, bx + rnd() * w, by + rnd() * h, Math.max(w, h) * (0.4 + rnd() * 0.3), rnd() < 0.55 ? pal.shade : pal.highlight, 0.15 + rnd() * 0.1, false);
    }
    // speckled clay
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = rgba(rnd() < 0.5 ? pal.highlight : pal.shade, 0.28);
      ctx.fillRect(bx + rnd() * w, by + rnd() * h, 2, 2);
    }
    ctx.restore();
  };

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 1 ? bw * 0.5 : 0;
    for (let c = 0; c < cols; c++) {
      const x = c * bw + offset;
      const y = r * bh;
      paintBrick(x, y);
      if (x + bw > S) paintBrick(x - S, y);
    }
  }

  tileOverlay(ctx, S, S, tiles.cloud, bump ? 0.3 : 0.28, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.4 : 0.2, 'overlay');

  if (!bump) {
    for (let i = 0; i < 4; i++) {
      softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.14), pal.grime, 0.16);
    }
    // pale weathering streaks
    for (let i = 0; i < 3; i++) {
      const x = rnd() * S;
      const y = rnd() * S * 0.5;
      const len = S * (0.2 + rnd() * 0.35);
      const g = ctx.createLinearGradient(0, y, 0, y + len);
      g.addColorStop(0, rgba(pal.highlight, 0.2));
      g.addColorStop(1, rgba(pal.highlight, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, S * 0.016, len);
    }
  }
  return canvas;
}

// --- Marble ----------------------------------------------------------------
interface MarblePalette { base: string; cloud1: string; cloud2: string; veinSoft: string; vein: string; gold: string; }

const MARBLE_PAL: MarblePalette = {
  base: '#eae0cf', cloud1: '#f7f0e3', cloud2: '#cbb9a0',
  veinSoft: '#bda584', vein: '#8e7355', gold: '#bb924d',
};
const MARBLE_DARK_PAL: MarblePalette = {
  base: '#3e4a53', cloud1: '#55646e', cloud2: '#2a343c',
  veinSoft: '#8e9b9f', vein: '#d6c8ab', gold: '#e6b768',
};

function drawMarble(size: number, seed: number, pal: MarblePalette): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.5, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.2, 'overlay');

  for (let i = 0; i < 8; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.16 + rnd() * 0.22), i % 2 ? pal.cloud1 : pal.cloud2, 0.24 + rnd() * 0.12);
  }

  // Broad translucent mineral clouds following a gentle wave.
  for (let i = 0; i < 5; i++) {
    strokeWave(ctx, S, {
      y0: rnd() * S,
      amp: S * (0.05 + rnd() * 0.1),
      k: 1 + Math.floor(rnd() * 2),
      phase: rnd() * Math.PI * 2,
      amp2: S * 0.04,
      k2: 3,
      phase2: rnd() * Math.PI * 2,
    }, rgba(i % 2 ? pal.cloud1 : pal.cloud2, 0.12), S * (0.035 + rnd() * 0.07));
  }

  // Veins: wide soft halo, mid body, crisp core + occasional gold seam.
  for (let i = 0; i < 9; i++) {
    const w = {
      y0: rnd() * S,
      amp: S * (0.045 + rnd() * 0.15),
      k: 1 + Math.floor(rnd() * 3),
      phase: rnd() * Math.PI * 2,
      amp2: S * (0.015 + rnd() * 0.04),
      k2: 4 + Math.floor(rnd() * 4),
      phase2: rnd() * Math.PI * 2,
    };
    strokeWave(ctx, S, w, rgba(pal.veinSoft, 0.2), S * (0.012 + rnd() * 0.014));
    strokeWave(ctx, S, { ...w, y0: w.y0 + (rnd() - 0.5) * S * 0.02 }, rgba(pal.vein, 0.52), Math.max(1.1, S * 0.0042));
    if (i < 4) {
      strokeWave(ctx, S, { ...w, y0: w.y0 + (rnd() - 0.5) * S * 0.015, phase: w.phase + 0.1 }, rgba(pal.gold, 0.6), Math.max(0.8, S * 0.0024));
    }
    // thin secondary vein
    if (i % 2 === 0) {
      strokeWave(ctx, S, {
        y0: w.y0 + (rnd() - 0.5) * S * 0.12,
        amp: w.amp * 0.5,
        k: w.k + 1,
        phase: rnd() * Math.PI * 2,
        amp2: w.amp2 * 0.5,
      }, rgba(pal.vein, 0.28), Math.max(0.8, S * 0.002));
    }
  }

  speckle(ctx, rnd, S, 140, [pal.veinSoft, pal.cloud1, pal.cloud2], 0.6, 1.8, 0.12, 0.28);
  tileOverlay(ctx, S, S, tiles.fine, 0.1, 'overlay');
  return canvas;
}

// --- Wood / plywood ----------------------------------------------------------
interface WoodPalette { base: string; dark: string; light: string; seam: string; }

const WOOD_PAL: WoodPalette = { base: '#9a6639', dark: '#664022', light: '#bf8852', seam: '#342218' };
const WOOD_DARK_PAL: WoodPalette = { base: '#5a3925', dark: '#351f14', light: '#7b5135', seam: '#1a100a' };
const WOOD_GRAY_PAL: WoodPalette = { base: '#b2b2b2', dark: '#7e7e7e', light: '#d8d8d8', seam: '#222222' };

function drawWood(size: number, seed: number, planks: number, pal: WoodPalette, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  const pw = S / planks;
  const gapW = Math.max(2, S / 190);

  for (let p = 0; p < planks; p++) {
    const x0 = p * pw;
    const tint = 0.05 + rnd() * 0.09;
    const plankCol = p % 2 === 0 ? mixHex(pal.base, pal.light, tint) : mixHex(pal.base, pal.dark, tint);
    const bumpCol = p % 2 === 0 ? mixHex('#b8b8b8', '#d0d0d0', rnd() * 0.5) : mixHex('#9e9e9e', '#b4b4b4', rnd() * 0.5);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, pw, S);
    ctx.clip();
    ctx.fillStyle = bump ? bumpCol : plankCol;
    ctx.fillRect(x0, 0, pw, S);

    // Long wandering grain lines.
    const grainCount = Math.round(pw / 4.5);
    for (let i = 0; i < grainCount; i++) {
      const gx = x0 + rnd() * pw;
      const y0 = -S * 0.15 + rnd() * S * 0.3;
      const len = S * (0.45 + rnd() * 0.7);
      const amp = pw * (0.015 + rnd() * 0.055);
      const ph = rnd() * Math.PI * 2;
      const isLight = rnd() < 0.3;
      ctx.strokeStyle = bump
        ? rgba(rnd() < 0.5 ? '#5c5c5c' : '#e4e4e4', 0.2 + rnd() * 0.25)
        : rgba(isLight ? pal.light : pal.dark, 0.2 + rnd() * 0.35);
      ctx.lineWidth = bump ? 1 + rnd() * 2 : 0.8 + rnd() * 2.1;
      ctx.beginPath();
      ctx.moveTo(gx, y0);
      for (let s = 1; s <= 3; s++) {
        const yy = y0 + (len * s) / 3;
        const xx = gx + Math.sin(ph + s * 1.35) * amp;
        const cxp = gx + Math.sin(ph + (s - 0.5) * 1.35 + 0.55) * amp * 1.5;
        const cyp = y0 + (len * (s - 0.5)) / 3;
        ctx.quadraticCurveTo(cxp, cyp, xx, yy);
      }
      ctx.stroke();
    }

    // Knots.
    if (rnd() < 0.5) {
      const kx = x0 + pw * (0.25 + rnd() * 0.5);
      const ky = S * (0.12 + rnd() * 0.76);
      const kr = pw * (0.09 + rnd() * 0.08);
      for (let ring = 3; ring >= 1; ring--) {
        ctx.strokeStyle = bump ? rgba('#484848', 0.55) : rgba(pal.dark, 0.32 + ring * 0.1);
        ctx.lineWidth = bump ? 2 : 1.4;
        ctx.beginPath();
        ctx.ellipse(kx, ky, kr * ring * 0.65, kr * ring * 1.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = bump ? rgba('#2e2e2e', 0.9) : rgba(pal.dark, 0.82);
      ctx.beginPath();
      ctx.ellipse(kx, ky, kr * 0.42, kr * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Staggered butt joint.
    if (rnd() < 0.65) {
      const jy = S * (0.18 + rnd() * 0.64);
      ctx.strokeStyle = bump ? rgba('#202020', 0.9) : rgba(pal.seam, 0.78);
      ctx.lineWidth = gapW;
      ctx.beginPath();
      ctx.moveTo(x0, jy);
      ctx.lineTo(x0 + pw, jy);
      ctx.stroke();
      if (!bump) {
        ctx.strokeStyle = rgba(pal.light, 0.22);
        ctx.lineWidth = Math.max(1, gapW * 0.5);
        ctx.beginPath();
        ctx.moveTo(x0, jy + gapW);
        ctx.lineTo(x0 + pw, jy + gapW);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Plank gap (seamless: also drawn at x = S wraps by tiling).
    ctx.fillStyle = bump ? rgba('#181818', 0.95) : rgba(pal.seam, 0.9);
    ctx.fillRect(x0 - gapW / 2, 0, gapW, S);
    if (!bump) {
      ctx.fillStyle = rgba(pal.light, 0.24);
      ctx.fillRect(x0 + gapW / 2, 0, Math.max(1, gapW * 0.55), S);
    }

    // Nails at plank ends (two per end).
    const nr = Math.max(1.5, S / 170);
    for (const ny of [S * 0.035, S * 0.965]) {
      for (const fx of [0.24, 0.76]) {
        const nx = x0 + pw * fx;
        ctx.fillStyle = bump ? rgba('#262626', 0.95) : rgba(pal.seam, 0.86);
        ctx.beginPath();
        ctx.arc(nx, ny, nr, 0, Math.PI * 2);
        ctx.fill();
        if (!bump) {
          ctx.fillStyle = rgba(pal.light, 0.55);
          ctx.beginPath();
          ctx.arc(nx - nr * 0.3, ny - nr * 0.3, nr * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  tileOverlay(ctx, S, S, tiles.cloud, bump ? 0.3 : 0.28, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.28 : 0.15, 'overlay');
  return canvas;
}

function drawPlywood(size: number, seed: number, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const base = bump ? '#b0b0b0' : '#cfa468';
  const dark = bump ? '#6e6e6e' : '#9f7440';
  const light = bump ? '#dcdcdc' : '#eed3a2';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.4, 'soft-light');

  // Broad wavy rotary-cut grain.
  for (let i = 0; i < 16; i++) {
    strokeWave(ctx, S, {
      y0: rnd() * S,
      amp: S * (0.025 + rnd() * 0.06),
      k: 1 + Math.floor(rnd() * 2),
      phase: rnd() * Math.PI * 2,
      amp2: S * 0.015,
      k2: 3,
      phase2: rnd() * Math.PI * 2,
    }, rgba(i % 3 === 0 ? light : dark, 0.2 + rnd() * 0.2), 1.5 + rnd() * 4);
  }
  // Cathedral arches.
  for (let a = 0; a < 4; a++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const rot = (rnd() - 0.5) * 0.5;
    for (let j = 0; j < 6; j++) {
      ctx.strokeStyle = rgba(j % 2 ? dark : light, 0.2);
      ctx.lineWidth = 1.6 + rnd() * 2.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy, S * (0.07 + j * 0.04), S * (0.03 + j * 0.02), rot, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // Knots with dark centers.
  for (let k = 0; k < 3; k++) {
    const kx = S * (0.15 + rnd() * 0.7);
    const ky = S * (0.15 + rnd() * 0.7);
    const kr = S * (0.02 + rnd() * 0.018);
    for (let r = 2; r >= 1; r--) {
      ctx.strokeStyle = rgba(dark, 0.5);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(kx, ky, kr * r * 1.6, kr * r * 0.9, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = rgba(bump ? '#3a3a3a' : '#6e4a26', 0.85);
    ctx.beginPath();
    ctx.ellipse(kx, ky, kr * 0.9, kr * 0.55, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!bump) {
    // Scuffs, paint flecks and edge darkening that make plywood read as site material.
    for (let i = 0; i < 9; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const len = S * (0.06 + rnd() * 0.18);
      const ang = rnd() * Math.PI;
      ctx.strokeStyle = rgba(i % 2 ? '#7a5a36' : '#f4e2bf', 0.2);
      ctx.lineWidth = 1.2 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    // Faint stencil marks (plywood mill stamp) — abstract bars, no real brands.
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#3a2a1c';
    ctx.fillRect(S * 0.08, S * 0.08, S * 0.16, S * 0.025);
    ctx.fillRect(S * 0.08, S * 0.13, S * 0.1, S * 0.02);
    ctx.strokeStyle = '#3a2a1c';
    ctx.lineWidth = 3;
    ctx.strokeRect(S * 0.74, S * 0.76, S * 0.14, S * 0.1);
    ctx.restore();
  }
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.35 : 0.2, 'overlay');
  return canvas;
}

// --- Metals ----------------------------------------------------------------
interface MetalPalette { base: string; light: string; dark: string; }

function drawMetal(
  size: number,
  seed: number,
  pal: MetalPalette,
  opts: { streaks?: number; scuffs?: boolean; patches?: boolean } = {},
): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.35, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.22, 'overlay');

  if (opts.patches !== false) {
    for (let i = 0; i < 6; i++) {
      softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.08 + rnd() * 0.16), i % 2 ? pal.light : pal.dark, 0.16 + rnd() * 0.08);
    }
  }

  // Directional brushed streaks (wrapped horizontally).
  const streaks = opts.streaks ?? Math.round(S * 1.4);
  for (let i = 0; i < streaks; i++) {
    const y = rnd() * S;
    const x = rnd() * S;
    const len = S * (0.06 + rnd() * 0.45);
    const hgt = rnd() < 0.8 ? 1 : 2;
    ctx.fillStyle = rgba(rnd() < 0.5 ? pal.light : pal.dark, 0.05 + rnd() * 0.16);
    ctx.fillRect(x, y, len, hgt);
    if (x + len > S) ctx.fillRect(0, y, x + len - S, hgt);
  }

  if (opts.scuffs !== false) {
    for (let i = 0; i < 10; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const len = S * (0.04 + rnd() * 0.14);
      const ang = (rnd() - 0.5) * 0.9 + (rnd() < 0.25 ? Math.PI / 2 : 0);
      ctx.strokeStyle = rgba(rnd() < 0.6 ? pal.light : pal.dark, 0.14 + rnd() * 0.14);
      ctx.lineWidth = 0.8 + rnd() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
  }

  speckle(ctx, rnd, S, Math.round(S * 1.1), [pal.light, pal.dark], 0.6, 1.6, 0.12, 0.3);
  tileOverlay(ctx, S, S, tiles.fine, 0.16, 'overlay');
  return canvas;
}

interface RustPalette { base: string; orange: string; bright: string; brown: string; dark: string; metal: string; }

const RUST_PAL: RustPalette = {
  base: '#8b4325', orange: '#c96a2e', bright: '#e08a3e', brown: '#5a2f1c', dark: '#3a2016', metal: '#6c7478',
};
const RUST_GRAY: RustPalette = {
  base: '#808080', orange: '#a8a8a8', bright: '#d0d0d0', brown: '#5a5a5a', dark: '#363636', metal: '#9a9a9a',
};

function drawRust(size: number, seed: number, pal: RustPalette, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, bump ? 0.5 : 0.45, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.35, 'overlay');

  // Layered corrosion blooms.
  for (let i = 0; i < 16; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = S * (0.06 + rnd() * 0.16);
    const col = [pal.orange, pal.brown, pal.bright, pal.dark][Math.floor(rnd() * 4)];
    softBlob(ctx, S, x, y, r, col, 0.3 + rnd() * 0.22);
  }
  // Bare metal showing through.
  for (let i = 0; i < 5; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.04 + rnd() * 0.07), pal.metal, 0.35);
  }
  // Vertical rust drips.
  for (let i = 0; i < 7; i++) {
    const x = rnd() * S;
    const y0 = rnd() * S * 0.7;
    const len = S * (0.12 + rnd() * 0.3);
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, rgba(pal.orange, 0.4));
    g.addColorStop(1, rgba(pal.orange, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, y0, S * (0.008 + rnd() * 0.014), len);
  }
  // Flaky pits and bright specks.
  speckle(ctx, rnd, S, Math.round(S * 0.6), [pal.dark, pal.bright, pal.brown], 0.8, 2.6, 0.25, 0.55);
  speckle(ctx, rnd, S, Math.round(S * 0.35), [pal.orange, pal.bright], 1.2, 3.2, 0.2, 0.45);
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.45 : 0.25, 'overlay');
  return canvas;
}

function drawPaintedMetal(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const base = '#e3d9c7';
  const hi = '#f8f1e3';
  const lo = '#a99e8b';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.4, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.22, 'overlay');

  // Panel shading: two sheet panels per tile.
  const panelW = S / 2;
  for (let p = 0; p < 2; p++) {
    const x = p * panelW;
    const g = ctx.createLinearGradient(x, 0, x + panelW, 0);
    g.addColorStop(0, rgba(hi, 0.22));
    g.addColorStop(0.25, rgba(hi, 0));
    g.addColorStop(0.8, rgba(lo, 0));
    g.addColorStop(1, rgba(lo, 0.3));
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, panelW, S);
    const gv = ctx.createLinearGradient(0, 0, 0, S);
    gv.addColorStop(0, rgba(hi, 0.14));
    gv.addColorStop(0.35, rgba(hi, 0));
    gv.addColorStop(1, rgba(lo, 0.16));
    ctx.fillStyle = gv;
    ctx.fillRect(x, 0, panelW, S);
  }

  // Seams at x = 0 and S/2 (tile-safe).
  for (const sx of [0, panelW]) {
    ctx.fillStyle = rgba('#6b6254', 0.55);
    ctx.fillRect(sx - 1.5, 0, 3, S);
    ctx.fillStyle = rgba(hi, 0.4);
    ctx.fillRect(sx + 1.5, 0, 1.5, S);
  }

  // Rivets along the seams.
  const rivetGap = S / 10;
  const rr = Math.max(2.2, S / 150);
  for (const sx of [panelW * 0.5, panelW, S - rivetGap * 0.5, rivetGap * 0.5]) {
    for (let y = rivetGap * 0.5; y < S; y += rivetGap) {
      const x = sx + (sx % panelW === 0 ? S * 0.02 : 0);
      ctx.fillStyle = rgba('#5a5144', 0.6);
      ctx.beginPath();
      ctx.arc(x + 0.8, y + 1, rr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(hi, 0.85);
      ctx.beginPath();
      ctx.arc(x, y, rr * 0.82, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba('#8b8070', 0.55);
      ctx.beginPath();
      ctx.arc(x + rr * 0.25, y + rr * 0.25, rr * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Chipped paint revealing dark steel + rust bloom.
  for (let i = 0; i < 13; i++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const r = S * (0.012 + rnd() * 0.028);
    const n = 5 + Math.floor(rnd() * 4);
    // rust halo
    ctx.fillStyle = rgba('#9a5630', 0.5);
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rad = r * (1.15 + rnd() * 0.4);
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad * 0.8;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    // dark steel core
    ctx.fillStyle = rgba(rnd() < 0.5 ? '#4a4f52' : '#3a3e41', 0.9);
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + 0.3;
      const rad = r * (0.7 + rnd() * 0.3);
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad * 0.8;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    // paint lip highlight
    ctx.strokeStyle = rgba(hi, 0.5);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx - r * 0.15, cy - r * 0.15, r * 1.28, Math.PI * 0.9, Math.PI * 1.7);
    ctx.stroke();
    // rust drip
    if (rnd() < 0.6) {
      const dl = r * (2 + rnd() * 4);
      const dg = ctx.createLinearGradient(0, cy, 0, cy + dl);
      dg.addColorStop(0, rgba('#a85a2e', 0.45));
      dg.addColorStop(1, rgba('#a85a2e', 0));
      ctx.fillStyle = dg;
      ctx.fillRect(cx - 1.5, cy, 3, dl);
    }
  }

  // Grime + hairline scratches.
  for (let i = 0; i < 5; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.08 + rnd() * 0.12), '#7a6f5d', 0.14);
  }
  for (let i = 0; i < 18; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = S * (0.03 + rnd() * 0.12);
    const ang = (rnd() - 0.5) * 0.6;
    ctx.strokeStyle = rgba(rnd() < 0.5 ? lo : hi, 0.22);
    ctx.lineWidth = 0.8 + rnd() * 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  tileOverlay(ctx, S, S, tiles.fine, 0.22, 'overlay');
  return canvas;
}

// --- Paint, grip, rubber, glass ---------------------------------------------
function paintGrainCanvas(): HTMLCanvasElement {
  const S = 256;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(7101);
  ctx.fillStyle = '#f1f1f1';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.32, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.2, 'overlay');
  for (let i = 0; i < 7; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.2), i % 2 ? '#ffffff' : '#bcbcbc', 0.18);
  }
  // brush / scuff streaks
  for (let i = 0; i < 28; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = S * (0.08 + rnd() * 0.3);
    const ang = (rnd() - 0.5) * 0.5 + (rnd() < 0.3 ? Math.PI / 2 : 0);
    ctx.strokeStyle = rgba(rnd() < 0.5 ? '#8c8c8c' : '#ffffff', 0.1 + rnd() * 0.12);
    ctx.lineWidth = 1 + rnd() * 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  speckle(ctx, rnd, S, 70, ['#8a8a8a', '#ffffff'], 0.8, 2.0, 0.2, 0.4);
  tileOverlay(ctx, S, S, tiles.fine, 0.22, 'overlay');
  // Lift the overall value so the tint color stays saturated.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = 'rgba(190,190,190,0.24)';
  ctx.fillRect(0, 0, S, S);
  ctx.restore();
  return canvas;
}

function drawGripTape(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#19191b';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.26, 'soft-light');
  // Silica grit.
  speckle(ctx, rnd, S, Math.round((S * S) / 26), ['#3b3b42', '#0d0d0f', '#2a2a30'], 0.5, 1.3, 0.35, 0.7);
  speckle(ctx, rnd, S, Math.round((S * S) / 110), ['#63636b', '#8a8a92'], 0.5, 1.2, 0.25, 0.5);
  // Diagonal scuffs (from slides and shoe wear).
  for (let i = 0; i < 7; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = S * (0.2 + rnd() * 0.4);
    const ang = -0.5 + (rnd() - 0.5) * 0.4;
    const g = ctx.createLinearGradient(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    g.addColorStop(0, 'rgba(95,95,105,0)');
    g.addColorStop(0.5, 'rgba(95,95,105,0.28)');
    g.addColorStop(1, 'rgba(95,95,105,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = S * (0.012 + rnd() * 0.022);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  // Roughness variation via slightly lighter worn patches.
  for (let i = 0; i < 3; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.12), '#3a3a42', 0.22);
  }
  return canvas;
}

function drawGripTapeBump(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#6e6e6e';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.fine, 0.5, 'overlay');
  speckle(ctx, rnd, S, Math.round((S * S) / 30), ['#e8e8e8', '#3c3c3c', '#bdbdbd'], 0.6, 1.5, 0.4, 0.8);
  return canvas;
}

function drawRubber(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#202022';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.3, 'soft-light');
  speckle(ctx, rnd, S, Math.round(S * 2.2), ['#323236', '#131315', '#44444a'], 0.6, 1.6, 0.3, 0.55);
  // dusty scuffs
  for (let i = 0; i < 6; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.07 + rnd() * 0.12), '#6d6a66', 0.12 + rnd() * 0.08);
  }
  for (let i = 0; i < 9; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = S * (0.05 + rnd() * 0.14);
    const ang = rnd() * Math.PI;
    ctx.strokeStyle = rgba('#585860', 0.25);
    ctx.lineWidth = 1 + rnd() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  // faint molded ribs
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let x = 0; x < S; x += S / 8) ctx.fillRect(x, 0, 1.5, S);
  tileOverlay(ctx, S, S, tiles.fine, 0.25, 'overlay');
  return canvas;
}

function drawGlass(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const rnd = mulberry32(seed);
  // Tinted translucent base.
  const base = ctx.createLinearGradient(0, 0, S * 0.4, S);
  base.addColorStop(0, 'rgba(122,188,206,0.58)');
  base.addColorStop(0.55, 'rgba(86,156,178,0.48)');
  base.addColorStop(1, 'rgba(58,124,148,0.6)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  // Broad diagonal sky reflection.
  ctx.save();
  ctx.translate(S * 0.5, S * 0.5);
  ctx.rotate(-0.62);
  const bands: [number, number, number][] = [
    [-S * 0.22, S * 0.1, 0.34],
    [-S * 0.08, S * 0.035, 0.26],
    [S * 0.06, S * 0.14, 0.2],
    [S * 0.26, S * 0.045, 0.3],
  ];
  for (const [offset, w, a] of bands) {
    const g = ctx.createLinearGradient(offset - w, 0, offset + w, 0);
    g.addColorStop(0, 'rgba(255,244,226,0)');
    g.addColorStop(0.5, `rgba(255,244,226,${a})`);
    g.addColorStop(1, 'rgba(255,244,226,0)');
    ctx.fillStyle = g;
    ctx.fillRect(offset - w, -S, w * 2, S * 2);
  }
  // hint of warm sun tint in one streak
  const warm = ctx.createLinearGradient(-S * 0.06, 0, S * 0.02, 0);
  warm.addColorStop(0, 'rgba(255,190,130,0)');
  warm.addColorStop(0.5, 'rgba(255,190,130,0.22)');
  warm.addColorStop(1, 'rgba(255,190,130,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(-S * 0.06, -S, S * 0.08, S * 2);
  ctx.restore();
  // Dusty lower edge and faint specks.
  const dust = ctx.createLinearGradient(0, S * 0.72, 0, S);
  dust.addColorStop(0, 'rgba(230,215,190,0)');
  dust.addColorStop(1, 'rgba(230,215,190,0.24)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, S * 0.72, S, S * 0.28);
  speckle(ctx, rnd, S, 60, ['#ffffff', '#d8eef0'], 0.6, 1.8, 0.18, 0.4);
  return canvas;
}

// --- Tile, dirt, sand, water, coping, terracotta -----------------------------
interface TilePalette {
  grout: string; cream: string; terracotta: string; marigold: string;
  teal: string; deep: string; coral: string; hi: string; lo: string;
}

const TILE_PAL: TilePalette = {
  grout: '#b3a084', cream: '#f1e3c8', terracotta: '#cf7350', marigold: '#eeb64a',
  teal: '#2f8f9a', deep: '#1f6b78', coral: '#d9613f', hi: '#ffffff', lo: '#3a2a1a',
};
const TILE_GRAY: TilePalette = {
  grout: '#3a3a3a', cream: '#c6c6c6', terracotta: '#b2b2b2', marigold: '#bcbcbc',
  teal: '#a4a4a4', deep: '#989898', coral: '#a8a8a8', hi: '#e6e6e6', lo: '#383838',
};

const TILE_PATTERN: readonly string[] = ['T C C T', 'C M M C', 'C M M C', 'T C C T'];

function paintDiamond(ctx: Ctx, cx: number, cy: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
}

function drawTile(size: number, seed: number, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const pal = bump ? TILE_GRAY : TILE_PAL;
  const N = 4;
  const tw = S / N;
  const gap = Math.max(3, S * 0.011);
  const inset = gap / 2;

  ctx.fillStyle = pal.grout;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.3, 'soft-light');

  for (let r = 0; r < N; r++) {
    const types = TILE_PATTERN[r].split(' ');
    for (let c = 0; c < N; c++) {
      const type = types[c];
      const x = c * tw + inset;
      const y = r * tw + inset;
      const w = tw - gap;
      const cx = x + w / 2;
      const cy = y + w / 2;
      const base = type === 'T' ? pal.terracotta : type === 'M' ? pal.marigold : pal.cream;
      ctx.fillStyle = base;
      ctx.fillRect(x, y, w, w);

      if (type === 'T') {
        // Terracotta tile with cream diamond + teal heart.
        paintDiamond(ctx, cx, cy, w * 0.3, pal.cream);
        paintDiamond(ctx, cx, cy, w * 0.17, pal.teal);
        paintDiamond(ctx, cx, cy, w * 0.07, pal.marigold);
        for (const [sx, sy] of [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]] as const) {
          ctx.fillStyle = pal.marigold;
          ctx.beginPath();
          ctx.arc(x + w * sx, y + w * sy, w * 0.045, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (type === 'C') {
        // Cream tile with marigold corners and teal centre.
        for (const [sx, sy] of [[0.19, 0.19], [0.81, 0.19], [0.19, 0.81], [0.81, 0.81]] as const) {
          paintDiamond(ctx, x + w * sx, y + w * sy, w * 0.085, pal.marigold);
        }
        paintDiamond(ctx, cx, cy, w * 0.19, pal.teal);
        paintDiamond(ctx, cx, cy, w * 0.08, pal.cream);
      } else {
        // Marigold sun tile: teal ring, cream core, coral heart, cream rays.
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
          ctx.save();
          ctx.translate(cx + Math.cos(a) * w * 0.37, cy + Math.sin(a) * w * 0.37);
          ctx.rotate(a);
          ctx.fillStyle = pal.cream;
          ctx.beginPath();
          ctx.moveTo(w * 0.075, 0);
          ctx.lineTo(-w * 0.035, -w * 0.045);
          ctx.lineTo(-w * 0.035, w * 0.045);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = pal.teal;
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.27, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.cream;
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.coral;
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.07, 0, Math.PI * 2);
        ctx.fill();
      }

      // Glaze bevel: light top-left, shadow bottom-right.
      if (!bump) {
        ctx.fillStyle = rgba(pal.hi, 0.42);
        ctx.fillRect(x, y, w, 2.5);
        ctx.fillRect(x, y, 2.5, w);
        ctx.fillStyle = rgba(pal.lo, 0.34);
        ctx.fillRect(x, y + w - 2.5, w, 2.5);
        ctx.fillRect(x + w - 2.5, y, 2.5, w);
        // glaze sheen
        const g = ctx.createLinearGradient(x, y, x + w, y + w);
        g.addColorStop(0, 'rgba(255,255,255,0.16)');
        g.addColorStop(0.35, 'rgba(255,255,255,0)');
        g.addColorStop(1, 'rgba(40,20,10,0.1)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, w);
        // hand-painted imperfection specks
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = rgba(rnd() < 0.5 ? pal.cream : pal.lo, 0.16 + rnd() * 0.14);
          ctx.fillRect(x + rnd() * w, y + rnd() * w, 2 + rnd() * 2, 2 + rnd() * 2);
        }
      } else {
        ctx.fillStyle = rgba(pal.hi, 0.35);
        ctx.fillRect(x, y, w, 2.5);
        ctx.fillRect(x, y, 2.5, w);
        ctx.fillStyle = rgba(pal.lo, 0.4);
        ctx.fillRect(x, y + w - 2.5, w, 2.5);
        ctx.fillRect(x + w - 2.5, y, 2.5, w);
      }
    }
  }

  tileOverlay(ctx, S, S, tiles.cloud, bump ? 0.25 : 0.22, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.4 : 0.16, 'overlay');
  if (!bump) {
    // A little age: grime in the grout lines.
    for (let i = 0; i < 4; i++) softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.06 + rnd() * 0.1), '#5c4a34', 0.14);
  }
  return canvas;
}

interface DirtPalette { base: string; dark: string; light: string; pebble: string; pebbleHi: string; }

const DIRT_PAL: DirtPalette = {
  base: '#8a6948', dark: '#5f4630', light: '#b08c60', pebble: '#7b7a78', pebbleHi: '#cfc6b4',
};
const SAND_PAL: DirtPalette = {
  base: '#e3c58d', dark: '#c2a06a', light: '#f6e3ba', pebble: '#d8c49a', pebbleHi: '#fff4dc',
};
const EARTH_GRAY: DirtPalette = {
  base: '#808080', dark: '#565656', light: '#aeaeae', pebble: '#9a9a9a', pebbleHi: '#dcdcdc',
};

function drawDirt(size: number, seed: number, pal: DirtPalette, bump: boolean, sandy: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.5, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.34, 'overlay');

  for (let i = 0; i < 9; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.2), i % 2 ? pal.dark : pal.light, 0.24 + rnd() * 0.12);
  }
  if (sandy) {
    // Wind ripples.
    for (let i = 0; i < 5; i++) {
      strokeWave(ctx, S, {
        y0: rnd() * S, amp: S * (0.018 + rnd() * 0.03), k: 2 + Math.floor(rnd() * 3), phase: rnd() * 6.28,
      }, rgba(pal.dark, 0.2), S * (0.02 + rnd() * 0.025));
      strokeWave(ctx, S, {
        y0: rnd() * S, amp: S * (0.018 + rnd() * 0.03), k: 2 + Math.floor(rnd() * 3), phase: rnd() * 6.28,
      }, rgba(pal.light, 0.24), S * 0.014);
    }
  } else {
    // Clods and dry cracks.
    for (let i = 0; i < 3; i++) {
      drawCrack(ctx, rnd, rnd() * S, rnd() * S, rnd() * Math.PI * 2, S * 0.2, Math.max(1, S / 220), rgba(pal.dark, 0.55), 2, S);
    }
  }
  // Pebbles.
  const pebbles = sandy ? 26 : 44;
  for (let i = 0; i < pebbles; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rx = (sandy ? 1.6 : 2.4) + rnd() * (sandy ? 2.2 : 4.5);
    const ry = rx * (0.55 + rnd() * 0.35);
    ctx.fillStyle = rgba(pal.dark, 0.5);
    ctx.beginPath();
    ctx.ellipse(x + rx * 0.2, y + ry * 0.3, rx, ry, rnd(), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(i % 3 === 0 ? pal.pebbleHi : pal.pebble, 0.85);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rnd(), 0, Math.PI * 2);
    ctx.fill();
  }
  speckle(ctx, rnd, S, Math.round((S * S) / (sandy ? 24 : 34)), [pal.light, pal.dark, pal.pebbleHi], 0.5, 1.6, 0.2, 0.5);
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.45 : 0.26, 'overlay');
  return canvas;
}

interface WaterPalette { base: string; deep: string; mid: string; crest: string; foam: string; glint: string; }

const WATER_PAL: WaterPalette = {
  base: '#2b8b96', deep: '#1c6570', mid: '#3fa2aa', crest: '#7cc9c6', foam: '#c9efe4', glint: '#ffe2b0',
};
const WATER_GRAY: WaterPalette = {
  base: '#7e7e7e', deep: '#484848', mid: '#9a9a9a', crest: '#c4c4c4', foam: '#e6e6e6', glint: '#ffffff',
};

function drawWater(size: number, seed: number, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const pal = bump ? WATER_GRAY : WATER_PAL;
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.42, 'soft-light');

  // Deep troughs.
  for (let i = 0; i < 7; i++) {
    strokeWave(ctx, S, {
      y0: rnd() * S, amp: S * (0.02 + rnd() * 0.035), k: 2 + Math.floor(rnd() * 3), phase: rnd() * 6.28,
      amp2: S * 0.012, k2: 7, phase2: rnd() * 6.28,
    }, rgba(pal.deep, 0.5), S * (0.025 + rnd() * 0.035));
  }
  // Mid-tone swells.
  for (let i = 0; i < 8; i++) {
    strokeWave(ctx, S, {
      y0: rnd() * S, amp: S * (0.018 + rnd() * 0.03), k: 2 + Math.floor(rnd() * 4), phase: rnd() * 6.28,
      amp2: S * 0.01, k2: 6, phase2: rnd() * 6.28,
    }, rgba(pal.mid, 0.55), S * (0.02 + rnd() * 0.03));
  }
  // Foam crests.
  for (let i = 0; i < 11; i++) {
    strokeWave(ctx, S, {
      y0: rnd() * S, amp: S * (0.012 + rnd() * 0.022), k: 3 + Math.floor(rnd() * 4), phase: rnd() * 6.28,
      amp2: S * 0.008, k2: 8, phase2: rnd() * 6.28,
    }, rgba(pal.crest, 0.55 + rnd() * 0.25), S * (0.006 + rnd() * 0.008));
  }
  // Whitecap dabs.
  for (let i = 0; i < 12; i++) {
    const y0 = rnd() * S;
    const k = 3 + Math.floor(rnd() * 3);
    const ph = rnd() * 6.28;
    const x0 = rnd() * S;
    for (let j = 0; j < 3; j++) {
      const x = (x0 + j * S * 0.03) % S;
      const y = y0 + Math.sin((x / S) * Math.PI * 2 * k + ph) * S * 0.02;
      ctx.strokeStyle = rgba(pal.foam, 0.5 - j * 0.12);
      ctx.lineWidth = S * (0.008 - j * 0.0015);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + S * 0.018, y - S * 0.004);
      ctx.stroke();
    }
  }
  // Warm golden-hour sun glints.
  if (!bump) {
    for (let i = 0; i < 26; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const len = S * (0.012 + rnd() * 0.03);
      ctx.fillStyle = rgba(pal.glint, 0.35 + rnd() * 0.4);
      ctx.fillRect(x, y, len, 2.2);
    }
  }
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.42 : 0.14, 'overlay');
  return canvas;
}

function drawCoping(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#a8dccd';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.45, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.2, 'overlay');
  for (let i = 0; i < 7; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.18), i % 2 ? '#d6f2e8' : '#6aa99d', 0.3);
  }
  // Wax / truck scuffs along the riding edge (horizontal).
  for (let i = 0; i < 16; i++) {
    const y = rnd() * S;
    const x = rnd() * S;
    const len = S * (0.1 + rnd() * 0.4);
    ctx.strokeStyle = rgba(i % 3 === 0 ? '#4d7f76' : '#e6faf2', 0.22 + rnd() * 0.2);
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (rnd() - 0.5) * 3);
    ctx.stroke();
    if (x + len > S) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(x + len - S, y);
      ctx.stroke();
    }
  }
  // Chipped spots.
  for (let i = 0; i < 5; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.015 + rnd() * 0.02), '#3f6b64', 0.5);
  }
  speckle(ctx, rnd, S, 160, ['#d6f2e8', '#4d7f76'], 0.6, 1.8, 0.2, 0.45);
  tileOverlay(ctx, S, S, tiles.fine, 0.16, 'overlay');
  return canvas;
}

interface StuccoPalette { base: string; light: string; dark: string; stain: string; }

const TERRACOTTA_PAL: StuccoPalette = { base: '#bf5f40', light: '#d87c57', dark: '#90422d', stain: '#6f3223' };
const STUCCO_GRAY: StuccoPalette = { base: '#808080', light: '#b0b0b0', dark: '#585858', stain: '#6a6a6a' };

function drawStucco(size: number, seed: number, pal: StuccoPalette, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.5, 'soft-light');
  tileOverlay(ctx, S, S, tiles.coarse, 0.4, 'overlay');
  for (let i = 0; i < 9; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.2), i % 2 ? pal.light : pal.dark, 0.2 + rnd() * 0.12);
  }
  // Hand-troweled arcs.
  for (let i = 0; i < 8; i++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const r = S * (0.08 + rnd() * 0.18);
    ctx.strokeStyle = rgba(i % 2 ? pal.light : pal.dark, 0.14 + rnd() * 0.1);
    ctx.lineWidth = S * (0.012 + rnd() * 0.02);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, rnd() * Math.PI, rnd() * Math.PI + 1 + rnd() * 1.4);
    ctx.stroke();
  }
  // Pits and sunny speckle.
  speckle(ctx, rnd, S, Math.round((S * S) / 220), [pal.light, pal.dark], 0.7, 2.0, 0.16, 0.38);
  for (let i = 0; i < 3; i++) softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.04 + rnd() * 0.08), pal.stain, 0.24);
  tileOverlay(ctx, S, S, tiles.fine, bump ? 0.42 : 0.22, 'overlay');
  return canvas;
}

// --- Foliage & odds and ends -------------------------------------------------
function drawPalmLeaf(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#4a8a3c';
  ctx.fillRect(0, 0, S, S);
  // Diagonal leaflet bands fanning from a central rib.
  const ribX = S * 0.5;
  const greens = ['#3b7634', '#5a9a45', '#72ac4e', '#427f38', '#88b85a'];
  for (let y = -S; y < S * 2; y += S * 0.045) {
    const side = Math.floor(y / (S * 0.045)) % 2 === 0 ? 1 : -1;
    const col = greens[Math.floor(rnd() * greens.length)];
    ctx.strokeStyle = rgba(col, 0.75);
    ctx.lineWidth = S * (0.018 + rnd() * 0.012);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ribX, y);
    ctx.quadraticCurveTo(ribX + side * S * 0.22, y - S * 0.05, ribX + side * S * (0.5 + rnd() * 0.08), y - S * 0.17);
    ctx.stroke();
    ctx.strokeStyle = rgba('#2c5c2a', 0.35);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ribX, y + S * 0.028);
    ctx.lineTo(ribX + side * S * 0.48, y - S * 0.13);
    ctx.stroke();
  }
  // A few sun-yellowed leaflet tips.
  for (let i = 0; i < 10; i++) {
    softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.04 + rnd() * 0.05), i % 2 ? '#c9b458' : '#9cc262', 0.35, false);
  }
  // Central rib.
  const g = ctx.createLinearGradient(ribX - S * 0.035, 0, ribX + S * 0.035, 0);
  g.addColorStop(0, 'rgba(70,110,50,0)');
  g.addColorStop(0.5, 'rgba(190,214,120,0.85)');
  g.addColorStop(1, 'rgba(70,110,50,0)');
  ctx.fillStyle = g;
  ctx.fillRect(ribX - S * 0.035, 0, S * 0.07, S);
  ctx.fillStyle = rgba('#d8dd96', 0.65);
  ctx.fillRect(ribX - S * 0.008, 0, S * 0.016, S);
  tileOverlay(ctx, S, S, getNoiseTiles().cloud, 0.25, 'soft-light');
  return canvas;
}

function drawBark(size: number, seed: number, bump: boolean): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  const base = bump ? '#808080' : '#6a4a35';
  const dark = bump ? '#3c3c3c' : '#3b2a1f';
  const light = bump ? '#c8c8c8' : '#93704f';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.4, 'soft-light');
  // Vertical ridges (wrapped horizontally).
  for (let i = 0; i < 34; i++) {
    const x = rnd() * S;
    const amp = S * (0.01 + rnd() * 0.025);
    const k = 1 + Math.floor(rnd() * 2);
    const ph = rnd() * 6.28;
    const isLight = i % 3 === 0;
    ctx.strokeStyle = rgba(isLight ? light : dark, 0.35 + rnd() * 0.3);
    ctx.lineWidth = S * (0.008 + rnd() * 0.022);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let y = 0; y <= S; y += S / 16) {
      const xx = x + Math.sin((y / S) * Math.PI * 2 * k + ph) * amp;
      if (y === 0) ctx.moveTo(xx, y);
      else ctx.lineTo(xx, y);
    }
    ctx.stroke();
  }
  // Horizontal notches.
  for (let i = 0; i < 18; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = S * (0.03 + rnd() * 0.06);
    ctx.strokeStyle = rgba(dark, 0.55);
    ctx.lineWidth = 2 + rnd() * 2.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len / 2, y + 5, x + len, y + 2);
    ctx.stroke();
  }
  tileOverlay(ctx, S, S, tiles.fine, 0.3, 'overlay');
  return canvas;
}

function drawCardboard(size: number, seed: number): HTMLCanvasElement {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(seed);
  ctx.fillStyle = '#b98b5c';
  ctx.fillRect(0, 0, S, S);
  tileOverlay(ctx, S, S, tiles.cloud, 0.42, 'soft-light');
  // Corrugation ribs.
  for (let y = 0; y < S; y += 8) {
    ctx.fillStyle = 'rgba(80,52,28,0.14)';
    ctx.fillRect(0, y, S, 2);
    ctx.fillStyle = 'rgba(255,226,180,0.12)';
    ctx.fillRect(0, y + 2, S, 2);
  }
  for (let i = 0; i < 6; i++) softBlob(ctx, S, rnd() * S, rnd() * S, S * (0.08 + rnd() * 0.16), i % 2 ? '#8f6a42' : '#d8ad7a', 0.28);
  // Packing tape strip.
  ctx.save();
  ctx.translate(S * 0.5, S * 0.5);
  ctx.rotate(0.04);
  ctx.fillStyle = 'rgba(222,196,144,0.62)';
  ctx.fillRect(-S * 0.09, -S, S * 0.18, S * 2);
  ctx.fillStyle = 'rgba(255,240,205,0.35)';
  ctx.fillRect(-S * 0.09, -S, S * 0.025, S * 2);
  ctx.strokeStyle = 'rgba(110,80,45,0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(S * 0.09, -S);
  ctx.lineTo(S * 0.09, S);
  ctx.stroke();
  ctx.restore();
  // Creases.
  for (let i = 0; i < 3; i++) {
    const x0 = rnd() * S;
    const y0 = rnd() * S;
    ctx.strokeStyle = rgba('#6e4e30', 0.35);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + (rnd() - 0.5) * S * 0.4, y0 + (rnd() - 0.5) * S * 0.3);
    ctx.stroke();
  }
  // Stamp: "this side up" arrows + fragile glass glyph, hand-stamped.
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#5a3e26';
  ctx.fillStyle = '#5a3e26';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const ax = S * 0.76;
  const ay = S * 0.72;
  for (const dx of [-16, 0, 16]) {
    ctx.beginPath();
    ctx.moveTo(ax + dx, ay + 18);
    ctx.lineTo(ax + dx, ay - 14);
    ctx.moveTo(ax + dx - 9, ay - 4);
    ctx.lineTo(ax + dx, ay - 16);
    ctx.lineTo(ax + dx + 9, ay - 4);
    ctx.stroke();
  }
  ctx.strokeRect(S * 0.14, S * 0.2, S * 0.2, S * 0.11);
  ctx.font = '700 16px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FRAGILE', S * 0.24, S * 0.255);
  ctx.restore();
  speckle(ctx, rnd, S, 140, ['#6e4e30', '#e0b888'], 0.6, 1.8, 0.16, 0.34);
  tileOverlay(ctx, S, S, tiles.fine, 0.22, 'overlay');
  return canvas;
}

// --- Street art: graffiti & mural -------------------------------------------
type PaintFill = string | CanvasGradient;

function paintBlob(
  ctx: Ctx, cx: number, cy: number, r: number, rnd: Rng,
  fill: PaintFill | null, stroke: string | null = null, strokeW = 0, sides = 12, squash = 0.85,
): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + (rnd() - 0.5) * 0.25;
    const rr = r * (0.78 + rnd() * 0.34);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * squash]);
  }
  ctx.beginPath();
  const last = pts[sides - 1];
  const first = pts[0];
  ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  for (let i = 0; i < sides; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % sides];
    ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke && strokeW > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeW;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function paintStar(
  ctx: Ctx, cx: number, cy: number, rOuter: number, rInner: number, points: number,
  rot: number, fill: PaintFill, stroke: string | null, strokeW: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = rot + (i / (points * 2)) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke && strokeW > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeW;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function paintText(
  ctx: Ctx, text: string, x: number, y: number, font: string, fill: PaintFill,
  stroke: string | null, strokeW: number, rot = 0, align: CanvasTextAlign = 'center',
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (stroke && strokeW > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeW;
    ctx.strokeText(text, 0, 0);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function paintDrip(ctx: Ctx, x: number, y: number, len: number, width: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + len);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y + len, width * 0.78, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintSplatter(
  ctx: Ctx, rnd: Rng, cx: number, cy: number, radius: number, count: number,
  colors: readonly string[], rMax: number,
): void {
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const d = radius * Math.sqrt(rnd());
    const r = rMax * (0.25 + rnd() * 0.75);
    ctx.fillStyle = rgba(colors[Math.floor(rnd() * colors.length)], 0.5 + rnd() * 0.45);
    ctx.beginPath();
    ctx.ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, r * (0.5 + rnd() * 0.5), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintHalftone(
  ctx: Ctx, x0: number, y0: number, cols: number, rows: number, spacing: number,
  rMax: number, color: string, fadeToRight = true,
): void {
  ctx.save();
  ctx.fillStyle = color;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = fadeToRight ? c / Math.max(1, cols - 1) : r / Math.max(1, rows - 1);
      const rad = rMax * (1 - t * 0.85);
      if (rad <= 0.3) continue;
      ctx.beginPath();
      ctx.arc(x0 + c * spacing + (r % 2) * spacing * 0.5, y0 + r * spacing, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const ART_FONT = 'Impact, "Arial Black", "Haettenschweiler", "Arial Narrow Bold", sans-serif';

function drawGraffitiA(size: number): HTMLCanvasElement {
  const S = size;
  const k = S / 512;
  const canvas = drawConcrete(S, 4101, { base: '#8f8a80', light: '#b0aa9e', dark: '#66625b', stain: '#4e4a45' });
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(8801);
  ctx.save();
  ctx.scale(k, k);

  // Backing sprays: deep purple + teal + coral mass.
  softBlob(ctx, S / k, 150, 290, 250, '#3a1f58', 0.75, false);
  softBlob(ctx, S / k, 370, 210, 240, '#2a1745', 0.7, false);
  paintBlob(ctx, 118, 232, 108, rnd, '#1f8a8c', '#0f4a52', 10);
  paintBlob(ctx, 418, 168, 92, rnd, '#2f8f9a', '#123f4a', 9);
  paintBlob(ctx, 250, 128, 80, rnd, '#e5613f', '#7a2a18', 9);
  paintBlob(ctx, 168, 372, 92, rnd, '#f2b33d', '#7a4c10', 9);
  // Purple wave behind the word.
  ctx.save();
  ctx.fillStyle = '#4a2a72';
  ctx.beginPath();
  ctx.moveTo(30, 300);
  ctx.quadraticCurveTo(160, 210, 300, 262);
  ctx.quadraticCurveTo(420, 300, 492, 214);
  ctx.lineTo(500, 330);
  ctx.quadraticCurveTo(360, 392, 200, 352);
  ctx.quadraticCurveTo(100, 330, 24, 378);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // Yellow lightning bolt + pink arrow.
  ctx.fillStyle = '#ffd166';
  ctx.strokeStyle = '#1a1615';
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(66, 96);
  ctx.lineTo(124, 60);
  ctx.lineTo(104, 106);
  ctx.lineTo(152, 96);
  ctx.lineTo(72, 176);
  ctx.lineTo(96, 126);
  ctx.lineTo(54, 134);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#e3437a';
  ctx.beginPath();
  ctx.moveTo(436, 330);
  ctx.lineTo(488, 356);
  ctx.lineTo(436, 382);
  ctx.lineTo(448, 356);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Big outlined throw-up: GRIPTAPE.
  const font = `900 96px ${ART_FONT}`;
  const grad = ctx.createLinearGradient(0, 196, 0, 330);
  grad.addColorStop(0, '#fff4dc');
  grad.addColorStop(0.45, '#ffd166');
  grad.addColorStop(1, '#ff9a4d');
  const rot = -0.085;
  paintText(ctx, 'GRIPTAPE', 264, 272, font, '#2a1745', null, 0, rot);
  ctx.save();
  ctx.translate(6, 7);
  paintText(ctx, 'GRIPTAPE', 264, 272, font, 'rgba(26,22,21,0.9)', null, 0, rot);
  ctx.restore();
  paintText(ctx, 'GRIPTAPE', 256, 266, font, grad, '#1a1615', 18, rot);
  ctx.save();
  ctx.translate(-2.5, -2.5);
  ctx.globalAlpha = 0.55;
  paintText(ctx, 'GRIPTAPE', 256, 266, font, 'rgba(0,0,0,0)', '#fff4dc', 3.5, rot);
  ctx.restore();

  // Paint drips off the letters.
  for (const [dx, dy, dl, col] of [
    [86, 322, 46, '#ffd166'], [148, 330, 30, '#ff9a4d'], [226, 338, 40, '#ffd166'],
    [318, 330, 26, '#ff9a4d'], [392, 312, 42, '#ffd166'], [442, 292, 24, '#ff9a4d'],
  ] as const) {
    paintDrip(ctx, dx, dy, dl, 7, col);
  }
  // Sparkles & stars.
  paintStar(ctx, 96, 112, 22, 9, 4, 0.2, '#fff4dc', '#1a1615', 5);
  paintStar(ctx, 452, 112, 18, 7, 4, 0.6, '#e3437a', '#1a1615', 5);
  paintStar(ctx, 398, 400, 16, 7, 5, 0.1, '#b9d44a', '#1a1615', 4);
  // Highlight dashes on the bubble shapes.
  ctx.strokeStyle = 'rgba(255,244,220,0.85)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (const [x0, y0, x1, y1] of [[80, 196, 104, 180], [394, 138, 414, 128], [146, 344, 172, 338], [218, 104, 238, 96]] as const) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  // Marker tag scribble.
  ctx.strokeStyle = '#f5ead6';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(330, 458);
  ctx.lineTo(352, 440);
  ctx.lineTo(360, 462);
  ctx.lineTo(382, 442);
  ctx.lineTo(392, 460);
  ctx.lineTo(418, 444);
  ctx.stroke();
  paintStar(ctx, 438, 452, 10, 4, 5, 0, '#ffd166', '#1a1615', 3);
  paintText(ctx, 'EST. MARISOL', 360, 486, '700 19px "Arial Narrow", Arial, sans-serif', '#f5ead6', '#1a1615', 4, 0);
  // Halftone + splatter.
  paintHalftone(ctx, 28, 396, 6, 4, 13, 4.6, 'rgba(143,208,200,0.8)', true);
  paintHalftone(ctx, 398, 44, 5, 4, 12, 4.2, 'rgba(227,67,122,0.8)', false);
  paintSplatter(ctx, rnd, 256, 256, 235, 46, ['#ffd166', '#e3437a', '#8fd0c8', '#fff4dc', '#1a1615'], 4.5);
  ctx.restore();

  // Let the wall breathe through the paint.
  tileOverlay(ctx, S, S, tiles.cloud, 0.22, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, 0.18, 'overlay');
  return canvas;
}

function drawGraffitiB(size: number): HTMLCanvasElement {
  const S = size;
  const k = S / 512;
  const canvas = drawConcrete(S, 4102, { base: '#98928a', light: '#b8b1a6', dark: '#736e67', stain: '#57534d' });
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(8802);
  ctx.save();
  ctx.scale(k, k);

  // Sunburst rays behind the piece.
  ctx.save();
  ctx.translate(120, 90);
  for (let i = 0; i < 9; i++) {
    const a0 = -0.1 + i * 0.2;
    const a1 = a0 + 0.1;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,209,102,0.85)' : 'rgba(242,179,61,0.75)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a0) * 560, Math.sin(a0) * 560);
    ctx.lineTo(Math.cos(a1) * 560, Math.sin(a1) * 560);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Colour field.
  softBlob(ctx, S / k, 256, 280, 260, 'rgba(58,31,88,0.55)', 0.9, false);
  paintBlob(ctx, 250, 268, 196, rnd, '#6b35a0', '#2e1650', 12, 14, 0.8);
  paintBlob(ctx, 420, 340, 104, rnd, '#e3437a', '#6e1a3c', 10);
  paintBlob(ctx, 96, 376, 92, rnd, '#1f8a8c', '#0e444c', 10);
  paintBlob(ctx, 430, 150, 70, rnd, '#f2b33d', '#7a4c10', 8);

  // Zigzag splash lines.
  ctx.strokeStyle = '#8fd0c8';
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(30, 440);
  ctx.lineTo(74, 410);
  ctx.lineTo(104, 438);
  ctx.lineTo(142, 408);
  ctx.stroke();

  // Crown above the M.
  ctx.fillStyle = '#ffd166';
  ctx.strokeStyle = '#1a1615';
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(74, 122);
  ctx.lineTo(60, 62);
  ctx.lineTo(96, 94);
  ctx.lineTo(122, 44);
  ctx.lineTo(150, 96);
  ctx.lineTo(186, 66);
  ctx.lineTo(168, 126);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  for (const [cx, cy] of [[60, 56], [122, 38], [186, 60]] as const) {
    ctx.fillStyle = '#e5613f';
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // BIG piece: MARISOL.
  const font = `900 104px ${ART_FONT}`;
  const grad = ctx.createLinearGradient(0, 170, 0, 320);
  grad.addColorStop(0, '#fff7e4');
  grad.addColorStop(0.55, '#ffd166');
  grad.addColorStop(1, '#f08a3c');
  const rot = -0.055;
  paintText(ctx, 'MARISOL', 262, 292, font, '#e3437a', null, 0, rot);
  paintText(ctx, 'MARISOL', 252, 268, font, '#1a1615', '#1a1615', 20, rot);
  paintText(ctx, 'MARISOL', 250, 264, font, grad, '#1a1615', 15, rot);
  ctx.save();
  ctx.translate(-2, -2);
  ctx.globalAlpha = 0.5;
  paintText(ctx, 'MARISOL', 250, 264, font, 'rgba(0,0,0,0)', '#fff7e4', 3.2, rot);
  ctx.restore();

  // Drips.
  for (const [dx, dy, dl, col] of [
    [74, 324, 38, '#ffd166'], [140, 334, 22, '#f08a3c'], [210, 340, 44, '#ffd166'],
    [300, 334, 30, '#f08a3c'], [378, 322, 46, '#ffd166'], [438, 304, 24, '#f08a3c'],
  ] as const) {
    paintDrip(ctx, dx, dy, dl, 7.5, col);
  }
  // Secondary hand-style line.
  paintText(ctx, 'BAY PRIDE', 150, 420, `900 40px ${ART_FONT}`, '#8fd0c8', '#1a1615', 9, -0.03);
  // Stars.
  paintStar(ctx, 420, 446, 30, 13, 5, 0.2, '#e3437a', '#1a1615', 6);
  paintStar(ctx, 466, 398, 14, 6, 4, 0.5, '#ffd166', '#1a1615', 4);
  paintStar(ctx, 36, 250, 16, 7, 4, 0.1, '#fff7e4', '#1a1615', 4);
  // Halftone + splatter.
  paintHalftone(ctx, 398, 52, 6, 4, 12, 4.5, 'rgba(143,208,200,0.85)', false);
  paintHalftone(ctx, 28, 460, 7, 3, 12, 4.2, 'rgba(255,209,102,0.8)', true);
  paintSplatter(ctx, rnd, 256, 276, 240, 44, ['#ffd166', '#e3437a', '#8fd0c8', '#fff7e4', '#1a1615'], 4.4);
  ctx.restore();

  tileOverlay(ctx, S, S, tiles.cloud, 0.22, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, 0.18, 'overlay');
  return canvas;
}

function drawGraffitiC(size: number): HTMLCanvasElement {
  const S = size;
  const k = S / 512;
  const canvas = drawConcrete(S, 4103, { base: '#4e6068', light: '#6c8088', dark: '#35444b', stain: '#243138' });
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(8803);
  ctx.save();
  ctx.scale(k, k);

  // Dark teal backdrop cloud.
  softBlob(ctx, S / k, 256, 290, 260, 'rgba(16,44,54,0.72)', 0.85, false);
  // Geometric color wedges.
  ctx.fillStyle = '#e3437a';
  ctx.beginPath();
  ctx.moveTo(14, 300);
  ctx.lineTo(92, 262);
  ctx.lineTo(64, 380);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f2b33d';
  ctx.beginPath();
  ctx.moveTo(498, 180);
  ctx.lineTo(430, 210);
  ctx.lineTo(462, 286);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#b9d44a';
  ctx.beginPath();
  ctx.moveTo(452, 462);
  ctx.lineTo(498, 420);
  ctx.lineTo(490, 486);
  ctx.closePath();
  ctx.fill();
  // Decorative circles.
  for (const [cx, cy, r, col] of [[60, 130, 26, '#1f8a8c'], [74, 186, 12, '#e3437a'], [452, 330, 18, '#8fd0c8']] as const) {
    ctx.fillStyle = col;
    ctx.strokeStyle = '#1a1615';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Cassette tape (top-left).
  ctx.save();
  ctx.translate(136, 118);
  ctx.rotate(-0.1);
  ctx.fillStyle = '#1a1615';
  ctx.fillRect(-92, -58, 190, 122);
  ctx.fillStyle = '#f5ead6';
  ctx.beginPath();
  ctx.roundRect(-84, -50, 174, 106, 10);
  ctx.fill();
  ctx.fillStyle = '#e5613f';
  ctx.fillRect(-84, -50, 174, 22);
  ctx.fillStyle = '#1a1615';
  ctx.fillRect(-64, -16, 134, 42);
  ctx.fillStyle = '#f5ead6';
  for (const rx of [-36, 36]) {
    ctx.beginPath();
    ctx.arc(rx, 5, 17, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#1a1615';
  for (const rx of [-36, 36]) {
    ctx.beginPath();
    ctx.arc(rx, 5, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#1a1615';
  ctx.fillRect(-52, 37, 104, 8);
  ctx.fillStyle = '#8fd0c8';
  ctx.fillRect(-52, 51, 104, 2);
  ctx.restore();

  // Radio waves (top-right).
  ctx.save();
  ctx.translate(446, 92);
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i % 2 === 0 ? '#ffd166' : '#f5ead6';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 30 + i * 26, -0.85, 0.85);
    ctx.stroke();
  }
  ctx.fillStyle = '#e3437a';
  ctx.strokeStyle = '#1a1615';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Text stack: SIDEWALK / RADIO / 101.3 FM.
  paintText(ctx, 'SIDEWALK', 256, 208, `900 58px ${ART_FONT}`, '#f5ead6', '#1a1615', 11, -0.03);
  const grad = ctx.createLinearGradient(0, 250, 0, 360);
  grad.addColorStop(0, '#ffe08a');
  grad.addColorStop(0.5, '#f2b33d');
  grad.addColorStop(1, '#f08a3c');
  paintText(ctx, 'RADIO', 262, 310, `900 132px ${ART_FONT}`, '#1f8a8c', null, 0, -0.04);
  paintText(ctx, 'RADIO', 256, 302, `900 132px ${ART_FONT}`, '#1a1615', '#1a1615', 22, -0.04);
  paintText(ctx, 'RADIO', 254, 298, `900 132px ${ART_FONT}`, grad, '#1a1615', 16, -0.04);
  paintText(ctx, '101.3 FM', 256, 396, `900 52px ${ART_FONT}`, '#e3437a', '#1a1615', 12, 0.015);
  paintStar(ctx, 96, 396, 18, 8, 5, 0.2, '#8fd0c8', '#1a1615', 4);
  paintStar(ctx, 416, 398, 18, 8, 5, 0.5, '#8fd0c8', '#1a1615', 4);

  // Sound-wave underline.
  for (const [off, col, lw] of [[0, '#e3437a', 8], [16, '#8fd0c8', 7], [32, '#f5ead6', 5]] as const) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 40; x <= 472; x += 12) {
      const y = 446 + off + Math.sin((x / 432) * Math.PI * 2 * 3) * 10;
      if (x === 40) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Drips + highlights + splatter.
  for (const [dx, dy, dl, col] of [[118, 382, 34, '#f2b33d'], [196, 392, 22, '#f08a3c'], [310, 392, 36, '#f2b33d'], [386, 380, 26, '#f08a3c'], [238, 352, 24, '#ffd166']] as const) {
    paintDrip(ctx, dx, dy, dl, 7, col);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(54, 140);
  ctx.lineTo(86, 116);
  ctx.stroke();
  paintHalftone(ctx, 34, 34, 5, 3, 11, 3.8, 'rgba(255,209,102,0.8)', false);
  paintHalftone(ctx, 410, 236, 5, 4, 11, 3.8, 'rgba(143,208,200,0.75)', true);
  paintSplatter(ctx, rnd, 256, 300, 238, 40, ['#f2b33d', '#e3437a', '#8fd0c8', '#f5ead6', '#1a1615'], 4.2);
  ctx.restore();

  tileOverlay(ctx, S, S, tiles.cloud, 0.22, 'soft-light');
  tileOverlay(ctx, S, S, tiles.fine, 0.18, 'overlay');
  return canvas;
}

function paintPalmSilhouette(ctx: Ctx, baseX: number, baseY: number, topX: number, topY: number, scale: number, color: string): void {
  const midX = (baseX + topX) / 2 - 16 * scale;
  const midY = (baseY + topY) / 2 + 10 * scale;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Trunk (slightly curved, tapered by stacking strokes).
  ctx.lineWidth = 17 * scale;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(midX, midY, topX, topY);
  ctx.stroke();
  // Crown fronds.
  const frondCount = 9;
  for (let i = 0; i < frondCount; i++) {
    const t = i / (frondCount - 1);
    const ang = -Math.PI * 0.98 + t * Math.PI * 0.96; // left → over the top → right
    const len = (128 - Math.abs(t - 0.5) * 40) * scale;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const tipX = topX + dx * len;
    const tipY = topY + dy * len * 0.55 + len * 0.42; // droop
    const c1x = topX + dx * len * 0.45;
    const c1y = topY + dy * len * 0.7 - 20 * scale;
    const c2x = topX + dx * len * 0.7;
    const c2y = topY + dy * len * 0.2 - 8 * scale;
    const thickness = 26 * scale;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo(c1x, c1y, tipX, tipY);
    ctx.quadraticCurveTo(c2x + dx * thickness * 0.2, c2y + thickness, topX, topY + thickness * 0.7);
    ctx.closePath();
    ctx.fill();
    // central vein cut
    ctx.strokeStyle = 'rgba(255,207,158,0.25)';
    ctx.lineWidth = 3 * scale;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo(c1x, c1y + 6, tipX, tipY);
    ctx.stroke();
    ctx.strokeStyle = color;
  }
  // Coconuts.
  for (const [ox, oy] of [[-9, 6], [9, 8], [0, 18]] as const) {
    ctx.beginPath();
    ctx.arc(topX + ox * scale, topY + oy * scale, 9 * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMural(size: number): HTMLCanvasElement {
  const S = size;
  const k = S / 512;
  const canvas = makeCanvas(S, S);
  const ctx = ctxOf(canvas);
  const tiles = getNoiseTiles();
  const rnd = mulberry32(9901);
  const P = 512; // paint in a 512-space, scaled to S
  ctx.save();
  ctx.scale(k, k);

  // Plaster base.
  ctx.fillStyle = '#f4e1c4';
  ctx.fillRect(0, 0, P, P);

  // Sky bands.
  const sky = ctx.createLinearGradient(0, 0, 0, 330);
  sky.addColorStop(0, '#2e667c');
  sky.addColorStop(0.16, '#5f8d98');
  sky.addColorStop(0.3, '#f7a477');
  sky.addColorStop(0.62, '#ffb887');
  sky.addColorStop(1, '#ffcf9e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, P, 340);

  // Painterly sky swirls.
  for (let i = 0; i < 6; i++) {
    softBlob(ctx, P, 40 + rnd() * 430, 40 + rnd() * 230, 50 + rnd() * 70, i % 2 ? '#ffd7a0' : '#ff9d7a', 0.3, false);
  }

  // Sun with rays.
  const sunX = 356;
  const sunY = 156;
  ctx.save();
  ctx.translate(sunX, sunY);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r0 = 104;
    const r1 = i % 2 === 0 ? 156 : 136;
    ctx.fillStyle = i % 2 === 0 ? '#ffd166' : '#ffb067';
    ctx.beginPath();
    ctx.moveTo(Math.cos(a - 0.09) * r0, Math.sin(a - 0.09) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.lineTo(Math.cos(a + 0.09) * r0, Math.sin(a + 0.09) * r0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#1a1615';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 102, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffb067';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 94, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe9b0';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 58, 0, Math.PI * 2);
  ctx.fill();
  // Sun halftone shading.
  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, sunY, 92, 0, Math.PI * 2);
  ctx.clip();
  paintHalftone(ctx, sunX - 94, sunY + 30, 16, 8, 13, 4.4, 'rgba(225,97,63,0.55)', true);
  ctx.restore();

  // Stylized clouds (flat painted shapes).
  const paintCloud = (cx: number, cy: number, s: number, col: string): void => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(cx - 40 * s, cy, 26 * s, 0, Math.PI * 2);
    ctx.arc(cx - 8 * s, cy - 15 * s, 32 * s, 0, Math.PI * 2);
    ctx.arc(cx + 30 * s, cy - 4 * s, 26 * s, 0, Math.PI * 2);
    ctx.arc(cx + 56 * s, cy + 8 * s, 18 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - 44 * s, cy, 104 * s, 26 * s);
    ctx.fillStyle = '#f7a477';
    ctx.beginPath();
    ctx.arc(cx - 44 * s, cy + 26 * s, 26 * s, 0, Math.PI);
    ctx.fill();
  };
  paintCloud(120, 110, 1.05, '#ffe3c4');
  paintCloud(240, 66, 0.7, '#ffd7b0');
  paintCloud(452, 248, 0.8, '#ffe0bf');

  // Gulls.
  ctx.strokeStyle = '#fff6e6';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const [gx, gy, gs] of [[196, 180, 1], [236, 160, 0.8], [170, 158, 0.7], [64, 232, 0.7]] as const) {
    ctx.beginPath();
    ctx.moveTo(gx - 14 * gs, gy - 4 * gs);
    ctx.quadraticCurveTo(gx - 6 * gs, gy - 12 * gs, gx, gy);
    ctx.quadraticCurveTo(gx + 6 * gs, gy - 12 * gs, gx + 14 * gs, gy - 4 * gs);
    ctx.stroke();
  }

  // Headland silhouettes.
  ctx.fillStyle = '#5b8894';
  ctx.beginPath();
  ctx.moveTo(0, 320);
  ctx.lineTo(0, 262);
  ctx.quadraticCurveTo(60, 228, 126, 246);
  ctx.quadraticCurveTo(180, 260, 224, 300);
  ctx.lineTo(224, 330);
  ctx.lineTo(0, 330);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2c5563';
  ctx.beginPath();
  ctx.moveTo(0, 330);
  ctx.lineTo(0, 288);
  ctx.quadraticCurveTo(48, 262, 104, 280);
  ctx.quadraticCurveTo(150, 294, 188, 330);
  ctx.closePath();
  ctx.fill();

  // Sea: layered wave bands.
  ctx.fillStyle = '#244656';
  ctx.fillRect(0, 318, P, 194);
  paintWaveBand(ctx, P, 322, 12, 3, 0.4, '#2f8f9a');
  paintWaveBand(ctx, P, 346, 14, 2, 2.1, '#1f7985');
  paintWaveBand(ctx, P, 376, 16, 3, 4.2, '#2f8f9a');
  paintWaveBand(ctx, P, 404, 18, 2, 1.2, '#5fb9b4');
  paintWaveBand(ctx, P, 436, 20, 3, 3.3, '#8fd0c8');
  paintWaveBand(ctx, P, 468, 16, 2, 5.0, '#1f6b78');

  // Ink contour lines on waves + foam curls.
  ctx.strokeStyle = 'rgba(20,38,46,0.55)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const [yb, amp, kk, ph] of [[346, 14, 2, 2.1], [376, 16, 3, 4.2], [404, 18, 2, 1.2], [436, 20, 3, 3.3], [468, 16, 2, 5.0]] as const) {
    strokeWaveCtx(ctx, P, yb - 2, amp, kk, ph, 'rgba(20,38,46,0.45)', 4);
  }
  const foam = (yb: number, amp: number, kk: number, ph: number, count: number, color: string): void => {
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.3 + (i % 2) * 0.2) / count) * P;
      const y = yb + Math.sin((x / P) * Math.PI * 2 * kk + ph) * amp;
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(x, y - 2, 13 + (i % 3) * 4, Math.PI * 0.15, Math.PI * 1.35);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + 14 + (i % 3) * 4, y - 3, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  foam(404, 18, 2, 1.2, 7, '#f5ead6');
  foam(436, 20, 3, 3.3, 8, '#fff7e6');
  foam(468, 16, 2, 5.0, 6, '#ffd166');

  // Palms (dark ink-teal silhouettes, left foreground).
  paintPalmSilhouette(ctx, 80, 500, 118, 268, 1.0, '#173b46');
  paintPalmSilhouette(ctx, 26, 500, 10, 322, 0.72, '#1f4a56');

  // Title plate.
  ctx.save();
  ctx.translate(128, 46);
  ctx.rotate(-0.025);
  ctx.fillStyle = 'rgba(26,22,21,0.92)';
  ctx.beginPath();
  ctx.roundRect(-112, -28, 224, 56, 12);
  ctx.fill();
  paintText(ctx, 'MARISOL BAY', 0, 2, `900 36px ${ART_FONT}`, '#ffd166', null, 0, 0);
  ctx.restore();

  // Bottom tile border.
  ctx.fillStyle = '#f2b33d';
  ctx.fillRect(0, 488, P, 24);
  ctx.fillStyle = '#1a1615';
  ctx.fillRect(0, 485, P, 4);
  for (let x = 0; x < P; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#e5613f' : '#1f8a8c';
    ctx.beginPath();
    ctx.moveTo(x, 512);
    ctx.lineTo(x + 16, 492);
    ctx.lineTo(x + 32, 512);
    ctx.closePath();
    ctx.fill();
  }
  // Slight paint drips from the waves onto the border.
  for (const dx of [58, 142, 236, 330, 412, 470]) {
    paintDrip(ctx, dx, 486, 10 + (dx % 5) * 2, 5, '#8fd0c8');
  }

  // Light aged-plaster overlay.
  tileOverlay(ctx, P, P, tiles.cloud, 0.24, 'soft-light');
  tileOverlay(ctx, P, P, tiles.fine, 0.22, 'overlay');
  speckle(ctx, rnd, P, 260, ['#fff3e0', '#7a5c44'], 0.6, 1.8, 0.1, 0.24);
  paintSplatter(ctx, rnd, 256, 400, 240, 30, ['#f5ead6', '#8fd0c8'], 2.6);
  ctx.restore();
  return canvas;
}

function paintWaveBand(ctx: Ctx, S: number, yBase: number, amp: number, k: number, phase: number, fill: string): void {
  ctx.save();
  ctx.fillStyle = fill;
  wavePath(ctx, S, { y0: yBase, amp, k, phase, amp2: amp * 0.35, k2: k * 2, phase2: phase * 1.3 });
  ctx.lineTo(S, S);
  ctx.lineTo(0, S);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function strokeWaveCtx(ctx: Ctx, S: number, y0: number, amp: number, k: number, phase: number, color: string, lineWidth: number): void {
  strokeWave(ctx, S, { y0, amp, k, phase, amp2: amp * 0.35, k2: k * 2, phase2: phase * 1.3 }, color, lineWidth);
}

// ==== SECTION: BUILDERS ====

let sharedPaintTexture: THREE.CanvasTexture | null = null;

function getPaintTexture(): THREE.CanvasTexture {
  if (!sharedPaintTexture) {
    sharedPaintTexture = colorTex(paintGrainCanvas(), SHARED_PAINT_REPEAT);
  }
  return sharedPaintTexture;
}

function buildBrowserMaterial(key: MaterialKey): THREE.MeshStandardMaterial {
  const s = SPECS[key];

  switch (key) {
    // ---- Concrete family ----
    case 'concrete':
    case 'concreteLight':
    case 'concreteDark': {
      const seed = key === 'concrete' ? 101 : key === 'concreteLight' ? 102 : 103;
      const pal = CONCRETE_PALS[key];
      const map = colorTex(drawConcrete(512, seed, pal), [2, 2]);
      const bumpMap = bumpTex(drawConcrete(256, seed, CONCRETE_GRAY, { bump: true }), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.055, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'polishedConcrete': {
      const map = colorTex(drawConcrete(512, 104, CONCRETE_PALS.polishedConcrete, { polished: true }), [2, 2]);
      const bumpMap = bumpTex(drawConcrete(256, 104, CONCRETE_GRAY, { polished: true, bump: true }), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.018, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.15,
      });
    }

    // ---- Asphalt ----
    case 'asphalt': {
      const map = colorTex(drawAsphalt(512, 201, ASPHALT_PAL, false, false), [4, 4]);
      const bumpMap = bumpTex(drawAsphalt(256, 201, ASPHALT_GRAY, false, true), [4, 4]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.07, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'asphaltCracked': {
      const map = colorTex(drawAsphalt(512, 202, ASPHALT_CRACKED_PAL, true, false), [2, 2]);
      const bumpMap = bumpTex(drawAsphalt(256, 202, ASPHALT_GRAY, true, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.045, color: '#ffffff',
        roughness: Math.max(0.97, s.roughness), metalness: 0,
      });
    }

    // ---- Brick ----
    case 'brick': {
      const map = colorTex(drawBricks(512, 301, 6, 12, BRICK_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawBricks(256, 301, 6, 12, BRICK_GRAY_PAL, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.085, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'brickWarm': {
      const map = colorTex(drawBricks(512, 302, 7, 14, BRICK_WARM_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawBricks(256, 302, 7, 14, BRICK_GRAY_PAL, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.085, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }

    // ---- Marble ----
    case 'marble': {
      const map = colorTex(drawMarble(512, 401, MARBLE_PAL), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.15,
      });
    }
    case 'marbleDark': {
      const map = colorTex(drawMarble(512, 402, MARBLE_DARK_PAL), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.25,
      });
    }

    // ---- Wood ----
    case 'wood': {
      const map = colorTex(drawWood(512, 501, 5, WOOD_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawWood(256, 501, 5, WOOD_GRAY_PAL, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.05, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'woodDark': {
      const map = colorTex(drawWood(512, 502, 5, WOOD_DARK_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawWood(256, 502, 5, WOOD_GRAY_PAL, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.05, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'plywood': {
      const map = colorTex(drawPlywood(512, 503, false), [2, 2]);
      const bumpMap = bumpTex(drawPlywood(256, 503, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.04, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }

    // ---- Metals ----
    case 'steel': {
      const map = colorTex(drawMetal(256, 601, { base: '#8d969d', light: '#c6ced3', dark: '#5c656d' }), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.1,
      });
    }
    case 'steelDark': {
      const map = colorTex(drawMetal(256, 602, { base: '#474e56', light: '#727d87', dark: '#282e34' }), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.15,
      });
    }
    case 'brushedSteel': {
      const map = colorTex(drawMetal(256, 603, {
        base: '#c8ced1', light: '#f6f9fa', dark: '#848c92',
      }, { streaks: 1000, patches: true }), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.3,
      });
    }
    case 'rust': {
      const map = colorTex(drawRust(256, 604, RUST_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawRust(256, 604, RUST_GRAY, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.075, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness, envMapIntensity: 0.8,
      });
    }
    case 'paintedMetal': {
      const map = colorTex(drawPaintedMetal(512, 605), [2, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 0.9,
      });
    }

    // ---- Grip, rubber, glass ----
    case 'gripTape': {
      const map = colorTex(drawGripTape(256, 701), [1, 1]);
      const bumpMap = bumpTex(drawGripTapeBump(256, 701), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.035, color: '#ffffff',
        roughness: s.roughness, metalness: 0,
      });
    }
    case 'rubber': {
      const map = colorTex(drawRubber(256, 702), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: 0,
      });
    }
    case 'glass': {
      const map = colorTex(drawGlass(256, 703), [1, 1], { clamp: true });
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness,
        transparent: true, opacity: 0.66, depthWrite: false, side: THREE.DoubleSide,
        envMapIntensity: 1.25,
      });
    }

    // ---- Tile, dirt, sand, water, coping ----
    case 'tile': {
      const map = colorTex(drawTile(512, 801, false), [2, 2]);
      const bumpMap = bumpTex(drawTile(256, 801, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.055, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.05,
      });
    }
    case 'dirt': {
      const map = colorTex(drawDirt(256, 802, DIRT_PAL, false, false), [3, 3]);
      const bumpMap = bumpTex(drawDirt(256, 802, EARTH_GRAY, true, false), [3, 3]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.06, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'sand': {
      const map = colorTex(drawDirt(256, 803, SAND_PAL, false, true), [3, 3]);
      const bumpMap = bumpTex(drawDirt(256, 803, EARTH_GRAY, true, true), [3, 3]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.045, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
      });
    }
    case 'water': {
      const map = colorTex(drawWater(512, 804, false), [3, 3]);
      const bumpMap = bumpTex(drawWater(256, 804, true), [3, 3]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.14, color: '#ffffff',
        roughness: s.roughness, metalness: s.metalness,
        transparent: true, opacity: 0.9, envMapIntensity: 1.35,
      });
    }
    case 'coping': {
      const map = colorTex(drawCoping(256, 805), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: s.metalness, envMapIntensity: 1.05,
      });
    }

    // ---- Odds & ends ----
    case 'cardboard': {
      const map = colorTex(drawCardboard(256, 901), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: 0,
      });
    }
    case 'terracotta': {
      const map = colorTex(drawStucco(512, 902, TERRACOTTA_PAL, false), [2, 2]);
      const bumpMap = bumpTex(drawStucco(256, 902, STUCCO_GRAY, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.055, color: '#ffffff',
        roughness: s.roughness, metalness: 0,
      });
    }
    case 'palmLeaf': {
      const map = colorTex(drawPalmLeaf(256, 903), [1, 1]);
      return new THREE.MeshStandardMaterial({
        map, color: '#ffffff', roughness: s.roughness, metalness: 0, side: THREE.DoubleSide,
      });
    }
    case 'bark': {
      const map = colorTex(drawBark(256, 904, false), [2, 2]);
      const bumpMap = bumpTex(drawBark(256, 904, true), [2, 2]);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.09, color: '#ffffff',
        roughness: s.roughness, metalness: 0,
      });
    }

    // ---- Street art ----
    case 'graffitiA':
      return new THREE.MeshStandardMaterial({
        map: colorTex(drawGraffitiA(512), [1, 1], { clamp: true }),
        color: '#ffffff', roughness: s.roughness, metalness: 0,
      });
    case 'graffitiB':
      return new THREE.MeshStandardMaterial({
        map: colorTex(drawGraffitiB(512), [1, 1], { clamp: true }),
        color: '#ffffff', roughness: s.roughness, metalness: 0,
      });
    case 'graffitiC':
      return new THREE.MeshStandardMaterial({
        map: colorTex(drawGraffitiC(512), [1, 1], { clamp: true }),
        color: '#ffffff', roughness: s.roughness, metalness: 0,
      });
    case 'mural':
      return new THREE.MeshStandardMaterial({
        map: colorTex(drawMural(512), [1, 1], { clamp: true }),
        color: '#ffffff', roughness: s.roughness, metalness: 0,
      });

    default: {
      // Painted solid-color keys share one detail map tinted by material.color.
      const paint = getPaintTexture();
      const params: THREE.MeshStandardMaterialParameters = {
        color: s.color,
        map: paint,
        roughness: s.roughness,
        metalness: s.metalness,
        envMapIntensity: s.metalness > 0.5 ? 1.25 : 0.9,
      };
      if (s.emissive) {
        params.emissive = new THREE.Color(s.emissive);
        params.emissiveIntensity = s.emissiveIntensity ?? 1;
        params.emissiveMap = paint;
      }
      return new THREE.MeshStandardMaterial(params);
    }
  }
}

function createInitialMaterials(): Record<MaterialKey, THREE.Material> {
  const out = {} as Record<MaterialKey, THREE.Material>;
  for (const key of MATERIAL_KEYS) {
    out[key] = HAS_DOM ? buildBrowserMaterial(key) : makeFallbackMaterial(key);
  }
  return out;
}

// ==== SECTION: PUBLIC API ====

/**
 * Shared material registry. In the browser every key is a textured
 * MeshStandardMaterial built from procedural canvases; in node/SSR every key is
 * a plain colored MeshStandardMaterial so imports never touch the DOM.
 */
export const materials: Record<MaterialKey, THREE.Material> = createInitialMaterials();

/**
 * Applies renderer capabilities to the shared materials (anisotropic
 * filtering, capped at 8). Call once after creating the WebGLRenderer.
 */
export function configureMaterials(renderer: THREE.WebGLRenderer): void {
  let maxAniso = 8;
  try {
    const reported = renderer.capabilities.getMaxAnisotropy();
    if (typeof reported === 'number' && Number.isFinite(reported) && reported > 0) {
      maxAniso = reported;
    }
  } catch {
    maxAniso = 8;
  }
  anisotropy = Math.max(1, Math.min(8, Math.floor(maxAniso)));
  for (const tex of ownedTextures) {
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
  }
}

/** Disposes every shared material and every texture created for them. */
export function disposeMaterials(): void {
  const seen = new Set<THREE.Material>();
  for (const key of MATERIAL_KEYS) {
    const mat = materials[key];
    if (!seen.has(mat)) {
      seen.add(mat);
      mat.dispose();
    }
  }
  for (const tex of ownedTextures) tex.dispose();
  ownedTextures.clear();
  sharedPaintTexture = null;
}

/**
 * Draws onto a fresh canvas and returns a CanvasTexture for signs, posters and
 * decals. `draw` receives the 2D context plus pixel dimensions. The caller owns
 * the returned texture (it is NOT tracked by `disposeMaterials`). Throws when
 * called without a DOM (node/SSR).
 */
export function makeTextTexture(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 512,
  h = 256,
  opts: { srgb?: boolean; repeat?: [number, number] } = {},
): THREE.CanvasTexture {
  if (typeof document === 'undefined') {
    throw new Error('GRIPTAPE makeTextTexture() requires a browser DOM canvas');
  }
  const cw = Math.max(1, Math.min(2048, Math.round(w)));
  const ch = Math.max(1, Math.min(2048, Math.round(h)));
  const canvas = makeCanvas(cw, ch);
  const ctx = ctxOf(canvas);
  ctx.imageSmoothingEnabled = true;
  draw(ctx, cw, ch);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}
