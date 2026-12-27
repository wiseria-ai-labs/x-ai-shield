import { configProblem, originPattern } from '../../providers/config';
import { checkHeaders, type HeaderIssue } from '../../providers/headers';
import { listsModels, PROVIDER_META, providerMeta, type ProviderMeta } from '../../providers/meta';
import { openingDrafts } from '../../providers/presets';
import { h } from '../../shared/dom';
import { normalizeHandle } from '../../shared/handles';
import { errorText, t, type StringKey } from '../../shared/i18n';
import { send } from '../../shared/messages';
import { ESCALATION } from '../../shared/settings';
import type { AccountAction, CustomHeader, Dashboard, DisplayMode, ErrorCode, Lang, ModelListResult, ProviderConfig, Settings } from '../../shared/types';
import { field, segmented, thresholdSlider, toggle } from '../controls';

const app = document.getElementById('app')!;
let lang: Lang | undefined;
let refresh: (d: Dashboard) => void = () => undefined;
/** Unsaved provider edits; outside build() so that changing the language keeps them. */
let form: ProviderForm | undefined;

type Group = ProviderMeta['group'];

interface ProviderForm {
  selected: string;
  /** The provider each group returns to. */
  last: Record<Group, string>;
  drafts: Record<string, ProviderConfig>;
  models: Record<string, string[]>;
  /** Number of the latest model request per provider; answers to earlier ones are ignored. */
  requests: Record<string, number>;
  /**
   * Origin that each credential was entered, saved or last sent for. A draft
   * stands for its API key. Without an entry, it does not belong anywhere yet.
   */
  origins: WeakMap<ProviderConfig | CustomHeader, string>;
}

const originOf = (url: string): string | undefined => (URL.canParse(url) ? new URL(url).origin : undefined);

/** Whether two configurations ask the same server with the same credentials. */
const sameAccess = (a: ProviderConfig, b: ProviderConfig): boolean => {
  const access = ({ baseUrl, apiKey, headers }: ProviderConfig) => JSON.stringify([baseUrl, apiKey, headers]);
  return access(a) === access(b);
};

function newForm(settings: Settings): ProviderForm {
  const { activeProvider, providers } = settings;
  const configured = (id: string) => !!(providers[id]!.apiKey || (!providerMeta(id)!.defaultBaseUrl && providers[id]!.baseUrl));
  const first = (group: Group) => {
    const ids = PROVIDER_META.filter((m) => m.group === group).map((m) => m.id);
    return ids.find((id) => id === activeProvider) ?? ids.find(configured) ?? ids[0]!;
  };
  const drafts = openingDrafts(settings);
  const origins: ProviderForm['origins'] = new WeakMap();
  for (const draft of Object.values(drafts)) {
    const origin = originOf(draft.baseUrl);
    if (origin) for (const credential of [draft, ...(draft.headers ?? [])]) origins.set(credential, origin);
  }
  return {
    selected: activeProvider,
    last: { preset: first('preset'), custom: first('custom') },
    drafts,
    models: {},
    requests: {},
    origins,
  };
}

function show(d: Dashboard): void {
  if (d.settings.reasonLang !== lang) {
    lang = d.settings.reasonLang;
    refresh = build(d, lang);
  }
  refresh(d);
}

async function patch(p: Partial<Settings>): Promise<void> {
  show(await send({ type: 'page:settings', patch: p }));
}

function build(d: Dashboard, l: Lang): (d: Dashboard) => void {
  document.documentElement.lang = l;
  document.title = t(l, 'options.title');
  const detection = detectionSection(d, l);
  const lists = listsSection(l);
  app.replaceChildren(
    h('h1', {}, h('img', { src: '/icons/48.png', alt: '' }), t(l, 'options.title')),
    providerSection(d.settings, l),
    detection.el,
    lists.el,
  );
  return (next) => {
    detection.set(next);
    lists.set(next);
  };
}

function btn(label: string, onClick: () => void, className = 'btn'): HTMLButtonElement {
  const el = h('button', { type: 'button', class: className }, label);
  el.addEventListener('click', onClick);
  return el;
}

function providerSection(settings: Settings, l: Lang): HTMLElement {
  // Edits stay in these drafts until saved; each provider keeps its own values.
  const edit = (form ??= newForm(settings));

  const input = (id: string, type = 'text') =>
    h('input', { id, type, class: 'text', autocomplete: 'off', spellcheck: 'false' });
  const baseUrl = input('baseUrl', 'url');
  const apiKey = input('apiKey', 'password');
  const model = input('model');
  apiKey.placeholder = t(l, 'provider.apiKeyPlaceholder');

  const reveal = btn(t(l, 'provider.apiKeyShow'), () => setRevealed(apiKey.type === 'password'));
  const setRevealed = (on: boolean) => {
    apiKey.type = on ? 'text' : 'password';
    reveal.textContent = t(l, on ? 'provider.apiKeyHide' : 'provider.apiKeyShow');
  };

  const status = h('span', { class: 'status', role: 'status' });
  const report = (text: string, tone: '' | 'ok' | 'bad' = '') => {
    status.textContent = text;
    status.className = `status ${tone}`;
  };

  const headerList = h('div', { class: 'headers' });
  const headerRow = (header: CustomHeader): HTMLElement => {
    const cell = (part: 'name' | 'value') => {
      const label = t(l, `provider.headers.${part}`);
      const el = h('input', {
        type: 'text', class: `text ${part}`, placeholder: label, 'aria-label': label, autocomplete: 'off', spellcheck: 'false',
      });
      el.value = header[part];
      el.addEventListener('input', () => {
        header[part] = el.value;
        el.parentElement!.removeAttribute('data-invalid');
        bind([header]);
      });
      el.addEventListener('change', () => autoLoadModels(true));
      return el;
    };
    const remove = btn('×', () => {
      const draft = edit.drafts[edit.selected]!;
      draft.headers = draft.headers?.filter((x) => x !== header);
      showHeaders();
      addHeader.focus();
      autoLoadModels(true);
    });
    remove.setAttribute('aria-label', t(l, 'common.remove'));
    return h('div', { class: 'with-button' }, cell('name'), cell('value'), remove);
  };
  const showHeaders = () =>
    headerList.replaceChildren(...(edit.drafts[edit.selected]!.headers ?? []).map(headerRow), addHeader);
  const addHeader = btn(t(l, 'common.add'), () => {
    (edit.drafts[edit.selected]!.headers ??= []).push({ name: '', value: '' });
    showHeaders();
    headerList.querySelector<HTMLInputElement>('.with-button:nth-last-child(2) .name')!.focus();
  });
  const headersField = h(
    'div',
    { class: 'field multiline', role: 'group', 'aria-label': t(l, 'provider.headers') },
    h('span', {}, t(l, 'provider.headers')),
    headerList,
  );
  // Not a datalist: that only offers what matches the text already in the field.
  const modelList = h('select', { 'aria-label': t(l, 'provider.models') });
  modelList.addEventListener('change', () => {
    model.value = modelList.value;
    sync();
  });
  const showModels = () => {
    const models = edit.models[edit.selected] ?? [];
    modelList.replaceChildren(...models.map((id) => h('option', { value: id }, id)));
    modelList.hidden = !models.length;
    modelList.selectedIndex = models.indexOf(model.value.trim());
  };

  const load = () => {
    const { selected } = edit;
    const meta = providerMeta(selected)!;
    const draft = edit.drafts[selected]!;
    edit.last[meta.group] = selected;
    group.set(meta.group);
    for (const id of ['preset', 'custom'] as const) {
      choices[id].set(selected);
      rows[id].hidden = id !== meta.group;
    }
    baseUrl.value = draft.baseUrl;
    baseUrl.placeholder = meta.baseUrlPlaceholder ?? meta.defaultBaseUrl;
    apiKey.value = draft.apiKey;
    model.value = draft.model;
    model.placeholder =
      meta.defaultModel || t(l, meta.modelRequired ? 'provider.modelPlaceholder' : 'provider.modelPlaceholder.optional');
    headersField.hidden = !meta.customHeaders;
    refreshModels.hidden = !listsModels(meta);
    showHeaders();
    showModels();
    setRevealed(false);
    report('');
    autoLoadModels();
  };
  const sync = () => {
    const draft = edit.drafts[edit.selected]!;
    // A list from another server says nothing about this one.
    if (draft.baseUrl !== baseUrl.value) delete edit.models[edit.selected];
    const newKey = draft.apiKey !== apiKey.value;
    Object.assign(draft, { baseUrl: baseUrl.value, apiKey: apiKey.value, model: model.value });
    if (newKey) bind([draft]);
    showModels();
  };
  for (const el of [baseUrl, apiKey, model]) el.addEventListener('input', sync);
  baseUrl.addEventListener('change', () => autoLoadModels());
  apiKey.addEventListener('change', () => autoLoadModels(true));

  /** A draft as it would be saved, and the headers that cannot be. */
  const configOf = (id: string): { config: ProviderConfig; issues: HeaderIssue[] } => {
    const meta = providerMeta(id)!;
    const draft = edit.drafts[id]!;
    const { headers, issues } = checkHeaders(draft.headers);
    const config = {
      baseUrl: draft.baseUrl.trim() || meta.defaultBaseUrl,
      apiKey: draft.apiKey.trim(),
      model: draft.model.trim() || meta.defaultModel,
      ...(meta.customHeaders ? { headers } : {}),
    };
    return { config, issues };
  };
  /** Notes that these credentials of the selected provider are meant for the server now in the form. */
  const bind = (credentials: (ProviderConfig | CustomHeader)[]) => {
    const origin = originOf(configOf(edit.selected).config.baseUrl);
    for (const c of credentials) origin ? edit.origins.set(c, origin) : edit.origins.delete(c);
  };
  /** The API key, if any, and the custom headers, except for a mere session id. */
  const credentialsOf = (id: string) => {
    const draft = edit.drafts[id]!;
    const headers = (draft.headers ?? []).filter((x) => x.name.trim().toLowerCase() !== providerMeta(id)!.sessionHeader);
    return [...(draft.apiKey.trim() ? [draft] : []), ...headers];
  };
  /** Whether a credential belongs to another server, which only a click may override. */
  const hasForeign = (id: string): boolean => {
    const origin = originOf(configOf(id).config.baseUrl);
    return credentialsOf(id).some((c) => (edit.origins.get(c) ?? origin) !== origin);
  };

  /** The form as it would be saved, or undefined after pointing out a header that cannot be sent. */
  const read = (): ProviderConfig | undefined => {
    const { config, issues } = configOf(edit.selected);
    if (!issues.length) return config;
    for (const { index } of issues) headerList.children[index]!.setAttribute('data-invalid', '');
    return void report(issueText(issues[0]!), 'bad');
  };
  const issueText = ({ kind, name }: HeaderIssue) =>
    t(l, `provider.headers.issue.${kind}`, { name: name || t(l, 'provider.headers.name') });

  /**
   * Host access is requested here because Chrome only shows the prompt while
   * handling a click; nothing may be awaited before this call. The same click
   * says that the credentials in the form are meant for this server.
   */
  const requestAccess = (config: ProviderConfig): Promise<boolean> => {
    bind(credentialsOf(edit.selected));
    return chrome.permissions.request({ origins: [originPattern(config.baseUrl)] }).catch(() => false);
  };

  const save = btn(t(l, 'common.save'), () => void onSave(), 'btn primary');
  const test = btn(t(l, 'provider.testConnection'), () => void onTest());
  const refreshModels = btn(t(l, 'provider.refreshModels'), () => void onRefreshModels());

  /**
   * Asks for the model list and offers it. Only ever fills the list, never the
   * model field. Resolves to undefined when the answer came too late to matter.
   */
  const fetchModels = async (id: string, config: ProviderConfig): Promise<ModelListResult | undefined> => {
    const request = (edit.requests[id] = (edit.requests[id] ?? 0) + 1);
    const result = await send({ type: 'page:listModels', providerId: id, config });
    if (request !== edit.requests[id] || !sameAccess(configOf(id).config, config)) return undefined;
    if (result?.ok) {
      edit.models[id] = result.models;
      if (edit.selected === id) showModels();
    }
    return result ?? { ok: false, errorCode: 'network' };
  };
  /**
   * Runs without a click, so it must neither prompt nor complain: the background
   * turns it down when host access is missing, and the refresh button explains why.
   */
  const autoLoadModels = (again = false) => {
    const { selected } = edit;
    if (!listsModels(providerMeta(selected)!) || (edit.models[selected]?.length && !again)) return;
    const { config, issues } = configOf(selected);
    if (issues.length || configProblem(selected, { ...config, model: '-' }) || hasForeign(selected)) return;
    bind(credentialsOf(selected));
    fetchModels(selected, config).catch(() => undefined);
  };

  /** Disables a button until its action is done, without taking the focus from keyboard users. */
  const whileBusy = async (button: HTMLButtonElement, action: () => Promise<void>) => {
    const hadFocus = document.activeElement === button;
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
      if (hadFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
    }
  };

  const onSave = async () => {
    const { selected } = edit;
    const config = read();
    if (!config) return;
    const problem = configProblem(selected, config);
    if (problem === 'customUrlRequired') return report(errorText(l, problem), 'bad');
    await whileBusy(save, async () => {
      // Without host access every request would fail, so keep whatever works now.
      const granted = await requestAccess(config);
      if (granted) await patch({ activeProvider: selected, providers: { [selected]: config } });
      // The outcome belongs to a form that is no longer shown.
      if (edit.selected !== selected) return;
      const failure = granted ? problem : 'permission';
      if (failure) report(errorText(l, failure), 'bad');
      else report(t(l, 'common.saved'), 'ok');
      // Access to the host may have been granted just now.
      if (granted) autoLoadModels();
    });
  };

  /**
   * Runs a request with the unsaved form. `ask` resolves to the message to show,
   * or to undefined when there is none; `failed` words an error.
   */
  const probe = async (
    button: HTMLButtonElement,
    [busy, failed]: [StringKey, StringKey],
    ask: (providerId: string, config: ProviderConfig) => Promise<{ ok: string } | { errorCode?: ErrorCode; errorMessage?: string } | undefined>,
    ignore?: ErrorCode,
  ) => {
    const { selected } = edit;
    const config = read();
    if (!config) return;
    const fail = (code: ErrorCode, detail?: string) =>
      report(t(l, failed, { error: [errorText(l, code), detail].filter(Boolean).join(' · ') }), 'bad');
    const problem = configProblem(selected, config);
    if (problem && problem !== ignore) return fail(problem);
    report(t(l, busy));
    await whileBusy(button, async () => {
      const granted = await requestAccess(config);
      const r = granted ? await ask(selected, config) : { errorCode: 'permission' as const };
      // The answer belongs to a form that is no longer shown.
      if (edit.selected !== selected) return;
      if (!r) {
        // Something else may have been reported in the meantime.
        if (status.textContent === t(l, busy)) report('');
      } else if ('ok' in r) report(r.ok, 'ok');
      else fail(r.errorCode ?? 'network', r.errorMessage);
    });
  };

  const onTest = () =>
    probe(test, ['provider.testing', 'provider.testFail'], async (providerId, config) => {
      // Access to the host may have been granted just now.
      if (edit.selected === providerId) autoLoadModels();
      const { ok, latencyMs, ...error } = await send({ type: 'page:testProvider', providerId, config });
      return ok ? { ok: t(l, 'provider.testOk', { ms: latencyMs }) } : error;
    });

  const onRefreshModels = () =>
    probe(
      refreshModels,
      ['provider.loadingModels', 'provider.loadModelsFail'],
      async (providerId, config) => {
        const r = await fetchModels(providerId, config);
        if (!r) return undefined;
        if (!r.ok) return { errorCode: r.errorCode, errorMessage: r.errorMessage };
        return { ok: t(l, 'provider.modelCount', { count: r.models.length }) };
      },
      'modelRequired',
    );

  const select = (id: string) => {
    edit.selected = id;
    load();
  };
  const group = segmented<Group>(
    t(l, 'provider.group'),
    [
      { value: 'preset', label: t(l, 'provider.group.presets') },
      { value: 'custom', label: t(l, 'provider.customApi') },
    ],
    providerMeta(edit.selected)!.group,
    (id) => select(edit.last[id]),
  );
  const choice = (id: Group, label: StringKey, name: (m: ProviderMeta) => StringKey) =>
    segmented(
      t(l, label),
      PROVIDER_META.filter((m) => m.group === id).map((m) => ({ value: m.id, label: t(l, name(m)) })),
      edit.selected,
      select,
    );
  const choices = {
    preset: choice('preset', 'provider.select', (m) => m.label),
    custom: choice('custom', 'provider.protocol', (m) => `provider.protocol.${m.protocol}`),
  };
  choices.preset.el.classList.add('grid');
  const rows = {
    preset: field(t(l, 'provider.select'), choices.preset.el),
    custom: field(t(l, 'provider.protocol'), choices.custom.el),
  };
  const labelled = (key: StringKey, forId: string, control: Node) =>
    h('div', { class: 'field' }, h('label', { for: forId }, t(l, key)), control);

  load();
  return h(
    'section',
    { class: 'form' },
    h('h2', {}, t(l, 'options.section.provider')),
    group.el,
    rows.preset,
    rows.custom,
    labelled('provider.baseUrl', 'baseUrl', baseUrl),
    labelled('provider.apiKey', 'apiKey', h('div', { class: 'with-button' }, apiKey, reveal)),
    labelled('provider.model', 'model', h('div', { class: 'with-button' }, h('div', { class: 'combo' }, model, modelList), refreshModels)),
    headersField,
    h('div', { class: 'actions' }, save, test, status),
  );
}

function detectionSection(d: Dashboard, l: Lang): { el: HTMLElement; set(d: Dashboard): void } {
  const s = d.settings;
  const mode = segmented<DisplayMode>(
    t(l, 'popup.mode'),
    (['badge', 'fold', 'hide'] as const).map((value) => ({ value, label: t(l, `mode.${value}`) })),
    s.mode,
    (v) => void patch({ mode: v }),
  );
  const threshold = thresholdSlider(t(l, 'popup.threshold'), s.threshold, (v) => void patch({ threshold: v }));
  const reasonLang = segmented<Lang>(
    t(l, 'options.reasonLang'),
    [
      { value: 'zh', label: t(l, 'lang.zh') },
      { value: 'en', label: t(l, 'lang.en') },
    ],
    s.reasonLang,
    (v) => void patch({ reasonLang: v }),
  );
  const escalation = toggle(
    t(l, 'options.escalation'),
    s.escalationEnabled,
    (v) => void patch({ escalationEnabled: v }),
  );
  const count = h('input', {
    type: 'number',
    class: 'text count',
    min: String(ESCALATION.min),
    max: String(ESCALATION.max),
    'aria-label': t(l, 'options.escalationCount'),
  });
  // The background clamps out-of-range input; the refresh then shows the stored value.
  count.addEventListener('change', () => {
    const n = count.valueAsNumber;
    void patch(Number.isFinite(n) ? { escalationThreshold: n } : {}).then(() => count.blur());
  });

  const cacheCount = h('span', {});
  const clear = btn(t(l, 'options.clearCache'), () => {
    void send({ type: 'page:clearCache' }).then((next) => {
      show(next);
      cacheCount.textContent = t(l, 'options.cacheCleared');
    });
  });

  return {
    el: h(
      'section',
      {},
      h('h2', {}, t(l, 'options.section.detection')),
      field(t(l, 'popup.mode'), mode.el),
      field(t(l, 'popup.threshold'), threshold.el),
      field(t(l, 'options.reasonLang'), reasonLang.el),
      field(t(l, 'options.escalation'), escalation.el),
      field(t(l, 'options.escalationCount'), count),
      field(t(l, 'options.cache'), h('div', { class: 'inline' }, cacheCount, clear)),
    ),
    set: (next) => {
      mode.set(next.settings.mode);
      threshold.set(next.settings.threshold);
      reasonLang.set(next.settings.reasonLang);
      escalation.set(next.settings.escalationEnabled);
      count.value = String(next.settings.escalationThreshold);
      count.disabled = !next.settings.escalationEnabled;
      cacheCount.textContent = t(l, 'options.cacheCount', { count: next.cacheCount });
    },
  };
}

function listsSection(l: Lang): { el: HTMLElement; set(d: Dashboard): void } {
  type Tab = 'whitelist' | 'blocklist' | 'escalated';
  const TABS: Tab[] = ['whitelist', 'blocklist', 'escalated'];
  let tab: Tab = 'whitelist';
  let data: Dashboard | undefined;

  const act = (action: AccountAction, handle: string) =>
    void send({ type: 'page:account', action, handle }).then(show);

  const handleInput = h('input', {
    type: 'text',
    class: 'text',
    placeholder: t(l, 'lists.handlePlaceholder'),
    'aria-label': t(l, 'lists.handlePlaceholder'),
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const error = h('span', { class: 'status bad', role: 'alert' });
  const setError = (key?: StringKey) => {
    error.textContent = key ? t(l, key) : '';
    error.hidden = !key;
    handleInput.setAttribute('aria-invalid', String(!!key));
  };
  handleInput.addEventListener('input', () => setError());
  const add = h(
    'form',
    { class: 'with-button' },
    handleInput,
    h('button', { type: 'submit', class: 'btn' }, t(l, 'common.add')),
  );
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    if (tab === 'escalated' || !data) return;
    const handle = normalizeHandle(handleInput.value);
    if (!handle) return setError('lists.invalidHandle');
    if (data.lists[tab].includes(handle)) return setError('lists.duplicateHandle');
    handleInput.value = '';
    act(tab === 'whitelist' ? 'whitelist' : 'block', handle);
  });

  const tabButtons = TABS.map((id) => {
    const el = btn(t(l, `lists.tab.${id}`), () => select(id), '');
    el.setAttribute('role', 'tab');
    return el;
  });
  const select = (id: Tab) => {
    tab = id;
    setError();
    render();
  };

  const body = h('div', {});
  const row = (handle: string, note: string | null, actions: [StringKey, AccountAction][]) =>
    h(
      'li',
      {},
      h('span', { class: 'name' }, `@${handle}`, note ? h('small', {}, note) : null),
      ...actions.map(([key, action]) => btn(t(l, key), () => act(action, handle), '')),
    );

  const render = () => {
    tabButtons.forEach((b, i) => b.setAttribute('aria-selected', String(TABS[i] === tab)));
    add.hidden = tab === 'escalated';
    add.style.display = add.hidden ? 'none' : '';
    if (!data) return;
    const rows =
      tab === 'escalated'
        ? data.escalated.map((a) =>
            row(a.handle, t(l, 'lists.escalatedHits', { count: a.hits }), [
              ['lists.moveWhitelist', 'whitelist'],
              ['lists.moveBlocklist', 'block'],
              ['common.remove', 'resetEscalation'],
            ]),
          )
        : data.lists[tab].map((handle) =>
            row(handle, null, [['common.remove', tab === 'whitelist' ? 'unwhitelist' : 'unblock']]),
          );
    body.replaceChildren(
      rows.length ? h('ul', { class: 'accounts' }, ...rows) : h('p', { class: 'empty' }, t(l, 'lists.empty')),
    );
  };
  setError();
  render();

  return {
    el: h(
      'section',
      {},
      h('h2', {}, t(l, 'options.section.lists')),
      h('div', { class: 'tabs', role: 'tablist' }, ...tabButtons),
      h('div', { class: 'panel', role: 'tabpanel' }, add, error, body),
    ),
    set: (next) => {
      data = next;
      render();
    },
  };
}

async function reload(): Promise<void> {
  show(await send({ type: 'page:dashboard' }));
}

chrome.storage.local.onChanged.addListener((changes) => {
  if (['settings', 'lists', 'accountStats'].some((k) => k in changes)) void reload();
});
void reload();
