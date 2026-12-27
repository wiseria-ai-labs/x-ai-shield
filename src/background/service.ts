import { runStage1 } from '../engine/stage1';
import { configProblem } from '../providers/config';
import { ProviderError, toProviderError } from '../providers/errors';
import { createProvider } from '../providers/registry';
import { normalizeHandle } from '../shared/handles';
import type { ContentMessage, PageMessage, TabPush } from '../shared/messages';
import { defaultSettings, normalizeLists, normalizeSettings } from '../shared/settings';
import { truncate } from '../shared/text';
import type {
  AccountAction,
  ContentView,
  Dashboard,
  DiagnosisProvider,
  DiagnosisRecord,
  DiagnosisResult,
  ErrorCode,
  Lists,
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

/** Why automatic Stage 2 calls are paused. Persisted so it survives worker restarts. */
interface Status {
  authFailed: boolean;
  cooldownUntil: number;
  cooldownCode: ErrorCode;
}

const CLEAR: Status = { authFailed: false, cooldownUntil: 0, cooldownCode: 'rateLimited' };

export interface ServiceDeps {
  kv: KV;
  /** Deliver to every open X tab. */
  push(message: TabPush): void;
  /** Called with true while classifier work is outstanding. */
  onBusy?(busy: boolean): void;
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
  private readonly cache: PostCache;
  private readonly accounts: AccountStats;
  private readonly stats: DailyStats;
  private readonly queue: BatchQueue<PostInput>;
  private provider: { key: string; instance: DiagnosisProvider } | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly now: () => number;
  readonly ready: Promise<void>;

  constructor(private readonly deps: ServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.cache = new PostCache(deps.kv, this.now);
    this.accounts = new AccountStats(deps.kv, this.now);
    this.stats = new DailyStats(deps.kv, this.now);
    this.queue = new BatchQueue<PostInput>({ run: (batch) => this.classify(batch) });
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
        await this.cache.clear();
        this.deps.push({ type: 'push:cacheCleared' });
        break;
      case 'page:testProvider': {
        const problem = configProblem(message.providerId, message.config);
        if (problem) return { ok: false, latencyMs: 0, errorCode: problem };
        return this.makeProvider(message.providerId, message.config).testConnection();
      }
    }
    return this.dashboard();
  }

  // Stage 1

  private scan(req: ScanRequest): ScanItem {
    const post: PostInput = {
      ...req.post,
      authorHandle: normalizeHandle(req.post.authorHandle) ?? '',
      text: truncate(req.post.text, 800),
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
        const problem = urgent ? this.configProblem() : this.problem();
        if (problem) return { postId, status: 'error', code: problem };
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

  private async classify(batch: PostInput[]): Promise<void> {
    // The provider can change while a batch is queued; use one consistent snapshot.
    const { activeProvider, reasonLang } = this.settings;
    const model = this.settings.providers[activeProvider]?.model || undefined;
    let results: DiagnosisResult[] = [];
    let failure: ErrorCode = 'invalidResponse';
    try {
      const problem = this.configProblem();
      if (problem) throw new ProviderError(problem);
      const provider = this.activeProvider();
      results = await withRetry(() => provider.diagnoseBatch(batch, { language: reasonLang }), this.deps.sleep);
      this.failures = 0;
      this.setStatus(CLEAR);
    } catch (e) {
      const error = toProviderError(e);
      failure = error.code;
      this.onFailure(error);
    }

    const byId = new Map(results.map((r) => [r.postId, r]));
    const items = batch.map((post): ScanItem => {
      const result = byId.get(post.postId);
      if (!result) return { postId: post.postId, status: 'error', code: failure };
      const { score, verdict, reason, signals } = result;
      const record: DiagnosisRecord = { score, verdict, reason, signals, source: activeProvider, model };
      this.commit(post, record);
      return { postId: post.postId, status: 'result', record };
    });
    this.deps.push({ type: 'push:results', items });
    await this.flush();
    // The queue marks this batch finished only after we return.
    setTimeout(() => this.queue.idle && this.deps.onBusy?.(false), 0);
  }

  private onFailure(error: ProviderError): void {
    this.failures++;
    if (error.code === 'authFailed') {
      this.setStatus({ ...this.status, authFailed: true });
    } else if (error.code === 'rateLimited' || this.failures >= FAILURE_LIMIT) {
      const wait = Math.min(MAX_COOLDOWN_MS, Math.max(COOLDOWN_MS, error.retryAfterMs ?? 0));
      this.failures = 0;
      this.setStatus({ ...this.status, cooldownUntil: this.now() + wait, cooldownCode: error.code });
    }
    const paused = this.problem();
    if (!paused) return;
    const dropped = this.queue.drainWaiting();
    if (dropped.length) {
      this.deps.push({
        type: 'push:results',
        items: dropped.map((p) => ({ postId: p.postId, status: 'error', code: paused })),
      });
    }
  }

  private setStatus(next: Status): void {
    const same = (Object.keys(next) as (keyof Status)[]).every((k) => this.status[k] === next[k]);
    if (same) return;
    this.status = { ...next };
    void this.deps.kv.set({ status: this.status });
  }

  private configProblem(): ErrorCode | null {
    const { activeProvider, providers } = this.settings;
    return configProblem(activeProvider, providers[activeProvider]!);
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

  private activeProvider(): DiagnosisProvider {
    const id = this.settings.activeProvider;
    const config = this.settings.providers[id]!;
    const key = JSON.stringify([id, config]);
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
    await this.deps.kv.set({ settings: this.settings });
    this.pushView();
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
    return {
      settings: this.settings,
      lists: this.lists,
      escalated: this.accounts.escalated(this.settings.escalationThreshold),
      stats: this.stats.counts(),
      cacheCount: this.cache.size,
      problem: this.problem() ?? undefined,
    };
  }

  private scheduleFlush(): void {
    this.flushTimer ??= setTimeout(() => void this.flush(), FLUSH_DELAY_MS);
  }

  async flush(): Promise<void> {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    try {
      await Promise.all([this.cache.flush(), this.accounts.flush(), this.stats.flush()]);
    } catch {
      // Quota or I/O failure: keep serving from memory.
    }
  }
}
