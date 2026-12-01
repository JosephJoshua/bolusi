// Two devices of one store working offline at once, money and stock, with clocks a few minutes
// apart. fast-check picks who does what and when they sync. A simulated server judges every push in
// the order it arrives with each type's rule, as push ingestion does, and keeps only what passes.
// Whatever the interleaving:
// - what the server kept folds to the same rows on a fresh device, in any order it arrives;
// - the server's book never shows more refunded than paid, a record voided twice, a drawer moved by
//   an unbalanced record, or a servisan with more parts put back than it took.
import fc from 'fast-check';
import { sql, type Kysely } from 'kysely';
import { afterEach, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { mulberry32 } from '@bolusi/test-support';

import { CASH_ACCOUNT, type CashMoveKind } from '../src/money/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/index.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const TABLES = ['money_entries', 'money_lines', 'inventory_movements', 'inventory_items'] as const;

async function dump(db: Kysely<never>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) {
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

type Dev = 0 | 1;
type Step =
  | { t: 'sync'; dev: Dev }
  | { t: 'pay'; dev: Dev; amount: number }
  | { t: 'voidPay'; dev: Dev; pick: number }
  | { t: 'refund'; dev: Dev; amount: number }
  | { t: 'move'; dev: Dev; kind: CashMoveKind; amount: number }
  | { t: 'voidMove'; dev: Dev; pick: number }
  | { t: 'count'; dev: Dev; counted: number }
  | { t: 'adjust'; dev: Dev }
  | { t: 'take'; dev: Dev; qty: number }
  | { t: 'putBack'; dev: Dev; qty: number }
  | { t: 'stockCount'; dev: Dev; counted: number };

const dev = fc.constantFrom<Dev>(0, 1);
const rupiah = fc.integer({ min: 1, max: 200 }).map((n) => n * 1_000);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ t: fc.constant('sync' as const), dev }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('pay' as const), dev, amount: rupiah }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('voidPay' as const), dev, pick: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('refund' as const), dev, amount: rupiah }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('move' as const),
      dev,
      kind: fc.constantFrom<CashMoveKind>('withdrawal', 'float', 'income', 'expense'),
      amount: rupiah,
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('voidMove' as const), dev, pick: fc.nat() }) },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('count' as const),
      dev,
      counted: fc.integer({ min: 0, max: 500 }).map((n) => n * 1_000),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('adjust' as const), dev }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('take' as const),
      dev,
      qty: fc.integer({ min: 1, max: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('putBack' as const),
      dev,
      qty: fc.integer({ min: 1, max: 3 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('stockCount' as const),
      dev,
      counted: fc.integer({ min: 0, max: 10 }),
    }),
  },
);

async function attempt(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}

/** The simulated server: judges each pushed op by its rule against what it kept, in arrival order. */
class Server {
  readonly kept: SignedOperation[] = [];
  private readonly seen = new Set<string>();
  constructor(private readonly records: RepairHarness) {}

  async push(ops: readonly SignedOperation[]): Promise<void> {
    for (const op of ops) {
      if (this.seen.has(op.id)) continue;
      this.seen.add(op.id);
      const judged = op.type.startsWith('money.') || op.type.startsWith('inventory.');
      if (judged) {
        try {
          await this.records.checkRule(op);
        } catch (error) {
          if (error instanceof DomainError) continue;
          throw error;
        }
      }
      this.kept.push(op);
      await this.records.deliverPulled(op, this.kept.length);
    }
  }
}

async function runSteps(seed: number, steps: readonly Step[]): Promise<void> {
  const a = await openRepairHarness(seed);
  open.push(a);
  const shared = {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  };
  const owner = a.ownerId;

  // Set up on A: one servisan in work and one part in stock, synced to B before both go offline.
  const { ticketId, ticketNumber } = (await a.run('openTicket', intake(a), a.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await a.run('startWork', { ticketId, beforePhotos: [a.photo(1)] }, a.technicianId);
  const { itemId } = (await a.runInventory(
    'addItem',
    { name: 'LCD A14', code: null, fits: [] },
    a.storeOwnerId,
  )) as { itemId: string };
  await a.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, a.storeOwnerId);
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
  const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };

  const b = await openRepairHarness(seed + 1, shared);
  open.push(b);
  const serverRecords = await openRepairHarness(seed + 2, shared);
  open.push(serverRecords);
  const server = new Server(serverRecords);
  const devices = [a, b] as const;
  const pulled = [0, 0];

  const sync = async (d: Dev) => {
    const h = devices[d];
    await server.push(await h.ownOps());
    const mine = new Set((await h.ownOps()).map((op) => op.id));
    for (const op of server.kept.slice(pulled[d])) {
      pulled[d] = pulled[d]! + 1;
      if (!mine.has(op.id)) await h.deliverPulled(op, pulled[d]!);
    }
  };
  await sync(0);
  await sync(1);

  const payments: string[] = [];
  const moves: string[] = [];
  const counts: string[] = [];

  for (const s of steps) {
    const h = devices[s.dev];
    h.advance(1_000);
    switch (s.t) {
      case 'sync':
        await sync(s.dev);
        break;
      case 'pay': {
        const done = (await attempt(() =>
          h.money(
            'receivePayments',
            {
              document,
              payments: [{ account: CASH_ACCOUNT, amount: s.amount, tendered: s.amount }],
            },
            owner,
          ),
        )) as { entryIds: string[] } | null;
        if (done !== null) payments.push(...done.entryIds);
        break;
      }
      case 'voidPay':
        if (payments.length > 0) {
          await attempt(() =>
            h.money(
              'voidPayment',
              { entryId: payments[s.pick % payments.length]!, reason: 'Salah' },
              owner,
            ),
          );
        }
        break;
      case 'refund':
        await attempt(() =>
          h.money(
            'refund',
            { document, account: CASH_ACCOUNT, amount: s.amount, reason: 'Batal', reference: null },
            owner,
          ),
        );
        break;
      case 'move': {
        const done = (await attempt(() =>
          h.money(
            'moveCash',
            {
              kind: s.kind,
              amount: s.amount,
              reason: 'Uji',
              receipt: s.kind === 'expense' ? h.photo(30) : null,
            },
            owner,
          ),
        )) as { entryId: string } | null;
        if (done !== null) moves.push(done.entryId);
        break;
      }
      case 'voidMove':
        if (moves.length > 0) {
          await attempt(() =>
            h.money(
              'voidCashMove',
              { entryId: moves[s.pick % moves.length]!, reason: 'Salah' },
              owner,
            ),
          );
        }
        break;
      case 'count': {
        const done = (await attempt(() => h.money('countCash', { counted: s.counted }, owner))) as {
          entryId: string;
        } | null;
        if (done !== null) counts.push(done.entryId);
        break;
      }
      case 'adjust': {
        const row = (await h.moneyQuery('cashDrawer', { counts: 1 }, owner)).rows[0];
        const latest = row?.counts[0];
        if (latest !== undefined && latest.difference !== 0) {
          await attempt(() =>
            h.money(
              'adjustCash',
              { amount: latest.difference, countId: latest.id, reason: 'Selisih' },
              owner,
            ),
          );
        }
        break;
      }
      case 'take':
        await attempt(() =>
          h.runInventory('takePart', { itemId, qty: s.qty, use }, h.technicianId),
        );
        break;
      case 'putBack':
        await attempt(() =>
          h.runInventory('putBackPart', { itemId, qty: s.qty, use, rusak: false }, h.technicianId),
        );
        break;
      case 'stockCount':
        await attempt(() =>
          h.runInventory(
            'countStock',
            { counts: [{ itemId, counted: s.counted }], note: 'Hitung ulang' },
            a.storeOwnerId,
          ),
        );
        break;
    }
  }
  await sync(0);
  await sync(1);
  await sync(0);

  // The server's book holds together.
  const db = serverRecords.db;
  const unbalanced = await sql<{ entry: string }>`
    SELECT entry_id AS entry FROM money_lines GROUP BY entry_id HAVING SUM(debit) <> SUM(credit)
  `.execute(db);
  expect(unbalanced.rows).toEqual([]);
  const money = (
    await serverRecords.moneyQuery('documentMoney', { kind: document.kind, id: document.id }, owner)
  ).rows[0];
  const paidIn = money.entries
    .filter(
      (e: { kind: string; voidedAt: number | null }) =>
        e.kind === 'payment_received' && e.voidedAt === null,
    )
    .reduce((sum: number, e: { amount: number }) => sum + e.amount, 0);
  const refunded = money.entries
    .filter((e: { kind: string }) => e.kind === 'refund_paid')
    .reduce((sum: number, e: { amount: number }) => sum + e.amount, 0);
  expect(refunded).toBeLessThanOrEqual(paidIn);
  const voids = server.kept.filter((op) => op.type.endsWith('_voided'));
  expect(new Set(voids.map((op) => op.entityId)).size).toBe(voids.length);
  const adjusted = server.kept.filter((op) => op.type === 'money.cash_adjusted');
  const settled = adjusted.map((op) => (op.payload as { countId: string }).countId);
  expect(new Set(settled).size).toBe(settled.length);
  const parts = (
    await serverRecords.queryInventory(
      'partsForUse',
      { useKind: 'repair_ticket', useId: ticketId },
      owner,
    )
  ).rows[0] as { parts: readonly { itemId: string; out: number }[] } | undefined;
  for (const p of parts?.parts ?? []) expect(p.out).toBeGreaterThanOrEqual(0);

  // What the server kept folds the same on a fresh device, in any order.
  const expected = await dump(db as unknown as Kysely<never>);
  const fresh = await openRepairHarness(seed + 3, shared);
  open.push(fresh);
  let arrival = 1;
  for (const op of shuffled(server.kept, seed)) await fresh.deliverPulled(op, arrival++);
  expect(await dump(fresh.db as unknown as Kysely<never>)).toStrictEqual(expected);

  // With nothing refused, both devices end where the server is.
  if (server.kept.length === (await a.ownOps()).length + (await b.ownOps()).length) {
    expect(await dump(a.db as unknown as Kysely<never>)).toStrictEqual(expected);
    expect(await dump(b.db as unknown as Kysely<never>)).toStrictEqual(expected);
  }
}

test('two devices offline at once: the server keeps a consistent book that folds the same anywhere', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 9_000 }),
      fc.array(step, { minLength: 1, maxLength: 40, size: 'max' }),
      (seed, steps) =>
        runSteps(seed, steps).finally(async () => {
          for (const h of open.splice(0)) await h.close();
        }),
    ),
    { numRuns: Number(process.env.MODEL_RUNS ?? 10) },
  );
}, 600_000);

test('a void from a phone whose clock runs behind still cancels the record it saw', async () => {
  const behind = await openRepairHarness(7_001);
  open.push(behind);
  const shared = {
    tenantId: behind.tenantId,
    storeId: behind.storeId,
    users: [
      behind.cashierId,
      behind.technicianId,
      behind.technician2Id,
      behind.zeroUserId,
      behind.ownerId,
      behind.storeOwnerId,
    ],
  };
  // The second harness's clock starts about 16 minutes ahead of the first's.
  const ahead = await openRepairHarness(7_002, shared);
  open.push(ahead);
  const { entryId } = (await ahead.money(
    'moveCash',
    { kind: 'float', amount: 50_000, reason: 'Modal' },
    ahead.ownerId,
  )) as { entryId: string };
  let arrival = 1;
  for (const op of await ahead.ownOps()) await behind.deliverPulled(op, arrival++);

  await behind.money('voidCashMove', { entryId, reason: 'Salah ketik' }, behind.ownerId);
  const voided = (await behind.ownOps()).find((op) => op.type === 'money.cash_move_voided')!;
  const moved = (await ahead.ownOps()).find((op) => op.type === 'money.cash_moved')!;
  expect(voided.timestamp).toBeGreaterThan(moved.timestamp);
  expect((await behind.moneyQuery('cashDrawer', {}, behind.ownerId)).rows[0].expected).toBe(0);
  // Voiding it again is refused: the device holds it voided.
  await expect(
    behind.money('voidCashMove', { entryId, reason: 'Lagi' }, behind.ownerId),
  ).rejects.toBeInstanceOf(DomainError);

  await ahead.deliverPulled(voided, 100);
  expect((await ahead.moneyQuery('cashDrawer', {}, ahead.ownerId)).rows[0].expected).toBe(0);
});
