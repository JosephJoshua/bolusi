// Gaji, kasbon and Absen walked at random over a few months by the counter and an owner's phone,
// each offline in turns (product-scope.md, "Gaji"). At the counter the Kasir clocks in and out with
// a fresh photo, and the Manajer gives kasbon from the drawer (asking an owner above their limit, as
// the kasbon form asks) and takes repayments into it. On the owner's phone the owner answers asks,
// pays each person's month from their own pocket with the installment the payout form offers,
// cancels a payout now and then, and writes off a kasbon. Whatever the interleaving, once everything
// is synced:
// - nothing the screens offered is refused;
// - every device reads each person's kasbon as what they took less what came back, below zero when
//   more came back than they took (paid on a phone that had not heard of an installment or a
//   write-off), which the server flags for the owner;
// - each month paid is paid once, at its salary less what came off the kasbon;
// - the drawer's book is the cash in it, and every clock is on record once.
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, expect, test } from 'vitest';

import type { ApprovalRow } from '../src/approvals/queries.js';
import { CASH_ACCOUNT, SYSTEM_ACCOUNT } from '../src/money/constants.js';
import { payoutFigures } from '../src/pay/commands.js';
import { PAY_APPROVAL_KIND } from '../src/pay/constants.js';
import type { PayStatement } from '../src/pay/queries.js';
import { payoutUndo } from '../src/pay/statement-view.js';
import { MANAGER_LIMITS, type RepairHarness } from './support/repair-harness.js';
import { walkStore } from './support/walk-store.js';

const WALKS = Number(process.env['GAJI_WALKS'] ?? 6);
const FIRST_SEED = Number(process.env['GAJI_WALK_SEED'] ?? 5101);
const STEPS = 60;
const HOUR = 3_600_000;

// A kasbon asked on what the counter knew of the person's balance, while a repayment, payout or
// write-off since is still on its way: the ask is refused for having moved, and asked again. Every
// other refusal is a finding.
// So is a write-off of what the owner's phone read as left, while a repayment since is on its way:
// it is refused, the owner sees why and writes off what is left now.
const EXPECTED_REFUSALS = new Set([
  'approvals.request_made: approvals.refusal.changed',
  'pay.advance_settled: pay.refusal.aboveBalance',
]);

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

interface Paid {
  readonly payoutId: string;
  readonly userId: string;
  readonly month: string;
  readonly paid: number;
  readonly deduction: number;
  voided: boolean;
}

async function balanceOf(h: RepairHarness, userId: string): Promise<number> {
  const row = (await h.payQuery('kasbonBalances', { userIds: [userId] }, h.ownerId)).rows[0] as
    { balance: number } | undefined;
  return row?.balance ?? 0;
}

async function drawerBook(h: RepairHarness): Promise<number> {
  const row = (
    await h.moneyQuery('cashDrawer', { drawer: CASH_ACCOUNT, counts: 0 }, h.storeOwnerId)
  ).rows[0] as { expected: number } | undefined;
  return row?.expected ?? 0;
}

test('Gaji and kasbon while the store works offline: everyone owes and is paid what happened', async () => {
  const problems: string[] = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS && problems.length === 0; seed += 1) {
    const prng = mulberry32(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const amount = (most: number) => 50_000 * (1 + Math.floor(prng() * (most / 50_000)));
    const store = await walkStore(seed * 10, open, EXPECTED_REFUSALS);
    const { owner, counter, server, push, pull, syncAll, tick, refused } = store;
    const manager = counter.managerId;
    const people = [counter.cashierId, counter.technicianId];
    const names = new Map([
      [counter.cashierId, 'Kasir'],
      [counter.technicianId, 'Teknisi'],
    ]);
    const salary = new Map<string, number>();
    for (const userId of people) {
      salary.set(userId, 2_500_000 + 500_000 * Math.floor(prng() * 3));
      await owner.pay('setTerms', { userId, salary: salary.get(userId)! }, owner.ownerId);
    }
    // Change money in the drawer to give kasbon from.
    const START = 3_000_000;
    await counter.money('moveCash', { kind: 'float', amount: START, reason: 'Modal' }, manager);
    await syncAll();
    tick(0);

    let cash = START;
    const owes = new Map(people.map((id) => [id, 0]));
    const payouts: Paid[] = [];
    let clocks = 0;
    const writeOffs: { id: string; userId: string; amount: number }[] = [];
    const firstAt = counter.now();
    const path: string[] = [];
    const fail = (what: string) => problems.push(`seed ${seed}: ${path.join(' > ')} :: ${what}`);
    const tried = async <T>(run: () => Promise<T>) =>
      run().then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error: String(error) }),
      );

    for (let step = 0; step < STEPS && problems.length === 0; step += 1) {
      tick(HOUR + Math.floor(prng() * 30 * HOUR));
      const roll = prng();
      const userId = pick(people);
      const who = names.get(userId)!;
      if (roll < 0.15) {
        // Absen: the Kasir clocks with a photo taken just now.
        const kind = pick(['in', 'out'] as const);
        const done = await tried(() =>
          counter.pay('clock', { kind, photo: counter.photo(seed + step) }, counter.cashierId),
        );
        if (!done.ok) {
          fail(`clock refused on the counter: ${done.error}`);
          continue;
        }
        clocks += 1;
        path.push(`Kasir clocks ${kind}`);
      } else if (roll < 0.32) {
        // The kasbon form at the counter: above the Manajer's limit it asks an owner.
        const want = amount(800_000);
        const installment = Math.min(want, amount(300_000));
        if (cash < want) continue;
        const known = await balanceOf(counter, userId);
        const input = {
          userId,
          amount: want,
          installment,
          account: CASH_ACCOUNT,
          reason: 'Kasbon',
        };
        if (known + want > MANAGER_LIMITS.advance) {
          // While one ask for them waits, the form says so instead (forms.tsx `useKasbonForm`).
          const waiting = (
            (await counter.approvalsQuery('approvalRequests', { targetId: userId }, manager))
              .rows as unknown as ApprovalRow[]
          ).some((row) => row.kind === PAY_APPROVAL_KIND.advance && row.status === 'waiting');
          if (waiting) continue;
          const done = await tried(() =>
            counter.approvals(
              'requestApproval',
              { kind: PAY_APPROVAL_KIND.advance, input, reason: 'Kasbon' },
              manager,
            ),
          );
          if (!done.ok) fail(`kasbon ask refused: ${done.error}`);
          path.push(`asks kasbon ${want / 1000}k for ${who}`);
          continue;
        }
        const done = await tried(() => counter.pay('giveAdvance', input, manager));
        if (!done.ok) {
          fail(`kasbon within the limit refused on the counter: ${done.error}`);
          continue;
        }
        cash -= want;
        owes.set(userId, owes.get(userId)! + want);
        path.push(`kasbon ${want / 1000}k to ${who}`);
      } else if (roll < 0.4) {
        // The owner answers a kasbon ask that reached their phone; approving gives it.
        if (prng() < 0.6) await push(counter);
        await pull(owner);
        const ask = (
          (await owner.approvalsQuery('approvalRequests', {}, owner.ownerId))
            .rows as unknown as ApprovalRow[]
        ).find((row) => row.status === 'waiting' && row.kind === PAY_APPROVAL_KIND.advance);
        if (ask === undefined) continue;
        const input = ask.input as { userId: string; amount: number };
        const yes = prng() < 0.75 && cash >= input.amount;
        const done = await tried(() =>
          owner.approvals(
            yes ? 'approveRequest' : 'rejectRequest',
            { requestId: ask.id, note: null },
            owner.ownerId,
          ),
        );
        if (!done.ok) {
          fail(`kasbon answer refused: ${done.error}`);
          continue;
        }
        if (yes) {
          cash -= input.amount;
          owes.set(input.userId, owes.get(input.userId)! + input.amount);
        }
        path.push(`owner ${yes ? 'approves' : 'rejects'} kasbon ${input.amount / 1000}k`);
        await push(owner);
      } else if (roll < 0.5) {
        // A repayment into the drawer, no more than the counter reads as owed.
        const known = await balanceOf(counter, userId);
        const back = Math.min(known, amount(400_000));
        if (back <= 0) continue;
        const done = await tried(() =>
          counter.pay(
            'repayAdvance',
            { userId, amount: back, account: CASH_ACCOUNT, note: null },
            manager,
          ),
        );
        if (!done.ok) {
          fail(`repayment refused on the counter: ${done.error}`);
          continue;
        }
        cash += back;
        owes.set(userId, owes.get(userId)! - back);
        path.push(`${who} pays back ${back / 1000}k`);
      } else if (roll < 0.66) {
        // The owner pays the month from their pocket, as the payout form offers it.
        if (prng() < 0.5) await pull(owner);
        const at = owner.now();
        const statement = (await owner.payQuery('payPerson', { userId, at }, owner.ownerId))
          .rows[0] as PayStatement;
        if (statement.terms === null || statement.paidThisMonth) continue;
        const kasbon = statement.kasbon ?? { balance: 0, installment: 0 };
        const figures = payoutFigures({
          salary: statement.terms.salary,
          owed: statement.commission.owed,
          deduction: kasbon.installment,
          kasbon: kasbon.balance,
          bpjs: statement.bpjs,
          tax: statement.tax,
          extras: statement.extras,
        });
        const done = await tried(() =>
          owner.pay(
            'payMonth',
            {
              userId,
              month: statement.month,
              salary: statement.terms!.salary,
              deduction: figures.deduction,
              account: SYSTEM_ACCOUNT.ownerCapital,
              note: null,
              at,
            },
            owner.ownerId,
          ),
        );
        if (!done.ok) {
          fail(`payout refused on the owner's phone: ${done.error}`);
          continue;
        }
        const { payoutId } = done.result as { payoutId: string };
        payouts.push({
          payoutId,
          userId,
          month: statement.month,
          paid: figures.paid,
          deduction: figures.deduction,
          voided: false,
        });
        owes.set(userId, owes.get(userId)! - figures.deduction);
        path.push(
          `owner pays ${who} ${statement.month}: ${figures.paid / 1000}k, ${figures.deduction / 1000}k off kasbon`,
        );
      } else if (roll < 0.7) {
        // A payout cancelled on the owner's phone: its installment is owed again.
        const payout = payouts.filter((one) => !one.voided).at(-1);
        if (payout === undefined) continue;
        // As the statement offers it (statement-view.ts `payoutUndo`).
        const statement = (
          await owner.payQuery(
            'payPerson',
            { userId: payout.userId, at: owner.now() },
            owner.ownerId,
          )
        ).rows[0] as PayStatement;
        const row = statement.payouts.find((one) => one.id === payout.payoutId);
        const undo =
          row === undefined ? null : payoutUndo(statement, row, { manage: true } as never);
        if (undo === null || undo.kind !== 'payout') {
          fail(`payout ${payout.payoutId} not offered to cancel`);
          continue;
        }
        const done = await tried(() =>
          owner.pay(
            'voidPayout',
            {
              payoutId: undo.id,
              repaymentId: undo.repaymentId,
              paid: undo.amount,
              reason: 'Salah bayar',
            },
            owner.ownerId,
          ),
        );
        if (!done.ok) {
          fail(`payout void refused: ${done.error}`);
          continue;
        }
        payout.voided = true;
        owes.set(payout.userId, owes.get(payout.userId)! + payout.deduction);
        path.push(`owner cancels ${names.get(payout.userId)}'s ${payout.month} payout`);
      } else if (roll < 0.73) {
        // Someone leaves owing: the owner writes off what their phone reads as left.
        if ((await balanceOf(owner, userId)) <= 0) continue;
        await push(counter);
        await pull(owner);
        const left = await balanceOf(owner, userId);
        if (left <= 0) continue;
        const done = await tried(() =>
          owner.pay('writeOffAdvance', { userId, reason: 'Keluar' }, owner.ownerId),
        );
        if (!done.ok) {
          fail(`write-off refused: ${done.error}`);
          continue;
        }
        owes.set(userId, owes.get(userId)! - left);
        writeOffs.push({
          id: (done.result as { repaymentId: string }).repaymentId,
          userId,
          amount: left,
        });
        path.push(`owner writes off ${who}'s ${left / 1000}k`);
      } else {
        const one = pick([owner, counter]);
        await push(one);
        await pull(one);
        path.push(`${one === owner ? 'owner' : 'counter'} syncs`);
      }
    }
    if (problems.length > 0) break;
    await syncAll();
    // A write-off refused for a repayment it had not heard of wrote nothing off.
    for (const off of writeOffs.filter((one) => store.refusedEntities.has(one.id))) {
      owes.set(off.userId, owes.get(off.userId)! + off.amount);
    }

    const where = `seed ${seed}: ${path.join(' > ')}`;
    if (process.env['GAJI_WALK_DEBUG']) process.stderr.write(`${where}\n`);
    if (refused.length > 0) problems.push(`${where} :: refused ${refused.join(', ')}`);
    for (const [label, h] of [
      ['owner', owner],
      ['counter', counter],
      ['server', server],
    ] as const) {
      for (const userId of people) {
        const balance = await balanceOf(h, userId);
        if (balance !== owes.get(userId)) {
          problems.push(
            `${where} :: ${label} reads ${names.get(userId)} owing ${balance}, owes ${owes.get(userId)}`,
          );
        }
      }
      const book = await drawerBook(h);
      if (book !== cash) problems.push(`${where} :: ${label} drawer ${book}, there is ${cash}`);
      const read = (
        await h.payQuery('attendance', { from: firstAt - HOUR, to: h.now() + HOUR }, h.ownerId)
      ).rows[0] as { clocks: unknown[] };
      if (read.clocks.length !== clocks) {
        problems.push(`${where} :: ${label} reads ${read.clocks.length} clocks of ${clocks}`);
      }
      for (const userId of people) {
        for (const month of new Set(payouts.map((one) => one.month))) {
          const live = payouts.filter(
            (one) => one.userId === userId && one.month === month && !one.voided,
          );
          if (live.length > 1)
            problems.push(`${where} :: ${names.get(userId)} paid ${month} twice`);
        }
      }
    }
  }
  expect(problems).toEqual([]);
}, 600_000);
