// The day field of a form that may record money late (late.ts), the same on the phone and the PC.
import { useState } from 'react';

import { dayOf, dayStart } from '../screen-kit/days.js';
import { useTick } from '../screen-kit/tick.js';

import { lateDays } from './late.js';
import { useMoneyQuery } from './runtime.js';

export interface LateDayField {
  /** The first moment of the day picked; today until another is. */
  readonly value: number;
  readonly set: (at: number) => void;
  readonly now: number;
  readonly min: number;
}

export function useLateDay(): {
  readonly field: LateDayField;
  /** The earlier day picked, as it is recorded; null for today. */
  readonly on: string | null;
} {
  // A form left open past midnight is about the new day.
  useTick(60_000);
  const now = Date.now();
  const [picked, setPicked] = useState<string | null>(null);
  const today = dayOf(now);
  const books = useMoneyQuery(async (rt) => (await rt.booksOpenFrom?.()) ?? null, 'booksOpenFrom');
  const { first } = lateDays(today);
  // No day of a month the owner closed, nor from before the business began.
  const open = books.status === 'ready' && books.data !== null ? `${books.data}-01` : first;
  return {
    field: {
      value: dayStart(picked ?? today),
      set: (at) => setPicked(dayOf(at) === today ? null : dayOf(at)),
      now,
      min: dayStart(open > first ? open : first),
    },
    on: picked,
  };
}
