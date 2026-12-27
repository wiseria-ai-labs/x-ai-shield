import type { CustomHeader, ProviderConfig } from '../shared/types';

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Fetch only takes Latin-1; control characters (CR and LF above all) could forge further headers. */
const VALUE = /^[\x20-\x7E\xA0-\xFF]+$/;
/** Content-Type is ours; the others are set or silently dropped by the browser. */
const RESERVED = new Set([
  'accept-charset', 'accept-encoding', 'connection', 'content-length', 'content-type', 'cookie', 'cookie2', 'date',
  'dnt', 'expect', 'host', 'keep-alive', 'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding',
  'upgrade', 'via',
]);
const RESERVED_PREFIX = /^(?:proxy-|sec-|access-control-)/;

export interface HeaderIssue {
  /** Row in the list that was checked. */
  index: number;
  name: string;
  kind: 'name' | 'value' | 'reserved' | 'duplicate';
}

/** Splits an untrusted list into headers that may be sent and what is wrong with the rest. Blank rows are neither. */
export function checkHeaders(raw: unknown): { headers: CustomHeader[]; issues: HeaderIssue[] } {
  const headers: CustomHeader[] = [];
  const issues: HeaderIssue[] = [];
  if (raw === undefined || raw === null) return { headers, issues };
  if (!Array.isArray(raw)) return { headers, issues: [{ index: 0, name: '', kind: 'name' }] };

  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const seen = new Set<string>();
  raw.forEach((row: Partial<Record<keyof CustomHeader, unknown>> | null, index) => {
    const name = text(row?.name);
    const value = text(row?.value);
    if (!name && !value) return;
    const key = name.toLowerCase();
    const kind = !TOKEN.test(name)
      ? 'name'
      : RESERVED.has(key) || RESERVED_PREFIX.test(key)
        ? 'reserved'
        : !VALUE.test(value)
          ? 'value'
          : seen.has(key)
            ? 'duplicate'
            : null;
    if (kind) return void issues.push({ index, name, kind });
    seen.add(key);
    headers.push({ name, value });
  });
  return { headers, issues };
}

const isAuth = (h: CustomHeader) => h.name.toLowerCase() === 'authorization';

export function hasAuthHeader(config: ProviderConfig): boolean {
  return checkHeaders(config.headers).headers.some(isAuth);
}

/** Custom headers plus authentication. The API key, when set, wins over a custom Authorization header. */
export function requestHeaders({ apiKey, headers: raw }: ProviderConfig): Record<string, string> {
  const { headers } = checkHeaders(raw);
  return {
    ...Object.fromEntries(headers.filter((h) => !apiKey || !isAuth(h)).map((h) => [h.name, h.value])),
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}
