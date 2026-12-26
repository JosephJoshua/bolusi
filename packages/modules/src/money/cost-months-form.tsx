// The months a store cost pays for, on the cost form of the phone and the PC. Whoever keeps the
// store's accounts picks them; anyone else recording a "Biaya rutin" paid months ahead reads them.
import { storeMonth } from '@bolusi/schemas';
import { useState } from 'react';

import { costMonthStarts, startsInTime, type CostMonths } from './cost-months.js';
import {
  lengthText,
  monthsNote,
  monthText,
  OFFERED_LENGTHS,
  type OfferedLength,
} from './cost-months-text.js';
import { addMonths } from './recurring-machine.js';

/** How many months after the payment's own are offered as the first one. */
const STARTS_OFFERED = 3;

const isOffered = (count: number): count is OfferedLength =>
  (OFFERED_LENGTHS as readonly number[]).includes(count);

export interface CostMonthsChoice {
  /** "1 bulan", "3 bulan", "1 tahun"; none for someone who only reads it. */
  readonly lengths: readonly { readonly value: string; readonly label: string }[];
  readonly length: string;
  readonly setLength: (value: string) => void;
  /** The month it starts with; none while it pays for one month. */
  readonly starts: readonly { readonly value: string; readonly label: string }[];
  readonly start: string;
  readonly setStart: (month: string) => void;
  /** What each month comes to, and which months; null while it pays for one. */
  readonly note: string | null;
}

export function useCostMonths(opened: CostMonths | null) {
  const [count, setCount] = useState(opened?.count ?? 1);
  const [picked, setPicked] = useState<string | null>(opened?.from ?? null);
  return {
    dirty: count !== (opened?.count ?? 1) || (count > 1 && picked !== (opened?.from ?? null)),
    /** As recorded with a cost paid at `paidAt`; null for one month. */
    at: (paidAt: number): CostMonths | null => {
      if (count === 1) return null;
      const own = storeMonth(paidAt);
      return { from: picked !== null && startsInTime(picked, paidAt) ? picked : own, count };
    },
    choice: (paidAt: number, amount: number | null, picks: boolean): CostMonthsChoice | null => {
      const own = storeMonth(paidAt);
      const from = picked !== null && startsInTime(picked, paidAt) ? picked : own;
      if (!picks && count === 1) return null;
      const starts = Array.from({ length: STARTS_OFFERED + 2 }, (_, index) =>
        addMonths(own, index - 1),
      ).filter((month) => month >= costMonthStarts(paidAt).first);
      if (!starts.includes(from)) starts.push(from);
      return {
        lengths: picks
          ? OFFERED_LENGTHS.map((value) => ({ value: String(value), label: lengthText(value) }))
          : [],
        length: isOffered(count) ? String(count) : '',
        setLength: (value) => setCount(Number(value)),
        starts:
          picks && count > 1
            ? starts.sort().map((month) => ({ value: month, label: monthText(month) }))
            : [],
        start: from,
        setStart: setPicked,
        note: count > 1 ? monthsNote(amount, { from, count }) : null,
      };
    },
  };
}
