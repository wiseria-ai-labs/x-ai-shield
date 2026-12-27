import type { StringKey } from '../shared/i18n';

/** Wire format; each one has a single adapter (see registry.ts). */
export type Protocol = 'openai' | 'anthropic' | 'gemini' | 'hosted';

/**
 * Static provider descriptions. Options, popup and in-page UI render from this
 * list, so a service that speaks a known protocol needs an entry here and
 * nothing else.
 */
export interface ProviderMeta {
  /** Key in Settings.providers, and the `source` of diagnoses. Never rename one: both are stored. */
  id: string;
  protocol: Protocol;
  /** 'custom' entries are the protocols of the one "Custom API" choice, each with a configuration of its own. */
  group: 'preset' | 'custom';
  /** Name in the popup and in the details popover; for presets also in the picker. */
  label: StringKey;
  defaultBaseUrl: string;
  defaultModel: string;
  /** Shown while the field is empty; presets show their default. */
  baseUrlPlaceholder?: string;
  /** 'remote': a key is needed except for loopback servers such as Ollama. */
  apiKey: 'required' | 'remote' | 'optional';
  modelRequired: boolean;
  /** The user may add HTTP headers of their own. */
  customHeaders?: boolean;
  /** Header the service wants to carry a session id; generated when missing (see presets.ts). */
  sessionHeader?: string;
}

const preset = (
  id: string,
  protocol: Protocol,
  label: StringKey,
  defaultBaseUrl: string,
  defaultModel: string,
  extra: Partial<ProviderMeta> = {},
): ProviderMeta => ({
  id, protocol, group: 'preset', label, defaultBaseUrl, defaultModel, apiKey: 'required', modelRequired: true, ...extra,
});

const custom = (id: string, protocol: Protocol, baseUrlPlaceholder: string, extra: Partial<ProviderMeta> = {}): ProviderMeta => ({
  id,
  protocol,
  group: 'custom',
  label: 'provider.customApi',
  defaultBaseUrl: '',
  defaultModel: '',
  baseUrlPlaceholder,
  apiKey: 'remote',
  modelRequired: true,
  customHeaders: true,
  ...extra,
});

export const PROVIDER_META: readonly ProviderMeta[] = [
  preset('opencode_go', 'openai', 'provider.preset.openCodeGo', 'https://opencode.ai/inference/go/openai/v1', 'deepseek-v4.1-flash-fast', {
    customHeaders: true,
    sessionHeader: 'x-opencode-session',
  }),
  preset('openai', 'openai', 'provider.preset.openai', 'https://api.openai.com/v1', 'gpt-4.1-mini'),
  preset('gemini', 'gemini', 'provider.preset.gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'),
  preset('anthropic', 'anthropic', 'provider.preset.anthropic', 'https://api.anthropic.com', 'claude-haiku-4-5'),
  preset('deepseek', 'openai', 'provider.preset.deepseek', 'https://api.deepseek.com/v1', 'deepseek-chat'),
  preset('xai', 'openai', 'provider.preset.xai', 'https://api.x.ai/v1', 'grok-3-mini'),
  preset('openrouter', 'openai', 'provider.preset.openRouter', 'https://openrouter.ai/api/v1', 'deepseek/deepseek-v4.1-flash'),
  // The ids `openai_compatible` and `custom_api` date from v0.1.x; keeping them keeps users' settings.
  custom('openai_compatible', 'openai', 'https://api.example.com/v1'),
  custom('custom_anthropic', 'anthropic', 'https://api.example.com'),
  custom('custom_gemini', 'gemini', 'https://api.example.com/v1beta'),
  custom('custom_api', 'hosted', 'https://your-api.example.com/v1/diagnose', {
    label: 'provider.protocol.hosted',
    apiKey: 'optional',
    modelRequired: false,
  }),
];

export function providerMeta(id: string): ProviderMeta | undefined {
  return PROVIDER_META.find((m) => m.id === id);
}

/** Every model protocol has a model list; the hosted contract has none. */
export const listsModels = (meta: ProviderMeta): boolean => meta.protocol !== 'hosted';
