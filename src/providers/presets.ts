import type { ProviderConfig } from '../shared/types';
import { providerMeta } from './meta';

/** Adds the session header a service asks for, unless there is one already. Everything else stays as it is. */
export function withSession(id: string, config: ProviderConfig): ProviderConfig {
  const name = providerMeta(id)?.sessionHeader;
  const headers = config.headers ?? [];
  if (!name || headers.some((h) => h.name.trim().toLowerCase() === name)) return config;
  return { ...config, headers: [...headers, { name, value: `ses_${crypto.randomUUID()}` }] };
}
