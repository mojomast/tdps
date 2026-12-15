import { describe, expect, it } from 'vitest';
import { buildChallengeDefinitions } from '../src/challenges/definitions';
import { TrickEngine } from '../src/tricks/TrickEngine';
import { DISTRICTS } from '../src/config/districts';

/**
 * Gameplay QA — static catalogue invariants.
 *
 * Runtime gameplay checks live in e2e/qa-gameplay.spec.ts and
 * e2e/qa-gameplay-findings.spec.ts (real browser, debug harness). This file
 * keeps the challenge graph internally consistent so the browser suite can
 * rely on prerequisites/unlocks and trick-id targets existing.
 */
describe('Gameplay QA — challenge catalogue invariants', () => {
  const defs = buildChallengeDefinitions();
  const ids = new Set(defs.map((d) => d.id));

  it('has >= 22 unique challenges spread across all five districts with one kind each', () => {
    expect(defs.length).toBeGreaterThanOrEqual(22);
    expect(ids.size).toBe(defs.length);
    const districtIds = DISTRICTS.map((d) => d.id);
    for (const district of districtIds) {
      const count = defs.filter((d) => d.districtId === district).length;
      expect(count, `challenges in ${district}`).toBeGreaterThanOrEqual(4);
    }
    const validKinds = new Set(['score', 'grind', 'combo', 'gap', 'line', 'race', 'precision', 'collectible', 'explore', 'manual', 'trick']);
    for (const d of defs) {
      expect(validKinds.has(d.kind), `${d.id} kind ${d.kind}`).toBe(true);
      expect(d.xp, `${d.id} xp`).toBeGreaterThan(0);
      expect(d.target, `${d.id} target`).toBeGreaterThan(0);
      if (d.timeLimit !== undefined) expect(d.timeLimit, `${d.id} time limit`).toBeGreaterThan(10);
    }
  });

  it('prerequisite graph references only real challenges, never self, and is acyclic', () => {
    const byId = new Map(defs.map((d) => [d.id, d]));
    for (const d of defs) {
      for (const req of d.requires ?? []) {
        expect(ids.has(req), `${d.id} requires unknown ${req}`).toBe(true);
        expect(req, `${d.id} requires itself`).not.toBe(d.id);
      }
    }
    // DFS cycle detection
    const state = new Map<string, 0 | 1 | 2>();
    const visit = (id: string, trail: string[]): void => {
      const s = state.get(id) ?? 0;
      if (s === 1) throw new Error(`prerequisite cycle: ${[...trail, id].join(' -> ')}`);
      if (s === 2) return;
      state.set(id, 1);
      for (const req of byId.get(id)?.requires ?? []) visit(req, [...trail, id]);
      state.set(id, 2);
    };
    for (const d of defs) visit(d.id, []);
    // The first challenge in every district must be immediately playable.
    for (const district of DISTRICTS.map((d) => d.id)) {
      const first = defs.find((d) => d.districtId === district && d.difficulty === 1 && !(d.requires?.length));
      expect(first, `${district} has an entry-level challenge`).toBeTruthy();
    }
  });

  it('trick challenges reference real trick definitions and carry a time limit', () => {
    const engine = new TrickEngine();
    const trickIds = new Set(engine.getDefinitions().map((t) => t.id));
    for (const d of defs) {
      if (d.kind !== 'trick') continue;
      expect(d.trickId, `${d.id} trickId`).toBeTruthy();
      expect(trickIds.has(d.trickId!), `${d.id} references trick ${d.trickId}`).toBe(true);
      expect(d.timeLimit, `${d.id} time limit`).toBeGreaterThan(0);
    }
    // Known trick challenges currently shipped.
    expect(defs.find((d) => d.id === 'park-kickflip-tide')?.trickId).toBe('kickflip');
    expect(defs.find((d) => d.id === 'industrial-rust-belt-tre')?.trickId).toBe('360-flip');
  });

  it('every challenge with world markers carries the data its kind needs', () => {
    for (const d of defs) {
      if (d.kind === 'gap') {
        expect(d.gap, `${d.id} gap data`).toBeTruthy();
        expect(d.gap!.radius, `${d.id} gap radius`).toBeGreaterThan(1);
        expect(d.gap!.minAirTime, `${d.id} gap minAirTime`).toBeGreaterThan(0.1);
        const dist = Math.hypot(d.gap!.to.x - d.gap!.from.x, d.gap!.to.z - d.gap!.from.z);
        expect(dist, `${d.id} gap spans some distance`).toBeGreaterThan(1.5);
      }
      if (d.kind === 'collectible') {
        expect(d.collectibles?.length ?? 0, `${d.id} collectibles`).toBeGreaterThanOrEqual(d.target);
      }
      if (d.kind === 'line' || d.kind === 'race') {
        expect(d.checkpoints?.length ?? 0, `${d.id} checkpoints`).toBeGreaterThanOrEqual(d.target);
        for (const cp of d.checkpoints ?? []) expect(cp.radius, `${d.id} cp radius`).toBeGreaterThan(1.5);
      }
      if (d.kind === 'explore') {
        expect(d.checkpoints?.length ?? 0, `${d.id} explore zones`).toBeGreaterThanOrEqual(d.target);
      }
      if (d.kind === 'precision') {
        expect(d.zone, `${d.id} zone`).toBeTruthy();
        expect(d.zone!.radius, `${d.id} zone radius`).toBeGreaterThan(1);
      }
      if (d.kind === 'grind' || d.kind === 'manual' || d.kind === 'trick' || d.kind === 'score' || d.kind === 'combo') {
        expect(d.start, `${d.id} start pose`).toBeTruthy();
      }
      if (d.start) {
        expect(d.start.districtId, `${d.id} start district`).toBe(d.districtId);
        expect(Number.isFinite(d.start.position.x + d.start.position.y + d.start.position.z + d.start.yaw), `${d.id} finite start`).toBe(true);
      }
    }
  });
});
