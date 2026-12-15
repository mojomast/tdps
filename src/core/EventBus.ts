import type { EventBusLike, GameEvent, GameEventPayload } from '../contracts';

type AnyHandler = (event: GameEvent) => void;

/** Typed, synchronous event bus used for cross-system communication. */
export class EventBus implements EventBusLike {
  private handlers = new Map<string, Set<(event: GameEvent) => void>>();
  private anyHandlers = new Set<AnyHandler>();

  on<K extends GameEvent['type']>(
    type: K,
    handler: (event: Extract<GameEvent, { type: K }>) => void,
  ): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    const h = handler as (event: GameEvent) => void;
    set.add(h);
    return () => set!.delete(h);
  }

  onAny(handler: AnyHandler): () => void {
    this.anyHandlers.add(handler);
    return () => this.anyHandlers.delete(handler);
  }

  emit<K extends GameEvent['type']>(type: K, event?: GameEventPayload<K>): void {
    // The bus owns the discriminant: `type` is always present on delivered events.
    const full = { ...((event ?? {}) as object), type } as GameEvent;
    const set = this.handlers.get(type);
    if (set) {
      for (const h of [...set]) {
        try {
          h(full);
        } catch (err) {
          console.error(`[EventBus] handler for ${type} failed`, err);
        }
      }
    }
    for (const h of [...this.anyHandlers]) {
      try {
        h(full);
      } catch (err) {
        console.error('[EventBus] any-handler failed', err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
    this.anyHandlers.clear();
  }
}
