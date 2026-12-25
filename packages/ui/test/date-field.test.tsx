// The date picker: a month on the store's clock (WIT, whatever the device's zone), days outside
// the bounds shown but refused, and a tap on a day giving that day's start.
import {
  calendarWeeks,
  dayAllowed,
  formatDay,
  initI18n,
  monthAllowed,
  monthOf,
  shiftMonth,
  stepDay,
} from '@bolusi/i18n';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { DateField } from '../src/components/DateField.js';
import { fire, render } from './render.js';

/** A time on the store's clock (WIT, UTC+9). */
const storeTime = (year: number, month: number, day: number, hours = 0): number =>
  Date.UTC(year, month - 1, day, hours) - 9 * 3_600_000;
/** The store's calendar day of `at`, with hours and minutes. */
const storeClock = (at: number) => {
  const shifted = new Date(at + 9 * 3_600_000);
  return {
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
  };
};

// 17 Des 2026, 08.00 WIT: still 16 Des in UTC, so a UTC calendar would be a day behind.
const NOW = storeTime(2026, 12, 17, 8);

beforeAll(() => {
  initI18n({ locale: 'id' });
});

describe('calendar', () => {
  test('lays a month out Monday first, on the store clock, with empty cells around it', () => {
    const weeks = calendarWeeks({ year: 2026, month: 12 }, { value: null, now: NOW });
    // 1 Des 2026 is a Tuesday: one empty cell before it.
    expect(weeks[0]![0]).toBeNull();
    expect(weeks[0]![1]!.day).toBe(1);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    const days = weeks.flat().filter((cell) => cell !== null);
    expect(days).toHaveLength(31);
    expect(days.find((cell) => cell.today)!.day).toBe(17);
    expect(storeClock(days[16]!.at)).toMatchObject({ day: 17, hours: 0, minutes: 0 });
  });

  test('refuses a closed day between the bounds, and the keyboard steps over it', () => {
    // The 19th and 20th are closed.
    const day = (n: number) => storeTime(2026, 12, n);
    const bounds = {
      min: day(17),
      max: day(21),
      closed: (at: number) => at === day(19) || at === day(20),
    };
    const weeks = calendarWeeks(monthOf(NOW), { ...bounds, value: null, now: NOW });
    const open = weeks.flat().filter((cell) => cell !== null && !cell.disabled);
    expect(open.map((cell) => cell!.day)).toEqual([17, 18, 21]);
    expect(stepDay(day(18), 1, bounds)).toBe(day(21));
    expect(stepDay(day(21), -1, bounds)).toBe(day(18));
    expect(stepDay(day(19), 0, bounds)).toBe(day(21));
    expect(stepDay(day(18), 1, { ...bounds, max: day(20) })).toBe(day(18));
  });

  test('refuses days outside the bounds and the months that hold none', () => {
    const bounds = { max: NOW };
    expect(dayAllowed(storeTime(2026, 12, 17), bounds)).toBe(true);
    expect(dayAllowed(storeTime(2026, 12, 18), bounds)).toBe(false);
    expect(monthAllowed({ year: 2026, month: 12 }, bounds)).toBe(true);
    expect(monthAllowed({ year: 2027, month: 1 }, bounds)).toBe(false);
    const weeks = calendarWeeks(monthOf(NOW), { value: null, now: NOW, ...bounds });
    const late = weeks.flat().filter((cell) => cell !== null && cell.disabled);
    expect(late.map((cell) => cell!.day)).toEqual([
      18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
    ]);
  });

  test('steps across months and years and stops at a bound', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(storeClock(stepDay(storeTime(2026, 11, 30), 1, {}))).toMatchObject({
      month: 12,
      day: 1,
    });
    expect(stepDay(storeTime(2026, 12, 15), 7, { max: NOW })).toBe(storeTime(2026, 12, 17));
  });
});

describe('DateField', () => {
  test('opens the chosen month, gives the tapped day and closes', () => {
    const onChange = vi.fn();
    const r = render(
      <DateField
        label="Tanggal nota"
        value={null}
        onChange={onChange}
        now={NOW}
        max={NOW}
        say={(at) => formatDay(at, NOW)}
        labels={{ choose: 'Pilih tanggal', previous: 'Bulan sebelumnya', next: 'Bulan berikutnya' }}
      />,
    );
    expect(r.query('ui.dateField.month')).toBeNull();
    fire(r.get('ui.dateField.field'), 'onPress');
    expect(r.get('ui.dateField.month.day.18').props['accessibilityState']).toMatchObject({
      disabled: true,
    });
    // December is the last month with a day to choose: no way forward.
    expect(r.get('ui.dateField.month.title').props['children']).toBe('Desember 2026');
    expect(r.get('ui.dateField.month.next').props['disabled']).toBe(true);
    fire(r.get('ui.dateField.month.previous'), 'onPress');
    fire(r.get('ui.dateField.month.day.3'), 'onPress');
    expect(onChange).toHaveBeenCalledWith(storeTime(2026, 11, 3));
    expect(r.query('ui.dateField.month')).toBeNull();
  });
});
