// Bulk work over ticked rows, the same on the phone and the PC: each row is its own command, so the
// server checks every one like a single change, and one refused row never blocks the rest. Bulk is
// for volume chores only; nothing that moves money or answers an approval runs in bulk
// (flow-navigation.md).
import { useCallback, useRef, useState } from 'react';

import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';

/** A row the server or the device refused, with why (render with `translateFailure`). */
export interface BulkRefusal {
  readonly id: string;
  readonly reason: string;
}

export interface BulkOutcome {
  readonly done: readonly string[];
  readonly refused: readonly BulkRefusal[];
}

export interface BulkRunner {
  /** True while the rows run; a second run meanwhile is ignored. */
  readonly busy: boolean;
  /** The rows the last run could not change, until the next run or `clear`. */
  readonly refused: readonly BulkRefusal[];
  /** Run `each` for every id, one after another; resolves what happened, or null when busy. */
  run(ids: readonly string[], each: (id: string) => Promise<unknown>): Promise<BulkOutcome | null>;
  clear(): void;
}

export function useBulkRunner(): BulkRunner {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const running = useRef(false);

  const run = useCallback(
    async (
      ids: readonly string[],
      each: (id: string) => Promise<unknown>,
    ): Promise<BulkOutcome | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      setRefused([]);
      const done: string[] = [];
      const failed: BulkRefusal[] = [];
      try {
        for (const id of ids) {
          try {
            await each(id);
            done.push(id);
          } catch (error) {
            failed.push({ id, reason: refusalKeyOf(error) ?? errorCodeOrUnexpected(error) });
          }
        }
      } finally {
        running.current = false;
        setBusy(false);
        setRefused(failed);
      }
      return { done, refused: failed };
    },
    [],
  );

  const clear = useCallback(() => setRefused([]), []);
  return { busy, refused, run, clear };
}

/** Ticked rows, kept to those still listed so a row that left the list is never acted on. */
export function useTicked(): {
  readonly ids: ReadonlySet<string>;
  readonly set: (ids: ReadonlySet<string>) => void;
  readonly clear: () => void;
  readonly within: (listed: readonly string[]) => readonly string[];
} {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const clear = useCallback(() => setIds(new Set()), []);
  const within = useCallback(
    (listed: readonly string[]) => listed.filter((id) => ids.has(id)),
    [ids],
  );
  return { ids, set: setIds, clear, within };
}
