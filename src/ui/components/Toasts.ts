import { clamp } from '../format';
import { h } from '../dom';
import { ICONS } from '../icons';

export type ToastTone = 'info' | 'success' | 'warning';

interface ActiveToast {
  el: HTMLElement;
  expiry: number;
  leave: number;
  text: string;
}

const MAX_TOASTS = 3;

/** Stack of branded toasts (top-centre), usable from any screen. */
export class Toasts {
  readonly el: HTMLElement;
  private readonly items: ActiveToast[] = [];

  constructor() {
    this.el = h('div', {
      class: 'gt-toasts',
      attrs: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'false' },
    });
  }

  private beginLeave(item: ActiveToast): void {
    if (item.el.classList.contains('is-leaving')) return;
    item.el.classList.add('is-leaving');
    item.leave = window.setTimeout(() => this.remove(item), 280);
  }

  private remove(item: ActiveToast): void {
    window.clearTimeout(item.expiry);
    window.clearTimeout(item.leave);
    const idx = this.items.indexOf(item);
    if (idx >= 0) this.items.splice(idx, 1);
    item.el.remove();
  }

  /**
   * `duration`: Game passes seconds (e.g. 2.8, 4.5); callers may also pass
   * milliseconds (default 2600). Values under 60 are treated as seconds.
   */
  toast(text: string, tone: ToastTone = 'info', duration = 2600): void {
    const clean = String(text ?? '').trim();
    if (!clean) return;
    const raw = Number.isFinite(duration) && duration > 0 ? duration : 2600;
    const ms = clamp(raw < 60 ? raw * 1000 : raw, 700, 12000);

    // Collapse duplicates: refresh the timer instead of stacking equal text.
    const existing = this.items.find((t) => t.text === clean && !t.el.classList.contains('is-leaving'));
    if (existing) {
      window.clearTimeout(existing.expiry);
      window.clearTimeout(existing.leave);
      existing.expiry = window.setTimeout(() => this.beginLeave(existing), ms);
      return;
    }

    const icon = tone === 'success' ? ICONS.check : tone === 'warning' ? ICONS.warning : ICONS.info;
    const el = h(
      'div',
      { class: `gt-toast gt-toast--${tone}`, attrs: { 'data-tone': tone } },
      h('span', { class: 'gt-toast__icon', html: icon, attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'gt-toast__text', text: clean }),
    );

    const item: ActiveToast = { el, expiry: 0, leave: 0, text: clean };
    while (this.items.length >= MAX_TOASTS) {
      const oldest = this.items[0];
      if (oldest) this.remove(oldest);
    }

    this.items.push(item);
    this.el.appendChild(el);
    item.expiry = window.setTimeout(() => this.beginLeave(item), ms);
  }

  clear(): void {
    for (const item of [...this.items]) this.remove(item);
  }

  destroy(): void {
    this.clear();
    this.el.remove();
  }
}
