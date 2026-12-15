/**
 * GRIPTAPE — shared internals for the original prop library.
 *
 * Everything here is module-cached so repeated props share geometries,
 * materials and canvas textures (low draw/upload cost). Node-safe: no DOM is
 * touched unless `document` exists. `disposePropCore()` frees owned caches.
 */
import * as THREE from 'three';
import type { SurfaceKind, Vec3 } from '../../contracts';
import { makeTextTexture } from '../../rendering/Materials';

export const HAS_DOM = typeof document !== 'undefined';
export const V3_UP = new THREE.Vector3(0, 1, 0);

/** Deterministic PRNG (mulberry32) for repeatable prop variation. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Caches
// ---------------------------------------------------------------------------
const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();
const texCache = new Map<string, THREE.Texture>();

/** Disposes and clears every geometry/material/texture owned by the prop library. */
export function disposePropCore(): void {
  for (const g of geoCache.values()) g.dispose();
  geoCache.clear();
  for (const m of matCache.values()) m.dispose();
  matCache.clear();
  for (const t of texCache.values()) t.dispose();
  texCache.clear();
}

export function propCoreStats(): { geometries: number; materials: number; textures: number } {
  return { geometries: geoCache.size, materials: matCache.size, textures: texCache.size };
}

export function cachedGeo<T extends THREE.BufferGeometry>(key: string, build: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = build();
    geoCache.set(key, g);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Shared geometry factories
// ---------------------------------------------------------------------------
export function geoBox(w: number, h: number, d: number): THREE.BoxGeometry {
  const W = r3(w), H = r3(h), D = r3(d);
  return cachedGeo(`box:${W}:${H}:${D}`, () => new THREE.BoxGeometry(W, H, D));
}

export function geoPlane(w: number, h: number): THREE.PlaneGeometry {
  const W = r3(w), H = r3(h);
  return cachedGeo(`plane:${W}:${H}`, () => new THREE.PlaneGeometry(W, H));
}

export function geoCyl(rTop: number, rBot: number, h: number, seg = 10, open = false): THREE.CylinderGeometry {
  const a = r3(rTop), b = r3(rBot), H = r3(h);
  return cachedGeo(`cyl:${a}:${b}:${H}:${seg}:${open ? 1 : 0}`, () => new THREE.CylinderGeometry(a, b, H, seg, 1, open));
}

export function geoSphere(r: number, ws = 10, hs = 8): THREE.SphereGeometry {
  const R = r3(r);
  return cachedGeo(`sph:${R}:${ws}:${hs}`, () => new THREE.SphereGeometry(R, ws, hs));
}

export function geoIco(r: number, detail = 1): THREE.IcosahedronGeometry {
  const R = r3(r);
  return cachedGeo(`ico:${R}:${detail}`, () => new THREE.IcosahedronGeometry(R, detail));
}

export function geoTorus(radius: number, tube: number, radial = 8, tubular = 18, arc = Math.PI * 2): THREE.TorusGeometry {
  const R = r3(radius), T = r3(tube), A = r3(arc);
  return cachedGeo(`torus:${R}:${T}:${radial}:${tubular}:${A}`, () => new THREE.TorusGeometry(R, T, radial, tubular, A));
}

export function geoCone(r: number, h: number, seg = 10, open = false): THREE.ConeGeometry {
  const R = r3(r), H = r3(h);
  return cachedGeo(`cone:${R}:${H}:${seg}:${open ? 1 : 0}`, () => new THREE.ConeGeometry(R, H, seg, 1, open));
}

export function geoTube(key: string, curve: THREE.Curve<THREE.Vector3>, tubular: number, radius: number, radial = 6): THREE.TubeGeometry {
  return cachedGeo(`tube:${key}:${tubular}:${r3(radius)}:${radial}`, () => new THREE.TubeGeometry(curve, tubular, radius, radial, false));
}

// ---------------------------------------------------------------------------
// Material factories (cached, local to the prop library)
// ---------------------------------------------------------------------------
function jsonKey(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (val && typeof val === 'object' && (val as { isTexture?: boolean }).isTexture) {
      return `tex:${(val as THREE.Texture).uuid}`;
    }
    return val;
  });
}

export function matKey(key: string, params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(params);
    matCache.set(key, m);
  }
  return m;
}

export function matColor(
  color: string,
  roughness = 0.65,
  metalness = 0.05,
  extra?: Partial<THREE.MeshStandardMaterialParameters>,
): THREE.MeshStandardMaterial {
  const key = `c|${color}|${roughness}|${metalness}|${extra ? jsonKey(extra) : ''}`;
  return matKey(key, { color, roughness, metalness, ...(extra ?? {}) });
}

export function glowMat(
  color: string,
  emissive: string,
  intensity = 1.4,
  roughness = 0.35,
  metalness = 0,
): THREE.MeshStandardMaterial {
  const key = `g|${color}|${emissive}|${intensity}|${roughness}|${metalness}`;
  return matKey(key, { color, emissive, emissiveIntensity: intensity, roughness, metalness });
}

/** Draws a canvas texture once (cached). Returns null outside the browser. */
export function canvasTexture(
  key: string,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.Texture | null {
  const cached = texCache.get(key);
  if (cached) return cached;
  if (!HAS_DOM) return null;
  try {
    const tex = makeTextTexture(draw, w, h);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    texCache.set(key, tex);
    return tex;
  } catch {
    return null;
  }
}

export interface TexMaterialOptions {
  emissiveIntensity?: number;
  side?: THREE.Side;
  roughness?: number;
  metalness?: number;
  polygonOffset?: boolean;
}

/**
 * Cached material for a canvas drawing. Falls back to a plain colored material
 * when no DOM/canvas is available (node tests, SSR).
 */
export function texMaterial(
  key: string,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, cw: number, ch: number) => void,
  fallbackColor: string,
  opts: TexMaterialOptions = {},
): THREE.MeshStandardMaterial {
  const roughness = opts.roughness ?? 0.72;
  const metalness = opts.metalness ?? 0.05;
  const side = opts.side ?? THREE.FrontSide;
  const po = opts.polygonOffset === true;
  const tex = canvasTexture(key, w, h, draw);
  if (!tex) {
    return matColor(fallbackColor, roughness, metalness, {
      side,
      ...(po ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } : {}),
    });
  }
  const emissive = opts.emissiveIntensity ?? 0.14;
  return matKey(`tex|${key}|${emissive}|${side}|${roughness}|${metalness}|${po ? 1 : 0}`, {
    map: tex,
    roughness,
    metalness,
    side,
    emissive: new THREE.Color(emissive > 0 ? '#ffffff' : '#000000'),
    emissiveMap: emissive > 0 ? tex : null,
    emissiveIntensity: emissive,
    polygonOffset: po,
    polygonOffsetFactor: po ? -2 : 0,
    polygonOffsetUnits: po ? -2 : 0,
  });
}

// ---------------------------------------------------------------------------
// Transform options & collider hints
// ---------------------------------------------------------------------------
/** Common placement options accepted by every prop builder. */
export interface PropTransformOptions {
  x?: number;
  y?: number;
  z?: number;
  /** Yaw in radians (Three.js Y rotation, CCW from above). */
  rotY?: number;
  /** Uniform scale factor (default 1). */
  scale?: number;
}

/**
 * Local-space collider description attached to `group.userData.collider`.
 * `StreetDressing` converts it into a `ColliderSpec` for solid props.
 */
export interface PropColliderHint {
  shape: 'cuboid' | 'cylinder';
  /** Half extents for cuboids (local, unscaled, centred on `centerY`). */
  halfExtents?: Vec3;
  /** Radius for cylinders (local, unscaled). */
  radius?: number;
  /** Half height for cylinders (local, unscaled). */
  halfHeight?: number;
  /** Vertical centre offset relative to the prop origin (local, unscaled). */
  centerY: number;
  surface?: SurfaceKind;
}

export function finishProp(
  group: THREE.Group,
  kind: string,
  opts: PropTransformOptions,
  hint: PropColliderHint | null = null,
): THREE.Group {
  group.name = `prop:${kind}`;
  group.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
  if (opts.rotY !== undefined) group.rotation.y = opts.rotY;
  const s = opts.scale ?? 1;
  if (s !== 1) group.scale.setScalar(s);
  group.userData.propKind = kind;
  group.userData.collider = hint;
  return group;
}

// ---------------------------------------------------------------------------
// Mesh part helpers
// ---------------------------------------------------------------------------
export interface PartOpts {
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
}

export function part(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  o: PartOpts = {},
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  if (o.rx !== undefined || o.ry !== undefined || o.rz !== undefined) {
    mesh.rotation.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
  }
  if (o.sx !== undefined || o.sy !== undefined || o.sz !== undefined) {
    mesh.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  }
  mesh.castShadow = o.castShadow ?? true;
  mesh.receiveShadow = o.receiveShadow ?? true;
  if (o.name) mesh.name = o.name;
  parent.add(mesh);
  return mesh;
}

/** Axis-aligned box given by full dimensions and centre position. */
export function box(
  parent: THREE.Object3D,
  material: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts = {},
): THREE.Mesh {
  return part(parent, geoBox(w, h, d), material, x, y, z, o);
}

/** Cylinder centred at (x, y, z); axis is Y before optional rotation. */
export function cyl(
  parent: THREE.Object3D,
  material: THREE.Material,
  rTop: number,
  rBot: number,
  h: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts & { seg?: number; open?: boolean } = {},
): THREE.Mesh {
  return part(parent, geoCyl(rTop, rBot, h, o.seg ?? 10, o.open ?? false), material, x, y, z, o);
}

export function sph(
  parent: THREE.Object3D,
  material: THREE.Material,
  r: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts & { ws?: number; hs?: number } = {},
): THREE.Mesh {
  return part(parent, geoSphere(r, o.ws ?? 10, o.hs ?? 8), material, x, y, z, o);
}

export function ico(
  parent: THREE.Object3D,
  material: THREE.Material,
  r: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts & { detail?: number } = {},
): THREE.Mesh {
  return part(parent, geoIco(r, o.detail ?? 1), material, x, y, z, o);
}

export function torus(
  parent: THREE.Object3D,
  material: THREE.Material,
  radius: number,
  tube: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts & { radial?: number; tubular?: number; arc?: number } = {},
): THREE.Mesh {
  return part(parent, geoTorus(radius, tube, o.radial ?? 8, o.tubular ?? 18, o.arc ?? Math.PI * 2), material, x, y, z, o);
}

export function plane(
  parent: THREE.Object3D,
  material: THREE.Material,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  o: PartOpts = {},
): THREE.Mesh {
  return part(parent, geoPlane(w, h), material, x, y, z, {
    castShadow: false,
    receiveShadow: false,
    ...o,
  });
}

/** Round tube between two local points (uses the shared unit cylinder). */
export function tubeBetween(
  parent: THREE.Object3D,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  radius: number,
  material: THREE.Material,
  o: { seg?: number; castShadow?: boolean; name?: string } = {},
): THREE.Mesh | null {
  const sx = a[0], sy = a[1], sz = a[2];
  const dx = b[0] - sx, dy = b[1] - sy, dz = b[2] - sz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-5) return null;
  const seg = o.seg ?? 6;
  const unit = cachedGeo(`cyl:1:1:1:${seg}`, () => new THREE.CylinderGeometry(1, 1, 1, seg));
  const mesh = new THREE.Mesh(unit, material);
  mesh.position.set((sx + b[0]) / 2, (sy + b[1]) / 2, (sz + b[2]) / 2);
  mesh.quaternion.setFromUnitVectors(V3_UP, new THREE.Vector3(dx / len, dy / len, dz / len));
  mesh.scale.set(radius, len, radius);
  mesh.castShadow = o.castShadow ?? true;
  mesh.receiveShadow = true;
  if (o.name) mesh.name = o.name;
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Canvas drawing helpers (browser only — only called from texture callbacks)
// ---------------------------------------------------------------------------
export function hexA(hex: string, a: number): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return `rgba(0,0,0,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function fontStr(px: number, weight: string | number, family: string, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.max(6, Math.round(px))}px ${family}`;
}

/** Shrinks a font until `text` fits `maxW`; sets ctx.font and returns the size. */
export function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  startPx: number,
  weight: string | number,
  family: string,
  italic = false,
): number {
  let size = Math.max(6, Math.round(startPx));
  for (;;) {
    ctx.font = fontStr(size, weight, family, italic);
    if (ctx.measureText(text).width <= maxW || size <= 6) break;
    size -= 2;
  }
  return size;
}

/** Rounded rectangle path helper (works without native roundRect). */
export function rrPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number, points = 5, rot = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rot + (i * Math.PI) / points;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** Original simple skateboard silhouette icon used on banners/liveries. */
export function drawSkateboardIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, len: number, color: string, wheels = '#1a1615'): void {
  const t = Math.max(3, len * 0.12);
  ctx.save();
  ctx.fillStyle = color;
  rrPath(ctx, cx - len / 2, cy - t / 2, len, t, t * 0.6);
  ctx.fill();
  ctx.restore();
  const wr = Math.max(2, len * 0.075);
  for (const s of [-1, 1]) {
    ctx.fillStyle = wheels;
    ctx.beginPath();
    ctx.arc(cx + s * len * 0.3, cy + t * 0.78, wr, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Halftone dot field used behind poster/mural art. */
export function halftone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  step: number,
  color: string,
  alpha = 0.5,
): void {
  ctx.save();
  ctx.fillStyle = hexA(color, alpha);
  let row = 0;
  for (let py = y; py < y + h; py += step) {
    for (let px = x + (row % 2 ? step / 2 : 0); px < x + w; px += step) {
      const fade = 1 - (py - y) / Math.max(1, h);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha * (0.2 + 0.8 * fade)));
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0.8, step * 0.26), 0, Math.PI * 2);
      ctx.fill();
    }
    row++;
  }
  ctx.restore();
}
