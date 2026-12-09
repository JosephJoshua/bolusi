import { describe, expect, test } from 'vitest';

import { storeDayBounds } from '../src/index.js';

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
});
