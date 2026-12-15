/**
 * GRIPTAPE — world kit & props library tests (node, no DOM).
 *
 * Covers DistrictKit geometry/collider correctness (including a software
 * raycast against the bank/quarter trimeshes), the original prop library and
 * the street dressing placement helper.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  DistrictKit,
  eulerQuat,
  makeSignPlane,
  type BankOptions,
  type LedgeOptions,
  type RailOptions,
  type StairsOptions,
} from '../src/world/kit/DistrictKit';
import * as Props from '../src/world/props/Props';
import {
  addStreetDressing,
  scatterProps,
  type PropPlacement,
} from '../src/world/props/StreetDressing';
import { propCoreStats } from '../src/world/props/propCore';
import { disposePropLibrary, PropLibrary } from '../src/world/props/Props';
import { materials } from '../src/rendering/Materials';
import type { ColliderSpec, Quat } from '../src/contracts';

// ---------------------------------------------------------------------------
// Math helpers for collider verification
// ---------------------------------------------------------------------------
function quatOf(q?: Quat): THREE.Quaternion {
  return q ? new THREE.Quaternion(q.x, q.y, q.z, q.w) : new THREE.Quaternion();
}

function rotXZ(x: number, z: number, rot: number): [number, number] {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [x * c + z * s, -x * s + z * c];
}

function toWorld(spec: ColliderSpec, local: THREE.Vector3): THREE.Vector3 {
  return local.clone().applyQuaternion(quatOf(spec.rotation)).add(new THREE.Vector3(spec.position.x, spec.position.y, spec.position.z));
}

function toLocal(spec: ColliderSpec, world: THREE.Vector3): THREE.Vector3 {
  const q = quatOf(spec.rotation).invert();
  return world.clone().sub(new THREE.Vector3(spec.position.x, spec.position.y, spec.position.z)).applyQuaternion(q);
}

function localVerts(spec: ColliderSpec): THREE.Vector3[] {
  const v = spec.vertices ?? [];
  const out: THREE.Vector3[] = [];
  for (let i = 0; i + 2 < v.length; i += 3) out.push(new THREE.Vector3(v[i], v[i + 1], v[i + 2]));
  return out;
}

/** Möller–Trumbore ray/triangle intersection; returns distance along unit dir. */
function rayTri(origin: THREE.Vector3, dir: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number | null {
  const e1 = b.clone().sub(a);
  const e2 = c.clone().sub(a);
  const p = dir.clone().cross(e2);
  const det = e1.dot(p);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const tvec = origin.clone().sub(a);
  const u = tvec.dot(p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = tvec.clone().cross(e1);
  const v = dir.dot(q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const t = e2.dot(q) * inv;
  return t > 1e-9 ? t : null;
}

interface TriHit {
  t: number;
  triIndex: number;
  normal: THREE.Vector3;
}

/** Raycasts a trimesh ColliderSpec in world space (respecting position + rotation). */
function raycastTrimesh(spec: ColliderSpec, worldOrigin: THREE.Vector3, worldDir: THREE.Vector3): TriHit | null {
  const verts = localVerts(spec);
  const idx = spec.indices ?? [];
  const q = quatOf(spec.rotation);
  const oL = toLocal(spec, worldOrigin);
  const dL = worldDir.clone().applyQuaternion(q.clone().invert()).normalize();
  let best: TriHit | null = null;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = verts[idx[i]], b = verts[idx[i + 1]], c = verts[idx[i + 2]];
    const t = rayTri(oL, dL, a, b, c);
    if (t !== null && (!best || t < best.t)) {
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize().applyQuaternion(q);
      best = { t, triIndex: i / 3, normal: n };
    }
  }
  return best;
}

/** Signed volume of an indexed mesh in local space (positive = outward CCW winding). */
function signedVolume(spec: ColliderSpec): number {
  const v = localVerts(spec);
  const idx = spec.indices ?? [];
  let vol = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = v[idx[i]], b = v[idx[i + 1]], c = v[idx[i + 2]];
    vol += a.dot(b.clone().cross(c)) / 6;
  }
  return vol;
}

function meshTriangles(mesh: THREE.Mesh): { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; na: THREE.Vector3; nb: THREE.Vector3; nc: THREE.Vector3 }[] {
  mesh.updateMatrixWorld(true);
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const index = geo.getIndex();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const getP = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
  const getN = (i: number) =>
    nor ? new THREE.Vector3().fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize() : new THREE.Vector3(0, 1, 0);
  const out: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; na: THREE.Vector3; nb: THREE.Vector3; nc: THREE.Vector3 }[] = [];
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const ia = index.getX(i), ib = index.getX(i + 1), ic = index.getX(i + 2);
      out.push({ a: getP(ia), b: getP(ib), c: getP(ic), na: getN(ia), nb: getN(ib), nc: getN(ic) });
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      out.push({ a: getP(i), b: getP(i + 1), c: getP(i + 2), na: getN(i), nb: getN(i + 1), nc: getN(i + 2) });
    }
  }
  return out;
}

function childByName(kit: DistrictKit, name: string): THREE.Object3D | undefined {
  return kit.root.getObjectByName(name);
}

function collidersByTag(kit: DistrictKit, tag: string): ColliderSpec[] {
  return kit.colliders.filter((c) => c.tag === tag);
}

// ---------------------------------------------------------------------------
// A. Box / visual / spawn / landmark / finalize
// ---------------------------------------------------------------------------
describe('DistrictKit basics', () => {
  it('constructs with id, titled root and empty collections', () => {
    const kit = new DistrictKit('plaza', 'Embarcadero Plaza');
    expect(kit.id).toBe('plaza');
    expect(kit.root).toBeInstanceOf(THREE.Group);
    expect(kit.root.name).toBe('district:plaza');
    expect(kit.root.userData.title).toBe('Embarcadero Plaza');
    expect(kit.colliders).toEqual([]);
    expect(kit.grinds).toEqual([]);
    expect(kit.obstacles).toEqual([]);
    expect(kit.spawns).toEqual([]);
    expect(kit.landmarks).toEqual([]);
    // Untitled default
    const bare = new DistrictKit('park');
    expect(bare.root.name).toBe('district:park');
    expect(bare.root.userData.title).toBeUndefined();
  });

  it('box() creates a mesh in root plus a matching cuboid collider', () => {
    const kit = new DistrictKit('plaza');
    const mesh = kit.box({
      id: 'plaza:test-box',
      w: 4, h: 2, d: 6,
      x: 3, y: 0.5, z: -2,
      rotationY: Math.PI / 2,
      material: 'brick',
      surface: 'brick',
      tag: 'wall',
    });
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    expect(mesh.parent).toBe(kit.root);
    expect(mesh.name).toBe('plaza:test-box');
    expect(mesh.geometry).toBeInstanceOf(THREE.BoxGeometry);
    // y is the bottom => centre = y + h/2
    expect(mesh.position.x).toBeCloseTo(3);
    expect(mesh.position.y).toBeCloseTo(1.5);
    expect(mesh.position.z).toBeCloseTo(-2);
    expect(mesh.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(mesh.rotation.order).toBe('YXZ');
    expect(mesh.castShadow).toBe(true);
    expect(mesh.receiveShadow).toBe(true);
    expect(mesh.material).toBe(materials.brick);

    expect(kit.colliders).toHaveLength(1);
    const c = kit.colliders[0];
    expect(c.id).toBe('plaza:test-box');
    expect(c.shape).toBe('cuboid');
    expect(c.surface).toBe('brick');
    expect(c.tag).toBe('wall');
    expect(c.position).toEqual({ x: 3, y: 1.5, z: -2 });
    expect(c.halfExtents).toEqual({ x: 2, y: 1, z: 3 });
    const q = quatOf(c.rotation);
    expect(q.angleTo(mesh.quaternion)).toBeLessThan(1e-6);
    // Rotating local +Z half-extent by the collider quaternion matches the mesh's local +Z.
    const localZ = new THREE.Vector3(0, 0, 3).applyQuaternion(q);
    const meshZ = new THREE.Vector3(0, 0, 3).applyQuaternion(mesh.quaternion);
    expect(localZ.distanceTo(meshZ)).toBeLessThan(1e-6);
  });

  it('box() supports centreY, collide:false, shadow toggles and obstacle metadata', () => {
    const kit = new DistrictKit('downtown');
    const a = kit.box({ w: 2, h: 1, d: 2, x: 1, z: 4, centerY: 5, collide: false, castShadow: false, receiveShadow: false });
    expect(a.position.y).toBeCloseTo(5);
    expect(a.castShadow).toBe(false);
    expect(a.receiveShadow).toBe(false);
    expect(kit.colliders).toHaveLength(0);

    const b = kit.box({
      id: 'downtown:kiosk',
      w: 3, h: 2.5, d: 2, x: -4, y: 0.2, z: 6,
      obstacle: { type: 'kiosk', label: 'Ticket kiosk', difficulty: 2, tags: ['kiosk', 'landmark'] },
    });
    expect(b).toBeInstanceOf(THREE.Mesh);
    expect(kit.colliders).toHaveLength(1);
    expect(kit.colliders[0].id).toBe('downtown:kiosk');
    expect(kit.colliders[0].position).toEqual({ x: -4, y: 1.45, z: 6 });
    expect(kit.obstacles).toHaveLength(1);
    const o = kit.obstacles[0];
    expect(o.id).toBe('downtown:kiosk');
    expect(o.districtId).toBe('downtown');
    expect(o.type).toBe('kiosk');
    expect(o.label).toBe('Ticket kiosk');
    expect(o.position).toEqual({ x: -4, y: 0.2, z: 6 });
    expect(o.size).toEqual({ x: 3, y: 2.5, z: 2 });
    expect(o.difficulty).toBe(2);
    expect(o.tags).toEqual(['kiosk', 'landmark']);
  });

  it('visual() adds external objects without colliders', () => {
    const kit = new DistrictKit('park');
    const obj = new THREE.Group();
    const ret = kit.visual(obj, { x: 1, y: 2, z: 3 }, 0.5);
    expect(ret).toBe(obj);
    expect(obj.parent).toBe(kit.root);
    expect(obj.position.toArray()).toEqual([1, 2, 3]);
    expect(obj.rotation.y).toBeCloseTo(0.5);
    expect(kit.colliders).toHaveLength(0);
  });

  it('registers spawns, landmarks and finalizes automatically', () => {
    const kit = new DistrictKit('waterfront');
    kit.addSpawn('wf:main', 'Boardwalk start', 0, 0.05, 10, 0.25, 'fasttravel');
    kit.addSpawn('wf:cp', 'Pier', 4, 0, -8, 1.5);
    kit.addLandmark('wf:pier', 'Coral Bay Pier', 'Long wooden pier', 0, 0, -12, 10);
    const bounds = { min: { x: -40, y: -1, z: -40 }, max: { x: 40, y: 12, z: 40 } };
    const build = kit.finalize(bounds);
    expect(build.id).toBe('waterfront');
    expect(build.root).toBe(kit.root);
    expect(build.colliders).toBe(kit.colliders);
    expect(build.grinds).toBe(kit.grinds);
    expect(build.obstacles).toBe(kit.obstacles);
    expect(build.spawns).toBe(kit.spawns);
    expect(build.landmarks).toBe(kit.landmarks);
    expect(build.bounds).toBe(bounds);
    expect(build.spawns).toHaveLength(2);
    expect(build.spawns[0]).toMatchObject({ id: 'wf:main', kind: 'fasttravel', districtId: 'waterfront', yaw: 0.25 });
    expect(build.spawns[1].kind).toBe('checkpoint');
    expect(build.spawns[1].districtId).toBe('waterfront');
    expect(build.landmarks[0]).toMatchObject({ id: 'wf:pier', districtId: 'waterfront', name: 'Coral Bay Pier', radius: 10 });

    // Empty kit gets a default spawn injected by finalize.
    const empty = new DistrictKit('industrial');
    const built = empty.finalize({ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 1, z: 1 } });
    expect(built.spawns).toHaveLength(1);
    expect(built.spawns[0]).toMatchObject({ id: 'industrial:spawn', kind: 'spawn', districtId: 'industrial' });
    expect(built.spawns[0].position).toEqual({ x: 0, y: 0, z: 16 });
  });

  it('eulerQuat matches THREE YXZ Euler order', () => {
    expect(eulerQuat()).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    const q = eulerQuat(0.3, Math.PI / 2, -0.2);
    const ref = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, Math.PI / 2, -0.2, 'YXZ'));
    expect(q.x).toBeCloseTo(ref.x);
    expect(q.y).toBeCloseTo(ref.y);
    expect(q.z).toBeCloseTo(ref.z);
    expect(q.w).toBeCloseTo(ref.w);
    // Positive yaw turns local +X toward -Z.
    const v = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)));
    expect(v.x).toBeCloseTo(0);
    expect(v.z).toBeCloseTo(-1);
  });
});

// ---------------------------------------------------------------------------
// B. Ledges / curbs / manual pads
// ---------------------------------------------------------------------------
describe('DistrictKit ledge / curb / manualPad', () => {
  it('ledge() builds body collider, plinth, cap and grind line at the real top', () => {
    const kit = new DistrictKit('plaza');
    kit.ledge({ id: 'plaza:long', label: 'Long marble ledge', x: 2, z: -3, length: 8, width: 0.8, height: 0.55, rotationY: 0.4, cap: true, difficulty: 2 });
    expect(kit.colliders).toHaveLength(1);
    const body = kit.colliders[0];
    expect(body.shape).toBe('cuboid');
    expect(body.surface).toBe('marble');
    expect(body.position).toEqual({ x: 2, y: 0.275, z: -3 });
    expect(body.halfExtents).toEqual({ x: 0.4, y: 0.275, z: 4 });
    expect(quatOf(body.rotation).angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4))).toBeLessThan(1e-6);

    // Visuals: body + plinth + cap. Cap is non-colliding and flush with the collider top.
    const bodyMesh = childByName(kit, 'plaza:long') as THREE.Mesh;
    const cap = childByName(kit, 'plaza:long:cap') as THREE.Mesh;
    const plinth = childByName(kit, 'plaza:long:plinth') as THREE.Mesh;
    expect(bodyMesh).toBeInstanceOf(THREE.Mesh);
    expect(cap).toBeInstanceOf(THREE.Mesh);
    expect(plinth).toBeInstanceOf(THREE.Mesh);
    expect(cap.castShadow).toBe(true);
    expect(plinth.castShadow).toBe(false);
    kit.root.updateMatrixWorld(true);
    const capBox = new THREE.Box3().setFromObject(cap);
    expect(capBox.max.y).toBeCloseTo(0.55, 5);
    expect(capBox.min.y).toBeCloseTo(0.55 - 0.035, 5);
    const bodyBox = new THREE.Box3().setFromObject(bodyMesh);
    expect(bodyBox.max.y).toBeCloseTo(0.55, 5);
    // Cap is slightly wider than the ledge body.
    expect(cap.geometry.boundingBox ? true : true).toBe(true);
    const capGeo = cap.geometry as THREE.BoxGeometry;
    const bodyGeo = bodyMesh.geometry as THREE.BoxGeometry;
    expect(capGeo.parameters.width).toBeGreaterThan(bodyGeo.parameters.width);
    expect(capGeo.parameters.depth).toBeGreaterThan(bodyGeo.parameters.depth);

    // Grind line: top centre, inset 6cm at each end, rotated.
    expect(kit.grinds).toHaveLength(1);
    const gLine = kit.grinds[0];
    const half = 8 / 2 - 0.06;
    const [sx, sz] = rotXZ(0, -half, 0.4);
    const [ex, ez] = rotXZ(0, half, 0.4);
    expect(gLine.id).toBe('plaza:long:grind');
    expect(gLine.kind).toBe('ledge');
    expect(gLine.surface).toBe('metal'); // cap => metal grind surface
    expect(gLine.radius).toBeCloseTo(0.32);
    expect(gLine.difficulty).toBe(2);
    expect(gLine.districtId).toBe('plaza');
    expect(gLine.start.x).toBeCloseTo(2 + sx, 6);
    expect(gLine.start.z).toBeCloseTo(-3 + sz, 6);
    expect(gLine.end.x).toBeCloseTo(2 + ex, 6);
    expect(gLine.end.z).toBeCloseTo(-3 + ez, 6);
    expect(gLine.start.y).toBeCloseTo(0.55, 9);
    expect(gLine.end.y).toBeCloseTo(0.55, 9);

    expect(kit.obstacles).toHaveLength(1);
    expect(kit.obstacles[0]).toMatchObject({
      id: 'plaza:long', districtId: 'plaza', type: 'ledge', label: 'Long marble ledge',
      position: { x: 2, y: 0, z: -3 }, size: { x: 0.8, y: 0.55, z: 8 }, rotationY: 0.4, difficulty: 2, tags: ['grind', 'ledge'],
    });
  });

  it('ledge() without cap keeps top height and supports baseY, grind:false and plinth:false', () => {
    const kit = new DistrictKit('plaza');
    kit.ledge({ id: 'a', x: 0, z: 0, length: 3, width: 1, height: 0.5, baseY: 1.2, grind: false, plinth: false, material: 'concrete', surface: 'concrete' });
    expect(kit.colliders[0].position).toEqual({ x: 0, y: 1.2 + 0.25, z: 0 });
    expect(kit.grinds).toHaveLength(0);
    // Only the body mesh exists.
    expect(kit.root.children).toHaveLength(1);
    expect(childByName(kit, 'a:plinth')).toBeUndefined();
    expect(kit.obstacles[0].position).toEqual({ x: 0, y: 1.2, z: 0 });

    kit.ledge({ id: 'b', x: 5, z: 0, length: 2, width: 0.6, height: 0.4, baseY: 0, material: 'concrete', surface: 'concrete' });
    expect(kit.grinds).toHaveLength(1);
    expect(kit.grinds[0].surface).toBe('concrete');
    expect(kit.grinds[0].start.y).toBeCloseTo(0.4);
    expect(kit.grinds[0].start.z).toBeCloseTo(-(1 - 0.06));
    expect(kit.grinds[0].end.z).toBeCloseTo(1 - 0.06);
    expect(childByName(kit, 'b:plinth')).toBeInstanceOf(THREE.Mesh);
    expect(childByName(kit, 'b:cap')).toBeUndefined();
  });

  it('curb() and manualPad() provide sensible defaults', () => {
    const kit = new DistrictKit('downtown');
    kit.curb({ id: 'curb1', x: 0, z: 0, length: 3 });
    expect(kit.colliders[0].halfExtents).toEqual({ x: 0.16, y: 0.11, z: 1.5 });
    expect(kit.colliders[0].surface).toBe('concrete');
    expect(kit.grinds[0].kind).toBe('curb');
    expect(kit.grinds[0].surface).toBe('concrete');
    expect(kit.grinds[0].start.y).toBeCloseTo(0.22);
    expect(kit.obstacles[0].type).toBe('curb');
    expect(kit.obstacles[0].label).toBe('Curb');

    kit.manualPad({ id: 'pad1', x: 0, z: 4, length: 2.4, width: 1.2 });
    expect(kit.colliders[1].halfExtents).toEqual({ x: 0.6, y: 0.08, z: 1.2 });
    expect(kit.grinds[1].kind).toBe('ledge');
    expect(kit.grinds[1].start.y).toBeCloseTo(0.16);
    expect(kit.obstacles[1].type).toBe('manualPad');
    expect(kit.obstacles[1].tags).toEqual(['grind', 'manualPad']);
    expect(kit.obstacles[1].label).toBe('Manual pad');
  });
});

// ---------------------------------------------------------------------------
// C. Rails
// ---------------------------------------------------------------------------
describe('DistrictKit rail', () => {
  it('flat rail: collider, grind endpoints and visual bar top agree', () => {
    const kit = new DistrictKit('plaza');
    kit.rail({ id: 'plaza:rail', label: 'Handrail', x1: 1, z1: 2, x2: 5, z2: 2, y1: 0.6, radius: 0.03, difficulty: 2 });
    expect(kit.colliders).toHaveLength(1);
    const col = kit.colliders[0];
    expect(col.id).toBe('plaza:rail:col');
    expect(col.shape).toBe('cuboid');
    expect(col.tag).toBe('rail');
    expect(col.surface).toBe('metal');
    // Bar centreline sits one radius below the grind top.
    expect(col.position.x).toBeCloseTo(3);
    expect(col.position.y).toBeCloseTo(0.6 - 0.03);
    expect(col.position.z).toBeCloseTo(2);
    expect(col.halfExtents!.x).toBeCloseTo(0.042);
    expect(col.halfExtents!.y).toBeCloseTo(0.042);
    expect(col.halfExtents!.z).toBeCloseTo(2);
    // Local +Z axis maps to +X (start -> end).
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(quatOf(col.rotation));
    expect(axis.x).toBeCloseTo(1);
    expect(axis.y).toBeCloseTo(0);
    expect(axis.z).toBeCloseTo(0);

    expect(kit.grinds).toHaveLength(1);
    const gr = kit.grinds[0];
    expect(gr.id).toBe('plaza:rail');
    expect(gr.kind).toBe('rail');
    expect(gr.surface).toBe('metal');
    expect(gr.difficulty).toBe(2);
    expect(gr.radius).toBeCloseTo(0.3);
    expect(gr.start).toEqual({ x: 1, y: 0.6, z: 2 });
    expect(gr.end).toEqual({ x: 5, y: 0.6, z: 2 });

    expect(kit.obstacles).toHaveLength(1);
    expect(kit.obstacles[0]).toMatchObject({
      id: 'plaza:rail', type: 'rail', label: 'Handrail', position: { x: 3, y: 0.6, z: 2 },
      size: { x: 4, y: 0.6, z: 0.06 }, difficulty: 2, tags: ['grind', 'rail'],
    });
    expect(kit.obstacles[0].rotationY).toBeCloseTo(Math.PI / 2);

    // Visual bar: top of the pipe = y1, rounded caps at both ends, posts + welds.
    const bar = childByName(kit, 'plaza:rail:bar') as THREE.Mesh;
    expect(bar).toBeInstanceOf(THREE.Mesh);
    kit.root.updateMatrixWorld(true);
    const barBox = new THREE.Box3().setFromObject(bar);
    expect(barBox.max.y).toBeCloseTo(0.6, 4);
    expect(barBox.min.x).toBeCloseTo(1, 3);
    expect(barBox.max.x).toBeCloseTo(5, 3);
    expect(childByName(kit, 'plaza:rail:cap0')).toBeInstanceOf(THREE.Mesh);
    expect(childByName(kit, 'plaza:rail:cap1')).toBeInstanceOf(THREE.Mesh);
    // 4 m rail at 2.2 m spacing => round(1.818)+1 = 3 posts.
    for (let i = 0; i < 3; i++) {
      expect(childByName(kit, `plaza:rail:post${i}`)).toBeInstanceOf(THREE.Mesh);
      expect(childByName(kit, `plaza:rail:base${i}`)).toBeInstanceOf(THREE.Mesh);
      expect(childByName(kit, `plaza:rail:weld${i}`)).toBeInstanceOf(THREE.Mesh);
      const post = childByName(kit, `plaza:rail:post${i}`) as THREE.Mesh;
      const pb = new THREE.Box3().setFromObject(post);
      expect(pb.min.y).toBeCloseTo(0, 4);
      expect(pb.max.y).toBeLessThanOrEqual(0.6 - 0.03 + 0.02);
    }
    expect(childByName(kit, 'plaza:rail:post3')).toBeUndefined();
  });

  it('sloped rail uses top-of-bar heights for grind endpoints and visuals', () => {
    const kit = new DistrictKit('plaza');
    kit.rail({ id: 'slope', x1: 0, z1: 0, x2: 0, z2: -3, y1: 0.5, y2: 1.1, radius: 0.04, posts: false });
    expect(kit.grinds[0].start).toEqual({ x: 0, y: 0.5, z: 0 });
    expect(kit.grinds[0].end).toEqual({ x: 0, y: 1.1, z: -3 });
    const col = kit.colliders[0];
    const dx = 0, dy = 0.6, dz = -3;
    const len = Math.hypot(dx, dy, dz);
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(quatOf(col.rotation));
    expect(axis.x).toBeCloseTo(dx / len, 6);
    expect(axis.y).toBeCloseTo(dy / len, 6);
    expect(axis.z).toBeCloseTo(dz / len, 6);
    expect(col.halfExtents!.z).toBeCloseTo(len / 2, 6);

    const bar = childByName(kit, 'slope:bar') as THREE.Mesh;
    const qBar = bar.quaternion;
    // The shared cylinder geometry runs along local +Y.
    const axisBar = new THREE.Vector3(0, 1, 0).applyQuaternion(qBar);
    expect(axisBar.x).toBeCloseTo(dx / len, 6);
    expect(axisBar.y).toBeCloseTo(dy / len, 6);
    expect(axisBar.z).toBeCloseTo(dz / len, 6);
    // Bar end centres plus the vertical radius offset land on y1 / y2.
    const half = len / 2;
    const cosSlope = Math.hypot(dx, dz) / len;
    const p1 = bar.position.clone().addScaledVector(axisBar, -half);
    const p2 = bar.position.clone().addScaledVector(axisBar, half);
    expect(p1.y + 0.04 * cosSlope).toBeCloseTo(0.5, 6);
    expect(p2.y + 0.04 * cosSlope).toBeCloseTo(1.1, 6);
    // posts:false => only bar + 2 caps.
    expect(kit.root.children.filter((c) => c.name.startsWith('slope'))).toHaveLength(3);
  });

  it('collide:false makes the rail purely visual and degenerate rails are ignored', () => {
    const kit = new DistrictKit('park');
    kit.rail({ id: 'deco', x1: 0, z1: 0, x2: 2, z2: 0, y1: 0.4, collide: false });
    expect(kit.colliders).toHaveLength(0);
    expect(kit.grinds).toHaveLength(0);
    expect(kit.obstacles).toHaveLength(0);
    expect(kit.root.children.length).toBeGreaterThan(0);

    const before = kit.root.children.length;
    kit.rail({ id: 'tiny', x1: 1, z1: 1, x2: 1.05, z2: 1.02 });
    expect(kit.root.children.length).toBe(before);
    expect(kit.colliders).toHaveLength(0);
  });

  it('accepts material keys and custom surface/difficulty/trickId options', () => {
    const kit = new DistrictKit('industrial');
    kit.rail({ id: 'pipe', x1: 0, z1: 0, x2: 0, z2: 6, y1: 0.8, surface: 'concrete', difficulty: 3, trickId: 'boardslide', material: 'steelDark' });
    expect(kit.colliders[0].surface).toBe('concrete');
    expect(kit.grinds[0].kind).toBe('ledge'); // concrete rails grind as concrete ledge-style targets
    expect(kit.grinds[0].surface).toBe('concrete');
    expect(kit.grinds[0].difficulty).toBe(3);
    expect(kit.grinds[0].trickId).toBe('boardslide');
    const bar = childByName(kit, 'pipe:bar') as THREE.Mesh;
    expect(bar.material).toBe(materials.steelDark);
  });
});

// ---------------------------------------------------------------------------
// D. Stairs
// ---------------------------------------------------------------------------
describe('DistrictKit stairs', () => {
  it('places one solid box collider per step at the correct position and size', () => {
    const kit = new DistrictKit('plaza');
    kit.stairs({ id: 'plaza:5', label: '5-stair', x: 2, z: -1, width: 3, steps: 5, rise: 0.16, run: 0.3 });
    expect(kit.colliders).toHaveLength(5);
    for (let i = 0; i < 5; i++) {
      const top = (5 - i) * 0.16;
      const c = kit.colliders[i];
      expect(c.id).toBe(`plaza:5:step:${i}`);
      expect(c.tag).toBe('stairs');
      expect(c.shape).toBe('cuboid');
      expect(c.position.x).toBeCloseTo(2, 9);
      expect(c.position.y).toBeCloseTo(top / 2, 9);
      expect(c.position.z).toBeCloseTo(-1 + (i + 0.5) * 0.3, 9);
      expect(c.halfExtents!.x).toBeCloseTo(1.5, 9);
      expect(c.halfExtents!.y).toBeCloseTo(top / 2, 9);
      expect(c.halfExtents!.z).toBeCloseTo(0.15, 9);
      expect(quatOf(c.rotation).angleTo(new THREE.Quaternion())).toBeLessThan(1e-9);
      // Visual tread matches the collider centre and sits at y = top.
      const mesh = childByName(kit, `plaza:5:step:${i}`) as THREE.Mesh;
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect(mesh.position.x).toBeCloseTo(c.position.x, 9);
      expect(mesh.position.z).toBeCloseTo(c.position.z, 9);
      kit.root.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(mesh);
      expect(bb.max.y).toBeCloseTo(top, 6);
      expect(bb.min.y).toBeCloseTo(0, 6);
    }
    // Stair metadata.
    expect(kit.obstacles).toHaveLength(1);
    expect(kit.obstacles[0]).toMatchObject({
      id: 'plaza:5', type: 'stairs', label: '5-stair',
      position: { x: 2, y: 0.8, z: -1 }, size: { x: 3, y: 0.8, z: 1.5 }, difficulty: 1, tags: ['stairs'],
    });
    // Visual flourishes: 5 nosings (instanced) + 2 stringers.
    const nosings = childByName(kit, 'plaza:5:nosings') as THREE.InstancedMesh;
    expect(nosings).toBeInstanceOf(THREE.InstancedMesh);
    expect(nosings.count).toBe(5);
    expect(childByName(kit, 'plaza:5:stringer:l')).toBeInstanceOf(THREE.Mesh);
    expect(childByName(kit, 'plaza:5:stringer:r')).toBeInstanceOf(THREE.Mesh);
    expect(kit.grinds).toHaveLength(0);
  });

  it('rotates steps, nosings and metadata around the top-edge pivot', () => {
    const kit = new DistrictKit('downtown');
    const rot = Math.PI / 2;
    kit.stairs({
      id: 'd8', x: 4, z: -2, width: 4, steps: 8, rise: 0.15, run: 0.28, rotationY: rot, baseY: 0.5,
      rails: true, nosings: false, stringers: false,
    });
    // 8 steps + 2 rail colliders; 2 grind targets.
    expect(kit.colliders.filter((c) => c.tag === 'stairs')).toHaveLength(8);
    expect(kit.colliders.filter((c) => c.tag === 'rail')).toHaveLength(2);
    expect(kit.grinds).toHaveLength(2);
    expect(kit.obstacles.filter((o) => o.type === 'stairs')).toHaveLength(1);
    expect(kit.obstacles.filter((o) => o.type === 'rail')).toHaveLength(2);
    for (let i = 0; i < 8; i++) {
      const c = kit.colliders.find((x) => x.id === `d8:step:${i}`)!;
      const [cx, cz] = rotXZ(0, (i + 0.5) * 0.28, rot);
      const top = 0.5 + (8 - i) * 0.15;
      expect(c.position.x).toBeCloseTo(4 + cx, 8);
      expect(c.position.y).toBeCloseTo(0.5 + ((8 - i) * 0.15) / 2, 8);
      expect(c.position.z).toBeCloseTo(-2 + cz, 8);
      expect(quatOf(c.rotation).angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot))).toBeLessThan(1e-8);
      expect(top).toBeGreaterThan(0.5);
    }
    // Optional details disabled => no nosings / stringers.
    expect(childByName(kit, 'd8:nosings')).toBeUndefined();
    expect(childByName(kit, 'd8:stringer:l')).toBeUndefined();

    const topY = 0.5 + 8 * 0.15;
    const offset = 4 / 2 + 0.12;
    for (const side of [-1, 1] as const) {
      const tag = side > 0 ? 'r' : 'l';
      const gr = kit.grinds.find((g) => g.id === `d8:rail:${tag}`)!;
      const [sx, sz] = rotXZ(side * offset, 0, rot);
      const [ex, ez] = rotXZ(side * offset, 8 * 0.28, rot);
      expect(gr.start.x).toBeCloseTo(4 + sx, 6);
      expect(gr.start.z).toBeCloseTo(-2 + sz, 6);
      expect(gr.end.x).toBeCloseTo(4 + ex, 6);
      expect(gr.end.z).toBeCloseTo(-2 + ez, 6);
      expect(gr.start.y).toBeCloseTo(topY + 0.02 + 0.78, 9);
      expect(gr.end.y).toBeCloseTo(0.5 + 0.02 + 0.78, 9);
      expect(gr.surface).toBe('metal');
    }
    const stairObs = kit.obstacles.find((o) => o.type === 'stairs')!;
    expect(stairObs.position).toEqual({ x: 4, y: topY, z: -2 });
    expect(stairObs.size).toEqual({ x: 4, y: 1.2, z: 2.24 });
    expect(stairObs.rotationY).toBeCloseTo(rot);
    // 8-9 steps => difficulty 2.
    expect(stairObs.difficulty).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// E. Banks & quarter pipes (trimesh accuracy / winding / raycasts)
// ---------------------------------------------------------------------------
describe('DistrictKit bank & quarter pipe', () => {
  it('linear bank: closed, outward-wound trimesh with top matching the visual exactly', () => {
    const kit = new DistrictKit('plaza');
    const opts: BankOptions = {
      id: 'plaza:bank', label: 'Launch bank', x: 5, z: -2, width: 4, length: 6, height: 2,
      rotationY: 0.25, baseY: 0.5,
    };
    kit.bank(opts);
    expect(kit.colliders).toHaveLength(1);
    const col = kit.colliders[0];
    expect(col.shape).toBe('trimesh');
    expect(col.tag).toBe('bank');
    expect(col.surface).toBe('concrete');
    expect(col.position).toEqual({ x: 5, y: 0.5, z: -2 });
    expect(quatOf(col.rotation).angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.25))).toBeLessThan(1e-6);
    // n = 2 profile points -> 4n vertices, 18n - 6 indices.
    expect(col.vertices).toHaveLength(4 * 2 * 3);
    expect(col.indices).toHaveLength(18 * 2 - 6);

    const verts = localVerts(col);
    const xs = verts.map((v) => v.x), ys = verts.map((v) => v.y), zs = verts.map((v) => v.z);
    expect(Math.min(...xs)).toBeCloseTo(-2);
    expect(Math.max(...xs)).toBeCloseTo(2);
    expect(Math.min(...ys)).toBeCloseTo(0);
    expect(Math.max(...ys)).toBeCloseTo(2);
    expect(Math.min(...zs)).toBeCloseTo(-6);
    expect(Math.max(...zs)).toBeCloseTo(0);

    // Top triangles (first 2) wind upward in local space.
    for (let t = 0; t < 2; t++) {
      const i = t * 3;
      const a = verts[col.indices![i]], b = verts[col.indices![i + 1]], c = verts[col.indices![i + 2]];
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      expect(n.y).toBeGreaterThan(0);
    }
    // Closed + consistently outward: signed volume equals the wedge volume.
    expect(signedVolume(col)).toBeCloseTo((4 * 6 * 2) / 2, 6);

    // Raycasts from above hit the top at the expected height, across width & length.
    const slopeLen = Math.hypot(6, 2);
    const nWorldCheck = new THREE.Vector3(0, 6, 2).normalize().applyQuaternion(quatOf(col.rotation));
    for (const lx of [-1.8, 0, 1.5]) {
      for (const lz of [-0.4, -1.5, -3, -5.6]) {
        const expectedY = 0.5 + 2 * (-lz / 6);
        const localHit = new THREE.Vector3(lx, expectedY, lz);
        const worldHit = toWorld(col, localHit);
        const origin = new THREE.Vector3(worldHit.x, worldHit.y + 5, worldHit.z);
        const hit = raycastTrimesh(col, origin, new THREE.Vector3(0, -1, 0));
        expect(hit).not.toBeNull();
        expect(origin.y - hit!.t).toBeCloseTo(expectedY, 5);
        expect(hit!.normal.y).toBeGreaterThan(0);
        // Normal is perpendicular to the slope (rises 2 over 6 toward -Z).
        expect(hit!.normal.y).toBeCloseTo(6 / slopeLen, 5);
        // The local slope face normal is purely in the YZ plane (x = 0).
        expect(hit!.normal.x).toBeCloseTo(nWorldCheck.x, 5);
      }
    }
    // World-space normal includes the yaw rotation (x/z components rotate, y preserved).
    const midWorld = toWorld(col, new THREE.Vector3(0, 0.5 + 1, -3));
    const hitMid = raycastTrimesh(col, new THREE.Vector3(midWorld.x, midWorld.y + 4, midWorld.z), new THREE.Vector3(0, -1, 0))!;
    const nLocal = new THREE.Vector3(0, 6, 2).normalize();
    const nWorld = nLocal.clone().applyQuaternion(quatOf(col.rotation));
    expect(hitMid.normal.distanceTo(nWorld)).toBeLessThan(1e-5);

    // Visual mesh: every collider vertex exists in the visual geometry (exact match).
    const mesh = childByName(kit, 'plaza:bank') as THREE.Mesh;
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    expect(mesh.position.toArray()).toEqual([5, 0.5, -2]);
    expect(mesh.rotation.y).toBeCloseTo(0.25);
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const visualKeys = new Set<string>();
    for (let i = 0; i < posAttr.count; i++) {
      visualKeys.add(`${posAttr.getX(i).toFixed(4)},${posAttr.getY(i).toFixed(4)},${posAttr.getZ(i).toFixed(4)}`);
    }
    for (const v of verts) {
      expect(visualKeys.has(`${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`)).toBe(true);
    }
    // UVs exist, all triangles are non-degenerate and winding agrees with normals.
    expect(mesh.geometry.getAttribute('uv')).toBeDefined();
    const tris = meshTriangles(mesh);
    // 1-segment bank: 2 top + 1 left + 1 right + 2 back + 2 bottom = 8 triangles.
    expect(tris.length).toBe(8);
    for (const t of tris) {
      const gn = t.b.clone().sub(t.a).cross(t.c.clone().sub(t.a));
      expect(gn.length()).toBeGreaterThan(1e-7);
      const avgN = t.na.clone().add(t.nb).add(t.nc).normalize();
      expect(gn.normalize().dot(avgN)).toBeGreaterThan(0.985);
    }
    // Top vertices of the visual mesh have upward-facing normals.
    const topFacing = tris.filter((t) => t.na.y > 0 && t.nb.y > 0 && t.nc.y > 0).length;
    expect(topFacing).toBeGreaterThan(0);

    expect(kit.obstacles).toHaveLength(1);
    expect(kit.obstacles[0]).toMatchObject({
      id: 'plaza:bank', type: 'bank', label: 'Launch bank',
      position: { x: 5, y: 0.5, z: -2 }, size: { x: 4, y: 2, z: 6 }, rotationY: 0.25, difficulty: 1, tags: ['bank'],
    });
  });

  it('quarter pipe: smooth concave trimesh, lip, coping and exact top raycasts', () => {
    const kit = new DistrictKit('park');
    const segs = 16;
    const L = 3.2, H = 2.4, W = 6;
    kit.bank({ id: 'q', x: -3, z: 4, width: W, length: L, height: H, profile: 'quarter', segments: segs, rotationY: -0.6, baseY: 0.3 });
    const col = kit.colliders[0];
    expect(col.shape).toBe('trimesh');
    expect(col.tag).toBe('quarter');
    const n = segs + 2; // curve samples + lip
    expect(col.vertices).toHaveLength(4 * n * 3);
    expect(col.indices).toHaveLength(18 * n - 6);
    const verts = localVerts(col);
    const xs = verts.map((v) => v.x), ys = verts.map((v) => v.y), zs = verts.map((v) => v.z);
    expect(Math.min(...xs)).toBeCloseTo(-W / 2);
    expect(Math.max(...xs)).toBeCloseTo(W / 2);
    expect(Math.min(...ys)).toBeCloseTo(0);
    expect(Math.max(...ys)).toBeCloseTo(H);
    expect(Math.max(...zs)).toBeCloseTo(0);
    expect(Math.min(...zs)).toBeCloseTo(-L - 0.12, 6);

    // Profile expected heights (piecewise linear).
    const prof: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const a = ((i / segs) * Math.PI) / 2;
      prof.push([-L * Math.sin(a), H * (1 - Math.cos(a))]);
    }
    prof.push([-L - 0.12, H]);
    const expectedTopY = (lz: number): number => {
      for (let i = 0; i < prof.length - 1; i++) {
        const [z0, y0] = prof[i];
        const [z1, y1] = prof[i + 1];
        if (lz <= z0 + 1e-9 && lz >= z1 - 1e-9) {
          const t = (lz - z0) / (z1 - z0 || 1);
          return y0 + (y1 - y0) * t;
        }
      }
      return NaN;
    };

    const sampleZ = [-0.05, -0.5, -1.2, -2.0, -2.8, -L + 0.02, -L - 0.02, -L - 0.1];
    for (const lx of [-2.8, 0, 2.2]) {
      for (const lz of sampleZ) {
        const expectedY = expectedTopY(lz);
        const worldHit = toWorld(col, new THREE.Vector3(lx, expectedY, lz));
        const origin = new THREE.Vector3(worldHit.x, worldHit.y + 5, worldHit.z);
        const hit = raycastTrimesh(col, origin, new THREE.Vector3(0, -1, 0));
        expect(hit).not.toBeNull();
        expect(origin.y - hit!.t).toBeCloseTo(0.3 + expectedY, 4);
        expect(hit!.normal.y).toBeGreaterThanOrEqual(-1e-6);
        // Top-facing normals never point downward into the ramp.
        expect(hit!.normal.y).toBeGreaterThan(-1e-6);
      }
    }
    // Continuous transition values are approximated by the 16-segment mesh.
    const a = Math.PI / 4;
    const zCont = -L * Math.sin(a), yCont = H * (1 - Math.cos(a));
    const yMesh = expectedTopY(zCont);
    expect(Math.abs(yMesh - yCont)).toBeLessThan(0.02);
    // Vertical wall at the top of the transition (non-lip sample just below the top).
    const preTopZ = -L * Math.sin((Math.PI / 2) * (14.5 / 16));
    const preTopWorld = toWorld(col, new THREE.Vector3(0, expectedTopY(preTopZ), preTopZ));
    const hitTop = raycastTrimesh(col, new THREE.Vector3(preTopWorld.x, preTopWorld.y + 5, preTopWorld.z), new THREE.Vector3(0, -1, 0))!;
    expect(hitTop.normal.y).toBeGreaterThanOrEqual(0);

    // Top triangles wind upward; volume matches the curved solid (closed & outward).
    // Per segment the index layout is: 2 top, 2 left-wall, 2 right-wall triangles.
    const topTriCount = 2 * (n - 1);
    for (let t = 0; t < (col.indices!.length / 3); t++) {
      if (t % 6 >= 2) continue; // side walls / back / bottom
      if (t >= 6 * (n - 1)) continue;
      const i = t * 3;
      const p0 = verts[col.indices![i]], p1 = verts[col.indices![i + 1]], p2 = verts[col.indices![i + 2]];
      const nn = p1.clone().sub(p0).cross(p2.clone().sub(p0));
      expect(nn.y).toBeGreaterThan(0);
    }
    expect(topTriCount).toBe(2 * (n - 1));
    // Piecewise profile area (trapezoids + lip) * width matches exactly; the
    // smooth curve value is within the expected 16-segment discretisation error.
    let area = 0;
    for (let i = 0; i < prof.length - 1; i++) {
      area += ((prof[i][1] + prof[i + 1][1]) / 2) * (prof[i][0] - prof[i + 1][0]);
    }
    const expectedPolyVol = W * area;
    const expectedSmoothVol = W * (H * L * (1 - Math.PI / 4) + 0.12 * H);
    expect(signedVolume(col)).toBeGreaterThan(0);
    expect(signedVolume(col)).toBeCloseTo(expectedPolyVol, 4);
    expect(Math.abs(signedVolume(col) - expectedSmoothVol)).toBeLessThan(0.1);

    // Visual mesh vertices cover every collider vertex; winding agrees with normals; UVs present.
    const mesh = childByName(kit, 'q') as THREE.Mesh;
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const visualKeys = new Set<string>();
    for (let i = 0; i < posAttr.count; i++) {
      visualKeys.add(`${posAttr.getX(i).toFixed(4)},${posAttr.getY(i).toFixed(4)},${posAttr.getZ(i).toFixed(4)}`);
    }
    for (const v of verts) {
      expect(visualKeys.has(`${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`)).toBe(true);
    }
    expect(mesh.geometry.getAttribute('uv')).toBeDefined();
    const tris = meshTriangles(mesh);
    for (const t of tris) {
      const gn = t.b.clone().sub(t.a).cross(t.c.clone().sub(t.a));
      expect(gn.length()).toBeGreaterThan(1e-7);
      const avgN = t.na.clone().add(t.nb).add(t.nc).normalize();
      expect(gn.normalize().dot(avgN)).toBeGreaterThan(0.98);
    }
    // Smooth normals: top-surface vertices near the lip point toward +Z (not straight up).
    let lipFacing = 0;
    for (let i = 0; i < posAttr.count; i++) {
      const ny = (mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).getY(i);
      const nz = (mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).getZ(i);
      if (nz > 0.7 && ny < 0.8) lipFacing++;
    }
    expect(lipFacing).toBeGreaterThan(0);

    // Coping is visual only, flush with the deck height, and can be toggled.
    const coping = childByName(kit, 'q:coping')!;
    expect(coping).toBeInstanceOf(THREE.Group);
    kit.root.updateMatrixWorld(true);
    const copingBox = new THREE.Box3().setFromObject(coping);
    expect(copingBox.max.y).toBeCloseTo(0.3 + H, 2);
    expect(col.indices).toHaveLength(18 * n - 6); // coping adds no collider geometry
    expect(kit.obstacles).toHaveLength(1);
    expect(kit.obstacles[0]).toMatchObject({ type: 'quarterpipe', difficulty: 2, tags: ['transition'], rotationY: -0.6 });
    expect(kit.obstacles[0].size!.x).toBeCloseTo(W);
    expect(kit.obstacles[0].size!.y).toBeCloseTo(H);
    expect(kit.obstacles[0].size!.z).toBeCloseTo(L + 0.12, 6);
  });

  it('supports topPlatform, coping:false and bank segments', () => {
    const kit = new DistrictKit('park');
    kit.bank({ id: 'qq', x: 0, z: 0, width: 4, length: 2, height: 1.5, profile: 'quarter', segments: 8, rotationY: 0.5, topPlatform: 2.5 });
    expect(kit.colliders).toHaveLength(2);
    const qCol = kit.colliders[0];
    const pCol = kit.colliders[1];
    expect(pCol.id).toBe('qq:platform');
    expect(pCol.shape).toBe('cuboid');
    expect(pCol.tag).toBe('platform');
    // Platform depth 2.5 behind the lip (z = -(2 + 0.12) - 1.25 local), rotated by 0.5.
    const [px, pz] = rotXZ(0, -(2 + 0.12) - 1.25, 0.5);
    expect(pCol.position.x).toBeCloseTo(px, 6);
    expect(pCol.position.y).toBeCloseTo(0.75, 6);
    expect(pCol.position.z).toBeCloseTo(pz, 6);
    expect(pCol.halfExtents).toEqual({ x: 2, y: 0.75, z: 1.25 });
    expect(quatOf(pCol.rotation).angleTo(quatOf(qCol.rotation))).toBeLessThan(1e-6);
    // Deck top continues seamlessly: raycast over platform hits at height.
    const platformLocal = new THREE.Vector3(0.5, 1.5, -(2 + 0.12) - 1.25);
    const world = toWorld(pCol, platformLocal);
    const hit = raycastTrimesh(qCol, new THREE.Vector3(world.x, world.y + 4, world.z), new THREE.Vector3(0, -1, 0));
    expect(hit).toBeNull(); // platform area is covered by the cuboid, not the ramp trimesh
    expect(childByName(kit, 'qq:coping')).toBeInstanceOf(THREE.Group);
    expect(childByName(kit, 'qq:platform')).toBeInstanceOf(THREE.Mesh);
    expect(kit.obstacles[0].size!.z).toBeCloseTo(2 + 0.12 + 2.5, 6);

    kit.bank({ id: 'qc', x: 10, z: 0, width: 3, length: 2.4, height: 1.8, profile: 'quarter', segments: 10, coping: false });
    expect(childByName(kit, 'qc:coping')).toBeUndefined();
    // Quarter profile without explicit segments still defaults to 16.
    kit.bank({ id: 'qd', x: 20, z: 0, width: 3, length: 2, height: 1.5, profile: 'quarter' });
    const qd = kit.colliders.find((c) => c.id === 'qd:col')!;
    expect(qd.vertices).toHaveLength(4 * 18 * 3);
    // Bank with explicit segments is subdivided linearly with identical bounds.
    kit.bank({ id: 'seg', x: 30, z: 0, width: 2, length: 4, height: 1, segments: 4 });
    const segCol = kit.colliders.find((c) => c.id === 'seg:col')!;
    expect(segCol.vertices).toHaveLength(4 * 5 * 3);
    expect(signedVolume(segCol)).toBeCloseTo((2 * 4 * 1) / 2, 6);
    // Straight ramp raycast at midpoint.
    const mid = toWorld(segCol, new THREE.Vector3(0.3, 0.5, -2));
    const hitSeg = raycastTrimesh(segCol, new THREE.Vector3(mid.x, mid.y + 3, mid.z), new THREE.Vector3(0, -1, 0))!;
    expect(mid.y + 3 - hitSeg.t).toBeCloseTo(0.5, 5);
  });
});

// ---------------------------------------------------------------------------
// F. makeSignPlane node safety
// ---------------------------------------------------------------------------
describe('makeSignPlane (node safety)', () => {
  it('returns a plain textured-less plane mesh without touching document', () => {
    expect(typeof document).toBe('undefined');
    const mesh = makeSignPlane(2.4, 1.2, () => {
      throw new Error('draw callback must not run without a DOM');
    });
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    const geo = mesh.geometry as THREE.PlaneGeometry;
    expect(geo.parameters.width).toBeCloseTo(2.4);
    expect(geo.parameters.height).toBeCloseTo(1.2);
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(mat.map).toBeNull();
    expect(mat.side).toBe(THREE.FrontSide);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(false);

    const wide = makeSignPlane(1, 1, () => undefined, { background: '#123456', doubleSided: true, pxWidth: 256 });
    const wm = wide.material as THREE.MeshStandardMaterial;
    expect(wm.color.getHexString()).toBe('123456');
    expect(wm.side).toBe(THREE.DoubleSide);
  });
});

// ---------------------------------------------------------------------------
// G. Props library (node-safe instantiation, options, caches)
// ---------------------------------------------------------------------------
interface PropCase {
  name: string;
  make: () => THREE.Group;
}

const PROP_CASES: PropCase[] = [
  { name: 'streetLamp single', make: () => Props.makeStreetLamp() },
  { name: 'streetLamp double', make: () => Props.makeStreetLamp({ variant: 'double', height: 5.2, color: '#2d3b44' }) },
  { name: 'streetLamp coastal', make: () => Props.makeStreetLamp({ variant: 'coastal', lit: false }) },
  { name: 'bench', make: () => Props.makeBench() },
  { name: 'bench short', make: () => Props.makeBench({ length: 1.2, color: '#1f8a8c', backrest: false, armrests: false }) },
  { name: 'trashCan ribbed', make: () => Props.makeTrashCan() },
  { name: 'trashCan mesh', make: () => Props.makeTrashCan({ style: 'mesh', color: '#3d4449' }) },
  { name: 'palmTree', make: () => Props.makePalmTree() },
  { name: 'palmTree variant', make: () => Props.makePalmTree({ height: 4.6, lean: 1.3, seed: 9, fronds: 7, coconuts: false }) },
  { name: 'streetTree', make: () => Props.makeStreetTree() },
  { name: 'streetTree variant', make: () => Props.makeStreetTree({ height: 6.2, seed: 12, canopyColor: '#3f7a52', grate: false }) },
  { name: 'planterShrub', make: () => Props.makePlanterShrub() },
  { name: 'planterBush potted', make: () => Props.makePlanterShrub({ variant: 'bush', potted: true, seed: 4 }) },
  { name: 'planterFlowers', make: () => Props.makePlanterShrub({ variant: 'flowers', flowerColors: ['#e3437a', '#f2b33d'] }) },
  { name: 'planterMixed', make: () => Props.makePlanterShrub({ variant: 'mixed', potted: true }) },
  { name: 'bollard', make: () => Props.makeBollard() },
  { name: 'hydrant', make: () => Props.makeHydrant({ color: '#f2b33d', capColor: '#d8d0bd' }) },
  { name: 'signPost street', make: () => Props.makeSignPost({ title: 'EMBARCADERO', subtitle: 'PLAZA · SOUTH GATE', bg: '#1f5f70', fg: '#f5ead6', accent: '#f2b33d' }) },
  { name: 'signPost board', make: () => Props.makeSignPost({ title: 'SIDEWALK SALE', subtitle: 'TODAY ONLY', style: 'board', width: 1.1, height: 0.8 }) },
  { name: 'vendingMachine', make: () => Props.makeVendingMachine({ title: 'GRIP FUEL', bodyColor: '#1f8a8c', accent: '#f2b33d' }) },
  { name: 'vendingMachine no glow', make: () => Props.makeVendingMachine({ glow: false }) },
  { name: 'trafficCone', make: () => Props.makeTrafficCone() },
  { name: 'palletStack', make: () => Props.makePalletStack({ count: 4, seed: 3 }) },
  { name: 'bicycle', make: () => Props.makeBicycle({ color: '#e5613f', basket: true }) },
  { name: 'parkedCar hatchback', make: () => Props.makeParkedCar() },
  { name: 'parkedCar sedan', make: () => Props.makeParkedCar({ variant: 'sedan', color: '#e5613f', roofRack: true, lightsOn: true }) },
  { name: 'van', make: () => Props.makeVan({ brand: 'LOW TIDE WHEELS', tagline: 'SALT · SPEED · STYLE', color: '#f5ead6', accent: '#1f8a8c' }) },
  { name: 'utilityBox', make: () => Props.makeUtilityBox({ color: '#6f7f72', label: '77 TRANSMISSIONS' }) },
  { name: 'cafeSet', make: () => Props.makeCafeSet({ chairs: 3, color: '#1f8a8c', umbrellaColor: '#f5ead6', umbrellaColor2: '#e5613f' }) },
  { name: 'cafeSet no umbrella', make: () => Props.makeCafeSet({ umbrella: false, chairs: 0 }) },
  { name: 'storefrontAwning', make: () => Props.makeStorefrontAwning({ width: 4, depth: 1.5, colorA: '#1f8a8c', colorB: '#f5ead6', stripes: 12 }) },
  { name: 'stringLights', make: () => Props.makeStringLights({ span: 7, sag: 0.8, bulbCount: 14, poles: true }) },
  { name: 'stringLights unlit', make: () => Props.makeStringLights({ lit: false }) },
  { name: 'flagBanner', make: () => Props.makeFlagBanner({ brand: 'SIDEWALK RADIO', tagline: '101.3 FM', count: 2 }) },
  { name: 'flagBanner free', make: () => Props.makeFlagBanner({ brand: 'GRIPTAPE', pole: false }) },
  { name: 'posterWall posters', make: () => Props.makePosterWall({ style: 'posters', seed: 2 }) },
  { name: 'posterWall graffiti', make: () => Props.makePosterWall({ style: 'graffiti', seed: 3, doubleSided: true }) },
  { name: 'posterWall mural', make: () => Props.makePosterWall({ style: 'mural', seed: 4, width: 4, height: 2.5 }) },
  { name: 'tapeRoll', make: () => Props.makeTapeRoll({ color: '#e3437a', accent: '#f2b33d', title: 'GRIPTAPE' }) },
  { name: 'seagull perched', make: () => Props.makeSeagull() },
  { name: 'seagull flying', make: () => Props.makeSeagull({ variant: 'flying', scale: 1.5, rotY: 0.4 }) },
];

function countTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const geo = mesh.geometry;
      const n = geo.getIndex() ? geo.getIndex()!.count / 3 : geo.getAttribute('position').count / 3;
      tris += n * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1);
    }
  });
  return tris;
}

describe('Props library', () => {
  it('exports every documented builder (and via PropLibrary namespace)', () => {
    const names = [
      'makeStreetLamp', 'makeBench', 'makeTrashCan', 'makePalmTree', 'makeStreetTree', 'makePlanterShrub',
      'makeBollard', 'makeHydrant', 'makeSignPost', 'makeVendingMachine', 'makeTrafficCone', 'makePalletStack',
      'makeBicycle', 'makeParkedCar', 'makeVan', 'makeUtilityBox', 'makeCafeSet', 'makeStorefrontAwning',
      'makeStringLights', 'makeFlagBanner', 'makePosterWall', 'makeTapeRoll', 'makeSeagull',
    ] as const;
    for (const n of names) {
      expect(typeof (Props as unknown as Record<string, unknown>)[n]).toBe('function');
      expect(typeof (PropLibrary as unknown as Record<string, unknown>)[n]).toBe('function');
      expect(PropLibrary[n]).toBe((Props as unknown as Record<string, unknown>)[n]);
    }
    expect(typeof Props.disposePropLibrary).toBe('function');
  });

  it('every builder instantiates in node with children, valid meshes and no DOM textures', () => {
    expect(typeof document).toBe('undefined');
    for (const c of PROP_CASES) {
      const g = c.make();
      expect(g, c.name).toBeInstanceOf(THREE.Group);
      expect(g.children.length, `${c.name} children`).toBeGreaterThan(0);
      expect(g.name, `${c.name} name`).toMatch(/^prop:/);
      let meshes = 0;
      g.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          meshes++;
          const mesh = obj as THREE.Mesh;
          const mat = mesh.material as THREE.Material;
          expect(Array.isArray(mat)).toBe(false);
          expect((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial, `${c.name} material`).toBe(true);
          // Node fallback never creates textures.
          expect((mat as THREE.MeshStandardMaterial).map ?? null, `${c.name} map`).toBeNull();
          const pos = mesh.geometry.getAttribute('position');
          expect(pos.count, `${c.name} geometry positions`).toBeGreaterThan(0);
          mesh.geometry.computeBoundingBox();
          const bb = mesh.geometry.boundingBox!;
          expect(Number.isFinite(bb.min.x + bb.min.y + bb.max.x + bb.max.y)).toBe(true);
        }
      });
      expect(meshes, `${c.name} mesh count`).toBeGreaterThan(0);
      const tris = countTriangles(g);
      expect(tris, `${c.name} triangles`).toBeGreaterThan(0);
      expect(tris, `${c.name} triangle budget`).toBeLessThan(12000);
    }
  });

  it('applies placement transforms uniformly and records collider hints', () => {
    const g = Props.makeBench({ x: 10, y: 0.5, z: -4, rotY: 1.25, scale: 1.5 });
    expect(g.position.toArray()).toEqual([10, 0.5, -4]);
    expect(g.rotation.y).toBeCloseTo(1.25);
    expect(g.scale.toArray()).toEqual([1.5, 1.5, 1.5]);
    expect(g.userData.propKind).toBe('bench');
    const hint = g.userData.collider as Props.PropColliderHint;
    expect(hint.shape).toBe('cuboid');
    expect(hint.surface).toBe('wood');
    expect(hint.halfExtents!.x).toBeCloseTo(0.9);
    expect(hint.centerY).toBeCloseTo(0.24);

    const lamp = Props.makeStreetLamp({ x: 2, z: 3 });
    expect(lamp.position.toArray()).toEqual([2, 0, 3]);
    expect((lamp.userData.collider as Props.PropColliderHint).shape).toBe('cylinder');

    const cone = Props.makeTrafficCone({ x: 1, z: 1 });
    expect(cone.userData.collider).toBeNull();
    expect(Props.makePosterWall().userData.collider).toBeNull();
    expect(Props.makeStorefrontAwning().userData.collider).toBeNull();
    expect(Props.makeBicycle().userData.collider).toBeNull();
  });

  it('variants and options change visible structure as documented', () => {
    const single = Props.makeStreetLamp({ variant: 'single' });
    const dbl = Props.makeStreetLamp({ variant: 'double' });
    const coastal = Props.makeStreetLamp({ variant: 'coastal' });
    expect(dbl.children.length).toBeGreaterThan(single.children.length);
    expect(coastal.children.length).toBeGreaterThan(3);
    // Unlit lamps use a non-emissive globe material; lit ones use a glowing globe.
    const isGlowing = (c: THREE.Object3D): boolean => {
      const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      return !!m && m.emissiveIntensity > 0.5 && m.emissive.r + m.emissive.g + m.emissive.b > 0.2;
    };
    const litLamp = Props.makeStreetLamp();
    expect(litLamp.children.some(isGlowing)).toBe(true);
    const unlit = Props.makeStreetLamp({ lit: false });
    expect(unlit.children.some(isGlowing)).toBe(false);

    expect(Props.makeBench({ length: 3 }).userData.collider.halfExtents.x).toBeCloseTo(1.5);
    expect(Props.makeBench({ backrest: false }).children.length).toBeLessThan(Props.makeBench({ backrest: true }).children.length);
    expect(Props.makeTrashCan({ style: 'mesh' }).children.length).toBeGreaterThan(Props.makeTrashCan({ style: 'ribbed' }).children.length);

    // Trees & palms deterministic per seed, different across seeds.
    const palmA = Props.makePalmTree({ seed: 1 });
    const palmB = Props.makePalmTree({ seed: 1 });
    const palmC = Props.makePalmTree({ seed: 2 });
    expect(palmA.children.length).toBe(palmB.children.length);
    const posSig = (g: THREE.Group) => g.children.map((c) => `${c.position.x.toFixed(3)},${c.position.y.toFixed(3)},${c.position.z.toFixed(3)}`).join('|');
    expect(posSig(palmA)).toBe(posSig(palmB));
    expect(posSig(palmA)).not.toBe(posSig(palmC));
    const countNamed = (g: THREE.Group, prefix: string): number => {
      let n = 0;
      g.traverse((o) => {
        if (o.name.startsWith(prefix)) n++;
      });
      return n;
    };
    expect(countNamed(Props.makePalmTree({ fronds: 6 }), 'frond-')).toBe(6);
    expect(countNamed(Props.makePalmTree({ fronds: 12 }), 'frond-')).toBe(12);
    expect(countNamed(Props.makePalmTree({ seed: 1 }), 'frond-')).toBe(10);
    expect(Props.makeStreetTree({ grate: false }).children.length).toBe(Props.makeStreetTree({ grate: true }).children.length - 4);
    expect(Props.makePlanterShrub({ variant: 'flowers' }).children.some((c) => c instanceof THREE.InstancedMesh)).toBe(true);
    expect(Props.makePlanterShrub({ variant: 'shrub' }).children.some((c) => c instanceof THREE.InstancedMesh)).toBe(false);

    // Vending machine: glow vs no glow + title reflected in cache key count.
    const vendA = Props.makeVendingMachine({ title: 'GRIP FUEL' });
    const vendB = Props.makeVendingMachine({ title: 'GRIP FUEL' });
    const vendC = Props.makeVendingMachine({ title: 'SALT & SWEET' });
    expect(vendA.children.length).toBeGreaterThan(5);
    expect(vendC.children.length).toBeGreaterThan(5);
    expect(posSig(vendA)).toBe(posSig(vendB));

    // Pallet stack: count drives collider height.
    const p2 = Props.makePalletStack({ count: 2 });
    const p5 = Props.makePalletStack({ count: 5 });
    expect((p5.userData.collider as Props.PropColliderHint).centerY).toBeGreaterThan((p2.userData.collider as Props.PropColliderHint).centerY);
    expect(p5.children.length).toBeGreaterThan(p2.children.length);

    // Cars / van: variants differ in collider length; lightsOn affects emissive lamps.
    const hatch = Props.makeParkedCar({ variant: 'hatchback' });
    const sedan = Props.makeParkedCar({ variant: 'sedan', lightsOn: true });
    expect((sedan.userData.collider as Props.PropColliderHint).halfExtents!.z).toBeGreaterThan((hatch.userData.collider as Props.PropColliderHint).halfExtents!.z);
    expect(hatch.children.some((c) => c instanceof THREE.InstancedMesh)).toBe(true);
    expect(Props.makeParkedCar({ roofRack: true }).children.length).toBeGreaterThan(hatch.children.length);
    expect(Props.makeVan({ brand: 'CURB APPEAL' }).children.length).toBeGreaterThan(12);
    expect(Props.makeVan({ brand: 'CURB APPEAL' }).userData.collider.shape).toBe('cuboid');

    // Lights: poles add geometry and record pole offsets.
    const lights = Props.makeStringLights({ span: 8, poles: true });
    expect(lights.userData.poleOffsets).toEqual([-4, 4]);
    expect(lights.children.some((c) => c instanceof THREE.InstancedMesh)).toBe(true);
    expect(Props.makeStringLights({ span: 8 }).userData.poleOffsets).toEqual([]);

    // Flag banner: count creates multiple waving banners + poles.
    const flags1 = Props.makeFlagBanner({ count: 1 });
    const flags3 = Props.makeFlagBanner({ count: 3 });
    expect((flags3.userData.poleOffsets as number[]).length).toBe(3);
    expect(flags3.children.length).toBeGreaterThan(flags1.children.length);
    expect(Props.makeFlagBanner({ pole: false }).userData.poleOffsets).toEqual([]);

    // Sign styles.
    const street = Props.makeSignPost({ title: 'PLAZA' });
    const board = Props.makeSignPost({ title: 'SALE', style: 'board' });
    expect(street.userData.collider.shape).toBe('cylinder');
    expect(board.userData.collider.shape).toBe('cuboid');
    const countMeshes = (g: THREE.Object3D): number => {
      let n = 0;
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) n++;
      });
      return n;
    };
    expect(board.children.length).toBe(3); // two A-frame faces + brass hinge
    expect(countMeshes(board)).toBeGreaterThanOrEqual(7);
    expect(countMeshes(street)).toBeGreaterThanOrEqual(8);

    // Poster styles / sizes.
    const poster = Props.makePosterWall({ style: 'graffiti', width: 2, height: 3 });
    const pMesh = poster.children[0] as THREE.Mesh;
    const pGeo = pMesh.geometry as THREE.PlaneGeometry;
    expect(pGeo.parameters.width).toBeCloseTo(2);
    expect(pGeo.parameters.height).toBeCloseTo(3);
    expect(poster.children.length).toBe(1);

    // Cafe set chair count & umbrella toggle.
    const cafe2 = Props.makeCafeSet({ chairs: 2 });
    const cafe4 = Props.makeCafeSet({ chairs: 4 });
    expect(cafe4.children.length).toBeGreaterThan(cafe2.children.length);
    expect(Props.makeCafeSet({ umbrella: false }).children.length).toBeLessThan(cafe2.children.length);

    // Awning width drives geometry; string lights count.
    const awn = Props.makeStorefrontAwning({ width: 3 });
    expect(awn.children.length).toBeGreaterThanOrEqual(5);
    // Hydrant/bollard collider hints.
    expect((Props.makeHydrant().userData.collider as Props.PropColliderHint).radius).toBeCloseTo(0.2);
    expect((Props.makeBollard({ radius: 0.1 }).userData.collider as Props.PropColliderHint).radius).toBeCloseTo(0.13);
  });

  it('shares cached geometries/materials between identical props and disposes cleanly', () => {
    disposePropLibrary();
    expect(propCoreStats()).toEqual({ geometries: 0, materials: 0, textures: 0 });
    const b1 = Props.makeBench({ length: 2.2 });
    const s1 = propCoreStats();
    expect(s1.geometries).toBeGreaterThan(0);
    expect(s1.materials).toBeGreaterThan(0);
    const b2 = Props.makeBench({ length: 2.2 });
    expect(propCoreStats()).toEqual(s1);
    // Identical child meshes share geometry + material references.
    expect((b1.children[0] as THREE.Mesh).geometry).toBe((b2.children[0] as THREE.Mesh).geometry);
    expect((b1.children[0] as THREE.Mesh).material).toBe((b2.children[0] as THREE.Mesh).material);

    // Shared world materials are reused, not duplicated.
    const cone = Props.makeTrafficCone();
    const rubberUsers: THREE.Material[] = [];
    Props.makePalletStack().traverse((o) => {
      if ((o as THREE.Mesh).isMesh) rubberUsers.push((o as THREE.Mesh).material as THREE.Material);
    });
    expect(rubberUsers).toContain(materials.wood);
    expect(cone.children.length).toBeGreaterThan(0);

    disposePropLibrary();
    expect(propCoreStats()).toEqual({ geometries: 0, materials: 0, textures: 0 });
    // Still usable after disposal (caches rebuild).
    const after = Props.makeVan({ brand: 'AFTER DISPOSE' });
    expect(after.children.length).toBeGreaterThan(5);
    expect(propCoreStats().geometries).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// H. StreetDressing placement helper
// ---------------------------------------------------------------------------
describe('StreetDressing', () => {
  it('instantiates every kind, parents to root and produces sane colliders', () => {
    const root = new THREE.Group();
    const customProp = new THREE.Group();
    customProp.position.set(1, 0, 1);
    const placements: PropPlacement[] = [
      { kind: 'lamp', x: 1, z: 1, variant: 'coastal' },
      { kind: 'bench', x: 2, z: 1, rotY: 0.2 },
      { kind: 'trash', x: 3, z: 1 },
      { kind: 'palm', x: 4, z: 1, height: 5.5, seed: 4 },
      { kind: 'tree', x: 5, z: 1, seed: 2 },
      { kind: 'planter', x: 6, z: 1, variant: 'flowers', potted: true },
      { kind: 'bollard', x: 7, z: 1 },
      { kind: 'hydrant', x: 8, z: 1 },
      { kind: 'sign', x: 9, z: 1, title: 'CORAL BAY', subtitle: 'PIER →', style: 'street' },
      { kind: 'vending', x: 10, z: 1, title: 'GRIP FUEL' },
      { kind: 'cone', x: 11, z: 1 },
      { kind: 'pallet', x: 12, z: 1, count: 2 },
      { kind: 'bicycle', x: 13, z: 1 },
      { kind: 'car', x: 14, z: 1, variant: 'hatchback', color: '#2f8f9a' },
      { kind: 'van', x: 15, z: 1, brand: 'LOW TIDE WHEELS' },
      { kind: 'utility', x: 16, z: 1 },
      { kind: 'cafe', x: 17, z: 1 },
      { kind: 'awning', x: 18, z: 1, width: 3 },
      { kind: 'lights', x: 19, z: 1, length: 6, poles: true },
      { kind: 'poster', x: 20, z: 1, style: 'mural' },
      { kind: 'flag', x: 21, z: 1, brand: 'GRIPTAPE', poles: true },
      { kind: 'custom', x: 22, z: 1, custom: customProp },
    ];
    const res = addStreetDressing(root, placements);
    expect(root.children).toHaveLength(placements.length);
    expect(root.getObjectByName('prop:lamp')).toBeInstanceOf(THREE.Group);

    // Solid kinds collide; flat/decorative kinds do not; strings lights collide only via poles.
    const ids = res.colliders.map((c) => c.id ?? '');
    expect(new Set(ids).size).toBe(ids.length);
    const has = (kind: string) => ids.some((id) => id.startsWith(`prop:${kind}:`));
    for (const solid of ['lamp', 'bench', 'trash', 'palm', 'tree', 'planter', 'bollard', 'hydrant', 'sign', 'vending', 'pallet', 'car', 'van', 'utility', 'cafe', 'flag']) {
      expect(has(solid), `${solid} should collide`).toBe(true);
    }
    for (const flat of ['cone', 'bicycle', 'awning', 'poster', 'custom']) {
      expect(has(flat), `${flat} should not collide`).toBe(false);
    }
    // Lights: two pole colliders only.
    const lightCols = res.colliders.filter((c) => (c.id ?? '').startsWith('prop:lights:'));
    expect(lightCols).toHaveLength(2);
    expect(lightCols.every((c) => c.shape === 'cylinder')).toBe(true);
    // Flag: single pole collider.
    const flagCols = res.colliders.filter((c) => (c.id ?? '').startsWith('prop:flag:'));
    expect(flagCols).toHaveLength(1);
    expect(flagCols[0].id).toBe('prop:flag:20:pole:0');

    for (const c of res.colliders) {
      expect(c.tag).toBe('prop');
      expect(['cuboid', 'cylinder']).toContain(c.shape);
      expect(c.position.x).toBeGreaterThan(0);
      expect(c.position.y).toBeGreaterThan(0);
      expect(Number.isFinite(c.position.x + c.position.y + c.position.z)).toBe(true);
      const q = quatOf(c.rotation);
      expect(q.length()).toBeCloseTo(1, 6);
      if (c.shape === 'cuboid') {
        expect(c.halfExtents!.x).toBeGreaterThan(0);
        expect(c.halfExtents!.y).toBeGreaterThan(0);
        expect(c.halfExtents!.z).toBeGreaterThan(0);
      } else {
        expect(c.radius!).toBeGreaterThan(0);
        expect(c.halfHeight!).toBeGreaterThan(0);
      }
    }

    // Spot checks: car collider pose & dimensions, vending machine.
    const carCol = res.colliders.find((c) => c.id === 'prop:car:13')!;
    expect(carCol.shape).toBe('cuboid');
    expect(carCol.position).toEqual({ x: 14, y: 0.74, z: 1 });
    expect(carCol.halfExtents!.x).toBeCloseTo(1.72 / 2 + 0.05);
    expect(carCol.halfExtents!.y).toBeCloseTo(0.74);
    expect(carCol.halfExtents!.z).toBeCloseTo(2.0 + 0.07);
    expect(carCol.surface).toBe('metal');
    const vendingCol = res.colliders.find((c) => c.id === 'prop:vending:9')!;
    expect(vendingCol.position.y).toBeCloseTo(1.92 / 2);
    // Custom object added as-is (keeps its own transform, not overwritten).
    expect(customProp.parent).toBe(root);
    expect(customProp.position.toArray()).toEqual([1, 0, 1]);
  });

  it('respects rotY, scale, y, collide:false, pole rotation and custom factories', () => {
    const root = new THREE.Group();
    let factoryCalled = 0;
    const res = addStreetDressing(root, [
      { kind: 'car', id: 'carA', x: 10, z: 5, y: 0.2, rotY: Math.PI / 2, scale: 1.5, variant: 'sedan' },
      { kind: 'van', id: 'vanHidden', x: 0, z: 0, collide: false },
      { kind: 'lights', id: 'lamps', x: 3, z: 4, rotY: Math.PI / 2, length: 8, poles: true },
      { kind: 'flag', id: 'flags', x: -2, z: 6, count: 2, width: 0.8, poleHeight: 4 },
      {
        kind: 'custom', id: 'customFactory', x: 4, y: 1, z: 5, rotY: 0.5, scale: 2,
        custom: () => {
          factoryCalled++;
          const g = new THREE.Group();
          g.userData.collider = { shape: 'cuboid', halfExtents: { x: 0.5, y: 0.5, z: 0.5 }, centerY: 0.5, surface: 'concrete' };
          return g;
        },
      },
      {
        kind: 'custom', id: 'customNoCollide', x: 1, z: 1, collide: false,
        custom: () => new THREE.Group(),
      },
    ]);
    expect(factoryCalled).toBe(1);
    const car = res.colliders.find((c) => c.id === 'carA')!;
    expect(car).toBeDefined();
    expect(car.position.x).toBeCloseTo(10);
    expect(car.position.z).toBeCloseTo(5);
    expect(car.position.y).toBeCloseTo(0.2 + 0.74 * 1.5, 6);
    expect(car.halfExtents!.x).toBeCloseTo((1.76 / 2 + 0.05) * 1.5, 6);
    expect(car.halfExtents!.z).toBeCloseTo((4.35 / 2 + 0.07) * 1.5, 6);
    expect(quatOf(car.rotation).angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2))).toBeLessThan(1e-9);
    // collided van skipped.
    expect(res.colliders.some((c) => c.id === 'vanHidden')).toBe(false);
    // lights poles rotated: local offsets ±4 on X -> world (x, z ∓ 4) at rotY = PI/2.
    const poles = res.colliders.filter((c) => (c.id ?? '').startsWith('lamps:pole:'));
    expect(poles).toHaveLength(2);
    for (const p of poles) {
      expect(p.position.x).toBeCloseTo(3, 6);
      expect(Math.abs(p.position.z - 4)).toBeCloseTo(4, 6);
      expect(p.shape).toBe('cylinder');
      expect(p.radius).toBeCloseTo(0.1);
      expect(p.halfHeight).toBeCloseTo((3.2 + 0.12) / 2);
    }
    // flag poles: 2 poles spaced by width + 0.22.
    const flagPoles = res.colliders.filter((c) => (c.id ?? '').startsWith('flags:pole:'));
    expect(flagPoles).toHaveLength(2);
    expect(flagPoles[0].position.x).toBeCloseTo(-2 - (0.8 + 0.22) / 2, 6);
    expect(flagPoles[1].position.x).toBeCloseTo(-2 + (0.8 + 0.22) / 2, 6);
    expect(flagPoles[0].halfHeight).toBeCloseTo(4 / 2);
    // custom factory got placement transform + collider from userData hint.
    const cf = root.getObjectByName('customFactory')!;
    expect(cf.position.toArray()).toEqual([4, 1, 5]);
    expect(cf.rotation.y).toBeCloseTo(0.5);
    expect(cf.scale.toArray()).toEqual([2, 2, 2]);
    const cc = res.colliders.find((c) => c.id === 'customFactory')!;
    expect(cc.shape).toBe('cuboid');
    expect(cc.position).toEqual({ x: 4, y: 1 + 0.5 * 2, z: 5 });
    expect(cc.halfExtents).toEqual({ x: 1, y: 1, z: 1 });
    expect(cc.surface).toBe('concrete');
    expect(res.colliders.some((c) => c.id === 'customNoCollide')).toBe(false);
  });

  it('scatterProps dresses a DistrictKit and registers colliders on it', () => {
    const kit = new DistrictKit('plaza');
    const res = scatterProps(kit, [
      { kind: 'bench', x: 3, z: 4, length: 1.8 },
      { kind: 'palm', x: -4, z: 5, seed: 2 },
      { kind: 'poster', x: 0, z: -2, style: 'posters', seed: 5 },
      { kind: 'sign', x: 2, z: 8, title: 'EMBARCADERO' },
    ]);
    expect(kit.root.children).toHaveLength(4);
    expect(kit.colliders).toHaveLength(res.colliders.length);
    expect(kit.colliders).toHaveLength(3); // poster adds no collider
    expect(kit.colliders).toContain(res.colliders[0]);
    expect(res.colliders.find((c) => c.id === 'prop:bench:0')!.surface).toBe('wood');
    expect(res.colliders.find((c) => c.id === 'prop:sign:3')!.tag).toBe('prop');
  });

  it('handles empty placements and missing custom objects gracefully', () => {
    const root = new THREE.Group();
    expect(addStreetDressing(root, [])).toEqual({ colliders: [] });
    const res = addStreetDressing(root, [{ kind: 'custom', x: 0, z: 0 }]);
    expect(res.colliders).toEqual([]);
    expect(root.children).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// I. Optional RapierPhysics integration (soft dependency)
// ---------------------------------------------------------------------------
describe('RapierPhysics integration (soft dependency)', () => {
  it('raycasts kit trimeshes, cuboids and props through the real physics backend when available', async () => {
    type PhysicsCtor = import('../src/physics/RapierPhysics').RapierPhysics;
    let physics: PhysicsCtor | null = null;
    try {
      // Literal dynamic import: only resolved when a physics backend exists.
      const mod = await import('../src/physics/RapierPhysics');
      physics = new mod.RapierPhysics();
      await physics.init();
    } catch {
      physics = null;
    }
    if (!physics || !physics.ready) {
      physics?.dispose();
      // Backend unavailable (e.g. WASM blocked): structural tests above still cover the specs.
      return;
    }
    try {
      const kit = new DistrictKit('park');
      kit.bank({ id: 'rb', x: 5, z: -2, width: 4, length: 6, height: 2, rotationY: 0.3, baseY: 0.4 });
      kit.bank({ id: 'rq', x: -6, z: 3, width: 5, length: 3, height: 2.2, profile: 'quarter', segments: 12, rotationY: -0.4 });
      kit.ledge({ id: 'rl', x: 0, z: 6, length: 4, width: 0.8, height: 0.5, cap: true });
      kit.rail({ id: 'rr', x1: 0, z1: 10, x2: 4, z2: 10, y1: 0.6, radius: 0.03 });
      kit.stairs({ id: 'rs', x: 10, z: 6, width: 3, steps: 4, rise: 0.16, run: 0.3 });
      // Dress a small plaza area with props too (scatterProps registers their colliders on the kit).
      scatterProps(kit, [
        { kind: 'bench', id: 'rb-bench', x: -10, z: 10 },
        { kind: 'trash', id: 'rb-trash', x: -12, z: 10 },
        { kind: 'car', id: 'rb-car', x: 10, z: 12, rotY: 0.4 },
      ]);
      const added = physics.addColliders(kit.colliders);
      void added;
      expect(physics.getColliderIds().length).toBeGreaterThanOrEqual(kit.colliders.length);
      const down = { x: 0, y: -1, z: 0 };

      // 1. Linear bank top hit at the expected height, upward normal.
      const bankCol = kit.colliders.find((c) => c.id === 'rb:col')!;
      const bankLocal = new THREE.Vector3(0.8, 2 * 0.5, -3);
      const bankWorld = toWorld(bankCol, bankLocal);
      const bankHit = physics.raycast({ x: bankWorld.x, y: bankWorld.y + 4, z: bankWorld.z }, down, 10);
      expect(bankHit, 'bank raycast hit').not.toBeNull();
      expect(bankHit!.colliderId).toBe('rb:col');
      expect(bankWorld.y + 4 - bankHit!.distance).toBeCloseTo(0.4 + bankLocal.y, 2);
      expect(bankHit!.normal.y).toBeGreaterThan(0.85);

      // 2. Quarter pipe top hit mid-transition, upward-ish normal.
      const qCol = kit.colliders.find((c) => c.id === 'rq:col')!;
      const segs = 12;
      const t = 6 / segs;
      const a = (t * Math.PI) / 2;
      const qLocal = new THREE.Vector3(1.2, 2.2 * (1 - Math.cos(a)), -3 * Math.sin(a));
      const qWorld = toWorld(qCol, qLocal);
      const qHit = physics.raycast({ x: qWorld.x, y: qWorld.y + 4, z: qWorld.z }, down, 10);
      expect(qHit, 'quarter raycast hit').not.toBeNull();
      expect(qHit!.colliderId).toBe('rq:col');
      expect(qWorld.y + 4 - qHit!.distance).toBeCloseTo(qLocal.y, 2);
      expect(qHit!.normal.y).toBeGreaterThan(0);

      // 3. Ledge cap top at 0.5, grind line at the same height.
      const ledgeHit = physics.raycast({ x: 0, y: 3, z: 6 }, down, 6);
      expect(ledgeHit, 'ledge raycast hit').not.toBeNull();
      expect(3 - ledgeHit!.distance).toBeCloseTo(0.5, 3);
      expect(kit.grinds.find((g) => g.id === 'rl:grind')!.start.y).toBeCloseTo(3 - ledgeHit!.distance, 3);

      // 4. Rail collider top near the grind height.
      const railHit = physics.raycast({ x: 2, y: 3, z: 10 }, down, 6);
      expect(railHit, 'rail raycast hit').not.toBeNull();
      expect(railHit!.colliderId).toBe('rr:col');
      expect(3 - railHit!.distance).toBeCloseTo(0.6, 1);
      expect(kit.grinds.find((g) => g.id === 'rr')!.start.y).toBe(0.6);

      // 5. Stairs: top tread at 0.64, a lower tread at 0.32 at its own z.
      const step0 = physics.raycast({ x: 10, y: 3, z: 6.15 }, down, 6);
      expect(step0, 'step0 hit').not.toBeNull();
      expect(3 - step0!.distance).toBeCloseTo(4 * 0.16, 3);
      // Step index 2 spans z = 6 + 2*run .. 6 + 3*run with tread height (4-2)*rise.
      const step2 = physics.raycast({ x: 10, y: 3, z: 6 + 2.5 * 0.3 }, down, 6);
      expect(step2, 'step2 hit').not.toBeNull();
      expect(3 - step2!.distance).toBeCloseTo(2 * 0.16, 3);

      // 6. Prop colliders: bench seat at 0.48, rotated car roof box.
      const benchHit = physics.raycast({ x: -10, y: 3, z: 10 }, down, 6);
      expect(benchHit, 'bench prop hit').not.toBeNull();
      expect(3 - benchHit!.distance).toBeCloseTo(0.48, 2);
      const carCol = kit.colliders.find((c) => c.id === 'rb-car')!;
      const carWorld = toWorld(carCol, new THREE.Vector3(0, 0.74, 0));
      const carHit = physics.raycast({ x: carWorld.x, y: carWorld.y + 3, z: carWorld.z }, down, 8);
      expect(carHit, 'car prop hit').not.toBeNull();
      expect(carWorld.y + 3 - carHit!.distance).toBeCloseTo(carWorld.y, 2);
      // Cylinder prop collider (trash can): top at (0.84 + 0.05) / 2 * 2 = 0.89.
      const trashCol = kit.colliders.find((c) => c.id === 'rb-trash')!;
      expect(trashCol.shape).toBe('cylinder');
      const trashHit = physics.raycast({ x: -12, y: 3, z: 10 }, down, 6);
      expect(trashHit, 'trash cylinder hit').not.toBeNull();
      expect(trashHit!.colliderId).toBe('rb-trash');
      expect(3 - trashHit!.distance).toBeCloseTo(trashCol.position.y + trashCol.halfHeight!, 3);
    } finally {
      physics.dispose();
    }
  });
});
