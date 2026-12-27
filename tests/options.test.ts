// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageMessage } from '../src/shared/messages';
import { normalizeSettings } from '../src/shared/settings';
import type { Dashboard, Settings } from '../src/shared/types';

describe('Options', () => {
  let settings: Settings;
  let sent: PageMessage[];
  let request: ReturnType<typeof vi.fn>;
  let reply: (m: PageMessage) => unknown;

  beforeEach(async () => {
    settings = normalizeSettings({ providers: { gemini: { apiKey: 'saved-key' } } });
    sent = [];
    request = vi.fn(async () => true);
    reply = () => ({ ok: true, latencyMs: 5 });
    vi.stubGlobal('chrome', {
      runtime: {
        sendMessage: async (m: PageMessage): Promise<Dashboard> => {
          sent.push(m);
          if (m.type === 'page:settings') {
            settings = normalizeSettings({ ...settings, ...m.patch, providers: { ...settings.providers, ...m.patch.providers } });
          }
          if (m.type === 'page:testProvider' || m.type === 'page:listModels') return reply(m) as never;
          return {
            settings: structuredClone(settings),
            lists: { whitelist: [], blocklist: [] },
            escalated: [],
            stats: { scanned: 0, flagged: 0, cacheHits: 0 },
            cacheCount: 0,
          };
        },
      },
      permissions: { request },
      storage: { local: { onChanged: { addListener: () => undefined } } },
    });
    document.body.innerHTML = '<div id="app"></div>';
    vi.resetModules();
    await import('../src/pages/options/main');
    await flush();
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const input = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
  const type = (id: string, value: string) => {
    input(id).value = value;
    input(id).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const choose = async (value: string) => {
    document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!.click();
    await flush();
  };
  const save = async () => {
    document.querySelector<HTMLButtonElement>('.btn.primary')!.click();
    await flush();
  };
  const status = () => document.querySelector('.actions .status')!.textContent;

  it('keeps unsaved provider edits when the reason language changes', async () => {
    type('model', 'gemini-x');
    await choose('openai_compatible');
    type('apiKey', 'typed-key');
    type('model', 'gpt-x');
    await choose('en');
    expect(document.querySelector('h1')!.textContent).toBe('X AI Shield Settings');
    expect([input('apiKey').value, input('model').value]).toEqual(['typed-key', 'gpt-x']);
    expect(document.querySelector<HTMLInputElement>('input[value="openai_compatible"]')!.checked).toBe(true);
    await choose('gemini');
    expect([input('apiKey').value, input('model').value]).toEqual(['saved-key', 'gemini-x']);
    expect(settings.activeProvider).toBe('gemini');
    expect(settings.providers.openai_compatible!.apiKey).toBe('');
  });

  it('does not activate a provider whose host was refused', async () => {
    await choose('custom_api');
    type('baseUrl', 'https://api.test/v1');
    request.mockResolvedValue(false);
    await save();
    expect(request).toHaveBeenLastCalledWith({ origins: ['https://api.test/*'] });
    expect(status()).toBe('未授权访问该域名');
    expect(sent.filter((m) => m.type === 'page:settings')).toEqual([]);
    expect(input('baseUrl').value).toBe('https://api.test/v1');

    request.mockResolvedValue(true);
    await save();
    expect(status()).toBe('已保存');
    expect(settings.activeProvider).toBe('custom_api');
  });

  const press = async (label: string) => {
    [...document.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
    await flush();
  };
  const rows = () =>
    [...document.querySelectorAll('.headers .with-button')].map((r) => [...r.querySelectorAll('input')].map((i) => i.value));
  const setRow = (i: number, name: string, value: string) => {
    const inputs = document.querySelectorAll('.headers .with-button')[i]!.querySelectorAll('input');
    [name, value].forEach((v, k) => {
      inputs[k]!.value = v;
      inputs[k]!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const saved = () => settings.providers.openai_compatible!;
  const visible = (selector: string) => !document.querySelector<HTMLElement>(selector)!.closest('[hidden]');

  describe('custom headers', () => {
    beforeEach(async () => {
      expect(visible('.headers')).toBe(false);
      await choose('openai_compatible');
      expect(visible('.headers')).toBe(true);
      type('apiKey', 'sk-test-1');
    });

    it('stay a draft across language switches until saved', async () => {
      await press('添加');
      setRow(0, ' X-A ', '1');
      await press('添加');
      await choose('en');
      expect(rows()).toEqual([[' X-A ', '1'], ['', '']]);
      expect(saved().headers).toEqual([]);
      await save();
      expect(saved().headers).toEqual([{ name: 'X-A', value: '1' }]);

      document.querySelector<HTMLButtonElement>('.headers [aria-label="Remove"]')!.click();
      expect(rows()).toEqual([['', '']]);
      expect(saved().headers).toHaveLength(1);
      await save();
      expect(saved().headers).toEqual([]);
    });

    it.each([
      ['bad name', '1', '请求头名称无效：bad name'],
      ['', '1', '请求头名称无效：名称'],
      ['X-A', '', '请求头值无效：X-A'],
      ['Host', 'x', '不可自定义：Host'],
      ['x-ok', '2', '请求头重复：x-ok'],
    ])('%j: %j is reported, not sent or saved', async (name, value, message) => {
      await press('添加');
      setRow(0, 'X-OK', '1');
      await press('添加');
      setRow(1, name, value);
      for (const button of ['保存', '测试连接', '探测模型']) {
        await press(button);
        expect(status()).toBe(message);
      }
      expect(document.querySelectorAll('.headers [data-invalid]')).toHaveLength(1);
      expect(sent.map((m) => m.type)).toEqual(['page:dashboard']);
      expect(request).not.toHaveBeenCalled();
      setRow(1, 'X-B', '2');
      expect(document.querySelector('.headers [data-invalid]')).toBeNull();
    });
  });

  it('fills in the OpenCode Go preset without saving it', async () => {
    await choose('openai_compatible');
    type('apiKey', 'sk-test-1');
    await press('添加');
    setRow(0, 'X-A', '1');
    await press('OpenCode Go');
    await press('OpenCode Go');
    expect(input('baseUrl').value).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
    expect([input('model').value, input('apiKey').value]).toEqual(['deepseek-v4.1-flash-fast', 'sk-test-1']);
    expect(rows()).toEqual([['X-A', '1'], ['x-opencode-session', expect.stringMatching(/^ses_[\da-f-]{36}$/)]]);
    expect(saved()).toMatchObject({ apiKey: '', headers: [] });
    await save();
    expect(saved().headers).toHaveLength(2);
  });

  it('shows what the server said about a failed test, as text', async () => {
    reply = () => ({ ok: false, latencyMs: 5, errorCode: 'http', errorMessage: 'HTTP 402 · <b>No balance</b>' });
    await press('测试连接');
    expect(status()).toBe('连接失败：请求被拒绝 · HTTP 402 · <b>No balance</b>');
    expect(document.querySelector('.actions .status b')).toBeNull();
  });

  describe('model list', () => {
    const select = () => document.querySelector<HTMLSelectElement>('.combo select')!;

    it('asks for access during the click, then offers the models', async () => {
      reply = () => ({ ok: true, models: ['a', 'gemini-2.5-flash'] });
      expect(select().hidden).toBe(true);
      const pressed = press('探测模型');
      expect(request).toHaveBeenCalledOnce();
      await pressed;
      expect(sent.at(-1)).toEqual({ type: 'page:listModels', providerId: 'gemini', config: expect.objectContaining({ apiKey: 'saved-key' }) });
      expect(status()).toBe('2 个模型');
      expect([select().hidden, select().value]).toEqual([false, 'gemini-2.5-flash']);
      select().value = 'a';
      select().dispatchEvent(new Event('change'));
      expect(input('model').value).toBe('a');
      await choose('en');
      expect([input('model').value, select().options.length]).toEqual(['a', 2]);
      type('baseUrl', 'https://other.test');
      expect(select().hidden).toBe(true);
    });

    it('reports refusal and failure, and is absent for the custom API', async () => {
      request.mockResolvedValue(false);
      await press('探测模型');
      expect(status()).toBe('探测失败：未授权访问该域名');
      expect(sent).toHaveLength(1);
      request.mockResolvedValue(true);
      reply = () => ({ ok: false, errorCode: 'http', errorMessage: 'HTTP 404 · Not Found' });
      await press('探测模型');
      expect(status()).toBe('探测失败：请求被拒绝 · HTTP 404 · Not Found');
      await choose('custom_api');
      expect([...document.querySelectorAll('button')].find((b) => b.textContent === '探测模型')!.hidden).toBe(true);
    });
  });
});
