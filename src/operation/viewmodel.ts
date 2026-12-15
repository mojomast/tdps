/**
 * GRIPTAPE — OPERATION KICKFLIP first-person viewmodel.
 *
 * Camera-local first-person rig rendered inside a world-space `group` that
 * copies the active camera's world pose every frame (so it can live directly
 * in the main scene without being parented to the camera):
 *
 *   group (world pose = camera world pose)
 *     rig (camera-local animated root)
 *       weaponMount (pose-animated weapon + procedural weapon model)
 *       arm_left / arm_right (rolled denim + leather sleeves, fingerless
 *         tactical gloves with star-spangle patches, wrist energy cell)
 *       shell casings (pooled, ejected on fire)
 *     flashGroup (muzzle flash sprite + energy vent ring, placed at the muzzle)
 *
 * The viewmodel owns all arm geometry/materials and the muzzle flash texture;
 * weapon geometry is delegated to `models/weaponModels.ts`.
 *
 * Owner: Team J (viewmodel).
 */
import * as THREE from 'three';
import type { BoardState, PlayerState } from '../contracts';
import type { AbilityId, WeaponAppearance } from '../contracts/operation';
import { clamp, clamp01, damp, lerp, wrapAngle } from '../core/math';
import {
  applyWeaponAppearance,
  buildWeaponModel,
  disposeWeaponModel,
  getMuzzleWorld,
  updateWeaponModel,
} from './models/weaponModels';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ViewmodelContext {
  player: PlayerState;
  board: BoardState;
  camera: THREE.PerspectiveCamera;
  firing: boolean;
  firePulse: number;
  aiming: boolean;
  reloading: boolean;
  reloadProgress: number;
  charge: number;
  switching: boolean;
  switchProgress: number;
  inspect: boolean;
  abilityActive: boolean;
  overdrive: number;
  timeScale: number;
  settings?: {
    viewmodelMovement?: number;
    cameraShake?: number;
    fov?: number;
    motionBlur?: number;
    screenEffects?: number;
    slowMoIntensity?: number;
  };
}

export interface WeaponViewModelOptions {
  /** Scene the world-space `group` is added to (optional; caller may add it manually). */
  scene?: THREE.Scene;
  camera?: THREE.PerspectiveCamera;
  quality?: 'low' | 'medium' | 'high' | 'ultra';
}

export interface ViewmodelDebugState {
  weaponId: string;
  visible: boolean;
  recoil: number;
  reloadDrop: number;
  swayX: number;
  swayY: number;
  bob: number;
  inspectAmount: number;
  armMeshes: number;
  finite: boolean;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const DEFAULT_WEAPON_ID = 'liberty-belle';

/** Resting low-right pose (camera-local: +X right, +Y up, −Z forward). */
const HIP_POS = new THREE.Vector3(0.168, -0.152, -0.405);
const HIP_EULER = new THREE.Euler(0.035, 0.115, -0.05, 'YXZ');
/** Aim-down-sights pose: centered, slightly closer to the eye. */
const AIM_POS = new THREE.Vector3(0.008, -0.094, -0.335);
const AIM_EULER = new THREE.Euler(0.0, 0.012, 0.0, 'YXZ');

/**
 * Default hand anchors in weaponMount-local metres. Refined per weapon from
 * `model.length` (weaponModels keeps the origin at the grip / centre of mass
 * with the barrel along −Z), so long guns get a forward support hand.
 */
const DEFAULT_RIGHT_ANCHOR = new THREE.Vector3(0.008, -0.036, 0.02);
const DEFAULT_LEFT_ANCHOR = new THREE.Vector3(-0.024, -0.044, 0.004);

const RELOAD_TIME = 1.15;
const SWITCH_TIME = 0.62;
const INSPECT_TIME = 1.75;
const ABILITY_TIME = 1.3;
const MAX_CASINGS = 5;

const ABILITY_COLORS: Record<AbilityId, THREE.Color> = {
  'bullet-time': new THREE.Color(0x5fd0ff),
  'freedom-overdrive': new THREE.Color(0xffc23d),
  'eagle-vision': new THREE.Color(0xff9a3c),
  'gravity-vacation': new THREE.Color(0xb07cff),
  'american-dream': new THREE.Color(0x6cff8f),
};
const OVERDRIVE_COLOR = new THREE.Color(0xffd24a);
const BASE_GLOW_COLOR = new THREE.Color(0x46b8e8);
const FLASH_COLOR = new THREE.Color(0xffc46b);

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function finite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clampSigned(v: number, limit: number): number {
  return v < -limit ? -limit : v > limit ? limit : v;
}

function createFlashTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const core = Math.exp(-r * r * 9);
      const streakX = Math.exp(-Math.abs(ny) * 30) * Math.exp(-Math.abs(nx) * 2.4);
      const streakY = Math.exp(-Math.abs(nx) * 30) * Math.exp(-Math.abs(ny) * 2.4);
      const a = Math.min(1, core * 0.95 + (streakX + streakY) * 0.7);
      if (a < 0.015) continue;
      const i = (y * size + x) * 4;
      const warm = Math.min(1, core * 1.3);
      data[i] = 255;
      data[i + 1] = Math.round(190 + 55 * warm);
      data[i + 2] = Math.round(80 + 140 * warm);
      data[i + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createStarGeometry(outer: number, inner: number, points = 5): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / total) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  // Lay the star flat, facing +Y (tilted so its "up" points forward −Z).
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function sleeveRadius(z: number): number {
  return lerp(0.059, 0.086, clamp01((z - 0.072) / 0.46));
}

// ---------------------------------------------------------------------------
// Internal rig types
// ---------------------------------------------------------------------------

interface ArmMaterials {
  denimR: THREE.MeshStandardMaterial;
  denimL: THREE.MeshStandardMaterial;
  rollR: THREE.MeshStandardMaterial;
  rollL: THREE.MeshStandardMaterial;
  thread: THREE.MeshStandardMaterial;
  lining: THREE.MeshStandardMaterial;
  leather: THREE.MeshStandardMaterial;
  glove: THREE.MeshStandardMaterial;
  glovePad: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  strap: THREE.MeshStandardMaterial;
  starCream: THREE.MeshStandardMaterial;
  starRed: THREE.MeshStandardMaterial;
  starBlue: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  cellHousing: THREE.MeshStandardMaterial;
  cellGlow: THREE.MeshStandardMaterial;
  casing: THREE.MeshStandardMaterial;
}

interface ArmRig {
  side: 'left' | 'right';
  root: THREE.Group;
  detail: THREE.Group;
  meshes: number;
}

interface Casing {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

// ---------------------------------------------------------------------------
// WeaponViewModel
// ---------------------------------------------------------------------------

export class WeaponViewModel {
  /** World-space root (world pose copies the camera each update; children are camera-local). */
  readonly group = new THREE.Group();

  private readonly rig = new THREE.Group();
  private readonly weaponMount = new THREE.Group();
  private readonly flashGroup = new THREE.Group();
  private readonly armRigs: ArmRig[] = [];

  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private readonly quality: 'low' | 'medium' | 'high' | 'ultra';

  // Weapon model
  private weaponId = '';
  private appearance: WeaponAppearance | undefined;
  private weaponModel: THREE.Group | null = null;
  /** First-person fit scale applied on top of the model root scale (1 = untouched). */
  private weaponScale = 1;

  // Visibility / lifecycle
  private visible = true;
  private disposed = false;

  // Owned resources
  private readonly mats: ArmMaterials;
  private readonly flashTexture: THREE.DataTexture;
  private readonly flashMat: THREE.SpriteMaterial;
  private readonly ventMat: THREE.MeshBasicMaterial;
  private readonly ownedGeometries = new Set<THREE.BufferGeometry>();
  private readonly ownedMaterials = new Set<THREE.Material>();
  private readonly flashSprite: THREE.Sprite;
  private readonly ventRing: THREE.Mesh;
  private readonly casings: Casing[] = [];
  private casingCursor = 0;
  private armMeshCount = 0;

  // Animation state
  private time = 0;
  private recoil = 0;
  private recoilVel = 0;
  private flash = 0;
  private flashStrength = 1;
  private reloadTimer = 0;
  private switchTimer = 0;
  private inspectTimer = 0;
  private abilityTimer = 0;
  private abilityKind: AbilityId | null = null;

  private reloadDrop = 0;
  private switchDrop = 0;
  private inspectAmount = 0;
  private aimBlend = 0;
  private grindBlend = 0;
  private manualBlend = 0;
  private airBlend = 0;
  private bailBlend = 0;
  private firingBlend = 0;
  private glow = 0;
  private chargeBlend = 0;

  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  private bobValue = 0;
  private yawRate = 0;
  private prevYaw = 0;
  private hasPrevYaw = false;

  private trickRoll = 0;
  private trickPitch = 0;
  private landingSpring = 0;
  private landingSpringVel = 0;
  private prevLanding = 0;

  private readonly cellColor = BASE_GLOW_COLOR.clone();
  private rngState = 0x1a2b3c4d;

  // Scratch (zero per-frame allocations)
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _shoulderL = new THREE.Vector3();
  private readonly _shoulderR = new THREE.Vector3();
  private readonly _handL = new THREE.Vector3();
  private readonly _handR = new THREE.Vector3();
  private readonly rightAnchor = DEFAULT_RIGHT_ANCHOR.clone();
  private readonly leftAnchor = DEFAULT_LEFT_ANCHOR.clone();
  private readonly ejectLocal = new THREE.Vector3(0.02, -0.005, -0.02);
  private readonly _qAlign = new THREE.Quaternion();
  private readonly _qRoll = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _muzzleWorld = new THREE.Vector3();
  private readonly _muzzleOut = new THREE.Vector3();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _box = new THREE.Box3();
  private readonly _size = new THREE.Vector3();

  constructor(options: WeaponViewModelOptions = {}) {
    this.quality = options.quality ?? 'high';
    this.scene = options.scene ?? null;
    this.camera = options.camera ?? null;

    this.group.name = 'weaponViewmodel';
    this.rig.name = 'viewmodelRig';
    this.weaponMount.name = 'weaponMount';
    this.weaponMount.rotation.order = 'YXZ';
    this.flashGroup.name = 'viewmodelMuzzleFlash';
    this.flashGroup.visible = false;

    this.group.add(this.rig);
    this.rig.add(this.weaponMount);

    // --- Materials -----------------------------------------------------------
    const std = (
      color: number,
      roughness: number,
      metalness: number,
      extra: Partial<THREE.MeshStandardMaterialParameters> = {},
    ): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
      this.ownedMaterials.add(m);
      return m;
    };
    this.mats = {
      denimR: std(0x2f4a7c, 0.93, 0.02),
      denimL: std(0x333a4a, 0.93, 0.02),
      rollR: std(0x4d6ea6, 0.9, 0.02),
      rollL: std(0x515c73, 0.9, 0.02),
      thread: std(0xc7b68f, 0.85, 0.02),
      lining: std(0xe8dcc2, 0.95, 0.0),
      leather: std(0x3b2822, 0.52, 0.1),
      glove: std(0x1c1f26, 0.86, 0.04),
      glovePad: std(0x8a765a, 0.82, 0.04),
      plate: std(0x4d535d, 0.42, 0.38),
      skin: std(0xd49a72, 0.68, 0.02),
      strap: std(0x7c6446, 0.82, 0.04),
      starCream: std(0xf4e9cf, 0.7, 0.02),
      starRed: std(0xc63b2f, 0.68, 0.03),
      starBlue: std(0x27427c, 0.7, 0.03),
      metal: std(0x9aa1aa, 0.34, 0.78),
      cellHousing: std(0x232832, 0.5, 0.55),
      cellGlow: std(0x0b1016, 0.3, 0.1, { emissive: BASE_GLOW_COLOR.clone(), emissiveIntensity: 0.8 }),
      casing: std(0xd9a94b, 0.3, 0.85),
    };

    // --- Arms ----------------------------------------------------------------
    this.armRigs.push(this.buildArm('left'));
    this.armRigs.push(this.buildArm('right'));
    for (const arm of this.armRigs) {
      this.rig.add(arm.root);
      this.armMeshCount += arm.meshes;
    }

    // --- Muzzle flash + energy vent (children of the world root, camera-local coords) ---
    this.flashTexture = createFlashTexture();
    this.flashMat = new THREE.SpriteMaterial({
      map: this.flashTexture,
      color: 0xfff1c8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.ownedMaterials.add(this.flashMat);
    this.ventMat = new THREE.MeshBasicMaterial({
      color: 0xffc46b,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.ownedMaterials.add(this.ventMat);

    this.flashSprite = new THREE.Sprite(this.flashMat);
    this.flashSprite.name = 'muzzleFlashSprite';
    this.flashSprite.scale.set(0.2, 0.2, 1);
    this.flashSprite.renderOrder = 52;
    this.flashGroup.add(this.flashSprite);

    const ringGeo = new THREE.TorusGeometry(0.5, 0.07, 8, 22);
    this.ownedGeometries.add(ringGeo);
    this.ventRing = new THREE.Mesh(ringGeo, this.ventMat);
    this.ventRing.name = 'muzzleVentRing';
    this.ventRing.renderOrder = 51;
    this.flashGroup.add(this.ventRing);

    this.group.add(this.flashGroup);

    // --- Shell casings pool ---------------------------------------------------
    const casingGeo = new THREE.BoxGeometry(0.011, 0.011, 0.026);
    this.ownedGeometries.add(casingGeo);
    for (let i = 0; i < MAX_CASINGS; i++) {
      const mesh = new THREE.Mesh(casingGeo, this.mats.casing);
      mesh.name = `casing_${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.rig.add(mesh);
      this.casings.push({
        mesh,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        life: 0,
        maxLife: 0.75,
        active: false,
      });
    }

    this.applyQuality();
    this.reset();

    if (options.scene) options.scene.add(this.group);
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /** Assign the camera whose world pose the root group copies each update. */
  setCamera(camera: THREE.PerspectiveCamera): void {
    this.camera = camera ?? null;
  }

  /** Equip a weapon (procedural model from weaponModels). Re-applies appearance live. */
  setWeapon(weaponId: string, appearance?: WeaponAppearance): void {
    if (this.disposed) return;
    const id = typeof weaponId === 'string' && weaponId.length > 0 ? weaponId : DEFAULT_WEAPON_ID;
    if (this.weaponModel && id === this.weaponId) {
      if (appearance && appearance !== this.appearance) {
        this.appearance = appearance;
        try {
          applyWeaponAppearance(this.weaponModel, appearance);
        } catch {
          /* keep the previous look if a module rejects a partial appearance */
        }
      }
      return;
    }
    if (this.weaponModel) {
      this.weaponModel.removeFromParent();
      try {
        disposeWeaponModel(this.weaponModel);
      } catch {
        /* ignore */
      }
      this.weaponModel = null;
    }
    this.weaponId = id;
    this.appearance = appearance;
    let model: THREE.Group | null = null;
    try {
      model = buildWeaponModel(id, appearance);
    } catch {
      model = null;
    }
    this.weaponScale = 1;
    if (model) {
      if (!model.name) model.name = `weaponModel_${id}`;
      model.traverse((obj) => {
        obj.frustumCulled = false;
      });
      // First-person fit: oversized launchers/cannons are scaled down so the
      // viewmodel keeps a modest, readable footprint below/right of the crosshair.
      try {
        model.updateMatrixWorld(true);
        this._box.setFromObject(model);
        this._box.getSize(this._size);
        let k = 1;
        if (this._size.z > 0.001) k = Math.min(k, 0.92 / this._size.z);
        if (this._size.y > 0.001) k = Math.min(k, 0.38 / this._size.y);
        if (this._size.x > 0.001) k = Math.min(k, 0.62 / this._size.x);
        this.weaponScale = clamp(k, 0.22, 1);
        if (this.weaponScale < 0.999) model.scale.multiplyScalar(this.weaponScale);
      } catch {
        this.weaponScale = 1;
      }
      this.weaponMount.add(model);
      this.weaponModel = model;
    }
    this.updateGripAnchors();
  }

  /** Estimate hand grip + support anchors from the mounted weapon's effective (displayed) length. */
  private updateGripAnchors(): void {
    if (!this.weaponModel) {
      this.rightAnchor.copy(DEFAULT_RIGHT_ANCHOR);
      this.leftAnchor.copy(DEFAULT_LEFT_ANCHOR);
      this.ejectLocal.set(0.02, -0.005, -0.02);
      return;
    }
    const ud = this.weaponModel.userData as { length?: unknown; designLength?: unknown; baseScale?: unknown } | undefined;
    let len = finite(ud?.length, 0);
    if (!(len > 0.05)) {
      const design = finite(ud?.designLength, 0.6);
      const scale = finite(ud?.baseScale, 1);
      len = design * scale;
    }
    len = clamp(len * this.weaponScale, 0.1, 1.2);
    const long = clamp01((len - 0.3) / 0.52);
    const gripY = -0.12 * len;
    const gripZ = lerp(0.1, 0.235, long) * len;
    this.rightAnchor.set(0.008, gripY - 0.004, gripZ + 0.002);
    const leftZ = gripZ - 0.045 - long * 0.225;
    const leftX = lerp(-0.043, -0.032, long);
    const leftY = lerp(gripY - 0.008, 0.02 * len - 0.055, clamp01((len - 0.35) / 0.5));
    this.leftAnchor.set(leftX, leftY, leftZ);
    this.ejectLocal.set(0.022, gripY + 0.032, gripZ - 0.045);
  }

  /** The equipped model has exactly one owner and one visible parent across camera cuts. */
  setCarryMount(mount: THREE.Group | null): THREE.Group | null {
    const model = this.weaponModel;
    const parent = mount ?? this.weaponMount;
    if (model && model.parent !== parent) parent.add(model);
    return model;
  }

  copyHandAnchors(left: THREE.Vector3, right: THREE.Vector3): void {
    left.copy(this.leftAnchor);
    right.copy(this.rightAnchor);
  }

  setVisible(visible: boolean): void {
    this.visible = visible === true;
    this.group.visible = this.visible && !this.disposed;
  }

  /** Recoil kick + muzzle flash + vent ring + ejected casing. `strength` ~0.3..2. */
  triggerFire(strength = 1): void {
    if (this.disposed) return;
    const s = clamp(finite(strength, 1), 0.1, 2.5);
    this.recoilVel = clamp(this.recoilVel + 8.5 * s, -20, 24);
    this.flash = 1;
    this.flashStrength = clamp(s, 0.4, 1.8);
    this.ejectCasing(s);
  }

  triggerReload(): void {
    if (this.disposed) return;
    this.reloadTimer = RELOAD_TIME;
  }

  triggerSwitch(): void {
    if (this.disposed) return;
    this.switchTimer = SWITCH_TIME;
  }

  triggerInspect(): void {
    if (this.disposed) return;
    this.inspectTimer = INSPECT_TIME;
  }

  triggerAbility(id: AbilityId): void {
    if (this.disposed) return;
    this.abilityKind = id;
    this.abilityTimer = ABILITY_TIME;
  }

  /**
   * Advance the viewmodel for one frame. Safe to call without a camera/scene
   * (internal state still updates and stays finite).
   */
  update(dt: number, ctx: ViewmodelContext): void {
    if (this.disposed) return;
    const rawDt = finite(dt, 0);
    const d = clamp(rawDt, 0, 0.1);
    const c = (ctx ?? {}) as Partial<ViewmodelContext>;
    const player = (c.player ?? {}) as Partial<PlayerState>;
    const board = (c.board ?? {}) as Partial<BoardState>;
    const settings = c.settings ?? {};
    const mv = clamp(finite(settings.viewmodelMovement, 1), 0, 1.5);
    const timeScale = clamp(finite(c.timeScale, 1), 0.05, 3);
    // Slow motion scales secondary animation (recoil, bob, casings) but not timers.
    const aDt = d * (0.3 + 0.7 * clamp(timeScale, 0.05, 1));
    this.time += d;

    // --- Timers ----------------------------------------------------------------
    this.reloadTimer = Math.max(0, this.reloadTimer - d);
    this.switchTimer = Math.max(0, this.switchTimer - d);
    this.inspectTimer = Math.max(0, this.inspectTimer - d);
    this.abilityTimer = Math.max(0, this.abilityTimer - d);

    // --- Context sanitisation ----------------------------------------------------
    const firing = c.firing === true;
    const firePulse = clamp01(finite(c.firePulse, 0));
    const aiming = c.aiming === true;
    const reloading = c.reloading === true;
    const reloadProgress = clamp01(finite(c.reloadProgress, 0));
    const charge = clamp01(finite(c.charge, 0));
    const switching = c.switching === true;
    const switchProgress = clamp01(finite(c.switchProgress, 0));
    const inspectHeld = c.inspect === true;
    const abilityActive = c.abilityActive === true;
    const overdrive = clamp01(finite(c.overdrive, 0));

    const yaw = finite(player.yaw, 0);
    const mode = (player.mode ?? 'ground') as PlayerState['mode'];
    const vel = player.velocity as Partial<{ x: number; y: number; z: number }> | undefined;
    const velMag = Math.hypot(finite(vel?.x, 0), finite(vel?.y, 0), finite(vel?.z, 0));
    const speed = Math.max(0, finite(player.speed, 0) || velMag);
    const speedNorm = clamp(speed / 12, 0, 1.5);
    const grounded = player.grounded !== false && mode === 'ground';
    const pushing = player.pushing === true ? 1 : 0;
    const braking = player.braking === true ? 1 : 0;
    const crouch = clamp01(finite(player.crouch, 0));
    const jumpCharge = clamp01(finite(player.jumpCharge, 0));
    const landing = clamp01(finite(player.landingCompression, 0));
    const balance = clamp(finite(player.balance, 0), -1, 1);

    // --- Smoothed blend weights -----------------------------------------------
    this.aimBlend += ((aiming ? 1 : 0) - this.aimBlend) * damp(14, d);
    this.grindBlend += ((mode === 'grind' ? 1 : 0) - this.grindBlend) * damp(9, d);
    this.manualBlend += ((mode === 'manual' ? 1 : 0) - this.manualBlend) * damp(9, d);
    this.airBlend += ((mode === 'air' ? 1 : 0) - this.airBlend) * damp(8, d);
    this.bailBlend += ((mode === 'bail' ? 1 : 0) - this.bailBlend) * damp(10, d);
    this.firingBlend += ((firing ? 1 : 0) - this.firingBlend) * damp(18, d);
    this.chargeBlend += (charge - this.chargeBlend) * damp(10, d);

    // --- Yaw rate (carve / spin inertia) ----------------------------------------
    if (!this.hasPrevYaw) {
      this.prevYaw = yaw;
      this.hasPrevYaw = true;
    }
    const yawDelta = wrapAngle(yaw - this.prevYaw);
    this.prevYaw = yaw;
    const rawYawRate = d > 1e-4 ? clamp(yawDelta / d, -5, 5) : 0;
    this.yawRate += (rawYawRate - this.yawRate) * damp(11, d);
    const carveN = clamp(this.yawRate / 2.6, -1, 1); // + = turning left

    // --- Sway (scaled by viewmodelMovement setting: 0 = frozen, 1.5 = strong) ----
    const balanceSway = balance * (0.45 * this.manualBlend + 0.3 * this.grindBlend);
    const targetSwayX = clampSigned(carveN * 0.95 + balanceSway, 1.4) * mv;
    const targetSwayY =
      clampSigned(
        (pushing * 0.5 - braking * 0.8) * (0.35 + 0.65 * clamp01(speedNorm)) + landing * 0.9 - jumpCharge * 0.45,
        1.2,
      ) * mv;
    this.swayX += (targetSwayX - this.swayX) * damp(8, d);
    this.swayY += (targetSwayY - this.swayY) * damp(8, d);
    if (mv <= 0.0001) {
      // Guarantee a truly static hold at viewmodelMovement = 0.
      this.swayX = 0;
      this.swayY = 0;
    }

    // --- Bob -------------------------------------------------------------------
    const groundedMoving = grounded ? clamp01(speed / 2.2) : 0;
    const bobRate = 5.2 + 0.62 * Math.min(speed, 16);
    this.bobPhase = (this.bobPhase + d * bobRate) % (Math.PI * 2);
    const bobAmp = mv * (0.22 + 0.78 * clamp01(speed / 9)) * (0.3 + 0.7 * groundedMoving);
    this.bobValue = Math.sin(this.bobPhase * 2) * bobAmp;
    const bobX = Math.sin(this.bobPhase) * bobAmp * 0.6;

    // --- Landing spring -----------------------------------------------------------
    const landingDelta = landing - this.prevLanding;
    if (landingDelta > 0.04) this.landingSpringVel -= clamp(landingDelta, 0, 1) * 6.5;
    this.prevLanding = landing;

    // --- Reload / switch / inspect / ability curves --------------------------------
    const reloadCtx = reloading ? Math.sin(Math.PI * reloadProgress) : 0;
    const reloadP = this.reloadTimer > 0 ? clamp01(1 - this.reloadTimer / RELOAD_TIME) : 0;
    const reloadManual = this.reloadTimer > 0 ? Math.sin(Math.PI * reloadP) : 0;
    // The game clock wins over the preview timer, including in slow motion.
    if (reloading) this.reloadTimer = 0;
    this.reloadDrop = clamp01(reloading ? reloadCtx : reloadManual);

    const switchCtx = switching ? Math.sin(Math.PI * switchProgress) : 0;
    const switchP = this.switchTimer > 0 ? clamp01(1 - this.switchTimer / SWITCH_TIME) : 0;
    const switchManual = this.switchTimer > 0 ? Math.sin(Math.PI * switchP) : 0;
    this.switchDrop = clamp01(Math.max(switchCtx, switchManual));

    const inspectP = this.inspectTimer > 0 ? clamp01(1 - this.inspectTimer / INSPECT_TIME) : 0;
    const inspectManual = this.inspectTimer > 0 ? Math.sin(Math.PI * inspectP) : 0;
    const inspectCtx = inspectHeld ? 0.82 + 0.18 * Math.sin(this.time * 2.1) : 0;
    this.inspectAmount = clamp01(Math.max(inspectManual, inspectCtx));

    const abilityP = this.abilityTimer > 0 ? clamp01(1 - this.abilityTimer / ABILITY_TIME) : 0;
    const abilityEnv = this.abilityTimer > 0 ? Math.sin(Math.PI * abilityP) : 0;
    const abilityTwist = this.abilityTimer > 0 ? Math.sin(Math.PI * 2 * abilityP) * Math.sin(Math.PI * abilityP) : 0;

    // --- Trick tilt / trail (from board pose) --------------------------------------
    const trickActive = typeof board.activeTrickId === 'string' && board.activeTrickId.length > 0;
    const bRoll = clamp(finite(board.roll, 0), -1.2, 1.2);
    const bPitch = clamp(finite(board.pitch, 0), -1.2, 1.2);
    const spinPhase = trickActive
      ? Math.sin((finite(board.flipProgress, 0) + finite(board.shoveProgress, 0)) * Math.PI * 2)
      : 0;
    const trickWeight = trickActive ? 1 : this.airBlend * 0.5;
    const trickRollTarget = clampSigned((bRoll * 0.75 + spinPhase * 0.5) * trickWeight, 1.2);
    const trickPitchTarget = clampSigned(bPitch * 0.7 * trickWeight, 1.0);
    this.trickRoll += (trickRollTarget - this.trickRoll) * damp(10, d);
    this.trickPitch += (trickPitchTarget - this.trickPitch) * damp(10, d);

    // --- Springs (recoil + landing), fixed substeps for stability -------------------
    let remaining = d;
    let guard = 0;
    while (remaining > 1e-5 && guard < 24) {
      const h = Math.min(remaining, 1 / 100);
      remaining -= h;
      guard++;
      this.recoilVel += (-112 * this.recoil - 18 * this.recoilVel) * h;
      this.recoil += this.recoilVel * h;
      this.landingSpringVel += (-150 * this.landingSpring - 17 * this.landingSpringVel) * h;
      this.landingSpring += this.landingSpringVel * h;
    }
    this.recoil = clamp(this.recoil, -0.25, 1.6);
    this.landingSpring = clamp(this.landingSpring, -0.6, 0.6);

    // --- Muzzle flash decay -----------------------------------------------------
    this.flash = Math.max(0, this.flash - aDt * 13.5);

    // --- Energy glow colour/intensity -------------------------------------------
    let colorTarget: THREE.Color | null = null;
    if (this.abilityTimer > 0 && this.abilityKind && ABILITY_COLORS[this.abilityKind]) {
      colorTarget = ABILITY_COLORS[this.abilityKind];
    } else if (overdrive > 0.04) {
      colorTarget = OVERDRIVE_COLOR;
    }
    if (colorTarget) this.cellColor.lerp(colorTarget, damp(9, d));
    else this.cellColor.lerp(BASE_GLOW_COLOR, damp(4, d));
    const pulse = 0.5 + 0.5 * Math.sin(this.time * (this.abilityTimer > 0 ? 16 : 9));
    const glowTarget = clamp(
      0.1 +
        abilityEnv +
        (abilityActive ? 0.5 + 0.3 * pulse : 0) +
        overdrive * (0.6 + 0.4 * pulse) +
        charge * 0.6 +
        this.flash * 0.35 +
        this.recoil * 0.25,
      0,
      2.2,
    );
    this.glow += (glowTarget - this.glow) * damp(10, d);
    this.applyGlow();

    // --- Compose weapon pose (camera-local) -------------------------------------
    const aim = this.aimBlend;
    const baseX = lerp(HIP_POS.x, AIM_POS.x, aim);
    const baseY = lerp(HIP_POS.y, AIM_POS.y, aim);
    const baseZ = lerp(HIP_POS.z, AIM_POS.z, aim) - Math.max(0, this.rightAnchor.z - 0.07);
    let rx = lerp(HIP_EULER.x, AIM_EULER.x, aim);
    let ry = lerp(HIP_EULER.y, AIM_EULER.y, aim);
    let rz = lerp(HIP_EULER.z, AIM_EULER.z, aim);

    const brScale = 0.35 + 0.65 * mv;
    const rock = 0.15 + 0.85 * mv;
    const flare = Math.max(this.flash * this.flashStrength, firePulse * 0.85);
    const speedTuck = clamp01(speedNorm) * (grounded ? 1 : 0.4);

    // Idle breathing personality.
    let x = Math.sin(this.time * 1.12) * 0.0014 * brScale;
    let y = Math.sin(this.time * 1.9 + 0.6) * 0.0019 * brScale;
    let z = 0;
    rx += Math.sin(this.time * 1.5 + 0.4) * 0.008 * brScale;
    ry += Math.sin(this.time * 0.8) * 0.006 * brScale;
    rz += Math.sin(this.time * 1.2 + 1.1) * 0.008 * brScale;

    // Movement sway + bob.
    x += this.swayX * 0.022 + bobX * 0.0045;
    y += this.swayY * 0.012 + this.bobValue * 0.005;
    ry += -this.swayX * 0.045;
    rz += -this.swayX * 0.04 + bobX * 0.012;
    rx += this.bobValue * 0.008;

    // Speed lean + crouch + landing.
    y += -0.008 * speedTuck - 0.011 * crouch;
    z += 0.010 * speedTuck;
    rx += 0.02 * speedTuck + 0.018 * crouch - 0.032 * landing - this.landingSpring * 0.02;
    y += -0.013 * landing + this.landingSpring * 0.012;
    rz += carveN * 0.05 * mv;

    // Airborne: tuck / lift.
    y += 0.024 * this.airBlend;
    z += 0.008 * this.airBlend;
    x += 0.006 * this.airBlend * mv;
    rx += 0.055 * this.airBlend;
    rz += -0.032 * this.airBlend;

    // Grind: low guard.
    y += -0.034 * this.grindBlend;
    rx += -0.035 * this.grindBlend;
    rz += -balance * 0.115 * this.grindBlend * rock;
    x += balance * 0.02 * this.grindBlend * mv;

    // Manual: balance rock + tiny wobble.
    y += 0.012 * this.manualBlend;
    x += balance * 0.032 * this.manualBlend * mv;
    rz += -balance * 0.16 * this.manualBlend * rock + Math.sin(this.time * 3.1 + balance * 2) * 0.018 * this.manualBlend * rock;
    rx += 0.02 * this.manualBlend;

    // Tricks: tilt / trail.
    rz += this.trickRoll * 0.22;
    rx += this.trickPitch * 0.16;
    x += -this.trickRoll * 0.018 * (0.3 + 0.7 * mv);
    y += Math.abs(this.trickRoll) * 0.008;

    // Bail: drop low.
    y += -0.09 * this.bailBlend;
    x += 0.03 * this.bailBlend;
    rx += -0.25 * this.bailBlend;
    rz += 0.4 * this.bailBlend;

    // Recoil + fire pulse + held fire rumble.
    const kick = this.recoil + firePulse * 0.35;
    x += kick * 0.006;
    y += kick * 0.004;
    z += kick * 0.042;
    rx += kick * 0.1;
    ry += kick * 0.018;
    rz += kick * 0.025;
    if (this.firingBlend > 0.001) {
      const rumble = Math.sin(this.time * 73) * 0.0012 * this.firingBlend;
      y += rumble;
      rz += Math.sin(this.time * 61 + 0.7) * 0.006 * this.firingBlend;
    }

    // Charge tremble.
    if (this.chargeBlend > 0.001) {
      z += -0.012 * this.chargeBlend;
      y += 0.005 * this.chargeBlend;
      x += Math.sin(this.time * 62) * 0.0012 * this.chargeBlend;
      rz += Math.sin(this.time * 57) * 0.008 * this.chargeBlend;
    }

    // Reload dip / rotate.
    const rd = this.reloadDrop;
    y += -0.115 * rd;
    x += -0.018 * rd;
    z += 0.028 * rd;
    rx += -0.42 * rd;
    ry += -0.2 * rd;
    rz += 0.52 * rd;

    // Switch lower / raise.
    const sd = this.switchDrop;
    y += -0.3 * sd;
    x += 0.02 * sd;
    z += 0.012 * sd;
    rx += -0.55 * sd;
    ry += 0.15 * sd;
    rz += -0.3 * sd;

    // Inspect rotate / tilt.
    const ia = this.inspectAmount;
    if (ia > 0.0001) {
      x += -0.05 * ia;
      y += 0.045 * ia;
      z += 0.055 * ia;
      ry += -1.0 * ia + Math.sin(this.time * 2.0) * 0.05 * ia;
      rz += 0.8 * ia;
      rx += 0.32 * ia;
    }

    // Ability flourish + overdrive pump.
    if (abilityEnv > 0.0001) {
      x += -0.02 * abilityEnv;
      y += 0.035 * abilityEnv;
      z += 0.02 * abilityEnv;
      rz += abilityTwist * 0.34;
      rx += Math.sin(Math.PI * abilityP) * 0.12;
    }
    if (overdrive > 0.001) {
      y += 0.012 * overdrive + Math.sin(this.time * 11) * 0.004 * overdrive;
      rz += Math.sin(this.time * 8.5) * 0.03 * overdrive;
    }

    this.weaponMount.position.set(baseX + x, baseY + y, baseZ + z);
    this._euler.set(rx, ry, rz, 'YXZ');
    this.weaponMount.quaternion.setFromEuler(this._euler);
    this.weaponMount.updateMatrix();

    // --- Arms follow the weapon anchors -------------------------------------------
    const aimW = aim;
    const shoulderLX = -lerp(0.335, 0.3, aimW) - 0.02 * speedNorm + 0.02 * this.airBlend + 0.025 * this.grindBlend - 0.015 * crouch;
    const shoulderRX = lerp(0.335, 0.3, aimW) + 0.02 * speedNorm - 0.02 * this.airBlend - 0.025 * this.grindBlend + 0.015 * crouch;
    const shoulderY =
      lerp(-0.33, -0.305, aimW) + 0.035 * this.airBlend + 0.02 * landing - 0.025 * this.grindBlend - 0.02 * this.manualBlend + 0.008 * pushing;
    const shoulderZ = 0.06 - 0.03 * this.airBlend + 0.02 * this.grindBlend + 0.015 * this.bailBlend;
    this._shoulderL.set(shoulderLX, shoulderY + 0.01, shoulderZ);
    this._shoulderR.set(shoulderRX, shoulderY, shoulderZ);

    this._handR.copy(this.rightAnchor).applyMatrix4(this.weaponMount.matrix);
    this._handL.copy(this.leftAnchor).applyMatrix4(this.weaponMount.matrix);

    // Sweep the free glove out, then curl it back underneath. Keep the other
    // hand pinned and let the cuff and wrist cell turn with the flourish.
    const sweep = rd * Math.cos(Math.PI * (reloading ? reloadProgress : reloadP));
    this._handL.x -= 0.079 * rd + 0.032 * sweep;
    this._handL.y -= 0.043 * rd + 0.032 * sweep;
    this._handL.z += 0.084 * rd;
    this.poseArm(this.armRigs[0], this._handL, this._shoulderL, 0.61 + rz * 0.48 - rd * 0.88 - sweep * 0.4);
    this.poseArm(this.armRigs[1], this._handR, this._shoulderR, -0.79 + rz * 0.72 - kick * 0.08);

    // --- Weapon model animation (charge rings, reactive glow, charm sway) -----------
    if (this.weaponModel) {
      try {
        updateWeaponModel(this.weaponModel, aDt, {
          time: this.time,
          firing: clamp01(this.firingBlend * 0.8 + firePulse * 0.6 + this.flash * 0.5),
          recoil: clamp01(this.recoil * 0.85 + flare * 0.4),
          charge: clamp01(this.chargeBlend * 0.8 + overdrive * 0.4 + abilityEnv * 0.5),
        });
      } catch {
        /* model animation is cosmetic; never break the frame */
      }
    }

    // --- Shell casings ------------------------------------------------------------
    this.updateCasings(aDt);

    // --- Copy camera world pose onto the root group ---------------------------------
    const cam = (c.camera ?? this.camera) as THREE.PerspectiveCamera | undefined;
    if (cam && typeof cam.updateMatrixWorld === 'function') {
      try {
        cam.updateMatrixWorld(true);
        cam.matrixWorld.decompose(this.group.position, this.group.quaternion, this._scale);
        this.group.scale.set(1, 1, 1);
      } catch {
        /* keep previous pose; state remains finite */
      }
    }
    this.group.visible = this.visible;

    // --- Place muzzle flash / vent ring in camera-local space -------------------------
    const muzzleWorld = this.getMuzzleWorldPosition(this._muzzleWorld);
    this._v1.copy(muzzleWorld);
    this.group.worldToLocal(this._v1);
    this.flashGroup.position.copy(this._v1);
    const flashVisible = flare > 0.02 && this.visible;
    this.flashGroup.visible = flashVisible;
    if (flashVisible) {
      const size = 0.09 + 0.16 * flare;
      this.flashSprite.scale.set(size * 1.15, size, 1);
      this.flashMat.opacity = clamp01(flare * 1.25);
      this.flashMat.rotation = this.time * 31 + this.casingCursor * 1.3;
      this.ventRing.scale.setScalar(0.06 + (1 - this.flash) * 0.1 + 0.03 * this.flashStrength);
      this.ventMat.opacity = clamp01(flare * 0.65);
      this.ventRing.rotation.z = this.time * 5.5;
      this.ventMat.color.copy(this.cellColor).lerp(FLASH_COLOR, clamp01(this.flash));
    } else {
      this.flashMat.opacity = 0;
      this.ventMat.opacity = 0;
    }
  }

  /** Current muzzle position in world space (finite even without a model or camera). */
  getMuzzleWorldPosition(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? this._muzzleOut;
    try {
      this.group.updateMatrixWorld(true);
    } catch {
      /* ignore */
    }
    if (this.weaponModel) {
      try {
        const result = getMuzzleWorld(this.weaponModel, target);
        const vec = result && typeof result.x === 'number' ? result : target;
        if (Number.isFinite(vec.x) && Number.isFinite(vec.y) && Number.isFinite(vec.z)) {
          if (vec !== target) target.copy(vec);
          return vec;
        }
      } catch {
        /* fall through to mount-based estimate */
      }
    }
    try {
      this.weaponMount.updateWorldMatrix(true, false);
      target.set(0.0, 0.025, -0.3);
      this.weaponMount.localToWorld(target);
    } catch {
      target.set(0, 0, 0);
    }
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || !Number.isFinite(target.z)) {
      target.set(0, -0.12, -0.7);
    }
    return target;
  }

  getDebugState(): ViewmodelDebugState {
    return {
      weaponId: this.weaponId,
      visible: this.visible && this.group.visible && !this.disposed,
      recoil: this.recoil,
      reloadDrop: this.reloadDrop,
      swayX: this.swayX,
      swayY: this.swayY,
      bob: this.bobValue,
      inspectAmount: this.inspectAmount,
      armMeshes: this.disposed ? 0 : this.armMeshCount,
      finite: this.isFinite(),
    };
  }

  /** Clear transient animation state (keeps equipped weapon, visibility, camera). */
  reset(): void {
    this.time = 0;
    this.recoil = 0;
    this.recoilVel = 0;
    this.flash = 0;
    this.flashStrength = 1;
    this.reloadTimer = 0;
    this.switchTimer = 0;
    this.inspectTimer = 0;
    this.abilityTimer = 0;
    this.abilityKind = null;
    this.reloadDrop = 0;
    this.switchDrop = 0;
    this.inspectAmount = 0;
    this.aimBlend = 0;
    this.grindBlend = 0;
    this.manualBlend = 0;
    this.airBlend = 0;
    this.bailBlend = 0;
    this.firingBlend = 0;
    this.glow = 0;
    this.chargeBlend = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.bobPhase = 0;
    this.bobValue = 0;
    this.yawRate = 0;
    this.prevYaw = 0;
    this.hasPrevYaw = false;
    this.trickRoll = 0;
    this.trickPitch = 0;
    this.landingSpring = 0;
    this.landingSpringVel = 0;
    this.prevLanding = 0;
    this.cellColor.copy(BASE_GLOW_COLOR);
    this.applyGlow();
    this.weaponMount.position.copy(HIP_POS);
    this.weaponMount.quaternion.setFromEuler(HIP_EULER);
    this.weaponMount.updateMatrix();
    this.flashGroup.visible = false;
    this.flashMat.opacity = 0;
    this.ventMat.opacity = 0;
    for (const casing of this.casings) {
      casing.active = false;
      casing.life = 0;
      casing.mesh.visible = false;
    }
    this.casingCursor = 0;
    this.rig.position.set(0, 0, 0);
    this.rig.quaternion.identity();
  }

  /** Remove from scene, release geometry/materials/texture + the weapon model. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    if (this.weaponModel) {
      this.weaponModel.removeFromParent();
      try {
        disposeWeaponModel(this.weaponModel);
      } catch {
        /* ignore */
      }
      this.weaponModel = null;
    }
    for (const casing of this.casings) {
      casing.active = false;
      casing.mesh.visible = false;
    }
    if (this.group.parent) this.group.parent.remove(this.group);
    this.scene = null;
    this.camera = null;
    for (const geo of this.ownedGeometries) {
      try {
        geo.dispose();
      } catch {
        /* ignore */
      }
    }
    this.ownedGeometries.clear();
    for (const mat of this.ownedMaterials) {
      try {
        mat.dispose();
      } catch {
        /* ignore */
      }
    }
    this.ownedMaterials.clear();
    try {
      this.flashTexture.dispose();
    } catch {
      /* ignore */
    }
    while (this.group.children.length > 0) this.group.remove(this.group.children[0]);
    this.rig.clear();
    this.weaponMount.clear();
    this.flashGroup.clear();
    this.armMeshCount = 0;
    this.armRigs.length = 0;
    this.casings.length = 0;
    this.group.visible = false;
    this.recoil = 0;
    this.reloadDrop = 0;
    this.switchDrop = 0;
    this.inspectAmount = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.bobValue = 0;
  }

  // -------------------------------------------------------------------------
  // Arm construction
  // -------------------------------------------------------------------------

  private addMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
  ): THREE.Mesh {
    this.ownedGeometries.add(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  private addTorus(
    parent: THREE.Object3D,
    radius: number,
    tube: number,
    mat: THREE.Material,
    name: string,
    z: number,
    radialSegments = 8,
    tubularSegments = 20,
  ): THREE.Mesh {
    const geo = new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments);
    const mesh = this.addMesh(parent, geo, mat, name);
    mesh.position.z = z;
    return mesh;
  }

  private buildArm(side: 'left' | 'right'): ArmRig {
    const mirror = side === 'right' ? 1 : -1;
    const m = this.mats;
    const root = new THREE.Group();
    root.name = `viewmodelArm_${side}`;
    const detail = new THREE.Group();
    detail.name = `armDetail_${side}`;
    root.add(detail);

    const denimMat = side === 'right' ? m.denimR : m.denimL;
    const rollMat = side === 'right' ? m.rollR : m.rollL;

    // ---- Sleeve (built along +Z: wrist at z≈0.07, elbow / camera corner at +Z) ----
    // Rolled denim cuff around the wrist.
    this.addTorus(root, 0.043, 0.015, rollMat, `cuffRoll_${side}`, 0.086, 10, 22);
    this.addTorus(root, 0.048, 0.011, rollMat, `cuffFold_${side}`, 0.104, 10, 20);
    this.addTorus(root, 0.04, 0.006, m.lining, `cuffLining_${side}`, 0.072, 8, 20);

    // Tapered denim sleeve with a heavier elbow end.
    const sleeveGeo = new THREE.CylinderGeometry(0.086, 0.059, 0.46, 18, 3, true);
    sleeveGeo.rotateX(Math.PI / 2); // +Y → +Z (elbow direction)
    sleeveGeo.translate(0, 0, 0.072 + 0.23);
    this.addMesh(root, sleeveGeo, denimMat, `sleeve_${side}`);

    // Stitched seams (detail).
    this.addTorus(detail, sleeveRadius(0.19) + 0.0008, 0.0032, m.thread, `seamA_${side}`, 0.19, 6, 22);
    this.addTorus(detail, sleeveRadius(0.32) + 0.0008, 0.0032, m.thread, `seamB_${side}`, 0.32, 6, 22);
    this.addTorus(detail, sleeveRadius(0.165) + 0.0012, 0.0048, m.leather, `sleeveTab_${side}`, 0.165, 6, 22);

    // Leather elbow reinforcement patch on the upper side of the sleeve.
    const patchGeo = new THREE.SphereGeometry(1, 12, 8);
    const patch = this.addMesh(root, patchGeo, m.leather, `elbowPatch_${side}`);
    patch.scale.set(0.06, 0.017, 0.105);
    patch.position.set(0, sleeveRadius(0.3) - 0.004, 0.3);

    // Star-spangle band (red / cream / blue rings + star patches).
    const starCreamMat = side === 'right' ? m.starCream : m.starRed;
    const starAccentMat = side === 'right' ? m.starRed : m.starBlue;
    this.addTorus(detail, sleeveRadius(0.405) + 0.001, 0.0056, m.starRed, `spangleRed_${side}`, 0.405, 8, 22);
    this.addTorus(detail, sleeveRadius(0.428) + 0.001, 0.0056, m.starCream, `spangleCream_${side}`, 0.428, 8, 22);
    this.addTorus(detail, sleeveRadius(0.451) + 0.001, 0.0056, m.starBlue, `spangleBlue_${side}`, 0.451, 8, 22);

    const starGeo = createStarGeometry(0.019, 0.008, 5);
    const star1 = this.addMesh(detail, starGeo, starCreamMat, `sleeveStarA_${side}`);
    star1.position.set(0.014 * mirror, sleeveRadius(0.245) - 0.001, 0.245);
    star1.rotation.y = 0.22 * mirror;
    const starGeoSmall = createStarGeometry(0.013, 0.0055, 5);
    const star2 = this.addMesh(detail, starGeoSmall, starAccentMat, `sleeveStarB_${side}`);
    star2.position.set(-0.034 * mirror, sleeveRadius(0.36) * 0.94 - 0.002, 0.36);
    star2.rotation.set(0, 0.2 * mirror, -0.45 * mirror);

    // ---- Gloved hand (origin = grip centre, +Y = back of hand, +Z = toward elbow) ----
    const hand = new THREE.Group();
    hand.name = `glove_${side}`;
    root.add(hand);

    const palm = this.addMesh(hand, new THREE.SphereGeometry(1, 12, 8), m.glove, `palm_${side}`);
    palm.scale.set(0.037, 0.025, 0.046);
    palm.position.set(0, 0.028, 0.024);

    // Padded back-of-hand panel.
    const backPad = this.addMesh(hand, new THREE.BoxGeometry(0.056, 0.012, 0.06), m.glovePad, `backPad_${side}`);
    backPad.position.set(0, 0.046, 0.02);
    backPad.rotation.x = -0.1;

    // Knuckle guard bar + studs.
    const knuckleBar = this.addMesh(hand, new THREE.BoxGeometry(0.06, 0.015, 0.026), m.plate, `knuckleBar_${side}`);
    knuckleBar.position.set(0, 0.052, -0.012);
    knuckleBar.rotation.x = 0.12;

    const studGeo = new THREE.SphereGeometry(0.0065, 8, 6);
    const studXs = [-0.0205, -0.007, 0.0068, 0.0205];
    for (let i = 0; i < studXs.length; i++) {
      const stud = this.addMesh(detail, studGeo, m.metal, `knuckleStud_${side}_${i}`);
      stud.position.set(studXs[i], 0.0595, -0.015);
    }

    // Fingers: fingerless tactical gloves — glove proximal phalanx, exposed skin tip.
    const fingerGeo = new THREE.CapsuleGeometry(0.0092, 0.018, 4, 8);
    const fingerX = [-0.023, -0.008, 0.007, 0.022];
    const fingerLen = [1.0, 1.06, 1.02, 0.88];
    for (let i = 0; i < 4; i++) {
      const fx = fingerX[i];
      const f = fingerLen[i];
      const kx = fx;
      const ky = 0.05;
      const kz = -0.006;
      const jx = fx;
      const jy = 0.05 - 0.022 * f;
      const jz = -0.006 - 0.03 * f;
      const ex = fx;
      const ey = jy - 0.024 * f;
      const ez = jz + 0.008;
      this.capsuleBetween(hand, fingerGeo, m.glove, `fingerA_${side}_${i}`, kx, ky, kz, jx, jy, jz);
      this.capsuleBetween(hand, fingerGeo, m.skin, `fingerB_${side}_${i}`, jx, jy, jz, ex, ey, ez);
    }

    // Thumb wraps the inner side of the grip.
    const thumbGeo = new THREE.CapsuleGeometry(0.0115, 0.02, 4, 8);
    const tx = -mirror * 0.04;
    this.capsuleBetween(hand, thumbGeo, m.glove, `thumbA_${side}`, tx * 0.85, 0.032, 0.014, tx, 0.01, -0.018);
    this.capsuleBetween(hand, fingerGeo, m.skin, `thumbB_${side}`, tx, 0.01, -0.018, tx + mirror * 0.014, -0.006, -0.028);

    // Star patches on the glove (star-spangle style).
    const handStarGeo = createStarGeometry(0.014, 0.006, 5);
    const handStar = this.addMesh(hand, handStarGeo, m.starCream, `handStar_${side}`);
    handStar.position.set(0.01 * mirror, 0.0538, 0.026);
    handStar.rotation.x = -0.1;
    const handStarSmall = this.addMesh(hand, starGeoSmall, side === 'right' ? m.starRed : m.starCream, `handStarSmall_${side}`);
    handStarSmall.position.set(-0.011 * mirror, 0.054, 0.034);
    handStarSmall.rotation.x = -0.1;

    // Wrist strap + buckle.
    const strapGeo = new THREE.CylinderGeometry(0.04, 0.043, 0.028, 14, 1, true);
    strapGeo.rotateX(Math.PI / 2);
    const strap = this.addMesh(hand, strapGeo, m.strap, `wristStrap_${side}`);
    strap.position.z = 0.07;
    const buckle = this.addMesh(detail, new THREE.BoxGeometry(0.014, 0.01, 0.02), m.metal, `strapBuckle_${side}`);
    buckle.position.set(mirror * 0.036 * 0.85, 0.02, 0.07);

    // ---- Wrist energy cell (left arm) ----------------------------------------------
    if (side === 'left') {
      const cell = new THREE.Group();
      cell.name = 'wristEnergyCell';
      cell.position.set(0.0, 0.061, 0.118);
      cell.rotation.x = 0.3;
      root.add(cell);

      const housingGeo = new THREE.CylinderGeometry(0.0155, 0.0155, 0.062, 10);
      housingGeo.rotateX(Math.PI / 2);
      this.addMesh(cell, housingGeo, m.cellHousing, 'cellHousing');
      this.addTorus(cell, 0.0155, 0.0032, m.metal, 'cellCapA', 0.029, 6, 14);
      this.addTorus(cell, 0.0155, 0.0032, m.metal, 'cellCapB', -0.029, 6, 14);
      const coreGeo = new THREE.CylinderGeometry(0.0118, 0.0118, 0.068, 10);
      coreGeo.rotateX(Math.PI / 2);
      this.addMesh(cell, coreGeo, m.cellGlow, 'cellCore');
      const cellStar = this.addMesh(cell, starGeoSmall, m.starCream, 'cellStar');
      cellStar.position.set(0, 0.017, 0.004);
    }

    let meshes = 0;
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshes++;
    });
    return { side, root, detail, meshes };
  }

  private capsuleBetween(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): THREE.Mesh {
    const mesh = this.addMesh(parent, geo, mat, name);
    this._v1.set(bx - ax, by - ay, bz - az);
    const len = this._v1.length();
    if (len < 1e-6) {
      mesh.position.set(ax, ay, az);
      return mesh;
    }
    this._v1.multiplyScalar(1 / len);
    mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    mesh.quaternion.setFromUnitVectors(Y_AXIS, this._v1);
    return mesh;
  }

  private applyQuality(): void {
    const showDetail = this.quality !== 'low';
    for (const arm of this.armRigs) {
      arm.detail.visible = showDetail;
    }
    // Low quality shows fewer pooled casings.
    const visiblePool = this.quality === 'low' ? 2 : MAX_CASINGS;
    for (let i = 0; i < this.casings.length; i++) {
      if (i >= visiblePool) {
        this.casings[i].active = false;
        this.casings[i].mesh.visible = false;
      }
    }
  }

  private poseArm(arm: ArmRig, hand: THREE.Vector3, shoulder: THREE.Vector3, roll: number): void {
    arm.root.position.copy(hand);
    this._v2.copy(shoulder).sub(hand);
    const len = this._v2.length();
    if (len < 1e-5 || !Number.isFinite(len)) {
      this._v2.set(arm.side === 'right' ? 0.25 : -0.25, -0.22, 0.85);
    } else {
      this._v2.multiplyScalar(1 / len);
    }
    this._qAlign.setFromUnitVectors(Z_AXIS, this._v2);
    this._qRoll.setFromAxisAngle(Z_AXIS, roll);
    arm.root.quaternion.copy(this._qAlign).multiply(this._qRoll);
  }

  private applyGlow(): void {
    const col = this.cellColor;
    const g = this.glow;
    this.mats.cellGlow.emissive.copy(col);
    this.mats.cellGlow.emissiveIntensity = 0.35 + g * 2.7;
    this.mats.cellGlow.color.copy(col).multiplyScalar(0.18);
  }

  private nextRandom(): number {
    // xorshift32 — deterministic casing spread.
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x | 0;
    return ((x >>> 0) % 100000) / 100000;
  }

  private ejectCasing(strength: number): void {
    if (this.casings.length === 0) return;
    // Find the next inactive casing (or overwrite the oldest by cursor).
    let slot: Casing | null = null;
    for (let i = 0; i < this.casings.length; i++) {
      const idx = (this.casingCursor + i) % this.casings.length;
      if (!this.casings[idx].active && this.casings[idx].mesh.parent) {
        slot = this.casings[idx];
        this.casingCursor = (idx + 1) % this.casings.length;
        break;
      }
    }
    if (!slot) {
      slot = this.casings[this.casingCursor % this.casings.length];
      this.casingCursor = (this.casingCursor + 1) % this.casings.length;
    }
    const r1 = this.nextRandom();
    const r2 = this.nextRandom();
    const r3 = this.nextRandom();
    // Eject from the weapon's breech area into rig-local space.
    this._v3.copy(this.ejectLocal);
    this._v3.x += r1 * 0.008;
    this._v3.applyMatrix4(this.weaponMount.matrix);
    slot.mesh.position.copy(this._v3);
    slot.mesh.rotation.set(r1 * 3, r2 * 3, r3 * 3);
    slot.vel.set(0.62 + r2 * 0.42 + strength * 0.08, 0.72 + r1 * 0.35, 0.14 + r3 * 0.22);
    slot.spin.set((r1 - 0.5) * 26, (r2 - 0.5) * 22, (r3 - 0.5) * 26);
    slot.maxLife = 0.72;
    slot.life = slot.maxLife;
    slot.active = true;
    slot.mesh.visible = true;
  }

  private updateCasings(dt: number): void {
    for (const casing of this.casings) {
      if (!casing.active) continue;
      casing.life -= dt;
      if (casing.life <= 0) {
        casing.active = false;
        casing.mesh.visible = false;
        continue;
      }
      casing.vel.y -= 6.8 * dt;
      casing.mesh.position.addScaledVector(casing.vel, dt);
      casing.mesh.rotation.x += casing.spin.x * dt;
      casing.mesh.rotation.y += casing.spin.y * dt;
      casing.mesh.rotation.z += casing.spin.z * dt;
      if (casing.mesh.position.y < -0.45) {
        casing.active = false;
        casing.mesh.visible = false;
      }
    }
  }

  private isFinite(): boolean {
    const values: number[] = [
      this.recoil,
      this.reloadDrop,
      this.switchDrop,
      this.inspectAmount,
      this.swayX,
      this.swayY,
      this.bobValue,
      this.glow,
      this.weaponMount.position.x,
      this.weaponMount.position.y,
      this.weaponMount.position.z,
      this.weaponMount.quaternion.x,
      this.weaponMount.quaternion.y,
      this.weaponMount.quaternion.z,
      this.weaponMount.quaternion.w,
      this.group.position.x,
      this.group.position.y,
      this.group.position.z,
      this.group.quaternion.x,
      this.group.quaternion.y,
      this.group.quaternion.z,
      this.group.quaternion.w,
    ];
    for (const v of values) if (!Number.isFinite(v)) return false;
    for (const arm of this.armRigs) {
      if (
        !Number.isFinite(arm.root.position.x) ||
        !Number.isFinite(arm.root.position.y) ||
        !Number.isFinite(arm.root.position.z) ||
        !Number.isFinite(arm.root.quaternion.x) ||
        !Number.isFinite(arm.root.quaternion.y) ||
        !Number.isFinite(arm.root.quaternion.z) ||
        !Number.isFinite(arm.root.quaternion.w)
      ) {
        return false;
      }
    }
    for (const casing of this.casings) {
      if (!Number.isFinite(casing.mesh.position.x) || !Number.isFinite(casing.mesh.position.y) || !Number.isFinite(casing.mesh.position.z)) {
        return false;
      }
    }
    return true;
  }
}
