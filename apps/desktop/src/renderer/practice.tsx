/** "Latihan" on the PC: the same counter over the made-up store, with nothing kept when it is left. */
import { practiceNameOf, PRACTICE_STORE_NAME, usePractice } from '@bolusi/modules/repair/practice';
import {
  PracticeBar,
  RepairRuntimeProvider,
  type IntakeDraft,
  type PracticeStart,
} from '@bolusi/modules/repair/desktop';
import { parseSalesDraft, type SaleDraftKeeping } from '@bolusi/modules/sales/desktop';
import { useMemo, useRef, useState } from 'react';

import { Counter, type CounterPerson } from './Counter.js';

/** The unfinished intake and the carts at Jual, held only as long as this window shows them. */
export function useWindowDrafts(): {
  readonly restoredDraft: IntakeDraft | null;
  readonly onDraftChange: (draft: IntakeDraft | null) => void;
  readonly salesKeeping: SaleDraftKeeping;
} {
  // One intake for the whole PC, as the core keeps it: whoever is here may carry on with it.
  const [restoredDraft, onDraftChange] = useState<IntakeDraft | null>(null);
  // The carts at Jual, kept for the PC as the core keeps them, so leaving Jual keeps them too.
  const [salesDraft, setSalesDraft] = useState<unknown>(null);
  const salesKept = useRef<unknown>(null);
  const salesKeeping = useMemo<SaleDraftKeeping>(
    () => ({
      restored: parseSalesDraft(salesDraft),
      onChange: (next) => {
        if (JSON.stringify(salesKept.current) === JSON.stringify(next)) return;
        salesKept.current = next;
        setSalesDraft(next);
      },
    }),
    [salesDraft],
  );
  return { restoredDraft, onDraftChange, salesKeeping };
}

export function PracticeCounter({
  start,
  person,
  onLeave,
}: {
  readonly start: PracticeStart;
  readonly person: CounterPerson;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const practice = usePractice(start, Date.now);
  const drafts = useWindowDrafts();
  const nameOf = useMemo(
    () => practiceNameOf(practice.userId, person.name),
    [practice.userId, person.name],
  );
  return (
    <RepairRuntimeProvider runtime={practice.runtime}>
      <Counter
        storeName={PRACTICE_STORE_NAME}
        storeKind="store"
        person={{ ...person, userId: practice.userId }}
        nameOf={nameOf}
        menuItems={[]}
        {...drafts}
        practiceBar={<PracticeBar practice={practice} onLeave={onLeave} />}
      />
    </RepairRuntimeProvider>
  );
}
