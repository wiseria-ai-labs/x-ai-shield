import { isShortText } from '../shared/text';
import type { DiagnosisRecord, LocalSource, ScanRequest } from '../shared/types';
import { runHeuristics } from './heuristics';

/** Everything Stage 1 needs to know, supplied by the background service. */
export interface Stage1Context {
  isWhitelisted(handle: string): boolean;
  isBlocklisted(handle: string): boolean;
  isEscalated(handle: string): boolean;
  cached(postId: string): DiagnosisRecord | undefined;
}

export type Stage1Outcome =
  | { kind: 'whitelisted' }
  | { kind: 'result'; record: DiagnosisRecord; from: 'cache' | 'rule' | 'account' }
  | { kind: 'skipped' }
  | { kind: 'classify'; hints: string[] };

const SCORES: Record<LocalSource, number> = {
  blocklist: 100,
  native_label: 98,
  heuristic: 96,
  repeat_offender: 90,
};

/** Reasons for local results are filled in at render time (see i18n.reasonText). */
export function localRecord(source: LocalSource, signal: string): DiagnosisRecord {
  return { score: SCORES[source], verdict: 'ai', reason: '', signals: [signal], source };
}

/** Local pipeline in strict priority order; the first match wins and costs no tokens. */
export function runStage1(req: ScanRequest, ctx: Stage1Context): Stage1Outcome {
  const { post } = req;
  const handle = post.authorHandle;
  if (ctx.isWhitelisted(handle)) return { kind: 'whitelisted' };
  if (ctx.isBlocklisted(handle)) {
    return { kind: 'result', record: localRecord('blocklist', 'user_blocklist'), from: 'account' };
  }
  const heuristics = runHeuristics(post.text);
  if (!req.force) {
    const cached = ctx.cached(post.postId);
    if (cached) return { kind: 'result', record: cached, from: 'cache' };
    if (req.nativeAiLabel) {
      return { kind: 'result', record: localRecord('native_label', 'native_ai_label'), from: 'rule' };
    }
    if (ctx.isEscalated(handle)) {
      return { kind: 'result', record: localRecord('repeat_offender', 'repeat_offender'), from: 'account' };
    }
    if (heuristics.hard) {
      return { kind: 'result', record: localRecord('heuristic', heuristics.hard), from: 'rule' };
    }
    if (!req.manual && isShortText(post.text)) return { kind: 'skipped' };
  }
  return { kind: 'classify', hints: heuristics.hints };
}
