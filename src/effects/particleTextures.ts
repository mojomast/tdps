import * as THREE from 'three';

/**
 * Procedural particle textures + shader material factory.
 *
 * Textures are drawn to a 64×64 canvas at runtime (no external assets). When
 * `document` is unavailable (headless unit tests, SSR) a 1×1 fallback texture
 * is used and the shaders switch to an analytic soft-particle falloff, so the
 * module is completely safe to import and run without a DOM.
 */

/** Shader/material flavour of a particle pool. */
export type ParticleKind = 'additive' | 'dust' | 'streak';
/** Shape of a procedural sprite texture. */
type TextureKind = 'glow' | 'dust' | 'streak';

export interface ParticleTextures {
  readonly glow: THREE.Texture;
  readonly dust: THREE.Texture;
  readonly streak: THREE.Texture;
  /** True when real canvas-generated alpha textures are in use. */
  readonly hasCanvasTextures: boolean;
  dispose(): void;
}

const TEX_SIZE = 64;

function drawGlow(ctx: CanvasRenderingContext2D, size: number): void {
  const c = size * 0.5;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.38, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.68, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
}

function drawDust(ctx: CanvasRenderingContext2D, size: number): void {
  // A handful of overlapping soft puffs so smoke reads as lumpy dust rather
  // than a perfect circle.
  const puffs: readonly (readonly [number, number, number, number])[] = [
    [0.5, 0.51, 0.46, 0.82],
    [0.33, 0.4, 0.3, 0.46],
    [0.68, 0.45, 0.27, 0.4],
    [0.47, 0.27, 0.25, 0.36],
    [0.55, 0.7, 0.23, 0.32],
  ];
  for (const [ux, uy, ur, a] of puffs) {
    const cx = ux * size;
    const cy = uy * size;
    const r = ur * size;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.4, `rgba(255,255,255,${a * 0.72})`);
    g.addColorStop(0.72, `rgba(255,255,255,${a * 0.32})`);
    g.addColorStop(0.9, `rgba(255,255,255,${a * 0.08})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStreak(ctx: CanvasRenderingContext2D, size: number): void {
  const c = size * 0.5;
  ctx.save();
  ctx.translate(c, c);
  ctx.scale(1, 0.21);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c - 1);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.48)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, c - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function makeCanvasTexture(kind: TextureKind): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = TEX_SIZE;
    canvas.height = TEX_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    if (kind === 'glow') drawGlow(ctx, TEX_SIZE);
    else if (kind === 'dust') drawDust(ctx, TEX_SIZE);
    else drawStreak(ctx, TEX_SIZE);

    const texture = new THREE.CanvasTexture(canvas);
    texture.name = `fx-${kind}-texture`;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  } catch {
    return null;
  }
}

export function createParticleTextures(): ParticleTextures {
  const glow = makeCanvasTexture('glow');
  const dust = makeCanvasTexture('dust');
  const streak = makeCanvasTexture('streak');

  const owned: THREE.Texture[] = [];
  let g: THREE.Texture;
  let d: THREE.Texture;
  let s: THREE.Texture;
  let hasCanvasTextures = false;

  if (glow !== null && dust !== null && streak !== null) {
    g = glow;
    d = dust;
    s = streak;
    owned.push(glow, dust, streak);
    hasCanvasTextures = true;
  } else {
    glow?.dispose();
    dust?.dispose();
    streak?.dispose();
    // 1×1 white fallback keeps the sampler valid in headless environments; the
    // shader ignores it when uUseMap is 0 and computes an analytic shape.
    const fallback = new THREE.DataTexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      THREE.RGBAFormat,
    );
    fallback.needsUpdate = true;
    owned.push(fallback);
    g = fallback;
    d = fallback;
    s = fallback;
  }

  let disposed = false;
  return {
    glow: g,
    dust: d,
    streak: s,
    hasCanvasTextures,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const tex of owned) tex.dispose();
    },
  };
}

const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
#ifdef PARTICLE_STREAK
attribute float aAngle;
varying float vAngle;
#endif
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vColor = aColor;
  vAlpha = aAlpha;
#ifdef PARTICLE_STREAK
  vAngle = aAngle;
#endif
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float alive = step(0.001, aAlpha);
  float dist = max(-mvPosition.z, 0.05);
  gl_PointSize = alive * clamp(aSize * uScale / dist, 1.0, 256.0);
}
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uMap;
uniform float uUseMap;
varying vec3 vColor;
varying float vAlpha;
#ifdef PARTICLE_STREAK
varying float vAngle;
#endif

void main() {
  if (vAlpha <= 0.001) discard;
  vec2 p = gl_PointCoord - 0.5;
#ifdef PARTICLE_STREAK
  // Rotate the streak sprite so it aligns with the screen-space velocity of
  // the particle (computed on the CPU from the active camera's basis).
  float ca = cos(vAngle);
  float sa = sin(vAngle);
  p = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
#endif
  float shape;
  if (uUseMap > 0.5) {
    shape = texture2D(uMap, p + 0.5).a;
  } else {
#ifdef PARTICLE_STREAK
    vec2 q = vec2(p.x / 0.47, p.y / 0.11);
    shape = pow(max(0.0, 1.0 - length(q)), 1.6);
#elif defined(PARTICLE_DUST)
    shape = pow(max(0.0, 1.0 - length(p) * 2.0), 1.5);
#else
    float d = max(0.0, 1.0 - length(p) * 2.0);
    shape = pow(d, 2.4);
#endif
  }
  float alpha = shape * vAlpha;
  if (alpha <= 0.002) discard;
  gl_FragColor = vec4(vColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Build the ShaderMaterial used by a particle pool. */
export function createParticleMaterial(
  kind: ParticleKind,
  textures: ParticleTextures,
): THREE.ShaderMaterial {
  const defines: Record<string, string> = {};
  if (kind === 'streak') defines.PARTICLE_STREAK = '';
  else if (kind === 'dust') defines.PARTICLE_DUST = '';

  const map = kind === 'streak' ? textures.streak : kind === 'dust' ? textures.dust : textures.glow;
  const material = new THREE.ShaderMaterial({
    name: `fx-${kind}-material`,
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    defines,
    uniforms: {
      uMap: { value: map },
      uUseMap: { value: textures.hasCanvasTextures ? 1 : 0 },
      uScale: { value: 360 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: kind === 'dust' ? THREE.NormalBlending : THREE.AdditiveBlending,
    toneMapped: true,
  });
  return material;
}
