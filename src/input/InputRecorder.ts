/**
 * GRIPTAPE — input recording data model + recorder helper.
 *
 * `InputManager.startRecording()` / `stopRecording()` produce an
 * `InputRecording`: a list of timestamped events (seconds from start):
 *   - actions: { t, action, down }
 *   - axes:    { t, steer, push, brake }   (final merged axis values)
 *   - look:    { t, lookX, lookY }         (raw pixels, sensitivity applied at playback)
 * `replayRecording()` feeds these events back through the virtual input layer
 * on real elapsed time (see InputManager). DOM-free, safe in node.
 */
import type { ActionName } from '../contracts';
import { isActionName } from './bindings';

export interface InputRecordingEvent {
  /** Seconds since recording start. */
  t: number;
  action?: ActionName;
  down?: boolean;
  steer?: number;
  push?: number;
  brake?: number;
  lookX?: number;
  lookY?: number;
}

export interface InputRecording {
  /** Total length in seconds (≥ last event timestamp). */
  duration: number;
  events: InputRecordingEvent[];
}

export interface InputAxes {
  steer: number;
  push: number;
  brake: number;
}

const AXIS_EPSILON = 1e-4;

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function cleanZero(v: number): number {
  return v === 0 ? 0 : v;
}

/** Deep copy of a recording (events cloned; safe to mutate). */
export function cloneRecording(rec: InputRecording): InputRecording {
  return {
    duration: rec.duration,
    events: rec.events.map((e) => ({ ...e })),
  };
}

/**
 * Validate + clone an untrusted recording (e.g. loaded from dev tools or a
 * dropped file). Events are stable-sorted by timestamp; duration is clamped to
 * be at least the last event time. Returns null when the input is unusable.
 */
export function sanitizeRecording(raw: unknown): InputRecording | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as { duration?: unknown; events?: unknown };
  if (!Array.isArray(obj.events)) return null;
  const indexed: { ev: InputRecordingEvent; order: number }[] = [];
  for (let i = 0; i < obj.events.length; i++) {
    const src = obj.events[i] as Record<string, unknown> | null | undefined;
    if (!src || typeof src !== 'object') continue;
    const ev: InputRecordingEvent = { t: Math.max(0, finiteOr(src.t, 0)) };
    let hasPayload = false;
    if (isActionName(src.action)) {
      ev.action = src.action;
      ev.down = src.down !== false;
      hasPayload = true;
    }
    if (typeof src.steer === 'number' && Number.isFinite(src.steer)) {
      ev.steer = src.steer;
      hasPayload = true;
    }
    if (typeof src.push === 'number' && Number.isFinite(src.push)) {
      ev.push = src.push;
      hasPayload = true;
    }
    if (typeof src.brake === 'number' && Number.isFinite(src.brake)) {
      ev.brake = src.brake;
      hasPayload = true;
    }
    if (typeof src.lookX === 'number' && Number.isFinite(src.lookX)) {
      ev.lookX = src.lookX;
      hasPayload = true;
    }
    if (typeof src.lookY === 'number' && Number.isFinite(src.lookY)) {
      ev.lookY = src.lookY;
      hasPayload = true;
    }
    if (!hasPayload) continue;
    indexed.push({ ev, order: i });
  }
  indexed.sort((a, b) => a.ev.t - b.ev.t || a.order - b.order);
  const events = indexed.map((x) => x.ev);
  const lastT = events.length > 0 ? events[events.length - 1].t : 0;
  const duration = Math.max(0, finiteOr(obj.duration, 0), lastT);
  return { duration, events };
}

/**
 * Stateful event log used by InputManager. Times are in milliseconds from an
 * injected monotonic clock; stored event timestamps are in seconds from start.
 */
export class InputRecorder {
  private active = false;
  private startMs = 0;
  private events: InputRecordingEvent[] = [];
  private lastAxes: InputAxes = { steer: 0, push: 0, brake: 0 };
  private hasAxes = false;

  isRecording(): boolean {
    return this.active;
  }

  /** Begin a new recording, discarding any previous take. */
  start(nowMs: number): void {
    this.active = true;
    this.startMs = finiteOr(nowMs, 0);
    this.events = [];
    this.lastAxes = { steer: 0, push: 0, brake: 0 };
    this.hasAxes = false;
  }

  private stamp(nowMs: number): number {
    const dt = (finiteOr(nowMs, this.startMs) - this.startMs) / 1000;
    return dt > 0 ? dt : 0;
  }

  /** Record a logical action transition (press/release edge). */
  recordAction(nowMs: number, action: ActionName, down: boolean): void {
    if (!this.active) return;
    this.events.push({ t: this.stamp(nowMs), action, down });
  }

  /** Record merged axes when they changed since the last axis sample. */
  recordAxes(nowMs: number, steer: number, push: number, brake: number): void {
    if (!this.active) return;
    const s = cleanZero(finiteOr(steer, 0));
    const p = cleanZero(finiteOr(push, 0));
    const b = cleanZero(finiteOr(brake, 0));
    if (
      this.hasAxes &&
      Math.abs(s - this.lastAxes.steer) < AXIS_EPSILON &&
      Math.abs(p - this.lastAxes.push) < AXIS_EPSILON &&
      Math.abs(b - this.lastAxes.brake) < AXIS_EPSILON
    ) {
      return;
    }
    this.lastAxes = { steer: s, push: p, brake: b };
    this.hasAxes = true;
    this.events.push({ t: this.stamp(nowMs), steer: s, push: p, brake: b });
  }

  /** Record a raw look delta (pixels before sensitivity scaling). */
  recordLook(nowMs: number, dx: number, dy: number): void {
    if (!this.active) return;
    const x = cleanZero(finiteOr(dx, 0));
    const y = cleanZero(finiteOr(dy, 0));
    if (x === 0 && y === 0) return;
    this.events.push({ t: this.stamp(nowMs), lookX: x, lookY: y });
  }

  /** Finish and return the take, or null when not recording. */
  stop(nowMs: number): InputRecording | null {
    if (!this.active) return null;
    this.active = false;
    let lastT = 0;
    for (const e of this.events) if (e.t > lastT) lastT = e.t;
    const duration = Math.max(this.stamp(nowMs), lastT);
    const events = this.events.map((e) => ({ ...e }));
    this.events = [];
    this.lastAxes = { steer: 0, push: 0, brake: 0 };
    this.hasAxes = false;
    return { duration, events };
  }

  /** Abort an in-progress recording without producing output. */
  cancel(): void {
    this.active = false;
    this.events = [];
    this.lastAxes = { steer: 0, push: 0, brake: 0 };
    this.hasAxes = false;
  }
}
