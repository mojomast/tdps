import { describe, expect, it } from 'vitest';
import { ActiveRagdoll, type ActiveRagdollInput } from '../src/animation/activeRagdoll';

function input(overrides: Partial<ActiveRagdollInput> = {}): ActiveRagdollInput {
  return {
    bail: 1,
    height: 0.35,
    velocity: { x: 0, y: -1, z: -8 },
    yaw: 0,
    stance: 1,
    ...overrides,
  };
}

function feed(rag: ActiveRagdoll, steps: number, overrides: Partial<ActiveRagdollInput> = {}, dt = 1 / 60): void {
  const inp = input(overrides);
  for (let i = 0; i < steps; i++) rag.update(dt, inp);
}

describe('ActiveRagdoll — procedural bail tumble', () => {
  it('stays neutral at rest and resets cleanly', () => {
    const rag = new ActiveRagdoll();
    feed(rag, 30, { bail: 0, velocity: { x: 0, y: 0, z: -6 }, height: 0 });
    const d = rag.getDebug();
    expect(d.active).toBe(false);
    expect(d.pitch).toBe(0);
    expect(d.roll).toBe(0);
    expect(d.yaw).toBe(0);
    expect(d.armFlop).toBe(0);
    expect(d.bounce).toBe(0);

    feed(rag, 20, { bail: 1 });
    expect(Math.abs(rag.rollAngle) + Math.abs(rag.pitchAngle)).toBeGreaterThan(0.1);
    rag.reset();
    const r = rag.getDebug();
    expect(r.active).toBe(false);
    expect(r.pitch).toBe(0);
    expect(r.roll).toBe(0);
    expect(r.yaw).toBe(0);
  });

  it('spins further in a fast wipeout than in a slow one and is deterministic', () => {
    const slow = new ActiveRagdoll();
    const fast = new ActiveRagdoll();
    const fastAgain = new ActiveRagdoll();
    // Compare in the first ~0.2 s (before the soft angle limits saturate).
    feed(slow, 12, { velocity: { x: 0, y: -1, z: -1.5 } });
    feed(fast, 12, { velocity: { x: 0, y: -4, z: -9 } });
    feed(fastAgain, 12, { velocity: { x: 0, y: -4, z: -9 } });
    const s = slow.getDebug();
    const f = fast.getDebug();
    const f2 = fastAgain.getDebug();
    expect(Math.abs(f.roll)).toBeGreaterThan(Math.abs(s.roll));
    expect(Math.abs(f.pitch)).toBeGreaterThan(Math.abs(s.pitch));
    expect(f).toEqual(f2);
    for (const v of [s.roll, s.pitch, s.yaw, s.armFlop, s.legFlop, s.bounce, f.roll, f.pitch]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('falls toward the side of lateral drift (velocity-driven, not random)', () => {
    const left = new ActiveRagdoll();
    const right = new ActiveRagdoll();
    // Facing -Z: right vector = +X. Drift +X => roll positive; drift -X => negative.
    feed(left, 20, { velocity: { x: -3, y: -1, z: -7 } });
    feed(right, 20, { velocity: { x: 3, y: -1, z: -7 } });
    expect(left.rollAngle).toBeLessThan(-0.08);
    expect(right.rollAngle).toBeGreaterThan(0.08);
    expect(left.yawAngle).toBeLessThan(0);
    expect(right.yawAngle).toBeGreaterThan(0);
  });

  it('detects a ground bounce and damps spin + excites limb flop', () => {
    const rag = new ActiveRagdoll();
    feed(rag, 8, { bail: 1, height: 0.1, velocity: { x: 0, y: -4.5, z: -8 } });
    const before = rag.getDebug();
    feed(rag, 1, { bail: 1, height: 0.1, velocity: { x: 0, y: 2.4, z: -8 } });
    const after = rag.getDebug();
    expect(after.bounces).toBeGreaterThan(before.bounces);
    expect(after.bounce).toBeGreaterThan(0);
    expect(Math.abs(after.armFlop)).toBeGreaterThan(0.05);
    expect(Math.abs(after.rollVel)).toBeLessThan(Math.abs(before.rollVel) + 2);
  });

  it('eases back to neutral after bail ends and keeps values finite over long runs', () => {
    const rag = new ActiveRagdoll();
    feed(rag, 40, { bail: 1, height: 0.25, velocity: { x: 1, y: -3, z: -8 } });
    expect(rag.isActive).toBe(true);
    expect(Math.abs(rag.rollAngle) + Math.abs(rag.pitchAngle)).toBeGreaterThan(0.2);
    feed(rag, 80, { bail: 0, height: 0, velocity: { x: 0, y: 0, z: 0 } });
    expect(rag.isActive).toBe(false);
    const d = rag.getDebug();
    expect(Math.abs(d.roll)).toBeLessThan(0.01);
    expect(Math.abs(d.pitch)).toBeLessThan(0.01);
    expect(Math.abs(d.yaw)).toBeLessThan(0.01);
    expect(Math.abs(d.armFlop)).toBeLessThan(0.02);
    expect(Math.abs(d.bounce)).toBeLessThan(0.02);
    for (const v of Object.values(d)) {
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('does not restart when bail blend merely stays high without a rising edge', () => {
    const rag = new ActiveRagdoll();
    feed(rag, 20, { bail: 1 });
    const first = rag.getDebug();
    // After the initial tumble is damped at ground contact, continuing to hold
    // bail=1 should not re-trigger a fresh spin.
    feed(rag, 80, { bail: 1, height: 0.05, velocity: { x: 0, y: 0, z: 0 } });
    const settled = rag.getDebug();
    expect(Math.abs(settled.rollVel)).toBeLessThan(Math.abs(first.rollVel));
    feed(rag, 20, { bail: 1, height: 0.05, velocity: { x: 0, y: 0, z: 0 } });
    const later = rag.getDebug();
    expect(Math.abs(later.roll)).toBeLessThanOrEqual(1.5 + 1e-9);
    expect(Math.abs(later.roll - settled.roll)).toBeLessThan(0.3);
  });
});
