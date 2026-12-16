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
  | { readonly t: 'refuse'; readonly qty: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ t: fc.constant('supplier' as const), qty: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ t: fc.constant('store' as const), qty: fc.integer({ min: 1, max: 4 }) }),
  fc.record({ t: fc.constant('send' as const), qty: fc.integer({ min: 1, max: 6 }) }),
  fc.record({ t: fc.constant('refuse' as const), qty: fc.integer({ min: 1, max: 3 }) }),
);

/**
 * The reference: Rusak as single pieces. A supplier-fault move adds claimable pieces of its lot; a
 * store-fault move, or pieces a supplier refused, add pieces that are never claimable. A return
 * takes the oldest claimable pieces first, then the others, and never more than Rusak holds.
 */
function walk(steps: readonly Step[]) {
  const lots: { id: string; at: number; qty: number }[] = [];
  const sent: { id: string; at: number; qty: number }[] = [];
  const left = new Map<string, number>();
  let other = 0;
  let away = 0;
  steps.forEach((s, index) => {
    const at = (index + 1) * 1000;
    const id = `m${String(index).padStart(3, '0')}`;
    if (s.t === 'supplier') {
      lots.push({ id, at, qty: s.qty });
      left.set(id, s.qty);
    } else if (s.t === 'store') {
      other += s.qty;
    } else if (s.t === 'send') {
      const held = [...left.values()].reduce((a, b) => a + b, 0) + other;
      let out = Math.min(s.qty, held);
      if (out === 0) return;
      sent.push({ id, at, qty: out });
      away += out;
      for (const lot of lots) {
        const used = Math.min(left.get(lot.id)!, out);
        left.set(lot.id, left.get(lot.id)! - used);
        out -= used;
      }
      other -= out;
    } else {
      // Refused pieces come back to Rusak, as a receipt: they are no lot.
      const back = Math.min(s.qty, away);
      away -= back;
      other += back;
    }
  });
  const claimable = [...left.entries()].filter(([, qty]) => qty > 0);
  return { lots, sent, claimable, rusak: claimable.reduce((a, [, q]) => a + q, 0) + other };
}

const input = (
  model: ReturnType<typeof walk>,
  over: Partial<ClaimPartInput> = {},
): ClaimPartInput => ({
  rusak: model.rusak,
  lots: model.lots,
  sent: model.sent,
  deliveries: [],
  daysOf: () => null,
  ...over,
});

describe('claimable lots against the piece-by-piece model', () => {
  test('the same pieces of the same lots are left', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
        const model = walk(steps);
        expect(claimableLots(input(model)).map((lot) => [lot.movementId, lot.qty])).toEqual(
          model.claimable,
        );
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
          // What is left are the newest: a lot that lost pieces has nothing older than it left.
          const original = new Map(model.lots.map((lot) => [lot.id, lot.qty]));
          lots.forEach((lot, index) => {
            expect(lot.qty).toBeGreaterThan(0);
            expect(lot.qty).toBeLessThanOrEqual(original.get(lot.movementId)!);
            if (index > 0) expect(lot.qty).toBe(original.get(lot.movementId)!);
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
        const shuffle = <T>(rows: readonly T[]): T[] =>
          rows
            .map((row, index) => ({ row, key: Math.sin(seed + index * 7919) }))
            .sort((a, b) => a.key - b.key)
            .map((one) => one.row);
        expect(
          claimableLots(input(model, { lots: shuffle(model.lots), sent: shuffle(model.sent) })),
        ).toEqual(claimableLots(input(model)));
      }),
      RUNS,
    );
  });

  test('with every return after every move in, it is the agreed sum: in less sent, within Rusak', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 5 }), { maxLength: 8 }),
        fc.array(fc.integer({ min: 1, max: 5 }), { maxLength: 8 }),
        fc.integer({ min: 0, max: 40 }),
        (ins, outs, rusak) => {
          const lots = ins.map((qty, i) => ({ id: `a${String(i)}`, at: i + 1, qty }));
          const sent = outs.map((qty, i) => ({ id: `b${String(i)}`, at: 100 + i, qty }));
          const total = claimableLots({ rusak, lots, sent, deliveries: [], daysOf: () => null })
            .map((lot) => lot.qty)
            .reduce((a, b) => a + b, 0);
          const sum = (rows: readonly number[]) => rows.reduce((a, b) => a + b, 0);
          expect(total).toBe(Math.max(0, Math.min(sum(ins) - sum(outs), rusak)));
        },
      ),
      RUNS,
    );
  });

  test('a return that left before a lot went in uses none of it', () => {
    // Five store-damaged pieces were returned long ago; one supplier-fault piece goes in today.
    const lots = claimableLots({
      rusak: 1,
      lots: [{ id: 'new', at: 2000, qty: 1 }],
      sent: [{ id: 'old', at: 1000, qty: 5 }],
      deliveries: [],
      daysOf: () => null,
    });
    expect(lots.map((lot) => [lot.movementId, lot.qty])).toEqual([['new', 1]]);
  });
});

describe('supplier and deadline', () => {
  const at = (day: number, hours = 10) => storeTime(2026, 12, day, hours);
  const daysOf = (supplierId: string) => (supplierId === 'sumber' ? 7 : null);

  test('each lot keeps the last delivery on or before it, and that supplier’s days', () => {
    const lots = claimableLots({
      rusak: 10,
      lots: [
        { id: 'a', at: at(1), qty: 1 },
        { id: 'b', at: at(5), qty: 1 },
        { id: 'c', at: at(12), qty: 1 },
      ],
      sent: [],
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
      lots: [{ id: 'a', at: at(4), qty: 1 }],
      sent: [],
      deliveries: [{ at: at(3, 23), supplierId: 'sumber' }],
      daysOf: () => 1,
    });
    expect(lot!.deadline).toBe(claimDeadline(at(3, 23), 1));
    expect(lot!.deadline).toBe(storeDayBounds(at(4)).end - 1);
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
