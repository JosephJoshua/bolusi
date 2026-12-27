// Model-based test of the money ledger. fast-check generates sequences of what an owner does at the
// counter (payments in three ways, voids, refunds, every kind of cash move, counts and their
// settling) across two drawers, a bank account and two servisan. Each step runs through the real
// commands, rules, appliers and queries on SQLite, and a small reference model says what the book
// must then show: each drawer's and the bank's balance, what each servisan was paid, and which steps
// the rules must refuse. After the run the same ops are replayed onto a fresh device in the order
// they were written, each judged first by its rule as the server would, and again in a shuffled
// order, and both must fold to the same money rows.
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

const MONEY_TABLES = ['money_entries', 'money_lines', 'money_accounts'] as const;

async function dump(db: Kysely<never>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of MONEY_TABLES) {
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

// ── what the generator picks ───────────────────────────────────────────────────────────────────

/** 0: the main drawer, 1: a second drawer, 2: the store's bank account. */
type Place = 0 | 1 | 2;
type Step =
  | { t: 'pay'; doc: 0 | 1; via: Place; amount: number }
  | { t: 'voidPay'; pick: number }
  | { t: 'refund'; doc: 0 | 1; via: Place; amount: number }
  | { t: 'move'; kind: CashMoveKind; from: 0 | 1; amount: number }
  | { t: 'voidMove'; pick: number }
  | { t: 'count'; drawer: 0 | 1; off: number }
  | { t: 'adjust'; drawer: 0 | 1 };

const rupiah = fc.integer({ min: 1, max: 400 }).map((n) => n * 1_000);
const drawerIx = fc.constantFrom<0 | 1>(0, 1);
const place = fc.constantFrom<Place>(0, 1, 2);
const doc = fc.constantFrom<0 | 1>(0, 1);

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ t: fc.constant('pay' as const), doc, via: place, amount: rupiah }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('voidPay' as const), pick: fc.nat() }) },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant('refund' as const), doc, via: place, amount: rupiah }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('move' as const),
      kind: fc.constantFrom<CashMoveKind>(
        'withdrawal',
        'expense',
        'deposit',
        'transfer',
        'float',
        'income',
      ),
      from: drawerIx,
      amount: rupiah,
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('voidMove' as const), pick: fc.nat() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('count' as const),
      drawer: drawerIx,
      off: fc.integer({ min: -20, max: 20 }).map((n) => n * 1_000),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('adjust' as const), drawer: drawerIx }) },
);

// ── the reference model ────────────────────────────────────────────────────────────────────────

interface Payment {
  id: string;
  doc: number;
  account: string;
  amount: number;
  voided: boolean;
}
interface Move {
  id: string;
  /** Each drawer or account it touched, and by how much. */
  effects: Map<string, number>;
  /** Drawers whose later settled count stops its void. */
  drawers: string[];
  seq: number;
  voided: boolean;
}
interface Count {
  id: string;
  drawer: string;
  counted: number;
  seq: number;
  settled: boolean;
}

class Model {
  readonly balance = new Map<string, number>();
  readonly payments: Payment[] = [];
  readonly moves: Move[] = [];
  readonly counts: Count[] = [];
  /** Accounts whose book ever moved, and drawers ever counted. */
  readonly touched = new Set<string>();
  /** Per servisan: refunds given, and charges taken off by a refund beyond the credit. */
  readonly refunded = [0, 0];
  readonly reduced = [0, 0];
  readonly charged = [0, 0];
  /** Per servisan: its quoted price, which a DP before the charge never goes past. */
  readonly price = [0, 0];
  seq = 0;

  bal(account: string): number {
    return this.balance.get(account) ?? 0;
  }
  add(account: string, amount: number): void {
    this.touched.add(account);
    this.balance.set(account, this.bal(account) + amount);
  }
  paidIn(doc: number, account?: string): number {
    return this.payments
      .filter((p) => p.doc === doc && !p.voided && (account === undefined || p.account === account))
      .reduce((sum, p) => sum + p.amount, 0);
  }
  refundedThrough: Map<string, number>[] = [new Map(), new Map()];
  settledAfter(drawer: string, seq: number): boolean {
    return this.counts.some((c) => c.drawer === drawer && c.settled && c.seq > seq);
  }
}

// ── one run ────────────────────────────────────────────────────────────────────────────────────

async function refused(
  run: () => Promise<unknown>,
): Promise<{ refused: boolean; result: unknown }> {
  try {
    return { refused: false, result: await run() };
  } catch (error) {
    if (error instanceof DomainError) return { refused: true, result: error };
    throw error;
  }
}

async function runSteps(seed: number, steps: readonly Step[]): Promise<void> {
  const h = await openRepairHarness(seed);
  open.push(h);
  const owner = h.ownerId;
  const { drawer } = (await h.money('saveDrawer', { name: 'Laci aksesoris' }, owner)) as {
    drawer: string;
  };
  const { accountId } = (await h.money(
    'saveAccount',
    { kind: 'transfer', name: 'BRI toko' },
    owner,
  )) as {
    accountId: string;
  };
  const bank = `account:${accountId}`;
  const drawers = [CASH_ACCOUNT, drawer];
  const places = [CASH_ACCOUNT, drawer, bank];
  const docs: { kind: string; id: string; label: string }[] = [];
  for (const name of ['Yohanis Wenda', 'Mama Wenda']) {
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, { customer: { name, phone: '0812 4455 6677' } }),
      h.cashierId,
    )) as { ticketId: string };
    docs.push({ kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: name });
  }

  const m = new Model();
  for (const [i, d] of docs.entries()) {
    const money = (await h.moneyQuery('documentMoney', { kind: d.kind, id: d.id }, owner)).rows[0];
    m.charged[i] = money.charged;
    const ticket = await h.db
      .selectFrom('repairTickets')
      .select('quoteTotal')
      .where('id', '=', d.id)
      .executeTakeFirstOrThrow();
    m.price[i] = Number(ticket.quoteTotal);
    expect(money.paid).toBe(0);
  }

  const context = (s: Step, n: number) => `step ${n}: ${JSON.stringify(s)}`;

  for (const [n, s] of steps.entries()) {
    const why = context(s, n);
    m.seq += 1;
    switch (s.t) {
      case 'pay': {
        const account = places[s.via]!;
        const out = await refused(() =>
          h.money(
            'receivePayments',
            {
              document: docs[s.doc]!,
              payments: [
                {
                  account,
                  amount: s.amount,
                  reference: s.via === 2 ? `TRF-${n}` : null,
                  tendered: s.via === 2 ? null : s.amount,
                },
              ],
            },
            owner,
          ),
        );
        // Before the charge it is a DP: no more than is still owed on the price.
        const owed = m.price[s.doc]! - (m.paidIn(s.doc) - m.refunded[s.doc]!);
        const accepts = m.charged[s.doc]! > 0 || m.price[s.doc]! <= 0 || s.amount <= owed;
        expect(out.refused, why).toBe(!accepts);
        if (!accepts) break;
        const [id] = (out.result as { entryIds: string[] }).entryIds;
        m.payments.push({ id: id!, doc: s.doc, account, amount: s.amount, voided: false });
        m.add(account, s.amount);
        break;
      }
      case 'voidPay': {
        if (m.payments.length === 0) break;
        const p = m.payments[s.pick % m.payments.length]!;
        const through = m.refundedThrough[p.doc]!.get(p.account) ?? 0;
        const accepts =
          !p.voided &&
          m.refunded[p.doc]! <= m.paidIn(p.doc) - p.amount &&
          through <= m.paidIn(p.doc, p.account) - p.amount;
        const out = await refused(() =>
          h.money('voidPayment', { entryId: p.id, reason: 'Salah catat' }, owner),
        );
        expect(out.refused, why).toBe(!accepts);
        if (accepts) {
          p.voided = true;
          m.add(p.account, -p.amount);
        }
        break;
      }
      case 'refund': {
        const account = places[s.via]!;
        const paid = m.paidIn(s.doc) - m.refunded[s.doc]!;
        const accepts = m.refunded[s.doc]! + s.amount <= m.paidIn(s.doc);
        const balance = m.charged[s.doc]! - m.reduced[s.doc]! - paid;
        const credit = Math.max(0, -balance);
        const out = await refused(() =>
          h.money(
            'refund',
            { document: docs[s.doc]!, account, amount: s.amount, reason: 'Batal', reference: null },
            owner,
          ),
        );
        expect(out.refused, why).toBe(!accepts);
        if (accepts) {
          m.reduced[s.doc]! += Math.max(0, Math.min(s.amount, Math.max(0, paid)) - credit);
          m.refunded[s.doc]! += s.amount;
          const through = m.refundedThrough[s.doc]!;
          through.set(account, (through.get(account) ?? 0) + s.amount);
          m.add(account, -s.amount);
        }
        break;
      }
      case 'move': {
        const from = drawers[s.from]!;
        const other = drawers[1 - s.from]!;
        const out = ['withdrawal', 'expense', 'deposit', 'transfer'].includes(s.kind);
        const to = s.kind === 'transfer' ? other : s.kind === 'deposit' ? bank : null;
        const accepts = !out || s.amount <= m.bal(from);
        const result = await refused(() =>
          h.money(
            'moveCash',
            {
              kind: s.kind,
              amount: s.amount,
              reason: 'Uji',
              account: to,
              drawer: from,
              receipt: s.kind === 'expense' ? h.photo(40 + n) : null,
            },
            owner,
          ),
        );
        expect(result.refused, why).toBe(!accepts);
        if (accepts) {
          const effects = new Map<string, number>([[from, out ? -s.amount : s.amount]]);
          if (to !== null) effects.set(to, s.amount);
          for (const [account, value] of effects) m.add(account, value);
          m.moves.push({
            id: (result.result as { entryId: string }).entryId,
            effects,
            drawers: s.kind === 'transfer' ? [from, other] : [from],
            seq: m.seq,
            voided: false,
          });
        }
        break;
      }
      case 'voidMove': {
        if (m.moves.length === 0) break;
        const move = m.moves[s.pick % m.moves.length]!;
        const accepts = !move.voided && !move.drawers.some((d) => m.settledAfter(d, move.seq));
        const out = await refused(() =>
          h.money('voidCashMove', { entryId: move.id, reason: 'Salah ketik' }, owner),
        );
        expect(out.refused, why).toBe(!accepts);
        if (accepts) {
          move.voided = true;
          for (const [account, value] of move.effects) m.add(account, -value);
        }
        break;
      }
      case 'count': {
        const at = drawers[s.drawer]!;
        const expected = m.bal(at);
        const counted = Math.max(0, expected + s.off);
        // Seen up front, a count that is off says why (the form asks), so none is an open check.
        const { entryId } = (await h.money(
          'countCash',
          { counted, drawer: at, note: 'Dihitung' },
          owner,
        )) as { entryId: string };
        // The first count of a drawer whose book is empty is its opening money, and settled by that.
        const opens = !m.touched.has(at) && counted > 0;
        m.touched.add(at);
        m.counts.push({ id: entryId, drawer: at, counted, seq: m.seq, settled: opens });
        if (opens) m.add(at, counted);
        const latest = (await h.moneyQuery('cashDrawer', { drawer: at, counts: 1 }, owner)).rows[0];
        expect(latest.counts[0], why).toMatchObject({
          id: entryId,
          counted,
          expected,
          difference: counted - expected,
          settled: opens ? counted : 0,
        });
        break;
      }
      case 'adjust': {
        const at = drawers[s.drawer]!;
        const latest = m.counts.filter((c) => c.drawer === at).at(-1);
        if (latest === undefined) break;
        const row = (await h.moneyQuery('cashDrawer', { drawer: at, counts: 1 }, owner)).rows[0];
        const difference = row.counts[0].difference as number;
        // The book moved since the count only through what was recorded after it.
        if (difference === 0) break;
        const out = await refused(() =>
          h.money(
            'adjustCash',
            { amount: difference, countId: latest.id, reason: 'Selisih' },
            owner,
          ),
        );
        expect(out.refused, why).toBe(latest.settled);
        if (!latest.settled) {
          latest.settled = true;
          m.add(at, difference);
        }
        break;
      }
    }

    // What the book shows after every step.
    for (const at of drawers) {
      const row = (await h.moneyQuery('cashDrawer', { drawer: at, counts: 0 }, owner)).rows[0];
      expect(row.expected, `${why}: drawer ${at}`).toBe(m.bal(at));
    }
    const bankRows = await sql<{ balance: number }>`
      SELECT COALESCE(SUM(debit - credit), 0) AS balance FROM money_lines WHERE account = ${bank}
    `.execute(h.db);
    expect(Number(bankRows.rows[0]!.balance), `${why}: bank`).toBe(m.bal(bank));
    for (const [i, d] of docs.entries()) {
      const money = (await h.moneyQuery('documentMoney', { kind: d.kind, id: d.id }, owner))
        .rows[0];
      const paid = m.paidIn(i) - m.refunded[i]!;
      expect(
        { paid: money.paid, reduced: money.reduced, balance: money.balance },
        `${why}: servisan ${i}`,
      ).toEqual({ paid, reduced: m.reduced[i], balance: m.charged[i]! - m.reduced[i]! - paid });
      // Nobody gives back more than came in.
      expect(m.refunded[i]!).toBeLessThanOrEqual(m.paidIn(i));
    }
  }

  // Every record balances.
  const unbalanced = await sql<{ entry: string; net: number }>`
    SELECT entry_id AS entry, SUM(debit) - SUM(credit) AS net FROM money_lines GROUP BY entry_id
    HAVING SUM(debit) <> SUM(credit)
  `.execute(h.db);
  expect(unbalanced.rows).toEqual([]);

  await replays(h, seed);
}

/**
 * The ops replayed onto a fresh device: in the order written, each first judged by its rule against
 * what that device holds (as the server judges a push); then shuffled. Both fold to the same rows.
 */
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
    if (op.type.startsWith('money.')) {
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

test('the money book matches a reference model, and replays to the same rows in any order', async () => {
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

test('an adjustment folded before its count still corrects the drawer that was counted', async () => {
  const a = await openRepairHarness(7_101);
  open.push(a);
  const { drawer } = (await a.money('saveDrawer', { name: 'Laci aksesoris' }, a.ownerId)) as {
    drawer: string;
  };
  const float = { kind: 'float', amount: 1_000, reason: 'Modal', drawer };
  await a.money('moveCash', float, a.ownerId);
  const { entryId: countId } = (await a.money(
    'countCash',
    { counted: 21_000, drawer },
    a.ownerId,
  )) as {
    entryId: string;
  };
  await a.money('adjustCash', { amount: 20_000, countId, reason: 'Lebih' }, a.ownerId);
  const ops = await a.ownOps();
  const adjust = ops.find((op) => op.type === 'money.cash_adjusted')!;
  expect(adjust.payload).toMatchObject({ drawer });

  const b = await openRepairHarness(7_102, {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  let arrival = 1;
  for (const op of [adjust, ...ops.filter((op) => op !== adjust)])
    await b.deliverPulled(op, arrival++);
  const lines = await sql<{ account: string; net: number }>`
    SELECT account, SUM(debit - credit) AS net FROM money_lines GROUP BY account ORDER BY account
  `.execute(b.db);
  expect(lines.rows.map((row) => [row.account, Number(row.net)])).toEqual([
    [drawer, 21_000],
    ['opening_balance', -20_000],
    ['owner_capital', -1_000],
  ]);
});

test('a cash short is booked on the day of its count, however late it is settled or folded', async () => {
  const a = await openRepairHarness(7_103);
  open.push(a);
  await a.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, a.ownerId);
  const { entryId: countId } = (await a.money('countCash', { counted: 95_000 }, a.ownerId)) as {
    entryId: string;
  };
  a.advance(3 * 86_400_000);
  await a.money('adjustCash', { amount: -5_000, countId, reason: 'Kurang' }, a.ownerId);
  const ops = await a.ownOps();
  const count = ops.find((op) => op.type === 'money.cash_counted')!;
  const adjust = ops.find((op) => op.type === 'money.cash_adjusted')!;
  expect(adjust.timestamp - count.timestamp).toBeGreaterThanOrEqual(3 * 86_400_000);
  expect(adjust.payload).toMatchObject({ countedAt: count.timestamp });

  // Folded before its count, on another phone, it stands on the same day.
  const b = await openRepairHarness(7_104, {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  let arrival = 1;
  for (const op of [adjust, ...ops.filter((op) => op !== adjust)])
    await b.deliverPulled(op, arrival++);
  for (const db of [a.db, b.db]) {
    const lines = await sql<{ at: number }>`
      SELECT at FROM money_lines WHERE account = 'cash_over_short'
    `.execute(db);
    expect(lines.rows.map((row) => Number(row.at))).toStrictEqual([count.timestamp]);
  }
});
