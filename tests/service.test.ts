import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShieldService } from '../src/background/service';
import { ProviderError } from '../src/providers/errors';
import type { TabPush } from '../src/shared/messages';
import type { Dashboard, DiagnosisResult, PostInput, ProviderConfig, ScanItem, ScanRequest, Settings } from '../src/shared/types';
import { MemoryKV, req, result } from './helpers';

type Reply = (posts: PostInput[]) => DiagnosisResult[] | Promise<DiagnosisResult[]>;
const all = (score: number): Reply => (posts) => posts.map((p) => result(p.postId, score));

describe('ShieldService', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 27, 12) }));
  afterEach(() => void vi.useRealTimers());

  interface Options {
    kv?: MemoryKV;
    apiKey?: string;
    reply?: Reply;
    hasAccess?: (origin: string) => Promise<boolean>;
    sleep?: () => Promise<void>;
    listModels?: () => Promise<string[]>;
  }
  function setup({ kv = new MemoryKV(), apiKey = 'k', reply = all(88), hasAccess, sleep, listModels = async () => ['m1'] }: Options = {}) {
    if (!kv.data.has('settings')) kv.data.set('settings', JSON.stringify({ providers: { gemini: { apiKey } } }));
    const provider = { reply, batches: [] as string[][], keys: [] as string[] };
    const pushes: TabPush[] = [];
    const models: ProviderConfig[] = [];
    const onBusy = vi.fn();
    const service = new ShieldService({
      kv,
      push: (m) => void pushes.push(m),
      onBusy,
      sleep: sleep ?? (async () => undefined),
      hasAccess,
      createProvider: (id, config) => ({
        id,
        diagnoseBatch: async (posts) => {
          provider.batches.push(posts.map((p) => p.postId));
          provider.keys.push(config.apiKey);
          return provider.reply(posts);
        },
        testConnection: async () => ({ ok: true, latencyMs: 1 }),
        listModels: async () => {
          models.push(config);
          return listModels();
        },
      }),
    });
    const scan = async (...requests: ScanRequest[]) =>
      (await service.handleContent({ type: 'content:scan', requests })) as ScanItem[];
    return {
      kv,
      service,
      provider,
      models,
      pushes,
      onBusy,
      scan,
      settle: () => vi.advanceTimersByTimeAsync(2000),
      dashboard: async () => (await service.handlePage({ type: 'page:dashboard' })) as Dashboard,
      set: (patch: Partial<Settings>) => service.handlePage({ type: 'page:settings', patch }),
      account: (action: 'block' | 'unblock' | 'whitelist' | 'unwhitelist', handle: string) =>
        service.handleContent({ type: 'content:account', action, handle }),
      results: () => pushes.flatMap((p) => (p.type === 'push:results' ? p.items : [])),
    };
  }

  it('classifies once, then serves the cache across restarts', async () => {
    const s = setup();
    expect(await s.scan(req('1'), req('2'), req('1'))).toEqual(
      ['1', '2', '1'].map((postId) => ({ postId, status: 'pending' })),
    );
    await s.settle();
    expect(s.provider.batches).toEqual([['1', '2']]);
    expect(s.results()[0]).toMatchObject({ postId: '1', status: 'result', record: { score: 88, source: 'gemini', model: 'gemini-2.5-flash' } });
    expect(s.onBusy).toHaveBeenLastCalledWith(false);

    const again = setup({ kv: s.kv });
    expect((await again.scan(req('1')))[0]).toMatchObject({ status: 'result', record: { score: 88, cached: true } });
    await again.settle();
    expect(again.provider.batches).toEqual([]);
    expect((await again.dashboard()).stats).toEqual({ scanned: 2, flagged: 2, cacheHits: 1 });
  });

  it('starts afresh after an upgrade from v0.1.1', async () => {
    const at = Date.now() - 1000;
    const kv = new MemoryKV();
    const accountStats = { bot: { hits: [{ id: '9', at }] } };
    const lists = { whitelist: ['friend'], blocklist: [] };
    await kv.set({
      settings: { threshold: 75, mode: 'fold', providers: { gemini: { apiKey: 'k' } } },
      lists,
      accountStats,
      'pc:1': { ...result('1', 24), source: 'gemini', cachedAt: at, lastAccessedAt: at },
      'pc:2': { ...result('2', 38), source: 'gemini', cachedAt: at, lastAccessedAt: at },
    });
    const s = setup({ kv, reply: all(70) });
    expect(await s.dashboard()).toMatchObject({ cacheCount: 0, settings: { threshold: 65, mode: 'fold' } });
    // Old rows go by themselves, before anything is scanned.
    await s.settle();
    expect([...kv.data.keys()].sort()).toEqual(['accountStats', 'lists', 'settings']);
    expect((await kv.get(['accountStats', 'lists']))).toEqual({ accountStats, lists });

    expect((await s.scan(req('1')))[0]!.status).toBe('pending');
    await s.settle();
    expect(s.results()[0]).toMatchObject({ postId: '1', record: { score: 70, verdict: 'ai' } });
    expect((await s.dashboard()).stats).toMatchObject({ scanned: 1, flagged: 1 });
  });

  it('keeps a threshold of 75 that was chosen after the upgrade', async () => {
    const s = setup();
    await s.set({ threshold: 75 });
    expect((await setup({ kv: s.kv }).dashboard()).settings.threshold).toBe(75);
  });

  it('limits what is sent to the classifier', async () => {
    let sent: PostInput[] = [];
    const s = setup({ reply: (posts) => all(5)((sent = posts)) });
    const long = 'word '.repeat(400);
    await s.scan(req('1', { text: long, quotedText: long, replyToText: long }), req('2', { text: long.slice(0, 1400) }));
    await s.settle();
    expect(sent.map((p) => [p.text.length, p.quotedText?.length, p.replyToText?.length])).toEqual([
      [1500, 500, 500],
      [1400, undefined, undefined],
    ]);
  });

  it('spends nothing on leaks, short posts, listed accounts or native labels', async () => {
    const s = setup();
    await s.account('whitelist', '@Friend');
    await s.account('block', 'spammer');
    const items = await s.scan(
      req('1', { text: '当然，以下是一条推文：保持热爱' }),
      req('2', { text: 'gm' }),
      req('3', { authorHandle: 'Friend' }),
      req('4', { authorHandle: 'spammer' }),
      req('5', {}, { nativeAiLabel: true }),
    );
    expect(items.map((i) => (i.status === 'result' ? i.record.source : i.status))).toEqual([
      'heuristic', 'skipped', 'whitelisted', 'blocklist', 'native_label',
    ]);
    await s.settle();
    expect(s.provider.batches).toEqual([]);
    expect((await s.dashboard()).stats).toMatchObject({ scanned: 3, flagged: 3 });
  });

  it('escalates an account on its third AI post and answers the fourth locally', async () => {
    const s = setup();
    await s.scan(...['1', '2', '3'].map((id) => req(id, { authorHandle: 'SlopBot' })));
    await s.settle();
    expect((await s.dashboard()).escalated).toEqual([{ handle: 'slopbot', hits: 3 }]);
    const fourth = await s.scan(req('4', { authorHandle: 'slopbot' }));
    expect(fourth[0]).toMatchObject({ status: 'result', record: { score: 90, source: 'repeat_offender' } });
    expect(s.provider.batches).toHaveLength(1);

    await s.account('whitelist', 'slopbot');
    await s.account('unwhitelist', 'slopbot');
    expect((await s.scan(req('5', { authorHandle: 'slopbot' })))[0]!.status).toBe('pending');
  });

  it('respects the escalation switch and trigger count', async () => {
    const s = setup();
    await s.set({ escalationThreshold: 2 });
    await s.scan(req('1'), req('2'));
    await s.settle();
    expect((await s.scan(req('3')))[0]).toMatchObject({ record: { source: 'repeat_offender' } });
    await s.set({ escalationEnabled: false });
    expect((await s.scan(req('3')))[0]!.status).toBe('pending');
  });

  it('re-diagnosis bypasses the cache, overwrites it and corrects the counters', async () => {
    const s = setup();
    await s.scan(req('1'));
    await s.settle();
    s.provider.reply = all(10);
    expect((await s.scan(req('1', {}, { manual: true, force: true })))[0]!.status).toBe('pending');
    await s.settle();
    expect((await s.scan(req('1')))[0]).toMatchObject({ record: { score: 10 } });
    expect((await s.dashboard()).stats).toMatchObject({ scanned: 1, flagged: 0 });
  });

  it('diagnoses a short post on request, without waiting for a batch', async () => {
    const s = setup();
    await s.scan(req('1', { text: 'gm' }, { manual: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.provider.batches).toEqual([['1']]);
  });

  it('keeps the valid part of a partial reply', async () => {
    const s = setup({ reply: (posts) => posts.slice(1).map((p) => result(p.postId, 20)) });
    await s.scan(req('1'), req('2'), req('3'));
    await s.settle();
    expect(s.results().map((i) => i.status)).toEqual(['error', 'result', 'result']);
    expect(s.provider.batches).toHaveLength(1);
  });

  it('without a key, runs Stage 1 only', async () => {
    const s = setup({ apiKey: '' });
    expect(await s.scan(req('1'))).toEqual([{ postId: '1', status: 'error', code: 'noApiKey' }]);
    expect((await s.dashboard()).problem).toBe('noApiKey');
    expect(s.provider.batches).toEqual([]);
  });

  it('stops auto-scan after an auth failure until the provider is changed', async () => {
    const s = setup({
      reply: () => {
        throw new ProviderError('authFailed', 401);
      },
    });
    await s.scan(...Array.from({ length: 20 }, (_, i) => req(String(i))));
    await s.settle();
    expect(s.provider.batches.length).toBeLessThanOrEqual(2);
    expect(new Set(s.results().map((r) => r.postId)).size).toBe(20);
    expect((await s.scan(req('x')))[0]).toMatchObject({ status: 'error', code: 'authFailed' });
    expect((await setup({ kv: s.kv }).dashboard()).problem).toBe('authFailed');

    s.provider.reply = all(5);
    await s.set({ providers: { gemini: { baseUrl: 'https://g.test', apiKey: 'new', model: 'm' } } });
    expect((await s.scan(req('x')))[0]!.status).toBe('pending');
  });

  it('cools down for 30 s after persistent 429s', async () => {
    const s = setup({
      reply: () => {
        throw new ProviderError('rateLimited', 429);
      },
    });
    await s.scan(req('1'));
    await s.settle();
    expect(s.provider.batches).toHaveLength(3);
    expect((await s.scan(req('2')))[0]).toMatchObject({ code: 'rateLimited' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await s.dashboard()).problem).toBeUndefined();
    expect((await s.scan(req('2')))[0]!.status).toBe('pending');
  });

  it('pauses after three failed batches of any kind', async () => {
    const s = setup({
      reply: () => {
        throw new ProviderError('http', 404);
      },
    });
    for (const id of ['1', '2', '3']) {
      await s.scan(req(id));
      await s.settle();
    }
    expect((await s.scan(req('4')))[0]).toMatchObject({ status: 'error', code: 'http' });
    expect(s.provider.batches).toHaveLength(3);
  });

  it('never exposes provider settings to content scripts', async () => {
    const s = setup({ apiKey: 'sk-secret' });
    const view = await s.service.handleContent({ type: 'content:view' });
    await s.account('block', 'x');
    await s.set({ threshold: 60 });
    await s.scan(req('1'));
    await s.settle();
    expect(JSON.stringify([view, s.pushes])).not.toMatch(/sk-secret|apiKey|baseUrl/);
    expect(s.pushes.at(-2)).toMatchObject({ type: 'push:view', view: { threshold: 60, blocklist: ['x'] } });
  });

  describe('host permission', () => {
    const custom = { activeProvider: 'custom_api', providers: { custom_api: { baseUrl: 'https://api.test/v1', apiKey: '', model: '' } } };

    it('is checked before any request, and reported as such', async () => {
      let granted = false;
      const hasAccess = vi.fn(async (origin: string) => granted || !origin.includes('api.test'));
      const s = setup({ hasAccess });
      await s.set(custom);
      expect(hasAccess).toHaveBeenLastCalledWith('https://api.test/*');
      expect((await s.dashboard()).problem).toBe('permission');
      for (const flags of [{}, { manual: true }]) {
        expect((await s.scan(req('1', {}, flags)))[0]).toEqual({ postId: '1', status: 'error', code: 'permission' });
      }
      expect(await s.service.handlePage({ type: 'page:testProvider', providerId: 'custom_api', config: custom.providers.custom_api }))
        .toMatchObject({ ok: false, errorCode: 'permission' });
      expect((await setup({ kv: s.kv, hasAccess }).dashboard()).problem).toBe('permission');

      granted = true;
      s.pushes.length = 0;
      await s.service.permissionsChanged();
      expect(s.pushes).toEqual([expect.objectContaining({ type: 'push:view' })]);
      expect((await s.dashboard()).problem).toBeUndefined();
      expect((await s.scan(req('1')))[0]!.status).toBe('pending');
      expect(s.provider.batches).toEqual([]);
    });

    it('revoked while posts are queued stops the request without a cooldown', async () => {
      let granted = true;
      const s = setup({ hasAccess: async () => granted });
      await s.scan(req('1'));
      granted = false;
      await s.settle();
      expect(s.provider.batches).toEqual([]);
      expect(s.results()).toEqual([{ postId: '1', status: 'error', code: 'permission' }]);
      granted = true;
      await s.service.permissionsChanged();
      expect((await s.dashboard()).problem).toBeUndefined();
    });
  });

  describe('switching off', () => {
    /** Two batches in flight that only answer on demand, with more waiting behind them. */
    async function backlog(over: Options = {}) {
      const answers: (() => void)[] = [];
      const s = setup({ reply: (posts) => new Promise((r) => answers.push(() => r(all(88)(posts) as DiagnosisResult[]))), ...over });
      await s.scan(...Array.from({ length: 20 }, (_, i) => req(String(i))));
      await vi.advanceTimersByTimeAsync(0);
      expect(s.provider.batches).toHaveLength(2);
      return { ...s, answer: () => answers.splice(0).forEach((f) => f()) };
    }
    const cancelled = (items: ScanItem[]) => items.filter((i) => i.status === 'cancelled').length;

    it.each(['enabled', 'autoScan'] as const)('%s drops the queue', async (key) => {
      const s = await backlog();
      const sent = s.provider.batches.flat().length;
      await s.set({ [key]: false });
      expect(cancelled(s.results())).toBe(20 - sent);
      s.answer();
      await s.settle();
      expect(s.provider.batches).toHaveLength(2);
      expect(s.results()).toHaveLength(20);
      expect(s.onBusy).toHaveBeenLastCalledWith(false);

      await s.set({ [key]: true });
      expect((await s.scan(req('19', { authorHandle: 'bob' })))[0]!.status).toBe('pending');
    });

    it('autoScan spares a queued click, enabled does not', async () => {
      for (const [key, batches] of [['autoScan', 3], ['enabled', 2]] as const) {
        const s = await backlog();
        await s.scan(req('clicked', {}, { manual: true }));
        await s.set({ [key]: false });
        s.answer();
        await s.settle();
        expect(s.provider.batches).toHaveLength(batches);
      }
    });

    it('stops the retries of a batch in flight', async () => {
      let wake!: () => void;
      const s = setup({
        reply: () => {
          throw new ProviderError('network');
        },
        sleep: () => new Promise((r) => (wake = r)),
      });
      await s.scan(req('1'));
      await s.settle();
      await s.set({ autoScan: false });
      wake();
      await s.settle();
      expect(s.provider.batches).toHaveLength(1);
      expect(s.results()).toEqual([{ postId: '1', status: 'cancelled' }]);
      expect(await s.scan(req('2'))).toEqual([{ postId: '2', status: 'cancelled' }]);
    });
  });

  it.each([
    ['authFailed', 401],
    ['rateLimited', 429],
  ] as const)('a late %s from the previous key does not touch the new one', async (code, status) => {
    let fail!: () => void;
    const s = setup({ apiKey: 'old', reply: () => new Promise((_, reject) => (fail = () => reject(new ProviderError(code, status, 60_000)))) });
    await s.scan(req('1'));
    await s.settle();
    s.provider.reply = all(12);
    await s.set({ providers: { gemini: { baseUrl: 'https://g.test', apiKey: 'new', model: 'm' } } });
    fail();
    await s.settle();
    expect((await s.dashboard()).problem).toBeUndefined();
    expect(s.provider.keys).toEqual(['old', 'new']);
    expect(s.results()).toEqual([expect.objectContaining({ postId: '1', status: 'result' })]);
  });

  it('a late success with the previous key does not vouch for the new one', async () => {
    const answers: { ok(): void; fail(): void }[] = [];
    const s = setup({
      reply: (posts) =>
        new Promise((resolve, reject) =>
          answers.push({ ok: () => resolve(all(5)(posts)), fail: () => reject(new ProviderError('authFailed', 401)) }),
        ),
    });
    await s.scan(req('1'));
    await s.settle();
    await s.set({ providers: { gemini: { baseUrl: 'https://g.test', apiKey: 'bad', model: 'm' } } });
    await s.scan(req('2'));
    await s.settle();
    answers[1]!.fail();
    await s.settle();
    answers[0]!.ok();
    await s.settle();
    expect((await s.dashboard()).problem).toBe('authFailed');
  });

  it('marks only failures that reached the provider as attempts', async () => {
    const s = setup({
      reply: () => {
        throw new ProviderError('authFailed', 401);
      },
    });
    await s.scan(...Array.from({ length: 20 }, (_, i) => req(String(i))));
    await s.settle();
    const attempted = s.results().filter((i) => i.status === 'error' && i.attempted);
    expect(attempted).toHaveLength(s.provider.batches.flat().length);
    expect(attempted.length).toBeLessThan(20);
    expect((await s.scan(req('x')))[0]).not.toHaveProperty('attempted');
  });

  it('tells open pages when repeat-offender rules are relaxed', async () => {
    const s = setup();
    const resets = async (patch: Partial<Settings>) => {
      s.pushes.length = 0;
      await s.set(patch);
      return s.pushes.filter((p) => p.type === 'push:accountReset');
    };
    expect(await resets({ escalationThreshold: 5 })).toEqual([{ type: 'push:accountReset' }]);
    expect(await resets({ escalationThreshold: 3 })).toEqual([]);
    expect(await resets({ threshold: 60 })).toEqual([]);
    expect(await resets({ escalationEnabled: false })).toEqual([{ type: 'push:accountReset' }]);
  });

  it('retries failed storage writes by itself', async () => {
    const s = setup();
    await s.scan(req('1'));
    s.kv.failing = true;
    await s.settle();
    expect([...s.kv.data.keys()]).toEqual(['settings']);
    s.kv.failing = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect([...s.kv.data.keys()].sort()).toEqual(['accountStats', 'dailyStats', 'pc:v2:1', 'settings']);
  });

  describe('failure details', () => {
    const broke = () => {
      throw new ProviderError('http', 402, undefined, 'No balance');
    };
    const detail = 'HTTP 402 · No balance';

    it('reach the page and, across restarts, the popup', async () => {
      const s = setup({ reply: broke });
      await s.scan(req('1'));
      await s.settle();
      expect(s.results()).toEqual([{ postId: '1', status: 'error', code: 'http', detail, attempted: true }]);
      const seen = await setup({ kv: s.kv }).dashboard();
      expect([seen.problem, seen.lastError]).toEqual([undefined, { code: 'http', detail }]);

      for (const id of ['2', '3']) {
        await s.scan(req(id));
        await s.settle();
      }
      expect((await s.scan(req('4')))[0]).toEqual({ postId: '4', status: 'error', code: 'http', detail });
      expect((await s.dashboard()).problem).toBe('http');
    });

    it('are forgotten on success and when the provider changes', async () => {
      const s = setup({ reply: broke });
      await s.scan(req('1'));
      await s.settle();
      s.provider.reply = all(5);
      await s.scan(req('2'));
      await s.settle();
      expect((await s.dashboard()).lastError).toBeUndefined();

      s.provider.reply = broke;
      await s.scan(req('3'));
      await s.settle();
      expect((await s.dashboard()).lastError).toBeDefined();
      await s.set({ threshold: 60 });
      expect((await s.dashboard()).lastError).toBeDefined();
      await s.set({ activeProvider: 'custom_api' });
      expect((await s.dashboard()).lastError).toBeUndefined();
    });

    it('do not explain an unrelated problem', async () => {
      let granted = true;
      const s = setup({ reply: broke, hasAccess: async () => granted });
      await s.scan(req('1'));
      await s.settle();
      granted = false;
      await s.service.permissionsChanged();
      expect((await s.scan(req('2')))[0]).toEqual({ postId: '2', status: 'error', code: 'permission' });
    });
  });

  describe('custom headers', () => {
    const openai = (value: string) => ({
      activeProvider: 'openai_compatible',
      providers: { openai_compatible: { baseUrl: 'https://o.test/v1', apiKey: 'k', model: 'm', headers: [{ name: 'X-Session', value }] } },
    });

    it('count as a provider change', async () => {
      const s = setup({
        reply: () => {
          throw new ProviderError('authFailed', 401);
        },
      });
      await s.set(openai('one'));
      await s.scan(req('1'));
      await s.settle();
      expect((await s.dashboard()).problem).toBe('authFailed');
      s.provider.reply = all(5);
      await s.set(openai('two'));
      expect((await s.dashboard()).problem).toBeUndefined();
      expect((await s.scan(req('1')))[0]!.status).toBe('pending');
    });

    it('are persisted but never shown to content scripts', async () => {
      const s = setup();
      await s.set(openai('session-secret'));
      expect((await setup({ kv: s.kv }).dashboard()).settings.providers.openai_compatible!.headers).toEqual([
        { name: 'X-Session', value: 'session-secret' },
      ]);
      const answers = [await s.service.handleContent({ type: 'content:view' }), await s.scan(req('1'))];
      await s.settle();
      expect(JSON.stringify([answers, s.pushes])).not.toMatch(/session-secret|x-session|headers/i);
    });
  });

  it('goes on with an active v0.1.2 OpenAI-compatible provider and persists it on the next change', async () => {
    const config = {
      baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
      apiKey: 'test-oc',
      model: 'glm-x',
      headers: [{ name: 'x-opencode-session', value: 'ses_test' }],
    };
    const kv = new MemoryKV();
    kv.data.set('settings', JSON.stringify({ rubricVersion: 2, activeProvider: 'openai_compatible', providers: { openai_compatible: config } }));
    const asked: string[] = [];
    const s = setup({ kv, hasAccess: async (origin) => !!asked.push(origin) });
    await s.scan(req('1'));
    await s.settle();
    expect(s.results()[0]).toMatchObject({ status: 'result', record: { source: 'openai_compatible', model: 'glm-x' } });
    expect(s.provider.keys).toEqual(['test-oc']);
    expect(new Set(asked)).toEqual(new Set(['https://opencode.ai/*']));
    await s.set({ mode: 'fold' });
    const { settings } = await setup({ kv }).dashboard();
    expect([settings.activeProvider, settings.providers.openai_compatible]).toEqual(['openai_compatible', config]);
  });

  describe('model list', () => {
    const config: ProviderConfig = { baseUrl: 'https://o.test/v1', apiKey: 'k', model: '', headers: [{ name: 'X-A', value: '1' }] };
    const list = (s: ReturnType<typeof setup>, over: Partial<ProviderConfig> = {}) =>
      s.service.handlePage({ type: 'page:listModels', providerId: 'openai_compatible', config: { ...config, ...over } });

    it('is fetched with the unsaved configuration', async () => {
      const s = setup();
      expect(await list(s)).toEqual({ ok: true, models: ['m1'] });
      expect(s.models).toEqual([config]);
    });

    it('is not requested without host access, a key, or with bad headers', async () => {
      const s = setup({ hasAccess: async (origin) => !origin.includes('o.test') });
      expect(await list(s)).toEqual({ ok: false, errorCode: 'permission' });
      expect(await list(s, { apiKey: '' })).toEqual({ ok: false, errorCode: 'noApiKey' });
      const bad = { ...config, headers: [{ name: 'X-A', value: 'a\r\nb' }] };
      expect(await list(s, bad)).toEqual({ ok: false, errorCode: 'invalidHeader' });
      expect(await s.service.handlePage({ type: 'page:testProvider', providerId: 'openai_compatible', config: { ...bad, model: 'm' } }))
        .toMatchObject({ ok: false, errorCode: 'invalidHeader' });
      expect(s.models).toEqual([]);
    });

    it('passes on why it failed', async () => {
      const s = setup({
        listModels: async () => {
          throw new ProviderError('http', 404, undefined, 'Not Found');
        },
      });
      expect(await list(s)).toEqual({ ok: false, errorCode: 'http', errorMessage: 'HTTP 404 · Not Found' });
      expect((await s.dashboard()).lastError).toBeUndefined();
    });
  });

  it('clears the cache', async () => {
    const s = setup();
    await s.scan(req('1'));
    await s.settle();
    expect((await s.dashboard()).cacheCount).toBe(1);
    await s.service.handlePage({ type: 'page:clearCache' });
    expect((await s.dashboard()).cacheCount).toBe(0);
    expect((await s.scan(req('1')))[0]!.status).toBe('pending');
  });
});
