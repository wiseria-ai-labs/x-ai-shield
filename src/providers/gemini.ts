import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider, TunableRequest } from './base';
import { ProviderError } from './errors';
import { parseBody, trimSlash } from './http';
import { parseResults } from './parse';
import { systemPrompt, userPrompt } from './prompt';
import { GEMINI_RESPONSE_SCHEMA } from './schema';

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

/** Least thinking each family allows. The two fields must never be sent together. */
function thinkingConfig(model: string): object | undefined {
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-3.*flash/.test(model)) return { thinkingLevel: 'minimal' };
  return undefined;
}

export class GeminiProvider extends BaseProvider {
  readonly id = 'gemini';
  private readonly request = new TunableRequest([{ name: 'thinking', rejectedBy: /thinking/i }]);

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const model = this.config.model.replace(/^models\//, '');
    const url = `${trimSlash(this.config.baseUrl)}/models/${encodeURIComponent(model)}:generateContent`;
    const thinking = thinkingConfig(model);
    const res = await this.request.post(
      url,
      { 'x-goog-api-key': this.config.apiKey },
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
    return parseResults(text, posts, opts.language);
  }
}
