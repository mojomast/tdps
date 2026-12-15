/**
 * GRIPTAPE — player customization colors and derived palette helpers.
 * Owner: rig agent (src/player/**).
 */
import * as THREE from 'three';

/** Customizable colors for the skateboard + rider. All fields optional. */
export interface PlayerColors {
  deckPrimary?: string;
  deckAccent?: string;
  grip?: string;
  wheel?: string;
  shirt?: string;
  pants?: string;
  shoes?: string;
  hat?: string;
  skin?: string;
}

export type ResolvedPlayerColors = Required<PlayerColors>;

export const DEFAULT_PLAYER_COLORS: ResolvedPlayerColors = Object.freeze({
  deckPrimary: '#e5613f',
  deckAccent: '#f2b33d',
  grip: '#171514',
  wheel: '#f4ead8',
  shirt: '#f2e8d5',
  pants: '#2c4a57',
  shoes: '#1b1a1b',
  hat: '#e3437a',
  skin: '#c98d63',
});

export const COLOR_KEYS: readonly (keyof PlayerColors)[] = [
  'deckPrimary',
  'deckAccent',
  'grip',
  'wheel',
  'shirt',
  'pants',
  'shoes',
  'hat',
  'skin',
] as const;

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAME_RE = /^[a-z]{3,24}$/i;

/** Returns a safe CSS color string or the fallback when the input is unusable. */
export function sanitizeColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  if (HEX_RE.test(v) || NAME_RE.test(v)) return v.toLowerCase();
  return fallback;
}

/** Merge a partial color patch over a base, sanitizing every field. */
export function resolveColors(patch: PlayerColors | null | undefined, base: ResolvedPlayerColors): ResolvedPlayerColors {
  const out: ResolvedPlayerColors = { ...base };
  if (!patch) return out;
  for (const key of COLOR_KEYS) {
    const raw = patch[key];
    if (raw !== undefined) out[key] = sanitizeColor(raw, base[key]);
  }
  return out;
}

function parseRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(hex.trim());
  if (!m) return null;
  let s = m[1].toLowerCase();
  if (s.length === 3 || s.length === 4) {
    s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  } else if (s.length === 8) {
    s = s.slice(0, 6);
  } else if (s.length !== 6) {
    return null;
  }
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** Approximate perceived luminance 0..1 (dark colors → 0). */
export function luminance(color: string): number {
  const rgb = parseRgb(color);
  if (!rgb) {
    try {
      const c = new THREE.Color(color);
      return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    } catch {
      return 0.5;
    }
  }
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

const _mixA = new THREE.Color();
const _mixB = new THREE.Color();

/** Mix two CSS colors in linear RGB and return a #rrggbb string. */
export function mixHex(a: string, b: string, t: number): string {
  const k = Math.min(1, Math.max(0, t));
  try {
    _mixA.set(a);
  } catch {
    _mixA.set('#808080');
  }
  try {
    _mixB.set(b);
  } catch {
    _mixB.set('#808080');
  }
  _mixA.lerp(_mixB, k);
  return `#${_mixA.getHexString()}`;
}

export function contrastInk(bg: string, dark = '#17131a', light = '#f6ecd8'): string {
  return luminance(bg) > 0.55 ? dark : light;
}

/** Cheap stable string hash for deterministic procedural layout variants. */
export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Derived palette used by procedural textures and materials. */
export interface Palette {
  colors: ResolvedPlayerColors;
  ink: string;
  cream: string;
  teal: string;
  tealDeep: string;
  coral: string;
  primary: string;
  accent: string;
  primaryLight: string;
  primaryDark: string;
  accentLight: string;
  accentDark: string;
  onPrimary: string;
  onAccent: string;
  variant: number;
  bushing: string;
  shirtStripe: string;
  shirtHem: string;
  shirtPrint: string;
  shirtHeatherDark: string;
  shirtHeatherLight: string;
  shoeSole: string;
  shoeTrim: string;
  shoeCream: string;
  sockBase: string;
  sockStripe: string;
  hair: string;
  eye: string;
  woodTop: string;
  woodEdgeMode: 'light' | 'dark';
}

export function buildPalette(colors: ResolvedPlayerColors): Palette {
  const ink = '#17131a';
  const cream = '#f5ead6';
  const teal = '#1f727c';
  const tealDeep = '#143c48';
  const coral = '#e5613f';

  const primary = colors.deckPrimary;
  const accent = colors.deckAccent;
  const primaryLight = mixHex(primary, '#fff3dc', 0.34);
  const primaryDark = mixHex(primary, ink, 0.34);
  const accentLight = mixHex(accent, '#fff3dc', 0.38);
  const accentDark = mixHex(accent, ink, 0.30);

  const shirt = colors.shirt;
  // Coral chest stripe stays coral unless the shirt itself is close to coral.
  const closeToCoral =
    Math.abs(luminance(shirt) - luminance(coral)) < 0.08 && shirt.toLowerCase().startsWith('#');
  const shirtStripe = closeToCoral ? cream : coral;
  const shirtHem = mixHex(shirt, ink, 0.20);
  const shirtPrint = contrastInk(shirt, ink, '#f8efe0');

  const shoeSole = '#ece0c6';
  const shoeTrim = mixHex(colors.shoes, ink, 0.28);
  const sockBase = '#f1e7d2';
  const sockStripe = closeToCoral ? accent : coral;

  const variantSeed = `${primary}|${accent}|${colors.grip}`.toLowerCase();
  const variant = hashString(variantSeed) % 3;

  return {
    colors,
    ink,
    cream,
    teal,
    tealDeep,
    coral,
    primary,
    accent,
    primaryLight,
    primaryDark,
    accentLight,
    accentDark,
    onPrimary: contrastInk(primary, ink, cream),
    onAccent: contrastInk(accent, ink, cream),
    variant,
    bushing: mixHex(accent, primary, 0.38),
    shirtStripe,
    shirtHem,
    shirtPrint,
    shirtHeatherDark: mixHex(shirt, ink, 0.14),
    shirtHeatherLight: mixHex(shirt, '#ffffff', 0.30),
    shoeSole,
    shoeTrim,
    shoeCream: cream,
    sockBase,
    sockStripe,
    hair: '#2a1c17',
    eye: '#1d1513',
    woodTop: '#e7c48f',
    woodEdgeMode: 'light',
  };
}
