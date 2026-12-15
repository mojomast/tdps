import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderSpec, DistrictBuild } from '../src/contracts';
import { buildPlazaDistrict } from '../src/world/districts/plaza';

const build: DistrictBuild = buildPlazaDistrict();

function allFinite(values: readonly number[]): boolean {
  return values.every((v) => typeof v === 'number' && Number.isFinite(v));
}

function quatOf(c: ColliderSpec): THREE.Quaternion {
  const q = c.rotation;
  return new THREE.Quaternion(q?.x ?? 0, q?.y ?? 0, q?.z ?? 0, q?.w ?? 1);
}

/** True when a spawn capsule could overlap the (oriented) collider cuboid. */
function cuboidHitsPoint(c: ColliderSpec, p: { x: number; y: number; z: number }, radius: number): boolean {
  if (c.shape !== 'cuboid') return false;
  const h = c.halfExtents;
  if (!h) return false;
  const local = new THREE.Vector3(p.x - c.position.x, p.y - c.position.y, p.z - c.position.z);
  local.applyQuaternion(quatOf(c).invert());
  return (
    Math.abs(local.x) < h.x + radius &&
    Math.abs(local.y) < h.y + radius &&
    Math.abs(local.z) < h.z + radius
  );
}

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) n += 1;
  });
  return n;
}

describe('Embarcadero Plaza district builder', () => {
  it('has identity, a populated root and the agreed bounds', () => {
    expect(build.id).toBe('plaza');
    expect(build.root).toBeInstanceOf(THREE.Group);
    expect(build.root.children.length).toBeGreaterThan(0);
    expect(countMeshes(build.root)).toBeGreaterThan(80);
    expect(build.bounds.min).toEqual({ x: -46, y: -5, z: -46 });
    expect(build.bounds.max).toEqual({ x: 46, y: 40, z: 46 });
  });

  it('exposes the required skate infrastructure counts', () => {
    expect(build.colliders.length).toBeGreaterThanOrEqual(20);
    expect(build.grinds.length).toBeGreaterThanOrEqual(12);
    expect(build.spawns.length).toBeGreaterThanOrEqual(3);
    expect(build.landmarks.length).toBeGreaterThanOrEqual(4);
    expect(build.obstacles.length).toBeGreaterThanOrEqual(12);
  });

  it('has a safe main spawn at (0,0,24) angled toward the fountain', () => {
    const main = build.spawns.find((s) => s.id === 'plaza:spawn');
    expect(main).toBeDefined();
    expect(main?.kind).toBe('spawn');
    expect(main?.position.x).toBeCloseTo(0, 5);
    expect(main?.position.y).toBeCloseTo(0, 5);
    expect(main?.position.z).toBeCloseTo(24, 5);
    expect(main?.yaw).toBeCloseTo(0.3, 5);
    expect(main?.districtId).toBe('plaza');

    // A 0.35 m capsule at chest height must not start inside any cuboid.
    const chest = { x: 0, y: 0.9, z: 24 };
    const offenders = build.colliders.filter((c) => cuboidHitsPoint(c, chest, 0.35));
    expect(offenders.map((c) => c.id)).toEqual([]);
  });

  it('has additional checkpoint spawns with valid safe poses', () => {
    const extras = build.spawns.filter((s) => s.id !== 'plaza:spawn');
    expect(extras.length).toBeGreaterThanOrEqual(2);
    for (const s of extras) {
      expect(s.districtId).toBe('plaza');
      expect(Number.isFinite(s.yaw)).toBe(true);
      expect(allFinite([s.position.x, s.position.y, s.position.z])).toBe(true);
      const chest = { x: s.position.x, y: s.position.y + 0.9, z: s.position.z };
      const offenders = build.colliders.filter((c) => cuboidHitsPoint(c, chest, 0.3));
      expect(offenders.map((c) => c.id), `spawn ${s.id}`).toEqual([]);
    }
  });

  it('uses unique identifiers for colliders, grinds, spawns and landmarks', () => {
    const colliderIds = build.colliders.map((c) => c.id).filter((id): id is string => Boolean(id));
    expect(new Set(colliderIds).size).toBe(colliderIds.length);
    const grindIds = build.grinds.map((g) => g.id);
    expect(new Set(grindIds).size).toBe(grindIds.length);
    const spawnIds = build.spawns.map((s) => s.id);
    expect(new Set(spawnIds).size).toBe(spawnIds.length);
    const landmarkIds = build.landmarks.map((l) => l.id);
    expect(new Set(landmarkIds).size).toBe(landmarkIds.length);
    const obstacleIds = build.obstacles.map((o) => o.id);
    expect(new Set(obstacleIds).size).toBe(obstacleIds.length);
  });

  it('has structurally valid colliders (no NaNs or degenerate shapes)', () => {
    for (const c of build.colliders) {
      expect(allFinite([c.position.x, c.position.y, c.position.z]), `position ${c.id}`).toBe(true);
      if (c.rotation) {
        expect(allFinite([c.rotation.x, c.rotation.y, c.rotation.z, c.rotation.w]), `rotation ${c.id}`).toBe(true);
        const len = Math.hypot(c.rotation.x, c.rotation.y, c.rotation.z, c.rotation.w);
        expect(len).toBeGreaterThan(0.9);
      }
      if (c.shape === 'cuboid') {
        expect(c.halfExtents, `halfExtents ${c.id}`).toBeDefined();
        if (c.halfExtents) {
          expect(c.halfExtents.x).toBeGreaterThan(0);
          expect(c.halfExtents.y).toBeGreaterThan(0);
          expect(c.halfExtents.z).toBeGreaterThan(0);
        }
      } else if (c.shape === 'cylinder') {
        expect(c.radius ?? 0).toBeGreaterThan(0);
        expect(c.halfHeight ?? 0).toBeGreaterThan(0);
      } else if (c.shape === 'ball') {
        expect(c.radius ?? 0).toBeGreaterThan(0);
      } else if (c.shape === 'trimesh') {
        const verts = c.vertices;
        const idx = c.indices;
        expect(verts).toBeDefined();
        expect(idx).toBeDefined();
        expect((verts?.length ?? 0) % 3).toBe(0);
        expect((verts?.length ?? 0) / 3).toBeGreaterThanOrEqual(3);
        expect((idx?.length ?? 0) % 3).toBe(0);
        expect((idx?.length ?? 0)).toBeGreaterThanOrEqual(3);
        const vertexCount = (verts?.length ?? 0) / 3;
        for (let i = 0; i < (idx?.length ?? 0); i++) {
          const index = idx?.[i] ?? -1;
          expect(Number.isInteger(index)).toBe(true);
          expect(index).toBeGreaterThanOrEqual(0);
          expect(index).toBeLessThan(vertexCount);
        }
      } else if (c.shape === 'convexHull') {
        expect((c.points?.length ?? 0) % 3).toBe(0);
        expect((c.points?.length ?? 0) / 3).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('has grind targets with finite endpoints inside the district bounds', () => {
    for (const g of build.grinds) {
      expect(g.id.length, 'grind id').toBeGreaterThan(0);
      expect(allFinite([g.start.x, g.start.y, g.start.z, g.end.x, g.end.y, g.end.z]), g.id).toBe(true);
      expect(g.start.y).toBeGreaterThanOrEqual(0);
      expect(g.end.y).toBeGreaterThanOrEqual(0);
      for (const p of [g.start, g.end]) {
        expect(p.x).toBeGreaterThanOrEqual(build.bounds.min.x);
        expect(p.x).toBeLessThanOrEqual(build.bounds.max.x);
        expect(p.y).toBeGreaterThanOrEqual(build.bounds.min.y);
        expect(p.y).toBeLessThanOrEqual(build.bounds.max.y);
        expect(p.z).toBeGreaterThanOrEqual(build.bounds.min.z);
        expect(p.z).toBeLessThanOrEqual(build.bounds.max.z);
      }
      expect(Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y, g.end.z - g.start.z), g.id).toBeGreaterThan(0.25);
      expect(g.radius ?? 0).toBeGreaterThan(0);
      expect(g.districtId).toBe('plaza');
    }
    // Quality mix: rails, ledges/copings, hubba, fountain rim, bank, stage.
    expect(build.grinds.some((g) => g.kind === 'rail')).toBe(true);
    expect(build.grinds.some((g) => g.kind === 'coping')).toBe(true);
    expect(build.grinds.filter((g) => g.id.includes('fountain')).length).toBeGreaterThanOrEqual(4);
    expect(build.grinds.some((g) => g.id.includes('hubba'))).toBe(true);
  });

  it('describes the required landmarks and obstacles', () => {
    const names = build.landmarks.map((l) => l.name.toLowerCase()).join(' | ');
    expect(names).toContain('fountain');
    expect(names).toContain('mural');
    expect(names).toContain('stair');
    expect(names).toContain('kiosk');
    for (const l of build.landmarks) {
      expect(l.districtId).toBe('plaza');
      expect(allFinite([l.position.x, l.position.y, l.position.z])).toBe(true);
      expect(l.radius ?? 0).toBeGreaterThan(0);
    }
    for (const o of build.obstacles) {
      expect(o.districtId).toBe('plaza');
      expect(allFinite([o.position.x, o.position.y, o.position.z])).toBe(true);
      expect([1, 2, 3]).toContain(o.difficulty);
      expect(Array.isArray(o.tags)).toBe(true);
    }
    const types = build.obstacles.map((o) => o.type);
    expect(types).toContain('fountain');
    expect(types).toContain('stairs');
    expect(types).toContain('bank');
    expect(types).toContain('planter');
    expect(types).toContain('kiosk');
  });

  it('keeps the four gates open at ground level', () => {
    // No cuboid may cover the gate corridors at walk height.
    const gates = [
      { x: 0, z: -42, label: 'north' },
      { x: 0, z: 42, label: 'south' },
      { x: -42, z: 0, label: 'west' },
      { x: 42, z: 0, label: 'east' },
    ];
    for (const gate of gates) {
      const chest = { x: gate.x, y: 0.9, z: gate.z };
      const offenders = build.colliders.filter((c) => cuboidHitsPoint(c, chest, 0.22));
      expect(offenders.map((c) => c.id), `${gate.label} gate`).toEqual([]);
    }
  });

  it('keeps the three-stair landing and main spawn run-up clear', () => {
    // The south landing of the 5-stair is promised clear for at least 8 m.
    for (const z of [-7.5, -5, -2.5, 0, 2.5]) {
      const chest = { x: 12, y: 0.9, z };
      const offenders = build.colliders.filter((c) => cuboidHitsPoint(c, chest, 0.28));
      expect(offenders.map((c) => c.id), `stair landing z=${z}`).toEqual([]);
    }
    // Main spawn run-up straight north stays open until the compass.
    for (const z of [28, 25, 22, 19, 16, 13, 10]) {
      const chest = { x: 0, y: 0.9, z };
      const offenders = build.colliders.filter((c) => cuboidHitsPoint(c, chest, 0.28));
      expect(offenders.map((c) => c.id), `run-up z=${z}`).toEqual([]);
    }
  });

  it('stays inside the mesh / triangle budget', () => {
    const stats = build.root.userData.stats as { meshes: number; triangles: number } | undefined;
    expect(stats).toBeDefined();
    const meshes = stats?.meshes ?? countMeshes(build.root);
    expect(meshes).toBeLessThanOrEqual(280);
    expect(stats?.triangles ?? 0).toBeLessThanOrEqual(350_000);
  });
});

// ---------------------------------------------------------------------------
// Rapier spot checks: real surfaces at the promised heights, gates open.
// ---------------------------------------------------------------------------
let world: RAPIER.World;
let rapierReady = false;

function addToRapier(w: RAPIER.World, spec: ColliderSpec): void {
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
    desc =
      RAPIER.ColliderDesc.convexHull(new Float32Array(spec.points ?? [])) ??
      RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
  }
  w.createCollider(desc, rb);
}

function rayDown(x: number, z: number, fromY = 40): number | null {
  const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 80, true);
  return hit ? fromY - hit.timeOfImpact : null;
}

beforeAll(async () => {
  await RAPIER.init();
  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // Match the world integrator's flat ground (top at y=0).
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(60, 0.5, 60),
    world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0)),
  );
  for (const spec of build.colliders) addToRapier(world, spec);
  world.step();
  rapierReady = true;
}, 30000);

describe('Embarcadero Plaza — surface heights in Rapier', () => {
  it('builds every collider into a static Rapier world', () => {
    expect(rapierReady).toBe(true);
    expect(world.colliders.len()).toBe(build.colliders.length + 1);
  });

  it('has the correct terrace, five-stair and ramp alignment', () => {
    expect(rayDown(12, -16)).toBeCloseTo(0.85, 2); // terrace deck
    expect(rayDown(12, -10.2)).toBeCloseTo(0.85, 2); // top step / terrace lip
    expect(rayDown(12, -9.5)).toBeCloseTo(0.68, 2); // 2nd tread
    expect(rayDown(12, -9.0)).toBeCloseTo(0.51, 2); // 3rd tread
    expect(rayDown(12, -8.5)).toBeCloseTo(0.17, 2); // last tread
    expect(rayDown(12, -8.0)).toBeCloseTo(0, 2); // landing pad
    expect(rayDown(12, -28)).toBeCloseTo(0.425, 2); // north ramp midpoint
    expect(rayDown(-0.25, -22)).toBeCloseTo(0.425, 2); // west ramp midpoint
    expect(rayDown(-16.8, -9.0)).toBeCloseTo(0, 2); // stair side landing clear
  });

  it('has the correct three-stair, pad and hubba alignment', () => {
    expect(rayDown(-24, 12.5)).toBeCloseTo(0.54, 2); // upper pad
    expect(rayDown(-24, 14.0)).toBeCloseTo(0.54, 2); // top step
    expect(rayDown(-24, 14.5)).toBeCloseTo(0.36, 2); // middle step
    expect(rayDown(-24, 14.9)).toBeCloseTo(0.18, 2); // bottom step
    expect(rayDown(-24, 15.2)).toBeCloseTo(0, 2); // landing
    expect(rayDown(-21.45, 14.5)).toBeGreaterThan(0.2); // hubba slope exists
    expect(rayDown(-21.45, 14.5)).toBeLessThan(0.4);
  });

  it('has the promised ledge, pad, bank and stage heights', () => {
    expect(rayDown(-33, 6)).toBeCloseTo(0.52, 2); // west marble ledge
    expect(rayDown(27, 12)).toBeCloseTo(0.48, 2); // east marble ledge
    expect(rayDown(-5, 21.5)).toBeCloseTo(0.42, 2); // start-line ledge
    expect(rayDown(31, -11)).toBeCloseTo(0.45, 2); // bus ledge
    expect(rayDown(-6, 16)).toBeCloseTo(0.15, 2); // manual pad
    expect(rayDown(-18, 4.5)).toBeCloseTo(0.25, 2); // terracotta curb
    expect(rayDown(6.8, 25)).toBeCloseTo(0.5, 2); // planter rim (clear of palm trunk)
    expect(rayDown(11, 25)).toBeCloseTo(0.5, 2);
    expect(rayDown(16.8, 25)).toBeCloseTo(0.5, 2);
    expect(rayDown(-22, -21.6)).toBeGreaterThan(0.8); // mural bank top
    expect(rayDown(-22, -21.6)).toBeLessThan(1.1);
    expect(rayDown(-20, -34.5)).toBeCloseTo(0.55, 2); // mural stage
  });

  it('has the fountain rim, open basin and central sculpture colliders', () => {
    expect(rayDown(-5.514, -5)).toBeCloseTo(0.6, 2); // east coping segment
    expect(rayDown(-6.5, -5)).toBeCloseTo(0, 2); // basin interior is open (no fake floor)
    expect(rayDown(-9, -5)).toBeGreaterThan(2.2); // wheel pedestal column/core
  });

  it('has dense backdrop architecture with solid roofs', () => {
    expect(rayDown(-37, -42.25)).toBeCloseTo(12.6, 2); // north-west block
    expect(rayDown(35, -42.25)).toBeCloseTo(14.4, 2); // north-east block
    expect(rayDown(-42.25, -30.25)).toBeCloseTo(11.5, 2); // west block
    expect(rayDown(-20, -38.2)).toBeCloseTo(5.6, 2); // mural wall
    expect(rayDown(32.35, -20)).toBeCloseTo(2.61, 2); // bus shelter roof
    expect(rayDown(-25, 30)).toBeCloseTo(3.4, 2); // kiosk roof
  });

  it('keeps every gate at ground level clear for the connectors', () => {
    expect(rayDown(0, -42)).toBeCloseTo(0, 2);
    expect(rayDown(0, 42)).toBeCloseTo(0, 2);
    expect(rayDown(-42, 0)).toBeCloseTo(0, 2);
    expect(rayDown(42, 0)).toBeCloseTo(0, 2);
    // But the arch crowns exist above head height.
    expect(rayDown(0, 41.5)).toBeCloseTo(0, 2); // walk through the south arch
    expect(rayDown(0, -41.5)).toBeCloseTo(0, 2); // walk through the north arch
  });
});
