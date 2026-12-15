import type { ReplayHudState, UiBridge } from '../../contracts';
import { clamp, formatCameraMode, formatSpeedMultiplier, formatTimePrecise } from '../format';
import { h, setAttr, setClass, setHidden, setStyle, setText } from '../dom';
import { ICONS } from '../icons';

/**
 * VHS / tape-deck replay controls. The overlay only renders state and forwards
 * user intent to `UiBridge`; Game keeps owning replay simulation + hotkeys.
 */
export class ReplayOverlay {
  readonly el: HTMLElement;
  private readonly timeCur: HTMLElement;
  private readonly timeDur: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly thumb: HTMLElement;
  private readonly scrub: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly toggleLabel: HTMLElement;
  private readonly speedVal: HTMLElement;
  private readonly camVal: HTMLElement;
  private readonly modeBadge: HTMLElement;
  private readonly speedBadge: HTMLElement;
  private readonly recLabel: HTMLElement;

  private active = false;
  private dragging = false;
  private optimisticFrac: number | null = null;
  private currentFrac = 0;
  private isPlaying = false;
  private duration = 0;
  private hideTimer = 0;

  constructor(private readonly bridge: UiBridge) {
    this.timeCur = h('span', { class: 'replay-ov__cur', text: '0:00.0' });
    this.timeDur = h('span', { class: 'replay-ov__dur', text: '0:00.0' });
    this.fill = h('div', { class: 'replay-fill', attrs: { 'aria-hidden': 'true' } });
    this.thumb = h('div', { class: 'replay-thumb', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'));
    this.scrub = h(
      'div',
      {
        class: 'replay-ov__scrub',
        testid: 'replay-timeline',
        attrs: {
          role: 'slider',
          tabindex: '0',
          'aria-label': 'Replay timeline (drag or use arrow keys to scrub)',
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-valuenow': '0',
        },
      },
      h(
        'div',
        { class: 'replay-track' },
        h('div', { class: 'replay-track__ticks', attrs: { 'aria-hidden': 'true' } }),
        this.fill,
        this.thumb,
      ),
    );

    const mkBtn = (
      testid: string,
      cls: string,
      label: string,
      iconHtml: string,
      onClick: () => void,
    ): HTMLButtonElement =>
      h(
        'button',
        { class: `gt-btn gt-btn--sm ${cls}`, testid, attrs: { type: 'button' }, on: { click: onClick } },
        h('span', { class: 'gt-btn__icon', html: iconHtml, attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'gt-btn__label', text: label }),
      );

    const playIcon = `<span class="replay-ico replay-ico--play">${ICONS.play}</span><span class="replay-ico replay-ico--pause">${ICONS.pause}</span>`;
    this.toggleBtn = mkBtn('replay-toggle', 'gt-btn--primary replay-ov__toggle', 'PLAY', playIcon, () => {
      this.bridge.replayToggle();
    });
    this.toggleLabel = this.toggleBtn.querySelector('.gt-btn__label') as HTMLElement;

    const restartBtn = mkBtn('replay-restart', 'gt-btn--paper', 'RESTART', ICONS.restart, () => this.bridge.replayRestart());

    this.speedVal = h('b', { class: 'gt-btn__val', text: '1×' });
    const speedBtn = h(
      'button',
      {
        class: 'gt-btn gt-btn--sm gt-btn--paper replay-ov__opt',
        testid: 'replay-speed',
        title: 'Cycle replay speed',
        attrs: { type: 'button' },
        on: { click: () => this.bridge.replaySpeed() },
      },
      h('span', { class: 'gt-btn__icon', html: ICONS.speed, attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'gt-btn__label', text: 'SPEED' }),
      this.speedVal,
    );

    this.camVal = h('b', { class: 'gt-btn__val', text: 'FOLLOW' });
    const camBtn = h(
      'button',
      {
        class: 'gt-btn gt-btn--sm gt-btn--paper replay-ov__opt',
        testid: 'replay-camera',
        title: 'Cycle replay camera: follow / orbit / free',
        attrs: { type: 'button' },
        on: { click: () => this.bridge.replayCamera() },
      },
      h('span', { class: 'gt-btn__icon', html: ICONS.camera, attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'gt-btn__label', text: 'CAM' }),
      this.camVal,
    );

    const exitBtn = mkBtn('replay-exit', 'gt-btn--coral replay-ov__exit', 'EXIT', ICONS.close, () => this.bridge.replayExit());

    this.modeBadge = h('span', { class: 'replay-ov__badge', text: 'FOLLOW CAM' });
    this.speedBadge = h('span', { class: 'replay-ov__badge', text: '1×' });
    this.recLabel = h('span', { class: 'replay-ov__rec', text: 'PLAY ▶' });

    this.el = h(
      'div',
      {
        class: 'replay-ov',
        testid: 'replay-overlay',
        attrs: { role: 'region', 'aria-label': 'Replay controls', 'data-playing': 'false', 'data-selected': 'false' },
      },
      h('div', { class: 'replay-ov__grip', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'replay-ov__head' },
        h(
          'div',
          { class: 'replay-ov__brand' },
          h('span', { class: 'replay-ov__stamp', text: 'REPLAY' }),
          h('span', { class: 'replay-ov__recwrap' }, h('i', { class: 'replay-ov__dot', attrs: { 'aria-hidden': 'true' } }), this.recLabel),
        ),
        h('div', { class: 'replay-ov__chips' }, this.modeBadge, this.speedBadge),
        h('div', { class: 'replay-ov__time', testid: 'replay-time' }, this.timeCur, h('span', { class: 'replay-ov__sep', text: '/' }), this.timeDur),
      ),
      this.scrub,
      h(
        'div',
        { class: 'replay-ov__controls' },
        this.toggleBtn,
        restartBtn,
        speedBtn,
        camBtn,
        h('span', { class: 'replay-ov__hint', text: 'SPACE PLAY · R RESTART · ←/→ 2s · B SPEED · 1/2/3 CAM · V EXIT' }),
        exitBtn,
      ),
    );
    this.el.hidden = true;

    // --- Scrubber interaction ------------------------------------------------
    this.scrub.addEventListener('pointerdown', (ev) => {
      if (!this.active) return;
      ev.preventDefault();
      this.dragging = true;
      this.el.classList.add('is-dragging');
      try {
        this.scrub.setPointerCapture(ev.pointerId);
      } catch {
        /* pointer capture optional */
      }
      this.seekToClientX(ev.clientX);
    });
    this.scrub.addEventListener('pointermove', (ev) => {
      if (!this.dragging) return;
      this.seekToClientX(ev.clientX);
    });
    const endDrag = (ev: PointerEvent): void => {
      if (!this.dragging) return;
      this.dragging = false;
      this.el.classList.remove('is-dragging');
      try {
        this.scrub.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      this.optimisticFrac = null;
    };
    this.scrub.addEventListener('pointerup', endDrag);
    this.scrub.addEventListener('pointercancel', endDrag);
    this.scrub.addEventListener('keydown', (ev) => {
      if (!this.active) return;
      let next: number | null = null;
      const base = this.optimisticFrac ?? this.currentFrac;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = base - 0.02;
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = base + 0.02;
      else if (ev.key === 'Home') next = 0;
      else if (ev.key === 'End') next = 1;
      if (next === null) return;
      ev.preventDefault();
      ev.stopPropagation();
      const frac = clamp(next, 0, 1);
      this.applyFraction(frac, frac * this.duration);
      this.bridge.replaySeek(frac);
    });

  }

  private applyFraction(frac: number, time: number): void {
    const f = clamp(frac, 0, 1);
    setStyle(this.fill, 'transform', `scaleX(${f.toFixed(4)})`);
    setStyle(this.thumb, 'left', `${(f * 100).toFixed(2)}%`);
    setAttr(this.scrub, 'aria-valuenow', String(Math.round(f * 100)));
    setAttr(this.scrub, 'aria-valuetext', `${formatTimePrecise(time)} of ${formatTimePrecise(this.duration)}`);
  }

  private seekToClientX(clientX: number): void {
    const rect = this.scrub.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = clamp((clientX - rect.left) / rect.width, 0, 1);
    this.optimisticFrac = frac;
    this.applyFraction(frac, frac * this.duration);
    this.bridge.replaySeek(frac);
  }

  /** Update from HUD state. Returns true while the replay overlay is active. */
  update(state: ReplayHudState | null): boolean {
    const active = !!(state && state.active);
    if (!active) {
      if (this.active || !this.el.hidden) this.hide();
      return false;
    }
    if (this.hideTimer) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = 0;
    }
    this.active = true;
    setHidden(this.el, false);
    const s = state as ReplayHudState;

    const dur = Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 0;
    const time = clamp(Number.isFinite(s.time) ? s.time : 0, 0, dur || 0);
    this.duration = dur;
    this.currentFrac = dur > 0 ? clamp(time / dur, 0, 1) : 0;
    const frac = this.dragging && this.optimisticFrac !== null ? this.optimisticFrac : this.currentFrac;
    if (!this.dragging) {
      this.applyFraction(frac, time);
      setText(this.timeCur, formatTimePrecise(time));
    }
    setText(this.timeDur, formatTimePrecise(dur));

    // Play / pause state
    this.isPlaying = !!s.playing;
    setClass(this.el, 'is-playing', this.isPlaying);
    setText(this.toggleLabel, this.isPlaying ? 'PAUSE' : 'PLAY');
    setText(this.recLabel, this.isPlaying ? 'PLAY ▶' : 'PAUSE ❚❚');
    setAttr(this.el, 'data-playing', String(this.isPlaying));
    setAttr(this.el, 'data-selected', String(!!s.selected));
    setAttr(this.toggleBtn, 'aria-label', this.isPlaying ? 'Pause replay' : 'Play replay');

    // Speed / camera labels
    const speedTxt = formatSpeedMultiplier(s.speed);
    setText(this.speedVal, speedTxt);
    setText(this.speedBadge, `SPEED ${speedTxt}`);
    const camTxt = formatCameraMode(s.cameraMode);
    setText(this.camVal, camTxt);
    setText(this.modeBadge, `${camTxt} CAM`);
    return true;
  }

  private hide(): void {
    this.active = false;
    this.dragging = false;
    this.optimisticFrac = null;
    this.el.classList.remove('is-dragging');
    setHidden(this.el, true);
    const active = document.activeElement as HTMLElement | null;
    if (active && this.el.contains(active)) active.blur();
  }

  get isActive(): boolean {
    return this.active;
  }

  destroy(): void {
    if (this.hideTimer) window.clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    this.el.remove();
  }
}
