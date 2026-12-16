// The web app's `window.bolusi`: what the PC's preload gives its window, as a browser can give it.
// The core's door and the browser's notifications are here; printing, camera choice, updates and
// the title bar are the PC's own, and the window code already does without them.
import {
  CORE_PORT_MESSAGE,
  type BrowserPushBridge,
  type CorePortMode,
  type DesktopBridge,
} from '@desktop/main/bridge.js';

import { browserPush } from './push.js';

import { CORE_WORKER_RESTART, type CoreWorkerInit } from '../core/protocol.js';

/** The web app's version, from its package.json at build time (vite `define`). */
declare const __APP_VERSION__: string;

/** The browser's data is one database, held by one tab at a time. */
const TAB_LOCK = 'bolusi-core';

function hand(mode: CorePortMode, port?: MessagePort): void {
  window.postMessage({ type: CORE_PORT_MESSAGE, mode }, window.location.origin, port ? [port] : []);
}

function startCore(): void {
  const worker = new Worker(new URL('../core/worker.ts', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (event: MessageEvent<{ type?: unknown }>) => {
    // The core erased this browser (it was blocked): start again on an empty one.
    if (event.data.type === CORE_WORKER_RESTART) window.location.reload();
  });
  worker.addEventListener('error', () => hand('unavailable'));
  const channel = new MessageChannel();
  const init: CoreWorkerInit = {
    apiBaseUrl: window.location.origin,
    appVersion: __APP_VERSION__,
  };
  worker.postMessage(init, [channel.port2]);
  hand('live', channel.port1);
}

function connect(): void {
  // Held until the tab closes: the promise the callback returns never settles.
  void navigator.locks.request(TAB_LOCK, { ifAvailable: true }, (lock) => {
    if (lock === null) {
      hand('otherTab');
      return;
    }
    startCore();
    return new Promise<never>(() => undefined);
  });
}

export function installWebBridge(): void {
  const push: BrowserPushBridge | undefined = browserPush();
  const bridge: Pick<DesktopBridge, 'core' | 'browserPush'> = {
    core: { connect },
    ...(push === undefined ? {} : { browserPush: push }),
  };
  (window as { bolusi?: Partial<DesktopBridge> }).bolusi = bridge;
}
