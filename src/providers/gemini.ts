import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider, TunableRequest } from './base';
import { ProviderError } from './errors';
import { requestHeaders } from './headers';
import { getJson, isBareHost, parseBody, splitQuery } from './http';
import { mergeModels, parseModels } from './models';
import { parseReply } from './parse';
import { systemPrompt, userPrompt } from './prompt';
import { GEMINI_RESPONSE_SCHEMA } from './schema';

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

/** A path below the versioned API root. Accepts that root or a bare host; a query applies to every endpoint. */
export function geminiUrl(baseUrl: string, path: string): string {
  const { base, query } = splitQuery(baseUrl);
  return `${base}${isBareHost(base) ? '/v1beta' : ''}/${path}${query}`;
}

const withoutPrefix = (model: string) => model.replace(/^models\//, '');

/** Least thinking each family allows. The two fields must never be sent together. */
function thinkingConfig(model: string): object | undefined {
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-3.*flash/.test(model)) return { thinkingLevel: 'minimal' };
  return undefined;
}

export class GeminiProvider extends BaseProvider {
  private readonly request = new TunableRequest([{ name: 'thinking', rejectedBy: /thinking/i }]);

  private headers(): Record<string, string> {
    return requestHeaders(this.config, 'x-goog-api-key');
  }

  async listModels(): Promise<string[]> {
    const url = new URL(geminiUrl(this.config.baseUrl, 'models'));
    url.searchParams.set('pageSize', '1000');
    const ids = parseModels(await getJson(url.href, this.headers()));
    // Merged again: a proxy may list a model both with and without the prefix.
    return mergeModels(ids.map(withoutPrefix));
  }

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const model = withoutPrefix(this.config.model);
    const url = geminiUrl(this.config.baseUrl, `models/${encodeURIComponent(model)}:generateContent`);
    const thinking = thinkingConfig(model);
    const res = await this.request.post(
      url,
      this.headers(),
      (use) => ({
        systemInstruction: { parts: [{ text: systemPrompt(opts.language) }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt(posts) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          // Google advises against setting temperature on Gemini 3.x.
          ...(/^gemini-[3-9]/.test(model) ? {} : { temperature: 0.1 }),
          ...(thinking && use('thinking') ? { thinkingConfig: thinking } : {}),
        },
      }),
      opts.signal,
    );
    const body = parseBody(res) as GeminiResponse | null;
    const text = (body?.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('');
    if (!text) throw new ProviderError('invalidResponse');
    return parseReply(text, posts, opts.language);
  }
}
