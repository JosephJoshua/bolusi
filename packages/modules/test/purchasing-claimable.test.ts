// "Siap diklaim" is worked out on every read by one function (purchasing claims/claimable.ts). It is
// checked here against a small reference model that follows single pieces through Rusak, over
// generated histories, and for the properties every reader leans on: never more than Rusak holds,
// what is left are the newest pieces, the answer does not depend on the order rows are read in, and
// each lot keeps the supplier and deadline of the delivery before it.
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import { storeDayBounds, storeTime } from '@bolusi/schemas';

import {
  CLAIM_LATE_SHOWN_DAYS,
  CLAIM_SOON_DAYS,
  RETURN_UNANSWERED_DAYS,
  claimDaysLeft,
  claimDeadline,
  claimReminds,
  claimUrgency,
  claimableLots,
  returnUnanswered,
  type ClaimPartInput,
} from '../src/purchasing/claims/claimable.js';

const DAY = 86_400_000;
const RUNS = { numRuns: Number(process.env.MODEL_RUNS ?? 300) };

type Step =
  | { readonly t: 'supplier'; readonly qty: number }
  | { readonly t: 'store'; readonly qty: number }
  | { readonly t: 'send'; readonly qty: number }
  | { readonly t: 'refuse'; readonly qty: number }
  | { readonly t: 'writeOff'; readonly qty: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ t: fc.constant('supplier' as const), qty: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ t: fc.constant('store' as const), qty: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ t: fc.constant('send' as const), qty: fc.integer({ min: 1, max: 6 }) }),
  fc.record({ t: fc.constant('refuse' as const), qty: fc.integer({ min: 1, max: 3 }) }),
  fc.record({ t: fc.constant('writeOff' as const), qty: fc.integer({ min: 1, max: 3 }) }),
);

type Move = ClaimPartInput['moves'][number];

/**
 * The reference: Rusak as single pieces, oldest first. A supplier-fault move adds claimable pieces
 * of its lot; a store-fault move, or pieces a supplier refused, add pieces that are never
 * claimable. A return takes the oldest claimable pieces first, then the others; a write-off (a
 * count, a move back to stock) takes the oldest pieces of any kind. Neither takes more than Rusak
 * holds.
 */
function walk(steps: readonly Step[]) {
  const moves: Move[] = [];
  // One entry per piece: the lot it belongs to, or null for a piece never claimable.
  let pieces: (string | null)[] = [];
  let away = 0;
  steps.forEach((s, index) => {
    const at = (index + 1) * 1000;
    const id = `m${String(index).padStart(3, '0')}`;
    if (s.t === 'supplier') {
      moves.push({ id, at, qty: s.qty, kind: 'lot' });
      pieces.push(...Array.from({ length: s.qty }, () => id));
    } else if (s.t === 'store') {
      moves.push({ id, at, qty: s.qty, kind: 'other' });
      pieces.push(...Array.from({ length: s.qty }, () => null));
    } else if (s.t === 'send') {
      const out = Math.min(s.qty, pieces.length);
      if (out === 0) return;
      moves.push({ id, at, qty: -out, kind: 'return' });
      away += out;
      const claimable = pieces.filter((piece) => piece !== null).length;
      let fromLots = Math.min(out, claimable);
      let fromOthers = out - fromLots;
      pieces = pieces.filter((piece) => {
        if (piece !== null && fromLots > 0) return (fromLots -= 1) < 0;
        if (piece === null && fromOthers > 0) return (fromOthers -= 1) < 0;
        return true;
      });
    } else if (s.t === 'refuse') {
      // Refused pieces come back to Rusak, as a receipt: they are no lot.
      const back = Math.min(s.qty, away);
      if (back === 0) return;
      away -= back;
      moves.push({ id, at, qty: back, kind: 'other' });
      pieces.push(...Array.from({ length: back }, () => null));
    } else {
      const out = Math.min(s.qty, pieces.length);
      if (out === 0) return;
      moves.push({ id, at, qty: -out, kind: 'other' });
      pieces = pieces.slice(out);
    }
  });
  const left = new Map<string, number>();
  for (const piece of pieces) if (piece !== null) left.set(piece, (left.get(piece) ?? 0) + 1);
  const lots = moves.filter((move) => move.kind === 'lot');
  const claimable = lots.flatMap((lot): [string, number][] =>
    left.has(lot.id) ? [[lot.id, left.get(lot.id)!]] : [],
  );
  return { moves, lots, claimable, rusak: pieces.length };
}

const input = (
  model: ReturnType<typeof walk>,
  over: Partial<ClaimPartInput> = {},
): ClaimPartInput => ({
  rusak: model.rusak,
  moves: model.moves,
  deliveries: [],
  daysOf: () => null,
  ...over,
});

const left = (lots: readonly { movementId: string; qty: number }[]) =>
  lots.map((lot) => [lot.movementId, lot.qty]);

describe('claimable lots against the piece-by-piece model', () => {
  test('the same pieces of the same lots are left', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
        const model = walk(steps);
        expect(left(claimableLots(input(model)))).toEqual(model.claimable);
      }),
      RUNS,
    );
  });

  test('never more than Rusak holds, whatever it holds, and the oldest give way first', () => {
    fc.assert(
      fc.property(
        fc.array(step, { maxLength: 30 }),
        fc.integer({ min: -3, max: 40 }),
        (steps, rusak) => {
          const model = walk(steps);
          const lots = claimableLots(input(model, { rusak }));
          const total = lots.reduce((sum, lot) => sum + lot.qty, 0);
          const unclamped = model.claimable.reduce((sum, [, qty]) => sum + qty, 0);
          expect(total).toBe(Math.max(0, Math.min(unclamped, rusak)));
          // What is left are the newest: only the oldest lot left can have lost pieces to the cap.
          const before = new Map(model.claimable);
          lots.forEach((lot, index) => {
            expect(lot.qty).toBeGreaterThan(0);
            expect(lot.qty).toBeLessThanOrEqual(before.get(lot.movementId)!);
            if (index > 0) expect(lot.qty).toBe(before.get(lot.movementId)!);
          });
        },
      ),
      RUNS,
    );
  });

  test('the order rows are read in changes nothing', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 20 }), fc.integer(), (steps, seed) => {
        const model = walk(steps);
        const shuffled = model.moves
          .map((row, index) => ({ row, key: Math.sin(seed + index * 7919) }))
          .sort((a, b) => a.key - b.key)
          .map((one) => one.row);
        expect(claimableLots(input(model, { moves: shuffled }))).toEqual(
          claimableLots(input(model)),
        );
      }),
      RUNS,
    );
  });

  test('whatever the clocks said, no more is claimable than came in as a supplier fault less what returns took', () => {
    // Device clocks differ: the same history with every movement's time shuffled. Rusak holds what
    // it holds, and a return's pieces are gone however its device stamped it.
    fc.assert(
      fc.property(fc.array(step, { maxLength: 20 }), fc.integer(), (steps, seed) => {
        const model = walk(steps);
        const skewed = model.moves.map((move, index) => ({
          ...move,
          at: Math.floor(Math.abs(Math.sin(seed + index * 104729)) * 50_000),
        }));
        const total = claimableLots(input(model, { moves: skewed }))
          .map((lot) => lot.qty)
          .reduce((a, b) => a + b, 0);
        const sum = (kind: Move['kind'], sign: 1 | -1) =>
          model.moves
            .filter((move) => move.kind === kind && Math.sign(move.qty) === sign)
            .reduce((a, move) => a + Math.abs(move.qty), 0);
        expect(total).toBeLessThanOrEqual(model.rusak);
        // A return takes claimable pieces before any other, in any order of stamps.
        const others = sum('other', 1);
        const sent = sum('return', -1);
        expect(total).toBeLessThanOrEqual(Math.max(0, sum('lot', 1) - Math.max(0, sent - others)));
      }),
      RUNS,
    );
  });

  test('a return that left before a lot went in uses none of it', () => {
    // Five store-damaged pieces went in and were returned long ago; one supplier-fault piece goes
    // in today.
    const lots = claimableLots({
      rusak: 1,
      moves: [
        { id: 'damaged', at: 500, qty: 5, kind: 'other' },
        { id: 'old', at: 1000, qty: -5, kind: 'return' },
        { id: 'new', at: 2000, qty: 1, kind: 'lot' },
      ],
      deliveries: [],
      daysOf: () => null,
    });
    expect(left(lots)).toEqual([['new', 1]]);
  });

  test('a lot stamped after the return that took it is used up: refused pieces are not claimed again', () => {
    // The technician's phone runs an hour ahead: its supplier-fault piece is stamped 13:00. The
    // counter sends it back at 12:30 by its own clock, and the supplier refuses it the next day.
    const moves: Move[] = [
      { id: 'lot', at: 13 * 3_600_000, qty: 1, kind: 'lot' },
      { id: 'return', at: 12.5 * 3_600_000, qty: -1, kind: 'return' },
    ];
    const away = { rusak: 0, moves, deliveries: [], daysOf: () => null };
    expect(claimableLots(away)).toEqual([]);
    // Back in Rusak as a refused piece: there, and not claimable a second time.
    const refused: Move = { id: 'refused', at: 36 * 3_600_000, qty: 1, kind: 'other' };
    expect(claimableLots({ ...away, rusak: 1, moves: [...moves, refused] })).toEqual([]);
    // A second supplier-fault piece that goes in afterwards is its own claim.
    const next: Move = { id: 'next', at: 40 * 3_600_000, qty: 1, kind: 'lot' };
    expect(left(claimableLots({ ...away, rusak: 2, moves: [...moves, refused, next] }))).toEqual([
      ['next', 1],
    ]);
  });

  test('store damage left in Rusak is not claimable once the supplier-fault pieces were written off', () => {
    // Two supplier-fault pieces go in, then two the store broke; a count writes two off (the
    // oldest). What Rusak still holds are the store's own.
    const moves: Move[] = [
      { id: 'lot', at: 1000, qty: 2, kind: 'lot' },
      { id: 'store', at: 2000, qty: 2, kind: 'other' },
      { id: 'count', at: 3000, qty: -2, kind: 'other' },
    ];
    expect(claimableLots({ rusak: 2, moves, deliveries: [], daysOf: () => null })).toEqual([]);
    // Moved back to stock instead, one piece: one of the lot is left.
    const back: Move[] = [...moves.slice(0, 2), { id: 'back', at: 3000, qty: -1, kind: 'other' }];
    expect(
      left(claimableLots({ rusak: 3, moves: back, deliveries: [], daysOf: () => null })),
    ).toEqual([['lot', 1]]);
  });
});

describe('supplier and deadline', () => {
  const at = (day: number, hours = 10) => storeTime(2026, 12, day, hours);
  const daysOf = (supplierId: string) => (supplierId === 'sumber' ? 7 : null);

  test('each lot keeps the last delivery on or before it, and that supplier’s days', () => {
    const lots = claimableLots({
      rusak: 10,
      moves: [
        { id: 'a', at: at(1), qty: 1, kind: 'lot' },
        { id: 'b', at: at(5), qty: 1, kind: 'lot' },
        { id: 'c', at: at(12), qty: 1, kind: 'lot' },
      ],
      deliveries: [
        { at: at(10), supplierId: 'mitra' },
        { at: at(3), supplierId: 'sumber' },
      ],
      daysOf,
    });
    expect(lots.map((lot) => [lot.movementId, lot.supplierId, lot.deadline])).toEqual([
      // Before any delivery: nobody to claim from, so the person picks, and no deadline.
      ['a', null, null],
      // Delivered on the 3rd with 7 days: through the end of the 10th.
      ['b', 'sumber', storeDayBounds(at(10)).end - 1],
      // The later delivery is the one before it; that supplier gives no days.
      ['c', 'mitra', null],
    ]);
  });

  test('a part’s own days win, and a warranty runs to the end of its last store day', () => {
    const [lot] = claimableLots({
      rusak: 1,
      moves: [{ id: 'a', at: at(4), qty: 1, kind: 'lot' }],
      deliveries: [{ at: at(3, 23), supplierId: 'sumber' }],
      daysOf: () => 1,
    });
    expect(lot!.deadline).toBe(claimDeadline(at(3, 23), 1));
    expect(lot!.deadline).toBe(storeDayBounds(at(4)).end - 1);
  });

  test('a part that only came by Kiriman takes the sending store’s last delivery before it', () => {
    const part = {
      rusak: 2,
      moves: [
        { id: 'a', at: at(6), qty: 1, kind: 'lot' as const },
        { id: 'b', at: at(12), qty: 1, kind: 'lot' as const },
      ],
      daysOf,
    };
    const elsewhere = [
      { at: at(2), supplierId: 'sumber' },
      { at: at(9), supplierId: 'mitra' },
    ];
    expect(
      claimableLots({ ...part, deliveries: [], elsewhere }).map((lot) => [
        lot.movementId,
        lot.supplierId,
        lot.deadline,
      ]),
    ).toEqual([
      ['a', 'sumber', claimDeadline(at(2), 7)],
      ['b', 'mitra', null],
    ]);
    // A delivery at this store itself comes first; without either the supplier stays unknown.
    expect(
      claimableLots({ ...part, deliveries: [{ at: at(10), supplierId: 'own' }], elsewhere }).map(
        (lot) => lot.supplierId,
      ),
    ).toEqual(['sumber', 'own']);
    expect(claimableLots({ ...part, deliveries: [] }).map((lot) => lot.supplierId)).toEqual([
      null,
      null,
    ]);
  });

  test('a claim is running out within two days, late once past, and reminded for a while', () => {
    const deadline = claimDeadline(at(1), 7);
    expect(claimDaysLeft(deadline, at(8))).toBe(0);
    expect(claimUrgency(deadline, at(5))).toBe('ok');
    expect(claimUrgency(deadline, at(8 - CLAIM_SOON_DAYS))).toBe('soon');
    expect(claimUrgency(deadline, at(8, 23))).toBe('soon');
    expect(claimUrgency(deadline, at(9, 0))).toBe('late');
    expect(claimUrgency(null, at(9))).toBe('none');

    expect(claimReminds(deadline, at(5))).toBe(false);
    expect(claimReminds(deadline, at(6))).toBe(true);
    expect(claimReminds(deadline, at(8 + CLAIM_LATE_SHOWN_DAYS))).toBe(true);
    expect(claimReminds(deadline, at(9 + CLAIM_LATE_SHOWN_DAYS))).toBe(false);
    expect(claimReminds(null, at(8))).toBe(false);
  });

  test('a return is unanswered from its 14th day while parts are still out', () => {
    const sent = at(1);
    expect(returnUnanswered(sent, 2, sent + RETURN_UNANSWERED_DAYS * DAY - 1)).toBe(false);
    expect(returnUnanswered(sent, 2, sent + RETURN_UNANSWERED_DAYS * DAY)).toBe(true);
    expect(returnUnanswered(sent, 0, sent + 40 * DAY)).toBe(false);
  });
});
