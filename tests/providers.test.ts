import { afterEach, describe, expect, it, vi } from 'vitest';
import { configProblem, originPattern } from '../src/providers/config';
import { anthropicUrl } from '../src/providers/anthropic';
import { geminiUrl } from '../src/providers/gemini';
import { PROVIDER_META, providerMeta } from '../src/providers/meta';
import { chatCompletionsUrl, modelsUrl } from '../src/providers/openai';
import type { ProviderError } from '../src/providers/errors';
import { cleanReason, parseReply, parseResults } from '../src/providers/parse';
import { createProvider } from '../src/providers/registry';
import type { ProviderConfig } from '../src/shared/types';
import { post, result } from './helpers';

const KEY = 'sk-secret-123';
const posts = [post('1890123456789012345'), post('2')];
const good = { results: posts.map((p, i) => result(p.postId, i ? 10 : 88)) };
/** What a language model answers: posts are numbered from 1 within the batch. */
const local = { results: posts.map((_, i) => result(String(i + 1), i ? 10 : 88)) };

function mockFetch(...replies: { status?: number; body: unknown; headers?: Record<string, string> }[]) {
  const fn = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  for (const { status = 200, body, headers } of replies) {
    fn.mockResolvedValueOnce(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }),
    );
  }
  vi.stubGlobal('fetch', fn);
  return {
    fn,
    call: (i = 0) => {
      const [url, init] = fn.mock.calls[i]!;
      return { url, init, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
    },
  };
}

const gemini = (model = 'gemini-2.5-flash') =>
  createProvider('gemini', { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/', apiKey: KEY, model });
const openai = (apiKey = KEY) =>
  createProvider('openai_compatible', { baseUrl: 'https://api.openai.com/v1', apiKey, model: 'gpt-4o-mini' });
const custom = (model = '') =>
  createProvider('custom_api', { baseUrl: 'https://api.example.com/v1/diagnose', apiKey: KEY, model });

const geminiReply = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const claudeReply = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const chatReply = (content: string) => ({ choices: [{ message: { content } }] });

describe('Gemini', () => {
  it('builds a structured-output request with the key in a header only', async () => {
    const f = mockFetch({ body: geminiReply(JSON.stringify(local)) });
    const out = await gemini().diagnoseBatch(posts, { language: 'zh' });
    const { url, headers, body, init } = f.call();
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(headers['x-goog-api-key']).toBe(KEY);
    expect(url + init.body).not.toContain(KEY);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    expect(body.generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      temperature: 0.1,
      thinkingConfig: { thinkingBudget: 0 },
      responseSchema: { type: 'OBJECT', required: ['results'] },
    });
    expect(body.systemInstruction.parts[0].text).toContain('Simplified Chinese');
    expect(body.systemInstruction.parts[0].text).not.toContain('{{');
    expect(JSON.parse(body.contents[0].parts[0].text).posts.map((p: { postId: string }) => p.postId)).toEqual(['1', '2']);
    expect(init.body).not.toContain(posts[0]!.postId);
    expect(out).toEqual(good.results);
  });

  it('uses the parameters each model family accepts', async () => {
    const f = mockFetch(
      { body: geminiReply(JSON.stringify(local)) },
      { body: geminiReply(JSON.stringify(local)) },
    );
    await gemini('gemini-3.5-flash-lite').diagnoseBatch(posts);
    await gemini('gemini-2.5-pro').diagnoseBatch(posts);
    expect(f.call(0).body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(f.call(0).body.generationConfig).not.toHaveProperty('temperature');
    expect(f.call(1).body.generationConfig).not.toHaveProperty('thinkingConfig');
  });

  it('skips thought parts and rejects blocked replies', async () => {
    mockFetch(
      { body: { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: JSON.stringify(local) }] } }] } },
      { body: { promptFeedback: { blockReason: 'SAFETY' } } },
    );
    expect(await gemini().diagnoseBatch(posts)).toHaveLength(2);
    await expect(gemini().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'invalidResponse' });
  });

  it('recognizes an invalid key reported as 400, and the retry delay in a 429 body', async () => {
    mockFetch(
      { status: 400, body: { error: { details: [{ reason: 'API_KEY_INVALID' }] } } },
      { status: 429, body: { error: { details: [{ retryDelay: '17s' }] } } },
    );
    await expect(gemini().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'authFailed' });
    await expect(gemini().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'rateLimited', retryAfterMs: 17_000 });
  });

  it.each([
    ['https://g.test', 'https://g.test/v1beta/models'],
    ['https://g.test/', 'https://g.test/v1beta/models'],
    ['https://g.test:8443?k=v', 'https://g.test:8443/v1beta/models?k=v'],
    ['https://g.test/v1beta', 'https://g.test/v1beta/models'],
    ['https://g.test/v1beta//', 'https://g.test/v1beta/models'],
    ['https://g.test/v1/?api-version=1', 'https://g.test/v1/models?api-version=1'],
    ['https://g.test/v1beta#top', 'https://g.test/v1beta/models'],
    ['https://g.test/v1beta?k=v#top', 'https://g.test/v1beta/models?k=v'],
    ['https://p.test/gemini', 'https://p.test/gemini/models'],
  ])('resolves %s', (base, full) => expect(geminiUrl(base, 'models')).toBe(full));

  it.each(['gemini', 'custom_gemini'])('%s keeps a query in every request, and its secrets out of errors', async (id) => {
    const denied = { status: 403, body: { error: { message: 'Key shortkey1 refused, version 2025' } } };
    const f = mockFetch(denied, denied);
    const provider = createProvider(id, { baseUrl: 'https://g.test/?key=shortkey1&api-version=2025&pageSize=5#x', apiKey: KEY, model: 'm' });
    const detail = 'Key [redacted] refused, version 2025';
    await expect(provider.listModels!()).rejects.toMatchObject({ code: 'authFailed', detail });
    await expect(provider.diagnoseBatch(posts)).rejects.toMatchObject({ code: 'authFailed', detail });
    expect(f.fn.mock.calls.map(([url]) => url)).toEqual([
      'https://g.test/v1beta/models?key=shortkey1&api-version=2025&pageSize=1000',
      'https://g.test/v1beta/models/m:generateContent?key=shortkey1&api-version=2025&pageSize=5',
    ]);
  });
});

describe('OpenAI-compatible', () => {
  it('builds a JSON-mode chat request', async () => {
    const f = mockFetch({ body: chatReply('```json\n' + JSON.stringify(local) + '\n```') });
    const out = await openai().diagnoseBatch(posts, { language: 'en' });
    const { url, headers, body } = f.call();
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(body).toMatchObject({ model: 'gpt-4o-mini', temperature: 0.1, response_format: { type: 'json_object' } });
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
    expect(body.messages[0].content).toContain('concise English');
    expect(out).toHaveLength(2);
  });

  it.each([
    ['https://api.deepseek.com', 'https://api.deepseek.com/v1/chat/completions'],
    ['https://openrouter.ai/api/v1/', 'https://openrouter.ai/api/v1/chat/completions'],
    ['http://localhost:11434/v1', 'http://localhost:11434/v1/chat/completions'],
    ['https://x.test/v1/chat/completions', 'https://x.test/v1/chat/completions'],
    ['https://x.test/chat/completions', 'https://x.test/chat/completions'],
    ['https://x.test/v1?api-version=1', 'https://x.test/v1/chat/completions?api-version=1'],
  ])('resolves %s', (base, full) => expect(chatCompletionsUrl(base)).toBe(full));

  it.each([
    ['https://api.deepseek.com', 'https://api.deepseek.com/v1/models'],
    ['http://localhost:11434/', 'http://localhost:11434/v1/models'],
    ['https://openrouter.ai/api/v1/', 'https://openrouter.ai/api/v1/models'],
    ['https://opencode.ai/inference/go/openai/v1/chat/completions', 'https://opencode.ai/inference/go/openai/v1/models'],
    ['https://x.test/chat/completions/', 'https://x.test/models'],
    ['https://x.test/v1/chat/completions?api-version=1#top', 'https://x.test/v1/models?api-version=1'],
  ])('finds the models of %s', (base, full) => expect(modelsUrl(base)).toBe(full));

  describe('custom headers', () => {
    const headers = [{ name: 'X-Team', value: 'shield-team' }, { name: 'authorization', value: 'Basic abc' }];
    const provider = (over: Partial<ProviderConfig> = {}) =>
      createProvider('openai_compatible', { baseUrl: 'https://o.test/v1', apiKey: KEY, model: 'm', headers, ...over });

    it('go out with diagnoses, connection tests and the model list', async () => {
      const f = mockFetch({ body: chatReply(JSON.stringify(local)) }, { body: chatReply(JSON.stringify(local)) }, { body: { data: [] } });
      await provider().diagnoseBatch(posts);
      await provider().testConnection();
      await provider().listModels!();
      for (const i of [0, 1, 2]) {
        expect(f.fn.mock.calls[i]![1].headers).toEqual({
          'X-Team': 'shield-team',
          Authorization: `Bearer ${KEY}`,
          ...(i < 2 ? { 'Content-Type': 'application/json' } : {}),
        });
      }
      expect(f.fn.mock.calls[2]).toEqual(['https://o.test/v1/models', expect.objectContaining({ method: 'GET', redirect: 'error', credentials: 'omit' })]);
    });

    it('may authenticate when there is no key', async () => {
      const f = mockFetch({ body: { data: [] } });
      await provider({ apiKey: '' }).listModels!();
      expect(f.fn.mock.calls[0]![1].headers).toEqual({ 'X-Team': 'shield-team', authorization: 'Basic abc' });
    });

    it('are never added because of the host', async () => {
      const f = mockFetch({ body: chatReply(JSON.stringify(local)) });
      await provider({ baseUrl: 'https://opencode.ai/inference/go/openai/v1', headers: [] }).diagnoseBatch(posts);
      expect(Object.keys(f.call().headers).sort()).toEqual(['Authorization', 'Content-Type']);
    });

    it('are redacted from error messages', async () => {
      mockFetch({ status: 402, body: { error: { message: `shield-team has no balance, key ${KEY}` } } });
      await expect(provider().diagnoseBatch(posts)).rejects.toMatchObject({
        code: 'http', status: 402, detail: '[redacted] has no balance, key [redacted]', summary: 'HTTP 402 · [redacted] has no balance, key [redacted]',
      });
    });
  });

  it.each<[string, object]>([
    ['parts', { content: [{ type: 'thinking', text: '{"results":[]}' }, null, '', { type: 'text', text: JSON.stringify(local) }] }],
    ['string parts', { content: [JSON.stringify(local)] }],
    ['inline thoughts', { content: `<think>{"results": maybe}</think>\n${JSON.stringify(local)}` }],
    ['a finished answer filed as reasoning', { content: '', reasoning_content: `So: ${JSON.stringify(local)}` }],
  ])('reads %s', async (_, message) => {
    mockFetch({ body: { choices: [{ finish_reason: 'stop', message }] } });
    expect(await openai().diagnoseBatch(posts)).toEqual(good.results);
  });

  it.each<[string, object, string | undefined]>([
    ['reasoning that was cut short', { choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: JSON.stringify(local) } }] }, 'finish_reason: length'],
    ['a refusal', { choices: [{ message: { content: null, refusal: 'I cannot do that' } }] }, 'I cannot do that'],
    ['an error sent as HTTP 200', { error: { message: 'Provider down', code: 502 } }, 'Provider down'],
    ['an odd content type', { choices: [{ message: { content: { a: 1 } } }] }, undefined],
    ['no choices', { choices: [] }, undefined],
  ])('explains %s', async (_, body, detail) => {
    mockFetch({ body });
    const error = await openai().diagnoseBatch(posts).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalidResponse' });
    expect((error as ProviderError).detail).toBe(detail);
  });

  it('drops parameters a model rejects, once each, and remembers', async () => {
    const f = mockFetch(
      { status: 400, body: { error: { message: "Unsupported value: 'temperature'" } } },
      { status: 400, body: { error: { message: 'response_format is not supported' } } },
      { body: chatReply(JSON.stringify(local)) },
      { body: chatReply(JSON.stringify(local)) },
    );
    const provider = openai();
    await provider.diagnoseBatch(posts);
    await provider.diagnoseBatch(posts);
    expect(f.fn).toHaveBeenCalledTimes(4);
    expect(f.call(3).body).not.toHaveProperty('temperature');
    expect(f.call(3).body).not.toHaveProperty('response_format');

    const g = mockFetch(
      { status: 400, body: 'temperature' },
      { status: 400, body: 'temperature' },
    );
    await expect(openai().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'http', status: 400 });
    expect(g.fn).toHaveBeenCalledTimes(2);
  });

  it('omits the auth header without a key', async () => {
    const f = mockFetch({ body: chatReply(JSON.stringify(local)) });
    await openai('').diagnoseBatch(posts);
    expect(f.call().headers).not.toHaveProperty('Authorization');
  });
});

describe('Anthropic', () => {
  const claude = (over: Partial<ProviderConfig> = {}, id = 'anthropic') =>
    createProvider(id, { baseUrl: 'https://api.anthropic.com', apiKey: KEY, model: 'claude-haiku-4-5', ...over });

  it('builds a Messages request', async () => {
    const f = mockFetch({ body: claudeReply('```json\n' + JSON.stringify(local) + '\n```') });
    expect(await claude().diagnoseBatch(posts, { language: 'en' })).toEqual(good.results);
    const { url, headers, body, init } = f.call();
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers).toEqual({
      'x-api-key': KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'Content-Type': 'application/json',
    });
    expect(init.body).not.toContain(KEY);
    expect(body).toMatchObject({ model: 'claude-haiku-4-5', max_tokens: expect.any(Number), temperature: 0.1 });
    expect(body).not.toHaveProperty('output_config');
    expect(body.system).toContain('concise English');
    expect(body.messages).toHaveLength(1);
    expect(JSON.parse(body.messages[0].content).posts).toHaveLength(2);
  });

  it.each([
    ['claude-haiku-4-5-20251001', true],
    ['claude-sonnet-4-20250514', true],
    ['claude-3-5-haiku-latest', true],
    ['anthropic/claude-sonnet-4.6', true],
    ['deepseek-chat', true],
    ['claude-opus-4-7', false],
    ['claude-haiku-5-5', false],
    ['claude-fable-5-2', false],
  ])('%s takes a temperature: %s', async (model, temperature) => {
    const f = mockFetch({ body: claudeReply(JSON.stringify(local)) });
    await claude({ model }).diagnoseBatch(posts);
    expect(['temperature' in f.call().body, 'output_config' in f.call().body]).toEqual([temperature, !temperature]);
  });

  it('drops an optional parameter that is rejected', async () => {
    const f = mockFetch(
      { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'temperature is not supported' } } },
      { body: claudeReply(JSON.stringify(local)) },
    );
    expect(await claude().diagnoseBatch(posts)).toHaveLength(2);
    expect(f.call(1).body).not.toHaveProperty('temperature');
  });

  it('reads text blocks only', async () => {
    const [a, b] = [JSON.stringify(local).slice(0, 20), JSON.stringify(local).slice(20)];
    mockFetch({ body: { content: [{ type: 'thinking', thinking: '{"results":[]}' }, null, { type: 'text', text: a }, { type: 'text', text: b }] } });
    expect(await claude().diagnoseBatch(posts)).toEqual(good.results);
  });

  it.each<[string, object, string | undefined]>([
    ['a refusal after some text', { ...claudeReply(JSON.stringify(local)), stop_reason: 'refusal', stop_details: { explanation: 'Not allowed' } }, 'Not allowed'],
    ['an answer that was cut short', { content: [{ type: 'thinking', thinking: '…' }], stop_reason: 'max_tokens' }, 'stop_reason: max_tokens'],
    ['JSON that was cut short', { ...claudeReply('{"results":[{"postId":"1","sco'), stop_reason: 'max_tokens' }, 'stop_reason: max_tokens'],
    ['prose instead of JSON', claudeReply('Sure, here you go'), 'stop_reason: end_turn'],
    ['an error sent as HTTP 200', { type: 'error', error: { type: 'overloaded_error', message: `Upstream refused ${KEY}` } }, 'overloaded_error: Upstream refused [redacted]'],
    ['an odd body', { content: 'x' }, undefined],
  ])('explains %s', async (_, body, detail) => {
    mockFetch({ body });
    const error = await claude().diagnoseBatch(posts).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalidResponse' });
    expect((error as ProviderError).detail).toBe(detail);
  });

  it.each([
    [401, 'authentication_error', 'authFailed'],
    [403, 'permission_error', 'authFailed'],
    [404, 'not_found_error', 'http'],
    [429, 'rate_limit_error', 'rateLimited'],
    [529, 'overloaded_error', 'server'],
  ])('maps HTTP %i %s to %s, without the key', async (status, type, code) => {
    mockFetch({ status, body: { type: 'error', error: { type, message: `Bad ${KEY}, anthropic-version 2023-06-01` } } });
    await expect(claude().diagnoseBatch(posts)).rejects.toMatchObject({
      code, status, detail: `${type}: Bad [redacted], anthropic-version 2023-06-01`,
    });
  });

  it('redacts custom anthropic-* credentials, but not versions', async () => {
    const headers = [
      { name: 'Anthropic-Api-Key', value: 'plainword' },
      { name: 'anthropic-auth-token', value: 'otherword' },
      { name: 'anthropic-beta', value: 'some-beta-flag' },
    ];
    mockFetch({ status: 400, body: { error: { message: 'plainword, otherword; some-beta-flag needs 2023-06-01' } } });
    await expect(claude({ headers }, 'custom_anthropic').diagnoseBatch(posts)).rejects.toMatchObject({
      detail: '[redacted], [redacted]; some-beta-flag needs 2023-06-01',
    });
  });

  it.each([
    ['https://api.anthropic.com', 'https://api.anthropic.com/v1/messages'],
    ['https://api.anthropic.com/v1/', 'https://api.anthropic.com/v1/messages'],
    ['https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1/messages'],
    ['https://p.test/anthropic', 'https://p.test/anthropic/v1/messages'],
    ['https://p.test/messages?team=1', 'https://p.test/messages?team=1'],
  ])('resolves %s', (base, full) => {
    expect(anthropicUrl(base, 'messages')).toBe(full);
    expect(anthropicUrl(base, 'models')).toBe(full.replace('/messages', '/models'));
  });

  it('collects every page of models', async () => {
    const f = mockFetch(
      { body: { data: [{ id: 'claude-b', display_name: 'B' }], has_more: true, last_id: 'claude-b' } },
      { body: { data: [{ id: 'claude-a', display_name: 'A' }], has_more: false, last_id: 'claude-a' } },
    );
    expect(await claude().listModels!()).toEqual(['claude-a', 'claude-b']);
    expect(f.fn.mock.calls.map(([url]) => url)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000',
      'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-b',
    ]);
    expect(f.fn.mock.calls[0]![1].headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' });
  });

  it('stops when a proxy repeats the same page', async () => {
    const page = { body: { data: [{ id: 'a' }], has_more: true, last_id: 'a' } };
    const f = mockFetch(page, page, page);
    expect(await claude().listModels!()).toEqual(['a']);
    expect(f.fn).toHaveBeenCalledTimes(2);
  });
});

describe('presets', () => {
  const bearer = { Authorization: `Bearer ${KEY}` };
  it.each<[string, string, string, string, Record<string, string>]>([
    ['opencode_go', 'https://opencode.ai/inference/go/openai/v1/chat/completions', 'https://opencode.ai/inference/go/openai/v1/models', 'deepseek-v4.1-flash-fast', bearer],
    ['openai', 'https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/models', 'gpt-4.1-mini', bearer],
    ['deepseek', 'https://api.deepseek.com/v1/chat/completions', 'https://api.deepseek.com/v1/models', 'deepseek-chat', bearer],
    ['xai', 'https://api.x.ai/v1/chat/completions', 'https://api.x.ai/v1/models', 'grok-3-mini', bearer],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'https://openrouter.ai/api/v1/models', 'deepseek/deepseek-v4.1-flash', bearer],
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1/models?limit=1000', 'claude-haiku-4-5', { 'x-api-key': KEY }],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', 'gemini-2.5-flash', { 'x-goog-api-key': KEY }],
  ])('%s asks the right endpoints with the right key', async (id, chat, models, model, auth) => {
    const meta = providerMeta(id)!;
    expect([meta.group, meta.defaultModel]).toEqual(['preset', model]);
    const provider = createProvider(id, { baseUrl: meta.defaultBaseUrl, apiKey: KEY, model });
    const text = JSON.stringify(local);
    const f = mockFetch({ body: { ...chatReply(text), ...claudeReply(text), ...geminiReply(text) } }, { body: { data: [] } });
    expect(await provider.diagnoseBatch(posts)).toEqual(good.results);
    await provider.listModels!();
    expect(f.fn.mock.calls.map(([url]) => url)).toEqual([chat, models]);
    const names = ['authorization', 'x-api-key', 'x-goog-api-key'];
    for (const [, init] of f.fn.mock.calls) {
      const sent = Object.entries(init.headers as Record<string, string>).filter(([n]) => names.includes(n.toLowerCase()));
      expect(Object.fromEntries(sent)).toEqual(auth);
    }
    if (meta.protocol !== 'gemini') expect(f.call().body.model).toBe(model);
  });

  it('are the seven agreed ones, each on a host Chrome lets us ask for', () => {
    const presets = PROVIDER_META.filter((m) => m.group === 'preset');
    expect(presets.map((m) => m.id)).toEqual(['opencode_go', 'openai', 'gemini', 'anthropic', 'deepseek', 'xai', 'openrouter']);
    for (const m of presets) expect(originPattern(m.defaultBaseUrl)).toMatch(/^https:\/\/[a-z.]+\/\*$/);
  });
});

describe('Custom API', () => {
  it.each<[string, string, Record<string, string>]>([
    ['openai_compatible', 'https://c.test/v1/chat/completions', { Authorization: `Bearer ${KEY}` }],
    ['custom_anthropic', 'https://c.test/v1/messages', { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }],
    ['custom_gemini', 'https://c.test/v1/models/m:generateContent', { 'x-goog-api-key': KEY }],
    ['custom_api', 'https://c.test/v1', { Authorization: `Bearer ${KEY}` }],
  ])('%s speaks its protocol and sends custom headers', async (id, url, auth) => {
    const text = JSON.stringify(local);
    const f = mockFetch({ body: { ...chatReply(text), ...claudeReply(text), ...geminiReply(text), ...good } });
    const headers = [{ name: 'X-Team', value: 'a' }];
    const provider = createProvider(id, { baseUrl: 'https://c.test/v1', apiKey: KEY, model: 'm', headers });
    expect(await provider.diagnoseBatch(posts)).toEqual(good.results);
    expect(f.call().url).toBe(url);
    expect(f.call().headers).toEqual({ 'X-Team': 'a', ...auth, 'Content-Type': 'application/json' });
    expect(typeof provider.listModels).toBe(id === 'custom_api' ? 'undefined' : 'function');
  });

  it('speaks the hosted contract', async () => {
    const f = mockFetch({ body: good }, { body: good });
    expect(await custom().diagnoseBatch(posts, { language: 'en' })).toEqual(good.results);
    const { url, headers, body } = f.call();
    expect(url).toBe('https://api.example.com/v1/diagnose');
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(body).toEqual({ version: '0.1', language: 'en', posts });
    await custom('v2').diagnoseBatch(posts);
    expect(f.call(1).body.model).toBe('v2');
  });
});

describe('failures', () => {
  it.each([
    [401, 'authFailed'],
    [403, 'authFailed'],
    [404, 'http'],
    [429, 'rateLimited'],
    [503, 'server'],
  ])('maps HTTP %i to %s', async (status, code) => {
    mockFetch({ status, body: 'nope' });
    await expect(custom().diagnoseBatch(posts)).rejects.toMatchObject({ code, status });
  });

  it('reads Retry-After', async () => {
    mockFetch({ status: 429, body: '', headers: { 'retry-after': '4' } });
    await expect(openai().diagnoseBatch(posts)).rejects.toMatchObject({ retryAfterMs: 4000 });
  });

  it('drops a rejected parameter in every batch that was already under way', async () => {
    const sent: Record<string, unknown>[] = [];
    let release!: () => void;
    const both = new Promise<void>((r) => (release = r));
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      if (sent.push(body) === 2) release();
      await both;
      return 'temperature' in body
        ? new Response("Unsupported value: 'temperature'", { status: 400 })
        : new Response(JSON.stringify(chatReply(JSON.stringify(local))));
    });
    const provider = openai();
    const out = await Promise.all([provider.diagnoseBatch(posts), provider.diagnoseBatch(posts)]);
    expect(out).toEqual([good.results, good.results]);
    expect(sent.map((b) => 'temperature' in b)).toEqual([true, true, false, false]);
  });

  it('distinguishes network errors from timeouts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(custom().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'network' });

    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    const pending = expect(custom().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(15_000);
    await pending;
  });
  afterEach(() => void vi.useRealTimers());

  it('times out while the body is still arriving', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => ({
      status: 200,
      ok: true,
      text: () => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    }));
    const pending = expect(openai().diagnoseBatch(posts)).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(15_000);
    await pending;
  });

  it('reports a connection test without leaking the key', async () => {
    mockFetch({ status: 401, body: `Incorrect API key provided: ${KEY}` }, { body: { results: [result('1', 5)] } });
    const bad = await custom().testConnection();
    expect(bad).toMatchObject({ ok: false, errorCode: 'authFailed', errorMessage: 'HTTP 401 · Incorrect API key provided: [redacted]' });
    expect(JSON.stringify(bad)).not.toContain(KEY);
    expect(await custom().testConnection()).toMatchObject({ ok: true });
  });
});

describe('listModels', () => {
  it.each<[string, unknown, string[]]>([
    ['data', { object: 'list', data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }, { id: ' ' }, { id: 5 }, null] }, ['a', 'b']],
    ['models', { models: [{ name: 'llama3:8b' }] }, ['llama3:8b']],
    ['strings', ['b', 'a'], ['a', 'b']],
    ['strings in data', { data: ['a'] }, ['a']],
    ['nothing', { data: [] }, []],
  ])('reads %s', async (_, body, ids) => {
    mockFetch({ body });
    expect(await openai().listModels!()).toEqual(ids);
  });

  it('caps the list', async () => {
    mockFetch({ body: { data: Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}` })) } });
    expect(await openai().listModels!()).toHaveLength(1000);
  });

  it('asks Gemini with its own header and keeps models that generate text', async () => {
    const f = mockFetch({
      body: {
        models: [
          { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-a' },
        ],
      },
    });
    expect(await gemini().listModels!()).toEqual(['gemini-a', 'gemini-b']);
    const [url, init] = f.fn.mock.calls[0]!;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
    expect(init.headers).toEqual({ 'x-goog-api-key': KEY });
  });

  it('lists a Gemini model once, with or without its prefix', async () => {
    mockFetch({ body: { models: ['models/gemini-b', 'gemini-b', 'gemini-a', 'models/gemini-c'].map((name) => ({ name })) } });
    expect(await gemini().listModels!()).toEqual(['gemini-a', 'gemini-b', 'gemini-c']);
  });

  it('reports failures', async () => {
    mockFetch({ status: 404, body: { detail: 'Not Found' } }, { body: { error: 'nope' } }, { body: '<html>' });
    await expect(openai().listModels!()).rejects.toMatchObject({ code: 'http', summary: 'HTTP 404 · Not Found' });
    await expect(openai().listModels!()).rejects.toMatchObject({ code: 'invalidResponse', detail: 'nope' });
    await expect(openai().listModels!()).rejects.toMatchObject({ code: 'invalidResponse' });
    expect(custom().listModels).toBeUndefined();
  });
});

describe('parseResults', () => {
  const parse = (results: unknown[]) => parseResults({ results }, posts, 'zh');

  it('clamps scores and derives the verdict from them', () => {
    const [a, b] = parse([
      { postId: posts[0]!.postId, score: 140.4, verdict: 'human', reason: 'x', signals: [] },
      { postId: '2', score: '49.6', verdict: 'ai', reason: 'x', signals: [] },
    ]);
    expect(a).toMatchObject({ score: 100, verdict: 'ai' });
    expect(b).toMatchObject({ score: 50, verdict: 'uncertain' });
  });

  it('keeps the valid part of a partial, padded or duplicated reply', () => {
    expect(parse([null, { postId: '2', score: 5 }, { postId: '2', score: 99 }, { postId: 'other', score: 9 }])).toEqual([
      { postId: '2', score: 5, verdict: 'human', reason: '', signals: [] },
    ]);
  });

  it('does not read a missing score as zero', () => {
    for (const score of [null, undefined, '', 'high', NaN, [], true]) {
      expect(() => parse([{ postId: '2', score }])).toThrow('invalidResponse');
    }
  });

  it('filters signals and tidies the reason', () => {
    const [r] = parse([
      {
        postId: '2',
        score: 80,
        reason: ' 多行\n理由\u202E ',
        signals: ['en_thread_boi', 'en_thread_boi', '<b>', 7, 'low_info_filler', 'zh_ai_cadence', 'en_reply_bot', 'zh_content_farm'],
      },
    ]);
    expect(r!.reason).toBe('多行 理由');
    expect(r!.signals).toEqual(['en_thread_boi', 'low_info_filler', 'zh_ai_cadence', 'en_reply_bot']);
    expect(Array.from(cleanReason('长'.repeat(40), 'zh'))).toHaveLength(24);
    expect(cleanReason('a'.repeat(80), 'en')).toHaveLength(60);
  });

  it('maps numbered answers back, even when the model returns numbers', () => {
    const items = [{ postId: 2, score: 5 }, { postId: 1, score: 90 }, { postId: 3, score: 1 }, { postId: 0, score: 1 }];
    const out = parseReply(JSON.stringify({ results: items }), posts, 'zh');
    expect(out.map((r) => [r.postId, r.score])).toEqual([['2', 5], [posts[0]!.postId, 90]]);
  });

  it.each([
    ['one item', 'Result: [{"postId":"2","score":5}]', 1],
    ['several items', `Result: ${JSON.stringify(good.results)} Done.`, 2],
    ['a bracket in the prose', `See [1]: ${JSON.stringify(good)}`, 2],
    ['a bare array', JSON.stringify(good.results), 2],
  ])('finds an array with %s', (_, text, count) => {
    expect(parseResults(text, posts, 'zh')).toHaveLength(count);
  });

  it('finds JSON wrapped in prose and rejects garbage', () => {
    expect(parseResults(`Here you go: ${JSON.stringify(good)} Enjoy!`, posts, 'zh')).toHaveLength(2);
    for (const bad of ['', 'nope', '{"results":', '{"results":{}}', 'null']) {
      expect(() => parseResults(bad, posts, 'zh')).toThrow('invalidResponse');
    }
  });
});

describe('configuration', () => {
  const problem = (id: string, baseUrl: string, apiKey = '', model = 'm') =>
    configProblem(id, { baseUrl, apiKey, model });

  it('knows what each provider needs', () => {
    expect(problem('gemini', 'https://g.test')).toBe('noApiKey');
    expect(problem('gemini', 'https://g.test', 'k')).toBeNull();
    expect(problem('openai_compatible', 'https://o.test')).toBe('noApiKey');
    expect(problem('openai_compatible', 'http://localhost:11434/v1')).toBeNull();
    expect(problem('openai_compatible', 'https://o.test', 'k', '')).toBe('modelRequired');
    for (const id of ['openai', 'anthropic', 'opencode_go', 'custom_anthropic', 'custom_gemini']) {
      expect(problem(id, 'https://a.test')).toBe('noApiKey');
      expect(problem(id, 'https://a.test', 'k')).toBeNull();
    }
    expect(problem('custom_anthropic', 'http://localhost:8080')).toBeNull();
    expect(problem('custom_api', '')).toBe('customUrlRequired');
    expect(problem('custom_api', 'https://c.test', '', '')).toBeNull();
  });
  it('refuses to send keys over plain HTTP', () => {
    expect(problem('custom_api', 'http://c.test', 'k')).toBe('customUrlRequired');
  });
  it('asks for one host on any port', () => {
    expect(originPattern('http://localhost:11434/v1')).toBe('http://localhost/*');
  });
  it('has a factory for every listed provider', () => {
    for (const m of PROVIDER_META) {
      expect(createProvider(m.id, { baseUrl: '', apiKey: '', model: '' }).id).toBe(m.id);
    }
  });
});
