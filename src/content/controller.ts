import { providerMeta } from '../providers/meta';
import { errorText, reasonText, signalLabel, t, type StringKey } from '../shared/i18n';
import type { ContentMessage, Responses, TabPush } from '../shared/messages';
import type { AccountAction, ContentView, ScanItem, ScanRequest } from '../shared/types';
import { ARTICLE, extractPost, identify, noteSections, ownTextNode, readText, type PageContext } from './extract';
import { Popover, showToast, type PopoverAction, type PopoverModel } from './popover';
import { currentRecord, failureText, newState, present, recordChip, type PostState, type ShieldModel } from './state';
import { syncTheme } from './theme';
import { collapseRow, createHost, foldBar, shieldButton, type Host } from './ui';

/** A post must stay near the viewport this long, so flinging past costs nothing. */
const DWELL_MS = 150;
const TICK_MS = 1000;
const RETRY_MS = 30_000;
/** Longer than the worst case of queueing plus every retry. */
const PENDING_LIMIT_MS = 90_000;
const MAX_ATTEMPTS = 3;
const MAX_STATES = 1500;

export interface Transport {
  send<M extends ContentMessage>(message: M): Promise<Responses[M['type']] | null>;
}

/** Link between one rendered <article> and the post it currently shows. */
interface Binding {
  article: HTMLElement;
  /** Observed instead of the card, which has no box once we hide it. */
  cell: Element;
  postId: string;
  state: PostState;
  visible: boolean;
  /** Diagnosis was already known when the node appeared: count it as a cache hit once seen. */
  revisit: boolean;
  collapse?: Host;
  bar?: Host;
  shield?: Host;
  hiddenEl?: Element;
}

const LOCAL_SOURCES: Record<string, StringKey> = {
  native_label: 'popover.source.nativeLabel',
  heuristic: 'popover.source.heuristic',
  repeat_offender: 'popover.source.repeatOffender',
  blocklist: 'popover.source.blocklist',
};

export class Controller {
  private view: ContentView | undefined;
  private active = false;
  private states = new Map<string, PostState>();
  private readonly bindings = new Map<HTMLElement, Binding>();
  private popover: Popover | undefined;
  private roots: Element[] = [];
  private frame = 0;
  private scanTimer: ReturnType<typeof setTimeout> | undefined;
  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private path = '';
  private page: PageContext = {};

  private readonly mutations = new MutationObserver(() => this.schedule());
  private readonly viewport = new IntersectionObserver((entries) => this.onIntersect(entries), {
    rootMargin: '200px 0px',
  });

  constructor(private readonly transport: Transport) {}

  onPush(message: TabPush): void {
    switch (message.type) {
      case 'push:view':
        this.setView(message.view);
        break;
      case 'push:results':
        this.applyItems(message.items);
        break;
      case 'push:accountReset':
        for (const state of this.states.values()) {
          if (message.handle !== undefined && state.handle !== message.handle) continue;
          state.counted = false;
          if (state.record?.source === 'repeat_offender') state.record = undefined;
        }
        this.renderAll();
        this.scheduleScan();
        break;
      case 'push:cacheCleared':
        // Cards on screen keep their verdict; anything rendered from now on is diagnosed afresh.
        for (const [postId, state] of this.states) {
          if (this.isBound(postId)) state.stale = !!state.record;
          else if (!state.pendingSince) this.states.delete(postId);
        }
        break;
    }
  }

  setView(view: ContentView): void {
    this.view = view;
    for (const state of this.states.values()) {
      state.retryAt = 0;
      state.attempts = 0;
      // The key may have been added just now, and then a click should diagnose, not open Options again.
      if (state.error === 'noApiKey') state.error = undefined;
    }
    if (view.enabled && !this.active) this.activate();
    else if (!view.enabled && this.active) this.deactivate();
    else if (this.active) {
      this.renderAll();
      this.scheduleScan();
    }
  }

  deactivate(): void {
    this.active = false;
    this.mutations.disconnect();
    clearInterval(this.tickTimer);
    clearTimeout(this.scanTimer);
    this.scanTimer = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.roots = [];
    this.popover?.destroy();
    this.popover = undefined;
    for (const b of [...this.bindings.values()]) this.unbind(b);
    document.documentElement.removeAttribute('data-xas-theme');
  }

  private activate(): void {
    this.active = true;
    this.popover = new Popover();
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
    this.sync();
  }

  /** Slow housekeeping for things X gives no event for. */
  private tick(): void {
    syncTheme();
    // X renders dialogs, such as the photo viewer with its replies, outside <main>.
    const roots = [document.querySelector('main') ?? document.body, document.getElementById('layers')].filter(
      (el) => el !== null,
    );
    if (roots.length !== this.roots.length || roots.some((el, i) => el !== this.roots[i])) {
      this.roots = roots;
      this.mutations.disconnect();
      for (const root of roots) {
        this.mutations.observe(root, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['href'],
        });
      }
    }
    // Catches posts in any other place.
    this.schedule();
    const limit = Date.now() - PENDING_LIMIT_MS;
    for (const [postId, state] of this.states) {
      if (state.pendingSince && state.pendingSince < limit) {
        this.applyItems([{ postId, status: 'error', code: 'timeout', attempted: true }]);
      }
    }
    this.scheduleScan();
  }

  // Binding cards to posts

  private schedule(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.sync();
    });
  }

  /** Reconcile bindings with the DOM. X recycles nodes, so identity is re-read every time. */
  private sync(): void {
    if (!this.active) return;
    this.updatePage();
    const articles = document.querySelectorAll<HTMLElement>(ARTICLE);
    const seen = new Set<HTMLElement>(articles);
    for (const b of [...this.bindings.values()]) if (!seen.has(b.article)) this.unbind(b);
    for (const article of articles) {
      const identity = identify(article);
      const bound = this.bindings.get(article);
      if (bound && bound.postId === identity?.postId) {
        this.render(bound);
        continue;
      }
      if (bound) this.unbind(bound);
      if (identity) this.bind(article, identity.postId, identity.handle);
    }
    noteSections(this.page);
  }

  private updatePage(): void {
    if (location.pathname !== this.path) {
      this.path = location.pathname;
      this.page = {
        focalId: /\/status\/(\d+)/.exec(this.path)?.[1],
        overlay: /\/status\/\d+\/(?:photo|video)\//.test(this.path),
      };
      this.popover?.close();
    }
    if (this.page.focalId && !this.page.focalText) {
      const focal = document.querySelector(`article[data-xas-post-id="${this.page.focalId}"]`);
      if (focal) this.page.focalText = readText(ownTextNode(focal));
    }
  }

  private bind(article: HTMLElement, postId: string, handle: string): void {
    let state = this.states.get(postId);
    if (!state || (state.stale && !this.isBound(postId))) {
      state = newState(handle);
      this.states.set(postId, state);
      this.pruneStates();
    }
    const cell = article.closest('[data-testid="cellInnerDiv"]') ?? article;
    const b: Binding = { article, cell, postId, state, visible: false, revisit: !!state.record };
    this.bindings.set(article, b);
    article.setAttribute('data-xas-post-id', postId);
    this.viewport.observe(cell);
    this.render(b);
  }

  private unbind(b: Binding): void {
    this.viewport.unobserve(b.cell);
    if (this.popover?.postId === b.postId) this.popover.close();
    b.collapse?.el.remove();
    b.bar?.el.remove();
    b.shield?.el.remove();
    b.hiddenEl?.removeAttribute('data-xas-view');
    b.article.removeAttribute('data-xas-view');
    b.article.removeAttribute('data-xas-post-id');
    this.bindings.delete(b.article);
  }

  private isBound(postId: string): boolean {
    for (const b of this.bindings.values()) if (b.postId === postId) return true;
    return false;
  }

  private pruneStates(): void {
    if (this.states.size <= MAX_STATES) return;
    const bound = new Set([...this.bindings.values()].map((b) => b.postId));
    for (const id of this.states.keys()) {
      if (this.states.size <= MAX_STATES * 0.8) break;
      if (!bound.has(id)) this.states.delete(id);
    }
  }

  // Scanning

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      for (const b of this.bindings.values()) if (b.cell === entry.target) b.visible = entry.isIntersecting;
    }
    this.scheduleScan();
  }

  private scheduleScan(): void {
    if (!this.active) return;
    this.scanTimer ??= setTimeout(() => {
      this.scanTimer = undefined;
      this.scanVisible();
    }, DWELL_MS);
  }

  /** A hidden card without a surrounding cell can never intersect, so take it as seen. */
  private isSeen(b: Binding): boolean {
    return b.visible || b.hiddenEl === b.cell;
  }

  private wantsScan(b: Binding, view: ContentView): boolean {
    const { state } = b;
    if (!this.isSeen(b) || state.pendingSince || view.whitelist.includes(state.handle)) return false;
    if (Date.now() < state.retryAt || state.attempts >= MAX_ATTEMPTS) return false;
    if (view.blocklist.includes(state.handle)) return !state.counted;
    return view.autoScan && !state.record && !state.skipped;
  }

  private scanVisible(): void {
    const { view } = this;
    if (!this.active || !view || document.hidden) return;
    const requests = new Map<string, ScanRequest>();
    const revisited: string[] = [];
    for (const b of this.bindings.values()) {
      if (this.isSeen(b) && b.revisit && !view.whitelist.includes(b.state.handle)) {
        b.revisit = false;
        revisited.push(b.postId);
      }
      if (requests.has(b.postId) || !this.wantsScan(b, view)) continue;
      const extracted = extractPost(b.article, this.page);
      if (extracted?.post.postId === b.postId) requests.set(b.postId, extracted);
    }
    if (revisited.length) void this.transport.send({ type: 'content:touch', postIds: revisited });
    if (requests.size) void this.request([...requests.values()], false);
  }

  private async request(requests: ScanRequest[], manual: boolean): Promise<void> {
    const states = requests.map((r) => this.states.get(r.post.postId));
    for (const state of states) {
      if (!state) continue;
      state.pendingSince = Date.now();
      state.queued = false;
      state.error = undefined;
      state.errorDetail = undefined;
      state.manual = manual;
    }
    const items = await this.transport.send({ type: 'content:scan', requests });
    this.applyItems(
      items ??
        requests.map((r): ScanItem => ({ postId: r.post.postId, status: 'error', code: 'network', attempted: true })),
    );
  }

  private applyItems(items: ScanItem[]): void {
    const changed = new Set<string>();
    for (const item of items) {
      const state = this.states.get(item.postId);
      if (!state) continue;
      changed.add(item.postId);
      if (item.status === 'pending') {
        // Ignored when the result has already overtaken this acknowledgement.
        if (state.pendingSince) state.queued = true;
        continue;
      }
      state.pendingSince = undefined;
      state.queued = false;
      if (item.status === 'result') {
        state.error = undefined;
        state.errorDetail = undefined;
        state.skipped = false;
        if (item.record.source === 'blocklist') state.counted = true;
        else {
          state.record = item.record;
          state.stale = false;
        }
      } else if (item.status === 'skipped') {
        state.skipped = true;
      } else if (item.status === 'error') {
        state.error = item.code;
        state.errorDetail = item.detail;
        state.retryAt = Date.now() + RETRY_MS;
        // Replies like "cooling down" cost nothing, so they do not use up the post's chances.
        if (item.attempted && !state.manual) state.attempts++;
        // The earlier verdict stays on the card, so report a failed re-diagnosis separately.
        if (state.manual && state.record && this.view) showToast(errorText(this.view.lang, item.code));
      }
    }
    for (const b of this.bindings.values()) if (changed.has(b.postId)) this.render(b);
  }

  // User actions

  private diagnose(b: Binding, force: boolean): void {
    const extracted = extractPost(b.article, this.page);
    if (!extracted || extracted.post.postId !== b.postId) return;
    void this.request([{ ...extracted, manual: true, force }], true);
    this.renderPost(b.postId);
  }

  /** A click on the shield, or on the verdict in the fold bar. */
  private onStatus(b: Binding, host: Host): void {
    const { state } = b;
    const view = this.view!;
    if (view.whitelist.includes(state.handle) || currentRecord(state, view)) this.togglePopover(b, host);
    else if (state.pendingSince && state.manual) return;
    else if (state.error === 'noApiKey' && state.manual) void this.transport.send({ type: 'content:openOptions' });
    else this.diagnose(b, false);
  }

  private async changeAccount(action: AccountAction, handle: string, toast?: StringKey): Promise<void> {
    this.popover?.close();
    // The background answers with a push:view that re-renders every tab.
    await this.transport.send({ type: 'content:account', action, handle });
    if (toast && this.view) showToast(t(this.view.lang, toast));
  }

  private togglePopover(b: Binding, host: Host): void {
    if (this.popover!.postId === b.postId) this.popover!.close();
    else this.popover!.open(b.postId, host.el, this.popoverModel(b));
  }

  private popoverModel(b: Binding): PopoverModel {
    const view = this.view!;
    const { lang } = view;
    const { handle } = b.state;
    const action = (id: AccountAction, label: StringKey, toast?: StringKey): PopoverAction => ({
      id,
      label: t(lang, label),
      run: () => void this.changeAccount(id, handle, toast),
    });
    const record = currentRecord(b.state, view);
    if (!record) {
      return {
        tone: 'human',
        title: t(lang, 'lists.tab.whitelist'),
        source: `@${handle}`,
        signals: [],
        actions: [action('unwhitelist', 'popover.action.unwhitelistAccount')],
      };
    }

    const { tone, label } = recordChip(record, view);
    const sourceKey = LOCAL_SOURCES[record.source] ?? providerMeta(record.source)?.label;
    const source = [sourceKey ? t(lang, sourceKey) : record.source, record.cached && t(lang, 'popover.source.cache')];
    const blocked = record.source === 'blocklist';
    const pending = !!b.state.pendingSince;
    const actions: PopoverAction[] = [];
    // The blocklist always wins, so re-diagnosing a blocked account would change nothing.
    if (!blocked) {
      actions.push({
        id: 'rediagnose',
        label: t(lang, pending ? 'badge.scanning' : 'popover.action.rediagnose'),
        disabled: pending,
        run: () => this.diagnose(b, true),
      });
    }
    if (handle) {
      actions.push(
        blocked
          ? action('unblock', 'popover.action.unblockAccount')
          : action('block', 'popover.action.blockAccount', 'popover.toast.blocked'),
        action('whitelist', 'popover.action.whitelistAccount', 'popover.toast.whitelisted'),
      );
    }
    return {
      tone,
      title: label,
      source: source.filter(Boolean).join(' · '),
      reason: reasonText(lang, record),
      failure: b.state.manual && !blocked ? failureText(b.state, view) : undefined,
      signals: record.signals.map((s) => signalLabel(lang, s)),
      actions,
    };
  }

  // Rendering

  private renderAll(): void {
    for (const b of this.bindings.values()) this.render(b);
  }

  private renderPost(postId: string): void {
    for (const b of this.bindings.values()) if (b.postId === postId) this.render(b);
  }

  /** Idempotent: brings the card in line with state, and re-attaches anything X re-rendered away. */
  private render(b: Binding): void {
    const { view } = this;
    if (!view) return;
    const { article, state } = b;
    const p = present(state, view, b.postId === this.page.focalId);

    const hiddenEl = p.hidden
      ? (article.closest('[data-testid="cellInnerDiv"]')?.firstElementChild ?? article)
      : undefined;
    if (b.hiddenEl && b.hiddenEl !== hiddenEl) b.hiddenEl.removeAttribute('data-xas-view');
    b.hiddenEl = hiddenEl;
    if (hiddenEl) setAttr(hiddenEl, 'data-xas-view', 'hidden');
    if (p.fold) setAttr(article, 'data-xas-view', 'folded');
    else if (hiddenEl !== article) article.removeAttribute('data-xas-view');

    this.renderShield(b, p.shield);

    if (p.fold) {
      const fold = p.fold;
      const host = (b.bar ??= createHost('bar'));
      const blocked = view.blocklist.includes(state.handle);
      const labels = {
        expand: t(view.lang, 'fold.expand'),
        block: blocked || !state.handle ? undefined : t(view.lang, 'fold.blockAccount'),
      };
      host.render(JSON.stringify([fold, labels]), () =>
        foldBar(fold, state.handle, labels, {
          open: () => this.onStatus(b, host),
          expand: () => this.setExpanded(b, true),
          block: () => void this.changeAccount('block', state.handle, 'popover.toast.blocked'),
        }),
      );
      if (host.el.parentElement !== article) {
        // Align with X's 16px gutter whether X pads the card itself or its hidden contents.
        const own = parseFloat(getComputedStyle(article).paddingLeft) || 0;
        host.el.style.paddingInline = `${Math.max(0, 16 - own)}px`;
        article.append(host.el);
      }
    } else {
      b.bar?.el.remove();
      b.bar = undefined;
    }

    if (p.collapse) {
      const label = p.collapse;
      const host = (b.collapse ??= createHost('collapse'));
      host.render(label, () => collapseRow(label, () => this.setExpanded(b, false)));
      placeBelowText(article, host.el);
    } else {
      b.collapse?.el.remove();
      b.collapse = undefined;
    }

    if (this.popover?.postId === b.postId) {
      if (p.hidden) this.popover.close();
      else this.popover.update(this.popoverModel(b));
    }
  }

  private renderShield(b: Binding, model: ShieldModel): void {
    const host = (b.shield ??= createHost('shield'));
    host.render(JSON.stringify(model), () => shieldButton(model, () => this.onStatus(b, host)));
    if (b.article.contains(host.el)) return;
    const caret = b.article.querySelector('[data-testid="caret"]');
    if (caret) caret.before(host.el);
    else b.article.querySelector('[data-testid="User-Name"]')?.after(host.el);
  }

  private setExpanded(b: Binding, expanded: boolean): void {
    b.state.expanded = expanded;
    this.popover?.close();
    this.renderPost(b.postId);
  }
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Directly below the text or, without one, above the actions. */
function placeBelowText(article: HTMLElement, el: HTMLElement): void {
  const text = ownTextNode(article);
  if (text) {
    const more = text.parentElement?.querySelector(':scope > [data-testid="tweet-text-show-more-link"]');
    const anchor = more ?? text;
    if (anchor.nextSibling !== el) anchor.after(el);
    return;
  }
  const groups = article.querySelectorAll('[role="group"]');
  const actions = groups[groups.length - 1];
  if (actions) {
    if (actions.previousSibling !== el) actions.before(el);
  } else if (el.parentElement !== article) article.append(el);
}
