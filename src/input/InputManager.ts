/**
 * GRIPTAPE — InputManager.
 *
 * Aggregates keyboard, mouse (+ pointer lock), standard-mapping gamepad and the
 * deterministic virtual harness into `InputSnapshot`s for the fixed-step
 * simulation, plus a render-frame look delta for the camera.
 *
 * Conventions
 * -----------
 * • Look: `lookX` positive = mouse/stick right, `lookY` positive = mouse/stick
 *   DOWN (screen convention). Deltas are raw pixels × `settings.mouseSensitivity`
 *   (clamped 0.05..10). `invertY` is NOT applied here — the camera applies it.
 *   `injectLook(dx, dy)` is treated as raw mouse pixels (scaled by sensitivity).
 * • Axes: steer −1 left / +1 right (A/D or left stick X); pushAxis 0..1
 *   (W / RT); brakeAxis 0..1 (S). Keyboard A/D/W/S are derived from the bound
 *   `left`/`right`/`push`/`brake` actions, so rebinding those keys moves the
 *   axes too. When several sources are active the larger magnitude wins for
 *   steer (ties keep the earlier source) and the max wins for push/brake.
 * • Edges (`pressed`/`released`) accumulate since the previous `sample()` and
 *   are emitted even for taps fully completed between samples (action then
 *   appears in both sets; `actions[action]` reflects what is held right now).
 * • Mouse buttons are accepted only while enabled AND (pointer locked, or
 *   `options.forceMouse`, or the event target is the game canvas — a CANVAS
 *   element or `#game-canvas`). Mouse look needs pointer lock unless
 *   `forceMouse` is set. `preventDefault` is called on accepted mouse events
 *   and on `contextmenu` for the canvas while enabled.
 * • `setEnabled(false)` suppresses everything (physical, gamepad, virtual,
 *   replay), clears held/queued state and look, and releases pointer lock.
 *   Re-enabling does not restore previously held keys; a fresh press is needed.
 * • Gamepad: polled safely from `navigator.getGamepads()` in `sample()` and
 *   `consumeLookDelta()` (hot-plug friendly, never throws). Mapping constants
 *   live in `bindings.ts` (GAMEPAD_BUTTON_MAP / GAMEPAD_AXIS_MAP).
 */
import type { ActionName, EventBusLike, InputSnapshot, SettingsStoreLike } from '../contracts';
import { CAMERA } from '../config/tuning';
import { clamp } from '../core/math';
import {
  ACTION_NAMES,
  DEFAULT_BINDINGS,
  GAMEPAD_AXIS_MAP,
  GAMEPAD_BUTTON_MAP,
  GAMEPAD_DEADZONE,
  GAMEPAD_LOOK_FIXED_DT,
  GAMEPAD_LOOK_SPEED_RAD_PER_SEC,
  GAMEPAD_TRIGGER_THRESHOLD,
  cloneBindings,
  createActionFlags,
  isActionName,
  loadBindings,
  mergeBindings,
  saveBindings,
  type BindingStorage,
} from './bindings';
import {
  InputRecorder,
  cloneRecording,
  sanitizeRecording,
  type InputAxes,
  type InputRecording,
  type InputRecordingEvent,
} from './InputRecorder';

export type { InputRecording, InputRecordingEvent } from './InputRecorder';

/** Duck-typed navigator surface used for gamepad polling (easy to mock). */
export interface GamepadProvider {
  getGamepads?: () => ArrayLike<Gamepad | null> | null;
}

export interface InputManagerOptions {
  /**
   * Development / automation only: accept mouse buttons + raw mousemove
   * without pointer lock. Never enable in normal play.
   */
  forceMouse?: boolean;
  /** Storage override for bindings persistence (`null` disables persistence). */
  storage?: BindingStorage | null;
  /** Monotonic clock in milliseconds (defaults to performance.now()). */
  now?: () => number;
  /** Document override (tests); defaults to global `document` when present. */
  document?: Document | null;
  /** Navigator override for gamepad polling (tests); defaults to global navigator. */
  navigator?: GamepadProvider | null;
}

interface ReplayState {
  events: InputRecordingEvent[];
  duration: number;
  index: number;
  startMs: number;
}

const MIN_SENSITIVITY = 0.05;
const MAX_SENSITIVITY = 10;
const MAX_MOUSE_BUTTON = 4;
const REPLAY_TIME_EPS = 1e-6;
const MAX_PAD_FRAME_DT = 0.1;

/** Keys the browser would otherwise scroll / navigate with while playing. */
const ALWAYS_PREVENT_KEYS: ReadonlySet<string> = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
]);

const MODIFIER_CODES: ReadonlySet<string> = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'CapsLock',
]);

function defaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function cleanZero(v: number): number {
  return v === 0 ? 0 : v;
}

function finiteClamp(v: unknown, min: number, max: number, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return cleanZero(clamp(v, min, max));
}

/** Larger magnitude wins; ties keep `current`. */
function pickStronger(current: number, candidate: number): number {
  return Math.abs(candidate) > Math.abs(current) ? candidate : current;
}

/** Per-axis deadzone with rescale so full deflection still reaches ±1. */
function applyAxisDeadzone(value: number, deadzone: number): number {
  const abs = Math.abs(value);
  if (!(abs > deadzone)) return 0;
  const scaled = clamp((abs - deadzone) / (1 - deadzone), 0, 1);
  return value < 0 ? -scaled : scaled;
}

/** Radial deadzone with rescale (used for the right stick look vector). */
function applyRadialDeadzone(x: number, y: number, deadzone: number): [number, number] {
  const mag = Math.hypot(x, y);
  if (!(mag > deadzone) || !(mag > 0)) return [0, 0];
  const scaled = clamp((mag - deadzone) / (1 - deadzone), 0, 1) / mag;
  return [clamp(x * scaled, -1, 1), clamp(y * scaled, -1, 1)];
}

function setsEqual<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

function hasShortcutModifier(event: KeyboardEvent, code: string): boolean {
  if (MODIFIER_CODES.has(code)) return false;
  return event.ctrlKey === true || event.metaKey === true || event.altKey === true;
}

/** True for a <canvas> element or the game canvas id (duck-typed, node safe). */
function isCanvasLike(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; id?: unknown };
  return el.tagName === 'CANVAS' || el.id === 'game-canvas';
}

function getButton(buttons: ArrayLike<GamepadButton> | null | undefined, index: number): GamepadButton | null {
  if (!buttons || typeof index !== 'number' || index < 0) return null;
  try {
    return buttons[index] ?? null;
  } catch {
    return null;
  }
}

function readPadButtonPressed(buttons: ArrayLike<GamepadButton> | null | undefined, index: number): boolean {
  const b = getButton(buttons, index);
  if (!b) return false;
  if (b.pressed === true) return true;
  return typeof b.value === 'number' && Number.isFinite(b.value) && b.value > GAMEPAD_TRIGGER_THRESHOLD;
}

/** RT push axis: analog value when present, otherwise 1 for a `pressed` button. */
function readPadPushAxis(buttons: ArrayLike<GamepadButton> | null | undefined, index: number): number {
  const b = getButton(buttons, index);
  if (!b) return 0;
  if (typeof b.value === 'number' && Number.isFinite(b.value) && b.value > 0) {
    const v = clamp(b.value, 0, 1);
    return v < 0.02 ? 0 : cleanZero(v);
  }
  return b.pressed === true ? 1 : 0;
}

function readPadAxis(axes: ArrayLike<number> | null | undefined, index: number): number {
  if (!axes) return 0;
  let raw: unknown;
  try {
    raw = axes[index];
  } catch {
    return 0;
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return clamp(raw, -1, 1);
}

function safeLocalStorage(target: EventTarget | null): BindingStorage | null {
  try {
    const win = target as (Window & typeof globalThis) | null;
    if (win && 'localStorage' in win) {
      const ls = win.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
    }
  } catch {
    /* storage access can throw in sandboxed frames / privacy modes */
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      if (typeof localStorage.getItem === 'function' && typeof localStorage.setItem === 'function') {
        return localStorage;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

export class InputManager {
  private readonly settings: SettingsStoreLike;
  /** Accepted for contract compatibility; InputManager currently emits no GameEvents. */
  private readonly events?: EventBusLike;
  private readonly eventTarget: EventTarget | null;
  private readonly doc: Document | null;
  private readonly nav: GamepadProvider | null;
  private readonly forceMouse: boolean;
  private readonly now: () => number;
  private readonly storage: BindingStorage | null;

  private enabled = true;
  private attached = false;
  private docAttached = false;

  // Bindings
  private bindings: Record<ActionName, string[]>;
  private codeToActions = new Map<string, ActionName[]>();
  private keydownPreventCodes: Set<string> = new Set<string>();

  // Held state per source
  private codeHeld = new Set<string>();
  private padHeld = new Set<ActionName>();
  private virtualHeld = new Set<ActionName>();
  private replayHeld = new Set<ActionName>();
  private prevHeld: Record<ActionName, boolean> = createActionFlags();

  // Pending edges accumulated since the previous sample()
  private pendingPressed = new Set<ActionName>();
  private pendingReleased = new Set<ActionName>();
  private virtualPressed = new Set<ActionName>();
  private virtualReleased = new Set<ActionName>();

  // Raw (unscaled) look in pixels
  private realLookX = 0;
  private realLookY = 0;
  private virtualLookX = 0;
  private virtualLookY = 0;

  // Virtual harness axes
  private virtualSteer = 0;
  private virtualPush = 0;
  private virtualBrake = 0;

  // Gamepad-derived state
  private padSteer = 0;
  private padPushAxis = 0;
  private padActiveSinceSample = false;
  private lastPadPollMs: number | null = null;
  /** True once a gamepad is in use, until keyboard/mouse activity takes over. */
  private padLatched = false;
  /**
   * OPERATION KICKFLIP combat mode: mouse buttons become weapon fire/aim so
   * the existing kickflip/heelflip/shoveit mouse tricks are remapped to
   * J / K / L while combat modes are active. Free Skate keeps default mouse tricks.
   */
  private combatMode = false;
  private huntMode = false;
  private prevPadX = false;
  private prevPadYDir = 0;
  private padUpFlickAt = -Infinity;
  private padDownFlickAt = -Infinity;

  // Pointer lock
  private pointerLocked = false;

  // Recording / replay
  private readonly recorder = new InputRecorder();
  private replay: ReplayState | null = null;
  private replayAxes: InputAxes = { steer: 0, push: 0, brake: 0 };

  constructor(
    settings: SettingsStoreLike,
    events?: EventBusLike,
    target?: Window,
    options: InputManagerOptions = {},
  ) {
    this.settings = settings;
    this.events = events;
    this.eventTarget = target ?? (typeof window !== 'undefined' ? window : null);
    this.doc =
      options.document !== undefined
        ? options.document
        : typeof document !== 'undefined'
          ? document
          : null;
    this.nav =
      options.navigator !== undefined
        ? options.navigator
        : typeof navigator !== 'undefined'
          ? (navigator as unknown as GamepadProvider)
          : null;
    this.forceMouse = options.forceMouse === true;
    this.now = options.now ?? defaultNow;
    this.storage = options.storage !== undefined ? options.storage : safeLocalStorage(this.eventTarget);

    this.bindings = loadBindings(this.storage);
    this.rebuildBindingIndex();
    // Auto-attach when a usable event target exists; attach() is idempotent.
    this.attach();
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Register DOM listeners. Idempotent; safe to call after dispose(). */
  attach(): void {
    const t = this.eventTarget;
    if (!this.attached && t && typeof t.addEventListener === 'function') {
      t.addEventListener('keydown', this.onKeyDown);
      t.addEventListener('keyup', this.onKeyUp);
      t.addEventListener('mousedown', this.onMouseDown);
      t.addEventListener('mouseup', this.onMouseUp);
      t.addEventListener('mousemove', this.onMouseMove);
      t.addEventListener('contextmenu', this.onContextMenu);
      t.addEventListener('blur', this.onWindowBlur);
      this.attached = true;
    }
    const doc = this.doc;
    if (!this.docAttached && doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('pointerlockchange', this.onPointerLockChange);
      doc.addEventListener('pointerlockerror', this.onPointerLockError);
      doc.addEventListener('visibilitychange', this.onVisibilityChange);
      this.docAttached = true;
    }
  }

  private detach(): void {
    const t = this.eventTarget;
    if (this.attached && t && typeof t.removeEventListener === 'function') {
      t.removeEventListener('keydown', this.onKeyDown);
      t.removeEventListener('keyup', this.onKeyUp);
      t.removeEventListener('mousedown', this.onMouseDown);
      t.removeEventListener('mouseup', this.onMouseUp);
      t.removeEventListener('mousemove', this.onMouseMove);
      t.removeEventListener('contextmenu', this.onContextMenu);
      t.removeEventListener('blur', this.onWindowBlur);
      this.attached = false;
    }
    const doc = this.doc;
    if (this.docAttached && doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('pointerlockchange', this.onPointerLockChange);
      doc.removeEventListener('pointerlockerror', this.onPointerLockError);
      doc.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.docAttached = false;
    }
  }

  /** Detach listeners and clear all state. `attach()` may be called again later. */
  dispose(): void {
    this.detach();
    this.recorder.cancel();
    this.resetInputState();
  }

  // -------------------------------------------------------------------------
  // Enable / disable
  // -------------------------------------------------------------------------

  /**
   * When disabled, all gameplay input is suppressed: `sample()` returns an
   * empty snapshot, look reads as zero, pointer lock is released and held /
   * queued state is discarded. Virtual-harness calls are ignored while disabled.
   */
  setEnabled(enabled: boolean): void {
    const next = enabled === true;
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next) {
      if (this.isPointerLocked()) this.exitPointerLock();
      this.resetInputState();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private resetInputState(): void {
    this.codeHeld.clear();
    this.padHeld.clear();
    this.virtualHeld.clear();
    this.replayHeld.clear();
    this.replay = null;
    this.replayAxes = { steer: 0, push: 0, brake: 0 };
    this.pendingPressed.clear();
    this.pendingReleased.clear();
    this.virtualPressed.clear();
    this.virtualReleased.clear();
    for (const action of ACTION_NAMES) this.prevHeld[action] = false;
    this.realLookX = 0;
    this.realLookY = 0;
    this.virtualLookX = 0;
    this.virtualLookY = 0;
    this.virtualSteer = 0;
    this.virtualPush = 0;
    this.virtualBrake = 0;
    this.padSteer = 0;
    this.padPushAxis = 0;
    this.padActiveSinceSample = false;
    this.lastPadPollMs = null;
    this.padLatched = false;
    this.prevPadX = false;
    this.prevPadYDir = 0;
    this.padUpFlickAt = -Infinity;
    this.padDownFlickAt = -Infinity;
  }

  // -------------------------------------------------------------------------
  // Pointer lock
  // -------------------------------------------------------------------------

  /** Request pointer lock on `#game-canvas` (fallback: documentElement). Call from a user gesture. */
  requestPointerLock(): void {
    if (!this.enabled) return;
    // Automated browsers (Playwright/Puppeteer set navigator.webdriver) can grab
    // the real OS cursor when a page requests pointer lock. Keep test runs
    // cursor-free: keyboard/mouse/virtual input still works without capture.
    if (this.nav && (this.nav as { webdriver?: boolean }).webdriver === true) return;
    const doc = this.doc;
    if (!doc) return;
    if (this.detectPointerLock()) return;
    type Lockable = Element & { requestPointerLock?: () => unknown };
    let el: Lockable | null = null;
    try {
      const canvas = typeof doc.getElementById === 'function' ? doc.getElementById('game-canvas') : null;
      const candidate = canvas as Lockable | null;
      if (candidate && typeof candidate.requestPointerLock === 'function') {
        el = candidate;
      } else {
        const root = doc.documentElement as Lockable | null;
        if (root && typeof root.requestPointerLock === 'function') el = root;
      }
    } catch {
      el = null;
    }
    if (!el || typeof el.requestPointerLock !== 'function') return;
    try {
      const result = el.requestPointerLock.call(el) as PromiseLike<unknown> | undefined | null;
      if (result && typeof result.then === 'function') {
        // Modern browsers return a Promise that rejects when the request is denied.
        result.then(undefined, () => {
          /* denied / unavailable: keyboard input keeps working without capture */
        });
      }
    } catch {
      /* pointer lock unavailable or blocked — ignore, game stays playable */
    }
  }

  /** Release pointer lock (safe when unsupported or not locked). */
  exitPointerLock(): void {
    const doc = this.doc;
    if (doc) {
      try {
        if (typeof doc.exitPointerLock === 'function') {
          const result = (doc.exitPointerLock as () => unknown).call(doc) as
            | PromiseLike<unknown>
            | undefined
            | null;
          if (result && typeof result.then === 'function') {
            result.then(undefined, () => {
              /* ignore failed unlock (already unlocked) */
            });
          }
        }
      } catch {
        /* ignore */
      }
    }
    // Without `pointerLockElement` support there is no change event to observe.
    if (!doc || !('pointerLockElement' in doc)) this.setPointerLocked(false);
  }

  isPointerLocked(): boolean {
    return this.detectPointerLock();
  }

  private detectPointerLock(): boolean {
    const doc = this.doc;
    if (doc) {
      try {
        if ('pointerLockElement' in doc) return doc.pointerLockElement != null;
      } catch {
        /* fall through to internal state */
      }
    }
    return this.pointerLocked;
  }

  private setPointerLocked(locked: boolean): void {
    const was = this.pointerLocked;
    this.pointerLocked = locked;
    if (was && !locked) this.releaseMouseCodes();
  }

  private releaseMouseCodes(): void {
    let removed = false;
    for (const code of [...this.codeHeld]) {
      if (code.startsWith('Mouse')) {
        this.codeHeld.delete(code);
        removed = true;
      }
    }
    if (removed) this.refreshActions('live');
  }

  private readonly onPointerLockChange = (): void => {
    this.setPointerLocked(this.detectPointerLock());
  };

  private readonly onPointerLockError = (): void => {
    // Request failed: keyboard input must keep working; mouse capture simply stays off.
  };

  // -------------------------------------------------------------------------
  // Bindings
  // -------------------------------------------------------------------------

  /** Deep copy of current bindings. */
  getBindings(): Record<ActionName, string[]> {
    return cloneBindings(this.bindings);
  }

  /**
   * Apply a partial bindings patch (validated, saved, held states refreshed).
   * Empty arrays unbind an action; invalid-only arrays are ignored.
   */
  setBindings(b: Partial<Record<ActionName, string[]>>): void {
    this.bindings = mergeBindings(this.bindings, b);
    this.rebuildBindingIndex();
    this.refreshActions('live');
    saveBindings(this.bindings, this.storage);
  }

  /** Restore default bindings, refresh held states and persist. */
  resetBindings(): void {
    this.bindings = cloneBindings(DEFAULT_BINDINGS);
    this.rebuildBindingIndex();
    this.refreshActions('live');
    saveBindings(this.bindings, this.storage);
  }

  /** Enable/disable OPERATION KICKFLIP combat remapping (J/K/L tricks, mouse freed for weapons). */
  setCombatMode(enabled: boolean): void {
    const next = !!enabled;
    if (this.combatMode === next) return;
    this.combatMode = next;
    this.refreshActions('live');
  }

  isCombatMode(): boolean {
    return this.combatMode;
  }

  setHuntMode(enabled: boolean): void {
    this.huntMode = enabled;
    this.refreshActions('live');
  }

  private rebuildBindingIndex(): void {
    const map = new Map<string, ActionName[]>();
    const prevent = new Set<string>(ALWAYS_PREVENT_KEYS);
    for (const action of ACTION_NAMES) {
      const list = this.bindings[action];
      if (!list) continue;
      for (const code of list) {
        let actions = map.get(code);
        if (!actions) {
          actions = [];
          map.set(code, actions);
        }
        if (!actions.includes(action)) actions.push(action);
        if (!code.startsWith('Mouse')) prevent.add(code);
      }
    }
    this.codeToActions = map;
    this.keydownPreventCodes = prevent;
  }

  // -------------------------------------------------------------------------
  // Virtual deterministic harness
  // -------------------------------------------------------------------------

  /** Hold / release a virtual action (OR-merged with physical + gamepad input). */
  setVirtualAction(action: ActionName, down: boolean): void {
    if (!this.enabled || !isActionName(action)) return;
    if (down) {
      if (this.virtualHeld.has(action)) return;
      this.virtualHeld.add(action);
      this.refreshActions('live');
    } else if (this.virtualHeld.delete(action)) {
      this.refreshActions('live');
    }
  }

  /** Queue a press + release edge for the next sample (held state stays false). */
  pulseAction(action: ActionName): void {
    if (!this.enabled || !isActionName(action)) return;
    this.virtualPressed.add(action);
    this.virtualReleased.add(action);
    if (this.recorder.isRecording()) {
      const t = this.now();
      const held = this.isLiveActionHeld(action);
      this.recorder.recordAction(t, action, true);
      this.recorder.recordAction(t, action, false);
      if (held) this.recorder.recordAction(t, action, true);
    }
  }

  /** Set virtual axes (clamped: steer −1..1, push/brake 0..1; non-finite → 0). */
  setVirtualAxes(steer: number, pushAxis: number, brakeAxis: number): void {
    if (!this.enabled) return;
    this.virtualSteer = finiteClamp(steer, -1, 1, 0);
    this.virtualPush = finiteClamp(pushAxis, 0, 1, 0);
    this.virtualBrake = finiteClamp(brakeAxis, 0, 1, 0);
  }

  /** Inject a raw look delta (pixels; scaled by mouseSensitivity like mouse movement). */
  injectLook(dx: number, dy: number): void {
    if (!this.enabled) return;
    const x = typeof dx === 'number' && Number.isFinite(dx) ? cleanZero(dx) : 0;
    const y = typeof dy === 'number' && Number.isFinite(dy) ? cleanZero(dy) : 0;
    if (x === 0 && y === 0) return;
    this.virtualLookX += x;
    this.virtualLookY += y;
    this.recorder.recordLook(this.now(), x, y);
  }

  /** Clear all virtual held state, axes, queued virtual edges, look and replay. */
  clearVirtual(): void {
    const hadHeld = this.virtualHeld.size > 0 || this.replayHeld.size > 0;
    this.virtualHeld.clear();
    this.replayHeld.clear();
    this.virtualPressed.clear();
    this.virtualReleased.clear();
    this.virtualSteer = 0;
    this.virtualPush = 0;
    this.virtualBrake = 0;
    this.virtualLookX = 0;
    this.virtualLookY = 0;
    this.replay = null;
    this.replayAxes = { steer: 0, push: 0, brake: 0 };
    if (hadHeld && this.enabled) this.refreshActions('live');
  }

  // -------------------------------------------------------------------------
  // Sampling
  // -------------------------------------------------------------------------

  /**
   * Build the snapshot for one fixed simulation step. Clears edge queues, look
   * accumulators and (once consumed) is idempotent for repeated calls: calling
   * `sample()` twice without new input yields the same held actions, axes and
   * empty edges/look.
   */
  sample(tick: number, time: number): InputSnapshot {
    const actions = createActionFlags();
    const pressed = new Set<ActionName>();
    const released = new Set<ActionName>();
    if (!this.enabled) {
      return {
        tick,
        time,
        actions,
        pressed,
        released,
        steer: 0,
        pushAxis: 0,
        brakeAxis: 0,
        lookX: 0,
        lookY: 0,
        gamepad: false,
      };
    }

    this.feedReplay();
    const padLookAdded = this.pollGamepad(true);
    this.recordAxesIfChanged();

    for (const a of this.pendingPressed) pressed.add(a);
    for (const a of this.virtualPressed) pressed.add(a);
    for (const a of this.pendingReleased) released.add(a);
    for (const a of this.virtualReleased) released.add(a);
    this.pendingPressed.clear();
    this.pendingReleased.clear();
    this.virtualPressed.clear();
    this.virtualReleased.clear();

    for (const action of ACTION_NAMES) actions[action] = this.isActionHeld(action);

    const axes = this.computeAxes(true);
    const sens = this.getSensitivity();
    const lookX = cleanZero((this.realLookX + this.virtualLookX) * sens);
    const lookY = cleanZero((this.realLookY + this.virtualLookY) * sens);
    this.realLookX = 0;
    this.realLookY = 0;
    this.virtualLookX = 0;
    this.virtualLookY = 0;

    const gamepad = this.padActiveSinceSample || padLookAdded;
    this.padActiveSinceSample = false;
    const gamepadActive = this.padLatched;

    return {
      tick,
      time,
      actions,
      pressed,
      released,
      steer: axes.steer,
      pushAxis: axes.push,
      brakeAxis: axes.brake,
      lookX,
      lookY,
      gamepad,
      gamepadActive,
    };
  }

  /** Non-consuming peek at the pending look delta (render-frame camera). */
  peekLookDelta(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    const sens = this.getSensitivity();
    return {
      x: cleanZero((this.realLookX + this.virtualLookX) * sens),
      y: cleanZero((this.realLookY + this.virtualLookY) * sens),
    };
  }

  /** Consume the pending look delta (render-frame camera). `sample()` also clears it. */
  consumeLookDelta(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    this.feedReplay();
    this.pollGamepad(true);
    this.recordAxesIfChanged();
    const sens = this.getSensitivity();
    const x = cleanZero((this.realLookX + this.virtualLookX) * sens);
    const y = cleanZero((this.realLookY + this.virtualLookY) * sens);
    this.realLookX = 0;
    this.realLookY = 0;
    this.virtualLookX = 0;
    this.virtualLookY = 0;
    return { x, y };
  }

  private getSensitivity(): number {
    let raw: unknown;
    try {
      raw = this.settings.get().mouseSensitivity;
    } catch {
      raw = 1;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
    return clamp(raw, MIN_SENSITIVITY, MAX_SENSITIVITY);
  }

  // -------------------------------------------------------------------------
  // Logical action state
  // -------------------------------------------------------------------------

  private physicalActionHeld(action: ActionName): boolean {
    if (this.huntMode && action === 'placeMarker' && this.codeHeld.has('Mouse0')) return true;
    if (this.huntMode && action === 'replay' && this.codeHeld.has('Mouse2')) return true;
    if (this.combatMode || this.huntMode) {
      // Combat remap: Mouse0/1/2 are reserved for fire/aim, so flips move to
      // the right-hand home-row keys J / K / L (B still shoves).
      if (action === 'kickflip') return this.codeHeld.has('KeyJ');
      if (action === 'heelflip') return this.codeHeld.has('KeyK');
      if (action === 'shoveit') return this.codeHeld.has('KeyL') || this.codeHeld.has('KeyB');
    }
    const codes = this.bindings[action];
    if (!codes) return false;
    for (const code of codes) {
      if (this.codeHeld.has(code)) return true;
    }
    return false;
  }

  /** Merged logical held state of one action across all sources. */
  private isActionHeld(action: ActionName): boolean {
    if (this.virtualHeld.has(action) || this.replayHeld.has(action) || this.padHeld.has(action)) {
      return true;
    }
    return this.physicalActionHeld(action);
  }

  /** Held state from live sources only (virtual + gamepad + physical, excluding replay). */
  private isLiveActionHeld(action: ActionName): boolean {
    if (this.virtualHeld.has(action) || this.padHeld.has(action)) return true;
    return this.physicalActionHeld(action);
  }

  /**
   * Recompute logical held states and queue press/release edges for transitions.
   * `source` = 'replay' suppresses recording (replayed events must not be re-recorded).
   */
  private refreshActions(source: 'live' | 'replay'): void {
    let stamp: number | null = null;
    for (const action of ACTION_NAMES) {
      const held = this.isActionHeld(action);
      if (held === this.prevHeld[action]) continue;
      this.prevHeld[action] = held;
      if (held) this.pendingPressed.add(action);
      else this.pendingReleased.add(action);
      if (source === 'live' && this.recorder.isRecording()) {
        if (stamp === null) stamp = this.now();
        this.recorder.recordAction(stamp, action, held);
      }
    }
  }

  /** Merge axes: physical keys < virtual (largest wins) < replay (largest wins) < gamepad. */
  private computeAxes(includeReplay: boolean): InputAxes {
    // Physical keyboard / mouse, derived from bound actions (W push, S brake, A/D steer).
    let steer = (this.physicalActionHeld('right') ? 1 : 0) - (this.physicalActionHeld('left') ? 1 : 0);
    let push = this.physicalActionHeld('push') ? 1 : 0;
    let brake = this.physicalActionHeld('brake') ? 1 : 0;

    // Virtual harness layer.
    const virtualActionSteer = (this.virtualHeld.has('right') ? 1 : 0) - (this.virtualHeld.has('left') ? 1 : 0);
    steer = pickStronger(steer, pickStronger(virtualActionSteer, this.virtualSteer));
    push = Math.max(push, this.virtualPush, this.virtualHeld.has('push') ? 1 : 0);
    brake = Math.max(brake, this.virtualBrake, this.virtualHeld.has('brake') ? 1 : 0);

    // Replay layer.
    if (includeReplay) {
      const replayActionSteer = (this.replayHeld.has('right') ? 1 : 0) - (this.replayHeld.has('left') ? 1 : 0);
      steer = pickStronger(steer, pickStronger(replayActionSteer, this.replayAxes.steer));
      push = Math.max(push, this.replayAxes.push, this.replayHeld.has('push') ? 1 : 0);
      brake = Math.max(brake, this.replayAxes.brake, this.replayHeld.has('brake') ? 1 : 0);
    }

    // Gamepad overrides when its magnitude is greater.
    steer = pickStronger(steer, this.padSteer);
    push = Math.max(push, this.padPushAxis);

    return {
      steer: cleanZero(clamp(steer, -1, 1)),
      push: cleanZero(clamp(push, 0, 1)),
      brake: cleanZero(clamp(brake, 0, 1)),
    };
  }

  // -------------------------------------------------------------------------
  // Keyboard handlers
  // -------------------------------------------------------------------------

  private readonly onKeyDown = (event: Event): void => {
    if (!this.enabled) return;
    const e = event as KeyboardEvent;
    const code = typeof e.code === 'string' ? e.code : '';
    if (!code) return;
    if (isEditableTarget(e.target)) return;
    if (hasShortcutModifier(e, code)) return;

    const bound = this.codeToActions.has(code);
    if (bound || this.keydownPreventCodes.has(code)) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    if (e.repeat === true) return;
    if (this.codeHeld.has(code)) return;
    // Any real keyboard use takes control back from the gamepad auto-push.
    this.padLatched = false;
    this.codeHeld.add(code);
    this.refreshActions('live');
  };

  private readonly onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent;
    const code = typeof e.code === 'string' ? e.code : '';
    if (!code) return;
    if (this.codeHeld.delete(code)) this.refreshActions('live');
  };

  // -------------------------------------------------------------------------
  // Mouse handlers
  // -------------------------------------------------------------------------

  /** Accept mouse buttons on the game canvas, while pointer locked, or with forceMouse. */
  private acceptMouseTarget(e: MouseEvent): boolean {
    if (this.forceMouse) return true;
    if (this.isPointerLocked()) return true;
    const t: unknown = e.target;
    if (isCanvasLike(t)) return true;
    if ((t === undefined || t === null) && isCanvasLike(this.eventTarget)) return true;
    return false;
  }

  private readonly onMouseDown = (event: Event): void => {
    if (!this.enabled) return;
    this.padLatched = false;
    const e = event as MouseEvent;
    const button = typeof e.button === 'number' && Number.isFinite(e.button) ? e.button : 0;
    if (button < 0 || button > MAX_MOUSE_BUTTON) return;
    if (!this.acceptMouseTarget(e)) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    const code = `Mouse${button}`;
    if (this.codeHeld.has(code)) return;
    this.codeHeld.add(code);
    this.refreshActions('live');
  };

  private readonly onMouseUp = (event: Event): void => {
    const e = event as MouseEvent;
    const button = typeof e.button === 'number' && Number.isFinite(e.button) ? e.button : 0;
    if (button < 0 || button > MAX_MOUSE_BUTTON) return;
    const code = `Mouse${button}`;
    const wasHeld = this.codeHeld.delete(code);
    if (this.enabled && (wasHeld || this.acceptMouseTarget(e))) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    if (wasHeld) this.refreshActions('live');
  };

  private readonly onMouseMove = (event: Event): void => {
    if (!this.enabled) return;
    if (!this.forceMouse && !this.isPointerLocked()) return;
    const e = event as MouseEvent;
    const dx = typeof e.movementX === 'number' && Number.isFinite(e.movementX) ? cleanZero(e.movementX) : 0;
    const dy = typeof e.movementY === 'number' && Number.isFinite(e.movementY) ? cleanZero(e.movementY) : 0;
    if (dx === 0 && dy === 0) return;
    this.realLookX += dx;
    this.realLookY += dy;
    this.recorder.recordLook(this.now(), dx, dy);
  };

  private readonly onContextMenu = (event: Event): void => {
    if (!this.enabled) return;
    const e = event as MouseEvent;
    if (!this.acceptMouseTarget(e)) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
  };

  // -------------------------------------------------------------------------
  // Focus-loss handlers (stuck-key prevention)
  // -------------------------------------------------------------------------

  private readonly onWindowBlur = (): void => {
    this.releaseAllPhysical();
  };

  private readonly onVisibilityChange = (): void => {
    const doc = this.doc;
    if (!doc) return;
    let hidden = false;
    try {
      hidden = doc.hidden === true || doc.visibilityState === 'hidden';
    } catch {
      hidden = false;
    }
    if (hidden) this.releaseAllPhysical();
  };

  /**
   * Drop all held physical keys / mouse buttons / pad buttons and queue release
   * edges so no action ever sticks. Virtual held state is left untouched.
   */
  private releaseAllPhysical(): void {
    if (!this.enabled) return;
    const hadKeys = this.codeHeld.size > 0;
    const hadPad = this.padHeld.size > 0;
    this.codeHeld.clear();
    this.padHeld.clear();
    this.padSteer = 0;
    this.padPushAxis = 0;
    this.lastPadPollMs = null;
    if (hadKeys || hadPad) this.refreshActions('live');
  }

  // -------------------------------------------------------------------------
  // Gamepad
  // -------------------------------------------------------------------------

  private readGamepad(): Gamepad | null {
    const nav = this.nav;
    if (!nav || typeof nav.getGamepads !== 'function') return null;
    let pads: ArrayLike<Gamepad | null> | null;
    try {
      pads = nav.getGamepads();
    } catch {
      return null;
    }
    if (!pads) return null;
    let fallback: Gamepad | null = null;
    const len = typeof pads.length === 'number' && Number.isFinite(pads.length) ? pads.length : 0;
    for (let i = 0; i < len; i++) {
      let pad: Gamepad | null = null;
      try {
        pad = pads[i] ?? null;
      } catch {
        pad = null;
      }
      if (!pad || pad.connected === false) continue;
      if (pad.mapping === 'standard') return pad;
      if (!fallback) fallback = pad;
    }
    return fallback;
  }

  /**
   * Poll the active gamepad. Called from `sample()` and `consumeLookDelta()`;
   * right-stick look is integrated using real elapsed time since the previous
   * poll (first poll uses 1/60 s), so polling from both never double counts.
   * Returns true when this poll added right-stick look (used by `sample()` for
   * its `gamepad` flag; look consumed by `consumeLookDelta()` does not leak into
   * the next snapshot's flag).
   */
  private pollGamepad(allowLook: boolean): boolean {
    if (!this.enabled) return false;
    const pad = this.readGamepad();
    if (!pad) {
      const had = this.padHeld.size > 0 || this.padLatched;
      this.lastPadPollMs = null;
      this.padSteer = 0;
      this.padPushAxis = 0;
      this.padLatched = false;
      this.prevPadX = false;
      this.prevPadYDir = 0;
      this.padUpFlickAt = -Infinity;
      this.padDownFlickAt = -Infinity;
      if (this.padHeld.size > 0) {
        this.padHeld.clear();
        this.refreshActions('live');
      }
      if (had) this.padActiveSinceSample = true;
      return false;
    }

    const buttons = pad.buttons;
    const axes = pad.axes;
    const nextHeld = new Set<ActionName>();
    for (const action of ACTION_NAMES) {
      const indices = GAMEPAD_BUTTON_MAP[action];
      if (!indices) continue;
      for (const index of indices) {
        if (readPadButtonPressed(buttons, index)) {
          nextHeld.add(action);
          break;
        }
      }
    }

    const nowMs = this.now();
    let dt = GAMEPAD_LOOK_FIXED_DT;
    if (this.lastPadPollMs !== null) {
      dt = clamp((nowMs - this.lastPadPollMs) / 1000, 0, MAX_PAD_FRAME_DT);
    }
    this.lastPadPollMs = nowMs;

    // --- THPS-style left stick / D-pad: carve, air spin, balance, modifiers --------
    const rawSteerAxis = applyAxisDeadzone(readPadAxis(axes, GAMEPAD_AXIS_MAP.steer), GAMEPAD_DEADZONE);
    const rawStickY = readPadAxis(axes, 1);
    const dpadUp = readPadButtonPressed(buttons, 12);
    const dpadDown = readPadButtonPressed(buttons, 13);
    const dpadLeft = readPadButtonPressed(buttons, 14);
    const dpadRight = readPadButtonPressed(buttons, 15);
    this.padSteer = cleanZero(rawSteerAxis);
    if (Math.abs(this.padSteer) < 0.01) {
      const dp = (dpadRight ? 1 : 0) - (dpadLeft ? 1 : 0);
      if (dp !== 0) this.padSteer = dp * 0.9;
    }
    // No dedicated push button on a THPS pad: the controller auto-pushes while
    // gamepadActive is latched.
    this.padPushAxis = 0;

    const dirX = Math.abs(rawSteerAxis) > 0.4
      ? rawSteerAxis
      : (dpadRight ? 1 : 0) - (dpadLeft ? 1 : 0);
    const dirY = Math.abs(rawStickY) > 0.4
      ? rawStickY
      : (dpadDown ? 1 : 0) - (dpadUp ? 1 : 0);
    if (dirY < -0.4 || dpadUp) nextHeld.add('up');
    if (dirY > 0.4 || dpadDown) nextHeld.add('down');
    if (dirX < -0.4 || dpadLeft) nextHeld.add('left');
    if (dirX > 0.4 || dpadRight) nextHeld.add('right');

    // Left-stick / D-pad carve doubles as air spin (THPS: stick spins in the air).
    if (Math.abs(this.padSteer) > 0.5) {
      if (this.padSteer < 0) nextHeld.add('rotateLeft');
      else nextHeld.add('rotateRight');
    }

    // X button (index 2) = flip trick selector, read at 120 Hz. Direction is
    // sampled on the rising edge, so holding X does not repeat the trick.
    const xDown = readPadButtonPressed(buttons, 2);
    if (xDown && !this.prevPadX) {
      const up = dirY < -0.45;
      const down = dirY > 0.45;
      const left = dirX < -0.35;
      const right = dirX > 0.35;
      if (up && !down) {
        // Up + X: 360 Flip (kickflip + shove-it combo)
        nextHeld.add('kickflip');
        nextHeld.add('shoveit');
      } else if (down && left) {
        // Down-Left + X: Varial Kickflip (heelflip + shove-it combo in GRIPTAPE)
        nextHeld.add('heelflip');
        nextHeld.add('shoveit');
      } else if (down) {
        nextHeld.add('shoveit');
      } else if (right && !left) {
        nextHeld.add('heelflip');
      } else {
        // Neutral or Left + X: Kickflip
        nextHeld.add('kickflip');
      }
    }
    this.prevPadX = xDown;

    // THPS manuals: flick Left Stick / D-pad Up then Down (manual) or Down then
    // Up (nose manual) within ~380 ms. A synthetic one-poll edge starts the
    // manual; the controller keeps a gamepad manual latched until pop/cancel.
    const yUp = dirY < -0.55;
    const yDown = dirY > 0.55;
    if (yUp) this.padUpFlickAt = nowMs;
    if (yDown) this.padDownFlickAt = nowMs;
    if (yDown && this.prevPadYDir <= 0 && nowMs - this.padUpFlickAt <= 450) {
      nextHeld.add('manual');
      this.padUpFlickAt = -Infinity;
    } else if (yUp && this.prevPadYDir >= 0 && nowMs - this.padDownFlickAt <= 450) {
      nextHeld.add('noseManual');
      this.padDownFlickAt = -Infinity;
    }
    this.prevPadYDir = yUp ? -1 : yDown ? 1 : 0;

    // Right stick → look, converted from rad/s to raw look pixels.
    let lookAdded = false;
    if (allowLook && dt > 0) {
      const lx = readPadAxis(axes, GAMEPAD_AXIS_MAP.lookX);
      const ly = readPadAxis(axes, GAMEPAD_AXIS_MAP.lookY);
      const [dx, dy] = applyRadialDeadzone(lx, ly, GAMEPAD_DEADZONE);
      if (dx !== 0 || dy !== 0) {
        const pxPerSec = GAMEPAD_LOOK_SPEED_RAD_PER_SEC / CAMERA.lookSensitivity;
        const rawX = dx * pxPerSec * dt;
        const rawY = dy * pxPerSec * dt;
        this.realLookX += rawX;
        this.realLookY += rawY;
        this.recorder.recordLook(nowMs, rawX, rawY);
        lookAdded = true;
      }
    }

    const changed = !setsEqual(nextHeld, this.padHeld);
    if (changed) {
      this.padHeld = nextHeld;
      this.refreshActions('live');
    }
    if (changed || nextHeld.size > 0 || this.padSteer !== 0 || this.padPushAxis > 0 || Math.abs(rawStickY) > GAMEPAD_DEADZONE) {
      this.padActiveSinceSample = true;
      this.padLatched = true;
    }
    return lookAdded;
  }

  // -------------------------------------------------------------------------
  // Recording / replay
  // -------------------------------------------------------------------------

  isRecording(): boolean {
    return this.recorder.isRecording();
  }

  isReplaying(): boolean {
    return this.replay !== null;
  }

  /**
   * Start recording input events (timestamped with the injected clock). Initial
   * held actions / axes are seeded at t=0 so replay starts in the same state.
   */
  startRecording(): void {
    const t = this.now();
    this.recorder.start(t);
    for (const action of ACTION_NAMES) {
      if (this.isLiveActionHeld(action)) this.recorder.recordAction(t, action, true);
    }
    const axes = this.computeAxes(false);
    this.recorder.recordAxes(t, axes.steer, axes.push, axes.brake);
  }

  /** Stop recording and return the take (null when not recording). */
  stopRecording(): InputRecording | null {
    if (!this.recorder.isRecording()) return null;
    const t = this.now();
    this.recordAxesIfChanged();
    const rec = this.recorder.stop(t);
    return rec ? cloneRecording(rec) : null;
  }

  /** Axis changes are captured at sample/consume/stop time (deduplicated). */
  private recordAxesIfChanged(): void {
    if (!this.recorder.isRecording()) return;
    const axes = this.computeAxes(false);
    this.recorder.recordAxes(this.now(), axes.steer, axes.push, axes.brake);
  }

  /**
   * Replay a recording in real time on top of the virtual layer. Events become
   * due as `elapsed = (now() - start) / 1000` reaches their `t`; replay ends
   * cleanly at `duration` (held actions are released, replay axes zeroed).
   * Ignored while disabled. Use `clearVirtual()` to cancel early.
   */
  replayRecording(rec: InputRecording): void {
    this.releaseReplayState();
    if (!this.enabled) return;
    const clean = sanitizeRecording(rec);
    if (!clean) return;
    this.replay = {
      events: clean.events,
      duration: clean.duration,
      index: 0,
      startMs: this.now(),
    };
  }

  private releaseReplayState(): void {
    const hadReplay = this.replay !== null || this.replayHeld.size > 0;
    this.replay = null;
    this.replayHeld.clear();
    this.replayAxes = { steer: 0, push: 0, brake: 0 };
    if (hadReplay) this.refreshActions('replay');
  }

  private feedReplay(): void {
    const replay = this.replay;
    if (!replay) return;
    const elapsed = Math.max(0, (this.now() - replay.startMs) / 1000);
    while (
      replay.index < replay.events.length &&
      replay.events[replay.index].t <= elapsed + REPLAY_TIME_EPS
    ) {
      this.applyReplayEvent(replay.events[replay.index]);
      replay.index++;
      // Refresh after every event: a press + release sharing one timestamp must
      // still produce both a pressed and a released edge.
      this.refreshActions('replay');
    }
    if (elapsed + REPLAY_TIME_EPS >= replay.duration) {
      this.releaseReplayState();
    }
  }

  private applyReplayEvent(ev: InputRecordingEvent): void {
    if (ev.action !== undefined && isActionName(ev.action)) {
      if (ev.down === false) this.replayHeld.delete(ev.action);
      else this.replayHeld.add(ev.action);
    }
    if (typeof ev.steer === 'number' && Number.isFinite(ev.steer)) {
      this.replayAxes.steer = cleanZero(clamp(ev.steer, -1, 1));
    }
    if (typeof ev.push === 'number' && Number.isFinite(ev.push)) {
      this.replayAxes.push = cleanZero(clamp(ev.push, 0, 1));
    }
    if (typeof ev.brake === 'number' && Number.isFinite(ev.brake)) {
      this.replayAxes.brake = cleanZero(clamp(ev.brake, 0, 1));
    }
    if (typeof ev.lookX === 'number' && Number.isFinite(ev.lookX)) {
      this.virtualLookX += cleanZero(ev.lookX);
    }
    if (typeof ev.lookY === 'number' && Number.isFinite(ev.lookY)) {
      this.virtualLookY += cleanZero(ev.lookY);
    }
  }
}
