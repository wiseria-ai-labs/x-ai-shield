import type { KV } from './kv';

const KEY = 'dailyStats';

function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const ids = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Per-day counters, deduplicated by post and reset at local midnight. */
export class DailyStats {
  private date: string;
  private scanned = new Set<string>();
  private flagged = new Set<string>();
  private cacheHits = new Set<string>();
  private dirty = false;

  constructor(
    private readonly kv: KV,
    private readonly now: () => number = Date.now,
  ) {
    this.date = localDate(now());
  }

  load(stored: Record<string, unknown>): void {
    const raw = stored[KEY] as Record<string, unknown> | undefined;
    if (!raw || raw.date !== localDate(this.now())) return;
    this.date = raw.date as string;
    this.scanned = ids(raw.scannedIds);
    this.flagged = ids(raw.flaggedIds);
    this.cacheHits = ids(raw.cacheHitIds);
  }

  recordScan(postId: string, isFlagged: boolean): void {
    this.roll();
    this.scanned.add(postId);
    if (isFlagged) this.flagged.add(postId);
    else this.flagged.delete(postId);
    this.dirty = true;
  }

  recordCacheHit(postId: string): void {
    this.roll();
    this.cacheHits.add(postId);
    this.dirty = true;
  }

  counts(): { scanned: number; flagged: number; cacheHits: number } {
    this.roll();
    return { scanned: this.scanned.size, flagged: this.flagged.size, cacheHits: this.cacheHits.size };
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await this.kv.set({
        [KEY]: {
          date: this.date,
          scannedIds: [...this.scanned],
          flaggedIds: [...this.flagged],
          cacheHitIds: [...this.cacheHits],
        },
      });
    } catch (e) {
      this.dirty = true;
      throw e;
    }
  }

  private roll(): void {
    const today = localDate(this.now());
    if (today === this.date) return;
    this.date = today;
    this.scanned.clear();
    this.flagged.clear();
    this.cacheHits.clear();
  }
}
