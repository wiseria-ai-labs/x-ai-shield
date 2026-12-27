import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider, TunableRequest } from './base';
import { ProviderError } from './errors';
import { parseBody, trimSlash } from './http';
import { parseResults } from './parse';
import { systemPrompt, userPrompt } from './prompt';

interface ChatResponse {
  choices?: { message?: { content?: string | { text?: string }[] | null } }[];
}

/** Accepts a bare host, a versioned base such as ".../v1", or the full endpoint. */
export function chatCompletionsUrl(baseUrl: string): string {
  const base = trimSlash(baseUrl);
  if (/\/chat\/completions$/.test(base)) return base;
  const bareHost = /^https?:\/\/[^/]+$/.test(base);
  return `${base}${bareHost ? '/v1' : ''}/chat/completions`;
}

export class OpenAICompatibleProvider extends BaseProvider {
  readonly id = 'openai_compatible';
  private readonly request = new TunableRequest([
    { name: 'temperature', rejectedBy: /temperature/i },
    { name: 'response_format', rejectedBy: /response_format|json_object|json mode/i },
  ]);

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const { apiKey, baseUrl, model } = this.config;
    const res = await this.request.post(
      chatCompletionsUrl(baseUrl),
      apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      (use) => ({
        model,
        messages: [
          { role: 'system', content: systemPrompt(opts.language) },
          { role: 'user', content: userPrompt(posts) },
        ],
        ...(use('temperature') ? { temperature: 0.1 } : {}),
        ...(use('response_format') ? { response_format: { type: 'json_object' } } : {}),
      }),
      opts.signal,
    );
    const content = (parseBody(res) as ChatResponse | null)?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : content;
    if (!text) throw new ProviderError('invalidResponse');
    return parseResults(text, posts, opts.language);
  }
}
