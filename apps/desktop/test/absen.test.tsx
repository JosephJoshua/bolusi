// Absen and Absensi on the PC, on a day made up here: what the button does next, what the day says,
// which open day is asked about, and a clock added for someone without a row.
import { initI18n } from '@bolusi/i18n';
import idPayCatalog from '@bolusi/modules/pay/i18n/id.json';
import enPayCatalog from '@bolusi/modules/pay/i18n/en.json';
import {
  AttendancePage,
  ClockDialog,
  PayRuntimeProvider,
  registerPayCatalog,
  type PayRuntime,
} from '@bolusi/modules/pay/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });
});
afterEach(() => cleanup());

/** A moment on Thursday 2026-12-10, store time (WIT). */
const at = (hours: number, minutes = 0, days = 0): number =>
  Date.UTC(2026, 11, 10 + days, hours - 9, minutes);

const clock = (userId: string, kind: 'in' | 'out', when: number) => ({
  id: `${userId}-${String(when)}`,
  userId,
  name: userId,
  kind,
  at: when,
  photo: null,
  place: null,
  distance: null,
  added: null,
});
const ask = (kind: 'in' | 'out', when: number, status: string) => ({
  id: `ask-${String(when)}`,
  kind: 'pay.clockCorrection',
  status,
  input: { userId: 'siti', kind, at: when, note: 'Lupa' },
  requestedAt: at(8),
  decidedByName: 'Andi',
  decidedAt: at(9),
  note: null,
});

function day(over: object = {}) {
  return {
    setting: { startMinutes: 480, graceMinutes: 10, spot: null },
    starts: [{ from: 0, startMinutes: 480, graceMinutes: 10 }],
    schedules: [],
    hours: { weeks: [], closures: [] },
    clocks: [],
    leaves: [],
    firstClocks: [],
    ...over,
  };
}

interface Told {
  readonly read?: object;
  readonly asks?: readonly object[];
  readonly unclosed?: readonly { readonly inAt: number }[];
  readonly leaveUntil?: string;
  readonly keeps?: boolean;
  /** A clock the server flagged twice: far, and late to arrive. */
  readonly flagged?: string;
}

function show(ui: React.ReactNode, told: Told) {
  const run = vi.fn<(name: string, input: unknown) => Promise<object>>(() => Promise.resolve({}));
  const rows: Record<string, readonly unknown[]> = {
    attendanceToday: [day(told.read)],
    attendance: [day(told.read)],
    clocksById: [day(told.read)],
    unclosedDay: told.unclosed ?? [],
    leaveUntil: told.leaveUntil === undefined ? [] : [{ toDay: told.leaveUntil }],
  };
  const runtime = {
    userId: 'siti',
    subscribe: () => () => undefined,
    hasPermission: (id: string) =>
      id === 'pay.clock' || (told.keeps === true && id !== 'pay.manage'),
    colleagueHasPermission: () => false,
    nameOf: (id: string) => id,
    staff: () => Promise.resolve([{ id: 'budi', name: 'Budi' }]),
    query: (name: string) => Promise.resolve({ rows: rows[name] ?? [], nextCursor: null }),
    run,
    approvals: {
      query: () => Promise.resolve({ rows: told.asks ?? [], nextCursor: null }),
      run: vi.fn(),
    },
    conflicts: {
      hasPermission: () => true,
      query: (_name: string, { conflictKey }: { conflictKey: string }) =>
        Promise.resolve({
          rows:
            told.flagged === undefined
              ? []
              : [
                  {
                    id: `c.${conflictKey}`,
                    conflictKey,
                    entityId: told.flagged,
                    detectedAt: at(19),
                    deviceSyncedAt: null,
                    authors: ['budi'],
                  },
                ],
          nextCursor: null,
        }),
      run,
    },
  } as unknown as PayRuntime;
  render(
    <TooltipProvider>
      <PayRuntimeProvider runtime={runtime}>{ui}</PayRuntimeProvider>
    </TooltipProvider>,
  );
  return { run };
}

const absen = (now: number) => <ClockDialog now={() => now} onClose={() => undefined} />;
/** What is read, with the spaces that keep numbers whole as plain ones. */
const plain = (element: HTMLElement): string =>
  (element.textContent ?? '').replaceAll('\u00a0', ' ');
const status = async () => plain(await screen.findByTestId('pay.desk.clock.status'));

it('offers going home after midnight to whoever is still on yesterday’s shift', async () => {
  show(absen(at(0, 30, 1)), { read: { clocks: [clock('siti', 'in', at(15))] } });
  await screen.findByRole('button', { name: 'Absen pulang' });
  expect(await status()).toBe('Masuk 15.00');
});

it('offers going home while the ask to have come in waits, and calls nobody late by a later clock', async () => {
  show(absen(at(12)), { asks: [ask('in', at(8), 'waiting')] });
  await screen.findByRole('button', { name: 'Absen pulang' });
  expect(await status()).toBe('Masuk 08.00, menunggu persetujuan');
  cleanup();

  const read = { clocks: [clock('siti', 'in', at(10))] };
  show(absen(at(12)), { read, asks: [ask('in', at(8), 'waiting')] });
  await screen.findByRole('button', { name: 'Absen pulang' });
  expect(screen.queryByTestId('pay.desk.clock.late')).toBeNull();
  cleanup();

  // Refused: they came at ten, and are late.
  show(absen(at(12)), { read, asks: [ask('in', at(8), 'refused')] });
  expect(await screen.findByTestId('pay.desk.clock.late')).toBeTruthy();
});

it('says their own start time, their day off, or that the store is closed', async () => {
  const own = (thursday: number | 'off') => [
    { userId: 'siti', from: 0, week: [null, null, null, thursday, null, null, null] },
  ];
  show(absen(at(7)), { read: { schedules: own(600) } });
  expect(await status()).toBe('Belum absen hari ini');
  expect(screen.getByText(/Masuk 10\.00/)).toBeTruthy();
  cleanup();
  show(absen(at(7)), { read: { schedules: own('off') } });
  expect(await status()).toBe('Hari ini hari libur Anda');
  expect(screen.queryByText(/toleransi/)).toBeNull();
  cleanup();
  const closures = [{ id: 'c', fromDay: '2026-12-10', toDay: '2026-12-10', note: null }];
  show(absen(at(7)), { read: { hours: { weeks: [], closures } } });
  expect(await status()).toBe('Toko tutup hari ini');
  expect(screen.queryByText(/toleransi/)).toBeNull();
});

it('asks about the oldest open day no ask waits for; a refused ask leaves it open', async () => {
  const unclosed = [{ inAt: at(8, 0, -2) }, { inAt: at(8, 0, -1) }];
  show(absen(at(9)), { unclosed, asks: [ask('out', at(17, 0, -2), 'refused')] });
  expect(plain(await screen.findByTestId('pay.desk.clock.unclosed'))).toContain('8 Des');
  cleanup();
  show(absen(at(9)), { unclosed, asks: [ask('out', at(17, 0, -2), 'waiting')] });
  expect(plain(await screen.findByTestId('pay.desk.clock.unclosed'))).toContain('9 Des');
});

const page = <AttendancePage now={() => at(20)} />;

it('adds a clock for someone picked, held to the clocks they have that day', async () => {
  const { run } = show(page, { keeps: true, read: { clocks: [clock('budi', 'in', at(9))] } });
  fireEvent.click(await screen.findByTestId('pay.attendance.desk.addClock'));
  const form = await screen.findByTestId('pay.desk.correction');
  expect(form.textContent).toContain('Pilih karyawan.');
  fireEvent.click(await within(form).findByText('Budi'));
  fireEvent.click(within(form).getByText('Pulang'));
  fireEvent.change(within(form).getByTestId('pay.desk.correction.note'), {
    target: { value: 'HP mati' },
  });
  const time = within(form).getByTestId('pay.desk.correction.time');
  fireEvent.change(time, { target: { value: '07.00' } });
  await waitFor(() => expect(plain(form)).toContain('Jam pulang harus setelah jam masuk (09.00).'));
  fireEvent.change(time, { target: { value: '17.00' } });
  const save = within(form).getByRole('button', { name: 'Simpan' });
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  fireEvent.click(save);
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('correctClock', {
      userId: 'budi',
      kind: 'out',
      at: at(17),
      note: 'HP mati',
    }),
  );
});

it('opens later months up to the last leave recorded ahead, and no further', async () => {
  show(page, { keeps: true, leaveUntil: '2027-02-03' });
  const later = await screen.findByTestId('pay.attendance.desk.later');
  const month = () => screen.getByTestId('pay.attendance.desk.month').textContent;
  await waitFor(() => expect(later.hasAttribute('disabled')).toBe(false));
  fireEvent.click(later);
  fireEvent.click(later);
  expect(month()).toBe('Februari 2027');
  await waitFor(() => expect(later.hasAttribute('disabled')).toBe(true));
});

it('checks off a clock both far and late to arrive in one go', async () => {
  const far = clock('budi', 'in', at(9));
  const { run } = show(page, { keeps: true, read: { clocks: [far] }, flagged: far.id });
  const table = await screen.findByTestId('pay.attendance.desk.table');
  fireEvent.click(await within(table).findByText('budi'));
  fireEvent.click(await screen.findByTestId('pay.attendance.desk.day.check'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  const checked = run.mock.calls.map(([, input]) => (input as { conflictId: string }).conflictId);
  expect(new Set(checked).size).toBe(2);
});
