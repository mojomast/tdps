/**
 * GRIPTAPE — Coral Bay Boardwalk district checks.
 *
 * Structural assertions plus Rapier raycasts for the important surfaces:
 * spawns, the smooth downhill sprint, the pier funbox, and the continuous
 * ocean/pier barrier. Runs in the node vitest environment (no DOM textures).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderSpec } from '../src/contracts';
import { buildWaterfrontDistrict } from '../src/world/districts/waterfront';

const build = buildWaterfrontDistrict();

function addDistrictColliders(world: RAPIER.World, colliders: readonly ColliderSpec[]): void {
  for (const spec of colliders) {
    const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      spec.position.x,
      spec.position.y,
      spec.position.z,
    );
    if (spec.rotation) {
      desc.setRotation({
        x: spec.rotation.x,
        y: spec.rotation.y,
        z: spec.rotation.z,
        w: spec.rotation.w,
      });
    }
    const body = world.createRigidBody(desc);
    let colliderDesc: RAPIER.ColliderDesc;
    switch (spec.shape) {
      case 'cuboid': {
        const h = spec.halfExtents;
        if (!h) throw new Error(`cuboid ${spec.id ?? '?'} is missing halfExtents`);
        colliderDesc = RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z);
        break;
      }
      case 'trimesh': {
        if (!spec.vertices || !spec.indices) {
          throw new Error(`trimesh ${spec.id ?? '?'} is missing geometry`);
        }
        colliderDesc = RAPIER.ColliderDesc.trimesh(
          new Float32Array(spec.vertices),
          new Uint32Array(spec.indices),
        );
        break;
      }
      case 'cylinder': {
        if (!spec.radius || !spec.halfHeight) {
          throw new Error(`cylinder ${spec.id ?? '?'} is missing dimensions`);
        }
        colliderDesc = RAPIER.ColliderDesc.cylinder(spec.halfHeight, spec.radius);
        break;
      }
      case 'ball': {
        if (!spec.radius) throw new Error(`ball ${spec.id ?? '?'} is missing radius`);
        colliderDesc = RAPIER.ColliderDesc.ball(spec.radius);
        break;
      }
      case 'capsule': {
        if (!spec.radius || !spec.halfHeight) {
          throw new Error(`capsule ${spec.id ?? '?'} is missing dimensions`);
        }
        colliderDesc = RAPIER.ColliderDesc.capsule(spec.halfHeight, spec.radius);
        break;
      }
      case 'convexHull': {
        const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(spec.points ?? []));
        if (!hull) throw new Error(`convexHull ${spec.id ?? '?'} failed`);
        colliderDesc = hull;
        break;
      }
      default:
        throw new Error(`unsupported collider shape for ${spec.id ?? '?'}`);
    }
    world.createCollider(colliderDesc, body);
  }
}

function castDown(world: RAPIER.World, x: number, z: number, fromY = 12): number | null {
  const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, fromY + 6, true);
  return hit ? fromY - hit.timeOfImpact : null;
}

function castHorizontal(
  world: RAPIER.World,
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  maxDistance: number,
): number | null {
  const ray = new RAPIER.Ray(origin, dir);
  const hit = world.castRay(ray, maxDistance, true);
  return hit ? hit.timeOfImpact : null;
}

function propulsionSurface(z: number): number {
  const t = Math.min(1, Math.max(0, (z + 28) / 24));
  const s = t * t * (3 - 2 * t);
  return 0.02 + (2.46 - 0.02) * (1 - s);
}

describe('Coral Bay Boardwalk district', () => {
  it('returns the waterfront build contract with generous gameplay content', () => {
    expect(build.id).toBe('waterfront');
    expect(build.root).toBeInstanceOf(THREE.Group);
    expect(build.root.name).toBe('district:waterfront');
    expect(build.bounds).toEqual({
      min: { x: -46, y: -5, z: -42 },
      max: { x: 46, y: 32, z: 36 },
    });
    expect(build.colliders.length).toBeGreaterThanOrEqual(28);
    expect(build.grinds.length).toBeGreaterThanOrEqual(12);
    expect(build.spawns.length).toBeGreaterThanOrEqual(4);
    expect(build.landmarks.length).toBeGreaterThanOrEqual(4);
    expect(build.obstacles.length).toBeGreaterThanOrEqual(12);
  });

  it('has a clear main spawn at (0, 0.02, -30) facing the sunset', () => {
    const main = build.spawns.find((s) => s.id === 'waterfront:spawn');
    expect(main).toBeDefined();
    expect(main!.kind).toBe('spawn');
    expect(main!.position.x).toBeCloseTo(0, 5);
    expect(main!.position.y).toBeCloseTo(0.02, 5);
    expect(main!.position.z).toBeCloseTo(-30, 5);
    expect(Math.abs(main!.yaw - Math.PI)).toBeLessThan(1e-6);
    const checkpoints = build.spawns.filter((s) => s.kind === 'checkpoint');
    expect(checkpoints.length).toBeGreaterThanOrEqual(3);
    expect(build.spawns.some((s) => s.id === 'waterfront:spawn:downhill')).toBe(true);
    expect(build.spawns.some((s) => s.id === 'waterfront:spawn:pier')).toBe(true);
    expect(build.spawns.some((s) => s.id === 'waterfront:spawn:arcade')).toBe(true);
  });

  it('keeps finite, well-formed colliders, grinds and obstacle metadata', () => {
    for (const c of build.colliders) {
      expect(Number.isFinite(c.position.x)).toBe(true);
      expect(Number.isFinite(c.position.y)).toBe(true);
      expect(Number.isFinite(c.position.z)).toBe(true);
      expect(c.position.y).toBeGreaterThan(-6);
    }
    for (const g of build.grinds) {
      for (const p of [g.start, g.end]) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(Number.isFinite(p.z)).toBe(true);
        expect(p.y).toBeGreaterThanOrEqual(0.02);
      }
      expect(Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y, g.end.z - g.start.z)).toBeGreaterThan(1.0);
    }
    for (const o of build.obstacles) {
      expect(o.districtId).toBe('waterfront');
      expect(o.tags.length).toBeGreaterThan(0);
    }
  });

  it('includes the signature long seaside rail and a readable grind roster', () => {
    const longest = build.grinds
      .map((g) => ({
        id: g.id,
        length: Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y, g.end.z - g.start.z),
      }))
      .sort((a, b) => b.length - a.length)[0];
    expect(longest.length).toBeGreaterThanOrEqual(12);
    expect(build.grinds.some((g) => g.id.includes('seaside-handrail'))).toBe(true);
    expect(build.grinds.filter((g) => g.kind === 'rail').length).toBeGreaterThanOrEqual(6);
    expect(build.grinds.filter((g) => g.kind === 'ledge').length).toBeGreaterThanOrEqual(3);
  });

  it('stays inside the mesh / triangle budget', () => {
    let meshes = 0;
    let triangles = 0;
    build.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      meshes += 1;
      const geo = obj.geometry;
      const count = geo.index ? geo.index.count : geo.getAttribute('position').count;
      const instanced = obj instanceof THREE.InstancedMesh ? obj.count : 1;
      triangles += (count / 3) * instanced;
    });
    expect(meshes).toBeLessThanOrEqual(340);
    expect(triangles).toBeLessThan(450_000);
  });

  describe('Rapier collision geometry', () => {
    let world: RAPIER.World;

    beforeAll(async () => {
      await RAPIER.init();
      world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      addDistrictColliders(world, build.colliders);
      world.step();
    });

    afterAll(() => {
      world.free();
    });

    it('spawns are on solid ground and the main run is open', () => {
      for (const spawn of build.spawns) {
        const y = castDown(world, spawn.position.x, spawn.position.z, 12);
        expect(y).not.toBeNull();
        expect(Math.abs((y as number) - spawn.position.y)).toBeLessThan(0.06);
      }
      // Central vista from the main spawn toward the pier is clear for 30 m.
      const blocked = castHorizontal(
        world,
        { x: 0, y: 1.2, z: -29 },
        { x: 0, y: 0, z: 1 },
        30,
      );
      expect(blocked).toBeNull();
    });

    it('has a smooth downhill surface and a flush landing', () => {
      const samples = [-27, -24, -22, -18, -16, -12, -10, -7, -5];
      let previous = Number.POSITIVE_INFINITY;
      for (const z of samples) {
        const y = castDown(world, 23.5, z, 10);
        expect(y).not.toBeNull();
        const expected = propulsionSurface(z);
        expect(Math.abs((y as number) - expected)).toBeLessThan(0.08);
        expect(y as number).toBeLessThan(previous);
        previous = y as number;
      }
      // slope never exceeds the intended 30 degrees
      for (let z = -27.5; z < -4.5; z += 0.5) {
        const a = propulsionSurface(z);
        const b = propulsionSurface(z + 0.5);
        const angle = Math.atan2(Math.abs(b - a), 0.5);
        expect(angle).toBeLessThan((30 * Math.PI) / 180);
      }
      const bottom = castDown(world, 23.5, -4.1, 6);
      expect(bottom).not.toBeNull();
      expect(Math.abs((bottom as number) - 0.02)).toBeLessThan(0.03);
      const landing = castDown(world, 23.5, -2.5, 6);
      expect(landing).not.toBeNull();
      expect(Math.abs((landing as number) - 0.02)).toBeLessThan(0.03);
    });

    it('supports the pier deck and the funbox ramps/box', () => {
      const deck = castDown(world, 0, 20, 5);
      expect(deck).not.toBeNull();
      expect(Math.abs((deck as number) - 0.02)).toBeLessThan(0.03);

      const endDeck = castDown(world, 0, 34.4, 5);
      expect(endDeck).not.toBeNull();
      expect(Math.abs((endDeck as number) - 0.02)).toBeLessThan(0.03);

      const boxTop = castDown(world, 0, 25.8, 5);
      expect(boxTop).not.toBeNull();
      expect(Math.abs((boxTop as number) - 0.89)).toBeLessThan(0.03);

      const upRamp = castDown(world, 0, 23.8, 5);
      expect(upRamp).not.toBeNull();
      expect(upRamp as number).toBeGreaterThan(0.3);
      expect(upRamp as number).toBeLessThan(0.6);

      const downRamp = castDown(world, 0, 27.8, 5);
      expect(downRamp).not.toBeNull();
      expect(downRamp as number).toBeGreaterThan(0.3);
      expect(downRamp as number).toBeLessThan(0.6);
    });

    it('supports the east access bank and a clear drop-in landing', () => {
      const bankY = (z: number): number => 0.02 + (2.46 - 0.02) * Math.min(1, Math.max(0, (-z - 6) / 22));
      for (const z of [-8, -12, -16, -20, -24, -27.5]) {
        const y = castDown(world, 34, z, 8);
        expect(y).not.toBeNull();
        expect(Math.abs((y as number) - bankY(z))).toBeLessThan(0.08);
      }
      const top = castDown(world, 34, -27.9, 8);
      expect(top).not.toBeNull();
      expect(Math.abs((top as number) - 2.46)).toBeLessThan(0.06);
      const landing = castDown(world, 15.5, -32, 8);
      expect(landing).not.toBeNull();
      expect(Math.abs((landing as number) - 0.02)).toBeLessThan(0.04);
    });

    it('keeps a continuous 1.2 m+ ocean barrier around the seawall and pier', () => {
      // seawall at z=32.4, west and east of the pier
      for (const x of [-42, -30, -20, 20, 30, 42]) {
        const hit = castHorizontal(world, { x, y: 0.8, z: 30 }, { x: 0, y: 0, z: 1 }, 6);
        expect(hit).not.toBeNull();
        expect(hit as number).toBeGreaterThan(1.8);
        expect(hit as number).toBeLessThan(3.0);
      }
      // barrier is high enough at the breast wall and has a hidden safety layer
      // above the visible rail so a jump from the seaside ledge/rail cannot reach water
      for (const x of [-20, 20]) {
        expect(castHorizontal(world, { x, y: 1.25, z: 30 }, { x: 0, y: 0, z: 1 }, 6)).not.toBeNull();
        const safety = castHorizontal(world, { x, y: 1.8, z: 30 }, { x: 0, y: 0, z: 1 }, 6);
        expect(safety).not.toBeNull();
        expect(safety as number).toBeGreaterThan(2.0);
        expect(castHorizontal(world, { x, y: 4.2, z: 30 }, { x: 0, y: 0, z: 1 }, 6)).toBeNull();
      }
      // pier side railings block a walk off the deck
      expect(castHorizontal(world, { x: 0, y: 1.0, z: 20 }, { x: 1, y: 0, z: 0 }, 8)).not.toBeNull();
      expect(castHorizontal(world, { x: 0, y: 1.0, z: 20 }, { x: -1, y: 0, z: 0 }, 8)).not.toBeNull();
      // pier end railing is the final ocean stop
      const endHit = castHorizontal(world, { x: 0, y: 1.0, z: 33.5 }, { x: 0, y: 0, z: 1 }, 4);
      expect(endHit).not.toBeNull();
      expect(endHit as number).toBeLessThan(2.2);
      // there is no route around the end railing at deck level
      const cornerHit = castHorizontal(world, { x: 4.3, y: 1.0, z: 34.8 }, { x: 1, y: 0, z: 0 }, 2);
      expect(cornerHit).not.toBeNull();
      // over-water pier jump-out is caught by the tall hidden safety layer
      expect(
        castHorizontal(world, { x: 0, y: 2.0, z: 34 }, { x: 1, y: 0, z: 0 }, 6),
      ).not.toBeNull();
      expect(
        castHorizontal(world, { x: 0, y: 2.0, z: 33.2 }, { x: 0, y: 0, z: 1 }, 6),
      ).not.toBeNull();
    });

    it('marks the ocean barrier colliders explicitly for QA', () => {
      const barrier = build.colliders.filter((c) => c.tag === 'ocean-barrier');
      expect(barrier.length).toBeGreaterThanOrEqual(10);
      expect(barrier.some((c) => c.id?.includes('seawall'))).toBe(true);
      expect(barrier.some((c) => c.id?.includes('pier-end'))).toBe(true);
      const safety = build.colliders.filter((c) => c.tag === 'ocean-safety');
      expect(safety.length).toBeGreaterThanOrEqual(5);
      expect(safety.every((c) => (c.halfExtents?.y ?? 0) >= 1.9)).toBe(true);
    });
  });
});
