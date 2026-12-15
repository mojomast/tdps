/** Shared OPERATION KICKFLIP world anchors (orchestrator-owned). */
import type { Vec3 } from '../contracts';

/** Floating corporate fortress for Chapter 5 — above the bay, far from city geometry. */
export const FORTRESS_ARENA_CENTER: Vec3 = { x: 70, y: 28, z: -55 };
export const FORTRESS_FLOOR_Y = 28;
export const FORTRESS_RADIUS = 22;

/**
 * Player garage / headquarters. Sits on the open south-east plaza apron behind
 * the spawn, with its roll-up door facing the promenade. Placement is audited
 * against the real static collision world during integration.
 */
export const GARAGE_CENTER: Vec3 = { x: 24, y: 0, z: 34 };
export const GARAGE_HALF_EXTENTS = { x: 5.2, y: 2.6, z: 4.4 };
export const GARAGE_DOOR_Z = GARAGE_CENTER.z - GARAGE_HALF_EXTENTS.z;

/** World-space interaction stations inside/around the garage. */
export const GARAGE_STATION_POSITIONS = {
  workbench: { x: GARAGE_CENTER.x - 2.6, y: 0, z: GARAGE_CENTER.z + 2.0 },
  'deck-bench': { x: GARAGE_CENTER.x + 2.6, y: 0, z: GARAGE_CENTER.z + 2.2 },
  'mission-map': { x: GARAGE_CENTER.x + 0.0, y: 0, z: GARAGE_CENTER.z + 3.0 },
  'music-player': { x: GARAGE_CENTER.x - 3.8, y: 0, z: GARAGE_CENTER.z + 0.2 },
  television: { x: GARAGE_CENTER.x + 3.8, y: 0, z: GARAGE_CENTER.z + 0.2 },
  mirror: { x: GARAGE_CENTER.x - 3.9, y: 0, z: GARAGE_CENTER.z + 3.4 },
  practice: { x: GARAGE_CENTER.x, y: 0, z: GARAGE_DOOR_Z - 3.2 },
  arcade: { x: GARAGE_CENTER.x + 3.9, y: 0, z: GARAGE_CENTER.z + 3.6 },
  'trophy-shelf': { x: GARAGE_CENTER.x - 1.4, y: 0, z: GARAGE_CENTER.z + 4.1 },
  'display-wall': { x: GARAGE_CENTER.x + 1.4, y: 0, z: GARAGE_CENTER.z + 4.1 },
} as const;

/** Open sandbox / freedom-run origin (plaza south promenade). */
export const SANDBOX_ARENA = {
  id: 'sandbox-plaza',
  name: 'Marisol Bay Sandbox',
  center: { x: 0, y: 0, z: 18 },
  radius: 40,
  floorY: 0,
  districtId: 'plaza' as const,
  preset: 'open' as const,
  playerSpawn: { x: 0, y: 0, z: 8 },
  enemySpawns: [
    { x: -6, y: 0, z: -10 }, { x: 6, y: 0, z: -10 }, { x: 0, y: 0, z: -18 },
    { x: -11, y: 0, z: -2 }, { x: 11, y: 0, z: -2 },
  ],
  collectibleSpawns: [
    { x: -8, y: 0, z: 2 }, { x: 8, y: 0, z: 2 }, { x: 0, y: 0, z: -6 },
  ],
};
