import type { DiagnosisResult, Lang, PostInput } from '../shared/types';
import { rubricVerdict } from '../shared/verdict';
import { ProviderError } from './errors';
import { withLocalIds } from './prompt';
import { LLM_SIGNALS } from './schema';

const KNOWN_SIGNALS = new Set<string>(LLM_SIGNALS);
const REASON_MAX: Record<Lang, number> = { zh: 24, en: 60 };

function itemsOf(data: unknown): unknown[] | null {
  if (Array.isArray(data)) return data;
  const results = (data as { results?: unknown } | null)?.results;
  return Array.isArray(results) ? results : null;
}

/** Result items from model text: bare, fenced, or wrapped in prose, as an object or an array. */
function itemsFromText(text: string): unknown[] | null {
  const unfenced = text.trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '');
  const between = (open: string, close: string) =>
    unfenced.slice(Math.max(0, unfenced.indexOf(open)), unfenced.lastIndexOf(close) + 1);
  for (const candidate of [unfenced, between('{', '}'), between('[', ']')]) {
    try {
      const items = itemsOf(JSON.parse(candidate));
      if (items) return items;
    } catch {
      /* try the next reading */
    }
  }
  return null;
}

function cleanScore(raw: unknown): number | null {
  // Number(null) and Number('') are 0, which would read as "certainly human".
  if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim())) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
}

export function cleanReason(raw: unknown, lang: Lang): string {
  if (typeof raw !== 'string') return '';
  // Control and bidi-override characters could garble the surrounding UI.
  const line = raw.replace(/[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  const max = REASON_MAX[lang];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

function cleanSignals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((s): s is string => typeof s === 'string' && KNOWN_SIGNALS.has(s)))].slice(0, 4);
}

/**
 * Validate classifier output (JSON text or a decoded object). Unknown,
 * duplicate and malformed items are dropped; the caller handles missing ones.
 */
export function parseResults(raw: unknown, posts: PostInput[], lang: Lang): DiagnosisResult[] {
  const items = typeof raw === 'string' ? itemsFromText(raw) : itemsOf(raw);
  if (!items) throw new ProviderError('invalidResponse');

  const wanted = new Set(posts.map((p) => p.postId));
  const results: DiagnosisResult[] = [];
  for (const item of items as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue;
    const postId = String(item.postId);
    const score = cleanScore(item.score);
    if (score === null || !wanted.delete(postId)) continue;
    results.push({
      postId,
      score,
      verdict: rubricVerdict(score),
      reason: cleanReason(item.reason, lang),
      signals: cleanSignals(item.signals),
    });
  }
  if (!results.length && posts.length) throw new ProviderError('invalidResponse');
  return results;
}

/** Parse the answer to userPrompt(posts), translating its local numbering back to post ids. */
export function parseReply(text: string, posts: PostInput[], lang: Lang): DiagnosisResult[] {
  return parseResults(text, withLocalIds(posts), lang).map((r) => ({
    ...r,
    postId: posts[Number(r.postId) - 1]!.postId,
  }));
}
