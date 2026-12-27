/** Markup modelled on x.com's tweet card, reduced to the parts that carry meaning. */
export interface TweetFixture {
  id: string;
  handle: string;
  name?: string;
  /** Inner HTML of tweetText. */
  html?: string;
  lang?: string;
  media?: 'photo' | 'video' | 'card';
  quote?: { id: string; handle: string; html: string };
  repostedBy?: string;
  replyingTo?: string;
  aiLabel?: string;
  automated?: string;
}

export function tweetHtml(t: TweetFixture): string {
  const media = {
    photo: `<div><a href="/${t.handle}/status/${t.id}/photo/1" role="link"><div data-testid="tweetPhoto"><img alt="Image" src="data:,"></div></a></div>`,
    video: '<div data-testid="videoPlayer"><div data-testid="videoComponent"></div></div>',
    card: '<div data-testid="card.wrapper"><a href="https://t.co/x" role="link"><span>AI-generated</span></a></div>',
  };
  const quote = t.quote
    ? `<div aria-labelledby="q"><div><span>Quote</span></div><div role="link" tabindex="0">
        <div data-testid="User-Name"><span>Quoted</span><span>@${t.quote.handle}</span><time datetime="2026-12-01T00:00:00Z">Dec 1</time></div>
        <div data-testid="tweetText" lang="en">${t.quote.html}</div>
        <a href="/${t.quote.handle}/status/${t.quote.id}/photo/1" role="link"><div data-testid="tweetPhoto"></div></a>
      </div></div>`
    : '';
  return `<article role="article" tabindex="0" data-testid="tweet"><div class="row-outer"><div>
    ${t.repostedBy ? `<div><a href="/${t.repostedBy}" role="link"><span data-testid="socialContext">${t.repostedBy} reposted</span></a></div>` : ''}
    <div class="cols"><div data-testid="Tweet-User-Avatar"><a href="/${t.handle}" role="link"></a></div><div class="main-col">
      <div class="head" style="display:flex;justify-content:space-between">
        <div data-testid="User-Name"><a href="/${t.handle}" role="link"><span>${t.name ?? t.handle}</span></a>
          <a href="/${t.handle}" role="link" tabindex="-1"><span>@${t.handle}</span></a><span>·</span>
          <a href="/${t.handle}/status/${t.id}" role="link"><time datetime="2026-12-20T00:00:00Z">2h</time></a></div>
        <div style="display:flex"><button aria-label="Grok actions"></button></div>
        <div style="display:flex"><button data-testid="caret" aria-label="More">…</button></div>
      </div>
      ${t.automated ? `<div><span>${t.automated}</span></div>` : ''}
      ${t.replyingTo ? `<div>Replying to <a href="/${t.replyingTo}" role="link"><span>@${t.replyingTo}</span></a></div>` : ''}
      ${t.html === undefined ? '' : `<div class="text-wrap"><div dir="auto" lang="${t.lang ?? 'en'}" data-testid="tweetText">${t.html}</div></div>`}
      ${t.media ? media[t.media] : ''}
      ${t.aiLabel ? `<div><span>${t.aiLabel}</span></div>` : ''}
      ${quote}
      <div class="actions"><div role="group" aria-label="3 replies, 5 likes"><button data-testid="reply">3</button><button data-testid="like">5</button></div></div>
    </div></div></div></div></article>`;
}

export function cell(t: TweetFixture): string {
  return `<div data-testid="cellInnerDiv"><div class="cell-border">${tweetHtml(t)}</div></div>`;
}

export function timeline(...tweets: TweetFixture[]): string {
  return `<main role="main"><div data-testid="primaryColumn"><section>${tweets.map(cell).join('')}</section></div></main>`;
}
