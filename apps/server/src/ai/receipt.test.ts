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
  test('anything but the agreed shape is refused, so the gateway asks once more', () => {
    expect(() => parseReceipt('not json')).toThrow('not JSON');
    expect(() => parseReceipt(JSON.stringify({ ...READING, totalRp: 1.5 }))).toThrow('totalRp');
    expect(() => parseReceipt(JSON.stringify({ ...READING, date: '30/11/2026' }))).toThrow('date');
    expect(() => parseReceipt(JSON.stringify({ ...READING, extra: 1 }))).toThrow();
    expect(parseReceipt(JSON.stringify(READING))).toEqual(READING);
  });

  test('a category the device did not offer is dropped', () => {
    expect(checkReceipt(READING, CATEGORIES).reading.categoryId).toBe('transport');
    expect(checkReceipt({ ...READING, categoryId: 'bribes' }, CATEGORIES).reading).toEqual({
      ...READING,
      categoryId: null,
    });
    expect(checkReceipt(READING, []).reading.categoryId).toBeNull();
  });

  test('the categories reach the model as a list of ids and names', () => {
    const request = receiptRequest(
      { kind: 'image', mimeType: 'image/jpeg', base64: '' },
      CATEGORIES,
    );
    const text = request.messages[0]!.parts.find((part) => part.kind === 'text');
    expect(text).toMatchObject({ text: expect.stringContaining('- water: Air minum') });
  });
});
