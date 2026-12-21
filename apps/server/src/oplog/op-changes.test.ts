// What a synced change set, before and after, from its own payload and the earlier changes of its
// record: the declarations of the modules the server runs, read as Riwayat perubahan reads them.
import { ALL_MODULES } from '@bolusi/modules';
import { describe, expect, test } from 'vitest';

import { valueChanges } from './op-changes.js';

function auditOf(type: string) {
  const audit = ALL_MODULES.flatMap((module) =>
    Object.entries(module.operations).flatMap(([name, op]) => (name === type ? [op.audit] : [])),
  )[0];
  if (audit === undefined) throw new Error(`${type} declares no audit`);
  return audit;
}

const plain = (changes: ReturnType<typeof valueChanges>) =>
  changes.map(({ field, of, before, after }) => [field.field, of, before, after]);

describe('valueChanges', () => {
  test('a price list reads each category against its own last price; a new one is not a change', () => {
    const grosir = 'c-grosir';
    const umum = 'c-umum';
    const reseller = 'c-reseller';
    const changes = valueChanges(
      auditOf('sales.prices_set'),
      {
        prices: [
          { categoryId: umum, price: 135_000 },
          { categoryId: grosir, price: null },
          { categoryId: reseller, price: 100_000 },
        ],
      },
      [
        // Newest first: Grosir's latest price wins over the older one.
        { prices: [{ categoryId: grosir, price: 105_000 }] },
        {
          prices: [
            { categoryId: umum, price: 120_000 },
            { categoryId: grosir, price: 95_000 },
          ],
        },
      ],
    );
    expect(plain(changes)).toEqual([
      ['sellPrice', umum, 120_000, 135_000],
      ['sellPrice', grosir, 105_000, null],
    ]);
  });

  test('a quote line reads against the same line, from intake or its last change', () => {
    const audit = auditOf('repair.quote_changed');
    const line = (amount: number) => ({
      lineId: 'l-1',
      kind: 'part',
      description: 'LCD',
      amount,
    });
    const intake = {
      quoteLines: [line(400_000), { ...line(50_000), lineId: 'l-2', kind: 'labour' }],
    };
    expect(plain(valueChanges(audit, line(350_000), [intake]))).toEqual([
      ['quoteLine', null, 400_000, 350_000],
    ]);
    // Another line's change says nothing of this one; a later change of this one does.
    const other = { ...line(10_000), lineId: 'l-2' };
    expect(plain(valueChanges(audit, line(300_000), [other, line(350_000), intake]))).toEqual([
      ['quoteLine', null, 350_000, 300_000],
    ]);
    // A line added after intake has nothing before it.
    expect(valueChanges(audit, { ...line(20_000), lineId: 'l-9' }, [intake])).toEqual([]);
  });

  test('a count reads what was recorded against what was counted; a blind count saw nothing', () => {
    const cash = auditOf('money.cash_counted');
    expect(plain(valueChanges(cash, { counted: 480_000, expectedSeen: 500_000 }, []))).toEqual([
      ['cashCount', null, 500_000, 480_000],
    ]);
    expect(valueChanges(cash, { counted: 480_000, expectedSeen: null }, [])).toEqual([]);
    const stock = auditOf('inventory.stock_counted');
    expect(plain(valueChanges(stock, { itemId: 'i', counted: 9, expected: 12 }, []))).toEqual([
      ['stockCount', null, 12, 9],
    ]);
  });

  test('a cancel charged at the usual fee changes nothing; a lower one shows both', () => {
    const cancel = auditOf('repair.ticket_cancelled');
    expect(valueChanges(cancel, { fee: 50_000, standardFee: 50_000 }, [])).toEqual([]);
    expect(plain(valueChanges(cancel, { fee: 0, standardFee: 50_000 }, []))).toEqual([
      ['cancelFeeCharged', null, 50_000, 0],
    ]);
    // A later change of the fee reads against the cancel's fee.
    expect(
      plain(valueChanges(auditOf('repair.cancel_fee_changed'), { fee: 25_000 }, [{ fee: 0 }])),
    ).toEqual([['cancelFee', null, 0, 25_000]]);
  });
});
