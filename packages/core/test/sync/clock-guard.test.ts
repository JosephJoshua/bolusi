// The future-clock guard (sync/clock-guard.ts): the server refuses a timestamp too far ahead, and a
// device whose last sync found its clock that far ahead refuses to save anything.
import { describe, expect, it } from 'vitest';

import {
  assertDeviceClockTrusted,
  CLOCK_AHEAD_MARGIN_MS,
  CLOCK_BEHIND_MARGIN_MS,
  DomainError,
  isAheadOfServer,
  isDeviceClockAhead,
  isDeviceClockBehind,
  notBeforeServer,
} from '../../src/index.js';

const SERVER = 1_726_000_000_000;

describe('isAheadOfServer', () => {
  it('allows up to the margin and refuses one millisecond more', () => {
    expect(isAheadOfServer(SERVER + CLOCK_AHEAD_MARGIN_MS, SERVER)).toBe(false);
    expect(isAheadOfServer(SERVER + CLOCK_AHEAD_MARGIN_MS + 1, SERVER)).toBe(true);
  });

  it('never refuses a past timestamp: late sync is honest', () => {
    expect(isAheadOfServer(SERVER - 30 * 86_400_000, SERVER)).toBe(false);
  });
});

describe('isDeviceClockAhead', () => {
  const aheadBy = (ms: number) => ({
    lastServerTime: SERVER,
    lastServerTimeReceivedAt: SERVER + ms,
  });

  it('is false before the device ever synced', () => {
    expect(
      isDeviceClockAhead({ lastServerTime: null, lastServerTimeReceivedAt: null }, SERVER),
    ).toBe(false);
  });

  it('is true when the last pull found the clock beyond the margin, and it still runs on', () => {
    const reading = aheadBy(CLOCK_AHEAD_MARGIN_MS + 60_000);
    expect(isDeviceClockAhead(reading, reading.lastServerTimeReceivedAt + 5_000)).toBe(true);
  });

  it('is false within the margin', () => {
    const reading = aheadBy(CLOCK_AHEAD_MARGIN_MS);
    expect(isDeviceClockAhead(reading, reading.lastServerTimeReceivedAt)).toBe(false);
  });

  it('stands aside once the clock was moved back after that pull', () => {
    const reading = aheadBy(3 * 3_600_000);
    expect(isDeviceClockAhead(reading, SERVER + 60_000)).toBe(false);
  });
});

describe('assertDeviceClockTrusted', () => {
  it('throws CLOCK_AHEAD for a clock known to run ahead', () => {
    const reading = { lastServerTime: SERVER, lastServerTimeReceivedAt: SERVER + 3_600_000 };
    let thrown: unknown;
    try {
      assertDeviceClockTrusted(reading, SERVER + 3_600_000);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainError);
    expect((thrown as DomainError).code).toBe('CLOCK_AHEAD');
  });
});

const HOUR = 3_600_000;

describe('isDeviceClockBehind', () => {
  const reading = { lastServerTime: SERVER, lastServerTimeReceivedAt: SERVER };

  it('is false before the device ever synced', () => {
    expect(isDeviceClockBehind({ lastServerTime: null, lastServerTimeReceivedAt: null }, 0)).toBe(
      false,
    );
  });

  it('is true once the clock reads more than a day before a server time it saw', () => {
    expect(isDeviceClockBehind(reading, SERVER - CLOCK_BEHIND_MARGIN_MS - 1)).toBe(true);
  });

  it('is true for a clock less than a day behind that reads the store day before', () => {
    // The server said 09:00 WIT; the clock reads 15:00 WIT the day before.
    const morning = Date.UTC(2026, 11, 16, 0);
    const seen = { lastServerTime: morning, lastServerTimeReceivedAt: morning };
    expect(isDeviceClockBehind(seen, morning - 18 * HOUR)).toBe(true);
  });

  it('allows a clock behind on the same store day, or by minutes of drift past midnight', () => {
    const morning = Date.UTC(2026, 11, 16, 0);
    const seen = { lastServerTime: morning, lastServerTimeReceivedAt: morning };
    expect(isDeviceClockBehind(seen, morning - 8 * HOUR)).toBe(false);
    // 00:02 WIT by the server, 23:59 WIT the day before on the device.
    const midnight = Date.UTC(2026, 11, 15, 15, 2);
    const late = { lastServerTime: midnight, lastServerTimeReceivedAt: midnight };
    expect(isDeviceClockBehind(late, midnight - 3 * 60_000)).toBe(false);
  });

  it('is false once the clock is set right', () => {
    expect(isDeviceClockBehind(reading, SERVER + 60_000)).toBe(false);
  });

  it('makes assertDeviceClockTrusted refuse with CLOCK_BEHIND', () => {
    let thrown: unknown;
    try {
      assertDeviceClockTrusted(reading, SERVER - 2 * CLOCK_BEHIND_MARGIN_MS);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as DomainError).code).toBe('CLOCK_BEHIND');
  });
});

describe('notBeforeServer', () => {
  it('stamps a slow clock by the last server time, and leaves any other clock alone', () => {
    const reading = { lastServerTime: SERVER, lastServerTimeReceivedAt: SERVER };
    expect(notBeforeServer(reading, SERVER - 60_000)).toBe(SERVER);
    expect(notBeforeServer(reading, SERVER + 60_000)).toBe(SERVER + 60_000);
    expect(
      notBeforeServer({ lastServerTime: null, lastServerTimeReceivedAt: null }, SERVER - 60_000),
    ).toBe(SERVER - 60_000);
  });
});
