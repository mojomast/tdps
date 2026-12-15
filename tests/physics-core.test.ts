import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { ColliderFilter, ColliderSpec } from '../src/contracts';
import { PhysicsDebugView } from '../src/physics/PhysicsDebug';
import { RapierPhysics } from '../src/physics/RapierPhysics';

const FLOOR: ColliderSpec = {
  id: 'floor',
  shape: 'cuboid',
  surface: 'concrete',
  position: { x: 0, y: -0.5, z: 0 },
  halfExtents: { x: 10, y: 0.5, z: 10 },
};

const RAMP: ColliderSpec = {
  id: 'ramp',
  shape: 'trimesh',
  surface: 'wood',
  position: { x: 0, y: 0, z: 0 },
  vertices: new Float32Array([0, 0, -2, 0, 0, 2, 4, 2, 2, 4, 2, -2]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  tag: 'ramp',
};

function floor(overrides: Partial<ColliderSpec> = {}): ColliderSpec {
  return { ...FLOOR, ...overrides };
}

const instances: RapierPhysics[] = [];

async function makePhysics(specs: ColliderSpec[] = []): Promise<RapierPhysics> {
  const physics = new RapierPhysics();
  instances.push(physics);
  await physics.init();
  if (specs.length > 0) physics.addColliders(specs);
  return physics;
}

afterEach(() => {
  for (const physics of instances.splice(0)) physics.dispose();
});

describe('RapierPhysics', () => {
  it('initialises the wasm world once and reports ready', async () => {
    const physics = new RapierPhysics();
    instances.push(physics);
    expect(physics.ready).toBe(false);
    await physics.init();
    expect(physics.ready).toBe(true);
    // Idempotent: a second init must not replace the world or throw.
    await physics.init();
    expect(physics.ready).toBe(true);
  });

  it('raycasts a cuboid with distance, point, normal and metadata', async () => {
    const physics = await makePhysics([floor({ tag: 'ground' })]);
    const hit = physics.raycast(
      { x: 0, y: 2, z: 0 },
      { x: 0, y: -1, z: 0 },
      10,
    );

    expect(hit).not.toBeNull();
    expect(hit?.colliderId).toBe('floor');
    expect(hit?.surface).toBe('concrete');
    expect(hit?.tag).toBe('ground');
    expect(hit?.distance).toBeCloseTo(2, 5);
    expect(hit?.point.x).toBeCloseTo(0, 5);
    expect(hit?.point.y).toBeCloseTo(0, 5);
    expect(hit?.point.z).toBeCloseTo(0, 5);
    expect(hit?.normal.x).toBeCloseTo(0, 5);
    expect(hit?.normal.y).toBeCloseTo(1, 5);
    expect(hit?.normal.z).toBeCloseTo(0, 5);

    // Directions are normalized; maxDistance is in metres.
    const normalized = physics.raycast(
      { x: 0, y: 2, z: 0 },
      { x: 0, y: -5, z: 0 },
      10,
    );
    expect(normalized?.distance).toBeCloseTo(2, 5);
    expect(
      physics.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }, 1.9),
    ).toBeNull();
    expect(
      physics.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: 1, z: 0 }, 10),
    ).toBeNull();
  });

  it('handles a ray starting inside a collider (solid and hollow)', async () => {
    const physics = await makePhysics([floor()]);
    const inside = { x: 0, y: -0.25, z: 0 };

    const solidHit = physics.raycast(
      inside,
      { x: 0, y: 1, z: 0 },
      10,
      undefined,
      true,
    );
    expect(solidHit).not.toBeNull();
    expect(solidHit?.distance).toBe(0);
    expect(solidHit?.point.x).toBeCloseTo(inside.x, 6);
    expect(solidHit?.point.y).toBeCloseTo(inside.y, 6);
    expect(solidHit?.point.z).toBeCloseTo(inside.z, 6);
    expect(
      Math.hypot(
        solidHit?.normal.x ?? 0,
        solidHit?.normal.y ?? 0,
        solidHit?.normal.z ?? 0,
      ),
    ).toBeCloseTo(1, 5);

    const hollowHit = physics.raycast(
      inside,
      { x: 0, y: 1, z: 0 },
      10,
      undefined,
      false,
    );
    expect(hollowHit).not.toBeNull();
    expect(hollowHit?.distance).toBeCloseTo(0.25, 5);
    expect(hollowHit?.normal.y).toBeCloseTo(-1, 5);
  });

  it('does not tunnel through thin geometry (30 m/s, 50 m ray)', async () => {
    const wall: ColliderSpec = {
      id: 'thin-wall',
      shape: 'cuboid',
      surface: 'metal',
      position: { x: 0, y: 1, z: 0 },
      halfExtents: { x: 0.02, y: 1, z: 4 },
      tag: 'wall',
      friction: 0.2,
      restitution: 0.1,
    };
    const physics = await makePhysics([wall]);

    const hit = physics.raycast(
      { x: -40, y: 1, z: 0 },
      { x: 1, y: 0, z: 0 },
      50,
    );
    expect(hit?.colliderId).toBe('thin-wall');
    expect(hit?.surface).toBe('metal');
    expect(hit?.distance).toBeCloseTo(39.98, 3);
    // The near face of the wall faces back toward the ray origin (-X).
    expect(hit?.normal.x).toBeCloseTo(-1, 5);

    expect(
      physics.raycast({ x: -40, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 39.9),
    ).toBeNull();
  });

  it('raycasts both triangles of a trimesh ramp with the slope normal', async () => {
    const physics = await makePhysics([RAMP]);
    const expectedNormalX = -1 / Math.sqrt(5);
    const expectedNormalY = 2 / Math.sqrt(5);

    const front = physics.raycast(
      { x: 2, y: 3, z: 1 },
      { x: 0, y: -1, z: 0 },
      10,
    );
    expect(front).not.toBeNull();
    expect(front?.colliderId).toBe('ramp');
    expect(front?.surface).toBe('wood');
    expect(front?.tag).toBe('ramp');
    expect(front?.distance).toBeCloseTo(2, 4);
    expect(front?.point.x).toBeCloseTo(2, 4);
    expect(front?.point.y).toBeCloseTo(1, 4);
    expect(front?.point.z).toBeCloseTo(1, 4);
    expect(front?.normal.x).toBeCloseTo(expectedNormalX, 4);
    expect(front?.normal.y).toBeCloseTo(expectedNormalY, 4);
    expect(front?.normal.z).toBeCloseTo(0, 4);

    const rear = physics.raycast(
      { x: 2, y: 3, z: -1 },
      { x: 0, y: -1, z: 0 },
      10,
    );
    expect(rear?.distance).toBeCloseTo(2, 4);
    expect(rear?.normal.x).toBeCloseTo(expectedNormalX, 4);
    expect(rear?.normal.y).toBeCloseTo(expectedNormalY, 4);

    expect(
      physics.raycast({ x: -2, y: 2.5, z: 1 }, { x: 1, y: 0, z: 0 }, 10),
    ).toBeNull();
    expect(
      physics.raycast({ x: 5, y: 3, z: 0 }, { x: 0, y: -1, z: 0 }, 10),
    ).toBeNull();
  });

  it('supports rotated cuboids', async () => {
    const s = Math.SQRT1_2;
    const slab: ColliderSpec = {
      id: 'slab',
      shape: 'cuboid',
      surface: 'metal',
      position: { x: 0, y: 2, z: 6 },
      // +90 degrees about Z: the thin axis now points along world X.
      rotation: { x: 0, y: 0, z: s, w: s },
      halfExtents: { x: 1, y: 0.1, z: 1 },
    };
    const physics = await makePhysics([slab]);

    const side = physics.raycast(
      { x: 5, y: 2, z: 6 },
      { x: -1, y: 0, z: 0 },
      10,
    );
    expect(side?.colliderId).toBe('slab');
    expect(side?.distance).toBeCloseTo(4.9, 4);
    expect(side?.normal.x).toBeCloseTo(1, 4);

    const top = physics.raycast(
      { x: 0, y: 5, z: 6 },
      { x: 0, y: -1, z: 0 },
      10,
    );
    expect(top?.distance).toBeCloseTo(2, 4);
    expect(top?.normal.y).toBeCloseTo(1, 4);
  });

  it('supports ball, cylinder, capsule and convex hull colliders', async () => {
    const physics = await makePhysics([
      {
        id: 'ball',
        shape: 'ball',
        surface: 'plastic',
        position: { x: 20, y: 2, z: 0 },
        radius: 1,
      },
      {
        id: 'cylinder',
        shape: 'cylinder',
        surface: 'metal',
        position: { x: 25, y: 1, z: 0 },
        radius: 1,
        halfHeight: 1,
      },
      {
        id: 'capsule',
        shape: 'capsule',
        surface: 'wood',
        position: { x: 30, y: 2, z: 0 },
        radius: 0.5,
        halfHeight: 0.5,
      },
      {
        id: 'hull',
        shape: 'convexHull',
        surface: 'concrete',
        position: { x: 10, y: 0, z: 0 },
        points: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 0, 2, 0],
      },
    ]);

    const ballHit = physics.raycast(
      { x: 20, y: 10, z: 0 },
      { x: 0, y: -1, z: 0 },
      20,
    );
    expect(ballHit?.colliderId).toBe('ball');
    expect(ballHit?.distance).toBeCloseTo(7, 4);
    expect(ballHit?.normal.y).toBeCloseTo(1, 4);

    const cylinderHit = physics.raycast(
      { x: 25, y: 10, z: 0 },
      { x: 0, y: -1, z: 0 },
      20,
    );
    expect(cylinderHit?.colliderId).toBe('cylinder');
    expect(cylinderHit?.distance).toBeCloseTo(8, 4);
    expect(cylinderHit?.normal.y).toBeCloseTo(1, 4);

    const capsuleHit = physics.raycast(
      { x: 30, y: 10, z: 0 },
      { x: 0, y: -1, z: 0 },
      20,
    );
    expect(capsuleHit?.colliderId).toBe('capsule');
    expect(capsuleHit?.distance).toBeCloseTo(7, 4);
    expect(capsuleHit?.normal.y).toBeCloseTo(1, 4);

    const hullHit = physics.raycast(
      { x: 13, y: 1, z: 0 },
      { x: -1, y: 0, z: 0 },
      10,
    );
    expect(hullHit?.colliderId).toBe('hull');
    expect(hullHit?.distance).toBeCloseTo(2.5, 3);
    expect(hullHit?.normal.x).toBeGreaterThan(0.8);
    expect(hullHit?.normal.y).toBeGreaterThan(0.4);
  });

  it('filters rays by includeTags, excludeTags, ids and predicate', async () => {
    const physics = await makePhysics([
      {
        id: 'top',
        shape: 'cuboid',
        surface: 'metal',
        position: { x: 0, y: 1.5, z: 0 },
        halfExtents: { x: 3, y: 0.25, z: 3 },
        tag: 'metal',
      },
      {
        id: 'mid',
        shape: 'cuboid',
        surface: 'wood',
        position: { x: 0, y: 0.5, z: 0 },
        halfExtents: { x: 3, y: 0.25, z: 3 },
        tag: 'wood',
      },
      floor({ id: 'ground', tag: 'ground' }),
    ]);

    const origin = { x: 0, y: 5, z: 0 };
    const down = { x: 0, y: -1, z: 0 };

    expect(physics.raycast(origin, down, 10)?.colliderId).toBe('top');

    const withoutMetal = physics.raycast(origin, down, 10, {
      excludeTags: ['metal'],
    });
    expect(withoutMetal?.colliderId).toBe('mid');
    expect(withoutMetal?.distance).toBeCloseTo(4.25, 4);

    expect(
      physics.raycast(origin, down, 10, { includeTags: ['ground'] })?.colliderId,
    ).toBe('ground');
    expect(
      physics.raycast(origin, down, 10, { includeTags: ['metal'] })?.colliderId,
    ).toBe('top');
    expect(
      physics.raycast(origin, down, 10, { includeTags: ['nope'] }),
    ).toBeNull();
    expect(
      physics.raycast(origin, down, 10, {
        excludeColliderIds: ['top', 'mid'],
      })?.colliderId,
    ).toBe('ground');

    const predicateFilter: ColliderFilter & {
      shouldHitCollider: (info: { colliderId: string }) => boolean;
    } = {
      shouldHitCollider: (info) => info.colliderId !== 'top',
    };
    expect(
      physics.raycast(origin, down, 10, predicateFilter)?.colliderId,
    ).toBe('mid');
  });

  it('sphere-casts with distance, witness point, normal and overlap handling', async () => {
    const physics = await makePhysics([
      floor({ id: 'ground', tag: 'ground' }),
      {
        id: 'wall',
        shape: 'cuboid',
        surface: 'brick',
        position: { x: 3, y: 2, z: 0 },
        halfExtents: { x: 0.5, y: 2, z: 4 },
        tag: 'wall',
      },
    ]);

    const drop = physics.castSphere(
      { x: 0, y: 3, z: 0 },
      0.25,
      { x: 0, y: -1, z: 0 },
      10,
    );
    expect(drop).not.toBeNull();
    expect(drop?.colliderId).toBe('ground');
    expect(drop?.surface).toBe('concrete');
    expect(drop?.distance).toBeCloseTo(2.75, 4);
    expect(drop?.point.y).toBeCloseTo(0, 4);
    expect(drop?.normal.y).toBeCloseTo(1, 4);
    expect(typeof drop?.handle).toBe('string');
    expect((drop?.handle ?? '').length).toBeGreaterThan(0);
    // The cast handle can be fed back as an exclusion id.
    expect(
      physics.castSphere(
        { x: 0, y: 3, z: 0 },
        0.25,
        { x: 0, y: -1, z: 0 },
        10,
        { excludeColliderIds: [drop?.handle ?? 'missing'] },
      ),
    ).toBeNull();

    const wallHit = physics.castSphere(
      { x: 0, y: 2, z: 0 },
      0.5,
      { x: 1, y: 0, z: 0 },
      10,
    );
    expect(wallHit?.colliderId).toBe('wall');
    // Wall face is at x = 2.5; a 0.5 m sphere touches it after 2.0 m of travel.
    expect(wallHit?.distance).toBeCloseTo(2, 4);
    expect(wallHit?.point.x).toBeCloseTo(2.5, 3);
    expect(wallHit?.normal.x).toBeCloseTo(-1, 4);

    const alreadyOverlapping = physics.castSphere(
      { x: 0, y: 0.1, z: 0 },
      0.5,
      { x: 0, y: -1, z: 0 },
      10,
    );
    expect(alreadyOverlapping).not.toBeNull();
    expect(alreadyOverlapping?.colliderId).toBe('ground');
    expect(alreadyOverlapping?.distance).toBe(0);

    expect(
      physics.castSphere(
        { x: 0, y: 3, z: 0 },
        0.25,
        { x: 0, y: -1, z: 0 },
        10,
        { excludeColliderIds: ['ground'] },
      ),
    ).toBeNull();
    expect(
      physics.castSphere(
        { x: 0, y: 3, z: 0 },
        0.25,
        { x: 0, y: -1, z: 0 },
        10,
        { includeTags: ['wall'] },
      ),
    ).toBeNull();
  });

  it('overlapSphere detects intersections and honours filters', async () => {
    const physics = await makePhysics([floor({ tag: 'ground' })]);

    expect(physics.overlapSphere({ x: 0, y: 0.2, z: 0 }, 0.5)).toBe(true);
    expect(physics.overlapSphere({ x: 0, y: 5, z: 0 }, 0.5)).toBe(false);
    expect(
      physics.overlapSphere({ x: 0, y: 0.2, z: 0 }, 0.5, {
        includeTags: ['ground'],
      }),
    ).toBe(true);
    expect(
      physics.overlapSphere({ x: 0, y: 0.2, z: 0 }, 0.5, {
        includeTags: ['nope'],
      }),
    ).toBe(false);
    expect(
      physics.overlapSphere({ x: 0, y: 0.2, z: 0 }, 0.5, {
        excludeColliderIds: ['floor'],
      }),
    ).toBe(false);
    expect(
      physics.overlapSphere({ x: 0, y: 0.2, z: 0 }, 0.5, {
        excludeTags: ['ground'],
      }),
    ).toBe(false);
  });

  it('updates per-collider surface metadata', async () => {
    const physics = await makePhysics([floor()]);
    const origin = { x: 0, y: 2, z: 0 };
    const down = { x: 0, y: -1, z: 0 };

    expect(physics.raycast(origin, down, 10)?.surface).toBe('concrete');
    physics.setColliderSurface('floor', 'metal');
    expect(physics.raycast(origin, down, 10)?.surface).toBe('metal');
    physics.setColliderSurface('missing', 'wood');
    expect(physics.raycast(origin, down, 10)?.surface).toBe('metal');
  });

  it('deduplicates ids, keeps metadata and generates col:<n> ids', async () => {
    const physics = await makePhysics([
      floor({ id: 'dup', surface: 'concrete' }),
      floor({ id: 'dup', surface: 'metal', position: { x: 0, y: -2, z: 0 } }),
    ]);

    expect(physics.getColliderIds()).toEqual(['dup']);
    const hit = physics.raycast(
      { x: 0, y: 3, z: 0 },
      { x: 0, y: -1, z: 0 },
      10,
    );
    // Geometry stayed at the first position; metadata came from the duplicate.
    expect(hit?.distance).toBeCloseTo(3, 4);
    expect(hit?.surface).toBe('metal');

    const spec = (x: number): ColliderSpec => ({
      shape: 'cuboid',
      surface: 'concrete',
      position: { x, y: 0, z: 0 },
      halfExtents: { x: 1, y: 0.5, z: 1 },
    });
    const id1 = physics.addCollider(spec(20));
    const id2 = physics.addCollider(spec(24));
    expect(id1).toMatch(/^col:\d+$/);
    expect(id2).toMatch(/^col:\d+$/);
    expect(id1).not.toBe(id2);

    const repeat: ColliderSpec = {
      id: 'repeat',
      shape: 'ball',
      surface: 'plastic',
      position: { x: 30, y: 1, z: 0 },
      radius: 1,
    };
    physics.addColliders([repeat, repeat]);
    physics.addColliders([repeat]);
    expect(
      physics.getColliderIds().filter((id) => id === 'repeat'),
    ).toHaveLength(1);
  });

  it('resyncs queries when colliders are added after a query', async () => {
    const physics = await makePhysics([floor()]);
    const origin = { x: 20, y: 3, z: 0 };
    const down = { x: 0, y: -1, z: 0 };

    expect(physics.raycast(origin, down, 10)).toBeNull();
    physics.addCollider({
      id: 'late',
      shape: 'cuboid',
      surface: 'tile',
      position: { x: 20, y: -0.5, z: 0 },
      halfExtents: { x: 2, y: 0.5, z: 2 },
    });
    expect(physics.raycast(origin, down, 10)?.colliderId).toBe('late');
  });

  it('ignores invalid specs and non-finite queries', async () => {
    const physics = await makePhysics();

    expect(
      physics.addCollider({
        id: 'bad-cuboid',
        shape: 'cuboid',
        surface: 'concrete',
        position: { x: 0, y: 0, z: 0 },
        halfExtents: { x: Number.NaN, y: 1, z: 1 },
      }),
    ).toBe('');
    expect(
      physics.addCollider({
        id: 'bad-trimesh',
        shape: 'trimesh',
        surface: 'concrete',
        position: { x: 0, y: 0, z: 0 },
        vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        indices: [0, 1, 9],
      }),
    ).toBe('');
    expect(
      physics.addCollider({
        id: 'bad-ball',
        shape: 'ball',
        surface: 'concrete',
        position: { x: 0, y: 0, z: 0 },
        radius: -1,
      }),
    ).toBe('');
    expect(physics.getColliderIds()).toEqual([]);

    expect(
      physics.raycast(
        { x: Number.NaN, y: 0, z: 0 },
        { x: 0, y: -1, z: 0 },
        10,
      ),
    ).toBeNull();
    expect(
      physics.raycast({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }, 10),
    ).toBeNull();
    expect(
      physics.raycast(
        { x: 0, y: 1, z: 0 },
        { x: 0, y: -1, z: 0 },
        Number.POSITIVE_INFINITY,
      ),
    ).toBeNull();
    expect(
      physics.castSphere(
        { x: 0, y: 1, z: 0 },
        Number.NaN,
        { x: 0, y: -1, z: 0 },
        10,
      ),
    ).toBeNull();
    expect(
      physics.castSphere(
        { x: 0, y: 1, z: 0 },
        0.5,
        { x: 0, y: -1, z: 0 },
        Number.POSITIVE_INFINITY,
      ),
    ).toBeNull();
    expect(
      physics.overlapSphere(
        { x: Number.NaN, y: 0, z: 0 },
        0.5,
      ),
    ).toBe(false);
    expect(
      physics.overlapSphere({ x: 0, y: 0, z: 0 }, Number.POSITIVE_INFINITY),
    ).toBe(false);
  });

  it('disposes and can be initialised again', async () => {
    const physics = new RapierPhysics();
    instances.push(physics);
    await physics.init();
    physics.addCollider(floor());
    const origin = { x: 0, y: 2, z: 0 };
    const down = { x: 0, y: -1, z: 0 };
    expect(physics.raycast(origin, down, 10)).not.toBeNull();
    expect(physics.getDebugLines()).not.toBeNull();

    physics.dispose();
    expect(physics.ready).toBe(false);
    expect(physics.getColliderIds()).toEqual([]);
    expect(physics.raycast(origin, down, 10)).toBeNull();
    expect(physics.addCollider(floor())).toBe('');

    await physics.init();
    expect(physics.ready).toBe(true);
    expect(physics.addCollider(floor())).toBe('floor');
    expect(physics.raycast(origin, down, 10)?.colliderId).toBe('floor');
  });

  it('produces finite debug line segments for cuboids and trimeshes', async () => {
    const physics = await makePhysics([floor(), RAMP]);
    const lines = physics.getDebugLines();
    expect(lines).toBeInstanceOf(Float32Array);
    expect((lines?.length ?? 0) > 0).toBe(true);
    expect((lines?.length ?? 0) % 6).toBe(0);

    const data = lines ?? new Float32Array(0);
    for (let i = 0; i < data.length; i++) {
      expect(Number.isFinite(data[i])).toBe(true);
    }
  });

  it('renders and disposes the physics debug line view', async () => {
    const physics = await makePhysics([floor(), RAMP]);
    const scene = new THREE.Scene();
    const view = new PhysicsDebugView(scene);
    expect(scene.children).toHaveLength(1);

    view.update(physics, true);
    const lineObject = scene.children.find(
      (child): child is THREE.LineSegments => child instanceof THREE.LineSegments,
    );
    expect(lineObject).toBeDefined();
    expect(lineObject?.visible).toBe(true);
    expect(lineObject?.geometry.getAttribute('position').count).toBeGreaterThan(0);

    view.update(physics, false);
    expect(lineObject?.visible).toBe(false);

    // Adding geometry invalidates the cached line buffer; the view re-uploads.
    physics.addCollider({
      id: 'extra',
      shape: 'ball',
      surface: 'plastic',
      position: { x: 40, y: 1, z: 0 },
      radius: 1,
    });
    view.update(physics, true);
    expect(lineObject?.visible).toBe(true);
    expect(lineObject?.geometry.getAttribute('position').count).toBeGreaterThan(0);

    view.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
