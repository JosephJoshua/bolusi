// The weekly check on a made-up year. The engine names no field, module or kind of work: each problem
// here is only one example of what learning the usual has to bring up, and none is a rule in it.
import { describe, expect, it } from 'vitest';

import { caseKey, strongest, type Case } from './find.js';
import { casesIn, idOf, madeUpYear, SHOPS, type MadeUpOp, type Plant } from './made-up-shop.js';

const [BUSY, MIDDLE, SMALL] = SHOPS.map(({ id }) => id) as [string, string, string];

const found = async (seed: number, plant?: Plant): Promise<Case[]> =>
  strongest(await casesIn(madeUpYear(seed, plant)));
const about = (cases: readonly Case[], type: string, storeId: string): Case[] =>
  cases.filter((one) => one.type === type && one.whom.storeId === storeId);

let extra = 9_000_000;
const newId = (): string => idOf((extra += 1));
/** The servisan a change is of. */
const ticketOf = ({ entityId, payload }: MadeUpOp): string =>
  (payload['document'] as { id: string } | undefined)?.id ?? entityId;

describe('what stands out in a year', () => {
  it.each([3, 7, 10])('hardly anything when nothing is wrong (year %i)', async (seed) => {
    // Its stores differ in size and habits, prices rise, staff join, and two weeks have holidays.
    expect((await found(seed)).length).toBeLessThanOrEqual(1);
  });

  it('several problems at once, each with the changes behind it', async () => {
    const cases = await found(2, (op, ago, random) => {
      const { type, storeId, userId, payload } = op;
      // Entered three times over two days, and the copies cancelled.
      if (type === 'repair.ticket_opened' && storeId === MIDDLE && (ago === 5 || ago === 6)) {
        return [
          op,
          ...[1, 2].flatMap((n): MadeUpOp[] => {
            const entityId = newId();
            const at = op.at + n * 60_000;
            return [
              {
                ...op,
                entityId,
                at,
                payload: { ...payload, ticketNumber: `X${entityId.slice(-6)}` },
              },
              {
                ...op,
                type: 'repair.ticket_cancelled',
                entityId,
                at: at + 200_000,
                payload: { reason: '', fee: 0 },
              },
            ];
          }),
        ];
      }
      // Cash short every third evening for two months.
      if (type === 'money.cash_counted' && storeId === SMALL && ago < 60 && ago % 3 === 0) {
        return [{ ...op, payload: { ...payload, difference: -150_000 } }];
      }
      // One person charges a quarter less than anyone does for the same work.
      if (type === 'repair.ticket_opened' && userId === idOf(12) && ago < 60) {
        const lines = payload['quoteLines'] as { amount: number }[];
        return [
          {
            ...op,
            payload: {
              ...payload,
              quoteLines: lines.map((line) => ({
                ...line,
                amount: Math.round(line.amount * 0.75),
              })),
            },
          },
        ];
      }
      // A kind of change added this autumn, with a field nobody told the check about.
      if (type === 'repair.device_returned') {
        const deposit = storeId === BUSY && ago < 7 && random() < 0.5 ? 0 : 200_000;
        return ago > 90
          ? [op]
          : [op, { ...op, type: 'loan.phone_lent', entityId: newId(), payload: { deposit } }];
      }
      return [op];
    });

    const copies = about(cases, 'repair.ticket_opened', MIDDLE);
    expect(copies[0]?.what).toContain('@same=today');
    expect(copies[0]?.ids.length).toBe(copies[0]?.seen);
    expect(about(cases, 'repair.ticket_cancelled', MIDDLE)).not.toHaveLength(0);
    expect(about(cases, 'money.cash_counted', SMALL)[0]?.what.join()).toContain('difference');
    const cheap = about(cases, 'repair.ticket_opened', BUSY)[0]!;
    expect(cheap.whom.userId).toBe(idOf(12));
    expect(cheap.what.join()).toContain('quoteLines[].amount');
    // It found by itself that a price goes with the work and the phone.
    expect([...cheap.similarBy].sort()).toEqual(['device.model', 'repairTypes[].item']);
    expect(about(cases, 'loan.phone_lent', BUSY)[0]?.what).toEqual(['deposit=0']);
  });

  it('days with nothing, a DP that a cancelled servisan kept, a note, and a slow decline', async () => {
    const cases = await found(3, (op, ago, random) => {
      const { type, storeId, payload } = op;
      if (storeId === MIDDLE && (ago === 5 || ago === 6)) return [];
      if (type === 'repair.ticket_cancelled' && storeId === MIDDLE && ago < 91) {
        const document = { kind: 'repair_ticket', id: op.entityId, label: '' };
        return [
          {
            ...op,
            type: 'money.payment_received',
            at: op.at - 3_600_000,
            entityId: newId(),
            payload: { amount: 100_000, account: 'drawer', document },
          },
          { ...op, payload: { ...payload, reason: '' } },
        ];
      }
      if (type === 'repair.ticket_opened' && storeId === SMALL && ago <= 7 && random() < 0.3) {
        return [{ ...op, payload: { ...payload, intakeNotes: 'baterai di rak hilang' } }];
      }
      // A third fewer servisan over the last half year, a little less every week.
      const drawn = ((parseInt(ticketOf(op).slice(-6), 16) * 7_919) % 1_000) / 1_000;
      return storeId === BUSY && drawn < 0.33 * Math.max(0, 1 - ago / 182) ? [] : [op];
    });

    expect(about(cases, 'repair.ticket_opened', MIDDLE)[0]).toMatchObject({
      kind: 'silent',
      similarBy: ['4', '5'],
    });
    const kept = about(cases, 'repair.ticket_cancelled', MIDDLE)[0]!;
    expect(kept.seen).toBeGreaterThan(20);
    expect(about(cases, 'repair.ticket_opened', SMALL)[0]?.what).toContain(
      'intakeNotes=baterai di rak hilang',
    );
    expect(cases.some(({ kind, what }) => kind === 'trend' && what[0] === 'falling')).toBe(true);
  });

  it('nothing already looked into lately', async () => {
    const plant: Plant = (op, ago) =>
      op.type === 'money.cash_counted' && op.storeId === SMALL && ago < 60 && ago % 3 === 0
        ? [{ ...op, payload: { ...op.payload, difference: -150_000 } }]
        : [op];
    const all = await casesIn(madeUpYear(2, plant));
    const [first, ...others] = strongest(all);
    const seen = { keys: new Set<string>(), ids: new Set(first!.ids) };
    expect(strongest(all, seen).map(caseKey)).toEqual(others.map(caseKey));
    const known = { keys: new Set(all.map(caseKey)), ids: new Set<string>() };
    expect(strongest(all, known)).toEqual([]);
  });

  it('every case, those crowding one kind of work after the others', () => {
    const one = (n: number, z: number, type = 'repair.ticket_opened'): Case => ({
      kind: 'share',
      type,
      whom: { storeId: BUSY, userId: null },
      days: 7,
      what: [`mark=${String(n)}`],
      against: 'past',
      similarBy: [],
      seen: 9,
      of: 20,
      usual: 0.1,
      z,
      rupiah: 0,
      ids: [`${type}-${String(n)}`],
    });
    const many = Array.from({ length: 20 }, (_, n) => one(n, 11 - n / 10));
    const weaker = one(99, 5, 'money.cash_counted');
    const order = strongest([...many, weaker]);
    expect(order).toHaveLength(21);
    expect(order.indexOf(weaker)).toBe(3);
  });
});
