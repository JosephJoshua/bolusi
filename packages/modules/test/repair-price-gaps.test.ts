// "Belum ada harga": the store's recent repairs on phones the price list does not price, the most
// common first, with the middle of what was charged when the repair was the servisan's only one.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import type { PriceGapRow } from '../src/repair/price-gaps.queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

describe('the repairs the list does not price yet', () => {
  test('one gap per repair, grade and phone, however the phone was written', async () => {
    const h = await openRepairHarness(61);
    open.push(h);
    const since = h.now();
    await h.run(
      'savePrices',
      {
        rows: [
          {
            repairType: 'screen',
            models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            grade: 'original',
            amount: 650_000,
          },
        ],
      } as never,
      h.ownerId,
    );
    const take = (brand: string, model: string, repairTypes: string[], amount: number) =>
      h.run(
        'openTicket',
        intake(h, {
          device: { ...intake(h).device, brand, model },
          repairTypes,
          quoteLines: [{ kind: 'part', description: 'Servis', amount }],
        }),
        h.cashierId,
      );
    // Priced by the list: no gap.
    await take('Samsung', 'Galaxy A14', ['screen'], 650_000);
    // A battery on the A14 the list has no row for, twice, once written without the brand's series.
    await take('Samsung', 'Galaxy A14', ['battery'], 150_000);
    await take('Samsung', 'A14', ['battery'], 170_000);
    await take('Samsung', 'Galaxy A14', ['battery'], 160_000);
    // A phone the list has nothing for, with two repairs at once: counted, no price to suggest.
    await take('Oppo', 'A16', ['screen', 'battery'], 500_000);

    const gaps = (await h.query('priceGaps', { since }, h.ownerId)).rows as PriceGapRow[];
    expect(
      gaps.map((gap) => [
        gap.repairType,
        gap.grade,
        `${gap.brand} ${gap.model}`,
        gap.count,
        gap.suggested,
      ]),
    ).toEqual([
      ['battery', 'original', 'Samsung Galaxy A14', 3, 160_000],
      expect.arrayContaining(['Oppo A16', 1, null]),
      expect.arrayContaining(['Oppo A16', 1, null]),
    ]);
    // Only whoever changes the list reads it.
    await expect(h.query('priceGaps', { since }, h.cashierId)).rejects.toThrow();
  });

  test('a repair whose price was taken off the list has none again', async () => {
    const h = await openRepairHarness(62);
    open.push(h);
    const since = h.now();
    const { priceIds } = (await h.run(
      'savePrices',
      {
        rows: [
          {
            repairType: 'screen',
            models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            grade: 'original',
            amount: 650_000,
          },
        ],
      } as never,
      h.ownerId,
    )) as { priceIds: string[] };
    await h.run(
      'openTicket',
      intake(h, {
        device: { ...intake(h).device, brand: 'Samsung', model: 'Galaxy A14' },
        repairTypes: ['screen'],
        quoteLines: [{ kind: 'part', description: 'Servis', amount: 650_000 }],
      }),
      h.cashierId,
    );
    const gaps = async () =>
      ((await h.query('priceGaps', { since }, h.ownerId)).rows as PriceGapRow[]).map(
        (gap) => gap.repairType,
      );
    expect(await gaps()).toEqual([]);
    await h.run('removePrices', { priceIds } as never, h.ownerId);
    expect(await gaps()).toEqual(['screen']);
  });
});
