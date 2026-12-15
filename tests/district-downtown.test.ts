import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderSpec, DistrictBuild, GrindTarget, Vec3 } from '../src/contracts';
import { buildDowntownDistrict } from '../src/world/districts/downtown';

/**
 * Marigold Street structural + collision QA.
 * Runs in node: the district builder must not require a DOM at import/build time.
 */

const build: DistrictBuild = buildDowntownDistrict();

let world: RAPIER.World;
let rapierReady = false;

const AABB = {
  minX: -3.7,
  maxX: 3.7,
  minY: 0.2,
  maxY: 3.2,
  minZ: -30,
  maxZ: 38,
};

function colliderAabb(spec: ColliderSpec): { min: Vec3; max: Vec3 } {
  if (spec.shape === 'cuboid') {
    const h = spec.halfExtents ?? { x: 0.5, y: 0.5, z: 0.5 };
    const q = spec.rotation;
    if (!q || (Math.abs(q.x) < 1e-9 && Math.abs(q.z) < 1e-9)) {
      // Fast path for axis-aligned (or yaw-only) cuboids.
      const cos = q ? Math.abs(1 - 2 * q.y * q.y) : 1;
      const sin = q ? Math.abs(2 * q.w * q.y) : 0;
      const ex = h.x * cos + h.z * sin;
      const ez = h.x * sin + h.z * cos;
      return {
        min: { x: spec.position.x - ex, y: spec.position.y - h.y, z: spec.position.z - ez },
        max: { x: spec.position.x + ex, y: spec.position.y + h.y, z: spec.position.z + ez },
      };
    }
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(spec.position.x, spec.position.y, spec.position.z),
      new THREE.Quaternion(q.x, q.y, q.z, q.w),
      new THREE.Vector3(1, 1, 1),
    );
    const half = new THREE.Vector3(h.x, h.y, h.z);
    const aabb = new THREE.Box3();
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const p = new THREE.Vector3(half.x * sx, half.y * sy, half.z * sz).applyMatrix4(m);
          aabb.expandByPoint(p);
        }
      }
    }
    return {
      min: { x: aabb.min.x, y: aabb.min.y, z: aabb.min.z },
      max: { x: aabb.max.x, y: aabb.max.y, z: aabb.max.z },
    };
  }
  const verts = spec.vertices ?? [];
  if (verts.length < 3) {
    return {
      min: { x: spec.position.x, y: spec.position.y, z: spec.position.z },
      max: { x: spec.position.x, y: spec.position.y, z: spec.position.z },
    };
  }
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(spec.position.x, spec.position.y, spec.position.z),
    new THREE.Quaternion((spec.rotation?.x ?? 0), (spec.rotation?.y ?? 0), (spec.rotation?.z ?? 0), (spec.rotation?.w ?? 1)),
    new THREE.Vector3(1, 1, 1),
  );
  const aabb = new THREE.Box3();
  for (let i = 0; i + 2 < verts.length; i += 3) {
    aabb.expandByPoint(new THREE.Vector3(verts[i], verts[i + 1], verts[i + 2]).applyMatrix4(m));
  }
  return {
    min: { x: aabb.min.x, y: aabb.min.y, z: aabb.min.z },
    max: { x: aabb.max.x, y: aabb.max.y, z: aabb.max.z },
  };
}

function overlaps(
  a: { min: Vec3; max: Vec3 },
  b: { min: Vec3; max: Vec3 },
): boolean {
  return (
    a.min.x < b.max.x && a.max.x > b.min.x &&
    a.min.y < b.max.y && a.max.y > b.min.y &&
    a.min.z < b.max.z && a.max.z > b.min.z
  );
}

function colliderToRapier(w: RAPIER.World, spec: ColliderSpec): void {
  const rb = w.createRigidBody(
    RAPIER.RigidBodyDesc.fixed()
      .setTranslation(spec.position.x, spec.position.y, spec.position.z)
      .setRotation({
        x: spec.rotation?.x ?? 0,
        y: spec.rotation?.y ?? 0,
        z: spec.rotation?.z ?? 0,
        w: spec.rotation?.w ?? 1,
      }),
  );
  let desc: RAPIER.ColliderDesc;
  if (spec.shape === 'cuboid') {
    const h = spec.halfExtents ?? { x: 0.5, y: 0.5, z: 0.5 };
    desc = RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z);
  } else if (spec.shape === 'trimesh') {
    desc = RAPIER.ColliderDesc.trimesh(
      new Float32Array(spec.vertices ?? []),
      new Uint32Array(spec.indices ?? []),
    );
  } else if (spec.shape === 'ball') {
    desc = RAPIER.ColliderDesc.ball(spec.radius ?? 0.5);
  } else if (spec.shape === 'cylinder') {
    desc = RAPIER.ColliderDesc.cylinder(spec.halfHeight ?? 0.5, spec.radius ?? 0.5);
  } else if (spec.shape === 'capsule') {
    desc = RAPIER.ColliderDesc.capsule(spec.halfHeight ?? 0.5, spec.radius ?? 0.5);
  } else {
    desc = RAPIER.ColliderDesc.convexHull(new Float32Array(spec.points ?? [])) ?? RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
  }
  w.createCollider(desc, rb);
}

function rayDown(x: number, z: number, fromY = 40): number | null {
  const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 80, true);
  return hit ? fromY - hit.timeOfImpact : null;
}

function rayDistance(origin: Vec3, dir: Vec3, max = 60): number | null {
  const ray = new RAPIER.Ray(origin, dir);
  const hit = world.castRay(ray, max, true);
  return hit ? hit.timeOfImpact : null;
}

function meshStats(root: THREE.Object3D): { meshes: number; instanced: number; triangles: number } {
  let meshes = 0;
  let instanced = 0;
  let triangles = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshes += 1;
      const mesh = obj as THREE.Mesh;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const index = geo.getIndex();
      const count = (index ? index.count : (geo.getAttribute('position')?.count ?? 0)) / 3;
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        instanced += 1;
        triangles += count * (mesh as THREE.InstancedMesh).count;
      } else {
        triangles += count;
      }
    }
  });
  return { meshes, instanced, triangles };
}

beforeAll(async () => {
  await RAPIER.init();
  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // Match the world integrator's flat ground (top at y=0).
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(60, 0.5, 60),
    world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0)),
  );
  for (const spec of build.colliders) colliderToRapier(world, spec);
  // Rapier's query pipeline is populated on the first step; without it,
  // ray casts can miss colliders that were added after the broad phase init.
  world.step();
  rapierReady = true;
}, 30000);

describe('Marigold Street — structure', () => {
  it('is the downtown district with the required bounds and local origin', () => {
    expect(build.id).toBe('downtown');
    expect(build.root.name).toBe('district:downtown');
    expect(build.root.position.toArray()).toEqual([0, 0, 0]);
    expect(build.root.parent).toBeNull();
    expect(build.bounds).toEqual({
      min: { x: -46, y: -5, z: -46 },
      max: { x: 46, y: 36, z: 46 },
    });
  });

  it('spawns at the south gate facing the theatre', () => {
    const main = build.spawns.find((s) => s.id === 'downtown:spawn');
    expect(main).toBeDefined();
    expect(main?.kind).toBe('spawn');
    expect(main?.position).toEqual({ x: 0, y: 0, z: 32 });
    expect(main?.yaw).toBe(0);
    expect(build.spawns.length).toBeGreaterThanOrEqual(5);
    expect(build.spawns.filter((s) => s.kind === 'checkpoint').length).toBeGreaterThanOrEqual(4);
    const ids = build.spawns.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining([
      'downtown:mid',
      'downtown:alley',
      'downtown:parking',
      'downtown:north',
    ]));
  });

  it('has the required commercial-corridor content', () => {
    expect(build.colliders.length).toBeGreaterThanOrEqual(30);
    expect(build.grinds.length).toBeGreaterThanOrEqual(18);
    expect(build.obstacles.length).toBeGreaterThanOrEqual(10);
    expect(build.landmarks.length).toBeGreaterThanOrEqual(4);
    const names = build.landmarks.map((l) => l.name).join(' | ');
    expect(names).toContain('Marigold Theatre');
    expect(names).toContain('Sidewalk Radio');
    expect(names).toContain('Beacon Parking');
    expect(names).toContain('Stair Hub');
    expect(names).toContain('Alley');
    // The theatre sits at the north end, readable from spawn.
    const theatre = build.landmarks.find((l) => l.id === 'downtown:theatre-landmark');
    expect(theatre?.position.z).toBeLessThan(-30);
    // Physics/collision metadata must have unique ids.
    const grindIds = build.grinds.map((g) => g.id);
    expect(new Set(grindIds).size).toBe(grindIds.length);
    const obstacleIds = build.obstacles.map((o) => o.id);
    expect(new Set(obstacleIds).size).toBe(obstacleIds.length);
  });

  it('keeps the mesh/instancing budget in target range', () => {
    const stats = meshStats(build.root);
    expect(stats.meshes).toBeLessThanOrEqual(360);
    expect(stats.instanced).toBeGreaterThanOrEqual(10);
    expect(stats.triangles).toBeLessThan(500_000);
  });

  it('has finite geometry, rotations and grind endpoints, all above ground', () => {
    for (const c of build.colliders) {
      expect(Number.isFinite(c.position.x)).toBe(true);
      expect(Number.isFinite(c.position.y)).toBe(true);
      expect(Number.isFinite(c.position.z)).toBe(true);
      if (c.rotation) {
        const q = c.rotation;
        expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
      }
      if (c.shape === 'trimesh') {
        expect((c.indices ?? []).length % 3).toBe(0);
        expect((c.vertices ?? []).length % 3).toBe(0);
        for (const v of c.vertices ?? []) expect(Number.isFinite(v)).toBe(true);
      }
    }
    for (const g of build.grinds) {
      for (const p of [g.start, g.end]) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(Number.isFinite(p.z)).toBe(true);
        expect(p.y).toBeGreaterThanOrEqual(0.02);
      }
      expect(g.start.x !== g.end.x || g.start.z !== g.end.z).toBe(true);
    }
  });
});

describe('Marigold Street — collision & line validation', () => {
  it('builds a Rapier world from every collider', () => {
    expect(rapierReady).toBe(true);
    expect(world.colliders.len()).toBe(build.colliders.length + 1); // + test ground
  });

  it('keeps the main street clear of invisible walls and obstacles', () => {
    const corridor = {
      min: { x: AABB.minX, y: AABB.minY, z: AABB.minZ },
      max: { x: AABB.maxX, y: AABB.maxY, z: AABB.maxZ },
    };
    const blocking = build.colliders.filter((c) => {
      if (c.tag === 'speedhump') return false;
      return overlaps(colliderAabb(c), corridor);
    });
    expect(blocking.map((c) => `${c.id}:${c.tag}`)).toEqual([]);
  });

  it('keeps the spawn clear and at the global ground plane', () => {
    const spawnBox = {
      min: { x: -0.7, y: 0.08, z: 31.3 },
      max: { x: 0.7, y: 1.95, z: 32.7 },
    };
    const blockers = build.colliders.filter((c) => overlaps(colliderAabb(c), spawnBox));
    expect(blockers.map((c) => c.id)).toEqual([]);
    expect(rayDown(0, 32)).toBeCloseTo(0, 2);
  });

  it('has correct sidewalk, plaza, street and deck heights', () => {
    expect(rayDown(0, 6)).toBeCloseTo(0, 2); // main asphalt over global ground
    expect(rayDown(9, 10)).toBeCloseTo(0.14, 2); // east sidewalk
    expect(rayDown(-9, 30)).toBeCloseTo(0.14, 2); // west sidewalk
    expect(rayDown(15, -2)).toBeCloseTo(0.14, 2); // east radio plaza
    expect(rayDown(-6, 6)).toBeCloseTo(0, 2); // west main street edge
    expect(rayDown(30, 8)).toBeCloseTo(3.6, 2); // parking deck
    expect(rayDown(27, -2.3)).toBeCloseTo(3.0, 2); // annex roof
    expect(rayDown(15, -12)).toBeCloseTo(1.5, 2); // stage platform
    expect(rayDown(-16.2, -32.25)).toBeCloseTo(0.82, 2); // 4-stair porch
    expect(rayDown(0, -34, 7)).toBeCloseTo(4.85, 2); // theatre marquee canopy
    expect(rayDown(0, 10.5)).toBeCloseTo(0.16, 2); // speed table crest
  });

  it('keeps the south gate open and the bus shelter roof non-walkable', () => {
    const gate = { min: { x: -6, y: 0, z: 39 }, max: { x: 6, y: 3, z: 44 } };
    const blockers = build.colliders.filter((c) => overlaps(colliderAabb(c), gate));
    expect(blockers.map((c) => c.id)).toEqual([]);
    // "roof not floor": the shelter roof is dressing with no collider.
    expect(build.colliders.some((c) => c.id === 'downtown:shelter-roof')).toBe(false);
    expect(rayDown(9.4, -6.5, 3.0)).toBeCloseTo(0.14, 2);
  });

  it('leaves clean run-outs at the stair landings', () => {
    const stairRunout = {
      min: { x: 12.5, y: 0.2, z: -8.5 },
      max: { x: 17.5, y: 2.0, z: -2.0 },
    };
    expect(
      build.colliders.filter((c) => overlaps(colliderAabb(c), stairRunout)).map((c) => c.id),
    ).toEqual([]);
    const fourRunout = {
      min: { x: -14.1, y: 0.2, z: -33.8 },
      max: { x: -11.2, y: 2.0, z: -30.7 },
    };
    expect(
      build.colliders.filter((c) => overlaps(colliderAabb(c), fourRunout)).map((c) => c.id),
    ).toEqual([]);
  });

  it('stairs and hubba rise with correct 8/4-step geometry', () => {
    // 8-stair: top edge z=-11.5, 8 x 0.17 rise, 0.34 run.
    const top = rayDown(15, -11.6);
    const mid = rayDown(15, -10.0);
    const bottom = rayDown(15, -9.0);
    expect(top).toBeCloseTo(1.5, 2);
    expect(mid).toBeCloseTo(0.82, 2);
    expect(bottom).toBeCloseTo(0.31, 2);
    expect(top! > mid! && mid! > bottom!).toBe(true);
    // Sloped hubba top matches the 8-stair run.
    const hubbaMid = rayDown(19, -10.14);
    expect(hubbaMid).toBeGreaterThan(0.48);
    expect(hubbaMid).toBeLessThan(1.55);
    // 4-stair stoop descends east from x=-15.5.
    expect(rayDown(-15.3, -32.25)).toBeCloseTo(0.82, 2);
    expect(rayDown(-14.4, -32.25)).toBeCloseTo(0.31, 2);
    expect(rayDown(-14.1, -32.25)).toBeCloseTo(0.14, 2);
  });

  it('stage bank and parking ramp are continuous and monotonic', () => {
    const stage: number[] = [];
    for (const z of [-24.2, -23.4, -22.4, -21.4, -20.4, -19.4]) {
      const h = rayDown(15, z);
      expect(h).not.toBeNull();
      stage.push(h ?? -1);
    }
    for (let i = 1; i < stage.length; i++) {
      expect(stage[i]).toBeGreaterThan(stage[i - 1] - 0.02);
    }
    expect(stage[0]).toBeGreaterThan(0.13);
    expect(stage[stage.length - 1]).toBeGreaterThan(1.3);

    const ramp: number[] = [];
    for (const z of [15, 13, 11, 9, 7, 5, 3, 1]) {
      const h = rayDown(42.5, z);
      expect(h).not.toBeNull();
      ramp.push(h ?? -1);
    }
    for (let i = 1; i < ramp.length; i++) {
      expect(ramp[i]).toBeGreaterThan(ramp[i - 1] - 0.02);
    }
    expect(ramp[0]).toBeGreaterThan(0.1);
    expect(ramp[0]).toBeLessThan(0.5);
    expect(ramp[ramp.length - 1]).toBeGreaterThan(3.2);
    expect(ramp[ramp.length - 1]).toBeLessThan(3.7);
    // Ramp top continues seamlessly onto the landing, then the deck.
    expect(rayDown(42.5, 0.2)).toBeCloseTo(3.555, 2);
    expect(rayDown(42.5, -0.5)).toBeCloseTo(3.6, 2);
    expect(rayDown(39.5, -0.5)).toBeCloseTo(3.6, 2);
    expect(rayDown(39.5, 0.5)).toBeCloseTo(3.6, 2);
  });

  it('leaves a passable alley (>=3 m clear) and a working shortcut', () => {
    const downAlley = rayDistance({ x: -22, y: 0.62, z: 4.2 }, { x: 0, y: 0, z: -1 }, 10);
    const upAlley = rayDistance({ x: -22, y: 0.62, z: 0.2 }, { x: 0, y: 0, z: 1 }, 10);
    expect(downAlley).not.toBeNull();
    expect(upAlley).not.toBeNull();
    expect(downAlley ?? 0).toBeGreaterThanOrEqual(3.0);
    expect(upAlley ?? 0).toBeGreaterThanOrEqual(3.0);
    // Loading ledge is against the south wall; passage remains >3 m.
    const atLedge = rayDistance({ x: -17.75, y: 0.3, z: 4.2 }, { x: 0, y: 0, z: -1 }, 10);
    expect(atLedge ?? 0).toBeGreaterThanOrEqual(3.0);
    // Alley mouth is open all the way to the rear lane.
    const throughMouth = rayDistance({ x: -6, y: 0.7, z: 2.2 }, { x: -1, y: 0, z: 0 }, 40);
    expect(throughMouth ?? 0).toBeGreaterThan(20);
    // Rear lane width ~4 m.
    const rearLane = rayDistance({ x: -37.9, y: 0.7, z: 8 }, { x: 1, y: 0, z: 0 }, 6);
    expect(rearLane ?? 0).toBeGreaterThanOrEqual(3.0);
  });

  it('has the parking deck supported by visible pillars and a safe drop gap', () => {
    // West drop gap: no parapet between z≈6.8 and 11.2.
    expect(rayDown(20, 9)).toBeCloseTo(3.6, 2);
    expect(rayDown(20, 3)).toBeCloseTo(3.92, 2);
    expect(rayDown(20, 13.4)).toBeCloseTo(3.92, 2);
    // Support pillar under the deck.
    const pillarHit = rayDistance({ x: 24, y: 1.4, z: 2.0 }, { x: 0, y: 0, z: 1 }, 5);
    expect(pillarHit).not.toBeNull();
    // Under the deck is open at ground level (bays), with a pillar blocking at x=24.
    expect(rayDown(22, 8, 3.0)).toBeCloseTo(0, 2);
    // Annex roof gap: deck 3.6 -> annex roof 3.0 over a ~1.2 m horizontal gap.
    expect(rayDown(27, -0.8)).toBeCloseTo(0.0, 2); // gap floor below
    expect(rayDown(27, -1.6)).toBeCloseTo(3.0, 2);
  });

  it('has every grind endpoint on or immediately above a real surface', () => {
    for (const g of build.grinds) {
      validateGrind(g);
    }
  });
});

function validateGrind(g: GrindTarget): void {
  for (const end of [g.start, g.end]) {
    // Sample just inside the endpoint so the vertical ray hits the rail/ledge body.
    const t = 0.06;
    const x = g.start.x + (g.end.x - g.start.x) * (end === g.start ? t : 0.94);
    const z = g.start.z + (g.end.z - g.start.z) * (end === g.start ? t : 0.94);
    const y = g.start.y + (g.end.y - g.start.y) * (end === g.start ? t : 0.94);
    const hitY = rayDown(x, z, y + 0.5);
    expect(hitY, `${g.id} endpoint at ${x.toFixed(2)},${z.toFixed(2)}`).not.toBeNull();
    if (hitY !== null) {
      expect(Math.abs(hitY - y), `height mismatch for ${g.id}`).toBeLessThan(0.22);
    }
  }
}
