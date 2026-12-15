import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type {
  AbilityId,
  PaintFinish,
  PaintPattern,
  Vec3,
  WeaponAppearance,
  WeaponSilhouette,
} from '../src/contracts';
import {
  WEAPON_BY_ID,
  WEAPON_DEFINITIONS,
  WEAPON_SILHOUETTES,
  getWeapon,
} from '../src/operation/catalog/weapons';
import type { CombatVfxEvent } from '../src/operation/combat';
import {
  MODEL_SILHOUETTES,
  applyWeaponAppearance,
  buildSilhouetteModel,
  buildWeaponModel,
  disposeWeaponModel,
  getModelStats,
  getMuzzleWorld,
  updateWeaponModel,
} from '../src/operation/models/weaponModels';
import { OperationVfx } from '../src/operation/vfx';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FINISHES: readonly PaintFinish[] = ['matte', 'metallic', 'pearlescent', 'chrome', 'carbon', 'neon'];
const PATTERNS: readonly PaintPattern[] = [
  'none',
  'stripes',
  'stars',
  'camo',
  'eagle',
  'flames',
  'halftone',
  'grid',
  'lightning',
];
const ABILITIES: readonly AbilityId[] = [
  'bullet-time',
  'freedom-overdrive',
  'eagle-vision',
  'gravity-vacation',
  'american-dream',
];

function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function appearance(overrides: Partial<WeaponAppearance> = {}): WeaponAppearance {
  return {
    primary: '#b22234',
    secondary: '#f4ebd0',
    accent: '#1f3a93',
    emissive: '#ffd166',
    finish: 'matte',
    pattern: 'none',
    wear: 0,
    reactive: false,
    charmId: null,
    decalId: null,
    holoId: null,
    lightingId: null,
    housingId: null,
    ...overrides,
  };
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) out.push(mesh);
  });
  return out;
}

/** Deterministic signature describing every mesh's geometry type, size and local transform. */
function meshSignature(root: THREE.Object3D): string {
  const parts = collectMeshes(root).map((m) => {
    const g = m.geometry;
    const pos = g.attributes.position;
    const count = pos ? pos.count : 0;
    const p = m.position;
    const s = m.scale;
    const r = m.rotation;
    return `${g.type}:${count}:${round(p.x)},${round(p.y)},${round(p.z)}:${round(r.x)},${round(r.y)},${round(r.z)}:${round(s.x)},${round(s.y)},${round(s.z)}`;
  });
  return parts.sort().join('|');
}

function boundsOf(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

function boundsKey(box: THREE.Box3): string {
  const s = box.getSize(new THREE.Vector3());
  return `${round(s.x)},${round(s.y)},${round(s.z)}`;
}

function expectModelFinite(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const p = obj.position;
    const r = obj.rotation;
    const s = obj.scale;
    const q = obj.quaternion;
    expect(
      Number.isFinite(p.x + p.y + p.z + r.x + r.y + r.z + s.x + s.y + s.z + q.x + q.y + q.z + q.w),
    ).toBe(true);
  });
  for (const m of collectMeshes(root)) {
    const mp = m.matrixWorld.elements;
    for (let i = 0; i < 16; i++) expect(Number.isFinite(mp[i])).toBe(true);
    const pos = m.geometry.attributes.position;
    if (pos) {
      for (let i = 0; i < Math.min(pos.count, 40); i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
      }
    }
  }
}

function textureChecksum(tex: THREE.Texture | null | undefined): number {
  if (!tex) return 0;
  const image = (tex as THREE.DataTexture).image as { data?: Uint8Array | Uint8ClampedArray } | undefined;
  const data = image?.data;
  if (!data) return -1;
  let sum = 0;
  for (let i = 0; i < data.length; i += 7) sum = (sum * 31 + data[i]) >>> 0;
  return sum;
}

function expectVfxFinite(fx: OperationVfx): void {
  fx.group.updateMatrixWorld(true);
  fx.group.traverse((obj) => {
    const p = obj.position;
    const r = obj.rotation;
    const s = obj.scale;
    const q = obj.quaternion;
    expect(
      Number.isFinite(p.x + p.y + p.z + r.x + r.y + r.z + s.x + s.y + s.z + q.x + q.y + q.z + q.w),
    ).toBe(true);
    const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (mat) {
      const list = Array.isArray(mat) ? mat : [mat];
      for (const m of list) {
        const opacity = (m as THREE.MeshBasicMaterial).opacity;
        if (typeof opacity === 'number') expect(Number.isFinite(opacity)).toBe(true);
      }
    }
  });
}

function stepVfx(fx: OperationVfx, seconds: number, dt = 1 / 30, camera?: THREE.Camera): void {
  const frames = Math.ceil(seconds / dt);
  for (let i = 0; i < frames; i++) fx.update(dt, camera);
}

function makeScene(): THREE.Scene {
  return new THREE.Scene();
}

// ---------------------------------------------------------------------------
// Weapon models — build coverage
// ---------------------------------------------------------------------------

describe('weaponModels — catalog coverage and distinct silhouettes', () => {
  it('catalog exposes 36 weapons and 37 silhouettes, all with recipes', () => {
    expect(WEAPON_DEFINITIONS.length).toBe(36);
    expect(Object.keys(WEAPON_BY_ID).length).toBe(36);
    expect(WEAPON_SILHOUETTES.length).toBe(37);
    expect(MODEL_SILHOUETTES.length).toBe(37);
    expect(new Set(MODEL_SILHOUETTES).size).toBe(37);
    for (const s of WEAPON_SILHOUETTES) expect(MODEL_SILHOUETTES).toContain(s);
    for (const w of WEAPON_DEFINITIONS) expect(getWeapon(w.id)?.id).toBe(w.id);
  });

  it('builds every catalog weapon with finite transforms, valid userData and 10-28 parts', () => {
    const signatures = new Set<string>();
    const boundsKeys = new Set<string>();
    const silhouettes = new Set<string>();
    const perWeapon: Record<string, number> = {};

    for (const def of WEAPON_DEFINITIONS) {
      const model = buildWeaponModel(def.id);
      expect(model.name).toBe(`weapon:${def.id}`);
      expect(model.isGroup).toBe(true);

      const ud = model.userData as Record<string, any>;
      expect(ud.weaponId).toBe(def.id);
      expect(ud.silhouette).toBe(def.model.silhouette);
      expect(ud.muzzle).toBeInstanceOf(THREE.Vector3);
      expect(Number.isFinite(ud.muzzle.x + ud.muzzle.y + ud.muzzle.z)).toBe(true);
      expect(ud.muzzle.z).toBeLessThan(-0.05);
      expect(Number.isFinite(ud.length)).toBe(true);
      expect(ud.length).toBeGreaterThan(0.05);
      expect(Number.isFinite(ud.baseScale)).toBe(true);
      expect(ud.baseScale).toBeGreaterThan(0);
      expect(Array.isArray(ud.materials)).toBe(true);
      expect(ud.materials.length).toBeGreaterThanOrEqual(2);
      expect(ud.materials.length).toBeLessThanOrEqual(6);
      for (const mat of ud.materials) expect(mat instanceof THREE.Material).toBe(true);
      expect(Array.isArray(ud.modulesApplied)).toBe(true);
      expect(ud.modulesApplied.length).toBe(0);
      expect(ud.disposed).toBe(false);
      expect(ud.anim && typeof ud.anim.clock === 'number').toBe(true);

      expectModelFinite(model);

      const meshes = collectMeshes(model);
      perWeapon[def.id] = meshes.length;
      // Base models stay lean for workbench + FP + enemy hands.
      expect(meshes.length, `${def.id} (${def.model.silhouette}) mesh count`).toBeGreaterThanOrEqual(10);
      expect(meshes.length, `${def.id} (${def.model.silhouette}) mesh count`).toBeLessThanOrEqual(28);
      for (const m of meshes) {
        expect(m.geometry instanceof THREE.BufferGeometry).toBe(true);
        expect(m.geometry.attributes.position.count).toBeGreaterThan(0);
        expect(m.material instanceof THREE.Material).toBe(true);
      }

      const box = boundsOf(model);
      expect(box.isEmpty()).toBe(false);
      const size = box.getSize(new THREE.Vector3());
      expect(Number.isFinite(size.x + size.y + size.z)).toBe(true);
      expect(size.x + size.y + size.z).toBeGreaterThan(0.05);

      const sig = meshSignature(model);
      expect(signatures.has(sig), `duplicate mesh signature for ${def.id}`).toBe(false);
      signatures.add(sig);
      boundsKeys.add(boundsKey(box));
      silhouettes.add(def.model.silhouette);

      const stats = getModelStats(def.id);
      expect(stats.meshes).toBe(meshes.length);
      expect(stats.materials).toBe(6);
      expect(stats.triangles).toBeGreaterThan(0);
      expect(Number.isFinite(stats.muzzle.x + stats.muzzle.y + stats.muzzle.z)).toBe(true);
      expect(stats.geometries).toBeGreaterThan(0);

      disposeWeaponModel(model);
      expect(model.children.length).toBe(0);
      expect((model.userData as Record<string, any>).disposed).toBe(true);
    }

    expect(silhouettes.size).toBe(36);
    expect(signatures.size).toBe(36);
    // Bounding boxes should be highly distinct across the arsenal (not merely recolors).
    expect(boundsKeys.size).toBeGreaterThanOrEqual(30);
    // Every model has a sane mesh budget on average.
    const counts = Object.values(perWeapon);
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(avg).toBeGreaterThan(12);
    expect(avg).toBeLessThan(24);
  });

  it('builds all 37 silhouettes (including the unused rail-carbine) with distinct geometry', () => {
    const sigs = new Set<string>();
    for (const sil of WEAPON_SILHOUETTES) {
      const model = buildSilhouetteModel(sil);
      expect(model.name).toBe(`weapon:silhouette-${sil}`);
      expect((model.userData as Record<string, any>).silhouette).toBe(sil);
      expectModelFinite(model);
      const meshes = collectMeshes(model);
      expect(meshes.length, `silhouette ${sil}`).toBeGreaterThanOrEqual(10);
      expect(meshes.length, `silhouette ${sil}`).toBeLessThanOrEqual(28);
      const sig = meshSignature(model);
      expect(sigs.has(sig), `duplicate signature for silhouette ${sil}`).toBe(false);
      sigs.add(sig);
      disposeWeaponModel(model);
    }
    expect(sigs.size).toBe(37);
  });

  it('falls back gracefully for unknown weapon ids', () => {
    const model = buildWeaponModel('definitely-not-a-weapon-xyz');
    expect(model.isGroup).toBe(true);
    expect(model.name.startsWith('weapon:')).toBe(true);
    expectModelFinite(model);
    expect(collectMeshes(model).length).toBeGreaterThanOrEqual(10);
    disposeWeaponModel(model);
  });

  it('places each muzzle ahead of the grip toward -Z even for hero silhouettes', () => {
    for (const id of ['liberty-belle', 'national-deficit', 'bald-eagle-9000', 'the-entire-gdp', 'the-federal-reserve']) {
      const model = buildWeaponModel(id);
      const ud = model.userData as Record<string, any>;
      const box = boundsOf(model);
      const muzzle = ud.muzzle as THREE.Vector3;
      expect(muzzle.z).toBeLessThan(ud.bounds.min.z + 0.01 * (ud.bounds.max.z - ud.bounds.min.z));
      // Muzzle X/Y sit inside the weapon's silhouette envelope.
      expect(muzzle.x).toBeGreaterThanOrEqual(ud.bounds.min.x - 1e-3);
      expect(muzzle.x).toBeLessThanOrEqual(ud.bounds.max.x + 1e-3);
      expect(box.isEmpty()).toBe(false);
      disposeWeaponModel(model);
    }
  });

  it('computes muzzle world transform through parent hierarchy and honors out param', () => {
    const model = buildWeaponModel(getWeapon('star-spangler')!.id);
    const parent = new THREE.Group();
    parent.position.set(3, 1.5, -2);
    parent.rotation.y = Math.PI / 2;
    parent.scale.setScalar(1.7);
    parent.add(model);
    model.position.set(0.25, -0.1, 0.4);
    parent.updateMatrixWorld(true);

    const ud = model.userData as Record<string, any>;
    const expected = new THREE.Vector3().copy(ud.muzzle as THREE.Vector3);
    model.localToWorld(expected);

    const out = new THREE.Vector3();
    const got = getMuzzleWorld(model, out);
    expect(got).toBe(out);
    expect(got.x).toBeCloseTo(expected.x, 5);
    expect(got.y).toBeCloseTo(expected.y, 5);
    expect(got.z).toBeCloseTo(expected.z, 5);
    expect(Number.isFinite(got.x + got.y + got.z)).toBe(true);
    // No out param allocates a fresh vector.
    const fresh = getMuzzleWorld(model);
    expect(fresh).not.toBe(out);
    expect(fresh.distanceTo(expected)).toBeLessThan(1e-5);

    disposeWeaponModel(model);
    expect(parent.children.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Weapon models — appearance engine
// ---------------------------------------------------------------------------

describe('weaponModels — finishes, patterns, wear and reactive paint', () => {
  it('applies every finish with distinct PBR properties', () => {
    const model = buildWeaponModel('liberty-belle', appearance({ wear: 0 }));
    const ud = model.userData as Record<string, any>;
    const mats = ud.regions as Record<string, THREE.MeshPhysicalMaterial & THREE.MeshStandardMaterial>;

    const snapshots: Record<
      string,
      {
        rough: number;
        metal: number;
        clearcoat: number;
        irid: number;
        emissiveIntensity: number;
        regionEmissive: number;
        accentEmissive: number;
        primaryHex: number;
      }
    > = {};
    for (const finish of FINISHES) {
      applyWeaponAppearance(model, appearance({ finish, wear: 0, primary: '#3366cc', secondary: '#eeeeee', accent: '#ff8800', emissive: '#00ffcc' }));
      expect(ud.appearance.finish).toBe(finish);
      snapshots[finish] = {
        rough: mats.primary.roughness,
        metal: mats.primary.metalness,
        clearcoat: mats.primary.clearcoat,
        irid: mats.primary.iridescence,
        emissiveIntensity: mats.primary.emissiveIntensity,
        regionEmissive: mats.emissive.emissiveIntensity,
        accentEmissive: mats.accent.emissiveIntensity,
        primaryHex: mats.primary.color.getHex(),
      };
      expect(Number.isFinite(mats.primary.roughness + mats.primary.metalness)).toBe(true);
      expect(mats.emissive.emissiveIntensity).toBeGreaterThan(0);
      // Emissive paint region follows the chosen emissive colour.
      expect(mats.emissive.emissive.getHexString()).toBe('00ffcc');
    }

    expect(snapshots.matte.rough).toBeCloseTo(0.85, 3);
    expect(snapshots.matte.metal).toBeCloseTo(0, 3);
    expect(snapshots.metallic.rough).toBeCloseTo(0.35, 3);
    expect(snapshots.metallic.metal).toBeCloseTo(0.85, 3);
    expect(snapshots.pearlescent.clearcoat).toBeGreaterThan(0.5);
    expect(snapshots.pearlescent.irid).toBeGreaterThan(0.5);
    expect(snapshots.pearlescent.emissiveIntensity).toBeGreaterThan(0.05);
    expect(snapshots.chrome.metal).toBeCloseTo(1, 3);
    expect(snapshots.chrome.rough).toBeCloseTo(0.12, 3);
    expect(snapshots.carbon.metal).toBeCloseTo(0.35, 3);
    expect(snapshots.carbon.rough).toBeCloseTo(0.42, 3);
    // Neon darkens the body and cranks emissive output (region + accent strips).
    expect(snapshots.neon.regionEmissive).toBeGreaterThan(snapshots.matte.regionEmissive);
    expect(snapshots.neon.accentEmissive).toBeGreaterThan(0.5);
    expect(snapshots.matte.accentEmissive).toBe(0);
    expect(snapshots.neon.primaryHex).not.toBe(snapshots.matte.primaryHex);

    // Carbon adds weave roughness/bump maps, others do not.
    applyWeaponAppearance(model, appearance({ finish: 'carbon' }));
    expect(mats.primary.roughnessMap).toBeInstanceOf(THREE.DataTexture);
    expect(mats.primary.bumpMap).toBeInstanceOf(THREE.DataTexture);
    expect(mats.dark.roughnessMap).toBeInstanceOf(THREE.DataTexture);
    const carbonTex = mats.primary.roughnessMap as THREE.DataTexture;
    expect(carbonTex.image.width).toBeLessThanOrEqual(64);
    expect(carbonTex.image.height).toBeLessThanOrEqual(64);
    applyWeaponAppearance(model, appearance({ finish: 'chrome' }));
    expect(mats.primary.roughnessMap).toBeNull();
    expect(mats.primary.bumpMap).toBeNull();

    // Exact paint colours on a clean matte finish.
    applyWeaponAppearance(model, appearance({ finish: 'matte', wear: 0, primary: '#123456' }));
    expect(mats.primary.color.getHexString()).toBe('123456');

    disposeWeaponModel(model);
  });

  it('generates unique procedural pattern maps <= 64px and clears them for pattern none', () => {
    const model = buildWeaponModel('shredder', appearance({ wear: 0 }));
    const ud = model.userData as Record<string, any>;
    const primary = ud.regions.primary as THREE.MeshPhysicalMaterial;
    const checksums = new Set<number>();

    for (const pattern of PATTERNS) {
      applyWeaponAppearance(model, appearance({ pattern, wear: 0, primary: '#cccccc', secondary: '#888888' }));
      if (pattern === 'none') {
        expect(primary.map).toBeNull();
      } else {
        expect(primary.map).toBeInstanceOf(THREE.DataTexture);
        const tex = primary.map as THREE.DataTexture;
        expect(tex.image.width).toBeLessThanOrEqual(64);
        expect(tex.image.height).toBeLessThanOrEqual(64);
        const sum = textureChecksum(tex);
        expect(sum).toBeGreaterThan(0);
        checksums.add(sum);
      }
    }
    // 8 visible patterns should all produce different pixel data.
    expect(checksums.size).toBe(8);
    disposeWeaponModel(model);
  });

  it('wear increases roughness, darkens paint and adds scratch texture', () => {
    const model = buildWeaponModel('shredder', appearance({ wear: 0, finish: 'matte', primary: '#dddddd' }));
    const ud = model.userData as Record<string, any>;
    const primary = ud.regions.primary as THREE.MeshPhysicalMaterial;
    const cleanRough = primary.roughness;
    const cleanLum = primary.color.r + primary.color.g + primary.color.b;
    expect(primary.map).toBeNull();

    applyWeaponAppearance(model, appearance({ wear: 0.85, finish: 'matte', primary: '#dddddd', pattern: 'stripes' }));
    expect(primary.roughness).toBeGreaterThan(cleanRough + 0.1);
    expect(primary.color.r + primary.color.g + primary.color.b).toBeLessThan(cleanLum);
    expect(primary.map).toBeInstanceOf(THREE.DataTexture);
    const wearTex = textureChecksum(primary.map);
    applyWeaponAppearance(model, appearance({ wear: 0.85, finish: 'matte', pattern: 'none' }));
    expect(primary.map).toBeInstanceOf(THREE.DataTexture); // scratches alone still need a map
    expect(textureChecksum(primary.map)).not.toBe(wearTex);

    applyWeaponAppearance(model, appearance({ wear: 0, finish: 'matte', pattern: 'none' }));
    expect(primary.map).toBeNull();
    disposeWeaponModel(model);
  });

  it('reactive mode flags the model and animates emissive colour/intensity', () => {
    const model = buildWeaponModel('star-spangler', appearance({ reactive: false, emissive: '#ff0000', finish: 'matte' }));
    const ud = model.userData as Record<string, any>;
    const em = ud.regions.emissive as THREE.MeshStandardMaterial;

    updateWeaponModel(model, 1 / 60, { time: 0 });
    const idleHex = em.emissive.getHexString();
    const idleIntensity = em.emissiveIntensity;
    expect(idleHex).toBe('ff0000');

    applyWeaponAppearance(model, appearance({ reactive: true, emissive: '#ff0000', finish: 'matte' }));
    expect(ud.reactive).toBe(true);
    updateWeaponModel(model, 1 / 60, { time: 0 });
    const t0Hex = em.emissive.getHexString();
    const t0Intensity = em.emissiveIntensity;
    updateWeaponModel(model, 1 / 60, { time: 0.7 });
    const t1Hex = em.emissive.getHexString();
    const t1Intensity = em.emissiveIntensity;
    updateWeaponModel(model, 1 / 60, { time: 1.6 });
    const t2Intensity = em.emissiveIntensity;
    expect(t1Hex).not.toBe(t0Hex);
    expect(t1Hex).not.toBe('ff0000');
    expect(t2Intensity).not.toBeCloseTo(t1Intensity, 4);
    expect(t0Intensity).toBeGreaterThan(0);

    // Accent rings/panels pulse too, so reactive paint reads on models without an emissive part.
    const accent = ud.regions.accent as THREE.MeshPhysicalMaterial;
    expect(accent.emissiveIntensity).toBeGreaterThan(0.2);
    const accentHex = accent.emissive.getHexString();
    updateWeaponModel(model, 1 / 60, { time: 1.4 });
    expect(accent.emissive.getHexString()).not.toBe(accentHex);
    expect(accent.emissiveIntensity).toBeGreaterThan(0.2);

    // Explicit state.reactive overrides too.
    applyWeaponAppearance(model, appearance({ reactive: false, emissive: '#00ff00', finish: 'matte' }));
    updateWeaponModel(model, 1 / 60, { time: 0.3, reactive: true });
    expect(em.emissive.getHexString()).not.toBe('00ff00');
    updateWeaponModel(model, 1 / 60, { time: 0.3 });
    expect(em.emissive.getHexString()).toBe('00ff00');
    expect(em.emissiveIntensity).toBeGreaterThan(0);
    expect(accent.emissiveIntensity).toBe(0);
    disposeWeaponModel(model);
  });

  it('applies every finish × pattern × wear combination for several weapons without throwing', () => {
    const ids = ['liberty-belle', 'eagle-eye', 'the-entire-gdp', 'time-out'];
    for (const id of ids) {
      const model = buildWeaponModel(id);
      for (const finish of FINISHES) {
        for (const pattern of PATTERNS) {
          const wear = ((FINISHES.indexOf(finish) + PATTERNS.indexOf(pattern)) % 5) / 4;
          expect(() =>
            applyWeaponAppearance(
              model,
              appearance({
                finish,
                pattern,
                wear,
                primary: '#aa3366',
                secondary: '#223344',
                accent: '#ffcc00',
                emissive: '#66ffee',
                reactive: (PATTERNS.indexOf(pattern) + FINISHES.indexOf(finish)) % 3 === 0,
              }),
            ),
          ).not.toThrow();
          updateWeaponModel(model, 1 / 60, { time: PATTERNS.indexOf(pattern) * 0.1 });
        }
      }
      expectModelFinite(model);
      disposeWeaponModel(model);
    }
  });
});

// ---------------------------------------------------------------------------
// Weapon models — cosmetic modules
// ---------------------------------------------------------------------------

describe('weaponModels — cosmetic modules (charm, decal, holo, lighting, housing)', () => {
  it('adds each module visibly, tracks modulesApplied and removes them cleanly', () => {
    const model = buildWeaponModel('freedom-machine');
    const ud = model.userData as Record<string, any>;
    const kick = ud.kick as THREE.Group;
    const baseMeshes = collectMeshes(model).length;
    const baseChildren = kick.children.length;

    const full = appearance({
      charmId: 'charm-eagle',
      decalId: 'decal-star',
      holoId: 'holo-reflex',
      lightingId: 'light-neon',
      housingId: 'housing-bullpup',
      primary: '#b22234',
      secondary: '#f4ebd0',
      accent: '#1f3a93',
      emissive: '#ffd166',
    });
    applyWeaponAppearance(model, full);
    expect([...ud.modulesApplied].sort()).toEqual(['charm', 'decal', 'holo', 'housing', 'lighting']);

    const names = new Set<string>();
    for (const kind of ['charm', 'decal', 'holo', 'lighting', 'housing']) {
      const rec = ud.moduleGroups[kind];
      expect(rec).toBeTruthy();
      expect(rec.id).toBe(full[`${kind}Id` as keyof WeaponAppearance]);
      expect(rec.group.name).toBe(`module:${kind}`);
      expect(rec.group.parent).toBe(kick);
      expect(rec.group.children.length).toBeGreaterThan(0);
      names.add(rec.group.name);
    }
    expect(names.size).toBe(5);

    const fullMeshes = collectMeshes(model).length;
    expect(fullMeshes).toBeGreaterThan(baseMeshes + 8);
    expect(fullMeshes).toBeLessThanOrEqual(28 + 30);
    expect(ud.meshCount).toBe(fullMeshes);
    expect(ud.modulesApplied).toHaveLength(5);
    expectModelFinite(model);

    // Idempotent: repeated identical applies keep the same structure and child count.
    const childrenBefore = kick.children.length;
    const sigBefore = meshSignature(model);
    applyWeaponAppearance(model, full);
    applyWeaponAppearance(model, full);
    expect(kick.children.length).toBe(childrenBefore);
    expect(collectMeshes(model).length).toBe(fullMeshes);
    expect(meshSignature(model)).toBe(sigBefore);

    // Decal plate uses vertex colours.
    const decalMeshes = collectMeshes(ud.moduleGroups.decal.group);
    const colored = decalMeshes.find((m) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      return mat.vertexColors === true && m.geometry.attributes.color !== undefined;
    });
    expect(colored).toBeTruthy();

    // Holo has an additive translucent lens.
    const holoMats = collectMeshes(ud.moduleGroups.holo.group).map((m) => m.material as THREE.Material);
    expect(holoMats.some((m) => (m as THREE.MeshBasicMaterial).transparent === true)).toBe(true);

    // Lighting uses emissive strips.
    const lightMats = collectMeshes(ud.moduleGroups.lighting.group).map((m) => m.material as THREE.MeshStandardMaterial);
    expect(lightMats.some((m) => m.emissiveIntensity > 1 && m.emissive.getHex() !== 0)).toBe(true);

    // Swapping an id rebuilds only that module and disposes the old one.
    const oldCharm = ud.moduleGroups.charm.group as THREE.Group;
    const oldCharmMat = (oldCharm.children[0] as THREE.Mesh).material as THREE.Material;
    const oldCharmGeo = (oldCharm.children[0] as THREE.Mesh).geometry;
    const matSpy = vi.spyOn(oldCharmMat, 'dispose');
    const geoSpy = vi.spyOn(oldCharmGeo, 'dispose');
    applyWeaponAppearance(model, { ...full, charmId: 'charm-skull' });
    expect(matSpy).toHaveBeenCalled();
    expect(geoSpy).toHaveBeenCalled();
    expect(ud.moduleGroups.charm.id).toBe('charm-skull');
    expect(ud.moduleGroups.charm.group).not.toBe(oldCharm);
    expect(oldCharm.parent).toBeNull();
    expect(kick.children.length).toBe(childrenBefore);
    expect(ud.modulesApplied).toHaveLength(5);

    // Color changes rebuild appearance-dependent modules (holo/housing) without leaking children.
    const oldHolo = ud.moduleGroups.holo.group as THREE.Group;
    applyWeaponAppearance(model, { ...full, charmId: 'charm-skull', accent: '#00ff88' });
    expect(ud.moduleGroups.holo.group).not.toBe(oldHolo);
    expect(oldHolo.parent).toBeNull();
    expect(kick.children.length).toBe(childrenBefore);

    // Removing all modules returns to the base mesh count.
    applyWeaponAppearance(model, appearance({}));
    expect(ud.modulesApplied).toEqual([]);
    expect(collectMeshes(model).length).toBe(baseMeshes);
    expect(kick.children.length).toBe(baseChildren);
    for (const kind of ['charm', 'decal', 'holo', 'lighting', 'housing']) {
      expect(ud.moduleGroups[kind]).toBeNull();
    }
    expectModelFinite(model);
    disposeWeaponModel(model);
  });

  it('supports every charm variant hash with a hanging pivot and sways during update', () => {
    const ids = ['charm-eagle', 'charm-skull', 'charm-dice', 'charm-star', 'charm-coin', 'charm-bolt', 'charm-pot', 'charm-7', 'charm-42'];
    const model = buildWeaponModel('liberty-belle');
    const ud = model.userData as Record<string, any>;
    for (const charmId of ids) {
      applyWeaponAppearance(model, appearance({ charmId }));
      const rec = ud.moduleGroups.charm;
      expect(rec).toBeTruthy();
      expect(rec.group.children.length).toBeGreaterThanOrEqual(2);
      expect(rec.group.position.x).toBeLessThan(ud.bounds.min.x);
    }
    const charm = ud.moduleGroups.charm.group as THREE.Object3D;
    updateWeaponModel(model, 1 / 30, { time: 0.55, recoil: 0.6 });
    expect(Math.abs(charm.rotation.z) + Math.abs(charm.rotation.x)).toBeGreaterThan(0.01);
    expectModelFinite(model);
    disposeWeaponModel(model);
  });

  it('all cosmetic module combinations work on every weapon without throwing', () => {
    const combos: Partial<WeaponAppearance>[] = [
      { holoId: 'holo-a' },
      { lightingId: 'light-a', housingId: 'house-a' },
      { charmId: 'charm-a', decalId: 'decal-a' },
      { decalId: 'decal-b', holoId: 'holo-b', lightingId: 'light-b', housingId: 'house-b', charmId: 'charm-b' },
    ];
    for (const def of WEAPON_DEFINITIONS) {
      const model = buildWeaponModel(def.id);
      for (const combo of combos) {
        applyWeaponAppearance(model, appearance(combo));
        updateWeaponModel(model, 1 / 60, { time: 0.2, charge: 0.5, firing: 0.4 });
        expectModelFinite(model);
        const ud = model.userData as Record<string, any>;
        const expected = Object.entries(combo)
          .filter(([, v]) => typeof v === 'string')
          .map(([k]) => k.replace(/Id$/, ''));
        expect([...ud.modulesApplied].sort()).toEqual(expected.sort());
      }
      disposeWeaponModel(model);
    }
  });
});

// ---------------------------------------------------------------------------
// Weapon models — animation, dispose, stats
// ---------------------------------------------------------------------------

describe('weaponModels — updateWeaponModel animation and disposal', () => {
  it('spins rotary barrels, kicks with recoil, lifts charge rings and boosts glow', () => {
    const model = buildWeaponModel('national-deficit');
    const ud = model.userData as Record<string, any>;
    const spinner = ud.spinObjects[0] as THREE.Object3D;
    const kick = ud.kick as THREE.Group;
    const charge = ud.charge as { obj: THREE.Object3D; basePos: THREE.Vector3; lift: number }[];
    const em = ud.regions.emissive as THREE.MeshStandardMaterial;
    expect(spinner).toBeTruthy();
    expect(charge.length).toBeGreaterThan(0);

    const chargeObj = charge[0].obj;
    const beforeZ = chargeObj.position.z;
    const baseEm = em.emissiveIntensity;
    const spinBefore = spinner.rotation.z;

    // Firing without explicit spin ramps barrels up and applies recoil + glow.
    for (let i = 0; i < 12; i++) {
      updateWeaponModel(model, 1 / 30, { firing: 1, charge: 1 });
    }
    expect(spinner.rotation.z).not.toBe(spinBefore);
    expect(Number.isFinite(spinner.rotation.z)).toBe(true);
    expect(kick.position.z).toBeGreaterThan(0);
    expect(chargeObj.position.z).not.toBe(beforeZ);
    expect(em.emissiveIntensity).toBeGreaterThan(baseEm * 1.5);
    expect(ud.anim.spin).toBeGreaterThan(5);

    // Explicit spin value is honored.
    const spinMid = spinner.rotation.z;
    for (let i = 0; i < 5; i++) updateWeaponModel(model, 1 / 30, { spin: -15 });
    expect(spinner.rotation.z).not.toBe(spinMid);
    expect(ud.anim.spin).toBeLessThan(0);

    // Recovery: with no firing/recoil input, kick and charge decay back to rest.
    for (let i = 0; i < 90; i++) updateWeaponModel(model, 1 / 30, {});
    expect(Math.abs(kick.position.z)).toBeLessThan(0.001);
    expect(Math.abs(kick.rotation.x)).toBeLessThan(0.001);
    expect(Math.abs(chargeObj.position.z - beforeZ)).toBeLessThan(1e-4);
    expect(Math.abs(em.emissiveIntensity - baseEm)).toBeLessThan(0.05);
    expect(Math.abs(ud.anim.spin)).toBeLessThan(0.5);

    // Explicit recoil drives the kick directly.
    updateWeaponModel(model, 1 / 30, { recoil: 1 });
    expect(kick.position.z).toBeGreaterThan(0);
    disposeWeaponModel(model);
  });

  it('animates chrono clock hands and works with omitted/partial state', () => {
    const model = buildWeaponModel('time-out');
    const ud = model.userData as Record<string, any>;
    const hands = ud.clockHands as { obj: THREE.Object3D }[];
    expect(hands.length).toBe(2);
    const before = hands[0].obj.rotation.x;
    for (let i = 0; i < 10; i++) updateWeaponModel(model, 1 / 30);
    expect(hands[0].obj.rotation.x).not.toBe(before);
    // Legacy workbench signature: (group, dt, time, appearance).
    const beforeLegacy = hands[0].obj.rotation.x;
    updateWeaponModel(model, 1 / 30, 2.5, appearance({ reactive: true }));
    expect(hands[0].obj.rotation.x).not.toBe(beforeLegacy);
    expect(ud.reactive).toBe(false);
    disposeWeaponModel(model);
  });

  it('is safe for NaN/Infinity/negative/huge dt and garbage state values', () => {
    const model = buildWeaponModel('the-federal-reserve', appearance({ charmId: 'charm-a', reactive: true }));
    updateWeaponModel(model, NaN);
    updateWeaponModel(model, Infinity);
    updateWeaponModel(model, -5);
    updateWeaponModel(model, 1e9, { charge: NaN, recoil: Infinity, firing: -3, spin: NaN, time: Infinity, reactive: true });
    updateWeaponModel(model, 0, { charge: 99, recoil: -99, spin: 1e9 });
    updateWeaponModel(model, 1 / 60, null as any);
    updateWeaponModel(model, 1 / 60, { time: 1.25, charge: 0.7, firing: 0.5, recoil: 0.9, spin: 12, reactive: true });
    expectModelFinite(model);
    const ud = model.userData as Record<string, any>;
    expect(Number.isFinite(ud.anim.clock + ud.anim.recoil + ud.anim.spin + ud.anim.charge + ud.anim.firing)).toBe(true);
    disposeWeaponModel(model);
  });

  it('disposes owned geometries, materials and textures exactly once and becomes inert', () => {
    const model = buildWeaponModel(
      'the-entire-gdp',
      appearance({
        finish: 'carbon',
        pattern: 'eagle',
        wear: 0.6,
        reactive: true,
        charmId: 'charm-a',
        decalId: 'decal-a',
        holoId: 'holo-a',
        lightingId: 'light-a',
        housingId: 'house-a',
      }),
    );
    const ud = model.userData as Record<string, any>;
    const meshes = collectMeshes(model);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    for (const m of meshes) {
      geos.add(m.geometry);
      mats.add(m.material as THREE.Material);
    }
    const geoSpies = [...geos].map((g) => vi.spyOn(g, 'dispose'));
    const matSpies = [...mats].map((m) => vi.spyOn(m, 'dispose'));
    const textures = ud.textures as THREE.Texture[];
    expect(textures.length).toBeGreaterThan(0);
    const texSpies = textures.map((t) => vi.spyOn(t, 'dispose'));

    disposeWeaponModel(model);
    for (const spy of geoSpies) expect(spy).toHaveBeenCalledTimes(1);
    for (const spy of matSpies) expect(spy).toHaveBeenCalledTimes(1);
    for (const spy of texSpies) expect(spy).toHaveBeenCalledTimes(1);
    expect(model.children.length).toBe(0);
    expect(model.userData.disposed).toBe(true);
    expect(model.userData.modulesApplied).toEqual([]);
    expect(model.userData.reactive).toBe(false);
    for (const kind of ['charm', 'decal', 'holo', 'lighting', 'housing']) {
      expect(model.userData.moduleGroups[kind]).toBeNull();
    }

    // Idempotent + inert afterwards.
    expect(() => disposeWeaponModel(model)).not.toThrow();
    expect(() => applyWeaponAppearance(model, appearance({ charmId: 'charm-b' }))).not.toThrow();
    expect(() => updateWeaponModel(model, 1 / 30, { firing: 1, charge: 1 })).not.toThrow();
    expect(model.children.length).toBe(0);
    const out = getMuzzleWorld(model);
    expect(Number.isFinite(out.x + out.y + out.z)).toBe(true);
  });

  it('reports stats without leaking models across repeated builds', () => {
    const first = getModelStats('liberty-belle');
    const second = getModelStats('liberty-belle');
    expect(second).toEqual(first);
    expect(first.meshes).toBeGreaterThanOrEqual(10);
    expect(first.materials).toBe(6);
  });
});

// ---------------------------------------------------------------------------
// OperationVfx — direct spawners
// ---------------------------------------------------------------------------

describe('OperationVfx — construction and direct spawners', () => {
  it('constructs headlessly, attaches to scene and reports empty stats', () => {
    expect(typeof document).toBe('undefined');
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    expect(fx.group.isGroup).toBe(true);
    expect(fx.group.parent).toBe(scene);
    expect(fx.group.name).toBe('operation-vfx');
    expect(fx.getStats()).toEqual({ active: 0, spawned: 0 });
    expect(fx.getQuality()).toBe('high');
    expect(fx.group.children.length).toBe(5);
    fx.dispose();
    expect(scene.children.includes(fx.group)).toBe(false);
    expect(fx.group.children.length).toBe(0);
  });

  it('spawns every direct effect type and drains them back to zero', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    fx.spawnMuzzleFlash({ x: 0, y: 1.5, z: -1 }, { x: 0, y: 0, z: -1 }, '#ffd166', 1.2);
    fx.spawnTracer({ x: 0, y: 1.5, z: -1 }, { x: 4, y: 1.2, z: -12 }, 0x66ccff, 0.05);
    fx.spawnImpact({ x: 4, y: 1.2, z: -12 }, '#ff8844', 1.3);
    fx.spawnExplosion({ x: 2, y: 0.5, z: -8 }, 3.2, 0xff7733);
    fx.spawnBeam({ x: 0, y: 1.4, z: -1 }, { x: 0, y: 1.4, z: -30 }, 0x66ffee, 0.4);
    fx.spawnEnemyDefeat({ x: 1, y: 0.8, z: -6 }, 0xe5613f);
    fx.spawnComicBurst({ x: 1, y: 1.2, z: -6 }, 'WHAM!', '#ffd24a');
    fx.spawnPickup({ x: -2, y: 0.6, z: -4 }, '#39d98a');
    for (const id of ABILITIES) fx.spawnAbilityBurst(id, { x: 0, y: 1.2, z: -5 });
    // Slow-mo should not break spawns/updates.
    fx.setSlowMo(true, 0.5);
    expect(fx.isSlowMo()).toBe(true);
    fx.setSlowMo(false);

    const stats = fx.getStats();
    expect(stats.active).toBeGreaterThan(30);
    expect(stats.spawned).toBeGreaterThanOrEqual(15);
    expectVfxFinite(fx);

    // Effects visibly decay over time and eventually all expire.
    stepVfx(fx, 0.5);
    const mid = fx.getStats();
    expect(mid.active).toBeLessThan(stats.active);
    expect(mid.active).toBeGreaterThan(0);
    expectVfxFinite(fx);

    stepVfx(fx, 12);
    expect(fx.getStats().active).toBe(0);
    expect(fx.getStats().spawned).toBe(stats.spawned);
    expectVfxFinite(fx);
    fx.dispose();
  });

  it('spawns fireworks and the giant eagle, then cleans both up after their duration', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    fx.spawnFireworks({ x: 0, y: 4, z: -8 });
    fx.spawnEagle({ x: 0, y: 3, z: -8 }, 1.5);
    const afterSpawn = fx.getStats();
    expect(afterSpawn.active).toBeGreaterThan(3);
    const rig = fx.group.getObjectByName('vfx-eagle');
    expect(rig).toBeTruthy();
    const eagleMeshes = collectMeshes(rig!);
    expect(eagleMeshes.length).toBeGreaterThanOrEqual(15);
    expect(rig!.visible).toBe(true);

    // Mid-flight: eagle moves, flaps and stays finite.
    const startPos = rig!.position.clone();
    stepVfx(fx, 0.5);
    expect(rig!.position.distanceTo(startPos)).toBeGreaterThan(1);
    expect(rig!.visible).toBe(true);
    expect(fx.group.getObjectByName('vfx-eagle')).toBeTruthy();
    expectVfxFinite(fx);
    // Some firework bursts have fired by now.
    expect(fx.getStats().active).toBeGreaterThan(0);

    stepVfx(fx, 16);
    expect(fx.getStats().active).toBe(0);
    expect(fx.group.getObjectByName('vfx-eagle')).toBeUndefined();
    expect(fx.group.children.length).toBe(5);
    expectVfxFinite(fx);
    fx.dispose();
  });

  it('keeps particle colours stable across spark loops (no cumulative white drift)', () => {
    const fx = new OperationVfx({ scene: makeScene(), quality: 'ultra' });
    fx.spawnMuzzleFlash({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, '#ff0000', 1.5);
    const colors: THREE.Color[] = [];
    fx.group.traverse((obj) => {
      const sprite = obj as THREE.Sprite;
      if (sprite.isSprite && sprite.visible) {
        colors.push((sprite.material as THREE.SpriteMaterial).color.clone());
      }
    });
    expect(colors.length).toBeGreaterThanOrEqual(4);
    for (const c of colors) {
      expect(c.r).toBeGreaterThan(0.9);
      expect(c.g).toBeLessThan(0.65);
      expect(c.b).toBeLessThan(0.65);
    }
    fx.dispose();
  });

  it('spawnComicBurst stores the label and falls back to a DataTexture burst without DOM', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    fx.spawnComicBurst({ x: 0, y: 1, z: -3 }, 'FREEDOM!', '#ffd24a');
    const sprite = fx.group.getObjectByName('vfx-comic-0') as THREE.Sprite | undefined;
    expect(sprite).toBeTruthy();
    expect(sprite!.userData.text).toBe('FREEDOM!');
    expect(sprite!.visible).toBe(true);
    const mat = sprite!.material as THREE.SpriteMaterial;
    expect(mat.map).toBeInstanceOf(THREE.DataTexture);
    expect((mat.map as THREE.DataTexture).image.width).toBeLessThanOrEqual(64);
    stepVfx(fx, 2);
    expect(fx.getStats().active).toBe(0);
    fx.dispose();
  });
});

// ---------------------------------------------------------------------------
// OperationVfx — combat event bridge
// ---------------------------------------------------------------------------

describe('OperationVfx — handleCombatEvent bridge', () => {
  function combatEvents(weaponId = 'freedom-machine'): CombatVfxEvent[] {
    const def = getWeapon(weaponId)!;
    return [
      {
        type: 'muzzle',
        weaponId,
        position: { x: 0.2, y: 1.4, z: -0.6 },
        direction: { x: 0, y: 0, z: -1 },
        vfxProfile: def.vfxProfile,
        element: 'fire',
        scale: 1.1,
      },
      {
        type: 'tracer',
        weaponId,
        from: { x: 0.2, y: 1.4, z: -0.8 },
        to: { x: 5, y: 1.1, z: -14 },
        element: 'fire',
        vfxProfile: def.vfxProfile,
        hit: true,
      },
      {
        type: 'impact',
        weaponId,
        position: { x: 5, y: 1.1, z: -14 },
        element: 'fire',
        targetId: 'enemy-1',
        crit: true,
        splash: false,
        vfxProfile: def.vfxProfile,
      },
      {
        type: 'explosion',
        weaponId,
        position: { x: 5, y: 0.5, z: -14 },
        radius: 3.5,
        damage: 80,
        element: 'fire',
        source: 'rocket',
      },
      {
        type: 'beam',
        weaponId: 'presidential-pardon',
        from: { x: 0, y: 1.4, z: -1 },
        to: { x: 0, y: 1.2, z: -20 },
        element: 'none',
        hit: false,
        vfxProfile: 'beam',
      },
      {
        type: 'special',
        weaponId,
        special: 'ricochet',
        label: 'RICOCHET',
        position: { x: 3, y: 1.2, z: -10 },
        targetId: 'enemy-2',
        direction: { x: 1, y: 0, z: 0 },
      },
      { type: 'reload', weaponId, position: { x: 0, y: 1.2, z: -0.5 }, phase: 'start' },
      { type: 'reload', weaponId, position: { x: 0, y: 1.2, z: -0.5 }, phase: 'finish' },
      { type: 'weapon-switch', weaponId, previousWeaponId: 'liberty-belle', position: { x: 0.5, y: 1.3, z: -0.7 } },
    ];
  }

  it('handles every CombatSystem VFX event type', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    const events = combatEvents();
    for (const ev of events) fx.handleCombatEvent(ev);
    const stats = fx.getStats();
    expect(stats.spawned).toBeGreaterThanOrEqual(events.length);
    expect(stats.active).toBeGreaterThan(20);
    expectVfxFinite(fx);
    stepVfx(fx, 0.25);
    expectVfxFinite(fx);
    stepVfx(fx, 12);
    expect(fx.getStats().active).toBe(0);
    fx.dispose();
  });

  it('handles special keywords, extra event aliases and malformed payloads safely', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    const extras: any[] = [
      { type: 'special', special: 'gravity-well', label: 'GRAVITY', position: { x: 1, y: 1, z: -4 } },
      { type: 'special', special: 'time-slow', label: 'TIME OUT', position: { x: 1, y: 1, z: -4 } },
      { type: 'special', special: 'freedom-ring', label: 'FREEDOM', position: { x: 1, y: 1, z: -4 } },
      { type: 'special', special: 'quantum-mark', label: 'PHASE', position: { x: 1, y: 1, z: -4 } },
      { type: 'special', special: 'nuke', label: 'DEFICIT', position: { x: 1, y: 1, z: -4 } },
      { type: 'special', special: 'mystery', label: 'MYSTERY', position: { x: 1, y: 1, z: -4 } },
      { type: 'combat:impact', position: { x: 2, y: 1, z: -3 }, crit: true, splash: true, element: 'ice' },
      { type: 'enemy-defeat', position: { x: 2, y: 1, z: -3 }, color: '#e5613f' },
      { type: 'pickup', position: { x: 2, y: 0.5, z: -3 }, color: 0x39d98a },
      { type: 'ability', abilityId: 'bullet-time', origin: { x: 0, y: 1, z: -2 } },
      { type: 'comic', position: { x: 0, y: 1, z: -2 }, text: 'KICKFLIP!', color: '#ffd24a' },
      { type: 'eagle', origin: { x: 0, y: 4, z: -8 }, duration: 1.2 },
      { type: 'fireworks', origin: { x: 0, y: 4, z: -8 } },
      { type: 'slowmo', active: true, strength: 0.6 },
      { type: 'slowmo', active: false },
      { type: 'unknown-event-type', position: { x: 0, y: 0, z: 0 } },
      { type: 'muzzle' },
      { type: 'tracer', from: { x: 1, y: 2, z: 3 } },
      { type: 'beam' },
      { type: 'impact', position: { x: NaN, y: Infinity, z: 0 } },
      { type: 'explosion', position: { x: 1, y: 2, z: 3 }, radius: NaN },
      { type: 'explosion', position: { x: 1, y: 2, z: 3 }, radius: -500, color: 'not-a-color' },
      { type: 'reload' },
      { type: 'weapon-switch' },
      { type: 'special' },
      { type: 'ability' },
      {},
      null,
      undefined,
      42,
      'muzzle',
    ];
    for (const ev of extras) {
      expect(() => fx.handleCombatEvent(ev)).not.toThrow();
    }
    expectVfxFinite(fx);
    expect(fx.getStats().active).toBeGreaterThan(0);
    stepVfx(fx, 0.5);
    expectVfxFinite(fx);
    stepVfx(fx, 20);
    expect(fx.getStats().active).toBe(0);
    expectVfxFinite(fx);
    fx.dispose();
  });
});

// ---------------------------------------------------------------------------
// OperationVfx — caps, pooling, slow-mo, dt safety, clear/dispose
// ---------------------------------------------------------------------------

describe('OperationVfx — pooling caps, quality scaling and lifecycle', () => {
  function flood(fx: OperationVfx, iterations = 1): void {
    for (let i = 0; i < iterations; i++) {
      const x = (i % 17) - 8;
      const z = -4 - (i % 23);
      const y = 0.5 + ((i * 7) % 11) * 0.15;
      fx.spawnMuzzleFlash({ x, y, z }, { x: 0, y: 0, z: -1 }, 0xffd166, 1);
      fx.spawnTracer({ x, y, z }, { x: x + 3, y: y + 0.4, z: z - 10 }, 0x66ccff, 0.04);
      fx.spawnImpact({ x: x + 3, y: y + 0.4, z: z - 10 }, '#ff8844', 1.4);
      fx.handleCombatEvent({
        type: 'explosion',
        weaponId: 'the-entire-gdp',
        position: { x, y: 0.4, z },
        radius: 3,
        element: 'fire',
        source: 'test',
      });
      fx.spawnBeam({ x, y, z }, { x: x, y, z: z - 18 }, 0x66ffee, 0.3);
      fx.spawnComicBurst({ x, y: y + 1, z }, 'BOOM!', '#ffd24a');
    }
  }

  it('caps massive event batches without allocating and drains to zero', () => {
    for (const quality of ['low', 'high', 'ultra'] as const) {
      const scene = makeScene();
      const fx = new OperationVfx({ scene, quality });
      const childrenBefore = fx.group.children.length;
      flood(fx, 90); // 90 × 6+ effects, far beyond pool capacity
      fx.spawnEnemyDefeat({ x: 0, y: 1, z: -4 }, '#ff5d5d');
      fx.spawnPickup({ x: 1, y: 1, z: -4 }, '#39d98a');
      fx.spawnFireworks({ x: 0, y: 5, z: -10 });
      fx.spawnAbilityBurst('american-dream', { x: 0, y: 1.2, z: -4 });

      const stats = fx.getStats();
      expect(Number.isInteger(stats.active)).toBe(true);
      expect(stats.active).toBeGreaterThan(0);
      // Pools never grow: children count stays fixed during massive batches.
      expect(fx.group.children.length).toBe(childrenBefore);
      expect(stats.active).toBeLessThanOrEqual(quality === 'low' ? 100 : 400);
      expect(stats.spawned).toBeGreaterThan(500);
      expectVfxFinite(fx);

      stepVfx(fx, 1);
      const mid = fx.getStats();
      expect(mid.active).toBeLessThan(stats.active);
      expectVfxFinite(fx);
      expect(fx.group.children.length).toBe(childrenBefore);

      stepVfx(fx, 25);
      expect(fx.getStats().active).toBe(0);
      expect(fx.group.children.length).toBe(childrenBefore);
      fx.dispose();
    }
  });

  it('scales active caps by quality and setQuality() trims live effects', () => {
    const sceneLow = makeScene();
    const low = new OperationVfx({ scene: sceneLow, quality: 'low' });
    const sceneUltra = makeScene();
    const ultra = new OperationVfx({ scene: sceneUltra, quality: 'ultra' });
    flood(low, 40);
    flood(ultra, 40);
    const lowStats = low.getStats();
    const ultraStats = ultra.getStats();
    expect(lowStats.active).toBeLessThan(ultraStats.active);
    expect(lowStats.active).toBeLessThanOrEqual(100);
    expect(ultraStats.active).toBeLessThanOrEqual(400);

    ultra.setQuality('low');
    expect(ultra.getQuality()).toBe('low');
    const trimmed = ultra.getStats();
    expect(trimmed.active).toBeLessThanOrEqual(100);
    expect(trimmed.active).toBeLessThan(ultraStats.active);
    expectVfxFinite(ultra);

    // Invalid quality is ignored.
    ultra.setQuality('potato' as any);
    expect(ultra.getQuality()).toBe('low');
    low.dispose();
    ultra.dispose();
  });

  it('setSlowMo slows pooled effect life and resumes when disabled', () => {
    const a = new OperationVfx({ scene: makeScene(), quality: 'high' });
    const b = new OperationVfx({ scene: makeScene(), quality: 'high' });
    const from = { x: 0, y: 1, z: 0 };
    const to = { x: 0, y: 1, z: -10 };
    a.spawnBeam(from, to, '#66ffee', 0.3);
    b.spawnBeam(from, to, '#66ffee', 0.3);
    b.setSlowMo(true, 0.9); // 10% playback speed
    expect(b.isSlowMo()).toBe(true);
    expect(a.isSlowMo()).toBe(false);

    // 5 updates of 0.1s: normal beam (life .3) expires, slowed beam only aged .05s.
    for (let i = 0; i < 5; i++) {
      a.update(0.1);
      b.update(0.1);
    }
    expect(a.getStats().active).toBe(0);
    expect(b.getStats().active).toBe(1);
    expectVfxFinite(b);

    b.setSlowMo(false);
    for (let i = 0; i < 5; i++) b.update(0.1);
    expect(b.getStats().active).toBe(0);
    a.dispose();
    b.dispose();
  });

  it('is safe for non-finite and extreme dt values, and uses the camera for billboards', () => {
    const scene = makeScene();
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 500);
    camera.position.set(0, 2, 6);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld(true);
    const fx = new OperationVfx({ scene, quality: 'medium' });
    fx.spawnImpact({ x: 0, y: 1, z: 0 }, '#ffd166', 1.5);
    fx.spawnExplosion({ x: 0, y: 0.5, z: -2 }, 2, '#ff8844');
    fx.spawnPickup({ x: 1, y: 0.5, z: 0 }, '#39d98a');
    fx.spawnComicBurst({ x: 0, y: 1.5, z: 0 }, 'TEST');
    const initialActive = fx.getStats().active;
    expect(initialActive).toBeGreaterThan(10);

    // Non-finite / non-positive dt values are treated as zero.
    expect(() => {
      fx.update(NaN, camera);
      fx.update(Infinity, camera);
      fx.update(-1, camera);
      fx.update(0, camera);
    }).not.toThrow();
    expect(fx.getStats().active).toBe(initialActive);
    expectVfxFinite(fx);

    // A huge dt is clamped to 0.1 s per call (safe progress, never skips bounds).
    expect(() => fx.update(1e9, camera)).not.toThrow();
    expectVfxFinite(fx);
    const afterHuge = fx.getStats().active;
    expect(afterHuge).toBeGreaterThan(0);
    expect(afterHuge).toBeLessThanOrEqual(initialActive);
    stepVfx(fx, 10, 1 / 30, camera);
    expect(fx.getStats().active).toBe(0);
    expectVfxFinite(fx);
    fx.dispose();
  });

  it('clear() deactivates everything; dispose() empties the group, detaches it and is idempotent', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'high' });
    fx.spawnExplosion({ x: 0, y: 0, z: -4 }, 3, '#ff8844');
    fx.spawnBeam({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: -10 }, '#66ffee', 0.5);
    fx.spawnComicBurst({ x: 0, y: 1, z: -3 }, 'K.O.!');
    fx.spawnEagle({ x: 0, y: 4, z: -8 }, 3);
    fx.spawnFireworks({ x: 0, y: 5, z: -8 });
    expect(fx.getStats().active).toBeGreaterThan(5);
    expect(fx.group.getObjectByName('vfx-eagle')).toBeTruthy();

    fx.clear();
    expect(fx.getStats().active).toBe(0);
    expect(fx.isSlowMo()).toBe(false);
    expect(fx.group.getObjectByName('vfx-eagle')).toBeUndefined();
    expect(fx.group.parent).toBe(scene);
    for (const child of fx.group.children) {
      expect(child.visible).toBe(false);
      for (const sub of child.children) expect(sub.visible).toBe(false);
    }

    // Can be reused after clear().
    fx.spawnImpact({ x: 1, y: 1, z: -2 }, '#ffd166', 1);
    expect(fx.getStats().active).toBeGreaterThan(0);

    const spawnedBeforeDispose = fx.getStats().spawned;
    fx.dispose();
    expect(fx.group.parent).toBeNull();
    expect(scene.children.includes(fx.group)).toBe(false);
    expect(fx.group.children.length).toBe(0);
    expect(fx.getStats().active).toBe(0);

    // Inert and idempotent after dispose.
    expect(() => {
      fx.dispose();
      fx.clear();
      fx.update(0.016);
      fx.spawnImpact({ x: 0, y: 0, z: 0 }, '#fff', 1);
      fx.handleCombatEvent({ type: 'explosion', position: { x: 0, y: 0, z: 0 }, radius: 3 });
      fx.setSlowMo(true, 0.5);
      fx.setQuality('ultra');
    }).not.toThrow();
    expect(fx.group.children.length).toBe(0);
    expect(fx.getStats()).toEqual({ active: 0, spawned: spawnedBeforeDispose });
  });

  it('handles repeated quality switches and mixed spawner/event traffic without leaks', () => {
    const scene = makeScene();
    const fx = new OperationVfx({ scene, quality: 'ultra' });
    const baseChildren = fx.group.children.length;
    for (let round = 0; round < 8; round++) {
      fx.setQuality((['medium', 'low', 'high', 'ultra'] as const)[round % 4]);
      for (let i = 0; i < 12; i++) {
        fx.spawnImpact({ x: i * 0.3, y: 1, z: -3 - i * 0.2 }, '#ffd166', 1);
        fx.spawnExplosion({ x: -i * 0.2, y: 0.3, z: -5 }, 1.5 + (i % 3), '#ff8844');
      }
      fx.update(1 / 30);
      expectVfxFinite(fx);
      expect(fx.group.children.length).toBe(baseChildren);
      expect(fx.getStats().active).toBeLessThanOrEqual(400);
    }
    stepVfx(fx, 25);
    expect(fx.getStats().active).toBe(0);
    fx.dispose();
    expect(fx.group.children.length).toBe(0);
  });
});
