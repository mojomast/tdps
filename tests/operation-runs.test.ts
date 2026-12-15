import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { EnemySnapshot } from '../src/contracts';
import { RunDeck } from '../src/operation/RunDrops';
import { bodyZones, reticleTarget } from '../src/operation/Targeting';
import { firstZoneHit } from '../src/operation/HitZones';
import { WEAPON_DEFINITIONS } from '../src/operation/catalog/weapons';

it('deals varied runs and allows every weapon except the starting one before repeats', () => {
  const start = WEAPON_DEFINITIONS[0].id;
  const deck = new RunDeck(() => 0.37);
  const seen = new Set<string>();
  for (let i = 1; i < WEAPON_DEFINITIONS.length; i++) seen.add(deck.draw(start, []).id);
  expect(seen.size).toBe(WEAPON_DEFINITIONS.length - 1);
  expect(seen.has(start)).toBe(false);
  const first = deck.draw(start, []);
  const second = deck.draw(start, [first]);
  const third = deck.draw(start, [first, second]);
  expect(new Set([first.family, second.family, third.family]).size).toBe(3);
});

it('preserves the selected zone when the third-person camera is offset from Terry', () => {
  const origin = new Vector3(0, 1.55, 0);
  const eye = new Vector3(1.27, 2.05, 3.1);
  const zones = bodyZones({ archetypeId: 'goon', position: { x: 0, y: 0, z: -7 }, yaw: Math.PI } as EnemySnapshot)!;
  const target = { id: 'test', radius: 0.6, position: { x: 0, y: 1, z: -7 }, hitZones: zones, alive: true };
  for (const [x, y, zone] of [[0, 1.8, 'head'], [0, 1.3, 'torso'], [0.46, 1.2, 'leftArm'], [-0.18, 0.42, 'rightLeg']] as const) {
    const screen = new Vector3(x, y, -7).sub(eye).normalize();
    const selection = reticleTarget(eye, screen, [target], true)!;
    const dir = new Vector3().copy(selection).sub(origin).normalize();
    expect(firstZoneHit(origin, dir, zones, 10)?.zone).toBe(zone);
  }
});
