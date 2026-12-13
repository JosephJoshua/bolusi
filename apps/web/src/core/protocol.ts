// What the page and the core's worker say to each other outside the core's own calls.

/** The page's one message to a new worker, with the window's port attached. */
export interface CoreWorkerInit {
  /** The server, no trailing slash: the page's own origin. */
  readonly apiBaseUrl: string;
  readonly appVersion: string;
}

/** The worker erased a blocked browser: the page starts a fresh one. */
export const CORE_WORKER_RESTART = 'bolusi:core-restart';
