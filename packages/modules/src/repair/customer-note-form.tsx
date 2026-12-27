// The note on a customer, the same on the phone and the PC: read wherever the customer is served, and
// changed on their page.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { REPAIR_PERMISSION } from './constants.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** What staff noted on this customer; null while nothing is, or while it is read. */
export function useCustomerNote(customerId: string | null): string | null {
  const read = useRepairQuery(
    async (rt) =>
      customerId === null
        ? null
        : ((await rt.query('customerNote', { customerId })).rows[0]?.note ?? null),
    `customerNote:${customerId ?? ''}`,
  );
  return read.status === 'ready' ? read.data : null;
}

export interface CustomerNoteForm {
  readonly canNote: boolean;
  readonly runner: ActionRunner;
  readonly note: string;
  readonly setNote: (note: string) => void;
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
    canNote: runtime.hasPermission(REPAIR_PERMISSION.intake),
    runner,
    note,
    setNote,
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
