import { describe, expect, it } from 'vitest';
import type { GameEvent, InputSnapshot, PlayerState } from '../src/contracts';
import { emptyInputSnapshot } from '../src/contracts';
import { EventBus } from '../src/core/EventBus';
import { TUTORIAL_STEPS, TutorialSystem } from '../src/tutorial';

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

function makeInput(steer = 0, brakeAxis = 0): InputSnapshot {
  const input = emptyInputSnapshot();
  input.steer = steer;
  input.brakeAxis = brakeAxis;
  return input;
}

function advanceFlash(system: TutorialSystem): void {
  system.tick(0.95, makePlayer(), makeInput());
}

describe('TutorialSystem', () => {
  it('exposes the nine contract tutorial steps in order', () => {
    expect(TUTORIAL_STEPS.map((step) => step.id)).toEqual([
      'push',
      'carve',
      'brake',
      'ollie',
      'flip',
      'grind',
      'manual',
      'combo',
      'marker',
    ]);
    for (const step of TUTORIAL_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.instruction.length).toBeGreaterThan(10);
      expect(step.successText.length).toBeGreaterThan(0);
    }
  });

  it('progresses through all nine steps with player state and synthetic events', () => {
    const bus = new EventBus();
    const system = new TutorialSystem(bus);
    const stepEvents: Extract<GameEvent, { type: 'tutorial:step' }>[] = [];
    let completions = 0;
    bus.on('tutorial:step', (event) => stepEvents.push(event));
    bus.on('tutorial:completed', () => {
      completions += 1;
    });

    system.start();
    expect(system.isActive()).toBe(true);
    expect(stepEvents).toHaveLength(1);
    expect(stepEvents[0]).toMatchObject({
      stepId: 'push',
      index: 0,
      total: 9,
    });
    expect(system.getHudState()).toMatchObject({
      active: true,
      stepId: 'push',
      stepIndex: 0,
      total: 9,
      completed: false,
    });

    // Push.
    const rolling = makePlayer({ grounded: true, speed: 5, pushing: true });
    system.tick(1 / 120, rolling, makeInput());
    const pushFlash = system.getHudState();
    expect(pushFlash?.successFlash).toBeGreaterThan(0);
    expect(pushFlash?.instruction).toBe(TUTORIAL_STEPS[0].successText);
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('carve');

    // Carve: hold steer while rolling for 0.45 s.
    system.tick(0.25, makePlayer({ speed: 5 }), makeInput(0.8));
    system.tick(0.25, makePlayer({ speed: 5 }), makeInput(0.8));
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('brake');

    // Brake: hold the brake while rolling.
    system.tick(0.15, makePlayer({ speed: 4, braking: true }), makeInput(0, 1));
    system.tick(0.15, makePlayer({ speed: 3.4, braking: true }), makeInput(0, 1));
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('ollie');

    // Ollie via gameplay event.
    bus.emit('player:jump', { type: 'player:jump', kind: 'ollie', charge: 0.4 });
    system.tick(1 / 120, makePlayer({ grounded: false, airTime: 0.2 }), makeInput());
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('flip');

    // Flip via trick event.
    bus.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 'kickflip-1',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 120,
      quality: 1,
    });
    system.tick(1 / 120, makePlayer({ grounded: false, airTime: 0.3 }), makeInput());
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('grind');

    // Grind end event.
    bus.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-1',
      duration: 0.6,
      distance: 3,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 5,
      reason: 'ended',
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('manual');

    // Manual end event.
    bus.emit('manual:end', {
      type: 'manual:end',
      kind: 'manual',
      duration: 0.6,
      success: true,
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('combo');

    // Combo bank with two entries.
    bus.emit('combo:banked', {
      type: 'combo:banked',
      points: 500,
      multiplier: 2,
      total: 500,
      comboScore: 500,
      trickCount: 2,
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    advanceFlash(system);
    expect(stepEvents.at(-1)?.stepId).toBe('marker');

    // Marker placed then returned.
    bus.emit('session:markerPlaced', {
      type: 'session:markerPlaced',
      markerId: 'marker-1',
      index: 0,
      position: { x: 0, y: 0, z: 0 },
      label: 'Marker 1',
    });
    bus.emit('session:markerReturned', {
      type: 'session:markerReturned',
      markerId: 'marker-1',
      position: { x: 0, y: 0, z: 0 },
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    expect(system.getHudState()?.successFlash).toBeGreaterThan(0);
    advanceFlash(system);

    expect(completions).toBe(1);
    expect(system.isActive()).toBe(false);
    expect(stepEvents).toHaveLength(9);
    expect(stepEvents.map((event) => event.stepId)).toEqual([
      'push',
      'carve',
      'brake',
      'ollie',
      'flip',
      'grind',
      'manual',
      'combo',
      'marker',
    ]);
    const finalHud = system.getHudState();
    expect(finalHud).toMatchObject({
      active: false,
      completed: true,
      stepId: 'marker',
      stepIndex: 8,
      total: 9,
      successFlash: 1,
    });
    expect(finalHud?.instruction).toBe(TUTORIAL_STEPS[8].successText);
    system.dispose();
  });

  it('detects a held manual and a speed drop without waiting for end events', () => {
    const bus = new EventBus();
    const system = new TutorialSystem(bus);
    const steps: string[] = [];
    bus.on('tutorial:step', (event) => steps.push(event.stepId));

    system.start('brake');
    // First tick establishes the previous speed; the sharp drop counts as braking.
    system.tick(1 / 120, makePlayer({ speed: 6 }), makeInput());
    system.tick(1 / 120, makePlayer({ speed: 4 }), makeInput());
    expect(system.getHudState()?.successFlash).toBeGreaterThan(0);
    advanceFlash(system);

    system.start('manual');
    system.tick(0.2, makePlayer({ mode: 'manual', manualKind: 'manual' }), makeInput());
    expect(system.getHudState()?.successFlash).toBe(0);
    system.tick(0.25, makePlayer({ mode: 'manual', manualKind: 'manual' }), makeInput());
    expect(system.getHudState()?.successFlash).toBeGreaterThan(0);
    advanceFlash(system);
    expect(steps.at(-1)).toBe('combo');
    system.dispose();
  });

  it('supports starting from a step, skipping, stopping and disposing', () => {
    const bus = new EventBus();
    const system = new TutorialSystem(bus);
    const steps: Extract<GameEvent, { type: 'tutorial:step' }>[] = [];
    let completions = 0;
    bus.on('tutorial:step', (event) => steps.push(event));
    bus.on('tutorial:completed', () => {
      completions += 1;
    });

    system.start('grind');
    expect(steps.at(-1)).toMatchObject({ stepId: 'grind', index: 5, total: 9 });
    expect(system.getHudState()?.stepIndex).toBe(5);

    system.skipStep();
    expect(steps.at(-1)?.stepId).toBe('manual');
    system.skipStep();
    expect(steps.at(-1)?.stepId).toBe('combo');
    system.skipStep();
    expect(steps.at(-1)?.stepId).toBe('marker');
    system.skipStep();
    expect(completions).toBe(1);
    expect(system.isActive()).toBe(false);
    system.skipStep();
    expect(completions).toBe(1);

    system.start();
    expect(system.isActive()).toBe(true);
    expect(system.getHudState()?.completed).toBe(false);
    system.stop();
    expect(system.isActive()).toBe(false);
    expect(system.getHudState()).toBeNull();

    system.start('push');
    system.dispose();
    expect(system.isActive()).toBe(false);
    expect(system.getHudState()).toBeNull();
    bus.emit('player:jump', { type: 'player:jump', kind: 'ollie', charge: 1 });
    system.tick(1 / 120, makePlayer({ grounded: false, airTime: 1 }), makeInput());
    expect(system.getHudState()).toBeNull();
  });

  it('ignores events that belong to a different tutorial step', () => {
    const bus = new EventBus();
    const system = new TutorialSystem(bus);
    system.start('push');

    bus.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-1',
      duration: 1,
      distance: 4,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 4,
      reason: 'ended',
    });
    bus.emit('combo:banked', {
      type: 'combo:banked',
      points: 300,
      multiplier: 2,
      total: 300,
      comboScore: 300,
      trickCount: 3,
    });
    system.tick(1 / 120, makePlayer({ speed: 1 }), makeInput());
    expect(system.getHudState()?.successFlash).toBe(0);
    expect(system.getHudState()?.stepId).toBe('push');

    system.stop();
    system.start('combo');
    bus.emit('combo:banked', {
      type: 'combo:banked',
      points: 300,
      multiplier: 2,
      total: 300,
      comboScore: 300,
      trickCount: 1,
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    expect(system.getHudState()?.successFlash).toBe(0);
    bus.emit('combo:banked', {
      type: 'combo:banked',
      points: 300,
      multiplier: 2,
      total: 300,
      comboScore: 300,
      trickCount: 2,
    });
    system.tick(1 / 120, makePlayer(), makeInput());
    expect(system.getHudState()?.successFlash).toBeGreaterThan(0);
    system.dispose();
  });
});
