import { ProviderError, toProviderError } from '../providers/errors';

const RATE_LIMIT_DELAYS_MS = [2000, 5000];
/** A longer server-requested wait is handled by the cooldown, not by holding a slot. */
const MAX_INLINE_WAIT_MS = 15_000;
const TRANSIENT = new Set(['timeout', 'network', 'server', 'invalidResponse']);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Bounded retries: 429 at most twice (honouring Retry-After), transient
 * failures once, anything else (bad key, bad request) never. `stop` is asked
 * after each wait, so a retry nobody wants any more is not sent.
 */
export async function withRetry<T>(
  call: () => Promise<T>,
  wait: (ms: number) => Promise<void> = sleep,
  stop: () => boolean = () => false,
): Promise<T> {
  let rateLimited = 0;
  let transient = 0;
  for (;;) {
    try {
      return await call();
    } catch (e) {
      const error: ProviderError = toProviderError(e);
      if (error.code === 'rateLimited' && rateLimited < RATE_LIMIT_DELAYS_MS.length) {
        const delay = error.retryAfterMs ?? RATE_LIMIT_DELAYS_MS[rateLimited]!;
        if (delay > MAX_INLINE_WAIT_MS) throw error;
        rateLimited++;
        await wait(delay);
      } else if (TRANSIENT.has(error.code) && transient < 1) {
        transient++;
        await wait(500);
      } else {
        throw error;
      }
      if (stop()) throw error;
    }
  }
}
