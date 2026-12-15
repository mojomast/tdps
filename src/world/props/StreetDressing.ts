/**
 * GRIPTAPE — street dressing placement helper.
 *
 * `addStreetDressing(root, placements)` instantiates the prop builders from
 * `Props.ts`, parents them under `root`, and returns simple collider specs for
 * solid props (cars, vans, utility boxes, benches, lamps, etc.). Coordinates
 * are in the same space as `root` (placements are treated as local to root's
 * parent frame; root itself is assumed to sit at identity or the caller adds
 * the root offset to the returned colliders like any other district build).
 */
import * as THREE from 'three';
import type { ColliderSpec, Quat } from '../../contracts';
import type { DistrictKit } from '../kit/DistrictKit';
import {
  makeBench,
  makeBicycle,
  makeBollard,
  makeCafeSet,
  makeFlagBanner,
  makeHydrant,
  makePalmTree,
  makePalletStack,
  makeParkedCar,
  makePlanterShrub,
  makePosterWall,
  makeSignPost,
  makeStorefrontAwning,
  makeStreetLamp,
  makeStreetTree,
  makeStringLights,
  makeTrafficCone,
  makeTrashCan,
  makeUtilityBox,
  makeVan,
  makeVendingMachine,
  type PropColliderHint,
} from './Props';

export type PropKind =
  | 'lamp'
  | 'bench'
  | 'trash'
  | 'palm'
  | 'tree'
  | 'planter'
  | 'bollard'
  | 'hydrant'
  | 'sign'
  | 'vending'
  | 'cone'
  | 'pallet'
  | 'bicycle'
  | 'car'
  | 'van'
  | 'utility'
  | 'cafe'
  | 'awning'
  | 'lights'
  | 'poster'
  | 'flag'
  | 'custom';

/**
 * One prop instance. Only `kind`, `x` and `z` are required; every other field
 * is optional and interpreted by the matching builder (see `Props.ts`). Set
 * `collide: false` to skip the automatic collider for solid props.
 */
export interface PropPlacement {
  kind: PropKind;
  x: number;
  z: number;
  /** Base height of the prop (default 0). */
  y?: number;
  /** Yaw in radians. */
  rotY?: number;
  /** Uniform scale (default 1). */
  scale?: number;
  /** Automatic collider toggle for solid props (default true). */
  collide?: boolean;
  /** Collider tag override (default 'prop'). */
  tag?: string;
  /** Optional id used for the prop name + collider ids. */
  id?: string;

  // ---- kind-specific options (ignored when irrelevant) ----
  /** lamp: single|double|coastal · trash: ribbed|mesh · planter: shrub|bush|flowers|mixed · car: hatchback|sedan. */
  variant?: string;
  color?: string;
  accent?: string;
  colorA?: string;
  colorB?: string;
  fg?: string;
  metalColor?: string;
  title?: string;
  subtitle?: string;
  brand?: string;
  tagline?: string;
  label?: string;
  width?: number;
  height?: number;
  depth?: number;
  /** Generic length (bench length, lights span, etc.). */
  length?: number;
  count?: number;
  seed?: number;
  poleHeight?: number;
  mountHeight?: number;
  drop?: number;
  valance?: number;
  sag?: number;
  size?: number;
  lean?: number;
  lit?: boolean;
  poles?: boolean;
  umbrella?: boolean;
  backrest?: boolean;
  armrests?: boolean;
  roofRack?: boolean;
  basket?: boolean;
  potted?: boolean;
  doubleSided?: boolean;
  /** sign: 'street' | 'board' · poster: 'posters' | 'graffiti' | 'mural'. */
  style?: string;
  /** Only for kind 'custom': a ready Object3D (added as-is) or factory (transformed by placement). */
  custom?: THREE.Object3D | (() => THREE.Object3D);
}

export interface StreetDressingResult {
  colliders: ColliderSpec[];
}

function quatY(rotY: number): Quat {
  const h = rotY * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

function buildProp(p: PropPlacement): THREE.Object3D | null {
  const base = { x: p.x, y: p.y, z: p.z, rotY: p.rotY, scale: p.scale };
  switch (p.kind) {
    case 'lamp': {
      const variant = p.variant === 'double' || p.variant === 'coastal' ? p.variant : 'single';
      return makeStreetLamp({ ...base, variant, height: p.height, color: p.color, lit: p.lit });
    }
    case 'bench':
      return makeBench({
        ...base,
        length: p.length,
        color: p.color,
        metalColor: p.metalColor,
        backrest: p.backrest,
        armrests: p.armrests,
      });
    case 'trash': {
      const style = p.variant === 'mesh' ? 'mesh' : 'ribbed';
      return makeTrashCan({ ...base, style, color: p.color, height: p.height, radius: p.size });
    }
    case 'palm':
      return makePalmTree({ ...base, height: p.height, lean: p.lean, seed: p.seed });
    case 'tree':
      return makeStreetTree({ ...base, height: p.height, canopyColor: p.color, seed: p.seed });
    case 'planter': {
      const variant =
        p.variant === 'bush' || p.variant === 'flowers' || p.variant === 'mixed' ? p.variant : 'shrub';
      return makePlanterShrub({ ...base, variant, size: p.size, seed: p.seed, potted: p.potted });
    }
    case 'bollard':
      return makeBollard({ ...base, height: p.height, radius: p.size, color: p.color, stripe: p.accent });
    case 'hydrant':
      return makeHydrant({ ...base, color: p.color, capColor: p.accent });
    case 'sign': {
      const style = p.style === 'board' ? 'board' : 'street';
      return makeSignPost({
        ...base,
        title: p.title ?? 'MARISOL BAY',
        subtitle: p.subtitle,
        bg: p.color,
        fg: p.fg,
        accent: p.accent,
        width: p.width,
        height: p.height,
        poleHeight: p.poleHeight,
        style,
      });
    }
    case 'vending':
      return makeVendingMachine({
        ...base,
        bodyColor: p.color,
        accent: p.accent,
        title: p.title,
        glow: p.lit,
      });
    case 'cone':
      return makeTrafficCone({ ...base, color: p.color, stripeColor: p.accent });
    case 'pallet':
      return makePalletStack({ ...base, count: p.count, seed: p.seed, color: p.color });
    case 'bicycle':
      return makeBicycle({ ...base, color: p.color, accent: p.accent, lean: p.lean, basket: p.basket });
    case 'car': {
      const variant = p.variant === 'sedan' ? 'sedan' : 'hatchback';
      return makeParkedCar({
        ...base,
        variant,
        color: p.color,
        roofRack: p.roofRack,
        lightsOn: p.lit,
      });
    }
    case 'van':
      return makeVan({
        ...base,
        color: p.color,
        brand: p.brand,
        tagline: p.tagline,
        accent: p.accent,
        fg: p.fg,
        lightsOn: p.lit,
      });
    case 'utility':
      return makeUtilityBox({ ...base, color: p.color, accent: p.accent, label: p.label });
    case 'cafe':
      return makeCafeSet({
        ...base,
        color: p.color,
        umbrellaColor: p.colorA,
        umbrellaColor2: p.colorB,
        umbrella: p.umbrella,
        chairs: p.count,
      });
    case 'awning':
      return makeStorefrontAwning({
        ...base,
        width: p.width,
        depth: p.depth,
        mountHeight: p.mountHeight,
        drop: p.drop,
        valance: p.valance,
        colorA: p.colorA,
        colorB: p.colorB,
        stripes: p.count,
      });
    case 'lights':
      return makeStringLights({
        ...base,
        span: p.length ?? p.width,
        sag: p.sag,
        bulbCount: p.count,
        height: p.height,
        poles: p.poles,
        lit: p.lit,
      });
    case 'poster': {
      const style =
        p.style === 'graffiti' || p.style === 'mural' ? p.style : 'posters';
      return makePosterWall({
        ...base,
        style,
        seed: p.seed,
        width: p.width,
        height: p.height,
        doubleSided: p.doubleSided,
      });
    }
    case 'flag':
      return makeFlagBanner({
        ...base,
        brand: p.brand,
        tagline: p.tagline,
        color: p.color,
        accent: p.accent,
        fg: p.fg,
        width: p.width,
        height: p.height,
        poleHeight: p.poleHeight,
        count: p.count,
        pole: p.poles,
      });
    case 'custom': {
      const c = p.custom;
      if (!c) return null;
      if (typeof c === 'function') {
        const obj = c();
        obj.position.set(p.x, p.y ?? 0, p.z);
        if (p.rotY !== undefined) obj.rotation.y = p.rotY;
        if (p.scale !== undefined && p.scale !== 1) obj.scale.setScalar(p.scale);
        return obj;
      }
      return c;
    }
    default:
      return null;
  }
}

function colliderFromHint(
  prop: THREE.Object3D,
  p: PropPlacement,
  baseId: string,
  defaultTag: string,
): ColliderSpec | null {
  const hint = prop.userData.collider as PropColliderHint | null | undefined;
  if (!hint) return null;
  const s = p.scale ?? 1;
  const y0 = p.y ?? 0;
  const q = quatY(p.rotY ?? 0);
  const common = {
    id: baseId,
    surface: hint.surface ?? 'metal',
    position: { x: p.x, y: y0 + hint.centerY * s, z: p.z },
    rotation: q,
    tag: p.tag ?? defaultTag,
  };
  if (hint.shape === 'cuboid' && hint.halfExtents) {
    return {
      ...common,
      shape: 'cuboid',
      halfExtents: {
        x: hint.halfExtents.x * s,
        y: hint.halfExtents.y * s,
        z: hint.halfExtents.z * s,
      },
    };
  }
  if (hint.shape === 'cylinder') {
    return {
      ...common,
      shape: 'cylinder',
      radius: (hint.radius ?? 0.2) * s,
      halfHeight: (hint.halfHeight ?? 0.5) * s,
    };
  }
  return null;
}

/**
 * Instantiates `placements` under `root` and returns simple colliders for the
 * solid props (cars, vans, utility boxes, vending machines, benches, lamps,
 * trees, poles, …). Flat/decorative props (posters, awnings, cones, bikes)
 * never collide; lights collide only when `poles: true`; pass `collide: false`
 * to opt any single placement out.
 */
export function addStreetDressing(root: THREE.Group, placements: PropPlacement[]): StreetDressingResult {
  const colliders: ColliderSpec[] = [];
  placements.forEach((p, index) => {
    const prop = buildProp(p);
    if (!prop) return;
    const fallbackName = p.id ?? `prop:${p.kind}:${index}`;
    if (!prop.name) prop.name = fallbackName;
    else if (p.id) prop.name = p.id;
    prop.userData.placementIndex = index;
    root.add(prop);
    if (p.collide === false) return;

    const baseId = p.id ?? `prop:${p.kind}:${index}`;
    const hintCollider = colliderFromHint(prop, p, baseId, 'prop');
    if (hintCollider) colliders.push(hintCollider);

    // Pole-mounted props (string light poles, flag poles).
    const offsets = prop.userData.poleOffsets;
    if (Array.isArray(offsets) && offsets.length > 0 && p.kind !== 'flag') {
      const ph = typeof prop.userData.poleHeight === 'number' ? prop.userData.poleHeight : 3.2;
      const s = p.scale ?? 1;
      const rot = p.rotY ?? 0;
      const q = quatY(rot);
      (offsets as number[]).forEach((ox, j) => {
        const wx = p.x + ox * s * Math.cos(rot);
        const wz = p.z - ox * s * Math.sin(rot);
        colliders.push({
          id: `${baseId}:pole:${j}`,
          shape: 'cylinder',
          surface: 'metal',
          position: { x: wx, y: (p.y ?? 0) + (ph * s) / 2, z: wz },
          rotation: q,
          radius: 0.1 * s,
          halfHeight: (ph * s) / 2,
          tag: p.tag ?? 'prop',
        });
      });
    }
    if (p.kind === 'flag' && Array.isArray(offsets) && offsets.length > 0) {
      const ph = typeof prop.userData.poleHeight === 'number' ? prop.userData.poleHeight : 3.8;
      const s = p.scale ?? 1;
      const rot = p.rotY ?? 0;
      const q = quatY(rot);
      (offsets as number[]).forEach((ox, j) => {
        const wx = p.x + ox * s * Math.cos(rot);
        const wz = p.z - ox * s * Math.sin(rot);
        colliders.push({
          id: `${baseId}:pole:${j}`,
          shape: 'cylinder',
          surface: 'metal',
          position: { x: wx, y: (p.y ?? 0) + (ph * s) / 2, z: wz },
          rotation: q,
          radius: 0.09 * s,
          halfHeight: (ph * s) / 2,
          tag: p.tag ?? 'prop',
        });
      });
    }
  });
  return { colliders };
}

/**
 * Convenience wrapper for district kits: dresses `kit.root` and registers the
 * generated colliders on the kit (returned as well).
 */
export function scatterProps(kit: DistrictKit, placements: PropPlacement[]): StreetDressingResult {
  const res = addStreetDressing(kit.root, placements);
  for (const c of res.colliders) kit.colliders.push(c);
  return res;
}
