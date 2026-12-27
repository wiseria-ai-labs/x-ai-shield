import { providerMeta } from '../../providers/meta';
import { h } from '../../shared/dom';
import { errorText, t, type StringKey } from '../../shared/i18n';
import { send } from '../../shared/messages';
import type { Dashboard, DisplayMode, ErrorCode, Lang, Settings } from '../../shared/types';
import { field, segmented, thresholdSlider, toggle } from '../controls';

const PROBLEMS: Partial<Record<ErrorCode, StringKey>> = {
  noApiKey: 'popup.status.noApiKey',
  authFailed: 'popup.status.authError',
  rateLimited: 'popup.status.rateLimited',
};

const app = document.getElementById('app')!;
let lang: Lang | undefined;
let refresh: (d: Dashboard) => void = () => undefined;

function show(d: Dashboard): void {
  if (d.settings.reasonLang !== lang) {
    lang = d.settings.reasonLang;
    refresh = build(d.settings, lang);
  }
  refresh(d);
}

async function patch(p: Partial<Settings>): Promise<void> {
  show(await send({ type: 'page:settings', patch: p }));
}

function build(s: Settings, l: Lang): (d: Dashboard) => void {
  document.documentElement.lang = l;
  const enabled = toggle(t(l, 'popup.enable'), s.enabled, (v) => void patch({ enabled: v }));
  const autoScan = toggle(t(l, 'popup.autoScan'), s.autoScan, (v) => void patch({ autoScan: v }));
  const mode = segmented<DisplayMode>(
    t(l, 'popup.mode'),
    (['badge', 'fold', 'hide'] as const).map((value) => ({ value, label: t(l, `mode.${value}`) })),
    s.mode,
    (v) => void patch({ mode: v }),
  );
  const threshold = thresholdSlider(t(l, 'popup.threshold'), s.threshold, (v) => void patch({ threshold: v }));

  const openOptions = () => {
    void chrome.runtime.openOptionsPage();
    window.close();
  };
  const problemText = h('span', {});
  const problemDetail = h('small', {});
  const problem = h(
    'button',
    { type: 'button', class: 'problem', hidden: true },
    h('span', { class: 'what' }, problemText, problemDetail),
    h('span', {}, t(l, 'popup.status.configure')),
  );
  problem.addEventListener('click', openOptions);

  const stat = (label: StringKey, className = '') => {
    const value = h('dd', {});
    return { value, el: h('div', { class: className }, h('dt', {}, t(l, label)), value) };
  };
  const scanned = stat('stats.scannedToday');
  const flagged = stat('stats.flaggedToday', 'flagged');
  const cacheHits = stat('stats.cacheHitsToday');

  const provider = h('span', {});
  const settings = h('button', { type: 'button' }, t(l, 'common.settings'));
  settings.addEventListener('click', openOptions);

  app.replaceChildren(
    h('header', {}, h('img', { src: '/icons/48.png', alt: '' }), h('h1', {}, t(l, 'ext.name')), enabled.el),
    problem,
    h(
      'div',
      { class: 'controls' },
      field(t(l, 'popup.autoScan'), autoScan.el),
      mode.el,
      field(t(l, 'popup.threshold'), threshold.el),
    ),
    h('dl', { class: 'stats' }, scanned.el, flagged.el, cacheHits.el),
    h('footer', {}, provider, settings),
  );

  return (d) => {
    const now = d.settings;
    enabled.set(now.enabled);
    autoScan.set(now.autoScan);
    mode.set(now.mode);
    threshold.set(now.threshold);
    document.body.classList.toggle('off', !now.enabled);
    const code = d.problem ?? d.lastError?.code;
    problem.hidden = !code;
    if (code) {
      // A past failure is not a pause such as "cooling down".
      const key = d.problem && PROBLEMS[d.problem];
      const detail = (d.lastError?.code === code && d.lastError.detail) || '';
      problemText.textContent = key ? t(l, key) : errorText(l, code);
      problemDetail.textContent = detail;
      problemDetail.title = detail;
    }
    scanned.value.textContent = String(d.stats.scanned);
    flagged.value.textContent = String(d.stats.flagged);
    cacheHits.value.textContent = String(d.stats.cacheHits);
    const { activeProvider: id, providers } = now;
    provider.textContent = [t(l, providerMeta(id)!.label), providers[id]?.model].filter(Boolean).join(' · ');
    provider.title = provider.textContent;
  };
}

async function reload(): Promise<void> {
  show(await send({ type: 'page:dashboard' }));
}

chrome.storage.local.onChanged.addListener((changes) => {
  if (['settings', 'dailyStats', 'status'].some((k) => k in changes)) void reload();
});
void reload();
