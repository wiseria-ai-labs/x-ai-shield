import type { KV } from '../src/background/kv';
import type { DiagnosisResult, PostInput, ScanRequest } from '../src/shared/types';

export class MemoryKV implements KV {
  data = new Map<string, string>();
  writes: string[] = [];
  /** Simulates a full disk. */
  failing = false;
  async get(keys: string[] | null): Promise<Record<string, unknown>> {
    const names = keys ?? [...this.data.keys()];
    return Object.fromEntries(names.filter((k) => this.data.has(k)).map((k) => [k, JSON.parse(this.data.get(k)!)]));
  }
  async set(items: Record<string, unknown>): Promise<void> {
    if (this.failing) throw new Error('QUOTA_BYTES quota exceeded');
    for (const [k, v] of Object.entries(items)) {
      this.writes.push(k);
      this.data.set(k, JSON.stringify(v));
    }
  }
  async remove(keys: string[]): Promise<void> {
    if (this.failing) throw new Error('QUOTA_BYTES quota exceeded');
    for (const k of keys) this.data.delete(k);
  }
}

export const LONG = 'This is a perfectly ordinary post with more than enough words to be classified.';

export function post(postId: string, over: Partial<PostInput> = {}): PostInput {
  return { postId, authorHandle: 'alice', text: LONG, isReply: false, hasMedia: false, ...over };
}

export function req(postId: string, over: Partial<PostInput> = {}, flags: Partial<ScanRequest> = {}): ScanRequest {
  return { post: post(postId, over), nativeAiLabel: false, ...flags };
}

export function result(postId: string, score: number): DiagnosisResult {
  return {
    postId,
    score,
    verdict: score >= 65 ? 'ai' : score >= 35 ? 'uncertain' : 'human',
    reason: '模板化对仗',
    signals: score >= 65 ? ['zh_ai_cadence'] : [],
  };
}
