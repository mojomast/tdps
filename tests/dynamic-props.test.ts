import { describe, expect, it } from 'vitest';
import { DynamicProps, defaultStreetPropSpecs, RapierPhysics } from '../src/physics';
import { buildWorld } from '../src/world/World';
import type { PlayerState } from '../src/contracts';

function skater(x: number, z: number, vx: number, vz: number, mode: PlayerState['mode'] = 'ground'): PlayerState {
  return {
    position: { x, y: 0, z },
    velocity: { x: vx, y: 0, z: vz },
    yaw: 0,
    mode,
  } as unknown as PlayerState;
}

async function flatPhysics(): Promise<RapierPhysics> {
  const physics = new RapierPhysics();
  await physics.init();
  physics.addCollider({
    id: 'test-ground',
    shape: 'cuboid',
    surface: 'concrete',
    position: { x: 0, y: -0.5, z: 0 },
    halfExtents: { x: 80, y: 0.5, z: 80 },
    tag: 'ground',
  });
  return physics;
}

describe('DynamicProps — emergent street-prop physics', () => {
  it('spawns authored cone/can/box bodies with instanced rendering and neutral rest state', async () => {
    const physics = await flatPhysics();
    const hits: string[] = [];
    const props = new DynamicProps({
      physics,
      specs: [
        { kind: 'cone', x: 0, z: 0 },
        { kind: 'can', x: 1.5, z: 0 },
        { kind: 'box', x: -1.5, z: 0 },
      ],
      onHit: (h) => hits.push(h.kind),
    });
    expect(props.count).toBe(3);
    expect(props.group.children.length).toBe(3); // one InstancedMesh per kind
    const snaps = props.getSnapshots();
    expect(snaps.map((s) => s.kind).sort()).toEqual(['box', 'can', 'cone']);
    for (const s of snaps) {
      expect(s.awake).toBe(false);
      expect(s.position.y).toBeGreaterThan(0);
      expect(Number.isFinite(s.position.x)).toBe(true);
      expect(Number.isFinite(s.quaternion.w)).toBe(true);
    }
    expect(hits).toEqual([]);
    props.dispose();
    physics.dispose();
  });

  it('a skater plowing through a cone launches it with momentum, spin, pop and a hit callback', async () => {
    const physics = await flatPhysics();
    const hits: Array<{ kind: string; speed: number }> = [];
    const props = new DynamicProps({
      physics,
      specs: [{ kind: 'cone', x: 0, z: 0 }],
      onHit: (h) => hits.push({ kind: h.kind, speed: h.speed }),
    });
    const skaterState = skater(0, -0.55, 0, 8);
    props.step(1 / 120, skaterState);
    const moved = props.getSnapshots()[0];
    expect(moved.awake).toBe(true);
    expect(moved.velocity.z).toBeGreaterThan(4);
    expect(moved.velocity.y).toBeGreaterThan(0.5);
    expect(moved.position.y).toBeGreaterThan(0.28);
    expect(hits.length).toBe(1);
    expect(hits[0].kind).toBe('cone');
    expect(hits[0].speed).toBeCloseTo(8, 5);

    // Let it tumble and settle with the skater far away.
    const far = skater(30, 30, 0, 0);
    for (let i = 0; i < 600; i++) props.step(1 / 120, far);
    const rest = props.getSnapshots()[0];
    expect(rest.awake).toBe(false);
    expect(Number.isFinite(rest.position.x)).toBe(true);
    expect(Number.isFinite(rest.position.y)).toBe(true);
    expect(rest.position.z).toBeGreaterThan(0.5);
    expect(rest.position.y).toBeGreaterThanOrEqual(0.15);
    expect(rest.position.y).toBeLessThan(0.5);
    const qLen = Math.hypot(rest.quaternion.x, rest.quaternion.y, rest.quaternion.z, rest.quaternion.w);
    expect(qLen).toBeCloseTo(1, 4);
    expect(rest.velocity.x).toBe(0);
    expect(rest.velocity.z).toBe(0);
    props.dispose();
    physics.dispose();
  });

  it('is deterministic and knocks a neighbouring can when a cone is shoved into it', async () => {
    const physics = await flatPhysics();
    const make = () =>
      new DynamicProps({
        physics,
        specs: [
          { kind: 'cone', x: 0, z: 0 },
          { kind: 'can', x: 0, z: 0.2 },
          { kind: 'box', x: 8, z: 8 },
        ],
      });
    const run = (props: DynamicProps): void => {
      props.step(1 / 120, skater(0, -0.55, 0, 8));
      const far = skater(30, 30, 0, 0);
      for (let i = 0; i < 90; i++) props.step(1 / 120, far);
    };
    const a = make();
    const b = make();
    run(a);
    run(b);
    const sa = a.getSnapshots();
    const sb = b.getSnapshots();
    // Deterministic bit-for-bit across runs.
    expect(sa).toEqual(sb);
    // Cone hit the can: can woke up and picked up forward velocity / displacement.
    const can = sa.find((s) => s.kind === 'can')!;
    expect(can.awake).toBe(true);
    expect(Math.hypot(can.velocity.x, can.velocity.z)).toBeGreaterThan(0.3);
    expect(can.position.z).toBeGreaterThan(0.25);
    // Box far away stayed asleep and untouched.
    const box = sa.find((s) => s.kind === 'box')!;
    expect(box.awake).toBe(false);
    a.dispose();
    b.dispose();
    physics.dispose();
  });

  it('cans fly further than heavy boxes under the same hit', async () => {
    const physics = await flatPhysics();
    const hits: string[] = [];
    const props = new DynamicProps({
      physics,
      specs: [
        { kind: 'can', x: 0, z: 0 },
        { kind: 'box', x: 2, z: 0 },
      ],
      onHit: (h) => hits.push(h.kind),
    });
    props.step(1 / 120, skater(0, -0.4, 0, 8));
    props.step(1 / 120, skater(2, -0.4, 0, 8));
    const [can, box] = props.getSnapshots();
    expect(hits).toContain('can');
    expect(hits).toContain('box');
    expect(Math.hypot(can.velocity.x, can.velocity.z)).toBeGreaterThan(Math.hypot(box.velocity.x, box.velocity.z));
    props.dispose();
    physics.dispose();
  });

  it('validates the default city placements against the real static world', async () => {
    const world = buildWorld();
    const physics = new RapierPhysics();
    await physics.init();
    physics.addColliders(world.colliders);
    const specs = defaultStreetPropSpecs();
    expect(specs.length).toBeGreaterThanOrEqual(40);
    const props = new DynamicProps({ physics });
    // Most authored candidates should survive validation and cover multiple districts.
    expect(props.count).toBeGreaterThanOrEqual(24);
    const snaps = props.getSnapshots();
    for (const s of snaps) {
      expect(Number.isFinite(s.position.x)).toBe(true);
      expect(Number.isFinite(s.position.y)).toBe(true);
      expect(Number.isFinite(s.position.z)).toBe(true);
      expect(s.position.y).toBeGreaterThan(0.03);
      expect(s.position.y).toBeLessThan(0.5);
    }
    const near = (cx: number, cz: number, r: number) =>
      snaps.filter((s) => Math.hypot(s.position.x - cx, s.position.z - cz) <= r).length;
    expect(near(0, 0, 46), 'plaza props').toBeGreaterThanOrEqual(4);
    expect(near(-108, 0, 46), 'park props').toBeGreaterThanOrEqual(2);
    expect(near(108, 14, 48), 'industrial props').toBeGreaterThanOrEqual(2);
    expect(near(0, -104, 46), 'downtown props').toBeGreaterThanOrEqual(2);
    expect(near(0, 104, 48), 'waterfront props').toBeGreaterThanOrEqual(2);
    // No two center points spawn directly inside one another.
    for (let i = 0; i < snaps.length; i++) {
      for (let j = i + 1; j < snaps.length; j++) {
        const d = Math.hypot(snaps[i].position.x - snaps[j].position.x, snaps[i].position.z - snaps[j].position.z);
        expect(d).toBeGreaterThan(0.08);
      }
    }
    props.dispose();
    physics.dispose();
  });
});
