// The latest store day whose evening summary is ready, in store hours (WIT, UTC+9).
import { expect, test } from 'vitest';

import { latestSummaryDay } from '../src/ai.js';

test('yesterday until closing at 22:00 WIT, then today', () => {
  // 6 December 2026, 08:00 WIT.
  expect(latestSummaryDay(Date.UTC(2026, 11, 5, 23, 0))).toBe('2026-12-05');
  // 21:59 and 22:00 WIT.
  expect(latestSummaryDay(Date.UTC(2026, 11, 6, 12, 59))).toBe('2026-12-05');
  expect(latestSummaryDay(Date.UTC(2026, 11, 6, 13, 0))).toBe('2026-12-06');
  // 23:59 WIT, and just past midnight WIT: the day before is still the latest.
  expect(latestSummaryDay(Date.UTC(2026, 11, 6, 14, 59))).toBe('2026-12-06');
  expect(latestSummaryDay(Date.UTC(2026, 11, 6, 15, 1))).toBe('2026-12-06');
});
