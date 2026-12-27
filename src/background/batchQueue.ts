export interface BatchQueueOptions<T> {
  /** Processes one batch. Must handle its own errors; a rejection is ignored. */
  run(batch: T[], urgent: boolean): Promise<void>;
  /** Items that trigger an immediate dispatch. */
  batchSize?: number;
  /** Upper bound when a backlog has built up. */
  maxBatch?: number;
  /** Longest an item waits for a batch to fill. */
  waitMs?: number;
  concurrency?: number;
}

/**
 * Groups items into batches with a global concurrency cap. An id that is
 * queued or in flight is never accepted twice.
 */
export class BatchQueue<T extends { postId: string }> {
  private readonly run: (batch: T[], urgent: boolean) => Promise<void>;
  private readonly batchSize: number;
  private readonly maxBatch: number;
  private readonly waitMs: number;
  private readonly concurrency: number;

  private urgent: T[] = [];
  private waiting: T[] = [];
  private readonly inFlight = new Set<string>();
  private active = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The wait window has elapsed: send whatever is there. */
  private due = false;

  constructor(options: BatchQueueOptions<T>) {
    this.run = options.run;
    this.batchSize = options.batchSize ?? 6;
    this.maxBatch = options.maxBatch ?? 8;
    this.waitMs = options.waitMs ?? 400;
    this.concurrency = options.concurrency ?? 2;
  }

  get idle(): boolean {
    return !this.active && !this.urgent.length && !this.waiting.length;
  }

  /** Urgent items go out alone, ahead of everything queued, without waiting to fill a batch. */
  enqueue(item: T, urgent = false): void {
    const id = item.postId;
    if (this.inFlight.has(id) || this.urgent.some((x) => x.postId === id)) return;
    if (urgent) {
      this.waiting = this.waiting.filter((x) => x.postId !== id);
      this.urgent.push(item);
    } else {
      if (this.waiting.some((x) => x.postId === id)) return;
      this.waiting.push(item);
    }
    this.pump();
  }

  /** Remove and return everything not yet dispatched; urgent items only on request. */
  drain(includeUrgent = false): T[] {
    const items = includeUrgent ? [...this.urgent, ...this.waiting] : this.waiting;
    if (includeUrgent) this.urgent = [];
    this.waiting = [];
    this.disarm();
    return items;
  }

  private pump(): void {
    while (this.active < this.concurrency) {
      const batch = this.next();
      if (!batch) break;
      this.dispatch(batch.items, batch.urgent);
    }
    if (!this.waiting.length) this.disarm();
    else if (!this.due && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.due = true;
        this.pump();
      }, this.waitMs);
    }
  }

  private next(): { items: T[]; urgent: boolean } | undefined {
    const first = this.urgent.shift();
    if (first) return { items: [first], urgent: true };
    if (this.waiting.length >= this.batchSize || (this.due && this.waiting.length)) {
      return { items: this.waiting.splice(0, this.maxBatch), urgent: false };
    }
    return undefined;
  }

  private dispatch(batch: T[], urgent: boolean): void {
    this.active++;
    for (const item of batch) this.inFlight.add(item.postId);
    void Promise.resolve()
      .then(() => this.run(batch, urgent))
      .catch(() => undefined)
      .then(() => {
        this.active--;
        for (const item of batch) this.inFlight.delete(item.postId);
        this.pump();
      });
  }

  private disarm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.due = false;
  }
}
