import type { DiagnosisRecord } from '../shared/types';
import { rubricVerdict } from '../shared/verdict';
import type { KV } from './kv';

export const POST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const POST_CAP = 3000;
const PREFIX = 'pc:';

interface Entry extends Omit<DiagnosisRecord, 'cached'> {
  cachedAt: number;
  lastAccessedAt: number;
}

function isEntry(v: unknown): v is Entry {
  const e = v as Entry | null;
  return (
    !!e &&
    typeof e === 'object' &&
    typeof e.score === 'number' &&
    typeof e.reason === 'string' &&
    typeof e.source === 'string' &&
    Array.isArray(e.signals) &&
    typeof e.cachedAt === 'number' &&
    typeof e.lastAccessedAt === 'number'
  );
}

/**
 * TTL + LRU cache of diagnoses. One storage key per post, so an update writes
 * a few hundred bytes instead of re-serializing the whole cache.
 */
export class PostCache {
  /** Insertion order is recency order: first = least recently used. */
  private entries = new Map<string, Entry>();
  private readonly dirty = new Set<string>();
  /** Storage operations run one at a time, so a slow flush cannot write back what clear() removed. */
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly kv: KV,
    private readonly now: () => number = Date.now,
    private readonly cap = POST_CAP,
    private readonly ttl = POST_TTL_MS,
  ) {}

  load(stored: Record<string, unknown>): void {
    const live: [string, Entry][] = [];
    for (const [key, value] of Object.entries(stored)) {
      if (!key.startsWith(PREFIX)) continue;
      const id = key.slice(PREFIX.length);
      if (isEntry(value) && !this.expired(value)) live.push([id, value]);
      else this.dirty.add(id);
    }
    live.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
    this.entries = new Map(live);
    this.evict();
  }

  get size(): number {
    return this.entries.size;
  }

  get(postId: string): DiagnosisRecord | undefined {
    const entry = this.entries.get(postId);
    if (!entry) return undefined;
    this.entries.delete(postId);
    this.dirty.add(postId);
    if (this.expired(entry)) return undefined;
    entry.lastAccessedAt = this.now();
    this.entries.set(postId, entry);
    const { score, reason, signals, source, model } = entry;
    return { score, verdict: rubricVerdict(score), reason, signals, source, model, cached: true };
  }

  set(postId: string, record: DiagnosisRecord): void {
    const { score, verdict, reason, signals, source, model } = record;
    const at = this.now();
    this.entries.delete(postId);
    this.entries.set(postId, { score, verdict, reason, signals, source, model, cachedAt: at, lastAccessedAt: at });
    this.dirty.add(postId);
    this.evict();
  }

  /** Forgets everything at once; the stored rows follow. */
  clear(): Promise<void> {
    const ids = [...new Set([...this.entries.keys(), ...this.dirty])];
    this.entries.clear();
    this.dirty.clear();
    return this.enqueue(ids, async () => {
      if (ids.length) await this.kv.remove(ids.map((id) => PREFIX + id));
    });
  }

  flush(): Promise<void> {
    return this.enqueue([], () => this.write());
  }

  /** `ids` are marked dirty again if the operation fails, so the next flush settles them. */
  private enqueue(ids: string[], op: () => Promise<void>): Promise<void> {
    const done = this.tail.then(op).catch((e: unknown) => {
      for (const id of ids) this.dirty.add(id);
      throw e;
    });
    this.tail = done.catch(() => undefined);
    return done;
  }

  private async write(): Promise<void> {
    const ids = [...this.dirty];
    const writes: Record<string, unknown> = {};
    const removes: string[] = [];
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (entry) writes[PREFIX + id] = entry;
      else removes.push(PREFIX + id);
    }
    this.dirty.clear();
    try {
      if (removes.length) await this.kv.remove(removes);
      if (Object.keys(writes).length) await this.kv.set(writes);
    } catch (e) {
      for (const id of ids) this.dirty.add(id);
      throw e;
    }
  }

  private expired(entry: Entry): boolean {
    return this.now() - entry.cachedAt >= this.ttl;
  }

  private evict(): void {
    for (const id of this.entries.keys()) {
      if (this.entries.size <= this.cap) break;
      this.entries.delete(id);
      this.dirty.add(id);
    }
  }
}
