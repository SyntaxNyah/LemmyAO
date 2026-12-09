/** A small sequential sender for split IC messages. */
export class ICQueue<T> {
  private items: T[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private delayMs = 0;

  constructor(private readonly send: (item: T) => void) {}

  /** Adds a batch and sends the first item immediately when idle. */
  enqueue(items: readonly T[], delayMs: number) {
    if (!items.length) return;
    this.delayMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    this.items.push(...items);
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
    const item = this.items.shift()!;
    try {
      this.send(item);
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
      }, this.delayMs);
    }
  }
}
