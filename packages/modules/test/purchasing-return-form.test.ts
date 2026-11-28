// What the Retur screens (phone and PC) work out before they call a command: a part's starting
// place, counts kept within what its place holds, what still stops a return, and what settling sends.
import { describe, expect, test } from 'vitest';

import type { ReturnDetailRow } from '../src/purchasing/returns/queries.js';
import {
  EMPTY_RETURN,
  addReturnLine,
  placesOf,
  returnInput,
  returnProblem,
  setReturnPlace,
  setReturnQty,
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
  sentBy: 'u-1',
  sentByName: 'Yosef',
  lines: [
    {
      itemId: 'it-1',
      name: 'LCD',
      place: 'rusak',
      sent: 1,
      replaced: 0,
      refused: 0,
      credited: 0,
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
