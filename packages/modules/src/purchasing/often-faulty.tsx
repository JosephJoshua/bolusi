// "Sering rusak": what an order and Perlu dicek say of a part or supplier that keeps coming back faulty (docs/
// product-scope.md, "Fewer repeat repairs"), read live from the server. It never stops an order,
// and says nothing when it cannot be read. Shared by the phone and the PC.
import type { OftenFaultyRes } from '@bolusi/schemas';
import { useEffect, useState } from 'react';

import { tp } from './i18n.js';
import type { OftenFaultyOutcome } from './often-faulty-outcome.js';
import { usePurchasingRuntime } from './runtime.js';

export interface OftenFaultyNotes {
  /** What to say under a part or a supplier; null when there is nothing to say. */
  readonly item: (itemId: string) => string | null;
  readonly supplier: (supplierId: string | null) => string | null;
}

function noteOf(
  kind: 'item' | 'supplier',
  res: OftenFaultyRes | null,
  id: string | null,
): string | null {
  const found = res?.[kind === 'item' ? 'items' : 'suppliers'].find((one) => one.id === id);
  if (res === null || found === undefined) return null;
  const { faulty, used } = found;
  // Pieces fitted before the days counted may outnumber those used in them.
  return used > faulty
    ? tp(`purchasing.oftenFaulty.${kind}`, { faulty, used, days: res.days })
    : tp(`purchasing.oftenFaulty.${kind}Times`, { faulty, days: res.days });
}

/** The counts `oftenFaulty` reads; null until then, and without it. */
export function useFaultCounts(
  oftenFaulty: (() => Promise<OftenFaultyOutcome>) | undefined,
): OftenFaultyRes | null {
  const [res, setRes] = useState<OftenFaultyRes | null>(null);
  useEffect(() => {
    if (oftenFaulty === undefined) return;
    let live = true;
    void oftenFaulty().then(
      (outcome) => {
        if (live && outcome.kind === 'listed') setRes(outcome.res);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [oftenFaulty]);
  return res;
}

export function useOftenFaulty(): OftenFaultyNotes {
  const res = useFaultCounts(usePurchasingRuntime().oftenFaulty);
  return {
    item: (itemId) => noteOf('item', res, itemId),
    supplier: (supplierId) => noteOf('supplier', res, supplierId),
  };
}
