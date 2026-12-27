import type {
  AccountAction,
  ContentView,
  Dashboard,
  ModelListResult,
  ProviderConfig,
  ProviderHealthCheckResult,
  ScanItem,
  ScanRequest,
  Settings,
} from './types';

/** Allowed from content scripts and extension pages. */
export type ContentMessage =
  | { type: 'content:view' }
  | { type: 'content:scan'; requests: ScanRequest[] }
  | { type: 'content:touch'; postIds: string[] }
  | { type: 'content:account'; action: AccountAction; handle: string }
  | { type: 'content:openOptions' };

/** Allowed from extension pages only: these can read or change credentials. */
export type PageMessage =
  | { type: 'page:dashboard' }
  | { type: 'page:settings'; patch: Partial<Settings> }
  | { type: 'page:account'; action: AccountAction; handle: string }
  | { type: 'page:clearCache' }
  | { type: 'page:testProvider'; providerId: string; config: ProviderConfig }
  | { type: 'page:listModels'; providerId: string; config: ProviderConfig };

export type Message = ContentMessage | PageMessage;

export interface Responses {
  'content:view': ContentView;
  'content:scan': ScanItem[];
  'content:touch': null;
  'content:account': null;
  'content:openOptions': null;
  'page:dashboard': Dashboard;
  'page:settings': Dashboard;
  'page:account': Dashboard;
  'page:clearCache': Dashboard;
  'page:testProvider': ProviderHealthCheckResult;
  'page:listModels': ModelListResult;
}

/** Background -> every X tab. */
export type TabPush =
  | { type: 'push:view'; view: ContentView }
  | { type: 'push:results'; items: ScanItem[] }
  /** Without a handle: repeat-offender rules changed for every account. */
  | { type: 'push:accountReset'; handle?: string }
  | { type: 'push:cacheCleared' };

export function send<M extends Message>(message: M): Promise<Responses[M['type']]> {
  return chrome.runtime.sendMessage(message);
}
