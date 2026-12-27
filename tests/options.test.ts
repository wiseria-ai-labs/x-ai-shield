// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_META, providerMeta } from '../src/providers/meta';
import type { PageMessage } from '../src/shared/messages';
import { normalizeSettings } from '../src/shared/settings';
import type { Dashboard, Settings } from '../src/shared/types';

describe('Options', () => {
  let settings: Settings;
  let sent: PageMessage[];
  let request: ReturnType<typeof vi.fn>;
  let reply: (m: PageMessage) => unknown;

  beforeEach(async () => {
    sent = [];
    request = vi.fn(async () => true);
    reply = (m) => (m.type === 'page:listModels' ? { ok: false, errorCode: 'permission' } : { ok: true, latencyMs: 5 });
    await open({ providers: { gemini: { apiKey: 'saved-key' } } });
  });

  async function open(stored: object) {
    settings = normalizeSettings(stored);
    sent = [];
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
  }

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const input = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
  const type = (id: string, value: string) => {
    input(id).value = value;
    input(id).dispatchEvent(new Event('input', { bubbles: true }));
  };
  /** Clicks a radio button, opening the provider's group first. */
  const choose = async (value: string) => {
    const group = providerMeta(value)?.group;
    if (group) document.querySelector<HTMLInputElement>(`input[type="radio"][value="${group}"]`)!.click();
    document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!.click();
    await flush();
  };
  const save = async () => {
    document.querySelector<HTMLButtonElement>('.btn.primary')!.click();
    await flush();
  };
  const lists = () => sent.flatMap((m) => (m.type === 'page:listModels' ? [m] : []));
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
      type('baseUrl', 'https://api.test/v1');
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
      const before = sent.length;
      await press('添加');
      setRow(0, 'X-OK', '1');
      await press('添加');
      setRow(1, name, value);
      for (const button of ['保存', '测试连接', '刷新模型']) {
        await press(button);
        expect(status()).toBe(message);
      }
      expect(document.querySelectorAll('.headers [data-invalid]')).toHaveLength(1);
      expect(sent.length).toBe(before);
      expect(request).not.toHaveBeenCalled();
      setRow(1, 'X-B', '2');
      expect(document.querySelector('.headers [data-invalid]')).toBeNull();
    });
  });

  describe('provider picker', () => {
    const radios = (label: string) =>
      [...document.querySelectorAll(`[role="radiogroup"][aria-label="${label}"] label`)].map((el) => el.textContent);
    const shown = (label: string) => visible(`[role="radiogroup"][aria-label="${label}"]`);

    it('has one list of presets and one custom API with four protocols', async () => {
      expect(radios('模型与接口')).toEqual(['预设厂商', '自定义 API']);
      expect(radios('服务商')).toEqual(['OpenCode Go', 'OpenAI', 'Gemini', 'Anthropic', 'DeepSeek', 'xAI', 'OpenRouter']);
      expect(radios('接口协议')).toEqual(['OpenAI', 'Anthropic', 'Gemini', '托管诊断']);
      expect([shown('服务商'), shown('接口协议')]).toEqual([true, false]);
      await choose('custom');
      expect([shown('服务商'), shown('接口协议')]).toEqual([false, true]);
      expect(input('model').placeholder).toBe('选择或输入模型');
      await choose('custom_api');
      expect([input('baseUrl').placeholder, input('model').placeholder]).toEqual(['https://your-api.example.com/v1/diagnose', '可选']);
      await choose('preset');
      expect(document.querySelector<HTMLInputElement>('input[value="gemini"]')!.checked).toBe(true);
    });

    it.each(PROVIDER_META.filter((m) => m.group === 'preset'))('preset $id is prefilled, asks for its host and is saved', async (m) => {
      await choose(m.id);
      expect([input('baseUrl').value, input('model').value]).toEqual([m.defaultBaseUrl, m.defaultModel]);
      expect(visible('.headers')).toBe(m.id === 'opencode_go');
      type('apiKey', 'test-key');
      for (const button of ['测试连接', '刷新模型', '保存']) {
        request.mockClear();
        await press(button);
        expect(request).toHaveBeenCalledExactlyOnceWith({ origins: [`${new URL(m.defaultBaseUrl).origin}/*`] });
      }
      expect(settings.activeProvider).toBe(m.id);
      expect(settings.providers[m.id]).toMatchObject({ baseUrl: m.defaultBaseUrl, apiKey: 'test-key', model: m.defaultModel });
    });

    it('shows both choices in English, where the two controls have the same name', async () => {
      await choose('en');
      const checked = () => [...document.querySelectorAll<HTMLInputElement>('.form input:checked')].map((i) => i.value);
      expect(checked()).toEqual(['preset', 'gemini']);
      await choose('custom_gemini');
      expect(checked()).toEqual(['custom', 'custom_gemini']);
    });

    it('keeps a configuration per protocol', async () => {
      for (const id of ['openai_compatible', 'custom_anthropic', 'custom_gemini', 'custom_api']) {
        await choose(id);
        expect([input('baseUrl').value, visible('.headers')]).toEqual(['', true]);
        type('baseUrl', `https://${id.replace('_', '-')}.test`);
      }
      await choose('custom_anthropic');
      expect(input('baseUrl').value).toBe('https://custom-anthropic.test');
    });

    it('opens on a migrated v0.1.2 setup', async () => {
      const config = { baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions', apiKey: 'test-oc', model: 'glm-x', headers: [{ name: 'x-opencode-session', value: 'ses_1' }] };
      await open({ rubricVersion: 2, activeProvider: 'openai_compatible', providers: { openai_compatible: config } });
      expect(shown('接口协议')).toBe(true);
      expect(document.querySelector<HTMLInputElement>('input[value="openai_compatible"]')!.checked).toBe(true);
      expect([input('baseUrl').value, input('apiKey').value, input('model').value]).toEqual([config.baseUrl, 'test-oc', 'glm-x']);
      expect(rows()).toEqual([['x-opencode-session', 'ses_1']]);
      await save();
      expect(settings.providers.openai_compatible).toEqual(config);
    });

    it('gives OpenCode Go one session, which stays editable', async () => {
      await choose('opencode_go');
      const [[name, session]] = rows() as [[string, string]];
      expect([name, session]).toEqual(['x-opencode-session', expect.stringMatching(/^ses_[\da-f-]{36}$/)]);
      expect(settings.providers.opencode_go!.headers).toEqual([]);
      await choose('openai');
      await choose('opencode_go');
      expect(rows()).toEqual([[name, session]]);
      setRow(0, name, 'ses_mine');
      type('apiKey', 'test-key');
      await save();
      await choose('gemini');
      await choose('opencode_go');
      expect(rows()).toEqual([[name, 'ses_mine']]);
      expect(settings.providers.opencode_go!.headers).toEqual([{ name, value: 'ses_mine' }]);
    });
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
      const pressed = press('刷新模型');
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

    it('reports refusal and failure, and is absent for hosted diagnosis', async () => {
      request.mockResolvedValue(false);
      const before = sent.length;
      await press('刷新模型');
      expect(status()).toBe('模型加载失败：未授权访问该域名');
      expect(sent).toHaveLength(before);
      request.mockResolvedValue(true);
      reply = () => ({ ok: false, errorCode: 'http', errorMessage: 'HTTP 404 · Not Found' });
      await press('刷新模型');
      expect(status()).toBe('模型加载失败：请求被拒绝 · HTTP 404 · Not Found');
      await choose('custom_api');
      expect([...document.querySelectorAll('button')].find((b) => b.textContent === '刷新模型')!.hidden).toBe(true);
    });

    describe('loads by itself', () => {
      const leave = async (id: string) => {
        input(id).dispatchEvent(new Event('change'));
        await flush();
      };
      const models = (...ids: string[]) => void (reply = () => ({ ok: true, models: ids }));
      const offered = () => [...select().options].map((o) => o.value);

      it('when the page opens or the provider changes, without prompting or touching the model', async () => {
        models('a', 'b');
        await open({ activeProvider: 'xai', providers: { xai: { apiKey: 'k1', model: 'typed' }, custom_anthropic: { baseUrl: 'https://c.test', apiKey: 'k2' } } });
        expect(lists()).toEqual([{ type: 'page:listModels', providerId: 'xai', config: { baseUrl: 'https://api.x.ai/v1', apiKey: 'k1', model: 'typed' } }]);
        expect([offered(), select().hidden, input('model').value, status()]).toEqual([['a', 'b'], false, 'typed', '']);
        await choose('custom_anthropic');
        expect(lists().map((m) => m.providerId)).toEqual(['xai', 'custom_anthropic']);
        // Known lists are not asked for again.
        await choose('xai');
        expect(lists()).toHaveLength(2);
        expect(request).not.toHaveBeenCalled();
      });

      it('not without a key or address, nor for hosted diagnosis', async () => {
        const before = lists().length;
        for (const m of PROVIDER_META.filter((m) => m.id !== 'gemini')) await choose(m.id);
        type('baseUrl', 'https://h.test');
        await leave('baseUrl');
        expect(lists()).toHaveLength(before);
      });

      it('once a key or address has been entered', async () => {
        await choose('openai');
        const before = lists().length;
        models('a');
        type('apiKey', 'typed');
        expect(lists()).toHaveLength(before);
        await leave('apiKey');
        expect(offered()).toEqual(['a']);
        models('b');
        type('baseUrl', 'https://proxy.test/v1');
        expect(select().hidden).toBe(true);
        await leave('baseUrl');
        expect([offered(), input('model').value]).toEqual([['b'], 'gpt-4.1-mini']);
      });

      it('after saving has granted access', async () => {
        await choose('deepseek');
        type('apiKey', 'k');
        await leave('apiKey');
        expect(select().hidden).toBe(true);
        models('deepseek-chat');
        await save();
        expect([status(), select().hidden]).toEqual(['已保存', false]);
      });

      it('and fails in silence', async () => {
        for (const answer of [{ ok: false, errorCode: 'permission' }, { ok: false, errorCode: 'http', errorMessage: 'HTTP 404' }, null]) {
          reply = () => answer;
          await open({ providers: { gemini: { apiKey: 'k' } } });
          expect([lists().length, status(), select().hidden, input('model').disabled]).toEqual([1, '', true, false]);
        }
        reply = () => Promise.reject(new Error('worker gone'));
        await open({ providers: { gemini: { apiKey: 'k' } } });
        expect(status()).toBe('');
      });

      it('and ignores answers that come too late', async () => {
        const answers: ((r: unknown) => void)[] = [];
        reply = () => new Promise((r) => answers.push(r));
        await open({ providers: { gemini: { apiKey: 'k' } } });
        type('baseUrl', 'https://new.test');
        answers[0]!({ ok: true, models: ['old-host'] });
        await flush();
        expect(select().hidden).toBe(true);
        await leave('baseUrl');
        type('apiKey', 'k2');
        await leave('apiKey');
        answers[2]!({ ok: true, models: ['new-key'] });
        answers[1]!({ ok: true, models: ['old-key'] });
        await flush();
        expect(offered()).toEqual(['new-key']);
      });
    });
  });
});
