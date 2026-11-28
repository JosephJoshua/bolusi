// Saving counts as they are typed, for the phone and the PC: each box saves on its own, one save at
// a time in typing order, so a fast run of Enter never drops one. A refused save keeps its box's
// number and says why, and the next save tries again.
import { useCallback, useRef, useState } from 'react';

import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';

import type { InventoryRuntime } from '../runtime.js';

export type CountSaveState = 'saving' | 'saved' | 'failed';

export interface CountSaver {
  /** Each part's save since the sheet opened; absent before its first. */
  readonly states: ReadonlyMap<string, CountSaveState>;
  /** The last refusal: the rule's refusal key or the error code, until dismissed or a save lands. */
  readonly errorCode: string | null;
  clearError(): void;
  /** Save one part's count. Resolves whether it was saved. */
  save(itemId: string, counted: number): Promise<boolean>;
}

export function useCountSaver(
  runtime: Pick<InventoryRuntime, 'run'>,
  opnameId: string,
  sheetId: string | null,
): CountSaver {
  const [states, setStates] = useState<ReadonlyMap<string, CountSaveState>>(new Map());
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const mark = (itemId: string, state: CountSaveState): void =>
    setStates((before) => new Map(before).set(itemId, state));

  const save = useCallback(
    (itemId: string, counted: number): Promise<boolean> => {
      mark(itemId, 'saving');
      const next = queue.current.then(async () => {
        try {
          await runtime.run('countOpname', { opnameId, sheetId, counts: [{ itemId, counted }] });
          mark(itemId, 'saved');
          setErrorCode(null);
          return true;
        } catch (error) {
          mark(itemId, 'failed');
          setErrorCode(refusalKeyOf(error) ?? errorCodeOrUnexpected(error));
          return false;
        }
      });
      queue.current = next;
      return next;
    },
    [runtime, opnameId, sheetId],
  );

  const clearError = useCallback(() => setErrorCode(null), []);
  return { states, errorCode, clearError, save };
}
