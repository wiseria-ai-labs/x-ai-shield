import { localRecord } from '../engine/stage1';
import { errorText, reasonText, t } from '../shared/i18n';
import type { ContentView, DiagnosisRecord, DiagnosisVerdict, ErrorCode } from '../shared/types';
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

export type Tone = DiagnosisVerdict | 'pending' | 'error';

export interface ChipModel {
  tone: Tone;
  label: string;
  reason?: string;
  /** Tooltip, when there is more to say than `reason`. */
  title?: string;
}

/** What the shield next to the post menu says; it carries the status in every mode. */
export type ShieldState = 'idle' | 'scanning' | Exclude<Tone, 'pending'> | 'blocked' | 'trusted';

export interface ShieldModel {
  state: ShieldState;
  /** Tooltip and accessible name. */
  label: string;
  /** A click opens the details rather than starting a diagnosis. */
  details: boolean;
}

export interface Presentation {
  shield: ShieldModel;
  /** Present when the post content is replaced by a one-line bar. */
  fold?: ChipModel;
  /** Label of the link that folds an opened post again. */
  collapse?: string;
  hidden: boolean;
}

/** List membership beats whatever has been diagnosed. */
export function currentRecord(state: PostState, view: ContentView): DiagnosisRecord | undefined {
  if (view.whitelist.includes(state.handle)) return undefined;
  if (view.blocklist.includes(state.handle)) return localRecord('blocklist', 'user_blocklist');
  return state.record;
}

export function recordChip(record: DiagnosisRecord, view: ContentView): ChipModel & { tone: DiagnosisVerdict } {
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

/** A click's request or failure, which must be visible. */
function activityChip(state: PostState, view: ContentView): ChipModel | undefined {
  if (state.pendingSince) {
    return state.manual ? { tone: 'pending', label: t(view.lang, 'badge.scanning') } : undefined;
  }
  if (!state.error || !state.manual || currentRecord(state, view)) return undefined;
  if (state.error === 'noApiKey') return { tone: 'error', label: t(view.lang, 'badge.errorNoKey') };
  return { tone: 'error', label: t(view.lang, 'badge.error'), title: failureText(state, view) };
}

const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

/** Automatic failures stay silent: the popup reports them once instead of every post on the page. */
function shield(state: PostState, view: ContentView, activity: ChipModel | undefined): ShieldModel {
  const { lang } = view;
  if (view.whitelist.includes(state.handle)) {
    return { state: 'trusted', label: t(lang, 'lists.tab.whitelist'), details: true };
  }
  const record = currentRecord(state, view);
  if (record?.source === 'blocklist') {
    return { state: 'blocked', label: t(lang, 'lists.tab.blocklist'), details: true };
  }
  if (activity?.tone === 'pending' || (state.pendingSince && state.queued)) {
    return { state: 'scanning', label: t(lang, 'badge.scanning'), details: !!record };
  }
  if (activity) return { state: 'error', label: joined(activity.label, activity.title), details: false };
  if (!record) return { state: 'idle', label: t(lang, 'badge.manualTrigger'), details: false };
  const { tone, label, reason } = recordChip(record, view);
  return { state: tone, label: joined(label, reason), details: true };
}

/** Pure mapping from knowledge + settings to what is shown on the card. */
export function present(state: PostState, view: ContentView, isFocal: boolean): Presentation {
  const activity = activityChip(state, view);
  const shown: Presentation = { shield: shield(state, view, activity), hidden: false };
  const record = currentRecord(state, view);
  // The post the user navigated to is never folded or hidden, only labelled.
  if (!record || view.mode === 'badge' || isFocal) return shown;
  const chip = recordChip(record, view);
  if (chip.tone !== 'ai') return shown;
  if (view.mode === 'hide') return { ...shown, hidden: true };
  if (state.expanded) return { ...shown, collapse: t(view.lang, 'fold.collapse') };
  return { ...shown, fold: activity ?? chip };
}
