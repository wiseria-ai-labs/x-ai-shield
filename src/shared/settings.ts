import { checkHeaders } from '../providers/headers';
import { PROVIDER_META, providerMeta } from '../providers/meta';
import type { DisplayMode, Lists, ProviderConfig, Settings } from './types';
import { normalizeHandle } from './handles';
import { AI_FLOOR } from './verdict';

export const THRESHOLD = { min: 50, max: 95, step: 5, default: AI_FLOOR } as const;
export const ESCALATION = { min: 2, max: 10, default: 3 } as const;
/** Scoring scale a stored threshold refers to. Settings saved before v0.1.2 have none. */
const RUBRIC_VERSION = 2;
/** Default on the first scale, stored by every save whether or not the user had chosen it. */
const OLD_DEFAULT_THRESHOLD = 75;
/** Settings saved before v0.2.0 have none. */
const PROVIDERS_VERSION = 2;
/** What v0.1.x stored for the OpenAI-compatible provider until the user changed it. */
const OLD_OPENAI: ProviderConfig = { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'deepseek-v4.1-flash-fast', headers: [] };
const MODES: DisplayMode[] = ['badge', 'fold', 'hide'];

export function defaultSettings(): Settings {
  return {
    enabled: true,
    autoScan: true,
    mode: 'badge',
    threshold: THRESHOLD.default,
    rubricVersion: RUBRIC_VERSION,
    reasonLang: 'zh',
    escalationEnabled: true,
    escalationThreshold: ESCALATION.default,
    providersVersion: PROVIDERS_VERSION,
    activeProvider: 'gemini',
    providers: Object.fromEntries(
      PROVIDER_META.map((m) => [
        m.id,
        { baseUrl: m.defaultBaseUrl, apiKey: '', model: m.defaultModel, ...(m.customHeaders ? { headers: [] } : {}) },
      ]),
    ),
  };
}

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string) => (typeof v === 'string' ? v.trim() : d);
const int = (v: unknown, r: { min: number; max: number; default: number }) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, Math.round(v))) : r.default;

/**
 * The old default follows the AI band to its new start. Any other value was
 * picked by the user and stays, as does a 75 chosen on the current scale.
 */
function threshold(s: Partial<Record<keyof Settings, unknown>>): number {
  const outdated = s.rubricVersion !== RUBRIC_VERSION && s.threshold === OLD_DEFAULT_THRESHOLD;
  return outdated ? THRESHOLD.default : int(s.threshold, THRESHOLD);
}

type StoredConfigs = Record<string, Partial<ProviderConfig> | undefined>;

/**
 * v0.1.x had three providers: `gemini`, `openai_compatible` and `custom_api`.
 * All keep their id, so keys, headers and the active choice carry over as they
 * are; the latter two now appear as protocols of the Custom API. Only an
 * untouched `openai_compatible` is dropped: its old defaults, OpenAI's address
 * with an OpenCode model, would look like something the user had entered.
 */
function migrateProviders(stored: StoredConfigs, active: unknown): StoredConfigs {
  const { openai_compatible: old, ...rest } = stored;
  if (!old || typeof old !== 'object') return stored;
  // Blank fields meant the old defaults, which are no longer the current ones.
  const config = {
    ...old,
    baseUrl: str(old.baseUrl, '') || OLD_OPENAI.baseUrl,
    model: str(old.model, '') || OLD_OPENAI.model,
  };
  const untouched =
    active !== 'openai_compatible' &&
    config.baseUrl === OLD_OPENAI.baseUrl &&
    config.model === OLD_OPENAI.model &&
    !str(old.apiKey, '') &&
    !checkHeaders(old.headers).headers.length;
  return untouched ? rest : { ...rest, openai_compatible: config };
}

/** Coerce anything read from storage or a message into valid settings. */
export function normalizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const saved = (s.providers && typeof s.providers === 'object' ? s.providers : {}) as StoredConfigs;
  const stored = s.providersVersion === PROVIDERS_VERSION ? saved : migrateProviders(saved, s.activeProvider);
  const providers: Settings['providers'] = {};
  for (const [id, def] of Object.entries(d.providers)) {
    providers[id] = {
      baseUrl: str(stored[id]?.baseUrl, def.baseUrl) || def.baseUrl,
      apiKey: str(stored[id]?.apiKey, ''),
      model: str(stored[id]?.model, def.model) || def.model,
      ...(def.headers ? { headers: checkHeaders(stored[id]?.headers).headers } : {}),
    };
  }
  return {
    enabled: bool(s.enabled, d.enabled),
    autoScan: bool(s.autoScan, d.autoScan),
    mode: MODES.includes(s.mode as DisplayMode) ? (s.mode as DisplayMode) : d.mode,
    threshold: threshold(s),
    rubricVersion: RUBRIC_VERSION,
    reasonLang: s.reasonLang === 'en' ? 'en' : 'zh',
    escalationEnabled: bool(s.escalationEnabled, d.escalationEnabled),
    escalationThreshold: int(s.escalationThreshold, ESCALATION),
    providersVersion: PROVIDERS_VERSION,
    activeProvider: providerMeta(str(s.activeProvider, '')) ? (s.activeProvider as string) : d.activeProvider,
    providers,
  };
}

export function normalizeLists(raw: unknown): Lists {
  const l = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Lists, unknown>>;
  const clean = (v: unknown) =>
    Array.isArray(v)
      ? [...new Set(v.map((x) => (typeof x === 'string' ? normalizeHandle(x) : null)).filter((x) => x !== null))]
      : [];
  return { whitelist: clean(l.whitelist), blocklist: clean(l.blocklist) };
}
