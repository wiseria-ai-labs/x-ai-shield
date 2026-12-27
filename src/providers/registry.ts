import type { DiagnosisProvider, ProviderConfig } from '../shared/types';
import { CustomApiProvider } from './custom';
import { GeminiProvider } from './gemini';
import { OpenAICompatibleProvider } from './openai';

const FACTORIES: Record<string, (config: ProviderConfig) => DiagnosisProvider> = {
  gemini: (c) => new GeminiProvider(c),
  openai_compatible: (c) => new OpenAICompatibleProvider(c),
  custom_api: (c) => new CustomApiProvider(c),
};

export function createProvider(id: string, config: ProviderConfig): DiagnosisProvider {
  const factory = FACTORIES[id];
  if (!factory) throw new Error(`Unknown provider: ${id}`);
  return factory(config);
}
