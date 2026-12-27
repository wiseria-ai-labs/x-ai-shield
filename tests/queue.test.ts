import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BatchQueue } from '../src/background/batchQueue';
import { withRetry } from '../src/background/retry';
import { ProviderError } from '../src/providers/errors';

const items = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ postId: String(from + i) }));

describe('BatchQueue', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup() {
    const batches: string[][] = [];
    const finish: (() => void)[] = [];
    const queue = new BatchQueue<{ postId: string }>({
      run: (b) => {
        batches.push(b.map((x) => x.postId));
        return new Promise((resolve) => finish.push(resolve));
      },
    });
    return { batches, finish, queue, tick: (ms = 0) => vi.advanceTimersByTimeAsync(ms) };
  }

  it('sends a full batch at once and a partial one after 400 ms', async () => {
    const { queue, batches, tick } = setup();
    items(1, 7).forEach((i) => queue.enqueue(i));
    await tick();
    expect(batches).toEqual([['1', '2', '3', '4', '5', '6']]);
    await tick(399);
    expect(batches).toHaveLength(1);
    await tick(1);
    expect(batches[1]).toEqual(['7']);
  });

  it('never runs more than two batches and grows a backlog batch to at most eight', async () => {
    const { queue, batches, finish, tick } = setup();
    items(1, 30).forEach((i) => queue.enqueue(i));
    await tick(1000);
    expect(batches).toHaveLength(2);
    finish[0]!();
    await tick();
    expect(batches).toHaveLength(3);
    expect(batches[2]).toHaveLength(8);
    expect(queue.idle).toBe(false);
  });

  it('ignores ids that are queued or in flight, and accepts them again afterwards', async () => {
    const { queue, batches, finish, tick } = setup();
    queue.enqueue({ postId: 'a' });
    queue.enqueue({ postId: 'a' });
    await tick(400);
    queue.enqueue({ postId: 'a' });
    queue.enqueue({ postId: 'a' }, true);
    await tick(1000);
    expect(batches).toEqual([['a']]);
    finish[0]!();
    await tick();
    expect(queue.idle).toBe(true);
    queue.enqueue({ postId: 'a' });
    await tick(400);
    expect(batches).toHaveLength(2);
  });

  it('puts urgent items first, alone, promoting ones already waiting', async () => {
    const { queue, batches, finish, tick } = setup();
    items(1, 12).forEach((i) => queue.enqueue(i));
    items(13, 15).forEach((i) => queue.enqueue(i));
    queue.enqueue({ postId: '15' }, true);
    await tick(400);
    expect(batches).toHaveLength(2);
    finish[0]!();
    finish[1]!();
    await tick();
    expect(batches.slice(2)).toEqual([['15'], ['13', '14']]);
  });

  it('keeps going when a batch rejects', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined);
    const queue = new BatchQueue<{ postId: string }>({ run, concurrency: 1 });
    items(1, 12).forEach((i) => queue.enqueue(i));
    await vi.advanceTimersByTimeAsync(400);
    expect(run).toHaveBeenCalledTimes(2);
    expect(queue.idle).toBe(true);
  });
});

describe('withRetry', () => {
  const attempt = async (error: ProviderError) => {
    const call = vi.fn().mockRejectedValue(error);
    const waits: number[] = [];
    await expect(withRetry(call, async (ms) => void waits.push(ms))).rejects.toBe(error);
    return { calls: call.mock.calls.length, waits };
  };

  it('backs off 2 s then 5 s on 429, then gives up', async () => {
    expect(await attempt(new ProviderError('rateLimited', 429))).toEqual({ calls: 3, waits: [2000, 5000] });
  });
  it('honours Retry-After, but leaves long waits to the cooldown', async () => {
    expect((await attempt(new ProviderError('rateLimited', 429, 3000))).waits).toEqual([3000, 3000]);
    expect((await attempt(new ProviderError('rateLimited', 429, 60_000))).calls).toBe(1);
  });
  it.each(['timeout', 'network', 'server', 'invalidResponse'] as const)('retries %s once', async (code) => {
    expect((await attempt(new ProviderError(code))).calls).toBe(2);
  });
  it.each(['authFailed', 'http'] as const)('never retries %s', async (code) => {
    expect((await attempt(new ProviderError(code))).calls).toBe(1);
  });
});
