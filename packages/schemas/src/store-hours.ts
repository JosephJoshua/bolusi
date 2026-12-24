// When a store is open ("Jam buka toko", owner decision 2026-12-24): its hours each weekday, and the
// dates it is closed. A store that never set them is open every day from 08.00 to 22.00.
import { z } from 'zod';

import { zStoreDay } from './ai.js';

const DAY_MINUTES = 24 * 60;

/** Opening and closing, in minutes after midnight: at least an hour, and closed by midnight. */
export const zOpenHours = z
  .object({
    open: z.number().int().min(0).max(DAY_MINUTES),
    close: z.number().int().min(0).max(DAY_MINUTES),
  })
  .strict()
  .refine(({ open, close }) => close - open >= 60, { message: 'closes before it opens' });
export type OpenHours = Readonly<z.infer<typeof zOpenHours>>;

/** Monday first; null is closed that weekday. Open on at least one. */
export const zStoreWeek = z
  .array(zOpenHours.nullable())
  .length(7)
  .refine((week) => week.some((day) => day !== null), { message: 'never open' });
export type StoreWeek = readonly (OpenHours | null)[];

/** Closed from a date to a date, both included. */
export const zClosedDays = z.object({ fromDay: zStoreDay, toDay: zStoreDay }).strict();
export type ClosedDays = Readonly<z.infer<typeof zClosedDays>>;

export interface StoreHours {
  readonly week: StoreWeek;
  readonly closures: readonly ClosedDays[];
}

const DEFAULT_OPEN_HOURS: OpenHours = { open: 8 * 60, close: 22 * 60 };
/** The hours of a store that never set its own. */
export const DEFAULT_STORE_WEEK: StoreWeek = Array.from({ length: 7 }, () => DEFAULT_OPEN_HOURS);
