import { beforeAll, describe, expect, it } from 'vitest';
import { buildWorld, type WorldRuntime } from '../src/world/World';
import { RapierPhysics } from '../src/physics/RapierPhysics';
import { buildChallengeDefinitions } from '../src/challenges/definitions';
import { SkateController } from '../src/movement/SkateController';
import { EventBus } from '../src/core/EventBus';
import { emptyInputSnapshot, type ActionName, type ChallengeDefinition, type InputSnapshot, type Vec3 } from '../src/contracts';
import { PHYSICS } from '../src/config/tuning';

/**
 * Orchestrator-owned integration checks: world assembly, spawn/grind sanity and
 * challenge marker reachability against the real Rapier collision world.
 */
describe('World integration (assembled city)', () => {
  let world: WorldRuntime;
  let physics: RapierPhysics;

  beforeAll(async () => {
    world = buildWorld();
    physics = new RapierPhysics();
    await physics.init();
    physics.addColliders(world.colliders);
  });

  const groundAt = (x: number, z: number, fromY = 12): { y: number; surface: string; id: string } | null => {
    const hit = physics.raycast({ x, y: fromY, z }, { x: 0, y: -1, z: 0 }, fromY + 6, undefined, true);
    return hit ? { y: hit.point.y, surface: hit.surface, id: hit.colliderId } : null;
  };

  it('assembles all five districts with unique ids and sane counts', () => {
    expect(world.districts.size).toBe(5);
    expect(world.colliders.length).toBeGreaterThan(500);
    expect(world.grinds.length).toBeGreaterThan(80);
    const ids = new Set(world.colliders.map((c) => c.id));
    expect(ids.size).toBe(world.colliders.length);
    for (const c of world.colliders) {
      expect(Number.isFinite(c.position.x + c.position.y + c.position.z)).toBe(true);
    }
  });

  it('has clear, grounded spawns in every district', () => {
    expect(world.mainSpawn.position.x).toBeCloseTo(0, 1);
    expect(world.mainSpawn.position.z).toBeCloseTo(24, 1);
    const issues: string[] = [];
    for (const s of world.spawns) {
      const g = groundAt(s.position.x, s.position.z, s.position.y + 6);
      if (!g) {
        issues.push(`${s.id}: no ground`);
        continue;
      }
      if (Math.abs(g.y - s.position.y) > 0.6) issues.push(`${s.id}: spawn y ${s.position.y.toFixed(2)} ground ${g.y.toFixed(2)}`);
      const blocked = physics.overlapSphere({ x: s.position.x, y: g.y + 1.0, z: s.position.z }, 0.32);
      if (blocked) issues.push(`${s.id}: blocked at chest height`);
    }
    expect(issues).toEqual([]);
  });

  it('has every grind target sitting on visible/collidable geometry', () => {
    const issues: string[] = [];
    for (const g of world.grinds) {
      const mid = {
        x: (g.start.x + g.end.x) / 2,
        y: (g.start.y + g.end.y) / 2,
        z: (g.start.z + g.end.z) / 2,
      };
      const hit = physics.raycast({ x: mid.x, y: mid.y + 1.2, z: mid.z }, { x: 0, y: -1, z: 0 }, 2.2, undefined, true);
      if (!hit) {
        issues.push(`${g.id}: no hit below midpoint (${mid.x.toFixed(1)}, ${mid.y.toFixed(2)}, ${mid.z.toFixed(1)})`);
        continue;
      }
      // The grind line should be at or slightly above the physical surface.
      const delta = mid.y - hit.point.y;
      if (delta < -0.08 || delta > 0.55) {
        issues.push(`${g.id}: line y ${mid.y.toFixed(2)} vs surface ${hit.point.y.toFixed(2)} (Δ${delta.toFixed(2)})`);
      }
    }
    expect(issues).toEqual([]);
  });

  it('challenge start poses are clear and grounded', () => {
    const defs = buildChallengeDefinitions();
    const issues: string[] = [];
    for (const d of defs) {
      if (!d.start) continue;
      const { x, y, z } = d.start.position;
      const g = groundAt(x, z, y + 6);
      if (!g) {
        issues.push(`${d.id}: no ground at start`);
        continue;
      }
      if (Math.abs(g.y - y) > 0.8) issues.push(`${d.id}: start y ${y.toFixed(2)} ground ${g.y.toFixed(2)}`);
      const blocked = physics.overlapSphere({ x, y: g.y + 1.0, z }, 0.32);
      if (blocked) issues.push(`${d.id}: start blocked at chest height`);
    }
    expect(issues).toEqual([]);
  });

  it('challenge checkpoints, collectibles and zones are reachable', () => {
    const defs = buildChallengeDefinitions();
    const issues: string[] = [];
    const checkPoint = (cid: string, p: Readonly<Vec3>, kind: 'checkpoint' | 'collectible' | 'zone', tolY: number) => {
      const g = groundAt(p.x, p.z, p.y + 8);
      if (!g) {
        issues.push(`${cid} ${kind}: no ground`);
        return;
      }
      if (Math.abs(g.y - p.y) > tolY) issues.push(`${cid} ${kind}: y ${p.y.toFixed(2)} ground ${g.y.toFixed(2)}`);
      // Chest-height clearance around the point (radius generous enough for gates but catches inside-wall spots).
      const playerY = Math.max(g.y + 0.6, p.y + 0.2);
      if (physics.overlapSphere({ x: p.x, y: playerY, z: p.z }, 0.42)) {
        issues.push(`${cid} ${kind}: blocked near (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) ground ${g.y.toFixed(2)}`);
      }
    };
    for (const d of defs) {
      for (const c of d.checkpoints ?? []) checkPoint(d.id, c.position, 'checkpoint', 2.6);
      for (const c of d.collectibles ?? []) checkPoint(d.id, c.position, 'collectible', 1.6);
      if (d.zone) checkPoint(d.id, d.zone.center, 'zone', 2.0);
    }
    expect(issues).toEqual([]);
  });

  it('challenge gaps arm and land on real surfaces close to their authored heights', () => {
    const defs = buildChallengeDefinitions();
    const issues: string[] = [];
    for (const d of defs) {
      if (!d.gap) continue;
      for (const [label, p] of [['from', d.gap.from], ['to', d.gap.to]] as const) {
        const g = groundAt(p.x, p.z, p.y + 8);
        if (!g) {
          issues.push(`${d.id} gap.${label}: no ground at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
          continue;
        }
        if (Math.abs(g.y - p.y) > 1.25) {
          issues.push(
            `${(d as ChallengeDefinition).id} gap.${label}: authored y ${p.y.toFixed(2)} but surface at ${g.y.toFixed(2)} (${g.id})`,
          );
        }
      }
    }
    expect(issues).toEqual([]);
  });

  it('every challenge start is stationary without input and rolls out cleanly when pushing', () => {
    const defs = buildChallengeDefinitions();
    const controller = new SkateController({ physics, events: new EventBus() });
    const issues: string[] = [];
    const makeInput = (push: boolean): InputSnapshot => {
      const snap = emptyInputSnapshot(0, 0);
      if (push) {
        (snap.actions as Record<string, boolean>).push = true;
        snap.pushAxis = 1;
      }
      return snap;
    };
    const simulate = (spawn: NonNullable<ChallengeDefinition['start']>, ticks: number, push: boolean) => {
      controller.setGrinds(world.grinds);
      controller.reset(spawn, { emit: false });
      const input = makeInput(push);
      let time = 0;
      for (let i = 0; i < ticks; i++) {
        controller.step(PHYSICS.fixedDt, input, { time, tick: i });
        time += PHYSICS.fixedDt;
      }
      return controller.getState();
    };
    for (const d of defs) {
      if (!d.start) continue;
      const rest = simulate(d.start, Math.round(0.75 / PHYSICS.fixedDt), false);
      const restDist = Math.hypot(rest.position.x - d.start.position.x, rest.position.z - d.start.position.z);
      if (restDist > 0.45 || rest.speed > 0.4 || rest.mode === 'bail' || rest.mode === 'air') {
        issues.push(`${d.id}: rolls at rest (moved ${restDist.toFixed(2)}m, speed ${rest.speed.toFixed(2)}, mode ${rest.mode})`);
      }
      const pushed = simulate(d.start, Math.round(1.2 / PHYSICS.fixedDt), true);
      const moved = Math.hypot(pushed.position.x - d.start.position.x, pushed.position.z - d.start.position.z);
      if (moved < 1.6 || pushed.speed < 2.2 || pushed.mode === 'bail') {
        issues.push(`${d.id}: push rollout weak (moved ${moved.toFixed(2)}m, speed ${pushed.speed.toFixed(2)}, mode ${pushed.mode}, pos ${JSON.stringify(pushed.position)})`);
      }
    }
    expect(issues).toEqual([]);
  });

  it('gap trigger discs do not overlap (no flat-ground bypass)', () => {
    const defs = buildChallengeDefinitions();
    const issues: string[] = [];
    for (const d of defs) {
      if (!d.gap) continue;
      const dist = Math.hypot(d.gap.to.x - d.gap.from.x, d.gap.to.z - d.gap.from.z);
      if (2 * d.gap.radius >= dist - 0.3) {
        issues.push(`${d.id}: radius ${d.gap.radius} overlaps (distance ${dist.toFixed(2)})`);
      }
    }
    expect(issues).toEqual([]);
  });

  it('marks districts visited/fast-travel usable and every district has >= 3 spawns', () => {
    for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront'] as const) {
      const spawn = world.getFastTravelSpawn(id);
      const g = groundAt(spawn.position.x, spawn.position.z, spawn.position.y + 6);
      expect(g, `${id} fast travel ground`).not.toBeNull();
      expect(world.spawns.filter((s) => s.districtId === id).length).toBeGreaterThanOrEqual(3);
    }
  });
});
