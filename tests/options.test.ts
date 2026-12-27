// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageMessage } from '../src/shared/messages';
import { normalizeSettings } from '../src/shared/settings';
import type { Dashboard, Settings } from '../src/shared/types';

describe('Options', () => {
  let settings: Settings;
  let sent: PageMessage[];
  let request: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    settings = normalizeSettings({ providers: { gemini: { apiKey: 'saved-key' } } });
    sent = [];
    request = vi.fn(async () => true);
    vi.stubGlobal('chrome', {
      runtime: {
        sendMessage: async (m: PageMessage): Promise<Dashboard> => {
          sent.push(m);
          if (m.type === 'page:settings') {
            settings = normalizeSettings({ ...settings, ...m.patch, providers: { ...settings.providers, ...m.patch.providers } });
          }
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
});
