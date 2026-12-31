// A store cost above the store's limit for a day is a store owner's: the counter asks first, and
// records the cost only under the id the owner approved, as asked. The rules judge every step, so a
// cashier can neither spend a large sum alone nor stretch an approval. Drawer cash for the owner is
// not limited: an owner confirms it afterwards (cash handovers).
import { randomBytes } from 'node:crypto';

import { afterEach, describe, expect, test } from 'vitest';

import { createUuidV7Generator, DomainError, refusalKeyOf } from '@bolusi/core';

import { cashOutAsk } from '../src/money/cash-out.js';
import { DEFAULT_COST_LIMIT, MONEY_APPROVAL_KIND } from '../src/money/index.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const newId = createUuidV7Generator({ now: () => Date.now(), randomBytes: (n) => randomBytes(n) });

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function refused(p: Promise<unknown>, key: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${key}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(key);
}

/** Put change money in the main drawer, so cash can come out of it. */
async function float(harness: RepairHarness, amount: number): Promise<void> {
  await harness.money(
    'moveCash',
    { kind: 'float', amount, reason: 'Modal', account: null },
    harness.cashierId,
  );
}

/** A cash-out as recorded; a store cost carries its receipt photo. */
function take(kind: string, amount: number, extra: Record<string, unknown> = {}) {
  const receipt = kind === 'expense' ? h!.photo(1) : null;
  return { kind, amount, reason: 'Bayar listrik', account: null, receipt, ...extra };
}

/** A nota of its own, for a second cost. */
const nota = (n: number) => ({ receipt: h!.photo(n) });

/** What the counter asks the owner for: the cash-out it will record, under its id. */
function asked(kind: string, amount: number) {
  return { entryId: newId(), kind, amount, reason: 'Bayar listrik' };
}

async function ask(harness: RepairHarness, input: Record<string, unknown>): Promise<string> {
  const { requestId } = (await harness.approvals(
    'requestApproval',
    { kind: MONEY_APPROVAL_KIND.cashOut, input, reason: 'Tagihan bulan ini' },
    harness.cashierId,
  )) as { requestId: string };
  return requestId;
}

describe('a store cost above the store limit', () => {
  test('a cashier takes up to the limit alone, and no more', async () => {
    h = await openRepairHarness(9601);
    await float(h, 2_000_000);
    await h.money('moveCash', take('expense', DEFAULT_COST_LIMIT), h.cashierId);
    await refused(
      h.money('moveCash', take('expense', DEFAULT_COST_LIMIT + 1), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
  });

  test('a cashier hands the owner any amount, and an owner is asked whether they got it', async () => {
    h = await openRepairHarness(9602);
    await float(h, 2_000_000);
    const { entryId } = (await h.money('moveCash', take('withdrawal', 1_500_000), h.cashierId)) as {
      entryId: string;
    };
    const open = (await h.moneyQuery('cashHandovers', {}, h.storeOwnerId)).rows as {
      id: string;
      amount: number;
      createdBy: string;
    }[];
    expect(open).toMatchObject([{ id: entryId, amount: 1_500_000, createdBy: h.cashierId }]);
    // Asking for one first is refused: there is nothing to approve.
    const err = await ask(h, asked('withdrawal', 100_000)).catch((e: unknown) => e);
    expect((err as DomainError).code).toBe('ENTITY_NOT_FOUND');
  });
});

describe("a cash-out in an owner's name", () => {
  test('on a shared device needs their approval PIN, within the limit too; a cashier needs none', async () => {
    h = await openRepairHarness(9631, undefined, { decisionProven: () => false });
    await float(h, 2_000_000);
    for (const kind of ['withdrawal', 'expense']) {
      await refused(
        h.money('moveCash', take(kind, 100_000), h.storeOwnerId),
        'platform.refusal.decisionNeedsPin',
      );
    }
    // A cashier's own cash-out within the limit is no decision.
    await h.money('moveCash', take('withdrawal', 100_000), h.cashierId);
  });

  test('proven, an owner spends any amount, and a cashier still only to the day’s limit', async () => {
    h = await openRepairHarness(9632);
    await float(h, 2_000_000);
    await h.money('moveCash', take('expense', 900_000), h.storeOwnerId);
    await h.money('moveCash', take('expense', DEFAULT_COST_LIMIT, nota(2)), h.cashierId);
    await refused(
      h.money('moveCash', take('expense', 1, nota(3)), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
  });
});

describe('a store cost’s nota backs one cost', () => {
  test('the same photo, or the same bytes under another id, is refused on a second cost while the first stands', async () => {
    h = await openRepairHarness(9633);
    await float(h, 2_000_000);
    const receipt = h.photo(7);
    const { entryId } = (await h.money(
      'moveCash',
      take('expense', 50_000, { receipt }),
      h.cashierId,
    )) as { entryId: string };
    await refused(
      h.money('moveCash', take('expense', 50_000, { receipt }), h.cashierId),
      'money.refusal.receiptUsed',
    );
    const copy = { ...h.photo(8), sha256: receipt.sha256 };
    await refused(
      h.money('moveCash', take('expense', 50_000, { receipt: copy }), h.storeOwnerId),
      'money.refusal.receiptUsed',
    );
    // Its cost cancelled, the nota may back the cost it was really for.
    await h.money('voidCashMove', { entryId, reason: 'Salah jumlah' }, h.storeOwnerId);
    await h.money('moveCash', take('expense', 40_000, { receipt }), h.cashierId);
  });
});

describe('the limit is for a day of cash-outs', () => {
  const DAY = 86_400_000;

  test('a cost split into smaller ones, or over two drawers, is refused once the day passes the limit', async () => {
    h = await openRepairHarness(9611);
    await float(h, 3_000_000);
    const { drawer: second } = (await h.money(
      'saveDrawer',
      { name: 'Laci aksesoris' },
      h.ownerId,
    )) as { drawer: string };
    const change = { kind: 'float', amount: 1_000_000, reason: 'Modal', account: null };
    await h.money('moveCash', { ...change, drawer: second }, h.cashierId);
    await h.money('moveCash', take('expense', 300_000, nota(2)), h.cashierId);
    for (const drawer of ['cash', second]) {
      await refused(
        h.money('moveCash', take('expense', 300_000, { ...nota(3), drawer }), h.cashierId),
        'money.refusal.cashOutNeedsApproval',
      );
    }
    await h.money(
      'moveCash',
      take('expense', 200_000, { ...nota(4), drawer: second }),
      h.cashierId,
    );
    // Cash handed to the owner is no cost, and each person has their own day.
    await h.money('moveCash', take('withdrawal', 700_000), h.cashierId);
    await h.money('moveCash', take('expense', 300_000, nota(5)), h.managerId);
    // A new store day starts again.
    h.advance(DAY);
    await h.money('moveCash', take('expense', 500_000, nota(6)), h.cashierId);
  });

  test('bank deposits are not limited, and leave the day’s costs alone', async () => {
    h = await openRepairHarness(9612);
    await float(h, 3_000_000);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.ownerId,
    )) as { accountId: string };
    const account = `account:${accountId}`;
    // Above the limit, twice in a day, with no approval: the bank statement checks a deposit.
    await h.money('moveCash', take('deposit', 900_000, { account }), h.cashierId);
    await h.money('moveCash', take('deposit', 900_000, { account }), h.cashierId);
    // The day's costs still have the whole limit.
    await h.money('moveCash', take('expense', DEFAULT_COST_LIMIT), h.cashierId);
    const today = await h.moneyQuery(
      'cashedOutToday',
      { drawer: 'cash', at: h.now() },
      h.cashierId,
    );
    expect(today.rows).toEqual([{ limit: DEFAULT_COST_LIMIT, total: DEFAULT_COST_LIMIT }]);
  });

  test('an approver reads what the asker already spent that day, from any drawer', async () => {
    h = await openRepairHarness(9613);
    await float(h, 3_000_000);
    const dayStart = h.now();
    await h.money('moveCash', take('expense', 200_000, nota(2)), h.cashierId);
    await h.money('moveCash', take('withdrawal', 90_000), h.cashierId);
    await h.money('moveCash', take('expense', 150_000, nota(3)), h.managerId);
    const spent = await h.moneyQuery(
      'costsTaken',
      { userId: h.cashierId, from: dayStart, before: h.now() + 1 },
      h.ownerId,
    );
    expect(spent.rows).toEqual([{ total: 200_000 }]);
  });

  test('the form asks the owner by the day’s total, as the rule judges', () => {
    const runtime = {
      hasPermission: () => false,
      approvals: { hasPermission: () => true },
    };
    const day = (total: number) => ({ limit: 500_000, total });
    const cost = { kind: 'expense', amount: 300_000, throughBank: false } as const;
    expect(cashOutAsk(runtime, cost, day(0)).asking).toBe(false);
    expect(cashOutAsk(runtime, cost, day(300_000))).toMatchObject({
      asking: true,
      limit: 500_000,
      today: 300_000,
    });
    // Cash for the owner is never asked about first.
    const draw = { kind: 'withdrawal', amount: 900_000 } as const;
    expect(cashOutAsk(runtime, { ...draw, throughBank: false }, day(500_000)).asking).toBe(false);
    // Out of a bank account nobody confirms it afterwards, so it is.
    expect(cashOutAsk(runtime, { ...draw, throughBank: true }, day(0)).asking).toBe(true);
  });
});

describe('a bank deposit ("Setor ke bank")', () => {
  async function bank(harness: RepairHarness, kind = 'transfer'): Promise<string> {
    const { accountId } = (await harness.money(
      'saveAccount',
      { kind, name: kind === 'transfer' ? 'BRI toko' : 'QRIS toko' },
      harness.ownerId,
    )) as { accountId: string };
    return `account:${accountId}`;
  }

  test('goes into a bank account, never a QRIS or card machine', async () => {
    h = await openRepairHarness(9611);
    await float(h, 2_000_000);
    const qris = await bank(h, 'qris');
    await refused(
      h.money('moveCash', take('deposit', 100_000, { account: qris }), h.cashierId),
      'money.refusal.accountNotUsable',
    );
    await h.money('moveCash', take('deposit', 100_000, { account: await bank(h) }), h.cashierId);
  });

  test('of any amount needs no store owner, and is never asked of one', async () => {
    h = await openRepairHarness(9612);
    await float(h, 2_000_000);
    const bri = await bank(h);
    await h.money('moveCash', take('deposit', 900_000, { account: bri }), h.cashierId);
    // A deposit request is refused (the rule's basis is none: `targetNotFound` on a push), so a
    // waiting one from before reads as closed: there is nothing to approve.
    const err = await ask(h, { ...asked('deposit', 900_000), account: bri }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('ENTITY_NOT_FOUND');
  });

  test('waits in Cek catatan bank until the owner finds it on the statement', async () => {
    h = await openRepairHarness(9613);
    await float(h, 2_000_000);
    const { entryId } = (await h.money(
      'moveCash',
      take('deposit', 300_000, { account: await bank(h) }),
      h.cashierId,
    )) as { entryId: string };
    const open = async () =>
      (await h!.moneyQuery('paymentChecks', {}, h!.storeOwnerId)).rows.map(
        (row) => (row as { id: string }).id,
      );
    expect(await open()).toEqual([entryId]);
    await h.money('checkPayment', { entryId, outcome: 'matched' }, h.storeOwnerId);
    expect(await open()).toEqual([]);
  });

  test('a store owner takes any amount themselves', async () => {
    h = await openRepairHarness(9602);
    await float(h, 2_000_000);
    await h.money('moveCash', take('withdrawal', 1_500_000), h.storeOwnerId);
  });

  test('the owner approves the request, and the cashier records exactly that cash-out', async () => {
    h = await openRepairHarness(9603);
    await float(h, 2_000_000);
    const { drawer: second } = (await h.money(
      'saveDrawer',
      { name: 'Laci aksesoris' },
      h.ownerId,
    )) as { drawer: string };
    const request = asked('expense', 800_000);
    const { entryId } = request;
    const requestId = await ask(h, request);

    // Asked is not approved: the cashier still cannot record it.
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId }), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);

    // The approval is for this record only: not more, not from another drawer, not under another id.
    await refused(
      h.money('moveCash', take('expense', 800_001, { entryId }), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId, drawer: second }), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    await refused(
      h.money('moveCash', take('expense', 800_000), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    // The owner approved the cashier: a colleague at the same drawer cannot use it.
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId }), h.managerId),
      'money.refusal.cashOutNeedsApproval',
    );
    const { entryId: recorded } = (await h.money(
      'moveCash',
      take('expense', 800_000, { entryId }),
      h.cashierId,
    )) as { entryId: string };
    expect(recorded).toBe(entryId);
    // Used once: the same approval records nothing a second time.
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId }), h.cashierId),
      'money.refusal.alreadyRecorded',
    );
  });

  test('the asker takes back an approved cash-out they no longer need, and it records nothing', async () => {
    h = await openRepairHarness(9614);
    await float(h, 2_000_000);
    const request = asked('expense', 800_000);
    const { entryId } = request;
    const requestId = await ask(h, request);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const row = async () =>
      (await h!.approvalsQuery('approvalRequest', { requestId }, h!.cashierId)).rows[0]!;
    expect(await row()).toMatchObject({ status: 'approved', openPermit: true });
    // Only the asker takes it back.
    await refused(
      h.approvals('withdrawRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.notYours',
    );
    await h.approvals('withdrawRequest', { requestId }, h.cashierId);
    expect(await row()).toMatchObject({ status: 'withdrawn', openPermit: false });
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId }), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
  });

  test('a cash-out already recorded under its approval cannot be taken back', async () => {
    h = await openRepairHarness(9615);
    await float(h, 2_000_000);
    const request = asked('expense', 800_000);
    const requestId = await ask(h, request);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    await h.money('moveCash', take('expense', 800_000, { entryId: request.entryId }), h.cashierId);
    expect(
      (await h.approvalsQuery('approvalRequest', { requestId }, h.cashierId)).rows[0],
    ).toMatchObject({ status: 'approved', openPermit: false });
    await refused(
      h.approvals('withdrawRequest', { requestId }, h.cashierId),
      'approvals.refusal.permitUsed',
    );
  });

  test('a waiting cash-out request is withdrawn by its asker and never approved', async () => {
    h = await openRepairHarness(9616);
    await float(h, 2_000_000);
    const requestId = await ask(h, asked('expense', 800_000));
    await h.approvals('withdrawRequest', { requestId }, h.cashierId);
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.alreadyAnswered',
    );
  });

  test('an approval for one drawer takes nothing from another', async () => {
    h = await openRepairHarness(9607);
    const { drawer: second } = (await h.money(
      'saveDrawer',
      { name: 'Laci aksesoris' },
      h.ownerId,
    )) as { drawer: string };
    await float(h, 2_000_000);
    await h.money(
      'moveCash',
      { kind: 'float', amount: 2_000_000, reason: 'Modal', account: null, drawer: second },
      h.cashierId,
    );
    const request = { ...asked('expense', 800_000), drawer: second };
    await h.approvals('approveRequest', { requestId: await ask(h, request) }, h.storeOwnerId);
    const { entryId } = request;
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId }), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    await h.money('moveCash', take('expense', 800_000, { entryId, drawer: second }), h.cashierId);
  });

  test('only a store owner approves a cash-out', async () => {
    h = await openRepairHarness(9604);
    await float(h, 2_000_000);
    const requestId = await ask(h, asked('expense', 700_000));
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.cannotDecide',
    );
  });

  test("the owner sets the store's limit, down to asking for every cost", async () => {
    h = await openRepairHarness(9605);
    await float(h, 2_000_000);
    const saved = async () => (await h!.moneyQuery('costLimit', {}, h!.ownerId)).rows;
    expect(await saved()).toEqual([{ amount: DEFAULT_COST_LIMIT }]);
    await h.money('setCostLimit', { amount: 0 }, h.ownerId);
    expect(await saved()).toEqual([{ amount: 0 }]);
    await refused(
      h.money('moveCash', take('expense', 1_000), h.cashierId),
      'money.refusal.cashOutNeedsApproval',
    );
    await h.money('setCostLimit', { amount: 1_500_000 }, h.ownerId);
    await h.money('moveCash', take('expense', 1_200_000), h.cashierId);
    // Nobody the limit holds sets it.
    for (const userId of [h.cashierId, h.managerId]) {
      const err = await h
        .money('setCostLimit', { amount: 9_000_000 }, userId)
        .catch((e: unknown) => e);
      expect((err as DomainError).code).toBe('PERMISSION_DENIED');
    }
  });
});

describe('a store cost carries its receipt photo', () => {
  async function recorded(harness: RepairHarness, entryId: string) {
    const rows = (
      await harness.moneyQuery(
        'moneyEntries',
        { from: 0, to: Date.now() + 60_000, ids: [entryId] },
        harness.ownerId,
      )
    ).rows as { id: string; receipt: unknown }[];
    return rows[0];
  }

  test('nobody records a store cost without one, the store owner included', async () => {
    h = await openRepairHarness(9606);
    await float(h, 500_000);
    for (const userId of [h.cashierId, h.storeOwnerId]) {
      await refused(
        h.money('moveCash', take('expense', 10_000, { receipt: null }), userId),
        'money.refusal.receiptRequired',
      );
    }
    const photo = h.photo(2);
    const { entryId } = (await h.money(
      'moveCash',
      take('expense', 10_000, { receipt: photo }),
      h.cashierId,
    )) as { entryId: string };
    expect((await recorded(h, entryId))?.receipt).toEqual(photo);
  });

  test('cash for the owner needs none, and a photo sent with it is not kept', async () => {
    h = await openRepairHarness(9607);
    await float(h, 500_000);
    const { entryId } = (await h.money(
      'moveCash',
      take('withdrawal', 10_000, { receipt: h.photo(3) }),
      h.cashierId,
    )) as { entryId: string };
    expect((await recorded(h, entryId))?.receipt).toBeNull();
  });

  test('an approved store cost is recorded with its photo, and refused without one', async () => {
    h = await openRepairHarness(9608);
    await float(h, 1_000_000);
    const request = asked('expense', 800_000);
    const requestId = await ask(h, request);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const entryId = request.entryId;
    await refused(
      h.money('moveCash', take('expense', 800_000, { entryId, receipt: null }), h.cashierId),
      'money.refusal.receiptRequired',
    );
    await h.money('moveCash', take('expense', 800_000, { entryId }), h.cashierId);
    expect((await recorded(h, entryId))?.receipt).not.toBeNull();
  });
});
