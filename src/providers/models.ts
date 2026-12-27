import { singleLine } from '../shared/text';
import { errorDetail } from './detail';
import { ProviderError } from './errors';
import { assertOk, parseBody, type HttpResponse } from './http';

const MAX_MODELS = 1000;
const MAX_ID = 200;

interface ModelEntry {
  id?: unknown;
  name?: unknown;
  /** Gemini only: embedding and image models cannot classify. */
  supportedGenerationMethods?: unknown;
}

/** Model ids from { data: [{ id }] }, { models: [{ name }] } or a plain list; sorted and unique. */
export function parseModels(res: HttpResponse): string[] {
  return parseModelsPage(res).ids;
}

/** The same, with the body for whatever else the protocol says there, such as a cursor. */
export function parseModelsPage(res: HttpResponse): { ids: string[]; body: unknown } {
  assertOk(res);
  const body = parseBody(res) as { data?: unknown; models?: unknown } | null;
  const list = [body, body?.data, body?.models].find((v): v is unknown[] => Array.isArray(v));
  if (!list) throw new ProviderError('invalidResponse', undefined, undefined, errorDetail(res.body, res.secrets));
  const ids = (list as (string | ModelEntry | null)[]).map((entry) => {
    if (typeof entry === 'string') return entry;
    const methods = entry?.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes('generateContent')) return '';
    return entry?.id ?? entry?.name;
  });
  const clean = ids.filter((id): id is string => typeof id === 'string').map(singleLine);
  return { ids: mergeModels(clean.filter((id) => id && id.length <= MAX_ID)), body };
}

export function mergeModels(...lists: string[][]): string[] {
  return [...new Set(lists.flat())].sort().slice(0, MAX_MODELS);
}
