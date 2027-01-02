// A store's booking page over a stubbed server: one question at a time, none skipped, a request
// that goes once however often it is sent, and what the customer reads when it is not taken.
import { initI18n } from '@bolusi/i18n';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/booking-page';
import {
  DEFAULT_STORE_WEEK,
  type PublicBookingPage,
  type PublicBookingRequest,
} from '@bolusi/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import type { BookingPage as BookingPageType } from '../src/booking/BookingPage.js';

let BookingPage: typeof BookingPageType;
beforeAll(async () => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  ({ BookingPage } = await import('../src/booking/BookingPage.js'));
});
beforeEach(() => {
  window.scrollTo = () => undefined;
});
afterEach(cleanup);

/** Monday 14 December 2026, 19.20 at the store. */
const NOW = Date.UTC(2026, 11, 14, 10, 20);
const PAGE: PublicBookingPage = {
  store: { name: 'Bolusi Sorong', address: 'Jl. Basuki Rahmat No. 12', phone: '0812-4800-1234' },
  now: NOW,
  hours: { week: DEFAULT_STORE_WEEK, closures: [] },
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function server(answers: Response[], page = PAGE) {
  const sent: PublicBookingRequest[] = [];
  const fetcher = vi.fn<typeof fetch>((_url, init) => {
    if (init?.method !== 'POST') return Promise.resolve(json(200, page));
    sent.push(JSON.parse(init.body as string) as PublicBookingRequest);
    return Promise.resolve(answers.shift() ?? json(200, { sent: true }));
  });
  return { fetcher, sent };
}

const tap = (id: string) => fireEvent.click(screen.getByTestId(id));
const type = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });
const next = () => tap('booking-next');

async function fillAll(): Promise<void> {
  await screen.findByTestId('booking-step-device');
  tap('booking-brand-iPhone');
  type('booking-model', '11');
  next();
  tap('booking-problem-screen');
  tap('booking-problem-battery');
  type('booking-note', 'Jatuh kemarin');
  next();
  tap('booking-day-15 Des');
  tap('booking-hour-10.00');
  next();
  type('booking-name', 'Yohana Wenda');
  type('booking-phone', '0813 4455 6601');
}

const refusal = (reason: string) =>
  json(409, { error: { code: 'CHANGE_REFUSED', details: { reason } } });

test('each question is answered before the next, and what was asked is sent', async () => {
  const { fetcher, sent } = server([]);
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await screen.findByTestId('booking-step-device');
  next();
  expect(screen.getByText('Pilih merek HP.')).toBeTruthy();
  expect(screen.getByText('Tulis tipe HP semampunya.')).toBeTruthy();

  await fillAll();
  next();

  await screen.findByTestId('booking-sent');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    name: 'Yohana Wenda',
    brand: 'Apple',
    model: 'iPhone 11',
    problem: 'Layar rusak, Baterai cepat habis. Jatuh kemarin',
    // 15 December, 10.00 at the store.
    at: Date.UTC(2026, 11, 15, 1),
  });
  expect(screen.getByText(/Jam yang diminta/).textContent).toMatch(/Selasa, 15\sDes jam\s10\.00/);
});

test('today offers only the hours still to begin', async () => {
  const { fetcher } = server([]);
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await screen.findByTestId('booking-step-device');
  tap('booking-brand-vivo');
  type('booking-model', 'Y22');
  next();
  tap('booking-problem-dead');
  next();
  expect(screen.queryByTestId('booking-hour-19.00')).toBeNull();
  expect(screen.getByTestId('booking-hour-20.00')).toBeTruthy();
});

test('an hour the store no longer has is taken off, with everything typed kept', async () => {
  const closures = [{ fromDay: '2026-12-15', toDay: '2026-12-15' }];
  const closedSince = { ...PAGE, hours: { week: DEFAULT_STORE_WEEK, closures } };
  const pages = [PAGE, closedSince];
  const taken = [refusal('timePassed'), json(200, { sent: true })];
  const fetcher = vi.fn<typeof fetch>((_url, init) =>
    Promise.resolve(init?.method === 'POST' ? taken.shift()! : json(200, pages.shift())),
  );
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await fillAll();
  next();
  await screen.findByTestId('booking-step-when');
  expect(screen.getByText('Jam itu tidak tersedia lagi. Pilih jam lain.')).toBeTruthy();
  expect(screen.queryByTestId('booking-day-15 Des')).toBeNull();
  tap('booking-day-16 Des');
  tap('booking-hour-10.00');
  next();
  expect((screen.getByTestId('booking-name') as HTMLInputElement).value).toBe('Yohana Wenda');
  next();
  await screen.findByTestId('booking-sent');
});

test('a store closed for weeks says so instead of asking anything', async () => {
  const hours = {
    week: DEFAULT_STORE_WEEK,
    closures: [{ fromDay: '2026-12-14', toDay: '2027-01-10' }],
  };
  const { fetcher } = server([], { ...PAGE, hours });
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  expect(await screen.findByText('Toko sedang tutup')).toBeTruthy();
  expect(screen.queryByTestId('booking-step-device')).toBeNull();
});

test('sent again after a failure it keeps its key; changed, it takes a new one', async () => {
  const { fetcher, sent } = server([json(500, {}), json(500, {})]);
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await fillAll();
  next();
  await screen.findByText('Sedang ada gangguan. Coba lagi sebentar.');
  next();
  await waitFor(() => expect(sent).toHaveLength(2));
  await screen.findByText('Sedang ada gangguan. Coba lagi sebentar.');
  type('booking-name', 'Yohana W');
  next();
  await screen.findByTestId('booking-sent');
  expect(sent[1]!.key).toBe(sent[0]!.key);
  expect(sent[2]!.key).not.toBe(sent[0]!.key);
});

test('an hour that went by asks for another one, and a page turned off says so', async () => {
  const { fetcher } = server([refusal('timePassed'), json(404, {})]);
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await fillAll();
  next();
  await screen.findByTestId('booking-step-when');
  expect(screen.getByText('Jam itu tidak tersedia lagi. Pilih jam lain.')).toBeTruthy();
  // One press of back goes one question back from there too.
  await waitFor(() => expect(window.history.state).toEqual({ question: 2 }));
  tap('booking-back');
  await screen.findByTestId('booking-step-problem');
  next();
  tap('booking-hour-11.00');
  next();
  next();
  await screen.findByText('Link ini tidak aktif');
});

test('a phone whose request the store has already is told so, with nothing left to send', async () => {
  const { fetcher } = server([refusal('alreadySent')]);
  render(<BookingPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  await fillAll();
  next();
  await screen.findByText('Permintaan Anda sudah masuk');
  expect(screen.queryByTestId('booking-next')).toBeNull();
  // The request the store holds may be for another hour than the one asked now.
  expect(screen.queryByText(/Jam yang diminta/)).toBeNull();
});
