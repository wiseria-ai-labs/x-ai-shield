import type { StringKey } from '../shared/i18n';

/**
 * Static provider descriptions. Options, popup and in-page UI render from this
 * list, so a new provider needs an entry here plus a factory in registry.ts.
 */
export interface ProviderMeta {
  id: string;
  /** Name in the provider selector. */
  label: StringKey;
  /** Name in the in-page details popover. */
  sourceLabel: StringKey;
  defaultBaseUrl: string;
  defaultModel: string;
  baseUrlPlaceholder?: StringKey;
  modelPlaceholder?: StringKey;
  /** 'remote': a key is needed except for loopback servers such as Ollama. */
  apiKey: 'required' | 'remote' | 'optional';
  modelRequired: boolean;
  /** The user may add HTTP headers of their own. */
  customHeaders?: boolean;
  /** The service can list its models. */
  listsModels?: boolean;
}

export const PROVIDER_META: readonly ProviderMeta[] = [
  {
    id: 'gemini',
    label: 'provider.gemini',
    sourceLabel: 'popover.source.gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    apiKey: 'required',
    modelRequired: true,
    listsModels: true,
  },
  {
    id: 'openai_compatible',
    label: 'provider.openaiCompatible',
    sourceLabel: 'popover.source.openaiCompatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'deepseek-v4.1-flash-fast',
    modelPlaceholder: 'provider.modelPlaceholder.openai',
    apiKey: 'remote',
    modelRequired: true,
    customHeaders: true,
    listsModels: true,
  },
  {
    id: 'custom_api',
    label: 'provider.customApi',
    sourceLabel: 'popover.source.customApi',
    defaultBaseUrl: '',
    defaultModel: '',
    baseUrlPlaceholder: 'provider.baseUrlPlaceholder.custom',
    modelPlaceholder: 'provider.modelPlaceholder.custom',
    apiKey: 'optional',
    modelRequired: false,
  },
];

export function providerMeta(id: string): ProviderMeta | undefined {
  return PROVIDER_META.find((m) => m.id === id);
}
