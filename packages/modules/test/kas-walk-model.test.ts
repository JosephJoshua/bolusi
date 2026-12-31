// Kas walked at random by the counter and an owner's phone, each offline in turns (product-scope.md,
// "Kas"). The Kasir at the counter sells for cash, takes cash out for the owner or a store cost
// (asking the owner above the store's limit, as the form asks, and recording it once approved),
// takes cash to the bank, and counts the drawers blind. The owner's phone moves change money to the
// second drawer, ticks deposits off against the statement (Cek catatan bank), writes off one that
// never arrived, and settles counts. Cash also goes missing unrecorded now and then, and some
// deposits never reach the bank. Whatever the interleaving, once everything is synced and each
// drawer counted and settled one last time:
// - nothing the screens offered is refused;
// - every device reads each drawer's book as exactly the cash in it;
// - the bank's book is what really arrived, and no deposit is left open.
import { mulberry32, uuidV7 } from '@bolusi/test-support';
import { sql } from 'kysely';
import { afterEach, expect, test } from 'vitest';

import type { ApprovalRow } from '../src/approvals/queries.js';
import { CASH_ACCOUNT, MONEY_APPROVAL_KIND } from '../src/money/constants.js';
import { countToSave, differenceToSettle, resumeCount } from '../src/money/kas.js';
import { countsExpected } from '../src/money/rules.js';
import type { CashCountRow } from '../src/money/queries.js';
import type { RepairHarness } from './support/repair-harness.js';
import { walkStore } from './support/walk-store.js';

const WALKS = Number(process.env['KAS_WALKS'] ?? 6);
const FIRST_SEED = Number(process.env['KAS_WALK_SEED'] ?? 6101);
const STEPS = 60;
const LIMIT = 300_000;
const PRICE = 100_000;

// An owner settling the count their phone has, while a later count of the same drawer is still on its
// way: the later one, which shows the difference again, is left to settle. And the counter's first count
// of a drawer the owner put money into before, unheard here: the count stands, but is no opening money.
// Every other refusal is a finding.
const EXPECTED_REFUSALS = new Set([
  'money.cash_adjusted: money.refusal.countSuperseded',
  'money.drawer_opened: money.refusal.openingNotFirst',
]);

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

interface Deposit {
  readonly id: string;
  readonly amount: number;
  readonly arrives: boolean;
  /** What the owner did with it in Cek catatan bank. */
  state: 'open' | 'matched' | 'missing' | 'written off';
}

async function drawerBook(h: RepairHarness, drawer: string): Promise<number> {
  const row = (await h.moneyQuery('cashDrawer', { drawer, counts: 0 }, h.storeOwnerId)).rows[0] as
    { expected: number } | undefined;
  return row?.expected ?? 0;
}

async function bookOf(h: RepairHarness, account: string): Promise<number> {
  const { rows } = await sql<{ net: number }>`
    SELECT COALESCE(SUM(debit) - SUM(credit), 0) AS net FROM money_lines WHERE account = ${account}
  `.execute(h.db);
  return Number(rows[0]?.net ?? 0);
}

async function asks(h: RepairHarness, userId: string, mine = false): Promise<ApprovalRow[]> {
  return (await h.approvalsQuery('approvalRequests', mine ? { mine: true } : {}, userId))
    .rows as unknown as ApprovalRow[];
}

test('Kas while the store works offline: the books end at exactly the cash there is', async () => {
  const problems: string[] = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS && problems.length === 0; seed += 1) {
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const amount = (most: number) => 10_000 * (1 + Math.floor(prng() * (most / 10_000)));
    const store = await walkStore(seed * 10, open, EXPECTED_REFUSALS);
    const { owner, counter, server, push, pull, syncAll, tick, refused } = store;
    // The owner's phone reads what came in as a sync does, sending its own changes first.
    const sync = async (h: typeof owner) => {
      await push(h);
      await pull(h);
    };

    // The shop: a second drawer, a bank account, the store's cost limit, one thing to sell.
    await owner.money('saveDrawer', { drawer: CASH_ACCOUNT, name: 'Laci utama' }, owner.ownerId);
    const { drawer: second } = (await owner.money(
      'saveDrawer',
      { name: 'Laci aksesoris' },
      owner.ownerId,
    )) as { drawer: string };
    await owner.money('setCostLimit', { amount: LIMIT }, owner.ownerId);
    const { accountId } = (await owner.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      owner.ownerId,
    )) as { accountId: string };
    const bank = `account:${accountId}`;
    const { itemId } = (await owner.runInventory(
      'addItem',
      { name: 'Charger 20W', code: null, fits: [] },
      owner.storeOwnerId,
    )) as { itemId: string };
    await owner.runInventory(
      'countStock',
      { counts: [{ itemId, counted: 500 }] },
      owner.storeOwnerId,
    );
    await owner.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: owner.tenantId, price: PRICE }] },
      owner.ownerId,
    );
    await syncAll();
    tick(0);

    const drawers = [CASH_ACCOUNT, second];
    // The cash really in each drawer, and what reached the bank.
    const cash = new Map(drawers.map((d) => [d, 0]));
    let arrived = 0;
    const deposits: Deposit[] = [];
    const recorded = new Set<string>();
    const path: string[] = [];
    const fail = (what: string) => problems.push(`seed ${seed}: ${path.join(' > ')} :: ${what}`);
    const tried = async (run: () => Promise<unknown>) =>
      run().then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error: String(error) }),
      );

    for (let step = 0; step < STEPS && problems.length === 0; step += 1) {
      tick(1_000 + Math.floor(prng() * 120_000));
      const roll = prng();
      const kasir = counter.cashierId;
      if (roll < 0.2) {
        const qty = 1 + Math.floor(prng() * 3);
        await counter.sales(
          'recordSale',
          {
            customerId: null,
            lines: [{ itemId, qty }],
            payments: [{ account: CASH_ACCOUNT, amount: PRICE * qty }],
          },
          kasir,
        );
        cash.set(CASH_ACCOUNT, cash.get(CASH_ACCOUNT)! + PRICE * qty);
        path.push(`sells ${qty}`);
      } else if (roll < 0.32) {
        // Setor ke pemilik or a store cost, from the main drawer, as the Kas form sends it.
        const kind = pick(['withdrawal', 'expense'] as const);
        const want = amount(250_000);
        if (cash.get(CASH_ACCOUNT)! < want) continue;
        const today = (
          (
            await counter.moneyQuery(
              'cashedOutToday',
              { drawer: CASH_ACCOUNT, at: counter.now() },
              kasir,
            )
          ).rows[0] as { total: number }
        ).total;
        if (kind === 'expense' && today + want > LIMIT) {
          const done = await tried(() =>
            counter.approvals(
              'requestApproval',
              {
                kind: MONEY_APPROVAL_KIND.cashOut,
                input: {
                  entryId: uuidV7(prng, counter.now()),
                  kind,
                  amount: want,
                  reason: 'Untuk pemilik',
                  drawer: CASH_ACCOUNT,
                  account: null,
                  category: null,
                },
                reason: 'Untuk pemilik',
              },
              kasir,
            ),
          );
          if (!done.ok) fail(`cash-out ask refused: ${done.error}`);
          path.push(`asks ${kind} ${want / 1000}k`);
          continue;
        }
        const done = await tried(() =>
          counter.money(
            'moveCash',
            {
              kind,
              amount: want,
              reason: 'Untuk pemilik',
              receipt: kind === 'expense' ? counter.photo(step + seed) : null,
            },
            kasir,
          ),
        );
        if (!done.ok) {
          fail(`${kind} within the limit refused on the counter: ${done.error}`);
          continue;
        }
        cash.set(CASH_ACCOUNT, cash.get(CASH_ACCOUNT)! - want);
        path.push(`${kind} ${want / 1000}k`);
      } else if (roll < 0.4) {
        // The owner answers what reached their phone.
        if (prng() < 0.6) await push(counter);
        await sync(owner);
        const waiting = (await asks(owner, owner.storeOwnerId)).filter(
          (row) => row.status === 'waiting' && row.kind === MONEY_APPROVAL_KIND.cashOut,
        );
        const ask = waiting[0];
        if (ask === undefined) continue;
        const yes = prng() < 0.75;
        const done = await tried(() =>
          owner.approvals(
            yes ? 'approveRequest' : 'rejectRequest',
            { requestId: ask.id, note: null },
            owner.storeOwnerId,
          ),
        );
        if (!done.ok) fail(`answer refused: ${done.error}`);
        path.push(`owner ${yes ? 'approves' : 'rejects'} ${ask.amount / 1000}k`);
        await push(owner);
      } else if (roll < 0.46) {
        // The Kasir records an approved cash-out once the cash is really there.
        if (prng() < 0.5) await pull(counter);
        // As Kas lists them (cash-out.tsx `useOpenCashOuts`): approved and not recorded yet.
        const approved = (await asks(counter, kasir, true)).filter(
          (row) =>
            row.status === 'approved' &&
            row.kind === MONEY_APPROVAL_KIND.cashOut &&
            !recorded.has((row.input as { entryId: string }).entryId),
        );
        const ask = approved[0];
        if (ask === undefined) continue;
        const input = ask.input as {
          entryId: string;
          kind: 'withdrawal' | 'expense';
          amount: number;
          reason: string;
          drawer: string;
          account: string | null;
          category: string | null;
        };
        if (cash.get(input.drawer)! < input.amount) continue;
        const done = await tried(() =>
          counter.money(
            'moveCash',
            {
              ...input,
              receipt: input.kind === 'expense' ? counter.photo(step + seed) : null,
            },
            kasir,
          ),
        );
        if (!done.ok) {
          fail(`approved cash-out refused on the counter: ${done.error}`);
          continue;
        }
        cash.set(input.drawer, cash.get(input.drawer)! - input.amount);
        recorded.add(input.entryId);
        path.push(`records approved ${input.amount / 1000}k`);
      } else if (roll < 0.53) {
        // Setor ke bank: some never arrive.
        const want = amount(400_000);
        if (cash.get(CASH_ACCOUNT)! < want) continue;
        const done = await tried(() =>
          counter.money(
            'moveCash',
            { kind: 'deposit', amount: want, reason: 'Setor', account: bank, receipt: null },
            kasir,
          ),
        );
        if (!done.ok) {
          fail(`deposit refused on the counter: ${done.error}`);
          continue;
        }
        const arrives = prng() < 0.8;
        cash.set(CASH_ACCOUNT, cash.get(CASH_ACCOUNT)! - want);
        if (arrives) arrived += want;
        deposits.push({
          id: (done.result as { entryId: string }).entryId,
          amount: want,
          arrives,
          state: 'open',
        });
        path.push(`deposits ${want / 1000}k${arrives ? '' : ' (lost)'}`);
      } else if (roll < 0.6) {
        // Change money from the owner's phone into the second drawer (Pindah kas).
        const want = amount(200_000);
        if (cash.get(CASH_ACCOUNT)! < want) continue;
        const done = await tried(() =>
          owner.money(
            'moveCash',
            { kind: 'transfer', amount: want, reason: 'Kembalian', account: second },
            owner.storeOwnerId,
          ),
        );
        if (!done.ok) {
          // The owner's phone has not heard of enough cash yet: the form says so, nothing moves.
          path.push(`owner cannot move ${want / 1000}k yet`);
          continue;
        }
        cash.set(CASH_ACCOUNT, cash.get(CASH_ACCOUNT)! - want);
        cash.set(second, cash.get(second)! + want);
        path.push(`owner moves ${want / 1000}k to the second drawer`);
      } else if (roll < 0.67) {
        // Cek catatan bank on the owner's phone.
        await sync(owner);
        const checks = (await owner.moneyQuery('paymentChecks', {}, owner.storeOwnerId)).rows as {
          id: string;
        }[];
        const deposit = deposits.find(
          (one) => one.state === 'open' && checks.some((row) => row.id === one.id),
        );
        if (deposit === undefined) continue;
        const outcome = deposit.arrives ? 'matched' : 'missing';
        const done = await tried(() =>
          owner.money('checkPayment', { entryId: deposit.id, outcome }, owner.ownerId),
        );
        if (!done.ok) {
          fail(`check refused: ${done.error}`);
          continue;
        }
        deposit.state = outcome;
        path.push(`owner ticks a deposit ${outcome}`);
        if (outcome === 'missing' && prng() < 0.7) {
          const off = await tried(() =>
            owner.money(
              'writeOffDeposit',
              { depositId: deposit.id, amount: deposit.amount, account: bank, reason: 'Hilang' },
              owner.ownerId,
            ),
          );
          if (!off.ok) fail(`write-off refused: ${off.error}`);
          deposit.state = 'written off';
          path.push('owner writes it off');
        }
      } else if (roll < 0.75) {
        // Tutup kas: the Kasir counts a drawer blind, exactly what is in it.
        const drawer = pick(drawers);
        await countBlind(counter, drawer, cash.get(drawer)!);
        path.push(
          `counts ${drawer === CASH_ACCOUNT ? 'main' : 'second'} ${cash.get(drawer)! / 1000}k`,
        );
      } else if (roll < 0.82) {
        // The owner settles the latest count their phone has of a drawer, by the difference it shows.
        await sync(owner);
        const drawer = pick(drawers);
        if (!(await settle(owner, drawer))) continue;
        path.push(`owner settles ${drawer === CASH_ACCOUNT ? 'main' : 'second'}`);
      } else if (roll < 0.86) {
        const drawer = pick(drawers);
        const gone = Math.min(cash.get(drawer)!, amount(50_000));
        if (gone === 0) continue;
        cash.set(drawer, cash.get(drawer)! - gone);
        path.push(
          `${gone / 1000}k goes missing from ${drawer === CASH_ACCOUNT ? 'main' : 'second'}`,
        );
      } else {
        const who = pick([owner, counter]);
        await push(who);
        await pull(who);
        path.push(`${who === owner ? 'owner' : 'counter'} syncs`);
      }
    }
    if (problems.length > 0) break;

    // The end of the day: everything synced, every deposit checked, each drawer counted and settled.
    await syncAll();
    for (const deposit of deposits.filter((one) => one.state === 'open')) {
      const outcome = deposit.arrives ? 'matched' : 'missing';
      await owner.money('checkPayment', { entryId: deposit.id, outcome }, owner.ownerId);
      deposit.state = outcome;
    }
    for (const deposit of deposits.filter((one) => one.state === 'missing')) {
      await owner.money(
        'writeOffDeposit',
        { depositId: deposit.id, amount: deposit.amount, account: bank, reason: 'Hilang' },
        owner.ownerId,
      );
    }
    for (const drawer of drawers) {
      tick(60_000);
      await countBlind(counter, drawer, cash.get(drawer)!);
    }
    await syncAll();
    tick(60_000);
    for (const drawer of drawers) await settle(owner, drawer);
    await syncAll();

    const where = `seed ${seed}: ${path.join(' > ')}`;
    if (process.env['KAS_WALK_DEBUG']) process.stderr.write(`${where}\n`);
    if (refused.length > 0) problems.push(`${where} :: refused ${refused.join(', ')}`);
    for (const [label, h] of [
      ['owner', owner],
      ['counter', counter],
      ['server', server],
    ] as const) {
      for (const drawer of drawers) {
        const book = await drawerBook(h, drawer);
        if (book !== cash.get(drawer)) {
          problems.push(
            `${where} :: ${label} reads ${drawer} ${book}, there is ${cash.get(drawer)}`,
          );
        }
      }
      for (const drawer of drawers) {
        const mismatch = await expectedMismatch(h, drawer);
        if (mismatch !== null) problems.push(`${where} :: ${label} ${drawer} ${mismatch}`);
      }
      const inBank = await bookOf(h, bank);
      if (inBank !== arrived)
        problems.push(`${where} :: ${label} bank ${inBank}, arrived ${arrived}`);
      const checks = (await h.moneyQuery('paymentChecks', {}, h.storeOwnerId)).rows;
      if (checks.length > 0)
        problems.push(`${where} :: ${label} still has ${checks.length} checks open`);
    }
  }
  expect(problems).toEqual([]);
}, 600_000);

/**
 * Whether each count's figure, read in one pass over the book (rules `countsExpected`), is what the
 * book said at that count when summed line by line in time order as it was first written: the
 * lines before the count, with a correction standing at the moment of the count it settles.
 */
async function expectedMismatch(h: RepairHarness, drawer: string): Promise<string | null> {
  const counts = await h.db
    .selectFrom('moneyEntries')
    .select(['id', 'createdAt'])
    .where('storeId', '=', h.storeId)
    .where('kind', '=', 'cash_counted')
    .where((eb) =>
      drawer === CASH_ACCOUNT
        ? eb.or([eb('drawer', '=', CASH_ACCOUNT), eb('drawer', 'is', null)])
        : eb('drawer', '=', drawer),
    )
    .execute();
  const moments = counts.map((count) => ({
    id: String(count.id),
    createdAt: Number(count.createdAt),
  }));
  const fast = await countsExpected(h.db as never, h.storeId, drawer, moments);
  for (const [n, count] of moments.entries()) {
    const { rows } = await sql<{ balance: number }>`
      SELECT COALESCE(SUM(l.debit - l.credit), 0) AS balance FROM money_lines l
      JOIN money_entries e ON e.id = l.entry_id
      LEFT JOIN money_entries c ON c.id = e.related_entry_id AND e.kind = 'cash_adjusted'
        AND c.kind = 'cash_counted'
      WHERE l.store_id = ${h.storeId} AND l.account = ${drawer} AND (
        (c.id IS NULL AND l.at < ${count.createdAt}) OR c.created_at < ${count.createdAt}
        OR (c.created_at = ${count.createdAt} AND c.id < ${count.id}))
    `.execute(h.db);
    if (Number(rows[0]!.balance) !== fast[n]) {
      return `count ${count.id} expected ${fast[n]}, line by line ${rows[0]!.balance}`;
    }
  }
  return null;
}

/**
 * Tutup kas as the Kasir's form saves it: the check first; when it comes out off, the Kasir counts
 * again, gets the same, and says so (cash-forms `useCashCount`, kas.ts `resumeCount`/`countToSave`).
 */
async function countBlind(h: RepairHarness, drawer: string, counted: number): Promise<void> {
  const kasir = h.cashierId;
  const expectedSeen = await drawerBook(h, drawer);
  const openCheck = async (): Promise<ReturnType<typeof resumeCount>> => {
    const row = (await h.moneyQuery('cashDrawer', { drawer, counts: 1 }, kasir)).rows[0] as
      { counts: CashCountRow[] } | undefined;
    return resumeCount(row?.counts ?? [], h.now(), { userId: kasir, blind: true, shift: 'close' });
  };
  // A check left open earlier today is taken up again; only without one does the form save a new one.
  if ((await openCheck()) === null) {
    await h.money('countCash', { counted, drawer, note: '', expectedSeen }, kasir);
  }
  const form = await openCheck();
  if (form === null) return;
  const follows = countToSave(form, counted, 'Sudah dihitung ulang');
  if (follows === null) return;
  await h.money(
    'countCash',
    { counted, drawer, note: 'Sudah dihitung ulang', expectedSeen, ...follows },
    kasir,
  );
}

/** Settle the latest count of a drawer this phone holds, by the difference it shows. */
async function settle(h: RepairHarness, drawer: string): Promise<boolean> {
  const row = (await h.moneyQuery('cashDrawer', { drawer, counts: 1 }, h.storeOwnerId)).rows[0] as
    { counts: CashCountRow[] } | undefined;
  const latest = differenceToSettle(row?.counts ?? []);
  if (latest === null) return false;
  await h.money(
    'adjustCash',
    { amount: latest.difference, countId: latest.id, reason: 'Selisih' },
    h.storeOwnerId,
  );
  return true;
}
