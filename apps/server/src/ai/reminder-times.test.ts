// When a reminder set by the clock comes next, in the stores' time (WIT).
import { nextReminderAt, type ReminderWhen } from '@bolusi/schemas';
import { expect, test } from 'vitest';

const wit = (day: string, clock: string) => Date.parse(`${day}T${clock}:00+09:00`);
/** 30 Nov 2026 is a Monday. */
const NOON = wit('2026-11-30', '12:00');

test.each<[string, ReminderWhen, number | null]>([
  ['later today', { on: 'day', at: '16:00' }, wit('2026-11-30', '16:00')],
  ['tomorrow, its hour being over', { on: 'day', at: '08:00' }, wit('2026-12-01', '08:00')],
  ['at this very minute, the next time', { on: 'day', at: '12:00' }, wit('2026-12-01', '12:00')],
  ['just after midnight', { on: 'day', at: '00:05' }, wit('2026-12-01', '00:05')],
  ['a week on', { on: 'week', days: [1], at: '08:00' }, wit('2026-12-07', '08:00')],
  ['the nearest day', { on: 'week', days: [0, 3], at: '08:00' }, wit('2026-12-02', '08:00')],
  ['next month', { on: 'month', date: 5, at: '08:00' }, wit('2026-12-05', '08:00')],
  ['a short month’s last day', { on: 'month', date: 31, at: '20:00' }, wit('2026-11-30', '20:00')],
  ['once', { on: 'once', day: '2026-12-24', at: '09:00' }, wit('2026-12-24', '09:00')],
  ['never, once over', { on: 'once', day: '2026-11-30', at: '08:00' }, null],
  ['when something happens', { on: 'record', record: 'refund' }, null],
])('%s', (_said, when, at) => {
  expect(nextReminderAt(when, NOON)).toBe(at);
});

test('the 31st in February is its last day, and the year turns', () => {
  const when = { on: 'month', date: 31, at: '08:00' } as const;
  expect(nextReminderAt(when, wit('2026-12-31', '09:00'))).toBe(wit('2027-01-31', '08:00'));
  expect(nextReminderAt(when, wit('2027-01-31', '09:00'))).toBe(wit('2027-02-28', '08:00'));
});
