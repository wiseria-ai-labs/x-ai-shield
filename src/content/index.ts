import type { TabPush } from '../shared/messages';
import { Controller, type Transport } from './controller';

const transport: Transport = {
  async send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      // After an extension update this script is orphaned; leave the page clean.
      if (!chrome.runtime?.id) controller.deactivate();
      return null;
    }
  },
};

const controller = new Controller(transport);

chrome.runtime.onMessage.addListener((message: TabPush) => {
  controller.onPush(message);
});

void transport.send({ type: 'content:view' }).then((view) => {
  if (view) controller.setView(view);
});
