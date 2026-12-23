import { expect, test } from 'vitest';

import { takenFrom, type SourcedMove } from './part-suppliers.js';

const SOURCES = {
  supplierOf: new Map([
    ['r1', 'jaya'],
    ['r2', 'maju'],
    ['wrong', 'maju'],
  ]),
  transferOf: new Map([['arrival', 'kiriman']]),
  voided: new Set(['wrong']),
};

let at = 0;
function move(kind: string, qty: number, useId: string | null = null, storeId = 'a'): SourcedMove {
  at += 1;
  return { id: `m${String(at).padStart(4, '0')}`, storeId, at, kind, useId, qty };
}
/** The supplier of each take, in order. */
const suppliers = (...moves: SourcedMove[]) => [...takenFrom(moves, SOURCES).values()];

test('one supplier since the stock was empty is the supplier; two are not certain', () => {
  expect(
    suppliers(
      move('received', 2, 'r1'),
      move('taken', -1, 't1'),
      move('received', 1, 'r2'),
      move('taken', -1, 't2'),
      move('taken', -1, 't3'),
      // Empty again, so what comes next is the new supplier's alone.
      move('received', 1, 'r2'),
      move('taken', -1, 't4'),
    ),
  ).toStrictEqual(['jaya', null, null, 'maju']);
});

test('pieces nobody brought in are not certain, and nor is a piece taken before any came', () => {
  expect(
    suppliers(move('counted', 3), move('received', 1, 'r1'), move('taken', -1, 't1')),
  ).toStrictEqual([null]);
  expect(suppliers(move('taken', -1, 't1'), move('received', 5, 'r1'))).toStrictEqual([null]);
});

test('a delivery recorded by mistake never came', () => {
  expect(
    suppliers(
      move('received', 2, 'r1'),
      move('received', 2, 'wrong'),
      move('reversed', -2, 'wrong'),
      move('taken', -1, 't1'),
    ),
  ).toStrictEqual(['jaya']);
});

test('a Kiriman carries its supplier to the other store, and a piece put back keeps its own', () => {
  expect(
    suppliers(
      move('received', 2, 'r1'),
      move('sent', -2, 'kiriman'),
      move('received', 2, 'arrival', 'b'),
      move('taken', -2, 't1', 'b'),
      move('put_back', 1, 't1', 'b'),
      move('taken', -1, 't2', 'b'),
    ),
  ).toStrictEqual(['jaya', 'jaya']);
});
