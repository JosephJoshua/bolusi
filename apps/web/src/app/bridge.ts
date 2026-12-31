// The web app's `window.bolusi`: what the PC's preload gives its window, as a browser can give it.
// The core's door and the browser's notifications are here; printing, camera choice, updates and
// the title bar are the PC's own, and the window code already does without them.
import {
  CORE_PORT_MESSAGE,
  type BrowserPushBridge,
  type CorePortMode,
  type DesktopBridge,
} from '@desktop/main/bridge.js';

import { browserInstall } from './install.js';
import { browserPush } from './push.js';

import {
  CORE_WORKER_FAILED,
  CORE_WORKER_NET,
  CORE_WORKER_RESTART,
  CORE_WORKER_SERVING,
  type CoreWorkerFailed,
  type CoreWorkerInit,
  type CoreWorkerNet,
} from '../core/protocol.js';

/** The web app's version, from its package.json at build time (vite `define`). */
declare const __APP_VERSION__: string;

/** The browser's data is one database, held by one tab at a time. */
const TAB_LOCK = 'bolusi-core';

/** Keeps this build's files in the browser (sw.js), so the app opens again without internet. */
function keepAppFiles(): void {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
    .catch(() => undefined);
}

/** The core's answer to the window. All the app's code is here by then, so the rest may follow. */
function hand(mode: CorePortMode, port?: MessagePort): void {
  keepAppFiles();
  window.postMessage({ type: CORE_PORT_MESSAGE, mode }, window.location.origin, port ? [port] : []);
}

function startCore(): void {
  const worker = new Worker(new URL('../core/worker.ts', import.meta.url), { type: 'module' });
  const channel = new MessageChannel();
  // The window gets the port once the core serves on it, or hears why it never will: one answer.
  let handed = false;
  const once = (mode: CorePortMode, port?: MessagePort): void => {
    if (handed) return;
    handed = true;
    hand(mode, port);
  };
  worker.addEventListener('message', (event: MessageEvent<{ type?: unknown }>) => {
    const { type } = event.data;
    if (type === CORE_WORKER_SERVING) once('live', channel.port1);
    else if (type === CORE_WORKER_FAILED)
      once((event.data as CoreWorkerFailed).storage ? 'unavailable' : 'noStorage');
    // The core erased this browser (it was blocked): start again on an empty one.
    else if (type === CORE_WORKER_RESTART) {
      // Nothing is left to keep, so nothing on the page may hold the reload back to ask about it.
      window.addEventListener(
        'beforeunload',
        (leaving) => leaving.stopImmediatePropagation(),
        true,
      );
      window.location.reload();
    }
  });
  worker.addEventListener('error', () => once('unavailable'));
  const init: CoreWorkerInit = {
    apiBaseUrl: window.location.origin,
    appVersion: __APP_VERSION__,
    online: navigator.onLine,
  };
  worker.postMessage(init, [channel.port2]);
  const tell = (online: boolean): void =>
    worker.postMessage({ type: CORE_WORKER_NET, online } satisfies CoreWorkerNet);
  window.addEventListener('online', () => tell(true));
  window.addEventListener('offline', () => tell(false));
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
  const bridge: Pick<DesktopBridge, 'core' | 'browserPush' | 'browserInstall'> = {
    core: { connect },
    browserInstall: browserInstall(),
    ...(push === undefined ? {} : { browserPush: push }),
  };
  (window as { bolusi?: Partial<DesktopBridge> }).bolusi = bridge;
}
