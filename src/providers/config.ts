import type { ErrorCode, ProviderConfig } from '../shared/types';
import { providerMeta } from './meta';

/** What is missing before this provider can be called, or null when ready. */
export function configProblem(id: string, config: ProviderConfig): ErrorCode | null {
  const meta = providerMeta(id);
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    return 'customUrlRequired';
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  // A key must not cross the network in clear text.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return 'customUrlRequired';
  if (!config.apiKey && (meta?.apiKey === 'required' || (meta?.apiKey === 'remote' && !loopback))) return 'noApiKey';
  if (!config.model && meta?.modelRequired) return 'modelRequired';
  return null;
}

/** Match pattern for chrome.permissions; covers every port of the host. */
export function originPattern(baseUrl: string): string {
  const { protocol, hostname } = new URL(baseUrl);
  return `${protocol}//${hostname}/*`;
}
