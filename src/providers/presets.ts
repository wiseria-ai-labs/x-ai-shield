import type { ProviderConfig } from '../shared/types';

const SESSION_HEADER = 'x-opencode-session';

/** Fills in the OpenCode Go subscription endpoint. Keeps the API key and unrelated headers. */
export function applyOpenCodeGo(config: ProviderConfig): ProviderConfig {
  const others = (config.headers ?? []).filter((h) => h.name.trim().toLowerCase() !== SESSION_HEADER);
  return {
    ...config,
    baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
    model: 'deepseek-v4.1-flash-fast',
    headers: [...others, { name: SESSION_HEADER, value: `ses_${crypto.randomUUID()}` }],
  };
}
