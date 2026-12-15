import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type {
  BoardState,
  ChallengeKind,
  ChallengeProgress,
  GameEvent,
  PlayerState,
  Vec3,
} from '../src/contracts';
import { EventBus } from '../src/core/EventBus';
import { DISTRICTS } from '../src/config/districts';
import {
  ChallengeMarkerRenderer,
  ChallengeSystem,
  buildChallengeDefinitions,
} from '../src/challenges';
import type { ChallengeTickContext } from '../src/challenges';

const DISTRICTS_EXPECTED = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'] as const;
const KINDS_EXPECTED: ChallengeKind[] = [
  'score',
  'grind',
  'combo',
  'gap',
  'line',
  'race',
  'precision',
  'collectible',
  'explore',
  'manual',
  'trick',
];

const BOARD: BoardState = {
  position: { x: 0, y: 0.1, z: 0 },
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
};

function makePlayer(position: Vec3, overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: position.x, y: position.y, z: position.z },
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

function contextAt(
  position: Vec3,
  overrides: Partial<PlayerState> = {},
  time = 0,
): ChallengeTickContext {
  return { time, player: makePlayer(position, overrides), board: BOARD };
}

function emitBank(
  bus: EventBus,
  comboScore: number,
  trickCount = 3,
): void {
  bus.emit('combo:banked', {
    type: 'combo:banked',
    points: comboScore,
    multiplier: 3,
    total: comboScore,
    comboScore,
    trickCount,
  });
}

function emitCleanLand(bus: EventBus, position: Vec3, airTime = 0.4): void {
  bus.emit('player:land', {
    type: 'player:land',
    impact: 3.5,
    clean: true,
    surface: 'concrete',
    position,
    airTime,
    rotationResidual: 0,
  });
}

function districtCenter(id: (typeof DISTRICTS_EXPECTED)[number]): Vec3 {
  const district = DISTRICTS.find((entry) => entry.id === id);
  if (!district) throw new Error(`missing district ${id}`);
  return district.center;
}

describe('challenge definitions', () => {
  it('has a valid, varied 25-challenge catalogue across all districts', () => {
    const definitions = buildChallengeDefinitions();
    expect(definitions.length).toBeGreaterThanOrEqual(22);
    expect(definitions.length).toBe(25);

    const ids = new Set<string>();
    const districtCounts = new Map<string, number>();
    const kinds = new Set<ChallengeKind>();

    definitions.forEach((definition, index) => {
      expect(definition.id).toMatch(/^[a-z][a-z0-9-]+$/);
      expect(ids.has(definition.id)).toBe(false);
      ids.add(definition.id);
      expect(definition.name.length).toBeGreaterThan(2);
      expect(definition.description.length).toBeGreaterThan(20);
      expect([1, 2, 3]).toContain(definition.difficulty);
      expect(Number.isFinite(definition.target)).toBe(true);
      expect(definition.target).toBeGreaterThan(0);
      expect(Number.isFinite(definition.xp)).toBe(true);
      expect(definition.xp).toBeGreaterThan(0);
      expect(DISTRICTS_EXPECTED).toContain(definition.districtId);

      kinds.add(definition.kind);
      districtCounts.set(
        definition.districtId,
        (districtCounts.get(definition.districtId) ?? 0) + 1,
      );

      if (definition.timeLimit !== undefined) {
        expect(Number.isFinite(definition.timeLimit)).toBe(true);
        expect(definition.timeLimit).toBeGreaterThan(0);
      }

      const center = districtCenter(definition.districtId as (typeof DISTRICTS_EXPECTED)[number]);
      const expectNear = (point: Vec3, label: string) => {
        expect(Number.isFinite(point.x), `${definition.id} ${label} x`).toBe(true);
        expect(Number.isFinite(point.y), `${definition.id} ${label} y`).toBe(true);
        expect(Number.isFinite(point.z), `${definition.id} ${label} z`).toBe(true);
        expect(point.y, `${definition.id} ${label} y bounds`).toBeGreaterThanOrEqual(-5);
        expect(point.y, `${definition.id} ${label} y bounds`).toBeLessThanOrEqual(10);
        expect(
          Math.hypot(point.x - center.x, point.z - center.z),
          `${definition.id} ${label} local offset`,
        ).toBeLessThanOrEqual(100);
      };

      expect(definition.start, `${definition.id} start`).toBeDefined();
      if (definition.start) {
        expectNear(definition.start.position, 'start');
        expect(Number.isFinite(definition.start.yaw)).toBe(true);
        expect(definition.start.districtId).toBe(definition.districtId);
      }

      for (const checkpoint of definition.checkpoints ?? []) {
        expectNear(checkpoint.position, checkpoint.id);
        expect(checkpoint.radius).toBeGreaterThan(0);
        expect(checkpoint.radius).toBeLessThanOrEqual(12);
      }
      for (const item of definition.collectibles ?? []) {
        expectNear(item.position, item.id);
      }
      if (definition.gap) {
        expectNear(definition.gap.from, 'gap from');
        expectNear(definition.gap.to, 'gap to');
        expect(definition.gap.radius).toBeGreaterThan(0);
        expect(definition.gap.minAirTime ?? 0).toBeGreaterThan(0);
      }
      if (definition.zone) {
        expectNear(definition.zone.center, 'zone');
        expect(definition.zone.radius).toBeGreaterThan(0);
      }
      if (definition.kind === 'line' || definition.kind === 'race') {
        expect(definition.checkpoints?.length ?? 0).toBeGreaterThanOrEqual(2);
        expect(definition.target).toBe(definition.checkpoints?.length);
        expect(definition.timeLimit).toBeDefined();
      }
      if (definition.kind === 'explore') {
        expect(definition.checkpoints?.length ?? 0).toBeGreaterThanOrEqual(definition.target);
      }
      if (definition.kind === 'collectible') {
        expect(definition.collectibles?.length ?? 0).toBeGreaterThanOrEqual(definition.target);
      }
      if (definition.kind === 'precision') expect(definition.zone).toBeDefined();
      if (definition.kind === 'trick') expect(definition.trickId).toBeTruthy();
      if (definition.kind === 'gap') expect(definition.gap).toBeDefined();

      for (const required of definition.requires ?? []) {
        expect(ids.has(required), `${definition.id} requires unknown ${required}`).toBe(true);
        const requiredIndex = definitions.findIndex((entry) => entry.id === required);
        expect(requiredIndex, `${definition.id} requires later ${required}`).toBeGreaterThanOrEqual(0);
        expect(requiredIndex).toBeLessThan(index);
      }
    });

    for (const kind of KINDS_EXPECTED) expect(kinds.has(kind), kind).toBe(true);
    for (const district of DISTRICTS_EXPECTED) {
      expect(districtCounts.get(district) ?? 0).toBeGreaterThanOrEqual(4);
    }
  });

  it('starts locked challenges only after their prerequisites are completed', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const started: string[] = [];
    bus.on('challenge:started', (event) => started.push(event.id));

    expect(system.start('plaza-planter-pop')).toBeNull();
    expect(started).toHaveLength(0);
    const lockedCard = system.getCard('plaza-planter-pop');
    expect(lockedCard?.status).toBe('locked');
    expect(lockedCard?.lockedReason).toContain('Marble Warm-Up');

    const line = system.definitions.find((entry) => entry.id === 'plaza-marble-warmup');
    expect(line).toBeDefined();
    expect(system.start('plaza-marble-warmup')?.id).toBe('plaza-marble-warmup');
    for (const checkpoint of line?.checkpoints ?? []) {
      system.tick(1 / 120, contextAt(checkpoint.position));
    }
    expect(system.isCompleted('plaza-marble-warmup')).toBe(true);

    expect(system.start('plaza-planter-pop')?.id).toBe('plaza-planter-pop');
    expect(system.getActive()?.definition.id).toBe('plaza-planter-pop');
    system.cancel();
  });

  it('completes score challenges by summing banked combos', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const completions: Extract<GameEvent, { type: 'challenge:completed' }>[] = [];
    bus.on('challenge:completed', (event) => completions.push(event));

    expect(system.start('plaza-first-bank')?.id).toBe('plaza-first-bank');
    expect(system.getHudChallenge()?.timeLeft).toBeGreaterThan(80);

    emitBank(bus, 1200);
    expect(system.getActive()?.progress).toBe(1200);
    expect(system.getHudChallenge()?.progress).toBe(1200);
    expect(system.getCard('plaza-first-bank')?.progress).toBe(1200);

    emitBank(bus, 1300);
    expect(completions).toHaveLength(1);
    expect(completions[0].xp).toBe(200);
    expect(completions[0].score).toBeGreaterThan(0);
    expect(system.isCompleted('plaza-first-bank')).toBe(true);
    expect(system.getActive()).toBeNull();
    expect(system.getHudChallenge()).toBeNull();

    const card = system.getCard('plaza-first-bank');
    expect(card?.status).toBe('completed');
    expect(card?.progress).toBe(2200);
    expect(card?.best).toBeGreaterThanOrEqual(2500);
    expect(system.getProgress().find((entry) => entry.id === 'plaza-first-bank')?.status).toBe(
      'completed',
    );
  });

  it('completes combo, grind and manual challenges from their bank/end events', () => {
    const comboBus = new EventBus();
    const comboSystem = new ChallengeSystem(comboBus);
    comboSystem.start('park-wave-pool-combo');
    emitBank(comboBus, 2300, 4);
    expect(comboSystem.isCompleted('park-wave-pool-combo')).toBe(true);

    const grindBus = new EventBus();
    const grindSystem = new ChallengeSystem(grindBus);
    grindSystem.start('plaza-promenade-rail-ledger');
    grindBus.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-1',
      duration: 4.2,
      distance: 14.5,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 6,
      reason: 'ended',
    });
    expect(grindSystem.isCompleted('plaza-promenade-rail-ledger')).toBe(true);

    const secondsBus = new EventBus();
    const secondsSystem = new ChallengeSystem(secondsBus);
    secondsSystem.start('industrial-dockyard-rail-haul');
    secondsBus.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-2',
      duration: 3.4,
      distance: 6,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 5,
      reason: 'ended',
    });
    expect(secondsSystem.isCompleted('industrial-dockyard-rail-haul')).toBe(true);

    const manualBus = new EventBus();
    const manualSystem = new ChallengeSystem(manualBus);
    manualSystem.start('park-tidewater-balance');
    manualBus.emit('manual:end', {
      type: 'manual:end',
      kind: 'manual',
      duration: 2.7,
      success: true,
    });
    expect(manualSystem.isCompleted('park-tidewater-balance')).toBe(true);
  });

  it('requires a matching trick to be followed by a clean landing', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const definition = system.start('park-kickflip-tide');
    expect(definition?.trickId).toBe('kickflip');

    // Completing the wrong trick does not arm the challenge.
    bus.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 'heelflip-1',
      name: 'Heelflip',
      definitionId: 'heelflip',
      category: 'flip',
      points: 110,
      quality: 1,
    });
    emitCleanLand(bus, { x: 0, y: 0, z: 0 }, 0.4);
    expect(system.isCompleted('park-kickflip-tide')).toBe(false);

    // The right trick mid-air followed by a bail is lost.
    bus.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 'kickflip-1',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 120,
      quality: 1,
    });
    bus.emit('player:bail', {
      type: 'player:bail',
      reason: 'rotation',
      impact: 6,
      position: { x: 0, y: 0, z: 0 },
    });
    emitCleanLand(bus, { x: 0, y: 0, z: 0 }, 0.4);
    expect(system.isCompleted('park-kickflip-tide')).toBe(false);

    // Redo the kickflip and land clean.
    bus.emit('trick:completed', {
      type: 'trick:completed',
      trickId: 'kickflip-2',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 120,
      quality: 1,
    });
    emitCleanLand(bus, { x: 0, y: 0, z: 0 }, 0.45);
    expect(system.isCompleted('park-kickflip-tide')).toBe(true);
  });

  it('requires gap takeoff arming and sufficient air time before landing', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const completions: string[] = [];
    bus.on('challenge:completed', (event) => completions.push(event.id));
    system.init([
      {
        id: 'plaza-marble-warmup',
        status: 'completed',
        best: 3,
        completedAt: 1,
        attempts: 1,
      },
    ]);

    const definition = system.start('plaza-planter-pop');
    expect(definition).not.toBeNull();
    const gap = definition?.gap;
    expect(gap).toBeDefined();
    if (!gap) return;

    // Landing near the target without arming the takeoff zone or with a short
    // air time must not count.
    emitCleanLand(bus, gap.to, 0.2);
    expect(system.isCompleted('plaza-planter-pop')).toBe(false);

    system.tick(1 / 120, contextAt(gap.from, { grounded: true }));
    emitCleanLand(bus, gap.to, 0.12);
    expect(system.isCompleted('plaza-planter-pop')).toBe(false);

    system.tick(1 / 120, contextAt(gap.from, { grounded: true }));
    emitCleanLand(bus, gap.to, 0.42);
    expect(completions).toEqual(['plaza-planter-pop']);
    expect(system.getCard('plaza-planter-pop')?.best).toBeCloseTo(
      Math.hypot(gap.to.x - gap.from.x, gap.to.z - gap.from.z),
      3,
    );
  });

  it('tracks ordered line/race checkpoints, marker order and timeouts', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const definition = system.start('plaza-marble-warmup');
    expect(definition).not.toBeNull();
    if (!definition) return;

    let markers = system.getWorldMarkers();
    expect(markers.filter((marker) => marker.kind === 'start')).toHaveLength(1);
    const checkpointMarkers = markers.filter((marker) => marker.kind === 'checkpoint');
    expect(checkpointMarkers).toHaveLength(3);
    expect(checkpointMarkers.map((marker) => marker.order)).toEqual([1, 2, 3]);
    expect(checkpointMarkers[0].active).toBe(true);
    expect(checkpointMarkers[1].active).toBe(false);

    system.tick(1 / 120, contextAt(definition.checkpoints![0].position));
    markers = system.getWorldMarkers();
    const afterFirst = markers.filter((marker) => marker.kind === 'checkpoint');
    expect(afterFirst[0].collected).toBe(true);
    expect(afterFirst[1].active).toBe(true);
    expect(system.getActive()?.progress).toBe(1);

    system.tick(1 / 120, contextAt(definition.checkpoints![1].position));
    system.tick(1 / 120, contextAt(definition.checkpoints![2].position));
    expect(system.isCompleted('plaza-marble-warmup')).toBe(true);
    expect(system.getCard('plaza-marble-warmup')?.best).toBeGreaterThan(0);

    // Race timeout on a fresh system; prerequisite restored through init.
    const raceBus = new EventBus();
    const raceSystem = new ChallengeSystem(raceBus);
    const failures: Extract<GameEvent, { type: 'challenge:failed' }>[] = [];
    raceBus.on('challenge:failed', (event) => failures.push(event));
    raceSystem.init([
      {
        id: 'park-tidewater-balance',
        status: 'completed',
        best: 3,
        completedAt: 2,
        attempts: 1,
      },
    ]);
    const race = raceSystem.start('park-funbox-circuit');
    expect(race).not.toBeNull();
    if (!race) return;
    raceSystem.tick(1 / 120, contextAt(race.checkpoints![0].position));
    expect(raceSystem.getActive()?.progress).toBe(1);
    raceSystem.tick(60, contextAt({ x: 0, y: 0, z: 0 }));
    expect(raceSystem.getActive()).toBeNull();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      id: 'park-funbox-circuit',
      reason: 'timeout',
    });
    expect(raceSystem.isCompleted('park-funbox-circuit')).toBe(false);
  });

  it('completes precision challenges only on a clean landing inside the zone', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const definition = system.start('industrial-forklift-footprint');
    expect(definition?.zone).toBeDefined();
    if (!definition?.zone) return;

    emitCleanLand(bus, { x: definition.zone.center.x + 3, y: 0, z: definition.zone.center.z });
    expect(system.isCompleted('industrial-forklift-footprint')).toBe(false);

    bus.emit('player:land', {
      type: 'player:land',
      impact: 2,
      clean: false,
      surface: 'concrete',
      position: definition.zone.center,
      airTime: 0.5,
      rotationResidual: 0.9,
    });
    expect(system.isCompleted('industrial-forklift-footprint')).toBe(false);

    emitCleanLand(bus, definition.zone.center, 0.5);
    expect(system.isCompleted('industrial-forklift-footprint')).toBe(true);
    expect(system.getCard('industrial-forklift-footprint')?.best).toBe(100);
  });

  it('collects items, emits collectible events and persists the collected map', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const collected: Extract<GameEvent, { type: 'collectible:collected' }>[] = [];
    bus.on('collectible:collected', (event) => collected.push(event));
    const definition = system.start('plaza-fountain-tapes');
    expect(definition?.collectibles).toHaveLength(4);
    if (!definition) return;

    for (const item of definition.collectibles ?? []) {
      system.tick(1 / 120, contextAt(item.position));
    }
    expect(collected).toHaveLength(4);
    expect(new Set(collected.map((event) => event.id)).size).toBe(4);
    expect(system.isCompleted('plaza-fountain-tapes')).toBe(true);

    const savedCollected = system.getCollected();
    expect(savedCollected['plaza-fountain-tapes']).toHaveLength(4);

    const restored = new ChallengeSystem(new EventBus());
    restored.init(system.getProgress(), savedCollected);
    expect(restored.isCompleted('plaza-fountain-tapes')).toBe(true);
    expect(restored.getCard('plaza-fountain-tapes')?.best).toBe(4);
    expect(restored.getCollected()['plaza-fountain-tapes']?.sort()).toEqual(
      savedCollected['plaza-fountain-tapes'].sort(),
    );
  });

  it('keeps partially collected items across cancel/retry and resets a completed replay', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const definition = system.start('plaza-fountain-tapes');
    if (!definition || !definition.collectibles) throw new Error('missing collectibles');
    const items = definition.collectibles;

    system.tick(1 / 120, contextAt(items[0].position));
    system.tick(1 / 120, contextAt(items[1].position));
    expect(system.getActive()?.progress).toBe(2);
    system.cancel();

    expect(system.start('plaza-fountain-tapes')).not.toBeNull();
    expect(system.getActive()?.progress).toBe(2);
    const markersAfterRetry = system.getWorldMarkers().filter(
      (marker) => marker.kind === 'collectible',
    );
    expect(markersAfterRetry.filter((marker) => marker.collected)).toHaveLength(2);

    system.tick(1 / 120, contextAt(items[2].position));
    system.tick(1 / 120, contextAt(items[3].position));
    expect(system.isCompleted('plaza-fountain-tapes')).toBe(true);

    // A completed collectible challenge can be replayed from a clean board...
    expect(system.start('plaza-fountain-tapes')).not.toBeNull();
    expect(system.getActive()?.progress).toBe(0);
    expect(
      system
        .getWorldMarkers()
        .filter((marker) => marker.kind === 'collectible' && marker.collected),
    ).toHaveLength(0);
    // ...while the persisted collection union is preserved.
    expect(system.getCollected()['plaza-fountain-tapes']).toHaveLength(4);
  });

  it('completes explore challenges by visiting all required zones', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const definition = system.start('park-concrete-postcards');
    expect(definition).not.toBeNull();
    if (!definition) return;

    expect(system.getWorldMarkers().filter((marker) => marker.kind === 'zone')).toHaveLength(3);
    for (const checkpoint of definition.checkpoints ?? []) {
      system.tick(1 / 120, contextAt(checkpoint.position));
    }
    expect(system.isCompleted('park-concrete-postcards')).toBe(true);
    expect(system.getActive()).toBeNull();
  });

  it('restores saved progress, handles cancel and retry, and disposes cleanly', () => {
    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    const saved: ChallengeProgress[] = [
      {
        id: 'plaza-marble-warmup',
        status: 'completed',
        best: 2,
        completedAt: 123,
        attempts: 4,
      },
      {
        id: 'plaza-first-bank',
        status: 'available',
        best: 900,
        attempts: 2,
      },
    ];
    system.init(saved, { 'plaza-fountain-tapes': ['plaza-tape-1', 'plaza-tape-1'] });

    expect(system.isCompleted('plaza-marble-warmup')).toBe(true);
    const card = system.getCard('plaza-marble-warmup');
    expect(card?.best).toBe(2);
    expect(card?.completedAt).toBe(123);
    expect(system.getProgress().find((entry) => entry.id === 'plaza-marble-warmup')?.attempts).toBe(4);
    expect(system.getCollected()['plaza-fountain-tapes']).toEqual(['plaza-tape-1']);
    expect(system.getCard('plaza-planter-pop')?.status).toBe('available');

    const failures: Extract<GameEvent, { type: 'challenge:failed' }>[] = [];
    bus.on('challenge:failed', (event) => failures.push(event));

    expect(system.start('plaza-first-bank')).not.toBeNull();
    expect(system.getCard('plaza-first-bank')?.status).toBe('active');
    system.cancel();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ id: 'plaza-first-bank', reason: 'cancelled' });
    expect(system.getActive()).toBeNull();
    system.cancel();
    expect(failures).toHaveLength(1);

    expect(system.start('plaza-first-bank')).not.toBeNull();
    expect(system.getProgress().find((entry) => entry.id === 'plaza-first-bank')?.attempts).toBe(4);
    system.dispose();
    emitBank(bus, 9999);
    expect(system.isCompleted('plaza-first-bank')).toBe(false);
    expect(system.start('plaza-first-bank')).toBeNull();
  });
});

describe('ChallengeMarkerRenderer', () => {
  it('pools visible beacons, hides unused slots and disposes its group', () => {
    const scene = new THREE.Scene();
    const renderer = new ChallengeMarkerRenderer(scene);
    expect(renderer.group.parent).toBe(scene);
    expect(renderer.group.children.length).toBeGreaterThan(4);

    const bus = new EventBus();
    const system = new ChallengeSystem(bus);
    system.start('plaza-fountain-tapes');
    const markers = system.getWorldMarkers();
    expect(markers.length).toBeGreaterThanOrEqual(5);

    renderer.update(1 / 60, markers, 1.25);
    const visible = renderer.group.children.filter((child) => child.visible);
    expect(visible.length).toBeGreaterThanOrEqual(markers.length);

    const lineBus = new EventBus();
    const lineSystem = new ChallengeSystem(lineBus);
    lineSystem.start('plaza-marble-warmup');
    const lineMarkers = lineSystem.getWorldMarkers();
    expect(lineMarkers.some((marker) => marker.kind === 'checkpoint')).toBe(true);
    renderer.update(1 / 60, lineMarkers, 2.5);
    expect(
      renderer.group.children.filter((child) => child.visible).length,
    ).toBeGreaterThanOrEqual(lineMarkers.length);

    const exploreBus = new EventBus();
    const exploreSystem = new ChallengeSystem(exploreBus);
    exploreSystem.start('park-concrete-postcards');
    const zoneMarkers = exploreSystem.getWorldMarkers();
    expect(zoneMarkers.some((marker) => marker.kind === 'zone')).toBe(true);
    renderer.update(1 / 60, zoneMarkers, 4);
    expect(
      renderer.group.children.filter((child) => child.visible).length,
    ).toBeGreaterThanOrEqual(zoneMarkers.length);

    renderer.update(1 / 60, [], 5);
    expect(renderer.group.children.every((child) => !child.visible)).toBe(true);

    renderer.dispose();
    expect(renderer.group.parent).toBeNull();
    system.dispose();
    lineSystem.dispose();
    exploreSystem.dispose();
  });

  it('shows live HUD progress for held grind and manual duration challenges', () => {
    const grindBus = new EventBus();
    const grindSystem = new ChallengeSystem(grindBus);
    const grindProgress: number[] = [];
    grindBus.on('challenge:progress', (e) => grindProgress.push(e.progress));
    const grindDef = grindSystem.definitions.find((d) => d.id === 'plaza-promenade-rail-ledger')!;
    expect(grindSystem.start('plaza-promenade-rail-ledger')).not.toBeNull();
    grindSystem.tick(1 / 120, {
      ...contextAt(grindDef.start!.position, { mode: 'grind', grounded: false }, 0),
      grindTime: 0.9,
      grindDistance: 3.2,
    });
    expect(grindSystem.getHudChallenge()?.progress).toBeCloseTo(0.9, 5);
    grindSystem.tick(1 / 120, {
      ...contextAt(grindDef.start!.position, { mode: 'grind', grounded: false }, 0),
      grindTime: 1.8,
      grindDistance: 6.4,
    });
    expect(grindSystem.getHudChallenge()?.progress).toBeCloseTo(1.8, 5);
    // Monotonic: a regression sample (e.g. after a pop) must not erase best progress.
    grindSystem.tick(1 / 120, {
      ...contextAt(grindDef.start!.position, { mode: 'ground' }, 0),
      grindTime: 0,
    });
    expect(grindSystem.getHudChallenge()?.progress).toBeCloseTo(1.8, 5);
    expect(grindProgress.some((p) => p >= 0.89 && p <= 0.91)).toBe(true);
    expect(grindProgress.some((p) => p >= 1.79 && p <= 1.81)).toBe(true);
    // Ending the grind below target keeps the best held metric instead of zeroing it.
    grindBus.emit('grind:end', {
      type: 'grind:end',
      targetId: 'plaza:plaza:ledge:startline:grind',
      duration: 1.85,
      distance: 6.5,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 5.5,
      reason: 'ended',
    });
    expect(grindSystem.getHudChallenge()?.progress).toBeCloseTo(1.85, 5);
    grindSystem.dispose();

    const manualBus = new EventBus();
    const manualSystem = new ChallengeSystem(manualBus);
    manualSystem.start('park-tidewater-balance');
    const manualDef = manualSystem.definitions.find((d) => d.id === 'park-tidewater-balance')!;
    manualSystem.tick(1 / 120, {
      ...contextAt(manualDef.start!.position, { mode: 'manual', grounded: true, manualKind: 'manual' }, 0),
      manualTime: 1.81,
    });
    expect(manualSystem.getHudChallenge()?.progress).toBeCloseTo(1.81, 5);
    manualSystem.dispose();
  });
});
