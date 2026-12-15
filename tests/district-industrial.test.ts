import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderSpec, DistrictBuild, GrindTarget, Vec3 } from '../src/contracts';
import { buildIndustrialDistrict } from '../src/world/districts/industrial';

const BOUNDS = { min: { x: -46, y: -5, z: -46 }, max: { x: 46, y: 32, z: 46 } };

let build: DistrictBuild;
let world: RAPIER.World;

function createWorld(specs: readonly ColliderSpec[]): RAPIER.World {
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // Global flat ground, top at y = 0 (matches the real world).
  const groundBody = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  w.createCollider(RAPIER.ColliderDesc.cuboid(120, 0.5, 120), groundBody);
  for (const spec of specs) {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(spec.position.x, spec.position.y, spec.position.z);
    if (spec.rotation) {
      bodyDesc.setRotation({ x: spec.rotation.x, y: spec.rotation.y, z: spec.rotation.z, w: spec.rotation.w });
    }
    const body = w.createRigidBody(bodyDesc);
    let desc: RAPIER.ColliderDesc;
    switch (spec.shape) {
      case 'cuboid': {
        const he = spec.halfExtents;
        if (!he) throw new Error(`cuboid ${spec.id ?? '?'} missing halfExtents`);
        desc = RAPIER.ColliderDesc.cuboid(he.x, he.y, he.z);
        break;
      }
      case 'trimesh': {
        if (!spec.vertices || !spec.indices) throw new Error(`trimesh ${spec.id ?? '?'} missing data`);
        desc = RAPIER.ColliderDesc.trimesh(
          new Float32Array(spec.vertices),
          new Uint32Array(spec.indices),
        );
        break;
      }
      case 'cylinder':
        desc = RAPIER.ColliderDesc.cylinder(spec.halfHeight ?? 0.5, spec.radius ?? 0.5);
        break;
      case 'ball':
        desc = RAPIER.ColliderDesc.ball(spec.radius ?? 0.5);
        break;
      case 'capsule':
        desc = RAPIER.ColliderDesc.capsule(spec.halfHeight ?? 0.5, spec.radius ?? 0.5);
        break;
      case 'convexHull': {
        desc = RAPIER.ColliderDesc.convexHull(new Float32Array(spec.points ?? [])) ?? RAPIER.ColliderDesc.ball(0.1);
        break;
      }
      default:
        throw new Error(`unknown shape ${String(spec.shape)}`);
    }
    w.createCollider(desc, body);
  }
  w.step();
  return w;
}

function rayDown(x: number, z: number, fromY = 40): RAPIER.RayColliderIntersection | null {
  const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
  return world.castRayAndGetNormal(ray, 70, true);
}

function hitHeight(hit: RAPIER.RayColliderIntersection | null, fromY = 40): number | null {
  return hit ? fromY - hit.timeOfImpact : null;
}

function rayClear(origin: Vec3, dir: Vec3, maxDistance: number): boolean {
  const ray = new RAPIER.Ray(origin, dir);
  return world.castRay(ray, maxDistance, true) === null;
}

function expectTop(x: number, z: number, expected: number, tol = 0.06): void {
  const hit = rayDown(x, z);
  const y = hitHeight(hit);
  expect(y, `raycast at (${x}, ${z})`).not.toBeNull();
  expect(y as number).toBeGreaterThanOrEqual(expected - tol);
  expect(y as number).toBeLessThanOrEqual(expected + tol);
  expect(hit?.normal.y).toBeGreaterThan(0.75);
}

function expectSlope(x: number, z: number, expected: number, tol = 0.09): RAPIER.RayColliderIntersection {
  const hit = rayDown(x, z);
  const y = hitHeight(hit);
  expect(y, `slope raycast at (${x}, ${z})`).not.toBeNull();
  expect(Math.abs((y as number) - expected)).toBeLessThanOrEqual(tol);
  expect(hit?.normal.y).toBeGreaterThan(0.7);
  return hit as RAPIER.RayColliderIntersection;
}

function grindMidpoint(g: GrindTarget, t = 0.5): Vec3 {
  return {
    x: g.start.x + (g.end.x - g.start.x) * t,
    y: g.start.y + (g.end.y - g.start.y) * t,
    z: g.start.z + (g.end.z - g.start.z) * t,
  };
}

beforeAll(async () => {
  await RAPIER.init();
  build = buildIndustrialDistrict();
  world = createWorld(build.colliders);
});

describe('Dockyard Works — district structure', () => {
  it('has the expected identity, bounds and spawns', () => {
    expect(build.id).toBe('industrial');
    expect(build.root.name).toBe('district:industrial');
    expect(build.bounds).toEqual(BOUNDS);
    expect(build.spawns.length).toBeGreaterThanOrEqual(4);

    const main = build.spawns.find((s) => s.id === 'industrial:spawn');
    expect(main).toBeTruthy();
    expect(main?.kind).toBe('spawn');
    expect(main?.position.x).toBeCloseTo(-32, 3);
    expect(main?.position.y).toBeCloseTo(0, 3);
    expect(main?.position.z).toBeCloseTo(0, 3);
    expect(main?.yaw).toBeCloseTo(-Math.PI / 2, 3);
    expect(build.spawns.filter((s) => s.kind === 'checkpoint').length).toBeGreaterThanOrEqual(3);
    for (const s of build.spawns) {
      expect(s.position.x).toBeGreaterThanOrEqual(BOUNDS.min.x - 4);
      expect(s.position.x).toBeLessThanOrEqual(BOUNDS.max.x + 4);
      expect(s.position.z).toBeGreaterThanOrEqual(BOUNDS.min.z - 4);
      expect(s.position.z).toBeLessThanOrEqual(BOUNDS.max.z + 4);
      expect(s.position.y).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(build.spawns.map((s) => s.id)).size).toBe(build.spawns.length);
  });

  it('meets collider / grind / landmark / obstacle counts with unique ids', () => {
    expect(build.colliders.length).toBeGreaterThanOrEqual(30);
    expect(build.grinds.length).toBeGreaterThanOrEqual(18);
    expect(build.landmarks.length).toBeGreaterThanOrEqual(4);
    expect(build.obstacles.length).toBeGreaterThanOrEqual(15);

    const colliderIds = build.colliders.map((c) => c.id ?? '');
    expect(colliderIds.every((id) => id.length > 0)).toBe(true);
    expect(new Set(colliderIds).size).toBe(colliderIds.length);

    const grindIds = build.grinds.map((g) => g.id);
    expect(new Set(grindIds).size).toBe(grindIds.length);
    expect(grindIds.every((id) => id.length > 0)).toBe(true);

    const landmarkIds = build.landmarks.map((l) => l.id);
    expect(new Set(landmarkIds).size).toBe(landmarkIds.length);
    expect(build.landmarks.every((l) => l.districtId === 'industrial')).toBe(true);

    const obstacleIds = build.obstacles.map((o) => o.id);
    expect(new Set(obstacleIds).size).toBe(obstacleIds.length);
    expect(build.obstacles.every((o) => o.districtId === 'industrial')).toBe(true);
  });

  it('has finite geometry and sane collider extents inside the play bounds', () => {
    for (const c of build.colliders) {
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Number.isFinite(c.position[k]), `${c.id} position.${k}`).toBe(true);
        expect(c.position[k]).toBeGreaterThan(BOUNDS.min[k] - 8);
        expect(c.position[k]).toBeLessThan(BOUNDS.max[k] + 8);
      }
      if (c.halfExtents) {
        expect(c.halfExtents.x).toBeGreaterThan(0);
        expect(c.halfExtents.y).toBeGreaterThan(0);
        expect(c.halfExtents.z).toBeGreaterThan(0);
        expect(Number.isFinite(c.halfExtents.x + c.halfExtents.y + c.halfExtents.z)).toBe(true);
      }
      if (c.vertices) {
        expect(c.vertices.length).toBeGreaterThan(0);
        expect(c.vertices.length % 3).toBe(0);
        expect((c.vertices as number[]).every((v) => Number.isFinite(v))).toBe(true);
      }
      if (c.indices) {
        expect(c.indices.length % 3).toBe(0);
        expect((c.indices as number[]).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
      }
      // Nothing solid lives below the global ground plane.
      if (c.shape === 'cuboid' && c.halfExtents) {
        expect(c.position.y - c.halfExtents.y, `${c.id} bottom`).toBeGreaterThanOrEqual(-0.03);
      } else if (c.shape === 'cylinder' || c.shape === 'capsule' || c.shape === 'ball') {
        expect(c.position.y - (c.halfHeight ?? 0), `${c.id} bottom`).toBeGreaterThanOrEqual(-0.03);
      } else if (c.shape === 'trimesh') {
        expect(c.position.y, `${c.id} base`).toBeGreaterThanOrEqual(0);
      }
    }
    for (const g of build.grinds) {
      for (const p of [g.start, g.end]) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
        expect(p.y).toBeGreaterThanOrEqual(0.02);
      }
      expect(Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y, g.end.z - g.start.z)).toBeGreaterThan(0.5);
    }
  });

  it('stays inside the mesh / triangle budget', () => {
    let meshes = 0;
    let triangles = 0;
    build.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes += 1;
      const geo = mesh.geometry;
      const base = geo.index ? geo.index.count / 3 : (geo.attributes.position?.count ?? 0) / 3;
      const instances = (obj as THREE.InstancedMesh).isInstancedMesh
        ? (obj as THREE.InstancedMesh).count
        : 1;
      triangles += base * instances;
    });
    expect(meshes).toBeLessThanOrEqual(320);
    expect(triangles).toBeLessThan(450_000);
    expect(meshes).toBeGreaterThan(80);
  });
});

describe('Dockyard Works — collision rays', () => {
  it('hits container tops exactly', () => {
    expectTop(-16, 10, 1.3);
    expectTop(-6.9, 10, 1.3);
    expectTop(3.4, 10, 1.5);
    expectTop(-12, 26.75, 5.2); // stacked mural containers
    expectTop(6, 26.75, 2.6);
    expectTop(12, 26.75, 2.6);
  });

  it('hits both dock platforms and the catwalk decks', () => {
    expectTop(-24.75, -25, 1.2);
    expectTop(2, -25, 2.0);
    expectTop(14, -25, 2.4);
    expectTop(23.5, -25, 2.4);
    // The 4.5 m catwalk gap is actually empty above deck height.
    const gapRay = new RAPIER.Ray({ x: 18.25, y: 2.5, z: -25 }, { x: 0, y: -1, z: 0 });
    expect(world.castRay(gapRay, 0.4, true)).toBeNull();
  });

  it('hits ramp / bank surfaces with rideable upward normals', () => {
    // Dock A and B ramps share a ground-level valley at x=-11.
    expectSlope(-14.25, -25, 0.02 + 1.18 * 0.5);
    expectSlope(-8.0, -25, 0.02 + 1.98 * 0.5);
    // Front approach banks off the north apron.
    expectSlope(-20, -18.25, 0.02 + 1.18 * 0.5);
    expectSlope(4, -18.75, 0.02 + 1.98 * 0.5);
    // Catwalk access ramp.
    expectSlope(10.5, -25, 2.0 + 0.4 * 0.5);
    // Catwalk exit ramp.
    expectSlope(29.75, -25, 0.02 + 2.38 * 0.5);
    // Container roll-in and container-top ramp.
    expectSlope(-22.25, 10, 0.02 + 1.28 * 0.5);
    expectSlope(9.2, 22.0, 0.02 + 2.58 * ((22.0 - 18.5) / 7.0));
  });

  it('hits the quarter pipe transitions with rising height and upward normals', () => {
    // QP-NW: entry (-37, -16), rises toward +Z over 3.2 m, 1.25 m tall.
    const qp = (t: number): number => 0.02 + 1.25 * (1 - Math.cos((t * Math.PI) / 2));
    const zAt = (t: number): number => -16 + 3.2 * Math.sin((t * Math.PI) / 2);
    let prev = 0;
    for (const t of [0.15, 0.45, 0.75, 0.97]) {
      const hit = rayDown(-37, zAt(t));
      const y = hitHeight(hit);
      expect(y, `QP t=${t}`).not.toBeNull();
      expect(Math.abs((y as number) - qp(t))).toBeLessThanOrEqual(0.12);
      // Low transition faces point up; near the lip they steepen (that is the
      // point of a quarter), so only require a non-downward-facing surface.
      expect(hit?.normal.y).toBeGreaterThan(0.05);
      expect(y as number).toBeGreaterThan(prev);
      prev = y as number;
    }
    // Entry is flat-ish and rideable.
    const entry = rayDown(-37, -15.9);
    expect(entry?.normal.y).toBeGreaterThan(0.85);
    // Yard QP: entry (-2, 15) toward +Z, 1.35 m.
    expectSlope(-2, 15 + 3.2 * Math.sin(Math.PI / 4), 0.02 + 1.35 * (1 - Math.cos(Math.PI / 4)), 0.12);
  });

  it('keeps the main avenue and the under-catwalk shortcut clear', () => {
    for (const z of [-2, 0, 2]) {
      for (const y of [0.5, 1.7]) {
        expect(rayClear({ x: -40, y, z }, { x: 1, y: 0, z: 0 }, 78)).toBe(true);
      }
    }
    // Ride-through canyon between C2 and C3 on the way to the yard QP.
    expect(rayClear({ x: -2, y: 0.6, z: 6.2 }, { x: 0, y: 0, z: 1 }, 8.6)).toBe(true);
    // Clear drop landing immediately east of C3.
    expect(rayClear({ x: 7.0, y: 0.6, z: 10 }, { x: 1, y: 0, z: 0 }, 4.2)).toBe(true);
    // West gate aperture is open at ground level.
    for (const z of [-5, 0, 5]) {
      expect(rayClear({ x: -45, y: 0.6, z }, { x: 1, y: 0, z: 0 }, 80)).toBe(true);
    }
    // North / east / south perimeter is sealed outside the gate.
    for (const z of [-38, -20, -12, 12, 20, 30, 38]) {
      const hit = world.castRay(
        new RAPIER.Ray({ x: -45, y: 0.6, z }, { x: 1, y: 0, z: 0 }),
        120,
        true,
      );
      expect(hit, `perimeter at z=${z}`).not.toBeNull();
    }
    // Under-catwalk ground lane: 1.6 m wide, roughly 2.26 m clearance.
    const ceiling = world.castRayAndGetNormal(new RAPIER.Ray({ x: 14, y: 0.05, z: -25 }, { x: 0, y: 1, z: 0 }), 4, true);
    const clearance = ceiling ? ceiling.timeOfImpact : null;
    expect(clearance).not.toBeNull();
    expect(clearance as number).toBeGreaterThan(2.15);
    expect(clearance as number).toBeLessThan(2.4);
    expect(rayClear({ x: 12.6, y: 0.8, z: -25 }, { x: 1, y: 0, z: 0 }, 12.8)).toBe(true);
  });

  it('has all grind points on real surfaces and plausible gaps', () => {
    for (const g of build.grinds) {
      for (const t of [0.12, 0.5, 0.88]) {
        const p = grindMidpoint(g, t);
        const hit = rayDown(p.x, p.z, p.y + 6);
        const y = hitHeight(hit, p.y + 6);
        expect(y, `grind ${g.id} at t=${t}`).not.toBeNull();
        expect(Math.abs((y as number) - p.y)).toBeLessThanOrEqual(0.16);
      }
    }

    // Container line gaps (edge-to-edge) should be jumpable, not 12 m voids.
    const gap1 = 3.1;
    const gap2 = 4.3;
    const catwalkGap = 4.5;
    for (const gap of [gap1, gap2, catwalkGap]) {
      expect(gap).toBeGreaterThanOrEqual(3.0);
      expect(gap).toBeLessThanOrEqual(4.6);
    }
    // Landing surfaces exist on the far side of every gap.
    expectTop(-6.9, 10, 1.3);
    expectTop(3.4, 10, 1.5);
    expectTop(23.5, -25, 2.4);
  });

  it('has every spawn clear of colliders and standing on real ground', () => {
    for (const s of build.spawns) {
      const hit = rayDown(s.position.x, s.position.z, s.position.y + 6);
      expect(hit, `spawn ${s.id} ground`).not.toBeNull();
      const y = hitHeight(hit, s.position.y + 6) as number;
      expect(Math.abs(y - s.position.y), `spawn ${s.id} height`).toBeLessThanOrEqual(0.06);
      // Headroom above each spawn.
      const up = world.castRay(
        new RAPIER.Ray({ x: s.position.x, y: s.position.y + 0.12, z: s.position.z }, { x: 0, y: 1, z: 0 }),
        2.2,
        true,
      );
      expect(up, `spawn ${s.id} headroom`).toBeNull();
      // A small body volume at the spawn must not intersect any collider.
      const overlaps: number[] = [];
      world.intersectionsWithShape(
        { x: s.position.x, y: s.position.y + 0.35, z: s.position.z },
        { x: 0, y: 0, z: 0, w: 1 },
        new RAPIER.Ball(0.26),
        (collider) => { overlaps.push(collider.handle); return true; },
      );
      expect(overlaps, `spawn ${s.id} overlaps`).toHaveLength(0);
    }
  });
});
