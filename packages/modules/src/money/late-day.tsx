// The day field of a form that may record money late (late.ts), the same on the phone and the PC.
import { useState } from 'react';

import { dayOf, dayStart } from '../screen-kit/days.js';

import { lateDays } from './late.js';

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
  const [now] = useState(() => Date.now());
  const [picked, setPicked] = useState<string | null>(null);
  const today = dayOf(now);
  return {
    field: {
      value: dayStart(picked ?? today),
      set: (at) => setPicked(dayOf(at) === today ? null : dayOf(at)),
      now,
      min: dayStart(lateDays(today).first),
    },
    on: picked,
  };
}
