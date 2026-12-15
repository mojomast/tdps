import type { DistrictDefinition, DistrictId, Vec3, WorldDefinition } from '../contracts';

/**
 * Shared city plan. Each district builder works around local origin (0,0,0)
 * and should keep its main play space within ~78m × 78m. The world integrator
 * offsets the district root by `center` and stitches the streets together.
 */
export const DISTRICTS: readonly DistrictDefinition[] = [
  {
    id: 'plaza',
    name: 'Embarcadero Plaza',
    tagline: 'Sun-baked marble, long ledges and the city’s favourite meeting spot.',
    center: { x: 0, y: 0, z: 0 },
    radius: 46,
    palette: ['#e7b06a', '#c96d48', '#2d7e86', '#f3e3c3', '#38343a'],
  },
  {
    id: 'park',
    name: 'Tidewater Skatepark',
    tagline: 'Concrete waves, deep bowls and coping that sings.',
    center: { x: -108, y: 0, z: 0 },
    radius: 46,
    palette: ['#8ec5c0', '#e8d9b8', '#ef7c4f', '#2e5c66', '#f4c14f'],
  },
  {
    id: 'industrial',
    name: 'Dockyard Works',
    tagline: 'Shipping containers, loading docks and heavy metal.',
    center: { x: 108, y: 0, z: 14 },
    radius: 48,
    palette: ['#a8412f', '#2e5d68', '#d7a13c', '#5f676d', '#24282c'],
  },
  {
    id: 'downtown',
    name: 'Marigold Street',
    tagline: 'Neon storefronts, alleys and a hillside of handrails.',
    center: { x: 0, y: 0, z: -104 },
    radius: 46,
    palette: ['#e05a7a', '#f2b33d', '#28506e', '#f5e5cc', '#713f87'],
  },
  {
    id: 'waterfront',
    name: 'Coral Bay Boardwalk',
    tagline: 'Salt air, long rails and a downhill sprint into the sunset.',
    center: { x: 0, y: 0, z: 104 },
    radius: 48,
    palette: ['#f08d62', '#ecbf6b', '#2c8c94', '#f6ead8', '#385170'],
  },
] as const;

export const WORLD_DEFINITION: WorldDefinition = {
  id: 'marisol-bay',
  name: 'Marisol Bay',
  tagline: 'Five districts. One endless golden hour.',
  districts: [...DISTRICTS],
};

export const DISTRICT_BY_ID: Record<DistrictId, DistrictDefinition> = Object.fromEntries(
  DISTRICTS.map((d) => [d.id, d]),
) as Record<DistrictId, DistrictDefinition>;

export const DISTRICT_IDS: readonly DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];

export function districtCenter(id: DistrictId): Vec3 {
  const c = DISTRICT_BY_ID[id].center;
  return { x: c.x, y: c.y, z: c.z };
}

/** World-space fast-travel anchors (kept near each district edge facing inward). */
export const DISTRICT_FAST_TRAVEL: Record<DistrictId, Vec3> = {
  plaza: { x: 0, y: 0, z: 0 },
  park: { x: -108, y: 0, z: 0 },
  industrial: { x: 108, y: 0, z: 14 },
  downtown: { x: 0, y: 0, z: -104 },
  waterfront: { x: 0, y: 0, z: 104 },
};
