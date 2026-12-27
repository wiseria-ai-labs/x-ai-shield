// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { extractPost, identify } from '../src/content/extract';
import { themeFromBackground } from '../src/content/theme';
import { timeline, tweetHtml, type TweetFixture } from './fixtures';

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

  it('truncates long text and rejects non-posts', () => {
    expect(extractPost(article({ ...base, html: 'x'.repeat(900) }))!.post.text).toHaveLength(800);
    document.body.innerHTML = '<article data-testid="tweet"><span>Ad</span></article>';
    expect(extractPost(document.querySelector('article')!)).toBeNull();
  });
});

it('maps X backgrounds to themes', () => {
  expect(['rgb(255, 255, 255)', 'rgb(21, 32, 43)', 'rgb(0, 0, 0)'].map(themeFromBackground)).toEqual(['light', 'dim', 'dark']);
});
