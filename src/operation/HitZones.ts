import type { Vec3 } from '../contracts';

export type HitZone = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

export interface HitZoneSphere {
  zone: HitZone;
  center: Vec3;
  radius: number;
}

/** Entry distance along a unit ray, or zero when starting inside the sphere. */
export function raySphere(origin: Vec3, dir: Vec3, center: Vec3, radius: number): number | null {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  if (c <= 0) return 0;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  if (b > 0) return null;
  const disc = b * b - c;
  return disc >= 0 ? -b - Math.sqrt(disc) : null;
}

/** Nearest world-space contact within the segment. Exact ties keep array order. */
export function firstZoneHit(
  origin: Vec3,
  dir: Vec3,
  zones: HitZoneSphere[],
  maxDistance: number,
): { zone: HitZone; distance: number } | null {
  const length = Math.hypot(dir.x, dir.y, dir.z);
  if (!Number.isFinite(length) || length === 0 || !(maxDistance >= 0)) return null;
  const unit = length === 1 ? dir : { x: dir.x / length, y: dir.y / length, z: dir.z / length };
  let best: { zone: HitZone; distance: number } | null = null;
  for (const { zone, center, radius } of zones) {
    if (!(radius > 0) || !Number.isFinite(radius)) continue;
    const distance = raySphere(origin, unit, center, radius);
    if (distance !== null && distance <= maxDistance && (!best || distance < best.distance)) {
      best = { zone, distance };
    }
  }
  return best;
}
