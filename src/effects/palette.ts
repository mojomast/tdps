import * as THREE from 'three';

/**
 * Linear-light colour palette for GRIPTAPE's "Golden Hour Skate Zine" VFX.
 * THREE.Color converts the sRGB hex art-direction values into the renderer's
 * linear working colour space, which is what the particle shaders and vertex
 * colours expect.
 */
export type RGB = readonly [number, number, number];

export function rgbFromHex(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

export function pickRGB(palette: readonly RGB[], r: number): RGB {
  const idx = Math.floor(r * palette.length);
  return palette[idx < 0 ? 0 : idx >= palette.length ? palette.length - 1 : idx];
}

export const SPEED_LINE_COLOR: RGB = rgbFromHex('#fff0dc');
export const RING_FLASH_COLOR: RGB = rgbFromHex('#fff1d2');

export interface DustPalette {
  readonly puff: readonly RGB[];
  readonly ring: RGB;
  readonly chip: RGB;
  readonly chipAlt: RGB;
}

export type DustClass = 'concrete' | 'wood' | 'metal' | 'dirt';

export const DUST_PALETTES: Readonly<Record<DustClass, DustPalette>> = {
  concrete: {
    puff: [rgbFromHex('#eadcc3'), rgbFromHex('#d9c7a8'), rgbFromHex('#cfbc9c')],
    ring: rgbFromHex('#e3d4ba'),
    chip: rgbFromHex('#b9a688'),
    chipAlt: rgbFromHex('#a8957a'),
  },
  wood: {
    puff: [rgbFromHex('#e0b27e'), rgbFromHex('#c9915a'), rgbFromHex('#d6a36f')],
    ring: rgbFromHex('#dcae7b'),
    chip: rgbFromHex('#9c6a3d'),
    chipAlt: rgbFromHex('#c9915a'),
  },
  metal: {
    puff: [rgbFromHex('#d7dbde'), rgbFromHex('#b7bcc0'), rgbFromHex('#c4c9cd')],
    ring: rgbFromHex('#cdd2d5'),
    chip: rgbFromHex('#d7dbde'),
    chipAlt: rgbFromHex('#9aa2a8'),
  },
  dirt: {
    puff: [rgbFromHex('#b5906a'), rgbFromHex('#9a7650'), rgbFromHex('#a9845e')],
    ring: rgbFromHex('#b08a63'),
    chip: rgbFromHex('#6e4f33'),
    chipAlt: rgbFromHex('#8a6645'),
  },
};

/** Bright orange/yellow sparks for metal rails and coping. */
export const METAL_SPARK_COLORS: readonly RGB[] = [
  rgbFromHex('#fff3c4'),
  rgbFromHex('#ffd75e'),
  rgbFromHex('#ff9a2e'),
  rgbFromHex('#ff9a2e'),
  rgbFromHex('#ff6a22'),
];

/** Short, dull embers for concrete, marble and wood grinds. */
export const DULL_SPARK_COLORS: Readonly<Record<'concrete' | 'marble' | 'wood', readonly RGB[]>> = {
  concrete: [rgbFromHex('#d9a06c'), rgbFromHex('#c98a58')],
  marble: [rgbFromHex('#e7c08b'), rgbFromHex('#d9a06c')],
  wood: [rgbFromHex('#e08a4a'), rgbFromHex('#c98a58')],
};

/** Tiny additive glow sprites riding the hot part of a metal grind. */
export const GRIND_GLOW_COLORS: readonly RGB[] = [
  rgbFromHex('#ffe3a8'),
  rgbFromHex('#ffd75e'),
  rgbFromHex('#fff3c4'),
];

/** Marigold/gold celebration burst for completed challenges. */
export const CONFETTI_COLORS: readonly RGB[] = [
  rgbFromHex('#ffd166'),
  rgbFromHex('#f2b33d'),
  rgbFromHex('#ffb067'),
  rgbFromHex('#fff0c4'),
];

/** Restrained amber sparkle for large banked combos. */
export const AMBER_SPARKLE_COLORS: readonly RGB[] = [
  rgbFromHex('#ffb347'),
  rgbFromHex('#ffd166'),
  rgbFromHex('#fff0c4'),
];

/** Minimal pale flash when a trick completes (board catch). */
export const TRICK_FLASH_COLORS: readonly RGB[] = [
  rgbFromHex('#fff6e0'),
  rgbFromHex('#fff0c4'),
];
