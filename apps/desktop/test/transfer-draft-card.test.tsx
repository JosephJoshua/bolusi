// The card goods for another store Tanya AI filled in stand on in the chat (inventory
// TransferDraftCard): sent with Kiriman's own command, under the answer's id, only once.
// @vitest-environment jsdom
import { initI18n } from '@bolusi/i18n';
import {
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  TransferDraftCard,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/desktop';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json' with { type: 'json' };
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json' with { type: 'json' };
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FIRST = '01920000-0000-7000-8000-0000000e0001';
const SECOND = '01920000-0000-7000-8000-0000000e0002';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
});
afterEach(cleanup);

function show(
  draft: Partial<Parameters<typeof TransferDraftCard>[0]['draft']> = {},
  sent: Readonly<Record<string, 'sent' | 'done' | 'cancelled'>> = {},
  requested: Readonly<Record<string, number>> | null = null,
) {
  const run = vi.fn(() => Promise.resolve({ transferId: FIRST }));
  const onOpenTransfer = vi.fn();
  const onOpenRequest = vi.fn();
  const runtime = {
    subscribe: () => () => undefined,
    hasPermission: () => true,
    otherStores: () => Promise.resolve([{ id: 'there', name: 'Toko Manokwari' }]),
    query: (name: string, input: { transferId?: string; itemId?: string }) =>
      Promise.resolve({
        rows:
          name === 'listStockRequests' || name === 'getStockRequest'
            ? requested === null
              ? []
              : [
                  {
                    id: 'request',
                    direction: 'in',
                    storeId: 'there',
                    closedAs: null,
                    createdAt: Date.UTC(2026, 10, 30),
                    lines: Object.entries(requested).map(([itemId, qty]) => ({ itemId, qty })),
                  },
                ]
            : name === 'getItem'
              ? [{ id: input.itemId, name: `Barang ${input.itemId!}`, onHand: 2 }]
              : sent[input.transferId!] === undefined
                ? []
                : [
                    {
                      id: input.transferId,
                      transferNumber: 'TR-K7Q-0004',
                      toStoreId: 'there',
                      stage: sent[input.transferId!],
                      can: { cancel: sent[input.transferId!] === 'sent' },
                      lines: [
                        {
                          itemId: 'a',
                          name: 'Barang a',
                          sent: 2,
                          arrived: sent[input.transferId!] === 'done' ? 2 : 0,
                          back: sent[input.transferId!] === 'cancelled' ? 2 : 0,
                          arrivedLate: 0,
                          broken: 0,
                          damaged: 0,
                          lost: 0,
                          found: 0,
                        },
                      ],
                    },
                  ],
      }),
    run,
  } as unknown as InventoryRuntime;
  render(
    <TooltipProvider>
      <InventoryRuntimeProvider runtime={runtime}>
        <TransferDraftCard
          draft={{
            toStoreId: 'there',
            toStoreName: 'Toko Manokwari',
            lines: [
              { itemId: 'a', name: 'A', qty: 2 },
              { itemId: 'b', name: 'B', qty: 5 },
            ],
            unmatched: [],
            turnId: FIRST,
            store: { id: 'here', name: 'Toko Sorong Kota' },
            ...draft,
          }}
          onOpenTransfer={onOpenTransfer}
          onOpenRequest={onOpenRequest}
        />
      </InventoryRuntimeProvider>
    </TooltipProvider>,
  );
  return { run, onOpenTransfer, onOpenRequest };
}

const id = 'inventory.desk.aiTransfer';
const text = async () => (await screen.findByTestId(id)).textContent;
const primary = () => screen.queryByTestId(`${id}.primary`);

describe('goods for another store filled in by Tanya AI', () => {
  it('are sent under the answer, less what the person took off', async () => {
    const { run } = show();
    expect(await text()).toContain('belum dikirim');
    expect(await text()).toContain('Stok di sini hanya 2');
    fireEvent.click(screen.getByTestId(`${id}.edit`));
    fireEvent.click(screen.getByTestId(`${id}.line.b.remove`));
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith(
      'sendTransfer',
      { toStoreId: 'there', note: null, lines: [{ itemId: 'a', qty: 2 }], transferId: FIRST },
      { aiTurnId: FIRST },
    );
    // Never pressable again while the transfer is read back.
    fireEvent.click(primary()!);
    expect(run).toHaveBeenCalledOnce();
  });

  it('once sent say so, and open the transfer', async () => {
    const { onOpenTransfer } = show({ corrected: 'corrected' }, { [FIRST]: 'sent' });
    expect(await text()).toContain('Sudah dikirim');
    expect(primary()).toBeNull();
    fireEvent.click(screen.getByTestId(`${id}.open`));
    expect(onOpenTransfer).toHaveBeenCalledWith(FIRST);
  });

  it('that correct a transfer already sent wait until it is cancelled', async () => {
    show({ replaces: [SECOND] }, { [SECOND]: 'sent' });
    expect(await text()).toContain('TR-K7Q-0004, sudah dikirim');
    expect(primary()).toBeNull();
    cleanup();
    // One that arrived cannot be cancelled any more.
    show({ replaces: [SECOND] }, { [SECOND]: 'done' });
    expect(await text()).toContain('TR-K7Q-0004, sudah diterima');
    expect(primary()).toBeNull();
    cleanup();
    const { run } = show({ replaces: [SECOND] }, { [SECOND]: 'cancelled' });
    expect(await text()).toContain('belum dikirim');
    fireEvent.click(primary()!);
    // More than the stock here is asked about once.
    expect(run).not.toHaveBeenCalled();
    expect(await text()).toMatch(/Benar kirim 5\?/);
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith(
      'sendTransfer',
      expect.objectContaining({ replaces: [SECOND] }),
      { aiTurnId: FIRST },
    );
  });

  it('answer the request of that store when they are within it, and say so when they are not', async () => {
    const { run } = show({}, {}, { a: 2, b: 5 });
    expect(await text()).toMatch(/Permintaan\sToko\sManokwari,\s30\sNov/);
    fireEvent.click(primary()!);
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith(
      'sendTransfer',
      expect.objectContaining({ requestId: 'request' }),
      { aiTurnId: FIRST },
    );
    cleanup();
    const more = show({}, {}, { a: 1 });
    expect(await text()).toContain('Toko Manokwari sudah meminta');
    // Its request leads; sending apart from it is still theirs to do.
    fireEvent.click(primary()!);
    expect(more.onOpenRequest).toHaveBeenCalledWith('request');
    fireEvent.click(screen.getByTestId('inventory.desk.aiTransfer.send'));
    fireEvent.click(screen.getByTestId('inventory.desk.aiTransfer.send'));
    await waitFor(() => expect(more.run).toHaveBeenCalledOnce());
    expect(more.run).toHaveBeenCalledWith(
      'sendTransfer',
      expect.not.objectContaining({ requestId: expect.anything() }),
      { aiTurnId: FIRST },
    );
  });

  it('are not sent from another store, nor once corrected', async () => {
    show({ elsewhere: true });
    expect(await text()).toContain('Kirim dari perangkat toko itu');
    expect(primary()).toBeNull();
    cleanup();
    show({ corrected: 'corrected' });
    expect(await text()).toContain('Sudah diganti');
    expect(primary()).toBeNull();
  });
});
