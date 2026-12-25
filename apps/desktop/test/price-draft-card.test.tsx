// The card new prices Tanya AI filled in stand on in the chat (screen-kit PriceChangeCard): saved
// with the price list's own command, and only while every old price still stands.
// @vitest-environment jsdom
import { initI18n } from '@bolusi/i18n';
import {
  RepairPricesCard,
  RepairRuntimeProvider,
  registerRepairCatalog,
  type RepairRuntime,
} from '@bolusi/modules/repair/desktop';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A14 = { brand: 'Samsung', model: 'Galaxy A14' };
const A57 = { brand: 'Oppo', model: 'A57' };

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

interface Listed {
  readonly id: string;
  readonly models: readonly (typeof A14)[];
  readonly listAmount: number;
  readonly amount?: number;
  readonly grade?: string;
}

function show(
  list: readonly Listed[],
  draft: Partial<Parameters<typeof RepairPricesCard>[0]['draft']> = {},
  permissions: readonly string[] = ['repair.manage_prices', 'repair.set_store_prices'],
) {
  const run = vi.fn(() => Promise.resolve({}));
  const runtime = {
    subscribe: () => () => undefined,
    newId: () => 'own',
    hasPermission: (id: string) => permissions.includes(id),
    searchWords: { subscribe: () => () => undefined, words: () => Promise.resolve([]) },
    query: () =>
      Promise.resolve({
        rows: list.map((row) => ({
          repairType: 'battery',
          grade: null,
          storeAmount: row.amount ?? null,
          amount: row.listAmount,
          ...row,
        })),
      }),
    run,
  } as unknown as RepairRuntime;
  const row = { typeId: 'battery', gradeId: null, name: 'Ganti baterai' };
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <RepairPricesCard
          draft={{
            of: 'business',
            rows: [
              { ...row, priceId: 'p-1', models: [A14], beforeRp: 150_000, afterRp: 170_000 },
              { ...row, priceId: null, models: [A57], beforeRp: null, afterRp: 160_000 },
            ],
            apart: [],
            turnId: 'turn',
            store: { id: 'here', name: 'Toko Sorong Kota' },
            ...draft,
          }}
        />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
  return { run };
}

const text = async () => (await screen.findByTestId('repair.desk.aiPrices')).textContent;
const primary = () => screen.queryByTestId('repair.desk.aiPrices.primary');
const listed = { id: 'p-1', models: [A14], listAmount: 150_000 };

describe('prices filled in by Tanya AI', () => {
  it('saves the changed price and the new one together', async () => {
    const { run } = show([listed]);
    expect(await text()).toContain('belum disimpan');
    expect(await text()).toContain('Semua toko');
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith('savePrices', {
      rows: [
        { priceId: 'p-1', repairType: 'battery', models: [A14], grade: null, amount: 170_000 },
        { repairType: 'battery', models: [A57], grade: null, amount: 160_000 },
      ],
    });
  });

  it('says it is saved once every price is the new one', async () => {
    show([
      { ...listed, listAmount: 170_000 },
      { id: 'p-9', models: [A57], listAmount: 160_000 },
    ]);
    expect(await text()).toContain('Harga disimpan');
    expect(primary()).toBeNull();
  });

  it('saves only what a first save left', async () => {
    const { run } = show([{ ...listed, listAmount: 170_000 }]);
    await text();
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith('savePrices', {
      rows: [{ repairType: 'battery', models: [A57], grade: null, amount: 160_000 }],
    });
  });

  it('is not saved over a price someone changed since, or one taken off the list', async () => {
    show([{ ...listed, listAmount: 155_000 }]);
    expect(await text()).toContain('Harga sudah berubah');
    expect(primary()).toBeNull();
    cleanup();
    show([]);
    expect(await text()).toContain('Harga sudah berubah');
    expect(primary()).toBeNull();
    cleanup();
    // The same amount, but for another grade or other phones than were shown.
    for (const other of [{ grade: 'oem' }, { models: [A14, A57] }]) {
      show([{ ...listed, ...other }]);
      expect(await text()).toContain('Harga sudah berubah');
      expect(primary()).toBeNull();
      cleanup();
    }
  });

  it("says a price of another store is that store's, whatever this one charges", async () => {
    const row = { typeId: 'battery', gradeId: null, name: 'Ganti baterai', models: [A14] };
    show([{ ...listed, amount: 170_000 }], {
      of: 'store',
      elsewhere: true,
      store: { id: 'there', name: 'Toko Manokwari' },
      rows: [{ ...row, priceId: 'p-1', beforeRp: 150_000, afterRp: 170_000 }],
    });
    expect(await text()).toContain('Toko Manokwari');
    expect(await text()).not.toContain('Harga disimpan');
    expect(primary()).toBeNull();
  });

  it('a price of one store is saved apart, and one back at the list follows it again', async () => {
    const row = { typeId: 'battery', gradeId: null, name: 'Ganti baterai', models: [A14] };
    const { run } = show(
      [{ ...listed, amount: 180_000 }],
      { of: 'store', rows: [{ ...row, priceId: 'p-1', beforeRp: 180_000, afterRp: 150_000 }] },
      ['repair.set_store_prices'],
    );
    expect(await text()).toContain('Toko Sorong Kota');
    fireEvent.click(primary()!);
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith('setStorePrices', {
      prices: [{ priceId: 'p-1', amount: null }],
    });
  });

  it('is not offered to a person who may not change the list, nor once corrected', async () => {
    show([listed], {}, ['repair.set_store_prices']);
    await Promise.resolve();
    expect(screen.queryByTestId('repair.desk.aiPrices')).toBeNull();
    cleanup();
    show([listed], { corrected: 'corrected' });
    expect(await text()).toContain('Sudah diganti');
    expect(primary()).toBeNull();
  });
});
