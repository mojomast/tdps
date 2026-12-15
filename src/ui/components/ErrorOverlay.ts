import { focusEl, h, setHidden, setText } from '../dom';
import { SCRIBBLE_UNDERLINE } from '../icons';

/** Fatal / readable error panel with reload + dismiss. */
export class ErrorOverlay {
  readonly el: HTMLElement;
  private readonly messageEl: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly detailWrap: HTMLElement;
  private readonly dismissBtn: HTMLButtonElement;
  private readonly reloadBtn: HTMLButtonElement;
  private readonly onKeyDown: (ev: KeyboardEvent) => void;

  constructor(private readonly onVisibilityChange: (visible: boolean) => void) {
    this.messageEl = h('p', { class: 'gt-error__message', testid: 'error-message' });
    this.detailEl = h('pre', { class: 'gt-error__detail', testid: 'error-detail' });
    this.detailWrap = h(
      'div',
      { class: 'gt-error__detail-wrap' },
      h('span', { class: 'gt-error__detail-label', text: 'TECHNICAL DETAIL' }),
      this.detailEl,
    );
    this.dismissBtn = h('button', {
      class: 'gt-btn gt-btn--paper',
      testid: 'btn-error-dismiss',
      attrs: { type: 'button' },
      on: { click: () => this.hide() },
    }, 'DISMISS');
    this.reloadBtn = h('button', {
      class: 'gt-btn gt-btn--primary',
      testid: 'btn-error-reload',
      attrs: { type: 'button' },
      on: { click: () => window.location.reload() },
    }, 'RELOAD PAGE');

    this.el = h(
      'div',
      {
        class: 'gt-error',
        testid: 'error-panel',
        attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'gt-error-title', 'aria-describedby': 'gt-error-msg' },
      },
      h(
        'div',
        { class: 'gt-error__panel' },
        h('span', { class: 'gt-error__tape', attrs: { 'aria-hidden': 'true' } }, 'SYSTEM BAIL'),
        h(
          'div',
          { class: 'gt-error__inner' },
          h('span', { class: 'gt-kicker gt-error__kicker', text: 'GRIPTAPE SKATE CO. · EMERGENCY REPAIR' }),
          h('h2', { class: 'gt-error__title', id: 'gt-error-title', text: 'THE TAPE SNAGGED.' }),
          h('span', { class: 'gt-error__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          h('p', { class: 'gt-error__lead', text: 'Something broke while rolling. Your save and settings are safe on this device.' }),
          this.messageEl,
          this.detailWrap,
          h('p', { class: 'gt-error__hint', text: 'Try reloading the page. If it keeps happening, open the browser console for the full stack trace.' }),
          h('div', { class: 'gt-error__actions' }, this.dismissBtn, this.reloadBtn),
        ),
      ),
    );
    this.el.hidden = true;
    this.messageEl.id = 'gt-error-msg';

    this.onKeyDown = (ev: KeyboardEvent) => {
      if (this.el.hidden) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.hide();
      }
    };
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  show(message: string, detail?: string): void {
    setText(this.messageEl, message || 'An unexpected error occurred.');
    const hasDetail = typeof detail === 'string' && detail.trim().length > 0;
    setText(this.detailEl, hasDetail ? detail!.trim() : '');
    setHidden(this.detailWrap, !hasDetail);
    setHidden(this.el, false);
    this.onVisibilityChange(true);
    focusEl(this.reloadBtn);
  }

  hide(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.onVisibilityChange(false);
  }

  get isVisible(): boolean {
    return !this.el.hidden;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.el.remove();
  }
}
