// The note on a customer, the same on the phone and the PC: read wherever the customer is served, and
// changed on their page.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { CUSTOMER_NOTE_TYPED_MAX } from './constants.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** What staff noted on this customer; `data` is null while nothing is. */
export function useCustomerNote(customerId: string): QueryState<string | null> {
  return useRepairQuery(
    async (rt) => (await rt.query('customerNote', { customerId })).rows[0]?.note ?? null,
    `customerNote:${customerId}`,
  );
}

export interface CustomerNoteForm {
  readonly runner: ActionRunner;
  readonly note: string;
  readonly setNote: (note: string) => void;
  /** A note put together from joined records may be longer than one is typed. */
  readonly maxLength: number;
  readonly changed: boolean;
  readonly submit: () => void;
}

/** Changing the note, from what it says now; saved empty, it is taken away. */
export function useCustomerNoteForm(
  customerId: string,
  was: string | null,
  onDone: () => void,
): CustomerNoteForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [typed, setNote] = useState<string | null>(null);
  const note = typed ?? was ?? '';
  const changed = note.trim() !== (was ?? '');
  return {
    runner,
    note,
    setNote,
    maxLength: Math.max(CUSTOMER_NOTE_TYPED_MAX, was?.length ?? 0),
    changed,
    submit: () => {
      if (!changed) return;
      void runner
        .run(() => runtime.run('noteCustomer', { customerId, note }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
