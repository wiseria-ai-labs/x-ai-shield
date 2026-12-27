import type { DiagnosisResult, Lang, PostInput } from '../shared/types';
import { rubricVerdict } from '../shared/verdict';
import { ProviderError } from './errors';
import { LLM_SIGNALS } from './schema';

const KNOWN_SIGNALS = new Set<string>(LLM_SIGNALS);
const REASON_MAX: Record<Lang, number> = { zh: 24, en: 60 };

function parseJsonText(text: string): unknown {
  const unfenced = text.trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced);
  } catch {
    // Some OpenAI-compatible models wrap the object in prose.
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unfenced.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
    throw new ProviderError('invalidResponse');
  }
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
  const data = typeof raw === 'string' ? parseJsonText(raw) : raw;
  const items = Array.isArray(data) ? data : (data as { results?: unknown } | null)?.results;
  if (!Array.isArray(items)) throw new ProviderError('invalidResponse');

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
