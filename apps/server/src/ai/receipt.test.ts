// The receipt reply's shape is enforced, and a category is only ever one the device asked with.
import { describe, expect, test } from 'vitest';

import { checkReceipt, parseReceipt, receiptRequest } from './receipt.js';

const READING = {
  shop: 'SPBU 84.981.01',
  date: '2026-11-30',
  what: 'Bensin motor',
  totalRp: 30000,
  sure: true,
  categoryId: 'transport',
};
const CATEGORIES = [
  { id: 'transport', name: 'Transportasi' },
  { id: 'water', name: 'Air minum' },
];

describe('a receipt reply', () => {
  const reply = (over: object = {}) =>
    parseReceipt(
      JSON.stringify({ ...READING, legible: 'clear', dateSure: true, ...over }),
      '2026-12-01',
    );

  test('that is no reading is refused; an odd value is only left out', () => {
    expect(() => parseReceipt('not json', '2026-12-01')).toThrow('not JSON');
    expect(reply()).toEqual(READING);
    expect(reply({ totalRp: 1.5 })).toEqual({ ...READING, totalRp: null, sure: false });
    expect(reply({ what: 'b'.repeat(300) }).what).toHaveLength(100);
  });

  test('says no date it is unsure of, nor one that has not come yet', () => {
    expect(reply({ date: '30/11/2026' }).date).toBeNull();
    expect(reply({ dateSure: false }).date).toBeNull();
    expect(reply({ date: '2026-12-24' }).date).toBeNull();
    expect(reply({ legible: 'poor' })).toEqual({ ...READING, date: null, sure: false });
  });

  test('a category the device did not offer is dropped', () => {
    expect(checkReceipt(READING, CATEGORIES).reading.categoryId).toBe('transport');
    expect(checkReceipt({ ...READING, categoryId: 'bribes' }, CATEGORIES).reading).toEqual({
      ...READING,
      categoryId: null,
    });
    expect(checkReceipt(READING, []).reading.categoryId).toBeNull();
  });

  test('the categories and today’s date reach the model', () => {
    const request = receiptRequest(
      { kind: 'image', mimeType: 'image/jpeg', base64: '' },
      CATEGORIES,
      '2026-12-01',
    );
    const text = request.messages[0]!.parts.find((part) => part.kind === 'text');
    expect(text).toMatchObject({ text: expect.stringContaining('- water: Air minum') });
    expect(text).toMatchObject({ text: expect.stringContaining('Today is 2026-12-01.') });
  });
});
