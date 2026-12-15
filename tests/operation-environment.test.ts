/**
 * GRIPTAPE: OPERATION KICKFLIP — environment & destructibles tests (node, no DOM/WebGL).
 *
 * Covers collider geometry (garage door gap, fortress deck height/radius/fall
 * bounds), garage station helpers, garage evolution toggles, arena dressing +
 * platform colliders, destructible spawning/damage/debris/reset and disposal.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { ArenaDefinition, ColliderSpec, GarageStation, Quat, SurfaceKind, Vec3 } from '../src/contracts';
import {
  DESTRUCTIBLE_KINDS,
  DestructibleScenery,
  FORTRESS_SPAWN_Z_OFFSET,
  GARAGE_DOOR_GAP,
  GARAGE_DOOR_HEIGHT,
  GARAGE_WALL_THICKNESS,
  MAX_DESTRUCTIBLES,
  MAX_GARAGE_LEVEL,
  OperationEnvironment,
  findNearbyGarageStation,
  getFortressSpawnPosition,
  getGarageStations,
  isInsideGarage,
} from '../src/operation/environment';
import {
  FORTRESS_ARENA_CENTER,
  FORTRESS_FLOOR_Y,
  FORTRESS_RADIUS,
  GARAGE_CENTER,
  GARAGE_DOOR_Z,
  GARAGE_HALF_EXTENTS,
  GARAGE_STATION_POSITIONS,
} from '../src/operation/constants';

// ---------------------------------------------------------------------------
// Test geometry helpers
// ---------------------------------------------------------------------------

const VALID_SURFACES: ReadonlySet<SurfaceKind> = new Set<SurfaceKind>([
  'concrete', 'asphalt', 'marble', 'wood', 'metal', 'brick', 'tile', 'plastic', 'dirt', 'coping',
]);

interface Box3Like {
  min: Vec3;
  max: Vec3;
}

function yawOf(q?: Quat): number {
  if (!q) return 0;
  return 2 * Math.atan2(q.y, q.w);
}

/** Top-surface height of a flat-topped (Y-rotated) cuboid collider. */
function topOf(c: ColliderSpec): number {
  return c.position.y + (c.halfExtents?.y ?? 0);
}

function finiteCollider(c: ColliderSpec): boolean {
  if (!c || c.shape !== 'cuboid') return false;
  if (!VALID_SURFACES.has(c.surface)) return false;
  const he = c.halfExtents;
  if (!he || !Number.isFinite(he.x) || !Number.isFinite(he.y) || !Number.isFinite(he.z)) return false;
  if (!(he.x > 0 && he.y > 0 && he.z > 0)) return false;
  for (const v of [c.position.x, c.position.y, c.position.z]) if (!Number.isFinite(v)) return false;
  if (c.rotation) {
    const r = c.rotation;
    if (![r.x, r.y, r.z, r.w].every(Number.isFinite)) return false;
    if (Math.abs(Math.hypot(r.x, r.y, r.z, r.w) - 1) > 1e-5) return false;
  }
  return true;
}

/** True for cuboids whose top face is horizontal (rotation purely around Y or X-tilt allowed flag). */
function isFlatTopped(c: ColliderSpec): boolean {
  if (!c.rotation) return true;
  return Math.abs(c.rotation.x) < 1e-9 && Math.abs(c.rotation.z) < 1e-9;
}

/** 3D point inside a Y-rotated cuboid collider (inclusive). */
function colliderContainsPoint(c: ColliderSpec, p: Vec3, eps = 1e-6): boolean {
  const he = c.halfExtents!;
  if (p.y > c.position.y + he.y + eps || p.y < c.position.y - he.y - eps) return false;
  const yaw = yawOf(c.rotation);
  const dx = p.x - c.position.x, dz = p.z - c.position.z;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  // World → collider local for pure Y rotation: x' = dx cos - dz sin, z' = dx sin + dz cos.
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= he.x + eps && Math.abs(lz) <= he.z + eps;
}

/** Exact 2D SAT (XZ) + Y interval test between a Y-rotated collider and an axis-aligned box. */
function colliderOverlapsBox(c: ColliderSpec, box: Box3Like, eps = 1e-6): boolean {
  const he = c.halfExtents!;
  const cMinY = c.position.y - he.y, cMaxY = c.position.y + he.y;
  if (cMaxY <= box.min.y + eps || cMinY >= box.max.y - eps) return false;
  const yaw = yawOf(c.rotation);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const bcx = (box.min.x + box.max.x) / 2, bcz = (box.min.z + box.max.z) / 2;
  const bhx = (box.max.x - box.min.x) / 2, bhz = (box.max.z - box.min.z) / 2;
  const axes: Array<[number, number]> = [
    [1, 0], [0, 1],
    [cos, -sin], [sin, cos],
  ];
  for (const [ax, az] of axes) {
    const dist = Math.abs((c.position.x - bcx) * ax + (c.position.z - bcz) * az);
    const rBox = bhx * Math.abs(ax) + bhz * Math.abs(az);
    const rCol = he.x * Math.abs(cos * ax - sin * az) + he.z * Math.abs(sin * ax + cos * az);
    if (dist >= rBox + rCol - eps) return false;
  }
  return true;
}

function colliderCornersXZ(c: ColliderSpec): Array<{ x: number; z: number }> {
  const he = c.halfExtents!;
  const yaw = yawOf(c.rotation);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const out: Array<{ x: number; z: number }> = [];
  for (const lx of [-he.x, he.x]) for (const lz of [-he.z, he.z]) {
    out.push({
      x: c.position.x + lx * cos + lz * sin,
      z: c.position.z - lx * sin + lz * cos,
    });
  }
  return out;
}

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; });
  return n;
}

function countVisibleMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) n++; });
  return n;
}

function assertFiniteTransforms(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    for (const v of [o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    const m = o.matrixWorld.elements;
    for (let i = 0; i < 16; i++) expect(Number.isFinite(m[i])).toBe(true);
  });
}

function makeArena(over: Partial<ArenaDefinition> = {}): ArenaDefinition {
  return {
    id: 'arena-test',
    name: 'Test Arena',
    center: { x: 12, y: 0, z: -8 },
    radius: 30,
    floorY: 0,
    districtId: 'downtown',
    preset: 'downtown',
    playerSpawn: { x: 0, y: 0, z: 14 },
    enemySpawns: [
      { x: -10, y: 0, z: 6 }, { x: 10, y: 0, z: 6 }, { x: 0, y: 0, z: -6 },
      { x: -14, y: 0, z: -8 }, { x: 14, y: 0, z: -8 },
    ],
    collectibleSpawns: [{ x: -6, y: 0, z: 10 }, { x: 6, y: 0, z: 10 }, { x: 0, y: 0, z: 2 }],
    ...over,
  };
}

function makeFortressArena(over: Partial<ArenaDefinition> = {}): ArenaDefinition {
  return {
    id: 'arena-fortress-test',
    name: 'The Null Fortress — Test',
    center: { ...FORTRESS_ARENA_CENTER },
    radius: FORTRESS_RADIUS,
    floorY: FORTRESS_FLOOR_Y,
    preset: 'fortress',
    playerSpawn: { x: 0, y: 0, z: 14 },
    enemySpawns: [
      { x: -8, y: 0, z: 8 }, { x: 8, y: 0, z: 8 }, { x: 0, y: 0, z: 2 },
      { x: -12, y: 0, z: -2 }, { x: 12, y: 0, z: -2 }, { x: 0, y: 0, z: -10 },
    ],
    ...over,
  };
}

function arenaWorld(arena: ArenaDefinition, local: Vec3): Vec3 {
  return { x: arena.center.x + local.x, y: arena.floorY + local.y, z: arena.center.z + local.z };
}

// ---------------------------------------------------------------------------
// Colliders
// ---------------------------------------------------------------------------

describe('OperationEnvironment — static colliders', () => {
  it('returns finite cuboid colliders with valid surfaces, flat tops and garage/fortress tags', () => {
    const env = new OperationEnvironment();
    const colliders = env.getColliders();
    expect(colliders.length).toBeGreaterThan(15);
    const ids = new Set<string>();
    const tags = new Set<string>();
    for (const c of colliders) {
      expect(finiteCollider(c), `invalid collider ${c?.id}`).toBe(true);
      expect(isFlatTopped(c), `non-flat collider ${c.id}`).toBe(true);
      expect(Number.isFinite(topOf(c))).toBe(true);
      expect(typeof c.id).toBe('string');
      expect(ids.has(c.id!)).toBe(false);
      ids.add(c.id!);
      tags.add(c.tag ?? '');
    }
    expect(tags.has('garage')).toBe(true);
    expect(tags.has('fortress')).toBe(true);

    // getColliders returns defensive copies.
    const first = colliders[0];
    const originalX = first.position.x;
    first.position.x = 9999;
    first.halfExtents!.y = -5;
    const again = env.getColliders();
    expect(again[0].position.x).toBe(originalX);
    expect(again[0].halfExtents!.y).toBeGreaterThan(0);
    env.dispose();
  });

  it('garage shell leaves an open 3.8 m door gap, clear entrance and solid walls/roof', () => {
    const env = new OperationEnvironment();
    const colliders = env.getColliders();
    const garage = colliders.filter((c) => c.tag === 'garage');
    expect(garage.length).toBeGreaterThanOrEqual(6);

    // Door gap width derived from the two front wing colliders.
    const frontLeft = garage.find((c) => c.id === 'garage:wall:front-left')!;
    const frontRight = garage.find((c) => c.id === 'garage:wall:front-right')!;
    expect(frontLeft).toBeTruthy();
    expect(frontRight).toBeTruthy();
    const leftInner = frontLeft.position.x + frontLeft.halfExtents!.x;
    const rightInner = frontRight.position.x - frontRight.halfExtents!.x;
    const gap = rightInner - leftInner;
    expect(gap).toBeCloseTo(GARAGE_DOOR_GAP, 5);
    expect(gap).toBeCloseTo(3.8, 1);
    expect((leftInner + rightInner) / 2).toBeCloseTo(GARAGE_CENTER.x, 5);
    expect(frontLeft.halfExtents!.z * 2).toBeCloseTo(GARAGE_WALL_THICKNESS, 5);
    // Door plane is where GARAGE_DOOR_Z says it is.
    expect(frontLeft.position.z + frontLeft.halfExtents!.z).toBeCloseTo(GARAGE_DOOR_Z, 5);

    // Lintel over the door leaves head clearance >= 3.4 m.
    const lintel = garage.find((c) => c.id === 'garage:wall:lintel')!;
    expect(lintel).toBeTruthy();
    const lintelBottom = lintel.position.y - lintel.halfExtents!.y;
    expect(lintelBottom).toBeGreaterThanOrEqual(GARAGE_DOOR_HEIGHT - 1e-6);
    expect(lintelBottom).toBeGreaterThan(3.4);
    expect(lintel.position.x - lintel.halfExtents!.x).toBeCloseTo(leftInner, 5);
    expect(lintel.position.x + lintel.halfExtents!.x).toBeCloseTo(rightInner, 5);

    // No garage collider overlaps the door passage volume or the garage centre/entrance volume.
    const doorPassage: Box3Like = {
      min: { x: GARAGE_CENTER.x - 1.85, y: -0.1, z: GARAGE_DOOR_Z - 1.5 },
      max: { x: GARAGE_CENTER.x + 1.85, y: 3.3, z: GARAGE_DOOR_Z + 1.5 },
    };
    const centreVolume: Box3Like = {
      min: { x: GARAGE_CENTER.x - 0.6, y: 0, z: GARAGE_CENTER.z - 0.6 },
      max: { x: GARAGE_CENTER.x + 0.6, y: 2.4, z: GARAGE_CENTER.z + 0.6 },
    };
    const innerCorridor: Box3Like = {
      min: { x: GARAGE_CENTER.x - 1.2, y: 0, z: GARAGE_DOOR_Z },
      max: { x: GARAGE_CENTER.x + 1.2, y: 3.4, z: GARAGE_CENTER.z },
    };
    for (const c of garage) {
      expect(colliderOverlapsBox(c, doorPassage), `${c.id} blocks the door passage`).toBe(false);
      expect(colliderOverlapsBox(c, centreVolume), `${c.id} blocks the garage centre`).toBe(false);
      expect(colliderOverlapsBox(c, innerCorridor), `${c.id} blocks the entrance corridor`).toBe(false);
    }

    // Solid walls, back wall, roof and lintel exist: probe boxes hit colliders.
    const probe = (x: number, y: number, z: number, e = 0.05): Box3Like => ({
      min: { x: x - e, y: y - e, z: z - e },
      max: { x: x + e, y: y + e, z: z + e },
    });
    const covered = (box: Box3Like) => garage.some((c) => colliderOverlapsBox(c, box));
    const hx = GARAGE_HALF_EXTENTS.x, hz = GARAGE_HALF_EXTENTS.z, hy = GARAGE_HALF_EXTENTS.y;
    expect(covered(probe(GARAGE_CENTER.x - hx - 0.1, 1.5, GARAGE_CENTER.z))).toBe(true); // left wall
    expect(covered(probe(GARAGE_CENTER.x + hx + 0.1, 1.5, GARAGE_CENTER.z))).toBe(true); // right wall
    expect(covered(probe(GARAGE_CENTER.x, 1.5, GARAGE_CENTER.z + hz + 0.1))).toBe(true); // back wall
    expect(covered(probe(GARAGE_CENTER.x, hy * 2 + 0.1, GARAGE_CENTER.z))).toBe(true); // roof
    expect(covered(probe(GARAGE_CENTER.x, 4.4, GARAGE_DOOR_Z - 0.1))).toBe(true); // lintel
    expect(covered(probe(GARAGE_CENTER.x - 3.6, 2.0, GARAGE_DOOR_Z - 0.1))).toBe(true); // front wing
    expect(covered(probe(GARAGE_CENTER.x + 3.6, 2.0, GARAGE_DOOR_Z - 0.1))).toBe(true);
    // Interior is empty at player height.
    expect(covered(probe(GARAGE_CENTER.x, 1.2, GARAGE_CENTER.z, 0.3))).toBe(false);
    expect(covered(probe(GARAGE_CENTER.x, 1.2, GARAGE_DOOR_Z + 0.5, 0.3))).toBe(false);
    env.dispose();
  });

  it('fortress colliders have flat tops at FORTRESS_FLOOR_Y, sit inside the radius and float above the city', () => {
    const env = new OperationEnvironment();
    const all = env.getColliders();
    const fortress = all.filter((c) => c.tag === 'fortress');
    expect(fortress.length).toBeGreaterThanOrEqual(15);

    let deckCount = 0;
    for (const c of fortress) {
      expect(finiteCollider(c)).toBe(true);
      expect(isFlatTopped(c)).toBe(true);
      const top = topOf(c);
      expect(top).toBeGreaterThanOrEqual(FORTRESS_FLOOR_Y - 1e-6);
      // Every corner stays inside (or within 0.5 m of) the fortress radius.
      for (const corner of colliderCornersXZ(c)) {
        const r = Math.hypot(corner.x - FORTRESS_ARENA_CENTER.x, corner.z - FORTRESS_ARENA_CENTER.z);
        expect(r, `${c.id} corner radius`).toBeLessThanOrEqual(FORTRESS_RADIUS + 0.5);
      }
      // Nothing below the floating deck (no support pillars to ground level).
      const bottom = c.position.y - c.halfExtents!.y;
      expect(bottom).toBeGreaterThan(FORTRESS_FLOOR_Y - 2.0);
      expect(bottom).toBeGreaterThan(20);
      if (c.id!.includes(':deck:') && !c.id!.includes('platform')) {
        expect(top).toBeCloseTo(FORTRESS_FLOOR_Y, 6);
        deckCount++;
      }
    }
    expect(deckCount).toBe(5);

    // Main platform covers the arena centre, the hub spawn pad and campaign spawns.
    const atFloor = (x: number, z: number) => fortress.some((c) => Math.abs(topOf(c) - FORTRESS_FLOOR_Y) < 1e-6 && colliderContainsPoint(c, { x, y: FORTRESS_FLOOR_Y - 0.01, z }));
    const spawn = env.getFortressSpawnPosition();
    expect(spawn.y).toBe(FORTRESS_FLOOR_Y);
    expect(spawn.x).toBe(FORTRESS_ARENA_CENTER.x);
    expect(spawn.z).toBe(FORTRESS_ARENA_CENTER.z + FORTRESS_SPAWN_Z_OFFSET);
    expect(Math.hypot(spawn.x - FORTRESS_ARENA_CENTER.x, spawn.z - FORTRESS_ARENA_CENTER.z)).toBeLessThan(FORTRESS_RADIUS);
    expect(atFloor(FORTRESS_ARENA_CENTER.x, FORTRESS_ARENA_CENTER.z)).toBe(true);
    expect(atFloor(spawn.x, spawn.z)).toBe(true);
    expect(atFloor(FORTRESS_ARENA_CENTER.x, FORTRESS_ARENA_CENTER.z + 14)).toBe(true);
    expect(atFloor(FORTRESS_ARENA_CENTER.x - 8, FORTRESS_ARENA_CENTER.z + 3)).toBe(true);
    expect(atFloor(FORTRESS_ARENA_CENTER.x + 8, FORTRESS_ARENA_CENTER.z - 4)).toBe(true);
    // Deck coverage: the full disc of radius 20 m is walkable in every direction...
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const px = FORTRESS_ARENA_CENTER.x + Math.cos(a) * 20.0;
      const pz = FORTRESS_ARENA_CENTER.z + Math.sin(a) * 20.0;
      expect(atFloor(px, pz), `deck coverage at angle ${k}`).toBe(true);
    }
    // ...while the outer rim opens into air so players can fall off (fall bounds).
    // Along each of the 10 radial arm directions (rotation steps of 36°, local +Z = (sin θ, cos θ))
    // coverage ends at 20.2 m: a probe at 21.0 m is open air.
    for (let k = 0; k < 5; k++) {
      const theta = (k * Math.PI) / 5;
      const dx = Math.sin(theta), dz = Math.cos(theta);
      expect(atFloor(FORTRESS_ARENA_CENTER.x + dx * 21.0, FORTRESS_ARENA_CENTER.z + dz * 21.0), `fall gap along arm ${k}`).toBe(false);
    }
    let openAt215 = 0;
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      if (!atFloor(FORTRESS_ARENA_CENTER.x + Math.cos(a) * 21.5, FORTRESS_ARENA_CENTER.z + Math.sin(a) * 21.5)) openAt215++;
    }
    expect(openAt215).toBeGreaterThan(0);

    // Hub spawn helper matches the method and module export.
    expect(getFortressSpawnPosition()).toEqual(spawn);
    // No collider exists near city ground level (y < 10) inside the fortress footprint.
    for (const c of fortress) {
      expect(c.position.y).toBeGreaterThan(20);
    }
    env.dispose();
  });
});

// ---------------------------------------------------------------------------
// Garage helpers
// ---------------------------------------------------------------------------

describe('garage station helpers', () => {
  it('getGarageStations returns all 10 stations at the shared constant positions', () => {
    const stations = getGarageStations();
    expect(stations.length).toBe(10);
    expect(stations.map((s) => s.id)).toEqual([
      'workbench', 'deck-bench', 'mission-map', 'music-player', 'television',
      'mirror', 'practice', 'arcade', 'trophy-shelf', 'display-wall',
    ]);
    for (const s of stations) {
      expect(s.position).toEqual(GARAGE_STATION_POSITIONS[s.id]);
      expect(s.label.length).toBeGreaterThan(1);
      expect(s.description.length).toBeGreaterThan(5);
      expect(s.radius).toBeGreaterThan(0.5);
      expect(s.radius).toBeLessThan(4);
      expect(typeof s.unlockedByDefault).toBe('boolean');
    }
    // Fresh copies every call.
    stations[0].position.x = -999;
    stations[0].label = 'hacked';
    const again = getGarageStations();
    expect(again[0].position.x).toBe(GARAGE_STATION_POSITIONS.workbench.x);
    expect(again[0].label).not.toBe('hacked');
  });

  it('findNearbyGarageStation finds every station from standing on it and handles inside/outside/none', () => {
    const stations = getGarageStations();
    for (const s of stations) {
      const found = findNearbyGarageStation({ ...s.position }, stations);
      expect(found?.id, `station ${s.id}`).toBe(s.id);
    }
    // Inside the garage at the centre: no station in reach, mission map with extra radius.
    const centre = { x: GARAGE_CENTER.x, y: 0, z: GARAGE_CENTER.z };
    expect(findNearbyGarageStation(centre, stations)).toBeNull();
    expect(findNearbyGarageStation(centre, stations, 1.2)?.id).toBe('mission-map');
    // Just inside the door: practice rail is still out of reach until the extra radius helps.
    const atDoorInside = { x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z + 0.3 };
    expect(findNearbyGarageStation(atDoorInside, stations)).toBeNull();
    // Outside the garage and away from the practice apron: nothing, even right next to a station.
    for (const p of [
      { x: GARAGE_CENTER.x + 20, y: 0, z: GARAGE_CENTER.z },
      { x: GARAGE_CENTER.x - 9, y: 0, z: GARAGE_CENTER.z + 10 },
      { x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z - 6 },
      { x: Number.NaN, y: 0, z: 0 },
    ]) {
      expect(findNearbyGarageStation(p, stations)).toBeNull();
    }
    // A custom station placed outside the garage bounds is never offered.
    const outsideStation: GarageStation = {
      id: 'mirror', label: 'Outside', description: '', radius: 2.5,
      position: { x: GARAGE_CENTER.x - GARAGE_HALF_EXTENTS.x - 1.0, y: 0, z: GARAGE_CENTER.z }, unlockedByDefault: true,
    };
    expect(findNearbyGarageStation({ ...outsideStation.position }, [outsideStation])).toBeNull();

    // Practice apron: reachable on the apron, not once you step beyond it.
    const practice = stations.find((s) => s.id === 'practice')!;
    expect(findNearbyGarageStation({ x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z - 4.0 }, stations)?.id).toBe('practice');
    expect(findNearbyGarageStation({ x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z - 5.05 }, stations)).toBeNull();
    expect(findNearbyGarageStation(practice.position, stations)?.id).toBe('practice');
    expect(findNearbyGarageStation({ ...practice.position, y: 2.6 }, stations)).toBeNull();

    // Vertical difference limit of 2.5 m.
    const wb = stations.find((s) => s.id === 'workbench')!;
    expect(findNearbyGarageStation({ ...wb.position, y: 2.3 }, stations)?.id).toBe('workbench');
    expect(findNearbyGarageStation({ ...wb.position, y: 3.0 }, stations)).toBeNull();

    // Radius + extraRadius and nearest-wins with custom stations inside the garage.
    const custom: GarageStation[] = [
      { id: 'workbench', label: 'A', description: '', radius: 1.6, position: { x: GARAGE_CENTER.x, y: 0, z: GARAGE_CENTER.z + 1.5 }, unlockedByDefault: true },
      { id: 'arcade', label: 'B', description: '', radius: 1.5, position: { x: GARAGE_CENTER.x + 0.5, y: 0, z: GARAGE_CENTER.z + 1.5 }, unlockedByDefault: true },
    ];
    const probe = { x: GARAGE_CENTER.x - 1.0, y: 0, z: GARAGE_CENTER.z + 1.5 }; // dist 1.0 to A, 1.5 to B
    expect(findNearbyGarageStation(probe, custom)?.id).toBe('workbench');
    expect(findNearbyGarageStation({ x: GARAGE_CENTER.x - 1.8, y: 0, z: GARAGE_CENTER.z + 1.5 }, custom)).toBeNull();
    expect(findNearbyGarageStation({ x: GARAGE_CENTER.x - 1.8, y: 0, z: GARAGE_CENTER.z + 1.5 }, custom, 0.4)?.id).toBe('workbench');
    expect(findNearbyGarageStation(probe, custom, Number.NaN)?.id).toBe('workbench');
    expect(findNearbyGarageStation(probe, [])).toBeNull();
  });

  it('isInsideGarage reflects the interior bounds', () => {
    const stations = getGarageStations();
    expect(isInsideGarage({ x: GARAGE_CENTER.x, y: 0, z: GARAGE_CENTER.z })).toBe(true);
    for (const s of stations) {
      if (s.id === 'practice') expect(isInsideGarage(s.position), 'practice rail is outside').toBe(false);
      else expect(isInsideGarage(s.position), `station ${s.id}`).toBe(true);
    }
    expect(isInsideGarage({ x: GARAGE_CENTER.x - GARAGE_HALF_EXTENTS.x + 0.2, y: 0, z: GARAGE_DOOR_Z + 0.2 })).toBe(true);
    expect(isInsideGarage({ x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z - 0.3 })).toBe(false);
    expect(isInsideGarage({ x: GARAGE_CENTER.x - GARAGE_HALF_EXTENTS.x - 0.5, y: 0, z: GARAGE_CENTER.z })).toBe(false);
    expect(isInsideGarage({ x: GARAGE_CENTER.x, y: 6.5, z: GARAGE_CENTER.z })).toBe(false);
    expect(isInsideGarage({ x: GARAGE_CENTER.x, y: 4.8, z: GARAGE_CENTER.z })).toBe(true);
    expect(isInsideGarage({ x: Number.NaN, y: 0, z: GARAGE_CENTER.z })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Garage visuals & evolution
// ---------------------------------------------------------------------------

describe('OperationEnvironment — garage visuals & evolution', () => {
  it('builds the named hub, attaches to the scene and stays inside the mesh budget', () => {
    const scene = new THREE.Scene();
    const env = new OperationEnvironment({ scene });
    expect(scene.children).toContain(env.group);
    expect(env.group.name).toBe('operation:environment');
    expect(env.group.parent).toBe(scene);
    expect(env.destructibles).toBeInstanceOf(DestructibleScenery);
    expect(env.group.children).toContain(env.destructibles.group);

    const garage = env.group.getObjectByName('garage')!;
    expect(garage).toBeTruthy();
    const stations = getGarageStations();
    for (const s of stations) {
      const mesh = env.group.getObjectByName(`garage:station:${s.id}`);
      expect(mesh, `mesh for ${s.id}`).toBeTruthy();
      expect((mesh as THREE.Mesh).isMesh).toBe(true);
      mesh!.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      mesh!.getWorldPosition(wp);
      expect(wp.x).toBeCloseTo(s.position.x, 5);
      expect(wp.z).toBeCloseTo(s.position.z, 5);
      expect(wp.y).toBeCloseTo(s.position.y, 5);
    }
    for (const name of ['garage:structure', 'garage:floor-wood', 'garage:glow', 'garage:tv-screen', 'garage:mirror-glass', 'garage:sign:roof', 'garage:flag']) {
      expect(env.group.getObjectByName(name), name).toBeTruthy();
    }
    assertFiniteTransforms(env.group);
    // Node-safe: meshes use Three primitives/materials only.
    env.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        expect(mesh.geometry).toBeInstanceOf(THREE.BufferGeometry);
        expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(0);
      }
    });
    // Mesh budget: base environment well under 80 meshes.
    expect(countMeshes(env.group)).toBeLessThan(60);
    env.dispose();
  });

  it('setGarageLevel clamps levels and toggles evolution tiers and upgrade groups', () => {
    const env = new OperationEnvironment();
    const garage = env.group.getObjectByName('garage')!;
    const tiers = [1, 2, 3, 4].map((t) => env.group.getObjectByName(`garage:evolution:t${t}`) as THREE.Group);
    tiers.forEach((g, i) => {
      expect(g, `tier ${i + 1}`).toBeTruthy();
      expect(g.visible).toBe(false);
    });
    const upNames = ['neon', 'arcade', 'display', 'bay'] as const;
    const ups = upNames.map((k) => env.group.getObjectByName(`garage:evolution:up-${k}`) as THREE.Group);
    ups.forEach((g) => expect(g).toBeTruthy());

    const visibleTiers = () => tiers.map((g) => g.visible);
    const visibleUps = () => ups.map((g) => g.visible);
    const visibleMeshes = () => countVisibleMeshes(garage);

    env.setGarageLevel(0);
    expect(env.getGarageLevel()).toBe(0);
    expect(visibleTiers()).toEqual([false, false, false, false]);
    expect(visibleUps()).toEqual([false, false, false, false]);
    const baseVisible = visibleMeshes();

    env.setGarageLevel(1);
    expect(env.getGarageLevel()).toBe(1);
    expect(visibleTiers()).toEqual([true, false, false, false]);
    const l1Visible = visibleMeshes();
    expect(l1Visible).toBeGreaterThan(baseVisible);

    env.setGarageLevel(2);
    expect(visibleTiers()).toEqual([true, true, false, false]);
    const l2Visible = visibleMeshes();
    expect(l2Visible).toBeGreaterThan(l1Visible);

    env.setGarageLevel(3);
    expect(visibleTiers()).toEqual([true, true, true, false]);
    const l3Visible = visibleMeshes();
    expect(l3Visible).toBeGreaterThan(l2Visible);

    env.setGarageLevel(99);
    expect(env.getGarageLevel()).toBe(MAX_GARAGE_LEVEL);
    expect(visibleTiers()).toEqual([true, true, true, true]);
    const l4Visible = visibleMeshes();
    expect(l4Visible).toBeGreaterThan(l3Visible);
    expect(l4Visible).toBeGreaterThan(baseVisible + 5);

    // Clamping / sanitising.
    env.setGarageLevel(-5);
    expect(env.getGarageLevel()).toBe(0);
    expect(visibleTiers()).toEqual([false, false, false, false]);
    env.setGarageLevel(Number.NaN);
    expect(env.getGarageLevel()).toBe(0);
    env.setGarageLevel(2.9);
    expect(env.getGarageLevel()).toBe(2);
    expect(visibleTiers()).toEqual([true, true, false, false]);

    // Upgrade ids reveal keyword-mapped groups; unknown / omitted ids hide them.
    env.setGarageLevel(0, ['garage-mirror', 'garage-music-system']);
    expect(visibleUps()).toEqual([true, false, false, false]);
    expect(countVisibleMeshes(garage)).toBe(baseVisible + countMeshes(ups[0]));

    env.setGarageLevel(0, ['garage-arcade-cabinet']);
    expect(visibleUps()).toEqual([false, true, false, false]);

    env.setGarageLevel(0, ['garage-display-wall', 'garage-armor-rack', 'garage-trophy-shelf', 'garage-workbench']);
    expect(visibleUps()).toEqual([false, false, true, false]);

    env.setGarageLevel(0, ['garage-practice-ramp', 'garage-mission-intel']);
    expect(visibleUps()).toEqual([false, false, false, true]);

    env.setGarageLevel(0, ['totally-unknown-upgrade']);
    expect(visibleUps()).toEqual([false, false, false, false]);
    env.setGarageLevel(0);
    expect(visibleUps()).toEqual([false, false, false, false]);
    // Tier + upgrade combine.
    env.setGarageLevel(4, ['garage-arcade-cabinet']);
    expect(visibleTiers()).toEqual([true, true, true, true]);
    expect(visibleUps()).toEqual([false, true, false, false]);
    env.dispose();
  });

  it('floating fortress visual exists with deck top at floor height, gold eagle, signs, ticker and flags', () => {
    const env = new OperationEnvironment();
    const fortress = env.group.getObjectByName('fortress')!;
    expect(fortress).toBeTruthy();
    expect(fortress.position.x).toBe(FORTRESS_ARENA_CENTER.x);
    expect(fortress.position.y).toBe(FORTRESS_FLOOR_Y);
    expect(fortress.position.z).toBe(FORTRESS_ARENA_CENTER.z);
    for (const name of ['fortress:deck', 'fortress:structure', 'fortress:gold', 'fortress:glow', 'fortress:ticker', 'fortress:sign:nullfront', 'fortress:sign:billboard']) {
      const obj = env.group.getObjectByName(name);
      expect(obj, name).toBeTruthy();
      expect((obj as THREE.Mesh).isMesh).toBe(true);
    }
    const flags = fortress.children.filter((c) => c.name === 'fortress:flag');
    expect(flags.length).toBeGreaterThanOrEqual(2);

    // Deck top = local y 0 = world FORTRESS_FLOOR_Y.
    const deck = env.group.getObjectByName('fortress:deck') as THREE.Mesh;
    deck.geometry.computeBoundingBox();
    const bb = deck.geometry.boundingBox!;
    expect(deck.position.y + bb.max.y).toBeCloseTo(0, 5);
    expect(deck.position.y + FORTRESS_FLOOR_Y + bb.max.y).toBeCloseTo(FORTRESS_FLOOR_Y, 5);
    assertFiniteTransforms(env.group);
    env.dispose();
  });

  it('keeps the full dressed environment plus a full destructible set within 80 meshes', () => {
    const env = new OperationEnvironment();
    env.setGarageLevel(4);
    env.prepareArena(makeArena({ radius: 16 }));
    const n = env.destructibles.spawnArenaSet(makeArena({ radius: 16 }));
    expect(n).toBeGreaterThan(0);
    expect(countMeshes(env.group)).toBeLessThanOrEqual(80);
    env.dispose();
  });
});

// ---------------------------------------------------------------------------
// Arena dressing
// ---------------------------------------------------------------------------

describe('OperationEnvironment — arena dressing', () => {
  it('prepareArena creates, reuses, respects centre/radius and clears dressing', () => {
    const scene = new THREE.Scene();
    const env = new OperationEnvironment({ scene });
    const arenaGroup = env.group.getObjectByName('operation:arena-dressing')!;
    expect(arenaGroup).toBeTruthy();
    expect(arenaGroup.children.length).toBe(0);

    const arena = makeArena({
      id: 'arena-plaza-test', name: 'Embarcadero Test', center: { x: 0, y: 0, z: 0 }, radius: 38,
      preset: 'plaza', districtId: 'plaza', playerSpawn: { x: 0, y: 0, z: 18 },
    });
    env.prepareArena(arena);
    expect(arenaGroup.children.length).toBe(1);
    const root = arenaGroup.children[0];
    expect(root.name).toBe('arena:arena-plaza-test');
    expect(root.position.x).toBe(0);
    expect(root.position.y).toBe(0);
    expect(root.position.z).toBe(0);
    const sign = root.getObjectByName('arena:arch-sign') as THREE.Mesh;
    const structure = root.getObjectByName('arena:structure') as THREE.Mesh;
    const glow = root.getObjectByName('arena:glow') as THREE.Mesh;
    expect(sign).toBeTruthy();
    expect(structure).toBeTruthy();
    expect(glow).toBeTruthy();
    assertFiniteTransforms(root);

    // Every vertex stays within the arena radius (plus a small rim margin).
    for (const mesh of [structure, glow]) {
      mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox!;
      const pos = mesh.geometry.getAttribute('position');
      let maxR = 0;
      for (let i = 0; i < pos.count; i++) {
        const gx = pos.getX(i), gy = pos.getY(i), gz = pos.getZ(i);
        expect(Number.isFinite(gx) && Number.isFinite(gy) && Number.isFinite(gz)).toBe(true);
        const r = Math.hypot(root.position.x + gx - arena.center.x, root.position.z + gz - arena.center.z);
        if (r > maxR) maxR = r;
      }
      expect(maxR, `${mesh.name} vertices within radius`).toBeLessThanOrEqual(arena.radius + 0.5);
      expect(bb.min.y).toBeGreaterThanOrEqual(-0.01);
    }
    expect(structure.geometry.boundingBox!.max.y).toBeGreaterThan(4.5); // arch crossbar
    expect(structure.geometry.boundingBox!.max.y).toBeLessThan(7);

    // Repeated call with the same arena does not rebuild.
    env.prepareArena(arena);
    expect(arenaGroup.children.length).toBe(1);
    expect(arenaGroup.children[0]).toBe(root);

    // Switching arena rebuilds at the new centre / radius.
    const moved = makeArena({
      id: 'arena-downtown-test', name: 'Marigold Test', center: { x: 110, y: 0, z: 10 }, radius: 26,
      preset: 'downtown', districtId: 'downtown', playerSpawn: { x: 0, y: 0, z: 10 },
    });
    env.prepareArena(moved);
    expect(arenaGroup.children.length).toBe(1);
    const movedRoot = arenaGroup.children[0];
    expect(movedRoot).not.toBe(root);
    expect(movedRoot.name).toBe('arena:arena-downtown-test');
    expect(movedRoot.position.x).toBe(110);
    expect(movedRoot.position.z).toBe(10);
    movedRoot.updateMatrixWorld(true);
    const signWorld = new THREE.Vector3();
    movedRoot.getObjectByName('arena:arch-sign')!.getWorldPosition(signWorld);
    expect(signWorld.x).toBeGreaterThan(100);
    expect(signWorld.x).toBeLessThan(120);

    // Fortress preset: no duplicate generic dressing; the fortress itself already exists.
    env.prepareArena(makeFortressArena());
    expect(arenaGroup.children.length).toBe(0);
    expect(env.group.getObjectByName('fortress')).toBeTruthy();

    // Clearing.
    env.prepareArena(arena);
    expect(arenaGroup.children.length).toBe(1);
    env.prepareArena(null);
    expect(arenaGroup.children.length).toBe(0);
    env.prepareArena(null);
    expect(arenaGroup.children.length).toBe(0);

    // update() with ctx.arena drives prepareArena without rebuilding each frame.
    env.update(0.016, { arena });
    expect(arenaGroup.children.length).toBe(1);
    const viaUpdate = arenaGroup.children[0];
    env.update(0.016, { arena });
    expect(arenaGroup.children[0]).toBe(viaUpdate);
    env.update(0.016, { arena: null });
    expect(arenaGroup.children.length).toBe(0);
    env.dispose();
  });

  it('generates platform/ramp/rail visuals and colliders for arena.platforms (centre-based descriptors)', () => {
    const env = new OperationEnvironment();
    const platformArena = makeArena({
      id: 'arena-open-test', name: 'Open Course', center: { x: 50, y: 0, z: -20 }, radius: 30, floorY: 0,
      preset: 'open', districtId: undefined, playerSpawn: { x: 0, y: 0, z: 10 },
      enemySpawns: [{ x: -5, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }],
      collectibleSpawns: [],
      platforms: [
        { offset: { x: -6, y: 0.5, z: -4 }, size: { x: 4, y: 1, z: 3 }, kind: 'platform' },
        { offset: { x: 6, y: 0.75, z: -4 }, size: { x: 3, y: 1.5, z: 5 }, kind: 'ramp' },
        { offset: { x: 0, y: 0.4, z: 6 }, size: { x: 0.16, y: 0.8, z: 6 }, kind: 'rail' },
        { offset: { x: 2, y: 0.3, z: 8 }, size: { x: 7, y: 0.6, z: 0.14 }, kind: 'rail' },
        { offset: { x: Number.NaN, y: 0, z: 0 }, size: { x: 2, y: 1, z: 2 }, kind: 'platform' },
        { offset: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 }, kind: 'platform' },
        { offset: { x: 3, y: 0, z: 3 }, size: { x: 2, y: 0.05, z: 4 }, kind: 'ramp' },
      ],
    });

    env.prepareArena(platformArena);
    const arenaGroup = env.group.getObjectByName('operation:arena-dressing')!;
    expect(arenaGroup.children.length).toBe(1);
    const root = arenaGroup.children[0];
    expect(root.position.x).toBe(50);
    expect(root.position.y).toBe(0);
    expect(root.position.z).toBe(-20);
    expect(root.getObjectByName('arena:arch-sign')).toBeFalsy(); // open preset: platforms only
    expect(root.getObjectByName('arena:structure')).toBeTruthy();
    expect(root.getObjectByName('arena:glow')).toBeTruthy();
    assertFiniteTransforms(root);

    const colliders = env.getArenaColliders(platformArena);
    expect(colliders.length).toBe(4);
    const byId = new Map(colliders.map((c) => [c.id!, c]));
    expect([...byId.keys()].sort()).toEqual([
      'arena:arena-open-test:platform:0',
      'arena:arena-open-test:rail:2',
      'arena:arena-open-test:rail:3',
      'arena:arena-open-test:ramp:1',
    ]);
    for (const c of colliders) {
      expect(finiteCollider(c)).toBe(true);
      expect(c.tag).toBe('arena');
      expect(c.shape).toBe('cuboid');
    }

    // Platform: centre at center + offset, full extents halved, flat top.
    const plat = byId.get('arena:arena-open-test:platform:0')!;
    expect(plat.position).toEqual({ x: 44, y: 0.5, z: -24 });
    expect(plat.halfExtents).toEqual({ x: 2, y: 0.5, z: 1.5 });
    expect(plat.surface).toBe('concrete');
    expect(topOf(plat)).toBeCloseTo(1.0, 6);

    // Ramp: tilted slab whose top surface runs from baseY (low, +Z) to baseY+height (high, -Z).
    const ramp = byId.get('arena:arena-open-test:ramp:1')!;
    expect(ramp.surface).toBe('wood');
    expect(ramp.rotation!.x).toBeGreaterThan(0);
    expect(ramp.rotation!.y).toBe(0);
    expect(ramp.rotation!.z).toBe(0);
    const expectedSlope = Math.hypot(1.5, 5);
    expect(ramp.halfExtents!.x).toBeCloseTo(1.5, 6);
    expect(ramp.halfExtents!.z).toBeCloseTo(expectedSlope / 2, 6);
    const q = new THREE.Quaternion(ramp.rotation!.x, ramp.rotation!.y, ramp.rotation!.z, ramp.rotation!.w);
    const highEdge = new THREE.Vector3(0, ramp.halfExtents!.y, -ramp.halfExtents!.z).applyQuaternion(q).add(new THREE.Vector3(ramp.position.x, ramp.position.y, ramp.position.z));
    const lowEdge = new THREE.Vector3(0, ramp.halfExtents!.y, ramp.halfExtents!.z).applyQuaternion(q).add(new THREE.Vector3(ramp.position.x, ramp.position.y, ramp.position.z));
    expect(highEdge.y).toBeCloseTo(1.5, 5); // 0.75 + 1.5/2
    expect(lowEdge.y).toBeCloseTo(0.0, 5); // 0.75 - 1.5/2
    expect(highEdge.z).toBeLessThan(lowEdge.z); // rises toward -Z
    expect(highEdge.x).toBeCloseTo(56, 5);

    // Rails: bar colliders centred on the rail top (bar thickness 0.1).
    const railZ = byId.get('arena:arena-open-test:rail:2')!;
    expect(railZ.surface).toBe('metal');
    expect(railZ.position.x).toBeCloseTo(50, 5);
    expect(topOf(railZ)).toBeCloseTo(0.4 + 0.4, 5); // centre y + height/2
    expect(railZ.halfExtents).toEqual({ x: 0.08, y: 0.05, z: 3 });
    const railX = byId.get('arena:arena-open-test:rail:3')!;
    expect(railX.position.x).toBeCloseTo(52, 5);
    expect(topOf(railX)).toBeCloseTo(0.3 + 0.3, 5);
    expect(railX.halfExtents).toEqual({ x: 3.5, y: 0.05, z: 0.07 });

    // No platforms → no arena colliders; fortress keeps its colliders in getColliders().
    expect(env.getArenaColliders(makeArena())).toEqual([]);
    expect(env.getArenaColliders(makeFortressArena())).toEqual([]);
    // Defensive copies.
    colliders[0].position.x = 999;
    expect(env.getArenaColliders(platformArena)[0].position.x).toBe(44);

    // Fortress arena *with* platforms still generates their colliders/visuals (no generic arch).
    const fortressWithPlatform = makeFortressArena({
      id: 'arena-fortress-platforms',
      platforms: [{ offset: { x: 0, y: 0.4, z: 0 }, size: { x: 3, y: 0.8, z: 3 }, kind: 'platform' }],
    });
    const fCols = env.getArenaColliders(fortressWithPlatform);
    expect(fCols.length).toBe(1);
    expect(topOf(fCols[0])).toBeCloseTo(FORTRESS_FLOOR_Y + 0.4 + 0.4, 5);
    env.prepareArena(fortressWithPlatform);
    const fRoot = arenaGroup.children[0];
    expect(fRoot.getObjectByName('arena:arch-sign')).toBeFalsy();
    expect(fRoot.getObjectByName('arena:structure')).toBeTruthy();
    env.dispose();
  });

  it('empty open/garage arenas with no platforms produce no dressing', () => {
    const env = new OperationEnvironment();
    const arenaGroup = env.group.getObjectByName('operation:arena-dressing')!;
    env.prepareArena(makeArena({ id: 'open-empty', preset: 'open' }));
    expect(arenaGroup.children.length).toBe(0);
    env.prepareArena(makeArena({ id: 'garage-empty', preset: 'garage' }));
    expect(arenaGroup.children.length).toBe(0);
    env.prepareArena(makeArena({ id: 'street-plain', preset: 'industrial', districtId: 'industrial' }));
    expect(arenaGroup.children.length).toBe(1);
    env.dispose();
  });
});

// ---------------------------------------------------------------------------
// DestructibleScenery
// ---------------------------------------------------------------------------

describe('DestructibleScenery', () => {
  it('spawnArenaSet places deterministic props inside radius-3, clear of the player spawn', () => {
    const arena = makeArena();
    const d = new DestructibleScenery();
    const count = d.spawnArenaSet(arena);
    expect(count).toBeGreaterThanOrEqual(8);
    expect(count).toBeLessThanOrEqual(12);
    expect(count).toBeLessThanOrEqual(MAX_DESTRUCTIBLES);
    const snaps = d.getSnapshots();
    expect(snaps.length).toBe(count);
    expect(d.getAliveCount()).toBe(count);
    expect(new Set(snaps.map((s) => s.id)).size).toBe(count);
    expect(new Set(snaps.map((s) => s.kind)).size).toBeGreaterThanOrEqual(2);
    const spawn = arenaWorld(arena, arena.playerSpawn);
    const scores: Record<string, number> = { crate: 25, barricade: 40, speaker: 60, billboard: 80 };
    for (const s of snaps) {
      expect(DESTRUCTIBLE_KINDS).toContain(s.kind);
      expect(s.health).toBeGreaterThanOrEqual(35);
      expect(s.health).toBeLessThanOrEqual(70);
      expect(s.maxHealth).toBe(s.health);
      expect(s.alive).toBe(true);
      expect(s.score).toBe(scores[s.kind]);
      expect(s.position.y).toBe(arena.floorY);
      const dCenter = Math.hypot(s.position.x - arena.center.x, s.position.z - arena.center.z);
      expect(dCenter).toBeLessThanOrEqual(arena.radius - 3 + 1e-6);
      const dSpawn = Math.hypot(s.position.x - spawn.x, s.position.z - spawn.z);
      expect(dSpawn).toBeGreaterThanOrEqual(3.0);
      // Each snapshot has a visible mesh under the group.
      const mesh = d.group.getObjectByName(`destructible:${s.id}`) as THREE.Mesh;
      expect(mesh).toBeTruthy();
      expect(mesh.isMesh).toBe(true);
      expect(mesh.visible).toBe(true);
      expect(mesh.position.x).toBeCloseTo(s.position.x, 9);
      expect(mesh.position.y).toBeCloseTo(s.position.y, 9);
      expect(mesh.position.z).toBeCloseTo(s.position.z, 9);
    }
    // No overlapping entities (radii are 0.7..1.2 → centre distance > 1.4 at minimum).
    for (let i = 0; i < snaps.length; i++) for (let j = i + 1; j < snaps.length; j++) {
      const a = snaps[i], b = snaps[j];
      expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)).toBeGreaterThan(1.7);
    }

    // Deterministic across instances (including ids, kinds, positions, yaw-independent data).
    const d2 = new DestructibleScenery();
    expect(d2.spawnArenaSet(arena)).toBe(count);
    expect(d2.getSnapshots()).toEqual(snaps);

    // Spawning a new mission set replaces the old one (never accumulates).
    const other = makeArena({ id: 'arena-other', center: { x: -40, y: 0, z: 30 }, radius: 18, playerSpawn: { x: 0, y: 0, z: 8 } });
    const count2 = d.spawnArenaSet(other);
    expect(count2).toBeGreaterThan(0);
    expect(d.getSnapshots().length).toBe(count2);
    for (const s of d.getSnapshots()) {
      expect(s.id.startsWith('arena-other:')).toBe(true);
      const dc = Math.hypot(s.position.x - other.center.x, s.position.z - other.center.z);
      expect(dc).toBeLessThanOrEqual(other.radius - 3 + 1e-6);
    }
    // Old meshes are gone from the group (only new entities + debris instance mesh).
    expect(d.group.children.filter((c) => c.name.startsWith('destructible:')).length).toBe(count2);

    // Tiny arena cannot fit anything, returns 0 without NaN.
    const tiny = makeArena({ id: 'arena-tiny', radius: 2.5, playerSpawn: { x: 0, y: 0, z: 0 }, enemySpawns: [] });
    expect(d.spawnArenaSet(tiny)).toBe(0);
    expect(d.getSnapshots()).toEqual([]);

    // Fortress arena: placed on the deck (y = FORTRESS_FLOOR_Y), clear of spawn and tower.
    const fort = makeFortressArena();
    const fCount = d.spawnArenaSet(fort);
    expect(fCount).toBeGreaterThanOrEqual(4);
    expect(fCount).toBeLessThanOrEqual(11);
    const fSpawns = d.getSnapshots();
    expect(fSpawns.length).toBe(fCount);
    const fSpawnWorld = arenaWorld(fort, fort.playerSpawn);
    for (const s of fSpawns) {
      expect(s.position.y).toBe(FORTRESS_FLOOR_Y);
      const lx = s.position.x - FORTRESS_ARENA_CENTER.x, lz = s.position.z - FORTRESS_ARENA_CENTER.z;
      expect(Math.hypot(lx, lz)).toBeLessThanOrEqual(FORTRESS_RADIUS - 3 + 1e-6);
      expect(Math.hypot(s.position.x - fSpawnWorld.x, s.position.z - fSpawnWorld.z)).toBeGreaterThanOrEqual(3.0);
      // Not inside the tower base (fortress-local x[-12.3,-5.7], z[-14.3,-7.7]).
      const insideTower = lx > -12.3 && lx < -5.7 && lz > -14.3 && lz < -7.7;
      expect(insideTower).toBe(false);
    }
    d.dispose();
  });

  it('spawnSet builds deterministic ring sets, clamps counts and clears the previous set', () => {
    const scene = new THREE.Scene();
    const d = new DestructibleScenery({ scene });
    expect(scene.children).toContain(d.group);
    expect(d.group.parent).toBe(scene);

    const center = { x: 5, y: 2, z: 6 };
    expect(d.spawnSet('downtown', center, 6)).toBe(6);
    const snaps = d.getSnapshots();
    expect(snaps.length).toBe(6);
    expect(new Set(snaps.map((s) => s.kind))).toEqual(new Set(DESTRUCTIBLE_KINDS));
    for (const s of snaps) {
      expect(s.position.y).toBe(center.y);
      const r = Math.hypot(s.position.x - center.x, s.position.z - center.z);
      expect(r).toBeGreaterThan(2.0);
      expect(r).toBeLessThan(8.5);
    }
    // Deterministic.
    const a = new DestructibleScenery();
    const b = new DestructibleScenery();
    a.spawnSet('downtown', center, 6);
    b.spawnSet('downtown', center, 6);
    expect(a.getSnapshots()).toEqual(snaps);
    expect(b.getSnapshots()).toEqual(snaps);
    // Distinct district / centre changes layout.
    const other = new DestructibleScenery();
    other.spawnSet('waterfront', center, 6);
    expect(other.getSnapshots()[0].position).not.toEqual(snaps[0].position);

    // Clamp: huge counts stop at MAX_DESTRUCTIBLES; zero / negative clears.
    expect(d.spawnSet('plaza', center, 999)).toBe(MAX_DESTRUCTIBLES);
    expect(d.getSnapshots().length).toBe(MAX_DESTRUCTIBLES);
    for (const s of d.getSnapshots()) {
      expect(Number.isFinite(s.position.x) && Number.isFinite(s.position.z)).toBe(true);
    }
    expect(d.spawnSet('plaza', center, 0)).toBe(0);
    expect(d.getSnapshots()).toEqual([]);
    expect(d.spawnSet('plaza', center, -4)).toBe(0);
    expect(d.getSnapshots()).toEqual([]);
    expect(d.spawnSet('plaza', { x: Number.NaN, y: 0, z: 0 }, 4)).toBe(0);
    a.dispose(); b.dispose(); other.dispose(); d.dispose();
  });

  it('hit() and damageAt() apply damage, destroy once with score and emit debris', () => {
    const d = new DestructibleScenery();
    d.spawnSet('probe', { x: 0, y: 0, z: 0 }, 4);
    const initial = d.getSnapshots();
    const target = initial[0];
    expect(d.getDebrisCount()).toBe(0);

    // Unknown id / invalid amounts are safe no-ops.
    expect(d.hit('nope', 10)).toEqual({ destroyed: false, snapshot: null, score: 0 });
    expect(d.hit(target.id, 0)).toEqual({ destroyed: false, snapshot: null, score: 0 });
    expect(d.hit(target.id, Number.NaN)).toEqual({ destroyed: false, snapshot: null, score: 0 });

    // Non-lethal hit: health drops, flash is set, no debris yet.
    const light = d.hit(target.id, 10);
    expect(light.destroyed).toBe(false);
    expect(light.score).toBe(0);
    expect(light.snapshot!.health).toBe(target.health - 10);
    expect(light.snapshot!.alive).toBe(true);
    expect(d.getAliveCount()).toBe(4);
    expect(d.getDebrisCount()).toBe(0);
    const mesh = d.group.getObjectByName(`destructible:${target.id}`) as THREE.Mesh;
    expect(mesh.visible).toBe(true);
    // Flash decays and restores scale / emissive after a short time.
    d.update(0.02);
    expect(mesh.scale.x).toBeGreaterThan(1);
    for (let i = 0; i < 20; i++) d.update(0.02); // 0.4 s
    expect(mesh.scale.x).toBeCloseTo(1, 5);
    expect((mesh.material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0);

    // Lethal hit: destroyed once, score returned, mesh hidden, debris emitted.
    const lethal = d.hit(target.id, 999);
    expect(lethal.destroyed).toBe(true);
    expect(lethal.score).toBe(target.score);
    expect(lethal.snapshot!.alive).toBe(false);
    expect(lethal.snapshot!.health).toBe(0);
    expect(lethal.snapshot!.position).toEqual(target.position);
    expect(d.getAliveCount()).toBe(3);
    expect(mesh.visible).toBe(false);
    const debrisAfter = d.getDebrisCount();
    expect(debrisAfter).toBeGreaterThanOrEqual(8);
    expect(debrisAfter).toBeLessThanOrEqual(12);
    // Hitting a destroyed entity again is harmless and gives no extra score/debris.
    const again = d.hit(target.id, 999);
    expect(again.destroyed).toBe(false);
    expect(again.score).toBe(0);
    expect(again.snapshot!.alive).toBe(false);
    expect(d.getDebrisCount()).toBe(debrisAfter);

    // damageAt: non-lethal AoE damages only the entity at the centre.
    const second = d.getSnapshots()[1];
    const small = d.damageAt({ ...second.position }, 0.25, 10);
    expect(small.destroyed).toEqual([]);
    expect(small.score).toBe(0);
    expect(small.damaged.length).toBe(1);
    expect(small.damaged[0].id).toBe(second.id);
    expect(small.damaged[0].health).toBe(second.health - 10);
    // Lethal AoE at the same spot destroys just that entity and returns its score.
    const kill = d.damageAt({ ...second.position }, 0.25, 999);
    expect(kill.destroyed.length).toBe(1);
    expect(kill.destroyed[0].id).toBe(second.id);
    expect(kill.destroyed[0].alive).toBe(false);
    expect(kill.destroyed[0].health).toBe(0);
    expect(kill.score).toBe(second.score);
    expect(d.getAliveCount()).toBe(2);
    // Invalid inputs return empty results.
    const empty = { destroyed: [], damaged: [], score: 0 };
    expect(d.damageAt({ x: Number.NaN, y: 0, z: 0 }, 3, 50)).toEqual(empty);
    expect(d.damageAt({ x: 0, y: 0, z: 0 }, -1, 50)).toEqual(empty);
    expect(d.damageAt({ x: 0, y: 0, z: 0 }, 3, 0)).toEqual(empty);
    expect(d.damageAt({ x: 500, y: 0, z: 500 }, 4, 999)).toEqual(empty);
    // Wide AoE wipes the rest and sums the score.
    const remaining = d.getSnapshots().filter((s) => s.alive);
    const expectedScore = remaining.reduce((sum, s) => sum + s.score, 0);
    const wipe = d.damageAt({ x: 0, y: 0, z: 0 }, 60, 999);
    expect(wipe.destroyed.map((s) => s.id).sort()).toEqual(remaining.map((s) => s.id).sort());
    expect(wipe.score).toBe(expectedScore);
    expect(wipe.damaged).toEqual([]);
    expect(d.getAliveCount()).toBe(0);
    d.dispose();
  });

  it('reset() restores the active set; clear() empties everything', () => {
    const d = new DestructibleScenery();
    d.spawnSet('restore', { x: 3, y: 0, z: -2 }, 5);
    const initial = d.getSnapshots();
    // reset() before any destruction keeps the set intact.
    d.reset();
    expect(d.getSnapshots()).toEqual(initial);
    // Destroy two entities then reset.
    const a = d.hit(initial[0].id, 999);
    const b = d.damageAt({ ...initial[1].position }, 0.3, 999);
    expect(a.destroyed).toBe(true);
    expect(b.destroyed.length).toBe(1);
    expect(d.getAliveCount()).toBe(3);
    expect(d.getDebrisCount()).toBeGreaterThan(0);
    d.reset();
    expect(d.getSnapshots()).toEqual(initial);
    expect(d.getAliveCount()).toBe(5);
    expect(d.getDebrisCount()).toBe(0);
    for (const s of initial) {
      const mesh = d.group.getObjectByName(`destructible:${s.id}`) as THREE.Mesh;
      expect(mesh.visible).toBe(true);
      expect(mesh.scale.x).toBe(1);
    }
    // Snapshot copies are fresh objects.
    const snaps = d.getSnapshots();
    snaps[0].health = -1;
    snaps[0].position.x = 999;
    expect(d.getSnapshots()[0].health).toBe(initial[0].health);
    expect(d.getSnapshots()[0].position.x).toBe(initial[0].position.x);

    // clear() removes entities, debris and meshes; reset afterwards is a no-op.
    d.hit(initial[2].id, 999);
    d.clear();
    expect(d.getSnapshots()).toEqual([]);
    expect(d.getAliveCount()).toBe(0);
    expect(d.getDebrisCount()).toBe(0);
    expect(d.group.children.length).toBe(0);
    d.reset();
    expect(d.getSnapshots()).toEqual([]);
    d.clear();
    expect(d.group.children.length).toBe(0);
    d.dispose();
  });

  it('debris chunks stay finite, bounce at the floor and are cleaned up after 2-3 s', () => {
    const d = new DestructibleScenery();
    const floorY = 5;
    d.spawnSet('debris', { x: 10, y: floorY, z: -4 }, 4);
    const first = d.getSnapshots()[0];
    const res = d.damageAt({ ...first.position }, 0.25, 999);
    expect(res.destroyed.length).toBe(1);
    const emitted = d.getDebrisCount();
    expect(emitted).toBeGreaterThanOrEqual(8);
    expect(emitted).toBeLessThanOrEqual(12);
    const mesh = d.group.getObjectByName('destructibles:debris') as THREE.InstancedMesh;
    expect(mesh).toBeTruthy();
    expect(mesh.isInstancedMesh).toBe(true);
    expect(mesh.count).toBeGreaterThanOrEqual(MAX_DESTRUCTIBLES * 12 - 20);

    const readActive = (): Array<{ x: number; y: number; z: number }> => {
      const arr = mesh.instanceMatrix.array as Float32Array;
      const out: Array<{ x: number; y: number; z: number }> = [];
      for (let i = 0; i < mesh.count; i++) {
        const o = i * 16;
        for (let k = 0; k < 16; k++) expect(Number.isFinite(arr[o + k])).toBe(true);
        const sx = Math.hypot(arr[o + 0], arr[o + 1], arr[o + 2]);
        if (sx > 1e-7) out.push({ x: arr[o + 12], y: arr[o + 13], z: arr[o + 14] });
      }
      return out;
    };
    const initialChunks = readActive();
    expect(initialChunks.length).toBe(emitted);
    for (const c of initialChunks) {
      expect(c.y).toBeGreaterThanOrEqual(floorY);
      expect(Math.hypot(c.x - first.position.x, c.z - first.position.z)).toBeLessThan(2.0);
    }

    // Step forward: chunks fly up, then come back down and never sink below the floor.
    let maxY = -Infinity;
    let sawGroundContact = false;
    for (let step = 0; step < 40; step++) { // 2.0 s at 0.05 s
      d.update(0.05);
      for (const c of readActive()) {
        maxY = Math.max(maxY, c.y);
        expect(c.y).toBeGreaterThanOrEqual(floorY - 1e-4);
        if (c.y < floorY + 0.3) sawGroundContact = true;
      }
    }
    expect(maxY).toBeGreaterThan(floorY + 0.9); // launched upward
    expect(sawGroundContact).toBe(true); // bounced / resting at floor
    expect(d.getDebrisCount()).toBeGreaterThan(0); // 2.0 s: still alive (ttl 2.15..2.8 s)

    // Bad dt values are ignored safely.
    d.update(Number.NaN);
    d.update(-1);
    d.update(0);

    // By 3 s total all chunks are gone.
    for (let step = 0; step < 20; step++) d.update(0.05);
    expect(d.getDebrisCount()).toBe(0);
    expect(readActive().length).toBe(0);

    // Determinism: identical destruction + updates give identical counts/state.
    const d2 = new DestructibleScenery();
    d2.spawnSet('debris', { x: 10, y: floorY, z: -4 }, 4);
    const r2 = d2.damageAt({ ...first.position }, 0.25, 999);
    expect(r2).toEqual(res);
    expect(d2.getDebrisCount()).toBe(emitted);
    expect(d2.getSnapshots()).toEqual(d.getSnapshots());
    d.dispose();
    d2.dispose();
  });

  it('dispose removes the group from the scene, clears children and is idempotent', () => {
    const scene = new THREE.Scene();
    const d = new DestructibleScenery({ scene });
    d.spawnSet('bye', { x: 0, y: 0, z: 0 }, 3);
    d.damageAt({ ...d.getSnapshots()[0].position }, 0.3, 999);
    expect(d.group.children.length).toBeGreaterThan(3);
    d.dispose();
    expect(scene.children).not.toContain(d.group);
    expect(d.group.parent).toBeNull();
    expect(d.group.children.length).toBe(0);
    expect(d.getSnapshots()).toEqual([]);
    expect(d.getAliveCount()).toBe(0);
    expect(d.getDebrisCount()).toBe(0);
    d.dispose();
    expect(() => d.update(0.016)).not.toThrow();
    expect(d.spawnSet('after', { x: 0, y: 0, z: 0 }, 3)).toBe(0);
    expect(d.spawnArenaSet(makeArena())).toBe(0);
    expect(d.hit('x', 10)).toEqual({ destroyed: false, snapshot: null, score: 0 });
    expect(d.damageAt({ x: 0, y: 0, z: 0 }, 5, 50)).toEqual({ destroyed: [], damaged: [], score: 0 });

    // Scene-optional construction works too.
    const standalone = new DestructibleScenery();
    expect(standalone.group.parent).toBeNull();
    expect(standalone.spawnSet('solo', { x: 0, y: 0, z: 0 }, 2)).toBe(2);
    standalone.dispose();
    expect(standalone.group.children.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// OperationEnvironment update / dispose
// ---------------------------------------------------------------------------

describe('OperationEnvironment — update & dispose', () => {
  it('update animates TV static, flags and arena dressing safely with bounded/finite dt', () => {
    const env = new OperationEnvironment();
    const tv = env.group.getObjectByName('garage:tv-screen') as THREE.Mesh;
    const tvMat = tv.material as THREE.MeshBasicMaterial;
    const garageFlag = env.group.getObjectByName('garage:flag') as THREE.Mesh;
    const fortFlag = env.group.getObjectByName('fortress:flag') as THREE.Mesh;
    expect(tvMat).toBeTruthy();
    expect(garageFlag).toBeTruthy();
    expect(fortFlag).toBeTruthy();

    // Bad dt values never throw or poison transforms.
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0, 1e9]) {
      env.update(bad);
    }
    assertFiniteTransforms(env.group);

    const tvColors: string[] = [];
    const flagRots: number[] = [];
    for (let i = 0; i < 6; i++) {
      env.update(0.05);
      tvColors.push(tvMat.color.getHexString());
      flagRots.push(garageFlag.rotation.y);
      for (const v of [tvMat.color.r, tvMat.color.g, tvMat.color.b, garageFlag.rotation.y, garageFlag.rotation.z, fortFlag.rotation.y, fortFlag.rotation.z]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
    // TV flicker changes between frames; flags sway over time.
    expect(new Set(tvColors).size).toBeGreaterThan(1);
    expect(new Set(flagRots.map((r) => r.toFixed(4))).size).toBeGreaterThan(1);
    expect(garageFlag.rotation.y).toBeGreaterThan(0.5); // base 0.5 ± amp
    expect(garageFlag.rotation.y).toBeLessThan(1.1);

    // active: false pauses animation.
    const before = { tv: tvMat.color.getHexString(), gy: garageFlag.rotation.y, fy: fortFlag.rotation.y };
    env.update(0.05, { active: false, arena: undefined });
    expect({ tv: tvMat.color.getHexString(), gy: garageFlag.rotation.y, fy: fortFlag.rotation.y }).toEqual(before);
    env.update(0.05, { active: true });
    expect(garageFlag.rotation.y).not.toBe(before.gy);

    // update() drives arena dressing and destructibles.
    const arena = makeArena({ id: 'arena-update-test' });
    env.update(0.05, { arena });
    const arenaGroup = env.group.getObjectByName('operation:arena-dressing')!;
    expect(arenaGroup.children.length).toBe(1);
    // Destructible debris advances through env.update().
    env.destructibles.spawnSet('env-update', { x: 100, y: 0, z: 100 }, 2);
    const first = env.destructibles.getSnapshots()[0];
    env.destructibles.damageAt({ ...first.position }, 0.3, 999);
    expect(env.destructibles.getDebrisCount()).toBeGreaterThan(0);
    for (let i = 0; i < 80; i++) env.update(0.05, { active: true });
    expect(env.destructibles.getDebrisCount()).toBe(0);
    env.dispose();
  });

  it('dispose is safe, idempotent and leaves no children or scene references', () => {
    const scene = new THREE.Scene();
    const env = new OperationEnvironment({ scene });
    env.setGarageLevel(3, ['garage-mirror']);
    env.prepareArena(makeArena({ radius: 22 }));
    env.destructibles.spawnArenaSet(makeArena({ radius: 22 }));
    expect(env.group.parent).toBe(scene);
    expect(env.group.children.length).toBeGreaterThan(0);

    env.dispose();
    expect(env.group.parent).toBeNull();
    expect(scene.children).not.toContain(env.group);
    expect(env.group.children.length).toBe(0);
    expect(env.destructibles.group.children.length).toBe(0);
    expect(env.destructibles.group.parent).toBeNull();

    // Idempotent + inert after disposal.
    expect(() => env.dispose()).not.toThrow();
    expect(() => env.update(0.016, { arena: makeArena(), active: true })).not.toThrow();
    expect(() => env.prepareArena(makeArena())).not.toThrow();
    expect(() => env.setGarageLevel(4, ['garage-arcade-cabinet'])).not.toThrow();
    expect(env.group.children.length).toBe(0);
    // Static collider data remains readable.
    expect(env.getColliders().length).toBeGreaterThan(15);
    expect(env.getFortressSpawnPosition().y).toBe(FORTRESS_FLOOR_Y);

    // Scene-optional construction still works.
    const offline = new OperationEnvironment();
    expect(offline.group.parent).toBeNull();
    offline.dispose();
    expect(offline.group.children.length).toBe(0);
  });
});

