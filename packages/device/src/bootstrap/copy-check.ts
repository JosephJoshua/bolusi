// The background check of a ready copy's op log (db-client copy.ts `checkCopiedOps`): short batches
// with a rest between them, so a phone stays responsive while it goes over a year of changes. Each
// batch is sized to hold the database (and, on a phone, its one JavaScript thread) for about
// `SLICE_MS`, so a fast PC checks many changes per batch and a slow phone few. It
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

/** How long one batch may take, and the rest after it, for the screens' sake. */
const SLICE_MS = 40;
const REST_MS = 40;
/** Changes in the first batch, and the bounds the batches are sized within. */
const FIRST_BATCH = 100;
const MIN_BATCH = 10;
const MAX_BATCH = 2_000;

/** The next batch's size, from how long this one took: aimed at `SLICE_MS`, at most doubling. */
export function nextBatchSize(size: number, tookMs: number): number {
  const aimed = tookMs <= 0 ? size * 2 : Math.round((size * SLICE_MS) / tookMs);
  return Math.max(MIN_BATCH, Math.min(MAX_BATCH, size * 2, aimed));
}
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
      cancel = deps.timer.schedule(REST_MS, resolve);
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
    let batchSize = FIRST_BATCH;
    while (!stopped) {
      // Timed from its turn on: waiting behind a pull says nothing about how fast this device checks.
      let started = 0;
      const batch = await deps.db.transaction(() => {
        started = deps.clock.now();
        return checkCopiedOps(deps.db, {
          crypto: deps.crypto,
          clock: deps.clock,
          refoldEntityOf: deps.refoldEntityOf,
          batchSize,
        });
      });
      batchSize = nextBatchSize(batchSize, deps.clock.now() - started);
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
