import { clamp, formatPercent } from '../format';
import { h, setStyle, setText } from '../dom';
import { SCRIBBLE_UNDERLINE, TAPE_REEL_SVG } from '../icons';

/**
 * Branded GRIPTAPE boot overlay: griptape texture, torn tape wordmark and a
 * mini skateboard that rides along the progress strip.
 */
export class LoadingOverlay {
  readonly el: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly track: HTMLElement;
  private readonly skate: HTMLElement;
  private readonly labelEl: HTMLElement;
  private readonly pctEl: HTMLElement;
  private progress = 0;
  private label = 'WAXING THE LEDGES';
  private hideTimer = 0;

  constructor() {
    this.fill = h('div', { class: 'gt-loading__fill', attrs: { 'aria-hidden': 'true' } });
    this.skate = h(
      'div',
      { class: 'gt-loading__mini-skate', attrs: { 'aria-hidden': 'true' } },
      h('span', { class: 'gt-loading__mini-deck' }),
      h('span', { class: 'gt-loading__mini-wheel is-l' }),
      h('span', { class: 'gt-loading__mini-wheel is-r' }),
    );
    this.track = h(
      'div',
      {
        class: 'gt-loading__track',
        testid: 'loading-bar',
        attrs: {
          role: 'progressbar',
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-valuenow': '0',
          'aria-label': 'Loading GRIPTAPE',
        },
      },
      this.fill,
      h('div', { class: 'gt-loading__track-dots', attrs: { 'aria-hidden': 'true' } }),
      this.skate,
    );
    this.labelEl = h('span', { class: 'gt-loading__label', testid: 'loading-label', text: this.label });
    this.pctEl = h('span', { class: 'gt-loading__pct', text: '0%' });

    this.el = h(
      'div',
      {
        class: 'gt-loading',
        testid: 'screen-loading',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Loading GRIPTAPE' },
      },
      h('div', { class: 'gt-loading__bg', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'gt-loading__vhs', attrs: { 'aria-hidden': 'true' } },
        h('span', { class: 'gt-loading__rec' }, h('i'), 'REC'),
        h('span', { text: 'SP' }),
        h('span', { text: 'MARISOL BAY · 6:42 PM' }),
      ),
      h(
        'div',
        { class: 'gt-loading__inner' },
        h(
          'div',
          { class: 'gt-loading__brand' },
          h(
            'div',
            { class: 'gt-loading__tape' },
            h(
              'div',
              { class: 'gt-loading__wordmark', attrs: { role: 'img', 'aria-label': 'GRIPTAPE' } },
              h('span', { text: 'GRIP' }),
              h('span', { class: 'is-accent', text: 'TAPE' }),
            ),
          ),
          h('span', { class: 'gt-loading__sticker', attrs: { 'aria-hidden': 'true' } }, 'LOADING', h('br'), 'THE TAPE'),
          h('span', { class: 'gt-loading__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
        ),
        h('div', { class: 'gt-loading__tag', text: 'FIRST-PERSON SKATEBOARDING · MARISOL BAY' }),
        h(
          'div',
          { class: 'gt-loading__progress' },
          this.track,
          h('div', { class: 'gt-loading__readout' }, this.labelEl, this.pctEl),
        ),
        h(
          'div',
          { class: 'gt-loading__foot' },
          h('span', { class: 'gt-loading__reel', html: TAPE_REEL_SVG, attrs: { 'aria-hidden': 'true' } }),
          h('span', { text: 'GRIPTAPE SKATE CO. · EST. 1998 · TAPE 01 · 100% PROCEDURAL' }),
        ),
      ),
      h('div', { class: 'gt-loading__scanlines', attrs: { 'aria-hidden': 'true' } }),
    );

    this.apply();
  }

  private apply(): void {
    const p = this.progress;
    setStyle(this.fill, 'transform', `scaleX(${p})`);
    setStyle(this.skate, 'left', `${(p * 100).toFixed(2)}%`);
    setStyle(this.skate, '--skate-tilt', `${(-4 + p * 8).toFixed(1)}deg`);
    setText(this.pctEl, formatPercent(p));
    setText(this.labelEl, this.label);
    this.track.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  }

  set(progress: number, label: string): void {
    this.progress = clamp(progress, 0, 1);
    if (typeof label === 'string' && label.trim()) this.label = label.trim();
    this.el.classList.remove('is-hiding');
    if (this.el.hidden) this.el.hidden = false;
    this.apply();
  }

  show(): void {
    if (this.hideTimer) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = 0;
    }
    this.el.classList.remove('is-hiding');
    this.el.hidden = false;
  }

  /** Fade out; resolves via callback after the CSS transition. */
  startHide(done: () => void, delay = 420): void {
    if (this.el.hidden) {
      done();
      return;
    }
    this.el.classList.add('is-hiding');
    if (this.hideTimer) window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = 0;
      this.el.hidden = true;
      this.el.classList.remove('is-hiding');
      done();
    }, delay);
  }

  get isShown(): boolean {
    return !this.el.hidden && !this.el.classList.contains('is-hiding');
  }

  destroy(): void {
    if (this.hideTimer) window.clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    this.el.remove();
  }
}
