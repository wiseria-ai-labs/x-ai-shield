import { PROMPT_VERSION } from '../providers/prompt';
import type { DiagnosisRecord } from '../shared/types';
import { rubricVerdict } from '../shared/verdict';
import type { KV } from './kv';

export const POST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const POST_CAP = 3000;
/** Every cache row, whatever its version. v0.1.1 and older wrote `pc:{postId}`. */
const FAMILY = 'pc:';
const PREFIX = `${FAMILY}v${PROMPT_VERSION}:`;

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
 * a few hundred bytes instead of re-serializing the whole cache. The key names
 * the prompt version: rows from another version are never read, only removed.
 */
export class PostCache {
  /** By storage key. Insertion order is recency order: first = least recently used. */
  private entries = new Map<string, Entry>();
  /** Storage keys whose row must be rewritten or, without an entry, removed. */
  private readonly unsaved = new Set<string>();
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
      if (!key.startsWith(FAMILY)) continue;
      if (key.startsWith(PREFIX) && isEntry(value) && !this.expired(value)) live.push([key, value]);
      else this.unsaved.add(key);
    }
    live.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
    this.entries = new Map(live);
    this.evict();
  }

  get dirty(): boolean {
    return this.unsaved.size > 0;
  }

  get size(): number {
    return this.entries.size;
  }

  get(postId: string): DiagnosisRecord | undefined {
    const key = PREFIX + postId;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.unsaved.add(key);
    if (this.expired(entry)) return undefined;
    entry.lastAccessedAt = this.now();
    this.entries.set(key, entry);
    const { score, reason, signals, source, model } = entry;
    return { score, verdict: rubricVerdict(score), reason, signals, source, model, cached: true };
  }

  set(postId: string, record: DiagnosisRecord): void {
    const { score, verdict, reason, signals, source, model } = record;
    const at = this.now();
    const key = PREFIX + postId;
    this.entries.delete(key);
    this.entries.set(key, { score, verdict, reason, signals, source, model, cachedAt: at, lastAccessedAt: at });
    this.unsaved.add(key);
    this.evict();
  }

  /** Forgets everything at once; the stored rows follow. */
  clear(): Promise<void> {
    const keys = [...new Set([...this.entries.keys(), ...this.unsaved])];
    this.entries.clear();
    this.unsaved.clear();
    return this.enqueue(keys, async () => {
      if (keys.length) await this.kv.remove(keys);
    });
  }

  flush(): Promise<void> {
    return this.enqueue([], () => this.write());
  }

  /** `keys` are marked unsaved again if the operation fails, so the next flush settles them. */
  private enqueue(keys: string[], op: () => Promise<void>): Promise<void> {
    const done = this.tail.then(op).catch((e: unknown) => {
      for (const key of keys) this.unsaved.add(key);
      throw e;
    });
    this.tail = done.catch(() => undefined);
    return done;
  }

  private async write(): Promise<void> {
    const keys = [...this.unsaved];
    const writes: Record<string, unknown> = {};
    const removes: string[] = [];
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (entry) writes[key] = entry;
      else removes.push(key);
    }
    this.unsaved.clear();
    try {
      if (removes.length) await this.kv.remove(removes);
      if (Object.keys(writes).length) await this.kv.set(writes);
    } catch (e) {
      for (const key of keys) this.unsaved.add(key);
      throw e;
    }
  }

  private expired(entry: Entry): boolean {
    return this.now() - entry.cachedAt >= this.ttl;
  }

  private evict(): void {
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.cap) break;
      this.entries.delete(key);
      this.unsaved.add(key);
    }
  }
}
