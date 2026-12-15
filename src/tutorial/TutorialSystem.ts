import type {
  EventBusLike,
  GameEvent,
  HudTutorialState,
  InputSnapshot,
  PlayerState,
} from '../contracts';

/** Structurally matches the contract documented in docs/CONTRACTS.md. */
export interface TutorialStepDef {
  id: string;
  title: string;
  instruction: string;
  successText: string;
}

/** Nine short, ordered onboarding beats that can all be completed in the plaza. */
export const TUTORIAL_STEPS: readonly TutorialStepDef[] = Object.freeze([
  {
    id: 'push',
    title: 'Push Off',
    instruction:
      'Hold W (or RT on a gamepad) to push. Keep the wheels down and build a little speed.',
    successText: 'Clean push. The board is rolling.',
  },
  {
    id: 'carve',
    title: 'Carve the Plaza',
    instruction:
      'At speed, hold A or D (left stick) to carve. Feel the board lean before you turn.',
    successText: 'Nice carve — momentum is your friend.',
  },
  {
    id: 'brake',
    title: 'Check Your Speed',
    instruction:
      'Hold S or Down while rolling to brake. A controlled stop saves the sketchy lines.',
    successText: 'Stopped clean. Brakes save lines.',
  },
  {
    id: 'ollie',
    title: 'Pop an Ollie',
    instruction:
      'Hold Space, then release to pop. Time the crouch, stay centred and land on all four wheels.',
    successText: 'Clean pop. Now take it to a ledge.',
  },
  {
    id: 'flip',
    title: 'Flick a Flip',
    instruction:
      'While airborne, left-click for a kickflip (or X on a gamepad). Catch the board before you land.',
    successText: 'Board caught. That is a kickflip.',
  },
  {
    id: 'grind',
    title: 'Find a Rail',
    instruction:
      'With speed, pop (Space) then press F in the air near a rail or ledge to lock in. Hold it for a moment and balance with A/D.',
    successText: 'Locked and rolling. Keep that balance quiet.',
  },
  {
    id: 'manual',
    title: 'Hold a Manual',
    instruction:
      'While rolling, hold C to lift the nose. Balance with A/D and release C to drop back onto four wheels.',
    successText: 'Four wheels down. Style points for the hold.',
  },
  {
    id: 'combo',
    title: 'Stack a Combo',
    instruction:
      'Link two tricks before the combo banks: land a flip into a manual, or a grind into a clean landing.',
    successText: 'Combo banked. Now chain the whole plaza.',
  },
  {
    id: 'marker',
    title: 'Mark the Spot',
    instruction:
      'Press T to place a session marker, then press R to snap back to it. Perfect for retrying a line.',
    successText: 'Marker placed and recalled. Retry anything.',
  },
]);

const FLASH_DURATION = 0.9;
const CARVE_REQUIRED = 0.45;
const BRAKE_REQUIRED = 0.25;
const MANUAL_REQUIRED = 0.4;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Sequential onboarding state machine. The constructor subscribes to the event
 * bus; Game only needs to call `tick` with authoritative player/input state.
 * Steps that are naturally event-driven (ollie, flip, grind, manual, combo,
 * marker) set internal flags in `onEvent` and advance on the next `tick`, so the
 * success flash and step timing stay deterministic in the fixed-step loop.
 */
export class TutorialSystem {
  readonly steps: readonly TutorialStepDef[];

  private readonly events: EventBusLike;
  private readonly unsubscribe: () => void;

  private active = false;
  private started = false;
  private completed = false;
  private stepIndex = 0;
  private flashTime = 0;
  private disposed = false;

  private carveTime = 0;
  private brakeTime = 0;
  private manualTime = 0;
  private previousSpeed = 0;
  private groundedSeen = false;

  private eventOllie = false;
  private eventFlip = false;
  private eventGrind = false;
  private eventManual = false;
  private eventCombo = false;
  private markerPlaced = false;
  private markerReturned = false;

  constructor(events: EventBusLike) {
    this.events = events;
    this.steps = TUTORIAL_STEPS;
    this.unsubscribe = events.onAny((event) => this.onEvent(event));
  }

  /** Begin the tutorial at the first step or a specific step id. */
  start(fromStepId?: string): void {
    if (this.disposed) return;
    const requested = fromStepId
      ? this.steps.findIndex((step) => step.id === fromStepId)
      : 0;
    this.stepIndex = requested >= 0 ? requested : 0;
    this.active = true;
    this.started = true;
    this.completed = false;
    this.flashTime = 0;
    this.resetStepFlags();
    this.emitStep();
  }

  stop(): void {
    this.active = false;
    this.started = false;
    this.completed = false;
    this.flashTime = 0;
    this.resetStepFlags();
  }

  isActive(): boolean {
    return this.active;
  }

  tick(dt: number, player: Readonly<PlayerState>, input: InputSnapshot): void {
    if (this.disposed || !this.active) return;
    const step = this.steps[this.stepIndex];
    if (!step) return;

    const stepDelta = Number.isFinite(dt) ? Math.max(0, dt) : 0;

    if (this.flashTime > 0) {
      this.flashTime = Math.max(0, this.flashTime - stepDelta);
      if (this.flashTime <= 0) this.advance();
      return;
    }

    if (player.grounded) this.groundedSeen = true;

    switch (step.id) {
      case 'push':
        if (player.pushing || (player.grounded && player.speed > 4.2)) {
          this.completeStep();
        }
        break;

      case 'carve':
        if (
          player.grounded &&
          player.speed > 2.5 &&
          Math.abs(input.steer) > 0.35
        ) {
          this.carveTime += stepDelta;
          if (this.carveTime >= CARVE_REQUIRED) this.completeStep();
        } else {
          this.carveTime = Math.max(0, this.carveTime - stepDelta * 0.5);
        }
        break;

      case 'brake':
        if (player.grounded && player.braking && player.speed > 0.1) {
          this.brakeTime += stepDelta;
        }
        if (this.previousSpeed - player.speed > 0.5) {
          this.brakeTime += BRAKE_REQUIRED;
        }
        this.previousSpeed = player.speed;
        if (this.brakeTime >= BRAKE_REQUIRED) this.completeStep();
        break;

      case 'ollie':
        if (
          this.eventOllie ||
          (this.groundedSeen && !player.grounded && player.airTime > 0.08)
        ) {
          this.completeStep();
        }
        break;

      case 'flip':
        if (this.eventFlip) this.completeStep();
        break;

      case 'grind':
        if (this.eventGrind) this.completeStep();
        break;

      case 'manual':
        if (player.mode === 'manual' || player.manualKind !== 'none') {
          this.manualTime += stepDelta;
        }
        if (this.eventManual || this.manualTime >= MANUAL_REQUIRED) {
          this.completeStep();
        }
        break;

      case 'combo':
        if (this.eventCombo) this.completeStep();
        break;

      case 'marker':
        if (this.markerPlaced && this.markerReturned) this.completeStep();
        break;

      default:
        break;
    }
  }

  /** Process gameplay events. Constructor subscribes this automatically. */
  onEvent(event: GameEvent): void {
    if (this.disposed || !this.active || this.flashTime > 0) return;
    const step = this.steps[this.stepIndex];
    if (!step) return;

    switch (event.type) {
      case 'player:jump':
        if (step.id === 'ollie') this.eventOllie = true;
        break;

      case 'trick:completed':
        if (
          step.id === 'flip' &&
          (event.category === 'flip' || event.category === 'shove')
        ) {
          this.eventFlip = true;
        }
        break;

      case 'grind:end':
        if (step.id === 'grind' && event.success && event.duration > 0.3) {
          this.eventGrind = true;
        }
        break;

      case 'manual:end':
        if (step.id === 'manual' && event.success && event.duration > 0.35) {
          this.eventManual = true;
        }
        break;

      case 'combo:banked':
        if (step.id === 'combo' && event.trickCount >= 2) {
          this.eventCombo = true;
        }
        break;

      case 'session:markerPlaced':
        if (step.id === 'marker') this.markerPlaced = true;
        break;

      case 'session:markerReturned':
        if (step.id === 'marker' && this.markerPlaced) {
          this.markerReturned = true;
        }
        break;

      default:
        break;
    }
  }

  /**
   * Debug helper: skip the current step immediately. Advancing past the final
   * step emits `tutorial:completed`.
   */
  skipStep(): void {
    if (!this.active) return;
    this.flashTime = 0;
    this.advance();
  }

  /**
   * HUD snapshot. Returns null before the tutorial has been started and after
   * `stop()`. After the final step the snapshot remains available with
   * `active: false, completed: true` so the UI can show the completion banner.
   */
  getHudState(): HudTutorialState | null {
    if (!this.started) return null;
    const step = this.steps[this.stepIndex];
    if (!step) return null;
    const flashing = this.flashTime > 0;
    return {
      active: this.active,
      stepId: step.id,
      title: step.title,
      instruction:
        flashing || this.completed ? step.successText : step.instruction,
      stepIndex: this.stepIndex,
      total: this.steps.length,
      completed: this.completed,
      successFlash: this.completed
        ? 1
        : clamp01(this.flashTime / FLASH_DURATION),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.started = false;
    this.completed = false;
    this.unsubscribe();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private emitStep(): void {
    const step = this.steps[this.stepIndex];
    if (!step) return;
    this.events.emit('tutorial:step', {
      type: 'tutorial:step',
      stepId: step.id,
      title: step.title,
      instruction: step.instruction,
      index: this.stepIndex,
      total: this.steps.length,
    });
  }

  private completeStep(): void {
    if (!this.active || this.flashTime > 0) return;
    this.flashTime = FLASH_DURATION;
  }

  private advance(): void {
    const nextIndex = this.stepIndex + 1;
    if (nextIndex >= this.steps.length) {
      this.active = false;
      this.completed = true;
      this.flashTime = 0;
      this.events.emit('tutorial:completed', { type: 'tutorial:completed' });
      return;
    }
    this.stepIndex = nextIndex;
    this.flashTime = 0;
    this.resetStepFlags();
    this.emitStep();
  }

  private resetStepFlags(): void {
    this.carveTime = 0;
    this.brakeTime = 0;
    this.manualTime = 0;
    this.previousSpeed = 0;
    this.groundedSeen = false;
    this.eventOllie = false;
    this.eventFlip = false;
    this.eventGrind = false;
    this.eventManual = false;
    this.eventCombo = false;
    this.markerPlaced = false;
    this.markerReturned = false;
  }
}
