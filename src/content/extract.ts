import { normalizeHandle } from '../shared/handles';
import { truncate } from '../shared/text';
import type { PostInput } from '../shared/types';

export const ARTICLE = 'article[data-testid="tweet"]';
const STATUS_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/;
/** Nested quote card. Ordinary links are <a role="link">, so the tag matters. */
const QUOTE = 'div[role="link"]';

const AI_LABEL =
  /^(?:made with ai|(?:contains )?ai[- ](?:generated|created)(?: (?:content|image|video|media|photo))?|(?:generated|created) (?:with|by|using) ai|synthetic (?:content|media)|(?:包含|含)?\s*(?:由|使用)?\s*AI\s*(?:生成|制作|合成)(?:的)?(?:内容|图片|图像|视频|媒体)?|(?:合成|人工智能生成)(?:的)?(?:内容|媒体))$/i;
const AUTOMATED_LABEL = /^(?:automated(?: (?:account|by\b.*))?|自动(?:化)?(?:账号|帐号|账户|帐户)|由\s*@\w+\s*自动.*)$/i;

/** Focal post of a /status/ page; its text gives replies their context. */
export interface PageContext {
  focalId?: string;
  focalText?: string;
}

export interface ExtractedPost {
  post: PostInput;
  nativeAiLabel: boolean;
}

function inQuote(el: Element, article: Element): boolean {
  const quote = el.closest(QUOTE);
  return !!quote && article.contains(quote);
}

/** First match belonging to the post itself rather than to a quoted post. */
function own<T extends Element>(article: Element, selector: string): T | null {
  for (const el of article.querySelectorAll<T>(selector)) if (!inQuote(el, article)) return el;
  return null;
}

function statusPath(link: Element | null | undefined): { handle: string; id: string } | null {
  const href = link?.getAttribute('href');
  if (!href) return null;
  const path = href.startsWith('http') ? new URL(href).pathname : href;
  const m = STATUS_PATH.exec(path);
  return m ? { handle: m[1]!, id: m[2]! } : null;
}

/** Id and author. The timestamp permalink points at the original post even for reposts. */
export function identify(article: Element): { postId: string; handle: string } | null {
  let hit: ReturnType<typeof statusPath> = null;
  for (const time of article.querySelectorAll('a[href*="/status/"] time')) {
    if (inQuote(time, article)) continue;
    hit = statusPath(time.closest('a'));
    if (hit) break;
  }
  // Promoted posts have no timestamp but still link to their own status.
  hit ??= statusPath(own(article, 'a[href*="/status/"]'));
  if (!hit) return null;
  let handle = hit.handle;
  if (handle.toLowerCase() === 'i') {
    const profile = own(article, '[data-testid="User-Name"] a[href^="/"]');
    handle = profile?.getAttribute('href')?.split('/')[1] ?? '';
  }
  return { postId: hit.id, handle: normalizeHandle(handle) ?? '' };
}

/** Visible text including emoji, which X renders as <img alt="🚀">. */
export function readText(root: Element | null): string {
  if (!root) return '';
  let out = '';
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? '';
    else if (node instanceof HTMLImageElement) out += node.alt;
    else if (node instanceof HTMLBRElement) out += '\n';
    else node.childNodes.forEach(walk);
  };
  walk(root);
  return out.trim();
}

export function ownTextNode(article: Element): HTMLElement | null {
  return own(article, '[data-testid="tweetText"]');
}

function mediaType(article: Element): NonNullable<PostInput['mediaType']> {
  if (own(article, '[data-testid="videoPlayer"], [data-testid="videoComponent"]')) return 'video';
  if (own(article, '[data-testid="tweetPhoto"]')) return 'image';
  if (own(article, '[data-testid="card.wrapper"]')) return 'card';
  return 'none';
}

/** X's own disclosure labels. Areas an author controls are skipped so they cannot be spoofed. */
function readLabels(article: Element): { ai: boolean; automated: boolean } {
  const skip = `[data-testid="tweetText"], [data-testid="card.wrapper"], [data-testid="User-Name"] a, [data-xas-host], ${QUOTE}`;
  const found = { ai: false, automated: false };
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue?.trim() ?? '';
    if (text.length < 4 || text.length > 60) continue;
    const ai = AI_LABEL.test(text);
    const automated = !ai && AUTOMATED_LABEL.test(text);
    if ((!ai && !automated) || node.parentElement?.closest(skip)) continue;
    if (ai) found.ai = true;
    else found.automated = true;
  }
  return found;
}

/** "Replying to @x" recognized by structure, so it works in every UI language. */
function hasReplyLine(article: Element): boolean {
  for (const a of article.querySelectorAll('a[href^="/"]')) {
    if (!a.textContent?.trim().startsWith('@')) continue;
    if (a.closest('[data-testid="User-Name"], [data-testid="tweetText"], [data-testid="socialContext"]')) continue;
    if (!inQuote(a, article)) return true;
  }
  return false;
}

export function extractPost(article: Element, page: PageContext = {}): ExtractedPost | null {
  const identity = identify(article);
  if (!identity) return null;
  const { postId, handle } = identity;
  const textNode = ownTextNode(article);
  const quoted = [...article.querySelectorAll('[data-testid="tweetText"]')].find((el) => inQuote(el, article));
  const labels = readLabels(article);
  const media = mediaType(article);

  // On a detail page everything below the focal post is a reply to it.
  let below = false;
  if (page.focalId && page.focalId !== postId) {
    const focal = document.querySelector(`article[data-xas-post-id="${page.focalId}"]`);
    below = focal
      ? !!(focal.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING)
      : page.focalText !== undefined;
  }
  const isReply = below || hasReplyLine(article);

  return {
    nativeAiLabel: labels.ai,
    post: {
      postId,
      authorHandle: handle,
      authorDisplayName: truncate(readText(own(article, '[data-testid="User-Name"] a')), 50) || undefined,
      text: truncate(readText(textNode), 800),
      quotedText: truncate(readText(quoted ?? null), 200) || undefined,
      isReply,
      replyToText: below && page.focalText ? truncate(page.focalText, 200) : undefined,
      hasMedia: media !== 'none',
      mediaType: media,
      langHint: textNode?.getAttribute('lang') ?? undefined,
      localHints: labels.automated ? ['x_automated_account'] : undefined,
    },
  };
}
