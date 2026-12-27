import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider, TunableRequest } from './base';
import { errorDetail, sanitizeDetail } from './detail';
import { ProviderError } from './errors';
import { requestHeaders } from './headers';
import { getJson, parseBody, splitQuery } from './http';
import { mergeModels, parseModelsPage } from './models';
import { parseReply } from './parse';
import { systemPrompt, userPrompt } from './prompt';

const FIXED_HEADERS = {
  'anthropic-version': '2023-06-01',
  // Chrome marks extension requests with an Origin, which the API otherwise refuses as a browser's.
  'anthropic-dangerous-direct-browser-access': 'true',
};
/** Room for a full batch plus the thinking that newer models always do. */
const MAX_TOKENS = 8192;
const MAX_PAGES = 5;

interface MessagesResponse {
  error?: unknown;
  content?: ({ type?: string; text?: string } | null)[];
  stop_reason?: string;
  stop_details?: { explanation?: unknown } | null;
}

interface ModelsPage {
  has_more?: unknown;
  last_id?: unknown;
}

/** An endpoint next to /v1/messages. Accepts an API root, with or without its version, or the full endpoint. */
export function anthropicUrl(baseUrl: string, endpoint: 'messages' | 'models'): string {
  const { base, query } = splitQuery(baseUrl);
  const root = base.replace(/\/messages$/, '');
  const versioned = root !== base || /\/v\d+$/.test(root);
  return `${root}${versioned ? '' : '/v1'}/${endpoint}${query}`;
}

/** Claude 4.7 and later reject a temperature; most of them always think, which effort keeps short. */
const isThinker = (model: string) =>
  /claude/.test(model) && !/claude-(?:3|[a-z]+-4(?:[-.][0-6](?!\d)|-\d{8}|$))/.test(model);

export class AnthropicProvider extends BaseProvider {
  private readonly request = new TunableRequest([
    { name: 'temperature', rejectedBy: /temperature/i },
    { name: 'effort', rejectedBy: /effort|output_config/i },
  ]);

  private headers(): Record<string, string> {
    return requestHeaders(this.config, 'x-api-key', FIXED_HEADERS);
  }

  async listModels(): Promise<string[]> {
    let ids: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(anthropicUrl(this.config.baseUrl, 'models'));
      url.searchParams.set('limit', '1000');
      if (after) url.searchParams.set('after_id', after);
      const { ids: found, body } = parseModelsPage(await getJson(url.href, this.headers()));
      const merged = mergeModels(ids, found);
      const { has_more, last_id } = body as ModelsPage;
      // A proxy that ignores the cursor would answer with the same page forever.
      const progress = merged.length > ids.length;
      ids = merged;
      if (has_more !== true || typeof last_id !== 'string' || !last_id || !progress) break;
      after = last_id;
    }
    return ids;
  }

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const { baseUrl, model } = this.config;
    const res = await this.request.post(
      anthropicUrl(baseUrl, 'messages'),
      this.headers(),
      (use) => ({
        model,
        max_tokens: MAX_TOKENS,
        system: systemPrompt(opts.language),
        messages: [{ role: 'user', content: userPrompt(posts) }],
        ...(isThinker(model)
          ? use('effort') && { output_config: { effort: 'low' } }
          : use('temperature') && { temperature: 0.1 }),
      }),
      opts.signal,
    );
    const body = parseBody(res) as MessagesResponse | null;
    const text = (Array.isArray(body?.content) ? body.content : [])
      .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .join('');
    // A refusal can come after some text, which is then not an answer.
    if (text && body?.stop_reason !== 'refusal') {
      try {
        return parseReply(text, posts, opts.language);
      } catch {
        // Explained below: an answer cut short by max_tokens is the usual cause.
      }
    }
    const why = body?.stop_details?.explanation || (body?.stop_reason && `stop_reason: ${body.stop_reason}`);
    const detail = body?.error
      ? errorDetail(res.body, res.secrets) // Routers report upstream failures with HTTP 200.
      : sanitizeDetail(typeof why === 'string' ? why : '', res.secrets);
    throw new ProviderError('invalidResponse', undefined, undefined, detail);
  }
}
