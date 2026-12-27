// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Controller as ControllerType } from '../src/content/controller';
import type { ContentMessage } from '../src/shared/messages';
import type { ContentView, DiagnosisRecord, ErrorCode, ScanItem, ScanRequest } from '../src/shared/types';
import { timeline, tweetHtml, type TweetFixture } from './fixtures';
import { LONG, result } from './helpers';

const VIEW: ContentView = {
  enabled: true, autoScan: true, mode: 'badge', threshold: 75, lang: 'zh', whitelist: [], blocklist: [],
};
const tweet = (id: string, over: Partial<TweetFixture> = {}): TweetFixture => ({ id, handle: 'alice', html: LONG, ...over });
const record = (score: number, over: Partial<DiagnosisRecord> = {}): DiagnosisRecord => ({ ...result('', score), source: 'gemini', ...over });

/** Every element is on screen, like in a short timeline, except for those without a box. */
class FakeIO {
  constructor(private readonly cb: (e: unknown[]) => void) {}
  observe(target: Element) {
    queueMicrotask(() => this.cb([{ target, isIntersecting: !target.closest('[data-xas-view="hidden"]') }]));
  }
  unobserve() {}
  disconnect() {}
}

describe('Controller', () => {
  let controller: ControllerType;
  let sent: ContentMessage[];
  let answer: (r: ScanRequest) => ScanItem;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
    vi.stubGlobal('IntersectionObserver', FakeIO);
    history.replaceState(null, '', '/home');
    sent = [];
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(88) });
    const { Controller } = await import('../src/content/controller');
    controller = new Controller({
      send: async (m) => {
        sent.push(m);
        return (m.type === 'content:scan' ? m.requests.map(answer) : null) as never;
      },
    });
  });
  afterEach(() => {
    controller.deactivate();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  const settle = () => vi.advanceTimersByTimeAsync(400);
  async function start(html: string, view: Partial<ContentView> = {}) {
    document.body.innerHTML = html;
    controller.setView({ ...VIEW, ...view });
    await settle();
  }
  const card = (i = 0) => document.querySelectorAll('article')[i]!;
  const host = (kind: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[data-xas-host="${kind}"]`);
  const text = (kind: string, root?: ParentNode) => host(kind, root)?.shadowRoot!.querySelector('div,button')?.textContent;
  const click = (kind: string, selector: string, root?: ParentNode) =>
    host(kind, root)!.shadowRoot!.querySelector<HTMLElement>(selector)!.click();
  const scans = () => sent.flatMap((m) => (m.type === 'content:scan' ? m.requests : []));
  const failed = (postId: string, code: ErrorCode): ScanItem => ({ postId, status: 'error', code, attempted: true });
  const pushResult = (postId: string, r: DiagnosisRecord) =>
    controller.onPush({ type: 'push:results', items: [{ postId, status: 'result', record: r }] });

  it('labels a post right below its text', async () => {
    await start(timeline(tweet('1')));
    expect(text('chip')).toBe('AI 88%模板化对仗');
    expect(card().querySelector('[data-testid="tweetText"]')!.nextSibling).toBe(host('chip'));
    expect(host('shield')!.nextElementSibling!.getAttribute('data-testid')).toBe('caret');
  });

  it('puts the chip above the actions when there is no text', async () => {
    await start(timeline(tweet('1', { html: undefined, media: 'photo' })));
    expect(host('chip')!.nextElementSibling!.getAttribute('role')).toBe('group');
  });

  it('shows each verdict according to mode', async () => {
    const scores: Record<string, number> = { '1': 88, '2': 60, '3': 12 };
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(scores[r.post.postId]!) });
    await start(timeline(tweet('1'), tweet('2'), tweet('3')));
    const chips = () => [0, 1, 2].map((i) => text('chip', card(i)));
    const views = () => [0, 1, 2].map((i) => card(i).closest('[data-xas-view]')?.getAttribute('data-xas-view') ?? null);
    expect(chips()).toEqual(['AI 88%模板化对仗', '疑似 AI 60%模板化对仗', '真人 · AI 12%']);
    expect(views()).toEqual([null, null, null]);

    const before = sent.length;
    controller.setView({ ...VIEW, mode: 'fold' });
    expect(chips()).toEqual([undefined, '疑似 AI 60%模板化对仗', undefined]);
    expect(views()).toEqual(['folded', null, null]);
    expect(text('bar')).toBe('AI 88%模板化对仗@alice展开原文屏蔽账号');

    controller.setView({ ...VIEW, mode: 'hide' });
    expect(views()).toEqual(['hidden', null, null]);
    expect(card(0).isConnected).toBe(true);

    controller.setView({ ...VIEW, threshold: 90 });
    expect(chips()[0]).toBe('疑似 AI 88%模板化对仗');
    expect(views()).toEqual([null, null, null]);
    expect(sent).toHaveLength(before);
  });

  it('expands and collapses a folded post', async () => {
    await start(timeline(tweet('1')), { mode: 'fold' });
    click('bar', 'button:nth-of-type(2)');
    expect(card().hasAttribute('data-xas-view')).toBe(false);
    expect(text('chip')).toBe('AI 88%模板化对仗收起');
    click('chip', '.link');
    expect(card().getAttribute('data-xas-view')).toBe('folded');
  });

  it('never folds or hides the post a detail page is about', async () => {
    history.replaceState(null, '', '/alice/status/1');
    await start(timeline(tweet('1'), tweet('2')), { mode: 'hide' });
    expect(text('chip', card(0))).toContain('AI 88%');
    expect(card(1).closest('[data-xas-view="hidden"]')).not.toBeNull();
    expect(scans()[1]!.post).toMatchObject({ isReply: true, replyToText: LONG });
  });

  it('follows a recycled node to its new post', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    await start(timeline(tweet('1')));
    expect(text('chip')).toBe('诊断中…');
    const node = card();
    const tmp = document.createElement('div');
    tmp.innerHTML = tweetHtml(tweet('2', { handle: 'bob' }));
    node.replaceChildren(...tmp.firstElementChild!.childNodes);
    await settle();
    expect(node.getAttribute('data-xas-post-id')).toBe('2');

    // The answer for the post that used to be here must not land on the new one.
    pushResult('1', record(99));
    expect(text('chip', node)).toBe('诊断中…');
    pushResult('2', record(5));
    expect(text('chip', node)).toBe('真人 · AI 5%');
    expect(node.querySelectorAll('[data-xas-host="chip"]')).toHaveLength(1);
    expect(node.querySelectorAll('[data-xas-host="shield"]')).toHaveLength(1);
  });

  it('notices recycling that only rewrites links and text in place', async () => {
    await start(timeline(tweet('1')), { mode: 'hide' });
    expect(document.querySelector('[data-xas-view="hidden"]')).not.toBeNull();
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(3) });
    card().querySelectorAll('a[href*="/status/"]').forEach((a) => a.setAttribute('href', '/bob/status/2'));
    await settle();
    expect(document.querySelector('[data-xas-view]')).toBeNull();
    expect(scans().map((r) => r.post.postId)).toEqual(['1', '2']);
  });

  it('restores a known verdict instantly when a post scrolls back, counting one cache hit', async () => {
    await start(timeline(tweet('1')));
    const main = document.querySelector('main')!;
    const saved = main.innerHTML;
    main.innerHTML = '';
    await settle();
    main.innerHTML = saved.replace(/<div data-xas-host[^>]*><\/div>/g, '');
    await vi.advanceTimersByTimeAsync(20);
    expect(text('chip')).toContain('AI 88%');
    await settle();
    expect(scans()).toHaveLength(1);
    expect(sent.filter((m) => m.type === 'content:touch')).toEqual([{ type: 'content:touch', postIds: ['1'] }]);
  });

  it('re-attaches the chip when X re-renders the text', async () => {
    await start(timeline(tweet('1')));
    card().querySelector('.text-wrap')!.innerHTML = `<div data-testid="tweetText">${LONG}</div>`;
    await settle();
    expect(text('chip')).toContain('AI 88%');
    expect(scans()).toHaveLength(1);
  });

  it('diagnoses on demand with auto-scan off', async () => {
    await start(timeline(tweet('1', { html: 'gm' })), { autoScan: false });
    expect(sent).toEqual([]);
    expect(host('chip')).toBeNull();
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(scans()).toEqual([expect.objectContaining({ manual: true, force: false })]);
    expect(text('chip')).toBe('诊断中…');
    pushResult('1', record(20));
    expect(text('chip')).toBe('真人 · AI 20%');
  });

  it('stays silent about automatic failures but reports manual ones', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'noApiKey' });
    await start(timeline(tweet('1')));
    expect(host('chip')).toBeNull();
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(text('chip')).toBe('未配置 Key');
    click('chip', '.chip');
    expect(sent.at(-1)).toEqual({ type: 'content:openOptions' });
  });

  it('explains a failure in the tooltip, as text', async () => {
    const detail = 'HTTP 402 · <img src=x>';
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'http', detail, attempted: true });
    await start(timeline(tweet('1')), { autoScan: false });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(text('chip')).toBe('诊断失败请求被拒绝');
    expect(host('chip')!.shadowRoot!.querySelector('.chip')!.getAttribute('title')).toBe(`请求被拒绝 · ${detail}`);
  });

  it('explains a failed re-diagnosis in the open popover', async () => {
    await start(timeline(tweet('1')));
    click('chip', '.chip');
    const failure = () => host('popover')!.shadowRoot!.querySelector('.failure');
    expect(failure()).toBeNull();
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'http', detail: 'HTTP 402 · <img src=x>', attempted: true });
    click('popover', '[data-action="rediagnose"]');
    await vi.advanceTimersByTimeAsync(0);
    expect(failure()!.textContent).toBe('请求被拒绝 · HTTP 402 · <img src=x>');
    expect(failure()!.children).toHaveLength(0);
    pushResult('1', record(88));
    expect(failure()).toBeNull();
  });

  it('gives up on a post that keeps failing', async () => {
    answer = (r) => {
      setTimeout(() => controller.onPush({ type: 'push:results', items: [failed(r.post.postId, 'http')] }), 100);
      return { postId: r.post.postId, status: 'pending' };
    };
    await start(timeline(tweet('1')));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(scans()).toHaveLength(3);
  });

  it('waits out a long cooldown without giving up', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'rateLimited' });
    await start(timeline(tweet('1')));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(scans().length).toBeGreaterThan(3);
    expect(scans().length).toBeLessThan(12);
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(88) });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(text('chip')).toContain('AI 88%');
  });

  describe('after the cache is cleared', () => {
    it('still diagnoses a post on screen, once', async () => {
      await start(timeline(tweet('1')), { autoScan: false });
      controller.onPush({ type: 'push:cacheCleared' });
      answer = (r) => ({ postId: r.post.postId, status: 'pending' });
      controller.setView(VIEW);
      await vi.advanceTimersByTimeAsync(6000);
      expect(scans()).toHaveLength(1);
      pushResult('1', record(88));
      expect(text('chip')).toContain('AI 88%');
    });

    it('still caps the attempts for a failing post', async () => {
      answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'http', attempted: true });
      await start(timeline(tweet('1')));
      controller.onPush({ type: 'push:cacheCleared' });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(scans()).toHaveLength(3);
    });

    it('still applies account changes to posts on screen', async () => {
      answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(90, { source: 'repeat_offender' }) });
      await start(timeline(tweet('1')));
      controller.onPush({ type: 'push:cacheCleared' });
      answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(5) });
      controller.onPush({ type: 'push:accountReset', handle: 'alice' });
      await settle();
      expect(text('chip')).toBe('真人 · AI 5%');
    });

    it('keeps the badge on screen but diagnoses afresh when the post comes back', async () => {
      await start(timeline(tweet('1')));
      controller.onPush({ type: 'push:cacheCleared' });
      await vi.advanceTimersByTimeAsync(3000);
      expect(text('chip')).toContain('AI 88%');
      expect(scans()).toHaveLength(1);
      const main = document.querySelector('main')!;
      const saved = timeline(tweet('1'));
      main.innerHTML = '';
      await settle();
      main.outerHTML = saved;
      await vi.advanceTimersByTimeAsync(1500);
      expect(scans()).toHaveLength(2);
    });
  });

  it('drops repeat-offender verdicts of every account when the rules change', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(90, { source: 'repeat_offender' }) });
    await start(timeline(tweet('1'), tweet('2', { handle: 'bob' })), { mode: 'hide' });
    expect(document.querySelectorAll('[data-xas-view="hidden"]')).toHaveLength(2);
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(5) });
    controller.onPush({ type: 'push:accountReset' });
    await settle();
    expect(document.querySelector('[data-xas-view="hidden"]')).toBeNull();
    expect(scans()).toHaveLength(4);
  });

  it.each([
    ['in a timeline cell', timeline(tweet('1'))],
    ['on its own', `<main>${tweetHtml(tweet('1'))}</main>`],
  ])('reports a blocklisted post hidden from the start, %s', async (_, html) => {
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(100, { source: 'blocklist' }) });
    await start(html, { mode: 'hide', blocklist: ['alice'] });
    expect(document.querySelector('[data-xas-view="hidden"]')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(scans()).toHaveLength(1);
  });

  it('forgets a cancelled request and scans again once allowed', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    await start(timeline(tweet('1')));
    expect(text('chip')).toBe('诊断中…');
    controller.setView({ ...VIEW, autoScan: false });
    controller.onPush({ type: 'push:results', items: [{ postId: '1', status: 'cancelled' }] });
    expect(host('chip')).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(scans()).toHaveLength(1);
    controller.setView(VIEW);
    await settle();
    expect(scans()).toHaveLength(2);
  });

  it.each(['<div id="layers"></div>', '<div class="elsewhere"></div>'])('finds posts in a dialog under %s', async (container) => {
    await start(timeline(tweet('1')) + container);
    document.body.lastElementChild!.innerHTML = `<div role="dialog">${tweetHtml(tweet('2'))}</div>`;
    await vi.advanceTimersByTimeAsync(1500);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(text('chip', dialog)).toContain('AI 88%');
    expect(host('shield', dialog)).not.toBeNull();
  });

  it('opens details, re-diagnoses and edits lists', async () => {
    await start(timeline(tweet('1')));
    click('chip', '.chip');
    const pop = () => host('popover')?.shadowRoot;
    expect(pop()!.querySelector('b')!.textContent).toBe('AI 88%');
    expect(pop()!.querySelector('.src')!.textContent).toBe('Gemini');
    expect([...pop()!.querySelectorAll('li')].map((e) => e.textContent)).toEqual(['中文 AI 腔']);
    expect([...pop()!.querySelectorAll('.actions button')].map((e) => e.textContent)).toEqual(['重新诊断', '屏蔽该账号', '加入白名单']);

    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    click('popover', '[data-action="rediagnose"]');
    await vi.advanceTimersByTimeAsync(0);
    expect(scans().at(-1)).toMatchObject({ manual: true, force: true });
    expect(pop()!.querySelector<HTMLButtonElement>('[data-action="rediagnose"]')!.disabled).toBe(true);
    pushResult('1', record(30));
    expect(pop()!.querySelector('b')!.textContent).toBe('真人 · AI 30%');

    click('popover', '[data-action="block"]');
    expect(sent.at(-1)).toEqual({ type: 'content:account', action: 'block', handle: 'alice' });
    expect(pop()).toBeUndefined();
    controller.setView({ ...VIEW, blocklist: ['alice'] });
    expect(text('chip')).toBe('AI 100%已在你的屏蔽列表中');
    click('chip', '.chip');
    expect([...pop()!.querySelectorAll('.actions button')].map((e) => e.textContent)).toEqual(['移出屏蔽', '加入白名单']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pop()).toBeUndefined();
  });

  it('leaves whitelisted posts untouched but removable from the list', async () => {
    await start(timeline(tweet('1')), { whitelist: ['alice'] });
    expect([scans().length, host('chip')]).toEqual([0, null]);
    click('shield', 'button');
    click('popover', '[data-action="unwhitelist"]');
    expect(sent.at(-1)).toMatchObject({ action: 'unwhitelist' });
  });

  it('renders model text as text and keeps clicks away from X', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(90, { reason: evil, signals: [evil] }) });
    await start(timeline(tweet('1')));
    const opened = vi.fn();
    document.body.addEventListener('click', opened);
    click('chip', '.chip');
    expect(text('chip')).toContain(evil);
    for (const kind of ['chip', 'popover']) expect(host(kind)!.shadowRoot!.querySelector('img')).toBeNull();
    expect(opened).not.toHaveBeenCalled();
    document.body.removeEventListener('click', opened);
  });

  it('removes every trace when disabled', async () => {
    await start(timeline(tweet('1'), tweet('2')), { mode: 'hide' });
    controller.setView({ ...VIEW, enabled: false });
    expect(document.documentElement.outerHTML).not.toMatch(/data-xas/);
    await settle();
    expect(document.documentElement.outerHTML).not.toMatch(/data-xas/);
  });

  it('survives navigation that replaces the main element', async () => {
    await start(timeline(tweet('1')));
    history.replaceState(null, '', '/bob');
    document.querySelector('main')!.outerHTML = timeline(tweet('7', { handle: 'bob' }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(scans().map((r) => r.post.postId)).toEqual(['1', '7']);
    expect(text('chip')).toContain('AI 88%');
  });
});
