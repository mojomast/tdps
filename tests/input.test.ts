import { describe, expect, it, vi } from 'vitest';
import type { ActionName, GameSettings, InputSnapshot, SettingsStoreLike } from '../src/contracts';
import { SettingsStore } from '../src/core/Settings';
import { CAMERA } from '../src/config/tuning';
import { InputManager, type GamepadProvider } from '../src/input/InputManager';
import { InputRecorder, cloneRecording, sanitizeRecording } from '../src/input/InputRecorder';
import {
  ACTION_NAMES,
  BINDINGS_STORAGE_KEY,
  DEFAULT_BINDINGS,
  GAMEPAD_AXIS_MAP,
  GAMEPAD_BUTTON_MAP,
  GAMEPAD_DEADZONE,
  GAMEPAD_LOOK_FIXED_DT,
  GAMEPAD_LOOK_SPEED_RAD_PER_SEC,
  GAMEPAD_TRIGGER_THRESHOLD,
  bindingListLabel,
  cloneBindings,
  findBindingConflicts,
  isValidBindingCode,
  keyLabel,
  loadBindings,
  mergeBindings,
  parseBindings,
  saveBindings,
  serializeBindings,
  type BindingStorage,
} from '../src/input/bindings';

// ---------------------------------------------------------------------------
// Mocks (no jsdom dependency — the suite runs in the node environment)
// ---------------------------------------------------------------------------

type Listener = (event: Event) => void;

class MockEventTarget {
  listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  emit(type: string, event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event as Event);
  }
}

class MockWindow extends MockEventTarget {}

type PointerLockBehavior = 'grant' | 'promise-grant' | 'promise-reject' | 'throw';

interface MockDocOptions {
  behavior?: PointerLockBehavior;
  canvasLockable?: boolean;
  documentElementLockable?: boolean;
}

class MockDocument extends MockEventTarget {
  pointerLockElement: unknown = null;
  hidden = false;
  visibilityState: 'visible' | 'hidden' = 'visible';
  requested: string[] = [];

  exitPointerLock = vi.fn((): void => {
    if (this.pointerLockElement !== null) {
      this.pointerLockElement = null;
      this.emit('pointerlockchange', {});
    }
  });

  readonly canvas: { id: string; tagName: string; requestPointerLock?: () => unknown };
  readonly documentElement: { requestPointerLock?: () => unknown };

  constructor(options: MockDocOptions = {}) {
    super();
    const behavior = options.behavior ?? 'grant';
    const doRequest = (label: string): unknown => {
      this.requested.push(label);
      if (behavior === 'throw') throw new Error('pointer lock denied');
      if (behavior === 'promise-reject') return Promise.reject(new Error('pointer lock denied'));
      this.pointerLockElement = label === 'game-canvas' ? this.canvas : this.documentElement;
      this.emit('pointerlockchange', {});
      return behavior === 'promise-grant' ? Promise.resolve() : undefined;
    };
    this.canvas = { id: 'game-canvas', tagName: 'CANVAS' };
    if (options.canvasLockable !== false) this.canvas.requestPointerLock = () => doRequest('game-canvas');
    this.documentElement = {};
    if (options.documentElementLockable !== false) {
      this.documentElement.requestPointerLock = () => doRequest('documentElement');
    }
  }

  getElementById(id: string): unknown {
    return id === 'game-canvas' ? this.canvas : null;
  }
}

class FakeStorage implements BindingStorage {
  map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const CANVAS_TARGET = { id: 'game-canvas', tagName: 'CANVAS' };
const UI_TARGET = { id: 'btn-free-skate', tagName: 'BUTTON' };

interface KeyOpts {
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}

function keyEvent(code: string, opts: KeyOpts & { type?: string } = {}) {
  return {
    type: opts.type ?? 'keydown',
    code,
    repeat: opts.repeat ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    altKey: opts.altKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    target: opts.target,
    preventDefault: vi.fn(),
  };
}

function pressKey(target: MockWindow, code: string, opts: KeyOpts = {}) {
  const ev = keyEvent(code, { ...opts, type: 'keydown' });
  target.emit('keydown', ev);
  return ev;
}

function releaseKey(target: MockWindow, code: string): void {
  target.emit('keyup', keyEvent(code, { type: 'keyup' }));
}

interface MouseOpts {
  type?: string;
  button?: number;
  movementX?: number;
  movementY?: number;
  target?: unknown;
  ctrlKey?: boolean;
}

function mouseEvent(opts: MouseOpts = {}) {
  return {
    type: opts.type ?? 'mousedown',
    button: opts.button ?? 0,
    movementX: opts.movementX ?? 0,
    movementY: opts.movementY ?? 0,
    target: opts.target,
    ctrlKey: opts.ctrlKey ?? false,
    preventDefault: vi.fn(),
  };
}

interface PadSpec {
  buttons?: Record<number, boolean | number | { pressed?: boolean; value?: number }>;
  axes?: number[];
  mapping?: string;
  connected?: boolean;
}

function makePad(spec: PadSpec = {}): Gamepad {
  const buttons: GamepadButton[] = [];
  for (let i = 0; i < 16; i++) {
    const raw = spec.buttons?.[i];
    let pressed = false;
    let value = 0;
    if (typeof raw === 'boolean') {
      pressed = raw;
      value = raw ? 1 : 0;
    } else if (typeof raw === 'number') {
      value = raw;
      pressed = raw > GAMEPAD_TRIGGER_THRESHOLD;
    } else if (raw) {
      pressed = raw.pressed ?? false;
      value = raw.value ?? (pressed ? 1 : 0);
    }
    buttons.push({ pressed, touched: pressed, value } as GamepadButton);
  }
  return {
    id: 'Mock Pad',
    index: 0,
    connected: spec.connected ?? true,
    mapping: spec.mapping ?? 'standard',
    timestamp: 0,
    axes: spec.axes ?? [0, 0, 0, 0],
    buttons,
    vibrationActuator: null,
    hapticActuators: [],
  } as unknown as Gamepad;
}

function makeGamepads(initial: (Gamepad | null)[] = []) {
  const state = { pads: initial, throwOnCall: false };
  const provider: GamepadProvider = {
    getGamepads: () => {
      if (state.throwOnCall) throw new Error('getGamepads blocked');
      return state.pads;
    },
  };
  return { provider, state };
}

function makeClock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    set: (ms: number) => {
      t = ms;
    },
  };
}

interface HarnessOptions {
  forceMouse?: boolean;
  storage?: BindingStorage | null;
  doc?: MockDocument | null;
  nav?: GamepadProvider | null;
  settings?: SettingsStoreLike;
  target?: MockWindow;
  clock?: () => number;
}

function createHarness(opts: HarnessOptions = {}) {
  const target = opts.target ?? new MockWindow();
  const doc = opts.doc === undefined ? new MockDocument() : opts.doc;
  const settings: SettingsStoreLike = opts.settings ?? new SettingsStore(null);
  const nav = opts.nav === undefined ? null : opts.nav;
  const mgr = new InputManager(settings, undefined, target as unknown as Window, {
    forceMouse: opts.forceMouse,
    storage: opts.storage === undefined ? null : opts.storage,
    document: doc as unknown as Document | null,
    navigator: nav,
    now: opts.clock,
  });
  return { mgr, target, doc, settings };
}

function expectEmpty(s: InputSnapshot): void {
  for (const action of ACTION_NAMES) expect(s.actions[action], `actions.${action}`).toBe(false);
  expect(s.pressed.size).toBe(0);
  expect(s.released.size).toBe(0);
  expect(s.steer).toBe(0);
  expect(s.pushAxis).toBe(0);
  expect(s.brakeAxis).toBe(0);
  expect(s.lookX).toBe(0);
  expect(s.lookY).toBe(0);
  expect(s.gamepad).toBe(false);
}

// ---------------------------------------------------------------------------
// bindings.ts
// ---------------------------------------------------------------------------

describe('bindings', () => {
  it('exposes the exact contract defaults for every action', () => {
    expect(ACTION_NAMES).toHaveLength(26);
    expect([...ACTION_NAMES].sort()).toEqual([...new Set(ACTION_NAMES)].sort());
    expect(Object.keys(DEFAULT_BINDINGS).sort()).toEqual([...ACTION_NAMES].sort());
    expect(DEFAULT_BINDINGS).toEqual({
      push: ['KeyW', 'ArrowUp'],
      brake: ['KeyS', 'ArrowDown'],
      powerslide: ['ShiftLeft', 'ShiftRight'],
      jump: ['Space'],
      kickflip: ['Mouse0'],
      heelflip: ['Mouse2'],
      shoveit: ['Mouse1', 'KeyB'],
      grab: ['KeyG'],
      manual: ['KeyC'],
      noseManual: ['KeyX'],
      grind: ['KeyF'],
      rotateLeft: ['KeyQ'],
      rotateRight: ['KeyE'],
      placeMarker: ['KeyT'],
      returnMarker: ['KeyR'],
      replay: ['KeyV'],
      challenges: ['Tab'],
      pause: ['Escape'],
      tutorial: ['KeyH'],
      switchStance: ['KeyN'],
      up: ['ArrowUp', 'KeyW'],
      down: ['KeyS'],
      left: ['KeyA'],
      right: ['KeyD'],
      confirm: ['Enter'],
      back: ['Escape', 'Backspace'],
    });
  });

  it('cloneBindings returns an independent deep copy', () => {
    const copy = cloneBindings(DEFAULT_BINDINGS);
    expect(copy).toEqual(DEFAULT_BINDINGS);
    copy.push.push('KeyZ');
    copy.jump = [];
    expect(DEFAULT_BINDINGS.push).toEqual(['KeyW', 'ArrowUp']);
    expect(DEFAULT_BINDINGS.jump).toEqual(['Space']);
  });

  it('produces human-readable key labels', () => {
    expect(keyLabel('Mouse0')).toBe('Left Click');
    expect(keyLabel('Mouse1')).toBe('Middle Click');
    expect(keyLabel('Mouse2')).toBe('Right Click');
    expect(keyLabel('Mouse3')).toBe('Mouse Back');
    expect(keyLabel('Mouse4')).toBe('Mouse Forward');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('ShiftLeft')).toBe('Shift');
    expect(keyLabel('ShiftRight')).toBe('Right Shift');
    expect(keyLabel('ControlLeft')).toBe('Ctrl');
    expect(keyLabel('AltLeft')).toBe('Alt');
    expect(keyLabel('ArrowUp')).toBe('Up Arrow');
    expect(keyLabel('ArrowDown')).toBe('Down Arrow');
    expect(keyLabel('ArrowLeft')).toBe('Left Arrow');
    expect(keyLabel('ArrowRight')).toBe('Right Arrow');
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit7')).toBe('7');
    expect(keyLabel('NumpadEnter')).toBe('Num Enter');
    expect(keyLabel('Numpad4')).toBe('Num 4');
    expect(keyLabel('Escape')).toBe('Esc');
    expect(keyLabel('Tab')).toBe('Tab');
    expect(keyLabel('Enter')).toBe('Enter');
    expect(keyLabel('Backspace')).toBe('Backspace');
    expect(keyLabel('F5')).toBe('F5');
    expect(keyLabel('Semicolon')).toBe(';');
    expect(keyLabel('')).toBe('');
    expect(keyLabel('SomeUnknownCode')).toBe('SomeUnknownCode');
    expect(bindingListLabel(['KeyW', 'ArrowUp'])).toBe('W / Up Arrow');
    expect(bindingListLabel([])).toBe('Unbound');
  });

  it('validates KeyboardEvent.code and MouseN pseudo-codes', () => {
    const valid = [
      'KeyA', 'KeyZ', 'Digit0', 'Digit9', 'Numpad5', 'NumpadAdd', 'F1', 'F12', 'F24',
      'ArrowLeft', 'ArrowUp', 'Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4',
      'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
      'MetaLeft', 'MetaRight', 'Space', 'Tab', 'Enter', 'Escape', 'Backspace', 'Semicolon',
      'Quote', 'BracketLeft', 'BracketRight', 'Minus', 'Equal', 'Comma', 'Period', 'Slash',
      'Backquote', 'Backslash', 'CapsLock', 'PageUp', 'PageDown', 'Delete', 'Home', 'End',
      'Insert', 'IntlBackslash', 'MediaPlayPause', 'AudioVolumeUp',
    ];
    for (const code of valid) expect(isValidBindingCode(code), code).toBe(true);
    const invalid: unknown[] = [
      '', 'Keya', 'KeyAB', 'Key1', 'Digit10', 'Mouse5', 'Mouse-1', 'F25', 'F0', 'Foo',
      ' KeyW', 'KeyW ', 'ArrowUp2', 'Control', 'Spacebar', 123, null, undefined, {}, [],
    ];
    for (const code of invalid) expect(isValidBindingCode(code), String(code)).toBe(false);
  });

  it('mergeBindings validates, dedupes, unbinds on [] and ignores invalid-only lists', () => {
    const merged = mergeBindings(DEFAULT_BINDINGS, {
      jump: ['KeyJ', 'KeyJ', 'NotAKey', 42 as unknown as string],
      grab: [],
      grind: ['garbage'],
      bogus: ['KeyQ'],
    } as Partial<Record<ActionName, string[]>>);
    expect(merged.jump).toEqual(['KeyJ']);
    expect(merged.grab).toEqual([]);
    expect(merged.grind).toEqual(['KeyF']);
    expect(merged.push).toEqual(['KeyW', 'ArrowUp']);
    expect(merged.push).not.toBe(DEFAULT_BINDINGS.push);
    expect((merged as Record<string, unknown>).bogus).toBeUndefined();
    expect(mergeBindings(DEFAULT_BINDINGS, null)).toEqual(DEFAULT_BINDINGS);
    expect(mergeBindings(DEFAULT_BINDINGS, { jump: undefined })).toEqual(DEFAULT_BINDINGS);
  });

  it('serializes and parses the versioned payload, tolerating corrupt data', () => {
    const custom = cloneBindings(DEFAULT_BINDINGS);
    custom.jump = ['KeyJ'];
    custom.grab = [];
    const raw = serializeBindings(custom);
    expect(JSON.parse(raw)).toEqual({ version: 1, bindings: custom });
    expect(parseBindings(raw)).toEqual(custom);

    // Flat legacy map + unknown action + invalid codes + explicit unbind.
    const flat = JSON.stringify({ jump: ['KeyJ'], bogus: ['KeyQ'], push: ['Nope'], grab: [] });
    expect(parseBindings(flat)).toEqual({ jump: ['KeyJ'], grab: [] });

    for (const bad of ['', '   ', 'not json', '[]', '42', 'null', 'true', '"str"']) {
      expect(parseBindings(bad), bad).toEqual({});
    }
    expect(parseBindings(null)).toEqual({});
    expect(parseBindings(undefined)).toEqual({});
    expect(parseBindings(JSON.stringify({ version: 1, bindings: { jump: ['KeyJ', 'KeyJ', 5] } }))).toEqual({
      jump: ['KeyJ'],
    });
  });

  it('loads/saves via storage safely and honors stored unbinds', () => {
    const storage = new FakeStorage();
    expect(loadBindings(storage)).toEqual(DEFAULT_BINDINGS);
    expect(saveBindings({ ...cloneBindings(DEFAULT_BINDINGS), jump: ['KeyJ'] }, storage)).toBe(true);
    expect(storage.map.has(BINDINGS_STORAGE_KEY)).toBe(true);
    expect(loadBindings(storage).jump).toEqual(['KeyJ']);
    expect(loadBindings(storage).grab).toEqual(['KeyG']);

    storage.setItem(BINDINGS_STORAGE_KEY, '{oops');
    expect(loadBindings(storage)).toEqual(DEFAULT_BINDINGS);

    storage.setItem(
      BINDINGS_STORAGE_KEY,
      JSON.stringify({ version: 1, bindings: { jump: ['Nope'], grab: [], push: ['KeyI', 'Bad Code'] } }),
    );
    const loaded = loadBindings(storage);
    expect(loaded.jump).toEqual(['Space']); // all-invalid list → default
    expect(loaded.grab).toEqual([]); // explicit unbind preserved
    expect(loaded.push).toEqual(['KeyI']);

    const broken: BindingStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadBindings(broken)).toEqual(DEFAULT_BINDINGS);
    expect(saveBindings(DEFAULT_BINDINGS, broken)).toBe(false);
    expect(saveBindings(DEFAULT_BINDINGS, null)).toBe(false);
    expect(loadBindings(null)).toEqual(DEFAULT_BINDINGS);
  });

  it('finds binding conflicts', () => {
    expect(findBindingConflicts(DEFAULT_BINDINGS, 'KeyW')).toEqual(['push', 'up']);
    expect(findBindingConflicts(DEFAULT_BINDINGS, 'KeyW', 'up')).toEqual(['push']);
    expect(findBindingConflicts(DEFAULT_BINDINGS, 'Escape')).toEqual(['pause', 'back']);
    expect(findBindingConflicts(DEFAULT_BINDINGS, 'KeyZ')).toEqual([]);
  });

  it('exports the THPS-style Xbox gamepad mapping constants', () => {
    expect(GAMEPAD_BUTTON_MAP).toEqual({
      jump: [0],
      grab: [1],
      grind: [3],
      powerslide: [4],
      rotateLeft: [4],
      brake: [5],
      rotateRight: [5],
      manual: [6],
      switchStance: [7],
      challenges: [8],
      pause: [9],
      placeMarker: [10],
      returnMarker: [11],
      up: [12],
      down: [13],
      left: [14],
      right: [15],
    });
    expect(GAMEPAD_AXIS_MAP).toEqual({ steer: 0, lookX: 2, lookY: 3 });
    expect(GAMEPAD_DEADZONE).toBe(0.14);
    expect(GAMEPAD_TRIGGER_THRESHOLD).toBe(0.35);
  });
});

// ---------------------------------------------------------------------------
// Lifecycle & basic snapshot semantics
// ---------------------------------------------------------------------------

describe('InputManager lifecycle', () => {
  it('returns an all-false snapshot with no input', () => {
    const { mgr } = createHarness();
    const s = mgr.sample(7, 0.5);
    expect(s.tick).toBe(7);
    expect(s.time).toBe(0.5);
    expect(Object.keys(s.actions).sort()).toEqual([...ACTION_NAMES].sort());
    expectEmpty(s);
    mgr.dispose();
  });

  it('auto-attaches, attach() is idempotent, dispose() detaches and re-attach works', () => {
    const target = new MockWindow();
    const { mgr, doc } = createHarness({ target });
    expect(target.listenerCount('keydown')).toBe(1);
    expect(target.listenerCount('mousedown')).toBe(1);
    expect(doc!.listenerCount('pointerlockchange')).toBe(1);

    mgr.attach();
    mgr.attach();
    expect(target.listenerCount('keydown')).toBe(1);
    expect(target.listenerCount('mousedown')).toBe(1);
    expect(doc!.listenerCount('pointerlockchange')).toBe(1);

    target.emit('keydown', keyEvent('KeyW'));
    expect(mgr.sample(0, 0).pressed.has('push')).toBe(true);

    mgr.dispose();
    expect(target.listenerCount('keydown')).toBe(0);
    expect(target.listenerCount('mouseup')).toBe(0);
    expect(target.listenerCount('blur')).toBe(0);
    expect(doc!.listenerCount('pointerlockchange')).toBe(0);
    expect(doc!.listenerCount('visibilitychange')).toBe(0);

    // Events after dispose are ignored and held state was cleared.
    target.emit('keydown', keyEvent('Space'));
    expectEmpty(mgr.sample(1, 0.1));

    // Re-attach after dispose.
    mgr.attach();
    target.emit('keydown', keyEvent('Space'));
    const s = mgr.sample(2, 0.2);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    mgr.dispose();
  });

  it('runs without window, document or navigator (node-safe, no throw)', () => {
    const settings = new SettingsStore(null);
    const mgr = new InputManager(settings, undefined, undefined, { storage: null });
    expect(mgr.isEnabled()).toBe(true);
    expect(mgr.isPointerLocked()).toBe(false);
    expect(() => mgr.attach()).not.toThrow();
    expect(() => mgr.requestPointerLock()).not.toThrow();
    expect(() => mgr.exitPointerLock()).not.toThrow();

    mgr.pulseAction('jump');
    let s = mgr.sample(0, 0);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(s.released).toEqual(new Set(['jump']));

    mgr.setVirtualAction('push', true);
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.push).toBe(true);
    expect(s.pushAxis).toBe(1);

    mgr.injectLook(2, 3);
    expect(mgr.consumeLookDelta()).toEqual({ x: 2, y: 3 });

    mgr.setEnabled(false);
    expectEmpty(mgr.sample(2, 2 / 120));
    expect(() => mgr.dispose()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

describe('keyboard input', () => {
  it('holds push via W, emits edges once and releases cleanly', () => {
    const { mgr, target } = createHarness();
    const down = pressKey(target, 'KeyW');
    expect(down.preventDefault).toHaveBeenCalledTimes(1);

    const s1 = mgr.sample(0, 0);
    expect(s1.actions.push).toBe(true);
    expect(s1.actions.up).toBe(true);
    expect(s1.pressed).toEqual(new Set(['push', 'up']));
    expect(s1.released.size).toBe(0);
    expect(s1.pushAxis).toBe(1);
    expect(s1.brakeAxis).toBe(0);
    expect(s1.steer).toBe(0);
    expect(s1.gamepad).toBe(false);

    const s2 = mgr.sample(1, 1 / 120);
    expect(s2.actions.push).toBe(true);
    expect(s2.actions.up).toBe(true);
    expect(s2.pressed.size).toBe(0);
    expect(s2.released.size).toBe(0);
    expect(s2.pushAxis).toBe(1);

    releaseKey(target, 'KeyW');
    const s3 = mgr.sample(2, 2 / 120);
    expect(s3.actions.push).toBe(false);
    expect(s3.actions.up).toBe(false);
    expect(s3.pressed.size).toBe(0);
    expect(s3.released).toEqual(new Set(['push', 'up']));
    expect(s3.pushAxis).toBe(0);

    const s4 = mgr.sample(3, 3 / 120);
    expect(s4.released.size).toBe(0);
    expect(s4.actions.push).toBe(false);
  });

  it('every default binding triggers its action and releases cleanly', () => {
    const { mgr, target } = createHarness();
    for (const action of ACTION_NAMES) {
      const code = DEFAULT_BINDINGS[action][0];
      if (code.startsWith('Mouse')) {
        target.emit('mousedown', mouseEvent({ button: Number(code.slice(5)), target: CANVAS_TARGET }));
      } else {
        pressKey(target, code);
      }
      const down = mgr.sample(0, 0);
      expect(down.actions[action], `${action} via ${code}`).toBe(true);
      expect(down.pressed.has(action), `pressed edge ${action} via ${code}`).toBe(true);

      if (code.startsWith('Mouse')) {
        target.emit('mouseup', mouseEvent({ type: 'mouseup', button: Number(code.slice(5)), target: CANVAS_TARGET }));
      } else {
        releaseKey(target, code);
      }
      const up = mgr.sample(1, 1 / 120);
      expect(up.actions[action], `released ${action} via ${code}`).toBe(false);
      expect(up.released.has(action), `released edge ${action} via ${code}`).toBe(true);
    }
  });

  it('ignores key repeat for edges but keeps the action held and still prevents default', () => {
    const { mgr, target } = createHarness();
    pressKey(target, 'Space');
    let s = mgr.sample(0, 0);
    expect(s.pressed).toEqual(new Set(['jump']));

    const rep = pressKey(target, 'Space', { repeat: true });
    expect(rep.preventDefault).toHaveBeenCalled();
    s = mgr.sample(1, 1 / 120);
    expect(s.pressed.size).toBe(0);
    expect(s.actions.jump).toBe(true);

    releaseKey(target, 'Space');
    s = mgr.sample(2, 2 / 120);
    expect(s.released).toEqual(new Set(['jump']));
    expect(s.actions.jump).toBe(false);
  });

  it('maps A/D to steer -1/+1, W to pushAxis and S to brakeAxis, cancelling opposing keys', () => {
    const { mgr, target } = createHarness();

    pressKey(target, 'KeyD');
    let s = mgr.sample(0, 0);
    expect(s.steer).toBe(1);
    expect(s.actions.right).toBe(true);
    expect(s.actions.left).toBe(false);
    expect(s.pressed).toEqual(new Set(['right']));
    expect(s.pushAxis).toBe(0);

    pressKey(target, 'KeyA');
    s = mgr.sample(1, 1 / 120);
    expect(s.steer).toBe(0);
    expect(s.actions.left).toBe(true);
    expect(s.actions.right).toBe(true);
    expect(s.pressed).toEqual(new Set(['left']));

    releaseKey(target, 'KeyD');
    s = mgr.sample(2, 2 / 120);
    expect(s.steer).toBe(-1);
    expect(s.released).toEqual(new Set(['right']));
    expect(s.actions.left).toBe(true);

    releaseKey(target, 'KeyA');
    s = mgr.sample(3, 3 / 120);
    expect(s.steer).toBe(0);
    expect(s.released).toEqual(new Set(['left']));

    pressKey(target, 'KeyS');
    s = mgr.sample(4, 4 / 120);
    expect(s.brakeAxis).toBe(1);
    expect(s.actions.brake).toBe(true);
    expect(s.actions.down).toBe(true);
    expect(s.pushAxis).toBe(0);

    pressKey(target, 'KeyW');
    s = mgr.sample(5, 5 / 120);
    expect(s.pushAxis).toBe(1);
    expect(s.brakeAxis).toBe(1);
    expect(s.actions.push).toBe(true);
    expect(s.actions.brake).toBe(true);

    releaseKey(target, 'KeyS');
    releaseKey(target, 'KeyW');
    s = mgr.sample(6, 6 / 120);
    expect(s.pushAxis).toBe(0);
    expect(s.brakeAxis).toBe(0);

    // Arrow aliases: ArrowUp pushes/up; ArrowDown brakes (the `down` action itself is KeyS only).
    pressKey(target, 'ArrowUp');
    pressKey(target, 'ArrowDown');
    s = mgr.sample(7, 7 / 120);
    expect(s.actions.push).toBe(true);
    expect(s.actions.up).toBe(true);
    expect(s.actions.brake).toBe(true);
    expect(s.actions.down).toBe(false);
    expect(s.pushAxis).toBe(1);
    expect(s.brakeAxis).toBe(1);
  });

  it('supports Shift powerslide and other default keys', () => {
    const { mgr, target } = createHarness();
    pressKey(target, 'ShiftRight');
    let s = mgr.sample(0, 0);
    expect(s.actions.powerslide).toBe(true);
    expect(s.pressed).toEqual(new Set(['powerslide']));
    releaseKey(target, 'ShiftRight');
    s = mgr.sample(1, 1 / 120);
    expect(s.released).toEqual(new Set(['powerslide']));

    pressKey(target, 'KeyQ');
    pressKey(target, 'KeyE');
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.rotateLeft).toBe(true);
    expect(s.actions.rotateRight).toBe(true);
  });

  it('queues both edges for a quick tap fully completed between samples', () => {
    const { mgr, target } = createHarness();
    pressKey(target, 'Space');
    releaseKey(target, 'Space');
    let s = mgr.sample(0, 0);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(s.released).toEqual(new Set(['jump']));
    expect(s.actions.jump).toBe(false);

    s = mgr.sample(1, 1 / 120);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);

    // Release + re-press between samples keeps it held and emits both edges.
    pressKey(target, 'KeyG');
    mgr.sample(2, 2 / 120);
    releaseKey(target, 'KeyG');
    pressKey(target, 'KeyG');
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed).toEqual(new Set(['grab']));
    expect(s.released).toEqual(new Set(['grab']));
  });

  it('prevents default for navigation keys and bound keys, but not shortcuts or unbound keys', () => {
    const { mgr, target } = createHarness();
    const prevented = ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'];
    for (const code of prevented) {
      const ev = pressKey(target, code);
      expect(ev.preventDefault, code).toHaveBeenCalled();
      releaseKey(target, code);
      mgr.sample(0, 0);
    }
    for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyG', 'ShiftLeft', 'Escape']) {
      const ev = pressKey(target, code);
      expect(ev.preventDefault, code).toHaveBeenCalled();
      releaseKey(target, code);
      mgr.sample(1, 1 / 120);
    }
    const unbound = pressKey(target, 'KeyZ');
    expect(unbound.preventDefault).not.toHaveBeenCalled();
    releaseKey(target, 'KeyZ');
    mgr.sample(2, 2 / 120);

    const repeatTab = pressKey(target, 'Tab', { repeat: true });
    expect(repeatTab.preventDefault).toHaveBeenCalled();
    releaseKey(target, 'Tab');
    mgr.sample(3, 3 / 120);

    // Browser shortcuts with Ctrl/Meta/Alt are not swallowed and do not trigger gameplay.
    const ctrlR = pressKey(target, 'KeyR', { ctrlKey: true });
    expect(ctrlR.preventDefault).not.toHaveBeenCalled();
    const s = mgr.sample(4, 4 / 120);
    expect(s.actions.returnMarker).toBe(false);
    expect(s.pressed.size).toBe(0);
    releaseKey(target, 'KeyR');

    // Shift is not a shortcut modifier: Shift+W still pushes.
    const shiftW = pressKey(target, 'KeyW', { shiftKey: true });
    expect(shiftW.preventDefault).toHaveBeenCalled();
    expect(mgr.sample(5, 5 / 120).actions.push).toBe(true);
    releaseKey(target, 'KeyW');
    mgr.sample(6, 6 / 120);

    // Keys aimed at form fields are left to the browser.
    const editable = pressKey(target, 'KeyW', { target: { tagName: 'INPUT' } });
    expect(editable.preventDefault).not.toHaveBeenCalled();
    expect(mgr.sample(7, 7 / 120).actions.push).toBe(false);
  });

  it('releases held keys on window blur and document visibilitychange (no stuck keys)', () => {
    const h = createHarness();
    const { mgr, target } = h;
    const doc = h.doc!;

    pressKey(target, 'KeyW');
    pressKey(target, 'Space');
    pressKey(target, 'KeyD');
    let s = mgr.sample(0, 0);
    expect(s.actions.push).toBe(true);
    expect(s.actions.jump).toBe(true);
    expect(s.actions.right).toBe(true);

    target.emit('blur', {});
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.push).toBe(false);
    expect(s.actions.jump).toBe(false);
    expect(s.actions.right).toBe(false);
    expect(s.released).toEqual(new Set(['push', 'jump', 'right', 'up']));
    expect(s.pushAxis).toBe(0);
    expect(s.steer).toBe(0);
    expect(() => releaseKey(target, 'KeyW')).not.toThrow();

    pressKey(target, 'ShiftLeft');
    mgr.sample(2, 2 / 120);
    doc.hidden = true;
    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange', {});
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.powerslide).toBe(false);
    expect(s.released).toEqual(new Set(['powerslide']));

    // Becoming visible again does nothing; input works normally afterwards.
    doc.hidden = false;
    doc.visibilityState = 'visible';
    pressKey(target, 'ShiftLeft');
    mgr.sample(4, 4 / 120);
    doc.emit('visibilitychange', {});
    s = mgr.sample(5, 5 / 120);
    expect(s.actions.powerslide).toBe(true);
    expect(s.released.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Mouse + pointer lock
// ---------------------------------------------------------------------------

describe('mouse and pointer lock', () => {
  it('accepts mouse buttons on the game canvas only and prevents default / contextmenu', () => {
    const { mgr, target } = createHarness();

    const uiDown = mouseEvent({ button: 0, target: UI_TARGET });
    target.emit('mousedown', uiDown);
    expect(uiDown.preventDefault).not.toHaveBeenCalled();
    expectEmpty(mgr.sample(0, 0));

    const canvasDown = mouseEvent({ button: 0, target: CANVAS_TARGET });
    target.emit('mousedown', canvasDown);
    expect(canvasDown.preventDefault).toHaveBeenCalledTimes(1);
    let s = mgr.sample(1, 1 / 120);
    expect(s.actions.kickflip).toBe(true);
    expect(s.pressed).toEqual(new Set(['kickflip']));

    const ctxCanvas = mouseEvent({ target: CANVAS_TARGET });
    target.emit('contextmenu', ctxCanvas);
    expect(ctxCanvas.preventDefault).toHaveBeenCalled();
    const ctxUi = mouseEvent({ target: UI_TARGET });
    target.emit('contextmenu', ctxUi);
    expect(ctxUi.preventDefault).not.toHaveBeenCalled();

    const upEv = mouseEvent({ type: 'mouseup', button: 0, target: CANVAS_TARGET });
    target.emit('mouseup', upEv);
    expect(upEv.preventDefault).toHaveBeenCalled();
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.kickflip).toBe(false);
    expect(s.released).toEqual(new Set(['kickflip']));

    // Right click → heelflip, middle click → shoveit.
    target.emit('mousedown', mouseEvent({ button: 2, target: CANVAS_TARGET }));
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.heelflip).toBe(true);
    expect(s.pressed).toEqual(new Set(['heelflip']));
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 2, target: CANVAS_TARGET }));
    mgr.sample(4, 4 / 120);

    target.emit('mousedown', mouseEvent({ button: 1, target: CANVAS_TARGET }));
    s = mgr.sample(5, 5 / 120);
    expect(s.actions.shoveit).toBe(true);
    expect(s.pressed).toEqual(new Set(['shoveit']));
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 1, target: CANVAS_TARGET }));
    s = mgr.sample(6, 6 / 120);
    expect(s.actions.shoveit).toBe(false);

    // Mouseup always clears, even if it arrives outside the canvas.
    target.emit('mousedown', mouseEvent({ button: 0, target: CANVAS_TARGET }));
    mgr.sample(7, 7 / 120);
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 0, target: UI_TARGET }));
    s = mgr.sample(8, 8 / 120);
    expect(s.actions.kickflip).toBe(false);
    expect(s.released).toEqual(new Set(['kickflip']));
  });

  it('requests pointer lock on #game-canvas, accepts locked mouse input and clears mouse buttons on unlock', () => {
    const h = createHarness();
    const { mgr, target } = h;
    const doc = h.doc!;

    // Unlocked: movement is ignored, buttons on non-canvas are ignored.
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 99, movementY: 99 }));
    expect(mgr.peekLookDelta()).toEqual({ x: 0, y: 0 });
    expect(mgr.isPointerLocked()).toBe(false);

    mgr.requestPointerLock();
    expect(doc.requested).toEqual(['game-canvas']);
    expect(mgr.isPointerLocked()).toBe(true);
    mgr.requestPointerLock(); // already locked → no extra request
    expect(doc.requested).toEqual(['game-canvas']);

    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 10, movementY: 5 }));
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: -4, movementY: 2 }));
    expect(mgr.peekLookDelta()).toEqual({ x: 6, y: 7 });
    expect(mgr.peekLookDelta()).toEqual({ x: 6, y: 7 }); // non-consuming
    expect(mgr.consumeLookDelta()).toEqual({ x: 6, y: 7 });
    expect(mgr.consumeLookDelta()).toEqual({ x: 0, y: 0 });

    // Locked: mouse buttons work regardless of event target.
    const bodyDown = mouseEvent({ button: 0, target: { tagName: 'BODY' } });
    target.emit('mousedown', bodyDown);
    expect(bodyDown.preventDefault).toHaveBeenCalled();
    let s = mgr.sample(0, 0);
    expect(s.actions.kickflip).toBe(true);
    expect(s.pressed).toEqual(new Set(['kickflip']));

    // Keyboard and look keep working while locked.
    pressKey(target, 'KeyW');
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 3, movementY: -1 }));
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.push).toBe(true);
    expect(s.actions.kickflip).toBe(true);
    expect(s.lookX).toBe(3);
    expect(s.lookY).toBe(-1);
    s = mgr.sample(2, 2 / 120);
    expect(s.lookX).toBe(0);
    expect(s.lookY).toBe(0);

    // Losing pointer lock releases held mouse buttons but keeps keyboard holds.
    doc.pointerLockElement = null;
    doc.emit('pointerlockchange', {});
    s = mgr.sample(3, 3 / 120);
    expect(mgr.isPointerLocked()).toBe(false);
    expect(s.actions.kickflip).toBe(false);
    expect(s.released).toEqual(new Set(['kickflip']));
    expect(s.actions.push).toBe(true);

    // After unlock, non-canvas mouse buttons are ignored again.
    const bodyDown2 = mouseEvent({ button: 0, target: { tagName: 'BODY' } });
    target.emit('mousedown', bodyDown2);
    expect(bodyDown2.preventDefault).not.toHaveBeenCalled();
    s = mgr.sample(4, 4 / 120);
    expect(s.pressed.size).toBe(0);

    // exitPointerLock() releases the lock through the document.
    mgr.requestPointerLock();
    expect(mgr.isPointerLocked()).toBe(true);
    mgr.exitPointerLock();
    expect(doc.exitPointerLock).toHaveBeenCalledTimes(1);
    expect(mgr.isPointerLocked()).toBe(false);
  });

  it('survives rejected, throwing and unavailable pointer lock without breaking keyboard', async () => {
    const rejectedDoc = new MockDocument({ behavior: 'promise-reject' });
    const h1 = createHarness({ doc: rejectedDoc });
    expect(() => h1.mgr.requestPointerLock()).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(rejectedDoc.requested).toEqual(['game-canvas']);
    expect(h1.mgr.isPointerLocked()).toBe(false);
    pressKey(h1.target, 'KeyW');
    expect(h1.mgr.sample(0, 0).actions.push).toBe(true);
    h1.mgr.dispose();

    const throwDoc = new MockDocument({ behavior: 'throw' });
    const h2 = createHarness({ doc: throwDoc });
    expect(() => h2.mgr.requestPointerLock()).not.toThrow();
    expect(h2.mgr.isPointerLocked()).toBe(false);
    pressKey(h2.target, 'Space');
    expect(h2.mgr.sample(0, 0).actions.jump).toBe(true);
    h2.mgr.dispose();

    const grantDoc = new MockDocument({ behavior: 'promise-grant' });
    const h3 = createHarness({ doc: grantDoc });
    h3.mgr.requestPointerLock();
    expect(h3.mgr.isPointerLocked()).toBe(true);
    h3.mgr.dispose();

    // Canvas not lockable → falls back to documentElement.
    const fallbackDoc = new MockDocument({ canvasLockable: false });
    const h4 = createHarness({ doc: fallbackDoc });
    h4.mgr.requestPointerLock();
    expect(fallbackDoc.requested).toEqual(['documentElement']);
    expect(h4.mgr.isPointerLocked()).toBe(true);
    h4.mgr.dispose();

    // No lockable element at all → no throw.
    const noneDoc = new MockDocument({ canvasLockable: false, documentElementLockable: false });
    const h5 = createHarness({ doc: noneDoc });
    expect(() => h5.mgr.requestPointerLock()).not.toThrow();
    expect(h5.mgr.isPointerLocked()).toBe(false);
    h5.mgr.dispose();

    // No document / navigator references.
    const h6 = createHarness({ doc: null, nav: null });
    expect(() => h6.mgr.requestPointerLock()).not.toThrow();
    expect(() => h6.mgr.exitPointerLock()).not.toThrow();
    expect(h6.mgr.isPointerLocked()).toBe(false);
    h6.mgr.dispose();
  });

  it('keeps the Escape pause edge when pointer lock is lost in the same frame', () => {
    const h = createHarness();
    const { mgr, target } = h;
    const doc = h.doc!;
    mgr.requestPointerLock();
    expect(mgr.isPointerLocked()).toBe(true);

    // Browser delivers Escape keydown and/or exits pointer lock; both orders keep the pause edge.
    pressKey(target, 'Escape');
    doc.pointerLockElement = null;
    doc.emit('pointerlockchange', {});
    expect(mgr.isPointerLocked()).toBe(false);

    const s = mgr.sample(0, 0);
    expect(s.pressed.has('pause')).toBe(true);
    expect(s.pressed.has('back')).toBe(true);
    expect(s.actions.pause).toBe(true);

    releaseKey(target, 'Escape');
    const s2 = mgr.sample(1, 1 / 120);
    expect(s2.actions.pause).toBe(false);
    expect(s2.released.has('pause')).toBe(true);

    // Escape without a lock still works as a pause edge.
    pressKey(target, 'Escape');
    const s3 = mgr.sample(2, 2 / 120);
    expect(s3.pressed.has('pause')).toBe(true);
  });

  it('forceMouse dev option accepts mouse buttons and movement without lock', () => {
    const { mgr, target } = createHarness({ forceMouse: true });
    const down = mouseEvent({ button: 0, target: UI_TARGET });
    target.emit('mousedown', down);
    expect(down.preventDefault).toHaveBeenCalled();
    expect(mgr.sample(0, 0).actions.kickflip).toBe(true);
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 4, movementY: -2 }));
    expect(mgr.consumeLookDelta()).toEqual({ x: 4, y: -2 });
    expect(mgr.isPointerLocked()).toBe(false);
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 0, target: UI_TARGET }));
    expect(mgr.sample(1, 1 / 120).actions.kickflip).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Look accumulation & sensitivity
// ---------------------------------------------------------------------------

describe('look delta', () => {
  it('accumulates mouse look while locked, peeks without consuming, and sample() clears it', () => {
    const h = createHarness();
    const { mgr, target } = h;
    const doc = h.doc!;
    doc.pointerLockElement = doc.canvas;
    doc.emit('pointerlockchange', {});

    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 12, movementY: -3 }));
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 8, movementY: 1 }));
    expect(mgr.peekLookDelta()).toEqual({ x: 20, y: -2 });
    expect(mgr.peekLookDelta()).toEqual({ x: 20, y: -2 });
    expect(mgr.consumeLookDelta()).toEqual({ x: 20, y: -2 });
    expect(mgr.consumeLookDelta()).toEqual({ x: 0, y: 0 });

    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 3, movementY: 4 }));
    const s = mgr.sample(0, 0);
    expect(s.lookX).toBe(3);
    expect(s.lookY).toBe(4);
    const s2 = mgr.sample(1, 1 / 120);
    expect(s2.lookX).toBe(0);
    expect(s2.lookY).toBe(0);
  });

  it('scales look by mouseSensitivity, clamps sensitivity, and leaves invertY to the camera', () => {
    const { mgr, target, settings } = createHarness({ forceMouse: true });
    settings.set('mouseSensitivity', 2);
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 10, movementY: -5 }));
    expect(mgr.peekLookDelta()).toEqual({ x: 20, y: -10 });

    // invertY must not change raw lookY sign here (positive = mouse down).
    settings.set('invertY', true);
    expect(mgr.consumeLookDelta()).toEqual({ x: 20, y: -10 });
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 0, movementY: 10 }));
    expect(mgr.consumeLookDelta()).toEqual({ x: 0, y: 20 });

    // injectLook is raw pixels too and is scaled identically (10 × 2 = 20, 10 × 0.2 = 2).
    mgr.injectLook(10, 10);
    expect(mgr.peekLookDelta()).toEqual({ x: 20, y: 20 });
    settings.set('mouseSensitivity', 0.2);
    expect(mgr.consumeLookDelta()).toEqual({ x: 2, y: 2 });
    expect(mgr.sample(0, 0).lookX).toBe(0);
    mgr.dispose();

    // Out-of-range / non-finite sensitivity values from custom stores are clamped.
    const lowSettings: SettingsStoreLike = {
      get: () => ({ ...new SettingsStore(null).get(), mouseSensitivity: -5 }) as Readonly<GameSettings>,
      set: () => undefined,
      subscribe: () => () => undefined,
      reset: () => undefined,
    };
    const low = createHarness({ settings: lowSettings, forceMouse: true });
    low.mgr.injectLook(10, 0);
    expect(low.mgr.peekLookDelta().x).toBeCloseTo(0.5, 9); // clamped to 0.05
    low.mgr.dispose();

    const nanSettings: SettingsStoreLike = {
      get: () => ({ ...new SettingsStore(null).get(), mouseSensitivity: Number.NaN }) as Readonly<GameSettings>,
      set: () => undefined,
      subscribe: () => () => undefined,
      reset: () => undefined,
    };
    const nan = createHarness({ settings: nanSettings, forceMouse: true });
    nan.mgr.injectLook(10, 0);
    expect(nan.mgr.peekLookDelta().x).toBe(10); // falls back to 1
    nan.mgr.dispose();
  });

  it('clearVirtual drops injected look but keeps real mouse look', () => {
    const { mgr, target } = createHarness({ forceMouse: true });
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 10, movementY: 0 }));
    mgr.injectLook(5, 2);
    expect(mgr.peekLookDelta()).toEqual({ x: 15, y: 2 });
    mgr.clearVirtual();
    expect(mgr.peekLookDelta()).toEqual({ x: 10, y: 0 });
    mgr.injectLook(1, 1);
    expect(mgr.consumeLookDelta()).toEqual({ x: 11, y: 1 });
  });
});

// ---------------------------------------------------------------------------
// Virtual harness & axes
// ---------------------------------------------------------------------------

describe('virtual harness', () => {
  it('holds, releases and edges virtual actions', () => {
    const { mgr } = createHarness();
    mgr.setVirtualAction('jump', true);
    let s = mgr.sample(0, 0);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(s.released.size).toBe(0);

    s = mgr.sample(1, 1 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);

    mgr.setVirtualAction('jump', false);
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.size).toBe(0);
    expect(s.released).toEqual(new Set(['jump']));

    mgr.setVirtualAction('jump', false); // redundant release
    s = mgr.sample(3, 3 / 120);
    expect(s.released.size).toBe(0);
  });

  it('pulseAction queues press + release edges for exactly one sample', () => {
    const { mgr } = createHarness();
    mgr.pulseAction('kickflip');
    let s = mgr.sample(0, 0);
    expect(s.pressed).toEqual(new Set(['kickflip']));
    expect(s.released).toEqual(new Set(['kickflip']));
    expect(s.actions.kickflip).toBe(false);

    s = mgr.sample(1, 1 / 120);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);
    expect(s.actions.kickflip).toBe(false);

    // Pulse while held keeps the action held and still emits both edges.
    mgr.setVirtualAction('grab', true);
    mgr.sample(2, 2 / 120);
    mgr.pulseAction('grab');
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed.has('grab')).toBe(true);
    expect(s.released.has('grab')).toBe(true);
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);

    // Multiple pulses before a sample collapse into a single edge pair per action.
    mgr.pulseAction('heelflip');
    mgr.pulseAction('heelflip');
    mgr.pulseAction('shoveit');
    s = mgr.sample(5, 5 / 120);
    expect(s.pressed).toEqual(new Set(['heelflip', 'shoveit']));
    expect(s.released).toEqual(new Set(['heelflip', 'shoveit']));

    // Invalid action names at runtime are ignored safely.
    mgr.pulseAction('notAnAction' as ActionName);
    mgr.setVirtualAction('bogus' as ActionName, true);
    s = mgr.sample(6, 6 / 120);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);
  });

  it('OR-merges virtual actions with physical keys', () => {
    const { mgr, target } = createHarness();
    pressKey(target, 'KeyG');
    mgr.setVirtualAction('grab', true);
    let s = mgr.sample(0, 0);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed).toEqual(new Set(['grab']));

    releaseKey(target, 'KeyG');
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.released.size).toBe(0);

    mgr.setVirtualAction('grab', false);
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.grab).toBe(false);
    expect(s.released).toEqual(new Set(['grab']));

    // Physical still held while virtual releases → stays held.
    pressKey(target, 'Space');
    mgr.setVirtualAction('jump', true);
    mgr.sample(3, 3 / 120);
    mgr.setVirtualAction('jump', false);
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.released.size).toBe(0);

    releaseKey(target, 'Space');
    s = mgr.sample(5, 5 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.released).toEqual(new Set(['jump']));
  });

  it('merges virtual axes with keyboard, clamps and ignores non-finite values', () => {
    const { mgr, target } = createHarness();
    mgr.setVirtualAxes(0.5, 0.6, 0.4);
    let s = mgr.sample(0, 0);
    expect(s.steer).toBe(0.5);
    expect(s.pushAxis).toBe(0.6);
    expect(s.brakeAxis).toBe(0.4);
    expect(s.pressed.size).toBe(0);

    mgr.setVirtualAxes(9, -3, 42);
    s = mgr.sample(1, 1 / 120);
    expect(s.steer).toBe(1);
    expect(s.pushAxis).toBe(0);
    expect(s.brakeAxis).toBe(1);

    mgr.setVirtualAxes(Number.NaN, Number.POSITIVE_INFINITY, -0);
    s = mgr.sample(2, 2 / 120);
    expect(s.steer).toBe(0);
    expect(s.pushAxis).toBe(0);
    expect(Object.is(s.brakeAxis, 0)).toBe(true);

    // Keyboard D (+1) beats weaker virtual steer; virtual steer applies without keys.
    mgr.setVirtualAxes(-0.5, 0.25, 0.25);
    pressKey(target, 'KeyD');
    s = mgr.sample(3, 3 / 120);
    expect(s.steer).toBe(1);
    expect(s.pushAxis).toBe(0.25);
    expect(s.brakeAxis).toBe(0.25);
    releaseKey(target, 'KeyD');
    s = mgr.sample(4, 4 / 120);
    expect(s.steer).toBe(-0.5);

    // Keyboard A (-1) dominates weaker virtual steer.
    mgr.setVirtualAxes(0.5, 0, 0);
    pressKey(target, 'KeyA');
    s = mgr.sample(5, 5 / 120);
    expect(s.steer).toBe(-1);
    releaseKey(target, 'KeyA');
    mgr.sample(6, 6 / 120);

    // Keyboard W (1) beats smaller virtual push; virtual fills in once released.
    mgr.setVirtualAxes(0, 0.5, 0.5);
    pressKey(target, 'KeyW');
    s = mgr.sample(7, 7 / 120);
    expect(s.pushAxis).toBe(1);
    expect(s.brakeAxis).toBe(0.5);
    releaseKey(target, 'KeyW');
    s = mgr.sample(8, 8 / 120);
    expect(s.pushAxis).toBe(0.5);

    // Held virtual actions contribute to axes as well.
    mgr.clearVirtual();
    mgr.setVirtualAction('push', true);
    mgr.setVirtualAction('right', true);
    s = mgr.sample(9, 9 / 120);
    expect(s.actions.push).toBe(true);
    expect(s.pushAxis).toBe(1);
    expect(s.actions.right).toBe(true);
    expect(s.steer).toBe(1);

    // Physical brake (1) beats smaller virtual brake.
    mgr.setVirtualAxes(0, 0, 0.25);
    pressKey(target, 'KeyS');
    s = mgr.sample(10, 10 / 120);
    expect(s.brakeAxis).toBe(1);
  });

  it('clearVirtual releases held actions, axes, queued pulses and look', () => {
    const { mgr, target } = createHarness();
    pressKey(target, 'KeyG');
    mgr.setVirtualAction('grab', true);
    mgr.setVirtualAction('jump', true);
    mgr.sample(0, 0);
    mgr.setVirtualAxes(0.8, 0.8, 0.8);
    mgr.pulseAction('kickflip');
    mgr.injectLook(4, 4);

    mgr.clearVirtual();
    let s = mgr.sample(1, 1 / 120);
    expect(s.actions.grab).toBe(true); // physical KeyG still held
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.size).toBe(0); // queued virtual kickflip pulse was cancelled
    expect(s.released).toEqual(new Set(['jump']));
    expect(s.steer).toBe(0);
    expect(s.pushAxis).toBe(0);
    expect(s.brakeAxis).toBe(0);
    expect(s.lookX).toBe(0);
    expect(s.lookY).toBe(0);

    releaseKey(target, 'KeyG');
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.grab).toBe(false);
    expect(s.released).toEqual(new Set(['grab']));
  });
});

// ---------------------------------------------------------------------------
// setEnabled
// ---------------------------------------------------------------------------

describe('setEnabled', () => {
  it('suppresses and clears all input when disabled, releases pointer lock, and needs fresh presses after re-enable', () => {
    const h = createHarness();
    const { mgr, target } = h;
    const doc = h.doc!;

    mgr.requestPointerLock();
    expect(mgr.isPointerLocked()).toBe(true);
    pressKey(target, 'KeyW');
    pressKey(target, 'KeyD');
    mgr.setVirtualAction('jump', true);
    mgr.pulseAction('kickflip');
    mgr.setVirtualAxes(0.5, 0.5, 0.5);
    mgr.injectLook(10, 10);
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 5, movementY: 5 }));
    let s = mgr.sample(0, 0);
    expect(s.actions.push).toBe(true);
    expect(s.actions.jump).toBe(true);
    expect(s.lookX).toBe(15);
    expect(s.steer).toBe(1); // KeyD (1) beats virtual steer 0.5

    mgr.injectLook(3, 3);
    mgr.pulseAction('heelflip');
    expect(mgr.isEnabled()).toBe(true);

    mgr.setEnabled(false);
    expect(mgr.isEnabled()).toBe(false);
    expect(mgr.isPointerLocked()).toBe(false);
    expect(doc.exitPointerLock).toHaveBeenCalled();
    expectEmpty(mgr.sample(1, 1 / 120));
    expect(mgr.peekLookDelta()).toEqual({ x: 0, y: 0 });
    expect(mgr.consumeLookDelta()).toEqual({ x: 0, y: 0 });

    // Inputs are ignored while disabled and browser defaults are not prevented.
    const k = pressKey(target, 'KeyW');
    expect(k.preventDefault).not.toHaveBeenCalled();
    const m = mouseEvent({ button: 0, target: CANVAS_TARGET });
    target.emit('mousedown', m);
    expect(m.preventDefault).not.toHaveBeenCalled();
    const ctx = mouseEvent({ target: CANVAS_TARGET });
    target.emit('contextmenu', ctx);
    expect(ctx.preventDefault).not.toHaveBeenCalled();
    target.emit('mousemove', mouseEvent({ type: 'mousemove', movementX: 50, movementY: 50 }));
    mgr.setVirtualAction('jump', true);
    mgr.pulseAction('kickflip');
    mgr.setVirtualAxes(1, 1, 1);
    mgr.injectLook(9, 9);
    expectEmpty(mgr.sample(2, 2 / 120));

    // Re-enable: nothing is stuck from before; fresh presses work normally.
    releaseKey(target, 'KeyW');
    mgr.setEnabled(true);
    expect(mgr.isEnabled()).toBe(true);
    expectEmpty(mgr.sample(3, 3 / 120));
    pressKey(target, 'Space');
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
  });

  it('does not request pointer lock while disabled', () => {
    const h = createHarness();
    h.mgr.setEnabled(false);
    h.mgr.requestPointerLock();
    expect(h.doc!.requested).toEqual([]);
    expect(h.mgr.isPointerLocked()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Gamepad
// ---------------------------------------------------------------------------

describe('automation pointer-lock guard', () => {
  it('does not capture the OS pointer when navigator.webdriver is true', () => {
    const doc = new MockDocument();
    const target = new MockWindow();
    const nav = { getGamepads: () => [null, null, null, null], webdriver: true };
    const mgr = new InputManager(new SettingsStore(null), undefined, target as unknown as Window, {
      document: doc as unknown as Document,
      navigator: nav as never,
    });
    mgr.attach();
    mgr.setEnabled(true);
    mgr.requestPointerLock();
    expect(doc.requested).toEqual([]);

    // A normal browser (webdriver false/undefined) still gets pointer lock.
    const realDoc = new MockDocument();
    const mgr2 = new InputManager(new SettingsStore(null), undefined, target as unknown as Window, {
      document: realDoc as unknown as Document,
      navigator: { getGamepads: () => [null, null, null, null] } as never,
    });
    mgr2.attach();
    mgr2.setEnabled(true);
    mgr2.requestPointerLock();
    expect(realDoc.requested).toContain('game-canvas');
    mgr.dispose();
    mgr2.dispose();
  });
});

describe('OPERATION KICKFLIP combat remap', () => {
  it('frees mouse buttons and maps flip tricks to J/K/L only in combat mode', () => {
    const target = new MockWindow();
    const doc = new MockDocument();
    const { mgr } = createHarness({ target, doc });
    mgr.attach();
    mgr.setEnabled(true);
    mgr.setCombatMode(true);
    expect(mgr.isCombatMode()).toBe(true);

    // Mouse0/1/2 no longer trigger kickflip / shoveit / heelflip.
    target.emit('mousedown', mouseEvent({ button: 0, target: CANVAS_TARGET }));
    let s = mgr.sample(1, 0.01);
    expect(s.actions.kickflip).toBe(false);
    expect(s.actions.heelflip).toBe(false);
    expect(s.actions.shoveit).toBe(false);
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 0, target: CANVAS_TARGET }));

    // J = kickflip, K = heelflip, L = shoveit.
    for (const [code, action] of [['KeyJ', 'kickflip'], ['KeyK', 'heelflip'], ['KeyL', 'shoveit']] as const) {
      pressKey(target, code);
      s = mgr.sample(2, 0.02);
      expect(s.actions[action], `${code} -> ${action}`).toBe(true);
      expect(s.pressed.has(action)).toBe(true);
      releaseKey(target, code);
      s = mgr.sample(3, 0.03);
      expect(s.released.has(action)).toBe(true);
    }

    // Back to Free Skate: mouse buttons drive tricks again.
    mgr.setCombatMode(false);
    target.emit('mousedown', mouseEvent({ button: 0, target: CANVAS_TARGET }));
    s = mgr.sample(4, 0.04);
    expect(s.actions.kickflip).toBe(true);
    target.emit('mouseup', mouseEvent({ type: 'mouseup', button: 0, target: CANVAS_TARGET }));
    mgr.dispose();
  });
});

describe('gamepad', () => {
  it('maps every standard THPS button to the documented action and reports the gamepad flag', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr } = createHarness({ nav: provider });
    const expected: [ActionName, number][] = [
      ['jump', 0],
      ['grab', 1],
      ['grind', 3],
      ['powerslide', 4],
      ['rotateLeft', 4],
      ['brake', 5],
      ['rotateRight', 5],
      ['manual', 6],
      ['switchStance', 7],
      ['challenges', 8],
      ['pause', 9],
      ['placeMarker', 10],
      ['returnMarker', 11],
      ['up', 12],
      ['down', 13],
      ['left', 14],
      ['right', 15],
    ];

    for (const [action, index] of expected) {
      state.pads = [makePad()];
      mgr.sample(0, 0);
      state.pads = [makePad({ buttons: { [index]: true } })];
      const down = mgr.sample(1, 1 / 120);
      expect(down.actions[action], `action ${action} from button ${index}`).toBe(true);
      expect(down.pressed.has(action), `pressed ${action}`).toBe(true);
      expect(down.gamepad, `gamepad flag on press ${action}`).toBe(true);

      const held = mgr.sample(2, 2 / 120);
      expect(held.actions[action]).toBe(true);
      expect(held.pressed.size).toBe(0);
      expect(held.gamepad).toBe(true);

      state.pads = [makePad()];
      const up = mgr.sample(3, 3 / 120);
      expect(up.actions[action], `released ${action}`).toBe(false);
      expect(up.released.has(action), `released edge ${action}`).toBe(true);
      expect(up.gamepad, `gamepad flag on release ${action}`).toBe(true);

      const idle = mgr.sample(4, 4 / 120);
      expect(idle.gamepad).toBe(false);
      expect(idle.pressed.size).toBe(0);
      expect(idle.released.size).toBe(0);
    }
    mgr.dispose();
  });

  it('X button (index 2) is a THPS flip selector driven by stick direction', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr } = createHarness({ nav: provider });
    const pressX = (lx: number, ly: number) => {
      state.pads = [makePad()];
      mgr.sample(0, 0);
      state.pads = [makePad({ axes: [lx, ly, 0, 0], buttons: { 2: true } })];
      return mgr.sample(1, 1 / 120);
    };
    let s = pressX(0, 0);
    expect(s.pressed.has('kickflip')).toBe(true);
    expect(s.pressed.has('heelflip')).toBe(false);
    expect(s.pressed.has('shoveit')).toBe(false);
    s = pressX(0.9, 0);
    expect(s.pressed.has('heelflip')).toBe(true);
    expect(s.pressed.has('kickflip')).toBe(false);
    s = pressX(0, 0.9);
    expect(s.pressed.has('shoveit')).toBe(true);
    expect(s.pressed.has('kickflip')).toBe(false);
    s = pressX(0, -0.9);
    expect(s.pressed.has('kickflip')).toBe(true);
    expect(s.pressed.has('shoveit')).toBe(true);
    s = pressX(-0.9, 0.9);
    expect(s.pressed.has('heelflip')).toBe(true);
    expect(s.pressed.has('shoveit')).toBe(true);
  });

  it('left stick spins in the air (rotate edges), steers, and THPS manual flicks emit manual/noseManual', () => {
    let clock = 0;
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr } = createHarness({ nav: provider, clock: () => clock });
    state.pads = [makePad({ axes: [-0.9, 0, 0, 0] })];
    let s = mgr.sample(0, 0);
    expect(s.steer).toBeLessThan(-0.5);
    expect(s.actions.left).toBe(true);
    expect(s.actions.rotateLeft).toBe(true);
    expect(s.pressed.has('rotateLeft')).toBe(true);
    state.pads = [makePad({ axes: [0, -0.9, 0, 0] })];
    clock += 16;
    mgr.sample(1, 0.016);
    state.pads = [makePad({ axes: [0, 0.9, 0, 0] })];
    clock += 16;
    s = mgr.sample(2, 0.032);
    expect(s.pressed.has('manual')).toBe(true);
    expect(s.gamepadActive).toBe(true);
    clock += 16;
    s = mgr.sample(3, 0.048);
    expect(s.actions.manual).toBe(false);
    state.pads = [makePad({ axes: [0, -0.9, 0, 0] })];
    clock += 16;
    s = mgr.sample(4, 0.064);
    expect(s.pressed.has('noseManual')).toBe(true);
  });

  it('uses D-pad for UI actions only — it does not steer or push', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr } = createHarness({ nav: provider });
    state.pads = [makePad({ buttons: { 12: true, 13: true, 14: true } })];
    let s = mgr.sample(0, 0);
    expect(s.actions.up).toBe(true);
    expect(s.actions.down).toBe(true);
    expect(s.actions.left).toBe(true);
    // THPS D-pad: left/right carve on ground and spin in air.
    expect(s.steer).toBeLessThan(-0.5);
    expect(s.actions.rotateLeft).toBe(true);
    expect(s.pushAxis).toBe(0);
    state.pads = [makePad({ buttons: { 15: true } })];
    mgr.sample(1, 1 / 120);
    s = mgr.sample(2, 2 / 120);
    expect(s.steer).toBeGreaterThan(0.5);
    expect(s.actions.rotateRight).toBe(true);
  });

  it('THPS triggers: LT manual (threshold 0.35), RT switch stance, no push axis (auto-push)', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr } = createHarness({ nav: provider });

    state.pads = [makePad({ buttons: { 7: 0.2, 6: 0.3 } })];
    let s = mgr.sample(0, 0);
    expect(s.actions.switchStance).toBe(false);
    expect(s.actions.manual).toBe(false);
    expect(s.pushAxis).toBe(0);

    state.pads = [makePad({ buttons: { 7: 0.5, 6: 0.36 } })];
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.switchStance).toBe(true);
    expect(s.pressed.has('switchStance')).toBe(true);
    expect(s.actions.manual).toBe(true);
    expect(s.pressed.has('manual')).toBe(true);
    expect(s.gamepad).toBe(true);
    expect(s.pushAxis).toBe(0);
    expect(s.actions.push).toBe(false);

    state.pads = [makePad({ buttons: { 7: true, 6: true } })];
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.switchStance).toBe(true);
    expect(s.actions.manual).toBe(true);
    expect(s.pressed.size).toBe(0);

    state.pads = [makePad()];
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.switchStance).toBe(false);
    expect(s.actions.manual).toBe(false);
    expect(s.released.has('switchStance')).toBe(true);
    expect(s.released.has('manual')).toBe(true);

    // value above threshold without `.pressed` still counts (analog triggers).
    state.pads = [
      makePad({ buttons: { 6: { pressed: false, value: 0.5 }, 7: { pressed: false, value: 0.4 } } }),
    ];
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.manual).toBe(true);
    expect(s.actions.switchStance).toBe(true);
  });

  it('applies the 0.14 left-stick deadzone with rescale and merges with keyboard steer', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr, target } = createHarness({ nav: provider });

    state.pads = [makePad({ axes: [0.1, 0, 0, 0] })];
    let s = mgr.sample(0, 0);
    expect(s.steer).toBe(0);
    expect(s.gamepad).toBe(false);

    state.pads = [makePad({ axes: [GAMEPAD_DEADZONE, 0, 0, 0] })];
    s = mgr.sample(1, 1 / 120);
    expect(s.steer).toBe(0);
    expect(s.gamepad).toBe(false);

    state.pads = [makePad({ axes: [0.57, 0, 0, 0] })];
    s = mgr.sample(2, 2 / 120);
    expect(s.steer).toBeCloseTo(0.5, 5);
    expect(s.gamepad).toBe(true);

    state.pads = [makePad({ axes: [-1, 0, 0, 0] })];
    expect(mgr.sample(3, 3 / 120).steer).toBe(-1);

    // Keyboard A (-1) beats gamepad +0.5.
    state.pads = [makePad({ axes: [0.57, 0, 0, 0] })];
    pressKey(target, 'KeyA');
    s = mgr.sample(4, 4 / 120);
    expect(s.steer).toBe(-1);
    expect(s.gamepad).toBe(true);
    releaseKey(target, 'KeyA');

    // Tie in magnitude (keyboard D +1 vs gamepad -0.5): keyboard stays; pad takes over on release.
    state.pads = [makePad({ axes: [-0.57, 0, 0, 0] })];
    pressKey(target, 'KeyD');
    s = mgr.sample(5, 5 / 120);
    expect(s.steer).toBe(1);
    releaseKey(target, 'KeyD');
    s = mgr.sample(6, 6 / 120);
    expect(s.steer).toBeCloseTo(-0.5, 5);

    // Weaker gamepad does not override stronger keyboard.
    state.pads = [makePad({ axes: [-0.57, 0, 0, 0] })];
    pressKey(target, 'KeyD');
    s = mgr.sample(7, 7 / 120);
    expect(s.steer).toBe(1);
    releaseKey(target, 'KeyD');
  });

  it('accumulates right-stick look using elapsed time, deadzone, dt clamp and sensitivity', () => {
    const clock = makeClock(1000);
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr, settings } = createHarness({ nav: provider, clock: clock.now });
    const pxPerSec = GAMEPAD_LOOK_SPEED_RAD_PER_SEC / CAMERA.lookSensitivity;

    // First poll has no previous timestamp → fixed 1/60 s integration step.
    state.pads = [makePad({ axes: [0, 0, 1, 0] })];
    let s = mgr.sample(0, 0);
    expect(s.lookX).toBeCloseTo(pxPerSec * GAMEPAD_LOOK_FIXED_DT, 6);
    expect(s.lookY).toBe(0);
    expect(s.gamepad).toBe(true);

    // Same timestamp again → zero elapsed → no extra look.
    s = mgr.sample(1, 1 / 120);
    expect(s.lookX).toBe(0);
    expect(s.gamepad).toBe(false);

    // consumeLookDelta() also polls the pad using real elapsed time.
    clock.advance(16);
    let look = mgr.consumeLookDelta();
    expect(look.x).toBeCloseTo(pxPerSec * 0.016, 4);
    expect(look.y).toBe(0);
    expect(mgr.consumeLookDelta()).toEqual({ x: 0, y: 0 });

    // Diagonal stick, magnitude 0.5 → (0.5 - 0.14) / 0.86 along the (0.6, 0.8) direction.
    clock.advance(10);
    state.pads = [makePad({ axes: [0, 0, 0.3, 0.4] })];
    const scaledMag = (0.5 - GAMEPAD_DEADZONE) / (1 - GAMEPAD_DEADZONE);
    look = mgr.consumeLookDelta();
    expect(look.x).toBeCloseTo(0.6 * scaledMag * pxPerSec * 0.01, 5);
    expect(look.y).toBeCloseTo(0.8 * scaledMag * pxPerSec * 0.01, 5);

    // Below radial deadzone → nothing (and no gamepad activity).
    clock.advance(16);
    state.pads = [makePad({ axes: [0, 0, 0.05, 0.05] })];
    s = mgr.sample(2, 0.1);
    expect(s.lookX).toBe(0);
    expect(s.lookY).toBe(0);
    expect(s.gamepad).toBe(false);

    // Sensitivity scales gamepad look; sample() delivers and clears it.
    settings.set('mouseSensitivity', 2);
    clock.advance(20);
    state.pads = [makePad({ axes: [0, 0, 1, 0] })];
    s = mgr.sample(3, 0.2);
    expect(s.lookX).toBeCloseTo(2 * pxPerSec * 0.02, 4);
    expect(s.gamepad).toBe(true);

    // Long gaps are clamped to 0.1 s of look per poll.
    clock.advance(5000);
    state.pads = [makePad({ axes: [0, 0, 1, 0] })];
    look = mgr.consumeLookDelta();
    expect(look.x).toBeCloseTo(2 * pxPerSec * 0.1, 4);
    expect(look.y).toBe(0);
  });

  it('handles hot-plug, disconnects, mapping preference and gamepad API failures', () => {
    const { provider, state } = makeGamepads([null, null]);
    const { mgr } = createHarness({ nav: provider });

    expectEmpty(mgr.sample(0, 0));

    // Hot-plug a pad in slot 1.
    state.pads = [null, makePad({ buttons: { 0: true } })];
    let s = mgr.sample(1, 1 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed.has('jump')).toBe(true);
    expect(s.gamepad).toBe(true);

    // Non-standard mapping still works as a fallback.
    state.pads = [null, makePad({ mapping: '', buttons: { 0: true } })];
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);

    // When two pads are connected, a standard-mapped one is preferred.
    state.pads = [
      makePad({ mapping: '', buttons: { 0: true } }),
      makePad({ mapping: 'standard', buttons: { 2: true } }),
    ];
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.kickflip).toBe(true);
    expect(s.pressed.has('kickflip')).toBe(true);
    expect(s.actions.jump).toBe(false);
    expect(s.released.has('jump')).toBe(true);

    // Pad disappears while a button is held → released edge, then idle.
    state.pads = [null, null];
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.kickflip).toBe(false);
    expect(s.released.has('kickflip')).toBe(true);
    expect(s.gamepad).toBe(true);
    s = mgr.sample(5, 5 / 120);
    expect(s.gamepad).toBe(false);
    expect(s.released.size).toBe(0);

    // getGamepads() throwing is swallowed.
    state.throwOnCall = true;
    expectEmpty(mgr.sample(6, 6 / 120));
    state.throwOnCall = false;
    mgr.dispose();

    // No provider / provider without getGamepads.
    const bare = createHarness({ nav: null });
    expectEmpty(bare.mgr.sample(0, 0));
    bare.mgr.dispose();
    const noFn = createHarness({ nav: {} });
    expectEmpty(noFn.mgr.sample(0, 0));
    noFn.mgr.dispose();
  });

  it('OR-merges gamepad actions with keyboard sources', () => {
    const { provider, state } = makeGamepads([makePad()]);
    const { mgr, target } = createHarness({ nav: provider });

    pressKey(target, 'KeyG');
    state.pads = [makePad({ buttons: { 1: true } })]; // THPS B = grab
    let s = mgr.sample(0, 0);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed).toEqual(new Set(['grab']));
    expect(s.gamepad).toBe(true);

    releaseKey(target, 'KeyG');
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.released.size).toBe(0);

    state.pads = [makePad()];
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.grab).toBe(false);
    expect(s.released).toEqual(new Set(['grab']));
  });
});

// ---------------------------------------------------------------------------
// Runtime bindings
// ---------------------------------------------------------------------------

describe('runtime bindings', () => {
  it('rebinds actions, updates held state cleanly, and getBindings returns copies', () => {
    const storage = new FakeStorage();
    const { mgr, target } = createHarness({ storage });

    const copy = mgr.getBindings();
    copy.jump.push('KeyZ');
    copy.push.length = 0;
    expect(mgr.getBindings().jump).toEqual(['Space']);
    expect(mgr.getBindings().push).toEqual(['KeyW', 'ArrowUp']);

    mgr.setBindings({ jump: ['KeyJ'] });
    mgr.sample(0, 0);

    // Old key no longer jumps.
    pressKey(target, 'Space');
    releaseKey(target, 'Space');
    let s = mgr.sample(1, 1 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.has('jump')).toBe(false);

    // New key works, is preventDefault-ed, and is persisted.
    const jDown = pressKey(target, 'KeyJ');
    expect(jDown.preventDefault).toHaveBeenCalled();
    s = mgr.sample(2, 2 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(storage.getItem(BINDINGS_STORAGE_KEY)).toContain('KeyJ');

    // Rebinding while the old key is held cleanly releases the action.
    mgr.setBindings({ jump: ['KeyK'] });
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.released).toEqual(new Set(['jump']));
    releaseKey(target, 'KeyJ');
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.jump).toBe(false);

    // Holding an unbound key then binding it to another action activates that action.
    pressKey(target, 'KeyJ');
    mgr.sample(5, 5 / 120);
    mgr.setBindings({ grab: ['KeyJ'] });
    s = mgr.sample(6, 6 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed).toEqual(new Set(['grab']));
    releaseKey(target, 'KeyJ');
    mgr.sample(7, 7 / 120);

    // Malformed patch values are ignored; [] unbinds; duplicates removed.
    mgr.setBindings({
      jump: ['NotARealCode'],
      grind: [],
      grab: ['KeyG', 'KeyG', 'Bad Code'],
    } as Partial<Record<ActionName, string[]>>);
    const b = mgr.getBindings();
    expect(b.jump).toEqual(['KeyK']);
    expect(b.grind).toEqual([]);
    expect(b.grab).toEqual(['KeyG']);

    pressKey(target, 'KeyF');
    s = mgr.sample(8, 8 / 120);
    expect(s.actions.grind).toBe(false);
    releaseKey(target, 'KeyF');
    mgr.sample(9, 9 / 120);

    // Unspecified actions keep their current values.
    mgr.setBindings({});
    expect(mgr.getBindings()).toEqual(b);
  });

  it('loads saved bindings on construction, persists changes, and resetBindings restores defaults', () => {
    const storage = new FakeStorage();
    const first = createHarness({ storage });
    first.mgr.setBindings({ jump: ['KeyJ'], grab: [] });
    const raw = storage.getItem(BINDINGS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as { version: number; bindings: Record<string, string[]> };
    expect(parsed.version).toBe(1);
    expect(parsed.bindings.jump).toEqual(['KeyJ']);
    expect(parsed.bindings.grab).toEqual([]);

    // New manager on the same storage loads saved bindings.
    const second = createHarness({ storage });
    expect(second.mgr.getBindings().jump).toEqual(['KeyJ']);
    expect(second.mgr.getBindings().grab).toEqual([]);
    first.mgr.dispose();
    second.mgr.dispose();

    const third = createHarness({ storage });
    pressKey(third.target, 'Space');
    releaseKey(third.target, 'Space');
    let s = third.mgr.sample(0, 0);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.has('jump')).toBe(false);

    pressKey(third.target, 'KeyJ');
    s = third.mgr.sample(1, 1 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    releaseKey(third.target, 'KeyJ');
    third.mgr.sample(2, 2 / 120);

    third.mgr.resetBindings();
    expect(third.mgr.getBindings()).toEqual(DEFAULT_BINDINGS);
    expect(loadBindings(storage)).toEqual(DEFAULT_BINDINGS);

    pressKey(third.target, 'KeyJ');
    s = third.mgr.sample(3, 3 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.size).toBe(0);
    releaseKey(third.target, 'KeyJ');
    third.mgr.sample(4, 4 / 120);

    pressKey(third.target, 'Space');
    s = third.mgr.sample(5, 5 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    third.mgr.dispose();
  });

  it('falls back to defaults on corrupt storage, honors stored unbinds, and tolerates throwing storage', () => {
    const storage = new FakeStorage();
    storage.setItem(BINDINGS_STORAGE_KEY, '{"version":1,"bindings":');
    const h = createHarness({ storage });
    expect(h.mgr.getBindings()).toEqual(DEFAULT_BINDINGS);
    h.mgr.dispose();

    storage.setItem(
      BINDINGS_STORAGE_KEY,
      JSON.stringify({ version: 1, bindings: { jump: [], push: ['KeyI', 'BadCode'] } }),
    );
    const h2 = createHarness({ storage });
    expect(h2.mgr.getBindings().jump).toEqual([]);
    expect(h2.mgr.getBindings().push).toEqual(['KeyI']);
    expect(h2.mgr.getBindings().grab).toEqual(['KeyG']);

    pressKey(h2.target, 'Space');
    releaseKey(h2.target, 'Space');
    let s = h2.mgr.sample(0, 0);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.has('jump')).toBe(false);

    pressKey(h2.target, 'KeyI');
    s = h2.mgr.sample(1, 1 / 120);
    expect(s.actions.push).toBe(true);
    expect(s.pressed.has('push')).toBe(true);
    expect(s.pushAxis).toBe(1);
    expect(s.actions.up).toBe(false); // `up` still uses its own bindings
    h2.mgr.dispose();

    const broken: BindingStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const h3 = createHarness({ storage: broken });
    expect(h3.mgr.getBindings()).toEqual(DEFAULT_BINDINGS);
    expect(() => h3.mgr.setBindings({ jump: ['KeyJ'] })).not.toThrow();
    expect(h3.mgr.getBindings().jump).toEqual(['KeyJ']);
    expect(() => h3.mgr.resetBindings()).not.toThrow();
    expect(h3.mgr.getBindings()).toEqual(DEFAULT_BINDINGS);
    h3.mgr.dispose();
  });
});

// ---------------------------------------------------------------------------
// Recording / replay
// ---------------------------------------------------------------------------

describe('input recording', () => {
  it('InputRecorder timestamps events and dedupes unchanged axes', () => {
    const rec = new InputRecorder();
    expect(rec.stop(100)).toBeNull();
    expect(rec.isRecording()).toBe(false);

    rec.start(1000);
    expect(rec.isRecording()).toBe(true);
    rec.recordAction(1000, 'jump', true);
    rec.recordAction(1000, 'jump', false);
    rec.recordAxes(1010, 0, 1, 0);
    rec.recordAxes(1020, 0, 1, 0); // unchanged → deduped
    rec.recordLook(1030, 5, 0);
    rec.recordLook(1030, 0, 0); // zero look → dropped
    rec.recordAxes(1050, 0, 0, 0);

    const out = rec.stop(1100);
    expect(out).toEqual({
      duration: 0.1,
      events: [
        { t: 0, action: 'jump', down: true },
        { t: 0, action: 'jump', down: false },
        { t: 0.01, steer: 0, push: 1, brake: 0 },
        { t: 0.03, lookX: 5, lookY: 0 },
        { t: 0.05, steer: 0, push: 0, brake: 0 },
      ],
    });
    expect(rec.stop(1200)).toBeNull();
  });

  it('sanitizeRecording validates, sorts and clones untrusted data', () => {
    expect(sanitizeRecording(null)).toBeNull();
    expect(sanitizeRecording({ events: 'x' })).toBeNull();
    expect(sanitizeRecording([])).toBeNull();

    const rec = sanitizeRecording({
      duration: -5,
      events: [
        { t: 0.2, action: 'grab', down: false },
        { t: 0.05, lookX: 4, lookY: 'bad' },
        { t: 0.05, action: 'nope' },
        { t: -1, steer: 0.5, push: 2, brake: 0 },
        { t: 0.1, action: 'grab', down: true },
        null,
      ],
    })!;
    expect(rec.duration).toBe(0.2);
    expect(rec.events).toEqual([
      { t: 0, steer: 0.5, push: 2, brake: 0 },
      { t: 0.05, lookX: 4 },
      { t: 0.1, action: 'grab', down: true },
      { t: 0.2, action: 'grab', down: false },
    ]);

    const copy = cloneRecording(rec);
    copy.events[0].steer = 99;
    expect(rec.events[0].steer).toBe(0.5);
  });

  it('records and replays virtual actions, pulses, axes and look on real elapsed time', () => {
    const clock = makeClock(1000);
    const { mgr } = createHarness({ clock: clock.now });
    expect(mgr.stopRecording()).toBeNull();

    mgr.startRecording();
    expect(mgr.isRecording()).toBe(true);

    // t = 0.000
    mgr.pulseAction('jump');
    mgr.setVirtualAxes(0, 1, 0);
    mgr.injectLook(10, -5);
    clock.advance(10); // t = 0.010
    let s = mgr.sample(0, 0);
    expect(s.pressed.has('jump')).toBe(true);
    expect(s.pushAxis).toBe(1);
    expect(s.lookX).toBe(10);
    expect(s.lookY).toBe(-5);

    clock.advance(10); // t = 0.020
    mgr.setVirtualAction('grab', true);
    clock.advance(10); // t = 0.030
    s = mgr.sample(1, 0.01);
    expect(s.actions.grab).toBe(true);

    clock.advance(30); // t = 0.060
    mgr.setVirtualAction('grab', false);
    clock.advance(10); // t = 0.070
    s = mgr.sample(2, 0.02);
    expect(s.actions.grab).toBe(false);

    clock.advance(10); // t = 0.080
    mgr.setVirtualAction('heelflip', true);
    mgr.setVirtualAxes(0.5, 0, 0.25);
    clock.advance(10); // t = 0.090
    s = mgr.sample(3, 0.03);
    expect(s.actions.heelflip).toBe(true);
    expect(s.steer).toBe(0.5);
    expect(s.brakeAxis).toBe(0.25);

    clock.advance(10); // t = 0.100
    mgr.setVirtualAction('heelflip', false);
    mgr.setVirtualAxes(0, 0, 0);
    clock.advance(20); // t = 0.120
    s = mgr.sample(4, 0.04);
    expect(s.released.has('heelflip')).toBe(true);
    expect(s.steer).toBe(0);

    clock.advance(10); // t = 0.130
    const recording = mgr.stopRecording();
    expect(mgr.stopRecording()).toBeNull();
    expect(recording).not.toBeNull();
    const rec = recording!;
    expect(rec.duration).toBeCloseTo(0.13, 9);

    const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    expect(rec.events.filter((e) => e.action === 'jump')).toEqual([
      { t: 0, action: 'jump', down: true },
      { t: 0, action: 'jump', down: false },
    ]);
    expect(rec.events.filter((e) => e.action === 'grab')).toEqual([
      { t: 0.02, action: 'grab', down: true },
      { t: 0.06, action: 'grab', down: false },
    ]);
    expect(rec.events.filter((e) => e.action === 'heelflip')).toEqual([
      { t: 0.08, action: 'heelflip', down: true },
      { t: 0.1, action: 'heelflip', down: false },
    ]);
    expect(rec.events.filter((e) => e.lookX !== undefined)).toEqual([{ t: 0, lookX: 10, lookY: -5 }]);
    expect(rec.events.filter((e) => e.steer !== undefined && e.push === 1)).toEqual([
      { t: 0.01, steer: 0, push: 1, brake: 0 },
    ]);
    expect(rec.events.filter((e) => e.steer === 0.5)).toEqual([
      { t: 0.09, steer: 0.5, push: 0, brake: 0.25 },
    ]);
    expect(rec.events.some((e) => close(e.t, 0.12) && e.steer === 0 && e.push === 0 && e.brake === 0)).toBe(true);

    // Stop playback state and start from a fresh timeline.
    mgr.clearVirtual();
    mgr.sample(5, 0.05);

    clock.set(5000);
    mgr.replayRecording(rec);
    expect(mgr.isReplaying()).toBe(true);

    // elapsed 0.000 → jump tap edges + look; axes event at t=0.01 not due yet.
    s = mgr.sample(6, 0);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(s.released).toEqual(new Set(['jump']));
    expect(s.actions.jump).toBe(false);
    expect(s.lookX).toBe(10);
    expect(s.lookY).toBe(-5);
    expect(s.pushAxis).toBe(0);
    expect(s.actions.grab).toBe(false);

    // elapsed 0.015 → push axis from t=0.01.
    clock.set(5015);
    s = mgr.sample(7, 1 / 120);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);
    expect(s.pushAxis).toBe(1);
    expect(s.steer).toBe(0);
    expect(s.actions.grab).toBe(false);

    // elapsed 0.025 → grab pressed at t=0.02, push still held.
    clock.set(5025);
    s = mgr.sample(8, 2 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed).toEqual(new Set(['grab']));
    expect(s.pushAxis).toBe(1);

    // elapsed 0.045 → still held, no edges.
    clock.set(5045);
    s = mgr.sample(9, 3 / 120);
    expect(s.actions.grab).toBe(true);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);

    // elapsed 0.065 → grab released at t=0.06.
    clock.set(5065);
    s = mgr.sample(10, 4 / 120);
    expect(s.actions.grab).toBe(false);
    expect(s.released).toEqual(new Set(['grab']));

    // elapsed 0.095 → heelflip pressed at t=0.08 and axes (0.5, 0, 0.25) captured at t=0.09.
    clock.set(5095);
    s = mgr.sample(11, 5 / 120);
    expect(s.actions.heelflip).toBe(true);
    expect(s.pressed).toEqual(new Set(['heelflip']));
    expect(s.steer).toBe(0.5);
    expect(s.pushAxis).toBe(0);
    expect(s.brakeAxis).toBe(0.25);

    // elapsed 0.115 → heelflip released at t=0.10; zero-axis event at t=0.12 not due yet.
    clock.set(5115);
    s = mgr.sample(12, 6 / 120);
    expect(s.actions.heelflip).toBe(false);
    expect(s.released).toEqual(new Set(['heelflip']));
    expect(s.steer).toBe(0.5);
    expect(s.brakeAxis).toBe(0.25);

    // elapsed 0.125 → zero axes applied, replay still active.
    clock.set(5125);
    s = mgr.sample(13, 7 / 120);
    expect(s.steer).toBe(0);
    expect(s.pushAxis).toBe(0);
    expect(s.brakeAxis).toBe(0);
    expect(s.pressed.size).toBe(0);
    expect(s.released.size).toBe(0);
    expect(mgr.isReplaying()).toBe(true);

    // elapsed 0.135 → replay finished cleanly.
    clock.set(5135);
    s = mgr.sample(14, 8 / 120);
    expect(mgr.isReplaying()).toBe(false);
    expectEmpty(s);
    expectEmpty(mgr.sample(15, 9 / 120));
    mgr.dispose();
  });

  it('records physical keyboard edges and replays them', () => {
    const clock = makeClock(0);
    const { mgr, target } = createHarness({ clock: clock.now });
    mgr.startRecording();

    clock.advance(100); // t = 0.1
    pressKey(target, 'Space');
    clock.advance(100); // t = 0.2
    let s = mgr.sample(0, 0);
    expect(s.pressed.has('jump')).toBe(true);
    clock.advance(100); // t = 0.3
    releaseKey(target, 'Space');
    clock.advance(100); // t = 0.4
    s = mgr.sample(1, 1 / 120);
    expect(s.released.has('jump')).toBe(true);
    clock.advance(100); // t = 0.5
    const rec = mgr.stopRecording()!;

    expect(rec.duration).toBeCloseTo(0.5, 9);
    expect(rec.events.filter((e) => e.action === 'jump')).toEqual([
      { t: 0.1, action: 'jump', down: true },
      { t: 0.3, action: 'jump', down: false },
    ]);
    expect(rec.events.some((e) => e.steer === 0 && e.push === 0 && e.brake === 0)).toBe(true);

    mgr.clearVirtual();
    mgr.sample(2, 2 / 120);

    clock.set(10000);
    mgr.replayRecording(rec);
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.pressed.size).toBe(0);

    clock.set(10105);
    s = mgr.sample(4, 4 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));

    clock.set(10310);
    s = mgr.sample(5, 5 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.released).toEqual(new Set(['jump']));

    clock.set(10510);
    s = mgr.sample(6, 6 / 120);
    expect(mgr.isReplaying()).toBe(false);
    expectEmpty(s);
    expectEmpty(mgr.sample(7, 7 / 120));
    mgr.dispose();
  });

  it('replay look respects sensitivity; clearVirtual cancels replay; replay is ignored while disabled', () => {
    const clock = makeClock(0);
    const { mgr, settings } = createHarness({ clock: clock.now });
    settings.set('mouseSensitivity', 2);

    mgr.replayRecording({
      duration: 1,
      events: [
        { t: 0, action: 'jump', down: true },
        { t: 0, lookX: 5, lookY: 5 },
        { t: 0.5, steer: 0.75, push: 0, brake: 0 },
      ],
    });

    let s = mgr.sample(0, 0);
    expect(s.actions.jump).toBe(true);
    expect(s.pressed).toEqual(new Set(['jump']));
    expect(s.lookX).toBe(10);
    expect(s.lookY).toBe(10);

    clock.set(100);
    s = mgr.sample(1, 1 / 120);
    expect(s.actions.jump).toBe(true);
    expect(s.steer).toBe(0);
    expect(s.pressed.size).toBe(0);

    clock.set(600);
    s = mgr.sample(2, 2 / 120);
    expect(s.steer).toBe(0.75);

    mgr.clearVirtual();
    expect(mgr.isReplaying()).toBe(false);
    s = mgr.sample(3, 3 / 120);
    expect(s.actions.jump).toBe(false);
    expect(s.released).toEqual(new Set(['jump']));
    expect(s.steer).toBe(0);

    clock.set(2000);
    expectEmpty(mgr.sample(4, 4 / 120));

    // Disabled input ignores replay requests.
    mgr.setEnabled(false);
    mgr.replayRecording({ duration: 1, events: [{ t: 0, action: 'jump', down: true }] });
    mgr.setEnabled(true);
    clock.set(3000);
    s = mgr.sample(5, 5 / 120);
    expect(mgr.isReplaying()).toBe(false);
    expectEmpty(s);
    mgr.dispose();
  });
});
