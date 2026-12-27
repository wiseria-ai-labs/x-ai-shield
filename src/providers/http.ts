import { ProviderError } from './errors';

export const REQUEST_TIMEOUT_MS = 15_000;

export interface HttpResponse {
  status: number;
  ok: boolean;
  body: string;
  headers: Headers;
}

/** POST JSON with a hard timeout covering headers and body. */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  signal?: AbortSignal,
): Promise<HttpResponse> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      // Following a redirect could forward the key header to another origin.
      redirect: 'error',
    });
    return { status: res.status, ok: res.ok, headers: res.headers, body: await res.text() };
  } catch {
    throw new ProviderError(controller.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function retryAfterMs(res: HttpResponse): number | undefined {
  const header = res.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  // Gemini reports the delay in the body: {"retryDelay": "17s"}
  const delay = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(res.body);
  return delay ? Number(delay[1]) * 1000 : undefined;
}

export function assertOk(res: HttpResponse): void {
  if (res.ok) return;
  const { status } = res;
  if (status === 429) throw new ProviderError('rateLimited', status, retryAfterMs(res));
  // Gemini answers an invalid key with 400 INVALID_ARGUMENT rather than 401.
  if (status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid/i.test(res.body))) {
    throw new ProviderError('authFailed', status);
  }
  if (status === 408 || status === 504) throw new ProviderError('timeout', status);
  if (status >= 500) throw new ProviderError('server', status);
  throw new ProviderError('http', status);
}

export function parseBody(res: HttpResponse): unknown {
  try {
    return JSON.parse(res.body);
  } catch {
    throw new ProviderError('invalidResponse', res.status);
  }
}

export function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}
