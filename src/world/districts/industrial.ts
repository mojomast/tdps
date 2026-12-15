/**
 * GRIPTAPE — Dockyard Works (industrial district).
 *
 * Rust-and-teal shipping / warehouse yard at golden hour. Authored in
 * district-local coordinates centred on origin; the world integrator offsets
 * the root by DISTRICT_CENTERS.industrial.
 *
 * Layout summary (local metres):
 *   West gate  : x=-42, z in [-8, 8]; spawn at (-32, 0, 0) facing +X
 *   North row  : Dockyard brick warehouse + Loading Dock A (1.2 m),
 *                Saltline Supply shed + Big Dock B (2.0 m), 77 Transmissions
 *   Catwalk    : 2.0 m dock -> catwalk (2.4 m, 1.6 m wide) with a 4.5 m
 *                "big gap" between deck sections, ramp out to the east
 *   Container  : half-height container gap line at z=10 (3.1 m / 4.3 m gaps),
 *                full stack mural wall along z=25.5 with ramp onto W5/W6 tops
 *   Gantry     : portal crane straddling the east avenue (x 34..40)
 *
 * Graphics are all procedural (canvas textures guarded for node/SSR).
 */
import * as THREE from 'three';
import type {
  DistrictBuild,
  Quat,
  SurfaceKind,
} from '../../contracts';
import { materials, makeTextTexture } from '../../rendering/Materials';
import { DistrictKit } from '../kit/DistrictKit';

// ---------------------------------------------------------------------------
// Small local math / scene helpers
// ---------------------------------------------------------------------------

const HAS_DOM = typeof document !== 'undefined';
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 10);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const BAR_GEO = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 10);
  g.rotateX(Math.PI / 2);
  return g;
})();

const FONT_DISPLAY = 'Impact, "Arial Narrow Bold", "Arial Narrow", sans-serif';
const FONT_SERIF = 'Georgia, "Times New Roman", serif';
const FONT_MONO = '"Courier New", Courier, monospace';

function localRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function quatY(rotY: number): Quat {
  const h = rotY * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

type TextureDraw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

interface TexMaterialOptions {
  transparent?: boolean;
  side?: THREE.Side;
  roughness?: number;
  metalness?: number;
  alphaTest?: number;
  emissive?: number;
  fallback?: string;
  repeat?: [number, number];
}

/** Canvas texture material; plain coloured fallback when running headless. */
function textureMaterial(draw: TextureDraw, w: number, h: number, opts: TexMaterialOptions = {}): THREE.Material {
  const fallback = opts.fallback ?? '#b8aa93';
  if (HAS_DOM) {
    try {
      const tex = makeTextTexture(draw, w, h, { srgb: true, repeat: opts.repeat });
      tex.anisotropy = 8;
      if (opts.repeat) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
      } else {
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
      }
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        color: 0xffffff,
        roughness: opts.roughness ?? 0.8,
        metalness: opts.metalness ?? 0.05,
        transparent: opts.transparent ?? false,
        alphaTest: opts.alphaTest ?? 0,
        side: opts.side ?? THREE.FrontSide,
        depthWrite: !(opts.transparent ?? false),
      });
      if (opts.emissive) {
        mat.emissive = new THREE.Color('#ffce8f');
        mat.emissiveMap = tex;
        mat.emissiveIntensity = opts.emissive;
      }
      return mat;
    } catch {
      // Fall through to the plain material below.
    }
  }
  return new THREE.MeshStandardMaterial({
    color: fallback,
    roughness: opts.roughness ?? 0.85,
    metalness: opts.metalness ?? 0.04,
    transparent: opts.transparent ?? false,
    opacity: opts.transparent ? 0.45 : 1,
    side: opts.side ?? THREE.FrontSide,
  });
}

/** Visual-only box; y is the bottom. */
function addBoxVisual(
  root: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  x: number,
  yBottom: number,
  z: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
  name?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(UNIT_BOX, material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, yBottom + h / 2, z);
  mesh.rotation.set(rotX, rotY, rotZ, 'YXZ');
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  root.add(mesh);
  return mesh;
}

function addPlane(
  root: THREE.Object3D,
  w: number,
  h: number,
  material: THREE.Material,
  x: number,
  yCenter: number,
  z: number,
  rotY = 0,
  rotX = 0,
  name?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(UNIT_PLANE, material);
  mesh.scale.set(w, h, 1);
  mesh.position.set(x, yCenter, z);
  mesh.rotation.set(rotX, rotY, 0, 'YXZ');
  mesh.receiveShadow = !material.transparent;
  mesh.castShadow = false;
  if (name) mesh.name = name;
  root.add(mesh);
  return mesh;
}

interface BoxInstance {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  color?: THREE.Color;
}

function buildBoxInstances(
  root: THREE.Object3D,
  items: BoxInstance[],
  material: THREE.Material,
  name: string,
  opts: { shadow?: boolean; receive?: boolean } = {},
): THREE.InstancedMesh | null {
  if (items.length === 0) return null;
  const mesh = new THREE.InstancedMesh(UNIT_BOX, material, items.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y + it.h / 2, it.z);
    dummy.rotation.set(it.rotX ?? 0, it.rotY ?? 0, it.rotZ ?? 0, 'YXZ');
    dummy.scale.set(it.w, it.h, it.d);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (it.color) mesh.setColorAt(i, it.color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = opts.shadow ?? true;
  mesh.receiveShadow = opts.receive ?? true;
  mesh.name = name;
  root.add(mesh);
  return mesh;
}

interface CylInstance {
  r: number;
  h: number;
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  color?: THREE.Color;
}

function buildCylInstances(
  root: THREE.Object3D,
  items: CylInstance[],
  material: THREE.Material,
  name: string,
  opts: { shadow?: boolean } = {},
): THREE.InstancedMesh | null {
  if (items.length === 0) return null;
  const mesh = new THREE.InstancedMesh(UNIT_CYL, material, items.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rotX ?? 0, it.rotY ?? 0, it.rotZ ?? 0, 'YXZ');
    dummy.scale.set(it.r, it.h, it.r);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (it.color) mesh.setColorAt(i, it.color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = opts.shadow ?? true;
  mesh.receiveShadow = true;
  mesh.name = name;
  root.add(mesh);
  return mesh;
}

interface PlaneInstance {
  w: number;
  h: number;
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
}

function buildPlaneInstances(
  root: THREE.Object3D,
  items: PlaneInstance[],
  material: THREE.Material,
  name: string,
): THREE.InstancedMesh | null {
  if (items.length === 0) return null;
  const mesh = new THREE.InstancedMesh(UNIT_PLANE, material, items.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rotX ?? 0, it.rotY ?? 0, it.rotZ ?? 0, 'YXZ');
    dummy.scale.set(it.w, it.h, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = name;
  root.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Canvas drawing utilities
// ---------------------------------------------------------------------------

function fill(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

function rect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function line(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
  dash?: number[],
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function text(
  ctx: CanvasRenderingContext2D,
  str: string,
  x: number,
  y: number,
  size: number,
  color: string,
  opts: {
    font?: string;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    rotate?: number;
    alpha?: number;
    stroke?: string;
    strokeWidth?: number;
  } = {},
): void {
  ctx.save();
  ctx.translate(x, y);
  if (opts.rotate) ctx.rotate(opts.rotate);
  ctx.font = `${opts.font ?? `900 ${size}px ${FONT_DISPLAY}`}`;
  ctx.textAlign = opts.align ?? 'center';
  ctx.textBaseline = opts.baseline ?? 'middle';
  if (opts.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = opts.strokeWidth ?? Math.max(2, size * 0.08);
    ctx.strokeText(str, 0, 0);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

function hazardStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  a = '#d9a42c',
  b = '#211f1d',
  stripe = 18,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  rect(ctx, x, y, w, h, a);
  ctx.strokeStyle = b;
  ctx.lineWidth = stripe * 0.72;
  for (let i = -h; i < w + h; i += stripe * 1.7) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

function rustDrips(
  ctx: CanvasRenderingContext2D,
  rnd: () => number,
  x: number,
  y: number,
  w: number,
  count: number,
  color = '#7f3e24',
): void {
  for (let i = 0; i < count; i++) {
    const dx = x + rnd() * w;
    const len = 8 + rnd() * 60;
    const grad = ctx.createLinearGradient(dx, y, dx, y + len);
    grad.addColorStop(0, `${color}aa`);
    grad.addColorStop(1, `${color}00`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    ctx.moveTo(dx, y);
    ctx.lineTo(dx + (rnd() - 0.5) * 5, y + len);
    ctx.stroke();
  }
}

function cracks(
  ctx: CanvasRenderingContext2D,
  rnd: () => number,
  count: number,
  w: number,
  h: number,
  color = 'rgba(16,15,16,0.62)',
): void {
  for (let c = 0; c < count; c++) {
    let x = rnd() * w;
    let y = rnd() * h;
    let ang = rnd() * Math.PI * 2;
    const segs = 5 + Math.floor(rnd() * 10);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8 + rnd() * 2.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < segs; s++) {
      ang += (rnd() - 0.5) * 1.1;
      x += Math.cos(ang) * (4 + rnd() * 16);
      y += Math.sin(ang) * (4 + rnd() * 16);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function stains(
  ctx: CanvasRenderingContext2D,
  rnd: () => number,
  count: number,
  w: number,
  h: number,
  color = 'rgba(10,11,12,0.32)',
): void {
  for (let i = 0; i < count; i++) {
    const cx = rnd() * w;
    const cy = rnd() * h;
    const rx = 12 + rnd() * 70;
    const ry = rx * (0.35 + rnd() * 0.5);
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    grad.addColorStop(0, color);
    grad.addColorStop(0.6, color.replace(/0?\.\d+\)/, '0.14)'));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function gutterMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  rect(ctx, x, y, w, h, '#232427');
  ctx.fillStyle = '#43464a';
  for (let i = 1; i < 8; i++) {
    ctx.fillRect(x + (w / 8) * i, y + 2, Math.max(1, w / 42), h - 4);
  }
  ctx.fillStyle = '#5c6064';
  ctx.fillRect(x + 1, y + 1, w - 2, 1.5);
}

// ---------------------------------------------------------------------------
// Ground paint (transparent overlays)
// ---------------------------------------------------------------------------

function groundAvenueDraw(): TextureDraw {
  return (ctx, w, h) => {
    const sx = w / 84;
    const sz = h / 14;
    const X = (x: number): number => (x + 42) * sx;
    const Y = (z: number): number => (z + 7) * sz;
    const rnd = localRng(707);
    // Faded wheel paths.
    ctx.fillStyle = 'rgba(18,19,20,0.18)';
    for (const z of [-3.15, 3.15]) ctx.fillRect(0, Y(z) - 0.85 * sz, w, 1.7 * sz);
    // Double centre line.
    line(ctx, 0, Y(0) - 0.12 * sz, w, Y(0) - 0.12 * sz, 'rgba(237,195,76,0.62)', 3);
    line(ctx, 0, Y(0) + 0.12 * sz, w, Y(0) + 0.12 * sz, 'rgba(237,195,76,0.62)', 3);
    // Lane dashes.
    for (let x = -40; x < 42; x += 4.2) {
      line(ctx, X(x), Y(-4.4), X(x + 2.2), Y(-4.4), 'rgba(238,233,216,0.5)', 2.4);
      line(ctx, X(x), Y(4.4), X(x + 2.2), Y(4.4), 'rgba(238,233,216,0.5)', 2.4);
    }
    // Gate hazard threshold (kept as a narrow painted band, not a carpet).
    hazardStripes(ctx, X(-42), Y(-6.6), 2.2 * sx, 13.2 * sz, 'rgba(218,164,44,0.42)', 'rgba(33,31,29,0.34)', Math.max(9, 8 * sx));
    // Approach stencils.
    text(ctx, 'SLOW', X(-34.5), Y(-2.35), 34, 'rgba(238,232,212,0.7)', { font: `900 34px ${FONT_DISPLAY}` });
    text(ctx, '10', X(-34.5), Y(-2.35) + 30, 30, 'rgba(238,232,212,0.6)');
    text(ctx, 'KEEP CLEAR', X(-37.0), Y(3.0), 20, 'rgba(231,198,92,0.62)', { font: `900 20px ${FONT_DISPLAY}` });
    text(ctx, 'YARD 07', X(-21.0), Y(-2.7), 44, 'rgba(236,232,216,0.34)', { font: `900 44px ${FONT_DISPLAY}` });
    // Directional arrows.
    for (const ax of [-16, -3, 10, 23, 33]) {
      ctx.save();
      ctx.translate(X(ax), Y(2.0));
      ctx.fillStyle = 'rgba(232,228,213,0.4)';
      ctx.beginPath();
      ctx.moveTo(-26, -6);
      ctx.lineTo(4, -6);
      ctx.lineTo(4, -14);
      ctx.lineTo(26, 0);
      ctx.lineTo(4, 14);
      ctx.lineTo(4, 6);
      ctx.lineTo(-26, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Loading zone hatch on north side.
    hazardStripes(ctx, X(-27.5), Y(-5.9), 8.0 * sx, 2.2 * sz, 'rgba(215,160,52,0.22)', 'rgba(30,29,27,0.2)', Math.max(8, 7 * sx));
    text(ctx, 'LOADING ZONE', X(-23.5), Y(-4.0), 18, 'rgba(242,235,216,0.34)', { font: `900 18px ${FONT_DISPLAY}` });
    // Drainage grates.
    gutterMark(ctx, X(-14.0), Y(-1.2), 2.4 * sx, 0.7 * sz);
    gutterMark(ctx, X(6.5), Y(-4.6), 2.2 * sx, 0.65 * sz);
    gutterMark(ctx, X(25.0), Y(1.4), 2.4 * sx, 0.7 * sz);
    // Oil / water stains.
    stains(ctx, rnd, 8, w, h, 'rgba(11,13,14,0.24)');
    stains(ctx, rnd, 3, w, h, 'rgba(22,46,50,0.16)');
    // Tyre arcs near the crane.
    ctx.save();
    ctx.strokeStyle = 'rgba(16,16,17,0.28)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(X(30.0), Y(4.2), 4.2 * sx, Math.PI * 0.1, Math.PI * 0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X(30.6), Y(4.2), 4.6 * sx, Math.PI * 0.1, Math.PI * 0.8);
    ctx.stroke();
    ctx.restore();
    cracks(ctx, rnd, 20, w, h, 'rgba(16,15,16,0.42)');
    // Faded terminal stencil.
    text(ctx, 'DOCKYARD WORKS', X(17.0), Y(-4.7), 24, 'rgba(238,232,214,0.18)', { font: `900 24px ${FONT_DISPLAY}` });
  };
}

function groundSouthDraw(): TextureDraw {
  return (ctx, w, h) => {
    const sx = w / 53;
    const sz = h / 19.5;
    const X = (x: number): number => (x + 26) * sx;
    const Y = (z: number): number => (z - 6.5) * sz;
    const rnd = localRng(772);
    // Container bay outlines + numbers.
    const bays: [number, number, number, number, string][] = [
      [-19, 8.75, 6, 2.5, 'C-01'],
      [-9.9, 8.75, 6, 2.5, 'C-02'],
      [0.4, 8.75, 6, 2.5, 'C-03'],
    ];
    for (const [x, z, bw, bd, label] of bays) {
      ctx.save();
      ctx.setLineDash([12, 8]);
      line(ctx, X(x), Y(z), X(x + bw), Y(z), 'rgba(232,196,80,0.6)', 3, [12, 8]);
      line(ctx, X(x), Y(z + bd), X(x + bw), Y(z + bd), 'rgba(232,196,80,0.6)', 3, [12, 8]);
      line(ctx, X(x), Y(z), X(x), Y(z + bd), 'rgba(232,196,80,0.6)', 3, [12, 8]);
      line(ctx, X(x + bw), Y(z), X(x + bw), Y(z + bd), 'rgba(232,196,80,0.6)', 3, [12, 8]);
      ctx.restore();
      text(ctx, label, X(x + bw / 2), Y(z + bd + 1.15), 17, 'rgba(235,231,214,0.5)', { font: `900 17px ${FONT_MONO}` });
    }
    // Gap line direction and jump cues.
    text(ctx, 'GAP LINE', X(-3.0), Y(13.4), 26, 'rgba(233,197,88,0.55)', { font: `900 26px ${FONT_DISPLAY}` });
    for (const [gx, gz, label] of [[-11.45, 10, '3.1'], [-1.75, 10, '4.3']] as const) {
      ctx.save();
      ctx.translate(X(gx), Y(gz));
      ctx.fillStyle = 'rgba(233,197,88,0.42)';
      ctx.beginPath();
      ctx.moveTo(-22, 0);
      ctx.lineTo(-6, -11);
      ctx.lineTo(-6, -4);
      ctx.lineTo(22, -4);
      ctx.lineTo(22, 4);
      ctx.lineTo(-6, 4);
      ctx.lineTo(-6, 11);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      text(ctx, label, X(gx), Y(10) + 22, 12, 'rgba(242,235,216,0.55)', { font: `700 12px ${FONT_MONO}` });
    }
    // Roll-in approach chevrons.
    for (let i = 0; i < 4; i++) {
      const gx = -33 + i * 2.0;
      ctx.save();
      ctx.translate(X(gx), Y(10));
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = 'rgba(236,228,209,0.42)';
      ctx.beginPath();
      ctx.moveTo(-10, -3); ctx.lineTo(3, -3); ctx.lineTo(3, -8); ctx.lineTo(15, 0);
      ctx.lineTo(3, 8); ctx.lineTo(3, 3); ctx.lineTo(-10, 3); ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Ramp to container tops.
    hazardStripes(ctx, X(7.9), Y(18.4), 2.6 * sx, 0.6 * sz, 'rgba(215,160,52,0.4)', 'rgba(30,29,27,0.3)', 9);
    text(ctx, 'TOP RAMP', X(9.2), Y(17.2), 16, 'rgba(236,230,212,0.5)', { font: `900 16px ${FONT_DISPLAY}` });
    // Mural forecourt hatch.
    hazardStripes(ctx, X(-12.5), Y(22.9), 9.0 * sx, 0.7 * sz, 'rgba(215,160,52,0.28)', 'rgba(30,29,27,0.24)', 8);
    // Quarter pipe pad.
    rect(ctx, X(-6.5), Y(12.8), 8.0 * sx, 6.2 * sz, 'rgba(35,35,37,0.08)');
    text(ctx, 'QP-2', X(-2.0), Y(13.6), 20, 'rgba(241,234,214,0.36)', { font: `900 20px ${FONT_DISPLAY}` });
    // Ghost brands.
    text(ctx, 'RUSTLINE', X(-17.5), Y(16.4), 18, 'rgba(171,66,47,0.22)', { font: `900 18px ${FONT_DISPLAY}`, rotate: -0.02 });
    text(ctx, '77', X(15.0), Y(20.0), 52, 'rgba(233,230,213,0.16)', { font: `900 52px ${FONT_DISPLAY}` });
    text(ctx, 'LOW TIDE', X(-7.5), Y(23.9), 18, 'rgba(37,130,133,0.22)', { font: `900 18px ${FONT_DISPLAY}` });
    // Long rail access line.
    line(ctx, X(-22), Y(14.2), X(-11.5), Y(14.2), 'rgba(233,229,212,0.22)', 2, [9, 9]);
    // Grates / drains.
    gutterMark(ctx, X(-23.7), Y(12.3), 0.7 * sx, 2.2 * sz);
    gutterMark(ctx, X(16.0), Y(15.2), 1.8 * sx, 0.55 * sz);
    gutterMark(ctx, X(23.5), Y(21.0), 0.55 * sx, 2.0 * sz);
    stains(ctx, rnd, 12, w, h, 'rgba(9,11,12,0.26)');
    stains(ctx, rnd, 4, w, h, 'rgba(18,44,48,0.18)');
    cracks(ctx, rnd, 22, w, h, 'rgba(12,12,13,0.42)');
    // Oil drum rings.
    for (const [ox, oz] of [[-23.2, 18.2], [2.9, -26.4]] as const) {
      ctx.save();
      ctx.strokeStyle = 'rgba(10,10,11,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(X(ox), Y(oz), 0.42 * sx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  };
}

function groundNorthDraw(): TextureDraw {
  return (ctx, w, h) => {
    const sx = w / 79;
    const sz = h / 24.5;
    const X = (x: number): number => (x + 42) * sx;
    const Y = (z: number): number => (z + 31) * sz;
    const rnd = localRng(1911);
    // Dock approach lane.
    line(ctx, X(-42), Y(-19.3), X(37), Y(-19.3), 'rgba(233,228,211,0.22)', 2.4, [14, 11]);
    // Loading aprons.
    for (const [x0, x1, label] of [
      [-32, -17.5, 'DOCK A · 01'],
      [-5, 9, 'DOCK B · 02'],
    ] as const) {
      hazardStripes(ctx, X(x0), Y(-22.3), (x1 - x0) * sx, 1.5 * sz, 'rgba(213,160,52,0.34)', 'rgba(31,30,28,0.26)', Math.max(8, 7 * sx));
      text(ctx, label, X((x0 + x1) / 2), Y(-20.6), 19, 'rgba(236,231,213,0.48)', { font: `900 19px ${FONT_MONO}` });
    }
    // Ramp valley chevrons.
    hazardStripes(ctx, X(-18.4), Y(-27.2), 14.3 * sx, 1.4 * sz, 'rgba(213,160,52,0.3)', 'rgba(31,30,28,0.24)', Math.max(8, 6 * sx));
    text(ctx, 'DUAL RAMP', X(-11.0), Y(-20.7), 20, 'rgba(231,198,91,0.5)', { font: `900 20px ${FONT_DISPLAY}` });
    // Catwalk landing zone stencils.
    text(ctx, 'CATWALK', X(19.0), Y(-21.5), 22, 'rgba(234,229,212,0.34)', { font: `900 22px ${FONT_DISPLAY}` });
    line(ctx, X(26.0), Y(-23.4), X(33.0), Y(-23.4), 'rgba(232,198,89,0.4)', 2, [8, 8]);
    text(ctx, 'RAMP OUT', X(29.8), Y(-22.6), 14, 'rgba(234,229,212,0.4)', { font: `900 14px ${FONT_DISPLAY}` });
    // Lower shortcut.
    text(ctx, 'LOWER', X(19.5), Y(-18.0), 15, 'rgba(143,208,200,0.32)', { font: `900 15px ${FONT_DISPLAY}` });
    text(ctx, 'SHORTCUT', X(19.5), Y(-16.9), 15, 'rgba(143,208,200,0.32)', { font: `900 15px ${FONT_DISPLAY}` });
    // QP-1 pad.
    rect(ctx, X(-40.5), Y(-17.0), 7.0 * sx, 5.4 * sz, 'rgba(31,32,33,0.2)');
    text(ctx, 'QP-1', X(-37.0), Y(-17.9), 20, 'rgba(240,234,214,0.38)', { font: `900 20px ${FONT_DISPLAY}` });
    // Apron bar + ledge bays.
    for (const [lx, lz, label] of [[0.5, -11.6, 'FLAT BAR'], [11.0, -13.2, 'SALT LEDGE']] as const) {
      ctx.save();
      ctx.strokeStyle = 'rgba(230,225,209,0.2)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 7]);
      ctx.strokeRect(X(lx - 2.6), Y(lz), 5.2 * sx, 1.2 * sz);
      ctx.restore();
      text(ctx, label, X(lx), Y(lz - 0.8), 12, 'rgba(237,231,213,0.38)', { font: `900 12px ${FONT_MONO}` });
    }
    // Back-lot arrows.
    ctx.save();
    ctx.translate(X(19.6), Y(-29.3));
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = 'rgba(236,229,212,0.28)';
    ctx.beginPath();
    ctx.moveTo(-22, -4); ctx.lineTo(2, -4); ctx.lineTo(2, -10); ctx.lineTo(22, 0);
    ctx.lineTo(2, 10); ctx.lineTo(2, 4); ctx.lineTo(-22, 4); ctx.closePath();
    ctx.fill();
    ctx.restore();
    text(ctx, 'BACK LOT', X(18.0), Y(-28.4), 16, 'rgba(236,229,212,0.34)', { font: `900 16px ${FONT_DISPLAY}` });
    // Grates + stains + cracks.
    gutterMark(ctx, X(-14.0), Y(-8.4), 2.3 * sx, 0.65 * sz);
    gutterMark(ctx, X(3.0), Y(-21.0), 2.4 * sx, 0.65 * sz);
    gutterMark(ctx, X(24.0), Y(-18.5), 0.65 * sx, 2.1 * sz);
    gutterMark(ctx, X(31.0), Y(-13.0), 0.6 * sx, 2.0 * sz);
    stains(ctx, rnd, 14, w, h, 'rgba(9,11,12,0.26)');
    stains(ctx, rnd, 5, w, h, 'rgba(20,46,49,0.18)');
    cracks(ctx, rnd, 24, w, h, 'rgba(12,12,13,0.42)');
    // Painted utility markers.
    for (const [ux, uz] of [[-13.2, -18.2], [-33.4, -9.7], [32.1, -8.7]] as const) {
      ctx.save();
      ctx.strokeStyle = 'rgba(231,197,87,0.34)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(X(ux), Y(uz), 1.1 * sx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    text(ctx, 'BERTH 07', X(33.0), Y(-26.8), 16, 'rgba(236,229,212,0.26)', { font: `900 16px ${FONT_DISPLAY}` });
  };
}

// ---------------------------------------------------------------------------
// Sign / facade / prop textures
// ---------------------------------------------------------------------------

function chainlinkDraw(): TextureDraw {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(174,182,184,0.92)';
    ctx.lineWidth = 1.4;
    const step = 14;
    for (let x = -h; x < w + h; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + h, 0);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(221,226,225,0.4)';
    ctx.lineWidth = 0.7;
    for (let x = -h; x < w + h; x += step * 2) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h, h);
      ctx.stroke();
    }
  };
}

function hazardDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#d9a42c');
    ctx.strokeStyle = '#221f1c';
    ctx.lineWidth = h * 0.34;
    for (let i = -h; i < w + h; i += h * 0.9) {
      ctx.beginPath();
      ctx.moveTo(i, h);
      ctx.lineTo(i + h, 0);
      ctx.stroke();
    }
  };
}

function grateDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#1c1d1f');
    ctx.fillStyle = '#3b3e41';
    ctx.fillRect(0, 0, w, 4);
    ctx.fillRect(0, h - 4, w, 4);
    ctx.fillRect(0, 0, 4, h);
    ctx.fillRect(w - 4, 0, 4, h);
    ctx.fillStyle = '#2a2c2e';
    for (let x = 9; x < w - 6; x += 13) ctx.fillRect(x, 6, 6, h - 12);
    ctx.fillStyle = '#55595c';
    for (let x = 10; x < w - 6; x += 13) ctx.fillRect(x, 7, 1.5, h - 14);
  };
}

function rollupDoorDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#6f7376');
    for (let y = 4; y < h; y += 13) {
      const g = ctx.createLinearGradient(0, y, 0, y + 12);
      g.addColorStop(0, '#8e9395');
      g.addColorStop(0.35, '#686d70');
      g.addColorStop(1, '#4c5154');
      ctx.fillStyle = g;
      ctx.fillRect(0, y, w, 11);
      ctx.fillStyle = 'rgba(20,21,22,0.5)';
      ctx.fillRect(0, y + 11, w, 2);
    }
    // Rails and grime.
    rect(ctx, 0, 0, 6, h, '#3f4447');
    rect(ctx, w - 6, 0, 6, h, '#3f4447');
    const rnd = localRng(44);
    rustDrips(ctx, rnd, 8, h * 0.25, w * 0.3, 7, '#80502e');
    rustDrips(ctx, rnd, w * 0.7, 4, w * 0.25, 4, '#7a4b2a');
    stains(ctx, rnd, 5, w, h, 'rgba(12,12,12,0.22)');
    // Bottom bumper + handle.
    rect(ctx, 8, h - 16, w - 16, 6, '#25282a');
    rect(ctx, w * 0.5 - 18, h * 0.62, 36, 5, '#c5c9c4');
    // Warning placard.
    hazardStripes(ctx, 16, h - 42, 54, 20, '#d9a42c', '#241f1b', 8);
    text(ctx, 'KEEP CLEAR', w / 2, 26, 13, 'rgba(238,232,214,0.7)', { font: `900 13px ${FONT_DISPLAY}` });
  };
}

function containerDoorDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#7b4d33');
    for (let x = 4; x < w; x += 18) {
      const g = ctx.createLinearGradient(x, 0, x + 13, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.11)');
      g.addColorStop(0.55, 'rgba(0,0,0,0.04)');
      g.addColorStop(1, 'rgba(0,0,0,0.26)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 6, 14, h - 12);
    }
    ctx.strokeStyle = 'rgba(24,23,22,0.65)';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.beginPath(); ctx.moveTo(w / 2, 3); ctx.lineTo(w / 2, h - 3); ctx.stroke();
    // Locking bars.
    for (const bx of [w * 0.2, w * 0.38, w * 0.62, w * 0.8]) {
      ctx.fillStyle = '#c4c7c3';
      ctx.fillRect(bx, 8, 4, h - 16);
      ctx.fillStyle = '#4b504f';
      ctx.fillRect(bx + 4, 8, 2, h - 16);
      ctx.fillStyle = '#2b2d2c';
      ctx.fillRect(bx - 4, h * 0.55, 12, 8);
    }
    const rnd = localRng(771);
    rustDrips(ctx, rnd, 2, 6, w - 4, 9, '#4c2b1a');
    text(ctx, 'LOW TIDE', w / 2, h - 18, 12, 'rgba(238,233,220,0.5)', { font: `900 12px ${FONT_DISPLAY}` });
  };
}

function containerLabelDraw(title: string, accent: string, ink: string, sub: string): TextureDraw {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    rect(ctx, 0, 0, w, h, 'rgba(0,0,0,0.001)');
    // Painted band + sticker.
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(6, h - 10);
    ctx.lineTo(w - 20, 6);
    ctx.lineTo(w - 6, 6);
    ctx.lineTo(w - 6, h - 6);
    ctx.lineTo(6, h - 6);
    ctx.closePath();
    ctx.fill();
    text(ctx, title, w * 0.5, h * 0.46, 52, ink, { font: `900 52px ${FONT_DISPLAY}` });
    text(ctx, sub, w * 0.5, h * 0.78, 18, ink, { font: `700 18px ${FONT_MONO}`, alpha: 0.82 });
    // Weathering.
    const rnd = localRng(20 + title.length * 7);
    stains(ctx, rnd, 4, w, h, 'rgba(20,16,12,0.14)');
    rustDrips(ctx, rnd, 0, 0, w, 5, '#4b2d1b');
  };
}

function dockyardFacadeDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(1911);
    fill(ctx, w, h, '#8f3e2d');
    // Brick courses.
    const rowH = Math.max(6, h / 44);
    for (let row = 0; row < 45; row++) {
      const y = row * rowH;
      const offset = row % 2 === 0 ? 0 : 15;
      for (let x = -30 + offset; x < w; x += 30) {
        ctx.fillStyle = `rgba(${140 + Math.floor(rnd() * 32)},${52 + Math.floor(rnd() * 22)},${38 + Math.floor(rnd() * 16)},0.55)`;
        ctx.fillRect(x, y, 28, rowH - 1.4);
      }
      rect(ctx, 0, y + rowH - 2, w, 1.6, 'rgba(199,176,146,0.26)');
    }
    // Stone band.
    rect(ctx, 0, h * 0.68, w, h * 0.055, 'rgba(216,199,169,0.34)');
    rect(ctx, 0, h * 0.15, w, h * 0.022, 'rgba(216,199,169,0.2)');
    // Tall arched windows (two rows).
    const cols = 6;
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < cols; c++) {
        const cx = ((c + 0.5) / cols) * w;
        const cy = h * (row === 0 ? 0.3 : 0.5);
        const ww = w * 0.045;
        const hh = h * 0.15;
        const arch = ww;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx - ww / 2, cy + hh / 2);
        ctx.lineTo(cx - ww / 2, cy - hh / 2 + arch * 0.5);
        ctx.arc(cx, cy - hh / 2 + arch * 0.5, ww / 2, Math.PI, 0);
        ctx.lineTo(cx + ww / 2, cy + hh / 2);
        ctx.closePath();
        ctx.fillStyle = 'rgba(197,178,143,0.72)';
        ctx.fill();
        ctx.clip();
        ctx.fillStyle = 'rgba(31,48,53,0.9)';
        ctx.fillRect(cx - ww / 2 + 3, cy - hh / 2, ww - 6, hh);
        ctx.strokeStyle = 'rgba(25,38,43,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy - hh / 2);
        ctx.lineTo(cx, cy + hh / 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(154,212,219,0.3)';
        ctx.beginPath();
        ctx.moveTo(cx - ww * 0.4, cy);
        ctx.lineTo(cx + ww * 0.4, cy - hh * 0.34);
        ctx.lineTo(cx + ww * 0.4, cy - hh * 0.2);
        ctx.lineTo(cx - ww * 0.4, cy + hh * 0.14);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        // Sill.
        rect(ctx, cx - ww * 0.62, cy + hh / 2, ww * 1.24, 5, '#cabb9f');
      }
    }
    // Faded ghost sign.
    text(ctx, 'SALTWORKS', w * 0.3, h * 0.16, 28, 'rgba(224,207,178,0.16)', { font: `900 28px ${FONT_DISPLAY}` });
    text(ctx, 'EST. 1911', w * 0.3, h * 0.2, 13, 'rgba(224,207,178,0.13)', { font: `700 13px ${FONT_MONO}` });
    // Painted band for the main sign.
    rect(ctx, w * 0.065, h * 0.057, w * 0.87, h * 0.085, 'rgba(34,30,27,0.34)');
    // Grime and water streaks.
    for (let i = 0; i < 18; i++) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(41,29,23,0)');
      g.addColorStop(0.65, 'rgba(41,29,23,0.16)');
      g.addColorStop(1, 'rgba(27,24,21,0.5)');
      ctx.fillStyle = g;
      ctx.fillRect(0, h * 0.74, w, h * 0.26);
      break;
    }
    rustDrips(ctx, rnd, 0, h * 0.2, w, 22, '#542e1e');
    stains(ctx, rnd, 9, w, h, 'rgba(22,17,14,0.28)');
    rect(ctx, 0, h - 14, w, 14, 'rgba(24,22,20,0.55)');
    // Stencil berth number.
    text(ctx, '07', w * 0.9, h * 0.88, 38, 'rgba(232,196,86,0.4)', { font: `900 38px ${FONT_DISPLAY}` });
  };
}

function saltlineFacadeDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(1968);
    fill(ctx, w, h, '#d8cfbb');
    // Corrugated ribs.
    for (let x = 0; x < w; x += 10) {
      const g = ctx.createLinearGradient(x, 0, x + 8, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.11)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.03)');
      g.addColorStop(1, 'rgba(0,0,0,0.15)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 8, h);
    }
    // Teal wainscot + upper cream band.
    ctx.save();
    ctx.globalAlpha = 0.9;
    rect(ctx, 0, h * 0.58, w, h * 0.42, '#267d82');
    ctx.restore();
    for (let x = 0; x < w; x += 10) {
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, h * 0.58, 2, h * 0.42);
    }
    rect(ctx, 0, h * 0.55, w, h * 0.035, '#efd7a9');
    rect(ctx, 0, h * 0.1, w, h * 0.012, 'rgba(35,53,52,0.4)');
    // Clerestory strip windows.
    const windows = 8;
    for (let i = 0; i < windows; i++) {
      const wx = (i + 0.5) * (w / windows);
      ctx.fillStyle = 'rgba(28,38,40,0.86)';
      ctx.fillRect(wx - w * 0.035, h * 0.16, w * 0.07, h * 0.09);
      ctx.fillStyle = 'rgba(154,211,218,0.32)';
      ctx.fillRect(wx - w * 0.035, h * 0.16, w * 0.07, h * 0.02);
    }
    // Painted wave motif.
    ctx.save();
    ctx.strokeStyle = 'rgba(240,224,190,0.72)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const px = (i / 48) * w * 0.42 + w * 0.05;
        const py = h * 0.46 + k * 18 + Math.sin((i / 48) * Math.PI * 3) * 11;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
    text(ctx, 'CHANDLERY', w * 0.285, h * 0.42, 17, 'rgba(30,61,64,0.8)', { font: `900 17px ${FONT_DISPLAY}` });
    text(ctx, '& PROVISIONS', w * 0.285, h * 0.46, 13, 'rgba(30,61,64,0.72)', { font: `700 13px ${FONT_MONO}` });
    // Rust + stains + grime.
    rustDrips(ctx, rnd, 0, h * 0.1, w, 30, '#6e3a22');
    stains(ctx, rnd, 12, w, h, 'rgba(24,28,26,0.22)');
    const g = ctx.createLinearGradient(0, h * 0.72, 0, h);
    g.addColorStop(0, 'rgba(20,22,20,0)');
    g.addColorStop(1, 'rgba(20,22,20,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);
    rect(ctx, 0, h - 13, w, 13, 'rgba(24,26,24,0.55)');
    // Port code stencil.
    text(ctx, 'MB-04', w * 0.84, h * 0.85, 26, 'rgba(237,220,184,0.32)', { font: `900 26px ${FONT_MONO}` });
  };
}

function rustlineFacadeDraw(wide: boolean): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(wide ? 4141 : 4242);
    fill(ctx, w, h, '#2b7278');
    for (let x = 0; x < w; x += 12) {
      const g = ctx.createLinearGradient(x, 0, x + 9, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.1)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.02)');
      g.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 9, h);
    }
    rect(ctx, 0, h * 0.22, w, h * 0.04, '#eadfc4');
    rect(ctx, 0, h * 0.8, w, h * 0.2, 'rgba(40,101,105,0.7)');
    // High strip windows.
    const count = wide ? 11 : 5;
    for (let i = 0; i < count; i++) {
      const cx = (i + 0.5) * (w / count);
      rect(ctx, cx - w * (0.018), h * 0.28, w * 0.036, h * 0.1, 'rgba(28,37,39,0.88)');
      rect(ctx, cx - w * (0.018), h * 0.28, w * 0.036, h * 0.022, 'rgba(154,207,213,0.32)');
    }
    // Large painted R mark and stripes.
    ctx.save();
    ctx.translate(w * 0.12, h * 0.6);
    ctx.rotate(-0.03);
    text(ctx, 'R', 0, 0, Math.min(w, h) * 0.4, 'rgba(239,222,189,0.82)', { font: `900 ${Math.min(w, h) * 0.4}px ${FONT_DISPLAY}` });
    ctx.restore();
    for (let i = 0; i < 3; i++) rect(ctx, w * 0.17 + i * 20, h * 0.52, 8, h * 0.2, 'rgba(216,82,53,0.8)');
    text(ctx, 'STEEL · REPAIR · SALVAGE', w * 0.55, h * 0.62, 14, 'rgba(238,229,210,0.58)', { font: `900 14px ${FONT_DISPLAY}` });
    rustDrips(ctx, rnd, 0, h * 0.2, w, 34, '#6e3a22');
    rustDrips(ctx, rnd, 0, h * 0.55, w, 20, '#5b331f');
    stains(ctx, rnd, 16, w, h, 'rgba(20,25,24,0.23)');
    const g = ctx.createLinearGradient(0, h * 0.7, 0, h);
    g.addColorStop(0, 'rgba(17,20,19,0)');
    g.addColorStop(1, 'rgba(17,20,19,0.52)');
    ctx.fillStyle = g;
    ctx.fillRect(0, h * 0.7, w, h * 0.3);
    rect(ctx, 0, h - 12, w, 12, 'rgba(24,26,24,0.55)');
  };
}

function transmissionsFacadeDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(77);
    fill(ctx, w, h, '#8d4130');
    const rowH = Math.max(8, h / 26);
    for (let row = 0; row < 27; row++) {
      const y = row * rowH;
      const offset = row % 2 === 0 ? 0 : 16;
      for (let x = -30 + offset; x < w; x += 32) {
        ctx.fillStyle = `rgba(${136 + Math.floor(rnd() * 30)},${58 + Math.floor(rnd() * 20)},${41 + Math.floor(rnd() * 16)},0.6)`;
        ctx.fillRect(x, y, 30, rowH - 1.5);
      }
      rect(ctx, 0, y + rowH - 2, w, 1.4, 'rgba(194,173,145,0.24)');
    }
    // Office annex on the right: cream stucco.
    rect(ctx, w * 0.72, 0, w * 0.28, h, '#d9c6a7');
    rect(ctx, w * 0.72, 0, w * 0.02, h, 'rgba(53,44,34,0.5)');
    for (let x = w * 0.72; x < w; x += 9) {
      ctx.fillStyle = 'rgba(0,0,0,0.035)';
      ctx.fillRect(x, 0, 1.5, h);
    }
    // Garage opening (door geometry overlays this).
    rect(ctx, w * 0.12, h * 0.48, w * 0.34, h * 0.52, '#191b1b');
    hazardStripes(ctx, w * 0.12, h * 0.48, w * 0.34, h * 0.055, '#c89b31', '#211f1c', 14);
    // Windows.
    for (const [wx, wy] of [[0.16, 0.25], [0.33, 0.25], [0.8, 0.2], [0.88, 0.2]] as const) {
      rect(ctx, w * wx, h * wy, w * 0.075, h * 0.13, 'rgba(27,37,39,0.9)');
      rect(ctx, w * wx, h * wy, w * 0.075, h * 0.024, 'rgba(153,206,213,0.3)');
      ctx.strokeStyle = 'rgba(220,207,182,0.65)';
      ctx.lineWidth = 3;
      ctx.strokeRect(w * wx - 3, h * wy - 3, w * 0.075 + 6, h * 0.13 + 6);
    }
    // Graffiti tags on brick.
    ctx.save();
    ctx.globalAlpha = 0.55;
    text(ctx, 'SALT', w * 0.38, h * 0.4, 28, '#e4b640', { font: `900 28px ${FONT_DISPLAY}`, rotate: -0.06 });
    text(ctx, 'DOGS', w * 0.44, h * 0.46, 28, '#e4b640', { font: `900 28px ${FONT_DISPLAY}`, rotate: -0.06 });
    text(ctx, '77', w * 0.62, h * 0.24, 42, 'rgba(235,223,198,0.25)', { font: `900 42px ${FONT_DISPLAY}` });
    ctx.restore();
    rustDrips(ctx, rnd, 0, h * 0.1, w, 18, '#5f3520');
    stains(ctx, rnd, 10, w, h, 'rgba(20,18,15,0.26)');
    rect(ctx, 0, h - 12, w, 12, 'rgba(22,21,19,0.5)');
  };
}

function portAuthorityFacadeDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(1888);
    fill(ctx, w, h, '#e2d3b8');
    // Stucco grain + subtle vertical panels.
    stains(ctx, rnd, 18, w, h, 'rgba(112,86,60,0.08)');
    rect(ctx, 0, h * 0.72, w, h * 0.28, '#c2b295');
    rect(ctx, 0, h * 0.055, w, h * 0.07, '#2e7277');
    rect(ctx, 0, h * 0.125, w, h * 0.012, 'rgba(240,224,193,0.8)');
    // Tall windows, two rows.
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < 6; c++) {
        const cx = w * (0.08 + c * 0.15);
        const cy = h * (row === 0 ? 0.28 : 0.5);
        const ww = w * 0.072;
        const hh = h * 0.13;
        rect(ctx, cx, cy, ww, hh, '#26383b');
        rect(ctx, cx, cy, ww, hh * 0.2, 'rgba(144,205,214,0.28)');
        ctx.strokeStyle = '#f1e4ca';
        ctx.lineWidth = 4;
        ctx.strokeRect(cx, cy, ww, hh);
        ctx.strokeStyle = 'rgba(34,47,48,0.7)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + ww / 2, cy); ctx.lineTo(cx + ww / 2, cy + hh);
        ctx.stroke();
        // Shutters.
        ctx.fillStyle = 'rgba(43,113,118,0.72)';
        ctx.fillRect(cx - ww * 0.2, cy, ww * 0.16, hh);
        ctx.fillRect(cx + ww + ww * 0.04, cy, ww * 0.16, hh);
      }
    }
    // Entrance.
    rect(ctx, w * 0.44, h * 0.72, w * 0.12, h * 0.28, '#2f696d');
    rect(ctx, w * 0.455, h * 0.74, w * 0.042, h * 0.26, 'rgba(232,224,205,0.22)');
    rect(ctx, w * 0.507, h * 0.74, w * 0.042, h * 0.26, 'rgba(232,224,205,0.22)');
    ctx.fillStyle = '#e9dcc2';
    ctx.fillRect(w * 0.42, h * 0.705, w * 0.16, h * 0.022);
    // Decorative diamond + clock.
    ctx.save();
    ctx.translate(w * 0.5, h * 0.2);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = 'rgba(46,114,119,0.7)';
    ctx.fillRect(-14, -14, 28, 28);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.2, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#f4e8d0';
    ctx.fill();
    ctx.strokeStyle = '#2e7277';
    ctx.lineWidth = 4;
    ctx.stroke();
    line(ctx, w * 0.5, h * 0.2, w * 0.5, h * 0.2 - 12, '#223436', 2.5);
    line(ctx, w * 0.5, h * 0.2, w * 0.5 + 9, h * 0.2 + 4, '#223436', 2.5);
    rustDrips(ctx, rnd, 0, h * 0.14, w, 8, '#8a6f4e');
    stains(ctx, rnd, 8, w, h, 'rgba(90,72,52,0.1)');
    rect(ctx, 0, h - 12, w, 12, 'rgba(54,48,40,0.4)');
    text(ctx, 'PUBLIC WHARF · EST. 1888', w * 0.5, h * 0.64, 12, 'rgba(60,76,74,0.55)', { font: `700 12px ${FONT_MONO}` });
  };
}

function dockyardSignDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(77);
    fill(ctx, w, h, '#1e3d42');
    for (let x = 0; x < w; x += 26) {
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.fillRect(x, 0, 12, h);
    }
    ctx.strokeStyle = '#b8872f';
    ctx.lineWidth = Math.max(3, h * 0.045);
    ctx.strokeRect(8, 8, w - 16, h - 16);
    text(ctx, 'DOCKYARD WORKS', w * 0.5, h * 0.44, h * 0.48, '#f1dfb8', {
      font: `900 ${h * 0.48}px ${FONT_DISPLAY}`, stroke: 'rgba(20,25,26,0.6)', strokeWidth: 3,
    });
    text(ctx, 'MARISOL BAY  ·  BERTH 07  ·  EST. 1911', w * 0.5, h * 0.74, h * 0.14, '#d9a63f', {
      font: `700 ${h * 0.14}px ${FONT_MONO}`,
    });
    rustDrips(ctx, rnd, 0, h * 0.1, w, 12, '#b06732');
    stains(ctx, rnd, 5, w, h, 'rgba(10,12,12,0.2)');
    // Rivet dots.
    ctx.fillStyle = 'rgba(231,213,178,0.3)';
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.arc(18 + (i / 8) * (w - 36), h - 18, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
}

function saltlineSignDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(1968);
    fill(ctx, w, h, '#efe0c1');
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,250,236,0.5)');
    g.addColorStop(1, 'rgba(209,187,150,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#266f75';
    ctx.lineWidth = Math.max(3, h * 0.035);
    ctx.strokeRect(6, 6, w - 12, h - 12);
    text(ctx, 'Saltline', w * 0.5, h * 0.38, h * 0.42, '#1d5e64', {
      font: `italic 900 ${h * 0.42}px ${FONT_SERIF}`, stroke: 'rgba(239,224,193,0.6)', strokeWidth: 2,
    });
    text(ctx, 'SUPPLY', w * 0.5, h * 0.66, h * 0.23, '#a06a2d', { font: `900 ${h * 0.23}px ${FONT_DISPLAY}` });
    text(ctx, 'CHANDLERY  ·  PROVISIONS  ·  SINCE 1968', w * 0.5, h * 0.86, h * 0.09, '#537571', {
      font: `700 ${h * 0.09}px ${FONT_MONO}`,
    });
    // Little wave + anchor glyph.
    ctx.strokeStyle = 'rgba(32,111,117,0.6)';
    ctx.lineWidth = Math.max(2, h * 0.025);
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const px = w * 0.08 + (i / 24) * w * 0.14;
      const py = h * 0.82 + Math.sin((i / 24) * Math.PI * 2) * h * 0.035;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    rustDrips(ctx, rnd, 0, 0, w, 10, '#9d6236');
    stains(ctx, rnd, 4, w, h, 'rgba(80,62,40,0.1)');
  };
}

function rustlineSignDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(4141);
    fill(ctx, w, h, '#7c3725');
    for (let x = 0; x < w; x += 18) {
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(x, 0, 2, h);
    }
    ctx.strokeStyle = 'rgba(232,213,181,0.34)';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    text(ctx, 'RUSTLINE', w * 0.5, h * 0.42, h * 0.44, '#eedcb8', {
      font: `900 ${h * 0.44}px ${FONT_DISPLAY}`, stroke: 'rgba(32,26,22,0.5)', strokeWidth: 2,
    });
    text(ctx, 'FABRICATION', w * 0.5, h * 0.67, h * 0.2, '#e0b25d', { font: `900 ${h * 0.2}px ${FONT_DISPLAY}` });
    text(ctx, 'NO JOB TOO RUSTY  ·  BERTH 09', w * 0.5, h * 0.85, h * 0.085, 'rgba(238,223,196,0.7)', {
      font: `700 ${h * 0.085}px ${FONT_MONO}`,
    });
    rustDrips(ctx, rnd, 0, h * 0.08, w, 15, '#4d2a19');
    // Rivets.
    ctx.fillStyle = 'rgba(236,218,188,0.4)';
    for (let i = 0; i < 12; i++) {
      ctx.beginPath();
      ctx.arc(16 + (i / 11) * (w - 32), 13, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    stains(ctx, rnd, 4, w, h, 'rgba(20,16,13,0.18)');
  };
}

function transmissionsSignDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(770);
    fill(ctx, w, h, '#232527');
    ctx.strokeStyle = '#d7a13c';
    ctx.lineWidth = Math.max(3, h * 0.05);
    ctx.strokeRect(7, 7, w - 14, h - 14);
    text(ctx, '77', w * 0.115, h * 0.52, h * 0.82, '#e3b44d', { font: `900 ${h * 0.82}px ${FONT_DISPLAY}` });
    text(ctx, 'TRANSMISSIONS', w * 0.6, h * 0.42, h * 0.33, '#f0e2c4', { font: `900 ${h * 0.33}px ${FONT_DISPLAY}` });
    text(ctx, 'AUTO & MARINE ELECTRIC  ·  ON AIR 101.3', w * 0.6, h * 0.68, h * 0.1, '#8fd0c8', {
      font: `700 ${h * 0.1}px ${FONT_MONO}`,
    });
    // Radio waves.
    ctx.strokeStyle = 'rgba(227,180,77,0.7)';
    ctx.lineWidth = 3;
    for (let r = 18; r <= 46; r += 14) {
      ctx.beginPath();
      ctx.arc(w * 0.115, h * 0.52, r, -0.75, 0.75);
      ctx.stroke();
    }
    rustDrips(ctx, rnd, 0, 4, w, 9, '#8f5b2e');
    stains(ctx, rnd, 4, w, h, 'rgba(0,0,0,0.2)');
  };
}

function portAuthoritySignDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(1888);
    fill(ctx, w, h, '#efe2c6');
    ctx.fillStyle = '#235f65';
    ctx.fillRect(0, 0, w, h * 0.09);
    ctx.fillRect(0, h * 0.91, w, h * 0.09);
    ctx.strokeStyle = '#c39a45';
    ctx.lineWidth = Math.max(3, h * 0.045);
    ctx.strokeRect(9, 9, w - 18, h - 18);
    text(ctx, 'MARISOL BAY', w * 0.5, h * 0.35, h * 0.27, '#1f5e64', { font: `700 ${h * 0.27}px ${FONT_SERIF}` });
    text(ctx, 'PORT AUTHORITY', w * 0.5, h * 0.62, h * 0.29, '#9f412b', { font: `900 ${h * 0.29}px ${FONT_DISPLAY}` });
    text(ctx, 'BERTHS 04 – 09  ·  CUSTOMS  ·  PILOTAGE', w * 0.5, h * 0.82, h * 0.075, '#2d676b', {
      font: `700 ${h * 0.075}px ${FONT_MONO}`,
    });
    // Anchor emblem.
    ctx.save();
    ctx.translate(w * 0.5, h * 0.16);
    ctx.strokeStyle = 'rgba(31,94,100,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -3, 4, 0, Math.PI * 2);
    ctx.stroke();
    line(ctx, 0, 1, 0, 10, 'rgba(31,94,100,0.9)', 2);
    line(ctx, -7, 4, 7, 4, 'rgba(31,94,100,0.9)', 2);
    ctx.beginPath();
    ctx.arc(0, 5, 7, 0.15, Math.PI - 0.15);
    ctx.stroke();
    ctx.restore();
    stains(ctx, rnd, 4, w, h, 'rgba(112,85,50,0.1)');
    rustDrips(ctx, rnd, 0, h * 0.7, w, 4, '#9a6b3a');
  };
}

function kookProofDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(555);
    fill(ctx, w, h, '#f2dfbc');
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(255,237,200,0.8)');
    g.addColorStop(1, 'rgba(225,145,105,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Big faded sun.
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.arc(w * 0.14, h * 0.46, h * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = '#ec8a4f';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(w * 0.14, h * 0.46, h * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = '#f4bb62';
    ctx.fill();
    ctx.restore();
    // Rays.
    ctx.strokeStyle = 'rgba(238,170,92,0.55)';
    ctx.lineWidth = 4;
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(w * 0.14 + Math.cos(a) * h * 0.42, h * 0.46 + Math.sin(a) * h * 0.42);
      ctx.lineTo(w * 0.14 + Math.cos(a) * h * 0.47, h * 0.46 + Math.sin(a) * h * 0.47);
      ctx.stroke();
    }
    // Copy.
    text(ctx, 'KOOK', w * 0.53, h * 0.28, h * 0.28, '#2b5f64', { font: `900 ${h * 0.28}px ${FONT_DISPLAY}`, align: 'left' });
    text(ctx, 'PROOF', w * 0.53, h * 0.5, h * 0.28, '#ce4b37', { font: `900 ${h * 0.28}px ${FONT_DISPLAY}`, align: 'left' });
    text(ctx, 'SUNSCREEN  SPF 77', w * 0.53, h * 0.68, h * 0.12, '#21585d', { font: `700 ${h * 0.12}px ${FONT_MONO}`, align: 'left' });
    text(ctx, 'For the long way home.', w * 0.53, h * 0.8, h * 0.085, 'rgba(42,60,58,0.8)', { font: `italic 700 ${h * 0.085}px ${FONT_SERIF}`, align: 'left' });
    text(ctx, 'MARISOL BAY', w * 0.53, h * 0.9, h * 0.05, 'rgba(42,60,58,0.55)', { font: `700 ${h * 0.05}px ${FONT_MONO}`, align: 'left' });
    // Faded/pushed halftone dots.
    ctx.save();
    ctx.globalAlpha = 0.12;
    for (let y = 0; y < h; y += 10) for (let x = 0; x < w; x += 10) {
      if ((x / 10 + y / 10) % 2 === 0) {
        ctx.fillStyle = '#35585a';
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.restore();
    // Peeling corners.
    ctx.fillStyle = '#d9c8a6';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w * 0.08, 0); ctx.lineTo(0, h * 0.15); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(w, h); ctx.lineTo(w, h * 0.86); ctx.lineTo(w * 0.93, h); ctx.closePath(); ctx.fill();
    rustDrips(ctx, rnd, 0, h * 0.1, w, 10, '#8a5f36');
    stains(ctx, rnd, 5, w, h, 'rgba(112,80,50,0.12)');
  };
}

function muralDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(191);
    fill(ctx, w, h, '#1b4b55');
    // Sky bands.
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#265c68');
    sky.addColorStop(0.42, '#d87355');
    sky.addColorStop(0.68, '#edaa5a');
    sky.addColorStop(1, '#204e58');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    // Sun.
    ctx.beginPath();
    ctx.arc(w * 0.66, h * 0.4, h * 0.23, 0, Math.PI * 2);
    ctx.fillStyle = '#f6c569';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(w * 0.66, h * 0.4, h * 0.34, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(246,197,105,0.28)';
    ctx.lineWidth = h * 0.02;
    ctx.stroke();
    // Waves.
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const px = (i / 72) * w;
        const py = h * (0.58 + k * 0.085) + Math.sin((i / 72) * Math.PI * 4 + k * 0.7) * h * (0.035 + k * 0.006);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = k % 2 === 0 ? 'rgba(143,208,200,0.62)' : 'rgba(24,77,86,0.7)';
      ctx.lineWidth = h * (0.014 + k * 0.002);
      ctx.stroke();
    }
    // Crane silhouette.
    ctx.strokeStyle = 'rgba(21,34,38,0.9)';
    ctx.lineWidth = h * 0.014;
    ctx.beginPath();
    ctx.moveTo(w * 0.1, h * 0.72); ctx.lineTo(w * 0.1, h * 0.22);
    ctx.moveTo(w * 0.035, h * 0.34); ctx.lineTo(w * 0.3, h * 0.28);
    ctx.moveTo(w * 0.22, h * 0.3); ctx.lineTo(w * 0.22, h * 0.5);
    ctx.stroke();
    ctx.fillStyle = 'rgba(21,34,38,0.9)';
    ctx.fillRect(w * 0.2, h * 0.5, w * 0.04, h * 0.05);
    // Birds.
    for (const [bx, by] of [[0.3, 0.18], [0.36, 0.22], [0.82, 0.2]] as const) {
      ctx.strokeStyle = 'rgba(23,37,40,0.62)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w * bx - 9, h * by); ctx.quadraticCurveTo(w * bx - 4, h * by - 5, w * bx, h * by);
      ctx.quadraticCurveTo(w * bx + 4, h * by - 5, w * bx + 9, h * by);
      ctx.stroke();
    }
    // Giant hand lettering.
    ctx.save();
    ctx.translate(w * 0.5, h * 0.78);
    ctx.rotate(-0.025);
    text(ctx, 'LOW TIDE', 0, 0, h * 0.26, '#f1dfbb', {
      font: `italic 900 ${h * 0.26}px ${FONT_SERIF}`, stroke: 'rgba(23,42,44,0.7)', strokeWidth: h * 0.025,
    });
    ctx.restore();
    text(ctx, 'MARISOL BAY', w * 0.5, h * 0.93, h * 0.075, 'rgba(240,225,196,0.82)', {
      font: `700 ${h * 0.075}px ${FONT_MONO}`,
    });
    // Tags.
    text(ctx, 'SALT DOGS', w * 0.16, h * 0.84, h * 0.1, '#e2b54b', { font: `900 ${h * 0.1}px ${FONT_DISPLAY}`, rotate: -0.08 });
    text(ctx, 'KEEP THE BAY WEIRD', w * 0.85, h * 0.93, h * 0.045, 'rgba(230,210,178,0.6)', { font: `700 ${h * 0.045}px ${FONT_MONO}`, rotate: 0.02 });
    // Wear.
    rustDrips(ctx, rnd, 0, h * 0.2, w, 22, '#5b3a26');
    stains(ctx, rnd, 12, w, h, 'rgba(12,13,12,0.2)');
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = 'rgba(20,25,25,0.16)';
      ctx.fillRect(rnd() * w, rnd() * h, 20 + rnd() * 70, 8 + rnd() * 24);
    }
    // Edge frame.
    ctx.strokeStyle = 'rgba(240,224,194,0.25)';
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, w - 10, h - 10);
  };
}

function backlotDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(909);
    fill(ctx, w, h, '#1f4e55');
    rect(ctx, 0, h * 0.78, w, h * 0.22, '#17383d');
    // Bubble SALT DOGS.
    ctx.save();
    ctx.translate(w * 0.4, h * 0.44);
    ctx.rotate(-0.05);
    text(ctx, 'SALT', 0, 0, h * 0.32, '#f2d77f', { font: `900 ${h * 0.32}px ${FONT_DISPLAY}`, stroke: '#171f21', strokeWidth: h * 0.024 });
    text(ctx, 'DOGS', 0, h * 0.27, h * 0.32, '#ee8a55', { font: `900 ${h * 0.32}px ${FONT_DISPLAY}`, stroke: '#171f21', strokeWidth: h * 0.024 });
    ctx.restore();
    // Wave tag.
    ctx.strokeStyle = 'rgba(143,208,200,0.8)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i <= 30; i++) {
      const px = w * 0.62 + (i / 30) * w * 0.33;
      const py = h * 0.34 + Math.sin((i / 30) * Math.PI * 4) * h * 0.05;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    text(ctx, 'KEEP THE BAY WEIRD', w * 0.5, h * 0.82, h * 0.09, '#f2e3c4', { font: `900 ${h * 0.09}px ${FONT_DISPLAY}` });
    text(ctx, 'WOBBLE  ·  77  ·  GRIP TAPE', w * 0.5, h * 0.92, h * 0.045, '#b9d8cf', { font: `700 ${h * 0.045}px ${FONT_MONO}` });
    // Door shape.
    ctx.strokeStyle = 'rgba(10,15,16,0.6)';
    ctx.lineWidth = 8;
    ctx.strokeRect(w * 0.06, h * 0.3, w * 0.14, h * 0.55);
    rustDrips(ctx, rnd, 0, 0, w, 16, '#8b5130');
    stains(ctx, rnd, 8, w, h, 'rgba(8,12,12,0.24)');
  };
}

function rustTagDraw(): TextureDraw {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    text(ctx, 'RUST', w * 0.5, h * 0.38, h * 0.44, 'rgba(226,90,58,0.9)', { font: `900 ${h * 0.44}px ${FONT_DISPLAY}`, rotate: -0.05 });
    text(ctx, 'NEVER SLEEPS', w * 0.5, h * 0.68, h * 0.16, 'rgba(232,196,88,0.82)', { font: `700 ${h * 0.16}px ${FONT_MONO}`, rotate: -0.03 });
    const rnd = localRng(13);
    rustDrips(ctx, rnd, 0, h * 0.1, w, 9, '#5b2f1d');
  };
}

function manifestDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#222426');
    rect(ctx, 10, 10, w - 20, h - 20, '#e7d8b9');
    rect(ctx, 10, 10, w - 20, 44, '#1f4f55');
    text(ctx, 'SHIPPING MANIFEST', w / 2, 33, 19, '#f2e5c8', { font: `900 19px ${FONT_DISPLAY}` });
    text(ctx, 'BERTH 07 · MARISOL BAY', w / 2, 56, 11, 'rgba(31,79,85,0.8)', { font: `700 11px ${FONT_MONO}` });
    const rows: [string, string][] = [
      ['RUSTLINE FAB.', '04'],
      ['LOW TIDE CO.', '12'],
      ['KITE CARGO', '09'],
      ['77 TRANSMISSIONS', '03'],
      ['GRIPTAPE WAX', '31'],
      ['SALT / PLY / WAX', '—'],
    ];
    rows.forEach(([name, qty], i) => {
      const y = 88 + i * 28;
      text(ctx, name, 26, y, 12, 'rgba(31,45,44,0.85)', { font: `700 12px ${FONT_MONO}`, align: 'left' });
      text(ctx, qty, w - 30, y, 12, 'rgba(31,45,44,0.85)', { font: `700 12px ${FONT_MONO}`, align: 'right' });
      line(ctx, 24, y + 9, w - 24, y + 9, 'rgba(52,78,76,0.25)', 1);
    });
    hazardStripes(ctx, 18, h - 54, w - 36, 16, '#d3a43c', '#2a2723', 9);
    text(ctx, 'NO DIVING · NO SLEEPING · NO EXCUSES', w / 2, h - 26, 9, 'rgba(36,55,53,0.7)', { font: `700 9px ${FONT_MONO}` });
    // Pins.
    ctx.fillStyle = '#9c4d36';
    for (const [px, py] of [[20, 20], [w - 20, 20], [20, h - 20], [w - 20, h - 20]] as const) {
      ctx.beginPath(); ctx.arc(px, py, 3.5, 0, Math.PI * 2); ctx.fill();
    }
  };
}

function craneWarningDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#d9a32f');
    ctx.strokeStyle = '#1c1a18';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    // Warning triangle.
    ctx.fillStyle = '#201d1a';
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 14);
    ctx.lineTo(w * 0.72, 66);
    ctx.lineTo(w * 0.28, 66);
    ctx.closePath();
    ctx.fill();
    text(ctx, '!', w * 0.5, 48, 40, '#f0d796', { font: `900 40px ${FONT_DISPLAY}` });
    text(ctx, 'DANGER', w * 0.5, 94, 31, '#211e1b', { font: `900 31px ${FONT_DISPLAY}` });
    text(ctx, 'OVERHEAD CRANE', w * 0.5, 122, 17, '#211e1b', { font: `900 17px ${FONT_DISPLAY}` });
    text(ctx, 'HARD HAT AREA', w * 0.5, 144, 12, 'rgba(33,30,27,0.8)', { font: `700 12px ${FONT_MONO}` });
    hazardStripes(ctx, 10, h - 26, w - 20, 16, '#221f1c', '#e8c16d', 14);
    stains(ctx, localRng(9), 3, w, h, 'rgba(20,17,14,0.14)');
  };
}

function gateNoticeDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#efe3c8');
    ctx.strokeStyle = '#2a5f64';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    text(ctx, 'NOTICE', w * 0.5, 30, 24, '#8b3d2d', { font: `900 24px ${FONT_DISPLAY}` });
    line(ctx, 24, 47, w - 24, 47, 'rgba(43,80,82,0.5)', 2);
    const lines = ['AUTHORIZED VEHICLES ONLY', 'KEEP GATE CLEAR', 'MAX 10 KM/H', 'WATCH FOR FORKLIFTS'];
    lines.forEach((l, i) => text(ctx, l, w * 0.5, 76 + i * 30, 16, 'rgba(33,52,52,0.9)', { font: `700 16px ${FONT_MONO}` }));
    hazardStripes(ctx, 20, h - 40, w - 40, 18, '#d9a42c', '#26221f', 10);
    stains(ctx, localRng(23), 2, w, h, 'rgba(90,70,44,0.1)');
  };
}

function gapDecalDraw(): TextureDraw {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    hazardStripes(ctx, 4, h - 26, w - 8, 20, 'rgba(217,164,44,0.9)', 'rgba(28,26,23,0.9)', 12);
    text(ctx, 'GAP', w * 0.35, h * 0.42, 56, 'rgba(240,226,193,0.9)', { font: `900 56px ${FONT_DISPLAY}`, stroke: 'rgba(27,34,34,0.8)', strokeWidth: 4 });
    ctx.fillStyle = 'rgba(240,226,193,0.9)';
    for (let i = 0; i < 2; i++) {
      const x = w * 0.68 + i * 30;
      ctx.beginPath();
      ctx.moveTo(x, h * 0.24);
      ctx.lineTo(x + 34, h * 0.42);
      ctx.lineTo(x, h * 0.6);
      ctx.lineTo(x + 12, h * 0.42);
      ctx.closePath();
      ctx.fill();
    }
  };
}

function windowStripDraw(): TextureDraw {
  return (ctx, w, h) => {
    fill(ctx, w, h, '#24424a');
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(150,211,219,0.54)');
    g.addColorStop(0.5, 'rgba(67,121,130,0.2)');
    g.addColorStop(1, 'rgba(27,55,61,0.1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(18,24,26,0.85)';
    for (let x = 0; x < w; x += w / 4) ctx.fillRect(x, 0, 3, h);
    ctx.fillRect(0, h * 0.48, w, 3);
    ctx.fillStyle = 'rgba(238,232,211,0.16)';
    ctx.fillRect(0, 0, w, 3);
  };
}

function treadPlateDraw(): TextureDraw {
  return (ctx, w, h) => {
    const rnd = localRng(31415);
    fill(ctx, w, h, '#8b9294');
    // Diamond plate pattern.
    ctx.save();
    ctx.globalAlpha = 0.38;
    ctx.strokeStyle = '#3b4144';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    const step = 26;
    for (let y = -h; y < h * 2; y += step * 0.6) {
      for (let x = -step; x < w + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + step * 0.52, y + step * 0.16);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + step * 0.26, y + step * 0.3);
        ctx.lineTo(x + step * 0.78, y + step * 0.46);
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let x = 0; x < w; x += step) ctx.fillRect(x, 0, 2, h);
    // Wear, rust and grime.
    rustDrips(ctx, rnd, 0, h * 0.1, w, 7, '#6a4326');
    stains(ctx, rnd, 5, w, h, 'rgba(26,27,26,0.2)');
    ctx.strokeStyle = 'rgba(36,40,42,0.5)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  };
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export function buildIndustrialDistrict(): DistrictBuild {
  const kit = new DistrictKit('industrial', 'Dockyard Works');
  const root = kit.root;
  root.name = 'district:industrial';

  // Shared district-local materials.
  const hazardMat = textureMaterial(hazardDraw(), 128, 64, { fallback: '#c99a35', repeat: [3, 1] });
  const chainMat = textureMaterial(chainlinkDraw(), 128, 128, {
    transparent: true, side: THREE.DoubleSide, fallback: '#798184', alphaTest: 0.35, repeat: [2, 1],
  });
  const grateMat = textureMaterial(grateDraw(), 128, 64, { fallback: '#34383b', repeat: [1, 1] });
  const doorMat = textureMaterial(rollupDoorDraw(), 256, 320, { fallback: '#6c7173', roughness: 0.55, metalness: 0.45 });
  const containerDoorMat = textureMaterial(containerDoorDraw(), 256, 320, { fallback: '#7a4a31', roughness: 0.62, metalness: 0.32 });
  const windowMat = textureMaterial(windowStripDraw(), 256, 128, { fallback: '#79aeb8', roughness: 0.25, metalness: 0.2 });
  const treadMat = textureMaterial(treadPlateDraw(), 256, 256, {
    fallback: '#6d7376', repeat: [4, 2], roughness: 0.48, metalness: 0.55,
  });

  // Source arrays for instanced detail meshes, built once at the end.
  const fencePosts: BoxInstance[] = [];
  const fenceRailBars: BoxInstance[] = [];
  const fencePanels: PlaneInstance[] = [];
  const railPostParts: CylInstance[] = [];
  const railBasePlates: BoxInstance[] = [];
  const pipeSupportBoxes: BoxInstance[] = [];
  const propsPallets: BoxInstance[] = [];
  const propsCrates: BoxInstance[] = [];
  const propsBarrels: CylInstance[] = [];
  const propsCones: BoxInstance[] = [];
  const propsPipes: CylInstance[] = [];
  const tireInstances: CylInstance[] = [];
  const bollardInstances: CylInstance[] = [];
  const wheelInstances: CylInstance[] = [];
  const lampPoles: CylInstance[] = [];
  const lampArms: BoxInstance[] = [];
  const lampHeads: BoxInstance[] = [];
  const pipeVentInstances: CylInstance[] = [];
  const acInstances: BoxInstance[] = [];
  const grateInstances: PlaneInstance[] = [];
  const containerRibs: BoxInstance[] = [];
  const containerCastings: BoxInstance[] = [];
  const containerDoors: PlaneInstance[] = [];
  const containerLabels: { w: number; h: number; x: number; y: number; z: number; rotY: number; mat: THREE.Material }[] = [];

  // ---- ground -------------------------------------------------------------
  // Tile the shared cracked-asphalt maps at yard scale (a 90 m plane with the
  // default [2,2] repeat stretches each patch across tens of metres).
  const apronBase = materials.asphaltCracked as THREE.MeshStandardMaterial;
  const apronMat = apronBase.clone();
  for (const key of ['map', 'bumpMap'] as const) {
    const tex = apronBase[key];
    if (tex) {
      const tiled = tex.clone();
      tiled.repeat.set(16, 15);
      tiled.needsUpdate = true;
      apronMat[key] = tiled;
    }
  }
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(90, 86), apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.012, 0);
  apron.receiveShadow = true;
  apron.name = 'ground:asphalt';
  root.add(apron);

  const avenueMat = textureMaterial(groundAvenueDraw(), 1536, 256, { transparent: true, fallback: '#505050' });
  const southGroundMat = textureMaterial(groundSouthDraw(), 1024, 384, { transparent: true, fallback: '#505050' });
  const northGroundMat = textureMaterial(groundNorthDraw(), 1536, 476, { transparent: true, fallback: '#505050' });

  const avenuePaint = new THREE.Mesh(new THREE.PlaneGeometry(84, 14), avenueMat);
  avenuePaint.rotation.x = -Math.PI / 2;
  avenuePaint.position.set(0, 0.017, 0);
  avenuePaint.receiveShadow = true;
  avenuePaint.name = 'ground:avenue-paint';
  root.add(avenuePaint);

  const southPaint = new THREE.Mesh(new THREE.PlaneGeometry(53, 19.5), southGroundMat);
  southPaint.rotation.x = -Math.PI / 2;
  southPaint.position.set(0.5, 0.0165, 16.25);
  southPaint.receiveShadow = true;
  southPaint.name = 'ground:south-yard-paint';
  root.add(southPaint);

  const northPaint = new THREE.Mesh(new THREE.PlaneGeometry(79, 24.5), northGroundMat);
  northPaint.rotation.x = -Math.PI / 2;
  northPaint.position.set(-2.5, 0.016, -18.75);
  northPaint.receiveShadow = true;
  northPaint.name = 'ground:north-apron-paint';
  root.add(northPaint);

  // Concrete aprons along the loading docks.
  addBoxVisual(root, 15, 0.03, 2.2, materials.concreteDark as THREE.Material, -24.75, 0.012, -21.2, 0, 0, 0, 'ground:dock-apron-a');
  addBoxVisual(root, 14, 0.03, 2.0, materials.concreteDark as THREE.Material, 2, 0.012, -21.3, 0, 0, 0, 'ground:dock-apron-b');

  // Drainage grates as shallow textured planes.
  for (const [gx, gz, gw, gd, rot] of [
    [-14.0, 0.4, 2.4, 0.7, 0],
    [6.5, -3.5, 2.2, 0.65, 0],
    [25.0, 2.2, 2.4, 0.7, 0],
    [-23.7, 13.4, 0.7, 2.2, 0],
    [16.0, 15.5, 1.8, 0.55, 0],
    [23.5, 21.0, 0.55, 2.0, 0],
    [-14.0, -8.0, 2.3, 0.65, 0],
    [3.0, -20.4, 2.4, 0.65, 0],
    [24.0, -17.8, 0.65, 2.1, 0],
    [31.0, -12.3, 0.6, 2.0, 0],
  ] as const) {
    grateInstances.push({ w: gw, h: gd, x: gx, y: 0.022, z: gz, rotX: -Math.PI / 2, rotY: rot });
  }
  // Drain grate strip under the catwalk gap / shortcut.
  for (let i = 0; i < 3; i++) {
    grateInstances.push({ w: 1.35, h: 0.9, x: 17.2 + i * 1.55, y: 0.022, z: -25.0, rotX: -Math.PI / 2, rotY: 0 });
  }
  buildPlaneInstances(root, grateInstances, grateMat, 'ground:grates');

  // ---- perimeter fences + west gate --------------------------------------
  function addFence(x1: number, z1: number, x2: number, z2: number, label: string): void {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) return;
    const yaw = Math.atan2(dx, dz);
    const cx = (x1 + x2) / 2;
    const cz = (z1 + z2) / 2;
    const fenceId = `fence:${label}`;
    kit.colliders.push({
      id: `${fenceId}:col`,
      shape: 'cuboid',
      surface: 'metal',
      position: { x: cx, y: 1.3, z: cz },
      rotation: quatY(yaw),
      halfExtents: { x: 0.07, y: 1.3, z: len / 2 },
      tag: 'boundary',
    });
    const posts = Math.max(2, Math.round(len / 3.0) + 1);
    const panelYaw = Math.atan2(-dz, dx);
    for (let i = 0; i < posts; i++) {
      const t = i / (posts - 1);
      fencePosts.push({ w: 0.09, h: 2.6, d: 0.09, x: x1 + dx * t, y: 0, z: z1 + dz * t });
      if (i < posts - 1) {
        const t2 = (i + 1) / (posts - 1);
        const px = x1 + dx * (t + t2) * 0.5;
        const pz = z1 + dz * (t + t2) * 0.5;
        const segLen = (len / (posts - 1)) - 0.12;
        fencePanels.push({ w: segLen, h: 2.25, x: px, y: 1.18, z: pz, rotY: panelYaw });
        fenceRailBars.push({ w: 0.05, h: 0.05, d: segLen, x: px, y: 2.5, z: pz, rotY: yaw });
        fenceRailBars.push({ w: 0.04, h: 0.04, d: segLen, x: px, y: 1.9, z: pz, rotY: yaw });
      }
    }
  }

  addFence(-42, -41, -42, -8.2, 'west-north');
  addFence(-42, 8.2, -42, 41, 'west-south');
  addFence(-42, -41.2, 12, -41.2, 'north-west');
  addFence(12, -41.2, 42, -41.2, 'north-east');
  addFence(42, -41.2, 42, 41, 'east');
  addFence(-42, 41, 42, 41, 'south');

  // West gate: two steel pillars + overhead sign beam, clear z in [-7, 7].
  kit.box({
    id: 'gate:pillar:n', w: 1.1, h: 8.4, d: 1.1, x: -41.4, y: 0, z: -7.6,
    material: 'steelDark', surface: 'metal', tag: 'arch',
    obstacle: { type: 'gate', label: 'West gate pillar', difficulty: 1, tags: ['gate', 'structure'] },
  });
  kit.box({
    id: 'gate:pillar:s', w: 1.1, h: 8.4, d: 1.1, x: -41.4, y: 0, z: 7.6,
    material: 'steelDark', surface: 'metal', tag: 'arch',
    obstacle: { type: 'gate', label: 'West gate pillar', difficulty: 1, tags: ['gate', 'structure'] },
  });
  kit.box({
    id: 'gate:beam', w: 1.1, h: 1.2, d: 16.4, x: -41.4, centerY: 9.0, z: 0,
    material: 'steelDark', surface: 'metal', tag: 'arch', collide: true,
  });
  addBoxVisual(root, 1.16, 1.25, 1.16, hazardMat, -41.4, 0, -7.6, 0, 0, 0, 'gate:pillar:n:hazard');
  addBoxVisual(root, 1.16, 1.25, 1.16, hazardMat, -41.4, 0, 7.6, 0, 0, 0, 'gate:pillar:s:hazard');

  const dockyardSignMat = textureMaterial(dockyardSignDraw(), 1024, 128, {
    fallback: '#1e3d42', roughness: 0.55, metalness: 0.3, emissive: 0.22,
  });
  addPlane(root, 13, 1.5, dockyardSignMat, -40.82, 9.01, 0, Math.PI / 2, 0, 'sign:gate:inner');
  addPlane(root, 13, 1.5, dockyardSignMat, -41.98, 9.01, 0, -Math.PI / 2, 0, 'sign:gate:outer');
  const gateLight = new THREE.PointLight('#ffc986', 15, 19, 2);
  gateLight.position.set(-40.6, 7.7, 0);
  gateLight.castShadow = false;
  gateLight.name = 'light:gate';
  root.add(gateLight);

  // ---- warehouse row ------------------------------------------------------
  const brickFacadeMat = textureMaterial(dockyardFacadeDraw(), 1024, 472, { fallback: '#8a3e2d' });
  const saltlineFacadeMat = textureMaterial(saltlineFacadeDraw(), 1024, 401, { fallback: '#cfc4ad' });
  const rustlineNFacadeMat = textureMaterial(rustlineFacadeDraw(false), 1024, 640, { fallback: '#2b7278' });
  const rustlineEFacadeMat = textureMaterial(rustlineFacadeDraw(true), 1024, 394, { fallback: '#2b7278' });
  const transmissionsFacadeMat = textureMaterial(transmissionsFacadeDraw(), 1024, 512, { fallback: '#8d4130' });
  const portFacadeMat = textureMaterial(portAuthorityFacadeDraw(), 1024, 458, { fallback: '#e2d3b8' });

  // Brick warehouse (Dockyard Works).
  kit.box({
    id: 'bldg:brick', w: 25, h: 11.5, d: 13.5, x: -27.5, y: 0, z: -34.25,
    material: 'brick', surface: 'brick', tag: 'building',
    obstacle: { type: 'building', label: 'Dockyard Works brick warehouse', difficulty: 1, tags: ['warehouse', 'icon'] },
  });
  addPlane(root, 25, 11.5, brickFacadeMat, -27.5, 5.75, -27.46, 0, 0, 'facade:brick');
  // Sawtooth roof silhouette.
  const sawTeeth: BoxInstance[] = [];
  for (let i = 0; i < 4; i++) {
    const x0 = -40 + i * 6.25;
    sawTeeth.push({
      w: 6.35, h: 0.14, d: 13.55, x: x0 + 3.13, y: 12.2, z: -34.25,
      rotZ: Math.atan2(1.5, 6.25),
    });
  }
  buildBoxInstances(root, sawTeeth, materials.steelDark as THREE.Material, 'roof:brick:sawtooth');
  const sawGlass: BoxInstance[] = [];
  for (let i = 0; i < 4; i++) {
    sawGlass.push({ w: 0.55, h: 0.3, d: 12.8, x: -40 + i * 6.25 + 5.5, y: 12.86, z: -34.25, rotZ: -0.1 });
  }
  buildBoxInstances(root, sawGlass, materials.glass as THREE.Material, 'roof:brick:northlight', { shadow: false });
  addBoxVisual(root, 25.2, 0.6, 0.45, materials.brickWarm as THREE.Material, -27.5, 11.25, -27.35, 0, 0, 0, 'roof:brick:cornice');
  // Facade catwalk + exterior pipe run (visual, high above the dock).
  addBoxVisual(root, 12.5, 0.14, 1.0, materials.steelDark as THREE.Material, -29.0, 5.5, -27.05, 0, 0, 0, 'brick:catwalk:deck');
  addBoxVisual(root, 12.5, 0.05, 0.05, materials.brushedSteel as THREE.Material, -29.0, 6.45, -26.62, 0, 0, 0, 'brick:catwalk:rail');
  addBoxVisual(root, 12.5, 0.04, 0.04, materials.brushedSteel as THREE.Material, -29.0, 6.0, -26.62, 0, 0, 0, 'brick:catwalk:midrail');
  for (let i = 0; i < 7; i++) {
    pipeVentInstances.push({ r: 0.035, h: 0.95, x: -35.0 + i * 2.0, y: 5.95, z: -26.6 });
  }
  for (const bx of [-35.0, -29.0, -23.0]) {
    addBoxVisual(root, 0.08, 0.08, 1.5, materials.steelDark as THREE.Material, bx, 4.85, -27.28, 0, 0.72, 0, 'brick:catwalk:brace');
  }

  // Saltline Supply shed.
  kit.box({
    id: 'bldg:saltline', w: 23, h: 9, d: 13.5, x: 0.5, y: 0, z: -34.25,
    material: 'paintedMetal', surface: 'metal', tag: 'building',
    obstacle: { type: 'building', label: 'Saltline Supply warehouse', difficulty: 1, tags: ['warehouse', 'port'] },
  });
  addPlane(root, 23, 9, saltlineFacadeMat, 0.5, 4.5, -27.46, 0, 0, 'facade:saltline');
  addBoxVisual(root, 23, 1.15, 3.0, materials.cream as THREE.Material, 0.5, 9.0, -33.5, 0, 0, 0, 'roof:saltline:clerestory');
  addPlane(root, 20.5, 0.62, windowMat, 0.5, 9.58, -31.97, 0, 0, 'roof:saltline:clerestory-glass');
  for (let i = 0; i < 4; i++) {
    pipeVentInstances.push({ r: 0.24, h: 0.7, x: 7.8 - i * 0.55, y: 9.35, z: -38.5 + i * 0.6 });
  }

  // 77 Transmissions workshop + annex.
  kit.box({
    id: 'bldg:77', w: 14, h: 7, d: 10, x: 34, y: 0, z: -36,
    material: 'brick', surface: 'brick', tag: 'building',
    obstacle: { type: 'building', label: '77 Transmissions garage', difficulty: 1, tags: ['workshop', 'icon'] },
  });
  addPlane(root, 14, 7, transmissionsFacadeMat, 34, 3.5, -30.96, 0, 0, 'facade:77-south');
  addPlane(root, 10, 7, transmissionsFacadeMat, 26.96, 3.5, -36, -Math.PI / 2, 0, 'facade:77-west');
  // Cream office annex volume.
  addBoxVisual(root, 5.2, 8.4, 10.04, materials.cream as THREE.Material, 38.4, 0, -36, 0, 0, 0, 'bldg:77:annex');
  addBoxVisual(root, 5.2, 0.35, 10.2, materials.teal as THREE.Material, 38.4, 8.4, -36, 0, 0, 0, 'bldg:77:annex-parapet');
  // Fire escape + landing on the back (west) wall.
  const escapeZ = -36.2;
  const escapeSteps: BoxInstance[] = [];
  for (let i = 0; i < 9; i++) {
    const top = 0.36 * (i + 1);
    const z = escapeZ + 2.1 - i * 0.46;
    escapeSteps.push({ w: 0.95, h: top, d: 0.46, x: 26.45, y: 0, z });
    // Solid, climbable steps (each box rises from the ground to its tread).
    kit.colliders.push({
      id: `bldg:77:fire-escape-step:${i}:col`,
      shape: 'cuboid', surface: 'metal',
      position: { x: 26.45, y: top / 2, z },
      halfExtents: { x: 0.475, y: top / 2, z: 0.23 },
      tag: 'structure',
    });
  }
  buildBoxInstances(root, escapeSteps, materials.steelDark as THREE.Material, 'bldg:77:fire-escape-steps');
  addBoxVisual(root, 0.95, 0.12, 1.6, materials.steelDark as THREE.Material, 26.45, 3.35, escapeZ - 2.1, 0, 0, 0, 'bldg:77:fire-escape-landing');
  addBoxVisual(root, 0.05, 1.0, 0.05, materials.brushedSteel as THREE.Material, 26.05, 3.45, escapeZ - 2.85, 0, 0, 0, 'bldg:77:fire-escape-rail1');
  addBoxVisual(root, 0.05, 1.0, 0.05, materials.brushedSteel as THREE.Material, 26.85, 3.45, escapeZ - 2.85, 0, 0, 0, 'bldg:77:fire-escape-rail2');
  for (const rx of [26.05, 26.85]) {
    kit.colliders.push({
      id: `bldg:77:fire-escape-rail:${rx}:col`,
      shape: 'cuboid', surface: 'metal',
      position: { x: rx, y: 3.95, z: escapeZ - 2.85 },
      halfExtents: { x: 0.025, y: 0.5, z: 0.025 },
      tag: 'structure',
    });
  }
  kit.colliders.push({
    id: 'bldg:77:fire-escape-landing:col',
    shape: 'cuboid', surface: 'metal',
    position: { x: 26.48, y: 3.41, z: escapeZ - 2.1 },
    rotation: quatY(0),
    halfExtents: { x: 0.48, y: 0.06, z: 0.8 },
    tag: 'structure',
  });
  // Door on the landing.
  addPlane(root, 0.95, 2.0, materials.black as THREE.Material, 26.94, 4.47, escapeZ - 2.1, -Math.PI / 2, 0, 'bldg:77:fire-escape-door');

  // Rustline Fabrication (corrugated teal/cream shed).
  kit.box({
    id: 'bldg:rustline', w: 16, h: 10, d: 26, x: -33, y: 0, z: 27,
    material: 'teal', surface: 'metal', tag: 'building',
    obstacle: { type: 'building', label: 'Rustline Fabrication shed', difficulty: 1, tags: ['workshop'] },
  });
  addPlane(root, 16, 10, rustlineNFacadeMat, -33, 5, 13.96, Math.PI, 0, 'facade:rustline-north');
  addPlane(root, 26, 10, rustlineEFacadeMat, -24.96, 5, 27, Math.PI / 2, 0, 'facade:rustline-east');
  // Gable roof silhouette.
  const rustRoof: BoxInstance[] = [
    { w: 8.7, h: 0.18, d: 26.3, x: -37.1, y: 10.0, z: 27, rotZ: -0.24 },
    { w: 8.7, h: 0.18, d: 26.3, x: -28.9, y: 10.0, z: 27, rotZ: 0.24 },
  ];
  buildBoxInstances(root, rustRoof, materials.rust as THREE.Material, 'roof:rustline:gable');
  addBoxVisual(root, 0.4, 0.18, 26.4, materials.steel as THREE.Material, -33, 10.92, 27, 0, 0, 0, 'roof:rustline:ridge');
  // Loading plate on the east side.
  kit.box({
    id: 'rustline:plate', w: 2.7, h: 0.16, d: 4.5, x: -23.65, y: 0, z: 31.75,
    material: 'concreteDark', surface: 'concrete', tag: 'obstacle',
    obstacle: { type: 'loading-plate', label: 'Rustline loading plate', difficulty: 1, tags: ['plate', 'manual'] },
  });
  addBoxVisual(root, 2.72, 0.03, 4.52, hazardMat, -23.65, 0.16, 31.75, 0, 0, 0, 'rustline:plate-hazard');

  // Marisol Bay Port Authority (office annex).
  kit.box({
    id: 'bldg:port', w: 19, h: 8.5, d: 14, x: 31.5, y: 0, z: 33,
    material: 'cream', surface: 'concrete', tag: 'building',
    obstacle: { type: 'building', label: 'Marisol Bay Port Authority', difficulty: 1, tags: ['office', 'icon'] },
  });
  addPlane(root, 19, 8.5, portFacadeMat, 31.5, 4.25, 25.96, Math.PI, 0, 'facade:port');
  // Entrance canopy + pillars.
  addBoxVisual(root, 4.6, 0.28, 1.8, materials.teal as THREE.Material, 30.0, 3.5, 25.2, 0, 0, 0, 'port:canopy');
  kit.box({
    id: 'port:pillar:w', w: 0.36, h: 3.5, d: 0.36, x: 28.1, y: 0, z: 25.2,
    material: 'cream', surface: 'concrete', tag: 'structure',
  });
  kit.box({
    id: 'port:pillar:e', w: 0.36, h: 3.5, d: 0.36, x: 31.9, y: 0, z: 25.2,
    material: 'cream', surface: 'concrete', tag: 'structure',
  });
  // Cupola / flagpole.
  addBoxVisual(root, 4.0, 2.2, 3.2, materials.cream as THREE.Material, 36.0, 8.5, 36.5, 0, 0, 0, 'port:penthouse');
  const flagPole = new THREE.Mesh(UNIT_CYL, materials.brushedSteel as THREE.Material);
  flagPole.scale.set(0.06, 8.0, 0.06);
  flagPole.position.set(36.0, 12.5, 36.5);
  flagPole.castShadow = true;
  flagPole.name = 'port:flagpole';
  root.add(flagPole);
  const flag = addPlane(root, 2.1, 1.4, materials.teal as THREE.Material, 37.15, 15.8, 36.5, 0, 0, 'port:flag');
  flag.castShadow = true;

  // ---- rooftop dressing ---------------------------------------------------
  // Water tank on the brick warehouse (sits on the sawtooth high side).
  const tankBaseY = 12.7;
  addBoxVisual(root, 3.4, 0.22, 3.4, materials.steelDark as THREE.Material, -17.0, tankBaseY - 0.22, -35.0, 0, 0, 0, 'tank:platform');
  const tank = new THREE.Mesh(UNIT_CYL, materials.rust as THREE.Material);
  tank.scale.set(1.35, 2.2, 1.35);
  tank.position.set(-17.0, tankBaseY + 2.1, -35.0);
  tank.castShadow = true;
  tank.name = 'tank:body';
  root.add(tank);
  const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.8, 10), materials.rust as THREE.Material);
  tankRoof.position.set(-17.0, tankBaseY + 3.6, -35.0);
  tankRoof.castShadow = true;
  tankRoof.name = 'tank:roof';
  root.add(tankRoof);
  for (const [lx, lz] of [[-18.0, -36.0], [-16.0, -36.0], [-18.0, -34.0], [-16.0, -34.0]] as const) {
    const leg = new THREE.Mesh(UNIT_CYL, materials.steelDark as THREE.Material);
    leg.scale.set(0.07, 0.95, 0.07);
    leg.position.set(lx, tankBaseY + 0.475, lz);
    leg.castShadow = true;
    root.add(leg);
  }
  // Wall-mounted AC units + one rooftop unit.
  for (const [ax, ay, az] of [
    [-31.5, 8.4, -27.18], [-21.8, 8.55, -27.18], [7.6, 6.6, -27.18],
    [-25.7, 6.2, 13.68], [38.0, 5.9, 25.68], [34.0, 7.0, -35.5],
  ] as const) {
    acInstances.push({ w: 1.1, h: 0.72, d: 0.6, x: ax, y: ay, z: az });
  }
  // Vent stacks + facade drainpipes.
  for (const [px, py, pz, ph, pr] of [
    [-38.8, 5.5, -27.35, 11.0, 0.07], [-16.4, 4.5, -27.35, 9.0, 0.07],
    [-10.2, 4.5, -27.35, 9.0, 0.07], [12.0, 4.5, -27.35, 9.0, 0.07],
    [-24.85, 5.0, 13.88, 10.0, 0.08], [40.8, 4.0, -30.9, 7.0, 0.07],
  ] as const) {
    pipeVentInstances.push({ r: pr, h: ph, x: px, y: py, z: pz });
  }
  // Horizontal steam pipe along Saltline.
  pipeVentInstances.push({ r: 0.13, h: 17.0, x: 0.5, y: 7.0, z: -27.2, rotZ: Math.PI / 2 });

  // ---- loading docks ------------------------------------------------------
  kit.box({
    id: 'dock:a', w: 14.5, h: 1.2, d: 5.0, x: -24.75, y: 0, z: -25.0,
    material: 'concrete', surface: 'concrete', tag: 'dock',
    obstacle: { id: 'dock:a:obs', type: 'dock', label: 'Loading Dock A', difficulty: 1, tags: ['dock', 'drop'] },
  });
  kit.box({
    id: 'dock:b', w: 14.0, h: 2.0, d: 5.0, x: 2.0, y: 0, z: -25.0,
    material: 'concreteLight', surface: 'concrete', tag: 'dock',
    obstacle: { id: 'dock:b:obs', type: 'dock', label: 'Saltline Big Dock B', difficulty: 2, tags: ['dock', 'drop'] },
  });
  // Metal dock-edge copings (visual) + grind lines at their top surfaces.
  addBoxVisual(root, 14.0, 0.06, 0.18, materials.brushedSteel as THREE.Material, -24.8, 1.17, -22.52, 0, 0, 0, 'dock:a:coping');
  addBoxVisual(root, 13.6, 0.06, 0.18, materials.brushedSteel as THREE.Material, 2.0, 1.97, -22.52, 0, 0, 0, 'dock:b:coping');
  kit.grinds.push({
    id: 'dock:a:edge', kind: 'ledge', start: { x: -31.8, y: 1.235, z: -22.5 }, end: { x: -17.8, y: 1.235, z: -22.5 },
    radius: 0.32, surface: 'metal', difficulty: 1, districtId: 'industrial',
  });
  kit.grinds.push({
    id: 'dock:b:edge', kind: 'ledge', start: { x: -4.8, y: 2.035, z: -22.5 }, end: { x: 8.8, y: 2.035, z: -22.5 },
    radius: 0.32, surface: 'metal', difficulty: 2, districtId: 'industrial',
  });
  kit.obstacles.push(
    {
      id: 'dock:a:edge:obs', districtId: 'industrial', type: 'ledge', label: 'Dock A coping',
      position: { x: -24.8, y: 1.235, z: -22.5 }, size: { x: 14.0, y: 0.06, z: 0.18 }, difficulty: 1, tags: ['grind', 'ledge', 'metal'],
    },
    {
      id: 'dock:b:edge:obs', districtId: 'industrial', type: 'ledge', label: 'Big Dock B coping',
      position: { x: 2.0, y: 2.035, z: -22.5 }, size: { x: 13.6, y: 0.06, z: 0.18 }, difficulty: 2, tags: ['grind', 'ledge', 'metal'],
    },
  );
  // Rubber bumpers on dock faces.
  for (const bx of [-31.5, -27.0, -22.5, -18.2]) {
    addBoxVisual(root, 0.5, 0.46, 0.16, materials.rubber as THREE.Material, bx, 0.42, -22.44, 0, 0, 0, `dock:a:bumper:${bx}`);
  }
  for (const bx of [-4.2, 0.2, 4.6, 8.2]) {
    addBoxVisual(root, 0.5, 0.5, 0.16, materials.rubber as THREE.Material, bx, 0.8, -22.44, 0, 0, 0, `dock:b:bumper:${bx}`);
  }
  // Long elevated service pipe along Dock A (0.8 m above the deck).
  {
    const pipeY = 2.0;
    const pipeZ = -23.4;
    const pipeLen = 8.0;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0, 'YXZ'));
    const pipe = new THREE.Mesh(BAR_GEO, materials.rust as THREE.Material);
    pipe.scale.set(0.09, 0.09, pipeLen);
    pipe.position.set(-27.5, pipeY, pipeZ);
    pipe.quaternion.copy(q);
    pipe.castShadow = true;
    pipe.receiveShadow = true;
    pipe.name = 'dock:a:pipe';
    root.add(pipe);
    kit.colliders.push({
      id: 'pipe:dock:a:col',
      shape: 'cuboid',
      surface: 'metal',
      position: { x: -27.5, y: pipeY, z: pipeZ },
      rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      halfExtents: { x: 0.125, y: 0.125, z: pipeLen / 2 },
      tag: 'pipe',
    });
    kit.grinds.push({
      id: 'pipe:dock:a',
      kind: 'rail',
      start: { x: -31.5, y: pipeY + 0.125, z: pipeZ },
      end: { x: -23.5, y: pipeY + 0.125, z: pipeZ },
      radius: 0.32,
      surface: 'metal',
      difficulty: 2,
      districtId: 'industrial',
    });
    kit.obstacles.push({
      id: 'pipe:dock:a:obs', districtId: 'industrial', type: 'pipe', label: 'Dock A service pipe',
      position: { x: -27.5, y: pipeY, z: pipeZ }, size: { x: pipeLen, y: 0.18, z: 0.18 }, difficulty: 2, tags: ['grind', 'pipe', 'dock'],
    });
    for (const sx of [-30.5, -27.5, -24.2]) {
      addBoxVisual(root, 0.08, 0.72, 0.08, materials.steelDark as THREE.Material, sx, 1.2, pipeZ, 0, 0, 0, 'dock:a:pipe-support');
      addBoxVisual(root, 0.5, 0.06, 0.16, materials.steelDark as THREE.Material, sx, 1.86, pipeZ, 0, 0, 0, 'dock:a:pipe-saddle');
      kit.colliders.push({
        id: `pipe:dock:a:support:${sx}:col`,
        shape: 'cuboid', surface: 'metal',
        position: { x: sx, y: 1.56, z: pipeZ },
        halfExtents: { x: 0.04, y: 0.36, z: 0.04 },
        tag: 'structure',
      });
    }
  }

  // Access ramps (kit.bank: entry edge at base, top edge at -localZ).
  kit.bank({
    id: 'bank:ramp:a', x: -11, z: -25, width: 5, length: 6.5, height: 1.18, baseY: 0.02,
    rotationY: Math.PI / 2, material: 'concrete', surface: 'concrete', label: 'Dock A ramp',
  });
  kit.bank({
    id: 'bank:ramp:b', x: -11, z: -25, width: 5, length: 6.0, height: 1.98, baseY: 0.02,
    rotationY: -Math.PI / 2, material: 'concreteLight', surface: 'concrete', label: 'Big Dock B ramp',
  });
  // Front approach banks: clean, long run-ins straight off the north apron.
  kit.bank({
    id: 'bank:dock:a:front', x: -20, z: -14.0, width: 4.0, length: 8.5, height: 1.18, baseY: 0.02,
    rotationY: 0, material: 'concrete', surface: 'concrete', label: 'Dock A front bank',
  });
  kit.bank({
    id: 'bank:dock:b:front', x: 4, z: -15.0, width: 4.0, length: 7.5, height: 1.98, baseY: 0.02,
    rotationY: 0, material: 'concreteLight', surface: 'concrete', label: 'Big Dock B front bank',
  });
  kit.bank({
    id: 'bank:quarter:nw', x: -37, z: -16, width: 5, length: 3.2, height: 1.25, baseY: 0.02,
    rotationY: Math.PI, profile: 'quarter', segments: 14, material: 'concrete', surface: 'concrete',
    label: 'North-west quarter pipe',
  });
  kit.bank({
    id: 'bank:quarter:yard', x: -2, z: 15, width: 5, length: 3.2, height: 1.35, baseY: 0.02,
    rotationY: Math.PI, profile: 'quarter', segments: 14, material: 'concrete', surface: 'concrete',
    label: 'Yard quarter pipe',
  });
  // Metal coping lips on both quarter pipes (grindable).
  addBoxVisual(root, 5.06, 0.06, 0.14, materials.brushedSteel as THREE.Material, -37, 1.25, -12.74, 0, 0, 0, 'qp:nw:coping');
  addBoxVisual(root, 5.06, 0.06, 0.14, materials.brushedSteel as THREE.Material, -2, 1.35, 18.26, 0, 0, 0, 'qp:yard:coping');
  kit.grinds.push(
    {
      id: 'qp:nw:coping', kind: 'coping', start: { x: -39.4, y: 1.315, z: -12.74 }, end: { x: -34.6, y: 1.315, z: -12.74 },
      radius: 0.32, surface: 'metal', difficulty: 2, districtId: 'industrial',
    },
    {
      id: 'qp:yard:coping', kind: 'coping', start: { x: -4.4, y: 1.415, z: 18.26 }, end: { x: 0.4, y: 1.415, z: 18.26 },
      radius: 0.32, surface: 'metal', difficulty: 3, districtId: 'industrial',
    },
  );
  kit.obstacles.push(
    {
      id: 'qp:nw:coping:obs', districtId: 'industrial', type: 'coping', label: 'NW quarter pipe coping',
      position: { x: -37, y: 1.315, z: -12.74 }, size: { x: 5.06, y: 0.06, z: 0.14 }, difficulty: 2, tags: ['grind', 'coping'],
    },
    {
      id: 'qp:yard:coping:obs', districtId: 'industrial', type: 'coping', label: 'Yard quarter pipe coping',
      position: { x: -2, y: 1.415, z: 18.26 }, size: { x: 5.06, y: 0.06, z: 0.14 }, difficulty: 3, tags: ['grind', 'coping'],
    },
  );
  kit.bank({
    id: 'bank:container:rollin', x: -25.5, z: 10, width: 2.5, length: 6.5, height: 1.28, baseY: 0.02,
    rotationY: -Math.PI / 2, material: 'concrete', surface: 'concrete', label: 'Container roll-in bank',
  });
  kit.bank({
    id: 'bank:container:top', x: 9.2, z: 18.5, width: 2.6, length: 7.0, height: 2.58, baseY: 0.02,
    rotationY: Math.PI, material: 'concrete', surface: 'concrete', label: 'Container top ramp',
  });
  // Hazard chevrons at ramp feet.
  addBoxVisual(root, 5.0, 0.05, 0.5, hazardMat, -11, 0.022, -22.9, 0, 0, 0, 'bank:ramp:valley-hazard');
  addBoxVisual(root, 4.0, 0.05, 0.5, hazardMat, -20, 0.022, -13.8, 0, 0, 0, 'bank:dock:a:front-hazard');
  addBoxVisual(root, 4.0, 0.05, 0.5, hazardMat, 4, 0.022, -14.8, 0, 0, 0, 'bank:dock:b:front-hazard');
  addBoxVisual(root, 2.6, 0.05, 0.5, hazardMat, 9.2, 0.022, 18.7, 0, 0, 0, 'bank:container:top-hazard');
  addBoxVisual(root, 2.5, 0.05, 0.45, hazardMat, -25.2, 0.022, 10, 0, 0, 0, 'bank:container:rollin-hazard');

  // ---- elevated catwalk + big gap ----------------------------------------
  // Catwalk up-ramp from Big Dock B.
  kit.bank({
    id: 'bank:catwalk:up', x: 9, z: -25, width: 1.6, length: 3.0, height: 0.4, baseY: 2.0,
    rotationY: -Math.PI / 2, material: 'steel', surface: 'metal', label: 'Catwalk access ramp',
  });
  kit.box({
    id: 'catwalk:deck:w', w: 4.0, h: 0.14, d: 1.6, x: 14, centerY: 2.33, z: -25,
    material: 'steel', surface: 'metal', tag: 'catwalk',
    obstacle: { id: 'catwalk:deck:w:obs', type: 'catwalk', label: 'Catwalk west deck', difficulty: 2, tags: ['catwalk', 'gap'] },
  });
  kit.box({
    id: 'catwalk:deck:e', w: 6.0, h: 0.14, d: 1.6, x: 23.5, centerY: 2.33, z: -25,
    material: 'steel', surface: 'metal', tag: 'catwalk',
    obstacle: { id: 'catwalk:deck:e:obs', type: 'catwalk', label: 'Catwalk east deck', difficulty: 2, tags: ['catwalk', 'gap'] },
  });
  for (const px of [12.2, 15.8, 20.7, 26.3]) {
    for (const pz of [-25.66, -24.34]) {
      kit.colliders.push({
        id: `catwalk:post:${px}:${pz}:col`,
        shape: 'cuboid', surface: 'metal',
        position: { x: px, y: 1.15, z: pz },
        halfExtents: { x: 0.075, y: 1.15, z: 0.075 },
        tag: 'structure',
      });
      fencePosts.push({ w: 0.15, h: 2.3, d: 0.15, x: px, y: 0, z: pz });
    }
  }
  // Gap edges get hazard plates.
  addBoxVisual(root, 0.32, 0.05, 1.7, hazardMat, 16.0, 2.395, -25.0, 0, 0, 0, 'catwalk:gap:west-edge');
  addBoxVisual(root, 0.32, 0.05, 1.7, hazardMat, 20.5, 2.395, -25.0, 0, 0, 0, 'catwalk:gap:east-edge');
  const gapMat = textureMaterial(gapDecalDraw(), 512, 256, { transparent: true, fallback: '#d9a42c' });
  addPlane(root, 1.5, 0.9, gapMat, 15.1, 2.408, -25.0, 0, -Math.PI / 2, 'catwalk:gap:decal-w');
  addPlane(root, 1.5, 0.9, gapMat, 21.4, 2.408, -25.0, 0, -Math.PI / 2, 'catwalk:gap:decal-e');
  // Catwalk exit ramp to the east yard.
  kit.bank({
    id: 'bank:ramp:c', x: 33, z: -25, width: 1.8, length: 6.5, height: 2.38, baseY: 0.02,
    rotationY: Math.PI / 2, material: 'steel', surface: 'metal', label: 'Catwalk exit ramp',
  });
  // Diamond-plate walking surfaces brighten the catwalk and read as steel.
  addPlane(root, 4.0, 1.6, treadMat, 14, 2.404, -25, 0, -Math.PI / 2, 'catwalk:tread:w');
  addPlane(root, 6.0, 1.6, treadMat, 23.5, 2.404, -25, 0, -Math.PI / 2, 'catwalk:tread:e');
  addBoxVisual(root, 2.9, 0.03, 1.5, treadMat, 10.5, 2.2, -25, 0, 0, 0.133, 'catwalk:tread:up-ramp');
  addBoxVisual(root, 6.45, 0.03, 1.7, treadMat, 29.75, 1.205, -25, 0, 0, -0.351, 'catwalk:tread:exit-ramp');
  for (const [tw, tx] of [[4.0, 14], [6.0, 23.5]] as const) {
    for (const tz of [-25.54, -24.46]) {
      addBoxVisual(root, tw, 0.02, 0.07, materials.yellow as THREE.Material, tx, 2.402, tz, 0, 0, 0, 'catwalk:edge-line');
    }
  }
  for (const tz of [-25.8, -24.2]) {
    addBoxVisual(root, 6.5, 0.02, 0.07, materials.yellow as THREE.Material, 29.75, 1.218, tz, 0, 0, -0.351, 'catwalk:ramp-edge-line');
    addBoxVisual(root, 6.7, 0.05, 0.05, materials.brushedSteel as THREE.Material, 29.75, 2.06, tz, 0, 0, -0.351, 'catwalk:ramp-handrail');
    const hrQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.351, 'YXZ'));
    kit.colliders.push({
      id: `catwalk:ramp:handrail:${tz}:col`,
      shape: 'cuboid',
      surface: 'metal',
      position: { x: 29.75, y: 2.085, z: tz },
      rotation: { x: hrQ.x, y: hrQ.y, z: hrQ.z, w: hrQ.w },
      halfExtents: { x: 3.35, y: 0.035, z: 0.035 },
      tag: 'structure',
    });
  }
  // Handrail posts for the exit ramp.
  for (const hx of [27.3, 29.75, 32.2]) {
    const surfaceY = 0.02 + ((33 - hx) / 6.5) * 2.38;
    const railY = 2.085 + (29.75 - hx) * Math.sin(0.351);
    for (const hz of [-25.8, -24.2]) {
      addBoxVisual(root, 0.05, Math.max(0.15, railY - surfaceY), 0.05, materials.steelDark as THREE.Material, hx, surfaceY, hz, 0, 0, 0, 'catwalk:ramp-post');
    }
  }

  // ---- local obstacle helpers --------------------------------------------
  interface RailSpec {
    id: string;
    label: string;
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    y1: number;
    y2?: number;
    radius?: number;
    surface?: 'metal' | 'concrete' | 'marble' | 'wood';
    difficulty?: 1 | 2 | 3;
    posts?: boolean;
    spacing?: number;
    baseY?: number;
  }

  function addRail(s: RailSpec): void {
    const y1 = s.y1;
    const y2 = s.y2 ?? s.y1;
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    const dy = y2 - y1;
    const flatLen = Math.hypot(dx, dz);
    if (flatLen < 0.1) return;
    const len = Math.hypot(flatLen, dy);
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, flatLen);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    const r = s.radius ?? 0.03;
    const cx = (s.x1 + s.x2) / 2;
    const cy = (y1 + y2) / 2;
    const cz = (s.z1 + s.z2) / 2;
    const bar = new THREE.Mesh(BAR_GEO, materials.brushedSteel as THREE.Material);
    bar.scale.set(r, r, len);
    bar.position.set(cx, cy, cz);
    bar.quaternion.copy(q);
    bar.castShadow = true;
    bar.receiveShadow = true;
    bar.name = `rail:${s.id}`;
    root.add(bar);
    kit.colliders.push({
      id: `${s.id}:col`,
      shape: 'cuboid',
      surface: s.surface ?? 'metal',
      position: { x: cx, y: cy, z: cz },
      rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      halfExtents: { x: r * 1.4, y: r * 1.4, z: len / 2 },
      tag: 'rail',
    });
    kit.grinds.push({
      id: s.id,
      kind: (s.surface === 'concrete' || s.surface === 'marble' || s.surface === 'wood') ? 'ledge' : 'rail',
      start: { x: s.x1, y: y1, z: s.z1 },
      end: { x: s.x2, y: y2, z: s.z2 },
      radius: Math.max(0.3, r + 0.22),
      surface: s.surface ?? 'metal',
      difficulty: s.difficulty ?? 1,
      districtId: 'industrial',
    });
    kit.obstacles.push({
      id: s.id,
      districtId: 'industrial',
      type: 'rail',
      label: s.label,
      position: { x: cx, y: cy, z: cz },
      size: { x: flatLen, y: Math.max(y1, y2), z: r * 2 },
      difficulty: s.difficulty ?? 1,
      tags: ['grind', 'rail'],
    });
    if (s.posts !== false) {
      const baseY = s.baseY ?? 0;
      const spacing = s.spacing ?? 2.5;
      const count = Math.max(2, Math.round(flatLen / spacing) + 1);
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const px = s.x1 + dx * t;
        const pz = s.z1 + dz * t;
        const topY = y1 + dy * t;
        const h = Math.max(0.08, topY - r - baseY);
        railPostParts.push({ r: r * 0.8, h, x: px, y: baseY + h / 2, z: pz });
        railBasePlates.push({ w: 0.18, h: 0.025, d: 0.18, x: px, y: baseY, z: pz });
      }
    }
  }

  function addPipe(s: {
    id: string;
    label: string;
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    y: number;
    difficulty?: 1 | 2 | 3;
    supports?: number;
  }): void {
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) return;
    const r = 0.09;
    const yaw = Math.atan2(dx, dz);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    const cx = (s.x1 + s.x2) / 2;
    const cz = (s.z1 + s.z2) / 2;
    const bar = new THREE.Mesh(BAR_GEO, materials.rust as THREE.Material);
    bar.scale.set(r, r, len);
    bar.position.set(cx, s.y, cz);
    bar.quaternion.copy(q);
    bar.castShadow = true;
    bar.receiveShadow = true;
    bar.name = `pipe:${s.id}`;
    root.add(bar);
    kit.colliders.push({
      id: `${s.id}:col`,
      shape: 'cuboid',
      surface: 'metal',
      position: { x: cx, y: s.y, z: cz },
      rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      halfExtents: { x: r * 1.45, y: r * 1.45, z: len / 2 },
      tag: 'pipe',
    });
    kit.grinds.push({
      id: s.id,
      kind: 'rail',
      start: { x: s.x1, y: s.y + r * 1.45, z: s.z1 },
      end: { x: s.x2, y: s.y + r * 1.45, z: s.z2 },
      radius: 0.32,
      surface: 'metal',
      difficulty: s.difficulty ?? 2,
      districtId: 'industrial',
    });
    kit.obstacles.push({
      id: s.id,
      districtId: 'industrial',
      type: 'pipe',
      label: s.label,
      position: { x: cx, y: s.y, z: cz },
      size: { x: len, y: s.y, z: r * 2 },
      difficulty: s.difficulty ?? 2,
      tags: ['grind', 'pipe'],
    });
    const supports = s.supports ?? 3;
    for (let i = 0; i < supports; i++) {
      const t = supports === 1 ? 0.5 : 0.12 + (i / (supports - 1)) * 0.76;
      const px = s.x1 + dx * t;
      const pz = s.z1 + dz * t;
      pipeSupportBoxes.push({ w: 0.1, h: s.y - r, d: 0.1, x: px - 0.28, y: 0, z: pz });
      pipeSupportBoxes.push({ w: 0.1, h: s.y - r, d: 0.1, x: px + 0.28, y: 0, z: pz });
      pipeSupportBoxes.push({ w: 0.7, h: 0.1, d: 0.1, x: px, y: s.y - 0.18, z: pz });
      propsPipes.push({ r: 0.06, h: 0.65, x: px, y: s.y - 0.45, z: pz, rotZ: Math.PI / 2 });
      kit.colliders.push({
        id: `${s.id}:support:${i}:col`,
        shape: 'cuboid',
        surface: 'metal',
        position: { x: px, y: (s.y - r) / 2, z: pz },
        halfExtents: { x: 0.06, y: (s.y - r) / 2, z: 0.38 },
        tag: 'prop',
      });
    }
  }

  function propCollider(
    id: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    surface: SurfaceKind = 'metal',
    rotationY = 0,
    tag = 'prop',
  ): void {
    kit.colliders.push({
      id,
      shape: 'cuboid',
      surface,
      position: { x, y: y + h / 2, z },
      rotation: quatY(rotationY),
      halfExtents: { x: w / 2, y: h / 2, z: d / 2 },
      tag,
    });
  }

  // Catwalk railings + grindable top rails.
  addRail({ id: 'catwalk:rail:w:n', label: 'Catwalk rail (west north)', x1: 12.2, z1: -25.72, x2: 15.8, z2: -25.72, y1: 3.25, radius: 0.03, difficulty: 2, baseY: 2.4, spacing: 1.8 });
  addRail({ id: 'catwalk:rail:w:s', label: 'Catwalk rail (west south)', x1: 12.2, z1: -24.28, x2: 15.8, z2: -24.28, y1: 3.25, radius: 0.03, difficulty: 2, baseY: 2.4, spacing: 1.8 });
  addRail({ id: 'catwalk:rail:e:n', label: 'Catwalk rail (east north)', x1: 20.7, z1: -25.72, x2: 26.3, z2: -25.72, y1: 3.25, radius: 0.03, difficulty: 2, baseY: 2.4, spacing: 1.9 });
  addRail({ id: 'catwalk:rail:e:s', label: 'Catwalk rail (east south)', x1: 20.7, z1: -24.28, x2: 26.3, z2: -24.28, y1: 3.25, radius: 0.03, difficulty: 2, baseY: 2.4, spacing: 1.9 });
  // Mid-rails (visual only).
  for (const [x0, x1, z] of [[12.2, 15.8, -25.72], [12.2, 15.8, -24.28], [20.7, 26.3, -25.72], [20.7, 26.3, -24.28]] as const) {
    addBoxVisual(root, x1 - x0, 0.035, 0.035, materials.brushedSteel as THREE.Material, (x0 + x1) / 2, 2.82, z, 0, 0, 0, 'catwalk:midrail');
  }

  // ---- shipping containers ------------------------------------------------
  const labelMats = {
    rustline: textureMaterial(containerLabelDraw('RUSTLINE', '#b8482e', '#f1dec0', 'FABRICATION · BERTH 09'), 512, 128, { transparent: true, fallback: '#b8482e' }),
    lowtide: textureMaterial(containerLabelDraw('LOW TIDE', '#237f82', '#f3e2be', 'MARISOL BAY · COLD CHAIN'), 512, 128, { transparent: true, fallback: '#237f82' }),
    kite: textureMaterial(containerLabelDraw('KITE CARGO', '#d8a83a', '#213e43', 'CORAL BAY · FRAGILE'), 512, 128, { transparent: true, fallback: '#d8a83a' }),
    seventySeven: textureMaterial(containerLabelDraw('77', '#d7a13c', '#efe0c1', 'TRANSMISSIONS · ON AIR'), 512, 128, { transparent: true, fallback: '#d7a13c' }),
  };
  const ribMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.58, metalness: 0.34 });
  const muralMat = textureMaterial(muralDraw(), 1024, 444, { fallback: '#1b4b55', roughness: 0.72, metalness: 0.1 });

  interface ContainerSpec {
    id: string;
    label: string;
    cx: number;
    cz: number;
    w: number;
    h: number;
    d: number;
    y0?: number;
    paint: 'rust' | 'teal' | 'yellow' | 'cream' | 'red';
    rib: string;
    ribsSouth?: boolean;
    door?: 'east' | 'west';
    livery?: keyof typeof labelMats;
  }

  function addContainer(s: ContainerSpec): void {
    const y0 = s.y0 ?? 0;
    kit.box({
      id: s.id,
      w: s.w, h: s.h, d: s.d, x: s.cx, y: y0, z: s.cz,
      material: s.paint, surface: 'metal', tag: 'container',
      obstacle: { id: `${s.id}:obs`, type: 'container', label: s.label, difficulty: 1, tags: ['container', 'rideable'] },
    });
    const ribColor = new THREE.Color(s.rib);
    const ribCount = Math.max(8, Math.floor((s.w - 0.35) / 0.3));
    const ribSpacing = (s.w - 0.35) / (ribCount - 1);
    for (let i = 0; i < ribCount; i++) {
      const rx = s.cx - s.w / 2 + 0.175 + i * ribSpacing;
      containerRibs.push({
        w: 0.15, h: s.h - 0.16, d: 0.055, x: rx, y: y0 + 0.08, z: s.cz - s.d / 2 - 0.028,
        color: ribColor.clone().multiplyScalar(0.9 + (i % 3) * 0.035),
      });
      if (s.ribsSouth) {
        containerRibs.push({
          w: 0.15, h: s.h - 0.16, d: 0.055, x: rx, y: y0 + 0.08, z: s.cz + s.d / 2 + 0.028,
          color: ribColor.clone().multiplyScalar(0.82 + (i % 2) * 0.04),
        });
      }
    }
    // Corner castings.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (const sy of [0, 1]) {
          containerCastings.push({
            w: 0.22, h: 0.2, d: 0.22,
            x: s.cx + sx * (s.w / 2 - 0.09),
            y: y0 + (sy === 0 ? 0.02 : s.h - 0.22),
            z: s.cz + sz * (s.d / 2 - 0.09),
          });
        }
      }
    }
    if (s.door) {
      const doorW = 2.3;
      const doorH = s.h - 0.18;
      if (s.door === 'east') {
        containerDoors.push({ w: doorW, h: doorH, x: s.cx + s.w / 2 + 0.012, y: y0 + s.h / 2, z: s.cz, rotY: Math.PI / 2 });
      } else {
        containerDoors.push({ w: doorW, h: doorH, x: s.cx - s.w / 2 - 0.012, y: y0 + s.h / 2, z: s.cz, rotY: -Math.PI / 2 });
      }
    }
    if (s.livery) {
      containerLabels.push({
        w: 3.5, h: 0.8, x: s.cx, y: y0 + s.h * 0.56, z: s.cz - s.d / 2 - 0.075, rotY: Math.PI, mat: labelMats[s.livery],
      });
      // Half-height containers are read from both sides of the yard.
      if (s.h < 2) {
        containerLabels.push({
          w: 3.5, h: 0.8, x: s.cx, y: y0 + s.h * 0.56, z: s.cz + s.d / 2 + 0.075, rotY: 0, mat: labelMats[s.livery],
        });
      }
    }
  }

  // Half-height container gap line (roll-in bank at west, z=10).
  addContainer({ id: 'container:c1', label: 'RUSTLINE half-height container', cx: -16, cz: 10, w: 6.0, h: 1.30, d: 2.5, paint: 'rust', rib: '#b04a2d', ribsSouth: true, door: 'east', livery: 'rustline' });
  addContainer({ id: 'container:c2', label: 'LOW TIDE half-height container', cx: -6.9, cz: 10, w: 6.0, h: 1.30, d: 2.5, paint: 'teal', rib: '#2e8184', ribsSouth: true, door: 'east', livery: 'lowtide' });
  addContainer({ id: 'container:c3', label: '77 half-height container', cx: 3.4, cz: 10, w: 6.0, h: 1.50, d: 2.5, paint: 'yellow', rib: '#d4a238', ribsSouth: true, door: 'east', livery: 'seventySeven' });

  // Full-height container wall + mural (z 25.5..28).
  addContainer({ id: 'container:w1', label: 'KITE CARGO container', cx: -18, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'teal', rib: '#2b8184', door: 'west', livery: 'kite' });
  addContainer({ id: 'container:w2', label: 'RUSTLINE container (mural base)', cx: -12, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'rust', rib: '#a8462b' });
  addContainer({ id: 'container:w3', label: 'LOW TIDE container (mural base)', cx: -6, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'yellow', rib: '#d3a039' });
  addContainer({ id: 'container:w4', label: 'KITE CARGO container', cx: 0, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'cream', rib: '#ddcfae', livery: 'kite' });
  addContainer({ id: 'container:w5', label: '77 container', cx: 6, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'teal', rib: '#2b8184', livery: 'seventySeven' });
  addContainer({ id: 'container:w6', label: 'RUSTLINE container', cx: 12, cz: 26.75, w: 6, h: 2.6, d: 2.5, paint: 'red', rib: '#b14330', door: 'east', livery: 'rustline' });
  addContainer({ id: 'container:w7', label: 'LOW TIDE stacked container', cx: -12, cz: 26.75, w: 6, h: 2.6, d: 2.5, y0: 2.6, paint: 'cream', rib: '#ddcfae' });
  addContainer({ id: 'container:w8', label: '77 stacked container', cx: -6, cz: 26.75, w: 6, h: 2.6, d: 2.5, y0: 2.6, paint: 'rust', rib: '#a8462b' });
  addPlane(root, 12, 5.2, muralMat, -9, 2.6, 25.43, Math.PI, 0, 'container:mural');
  kit.obstacles.push({
    id: 'container:mural:obs', districtId: 'industrial', type: 'mural', label: 'Container wall mural',
    position: { x: -9, y: 2.6, z: 25.43 }, size: { x: 12, y: 5.2, z: 0.05 }, difficulty: 1, tags: ['art', 'landmark'],
  });
  // Ramp onto W5/W6 container tops.
  kit.obstacles.push({
    id: 'container:top-route', districtId: 'industrial', type: 'line', label: 'Container wall top route',
    position: { x: 6, y: 2.6, z: 25.5 }, size: { x: 12, y: 2.6, z: 2.5 }, difficulty: 2, tags: ['container', 'line', 'drop'],
  });

  // Gap metadata for challenges / QA.
  kit.obstacles.push(
    {
      id: 'gap:container-1', districtId: 'industrial', type: 'gap', label: 'Container Gap 1',
      position: { x: -11.45, y: 1.3, z: 10 }, size: { x: 3.1, y: 1.3, z: 2.5 }, difficulty: 1, tags: ['gap', 'container'],
    },
    {
      id: 'gap:container-2', districtId: 'industrial', type: 'gap', label: 'Container Gap 2',
      position: { x: -1.75, y: 1.4, z: 10 }, size: { x: 4.3, y: 1.4, z: 2.5 }, difficulty: 2, tags: ['gap', 'container'],
    },
    {
      id: 'gap:catwalk', districtId: 'industrial', type: 'gap', label: 'Catwalk Big Gap',
      position: { x: 18.25, y: 2.4, z: -25 }, size: { x: 4.5, y: 0.2, z: 1.6 }, difficulty: 2, tags: ['gap', 'catwalk', 'big'],
    },
    {
      id: 'drop:dock-a', districtId: 'industrial', type: 'drop', label: 'Dock A drop-off',
      position: { x: -24.8, y: 0.6, z: -22.5 }, size: { x: 14, y: 1.2, z: 5 }, difficulty: 1, tags: ['drop', 'dock'],
    },
    {
      id: 'drop:catwalk-exit', districtId: 'industrial', type: 'drop', label: 'Catwalk exit ramp',
      position: { x: 29.75, y: 1.2, z: -25 }, size: { x: 6.5, y: 2.4, z: 1.8 }, difficulty: 2, tags: ['ramp', 'catwalk'],
    },
  );

  // ---- industrial rails, pipes + ledges -----------------------------------
  addRail({ id: 'rail:gate:warmup', label: 'Gate warm-up flat bar', x1: -29, z1: -3.2, x2: -21, z2: -3.2, y1: 0.40, radius: 0.028, difficulty: 1, spacing: 2.6 });
  addRail({ id: 'rail:yard:flat', label: 'Container yard flat bar', x1: 12, z1: 12.2, x2: 20, z2: 12.2, y1: 0.48, radius: 0.03, difficulty: 1, spacing: 2.8 });
  addRail({ id: 'rail:apron:low', label: 'North apron low bar', x1: -4.5, z1: -11, x2: 5.5, z2: -11, y1: 0.42, radius: 0.028, difficulty: 1, spacing: 2.5 });
  addRail({ id: 'rail:kink:a', label: 'Dockyard kink rail (leg A)', x1: -21, z1: 19.5, x2: -15.5, z2: 19.5, y1: 0.55, radius: 0.03, difficulty: 2, spacing: 2.7 });
  addRail({ id: 'rail:kink:b', label: 'Dockyard kink rail (leg B)', x1: -15.5, z1: 19.5, x2: -15.5, z2: 24.0, y1: 0.55, radius: 0.03, difficulty: 2, spacing: 2.0 });
  addRail({ id: 'rail:rustline:long', label: 'Rustline long rail', x1: -22, z1: 15.5, x2: -11.5, z2: 15.5, y1: 0.72, radius: 0.03, difficulty: 2, spacing: 2.6 });
  addRail({ id: 'rail:backlot', label: 'Back-lot rail', x1: 14, z1: -34, x2: 24, z2: -34, y1: 0.60, radius: 0.03, difficulty: 1, spacing: 2.5 });
  addPipe({ id: 'pipe:avenue', label: 'Dockyard pipe line', x1: 14, z1: 5.6, x2: 26, z2: 5.6, y: 0.85, difficulty: 2, supports: 4 });
  addPipe({ id: 'pipe:backlot', label: 'Back-lot elevated pipe', x1: 14, z1: -38.2, x2: 24, z2: -38.2, y: 0.95, difficulty: 3, supports: 3 });

  kit.ledge({
    id: 'ledge:mural', label: 'Mural Ledge', x: -8, z: 23.5, length: 8, width: 0.8, height: 0.55,
    rotationY: Math.PI / 2, material: 'concreteLight', surface: 'concrete', cap: true, difficulty: 1, kind: 'ledge',
  });
  kit.ledge({
    id: 'ledge:crane', label: 'Gantry Ledge', x: 29, z: 14.5, length: 6, width: 0.7, height: 0.5,
    rotationY: Math.PI / 2, material: 'concrete', surface: 'concrete', cap: true, difficulty: 1, kind: 'ledge',
  });
  kit.ledge({
    id: 'ledge:port', label: 'Port Authority Ledge', x: 27, z: 24.2, length: 8, width: 0.7, height: 0.5,
    rotationY: Math.PI / 2, material: 'concreteLight', surface: 'concrete', cap: true, difficulty: 1, kind: 'ledge',
  });
  kit.ledge({
    id: 'ledge:saltline', label: 'Saltline Ledge', x: 11, z: -12.5, length: 5, width: 0.7, height: 0.55,
    rotationY: Math.PI / 2, material: 'concrete', surface: 'concrete', cap: true, difficulty: 1, kind: 'ledge',
  });

  // ---- landmark gantry crane ---------------------------------------------
  const craneLegs: [string, number, number][] = [
    ['nw', 34, -10.5],
    ['ne', 40, -10.5],
    ['sw', 34, 10.5],
    ['se', 40, 10.5],
  ];
  for (const [tag, lx, lz] of craneLegs) {
    kit.box({
      id: `crane:leg:${tag}`, w: 1.0, h: 14, d: 1.0, x: lx, y: 0, z: lz,
      material: 'yellow', surface: 'metal', tag: 'crane',
      obstacle: { type: 'crane-leg', label: 'Gantry crane leg', difficulty: 2, tags: ['crane', 'structure'] },
    });
    addBoxVisual(root, 1.06, 1.2, 1.06, hazardMat, lx, 0, lz, 0, 0, 0, `crane:leg:${tag}:hazard`);
  }
  // Sill beams over the portal legs.
  addBoxVisual(root, 8.4, 1.0, 1.0, materials.rust as THREE.Material, 37, 14, -10.5, 0, 0, 0, 'crane:sill:n');
  addBoxVisual(root, 8.4, 1.0, 1.0, materials.rust as THREE.Material, 37, 14, 10.5, 0, 0, 0, 'crane:sill:s');
  // Diagonal knee braces.
  addBoxVisual(root, 6.4, 0.22, 0.22, materials.steelDark as THREE.Material, 37, 12.1, -10.5, 0, 0, 0.3, 'crane:brace:n');
  addBoxVisual(root, 6.4, 0.22, 0.22, materials.steelDark as THREE.Material, 37, 12.1, 10.5, 0, 0, -0.3, 'crane:brace:s');
  // Main girder + top chords.
  addBoxVisual(root, 2.0, 1.9, 27.0, materials.rust as THREE.Material, 37, 15.0, 0, 0, 0, 0, 'crane:girder');
  addBoxVisual(root, 0.35, 0.35, 27.2, materials.yellow as THREE.Material, 36.15, 16.85, 0, 0, 0, 0, 'crane:girder:chord-w');
  addBoxVisual(root, 0.35, 0.35, 27.2, materials.yellow as THREE.Material, 37.85, 16.85, 0, 0, 0, 0, 'crane:girder:chord-e');
  addBoxVisual(root, 2.0, 0.3, 27.0, materials.yellow as THREE.Material, 37, 16.8, 0, 0, 0, 0, 'crane:girder:top');
  // Trolley + operator cab.
  addBoxVisual(root, 2.2, 0.8, 2.4, materials.steelDark as THREE.Material, 37, 14.4, 1.8, 0, 0, 0, 'crane:trolley');
  addBoxVisual(root, 2.2, 2.1, 2.6, materials.teal as THREE.Material, 37, 13.1, -3.6, 0, 0, 0, 'crane:cab');
  addPlane(root, 1.9, 0.8, windowMat, 37, 14.35, -2.28, 0, 0, 'crane:cab:window-s');
  addPlane(root, 1.7, 0.8, windowMat, 35.88, 14.35, -3.6, -Math.PI / 2, 0, 'crane:cab:window-w');
  // Cables + spreader + hook.
  const cableGroup = new THREE.Group();
  for (const off of [-0.55, 0.55]) {
    const cable = new THREE.Mesh(UNIT_CYL, materials.steelDark as THREE.Material);
    cable.scale.set(0.03, 5.7, 0.03);
    cable.position.set(37 + off, 11.7, 1.8);
    cable.castShadow = true;
    cableGroup.add(cable);
  }
  cableGroup.name = 'crane:cables';
  root.add(cableGroup);
  addBoxVisual(root, 3.2, 0.35, 0.6, materials.yellow as THREE.Material, 37, 8.35, 1.8, 0, 0, 0, 'crane:spreader');
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.08, 6, 12, Math.PI * 1.55), materials.brushedSteel as THREE.Material);
  hook.position.set(37, 7.95, 1.8);
  hook.rotation.z = Math.PI * 0.25;
  hook.castShadow = true;
  hook.name = 'crane:hook';
  root.add(hook);
  // Warning beacons.
  const beaconMat = new THREE.MeshStandardMaterial({ color: '#42110c', emissive: '#ff3d22', emissiveIntensity: 1.8, roughness: 0.4 });
  const beaconGeo = new THREE.SphereGeometry(0.13, 8, 6);
  for (const bz of [-10.8, 10.8]) {
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(37, 17.0, bz);
    beacon.name = 'crane:beacon';
    root.add(beacon);
  }
  const craneSignMat = textureMaterial((ctx, w, h) => {
    fill(ctx, w, h, '#7c3725');
    text(ctx, 'DOCKYARD WORKS', w * 0.36, h * 0.5, 50, '#f0ddb7', { font: `900 50px ${FONT_DISPLAY}` });
    text(ctx, 'BERTH 07', w * 0.83, h * 0.5, 38, '#e4b24e', { font: `900 38px ${FONT_DISPLAY}` });
    rustDrips(ctx, localRng(707), 0, 0, w, 8, '#4b2a19');
  }, 1024, 128, { fallback: '#7c3725', roughness: 0.6, metalness: 0.25 });
  addPlane(root, 7.0, 1.1, craneSignMat, 35.96, 16.2, 0, -Math.PI / 2, 0, 'crane:sign');
  const craneLight = new THREE.PointLight('#ffab5e', 42, 30, 2);
  craneLight.position.set(37, 10.2, 1.8);
  craneLight.castShadow = false;
  craneLight.name = 'light:crane';
  root.add(craneLight);

  // ---- workshop / yard props ---------------------------------------------
  const transmissionsSignMat = textureMaterial(transmissionsSignDraw(), 1024, 154, { fallback: '#232527', roughness: 0.5, metalness: 0.3, emissive: 0.16 });
  const rustlineSignMat = textureMaterial(rustlineSignDraw(), 1024, 158, { fallback: '#7c3725', roughness: 0.6, metalness: 0.2 });
  const saltlineSignMat = textureMaterial(saltlineSignDraw(), 1024, 150, { fallback: '#efe0c1', roughness: 0.7 });
  const portSignMat = textureMaterial(portAuthoritySignDraw(), 1024, 116, { fallback: '#1f5e64', roughness: 0.6 });
  const billboardMat = textureMaterial(kookProofDraw(), 1024, 328, { fallback: '#f2dfbc', roughness: 0.82 });
  const backlotMat = textureMaterial(backlotDraw(), 1024, 460, { fallback: '#1f4e55', roughness: 0.85 });
  const rustTagMat = textureMaterial(rustTagDraw(), 512, 226, { transparent: true, fallback: '#b8482e' });
  const manifestMat = textureMaterial(manifestDraw(), 320, 400, { fallback: '#e7d8b9', roughness: 0.8 });
  const craneWarningMat = textureMaterial(craneWarningDraw(), 320, 220, { fallback: '#d9a32f', roughness: 0.8 });
  const gateNoticeMat = textureMaterial(gateNoticeDraw(), 320, 220, { fallback: '#efe3c8', roughness: 0.8 });

  // Painted brand signs.
  addPlane(root, 17, 2.2, dockyardSignMat, -27.0, 9.35, -27.38, 0, 0, 'sign:brick:dockyard');
  addPlane(root, 12, 1.7, saltlineSignMat, 0.5, 7.35, -27.38, 0, 0, 'sign:saltline');
  addPlane(root, 13, 2.0, rustlineSignMat, -33, 8.1, 13.92, Math.PI, 0, 'sign:rustline:north');
  addPlane(root, 13, 2.0, rustlineSignMat, -24.92, 8.1, 25.5, Math.PI / 2, 0, 'sign:rustline:east');
  addPlane(root, 10, 1.5, transmissionsSignMat, 33.0, 5.9, -30.92, 0, 0, 'sign:77');
  addPlane(root, 16, 1.8, portSignMat, 31.5, 7.2, 25.92, Math.PI, 0, 'sign:port');
  addPlane(root, 8, 3.6, backlotMat, 12.04, 3.1, -34.5, Math.PI / 2, 0, 'graffiti:backlot');
  addPlane(root, 5, 2.2, rustTagMat, -39.0, 3.2, 13.9, Math.PI, 0, 'graffiti:rustline');
  // Dock stencils on the faces.
  for (const [n, x, y, z] of [['01', -24.75, 0.62, -22.42], ['02', 2.0, 1.02, -22.42]] as const) {
    const m = textureMaterial((ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      text(ctx, n, w * 0.5, h * 0.5, 72, 'rgba(238,231,213,0.82)', { font: `900 72px ${FONT_DISPLAY}`, stroke: 'rgba(24,30,30,0.5)', strokeWidth: 4 });
    }, 128, 128, { transparent: true, fallback: '#e8e0cc' });
    addPlane(root, 1.15, 0.7, m, x, y, z, 0, 0, `sign:dock-number:${n}`);
  }
  // Shipping manifest board.
  addPlane(root, 1.75, 2.15, manifestMat, -27.35, 1.6, 13.15, Math.PI / 2, 0, 'sign:manifest');
  addBoxVisual(root, 0.1, 2.35, 0.1, materials.steelDark as THREE.Material, -27.35, 0, 12.35, 0, 0, 0, 'sign:manifest:post1');
  addBoxVisual(root, 0.1, 2.35, 0.1, materials.steelDark as THREE.Material, -27.35, 0, 13.95, 0, 0, 0, 'sign:manifest:post2');
  propCollider('sign:manifest:col', -27.35, 0, 13.15, 0.14, 2.4, 1.9, 'metal');
  // Second manifest clipped to the Saltline dock wall.
  addPlane(root, 1.4, 1.7, manifestMat, 8.8, 3.75, -27.42, 0, 0, 'sign:manifest:saltline');

  // Kook Proof rooftop billboard on 77 Transmissions.
  addPlane(root, 9.5, 3.2, billboardMat, 28.28, 10.2, -35.5, -Math.PI / 2, 0, 'billboard:kook-proof');
  addBoxVisual(root, 0.3, 3.5, 9.9, materials.steelDark as THREE.Material, 28.65, 8.45, -35.5, 0, 0, 0, 'billboard:frame');
  addBoxVisual(root, 0.24, 1.5, 0.24, materials.steelDark as THREE.Material, 28.65, 7, -39.3, 0, 0, 0, 'billboard:post-a');
  addBoxVisual(root, 0.24, 1.5, 0.24, materials.steelDark as THREE.Material, 28.65, 7, -31.7, 0, 0, 0, 'billboard:post-b');
  // Radio mast on 77.
  pipeVentInstances.push({ r: 0.055, h: 6.4, x: 38.2, y: 10.2, z: -33.0 });
  for (const hh of [10.6, 11.8, 13.0]) {
    pipeVentInstances.push({ r: 0.03, h: 2.0, x: 38.2, y: hh, z: -33.0, rotZ: Math.PI / 2 });
  }
  const onAirMat = textureMaterial((ctx, w, h) => {
    fill(ctx, w, h, '#1a1d1c');
    ctx.strokeStyle = '#73291e';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    text(ctx, 'ON AIR', w * 0.4, h * 0.42, 28, '#ff6a45', { font: `900 28px ${FONT_DISPLAY}` });
    text(ctx, '101.3', w * 0.82, h * 0.42, 20, '#f2cf85', { font: `900 20px ${FONT_MONO}` });
    text(ctx, 'TRANSMISSIONS', w * 0.5, h * 0.75, 11, 'rgba(143,208,200,0.75)', { font: `700 11px ${FONT_MONO}` });
  }, 256, 72, { fallback: '#ff7850', emissive: 0.7, roughness: 0.4 });
  addPlane(root, 1.6, 0.45, onAirMat, 26.94, 4.7, -32.5, -Math.PI / 2, 0, 'sign:on-air');

  // Garage wall light (second practical local light).
  addBoxVisual(root, 0.5, 0.08, 0.12, materials.steelDark as THREE.Material, 31.6, 4.45, -30.75, 0, 0, 0, '77:wall-lamp-arm');
  const garageLamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshStandardMaterial({
    color: '#ffe0af', emissive: '#ffbd72', emissiveIntensity: 2.2, roughness: 0.3,
  }));
  garageLamp.position.set(31.6, 4.35, -30.6);
  garageLamp.name = '77:wall-lamp';
  root.add(garageLamp);
  const garageLight = new THREE.PointLight('#ffc27c', 22, 18, 2);
  garageLight.position.set(31.6, 4.2, -29.8);
  garageLight.castShadow = false;
  garageLight.name = 'light:77-garage';
  root.add(garageLight);

  // Crane warning sign (west side of the portal).
  addPlane(root, 2.2, 1.5, craneWarningMat, 31.15, 1.75, -6.9, -Math.PI / 2, 0, 'sign:crane-warning');
  addBoxVisual(root, 0.08, 2.6, 0.08, materials.steelDark as THREE.Material, 31.15, 0, -7.9, 0, 0, 0, 'sign:crane-warning:post1');
  addBoxVisual(root, 0.08, 2.6, 0.08, materials.steelDark as THREE.Material, 31.15, 0, -5.9, 0, 0, 0, 'sign:crane-warning:post2');
  propCollider('sign:crane-warning:col', 31.15, 0, -6.9, 0.14, 2.7, 2.2, 'metal');
  // Gate notice sign.
  addPlane(root, 1.8, 1.25, gateNoticeMat, -40.3, 1.6, 9.4, Math.PI / 2, 0, 'sign:gate-notice');
  addBoxVisual(root, 0.08, 2.3, 0.08, materials.steelDark as THREE.Material, -40.3, 0, 8.7, 0, 0, 0, 'sign:gate-notice:post1');
  addBoxVisual(root, 0.08, 2.3, 0.08, materials.steelDark as THREE.Material, -40.3, 0, 10.1, 0, 0, 0, 'sign:gate-notice:post2');
  propCollider('sign:gate-notice:col', -40.3, 0, 9.4, 0.14, 2.4, 1.9, 'metal');

  // Garage roll-up doors (instanced planes).
  const doorInstances: PlaneInstance[] = [
    { w: 3.4, h: 3.6, x: -29.5, y: 3.0, z: -27.42, rotY: 0 },
    { w: 3.4, h: 3.6, x: -25.0, y: 3.0, z: -27.42, rotY: 0 },
    { w: 3.4, h: 3.6, x: -20.5, y: 3.0, z: -27.42, rotY: 0 },
    { w: 3.6, h: 3.8, x: -1.5, y: 3.9, z: -27.42, rotY: 0 },
    { w: 3.6, h: 3.8, x: 2.0, y: 3.9, z: -27.42, rotY: 0 },
    { w: 3.6, h: 3.8, x: 5.5, y: 3.9, z: -27.42, rotY: 0 },
    { w: 3.6, h: 3.8, x: -37.0, y: 1.9, z: 13.93, rotY: Math.PI },
    { w: 3.6, h: 3.4, x: -24.93, y: 1.7, z: 31.6, rotY: Math.PI / 2 },
    { w: 4.2, h: 3.4, x: 32.5, y: 1.7, z: -30.93, rotY: 0 },
  ];
  buildPlaneInstances(root, doorInstances, doorMat, 'doors:rollup');

  // Extra 3D window strips (77 west + Port Authority west).
  const windowInstances: PlaneInstance[] = [];
  for (const wz of [-39, -36, -33]) {
    windowInstances.push({ w: 1.5, h: 1.7, x: 26.94, y: 4.4, z: wz, rotY: -Math.PI / 2 });
  }
  for (const wz of [29, 32.5, 36]) {
    windowInstances.push({ w: 1.4, h: 1.6, x: 21.94, y: 4.5, z: wz, rotY: -Math.PI / 2 });
  }
  buildPlaneInstances(root, windowInstances, windowMat, 'windows:strips');

  // ---- pallets, crates, barrels, cones, tires, pipe rack ------------------
  const propPaintMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.48, metalness: 0.3 });

  function palletStack(x: number, y: number, z: number, withCollider = true): void {
    for (let i = 0; i < 3; i++) {
      propsPallets.push({ w: 1.2, h: 0.06, d: 1.0, x, y: y + i * 0.07, z });
    }
    propsCrates.push({ w: 1.02, h: 0.7, d: 0.86, x, y: y + 0.22, z });
    propsCrates.push({ w: 0.64, h: 0.46, d: 0.56, x: x + 0.08, y: y + 0.93, z: z - 0.05, rotY: 0.12 });
    if (withCollider) propCollider(`prop:pallets:${x}:${z}:col`, x, y, z, 1.32, 1.42, 1.1, 'wood');
  }
  palletStack(-24.0, 1.2, -26.8);
  palletStack(1.0, 2.0, -26.75);
  palletStack(-23.65, 0.16, 30.6);
  palletStack(14.4, 0, -30.2);
  palletStack(1.5, 0, 23.2);
  // Loose crates.
  propsCrates.push({ w: 1.15, h: 0.95, d: 1.05, x: 16.7, y: 0, z: -30.4, rotY: -0.1 });
  propsCrates.push({ w: 0.8, h: 0.65, d: 0.75, x: 16.75, y: 0.95, z: -30.45, rotY: 0.18 });
  propCollider('prop:crates:backlot:col', 16.7, 0, -30.4, 1.25, 1.6, 1.15, 'wood');
  propsCrates.push({ w: 0.9, h: 0.8, d: 0.85, x: -23.3, y: 0.16, z: 33.1, rotY: 0.2 });
  propCollider('prop:crate:plate:col', -23.3, 0.16, 33.1, 0.95, 0.85, 0.9, 'wood');

  function barrelCluster(items: { x: number; y: number; z: number; color: string }[], col: [number, number, number, number, number]): void {
    for (const b of items) {
      propsBarrels.push({ r: 0.29, h: 0.88, x: b.x, y: b.y + 0.44, z: b.z, color: new THREE.Color(b.color) });
    }
    // col: centerX, centerZ, width, depth, baseY
    propCollider(`prop:barrels:${col[0]}:${col[1]}:col`, col[0], col[4], col[1], col[2], 0.95, col[3], 'metal');
  }
  barrelCluster([
    { x: 3.0, y: 2.0, z: -26.55, color: '#d9a13a' },
    { x: 3.62, y: 2.0, z: -26.4, color: '#2c8286' },
  ], [3.3, -26.45, 1.5, 0.9, 2.0]);
  barrelCluster([
    { x: -22.55, y: 0, z: 18.2, color: '#a8492e' },
    { x: -22.0, y: 0, z: 18.85, color: '#d9a13a' },
  ], [-22.28, 18.5, 1.35, 1.25, 0]);
  barrelCluster([
    { x: 24.6, y: 0, z: -29.8, color: '#2c8286' },
    { x: 25.25, y: 0, z: -30.2, color: '#a8492e' },
    { x: 24.85, y: 0, z: -30.65, color: '#d9a13a' },
  ], [24.9, -30.2, 1.65, 1.5, 0]);
  barrelCluster([
    { x: 32.0, y: 0, z: -9.3, color: '#a8492e' },
    { x: 32.55, y: 0, z: -8.75, color: '#d9a13a' },
  ], [32.27, -9.02, 1.4, 1.45, 0]);
  barrelCluster([
    { x: 36.7, y: 0, z: -29.8, color: '#2c8286' },
  ], [36.7, -29.8, 0.72, 0.72, 0]);

  // Pipe rack along Rustline's east wall.
  for (const [px, py] of [[-24.05, 0.33], [-23.76, 0.33], [-23.47, 0.33], [-23.9, 0.6], [-23.6, 0.6]] as const) {
    propsPipes.push({ r: 0.11, h: 4.0, x: px, y: py, z: 18.5, rotX: Math.PI / 2 });
  }
  addBoxVisual(root, 0.95, 0.14, 0.16, materials.steelDark as THREE.Material, -23.78, 0, 16.6, 0, 0, 0, 'props:pipe-rack:a');
  addBoxVisual(root, 0.95, 0.14, 0.16, materials.steelDark as THREE.Material, -23.78, 0, 20.4, 0, 0, 0, 'props:pipe-rack:b');
  addBoxVisual(root, 0.12, 0.8, 0.12, materials.steelDark as THREE.Material, -24.22, 0, 16.6, 0, 0, 0, 'props:pipe-rack:leg1');
  addBoxVisual(root, 0.12, 0.8, 0.12, materials.steelDark as THREE.Material, -23.34, 0, 20.4, 0, 0, 0, 'props:pipe-rack:leg2');
  propCollider('prop:pipe-rack:col', -23.78, 0, 18.5, 0.98, 1.0, 4.0, 'metal');

  // Traffic cones.
  const coneList: [number, number][] = [
    [-25.0, 7.8], [-18.6, 12.3], [-10.0, 12.3], [7.2, 12.7], [9.5, 11.7],
    [15.2, -23.8], [21.0, -23.8], [-33.3, -21.7], [33.4, -23.7], [37.6, -9.3],
  ];
  const coneBases: BoxInstance[] = [];
  const coneGeo = new THREE.ConeGeometry(0.2, 0.55, 8);
  const coneMesh = new THREE.InstancedMesh(coneGeo, materials.orange as THREE.Material, coneList.length);
  {
    const dummy = new THREE.Object3D();
    coneList.forEach(([cx, cz], i) => {
      dummy.position.set(cx, 0.3, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      coneMesh.setMatrixAt(i, dummy.matrix);
      coneBases.push({ w: 0.42, h: 0.045, d: 0.42, x: cx, y: 0, z: cz });
    });
    coneMesh.instanceMatrix.needsUpdate = true;
    coneMesh.castShadow = true;
    coneMesh.receiveShadow = true;
    coneMesh.name = 'inst:cones';
    root.add(coneMesh);
  }

  // Tire stacks outside 77 Transmissions.
  const tireGeo = new THREE.TorusGeometry(0.34, 0.12, 8, 14);
  const tireTorus: { x: number; y: number; z: number }[] = [];
  for (const [tx, tz] of [[27.6, -30.1], [29.0, -30.1], [35.8, -30.1]] as const) {
    for (let k = 0; k < 4; k++) tireTorus.push({ x: tx, y: 0.13 + k * 0.23, z: tz + (k % 2 === 0 ? 0.02 : -0.02) });
    propCollider(`prop:tires:${tx}:col`, tx, 0, tz, 0.96, 0.98, 0.96, 'plastic');
  }
  {
    const mesh = new THREE.InstancedMesh(tireGeo, materials.rubber as THREE.Material, tireTorus.length);
    const dummy = new THREE.Object3D();
    tireTorus.forEach((t, i) => {
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'inst:tire-stacks';
    root.add(mesh);
  }

  // Dock bollards.
  const bollards: [number, number, number][] = [
    [-31.0, 1.2, -27.15], [-27.5, 1.2, -27.15], [-22.5, 1.2, -27.15], [-19.2, 1.2, -27.15],
    [-4.2, 2.0, -27.15], [-1.1, 2.0, -27.15], [8.2, 2.0, -27.15],
  ];
  bollards.forEach(([bx, base, bz], i) => {
    bollardInstances.push({ r: 0.14, h: 0.55, x: bx, y: base + 0.275, z: bz });
    kit.colliders.push({
      id: `prop:bollard:${i}:col`, shape: 'cylinder', surface: 'metal',
      position: { x: bx, y: base + 0.275, z: bz }, radius: 0.15, halfHeight: 0.275, tag: 'prop',
    });
  });

  // Utility boxes.
  for (const [ux, uz, matKey] of [[-40.75, -10.9, 'steel'], [-13.2, -19.0, 'steel']] as const) {
    addBoxVisual(root, 1.0, 1.25, 0.7, materials[matKey] as THREE.Material, ux, 0, uz, 0, 0, 0, `prop:utility-box:${ux}`);
    addBoxVisual(root, 0.72, 0.18, 0.02, hazardMat, ux, 0.92, uz + 0.36, 0, 0, 0, `prop:utility-box:${ux}:stripe`);
    propCollider(`prop:utility-box:${ux}:col`, ux, 0, uz, 1.04, 1.28, 0.74, 'metal');
  }

  // Dumpster in the back lot.
  addBoxVisual(root, 2.3, 1.15, 1.5, materials.green as THREE.Material, 15.2, 0.14, -32.6, 0, 0, 0, 'prop:dumpster:body');
  addBoxVisual(root, 2.36, 0.1, 1.56, materials.steelDark as THREE.Material, 15.2, 1.29, -32.6, 0, 0, 0, 'prop:dumpster:lid');
  addBoxVisual(root, 2.2, 0.16, 0.1, materials.steelDark as THREE.Material, 15.2, 0, -32.6, 0, 0, 0, 'prop:dumpster:rail');
  propCollider('prop:dumpster:col', 15.2, 0, -32.6, 2.36, 1.42, 1.56, 'metal');

  // Forklift on Saltline Big Dock (static, facing west).
  {
    const baseY = 2.0;
    addBoxVisual(root, 1.9, 0.85, 1.2, materials.yellow as THREE.Material, 6.3, baseY + 0.35, -26.8, 0, 0, 0, 'prop:forklift:body');
    addBoxVisual(root, 0.5, 0.3, 1.24, materials.steelDark as THREE.Material, 6.95, baseY + 0.42, -26.8, 0, 0, 0, 'prop:forklift:counterweight');
    for (const px of [5.92, 6.88]) {
      for (const pz of [-27.32, -26.28]) {
        addBoxVisual(root, 0.08, 1.05, 0.08, materials.steelDark as THREE.Material, px, baseY + 0.9, pz, 0, 0, 0, 'prop:forklift:guard-post');
      }
    }
    addBoxVisual(root, 1.25, 0.07, 1.25, materials.steelDark as THREE.Material, 6.4, baseY + 1.95, -26.8, 0, 0, 0, 'prop:forklift:guard-roof');
    addBoxVisual(root, 0.12, 2.0, 0.12, materials.steelDark as THREE.Material, 5.38, baseY, -27.2, 0, 0, 0, 'prop:forklift:mast1');
    addBoxVisual(root, 0.12, 2.0, 0.12, materials.steelDark as THREE.Material, 5.38, baseY, -26.4, 0, 0, 0, 'prop:forklift:mast2');
    addBoxVisual(root, 0.78, 0.06, 0.14, materials.brushedSteel as THREE.Material, 4.98, baseY + 0.05, -26.98, 0, 0, 0, 'prop:forklift:fork1');
    addBoxVisual(root, 0.78, 0.06, 0.14, materials.brushedSteel as THREE.Material, 4.98, baseY + 0.05, -26.62, 0, 0, 0, 'prop:forklift:fork2');
    for (const wx of [5.78, 6.98]) {
      for (const wz of [-27.4, -26.2]) {
        wheelInstances.push({ r: 0.28, h: 0.2, x: wx, y: baseY + 0.28, z: wz, rotZ: Math.PI / 2 });
      }
    }
    propCollider('prop:forklift:col', 6.0, baseY, -26.8, 2.8, 2.02, 1.32, 'metal');
  }

  // Delivery box truck in the south-east corridor (facing north).
  {
    const tx = 18.0;
    addBoxVisual(root, 2.6, 2.6, 4.2, materials.cream as THREE.Material, tx, 0.65, 32.4, 0, 0, 0, 'prop:truck:cargo');
    addBoxVisual(root, 2.64, 0.42, 3.9, materials.teal as THREE.Material, tx, 1.72, 32.4, 0, 0, 0, 'prop:truck:stripe');
    addBoxVisual(root, 2.45, 2.0, 2.0, materials.teal as THREE.Material, tx, 0.65, 29.25, 0, 0, 0, 'prop:truck:cab');
    addBoxVisual(root, 2.5, 0.28, 0.2, materials.steelDark as THREE.Material, tx, 0.48, 28.2, 0, 0, 0, 'prop:truck:bumper');
    addPlane(root, 2.05, 0.85, windowMat, tx, 2.02, 28.23, Math.PI, 0, 'prop:truck:windshield');
    for (const wx of [tx - 1.15, tx + 1.15]) {
      for (const wz of [29.05, 33.45]) {
        wheelInstances.push({ r: 0.46, h: 0.26, x: wx, y: 0.46, z: wz, rotZ: Math.PI / 2 });
      }
    }
    propCollider('prop:truck:col', tx, 0, 31.4, 2.62, 3.3, 6.4, 'metal');
    kit.obstacles.push({
      id: 'prop:truck:obs', districtId: 'industrial', type: 'vehicle', label: 'Delivery box truck',
      position: { x: tx, y: 0, z: 31.4 }, size: { x: 2.62, y: 3.3, z: 6.4 }, difficulty: 1, tags: ['prop', 'vehicle'],
    });
  }

  // Parked van near the south-east corner.
  {
    const vx = 36.0;
    addBoxVisual(root, 2.3, 1.55, 4.4, materials.cream as THREE.Material, vx, 0.55, 22.4, 0, 0, 0, 'prop:van:body');
    addBoxVisual(root, 2.34, 0.34, 4.3, materials.steelDark as THREE.Material, vx, 0.36, 22.4, 0, 0, 0, 'prop:van:skirt');
    addBoxVisual(root, 2.32, 0.34, 4.0, materials.orange as THREE.Material, vx, 1.15, 22.55, 0, 0, 0, 'prop:van:stripe');
    addPlane(root, 1.9, 0.7, windowMat, vx, 1.55, 20.18, Math.PI, 0, 'prop:van:windshield');
    for (const wx of [vx - 1.05, vx + 1.05]) {
      for (const wz of [21.1, 23.9]) {
        wheelInstances.push({ r: 0.38, h: 0.22, x: wx, y: 0.38, z: wz, rotZ: Math.PI / 2 });
      }
    }
    propCollider('prop:van:col', vx, 0, 22.4, 2.32, 2.15, 4.5, 'metal');
    kit.obstacles.push({
      id: 'prop:van:obs', districtId: 'industrial', type: 'vehicle', label: 'Parked delivery van',
      position: { x: vx, y: 0, z: 22.4 }, size: { x: 2.32, y: 2.15, z: 4.5 }, difficulty: 1, tags: ['prop', 'vehicle'],
    });
  }

  // Practical street lamps (visual + pole colliders).
  const lampEmissiveMat = new THREE.MeshStandardMaterial({
    color: '#ffe3b4', emissive: '#ffbe70', emissiveIntensity: 1.6, roughness: 0.35, metalness: 0,
  });
  const lampDefs: { x: number; z: number; dx: number; dz: number }[] = [
    { x: -36.8, z: 6.75, dx: -0.2, dz: -1 },
    { x: -14.5, z: -8.2, dx: 0.35, dz: 1 },
    { x: 19.6, z: 16.6, dx: -0.2, dz: -1 },
    { x: 10.8, z: -21.5, dx: 0.0, dz: 1 },
  ];
  lampDefs.forEach((l, i) => {
    const len = Math.hypot(l.dx, l.dz) || 1;
    const dx = l.dx / len;
    const dz = l.dz / len;
    const yaw = Math.atan2(dx, dz);
    lampPoles.push({ r: 0.085, h: 6.2, x: l.x, y: 3.1, z: l.z });
    lampArms.push({ w: 0.075, h: 0.075, d: 1.5, x: l.x + dx * 0.72, y: 6.13, z: l.z + dz * 0.72, rotY: yaw });
    lampHeads.push({ w: 0.34, h: 0.13, d: 0.6, x: l.x + dx * 1.42, y: 6.0, z: l.z + dz * 1.42, rotY: yaw });
    kit.colliders.push({
      id: `prop:lamp:${i}:col`, shape: 'cylinder', surface: 'metal',
      position: { x: l.x, y: 3.1, z: l.z }, radius: 0.1, halfHeight: 3.1, tag: 'prop',
    });
  });

  // ---- build instanced detail meshes --------------------------------------
  buildBoxInstances(root, fencePosts, materials.steelDark as THREE.Material, 'inst:fence-posts');
  buildBoxInstances(root, fenceRailBars, materials.steelDark as THREE.Material, 'inst:fence-rails');
  buildPlaneInstances(root, fencePanels, chainMat, 'inst:fence-panels');
  buildCylInstances(root, railPostParts, materials.brushedSteel as THREE.Material, 'inst:rail-posts');
  buildBoxInstances(root, railBasePlates, materials.steelDark as THREE.Material, 'inst:rail-bases');
  buildBoxInstances(root, pipeSupportBoxes, materials.steelDark as THREE.Material, 'inst:pipe-supports');
  buildBoxInstances(root, propsPallets, materials.plywood as THREE.Material, 'inst:pallets');
  buildBoxInstances(root, propsCrates, materials.wood as THREE.Material, 'inst:crates');
  buildCylInstances(root, propsBarrels, propPaintMat, 'inst:barrels');
  buildCylInstances(root, propsPipes, materials.rust as THREE.Material, 'inst:props-pipes');
  buildBoxInstances(root, coneBases, materials.steelDark as THREE.Material, 'inst:cone-bases');
  buildCylInstances(root, bollardInstances, materials.brushedSteel as THREE.Material, 'inst:bollards');
  buildCylInstances(root, wheelInstances, materials.rubber as THREE.Material, 'inst:wheels');
  buildCylInstances(root, lampPoles, materials.steelDark as THREE.Material, 'inst:lamp-poles');
  buildBoxInstances(root, lampArms, materials.steelDark as THREE.Material, 'inst:lamp-arms');
  buildBoxInstances(root, lampHeads, lampEmissiveMat, 'inst:lamp-heads');
  buildCylInstances(root, pipeVentInstances, materials.steelDark as THREE.Material, 'inst:pipe-vents');
  buildBoxInstances(root, acInstances, materials.steel as THREE.Material, 'inst:roof-ac');
  buildBoxInstances(root, containerRibs, ribMat, 'inst:container-ribs');
  buildBoxInstances(root, containerCastings, materials.steelDark as THREE.Material, 'inst:container-castings');
  buildPlaneInstances(root, containerDoors, containerDoorMat, 'inst:container-doors');
  for (let i = 0; i < containerLabels.length; i++) {
    const lb = containerLabels[i];
    addPlane(root, lb.w, lb.h, lb.mat, lb.x, lb.y, lb.z, lb.rotY, 0, `label:container:${i}`);
  }

  // ---- spawns, landmarks, bounds ------------------------------------------
  kit.addSpawn('industrial:spawn', 'West Gate — Dockyard Works', -32, 0, 0, -Math.PI / 2, 'spawn');
  kit.addSpawn('industrial:cp:warehouse', 'Warehouse Row', -24, 0, -18.0, Math.PI, 'checkpoint');
  kit.addSpawn('industrial:cp:containers', 'Container Yard Roll-In', -28, 0, 10.0, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('industrial:cp:biggap', 'Big Gap — Saltline Dock', 0.5, 2.0, -24.6, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('industrial:cp:gantry', 'Gantry Crane Approach', 28, 0, -2.0, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('industrial:cp:catwalk', 'Catwalk Landing', 23.5, 2.4, -25.0, -Math.PI / 2, 'checkpoint');

  kit.addLandmark('industrial:lm:gantry', 'Dockyard Gantry Crane', 'Rust-yellow portal crane straddling the east avenue, 17 m of harbor silhouette.', 37, 14, 0, 18);
  kit.addLandmark('industrial:lm:mural', 'Container Wall Mural', 'Painted "LOW TIDE" sunset mural across two stacked shipping containers.', -9, 2.6, 25.4, 10);
  kit.addLandmark('industrial:lm:warehouse-row', 'Warehouse Row', 'Brick warehouse, loading docks, sawtooth roofs and the Saltline Supply shed.', -24, 5, -27.5, 16);
  kit.addLandmark('industrial:lm:big-gap', 'Catwalk Big Gap', '4.5 m gap at 2.4 m between the Saltline catwalk decks — land, grind the rails, drop out east.', 18.25, 2.4, -25, 6);
  kit.addLandmark('industrial:lm:77', '77 Transmissions', 'Garage workshop with tire stacks, fire escape and the Kook Proof rooftop billboard.', 34, 3.5, -31, 9);

  return kit.finalize({ min: { x: -46, y: -5, z: -46 }, max: { x: 46, y: 32, z: 46 } });
}


