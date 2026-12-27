// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Controller as ControllerType } from '../src/content/controller';
import type { ContentMessage } from '../src/shared/messages';
import type { ContentView, DiagnosisRecord, ErrorCode, ScanItem, ScanRequest } from '../src/shared/types';
import { timeline, tweetHtml, type TweetFixture } from './fixtures';
import { LONG, result } from './helpers';

const VIEW: ContentView = {
  enabled: true, autoScan: true, mode: 'badge', threshold: 65, lang: 'zh', whitelist: [], blocklist: [],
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
  const shield = (root?: ParentNode) => host('shield', root)?.shadowRoot!.querySelector<HTMLElement>('.shield');
  /** State and tooltip of the shield. */
  const status = (root?: ParentNode) => [shield(root)?.dataset.state, shield(root)?.title];
  const AI = ['ai', 'AI 88% · 模板化对仗'];
  const click = (kind: string, selector: string, root?: ParentNode) =>
    host(kind, root)!.shadowRoot!.querySelector<HTMLElement>(selector)!.click();
  const scans = () => sent.flatMap((m) => (m.type === 'content:scan' ? m.requests : []));
  const failed = (postId: string, code: ErrorCode): ScanItem => ({ postId, status: 'error', code, attempted: true });
  const pushResult = (postId: string, r: DiagnosisRecord) =>
    controller.onPush({ type: 'push:results', items: [{ postId, status: 'result', record: r }] });

  it('puts the verdict on the shield next to the post menu and nothing below the text', async () => {
    await start(timeline(tweet('1')));
    expect(status()).toEqual(AI);
    expect(shield()!.getAttribute('aria-label')).toBe('AI 88% · 模板化对仗');
    expect(shield()!.textContent).toBe('');
    expect(host('shield')!.nextElementSibling!.getAttribute('data-testid')).toBe('caret');
    expect(card().querySelector('[data-testid="tweetText"]')!.nextSibling).toBeNull();
    expect(document.querySelectorAll('[data-xas-host]')).toHaveLength(1);
  });

  it('draws every state differently', async () => {
    const marks = new Map<string, string>();
    const note = () => marks.set(shield()!.dataset.state!, [...shield()!.querySelectorAll('.mark')].map((m) => m.getAttribute('d')).join());
    await start(timeline(tweet('1')), { autoScan: false });
    note();
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    note();
    for (const score of [12, 60, 88]) {
      pushResult('1', record(score));
      note();
    }
    controller.setView({ ...VIEW, blocklist: ['alice'] });
    note();
    controller.setView({ ...VIEW, whitelist: ['alice'] });
    note();
    controller.deactivate();
    answer = (r) => failed(r.post.postId, 'http');
    await start(timeline(tweet('2')), { autoScan: false });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    note();
    expect([...marks.keys()]).toEqual(['idle', 'scanning', 'human', 'uncertain', 'ai', 'blocked', 'trusted', 'error']);
    expect(new Set(marks.values()).size).toBe(marks.size);
  });

  it('shows each verdict according to mode', async () => {
    const scores: Record<string, number> = { '1': 88, '2': 60, '3': 12 };
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(scores[r.post.postId]!) });
    await start(timeline(tweet('1'), tweet('2'), tweet('3')));
    const states = () => [0, 1, 2].map((i) => status(card(i)));
    const verdicts = [AI, ['uncertain', '疑似 AI 60% · 模板化对仗'], ['human', '真人 · AI 12%']];
    const views = () => [0, 1, 2].map((i) => card(i).closest('[data-xas-view]')?.getAttribute('data-xas-view') ?? null);
    expect(states()).toEqual(verdicts);
    expect(views()).toEqual([null, null, null]);

    const before = sent.length;
    controller.setView({ ...VIEW, mode: 'fold' });
    expect(states()).toEqual(verdicts);
    expect(views()).toEqual(['folded', null, null]);
    expect(text('bar')).toBe('AI 88%模板化对仗@alice展开原文屏蔽账号');

    controller.setView({ ...VIEW, mode: 'hide' });
    expect(views()).toEqual(['hidden', null, null]);
    expect(card(0).isConnected).toBe(true);

    controller.setView({ ...VIEW, threshold: 90 });
    expect(states()[0]).toEqual(['uncertain', '疑似 AI 88% · 模板化对仗']);
    expect(views()).toEqual([null, null, null]);
    expect(sent).toHaveLength(before);
  });

  it('expands and collapses a folded post', async () => {
    await start(timeline(tweet('1')), { mode: 'fold' });
    click('bar', 'button:nth-of-type(2)');
    expect(card().hasAttribute('data-xas-view')).toBe(false);
    expect(text('collapse')).toBe('收起');
    expect(card().querySelector('[data-testid="tweetText"]')!.nextSibling).toBe(host('collapse'));
    expect(status()).toEqual(AI);
    controller.setView(VIEW);
    expect(host('collapse')).toBeNull();
    controller.setView({ ...VIEW, mode: 'fold' });
    click('collapse', '.link');
    expect(card().getAttribute('data-xas-view')).toBe('folded');
    expect(host('collapse')).toBeNull();
  });

  it('puts the collapse link above the actions when there is no text', async () => {
    await start(timeline(tweet('1', { html: undefined, media: 'photo' })), { mode: 'fold' });
    click('bar', 'button:nth-of-type(2)');
    expect(host('collapse')!.nextElementSibling!.getAttribute('role')).toBe('group');
  });

  it('never folds or hides the post a detail page is about', async () => {
    history.replaceState(null, '', '/alice/status/1');
    await start(timeline(tweet('1'), tweet('2')), { mode: 'hide' });
    expect(status(card(0))).toEqual(AI);
    expect(card(1).closest('[data-xas-view="hidden"]')).not.toBeNull();
    expect(scans()[1]!.post).toMatchObject({ isReply: true, replyToText: LONG });
  });

  it('follows a recycled node to its new post', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    await start(timeline(tweet('1')));
    expect(status()).toEqual(['scanning', '诊断中…']);
    const node = card();
    const tmp = document.createElement('div');
    tmp.innerHTML = tweetHtml(tweet('2', { handle: 'bob' }));
    node.replaceChildren(...tmp.firstElementChild!.childNodes);
    await settle();
    expect(node.getAttribute('data-xas-post-id')).toBe('2');

    // The answer for the post that used to be here must not land on the new one.
    pushResult('1', record(99));
    expect(status(node)).toEqual(['scanning', '诊断中…']);
    pushResult('2', record(5));
    expect(status(node)).toEqual(['human', '真人 · AI 5%']);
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
    expect(status()).toEqual(AI);
    await settle();
    expect(scans()).toHaveLength(1);
    expect(sent.filter((m) => m.type === 'content:touch')).toEqual([{ type: 'content:touch', postIds: ['1'] }]);
  });

  it('re-attaches the shield when X re-renders the header', async () => {
    await start(timeline(tweet('1')));
    host('shield')!.remove();
    card().querySelector('.head')!.append(document.createElement('i'));
    await settle();
    expect(status()).toEqual(AI);
    expect(scans()).toHaveLength(1);
  });

  it('diagnoses on demand with auto-scan off', async () => {
    await start(timeline(tweet('1', { html: 'gm' })), { autoScan: false });
    expect(sent).toEqual([]);
    expect(status()).toEqual(['idle', '手动诊断']);
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(scans()).toEqual([expect.objectContaining({ manual: true, force: false })]);
    expect(status()).toEqual(['scanning', '诊断中…']);
    // The request is under way; another click must not repeat it.
    click('shield', 'button');
    expect(scans()).toHaveLength(1);
    pushResult('1', record(20));
    expect(status()).toEqual(['human', '真人 · AI 20%']);
  });

  it('keeps the keyboard focus on a shield that changes, without scrolling or taking it', async () => {
    await start(timeline(tweet('1'), tweet('2')), { autoScan: false });
    const focused = () => document.activeElement?.shadowRoot?.activeElement;
    answer = (r) => ({ postId: r.post.postId, status: 'pending' });
    shield(card(0))!.focus();
    click('shield', 'button', card(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(status(card(0))[0]).toBe('scanning');
    expect(focused()).toBe(shield(card(0)));
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    pushResult('1', record(88));
    expect(status(card(0))[0]).toBe('ai');
    expect(focused()).toBe(shield(card(0)));
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    pushResult('2', record(20));
    expect(status(card(1))[0]).toBe('human');
    expect(focused()).toBe(shield(card(0)));
  });

  it('stays silent about automatic failures but reports manual ones', async () => {
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'noApiKey' });
    await start(timeline(tweet('1')));
    expect(status()).toEqual(['idle', '手动诊断']);
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(status()).toEqual(['error', '未配置 Key']);
    click('shield', 'button');
    expect(sent.at(-1)).toEqual({ type: 'content:openOptions' });
    // Once a key may be there, a click diagnoses again.
    controller.setView({ ...VIEW, autoScan: false });
    expect(status()).toEqual(['idle', '手动诊断']);
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(88) });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(status()).toEqual(AI);
  });

  it('explains a failure in the tooltip, as text', async () => {
    const detail = 'HTTP 402 · <img src=x>';
    answer = (r) => ({ postId: r.post.postId, status: 'error', code: 'http', detail, attempted: true });
    await start(timeline(tweet('1')), { autoScan: false });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(status()).toEqual(['error', `诊断失败 · 请求被拒绝 · ${detail}`]);
    expect(host('shield')!.shadowRoot!.querySelector('img')).toBeNull();
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(88) });
    click('shield', 'button');
    await vi.advanceTimersByTimeAsync(0);
    expect(status()).toEqual(AI);
  });

  it('explains a failed re-diagnosis in the open popover', async () => {
    await start(timeline(tweet('1')));
    click('shield', 'button');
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
    expect(status()).toEqual(AI);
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
      expect(status()).toEqual(AI);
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
      expect(status()).toEqual(['human', '真人 · AI 5%']);
    });

    it('keeps the verdict on screen but diagnoses afresh when the post comes back', async () => {
      await start(timeline(tweet('1')));
      controller.onPush({ type: 'push:cacheCleared' });
      await vi.advanceTimersByTimeAsync(3000);
      expect(status()).toEqual(AI);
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
    expect(status()).toEqual(['scanning', '诊断中…']);
    controller.setView({ ...VIEW, autoScan: false });
    controller.onPush({ type: 'push:results', items: [{ postId: '1', status: 'cancelled' }] });
    expect(status()[0]).toBe('idle');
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
    expect(status(dialog)).toEqual(AI);
  });

  it('opens details, re-diagnoses and edits lists', async () => {
    await start(timeline(tweet('1')));
    click('shield', 'button');
    const pop = () => host('popover')?.shadowRoot;
    expect(pop()!.querySelector('b')!.textContent).toBe('AI 88%');
    expect(pop()!.querySelector('.src')!.textContent).toBe('Gemini');
    expect(shield()!.getAttribute('aria-haspopup')).toBe('dialog');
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
    expect(status()).toEqual(['blocked', '屏蔽列表']);
    click('shield', 'button');
    expect([...pop()!.querySelectorAll('.actions button')].map((e) => e.textContent)).toEqual(['移出屏蔽', '加入白名单']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pop()).toBeUndefined();
  });

  it.each([
    ['openrouter', 'OpenRouter'],
    ['openai_compatible', '自定义 API'],
    ['custom_gemini', '自定义 API'],
    ['custom_api', '托管诊断'],
    ['native_label', '原生标签'],
  ])('names the source %s', async (source, label) => {
    answer = (r) => ({ postId: r.post.postId, status: 'result', record: record(88, { source, cached: true }) });
    await start(timeline(tweet('1')));
    click('shield', 'button');
    expect(host('popover')!.shadowRoot!.querySelector('.src')!.textContent).toBe(`${label} · 缓存`);
  });

  it('leaves whitelisted posts untouched but removable from the list', async () => {
    await start(timeline(tweet('1')), { whitelist: ['alice'] });
    expect([scans().length, ...status()]).toEqual([0, 'trusted', '白名单']);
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
    click('shield', 'button');
    expect(shield()!.title).toContain(evil);
    expect(host('popover')!.shadowRoot!.querySelector('.why')!.textContent).toBe(evil);
    for (const kind of ['shield', 'popover']) expect(host(kind)!.shadowRoot!.querySelector('img')).toBeNull();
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
    expect(status()).toEqual(AI);
  });
});
