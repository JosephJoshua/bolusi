// A tapped notification can open a record before it has reached this device: its pane says so, and
// fills in by itself as the record lands.
import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { MoneyRuntimeProvider, type MoneyRuntime } from '@bolusi/modules/money/desktop';
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import {
  BookingsPage,
  registerRepairCatalog,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/desktop';
import {
  QuotesPage,
  registerSalesCatalog,
  SalesRuntimeProvider,
  type SalesRuntime,
} from '@bolusi/modules/sales/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

const NOW = Date.UTC(2026, 6, 24, 3);
const QUOTE_ID = '019809aa-0000-7000-8000-000000000001';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
});
afterEach(cleanup);

it('a tapped order says it is not here yet, then shows once it lands', async () => {
  const listeners = new Set<() => void>();
  let landed = false;
  const quote = {
    id: QUOTE_ID,
    quoteNumber: 'PN-0007',
    customerId: 'c-1',
    customerName: 'Marten',
    customerPhone: null,
    origin: 'link',
    total: 50_000,
    pieces: 1,
    validUntil: NOW + 86_400_000,
    writtenAt: NOW,
    writtenByName: null,
    agreedAt: null,
    cancelledAt: null,
    saleId: null,
    saleNumber: null,
    status: 'active',
    categoryId: 'umum',
    lines: [],
    discount: 0,
    discountReason: null,
    pakets: [],
    note: null,
    delivery: null,
    cancelReason: null,
  };
  const runtime = {
    query: (name: string) =>
      Promise.resolve({ rows: name === 'quote' && landed ? [quote] : [], nextCursor: null }),
    run: () => Promise.reject(new DomainError('PERMISSION_DENIED')),
    hasPermission: () => true,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as SalesRuntime;
  const money = {
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    hasPermission: () => true,
    subscribe: () => () => undefined,
  } as unknown as MoneyRuntime;
  render(
    <TooltipProvider>
      <SalesRuntimeProvider runtime={runtime}>
        <MoneyRuntimeProvider runtime={money}>
          <QuotesPage place={{ title: 'Pesanan', trail: [] }} now={() => NOW} quoteId={QUOTE_ID} />
        </MoneyRuntimeProvider>
      </SalesRuntimeProvider>
    </TooltipProvider>,
  );
  expect((await screen.findByTestId('query.notYetHere')).textContent).toContain(
    'Data ini belum ada di perangkat ini.',
  );
  landed = true;
  act(() => listeners.forEach((listener) => listener()));
  expect((await screen.findByTestId('sales.desk.quotes.quote.facts')).textContent).toContain(
    'Marten',
  );
  expect(screen.queryByTestId('query.notYetHere')).toBeNull();
});

it('a tapped booking says it is not here yet', async () => {
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={demoRepairRuntime()}>
        <BookingsPage
          trail={[]}
          now={() => Date.now()}
          bookingId={QUOTE_ID}
          onOpenTicket={() => undefined}
        />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
  expect((await screen.findByTestId('query.notYetHere')).textContent).toContain(
    'akan muncul setelah disinkronkan',
  );
});
