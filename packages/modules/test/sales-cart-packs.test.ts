// A cart line counted in boxes: ten Dus of 12 are typed as 10, and the line always holds pieces.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { countedIn, inUnit, lineCount, withPieces } from '../src/sales/cart-packs.js';
import { MAX_SALE_QTY } from '../src/sales/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const dus = { name: 'Dus', size: 12 };

type Line = { qty: number; pack: typeof dus; inPacks: boolean; before?: number | undefined };
const typed = (line: Line, digits: string): Line =>
  [...digits].reduce<Line>((now, _, at) => {
    const count = lineCount({ name: 'Kaca', ...now });
    return { ...now, ...withPieces(now, count.pieces(Number(digits.slice(0, at + 1)))) };
  }, line);

test('switched to boxes, loose pieces are made up to a whole one and come back untouched', () => {
  const loose = { qty: 15, pack: dus, inPacks: false };
  const boxes = { ...loose, ...inUnit(loose, 'pack') };
  expect(boxes).toMatchObject({ qty: 24, inPacks: true });
  expect(lineCount({ name: 'Kaca', ...boxes }).total).toBe('2 Dus = 24 pcs, tadinya 15 pcs');
  // A second press on the box chosen already keeps what there was.
  expect(inUnit(boxes, 'pack')).toEqual({ qty: 24, inPacks: true, before: 15 });
  expect(inUnit(boxes, 'piece')).toMatchObject({ qty: 15, inPacks: false });
  // Counted anew in boxes, the boxes are what there is.
  const three = { ...boxes, ...withPieces(boxes, 36) };
  expect(inUnit(three, 'piece')).toMatchObject({ qty: 36, inPacks: false });
  expect(inUnit({ ...loose, qty: 24 }, 'pack')).toEqual({ qty: 24, inPacks: true });
  expect(inUnit({ ...loose, qty: MAX_SALE_QTY }, 'pack').qty).toBeLessThanOrEqual(MAX_SALE_QTY);
  expect(inUnit({ qty: 5, pack: null }, 'pack')).toMatchObject({ qty: 5, inPacks: false });
});

test('a loose piece on boxes counts the line in pieces until boxes are chosen again', () => {
  const loose = { qty: 24, pack: dus, inPacks: true };
  const scanned = { ...loose, ...withPieces(loose, 25) };
  // 24 comes by on the way to 245: still pieces.
  expect(typed(scanned, '245')).toMatchObject({ qty: 245, inPacks: false });
  // The + button lands on a whole box: still pieces.
  expect(withPieces({ ...scanned, qty: 35 }, 36)).toMatchObject({ qty: 36, inPacks: false });
  // As does a cart kept with the box chosen and a loose piece in it.
  expect(typed({ qty: 25, pack: dus, inPacks: true }, '245')).toMatchObject({ qty: 245 });
  expect(typed(loose, '10')).toMatchObject({ qty: 120, inPacks: true });
});

test('thousands of pieces read with their dot', () => {
  expect(lineCount({ name: 'Kaca', qty: 9_996, pack: dus, inPacks: true }).total).toBe(
    '833 Dus = 9.996 pcs',
  );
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
