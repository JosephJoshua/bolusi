// What the Retur screens (phone and PC) work out before they call a command: a part's starting
// place, counts kept within what its place holds, what still stops a return, and what settling sends.
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';

import type { ReturnDetailRow } from '../src/purchasing/returns/queries.js';
import {
  EMPTY_RETURN,
  addReturnLine,
  overReturnDraft,
  placesOf,
  returnInput,
  returnProblem,
  setReturnPlace,
  setReturnQty,
  setReturnSupplier,
  settleReturnInput,
  settleReturnProblem,
  settleReturnStart,
} from '../src/purchasing/returns/return-form.js';

const screen = { id: 'it-1', name: 'LCD Oppo A5s', onHand: 4, rusak: 1 };
const cable = { id: 'it-2', name: 'Kabel fleksibel', onHand: 2, rusak: 0 };

describe('writing a return', () => {
  test('a part held in Rusak starts from Rusak; one without starts from good stock', () => {
    const draft = addReturnLine(addReturnLine(EMPTY_RETURN, screen), cable);
    expect(draft.lines.map((line) => line.place)).toEqual(['rusak', 'stock']);
    expect(placesOf(draft.lines[0]!)).toEqual(['stock', 'rusak']);
    expect(placesOf(draft.lines[1]!)).toEqual(['stock']);
  });

  test('picking the part again adds one, never past what its place holds', () => {
    let draft = addReturnLine(EMPTY_RETURN, screen);
    draft = addReturnLine(draft, screen);
    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0]!.qty).toBe(1);
    draft = setReturnPlace(draft, 'it-1', 'stock');
    draft = setReturnQty(draft, 'it-1', 9);
    expect(draft.lines[0]!.qty).toBe(4);
  });

  test('switching place keeps the count within the new place', () => {
    let draft = setReturnPlace(addReturnLine(EMPTY_RETURN, screen), 'it-1', 'stock');
    draft = setReturnQty(draft, 'it-1', 3);
    draft = setReturnPlace(draft, 'it-1', 'rusak');
    expect(draft.lines[0]).toMatchObject({ place: 'rusak', qty: 1 });
  });

  test('a return needs a supplier, parts held here, and a reason, in that order', () => {
    expect(returnProblem(EMPTY_RETURN)).toBe('supplier');
    const withSupplier = { ...EMPTY_RETURN, supplierId: 'sup-1' };
    expect(returnProblem(withSupplier)).toBe('parts');
    const gone = addReturnLine(withSupplier, { ...cable, onHand: 0 });
    expect(returnProblem(gone)).toBe('notHere');
    const ready = addReturnLine(withSupplier, cable);
    expect(returnProblem(ready)).toBe('reason');
    const reasoned = { ...ready, reason: '  Mati total  ' };
    expect(returnProblem(reasoned)).toBeNull();
    expect(returnInput(reasoned)).toEqual({
      supplierId: 'sup-1',
      orderId: null,
      reason: 'Mati total',
      lines: [{ itemId: 'it-2', qty: 1, place: 'stock' }],
    });
  });
});

const row: ReturnDetailRow = {
  id: 'rt-1',
  returnNumber: 'RT-W4M-0001',
  supplierId: 'sup-1',
  supplierName: 'Sinar Jaya',
  orderId: null,
  orderNumber: null,
  reason: 'Layar bergaris',
  sentAt: 0,
  sent: 3,
  open: 2,
  cancelled: false,
  sentBy: 'u-1',
  sentByName: 'Yosef',
  undone: [],
  lines: [
    {
      itemId: 'it-1',
      name: 'LCD',
      place: 'rusak',
      sent: 1,
      replaced: 0,
      refused: 0,
      credited: 0,
      unbilled: 0,
      cancelled: 0,
      open: 1,
    },
    {
      itemId: 'it-2',
      name: 'Kabel',
      place: 'stock',
      sent: 2,
      replaced: 1,
      refused: 0,
      credited: 0,
      unbilled: 0,
      cancelled: 0,
      open: 1,
    },
  ],
  settlements: [],
};

describe('settling a return', () => {
  test('starts with everything still out, and needs an outcome first', () => {
    const draft = settleReturnStart(row);
    expect(draft.counts).toEqual({ 'it-1': 1, 'it-2': 1 });
    expect(settleReturnProblem(row, draft)).toBe('outcome');
  });

  test('refuses nothing to close and more than is out', () => {
    const draft = { ...settleReturnStart(row), outcome: 'replaced' as const };
    expect(settleReturnProblem(row, { ...draft, counts: { 'it-1': 0, 'it-2': 0 } })).toBe(
      'nothing',
    );
    expect(settleReturnProblem(row, { ...draft, counts: { 'it-1': 2 } })).toBe('tooMany');
    expect(settleReturnProblem(row, draft)).toBeNull();
  });

  test('a credit needs an amount, and only a credit sends one', () => {
    const credited = {
      ...settleReturnStart(row),
      outcome: 'credited' as const,
      counts: { 'it-1': 1 },
    };
    expect(settleReturnProblem(row, credited)).toBe('amount');
    const typed = { ...credited, amount: '150000', billId: 'bl-1', reference: ' CN-7 ' };
    expect(settleReturnProblem(row, typed)).toBeNull();
    expect(settleReturnInput(row, typed)).toEqual({
      returnId: 'rt-1',
      outcome: 'credited',
      lines: [{ itemId: 'it-1', qty: 1 }],
      note: null,
      credit: { amount: 150_000, billId: 'bl-1', reference: 'CN-7' },
    });
    expect(settleReturnInput(row, { ...typed, outcome: 'refused' }).credit).toBeNull();
  });
});

describe('sending back what came in over an order', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
  });
  const order = {
    id: 'po-1',
    orderNumber: 'PO-A1-0007',
    supplierId: 'sup-1',
    lines: [
      {
        itemId: 'it-1',
        name: 'LCD Oppo A5s',
        qty: 2,
        received: 5,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
      {
        itemId: 'it-2',
        name: 'Kabel fleksibel',
        qty: 3,
        received: 3,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
      {
        itemId: 'it-3',
        name: 'Baterai',
        qty: 1,
        received: 2,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
    ],
  };

  test('starts with the supplier, each extra from good stock within what is held, linked to the order', () => {
    const draft = overReturnDraft(order, [screen, cable, { ...cable, id: 'it-3', onHand: 0 }]);
    expect(draft.supplierId).toBe('sup-1');
    expect(draft.lines.map((line) => [line.itemId, line.qty, line.place])).toEqual([
      ['it-1', 3, 'stock'],
      // None left to send: it stays on, and the form says the store no longer holds it.
      ['it-3', 1, 'stock'],
    ]);
    expect(returnProblem(draft)).toBe('notHere');
    // Why is filled in with the order, which the owner may change.
    expect(draft.reason).toBe('Lebih dari pesanan PO-A1-0007');
    expect(returnInput(draft).orderId).toBe('po-1');
  });

  test('another supplier drops the link to the order, which was not theirs', () => {
    const draft = overReturnDraft(order, [screen]);
    expect(setReturnSupplier(draft, 'sup-1').orderId).toBe('po-1');
    expect(setReturnSupplier(draft, 'sup-2').orderId).toBeNull();
    expect(returnInput(EMPTY_RETURN).orderId).toBeNull();
  });
});
