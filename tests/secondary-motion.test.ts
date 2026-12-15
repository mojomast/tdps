import { describe, expect, it } from 'vitest';
import { InertialLag3D, Spring1D, inertialOffset, springAccel } from '../src/animation/secondaryMotion';

describe('physics-based secondary motion', () => {
  it('damped spring converges to its target and settles', () => {
    const spring = new Spring1D(140, 2 * Math.sqrt(140), 0);
    for (let i = 0; i < 240; i++) spring.update(1 / 120, 0.4);
    expect(spring.value).toBeCloseTo(0.4, 3);
    expect(Math.abs(spring.velocity)).toBeLessThan(0.02);
  });

  it('underdamped spring overshoots after an impulse (follow-through) then settles', () => {
    const spring = new Spring1D(160, 6, 0);
    spring.impulse(0.8);
    let maxValue = 0;
    let minAfterPeak = 1;
    for (let i = 0; i < 360; i++) {
      spring.update(1 / 120, 0);
      maxValue = Math.max(maxValue, spring.value);
      if (i > 80) minAfterPeak = Math.min(minAfterPeak, spring.value);
    }
    expect(maxValue).toBeGreaterThan(0.03);
    expect(minAfterPeak).toBeLessThan(-0.002);
    expect(Math.abs(spring.value)).toBeLessThan(0.001);
  });

  it('clamps spring displacement between min and max and stays finite for large dt', () => {
    const spring = new Spring1D(200, 8, 0, -0.05, 0.07);
    spring.impulse(100);
    for (let i = 0; i < 20; i++) spring.update(0.5, 0);
    expect(Number.isFinite(spring.value)).toBe(true);
    expect(spring.value).toBeLessThanOrEqual(0.07 + 1e-9);
    expect(spring.value).toBeGreaterThanOrEqual(-0.05 - 1e-9);
    expect(springAccel(1, 2, 0.5, 100, 10)).toBeCloseTo(-70, 9);
  });

  it('converts acceleration into opposite inertial lag and clamps magnitude', () => {
    const [x, y, z] = inertialOffset(8, -4, -6, 0.004, 0.06);
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(0);
    expect(Math.abs(x)).toBeLessThanOrEqual(0.06 + 1e-9);
    const [hx, hy, hz] = inertialOffset(1000, 1000, 1000, 0.004, 0.05);
    expect(Math.hypot(hx, hy, hz)).toBeLessThanOrEqual(0.05 + 1e-9);
  });

  it('InertialLag3D trails toward the target, clamps its radius, and settles when the target returns to zero', () => {
    const lag = new InertialLag3D(95, 14, 0.055);
    lag.update(1 / 60, -0.04, 0, 0);
    expect(lag.x).toBeLessThan(0);
    expect(Math.abs(lag.x)).toBeLessThan(0.04);
    for (let i = 0; i < 60; i++) lag.update(1 / 60, -5, 0, 0);
    expect(Math.hypot(lag.x, lag.y, lag.z)).toBeLessThanOrEqual(0.055 + 1e-9);
    lag.reset();
    for (let i = 0; i < 120; i++) lag.update(1 / 60, 0, 0, 0);
    expect(Math.hypot(lag.x, lag.y, lag.z)).toBeLessThan(1e-4);
  });
});
