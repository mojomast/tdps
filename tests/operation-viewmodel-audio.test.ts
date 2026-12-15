/**
 * GRIPTAPE — OPERATION KICKFLIP: viewmodel + audio unit tests (Team E + J).
 *
 * Runs in Node with no browser: Web Audio is exercised through an injected
 * minimal fake AudioContext (validating every AudioParam call), and the
 * viewmodel is driven with real THREE.Scene / PerspectiveCamera objects.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { BoardState, PlayerState } from '../src/contracts';
import type { AbilityId, OperationModeId, WeaponAppearance } from '../src/contracts/operation';
import { WEAPON_DEFINITIONS, getWeapon } from '../src/operation/catalog/weapons';
import { WeaponViewModel, type ViewmodelContext } from '../src/operation/viewmodel';
import { OperationCarry } from '../src/operation/OperationCarry';
import { PlayerRig } from '../src/player/PlayerRig';
import {
  MAX_MUSIC_VOICES,
  MAX_SFX_VOICES,
  MUSIC_TRACK_METADATA,
  OperationAudio,
  type OperationMusicTrackId,
} from '../src/operation/operationAudio';

// ===========================================================================
// Shared fixtures
// ===========================================================================

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    forwardSpeed: 0,
    speed: 0,
    mode: 'ground',
    grounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
    surface: 'concrete',
    crouch: 0,
    jumpCharge: 0,
    airTime: 0,
    coyoteTime: 0,
    jumpBuffer: 0,
    landingCompression: 0,
    bailTimer: 0,
    switchStance: false,
    pushing: false,
    braking: false,
    sliding: false,
    balance: 0,
    balanceDanger: 0,
    grindTargetId: null,
    manualKind: 'none',
    distance: 0,
    stanceVisual: 'regular',
    ...overrides,
  };
}

function makeBoard(player: PlayerState, overrides: Partial<BoardState> = {}): BoardState {
  return {
    position: { x: player.position.x, y: player.position.y + 0.094, z: player.position.z },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    velocity: { x: 0, y: 0, z: 0 },
    flipAngle: 0,
    shoveAngle: 0,
    pitch: 0,
    roll: 0,
    activeTrickId: null,
    flipProgress: 0,
    shoveProgress: 0,
    grabAmount: 0,
    footFlick: 0,
    separated: false,
    ...overrides,
  };
}

function makeAppearance(weaponId: string): WeaponAppearance {
  const def = getWeapon(weaponId) ?? WEAPON_DEFINITIONS[0];
  return {
    primary: def.model.primary,
    secondary: def.model.secondary,
    accent: def.model.accent,
    emissive: def.model.emissive,
    finish: 'metallic',
    pattern: 'stars',
    wear: 0.15,
    reactive: false,
    charmId: null,
    decalId: null,
    holoId: null,
    lightingId: null,
    housingId: null,
  };
}

function makeCtx(
  camera: THREE.PerspectiveCamera,
  overrides: Partial<ViewmodelContext> = {},
): ViewmodelContext {
  const player = overrides.player ?? makePlayer();
  const board = overrides.board ?? makeBoard(player);
  return {
    player,
    board,
    camera,
    firing: false,
    firePulse: 0,
    aiming: false,
    reloading: false,
    reloadProgress: 0,
    charge: 0,
    switching: false,
    switchProgress: 0,
    inspect: false,
    abilityActive: false,
    overdrive: 0,
    timeScale: 1,
    settings: { viewmodelMovement: 1 },
    ...overrides,
  };
}

function expectVecFinite(v: THREE.Vector3, label = 'vector'): void {
  expect(Number.isFinite(v.x), `${label}.x`).toBe(true);
  expect(Number.isFinite(v.y), `${label}.y`).toBe(true);
  expect(Number.isFinite(v.z), `${label}.z`).toBe(true);
}

// ===========================================================================
// Viewmodel tests
// ===========================================================================

describe('OperationCarry', () => {
  it('keeps two solved wrists on the same equipped mesh through motion, swaps, bails and camera cuts', () => {
    const vm = new WeaponViewModel();
    const rig = new PlayerRig();
    const camera = new THREE.PerspectiveCamera();
    const carry = new OperationCarry(rig.group, vm);
    const mount = vm.group.getObjectByName('weaponMount')!;
    const player = makePlayer({ position: { x: 23, y: 1, z: -36 }, speed: 9 });
    const board = makeBoard(player);
    rig.setFirstPerson(false);
    vm.setVisible(false);
    for (const id of ['liberty-belle', 'long-weekend', 'the-entire-gdp']) {
      vm.setWeapon(id, makeAppearance(id));
      const equipped = mount.children[0];
      for (let i = 0; i < 60; i++) {
        const t = i / 60;
        camera.rotation.set(Math.sin(6 * t) * 0.8, t + 0.4, 0, 'YXZ');
        player.landingCompression = i === 18 ? 1 : 0;
        const pose = carry.prepare(1 / 60, camera, player, board, i < 30, i === 22 ? 1 : 0,
          { reloading: i >= 30, reloadProgress: 2 * t - 1, charge: t })!;
        rig.update(1 / 60, player, board, 0, pose);
        carry.update();
        expect(mount.children).toHaveLength(0);
        expect(carry.group.children).toHaveLength(1);
        expect(carry.group.children[0]).toBe(equipped);
        for (const [index, side] of ['left', 'right'].entries()) {
          const wrist = rig.group.getObjectByName(`hand_${side}`)!.getWorldPosition(new THREE.Vector3());
          expect(wrist.distanceTo(pose.wrists[index])).toBeLessThan(1e-5);
        }
        expect(pose.wrists[0].distanceTo(pose.wrists[1])).toBeCloseTo(pose.offsets[0].distanceTo(pose.offsets[1]), 5);
      }
    }
    const last = carry.group.children[0];
    player.mode = 'bail';
    expect(carry.prepare(1 / 60, camera, player, board, false, 0, null)).toBeUndefined();
    expect(mount.children[0]).toBe(last);
    rig.setFirstPerson(true);
    rig.setExternalArms(true);
    expect(rig.group.getObjectByName('arm_left')!.visible).toBe(false);
    rig.setExternalArms(false);
    expect(rig.group.getObjectByName('arm_left')!.visible).toBe(true);
    carry.dispose();
    expect(carry.group.parent).toBeNull();
    vm.dispose();
    expect(last.userData.disposed).toBe(true);
    rig.dispose();
  });
});

describe('WeaponViewModel', () => {
  it('constructs with gloved arms and sane defaults without scene/camera', () => {
    const vm = new WeaponViewModel();
    const dbg = vm.getDebugState();
    expect(dbg.visible).toBe(true);
    expect(dbg.finite).toBe(true);
    expect(dbg.weaponId).toBe('');
    expect(dbg.armMeshes).toBeGreaterThan(20);
    expect(dbg.recoil).toBe(0);
    expect(dbg.reloadDrop).toBe(0);
    expect(dbg.inspectAmount).toBe(0);
    expect(vm.group.children.length).toBeGreaterThan(0);
    expect(vm.group.parent).toBeNull();

    // Arms exist by name and hold gloved-hand + sleeve parts.
    expect(vm.group.getObjectByName('viewmodelArm_left')).toBeTruthy();
    expect(vm.group.getObjectByName('viewmodelArm_right')).toBeTruthy();
    expect(vm.group.getObjectByName('wristEnergyCell')).toBeTruthy();
    for (const side of ['left', 'right']) {
      const arm = vm.group.getObjectByName(`viewmodelArm_${side}`)!;
      let meshes = 0;
      arm.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshes++;
      });
      expect(meshes).toBeGreaterThan(10);
      expect(arm.getObjectByName(`glove_${side}`)).toBeTruthy();
      expect(arm.getObjectByName(`sleeve_${side}`)).toBeTruthy();
      expect(arm.getObjectByName(`handStar_${side}`)).toBeTruthy();
      expect(arm.getObjectByName(`elbowPatch_${side}`)).toBeTruthy();
    }
    vm.dispose();
  });

  it('adds group to the scene, copies camera world pose, and aims with the camera', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ scene, camera: cam });
    expect(vm.group.parent).toBe(scene);

    cam.position.set(4.5, 2.25, -7.75);
    cam.rotation.set(0.18, 0.85, -0.06, 'YXZ');
    cam.updateMatrixWorld(true);
    const p = makePlayer({ position: { x: 4.5, y: 2.25, z: -7.75 }, yaw: 0.85, speed: 6 });
    vm.update(1 / 60, makeCtx(cam, { player: p, board: makeBoard(p) }));
    expect(vm.group.position.distanceTo(cam.position)).toBeLessThan(1e-6);
    expect(Math.abs(vm.group.quaternion.angleTo(cam.quaternion))).toBeLessThan(1e-6);

    // Move the camera: pose follows next update.
    cam.position.set(-12, 9, 30);
    cam.rotation.set(-0.3, -2.1, 0.12, 'YXZ');
    vm.update(1 / 60, makeCtx(cam, { player: p, board: makeBoard(p) }));
    expect(vm.group.position.distanceTo(cam.position)).toBeLessThan(1e-6);
    expect(Math.abs(vm.group.quaternion.angleTo(cam.quaternion))).toBeLessThan(1e-6);
    vm.dispose();
  });

  it('equips several catalog weapons, re-applies appearance live, and swaps models', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ scene, camera: cam, quality: 'high' });
    const mount = vm.group.getObjectByName('weaponMount')!;
    expect(mount).toBeTruthy();

    const ids = ['liberty-belle', 'boom-board', 'eagle-one', 'long-weekend', 'taxpayer', 'frostbite', 'quantum-kickflip', 'the-entire-gdp'];
    for (const id of ids) {
      const def = getWeapon(id);
      expect(def, `catalog has ${id}`).toBeTruthy();
      vm.setWeapon(id, makeAppearance(id));
      const dbg = vm.getDebugState();
      expect(dbg.weaponId).toBe(id);
      expect(dbg.finite).toBe(true);
      expect(mount.children.length).toBe(1);
      expect(dbg.armMeshes).toBeGreaterThan(20);
      vm.update(1 / 60, makeCtx(cam));
      expect(vm.getDebugState().finite).toBe(true);
    }

    // Same weapon + new appearance: live re-apply without rebuilding.
    const weaponId = 'eagle-one';
    vm.setWeapon(weaponId, makeAppearance(weaponId));
    const model = mount.children[0];
    const recolored = { ...makeAppearance(weaponId), primary: '#00ffcc', accent: '#ff00aa', finish: 'neon' as const };
    vm.setWeapon(weaponId, recolored);
    expect(mount.children[0]).toBe(model);
    expect(mount.children.length).toBe(1);
    expect(vm.getDebugState().weaponId).toBe(weaponId);
    vm.update(1 / 60, makeCtx(cam));
    expect(vm.getDebugState().finite).toBe(true);

    // Switching to another id replaces the model.
    vm.setWeapon('taxpayer', makeAppearance('taxpayer'));
    expect(mount.children[0]).not.toBe(model);
    expect(mount.children.length).toBe(1);
    expect(vm.getDebugState().weaponId).toBe('taxpayer');
    vm.dispose();
  });

  it('recoil kicks on fire and settles back to rest', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ camera: cam });
    const ctx = makeCtx(cam);
    vm.update(1 / 60, ctx);
    vm.triggerFire(1);
    vm.update(1 / 60, ctx);
    // Muzzle flash is visible right after firing.
    const flash = vm.group.getObjectByName('viewmodelMuzzleFlash')!;
    expect(flash.visible).toBe(true);
    let peak = vm.getDebugState().recoil;
    for (let i = 0; i < 11; i++) {
      vm.update(1 / 60, ctx);
      peak = Math.max(peak, vm.getDebugState().recoil);
    }
    expect(peak).toBeGreaterThan(0.2);
    expect(peak).toBeLessThan(2);
    // Settle for 2 seconds.
    for (let i = 0; i < 120; i++) vm.update(1 / 60, ctx);
    expect(Math.abs(vm.getDebugState().recoil)).toBeLessThan(0.02);
    expect(flash.visible).toBe(false);

    // Stronger trigger strength produces a bigger kick.
    const vmSoft = new WeaponViewModel({ camera: cam });
    const vmHard = new WeaponViewModel({ camera: cam });
    vmSoft.triggerFire(0.4);
    vmHard.triggerFire(1.6);
    let soft = 0;
    let hard = 0;
    for (let i = 0; i < 10; i++) {
      vmSoft.update(1 / 60, ctx);
      vmHard.update(1 / 60, ctx);
      soft = Math.max(soft, vmSoft.getDebugState().recoil);
      hard = Math.max(hard, vmHard.getDebugState().recoil);
    }
    expect(hard).toBeGreaterThan(soft * 1.8);
    vm.dispose();
    vmSoft.dispose();
    vmHard.dispose();
  });

  it('reload dip responds to triggerReload and to ctx.reloading progress', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ camera: cam });
    vm.update(1 / 60, makeCtx(cam));
    expect(vm.getDebugState().reloadDrop).toBe(0);

    vm.triggerReload();
    let peak = 0;
    let dipY = Infinity;
    const mount = vm.group.getObjectByName('weaponMount')!;
    for (let i = 0; i < 70; i++) {
      vm.update(1 / 60, makeCtx(cam));
      peak = Math.max(peak, vm.getDebugState().reloadDrop);
      dipY = Math.min(dipY, mount.position.y);
    }
    expect(peak).toBeGreaterThan(0.8);
    expect(vm.getDebugState().finite).toBe(true);
    // Weapon visibly dips (weaponMount local Y goes down).
    expect(dipY).toBeLessThan(-0.2);
    // Finishes and returns.
    for (let i = 0; i < 130; i++) vm.update(1 / 60, makeCtx(cam));
    expect(vm.getDebugState().reloadDrop).toBe(0);

    // Game-driven reload curve.
    vm.update(1 / 60, makeCtx(cam, { reloading: true, reloadProgress: 0.5 }));
    expect(vm.getDebugState().reloadDrop).toBeCloseTo(1, 5);
    vm.update(1 / 60, makeCtx(cam, { reloading: true, reloadProgress: 1 }));
    expect(vm.getDebugState().reloadDrop).toBeLessThan(0.01);
    vm.dispose();
  });

  it('switch lowers and raises the weapon, inspect tilts and returns', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ camera: cam });
    const mount = vm.group.getObjectByName('weaponMount')!;
    vm.update(1 / 60, makeCtx(cam));
    const restY = mount.position.y;
    const restRotY = mount.rotation.y;

    vm.triggerSwitch();
    let lowest = restY;
    for (let i = 0; i < 40; i++) {
      vm.update(1 / 60, makeCtx(cam));
      lowest = Math.min(lowest, mount.position.y);
    }
    expect(lowest).toBeLessThan(restY - 0.12);
    expect(vm.getDebugState().finite).toBe(true);
    for (let i = 0; i < 70; i++) vm.update(1 / 60, makeCtx(cam));
    expect(mount.position.y).toBeGreaterThan(restY - 0.03);

    // ctx.switching / switchProgress too.
    vm.update(1 / 60, makeCtx(cam, { switching: true, switchProgress: 0.5 }));
    expect(mount.position.y).toBeLessThan(restY - 0.2);
    vm.update(1 / 60, makeCtx(cam));
    expect(mount.position.y).toBeGreaterThan(restY - 0.03);

    // Inspect.
    vm.triggerInspect();
    let peakInspect = 0;
    let peakYawDelta = 0;
    for (let i = 0; i < 55; i++) {
      vm.update(1 / 60, makeCtx(cam));
      const dbg = vm.getDebugState();
      peakInspect = Math.max(peakInspect, dbg.inspectAmount);
      peakYawDelta = Math.max(peakYawDelta, Math.abs(mount.rotation.y - restRotY));
    }
    expect(peakInspect).toBeGreaterThan(0.8);
    expect(peakYawDelta).toBeGreaterThan(0.6);
    for (let i = 0; i < 130; i++) vm.update(1 / 60, makeCtx(cam));
    expect(vm.getDebugState().inspectAmount).toBe(0);
    expect(Math.abs(mount.rotation.y - restRotY)).toBeLessThan(0.05);

    // Held inspect from Game.
    vm.update(1 / 60, makeCtx(cam, { inspect: true }));
    expect(vm.getDebugState().inspectAmount).toBeGreaterThan(0.5);
    vm.update(1 / 60, makeCtx(cam, { inspect: false }));
    expect(vm.getDebugState().inspectAmount).toBe(0);
    vm.dispose();
  });

  it('ability flourish, overdrive and charge energize the wrist cell and stay finite', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ camera: cam });
    vm.setWeapon('liberty-belle', makeAppearance('liberty-belle'));
    vm.update(1 / 60, makeCtx(cam));
    const cellCore = vm.group.getObjectByName('cellCore') as THREE.Mesh;
    expect(cellCore).toBeTruthy();
    const cellMat = cellCore.material as THREE.MeshStandardMaterial;
    const baseIntensity = cellMat.emissiveIntensity;
    const baseColor = cellMat.emissive.getHex();

    const abilities: AbilityId[] = ['bullet-time', 'freedom-overdrive', 'eagle-vision', 'gravity-vacation', 'american-dream'];
    for (const id of abilities) {
      vm.triggerAbility(id);
      let peakIntensity = 0;
      let peakEmissive = -1;
      for (let i = 0; i < 40; i++) {
        vm.update(1 / 60, makeCtx(cam));
        peakIntensity = Math.max(peakIntensity, cellMat.emissiveIntensity);
        peakEmissive = Math.max(peakEmissive, cellMat.emissive.r + cellMat.emissive.g + cellMat.emissive.b);
      }
      expect(peakIntensity, `${id} intensifies wrist cell glow`).toBeGreaterThan(baseIntensity + 0.5);
      expect(vm.getDebugState().finite).toBe(true);
      // Let the flourish expire.
      for (let i = 0; i < 90; i++) vm.update(1 / 60, makeCtx(cam));
    }

    // Overdrive + charge + abilityActive all raise steady-state glow.
    const energized = () => makeCtx(cam, { charge: 1, overdrive: 1, abilityActive: true, firing: true, timeScale: 0.4 });
    for (let i = 0; i < 24; i++) vm.update(1 / 60, energized());
    expect(vm.getDebugState().finite).toBe(true);
    expect(cellMat.emissiveIntensity).toBeGreaterThan(baseIntensity + 1);
    expect(cellMat.emissive.getHex()).not.toBe(baseColor);
    vm.dispose();
  });

  it('viewmodelMovement=0 nearly freezes movement sway compared to 1.5', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const run = (movement: number) => {
      const vm = new WeaponViewModel({ camera: cam });
      const player = makePlayer({ speed: 11, forwardSpeed: 11, pushing: true, velocity: { x: 0, y: 0, z: -11 } });
      let maxSwayX = 0;
      let maxSwayY = 0;
      let maxBob = 0;
      for (let i = 0; i < 90; i++) {
        // Carve left continuously + manual balance wobble.
        player.yaw += 0.055;
        player.mode = i % 40 < 20 ? 'ground' : 'manual';
        player.grounded = player.mode === 'ground';
        player.balance = Math.sin(i * 0.2) * 0.9;
        const ctx = makeCtx(cam, {
          player,
          board: makeBoard(player),
          settings: { viewmodelMovement: movement },
        });
        vm.update(1 / 60, ctx);
        const dbg = vm.getDebugState();
        maxSwayX = Math.max(maxSwayX, Math.abs(dbg.swayX));
        maxSwayY = Math.max(maxSwayY, Math.abs(dbg.swayY));
        maxBob = Math.max(maxBob, Math.abs(dbg.bob));
        expect(dbg.finite).toBe(true);
      }
      vm.dispose();
      return { maxSwayX, maxSwayY, maxBob };
    };

    const still = run(0);
    const normal = run(1);
    const strong = run(1.5);

    expect(still.maxSwayX).toBeLessThan(1e-6);
    expect(still.maxSwayY).toBeLessThan(1e-6);
    expect(still.maxBob).toBeLessThan(1e-6);
    expect(strong.maxSwayX).toBeGreaterThan(0.5);
    expect(strong.maxSwayY).toBeGreaterThan(0.2);
    expect(strong.maxBob).toBeGreaterThan(0.1);
    expect(strong.maxSwayX).toBeGreaterThan(normal.maxSwayX * 1.2);
    expect(strong.maxSwayY).toBeGreaterThan(normal.maxSwayY * 1.2);
    expect(strong.maxBob).toBeGreaterThan(normal.maxBob * 1.2);
  });

  it('responds to speed, air, grind, manual, tricks, aim and bail with finite poses', () => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ camera: cam });
    vm.setWeapon('long-weekend', makeAppearance('long-weekend'));
    const mount = vm.group.getObjectByName('weaponMount')!;
    const pose = () => ({ x: mount.position.x, y: mount.position.y, z: mount.position.z, rx: mount.rotation.x, ry: mount.rotation.y, rz: mount.rotation.z });
    const settle = (ctx: ViewmodelContext, frames = 40) => {
      for (let i = 0; i < frames; i++) {
        vm.update(1 / 60, ctx);
        expect(vm.getDebugState().finite).toBe(true);
      }
    };

    const basePlayer = makePlayer();
    settle(makeCtx(cam, { player: basePlayer, board: makeBoard(basePlayer) }));
    const rest = pose();

    // Air: lifts up.
    const airP = makePlayer({ mode: 'air', grounded: false, speed: 9, airTime: 0.4 });
    settle(makeCtx(cam, { player: airP, board: makeBoard(airP) }));
    const air = pose();
    expect(air.y).toBeGreaterThan(rest.y + 0.01);

    // Grind: low guard.
    const grindP = makePlayer({ mode: 'grind', grounded: true, speed: 8, balance: 0.2 });
    settle(makeCtx(cam, { player: grindP, board: makeBoard(grindP) }));
    const grind = pose();
    expect(grind.y).toBeLessThan(rest.y - 0.02);

    // Manual: rocks with balance.
    const manualP = makePlayer({ mode: 'manual', grounded: true, speed: 8, balance: 0.9 });
    settle(makeCtx(cam, { player: manualP, board: makeBoard(manualP) }));
    const manual = pose();
    expect(Math.abs(manual.rz - rest.rz)).toBeGreaterThan(0.05);

    // Tricks: board roll/pitch tilts weapon.
    const trickP = makePlayer({ mode: 'air', grounded: false, speed: 9 });
    const trickB = makeBoard(trickP, { activeTrickId: 'kickflip', roll: 0.8, pitch: 0.5, flipProgress: 0.25 });
    settle(makeCtx(cam, { player: trickP, board: trickB }));
    const trick = pose();
    expect(Math.abs(trick.rz - air.rz)).toBeGreaterThan(0.03);

    // Aim: pulls toward center (x decreases) and levels out.
    const aimP = makePlayer();
    settle(makeCtx(cam, { player: aimP, board: makeBoard(aimP), aiming: true }), 60);
    const aim = pose();
    expect(Math.abs(aim.x)).toBeLessThan(Math.abs(rest.x) * 0.35);

    // Bail: drops low.
    const bailP = makePlayer({ mode: 'bail', grounded: false, bailTimer: 1 });
    settle(makeCtx(cam, { player: bailP, board: makeBoard(bailP) }));
    const bail = pose();
    expect(bail.y).toBeLessThan(rest.y - 0.05);
    vm.dispose();
  });

  it('stays finite across hundreds of frames of varied chaotic input', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(85, 16 / 9, 0.08, 500);
    scene.add(cam);
    const vm = new WeaponViewModel({ scene, camera: cam, quality: 'medium' });
    vm.setWeapon('frostbite', makeAppearance('frostbite'));
    const modes: PlayerState['mode'][] = ['ground', 'air', 'grind', 'manual', 'bail'];
    const abilities: AbilityId[] = ['bullet-time', 'freedom-overdrive', 'eagle-vision', 'gravity-vacation', 'american-dream'];
    const player = makePlayer();
    let trickCounter = 0;

    for (let i = 0; i < 480; i++) {
      const t = i / 60;
      player.speed = 4 + 9 * (0.5 + 0.5 * Math.sin(t * 1.7));
      player.forwardSpeed = player.speed;
      player.velocity = { x: Math.cos(t) * player.speed, y: Math.sin(t * 3) * 2, z: -Math.sin(t) * player.speed };
      player.yaw += 0.03 * Math.sin(t * 0.9) + (i % 60 === 0 ? 0.4 : 0);
      player.mode = modes[Math.floor(i / 48) % modes.length];
      player.grounded = player.mode === 'ground';
      player.crouch = 0.5 + 0.5 * Math.sin(t * 2.1);
      player.landingCompression = i % 37 === 0 ? 0.9 : 0;
      player.pushing = i % 50 < 15;
      player.braking = i % 70 > 55;
      player.balance = Math.sin(t * 2.7);
      player.jumpCharge = (i % 90) / 90;

      trickCounter = player.mode === 'air' ? trickCounter + 0.08 : 0;
      const board = makeBoard(player, {
        activeTrickId: player.mode === 'air' ? 'kickflip' : null,
        roll: Math.sin(t * 2.2) * 0.9,
        pitch: Math.cos(t * 1.6) * 0.7,
        flipProgress: trickCounter % 1,
        shoveProgress: (trickCounter * 0.5) % 1,
      });

      if (i % 11 === 0) vm.triggerFire(0.5 + (i % 3) * 0.5);
      if (i % 97 === 0) vm.triggerReload();
      if (i % 131 === 0) vm.triggerSwitch();
      if (i % 173 === 0) vm.triggerInspect();
      if (i % 59 === 0) vm.triggerAbility(abilities[(i / 59) % abilities.length | 0]);
      if (i % 200 === 0) {
        const swapId = i % 400 === 0 ? 'boom-board' : 'frostbite';
        vm.setWeapon(swapId, makeAppearance(swapId));
      }

      const ctx = makeCtx(cam, {
        player,
        board,
        firing: i % 5 < 2,
        firePulse: i % 5 === 0 ? 0.9 : 0,
        aiming: i % 120 < 35,
        reloading: i % 160 > 130,
        reloadProgress: (i % 160 - 130) / 30,
        charge: 0.5 + 0.5 * Math.sin(t * 4),
        switching: i % 190 < 8,
        switchProgress: (i % 190) / 8,
        inspect: i % 300 > 260,
        abilityActive: i % 240 > 200,
        overdrive: Math.max(0, Math.sin(t * 0.8)),
        timeScale: 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 0.6)),
        settings: { viewmodelMovement: 0.3 + 1.2 * (0.5 + 0.5 * Math.sin(t * 0.4)) },
      });
      vm.update(i % 29 === 0 ? 0.05 : 1 / 60, ctx);
      const dbg = vm.getDebugState();
      expect(dbg.finite, `frame ${i} finite`).toBe(true);
      for (const key of ['recoil', 'reloadDrop', 'swayX', 'swayY', 'bob', 'inspectAmount'] as const) {
        expect(Number.isFinite(dbg[key]), `frame ${i} ${key}`).toBe(true);
      }
      const muzzle = vm.getMuzzleWorldPosition();
      expectVecFinite(muzzle, `frame ${i} muzzle`);
      expect(vm.group.position.distanceTo(cam.position)).toBeLessThan(1e-5);
    }
    vm.dispose();
  });

  it('handles missing scene/camera and malformed inputs without throwing', () => {
    const vm = new WeaponViewModel({ quality: 'low' });
    const cam = new THREE.PerspectiveCamera();
    const minimal = { camera: undefined } as unknown as ViewmodelContext;
    expect(() => vm.update(1 / 60, minimal)).not.toThrow();
    expect(vm.getDebugState().finite).toBe(true);
    expect(vm.getDebugState().armMeshes).toBeGreaterThan(10);

    vm.setWeapon('liberty-belle');
    // NaN / Infinity inputs are sanitised.
    const bad = makeCtx(cam, {
      player: makePlayer({ speed: Number.NaN, yaw: Number.POSITIVE_INFINITY, crouch: Number.NaN, balance: Number.NaN }),
      board: makeBoard(makePlayer(), { roll: Number.NaN, pitch: Number.POSITIVE_INFINITY }),
      charge: Number.NaN,
      overdrive: Number.POSITIVE_INFINITY,
      timeScale: Number.NaN,
      settings: { viewmodelMovement: Number.NaN },
    });
    vm.update(Number.NaN, bad);
    vm.update(5, bad);
    expect(vm.getDebugState().finite).toBe(true);
    expectVecFinite(vm.getMuzzleWorldPosition(), 'muzzle');
    vm.dispose();
  });

  it('setVisible toggles rendering, reset clears state, dispose cleans up', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    const vm = new WeaponViewModel({ scene, camera: cam });
    vm.setWeapon('liberty-belle', makeAppearance('liberty-belle'));
    vm.setVisible(false);
    expect(vm.group.visible).toBe(false);
    expect(vm.getDebugState().visible).toBe(false);
    vm.update(1 / 60, makeCtx(cam));
    expect(vm.getDebugState().finite).toBe(true);
    vm.setVisible(true);
    vm.update(1 / 60, makeCtx(cam));
    expect(vm.group.visible).toBe(true);
    expect(vm.getDebugState().visible).toBe(true);

    vm.triggerFire(1.5);
    vm.triggerReload();
    vm.triggerSwitch();
    vm.triggerInspect();
    vm.triggerAbility('gravity-vacation');
    for (let i = 0; i < 20; i++) vm.update(1 / 60, makeCtx(cam));
    vm.reset();
    const resetDbg = vm.getDebugState();
    expect(resetDbg.recoil).toBe(0);
    expect(resetDbg.reloadDrop).toBe(0);
    expect(resetDbg.inspectAmount).toBe(0);
    expect(resetDbg.swayX).toBe(0);
    expect(resetDbg.swayY).toBe(0);
    expect(resetDbg.bob).toBe(0);
    expect(resetDbg.finite).toBe(true);
    expect(resetDbg.weaponId).toBe('liberty-belle');

    const muzzle = new THREE.Vector3();
    const returned = vm.getMuzzleWorldPosition(muzzle);
    expect(returned).toBe(muzzle);
    expectVecFinite(muzzle, 'muzzle');

    vm.dispose();
    expect(vm.group.parent).toBeNull();
    expect(vm.group.children.length).toBe(0);
    const disposedDbg = vm.getDebugState();
    expect(disposedDbg.armMeshes).toBe(0);
    expect(disposedDbg.visible).toBe(false);
    expect(disposedDbg.finite).toBe(true);
    expect(() => vm.update(1 / 60, makeCtx(cam))).not.toThrow();
    expect(() => vm.triggerFire()).not.toThrow();
    expect(() => vm.setWeapon('boom-board')).not.toThrow();
    expect(vm.getDebugState().weaponId).toBe('liberty-belle');
    expectVecFinite(vm.getMuzzleWorldPosition(), 'muzzle after dispose');
    expect(() => vm.dispose()).not.toThrow();
  });

  it('keeps the hip-fire pose low-right and clear of the crosshair, and centers when aiming', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(80, 16 / 9, 0.08, 500);
    scene.add(cam);
    cam.updateMatrixWorld(true);
    const vm = new WeaponViewModel({ scene, camera: cam });
    const mount = vm.group.getObjectByName('weaponMount')!;
    const armL = vm.group.getObjectByName('viewmodelArm_left')!;
    const armR = vm.group.getObjectByName('viewmodelArm_right')!;

    for (const id of ['liberty-belle', 'shredder', 'boom-board', 'long-weekend']) {
      vm.setWeapon(id, makeAppearance(id));
      vm.reset();
      const restCtx = makeCtx(cam);
      for (let i = 0; i < 30; i++) vm.update(1 / 60, restCtx);
      const model = mount.children[0] as THREE.Group;
      expect(model, `${id} model mounted`).toBeTruthy();
      vm.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      // Camera is at the origin looking −Z, so world == camera-local here.
      expect(box.min.x, `${id} stays right of the crosshair`).toBeGreaterThan(0.0);
      expect(box.max.y, `${id} stays below the horizon line`).toBeLessThan(0.06);
      expect(box.min.z, `${id} sits in front of the camera`).toBeLessThan(-0.12);
      expect(box.max.z, `${id} does not poke behind the eye`).toBeLessThan(0.2);
      // Arms enter from the lower corners toward the weapon.
      expect(armR.position.x).toBeGreaterThan(0.08);
      expect(armR.position.y).toBeLessThan(-0.1);
      expect(armR.position.z).toBeLessThan(-0.25);
      expect(armL.position.x).toBeGreaterThan(0.0);
      expect(armL.position.y).toBeLessThan(-0.1);
      expect(armL.position.z).toBeLessThan(-0.25);

      // Aiming pulls the weapon toward screen center.
      const hipX = mount.position.x;
      const hipY = mount.position.y;
      const aimCtx = makeCtx(cam, { aiming: true });
      for (let i = 0; i < 60; i++) vm.update(1 / 60, aimCtx);
      expect(Math.abs(mount.position.x)).toBeLessThan(hipX * 0.3);
      expect(mount.position.y).toBeGreaterThan(hipY);
      expect(vm.getDebugState().finite).toBe(true);
    }
    vm.dispose();
  });

  it('getMuzzleWorldPosition returns a finite world-space point for varied weapons', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 500);
    cam.position.set(10, 3, 20);
    cam.rotation.set(0.1, 1.2, 0, 'YXZ');
    scene.add(cam);
    const vm = new WeaponViewModel({ scene, camera: cam });
    for (const id of ['liberty-belle', 'boom-board', 'eagle-one', 'the-entire-gdp']) {
      vm.setWeapon(id, makeAppearance(id));
      vm.update(1 / 60, makeCtx(cam));
      const m = vm.getMuzzleWorldPosition(new THREE.Vector3());
      expectVecFinite(m, `muzzle ${id}`);
      expect(m.distanceTo(cam.position)).toBeGreaterThan(0.05);
      expect(m.distanceTo(cam.position)).toBeLessThan(3);
    }
    vm.dispose();
  });
});

// ===========================================================================
// Fake Web Audio implementation for OperationAudio tests
// ===========================================================================

const fakeErrors: string[] = [];

function failFake(message: string): never {
  fakeErrors.push(message);
  throw new Error(message);
}

class FakeParam {
  value: number;
  ops = 0;

  constructor(value = 0) {
    this.value = value;
  }

  private check(v: number, t: number, what: string, positive = false): void {
    if (!Number.isFinite(v)) failFake(`${what}: non-finite value ${v}`);
    if (positive && v <= 0) failFake(`${what}: value must be > 0 (got ${v})`);
    if (!Number.isFinite(t) || t < 0) failFake(`${what}: bad time ${t}`);
  }

  setValueAtTime(v: number, t: number): FakeParam {
    this.check(v, t, 'setValueAtTime');
    this.value = v;
    this.ops++;
    return this;
  }

  linearRampToValueAtTime(v: number, t: number): FakeParam {
    this.check(v, t, 'linearRamp');
    this.value = v;
    this.ops++;
    return this;
  }

  exponentialRampToValueAtTime(v: number, t: number): FakeParam {
    this.check(v, t, 'expRamp', true);
    this.value = v;
    this.ops++;
    return this;
  }

  setTargetAtTime(v: number, t: number, tc: number): FakeParam {
    this.check(v, t, 'setTarget');
    if (!(tc > 0) || !Number.isFinite(tc)) failFake('setTarget: bad time constant');
    this.value = v;
    this.ops++;
    return this;
  }

  cancelScheduledValues(t: number): FakeParam {
    if (!Number.isFinite(t) || t < 0) failFake('cancelScheduledValues: bad time');
    this.ops++;
    return this;
  }

  cancelAndHoldAtTime(t: number): FakeParam {
    if (!Number.isFinite(t) || t < 0) failFake('cancelAndHoldAtTime: bad time');
    this.ops++;
    return this;
  }
}

class FakeNode {
  readonly kind: string;
  outputs: FakeNode[] = [];
  disconnected = false;

  constructor(kind: string) {
    this.kind = kind;
  }

  connect<T>(dest: T): T {
    if (!dest) failFake(`${this.kind}.connect(undefined)`);
    this.outputs.push(dest as unknown as FakeNode);
    return dest;
  }

  disconnect(): void {
    this.outputs = [];
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
  constructor() {
    super('gain');
  }
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  started = false;
  stopped = false;
  startTime = 0;
  stopTime = 0;
  onended: (() => void) | null = null;

  constructor() {
    super('oscillator');
  }

  start(when = 0): void {
    if (this.started) failFake('oscillator started twice');
    if (!Number.isFinite(when) || when < 0) failFake(`oscillator start bad time ${when}`);
    this.started = true;
    this.startTime = when;
  }

  stop(when = 0): void {
    if (!this.started) failFake('oscillator stopped before start');
    if (!Number.isFinite(when) || when < 0) failFake(`oscillator stop bad time ${when}`);
    if (when < this.startTime - 1e-9) failFake(`oscillator stop ${when} before start ${this.startTime}`);
    this.stopped = true;
    this.stopTime = when;
  }
}

class FakeBuffer {
  readonly duration: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    if (channels < 1 || length < 1 || sampleRate < 1) failFake('createBuffer invalid dimensions');
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channels = [];
    for (let i = 0; i < channels; i++) this.channels.push(new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    const c = this.channels[channel];
    if (!c) failFake(`getChannelData invalid channel ${channel}`);
    return c;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  playbackRate = new FakeParam(1);
  started = false;
  stopped = false;
  startTime = 0;
  stopTime = 0;
  onended: (() => void) | null = null;

  constructor() {
    super('bufferSource');
  }

  start(when = 0, offset = 0): void {
    if (this.started) failFake('buffer source started twice');
    if (!this.buffer) failFake('buffer source started without a buffer');
    if (!Number.isFinite(when) || when < 0) failFake(`buffer source bad start time ${when}`);
    if (!Number.isFinite(offset) || offset < 0 || offset >= this.buffer.duration) {
      failFake(`buffer source offset ${offset} out of range [0, ${this.buffer.duration})`);
    }
    this.started = true;
    this.startTime = when;
  }

  stop(when = 0): void {
    if (!this.started) failFake('buffer source stopped before start');
    if (!Number.isFinite(when) || when < 0) failFake(`buffer source bad stop time ${when}`);
    if (when < this.startTime - 1e-9) failFake(`buffer source stop ${when} before start ${this.startTime}`);
    this.stopped = true;
    this.stopTime = when;
  }
}

class FakeBiquad extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  gain = new FakeParam(0);
  constructor() {
    super('biquad');
  }
}

class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample = 'none';
  constructor() {
    super('shaper');
  }
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam(-24);
  knee = new FakeParam(30);
  ratio = new FakeParam(12);
  attack = new FakeParam(0.003);
  release = new FakeParam(0.25);
  constructor() {
    super('compressor');
  }
}

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeNode('destination');
  gains: FakeGain[] = [];
  oscillators: FakeOscillator[] = [];
  bufferSources: FakeBufferSource[] = [];
  filters: FakeBiquad[] = [];
  shapers: FakeShaper[] = [];
  buffers: FakeBuffer[] = [];
  compressors: FakeCompressor[] = [];
  resumeCalls = 0;
  closeCalls = 0;

  createGain(): FakeGain {
    const n = new FakeGain();
    this.gains.push(n);
    return n;
  }
  createOscillator(): FakeOscillator {
    const n = new FakeOscillator();
    this.oscillators.push(n);
    return n;
  }
  createBufferSource(): FakeBufferSource {
    const n = new FakeBufferSource();
    this.bufferSources.push(n);
    return n;
  }
  createBiquadFilter(): FakeBiquad {
    const n = new FakeBiquad();
    this.filters.push(n);
    return n;
  }
  createWaveShaper(): FakeShaper {
    const n = new FakeShaper();
    this.shapers.push(n);
    return n;
  }
  createDynamicsCompressor(): FakeCompressor {
    const n = new FakeCompressor();
    this.compressors.push(n);
    return n;
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    const b = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(b);
    return b;
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls++;
    this.state = 'closed';
    return Promise.resolve();
  }

  /** Voices (oscillators + buffer sources) created so far. */
  voiceNodes(): number {
    return this.oscillators.length + this.bufferSources.length;
  }

  frequencyTrail(): number[] {
    return this.oscillators.map((o) => Math.round(o.frequency.value * 100) / 100);
  }
}

class MemoryStorage {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  clear(): void {
    this.data.clear();
  }
  key(index: number): string | null {
    return Array.from(this.data.keys())[index] ?? null;
  }
  get length(): number {
    return this.data.size;
  }
}

function makeAudio() {
  const ctx = new FakeAudioContext();
  let factoryCalls = 0;
  const audio = new OperationAudio({
    storage: null,
    audioContextFactory: () => {
      factoryCalls++;
      return ctx as unknown as AudioContext;
    },
  });
  return { audio, ctx, getFactoryCalls: () => factoryCalls };
}

const ALL_TRACK_IDS: OperationMusicTrackId[] = [
  'skate-punk',
  'hardcore',
  'breakbeat',
  'industrial-rock',
  'alternative-metal',
  'hip-hop',
];

const WEAPON_PROFILES = [
  'liberty-belle-crack',
  'freedom-machine-chatter',
  'boom-board-blast',
  'eagle-one-pulse-burst',
  'weekend-crack',
  'big-gov-thoom',
  'heatwave-roar',
  'frostbite-hiss',
  'thunder-truck-honk-zap',
  'romance-gurgle',
  'gravity-violation-wub',
  'timeout-chime-warp',
  'kickflip-quantum-warp',
  'constitution-organ-charge',
  'eagle9000-screech-launch',
  'dispenser-whir-pop',
  'gdp-cataclysm',
  'sidearm',
  'rapid',
  'scatter',
  'pulse',
  'precision',
  'heavy',
  'fire',
  'ice',
  'shock',
  'toxic',
  'gravity',
  'chrono',
  'quantum',
  'freedom',
  'unknown-thing',
];

// ===========================================================================
// OperationAudio tests — no Web Audio environment
// ===========================================================================

describe('OperationAudio (no AudioContext)', () => {
  it('unlock resolves false and every method no-ops safely', async () => {
    fakeErrors.length = 0;
    const audio = new OperationAudio({ storage: null, audioContextFactory: () => null });
    expect(audio.isUnlocked()).toBe(false);
    expect(await audio.unlock()).toBe(false);
    expect(audio.isUnlocked()).toBe(false);

    // Volumes/mute still persist in memory safely.
    audio.setVolumes(0.7, 0.4, 0.9);
    audio.setMuted(true);
    audio.setMuted(false);

    // Every SFX entry point must be a silent no-op.
    expect(() => {
      audio.playDryFire();
      audio.playReload();
      audio.playReload('sidearm');
      audio.playWeaponSwitch();
      audio.playEnemyHit();
      audio.playEnemyHit('fire', true);
      audio.playEnemyDefeated();
      audio.playEnemyDefeated(true);
      audio.playEnemyTelegraph('boss');
      audio.playPlayerHit();
      audio.playBossStinger('commissioner');
      audio.playBossDefeated();
      audio.playRadioBlip('dispatch');
      audio.playMissionStart();
      audio.playMissionComplete('S');
      audio.playMissionFail();
      audio.playPickup('legendary');
      audio.playUpgrade();
      audio.playWorkbenchClick('tab');
      audio.playWorkbenchApply();
      audio.playComicSting();
      audio.playEagleScreech();
      audio.playFirework();
      audio.playGuitarStinger(2);
      for (const p of WEAPON_PROFILES) audio.playWeapon(p, 1);
      for (const id of ['bullet-time', 'freedom-overdrive', 'eagle-vision', 'gravity-vacation', 'american-dream'] as AbilityId[]) {
        audio.playAbility(id);
        audio.playAbilityEnd(id);
      }
    }).not.toThrow();

    // Music state transitions and updates are safe while locked.
    audio.setMusicState({ playing: true, track: 'hip-hop', intensity: 0.8, mode: 'freedom-run', bossActive: true, overdrive: true });
    expect(() => {
      for (let i = 0; i < 40; i++) audio.update(0.05);
    }).not.toThrow();
    const music = audio.getMusicState();
    expect(music.playing).toBe(true);
    expect(music.track).toBe('hip-hop');
    expect(music.intensity).toBeGreaterThan(0.8);
    const dbg = audio.getDebugState();
    expect(dbg.unlocked).toBe(false);
    expect(dbg.contextState).toBe('none');
    expect(dbg.musicPlaying).toBe(false);
    expect(dbg.activeVoices).toBe(0);
    expect(dbg.eventsPlayed).toBe(0);
    expect(dbg.track).toBe('hip-hop');

    expect(() => audio.stopAll()).not.toThrow();
    expect(audio.getMusicState().playing).toBe(false);
    expect(() => audio.dispose()).not.toThrow();
    expect(await audio.unlock()).toBe(false);
    expect(() => audio.playWeapon('liberty-belle-crack')).not.toThrow();
    expect(() => audio.update(0.05)).not.toThrow();
    expect(() => audio.dispose()).not.toThrow();
  });

  it('default constructor without a factory resolves false in Node', async () => {
    const hasWebAudio = typeof (globalThis as { AudioContext?: unknown }).AudioContext !== 'undefined';
    const audio = new OperationAudio({ storage: null });
    const ok = await audio.unlock();
    if (hasWebAudio) {
      // A browser-like environment may exist; only verify it did not throw.
      expect(typeof ok).toBe('boolean');
    } else {
      expect(ok).toBe(false);
      expect(audio.isUnlocked()).toBe(false);
    }
    audio.setMusicState({ playing: true, track: 'skate-punk' });
    audio.update(0.05);
    audio.dispose();
  });
});

// ===========================================================================
// OperationAudio tests — fake AudioContext
// ===========================================================================

describe('OperationAudio (fake AudioContext)', () => {
  it('exposes six original music track metadata entries', () => {
    expect(MUSIC_TRACK_METADATA.length).toBe(6);
    expect(MUSIC_TRACK_METADATA.map((m) => m.id)).toEqual(ALL_TRACK_IDS);
    const names = new Set<string>();
    const bpms: number[] = [];
    for (const meta of MUSIC_TRACK_METADATA) {
      expect(meta.name.length).toBeGreaterThan(2);
      expect(meta.style.length).toBeGreaterThan(2);
      expect(meta.tagline.length).toBeGreaterThan(8);
      expect(meta.bpm).toBeGreaterThanOrEqual(70);
      expect(meta.bpm).toBeLessThanOrEqual(230);
      names.add(meta.name);
      bpms.push(meta.bpm);
    }
    expect(names.size).toBe(6);
    expect(new Set(bpms).size).toBeGreaterThanOrEqual(5);
  });

  it('unlocks lazily, stays unlocked, and schedules weapon voices', async () => {
    fakeErrors.length = 0;
    const { audio, ctx, getFactoryCalls } = makeAudio();
    expect(audio.isUnlocked()).toBe(false);
    expect(ctx.gains.length).toBe(0);

    const ok = await audio.unlock();
    expect(ok).toBe(true);
    expect(audio.isUnlocked()).toBe(true);
    expect(ctx.state).toBe('running');
    expect(getFactoryCalls()).toBe(1);
    // Graph: master + music + sfx + 2 decks, compressor, noise buffers.
    expect(ctx.gains.length).toBeGreaterThanOrEqual(5);
    expect(ctx.compressors.length).toBe(1);
    expect(ctx.buffers.length).toBeGreaterThanOrEqual(3);

    // Unlock is idempotent (resumes again if needed, no second context).
    ctx.state = 'suspended';
    expect(await audio.unlock()).toBe(true);
    expect(ctx.state).toBe('running');
    expect(getFactoryCalls()).toBe(1);
    expect(ctx.resumeCalls).toBeGreaterThanOrEqual(2);

    const dbg0 = audio.getDebugState();
    expect(dbg0.unlocked).toBe(true);
    expect(dbg0.contextState).toBe('running');
    expect(dbg0.eventsPlayed).toBe(0);
    expect(dbg0.activeVoices).toBe(0);

    audio.playWeapon('liberty-belle-crack');
    const before = ctx.voiceNodes();
    audio.playWeapon('liberty-belle-crack');
    expect(ctx.voiceNodes()).toBeGreaterThan(before);
    const dbg = audio.getDebugState();
    expect(dbg.eventsPlayed).toBe(2);
    expect(dbg.activeVoices).toBe(2);
    expect(dbg.activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES);
    expect(fakeErrors).toEqual([]);
    audio.dispose();
  });

  it('plays every SFX method, caps simultaneous voices, and expires voices over time', async () => {
    fakeErrors.length = 0;
    const { audio, ctx } = makeAudio();
    await audio.unlock();

    const steps: Array<[string, () => void]> = [
      ['dryFire', () => audio.playDryFire()],
      ['reload', () => audio.playReload()],
      ['reload-profile', () => audio.playReload('boom-board-blast')],
      ['switch', () => audio.playWeaponSwitch()],
      ['hit', () => audio.playEnemyHit()],
      ['hit-fire-crit', () => audio.playEnemyHit('fire', true)],
      ['hit-ice', () => audio.playEnemyHit('ice')],
      ['hit-shock', () => audio.playEnemyHit('shock')],
      ['hit-toxic', () => audio.playEnemyHit('toxic')],
      ['hit-gravity', () => audio.playEnemyHit('gravity')],
      ['hit-time', () => audio.playEnemyHit('time')],
      ['hit-quantum', () => audio.playEnemyHit('quantum')],
      ['hit-freedom', () => audio.playEnemyHit('freedom')],
      ['defeated', () => audio.playEnemyDefeated()],
      ['defeated-big', () => audio.playEnemyDefeated(true)],
      ['telegraph', () => audio.playEnemyTelegraph()],
      ['telegraph-boss', () => audio.playEnemyTelegraph('boss')],
      ['telegraph-charge', () => audio.playEnemyTelegraph('charge')],
      ['telegraph-ranged', () => audio.playEnemyTelegraph('ranged')],
      ['telegraph-melee', () => audio.playEnemyTelegraph('melee')],
      ['playerHit', () => audio.playPlayerHit()],
      ['bossStinger', () => audio.playBossStinger('senator')],
      ['bossDefeated', () => audio.playBossDefeated()],
      ['radio', () => audio.playRadioBlip('dispatcher')],
      ['missionStart', () => audio.playMissionStart()],
      ['missionComplete-S', () => audio.playMissionComplete('S')],
      ['missionComplete-A', () => audio.playMissionComplete('A')],
      ['missionComplete-B', () => audio.playMissionComplete('B')],
      ['missionComplete-C', () => audio.playMissionComplete('C')],
      ['missionFail', () => audio.playMissionFail()],
      ['pickup-common', () => audio.playPickup('common')],
      ['pickup-uncommon', () => audio.playPickup('uncommon')],
      ['pickup-rare', () => audio.playPickup('rare')],
      ['pickup-epic', () => audio.playPickup('epic')],
      ['pickup-legendary', () => audio.playPickup('legendary')],
      ['pickup-unconstitutional', () => audio.playPickup('unconstitutionally-powerful')],
      ['upgrade', () => audio.playUpgrade()],
      ['wb-click', () => audio.playWorkbenchClick('tab')],
      ['wb-click-back', () => audio.playWorkbenchClick('back')],
      ['wb-apply', () => audio.playWorkbenchApply()],
      ['comic', () => audio.playComicSting()],
      ['eagle', () => audio.playEagleScreech()],
      ['firework', () => audio.playFirework()],
      ['guitar0', () => audio.playGuitarStinger(0)],
      ['guitar1', () => audio.playGuitarStinger(1)],
      ['guitar2', () => audio.playGuitarStinger(2)],
      ['guitar3', () => audio.playGuitarStinger(3)],
      ['ability-bullet-time', () => audio.playAbility('bullet-time')],
      ['ability-freedom-overdrive', () => audio.playAbility('freedom-overdrive')],
      ['ability-eagle-vision', () => audio.playAbility('eagle-vision')],
      ['ability-gravity-vacation', () => audio.playAbility('gravity-vacation')],
      ['ability-american-dream', () => audio.playAbility('american-dream')],
      ['ability-end-bullet-time', () => audio.playAbilityEnd('bullet-time')],
      ['ability-end-freedom-overdrive', () => audio.playAbilityEnd('freedom-overdrive')],
      ['ability-end-eagle-vision', () => audio.playAbilityEnd('eagle-vision')],
      ['ability-end-gravity-vacation', () => audio.playAbilityEnd('gravity-vacation')],
      ['ability-end-american-dream', () => audio.playAbilityEnd('american-dream')],
    ];

    let lastVoices = ctx.voiceNodes();
    for (const [name, fn] of steps) {
      // Advance the clock so voice slots free up between sounds.
      for (let i = 0; i < 12; i++) audio.update(0.25);
      const before = ctx.voiceNodes();
      const eventsBefore = audio.getDebugState().eventsPlayed;
      fn();
      expect(ctx.voiceNodes(), `${name} created nodes`).toBeGreaterThan(before);
      expect(audio.getDebugState().eventsPlayed, `${name} counted`).toBe(eventsBefore + 1);
      expect(audio.getDebugState().activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES);
      lastVoices = ctx.voiceNodes();
    }
    expect(lastVoices).toBeGreaterThan(200);
    expect(fakeErrors).toEqual([]);

    // Spam: simultaneous voices stay capped.
    for (let i = 0; i < 3 * 4; i++) audio.update(0.25); // clear window
    expect(audio.getDebugState().activeVoices).toBe(0);
    for (let i = 0; i < 120; i++) audio.playWeapon('liberty-belle-crack', 1);
    const spam = audio.getDebugState();
    expect(spam.activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES);
    expect(spam.activeVoices).toBeGreaterThan(0);
    expect(spam.eventsPlayed).toBeLessThan(60 + steps.length + 2);

    // After enough time all voices expire.
    for (let i = 0; i < 20; i++) audio.update(0.25);
    expect(audio.getDebugState().activeVoices).toBe(0);
    expect(fakeErrors).toEqual([]);
    audio.dispose();
  });

  it('weapon families sound distinct and vary deterministically per profile', async () => {
    fakeErrors.length = 0;
    // Distinctness: each family/element voice has a distinct structural synth recipe
    // (oscillator waveforms, noise bursts, filters) regardless of per-shot variation.
    const signatures = new Map<string, string>();
    for (const profile of WEAPON_PROFILES) {
      const { audio, ctx } = makeAudio();
      await audio.unlock();
      audio.playWeapon(profile, 1);
      const sig = [
        ctx.oscillators.map((o) => o.type).join('+'),
        ctx.bufferSources.length,
        ctx.filters.map((f) => f.type).join('+'),
      ].join('|');
      signatures.set(profile, sig);
      audio.dispose();
    }
    const baseKinds = ['sidearm', 'rapid', 'scatter', 'pulse', 'precision', 'heavy', 'fire', 'ice', 'shock', 'toxic', 'gravity', 'chrono', 'quantum', 'freedom'];
    const distinct = new Set(baseKinds.map((k) => signatures.get(k)));
    expect(distinct.size).toBe(baseKinds.length);
    expect(signatures.get('sidearm')).not.toBe(signatures.get('heavy'));
    expect(signatures.get('rapid')).not.toBe(signatures.get('scatter'));
    expect(signatures.get('liberty-belle-crack')).toBe(signatures.get('sidearm'));
    expect(signatures.get('big-gov-thoom')).toBe(signatures.get('heavy'));
    expect(signatures.get('heatwave-roar')).toBe(signatures.get('fire'));
    expect(signatures.get('gdp-cataclysm')).toBe(signatures.get('freedom'));

    // Deterministic variation: two fresh engines produce identical first/second shots.
    const run = async () => {
      const { audio, ctx } = makeAudio();
      await audio.unlock();
      audio.playWeapon('shredder-rip', 1);
      const first = ctx.frequencyTrail();
      audio.playWeapon('shredder-rip', 1);
      const second = ctx.frequencyTrail().slice(first.length);
      audio.update(2.5);
      audio.playWeapon('shredder-rip', 1);
      const fourth = ctx.frequencyTrail().slice(first.length + second.length);
      audio.dispose();
      return { first, second, fourth };
    };
    const a = await run();
    const b = await run();
    expect(a.first.length).toBeGreaterThan(0);
    expect(a.first).toEqual(b.first);
    expect(a.second).toEqual(b.second);
    // Variation actually changes the sound between shots.
    expect(a.second).not.toEqual(a.first);
    // ...and the sequence is deterministic, not random per call.
    expect(a.fourth.length).toBe(a.first.length);
    expect(fakeErrors).toEqual([]);
  });

  it('plays every catalog weapon audioProfile without errors and counts each event', async () => {
    fakeErrors.length = 0;
    const { audio, ctx } = makeAudio();
    await audio.unlock();
    expect(WEAPON_DEFINITIONS.length).toBeGreaterThanOrEqual(36);
    let expected = 0;
    for (const def of WEAPON_DEFINITIONS) {
      // Advance so the SFX voice window is always free.
      for (let i = 0; i < 4; i++) audio.update(0.25);
      const before = ctx.voiceNodes();
      audio.playWeapon(def.audioProfile, 1);
      expected++;
      expect(ctx.voiceNodes(), `${def.id} (${def.audioProfile})`).toBeGreaterThan(before);
      expect(audio.getDebugState().eventsPlayed, `${def.id} counted`).toBe(expected);
    }
    expect(fakeErrors).toEqual([]);
    audio.dispose();
  });

  it('applies volumes, mute and persists them through storage', async () => {
    fakeErrors.length = 0;
    const storage = new MemoryStorage();
    const ctx = new FakeAudioContext();
    const audio = new OperationAudio({
      storage: storage as unknown as Storage,
      audioContextFactory: () => ctx as unknown as AudioContext,
    });
    await audio.unlock();
    // gains order: master, music, sfx, deckA, deckB (compressor has no gain).
    const [master, music, sfx] = ctx.gains;
    expect(master.gain.value).toBeCloseTo(0.85, 5);
    expect(music.gain.value).toBeCloseTo(0.6, 5);
    expect(sfx.gain.value).toBeCloseTo(0.85, 5);

    audio.setVolumes(0.5, 0.25, 0.75);
    expect(master.gain.value).toBeCloseTo(0.5, 5);
    expect(music.gain.value).toBeCloseTo(0.25, 5);
    expect(sfx.gain.value).toBeCloseTo(0.75, 5);

    audio.setMuted(true);
    expect(master.gain.value).toBe(0);
    expect(music.gain.value).toBeCloseTo(0.25, 5);
    expect(sfx.gain.value).toBeCloseTo(0.75, 5);

    audio.setMuted(false);
    expect(master.gain.value).toBeCloseTo(0.5, 5);

    // Out-of-range values are clamped.
    audio.setVolumes(5, -2, 0.5);
    expect(master.gain.value).toBeCloseTo(1, 5);
    expect(music.gain.value).toBeCloseTo(0, 5);
    expect(sfx.gain.value).toBeCloseTo(0.5, 5);
    audio.setVolumes(0.4, 0.3, 0.6);
    audio.setMuted(true);
    audio.dispose();

    // A new instance restores the persisted mix.
    const ctx2 = new FakeAudioContext();
    const audio2 = new OperationAudio({
      storage: storage as unknown as Storage,
      audioContextFactory: () => ctx2 as unknown as AudioContext,
    });
    await audio2.unlock();
    const [master2, music2, sfx2] = ctx2.gains;
    expect(master2.gain.value).toBe(0);
    expect(music2.gain.value).toBeCloseTo(0.3, 5);
    expect(sfx2.gain.value).toBeCloseTo(0.6, 5);
    audio2.setMuted(false);
    expect(master2.gain.value).toBeCloseTo(0.4, 5);
    audio2.dispose();
    expect(fakeErrors).toEqual([]);
  });

  it('drives dynamic music: state transitions, track switching, layering and caps', async () => {
    fakeErrors.length = 0;
    const { audio, ctx } = makeAudio();

    // State before unlock is accepted and reported.
    audio.setMusicState({ playing: true, track: 'hip-hop', intensity: 0.5 });
    expect(audio.getMusicState()).toMatchObject({ playing: true, track: 'hip-hop' });
    expect(audio.getDebugState().musicPlaying).toBe(false);
    await audio.unlock();
    expect(audio.getDebugState().musicPlaying).toBe(true);

    // Advance: music schedules nodes.
    for (let i = 0; i < 30; i++) audio.update(0.05);
    const nodesAfterStart = ctx.voiceNodes();
    expect(nodesAfterStart).toBeGreaterThan(15);
    expect(audio.getDebugState().track).toBe('hip-hop');
    expect(audio.getDebugState().musicPlaying).toBe(true);
    expect(audio.getDebugState().activeVoices).toBeGreaterThan(0);
    expect(audio.getDebugState().activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES + MAX_MUSIC_VOICES);

    // Every track can be selected and keeps producing notes while playing.
    for (const track of ALL_TRACK_IDS) {
      const before = ctx.voiceNodes();
      audio.setMusicState({ playing: true, track, intensity: 0.6 });
      expect(audio.getDebugState().track).toBe(track);
      expect(audio.getMusicState().track).toBe(track);
      for (let i = 0; i < 24; i++) audio.update(0.05);
      expect(ctx.voiceNodes(), `${track} scheduled notes`).toBeGreaterThan(before);
      expect(audio.getDebugState().musicPlaying).toBe(true);
      expect(audio.getDebugState().activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES + MAX_MUSIC_VOICES);
    }

    // Mode defaults pick a track; an explicit track wins over the mode.
    audio.setMusicState({ playing: true, mode: 'freedom-run' });
    expect(audio.getMusicState().track).toBe('hip-hop');
    expect(audio.getMusicState().mode).toBe('freedom-run');
    audio.setMusicState({ playing: true, mode: 'sandbox' });
    expect(audio.getMusicState().track).toBe('industrial-rock');
    audio.setMusicState({ playing: true, mode: 'free', track: 'hardcore' });
    expect(audio.getMusicState().track).toBe('hardcore');
    expect(audio.getMusicState().mode).toBe('free');
    for (let i = 0; i < 10; i++) audio.update(0.05);

    // Intensity: boss + overdrive raise energy, menu lowers it.
    audio.setMusicState({ playing: true, track: 'beatdown' as unknown as OperationMusicTrackId, intensity: 0.4 });
    expect(audio.getDebugState().track).toBe('hardcore'); // invalid track id without mode keeps the current track
    // Legacy / unknown track ids fall back to the mode's signature style.
    audio.setMusicState({ playing: true, mode: 'trick-or-die', track: 'wax-poetic' as unknown as OperationMusicTrackId });
    expect(audio.getDebugState().track).toBe('hardcore');
    audio.setMusicState({ playing: true, mode: 'campaign', track: 'sidewalk-radio' as unknown as OperationMusicTrackId });
    expect(audio.getDebugState().track).toBe('alternative-metal');
    audio.setMusicState({ playing: true, mode: 'sandbox', track: 'hardcore', intensity: 0.4 });
    expect(audio.getDebugState().track).toBe('hardcore'); // explicit valid track always wins
    for (let i = 0; i < 6; i++) audio.update(0.05);
    audio.setMusicState({ playing: true, bossActive: false, overdrive: false, menu: false, missionProgress: 0 });
    const iBase = audio.getDebugState().intensity;
    expect(iBase).toBeCloseTo(0.4, 5);
    audio.setMusicState({ playing: true, bossActive: true });
    const iBoss = audio.getDebugState().intensity;
    expect(iBoss).toBeGreaterThan(iBase + 0.1);
    audio.setMusicState({ playing: true, overdrive: true });
    const iOver = audio.getDebugState().intensity;
    expect(iOver).toBeGreaterThan(iBoss + 0.15);
    audio.setMusicState({ playing: true, missionProgress: 1 });
    expect(audio.getDebugState().intensity).toBeGreaterThan(iOver);
    audio.setMusicState({ playing: true, menu: true });
    expect(audio.getDebugState().intensity).toBeLessThan(1);
    audio.setMusicState({ playing: true, menu: false, missionProgress: 0 });
    expect(audio.getDebugState().intensity).toBeCloseTo(iOver, 5);

    // The extra boss/overdrive layers schedule more voices in the same window.
    const windowRun = async (layers: { bossActive: boolean; overdrive: boolean; intensity: number }) => {
      const run = makeAudio();
      await run.audio.unlock();
      run.audio.setMusicState({ playing: true, track: 'hardcore', ...layers });
      for (let i = 0; i < 60; i++) run.audio.update(0.05);
      const created = run.ctx.voiceNodes();
      const dbg = run.audio.getDebugState();
      run.audio.dispose();
      return { created, dbg };
    };
    const plain = await windowRun({ bossActive: false, overdrive: false, intensity: 0.5 });
    const boss = await windowRun({ bossActive: true, overdrive: false, intensity: 0.5 });
    const over = await windowRun({ bossActive: false, overdrive: true, intensity: 0.5 });
    const both = await windowRun({ bossActive: true, overdrive: true, intensity: 0.5 });
    expect(boss.dbg.intensity).toBeGreaterThan(plain.dbg.intensity);
    expect(over.dbg.intensity).toBeGreaterThan(plain.dbg.intensity);
    expect(over.created).toBeGreaterThan(plain.created);
    expect(boss.created).toBeGreaterThan(plain.created);
    expect(both.created).toBeGreaterThan(over.created);

    // Pausing stops scheduling.
    audio.setMusicState({ playing: false });
    expect(audio.getDebugState().musicPlaying).toBe(false);
    for (let i = 0; i < 20; i++) audio.update(0.05);
    const pausedCount = ctx.voiceNodes();
    for (let i = 0; i < 30; i++) audio.update(0.05);
    expect(ctx.voiceNodes()).toBe(pausedCount);

    // Resume restarts the transport.
    audio.setMusicState({ playing: true, track: 'breakbeat', bossActive: false, overdrive: false, menu: false, intensity: 0.7 });
    for (let i = 0; i < 20; i++) audio.update(0.05);
    expect(ctx.voiceNodes()).toBeGreaterThan(pausedCount);
    expect(audio.getDebugState().musicPlaying).toBe(true);

    // Heavy long-run: voices stay bounded over 10 seconds of busy music + SFX spam.
    for (let i = 0; i < 200; i++) {
      audio.update(0.05);
      if (i % 3 === 0) audio.playWeapon('freedom-machine-chatter', 1);
      if (i % 17 === 0) audio.playEnemyHit('shock', true);
      const dbg = audio.getDebugState();
      expect(dbg.activeVoices).toBeLessThanOrEqual(MAX_SFX_VOICES + MAX_MUSIC_VOICES);
      expect(Number.isFinite(dbg.intensity)).toBe(true);
    }
    expect(fakeErrors).toEqual([]);
    audio.dispose();
  });

  it('stopAll, update edge cases and dispose clean up resources safely', async () => {
    fakeErrors.length = 0;
    const { audio, ctx } = makeAudio();
    await audio.unlock();
    audio.playWeapon('boom-board-blast');
    audio.setMusicState({ playing: true, track: 'alternative-metal', intensity: 0.9, overdrive: true });
    for (let i = 0; i < 30; i++) audio.update(0.05);
    expect(audio.getDebugState().activeVoices).toBeGreaterThan(0);
    expect(audio.getDebugState().musicPlaying).toBe(true);

    // Bad dt values never throw or poison state.
    expect(() => {
      audio.update(Number.NaN);
      audio.update(-5);
      audio.update(99);
    }).not.toThrow();
    expect(Number.isFinite(audio.getDebugState().intensity)).toBe(true);

    audio.stopAll();
    const stopped = audio.getDebugState();
    expect(stopped.activeVoices).toBe(0);
    expect(stopped.musicPlaying).toBe(false);
    expect(audio.getMusicState().playing).toBe(false);
    const nodeCount = ctx.voiceNodes();
    for (let i = 0; i < 20; i++) audio.update(0.05);
    expect(ctx.voiceNodes()).toBe(nodeCount);

    audio.dispose();
    expect(ctx.closeCalls).toBe(1);
    expect(ctx.state).toBe('closed');
    const disposed = audio.getDebugState();
    expect(disposed.unlocked).toBe(false);
    expect(disposed.musicPlaying).toBe(false);
    expect(audio.isUnlocked()).toBe(false);
    expect(await audio.unlock()).toBe(false);
    expect(() => {
      audio.playWeapon('liberty-belle-crack');
      audio.playBossStinger();
      audio.setMusicState({ playing: true, track: 'hardcore' });
      audio.update(0.05);
      audio.stopAll();
      audio.setVolumes(1, 1, 1);
      audio.setMuted(true);
      audio.dispose();
    }).not.toThrow();
    expect(ctx.closeCalls).toBe(1);
    expect(fakeErrors).toEqual([]);
  });

  it('still works when the fake context omits optional nodes (no compressor/waveshaper)', async () => {
    fakeErrors.length = 0;
    const ctx = new FakeAudioContext();
    // Shadow the optional factory methods with undefined (as on a minimal fake).
    (ctx as unknown as Record<string, unknown>).createDynamicsCompressor = undefined;
    (ctx as unknown as Record<string, unknown>).createWaveShaper = undefined;
    const audio = new OperationAudio({
      storage: null,
      audioContextFactory: () => ctx as unknown as AudioContext,
    });
    expect(await audio.unlock()).toBe(true);
    audio.playWeapon('gdp-cataclysm', 1);
    audio.setMusicState({ playing: true, track: 'industrial-rock', intensity: 0.8 });
    for (let i = 0; i < 20; i++) audio.update(0.05);
    expect(ctx.voiceNodes()).toBeGreaterThan(10);
    expect(audio.getDebugState().musicPlaying).toBe(true);
    audio.dispose();
    expect(fakeErrors).toEqual([]);
  });

  it('handles factory failures gracefully', async () => {
    fakeErrors.length = 0;
    const throwing = new OperationAudio({
      storage: null,
      audioContextFactory: () => {
        throw new Error('no audio');
      },
    });
    expect(await throwing.unlock()).toBe(false);
    expect(throwing.isUnlocked()).toBe(false);
    throwing.playWeapon('sidearm');
    throwing.dispose();

    // A context that throws during graph construction is closed and discarded.
    const halfBroken = new FakeAudioContext();
    (halfBroken as unknown as { createGain: () => FakeGain }).createGain = () => {
      throw new Error('boom');
    };
    const broken = new OperationAudio({
      storage: null,
      audioContextFactory: () => halfBroken as unknown as AudioContext,
    });
    expect(await broken.unlock()).toBe(false);
    expect(broken.isUnlocked()).toBe(false);
    expect(broken.getDebugState().contextState).toBe('none');
    expect(halfBroken.closeCalls).toBe(1);
    broken.dispose();
  });
});
