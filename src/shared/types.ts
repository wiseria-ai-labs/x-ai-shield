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
  /** Short and safe to show as text, e.g. "HTTP 404 · Unknown model". Never contains credentials. */
  errorMessage?: string;
}

export type ModelListResult =
  | { ok: true; models: string[] }
  | { ok: false; errorCode: ErrorCode; errorMessage?: string };

/**
 * The only seam between the extension and any classifier. A hosted service is
 * added by implementing this and registering it in providers/registry.ts + meta.ts;
 * one that speaks a known protocol only needs an entry in meta.ts.
 */
export interface DiagnosisProvider {
  readonly id: string;
  diagnoseBatch(posts: DiagnosisInput[], opts?: DiagnoseOptions): Promise<DiagnosisResult[]>;
  testConnection(): Promise<ProviderHealthCheckResult>;
  /** Absent when the service has no model list. */
  listModels?(): Promise<string[]>;
}

export interface CustomHeader {
  name: string;
  value: string;
}

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Sent with every request, for providers whose meta says `customHeaders`. As sensitive as the key. */
  headers?: CustomHeader[];
}

export interface Settings {
  enabled: boolean;
  autoScan: boolean;
  mode: DisplayMode;
  threshold: number;
  /** Scoring scale `threshold` refers to; see normalizeSettings. */
  rubricVersion: number;
  reasonLang: Lang;
  escalationEnabled: boolean;
  escalationThreshold: number;
  /** Layout of `providers`; see normalizeSettings. */
  providersVersion: number;
  activeProvider: string;
  /** By provider id (see providers/meta.ts). Each protocol of the Custom API is an entry of its own. */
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
  | 'invalidHeader'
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
  /**
   * `attempted`: the provider was really asked, as opposed to scanning being paused.
   * `detail`: sanitized but untrusted server text.
   */
  | { postId: string; status: 'error'; code: ErrorCode; detail?: string; attempted?: boolean };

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
  /** The provider's latest failure, until it succeeds or is changed. */
  lastError?: { code: ErrorCode; detail?: string };
}
