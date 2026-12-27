// Attendance ("Absen", owner decision 2026-12-10): each person clocks in and out on the store's
// device with a photo of themselves. Where the device knew its place, the op's signed envelope
// carries it, and the server compares it with the store's spot: a clock far from it goes to Perlu
// dicek, never refused, since a phone indoors may only have a rough fix. A device without a fix (a
// PC) clocks without one and nothing is flagged for it. Who came in late is counted on read, from
// the store's start time and the grace the owner set with it, in store time (WIT).
import { z } from 'zod';

import { addStoreDays, storeDayBounds, type Location } from '@bolusi/schemas';

/**
 * Minutes after the start time before a clock in counts as late, until the owner sets another
 * (owner default 2026-12-10); start times set before the grace could be set keep it.
 */
export const LATE_GRACE_MINUTES = 10;

/** The most grace an owner may give: past two hours a start time says little. */
export const LATE_GRACE_MAX = 120;

export const zGraceMinutes = z.number().int().min(0).max(LATE_GRACE_MAX);

/**
 * How far from the store's spot a clock is flagged, beyond what the fix itself may be off by: a fix
 * whose whole circle of doubt lies more than this from the spot was not made at the store.
 */
export const FAR_METERS = 300;

/** A clock's photo is taken for it: at most this long before the clock is saved. */
export const CLOCK_PHOTO_MAX_AGE_MS = 5 * 60_000;
/** Nor after it, beyond a moment's difference in the clock's own stamping. */
export const CLOCK_PHOTO_MAX_AHEAD_MS = 60_000;

/**
 * A clock that reached the server this long after the time the device stamped on it is flagged: the
 * device's clock was set back or it sat offline, so the owner checks the time it says.
 */
export const CLOCK_TIME_OFF_MS = 15 * 60_000;

const DAY_MS = 86_400_000;

export const ATTENDANCE_KINDS = ['in', 'out'] as const;
export type AttendanceKind = (typeof ATTENDANCE_KINDS)[number];
export const zAttendanceKind = z.enum(ATTENDANCE_KINDS);

/** A start time as minutes after midnight, store time: 08.30 is 510. */
export const zStartMinutes = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 - 1);

/**
 * The store's spot in millionths of a degree, so a payload carries no float (05 §3): about 11 cm,
 * finer than any phone's fix.
 */
export const zSpot = z
  .object({
    latE6: z.number().int().min(-90_000_000).max(90_000_000),
    lngE6: z.number().int().min(-180_000_000).max(180_000_000),
  })
  .strict();
export type Spot = z.infer<typeof zSpot>;

/** A fix as the store's spot keeps it. */
export function spotOf(location: Pick<Location, 'lat' | 'lng'>): Spot {
  return { latE6: Math.round(location.lat * 1e6), lngE6: Math.round(location.lng * 1e6) };
}

const EARTH_RADIUS_METERS = 6_371_000;
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Metres between two spots along the ground (haversine), rounded to the metre. */
export function metersBetween(a: Spot, b: Spot): number {
  const lat1 = toRadians(a.latE6 / 1e6);
  const lat2 = toRadians(b.latE6 / 1e6);
  const dLat = lat2 - lat1;
  const dLng = toRadians((b.lngE6 - a.lngE6) / 1e6);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Where a clock was made, as its row keeps it: null where the device had no fix. */
export interface ClockPlace {
  readonly spot: Spot;
  readonly accuracyMeters: number;
}

/** A signed envelope's place, as a row keeps it. */
export function clockPlaceOf(location: Location | null): ClockPlace | null {
  return location === null
    ? null
    : { spot: spotOf(location), accuracyMeters: Math.round(location.accuracyMeters) };
}

/**
 * How far a clock was from the store's spot, and whether that is far: null where either is not
 * known (no fix, or no spot set), which is never flagged.
 */
export function clockDistance(
  place: ClockPlace | null,
  storeSpot: Spot | null,
): { readonly meters: number; readonly far: boolean } | null {
  if (place === null || storeSpot === null) return null;
  const meters = metersBetween(place.spot, storeSpot);
  return { meters, far: meters - place.accuracyMeters > FAR_METERS };
}

/** A spot the store was given, from when; null when it was taken away. */
export interface SpotSet {
  readonly from: number;
  readonly spot: Spot | null;
}

/**
 * How far a clock was from the store as it stood when it was made at `at`, so moving the store
 * leaves its old clocks as they were; or from the spot now where that is nearer, so a spot typed
 * wrong and corrected clears them. A clock from before any spot was set is never far.
 */
export function clockDistanceThen(
  place: ClockPlace | null,
  spots: readonly SpotSet[],
  at: number,
): ReturnType<typeof clockDistance> {
  const then = clockDistance(place, spots.filter((set) => set.from <= at).at(-1)?.spot ?? null);
  const now = clockDistance(place, spots.at(-1)?.spot ?? null);
  if (now === null) return then;
  if (then === null) return now.far ? null : now;
  return now.meters < then.meters ? now : then;
}

/** A start time and the grace given with it. */
export interface StartTime {
  readonly startMinutes: number;
  readonly graceMinutes: number;
}

/**
 * Minutes a first clock in of the day came after the start time; 0 within the grace or before it.
 * Late is counted from the start time itself: 08.27 against 08.00 is 27 minutes.
 */
export function lateMinutes(clockedInAt: number, start: StartTime): number {
  const from = storeDayBounds(clockedInAt).start + start.startMinutes * 60_000;
  const minutes = Math.floor((clockedInAt - from) / 60_000);
  return minutes > start.graceMinutes ? minutes : 0;
}

/** "08.30" for a start time, as the store's clock shows it. */
export function startTimeText(startMinutes: number): string {
  const hours = Math.floor(startMinutes / 60);
  const minutes = startMinutes % 60;
  return `${String(hours).padStart(2, '0')}.${String(minutes).padStart(2, '0')}`;
}

/** A typed start time ("8.30", "08:30", "830") as minutes, or null when it is no time of day. */
export function parseStartTime(text: string): number | null {
  const match = /^\s*(\d{1,2})(?:[.:]?(\d{2}))?\s*$/.exec(text);
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? '0');
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * A spot typed or pasted as "lat, lng" (as Google Maps copies it: "-0.861453, 134.062042"), or null
 * when it is not one.
 */
export function parseSpot(text: string): Spot | null {
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (match === null) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return spotOf({ lat, lng });
}

/**
 * Whether a spot lies within Indonesia's bounds, from Sabang to Merauke and Rote to Miangas: a spot
 * outside them was typed wrong (a lost minus sign, the two numbers swapped), and would flag every
 * clock as far.
 */
export function inIndonesia(spot: Spot): boolean {
  return (
    spot.latE6 >= -11_500_000 &&
    spot.latE6 <= 6_500_000 &&
    spot.lngE6 >= 94_500_000 &&
    spot.lngE6 <= 141_500_000
  );
}

/** "-0.861453, 134.062042": a spot as it is typed and as maps take it. */
export function spotText(spot: Spot): string {
  return `${(spot.latE6 / 1e6).toFixed(6)}, ${(spot.lngE6 / 1e6).toFixed(6)}`;
}

/** How long after it a forgotten clock may still be added: the month it falls in and the next. */
export const CORRECTION_MAX_DAYS = 62;

/** Whether a clock at `at` may be added at `now`: it is past, and not too long ago. */
export function correctableAt(at: number, now: number): boolean {
  return at <= now && at >= now - CORRECTION_MAX_DAYS * DAY_MS;
}

// ── leave ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Why someone is away (owner decision 2026-12-16): annual leave, leave asked for, sick, or a day
 * off. A day with leave is not missing; nothing comes off pay for it, nor for a missing day.
 */
export const LEAVE_KINDS = ['cuti', 'izin', 'sakit', 'libur'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export const zLeaveKind = z.enum(LEAVE_KINDS);

/** The most days one leave covers: a longer absence is recorded again for the next month. */
export const LEAVE_MAX_DAYS = 31;

export const zLeaveDays = z.number().int().min(1).max(LEAVE_MAX_DAYS);

/** The last day a leave covers. */
export function leaveLastDay(leave: { readonly fromDay: string; readonly days: number }): string {
  return addStoreDays(leave.fromDay, leave.days - 1);
}

/** The hours of one day an izin covers, in minutes after midnight; a leave of whole days has none. */
export interface LeaveHours {
  readonly from: number;
  readonly to: number;
}

/** Whether a leave's hours fit it: only an izin, of one day, from one time to a later one. */
export function leaveHoursFit(leave: {
  readonly kind: LeaveKind;
  readonly days: number;
  readonly fromMinutes: number | null;
  readonly toMinutes: number | null;
}): boolean {
  const { fromMinutes: from, toMinutes: to } = leave;
  if (from === null && to === null) return true;
  return from !== null && to !== null && from < to && leave.kind === 'izin' && leave.days === 1;
}
