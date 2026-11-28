// Bulk work over ticked rows, the same on the phone and the PC: each row is its own command, so the
// server checks every one like a single change, and one refused row never blocks the rest. Bulk is
// for volume chores only; nothing that moves money or answers an approval runs in bulk
// (flow-navigation.md).
import { useCallback, useRef, useState } from 'react';

import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { t, translateFailure } from '@bolusi/i18n';

/** A ticked row, with the name people know it by (a servisan's number), to say which was refused. */
export interface BulkRow {
  readonly id: string;
  readonly name: string;
}

/** A row the server or the device refused, with why (render with `translateFailure`). */
export interface BulkRefusal extends BulkRow {
  readonly reason: string;
}

export interface BulkOutcome {
  readonly done: readonly string[];
  readonly refused: readonly BulkRefusal[];
}

/** "2 tidak bisa diubah: K7P-0167 (why), …". */
export function refusedMessage(refused: readonly BulkRefusal[]): string {
  const rows = refused.map((row) => `${row.name} (${translateFailure(row.reason)})`);
  return `${t('core.bulk.refused', { count: refused.length })} ${rows.join(', ')}`;
}

export interface BulkRunner {
  /** True while the rows run; a second run meanwhile is ignored. */
  readonly busy: boolean;
  /** The rows the last run could not change, until the next run or `clear`. */
  readonly refused: readonly BulkRefusal[];
  /** Run `each` for every row, one after another; resolves what happened, or null when busy. */
  run(
    rows: readonly BulkRow[],
    each: (id: string) => Promise<unknown>,
  ): Promise<BulkOutcome | null>;
  clear(): void;
}

export function useBulkRunner(): BulkRunner {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const running = useRef(false);

  const run = useCallback(
    async (
      rows: readonly BulkRow[],
      each: (id: string) => Promise<unknown>,
    ): Promise<BulkOutcome | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      setRefused([]);
      const done: string[] = [];
      const failed: BulkRefusal[] = [];
      try {
        for (const { id, name } of rows) {
          try {
            await each(id);
            done.push(id);
          } catch (error) {
            failed.push({ id, name, reason: refusalKeyOf(error) ?? errorCodeOrUnexpected(error) });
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

/** Ticked rows by id; each list acts only on the ticked rows it still shows. */
export function useTicked(): {
  readonly ids: ReadonlySet<string>;
  readonly set: (ids: ReadonlySet<string>) => void;
  readonly clear: () => void;
} {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const clear = useCallback(() => setIds(new Set()), []);
  return { ids, set: setIds, clear };
}
