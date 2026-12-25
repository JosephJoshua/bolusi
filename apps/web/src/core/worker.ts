// The web app's offline core: the PC's core host, in a worker of the tab, on the browser's platform.
// The page hands it a port and its settings once; the window's calls arrive on that port as on the PC.
import type { AppStatePort, NetInfoPort } from '@bolusi/device/bootstrap/triggers';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';
import { CORE_EVENTS } from '@desktop/core/api.js';
import { createCoreHost } from '@desktop/core/host.js';
import { serve, type Channel } from '@desktop/main/rpc.js';

import { webPlatform } from './platform.js';
import { openWebSecrets } from './secret-store.js';
import {
  CORE_WORKER_FAILED,
  CORE_WORKER_RESTART,
  CORE_WORKER_SERVING,
  type CoreWorkerFailed,
  type CoreWorkerInit,
  type CoreWorkerOnline,
} from './protocol.js';

/** The worker's global, as far as the core needs it (the DOM typings this app builds with lack it). */
interface WorkerScope {
  readonly navigator: {
    readonly storage?: { readonly getDirectory?: () => Promise<unknown> };
  };
  postMessage(message: unknown): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<CoreWorkerInit | CoreWorkerOnline>) => void,
  ): void;
}

const scope = self as unknown as WorkerScope;

function portChannel(port: MessagePort): Channel {
  return {
    send: (message) => port.postMessage(message),
    listen(onMessage) {
      const handler = (event: MessageEvent): void => onMessage(event.data);
      port.addEventListener('message', handler);
      port.start();
      return () => port.removeEventListener('message', handler);
    },
  };
}

function warn(message: string, error: unknown): void {
  consoleDiagnostics.warn(message, {
    error: error instanceof Error ? error.message : String(error),
  });
}

// What the page last said of the internet: a worker gets no online or offline events in Chromium.
let online = true;
const onlineListeners = new Set<(online: boolean) => void>();

const netInfo: NetInfoPort = {
  subscribe(listener) {
    onlineListeners.add(listener);
    listener(online);
    return () => {
      onlineListeners.delete(listener);
    };
  },
};

// The tab keeps syncing and its idle lock keeps running while it is in the background.
const appState: AppStatePort = { current: () => 'active', subscribe: () => () => undefined };

/** Whether the browser gives this page private storage (OPFS) to keep its data in. */
async function hasStorage(): Promise<boolean> {
  const getDirectory = scope.navigator.storage?.getDirectory;
  if (typeof getDirectory !== 'function') return false;
  try {
    await getDirectory.call(scope.navigator.storage);
    return true;
  } catch {
    return false;
  }
}

async function start(init: CoreWorkerInit, port: MessagePort): Promise<void> {
  if (!(await hasStorage())) {
    scope.postMessage({ type: CORE_WORKER_FAILED, storage: false } satisfies CoreWorkerFailed);
    return;
  }
  let platform: Awaited<ReturnType<typeof webPlatform>>;
  let secrets: Awaited<ReturnType<typeof openWebSecrets>>;
  try {
    [platform, secrets] = await Promise.all([webPlatform(), openWebSecrets()]);
  } catch (error) {
    warn('core failed to open its storage', error);
    scope.postMessage({ type: CORE_WORKER_FAILED, storage: true } satisfies CoreWorkerFailed);
    return;
  }
  const core = createCoreHost({
    platform,
    apiBaseUrl: init.apiBaseUrl,
    appVersion: init.appVersion,
    secrets,
    netInfo,
    appState,
    // The start erases a blocked browser; the page then starts a fresh core.
    onBlocked: () => {
      void core
        .stop()
        .catch(() => undefined)
        .finally(() => scope.postMessage({ type: CORE_WORKER_RESTART }));
    },
  });
  const server = serve(portChannel(port), core.handlers);
  server.emit(CORE_EVENTS.state, core.state());
  core.onState((state) => server.emit(CORE_EVENTS.state, state));
  core.onRepairChanged((change) => server.emit(CORE_EVENTS.repairChanged, change));
  core.onHandoff((event) => server.emit(CORE_EVENTS.handoff, event));
  core.onAskProgress((progress) => server.emit(CORE_EVENTS.askProgress, progress));
  scope.postMessage({ type: CORE_WORKER_SERVING });
  onlineListeners.add((now) => {
    if (now) core.requestSync();
  });
  await core.start();
}

scope.addEventListener('message', ({ data, ports }) => {
  online = data.online;
  if ('type' in data) {
    for (const listener of [...onlineListeners]) listener(online);
    return;
  }
  // The first message starts the core.
  const [port] = ports;
  if (port === undefined) return;
  start(data, port).catch((error: unknown) => warn('core failed to start', error));
});
