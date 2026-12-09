/** A small sequential sender for split IC messages. */
export class ICQueue<T> {
  /** `delayAfter` belongs to the queue item just sent, not to unrelated sends. */
  private items: { item: T; delayAfter: number }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly send: (item: T) => void) {}

  /**
   * Adds one message batch. The first item goes immediately when idle; only
   * items inside the same batch are spaced. A later ordinary message starts
   * immediately once the queue is empty.
   */
  enqueue(items: readonly T[], delayMs: number) {
    if (!items.length) return;
    const delay = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    items.forEach((item, index) => {
      this.items.push({ item, delayAfter: index < items.length - 1 ? delay : 0 });
    });
    this.pump(true);
  }

  get pending(): number {
    return this.items.length;
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.items = [];
  }

  private pump(propagateErrors: boolean) {
    if (this.timer || !this.items.length) return;
    const entry = this.items.shift()!;
    try {
      this.send(entry.item);
    } catch (error) {
      this.clear();
      if (propagateErrors) throw error;
      console.error("Could not send queued IC message", error);
      return;
    }
    if (this.items.length) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.pump(false);
      }, entry.delayAfter);
    }
  }
}
