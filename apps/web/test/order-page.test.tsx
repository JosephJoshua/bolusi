// The reseller's order page over a stubbed server: goods at their prices, sold-out goods that
// cannot be taken, an order that asks pickup or delivery before it goes, and the number it gets.
import { initI18n } from '@bolusi/i18n';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import { registerSalesCatalog } from '@bolusi/modules/sales/order-page-view';
import type { PublicOrderPage } from '@bolusi/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { OrderPage as OrderPageType } from '../src/order/OrderPage.js';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

// The page translates as it loads, as the app does after it set the language.
let OrderPage: typeof OrderPageType;
beforeAll(async () => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
  ({ OrderPage } = await import('../src/order/OrderPage.js'));
});

beforeEach(() => {
  // jsdom draws nothing, so it has nothing to scroll.
  Element.prototype.scrollIntoView = () => undefined;
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
  window.localStorage.clear();
});
afterEach(cleanup);

const PAGE: PublicOrderPage = {
  store: { name: 'Gudang Jakarta', address: '', phone: '0812-4800-1234' },
  customerName: 'Konter Maju Jaya',
  items: [
    {
      id: '01920000-0000-7000-8000-000000000301',
      name: 'Baterai Oppo A5s',
      group: 'Baterai',
      price: 120_000,
      available: true,
    },
    {
      id: '01920000-0000-7000-8000-000000000302',
      name: 'LCD Vivo Y12 OEM',
      group: 'LCD',
      price: 240_000,
      available: false,
    },
  ],
  quotes: [],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('an order asks pickup or delivery first, then goes with the total the reseller saw', async () => {
  const posted: unknown[] = [];
  const server = vi.fn<typeof fetch>((_url, init) => {
    if (init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)));
      return Promise.resolve(json(200, { page: PAGE, number: 'P-SYS-0001' }));
    }
    return Promise.resolve(json(200, PAGE));
  });
  render(<OrderPage code="K7M2Q9XA4BRS" fetcher={server} />);

  const rows = await screen.findAllByTestId('goods-row');
  expect(rows).toHaveLength(2);
  // Sold out: no + to take it.
  expect(screen.getAllByTestId('goods-add')).toHaveLength(1);
  fireEvent.click(screen.getByTestId('goods-add'));
  fireEvent.click(screen.getByTestId('cart-open'));

  fireEvent.click(await screen.findByTestId('order-send'));
  expect((await screen.findByRole('alert')).textContent).toBe('Pilih dulu: diambil atau dikirim.');
  expect(posted).toHaveLength(0);

  fireEvent.click(screen.getByText('Saya ambil di toko'));
  fireEvent.click(screen.getByTestId('order-send'));
  await waitFor(() => expect(screen.getByTestId('order-sent')).toBeTruthy());
  expect(screen.getByText('P-SYS-0001')).toBeTruthy();
  expect(posted).toEqual([
    {
      lines: [{ itemId: '01920000-0000-7000-8000-000000000301', qty: 1 }],
      delivery: 'pickup',
      note: null,
      total: 120_000,
      key: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
    },
  ]);
});

test('an order whose answer never arrived is sent again under the same key', async () => {
  const keys: string[] = [];
  const server = vi.fn<typeof fetch>((_url, init) => {
    if (init?.method !== 'POST') return Promise.resolve(json(200, PAGE));
    keys.push((JSON.parse(String(init.body)) as { key: string }).key);
    return keys.length === 1
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(json(200, { page: PAGE, number: 'P-SYS-0001' }));
  });
  render(<OrderPage code="K7M2Q9XA4BRS" fetcher={server} />);
  fireEvent.click(await screen.findByTestId('goods-add'));
  fireEvent.click(screen.getByTestId('cart-open'));
  fireEvent.click(await screen.findByText('Saya ambil di toko'));
  fireEvent.click(screen.getByTestId('order-send'));
  await waitFor(() => expect(keys).toHaveLength(1));
  await waitFor(() =>
    expect(screen.getByTestId('order-send').hasAttribute('disabled')).toBe(false),
  );
  fireEvent.click(screen.getByTestId('order-send'));
  await waitFor(() => expect(screen.getByTestId('order-sent')).toBeTruthy());
  expect(keys[1]).toBe(keys[0]);
});

test('a link no longer working says so', async () => {
  render(
    <OrderPage
      code="K7M2Q9XA4BRS"
      fetcher={vi.fn<typeof fetch>(() => Promise.resolve(json(404, {})))}
    />,
  );
  expect((await screen.findAllByText(/link/i)).length).toBeGreaterThan(0);
  expect(screen.queryByTestId('goods')).toBeNull();
});
