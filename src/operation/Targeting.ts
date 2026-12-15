import type { EnemySnapshot, Vec3 } from '../contracts';
import type { EnemyTarget } from './combat';
import { firstZoneHit, raySphere, type HitZone, type HitZoneSphere } from './HitZones';

// Heights and lateral offsets in the enemy rig's local frame. Flying actors
// have a centre origin instead of the feet origin of ground characters.
const rigs: Partial<Record<EnemySnapshot['archetypeId'], [number, number, number]>> = {
  goon: [1.78, 0.46, 0.18], enforcer: [1.9, 0.42, 0.15], rival_skater: [1.78, 0.34, 0.15],
  rollerblade: [1.69, 0.36, 0.18], elite_agent: [1.88, 0.37, 0.16], jetpack: [0.52, 0.37, 0.16],
};

export function bodyZones(enemy: EnemySnapshot): HitZoneSphere[] | undefined {
  const rig = rigs[enemy.archetypeId];
  if (!rig || enemy.isBoss) return;
  const [head, shoulder, hip] = rig;
  const { x, y, z } = enemy.position;
  const c = Math.cos(enemy.yaw), s = Math.sin(enemy.yaw);
  const zones: HitZoneSphere[] = [];
  const add = (zone: HitZone, offset: number, height: number, radius: number) => {
    zones.push({ zone, center: { x: x + offset * c, y: y + height, z: z - offset * s }, radius });
  };
  if (enemy.build) {
    const { width: w, height: h, hipY } = enemy.build;
    add('head', 0, hipY + 0.81 * h, 0.196 * h);
    add('torso', 0, hipY + 0.43 * h, 0.205 * w);
    add('torso', 0, hipY + 0.13 * h, 0.2 * w);
    for (const side of [-1, 1]) {
      for (const d of [0.51, 0.31, 0.11]) add(side < 0 ? 'leftArm' : 'rightArm', side * 0.28 * w, hipY + d * h, 0.132 * w);
      for (const d of [0.12, 0.35, 0.58, 0.79]) add(side < 0 ? 'leftLeg' : 'rightLeg', side * 0.118 * w, hipY - d * h, 0.145 * w);
    }
    return zones;
  }
  add('head', 0, head, 0.264);
  add('torso', 0, head - 0.51, 0.314);
  add('torso', 0, head - 0.84, 0.266);
  for (const side of [-1, 1]) {
    const arm = side < 0 ? 'leftArm' : 'rightArm';
    const leg = side < 0 ? 'leftLeg' : 'rightLeg';
    for (const d of [0.31, 0.55, 0.78]) add(arm, side * shoulder, head - d, 0.17);
    for (const d of [1.08, 1.36, 1.62]) add(leg, side * hip, head - d, 0.185);
  }
  return zones;
}

/** Prioritize a direct screen-space selection. Mild assistance on misses only. */
export function reticleTarget(eye: Vec3, dir: Vec3, targets: EnemyTarget[], aiming: boolean): Vec3 | undefined {
  let nearest = Infinity, bestError = aiming ? 0.025 : 0.105;
  let direct: Vec3 | undefined, assisted: Vec3 | undefined;
  for (const t of targets) {
    const hit = t.hitZones ? firstZoneHit(eye, dir, t.hitZones, nearest) : null;
    const distance = t.hitZones ? hit?.distance : raySphere(eye, dir, t.position, t.radius);
    if (distance != null && distance < nearest) {
      nearest = distance;
      direct = { x: eye.x + dir.x * distance, y: eye.y + dir.y * distance, z: eye.z + dir.z * distance };
    }
    if (direct) continue;
    const dx = t.position.x - eye.x, dy = t.position.y - eye.y, dz = t.position.z - eye.z;
    const depth = dx * dir.x + dy * dir.y + dz * dir.z;
    if (depth < 0.1) continue;
    const offset = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - depth * depth));
    const error = Math.max(0, offset - t.radius) / depth;
    if (error < bestError) { assisted = t.position; bestError = error; }
  }
  return direct ?? assisted;
}

export const zoneLabels: Record<HitZone, string> = {
  head: 'HEAD', torso: 'BODY', leftArm: 'L ARM', rightArm: 'R ARM', leftLeg: 'L LEG', rightLeg: 'R LEG',
};
