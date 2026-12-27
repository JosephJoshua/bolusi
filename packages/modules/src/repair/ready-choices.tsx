// "Selesai" at intake: the store's ready-by choices as the days they promise, the same on the phone
// and the PC. A choice that falls on a day the store is closed is named by the open day it promises.
import { storeDayOf, type StoreHours } from '@bolusi/schemas';

import { bookingDayLabel } from './bookings-view.js';
import { chosenReady, readyAtFor, type IntakeDraft } from './flows.js';
import type { IntakeOption } from './intake-options.js';
import { readyLabel } from './labels.js';
import { useStoreHours } from './runtime.js';

export interface ReadyChoices {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** The one picked, as listed: two choices that promise one day are listed once. */
  readonly value: string;
  readonly label: string;
}

export function readyChoices(
  draft: Pick<IntakeDraft, 'ready'>,
  readyBy: readonly IntakeOption[],
  now: number,
  hours: StoreHours,
): ReadyChoices {
  const all = readyBy.map(({ id }) => {
    const at = readyAtFor(id, now, hours);
    const plain = readyAtFor(id, now);
    // Another day than its number of days says; an earlier hour of the same day is still "Besok".
    const moved = at !== null && plain !== null && storeDayOf(at) !== storeDayOf(plain);
    return { value: id, at, label: moved ? bookingDayLabel(at, now) : readyLabel(id) };
  });
  const options = all.filter(
    (one, n) => one.at === null || all.findIndex((other) => other.at === one.at) === n,
  );
  const picked = all.find((one) => one.value === chosenReady(draft, readyBy));
  const listed = options.find(
    (one) => one === picked || (one.at !== null && one.at === picked?.at),
  );
  return {
    options: options.map(({ value, label }) => ({ value, label })),
    value: listed?.value ?? '',
    label: listed?.label ?? '',
  };
}

export function useReadyChoices(
  draft: Pick<IntakeDraft, 'ready'>,
  readyBy: readonly IntakeOption[],
  now: number,
): ReadyChoices {
  return readyChoices(draft, readyBy, now, useStoreHours());
}
