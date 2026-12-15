import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Quat, Vec3 } from '../src/contracts';
import { buildParkDistrict } from '../src/world/districts/park';
import { RapierPhysics } from '../src/physics/RapierPhysics';

const build = buildParkDistrict();

// ---------------------------------------------------------------------------
// Small static ray harness (cuboids + trimeshes + global flat ground at y=0).
// Mirrors what Rapier does for the collider shapes the park uses.
// ---------------------------------------------------------------------------
interface Hit {
  y: number;
  normal: Vec3;
  colliderId: string;
}

interface TriCollider {
  id: string;
  position: THREE.Vector3;
  inverse: THREE.Quaternion;
  vertices: Float32Array;
  indices: number[];
  min: THREE.Vector3;
  max: THREE.Vector3;
}

interface BoxCollider {
  id: string;
  position: THREE.Vector3;
  inverse: THREE.Quaternion;
  half: THREE.Vector3;
  min: THREE.Vector3;
  max: THREE.Vector3;
}

const boxColliders: BoxCollider[] = [];
const triColliders: TriCollider[] = [];

function quatOf(q: Quat | undefined): THREE.Quaternion {
  return q ? new THREE.Quaternion(q.x, q.y, q.z, q.w) : new THREE.Quaternion();
}

function transformAabb(position: THREE.Vector3, q: THREE.Quaternion, min: THREE.Vector3, max: THREE.Vector3): void {
  min.applyQuaternion(q).add(position);
  max.applyQuaternion(q).add(position);
  // Conservative AABB for rotated boxes.
  const lo = new THREE.Vector3(
    Math.min(min.x, max.x),
    Math.min(min.y, max.y),
    Math.min(min.z, max.z),
  );
  const hi = new THREE.Vector3(
    Math.max(min.x, max.x),
    Math.max(min.y, max.y),
    Math.max(min.z, max.z),
  );
  min.copy(lo);
  max.copy(hi);
}

for (const spec of build.colliders) {
  const pos = new THREE.Vector3(spec.position.x, spec.position.y, spec.position.z);
  const q = quatOf(spec.rotation);
  const inv = q.clone().invert();
  if (spec.shape === 'cuboid') {
    const half = new THREE.Vector3(
      spec.halfExtents?.x ?? 0.5,
      spec.halfExtents?.y ?? 0.5,
      spec.halfExtents?.z ?? 0.5,
    );
    const min = half.clone().negate();
    const max = half.clone();
    // Compute AABB in world (approx via 8 corners).
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
    const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(
        (i & 1 ? 1 : -1) * half.x,
        (i & 2 ? 1 : -1) * half.y,
        (i & 4 ? 1 : -1) * half.z,
      );
      corner.applyQuaternion(q).add(pos);
      lo.min(corner);
      hi.max(corner);
    }
    void min;
    void max;
    boxColliders.push({ id: spec.id ?? 'col', position: pos, inverse: inv, half, min: lo, max: hi });
  } else if (spec.shape === 'trimesh') {
    const verts = new Float32Array(spec.vertices ?? []);
    const ind = (spec.indices ?? []) as number[];
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < verts.length; i += 3) {
      min.x = Math.min(min.x, verts[i]);
      min.y = Math.min(min.y, verts[i + 1]);
      min.z = Math.min(min.z, verts[i + 2]);
      max.x = Math.max(max.x, verts[i]);
      max.y = Math.max(max.y, verts[i + 1]);
      max.z = Math.max(max.z, verts[i + 2]);
    }
    const wmin = new THREE.Vector3(
      Math.min(min.x, max.x),
      Math.min(min.y, max.y),
      Math.min(min.z, max.z),
    );
    const wmax = new THREE.Vector3(
      Math.max(min.x, max.x),
      Math.max(min.y, max.y),
      Math.max(min.z, max.z),
    );
    if (q.w !== 1 || q.x !== 0 || q.y !== 0 || q.z !== 0) {
      transformAabb(pos, q, wmin, wmax);
    } else {
      wmin.add(pos);
      wmax.add(pos);
    }
    triColliders.push({
      id: spec.id ?? 'col',
      position: pos,
      inverse: inv,
      vertices: verts,
      indices: ind,
      min: wmin,
      max: wmax,
    });
  }
}

function rayCuboid(
  bx: BoxCollider,
  o: THREE.Vector3,
  d: THREE.Vector3,
): { t: number; normal: Vec3 } | null {
  const lo = o.clone().sub(bx.position).applyQuaternion(bx.inverse);
  const ld = d.clone().applyQuaternion(bx.inverse);
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis = 0;
  let sign = 1;
  for (let a = 0; a < 3; a++) {
    const orig = a === 0 ? lo.x : a === 1 ? lo.y : lo.z;
    const dir = a === 0 ? ld.x : a === 1 ? ld.y : ld.z;
    const half = a === 0 ? bx.half.x : a === 1 ? bx.half.y : bx.half.z;
    if (Math.abs(dir) < 1e-10) {
      if (orig < -half || orig > half) return null;
      continue;
    }
    let t0 = (-half - orig) / dir;
    let t1 = (half - orig) / dir;
    let s = -1;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
      s = 1;
    }
    if (t0 > tmin) {
      tmin = t0;
      axis = a;
      sign = s;
    }
    tmax = Math.min(tmax, t1);
    if (tmin > tmax) return null;
  }
  if (tmin < 0) return null;
  const normal = new THREE.Vector3(
    axis === 0 ? sign : 0,
    axis === 1 ? sign : 0,
    axis === 2 ? sign : 0,
  );
  // Local normal -> world normal (rotation only).
  normal.applyQuaternion(bx.inverse.clone().invert());
  return { t: tmin, normal: { x: normal.x, y: normal.y, z: normal.z } };
}

function rayTrimesh(
  tc: TriCollider,
  o: THREE.Vector3,
  d: THREE.Vector3,
): { t: number; normal: Vec3 } | null {
  const lo = o.clone().sub(tc.position).applyQuaternion(tc.inverse);
  const ld = d.clone().applyQuaternion(tc.inverse);
  let best: { t: number; normal: Vec3 } | null = null;
  const v = tc.vertices;
  const idx = tc.indices;
  for (let i = 0; i < idx.length; i += 3) {
    const ai = idx[i] * 3;
    const bi = idx[i + 1] * 3;
    const ci = idx[i + 2] * 3;
    const ax = v[ai], ay = v[ai + 1], az = v[ai + 2];
    const bx = v[bi], by = v[bi + 1], bz = v[bi + 2];
    const cx = v[ci], cy = v[ci + 1], cz = v[ci + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const px = ld.y * e2z - ld.z * e2y;
    const py = ld.z * e2x - ld.x * e2z;
    const pz = ld.x * e2y - ld.y * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const tx = lo.x - ax, ty = lo.y - ay, tz = lo.z - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const vv = (ld.x * qx + ld.y * qy + ld.z * qz) * inv;
    if (vv < -1e-6 || u + vv > 1 + 1e-6) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t < 1e-6) continue;
    if (!best || t < best.t) {
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      const n = new THREE.Vector3(nx / len, ny / len, nz / len);
      n.applyQuaternion(tc.inverse.clone().invert());
      best = { t, normal: { x: n.x, y: n.y, z: n.z } };
    }
  }
  return best;
}

/** Highest collider hit under (x,z); includes the global ground plane top at y=0. */
function rayDown(x: number, z: number, fromY = 30): Hit | null {
  const o = new THREE.Vector3(x, fromY, z);
  const d = new THREE.Vector3(0, -1, 0);
  let best: Hit | null = null;
  let bestT = Infinity;
  for (const box of boxColliders) {
    if (x < box.min.x - 0.01 || x > box.max.x + 0.01 || z < box.min.z - 0.01 || z > box.max.z + 0.01) continue;
    if (fromY < box.min.y - 0.01) continue;
    const hit = rayCuboid(box, o, d);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      best = { y: fromY - hit.t, normal: hit.normal, colliderId: box.id };
    }
  }
  for (const tri of triColliders) {
    if (x < tri.min.x - 0.01 || x > tri.max.x + 0.01 || z < tri.min.z - 0.01 || z > tri.max.z + 0.01) continue;
    if (fromY < tri.min.y - 0.01) continue;
    const hit = rayTrimesh(tri, o, d);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      best = { y: fromY - hit.t, normal: hit.normal, colliderId: tri.id };
    }
  }
  const groundT = fromY; // plane y = 0
  if (groundT >= 0 && groundT < bestT) {
    bestT = groundT;
    best = { y: 0, normal: { x: 0, y: 1, z: 0 }, colliderId: 'world:ground' };
  }
  return best;
}

function expectSurface(
  label: string,
  x: number,
  z: number,
  expectedY: number,
  tolerance = 0.035,
  fromY = 30,
): void {
  const hit = rayDown(x, z, fromY);
  expect(hit, `${label}: expected a collider under (${x}, ${z})`).not.toBeNull();
  if (!hit) return;
  expect(Math.abs(hit.y - expectedY), `${label}: ray hit at y=${hit.y.toFixed(3)}, expected ${expectedY}`).toBeLessThanOrEqual(
    tolerance,
  );
  expect(hit.normal.y, `${label}: surface normal should face up (got n.y=${hit.normal.y.toFixed(3)})`).toBeGreaterThan(0.2);
}

// ---------------------------------------------------------------------------
// Structural checks
// ---------------------------------------------------------------------------
describe('Tidewater Skatepark — structure', () => {
  it('builds the park district with correct identity and bounds', () => {
    expect(build.id).toBe('park');
    expect(build.root).toBeInstanceOf(THREE.Group);
    expect(build.root.name).toBe('district:park');
    expect(build.root.children.length).toBeGreaterThan(5);
    expect(build.bounds).toEqual({
      min: { x: -46, y: -5, z: -46 },
      max: { x: 46, y: 30, z: 46 },
    });
  });

  it('meets required content counts', () => {
    expect(build.colliders.length).toBeGreaterThanOrEqual(25);
    expect(build.grinds.length).toBeGreaterThanOrEqual(16);
    expect(build.spawns.length).toBeGreaterThanOrEqual(3);
    expect(build.landmarks.length).toBeGreaterThanOrEqual(4);
    expect(build.obstacles.length).toBeGreaterThanOrEqual(12);
    expect(build.grinds.filter((g) => g.kind === 'coping').length).toBeGreaterThanOrEqual(6);
    expect(build.grinds.filter((g) => g.kind === 'rail' || g.kind === 'bar').length).toBeGreaterThanOrEqual(4);
    expect(build.grinds.filter((g) => g.kind === 'ledge').length).toBeGreaterThanOrEqual(3);
  });

  it('has unique finite ids and finite geometry metadata', () => {
    const checkUnique = (label: string, list: { id?: string }[]): void => {
      const ids = new Set<string>();
      for (const item of list) {
        expect(item.id, `${label} missing id`).toBeTruthy();
        const key = item.id as string;
        expect(ids.has(key), `duplicate ${label} id ${key}`).toBe(false);
        ids.add(key);
      }
    };
    checkUnique('collider', build.colliders);
    checkUnique('grind', build.grinds);
    checkUnique('spawn', build.spawns);
    checkUnique('obstacle', build.obstacles);
    checkUnique('landmark', build.landmarks);

    const finite = (v: Vec3): boolean => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
    for (const c of build.colliders) {
      expect(Number.isFinite(c.position.x) && Number.isFinite(c.position.y) && Number.isFinite(c.position.z)).toBe(true);
      if (c.halfExtents) {
        expect(c.halfExtents.x).toBeGreaterThan(0);
        expect(c.halfExtents.y).toBeGreaterThan(0);
        expect(c.halfExtents.z).toBeGreaterThan(0);
      }
      if (c.shape === 'trimesh') {
        expect((c.vertices?.length ?? 0) % 3).toBe(0);
        expect((c.indices?.length ?? 0) % 3).toBe(0);
        const v = c.vertices ?? [];
        for (let i = 0; i < v.length; i++) expect(Number.isFinite(v[i])).toBe(true);
        const ind = c.indices ?? [];
        const vcount = v.length / 3;
        for (let i = 0; i < ind.length; i++) {
          expect(ind[i]).toBeGreaterThanOrEqual(0);
          expect(ind[i]).toBeLessThan(vcount);
        }
      }
    }
    for (const g of build.grinds) {
      expect(finite(g.start) && finite(g.end)).toBe(true);
      expect(g.start.x !== g.end.x || g.start.y !== g.end.y || g.start.z !== g.end.z).toBe(true);
      expect(g.districtId).toBe('park');
    }
    for (const s of build.spawns) {
      expect(finite(s.position)).toBe(true);
      expect(Number.isFinite(s.yaw)).toBe(true);
    }
    for (const o of build.obstacles) expect(finite(o.position)).toBe(true);
    for (const l of build.landmarks) expect(finite(l.position)).toBe(true);
  });

  it('registers all grind targets above or at their physical surfaces', () => {
    for (const g of build.grinds) {
      expect(g.radius ?? 0.3).toBeGreaterThanOrEqual(0.3);
      const len = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y, g.end.z - g.start.z);
      expect(len).toBeGreaterThan(0.25);
    }
  });

  it('has a safe main spawn at (30,0,0) facing west and clear checkpoints', () => {
    const main = build.spawns.find((s) => s.id === 'park:spawn');
    expect(main).toBeDefined();
    expect(main?.position).toEqual({ x: 30, y: 0, z: 0 });
    expect(main?.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(build.spawns[0].id).toBe('park:spawn');
    for (const spawn of build.spawns) {
      const hit = rayDown(spawn.position.x, spawn.position.z, 4);
      expect(hit, `${spawn.id} should have ground below`).not.toBeNull();
      expect(Math.abs(hit!.y - spawn.position.y)).toBeLessThan(0.03);
      expect(hit!.normal.y).toBeGreaterThan(0.9);
    }
  });

  it('keeps the east gate corridor open', () => {
    for (const x of [39, 40.5, 42.3, 44, 45.5]) {
      for (const z of [-5.5, -3, 0, 3, 5.5]) {
        const hit = rayDown(x, z, 3.2);
        expect(hit, `gate corridor (${x}, ${z})`).not.toBeNull();
        expect(hit!.y, `gate corridor (${x}, ${z}) blocked at y=${hit!.y}`).toBeLessThan(0.03);
      }
    }
  });

  it('stays within the mesh/triangle budget and uses instancing', () => {
    let meshes = 0;
    let instances = 0;
    let triangles = 0;
    build.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes += 1;
      const inst = obj as THREE.InstancedMesh;
      const count = inst.isInstancedMesh ? inst.count : 1;
      if (inst.isInstancedMesh) instances += 1;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const triCount = geo.index ? geo.index.count / 3 : (geo.getAttribute('position')?.count ?? 0) / 3;
      triangles += triCount * count;
    });
    expect(meshes).toBeGreaterThan(50);
    expect(meshes).toBeLessThanOrEqual(320);
    expect(instances).toBeGreaterThanOrEqual(6);
    expect(triangles).toBeLessThanOrEqual(400_000);
  });

  it('never authors rideable collider geometry below the global ground', () => {
    for (const c of build.colliders) {
      if (c.shape === 'trimesh') {
        const v = c.vertices ?? [];
        for (let i = 1; i < v.length; i += 3) {
          expect(v[i], `trimesh ${c.id} vertex below ground`).toBeGreaterThanOrEqual(-0.001);
        }
      } else if (c.shape === 'cuboid' && c.halfExtents) {
        const q = quatOf(c.rotation);
        let minY = Infinity;
        for (let i = 0; i < 8; i++) {
          const corner = new THREE.Vector3(
            (i & 1 ? 1 : -1) * c.halfExtents.x,
            (i & 2 ? 1 : -1) * c.halfExtents.y,
            (i & 4 ? 1 : -1) * c.halfExtents.z,
          );
          corner.applyQuaternion(q);
          minY = Math.min(minY, c.position.y + corner.y);
        }
        expect(minY, `${c.id} cuboid reaches below the global ground`).toBeGreaterThanOrEqual(-0.01);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Collision / height checks (the important part)
// ---------------------------------------------------------------------------
describe('Tidewater Skatepark — collision surfaces', () => {
  it('has flat open ground through the entry, street and around features', () => {
    const flat: [string, number, number][] = [
      ['spawn', 30, 0],
      ['entry lane', 24, 2],
      ['entry lane north', 24, -3],
      ['street checkpoint', 5.5, 12.5],
      ['challenge start', 10, 6],
      ['challenge start bowl side', 0, -16],
      ['challenge start gate side', 28, -6],
      ['between funbox and bowl', -8, -6],
      ['west run-up', -28, -6],
      ['bowl access flat', 0.5, -20],
      ['mini access flat', 11, -26.2],
      ['south plaza', 0, 34],
      ['north plaza', 4, -24],
    ];
    for (const [label, x, z] of flat) expectSurface(label, x, z, 0, 0.012);
  });

  it('supports the entry arch pillars without blocking the gate', () => {
    const pillar = rayDown(42.3, 6.7, 8);
    expect(pillar).not.toBeNull();
    expect(pillar!.y).toBeGreaterThan(5);
  });

  it('collides on the funbox top and all four banks', () => {
    expectSurface('funbox top', -2, 5, 0.9);
    expectSurface('funbox north bank', -2, 2.4, 0.45);
    expectSurface('funbox south bank', -2, 7.6, 0.45);
    expectSurface('funbox east bank', 1.1, 5, 0.45);
    expectSurface('funbox west bank', -5.1, 5, 0.45);
  });

  it('collides on the pyramid top and faces', () => {
    expectSurface('pyramid top', 14, -16, 0.8);
    expectSurface('pyramid south face', 14, -14.1, 0.4);
    expectSurface('pyramid north face', 14, -17.9, 0.4);
    expectSurface('pyramid east face', 15.9, -16, 0.4);
    expectSurface('pyramid west face', 12.1, -16, 0.4);
  });

  it('collides smoothly up all quarter-pipe transitions', () => {
    expectSurface('big QP mid', -33.97, -4.4, 0.70294);
    expectSurface('big QP near lip', -35.05, -4.4, 1.7659, 0.05);
    expectSurface('big QP extension mid', -33.97, -9.4, 0.8349);
    expectSurface('big QP extension near lip', -35.05, -9.4, 2.0975, 0.05);
    expectSurface('big QP top cap', -35.45, -4.4, 2.4);
    expectSurface('medium QP mid', 20, -37.621, 0.43934);
    expectSurface('medium QP cap', 20, -38.7, 1.5);
    expectSurface('small QP mid', 27, 37.839, 0.29289);
    expectSurface('small QP cap', 27, 38.8, 1.0);
  });

  it('collides through the mini ramp transitions, decks and access ramp', () => {
    expectSurface('mini flat bottom', 0, -32, 0.03);
    expectSurface('mini south transition', 0, -27.703, 0.4313);
    expectSurface('mini north transition', 0, -36.297, 0.4313);
    expectSurface('mini south deck', 0, -26.2, 1.4);
    expectSurface('mini north deck', 0, -37.8, 1.4);
    expectSurface('mini access ramp', 5.8, -26.2, 0.7);
    expectSurface('mini access foot', 8.3, -26.2, 0.02, 0.03);
  });

  it('collides on the raised flow bowl, its walls, chute and access ramp', () => {
    expectSurface('bowl floor', -16, -20, 0.04);
    expectSurface('bowl floor east', -12.5, -20, 0.04);
    expectSurface('bowl north wall', -16, -23.8, 0.28);
    expectSurface('bowl south wall', -16, -16.2, 0.28);
    expectSurface('bowl west wall', -21.6, -20, 0.28);
    expectSurface('bowl deck north', -16, -14.5, 1.0);
    expectSurface('bowl deck west', -23.2, -20, 1.0);
    expectSurface('bowl chute low', -10.6, -20, 0.178);
    expectSurface('bowl chute mid', -9.7, -20, 0.52);
    expectSurface('bowl access ramp mid', -5.75, -20, 0.5);
    expectSurface('bowl access ramp foot', -4.0, -20, 0.1111);
    expectSurface('outside bowl island', -25, -20, 0, 0.02);
  });

  it('supports the roll-in deck, bank, stairs and hubba', () => {
    expectSurface('roll-in deck', 9, 28, 1.6);
    expectSurface('roll-in bank mid', 9, 22, 0.8);
    expectSurface('roll-in bank foot', 9, 18.2, 0.02, 0.03);
    expectSurface('access bank mid', 3.75, 28.3, 0.8);
    expectSurface('stairs top step', 12.17, 27.3, 1.6);
    expectSurface('stairs bottom step', 14.55, 27.3, 0.2);
    expectSurface('hubba mid', 13.6, 28.625, 1.0);
    expectSurface('bleacher tier 3', 31.5, -12.7, 1.35);
    expectSurface('bleacher tier 4', 31.5, -13.7, 1.8);
  });

  it('collides on street pads, ledges and rail tops', () => {
    expectSurface('manual pad 1', 16, 13.2, 0.22);
    expectSurface('manual pad 2', 22, 9, 0.28);
    expectSurface('ledge 1 cap', -13, 10.5, 0.51);
    expectSurface('ledge 2 cap', -22.25, -6.2, 0.66);
    expectSurface('ledge 3 cap', 23, 21.5, 0.46);
    expectSurface('warm-up bar', 13.5, -7, 0.42, 0.02);
    expectSurface('kink lower', 19.6, -8.8, 0.5, 0.02);
    expectSurface('kink upper', 22.9, -7.4, 0.66, 0.03);
    expectSurface('rail into bank', -11.2, 5, 0.55, 0.02);
    expectSurface('low tide bar', 16.5, 17, 0.34, 0.02);
    expectSurface('stair handrail', 13.525, 26.55, 1.65, 0.04);
    expectSurface('roll-in guard rail', 9, 29.85, 2.5, 0.04);
    expectSurface('mini deck rail south', 0, -25.45, 2.25, 0.04);
    expectSurface('mini deck rail north', 0, -38.55, 2.25, 0.04);
  });

  it('keeps every grind line aligned with its physical surface', () => {
    for (const g of build.grinds) {
      const mid = {
        x: (g.start.x + g.end.x) / 2,
        z: (g.start.z + g.end.z) / 2,
        y: (g.start.y + g.end.y) / 2,
      };
      const tolerance = g.surface === 'concrete' || g.surface === 'marble' ? 0.06 : g.kind === 'coping' ? 0.13 : 0.05;
      for (const [label, p] of [
        ['start', g.start],
        ['mid', mid],
        ['end', g.end],
      ] as [string, Vec3][]) {
        const hit = rayDown(p.x, p.z, Math.max(6, p.y + 3));
        expect(hit, `${g.id} ${label} should have a surface below`).not.toBeNull();
        const delta = p.y - hit!.y;
        expect(
          delta,
          `${g.id} ${label}: grind y=${p.y.toFixed(3)} but surface y=${hit!.y.toFixed(3)} (${hit!.colliderId})`,
        ).toBeGreaterThanOrEqual(-0.021);
        expect(delta, `${g.id} ${label}: grind line floats too high`).toBeLessThanOrEqual(tolerance);
      }
    }
  });

  it('includes the required landmarks and obstacle metadata', () => {
    const names = build.landmarks.map((l) => l.name.toLowerCase()).join(' ');
    expect(names).toContain('arch');
    expect(names).toContain('bowl');
    expect(names).toContain('quarter');
    expect(names).toContain('mini ramp');
    expect(names).toContain('low tide');
    const obTypes = new Set(build.obstacles.map((o) => o.type));
    for (const t of ['funbox', 'pyramid', 'quarterpipe', 'bowl', 'miniramp', 'ledge', 'rail', 'manualPad', 'stairs', 'hubba', 'rollin']) {
      expect(obTypes.has(t), `missing obstacle type ${t}`).toBe(true);
    }
  });

  it('contains no stray NaN in Three.js transforms', () => {
    build.root.updateMatrixWorld(true);
    build.root.traverse((obj) => {
      const p = obj.position;
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
      const q = obj.quaternion;
      expect(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w)).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Rapier acceptance: the same colliders are consumed by the real engine.
// ---------------------------------------------------------------------------
describe('Tidewater Skatepark — Rapier collision acceptance', () => {
  async function makePhysics(): Promise<RapierPhysics> {
    const physics = new RapierPhysics();
    await physics.init();
    expect(physics.ready).toBe(true);
    physics.addColliders([
      ...build.colliders,
      {
        id: 'test:ground',
        shape: 'cuboid',
        surface: 'asphalt',
        position: { x: 0, y: -0.5, z: 0 },
        halfExtents: { x: 260, y: 0.5, z: 260 },
        tag: 'ground',
      },
    ]);
    return physics;
  }

  function rapierSurface(
    physics: RapierPhysics,
    label: string,
    x: number,
    z: number,
    expectedY: number,
    tolerance = 0.035,
    fromY = 30,
  ): void {
    const hit = physics.raycast(
      { x, y: fromY, z },
      { x: 0, y: -1, z: 0 },
      fromY + 2,
    );
    expect(hit, `${label}: Rapier ray missed at (${x}, ${z})`).not.toBeNull();
    if (!hit) return;
    expect(Math.abs(hit.point.y - expectedY), `${label}: Rapier hit y=${hit.point.y.toFixed(3)}, expected ${expectedY}`).toBeLessThanOrEqual(
      tolerance,
    );
    expect(hit.normal.y, `${label}: Rapier hit normal.y=${hit.normal.y.toFixed(3)}`).toBeGreaterThan(0.2);
  }

  it('raycasts all core rideable surfaces with upward normals', async () => {
    const physics = await makePhysics();
    try {
      rapierSurface(physics, 'ground', 30, 0, 0, 0.02);
      rapierSurface(physics, 'gate corridor', 43, 0, 0, 0.02);
      rapierSurface(physics, 'gate corridor north', 43, 5, 0, 0.02);
      rapierSurface(physics, 'funbox top', -2, 5, 0.9);
      rapierSurface(physics, 'funbox east bank', 1.1, 5, 0.45);
      rapierSurface(physics, 'pyramid top', 14, -16, 0.8);
      rapierSurface(physics, 'pyramid east face', 15.9, -16, 0.4);
      rapierSurface(physics, 'big QP mid', -33.97, -4.4, 0.70294);
      rapierSurface(physics, 'big QP near lip', -35.05, -4.4, 1.7659, 0.05);
      rapierSurface(physics, 'big QP deck', -35.45, -4.4, 2.4);
      rapierSurface(physics, 'big QP extension mid', -33.97, -9.4, 0.8349);
      rapierSurface(physics, 'medium QP mid', 20, -37.621, 0.43934);
      rapierSurface(physics, 'small QP mid', 27, 37.839, 0.29289);
      rapierSurface(physics, 'mini flat', 0, -32, 0.03);
      rapierSurface(physics, 'mini transition', 0, -27.703, 0.4313);
      rapierSurface(physics, 'mini deck', 0, -26.2, 1.4);
      rapierSurface(physics, 'mini access', 5.8, -26.2, 0.7);
      rapierSurface(physics, 'bowl floor', -16, -20, 0.04);
      rapierSurface(physics, 'bowl wall', -16, -23.8, 0.28);
      rapierSurface(physics, 'bowl deck', -16, -14.5, 1.0);
      rapierSurface(physics, 'bowl chute mid', -9.7, -20, 0.52);
      rapierSurface(physics, 'bowl access mid', -5.75, -20, 0.5);
      rapierSurface(physics, 'roll-in deck', 9, 28, 1.6);
      rapierSurface(physics, 'roll-in bank', 9, 22, 0.8);
      rapierSurface(physics, 'roll-in stairs top', 12.17, 27.3, 1.6);
      rapierSurface(physics, 'roll-in stairs bottom', 14.55, 27.3, 0.2);
      rapierSurface(physics, 'roll-in hubba', 13.6, 28.625, 1.0);
      rapierSurface(physics, 'manual pad 1', 16, 13.2, 0.22);
      rapierSurface(physics, 'manual pad 2', 22, 9, 0.28);
      rapierSurface(physics, 'ledge 1', -13, 10.5, 0.51);
      rapierSurface(physics, 'ledge 2', -22.25, -6.2, 0.66);
      rapierSurface(physics, 'ledge 3', 23, 21.5, 0.46);
      rapierSurface(physics, 'rail warm-up', 13.5, -7, 0.42, 0.02);
      rapierSurface(physics, 'kink rail', 22.9, -7.4, 0.66, 0.03);
      rapierSurface(physics, 'rail into bank', -11.2, 5, 0.55, 0.02);
      rapierSurface(physics, 'low rail', 16.5, 17, 0.34, 0.02);
      rapierSurface(physics, 'stair handrail', 13.525, 26.55, 1.65, 0.04);
      rapierSurface(physics, 'roll-in guard rail', 9, 29.85, 2.5, 0.04);
      rapierSurface(physics, 'mini deck rail', 0, -25.45, 2.25, 0.04);
    } finally {
      physics.dispose();
    }
  }, 30_000);

  it('matches every authored grind line against Rapier surfaces', async () => {
    const physics = await makePhysics();
    try {
      for (const g of build.grinds) {
        const mid = {
          x: (g.start.x + g.end.x) / 2,
          z: (g.start.z + g.end.z) / 2,
          y: (g.start.y + g.end.y) / 2,
        };
        const tolerance = g.surface === 'concrete' || g.surface === 'marble' ? 0.06 : g.kind === 'coping' ? 0.13 : 0.05;
        for (const [label, p] of [
          ['start', g.start],
          ['mid', mid],
          ['end', g.end],
        ] as [string, Vec3][]) {
          const fromY = Math.max(6, p.y + 3);
          const hit = physics.raycast({ x: p.x, y: fromY, z: p.z }, { x: 0, y: -1, z: 0 }, fromY + 2);
          expect(hit, `${g.id} ${label}: Rapier ray missed`).not.toBeNull();
          if (!hit) continue;
          const delta = p.y - hit.point.y;
          expect(
            delta,
            `${g.id} ${label}: grind y=${p.y.toFixed(3)} vs Rapier surface y=${hit.point.y.toFixed(3)} (${hit.colliderId})`,
          ).toBeGreaterThanOrEqual(-0.021);
          expect(delta).toBeLessThanOrEqual(tolerance);
        }
      }
    } finally {
      physics.dispose();
    }
  }, 30_000);
});
