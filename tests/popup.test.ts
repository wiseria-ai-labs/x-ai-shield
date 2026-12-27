// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/shared/settings';
import type { Dashboard } from '../src/shared/types';

const bar = () => document.querySelector<HTMLButtonElement>('.problem')!;

async function show(over: Partial<Dashboard>) {
  const dashboard: Dashboard = {
    settings: defaultSettings(),
    lists: { whitelist: [], blocklist: [] },
    escalated: [],
    stats: { scanned: 0, flagged: 0, cacheHits: 0 },
    cacheCount: 0,
    ...over,
  };
  vi.stubGlobal('chrome', {
    runtime: { sendMessage: async () => dashboard },
    storage: { local: { onChanged: { addListener: () => undefined } } },
  });
  vi.resetModules();
  await import('../src/pages/popup/main');
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => void (document.body.innerHTML = '<div id="app"></div>'));

it('shows nothing while all is well', async () => {
  await show({});
  expect(bar().hidden).toBe(true);
});

it('shows the last failure as text, paused or not', async () => {
  const detail = 'HTTP 402 · <img src=x>';
  for (const problem of [undefined, 'http'] as const) {
    await show({ problem, lastError: { code: 'http', detail } });
    expect(bar().hidden).toBe(false);
    expect(bar().querySelector('.what')!.textContent).toBe(`请求被拒绝${detail}`);
    expect(bar().querySelector('img')).toBeNull();
  }
});

it('says "cooling down" only while it is', async () => {
  const lastError = { code: 'rateLimited' } as const;
  await show({ problem: 'rateLimited', lastError });
  expect(bar().querySelector('.what')!.textContent).toBe('请求限流冷却中');
  await show({ lastError });
  expect(bar().querySelector('.what')!.textContent).toBe('请求过于频繁，请稍后重试');
});

it('does not attach the detail of another failure', async () => {
  await show({ problem: 'permission', lastError: { code: 'http', detail: 'HTTP 402' } });
  expect(bar().querySelector('.what')!.textContent).toBe('未授权访问该域名');
});

it.each([
  ['openrouter', 'x/y', 'OpenRouter · x/y'],
  ['custom_anthropic', 'm', '自定义 API · m'],
  ['custom_api', '', '托管诊断'],
])('names provider %s with model %j', async (id, model, label) => {
  const settings = defaultSettings();
  settings.activeProvider = id;
  settings.providers[id]!.model = model;
  await show({ settings });
  expect(document.querySelector('footer span')!.textContent).toBe(label);
});
