import type { EscalatedAccount } from '../shared/types';
import type { KV } from './kv';

export const ACCOUNT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ACCOUNT_CAP = 1000;
const KEY = 'accountStats';
/** Comfortably above the largest configurable trigger count (10). */
const MAX_HITS = 20;

interface Hit {
  id: string;
  at: number;
}

/**
 * Distinct AI posts per account within a sliding 30-day window. Escalation is
 * derived from the hits, so it follows changes to the trigger count and lapses by itself.
 */
export class AccountStats {
  /** Insertion order is recency of last hit. */
  private accounts = new Map<string, Hit[]>();
  private dirty = false;

  constructor(
    private readonly kv: KV,
    private readonly now: () => number = Date.now,
    private readonly cap = ACCOUNT_CAP,
  ) {}

  load(stored: Record<string, unknown>): void {
    const raw = stored[KEY];
    const rows = raw && typeof raw === 'object' ? Object.entries(raw as Record<string, { hits?: unknown }>) : [];
    const loaded = rows
      .map(([handle, v]): [string, Hit[]] => [
        handle,
        Array.isArray(v?.hits)
          ? (v.hits as Hit[]).filter((h) => typeof h?.id === 'string' && typeof h?.at === 'number')
          : [],
      ])
      .filter(([, hits]) => this.live(hits).length)
      .sort((a, b) => a[1].at(-1)!.at - b[1].at(-1)!.at);
    this.accounts = new Map(loaded);
  }

  recordHit(handle: string, postId: string): void {
    const hits = this.hits(handle);
    if (hits.some((h) => h.id === postId)) return;
    this.accounts.delete(handle);
    this.accounts.set(handle, [...hits, { id: postId, at: this.now() }].slice(-MAX_HITS));
    for (const oldest of this.accounts.keys()) {
      if (this.accounts.size <= this.cap) break;
      this.accounts.delete(oldest);
    }
    this.dirty = true;
  }

  /** A re-diagnosis cleared this post. */
  removeHit(handle: string, postId: string): void {
    const hits = this.hits(handle);
    const rest = hits.filter((h) => h.id !== postId);
    if (rest.length === hits.length) return;
    if (rest.length) this.accounts.set(handle, rest);
    else this.accounts.delete(handle);
    this.dirty = true;
  }

  isEscalated(handle: string, trigger: number): boolean {
    return this.hits(handle).length >= trigger;
  }

  escalated(trigger: number): EscalatedAccount[] {
    return [...this.accounts]
      .map(([handle, hits]) => ({ handle, hits: this.live(hits).length }))
      .filter((a) => a.hits >= trigger)
      .reverse();
  }

  reset(handle: string): void {
    if (this.accounts.delete(handle)) this.dirty = true;
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await this.kv.set({ [KEY]: Object.fromEntries([...this.accounts].map(([h, hits]) => [h, { hits }])) });
    } catch (e) {
      this.dirty = true;
      throw e;
    }
  }

  private live(hits: Hit[]): Hit[] {
    return hits.filter((h) => this.now() - h.at < ACCOUNT_TTL_MS);
  }

  private hits(handle: string): Hit[] {
    return this.live(this.accounts.get(handle) ?? []);
  }
}
