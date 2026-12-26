// A cart line counted in boxes: ten Dus of 12 are typed as 10, and the line always holds pieces.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { countedIn, lineCount, piecesIn } from '../src/sales/cart-packs.js';
import { MAX_SALE_QTY } from '../src/sales/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const dus = { name: 'Dus', size: 12 };

test('a line switched to boxes holds whole ones, one at least, and keeps its pieces going back', () => {
  expect(piecesIn({ qty: 1, pack: dus }, 'pack')).toBe(12);
  expect(piecesIn({ qty: 24, pack: dus }, 'pack')).toBe(24);
  expect(piecesIn({ qty: 30, pack: dus }, 'pack')).toBe(24);
  expect(piecesIn({ qty: 24, pack: dus }, 'piece')).toBe(24);
  expect(piecesIn({ qty: 5, pack: null }, 'pack')).toBe(5);
});

test('ten boxes typed are 120 pieces, never more than a line takes', () => {
  const count = lineCount({ name: 'Kaca', qty: 12, pack: dus, inPacks: true });
  expect([count.value, count.unit, count.total]).toEqual([1, 'pack', '1 Dus = 12 pcs']);
  expect(count.pieces(10)).toBe(120);
  expect(count.pieces(count.max)).toBeLessThanOrEqual(MAX_SALE_QTY);
});

test('one more piece scanned onto boxes is counted in pieces', () => {
  expect(countedIn({ qty: 13, pack: dus, inPacks: true })).toBeNull();
  expect(lineCount({ name: 'Kaca', qty: 13, pack: dus, inPacks: true })).toMatchObject({
    value: 13,
    unit: 'piece',
    total: null,
  });
});

test('an item with no box, or its box taken off, offers no choice', () => {
  expect(lineCount({ name: 'Kaca', qty: 24, pack: null, inPacks: true })).toMatchObject({
    value: 24,
    units: [],
  });
});
