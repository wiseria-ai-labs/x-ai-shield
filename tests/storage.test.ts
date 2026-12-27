import { describe, expect, it } from 'vitest';
import { ACCOUNT_TTL_MS, AccountStats } from '../src/background/accountStats';
import { DailyStats } from '../src/background/dailyStats';
import { POST_TTL_MS, PostCache } from '../src/background/postCache';
import { normalizeHandle } from '../src/shared/handles';
import { configProblem } from '../src/providers/config';
import { providerMeta } from '../src/providers/meta';
import { normalizeLists, normalizeSettings } from '../src/shared/settings';
import { effectiveVerdict } from '../src/shared/verdict';
import { MemoryKV, result } from './helpers';

const rec = (score = 80) => ({ ...result('x', score), source: 'gemini' });

describe('PostCache', () => {
  it('expires entries after the TTL, measured from diagnosis not access', () => {
    let now = 1000;
    const cache = new PostCache(new MemoryKV(), () => now);
    cache.set('1', rec());
    now += POST_TTL_MS - 1;
    expect(cache.get('1')).toMatchObject({ score: 80, cached: true });
    now += 1;
    expect(cache.get('1')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('evicts the least recently used entry', async () => {
    const kv = new MemoryKV();
    let now = 0;
    const cache = new PostCache(kv, () => ++now, 2);
    cache.set('a', rec());
    cache.set('b', rec());
    await cache.flush();
    cache.get('a');
    cache.set('c', rec());
    await cache.flush();
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBeDefined();
    expect([...kv.data.keys()].sort()).toEqual(['pc:v2:a', 'pc:v2:c']);
  });

  it('restores recency order and drops expired or corrupt rows on load', async () => {
    const kv = new MemoryKV();
    let now = 0;
    const first = new PostCache(kv, () => ++now);
    for (const id of ['a', 'b', 'c']) first.set(id, rec());
    first.get('a');
    await first.flush();
    await kv.set({ 'pc:v2:bad': { score: 'x' } });

    const second = new PostCache(kv, () => ++now, 2);
    second.load(await kv.get(null));
    await second.flush();
    expect([...kv.data.keys()].sort()).toEqual(['pc:v2:a', 'pc:v2:c']);
  });

  it('writes only what changed', async () => {
    const kv = new MemoryKV();
    const cache = new PostCache(kv);
    cache.set('a', rec());
    cache.set('b', rec());
    await cache.flush();
    kv.writes = [];
    cache.set('b', rec(10));
    await cache.flush();
    expect(kv.writes).toEqual(['pc:v2:b']);
    await cache.clear();
    expect(kv.data.size).toBe(0);
  });

  describe('rows from another prompt version', () => {
    const row = { ...rec(24), cachedAt: 1000, lastAccessedAt: 1000 };
    async function upgraded() {
      const kv = new MemoryKV();
      await kv.set({
        'pc:1890123456789012345': row,
        'pc:v1:2': row,
        'pc:v2:3': { ...row, score: 90 },
        accountStats: { bot: { hits: [] } },
        settings: { enabled: true },
      });
      const cache = new PostCache(kv, () => 2000);
      cache.load(await kv.get(null));
      return { kv, cache };
    }

    it('are never served, and are removed without touching anything else', async () => {
      const { kv, cache } = await upgraded();
      expect(cache.size).toBe(1);
      for (const id of ['1890123456789012345', '2', 'v1:2']) expect(cache.get(id)).toBeUndefined();
      expect(cache.get('3')).toMatchObject({ score: 90 });
      expect(cache.dirty).toBe(true);
      await cache.flush();
      expect([...kv.data.keys()].sort()).toEqual(['accountStats', 'pc:v2:3', 'settings']);
      expect(cache.dirty).toBe(false);
    });

    it('stay due for removal when the first attempt fails', async () => {
      const { kv, cache } = await upgraded();
      kv.failing = true;
      await expect(cache.flush()).rejects.toThrow('quota');
      kv.failing = false;
      await cache.flush();
      expect([...kv.data.keys()].filter((k) => k.startsWith('pc:'))).toEqual(['pc:v2:3']);
    });

    it('go with a cleared cache', async () => {
      const { kv, cache } = await upgraded();
      await cache.clear();
      expect([...kv.data.keys()].sort()).toEqual(['accountStats', 'settings']);
    });
  });
});

describe('storage failures', () => {
  it('keeps every store dirty until a write succeeds', async () => {
    const kv = new MemoryKV();
    const stores = [new PostCache(kv), new AccountStats(kv), new DailyStats(kv)] as const;
    stores[0].set('a', rec());
    stores[1].recordHit('bot', '1');
    stores[2].recordScan('1', true);
    kv.failing = true;
    for (const s of stores) await expect(s.flush()).rejects.toThrow('quota');
    kv.failing = false;
    for (const s of stores) await s.flush();
    expect([...kv.data.keys()].sort()).toEqual(['accountStats', 'dailyStats', 'pc:v2:a']);
  });

  it('still removes cleared rows when the first attempt fails', async () => {
    const kv = new MemoryKV();
    const cache = new PostCache(kv);
    cache.set('a', rec());
    await cache.flush();
    kv.failing = true;
    await expect(cache.clear()).rejects.toThrow('quota');
    expect(cache.size).toBe(0);
    kv.failing = false;
    await cache.flush();
    expect(kv.data.size).toBe(0);
  });

  it('does not let a flush in progress bring cleared rows back', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    class SlowRemove extends MemoryKV {
      override async remove(keys: string[]) {
        await gate;
        await super.remove(keys);
      }
    }
    const kv = new SlowRemove();
    const cache = new PostCache(kv, Date.now, 1);
    cache.set('evicted', rec());
    cache.set('kept', rec());
    const flushing = cache.flush();
    await Promise.resolve();
    const clearing = cache.clear();
    cache.set('new', rec());
    release();
    await Promise.all([flushing, clearing, cache.flush()]);
    expect([...kv.data.keys()]).toEqual(['pc:v2:new']);
  });
});

describe('AccountStats', () => {
  it('escalates on N distinct posts', () => {
    const s = new AccountStats(new MemoryKV());
    s.recordHit('bot', '1');
    s.recordHit('bot', '1');
    s.recordHit('bot', '2');
    expect(s.isEscalated('bot', 3)).toBe(false);
    s.recordHit('bot', '3');
    expect(s.isEscalated('bot', 3)).toBe(true);
    expect(s.escalated(3)).toEqual([{ handle: 'bot', hits: 3 }]);
    expect(s.isEscalated('bot', 4)).toBe(false);
  });

  it('forgets hits older than 30 days and cleared posts', () => {
    let now = 0;
    const s = new AccountStats(new MemoryKV(), () => now);
    s.recordHit('bot', '1');
    now = ACCOUNT_TTL_MS / 2;
    s.recordHit('bot', '2');
    expect(s.isEscalated('bot', 2)).toBe(true);
    now = ACCOUNT_TTL_MS;
    expect(s.isEscalated('bot', 2)).toBe(false);
    s.recordHit('bot', '3');
    s.removeHit('bot', '2');
    expect(s.isEscalated('bot', 2)).toBe(false);
  });

  it('caps accounts and survives a reload', async () => {
    const kv = new MemoryKV();
    let now = 0;
    const s = new AccountStats(kv, () => ++now, 2);
    s.recordHit('a', '1');
    s.recordHit('b', '1');
    s.recordHit('a', '2');
    s.recordHit('c', '1');
    await s.flush();
    const t = new AccountStats(kv, () => ++now);
    t.load(await kv.get(null));
    expect(t.escalated(1).map((x) => x.handle)).toEqual(['c', 'a']);
    t.reset('a');
    expect(t.isEscalated('a', 1)).toBe(false);
  });
});

describe('DailyStats', () => {
  it('deduplicates, unflags after a re-diagnosis, and resets at local midnight', async () => {
    const kv = new MemoryKV();
    let now = new Date(2026, 11, 27, 23, 59).getTime();
    const s = new DailyStats(kv, () => now);
    s.recordScan('1', true);
    s.recordScan('1', true);
    s.recordScan('2', false);
    s.recordCacheHit('1');
    expect(s.counts()).toEqual({ scanned: 2, flagged: 1, cacheHits: 1 });
    s.recordScan('1', false);
    expect(s.counts().flagged).toBe(0);
    await s.flush();

    const same = new DailyStats(kv, () => now);
    same.load(await kv.get(null));
    expect(same.counts().scanned).toBe(2);
    now += 2 * 60_000;
    expect(same.counts()).toEqual({ scanned: 0, flagged: 0, cacheHits: 0 });
  });
});

describe('settings', () => {
  it('has the agreed defaults', () => {
    expect(normalizeSettings(undefined)).toMatchObject({
      enabled: true,
      autoScan: true,
      mode: 'badge',
      threshold: 65,
      reasonLang: 'zh',
      escalationThreshold: 3,
      activeProvider: 'gemini',
      providers: { gemini: { model: 'gemini-2.5-flash', apiKey: '' } },
    });
  });
  it.each([
    ['the old default', { threshold: 75 }, 65],
    ['nothing stored', {}, 65],
    ['a lower choice', { threshold: 60 }, 60],
    ['a higher choice', { threshold: 90 }, 90],
    ['75 chosen on the current scale', { threshold: 75, rubricVersion: 2 }, 75],
  ])('threshold after an upgrade: %s', (_, stored, threshold) => {
    const s = normalizeSettings({ ...stored, mode: 'fold', providers: { gemini: { apiKey: 'k' } } });
    expect(s).toMatchObject({ threshold, mode: 'fold', providers: { gemini: { apiKey: 'k' } } });
    // Saving and loading again changes nothing.
    expect(normalizeSettings(s)).toEqual(s);
  });
  describe('providers after an upgrade from v0.1.2', () => {
    const SESSION = [{ name: 'x-opencode-session', value: 'ses_00000000-test' }, { name: 'X-Team', value: 'a' }];
    const untouched = {
      gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: '', model: 'gemini-2.5-flash' },
      openai_compatible: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'deepseek-v4.1-flash-fast', headers: [] as object[] },
      custom_api: { baseUrl: '', apiKey: '', model: '' },
    };
    /** What v0.1.2 wrote: always all three providers. */
    const v012 = (activeProvider: string, providers: Partial<typeof untouched> = {}) => ({
      enabled: true, autoScan: true, mode: 'fold', threshold: 75, rubricVersion: 2, reasonLang: 'en',
      escalationEnabled: true, escalationThreshold: 3, activeProvider, providers: { ...untouched, ...providers },
    });
    const upgraded = (stored: object) => {
      const s = normalizeSettings(stored);
      expect(normalizeSettings(JSON.parse(JSON.stringify(s)))).toEqual(s);
      expect(normalizeSettings(stored)).toEqual(s);
      return s;
    };

    it('keeps an active Gemini', () => {
      const gemini = { baseUrl: 'https://proxy.test/v1beta', apiKey: 'test-gemini', model: 'gemini-x' };
      const s = upgraded(v012('gemini', { gemini }));
      expect([s.activeProvider, s.providers.gemini]).toEqual(['gemini', gemini]);
      expect([s.threshold, s.mode, s.reasonLang]).toEqual([75, 'fold', 'en']);
    });

    it('keeps an active OpenCode Go setup with its key, model, URL and headers', () => {
      const openai_compatible = {
        baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions', apiKey: 'test-oc', model: 'glm-x', headers: SESSION,
      };
      const s = upgraded(v012('openai_compatible', { openai_compatible }));
      expect([s.activeProvider, s.providers.openai_compatible]).toEqual(['openai_compatible', openai_compatible]);
      expect(providerMeta('openai_compatible')).toMatchObject({ group: 'custom', protocol: 'openai' });
      expect(configProblem(s.activeProvider, s.providers.openai_compatible!)).toBeNull();
      // The new preset starts out empty; nothing is copied behind the user's back.
      expect(s.providers.opencode_go).toMatchObject({ apiKey: '', headers: [] });
    });

    it('keeps an active hosted API, and an inactive setup next to it', () => {
      const custom_api = { baseUrl: 'https://h.test/v1/diagnose', apiKey: 'test-h', model: 'v2' };
      const openai_compatible = { ...untouched.openai_compatible, apiKey: 'test-openai' };
      const s = upgraded(v012('custom_api', { custom_api, openai_compatible }));
      expect([s.activeProvider, s.providers.custom_api]).toEqual(['custom_api', { ...custom_api, headers: [] }]);
      expect(s.providers.openai_compatible).toEqual(openai_compatible);
    });

    it('clears defaults the user never touched, but not an active provider', () => {
      expect(upgraded(v012('gemini')).providers.openai_compatible).toEqual({ baseUrl: '', apiKey: '', model: '', headers: [] });
      expect(upgraded(v012('openai_compatible')).providers.openai_compatible).toEqual(untouched.openai_compatible);
      const { headers: _, ...v010 } = untouched.openai_compatible;
      expect(upgraded(v012('gemini', { openai_compatible: { ...v010, model: '', apiKey: 'k' } as never })).providers.openai_compatible)
        .toMatchObject({ baseUrl: 'https://api.openai.com/v1', apiKey: 'k', model: 'deepseek-v4.1-flash-fast' });
    });

    it('leaves alone what is saved afterwards, even if it equals an old default', () => {
      const first = upgraded(v012('gemini'));
      const providers = { ...first.providers, openai_compatible: untouched.openai_compatible as never };
      expect(upgraded({ ...first, providers }).providers.openai_compatible).toEqual(untouched.openai_compatible);
    });
  });

  it('repairs invalid values', () => {
    const s = normalizeSettings({ mode: 'x', threshold: 999, escalationThreshold: 0, activeProvider: 'nope' });
    expect([s.mode, s.threshold, s.escalationThreshold, s.activeProvider]).toEqual(['badge', 95, 2, 'gemini']);
    expect(normalizeLists({ whitelist: ['@Bob', 'bob', 'not valid!', 3] }).whitelist).toEqual(['bob']);
  });
  it('normalizes handles', () => {
    expect(normalizeHandle(' @Elon_Musk ')).toBe('elon_musk');
    expect(normalizeHandle('way_too_long_handle')).toBeNull();
  });
  it.each([
    [65, 65, 'ai'],
    [64, 65, 'uncertain'],
    [35, 65, 'uncertain'],
    [34, 65, 'human'],
    [35, 50, 'uncertain'],
    [34, 50, 'human'],
    [74, 75, 'uncertain'],
    [80, 95, 'uncertain'],
    [34, 95, 'human'],
  ])('score %i at threshold %i is %s', (score, threshold, v) => expect(effectiveVerdict(score, threshold)).toBe(v));
});
