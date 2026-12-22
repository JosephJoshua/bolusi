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
  sent: Readonly<Record<string, string>> = {},
) {
  const run = vi.fn(() => Promise.resolve({ transferId: FIRST }));
  const onOpenTransfer = vi.fn();
  const runtime = {
    subscribe: () => () => undefined,
    hasPermission: () => true,
    otherStores: () => Promise.resolve([{ id: 'there', name: 'Toko Manokwari' }]),
    query: (name: string, input: { transferId?: string; itemId?: string }) =>
      Promise.resolve({
        rows:
          name === 'getItem'
            ? [{ id: input.itemId, name: `Barang ${input.itemId!}`, onHand: 2 }]
            : sent[input.transferId!] === undefined
              ? []
              : [
                  {
                    id: input.transferId,
                    transferNumber: 'TR-K7Q-0004',
                    toStoreId: 'there',
                    stage: sent[input.transferId!],
                    lines: [{ itemId: 'a', name: 'Barang a', sent: 2 }],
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
        />
      </InventoryRuntimeProvider>
    </TooltipProvider>,
  );
  return { run, onOpenTransfer };
}

const id = 'inventory.desk.aiTransfer';
const text = async () => (await screen.findByTestId(id)).textContent;
const primary = () => screen.queryByTestId(`${id}.primary`);

describe('goods for another store filled in by Tanya AI', () => {
  it('are sent under the answer, less what the person took off', async () => {
    const { run } = show();
    expect(await text()).toContain('belum dikirim');
    expect(await text()).toContain('5 × Barang b (lebih 3 dari stok)');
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
    const { onOpenTransfer } = show({ corrected: true }, { [FIRST]: 'sent' });
    expect(await text()).toContain('Dalam perjalanan');
    expect(primary()).toBeNull();
    fireEvent.click(screen.getByTestId(`${id}.open`));
    expect(onOpenTransfer).toHaveBeenCalledWith(FIRST);
  });

  it('that correct a transfer already sent wait until it is cancelled', async () => {
    show({ replaces: [SECOND] }, { [SECOND]: 'sent' });
    expect(await text()).toContain('TR-K7Q-0004, sudah dikirim');
    expect(primary()).toBeNull();
    cleanup();
    show({ replaces: [SECOND] }, { [SECOND]: 'cancelled' });
    expect(await text()).toContain('belum dikirim');
    expect(primary()).not.toBeNull();
  });

  it('are not sent from another store, nor once corrected', async () => {
    show({ elsewhere: true });
    expect(await text()).toContain('Kirim dari perangkat toko itu');
    expect(primary()).toBeNull();
    cleanup();
    show({ corrected: true });
    expect(await text()).toContain('Sudah diganti');
    expect(primary()).toBeNull();
  });
});
