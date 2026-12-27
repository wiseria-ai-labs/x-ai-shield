import type { ProviderConfig, Settings } from '../shared/types';
import { PROVIDER_META, providerMeta } from './meta';

/** Adds the session header a service asks for, unless there is one already. Everything else stays as it is. */
export function withSession(id: string, config: ProviderConfig): ProviderConfig {
  const name = providerMeta(id)?.sessionHeader;
  const headers = config.headers ?? [];
  if (!name || headers.some((h) => h.name.trim().toLowerCase() === name)) return config;
  return { ...config, headers: [...headers, { name, value: `ses_${crypto.randomUUID()}` }] };
}

/**
 * Every configuration as the form should open with it. Only one that was never
 * saved gets a session: in a saved one, a missing header was removed on purpose.
 */
export function openingDrafts({ activeProvider, providers }: Settings): Settings['providers'] {
  const drafts = structuredClone(providers);
  for (const { id, defaultBaseUrl, defaultModel } of PROVIDER_META) {
    const { baseUrl, apiKey, model, headers } = drafts[id]!;
    const untouched = baseUrl === defaultBaseUrl && model === defaultModel && !apiKey && !headers?.length;
    if (untouched && id !== activeProvider) drafts[id] = withSession(id, drafts[id]!);
  }
  return drafts;
}
