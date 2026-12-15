/**
 * GRIPTAPE — manual / nose-manual balance.
 *
 * Pure, deterministic, Three.js-free. Owned by the tech-tricks agent.
 *
 * 1D inverted pendulum integrated with semi-implicit Euler:
 *
 *   steer > 0 (right) pushes balance positive; a positive tilt accelerates
 *   positive (gravity pushes AWAY from 0), so the rider corrects by steering
 *   opposite to the sign of `balance`.
 *
 *     noise  = MANUAL.balanceNoise * gain(speed) * driftSign
 *              * (0.9 + 0.1 * (0.8 * sin(2.3 t + 0.35) + 0.2 * sin(4.8 t + 1.3)))
 *     accel  = balance * gravity
 *              + steer * MANUAL.balanceInput
 *              + noise
 *              - balanceVel * MANUAL.balanceDamping
 *     balanceVel += accel * dt        (velocity updated first)
 *     balance    += balanceVel * dt   (clamped to +-MANUAL.balanceFail)
 *
 *   - `t` is internal active time (seconds since this manual attempt started).
 *   - `driftSign` is +1 for 'manual' and -1 for 'nose'; `gravity` is
 *     MANUAL.balanceGravity for 'manual' and MANUAL.balanceGravity * 1.3 for
 *     'nose' (the nose manual is twitchier and fails sooner when ignored).
 *   - `gain(speed) = 1.0 + 0.03 * min(max(speed, 0), 12)` (1.0..1.36):
 *     faster manuals wobble slightly more.
 *
 * With zero steering the deterministic noise reliably pushes balance past
 * +-1 in ~2.2-2.6 s (about 2.35 s at cruising speed; nose fails ~0.12 s
 * sooner); sign-aware corrective steering holds the manual indefinitely.
 *
 * The balance velocity, internal clock and active-edge tracking live on the
 * ManualSystem instance:
 *   - `active === false`: velocity and clock reset to 0, failed is always false.
 *   - `active` transitions false -> true: velocity and clock reset to 0 for the
 *     new attempt. While `active` stays true the attempt continues, so once
 *     failed it keeps reporting failed until the caller goes inactive or calls
 *     reset(). Callers must pass active=false when no manual is active.
 *   - `failed` is true when |balance| >= MANUAL.balanceFail or the attempt has
 *     exceeded MANUAL.maxManualTime. Returned balance is always finite and
 *     clamped to [-balanceFail, balanceFail]; danger = clamp(|balance|/fail, 0, 1).
 *   - `dt` is clamped to [0, PHYSICS.maxFrameDt]; bad inputs fall back to 0.
 */
import type { ManualKind } from '../contracts';
import { MANUAL, PHYSICS } from '../config/tuning';
import { clamp, clamp01 } from '../core/math';

export interface ManualUpdateResult {
  balance: number;
  danger: number;
  failed: boolean;
}

/** Gravity multiplier for nose manuals relative to regular manuals. */
export const MANUAL_NOSE_GRAVITY_SCALE = 1.3;

// Deterministic noise shape (pure function of internal active time).
export const MANUAL_NOISE_BIAS = 0.9;
export const MANUAL_NOISE_MIX = 0.8;
export const MANUAL_NOISE_W1 = 2.3;
export const MANUAL_NOISE_W2 = 4.8;
const MANUAL_NOISE_PHASE = 0.35;
const MANUAL_NOISE_PHASE_OFFSET = 0.6;

// Speed modulation of noise amplitude.
const SPEED_GAIN_BASE = 1.0;
const SPEED_GAIN_PER_MS = 0.03;
const SPEED_GAIN_CAP = 12;
const MAX_SPEED_INPUT = 30;

export class ManualSystem {
  private balanceVel = 0;
  private time = 0;
  private wasActive = false;

  /**
   * Advance (or reset) manual balance by dt.
   * `balance` is the current balance (-fail..fail); returns the updated value.
   */
  update(
    dt: number,
    kind: ManualKind,
    balance: number,
    steer: number,
    speed: number,
    active: boolean,
  ): ManualUpdateResult {
    const failAt = Number.isFinite(MANUAL.balanceFail) && MANUAL.balanceFail > 0 ? MANUAL.balanceFail : 1;
    const rawBalance = Number.isFinite(balance) ? (balance as number) : 0;
    const stepDt = Number.isFinite(dt) ? clamp(dt, 0, PHYSICS.maxFrameDt) : 0;

    if (!active) {
      this.balanceVel = 0;
      this.time = 0;
      this.wasActive = false;
      const b = clamp(rawBalance, -failAt, failAt);
      return { balance: b, danger: clamp01(Math.abs(b) / failAt), failed: false };
    }

    if (!this.wasActive) {
      // Fresh attempt: false -> true activation edge resets velocity and clock.
      this.balanceVel = 0;
      this.time = 0;
      this.wasActive = true;
    }

    const steerIn = Number.isFinite(steer) ? clamp(steer, -1, 1) : 0;
    const spd = Number.isFinite(speed) ? clamp(speed, 0, MAX_SPEED_INPUT) : 0;
    const nose = kind === 'nose';
    const gravity = MANUAL.balanceGravity * (nose ? MANUAL_NOSE_GRAVITY_SCALE : 1);
    const driftSign = nose ? -1 : 1;
    const noiseGain = SPEED_GAIN_BASE + SPEED_GAIN_PER_MS * Math.min(spd, SPEED_GAIN_CAP);
    const t = this.time;
    const wobble =
      MANUAL_NOISE_MIX * Math.sin(MANUAL_NOISE_W1 * t + MANUAL_NOISE_PHASE) +
      (1 - MANUAL_NOISE_MIX) * Math.sin(MANUAL_NOISE_W2 * t + 2 * MANUAL_NOISE_PHASE + MANUAL_NOISE_PHASE_OFFSET);
    const noise = MANUAL.balanceNoise * noiseGain * driftSign * (MANUAL_NOISE_BIAS + (1 - MANUAL_NOISE_BIAS) * wobble);

    let b = clamp(rawBalance, -failAt, failAt);
    if (stepDt > 0) {
      const accel = b * gravity + steerIn * MANUAL.balanceInput + noise - this.balanceVel * MANUAL.balanceDamping;
      let vel = this.balanceVel + accel * stepDt;
      if (!Number.isFinite(vel)) vel = 0;
      let next = b + vel * stepDt;
      if (!Number.isFinite(next)) {
        next = 0;
        vel = 0;
      }
      this.balanceVel = vel;
      this.time += stepDt;
      if (!Number.isFinite(this.time)) this.time = 0;
      b = clamp(next, -failAt, failAt);
    }

    const danger = clamp01(Math.abs(b) / failAt);
    const failed = Math.abs(b) >= failAt || this.time > MANUAL.maxManualTime;
    return { balance: b, danger, failed };
  }

  /** Clear all hidden state (velocity, internal clock, active edge). */
  reset(): void {
    this.balanceVel = 0;
    this.time = 0;
    this.wasActive = false;
  }

  /** Internal active time in seconds (0 when inactive / after reset). */
  getElapsed(): number {
    return this.time;
  }

  /** Hidden balance velocity (balance units per second); useful for HUD/debug. */
  getVelocity(): number {
    return this.balanceVel;
  }
}
