import { localRecord } from '../engine/stage1';
import { errorText, reasonText, t } from '../shared/i18n';
import type { ContentView, DiagnosisRecord, ErrorCode } from '../shared/types';
import { effectiveVerdict } from '../shared/verdict';

/** What this page knows about one post. Outlives the DOM node that shows it. */
export interface PostState {
  readonly handle: string;
  record?: DiagnosisRecord;
  /** Set while a request is outstanding. */
  pendingSince?: number;
  /** Background confirmed the post is queued for the classifier. */
  queued: boolean;
  /** The outstanding or last request came from a click, so its outcome must be visible. */
  manual: boolean;
  error?: ErrorCode;
  /** What the server said about it: untrusted, already sanitized. */
  errorDetail?: string;
  skipped: boolean;
  /** No automatic attempt before this time. */
  retryAt: number;
  /** Failed automatic attempts that reached the provider. */
  attempts: number;
  /** The cache was cleared since: diagnose afresh the next time the post is rendered. */
  stale: boolean;
  /** Already reported to the daily counters as a blocklisted post. */
  counted: boolean;
  /** Folded post opened by the user. */
  expanded: boolean;
}

export function newState(handle: string): PostState {
  return { handle, queued: false, manual: false, skipped: false, retryAt: 0, attempts: 0, stale: false, counted: false, expanded: false };
}

export type Tone = 'ai' | 'uncertain' | 'human' | 'pending' | 'error';

export interface ChipModel {
  tone: Tone;
  label: string;
  reason?: string;
  /** Tooltip, when there is more to say than `reason`. */
  title?: string;
  collapse?: string;
}

export interface Presentation {
  chip?: ChipModel;
  /** Present when the post content is replaced by a one-line bar. */
  fold?: ChipModel;
  hidden: boolean;
}

/** List membership beats whatever has been diagnosed. */
export function currentRecord(state: PostState, view: ContentView): DiagnosisRecord | undefined {
  if (view.whitelist.includes(state.handle)) return undefined;
  if (view.blocklist.includes(state.handle)) return localRecord('blocklist', 'user_blocklist');
  return state.record;
}

export function recordChip(record: DiagnosisRecord, view: ContentView): ChipModel {
  const tone = effectiveVerdict(record.score, view.threshold);
  return {
    tone,
    label: t(view.lang, `badge.verdict.${tone}`, { score: record.score }),
    reason: tone === 'human' ? undefined : reasonText(view.lang, record) || undefined,
  };
}

/** The last failure in full, e.g. "请求被拒绝 · HTTP 402 · Insufficient balance". */
export function failureText(state: PostState, view: ContentView): string | undefined {
  return state.error && [errorText(view.lang, state.error), state.errorDetail].filter(Boolean).join(' · ');
}

/** Pure mapping from knowledge + settings to what is shown on the card. */
export function present(state: PostState, view: ContentView, isFocal: boolean): Presentation {
  if (view.whitelist.includes(state.handle)) return { hidden: false };
  const record = currentRecord(state, view);
  const activity: ChipModel | undefined = state.pendingSince
    ? state.manual || (state.queued && view.mode === 'badge')
      ? { tone: 'pending', label: t(view.lang, 'badge.scanning') }
      : undefined
    : state.error && state.manual && !record
      ? state.error === 'noApiKey'
        ? { tone: 'error', label: t(view.lang, 'badge.errorNoKey') }
        : {
            tone: 'error',
            label: t(view.lang, 'badge.error'),
            reason: errorText(view.lang, state.error),
            title: failureText(state, view),
          }
      : undefined;

  if (!record) return { chip: activity, hidden: false };
  const chip = recordChip(record, view);
  if (chip.tone === 'ai' && view.mode !== 'badge' && !isFocal) {
    // The post the user navigated to is never folded or hidden, only labelled.
    if (view.mode === 'hide') return { hidden: true };
    if (!state.expanded) return { fold: activity ?? chip, hidden: false };
    return { chip: { ...(activity ?? chip), collapse: t(view.lang, 'fold.collapse') }, hidden: false };
  }
  if (activity) return { chip: activity, hidden: false };
  return { chip: chip.tone === 'human' && view.mode !== 'badge' ? undefined : chip, hidden: false };
}
