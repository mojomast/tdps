/**
 * GRIPTAPE — golden-hour lighting, sky dome, procedural clouds and fog.
 *
 * Owns: ACES tone mapping / exposure on the renderer, a warm low sun with
 * player-tracking PCF-soft shadows, cool hemisphere + ambient fill, a shader
 * sky dome (warm horizon → teal zenith, sun disc + halo, drifting clouds),
 * horizon-matched linear fog, a small PMREM environment for metals/glass, and
 * a few soaring gulls for life in the sky.
 */
import * as THREE from 'three';
import type { QualityLevel, Vec3 } from '../contracts';
import { PALETTE, makeTextTexture, materials } from './Materials';
import { getQualityPreset } from './Quality';

/** Tunable constants for the golden-hour rig. */
export const LIGHTING_CONFIG = Object.freeze({
  /** Unit vector from scene towards the sun (west-south-west, ~16.5° elevation). */
  sunDirX: -0.845,
  sunDirY: 0.287,
  sunDirZ: 0.451,
  sunColor: PALETTE.sun,
  sunIntensity: 3.0,
  /** Distance of the sun light (and shadow origin) from the shadow focus. */
  sunDistance: 140,
  hemisphereSky: PALETTE.skyFill,
  hemisphereGround: PALETTE.groundBounce,
  hemisphereIntensity: 0.45,
  ambientColor: '#8ba6b8',
  ambientIntensity: 0.08,
  environmentIntensity: 0.42,
  defaultExposure: 1.0,
  minExposure: 0.4,
  maxExposure: 2.0,
  skyRadius: 380,
  gullCount: 9,
});

const WORLD_UP = new THREE.Vector3(0, 1, 0);

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uZenithDeep;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform vec3 uSunColor;
uniform vec3 uSunGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uTime;
uniform float uCoverage;
uniform float uCloudOpacity;
uniform float uDetail;

varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  float sd = max(dot(dir, uSunDir), 0.0);

  // Vertical gradient: warm horizon -> peach mid -> teal zenith -> deep teal.
  float up = max(h, 0.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.13, up));
  col = mix(col, uZenith, smoothstep(0.06, 0.4, up));
  col = mix(col, uZenithDeep, smoothstep(0.4, 0.95, up));

  // Warm wash around the sun, hugging the horizon.
  float horizonBand = exp(-up * 5.5);
  float towardSun = pow(sd, 3.0);
  col += uSunGlow * (0.035 + 0.42 * towardSun) * horizonBand;
  col += uSunGlow * pow(sd, 14.0) * 0.24;

  // Sun disc (HDR) + layered halo.
  float disc = smoothstep(0.99930, 0.99962, sd);
  float halo = pow(sd, 240.0) * 0.5 + pow(sd, 42.0) * 0.24 + pow(sd, 8.0) * 0.06;
  col += uSunGlow * halo;
  col = mix(col, uSunColor * 5.0, disc);

  // Stylized drifting clouds projected onto the upper hemisphere.
  if (h > 0.004) {
    vec2 uv = dir.xz / (h + 0.16);
    vec2 wind = vec2(uTime * 0.0065, uTime * 0.0022);
    float n1 = fbm(uv * 1.35 + wind + vec2(3.7, 1.3));
    float n2 = fbm(uv * 2.9 - wind * 1.6 + vec2(11.2, 4.4));
    float shape = n1 * 0.72 + n2 * 0.28;
    float cover = uCoverage - 0.07 * smoothstep(0.55, 0.04, h);
    float cloud = smoothstep(cover, cover + 0.17, shape);
    float body = smoothstep(cover + 0.05, cover + 0.42, shape);

    // Wispy higher layer (quality-scaled) + optional ultra cirrus streaks.
    // Uniform branches keep the low preset cheap on integrated GPUs.
    float wisp = 0.0;
    if (uDetail > 0.5) {
      wisp = smoothstep(0.52, 0.78, fbm(uv * 3.4 + wind * 2.2 + vec2(21.0, 7.0))) * 0.34 * clamp(uDetail, 0.0, 1.0);
    }
    float cirrus = 0.0;
    if (uDetail > 0.9) {
      cirrus = smoothstep(0.56, 0.82, fbm(uv * vec2(1.3, 3.6) + vec2(-wind.x * 0.5, wind.y * 2.4) + vec2(5.0, 33.0))) * 0.26;
    }

    float alpha = clamp(cloud * 0.82 + wisp + cirrus, 0.0, 1.0);
    float lit = pow(max(dot(dir, uSunDir), 0.0), 2.0);
    vec3 cloudCol = mix(uCloudLit, uCloudShade, clamp(body * 0.8 + (1.0 - lit) * 0.16, 0.0, 1.0));
    cloudCol += uSunGlow * lit * 0.38;
    float fade = smoothstep(0.012, 0.17, h);
    col = mix(col, cloudCol, clamp(alpha * fade * uCloudOpacity, 0.0, 1.0));
  }

  // Below the horizon: warm dusty haze.
  if (h < 0.0) {
    float below = smoothstep(0.0, -0.22, h);
    col = mix(col, uBelow, below);
  }

  // Cheap screen-space dither to kill banding in the smooth gradient.
  col += (hash21(gl_FragCoord.xy) - 0.5) / 255.0;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

type SkyUniforms = {
  uSunDir: { value: THREE.Vector3 };
  uZenith: { value: THREE.Color };
  uZenithDeep: { value: THREE.Color };
  uMid: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uBelow: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uSunGlow: { value: THREE.Color };
  uCloudLit: { value: THREE.Color };
  uCloudShade: { value: THREE.Color };
  uTime: { value: number };
  uCoverage: { value: number };
  uCloudOpacity: { value: number };
  uDetail: { value: number };
};

interface GullOrbit {
  radius: number;
  height: number;
  speed: number;
  phase: number;
  drift: number;
}

export class LightingSystem {
  /** Unit vector pointing FROM the scene TOWARDS the sun. */
  readonly sunDirection: THREE.Vector3;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly ambient: THREE.AmbientLight;
  readonly skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly fog: THREE.Fog;
  private readonly background: THREE.Color;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly uniforms: SkyUniforms;
  private readonly gullGroup: THREE.Group;
  private readonly gullPoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly gullOrbits: GullOrbit[] = [];

  private quality: QualityLevel = 'high';
  private exposure: number = LIGHTING_CONFIG.defaultExposure;
  private time = 0;
  private disposed = false;

  // Reused temporaries (no per-frame allocations).
  private readonly _camPos = new THREE.Vector3();
  private readonly _focus = new THREE.Vector3();
  private readonly _snapped = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.sunDirection = new THREE.Vector3(
      LIGHTING_CONFIG.sunDirX,
      LIGHTING_CONFIG.sunDirY,
      LIGHTING_CONFIG.sunDirZ,
    ).normalize();

    // --- Renderer output pipeline -----------------------------------------
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LIGHTING_CONFIG.defaultExposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    // three r186+ folded the soft PCF path into PCFShadowMap (PCFSoftShadowMap is deprecated).
    renderer.shadowMap.type = THREE.PCFShadowMap;

    // --- Sun ----------------------------------------------------------------
    const sun = new THREE.DirectionalLight(LIGHTING_CONFIG.sunColor, LIGHTING_CONFIG.sunIntensity);
    sun.name = 'Sun';
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = LIGHTING_CONFIG.sunDistance * 2 + 120;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.045;
    sun.shadow.radius = 2.2;
    sun.position.copy(this.sunDirection).multiplyScalar(LIGHTING_CONFIG.sunDistance);
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;

    // --- Fill lights --------------------------------------------------------
    const hemi = new THREE.HemisphereLight(
      LIGHTING_CONFIG.hemisphereSky,
      LIGHTING_CONFIG.hemisphereGround,
      LIGHTING_CONFIG.hemisphereIntensity,
    );
    hemi.name = 'SkyFill';
    hemi.position.set(0, 50, 0);
    scene.add(hemi);
    this.hemi = hemi;

    const ambient = new THREE.AmbientLight(LIGHTING_CONFIG.ambientColor, LIGHTING_CONFIG.ambientIntensity);
    ambient.name = 'AmbientFill';
    scene.add(ambient);
    this.ambient = ambient;

    // --- Sky dome -----------------------------------------------------------
    this.uniforms = {
      uSunDir: { value: this.sunDirection.clone() },
      uZenith: { value: new THREE.Color(PALETTE.skyTop) },
      uZenithDeep: { value: new THREE.Color(PALETTE.skyZenithDeep) },
      uMid: { value: new THREE.Color(PALETTE.skyMid) },
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uBelow: { value: new THREE.Color('#dc9a7c') },
      uSunColor: { value: new THREE.Color('#fff1cc') },
      uSunGlow: { value: new THREE.Color(PALETTE.sunGlow) },
      uCloudLit: { value: new THREE.Color('#ffe2c2') },
      uCloudShade: { value: new THREE.Color('#8a6f97') },
      uTime: { value: 0 },
      uCoverage: { value: 0.53 },
      uCloudOpacity: { value: 0.94 },
      uDetail: { value: 0.85 },
    };

    const skyGeometry = new THREE.SphereGeometry(LIGHTING_CONFIG.skyRadius, 48, 24);
    const skyMaterial = new THREE.ShaderMaterial({
      name: 'GriptapeSkyDome',
      uniforms: this.uniforms,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: true,
    });
    const skyDome = new THREE.Mesh(skyGeometry, skyMaterial);
    skyDome.name = 'SkyDome';
    skyDome.frustumCulled = false;
    skyDome.renderOrder = -1000;
    skyDome.matrixAutoUpdate = true;
    scene.add(skyDome);
    this.skyDome = skyDome;

    // --- Fog & background -----------------------------------------------------
    this.fog = new THREE.Fog(PALETTE.fog, 85, 380);
    scene.fog = this.fog;
    this.background = new THREE.Color(PALETTE.skyHorizon);
    scene.background = this.background;

    // --- Image-based lighting from the sky (one-time PMREM capture) ----------
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(skyGeometry, skyMaterial);
    envDome.frustumCulled = false;
    envScene.add(envDome);
    this.envTarget = pmrem.fromScene(envScene, 0.04, 0.1, LIGHTING_CONFIG.skyRadius * 2);
    pmrem.dispose();
    scene.environment = this.envTarget.texture;
    scene.environmentIntensity = LIGHTING_CONFIG.environmentIntensity;

    // --- Gulls (single Points draw call, follows the camera) ------------------
    this.gullGroup = new THREE.Group();
    this.gullGroup.name = 'Gulls';
    const gullGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(LIGHTING_CONFIG.gullCount * 3);
    gullGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const gullTex = makeTextTexture((ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#2c2836';
      ctx.fillStyle = '#2c2836';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = w * 0.085;
      ctx.beginPath();
      ctx.moveTo(w * 0.07, h * 0.62);
      ctx.quadraticCurveTo(w * 0.25, h * 0.3, w * 0.5, h * 0.52);
      ctx.quadraticCurveTo(w * 0.75, h * 0.3, w * 0.93, h * 0.62);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.54, w * 0.055, h * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }, 64, 64);
    const gullMat = new THREE.PointsMaterial({
      map: gullTex,
      size: 3.6,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      fog: false,
      color: '#ffffff',
    });
    const gullPoints = new THREE.Points(gullGeo, gullMat);
    gullPoints.frustumCulled = false;
    gullPoints.renderOrder = -900;
    this.gullGroup.add(gullPoints);
    scene.add(this.gullGroup);
    this.gullPoints = gullPoints;

    for (let i = 0; i < LIGHTING_CONFIG.gullCount; i++) {
      this.gullOrbits.push({
        radius: 62 + (i % 4) * 17 + (i * 3) % 7,
        height: 27 + ((i * 7) % 19),
        speed: (i % 2 === 0 ? 1 : -1) * (0.018 + (i % 3) * 0.007),
        phase: (i / LIGHTING_CONFIG.gullCount) * Math.PI * 2 + (i % 3) * 0.35,
        drift: 3 + (i % 4) * 2,
      });
    }

    this.applyQuality('high');
  }

  /** Applies shadow, fog and cloud-detail settings for a quality level. */
  applyQuality(quality: QualityLevel): void {
    if (this.disposed) return;
    const preset = getQualityPreset(quality);
    this.quality = quality;

    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.castShadow = preset.shadows;

    const shadow = this.sun.shadow;
    const size = preset.shadowMapSize;
    if (shadow.mapSize.x !== size || shadow.mapSize.y !== size) {
      sunDisposeShadowMap(shadow);
      shadow.mapSize.set(size, size);
    }
    const d = preset.shadowDistance;
    const cam = shadow.camera;
    cam.left = -d;
    cam.right = d;
    cam.top = d;
    cam.bottom = -d;
    cam.near = 1;
    cam.far = LIGHTING_CONFIG.sunDistance * 2 + d + 30;
    cam.updateProjectionMatrix();
    shadow.bias = -0.0004;
    shadow.normalBias = quality === 'low' ? 0.06 : 0.045;
    shadow.needsUpdate = true;

    this.fog.near = preset.fogNear;
    this.fog.far = preset.fogFar;
    this.uniforms.uDetail.value = preset.cloudLayers >= 3 ? 1 : preset.cloudLayers === 2 ? 0.85 : 0.35;
  }

  /**
   * Per-render-frame update. Moves the sky dome + gulls with the camera, drifts
   * clouds, fits the sun shadow frustum around `focus`, and slowly scrolls the
   * shared water textures. Pass `elapsed` (seconds) to drive animation from a
   * deterministic clock; otherwise internal time accumulates `dt`.
   */
  update(dt: number, camera: THREE.Camera, focus: Vec3, elapsed?: number): void {
    if (this.disposed) return;
    const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    if (elapsed !== undefined && Number.isFinite(elapsed)) {
      this.time = Math.max(0, elapsed);
    } else {
      this.time += safeDt;
    }
    this.uniforms.uTime.value = this.time;

    camera.getWorldPosition(this._camPos);
    this.skyDome.position.copy(this._camPos);
    this.gullGroup.position.set(this._camPos.x, 0, this._camPos.z);
    this.updateGulls();
    this.fitShadow(focus);
    this.animateWater(safeDt);
  }

  /** Sets tone-mapping exposure (clamped to 0.4–2.0). */
  setExposure(v: number): void {
    if (!Number.isFinite(v)) return;
    this.exposure = Math.max(LIGHTING_CONFIG.minExposure, Math.min(LIGHTING_CONFIG.maxExposure, v));
    this.renderer.toneMappingExposure = this.exposure;
  }

  getExposure(): number {
    return this.exposure;
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  /** Removes scene objects/lights and frees GPU resources owned by this system. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const scene = this.scene;
    scene.remove(this.sun);
    scene.remove(this.sun.target);
    scene.remove(this.hemi);
    scene.remove(this.ambient);
    scene.remove(this.skyDome);
    scene.remove(this.gullGroup);
    sunDisposeShadowMap(this.sun.shadow);
    this.sun.dispose();
    this.hemi.dispose();
    this.ambient.dispose();
    this.skyDome.geometry.dispose();
    this.skyDome.material.dispose();
    this.gullPoints.geometry.dispose();
    this.gullPoints.material.map?.dispose();
    this.gullPoints.material.dispose();
    this.envTarget.dispose();
    if (scene.fog === this.fog) scene.fog = null;
    if (scene.background === this.background) scene.background = null;
    if (scene.environment === this.envTarget.texture) {
      scene.environment = null;
      scene.environmentIntensity = 1;
    }
  }

  // --- Internals -------------------------------------------------------------
  private fitShadow(focus: Vec3): void {
    if (!this.sun.castShadow) return;
    const preset = getQualityPreset(this.quality);
    const half = preset.shadowDistance;
    const mapSize = this.sun.shadow.mapSize.x || preset.shadowMapSize;
    const texel = (half * 2) / Math.max(1, mapSize);

    this._focus.set(focus.x, focus.y, focus.z);

    // Light-space basis matching Object3D.lookAt (up = world up).
    this._right.crossVectors(WORLD_UP, this.sunDirection);
    if (this._right.lengthSq() < 1e-8) this._right.set(1, 0, 0);
    else this._right.normalize();
    this._up.crossVectors(this.sunDirection, this._right).normalize();

    // Snap to whole shadow texels so static shadows do not shimmer while moving.
    const rx = this._focus.dot(this._right);
    const uy = this._focus.dot(this._up);
    const dx = Math.round(rx / texel) * texel - rx;
    const dy = Math.round(uy / texel) * texel - uy;
    this._snapped.copy(this._focus).addScaledVector(this._right, dx).addScaledVector(this._up, dy);

    this.sun.target.position.copy(this._snapped);
    this.sun.position.copy(this._snapped).addScaledVector(this.sunDirection, LIGHTING_CONFIG.sunDistance);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  private updateGulls(): void {
    const attr = this.gullPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = this.time;
    for (let i = 0; i < this.gullOrbits.length; i++) {
      const g = this.gullOrbits[i];
      const a = g.phase + t * g.speed;
      const r = g.radius + Math.sin(t * 0.06 + g.phase) * g.drift;
      arr[i * 3] = Math.cos(a) * r;
      arr[i * 3 + 1] = g.height + Math.sin(t * 0.33 + g.phase * 2.1) * 1.8;
      arr[i * 3 + 2] = Math.sin(a) * r;
    }
    attr.needsUpdate = true;
  }

  private animateWater(dt: number): void {
    if (dt <= 0) return;
    const water = materials.water;
    if (!(water instanceof THREE.MeshStandardMaterial)) return;
    const scroll = (tex: THREE.Texture | null): void => {
      if (!tex) return;
      tex.offset.x = (tex.offset.x + dt * 0.007) % 1;
      tex.offset.y = (tex.offset.y + dt * 0.013) % 1;
    };
    scroll(water.map);
    if (water.bumpMap !== water.map) scroll(water.bumpMap);
  }
}

function sunDisposeShadowMap(shadow: THREE.DirectionalLightShadow): void {
  if (shadow.map) {
    shadow.map.dispose();
    shadow.map = null;
  }
}
