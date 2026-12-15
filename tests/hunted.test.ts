import { describe, expect, it } from 'vitest';
import type { PhysicsQuery, Vec3 } from '../src/contracts';
import { Pursuit, RUN_SECONDS, type HuntMove } from '../src/hunted/Pursuit';
import { poseRunner } from '../src/hunted/RunnerPose';
import { makeRunner } from '../src/hunted/Wardrobe';

const flat: PhysicsQuery = {
  overlapSphere: () => false,
  castSphere: () => null,
  raycast(origin, dir, length) {
    const distance = -origin.y / dir.y;
    return dir.y < 0 && distance <= length + 1e-6 ? {
      point: { x: origin.x + dir.x * distance, y: 0, z: origin.z + dir.z * distance }, normal: { x: 0, y: 1, z: 0 },
      distance, surface: 'concrete', colliderId: 'ground',
    } : null;
  },
};

function fixture() {
  const position: Vec3 = { x: 0, y: 0, z: 0 };
  const player = { position, velocity: { ...position }, yaw: 0, mode: 'ground' as const };
  const run = new Pursuit(flat, player);
  function advance(seconds: number, move?: HuntMove) {
    for (let i = 0; i < Math.round(seconds * 120); i++) run.step(1 / 120, player, i === 0 ? move : undefined);
  }
  return { run, advance, position, player };
}

describe('Hunted', () => {
  it('waits at the start, then telegraphs grabs and enforces recovery between hits', () => {
    const { run, advance } = fixture();
    advance(20);
    expect(run.time).toBe(0);
    run.started = true;
    advance(1.3);
    expect(run.agents.some(a => a.reach > 0)).toBe(true);
    expect(run.lives).toBe(3);
    advance(2);
    expect(run.lives).toBe(2);
    advance(15);
    expect(run.result).toBe('caught');
    const end = run.time;
    advance(10, 'pulse');
    expect(run.time).toBe(end);
  });

  it('a pulse interrupts a grab; a second press cannot reset the cooldown', () => {
    const { run, advance } = fixture();
    run.started = true;
    advance(1.3);
    advance(0.5, 'pulse');
    expect(run.lives).toBe(3);
    expect(run.repelled).toBe(3);
    expect(run.agents[0].reach).toBe(0);
    expect(Math.hypot(run.agents[0].x, run.agents[0].z)).toBeGreaterThan(4);
    const before = run.cooldown;
    run.recharge(2);
    advance(1, 'pulse');
    expect(run.cooldown).toBeCloseTo(before - 3);
  });

  it('the arcade blast spares pursuers behind Terry and tricks restore spent charges', () => {
    const { run, advance } = fixture();
    run.started = true;
    expect(run.shots).toBe(12);
    advance(0.1, 'shotgun');
    expect(run.repelled).toBe(2);
    expect(run.agents[2].stunned).toBe(0);
    advance(0.3, 'shotgun');
    expect(run.shots).toBe(11);
    for (let i = 0; i < 11; i++) advance(0.4, 'shotgun');
    advance(0.1, 'shotgun');
    expect(run.blast).toBeNull();
    run.rewardTrick();
    expect(run.shots).toBe(1);
    for (let i = 0; i < 15; i++) run.rewardTrick();
    expect(run.shots).toBe(12);
    expect(run.cocktails).toBe(6);
  });

  it('shows an aimed preview and lands exactly there after Terry skates away', () => {
    const { run, advance, position, player } = fixture();
    run.started = true;
    const aim = { yaw: Math.PI / 2, pitch: 0.1 };
    run.setAim(player, aim, true);
    const target = run.preview!.points.at(-1)!;
    expect(target.x).toBeCloseTo(-12.6);
    expect(run.cocktails).toBe(6);
    run.step(1 / 120, player, 'molotov', aim);
    position.z = 12;
    advance(0.2, 'molotov');
    expect(run.flight).not.toBeNull();
    expect(run.flames).toBeNull();
    advance(0.9);
    expect(run.flames?.center).toEqual(target);
    expect(run.cocktails).toBe(5);
    advance(4);
    expect(run.flames).toBeNull();
    run.rewardTrick();
    expect(run.cocktails).toBe(6);
  });

  it('uses camera heading rather than board heading for the arcade blast', () => {
    const { run, player } = fixture();
    run.started = true;
    run.step(1 / 120, player, 'shotgun', { yaw: 2.5, pitch: 0 });
    expect(run.agents[2].stunned).toBeGreaterThan(0);
    expect(run.repelled).toBe(1);
  });

  it('varies the reaction by pitch without changing who is repelled or how far', () => {
    const sample = (pitch: number) => {
      const { run, advance, player } = fixture();
      run.started = true;
      run.step(1 / 120, player, 'shotgun', { yaw: -0.36, pitch });
      const zone = run.agents[0].reaction?.zone;
      advance(0.7);
      expect(run.repelled).toBe(2);
      const positions = run.agents.map(({ x, z, stunned }) => ({ x, z, stunned }));
      advance(2);
      expect(run.agents[0].reaction).toBeNull();
      return { zone, positions };
    };
    const high = sample(0.3), middle = sample(-0.1), low = sample(-0.6);
    expect([high.zone, middle.zone, low.zone]).toEqual(['high', 'center', 'low']);
    expect(high.positions).toEqual(middle.positions);
    expect(low.positions).toEqual(middle.positions);
  });

  it('mirrors off-center reactions and clears a reused runner’s flash and twist', () => {
    const { run, advance, player } = fixture();
    const runner = makeRunner(0);
    run.started = true;
    run.step(1 / 120, player, 'shotgun', { yaw: 0, pitch: -0.1 });
    advance(0.1);
    const turns = run.agents.slice(0, 2).map(a => {
      poseRunner(runner, a, run.time, true, 8);
      expect(runner.flash.visible).toBe(true);
      expect(runner.flash.position.x * runner.torso.rotation.y).toBeGreaterThan(0);
      return runner.torso.rotation.y;
    });
    expect(turns[0]).toBeCloseTo(-turns[1]);
    poseRunner(runner, run.agents[2], run.time, true, 8);
    expect(runner.flash.visible).toBe(false);
    expect(runner.torso.rotation.y).toBe(0);
  });

  it('breaking contact cancels the grab and the run ends when the clock runs out', () => {
    const { run, advance, position } = fixture();
    run.started = true;
    advance(1.3);
    position.y = 1.25;
    advance(0.5);
    expect(run.agents[0].reach).toBe(0);
    expect(run.lives).toBe(3);
    advance(RUN_SECONDS);
    expect(run.agents.filter(a => a.active)).toHaveLength(6);
    expect(run.result).toBe('escaped');
  });
});
