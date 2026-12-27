import type { ErrorCode } from '../shared/types';
import { errorDetail } from './detail';
import { ProviderError } from './errors';

export const REQUEST_TIMEOUT_MS = 15_000;

export interface HttpResponse {
  status: number;
  ok: boolean;
  body: string;
  headers: Headers;
  /** Credentials the request carried, which the reply may echo. */
  secrets: string[];
}

export function postJson(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  signal?: AbortSignal,
): Promise<HttpResponse> {
  return request(url, headers, { method: 'POST', body: JSON.stringify(payload) }, signal);
}

export function getJson(url: string, headers: Record<string, string>): Promise<HttpResponse> {
  return request(url, headers, { method: 'GET' });
}

/** Protocol versions and switches, worth reading in an error. Any other header may carry a credential. */
const PUBLIC_HEADERS = new Set(['anthropic-version', 'anthropic-beta', 'anthropic-dangerous-direct-browser-access']);

function secretsOf(url: string, headers: Record<string, string>): string[] {
  const values = Object.entries(headers)
    .filter(([name]) => !PUBLIC_HEADERS.has(name.toLowerCase()))
    .flatMap(([, v]) => [v, v.replace(/^\w+\s+/, '')]); // with and without "Bearer"
  const params = URL.canParse(url) ? [...new URL(url).searchParams] : [];
  return [...values, ...params.filter(([name]) => /key|token|secret|sig|auth/i.test(name)).map(([, v]) => v)];
}

/** Sends JSON with a hard timeout covering headers and body. */
async function request(
  url: string,
  headers: Record<string, string>,
  init: { method: string; body?: string },
  signal?: AbortSignal,
): Promise<HttpResponse> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...headers, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      // Following a redirect could forward the key header to another origin.
      redirect: 'error',
    });
    const body = await res.text();
    return { status: res.status, ok: res.ok, headers: res.headers, body, secrets: secretsOf(url, headers) };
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
  const detail = errorDetail(res.body, res.secrets);
  const fail = (code: ErrorCode, retryAfter?: number) => new ProviderError(code, status, retryAfter, detail);
  if (status === 429) throw fail('rateLimited', retryAfterMs(res));
  // Gemini answers an invalid key with 400 INVALID_ARGUMENT rather than 401.
  if (status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid/i.test(res.body))) {
    throw fail('authFailed');
  }
  if (status === 408 || status === 504) throw fail('timeout');
  if (status >= 500) throw fail('server');
  throw fail('http');
}

export function parseBody(res: HttpResponse): unknown {
  try {
    return JSON.parse(res.body);
  } catch {
    throw new ProviderError('invalidResponse', res.status);
  }
}

/** A base URL without trailing slashes, and its query (e.g. an api-version), which applies to every endpoint. */
export function splitQuery(baseUrl: string): { base: string; query: string } {
  const [, path = '', query = ''] = /^([^?#]*)(\?[^#]*)?/.exec(baseUrl.trim())!;
  return { base: trimSlash(path), query };
}

/** Whether an address names a server only, so that the protocol's usual path has to be added. */
export const isBareHost = (base: string): boolean => /^https?:\/\/[^/]+$/i.test(base);

export function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}
