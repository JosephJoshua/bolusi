// Units (module/op-units.ts): adjacent ops sharing a unit's id, complete with a part and a close.
import { describe, expect, test } from 'vitest';

import { entityUnit, findUnits, type OperationUnit } from '../../src/module/op-units.js';

const UNITS: Readonly<Record<string, OperationUnit>> = {
  'money.out': entityUnit('part'),
  'pay.record': entityUnit('close'),
  'stock.reversed': {
    key: (op) => (op.payload as { receiptId?: string }).receiptId ?? null,
    role: 'part',
  },
  'stock.voided': entityUnit('close'),
};
const unitFor = (type: string) => UNITS[type];
const op = (type: string, entityId: string, payload: Record<string, unknown> = {}) => ({
  type,
  entityId,
  payload,
});

describe('findUnits', () => {
  test('a part and its close are one complete unit, in either order', () => {
    expect(findUnits([op('money.out', 'a'), op('pay.record', 'a')], unitFor)).toEqual([
      { start: 0, end: 1, complete: true, carried: [] },
    ]);
    expect(findUnits([op('pay.record', 'a'), op('money.out', 'a')], unitFor)).toEqual([
      { start: 0, end: 1, complete: true, carried: [] },
    ]);
  });

  test('a part alone, or a close alone, is incomplete', () => {
    expect(findUnits([op('money.out', 'a')], unitFor)).toEqual([
      { start: 0, end: 0, complete: false, carried: [] },
    ]);
    expect(findUnits([op('pay.record', 'a')], unitFor)).toEqual([
      { start: 0, end: 0, complete: false, carried: [] },
    ]);
  });

  test('another id, an op of no unit, or a gap in the chain starts a new unit', () => {
    const ops = [
      op('money.out', 'a'),
      op('pay.record', 'b'),
      op('notes.created', 'c'),
      op('money.out', 'd'),
      op('pay.record', 'd'),
    ];
    expect(findUnits(ops, unitFor)).toEqual([
      { start: 0, end: 0, complete: false, carried: [] },
      { start: 1, end: 1, complete: false, carried: [] },
      { start: 3, end: 4, complete: true, carried: [] },
    ]);
    expect(findUnits(ops.slice(3), unitFor, () => false)).toEqual([
      { start: 0, end: 0, complete: false, carried: [] },
      { start: 1, end: 1, complete: false, carried: [] },
    ]);
  });

  test('parts naming their receipt in the payload close with its void', () => {
    const ops = [
      op('stock.reversed', 'm1', { receiptId: 'r' }),
      op('stock.reversed', 'm2', { receiptId: 'r' }),
      op('stock.voided', 'r'),
    ];
    expect(findUnits(ops, unitFor)).toEqual([{ start: 0, end: 2, complete: true, carried: [] }]);
    // A payload that names none leaves the op outside any unit.
    expect(findUnits([op('stock.reversed', 'm1')], unitFor)).toEqual([]);
  });

  test('an op of no unit between two of one unit is carried in it, not ending it', () => {
    const ops = [
      op('stock.voided', 'r'),
      op('stock.reversed', 'm1', { receiptId: 'r' }),
      op('stock.priced', 'm1'),
      op('stock.reversed', 'm2', { receiptId: 'r' }),
      op('stock.priced', 'm2'),
    ];
    // The last price follows the unit's last op, so it stays outside it.
    expect(findUnits(ops, unitFor)).toEqual([{ start: 0, end: 3, complete: true, carried: [2] }]);
    // Another command between them still ends it.
    expect(findUnits(ops, unitFor, (_previous, next) => next !== ops[2])).toEqual([
      { start: 0, end: 1, complete: true, carried: [] },
      { start: 3, end: 3, complete: false, carried: [] },
    ]);
  });
});
