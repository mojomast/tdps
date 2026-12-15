/**
 * GRIPTAPE — original street prop library ("Golden Hour Skate Zine").
 *
 * Every builder is pure visual (no colliders, no gameplay state), returns a
 * `THREE.Group` positioned at its own origin with +Y up, and accepts an
 * options object extending `PropTransformOptions` (`x`, `y`, `z`, `rotY`,
 * `scale`) plus kind-specific fields. Solid props attach a local collider
 * hint on `group.userData.collider` which `StreetDressing.addStreetDressing`
 * turns into `ColliderSpec`s.
 *
 * Conventions:
 *  - Ground-level props have their origin at y = 0 on the ground.
 *  - Fronts face local +Z (signs, vending machines, van banners, awnings
 *    project toward +Z from their wall edge, car fronts point toward -Z).
 *  - Geometries, local materials and canvas textures are shared via caches;
 *    call `disposePropLibrary()` to free them all.
 *  - Node-safe: when `document` is unavailable, canvas textures fall back to
 *    plain colored materials (no DOM access).
 */
import * as THREE from 'three';
import { materials } from '../../rendering/Materials';
import {
  box,
  cachedGeo,
  cyl,
  disposePropCore,
  drawSkateboardIcon,
  drawStar,
  finishProp,
  fitFont,
  fontStr,
  geoCone,
  geoCyl,
  geoTube,
  glowMat,
  halftone,
  hexA,
  ico,
  matColor,
  matKey,
  mulberry32,
  part,
  plane,
  r3,
  rrPath,
  sph,
  texMaterial,
  torus,
  tubeBetween,
  V3_UP,
  type PartOpts,
  type PropColliderHint,
  type PropTransformOptions,
} from './propCore';

export type { PropColliderHint, PropTransformOptions } from './propCore';

// ---------------------------------------------------------------------------
// Local drawing helpers
// ---------------------------------------------------------------------------
function fillRR(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  rrPath(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function strokeRR(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string, lw: number): void {
  rrPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function shadowedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, shadow = 'rgba(0,0,0,0.35)', dx = 3, dy = 4): void {
  ctx.fillStyle = shadow;
  ctx.fillText(text, x + dx, y + dy);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

// ---------------------------------------------------------------------------
// 1. Street lamp
// ---------------------------------------------------------------------------
export interface StreetLampOptions extends PropTransformOptions {
  /** 'single' gooseneck arm, 'double' twin arms, or 'coastal' acorn globe on top. */
  variant?: 'single' | 'double' | 'coastal';
  /** Pole height in metres (default 4.6). */
  height?: number;
  /** Painted iron pole color. */
  color?: string;
  /** Warm emissive globes (default true). */
  lit?: boolean;
}

/** Coastal/plaza vintage street lamp: cast-iron pole, curved arm(s) and glowing globes. */
export function makeStreetLamp(opts: StreetLampOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const variant = opts.variant ?? 'single';
  const H = opts.height ?? 4.6;
  const iron = matColor(opts.color ?? (variant === 'coastal' ? '#1d3a3a' : '#2a3034'), 0.48, 0.7);
  const trim = matColor('#1b2024', 0.42, 0.72);
  const brass = matColor('#c9a25a', 0.35, 0.65);
  const lit = opts.lit !== false;
  const globe = lit ? glowMat('#ffe7bc', '#ffb35c', 1.8, 0.28, 0) : matColor('#d8d0bd', 0.4, 0.05);

  // Stepped cast-iron base.
  cyl(g, iron, 0.2, 0.25, 0.12, 0, 0.06, 0, { seg: 10 });
  cyl(g, iron, 0.135, 0.2, 0.3, 0, 0.27, 0, { seg: 10 });
  cyl(g, trim, 0.17, 0.17, 0.05, 0, 0.43, 0, { seg: 10 });

  if (variant === 'coastal') {
    const shaftTop = H - 0.28;
    const shaftLen = shaftTop - 0.45;
    const lowerLen = shaftLen * 0.58;
    cyl(g, iron, 0.062, 0.09, lowerLen, 0, 0.45 + lowerLen / 2, 0, { seg: 10 });
    cyl(g, trim, 0.1, 0.1, 0.06, 0, 0.45 + lowerLen, 0, { seg: 10 });
    const upperLen = shaftLen - lowerLen - 0.03;
    cyl(g, iron, 0.048, 0.07, upperLen, 0, 0.45 + lowerLen + 0.03 + upperLen / 2, 0, { seg: 10 });
    // Acorn globe sitting on a flared cup.
    const cupY = H - 0.36;
    cyl(g, trim, 0.19, 0.075, 0.16, 0, cupY, 0, { seg: 12 });
    cyl(g, brass, 0.205, 0.19, 0.035, 0, cupY + 0.085, 0, { seg: 12 });
    const gy = cupY + 0.35;
    sph(g, globe, 0.27, 0, gy, 0, { sy: 1.18, ws: 12, hs: 10, castShadow: false, receiveShadow: false });
    cyl(g, trim, 0.07, 0.11, 0.06, 0, gy + 0.33, 0, { seg: 10 });
    sph(g, brass, 0.04, 0, gy + 0.385, 0, { castShadow: false });
  } else {
    const shaftLen = H - 0.45;
    cyl(g, iron, 0.055, 0.085, shaftLen, 0, 0.45 + shaftLen / 2, 0, { seg: 10 });
    cyl(g, trim, 0.085, 0.085, 0.05, 0, 0.45 + shaftLen * 0.55, 0, { seg: 10 });
    cyl(g, trim, 0.1, 0.075, 0.1, 0, H + 0.02, 0, { seg: 10 });
    const sides = variant === 'double' ? [-1, 1] : [1];
    for (const s of sides) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, H - 0.02, 0),
        new THREE.Vector3(s * 0.08, H + 0.5, 0),
        new THREE.Vector3(s * 0.64, H + 0.2, 0),
      );
      const arm = new THREE.Mesh(geoTube(`lamp-arm:${r3(H)}:${s}`, curve, 10, 0.032, 6), iron);
      arm.castShadow = true;
      arm.receiveShadow = true;
      arm.name = 'lamp-arm';
      g.add(arm);
      sph(g, trim, 0.045, s * 0.64, H + 0.2, 0, { castShadow: false });
      cyl(g, trim, 0.02, 0.02, 0.14, s * 0.64, H + 0.12, 0, { seg: 6 });
      cyl(g, trim, 0.075, 0.2, 0.12, s * 0.64, H + 0.01, 0, { seg: 12 });
      cyl(g, brass, 0.21, 0.2, 0.025, s * 0.64, H + 0.075, 0, { seg: 12 });
      sph(g, globe, 0.155, s * 0.64, H - 0.14, 0, { sy: 1.2, ws: 12, hs: 9, castShadow: false, receiveShadow: false });
    }
  }
  return finishProp(g, 'lamp', opts, {
    shape: 'cylinder',
    radius: 0.2,
    halfHeight: H / 2 + 0.15,
    centerY: H / 2 + 0.15,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 2. Bench
// ---------------------------------------------------------------------------
export interface BenchOptions extends PropTransformOptions {
  /** Overall length in metres (default 1.8). */
  length?: number;
  /** Slat color; omit to use the shared procedural wood material. */
  color?: string;
  /** Cast-iron frame color. */
  metalColor?: string;
  /** Backrest toggle (default true). */
  backrest?: boolean;
  /** Armrests toggle (default true). */
  armrests?: boolean;
}

/** Park bench with wood slats and a cast metal frame. */
export function makeBench(opts: BenchOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const L = Math.max(0.8, opts.length ?? 1.8);
  const halfL = L / 2;
  const slatMat = opts.color ? matColor(opts.color, 0.7, 0.05) : materials.wood;
  const frameMat = matColor(opts.metalColor ?? '#2b3438', 0.45, 0.7);
  const seatY = 0.45;
  const backrest = opts.backrest !== false;
  const armrests = opts.armrests !== false;

  // Seat slats.
  for (let i = 0; i < 4; i++) {
    box(g, slatMat, L, 0.036, 0.104, 0, seatY - 0.018, -0.185 + i * 0.128);
  }
  // Back slats (leaning back 0.17 rad).
  if (backrest) {
    for (let i = 0; i < 3; i++) {
      const y = 0.64 + i * 0.115;
      const z = -0.25 - (y - seatY) * 0.17;
      box(g, slatMat, L, 0.098, 0.034, 0, y, z, { rx: -0.17 });
    }
  }
  // Cast frames: both ends plus a centre support on long benches.
  const frameXs = [-(halfL - 0.14), halfL - 0.14];
  if (L > 2.4) frameXs.push(0);
  for (const x of frameXs) {
    const frontH = armrests ? 0.7 : seatY;
    box(g, frameMat, 0.055, frontH, 0.06, x, frontH / 2, 0.215);
    box(g, frameMat, 0.055, 0.36, 0.06, x, 0.18, -0.215);
    box(g, frameMat, 0.055, 0.045, 0.49, x, seatY - 0.062, 0);
    box(g, frameMat, 0.05, 0.56, 0.05, x, 0.65, -0.277, { rx: -0.17 });
    if (armrests) box(g, frameMat, 0.07, 0.04, 0.53, x, 0.7, -0.005);
  }
  box(g, frameMat, L - 0.3, 0.04, 0.04, 0, 0.24, 0.0);

  return finishProp(g, 'bench', opts, {
    shape: 'cuboid',
    halfExtents: { x: halfL, y: 0.24, z: 0.3 },
    centerY: 0.24,
    surface: 'wood',
  });
}

// ---------------------------------------------------------------------------
// 3. Trash can
// ---------------------------------------------------------------------------
export interface TrashCanOptions extends PropTransformOptions {
  color?: string;
  radius?: number;
  height?: number;
  style?: 'ribbed' | 'mesh';
}

/** Street trash can: ribbed painted metal or dark wire-mesh basket with steel rim. */
export function makeTrashCan(opts: TrashCanOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const R = opts.radius ?? 0.25;
  const H = opts.height ?? 0.84;
  const style = opts.style ?? 'ribbed';
  const k = R / 0.25;
  const bodyMat = matColor(opts.color ?? '#2f5d55', 0.5, 0.45);
  const trimMat = matColor('#3d4449', 0.4, 0.75);
  const rimMat = materials.brushedSteel as THREE.Material;
  const baseH = 0.06 * k;
  cyl(g, trimMat, R * 1.1, R * 1.16, baseH, 0, baseH / 2, 0, { seg: 14 });
  const bodyH = Math.max(0.2, H - baseH - 0.06 * k);
  const bodyY = baseH + bodyH / 2;

  if (style === 'mesh') {
    cyl(g, matColor('#1e2426', 0.8, 0.3), R * 0.84, R * 0.8, bodyH, 0, bodyY, 0, { seg: 12 });
    const bars = 12;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * Math.PI * 2;
      box(g, trimMat, 0.026, bodyH, 0.026, Math.cos(a) * R * 0.93, bodyY, Math.sin(a) * R * 0.93, { ry: -a });
    }
    for (const f of [0.2, 0.5, 0.8]) {
      torus(g, trimMat, R * 0.96, 0.015, 0, baseH + bodyH * f, 0, { rx: Math.PI / 2, radial: 6, tubular: 20 });
    }
  } else {
    cyl(g, bodyMat, R * 0.97, R * 0.9, bodyH, 0, bodyY, 0, { seg: 14 });
    for (const f of [0.18, 0.4, 0.62, 0.84]) {
      torus(g, bodyMat, R * (0.99 - (1 - f) * 0.04), 0.014, 0, baseH + bodyH * f, 0, {
        rx: Math.PI / 2,
        radial: 6,
        tubular: 18,
      });
    }
  }
  const rimY = baseH + bodyH;
  torus(g, rimMat, R * 0.99, 0.03 * k + 0.01, 0, rimY + 0.012, 0, { rx: Math.PI / 2, radial: 8, tubular: 22 });
  cyl(g, matColor('#14181a', 0.9, 0.1), R * 0.88, R * 0.88, 0.02, 0, rimY - 0.005, 0, { seg: 14, castShadow: false });
  for (const s of [-1, 1]) {
    box(g, trimMat, 0.04, 0.1, 0.035, s * R * 1.03, rimY - 0.13, 0);
  }
  return finishProp(g, 'trash', opts, {
    shape: 'cylinder',
    radius: R * 1.12,
    halfHeight: (H + 0.05) / 2,
    centerY: (H + 0.05) / 2,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 4. Palm tree
// ---------------------------------------------------------------------------
export interface PalmTreeOptions extends PropTransformOptions {
  /** Trunk height in metres before the crown (default 5.8). */
  height?: number;
  /** Horizontal drift of the crown in metres (default 0.85). */
  lean?: number;
  /** Deterministic variation seed (default 1). */
  seed?: number;
  /** Number of fronds (default 10). */
  fronds?: number;
  /** Cluster of coconuts under the crown (default true). */
  coconuts?: boolean;
}

function palmFrondGeometry(): THREE.BufferGeometry {
  return cachedGeo('palm:frond:v1', () => {
    const L = 2.6;
    const rows = 8;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const z = t * L;
      const y = -0.82 * t * t;
      const w = 0.41 * Math.sin(Math.PI * Math.pow(t, 0.62)) * (1 - 0.22 * t) + 0.014;
      const fold = 0.13 * (w / 0.41);
      pos.push(-w, y - fold, z, 0, y + 0.012, z, w, y - fold, z);
      uv.push(0, t, 0.5, t, 1, t);
    }
    for (let i = 0; i < rows; i++) {
      for (let c = 0; c < 2; c++) {
        const a = i * 3 + c, b = a + 1, c2 = (i + 1) * 3 + c, d = c2 + 1;
        idx.push(a, c2, b, b, c2, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  });
}

/** Iconic curved coastal palm: segmented curved trunk, drooping fronds and coconuts. */
export function makePalmTree(opts: PalmTreeOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const rng = mulberry32(opts.seed ?? 1);
  const H = Math.max(2.5, opts.height ?? 5.8);
  const lean = Math.max(0, opts.lean ?? 0.85);
  const n = 7;
  const segLen = H / n;
  const bendDir = rng() * Math.PI * 2;
  const bx = Math.cos(bendDir), bz = Math.sin(bendDir);
  const maxTilt = Math.min(0.62, (lean / H) * 2.4);
  const sizeK = Math.pow(H / 5.8, 0.7);
  const barkMat = materials.bark as THREE.Material;
  const ringMat = matColor('#56402f', 0.95, 0);
  const leafMat = materials.palmLeaf as THREE.Material;
  const leafLight = matColor('#6aa64e', 0.78, 0);
  const unitCyl = geoCyl(1, 1, 1, 7);

  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    const frac = (i + 0.5) / n;
    const tilt = maxTilt * Math.pow(frac, 1.5);
    const dx = Math.sin(tilt) * bx, dy = Math.cos(tilt), dz = Math.sin(tilt) * bz;
    const nx = px + dx * segLen, ny = py + dy * segLen, nz = pz + dz * segLen;
    const r0 = (0.21 - 0.09 * (i / n)) * sizeK;
    const r1 = (0.21 - 0.09 * ((i + 1) / n)) * sizeK;
    const rAvg = (r0 + r1) / 2;
    const seg = new THREE.Mesh(unitCyl, barkMat);
    seg.position.set((px + nx) / 2, (py + ny) / 2, (pz + nz) / 2);
    seg.quaternion.setFromUnitVectors(V3_UP, new THREE.Vector3(dx, dy, dz));
    seg.scale.set(rAvg, segLen * 1.07, rAvg);
    seg.castShadow = true;
    seg.receiveShadow = true;
    seg.name = `palm-seg-${i}`;
    g.add(seg);
    // Leaf-scar ring at the joint.
    if (i > 0) {
      const ring = new THREE.Mesh(unitCyl, ringMat);
      ring.position.set(px, py, pz);
      ring.quaternion.copy(seg.quaternion);
      ring.scale.set(r0 * 1.18, 0.07, r0 * 1.18);
      ring.castShadow = false;
      ring.receiveShadow = true;
      g.add(ring);
    }
    px = nx; py = ny; pz = nz;
  }

  // Root flare.
  cyl(g, barkMat, 0.2 * sizeK, 0.3 * sizeK, 0.22, 0, 0.11, 0, { seg: 8 });

  // Crown bulb + fronds.
  const crown = new THREE.Group();
  crown.position.set(px, py, pz);
  g.add(crown);
  sph(crown, ringMat, 0.26 * sizeK, 0, 0.02, 0, { ws: 8, hs: 7 });
  const frondCount = Math.max(4, Math.floor(opts.fronds ?? 10));
  const fGeo = palmFrondGeometry();
  for (let k = 0; k < frondCount; k++) {
    const az = (k / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.38;
    const layer = k % 3;
    const pitch = layer === 0 ? -0.46 : layer === 1 ? -0.08 : 0.26;
    const s = (layer === 2 ? 1.04 : 0.92) + (rng() - 0.5) * 0.16;
    const fm = new THREE.Mesh(fGeo, k % 3 === 2 ? leafLight : leafMat);
    fm.position.set(0, 0.06, 0);
    fm.rotation.order = 'YXZ';
    fm.rotation.set(pitch + (rng() - 0.5) * 0.1, az, (rng() - 0.5) * 0.3);
    fm.scale.setScalar(s * sizeK);
    fm.castShadow = true;
    fm.receiveShadow = true;
    fm.name = `frond-${k}`;
    crown.add(fm);
  }

  // Coconuts tucked under the crown.
  if (opts.coconuts !== false) {
    const nutMat = matColor('#5b3f29', 0.9, 0);
    const count = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      sph(crown, nutMat, (0.105 + rng() * 0.03) * sizeK, Math.cos(a) * 0.17 * sizeK, -0.16 * sizeK - rng() * 0.05, Math.sin(a) * 0.17 * sizeK, {
        ws: 8,
        hs: 6,
      });
    }
  }
  return finishProp(g, 'palm', opts, {
    shape: 'cylinder',
    radius: 0.3 * sizeK,
    halfHeight: Math.min(2.4, H / 2),
    centerY: Math.min(2.4, H / 2),
    surface: 'concrete',
  });
}

// ---------------------------------------------------------------------------
// 5. Broadleaf street tree
// ---------------------------------------------------------------------------
export interface StreetTreeOptions extends PropTransformOptions {
  /** Overall height in metres (default 5.4). */
  height?: number;
  /** Main canopy color (default leafy green). */
  canopyColor?: string;
  /** Deterministic variation seed (default 3). */
  seed?: number;
  /** Add a cast-iron tree grate at the base (default true). */
  grate?: boolean;
}

/** Street tree with a bent trunk, branches and clustered broadleaf canopy. */
export function makeStreetTree(opts: StreetTreeOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const rng = mulberry32(opts.seed ?? 3);
  const H = opts.height ?? 5.4;
  const barkMat = materials.bark as THREE.Material;
  const leafA = matColor(opts.canopyColor ?? '#4f8f3f', 0.85, 0);
  const leafB = matColor('#3d7737', 0.88, 0);
  const leafC = matColor('#67a04b', 0.82, 0);

  const trunkH = H * 0.53;
  const leanAmt = 0.1 + rng() * 0.1;
  const leanDir = rng() * Math.PI * 2;
  const midX = Math.cos(leanDir) * leanAmt, midZ = Math.sin(leanDir) * leanAmt;
  const topX = midX * 1.8, topZ = midZ * 1.8;
  tubeBetween(g, [0, 0, 0], [midX, trunkH * 0.55, midZ], 0.18, barkMat, { seg: 8 });
  tubeBetween(g, [midX, trunkH * 0.55, midZ], [topX, trunkH, topZ], 0.135, barkMat, { seg: 8 });
  cyl(g, barkMat, 0.2, 0.29, 0.24, 0, 0.12, 0, { seg: 8 });

  const ccx = topX, ccy = H * 0.74, ccz = topZ;
  // Branches reaching into three canopy clusters.
  for (let i = 0; i < 3; i++) {
    const a = leanDir + (i / 3) * Math.PI * 2 + rng() * 0.5;
    const bx = ccx + Math.cos(a) * 0.85, by = ccy - 0.25 + rng() * 0.4, bzz = ccz + Math.sin(a) * 0.85;
    tubeBetween(g, [topX, trunkH - 0.15, topZ], [bx, by, bzz], 0.06, barkMat, { seg: 6 });
  }
  // Canopy clusters.
  ico(g, leafA, 1, ccx, ccy + 0.1, ccz, { sx: 1.45, sy: 1.15, sz: 1.45, ry: rng() * 3, detail: 1 });
  const clusters = 6;
  for (let i = 0; i < clusters; i++) {
    const a = (i / clusters) * Math.PI * 2 + rng() * 0.5;
    const rad = 0.95 + rng() * 0.4;
    const sc = 0.95 + rng() * 0.38;
    ico(g, i % 3 === 0 ? leafB : i % 3 === 1 ? leafA : leafC, 1, ccx + Math.cos(a) * rad, ccy + (rng() - 0.5) * 0.8, ccz + Math.sin(a) * rad, {
      sx: sc * 1.1,
      sy: sc * 0.86,
      sz: sc * 1.1,
      ry: rng() * Math.PI * 2,
      detail: 1,
    });
  }
  if (opts.grate !== false) {
    const grateMat = matColor('#2b3337', 0.55, 0.6);
    box(g, grateMat, 1.35, 0.03, 1.35, 0, 0.015, 0, { castShadow: false });
    box(g, materials.dirt, 0.78, 0.036, 0.78, 0, 0.018, 0, { castShadow: false });
    box(g, grateMat, 1.25, 0.042, 0.045, 0, 0.021, -0.18, { castShadow: false });
    box(g, grateMat, 1.25, 0.042, 0.045, 0, 0.021, 0.18, { castShadow: false });
  }
  return finishProp(g, 'tree', opts, {
    shape: 'cylinder',
    radius: 0.32,
    halfHeight: 1.6,
    centerY: 1.6,
    surface: 'concrete',
  });
}

// ---------------------------------------------------------------------------
// 6. Planter shrub / flowers
// ---------------------------------------------------------------------------
export interface PlanterShrubOptions extends PropTransformOptions {
  variant?: 'shrub' | 'bush' | 'flowers' | 'mixed';
  /** Overall size factor (default 0.8). */
  size?: number;
  seed?: number;
  /** Place the plant in a terracotta pot. */
  potted?: boolean;
  flowerColors?: string[];
}

/** Leafy shrub, bush or flowering planter (optionally in a terracotta pot). */
export function makePlanterShrub(opts: PlanterShrubOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const rng = mulberry32(opts.seed ?? 5);
  const s = Math.max(0.25, opts.size ?? 0.8);
  const variant = opts.variant ?? 'shrub';
  const potted = opts.potted === true;
  const leafA = matColor('#4e8c41', 0.86, 0);
  const leafB = matColor('#3d7537', 0.88, 0);
  const leafC = matColor('#66a24d', 0.84, 0);
  const potTopR = 0.5 * s + 0.08;
  let y0 = 0;

  if (potted) {
    const potH = 0.52;
    cyl(g, materials.terracotta, potTopR, potTopR * 0.72, potH, 0, potH / 2, 0, { seg: 14 });
    cyl(g, matColor('#b25a3d', 0.85, 0), potTopR + 0.045, potTopR + 0.03, 0.09, 0, potH - 0.02, 0, { seg: 14 });
    cyl(g, matColor('#3b2a1e', 0.95, 0), potTopR - 0.03, potTopR - 0.03, 0.03, 0, potH + 0.002, 0, {
      seg: 14,
      castShadow: false,
    });
    y0 = potH - 0.02;
  }

  const k = s * 1.35;
  const blobCount = variant === 'bush' || variant === 'mixed' ? 5 : 4;
  for (let i = 0; i < blobCount; i++) {
    const central = i === 0;
    const a = rng() * Math.PI * 2;
    const rad = central ? 0 : (0.22 + rng() * 0.2) * k;
    const bs = (central ? 0.62 : 0.42 + rng() * 0.16) * k;
    const by = y0 + (central ? 0.66 : 0.42 + rng() * 0.26) * k;
    ico(g, i % 3 === 0 ? leafB : i % 3 === 1 ? leafA : leafC, 1, Math.cos(a) * rad, by, Math.sin(a) * rad, {
      sx: bs,
      sy: bs * 0.85,
      sz: bs,
      ry: rng() * Math.PI * 2,
      detail: 1,
    });
  }

  if (variant === 'flowers' || variant === 'mixed') {
    const count = 18;
    const fGeo = cachedGeo('flower-bud', () => new THREE.SphereGeometry(0.055, 6, 5));
    const fMat = matColor('#ffffff', 0.6, 0.02);
    const flowers = new THREE.InstancedMesh(fGeo, fMat, count);
    const dummy = new THREE.Object3D();
    const palette =
      opts.flowerColors && opts.flowerColors.length > 0
        ? opts.flowerColors
        : ['#f2b33d', '#e3437a', '#f5ead6', '#e5613f', '#b9d44a'];
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const rad = (0.12 + rng() * 0.42) * k;
      const fy = y0 + (0.6 + rng() * 0.42) * k;
      dummy.position.set(Math.cos(a) * rad, fy, Math.sin(a) * rad);
      dummy.scale.setScalar((0.7 + rng() * 0.7) * s);
      dummy.rotation.set(0, rng() * 3, 0);
      dummy.updateMatrix();
      flowers.setMatrixAt(i, dummy.matrix);
      col.set(palette[Math.floor(rng() * palette.length)]);
      flowers.setColorAt(i, col);
    }
    flowers.instanceMatrix.needsUpdate = true;
    if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
    flowers.castShadow = false;
    flowers.receiveShadow = false;
    flowers.name = 'planter-flowers';
    flowers.computeBoundingSphere();
    g.add(flowers);
  }

  const totalH = y0 + 1.2 * k;
  return finishProp(g, 'planter', opts, {
    shape: 'cylinder',
    radius: potted ? potTopR + 0.04 : 0.5 * k,
    halfHeight: totalH / 2,
    centerY: totalH / 2,
    surface: 'dirt',
  });
}

// ---------------------------------------------------------------------------
// 7. Bollard
// ---------------------------------------------------------------------------
export interface BollardOptions extends PropTransformOptions {
  height?: number;
  radius?: number;
  color?: string;
  stripe?: string;
}

/** Domed steel bollard with reflective bands and a flanged base. */
export function makeBollard(opts: BollardOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const H = opts.height ?? 0.9;
  const R = opts.radius ?? 0.085;
  const bodyMat = matColor(opts.color ?? '#2e4a52', 0.45, 0.6);
  const stripeMat = matColor(opts.stripe ?? '#f2b33d', 0.42, 0.35, { emissive: '#f2b33d', emissiveIntensity: 0.12 });
  const flangeMat = matColor('#242b2e', 0.5, 0.65);
  cyl(g, flangeMat, R * 1.55, R * 1.75, 0.05, 0, 0.025, 0, { seg: 12 });
  cyl(g, bodyMat, R * 0.88, R, H, 0, H / 2, 0, { seg: 12 });
  for (const f of [0.6, 0.8]) {
    cyl(g, stripeMat, R * (0.9 + f * 0.08), R * (0.9 + f * 0.08), 0.07, 0, H * f, 0, { seg: 12, castShadow: false });
  }
  sph(g, bodyMat, R * 0.9, 0, H, 0, { sy: 0.55, ws: 12, hs: 8 });
  return finishProp(g, 'bollard', opts, {
    shape: 'cylinder',
    radius: R * 1.3,
    halfHeight: (H + 0.1) / 2,
    centerY: (H + 0.1) / 2,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 8. Fire hydrant
// ---------------------------------------------------------------------------
export interface HydrantOptions extends PropTransformOptions {
  color?: string;
  capColor?: string;
}

/** Classic cast-iron fire hydrant with brass caps and side outlets. */
export function makeHydrant(opts: HydrantOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const body = matColor(opts.color ?? '#c94833', 0.5, 0.35);
  const cap = matColor(opts.capColor ?? '#c9a24b', 0.35, 0.7);
  const dark = matColor('#2a2d30', 0.55, 0.5);
  cyl(g, body, 0.18, 0.2, 0.05, 0, 0.025, 0, { seg: 14 });
  cyl(g, body, 0.13, 0.145, 0.12, 0, 0.11, 0, { seg: 12 });
  cyl(g, body, 0.11, 0.125, 0.42, 0, 0.36, 0, { seg: 12 });
  cyl(g, cap, 0.14, 0.14, 0.035, 0, 0.585, 0, { seg: 12 });
  sph(g, body, 0.125, 0, 0.62, 0, { sy: 0.82, ws: 12, hs: 8 });
  cyl(g, cap, 0.035, 0.035, 0.075, 0, 0.74, 0, { seg: 6 });
  // Side outlets along X.
  for (const s of [-1, 1]) {
    cyl(g, body, 0.062, 0.07, 0.1, s * 0.15, 0.44, 0, { seg: 10, rz: Math.PI / 2 });
    cyl(g, cap, 0.078, 0.078, 0.035, s * 0.205, 0.44, 0, { seg: 6, rz: Math.PI / 2 });
    cyl(g, dark, 0.025, 0.025, 0.035, s * 0.228, 0.44, 0, { seg: 6, rz: Math.PI / 2 });
  }
  // Front pumper outlet toward +Z.
  cyl(g, body, 0.078, 0.085, 0.1, 0, 0.35, 0.14, { seg: 10, rx: Math.PI / 2 });
  cyl(g, cap, 0.098, 0.098, 0.04, 0, 0.35, 0.2, { seg: 8, rx: Math.PI / 2 });
  cyl(g, dark, 0.03, 0.03, 0.04, 0, 0.35, 0.225, { seg: 6, rx: Math.PI / 2 });
  return finishProp(g, 'hydrant', opts, {
    shape: 'cylinder',
    radius: 0.2,
    halfHeight: 0.38,
    centerY: 0.38,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 9. Sign post (canvas text sign)
// ---------------------------------------------------------------------------
export interface SignPostOptions extends PropTransformOptions {
  title: string;
  subtitle?: string;
  /** Background color. */
  bg?: string;
  /** Text color. */
  fg?: string;
  /** Accent color. */
  accent?: string;
  /** Sign face width (default 1.5). */
  width?: number;
  /** Sign face height (default 0.85). */
  height?: number;
  /** Pole height for `street` style (default 2.7). */
  poleHeight?: number;
  /** 'street' = pole-mounted sign; 'board' = A-frame sandwich board. */
  style?: 'street' | 'board';
}

function drawSignFace(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  bg: string,
  fg: string,
  accent: string,
): void {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = hexA('#000000', 0.1);
  ctx.fillRect(0, 0, w, h * 0.1);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, h * 0.07);
  ctx.fillRect(0, h - h * 0.05, w, h * 0.05);
  ctx.strokeStyle = hexA(fg, 0.85);
  ctx.lineWidth = Math.max(3, w * 0.012);
  ctx.strokeRect(w * 0.02, h * 0.02, w * 0.96, h * 0.96);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const hasSub = subtitle.trim().length > 0;
  const titleY = hasSub ? h * 0.43 : h * 0.53;
  fitFont(ctx, title, w * 0.84, h * (hasSub ? 0.4 : 0.46), 900, 'Impact, "Arial Narrow", sans-serif');
  shadowedText(ctx, title, w / 2, titleY, fg, hexA('#000000', 0.35), 3, 4);
  if (hasSub) {
    fitFont(ctx, subtitle, w * 0.84, h * 0.15, 700, '"Courier New", monospace');
    ctx.fillStyle = accent;
    ctx.fillText(subtitle, w / 2, h * 0.74);
  }
  ctx.fillStyle = hexA('#000000', 0.4);
  for (const [rx, ry] of [[0.055, 0.13], [0.945, 0.13], [0.055, 0.86], [0.945, 0.86]] as const) {
    ctx.beginPath();
    ctx.arc(w * rx, h * ry, Math.max(2, w * 0.008), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Pole-mounted or A-frame canvas sign with fully customizable text and colors. */
export function makeSignPost(opts: SignPostOptions): THREE.Group {
  const g = new THREE.Group();
  const title = (opts.title ?? '').trim() || 'MARISOL BAY';
  const subtitle = (opts.subtitle ?? '').trim();
  const bg = opts.bg ?? '#1f5f70';
  const fg = opts.fg ?? '#f5ead6';
  const accent = opts.accent ?? '#f2b33d';
  const width = Math.max(0.3, opts.width ?? 1.5);
  const height = Math.max(0.2, opts.height ?? 0.85);
  const style = opts.style ?? 'street';
  const iron = matColor('#2b3236', 0.45, 0.7);
  const brass = matColor('#c9a25a', 0.35, 0.65);
  const pxW = 512;
  const pxH = Math.max(48, Math.min(768, Math.round((pxW * height) / width)));
  const key = `sign:${title}|${subtitle}|${bg}|${fg}|${accent}|${r3(width)}x${r3(height)}`;
  const faceMat = texMaterial(
    key,
    pxW,
    pxH,
    (ctx, w, h) => drawSignFace(ctx, w, h, title, subtitle, bg, fg, accent),
    bg,
    { emissiveIntensity: 0.12, roughness: 0.7 },
  );

  if (style === 'board') {
    const tilt = 0.15;
    const faceY = (height / 2 + 0.045) * Math.cos(tilt) + 0.015;
    for (const side of [-1, 1] as const) {
      const face = new THREE.Group();
      face.position.set(0, faceY, side * 0.145);
      face.rotation.x = side > 0 ? -tilt : tilt;
      g.add(face);
      box(face, iron, width + 0.09, height + 0.09, 0.05, 0, 0, 0);
      plane(face, faceMat, width, height, 0, 0, side * 0.029, { ry: side > 0 ? 0 : Math.PI });
      box(face, iron, width + 0.2, 0.05, 0.18, 0, height / 2 + 0.045, 0);
    }
    box(g, brass, 0.05, 0.03, 0.32, 0, 2 * faceY + 0.045, 0.14);
    const topY = 2 * faceY + 0.19;
    return finishProp(g, 'sign', opts, {
      shape: 'cuboid',
      halfExtents: { x: width / 2 + 0.1, y: topY / 2, z: 0.32 },
      centerY: topY / 2,
      surface: 'wood',
    });
  }

  const poleH = Math.max(1.2, opts.poleHeight ?? 2.7);
  const pole = matColor('#2c3438', 0.45, 0.7);
  cyl(g, pole, 0.045, 0.055, poleH, 0, poleH / 2, 0, { seg: 8 });
  cyl(g, iron, 0.11, 0.14, 0.08, 0, 0.04, 0, { seg: 10 });
  cyl(g, brass, 0.07, 0.07, 0.035, 0, 0.1, 0, { seg: 10 });
  sph(g, brass, 0.06, 0, poleH + 0.045, 0, { castShadow: false });
  const board = new THREE.Group();
  board.position.set(0, poleH - height / 2 - 0.02, 0.062);
  g.add(board);
  box(board, iron, width + 0.09, height + 0.09, 0.055, 0, 0, 0);
  plane(board, faceMat, width, height, 0, 0, 0.031);
  plane(board, faceMat, width, height, 0, 0, -0.031, { ry: Math.PI });
  box(board, iron, 0.14, Math.min(0.34, height * 0.5), 0.05, 0, 0, -0.05);
  return finishProp(g, 'sign', opts, {
    shape: 'cylinder',
    radius: 0.14,
    halfHeight: poleH / 2,
    centerY: poleH / 2,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 10. Vending machine
// ---------------------------------------------------------------------------
export interface VendingMachineOptions extends PropTransformOptions {
  bodyColor?: string;
  accent?: string;
  /** Header brand text (default 'GRIP FUEL'). */
  title?: string;
  /** Glowing display front (default true). */
  glow?: boolean;
}

function drawVendingFront(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  body: string,
  accent: string,
): void {
  const rng = mulberry32(77);
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, w, h);
  const edge = ctx.createLinearGradient(0, 0, w, 0);
  edge.addColorStop(0, 'rgba(0,0,0,0.28)');
  edge.addColorStop(0.07, 'rgba(0,0,0,0)');
  edge.addColorStop(0.93, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);

  // Header band.
  const headH = h * 0.145;
  ctx.fillStyle = accent;
  ctx.fillRect(w * 0.025, h * 0.02, w * 0.95, headH);
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(w * 0.025, h * 0.02 + headH - 6, w * 0.95, 6);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, title, w * 0.86, headH * 0.68, 900, 'Impact, "Arial Narrow", sans-serif', true);
  shadowedText(ctx, title, w * 0.5, h * 0.02 + headH * 0.5, '#f8efdc', 'rgba(0,0,0,0.4)', 2, 3);
  // Marquee dots.
  ctx.fillStyle = '#ffe7a8';
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    ctx.arc(w * (0.09 + i * 0.136), h * 0.02 + headH - 12, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glass display window.
  const wx = w * 0.06, wy = h * 0.19, ww = w * 0.6, wh = h * 0.53;
  const gl = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
  gl.addColorStop(0, '#12333b');
  gl.addColorStop(0.55, '#1e525c');
  gl.addColorStop(1, '#0c2329');
  ctx.fillStyle = gl;
  ctx.fillRect(wx, wy, ww, wh);
  const rows = 4, cols = 4;
  const rowH = wh / rows;
  const cellW = ww / cols;
  const packs = ['#f2b33d', '#e5613f', '#8fd0c8', '#e3437a', '#b9d44a', '#f5ead6', '#7a3ea8', '#ffd166'];
  for (let r = 0; r < rows; r++) {
    const yTop = wy + r * rowH;
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(wx, yTop + rowH * 0.86, ww, rowH * 0.07);
    ctx.fillStyle = 'rgba(200,230,235,0.25)';
    ctx.fillRect(wx, yTop + rowH * 0.86, ww, 2);
    ctx.fillStyle = hexA(accent, 0.4);
    ctx.fillRect(wx + 3, yTop + 4, ww - 6, 3);
    for (let c = 0; c < cols; c++) {
      const cx = wx + c * cellW;
      // Spiral coil.
      ctx.strokeStyle = 'rgba(220,235,240,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const sx = cx + cellW * (0.14 + k * 0.08);
        ctx.moveTo(sx, yTop + rowH * 0.86);
        ctx.lineTo(sx + 6, yTop + rowH * 0.3);
      }
      ctx.stroke();
      // Snack packets.
      const pc = packs[Math.floor(rng() * packs.length)];
      const pw = cellW * 0.42, ph = rowH * 0.58;
      const px = cx + cellW * 0.46, py = yTop + rowH * 0.86 - ph;
      fillRR(ctx, px - pw * 0.34, py + ph * 0.1, pw * 0.55, ph * 0.78, 4, hexA(pc, 0.72));
      fillRR(ctx, px, py, pw, ph, 5, pc);
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.fillRect(px + pw * 0.13, py + ph * 0.14, pw * 0.74, ph * 0.2);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(px + pw * 0.18, py + ph * 0.46, pw * 0.64, 4);
      ctx.fillRect(px + pw * 0.26, py + ph * 0.62, pw * 0.48, 3);
    }
  }
  ctx.fillStyle = accent;
  ctx.fillRect(wx + ww - 7, wy + 6, 4, wh - 12);
  // Glass reflections.
  ctx.save();
  ctx.beginPath();
  ctx.rect(wx, wy, ww, wh);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.05, wy);
  ctx.lineTo(wx + ww * 0.3, wy);
  ctx.lineTo(wx + ww * 0.1, wy + wh);
  ctx.lineTo(wx - ww * 0.1, wy + wh);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.38, wy);
  ctx.lineTo(wx + ww * 0.46, wy);
  ctx.lineTo(wx + ww * 0.27, wy + wh);
  ctx.lineTo(wx + ww * 0.19, wy + wh);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#c8ced1';
  ctx.lineWidth = 6;
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(wx - 4, wy - 4, ww + 8, wh + 8);

  // Right control column.
  const cx0 = w * 0.7, cw = w * 0.24;
  fillRR(ctx, cx0, h * 0.19, cw, h * 0.34, 6, '#23292d');
  strokeRR(ctx, cx0, h * 0.19, cw, h * 0.34, 6, '#5b6469', 2);
  fillRR(ctx, cx0 + cw * 0.12, h * 0.205, cw * 0.76, h * 0.042, 3, '#0c1513');
  ctx.fillStyle = '#8dffb0';
  ctx.font = fontStr(h * 0.026, 700, '"Courier New", monospace');
  ctx.textAlign = 'center';
  ctx.fillText('0.75', cx0 + cw * 0.5, h * 0.227);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = r === 3 && c === 1 ? accent : '#c8ced1';
      ctx.beginPath();
      ctx.arc(cx0 + cw * (0.24 + c * 0.26), h * (0.275 + r * 0.05), w * 0.022, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  fillRR(ctx, cx0 + cw * 0.43, h * 0.42, cw * 0.14, h * 0.062, 3, '#090c0d');
  fillRR(ctx, cx0 + cw * 0.2, h * 0.487, cw * 0.6, h * 0.014, 3, '#090c0d');
  fillRR(ctx, cx0 + cw * 0.25, h * 0.565, cw * 0.5, h * 0.085, 4, '#0e1214');
  fillRR(ctx, cx0 + cw * 0.32, h * 0.59, cw * 0.36, h * 0.02, 2, accent);

  // Coin return / card slot strip below.
  fillRR(ctx, cx0, h * 0.55, cw, h * 0.1, 6, '#1c2225');
  fillRR(ctx, cx0 + cw * 0.2, h * 0.575, cw * 0.6, h * 0.05, 3, '#0a0e10');
  fillRR(ctx, cx0 + cw * 0.3, h * 0.592, cw * 0.4, h * 0.012, 2, accent);

  // Dispenser flap.
  fillRR(ctx, w * 0.1, h * 0.765, w * 0.52, h * 0.115, 8, '#0f1315');
  strokeRR(ctx, w * 0.1, h * 0.765, w * 0.52, h * 0.115, 8, '#3c4448', 3);
  fillRR(ctx, w * 0.12, h * 0.785, w * 0.48, h * 0.02, 4, accent);
  ctx.fillStyle = 'rgba(245,234,214,0.8)';
  ctx.font = fontStr(h * 0.024, 700, '"Courier New", monospace');
  ctx.textAlign = 'center';
  ctx.fillText('PUSH - GRAB - GO', w * 0.36, h * 0.845);

  // Sticker + vents bottom right.
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(w * 0.83, h * 0.81, w * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8efdc';
  drawStar(ctx, w * 0.83, h * 0.81, w * 0.055, w * 0.024, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(w * 0.71, h * (0.89 + i * 0.016));
    ctx.lineTo(w * 0.94, h * (0.89 + i * 0.016));
    ctx.stroke();
  }
}

/** Glowing snack vending machine with a detailed lit front panel and 3D trim. */
export function makeVendingMachine(opts: VendingMachineOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const W = 1.0, H = 1.92, D = 0.78;
  const bodyColor = opts.bodyColor ?? '#c94833';
  const accent = opts.accent ?? '#f2b33d';
  const title = (opts.title ?? 'GRIP FUEL').trim() || 'GRIP FUEL';
  const bodyMat = matColor(bodyColor, 0.45, 0.3);
  const accentMat = matColor(accent, 0.45, 0.25);
  const darkMat = matColor('#20262a', 0.5, 0.6);
  const glow = opts.glow !== false;

  box(g, materials.concreteDark, W + 0.06, 0.08, D + 0.06, 0, 0.04, 0);
  const bodyH = H - 0.12;
  box(g, bodyMat, W, bodyH, D, 0, 0.08 + bodyH / 2, 0);
  box(g, bodyMat, W + 0.06, 0.07, D + 0.06, 0, H - 0.02, 0);
  // Side accent stripes (a slim vertical band near the front edge).
  for (const s of [-1, 1]) {
    box(g, accentMat, 0.018, bodyH - 0.22, 0.2, s * (W / 2 + 0.006), 0.08 + bodyH / 2, D / 2 - 0.16);
  }
  // Front graphic panel.
  const fw = W - 0.04, fh = H - 0.17;
  const pxW = 384;
  const pxH = Math.max(64, Math.round((pxW * fh) / fw));
  const key = `vending:${title}|${bodyColor}|${accent}`;
  const frontMat = texMaterial(
    key,
    pxW,
    pxH,
    (ctx, w, h) => drawVendingFront(ctx, w, h, title, bodyColor, accent),
    bodyColor,
    { emissiveIntensity: glow ? 0.85 : 0.08, roughness: 0.35, metalness: 0.25 },
  );
  plane(g, frontMat, fw, fh, 0, 0.08 + bodyH / 2 + 0.005, D / 2 + 0.004, { receiveShadow: false });
  // 3D door handle, dispenser lip, top light bar.
  box(g, materials.brushedSteel, 0.035, 0.34, 0.035, W / 2 - 0.075, 1.12, D / 2 + 0.02);
  box(g, darkMat, 0.6, 0.05, 0.06, -W * 0.14, 0.36, D / 2 + 0.01);
  if (glow) {
    box(g, glowMat('#fff1d0', accent, 1.2, 0.35, 0), W * 0.86, 0.022, 0.03, 0, H - 0.085, D / 2 + 0.02, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  return finishProp(g, 'vending', opts, {
    shape: 'cuboid',
    halfExtents: { x: W / 2 + 0.03, y: H / 2, z: D / 2 + 0.03 },
    centerY: H / 2,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 11. Traffic cone
// ---------------------------------------------------------------------------
export interface TrafficConeOptions extends PropTransformOptions {
  color?: string;
  stripeColor?: string;
}

/** Rubber traffic cone with a reflective band. */
export function makeTrafficCone(opts: TrafficConeOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const orange = opts.color ?? '#f26a2e';
  const coneMat = matColor(orange, 0.55, 0.05);
  const baseMat = matColor('#b8481d', 0.8, 0.05);
  const bandMat = matColor(opts.stripeColor ?? '#f5ead6', 0.35, 0.05, { emissive: '#f5ead6', emissiveIntensity: 0.22 });
  box(g, baseMat, 0.36, 0.035, 0.36, 0, 0.0175, 0);
  box(g, baseMat, 0.3, 0.014, 0.3, 0, 0.042, 0);
  part(g, geoCone(0.155, 0.54, 10), coneMat, 0, 0.035 + 0.27, 0, {});
  part(g, geoCyl(0.079, 0.107, 0.125, 10, true), bandMat, 0, 0.345, 0, { castShadow: false });
  part(g, geoCyl(0.043, 0.055, 0.06, 10, true), bandMat, 0, 0.47, 0, { castShadow: false });
  return finishProp(g, 'cone', opts, null);
}

// ---------------------------------------------------------------------------
// 12. Pallet stack
// ---------------------------------------------------------------------------
export interface PalletStackOptions extends PropTransformOptions {
  /** Number of stacked pallets, 1-8 (default 3). */
  count?: number;
  seed?: number;
  /** Optional painted wood color for the top boards. */
  color?: string;
}

/** Messy stack of wooden shipping pallets with natural offsets. */
export function makePalletStack(opts: PalletStackOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const count = Math.max(1, Math.min(8, Math.floor(opts.count ?? 3)));
  const rng = mulberry32(opts.seed ?? 11);
  const woodA = opts.color ? matColor(opts.color, 0.82, 0.02) : (materials.wood as THREE.Material);
  const woodB = materials.plywood as THREE.Material;
  const woodC = matColor('#8a5c35', 0.82, 0.02);
  const PH = 0.143;
  for (let k = 0; k < count; k++) {
    const pallet = new THREE.Group();
    pallet.position.set(k === 0 ? 0 : (rng() - 0.5) * 0.09, k * (PH + 0.003), k === 0 ? 0 : (rng() - 0.5) * 0.09);
    pallet.rotation.y = (rng() - 0.5) * (k === 0 ? 0.05 : 0.2);
    g.add(pallet);
    const material = k % 2 === 0 ? woodA : woodB;
    // Top deck boards run along X (5 boards).
    for (let i = 0; i < 5; i++) {
      box(pallet, i === 2 ? woodC : material, 1.2, 0.022, 0.135, 0, 0.132, -0.43 + i * 0.215);
    }
    // Three stringers along Z.
    for (const x of [-0.5, 0, 0.5]) {
      box(pallet, woodC, 0.1, 0.1, 1.0, x, 0.071, 0);
    }
    // Bottom boards along X (3 boards).
    for (const z of [-0.42, 0, 0.42]) {
      box(pallet, material, 1.2, 0.022, 0.14, 0, 0.011, z);
    }
  }
  const topH = (count - 1) * (PH + 0.003) + PH;
  return finishProp(g, 'pallet', opts, {
    shape: 'cuboid',
    halfExtents: { x: 0.63, y: topH / 2, z: 0.53 },
    centerY: topH / 2,
    surface: 'wood',
  });
}

// ---------------------------------------------------------------------------
// 13. Bicycle
// ---------------------------------------------------------------------------
export interface BicycleOptions extends PropTransformOptions {
  color?: string;
  accent?: string;
  /** Lean angle around X in radians (default 0.13). */
  lean?: number;
  /** Add a front crate/basket. */
  basket?: boolean;
}

/** City bicycle with spoked wheels, full frame, saddle, bars and kickstand. */
export function makeBicycle(opts: BicycleOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const frameMat = matColor(opts.color ?? '#1f8a8c', 0.4, 0.45);
  const accentMat = matColor(opts.accent ?? '#f2b33d', 0.45, 0.25);
  const metal = materials.brushedSteel as THREE.Material;
  const dark = matColor('#22272a', 0.55, 0.5);
  const tireMat = materials.rubber as THREE.Material;
  const inner = new THREE.Group();
  inner.rotation.x = opts.lean ?? 0.13;
  g.add(inner);

  // Wheels (in the XY plane; bike runs along X).
  const wheelY = 0.36;
  for (const wx of [-0.52, 0.52]) {
    torus(inner, tireMat, 0.33, 0.028, wx, wheelY, 0, { radial: 8, tubular: 22 });
    torus(inner, metal, 0.3, 0.011, wx, wheelY, 0, { radial: 6, tubular: 20, castShadow: false });
    for (let i = 0; i < 4; i++) {
      box(inner, metal, 0.57, 0.011, 0.011, wx, wheelY, 0, { rz: (i * Math.PI) / 4, castShadow: false });
    }
    cyl(inner, metal, 0.032, 0.032, 0.09, wx, wheelY, 0, { seg: 8, rx: Math.PI / 2 });
  }

  // Frame geometry points.
  const BB: [number, number, number] = [-0.05, 0.33, 0];
  const RH: [number, number, number] = [-0.52, wheelY, 0];
  const FH: [number, number, number] = [0.52, wheelY, 0];
  const SC: [number, number, number] = [-0.22, 0.86, 0];
  const HT: [number, number, number] = [0.36, 0.92, 0];
  const HB: [number, number, number] = [0.4, 0.75, 0];
  tubeBetween(inner, BB, SC, 0.022, frameMat);
  tubeBetween(inner, BB, HB, 0.024, frameMat);
  tubeBetween(inner, SC, HT, 0.022, frameMat);
  tubeBetween(inner, HB, HT, 0.027, frameMat);
  // Rear triangle (paired stays).
  for (const z of [-0.045, 0.045]) {
    tubeBetween(inner, [BB[0], BB[1], z], [RH[0], RH[1], z * 1.1], 0.015, frameMat);
    tubeBetween(inner, [SC[0], SC[1], z * 0.6], [RH[0], RH[1], z * 1.1], 0.014, frameMat);
    tubeBetween(inner, [HB[0], HB[1], z], [FH[0], FH[1], z], 0.016, frameMat);
  }
  // Seat post + saddle.
  tubeBetween(inner, SC, [-0.24, 0.96, 0], 0.016, metal);
  sph(inner, dark, 0.14, -0.25, 0.985, 0, { sx: 1.0, sy: 0.3, sz: 0.55, ws: 10, hs: 7 });
  // Stem + handlebar + grips.
  tubeBetween(inner, HT, [0.34, 1.03, 0], 0.018, metal);
  cyl(inner, metal, 0.015, 0.015, 0.54, 0.34, 1.03, 0, { seg: 8, rx: Math.PI / 2 });
  for (const s of [-1, 1]) {
    cyl(inner, dark, 0.024, 0.024, 0.11, 0.34, 1.03, s * 0.235, { seg: 8, rx: Math.PI / 2 });
  }
  // Crank + pedals + chain.
  cyl(inner, metal, 0.036, 0.036, 0.1, BB[0], BB[1], 0, { seg: 10, rx: Math.PI / 2 });
  box(inner, dark, 0.02, 0.2, 0.02, BB[0] + 0.04, BB[1] + 0.08, 0.062, { rz: 0.35 });
  box(inner, dark, 0.02, 0.2, 0.02, BB[0] - 0.04, BB[1] - 0.08, 0.062, { rz: 0.35 });
  box(inner, accentMat, 0.1, 0.028, 0.075, BB[0] + 0.085, BB[1] + 0.175, 0.1);
  box(inner, accentMat, 0.1, 0.028, 0.075, BB[0] - 0.085, BB[1] - 0.175, 0.1);
  box(inner, dark, 0.46, 0.014, 0.012, -0.285, 0.34, 0.058, { castShadow: false });
  // Rear fender arc.
  part(inner, cachedGeo('bike-fender', () => new THREE.TorusGeometry(0.355, 0.022, 5, 12, Math.PI * 0.75)), accentMat, -0.52, wheelY, 0, {
    rz: Math.PI * 0.12,
    sz: 0.8,
    castShadow: false,
  });
  // Kickstand (kept in the un-leaned group so it reaches the ground).
  tubeBetween(g, [-0.28, 0.3, 0.03], [-0.36, 0.015, 0.26], 0.012, dark, { seg: 6 });
  // Front crate.
  if (opts.basket === true) {
    const crate = matColor('#b98b5c', 0.85, 0.02);
    box(inner, crate, 0.34, 0.24, 0.3, 0.54, 0.9, 0);
    box(inner, dark, 0.36, 0.02, 0.04, 0.54, 1.03, 0);
    box(inner, dark, 0.36, 0.02, 0.04, 0.54, 0.9, 0);
  }
  return finishProp(g, 'bicycle', opts, null);
}

// ---------------------------------------------------------------------------
// 14 & 15. Vehicles (parked car, delivery van)
// ---------------------------------------------------------------------------
type Variant2 = 'hatchback' | 'sedan';

interface CarSpec {
  width: number;
  length: number;
  wheelZ: number;
  wheelR: number;
  wheelW: number;
  roofY: number;
  profile: [number, number][];
  windshield: { base: [number, number]; top: [number, number] };
  rearGlass: { base: [number, number]; top: [number, number] };
  sideGlass: [number, number][][];
}

const CAR_SPECS: Record<Variant2, CarSpec> = {
  hatchback: {
    width: 1.72,
    length: 4.0,
    wheelZ: 1.27,
    wheelR: 0.305,
    wheelW: 0.21,
    roofY: 1.44,
    profile: [
      [-1.96, 0.3], [-2.02, 0.56], [-1.93, 0.84], [-0.9, 0.94], [-0.48, 1.41], [0.92, 1.44],
      [1.74, 1.02], [1.95, 0.62], [1.97, 0.32], [1.3, 0.27], [-1.3, 0.27],
    ],
    windshield: { base: [-0.9, 0.94], top: [-0.48, 1.41] },
    rearGlass: { base: [1.74, 1.02], top: [0.92, 1.44] },
    sideGlass: [
      [[-0.82, 0.99], [-0.5, 1.34], [0.08, 1.36], [0.08, 0.99]],
      [[0.16, 0.99], [0.16, 1.36], [0.86, 1.36], [1.5, 1.03]],
    ],
  },
  sedan: {
    width: 1.76,
    length: 4.35,
    wheelZ: 1.38,
    wheelR: 0.31,
    wheelW: 0.21,
    roofY: 1.45,
    profile: [
      [-2.03, 0.3], [-2.15, 0.58], [-2.05, 0.86], [-0.92, 0.96], [-0.5, 1.42], [0.52, 1.45],
      [1.1, 1.03], [2.0, 0.97], [2.14, 0.64], [2.12, 0.32], [1.5, 0.27], [-1.45, 0.27],
    ],
    windshield: { base: [-0.92, 0.96], top: [-0.5, 1.42] },
    rearGlass: { base: [1.1, 1.03], top: [0.52, 1.45] },
    sideGlass: [
      [[-0.84, 1.01], [-0.52, 1.36], [0.06, 1.38], [0.06, 1.01]],
      [[0.14, 1.01], [0.14, 1.38], [0.5, 1.38], [1.0, 1.04], [0.62, 1.01]],
    ],
  },
};

/** Extrudes a side silhouette (z, y) along X, centred on the car axis. */
function extrudeProfile(key: string, profile: [number, number][], width: number, bevel: number): THREE.BufferGeometry {
  return cachedGeo(`extrude:${key}`, () => {
    const shape = new THREE.Shape();
    profile.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
    shape.closePath();
    const depth = Math.max(0.05, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
      steps: 1,
      curveSegments: 1,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(-Math.PI / 2); // shape X -> +Z, extrusion Z -> X
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  });
}

/** Sloped glass panel spanning between two (z, y) points, sitting proud of the body. */
function addGlassSlope(
  parent: THREE.Object3D,
  material: THREE.Material,
  base: [number, number],
  top: [number, number],
  width: number,
  offset = 0.057,
): THREE.Mesh {
  const dy = top[1] - base[1];
  const dz = top[0] - base[0];
  const len = Math.hypot(dy, dz);
  let ny = dz / len, nz = -dy / len;
  if (ny < 0) {
    ny = -ny;
    nz = -nz;
  }
  const rx = Math.atan2(nz, ny);
  const mesh = box(
    parent,
    material,
    width,
    0.035,
    len * 0.93,
    0,
    (base[1] + top[1]) / 2 + ny * offset,
    (base[0] + top[0]) / 2 + nz * offset,
    { rx, castShadow: false, receiveShadow: false },
  );
  return mesh;
}

/** Side window polygon in (z, y) conforming to a car flank at x = ±(width/2 + eps). */
function addSideGlass(
  parent: THREE.Object3D,
  material: THREE.Material,
  pts: [number, number][],
  x: number,
  side: 1 | -1,
): THREE.Mesh {
  const shape = new THREE.Shape();
  pts.forEach(([z, y], i) => {
    const sx = side > 0 ? -z : z;
    if (i === 0) shape.moveTo(sx, y);
    else shape.lineTo(sx, y);
  });
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
  mesh.position.x = x;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

function addVehicleWheels(
  parent: THREE.Object3D,
  wheelR: number,
  wheelW: number,
  xOff: number,
  axleZ: number,
  hubMat: THREE.Material,
): void {
  const tireGeo = geoCyl(wheelR, wheelR, wheelW, 14);
  const hubGeo = geoCyl(wheelR * 0.58, wheelR * 0.58, wheelW + 0.014, 12);
  const tires = new THREE.InstancedMesh(tireGeo, materials.rubber, 4);
  const hubs = new THREE.InstancedMesh(hubGeo, hubMat, 4);
  const dummy = new THREE.Object3D();
  let i = 0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      dummy.position.set(sx * xOff, wheelR, sz * axleZ);
      dummy.rotation.set(0, 0, Math.PI / 2);
      dummy.updateMatrix();
      tires.setMatrixAt(i, dummy.matrix);
      hubs.setMatrixAt(i, dummy.matrix);
      i++;
    }
  }
  tires.instanceMatrix.needsUpdate = true;
  hubs.instanceMatrix.needsUpdate = true;
  tires.castShadow = true;
  tires.receiveShadow = true;
  hubs.castShadow = false;
  hubs.receiveShadow = true;
  tires.name = 'wheels-tires';
  hubs.name = 'wheels-hubs';
  tires.computeBoundingSphere();
  hubs.computeBoundingSphere();
  parent.add(tires, hubs);
}

export interface ParkedCarOptions extends PropTransformOptions {
  /** Body paint color (default teal). */
  color?: string;
  /** 90s hatchback (default) or notchback sedan. */
  variant?: 'hatchback' | 'sedan';
  roofRack?: boolean;
  lightsOn?: boolean;
}

/** Stylized 90s hatchback or sedan: extruded profile body, glass, wheels, lights, bumpers. */
export function makeParkedCar(opts: ParkedCarOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const variant: Variant2 = opts.variant === 'sedan' ? 'sedan' : 'hatchback';
  const spec = CAR_SPECS[variant];
  const W = spec.width;
  const halfL = spec.length / 2;
  const paint = matColor(opts.color ?? '#2f8f9a', 0.34, 0.45);
  const carGlass = matColor('#1b333c', 0.1, 0.5, { side: THREE.DoubleSide });
  const trimDark = matColor('#25292c', 0.62, 0.25);
  const chrome = materials.brushedSteel as THREE.Material;
  const lampMat = opts.lightsOn
    ? glowMat('#fff3cf', '#ffe2a0', 1.3, 0.25, 0)
    : matColor('#efe9d8', 0.3, 0.45);
  const amber = matColor('#f2a03d', 0.35, 0.1, { emissive: '#f2a03d', emissiveIntensity: 0.3 });
  const tailMat = glowMat('#d92b3a', '#ff2a2a', opts.lightsOn ? 1.2 : 0.45, 0.3, 0);

  // Body shell.
  part(g, extrudeProfile(`car:${variant}`, spec.profile, W, 0.045), paint, 0, 0, 0, { name: 'car-body' });

  // Lower rocker cladding.
  for (const s of [-1, 1]) {
    box(g, trimDark, 0.022, 0.11, spec.length * 0.72, s * (W / 2 + 0.008), 0.36, 0);
  }
  // Glasshouse.
  addSideGlass(g, carGlass, spec.sideGlass[0], W / 2 + 0.012, 1);
  addSideGlass(g, carGlass, spec.sideGlass[1], W / 2 + 0.012, 1);
  addSideGlass(g, carGlass, spec.sideGlass[0], -(W / 2 + 0.012), -1);
  addSideGlass(g, carGlass, spec.sideGlass[1], -(W / 2 + 0.012), -1);
  addGlassSlope(g, carGlass, spec.windshield.base, spec.windshield.top, W * 0.84);
  addGlassSlope(g, carGlass, spec.rearGlass.base, spec.rearGlass.top, W * 0.8);

  // Wheels.
  const hubMat = variant === 'sedan' ? materials.brushedSteel : matColor('#c9c3b4', 0.35, 0.55);
  addVehicleWheels(g, spec.wheelR, spec.wheelW, W / 2 - 0.075, spec.wheelZ, hubMat);

  // Front end: bumper, grille, headlights, indicators.
  const frontZ = -halfL;
  box(g, trimDark, W + 0.04, 0.16, 0.14, 0, 0.45, frontZ - 0.055);
  box(g, trimDark, 0.52, 0.11, 0.06, 0, 0.75, frontZ - 0.01, { castShadow: false });
  for (const s of [-1, 1]) {
    box(g, chrome, 0.38, 0.15, 0.06, s * 0.56, 0.76, frontZ - 0.01, { castShadow: false });
    box(g, lampMat, 0.34, 0.12, 0.07, s * 0.56, 0.76, frontZ - 0.016, { castShadow: false });
    box(g, amber, 0.13, 0.07, 0.06, s * (W / 2 - 0.14), 0.73, frontZ - 0.015, { castShadow: false });
  }
  box(g, chrome, 0.3, 0.045, 0.02, 0, 0.75, frontZ - 0.045, { castShadow: false });

  // Rear end: bumper, tail lights, plate.
  const rearZ = halfL;
  box(g, trimDark, W + 0.04, 0.16, 0.14, 0, 0.45, rearZ + 0.055);
  for (const s of [-1, 1]) {
    box(g, tailMat, 0.36, 0.14, 0.07, s * 0.56, 0.74, rearZ + 0.012, { castShadow: false });
    box(g, amber, 0.12, 0.07, 0.06, s * 0.34, 0.74, rearZ + 0.012, { castShadow: false });
  }
  box(g, materials.cream, 0.36, 0.12, 0.025, 0, 0.62, rearZ + 0.035, { castShadow: false });
  box(g, trimDark, 0.3, 0.06, 0.02, 0, 0.62, rearZ + 0.05, { castShadow: false });

  // Mirrors + door handles.
  for (const s of [-1, 1]) {
    box(g, paint, 0.14, 0.07, 0.07, s * (W / 2 + 0.09), 1.0, -0.66);
    box(g, trimDark, 0.05, 0.05, 0.04, s * (W / 2 + 0.03), 0.98, -0.66, { castShadow: false });
    box(g, chrome, 0.016, 0.028, 0.13, s * (W / 2 + 0.012), 0.92, -0.12, { castShadow: false });
    if (variant === 'sedan') {
      box(g, chrome, 0.016, 0.028, 0.13, s * (W / 2 + 0.012), 0.92, 0.62, { castShadow: false });
    }
  }

  // Optional roof rack.
  if (opts.roofRack === true) {
    const rackY = spec.roofY + 0.1;
    for (const z of [-0.15, 0.42]) {
      box(g, trimDark, W * 0.8, 0.03, 0.045, 0, rackY, z);
    }
    for (const s of [-1, 1]) {
      box(g, trimDark, 0.035, 0.035, 1.15, s * W * 0.36, rackY - 0.005, 0.14);
    }
  }

  return finishProp(g, 'car', opts, {
    shape: 'cuboid',
    halfExtents: { x: W / 2 + 0.05, y: 0.74, z: halfL + 0.07 },
    centerY: 0.74,
    surface: 'metal',
  });
}

export interface VanOptions extends PropTransformOptions {
  /** Body color (default warm cream). */
  color?: string;
  /** Livery brand text (default 'GRIPTAPE'). */
  brand?: string;
  /** Livery tagline (default 'SKATE SUPPLY / MARISOL BAY'). */
  tagline?: string;
  /** Livery background color (default coral). */
  accent?: string;
  /** Livery text color (default cream). */
  fg?: string;
  lightsOn?: boolean;
}

function drawVanLivery(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  brand: string,
  tagline: string,
  accent: string,
  color: string,
  fg: string,
): void {
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, h);
  // Sun disc on the right with wave cutouts.
  const cx = w * 0.84, cy = h * 0.42, R = h * 0.36;
  ctx.fillStyle = hexA(color, 0.95);
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = accent;
  for (let i = 0; i < 3; i++) {
    const yy = h * (0.48 + i * 0.09);
    ctx.beginPath();
    ctx.moveTo(w * 0.68, yy);
    for (let x = w * 0.68; x <= w * 1.02; x += 8) {
      ctx.lineTo(x, yy + Math.sin((x - w * 0.68) * 0.045 + i * 1.3) * h * 0.035);
    }
    ctx.lineTo(w, h);
    ctx.lineTo(w * 0.68, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // Diagonal slash + inset border.
  ctx.fillStyle = hexA(fg, 0.9);
  ctx.beginPath();
  ctx.moveTo(w * 0.635, 0);
  ctx.lineTo(w * 0.68, 0);
  ctx.lineTo(w * 0.6, h);
  ctx.lineTo(w * 0.555, h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = hexA(fg, 0.85);
  ctx.lineWidth = Math.max(4, h * 0.032);
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  // Brand lockup.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = hexA(fg, 0.85);
  ctx.font = fontStr(h * 0.085, 700, '"Courier New", monospace');
  ctx.fillText('MARISOL BAY - EST. 1998', w * 0.06, h * 0.19);
  fitFont(ctx, brand, w * 0.5, h * 0.5, 900, 'Impact, "Arial Narrow", sans-serif', true);
  shadowedText(ctx, brand, w * 0.06, h * 0.59, fg, hexA('#000000', 0.35), 4, 5);
  fitFont(ctx, tagline, w * 0.46, h * 0.125, 700, '"Courier New", monospace');
  ctx.fillStyle = hexA(fg, 0.95);
  ctx.fillText(tagline, w * 0.065, h * 0.8);
  // Small stars bottom-left accent.
  ctx.fillStyle = accent;
  for (let i = 0; i < 3; i++) {
    drawStar(ctx, w * (0.08 + i * 0.04), h * 0.88, h * 0.028, h * 0.012, 5);
    ctx.fill();
  }
}

/** Boxy 90s delivery van with customizable livery brand text on both flanks. */
export function makeVan(opts: VanOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const W = 2.0, halfL = 2.42;
  const bodyColor = opts.color ?? '#f5ead6';
  const accent = opts.accent ?? '#e5613f';
  const fg = opts.fg ?? '#f5ead6';
  const brand = (opts.brand ?? 'GRIPTAPE').trim() || 'GRIPTAPE';
  const tagline = (opts.tagline ?? 'SKATE SUPPLY / MARISOL BAY').trim();
  const paint = matColor(bodyColor, 0.48, 0.25);
  const trimDark = matColor('#24292c', 0.6, 0.3);
  const accentMat = matColor(accent, 0.5, 0.15);
  const vanGlass = matColor('#1b333c', 0.1, 0.5, { side: THREE.DoubleSide });
  const chrome = materials.brushedSteel as THREE.Material;
  const lampMat = opts.lightsOn
    ? glowMat('#fff3cf', '#ffe2a0', 1.3, 0.25, 0)
    : matColor('#efe9d8', 0.3, 0.45);
  const amber = matColor('#f2a03d', 0.35, 0.1, { emissive: '#f2a03d', emissiveIntensity: 0.3 });
  const tailMat = glowMat('#d92b3a', '#ff2a2a', opts.lightsOn ? 1.2 : 0.45, 0.3, 0);

  const profile: [number, number][] = [
    [-2.36, 0.4], [-2.44, 0.68], [-2.4, 1.0], [-1.92, 1.14], [-1.48, 2.1], [-1.32, 2.24],
    [2.28, 2.3], [2.4, 2.12], [2.42, 0.42], [1.9, 0.36], [-1.9, 0.36],
  ];
  part(g, extrudeProfile('van:body', profile, W, 0.05), paint, 0, 0, 0, { name: 'van-body' });

  // Lower accent belt line along both flanks.
  for (const s of [-1, 1]) {
    box(g, accentMat, 0.02, 0.14, 4.45, s * (W / 2 + 0.012), 0.62, 0.05, { castShadow: false });
    // Door seam lines + handles.
    box(g, trimDark, 0.016, 1.78, 0.035, s * (W / 2 + 0.008), 1.28, -0.5, { castShadow: false });
    box(g, trimDark, 0.016, 1.78, 0.035, s * (W / 2 + 0.008), 1.28, 1.3, { castShadow: false });
    box(g, trimDark, 0.04, 0.05, 0.16, s * (W / 2 + 0.03), 1.22, -0.62);
    box(g, trimDark, 0.04, 0.05, 0.16, s * (W / 2 + 0.03), 1.22, 1.18);
  }

  // Windshield + cab side windows + rear door windows.
  addGlassSlope(g, vanGlass, [-1.92, 1.14], [-1.48, 2.1], W * 0.88, 0.064);
  const cabGlass: [number, number][] = [[-1.78, 1.24], [-1.44, 2.02], [-0.72, 2.06], [-0.72, 1.24]];
  addSideGlass(g, vanGlass, cabGlass, W / 2 + 0.012, 1);
  addSideGlass(g, vanGlass, cabGlass, -(W / 2 + 0.012), -1);
  box(g, vanGlass, 0.46, 0.44, 0.04, -0.42, 1.86, 2.43, { castShadow: false });
  box(g, vanGlass, 0.46, 0.44, 0.04, 0.42, 1.86, 2.43, { castShadow: false });
  box(g, trimDark, 0.035, 1.8, 0.04, 0, 1.3, 2.435, { castShadow: false });

  // Livery banner planes on both sides.
  const lw = 2.86, lh = 1.24;
  const liveryKey = `vanlivery:${brand}|${tagline}|${accent}|${bodyColor}|${fg}`;
  const liveryMat = texMaterial(
    liveryKey,
    1024,
    Math.round((1024 * lh) / lw),
    (ctx, w, h) => drawVanLivery(ctx, w, h, brand, tagline, accent, bodyColor, fg),
    accent,
    { emissiveIntensity: 0.06, roughness: 0.6 },
  );
  plane(g, liveryMat, lw, lh, W / 2 + 0.022, 1.4, 0.52, { ry: Math.PI / 2 });
  plane(g, liveryMat, lw, lh, -(W / 2 + 0.022), 1.4, 0.52, { ry: -Math.PI / 2 });

  // Wheels.
  addVehicleWheels(g, 0.36, 0.25, W / 2 - 0.08, 1.56, materials.brushedSteel as THREE.Material);

  // Front end.
  box(g, trimDark, W + 0.04, 0.2, 0.15, 0, 0.5, -halfL - 0.02);
  box(g, trimDark, 0.62, 0.14, 0.06, 0, 0.95, -halfL - 0.005, { castShadow: false });
  for (const s of [-1, 1]) {
    box(g, chrome, 0.36, 0.2, 0.06, s * 0.72, 0.96, -halfL - 0.005, { castShadow: false });
    box(g, lampMat, 0.32, 0.16, 0.07, s * 0.72, 0.96, -halfL - 0.012, { castShadow: false });
    box(g, amber, 0.12, 0.08, 0.06, s * 0.93, 0.72, -halfL - 0.01, { castShadow: false });
  }
  // Rear end: bumper, tail lights, plate.
  box(g, trimDark, W + 0.04, 0.18, 0.14, 0, 0.5, halfL + 0.01);
  for (const s of [-1, 1]) {
    box(g, tailMat, 0.16, 0.34, 0.06, s * 0.86, 1.0, halfL + 0.02, { castShadow: false });
  }
  box(g, materials.cream, 0.4, 0.13, 0.025, 0, 0.78, halfL + 0.035, { castShadow: false });
  // Mirrors + roof vent.
  for (const s of [-1, 1]) {
    box(g, trimDark, 0.06, 0.05, 0.06, s * (W / 2 + 0.05), 1.76, -1.62);
    box(g, trimDark, 0.16, 0.2, 0.07, s * (W / 2 + 0.13), 1.74, -1.62);
  }
  box(g, matColor('#d8cdb8', 0.6, 0.2), 0.62, 0.1, 0.62, 0.2, 2.37, 0.6);

  return finishProp(g, 'van', opts, {
    shape: 'cuboid',
    halfExtents: { x: W / 2 + 0.05, y: 1.19, z: halfL + 0.06 },
    centerY: 1.19,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 16. Utility box
// ---------------------------------------------------------------------------
export interface UtilityBoxOptions extends PropTransformOptions {
  color?: string;
  accent?: string;
  /** Danger label text (default 'MARISOL BAY POWER'). */
  label?: string;
}

function drawUtilityLabel(ctx: CanvasRenderingContext2D, w: number, h: number, label: string): void {
  const accent = '#f2b33d';
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#1a1615';
  ctx.lineWidth = Math.max(5, h * 0.04);
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  // Warning triangle.
  ctx.fillStyle = '#1a1615';
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h * 0.72);
  ctx.lineTo(w * 0.24, h * 0.26);
  ctx.lineTo(w * 0.34, h * 0.72);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.font = fontStr(h * 0.28, 900, 'Arial, sans-serif');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', w * 0.24, h * 0.56);
  // Text.
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1a1615';
  fitFont(ctx, label, w * 0.56, h * 0.28, 900, 'Impact, "Arial Narrow", sans-serif');
  ctx.fillText(label, w * 0.38, h * 0.4);
  fitFont(ctx, 'DANGER - HIGH VOLTAGE', w * 0.56, h * 0.14, 700, '"Courier New", monospace');
  ctx.fillText('DANGER - HIGH VOLTAGE', w * 0.38, h * 0.68);
}

/** Street electrical utility cabinet with vents, conduits, handles and warning label. */
export function makeUtilityBox(opts: UtilityBoxOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = matColor(opts.color ?? '#6f7f72', 0.55, 0.4);
  const capMat = matColor('#58665b', 0.5, 0.45);
  const dark = matColor('#252b2d', 0.6, 0.4);
  const accent = opts.accent ?? '#f2b33d';
  const label = (opts.label ?? 'MARISOL BAY POWER').trim() || 'MARISOL BAY POWER';
  const W = 0.95, D = 0.52;
  const baseH = 0.14;
  const bodyH = 1.32;
  const bodyY = baseH + bodyH / 2;
  box(g, materials.concreteLight, W + 0.17, baseH, D + 0.16, 0, baseH / 2, 0);
  box(g, bodyMat, W, bodyH, D, 0, bodyY, 0);
  box(g, capMat, W + 0.08, 0.07, D + 0.08, 0, baseH + bodyH + 0.035, 0);
  const fz = D / 2;
  // Door split + handles.
  box(g, dark, 0.016, bodyH - 0.14, 0.012, 0, bodyY, fz + 0.004, { castShadow: false });
  for (const s of [-1, 1]) {
    box(g, materials.brushedSteel, 0.028, 0.16, 0.04, s * 0.07, 0.86, fz + 0.02);
  }
  // Vent louvres.
  for (let i = 0; i < 5; i++) {
    box(g, dark, 0.34, 0.02, 0.014, -0.24, 1.2 + i * 0.036, fz + 0.01, { castShadow: false });
  }
  // Warning label plane.
  const lw = 0.4, lh = 0.23;
  const key = `utility:${label}:${accent}`;
  const labelMat = texMaterial(
    key,
    512,
    Math.round((512 * lh) / lw),
    (ctx, w, h) => drawUtilityLabel(ctx, w, h, label),
    accent,
    { emissiveIntensity: 0.05, roughness: 0.65 },
  );
  plane(g, labelMat, lw, lh, 0.23, 1.2, fz + 0.008);
  // Corner bolts.
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
    sph(g, materials.brushedSteel, 0.018, sx * (W / 2 - 0.045), bodyY + sy * (bodyH / 2 - 0.05), fz + 0.012, {
      castShadow: false,
      ws: 6,
      hs: 4,
    });
  }
  // Conduits on the right flank.
  for (const z of [-0.11, 0.09]) {
    cyl(g, materials.steelDark, 0.028, 0.028, 1.95, W / 2 + 0.055, 0.975, z, { seg: 8 });
    box(g, materials.steelDark, 0.06, 0.08, 0.08, W / 2 + 0.03, 1.05, z, { castShadow: false });
  }
  // Meter dome on the left flank.
  box(g, matColor('#4e5b56', 0.5, 0.45), 0.09, 0.26, 0.22, -(W / 2 + 0.04), 1.0, 0);
  return finishProp(g, 'utility', opts, {
    shape: 'cuboid',
    halfExtents: { x: W / 2 + 0.12, y: 0.8, z: D / 2 + 0.06 },
    centerY: 0.8,
    surface: 'metal',
  });
}

// ---------------------------------------------------------------------------
// 17. Cafe table + chairs + umbrella
// ---------------------------------------------------------------------------
export interface CafeSetOptions extends PropTransformOptions {
  /** Table top / accent color (default coral). */
  color?: string;
  umbrellaColor?: string;
  umbrellaColor2?: string;
  /** Add a striped umbrella (default true). */
  umbrella?: boolean;
  /** Number of chairs, 0-4 (default 2). */
  chairs?: number;
}

/** Bistro table with pedestal, chairs and an optional striped umbrella. */
export function makeCafeSet(opts: CafeSetOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const c1 = opts.umbrellaColor ?? '#f5ead6';
  const c2 = opts.umbrellaColor2 ?? '#e5613f';
  const topMat = matColor(opts.color ?? '#e5613f', 0.45, 0.15);
  const metal = matColor('#2b3236', 0.42, 0.72);
  const seatMat = matColor(opts.color ?? '#e5613f', 0.55, 0.1);
  const chairCount = Math.max(0, Math.min(4, Math.floor(opts.chairs ?? 2)));

  // Table.
  cyl(g, topMat, 0.43, 0.43, 0.04, 0, 0.75, 0, { seg: 16 });
  torus(g, metal, 0.43, 0.018, 0, 0.732, 0, { rx: Math.PI / 2, radial: 6, tubular: 22 });
  cyl(g, metal, 0.035, 0.048, 0.72, 0, 0.36, 0, { seg: 8 });
  cyl(g, metal, 0.24, 0.27, 0.035, 0, 0.018, 0, { seg: 12 });

  // Chairs.
  for (let i = 0; i < chairCount; i++) {
    const a = 0.4 + (i / chairCount) * Math.PI * 2;
    const chair = new THREE.Group();
    chair.position.set(Math.sin(a) * 0.86, 0, Math.cos(a) * 0.86);
    chair.rotation.y = a + Math.PI;
    g.add(chair);
    box(chair, seatMat, 0.4, 0.035, 0.4, 0, 0.455, 0);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        cyl(chair, metal, 0.016, 0.016, 0.45, sx * 0.16, 0.225, sz * 0.16, { seg: 6 });
      }
      cyl(chair, metal, 0.018, 0.018, 0.48, sx * 0.16, 0.69, -0.185, { seg: 6 });
    }
    box(chair, seatMat, 0.4, 0.1, 0.035, 0, 0.87, -0.19);
    box(chair, seatMat, 0.36, 0.055, 0.03, 0, 0.73, -0.187);
    box(chair, metal, 0.36, 0.026, 0.026, 0, 0.22, 0);
  }

  // Umbrella.
  if (opts.umbrella !== false) {
    cyl(g, metal, 0.022, 0.028, 1.56, 0, 0.75 + 0.78, 0, { seg: 8 });
    const key = `umbrella:${c1}:${c2}`;
    const canopyMat = texMaterial(
      key,
      512,
      64,
      (ctx, w, h) => {
        const panels = 8;
        for (let i = 0; i < panels; i++) {
          ctx.fillStyle = i % 2 === 0 ? c1 : c2;
          ctx.fillRect((i / panels) * w, 0, w / panels + 1, h);
        }
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, 'rgba(255,242,214,0.22)');
        grad.addColorStop(0.55, 'rgba(0,0,0,0)');
        grad.addColorStop(1, 'rgba(0,0,0,0.25)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      },
      c1,
      { side: THREE.DoubleSide, roughness: 0.8, emissiveIntensity: 0.04 },
    );
    part(g, geoCone(1.35, 0.42, 8, true), canopyMat, 0, 2.22, 0, {});
    sph(g, metal, 0.04, 0, 2.46, 0, { castShadow: false });
  }

  return finishProp(g, 'cafe', opts, {
    shape: 'cylinder',
    radius: 0.46,
    halfHeight: 0.39,
    centerY: 0.39,
    surface: 'wood',
  });
}

// ---------------------------------------------------------------------------
// 18. Storefront awning
// ---------------------------------------------------------------------------
export interface StorefrontAwningOptions extends PropTransformOptions {
  width?: number;
  /** Projection out from the wall in metres (default 1.3). */
  depth?: number;
  /** Attachment height on the wall (default 2.65). */
  mountHeight?: number;
  /** Vertical drop from wall to front edge (default 0.5). */
  drop?: number;
  /** Hanging valance height (default 0.3). */
  valance?: number;
  colorA?: string;
  colorB?: string;
  stripes?: number;
}

/** Striped canvas storefront awning projecting toward +Z from its wall edge at z = 0. */
export function makeStorefrontAwning(opts: StorefrontAwningOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const width = Math.max(0.6, opts.width ?? 3.2);
  const depth = Math.max(0.3, opts.depth ?? 1.3);
  const mountH = opts.mountHeight ?? 2.65;
  const drop = opts.drop ?? 0.5;
  const valance = Math.max(0, opts.valance ?? 0.3);
  const cA = opts.colorA ?? '#e5613f';
  const cB = opts.colorB ?? '#f5ead6';
  const stripes = Math.max(2, Math.floor(opts.stripes ?? 10));
  const frontY = mountH - drop;
  const slopeLen = Math.hypot(depth, drop);
  const tilt = Math.atan2(drop, depth);
  const frame = matColor('#2b3236', 0.45, 0.7);

  // Striped fabric (u runs across width -> vertical stripes).
  const key = `awning:${cA}:${cB}:${stripes}`;
  const fabricMat = texMaterial(
    key,
    640,
    64,
    (ctx, w, h) => {
      for (let i = 0; i < stripes; i++) {
        ctx.fillStyle = i % 2 === 0 ? cA : cB;
        ctx.fillRect((i / stripes) * w, 0, w / stripes + 1, h);
      }
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(255,244,220,0.2)');
      grad.addColorStop(0.6, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Stitched hem lines.
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(0, h * 0.12, w, 2);
      ctx.fillRect(0, h * 0.86, w, 2);
    },
    cA,
    { side: THREE.DoubleSide, roughness: 0.86, emissiveIntensity: 0.03 },
  );

  // Sloped top panel + hanging valance.
  box(g, fabricMat, width, 0.04, slopeLen, 0, (mountH + frontY) / 2, depth / 2, { rx: tilt });
  if (valance > 0) {
    box(g, fabricMat, width, valance, 0.035, 0, frontY - valance / 2, depth + 0.01);
    box(g, frame, width + 0.03, 0.032, 0.05, 0, frontY - valance, depth + 0.01);
  }
  // Side gable triangles.
  const tri = (dx: number, dy: number) => {
    const s = new THREE.Shape();
    s.moveTo(0, mountH - 0.02);
    s.lineTo(dx, frontY - 0.02);
    s.lineTo(0, frontY - 0.08);
    s.closePath();
    return new THREE.ShapeGeometry(s);
  };
  const triMat = matColor(cA, 0.86, 0.02, { side: THREE.DoubleSide });
  for (const side of [-1, 1] as const) {
    const geo = side > 0 ? tri(-depth, 0) : tri(depth, 0);
    const mesh = new THREE.Mesh(geo, triMat);
    mesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    mesh.position.x = side * (width / 2 - 0.012);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  // Wall bar + two support arms.
  box(g, frame, width, 0.085, 0.05, 0, mountH + 0.02, 0.025);
  for (const s of [-1, 1]) {
    tubeBetween(
      g,
      [s * (width / 2 - 0.08), mountH - 0.42, 0.03],
      [s * (width / 2 - 0.08), frontY - 0.03, depth - 0.04],
      0.022,
      frame,
    );
  }
  return finishProp(g, 'awning', opts, null);
}

// ---------------------------------------------------------------------------
// 19. String lights
// ---------------------------------------------------------------------------
export interface StringLightsOptions extends PropTransformOptions {
  /** Distance between the two attachment points (default 6). */
  span?: number;
  /** Sag at the middle of the catenary (default 0.65). */
  sag?: number;
  /** Number of bulbs (default 11). */
  bulbCount?: number;
  /** Attachment height / pole height (default 3.2). */
  height?: number;
  /** Add mounting poles at both ends (default false). */
  poles?: boolean;
  /** Emissive bulbs (default true). */
  lit?: boolean;
}

/** Catenary string of warm bulbs spanning along local X, optionally on two poles. */
export function makeStringLights(opts: StringLightsOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const span = Math.max(1, opts.span ?? 6);
  const sag = Math.max(0.05, opts.sag ?? 0.65);
  const topY = opts.height ?? 3.2;
  const count = Math.max(2, Math.floor(opts.bulbCount ?? 11));
  const lit = opts.lit !== false;
  const poleMat = matColor('#2b3236', 0.45, 0.7);
  const wireMat = matColor('#202427', 0.7, 0.3);
  const yAt = (t: number) => topY - sag * (1 - Math.pow(2 * t - 1, 2));

  // Cable.
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push(new THREE.Vector3(-span / 2 + span * t, yAt(t), 0));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const cable = new THREE.Mesh(geoTube(`lights-cable:${r3(span)}:${r3(sag)}:${r3(topY)}`, curve, 20, 0.014, 5), wireMat);
  cable.castShadow = false;
  cable.receiveShadow = false;
  cable.name = 'lights-cable';
  g.add(cable);

  // Bulbs (instance-colored) + dark sockets.
  const bulbMat = lit
    ? matKey('lights-bulb-lit', { color: '#ffffff', emissive: new THREE.Color('#ffb45e'), emissiveIntensity: 1.5, roughness: 0.3, metalness: 0 })
    : matColor('#f5ead6', 0.5, 0.02);
  const bulbGeo = cachedGeo('lights-bulb', () => new THREE.SphereGeometry(0.062, 8, 6));
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, count);
  const socketGeo = cachedGeo('lights-socket', () => new THREE.CylinderGeometry(0.022, 0.028, 0.055, 6));
  const sockets = new THREE.InstancedMesh(socketGeo, wireMat, count);
  const dummy = new THREE.Object3D();
  const palette = ['#ffd27a', '#ff8a6a', '#8fe6df', '#fff0c8', '#ffb45e'];
  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const x = -span / 2 + span * t;
    const y = yAt(t);
    dummy.position.set(x, y - 0.105, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    bulbs.setMatrixAt(i, dummy.matrix);
    if (lit) {
      col.set(palette[i % palette.length]);
      bulbs.setColorAt(i, col);
    }
    dummy.position.set(x, y - 0.045, 0);
    dummy.updateMatrix();
    sockets.setMatrixAt(i, dummy.matrix);
  }
  bulbs.instanceMatrix.needsUpdate = true;
  sockets.instanceMatrix.needsUpdate = true;
  if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
  bulbs.castShadow = false;
  bulbs.receiveShadow = false;
  sockets.castShadow = false;
  sockets.receiveShadow = false;
  bulbs.name = 'lights-bulbs';
  sockets.name = 'lights-sockets';
  bulbs.computeBoundingSphere();
  sockets.computeBoundingSphere();
  g.add(sockets, bulbs);

  const poleOffsets: number[] = [];
  if (opts.poles === true) {
    for (const s of [-1, 1]) {
      const px = (s * span) / 2;
      poleOffsets.push(px);
      cyl(g, poleMat, 0.042, 0.06, topY + 0.12, px, (topY + 0.12) / 2, 0, { seg: 8 });
      cyl(g, poleMat, 0.1, 0.13, 0.06, px, 0.03, 0, { seg: 10 });
      sph(g, poleMat, 0.06, px, topY + 0.17, 0, { castShadow: false, ws: 8, hs: 6 });
    }
  }
  const out = finishProp(g, 'lights', opts, null);
  out.userData.poleOffsets = poleOffsets;
  out.userData.poleHeight = topY + 0.12;
  return out;
}

// ---------------------------------------------------------------------------
// 20. Flag banner
// ---------------------------------------------------------------------------
export interface FlagBannerOptions extends PropTransformOptions {
  /** Brand name printed on the banner (default 'GRIPTAPE'). */
  brand?: string;
  /** Secondary line (default 'MARISOL BAY'). */
  tagline?: string;
  /** Banner background color (default teal). */
  color?: string;
  /** Accent color (default marigold). */
  accent?: string;
  /** Text color (default cream). */
  fg?: string;
  /** Banner width (default 0.85). */
  width?: number;
  /** Banner height (default 1.9). */
  height?: number;
  /** Pole height (default 3.8). */
  poleHeight?: number;
  /** Number of flag poles in a row (default 1). */
  count?: number;
  /** Draw poles and top arms (default true). */
  pole?: boolean;
}

function flagGeometry(width: number, height: number): THREE.BufferGeometry {
  return cachedGeo(`flag:${r3(width)}:${r3(height)}`, () => {
    const geo = new THREE.PlaneGeometry(width, height, 4, 12);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const fromTop = (height / 2 - y) / height;
      const u = (x + width / 2) / width;
      const wave = Math.sin(fromTop * Math.PI * 2.6 + u * 1.2) * 0.085 * fromTop;
      pos.setZ(i, wave);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  });
}

function drawFlagBanner(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  brand: string,
  tagline: string,
  color: string,
  accent: string,
  fg: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w * 0.06, h);
  ctx.fillRect(w * 0.94, 0, w * 0.06, h);
  ctx.fillRect(0, 0, w, h * 0.04);
  // Top star.
  ctx.fillStyle = accent;
  drawStar(ctx, w * 0.5, h * 0.115, w * 0.11, w * 0.048, 5);
  ctx.fill();
  // Brand words stacked.
  const words = brand.trim().split(/\s+/).filter(Boolean);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = words.length > 0 ? words : ['GRIPTAPE'];
  const areaTop = h * 0.21;
  const areaH = h * 0.46;
  const lineH = Math.min(areaH / lines.length, w * 0.3);
  lines.forEach((word, i) => {
    const cy = areaTop + (i + 0.5) * (areaH / lines.length);
    fitFont(ctx, word, w * 0.76, lineH * 0.86, 900, 'Impact, "Arial Narrow", sans-serif');
    shadowedText(ctx, word, w * 0.5, cy, fg, hexA('#000000', 0.32), 3, 4);
  });
  ctx.fillStyle = accent;
  ctx.fillRect(w * 0.22, h * 0.7, w * 0.56, h * 0.011);
  ctx.fillStyle = hexA(fg, 0.95);
  fitFont(ctx, tagline, w * 0.76, h * 0.044, 700, '"Courier New", monospace');
  ctx.fillText(tagline, w * 0.5, h * 0.76);
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = i % 2 === 0 ? accent : hexA(fg, 0.85);
    const yy = h * (0.82 + i * 0.04);
    ctx.beginPath();
    ctx.moveTo(w * 0.26, yy);
    ctx.lineTo(w * 0.5, yy + h * 0.035);
    ctx.lineTo(w * 0.74, yy);
    ctx.lineTo(w * 0.74, yy + h * 0.017);
    ctx.lineTo(w * 0.5, yy + h * 0.052);
    ctx.lineTo(w * 0.26, yy + h * 0.017);
    ctx.closePath();
    ctx.fill();
  }
  drawSkateboardIcon(ctx, w * 0.5, h * 0.94, w * 0.32, accent, '#1a1615');
}

/** Waving vertical brand banner(s) on poles (or numeric brand tag) with original lettering. */
export function makeFlagBanner(opts: FlagBannerOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const brand = (opts.brand ?? 'GRIPTAPE').trim() || 'GRIPTAPE';
  const tagline = (opts.tagline ?? 'MARISOL BAY').trim();
  const color = opts.color ?? '#1f8a8c';
  const accent = opts.accent ?? '#f2b33d';
  const fg = opts.fg ?? '#f5ead6';
  const width = Math.max(0.3, opts.width ?? 0.85);
  const height = Math.max(0.6, opts.height ?? 1.9);
  const poleH = Math.max(1.4, opts.poleHeight ?? 3.8);
  const count = Math.max(1, Math.min(8, Math.floor(opts.count ?? 1)));
  const withPole = opts.pole !== false;
  const spacing = width + 0.22;
  const poleMat = matColor('#2b3236', 0.45, 0.7);
  const brass = matColor('#c9a25a', 0.35, 0.65);
  const key = `flag:${brand}|${tagline}|${color}|${accent}|${fg}`;
  const bannerW = Math.min(256, Math.max(128, Math.round(width * 220)));
  const bannerH = Math.min(768, Math.max(128, Math.round((bannerW * height) / width)));
  const bannerMat = texMaterial(
    key,
    bannerW,
    bannerH,
    (ctx, w, h) => drawFlagBanner(ctx, w, h, brand, tagline, color, accent, fg),
    color,
    { side: THREE.DoubleSide, roughness: 0.8, emissiveIntensity: 0.05 },
  );
  const geo = flagGeometry(width, height);
  const poleOffsets: number[] = [];
  for (let i = 0; i < count; i++) {
    const px = (i - (count - 1) / 2) * spacing;
    if (withPole) {
      poleOffsets.push(px);
      cyl(g, poleMat, 0.034, 0.05, poleH, px, poleH / 2, 0, { seg: 8 });
      cyl(g, poleMat, 0.11, 0.14, 0.06, px, 0.03, 0, { seg: 10 });
      sph(g, brass, 0.055, px, poleH + 0.045, 0, { castShadow: false });
      const armLen = width + 0.14;
      cyl(g, poleMat, 0.022, 0.022, armLen, px + armLen / 2, poleH - 0.1, 0, { seg: 6, rz: Math.PI / 2 });
      const flag = new THREE.Mesh(geo, bannerMat);
      flag.position.set(px + armLen / 2, poleH - 0.16 - height / 2, 0);
      flag.castShadow = true;
      flag.receiveShadow = true;
      flag.name = `flag-${i}`;
      g.add(flag);
    } else {
      const flag = new THREE.Mesh(geo, bannerMat);
      flag.position.set(px, height / 2, 0);
      flag.castShadow = true;
      flag.receiveShadow = true;
      flag.name = `flag-${i}`;
      g.add(flag);
    }
  }
  const out = finishProp(g, 'flag', opts, null);
  out.userData.poleOffsets = poleOffsets;
  out.userData.poleHeight = poleH;
  return out;
}

// ---------------------------------------------------------------------------
// 21. Poster wall / graffiti / mural decal panel
// ---------------------------------------------------------------------------
export interface PosterWallOptions extends PropTransformOptions {
  style?: 'posters' | 'graffiti' | 'mural';
  /** Variation seed (default 1). */
  seed?: number;
  /** Panel width (default 3.2). */
  width?: number;
  /** Panel height (default 2.4). */
  height?: number;
  /** Visible from behind too (default false; decals sit on walls). */
  doubleSided?: boolean;
}

function drawPosterArt(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed * 977 + 13);
  ctx.fillStyle = '#cbbda4';
  ctx.fillRect(0, 0, w, h);
  // Faded paint patches + plaster texture.
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = hexA(i % 2 ? '#b7a88f' : '#d9cdb7', 0.55);
    ctx.fillRect(rng() * w, rng() * h, w * (0.2 + rng() * 0.35), h * (0.15 + rng() * 0.3));
  }
  ctx.strokeStyle = 'rgba(80,62,45,0.16)';
  ctx.lineWidth = 2;
  for (let y = h * 0.18; y < h; y += h * 0.22) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + (rng() - 0.5) * 6);
    ctx.stroke();
  }
  const brands: [string, string][] = [
    ['SIDEWALK RADIO', '101.3 FM'],
    ['LOW TIDE WHEELS', 'SALT / SPEED / STYLE'],
    ['WAX POETIC', 'GRIP WAX FOR THE PEOPLE'],
    ['CURB APPEAL', 'SKATES / REPAIRS'],
    ['POE & CO.', 'COFFEE / OPEN LATE'],
    ['77 TRANSMISSIONS', 'TAPES & REPAIRS'],
    ['MARIGOLD HARDWARE', 'EVERYTHING FOR THE BLOCK'],
    ['GRIPTAPE', 'MARISOL BAY'],
    ['KOOK PROOF', 'SUNSCREEN SPF 50'],
    ['CORAL BAY KITES', 'CATCH THE EVENING'],
  ];
  const palettes = [
    ['#f5ead6', '#c94833', '#1a1615'],
    ['#f2b33d', '#1a1615', '#e5613f'],
    ['#1f8a8c', '#f5ead6', '#f2b33d'],
    ['#e3437a', '#f5ead6', '#1a1615'],
    ['#f5ead6', '#1f3d4a', '#e3437a'],
    ['#b9d44a', '#1a1615', '#1f8a8c'],
  ];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const pw = w * (0.17 + rng() * 0.13);
    const ph = pw * (1.25 + rng() * 0.35);
    const px = w * 0.04 + rng() * Math.max(1, w * 0.92 - pw);
    const py = h * 0.05 + rng() * Math.max(1, h * 0.9 - ph);
    const rot = (rng() - 0.5) * 0.22;
    const pal = palettes[Math.floor(rng() * palettes.length)];
    const [brand, sub] = brands[Math.floor(rng() * brands.length)];
    ctx.save();
    ctx.translate(px + pw / 2, py + ph / 2);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(-pw / 2 + 5, -ph / 2 + 6, pw, ph);
    ctx.fillStyle = pal[0];
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.strokeStyle = pal[2];
    ctx.lineWidth = Math.max(2, pw * 0.02);
    ctx.strokeRect(-pw / 2 + pw * 0.045, -ph / 2 + ph * 0.035, pw * 0.91, ph * 0.93);
    // Top banner.
    ctx.fillStyle = pal[1];
    ctx.fillRect(-pw / 2 + pw * 0.045, -ph / 2 + ph * 0.035, pw * 0.91, ph * 0.16);
    ctx.fillStyle = pal[0];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitFont(ctx, sub, pw * 0.8, ph * 0.075, 700, '"Courier New", monospace');
    ctx.fillText(sub, 0, -ph / 2 + ph * 0.115);
    // Big title (stacked if two words).
    const words = brand.split(' ');
    ctx.fillStyle = pal[2];
    const top = -ph * 0.26;
    const blockH = ph * 0.42;
    words.slice(0, 3).forEach((word, k) => {
      const n = Math.min(3, words.length);
      const cy = top + ((k + 0.5) / n) * blockH;
      fitFont(ctx, word, pw * 0.8, (blockH / n) * 0.86, 900, 'Impact, "Arial Narrow", sans-serif');
      ctx.fillStyle = pal[2];
      ctx.fillText(word, 0, cy);
    });
    // Icon: sunburst + skateboard or star.
    ctx.fillStyle = pal[1];
    ctx.beginPath();
    ctx.arc(0, ph * 0.22, pw * 0.19, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal[0];
    ctx.beginPath();
    ctx.arc(0, ph * 0.22, pw * 0.1, 0, Math.PI * 2);
    ctx.fill();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.strokeStyle = pal[1];
      ctx.lineWidth = Math.max(2, pw * 0.025);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * pw * 0.23, ph * 0.22 + Math.sin(a) * pw * 0.23);
      ctx.lineTo(Math.cos(a) * pw * 0.28, ph * 0.22 + Math.sin(a) * pw * 0.28);
      ctx.stroke();
    }
    // Footer strip.
    ctx.fillStyle = pal[1];
    ctx.fillRect(-pw / 2 + pw * 0.045, ph / 2 - ph * 0.115, pw * 0.91, ph * 0.08);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.font = fontStr(ph * 0.055, 700, '"Courier New", monospace');
    ctx.fillText('MARISOL BAY - 98', 0, ph / 2 - ph * 0.074);
    // Halftone corner dots.
    ctx.save();
    ctx.beginPath();
    ctx.rect(-pw / 2, ph * 0.02, pw * 0.34, ph * 0.2);
    ctx.clip();
    halftone(ctx, -pw / 2, ph * 0.0, pw * 0.36, ph * 0.24, Math.max(5, pw * 0.045), pal[2], 0.45);
    ctx.restore();
    // Tape strips.
    ctx.fillStyle = 'rgba(240,228,198,0.72)';
    for (const [tx, ty, ta] of [[-pw * 0.42, -ph * 0.47, -0.5], [pw * 0.42, ph * 0.46, -0.35], [pw * 0.42, -ph * 0.46, 0.45]] as const) {
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(ta);
      ctx.fillRect(-pw * 0.09, -ph * 0.026, pw * 0.18, ph * 0.052);
      ctx.restore();
    }
    ctx.restore();
  }
  // Loose stickers.
  for (let i = 0; i < 3; i++) {
    const sx = w * (0.08 + rng() * 0.8);
    const sy = h * (0.1 + rng() * 0.8);
    const sr = w * (0.035 + rng() * 0.02);
    ctx.fillStyle = i % 2 === 0 ? '#f2b33d' : '#1f8a8c';
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1a1615';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#1a1615';
    ctx.font = fontStr(sr * 0.7, 900, 'Impact, sans-serif');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(i === 0 ? 'GRIP' : i === 1 ? 'SK8' : 'STAY', sx, sy + 1);
  }
}

function drawGraffitiArt(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed * 389 + 7);
  // Painted wall base.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#243b46');
  bg.addColorStop(1, '#1a2a33');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // Faint brick courses.
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 2;
  const bh = h / 12;
  for (let r = 0; r < 12; r++) {
    const y = r * bh;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    const off = r % 2 ? w / 12 : 0;
    for (let c = 0; c <= 6; c++) {
      const x = off + c * (w / 6);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + bh);
      ctx.stroke();
    }
  }
  // Background spray halo.
  const halo = ctx.createRadialGradient(w * 0.5, h * 0.46, 10, w * 0.5, h * 0.46, w * 0.5);
  halo.addColorStop(0, 'rgba(227,67,122,0.4)');
  halo.addColorStop(1, 'rgba(227,67,122,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  // Hearts + stars scattered.
  for (let i = 0; i < 7; i++) {
    const sx = w * (0.08 + rng() * 0.84);
    const sy = h * (0.1 + rng() * 0.8);
    ctx.fillStyle = ['#f2b33d', '#8fd0c8', '#f5ead6', '#b9d44a'][i % 4];
    ctx.globalAlpha = 0.8;
    if (i % 2 === 0) {
      drawStar(ctx, sx, sy, w * 0.025, w * 0.011, 5);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(sx, sy, w * 0.012, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // Big bubble word.
  const words = ['MARISOL', 'GRIPTAPE', 'LOW TIDE', 'STAY GOLD', 'SIDEWALK'];
  const word = words[seed % words.length];
  const fill = ['#f2b33d', '#e3437a', '#8fd0c8', '#b9d44a', '#ffd166'][seed % 5];
  const mid = ['#e5613f', '#7a3ea8', '#1f8a8c', '#1a1615', '#e3437a'][seed % 5];
  ctx.save();
  ctx.translate(w * 0.5, h * 0.47);
  ctx.rotate(-0.06);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, word, w * 0.84, h * 0.32, 900, 'Impact, "Arial Black", "Arial Narrow", sans-serif', true);
  ctx.lineJoin = 'round';
  // drop shadow
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillText(word, 10, 12);
  // dark outline
  ctx.strokeStyle = '#101418';
  ctx.lineWidth = Math.max(20, h * 0.075);
  ctx.strokeText(word, 0, 0);
  // color mid stroke
  ctx.strokeStyle = mid;
  ctx.lineWidth = Math.max(11, h * 0.042);
  ctx.strokeText(word, 0, 0);
  // fill
  ctx.fillStyle = fill;
  ctx.fillText(word, 0, 0);
  // highlight band
  ctx.save();
  ctx.beginPath();
  ctx.rect(-w, -h * 0.14, w * 2, h * 0.045);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText(word, -4, -5);
  ctx.restore();
  ctx.restore();
  // Paint drips.
  for (let i = 0; i < 9; i++) {
    const dx = w * (0.16 + rng() * 0.68);
    const dy = h * (0.55 + rng() * 0.08);
    const dl = h * (0.06 + rng() * 0.14);
    ctx.fillStyle = hexA(fill, 0.8);
    fillRR(ctx, dx, dy, 6 + rng() * 4, dl, 3, hexA(fill, 0.8));
    ctx.beginPath();
    ctx.arc(dx + 4, dy + dl, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Top tag + bottom throw-up.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f5ead6';
  ctx.save();
  ctx.translate(w * 0.05, h * 0.13);
  ctx.rotate(-0.03);
  ctx.font = fontStr(w * 0.034, 700, '"Courier New", monospace');
  ctx.fillText('MARISOL BAY SKATE CREW - EST. 98', 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(w * 0.94, h * 0.86);
  ctx.rotate(-0.05);
  ctx.textAlign = 'right';
  ctx.font = fontStr(w * 0.05, 900, 'Georgia, serif');
  ctx.fillStyle = '#8fd0c8';
  ctx.fillText(seed % 2 === 0 ? 'salt & speed' : 'wax poetic', 0, 0);
  ctx.restore();
  // Arrows.
  ctx.strokeStyle = '#f2b33d';
  ctx.lineWidth = Math.max(4, w * 0.008);
  ctx.beginPath();
  ctx.moveTo(w * 0.06, h * 0.29);
  ctx.quadraticCurveTo(w * 0.12, h * 0.24, w * 0.1, h * 0.34);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w * 0.1, h * 0.34);
  ctx.lineTo(w * 0.07, h * 0.31);
  ctx.moveTo(w * 0.1, h * 0.34);
  ctx.lineTo(w * 0.115, h * 0.295);
  ctx.stroke();
}

function drawMuralArt(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed * 613 + 29);
  // Warm sky gradient.
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2e667c');
  sky.addColorStop(0.42, '#f7a477');
  sky.addColorStop(0.62, '#ffcf9e');
  sky.addColorStop(0.63, '#1f8a8c');
  sky.addColorStop(1, '#183f52');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Sun with concentric rings.
  const sx = w * (seed % 2 === 0 ? 0.68 : 0.32), sy = h * 0.38, sr = h * 0.23;
  ctx.fillStyle = '#f2b33d';
  ctx.beginPath();
  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e5613f';
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.72, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.42, 0, Math.PI * 2);
  ctx.fill();
  // Rays.
  ctx.strokeStyle = 'rgba(255,209,102,0.8)';
  ctx.lineWidth = Math.max(4, h * 0.012);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.2;
    ctx.beginPath();
    ctx.moveTo(sx + Math.cos(a) * sr * 1.2, sy + Math.sin(a) * sr * 1.2);
    ctx.lineTo(sx + Math.cos(a) * sr * (1.5 + (i % 2) * 0.2), sy + Math.sin(a) * sr * (1.5 + (i % 2) * 0.2));
    ctx.stroke();
  }
  // Stylized hills.
  ctx.fillStyle = '#c94833';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.quadraticCurveTo(w * 0.22, h * 0.42, w * 0.48, h * 0.6);
  ctx.quadraticCurveTo(w * 0.7, h * 0.5, w, h * 0.62);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  // Layered wave bands.
  const bands = ['#1f8a8c', '#2f8f9a', '#8fd0c8', '#f5ead6', '#1f8a8c', '#183f52'];
  for (let b = 0; b < bands.length; b++) {
    const y0 = h * (0.62 + b * 0.062);
    ctx.fillStyle = bands[b];
    ctx.beginPath();
    ctx.moveTo(0, y0);
    for (let x = 0; x <= w; x += 8) {
      const t = x / w;
      ctx.lineTo(x, y0 + Math.sin(t * Math.PI * (3 + (b % 2)) + b * 1.7) * h * 0.028);
    }
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
  }
  // Geometric diamond / palm accents.
  for (let i = 0; i < 5; i++) {
    const dx = w * (0.08 + i * 0.21);
    const dy = h * 0.17 + (i % 2) * h * 0.08;
    const ds = h * 0.035;
    ctx.fillStyle = i % 2 === 0 ? '#e3437a' : '#f5ead6';
    ctx.beginPath();
    ctx.moveTo(dx, dy - ds);
    ctx.lineTo(dx + ds, dy);
    ctx.lineTo(dx, dy + ds);
    ctx.lineTo(dx - ds, dy);
    ctx.closePath();
    ctx.fill();
  }
  // Birds.
  ctx.strokeStyle = '#18303a';
  ctx.lineWidth = Math.max(3, h * 0.008);
  for (let i = 0; i < 4; i++) {
    const bx = w * (0.12 + rng() * 0.6), by = h * (0.12 + rng() * 0.22);
    const bs = h * 0.025;
    ctx.beginPath();
    ctx.moveTo(bx - bs, by);
    ctx.quadraticCurveTo(bx - bs * 0.4, by - bs, bx, by);
    ctx.quadraticCurveTo(bx + bs * 0.4, by - bs, bx + bs, by);
    ctx.stroke();
  }
  // Halftone sun-side sky.
  halftone(ctx, sx > w / 2 ? 0 : w * 0.62, h * 0.08, w * 0.34, h * 0.3, Math.max(6, w * 0.018), '#f5ead6', 0.35);
  // Editorial caption plate.
  ctx.fillStyle = '#f5ead6';
  ctx.fillRect(w * 0.05, h * 0.86, w * 0.5, h * 0.085);
  ctx.fillStyle = '#1a1615';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'MARISOL BAY - GOLDEN HOUR', w * 0.44, h * 0.055, 900, 'Impact, "Arial Narrow", sans-serif');
  ctx.fillText('MARISOL BAY - GOLDEN HOUR', w * 0.075, h * 0.903);
  drawStar(ctx, w * 0.86, h * 0.9, h * 0.045, h * 0.02, 5);
  ctx.fillStyle = '#f2b33d';
  ctx.fill();
}

/** Procedural wall art panel: wheatpaste posters, bubble graffiti or coastal mural. */
export function makePosterWall(opts: PosterWallOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const style = opts.style ?? 'posters';
  const seed = Math.max(1, Math.floor(opts.seed ?? 1));
  const width = Math.max(0.4, opts.width ?? 3.2);
  const height = Math.max(0.4, opts.height ?? 2.4);
  const pxW = 768;
  const pxH = Math.max(64, Math.min(1024, Math.round((pxW * height) / width)));
  const fallback = style === 'posters' ? '#d9cdb7' : style === 'graffiti' ? '#243b46' : '#f2a36f';
  const key = `posterwall:${style}:${seed}:${r3(width)}x${r3(height)}`;
  const mat = texMaterial(
    key,
    pxW,
    pxH,
    (ctx, w, h) => {
      if (style === 'graffiti') drawGraffitiArt(ctx, w, h, seed);
      else if (style === 'mural') drawMuralArt(ctx, w, h, seed);
      else drawPosterArt(ctx, w, h, seed);
    },
    fallback,
    {
      emissiveIntensity: 0.04,
      roughness: 0.86,
      metalness: 0.02,
      polygonOffset: true,
      side: opts.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    },
  );
  const mesh = plane(g, mat, width, height, 0, 0, 0, { receiveShadow: true, name: 'poster-panel' });
  mesh.userData.wallDecal = true;
  return finishProp(g, 'poster', opts, null);
}

// ---------------------------------------------------------------------------
// 22. Cassette tape collectible
// ---------------------------------------------------------------------------
export interface TapeRollOptions extends PropTransformOptions {
  color?: string;
  accent?: string;
  title?: string;
}

function drawTapeLabel(ctx: CanvasRenderingContext2D, w: number, h: number, color: string, accent: string, title: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, h * 0.18);
  ctx.fillRect(0, h * 0.84, w, h * 0.16);
  ctx.strokeStyle = '#1a1615';
  ctx.lineWidth = Math.max(4, w * 0.014);
  ctx.strokeRect(w * 0.04, h * 0.04, w * 0.92, h * 0.92);
  ctx.fillStyle = '#f5ead6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, title, w * 0.84, h * 0.12, 900, 'Impact, "Arial Narrow", sans-serif');
  ctx.fillText(title, w * 0.5, h * 0.095);
  // Window + reels.
  ctx.fillStyle = '#1a2124';
  rrPath(ctx, w * 0.22, h * 0.3, w * 0.56, h * 0.38, w * 0.06);
  ctx.fill();
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#f5ead6';
    ctx.beginPath();
    ctx.arc(w * (0.5 + s * 0.15), h * 0.49, w * 0.085, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a2124';
    ctx.beginPath();
    ctx.arc(w * (0.5 + s * 0.15), h * 0.49, w * 0.04, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#1a1615';
  ctx.font = fontStr(h * 0.07, 700, '"Courier New", monospace');
  ctx.fillText('SIDE A - MARISOL MIX', w * 0.5, h * 0.76);
}

/**
 * Oversized collectible cassette tape (≈ 0.36 × 0.23 m) centred on its origin,
 * ready to spin/bob as a pickup. Label art is procedural.
 */
export function makeTapeRoll(opts: TapeRollOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const color = opts.color ?? '#f2b33d';
  const accent = opts.accent ?? '#e5613f';
  const title = (opts.title ?? 'GRIPTAPE').trim() || 'GRIPTAPE';
  const W = 0.36, H = 0.23, T = 0.04;
  const shell = matColor('#22272b', 0.45, 0.35);
  box(g, shell, W, H, T, 0, 0, 0);
  // Trapezoid chin.
  part(g, cachedGeo('tape-chin', () => new THREE.CylinderGeometry(W * 0.42, W * 0.36, T * 0.96, 4)), shell, 0, -H * 0.42, 0, {
    ry: Math.PI / 4,
    rx: Math.PI / 2,
  });
  // Label faces.
  const pxW = 512, pxH = Math.round((512 * H) / W);
  const key = `tape:${color}:${accent}:${title}`;
  const labelMat = texMaterial(
    key,
    pxW,
    pxH,
    (ctx, w, h) => drawTapeLabel(ctx, w, h, color, accent, title),
    color,
    { emissiveIntensity: 0.16, roughness: 0.55 },
  );
  plane(g, labelMat, W * 0.9, H * 0.82, 0, 0.012, T / 2 + 0.003);
  plane(g, labelMat, W * 0.9, H * 0.82, 0, 0.012, -(T / 2 + 0.003), { ry: Math.PI });
  // Corner screws.
  const screw = materials.brushedSteel as THREE.Material;
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
    cyl(g, screw, 0.012, 0.012, 0.012, sx * (W / 2 - 0.03), sy * (H / 2 - 0.03), T / 2 + 0.004, {
      seg: 6,
      rx: Math.PI / 2,
      castShadow: false,
    });
  }
  return finishProp(g, 'tape', opts, null);
}

// ---------------------------------------------------------------------------
// 23. Seagull
// ---------------------------------------------------------------------------
export interface SeagullOptions extends PropTransformOptions {
  variant?: 'perched' | 'flying';
}

/** Stylized seagull: perched (for railings/ledges) or gliding with spread wings. */
export function makeSeagull(opts: SeagullOptions = {}): THREE.Group {
  const g = new THREE.Group();
  const white = matColor('#f4f1e8', 0.7, 0.02);
  const grey = matColor('#9aa6ad', 0.7, 0.05);
  const dark = matColor('#2a2e31', 0.6, 0.05);
  const beak = matColor('#f2b33d', 0.5, 0.05);
  if (opts.variant === 'flying') {
    sph(g, white, 0.1, 0, 0, 0, { sx: 0.82, sy: 0.76, sz: 2.1, ws: 10, hs: 8 });
    sph(g, white, 0.06, 0, 0.035, 0.2, { ws: 8, hs: 6 });
    part(g, geoCone(0.022, 0.085, 6), beak, 0, 0.03, 0.29, { rx: Math.PI / 2, castShadow: false });
    for (const s of [-1, 1]) {
      part(g, cachedGeo('gull-wing', () => new THREE.SphereGeometry(1, 8, 5)), grey, s * 0.42, 0.015, -0.01, {
        sx: 0.48,
        sy: 0.022,
        sz: 0.15,
        rz: s * 0.2,
        ry: s * -0.18,
      });
      part(g, cachedGeo('gull-tip', () => new THREE.SphereGeometry(1, 6, 4)), dark, s * 0.78, 0.075, -0.045, {
        sx: 0.16,
        sy: 0.018,
        sz: 0.08,
        rz: s * 0.35,
        ry: s * -0.18,
        castShadow: false,
      });
    }
    part(g, geoCone(0.06, 0.16, 4), grey, 0, 0.01, -0.24, { rx: -Math.PI / 2 });
  } else {
    sph(g, white, 0.1, 0, 0.26, 0, { sx: 0.86, sy: 0.86, sz: 1.9, ws: 10, hs: 8 });
    sph(g, white, 0.062, 0, 0.37, 0.125, { ws: 8, hs: 6 });
    part(g, geoCone(0.022, 0.085, 6), beak, 0, 0.362, 0.215, { rx: Math.PI / 2, castShadow: false });
    for (const s of [-1, 1]) {
      sph(g, dark, 0.013, s * 0.047, 0.395, 0.16, { castShadow: false, ws: 6, hs: 4 });
      part(g, cachedGeo('gull-folded-wing', () => new THREE.SphereGeometry(1, 8, 5)), grey, s * 0.085, 0.275, -0.03, {
        sx: 0.032,
        sy: 0.075,
        sz: 0.17,
        rx: 0.12,
      });
      cyl(g, beak, 0.008, 0.008, 0.14, s * 0.035, 0.07, 0.02, { seg: 5, castShadow: false });
    }
    part(g, cachedGeo('gull-tail', () => new THREE.ConeGeometry(0.06, 0.17, 4)), grey, 0, 0.25, -0.2, { rx: -Math.PI / 2 - 0.25 });
  }
  return finishProp(g, opts.variant === 'flying' ? 'seagull-flying' : 'seagull', opts, null);
}

// ---------------------------------------------------------------------------
// Library namespace + disposal
// ---------------------------------------------------------------------------
/** Convenience namespace of every prop builder. */
export const PropLibrary = {
  makeStreetLamp,
  makeBench,
  makeTrashCan,
  makePalmTree,
  makeStreetTree,
  makePlanterShrub,
  makeBollard,
  makeHydrant,
  makeSignPost,
  makeVendingMachine,
  makeTrafficCone,
  makePalletStack,
  makeBicycle,
  makeParkedCar,
  makeVan,
  makeUtilityBox,
  makeCafeSet,
  makeStorefrontAwning,
  makeStringLights,
  makeFlagBanner,
  makePosterWall,
  makeTapeRoll,
  makeSeagull,
} as const;

/** Disposes all geometries, local materials and canvas textures cached by the prop library. */
export function disposePropLibrary(): void {
  disposePropCore();
}


