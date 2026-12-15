/**
 * GRIPTAPE — input bindings.
 *
 * Default keyboard / mouse bindings (KeyboardEvent.code + MouseN pseudo-codes),
 * human-readable labels, persistence helpers (`griptape:bindings:v1`) and the
 * standard-gamepad mapping constants used by InputManager.
 *
 * This module is DOM-free at import time (safe in node / SSR).
 */
import type { ActionName } from '../contracts';

/** Every gameplay/UI action, in contract order. */
export const ACTION_NAMES: readonly ActionName[] = Object.freeze([
  'push',
  'brake',
  'powerslide',
  'jump',
  'kickflip',
  'heelflip',
  'shoveit',
  'grab',
  'manual',
  'noseManual',
  'grind',
  'rotateLeft',
  'rotateRight',
  'placeMarker',
  'returnMarker',
  'replay',
  'challenges',
  'pause',
  'tutorial',
  'switchStance',
  'up',
  'down',
  'left',
  'right',
  'confirm',
  'back',
] as ActionName[]);

export function isActionName(value: unknown): value is ActionName {
  return typeof value === 'string' && (ACTION_NAMES as readonly string[]).includes(value);
}

export const BINDINGS_STORAGE_KEY = 'griptape:bindings:v1';
export const BINDINGS_VERSION = 1;

/** Minimal storage surface needed for persistence (satisfied by window.localStorage). */
export interface BindingStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A fresh record with every action mapped to `false`. */
export function createActionFlags(): Record<ActionName, boolean> {
  const out = {} as Record<ActionName, boolean>;
  for (const action of ACTION_NAMES) out[action] = false;
  return out;
}

const RAW_DEFAULT_BINDINGS: Record<ActionName, string[]> = {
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
};

/**
 * Default bindings. Frozen at runtime to prevent accidental cross-module
 * mutation; always use `cloneBindings()` / `mergeBindings()` to derive copies.
 *
 * Note: KeyW drives both `push` and `up`, KeyS drives `brake` and `down`,
 * KeyA/KeyD drive `left`/`right`; InputManager derives steer/pushAxis/brakeAxis
 * from the bound actions so rebinding these keys carries the axes along.
 */
export const DEFAULT_BINDINGS: Record<ActionName, string[]> = deepFreeze(RAW_DEFAULT_BINDINGS);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Code validation & labels
// ---------------------------------------------------------------------------

const NAMED_KEY_CODES = new Set<string>([
  'Space',
  'Tab',
  'Enter',
  'Escape',
  'Backspace',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Pause',
  'PrintScreen',
  'ContextMenu',
  'Insert',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Backquote',
  'Minus',
  'Equal',
  'BracketLeft',
  'BracketRight',
  'Backslash',
  'Semicolon',
  'Quote',
  'Comma',
  'Period',
  'Slash',
  'IntlBackslash',
  'IntlRo',
  'IntlYen',
  'Help',
  'Undo',
  'Cut',
  'Copy',
  'Paste',
  'Again',
  'Props',
  'Select',
  'Find',
  'Open',
  'Convert',
  'NonConvert',
  'KanaMode',
  'KanjiMode',
  'Eject',
]);

const CODE_PATTERNS: readonly RegExp[] = [
  /^Key[A-Z]$/,
  /^Digit[0-9]$/,
  /^Numpad[A-Za-z0-9]+$/,
  /^F([1-9]|1[0-9]|2[0-4])$/,
  /^Arrow(Up|Down|Left|Right)$/,
  /^Mouse[0-4]$/,
  /^(Shift|Control|Alt|Meta|OS)(Left|Right)$/,
  /^(AudioVolume|Media|Browser|Launch|Zoom)[A-Za-z0-9]+$/,
];

/** True for a KeyboardEvent.code or a MouseN pseudo-code (Mouse0–Mouse4). */
export function isValidBindingCode(code: unknown): code is string {
  if (typeof code !== 'string' || code.length === 0 || code.length > 40) return false;
  if (NAMED_KEY_CODES.has(code)) return true;
  for (const pattern of CODE_PATTERNS) {
    if (pattern.test(code)) return true;
  }
  return false;
}

const MOUSE_LABELS: readonly string[] = [
  'Left Click',
  'Middle Click',
  'Right Click',
  'Mouse Back',
  'Mouse Forward',
];

const KEY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  CapsLock: 'Caps Lock',
  NumLock: 'Num Lock',
  ScrollLock: 'Scroll Lock',
  Pause: 'Pause',
  PrintScreen: 'Print Screen',
  ContextMenu: 'Menu',
  ShiftLeft: 'Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Right Alt',
  MetaLeft: 'Meta',
  MetaRight: 'Right Meta',
  OSLeft: 'Meta',
  OSRight: 'Right Meta',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  IntlBackslash: 'Intl \\',
});

/**
 * Human-readable label for a binding code.
 * Examples: `Mouse0` → "Left Click", `Space` → "Space", `ShiftLeft` → "Shift",
 * `KeyW` → "W", `ArrowUp` → "Up Arrow". Unknown codes are returned verbatim.
 */
export function keyLabel(code: string): string {
  if (typeof code !== 'string' || code.length === 0) return '';
  const mouse = /^Mouse([0-4])$/.exec(code);
  if (mouse) {
    const idx = Number(mouse[1]);
    return MOUSE_LABELS[idx] ?? code;
  }
  const known = KEY_LABELS[code];
  if (known !== undefined) return known;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return `Num ${numpad[1]}`;
  return code;
}

/** "W / Up Arrow" style list label (empty bindings → "Unbound"). */
export function bindingListLabel(codes: readonly string[]): string {
  if (!codes || codes.length === 0) return 'Unbound';
  return codes.map((c) => keyLabel(c)).join(' / ');
}

/** Drop invalid / duplicate codes, preserving order. */
export function dedupeValidCodes(codes: readonly unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of codes) {
    if (!isValidBindingCode(raw) || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

/**
 * Normalise one action's binding list. An explicit empty array unbinds the
 * action; a non-empty array containing only invalid codes keeps `fallback`.
 */
export function sanitizeBindingList(raw: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const filtered = dedupeValidCodes(raw);
  if (raw.length > 0 && filtered.length === 0) return [...fallback];
  return filtered;
}

// ---------------------------------------------------------------------------
// Clone / merge / persistence
// ---------------------------------------------------------------------------

/** Deep copy of a bindings record (safe to mutate). */
export function cloneBindings(
  bindings: Readonly<Partial<Record<ActionName, readonly string[]>>>,
): Record<ActionName, string[]> {
  const out = {} as Record<ActionName, string[]>;
  for (const action of ACTION_NAMES) {
    const list = bindings[action];
    out[action] = Array.isArray(list) ? [...list] : [];
  }
  return out;
}

/**
 * Merge a partial bindings patch over `base`.
 * - Unspecified actions keep their `base` value.
 * - Provided arrays are validated, de-duplicated and replace the action's list.
 * - `[]` explicitly unbinds; invalid-only arrays are ignored (keep base).
 */
export function mergeBindings(
  base: Readonly<Partial<Record<ActionName, readonly string[]>>>,
  partial?: Readonly<Partial<Record<ActionName, readonly string[]>>> | null,
): Record<ActionName, string[]> {
  const out = {} as Record<ActionName, string[]>;
  for (const action of ACTION_NAMES) {
    const baseList = base[action];
    out[action] = Array.isArray(baseList) ? [...baseList] : [];
  }
  if (!partial || typeof partial !== 'object') return out;
  const source = partial as Record<string, unknown>;
  for (const action of ACTION_NAMES) {
    const raw = source[action];
    if (raw === undefined) continue;
    out[action] = sanitizeBindingList(raw, out[action]);
  }
  return out;
}

/** Actions (other than `ignoreAction`) that already use `code`. */
export function findBindingConflicts(
  bindings: Readonly<Partial<Record<ActionName, readonly string[]>>>,
  code: string,
  ignoreAction?: ActionName,
): ActionName[] {
  const out: ActionName[] = [];
  for (const action of ACTION_NAMES) {
    if (action === ignoreAction) continue;
    const list = bindings[action];
    if (Array.isArray(list) && list.includes(code)) out.push(action);
  }
  return out;
}

/** JSON payload stored under `griptape:bindings:v1`. */
export interface SerializedBindings {
  version: number;
  bindings: Record<ActionName, string[]>;
}

/** Serialise full bindings to the versioned JSON payload. */
export function serializeBindings(
  bindings: Readonly<Partial<Record<ActionName, readonly string[]>>>,
): string {
  const payload: SerializedBindings = {
    version: BINDINGS_VERSION,
    bindings: mergeBindings(DEFAULT_BINDINGS, bindings),
  };
  return JSON.stringify(payload);
}

/**
 * Parse a stored bindings payload. Accepts the versioned wrapper
 * (`{ version, bindings }`) or a flat action→codes map (forward/backward
 * compatible). Never throws: corrupt JSON / wrong shapes yield `{}`.
 * Actions whose stored list is entirely invalid are omitted so defaults apply;
 * an explicit `[]` is preserved (action intentionally unbound).
 */
export function parseBindings(raw: string | null | undefined): Partial<Record<ActionName, string[]>> {
  const out: Partial<Record<ActionName, string[]>> = {};
  if (typeof raw !== 'string' || raw.trim() === '') return out;
  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch {
    return out;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
  const obj = data as Record<string, unknown>;
  const wrapped = obj.bindings;
  const source =
    wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped)
      ? (wrapped as Record<string, unknown>)
      : obj;
  for (const action of ACTION_NAMES) {
    const value = source[action];
    if (!Array.isArray(value)) continue;
    const codes = dedupeValidCodes(value);
    if (value.length > 0 && codes.length === 0) continue;
    out[action] = codes;
  }
  return out;
}

/** Load bindings from storage merged over defaults (never throws). */
export function loadBindings(
  storage?: BindingStorage | null,
  key: string = BINDINGS_STORAGE_KEY,
): Record<ActionName, string[]> {
  let raw: string | null = null;
  if (storage) {
    try {
      raw = storage.getItem(key);
    } catch {
      raw = null;
    }
  }
  return mergeBindings(DEFAULT_BINDINGS, parseBindings(raw));
}

/** Persist bindings; returns false when storage is missing or throws. */
export function saveBindings(
  bindings: Readonly<Partial<Record<ActionName, readonly string[]>>>,
  storage?: BindingStorage | null,
  key: string = BINDINGS_STORAGE_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, serializeBindings(bindings));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Standard gamepad mapping (W3C "standard" mapping)
// ---------------------------------------------------------------------------

/**
 * Button index → actions. Indices are W3C standard-mapping button numbers:
 * 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back/Select, 9 Start,
 * 10 L3, 11 R3, 12 D-pad up, 13 down, 14 left, 15 right.
 *
 * A gameplay: jump · B: powerslide · X: kickflip · Y: heelflip · LB: grab ·
 * RB: grind · LT: manual · RT: push · Start: pause · Back: challenges.
 * Extras for parity: L3: shoveit, R3: switchStance. D-pad feeds up/down/left/right
 * actions only (it does not steer the board).
 */
// THPS-style Xbox layout (Tony Hawk's Pro Skater 1+2):
//   LS / D-pad  carve on ground, spin in air, balance on grind/manual
//   RS          camera look
//   A           ollie / hold to crouch, release to pop
//   X           flip selector (neutral/Left kickflip, Right heelflip,
//               Down pop shove-it, Up 360 flip, Down-Left varial kickflip)
//   B           grab (hold; Left melon, neutral/Right indy)
//   Y           grind (Up nosegrind, Down 5-0, Left boardslide, Right crooked)
//   LB          fast spin left in air / powerslide on ground
//   RB          fast spin right in air / brake on ground
//   LT          manual hold (in addition to the THPS Up-then-Down flick)
//   RT          switch stance
//   Back        challenges      Start  pause
//   L3 / R3     place / return session marker
// The left stick also emits rotateLeft/rotateRight past 50% so carving in the
// air spins 360s, exactly like the THPS left-stick spin.
export const GAMEPAD_BUTTON_MAP: Readonly<Partial<Record<ActionName, readonly number[]>>> = Object.freeze({
  jump: Object.freeze([0]),
  grab: Object.freeze([1]),
  grind: Object.freeze([3]),
  powerslide: Object.freeze([4]),
  rotateLeft: Object.freeze([4]),
  brake: Object.freeze([5]),
  rotateRight: Object.freeze([5]),
  manual: Object.freeze([6]),
  switchStance: Object.freeze([7]),
  challenges: Object.freeze([8]),
  pause: Object.freeze([9]),
  placeMarker: Object.freeze([10]),
  returnMarker: Object.freeze([11]),
  up: Object.freeze([12]),
  down: Object.freeze([13]),
  left: Object.freeze([14]),
  right: Object.freeze([15]),
});

/** Standard-mapping axis indices. */
export const GAMEPAD_AXIS_MAP = Object.freeze({
  /** Left stick X: −1 left … +1 right. */
  steer: 0,
  /** Right stick X: +1 right. */
  lookX: 2,
  /** Right stick Y: +1 down (screen convention, matches mouse movementY). */
  lookY: 3,
});

/** Analog stick deadzone (per-axis for steer, radial for right-stick look). */
export const GAMEPAD_DEADZONE = 0.14;
/** Trigger / button press threshold (RT push action, LT manual). */
export const GAMEPAD_TRIGGER_THRESHOLD = 0.35;
/**
 * Right-stick look speed at full deflection in radians/second. InputManager
 * converts it to raw look pixels via CAMERA.lookSensitivity so the camera ends
 * up turning at this angular rate; mouseSensitivity is applied on top.
 */
export const GAMEPAD_LOOK_SPEED_RAD_PER_SEC = 2.4;
/** Integration step used on the first poll (no previous timestamp yet). */
export const GAMEPAD_LOOK_FIXED_DT = 1 / 60;
