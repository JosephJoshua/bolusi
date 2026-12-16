// What the page and the core's worker say to each other outside the core's own calls.

/** The page's one message to a new worker, with the window's port attached. */
export interface CoreWorkerInit {
  /** The server, no trailing slash: the page's own origin. */
  readonly apiBaseUrl: string;
  readonly appVersion: string;
}

/** The core's calls are served on the port: the page hands it to the window. */
export const CORE_WORKER_SERVING = 'bolusi:core-serving';

/**
 * The core could not start before serving: `storage` false when the browser keeps no private
 * storage for it (an old browser, or a private window that refuses it).
 */
export const CORE_WORKER_FAILED = 'bolusi:core-failed';

export interface CoreWorkerFailed {
  readonly type: typeof CORE_WORKER_FAILED;
  readonly storage: boolean;
}

/** The worker erased a blocked browser: the page starts a fresh one. */
export const CORE_WORKER_RESTART = 'bolusi:core-restart';
