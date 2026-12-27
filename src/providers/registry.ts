import type { DiagnosisProvider, ProviderConfig } from '../shared/types';
import { AnthropicProvider } from './anthropic';
import { CustomApiProvider } from './custom';
import { GeminiProvider } from './gemini';
import { providerMeta, type Protocol } from './meta';
import { OpenAICompatibleProvider } from './openai';

const ADAPTERS: Record<Protocol, new (id: string, config: ProviderConfig) => DiagnosisProvider> = {
  openai: OpenAICompatibleProvider,
  anthropic: AnthropicProvider,
  gemini: GeminiProvider,
  hosted: CustomApiProvider,
};

export function createProvider(id: string, config: ProviderConfig): DiagnosisProvider {
  const meta = providerMeta(id);
  if (!meta) throw new Error(`Unknown provider: ${id}`);
  return new ADAPTERS[meta.protocol](id, config);
}
