export type DiagnosisVerdict = 'human' | 'uncertain' | 'ai';
export type Lang = 'zh' | 'en';
export type DisplayMode = 'badge' | 'fold' | 'hide';

/** What a provider is told about one post. */
export interface PostInput {
  postId: string;
  authorHandle: string;
  authorDisplayName?: string;
  text: string;
  quotedText?: string;
  isReply: boolean;
  replyToText?: string;
  hasMedia: boolean;
  mediaType?: 'image' | 'video' | 'card' | 'none';
  langHint?: string;
  localHints?: string[];
}
export type DiagnosisInput = PostInput;

export interface DiagnosisResult {
  postId: string;
  score: number;
  verdict: DiagnosisVerdict;
  reason: string;
  signals: string[];
}

export interface DiagnoseOptions {
  language: Lang;
  signal?: AbortSignal;
}

export interface ProviderHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  errorCode?: ErrorCode;
  /** Short and safe to show, e.g. "HTTP 404". Never contains provider text or credentials. */
  errorMessage?: string;
}

/**
 * The only seam between the extension and any classifier. A hosted service is
 * added by implementing this and registering it in providers/registry.ts + meta.ts.
 */
export interface DiagnosisProvider {
  readonly id: string;
  diagnoseBatch(posts: DiagnosisInput[], opts?: DiagnoseOptions): Promise<DiagnosisResult[]>;
  testConnection(): Promise<ProviderHealthCheckResult>;
}

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface Settings {
  enabled: boolean;
  autoScan: boolean;
  mode: DisplayMode;
  threshold: number;
  reasonLang: Lang;
  escalationEnabled: boolean;
  escalationThreshold: number;
  activeProvider: string;
  providers: Record<string, ProviderConfig>;
}

export interface Lists {
  whitelist: string[];
  blocklist: string[];
}

export type LocalSource = 'native_label' | 'heuristic' | 'repeat_offender' | 'blocklist';

/** A finished diagnosis as cached and rendered. `source` is a LocalSource or a provider id. */
export interface DiagnosisRecord {
  score: number;
  verdict: DiagnosisVerdict;
  reason: string;
  signals: string[];
  source: string;
  model?: string;
  cached?: boolean;
}

export type ErrorCode =
  | 'noApiKey'
  | 'authFailed'
  | 'rateLimited'
  | 'timeout'
  | 'network'
  | 'server'
  | 'http'
  | 'invalidResponse'
  | 'customUrlRequired'
  | 'modelRequired'
  | 'permission';

/** Settings subset a content script may see. Deliberately excludes provider config. */
export interface ContentView {
  enabled: boolean;
  autoScan: boolean;
  mode: DisplayMode;
  threshold: number;
  lang: Lang;
  whitelist: string[];
  blocklist: string[];
}

export interface ScanRequest {
  post: PostInput;
  nativeAiLabel: boolean;
  /** User clicked: bypass the short-text filter and jump the queue. */
  manual?: boolean;
  /** Re-diagnose: additionally bypass cache and every other Stage 1 rule. */
  force?: boolean;
}

export type ScanItem =
  | { postId: string; status: 'result'; record: DiagnosisRecord }
  | { postId: string; status: 'pending' }
  | { postId: string; status: 'skipped' }
  | { postId: string; status: 'whitelisted' }
  /** Taken off the queue before it was sent, because the user switched scanning off. */
  | { postId: string; status: 'cancelled' }
  /** `attempted`: the provider was really asked, as opposed to scanning being paused. */
  | { postId: string; status: 'error'; code: ErrorCode; attempted?: boolean };

export type AccountAction = 'block' | 'unblock' | 'whitelist' | 'unwhitelist' | 'resetEscalation';

export interface EscalatedAccount {
  handle: string;
  hits: number;
}

export interface Dashboard {
  settings: Settings;
  lists: Lists;
  escalated: EscalatedAccount[];
  stats: { scanned: number; flagged: number; cacheHits: number };
  cacheCount: number;
  /** Reason Stage 2 is currently not running, if any. */
  problem?: ErrorCode;
}
