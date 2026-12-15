/**
 * Embarcadero Plaza — the hero district of GRIPTAPE.
 *
 * A sun-baked coastal civic plaza at golden hour: octagonal Sunburst Fountain,
 * marble promenade ledges, a five-stair terrace, mural wall + stage, coffee
 * kiosk, planter gap line, a wide mural bank and a dense stucco/art-deco
 * perimeter. Everything is authored in district-local coordinates around
 * (0, 0, 0); the world integrator offsets the root.
 *
 * Ground collision is supplied globally at y=0. This builder adds a layered
 * visual apron (y≈0.014–0.023) plus colliders only for raised geometry.
 */
import * as THREE from 'three';
import type {
  ColliderSpec,
  DistrictBuild,
  GrindTarget,
  SurfaceKind,
  Vec3,
} from '../../contracts';
import { materials, makeTextTexture } from '../../rendering/Materials';
import { DistrictKit } from '../kit/DistrictKit';

// ---------------------------------------------------------------------------
// Shared helpers / unit geometry
// ---------------------------------------------------------------------------
type MK = keyof typeof materials;

const mat = (key: MK): THREE.Material => materials[key] as THREE.Material;

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

const PAL = {
  ink: '#1a1615',
  cream: '#f5ead6',
  coral: '#e5613f',
  brick: '#a8412f',
  terracotta: '#c66a4a',
  teal: '#1f8a8c',
  deepTeal: '#1f5f70',
  seafoam: '#8fd0c8',
  marigold: '#f2b33d',
  gold: '#ffd166',
  pink: '#e3437a',
  purple: '#7a3ea8',
  lime: '#b9d44a',
  wood: '#a06d3f',
  sand: '#e3c58d',
} as const;

const FONT_DISPLAY = 'Impact, "Arial Narrow Bold", "Arial Black", sans-serif';
const FONT_MONO = '"Courier New", "Lucida Console", monospace';
const FONT_SERIF = 'Georgia, "Times New Roman", serif';

function qY(rotY: number) {
  const h = rotY * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

function rotXZ(x: number, z: number, rot: number): [number, number] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [x * c + z * s, -x * s + z * c];
}

interface Xform {
  p: [number, number, number];
  r?: [number, number, number];
  s?: [number, number, number];
}

function addInstances(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  list: Xform[],
  opts: { name?: string; shadow?: boolean; receive?: boolean; renderOrder?: number } = {},
): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geometry, material, Math.max(1, list.length));
  const dummy = new THREE.Object3D();
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    dummy.position.set(t.p[0], t.p[1], t.p[2]);
    const r = t.r ?? [0, 0, 0];
    dummy.rotation.set(r[0], r[1], r[2], 'YXZ');
    const s = t.s ?? [1, 1, 1];
    dummy.scale.set(s[0], s[1], s[2]);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  }
  im.count = list.length;
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = opts.shadow ?? false;
  im.receiveShadow = opts.receive ?? true;
  im.frustumCulled = false;
  im.name = opts.name ?? 'instances';
  if (opts.renderOrder !== undefined) im.renderOrder = opts.renderOrder;
  parent.add(im);
  return im;
}

function flatPlane(
  kit: DistrictKit,
  w: number,
  d: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  name: string,
  rotY = 0,
  receiveShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
  mesh.rotation.set(-Math.PI / 2, rotY, 0, 'YXZ');
  mesh.position.set(x, y, z);
  mesh.receiveShadow = receiveShadow;
  mesh.castShadow = false;
  mesh.name = name;
  kit.root.add(mesh);
  return mesh;
}

function flatCircle(
  kit: DistrictKit,
  radius: number,
  segments: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  name: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, segments), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = name;
  kit.root.add(mesh);
  return mesh;
}

function addBoxCollider(
  kit: DistrictKit,
  id: string,
  x: number,
  y: number,
  z: number,
  hx: number,
  hy: number,
  hz: number,
  surface: SurfaceKind,
  tag: string,
  rotY = 0,
): void {
  const spec: ColliderSpec = {
    id,
    shape: 'cuboid',
    surface,
    position: { x, y, z },
    halfExtents: { x: hx, y: hy, z: hz },
    tag,
  };
  if (rotY) spec.rotation = qY(rotY);
  kit.colliders.push(spec);
}

function addCylinderCollider(
  kit: DistrictKit,
  id: string,
  x: number,
  y: number,
  z: number,
  radius: number,
  halfHeight: number,
  surface: SurfaceKind,
  tag: string,
): void {
  kit.colliders.push({
    id,
    shape: 'cylinder',
    surface,
    position: { x, y, z },
    radius,
    halfHeight,
    tag,
  });
}

function tiledMaterial(key: MK, repeatX: number, repeatY: number): THREE.Material {
  const src = mat(key) as THREE.MeshStandardMaterial;
  const clone = src.clone() as THREE.MeshStandardMaterial;
  if (src.map) {
    const map = src.map.clone();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(Math.max(1, repeatX), Math.max(1, repeatY));
    map.needsUpdate = true;
    clone.map = map;
  }
  clone.needsUpdate = true;
  return clone;
}

// ---------------------------------------------------------------------------
// Canvas texture helpers (SSR-safe: never touch document in node)
// ---------------------------------------------------------------------------
type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

function makeTex(pxW: number, pxH: number, draw: DrawFn): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const tex = makeTextTexture(draw, pxW, pxH, { srgb: true });
    tex.anisotropy = 4;
    return tex;
  } catch {
    return null;
  }
}

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function grain(ctx: CanvasRenderingContext2D, w: number, h: number, seed = 3, alpha = 0.08): void {
  const rnd = prng(seed);
  ctx.save();
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(26,22,21,${(rnd() * alpha).toFixed(3)})`;
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.4, 1 + rnd() * 2.4);
  }
  ctx.restore();
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  weight: string,
  family: string,
): number {
  let size = Math.max(10, startSize);
  while (size > 9) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

function brandDraw(
  title: string,
  sub: string,
  bg: string,
  fg: string,
  accent: string,
): DrawFn {
  return (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    grain(ctx, w, h, 11, 0.07);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, h * 0.07);
    ctx.fillRect(0, h * 0.93, w, h * 0.07);
    ctx.strokeStyle = fg;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(2, h * 0.018);
    ctx.strokeRect(w * 0.014, h * 0.12, w * 0.972, h * 0.76);
    ctx.globalAlpha = 1;
    // little zine corner stars
    ctx.fillStyle = accent;
    for (const sx of [0.045, 0.955]) {
      ctx.beginPath();
      ctx.arc(w * sx, h * 0.13, h * 0.022, 0, Math.PI * 2);
      ctx.fill();
    }
    const size = fitFont(ctx, title, w * 0.88, h * (sub ? 0.5 : 0.58), '900', FONT_DISPLAY);
    ctx.font = `900 ${size}px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.fillText(title, w / 2, h * (sub ? 0.43 : 0.52));
    if (sub) {
      const subSize = fitFont(ctx, sub, w * 0.84, h * 0.2, '700', FONT_MONO);
      ctx.font = `700 ${subSize}px ${FONT_MONO}`;
      ctx.fillStyle = accent;
      ctx.fillText(sub, w / 2, h * 0.78);
    }
    // rough paint edge
    ctx.strokeStyle = 'rgba(26,22,21,0.35)';
    ctx.lineWidth = Math.max(1, h * 0.012);
    ctx.beginPath();
    ctx.moveTo(w * 0.03, h * 0.9);
    ctx.lineTo(w * 0.4, h * 0.895);
    ctx.stroke();
  };
}

function drawWindow(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#e9dcc4';
  ctx.fillRect(0, 0, w, h);
  // shutters
  ctx.fillStyle = '#b86545';
  ctx.fillRect(0, 0, w * 0.145, h);
  ctx.fillRect(w * 0.855, 0, w * 0.145, h);
  ctx.strokeStyle = 'rgba(74,37,26,0.5)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 12; i++) {
    const y = (i / 12) * h;
    ctx.beginPath();
    ctx.moveTo(w * 0.02, y);
    ctx.lineTo(w * 0.125, y);
    ctx.moveTo(w * 0.875, y);
    ctx.lineTo(w * 0.98, y);
    ctx.stroke();
  }
  // glass
  const gx = w * 0.17;
  const gy = h * 0.07;
  const gw = w * 0.66;
  const gh = h * 0.84;
  const grad = ctx.createLinearGradient(gx, gy, gx + gw, gy + gh);
  grad.addColorStop(0, '#2a505b');
  grad.addColorStop(0.45, '#3f7078');
  grad.addColorStop(0.72, '#24454f');
  grad.addColorStop(1, '#18323b');
  ctx.fillStyle = grad;
  ctx.fillRect(gx, gy, gw, gh);
  // warm reflection / interior
  const warm = ctx.createRadialGradient(gx + gw * 0.22, gy + gh * 0.72, 2, gx + gw * 0.3, gy + gh * 0.7, gw * 0.7);
  warm.addColorStop(0, 'rgba(255,196,120,0.55)');
  warm.addColorStop(1, 'rgba(255,196,120,0)');
  ctx.fillStyle = warm;
  ctx.fillRect(gx, gy, gw, gh);
  ctx.strokeStyle = 'rgba(245,234,214,0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(gx + gw * 0.15, gy + gh);
  ctx.lineTo(gx + gw * 0.72, gy);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(245,234,214,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gx + gw * 0.38, gy + gh);
  ctx.lineTo(gx + gw * 0.95, gy);
  ctx.stroke();
  // mullions + frame
  ctx.fillStyle = '#efe3cc';
  ctx.fillRect(gx + gw * 0.485, gy, w * 0.028, gh);
  ctx.fillRect(gx, gy + gh * 0.44, gw, h * 0.03);
  ctx.strokeStyle = '#d7c5a8';
  ctx.lineWidth = 7;
  ctx.strokeRect(gx, gy, gw, gh);
  // sill
  ctx.fillStyle = '#d7c5a8';
  ctx.fillRect(w * 0.1, h * 0.925, w * 0.8, h * 0.05);
  ctx.fillStyle = 'rgba(26,22,21,0.3)';
  ctx.fillRect(w * 0.1, h * 0.975, w * 0.8, h * 0.012);
}

function drawStorefront(style: 'arcade' | 'shops'): DrawFn {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const arch = (x: number, y: number, aw: number, ah: number): void => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x, y + ah);
      ctx.lineTo(x, y + aw * 0.5);
      ctx.arc(x + aw / 2, y + aw * 0.5, aw / 2, Math.PI, 0);
      ctx.lineTo(x + aw, y + ah);
      ctx.closePath();
      ctx.fillStyle = '#e9dcc4';
      ctx.fill();
      ctx.strokeStyle = 'rgba(70,52,36,0.35)';
      ctx.lineWidth = 3;
      ctx.stroke();
      // interior glass
      ctx.beginPath();
      ctx.moveTo(x + aw * 0.09, y + ah - 4);
      ctx.lineTo(x + aw * 0.09, y + aw * 0.5);
      ctx.arc(x + aw / 2, y + aw * 0.5, aw * 0.41, Math.PI, 0);
      ctx.lineTo(x + aw * 0.91, y + ah - 4);
      ctx.closePath();
      const g = ctx.createLinearGradient(x, y, x + aw, y + ah);
      g.addColorStop(0, '#1b3d46');
      g.addColorStop(0.55, '#2d5c66');
      g.addColorStop(1, '#122b33');
      ctx.fillStyle = g;
      ctx.fill();
      const warm = ctx.createRadialGradient(x + aw * 0.55, y + ah * 0.65, 3, x + aw * 0.55, y + ah * 0.65, aw * 0.55);
      warm.addColorStop(0, 'rgba(255,184,95,0.5)');
      warm.addColorStop(1, 'rgba(255,184,95,0)');
      ctx.fillStyle = warm;
      ctx.fill();
      ctx.strokeStyle = 'rgba(245,234,214,0.6)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(x + aw * 0.2, y + ah * 0.95);
      ctx.lineTo(x + aw * 0.72, y + aw * 0.32);
      ctx.stroke();
      // door / mullion
      ctx.fillStyle = 'rgba(233,220,196,0.9)';
      ctx.fillRect(x + aw * 0.48, y + aw * 0.42, 4, ah - aw * 0.42);
      ctx.fillRect(x + aw * 0.12, y + ah * 0.62, aw * 0.76, 3);
      ctx.fillStyle = '#b86545';
      ctx.fillRect(x + aw * 0.08, y + ah - 7, aw * 0.84, 7);
      ctx.restore();
    };
    if (style === 'arcade') {
      // stone entablature
      ctx.fillStyle = '#e9dcc4';
      ctx.fillRect(0, 0, w, h * 0.1);
      ctx.fillStyle = 'rgba(122,90,60,0.25)';
      ctx.fillRect(0, h * 0.085, w, h * 0.015);
      const aw = w / 3.25;
      for (let i = 0; i < 3; i++) {
        arch(w * 0.035 + i * aw, h * 0.14, aw * 0.88, h * 0.79);
      }
      // column bases
      ctx.fillStyle = '#d9c8aa';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(w * 0.006 + i * aw * 1.01, h * 0.87, w * 0.018, h * 0.1);
      }
    } else {
      // modern-ish shopfront: big glazing + centre door
      ctx.fillStyle = '#e9dcc4';
      ctx.fillRect(0, 0, w, h * 0.08);
      ctx.fillRect(0, h * 0.82, w, h * 0.18);
      const gw = w * 0.38;
      for (let i = 0; i < 2; i++) {
        const gx = w * 0.035 + i * (gw + w * 0.055);
        ctx.fillStyle = '#1d414a';
        ctx.fillRect(gx, h * 0.14, gw, h * 0.66);
        const warm = ctx.createLinearGradient(gx, h * 0.6, gx + gw, h * 0.14);
        warm.addColorStop(0, 'rgba(255,190,110,0.5)');
        warm.addColorStop(0.6, 'rgba(255,190,110,0.06)');
        warm.addColorStop(1, 'rgba(255,190,110,0)');
        ctx.fillStyle = warm;
        ctx.fillRect(gx, h * 0.14, gw, h * 0.66);
        ctx.strokeStyle = 'rgba(245,234,214,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(gx + gw * 0.15, h * 0.8);
        ctx.lineTo(gx + gw * 0.65, h * 0.14);
        ctx.stroke();
        ctx.strokeStyle = '#e9dcc4';
        ctx.lineWidth = 4;
        ctx.strokeRect(gx, h * 0.14, gw, h * 0.66);
        ctx.fillStyle = '#e9dcc4';
        ctx.fillRect(gx + gw * 0.47, h * 0.14, 3, h * 0.66);
      }
      // door
      ctx.fillStyle = '#17343c';
      ctx.fillRect(w * 0.84, h * 0.2, w * 0.13, h * 0.62);
      ctx.fillStyle = 'rgba(255,184,95,0.5)';
      ctx.fillRect(w * 0.865, h * 0.23, w * 0.08, h * 0.28);
      ctx.strokeStyle = '#e9dcc4';
      ctx.lineWidth = 4;
      ctx.strokeRect(w * 0.84, h * 0.2, w * 0.13, h * 0.62);
    }
    grain(ctx, w, h, 21, 0.05);
  };
}

function drawRailing(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#2c3136';
  ctx.fillRect(0, 0, w, h * 0.07);
  ctx.fillRect(0, h * 0.92, w, h * 0.08);
  for (let i = 0; i < 13; i++) {
    const x = (i / 12) * (w - 6) + 3;
    ctx.fillRect(x, 0, 3, h);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(0, h * 0.01, w, 2);
}

function drawStripes(a: string, b: string): DrawFn {
  return (ctx, w, h) => {
    ctx.fillStyle = a;
    ctx.fillRect(0, 0, w, h);
    const n = 8;
    ctx.fillStyle = b;
    for (let i = 0; i < n; i += 2) {
      ctx.fillRect((i / n) * w, 0, w / n, h);
    }
    ctx.fillStyle = 'rgba(26,22,21,0.22)';
    ctx.fillRect(0, h * 0.9, w, h * 0.1);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 0, w, h * 0.05);
  };
}

function drawCompass(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2;
  const R = w * 0.485;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  // marble inlay base
  ctx.fillStyle = '#efe2c8';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, w, h, 41, 0.06);
  // outer terracotta ring
  ctx.strokeStyle = PAL.terracotta;
  ctx.lineWidth = w * 0.055;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.93, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = PAL.teal;
  ctx.lineWidth = w * 0.01;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.895, 0, Math.PI * 2);
  ctx.stroke();
  // 16-point star
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const long = i % 2 === 0 ? R * 0.78 : R * 0.5;
    const half = Math.PI / 16;
    const colors = i % 2 === 0
      ? [PAL.marigold, PAL.teal]
      : [PAL.cream, PAL.coral];
    for (let side = 0; side < 2; side++) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a - half * (side ? 1 : 0)) * long, cy + Math.sin(a - half * (side ? 1 : 0)) * long);
      ctx.lineTo(cx + Math.cos(a) * long, cy + Math.sin(a) * long);
      ctx.closePath();
      ctx.fillStyle = colors[side];
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  // inner brass ring + sun
  ctx.strokeStyle = PAL.gold;
  ctx.lineWidth = w * 0.012;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = PAL.marigold;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w * 0.008;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.14, 0, Math.PI * 2);
  ctx.stroke();
  // sun rays in the middle
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w * 0.006;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.16, cy + Math.sin(a) * R * 0.16);
    ctx.lineTo(cx + Math.cos(a) * R * 0.25, cy + Math.sin(a) * R * 0.25);
    ctx.stroke();
  }
  // cardinal letters
  const letters: Array<[string, number, number]> = [
    ['N', 0, -1],
    ['E', 1, 0],
    ['S', 0, 1],
    ['W', -1, 0],
  ];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(w * 0.075)}px ${FONT_DISPLAY}`;
  for (const [ch, dx, dy] of letters) {
    ctx.fillStyle = PAL.ink;
    ctx.fillText(ch, cx + dx * R * 0.81, cy + dy * R * 0.81);
  }
  // numbers 1–12 around the rim
  ctx.font = `700 ${Math.round(w * 0.024)}px ${FONT_MONO}`;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2 + Math.PI / 12;
    ctx.fillStyle = PAL.cream;
    ctx.fillText(String(i + 1).padStart(2, '0'), cx + Math.cos(a) * R * 0.85, cy + Math.sin(a) * R * 0.85);
  }
  ctx.restore();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w * 0.008;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.985, 0, Math.PI * 2);
  ctx.stroke();
}

function drawSkaterSilhouette(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = PAL.ink;
  ctx.fillStyle = PAL.ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // board
  ctx.save();
  ctx.translate(0, s * 0.72);
  ctx.rotate(-0.18);
  ctx.fillRect(-s * 0.5, -s * 0.035, s, s * 0.07);
  ctx.beginPath();
  ctx.arc(-s * 0.32, s * 0.07, s * 0.05, 0, Math.PI * 2);
  ctx.arc(s * 0.32, s * 0.07, s * 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // legs
  ctx.lineWidth = s * 0.09;
  ctx.beginPath();
  ctx.moveTo(-s * 0.08, s * 0.28);
  ctx.lineTo(-s * 0.18, s * 0.5);
  ctx.lineTo(-s * 0.3, s * 0.68);
  ctx.moveTo(s * 0.08, s * 0.28);
  ctx.lineTo(s * 0.18, s * 0.48);
  ctx.lineTo(s * 0.3, s * 0.68);
  ctx.stroke();
  // torso
  ctx.lineWidth = s * 0.15;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.28);
  ctx.lineTo(-s * 0.02, s * 0.02);
  ctx.stroke();
  // arms
  ctx.lineWidth = s * 0.065;
  ctx.beginPath();
  ctx.moveTo(-s * 0.02, s * 0.06);
  ctx.lineTo(-s * 0.26, s * 0.16);
  ctx.lineTo(-s * 0.38, s * 0.04);
  ctx.moveTo(-s * 0.02, s * 0.06);
  ctx.lineTo(s * 0.22, s * 0.18);
  ctx.lineTo(s * 0.34, s * 0.05);
  ctx.stroke();
  // head
  ctx.beginPath();
  ctx.arc(-s * 0.025, -s * 0.11, s * 0.075, 0, Math.PI * 2);
  ctx.fill();
  // cap brim
  ctx.fillRect(-s * 0.09, -s * 0.16, s * 0.16, s * 0.03);
  ctx.restore();
}

function drawMural(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1f6d7d');
  sky.addColorStop(0.48, '#47a39b');
  sky.addColorStop(0.72, '#f2a66a');
  sky.addColorStop(1, '#f7d09a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // sun + halo
  const sx = w * 0.7;
  const sy = h * 0.35;
  const sr = h * 0.22;
  const halo = ctx.createRadialGradient(sx, sy, sr * 0.2, sx, sy, sr * 2.3);
  halo.addColorStop(0, 'rgba(255,209,102,0.55)');
  halo.addColorStop(0.5, 'rgba(255,176,103,0.18)');
  halo.addColorStop(1, 'rgba(255,176,103,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,209,102,0.7)';
  ctx.lineWidth = h * 0.018;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(sx + Math.cos(a) * sr * 1.18, sy + Math.sin(a) * sr * 1.18);
    ctx.lineTo(sx + Math.cos(a) * sr * (i % 2 ? 1.36 : 1.6), sy + Math.sin(a) * sr * (i % 2 ? 1.36 : 1.6));
    ctx.stroke();
  }
  ctx.fillStyle = PAL.gold;
  ctx.beginPath();
  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.terracotta;
  ctx.lineWidth = h * 0.012;
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  // waves
  const bands = [
    ['#0f4b58', 0.62, 0.11],
    ['#1f8a8c', 0.7, 0.12],
    ['#4fb3b0', 0.79, 0.13],
    ['#8fd0c8', 0.88, 0.16],
  ] as const;
  for (let bi = 0; bi < bands.length; bi++) {
    const [color, y0, amp] = bands[bi];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * y0);
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const x = t * w;
      const yy = h * y0 + Math.sin(t * Math.PI * (2 + bi) + bi * 1.7) * h * amp * 0.35;
      ctx.lineTo(x, yy);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  }
  // foam curls
  ctx.strokeStyle = 'rgba(245,234,214,0.7)';
  ctx.lineWidth = h * 0.008;
  for (let i = 0; i < 8; i++) {
    const x = w * (0.06 + i * 0.125);
    const y = h * (0.73 + (i % 3) * 0.045);
    ctx.beginPath();
    ctx.arc(x, y, h * (0.03 + (i % 2) * 0.018), Math.PI * 0.15, Math.PI * 1.1);
    ctx.stroke();
  }
  // lettering
  ctx.save();
  ctx.translate(w * 0.045, h * 0.31);
  ctx.rotate(-0.025);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const title = 'MARISOL BAY';
  const size = fitFont(ctx, title, w * 0.6, h * 0.33, '900', FONT_DISPLAY);
  ctx.font = `900 ${size}px ${FONT_DISPLAY}`;
  ctx.fillStyle = 'rgba(26,22,21,0.6)';
  ctx.fillText(title, h * 0.012, h * 0.012);
  ctx.fillStyle = PAL.cream;
  ctx.fillText(title, 0, 0);
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = Math.max(2, h * 0.008);
  ctx.strokeText(title, 0, 0);
  ctx.font = `700 ${Math.round(h * 0.045)}px ${FONT_MONO}`;
  ctx.fillStyle = PAL.marigold;
  ctx.fillText('SUNSET SESSIONS  ·  EST. 1912  ·  MARISOL BAY REC DEPT', 2, h * 0.105);
  ctx.restore();
  // skater
  drawSkaterSilhouette(ctx, w * 0.49, h * 0.42, h * 0.34);
  // griptape sticker
  ctx.save();
  ctx.translate(w * 0.86, h * 0.11);
  ctx.rotate(0.06);
  ctx.fillStyle = PAL.marigold;
  ctx.fillRect(-h * 0.12, -h * 0.05, h * 0.24, h * 0.1);
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = Math.max(2, h * 0.008);
  ctx.strokeRect(-h * 0.12, -h * 0.05, h * 0.24, h * 0.1);
  ctx.fillStyle = PAL.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * 0.052)}px ${FONT_DISPLAY}`;
  ctx.fillText('GRIPTAPE', 0, 0);
  ctx.restore();
  // stencilled credit + drips
  ctx.font = `700 ${Math.round(h * 0.032)}px ${FONT_MONO}`;
  ctx.fillStyle = 'rgba(26,22,21,0.7)';
  ctx.fillText('PAINTED BY THE PLAZA REGULARS  ·  NO. 07', w * 0.04, h * 0.955);
  grain(ctx, w, h, 17, 0.05);
}

function drawPoster(variant: number): DrawFn {
  return (ctx, w, h) => {
    ctx.fillStyle = variant === 1 ? '#f2b33d' : variant === 2 ? '#f5ead6' : '#e5613f';
    ctx.fillRect(0, 0, w, h);
    // torn / pasted edges
    ctx.fillStyle = 'rgba(245,234,214,0.22)';
    for (let i = 0; i < 12; i++) {
      const r = prng(variant * 17 + i);
      ctx.fillRect(r() * w, r() * h, r() * 14, r() * 5);
    }
    ctx.strokeStyle = PAL.ink;
    ctx.lineWidth = Math.max(2, w * 0.014);
    ctx.strokeRect(w * 0.05, h * 0.04, w * 0.9, h * 0.92);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (variant === 0) {
      ctx.fillStyle = PAL.cream;
      ctx.font = `900 ${Math.round(w * 0.2)}px ${FONT_DISPLAY}`;
      ctx.fillText('PLAZA', w / 2, h * 0.2);
      ctx.fillText('JAM', w / 2, h * 0.37);
      ctx.font = `700 ${Math.round(w * 0.075)}px ${FONT_MONO}`;
      ctx.fillText('SIDEWALK RADIO 101.3', w / 2, h * 0.53);
      ctx.fillStyle = PAL.ink;
      ctx.font = `700 ${Math.round(w * 0.09)}px ${FONT_MONO}`;
      ctx.fillText('SAT 5PM', w / 2, h * 0.68);
      ctx.fillText('ALL AGES · FREE', w / 2, h * 0.8);
    } else if (variant === 1) {
      ctx.fillStyle = PAL.ink;
      ctx.font = `900 ${Math.round(w * 0.15)}px ${FONT_DISPLAY}`;
      ctx.fillText('LOW TIDE', w / 2, h * 0.2);
      ctx.fillText('WHEELS', w / 2, h * 0.36);
      ctx.fillStyle = PAL.teal;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.6, w * 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PAL.cream;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.6, w * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PAL.ink;
      ctx.font = `700 ${Math.round(w * 0.075)}px ${FONT_MONO}`;
      ctx.fillText('54MM CONICALS', w / 2, h * 0.82);
      ctx.fillText('GRIP IT & RIP IT', w / 2, h * 0.9);
    } else {
      ctx.fillStyle = PAL.ink;
      ctx.font = `900 ${Math.round(w * 0.14)}px ${FONT_DISPLAY}`;
      ctx.fillText('LOST:', w / 2, h * 0.16);
      ctx.fillText('ONE WHEEL', w / 2, h * 0.32);
      ctx.font = `700 ${Math.round(w * 0.065)}px ${FONT_MONO}`;
      ctx.fillText('REWARD: GOOD KARMA', w / 2, h * 0.5);
      ctx.fillText('ASK AT CURB APPEAL', w / 2, h * 0.6);
      ctx.fillStyle = PAL.terracotta;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.77, w * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PAL.ink;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.77, w * 0.075, 0, Math.PI * 2);
      ctx.fill();
    }
    grain(ctx, w, h, 9 + variant, 0.09);
  };
}

function drawMenu(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#5f3d28';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1e2a27';
  ctx.fillRect(w * 0.045, h * 0.035, w * 0.91, h * 0.93);
  ctx.strokeStyle = 'rgba(245,234,214,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(w * 0.07, h * 0.06, w * 0.86, h * 0.88);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PAL.cream;
  ctx.font = `900 ${Math.round(w * 0.15)}px ${FONT_DISPLAY}`;
  ctx.fillText('POE & CO.', w / 2, h * 0.12);
  ctx.font = `700 ${Math.round(w * 0.085)}px ${FONT_MONO}`;
  ctx.fillStyle = PAL.marigold;
  ctx.fillText('COFFEE', w / 2, h * 0.2);
  ctx.strokeStyle = 'rgba(245,234,214,0.45)';
  ctx.beginPath();
  ctx.moveTo(w * 0.16, h * 0.25);
  ctx.lineTo(w * 0.84, h * 0.25);
  ctx.stroke();
  const items: Array<[string, string]> = [
    ['DRIP', '3'],
    ['COLD BREW', '4'],
    ['CORTADO', '4.5'],
    ['SUNRISE LATTE', '5'],
    ['PASTELITO', '3'],
  ];
  ctx.textAlign = 'left';
  for (let i = 0; i < items.length; i++) {
    const y = h * (0.34 + i * 0.105);
    ctx.fillStyle = PAL.cream;
    ctx.font = `700 ${Math.round(w * 0.062)}px ${FONT_MONO}`;
    ctx.fillText(items[i][0], w * 0.12, y);
    ctx.textAlign = 'right';
    ctx.fillText(items[i][1], w * 0.88, y);
    ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(245,234,214,0.18)';
    ctx.beginPath();
    ctx.moveTo(w * 0.12, y + h * 0.04);
    ctx.lineTo(w * 0.88, y + h * 0.04);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = PAL.seafoam;
  ctx.font = `700 ${Math.round(w * 0.048)}px ${FONT_MONO}`;
  ctx.fillText('MARISOL BAY · EST. 2016', w / 2, h * 0.93);
}

function drawKioskWindow(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#122e35';
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * 0.55, h * 0.55, 4, w * 0.55, h * 0.55, w * 0.55);
  glow.addColorStop(0, 'rgba(255,182,94,0.75)');
  glow.addColorStop(0.55, 'rgba(255,160,70,0.25)');
  glow.addColorStop(1, 'rgba(255,160,70,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  // espresso machine + hanging bulbs
  ctx.fillStyle = 'rgba(26,22,21,0.6)';
  ctx.fillRect(w * 0.12, h * 0.58, w * 0.23, h * 0.24);
  ctx.fillRect(w * 0.68, h * 0.5, w * 0.16, h * 0.3);
  ctx.strokeStyle = 'rgba(255,224,166,0.75)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const x = w * (0.3 + i * 0.2);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h * 0.14);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,224,166,0.9)';
    ctx.beginPath();
    ctx.arc(x, h * 0.18, h * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = PAL.cream;
  ctx.font = `900 ${Math.round(w * 0.1)}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ORDER HERE', w / 2, h * 0.34);
  ctx.strokeStyle = 'rgba(245,234,214,0.4)';
  ctx.lineWidth = 4;
  ctx.strokeRect(w * 0.02, h * 0.02, w * 0.96, h * 0.96);
}

function drawChalkSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#1e2a27';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(245,234,214,0.5)';
  ctx.lineWidth = 3;
  ctx.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PAL.cream;
  ctx.font = `900 ${Math.round(w * 0.16)}px ${FONT_DISPLAY}`;
  ctx.fillText('TODAY', w / 2, h * 0.18);
  ctx.font = `700 ${Math.round(w * 0.085)}px ${FONT_MONO}`;
  ctx.fillStyle = PAL.marigold;
  ctx.fillText('COLD BREW', w / 2, h * 0.4);
  ctx.fillStyle = PAL.cream;
  ctx.fillText('$4', w / 2, h * 0.52);
  ctx.fillStyle = PAL.seafoam;
  ctx.fillText('PASTELITOS', w / 2, h * 0.68);
  ctx.fillText('$3', w / 2, h * 0.78);
  ctx.strokeStyle = 'rgba(245,234,214,0.3)';
  ctx.beginPath();
  ctx.moveTo(w * 0.2, h * 0.6);
  ctx.lineTo(w * 0.8, h * 0.6);
  ctx.stroke();
}

function drawBusSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = PAL.deepTeal;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = PAL.cream;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PAL.marigold;
  ctx.font = `900 ${Math.round(w * 0.3)}px ${FONT_DISPLAY}`;
  ctx.fillText('7', w * 0.2, h * 0.5);
  ctx.fillStyle = PAL.cream;
  ctx.font = `900 ${Math.round(w * 0.18)}px ${FONT_DISPLAY}`;
  ctx.fillText('BAY LINE', w * 0.6, h * 0.36);
  ctx.font = `700 ${Math.round(w * 0.085)}px ${FONT_MONO}`;
  ctx.fillStyle = PAL.seafoam;
  ctx.fillText('SIDEWALK RADIO 101.3', w * 0.6, h * 0.66);
  ctx.font = `700 ${Math.round(w * 0.06)}px ${FONT_MONO}`;
  ctx.fillText('NEXT BUS: WHENEVER', w * 0.6, h * 0.8);
}

function drawBanner(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = PAL.marigold;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = PAL.deepTeal;
  ctx.fillRect(0, 0, w, h * 0.055);
  ctx.fillRect(0, h * 0.945, w, h * 0.055);
  // sun
  ctx.fillStyle = PAL.coral;
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.22, w * 0.27, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 4;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(w / 2 + Math.cos(a) * w * 0.31, h * 0.22 + Math.sin(a) * w * 0.31);
    ctx.lineTo(w / 2 + Math.cos(a) * w * 0.4, h * 0.22 + Math.sin(a) * w * 0.4);
    ctx.stroke();
  }
  ctx.fillStyle = PAL.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(w * 0.075)}px ${FONT_MONO}`;
  ctx.fillText('EMBARCADERO', w / 2, h * 0.44);
  ctx.font = `900 ${Math.round(w * 0.28)}px ${FONT_DISPLAY}`;
  ctx.fillText('PLAZA', w / 2, h * 0.58);
  ctx.font = `700 ${Math.round(w * 0.075)}px ${FONT_MONO}`;
  ctx.fillText('MARISOL BAY', w / 2, h * 0.72);
  ctx.strokeStyle = PAL.cream;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w * 0.2, h * 0.8);
  ctx.lineTo(w * 0.8, h * 0.8);
  ctx.stroke();
  ctx.font = `700 ${Math.round(w * 0.065)}px ${FONT_MONO}`;
  ctx.fillText('SKATE · EAT · REPEAT', w / 2, h * 0.88);
  grain(ctx, w, h, 33, 0.08);
}

function drawTag(text: string, fill: string, outline: string): DrawFn {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h * 0.56);
    ctx.rotate(-0.045);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const size = fitFont(ctx, text, w * 0.86, h * 0.62, '900', FONT_DISPLAY);
    ctx.font = `900 ${size}px ${FONT_DISPLAY}`;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(4, h * 0.075);
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = fill;
    ctx.fillText(text, 0, 0);
    ctx.restore();
    const rnd = prng(text.length * 41 + 7);
    for (let i = 0; i < 22; i++) {
      ctx.fillStyle = i % 3 === 0 ? fill : outline;
      ctx.globalAlpha = 0.35 + rnd() * 0.4;
      ctx.beginPath();
      ctx.arc(rnd() * w, h * (0.2 + rnd() * 0.7), 1 + rnd() * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

function drawStencil(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(26,22,21,0.92)';
  ctx.fillRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
  ctx.fillStyle = 'rgba(245,234,214,0.9)';
  ctx.fillRect(w * 0.04, h * 0.12, w * 0.92, h * 0.05);
  ctx.fillRect(w * 0.04, h * 0.83, w * 0.92, h * 0.035);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * 0.46)}px ${FONT_DISPLAY}`;
  ctx.fillText('GRIPTAPE', w / 2, h * 0.47);
  ctx.font = `700 ${Math.round(h * 0.16)}px ${FONT_MONO}`;
  ctx.fillText('EMBARCADERO · NO. 07', w / 2, h * 0.74);
  const rnd = prng(77);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(26,22,21,${0.2 + rnd() * 0.3})`;
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 2);
  }
}

function drawClock(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = w * 0.46;
  ctx.fillStyle = PAL.terracotta;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = PAL.cream;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w * 0.03;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 2;
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const inner = i % 5 === 0 ? r * 0.78 : r * 0.85;
    ctx.lineWidth = i % 5 === 0 ? 4 : 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
    ctx.stroke();
  }
  ctx.fillStyle = PAL.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(w * 0.09)}px ${FONT_DISPLAY}`;
  ctx.fillText('MARISOL', cx, cy + r * 0.42);
  ctx.font = `700 ${Math.round(w * 0.055)}px ${FONT_MONO}`;
  ctx.fillText('BAY', cx, cy + r * 0.57);
  // hands at 5:10
  ctx.strokeStyle = PAL.ink;
  ctx.lineCap = 'round';
  ctx.lineWidth = w * 0.022;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(-Math.PI / 2 + (5 / 12) * Math.PI * 2) * r * 0.42, cy + Math.sin(-Math.PI / 2 + (5 / 12) * Math.PI * 2) * r * 0.42);
  ctx.stroke();
  ctx.lineWidth = w * 0.014;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(-Math.PI / 2 + (10 / 60) * Math.PI * 2) * r * 0.64, cy + Math.sin(-Math.PI / 2 + (10 / 60) * Math.PI * 2) * r * 0.64);
  ctx.stroke();
  ctx.fillStyle = PAL.marigold;
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.035, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 2;
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Sign mesh helper
// ---------------------------------------------------------------------------
interface SignSpec {
  w: number;
  h: number;
  x: number;
  y: number;
  z: number;
  rx?: number;
  ry?: number;
  draw?: DrawFn;
  fallback?: string;
  transparent?: boolean;
  emissive?: boolean;
  doubleSide?: boolean;
  texW?: number;
  texH?: number;
  name?: string;
}

function addSign(parent: THREE.Object3D, spec: SignSpec): THREE.Mesh {
  const texW = spec.texW ?? 512;
  const texH = spec.texH ?? Math.max(64, Math.round((texW * spec.h) / spec.w));
  const tex = spec.draw ? makeTex(texW, texH, spec.draw) : null;
  const material = new THREE.MeshStandardMaterial({
    color: tex ? 0xffffff : (spec.fallback ?? '#c9a06a'),
    map: tex ?? null,
    roughness: 0.82,
    metalness: 0.02,
    transparent: spec.transparent ?? false,
    alphaTest: spec.transparent ? 0.01 : 0,
    depthWrite: spec.transparent ? false : true,
    side: spec.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (tex && spec.emissive) {
    material.emissive = new THREE.Color('#ffcf9e');
    material.emissiveMap = tex;
    material.emissiveIntensity = 0.24;
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.h), material);
  mesh.position.set(spec.x, spec.y, spec.z);
  mesh.rotation.set(spec.rx ?? 0, spec.ry ?? 0, 0, 'YXZ');
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = spec.name ?? 'sign';
  parent.add(mesh);
  return mesh;
}

function brand(
  title: string,
  sub: string,
  bg: string,
  fg: string,
  accent: string,
): { title: string; sub: string; bg: string; fg: string; accent: string } {
  return { title, sub, bg, fg, accent };
}

// ---------------------------------------------------------------------------
// Ground apron
// ---------------------------------------------------------------------------
function addGround(kit: DistrictKit): void {
  // Base plaza tiling (covers the gate thresholds as well). Repeat the
  // procedural 4x4 tile sheet so individual tiles stay ~1.2m across 92m.
  // 14mm keeps a safe depth gap above the connector roads (top at 0.011).
  flatPlane(kit, 92, 92, tiledMaterial('tile', 18, 18), 0, 0.014, 0, 'ground:plaza-tile');

  // Terracotta inlay frame at the promenade edge.
  flatPlane(kit, 76, 1.5, mat('terracotta'), 0, 0.0185, -36.9, 'ground:terracotta:n');
  flatPlane(kit, 76, 1.5, mat('terracotta'), 0, 0.0185, 36.9, 'ground:terracotta:s');
  flatPlane(kit, 1.5, 76, mat('terracotta'), -36.9, 0.0185, 0, 'ground:terracotta:w');
  flatPlane(kit, 1.5, 76, mat('terracotta'), 36.9, 0.0185, 0, 'ground:terracotta:e');

  // Central marble promenade from the south entry to the compass.
  // Polished concrete avenue (large-scale marble veining read as noisy squiggles
  // from eye level; the marble stays on ledges, fountain and compass inlays).
  flatPlane(kit, 6.2, 20.6, tiledMaterial('polishedConcrete', 3.2, 10), 0, 0.0175, 25.55, 'ground:marble-avenue');
  flatPlane(kit, 0.34, 20.6, mat('terracotta'), -3.25, 0.021, 25.55, 'ground:avenue-trim:w');
  flatPlane(kit, 0.34, 20.6, mat('terracotta'), 3.25, 0.021, 25.55, 'ground:avenue-trim:e');

  // Painted skate lines running from the spawn toward the fountain.
  flatPlane(kit, 0.16, 20.4, mat('yellow'), -1.15, 0.021, 25.55, 'ground:skate-line:w');
  flatPlane(kit, 0.16, 20.4, mat('yellow'), 1.15, 0.021, 25.55, 'ground:skate-line:e');
  flatPlane(kit, 1.4, 0.16, mat('yellow'), -0.42, 0.021, 14.9, 'ground:chevron:w', 0.62);
  flatPlane(kit, 1.4, 0.16, mat('yellow'), 0.42, 0.021, 14.9, 'ground:chevron:e', -0.62);

  // Compass rose base + artwork.
  flatCircle(kit, 5.05, 48, tiledMaterial('marble', 4, 4), 0, 0.019, 9, 'ground:compass-base');
  const compassTex = makeTex(1024, 1024, drawCompass);
  if (compassTex) {
    const compassMat = new THREE.MeshStandardMaterial({
      map: compassTex,
      transparent: true,
      depthWrite: false,
      roughness: 0.55,
      metalness: 0.12,
    });
    const compass = new THREE.Mesh(new THREE.CircleGeometry(4.85, 64), compassMat);
    compass.rotation.x = -Math.PI / 2;
    compass.position.set(0, 0.023, 9);
    compass.receiveShadow = true;
    compass.renderOrder = 1;
    compass.name = 'ground:compass-art';
    kit.root.add(compass);
  } else {
    flatCircle(kit, 4.85, 64, mat('terracotta'), 0, 0.023, 9, 'ground:compass-art:fallback');
  }
  const brassRing = new THREE.Mesh(new THREE.TorusGeometry(4.88, 0.055, 6, 64), mat('gold'));
  brassRing.rotation.x = -Math.PI / 2;
  brassRing.position.set(0, 0.025, 9);
  brassRing.castShadow = false;
  brassRing.receiveShadow = true;
  brassRing.name = 'ground:compass-brass';
  kit.root.add(brassRing);

  // Fountain surround.
  flatCircle(kit, 5.65, 48, tiledMaterial('marble', 4, 4), -9, 0.018, -5, 'ground:fountain-surround');
  const fountainRing = new THREE.Mesh(new THREE.RingGeometry(5.72, 5.9, 56), mat('terracotta'));
  fountainRing.rotation.x = -Math.PI / 2;
  fountainRing.position.set(-9, 0.022, -5);
  fountainRing.receiveShadow = true;
  fountainRing.name = 'ground:fountain-ring';
  kit.root.add(fountainRing);
}

// ---------------------------------------------------------------------------
// Sunburst Fountain
// ---------------------------------------------------------------------------
function addFountain(kit: DistrictKit): void {
  const fx = -9;
  const fz = -5;
  const R = 4.0;
  const sides = 8;
  const apothem = R * Math.cos(Math.PI / sides);
  const sideLen = 2 * R * Math.tan(Math.PI / sides);
  const wallH = 0.55;
  const capH = 0.05;
  const capTop = wallH + capH;
  const rMid = apothem - 0.21;

  const walls: Xform[] = [];
  const caps: Xform[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const rot = -(Math.PI / 2 + a);
    const px = fx + Math.cos(a) * rMid;
    const pz = fz + Math.sin(a) * rMid;
    walls.push({ p: [px, wallH / 2, pz], r: [0, rot, 0], s: [sideLen + 0.04, wallH, 0.42] });
    caps.push({ p: [px, wallH + capH / 2, pz], r: [0, rot, 0], s: [sideLen + 0.08, capH, 0.64] });
    addBoxCollider(kit, `plaza:fountain:rim:${i}`, px, capTop / 2, pz, sideLen / 2 + 0.02, capTop / 2, 0.3, 'marble', 'fountain', rot);
    // Grind line on the top of the coping, spanning this octagon side.
    const span = (Math.PI / sides) * 0.94;
    const startA = a - span;
    const endA = a + span;
    kit.grinds.push({
      id: `plaza:fountain:coping:${i}`,
      kind: 'coping',
      start: { x: fx + Math.cos(startA) * (rMid + 0.02), y: capTop + 0.001, z: fz + Math.sin(startA) * (rMid + 0.02) },
      end: { x: fx + Math.cos(endA) * (rMid + 0.02), y: capTop + 0.001, z: fz + Math.sin(endA) * (rMid + 0.02) },
      radius: 0.34,
      surface: 'metal',
      difficulty: 1,
      districtId: 'plaza',
    });
  }
  addInstances(kit.root, UNIT_BOX, mat('marble'), walls, { name: 'fountain:basin-walls', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('brushedSteel'), caps, { name: 'fountain:coping', shadow: true });

  // Water surface — cloned material so the ripple offset never touches shared water.
  const waterSrc = mat('water') as THREE.MeshStandardMaterial;
  const waterMat = waterSrc.clone() as THREE.MeshStandardMaterial;
  if (waterSrc.map) {
    const map = waterSrc.map.clone();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.needsUpdate = true;
    waterMat.map = map;
  }
  waterMat.transparent = true;
  waterMat.opacity = 0.86;
  waterMat.depthWrite = false;
  waterMat.color.set('#7fd0c8');
  waterMat.emissive = new THREE.Color('#123c40');
  waterMat.emissiveIntensity = 0.35;
  waterMat.roughness = 0.12;
  waterMat.metalness = 0.18;

  const water = new THREE.Mesh(new THREE.CircleGeometry(3.18, 48), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(fx, 0.405, fz);
  water.receiveShadow = true;
  water.name = 'fountain:water';
  kit.root.add(water);
  if (waterMat.map) {
    const map = waterMat.map;
    water.onBeforeRender = () => {
      const t = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.001;
      map.offset.x = Math.sin(t * 0.11) * 0.012;
      map.offset.y = (t * 0.018) % 1;
    };
  }

  // Cheap ripple rings.
  const ripples: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#d8f3ea',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.018, 4, 36), rippleMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(fx, 0.418, fz);
    ring.scale.setScalar(0.6);
    ring.name = `fountain:ripple:${i}`;
    kit.root.add(ring);
    ripples.push(ring);
  }
  if (ripples.length) {
    ripples[0].onBeforeRender = () => {
      const t = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.001;
      for (let i = 0; i < ripples.length; i++) {
        const p = (t * 0.18 + i / ripples.length) % 1;
        ripples[i].scale.setScalar(0.45 + p * 2.5);
        (ripples[i].material as THREE.MeshBasicMaterial).opacity = 0.3 * (1 - p);
      }
    };
  }

  // Tiered central sculpture.
  const cyl = (rt: number, rb: number, h: number, y: number, material: THREE.Material, name: string): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 24), material);
    m.position.set(fx, y, fz);
    m.castShadow = true;
    m.receiveShadow = true;
    m.name = name;
    kit.root.add(m);
    return m;
  };
  cyl(1.18, 1.28, 0.55, 0.275, mat('marbleDark'), 'fountain:pedestal-base');
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.035, 6, 28), mat('gold'));
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.set(fx, 0.555, fz);
  baseRing.castShadow = true;
  kit.root.add(baseRing);
  cyl(0.9, 1.0, 0.3, 0.7, mat('marble'), 'fountain:pedestal-tier');
  cyl(1.32, 0.6, 0.22, 0.96, mat('marble'), 'fountain:bowl-lower');
  const lowerWater = new THREE.Mesh(new THREE.CircleGeometry(1.14, 28), waterMat);
  lowerWater.rotation.x = -Math.PI / 2;
  lowerWater.position.set(fx, 1.073, fz);
  lowerWater.name = 'fountain:lower-water';
  kit.root.add(lowerWater);
  cyl(0.26, 0.36, 1.36, 1.79, mat('marbleDark'), 'fountain:column');
  cyl(0.9, 0.42, 0.2, 2.55, mat('marble'), 'fountain:bowl-upper');
  const upperWater = new THREE.Mesh(new THREE.CircleGeometry(0.78, 24), waterMat);
  upperWater.rotation.x = -Math.PI / 2;
  upperWater.position.set(fx, 2.656, fz);
  upperWater.name = 'fountain:upper-water';
  kit.root.add(upperWater);

  // Sunburst skate-wheel topper.
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(fx, 2.96, fz);
  wheelGroup.name = 'fountain:sun-wheel';
  kit.root.add(wheelGroup);
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.105, 8, 28), mat('gold'));
  tire.castShadow = true;
  tire.name = 'fountain:wheel-tire';
  wheelGroup.add(tire);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.26, 12), mat('steelDark'));
  hub.rotation.x = Math.PI / 2;
  hub.castShadow = true;
  hub.name = 'fountain:wheel-hub';
  wheelGroup.add(hub);
  const spokes: Xform[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    spokes.push({
      p: [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0],
      r: [0, 0, a - Math.PI / 2],
      s: [0.05, 0.4, 0.045],
    });
  }
  addInstances(wheelGroup, UNIT_BOX, mat('brushedSteel'), spokes, { name: 'fountain:wheel-spokes', shadow: true });
  const rays: Xform[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const len = i % 2 === 0 ? 0.4 : 0.28;
    rays.push({
      p: [Math.cos(a) * (0.62 + len / 2), Math.sin(a) * (0.62 + len / 2), 0],
      r: [0, 0, a - Math.PI / 2],
      s: [0.038, len, 0.036],
    });
  }
  addInstances(wheelGroup, UNIT_BOX, mat('yellow'), rays, { name: 'fountain:sun-rays', shadow: true });
  tire.onBeforeRender = () => {
    if (typeof performance !== 'undefined') wheelGroup.rotation.y = performance.now() * 0.00016;
  };

  addCylinderCollider(kit, 'plaza:fountain:core-low', fx, 0.6, fz, 1.34, 0.6, 'marble', 'fountain');
  addCylinderCollider(kit, 'plaza:fountain:core-high', fx, 1.9, fz, 0.5, 0.72, 'marble', 'fountain');

  kit.obstacles.push({
    id: 'plaza:fountain',
    districtId: 'plaza',
    type: 'fountain',
    label: 'Sunburst Fountain',
    position: { x: fx, y: 0, z: fz },
    size: { x: 8, y: 3.7, z: 8 },
    difficulty: 2,
    tags: ['landmark', 'grind', 'coping', 'water', 'gap'],
  });

  const light = new THREE.PointLight('#ffc27a', 16, 9, 2);
  light.position.set(fx, 1.35, fz);
  light.name = 'fountain:warm-light';
  kit.root.add(light);
}

// ---------------------------------------------------------------------------
// Grand terrace, five-stair and ramps
// ---------------------------------------------------------------------------
interface BankSkinOptions {
  id: string;
  x: number;
  z: number;
  width: number;
  length: number;
  height: number;
  rotY: number;
  material: MK;
}

/**
 * Kit bank surfaces are untextured custom trimeshes; lay a properly UV'd
 * concrete skin 6mm proud of the ramp so the transition reads at speed.
 */
function addBankSkin(kit: DistrictKit, o: BankSkinOptions): void {
  const alpha = Math.atan2(o.height, o.length);
  const slope = Math.hypot(o.length, o.height);
  const [dx, dz] = rotXZ(0, -o.length / 2, o.rotY);
  const nx = Math.sin(alpha) * Math.sin(o.rotY);
  const nz = Math.sin(alpha) * Math.cos(o.rotY);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(o.width, slope),
    tiledMaterial(o.material, Math.max(1, o.width / 3), Math.max(1, slope / 3)),
  );
  mesh.rotation.set(-Math.PI / 2 + alpha, o.rotY, 0, 'YXZ');
  mesh.position.set(
    o.x + dx + nx * 0.006,
    o.height / 2 + Math.cos(alpha) * 0.006,
    o.z + dz + nz * 0.006,
  );
  mesh.receiveShadow = true;
  mesh.name = o.id;
  kit.root.add(mesh);
}

function addTerrace(kit: DistrictKit, benches: BenchDef[], palms: PalmDef[]): void {
  kit.box({
    id: 'plaza:terrace',
    w: 20,
    h: 0.85,
    d: 16,
    x: 12,
    y: 0,
    z: -18,
    material: 'concreteLight',
    surface: 'concrete',
    castShadow: true,
    receiveShadow: true,
    tag: 'platform',
    obstacle: {
      type: 'platform',
      label: 'Grand Terrace',
      difficulty: 1,
      tags: ['terrace', 'platform', 'stairs'],
    },
  });
  flatPlane(kit, 19.5, 15.5, tiledMaterial('marble', 5, 4), 12, 0.856, -18, 'terrace:marble-inlay');
  flatPlane(kit, 19.6, 0.38, mat('terracotta'), 12, 0.860, -10.35, 'terrace:trim:s');
  flatPlane(kit, 19.6, 0.38, mat('terracotta'), 12, 0.860, -25.65, 'terrace:trim:n');
  flatPlane(kit, 0.38, 15.3, mat('terracotta'), 2.38, 0.860, -18, 'terrace:trim:w');
  flatPlane(kit, 0.38, 15.3, mat('terracotta'), 21.62, 0.860, -18, 'terrace:trim:e');

  // Brand stencil on the terrace face.
  const faceBand = new THREE.Mesh(new THREE.PlaneGeometry(19.6, 0.24), mat('terracotta'));
  faceBand.position.set(12, 0.26, -9.988);
  faceBand.receiveShadow = true;
  faceBand.name = 'terrace:front-band';
  kit.root.add(faceBand);
  addSign(kit.root, {
    w: 1.5,
    h: 0.3,
    x: 5.0,
    y: 0.52,
    z: -9.975,
    draw: drawTag('PLAZA 07', PAL.marigold, PAL.ink),
    fallback: '#f2b33d',
    transparent: true,
    texW: 512,
    texH: 104,
    name: 'terrace:graffiti-tag',
  });
  addSign(kit.root, {
    w: 2.7,
    h: 0.52,
    x: 18.4,
    y: 0.56,
    z: -9.975,
    draw: drawStencil,
    fallback: '#1a1615',
    transparent: true,
    texW: 1024,
    texH: 200,
    name: 'terrace:stencil',
  });

  // Five stair, descending toward +Z.
  kit.stairs({
    id: 'plaza:stairs5',
    label: 'Grand Terrace 5-Stair',
    x: 12,
    z: -10,
    width: 4.4,
    steps: 5,
    rise: 0.17,
    run: 0.36,
    rotationY: 0,
    baseY: 0,
    material: 'concreteLight',
    surface: 'concrete',
    rails: false,
  });
  // Outer handrails: grind tops at 1.65m (top) to 0.80m (bottom).
  for (const side of [-1, 1] as const) {
    kit.rail({
      id: `plaza:stairs5:rail:${side > 0 ? 'r' : 'l'}`,
      label: side > 0 ? 'Grand Steps Rail (R)' : 'Grand Steps Rail (L)',
      x1: 12 + side * 2.32,
      z1: -10,
      x2: 12 + side * 2.32,
      z2: -8.2,
      y1: 1.65,
      y2: 0.8,
      radius: 0.03,
      groundY: 0,
      posts: true,
      postSpacing: 2.4,
      surface: 'metal',
      difficulty: 2,
    });
  }

  // Access ramps: from the north (main plaza) and from the west promenade.
  kit.bank({
    id: 'plaza:terrace:ramp:north',
    label: 'Terrace North Ramp',
    x: 12,
    z: -30,
    width: 4.4,
    length: 4,
    height: 0.85,
    rotationY: Math.PI,
    baseY: 0,
    material: 'concreteLight',
    surface: 'concrete',
    profile: 'bank',
  });
  addBankSkin(kit, {
    id: 'plaza:terrace:ramp:north:skin',
    x: 12,
    z: -30,
    width: 4.4,
    length: 4,
    height: 0.85,
    rotY: Math.PI,
    material: 'concreteLight',
  });
  kit.bank({
    id: 'plaza:terrace:ramp:west',
    label: 'Terrace West Ramp',
    x: -2.5,
    z: -22,
    width: 4.2,
    length: 4.5,
    height: 0.85,
    rotationY: -Math.PI / 2,
    baseY: 0,
    material: 'concreteLight',
    surface: 'concrete',
    profile: 'bank',
  });
  addBankSkin(kit, {
    id: 'plaza:terrace:ramp:west:skin',
    x: -2.5,
    z: -22,
    width: 4.2,
    length: 4.5,
    height: 0.85,
    rotY: -Math.PI / 2,
    material: 'concreteLight',
  });

  // Terrace dressing.
  benches.push({ x: 7, z: -23.4, y: 0.85, rot: 0 });
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.7, 0.62, 14), mat('terracotta'));
  pot.position.set(19, 0.85 + 0.31, -23.2);
  pot.castShadow = true;
  pot.receiveShadow = true;
  pot.name = 'terrace:palm-pot';
  kit.root.add(pot);
  addCylinderCollider(kit, 'plaza:terrace:palm-pot', 19, 0.85 + 0.31, -23.2, 0.86, 0.31, 'tile', 'prop');
  palms.push({ x: 19, z: -23.2, baseY: 0.85 + 0.62, height: 4.6, seed: 12 });
}

// ---------------------------------------------------------------------------
// Secondary three-stair with hubba
// ---------------------------------------------------------------------------
interface WedgeOptions {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  h0: number;
  h1: number;
  rotY?: number;
  material: THREE.Material;
  surface: SurfaceKind;
  label: string;
}

function addWedge(kit: DistrictKit, o: WedgeOptions): void {
  const hw = o.width / 2;
  const D = o.depth;
  const verts: number[] = [
    -hw, 0, 0, hw, 0, 0,
    -hw, o.h0, 0, hw, o.h0, 0,
    -hw, 0, D, hw, 0, D,
    -hw, o.h1, D, hw, o.h1, D,
  ];
  const idx: number[] = [
    2, 6, 7, 2, 7, 3, // top
    0, 2, 3, 0, 3, 1, // front
    4, 5, 7, 4, 7, 6, // back
    0, 4, 6, 0, 6, 2, // left
    1, 3, 7, 1, 7, 5, // right
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 0, 2, 0, 0, 2, 2, 2, 0, 2, 2, 2], 2),
  );
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, o.material);
  mesh.position.set(o.x, 0, o.z);
  mesh.rotation.y = o.rotY ?? 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = o.id;
  kit.root.add(mesh);
  kit.colliders.push({
    id: `${o.id}:col`,
    shape: 'trimesh',
    surface: o.surface,
    position: { x: o.x, y: 0, z: o.z },
    rotation: qY(o.rotY ?? 0),
    vertices: verts.slice(),
    indices: idx.slice(),
    tag: 'hubba',
  });
  kit.obstacles.push({
    id: o.id,
    districtId: 'plaza',
    type: 'hubba',
    label: o.label,
    position: { x: o.x, y: o.h0, z: o.z },
    size: { x: o.width, y: Math.max(o.h0, o.h1), z: o.depth },
    rotationY: o.rotY ?? 0,
    difficulty: 2,
    tags: ['grind', 'hubba', 'stairs'],
  });
}

function addThreeStair(kit: DistrictKit): void {
  kit.box({
    id: 'plaza:stairs3:pad',
    w: 6,
    h: 0.54,
    d: 3,
    x: -24,
    y: 0,
    z: 12.5,
    material: 'concreteLight',
    surface: 'concrete',
    castShadow: true,
    tag: 'platform',
    obstacle: {
      type: 'platform',
      label: 'West Stair Pad',
      difficulty: 1,
      tags: ['stairs', 'platform'],
    },
  });
  flatPlane(kit, 5.6, 2.6, tiledMaterial('marble', 2, 1), -24, 0.546, 12.5, 'stairs3:pad-inlay');
  kit.stairs({
    id: 'plaza:stairs3',
    label: 'West 3-Stair',
    x: -24,
    z: 14,
    width: 4.4,
    steps: 3,
    rise: 0.18,
    run: 0.34,
    rotationY: 0,
    baseY: 0,
    material: 'concreteLight',
    surface: 'concrete',
    rails: false,
  });
  kit.bank({
    id: 'plaza:stairs3:ramp',
    label: 'West Stair Pad Ramp',
    x: -24,
    z: 7,
    width: 4.2,
    length: 4,
    height: 0.54,
    rotationY: Math.PI,
    baseY: 0,
    material: 'concreteLight',
    surface: 'concrete',
    profile: 'bank',
  });
  addBankSkin(kit, {
    id: 'plaza:stairs3:ramp:skin',
    x: -24,
    z: 7,
    width: 4.2,
    length: 4,
    height: 0.54,
    rotY: Math.PI,
    material: 'concreteLight',
  });
  addWedge(kit, {
    id: 'plaza:stairs3:hubba',
    x: -21.45,
    z: 14,
    width: 0.6,
    depth: 1.02,
    h0: 0.545,
    h1: 0.035,
    material: mat('marble'),
    surface: 'marble',
    label: 'West 3-Stair Hubba',
  });
  kit.grinds.push({
    id: 'plaza:stairs3:hubba:grind',
    kind: 'ledge',
    start: { x: -21.45, y: 0.546, z: 14 },
    end: { x: -21.45, y: 0.036, z: 15.02 },
    radius: 0.3,
    surface: 'marble',
    difficulty: 2,
    districtId: 'plaza',
  });
}

// ---------------------------------------------------------------------------
// Long ledges, manual pad, curb
// ---------------------------------------------------------------------------
interface LedgeDef {
  id: string;
  label: string;
  x: number;
  z: number;
  length: number;
  width: number;
  height: number;
  rotationY?: number;
  material?: MK;
  cap?: boolean;
  difficulty?: 1 | 2 | 3;
}

function addLedge(kit: DistrictKit, o: LedgeDef): void {
  const rot = o.rotationY ?? 0;
  kit.ledge({
    id: o.id,
    label: o.label,
    x: o.x,
    z: o.z,
    length: o.length,
    width: o.width,
    height: o.height,
    rotationY: rot,
    material: o.material ?? 'marble',
    surface: 'marble',
    cap: o.cap ?? false,
    grind: false,
    difficulty: o.difficulty ?? 1,
    kind: 'ledge',
  });
  if (!o.cap) {
    // Retile the exposed top so the long marble runs read at the right scale.
    flatPlane(
      kit,
      o.width,
      o.length,
      tiledMaterial(o.material ?? 'marble', Math.max(1, o.length / 2.6), Math.max(1, o.width / 1.2)),
      o.x,
      o.height + 0.002,
      o.z,
      `${o.id}:top`,
      rot,
    );
  }
  const topY = o.height + (o.cap ? 0.011 : 0.001);
  const half = o.length / 2 - 0.04;
  const [ax, az] = rotXZ(0, -half, rot);
  const [bx, bz] = rotXZ(0, half, rot);
  kit.grinds.push({
    id: `${o.id}:grind`,
    kind: 'ledge',
    start: { x: o.x + ax, y: topY, z: o.z + az },
    end: { x: o.x + bx, y: topY, z: o.z + bz },
    radius: 0.32,
    surface: o.cap ? 'metal' : 'marble',
    difficulty: o.difficulty ?? 1,
    districtId: 'plaza',
  });
}

function addLedges(kit: DistrictKit): void {
  addLedge(kit, {
    id: 'plaza:ledge:west',
    label: 'Promenade Long Ledge',
    x: -33,
    z: 6,
    length: 10,
    width: 0.75,
    height: 0.52,
    material: 'marble',
    difficulty: 1,
  });
  addLedge(kit, {
    id: 'plaza:ledge:east',
    label: 'Tide Line Ledge',
    x: 27,
    z: 12,
    length: 9,
    width: 0.72,
    height: 0.48,
    material: 'marbleDark',
    difficulty: 1,
  });
  addLedge(kit, {
    id: 'plaza:ledge:startline',
    label: 'Start Line Ledge',
    x: -5,
    z: 21.5,
    length: 7,
    width: 0.68,
    height: 0.42,
    rotationY: Math.PI / 2,
    material: 'marble',
    cap: true,
    difficulty: 1,
  });
  addLedge(kit, {
    id: 'plaza:ledge:busstop',
    label: 'Sidewalk Radio Bus Ledge',
    x: 31,
    z: -11,
    length: 5,
    width: 0.65,
    height: 0.45,
    material: 'marbleDark',
    cap: true,
    difficulty: 2,
  });

  // A long, low north-terrace flat rail: the district's endurance grind and a
  // clean north-east flow line behind the raised terrace.
  kit.rail({
    id: 'plaza:rail:north-terrace',
    label: 'North Terrace Flat Rail',
    x1: 15,
    z1: -30,
    x2: 34,
    z2: -30,
    y1: 0.64,
    y2: 0.64,
    radius: 0.035,
    groundY: 0,
    posts: true,
    postSpacing: 6.2,
    surface: 'metal',
    difficulty: 2,
  });
}

function addManualPadAndCurb(kit: DistrictKit): void {
  kit.box({
    id: 'plaza:manualpad',
    w: 1.5,
    h: 0.15,
    d: 6,
    x: -6,
    y: 0,
    z: 16,
    material: 'concreteLight',
    surface: 'concrete',
    castShadow: true,
    tag: 'obstacle',
    obstacle: {
      type: 'manualPad',
      label: 'Sun Dial Manual Pad',
      difficulty: 1,
      tags: ['manual', 'pad', 'grind'],
    },
  });
  for (const side of [-1, 1] as const) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.13, 5.9), mat('steelDark'));
    band.position.set(-6 + side * 0.745, 0.075, 16);
    band.castShadow = false;
    band.receiveShadow = true;
    band.name = `manualpad:band:${side > 0 ? 'e' : 'w'}`;
    kit.root.add(band);
  }
  flatPlane(kit, 0.16, 5.4, mat('yellow'), -6, 0.154, 16, 'manualpad:paint');
  for (const side of [-1, 1] as const) {
    kit.grinds.push({
      id: `plaza:manualpad:edge:${side > 0 ? 'e' : 'w'}`,
      kind: 'curb',
      start: { x: -6 + side * 0.72, y: 0.151, z: 13.08 },
      end: { x: -6 + side * 0.72, y: 0.151, z: 18.92 },
      radius: 0.28,
      surface: 'metal',
      difficulty: 1,
      districtId: 'plaza',
    });
  }

  // Low terracotta-topped curb — a quick manual/grind line near the fountain.
  kit.box({
    id: 'plaza:curb:marigold',
    w: 6,
    h: 0.25,
    d: 0.5,
    x: -18,
    y: 0,
    z: 4.5,
    material: 'concreteLight',
    surface: 'concrete',
    castShadow: true,
    tag: 'obstacle',
    obstacle: {
      type: 'curb',
      label: 'Marigold Curb',
      difficulty: 1,
      tags: ['grind', 'curb'],
    },
  });
  flatPlane(kit, 5.9, 0.4, mat('terracotta'), -18, 0.253, 4.5, 'curb:terracotta-top');
  kit.grinds.push({
    id: 'plaza:curb:marigold:grind',
    kind: 'curb',
    start: { x: -20.9, y: 0.251, z: 4.5 },
    end: { x: -15.1, y: 0.251, z: 4.5 },
    radius: 0.3,
    surface: 'concrete',
    difficulty: 1,
    districtId: 'plaza',
  });
}

// ---------------------------------------------------------------------------
// Planters + gap line
// ---------------------------------------------------------------------------
interface PalmDef {
  x: number;
  z: number;
  baseY: number;
  height: number;
  seed: number;
}

function addPlanters(kit: DistrictKit, palms: PalmDef[]): void {
  const centers: Array<{ x: number; z: number; palm: boolean }> = [
    { x: 6, z: 25, palm: true },
    { x: 11, z: 25, palm: false },
    { x: 16, z: 25, palm: true },
  ];
  const bases: Xform[] = [];
  const soils: Xform[] = [];
  const shrubs: Xform[] = [];
  for (let i = 0; i < centers.length; i++) {
    const c = centers[i];
    bases.push({ p: [c.x, 0.25, c.z], s: [1.8, 0.5, 3] });
    soils.push({ p: [c.x, 0.47, c.z], s: [1.42, 0.05, 2.6] });
    addBoxCollider(kit, `plaza:planter:${i}`, c.x, 0.25, c.z, 0.9, 0.25, 1.5, 'concrete', 'planter');
    kit.obstacles.push({
      id: `plaza:planter:${i}`,
      districtId: 'plaza',
      type: 'planter',
      label: i === 1 ? 'Plaza Gap Planter' : 'Palm Planter',
      position: { x: c.x, y: 0, z: c.z },
      size: { x: 1.8, y: 0.5, z: 3 },
      difficulty: 2,
      tags: ['planter', 'gap', 'grind'],
    });
    for (const side of [-1, 1] as const) {
      kit.grinds.push({
        id: `plaza:planter:${i}:rim:${side > 0 ? 'e' : 'w'}`,
        kind: 'ledge',
        start: { x: c.x + side * 0.79, y: 0.501, z: c.z - 1.44 },
        end: { x: c.x + side * 0.79, y: 0.501, z: c.z + 1.44 },
        radius: 0.26,
        surface: 'concrete',
        difficulty: 2,
        districtId: 'plaza',
      });
    }
    const offsets: Array<[number, number, number]> = [
      [-0.32, -0.82, 1.0],
      [0.33, -0.45, 0.85],
      [-0.28, 0.38, 1.12],
      [0.3, 0.86, 0.92],
      [0.02, 0.0, 0.78],
    ];
    for (const [dx, dz, s] of offsets) {
      shrubs.push({
        p: [c.x + dx, 0.47 + 0.3 * s, c.z + dz],
        s: [s, s * 0.9, s * 0.95],
        r: [0, i * 1.7 + dz, 0],
      });
    }
    if (c.palm) {
      palms.push({ x: c.x, z: c.z, baseY: 0.47, height: i === 0 ? 5.8 : 6.3, seed: 30 + i });
    }
  }
  addInstances(kit.root, UNIT_BOX, mat('brickWarm'), bases, { name: 'planters:bases', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('dirt'), soils, { name: 'planters:soil' });
  addInstances(kit.root, new THREE.IcosahedronGeometry(0.36, 1), mat('palmLeaf'), shrubs, {
    name: 'planters:shrubs',
    shadow: true,
  });
}

// ---------------------------------------------------------------------------
// Wide mural bank + coping
// ---------------------------------------------------------------------------
function addBank(kit: DistrictKit): void {
  kit.bank({
    id: 'plaza:bank:mural',
    label: 'Mural Bank',
    x: -22,
    z: -18,
    width: 4.6,
    length: 3.8,
    height: 0.95,
    rotationY: 0,
    baseY: 0,
    material: 'concrete',
    surface: 'concrete',
    profile: 'bank',
  });
  addBankSkin(kit, {
    id: 'plaza:bank:mural:skin',
    x: -22,
    z: -18,
    width: 4.6,
    length: 3.8,
    height: 0.95,
    rotY: 0,
    material: 'concrete',
  });
  const coping = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.7, 10), mat('brushedSteel'));
  coping.rotation.z = Math.PI / 2;
  coping.position.set(-22, 0.952, -21.78);
  coping.castShadow = true;
  coping.name = 'bank:coping';
  kit.root.add(coping);
  kit.grinds.push({
    id: 'plaza:bank:mural:top',
    kind: 'coping',
    start: { x: -24.25, y: 0.958, z: -21.78 },
    end: { x: -19.75, y: 0.958, z: -21.78 },
    radius: 0.32,
    surface: 'metal',
    difficulty: 2,
    districtId: 'plaza',
  });
}

// ---------------------------------------------------------------------------
// Mural wall, posters and stage
// ---------------------------------------------------------------------------
function addMuralStage(kit: DistrictKit): void {
  kit.box({
    id: 'plaza:mural-wall',
    w: 14,
    h: 5.6,
    d: 0.55,
    x: -20,
    y: 0,
    z: -38.2,
    material: 'brickWarm',
    surface: 'brick',
    castShadow: true,
    receiveShadow: true,
    tag: 'building',
    obstacle: {
      type: 'wall',
      label: 'Marisol Bay Mural Wall',
      difficulty: 1,
      tags: ['landmark', 'mural', 'art'],
    },
  });
  // Properly scaled brick face beneath the mural border.
  const brickFace = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 5.6),
    tiledMaterial('brickWarm', 4, 1.55),
  );
  brickFace.position.set(-20, 2.8, -37.92);
  brickFace.receiveShadow = true;
  brickFace.name = 'mural:brick-face';
  kit.root.add(brickFace);
  addSign(kit.root, {
    w: 12.4,
    h: 4.2,
    x: -20,
    y: 2.8,
    z: -37.9,
    draw: drawMural,
    fallback: '#e78c5e',
    texW: 1024,
    texH: 320,
    name: 'mural:marisol-bay',
  });
  // Wheatpaste posters clustered on the wall edges.
  addSign(kit.root, {
    w: 1.1,
    h: 1.6,
    x: -26.4,
    y: 1.85,
    z: -37.875,
    ry: 0.035,
    draw: drawPoster(0),
    fallback: '#e5613f',
    texW: 320,
    texH: 448,
    name: 'poster:plaza-jam',
  });
  addSign(kit.root, {
    w: 1.15,
    h: 1.65,
    x: -13.6,
    y: 1.7,
    z: -37.87,
    ry: -0.04,
    draw: drawPoster(1),
    fallback: '#f2b33d',
    texW: 320,
    texH: 448,
    name: 'poster:low-tide',
  });
  addSign(kit.root, {
    w: 1.0,
    h: 1.32,
    x: -13.75,
    y: 3.55,
    z: -37.875,
    ry: 0.06,
    draw: drawPoster(2),
    fallback: '#f5ead6',
    texW: 300,
    texH: 400,
    name: 'poster:lost-wheel',
  });

  kit.box({
    id: 'plaza:stage',
    w: 10,
    h: 0.55,
    d: 2.4,
    x: -20,
    y: 0,
    z: -34.6,
    material: 'concreteLight',
    surface: 'concrete',
    castShadow: true,
    tag: 'obstacle',
    obstacle: {
      type: 'stage',
      label: 'Mural Stage',
      difficulty: 1,
      tags: ['ledge', 'stage', 'grind'],
    },
  });
  flatPlane(kit, 9.6, 2.1, tiledMaterial('wood', 6, 1.4), -20, 0.556, -34.6, 'stage:wood-deck');
  kit.grinds.push({
    id: 'plaza:stage:grind',
    kind: 'ledge',
    start: { x: -24.7, y: 0.557, z: -33.44 },
    end: { x: -15.3, y: 0.557, z: -33.44 },
    radius: 0.3,
    surface: 'concrete',
    difficulty: 1,
    districtId: 'plaza',
  });
  addSign(kit.root, {
    w: 1.9,
    h: 0.38,
    x: -22.4,
    y: 0.31,
    z: -33.385,
    draw: drawTag('MARISOL', PAL.coral, PAL.cream),
    fallback: '#e5613f',
    transparent: true,
    texW: 512,
    texH: 112,
    name: 'stage:graffiti-tag',
  });
  // PA speakers on stage.
  for (const [i, x] of [-24.2, -15.8].entries()) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, 0.55), mat('black'));
    sp.position.set(x, 0.55 + 0.45, -35.15);
    sp.castShadow = true;
    sp.receiveShadow = true;
    sp.name = `stage:speaker:${i}`;
    kit.root.add(sp);
    addBoxCollider(kit, `plaza:stage:speaker:${i}`, x, 0.55 + 0.45, -35.15, 0.3, 0.45, 0.275, 'plastic', 'prop');
  }
}

// ---------------------------------------------------------------------------
// Poe & Co. kiosk
// ---------------------------------------------------------------------------
interface BenchDef {
  x: number;
  z: number;
  y: number;
  rot: number;
}

function addKiosk(kit: DistrictKit): void {
  const kx = -25;
  const kz = 30;
  const rot = 2.1;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const kp = (lx: number, ly: number, lz: number): [number, number, number] => [
    kx + lx * c + lz * s,
    ly,
    kz - lx * s + lz * c,
  ];

  kit.box({
    id: 'plaza:kiosk:body',
    w: 3.8,
    h: 3.4,
    d: 2.6,
    x: kx,
    y: 0,
    z: kz,
    rotationY: rot,
    material: 'cream',
    surface: 'concrete',
    castShadow: true,
    receiveShadow: true,
    tag: 'kiosk',
    obstacle: {
      type: 'kiosk',
      label: 'Poe & Co. Coffee Kiosk',
      difficulty: 1,
      tags: ['landmark', 'kiosk', 'coffee'],
    },
  });

  const group = new THREE.Group();
  group.position.set(kx, 0, kz);
  group.rotation.y = rot;
  group.name = 'kiosk:details';
  kit.root.add(group);

  const boxMesh = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, name: string): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = name;
    group.add(mesh);
    return mesh;
  };

  // Wainscot + serving window + counter.
  boxMesh(3.82, 0.9, 0.08, mat('terracotta'), 0, 0.45, 1.31, 'kiosk:wainscot');
  const servingTex = makeTex(512, 256, drawKioskWindow);
  const servingMat = new THREE.MeshStandardMaterial({
    map: servingTex ?? null,
    color: servingTex ? 0xffffff : '#17343c',
    roughness: 0.4,
    metalness: 0.1,
    emissive: new THREE.Color('#3a1d0c'),
    emissiveIntensity: 0.5,
  });
  const serving = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.95), servingMat);
  serving.position.set(0.78, 1.88, 1.312);
  serving.name = 'kiosk:serving-window';
  group.add(serving);

  boxMesh(3.6, 1.02, 0.5, mat('wood'), 0, 0.51, 1.62, 'kiosk:counter');
  boxMesh(3.78, 0.08, 0.62, mat('woodDark'), 0, 1.06, 1.62, 'kiosk:counter-top');
  const counterPos = kp(0, 0.55, 1.62);
  addBoxCollider(kit, 'plaza:kiosk:counter', counterPos[0], counterPos[1], counterPos[2], 1.9, 0.55, 0.31, 'wood', 'kiosk', rot);

  // Striped awning + valance.
  const stripeTex = makeTex(256, 128, drawStripes(PAL.teal, PAL.cream));
  const stripeMat = new THREE.MeshStandardMaterial({
    map: stripeTex ?? null,
    color: stripeTex ? 0xffffff : '#1f8a8c',
    roughness: 0.8,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const awning = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.07, 1.55), stripeMat);
  awning.position.set(0, 2.48, 2.06);
  awning.rotation.x = 0.32;
  awning.castShadow = true;
  awning.receiveShadow = true;
  awning.name = 'kiosk:awning';
  group.add(awning);
  const valance = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 0.28), stripeMat);
  valance.position.set(0, 2.16, 2.78);
  valance.name = 'kiosk:awning-valance';
  group.add(valance);

  // Roof fascia + cup.
  boxMesh(4.0, 0.16, 2.8, mat('terracotta'), 0, 3.48, 0, 'kiosk:roof-cap');
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.55, 16), mat('cream'));
  cup.position.set(1.1, 3.83, -0.35);
  cup.castShadow = true;
  cup.name = 'kiosk:cup';
  group.add(cup);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 16), mat('terracotta'));
  lid.position.set(1.1, 4.14, -0.35);
  lid.castShadow = true;
  lid.name = 'kiosk:cup-lid';
  group.add(lid);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.345, 0.32, 0.22, 16), mat('cardboard'));
  sleeve.position.set(1.1, 3.79, -0.35);
  sleeve.name = 'kiosk:cup-sleeve';
  group.add(sleeve);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 6, 14, Math.PI), mat('cream'));
  handle.position.set(1.45, 3.85, -0.35);
  handle.rotation.z = -Math.PI / 2;
  handle.name = 'kiosk:cup-handle';
  group.add(handle);

  // Sign, menu, side poster.
  addSign(group, {
    w: 3.45,
    h: 0.58,
    x: 0,
    y: 3.04,
    z: 1.315,
    draw: brandDraw('POE & CO. COFFEE', 'SLOW POURS · SUNRISE LATTE', PAL.deepTeal, PAL.cream, PAL.marigold),
    fallback: '#1f5f70',
    texW: 1024,
    texH: 172,
    name: 'kiosk:sign',
  });
  addSign(group, {
    w: 1.05,
    h: 1.25,
    x: -1.05,
    y: 1.9,
    z: 1.316,
    draw: drawMenu,
    fallback: '#1e2a27',
    texW: 384,
    texH: 448,
    name: 'kiosk:menu',
  });
  addSign(group, {
    w: 1.3,
    h: 1.6,
    x: 1.91,
    y: 1.9,
    z: 0,
    ry: Math.PI / 2,
    draw: drawPoster(1),
    fallback: '#f2b33d',
    texW: 320,
    texH: 400,
    name: 'kiosk:side-poster',
  });

  // Crates.
  const cratePositions: Array<{ lx: number; lz: number; rot: number; w: number; h: number; d: number }> = [
    { lx: 2.55, lz: 0.5, rot: 0.15, w: 0.7, h: 0.64, d: 0.7 },
    { lx: 2.2, lz: 1.25, rot: -0.1, w: 0.6, h: 0.52, d: 0.6 },
  ];
  for (const [i, cr] of cratePositions.entries()) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(cr.w, cr.h, cr.d), mat('woodDark'));
    mesh.position.set(cr.lx, cr.h / 2, cr.lz);
    mesh.rotation.y = cr.rot;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `kiosk:crate:${i}`;
    group.add(mesh);
    const wp = kp(cr.lx, cr.h / 2, cr.lz);
    addBoxCollider(kit, `plaza:kiosk:crate:${i}`, wp[0], wp[1], wp[2], cr.w / 2, cr.h / 2, cr.d / 2, 'wood', 'kiosk', rot + cr.rot);
  }

  // A-frame chalkboard.
  const aFrame = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.95, 0.05), mat('woodDark'));
  aFrame.position.set(-2.75, 0.48, 1.5);
  aFrame.rotation.x = -0.13;
  aFrame.castShadow = true;
  aFrame.name = 'kiosk:a-frame';
  group.add(aFrame);
  addSign(group, {
    w: 0.56,
    h: 0.82,
    x: -2.75,
    y: 0.48,
    z: 1.535,
    rx: -0.13,
    draw: drawChalkSign,
    fallback: '#1e2a27',
    texW: 256,
    texH: 384,
    name: 'kiosk:a-frame-menu',
  });
  const aPos = kp(-2.75, 0.48, 1.5);
  addBoxCollider(kit, 'plaza:kiosk:a-frame', aPos[0], aPos[1], aPos[2], 0.33, 0.48, 0.08, 'wood', 'kiosk', rot);

  // Café set (one table, two stools).
  const table = kp(-3.2, 0, 2.3);
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.055, 18), mat('marble'));
  tableTop.position.set(-3.2, 0.79, 2.3);
  tableTop.castShadow = true;
  tableTop.name = 'kiosk:cafe-table-top';
  group.add(tableTop);
  const tablePole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.75, 10), mat('steelDark'));
  tablePole.position.set(-3.2, 0.39, 2.3);
  tablePole.name = 'kiosk:cafe-table-pole';
  group.add(tablePole);
  const tableBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.045, 16), mat('steelDark'));
  tableBase.position.set(-3.2, 0.025, 2.3);
  tableBase.name = 'kiosk:cafe-table-base';
  group.add(tableBase);
  addCylinderCollider(kit, 'plaza:kiosk:cafe-table', table[0], 0.42, table[2], 0.56, 0.42, 'marble', 'prop');
  const stools: Array<[number, number]> = [
    [-3.95, 2.95],
    [-2.45, 2.6],
  ];
  for (const [i, [lx, lz]] of stools.entries()) {
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.055, 14), mat('wood'));
    seat.position.set(lx, 0.52, lz);
    seat.castShadow = true;
    seat.name = `kiosk:stool-seat:${i}`;
    group.add(seat);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.48, 8), mat('steelDark'));
    pole.position.set(lx, 0.25, lz);
    pole.name = `kiosk:stool-pole:${i}`;
    group.add(pole);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.03, 12), mat('steelDark'));
    base.position.set(lx, 0.015, lz);
    base.name = `kiosk:stool-base:${i}`;
    group.add(base);
    const wp = kp(lx, 0.26, lz);
    addCylinderCollider(kit, `plaza:kiosk:stool:${i}`, wp[0], 0.26, wp[2], 0.2, 0.26, 'wood', 'prop');
  }

  const lightPos = kp(0, 2.35, 2.2);
  const light = new THREE.PointLight('#ffb36a', 20, 10, 2);
  light.position.set(lightPos[0], lightPos[1], lightPos[2]);
  light.name = 'kiosk:warm-light';
  kit.root.add(light);
}

// ---------------------------------------------------------------------------
// Bus shelter
// ---------------------------------------------------------------------------
function addBusShelter(kit: DistrictKit, benches: BenchDef[]): void {
  const cx = 32.35;
  const cz = -20;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 4.9), mat('teal'));
  roof.position.set(cx, 2.55, cz);
  roof.castShadow = true;
  roof.receiveShadow = true;
  roof.name = 'bus:roof';
  kit.root.add(roof);
  addBoxCollider(kit, 'plaza:bus:roof', cx, 2.55, cz, 1.05, 0.06, 2.45, 'metal', 'prop');
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.3, 4.3), mat('glass'));
  back.position.set(33.35, 1.15, cz);
  back.name = 'bus:back-glass';
  kit.root.add(back);
  addBoxCollider(kit, 'plaza:bus:back', 33.35, 1.15, cz, 0.05, 1.15, 2.15, 'metal', 'prop');
  for (const side of [-1, 1] as const) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.2, 0.06), mat('glass'));
    panel.position.set(32.45, 1.1, cz + side * 2.38);
    panel.name = `bus:side-glass:${side > 0 ? 'n' : 's'}`;
    kit.root.add(panel);
    addBoxCollider(kit, `plaza:bus:side:${side > 0 ? 'n' : 's'}`, 32.45, 1.1, cz + side * 2.38, 0.9, 1.1, 0.04, 'metal', 'prop');
  }
  for (const side of [-1, 1] as const) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 2.5, 8), mat('steelDark'));
    post.position.set(31.45, 1.25, cz + side * 2.35);
    post.castShadow = true;
    post.name = `bus:post:${side > 0 ? 'n' : 's'}`;
    kit.root.add(post);
    addBoxCollider(kit, `plaza:bus:post:${side > 0 ? 'n' : 's'}`, 31.45, 1.25, cz + side * 2.35, 0.06, 1.25, 0.06, 'metal', 'prop');
  }
  benches.push({ x: 32.65, z: cz, y: 0, rot: -Math.PI / 2 });

  // Bus stop sign.
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.7, 8), mat('steelDark'));
  pole.position.set(30.6, 1.35, -17.2);
  pole.castShadow = true;
  pole.name = 'bus:sign-pole';
  kit.root.add(pole);
  addBoxCollider(kit, 'plaza:bus:sign-pole', 30.6, 1.35, -17.2, 0.05, 1.35, 0.05, 'metal', 'prop');
  addSign(kit.root, {
    w: 1.0,
    h: 0.62,
    x: 30.6,
    y: 2.55,
    z: -17.15,
    ry: -Math.PI / 2,
    draw: drawBusSign,
    fallback: '#1f5f70',
    texW: 512,
    texH: 320,
    name: 'bus:sign',
  });
  kit.obstacles.push({
    id: 'plaza:bus-shelter',
    districtId: 'plaza',
    type: 'busShelter',
    label: 'Sidewalk Radio Bus Shelter',
    position: { x: 32.3, y: 0, z: cz },
    size: { x: 2.1, y: 2.6, z: 4.9 },
    difficulty: 1,
    tags: ['prop', 'landmark', 'shelter'],
  });
}

// ---------------------------------------------------------------------------
// Benches (instanced parts)
// ---------------------------------------------------------------------------
function addBenches(kit: DistrictKit, list: BenchDef[]): void {
  const seats: Xform[] = [];
  const backs: Xform[] = [];
  const legs: Xform[] = [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    seats.push({ p: [b.x, b.y + 0.455, b.z], r: [0, b.rot, 0], s: [1.9, 0.07, 0.55] });
    const [bx, bz] = rotXZ(0, -0.27, b.rot);
    backs.push({ p: [b.x + bx, b.y + 0.75, b.z + bz], r: [0, b.rot, 0], s: [1.9, 0.5, 0.07] });
    for (const side of [-1, 1] as const) {
      const [lx, lz] = rotXZ(side * 0.78, 0, b.rot);
      legs.push({ p: [b.x + lx, b.y + 0.22, b.z + lz], r: [0, b.rot, 0], s: [0.08, 0.44, 0.5] });
    }
    addBoxCollider(kit, `plaza:bench:${i}:seat`, b.x, b.y + 0.455, b.z, 0.95, 0.035, 0.275, 'wood', 'bench', b.rot);
    addBoxCollider(kit, `plaza:bench:${i}:back`, b.x + bx, b.y + 0.75, b.z + bz, 0.95, 0.25, 0.035, 'wood', 'bench', b.rot);
    kit.obstacles.push({
      id: `plaza:bench:${i}`,
      districtId: 'plaza',
      type: 'bench',
      label: 'Plaza Bench',
      position: { x: b.x, y: b.y, z: b.z },
      size: { x: 1.9, y: 1, z: 0.55 },
      rotationY: b.rot,
      difficulty: 1,
      tags: ['prop', 'bench', 'seating'],
    });
  }
  addInstances(kit.root, UNIT_BOX, mat('wood'), seats, { name: 'benches:seats', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('woodDark'), backs, { name: 'benches:backs', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('steelDark'), legs, { name: 'benches:legs' });
}

// ---------------------------------------------------------------------------
// Trash cans, hydrants, bollards, lamps
// ---------------------------------------------------------------------------
function addStreetFurniture(kit: DistrictKit): void {
  const cans: Array<[number, number]> = [
    [-19.5, 24.5],
    [21.2, 21.5],
    [-31.8, 17.5],
    [31.8, 20.5],
    [13.8, 31.6],
  ];
  const canBodies: Xform[] = [];
  const canLids: Xform[] = [];
  for (const [i, [x, z]] of cans.entries()) {
    canBodies.push({ p: [x, 0.41, z], s: [1, 0.82, 1] });
    canLids.push({ p: [x, 0.86, z], s: [1, 1, 1] });
    addBoxCollider(kit, `plaza:trash:${i}`, x, 0.43, z, 0.29, 0.43, 0.29, 'metal', 'prop');
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.28, 0.25, 1, 12), mat('teal'), canBodies, {
    name: 'trash:bodies',
    shadow: true,
  });
  addInstances(kit.root, new THREE.CylinderGeometry(0.31, 0.31, 0.07, 12), mat('steelDark'), canLids, {
    name: 'trash:lids',
    shadow: true,
  });

  // Hydrants.
  const hydrants: Array<[number, number]> = [
    [33.2, 34.2],
    [-30.4, 33.8],
  ];
  const hydBodies: Xform[] = [];
  const hydDomes: Xform[] = [];
  const hydCaps: Xform[] = [];
  for (const [i, [x, z]] of hydrants.entries()) {
    hydBodies.push({ p: [x, 0.31, z] });
    hydDomes.push({ p: [x, 0.67, z] });
    for (const side of [-1, 1] as const) {
      hydCaps.push({ p: [x + side * 0.17, 0.45, z], r: [0, 0, Math.PI / 2] });
    }
    addBoxCollider(kit, `plaza:hydrant:${i}`, x, 0.34, z, 0.18, 0.34, 0.18, 'metal', 'prop');
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.14, 0.17, 0.62, 10), mat('red'), hydBodies, {
    name: 'hydrants:bodies',
    shadow: true,
  });
  addInstances(kit.root, new THREE.SphereGeometry(0.17, 10, 8), mat('red'), hydDomes, {
    name: 'hydrants:domes',
    shadow: true,
  });
  addInstances(kit.root, new THREE.CylinderGeometry(0.075, 0.075, 0.16, 8), mat('red'), hydCaps, {
    name: 'hydrants:caps',
  });

  // Bollards flanking the south approach.
  const bollards: Array<[number, number]> = [
    [-8.4, 37.5],
    [8.4, 37.5],
    [-8.4, 33.5],
    [8.4, 33.5],
  ];
  const bolX: Xform[] = [];
  for (const [i, [x, z]] of bollards.entries()) {
    bolX.push({ p: [x, 0.43, z] });
    addBoxCollider(kit, `plaza:bollard:${i}`, x, 0.43, z, 0.16, 0.43, 0.16, 'metal', 'prop');
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.13, 0.16, 0.86, 10), mat('steelDark'), bolX, {
    name: 'bollards',
    shadow: true,
  });
}

function addLamps(kit: DistrictKit): void {
  const positions: Array<[number, number]> = [
    [-35, -10],
    [-35, 20],
    [-35, 30],
    [35, 14],
    [35, 30],
    [35, -18],
    [-12, 34.8],
    [12, 34.8],
  ];
  const poles: Xform[] = [];
  const bases: Xform[] = [];
  const lanterns: Xform[] = [];
  const caps: Xform[] = [];
  for (const [i, [x, z]] of positions.entries()) {
    poles.push({ p: [x, 2.25, z] });
    bases.push({ p: [x, 0.175, z] });
    lanterns.push({ p: [x, 4.7, z] });
    caps.push({ p: [x, 4.99, z], r: [0, Math.PI / 4, 0] });
    addBoxCollider(kit, `plaza:lamp:${i}`, x, 2.25, z, 0.1, 2.25, 0.1, 'metal', 'prop');
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.07, 0.1, 4.5, 8), mat('steelDark'), poles, {
    name: 'lamps:poles',
    shadow: true,
  });
  addInstances(kit.root, new THREE.CylinderGeometry(0.18, 0.23, 0.35, 8), mat('steelDark'), bases, {
    name: 'lamps:bases',
    shadow: true,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#ffe3b0',
    emissive: '#ffb45e',
    emissiveIntensity: 1.25,
    roughness: 0.45,
    metalness: 0.05,
  });
  addInstances(kit.root, new THREE.BoxGeometry(0.34, 0.44, 0.34), bulbMat, lanterns, {
    name: 'lamps:lanterns',
    shadow: false,
  });
  addInstances(kit.root, new THREE.ConeGeometry(0.3, 0.25, 4), mat('steelDark'), caps, {
    name: 'lamps:caps',
    shadow: true,
  });
}

// ---------------------------------------------------------------------------
// Palms (instanced trunks + fronds)
// ---------------------------------------------------------------------------
const FROND_GEOMETRY = (() => {
  const segs = 7;
  const length = 2.75;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = t * length;
    const y = 0.38 * t - 1.25 * t * t + 0.35 * t * t * t;
    const half = 0.3 * Math.pow(t + 0.001, 0.46) * Math.pow(1 - t + 0.001, 0.32);
    pos.push(x, y, -half, x, y + 0.05 * (1 - t), 0, x, y, half);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    const e = a + 4;
    const f = a + 5;
    idx.push(a, b, d, b, e, d, b, c, e, c, f, e);
  }
  const uvs: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    uvs.push(t, 0, t, 0.5, t, 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
})();

function addPalms(kit: DistrictKit, palms: PalmDef[]): void {
  const trunks: Xform[] = [];
  const fronds: Xform[] = [];
  for (const [i, p] of palms.entries()) {
    trunks.push({
      p: [p.x, p.baseY + p.height / 2, p.z],
      r: [0, p.seed * 0.6, 0],
      s: [1, p.height, 1],
    });
    addCylinderCollider(
      kit,
      `plaza:palm:${i}`,
      p.x,
      p.baseY + p.height / 2,
      p.z,
      0.23,
      p.height / 2,
      'dirt',
      'prop',
    );
    const crownY = p.baseY + p.height - 0.08;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + p.seed * 0.9;
      const rz = (i % 3 - 1) * 0.07 + 0.04;
      const s = 0.9 + ((p.seed * 7 + i * 3) % 10) * 0.018;
      fronds.push({ p: [p.x, crownY, p.z], r: [0, a, rz], s: [s, s, s] });
    }
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.13, 0.23, 1, 8), mat('bark'), trunks, {
    name: 'palms:trunks',
    shadow: true,
  });
  addInstances(kit.root, FROND_GEOMETRY, mat('palmLeaf'), fronds, {
    name: 'palms:fronds',
    shadow: true,
  });
}

// ---------------------------------------------------------------------------
// Perimeter architecture
// ---------------------------------------------------------------------------
type Face = 'N' | 'S' | 'W' | 'E';

interface BuildingDef {
  key: string;
  face: Face;
  u0: number;
  u1: number;
  h: number;
  wall: MK;
  style: 'arcade' | 'shops';
  sign?: { title: string; sub: string; bg: string; fg: string; accent: string };
  balcony?: boolean;
  awning?: boolean;
  muralBase?: boolean;
  roof?: 'tank' | 'ac';
}

interface FacePlacement {
  x: number;
  z: number;
  w: number;
  d: number;
  rotY: number;
  span: number;
}

function placement(b: BuildingDef): FacePlacement {
  const span = b.u1 - b.u0;
  const mid = (b.u0 + b.u1) / 2;
  switch (b.face) {
    case 'N':
      return { x: mid, z: -42.25, w: span, d: 7.5, rotY: 0, span };
    case 'S':
      return { x: mid, z: 42.25, w: span, d: 7.5, rotY: Math.PI, span };
    case 'W':
      return { x: -42.25, z: mid, w: 7.5, d: span, rotY: Math.PI / 2, span };
    case 'E':
      return { x: 42.25, z: mid, w: 7.5, d: span, rotY: -Math.PI / 2, span };
  }
}

function facadePoint(b: BuildingDef, u: number, out: number, y: number): { x: number; y: number; z: number; rotY: number } {
  switch (b.face) {
    case 'N':
      return { x: u, y, z: -38.5 + out, rotY: 0 };
    case 'S':
      return { x: u, y, z: 38.5 - out, rotY: Math.PI };
    case 'W':
      return { x: -38.5 + out, y, z: u, rotY: Math.PI / 2 };
    case 'E':
      return { x: 38.5 - out, y, z: u, rotY: -Math.PI / 2 };
  }
}

function addArchitecture(kit: DistrictKit): void {
  const buildings: BuildingDef[] = [
    {
      key: 'nw', face: 'N', u0: -43, u1: -31, h: 12.6, wall: 'cream', style: 'arcade',
      sign: brand('MARISOL BAY REC DEPT', 'PARKS · PLAZA · PROGRAMS', PAL.deepTeal, PAL.cream, PAL.marigold),
      balcony: true, awning: true, roof: 'ac',
    },
    {
      key: 'nmural', face: 'N', u0: -31, u1: -8.8, h: 10.4, wall: 'brickWarm', style: 'arcade',
      muralBase: true, roof: 'ac',
    },
    {
      key: 'n3', face: 'N', u0: 8.8, u1: 27, h: 8.6, wall: 'terracotta', style: 'shops',
      sign: brand('GRIPTAPE', 'SKATE SHOP · MARISOL BAY', PAL.ink, PAL.cream, PAL.marigold),
      awning: true, roof: 'ac',
    },
    {
      key: 'n4', face: 'N', u0: 27, u1: 43, h: 14.4, wall: 'cream', style: 'shops',
      sign: brand('LOW TIDE WHEELS', 'URETHANE · TRUCKS · GRIP', PAL.marigold, PAL.ink, PAL.deepTeal),
      balcony: true, awning: true, roof: 'tank',
    },
    {
      key: 'sw1', face: 'S', u0: -43, u1: -27, h: 9.2, wall: 'orange', style: 'shops',
      sign: brand('WAX POETIC WAX', 'SURF WAX · SKATE WAX · SINCE 94', PAL.deepTeal, PAL.cream, PAL.marigold),
      awning: true, roof: 'ac',
    },
    {
      key: 'sw2', face: 'S', u0: -27, u1: -8.8, h: 12, wall: 'cream', style: 'arcade',
      sign: brand('CURB APPEAL SKATES', 'DECKS · SHOES · PLAZA LORE', PAL.brick, PAL.cream, PAL.gold),
      balcony: true, awning: true, roof: 'ac',
    },
    {
      key: 'se1', face: 'S', u0: 8.8, u1: 27, h: 8.5, wall: 'teal', style: 'shops',
      sign: brand('SIDEWALK RADIO 101.3', 'MARISOL BAY ALTERNATIVE', PAL.ink, PAL.cream, PAL.seafoam),
      awning: true, roof: 'ac',
    },
    {
      key: 'se2', face: 'S', u0: 27, u1: 43, h: 13.5, wall: 'cream', style: 'shops',
      sign: brand('GRIT & GOLD BURGERS', 'OPEN LATE · PLAZA SIDE', PAL.deepTeal, PAL.cream, PAL.marigold),
      balcony: true, awning: true, roof: 'ac',
    },
    {
      key: 'wn1', face: 'W', u0: -38.5, u1: -22, h: 11.5, wall: 'brickWarm', style: 'arcade',
      sign: brand('77 TRANSMISSIONS', 'RADIO REPAIR · TAPES · VINYL', PAL.ink, PAL.cream, PAL.pink),
      balcony: true, roof: 'ac',
    },
    {
      key: 'wn2', face: 'W', u0: -22, u1: -8.8, h: 8.2, wall: 'cream', style: 'shops',
      sign: brand('KOOK PROOF', 'SUNSCREEN · HATS · SHADES', PAL.terracotta, PAL.cream, PAL.marigold),
      awning: true, roof: 'ac',
    },
    {
      key: 'ws1', face: 'W', u0: 8.8, u1: 23, h: 12.2, wall: 'terracotta', style: 'arcade',
      sign: brand('SALTINE SUPPLY', 'BOARDS · WAX · SUNSCREEN', PAL.deepTeal, PAL.cream, PAL.seafoam),
      balcony: true, awning: true, roof: 'ac',
    },
    {
      key: 'ws2', face: 'W', u0: 23, u1: 38.5, h: 8.8, wall: 'cream', style: 'shops',
      awning: true, roof: 'ac',
    },
    {
      key: 'en1', face: 'E', u0: -38.5, u1: -24, h: 9.5, wall: 'cream', style: 'arcade',
      balcony: true, awning: true, roof: 'ac',
    },
    {
      key: 'en2', face: 'E', u0: -24, u1: -8.8, h: 13.2, wall: 'brickWarm', style: 'shops',
      sign: brand('LOW TIDE WHEELS', 'CONICALS · BEARINGS · WAX', PAL.marigold, PAL.ink, PAL.deepTeal),
      balcony: true, awning: true, roof: 'tank',
    },
    {
      key: 'es1', face: 'E', u0: 15.5, u1: 27, h: 8.4, wall: 'orange', style: 'shops',
      sign: brand('CORAL BAY KITES', 'KITES · FLAGS · BEACH STUFF', PAL.teal, PAL.cream, PAL.gold),
      awning: true, roof: 'ac',
    },
    {
      key: 'es2', face: 'E', u0: 27, u1: 38.5, h: 11.8, wall: 'cream', style: 'arcade',
      sign: brand('SIDEWALK RADIO 101.3', 'LIVE FROM THE PLAZA', PAL.ink, PAL.cream, PAL.seafoam),
      balcony: true, awning: true, roof: 'ac',
    },
  ];

  const windowTex = makeTex(256, 384, drawWindow);
  const windowMat = new THREE.MeshStandardMaterial({
    map: windowTex ?? null,
    color: windowTex ? 0xffffff : '#3a5f6b',
    roughness: 0.42,
    metalness: 0.16,
  });
  const arcadeMat = new THREE.MeshStandardMaterial({
    map: makeTex(512, 256, drawStorefront('arcade')),
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    roughness: 0.72,
    metalness: 0.04,
    emissive: new THREE.Color('#3c210c'),
    emissiveIntensity: 0.24,
  });
  const shopMat = new THREE.MeshStandardMaterial({
    map: makeTex(512, 256, drawStorefront('shops')),
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    roughness: 0.7,
    metalness: 0.04,
    emissive: new THREE.Color('#3c210c'),
    emissiveIntensity: 0.22,
  });
  const railingMat = new THREE.MeshStandardMaterial({
    map: makeTex(256, 128, drawRailing),
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.18,
    side: THREE.DoubleSide,
    roughness: 0.55,
    metalness: 0.45,
  });
  const awningMats: THREE.Material[] = [
    [PAL.coral, PAL.cream],
    [PAL.teal, PAL.cream],
    [PAL.marigold, PAL.teal],
  ].map(([a, b], i) => {
    const tex = makeTex(256, 128, drawStripes(a, b));
    return new THREE.MeshStandardMaterial({
      map: tex ?? null,
      color: tex ? 0xffffff : i === 1 ? '#1f8a8c' : i === 2 ? '#f2b33d' : '#c94833',
      roughness: 0.85,
      metalness: 0.02,
    });
  });

  const windows: Xform[] = [];
  const balconySlabs: Xform[] = [];
  const balconyRails: Xform[] = [];
  const arcadePanels: Xform[] = [];
  const shopPanels: Xform[] = [];
  const awningGroups: Xform[][] = [[], [], []];
  const cornices: Xform[] = [];
  const roofs: Xform[] = [];
  const acUnits: Xform[] = [];

  for (let bi = 0; bi < buildings.length; bi++) {
    const b = buildings[bi];
    const p = placement(b);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(p.w, b.h, p.d),
      tiledMaterial(b.wall, p.span / 4.2, b.h / 3.6),
    );
    body.position.set(p.x, b.h / 2, p.z);
    body.castShadow = true;
    body.receiveShadow = true;
    body.name = `bld:${b.key}:body`;
    kit.root.add(body);
    addBoxCollider(kit, `plaza:bld:${b.key}`, p.x, b.h / 2, p.z, p.w / 2, b.h / 2, p.d / 2, 'brick', 'building');

    // Roof lip + front cornice.
    roofs.push({
      p: [p.x, b.h + 0.06, p.z],
      s: [p.w + 0.35, 0.12, p.d + 0.35],
    });
    if (b.face === 'N') {
      cornices.push({ p: [p.x, b.h - 0.18, -38.5 + 0.16], s: [p.span + 0.5, 0.34, 0.55] });
    } else if (b.face === 'S') {
      cornices.push({ p: [p.x, b.h - 0.18, 38.5 - 0.16], s: [p.span + 0.5, 0.34, 0.55] });
    } else if (b.face === 'W') {
      cornices.push({ p: [-38.5 + 0.16, b.h - 0.18, p.z], s: [0.55, 0.34, p.span + 0.5] });
    } else {
      cornices.push({ p: [38.5 - 0.16, b.h - 0.18, p.z], s: [0.55, 0.34, p.span + 0.5] });
    }
    if (b.roof === 'ac' || b.roof === 'tank') {
      const acCount = p.span > 16 ? 2 : 1;
      for (let a = 0; a < acCount; a++) {
        const u = b.u0 + 3 + (a + 0.5) * ((p.span - 6) / acCount);
        const fp = facadePoint(b, u, -2.1, b.h + 0.36);
        acUnits.push({ p: [fp.x, fp.y, fp.z], s: [0.95, 0.55, 0.75] });
      }
    }

    // Ground-floor glazing panels.
    if (!b.muralBase) {
      const panels = Math.max(1, Math.round((p.span - 2) / 8.5));
      const panelW = (p.span - 1.7) / panels;
      for (let k = 0; k < panels; k++) {
        const u = b.u0 + 0.85 + panelW * (k + 0.5);
        const fp = facadePoint(b, u, 0.045, 1.72);
        const x: Xform = { p: [fp.x, fp.y, fp.z], r: [0, fp.rotY, 0], s: [panelW, 3.4, 1] };
        if (b.style === 'arcade') arcadePanels.push(x);
        else shopPanels.push(x);
      }
    }

    // Upper windows.
    const rows: number[] = [];
    let rowY = b.muralBase ? 6.9 : 5.35;
    while (rowY < b.h - 1.15) {
      rows.push(rowY);
      rowY += 2.7;
    }
    const cols = Math.max(2, Math.floor((p.span - 2.4) / 2.6) + 1);
    for (let r = 0; r < rows.length; r++) {
      for (let col = 0; col < cols; col++) {
        const u = cols === 1 ? (b.u0 + b.u1) / 2 : b.u0 + 1.4 + (col / (cols - 1)) * (p.span - 2.8);
        const fp = facadePoint(b, u, 0.055, rows[r]);
        windows.push({ p: [fp.x, fp.y, fp.z], r: [0, fp.rotY, 0], s: [1.25, 1.78, 1] });
        if (b.balcony && r === 1 && col % 2 === 0) {
          const slab = facadePoint(b, u, 0.4, rows[r] - 0.92);
          balconySlabs.push({ p: [slab.x, slab.y, slab.z], r: [0, fp.rotY, 0], s: [2.0, 0.14, 0.8] });
          const rail = facadePoint(b, u, 0.78, rows[r] - 0.52);
          balconyRails.push({ p: [rail.x, rail.y, rail.z], r: [0, fp.rotY, 0], s: [2.0, 0.72, 1] });
        }
      }
    }

    // Awnings over selected storefronts.
    if (b.awning && !b.muralBase) {
      const n = Math.max(1, Math.floor(p.span / 9));
      for (let k = 0; k < n; k++) {
        const u = b.u0 + (p.span * (k + 0.5)) / n;
        const fp = facadePoint(b, u, 0.72, 3.25);
        awningGroups[(bi + k) % 3].push({
          p: [fp.x, fp.y, fp.z],
          r: [0.34, fp.rotY, 0],
          s: [2.9, 0.08, 1.3],
        });
      }
    }

    // Facade brand sign.
    if (b.sign) {
      const fp = facadePoint(b, (b.u0 + b.u1) / 2, 0.14, 3.92);
      addSign(kit.root, {
        w: Math.min(6.8, p.span - 2.2),
        h: 0.72,
        x: fp.x,
        y: fp.y,
        z: fp.z,
        ry: fp.rotY,
        draw: brandDraw(b.sign.title, b.sign.sub, b.sign.bg, b.sign.fg, b.sign.accent),
        fallback: b.sign.bg,
        texW: 1024,
        texH: 160,
        name: `bld:${b.key}:sign`,
      });
    }
  }

  addInstances(kit.root, UNIT_PLANE, windowMat, windows, { name: 'buildings:windows', receive: true });
  addInstances(kit.root, UNIT_PLANE, arcadeMat, arcadePanels, { name: 'buildings:arcades', renderOrder: 1 });
  addInstances(kit.root, UNIT_PLANE, shopMat, shopPanels, { name: 'buildings:shops', renderOrder: 1 });
  addInstances(kit.root, UNIT_BOX, mat('cream'), balconySlabs, { name: 'buildings:balconies', shadow: true });
  addInstances(kit.root, UNIT_PLANE, railingMat, balconyRails, { name: 'buildings:balcony-rails', renderOrder: 2 });
  for (let i = 0; i < awningGroups.length; i++) {
    addInstances(kit.root, UNIT_BOX, awningMats[i], awningGroups[i], {
      name: `buildings:awnings:${i}`,
      shadow: true,
    });
  }
  addInstances(kit.root, UNIT_BOX, mat('cream'), cornices, { name: 'buildings:cornices', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('concreteDark'), roofs, { name: 'buildings:roofs', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('steelDark'), acUnits, { name: 'buildings:ac', shadow: true });

  // Clock tower above the north-west block.
  const clockTex = makeTex(512, 512, drawClock);
  const clockMat = new THREE.MeshStandardMaterial({
    map: clockTex ?? null,
    color: clockTex ? 0xffffff : '#f5ead6',
    roughness: 0.65,
    metalness: 0.05,
  });
  const tower = new THREE.Mesh(new THREE.BoxGeometry(3.8, 7.6, 3.8), tiledMaterial('cream', 2, 2));
  tower.position.set(-34.5, 16.0, -40.0);
  tower.castShadow = true;
  tower.receiveShadow = true;
  tower.name = 'clock-tower:body';
  kit.root.add(tower);
  const towerCap = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 4.2), mat('terracotta'));
  towerCap.position.set(-34.5, 19.95, -40.0);
  towerCap.castShadow = true;
  towerCap.name = 'clock-tower:cornice';
  kit.root.add(towerCap);
  const towerRoof = new THREE.Mesh(new THREE.ConeGeometry(2.9, 2.0, 4), mat('terracotta'));
  towerRoof.position.set(-34.5, 21.1, -40.0);
  towerRoof.rotation.y = Math.PI / 4;
  towerRoof.castShadow = true;
  towerRoof.name = 'clock-tower:roof';
  kit.root.add(towerRoof);
  const clockS = new THREE.Mesh(new THREE.CircleGeometry(1.12, 32), clockMat);
  clockS.position.set(-34.5, 17.0, -38.06);
  clockS.name = 'clock-tower:face-s';
  kit.root.add(clockS);
  const clockE = new THREE.Mesh(new THREE.CircleGeometry(1.12, 32), clockMat);
  clockE.position.set(-32.56, 17.0, -40.0);
  clockE.rotation.y = Math.PI / 2;
  clockE.name = 'clock-tower:face-e';
  kit.root.add(clockE);
  const louver = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.7), mat('steelDark'));
  louver.position.set(-34.5, 14.35, -38.08);
  louver.name = 'clock-tower:louver';
  kit.root.add(louver);

  // Rooftop water tower on the north-east block.
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 2.2, 14), mat('woodDark'));
  tank.position.set(35, 17.0, -42.0);
  tank.castShadow = true;
  tank.name = 'water-tower:tank';
  kit.root.add(tank);
  const tankBase = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.35, 1.5, 12), mat('steelDark'));
  tankBase.position.set(35, 15.15, -42.0);
  tankBase.castShadow = true;
  tankBase.name = 'water-tower:base';
  kit.root.add(tankBase);
  const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.85, 1.1, 14), mat('steelDark'));
  tankRoof.position.set(35, 18.65, -42.0);
  tankRoof.castShadow = true;
  tankRoof.name = 'water-tower:roof';
  kit.root.add(tankRoof);

  // Gate arches (south entry and north gate).
  addGateway(kit, 41.5, true);
  addGateway(kit, -41.5, false);

  // Banner pylons framing the west and east gates.
  const bannerPoles: Array<[number, number]> = [
    [-40.5, -8.2],
    [-40.5, 8.2],
    [40.5, -8.2],
    [40.5, 15.0],
  ];
  const poleX: Xform[] = [];
  for (const [i, [x, z]] of bannerPoles.entries()) {
    poleX.push({ p: [x, 2.45, z], s: [1, 4.9, 1] });
    addBoxCollider(kit, `plaza:banner-pole:${i}`, x, 2.45, z, 0.09, 2.45, 0.09, 'metal', 'prop');
    const inward = x < 0 ? 0.2 : -0.2;
    addSign(kit.root, {
      w: 0.95,
      h: 2.3,
      x: x + inward,
      y: 3.4,
      z,
      ry: x < 0 ? Math.PI / 2 : -Math.PI / 2,
      draw: drawBanner,
      fallback: '#f2b33d',
      doubleSide: true,
      texW: 256,
      texH: 640,
      name: `gate-banner:${i}`,
    });
  }
  addInstances(kit.root, new THREE.CylinderGeometry(0.06, 0.09, 1, 8), mat('steelDark'), poleX, {
    name: 'gate-banner-poles',
    shadow: true,
  });
}

function addGateway(kit: DistrictKit, z: number, south: boolean): void {
  const pillars: Xform[] = [];
  const caps: Xform[] = [];
  for (const side of [-1, 1] as const) {
    const x = side * 7.15;
    pillars.push({ p: [x, 1.95, z], s: [0.85, 3.9, 0.85] });
    caps.push({ p: [x, 4.05, z], s: [1.05, 0.3, 1.05] });
    addBoxCollider(kit, `plaza:gate:${south ? 'south' : 'north'}:pillar:${side > 0 ? 'r' : 'l'}`, x, 1.95, z, 0.425, 1.95, 0.425, 'brick', 'gate');
  }
  addInstances(kit.root, UNIT_BOX, mat('terracotta'), pillars, { name: 'gate:pillars', shadow: true });
  addInstances(kit.root, UNIT_BOX, mat('cream'), caps, { name: 'gate:caps', shadow: true });

  const arch = new THREE.Mesh(new THREE.TorusGeometry(7.15, 0.26, 8, 36, Math.PI), mat('teal'));
  arch.position.set(0, 3.9, z);
  arch.scale.set(1, 0.36, 1);
  arch.castShadow = true;
  arch.name = `gate:${south ? 'south' : 'north'}:arch`;
  kit.root.add(arch);

  const header = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.4, 0.18), mat('paintedMetal'));
  header.position.set(0, 4.95, z);
  header.castShadow = true;
  header.name = `gate:${south ? 'south' : 'north'}:header`;
  kit.root.add(header);
  for (const side of [-1, 1] as const) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 6), mat('steelDark'));
    rod.position.set(side * 2.8, 5.92, z);
    rod.name = `gate:${south ? 'south' : 'north'}:rod:${side > 0 ? 'r' : 'l'}`;
    kit.root.add(rod);
  }

  const outsideSign = south
    ? brand('EMBARCADERO PLAZA', 'MARISOL BAY REC DEPT · EST. 1912', PAL.deepTeal, PAL.cream, PAL.marigold)
    : brand('MARIGOLD ST.', 'DOWNTOWN  ↑  1 BLOCK', '#3a1f36', PAL.cream, PAL.pink);
  const insideSign = south
    ? brand('GRIPTAPE', 'SEE YOU AT THE FOUNTAIN', PAL.brick, PAL.cream, PAL.gold)
    : brand('MARISOL BAY', 'EMBARCADERO PLAZA · NORTH GATE', PAL.deepTeal, PAL.cream, PAL.seafoam);
  addSign(kit.root, {
    w: 6.6,
    h: 1.2,
    x: 0,
    y: 4.95,
    z: z + (south ? 0.105 : -0.105),
    ry: south ? 0 : Math.PI,
    draw: brandDraw(outsideSign.title, outsideSign.sub, outsideSign.bg, outsideSign.fg, outsideSign.accent),
    fallback: outsideSign.bg,
    texW: 1024,
    texH: 190,
    name: `gate:${south ? 'south' : 'north'}:sign:outside`,
  });
  addSign(kit.root, {
    w: 6.6,
    h: 1.2,
    x: 0,
    y: 4.95,
    z: z + (south ? -0.105 : 0.105),
    ry: south ? Math.PI : 0,
    draw: brandDraw(insideSign.title, insideSign.sub, insideSign.bg, insideSign.fg, insideSign.accent),
    fallback: insideSign.bg,
    texW: 1024,
    texH: 190,
    name: `gate:${south ? 'south' : 'north'}:sign:inside`,
  });

  kit.obstacles.push({
    id: `plaza:gate:${south ? 'south' : 'north'}`,
    districtId: 'plaza',
    type: 'gate',
    label: south ? 'Embarcadero Entry Arch' : 'North Gate Arch',
    position: { x: 0, y: 0, z },
    size: { x: 15, y: 6.5, z: 1 },
    difficulty: 1,
    tags: ['gate', 'landmark', 'arch'],
  });
}

// ---------------------------------------------------------------------------
// String lights + paper lanterns
// ---------------------------------------------------------------------------
function addStringLights(kit: DistrictKit): void {
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#ffe2ad',
    emissive: '#ffb85c',
    emissiveIntensity: 1.35,
    roughness: 0.5,
  });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#ffe9c8',
    emissive: '#ff9d5c',
    emissiveIntensity: 0.9,
    roughness: 0.8,
  });
  const cableMat = mat('black');
  const bulbX: Xform[] = [];
  const lanternX: Xform[] = [];

  const strand = (
    a: [number, number, number],
    b: [number, number, number],
    sag: number,
    bulbs: number,
    lanterns: number[] = [],
  ): void => {
    const start = new THREE.Vector3(a[0], a[1], a[2]);
    const end = new THREE.Vector3(b[0], b[1], b[2]);
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const ctrl = new THREE.Vector3(mid.x, (start.y + end.y) / 2 - sag * 2, mid.z);
    const curve = new THREE.QuadraticBezierCurve3(start, ctrl, end);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.014, 4, false), cableMat);
    tube.name = 'string-lights:cable';
    kit.root.add(tube);
    for (let i = 1; i <= bulbs; i++) {
      const t = i / (bulbs + 1);
      const p = curve.getPoint(t);
      bulbX.push({ p: [p.x, p.y - 0.035, p.z] });
    }
    for (const idx of lanterns) {
      const t = idx / (bulbs + 1);
      const p = curve.getPoint(t);
      lanternX.push({ p: [p.x, p.y - 0.17, p.z], s: [1, 1.15, 1] });
    }
  };

  strand([-35, 4.55, -10], [35, 4.55, 14], 1.35, 28, [5, 11, 17, 23]);
  strand([-12, 4.55, 34.8], [12, 4.55, 34.8], 0.8, 12, [4, 8]);
  strand([-24.7, 3.55, 28.0], [-12, 4.55, 34.8], 0.7, 8);

  addInstances(kit.root, new THREE.SphereGeometry(0.05, 6, 5), bulbMat, bulbX, {
    name: 'string-lights:bulbs',
    shadow: false,
  });
  addInstances(kit.root, new THREE.SphereGeometry(0.15, 8, 6), lanternMat, lanternX, {
    name: 'string-lights:lanterns',
    shadow: false,
  });
  const centerLight = new THREE.PointLight('#ffc27a', 18, 16, 2);
  centerLight.position.set(0, 3.3, 2);
  centerLight.name = 'plaza:string-light-glow';
  kit.root.add(centerLight);
}

// ---------------------------------------------------------------------------
// Spawns, landmarks, final assembly
// ---------------------------------------------------------------------------
function addSpawnsAndLandmarks(kit: DistrictKit): void {
  // Opening framing: compass medallion and Sunburst Fountain on the left-centre
  // axis, with the mural wall, clock tower and terrace ahead.
  kit.addSpawn('plaza:spawn', 'Plaza Entry · South Promenade', 0, 0, 24, 0.3, 'spawn');
  kit.addSpawn('plaza:spawn:west', 'West Promenade', -29.5, 0, 17, -Math.PI / 2, 'checkpoint');
  kit.addSpawn('plaza:spawn:stairs', 'Grand Terrace Run-Up', 12, 0, 5.5, 0, 'checkpoint');
  kit.addSpawn('plaza:spawn:east', 'East Promenade', 30, 0, 22, 0, 'checkpoint');

  kit.addLandmark(
    'plaza:landmark:fountain',
    'Sunburst Fountain',
    'An octagonal marble basin with brass coping and a tiered sunburst/skate-wheel sculpture at its centre.',
    -9, 0, -5, 7,
  );
  kit.addLandmark(
    'plaza:landmark:mural',
    'Marisol Bay Mural Wall',
    'A five-and-a-half metre hand-painted civic mural above a low wooden stage.',
    -20, 0, -36.5, 9,
  );
  kit.addLandmark(
    'plaza:landmark:stairs',
    'Grand Terrace Stairs',
    'Five marble steps and two steel handrails dropping from the north terrace into the plaza.',
    12, 0, -9, 7,
  );
  kit.addLandmark(
    'plaza:landmark:kiosk',
    'Poe & Co. Coffee Kiosk',
    'A striped-awning coffee kiosk with a chalkboard menu and a rooftop cup.',
    -25, 0, 30, 6,
  );
  kit.addLandmark(
    'plaza:landmark:arch',
    'Embarcadero Entry Arch',
    'The tiled south archway to Embarcadero Plaza, framed by banners and string lights.',
    0, 0, 41.5, 6,
  );
  kit.addLandmark(
    'plaza:landmark:clock',
    'Marisol Clock Tower',
    'A stucco clock tower rising above the north-west block.',
    -34.5, 0, -38.5, 5,
  );
}

function countStats(root: THREE.Object3D): { meshes: number; triangles: number } {
  let meshes = 0;
  let triangles = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh) return;
    meshes += 1;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    const count = geo.index ? geo.index.count : geo.getAttribute('position')?.count ?? 0;
    const instances = (mesh as THREE.InstancedMesh).isInstancedMesh
      ? (mesh as THREE.InstancedMesh).count
      : 1;
    triangles += (count / 3) * instances;
  });
  return { meshes, triangles: Math.round(triangles) };
}

export function buildPlazaDistrict(): DistrictBuild {
  const kit = new DistrictKit('plaza', 'Embarcadero Plaza');
  const benches: BenchDef[] = [
    { x: 3.5, z: 21.2, y: 0, rot: Math.PI },
    { x: -17.5, z: 23.0, y: 0, rot: Math.PI / 2 },
    { x: -34.0, z: 23.5, y: 0, rot: Math.PI / 2 },
  ];
  const palms: PalmDef[] = [
    { x: -35.2, z: -24, baseY: 0, height: 6.4, seed: 1 },
    { x: -35.2, z: -13, baseY: 0, height: 5.8, seed: 2 },
    { x: -35.2, z: 15.5, baseY: 0, height: 6.8, seed: 3 },
    { x: -35.2, z: 26, baseY: 0, height: 5.6, seed: 4 },
    { x: 35.2, z: -24, baseY: 0, height: 6.0, seed: 5 },
    { x: 35.2, z: -13, baseY: 0, height: 6.6, seed: 6 },
    { x: 35.2, z: 20.5, baseY: 0, height: 6.2, seed: 7 },
    { x: 35.2, z: 33.5, baseY: 0, height: 5.7, seed: 8 },
  ];

  addGround(kit);
  addFountain(kit);
  addTerrace(kit, benches, palms);
  addThreeStair(kit);
  addLedges(kit);
  addManualPadAndCurb(kit);
  addPlanters(kit, palms);
  addBank(kit);
  addMuralStage(kit);
  addKiosk(kit);
  addBusShelter(kit, benches);
  addArchitecture(kit);
  addBenches(kit, benches);
  addStreetFurniture(kit);
  addLamps(kit);
  addPalms(kit, palms);
  addStringLights(kit);
  addSpawnsAndLandmarks(kit);

  const build = kit.finalize({
    min: { x: -46, y: -5, z: -46 },
    max: { x: 46, y: 40, z: 46 },
  });
  build.root.userData.stats = countStats(build.root);
  return build;
}
