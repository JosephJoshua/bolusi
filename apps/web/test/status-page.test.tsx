// The customer's status page over a stubbed server: what a customer sees for a servisan in the
// store, after pickup, and when the link is wrong, ended or the connection drops; and the front page
// that takes a code typed from the slip.
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/customer-page';
import type { PublicRepairStatus } from '@bolusi/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { LookupPage } from '../src/status/LookupPage.js';
import { StatusPage } from '../src/status/StatusPage.js';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

const IN_REPAIR: PublicRepairStatus = {
  store: {
    name: 'Bolusi Cell Sorong',
    address: 'Jl. Basuki Rahmat No. 12',
    phone: '0812-4800-1234',
  },
  ticketNumber: 'K7Q-0042',
  device: 'Samsung Galaxy A14',
  status: 'in_repair',
  steps: [
    { step: 'received', at: Date.UTC(2026, 9, 27, 2) },
    { step: 'in_repair', at: Date.UTC(2026, 9, 27, 5) },
  ],
  estimatedReadyAt: Date.UTC(2026, 9, 30, 2),
  money: { total: 650_000, paid: 100_000 },
  pendingPrices: [
    {
      lineId: '01920000-0000-7000-8000-000000000201',
      description: 'Baterai',
      amount: 250_000,
      customerAnswers: true,
    },
  ],
  repairTypes: [{ item: 'screen', label: null, warrantyDays: 30 }],
  returnedAt: null,
  updatedAt: Date.UTC(2026, 9, 28, 3),
};

/** A server that answers every request with `status` and `body`, counting the requests. */
function serverAnswering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

/** Text without spaces: amounts put "Rp" and the figure apart. */
const squashed = (el: HTMLElement): string => el.textContent!.replace(/\s/g, '');

describe('what the store tells the customer first', () => {
  test('a phone to be asked about says to contact the store, never why', async () => {
    const asked: PublicRepairStatus = {
      ...IN_REPAIR,
      status: 'repaired',
      pendingPrices: [],
      contactFirst: true,
    };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, asked)} />);
    expect(await screen.findByText('Mohon hubungi toko sebelum datang.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/siap diambil|tidak ditemukan/i);
  });

  test('the slip of a phone back for a warranty claim leads to the claim', async () => {
    const claimed: PublicRepairStatus = {
      ...IN_REPAIR,
      status: 'returned',
      returnedAt: Date.UTC(2026, 9, 27, 8),
      claimCode: 'P3QWX8ZK2MNA',
    };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, claimed)} />);
    const line = await screen.findByTestId('status-claim-here');
    expect(line.textContent).toContain('HP ini sedang di toko untuk klaim garansi.');
    expect(line.querySelector('a')!.getAttribute('href')).toBe('/c/P3QWX8ZK2MNA');
    cleanup();
    render(
      <StatusPage
        code="K7M2Q9XA4BRS"
        fetcher={serverAnswering(200, { ...claimed, claimCode: null })}
      />,
    );
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByTestId('status-claim-here')).toBeNull();
  });
});

describe('a servisan in the store', () => {
  test('shows the technician’s note in plain words when the server wrote one', async () => {
    const explanation = 'Layar HP Anda perlu diganti dan sparepartnya sedang dipesan.';
    const waiting: PublicRepairStatus = { ...IN_REPAIR, status: 'waiting_for_parts', explanation };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, waiting)} />);

    expect((await screen.findByTestId('status-explanation')).textContent).toBe(explanation);
    expect(screen.getByText('Penjelasan dari teknisi')).toBeTruthy();
    cleanup();

    // No note, no block: the page reads as before.
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, IN_REPAIR)} />);
    await screen.findByRole('heading', { level: 1, name: 'Sedang diperbaiki' });
    expect(screen.queryByTestId('status-explanation')).toBeNull();
    expect(screen.queryByText('Penjelasan dari teknisi')).toBeNull();
  });

  test('leads with the status, then what is owed, the price waiting for a yes and the history', async () => {
    const server = serverAnswering(200, IN_REPAIR);
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sedang diperbaiki' }),
    ).toBeTruthy();
    expect(server).toHaveBeenCalledWith('/v1/public/status/K7M2Q9XA4BRS', expect.anything());
    expect(screen.getByText('Samsung Galaxy A14')).toBeTruthy();
    expect(screen.getByText('Servisan K7Q-0042')).toBeTruthy();
    expect(screen.getByText(/^Estimasi selesai/)).toBeTruthy();

    const money = squashed(screen.getByTestId('money'));
    expect(money).toContain('TotalRp650.000');
    expect(money).toContain('SudahdibayarRp100.000');
    expect(money).toContain('SisabayarRp550.000');
    expect(squashed(screen.getByTestId('pending-prices'))).toContain('Baterai+Rp250.000');
    // The warranty counts from pickup, so the page says so while the phone is in the store.
    const warranty = screen.getByTestId('warranty').textContent!;
    expect(warranty).toContain('Ganti layar · garansi 30 hari');
    expect(warranty).toContain('Garansi dihitung sejak HP diambil.');

    const history = screen.getByTestId('history').textContent!;
    expect(history.indexOf('Sedang diperbaiki')).toBeLessThan(history.indexOf('Diterima toko'));
  });

  test('chats with the store on WhatsApp with the servisan named, or calls it', async () => {
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, IN_REPAIR)} />);

    const chat = await screen.findByRole('link', { name: 'WhatsApp' });
    const url = new URL(chat.getAttribute('href')!);
    expect(url.origin + url.pathname).toBe('https://wa.me/6281248001234');
    expect(url.searchParams.get('text')).toBe(
      'Halo, saya ingin menanyakan servisan K7Q-0042 (Samsung Galaxy A14).',
    );
    expect(chat.getAttribute('rel')).toContain('noopener');
    expect(screen.getByRole('link', { name: 'Telepon' }).getAttribute('href')).toBe(
      'tel:+6281248001234',
    );
  });

  test('ready to collect says what to bring, the amount left included, and only the slip once paid', async () => {
    const ready = {
      ...IN_REPAIR,
      status: 'repaired',
      steps: [...IN_REPAIR.steps, { step: 'repaired', at: Date.UTC(2026, 9, 28, 2) }],
      pendingPrices: [],
    } satisfies PublicRepairStatus;
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, ready)} />);
    await screen.findByRole('heading', { level: 1, name: 'Siap diambil' });
    expect(squashed(screen.getByTestId('status-card'))).toContain(
      'BawanotadanRp550.000saatmengambilHP.',
    );
    cleanup();

    const paid = { ...ready, money: { total: 650_000, paid: 650_000 } };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, paid)} />);
    expect(await screen.findByText('Bawa nota saat mengambil HP.')).toBeTruthy();
  });

  test('loads again on Muat ulang', async () => {
    const server = serverAnswering(200, IN_REPAIR);
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Muat ulang' }));

    await waitFor(() => expect(server).toHaveBeenCalledTimes(2));
  });

  test('a reload without signal keeps the status and the store’s contact on the page', async () => {
    const server = serverAnswering(200, IN_REPAIR);
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);
    const reload = await screen.findByRole('button', { name: 'Muat ulang' });
    server.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(reload);

    expect(await screen.findByText(/internet/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Sedang diperbaiki' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Telepon' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
    await waitFor(() => expect(screen.queryByText(/internet/)).toBeNull());
  });

  test('without a store phone there is nothing to contact, so no bar', async () => {
    const status = { ...IN_REPAIR, store: { ...IN_REPAIR.store, phone: '' } };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Telepon' })).toBeNull();
  });
});

describe('a price change waiting for the customer', () => {
  const LINE = '01920000-0000-7000-8000-000000000201';
  const AGREED: PublicRepairStatus = {
    ...IN_REPAIR,
    money: { total: 900_000, paid: 100_000 },
    pendingPrices: [],
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  /** A server that shows `shown`, then answers the POST with `answer`. */
  function serverWith(answer: { status: number; body: unknown }, shown: unknown = IN_REPAIR) {
    return vi.fn<typeof fetch>((_url, init) =>
      Promise.resolve(
        init?.method === 'POST' ? json(answer.status, answer.body) : json(200, shown),
      ),
    );
  }
  const posted = (server: ReturnType<typeof serverWith>) =>
    server.mock.calls.filter(([, init]) => init?.method === 'POST');

  test('agreeing shows the new total, asks once more, then sends it and shows the new bill', async () => {
    const server = serverWith({ status: 200, body: AGREED });
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    const pending = await screen.findByTestId('pending-prices');
    expect(squashed(pending)).toContain('Baterai+Rp250.000');
    expect(squashed(pending)).toContain('TotalbaruRp900.000');
    // Nothing waits on the store alone here.
    expect(screen.queryByTestId('store-prices')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Setuju' }));
    // Nothing is sent before the customer confirms.
    expect(posted(server)).toEqual([]);
    expect(screen.getByText('Setujui biaya tambahan Rp 250.000?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ya, setuju' }));

    expect(
      await screen.findByText('Terima kasih. Perbaikan dilanjutkan dengan harga baru.'),
    ).toBeTruthy();
    expect(server).toHaveBeenCalledWith(
      `/v1/public/status/K7M2Q9XA4BRS/prices/${LINE}`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ answer: 'agree' }) }),
    );
    expect(screen.queryByTestId('pending-prices')).toBeNull();
    expect(squashed(screen.getByTestId('money'))).toContain('TotalRp900.000');
  });

  test('of a few prices the customer picks one, asked once more, or none of them', async () => {
    const OTHER = '0191e000-0000-7000-8000-0000000000aa';
    const offered = {
      ...IN_REPAIR,
      pendingPrices: [
        { ...IN_REPAIR.pendingPrices[0]!, description: 'Layar (Original)', choice: 'c1' },
        {
          lineId: OTHER,
          description: 'Layar (KW)',
          amount: 100_000,
          customerAnswers: true,
          choice: 'c1',
        },
      ],
    };
    const server = serverWith({ status: 200, body: IN_REPAIR }, offered);
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);
    await screen.findByTestId('pick-price');
    expect(screen.queryByTestId('pending-prices')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pilih Layar (KW)' }));
    expect(posted(server)).toEqual([]);
    expect(screen.getByText('Pilih Layar (KW), Rp 100.000?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tolak semua' }));
    expect(screen.getByText('Tolak semua pilihan ini?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pilih Layar (KW)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ya, pilih ini' }));
    await waitFor(() =>
      expect(server).toHaveBeenCalledWith(
        `/v1/public/status/K7M2Q9XA4BRS/prices/${OTHER}`,
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ answer: 'agree' }) }),
      ),
    );
  });

  test('declining says the store will get in touch; Kembali takes the question back', async () => {
    const server = serverWith({ status: 200, body: { ...IN_REPAIR, pendingPrices: [] } });
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Tidak setuju' }));
    expect(screen.getByText('Tolak biaya tambahan Rp 250.000?')).toBeTruthy();
    expect(
      screen.getByText('Toko akan menghubungi Anda tentang kelanjutan servisan.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    expect(screen.getByRole('button', { name: 'Setuju' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tidak setuju' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ya, tolak' }));
    expect(
      await screen.findByText(
        'Terima kasih. Toko akan menghubungi Anda tentang kelanjutan servisan.',
      ),
    ).toBeTruthy();
    expect(server).toHaveBeenCalledWith(
      `/v1/public/status/K7M2Q9XA4BRS/prices/${LINE}`,
      expect.objectContaining({ body: JSON.stringify({ answer: 'decline' }) }),
    );
  });

  test('one answered already says so and shows the page as it stands', async () => {
    const server = serverWith({ status: 409, body: { error: { code: 'CHANGE_REFUSED' } } });
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Setuju' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ya, setuju' }));
    expect(await screen.findByText('Perubahan harga ini sudah dijawab.')).toBeTruthy();
    // The page read again after the refusal.
    expect(server.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(2);
  });

  test('a lost connection says so beside the buttons and keeps the question open', async () => {
    const server = vi.fn<typeof fetch>((_url, init) =>
      init?.method === 'POST'
        ? Promise.reject(new TypeError('offline'))
        : Promise.resolve(json(200, IN_REPAIR)),
    );
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Setuju' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ya, setuju' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Jawaban gagal dikirim. Periksa internet Anda, lalu coba lagi.');
    expect(screen.getByRole('group').contains(alert)).toBe(true);
    expect(screen.getByRole('button', { name: 'Ya, setuju' })).toBeTruthy();
  });

  test('a change only the store settles stands apart, with no buttons', async () => {
    const server = serverAnswering(200, {
      ...IN_REPAIR,
      pendingPrices: [{ ...IN_REPAIR.pendingPrices[0]!, amount: -50_000, customerAnswers: false }],
    });
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    const store = await screen.findByTestId('store-prices');
    expect(squashed(store)).toContain('Baterai−Rp50.000');
    expect(screen.queryByTestId('pending-prices')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Setuju' })).toBeNull();
  });
});

describe('after pickup', () => {
  test('shows the pickup date and the warranty end, and what was paid back', async () => {
    const pickedUp = Date.UTC(2026, 9, 29, 3);
    const status: PublicRepairStatus = {
      ...IN_REPAIR,
      status: 'returned',
      steps: [
        ...IN_REPAIR.steps,
        { step: 'repaired', at: pickedUp - 1 },
        { step: 'returned', at: pickedUp },
      ],
      money: { total: 650_000, paid: 700_000 },
      pendingPrices: [],
      returnedAt: pickedUp,
    };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Sudah diambil' })).toBeTruthy();
    expect(screen.getByText(/^Diambil /)).toBeTruthy();
    expect(squashed(screen.getByTestId('money'))).toContain('DikembalikankeAndaRp50.000');
    expect(screen.queryByTestId('pending-prices')).toBeNull();
    // Once home, the line names the end date, and the "from pickup" note is gone.
    const warranty = screen.getByTestId('warranty').textContent!;
    expect(warranty).toMatch(/Ganti layar · garansi sampai 28\sNov\s2026/);
    expect(warranty).not.toContain('sejak HP diambil');
  });
});

test('paid in full says so, not Rp 0', async () => {
  const status = { ...IN_REPAIR, money: { total: 650_000, paid: 650_000 } };
  render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);

  expect(squashed(await screen.findByTestId('money'))).toContain('SisabayarLunas');
});

describe('a cancelled servisan', () => {
  test('charges only the cancel fee, and says the phone can be picked up', async () => {
    const status: PublicRepairStatus = {
      ...IN_REPAIR,
      status: 'cancelled',
      steps: [...IN_REPAIR.steps, { step: 'cancelled', at: Date.UTC(2026, 9, 28, 1) }],
      money: { total: 50_000, paid: 100_000 },
      pendingPrices: [],
    };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Dibatalkan' })).toBeTruthy();
    expect(screen.getByText('HP bisa diambil di toko. Bawa nota.')).toBeTruthy();
    const money = squashed(screen.getByTestId('money'));
    expect(money).toContain('BiayapembatalanRp50.000');
    expect(money).toContain('DikembalikankeAndaRp50.000');
  });
});

describe('when there is nothing to show', () => {
  test('an unknown code says to check the slip', async () => {
    render(
      <StatusPage
        code="K7M2Q9XA4BRT"
        fetcher={serverAnswering(404, { error: { code: 'NOT_FOUND', message: 'not found' } })}
      />,
    );

    expect(await screen.findByText('Servisan tidak ditemukan')).toBeTruthy();
  });

  test('a code not on the server yet can be tried again without typing it', async () => {
    const server = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 404 }))
      .mockResolvedValue(new Response(JSON.stringify(IN_REPAIR), { status: 200 }));
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Coba lagi' }));
    await screen.findByRole('heading', { level: 1, name: 'Sedang diperbaiki' });
  });

  test('an ended link says so, and nothing about a warranty the phone may never have had', async () => {
    render(
      <StatusPage
        code="K7M2Q9XA4BRS"
        fetcher={serverAnswering(404, {
          error: { code: 'NOT_FOUND', message: 'not found', details: { reason: 'ended' } },
        })}
      />,
    );

    expect(await screen.findByText('Masa cek status sudah selesai')).toBeTruthy();
    expect(screen.queryByText(/garansi/i)).toBeNull();
  });

  test('no connection offers to try again, and trying again shows the servisan', async () => {
    const server = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(new Response(JSON.stringify(IN_REPAIR), { status: 200 }));
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Coba lagi' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sedang diperbaiki' }),
    ).toBeTruthy();
  });

  test('a server fault or an answer the page cannot read also offers to try again', async () => {
    for (const server of [serverAnswering(500, {}), serverAnswering(200, { hello: 'world' })]) {
      render(<StatusPage code="K7M2Q9XA4BRS" fetcher={server} />);
      expect(await screen.findByRole('button', { name: 'Coba lagi' })).toBeTruthy();
      expect(screen.getByText('Sedang ada gangguan. Coba lagi sebentar.')).toBeTruthy();
      cleanup();
    }
  });
});

describe('the front page', () => {
  test('opens the page of a code typed from the slip, the forgiving way', () => {
    const onOpen = vi.fn();
    render(<LookupPage onOpen={onOpen} />);

    fireEvent.change(screen.getByLabelText('Kode di nota'), {
      target: { value: ' k7m2-q9xa-4brs ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cek' }));

    expect(onOpen).toHaveBeenCalledWith('/c/K7M2Q9XA4BRS');
  });

  test('takes the whole address printed under the QR code too', () => {
    const onOpen = vi.fn();
    render(<LookupPage onOpen={onOpen} />);

    fireEvent.change(screen.getByLabelText('Kode di nota'), {
      target: { value: 'bolusi.id/c/K7M2Q9XA4BRS' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cek' }));

    expect(onOpen).toHaveBeenCalledWith('/c/K7M2Q9XA4BRS');
  });

  test('says what a code looks like when it cannot be one', () => {
    const onOpen = vi.fn();
    render(<LookupPage onOpen={onOpen} />);

    fireEvent.change(screen.getByLabelText('Kode di nota'), { target: { value: 'K7Q-0042' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cek' }));

    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByText('Kode harus 12 huruf dan angka. Cek lagi.')).toBeTruthy();
  });
});

test('a phone the store let go of or lost asks for no money; the customer contacts the store', async () => {
  for (const [step, heading] of [
    ['lost', 'HP hilang'],
    ['released', 'Tidak diambil'],
  ] as const) {
    const status: PublicRepairStatus = {
      ...IN_REPAIR,
      status: step,
      steps: [...IN_REPAIR.steps, { step, at: Date.UTC(2026, 9, 28, 1) }],
      pendingPrices: [],
    };
    render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
    expect(screen.queryByTestId('money')).toBeNull();
    cleanup();
  }
});

test('says why a phone could not be repaired, and reads well from a server that does not', async () => {
  const status: PublicRepairStatus = {
    ...IN_REPAIR,
    status: 'unrepairable',
    unrepairableReason: 'board',
    pendingPrices: [],
  };
  render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);
  await screen.findByRole('heading', { level: 1, name: 'Tidak bisa diperbaiki' });
  expect(screen.getByText(/^Alasan: /)).toBeTruthy();
  cleanup();

  // JSON leaves the undefined field out, as an older server does.
  const older = { ...status, unrepairableReason: undefined };
  render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, older)} />);
  await screen.findByRole('heading', { level: 1, name: 'Tidak bisa diperbaiki' });
  expect(screen.queryByText(/^Alasan: /)).toBeNull();
});

test('two rises show one total for agreeing to both', async () => {
  const [first] = IN_REPAIR.pendingPrices;
  const second = {
    ...first!,
    lineId: '01920000-0000-7000-8000-000000000202',
    description: 'Konektor',
    amount: 100_000,
  };
  const status = { ...IN_REPAIR, pendingPrices: [first!, second] };
  render(<StatusPage code="K7M2Q9XA4BRS" fetcher={serverAnswering(200, status)} />);

  const pending = squashed(await screen.findByTestId('pending-prices'));
  expect(pending).toContain('TotaljikasemuadisetujuiRp1.000.000');
  expect(pending).not.toContain('Totalbaru');
});
