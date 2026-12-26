// A store cost's receipt read by AI fills only what is still empty on the Kas keluar form, never a
// total read unclearly, and says beside the photo where the receipt and the form do not match.
import type { ReadReceiptRes } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import { receiptFill, receiptNote, takenBack } from '../src/money/receipt-scan.js';
import { dayOf } from '../src/screen-kit/days.js';

const NOW = new Date(2026, 10, 30, 14, 0).getTime();
const TODAY = dayOf(NOW);

function result(over: Partial<ReadReceiptRes['reading']> = {}): ReadReceiptRes {
  return {
    reading: {
      shop: 'SPBU 84.981.01',
      date: TODAY,
      what: 'Bensin motor',
      totalRp: 50_000,
      sure: true,
      categoryId: 'transport',
      ...over,
    },
  };
}
const EMPTY = { digits: '', reason: '', category: undefined, categoryIds: ['transport', 'water'] };
const FORMAT = { money: (rp: number) => `Rp ${String(rp)}`, date: (day: string) => day };

describe('a receipt read on the Kas keluar form', () => {
  test('an empty form takes the amount, what was bought and the category', () => {
    expect(receiptFill(result(), EMPTY)).toStrictEqual({
      digits: '50000',
      reason: 'Bensin motor',
      category: 'transport',
    });
  });

  test('a photo taken again takes back what the first one filled, not what the person changed', () => {
    const fill = receiptFill(result(), EMPTY);
    expect(takenBack('50000', fill.digits)).toBeUndefined();
    expect(takenBack('45000', fill.digits)).toBe('45000');
    expect(takenBack('Bensin', undefined)).toBe('Bensin');
    expect(takenBack<string | null | undefined>(null, fill.category)).toBeNull();
  });

  test('what the person already typed or picked stays theirs', () => {
    expect(
      receiptFill(result(), { ...EMPTY, digits: '45000', reason: 'Bensin', category: null }),
    ).toStrictEqual({});
  });

  test('an unclear total fills no amount, and a category not on the form is not picked', () => {
    expect(receiptFill(result({ sure: false, categoryId: 'gone' }), EMPTY)).toStrictEqual({
      reason: 'Bensin motor',
    });
  });

  test('beside the photo: a different total, an unclear one, another day, or that it filled', () => {
    const note = (r: ReadReceiptRes, amount: number | null, filled = false) =>
      receiptNote('read', r, amount, filled, NOW, FORMAT);
    expect(note(result(), 45_000)).toMatchObject({
      key: 'money.receiptScan.otherTotal',
      warning: true,
      at: 'amount',
      values: { amount: 'Rp 50000' },
    });
    expect(note(result({ sure: false }), 50_000)?.key).toBe('money.receiptScan.unclear');
    expect(note(result({ date: '2026-11-25' }), 50_000)).toMatchObject({
      key: 'money.receiptScan.otherDay',
      values: { date: '2026-11-25' },
    });
    expect(note(result(), 50_000, true)).toStrictEqual({
      key: 'money.receiptScan.filled',
      warning: false,
    });
    expect(note(result(), 50_000)).toBeNull();
    expect(receiptNote('reading', null, null, false, NOW, FORMAT)?.key).toBe(
      'money.receiptScan.reading',
    );
    expect(receiptNote('denied', null, null, false, NOW, FORMAT)).toBeNull();
  });
});
