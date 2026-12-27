// "Terima pembayaran" while another device takes money from the same customer: what is owed follows
// the ledger, is read again as the payment is saved, and one payment over several debts is saved as
// one. The hook behind it is the phone's too.
import { initI18n } from '@bolusi/i18n';
import {
  MoneyRuntimeProvider,
  ReceiveDebtDialog,
  registerMoneyCatalog,
  type MoneyRuntime,
} from '@bolusi/modules/money/desktop';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
});
afterEach(cleanup);

type NamedBalance = Parameters<typeof ReceiveDebtDialog>[0]['balances'][number];

const bon = (id: string, balance: number): NamedBalance => ({
  documentKind: 'sales.sale',
  documentId: id,
  documentLabel: `J-${id}`,
  balance,
  since: 0,
  awaiting: null,
  customer: 'Yakobus Mandowen',
});

/** Two bon on a device whose ledger another device's payments reach through `sync`. */
function store(balances: Record<string, number>) {
  const listeners = new Set<() => void>();
  const run = vi.fn<(name: string, input: unknown) => Promise<unknown>>(() =>
    Promise.resolve({ entryIds: [] }),
  );
  const rows = (name: string, input: { readonly id?: string }): unknown[] => {
    switch (name) {
      case 'openBalances':
        return Object.entries(balances).flatMap(([id, owed]) =>
          owed === 0 ? [] : [bon(id, owed)],
        );
      case 'documentMoney':
        return [{ balance: balances[input.id!], entries: [] }];
      default:
        return [];
    }
  };
  const runtime = {
    query: (name: string, input: { readonly id?: string }) =>
      Promise.resolve({ rows: rows(name, input), nextCursor: null }),
    run,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasPermission: () => false,
    newId: () => 'id',
    openDrawer: () => Promise.resolve(),
    drawerChoice: { subscribe: () => () => undefined, current: () => null },
  } as unknown as MoneyRuntime;
  return {
    runtime,
    run,
    /** Another device's payment; `heard` false: applied, the screen not told yet. */
    sync: (id: string, owed: number, heard = true) => {
      balances[id] = owed;
      if (heard) act(() => listeners.forEach((listener) => listener()));
    },
  };
}

const testId = 'money.desk.receive';
const text = (id: string): string => screen.getByTestId(id).textContent!.replace(/\s/g, '');
const submit = () => screen.getByTestId<HTMLButtonElement>(`${testId}.submit`);

async function open(runtime: MoneyRuntime, balances: readonly NamedBalance[]) {
  const onPaid = vi.fn();
  render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={runtime}>
        <ReceiveDebtDialog balances={balances} onDone={vi.fn()} onPaid={onPaid} onClose={vi.fn()} />
      </MoneyRuntimeProvider>
    </TooltipProvider>,
  );
  await waitFor(() => expect(submit().disabled).toBe(false));
  return onPaid;
}

const TWO = { a: 75_000, b: 75_000 };
const two = [bon('a', 75_000), bon('b', 75_000)];

it.each([
  ['several debts', two, 150_000],
  ['one debt', [bon('a', 75_000)], 75_000],
] as const)(
  'a payment of %s paid elsewhere meanwhile is not taken again',
  async (_, debts, sum) => {
    const s = store({ ...TWO });
    await open(s.runtime, debts);
    expect(text(`${testId}.owed`)).toContain(sum.toLocaleString('id-ID'));
    for (const { documentId } of debts) s.sync(documentId, 0);
    await waitFor(() => expect(text(`${testId}.owed`)).toMatch(/Rp0$/));
    expect(text(`${testId}.changed`)).toContain('sudahlunas');
    expect(submit().disabled).toBe(true);
  },
);

it.each([
  ['several debts', two],
  ['one debt', [bon('a', 75_000)]],
] as const)(
  '%s changed just before saving stops, shows the new amount and asks again',
  async (_, debts) => {
    const s = store({ ...TWO });
    const onPaid = await open(s.runtime, debts);
    s.sync('a', 25_000, false);
    fireEvent.click(submit());
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect(s.run).not.toHaveBeenCalled();

    s.sync('a', 25_000);
    const left = debts.length === 2 ? '100.000' : '25.000';
    await waitFor(() => expect(text(`${testId}.changed`)).toContain(`Rp${left}`));
    fireEvent.click(submit());
    await waitFor(() => expect(onPaid).toHaveBeenCalledTimes(1));
    expect(s.run).toHaveBeenCalledTimes(1);
    const { receipts } = s.run.mock.calls[0]![1] as {
      receipts: { payments: { amount: number }[] }[];
    };
    expect(receipts.map((one) => one.payments[0]!.amount)).toEqual(
      debts.length === 2 ? [25_000, 75_000] : [25_000],
    );
  },
);

it('a payment over several debts is one change, so trying again after a failure pays each once', async () => {
  const s = store({ ...TWO });
  const onPaid = await open(s.runtime, two);
  s.run.mockRejectedValueOnce(new Error('disk'));
  fireEvent.click(submit());
  await waitFor(() => expect(s.run).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(submit().disabled).toBe(false));
  expect(onPaid).not.toHaveBeenCalled();
  fireEvent.click(submit());
  await waitFor(() => expect(onPaid).toHaveBeenCalledTimes(1));
  expect(s.run.mock.calls.map(([name]) => name)).toEqual(['receiveDebts', 'receiveDebts']);
  expect(s.run.mock.calls[1]![1]).toMatchObject({
    receipts: [{ document: { id: 'a' } }, { document: { id: 'b' } }],
  });
});
