import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { MANUAL, SCORING } from '../src/config/tuning';
import {
  GRIND_TRICK_INFO,
  ScoringSystem,
  calculateComboScore,
  calculateMultiplier,
  calculateVarietyBonus,
  normalizeTrickKey,
  repeatFactor,
} from '../src/scoring';
import type { ScoringTuningOverrides } from '../src/scoring';
import type { GameEvent, GrindTrickId, TrickCategory } from '../src/contracts';

type BankedEvent = Extract<GameEvent, { type: 'combo:banked' }>;
type LostEvent = Extract<GameEvent, { type: 'combo:lost' }>;
type ToastEvent = Extract<GameEvent, { type: 'ui:toast' }>;
type TrickCompletedEvent = Extract<GameEvent, { type: 'trick:completed' }>;
type BailReason = Extract<GameEvent, { type: 'player:bail' }>['reason'];

interface Harness {
  events: EventBus;
  scoring: ScoringSystem;
  banked: BankedEvent[];
  lost: LostEvent[];
  toasts: ToastEvent[];
  all: GameEvent[];
}

const ORIGIN = { x: 0, y: 0, z: 0 };

function createHarness(tuning?: ScoringTuningOverrides): Harness {
  const events = new EventBus();
  const scoring = new ScoringSystem(events, tuning ? { tuning } : undefined);
  const banked: BankedEvent[] = [];
  const lost: LostEvent[] = [];
  const toasts: ToastEvent[] = [];
  const all: GameEvent[] = [];
  events.on('combo:banked', (e) => banked.push(e));
  events.on('combo:lost', (e) => lost.push(e));
  events.on('ui:toast', (e) => toasts.push(e));
  events.onAny((e) => all.push(e));
  return { events, scoring, banked, lost, toasts, all };
}

let trickSeq = 0;
function emitTrick(h: Harness, overrides: Partial<TrickCompletedEvent> = {}): void {
  trickSeq++;
  const event: TrickCompletedEvent = {
    type: 'trick:completed',
    trickId: `trick-${trickSeq}`,
    name: 'Kickflip',
    definitionId: 'kickflip',
    category: 'flip',
    points: 100,
    quality: 1,
    ...overrides,
  };
  h.events.emit('trick:completed', event);
}

function emitLand(h: Harness, clean = true, airTime = 0.6): void {
  h.events.emit('player:land', {
    type: 'player:land',
    impact: 4,
    clean,
    surface: 'concrete',
    position: ORIGIN,
    airTime,
    rotationResidual: 0,
  });
}

function emitBail(h: Harness, reason: BailReason = 'impact'): void {
  h.events.emit('player:bail', { type: 'player:bail', reason, impact: 8, position: ORIGIN });
}

function emitGrindStart(h: Harness, trick: GrindTrickId = '50-50', targetId = 'rail-1'): void {
  h.events.emit('grind:start', {
    type: 'grind:start',
    targetId,
    speed: 8,
    surface: 'metal',
    position: ORIGIN,
    trick,
  });
}

function emitGrindEnd(h: Harness, duration: number, success = true, targetId = 'rail-1'): void {
  h.events.emit('grind:end', {
    type: 'grind:end',
    targetId,
    duration,
    distance: 8,
    success,
    position: ORIGIN,
    speed: 7,
    reason: success ? 'popped' : 'bail',
  });
}

function emitManualStart(h: Harness, kind: 'manual' | 'nose' = 'manual'): void {
  h.events.emit('manual:start', { type: 'manual:start', kind });
}

function emitManualEnd(
  h: Harness,
  duration: number,
  success = true,
  kind: 'manual' | 'nose' = 'manual',
): void {
  h.events.emit('manual:end', { type: 'manual:end', kind, duration, success });
}

/** Bank helper: land clean and burn the full landing grace window. */
function landAndBank(h: Harness, airTime = 0.5): void {
  emitLand(h, true, airTime);
  h.scoring.tick(SCORING.landingGrace);
}

// ---------------------------------------------------------------------------
// Basics: entries, multiplier, variety, repeats, invalid input
// ---------------------------------------------------------------------------

describe('ScoringSystem — trick entries and multiplier', () => {
  it('starts empty and adds a trick entry with a 1.5x multiplier', () => {
    const h = createHarness();
    const initial = h.scoring.getState();
    expect(initial.totalScore).toBe(0);
    expect(initial.bestCombo).toBe(0);
    expect(initial.bestSingleTrick).toBe(0);
    expect(initial.lastBanked).toBeNull();
    expect(initial.bailPenalty).toBe(0);
    expect(initial.tricksLanded).toBe(0);
    expect(initial.combo).toEqual({
      active: false,
      phase: 'none',
      entries: [],
      basePoints: 0,
      multiplier: 1,
      timer: 0,
      maxTimer: 0,
      grindSeconds: 0,
      manualSeconds: 0,
      airSeconds: 0,
      lastCategory: null,
    });

    emitTrick(h, { name: 'Kickflip', definitionId: 'kickflip', category: 'flip', points: 100, quality: 1.1 });
    const s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.entries).toHaveLength(1);
    expect(s.combo.entries[0]).toEqual({
      trickId: 'kickflip',
      name: 'Kickflip',
      points: 100,
      category: 'flip',
      repeatCount: 0,
    });
    expect(s.combo.basePoints).toBe(100);
    expect(s.combo.multiplier).toBe(1.5);
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.maxTimer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.lastCategory).toBe('flip');
    expect(h.scoring.getComboScore()).toBe(150);
    expect(s.totalScore).toBe(0);
  });

  it('ignores landing events when no combo is active', () => {
    const h = createHarness();
    emitLand(h, true, 0.6);
    h.scoring.tick(SCORING.landingGrace * 2);
    const s = h.scoring.getState();
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(0);
    expect(h.banked).toHaveLength(0);
  });

  it('grows the multiplier by 0.5 per entry and caps at maxMultiplier', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', points: 100 });
    expect(h.scoring.getState().combo.multiplier).toBe(1.5);
    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', points: 100 });
    expect(h.scoring.getState().combo.multiplier).toBe(2);
    emitTrick(h, { definitionId: 'pop-shove-it', name: 'Pop Shove-it', category: 'shove', points: 80 });
    expect(h.scoring.getState().combo.multiplier).toBe(2.5);

    for (let i = 0; i < 30; i++) {
      emitTrick(h, { definitionId: `extra-${i}`, name: `Extra ${i}`, category: 'flip', points: 10 });
    }
    const s = h.scoring.getState();
    expect(s.combo.entries).toHaveLength(33);
    expect(s.combo.multiplier).toBe(SCORING.maxMultiplier);
    expect(s.combo.multiplier).toBe(12);
    expect(calculateMultiplier(21)).toBe(11.5);
    expect(calculateMultiplier(22)).toBe(12);
    expect(calculateMultiplier(999)).toBe(12);
  });

  it('applies a capped variety bonus for distinct categories', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    expect(h.scoring.getComboScore()).toBe(150);

    emitTrick(h, { definitionId: 'pop-shove-it', name: 'Pop Shove-it', category: 'shove', points: 80 });
    let s = h.scoring.getState();
    expect(s.combo.basePoints).toBe(180);
    expect(s.combo.multiplier).toBe(2);
    expect(calculateVarietyBonus(s.combo.entries)).toBeCloseTo(0.2, 10);
    expect(h.scoring.getComboScore()).toBe(432); // 180 x 2.0 x 1.2

    emitTrick(h, { definitionId: 'indy', name: 'Indy Grab', category: 'grab', points: 70 });
    expect(h.scoring.getComboScore()).toBe(875); // 250 x 2.5 x 1.4

    emitTrick(h, { definitionId: 'fs-360', name: 'Frontside 360', category: 'rotation', points: 120 });
    expect(h.scoring.getComboScore()).toBe(1776); // 370 x 3.0 x 1.6

    emitTrick(h, { definitionId: 'boardslide', name: 'Boardslide', category: 'grind', points: 30 });
    s = h.scoring.getState();
    expect(s.combo.basePoints).toBe(400);
    expect(s.combo.multiplier).toBe(3.5);
    expect(s.combo.lastCategory).toBe('grind');
    expect(calculateVarietyBonus(s.combo.entries)).toBeCloseTo(SCORING.maxVarietyBonus, 10);
    expect(h.scoring.getComboScore()).toBe(2240); // 400 x 3.5 x 1.6 (variety cap 0.6)

    emitTrick(h, { definitionId: 'manual', name: 'Manual', category: 'manual', points: 50 });
    expect(h.scoring.getComboScore()).toBe(2880); // 450 x 4.0 x 1.6

    // Pure helper checks.
    expect(calculateVarietyBonus([])).toBe(0);
    expect(calculateVarietyBonus([{ category: 'flip' }, { category: 'flip' }])).toBe(0);
    expect(calculateComboScore({ entries: [], basePoints: 100, multiplier: 2 })).toBe(200);
  });

  it('reduces repeated trick points cumulatively while still growing the combo', () => {
    const h = createHarness();
    for (let i = 0; i < 5; i++) {
      emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    }
    let s = h.scoring.getState();
    expect(s.combo.entries.map((e) => e.points)).toEqual([100, 62, 38, 23, 15]);
    expect(s.combo.entries.map((e) => e.repeatCount)).toEqual([0, 1, 2, 3, 4]);
    expect(s.combo.basePoints).toBe(238);
    expect(s.combo.multiplier).toBe(3.5);
    expect(h.scoring.getComboScore()).toBe(833); // 238 x 3.5

    // A different trick is not affected by earlier repeats.
    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'shove', points: 80 });
    s = h.scoring.getState();
    expect(s.combo.entries[5]).toEqual({
      trickId: 'heelflip',
      name: 'Heelflip',
      points: 80,
      category: 'shove',
      repeatCount: 0,
    });
    expect(s.combo.basePoints).toBe(318);
    expect(s.combo.multiplier).toBe(4);
    expect(h.scoring.getComboScore()).toBe(Math.round(318 * 4 * 1.2)); // 1526.4 -> 1526

    expect(repeatFactor(0)).toBe(1);
    expect(repeatFactor(1)).toBeCloseTo(0.62, 10);
    expect(repeatFactor(4)).toBe(0.15);
    expect(repeatFactor(10)).toBe(0.15);
  });

  it('ignores invalid, negative, zero and fractional-to-zero trick points', () => {
    const h = createHarness();
    emitTrick(h, { points: Number.NaN });
    emitTrick(h, { points: Number.POSITIVE_INFINITY });
    emitTrick(h, { points: -50 });
    emitTrick(h, { points: 0 });
    emitTrick(h, { points: 0.9 });
    expect(h.scoring.getState().combo.active).toBe(false);
    expect(h.scoring.getState().combo.entries).toHaveLength(0);

    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', points: 99.9 });
    expect(h.scoring.getState().combo.entries[0].points).toBe(99); // floored

    h.scoring.addTrickEntry('Bad', 'flip', Number.NaN);
    h.scoring.addTrickEntry('Bad', 'flip', -10);
    h.scoring.addGapBonus('Bad Gap', Number.NaN);
    h.scoring.addGapBonus('Bad Gap', -10, true);
    expect(h.scoring.getState().combo.entries).toHaveLength(1);
    expect(h.toasts).toHaveLength(0);

    // Invalid tick deltas neither advance the clock nor change the timer.
    emitLand(h, true, 0.5);
    h.scoring.tick(SCORING.landingGrace / 2);
    h.scoring.tick(Number.NaN);
    h.scoring.tick(-1);
    h.scoring.tick(0);
    h.scoring.tick(Number.POSITIVE_INFINITY);
    expect(h.scoring.getState().totalScore).toBe(0);
    h.scoring.tick(SCORING.landingGrace);
    expect(h.scoring.getState().totalScore).toBe(149); // round(99 x 1.5) = round(148.5)
    expect(h.scoring.getState().lastBanked?.at).toBeCloseTo(SCORING.landingGrace * 1.5, 10);
  });

  it('tracks totalScore, bestCombo and bestSingleTrick across multiple combos', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    landAndBank(h);
    expect(h.scoring.getState()).toMatchObject({
      totalScore: 150,
      bestCombo: 150,
      bestSingleTrick: 100,
      tricksLanded: 1,
    });

    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    landAndBank(h);
    expect(h.scoring.getState()).toMatchObject({
      totalScore: 270,
      bestCombo: 150,
      bestSingleTrick: 100,
      tricksLanded: 2,
    });

    // Combo 3: kickflip 100 (flip) + frontside 360 200 (rotation)
    // -> base 300, x2.0, variety +0.2 -> 720.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'fs-360', name: 'Frontside 360', category: 'rotation', points: 200 });
    landAndBank(h, 0.6);
    const s = h.scoring.getState();
    expect(s.totalScore).toBe(270 + 720);
    expect(s.bestCombo).toBe(720);
    expect(s.bestSingleTrick).toBe(200);
    expect(s.tricksLanded).toBe(4);
    expect(s.lastBanked).toMatchObject({ points: 720, multiplier: 2, total: 990 });
    expect(h.banked.map((b) => b.points)).toEqual([150, 120, 720]);
  });

  it('exposes pure scoring helpers with deterministic rounding', () => {
    expect(normalizeTrickKey('  Nose Manual ')).toBe('nose-manual');
    expect(normalizeTrickKey('50-50')).toBe('50-50');
    expect(calculateMultiplier(0)).toBe(1);
    expect(calculateMultiplier(1)).toBe(1.5);
    expect(calculateMultiplier(2)).toBe(2);
    expect(calculateMultiplier(100, { multiplierStep: 1, maxMultiplier: 5 })).toBe(5);
    expect(calculateMultiplier(Number.NaN)).toBe(1);
    expect(repeatFactor(0, 0.5)).toBe(1);
    expect(repeatFactor(2, 0.5)).toBe(0.25);
    expect(repeatFactor(3, 0.1)).toBe(0.15);
    expect(repeatFactor(2, Number.NaN)).toBeCloseTo(0.62 ** 2, 10);

    const entries = [
      { trickId: 'a', name: 'A', points: 100, category: 'flip' as TrickCategory, repeatCount: 0 },
      { trickId: 'b', name: 'B', points: 50, category: 'grind' as TrickCategory, repeatCount: 0 },
    ];
    expect(calculateVarietyBonus(entries)).toBeCloseTo(0.2, 10);
    expect(calculateVarietyBonus(entries, { varietyBonus: 0.3, maxVarietyBonus: 0.25 })).toBeCloseTo(0.25, 10);
    expect(calculateComboScore({ entries, basePoints: 150, multiplier: 2 })).toBe(360);
    expect(calculateComboScore({ entries: [], basePoints: Number.NaN, multiplier: 2 })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Grinding
// ---------------------------------------------------------------------------

describe('ScoringSystem — grinding', () => {
  it('accrues grind points while ticking, holds the timer, then banks after landing grace', () => {
    const h = createHarness();
    emitGrindStart(h, '50-50');
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('grind');
    expect(s.combo.entries).toEqual([
      { trickId: '50-50', name: '50-50', points: 25, category: 'grind', repeatCount: 0 },
    ]);
    expect(s.combo.multiplier).toBe(1.5);
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(s.combo.maxTimer).toBe(SCORING.landingGrace);
    expect(s.combo.lastCategory).toBe('grind');

    h.scoring.tick(1);
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('grind');
    expect(s.combo.entries[0].points).toBe(140); // 25 + 115 x 1
    expect(s.combo.basePoints).toBe(140);
    expect(s.combo.grindSeconds).toBe(1);
    expect(s.combo.timer).toBe(SCORING.landingGrace); // held at max during grind
    expect(h.scoring.getComboScore()).toBe(210);

    h.scoring.tick(1);
    s = h.scoring.getState();
    expect(s.combo.entries[0].points).toBe(255); // 25 + 230
    expect(s.combo.grindSeconds).toBe(2);
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(h.scoring.getComboScore()).toBe(383); // 255 x 1.5 = 382.5 -> 383
    expect(h.banked).toHaveLength(0);

    emitGrindEnd(h, 2, true);
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('landing');
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.entries[0].points).toBe(255); // no double count on grind:end

    h.scoring.tick(SCORING.landingGrace / 2);
    expect(h.scoring.getState().totalScore).toBe(0);
    expect(h.scoring.getState().combo.timer).toBeCloseTo(SCORING.landingGrace / 2, 10);

    emitLand(h, true, 0.8); // landing resets the grace window
    expect(h.scoring.getState().combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(h.scoring.getState().combo.airSeconds).toBeCloseTo(0.8, 10);

    h.scoring.tick(SCORING.landingGrace - 0.01);
    expect(h.scoring.getState().combo.active).toBe(true);
    expect(h.banked).toHaveLength(0);
    h.scoring.tick(0.02);

    s = h.scoring.getState();
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toEqual({
      type: 'combo:banked',
      points: 383,
      multiplier: 1.5,
      total: 383,
      comboScore: 383,
      trickCount: 1,
    });
    expect(s.totalScore).toBe(383);
    expect(s.bestCombo).toBe(383);
    expect(s.bestSingleTrick).toBe(255);
    expect(s.tricksLanded).toBe(1);
    expect(s.lastBanked).toMatchObject({ points: 383, multiplier: 1.5, total: 383 });
    expect(s.lastBanked?.at).toBeCloseTo(1 + 1 + 0.675 + 1.34 + 0.02, 8);
    expect(s.combo).toEqual({
      active: false,
      phase: 'none',
      entries: [],
      basePoints: 0,
      multiplier: 1,
      timer: 0,
      maxTimer: 0,
      grindSeconds: 0,
      manualSeconds: 0,
      airSeconds: 0,
      lastCategory: null,
    });
  });

  it('never expires during a long grind and finalises entries from end duration without ticking', () => {
    const h = createHarness();
    emitGrindStart(h, 'boardslide');
    h.scoring.tick(5); // far beyond landingGrace
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('grind');
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(s.combo.grindSeconds).toBe(5);
    expect(s.totalScore).toBe(0);
    expect(h.banked).toHaveLength(0);
    const rate = SCORING.grindScorePerSecond * GRIND_TRICK_INFO.boardslide.rateMul;
    expect(s.combo.entries[0].points).toBe(Math.floor(30 + rate * 5)); // 30 + 661.25 -> 691
    expect(h.scoring.getComboScore()).toBe(1037); // 691 x 1.5 = 1036.5 -> 1037

    emitGrindEnd(h, 5, true);
    expect(h.scoring.getState().combo.phase).toBe('landing');
    expect(h.scoring.getState().combo.entries[0].points).toBe(691); // equal duration: no double count
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 1037, multiplier: 1.5, total: 1037, trickCount: 1 });
    expect(h.scoring.getState().bestSingleTrick).toBe(691);

    // Emitting start/end without ticking still credits the authoritative duration.
    emitGrindStart(h, '50-50');
    emitGrindEnd(h, 2, true);
    s = h.scoring.getState();
    expect(s.combo.entries[0].points).toBe(255); // 25 + 115 x 2
    expect(s.combo.phase).toBe('landing');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(2);
    expect(h.banked[1]).toMatchObject({ points: 383, total: 1037 + 383, trickCount: 1 });
  });

  it('applies the repeat penalty to a repeated grind in the same combo (base and accrual)', () => {
    const h = createHarness();
    emitGrindStart(h, '50-50');
    emitGrindEnd(h, 1, true); // 25 + 115 = 140, phase landing
    emitGrindStart(h, '50-50'); // chains before grace expires -> repeatCount 1, factor 0.62
    let s = h.scoring.getState();
    expect(s.combo.phase).toBe('grind');
    expect(s.combo.entries).toHaveLength(2);
    expect(s.combo.entries[1]).toMatchObject({ trickId: '50-50', repeatCount: 1, points: 15 }); // floor(25 x 0.62)
    expect(s.combo.multiplier).toBe(2);
    expect(s.combo.timer).toBe(SCORING.landingGrace);

    h.scoring.tick(1);
    s = h.scoring.getState();
    expect(s.combo.entries[1].points).toBe(86); // floor((25 + 115) x 0.62) = floor(86.8)
    expect(s.combo.basePoints).toBe(226);
    expect(h.scoring.getComboScore()).toBe(452); // 226 x 2 (same category: no variety)
    expect(s.combo.grindSeconds).toBe(1);
    expect(s.combo.maxTimer).toBe(SCORING.landingGrace);

    emitGrindEnd(h, 1, true);
    expect(h.scoring.getState().combo.entries[1].points).toBe(86);
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 452, multiplier: 2, total: 452, trickCount: 2 });
    expect(h.scoring.getState().tricksLanded).toBe(2);
    expect(h.scoring.getState().bestSingleTrick).toBe(140);
  });

  it('a failed grind does not start grace or bank; the following bail clears the combo', () => {
    const h = createHarness();
    emitGrindStart(h, '50-50');
    h.scoring.tick(0.5); // 25 + 57.5 = 82.5 -> 82
    emitGrindEnd(h, 0.5, false);
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.timer).toBe(0);
    h.scoring.tick(3);
    expect(h.scoring.getState().totalScore).toBe(0);
    expect(h.banked).toHaveLength(0);

    expect(h.scoring.getComboScore()).toBe(123); // 82 x 1.5
    emitBail(h, 'balance');
    s = h.scoring.getState();
    expect(h.lost).toHaveLength(1);
    expect(h.lost[0]).toEqual({ type: 'combo:lost', points: 123, reason: 'balance' });
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(0);

    // A stale end after the bail is ignored.
    emitGrindEnd(h, 0.5, true);
    h.scoring.tick(3);
    expect(h.scoring.getState().combo.active).toBe(false);
    expect(h.banked).toHaveLength(0);
  });

  it('accrues the same grind points when ticked at 120 Hz', () => {
    const h = createHarness();
    emitGrindStart(h, '50-50');
    for (let i = 0; i < 240; i++) h.scoring.tick(1 / 120);
    const s = h.scoring.getState();
    expect(s.combo.grindSeconds).toBeCloseTo(2, 9);
    expect(s.combo.entries[0].points).toBe(255); // floor(25 + 230), resilient to float drift
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(h.banked).toHaveLength(0);

    emitGrindEnd(h, 2, true);
    for (let i = 0; i < 162; i++) h.scoring.tick(1 / 120);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 383, multiplier: 1.5, total: 383, trickCount: 1 });
    expect(h.scoring.getState().combo.active).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Manuals
// ---------------------------------------------------------------------------

describe('ScoringSystem — manuals', () => {
  it('accrues manual and nose-manual points at MANUAL rates and banks after grace', () => {
    const h = createHarness();
    emitManualStart(h, 'manual');
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('manual');
    expect(s.combo.entries).toEqual([
      { trickId: 'manual', name: 'Manual', points: 0, category: 'manual', repeatCount: 0 },
    ]);
    expect(s.combo.multiplier).toBe(1.5);
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(s.combo.lastCategory).toBe('manual');

    h.scoring.tick(1);
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('manual');
    expect(s.combo.entries[0].points).toBe(MANUAL.manualScoreRate); // 95
    expect(s.combo.manualSeconds).toBe(1);
    expect(s.combo.basePoints).toBe(95);
    expect(s.combo.timer).toBe(SCORING.landingGrace); // held at max during manual
    expect(h.scoring.getComboScore()).toBe(143); // 95 x 1.5 = 142.5 -> 143

    h.scoring.tick(0.5);
    s = h.scoring.getState();
    expect(s.combo.entries[0].points).toBe(142); // floor(95 x 1.5)
    expect(s.combo.manualSeconds).toBe(1.5);
    expect(h.scoring.getComboScore()).toBe(213); // 142 x 1.5

    emitManualEnd(h, 1.5, true, 'manual');
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('landing');
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.entries[0].points).toBe(142); // finalised, no double count

    h.scoring.tick(SCORING.landingGrace - 0.01);
    expect(h.banked).toHaveLength(0);
    expect(h.scoring.getState().totalScore).toBe(0);
    h.scoring.tick(0.02);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 213, multiplier: 1.5, total: 213, comboScore: 213, trickCount: 1 });
    s = h.scoring.getState();
    expect(s.totalScore).toBe(213);
    expect(s.bestCombo).toBe(213);
    expect(s.bestSingleTrick).toBe(142);
    expect(s.tricksLanded).toBe(1);
    expect(s.combo.active).toBe(false);

    // Nose manual: higher rate, still a 'manual' category entry.
    emitManualStart(h, 'nose');
    h.scoring.tick(1);
    s = h.scoring.getState();
    expect(s.combo.entries).toEqual([
      { trickId: 'nose-manual', name: 'Nose Manual', points: 130, category: 'manual', repeatCount: 0 },
    ]);
    expect(s.combo.entries[0].points).toBe(MANUAL.noseScoreRate);
    expect(h.scoring.getComboScore()).toBe(195); // 130 x 1.5
    emitManualEnd(h, 1, true, 'nose');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(2);
    expect(h.banked[1]).toMatchObject({ points: 195, total: 408, trickCount: 1 });
    expect(h.scoring.getState().totalScore).toBe(408); // 213 + 195
  });

  it('manual end failure waits for bail; bail clears without banking', () => {
    const h = createHarness();
    emitManualStart(h, 'manual');
    h.scoring.tick(1);
    emitManualEnd(h, 1, false, 'manual');
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.timer).toBe(0);
    h.scoring.tick(5);
    expect(h.banked).toHaveLength(0);
    expect(s.totalScore).toBe(0);

    emitBail(h, 'manual');
    s = h.scoring.getState();
    expect(h.lost).toHaveLength(1);
    expect(h.lost[0]).toEqual({ type: 'combo:lost', points: 143, reason: 'manual' });
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(0);
    expect(s.bailPenalty).toBe(0); // nothing banked to deduct from

    // Stale manual:end after the bail is ignored.
    emitManualEnd(h, 1, true, 'manual');
    h.scoring.tick(5);
    expect(h.scoring.getState().combo.active).toBe(false);
    expect(h.banked).toHaveLength(0);
  });

  it('chains manual -> trick -> landing into one combo across air and grace', () => {
    const h = createHarness();
    emitManualStart(h, 'manual');
    h.scoring.tick(1); // Manual 95
    emitManualEnd(h, 1, true, 'manual');
    h.scoring.tick(0.5); // grace ticking: 1.35 -> 0.85
    expect(h.scoring.getState().combo.timer).toBeCloseTo(SCORING.landingGrace - 0.5, 10);
    expect(h.scoring.getState().totalScore).toBe(0);

    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.entries.map((e) => e.name)).toEqual(['Manual', 'Kickflip']);
    expect(s.combo.basePoints).toBe(195);
    expect(s.combo.multiplier).toBe(2);
    expect(calculateVarietyBonus(s.combo.entries)).toBeCloseTo(0.2, 10);
    expect(h.scoring.getComboScore()).toBe(468); // 195 x 2 x 1.2

    h.scoring.tick(2); // airborne trick phase holds the timer
    s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(h.banked).toHaveLength(0);

    emitLand(h, true, 0.6);
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('landing');
    expect(s.combo.airSeconds).toBeCloseTo(0.6, 10);
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);

    h.scoring.tick(1);
    expect(h.scoring.getState().totalScore).toBe(0);
    expect(h.banked).toHaveLength(0);
    h.scoring.tick(0.35);
    s = h.scoring.getState();
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 468, multiplier: 2, total: 468, comboScore: 468, trickCount: 2 });
    expect(s.totalScore).toBe(468);
    expect(s.bestCombo).toBe(468);
    expect(s.bestSingleTrick).toBe(100);
    expect(s.tricksLanded).toBe(2);
    expect(s.combo.active).toBe(false);
    expect(s.combo.entries).toHaveLength(0);
  });

  it('penalises repeated manuals of the same kind but not manual vs nose manual', () => {
    const h = createHarness();
    emitManualStart(h, 'manual');
    h.scoring.tick(1); // 95
    emitManualEnd(h, 1, true, 'manual');
    emitManualStart(h, 'manual'); // repeat within grace
    h.scoring.tick(1); // 95 x 0.62 = 58.9 -> 58
    let s = h.scoring.getState();
    expect(s.combo.entries[1]).toMatchObject({ trickId: 'manual', repeatCount: 1, points: 58 });
    emitManualEnd(h, 1, true, 'manual');
    emitManualStart(h, 'nose'); // different trick id
    h.scoring.tick(1); // 130
    s = h.scoring.getState();
    expect(s.combo.entries[2]).toMatchObject({ trickId: 'nose-manual', repeatCount: 0, points: 130 });
    expect(s.combo.basePoints).toBe(95 + 58 + 130);
    expect(s.combo.manualSeconds).toBe(3);
    expect(s.combo.multiplier).toBe(2.5);
    // All entries are category 'manual': no variety bonus.
    expect(h.scoring.getComboScore()).toBe(708); // 283 x 2.5 = 707.5 -> 708

    emitManualEnd(h, 1, true, 'nose');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 708, multiplier: 2.5, trickCount: 3 });
    expect(h.scoring.getState().tricksLanded).toBe(3);
  });

  it('chains a successful grind straight into a manual without touching the ground', () => {
    const h = createHarness();
    emitGrindStart(h, '50-50');
    h.scoring.tick(1); // 140
    emitGrindEnd(h, 1, true); // landing grace
    h.scoring.tick(0.5);
    expect(h.scoring.getState().combo.timer).toBeCloseTo(SCORING.landingGrace - 0.5, 10);

    emitManualStart(h, 'manual');
    let s = h.scoring.getState();
    expect(s.combo.phase).toBe('manual');
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(s.combo.entries).toHaveLength(2);
    expect(s.combo.multiplier).toBe(2);
    h.scoring.tick(1); // manual 95
    s = h.scoring.getState();
    expect(s.combo.basePoints).toBe(235); // 140 + 95
    expect(s.combo.grindSeconds).toBe(1);
    expect(s.combo.manualSeconds).toBe(1);
    expect(h.scoring.getComboScore()).toBe(564); // 235 x 2 x 1.2 (grind + manual variety)

    emitManualEnd(h, 1, true, 'manual');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 564, multiplier: 2, total: 564, trickCount: 2 });
    expect(h.scoring.getState().tricksLanded).toBe(2);
  });

  it('shifts manual rates when tuning.manualScorePerSecond is overridden', () => {
    const h = createHarness({ manualScorePerSecond: 100 }); // +15 over SCORING default 85
    emitManualStart(h, 'manual');
    h.scoring.tick(1);
    expect(h.scoring.getState().combo.entries[0].points).toBe(MANUAL.manualScoreRate + 15); // 110
    emitManualStart(h, 'nose');
    h.scoring.tick(1);
    expect(h.scoring.getState().combo.entries[1].points).toBe(MANUAL.noseScoreRate + 15); // 145
  });
});

// ---------------------------------------------------------------------------
// Landing grace, banking, bail, reset, gaps, dispose, tuning
// ---------------------------------------------------------------------------

describe('ScoringSystem — grace, banking, bail and lifecycle', () => {
  it('a new trick before landing grace expires continues the combo instead of banking', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitLand(h, true, 0.5);
    h.scoring.tick(1);
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.timer).toBeCloseTo(0.35, 10);
    expect(h.banked).toHaveLength(0);

    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    s = h.scoring.getState();
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.entries).toHaveLength(2);
    expect(s.combo.basePoints).toBe(180);
    expect(s.combo.multiplier).toBe(2);
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(h.scoring.getComboScore()).toBe(360);

    h.scoring.tick(3); // no expiry while airborne
    expect(h.scoring.getState().combo.active).toBe(true);
    expect(h.banked).toHaveLength(0);

    emitLand(h, true, 0.5);
    h.scoring.tick(SCORING.landingGrace - 0.02);
    expect(h.scoring.getState().combo.active).toBe(true);
    expect(h.banked).toHaveLength(0);
    h.scoring.tick(0.03);
    s = h.scoring.getState();
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 360, multiplier: 2, total: 360, trickCount: 2 });
    expect(s.totalScore).toBe(360);
    expect(s.bestSingleTrick).toBe(100);
    expect(s.tricksLanded).toBe(2);
    expect(s.combo.active).toBe(false);
  });

  it('banks landing-created tricks even when trick:completed arrives after player:land in the same step', () => {
    const h = createHarness();

    // Order B: clean landing first, then rotation trick:completed at the same sim clock.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitLand(h, true, 0.5);
    emitTrick(h, { definitionId: 'frontside-180', name: 'Frontside 180', category: 'rotation', points: 120 });
    let s = h.scoring.getState();
    expect(s.combo.entries).toHaveLength(2);
    expect(s.combo.phase).toBe('landing');
    expect(s.combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
    expect(s.combo.basePoints).toBe(220);
    expect(s.combo.multiplier).toBe(2);
    expect(h.scoring.getComboScore()).toBe(528); // 220 x 2 x 1.2
    h.scoring.tick(SCORING.landingGrace);
    s = h.scoring.getState();
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toMatchObject({ points: 528, multiplier: 2, total: 528, trickCount: 2 });
    expect(s.combo.active).toBe(false);

    // Order A: rotation trick first (airborne), then player:land.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'frontside-180', name: 'Frontside 180', category: 'rotation', points: 120 });
    expect(h.scoring.getState().combo.phase).toBe('tricks');
    emitLand(h, true, 0.5);
    expect(h.scoring.getState().combo.phase).toBe('landing');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(2);
    expect(h.banked[1]).toMatchObject({ points: 528, total: 1056, trickCount: 2 });

    // Rotation-only trick landing with no active combo yet: starts in 'landing' and banks.
    emitLand(h, true, 0.4);
    emitTrick(h, { definitionId: 'backside-180', name: 'Backside 180', category: 'rotation', points: 120 });
    s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('landing');
    h.scoring.tick(SCORING.landingGrace);
    expect(h.banked).toHaveLength(3);
    expect(h.banked[2]).toMatchObject({ points: 180, multiplier: 1.5, total: 1236, trickCount: 1 });

    // After a tick the landing window has closed: a later trick is airborne ('tricks').
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    h.scoring.tick(0.5);
    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    expect(h.scoring.getState().combo.phase).toBe('tricks');
    expect(h.scoring.getState().combo.timer).toBeCloseTo(SCORING.landingGrace, 10);
  });

  it('a dirty landing does not start grace; the combo waits for bail and is lost, not banked', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitLand(h, false, 0.4);
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.timer).toBe(SCORING.landingGrace);
    expect(s.combo.airSeconds).toBe(0);
    h.scoring.tick(3);
    expect(h.banked).toHaveLength(0);
    expect(s.totalScore).toBe(0);

    emitBail(h, 'rotation');
    s = h.scoring.getState();
    expect(h.lost).toHaveLength(1);
    expect(h.lost[0]).toEqual({ type: 'combo:lost', points: 150, reason: 'rotation' });
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(0);
    expect(s.bailPenalty).toBe(0);
  });

  it('bail loses the active combo, subtracts the penalty (floor 0) and tracks total bailPenalty', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'pop-shove-it', name: 'Pop Shove-it', category: 'shove', points: 80 });
    emitTrick(h, { definitionId: 'indy', name: 'Indy Grab', category: 'grab', points: 50 });
    landAndBank(h, 0.7);
    let s = h.scoring.getState();
    // 230 base x 2.5 x 1.4 = 805
    expect(s.totalScore).toBe(805);
    expect(s.bestCombo).toBe(805);
    expect(s.bestSingleTrick).toBe(100);
    expect(s.tricksLanded).toBe(3);

    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    expect(h.scoring.getComboScore()).toBe(120);
    emitBail(h, 'impact');
    s = h.scoring.getState();
    expect(s.totalScore).toBe(605);
    expect(s.bailPenalty).toBe(200);
    expect(s.bestCombo).toBe(805);
    expect(s.tricksLanded).toBe(3);
    expect(s.combo.active).toBe(false);
    expect(s.combo.entries).toHaveLength(0);
    expect(h.lost).toHaveLength(1);
    expect(h.lost[0]).toEqual({ type: 'combo:lost', points: 120, reason: 'impact' });

    // Bank another combo, then bail with no active combo: penalty still applies, no combo:lost.
    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    landAndBank(h, 0.4);
    expect(h.scoring.getState().totalScore).toBe(725);

    emitBail(h, 'fall');
    s = h.scoring.getState();
    expect(s.totalScore).toBe(525);
    expect(s.bailPenalty).toBe(400);
    expect(h.lost).toHaveLength(1);

    emitBail(h, 'outofbounds');
    expect(h.scoring.getState().totalScore).toBe(325);
    expect(h.scoring.getState().bailPenalty).toBe(600);

    emitBail(h, 'outofbounds');
    expect(h.scoring.getState().totalScore).toBe(125);
    expect(h.scoring.getState().bailPenalty).toBe(800);

    // Floored at zero: only the 125 remaining points are deducted.
    emitBail(h, 'outofbounds');
    s = h.scoring.getState();
    expect(s.totalScore).toBe(0);
    expect(s.bailPenalty).toBe(925);
    emitBail(h, 'outofbounds');
    expect(h.scoring.getState().totalScore).toBe(0);
    expect(h.scoring.getState().bailPenalty).toBe(925);
    expect(h.lost).toHaveLength(1);
  });

  it('bankCombo forces an immediate bank and is a no-op when no combo is active', () => {
    const h = createHarness();
    h.scoring.bankCombo();
    expect(h.banked).toHaveLength(0);
    expect(h.scoring.getState().totalScore).toBe(0);

    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    expect(h.scoring.getState().combo.phase).toBe('tricks');
    h.scoring.bankCombo();
    expect(h.banked).toHaveLength(1);
    expect(h.banked[0]).toEqual({
      type: 'combo:banked',
      points: 150,
      multiplier: 1.5,
      total: 150,
      comboScore: 150,
      trickCount: 1,
    });
    expect(h.scoring.getState().combo.active).toBe(false);
    expect(h.scoring.getState().totalScore).toBe(150);

    h.scoring.bankCombo(); // idempotent
    expect(h.banked).toHaveLength(1);
    expect(h.scoring.getState().totalScore).toBe(150);

    // Forced bank during a manual includes accrued points and stops accrual.
    emitManualStart(h, 'manual');
    h.scoring.tick(1);
    expect(h.scoring.getState().combo.entries[0].points).toBe(95);
    h.scoring.bankCombo();
    expect(h.banked).toHaveLength(2);
    expect(h.banked[1]).toMatchObject({ points: 143, multiplier: 1.5, total: 293, trickCount: 1 });
    expect(h.scoring.getState().totalScore).toBe(293);

    h.scoring.tick(2);
    emitManualEnd(h, 2, true, 'manual'); // stale end after forced bank is ignored
    h.scoring.tick(SCORING.landingGrace);
    expect(h.scoring.getState().totalScore).toBe(293);
    expect(h.banked).toHaveLength(2);
    expect(h.scoring.getState().combo.active).toBe(false);
  });

  it('cancelCombo discards silently by default; cancelCombo(true) / loseCombo forfeit like a bail', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    landAndBank(h); // total 150
    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'flip', points: 80 });
    const eventsBefore = h.all.length;
    h.scoring.cancelCombo(); // e.g. teleport to a session marker: no penalty, no events
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(150);
    expect(s.bailPenalty).toBe(0);
    expect(h.all.length).toBe(eventsBefore);
    expect(h.lost).toHaveLength(0);
    h.scoring.tick(SCORING.landingGrace * 2);
    expect(h.scoring.getState().totalScore).toBe(150);

    // cancelCombo(true) forfeits: penalty deducted, combo:lost emitted, accrual stops.
    emitManualStart(h, 'manual');
    h.scoring.tick(1);
    h.scoring.cancelCombo(true, 'marker');
    s = h.scoring.getState();
    expect(s.combo.active).toBe(false);
    expect(s.totalScore).toBe(0); // 150 - 200 floored
    expect(s.bailPenalty).toBe(150);
    expect(h.lost).toEqual([{ type: 'combo:lost', points: 143, reason: 'marker' }]);
    h.scoring.tick(1);
    expect(h.scoring.getState().totalScore).toBe(0);

    // loseCombo is the direct forfeit form; it is a no-op without an active combo.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    h.scoring.loseCombo('reset');
    s = h.scoring.getState();
    expect(s.combo.active).toBe(false);
    expect(h.lost).toHaveLength(2);
    expect(h.lost[1]).toEqual({ type: 'combo:lost', points: 150, reason: 'reset' });
    h.scoring.loseCombo('reset');
    expect(h.lost).toHaveLength(2);
  });

  it('resetRun clears the run and combo state without emitting events, and preserves the clock', () => {
    const h = createHarness();
    h.scoring.tick(2.5);
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    landAndBank(h, 0.5);
    const firstAt = h.scoring.getState().lastBanked?.at ?? 0;
    expect(firstAt).toBeCloseTo(2.5 + SCORING.landingGrace, 10);
    expect(h.scoring.getState().totalScore).toBe(150);

    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitBail(h, 'impact');
    expect(h.scoring.getState().bailPenalty).toBe(150);
    emitGrindStart(h, '50-50');
    h.scoring.tick(1);
    const eventsBeforeReset = h.all.length;

    h.scoring.resetRun();
    const s = h.scoring.getState();
    expect(s.totalScore).toBe(0);
    expect(s.bestCombo).toBe(0);
    expect(s.bestSingleTrick).toBe(0);
    expect(s.lastBanked).toBeNull();
    expect(s.bailPenalty).toBe(0);
    expect(s.tricksLanded).toBe(0);
    expect(s.combo).toEqual({
      active: false,
      phase: 'none',
      entries: [],
      basePoints: 0,
      multiplier: 1,
      timer: 0,
      maxTimer: 0,
      grindSeconds: 0,
      manualSeconds: 0,
      airSeconds: 0,
      lastCategory: null,
    });
    expect(h.all.length).toBe(eventsBeforeReset); // no combo:lost / combo:banked emitted
    expect(h.lost).toHaveLength(1);

    // Stale grind:end after reset is ignored; ticks do nothing.
    emitGrindEnd(h, 1, true);
    h.scoring.tick(SCORING.landingGrace);
    expect(h.scoring.getState().totalScore).toBe(0);
    expect(h.banked).toHaveLength(1);

    // Repeat history was cleared, and the internal clock kept running.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    expect(h.scoring.getState().combo.entries[0]).toMatchObject({ points: 100, repeatCount: 0 });
    landAndBank(h, 0.5);
    const s2 = h.scoring.getState();
    expect(s2.totalScore).toBe(150);
    expect(s2.lastBanked?.at ?? 0).toBeGreaterThan(firstAt);
    expect(s2.lastBanked?.at ?? 0).toBeCloseTo(firstAt + 1 + SCORING.landingGrace + SCORING.landingGrace, 8);
  });

  it('adds gap bonuses as gap-category entries with repeat penalty, variety and optional toast', () => {
    const h = createHarness();
    h.scoring.addGapBonus('Pier Gap', 150);
    let s = h.scoring.getState();
    expect(s.combo.active).toBe(true);
    expect(s.combo.phase).toBe('tricks');
    expect(s.combo.entries).toEqual([
      { trickId: 'pier-gap', name: 'Pier Gap', points: 150, category: 'gap', repeatCount: 0 },
    ]);
    expect(s.combo.lastCategory).toBe('gap');
    expect(s.combo.basePoints).toBe(150);
    expect(s.combo.multiplier).toBe(1.5);
    expect(h.scoring.getComboScore()).toBe(225);
    expect(h.toasts).toEqual([
      { type: 'ui:toast', text: 'Pier Gap +150', tone: 'success', duration: 1.6 },
    ]);
    // No fake trick:completed event is emitted for gaps.
    expect(h.all.some((e) => e.type === 'trick:completed')).toBe(false);

    h.scoring.addGapBonus('Pier Gap', 150, false);
    s = h.scoring.getState();
    expect(s.combo.entries[1]).toEqual({
      trickId: 'pier-gap',
      name: 'Pier Gap',
      points: 93, // floor(150 x 0.62)
      category: 'gap',
      repeatCount: 1,
    });
    expect(s.combo.basePoints).toBe(243);
    expect(s.combo.multiplier).toBe(2);
    expect(h.scoring.getComboScore()).toBe(486);
    expect(h.toasts).toHaveLength(1); // emit=false suppresses the toast

    h.scoring.addGapBonus('Planter Gap', 100);
    s = h.scoring.getState();
    expect(s.combo.entries[2]).toMatchObject({ name: 'Planter Gap', points: 100, repeatCount: 0, category: 'gap' });
    expect(s.combo.basePoints).toBe(343);
    expect(s.combo.multiplier).toBe(2.5);
    expect(h.scoring.getComboScore()).toBe(858); // 343 x 2.5 = 857.5 -> 858; single category
    expect(h.toasts).toHaveLength(2);

    h.scoring.addTrickEntry('Kickflip', 'flip', 100.9); // floored to 100
    s = h.scoring.getState();
    expect(s.combo.entries[3]).toMatchObject({
      trickId: 'kickflip',
      name: 'Kickflip',
      points: 100,
      category: 'flip',
      repeatCount: 0,
    });
    expect(calculateVarietyBonus(s.combo.entries)).toBeCloseTo(0.2, 10);
    expect(s.combo.basePoints).toBe(443);
    expect(s.combo.multiplier).toBe(3);
    expect(h.scoring.getComboScore()).toBe(1595); // 443 x 3 x 1.2 = 1594.8 -> 1595

    // Direct entries share repeat history with trick events of the same trick.
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    s = h.scoring.getState();
    expect(s.combo.entries[4]).toMatchObject({ trickId: 'kickflip', points: 62, repeatCount: 1 });
  });

  it('honours custom tuning overrides', () => {
    const h = createHarness({
      multiplierStep: 1,
      maxMultiplier: 3,
      landingGrace: 0.5,
      repeatPenalty: 0.5,
      varietyBonus: 0.25,
      maxVarietyBonus: 0.5,
      bailPenalty: 100,
      grindScorePerSecond: 50,
    });
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    let s = h.scoring.getState();
    expect(s.combo.multiplier).toBe(2); // 1 + 1 x 1
    expect(s.combo.timer).toBeCloseTo(0.5, 10);
    expect(s.combo.maxTimer).toBeCloseTo(0.5, 10);
    emitLand(h, true, 0.4);
    h.scoring.tick(0.49);
    expect(h.banked).toHaveLength(0);
    h.scoring.tick(0.02);
    expect(h.banked[0]).toMatchObject({ points: 200, multiplier: 2, total: 200 });

    // Repeat factor 0.5, multiplier cap 3, variety 0.25 per extra category (cap 0.5).
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    emitTrick(h, { definitionId: 'indy', name: 'Indy Grab', category: 'grab', points: 40 });
    s = h.scoring.getState();
    expect(s.combo.entries.map((e) => e.points)).toEqual([100, 50, 25, 40]);
    expect(s.combo.multiplier).toBe(3); // 1 + 4 capped at 3
    expect(calculateVarietyBonus(s.combo.entries, { varietyBonus: 0.25, maxVarietyBonus: 0.5 })).toBeCloseTo(0.25, 10);
    expect(h.scoring.getComboScore()).toBe(806); // 215 x 3 x 1.25 = 806.25 -> 806

    emitBail(h, 'impact');
    s = h.scoring.getState();
    expect(s.totalScore).toBe(100); // 200 - 100
    expect(s.bailPenalty).toBe(100);
    expect(h.lost[0].points).toBe(806);

    emitGrindStart(h, '50-50');
    h.scoring.tick(1);
    expect(h.scoring.getState().combo.entries[0].points).toBe(75); // 25 + 50/s
    emitGrindEnd(h, 1, true);
    h.scoring.tick(0.5);
    expect(h.banked[h.banked.length - 1]).toMatchObject({ points: 150, total: 250 }); // 75 x 2
  });

  it('accepts the shared SCORING table as tuning', () => {
    const events = new EventBus();
    const scoring = new ScoringSystem(events, { tuning: SCORING });
    events.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 't1',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 100,
      quality: 1,
    });
    expect(scoring.getState().combo.multiplier).toBe(1.5);
    expect(scoring.getComboScore()).toBe(150);
  });

  it('dispose unsubscribes from the bus, makes the system inert and is idempotent', () => {
    const h = createHarness();
    emitTrick(h, { definitionId: 'kickflip', name: 'Kickflip', category: 'flip', points: 100 });
    const before = JSON.stringify(h.scoring.getState());
    h.scoring.dispose();
    h.scoring.dispose(); // idempotent

    emitTrick(h, { definitionId: 'heelflip', name: 'Heelflip', category: 'shove', points: 80 });
    emitLand(h, true, 0.5);
    emitBail(h, 'impact');
    h.scoring.tick(SCORING.landingGrace * 2);
    h.scoring.bankCombo();
    h.scoring.addTrickEntry('Ollie', 'ollie', 25);
    h.scoring.addGapBonus('Gap', 100);
    expect(JSON.stringify(h.scoring.getState())).toBe(before);
    expect(h.banked).toHaveLength(0);
    expect(h.lost).toHaveLength(0);
    expect(h.toasts).toHaveLength(0);

    // Event handlers were actually removed from the bus.
    const bus = new EventBus();
    const scoring = new ScoringSystem(bus);
    scoring.dispose();
    bus.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 't',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 100,
      quality: 1,
    });
    expect(scoring.getState().combo.active).toBe(false);
  });
});
