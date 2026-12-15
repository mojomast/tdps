import type { PhysicsQuery, Vec3 } from '../contracts';

export interface Aim { yaw: number; pitch: number }
export interface ThrowArc { points: Vec3[]; duration: number }

/** The preview and airborne prop share a sampled arcade curve, clipped at the first obstacle. */
export function throwArc(world: PhysicsQuery, p: Vec3, aim: Aim): ThrowArc | null {
  const length = Math.max(2, Math.min(18, 11 + aim.pitch * 16));
  const side = 0.24;
  const s = Math.sin(aim.yaw), c = Math.cos(aim.yaw);
  const points = [{ x: p.x + c * side, y: p.y + 1.4, z: p.z - s * side }];
  const duration = 0.43 + length * 0.035;
  const lift = Math.min(4, 0.85 + length * 0.18);
  for (let i = 1; i <= 32; i++) {
    const t = i / 24;
    const next = {
      x: points[0].x - s * length * t,
      y: p.y + 1.4 * (1 - t) + 4 * lift * t * (1 - t),
      z: points[0].z - c * length * t,
    };
    const prev = points[i - 1];
    const x = next.x - prev.x, y = next.y - prev.y, z = next.z - prev.z;
    const d = Math.hypot(x, y, z);
    const hit = world.raycast(prev, { x: x / d, y: y / d, z: z / d }, d);
    if (hit && hit.distance <= d + 1e-5) {
      let end = hit.point;
      if (hit.normal.y < 0.5) {
        const floor = world.raycast(prev, { x: 0, y: -1, z: 0 }, 10);
        if (!floor) return null;
        points.push(prev);
        end = floor.point;
      }
      points.push(end);
      return { points, duration: Math.max(0.2, duration * (points.length - 1) / 24) };
    }
    points.push(next);
  }
  return null;
}
