import { describe, expect, test } from 'vitest';

import { storeClock, storeDayBounds, storeTime } from '../src/index.js';

describe('the store day (WIT)', () => {
  test('runs from local midnight to the next, whatever the UTC date', () => {
    // 2026-12-08 23:30 WIT is 14:30 UTC; 2026-12-09 00:30 WIT is 15:30 UTC the same UTC day.
    const lateEvening = Date.UTC(2026, 11, 8, 14, 30);
    const afterMidnight = Date.UTC(2026, 11, 8, 15, 30);
    expect(storeDayBounds(lateEvening)).toEqual({
      start: Date.UTC(2026, 11, 7, 15),
      end: Date.UTC(2026, 11, 8, 15),
    });
    expect(storeDayBounds(afterMidnight).start).toBe(Date.UTC(2026, 11, 8, 15));
  });

  test('reads the store clock, not the device clock', () => {
    // 2026-12-08 23:30 WIT, a Tuesday, is 14:30 UTC.
    expect(storeClock(Date.UTC(2026, 11, 8, 14, 30))).toEqual({
      year: 2026,
      month: 12,
      day: 8,
      weekday: 2,
      hours: 23,
      minutes: 30,
    });
    // Half an hour later the store is already on the next day and the next year at New Year.
    expect(storeClock(Date.UTC(2026, 11, 31, 15, 0))).toMatchObject({
      year: 2027,
      month: 1,
      day: 1,
    });
  });

  test('storeTime is the inverse of storeClock and rolls over like Date.UTC', () => {
    const at = storeTime(2026, 12, 8, 23, 30);
    expect(at).toBe(Date.UTC(2026, 11, 8, 14, 30));
    expect(storeTime(2026, 3, 0)).toBe(storeTime(2026, 2, 28));
    expect(storeTime(2026, 12, 32)).toBe(storeTime(2027, 1, 1));
    expect(storeDayBounds(at).start).toBe(storeTime(2026, 12, 8));
  });
});
