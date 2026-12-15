import * as THREE from 'three';
import type {
  ColliderSpec,
  DistrictBuild,
  DistrictId,
  GrindTarget,
  Landmark,
  ObstacleDefinition,
  Quat,
  SpawnPose,
  Vec3,
} from '../contracts';
import { DISTRICT_BY_ID, DISTRICT_IDS, DISTRICTS } from '../config/districts';
import { buildPlazaDistrict } from './districts/plaza';
import { buildParkDistrict } from './districts/park';
import { buildIndustrialDistrict } from './districts/industrial';
import { buildDowntownDistrict } from './districts/downtown';
import { buildWaterfrontDistrict } from './districts/waterfront';
import { buildConnectors } from './WorldConnectors';

export interface WorldRuntime {
  root: THREE.Group;
  districts: Map<DistrictId, DistrictBuild>;
  colliders: ColliderSpec[];
  grinds: GrindTarget[];
  obstacles: ObstacleDefinition[];
  spawns: DistrictBuild['spawns'];
  landmarks: Landmark[];
  mainSpawn: SpawnPose;
  /** Returns the district whose play radius contains the world position, or null. */
  getDistrictAt(position: Readonly<Vec3>): DistrictId | null;
  getFastTravelSpawn(id: DistrictId): SpawnPose;
}

function addVec(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function buildAllDistricts(): DistrictBuild[] {
  return [
    buildPlazaDistrict(),
    buildParkDistrict(),
    buildIndustrialDistrict(),
    buildDowntownDistrict(),
    buildWaterfrontDistrict(),
  ];
}

/**
 * Assembles all districts, connectors and the global static collider set.
 * Everything returned is in world coordinates and ready for `physics.addColliders`.
 */
export function buildWorld(): WorldRuntime {
  const root = new THREE.Group();
  root.name = 'world:marisol-bay';

  const connectors = buildConnectors();
  root.add(connectors);

  const districts = new Map<DistrictId, DistrictBuild>();
  const colliders: ColliderSpec[] = [];
  const grinds: GrindTarget[] = [];
  const obstacles: ObstacleDefinition[] = [];
  const spawns: DistrictBuild['spawns'] = [];
  const landmarks: Landmark[] = [];

  const builds = buildAllDistricts();
  for (const build of builds) {
    const def = DISTRICT_BY_ID[build.id];
    const center = def.center;
    districts.set(build.id, build);
    build.root.position.set(center.x, center.y, center.z);
    build.root.updateMatrixWorld(true);
    build.root.name = `district:${build.id}`;
    root.add(build.root);

    build.colliders.forEach((spec, i) => {
      const id = `${build.id}:${spec.id ?? `c${i}`}`;
      colliders.push({
        ...spec,
        id,
        position: addVec(spec.position, center),
        rotation: spec.rotation ? ({ ...spec.rotation } as Quat) : undefined,
      });
    });
    build.grinds.forEach((g, i) => {
      grinds.push({
        ...g,
        id: `${build.id}:${g.id ?? `g${i}`}`,
        districtId: build.id,
        start: addVec(g.start, center),
        end: addVec(g.end, center),
      });
    });
    build.obstacles.forEach((o, i) => {
      obstacles.push({
        ...o,
        id: `${build.id}:${o.id ?? `o${i}`}`,
        districtId: build.id,
        position: addVec(o.position, center),
      });
    });
    build.spawns.forEach((s, i) => {
      spawns.push({
        ...s,
        id: `${build.id}:${s.id ?? `s${i}`}`,
        districtId: build.id,
        position: addVec(s.position, center),
      });
    });
    build.landmarks.forEach((l) => {
      landmarks.push({
        ...l,
        districtId: build.id,
        position: addVec(l.position, center),
      });
    });
  }

  // Global flat ground collider at y = 0. Districts layer their geometry above it
  // and add their own colliders for raised surfaces.
  colliders.push({
    id: 'world:ground',
    shape: 'cuboid',
    surface: 'asphalt',
    position: { x: 0, y: -0.5, z: 0 },
    halfExtents: { x: 260, y: 0.5, z: 260 },
    tag: 'ground',
  });

  // Invisible city limits (far outside the playable districts, prevents endless wandering).
  const b = 176;
  const boundarySpecs: Array<[number, number, number, number]> = [
    [b, 0, 8, 352],
    [-b, 0, 8, 352],
    [0, b, 352, 8],
    [0, -b, 352, 8],
  ];
  boundarySpecs.forEach(([x, z, sx, sz], i) => {
    colliders.push({
      id: `world:boundary:${i}`,
      shape: 'cuboid',
      surface: 'concrete',
      position: { x, y: 4, z },
      halfExtents: { x: sx / 2, y: 4, z: sz / 2 },
      tag: 'boundary',
    });
  });

  // Keep the sun shadow pass lean: transparent/glowing decals and tiny bits of
  // dressing do not need to render into the shadow map.
  pruneShadowCasters(root);
  root.updateMatrixWorld(true);

  // Find the plaza main spawn.
  const plazaSpawns = spawns.filter((s) => s.districtId === 'plaza');
  const main =
    plazaSpawns.find((s) => s.kind === 'spawn') ??
    plazaSpawns.find((s) => s.id.includes('spawn')) ??
    plazaSpawns[0];
  const mainSpawn: SpawnPose = main
    ? { position: { ...main.position }, yaw: main.yaw, districtId: 'plaza', label: main.label }
    : { position: { x: 0, y: 0, z: 30 }, yaw: 0, districtId: 'plaza', label: 'Plaza spawn' };

  const getDistrictAt = (position: Readonly<Vec3>): DistrictId | null => {
    let best: DistrictId | null = null;
    let bestD = Infinity;
    for (const d of DISTRICTS) {
      const dx = position.x - d.center.x;
      const dz = position.z - d.center.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= d.radius + 12 && dist < bestD) {
        bestD = dist;
        best = d.id;
      }
    }
    return best;
  };

  const getFastTravelSpawn = (id: DistrictId): SpawnPose => {
    const list = spawns.filter((s) => s.districtId === id);
    const chosen = list.find((s) => s.kind === 'spawn') ?? list[0];
    if (chosen) {
      return { position: { ...chosen.position }, yaw: chosen.yaw, districtId: id, label: chosen.label };
    }
    const c = DISTRICT_BY_ID[id].center;
    return { position: { x: c.x, y: 0, z: c.z + 18 }, yaw: 0, districtId: id, label: DISTRICT_BY_ID[id].name };
  };

  return {
    root,
    districts,
    colliders,
    grinds,
    obstacles,
    spawns,
    landmarks,
    mainSpawn,
    getDistrictAt,
    getFastTravelSpawn,
  };
}

/** Disable shadow casting for transparent decals and tiny decorative meshes. */
function pruneShadowCasters(root: THREE.Object3D): void {
  const scale = new THREE.Vector3();
  const decorative = /(bulb|string|wire|cable|bolt|sticker|decal|poster|flag|spark|glow|neon|lamphead|lantern|trim|lacing|label)/i;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.castShadow) return;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!material) return;
    if (material.transparent || material.opacity < 1 || material.depthWrite === false) {
      mesh.castShadow = false;
      return;
    }
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const geom = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geom) return;
    if (!geom.boundingSphere) geom.computeBoundingSphere();
    const bs = geom.boundingSphere;
    if (!bs) return;
    mesh.getWorldScale(scale);
    const radius = bs.radius * Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z), 0.0001);
    if (radius < 0.3) {
      mesh.castShadow = false;
      return;
    }
    if (radius < 0.8 && decorative.test(mesh.name || '')) {
      mesh.castShadow = false;
    }
  });
}

export { DISTRICT_IDS };
