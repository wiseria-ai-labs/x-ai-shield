import type { ErrorCode } from '../shared/types';

/**
 * Failure of a provider call. `detail` is what the server said, already
 * sanitized (see detail.ts); raw response bodies can echo credentials and
 * never travel further than the adapter.
 */
export class ProviderError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status?: number,
    readonly retryAfterMs?: number,
    readonly detail?: string,
  ) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.name = 'ProviderError';
  }

  /** For display next to the error text, e.g. "HTTP 402 · Insufficient balance". */
  get summary(): string | undefined {
    return [this.status && `HTTP ${this.status}`, this.detail].filter(Boolean).join(' · ') || undefined;
  }
}

export function toProviderError(error: unknown): ProviderError {
  return error instanceof ProviderError ? error : new ProviderError('invalidResponse');
}
