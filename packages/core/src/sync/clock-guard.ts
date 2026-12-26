// The future-clock guard. Last-writer-wins orders ops by their device timestamp, so an op stamped
// in the future would beat every honest change made before that moment. The server refuses an op
// stamped more than CLOCK_AHEAD_MARGIN_MS past its own clock, and a device that has seen its clock
// run ahead by that much refuses to save work at all, so nobody records changes the server will
// throw away.
//
// The device learns its offset at each pull: `lastServerTimeReceivedAt` (device clock) minus
// `lastServerTime` (the server's clock in the same response). That reading describes the clock the
// device had then. If the clock was moved back since (`now < receivedAt`), the reading is stale: the
// guard stands aside, and the sync loop drops the reading (`clockSetBack`), so it does not come back
// once the corrected clock passes that time again. A clock moved forward after a pull is
// caught by the server instead, and the next pull blocks the device.
import { storeDayBounds } from '@bolusi/schemas';

import { DomainError } from '../errors/domain-error.js';

/** How far ahead of the server a timestamp may be. Covers response latency and ordinary drift. */
export const CLOCK_AHEAD_MARGIN_MS = 10 * 60 * 1000;

/** True when an op stamped `timestamp` is too far ahead of the server's `receivedAt`. */
export function isAheadOfServer(timestamp: number, receivedAt: number): boolean {
  return timestamp - receivedAt > CLOCK_AHEAD_MARGIN_MS;
}

export interface ClockReading {
  readonly lastServerTime: number | null;
  readonly lastServerTimeReceivedAt: number | null;
}

/** True when the last pull found this device's clock too far ahead, and it is still that clock. */
export function isDeviceClockAhead(reading: ClockReading, now: number): boolean {
  const { lastServerTime, lastServerTimeReceivedAt: receivedAt } = reading;
  if (lastServerTime === null || receivedAt === null) return false;
  return now >= receivedAt && isAheadOfServer(receivedAt, lastServerTime);
}

/** True when a clock the last pull found ahead was set back since: that pull's reading is void. */
export function clockSetBack(reading: ClockReading, now: number): boolean {
  const { lastServerTime, lastServerTimeReceivedAt: receivedAt } = reading;
  if (lastServerTime === null || receivedAt === null) return false;
  return now < receivedAt && isAheadOfServer(receivedAt, lastServerTime);
}

/**
 * How far behind a device's clock may read on any day. Work saved on a clock further back lands
 * silently on the wrong day in Kas and the reports (Joseph 2026-12-10).
 */
export const CLOCK_BEHIND_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * True when this device's clock reads before a time the server already gave it by more than a day,
 * or by more than ordinary drift (`CLOCK_AHEAD_MARGIN_MS`) and on an earlier store day: work saved
 * then would land on yesterday. Real time never runs back, so the clock is at least that far
 * behind; once it is set right, it reads past that time again.
 */
export function isDeviceClockBehind(reading: ClockReading, now: number): boolean {
  const { lastServerTime } = reading;
  if (lastServerTime === null) return false;
  const behind = lastServerTime - now;
  return (
    behind > CLOCK_BEHIND_MARGIN_MS ||
    (behind > CLOCK_AHEAD_MARGIN_MS &&
      storeDayBounds(now).start < storeDayBounds(lastServerTime).start)
  );
}

/**
 * The time to stamp work with: this device's clock, but never before a time the server already gave
 * it. Stock is summed in stamp order from its last count, so parts received on a clock a few minutes
 * slow, after hearing of a count, would come before that count and vanish from stock everywhere.
 */
export function notBeforeServer(reading: ClockReading, now: number): number {
  return Math.max(now, reading.lastServerTime ?? now);
}

/**
 * Refuse a command on a device whose clock is known to run ahead (DomainError `CLOCK_AHEAD`) or to
 * be behind (`CLOCK_BEHIND`, `isDeviceClockBehind`).
 */
export function assertDeviceClockTrusted(reading: ClockReading, now: number): void {
  if (isDeviceClockBehind(reading, now)) {
    throw new DomainError(
      'CLOCK_BEHIND',
      { behindMs: (reading.lastServerTime ?? 0) - now },
      'this device clock reads before the server time it last saw, on an earlier day or by more than a day',
    );
  }
  if (!isDeviceClockAhead(reading, now)) return;
  throw new DomainError(
    'CLOCK_AHEAD',
    { aheadMs: (reading.lastServerTimeReceivedAt ?? 0) - (reading.lastServerTime ?? 0) },
    'this device clock ran ahead of the server at the last sync',
  );
}
