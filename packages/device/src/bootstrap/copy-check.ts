// The background check of a ready copy's op log (db-client copy.ts `checkCopiedOps`): small batches
// with a pause between them, so a phone stays responsive while it goes over a year of changes. It
// starts when a copy is installed and again at every start of the sync client until it is done,
// and picks up where it stopped. Then it hands the room the check freed back to the phone's
// storage, a few megabytes at a time.
import type { ClockPort, CryptoPort, TimerPort } from '@bolusi/core';
import {
  checkCopiedOps,
  copyCheckPending,
  reclaimFreePages,
  type ClientDb,
} from '@bolusi/db-client';
import type { SignedOperation } from '@bolusi/schemas';

/** Changes checked per transaction, and the rest between them, for the screens' sake. */
const CHECK_BATCH = 100;
const CHECK_PAUSE_MS = 100;
/** Free pages handed back per step (8 MB at SQLite's 4 KB pages). */
const RECLAIM_PAGES = 2_048;

export interface CopyCheckDeps {
  readonly db: ClientDb;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly timer: TimerPort;
  readonly refoldEntityOf: (
    op: Pick<SignedOperation, 'type' | 'entityType' | 'entityId'>,
  ) => Promise<unknown>;
  /** A copied change failed the check and was held aside: its record changed. */
  readonly onQuarantined: () => void;
}

export interface CopyCheck {
  /** Start checking, if anything is left and no check runs. */
  start(): void;
  stop(): void;
  /** Resolves when the running check stops (for tests and shutdown). */
  settle(): Promise<void>;
}

export function createCopyCheck(deps: CopyCheckDeps): CopyCheck {
  let running: Promise<void> | null = null;
  let stopped = false;
  let wake: (() => void) | null = null;
  let cancel: (() => void) | null = null;

  const rest = (): Promise<void> =>
    new Promise<void>((resolve) => {
      wake = resolve;
      cancel = deps.timer.schedule(CHECK_PAUSE_MS, resolve);
    });

  async function run(): Promise<void> {
    if (await copyCheckPending(deps.db)) await check();
    while (!stopped) {
      const left = await deps.db.transaction(() => reclaimFreePages(deps.db, RECLAIM_PAGES));
      if (!left) return;
      await rest();
    }
  }

  async function check(): Promise<void> {
    while (!stopped) {
      const batch = await deps.db.transaction(() =>
        checkCopiedOps(deps.db, {
          crypto: deps.crypto,
          clock: deps.clock,
          refoldEntityOf: deps.refoldEntityOf,
          batchSize: CHECK_BATCH,
        }),
      );
      if (batch.quarantined > 0) deps.onQuarantined();
      if (!batch.left) return;
      await rest();
    }
  }

  return {
    start() {
      if (stopped || running !== null) return;
      // A failed batch rolled back whole; the next start of the sync client tries it again.
      running = run()
        .catch(() => undefined)
        .finally(() => {
          running = null;
        });
    },
    stop() {
      stopped = true;
      cancel?.();
      wake?.();
    },
    settle() {
      return running ?? Promise.resolve();
    },
  };
}
