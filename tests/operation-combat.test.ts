import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import type {
  AbilityId,
  ComponentEffects,
  ElementId,
  EnemyArchetypeId,
  GameEvent,
  OperationFrameInput,
  OperationModeId,
  PaintConfig,
  PlayerState,
  RarityTier,
  ResolvedWeaponRuntime,
  TrickCategory,
  Vec3,
  WeaponAppearance,
  WeaponCustomization,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponFireMode,
  WeaponModelSpec,
  WeaponStats,
} from '../src/contracts';
import {
  ABILITY_DEFINITIONS,
  ABILITY_EFFECTS,
  ABILITY_IDS,
  COMBO_CALLOUTS,
  SLOW_MO_PULSE_DURATION,
  StyleEnergySystem,
  TRICK_CATEGORY_ENERGY,
  calculateTrickStyle,
  comboAnnouncement,
  getAbilityDefinition,
  isKickflipTrick,
  resolveStyleEffects,
  type StyleSystemEvent,
} from '../src/operation/style';
import {
  COMBAT_LIMITS,
  CombatSystem,
  SPECIAL_RULES,
  canonicalSpecialId,
  normalizeSpecialId,
  resolveSpecialRule,
  type CombatStepResult,
  type CombatStatusHook,
  type CombatVfxEvent,
  type EnemyDamageOptions,
  type EnemyDamageResult,
  type EnemyPort,
  type EnemyTarget,
} from '../src/operation/combat';
import { firstZoneHit, type HitZoneSphere } from '../src/operation/HitZones';
import {
  DEFAULT_SANDBOX_SETTINGS,
  DEFAULT_WAVE_UPGRADE_STATS,
  FREEDOM_MAX_GAP_LENGTH,
  FREEDOM_MIN_TRACK_WIDTH,
  FREEDOM_SEGMENT_COUNT,
  LBS_ARCHETYPES,
  OPERATION_MODES,
  SANDBOX_DIFFICULTIES,
  SANDBOX_MODIFIERS,
  TRICK_OR_DIE,
  WAVE_UPGRADE_DEFINITIONS,
  WAVE_UPGRADE_STAT_KEYS,
  applySandboxDifficulty,
  applyWaveUpgrade,
  clampSandboxSettings,
  difficultyForDistance,
  freedomCourseSpans,
  freedomCourseToPlatforms,
  generateFreedomCourse,
  generateLbsWaves,
  getModeDefinition,
  getWaveUpgradeChoices,
  getWaveUpgradeDefinition,
  validateFreedomCourse,
  type FreedomCourse,
  type WaveUpgradeStats,
} from '../src/operation/modes';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
const AIM_NEG_Z: Vec3 = { x: 0, y: 0, z: -1 };
const NO_INPUT: OperationFrameInput = {
  fireHeld: false,
  firePressed: false,
  aimHeld: false,
  reloadPressed: false,
  abilityPressed: null,
  cycleWeapon: 0,
  interactPressed: false,
};

function input(partial: Partial<OperationFrameInput> = {}): OperationFrameInput {
  return { ...NO_INPUT, ...partial };
}

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    forwardSpeed: 5,
    speed: 6,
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

type TrickEvent = Extract<GameEvent, { type: 'trick:completed' }>;

function trickEvent(overrides: Partial<TrickEvent> = {}): TrickEvent {
  return {
    type: 'trick:completed',
    trickId: 'kickflip',
    name: 'Kickflip',
    definitionId: 'kickflip',
    category: 'flip',
    points: 100,
    quality: 1,
    ...overrides,
  };
}

function landEvent(overrides: Partial<Extract<GameEvent, { type: 'player:land' }>> = {}): Extract<GameEvent, { type: 'player:land' }> {
  return {
    type: 'player:land',
    impact: 5,
    clean: true,
    surface: 'concrete',
    position: ORIGIN,
    airTime: 1,
    rotationResidual: 0.4,
    ...overrides,
  };
}

function comboBanked(overrides: Partial<Extract<GameEvent, { type: 'combo:banked' }>> = {}): Extract<GameEvent, { type: 'combo:banked' }> {
  return {
    type: 'combo:banked',
    points: 200,
    multiplier: 3,
    total: 600,
    comboScore: 600,
    trickCount: 3,
    ...overrides,
  };
}

const round = (value: number, digits = 3): number => {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
};

// ---------------------------------------------------------------------------
// STYLE ENERGY
// ---------------------------------------------------------------------------

describe('StyleEnergySystem — definitions and starting state', () => {
  it('exports five ability definitions matching the contracts with keys 1-5', () => {
    expect(ABILITY_DEFINITIONS).toHaveLength(5);
    expect(ABILITY_DEFINITIONS.map((d) => d.id)).toEqual([
      'bullet-time',
      'freedom-overdrive',
      'eagle-vision',
      'gravity-vacation',
      'american-dream',
    ]);
    expect(ABILITY_DEFINITIONS.map((d) => d.keyHint)).toEqual(['1', '2', '3', '4', '5']);
    expect(new Set(ABILITY_DEFINITIONS.map((d) => d.color)).size).toBe(5);
    for (const def of ABILITY_DEFINITIONS) {
      expect(def.name.length).toBeGreaterThan(2);
      expect(def.tagline.length).toBeGreaterThan(3);
      expect(def.description.length).toBeGreaterThan(10);
      expect(def.energyCost).toBeGreaterThan(0);
      expect(def.duration).toBeGreaterThan(0);
      expect(def.cooldown).toBeGreaterThanOrEqual(def.duration);
      expect(ABILITY_IDS).toContain(def.id);
      expect(getAbilityDefinition(def.id)).toEqual(def);
      expect(ABILITY_EFFECTS[def.id]).toBeDefined();
    }
    expect(getAbilityDefinition('bogus' as AbilityId)).toBeUndefined();
  });

  it('starts at 60% energy with clean state', () => {
    const style = new StyleEnergySystem();
    const state = style.getState();
    expect(state.energy).toBe(60);
    expect(state.maxEnergy).toBe(100);
    expect(state.heat).toBe(0);
    expect(state.totalEarned).toBe(0);
    expect(state.multiplier).toBe(1);
    expect(state.moving).toBe(false);
    expect(state.active).toEqual({});
    expect(state.cooldowns).toEqual({});
    expect(style.isDraining).toBe(false);
  });

  it('supports custom max energy and start fraction', () => {
    const style = new StyleEnergySystem({ maxEnergy: 200, startEnergyFraction: 0.5 });
    expect(style.getState().energy).toBe(100);
    expect(style.getState().maxEnergy).toBe(200);
  });

  it('reset restores energy, clears timers and restores guard charges', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ comboGuard: 1 });
    expect(style.getComboGuard().charges).toBe(1);
    style.handleGameEvent(trickEvent()); // 60 + 8 = 68
    expect(style.activate('bullet-time').ok).toBe(true); // 68 - 30 = 38
    expect(style.getState().energy).toBe(38);
    style.tick(1, { moving: true, speed: 5 });
    style.reset();
    const s = style.getState();
    expect(s.energy).toBe(60);
    expect(s.heat).toBe(0);
    expect(s.totalEarned).toBe(0);
    expect(s.active).toEqual({});
    expect(s.cooldowns).toEqual({});
    expect(style.getComboGuard().charges).toBe(1);
    expect(style.drainEvents()).toEqual([]);
  });
});

describe('StyleEnergySystem — energy gains from events', () => {
  it('calculateTrickStyle rewards categories, points and quality', () => {
    expect(TRICK_CATEGORY_ENERGY.gap).toBeGreaterThan(TRICK_CATEGORY_ENERGY.flip);
    expect(TRICK_CATEGORY_ENERGY.flip).toBeGreaterThan(TRICK_CATEGORY_ENERGY.ollie);
    expect(calculateTrickStyle('flip', 100, 1)).toBe(8);
    expect(calculateTrickStyle('flip', 400, 1)).toBe(14);
    expect(calculateTrickStyle('gap', 150, 1)).toBe(13);
    expect(calculateTrickStyle('ollie', 20, 1)).toBeCloseTo(2.4, 5);
    expect(calculateTrickStyle('flip', 100, 2)).toBe(16);
    expect(calculateTrickStyle('flip', 100, 0.1)).toBe(4); // quality clamped to 0.5
    expect(calculateTrickStyle('flip', 100000, 1)).toBe(40); // capped
    // name-based inference
    expect(calculateTrickStyle('Kickflip', 100, 1)).toBe(8);
    expect(calculateTrickStyle('360 Flip', 400, 1)).toBe(14);
    expect(calculateTrickStyle('Nose Manual', 100, 1)).toBe(7);
    expect(calculateTrickStyle('50-50', 100, 1)).toBe(7);
    expect(calculateTrickStyle('Indy Grab', 100, 1)).toBe(8);
    expect(calculateTrickStyle('Method Gap', 150, 1)).toBe(13);
    expect(calculateTrickStyle('Ollie', 20, 1)).toBeCloseTo(2.4, 5);
    expect(calculateTrickStyle('Frontside 360', 100, 1)).toBe(7);
    expect(calculateTrickStyle('Pop Shove-it', 100, 1)).toBe(7);
    // non-finite inputs stay finite
    expect(Number.isFinite(calculateTrickStyle('flip', NaN, NaN))).toBe(true);
  });

  it('isKickflipTrick identifies kickflip variants only', () => {
    expect(isKickflipTrick('kickflip')).toBe(true);
    expect(isKickflipTrick('varial-kickflip')).toBe(true);
    expect(isKickflipTrick('tre-flip', '360-flip', '360 Flip')).toBe(true);
    expect(isKickflipTrick('heelflip', 'heelflip', 'Heelflip')).toBe(false);
    expect(isKickflipTrick('manual')).toBe(false);
  });

  it('trick:completed grants energy, heat, multiplier and totalEarned', () => {
    const style = new StyleEnergySystem();
    const gained = style.handleGameEvent(trickEvent());
    expect(gained).toBe(8);
    const s = style.getState();
    expect(s.energy).toBe(68);
    expect(s.totalEarned).toBe(8);
    expect(s.heat).toBe(0.1);
    expect(s.multiplier).toBe(1.4);
    expect(style.lastGainReason).toBe('trick');
  });

  it('landing grants clean landing + airtime energy, perfect landing adds bonus', () => {
    const clean = new StyleEnergySystem();
    expect(clean.handleGameEvent(landEvent())).toBeCloseTo(4.5, 6);
    expect(clean.getState().energy).toBeCloseTo(64.5, 6);

    const perfect = new StyleEnergySystem();
    const gained = perfect.handleGameEvent(landEvent({ airTime: 1.5, impact: 1.2, rotationResidual: 0.02 }));
    expect(gained).toBeCloseTo(2 + 1.5 * 2.5 + 4, 6); // 9.75
    expect(perfect.lastGainReason).toBe('perfect-landing');

    const sketchy = new StyleEnergySystem();
    expect(sketchy.handleGameEvent(landEvent({ clean: false }))).toBe(0);
    expect(sketchy.getState().energy).toBe(60);
  });

  it('grind and manual events grant energy and the active ticks add continuous energy', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ grindEnergyPerSec: 3, manualPowerupExtend: 0 });

    expect(style.handleGameEvent({ type: 'grind:start', targetId: 'r', speed: 8, surface: 'metal', position: ORIGIN, trick: '50-50' })).toBe(1.5);
    const grindEnd = style.handleGameEvent({
      type: 'grind:end',
      targetId: 'r',
      duration: 4,
      distance: 20,
      success: true,
      position: ORIGIN,
      speed: 8,
      reason: 'popped',
    });
    expect(grindEnd).toBeCloseTo(9.6, 6);
    expect(style.onGrindTick(2, true)).toBeCloseTo((TRICK_OR_DIE.grindEnergyPerSec + 3) * 2, 6);
    expect(style.onGrindTick(2, false)).toBe(0);

    const before = style.getState().energy;
    const failedGrind = style.handleGameEvent({
      type: 'grind:end',
      targetId: 'r',
      duration: 1,
      distance: 2,
      success: false,
      position: ORIGIN,
      speed: 3,
      reason: 'bail',
    });
    expect(failedGrind).toBe(0);
    expect(style.getState().energy).toBe(before);

    expect(style.handleGameEvent({ type: 'manual:start', kind: 'manual' })).toBe(1);
    const manualEnd = style.handleGameEvent({ type: 'manual:end', kind: 'manual', duration: 3, success: true });
    expect(manualEnd).toBeCloseTo(4.2, 6);
    const manualTick = style.onManualActive(2, true);
    expect(manualTick).toBeCloseTo(TRICK_OR_DIE.manualEnergyPerSec * 2, 6);
    expect(style.onManualActive(2, false)).toBe(0);
  });

  it('combo bank adds energy proportional to score and trick count', () => {
    const style = new StyleEnergySystem();
    const gained = style.handleGameEvent(comboBanked());
    expect(gained).toBeCloseTo(2 + 600 * 0.006 + 3 * 0.8, 6); // 8.0
    expect(style.getState().heat).toBeCloseTo(0.18, 6);
  });

  it('combo lost and bail cool heat, combat hits and eliminations add energy', () => {
    const style = new StyleEnergySystem();
    style.handleGameEvent(trickEvent());
    const heatBefore = style.getState().heat;
    style.handleGameEvent({ type: 'combo:lost', points: 500, reason: 'bail' });
    expect(style.getState().heat).toBeCloseTo(heatBefore * 0.4, 6);
    style.handleGameEvent(trickEvent());
    const h2 = style.getState().heat;
    style.handleGameEvent({ type: 'player:bail', reason: 'impact', impact: 9, position: ORIGIN });
    expect(style.getState().heat).toBeCloseTo(h2 * 0.25, 6);

    const before = style.getState().energy;
    expect(style.onCombatHit()).toBeCloseTo(1, 6);
    expect(style.getState().energy).toBeCloseTo(before + 1, 6);
    expect(style.onCombatHit(4)).toBeCloseTo(4, 6);
    expect(style.onCombatHit(-3)).toBe(0);

    const e0 = style.getState().energy;
    expect(style.registerElimination(40)).toBeCloseTo(10, 6);
    expect(style.getState().energy).toBeCloseTo(e0 + 10, 6);
    expect(style.registerElimination(10000)).toBeLessThanOrEqual(25);
    expect(style.registerElimination(0)).toBe(0);
    expect(style.registerElimination(-5)).toBe(0);
  });

  it('addEnergy applies multipliers, clamps to the tank and ignores invalid amounts', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ styleGainMul: 1.5, patrioticTier: 2 });
    // 1.5 * 1.2 = 1.8x
    expect(style.addEnergy(10)).toBeCloseTo(18, 6);
    expect(style.addEnergy(NaN)).toBe(0);
    expect(style.addEnergy(-5)).toBe(0);
    expect(style.addEnergy(1000)).toBeCloseTo(100 - 78, 6);
    expect(style.getState().energy).toBe(100);
    expect(style.addEnergy(50)).toBe(0);
    expect(style.getState().totalEarned).toBeCloseTo(100 - 60, 6);
    // preview uses the same multipliers
    expect(style.getTrickEnergyPreview('flip', 100, 1)).toBeCloseTo(8 * 1.8, 6);
    expect(style.handleGameEvent(trickEvent())).toBe(0); // tank full
  });

  it('trick:completed kickflip triggers weapon charge, other tricks do not', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ kickflipCharge: 0.18 });
    style.handleGameEvent(trickEvent({ trickId: 'heelflip', name: 'Heelflip', definitionId: 'heelflip' }));
    expect(style.drainEvents()).toEqual([]);
    style.handleGameEvent(trickEvent({ trickId: 'varial-kickflip', name: 'Varial Kickflip', definitionId: 'varial-kickflip' }));
    const events = style.drainEvents();
    expect(events).toEqual([{ type: 'weapon-charge', amount: 0.18, source: 'kickflip' }]);
    expect(style.drainEvents()).toEqual([]);
    expect(style.onKickflipLanded()).toBe(0.18);
    expect(style.drainEvents()).toHaveLength(1);
  });

  it('heat decays over time and the multiplier falls back toward 1', () => {
    const style = new StyleEnergySystem();
    style.handleGameEvent(trickEvent());
    style.handleGameEvent(trickEvent({ trickId: 'tre', name: '360 Flip', definitionId: '360-flip', points: 400 }));
    const hot = style.getState();
    expect(hot.heat).toBeCloseTo(0.2, 6);
    expect(hot.multiplier).toBeCloseTo(1.8, 6);
    style.tick(8, { moving: true, speed: 5 });
    const cooler = style.getState();
    expect(cooler.heat).toBeLessThan(hot.heat);
    expect(cooler.heat).toBeCloseTo(0.2 * Math.exp(-1), 5);
    expect(cooler.multiplier).toBeGreaterThan(1);
    expect(cooler.multiplier).toBeLessThan(hot.multiplier);
    style.tick(600, { moving: true, speed: 5 });
    expect(style.getState().heat).toBe(0);
    expect(style.getState().multiplier).toBe(1);
  });
});

describe('StyleEnergySystem — component / loadout effects', () => {
  it('resolveStyleEffects sanitizes all supported component effects', () => {
    const resolved = resolveStyleEffects({
      styleGainMul: 1.5,
      kickflipCharge: 0.18,
      grindEnergyPerSec: 6,
      manualPowerupExtend: 0.25,
      airtimeEnergyBonus: 0.2,
      perfectLandingShield: 0.3,
      comboGuard: 0.5,
      slowMoOnChain: 0.35,
      slowMoPower: 0.2,
      patrioticTier: 1,
    });
    expect(resolved).toEqual({
      styleGainMul: 1.5,
      kickflipCharge: 0.18,
      grindEnergyPerSec: 6,
      manualPowerupExtend: 0.25,
      airtimeEnergyBonus: 0.2,
      perfectLandingShield: 0.3,
      comboGuard: 0.5,
      slowMoOnChain: 0.35,
      slowMoPower: 0.2,
      patrioticTier: 1,
    });
    expect(resolveStyleEffects(undefined).styleGainMul).toBe(1);
    expect(resolveStyleEffects({ styleGainMul: -5 }).styleGainMul).toBe(0.1);
    expect(resolveStyleEffects({ comboGuard: -1 }).comboGuard).toBe(0);
  });

  it('airtimeEnergyBonus boosts airtime landing energy and flip tricks', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ airtimeEnergyBonus: 0.2 });
    // landing: 2 + 1.0*2.5*1.2 = 5.0 (impact 5 -> not perfect)
    expect(style.handleGameEvent(landEvent({ airTime: 1 }))).toBeCloseTo(5.0, 6);
    // flip trick: 8 * 1.2 = 9.6; shove trick unaffected
    expect(style.handleGameEvent(trickEvent())).toBeCloseTo(9.6, 6);
    const shake = new StyleEnergySystem();
    shake.setLoadoutEffects({ airtimeEnergyBonus: 0.2 });
    expect(shake.handleGameEvent(trickEvent({ category: 'shove', trickId: 'shove', name: 'Pop Shove-it', points: 100 }))).toBeCloseTo(7, 6);
  });

  it('perfect landings emit a shield scaled by maxHealth', () => {
    const bus = new EventBus();
    const toasts: string[] = [];
    bus.on('ui:toast', (e) => toasts.push(e.text));
    const style = new StyleEnergySystem({ events: bus, maxHealth: 200 });
    style.setLoadoutEffects({ perfectLandingShield: 0.3 });
    style.handleGameEvent(landEvent({ impact: 1.0, rotationResidual: 0.01 }));
    const events = style.drainEvents();
    expect(events).toContainEqual({ type: 'shield', amount: 60, source: 'perfect-landing' });
    expect(toasts).toEqual([]);

    const normal = new StyleEnergySystem();
    normal.setLoadoutEffects({ perfectLandingShield: 0.3 });
    normal.handleGameEvent(landEvent({ impact: 1.0, rotationResidual: 0.01 }));
    expect(normal.drainEvents()).toContainEqual({ type: 'shield', amount: 30, source: 'perfect-landing' });
    // non-perfect landing emits no shield
    normal.handleGameEvent(landEvent({ impact: 6, rotationResidual: 0.4 }));
    expect(normal.drainEvents().some((e) => e.type === 'shield')).toBe(false);
  });

  it('comboGuard grants banked charges; fractional comboGuard accumulates per chain activity', () => {
    const bus = new EventBus();
    const toasts: string[] = [];
    bus.on('ui:toast', (e) => toasts.push(e.text));
    const style = new StyleEnergySystem({ events: bus });
    style.setLoadoutEffects({ comboGuard: 1 });
    expect(style.getComboGuard()).toMatchObject({ charges: 1, active: true, max: 3 });
    expect(style.tryProtectCombo({ type: 'combo:lost', points: 0 })).toBe(false);
    expect(style.tryProtectCombo({ type: 'combo:lost', points: 640 })).toBe(true);
    expect(style.getComboGuard().charges).toBe(0);
    expect(style.drainEvents()).toContainEqual({ type: 'combo-guard', chargesLeft: 0, protectedPoints: 640 });
    expect(toasts.some((t) => t.includes('COMBO SAVED'))).toBe(true);
    expect(style.tryProtectCombo({ type: 'combo:lost', points: 640 })).toBe(false);

    // Fractional: 0.5 per chain activity -> guard after two activities
    const frac = new StyleEnergySystem();
    frac.setLoadoutEffects({ comboGuard: 0.5 });
    expect(frac.getComboGuard().charges).toBe(0);
    frac.handleGameEvent(trickEvent());
    expect(frac.getComboGuard().meter).toBeCloseTo(0.5, 6);
    expect(frac.getComboGuard().charges).toBe(0);
    frac.handleGameEvent(comboBanked());
    expect(frac.getComboGuard().charges).toBe(1);
    expect(frac.getComboGuard().meter).toBeCloseTo(0, 6);

    const none = new StyleEnergySystem();
    none.handleGameEvent(trickEvent());
    expect(none.tryProtectCombo({ type: 'combo:lost', points: 100 })).toBe(false);
  });

  it('slowMoOnChain accumulates into a timeline-distorter pulse that scales timeScale', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ slowMoOnChain: 0.35, slowMoPower: 0.2 });
    style.handleGameEvent(trickEvent());
    style.handleGameEvent(trickEvent());
    expect(style.getModifiers().slowMoPulse).toBe(0);
    expect(style.getModifiers().timeScale).toBe(1);
    style.handleGameEvent(trickEvent());
    const mods = style.getModifiers();
    expect(mods.slowMoPulse).toBeCloseTo(SLOW_MO_PULSE_DURATION, 6);
    expect(mods.slowMoPower).toBeCloseTo(0.2, 6);
    expect(mods.timeScale).toBeCloseTo(0.8, 6);
    expect(style.drainEvents().some((e) => e.type === 'slow-mo-pulse')).toBe(true);
    style.tick(SLOW_MO_PULSE_DURATION / 2, { moving: true, speed: 5 });
    expect(style.getModifiers().timeScale).toBeCloseTo(0.8, 6);
    style.tick(SLOW_MO_PULSE_DURATION, { moving: true, speed: 5 });
    expect(style.getModifiers().slowMoPulse).toBe(0);
    expect(style.getModifiers().timeScale).toBe(1);
  });

  it('manualPowerupExtend stretches active abilities by the given fraction on manual:end', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ manualPowerupExtend: 0.25 });
    style.activate('bullet-time');
    style.handleGameEvent({ type: 'manual:end', kind: 'manual', duration: 2, success: true });
    const remaining = style.getActiveRemaining('bullet-time');
    expect(remaining).toBeCloseTo(5 * 1.25, 6);
    const events = style.drainEvents();
    expect(events).toContainEqual({ type: 'ability-extended', id: 'bullet-time', added: 1.25 });
    // failed manual does not extend
    const before = style.getActiveRemaining('bullet-time');
    style.handleGameEvent({ type: 'manual:end', kind: 'manual', duration: 2, success: false });
    expect(style.getActiveRemaining('bullet-time')).toBeCloseTo(before, 6);
  });

  it('slowMoPower falls back to a default when only slowMoOnChain is set', () => {
    const style = new StyleEnergySystem();
    style.setLoadoutEffects({ slowMoOnChain: 1 });
    style.handleGameEvent(trickEvent());
    const mods = style.getModifiers();
    expect(mods.slowMoPulse).toBeGreaterThan(0);
    expect(mods.slowMoPower).toBeGreaterThan(0.1);
    expect(mods.timeScale).toBeLessThan(1);
  });
});

describe('StyleEnergySystem — abilities, modifiers and cooldowns', () => {
  it('getAbilityState exposes key 1-5 runtime state and ready/blocked reasons', () => {
    const style = new StyleEnergySystem();
    const list = style.getAbilityState();
    expect(list).toHaveLength(5);
    expect(list.map((a) => a.keyHint)).toEqual(['1', '2', '3', '4', '5']);
    expect(list[0]).toMatchObject({ id: 'bullet-time', ready: true, blockedReason: null, affordable: true });
    expect(list[4]).toMatchObject({ id: 'american-dream', ready: false, blockedReason: 'insufficient-energy', affordable: false });
    expect(list[0].energyFraction).toBeCloseTo(0.6, 6);
  });

  it('activates bullet time: cost, duration, cooldown, modifiers, grants and toast', () => {
    const bus = new EventBus();
    const toasts: { text: string; tone?: string }[] = [];
    const seen: StyleSystemEvent[] = [];
    bus.on('ui:toast', (e) => toasts.push({ text: e.text, tone: e.tone }));
    const style = new StyleEnergySystem({ events: bus, onEvent: (e) => seen.push(e) });
    const res = style.activate('bullet-time');
    expect(res).toEqual({ ok: true });
    expect(style.getState().energy).toBe(30);
    expect(style.isActive('bullet-time')).toBe(true);
    expect(style.getActiveRemaining('bullet-time')).toBe(5);
    expect(style.getCooldownRemaining('bullet-time')).toBe(14);
    let mods = style.getModifiers();
    expect(mods.bulletTime).toBe(true);
    expect(mods.timeScale).toBeCloseTo(0.35, 6);
    expect(mods.screenTint).toBe('#45d6ff');
    expect(mods.active).toEqual({ 'bullet-time': 5 });
    expect(toasts).toHaveLength(1);
    expect(toasts[0].text).toContain('BULLET TIME');
    expect(toasts[0].tone).toBe('success');
    expect(seen).toContainEqual({ type: 'ability', id: 'bullet-time', active: true, remaining: 5 });
    expect(style.drainEvents()).toEqual([{ type: 'ability', id: 'bullet-time', active: true, remaining: 5 }]);

    // cannot double-activate
    expect(style.activate('bullet-time')).toEqual({ ok: false, reason: 'already-active' });
    // timers tick down
    style.tick(4, { moving: true, speed: 5 });
    expect(style.getActiveRemaining('bullet-time')).toBeCloseTo(1, 6);
    expect(style.getCooldownRemaining('bullet-time')).toBeCloseTo(10, 6);
    expect(style.getModifiers().bulletTime).toBe(true);
    style.tick(1, { moving: true, speed: 5 });
    expect(style.isActive('bullet-time')).toBe(false);
    expect(style.getCooldownRemaining('bullet-time')).toBeCloseTo(9, 6);
    expect(style.getModifiers().timeScale).toBe(1);
    expect(style.drainEvents()).toContainEqual({ type: 'ability', id: 'bullet-time', active: false, remaining: 0 });
    // still cooling down
    expect(style.activate('bullet-time')).toEqual({ ok: false, reason: 'cooldown' });
    expect(style.getAbilityState()[0].blockedReason).toBe('cooldown');
    style.tick(9, { moving: true, speed: 5 });
    expect(style.getCooldownRemaining('bullet-time')).toBe(0);
    expect(style.getAbilityState()[0].ready).toBe(true);
    expect(style.activate('bullet-time')).toEqual({ ok: true });
    expect(style.getState().energy).toBe(0);
    style.tick(5, { moving: true, speed: 5 });
    style.tick(9, { moving: true, speed: 5 });
    expect(style.activate('bullet-time')).toEqual({ ok: false, reason: 'insufficient-energy' });
    expect(style.activate('unknown' as AbilityId)).toEqual({ ok: false, reason: 'unknown-ability' });
  });

  it('each ability contributes its documented modifiers and they stack', () => {
    const style = new StyleEnergySystem({ maxEnergy: 300 });
    style.reset();
    expect(style.getState().energy).toBe(180);

    expect(style.activate('freedom-overdrive').ok).toBe(true);
    let mods = style.getModifiers();
    expect(mods.overdrive).toBe(8);
    expect(mods.scoreMul).toBe(2);
    expect(mods.speedMul).toBeCloseTo(1.18, 6);
    expect(mods.screenTint).toBe('#ffd447');

    expect(style.activate('eagle-vision').ok).toBe(true);
    mods = style.getModifiers();
    expect(mods.eagleVision).toBe(true);
    expect(mods.scoreMul).toBeCloseTo(2.2, 6);
    expect(mods.overdrive).toBe(8);

    expect(style.activate('gravity-vacation').ok).toBe(true);
    mods = style.getModifiers();
    expect(mods.gravityMul).toBeCloseTo(0.35, 6);
    expect(mods.airtimeEnergyMul).toBe(2);
    expect(mods.speedMul).toBeCloseTo(1.18 * 1.03, 6);
    // landing airtime energy doubles during Gravity Vacation
    const before = style.getState().energy;
    const landGain = style.handleGameEvent(landEvent({ airTime: 1 }));
    expect(landGain).toBeCloseTo(2 + 2.5 * 2, 6);
    expect(style.getState().energy).toBeCloseTo(before + landGain, 6);

    expect(style.isActive('gravity-vacation')).toBe(true);
    style.consume('gravity-vacation');
    expect(style.isActive('gravity-vacation')).toBe(false);
    expect(style.getCooldownRemaining('gravity-vacation')).toBeGreaterThan(0);
    expect(style.consume('gravity-vacation')).toBe(false);

    expect(style.activate('american-dream').ok).toBe(true);
    mods = style.getModifiers();
    expect(mods.americanDream).toBe(true);
    expect(mods.scoreMul).toBeCloseTo(2.2 * 1.5, 6);
    expect(mods.gravityMul).toBeCloseTo(0.7, 6);
    expect(mods.speedMul).toBeCloseTo(1.18 * 1.1, 6);
    expect(mods.immuneToTrickOrDie).toBe(true);
    expect(mods.screenTint).toBe('#ff3b4f');
    // eagle + overdrive + american dream tint priority: american-dream
    expect(mods.eagleVision).toBe(true);
  });

  it('getAbilityState reflects active and cooldown transitions', () => {
    const style = new StyleEnergySystem();
    style.activate('eagle-vision');
    const active = style.getAbilityState().find((a) => a.id === 'eagle-vision')!;
    expect(active.active).toBe(true);
    expect(active.activeRemaining).toBe(10);
    expect(active.blockedReason).toBe('already-active');
    style.tick(10, { moving: true, speed: 5 });
    const cooling = style.getAbilityState().find((a) => a.id === 'eagle-vision')!;
    expect(cooling.active).toBe(false);
    expect(cooling.cooldownRemaining).toBeCloseTo(5, 6);
    expect(cooling.blockedReason).toBe('cooldown');
  });
});

describe('StyleEnergySystem — Trick or Die rules', () => {
  it('drains energy when stationary or slower than 1.2 m/s and reports via onDrain', () => {
    const calls: { drained: number; dt: number; empty: boolean }[] = [];
    const style = new StyleEnergySystem({
      trickOrDie: true,
      onDrain: (drained, dt, empty) => calls.push({ drained, dt, empty }),
    });
    style.tick(1, { moving: false, speed: 0 });
    expect(style.isDraining).toBe(true);
    expect(style.getState().energy).toBeCloseTo(60 - TRICK_OR_DIE.drainPerSec, 6);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ drained: TRICK_OR_DIE.drainPerSec, dt: 1, empty: false });

    style.tick(1, { moving: true, speed: 0.8 });
    expect(style.isDraining).toBe(true);
    expect(style.getState().energy).toBeCloseTo(60 - TRICK_OR_DIE.drainPerSec * 2, 6);
    expect(style.getState().moving).toBe(true);
  });

  it('flowing above minSpeed gives only a tiny trickle (modified by styleGainMul)', () => {
    const style = new StyleEnergySystem({ trickOrDie: true });
    const drained = style.getState().energy;
    style.tick(1, { moving: true, speed: TRICK_OR_DIE.minSpeed });
    const gained = style.getState().energy - drained;
    expect(style.isDraining).toBe(false);
    expect(gained).toBeCloseTo(TRICK_OR_DIE.flowEnergyPerSec * TRICK_OR_DIE.styleGainMul, 6);
    expect(gained).toBeLessThan(1);
    // tricks remain the primary source; trick-or-die boosts style gains by its multiplier
    expect(style.handleGameEvent(trickEvent())).toBeCloseTo(8 * TRICK_OR_DIE.styleGainMul, 6);
  });

  it('keeps draining to empty and flags energyEmpty; American Dream blocks drain', () => {
    const calls: boolean[] = [];
    const style = new StyleEnergySystem({ trickOrDie: true, onDrain: (_d, _dt, empty) => calls.push(empty) });
    for (let i = 0; i < 12; i++) style.tick(1, { moving: false, speed: 0 });
    expect(style.getState().energy).toBe(0);
    expect(style.energyEmpty).toBe(true);
    expect(style.isDraining).toBe(true);
    expect(calls[calls.length - 1]).toBe(true);

    const dream = new StyleEnergySystem({ trickOrDie: true });
    dream.addEnergy(40); // 100
    expect(dream.activate('american-dream').ok).toBe(true); // costs 70 -> 30
    dream.tick(2, { moving: false, speed: 0 });
    expect(dream.isDraining).toBe(false);
    expect(dream.getState().energy).toBeCloseTo(30, 6);
  });

  it('non trick-or-die systems never drain and gain no flow energy', () => {
    const style = new StyleEnergySystem({ trickOrDie: false });
    style.tick(5, { moving: false, speed: 0 });
    expect(style.isDraining).toBe(false);
    expect(style.getState().energy).toBe(60);
    style.tick(5, { moving: true, speed: 8 });
    expect(style.getState().energy).toBe(60);
  });
});

describe('combo announcements', () => {
  it('tiers rise with score, combo count and variety, and texts cycle deterministically', () => {
    const low = comboAnnouncement(1, 50);
    expect(low.tier).toBe(1);
    expect(COMBO_CALLOUTS[0]).toContain(low.text);
    expect(comboAnnouncement(1, 50)).toEqual(low);
    expect(comboAnnouncement(3, 300).tier).toBe(2);
    expect(comboAnnouncement(5, 700).tier).toBe(3);
    expect(comboAnnouncement(8, 1500).tier).toBe(4);
    expect(comboAnnouncement(12, 5000).tier).toBe(5);
    // variety pushes the tier up
    expect(comboAnnouncement(3, 300, ['flip', 'grind', 'manual']).tier).toBeGreaterThanOrEqual(3);
    // deterministic cycling yields multiple callouts
    const texts = new Set<string>();
    for (let i = 1; i <= 10; i++) texts.add(comboAnnouncement(i, 1500).text);
    expect(texts.size).toBeGreaterThan(1);
    // non-finite inputs stay safe
    const weird = comboAnnouncement(NaN, Infinity, ['flip']);
    expect(weird.tier).toBe(1);
    expect(typeof weird.text).toBe('string');
  });

  it('contains the required humorous patriotic callouts', () => {
    const all = COMBO_CALLOUTS.flat();
    expect(all).toContain("UNCLE SAM'S PAPERBOY");
    expect(all).toContain('BALD EAGLE COMBO');
    expect(all).toContain('FREEDOM OVERLOAD');
    expect(COMBO_CALLOUTS).toHaveLength(5);
    for (const tier of COMBO_CALLOUTS) expect(tier.length).toBeGreaterThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------
// COMBAT
// ---------------------------------------------------------------------------

const BASE_WEAPON_STATS: WeaponStats = {
  damage: 20,
  fireInterval: 0.2,
  pelletCount: 1,
  spreadRad: 0,
  range: 50,
  magazineSize: 10,
  reloadTime: 1,
  projectileSpeed: 0,
  splashRadius: 0,
  splashDamage: 0,
  element: 'none',
  chargeTime: 0.5,
  styleCost: 0,
  stylePerHit: 2,
  knockback: 1,
  pierce: 0,
  critMultiplier: 2,
  moveSpeedMul: 1,
  trickPowerMul: 1,
  fireMode: 'semi',
};

function makeRuntime(
  weaponId: string,
  statOverrides: Partial<WeaponStats> = {},
  opts: {
    name?: string;
    special?: string;
    effects?: ComponentEffects;
    family?: WeaponFamilyId;
    rarity?: RarityTier;
  } = {},
): ResolvedWeaponRuntime {
  const baseStats: WeaponStats = { ...BASE_WEAPON_STATS, ...statOverrides };
  const model: WeaponModelSpec = {
    silhouette: 'pistol',
    primary: '#b22234',
    secondary: '#f4ebd0',
    accent: '#1f3a93',
    emissive: '#ffd166',
    length: 0.3,
    width: 0.05,
    height: 0.15,
    flags: [],
  };
  const weapon: WeaponDefinition = {
    id: weaponId,
    name: opts.name ?? weaponId,
    family: opts.family ?? 'sidearms',
    rarity: opts.rarity ?? 'common',
    description: 'test weapon',
    tagline: 'test tagline',
    baseStats,
    special: opts.special ?? 'none',
    specialDescription: 'test special',
    unlock: { type: 'default', description: 'test unlock' },
    model,
    audioProfile: `audio-${weaponId}`,
    vfxProfile: `vfx-${weaponId}`,
    compatibleCategories: [],
    upgradeTiers: [],
  };
  const paint: PaintConfig = {
    primary: '#111111',
    secondary: '#222222',
    accent: '#333333',
    emissive: '#444444',
    finish: 'matte',
    pattern: 'none',
    wear: 0,
    reactive: false,
  };
  const customization: WeaponCustomization = {
    paint,
    modules: {},
    stickers: [],
    charmId: null,
    decalId: null,
    upgradeTier: 0,
    name: weaponId,
  };
  const appearance: WeaponAppearance = {
    primary: '#111111',
    secondary: '#222222',
    accent: '#333333',
    emissive: '#444444',
    finish: 'matte',
    pattern: 'none',
    wear: 0,
    reactive: false,
    charmId: null,
    decalId: null,
    holoId: null,
    lightingId: null,
    housingId: null,
  };
  return {
    weaponId,
    name: weapon.name,
    weapon,
    customization,
    stats: { ...baseStats },
    effects: opts.effects ?? {},
    appearance,
    visualModules: {},
    summary: [],
  };
}

interface FakeEnemy extends EnemyTarget {
  health: number;
  maxHealth: number;
}

class FakeEnemies implements EnemyPort {
  readonly list = new Map<string, FakeEnemy>();
  readonly calls: { id: string; amount: number; opts?: EnemyDamageOptions }[] = [];

  add(id: string, position: Vec3, opts: { health?: number; radius?: number } = {}): FakeEnemy {
    const health = opts.health ?? 100;
    const enemy: FakeEnemy = {
      id,
      position: { ...position },
      radius: opts.radius ?? 0.5,
      alive: true,
      health,
      maxHealth: health,
    };
    this.list.set(id, enemy);
    return enemy;
  }

  get(id: string): FakeEnemy {
    const e = this.list.get(id);
    if (!e) throw new Error(`missing enemy ${id}`);
    return e;
  }

  getAliveEnemies(): EnemyTarget[] {
    return [...this.list.values()].filter((e) => e.alive).map((e) => ({ ...e, position: { ...e.position } }));
  }

  damageEnemy(id: string, amount: number, opts?: EnemyDamageOptions): EnemyDamageResult | null {
    const enemy = this.list.get(id);
    if (!enemy || !enemy.alive) return null;
    enemy.health -= amount;
    const killed = enemy.health <= 0;
    if (killed) enemy.alive = false;
    this.calls.push({ id, amount, opts: opts ? { ...opts } : undefined });
    return { damage: amount, killed, position: { ...enemy.position } };
  }
}

interface Harness {
  combat: CombatSystem;
  vfx: CombatVfxEvent[];
  styles: { amount: number; label: string }[];
  audio: { profile: string; intensity?: number }[];
  toasts: string[];
  hitmarkers: { crit: boolean; killed: boolean }[];
}

function makeCombat(runtime: ResolvedWeaponRuntime | ResolvedWeaponRuntime[], extra: { unlockedWeapons?: readonly string[]; getStyleFraction?: () => number } = {}): Harness {
  const vfx: CombatVfxEvent[] = [];
  const styles: { amount: number; label: string }[] = [];
  const audio: { profile: string; intensity?: number }[] = [];
  const toasts: string[] = [];
  const hitmarkers: { crit: boolean; killed: boolean }[] = [];
  const combat = new CombatSystem({
    unlockedWeapons: extra.unlockedWeapons,
    getStyleFraction: extra.getStyleFraction,
    callbacks: {
      onVfx: (e) => vfx.push(e),
      onStyle: (amount, label) => styles.push({ amount, label }),
      onAudio: (profile, intensity) => audio.push({ profile, intensity }),
      onToast: (text) => toasts.push(text),
      onHitmarker: (crit, killed) => hitmarkers.push({ crit, killed }),
    },
  });
  combat.setLoadout(runtime);
  vfx.length = 0;
  audio.length = 0;
  return { combat, vfx, styles, audio, toasts, hitmarkers };
}

function doStep(
  combat: CombatSystem,
  enemies: EnemyPort | null,
  framePartial: Partial<OperationFrameInput> = {},
  dt = 1 / 60,
  extra: {
    player?: PlayerState;
    origin?: Vec3;
    aimDir?: Vec3;
    targetPoint?: Vec3;
    timeScale?: number;
  } = {},
): CombatStepResult {
  return combat.step(dt, input(framePartial), {
    player: extra.player ?? makePlayer(),
    origin: extra.origin ?? ORIGIN,
    aimDir: extra.aimDir ?? AIM_NEG_Z,
    targetPoint: extra.targetPoint,
    timeScale: extra.timeScale,
    enemies,
  });
}

function pressShot(
  combat: CombatSystem,
  enemies: EnemyPort | null,
  dt = 0.1,
  extra: {
    player?: PlayerState;
    origin?: Vec3;
    aimDir?: Vec3;
    targetPoint?: Vec3;
    timeScale?: number;
  } = {},
): CombatStepResult {
  return doStep(combat, enemies, { firePressed: true }, dt, extra);
}

function rest(combat: CombatSystem, enemies: EnemyPort | null, seconds: number, extra: Parameters<typeof doStep>[4] = {}): CombatStepResult {
  return doStep(combat, enemies, {}, seconds, extra);
}

/** Advance time in small steps (step() clamps dt to 0.5 s) for longer waits. */
function advance(
  combat: CombatSystem,
  enemies: EnemyPort | null,
  seconds: number,
  stepDt = 0.1,
  extra: Parameters<typeof doStep>[4] = {},
): void {
  let remaining = seconds;
  let guard = 0;
  while (remaining > 1e-9 && guard++ < 10000) {
    const d = Math.min(stepDt, remaining);
    doStep(combat, enemies, {}, d, extra);
    remaining -= d;
  }
}

describe('Combat — hit zones', () => {
  it('uses the nearest entry in world units, with inclusive distance and stable ties', () => {
    const zones: HitZoneSphere[] = [
      { zone: 'torso', center: { x: 0, y: 0, z: -5 }, radius: 0.5 },
      { zone: 'head', center: { x: 0, y: 0, z: -6 }, radius: 2 },
      { zone: 'rightArm', center: { x: 1, y: 0, z: -4 }, radius: 1 },
    ];
    expect(firstZoneHit(ORIGIN, { x: 0, y: 0, z: -3 }, zones, 4)).toEqual({ zone: 'head', distance: 4 });
    expect(firstZoneHit(ORIGIN, AIM_NEG_Z, zones, 3.99)).toBeNull();
    expect(firstZoneHit(ORIGIN, { x: 0, y: 0, z: 1 }, zones, 10)).toBeNull();
    expect(firstZoneHit(zones[0].center, AIM_NEG_Z, zones, 0)).toEqual({ zone: 'torso', distance: 0 });
  });

  it.each(['semi', 'beam', 'continuous'] as const)('reports the actual contact for %s rays', (fireMode) => {
    const h = makeCombat(makeRuntime('pulse', { fireMode, fireInterval: 0.1 }));
    const enemies = new FakeEnemies();
    enemies.add('gap', { x: 0, y: 0, z: -2 }).hitZones = [
      { zone: 'torso', center: { x: 0, y: 1, z: -2 }, radius: 0.3 },
    ];
    enemies.add('offset', { x: 1, y: 0, z: -5 }).hitZones = [
      { zone: 'leftArm', center: { x: 0, y: 0, z: -5 }, radius: 0.25 },
    ];
    doStep(h.combat, enemies, { firePressed: true, fireHeld: true }, 0.1);
    const point = { x: 0, y: 0, z: -4.75 };
    expect(enemies.calls).toMatchObject([{ id: 'offset', opts: { point, hitZone: 'leftArm' } }]);
    expect(h.vfx.find((v) => v.type === 'impact')).toMatchObject({ position: point });
  });

  it('sweeps projectiles through one zone per target, ignoring later zones of pierced targets', () => {
    const h = makeCombat(makeRuntime('pulse', { projectileSpeed: 60, pierce: 1 }));
    const enemies = new FakeEnemies();
    enemies.add('far', { x: 0, y: 0, z: -10 }).hitZones = [
      { zone: 'rightLeg', center: { x: 0, y: 0, z: -10 }, radius: 0.1 },
    ];
    enemies.add('near', { x: 0, y: 0, z: -5 }).hitZones = [
      { zone: 'torso', center: { x: 0, y: 0, z: -5 }, radius: 0.4 },
      { zone: 'leftLeg', center: { x: 0, y: 0, z: -4.5 }, radius: 0.1 },
    ];
    pressShot(h.combat, enemies, 0.01);
    expect(enemies.calls).toHaveLength(0);
    advance(h.combat, enemies, 0.3);
    expect(enemies.calls.map((c) => c.opts?.hitZone)).toEqual(['leftLeg', 'rightLeg']);
  });

  it('resolves each ricochet contact independently', () => {
    const h = makeCombat(makeRuntime('pulse', {}, { special: 'ricochet' }));
    const enemies = new FakeEnemies();
    enemies.add('primary', { x: 0, y: 0, z: -5 }).hitZones = [
      { zone: 'torso', center: { x: 0, y: 0, z: -5 }, radius: 0.5 },
    ];
    enemies.add('nearby', { x: 2, y: 0, z: -5 }).hitZones = [
      { zone: 'head', center: { x: 2, y: 1, z: -5 }, radius: 0.2 },
      { zone: 'rightArm', center: { x: 1, y: 0, z: -4.5 }, radius: 0.25 },
    ];
    pressShot(h.combat, enemies);
    expect(enemies.calls.map((c) => c.opts?.hitZone)).toEqual(['torso', 'rightArm']);
  });

  it('keeps splash unzoned and retains the legacy sphere for targets without zones', () => {
    const h = makeCombat(makeRuntime('pulse', { splashRadius: 3, splashDamage: 5 }));
    const enemies = new FakeEnemies();
    enemies.add('primary', { x: 0, y: 0, z: -5 });
    enemies.add('nearby', { x: 1, y: 0, z: -5 }).hitZones = [
      { zone: 'head', center: { x: 1, y: 1, z: -5 }, radius: 0.2 },
    ];
    pressShot(h.combat, enemies);
    expect(enemies.calls.map((c) => c.opts?.splash)).toEqual([false, true]);
    for (const call of enemies.calls) expect(call.opts).not.toHaveProperty('hitZone');
  });
});

describe('Combat — special rule resolution', () => {
  const CATALOG_SPECIALS = [
    'parade-aim',
    'quick-draw',
    'star-round',
    'fine-print',
    'eagle-volley',
    'rail-ricochet',
    'crossing-fire',
    'audit-mark',
    'kicktail-blast',
    'slam-dunk',
    'compound-interest',
    'grand-finale',
    'air-support',
    'chain-clause',
    'circuit-breaker',
    'westward-line',
    'overtime',
    'talon-mark',
    'full-pardon',
    'applause-break',
    'withholding',
    'spend-spiral',
    'stimulus-package',
    'talk-forever',
    'scorch',
    'deep-freeze',
    'rolling-thunder',
    'toxic-affair',
    'zero-g-well',
    'time-slow',
    'superposition',
    'money-printer',
    'supreme-law',
    'eagle-swarm',
    'liberty-stream',
    'fiscal-cannon',
  ];

  it('covers all 36 catalog weapon specials with canonical rules', () => {
    expect(CATALOG_SPECIALS).toHaveLength(36);
    for (const id of CATALOG_SPECIALS) {
      expect(canonicalSpecialId(id)).toBe(id);
      expect(SPECIAL_RULES[id]).toBeDefined();
      const rule = resolveSpecialRule(id);
      expect(rule.id).toBe(id);
      expect(rule.label.length).toBeGreaterThan(2);
      expect(rule.description.length).toBeGreaterThan(10);
      // none of the catalog rules is an accidental empty identity
      expect(rule.label).not.toBe('Standard Issue');
    }
    // every rule in the table resolves to itself
    for (const key of Object.keys(SPECIAL_RULES)) {
      expect(canonicalSpecialId(key)).toBe(key);
    }
  });

  it('normalizes ids, resolves aliases and falls back generically for unknown ids', () => {
    expect(normalizeSpecialId('  GravityWell ')).toBe('gravity-well');
    expect(normalizeSpecialId('quick_draw')).toBe('quick-draw');
    expect(canonicalSpecialId('quickdraw')).toBe('quick-draw');
    expect(canonicalSpecialId('ricochet')).toBe('ricochet');
    expect(canonicalSpecialId('standard')).toBe('none');
    const generic = resolveSpecialRule('totally-made-up');
    expect(generic.label).toBe('Totally Made Up');
    expect(generic.damageMul).toBe(1);
    expect(generic.pelletAdd).toBe(0);
    expect(generic.ricochet).toBe(0);
    // merging two specials combines multipliers / flags
    const merged = resolveSpecialRule('twin-linked', 'explosive');
    expect(merged.id).toBe('twin-linked+explosive');
    expect(merged.pelletAdd).toBe(1);
    expect(merged.splashRadiusAdd).toBe(1.5);
    expect(merged.damageMul).toBeCloseTo(0.9, 6);
    expect(resolveSpecialRule().id).toBe('none');
  });
});

describe('Combat — semi fire, ammo, reload and HUD', () => {
  it('fires hitscan semi shots, applies damage, callbacks and consumes ammo', () => {
    const pistol = makeRuntime('liberty-belle', { damage: 20, fireInterval: 0.2, magazineSize: 3, reloadTime: 1, stylePerHit: 2 }, { name: 'Liberty Belle' });
    const h = makeCombat(pistol);
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -10 }, { health: 100 });

    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.weaponId).toBe('liberty-belle');
    expect(res.triggerPulls).toBe(1);
    expect(res.shotsFired).toBe(1);
    expect(res.pelletsFired).toBe(1);
    expect(res.hits).toBe(1);
    expect(res.damageDealt).toBe(20);
    expect(res.ammo).toBe(2);
    expect(res.magazineSize).toBe(3);
    expect(res.fired).toBe(true);
    expect(res.styleGain).toBe(2);
    expect(enemies.get('e1').health).toBe(80);
    expect(enemies.calls[0]).toMatchObject({ id: 'e1', amount: 20 });
    expect(enemies.calls[0].opts).toMatchObject({ source: 'liberty-belle', crit: false, splash: false, element: 'none' });
    const vfxTypes = h.vfx.map((v) => v.type);
    expect(vfxTypes).toContain('muzzle');
    expect(vfxTypes).toContain('tracer');
    expect(vfxTypes).toContain('impact');
    expect(h.audio[0].profile).toBe('audio-liberty-belle');
    expect(h.styles).toEqual([{ amount: 2, label: 'Liberty Belle' }]);
    expect(h.hitmarkers).toEqual([{ crit: false, killed: false }]);
    expect(h.combat.getState()).toMatchObject({ weaponId: 'liberty-belle', ammo: 2, reloading: false, shotsFired: 1, hits: 1, damageDealt: 20 });

    const hudBefore = h.combat.getHudState()!;
    expect(hudBefore).toMatchObject({
      weaponId: 'liberty-belle',
      weaponName: 'Liberty Belle',
      family: 'sidearms',
      rarity: 'common',
      ammo: 2,
      magazineSize: 3,
      reloading: false,
      reloadProgress: 0,
      fireMode: 'semi',
      element: 'none',
      charge: 0,
      special: 'none',
      nextWeaponName: 'Liberty Belle',
    });
    expect(hudBefore.appearance.primary).toBe('#111111');
  });

  it('respects fire interval cooldown and supports firing when cooldown elapsed', () => {
    const h = makeCombat(makeRuntime('pistol', { damage: 10, fireInterval: 0.2, magazineSize: 5 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -10 }, { health: 500 });

    const r1 = pressShot(h.combat, enemies, 0.05);
    expect(r1.shotsFired).toBe(1);
    expect(h.combat.getState().cooldown).toBeCloseTo(0.2, 6);
    const blocked = pressShot(h.combat, enemies, 0.05);
    expect(blocked.fired).toBe(false);
    expect(blocked.shotsFired).toBe(0);
    expect(blocked.ammo).toBe(4);
    expect(h.combat.getState().cooldown).toBeCloseTo(0.15, 6);
    const blocked2 = doStep(h.combat, enemies, { firePressed: true }, 0.1);
    expect(blocked2.fired).toBe(false);
    expect(h.combat.getState().cooldown).toBeCloseTo(0.05, 6);
    const r2 = doStep(h.combat, enemies, { firePressed: true }, 0.06);
    expect(r2.fired).toBe(true);
    expect(h.combat.getState().cooldown).toBeCloseTo(0.2, 6);
  });

  it('auto reloads on empty fire, reloads over time and restores the magazine', () => {
    const h = makeCombat(makeRuntime('pistol', { damage: 10, fireInterval: 0.1, magazineSize: 2, reloadTime: 0.5 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -10 }, { health: 500 });

    expect(pressShot(h.combat, enemies, 0.15).ammo).toBe(1);
    expect(pressShot(h.combat, enemies, 0.15).ammo).toBe(0);
    expect(h.combat.getState().reloading).toBe(false);
    const empty = pressShot(h.combat, enemies, 0.15);
    expect(empty.fired).toBe(false);
    expect(empty.dryFire).toBe(true);
    expect(empty.autoReloaded).toBe(true);
    expect(empty.reloadStarted).toBe(true);
    expect(empty.reloading).toBe(true);
    expect(h.combat.getHudState()!.reloading).toBe(true);
    expect(h.vfx.filter((v) => v.type === 'reload').map((v) => (v as Extract<CombatVfxEvent, { type: 'reload' }>).phase)).toEqual(['start']);
    // Can't fire while reloading
    expect(pressShot(h.combat, enemies, 0.1).fired).toBe(false);
    expect(h.combat.getHudState()!.reloadProgress).toBeCloseTo(0.2, 6);
    // Finish reload
    doStep(h.combat, enemies, { firePressed: true }, 0.25); // 0.1 more -> progress .8
    expect(h.combat.getHudState()!.reloading).toBe(true);
    const done = doStep(h.combat, enemies, {}, 0.25);
    expect(done.reloading).toBe(false);
    expect(done.ammo).toBe(2);
    expect(done.magazineSize).toBe(2);
    expect(h.vfx.filter((v) => v.type === 'reload').map((v) => (v as Extract<CombatVfxEvent, { type: 'reload' }>).phase)).toEqual(['start', 'finish']);
    // Can fire again
    expect(pressShot(h.combat, enemies, 0.1).fired).toBe(true);
  });

  it('reload() supports manual reload and refuses when full or already reloading', () => {
    const h = makeCombat(makeRuntime('pistol', { damage: 10, fireInterval: 0.1, magazineSize: 3, reloadTime: 0.4 }));
    expect(h.combat.reload()).toBe(false); // full
    const enemies = new FakeEnemies();
    expect(pressShot(h.combat, enemies, 0.1).ammo).toBe(2);
    expect(h.combat.reload()).toBe(true);
    expect(h.combat.reload()).toBe(false); // already reloading
    expect(h.combat.getState().reloading).toBe(true);
    doStep(h.combat, enemies, {}, 0.5);
    expect(h.combat.getState()).toMatchObject({ ammo: 3, reloading: false });
    // reloadPressed through frame input
    pressShot(h.combat, enemies, 0.2);
    const res = doStep(h.combat, enemies, { reloadPressed: true }, 0.05);
    expect(res.reloadStarted).toBe(true);
    expect(res.reloading).toBe(true);
  });

  it('returns null HUD and empty step before any loadout, and supports auto-mode fire rate', () => {
    const empty = new CombatSystem();
    expect(empty.getHudState()).toBeNull();
    expect(empty.getState().weaponId).toBeNull();
    const r = doStep(empty, null, { firePressed: true });
    expect(r.weaponId).toBeNull();
    expect(r.shotsFired).toBe(0);

    const smg = makeRuntime('smg', { damage: 5, fireInterval: 0.1, fireMode: 'auto', magazineSize: 20, reloadTime: 1 });
    const h = makeCombat(smg);
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -10 }, { health: 1000 });
    let shots = 0;
    for (let i = 0; i < 50; i++) {
      const res = doStep(h.combat, enemies, { fireHeld: true }, 0.02);
      shots += res.shotsFired;
    }
    expect(shots).toBe(10); // t = 0, 0.1, ... 0.9
    expect(h.combat.getState().ammo).toBe(10);
    expect(enemies.get('e1').health).toBe(1000 - 50);
    // releasing stops fire
    const after = doStep(h.combat, enemies, {}, 0.5);
    expect(after.shotsFired).toBe(0);
  });

  it('auto weapon reloads on empty while holding fire', () => {
    const smg = makeRuntime('smg', { damage: 5, fireInterval: 0.1, fireMode: 'auto', magazineSize: 2, reloadTime: 0.3 });
    const h = makeCombat(smg);
    const enemies = new FakeEnemies();
    const r1 = doStep(h.combat, enemies, { fireHeld: true }, 0.1); // fired
    expect(r1.shotsFired).toBe(1);
    expect(r1.ammo).toBe(1);
    const r2 = doStep(h.combat, enemies, { fireHeld: true }, 0.1); // fired last round -> auto reload starts
    expect(r2.shotsFired).toBe(1);
    expect(r2.ammo).toBe(0);
    expect(r2.reloading).toBe(true);
    expect(r2.reloadStarted).toBe(true);
    expect(r2.autoReloaded).toBe(true);
    expect(r2.dryFire).toBe(true);
    const r3 = doStep(h.combat, enemies, { fireHeld: true }, 0.1); // reloading: no shots
    expect(r3.shotsFired).toBe(0);
    expect(r3.reloading).toBe(true);
    // reload finishes while the trigger is held and fire resumes
    const r4 = doStep(h.combat, enemies, { fireHeld: true }, 0.25);
    expect(r4.reloading).toBe(false);
    expect(r4.shotsFired).toBeGreaterThanOrEqual(1);
    // firing the last round again auto-reloads; further held steps stay reloading
    doStep(h.combat, enemies, {}, 0.2);
    const lastRound = doStep(h.combat, enemies, { fireHeld: true }, 0.1);
    expect(lastRound.shotsFired).toBe(1);
    expect(lastRound.ammo).toBe(0);
    expect(lastRound.reloading).toBe(true);
    expect(lastRound.autoReloaded).toBe(true);
    const stillReloading = doStep(h.combat, enemies, { fireHeld: true }, 0.1);
    expect(stillReloading.reloading).toBe(true);
    expect(stillReloading.shotsFired).toBe(0);
  });
});

describe('Combat — scatter, burst, charge, continuous and lob fire modes', () => {
  it('scatter fires deterministic pellets in a cone', () => {
    const shotgun = makeRuntime('boom-board', { damage: 8, fireMode: 'scatter', pelletCount: 6, spreadRad: 0.15, magazineSize: 2, fireInterval: 0.6, range: 30, reloadTime: 1.5 });
    const h = makeCombat(shotgun);
    const enemies = new FakeEnemies();
    enemies.add('close', { x: 0, y: 0, z: -3 }, { health: 500, radius: 0.7 });
    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.triggerPulls).toBe(1);
    expect(res.shotsFired).toBe(1);
    expect(res.pelletsFired).toBe(6);
    expect(res.hits).toBe(6);
    expect(res.damageDealt).toBe(48);
    expect(res.ammo).toBe(1);
    expect(res.styleGain).toBe(12);
    expect(h.vfx.filter((v) => v.type === 'tracer')).toHaveLength(6);
    // Missing shots expose the deterministic spread pattern in tracer endpoints
    const spreadShot = () => {
      const hh = makeCombat(makeRuntime('boom-board', { damage: 8, fireMode: 'scatter', pelletCount: 6, spreadRad: 0.15, magazineSize: 2, fireInterval: 0.6, range: 30, reloadTime: 1.5 }));
      pressShot(hh.combat, null, 0.05);
      return hh.vfx.filter((v) => v.type === 'tracer').map((v) => (v as Extract<CombatVfxEvent, { type: 'tracer' }>).to);
    };
    const endpoints = spreadShot();
    expect(endpoints).toHaveLength(6);
    expect(new Set(endpoints.map((p) => `${p.x.toFixed(3)}:${p.y.toFixed(3)}`)).size).toBeGreaterThan(1);
    // determinism across identical systems
    expect(spreadShot()).toEqual(endpoints);

    // far away, the same cone misses some pellets
    const h3 = makeCombat(makeRuntime('boom-board', { damage: 8, fireMode: 'scatter', pelletCount: 6, spreadRad: 0.15, magazineSize: 2, fireInterval: 0.6, range: 30, reloadTime: 1.5 }));
    const far = new FakeEnemies();
    far.add('far', { x: 0, y: 0, z: -25 }, { health: 500, radius: 0.3 });
    const resFar = pressShot(h3.combat, far, 0.05);
    expect(resFar.pelletsFired).toBe(6);
    expect(resFar.hits).toBeLessThan(6);
  });

  it('burst mode fires three rounds per trigger pull and respects cadence', () => {
    const h = makeCombat(makeRuntime('audit', { damage: 10, fireMode: 'burst', fireInterval: 0.3, magazineSize: 10, reloadTime: 1, range: 50 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 500 });
    const first = doStep(h.combat, enemies, { firePressed: true }, 0.01);
    expect(first.shotsFired).toBe(1);
    expect(first.ammo).toBe(9);
    // holding the trigger does not start another burst
    let total = first.shotsFired;
    for (let i = 0; i < 5; i++) total += doStep(h.combat, enemies, { fireHeld: true, firePressed: true }, 0.05).shotsFired;
    expect(total).toBe(3);
    expect(enemies.calls).toHaveLength(3);
    expect(enemies.calls.every((c) => c.amount === 10)).toBe(true);
    expect(h.combat.getState().ammo).toBe(7);
    // cooldown still running (0.3 - 0.25 = 0.05) -> new press ignored
    const tooEarly = doStep(h.combat, enemies, { firePressed: true }, 0.02);
    expect(tooEarly.shotsFired).toBe(0);
    const next = doStep(h.combat, enemies, { firePressed: true }, 0.05);
    expect(next.shotsFired).toBe(1);
  });

  it('charge mode charges while held, scales damage with charge and crits on full charge with overcharge', () => {
    const h = makeCombat(makeRuntime('rail', { damage: 40, fireMode: 'charge', chargeTime: 1, magazineSize: 3, fireInterval: 0.2, reloadTime: 1 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });

    for (let i = 0; i < 5; i++) {
      const r = doStep(h.combat, enemies, { fireHeld: true }, 0.1);
      expect(r.fired).toBe(false);
    }
    expect(h.combat.getHudState()!.charge).toBeCloseTo(0.5, 6);
    const release = doStep(h.combat, enemies, { fireHeld: false }, 0.05);
    // power = 0.5 + 1.7 * 0.5 = 1.35 -> 54 damage
    expect(release.fired).toBe(true);
    expect(release.triggerPulls).toBe(1);
    expect(enemies.calls[0].amount).toBeCloseTo(54, 6);
    expect(release.ammo).toBe(2);
    expect(release.charge).toBe(0);
    expect(release.crits).toBe(0);

    // wait out cooldown
    rest(h.combat, enemies, 0.25);
    // full charge
    for (let i = 0; i < 11; i++) doStep(h.combat, enemies, { fireHeld: true }, 0.1);
    expect(h.combat.getHudState()!.charge).toBe(1);
    const full = doStep(h.combat, enemies, { fireHeld: false }, 0.05);
    expect(full.fired).toBe(true);
    expect(enemies.calls[1].amount).toBeCloseTo(40 * 2.2, 6);
    expect(full.ammo).toBe(1);

    // overcharge: full charge crits and gets +25% charge power
    const oc = makeCombat(makeRuntime('oc', { damage: 40, fireMode: 'charge', chargeTime: 0.5, magazineSize: 3, fireInterval: 0.2, reloadTime: 1, critMultiplier: 2 }, { special: 'overcharge' }));
    const e2 = new FakeEnemies();
    e2.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    for (let i = 0; i < 6; i++) doStep(oc.combat, e2, { fireHeld: true }, 0.1);
    const ocRelease = doStep(oc.combat, e2, { fireHeld: false }, 0.05);
    expect(ocRelease.crits).toBe(1);
    // 40 * (2.2 * 1.25 charge power) * 1.05 overcharge damage * 2 crit = 231
    expect(e2.calls[0].amount).toBeCloseTo(231, 6);
    expect(e2.calls[0].opts?.crit).toBe(true);
  });

  it('charge mode supports a quick tap for a weak shot and kickflip addCharge banking', () => {
    const h = makeCombat(makeRuntime('chargegun', { damage: 50, fireMode: 'charge', chargeTime: 2, magazineSize: 4, fireInterval: 0.3, reloadTime: 1 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    expect(h.combat.addCharge(0.5)).toBeCloseTo(0.5, 6);
    expect(h.combat.getHudState()!.charge).toBeCloseTo(0.5, 6);
    // hold briefly: charge banked by addCharge persists and accumulates
    doStep(h.combat, enemies, { fireHeld: true }, 0.1); // +0.05 -> 0.55
    const rel = doStep(h.combat, enemies, { fireHeld: false }, 0.05);
    expect(rel.fired).toBe(true);
    const power = 0.5 + 1.7 * 0.55;
    expect(enemies.calls[0].amount).toBeCloseTo(50 * power, 6);
    rest(h.combat, enemies, 0.4);
    const tap = doStep(h.combat, enemies, { firePressed: true, fireHeld: false }, 0.05);
    expect(tap.fired).toBe(true);
    expect(enemies.calls[1].amount).toBeCloseTo(50 * (0.5 + 1.7 * 0.12), 6);
  });

  it('continuous mode drains ammo over time, ticks damage, emits beams and auto-reloads when empty', () => {
    const h = makeCombat(makeRuntime('flamer', { damage: 30, fireMode: 'continuous', fireInterval: 0.1, magazineSize: 10, reloadTime: 0.5, stylePerHit: 1, range: 20 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -5 }, { health: 1000, radius: 0.6 });
    let ticks = 0;
    for (let i = 0; i < 10; i++) {
      const r = doStep(h.combat, enemies, { fireHeld: true }, 0.05);
      ticks += r.shotsFired;
    }
    expect(ticks).toBe(5);
    expect(h.combat.getState().ammo).toBe(6); // 0.5s * 8 rounds/s = 4
    expect(enemies.get('e1').health).toBeCloseTo(1000 - 15, 6); // 5 ticks * 30*0.1
    expect(h.vfx.filter((v) => v.type === 'beam')).toHaveLength(5);
    expect(h.vfx.filter((v) => v.type === 'muzzle')).toHaveLength(1);
    // releasing doesn't consume ammo
    const idle = doStep(h.combat, enemies, {}, 0.2);
    expect(idle.ammo).toBe(6);
    // deplete the rest and trigger reload
    let reloading = false;
    for (let i = 0; i < 12 && !reloading; i++) {
      const r = doStep(h.combat, enemies, { fireHeld: true }, 0.1);
      reloading = r.reloading;
    }
    expect(reloading).toBe(true);
    expect(h.combat.getState().ammo).toBe(0);
  });

  it('lob mode arcs toward targetPoint, deals direct hit + splash and explodes on fuse when missing', () => {
    const stats: Partial<WeaponStats> = {
      damage: 60,
      fireMode: 'lob',
      projectileSpeed: 16,
      splashRadius: 3,
      splashDamage: 40,
      magazineSize: 2,
      fireInterval: 0.8,
      range: 60,
      reloadTime: 1.5,
      stylePerHit: 3,
    };
    const h = makeCombat(makeRuntime('launcher', stats));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -12 }, { health: 100, radius: 0.5 });
    enemies.add('e2', { x: 2.2, y: 0, z: -12 }, { health: 100, radius: 0.5 });
    enemies.add('e3', { x: 10, y: 0, z: -12 }, { health: 100, radius: 0.5 });
    const target = { x: 0, y: 0, z: -12 };
    const shot = pressShot(h.combat, enemies, 0.01, { targetPoint: target });
    expect(shot.fired).toBe(true);
    expect(shot.ammo).toBe(1);
    expect(h.combat.getState().projectileCount).toBe(1);
    expect(h.combat.getState().projectiles[0].lob).toBe(true);
    expect(h.vfx.some((v) => v.type === 'explosion')).toBe(false);
    let result = shot;
    for (let i = 0; i < 80 && h.combat.getState().projectileCount > 0; i++) {
      result = doStep(h.combat, enemies, {}, 0.02, { targetPoint: target });
    }
    expect(h.combat.getState().projectileCount).toBe(0);
    expect(result.hits).toBeGreaterThanOrEqual(2);
    expect(enemies.get('e1').health).toBeCloseTo(40, 6); // direct hit 60
    const e2Damage = 100 - enemies.get('e2').health;
    expect(e2Damage).toBeGreaterThan(20);
    expect(e2Damage).toBeLessThan(30);
    expect(enemies.get('e3').health).toBe(100);
    expect(enemies.calls.find((c) => c.id === 'e2')?.opts?.splash).toBe(true);
    const explosions = h.vfx.filter((v) => v.type === 'explosion') as Extract<CombatVfxEvent, { type: 'explosion' }>[];
    expect(explosions).toHaveLength(1);
    expect(explosions[0].radius).toBe(3);
    expect(explosions[0].damage).toBe(40);

    // Miss: enemy offset laterally, fuse explodes at landing point and splashes
    const h2 = makeCombat(makeRuntime('launcher', stats));
    const e2set = new FakeEnemies();
    e2set.add('side', { x: 1.0, y: 0, z: -12 }, { health: 100, radius: 0.3 });
    pressShot(h2.combat, e2set, 0.01, { targetPoint: target });
    for (let i = 0; i < 90 && h2.combat.getState().projectileCount > 0; i++) {
      doStep(h2.combat, e2set, {}, 0.02, { targetPoint: target });
    }
    expect(h2.combat.getState().projectileCount).toBe(0);
    const sideDamage = 100 - e2set.get('side').health;
    expect(sideDamage).toBeGreaterThan(20);
    expect(sideDamage).toBeLessThan(40);
    expect(e2set.calls[0].opts?.splash).toBe(true);
    expect(h2.vfx.some((v) => v.type === 'explosion')).toBe(true);
  });
});

describe('Combat — projectiles, pierce, range/wall limits, splash', () => {
  it('simulated projectiles travel with speed and hit enemies via EnemyPort', () => {
    const h = makeCombat(makeRuntime('pulse', { damage: 25, fireMode: 'semi', projectileSpeed: 60, range: 40, magazineSize: 5, fireInterval: 0.2, stylePerHit: 3 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -12 }, { health: 100, radius: 0.5 });
    const shot = pressShot(h.combat, enemies, 0.01);
    expect(shot.fired).toBe(true);
    expect(shot.pelletsFired).toBe(1);
    expect(shot.hits).toBe(0);
    expect(h.combat.getState().projectileCount).toBe(1);
    expect(shot.styleCost).toBe(0);
    let guard = 0;
    while (h.combat.getState().projectileCount > 0 && guard++ < 50) {
      doStep(h.combat, enemies, {}, 0.02);
    }
    expect(guard).toBeGreaterThan(2);
    expect(guard).toBeLessThan(20);
    expect(enemies.get('e1').health).toBe(75);
    expect(enemies.calls[0].amount).toBe(25);
    expect(h.combat.getState()).toMatchObject({ hits: 1, damageDealt: 25, shotsFired: 1 });
    expect(h.vfx.some((v) => v.type === 'impact')).toBe(true);
  });

  it('projectiles expire at max range and never hit enemies beyond it', () => {
    const h = makeCombat(makeRuntime('pulse', { damage: 25, projectileSpeed: 60, range: 40, magazineSize: 5, fireInterval: 0.2 }));
    const enemies = new FakeEnemies();
    enemies.add('far', { x: 0, y: 0, z: -45 }, { health: 100, radius: 0.5 });
    pressShot(h.combat, enemies, 0.01);
    for (let i = 0; i < 100 && h.combat.getState().projectileCount > 0; i++) doStep(h.combat, enemies, {}, 0.02);
    expect(h.combat.getState().projectileCount).toBe(0);
    expect(enemies.get('far').health).toBe(100);
    expect(h.combat.getState().hits).toBe(0);
    // hitscan respects range too
    const h2 = makeCombat(makeRuntime('hitscan', { damage: 25, range: 20 }));
    const res = pressShot(h2.combat, enemies, 0.05);
    expect(res.hits).toBe(0);
    const tracer = h2.vfx.find((v) => v.type === 'tracer') as Extract<CombatVfxEvent, { type: 'tracer' }>;
    expect(tracer.hit).toBe(false);
    expect(Math.hypot(tracer.to.x, tracer.to.y, tracer.to.z)).toBeCloseTo(20, 6);
  });

  it('pierce hits multiple aligned targets with falloff', () => {
    const h = makeCombat(makeRuntime('rail', { damage: 30, pierce: 2, magazineSize: 3, fireInterval: 0.2 }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -5 }, { health: 100, radius: 0.4 });
    enemies.add('b', { x: 0, y: 0, z: -10 }, { health: 100, radius: 0.4 });
    enemies.add('c', { x: 0, y: 0, z: -15 }, { health: 100, radius: 0.4 });
    enemies.add('d', { x: 0, y: 0, z: -20 }, { health: 100, radius: 0.4 });
    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.hits).toBe(3);
    expect(enemies.calls.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(enemies.calls[0].amount).toBeCloseTo(30, 6);
    expect(enemies.calls[1].amount).toBeCloseTo(30 * COMBAT_LIMITS.pierceFalloff, 6);
    expect(enemies.calls[2].amount).toBeCloseTo(30 * Math.pow(COMBAT_LIMITS.pierceFalloff, 2), 6);
    expect(enemies.get('d').health).toBe(100);
    // hitscan targets sorted by distance regardless of list order
    const h2 = makeCombat(makeRuntime('rail', { damage: 30, pierce: 2, magazineSize: 3, fireInterval: 0.2 }));
    const reversed = new FakeEnemies();
    reversed.add('c', { x: 0, y: 0, z: -15 }, { health: 100, radius: 0.4 });
    reversed.add('b', { x: 0, y: 0, z: -10 }, { health: 100, radius: 0.4 });
    reversed.add('a', { x: 0, y: 0, z: -5 }, { health: 100, radius: 0.4 });
    pressShot(h2.combat, reversed, 0.05);
    expect(reversed.calls.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('targetPoint acts as wall occlusion and tracer endpoint', () => {
    const h = makeCombat(makeRuntime('pistol', { damage: 20, range: 50 }));
    const enemies = new FakeEnemies();
    enemies.add('behind-wall', { x: 0, y: 0, z: -15 }, { health: 100, radius: 0.5 });
    const blocked = pressShot(h.combat, enemies, 0.05, { targetPoint: { x: 0, y: 0, z: -6 } });
    expect(blocked.hits).toBe(0);
    expect(enemies.get('behind-wall').health).toBe(100);
    const tracer = h.vfx.find((v) => v.type === 'tracer') as Extract<CombatVfxEvent, { type: 'tracer' }>;
    expect(tracer.hit).toBe(false);
    expect(tracer.to).toEqual({ x: 0, y: 0, z: -6 });
    expect(h.vfx.some((v) => v.type === 'impact' && v.position.z === -6)).toBe(true);
    // wall behind the enemy -> hit
    rest(h.combat, enemies, 0.3);
    const ok = pressShot(h.combat, enemies, 0.05, { targetPoint: { x: 0, y: 0, z: -25 } });
    expect(ok.hits).toBe(1);
    expect(enemies.get('behind-wall').health).toBe(80);
  });

  it('hitscan splash damages nearby enemies with edge falloff and excludes the direct target', () => {
    const h = makeCombat(makeRuntime('boom', { damage: 20, splashRadius: 3, splashDamage: 50, magazineSize: 3, fireInterval: 0.3 }));
    const enemies = new FakeEnemies();
    enemies.add('primary', { x: 0, y: 0, z: -8 }, { health: 200, radius: 0.5 });
    enemies.add('near', { x: 2, y: 0, z: -8 }, { health: 200, radius: 0.5 });
    enemies.add('far', { x: 12, y: 0, z: -8 }, { health: 200, radius: 0.5 });
    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.hits).toBe(2);
    expect(enemies.calls.map((c) => c.id)).toEqual(['primary', 'near']);
    expect(enemies.get('primary').health).toBe(180); // only direct damage
    const nearDamage = 200 - enemies.get('near').health;
    const expected = 50 * (1 - COMBAT_LIMITS.splashEdgeFalloff * (2 / 3));
    expect(nearDamage).toBeCloseTo(expected, 6);
    expect(enemies.calls[1].opts?.splash).toBe(true);
    expect(enemies.get('far').health).toBe(200);
    const explosion = h.vfx.find((v) => v.type === 'explosion') as Extract<CombatVfxEvent, { type: 'explosion' }>;
    expect(explosion).toMatchObject({ radius: 3, damage: 50, element: 'none', source: 'splash' });
  });

  it('status hooks reflect elements, knockback and tick down in world-scaled time', () => {
    const cases: { element: ElementId; kind: string; weaponId: string }[] = [
      { element: 'fire', kind: 'burn', weaponId: 'fire' },
      { element: 'ice', kind: 'slow', weaponId: 'ice' },
      { element: 'toxic', kind: 'burn', weaponId: 'toxic' },
      { element: 'shock', kind: 'shock', weaponId: 'shock' },
      { element: 'gravity', kind: 'gravity-pull', weaponId: 'grav' },
      { element: 'time', kind: 'time-dilation', weaponId: 'time' },
      { element: 'quantum', kind: 'quantum-mark', weaponId: 'quantum' },
      { element: 'freedom', kind: 'freedom-mark', weaponId: 'freedom' },
    ];
    for (const c of cases) {
      const h = makeCombat(makeRuntime(c.weaponId, { damage: 20, element: c.element, knockback: 0, magazineSize: 3, fireInterval: 0.2 }));
      const enemies = new FakeEnemies();
      enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 500 });
      pressShot(h.combat, enemies, 0.05);
      const hooks = h.combat.getStatusHooks();
      expect(hooks.some((hook) => hook.kind === c.kind && hook.element === c.element && hook.targetId === 'e1')).toBe(true);
      for (const hook of hooks) {
        expect(Number.isFinite(hook.remaining)).toBe(true);
        expect(Number.isFinite(hook.magnitude)).toBe(true);
        expect(hook.remaining).toBeGreaterThan(0);
      }
    }
    // knockback hook from stats.knockback
    const kb = makeCombat(makeRuntime('kb', { damage: 10, knockback: 8, magazineSize: 3 }));
    const e = new FakeEnemies();
    e.add('e1', { x: 0, y: 0, z: -8 }, { health: 500 });
    pressShot(kb.combat, e, 0.05);
    const kbHook = kb.combat.getStatusHooks().find((hook) => hook.kind === 'knockback')!;
    expect(kbHook.magnitude).toBeCloseTo(8, 6);
    // hooks expire in world-scaled dt; timeScale 0.5 halves decay
    const slow = makeCombat(makeRuntime('fire2', { damage: 20, element: 'fire', magazineSize: 3, fireInterval: 0.2 }));
    const enemies2 = new FakeEnemies();
    enemies2.add('e1', { x: 0, y: 0, z: -8 }, { health: 500 });
    pressShot(slow.combat, enemies2, 0.05);
    const before = slow.combat.getStatusHooks().find((hook) => hook.kind === 'burn')!.remaining;
    doStep(slow.combat, enemies2, {}, 0.5, { timeScale: 0.5 }); // world dt 0.25
    const after = slow.combat.getStatusHooks().find((hook) => hook.kind === 'burn')!.remaining;
    expect(before - after).toBeCloseTo(0.25, 6);
    for (let i = 0; i < 8; i++) doStep(slow.combat, enemies2, {}, 0.5, { timeScale: 1 });
    expect(slow.combat.getStatusHooks()).toEqual([]);
  });

  it('ricochet, chain lightning, gravity well and elements resolve deterministically', () => {
    // Ricochet: 2 bounces with 0.65 falloff
    const ric = makeCombat(makeRuntime('ric', { damage: 20, magazineSize: 3, fireInterval: 0.2 }, { special: 'ricochet' }));
    const re = new FakeEnemies();
    re.add('a', { x: 0, y: 0, z: -8 }, { health: 500 });
    re.add('b', { x: 5, y: 0, z: -8 }, { health: 500 });
    re.add('c', { x: 9, y: 0, z: -8 }, { health: 500 });
    re.add('d', { x: 30, y: 0, z: -8 }, { health: 500 });
    const ricRes = pressShot(ric.combat, re, 0.05);
    expect(ricRes.hits).toBe(3);
    expect(re.calls.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(re.calls[0].amount).toBeCloseTo(20, 6);
    expect(re.calls[1].amount).toBeCloseTo(20 * 0.65, 6);
    expect(re.calls[2].amount).toBeCloseTo(20 * 0.65 * 0.65, 6);
    expect(re.get('d').health).toBe(500);
    expect(ric.vfx.some((v) => v.type === 'special' && v.label === 'RICOCHET')).toBe(true);

    // Chain lightning: arc-chain jumps to 2 enemies for 40% then 60% of that
    const chain = makeCombat(makeRuntime('arc', { damage: 50, element: 'shock', magazineSize: 3, fireInterval: 0.2 }, { special: 'arc-chain' }));
    const ce = new FakeEnemies();
    ce.add('a', { x: 0, y: 0, z: -8 }, { health: 500 });
    ce.add('b', { x: 4, y: 0, z: -8 }, { health: 500 });
    ce.add('c', { x: 8, y: 0, z: -8 }, { health: 500 });
    ce.add('far', { x: 30, y: 0, z: -8 }, { health: 500 });
    const chainRes = pressShot(chain.combat, ce, 0.05);
    expect(chainRes.hits).toBe(3);
    expect(ce.calls[0].amount).toBeCloseTo(50, 6);
    expect(ce.calls[1].amount).toBeCloseTo(20, 6);
    expect(ce.calls[2].amount).toBeCloseTo(12, 6);
    expect(ce.get('far').health).toBe(500);
    expect(chain.vfx.some((v) => v.type === 'special' && v.label === 'CHAIN LIGHTNING')).toBe(true);
    expect(chain.combat.getStatusHooks().filter((h) => h.kind === 'shock').length).toBeGreaterThanOrEqual(3);

    // Gravity well: 25% crush damage nearby + gravity-pull hook
    const grav = makeCombat(makeRuntime('gv', { damage: 40, element: 'gravity', magazineSize: 3, fireInterval: 0.2 }, { special: 'gravity-well' }));
    const ge = new FakeEnemies();
    ge.add('a', { x: 0, y: 0, z: -8 }, { health: 500 });
    ge.add('b', { x: 3, y: 0, z: -8 }, { health: 500 });
    ge.add('far', { x: 20, y: 0, z: -8 }, { health: 500 });
    const gravRes = pressShot(grav.combat, ge, 0.05);
    expect(gravRes.hits).toBe(2);
    expect(ge.calls[0].amount).toBeCloseTo(40, 6);
    expect(ge.calls[1].amount).toBeCloseTo(10, 6);
    expect(ge.get('far').health).toBe(500);
    expect(grav.combat.getStatusHooks().some((h) => h.kind === 'gravity-pull')).toBe(true);
    expect(grav.vfx.some((v) => v.type === 'special' && v.label === 'GRAVITY WELL')).toBe(true);
  });
});

describe('Combat — weapon switching, unlocking and determinism', () => {
  it('cycles and equips unlocked weapons, preserves per-weapon ammo and emits switch VFX', () => {
    const a = makeRuntime('alpha', { damage: 10, fireInterval: 0.1, magazineSize: 5, reloadTime: 1 }, { name: 'Alpha' });
    const b = makeRuntime('beta', { damage: 20, fireInterval: 0.1, magazineSize: 4, reloadTime: 1 }, { name: 'Beta', family: 'rapid' });
    const c = makeRuntime('gamma', { damage: 30, fireInterval: 0.1, magazineSize: 3, reloadTime: 1 }, { name: 'Gamma' });
    const h = makeCombat([a, b, c], { unlockedWeapons: ['alpha', 'beta'] });
    expect(h.combat.getLoadout()?.weaponId).toBe('alpha');
    expect(h.combat.getHudState()!.nextWeaponName).toBe('Beta');

    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 500 });
    pressShot(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.2);
    expect(h.combat.getState().ammo).toBe(3);

    expect(h.combat.cycleWeapon(1)?.weaponId).toBe('beta');
    expect(h.combat.getHudState()).toMatchObject({ weaponId: 'beta', ammo: 4, magazineSize: 4, weaponName: 'Beta', family: 'rapid' });
    // gamma is locked -> cycle wraps back to alpha
    expect(h.combat.cycleWeapon(1)?.weaponId).toBe('alpha');
    expect(h.combat.getState().ammo).toBe(3); // preserved
    expect(h.combat.cycleWeapon(-1)?.weaponId).toBe('beta');
    expect(h.combat.equipWeapon('gamma')).toBe(false);
    expect(h.combat.equipWeapon('alpha')).toBe(true);
    expect(h.combat.equipWeapon('alpha')).toBe(true);
    expect(h.combat.equipWeapon('missing')).toBe(false);
    expect(h.vfx.filter((v) => v.type === 'weapon-switch').length).toBeGreaterThanOrEqual(4);

    // frame cycleWeapon input inside step
    const prev = h.combat.getLoadout()?.weaponId;
    const res = doStep(h.combat, enemies, { cycleWeapon: 1 }, 0.05);
    expect(res.weaponSwitched).toBe(true);
    expect(res.weaponId).not.toBe(prev);
    expect(res.weaponId).toBe('beta');
    // unlocking gamma lets us cycle to it
    h.combat.setUnlockedWeapons(['alpha', 'beta', 'gamma']);
    expect(h.combat.cycleWeapon(1)?.weaponId).toBe('gamma');
    // switching cancels a reload on the old weapon
    expect(h.combat.equipWeapon('alpha')).toBe(true);
    pressShot(h.combat, enemies, 0.2);
    expect(h.combat.reload()).toBe(true);
    expect(h.combat.cycleWeapon(1)?.weaponId).toBe('beta');
    expect(h.combat.equipWeapon('alpha')).toBe(true);
    expect(h.combat.getState().reloading).toBe(false);
  });

  it('same input sequence produces identical results and states; reset restores a clean run', () => {
    const script: Partial<OperationFrameInput>[] = [];
    for (let i = 0; i < 240; i++) {
      script.push({
        fireHeld: i % 7 < 3,
        firePressed: i % 7 === 0,
        reloadPressed: i === 100,
        cycleWeapon: i === 150 ? 1 : 0,
      });
    }
    const run = () => {
      const w1 = makeRuntime('a', { damage: 12, fireInterval: 0.07, fireMode: 'auto', magazineSize: 12, reloadTime: 0.6, projectileSpeed: 55, spreadRad: 0.05 });
      const w2 = makeRuntime('b', { damage: 9, fireMode: 'scatter', pelletCount: 4, spreadRad: 0.2, fireInterval: 0.3, magazineSize: 5, reloadTime: 1, splashRadius: 1.2, splashDamage: 4 });
      const h = makeCombat([w1, w2]);
      const enemies = new FakeEnemies();
      enemies.add('e1', { x: 0, y: 0.2, z: -9 }, { health: 2000, radius: 0.6 });
      enemies.add('e2', { x: 2.5, y: 0, z: -10 }, { health: 2000, radius: 0.6 });
      enemies.add('e3', { x: -3, y: 0, z: -12 }, { health: 2000, radius: 0.6 });
      const results: CombatStepResult[] = [];
      for (let i = 0; i < script.length; i++) {
        const f = script[i];
        results.push(doStep(h.combat, enemies, f, 1 / 60));
      }
      return { results, state: h.combat.getState(), health: [...enemies.list.values()].map((e) => round(e.health, 6)), vfx: h.vfx };
    };
    const a = run();
    const b = run();
    expect(a.results).toEqual(b.results);
    expect(a.state).toEqual(b.state);
    expect(a.health).toEqual(b.health);
    expect(a.state.shotsFired).toBeGreaterThan(10);
    expect(a.state.hits).toBeGreaterThan(5);
    expect(a.state.damageDealt).toBeGreaterThan(50);
    // every numeric field in the state snapshot is finite
    for (const v of [a.state.ammo, a.state.cooldown, a.state.shotsFired, a.state.hits, a.state.damageDealt, a.state.kills, a.state.projectileCount]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    for (const p of a.state.projectiles) {
      for (const n of [p.position.x, p.position.y, p.position.z, p.velocity.x, p.velocity.y, p.velocity.z, p.damage, p.range, p.age]) {
        expect(Number.isFinite(n)).toBe(true);
      }
    }
  });

  it('handles malformed input and steps safely, stays finite under stress and supports dispose', () => {
    const h = makeCombat(makeRuntime('stress', { damage: 7, fireMode: 'auto', fireInterval: 0.04, magazineSize: 30, reloadTime: 0.8, projectileSpeed: 80, range: 60, spreadRad: 0.08, stylePerHit: 1 }, { special: 'ricochet' }));
    const enemies = new FakeEnemies();
    for (let i = 0; i < 12; i++) enemies.add(`e${i}`, { x: (i % 4) * 2 - 3, y: 0, z: -8 - Math.floor(i / 4) * 3 }, { health: 60, radius: 0.5 });
    const player = makePlayer();
    let checksum = 0;
    for (let i = 0; i < 600; i++) {
      const f = input({
        fireHeld: i % 11 < 6,
        firePressed: i % 11 === 0,
        reloadPressed: i === 300,
        cycleWeapon: 0,
      });
      const res = h.combat.step(1 / 60, f, {
        player,
        origin: { x: 0, y: 1.6, z: 0 },
        aimDir: { x: Math.sin(i * 0.05) * 0.08, y: 0, z: -1 },
        enemies,
        timeScale: i % 50 < 10 ? 0.6 : 1,
      });
      checksum += res.damageDealt + res.ammo;
      expect(Number.isFinite(res.damageDealt)).toBe(true);
      expect(Number.isFinite(res.ammo)).toBe(true);
      expect(h.combat.getState().projectileCount).toBeLessThanOrEqual(COMBAT_LIMITS.maxProjectiles);
      expect(h.combat.getStatusHooks().length).toBeLessThanOrEqual(COMBAT_LIMITS.maxStatusHooks);
    }
    const state = h.combat.getState();
    expect(Number.isFinite(checksum)).toBe(true);
    expect(Number.isFinite(state.damageDealt)).toBe(true);
    expect(Number.isFinite(state.cooldown)).toBe(true);
    expect(state.shotsFired).toBeGreaterThan(20);

    // malformed step does not throw and stays finite
    const weird = h.combat.step(NaN, {} as OperationFrameInput, {
      player: makePlayer({ speed: NaN, mode: 'ground', grounded: true }),
      origin: { x: NaN, y: Infinity, z: 0 },
      aimDir: { x: 0, y: 0, z: 0 },
      enemies: null,
      timeScale: NaN,
    });
    expect(Number.isFinite(weird.ammo)).toBe(true);
    expect(Number.isFinite(weird.damageDealt)).toBe(true);
    const last = h.combat.getLastStepStats();
    expect(last.weaponId).toBe('stress');

    // EnemyPort throwing is swallowed
    const throwing: EnemyPort = {
      getAliveEnemies: () => {
        throw new Error('boom');
      },
      damageEnemy: () => {
        throw new Error('boom');
      },
    };
    expect(() => doStep(h.combat, throwing, { fireHeld: true }, 0.1)).not.toThrow();

    h.combat.dispose();
    expect(h.combat.getLoadout()).toBeNull();
    expect(h.combat.getHudState()).toBeNull();
    const after = doStep(h.combat, enemies, { fireHeld: true }, 0.1);
    expect(after.weaponId).toBeNull();
    expect(after.shotsFired).toBe(0);
    expect(h.combat.cycleWeapon(1)).toBeNull();
  });

  it('reset() clears ammo, timers, projectiles, hooks and cumulative stats', () => {
    const h = makeCombat(makeRuntime('reset-me', { damage: 10, fireMode: 'semi', projectileSpeed: 40, magazineSize: 4, fireInterval: 0.05, element: 'fire' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -15 }, { health: 500 });
    pressShot(h.combat, enemies, 0.05);
    pressShot(h.combat, enemies, 0.1);
    expect(h.combat.getState().ammo).toBe(2);
    expect(h.combat.getState().projectileCount).toBeGreaterThan(0);
    advance(h.combat, enemies, 0.3, 0.05);
    expect(h.combat.getState().hits).toBeGreaterThan(0);
    h.combat.reset();
    expect(h.combat.getState()).toMatchObject({
      weaponId: 'reset-me',
      ammo: 4,
      reloading: false,
      cooldown: 0,
      projectileCount: 0,
      shotsFired: 0,
      hits: 0,
      damageDealt: 0,
    });
    expect(h.combat.getStatusHooks()).toEqual([]);
    // spread RNG is reset as well: identical opening shots
    const h2 = makeCombat(makeRuntime('reset-me', { damage: 10, fireMode: 'semi', projectileSpeed: 40, magazineSize: 4, fireInterval: 0.05, spreadRad: 0.2 }));
    pressShot(h2.combat, null, 0.05);
    const vel1 = h2.combat.getState().projectiles[0].velocity;
    h2.combat.reset();
    pressShot(h2.combat, null, 0.05);
    const vel2 = h2.combat.getState().projectiles[0].velocity;
    expect(vel2).toEqual(vel1);
  });
});

describe('Combat — catalog weapon specials', () => {
  it('parade-aim: first shot after landing a trick is a crit and refunds 15% style', () => {
    const h = makeCombat(makeRuntime('liberty-belle', { damage: 50, magazineSize: 6, fireInterval: 0.2, critMultiplier: 2 }, { special: 'parade-aim' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    // land a trick: air -> ground
    doStep(h.combat, enemies, {}, 0.05, { player: makePlayer({ mode: 'air', grounded: false, speed: 8 }) });
    doStep(h.combat, enemies, {}, 0.05, { player: makePlayer({ mode: 'ground', grounded: true, speed: 6 }) });
    const critShot = pressShot(h.combat, enemies, 0.05);
    expect(critShot.crits).toBe(1);
    expect(enemies.calls[0].amount).toBe(100); // 50 * 2
    expect(enemies.calls[0].opts?.crit).toBe(true);
    expect(critShot.styleRefundFraction).toBeCloseTo(0.15, 6);
    expect(critShot.styleGain).toBeCloseTo(15 + 2 * 1.05, 6); // refund + stylePerHit * parade-aim styleMul
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'PARADE AIM')).toBe(true);
    // next shot is normal
    rest(h.combat, enemies, 0.3);
    const normal = pressShot(h.combat, enemies, 0.05);
    expect(normal.crits).toBe(0);
    expect(enemies.calls[1].amount).toBe(50);
    // firing without a trick landing in between stays normal
    rest(h.combat, enemies, 0.3);
    const normal2 = pressShot(h.combat, enemies, 0.05);
    expect(normal2.crits).toBe(0);
  });

  it('star-round: only every sixth shot bursts for splash damage', () => {
    const h = makeCombat(
      makeRuntime(
        'star-spangler',
        { damage: 30, magazineSize: 12, fireInterval: 0.4, splashRadius: 1.8, splashDamage: 20, range: 60, critMultiplier: 2.5 },
        { special: 'star-round' },
      ),
    );
    const enemies = new FakeEnemies();
    enemies.add('main', { x: 0, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    enemies.add('side', { x: 2, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    for (let shot = 1; shot <= 5; shot++) {
      const res = pressShot(h.combat, enemies, 0.1);
      expect(res.hits).toBe(1);
      expect(res.damageDealt).toBe(30);
      rest(h.combat, enemies, 0.5);
    }
    expect(enemies.get('side').health).toBe(2000);
    expect(h.vfx.some((v) => v.type === 'explosion')).toBe(false);
    const sixth = pressShot(h.combat, enemies, 0.1);
    expect(sixth.hits).toBe(2);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'FIREWORK BURST')).toBe(true);
    const explosions = h.vfx.filter((v) => v.type === 'explosion');
    expect(explosions).toHaveLength(1);
    const sideDamage = 2000 - enemies.get('side').health;
    // distance 2.0 > radius 1.8 -> clamped to the edge falloff (50% -> 10 damage)
    expect(sideDamage).toBeCloseTo(20 * (1 - COMBAT_LIMITS.splashEdgeFalloff), 6);
    rest(h.combat, enemies, 0.5);
    // 7th shot is normal again
    const beforeExplosions = h.vfx.filter((v) => v.type === 'explosion').length;
    pressShot(h.combat, enemies, 0.1);
    expect(h.vfx.filter((v) => v.type === 'explosion')).toHaveLength(beforeExplosions);
  });

  it('fine-print: first hit per enemy gets +50% and passes armor/shield flags', () => {
    const h = makeCombat(makeRuntime('small-amendment', { damage: 100, magazineSize: 6, fireInterval: 0.1 }, { special: 'fine-print' }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -8 }, { health: 1000 });
    enemies.add('b', { x: 4, y: 0, z: -8 }, { health: 1000 });
    pressShot(h.combat, enemies, 0.05);
    rest(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.05);
    expect(enemies.calls[0].amount).toBe(150);
    expect(enemies.calls[1].amount).toBe(100);
    expect(enemies.calls[0].opts?.ignoreArmor).toBe(true);
    expect(enemies.calls[0].opts?.ignoreShield).toBe(true);
    // first hit on a new enemy also gets +50%
    rest(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.05, { aimDir: { x: 0.45, y: 0, z: -0.89 } });
    const bCall = enemies.calls.find((c) => c.id === 'b');
    expect(bCall?.amount).toBe(150);
  });

  it('audit-mark: every third shot marks the target for +25% damage taken', () => {
    const h = makeCombat(makeRuntime('capital', { damage: 24, magazineSize: 12, fireInterval: 0.05, fireMode: 'semi' }, { special: 'audit-mark' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    pressShot(h.combat, enemies, 0.05);
    rest(h.combat, enemies, 0.1);
    pressShot(h.combat, enemies, 0.05);
    expect(h.combat.getStatusHooks().some((hk) => hk.kind === 'damage-amp')).toBe(false);
    rest(h.combat, enemies, 0.1);
    pressShot(h.combat, enemies, 0.05);
    const mark = h.combat.getStatusHooks().find((hk) => hk.kind === 'damage-amp');
    expect(mark).toMatchObject({ targetId: 'e1', magnitude: 0.25, element: 'none' });
    expect(mark!.remaining).toBeGreaterThan(2.5);
  });

  it('eagle-volley: every twelfth round launches a seeking x3 eagleette', () => {
    const h = makeCombat(makeRuntime('freedom-machine', { damage: 10, fireMode: 'auto', fireInterval: 0.05, magazineSize: 20, projectileSpeed: 100, range: 60, reloadTime: 1 }, { special: 'eagle-volley' }));
    expect(h.combat.getCurrentStats()?.projectileSpeed).toBe(100);
    for (let i = 0; i < 11; i++) {
      pressShot(h.combat, null, 0.06);
    }
    // reset the scene to isolate the 12th shot
    h.combat.reset();
    for (let i = 0; i < 11; i++) {
      pressShot(h.combat, null, 0.06);
    }
    const before = h.combat.getState().projectiles;
    expect(before.every((p) => p.damage === 10)).toBe(true);
    pressShot(h.combat, null, 0.06);
    const after = h.combat.getState().projectiles;
    expect(after.some((p) => p.damage === 30)).toBe(true);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'EAGLEETTE VOLLEY')).toBe(true);
  });

  it('rail-ricochet: one bounce with the x1.25 rail bonus', () => {
    const h = makeCombat(makeRuntime('shredder', { damage: 20, magazineSize: 5, fireInterval: 0.1 }, { special: 'rail-ricochet' }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -8 }, { health: 500 });
    enemies.add('b', { x: 5, y: 0, z: -8 }, { health: 500 });
    enemies.add('c', { x: 9, y: 0, z: -8 }, { health: 500 });
    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.hits).toBe(2);
    expect(enemies.calls[0].amount).toBeCloseTo(20, 6);
    expect(enemies.calls[1].amount).toBeCloseTo(20 * 1.25 * 0.65, 6);
    expect(enemies.get('c').health).toBe(500);
  });

  it('crossing-fire: airborne shots deal +15% damage and tighten spread', () => {
    const stats: Partial<WeaponStats> = { damage: 20, fireMode: 'auto', fireInterval: 0.05, magazineSize: 10, spreadRad: 0.2, range: 40 };
    const h = makeCombat(makeRuntime('crossing', stats, { special: 'crossing-fire' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -6 }, { health: 1000, radius: 0.8 });
    pressShot(h.combat, enemies, 0.05, { player: makePlayer({ mode: 'ground', grounded: true }) });
    expect(enemies.calls[0].amount).toBe(20);
    rest(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.05, { player: makePlayer({ mode: 'air', grounded: false, speed: 8 }) });
    expect(enemies.calls[1].amount).toBeCloseTo(23, 6);
    // spread comparison at long range: airborne pellets land closer to the aim line on average
    const spreadOf = (airborne: boolean) => {
      const hs = makeCombat(makeRuntime('crossing', { ...stats, fireMode: 'scatter', pelletCount: 8, spreadRad: 0.2, damage: 1 }, { special: 'crossing-fire' }));
      pressShot(hs.combat, null, 0.05, { player: makePlayer(airborne ? { mode: 'air', grounded: false, speed: 8 } : { mode: 'ground', grounded: true }) });
      const tos = hs.vfx.filter((v) => v.type === 'tracer').map((v) => (v as Extract<CombatVfxEvent, { type: 'tracer' }>).to);
      return Math.max(...tos.map((p) => Math.hypot(p.x, p.y)));
    };
    expect(spreadOf(true)).toBeLessThan(spreadOf(false));
  });

  it('kicktail-blast, slam-dunk and full-pardon surface their on-hit / on-kill rewards', () => {
    const kb = makeCombat(makeRuntime('boom-board', { damage: 13, fireMode: 'scatter', pelletCount: 1, spreadRad: 0, magazineSize: 5, fireInterval: 0.2, knockback: 8 }, { special: 'kicktail-blast' }));
    const ke = new FakeEnemies();
    ke.add('near', { x: 0, y: 0, z: -4 }, { health: 500 });
    const kbRes = pressShot(kb.combat, ke, 0.05);
    expect(kbRes.speedBoost).toBeGreaterThan(0);
    expect(kb.combat.getStatusHooks().some((hk) => hk.kind === 'knockback' && hk.magnitude >= 8 * 1.5 * 1.5 - 1e-6)).toBe(true);
    expect(kb.vfx.some((v) => v.type === 'special' && v.label === 'KICKTAIL BLAST')).toBe(true);

    const slam = makeCombat(makeRuntime('uncle-slam', { damage: 22, magazineSize: 4, fireInterval: 0.2, stylePerHit: 4 }, { special: 'slam-dunk' }));
    const se = new FakeEnemies();
    se.add('weak', { x: 0, y: 0, z: -8 }, { health: 10 });
    const slamRes = pressShot(slam.combat, se, 0.05);
    expect(slamRes.kills).toBe(1);
    // style: killBonus = 4*1.5 + 10 flat = 16; total (4 + 16) * 1 = 20
    expect(slamRes.styleGain).toBeCloseTo(20, 6);

    const pardon = makeCombat(makeRuntime('presidential-pardon', { damage: 100, fireMode: 'charge', chargeTime: 0.2, magazineSize: 3, fireInterval: 0.5, reloadTime: 2 }, { special: 'full-pardon' }));
    const pe = new FakeEnemies();
    pe.add('weak', { x: 0, y: 0, z: -8 }, { health: 50 });
    pe.add('other', { x: 6, y: 0, z: -8 }, { health: 500 });
    const p1 = doStep(pardon.combat, pe, { firePressed: true }, 0.05); // tap shot kills weak
    expect(p1.kills).toBe(1);
    expect(p1.invulnGranted).toBeCloseTo(1.5, 6);
    expect(p1.ammo).toBe(3); // consumed 1 then refunded 1
    expect(pardon.vfx.some((v) => v.type === 'special' && v.label === 'FULL PARDON')).toBe(true);
  });

  it('compound-interest: stacking +8% damage per hit on the same target up to 5 stacks', () => {
    const h = makeCombat(makeRuntime('debt', { damage: 50, magazineSize: 12, fireInterval: 0.05 }, { special: 'compound-interest' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 2000 });
    enemies.add('e2', { x: 6, y: 0, z: -8 }, { health: 2000 });
    for (let i = 0; i < 6; i++) {
      pressShot(h.combat, enemies, 0.1);
      rest(h.combat, enemies, 0.05);
    }
    const amounts = enemies.calls.map((c) => round(c.amount, 6));
    expect(amounts).toEqual([50, 54, 58, 62, 66, 70]);
    // stacks expire after 1.5 s -> damage resets
    advance(h.combat, enemies, 1.8);
    pressShot(h.combat, enemies, 0.1);
    expect(round(enemies.calls[6].amount, 6)).toBe(50);
    // other target starts unstacked
    rest(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.1, { aimDir: { x: 0.6, y: 0, z: -0.8 } });
    const e2Call = enemies.calls.find((c) => c.id === 'e2');
    expect(round(e2Call!.amount, 6)).toBe(50);
  });

  it('overtime doubles damage against marked targets', () => {
    const mark = makeRuntime('west', { damage: 10, magazineSize: 5, fireInterval: 0.1, reloadTime: 1 }, { special: 'westward-line' });
    const ot = makeRuntime('ot', { damage: 20, magazineSize: 5, fireInterval: 0.1, reloadTime: 1 }, { special: 'overtime' });
    const h = makeCombat([mark, ot]);
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    pressShot(h.combat, enemies, 0.05);
    expect(enemies.calls[0].amount).toBe(10);
    expect(h.combat.getStatusHooks().some((hk) => hk.kind === 'damage-amp' && hk.targetId === 'e1')).toBe(true);
    expect(h.combat.getStatusHooks().some((hk) => hk.kind === 'slow' && hk.targetId === 'e1')).toBe(true);
    expect(h.combat.equipWeapon('ot')).toBe(true);
    rest(h.combat, enemies, 0.5);
    pressShot(h.combat, enemies, 0.05);
    expect(enemies.calls[1].amount).toBe(40);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'OVERTIME')).toBe(true);
  });

  it('talon-mark: fully charged shots mark targets and kills ricochet', () => {
    const h = makeCombat(makeRuntime('eagle-eye', { damage: 210, fireMode: 'charge', chargeTime: 0.5, magazineSize: 4, fireInterval: 0.5, reloadTime: 2 }, { special: 'talon-mark' }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -8 }, { health: 100 });
    enemies.add('b', { x: 4, y: 0, z: -8 }, { health: 500 });
    for (let i = 0; i < 6; i++) doStep(h.combat, enemies, { fireHeld: true }, 0.1);
    const release = doStep(h.combat, enemies, { fireHeld: false }, 0.05);
    expect(release.kills).toBe(1);
    expect(enemies.calls[0].id).toBe('a');
    expect(enemies.calls[0].amount).toBeCloseTo(210 * 2.2, 6); // full charge 2.2x, no crit built in
    // ricochet on kill to b
    const bCall = enemies.calls.find((c) => c.id === 'b');
    expect(bCall).toBeDefined();
    expect(bCall!.amount).toBeGreaterThan(0);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'TALON MARK')).toBe(true);
    expect(h.combat.getStatusHooks().some((hk) => hk.kind === 'damage-amp' && hk.targetId === 'a')).toBe(true);
  });

  it('grand-finale: eliminations launch seven firework bursts that ignite neighbors', () => {
    const h = makeCombat(makeRuntime('fourth-of-july', { damage: 16, fireMode: 'semi', magazineSize: 5, fireInterval: 0.5, splashRadius: 1.8, splashDamage: 26, element: 'fire', range: 30, reloadTime: 1 }, { special: 'grand-finale' }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -8 }, { health: 10, radius: 0.5 });
    enemies.add('b', { x: 2, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    const res = pressShot(h.combat, enemies, 0.05);
    expect(res.kills).toBe(1);
    const finaleExplosions = h.vfx.filter((v) => v.type === 'explosion' && v.source === 'grand-finale');
    expect(finaleExplosions).toHaveLength(7);
    expect(finaleExplosions.every((e) => (e as Extract<CombatVfxEvent, { type: 'explosion' }>).element === 'fire')).toBe(true);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'GRAND FINALE')).toBe(true);
    expect(enemies.get('b').health).toBeLessThan(2000);
    expect(h.combat.getStatusHooks().some((hk) => hk.kind === 'burn' && hk.targetId === 'b')).toBe(true);
  });

  it('air-support: every eighth consecutive hit calls an eagle strike', () => {
    const h = makeCombat(makeRuntime('eagle-one', { damage: 10, magazineSize: 12, fireInterval: 0.05, critMultiplier: 2 }, { special: 'air-support' }));
    const enemies = new FakeEnemies();
    enemies.add('a', { x: 0, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    enemies.add('b', { x: 1.4, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    let eighth: CombatStepResult | null = null;
    for (let i = 1; i <= 8; i++) {
      const res = pressShot(h.combat, enemies, 0.1);
      rest(h.combat, enemies, 0.05);
      if (i === 8) eighth = res;
    }
    expect(eighth).not.toBeNull();
    expect(eighth!.hits).toBe(3); // direct + eagle strike on a + splash on b
    expect(enemies.calls.filter((c) => c.id === 'a').map((c) => c.amount)).toEqual([10, 10, 10, 10, 10, 10, 10, 10, 25]);
    expect(enemies.calls.some((c) => c.id === 'b' && c.opts?.splash)).toBe(true);
    expect(h.toasts).toContain('EAGLE STRIKE');
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'EAGLE STRIKE')).toBe(true);
    // 9th hit starts a new streak (no strike)
    const ninth = pressShot(h.combat, enemies, 0.1);
    expect(ninth.hits).toBe(1);
  });

  it('chain-clause, circuit-breaker and rolling-thunder chain shocks', () => {
    const clause = makeCombat(makeRuntime('constitutional-crisis', { damage: 50, element: 'shock', magazineSize: 5, fireInterval: 0.1 }, { special: 'chain-clause' }));
    const e1 = new FakeEnemies();
    e1.add('a', { x: 0, y: 0, z: -8 }, { health: 500 });
    e1.add('b', { x: 3, y: 0, z: -8 }, { health: 500 });
    e1.add('c', { x: 6, y: 0, z: -8 }, { health: 500 });
    pressShot(clause.combat, e1, 0.05);
    expect(e1.calls.map((c) => round(c.amount, 6))).toEqual([50, 25]);
    expect(e1.get('c').health).toBe(500);

    const breaker = makeCombat(makeRuntime('liberty-circuit', { damage: 50, element: 'shock', magazineSize: 5, fireInterval: 0.1, splashRadius: 1.6, splashDamage: 20 }, { special: 'circuit-breaker' }));
    const e2 = new FakeEnemies();
    e2.add('a', { x: 0, y: 0, z: -8 }, { health: 10, radius: 0.5 });
    e2.add('b', { x: 3, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e2.add('c', { x: 6, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e2.add('d', { x: 20, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    const res = pressShot(breaker.combat, e2, 0.05);
    expect(res.kills).toBe(1);
    expect(e2.get('b').health).toBeLessThan(5000);
    expect(e2.get('c').health).toBeLessThan(5000);
    expect(e2.get('d').health).toBe(5000);
    expect(breaker.vfx.some((v) => v.type === 'special' && v.label === 'CIRCUIT BREAKER')).toBe(true);

    const thunder = makeCombat(makeRuntime('thunder-truck', { damage: 30, fireMode: 'charge', chargeTime: 0.2, magazineSize: 5, fireInterval: 0.3, element: 'shock', reloadTime: 2 }, { special: 'rolling-thunder' }));
    const e3 = new FakeEnemies();
    e3.add('a', { x: 0, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e3.add('b', { x: 2, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e3.add('c', { x: 4, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e3.add('d', { x: 6, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e3.add('e', { x: 8, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    e3.add('f', { x: 10, y: 0, z: -8 }, { health: 5000, radius: 0.5 });
    for (let i = 0; i < 4; i++) doStep(thunder.combat, e3, { fireHeld: true }, 0.1);
    const rel = doStep(thunder.combat, e3, { fireHeld: false }, 0.05);
    expect(rel.hits).toBe(5); // a direct + 4 chained (full charge power 2.2 -> 66 direct)
    expect(e3.calls.map((c) => round(c.amount, 4))).toEqual([
      round(30 * 2.2, 4),
      round(30 * 2.2 * 0.45, 4),
      round(30 * 2.2 * 0.45 * 0.6, 4),
      round(30 * 2.2 * 0.45 * 0.6 * 0.6, 4),
      round(30 * 2.2 * 0.45 * 0.6 * 0.6 * 0.6, 4),
    ]);
    expect(e3.get('f').health).toBe(5000);
    const stun = thunder.combat.getStatusHooks().find((hk) => hk.kind === 'slow' && hk.element === 'shock' && hk.targetId === 'a');
    expect(stun).toMatchObject({ magnitude: 0.25 });
    expect(stun!.remaining).toBeGreaterThan(0.9);
  });

  it('spend-spiral ramps fire rate while the trigger is held', () => {
    const h = makeCombat(makeRuntime('national-deficit', { damage: 5, fireMode: 'auto', fireInterval: 0.2, magazineSize: 200, reloadTime: 4 }, { special: 'spend-spiral' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 5000 });
    const dt = 1 / 60;
    const shotSteps: number[] = [];
    let prevShots = 0;
    for (let i = 0; i < 420; i++) {
      const res = doStep(h.combat, enemies, { fireHeld: true }, dt);
      if (res.shotsFired > 0) shotSteps.push(i);
      prevShots = res.shotsFired;
    }
    void prevShots;
    const early = shotSteps.filter((s) => s < 120).length; // first 2 s
    const late = shotSteps.filter((s) => s >= 300).length; // 5-7 s (ramped)
    expect(late).toBeGreaterThan(early);
    // cooldown after a ramped shot is shorter than the base 0.2 s
    expect(h.combat.getState().cooldown).toBeLessThan(0.2);
  });

  it('stimulus-package: rockets split into three bomblets on impact', () => {
    const h = makeCombat(makeRuntime('big-government', { damage: 60, fireMode: 'lob', projectileSpeed: 20, splashRadius: 3, splashDamage: 40, magazineSize: 4, fireInterval: 0.9, range: 60, reloadTime: 2 }, { special: 'stimulus-package' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0.5, y: 0, z: -10 }, { health: 2000, radius: 0.4 });
    const target = { x: 0, y: 0, z: -10 };
    pressShot(h.combat, enemies, 0.01, { targetPoint: target });
    let sawThree = false;
    for (let i = 0; i < 130; i++) {
      doStep(h.combat, enemies, {}, 0.02, { targetPoint: target });
      if (h.combat.getState().projectileCount === 3) sawThree = true;
    }
    expect(sawThree).toBe(true);
    expect(h.vfx.some((v) => v.type === 'special' && v.label === 'STIMULUS BOMBLETS')).toBe(true);
    // main explosion + 3 bomblets
    const explosions = h.vfx.filter((v) => v.type === 'explosion');
    expect(explosions.length).toBeGreaterThanOrEqual(4);
    expect(2000 - enemies.get('e1').health).toBeGreaterThan(40);
  });

  it('talk-forever: never reloads while firing and moving; reloads when stationary', () => {
    const stats: Partial<WeaponStats> = { damage: 5, fireMode: 'continuous', fireInterval: 0.1, magazineSize: 2, reloadTime: 0.8, range: 20 };
    const moving = makePlayer({ speed: 8, mode: 'ground', grounded: true });
    const still = makePlayer({ speed: 0, mode: 'ground', grounded: true });
    const h = makeCombat(makeRuntime('filibuster', stats, { special: 'talk-forever' }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -5 }, { health: 5000 });
    for (let i = 0; i < 8; i++) doStep(h.combat, enemies, { fireHeld: true }, 0.1, { player: moving });
    expect(h.combat.getState().reloading).toBe(false);

    const h2 = makeCombat(makeRuntime('filibuster', stats, { special: 'talk-forever' }));
    const enemies2 = new FakeEnemies();
    enemies2.add('e1', { x: 0, y: 0, z: -5 }, { health: 5000 });
    let reloaded = false;
    for (let i = 0; i < 8; i++) {
      doStep(h2.combat, enemies2, { fireHeld: true }, 0.1, { player: still });
      if (h2.combat.getState().reloading) reloaded = true;
    }
    expect(reloaded).toBe(true);
  });

  it('scorch, deep-freeze and toxic-affair apply their elemental behaviors', () => {
    // scorch spreads fire on elimination
    const scorch = makeCombat(makeRuntime('heatwave', { damage: 20, element: 'fire', magazineSize: 5, fireInterval: 0.1 }, { special: 'scorch' }));
    const se = new FakeEnemies();
    se.add('a', { x: 0, y: 0, z: -8 }, { health: 15, radius: 0.5 });
    se.add('b', { x: 1.5, y: 0, z: -8 }, { health: 500, radius: 0.5 });
    const sres = pressShot(scorch.combat, se, 0.05);
    expect(sres.kills).toBe(1);
    expect(scorch.vfx.some((v) => v.type === 'special' && v.label === 'SCORCH SPREAD')).toBe(true);
    expect(se.get('b').health).toBeLessThan(500);
    expect(scorch.combat.getStatusHooks().some((hk) => hk.kind === 'burn' && hk.targetId === 'b' && hk.element === 'fire')).toBe(true);

    // deep-freeze: slow hook + shatter bonus on later hits
    const freeze = makeCombat(makeRuntime('frostbite', { damage: 40, element: 'ice', magazineSize: 5, fireInterval: 0.1 }, { special: 'deep-freeze' }));
    const fe = new FakeEnemies();
    fe.add('a', { x: 0, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    pressShot(freeze.combat, fe, 0.1);
    rest(freeze.combat, fe, 0.1);
    pressShot(freeze.combat, fe, 0.1);
    expect(fe.calls[0].amount).toBeCloseTo(40, 6);
    expect(fe.calls[1].amount).toBeCloseTo(40 * 1.3, 6);
    const slow = freeze.combat.getStatusHooks().find((hk) => hk.kind === 'slow' && hk.targetId === 'a')!;
    expect(slow.magnitude).toBeCloseTo(0.4, 6);

    // toxic-affair: 5th stack detonates in a confetti blast
    const toxic = makeCombat(makeRuntime('chemical-romance', { damage: 10, element: 'toxic', magazineSize: 10, fireInterval: 0.05 }, { special: 'toxic-affair' }));
    const te = new FakeEnemies();
    te.add('a', { x: 0, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    te.add('b', { x: 1.6, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    for (let i = 0; i < 4; i++) {
      pressShot(toxic.combat, te, 0.1);
      rest(toxic.combat, te, 0.05);
    }
    expect(toxic.vfx.some((v) => v.type === 'special' && v.label === 'CONFETTI DETONATION')).toBe(false);
    rest(toxic.combat, te, 0.1);
    pressShot(toxic.combat, te, 0.1);
    expect(toxic.vfx.some((v) => v.type === 'special' && v.label === 'CONFETTI DETONATION')).toBe(true);
    expect(te.get('b').health).toBeLessThan(1000);
  });

  it('zero-g-well, wallet-friendly money-printer, superposition and fiscal-cannon work end to end', () => {
    // zero-g-well: 35% crush damage within 6.5 m
    const zg = makeCombat(makeRuntime('gravity-violation', { damage: 100, element: 'gravity', magazineSize: 3, fireInterval: 0.2, styleCost: 1, range: 60 }, { special: 'zero-g-well' }));
    const ze = new FakeEnemies();
    ze.add('a', { x: 0, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    ze.add('b', { x: 4, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    ze.add('c', { x: 12, y: 0, z: -8 }, { health: 1000, radius: 0.5 });
    pressShot(zg.combat, ze, 0.05);
    expect(ze.calls.map((c) => round(c.amount, 6))).toEqual([100, 35]);
    const pull = zg.combat.getStatusHooks().find((hk) => hk.kind === 'gravity-pull')!;
    expect(pull.secondary).toBeCloseTo(6.5, 6);
    expect(zg.vfx.some((v) => v.type === 'special' && v.label === 'GRAVITY WELL')).toBe(true);

    // superposition: two hitscan copies + kickflip reloads 25%
    const sup = makeCombat(makeRuntime('quantum-kickflip', { damage: 40, fireMode: 'charge', chargeTime: 0.2, magazineSize: 8, fireInterval: 0.3, reloadTime: 1.5, range: 60 }, { special: 'superposition' }));
    const qe = new FakeEnemies();
    qe.add('a', { x: 0, y: 0, z: -8 }, { health: 2000, radius: 0.5 });
    for (let i = 0; i < 4; i++) {
      doStep(sup.combat, qe, { firePressed: true, fireHeld: false }, 0.4);
    }
    expect(qe.calls.length).toBe(8); // 2 per shot
    expect(qe.calls[0].amount).toBeCloseTo(40 * (0.5 + 1.7 * 0.12), 6);
    expect(qe.calls[1].amount).toBeCloseTo(qe.calls[0].amount * 0.72, 6);
    expect(sup.combat.getState().ammo).toBe(4);
    sup.combat.onKickflipLanded();
    expect(sup.combat.getState().ammo).toBe(6); // ceil(8 * 0.25) = 2
    sup.combat.onKickflipLanded();
    expect(sup.combat.getState().ammo).toBe(8);

    // fiscal-cannon: full charge pierces everything and marks
    const fiscal = makeCombat(makeRuntime('the-entire-gdp', { damage: 300, fireMode: 'charge', chargeTime: 0.4, magazineSize: 1, fireInterval: 1, reloadTime: 2, range: 200, splashRadius: 0, pierce: 0, critMultiplier: 4.5, element: 'freedom' }, { special: 'fiscal-cannon' }));
    const fe = new FakeEnemies();
    fe.add('a', { x: 0, y: 0, z: -6 }, { health: 10000, radius: 0.5 });
    fe.add('b', { x: 0, y: 0, z: -10 }, { health: 10000, radius: 0.5 });
    fe.add('c', { x: 0, y: 0, z: -14 }, { health: 10000, radius: 0.5 });
    for (let i = 0; i < 6; i++) doStep(fiscal.combat, fe, { fireHeld: true }, 0.1);
    const fRel = doStep(fiscal.combat, fe, { fireHeld: false }, 0.05);
    expect(fRel.hits).toBe(3);
    expect(fRel.ammo).toBe(0);
    const markHook = fiscal.combat.getStatusHooks().find((hk) => hk.kind === 'damage-amp' && hk.targetId === 'a')!;
    expect(markHook.magnitude).toBeCloseTo(0.35, 6);
  });

  it('money-printer: ammo is free at >=50% style and every 100th round launches a golden grenade', () => {
    let styleFrac = 0.8;
    const mk = () => makeRuntime('federal-reserve', { damage: 10, fireMode: 'continuous', fireInterval: 0.1, magazineSize: 5, reloadTime: 0.5, styleCost: 2, range: 30 }, { special: 'money-printer' });
    const free = makeCombat(mk(), { getStyleFraction: () => styleFrac });
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -6 }, { health: 100000, radius: 0.6 });
    let cost = 0;
    for (let i = 0; i < 10; i++) cost += doStep(free.combat, enemies, { fireHeld: true }, 0.05).styleCost;
    expect(cost).toBe(0);
    expect(free.combat.getState().ammo).toBe(5);

    // below 50%: ammo and style are consumed
    styleFrac = 0.3;
    const paid = makeCombat(mk(), { getStyleFraction: () => styleFrac });
    const enemies2 = new FakeEnemies();
    enemies2.add('e1', { x: 0, y: 0, z: -6 }, { health: 100000, radius: 0.6 });
    let paidCost = 0;
    for (let i = 0; i < 10; i++) paidCost += doStep(paid.combat, enemies2, { fireHeld: true }, 0.05).styleCost;
    expect(paidCost).toBeGreaterThan(0);
    expect(paid.combat.getState().ammo).toBe(1); // 0.5 s * 8 rounds/s = 4 used

    // golden bullion on the 100th tick (10 s at 2 ticks/s)
    styleFrac = 0.8;
    const gold = makeCombat(mk(), { getStyleFraction: () => styleFrac });
    const noEnemies = new FakeEnemies();
    for (let i = 0; i < 200; i++) doStep(gold.combat, noEnemies, { fireHeld: true }, 0.05);
    const state = gold.combat.getState();
    expect(state.ammo).toBe(5);
    expect(state.projectileCount).toBe(1);
    expect(state.projectiles[0].damage).toBeCloseTo(80, 6);
    expect(state.projectiles[0].splashRadius).toBe(4);
    expect(state.projectiles[0].element).toBe('freedom');
    expect(gold.toasts).toContain('GOLDEN BULLION');
    expect(gold.vfx.some((v) => v.type === 'special' && v.label === 'GOLDEN BULLION')).toBe(true);
  });

  it('supreme-law, eagle-swarm, liberty-stream, applause-break and withholding behave as specified', () => {
    // supreme-law: full charge pierces 4 targets, requests slow-mo
    const law = makeCombat(makeRuntime('the-constitution', { damage: 100, fireMode: 'charge', chargeTime: 0.5, magazineSize: 3, fireInterval: 1, reloadTime: 2, range: 100, pierce: 0, critMultiplier: 2 }, { special: 'supreme-law' }));
    const le = new FakeEnemies();
    for (let i = 0; i < 4; i++) le.add(`e${i}`, { x: 0, y: 0, z: -6 - i * 4 }, { health: 5000, radius: 0.5 });
    for (let i = 0; i < 6; i++) doStep(law.combat, le, { fireHeld: true }, 0.1);
    const lawRel = doStep(law.combat, le, { fireHeld: false }, 0.05);
    expect(lawRel.hits).toBe(4);
    expect(lawRel.timeSlowSeconds).toBeCloseTo(1.5, 6);
    expect(le.calls[0].amount).toBeCloseTo(220, 6);

    // eagle-swarm: projectile swoops back for a second pass
    const swarm = makeCombat(makeRuntime('bald-eagle-9000', { damage: 30, fireMode: 'semi', magazineSize: 3, fireInterval: 0.3, projectileSpeed: 100, range: 120, reloadTime: 2, pierce: 0 }, { special: 'eagle-swarm' }));
    const se = new FakeEnemies();
    se.add('a', { x: 0, y: 0, z: -8 }, { health: 2000, radius: 0.8 });
    pressShot(swarm.combat, se, 0.01);
    for (let i = 0; i < 200; i++) doStep(swarm.combat, se, {}, 0.01);
    expect(se.calls.filter((c) => c.id === 'a').map((c) => c.amount)).toEqual([30, 30]);
    expect(swarm.combat.getState().hits).toBe(2);

    // liberty-stream: cycles bullet -> firework -> apple pie (+5 heal)
    const stream = makeCombat(makeRuntime('freedom-dispenser', { damage: 18, fireMode: 'continuous', fireInterval: 0.1, magazineSize: 100, reloadTime: 2, projectileSpeed: 180, range: 40, splashRadius: 2.2, splashDamage: 40, element: 'freedom', styleCost: 3 }, { special: 'liberty-stream' }));
    const we = new FakeEnemies();
    we.add('a', { x: 0, y: 0, z: -6 }, { health: 100000, radius: 0.8 });
    we.add('b', { x: 2, y: 0, z: -6 }, { health: 100000, radius: 0.5 });
    let heal = 0;
    for (let i = 0; i < 12; i++) heal += doStep(stream.combat, we, { fireHeld: true }, 0.05).healGranted;
    expect(heal).toBe(10); // 6 ticks in 0.6 s; ticks 3 and 6 are apple pies (+5 each)
    expect(stream.vfx.some((v) => v.type === 'special' && v.label === 'LIBERTY FIREWORK')).toBe(true);
    expect(stream.vfx.some((v) => v.type === 'special' && v.label === 'APPLE PIE +5 HP')).toBe(true);
    expect(stream.vfx.some((v) => v.type === 'explosion' && v.source === 'liberty-firework')).toBe(true);

    // applause-break: aim-assist cone hits the enemy under the crosshair, chains to neighbors
    const applause = makeCombat(makeRuntime('state-of-the-union', { damage: 20, fireMode: 'beam', fireInterval: 0.1, magazineSize: 10, reloadTime: 2, range: 60, pierce: 4, splashRadius: 1, splashDamage: 5, element: 'freedom' }, { special: 'applause-break' }));
    const ae = new FakeEnemies();
    ae.add('near', { x: 0.6, y: 0, z: -15 }, { health: 1000, radius: 0.5 });
    ae.add('buddy', { x: 3.6, y: 0, z: -15 }, { health: 1000, radius: 0.5 });
    const apRes = pressShot(applause.combat, ae, 0.05);
    expect(apRes.hits).toBeGreaterThanOrEqual(2);
    expect(ae.get('near').health).toBeLessThan(1000);
    expect(ae.get('buddy').health).toBeLessThan(1000);
    const beamEv = applause.vfx.find((v) => v.type === 'beam') as Extract<CombatVfxEvent, { type: 'beam' }>;
    expect(beamEv.hit).toBe(true);

    const applauseMiss = makeCombat(makeRuntime('state-of-the-union', { damage: 20, fireMode: 'beam', fireInterval: 0.1, magazineSize: 10, reloadTime: 2, range: 60, pierce: 4, splashRadius: 1, splashDamage: 5, element: 'freedom' }, { special: 'applause-break' }));
    const ame = new FakeEnemies();
    ame.add('off', { x: 2.2, y: 0, z: -15 }, { health: 1000, radius: 0.5 });
    pressShot(applauseMiss.combat, ame, 0.05);
    expect(ame.get('off').health).toBe(1000);

    // withholding: 20th round refunded as 3-round tracer burst
    const tax = makeCombat(makeRuntime('taxpayer', { damage: 20, fireMode: 'semi', fireInterval: 0.05, magazineSize: 25, reloadTime: 1, range: 50 }, { special: 'withholding' }));
    const te = new FakeEnemies();
    te.add('a', { x: 0, y: 0, z: -10 }, { health: 100000, radius: 0.5 });
    let twentieth: CombatStepResult | null = null;
    for (let i = 1; i <= 20; i++) {
      const r = pressShot(tax.combat, te, 0.1);
      rest(tax.combat, te, 0.05);
      if (i === 20) twentieth = r;
    }
    expect(twentieth!.hits).toBe(4);
    expect(twentieth!.pelletsFired).toBe(4);
    expect(tax.toasts).toContain('TAX REFUND');
    expect(tax.vfx.some((v) => v.type === 'special' && v.label === 'WITHHOLDING REFUND')).toBe(true);
    expect(te.calls.map((c) => round(c.amount, 6)).slice(19)).toEqual([20, 14, 14, 14]);
    expect(round(te.calls.reduce((s, c) => s + c.amount, 0), 6)).toBe(19 * 20 + 20 + 42);
  });

  it('quick-draw grants a temporary +20% fire-rate buff after switching', () => {
    const a = makeRuntime('a', { damage: 10, fireInterval: 0.2, magazineSize: 10 });
    const b = makeRuntime('pocket-patriot', { damage: 20, fireInterval: 0.2, magazineSize: 10 }, { special: 'quick-draw' });
    const h = makeCombat([a, b]);
    expect(h.combat.cycleWeapon(1)?.weaponId).toBe('pocket-patriot');
    pressShot(h.combat, null, 0.01);
    const buffedCooldown = h.combat.getState().cooldown;
    expect(buffedCooldown).toBeCloseTo(0.2 * 0.93 * 0.8, 6);
    advance(h.combat, null, 2.0); // buff expires
    pressShot(h.combat, null, 0.01);
    const normalCooldown = h.combat.getState().cooldown;
    expect(normalCooldown).toBeCloseTo(0.2 * 0.93, 6);
    expect(normalCooldown).toBeGreaterThan(buffedCooldown);
  });

  it('addCharge on non-charge weapons banks bonus damage for the next shot', () => {
    const h = makeCombat(makeRuntime('pistol', { damage: 20, magazineSize: 5, fireInterval: 0.1 }));
    const enemies = new FakeEnemies();
    enemies.add('e1', { x: 0, y: 0, z: -8 }, { health: 1000 });
    expect(h.combat.addCharge(0.05)).toBeCloseTo(0.05, 6);
    expect(h.combat.getHudState()!.charge).toBeCloseTo(0.05, 6);
    expect(h.combat.addCharge(0.5)).toBeCloseTo(0.5, 6);
    expect(h.combat.addCharge(5)).toBeCloseTo(0.45, 6); // caps at 1
    expect(h.combat.chargeWeapon(1)).toBe(0);
    expect(h.combat.addCharge(-1)).toBe(0);
    pressShot(h.combat, enemies, 0.05);
    expect(enemies.calls[0].amount).toBeCloseTo(20 * 1.4, 6);
    expect(h.combat.getState().ammo).toBe(4); // charge doesn't touch ammo
    rest(h.combat, enemies, 0.2);
    pressShot(h.combat, enemies, 0.05);
    expect(enemies.calls[1].amount).toBeCloseTo(20, 6);
  });

  it('catalog runtime integration: every catalog special fires without throwing and with finite stats', () => {
    const specials = [
      'parade-aim', 'quick-draw', 'star-round', 'fine-print', 'eagle-volley', 'rail-ricochet',
      'crossing-fire', 'audit-mark', 'kicktail-blast', 'slam-dunk', 'compound-interest', 'grand-finale',
      'air-support', 'chain-clause', 'circuit-breaker', 'westward-line', 'overtime', 'talon-mark',
      'full-pardon', 'applause-break', 'withholding', 'spend-spiral', 'stimulus-package', 'talk-forever',
      'scorch', 'deep-freeze', 'rolling-thunder', 'toxic-affair', 'zero-g-well', 'time-slow', 'superposition',
      'money-printer', 'supreme-law', 'eagle-swarm', 'liberty-stream', 'fiscal-cannon',
    ];
    const modes: WeaponFireMode[] = ['semi', 'auto', 'burst', 'charge', 'beam', 'scatter', 'continuous', 'lob'];
    let idx = 0;
    for (const special of specials) {
      const fireMode = modes[idx % modes.length];
      idx++;
      const stats: Partial<WeaponStats> = {
        damage: 20,
        fireMode,
        fireInterval: 0.1,
        magazineSize: 12,
        reloadTime: 0.5,
        chargeTime: 0.2,
        projectileSpeed: fireMode === 'lob' ? 18 : 50,
        range: 50,
        splashRadius: 1.5,
        splashDamage: 10,
        element: 'none',
        pelletCount: fireMode === 'scatter' ? 3 : 1,
        stylePerHit: 1,
      };
      const h = makeCombat(makeRuntime(`w-${special}`, stats, { special }));
      const enemies = new FakeEnemies();
      enemies.add('a', { x: 0, y: 0, z: -9 }, { health: 5000, radius: 0.6 });
      enemies.add('b', { x: 2, y: 0, z: -9 }, { health: 5000, radius: 0.6 });
      let dealt = 0;
      for (let i = 0; i < 120; i++) {
        const f = input({
          fireHeld: i % 20 < 10,
          firePressed: i % 20 === 0,
        });
        const res = h.combat.step(1 / 30, f, {
          player: makePlayer({ mode: i % 15 < 5 ? 'air' : 'ground', grounded: i % 15 >= 5, speed: 6 }),
          origin: { x: 0, y: 1.6, z: 0 },
          aimDir: { x: 0, y: -1.6 / 9, z: -1 },
          targetPoint: { x: 0, y: 0, z: -9 },
          enemies,
        });
        dealt += res.damageDealt;
        expect(Number.isFinite(res.damageDealt)).toBe(true);
        expect(Number.isFinite(res.ammo)).toBe(true);
        expect(res.ammo).toBeGreaterThanOrEqual(0);
        expect(res.ammo).toBeLessThanOrEqual(h.combat.getHudState()!.magazineSize);
        expect(Number.isFinite(res.styleGain)).toBe(true);
        expect(Number.isFinite(res.healGranted)).toBe(true);
        expect(Number.isFinite(res.speedBoost)).toBe(true);
        expect(Number.isFinite(res.timeSlowSeconds)).toBe(true);
      }
      expect(dealt).toBeGreaterThan(0);
      const st = h.combat.getState();
      expect(Number.isFinite(st.damageDealt)).toBe(true);
      expect(Number.isFinite(st.cooldown)).toBe(true);
      expect(st.projectileCount).toBeLessThanOrEqual(COMBAT_LIMITS.maxProjectiles);
    }
  });
});

// ---------------------------------------------------------------------------
// MODES
// ---------------------------------------------------------------------------

describe('Operation modes', () => {
  it('defines all six modes with names, taglines, descriptions, icons and bullets', () => {
    expect(OPERATION_MODES).toHaveLength(6);
    const ids: OperationModeId[] = ['free', 'campaign', 'freedom-run', 'last-board-standing', 'trick-or-die', 'sandbox'];
    expect(OPERATION_MODES.map((m) => m.id)).toEqual(ids);
    expect(new Set(OPERATION_MODES.map((m) => m.id)).size).toBe(6);
    for (const mode of OPERATION_MODES) {
      expect(mode.name.length).toBeGreaterThan(2);
      expect(mode.tagline.length).toBeGreaterThan(4);
      expect(mode.description.length).toBeGreaterThan(20);
      expect(mode.icon.length).toBeGreaterThan(0);
      expect(mode.bullets.length).toBeGreaterThanOrEqual(2);
      expect(mode.bullets.every((b) => typeof b === 'string' && b.length > 3)).toBe(true);
      expect(typeof mode.combat).toBe('boolean');
      expect(getModeDefinition(mode.id)).toBe(mode);
    }
    expect(getModeDefinition('free').combat).toBe(false);
    expect(getModeDefinition('campaign').combat).toBe(true);
    expect(getModeDefinition('last-board-standing').combat).toBe(true);
    expect(getModeDefinition('sandbox').combat).toBe(true);
    expect(getModeDefinition('trick-or-die').combat).toBe(false);
    expect(getModeDefinition('nope' as OperationModeId).id).toBe('free');
    expect(new Set(OPERATION_MODES.map((m) => m.name)).size).toBe(6);
  });

  it('Trick-or-Die rules config is frozen and sensible', () => {
    expect(Object.isFrozen(TRICK_OR_DIE)).toBe(true);
    expect(TRICK_OR_DIE.minSpeed).toBe(1.2);
    expect(TRICK_OR_DIE.drainPerSec).toBeGreaterThan(0);
    expect(TRICK_OR_DIE.healthDrainPerSec).toBeGreaterThan(0);
    expect(TRICK_OR_DIE.flowEnergyPerSec).toBeGreaterThan(0);
    expect(TRICK_OR_DIE.flowEnergyPerSec).toBeLessThan(1);
    expect(TRICK_OR_DIE.grindEnergyPerSec).toBeGreaterThan(TRICK_OR_DIE.flowEnergyPerSec);
    expect(TRICK_OR_DIE.manualEnergyPerSec).toBeGreaterThan(TRICK_OR_DIE.flowEnergyPerSec);
    expect(TRICK_OR_DIE.styleGainMul).toBeGreaterThan(1);
    expect(TRICK_OR_DIE.scoreMul).toBeGreaterThan(1);
  });
});

describe('Freedom Run — procedural course generator', () => {
  it('difficultyForDistance maps metres to 0..1 monotonically', () => {
    expect(difficultyForDistance(0)).toBe(0);
    expect(difficultyForDistance(1500)).toBeCloseTo(0.5, 6);
    expect(difficultyForDistance(3000)).toBe(1);
    expect(difficultyForDistance(99999)).toBe(1);
    expect(difficultyForDistance(-50)).toBe(0);
    expect(difficultyForDistance(NaN)).toBe(0);
    expect(difficultyForDistance(500)).toBeLessThan(difficultyForDistance(2000));
  });

  it('same seed + difficulty is deterministic; different seeds differ', () => {
    const a = generateFreedomCourse(12345, 0.4);
    const b = generateFreedomCourse(12345, 0.4);
    expect(a).toEqual(b);
    expect(a.seed).toBe(12345);
    expect(a.difficulty).toBe(0.4);
    expect(a.segments).toHaveLength(FREEDOM_SEGMENT_COUNT);
    const c = generateFreedomCourse(54321, 0.4);
    expect(c).not.toEqual(a);
    const d = generateFreedomCourse(12345, 0.9);
    expect(d).not.toEqual(a);
    // fractional/negative seeds sanitize to uint32 deterministically
    const neg = generateFreedomCourse(-5, 0.4);
    expect(generateFreedomCourse(-5, 0.4)).toEqual(neg);
    expect(neg.seed).toBe(((-5) >>> 0));
  });

  it('generates continuous, reachable, validated courses across seeds and difficulties', () => {
    for (const seed of [1, 2, 7, 99, 2026]) {
      for (const difficulty of [0, 0.25, 0.5, 0.75, 1]) {
        const course = generateFreedomCourse(seed, difficulty);
        const validation = validateFreedomCourse(course);
        expect(validation.errors).toEqual([]);
        expect(validation.valid).toBe(true);
        expect(course.startZ).toBe(0);
        expect(course.endZ).toBeLessThan(0);
        expect(course.totalLength).toBeCloseTo(-course.endZ, 3);
        expect(course.segments[0].kind).toBe('cruise');
        expect(course.segments[0].startZ).toBe(0);
        expect(course.segments[0].offsetX).toBe(0);
        expect(course.segments[0].height).toBe(0);
        const kinds = new Set(course.segments.map((s) => s.kind));
        expect(kinds.size).toBeGreaterThanOrEqual(3);
        for (let i = 0; i < course.segments.length; i++) {
          const seg = course.segments[i];
          expect(seg.index).toBe(i);
          expect(seg.endZ).toBeLessThan(seg.startZ);
          expect(seg.width).toBeGreaterThanOrEqual(FREEDOM_MIN_TRACK_WIDTH);
          expect(seg.offsetX).toBeGreaterThanOrEqual(-100);
          expect(seg.offsetX).toBeLessThanOrEqual(100);
          if (i > 0) {
            const prev = course.segments[i - 1];
            expect(seg.startZ).toBeCloseTo(prev.endZ, 6);
            expect(seg.offsetX).toBeCloseTo(prev.offsetX + prev.driftX, 6);
            expect(seg.height).toBeCloseTo(prev.height - prev.drop, 6);
          }
          expect(seg.drop).toBeGreaterThan(0);
          expect(seg.difficulty).toBeGreaterThanOrEqual(0);
          expect(seg.difficulty).toBeLessThanOrEqual(1);
          if (seg.kind === 'gap') {
            expect(seg.features.some((f) => f.kind === 'ramp')).toBe(true);
            const gap = seg.features.find((f) => f.kind === 'gap')!;
            expect(gap.length).toBeLessThanOrEqual(FREEDOM_MAX_GAP_LENGTH + 1e-6);
            expect(gap.length).toBeGreaterThanOrEqual(3);
            expect(seg.features.some((f) => f.kind === 'platform')).toBe(true);
          }
          if (seg.kind === 'hazard') {
            const hazards = seg.features.filter((f) => f.kind === 'hazard');
            expect(hazards.length).toBeGreaterThanOrEqual(1);
            const widest = Math.max(...hazards.map((h) => h.width));
            expect(seg.width - widest).toBeGreaterThanOrEqual(3 - 1e-6);
          }
          if (seg.kind === 'rail') expect(seg.features.filter((f) => f.kind === 'rail').length).toBeGreaterThanOrEqual(1);
          if (seg.kind === 'ramp') expect(seg.features.some((f) => f.kind === 'ramp')).toBe(true);
          if (seg.kind === 'funbox') expect(seg.features.some((f) => f.kind === 'funbox')).toBe(true);
          if (seg.kind === 'boost') expect(seg.features.some((f) => f.kind === 'boost')).toBe(true);
          if (seg.kind === 'bank') expect(seg.driftX).not.toBe(0);
        }
        // no consecutive gaps or hazards
        for (let i = 1; i < course.segments.length; i++) {
          const prev = course.segments[i - 1].kind;
          const cur = course.segments[i].kind;
          expect(prev === 'gap' && cur === 'gap').toBe(false);
          expect(prev === 'hazard' && cur === 'hazard').toBe(false);
          expect(prev === 'gap' && cur === 'hazard').toBe(false);
        }
      }
    }
  });

  it('supports a custom segment count (used by course extension) and sanitizes bad options', () => {
    const short = generateFreedomCourse(77, 0.3, { segments: 20 });
    expect(short.segments).toHaveLength(20);
    expect(validateFreedomCourse(short).valid).toBe(true);
    expect(validateFreedomCourse(generateFreedomCourse(77, 0.3, { segments: 1 })).valid).toBe(true);
    const huge = generateFreedomCourse(77, 0.6, { segments: 5000 });
    expect(huge.segments.length).toBeLessThanOrEqual(120);
    expect(validateFreedomCourse(huge).valid).toBe(true);
    const weird = generateFreedomCourse(NaN, NaN, { segments: NaN as unknown as number });
    expect(validateFreedomCourse(weird).valid).toBe(true);
    expect(weird.segments).toHaveLength(FREEDOM_SEGMENT_COUNT);
  });

  it('difficulty scales content: harder courses are technically denser, narrower and longer-gapped', () => {
    const seeds = Array.from({ length: 14 }, (_, i) => 101 + i * 37);
    const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const easy = seeds.map((s) => generateFreedomCourse(s, 0.1));
    const hard = seeds.map((s) => generateFreedomCourse(s, 0.9));
    const mean = (courses: FreedomCourse[], f: (c: FreedomCourse) => number) => average(courses.map(f));
    const segmentsOf = (c: FreedomCourse) => c.segments;
    const hazardsGaps = (c: FreedomCourse) => c.segments.filter((s) => s.kind === 'hazard' || s.kind === 'gap').length;

    expect(mean(hard, (c) => c.difficulty)).toBeGreaterThan(mean(easy, (c) => c.difficulty));
    expect(mean(hard, (c) => average(segmentsOf(c).map((s) => s.difficulty)))).toBeGreaterThan(
      mean(easy, (c) => average(segmentsOf(c).map((s) => s.difficulty))),
    );
    expect(mean(hard, hazardsGaps)).toBeGreaterThan(mean(easy, hazardsGaps));
    expect(mean(hard, (c) => average(segmentsOf(c).map((s) => s.width)))).toBeLessThan(
      mean(easy, (c) => average(segmentsOf(c).map((s) => s.width))),
    );
    const meanGap = (courses: FreedomCourse[]) => {
      const gaps = courses.flatMap((c) => c.segments.flatMap((s) => s.features.filter((f) => f.kind === 'gap').map((f) => f.length)));
      return gaps.length ? average(gaps) : 0;
    };
    expect(meanGap(hard)).toBeGreaterThan(meanGap(easy));
    const meanRampHeight = (courses: FreedomCourse[]) => {
      const ramps = courses.flatMap((c) => c.segments.flatMap((s) => s.features.filter((f) => f.kind === 'ramp' && f.label === 'Launch Ramp').map((f) => f.height)));
      return ramps.length ? average(ramps) : 0;
    };
    expect(meanRampHeight(hard)).toBeGreaterThan(meanRampHeight(easy));
  });

  it('validateFreedomCourse flags broken continuity, widths, gaps and hazards', () => {
    const base = generateFreedomCourse(3, 0.5);
    const clone = (): FreedomCourse => JSON.parse(JSON.stringify(base));
    // find a gap and a hazard to tamper with
    const brokenZ = clone();
    brokenZ.segments[3].startZ += 1;
    expect(validateFreedomCourse(brokenZ).valid).toBe(false);
    const brokenX = clone();
    brokenX.segments[3].offsetX += 2;
    expect(validateFreedomCourse(brokenX).errors.some((e) => e.includes('centerline'))).toBe(true);
    const brokenH = clone();
    brokenH.segments[3].height += 1;
    expect(validateFreedomCourse(brokenH).errors.some((e) => e.includes('elevation'))).toBe(true);
    const narrow = clone();
    narrow.segments[2].width = 3;
    expect(validateFreedomCourse(narrow).errors.some((e) => e.includes('width'))).toBe(true);
    const noCruise = clone();
    noCruise.segments[0].kind = 'hazard';
    expect(validateFreedomCourse(noCruise).valid).toBe(false);
    expect(validateFreedomCourse({ ...base, segments: [] }).valid).toBe(false);
    const mismatch = clone();
    mismatch.totalLength += 5;
    expect(validateFreedomCourse(mismatch).errors.some((e) => e.includes('totalLength'))).toBe(true);
  });

  it('converts to ArenaDefinition platforms and course spans', () => {
    const course = generateFreedomCourse(42, 0.55);
    const platforms = freedomCourseToPlatforms(course);
    expect(platforms.length).toBeGreaterThan(course.segments.length);
    const gapSegments = course.segments.filter((s) => s.kind === 'gap').length;
    for (const p of platforms) {
      expect(['platform', 'ramp', 'rail']).toContain(p.kind);
      for (const n of [p.offset.x, p.offset.y, p.offset.z, p.size.x, p.size.y, p.size.z]) {
        expect(Number.isFinite(n)).toBe(true);
      }
      expect(p.size.x).toBeGreaterThan(0);
      expect(p.size.y).toBeGreaterThan(0);
      expect(p.size.z).toBeGreaterThan(0);
    }
    // sorted in travel order (start at z=0 heading to negative z)
    for (let i = 1; i < platforms.length; i++) {
      expect(platforms[i].offset.z).toBeLessThanOrEqual(platforms[i - 1].offset.z + 1e-9);
    }
    // one deck slab per non-gap segment
    const firstSeg = course.segments[0];
    const firstDeckZ = (firstSeg.startZ + firstSeg.endZ) / 2;
    const deckPlatforms = platforms.filter((p) => Math.abs(p.size.z - (firstSeg.startZ - firstSeg.endZ)) < 1e-6);
    expect(deckPlatforms.length).toBeGreaterThanOrEqual(1);
    expect(deckPlatforms.some((p) => Math.abs(p.offset.z - firstDeckZ) < 1e-6)).toBe(true);
    expect(platforms.some((p) => p.kind === 'rail')).toBe(true);
    expect(platforms.some((p) => p.kind === 'ramp')).toBe(true);
    expect(gapSegments).toBeGreaterThanOrEqual(0);
    // empty/invalid course yields empty array
    expect(freedomCourseToPlatforms({ ...course, segments: [] })).toEqual([]);

    const spans = freedomCourseSpans(course);
    expect(spans.startZ).toBe(0);
    expect(spans.endZ).toBeCloseTo(course.endZ, 6);
    expect(spans.totalLength).toBeCloseTo(course.totalLength, 6);
    expect(spans.maxX).toBeGreaterThan(spans.minX);
    expect(spans.maxY).toBeGreaterThanOrEqual(spans.minY);
    expect(spans.minY).toBeLessThanOrEqual(0);
    expect(Number.isFinite(spans.minX + spans.maxX + spans.minY + spans.maxY)).toBe(true);
    // spans bound every segment and feature
    for (const seg of course.segments) {
      expect(seg.offsetX - seg.width / 2).toBeGreaterThanOrEqual(spans.minX - 1e-6);
      expect(seg.offsetX + seg.driftX + seg.width / 2).toBeLessThanOrEqual(spans.maxX + 1e-6);
    }
  });
});

describe('Last Board Standing — waves', () => {
  const ARCHETYPES: EnemyArchetypeId[] = [
    'goon', 'enforcer', 'robot_guard', 'drone', 'shield_robot', 'heavy_mech', 'rival_skater',
    'jetpack', 'rollerblade', 'elite_agent', 'boss',
  ];

  it('generates deterministic, well-formed waves with boss waves every fifth wave', () => {
    const waves = generateLbsWaves(10, 0.3);
    expect(waves).toHaveLength(10);
    expect(waves).toEqual(generateLbsWaves(10, 0.3));
    expect(waves).toEqual(generateLbsWaves(10, 0.3, 0x1b5));
    expect(generateLbsWaves(10, 0.3, 99)).not.toEqual(waves);
    waves.forEach((wave, i) => {
      const n = i + 1;
      expect(wave.id).toBe(`lbs-wave-${n}`);
      expect(wave.label).toContain(`WAVE ${n}`);
      expect(wave.entries.length).toBeGreaterThan(0);
      for (const entry of wave.entries) {
        expect(ARCHETYPES).toContain(entry.archetypeId);
        expect(Number.isInteger(entry.count)).toBe(true);
        expect(entry.count).toBeGreaterThan(0);
        expect(entry.delay === undefined || entry.delay >= 0).toBe(true);
      }
      // unique archetypes per wave
      expect(new Set(wave.entries.map((e) => e.archetypeId)).size).toBe(wave.entries.length);
      // upgrade choices
      expect(wave.upgradeChoices).toHaveLength(3);
      expect(new Set(wave.upgradeChoices).size).toBe(3);
      for (const id of wave.upgradeChoices!) expect(getWaveUpgradeDefinition(id)).toBeDefined();
      if (n % 5 === 0) {
        expect(wave.entries.some((e) => e.archetypeId === 'boss')).toBe(true);
        expect(wave.label).toContain('BOSS');
      } else {
        expect(wave.entries.some((e) => e.archetypeId === 'boss')).toBe(false);
        expect(wave.label).not.toContain('BOSS');
      }
    });
    // early waves respect the unlock schedule
    expect(waves[0].entries.every((e) => ['goon', 'rollerblade'].includes(e.archetypeId))).toBe(true);
    expect(waves[8].entries.every((e) => ['goon', 'rollerblade', 'drone', 'rival_skater', 'enforcer', 'shield_robot', 'jetpack', 'robot_guard', 'heavy_mech'].includes(e.archetypeId))).toBe(true);
    // late waves eventually unlock elite agents
    const long = generateLbsWaves(12, 0.6, 7);
    expect(long.some((w) => w.entries.some((e) => e.archetypeId === 'elite_agent'))).toBe(true);
    expect(long.some((w) => w.entries.some((e) => e.archetypeId === 'heavy_mech'))).toBe(true);
  });

  it('scales enemy counts with difficulty and wave number; handles edge inputs', () => {
    const countOf = (waves: ReturnType<typeof generateLbsWaves>) =>
      waves.reduce((sum, w) => sum + w.entries.reduce((s, e) => s + e.count, 0), 0);
    const easy = generateLbsWaves(10, 0.1, 55);
    const hard = generateLbsWaves(10, 0.9, 55);
    expect(countOf(hard)).toBeGreaterThan(countOf(easy));
    const early = generateLbsWaves(10, 0.3, 55)[0];
    const late = generateLbsWaves(10, 0.3, 55)[9];
    const total = (w: (typeof early)) => w.entries.reduce((s, e) => s + e.count, 0);
    expect(total(late)).toBeGreaterThan(total(early));
    expect(generateLbsWaves(0, 0.5)).toEqual([]);
    expect(generateLbsWaves(-4, 0.5)).toEqual([]);
    expect(generateLbsWaves(NaN, 0.5)).toEqual([]);
    expect(generateLbsWaves(3, 0.5)).toHaveLength(3);
    expect(generateLbsWaves(999, 0.5)).toHaveLength(50);
    const sanitized = generateLbsWaves(2, 5);
    expect(sanitized).toEqual(generateLbsWaves(2, 1));
    // every generated entry has a count and no wave exceeds sane totals
    for (const w of generateLbsWaves(30, 1, 3)) {
      for (const e of w.entries) expect(e.count).toBeLessThanOrEqual(60);
    }
  });

  it('LBS_ARCHETYPES covers the ten standard archetypes with unlock waves', () => {
    expect(LBS_ARCHETYPES.length).toBeGreaterThanOrEqual(9);
    const ids = LBS_ARCHETYPES.map((a) => a.id);
    for (const required of ['goon', 'enforcer', 'drone', 'rollerblade', 'rival_skater', 'jetpack', 'shield_robot', 'heavy_mech', 'elite_agent'] as EnemyArchetypeId[]) {
      expect(ids).toContain(required);
    }
    for (const a of LBS_ARCHETYPES) {
      expect(a.unlockWave).toBeGreaterThanOrEqual(1);
      expect(a.weight).toBeGreaterThan(0);
    }
  });
});

describe('Last Board Standing — upgrades', () => {
  const REQUIRED_STATS: (keyof WaveUpgradeStats)[] = [
    'damageMul', 'fireRateMul', 'reloadMul', 'shieldAdd', 'styleGainMul', 'trickPowerMul',
    'maxHealthAdd', 'comboGuardAdd', 'kickflipChargeAdd', 'moveSpeedMul', 'abilityCooldownMul',
    'eagleDurationAdd', 'magnetMul', 'critChanceAdd', 'splashRadiusAdd', 'pierceAdd', 'maxEnergyAdd',
    'lifestealPerKill',
  ];

  it('exports at least 12 well-formed, unique upgrades covering every stat', () => {
    expect(WAVE_UPGRADE_DEFINITIONS.length).toBeGreaterThanOrEqual(12);
    const ids = WAVE_UPGRADE_DEFINITIONS.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    const touched = new Set<string>();
    for (const def of WAVE_UPGRADE_DEFINITIONS) {
      expect(def.name.length).toBeGreaterThan(2);
      expect(def.description.length).toBeGreaterThan(10);
      expect(['common', 'uncommon', 'rare', 'epic', 'legendary', 'unconstitutionally-powerful']).toContain(def.rarity);
      expect(def.stacks).toBeGreaterThanOrEqual(1);
      expect(Object.keys(def.effect).length).toBeGreaterThanOrEqual(1);
      for (const key of Object.keys(def.effect)) {
        expect(WAVE_UPGRADE_STAT_KEYS).toContain(key);
        touched.add(key);
        expect(typeof def.effect[key as keyof WaveUpgradeStats]).toBe('number');
        expect(def.effect[key as keyof WaveUpgradeStats]).not.toBe(0);
      }
      expect(getWaveUpgradeDefinition(def.id)).toBe(def);
    }
    for (const key of REQUIRED_STATS) expect(touched.has(key)).toBe(true);
    for (const id of ['damage-up', 'fire-rate', 'reload', 'shield', 'style-gain', 'trick-power', 'max-health', 'combo-guard', 'weapon-charge', 'speed', 'ability-cooldown', 'eagle-duration', 'magnet']) {
      expect(ids).toContain(id);
    }
    expect(getWaveUpgradeDefinition('missing')).toBeUndefined();
    expect(Object.isFrozen(DEFAULT_WAVE_UPGRADE_STATS)).toBe(true);
    expect(DEFAULT_WAVE_UPGRADE_STATS.damageMul).toBe(1);
    expect(DEFAULT_WAVE_UPGRADE_STATS.shieldAdd).toBe(0);
  });

  it('applyWaveUpgrade is pure, stack-aware and clamps to limits', () => {
    const base: WaveUpgradeStats = { ...DEFAULT_WAVE_UPGRADE_STATS };
    const one = applyWaveUpgrade(base, 'damage-up', 1);
    expect(one.damageMul).toBeCloseTo(1.2, 6);
    expect(base.damageMul).toBe(1); // not mutated
    const two = applyWaveUpgrade(one, 'damage-up', 1);
    expect(two.damageMul).toBeCloseTo(1.4, 6);
    expect(applyWaveUpgrade(base, 'damage-up', 2)).toEqual(two);
    expect(applyWaveUpgrade(base, 'fire-rate', 3).fireRateMul).toBeCloseTo(1.48, 6);
    expect(applyWaveUpgrade(base, 'reload', 2).reloadMul).toBeCloseTo(0.7, 6);
    expect(applyWaveUpgrade(base, 'shield', 2).shieldAdd).toBe(50);
    expect(applyWaveUpgrade(base, 'style-gain', 2).styleGainMul).toBeCloseTo(1.4, 6);
    expect(applyWaveUpgrade(base, 'trick-power', 2).trickPowerMul).toBeCloseTo(1.4, 6);
    expect(applyWaveUpgrade(base, 'max-health', 2).maxHealthAdd).toBe(50);
    expect(applyWaveUpgrade(base, 'combo-guard', 1).comboGuardAdd).toBe(1);
    expect(applyWaveUpgrade(base, 'combo-guard', 99).comboGuardAdd).toBe(2); // max 2 stacks
    expect(applyWaveUpgrade(base, 'weapon-charge', 2).kickflipChargeAdd).toBeCloseTo(0.16, 6); // fraction of magazine
    expect(applyWaveUpgrade(base, 'speed', 2).moveSpeedMul).toBeCloseTo(1.12, 6);
    expect(applyWaveUpgrade(base, 'ability-cooldown', 2).abilityCooldownMul).toBeCloseTo(0.8, 6);
    expect(applyWaveUpgrade(base, 'eagle-duration', 2).eagleDurationAdd).toBe(5);
    expect(applyWaveUpgrade(base, 'magnet', 2).magnetMul).toBeCloseTo(1.7, 6);
    expect(applyWaveUpgrade(base, 'crit-chance', 2).critChanceAdd).toBeCloseTo(0.14, 6);
    expect(applyWaveUpgrade(base, 'splash-radius', 2).splashRadiusAdd).toBeCloseTo(1.2, 6);
    expect(applyWaveUpgrade(base, 'pierce', 2).pierceAdd).toBe(2);
    expect(applyWaveUpgrade(base, 'max-energy', 2).maxEnergyAdd).toBe(30);
    expect(applyWaveUpgrade(base, 'lifesteal', 2).lifestealPerKill).toBe(12);

    // stacking beyond max clamps
    expect(applyWaveUpgrade(base, 'damage-up', 999).damageMul).toBeCloseTo(1 + 0.2 * 5, 6);
    expect(applyWaveUpgrade(base, 'reload', 999).reloadMul).toBeGreaterThanOrEqual(0.35);
    expect(applyWaveUpgrade(base, 'ability-cooldown', 999).abilityCooldownMul).toBeGreaterThanOrEqual(0.4);
    expect(applyWaveUpgrade(base, 'speed', 999).moveSpeedMul).toBeLessThanOrEqual(2.5);
    // zero/negative stacks and unknown ids are no-ops
    expect(applyWaveUpgrade(base, 'damage-up', 0)).toEqual(base);
    expect(applyWaveUpgrade(base, 'damage-up', -3)).toEqual(base);
    expect(applyWaveUpgrade(base, 'nope', 5)).toEqual(base);
    // base values are sanitized/clamped
    expect(applyWaveUpgrade({ ...base, shieldAdd: -50, critChanceAdd: 99, reloadMul: 0.01 }, 'nope', 1)).toMatchObject({ shieldAdd: 0, critChanceAdd: 0.75, reloadMul: 0.35 });
    expect(applyWaveUpgrade(undefined, 'max-health', 1).maxHealthAdd).toBe(25);
  });

  it('getWaveUpgradeChoices is deterministic, distinct, respects exclude/owned and weights rarity', () => {
    const a = getWaveUpgradeChoices(3, 1234);
    const b = getWaveUpgradeChoices(3, 1234);
    expect(a.map((u) => u.id)).toEqual(b.map((u) => u.id));
    expect(a).toHaveLength(3);
    expect(new Set(a.map((u) => u.id)).size).toBe(3);
    for (const choice of a) expect(WAVE_UPGRADE_DEFINITIONS).toContain(choice);
    // default rng is deterministic
    expect(getWaveUpgradeChoices(3).map((u) => u.id)).toEqual(getWaveUpgradeChoices(3).map((u) => u.id));
    // different seeds produce different orders across a sample
    const signatures = new Set<string>();
    for (let seed = 1; seed <= 25; seed++) {
      signatures.add(getWaveUpgradeChoices(3, seed).map((u) => u.id).join(','));
    }
    expect(signatures.size).toBeGreaterThan(5);
    // exclude + owned maxed upgrades
    const owned: Record<string, number> = { 'damage-up': 5, 'combo-guard': 2 };
    for (let seed = 1; seed <= 20; seed++) {
      const choices = getWaveUpgradeChoices(4, seed, { owned, exclude: ['fire-rate'] });
      expect(choices.some((u) => u.id === 'damage-up' || u.id === 'combo-guard' || u.id === 'fire-rate')).toBe(false);
    }
    expect(getWaveUpgradeChoices(0, 1)).toEqual([]);
    expect(getWaveUpgradeChoices(-5, 1)).toEqual([]);
    expect(getWaveUpgradeChoices(3, () => 0)).toHaveLength(3); // function RNG accepted
    const everything = getWaveUpgradeChoices(999, 42);
    expect(everything.length).toBeLessThanOrEqual(WAVE_UPGRADE_DEFINITIONS.length);
    expect(new Set(everything.map((u) => u.id)).size).toBe(everything.length);
    // all owned/excluded -> empty
    const allMaxed: Record<string, number> = {};
    for (const def of WAVE_UPGRADE_DEFINITIONS) allMaxed[def.id] = def.stacks;
    expect(getWaveUpgradeChoices(3, 1, { owned: allMaxed })).toEqual([]);
  });
});

describe('Sandbox settings and difficulty', () => {
  it('DEFAULT_SANDBOX_SETTINGS and SANDBOX_MODIFIERS are complete', () => {
    expect(DEFAULT_SANDBOX_SETTINGS).toEqual({
      difficulty: 'normal',
      infiniteResources: false,
      gravityMul: 1,
      timeScale: 1,
      enemyDensity: 1,
      invincible: false,
    });
    expect(Object.isFrozen(DEFAULT_SANDBOX_SETTINGS)).toBe(true);
    expect(SANDBOX_DIFFICULTIES).toEqual(['easy', 'normal', 'hard', 'absurd']);
    const keys = SANDBOX_MODIFIERS.map((m) => m.key).sort();
    expect(keys).toEqual(['difficulty', 'enemyDensity', 'gravityMul', 'infiniteResources', 'invincible', 'timeScale']);
    for (const mod of SANDBOX_MODIFIERS) {
      expect(mod.label.length).toBeGreaterThan(2);
      expect(mod.description.length).toBeGreaterThan(5);
      expect(['select', 'toggle', 'slider']).toContain(mod.type);
      if (mod.type === 'slider') {
        expect(mod.min).toBeLessThan(mod.max!);
        expect(mod.step).toBeGreaterThan(0);
        expect(DEFAULT_SANDBOX_SETTINGS[mod.key]).toBeGreaterThanOrEqual(mod.min!);
        expect(DEFAULT_SANDBOX_SETTINGS[mod.key]).toBeLessThanOrEqual(mod.max!);
      }
      if (mod.type === 'select') expect(mod.options).toEqual(['easy', 'normal', 'hard', 'absurd']);
    }
  });

  it('clampSandboxSettings merges defaults and clamps out-of-range/invalid values', () => {
    expect(clampSandboxSettings(undefined)).toEqual(DEFAULT_SANDBOX_SETTINGS);
    expect(clampSandboxSettings({})).toEqual(DEFAULT_SANDBOX_SETTINGS);
    const clamped = clampSandboxSettings({
      difficulty: 'impossible' as never,
      gravityMul: 99,
      timeScale: -3,
      enemyDensity: NaN,
      invincible: true,
      infiniteResources: 'yes' as unknown as boolean,
    });
    expect(clamped).toEqual({
      difficulty: 'normal',
      gravityMul: 3,
      timeScale: 0.25,
      enemyDensity: 1,
      invincible: true,
      infiniteResources: false,
    });
    expect(clampSandboxSettings({ gravityMul: 0.0001 }).gravityMul).toBe(0.1);
    expect(clampSandboxSettings({ enemyDensity: 0 }).enemyDensity).toBe(0);
    expect(clampSandboxSettings({ enemyDensity: 99 }).enemyDensity).toBe(3);
    expect(clampSandboxSettings({ timeScale: 100 }).timeScale).toBe(2);
    expect(clampSandboxSettings({ difficulty: 'absurd', infiniteResources: true }).difficulty).toBe('absurd');
    // valid custom values survive untouched
    expect(clampSandboxSettings({ gravityMul: 0.4, timeScale: 1.5, enemyDensity: 2 }).gravityMul).toBe(0.4);
  });

  it('applySandboxDifficulty returns scaling multipliers and effective enemy density', () => {
    const normal = applySandboxDifficulty(1, 'normal');
    expect(normal).toMatchObject({
      difficulty: 'normal',
      enemyHealthMul: 1,
      enemyDamageMul: 1,
      enemySpeedMul: 1,
      enemyDensityMul: 1,
      scoreMul: 1,
      styleGainMul: 1,
      enemyDensity: 1,
    });
    const easy = applySandboxDifficulty(1, 'easy');
    const hard = applySandboxDifficulty(1, 'hard');
    const absurd = applySandboxDifficulty(1, 'absurd');
    expect(easy.enemyHealthMul).toBeLessThan(normal.enemyHealthMul);
    expect(hard.enemyHealthMul).toBeGreaterThan(normal.enemyHealthMul);
    expect(absurd.enemyHealthMul).toBeGreaterThan(hard.enemyHealthMul);
    expect(absurd.enemyDamageMul).toBeGreaterThan(hard.enemyDamageMul);
    expect(hard.enemySpeedMul).toBeGreaterThan(normal.enemySpeedMul);
    expect(hard.enemyDensityMul).toBeGreaterThan(normal.enemyDensityMul);
    expect(hard.enemyDensity).toBeCloseTo(1.25, 6);
    expect(absurd.enemyDensity).toBeCloseTo(1.6, 6);
    // density clamps to 0..3 and accepts a settings-like object or number
    expect(applySandboxDifficulty({ enemyDensity: 3 }, 'absurd').enemyDensity).toBe(3);
    expect(applySandboxDifficulty({ enemyDensity: 0 }, 'hard').enemyDensity).toBe(0);
    expect(applySandboxDifficulty(2, 'hard').enemyDensity).toBeCloseTo(2.5, 6);
    expect(applySandboxDifficulty(undefined, 'easy').enemyDensity).toBeCloseTo(0.8, 6);
    expect(applySandboxDifficulty(NaN, 'bogus' as never)).toEqual({ ...applySandboxDifficulty(1, 'normal') });
  });
});
