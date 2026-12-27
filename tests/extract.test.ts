// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { extractPost, identify, noteSections, type PageContext } from '../src/content/extract';
import { themeFromBackground } from '../src/content/theme';
import { cell, timeline, tweetHtml, type TweetFixture } from './fixtures';

function article(t: TweetFixture): Element {
  document.body.innerHTML = tweetHtml(t);
  return document.querySelector('article')!;
}
const base: TweetFixture = { id: '1890000000000000001', handle: 'Indie_Dev', name: 'Indie', html: '<span>hello</span>' };

describe('extractPost', () => {
  beforeEach(() => void (document.body.innerHTML = ''));

  it('reads id, author, language and text with emoji, links and line breaks', () => {
    const e = extractPost(
      article({
        ...base,
        lang: 'zh',
        html: '<span>修了 bug </span><img alt="🚀" src="data:,"><span>\n第二行 </span><a href="https://t.co/a"><span>https://</span>example.com</a><br><span>完</span>',
      }),
    )!;
    expect(e.post).toMatchObject({
      postId: base.id,
      authorHandle: 'indie_dev',
      authorDisplayName: 'Indie',
      langHint: 'zh',
      isReply: false,
      hasMedia: false,
      text: '修了 bug 🚀\n第二行 https://example.com\n完',
    });
    expect(e.nativeAiLabel).toBe(false);
  });

  it('keeps quoted content apart from the author', () => {
    const quote = { id: '99', handle: 'guru', html: '<span>AI will reshape everything</span>' };
    const e = extractPost(article({ ...base, quote }))!;
    expect(e.post).toMatchObject({ postId: base.id, text: 'hello', quotedText: 'AI will reshape everything', hasMedia: false });
    const textless = extractPost(article({ ...base, html: undefined, quote }))!;
    expect(textless.post).toMatchObject({ postId: base.id, text: '', quotedText: 'AI will reshape everything' });
  });

  it('attributes a repost to the original author', () => {
    expect(identify(article({ ...base, repostedBy: 'someone_else' }))).toEqual({ postId: base.id, handle: 'indie_dev' });
  });

  it.each([['photo', 'image'], ['video', 'video'], ['card', 'card']] as const)('detects %s', (media, type) => {
    expect(extractPost(article({ ...base, media }))!.post).toMatchObject({ hasMedia: true, mediaType: type });
  });

  it.each(['Made with AI', 'AI-generated', 'AI generated content', '由 AI 生成', 'AI 生成内容', '使用 AI 制作'])(
    'recognizes the platform label %s',
    (aiLabel) => expect(extractPost(article({ ...base, aiLabel }))!.nativeAiLabel).toBe(true),
  );

  it('ignores label text an author can write', () => {
    expect(extractPost(article({ ...base, html: '<span>AI-generated</span>' }))!.nativeAiLabel).toBe(false);
    expect(extractPost(article({ ...base, name: 'Made with AI' }))!.nativeAiLabel).toBe(false);
    expect(extractPost(article({ ...base, media: 'card' }))!.nativeAiLabel).toBe(false);
  });

  it('ignores label text in the name of whoever reposted it', () => {
    const el = article({ ...base, repostedBy: 'someone' });
    el.querySelector('[data-testid="socialContext"]')!.innerHTML = '<span>Made with AI</span> reposted';
    expect(extractPost(el)!.nativeAiLabel).toBe(false);
  });

  describe('without a timestamp', () => {
    const promoted = (inner: string) => {
      const el = article({ ...base, html: '<a class="body-link">x</a>' });
      el.querySelector('time')!.closest('a')!.remove();
      el.querySelector('[data-testid="tweetText"]')!.insertAdjacentHTML('beforeend', inner);
      return el;
    };
    it('does not take the identity of a post linked in the text', () => {
      const link = '<a href="https://x.com/other/status/777">x.com/other/status/777</a>';
      expect(identify(promoted(link))).toBeNull();
      const el = promoted(link);
      el.querySelector('.actions')!.insertAdjacentHTML('beforebegin', '<a href="/Indie_Dev/status/55/photo/1"></a>');
      expect(identify(el)).toEqual({ postId: '55', handle: 'indie_dev' });
    });
    it('ignores links to other hosts, other authors and malformed links', () => {
      const el = promoted('');
      const add = (href: string) => {
        const a = document.createElement('a');
        a.setAttribute('href', href);
        el.querySelector('.actions')!.before(a);
      };
      for (const href of ['http://[bad/status/1', 'https://evil.test/indie_dev/status/2', '/someone/status/3']) add(href);
      expect(identify(el)).toBeNull();
      add('https://twitter.com/indie_dev/status/4');
      expect(identify(el)!.postId).toBe('4');
    });
  });

  it('survives a malformed permalink', () => {
    const el = article(base);
    el.querySelector('time')!.closest('a')!.setAttribute('href', 'http://[bad/status/1');
    expect(identify(el)).toBeNull();
  });

  it('passes the automated-account label on as a hint only', () => {
    for (const automated of ['Automated', 'Automated by @owner', '自动账号']) {
      const e = extractPost(article({ ...base, automated }))!;
      expect([e.nativeAiLabel, e.post.localHints]).toEqual([false, ['x_automated_account']]);
    }
  });

  it('recognizes replies in timelines and on detail pages', () => {
    expect(extractPost(article({ ...base, replyingTo: 'bob' }))!.post.isReply).toBe(true);
    document.body.innerHTML = timeline({ ...base, id: '1' }, { ...base, id: '2', html: 'focal' }, { ...base, id: '3' });
    const [parent, focal, reply] = document.querySelectorAll('article');
    focal!.setAttribute('data-xas-post-id', '2');
    const page = { focalId: '2', focalText: 'focal' };
    expect(extractPost(parent!, page)!.post).toMatchObject({ isReply: false, replyToText: undefined });
    expect(extractPost(focal!, page)!.post.isReply).toBe(false);
    expect(extractPost(reply!, page)!.post).toMatchObject({ isReply: true, replyToText: 'focal' });
  });

  describe('sections below the replies', () => {
    const page = (): PageContext => ({ focalId: '2', focalText: 'focal' });
    const heading = '<div data-testid="cellInnerDiv"><div><h2 role="heading"><span>Discover more</span></h2></div></div>';
    const setup = () => {
      document.body.innerHTML = timeline(...['2', '3', '4', '5'].map((id) => ({ ...base, id })));
      document.querySelector('main')!.insertAdjacentHTML('afterbegin', '<h2 role="heading">Post</h2>');
      const cells = [...document.querySelectorAll('[data-testid="cellInnerDiv"]')];
      cells[0]!.querySelector('article')!.setAttribute('data-xas-post-id', '2');
      cells[2]!.insertAdjacentHTML('beforebegin', heading);
      return cells;
    };
    const reply = (cell: Element, p: PageContext) => {
      const { isReply, replyToText } = extractPost(cell.querySelector('article')!, p)!.post;
      return [isReply, replyToText];
    };

    it('are not replies to the focal post', () => {
      const cells = setup();
      expect(cells.slice(1).map((c) => reply(c, page()))).toEqual([[true, 'focal'], [false, undefined], [false, undefined]]);
    });

    it('stay unrelated after the heading and the focal post have scrolled away', () => {
      const cells = setup();
      const p = page();
      noteSections(p);
      document.querySelector('section h2')!.closest('[data-testid="cellInnerDiv"]')!.remove();
      cells[0]!.remove();
      cells[3]!.insertAdjacentHTML('afterend', cell({ ...base, id: '6' }));
      expect(reply(cells[1]!, p)).toEqual([true, 'focal']);
      expect(reply(cells[2]!, p)).toEqual([false, undefined]);
      expect(reply(cells[3]!.nextElementSibling!, p)).toEqual([false, undefined]);
    });

    it('do not include the timeline behind a photo viewer', () => {
      const cells = setup();
      document.body.insertAdjacentHTML('beforeend', `<div id="layers"><div role="dialog">${tweetHtml({ ...base, id: '2' })}${tweetHtml({ ...base, id: '9' })}</div></div>`);
      const dialog = document.querySelectorAll('[role="dialog"] article');
      dialog[0]!.setAttribute('data-xas-post-id', '2');
      const p = { ...page(), overlay: true };
      expect(reply(cells[1]!, p)).toEqual([false, undefined]);
      expect(extractPost(dialog[1]!, p)!.post).toMatchObject({ isReply: true, replyToText: 'focal' });
    });
  });

  it('truncates long text and rejects non-posts', () => {
    expect(extractPost(article({ ...base, html: 'x'.repeat(1500) }))!.post.text).toHaveLength(1500);
    expect(extractPost(article({ ...base, html: 'x'.repeat(1600) }))!.post.text).toHaveLength(1500);
    // Code points, not UTF-16 units.
    expect(Array.from(extractPost(article({ ...base, html: '🚀'.repeat(1600) }))!.post.text)).toHaveLength(1500);
    document.body.innerHTML = '<article data-testid="tweet"><span>Ad</span></article>';
    expect(extractPost(document.querySelector('article')!)).toBeNull();
  });
});

it('maps X backgrounds to themes', () => {
  expect(['rgb(255, 255, 255)', 'rgb(21, 32, 43)', 'rgb(0, 0, 0)'].map(themeFromBackground)).toEqual(['light', 'dim', 'dark']);
});
