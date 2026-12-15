import { describe, expect, it } from 'vitest';
import {
  emptyInputSnapshot,
  type ActionName,
  type InputSnapshot,
} from '../src/contracts';
import { TRICKS } from '../src/config/tuning';
import {
  getTrickDefinition,
  resolveTrickId,
  TRICK_DEFINITION_MAP,
  TRICK_DEFINITIONS,
  TrickEngine,
  type TrickEngineOutput,
  type TrickInputContext,
} from '../src/tricks';

const DT = 1 / 120;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInput(pressed: ActionName[] = [], held: ActionName[] = []): InputSnapshot {
  const snap = emptyInputSnapshot();
  const actions = snap.actions as Record<ActionName, boolean>;
  const pressedSet = snap.pressed as Set<ActionName>;
  for (const a of held) actions[a] = true;
  for (const a of pressed) {
    actions[a] = true;
    pressedSet.add(a);
  }
  return snap;
}

interface CtxOpts {
  tick?: number;
  airTime?: number;
  steer?: number;
  yawDelta?: number;
  grabbing?: boolean;
  airborne?: boolean;
  pressed?: ActionName[];
  held?: ActionName[];
  input?: InputSnapshot;
  timeToLand?: number;
}

function makeCtx(opts: CtxOpts = {}): TrickInputContext {
  const ctx: TrickInputContext = {
    tick: opts.tick ?? 0,
    airTime: opts.airTime ?? 0.2,
    speed: 8,
    steer: opts.steer ?? 0,
    yawDelta: opts.yawDelta ?? 0,
    grabbing: opts.grabbing ?? false,
    input: opts.input ?? makeInput(opts.pressed ?? [], opts.held ?? []),
    airborne: opts.airborne ?? true,
  };
  if (opts.timeToLand !== undefined) ctx.timeToLand = opts.timeToLand;
  return ctx;
}

interface StepOpts {
  pressed?: ActionName[];
  held?: ActionName[];
  steer?: number;
  grabbing?: boolean;
  yawDelta?: number;
  timeToLand?: number;
}

/** Small deterministic airborne driver: advances tick/airTime/yaw on every step. */
class AirSim {
  readonly engine: TrickEngine;
  tick = 0;
  airTime = 0;
  yaw = 0;

  constructor(engine = new TrickEngine()) {
    this.engine = engine;
  }

  step(dt: number = DT, opts: StepOpts = {}): TrickEngineOutput {
    this.tick += 1;
    this.airTime += dt;
    const yawDelta = opts.yawDelta ?? 0;
    this.yaw += yawDelta;
    return this.engine.step(
      dt,
      makeCtx({
        tick: this.tick,
        airTime: this.airTime,
        steer: opts.steer ?? 0,
        yawDelta,
        grabbing: opts.grabbing ?? false,
        input: makeInput(opts.pressed ?? [], opts.held ?? []),
        airborne: true,
        timeToLand: opts.timeToLand,
      }),
    );
  }

  run(count: number, opts: StepOpts = {}): TrickEngineOutput[] {
    const outs: TrickEngineOutput[] = [];
    for (let i = 0; i < count; i++) outs.push(this.step(DT, opts));
    return outs;
  }
}

function emptyOut(out: TrickEngineOutput): boolean {
  return (
    out.started.length === 0 &&
    out.completed.length === 0 &&
    out.active === null &&
    out.failed === false
  );
}

const REQUIRED_NAMES: Readonly<Record<string, string>> = {
  ollie: 'Ollie',
  nollie: 'Nollie',
  kickflip: 'Kickflip',
  heelflip: 'Heelflip',
  'pop-shove-it': 'Pop Shove-it',
  'frontside-shove-it': 'Frontside Shove-it',
  'varial-kickflip': 'Varial Kickflip',
  '360-flip': '360 Flip',
  indy: 'Indy Grab',
  melon: 'Melon Grab',
  '50-50': '50-50',
  boardslide: 'Boardslide',
  nosegrind: 'Nosegrind',
  '5-0': '5-0 Grind',
  crooked: 'Crooked Grind',
  manual: 'Manual',
  'nose-manual': 'Nose Manual',
  'frontside-180': 'Frontside 180',
  'backside-180': 'Backside 180',
  'frontside-360': 'Frontside 360',
  'backside-360': 'Backside 360',
  'frontside-540': 'Frontside 540',
  'backside-540': 'Backside 540',
  gap: 'Gap',
};

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

describe('TRICK_DEFINITIONS', () => {
  it('contains every required trick id + exact name, unique, with positive scores', () => {
    expect(TRICK_DEFINITIONS).toHaveLength(Object.keys(REQUIRED_NAMES).length);

    const ids = new Set<string>();
    const names = new Set<string>();
    for (const def of TRICK_DEFINITIONS) {
      expect(ids.has(def.id)).toBe(false);
      expect(names.has(def.name)).toBe(false);
      ids.add(def.id);
      names.add(def.name);

      expect(Number.isFinite(def.baseScore)).toBe(true);
      expect(def.baseScore).toBeGreaterThan(0);
      expect(Number.isFinite(def.duration)).toBe(true);
      expect(def.duration).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(def.flipTurns)).toBe(true);
      expect(Number.isFinite(def.shoveTurns)).toBe(true);
      expect(TRICK_DEFINITION_MAP.get(def.id)).toBe(def);
    }

    for (const [id, name] of Object.entries(REQUIRED_NAMES)) {
      const def = getTrickDefinition(id);
      expect(def, `missing definition for ${id}`).toBeDefined();
      expect(def!.id).toBe(id);
      expect(def!.name).toBe(name);
      expect(TRICK_DEFINITION_MAP.get(id)).toBe(def);
    }
  });

  it('uses sensible categories, tuning durations and flip/shove turn counts', () => {
    expect(getTrickDefinition('ollie')!.category).toBe('ollie');
    expect(getTrickDefinition('kickflip')!.category).toBe('flip');
    expect(getTrickDefinition('heelflip')!.category).toBe('flip');
    expect(getTrickDefinition('pop-shove-it')!.category).toBe('shove');
    expect(getTrickDefinition('frontside-shove-it')!.category).toBe('shove');
    expect(getTrickDefinition('360-flip')!.category).toBe('flip');
    expect(getTrickDefinition('indy')!.category).toBe('grab');
    expect(getTrickDefinition('melon')!.category).toBe('grab');
    expect(getTrickDefinition('50-50')!.category).toBe('grind');
    expect(getTrickDefinition('manual')!.category).toBe('manual');
    expect(getTrickDefinition('frontside-180')!.category).toBe('rotation');
    expect(getTrickDefinition('gap')!.category).toBe('gap');

    const kickflip = getTrickDefinition('kickflip')!;
    expect(kickflip.duration).toBe(TRICKS.flipDuration);
    expect(kickflip.flipAxis).toBe('kick');
    expect(kickflip.flipTurns).toBe(1);
    expect(kickflip.shoveTurns).toBe(0);
    expect(kickflip.visual).toBe('kickflip');

    const heelflip = getTrickDefinition('heelflip')!;
    expect(heelflip.flipAxis).toBe('heel');
    expect(heelflip.visual).toBe('heelflip');

    const tre = getTrickDefinition('360-flip')!;
    expect(tre.duration).toBe(TRICKS.treFlipDuration);
    expect(tre.flipTurns).toBe(1);
    expect(tre.shoveTurns).toBe(1);
    expect(tre.visual).toBe('treflip');
    expect(tre.baseScore).toBeGreaterThan(kickflip.baseScore);

    const varial = getTrickDefinition('varial-kickflip')!;
    expect(varial.duration).toBe(TRICKS.varialDuration);
    expect(varial.flipTurns).toBe(1);
    expect(varial.shoveTurns).toBe(1);
    expect(varial.visual).toBe('varial');

    const pop = getTrickDefinition('pop-shove-it')!;
    expect(pop.duration).toBe(TRICKS.shoveDuration);
    expect(pop.shoveTurns).toBe(1);
    expect(pop.flipTurns).toBe(0);
    expect(getTrickDefinition('frontside-shove-it')!.duration).toBe(TRICKS.fsShoveDuration);

    for (const id of ['indy', 'melon', '50-50', 'boardslide', 'nosegrind', '5-0', 'crooked', 'manual', 'nose-manual']) {
      expect(getTrickDefinition(id)!.duration).toBe(0);
    }
    expect(getTrickDefinition('indy')!.grab).toBe('indy');
    expect(getTrickDefinition('melon')!.grab).toBe('melon');
    expect(getTrickDefinition('indy')!.baseScore).toBe(TRICKS.grabScorePerSecond);

    expect(getTrickDefinition('frontside-180')!.baseScore).toBe(TRICKS.rotation180Score);
    expect(getTrickDefinition('backside-180')!.baseScore).toBe(TRICKS.rotation180Score);
    expect(getTrickDefinition('frontside-360')!.baseScore).toBe(TRICKS.rotation360Score);
    expect(getTrickDefinition('backside-360')!.baseScore).toBe(TRICKS.rotation360Score);
    expect(getTrickDefinition('frontside-540')!.baseScore).toBe(TRICKS.rotation540Score);
    expect(getTrickDefinition('backside-540')!.baseScore).toBe(TRICKS.rotation540Score);
  });

  it('resolves legacy short ids (fs-180, bs-360, ...) and rejects unknown ids', () => {
    expect(resolveTrickId('fs-180')).toBe('frontside-180');
    expect(resolveTrickId('bs-360')).toBe('backside-360');
    expect(resolveTrickId('kickflip')).toBe('kickflip');
    expect(getTrickDefinition('fs-180')).toBe(getTrickDefinition('frontside-180'));
    expect(getTrickDefinition('bs-180')).toBe(getTrickDefinition('backside-180'));
    expect(getTrickDefinition('fs-360')).toBe(getTrickDefinition('frontside-360'));
    expect(getTrickDefinition('bs-360')).toBe(getTrickDefinition('backside-360'));
    expect(getTrickDefinition('fs-540')).toBe(getTrickDefinition('frontside-540'));
    expect(getTrickDefinition('bs-540')).toBe(getTrickDefinition('backside-540'));
    expect(getTrickDefinition('does-not-exist')).toBeUndefined();
    expect(getTrickDefinition('')).toBeUndefined();
  });

  it('exposes definitions from the engine', () => {
    const engine = new TrickEngine();
    expect(engine.definitions.size).toBe(TRICK_DEFINITIONS.length);
    expect(engine.definitions.get('kickflip')).toBe(getTrickDefinition('kickflip'));
    expect(engine.getDefinitions()).toBe(TRICK_DEFINITIONS);
  });
});

// ---------------------------------------------------------------------------
// Recognition
// ---------------------------------------------------------------------------

describe('flip / shove / grab recognition', () => {
  it('recognizes kickflip, heelflip and pop-shove-it', () => {
    const kick = new AirSim().step(DT, { pressed: ['kickflip'] });
    expect(kick.started.map((t) => t.defId)).toEqual(['kickflip']);
    expect(kick.started[0].name).toBe('Kickflip');
    expect(kick.started[0].category).toBe('flip');
    expect(kick.started[0].status).toBe('active');
    expect(kick.active?.defId).toBe('kickflip');

    const heel = new AirSim().step(DT, { pressed: ['heelflip'] });
    expect(heel.started.map((t) => t.defId)).toEqual(['heelflip']);
    expect(heel.started[0].name).toBe('Heelflip');

    const pop = new AirSim().step(DT, { pressed: ['shoveit'], steer: 0 });
    expect(pop.started.map((t) => t.defId)).toEqual(['pop-shove-it']);
    expect(pop.started[0].name).toBe('Pop Shove-it');
  });

  it('steering during shove-it picks Frontside Shove-it vs Pop Shove-it', () => {
    const left = new AirSim().step(DT, { pressed: ['shoveit'], steer: -0.6 });
    expect(left.started.map((t) => t.defId)).toEqual(['frontside-shove-it']);
    expect(left.started[0].name).toBe('Frontside Shove-it');

    const right = new AirSim().step(DT, { pressed: ['shoveit'], steer: 0.6 });
    expect(right.started.map((t) => t.defId)).toEqual(['frontside-shove-it']);

    const inside = new AirSim().step(DT, { pressed: ['shoveit'], steer: 0.2 });
    expect(inside.started.map((t) => t.defId)).toEqual(['pop-shove-it']);
  });

  it('queues one follow-up flip pressed while active and ignores ground presses', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'] });
    const heelWhileActive = sim.step(DT, { pressed: ['heelflip'] });
    // The queued flip does not start immediately; the active kickflip keeps running.
    expect(heelWhileActive.started).toHaveLength(0);
    expect(sim.engine.getPrimary()?.defId).toBe('kickflip');

    // Advance outside the combo-upgrade window but before the flip finishes, then
    // queue a different follow-up (shove-it replaces the queued heelflip).
    sim.run(Math.ceil((TRICKS.comboInputWindow + 0.02) / DT));
    expect(sim.engine.getPrimary()?.defId).toBe('kickflip');
    const shoveWhileActive = sim.step(DT, { pressed: ['shoveit'] });
    expect(shoveWhileActive.started).toHaveLength(0);
    expect(sim.engine.getPrimary()?.defId).toBe('kickflip');

    // When the kickflip completes, the queued shove-it starts on the same step.
    let kickDone = false;
    let queuedStarted = false;
    for (let i = 0; i < 60; i++) {
      const o = sim.step(DT);
      if (o.completed.some((t) => t.defId === 'kickflip')) kickDone = true;
      if (o.started.some((t) => t.defId === 'pop-shove-it')) {
        expect(kickDone).toBe(true);
        queuedStarted = true;
        break;
      }
    }
    expect(kickDone).toBe(true);
    expect(queuedStarted).toBe(true);
    expect(sim.engine.getPrimary()?.defId).toBe('pop-shove-it');

    // Grounded press: nothing starts.
    const engine = new TrickEngine();
    const grounded = engine.step(DT, makeCtx({ pressed: ['kickflip'], airborne: false }));
    expect(emptyOut(grounded)).toBe(true);
    expect(engine.getActive()).toHaveLength(0);
  });

  it('drops a queued follow-up flip when too little air remains to reach the late-catch window', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'] });
    sim.step(DT, { pressed: ['heelflip'] });
    let kickDone = false;
    let heelStarted = false;
    // timeToLand stays below duration * lateCatchMinProgress (~0.216 s).
    for (let i = 0; i < 60; i++) {
      const o = sim.step(DT, { timeToLand: 0.08 });
      if (o.completed.some((t) => t.defId === 'kickflip')) kickDone = true;
      if (o.started.some((t) => t.defId === 'heelflip')) heelStarted = true;
    }
    expect(kickDone).toBe(true);
    expect(heelStarted).toBe(false);
    expect(sim.engine.getPrimary()).toBeNull();
  });

  it('supports same-tick combos: kickflip+shoveit -> 360 Flip, heelflip+shoveit -> Varial Kickflip', () => {
    const tre = new AirSim().step(DT, { pressed: ['kickflip', 'shoveit'] });
    expect(tre.started.map((t) => t.defId)).toEqual(['360-flip']);
    expect(tre.started[0].name).toBe('360 Flip');
    expect(tre.started[0].category).toBe('flip');
    expect(tre.active?.defId).toBe('360-flip');

    const varial = new AirSim().step(DT, { pressed: ['heelflip', 'shoveit'] });
    expect(varial.started.map((t) => t.defId)).toEqual(['varial-kickflip']);
    expect(varial.started[0].name).toBe('Varial Kickflip');
  });

  it('upgrades sequential combos inside comboInputWindow in either order and restarts the timeline', () => {
    // kickflip -> shoveit within window => 360 Flip
    const simA = new AirSim();
    const first = simA.step(DT, { pressed: ['kickflip'] });
    expect(first.started.map((t) => t.defId)).toEqual(['kickflip']);
    simA.run(5); // 0.05 s later
    const upgraded = simA.step(DT, { pressed: ['shoveit'] });
    expect(upgraded.started.map((t) => t.defId)).toEqual(['360-flip']);
    expect(upgraded.active?.defId).toBe('360-flip');
    expect(upgraded.active?.duration).toBe(TRICKS.treFlipDuration);
    expect(upgraded.active!.progress).toBeLessThan(0.05); // timeline restarted

    // finish the 360 Flip timeline and check it completes as 360 Flip with tre points.
    let completed: TrickEngineOutput | null = null;
    for (let i = 0; i < 80 && !completed; i++) {
      const o = simA.step(DT);
      if (o.completed.length > 0) completed = o;
    }
    expect(completed).not.toBeNull();
    expect(completed!.completed.map((t) => t.defId)).toEqual(['360-flip']);
    const treState = completed!.completed[0];
    expect(treState.status).toBe('landed');
    expect(treState.points).toBe(Math.round(treState.baseScore * treState.quality));
    expect(treState.points).toBeGreaterThan(400);

    // heelflip -> shoveit => Varial Kickflip
    const simB = new AirSim();
    simB.step(DT, { pressed: ['heelflip'] });
    simB.run(4);
    const varial = simB.step(DT, { pressed: ['shoveit'] });
    expect(varial.started.map((t) => t.defId)).toEqual(['varial-kickflip']);
    expect(varial.active?.name).toBe('Varial Kickflip');

    // shoveit -> kickflip => 360 Flip
    const simC = new AirSim();
    const shove = simC.step(DT, { pressed: ['shoveit'] });
    expect(shove.started.map((t) => t.defId)).toEqual(['pop-shove-it']);
    simC.run(4);
    const tre2 = simC.step(DT, { pressed: ['kickflip'] });
    expect(tre2.started.map((t) => t.defId)).toEqual(['360-flip']);
    expect(tre2.active?.defId).toBe('360-flip');

    // shoveit -> heelflip => Varial Kickflip
    const simD = new AirSim();
    simD.step(DT, { pressed: ['shoveit'] });
    simD.run(4);
    const varial2 = simD.step(DT, { pressed: ['heelflip'] });
    expect(varial2.started.map((t) => t.defId)).toEqual(['varial-kickflip']);
    expect(varial2.active?.defId).toBe('varial-kickflip');
  });

  it('accepts a partner press just inside comboInputWindow and queues one after it', () => {
    // A partner press shortly before the 220 ms combo window closes upgrades.
    const inside = new AirSim();
    inside.step(DT, { pressed: ['heelflip'] });
    inside.run(Math.floor((TRICKS.comboInputWindow - 0.04) / DT));
    const upgraded = inside.step(DT, { pressed: ['shoveit'] });
    expect(upgraded.started.map((t) => t.defId)).toEqual(['varial-kickflip']);

    // A partner press after the combo window is no longer an upgrade; it is
    // stored as the next queued trick instead.
    const late = new AirSim();
    late.step(DT, { pressed: ['kickflip'] });
    late.run(Math.ceil((TRICKS.comboInputWindow + 0.02) / DT));
    const queued = late.step(DT, { pressed: ['shoveit'] });
    expect(queued.started).toHaveLength(0);
    expect(late.engine.getPrimary()?.defId).toBe('kickflip');

    // Once the kickflip completes, the queued shove starts automatically...
    let kickDone = false;
    let queuedStartStep = -1;
    for (let i = 0; i < 80 && queuedStartStep < 0; i++) {
      const o = late.step(DT);
      if (o.completed.some((t) => t.defId === 'kickflip')) kickDone = true;
      if (o.started.some((t) => t.defId === 'pop-shove-it')) queuedStartStep = i;
    }
    expect(kickDone).toBe(true);
    expect(queuedStartStep).toBeGreaterThanOrEqual(0);
    expect(late.engine.getPrimary()?.defId).toBe('pop-shove-it');

    // After the queued shove finishes, a fresh press starts another trick.
    let shoveDone = false;
    for (let i = 0; i < 80 && !shoveDone; i++) {
      const o = late.step(DT);
      if (o.completed.some((t) => t.defId === 'pop-shove-it')) shoveDone = true;
    }
    expect(shoveDone).toBe(true);
    const next = late.step(DT, { pressed: ['heelflip'] });
    expect(next.started.map((t) => t.defId)).toEqual(['heelflip']);
  });
});

// ---------------------------------------------------------------------------
// Flip timelines & quality
// ---------------------------------------------------------------------------

describe('flip timelines', () => {
  it('advances progress, completes exactly once after the duration, and scores baseScore * quality', () => {
    const sim = new AirSim();
    const start = sim.step(DT, { pressed: ['kickflip'] });
    expect(start.started).toHaveLength(1);
    expect(start.started[0].points).toBe(0);
    expect(start.started[0].progress).toBe(0);

    // Advance to the halfway point of TRICKS.flipDuration.
    const totalSteps = Math.round(TRICKS.flipDuration / DT);
    const halfSteps = Math.round(totalSteps / 2);
    let last: TrickEngineOutput | null = null;
    for (let i = 1; i < halfSteps; i++) last = sim.step(DT);
    expect(last!.completed).toHaveLength(0);
    expect(last!.active?.progress).toBeCloseTo(0.5, 6);
    expect(last!.active?.flipProgress).toBeCloseTo(0.5, 6);
    expect(last!.active?.shoveProgress).toBe(0);

    // Steps half+1 .. total-1 must not complete; the final step completes.
    for (let step = halfSteps + 1; step < totalSteps; step++) {
      const o = sim.step(DT);
      expect(o.completed, `completed too early at step ${step}`).toHaveLength(0);
    }
    const finish = sim.step(DT); // final step
    expect(finish.completed.map((t) => t.defId)).toEqual(['kickflip']);
    const done = finish.completed[0];
    expect(done.status).toBe('landed');
    expect(done.caught).toBe(true);
    expect(done.progress).toBe(1);
    expect(done.flipProgress).toBe(1);
    expect(done.shoveProgress).toBe(0);
    expect(done.quality).toBeGreaterThanOrEqual(0.9);
    expect(done.quality).toBeLessThanOrEqual(1.15);
    expect(done.quality).toBeCloseTo(1.15, 4); // started on the first airborne step
    expect(done.points).toBe(Math.round(done.baseScore * done.quality));
    expect(done.points).toBe(115);
    expect(finish.active).toBeNull();

    // No double completion afterwards.
    const after = sim.step(DT);
    expect(after.completed).toHaveLength(0);
    expect(after.started).toHaveLength(0);
    expect(sim.engine.getActive()).toHaveLength(0);
    expect(sim.engine.getPrimary()).toBeNull();
  });

  it('lowers catch quality for late-started flips and scores heelflip/shove/tre correctly', () => {
    // Late kickflip: jump is already 0.5 s old when flip starts.
    const late = new AirSim();
    late.airTime = 0.5;
    late.step(DT, { pressed: ['kickflip'] });
    let done: TrickEngineOutput | null = null;
    for (let i = 0; i < 80 && !done; i++) {
      const o = late.step(DT);
      if (o.completed.length > 0) done = o;
    }
    expect(done!.completed[0].quality).toBeLessThan(1.15);
    expect(done!.completed[0].quality).toBeGreaterThanOrEqual(0.9);
    expect(done!.completed[0].points).toBe(Math.round(100 * done!.completed[0].quality));

    const heel = new AirSim();
    heel.step(DT, { pressed: ['heelflip'] });
    let heelDone: TrickEngineOutput['completed'] = [];
    for (let i = 0; i < 80 && heelDone.length === 0; i++) heelDone = heel.step(DT).completed;
    expect(heelDone.map((t) => t.defId)).toEqual(['heelflip']);
    expect(heelDone[0].points).toBe(Math.round(100 * heelDone[0].quality));

    // Pop shove-it: shoveProgress advances, flipProgress stays 0, completes in ~TRICKS.shoveDuration.
    const shove = new AirSim();
    shove.step(DT, { pressed: ['shoveit'] });
    let shoveDone: TrickEngineOutput | null = null;
    let steps = 0;
    for (let i = 0; i < 80 && !shoveDone; i++) {
      const o = shove.step(DT);
      steps++;
      if (o.active) {
        expect(o.active.shoveProgress).toBeGreaterThan(0);
        expect(o.active.flipProgress).toBe(0);
      }
      if (o.completed.length > 0) shoveDone = o;
    }
    expect(shoveDone!.completed.map((t) => t.defId)).toEqual(['pop-shove-it']);
    expect(steps).toBeLessThanOrEqual(Math.ceil(TRICKS.shoveDuration / DT) + 2);
    expect(shoveDone!.completed[0].points).toBeGreaterThan(0);

    // 360 Flip: both flipProgress and shoveProgress advance over TRICKS.treFlipDuration.
    const tre = new AirSim();
    tre.step(DT, { pressed: ['kickflip', 'shoveit'] });
    let treDone: TrickEngineOutput | null = null;
    let treSteps = 0;
    let sawBoth = false;
    for (let i = 0; i < 100 && !treDone; i++) {
      const o = tre.step(DT);
      treSteps++;
      if (o.active) {
        expect(o.active.flipProgress).toBeGreaterThan(0);
        expect(o.active.shoveProgress).toBeGreaterThan(0);
        expect(o.active.flipProgress).toBeCloseTo(o.active.shoveProgress, 9);
        sawBoth = true;
      }
      if (o.completed.length > 0) treDone = o;
    }
    expect(sawBoth).toBe(true);
    expect(treDone!.completed.map((t) => t.defId)).toEqual(['360-flip']);
    expect(treDone!.completed[0].duration).toBe(TRICKS.treFlipDuration);
    const treExpected = Math.ceil(TRICKS.treFlipDuration / DT);
    expect(treSteps).toBeGreaterThanOrEqual(treExpected - 2);
    expect(treSteps).toBeLessThanOrEqual(treExpected + 1);
  });

  it('never completes before sufficient air time (ctx.airTime guard)', () => {
    const engine = new TrickEngine();
    const start = engine.step(0.5, makeCtx({ pressed: ['kickflip'], airTime: 0 }));
    expect(start.started.map((t) => t.defId)).toEqual(['kickflip']);
    expect(start.completed).toHaveLength(0);
    expect(engine.getPrimary()?.status).toBe('active');
    expect(engine.getPrimary()?.progress).toBe(1);

    const stillLow = engine.step(0.01, makeCtx({ airTime: 0.03 }));
    expect(stillLow.completed).toHaveLength(0);
    expect(engine.getPrimary()?.defId).toBe('kickflip');

    const nowCaught = engine.step(0.01, makeCtx({ airTime: 0.05 }));
    expect(nowCaught.completed.map((t) => t.defId)).toEqual(['kickflip']);
    expect(nowCaught.active).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Grabs
// ---------------------------------------------------------------------------

describe('grabs', () => {
  it('holds Indy Grab in the air and scores proportional to hold time on release', () => {
    const sim = new AirSim();
    const start = sim.step(DT, { grabbing: true });
    expect(start.started.map((t) => t.defId)).toEqual(['indy']);
    expect(start.started[0].name).toBe('Indy Grab');
    expect(start.active?.defId).toBe('indy');

    // Hold for 60 grabbing steps total (0.5 s).
    const mid = sim.run(29, { grabbing: true })[28];
    expect(mid.active?.defId).toBe('indy');
    expect(mid.completed).toHaveLength(0);
    expect(mid.active?.elapsed).toBeCloseTo(30 * DT, 6);
    sim.run(30, { grabbing: true }); // 60 grabbing steps total

    const release = sim.step(DT, { grabbing: false });
    expect(release.completed.map((t) => t.defId)).toEqual(['indy']);
    const grab = release.completed[0];
    expect(grab.status).toBe('landed');
    expect(grab.caught).toBe(true);
    expect(grab.elapsed).toBeCloseTo(0.5, 6);
    expect(grab.quality).toBeGreaterThan(0.9);
    expect(grab.quality).toBeLessThanOrEqual(1.15);
    const expectedQuality = Math.round((0.9 + 0.25 * ((grab.elapsed - TRICKS.grabMinTime) / (1 - TRICKS.grabMinTime))) * 1e4) / 1e4;
    expect(grab.quality).toBeCloseTo(expectedQuality, 4);
    expect(grab.points).toBe(Math.round(TRICKS.grabScorePerSecond * grab.elapsed * grab.quality));
    expect(grab.points).toBeGreaterThan(0);
    expect(release.active).toBeNull();

    // A longer hold yields more points than a short one.
    const shortSim = new AirSim();
    shortSim.step(DT, { grabbing: true });
    shortSim.run(29, { grabbing: true }); // 30 steps = 0.25 s
    const shortRelease = shortSim.step(DT, { grabbing: false });
    expect(shortRelease.completed[0].points).toBeLessThan(grab.points);
    expect(shortRelease.completed[0].quality).toBeLessThan(grab.quality);
  });

  it('switches to Melon Grab when steering left (steer < -0.3) and keeps held time on mid-hold switch', () => {
    const melon = new AirSim();
    const start = melon.step(DT, { grabbing: true, steer: -0.5 });
    expect(start.started.map((t) => t.defId)).toEqual(['melon']);
    expect(start.started[0].name).toBe('Melon Grab');
    melon.run(59, { grabbing: true, steer: -0.5 }); // 60 steps = 0.5 s
    const release = melon.step(DT, { grabbing: false });
    expect(release.completed.map((t) => t.defId)).toEqual(['melon']);
    expect(release.completed[0].elapsed).toBeCloseTo(0.5, 6);
    expect(release.completed[0].points).toBeGreaterThan(0);

    // Start Indy (neutral steer), then steer left mid-hold => switches to Melon without losing time.
    const sim = new AirSim();
    const indyStart = sim.step(DT, { grabbing: true, steer: 0 });
    expect(indyStart.started.map((t) => t.defId)).toEqual(['indy']);
    sim.run(19, { grabbing: true, steer: 0 }); // 20 steps = 0.1667 s
    const switched = sim.step(DT, { grabbing: true, steer: -0.6 });
    expect(switched.started).toHaveLength(0);
    expect(switched.active?.defId).toBe('melon');
    expect(switched.active?.name).toBe('Melon Grab');
    expect(switched.active?.elapsed).toBeCloseTo(21 * DT, 6);
    sim.run(39, { grabbing: true, steer: -0.6 }); // 60 steps total
    const done = sim.step(DT, { grabbing: false });
    expect(done.completed.map((t) => t.defId)).toEqual(['melon']);
    expect(done.completed[0].elapsed).toBeCloseTo(0.5, 6);
  });

  it('drops grabs shorter than grabMinTime without scoring or failing', () => {
    const sim = new AirSim();
    const start = sim.step(DT, { grabbing: true });
    expect(start.started).toHaveLength(1);
    sim.run(4, { grabbing: true }); // 5 grabbing steps = 0.0417 s < 0.12 s
    const release = sim.step(DT, { grabbing: false });
    expect(release.completed).toHaveLength(0);
    expect(release.failed).toBe(false);
    expect(release.missed?.map((t) => t.defId)).toEqual(['indy']);
    expect(release.missed?.[0].status).toBe('missed');
    expect(release.missed?.[0].points).toBe(0);
    expect(release.active).toBeNull();
  });

  it('completes a held grab at landing when held >= grabMinTime (and drops sub-minimum grabs)', () => {
    const sim = new AirSim();
    sim.step(DT, { grabbing: true });
    sim.run(44, { grabbing: true }); // 45 steps = 0.375 s
    const out = sim.engine.land(true);
    expect(out.failed).toBe(false);
    expect(out.completed.map((t) => t.defId)).toEqual(['indy']);
    expect(out.completed[0].status).toBe('landed');
    expect(out.completed[0].elapsed).toBeCloseTo(45 * DT, 6);
    expect(out.completed[0].points).toBeGreaterThan(0);
    expect(out.completed[0].category).toBe('grab');
    expect(sim.engine.getActive()).toHaveLength(0);

    const short = new AirSim();
    short.step(DT, { grabbing: true });
    short.run(4, { grabbing: true }); // 5 steps = 0.0417 s
    const shortOut = short.engine.land(true);
    expect(shortOut.completed).toHaveLength(0);
    expect(shortOut.failed).toBe(false);
    expect(shortOut.missed?.map((t) => t.defId)).toEqual(['indy']);
    expect(shortOut.missed?.[0].status).toBe('missed');
  });
});

// ---------------------------------------------------------------------------
// Landing, failure & rotation
// ---------------------------------------------------------------------------

describe('landing, failure and rotation', () => {
  it('fails and marks incomplete flips missed when landing before completion', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'] });
    sim.run(11); // 12 steps = 0.1 s, far from 0.4 s
    expect(sim.engine.getPrimary()?.progress).toBeLessThan(0.5);

    const out = sim.engine.land(true);
    expect(out.failed).toBe(true);
    expect(out.completed).toHaveLength(0);
    expect(out.missed?.map((t) => t.defId)).toEqual(['kickflip']);
    expect(out.missed?.[0].status).toBe('missed');
    expect(out.missed?.[0].points).toBe(0);
    expect(out.missed?.[0].quality).toBe(0);
    expect(out.active).toBeNull();
    expect(sim.engine.getActive()).toHaveLength(0);
    expect(sim.engine.getPrimary()).toBeNull();
  });

  it('late-catches a nearly complete flip on clean landing with reduced quality', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'] });
    const targetSteps = Math.ceil((TRICKS.flipDuration * TRICKS.lateCatchMinProgress) / DT) + 1;
    for (let s = 1; s < targetSteps; s++) sim.step(DT);
    const active = sim.engine.getPrimary()!;
    expect(active.progress).toBeGreaterThanOrEqual(TRICKS.lateCatchMinProgress);
    expect(active.progress).toBeLessThan(1);

    const out = sim.engine.land(true);
    expect(out.failed).toBe(false);
    expect(out.completed.map((t) => t.defId)).toEqual(['kickflip']);
    const done = out.completed[0];
    expect(done.status).toBe('landed');
    expect(done.quality).toBeLessThan(0.9);
    expect(done.points).toBe(Math.round(100 * done.quality));
    expect(done.points).toBeGreaterThan(0);
    expect(out.missed ?? []).toHaveLength(0);
    expect(sim.engine.getActive()).toHaveLength(0);
  });

  it('marks active tricks and rotation missed on a dirty landing (clean=false)', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'], yawDelta: Math.PI / 6, grabbing: true });
    sim.run(5, { yawDelta: Math.PI / 6, grabbing: true }); // 6 steps => total yaw = PI, flip ~0.05 s
    expect(sim.engine.getActive()).toHaveLength(2);
    expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(Math.PI, 9);

    const out = sim.engine.land(false);
    expect(out.failed).toBe(true);
    expect(out.completed).toHaveLength(0);
    expect(out.active).toBeNull();
    expect(out.missed?.map((t) => t.defId).sort()).toEqual(['frontside-180', 'indy', 'kickflip'].sort());
    for (const t of out.missed ?? []) {
      expect(t.status).toBe('missed');
      expect(t.points).toBe(0);
      expect(t.caught).toBe(false);
    }
    const rot = out.missed?.find((t) => t.category === 'rotation');
    expect(rot?.defId).toBe('frontside-180');
    expect(sim.engine.getAccumulatedYaw()).toBe(0);
    expect(sim.engine.getActive()).toHaveLength(0);
  });

  it('dirty landing with rotation only does not reward rotation as completed', () => {
    const sim = new AirSim();
    sim.step(DT, { yawDelta: Math.PI }); // frontside 180 yaw, no active trick
    const out = sim.engine.land(false);
    expect(out.failed).toBe(true);
    expect(out.completed).toHaveLength(0);
    expect(out.missed).toHaveLength(1);
    expect(out.missed?.[0].defId).toBe('frontside-180');
    expect(out.missed?.[0].status).toBe('missed');
    expect(out.missed?.[0].points).toBe(0);
  });

  it('produces no rotation trick for zero / tiny yaw and no active tricks on a clean landing', () => {
    const sim = new AirSim();
    sim.run(10); // no tricks, no yaw
    const out = sim.engine.land(true);
    expect(out.failed).toBe(false);
    expect(out.completed).toHaveLength(0);
    expect(out.started).toHaveLength(0);
    expect(out.missed ?? []).toHaveLength(0);
    expect(out.active).toBeNull();

    const tiny = new AirSim();
    tiny.step(DT, { yawDelta: 0.4 }); // ~23 degrees, rounds to 0
    const tinyOut = tiny.engine.land(true);
    expect(tinyOut.completed).toHaveLength(0);
    expect(tinyOut.failed).toBe(false);
    expect(tinyOut.missed ?? []).toHaveLength(0);
    expect(tiny.engine.getAccumulatedYaw()).toBe(0);
  });

  it('awards FS/BS 180/360/540 rotation tricks from net yaw at clean landing', () => {
    const cases: { yaw: number; id: string; name: string; points: number }[] = [
      { yaw: Math.PI, id: 'frontside-180', name: 'Frontside 180', points: TRICKS.rotation180Score },
      { yaw: -Math.PI, id: 'backside-180', name: 'Backside 180', points: TRICKS.rotation180Score },
      { yaw: 2 * Math.PI, id: 'frontside-360', name: 'Frontside 360', points: TRICKS.rotation360Score },
      { yaw: -2 * Math.PI, id: 'backside-360', name: 'Backside 360', points: TRICKS.rotation360Score },
      { yaw: 3 * Math.PI, id: 'frontside-540', name: 'Frontside 540', points: TRICKS.rotation540Score },
      { yaw: -3 * Math.PI, id: 'backside-540', name: 'Backside 540', points: TRICKS.rotation540Score },
    ];
    for (const c of cases) {
      const sim = new AirSim();
      // Spread the yaw over several airborne steps.
      const per = c.yaw / 4;
      sim.run(4, { yawDelta: per });
      expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(c.yaw, 9);
      const out = sim.engine.land(true);
      expect(out.failed).toBe(false);
      expect(out.completed).toHaveLength(1);
      const rot = out.completed[0];
      expect(rot.defId).toBe(c.id);
      expect(rot.name).toBe(c.name);
      expect(rot.category).toBe('rotation');
      expect(rot.status).toBe('landed');
      expect(rot.points).toBe(c.points);
      expect(rot.quality).toBe(1);
      expect(rot.baseScore).toBe(c.points);
      expect(rot.caught).toBe(true);
      expect(rot.rotationYaw).toBeCloseTo(c.yaw, 9);
      expect(sim.engine.getAccumulatedYaw()).toBe(0);
    }
  });

  it('rounds net yaw to the nearest 180 and scales rotations beyond 540', () => {
    // 1.2 * PI (216 deg) rounds to 1 -> FS 180.
    const snap = landAfterYaw(1.2 * Math.PI);
    expect(snap.completed.map((t) => t.defId)).toEqual(['frontside-180']);

    // -2.7 * PI (-486 deg) rounds to -3 -> BS 540.
    const snap2 = landAfterYaw(-2.7 * Math.PI);
    expect(snap2.completed.map((t) => t.defId)).toEqual(['backside-540']);

    // 720 (4 * PI): reuses the 540 definition with a boosted quality (1.5) and larger payout.
    const seven = landAfterYaw(4 * Math.PI);
    expect(seven.completed).toHaveLength(1);
    const rot = seven.completed[0];
    expect(rot.defId).toBe('frontside-540');
    expect(rot.quality).toBe(1.5);
    expect(rot.points).toBe(Math.round(TRICKS.rotation540Score * 1.5));
    expect(rot.points).toBeGreaterThan(TRICKS.rotation540Score);
    expect(rot.rotationYaw).toBeCloseTo(4 * Math.PI, 9);
  });

  it('resets accumulated yaw after landing and only accumulates yaw while airborne', () => {
    const sim = new AirSim();
    sim.step(DT, { yawDelta: Math.PI });
    expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(Math.PI, 9);
    sim.engine.land(true);
    expect(sim.engine.getAccumulatedYaw()).toBe(0);

    // Next air: yaw accumulates from zero again.
    sim.step(DT, { yawDelta: -2 * Math.PI });
    expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(-2 * Math.PI, 9);
    const second = sim.engine.land(true);
    expect(second.completed.map((t) => t.defId)).toEqual(['backside-360']);

    // Grounded steps never accumulate yaw.
    const engine = new TrickEngine();
    engine.step(DT, makeCtx({ yawDelta: 5, airborne: false }));
    expect(engine.getAccumulatedYaw()).toBe(0);
  });

  it('combines a completed flip, a completed grab and rotation at landing', () => {
    const sim = new AirSim();
    const yawPerStep = (2 * Math.PI) / 48;
    sim.step(DT, { pressed: ['kickflip'], grabbing: true, yawDelta: yawPerStep });
    expect(sim.engine.getActive()).toHaveLength(2);

    // Advance until the kickflip completes while grabbing is held and yaw accumulates.
    let flipDone: TrickEngineOutput | null = null;
    for (let i = 0; i < 47; i++) {
      const o = sim.step(DT, { grabbing: true, yawDelta: yawPerStep });
      if (o.completed.length > 0) flipDone = o;
    }
    expect(flipDone).not.toBeNull();
    expect(flipDone!.completed.map((t) => t.defId)).toEqual(['kickflip']);
    expect(flipDone!.completed[0].points).toBe(Math.round(100 * flipDone!.completed[0].quality));
    // Grab is still held and becomes the primary active trick.
    expect(flipDone!.active?.defId).toBe('indy');
    expect(sim.engine.getPrimary()?.defId).toBe('indy');

    // Land while still holding the grab with 360 of net yaw.
    const landed = sim.engine.land(true);
    expect(landed.failed).toBe(false);
    // Earlier kickflip is not re-emitted; grab + rotation are resolved at landing.
    expect(landed.completed.map((t) => t.defId)).toEqual(['indy', 'frontside-360']);
    expect(landed.completed.find((t) => t.defId === 'indy')?.status).toBe('landed');
    const rot = landed.completed.find((t) => t.defId === 'frontside-360');
    expect(rot?.points).toBe(TRICKS.rotation360Score);
    expect(rot?.rotationYaw).toBeCloseTo(2 * Math.PI, 6);
    expect(sim.engine.getActive()).toHaveLength(0);
    expect(sim.engine.getAccumulatedYaw()).toBe(0);
  });
});

function landAfterYaw(yaw: number): TrickEngineOutput {
  const sim = new AirSim();
  sim.step(DT, { yawDelta: yaw });
  return sim.engine.land(true);
}

// ---------------------------------------------------------------------------
// Active list, cancel / reset, immutability
// ---------------------------------------------------------------------------

describe('active state, cancel/reset and immutability', () => {
  it('allows grab concurrently with a flip; primary is flip else grab; active is in start order', () => {
    const sim = new AirSim();
    const grabStart = sim.step(DT, { grabbing: true });
    expect(grabStart.started.map((t) => t.defId)).toEqual(['indy']);

    const flipStart = sim.step(DT, { pressed: ['kickflip'], grabbing: true });
    expect(flipStart.started.map((t) => t.defId)).toEqual(['kickflip']);
    expect(flipStart.active?.defId).toBe('kickflip'); // primary = flip
    expect(sim.engine.getPrimary()?.defId).toBe('kickflip');
    expect(sim.engine.getActive().map((t) => t.defId)).toEqual(['indy', 'kickflip']);
    expect(sim.engine.getActive().length).toBeLessThanOrEqual(TRICKS.maxActiveTricks);

    // Finish the kickflip while still grabbing.
    let flipDone: TrickEngineOutput | null = null;
    for (let i = 0; i < 80 && !flipDone; i++) {
      const o = sim.step(DT, { grabbing: true });
      if (o.completed.length > 0) flipDone = o;
    }
    expect(flipDone!.completed.map((t) => t.defId)).toEqual(['kickflip']);
    expect(flipDone!.active?.defId).toBe('indy');
    expect(sim.engine.getActive().map((t) => t.defId)).toEqual(['indy']);

    const release = sim.step(DT, { grabbing: false });
    expect(release.completed.map((t) => t.defId)).toEqual(['indy']);
    expect(release.active).toBeNull();
    expect(sim.engine.getActive()).toHaveLength(0);
  });

  it('step(!airborne) cancels active tricks and yaw without scoring (failed=false, empty output)', () => {
    const engine = new TrickEngine();
    engine.step(DT, makeCtx({ pressed: ['kickflip'], grabbing: true, yawDelta: Math.PI, airTime: 0.2, tick: 1 }));
    expect(engine.getActive()).toHaveLength(2);
    expect(engine.getAccumulatedYaw()).toBeCloseTo(Math.PI, 9);

    const cancelled = engine.step(DT, makeCtx({ airborne: false, yawDelta: Math.PI, airTime: 0, tick: 2 }));
    expect(emptyOut(cancelled)).toBe(true);
    expect(cancelled.missed ?? []).toHaveLength(0);
    expect(engine.getActive()).toHaveLength(0);
    expect(engine.getPrimary()).toBeNull();
    expect(engine.getAccumulatedYaw()).toBe(0);

    // A landing call after the grounded step sees nothing left.
    const lateLand = engine.land(true);
    expect(emptyOut(lateLand)).toBe(true);
    expect(lateLand.missed ?? []).toHaveLength(0);
  });

  it('cancelAir() drops active attempts and yaw without scoring; reset() returns to a clean slate', () => {
    const engine = new TrickEngine();
    engine.step(DT, makeCtx({ pressed: ['kickflip'], grabbing: true, yawDelta: 2 * Math.PI, tick: 1 }));
    engine.cancelAir();
    expect(engine.getActive()).toHaveLength(0);
    expect(engine.getPrimary()).toBeNull();
    expect(engine.getAccumulatedYaw()).toBe(0);
    const afterCancel = engine.land(true);
    expect(emptyOut(afterCancel)).toBe(true);
    expect(afterCancel.missed ?? []).toHaveLength(0);

    // Engine is still usable after cancelAir: a fresh trick can start and complete.
    engine.step(DT, makeCtx({ pressed: ['heelflip'], airTime: 0.1, tick: 2 }));
    expect(engine.getPrimary()?.defId).toBe('heelflip');

    // reset() clears everything mid-flight.
    engine.step(DT, makeCtx({ grabbing: true, yawDelta: Math.PI, airTime: 0.2, tick: 3 }));
    engine.reset();
    expect(engine.getActive()).toHaveLength(0);
    expect(engine.getPrimary()).toBeNull();
    expect(engine.getAccumulatedYaw()).toBe(0);
    expect(emptyOut(engine.land(true))).toBe(true);
  });

  it('returns frozen copies and never mutates inputs or internal state', () => {
    const input = makeInput(['kickflip'], ['grab']);
    const inputActionsBefore = { ...input.actions };
    const pressedBefore = [...input.pressed];
    const releasedBefore = [...input.released];
    const ctx = makeCtx({ input, grabbing: true, airTime: 0.1, tick: 1 });

    const engine = new TrickEngine();
    const out = engine.step(DT, ctx);
    expect(out.started.map((t) => t.defId)).toEqual(['kickflip', 'indy']);
    const startedKick = out.started[0];
    const activeCopy = out.active!;
    expect(Object.isFrozen(startedKick)).toBe(true);
    expect(Object.isFrozen(activeCopy)).toBe(true);
    expect(Object.isFrozen(engine.getPrimary())).toBe(true);
    expect(Object.isFrozen(engine.getActive()[0])).toBe(true);

    // Caller-side mutation attempts throw (frozen) and cannot corrupt later engine output.
    expect(() => {
      startedKick.points = 9999;
    }).toThrow();
    expect(() => {
      activeCopy.progress = 0.123;
      activeCopy.defId = 'melon';
    }).toThrow();
    expect(engine.getPrimary()?.defId).toBe('kickflip');
    expect(engine.getPrimary()?.points).toBe(0);
    expect(engine.getActive().map((t) => t.defId)).toEqual(['kickflip', 'indy']);

    // Returned snapshots are distinct objects each time.
    expect(engine.getPrimary()).not.toBe(engine.getPrimary());

    // Inputs are untouched by the engine.
    expect({ ...input.actions }).toEqual(inputActionsBefore);
    expect([...input.pressed]).toEqual(pressedBefore);
    expect([...input.released]).toEqual(releasedBefore);
    expect(input.tick).toBe(0);

    // Mutating an output array does not affect the engine.
    out.started.length = 0;
    out.completed.length = 0;
    expect(engine.getActive()).toHaveLength(2);
  });

  it('accumulated yaw is reported live while airborne and net yaw is stored per active trick', () => {
    const sim = new AirSim();
    sim.step(DT, { pressed: ['kickflip'], yawDelta: 0.5 });
    expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(0.5, 9);
    const primary = sim.engine.getPrimary()!;
    expect(primary.rotationYaw).toBeCloseTo(0.5, 9);
    sim.step(DT, { yawDelta: 0.25 });
    expect(sim.engine.getAccumulatedYaw()).toBeCloseTo(0.75, 9);
    expect(sim.engine.getPrimary()?.rotationYaw).toBeCloseTo(0.75, 9);
  });
});
