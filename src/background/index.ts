import type { ContentMessage, Message, PageMessage, TabPush } from '../shared/messages';
import { chromeKV } from './kv';
import { ShieldService } from './service';

const X_ORIGINS = ['https://x.com', 'https://twitter.com'];

// API keys live in storage.local; make it unreadable from content scripts.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

let keepAlive: ReturnType<typeof setInterval> | undefined;

const service = new ShieldService({
  kv: chromeKV,
  push: (message: TabPush) => {
    void chrome.tabs.query({ url: X_ORIGINS.map((o) => `${o}/*`) }).then((tabs) => {
      for (const tab of tabs) {
        // Tabs opened before the extension was installed have no receiver.
        if (tab.id !== undefined) chrome.tabs.sendMessage(tab.id, message).catch(() => undefined);
      }
    });
  },
  hasAccess: (origin) => chrome.permissions.contains({ origins: [origin] }),
  onBusy: (busy) => {
    // Any API call resets the 30 s idle timer, so retries outlive a quiet page.
    if (busy) keepAlive ??= setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
    else {
      clearInterval(keepAlive);
      keepAlive = undefined;
    }
  },
});

chrome.permissions.onAdded.addListener(() => void service.permissionsChanged());
chrome.permissions.onRemoved.addListener(() => void service.permissionsChanged());

function senderKind(sender: chrome.runtime.MessageSender): 'page' | 'content' | null {
  if (sender.id !== chrome.runtime.id) return null;
  if (sender.url?.startsWith(chrome.runtime.getURL(''))) return 'page';
  return sender.origin && X_ORIGINS.includes(sender.origin) ? 'content' : null;
}

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  const kind = senderKind(sender);
  let work: Promise<unknown>;
  if (message.type.startsWith('content:') && kind) {
    if (message.type === 'content:openOptions') void chrome.runtime.openOptionsPage();
    work = service.handleContent(message as ContentMessage);
  } else if (message.type.startsWith('page:') && kind === 'page') {
    work = service.handlePage(message as PageMessage);
  } else {
    return false;
  }
  work.then(sendResponse, () => sendResponse(null));
  return true;
});
