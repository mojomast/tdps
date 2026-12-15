/**
 * Tiny DOM helpers used by the GRIPTAPE UI (no framework, no dependencies).
 */

export type Child = Node | string | number | null | undefined | false;

export interface DomEventMap {
  click: MouseEvent;
  input: Event;
  change: Event;
  keydown: KeyboardEvent;
  pointerdown: PointerEvent;
  pointermove: PointerEvent;
  pointerup: PointerEvent;
  pointercancel: PointerEvent;
  animationend: AnimationEvent;
}

export interface Attrs {
  class?: string;
  text?: string;
  /** Static, trusted markup only (inline SVG icons). Never pass user/bridge data. */
  html?: string;
  testid?: string;
  id?: string;
  title?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  on?: { [K in keyof DomEventMap]?: (ev: DomEventMap[K]) => void };
  style?: string;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    if (attrs.class) el.className = attrs.class;
    if (attrs.text !== undefined) el.textContent = attrs.text;
    if (attrs.html !== undefined) el.innerHTML = attrs.html;
    if (attrs.testid) el.setAttribute('data-testid', attrs.testid);
    if (attrs.id) el.id = attrs.id;
    if (attrs.title) el.title = attrs.title;
    if (attrs.style) el.setAttribute('style', attrs.style);
    if (attrs.attrs) {
      for (const key of Object.keys(attrs.attrs)) {
        const value = attrs.attrs[key];
        if (value === false || value === null || value === undefined) continue;
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
    if (attrs.on) {
      const handlers = attrs.on;
      for (const key of Object.keys(handlers) as (keyof DomEventMap)[]) {
        const fn = handlers[key];
        if (fn) el.addEventListener(key, fn as EventListener);
      }
    }
  }
  append(el, children);
  return el;
}

export function clear(el: Node): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function setClass(el: Element, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

export function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

export function setStyle(el: HTMLElement, prop: string, value: string): void {
  if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
}

export function setVar(el: HTMLElement, name: string, value: string): void {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
}

export function forceReflow(el: HTMLElement): void {
  // Reading a layout property forces style/layout flush so a re-added CSS
  // animation class restarts reliably.
  void el.offsetWidth;
}

export function focusEl(el: HTMLElement | null | undefined): void {
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
}

function focusKeyOf(el: HTMLElement): string | null {
  return el.getAttribute('data-testid') || el.getAttribute('data-focus-key');
}

export function findByFocusKey(container: ParentNode, key: string): HTMLElement | null {
  if (!key) return null;
  const nodes = container.querySelectorAll<HTMLElement>('[data-testid], [data-focus-key]');
  for (const node of nodes) {
    if (focusKeyOf(node) === key) return node;
  }
  return null;
}

/** Remember which control inside `container` has focus (by testid / focus-key). */
export function captureFocus(container: HTMLElement): string | null {
  const active = document.activeElement as HTMLElement | null;
  if (!active || !container.contains(active)) return null;
  return focusKeyOf(active);
}

/** Restore focus after a re-render. Returns true when focus was re-applied. */
export function restoreFocus(container: HTMLElement, key: string | null): boolean {
  if (!key) return false;
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && container.contains(active) && active.getClientRects().length > 0) {
    return true;
  }
  const node = findByFocusKey(container, key);
  if (!node) return false;
  if (node instanceof HTMLButtonElement && node.disabled) return false;
  if (node.getClientRects().length === 0) return false;
  focusEl(node);
  return true;
}

/** Run a DOM rebuild while preserving keyboard focus on the same testid. */
export function withFocusPreserved<T>(container: HTMLElement, fn: () => T): T {
  const key = captureFocus(container);
  const result = fn();
  if (key) restoreFocus(container, key);
  return result;
}
