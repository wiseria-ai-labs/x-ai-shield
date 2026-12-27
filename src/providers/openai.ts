import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider, TunableRequest } from './base';
import { errorDetail, sanitizeDetail } from './detail';
import { ProviderError } from './errors';
import { getJson, parseBody, trimSlash } from './http';
import { requestHeaders } from './headers';
import { parseModels } from './models';
import { parseReply } from './parse';
import { systemPrompt, userPrompt } from './prompt';

type Content = string | (string | { type?: string; text?: string } | null)[] | null;

interface ChatResponse {
  error?: unknown;
  choices?: {
    finish_reason?: string;
    message?: { content?: Content; refusal?: unknown; reasoning_content?: unknown; reasoning?: unknown };
  }[];
}

/** The API root, and the query (e.g. an api-version), which applies to every endpoint. */
function splitBaseUrl(baseUrl: string): { base: string; query: string } {
  const [, path = '', query = ''] = /^([^?#]*)(\?[^#]*)?/.exec(baseUrl.trim())!;
  const base = trimSlash(path);
  const root = base.replace(/\/chat\/completions$/, '');
  if (root !== base) return { base: root, query };
  const bareHost = /^https?:\/\/[^/]+$/.test(base);
  return { base: `${base}${bareHost ? '/v1' : ''}`, query };
}

/** Accepts a bare host, a versioned base such as ".../v1", or the full endpoint. */
export function chatCompletionsUrl(baseUrl: string): string {
  const { base, query } = splitBaseUrl(baseUrl);
  return `${base}/chat/completions${query}`;
}

/** The model list next to the chat endpoint, from the same inputs. */
export function modelsUrl(baseUrl: string): string {
  const { base, query } = splitBaseUrl(baseUrl);
  return `${base}/models${query}`;
}

function contentText(content: Content | undefined): string {
  const text = Array.isArray(content)
    ? content
        .map((p) => (typeof p === 'string' ? p : p && !/reasoning|thinking/.test(p.type ?? '') ? (p.text ?? '') : ''))
        .join('')
    : content;
  // Some servers leave the chain of thought, which may contain draft JSON, in front of the answer.
  return typeof text === 'string' ? text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim() : '';
}

export class OpenAICompatibleProvider extends BaseProvider {
  readonly id = 'openai_compatible';
  private readonly request = new TunableRequest([
    { name: 'temperature', rejectedBy: /temperature/i },
    { name: 'response_format', rejectedBy: /response_format|json_object|json mode/i },
  ]);

  async listModels(): Promise<string[]> {
    return parseModels(await getJson(modelsUrl(this.config.baseUrl), requestHeaders(this.config)));
  }

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const { baseUrl, model } = this.config;
    const res = await this.request.post(
      chatCompletionsUrl(baseUrl),
      requestHeaders(this.config),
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
    const body = parseBody(res) as ChatResponse | null;
    const choice = body?.choices?.[0];
    const { content, refusal, reasoning_content, reasoning } = choice?.message ?? {};
    const text = contentText(content);
    if (text) return parseReply(text, posts, opts.language);

    // Some servers file a finished answer under reasoning; one cut short holds drafts at best.
    const thoughts = reasoning_content || reasoning;
    if (typeof thoughts === 'string' && choice?.finish_reason === 'stop') {
      return parseReply(thoughts, posts, opts.language);
    }
    const why = refusal || (choice?.finish_reason && `finish_reason: ${choice.finish_reason}`);
    const detail = body?.error
      ? errorDetail(res.body, res.secrets) // Routers report upstream failures with HTTP 200.
      : sanitizeDetail(typeof why === 'string' ? why : '', res.secrets);
    throw new ProviderError('invalidResponse', undefined, undefined, detail);
  }
}
