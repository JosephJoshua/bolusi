import { expect, test } from 'vitest';

import { takenFrom, type SourcedMove } from './part-suppliers.js';

const SOURCES = {
  supplierOf: new Map([
    ['r1', 'jaya'],
    ['r2', 'maju'],
    ['wrong', 'maju'],
  ]),
  transferOf: new Map([
    ['arrival', 'kiriman'],
    ['cancelled', 'returned'],
  ]),
  voided: new Set(['wrong']),
};

let at = 0;
function move(kind: string, qty: number, useId: string | null = null, storeId = 'a'): SourcedMove {
  at += 1;
  const id = `m${String(at).padStart(4, '0')}`;
  return { id, storeId, at, kind, useId, qty, rusak: 0, counted: null };
}
/** A count of the shelf, with the difference the device that counted worked out. */
const count = (counted: number, difference: number): SourcedMove => ({
  ...move('counted', difference),
  counted,
});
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
  expect(suppliers(count(3, 3), move('received', 1, 'r1'), move('taken', -1, 't1'))).toStrictEqual([
    null,
  ]);
  expect(suppliers(move('taken', -1, 't1'), move('received', 5, 'r1'))).toStrictEqual([null]);
});

test('a count sets how many are there, not what the counting device was missing', () => {
  // It had not heard of the three taken, so it counted 2 as three short of 5.
  expect(
    suppliers(
      move('received', 5, 'r1'),
      move('taken', -3, 't1'),
      count(2, -3),
      move('received', 10, 'r2'),
      move('taken', -1, 't2'),
      count(0, -11),
      move('received', 1, 'r2'),
      move('taken', -1, 't3'),
    ),
  ).toStrictEqual(['jaya', null, 'maju']);
  // Counted as many as were there: still the one supplier's.
  expect(suppliers(move('received', 2, 'r1'), count(2, 0), move('taken', -1, 't1'))).toStrictEqual([
    'jaya',
  ]);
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
  ).toStrictEqual(['jaya', 'jaya', 'jaya']);
});

test('a piece put in Rusak and found good after all keeps its supplier', () => {
  expect(
    suppliers(
      move('received', 2, 'r1'),
      { ...move('moved', -1), rusak: 1 },
      { ...move('moved', 1), rusak: -1 },
      move('taken', -1, 't1'),
    ),
  ).toStrictEqual(['jaya', 'jaya']);
  // From two suppliers, it could be either's.
  expect(
    suppliers(
      move('received', 1, 'r1'),
      { ...move('moved', -1), rusak: 1 },
      move('received', 1, 'r2'),
      { ...move('moved', 1), rusak: -1 },
      move('taken', -1, 't1'),
    ),
  ).toStrictEqual(['jaya', null]);
});

test('broken pieces sent back to a Gudang keep their supplier there', () => {
  expect(
    suppliers(
      move('received', 1, 'r1'),
      { ...move('moved', -1), rusak: 1 },
      { ...move('sent', 0, 'kiriman'), rusak: -1 },
      { ...move('received', 0, 'arrival', 'b'), rusak: 1 },
      { ...move('moved', 1, null, 'b'), rusak: -1 },
      move('taken', -1, 't1', 'b'),
    ),
  ).toStrictEqual(['jaya', 'jaya']);
});

test('pieces back from a cancelled return keep the supplier they came from', () => {
  expect(
    suppliers(
      move('received', 2, 'r1'),
      move('returned', -2, 'returned'),
      move('received', 2, 'cancelled'),
      move('taken', -1, 't1'),
    ),
  ).toStrictEqual(['jaya', 'jaya']);
});
