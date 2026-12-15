import { describe, expect, it } from 'vitest';
import type { BoardState, CameraTarget, PlayerState } from '../src/contracts';
import { REPLAY } from '../src/config/tuning';
import { EventBus } from '../src/core/EventBus';
import { ReplaySystem, type ReplayControlInput } from '../src/replay';
import { SessionMarkerSystem } from '../src/session';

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

function makeBoard(overrides: Partial<BoardState> = {}): BoardState {
  return {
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
    ...overrides,
  };
}

function makeCamera(overrides: Partial<CameraTarget> = {}): CameraTarget {
  return {
    position: { x: 0, y: 1.6, z: 0 },
    yaw: 0,
    pitch: -0.08,
    roll: 0,
    fov: 95,
    shake: 0,
    mode: 'ride',
    ...overrides,
  };
}

function makeSample(
  time: number,
  options: {
    player?: Partial<PlayerState>;
    board?: Partial<BoardState>;
    camera?: Partial<CameraTarget>;
  } = {},
): { tick: number; time: number; player: PlayerState; board: BoardState; camera: CameraTarget } {
  const player = makePlayer(options.player);
  const board = makeBoard({
    position: { x: player.position.x, y: player.position.y + 0.1, z: player.position.z },
    ...options.board,
  });
  const camera = makeCamera({
    position: { x: player.position.x, y: player.position.y + 1.6, z: player.position.z },
    ...options.camera,
  });
  return { tick: Math.round(time * 120), time, player, board, camera };
}

function fillReplay(replay: ReplaySystem, frames: number, step = 1 / 60): void {
  for (let i = 0; i < frames; i++) replay.record(makeSample(i * step, { player: { position: { x: i, y: 0, z: 0 } } }));
}

function control(overrides: Partial<ReplayControlInput> = {}): ReplayControlInput {
  return {
    lookX: 0,
    lookY: 0,
    orbitX: 0,
    orbitY: 0,
    zoom: 0,
    panX: 0,
    panY: 0,
    dt: 1 / 60,
    ...overrides,
  };
}

describe('ReplaySystem recording', () => {
  it('throttles to recordHz and merges same-frame labels', () => {
    const replay = new ReplaySystem();
    replay.record(makeSample(1, { player: { position: { x: 0, y: 0, z: 0 } } }), ['Kickflip', 'Kickflip']);
    expect(replay.canReplay()).toBe(false);

    replay.record(makeSample(1 + 1 / 240, { player: { position: { x: 1, y: 0, z: 0 } } }), ['Ollie']);
    expect(replay.canReplay()).toBe(false);
    expect(replay.getDuration()).toBe(0);

    replay.record(makeSample(1 + 1 / 60 + 0.00001, { player: { position: { x: 2, y: 0, z: 0 } } }));
    expect(replay.canReplay()).toBe(true);
    expect(replay.getDuration()).toBeCloseTo(1 / 60, 4);

    expect(replay.start()).toBe(true);
    const presentation = replay.getPresentation();
    expect(presentation?.labels).toContain('Kickflip');
    expect(presentation?.labels).toContain('Ollie');
    expect(presentation?.labels.filter((label) => label === 'Kickflip').length).toBe(1);
  });

  it('caps the rolling buffer at REPLAY.maxFrames', () => {
    const replay = new ReplaySystem();
    const count = REPLAY.maxFrames + 36;
    for (let i = 0; i < count; i++) {
      replay.record(makeSample(i / 60, { player: { position: { x: i, y: 0, z: 0 } } }));
    }

    expect(replay.start()).toBe(true);
    const expectedDuration = (REPLAY.maxFrames - 1) / 60;
    expect(replay.getHud().duration).toBeCloseTo(expectedDuration, 4);
    expect(replay.getHud().duration).toBeLessThan((count - 1) / 60);
  });

  it('deep clones samples so later mutations cannot leak into the buffer', () => {
    const replay = new ReplaySystem();
    const first = makeSample(0, { player: { position: { x: 2, y: 0, z: 3 } } });
    replay.record(first);
    replay.record(makeSample(1 / 60, { player: { position: { x: 10, y: 0, z: 10 } } }));

    first.player.position.x = 999;
    first.board.position.z = 999;
    first.camera.position.y = 999;

    replay.start();
    replay.seek(0);
    const presentation = replay.getPresentation();
    expect(presentation?.player.position.x).toBe(2);
    expect(presentation?.board.position.z).toBe(3);
    expect(presentation?.camera.position.y).toBe(1.6);
  });
});

describe('ReplaySystem playback and interpolation', () => {
  it('cannot start without two frames and emits lifecycle events', () => {
    const events = new EventBus();
    const log: string[] = [];
    events.on('replay:started', () => log.push('started'));
    events.on('replay:stopped', () => log.push('stopped'));
    const replay = new ReplaySystem(events);

    expect(replay.start()).toBe(false);
    expect(log).toEqual([]);
    expect(replay.getPresentation()).toBeNull();

    fillReplay(replay, 2);
    expect(replay.canReplay()).toBe(true);
    expect(replay.start()).toBe(true);
    expect(replay.isActive()).toBe(true);
    expect(replay.isPlaying()).toBe(true);
    expect(replay.getHud().selected).toBe(false);
    expect(log).toEqual(['started']);

    replay.stop();
    expect(replay.isActive()).toBe(false);
    expect(replay.isPlaying()).toBe(false);
    expect(replay.getPresentation()).toBeNull();
    expect(log).toEqual(['started', 'stopped']);
  });

  it('advances playback, pauses and restarts', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 61);
    replay.start();

    expect(replay.getHud().time).toBe(0);
    replay.update(0.25);
    expect(replay.getHud().time).toBeCloseTo(0.25, 5);
    expect(replay.isPlaying()).toBe(true);

    replay.pause();
    replay.update(0.5);
    expect(replay.getHud().time).toBeCloseTo(0.25, 5);

    replay.play();
    replay.setSpeed(0.5);
    replay.update(0.25);
    expect(replay.getHud().time).toBeCloseTo(0.375, 5);

    replay.restart();
    expect(replay.getHud().time).toBe(0);
    expect(replay.isPlaying()).toBe(true);
  });

  it('toggles play/pause', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 10);
    replay.start();
    expect(replay.isPlaying()).toBe(true);
    replay.togglePlay();
    expect(replay.isPlaying()).toBe(false);
    replay.togglePlay();
    expect(replay.isPlaying()).toBe(true);
    replay.pause();
    expect(replay.isPlaying()).toBe(false);
    replay.play();
    expect(replay.isPlaying()).toBe(true);
  });

  it('interpolates player, board, camera and yaw at the midpoint', () => {
    const replay = new ReplaySystem();
    replay.record(makeSample(0, {
      player: { position: { x: 0, y: 0, z: 0 }, yaw: 0 },
    }), ['Start']);
    replay.record(makeSample(1, {
      player: { position: { x: 10, y: 2, z: 0 }, yaw: Math.PI },
      board: { position: { x: 10, y: 2.1, z: 0 } },
      camera: { position: { x: 10, y: 3.6, z: 0 } },
    }), ['End']);

    replay.start();
    replay.seek(0.5);
    const presentation = replay.getPresentation();
    expect(presentation).not.toBeNull();
    expect(presentation?.player.position.x).toBeCloseTo(5, 5);
    expect(presentation?.player.position.y).toBeCloseTo(1, 5);
    expect(presentation?.board.position.x).toBeCloseTo(5, 5);
    expect(presentation?.camera.position.x).toBeCloseTo(5, 5);
    expect(presentation?.player.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(presentation?.camera.mode).toBe('replay');
    expect(presentation?.labels).toContain('Start');
    expect(presentation?.labels).toContain('End');

    for (const value of [
      presentation?.camera.fov ?? NaN,
      presentation?.player.forwardSpeed ?? NaN,
      presentation?.board.quaternion.w ?? NaN,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('seeks with clamping and pauses at the end', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 61);
    replay.start();
    const duration = replay.getDuration();
    expect(duration).toBeCloseTo(1, 5);

    replay.seek(0.5);
    expect(replay.getHud().time).toBeCloseTo(0.5, 5);
    replay.seek(5);
    expect(replay.getHud().time).toBeCloseTo(duration, 5);

    replay.update(0.1);
    expect(replay.isPlaying()).toBe(false);
    expect(replay.getHud().time).toBeCloseTo(duration, 5);

    replay.seek(-1);
    expect(replay.getHud().time).toBe(0);
  });

  it('cycles slow-motion speeds', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 3);
    replay.start();
    expect(replay.getHud().speed).toBe(1);
    replay.cycleSpeed();
    expect(replay.getHud().speed).toBe(0.25);
    replay.cycleSpeed();
    expect(replay.getHud().speed).toBe(0.5);
    replay.cycleSpeed();
    expect(replay.getHud().speed).toBe(1);
    replay.setSpeed(2);
    expect(replay.getHud().speed).toBe(2);
    replay.setSpeed(0);
    expect(replay.getHud().speed).toBe(0.1);
  });

  it('resets and clears the whole buffer', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5);
    replay.start();
    expect(replay.isActive()).toBe(true);
    replay.reset();
    expect(replay.isActive()).toBe(false);
    expect(replay.canReplay()).toBe(false);
    expect(replay.getPresentation()).toBeNull();
    expect(replay.getDuration()).toBe(0);

    fillReplay(replay, 5);
    replay.start();
    replay.clear();
    expect(replay.canReplay()).toBe(false);
    expect(replay.isActive()).toBe(false);
  });

  it('dispose stops playback without throwing', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5);
    replay.start();
    expect(() => replay.dispose()).not.toThrow();
    expect(replay.isActive()).toBe(false);
    expect(replay.canReplay()).toBe(false);
  });
});

describe('ReplaySystem cameras', () => {
  it('cycles follow -> orbit -> free -> follow and keeps presentation mode replay', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5, 0.25);
    replay.start();
    expect(replay.getCameraMode()).toBe('follow');

    replay.cycleCamera();
    expect(replay.getCameraMode()).toBe('orbit');
    expect(replay.getPresentation()?.camera.mode).toBe('replay');

    replay.cycleCamera();
    expect(replay.getCameraMode()).toBe('free');
    expect(replay.getPresentation()?.camera.mode).toBe('replay');

    replay.cycleCamera();
    expect(replay.getCameraMode()).toBe('follow');
    replay.setCameraMode('orbit');
    expect(replay.getCameraMode()).toBe('orbit');
  });

  it('moves the orbit camera with input and auto-orbits when idle', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5, 0.25);
    replay.start();
    replay.setCameraMode('orbit');
    replay.pause();

    const start = replay.getPresentation()?.camera;
    expect(start).toBeDefined();
    replay.update(0.5, control({ orbitX: 1 }));
    const moved = replay.getPresentation()?.camera;
    expect(moved).toBeDefined();
    if (!start || !moved) return;
    const movedDistance = Math.hypot(moved.position.x - start.position.x, moved.position.z - start.position.z);
    expect(movedDistance).toBeGreaterThan(0.05);
    expect(moved.position.y).toBeGreaterThanOrEqual(0.3);

    const beforeAuto = moved.position;
    replay.update(0.5);
    const afterAuto = replay.getPresentation()?.camera;
    expect(afterAuto).toBeDefined();
    if (!afterAuto) return;
    const autoDistance = Math.hypot(
      afterAuto.position.x - beforeAuto.x,
      afterAuto.position.z - beforeAuto.z,
    );
    expect(autoDistance).toBeGreaterThan(0.05);
  });

  it('zooms the orbit camera while paused', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5, 0.25);
    replay.start();
    replay.setCameraMode('orbit');
    replay.pause();

    const before = replay.getPresentation()?.camera;
    replay.update(0.5, control({ zoom: 1 }));
    const after = replay.getPresentation()?.camera;
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    if (!before || !after) return;
    const player = replay.getPresentation()?.player;
    expect(player).toBeDefined();
    if (!player) return;
    const distanceBefore = Math.hypot(
      before.position.x - player.position.x,
      before.position.z - player.position.z,
    );
    const distanceAfter = Math.hypot(
      after.position.x - player.position.x,
      after.position.z - player.position.z,
    );
    expect(distanceAfter).toBeGreaterThan(distanceBefore);
  });

  it('moves the free camera with direct look and pan axes', () => {
    const replay = new ReplaySystem();
    fillReplay(replay, 5, 0.25);
    replay.start();
    replay.setCameraMode('free');
    replay.pause();

    const before = replay.getPresentation()?.camera;
    expect(before).toBeDefined();
    if (!before) return;

    replay.update(0.2, control({ lookX: 0.4, orbitX: 1, panY: 1 }));
    const after = replay.getPresentation()?.camera;
    expect(after).toBeDefined();
    if (!after) return;

    expect(after.yaw).toBeCloseTo(before.yaw - 0.4, 5);
    expect(after.position.x).not.toBeCloseTo(before.position.x, 5);
    expect(after.position.y).toBeGreaterThanOrEqual(0.3);
    expect(after.fov).toBe(70);
    expect(after.mode).toBe('replay');
  });

  it('returns interpolated recorded camera in follow mode', () => {
    const replay = new ReplaySystem();
    replay.record(makeSample(0, { camera: { position: { x: 0, y: 1.6, z: 0 }, fov: 90 } }));
    replay.record(makeSample(1, { camera: { position: { x: 10, y: 1.6, z: 0 }, fov: 100 } }));
    replay.start();
    replay.seek(0.5);
    const camera = replay.getPresentation()?.camera;
    expect(camera?.position.x).toBeCloseTo(5, 5);
    expect(camera?.fov).toBeCloseTo(95, 5);
    expect(camera?.mode).toBe('replay');
  });
});

describe('SessionMarkerSystem', () => {
  it('places markers, recycles the oldest and cycles labels', () => {
    const events = new EventBus();
    const placed: { label: string; index: number; id: string }[] = [];
    events.on('session:markerPlaced', (event) => placed.push({ label: event.label, index: event.index, id: event.markerId }));
    const session = new SessionMarkerSystem(events, 5);
    const ids: string[] = [];

    for (let i = 0; i < 6; i++) {
      const marker = session.place({ position: { x: i, y: 0, z: 0 }, yaw: i });
      expect(marker).not.toBeNull();
      if (!marker) return;
      ids.push(marker.id);
      expect(marker.label).toBe(`Marker ${(i % 5) + 1}`);
    }

    expect(session.getMarkers().length).toBe(5);
    expect(session.getMarkers().some((marker) => marker.id === ids[0])).toBe(false);
    const active = session.getActive();
    expect(active?.id).toBe(ids[5]);
    expect(active?.label).toBe('Marker 1');
    expect(active?.position.x).toBe(5);
    expect(placed.length).toBe(6);

    const hud = session.getHudState();
    expect(hud.count).toBe(5);
    expect(hud.markers.length).toBe(5);
    expect(hud.placedLabel).toBe('Marker 1');
  });

  it('sets the active marker and cycles cyclically', () => {
    const events = new EventBus();
    const session = new SessionMarkerSystem(events);
    const first = session.place({ position: { x: 0, y: 0, z: 0 }, yaw: 0 });
    const second = session.place({ position: { x: 1, y: 0, z: 0 }, yaw: 0.5 });
    const third = session.place({ position: { x: 2, y: 0, z: 0 }, yaw: 1 });
    expect(first && second && third).toBeTruthy();
    if (!first || !second || !third) return;

    expect(session.getActive()?.id).toBe(third.id);
    expect(session.setActive(first.id)).toBe(true);
    expect(session.getActive()?.id).toBe(first.id);
    expect(session.setActive('missing')).toBe(false);

    expect(session.cycle()?.id).toBe(second.id);
    expect(session.cycle()?.id).toBe(third.id);
    expect(session.cycle()?.id).toBe(first.id);
    expect(session.cycle(-1)?.id).toBe(third.id);
  });

  it('returns spawn poses and preserves district information', () => {
    const events = new EventBus();
    const session = new SessionMarkerSystem(events);
    const marker = session.place({
      position: { x: 3, y: 4, z: 5 },
      yaw: 0.75,
      districtId: 'park',
    });
    expect(marker?.districtId).toBe('park');

    const spawn = session.getSpawn();
    expect(spawn?.position).toEqual({ x: 3, y: 4, z: 5 });
    expect(spawn?.yaw).toBe(0.75);
    expect(spawn?.districtId).toBe('park');
    expect(spawn?.label).toBe('Marker 1');
    expect(session.getSpawn(marker?.id)).toEqual(spawn);
    expect(session.getSpawn('missing')).toBeNull();
  });

  it('notifies returns, raises/decays the flash and updates active', () => {
    const events = new EventBus();
    const returns: { id: string; position: { x: number; y: number; z: number } }[] = [];
    events.on('session:markerReturned', (event) => returns.push({ id: event.markerId, position: event.position }));
    const session = new SessionMarkerSystem(events);
    const first = session.place({ position: { x: 1, y: 0, z: 0 }, yaw: 0 });
    const second = session.place({ position: { x: 2, y: 0, z: 0 }, yaw: 0 });
    expect(first && second).toBeTruthy();
    if (!first || !second) return;

    session.setActive(first.id);
    session.notifyReturned(second);
    expect(session.getActive()?.id).toBe(second.id);
    expect(returns).toHaveLength(1);
    expect(returns[0].position.x).toBe(2);
    expect(returns[0].id).toBe(second.id);
    expect(session.getHudState().returnFlash).toBe(1);

    session.tick(0.7);
    expect(session.getHudState().returnFlash).toBeCloseTo(0.5, 5);
    expect(session.getHudState(0.25).returnFlash).toBe(0.25);
  });

  it('removes, clears and rejects invalid poses', () => {
    const events = new EventBus();
    const removed: string[] = [];
    events.on('session:markerRemoved', (event) => removed.push(event.markerId));
    const session = new SessionMarkerSystem(events);
    const first = session.place({ position: { x: 0, y: 0, z: 0 }, yaw: 0 });
    const second = session.place({ position: { x: 1, y: 0, z: 0 }, yaw: 0 });
    const third = session.place({ position: { x: 2, y: 0, z: 0 }, yaw: 0 });
    expect(first && second && third).toBeTruthy();
    if (!first || !second || !third) return;

    session.remove(third.id);
    expect(removed).toEqual([third.id]);
    expect(session.getActive()?.id).toBe(second.id);
    session.remove('missing');
    expect(removed).toHaveLength(1);

    session.clear();
    expect(session.getMarkers()).toHaveLength(0);
    expect(session.getActive()).toBeNull();
    expect(session.getHudState().count).toBe(0);
    expect(session.getHudState().placedLabel).toBeNull();

    expect(session.place({ position: { x: NaN, y: 0, z: 0 }, yaw: 0 })).toBeNull();
    expect(session.place({ position: { x: 0, y: 0, z: 0 }, yaw: Infinity })).toBeNull();
    expect(session.getMarkers()).toHaveLength(0);
  });

  it('returns copies so callers cannot mutate marker state', () => {
    const events = new EventBus();
    const session = new SessionMarkerSystem(events);
    const marker = session.place({ position: { x: 1, y: 2, z: 3 }, yaw: 0 });
    expect(marker).not.toBeNull();
    if (!marker) return;
    marker.position.x = 999;
    const stored = session.getMarkers()[0];
    expect(stored.position.x).toBe(1);
    stored.position.z = 999;
    expect(session.getMarkers()[0].position.z).toBe(3);
  });
});
