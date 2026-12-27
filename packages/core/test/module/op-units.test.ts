// Units (module/op-units.ts): adjacent ops sharing a unit's id, complete with a part and a close.
import { describe, expect, test } from 'vitest';

import type { SignedOperation } from '@bolusi/schemas';

import { entityUnit, findUnits, ledSpan, type OperationUnit } from '../../src/module/op-units.js';

const UNITS: Readonly<Record<string, OperationUnit>> = {
  'money.out': entityUnit('part'),
  'pay.record': entityUnit('close'),
  'stock.reversed': {
    key: (op) => (op.payload as { receiptId?: string }).receiptId ?? null,
    role: 'part',
  },
  'stock.voided': entityUnit('close'),
  // Leads as many ops after it as its payload says, whole when they are all there.
  'ask.approved': {
    key: () => null,
    role: 'lead',
    led: async (lead, rest) => {
      const { takes } = lead.payload as { takes: number };
      return { count: Math.min(takes, rest.length), whole: rest.length >= takes };
    },
  },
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

describe('ledSpan', () => {
  const signed = (
    type: string,
    entityId: string,
    over: Partial<SignedOperation> = {},
    payload: Record<string, unknown> = {},
  ) =>
    ({ ...op(type, entityId, payload), deviceId: 'd', timestamp: 1, ...over }) as SignedOperation;
  const command = (...ops: SignedOperation[]) => ops.map((one, seq) => ({ ...one, seq }));
  const approved = (takes: number) => signed('ask.approved', 'q', {}, { takes });
  const span = (ops: SignedOperation[], start = 0) => ledSpan(ops, start, unitFor, null as never);

  test('takes its decision along, and no op after it', async () => {
    const ops = command(approved(1), signed('notes.created', 'a'), signed('notes.created', 'b'));
    expect(await span(ops)).toEqual({ start: 0, end: 1, complete: true });
    // An op that leads nothing has no span.
    expect(await span(ops, 1)).toBeNull();
  });

  test('is incomplete while its decision, or a unit in it, is not all there', async () => {
    expect(await span(command(approved(1)))).toEqual({ start: 0, end: 0, complete: false });
    const half = command(approved(1), signed('money.out', 'a'));
    expect(await span(half)).toMatchObject({ complete: false });
    const all = command(approved(2), signed('money.out', 'a'), signed('pay.record', 'a'));
    expect(await span(all)).toEqual({ start: 0, end: 2, complete: true });
  });

  test('never another person’s op, another store’s, another command’s or another lead', async () => {
    for (const next of [
      signed('notes.created', 'a', { userId: 'other' }),
      signed('notes.created', 'a', { storeId: 'other' }),
      signed('notes.created', 'a', { timestamp: 2 }),
      approved(0),
    ]) {
      expect(await span(command(approved(1), next))).toMatchObject({ end: 0, complete: false });
    }
  });

  test('a lead starts something new: no unit runs across it', () => {
    const ops = [op('money.out', 'a'), op('ask.approved', 'q'), op('pay.record', 'a')];
    expect(findUnits(ops, unitFor).map((unit) => unit.complete)).toEqual([false, false]);
  });
});
