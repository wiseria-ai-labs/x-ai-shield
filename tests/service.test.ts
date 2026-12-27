import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShieldService } from '../src/background/service';
import { ProviderError } from '../src/providers/errors';
import type { TabPush } from '../src/shared/messages';
import type { Dashboard, DiagnosisResult, PostInput, ScanItem, ScanRequest, Settings } from '../src/shared/types';
import { MemoryKV, req, result } from './helpers';

type Reply = (posts: PostInput[]) => DiagnosisResult[] | Promise<DiagnosisResult[]>;
const all = (score: number): Reply => (posts) => posts.map((p) => result(p.postId, score));

describe('ShieldService', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 27, 12) }));
  afterEach(() => void vi.useRealTimers());

  function setup({ kv = new MemoryKV(), apiKey = 'k', reply = all(88) }: { kv?: MemoryKV; apiKey?: string; reply?: Reply } = {}) {
    if (!kv.data.has('settings')) kv.data.set('settings', JSON.stringify({ providers: { gemini: { apiKey } } }));
    const provider = { reply, batches: [] as string[][] };
    const pushes: TabPush[] = [];
    const onBusy = vi.fn();
    const service = new ShieldService({
      kv,
      push: (m) => void pushes.push(m),
      onBusy,
      sleep: async () => undefined,
      createProvider: (id) => ({
        id,
        diagnoseBatch: async (posts) => {
          provider.batches.push(posts.map((p) => p.postId));
          return provider.reply(posts);
        },
        testConnection: async () => ({ ok: true, latencyMs: 1 }),
      }),
    });
    const scan = async (...requests: ScanRequest[]) =>
      (await service.handleContent({ type: 'content:scan', requests })) as ScanItem[];
    return {
      kv,
      service,
      provider,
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
