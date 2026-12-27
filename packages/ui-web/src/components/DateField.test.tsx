import { initI18n } from '@bolusi/i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { DateField } from './DateField.js';
import { Dialog } from './Dialog.js';
import { DayRangeFilter } from './Filters.js';
import { TooltipProvider } from './Tooltip.js';

/** A time on the store's clock (WIT, UTC+9). */
const storeTime = (year: number, month: number, day: number, hours = 0): number =>
  Date.UTC(year, month - 1, day, hours) - 9 * 3_600_000;
const NOW = storeTime(2026, 12, 17, 8);
const labels = { choose: 'Pilih tanggal', previous: 'Sebelumnya', next: 'Berikutnya' };
const say = (at: number): string => new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);

beforeAll(() => {
  initI18n({ locale: 'id' });
});
afterEach(cleanup);

test('a day is picked on the month, never typed, and later days stay shut', () => {
  const onChange = vi.fn();
  render(
    <DateField
      label="Tanggal nota"
      value={null}
      onChange={onChange}
      now={NOW}
      max={NOW}
      say={say}
      labels={labels}
      testId="date"
    />,
  );
  expect(screen.getByTestId('date.value').textContent).toBe('Pilih tanggal');
  fireEvent.click(screen.getByTestId('date'));
  expect(screen.getByTestId('date.month.title').textContent).toBe('Desember 2026');
  expect((screen.getByTestId('date.month.day.18') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByTestId('date.month.next') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByTestId('date.month.day.3'));
  expect(onChange).toHaveBeenCalledWith(storeTime(2026, 12, 3));
});

test('the keyboard walks days and months and takes the day with Enter', () => {
  const onChange = vi.fn();
  render(
    <DateField
      label="Mulai"
      value={storeTime(2026, 12, 1)}
      onChange={onChange}
      now={NOW}
      say={say}
      labels={labels}
      testId="date"
    />,
  );
  fireEvent.click(screen.getByTestId('date'));
  const first = screen.getByTestId('date.month.day.1');
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'ArrowLeft' });
  // 30 Nov: the month followed the keyboard.
  expect(screen.getByTestId('date.month.title').textContent).toBe('November 2026');
  fireEvent.keyDown(document.activeElement!, { key: 'PageDown' });
  expect(screen.getByTestId('date.month.title').textContent).toBe('Desember 2026');
  fireEvent.click(document.activeElement!);
  expect(onChange).toHaveBeenCalledWith(storeTime(2026, 12, 30));
});

test('Escape closes the month, and the dialog around it only when pressed again', () => {
  const onRequestClose = vi.fn();
  render(
    <Dialog open onRequestClose={onRequestClose} title="Pilih tanggal" closeLabel="Tutup">
      <DateField
        label="Dari"
        value={null}
        onChange={() => undefined}
        now={NOW}
        say={say}
        labels={labels}
        testId="date"
      />
    </Dialog>,
  );
  fireEvent.click(screen.getByTestId('date'));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByTestId('date.month')).toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId('date'));
  expect(onRequestClose).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(onRequestClose).toHaveBeenCalledOnce();
});

test('a date filter takes its span as two days on one month', () => {
  const onChange = vi.fn();
  const props = {
    label: 'Tanggal',
    presets: [],
    onChange,
    summarize: () => 'span',
    labels: {
      clear: 'Hapus',
      from: 'Dari',
      to: 'Sampai',
      previous: 'Sebelumnya',
      next: 'Berikutnya',
      pickStart: 'Pilih tanggal',
      pickEnd: 'Pilih tanggal akhir',
    },
    say,
    now: NOW,
    testId: 'range',
  };
  const { rerender } = render(
    <TooltipProvider>
      <DayRangeFilter {...props} value={null} />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByTestId('range'));
  fireEvent.click(screen.getByTestId('range.month.day.10'));
  expect(onChange).toHaveBeenLastCalledWith({ from: '2026-12-10', to: null });
  rerender(
    <TooltipProvider>
      <DayRangeFilter {...props} value={{ from: '2026-12-10', to: null }} />
    </TooltipProvider>,
  );
  // The end is the one asked for next.
  expect(screen.getByTestId('range.to').textContent).toBe('Pilih tanggal akhir');
  fireEvent.click(screen.getByTestId('range.month.day.4'));
  // Earlier than the first: the span runs from it to the first.
  expect(onChange).toHaveBeenLastCalledWith({ from: '2026-12-04', to: '2026-12-10' });
});

test('a field for a day years back moves by the year too', () => {
  const field = (years?: { previous: string; next: string }) => (
    <DateField
      label="Hari pertama kerja"
      value={null}
      onChange={() => undefined}
      now={storeTime(2026, 12, 17)}
      max={storeTime(2026, 12, 17)}
      say={String}
      labels={{ ...labels, years }}
      startOpen
      testId="date"
    />
  );
  const { rerender } = render(field());
  expect(screen.queryByTestId('date.month.previousYear')).toBeNull();
  rerender(field({ previous: 'Tahun sebelumnya', next: 'Tahun berikutnya' }));
  expect((screen.getByTestId('date.month.nextYear') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByTestId('date.month.previousYear'));
  fireEvent.click(screen.getByTestId('date.month.previousYear'));
  expect(screen.getByTestId('date.month.year').textContent).toBe('2024');
  expect(screen.getByTestId('date.month.title').textContent).toBe('Desember');
});
