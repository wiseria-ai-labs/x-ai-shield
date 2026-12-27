import type { ErrorCode } from '../shared/types';

/**
 * Failure of a provider call. Carries only a code and HTTP status: response
 * bodies can echo credentials, so they never travel further than the adapter.
 */
export class ProviderError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.name = 'ProviderError';
  }
}

export function toProviderError(error: unknown): ProviderError {
  return error instanceof ProviderError ? error : new ProviderError('invalidResponse');
}
