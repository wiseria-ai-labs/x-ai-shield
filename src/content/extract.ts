import { normalizeHandle } from '../shared/handles';
import { CONTEXT_MAX, TEXT_MAX, truncate } from '../shared/text';
import type { PostInput } from '../shared/types';

export const ARTICLE = 'article[data-testid="tweet"]';
const STATUS_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/;
/** Nested quote card. Ordinary links are <a role="link">, so the tag matters. */
const QUOTE = 'div[role="link"]';

const AI_LABEL =
  /^(?:made with ai|(?:contains )?ai[- ](?:generated|created)(?: (?:content|image|video|media|photo))?|(?:generated|created) (?:with|by|using) ai|synthetic (?:content|media)|(?:包含|含)?\s*(?:由|使用)?\s*AI\s*(?:生成|制作|合成)(?:的)?(?:内容|图片|图像|视频|媒体)?|(?:合成|人工智能生成)(?:的)?(?:内容|媒体))$/i;
const AUTOMATED_LABEL = /^(?:automated(?: (?:account|by\b.*))?|自动(?:化)?(?:账号|帐号|账户|帐户)|由\s*@\w+\s*自动.*)$/i;

/** Text and links an author controls; nothing in here identifies or labels the post itself. */
const AUTHORED = '[data-testid="tweetText"], [data-testid="card.wrapper"]';
const DIALOG = '[role="dialog"]';
const HEADING = 'h1, h2, h3, [role="heading"]';
const X_HOST = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/;

/** Focal post of a /status/ page; its text gives replies their context. */
export interface PageContext {
  focalId?: string;
  focalText?: string;
  /** Photo or video viewer: the conversation is in the dialog, whatever page lies behind it. */
  overlay?: boolean;
  /** Posts seen below a later section heading such as "Discover more". */
  unrelated?: Set<string>;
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
  if (!URL.canParse(href, 'https://x.com')) return null;
  const url = new URL(href, 'https://x.com');
  const m = X_HOST.test(url.hostname) ? STATUS_PATH.exec(url.pathname) : null;
  return m ? { handle: m[1]!, id: m[2]! } : null;
}

/** Id and author. The timestamp permalink points at the original post even for reposts. */
export function identify(article: Element): { postId: string; handle: string } | null {
  let hit: ReturnType<typeof statusPath> = null;
  for (const time of article.querySelectorAll('a[href*="/status/"] time')) {
    if (inQuote(time, article) || time.closest(AUTHORED)) continue;
    hit = statusPath(time.closest('a'));
    if (hit) break;
  }
  const profile = own(article, '[data-testid="User-Name"] a[href^="/"]');
  const author = profile?.getAttribute('href')?.split('/')[1] ?? '';
  // Promoted posts have no timestamp but still link to their own status, among links to others.
  if (!hit) {
    for (const link of article.querySelectorAll('a[href*="/status/"]')) {
      if (inQuote(link, article) || link.closest(AUTHORED)) continue;
      const found = statusPath(link);
      if (!found || (author && !['i', author.toLowerCase()].includes(found.handle.toLowerCase()))) continue;
      hit = found;
      break;
    }
  }
  if (!hit) return null;
  const handle = hit.handle.toLowerCase() === 'i' ? author : hit.handle;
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
  const skip = `${AUTHORED}, [data-testid="User-Name"] a, [data-testid="socialContext"], [data-xas-host], ${QUOTE}`;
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

/** Where the focal post's conversation is rendered. */
function conversation(page: PageContext): Element | null {
  if (!page.overlay) return document.querySelector('main') ?? document.body;
  return [...document.querySelectorAll(DIALOG)].find((d) => d.querySelector(ARTICLE)) ?? null;
}

/**
 * Remember which posts belong to a section after the replies. X unmounts the
 * heading as it scrolls away, but its posts stay in order: whatever follows a
 * known one is in that section too.
 */
export function noteSections(page: PageContext): void {
  const root = page.focalId ? conversation(page) : null;
  if (!root) return;
  const unrelated = (page.unrelated ??= new Set());
  let afterPost = false;
  let past = false;
  for (const el of root.querySelectorAll(`${ARTICLE}, ${HEADING}`)) {
    if (el.matches(ARTICLE)) {
      afterPost = true;
      const id = identify(el)?.postId;
      if (id === page.focalId) past = false;
      else if (id && (past || unrelated.has(id))) {
        past = true;
        unrelated.add(id);
      }
    } else if (!el.closest(ARTICLE) && (afterPost || el.closest('[data-testid="cellInnerDiv"]'))) {
      // Headings above the first post title the page, not a section of it.
      past = true;
    }
  }
}

/** On a detail page, everything between the focal post and the next section is a reply to it. */
function repliesToFocal(article: Element, postId: string, page: PageContext): boolean {
  if (!page.focalId || page.focalId === postId) return false;
  const root = conversation(page);
  if (!root?.contains(article)) return false;
  noteSections(page);
  if (page.unrelated?.has(postId)) return false;
  const focal = root.querySelector(`article[data-xas-post-id="${page.focalId}"]`);
  return focal
    ? !!(focal.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING)
    : page.focalText !== undefined;
}

export function extractPost(article: Element, page: PageContext = {}): ExtractedPost | null {
  const identity = identify(article);
  if (!identity) return null;
  const { postId, handle } = identity;
  const textNode = ownTextNode(article);
  const quoted = [...article.querySelectorAll('[data-testid="tweetText"]')].find((el) => inQuote(el, article));
  const labels = readLabels(article);
  const media = mediaType(article);

  const below = repliesToFocal(article, postId, page);
  const isReply = below || hasReplyLine(article);

  return {
    nativeAiLabel: labels.ai,
    post: {
      postId,
      authorHandle: handle,
      authorDisplayName: truncate(readText(own(article, '[data-testid="User-Name"] a')), 50) || undefined,
      text: truncate(readText(textNode), TEXT_MAX),
      quotedText: truncate(readText(quoted ?? null), CONTEXT_MAX) || undefined,
      isReply,
      replyToText: below && page.focalText ? truncate(page.focalText, CONTEXT_MAX) : undefined,
      hasMedia: media !== 'none',
      mediaType: media,
      langHint: textNode?.getAttribute('lang') ?? undefined,
      localHints: labels.automated ? ['x_automated_account'] : undefined,
    },
  };
}
