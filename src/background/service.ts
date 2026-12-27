import { runStage1 } from '../engine/stage1';
import { configProblem, originPattern } from '../providers/config';
import { type ProviderError, toProviderError } from '../providers/errors';
import { createProvider } from '../providers/registry';
import { normalizeHandle } from '../shared/handles';
import type { ContentMessage, PageMessage, TabPush } from '../shared/messages';
import { defaultSettings, normalizeLists, normalizeSettings } from '../shared/settings';
import { CONTEXT_MAX, TEXT_MAX, truncate } from '../shared/text';
import type {
  AccountAction,
  ContentView,
  Dashboard,
  DiagnosisProvider,
  DiagnosisRecord,
  DiagnosisResult,
  ErrorCode,
  Lists,
  ModelListResult,
  PostInput,
  ProviderConfig,
  ScanItem,
  ScanRequest,
  Settings,
} from '../shared/types';
import { AccountStats } from './accountStats';
import { BatchQueue } from './batchQueue';
import { DailyStats } from './dailyStats';
import type { KV } from './kv';
import { PostCache } from './postCache';
import { withRetry } from './retry';

const COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 5 * 60_000;
/** Consecutive failed batches before auto-scan pauses. */
const FAILURE_LIMIT = 3;
const FLUSH_DELAY_MS = 1000;
const MAX_FLUSH_DELAY_MS = 60_000;

/** Why automatic Stage 2 calls are paused, and what went wrong last. Persisted so it survives worker restarts. */
interface Status {
  authFailed: boolean;
  cooldownUntil: number;
  cooldownCode: ErrorCode;
  /** Latest failure, kept for display until the provider succeeds or is changed. */
  lastCode: ErrorCode | null;
  lastDetail: string;
}

const CLEAR: Status = {
  authFailed: false,
  cooldownUntil: 0,
  cooldownCode: 'rateLimited',
  lastCode: null,
  lastDetail: '',
};

export interface ServiceDeps {
  kv: KV;
  /** Deliver to every open X tab. */
  push(message: TabPush): void;
  /** Called with true while classifier work is outstanding. */
  onBusy?(busy: boolean): void;
  /** Whether the user has granted access to a host (chrome.permissions match pattern). */
  hasAccess?(origin: string): Promise<boolean>;
  createProvider?(id: string, config: ProviderConfig): DiagnosisProvider;
  now?(): number;
  sleep?(ms: number): Promise<void>;
}

/** Owns all persistent state and all classifier traffic. */
export class ShieldService {
  private settings: Settings = defaultSettings();
  private lists: Lists = { whitelist: [], blocklist: [] };
  private status: Status = { ...CLEAR };
  private failures = 0;
  /** The active provider's host is not granted; a request would only fail as a network error. */
  private accessDenied = false;
  private readonly cache: PostCache;
  private readonly accounts: AccountStats;
  private readonly stats: DailyStats;
  private readonly queue: BatchQueue<PostInput>;
  private provider: { key: string; instance: DiagnosisProvider } | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private flushFailures = 0;
  private readonly now: () => number;
  readonly ready: Promise<void>;

  constructor(private readonly deps: ServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.cache = new PostCache(deps.kv, this.now);
    this.accounts = new AccountStats(deps.kv, this.now);
    this.stats = new DailyStats(deps.kv, this.now);
    this.queue = new BatchQueue<PostInput>({ run: (batch, urgent) => this.classify(batch, urgent) });
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const stored = await this.deps.kv.get(null);
    this.settings = normalizeSettings(stored.settings);
    this.lists = normalizeLists(stored.lists);
    this.status = { ...CLEAR, ...(stored.status as Partial<Status> | undefined) };
    this.cache.load(stored);
    this.accounts.load(stored);
    this.stats.load(stored);
    // Rows that expired or predate the current prompt go now rather than with the next diagnosis.
    if (this.cache.dirty) this.scheduleFlush();
    await this.refreshAccess();
  }

  async handleContent(message: ContentMessage): Promise<unknown> {
    await this.ready;
    switch (message.type) {
      case 'content:view':
        return this.view();
      case 'content:scan':
        return message.requests.map((r) => this.scan(r));
      case 'content:touch':
        for (const id of message.postIds) if (this.cache.get(id)) this.stats.recordCacheHit(id);
        this.scheduleFlush();
        return null;
      case 'content:account':
        await this.account(message.action, message.handle);
        return null;
      case 'content:openOptions':
        return null;
    }
  }

  async handlePage(message: PageMessage): Promise<unknown> {
    await this.ready;
    switch (message.type) {
      case 'page:dashboard':
        break;
      case 'page:settings':
        await this.updateSettings(message.patch);
        break;
      case 'page:account':
        await this.account(message.action, message.handle);
        break;
      case 'page:clearCache':
        // Memory is cleared either way; a failed removal is retried with the next flush.
        await this.cache.clear().catch(() => this.retryFlush());
        this.deps.push({ type: 'push:cacheCleared' });
        break;
      case 'page:testProvider': {
        const problem = await this.draftProblem(message.providerId, message.config);
        if (problem) return { ok: false, latencyMs: 0, errorCode: problem };
        return this.makeProvider(message.providerId, message.config).testConnection();
      }
      case 'page:listModels':
        return this.listModels(message.providerId, message.config);
    }
    return this.dashboard();
  }

  /** What keeps an unsaved configuration from being used. */
  private async draftProblem(id: string, config: ProviderConfig): Promise<ErrorCode | null> {
    return configProblem(id, config) ?? ((await this.hasAccess(config)) ? null : 'permission');
  }

  private async listModels(id: string, config: ProviderConfig): Promise<ModelListResult> {
    // The model is what the user is about to choose, so it may still be missing.
    const problem = await this.draftProblem(id, { ...config, model: config.model || '-' });
    if (problem) return { ok: false, errorCode: problem };
    try {
      const models = await this.makeProvider(id, config).listModels?.();
      return models ? { ok: true, models } : { ok: false, errorCode: 'http' };
    } catch (e) {
      const { code, summary } = toProviderError(e);
      return { ok: false, errorCode: code, errorMessage: summary };
    }
  }

  // Stage 1

  private scan(req: ScanRequest): ScanItem {
    const { quotedText, replyToText } = req.post;
    const post: PostInput = {
      ...req.post,
      authorHandle: normalizeHandle(req.post.authorHandle) ?? '',
      text: truncate(req.post.text, TEXT_MAX),
      quotedText: quotedText && truncate(quotedText, CONTEXT_MAX),
      replyToText: replyToText && truncate(replyToText, CONTEXT_MAX),
    };
    const { postId } = post;
    if (!this.settings.enabled) return { postId, status: 'skipped' };

    const { threshold, escalationEnabled, escalationThreshold } = this.settings;
    const outcome = runStage1(
      { ...req, post },
      {
        isWhitelisted: (h) => this.lists.whitelist.includes(h),
        isBlocklisted: (h) => this.lists.blocklist.includes(h),
        isEscalated: (h) => escalationEnabled && this.accounts.isEscalated(h, escalationThreshold),
        cached: (id) => this.cache.get(id),
      },
    );
    switch (outcome.kind) {
      case 'whitelisted':
      case 'skipped':
        return { postId, status: outcome.kind };
      case 'result':
        if (outcome.from === 'rule') this.commit(post, outcome.record);
        else {
          if (outcome.from === 'cache') this.stats.recordCacheHit(postId);
          this.stats.recordScan(postId, outcome.record.score >= threshold);
        }
        this.scheduleFlush();
        return { postId, status: 'result', record: outcome.record };
      case 'classify': {
        const urgent = !!(req.manual || req.force);
        // Sent just before the page learned that auto-scan is off.
        if (!urgent && !this.settings.autoScan) return { postId, status: 'cancelled' };
        const problem = urgent ? this.configProblem() : this.problem();
        if (problem) return this.refused(postId, problem);
        const hints = [...new Set([...(post.localHints ?? []), ...outcome.hints])];
        this.deps.onBusy?.(true);
        this.queue.enqueue({ ...post, localHints: hints.length ? hints : undefined }, urgent);
        return { postId, status: 'pending' };
      }
    }
  }

  /** Store a fresh diagnosis and update every derived counter. */
  private commit(post: PostInput, record: DiagnosisRecord): void {
    const handle = post.authorHandle;
    this.cache.set(post.postId, record);
    if (this.lists.whitelist.includes(handle)) return;
    const flagged = record.score >= this.settings.threshold;
    this.stats.recordScan(post.postId, flagged);
    if (!handle || this.lists.blocklist.includes(handle)) return;
    if (flagged) this.accounts.recordHit(handle, post.postId);
    else this.accounts.removeHit(handle, post.postId);
  }

  // Stage 2

  private async classify(batch: PostInput[], urgent: boolean): Promise<void> {
    const wanted = () => this.settings.enabled && (urgent || this.settings.autoScan);
    let items: ScanItem[] | undefined;
    // No outcome means the provider was replaced or scanning switched off meanwhile.
    while (!items) {
      items = wanted()
        ? await this.attempt(batch, urgent, wanted)
        : batch.map(({ postId }) => ({ postId, status: 'cancelled' }));
    }
    this.deps.push({ type: 'push:results', items });
    await this.flush();
    // The queue marks this batch finished only after we return.
    setTimeout(() => this.releaseIfIdle(), 0);
  }

  /** One provider's answer for a batch, or undefined when its failure no longer matters. */
  private async attempt(batch: PostInput[], urgent: boolean, wanted: () => boolean): Promise<ScanItem[] | undefined> {
    // Settings can change at any await; use one consistent snapshot.
    const { activeProvider, reasonLang } = this.settings;
    const model = this.settings.providers[activeProvider]?.model || undefined;
    const key = this.providerKey();
    const current = () => key === this.providerKey();

    await this.refreshAccess();
    if (!current()) return undefined;
    const problem = urgent ? this.configProblem() : this.problem();
    if (problem) return batch.map(({ postId }) => this.refused(postId, problem));

    let results: DiagnosisResult[] = [];
    let failure: { code: ErrorCode; detail?: string } = { code: 'invalidResponse' };
    try {
      const provider = this.activeProvider();
      results = await withRetry(
        () => provider.diagnoseBatch(batch, { language: reasonLang }),
        this.deps.sleep,
        () => !current() || !wanted(),
      );
      if (current()) {
        this.failures = 0;
        this.setStatus(CLEAR);
      }
    } catch (e) {
      // A replaced provider or key says nothing about the one now in use.
      if (!current()) return undefined;
      const error = toProviderError(e);
      failure = { code: error.code, ...(error.summary ? { detail: error.summary } : {}) };
      this.onFailure(error);
      if (!wanted()) return undefined;
    }

    const byId = new Map(results.map((r) => [r.postId, r]));
    return batch.map((post): ScanItem => {
      const result = byId.get(post.postId);
      if (!result) return { postId: post.postId, status: 'error', ...failure, attempted: true };
      const { score, verdict, reason, signals } = result;
      const record: DiagnosisRecord = { score, verdict, reason, signals, source: activeProvider, model };
      this.commit(post, record);
      return { postId: post.postId, status: 'result', record };
    });
  }

  private releaseIfIdle(): void {
    if (this.queue.idle) this.deps.onBusy?.(false);
  }

  private onFailure(error: ProviderError): void {
    this.failures++;
    const status: Status = { ...this.status, lastCode: error.code, lastDetail: error.summary ?? '' };
    if (error.code === 'authFailed') {
      this.setStatus({ ...status, authFailed: true });
    } else if (error.code === 'rateLimited' || this.failures >= FAILURE_LIMIT) {
      const wait = Math.min(MAX_COOLDOWN_MS, Math.max(COOLDOWN_MS, error.retryAfterMs ?? 0));
      this.failures = 0;
      this.setStatus({ ...status, cooldownUntil: this.now() + wait, cooldownCode: error.code });
    } else {
      this.setStatus(status);
    }
    const paused = this.problem();
    if (!paused) return;
    const dropped = this.queue.drain();
    if (dropped.length) {
      this.deps.push({
        type: 'push:results',
        items: dropped.map((p) => this.refused(p.postId, paused)),
      });
    }
  }

  /** A post that was not sent, with the server's explanation if a failure is what paused scanning. */
  private refused(postId: string, code: ErrorCode): ScanItem {
    const { lastCode, lastDetail } = this.status;
    return { postId, status: 'error', code, ...(code === lastCode && lastDetail ? { detail: lastDetail } : {}) };
  }

  private setStatus(next: Status): void {
    const same = (Object.keys(next) as (keyof Status)[]).every((k) => this.status[k] === next[k]);
    if (same) return;
    this.status = { ...next };
    this.deps.kv.set({ status: this.status }).catch(() => undefined);
  }

  private configProblem(): ErrorCode | null {
    const { activeProvider, providers } = this.settings;
    return configProblem(activeProvider, providers[activeProvider]!) ?? (this.accessDenied ? 'permission' : null);
  }

  private async hasAccess({ baseUrl }: ProviderConfig): Promise<boolean> {
    if (!this.deps.hasAccess || !URL.canParse(baseUrl)) return true;
    // If the check itself fails, let the request tell.
    return this.deps.hasAccess(originPattern(baseUrl)).catch(() => true);
  }

  private async refreshAccess(): Promise<void> {
    const key = this.providerKey();
    const granted = await this.hasAccess(this.settings.providers[this.settings.activeProvider]!);
    if (key === this.providerKey()) this.accessDenied = !granted;
  }

  /** Host access was granted or revoked, possibly from chrome://extensions. */
  async permissionsChanged(): Promise<void> {
    await this.ready;
    const before = this.accessDenied;
    await this.refreshAccess();
    // A view push also makes pages retry what they had given up on.
    if (before !== this.accessDenied) this.pushView();
  }

  /** Anything that should keep auto-scan from calling the provider right now. */
  private problem(): ErrorCode | null {
    return (
      this.configProblem() ??
      (this.status.authFailed ? 'authFailed' : null) ??
      (this.status.cooldownUntil > this.now() ? this.status.cooldownCode : null)
    );
  }

  private makeProvider(id: string, config: ProviderConfig): DiagnosisProvider {
    return (this.deps.createProvider ?? createProvider)(id, config);
  }

  /** Changes whenever requests would go somewhere else or carry another key or header. */
  private providerKey(): string {
    const { activeProvider, providers } = this.settings;
    return JSON.stringify([activeProvider, providers[activeProvider]]);
  }

  private activeProvider(): DiagnosisProvider {
    const id = this.settings.activeProvider;
    const config = this.settings.providers[id]!;
    const key = this.providerKey();
    if (this.provider?.key !== key) this.provider = { key, instance: this.makeProvider(id, config) };
    return this.provider.instance;
  }

  // State changes

  private async updateSettings(patch: Partial<Settings>): Promise<void> {
    const before = this.settings;
    this.settings = normalizeSettings({
      ...before,
      ...patch,
      providers: { ...before.providers, ...patch.providers },
    });
    if (patch.providers || patch.activeProvider) {
      this.failures = 0;
      this.setStatus(CLEAR);
    }
    const { enabled, autoScan, escalationEnabled, escalationThreshold } = this.settings;
    // Off also covers clicks still queued; auto-scan off leaves those alone.
    const cancelled = enabled && autoScan ? [] : this.queue.drain(!enabled);
    this.releaseIfIdle();
    if (patch.providers || patch.activeProvider) await this.refreshAccess();

    this.pushView();
    if (cancelled.length) {
      this.deps.push({
        type: 'push:results',
        items: cancelled.map(({ postId }) => ({ postId, status: 'cancelled' })),
      });
    }
    // Open pages may show verdicts that no longer follow from the repeat-offender rules.
    if (
      before.escalationEnabled &&
      (!escalationEnabled || escalationThreshold > before.escalationThreshold)
    ) {
      this.deps.push({ type: 'push:accountReset' });
    }
    await this.deps.kv.set({ settings: this.settings });
  }

  private async account(action: AccountAction, rawHandle: string): Promise<void> {
    const handle = normalizeHandle(rawHandle);
    if (!handle) return;
    const without = (list: string[]) => list.filter((h) => h !== handle);
    const { whitelist, blocklist } = this.lists;
    // An account is on at most one list; listing it also settles its repeat-offender status.
    switch (action) {
      case 'block':
        this.lists = { whitelist: without(whitelist), blocklist: [handle, ...without(blocklist)] };
        break;
      case 'whitelist':
        this.lists = { whitelist: [handle, ...without(whitelist)], blocklist: without(blocklist) };
        break;
      case 'unblock':
        this.lists = { whitelist, blocklist: without(blocklist) };
        break;
      case 'unwhitelist':
        this.lists = { whitelist: without(whitelist), blocklist };
        break;
      case 'resetEscalation':
        break;
    }
    if (action === 'block' || action === 'whitelist' || action === 'resetEscalation') this.accounts.reset(handle);
    await this.deps.kv.set({ lists: this.lists });
    await this.accounts.flush();
    this.pushView();
    this.deps.push({ type: 'push:accountReset', handle });
  }

  private view(): ContentView {
    const { enabled, autoScan, mode, threshold, reasonLang } = this.settings;
    return { enabled, autoScan, mode, threshold, lang: reasonLang, ...this.lists };
  }

  private pushView(): void {
    this.deps.push({ type: 'push:view', view: this.view() });
  }

  private dashboard(): Dashboard {
    const { lastCode, lastDetail } = this.status;
    return {
      settings: this.settings,
      lists: this.lists,
      escalated: this.accounts.escalated(this.settings.escalationThreshold),
      stats: this.stats.counts(),
      cacheCount: this.cache.size,
      problem: this.problem() ?? undefined,
      lastError: lastCode ? { code: lastCode, detail: lastDetail || undefined } : undefined,
    };
  }

  private scheduleFlush(delay = FLUSH_DELAY_MS): void {
    this.flushTimer ??= setTimeout(() => void this.flush(), delay);
  }

  /** Backs off so that a full disk does not keep the worker busy forever. */
  private retryFlush(): void {
    this.flushFailures++;
    this.scheduleFlush(Math.min(MAX_FLUSH_DELAY_MS, FLUSH_DELAY_MS * 2 ** this.flushFailures));
  }

  async flush(): Promise<void> {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    const writes = await Promise.allSettled([this.cache.flush(), this.accounts.flush(), this.stats.flush()]);
    // Quota or I/O failure: keep serving from memory; each store remembers what it still has to write.
    if (writes.some((w) => w.status === 'rejected')) this.retryFlush();
    else this.flushFailures = 0;
  }
}
