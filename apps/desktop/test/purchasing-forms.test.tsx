// Belanja's PC dialogs over a store that answers only what each asks, for what a real save can meet:
// a second step refused, a drawer that holds too little.
import { initI18n } from '@bolusi/i18n';
import idPurchasingCatalog from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasingCatalog from '@bolusi/modules/purchasing/i18n/en.json';
import {
  PayDialog,
  PurchasingRuntimeProvider,
  SupplierDialog,
  registerPurchasingCatalog,
  type PurchasingRuntime,
} from '@bolusi/modules/purchasing/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps, ReactNode } from 'react';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idPurchasingCatalog, en: enPurchasingCatalog });
});
afterEach(cleanup);

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);

function open(
  dialog: ReactNode,
  run: (name: string) => Promise<unknown>,
  rows: Readonly<Record<string, readonly unknown[]>> = {},
) {
  const calls = vi.fn((name: string, input: unknown) => {
    void input;
    return run(name);
  });
  const runtime = {
    userId: 'u',
    run: calls,
    query: (name: string) => Promise.resolve({ rows: rows[name] ?? [], nextCursor: null }),
    subscribe: () => () => undefined,
    hasPermission: () => true,
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => 'new',
  } as unknown as PurchasingRuntime;
  render(
    <TooltipProvider>
      <PurchasingRuntimeProvider runtime={runtime}>{dialog}</PurchasingRuntimeProvider>
    </TooltipProvider>,
  );
  return calls;
}

it('a new supplier whose warranty days failed to save is not added again', async () => {
  let failed = false;
  const onDone = vi.fn();
  const calls = open(<SupplierDialog onClose={() => undefined} onDone={onDone} />, (name) => {
    if (name === 'setSupplierWarranty' && !failed) {
      failed = true;
      return Promise.reject(new Error('busy'));
    }
    return Promise.resolve({ supplierId: 'new-supplier' });
  });
  const type = (field: string, value: string) =>
    fireEvent.change(byTestId(`purchasing.desk.supplierForm.${field}`), { target: { value } });
  type('name', 'CV Sinar Sorong');
  type('warranty', '30');
  fireEvent.click(byTestId('purchasing.desk.supplierForm.submit'));
  await waitFor(() => expect(failed).toBe(true));
  type('phone', '081234567890');
  fireEvent.click(byTestId('purchasing.desk.supplierForm.submit'));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(calls.mock.calls.map(([name]) => name)).toEqual([
    'addSupplier',
    'setSupplierWarranty',
    'editSupplier',
    'setSupplierWarranty',
  ]);
});

it('"Dibayar dari" stays where it was when the amount outgrows the drawer, and says so', async () => {
  const source = (name: string, kind: string, balance: number | null) => ({
    source: name,
    kind,
    name: null,
    balance,
  });
  const bill = { id: 'b', supplierId: 's', supplierName: 'Sumber Jaya', billNumber: 'TG-A-0001' };
  open(
    <PayDialog
      bill={{ ...bill, balance: 100_000 } as ComponentProps<typeof PayDialog>['bill']}
      onClose={() => undefined}
      onDone={() => undefined}
    />,
    () => Promise.resolve({}),
    { paymentSources: [source('cash', 'cash', 200_000), source('owner', 'owner', null)] },
  );
  const checked = async () =>
    (await screen.findAllByRole('radio')).map((radio) => radio.getAttribute('aria-checked'));
  await waitFor(async () => expect(await checked()).toEqual(['true', 'false']));
  fireEvent.change(byTestId('purchasing.desk.pay.amount'), { target: { value: '300000' } });
  expect(await checked()).toEqual(['true', 'false']);
  expect(byTestId('purchasing.desk.pay.short').textContent).toContain('200.000');
  expect(byTestId('purchasing.desk.pay.submit')).toHaveProperty('disabled', true);
});
