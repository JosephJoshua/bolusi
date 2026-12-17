// Model-based test of the stock ledger. fast-check generates what a store does with its parts:
// counts (up or down, with a note when they lower stock), parts taken for two servisan and put back
// on the shelf or into Rusak, and parts set aside into Rusak and brought back. Each step runs
// through the real commands, rules, appliers and queries on SQLite; a reference model says what
// every part's stock, Rusak and each servisan's parts out must then read, and which put-backs the
// rules refuse. The ops are then replayed onto a fresh device in order (each judged by its rule
// first, as the server judges a push) and shuffled, and both must fold to the same stock rows.
import fc from 'fast-check';
import { sql, type Kysely } from 'kysely';
import { afterEach, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { mulberry32 } from '@bolusi/test-support';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const STOCK_TABLES = ['inventory_items', 'inventory_movements'] as const;

async function dump(db: Kysely<never>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of STOCK_TABLES) {
    const rows = await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(table)}`.execute(db);
    out[table] = rows.rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort();
  }
  return out;
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const prng = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(prng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

type PartIx = 0 | 1 | 2;
type UseIx = 0 | 1;
type Step =
  | { t: 'count'; part: PartIx; counted: number }
  | { t: 'take'; part: PartIx; use: UseIx; qty: number }
  | { t: 'putBack'; part: PartIx; use: UseIx; qty: number; rusak: boolean }
  | { t: 'toRusak'; part: PartIx; qty: number }
  | { t: 'fromRusak'; part: PartIx; qty: number };

const part = fc.constantFrom<PartIx>(0, 1, 2);
const use = fc.constantFrom<UseIx>(0, 1);
const qty = fc.integer({ min: 1, max: 6 });
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('count' as const),
      part,
      counted: fc.integer({ min: 0, max: 20 }),
    }),
  },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('take' as const), part, use, qty }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('putBack' as const),
      part,
      use,
      qty,
      rusak: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('toRusak' as const), part, qty }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('fromRusak' as const), part, qty }) },
);

async function refused(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    if (error instanceof DomainError) return true;
    throw error;
  }
}

async function runSteps(seed: number, steps: readonly Step[]): Promise<void> {
  const h = await openRepairHarness(seed);
  open.push(h);
  const counter = h.storeOwnerId;
  const parts: string[] = [];
  for (const name of ['LCD A14', 'Baterai Redmi 9', 'Flex charger']) {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [] },
      counter,
    )) as {
      itemId: string;
    };
    parts.push(itemId);
  }
  const uses: { kind: 'repair_ticket'; id: string; label: string }[] = [];
  for (const name of ['Yohanis Wenda', 'Mama Wenda']) {
    const { ticketId, ticketNumber } = (await h.run(
      'openTicket',
      intake(h, { customer: { name, phone: '0812 4455 6677' } }),
      h.cashierId,
    )) as { ticketId: string; ticketNumber: string };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    uses.push({ kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber });
  }

  // The model: each part's stock and Rusak, and what each servisan has out of it.
  const stock = [0, 0, 0];
  const rusak = [0, 0, 0];
  const out = [
    [0, 0, 0],
    [0, 0, 0],
  ];

  for (const [n, s] of steps.entries()) {
    const why = `step ${n}: ${JSON.stringify(s)}`;
    const itemId = parts[s.part]!;
    switch (s.t) {
      case 'count': {
        const lowers = s.counted < stock[s.part]!;
        expect(
          await refused(() =>
            h.runInventory(
              'countStock',
              { counts: [{ itemId, counted: s.counted }], note: lowers ? 'Hilang' : null },
              counter,
            ),
          ),
          why,
        ).toBe(false);
        stock[s.part] = s.counted;
        break;
      }
      case 'take': {
        expect(
          await refused(() =>
            h.runInventory('takePart', { itemId, qty: s.qty, use: uses[s.use]! }, h.technicianId),
          ),
          why,
        ).toBe(false);
        stock[s.part]! -= s.qty;
        out[s.use]![s.part]! += s.qty;
        break;
      }
      case 'putBack': {
        const accepts = s.qty <= out[s.use]![s.part]!;
        expect(
          await refused(() =>
            h.runInventory(
              'putBackPart',
              {
                itemId,
                qty: s.qty,
                use: uses[s.use]!,
                rusak: s.rusak,
                // Damaged goes back with what was wrong (owner decision 2026-12-09).
                note: s.rusak ? 'Layar bergaris' : '',
                // And with whose fault it is (owner decision 2026-12-16).
                cause: s.rusak ? 'supplier' : null,
              },
              h.technicianId,
            ),
          ),
          why,
        ).toBe(!accepts);
        if (accepts) {
          out[s.use]![s.part]! -= s.qty;
          if (s.rusak) rusak[s.part]! += s.qty;
          else stock[s.part]! += s.qty;
        }
        break;
      }
      case 'toRusak':
      case 'fromRusak': {
        // Setting parts aside takes only what the stock holds; bringing them back only what Rusak
        // holds.
        const accepts = s.qty <= (s.t === 'toRusak' ? stock[s.part]! : rusak[s.part]!);
        expect(
          await refused(() =>
            h.runInventory(
              s.t === 'toRusak' ? 'moveToRusak' : 'moveFromRusak',
              s.t === 'toRusak'
                ? { itemId, qty: s.qty, note: 'Uji', cause: 'store' }
                : { itemId, qty: s.qty, note: 'Uji' },
              h.ownerId,
            ),
          ),
          why,
        ).toBe(!accepts);
        if (!accepts) break;
        const sign = s.t === 'toRusak' ? 1 : -1;
        stock[s.part]! -= sign * s.qty;
        rusak[s.part]! += sign * s.qty;
        break;
      }
    }

    for (const [i, id] of parts.entries()) {
      const row = (await h.queryInventory('getItem', { itemId: id }, h.ownerId)).rows[0];
      expect({ onHand: row.onHand, rusak: row.rusak }, `${why}: part ${i}`).toEqual({
        onHand: stock[i],
        rusak: rusak[i],
      });
    }
    for (const [u, servisan] of uses.entries()) {
      const used = (
        await h.queryInventory(
          'partsForUse',
          { useKind: 'repair_ticket', useId: servisan.id },
          h.ownerId,
        )
      ).rows[0] as { parts: readonly { itemId: string; out: number }[] } | undefined;
      for (const [i, id] of parts.entries()) {
        const shown = used?.parts.find((p) => p.itemId === id)?.out ?? 0;
        expect(shown, `${why}: servisan ${u} part ${i}`).toBe(out[u]![i]);
      }
    }
  }

  await replays(h, seed);
}

async function replays(a: RepairHarness, seed: number): Promise<void> {
  const ops: SignedOperation[] = await a.ownOps();
  const expected = await dump(a.db as unknown as Kysely<never>);
  const shared = {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  };
  const judged = await openRepairHarness(seed + 1, shared);
  open.push(judged);
  let arrival = 1;
  for (const op of ops) {
    if (op.type.startsWith('inventory.')) {
      await expect(judged.checkRule(op), `${op.type} ${op.entityId}`).resolves.toBeUndefined();
    }
    await judged.deliverPulled(op, arrival++);
  }
  expect(await dump(judged.db as unknown as Kysely<never>)).toStrictEqual(expected);

  const reordered = await openRepairHarness(seed + 2, shared);
  open.push(reordered);
  arrival = 1;
  for (const op of shuffled(ops, seed)) await reordered.deliverPulled(op, arrival++);
  expect(await dump(reordered.db as unknown as Kysely<never>)).toStrictEqual(expected);
}

test('the stock book matches a reference model, and replays to the same rows in any order', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 9_000 }),
      fc.array(step, { minLength: 1, maxLength: 30, size: 'max' }),
      (seed, steps) =>
        runSteps(seed, steps).finally(async () => {
          for (const h of open.splice(0)) await h.close();
        }),
    ),
    { numRuns: Number(process.env.MODEL_RUNS ?? 15) },
  );
}, 600_000);
