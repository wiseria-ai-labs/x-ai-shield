import type {
  DiagnoseOptions,
  DiagnosisProvider,
  DiagnosisResult,
  PostInput,
  ProviderConfig,
  ProviderHealthCheckResult,
} from '../shared/types';
import { toProviderError } from './errors';
import { assertOk, postJson, type HttpResponse } from './http';

const PROBE: PostInput = {
  postId: '1',
  authorHandle: 'test',
  text: 'Spent 3 hours debugging a service worker today. Turns out the alarm never fired under 30s.',
  isReply: false,
  hasMedia: false,
};

export abstract class BaseProvider implements DiagnosisProvider {
  abstract readonly id: string;
  constructor(protected readonly config: ProviderConfig) {}

  abstract diagnoseBatch(posts: PostInput[], opts?: DiagnoseOptions): Promise<DiagnosisResult[]>;

  /** Classifies one built-in post, so a pass proves key, model and output format together. */
  async testConnection(): Promise<ProviderHealthCheckResult> {
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const model = this.config.model || undefined;
    try {
      await this.diagnoseBatch([PROBE], { language: 'en' });
      return { ok: true, latencyMs: elapsed(), model };
    } catch (e) {
      const error = toProviderError(e);
      return {
        ok: false,
        latencyMs: elapsed(),
        model,
        errorCode: error.code,
        errorMessage: error.status ? `HTTP ${error.status}` : undefined,
      };
    }
  }
}

/** An optional request parameter that some models reject with HTTP 400. */
export interface Tunable {
  name: string;
  /** Matches the server's complaint about this parameter. */
  rejectedBy: RegExp;
}

/**
 * Sends a request, dropping optional parameters the server complains about.
 * Each one can be dropped once, so this is bounded; drops are remembered.
 */
export class TunableRequest {
  private readonly dropped = new Set<string>();
  constructor(private readonly tunables: Tunable[]) {}

  async post(
    url: string,
    headers: Record<string, string>,
    build: (use: (name: string) => boolean) => unknown,
    signal?: AbortSignal,
  ): Promise<HttpResponse> {
    for (;;) {
      // Judge the reply by what this request carried: a concurrent one may have dropped the parameter since.
      const used = new Set<string>();
      const use = (name: string) => {
        if (this.dropped.has(name)) return false;
        used.add(name);
        return true;
      };
      const res = await postJson(url, headers, build(use), signal);
      const rejected =
        res.status === 400
          ? this.tunables.find((p) => used.has(p.name) && p.rejectedBy.test(res.body))
          : undefined;
      if (!rejected) {
        assertOk(res);
        return res;
      }
      this.dropped.add(rejected.name);
    }
  }
}
