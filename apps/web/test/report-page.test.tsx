// The page behind a store's counter sign over a stubbed server: three questions, none skipped, a
// report that goes once however often it is sent, and what the customer reads when it is not taken.
import { initI18n } from '@bolusi/i18n';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/report-page';
import type { PublicReport } from '@bolusi/schemas';
import { zPublicReport } from '@bolusi/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import type { ReportPage as ReportPageType } from '../src/report/ReportPage.js';

let ReportPage: typeof ReportPageType;
beforeAll(async () => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  ({ ReportPage } = await import('../src/report/ReportPage.js'));
});
beforeEach(() => {
  window.scrollTo = () => undefined;
});
afterEach(cleanup);

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function open(answers: Response[] = []) {
  const sent: PublicReport[] = [];
  const fetcher = vi.fn<typeof fetch>((_url, init) => {
    if (init?.method !== 'POST') {
      return Promise.resolve(json(200, { store: { name: 'Bolusi Sorong', address: '' } }));
    }
    sent.push(JSON.parse(init.body as string) as PublicReport);
    return Promise.resolve(answers.shift() ?? json(200, { sent: true }));
  });
  render(<ReportPage code="K7M2Q9XA4BRS" fetcher={fetcher} />);
  return sent;
}

const tap = (id: string) => fireEvent.click(screen.getByTestId(id));
const type = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });
const next = () => tap('report-next');

async function fillAll(): Promise<void> {
  await screen.findByTestId('report-step-repair');
  type('report-device', 'Samsung A14');
  tap('report-problem-screen');
  tap('report-problem-other');
  type('report-note', 'Ganti\nkaca');
  next();
  tap('report-when-yesterday');
  type('report-paid', 'Rp 350.000');
  next();
  type('report-phone', '0812 4800 1234');
}

test('each question is answered before the next, and what was told is sent', async () => {
  const sent = open();
  await screen.findByTestId('report-step-repair');
  next();
  expect(screen.getByText('Tulis merek atau tipe HP semampunya.')).toBeTruthy();
  expect(screen.getByText('Pilih yang rusak.')).toBeTruthy();
  await fillAll();
  next();
  await screen.findByTestId('report-sent');
  expect(sent).toEqual([
    {
      device: 'Samsung A14',
      problem: 'Layar rusak, Ganti kaca',
      when: 'yesterday',
      paid: 350_000,
      phone: '0812 4800 1234',
      photo: null,
      key: expect.any(String) as string,
    },
  ]);
  expect(zPublicReport.safeParse(sent[0]).success).toBe(true);
});

test('who does not remember the amount leaves it empty', async () => {
  const sent = open();
  await fillAll();
  fireEvent.click(screen.getByTestId('report-back'));
  await screen.findByTestId('report-step-paid');
  type('report-paid', '');
  next();
  next();
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.paid).toBeNull();
});

test('sent again after a failure it keeps its key; changed, it takes a new one', async () => {
  const refused = json(409, {
    error: { code: 'CHANGE_REFUSED', details: { reason: 'alreadySent' } },
  });
  const sent = open([json(500, {}), json(500, {}), refused]);
  await fillAll();
  next();
  await screen.findByText('Sedang ada gangguan. Coba lagi sebentar.');
  next();
  await waitFor(() => expect(sent).toHaveLength(2));
  await waitFor(() => expect(screen.getByTestId('report-next')).toHaveProperty('disabled', false));
  type('report-phone', '0812 4800 9999');
  next();
  // The store has one of theirs already, so there is nothing left to send.
  await screen.findByText('Laporan Anda sudah masuk');
  expect(screen.queryByTestId('report-next')).toBeNull();
  expect(sent[1]!.key).toBe(sent[0]!.key);
  expect(sent[2]!.key).not.toBe(sent[0]!.key);
});
