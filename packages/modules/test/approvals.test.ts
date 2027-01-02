// Approval requests through the real runtime (product-scope.md, "Managers, limits, approvals and
// roles"): someone asks for a decision they may not make, an owner (or someone whose limit covers
// it) approves, and the decision is recorded as the approver's in the same step. Every refusal has
// its control: the same step by someone allowed, or before the servisan moved on.
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  bindModulePort,
  DomainError,
  ledSpan,
  limitOfAllowance,
  readLimitUses,
  refusalKeyOf,
  type LedSpan,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { formatMoney, initI18n } from '@bolusi/i18n';

import approvalsEn from '../src/approvals/i18n/en.json' with { type: 'json' };
import approvalsId from '../src/approvals/i18n/id.json' with { type: 'json' };
import payEn from '../src/pay/i18n/en.json' with { type: 'json' };
import payId from '../src/pay/i18n/id.json' with { type: 'json' };
import { withdrawCopy } from '../src/approvals/decide.js';
import { approvalKindKey } from '../src/approvals/i18n.js';
import { approvalKinds } from '../src/index.js';
import { approvedUnit } from '../src/approvals/rules.js';
import type { ApprovalRow } from '../src/approvals/queries.js';
import { registerApprovalsCatalog } from '../src/approvals/i18n.js';
import { registerPayCatalog } from '../src/pay/i18n.js';
import { describeRepairApproval } from '../src/repair/approval-copy.js';
import { voidBasis } from '../src/money/approval-kinds.js';
import { repairModule } from '../src/repair/manifest.js';
import { cancelFeeRequest } from '../src/repair/cancel-fee-ask.js';
import { cancelRoom } from '../src/repair/queries.js';
import { tn } from '../src/repair/i18n.js';
import {
  boardViews,
  opensAttention,
  readerAbilities,
  repairAbilities,
  ticketActions,
} from '../src/repair/flows.js';
import { answerableAsk, holdsStep, standingAsk } from '../src/approvals/standing.js';
import { saleCancelStatus } from '../src/sales/sale-cancel.js';
import { saleReturnStatus } from '../src/sales/sale-return.js';
import {
  accessoriesBack,
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

let h: RepairHarness | null = null;
beforeAll(() => {
  initI18n({ locale: 'id' });
});
afterEach(async () => {
  await h?.close();
  h = null;
});

async function refused(p: Promise<unknown>, key: string, code?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${key}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(key);
  if (code !== undefined) expect((err as DomainError).code).toBe(code);
}

async function openTicket(
  harness: RepairHarness,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const { ticketId } = (await harness.run(
    'openTicket',
    intake(harness, overrides),
    harness.cashierId,
  )) as { ticketId: string };
  return ticketId;
}

/** A servisan of 750.000 repaired and waiting at the counter. */
async function repaired(harness: RepairHarness, overrides: Record<string, unknown> = {}) {
  const ticketId = await openTicket(harness, overrides);
  await harness.run(
    'startWork',
    { ticketId, beforePhotos: [harness.photo(20)] },
    harness.technicianId,
  );
  await harness.run(
    'markRepaired',
    { ticketId, afterPhotos: [harness.photo(21)] },
    harness.technicianId,
  );
  return ticketId;
}

/** The counter hands the phone over with `cash` paid and the rest left as a debt. */
const unpaidHandover = (harness: RepairHarness, ticketId: string, cash: number) => ({
  ticketId,
  handoverPhoto: harness.photo(7),
  signature: harness.photo(8),
  checklist: accessoriesBack(),
  payments: cash > 0 ? [{ account: 'cash', amount: cash }] : [],
  unpaidReason: 'Bayar Jumat',
});

const discountLine = (ticketId: string, amount: number) => ({
  ticketId,
  kind: 'discount',
  description: 'Diskon langganan',
  amount: -amount,
  reason: 'Pelanggan langganan',
  customerAgreed: true,
});

async function ask(
  harness: RepairHarness,
  kind: string,
  input: Record<string, unknown>,
  userId: string,
): Promise<string> {
  const { requestId } = (await harness.approvals(
    'requestApproval',
    { kind, input, reason: 'Pelanggan minta' },
    userId,
  )) as { requestId: string };
  return requestId;
}

async function ticket(harness: RepairHarness, ticketId: string) {
  return (await harness.query('getTicket', { ticketId }, harness.ownerId)).rows[0];
}

async function request(harness: RepairHarness, requestId: string, userId: string) {
  return (
    await harness.approvalsQuery('approvalRequest', { requestId, now: harness.now() }, userId)
  ).rows[0];
}

describe('a discount asked for by the counter', () => {
  test('the owner approves it, and the discount is the owner’s', async () => {
    h = await openRepairHarness(9501);
    const ticketId = await openTicket(h);
    // Control: the counter cannot give it themselves.
    await refused(
      h.run('changeQuote', discountLine(ticketId, 20_000), h.cashierId),
      'repair.refusal.discountOwnerOnly',
    );
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);

    const mine = await request(h, requestId, h.cashierId);
    expect(mine).toMatchObject({ status: 'waiting', amount: 20_000, mine: true, canDecide: false });
    const inbox = (await h.approvalsQuery('approvalRequests', {}, h.storeOwnerId)).rows;
    expect(inbox.map((row) => [row.id, row.canDecide])).toEqual([[requestId, true]]);
    // Someone who can neither ask nor decide it sees nothing waiting.
    expect((await h.approvalsQuery('approvalRequests', {}, h.technicianId)).rows).toEqual([]);

    await h.approvals('approveRequest', { requestId, note: 'Oke' }, h.storeOwnerId);
    expect(await request(h, requestId, h.cashierId)).toMatchObject({
      status: 'approved',
      decidedBy: h.storeOwnerId,
      note: 'Oke',
    });
    const line = (await ticket(h, ticketId)).quoteLines.find(
      (row: { kind: string }) => row.kind === 'discount',
    );
    expect(line).toMatchObject({ amount: -20_000, createdBy: h.storeOwnerId });
  });

  test('never by the asker, and only by someone holding the decision', async () => {
    h = await openRepairHarness(9502);
    const ticketId = await openTicket(h);
    const own = await ask(h, 'repair.discount', discountLine(ticketId, 10_000), h.storeOwnerId);
    await refused(
      h.approvals('approveRequest', { requestId: own }, h.storeOwnerId),
      'approvals.refusal.ownRequest',
      'PERMISSION_DENIED',
    );
    await h.approvals('withdrawRequest', { requestId: own }, h.storeOwnerId);

    const asked = await ask(h, 'repair.discount', discountLine(ticketId, 10_000), h.cashierId);
    // Approving runs the price change, which a technician cannot make.
    await expect(
      h.approvals('approveRequest', { requestId: asked }, h.technicianId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await refused(
      h.approvals('rejectRequest', { requestId: asked }, h.technicianId),
      'approvals.refusal.cannotDecide',
    );
    // A technician cannot change prices, so cannot ask for a discount either.
    await refused(
      ask(h, 'repair.discount', discountLine(ticketId, 5_000), h.technicianId),
      'approvals.refusal.cannotAsk',
    );
    await h.approvals('approveRequest', { requestId: asked }, h.ownerId);
  });

  test('a manager approves within their limit only, and the request keeps waiting', async () => {
    h = await openRepairHarness(9503);
    const ticketId = await openTicket(h);
    const big = await ask(h, 'repair.discount', discountLine(ticketId, 50_001), h.cashierId);
    await refused(
      h.approvals('approveRequest', { requestId: big }, h.managerId),
      'approvals.refusal.overLimit',
    );
    expect((await request(h, big, h.cashierId)).status).toBe('waiting');
    await h.approvals('approveRequest', { requestId: big }, h.ownerId);

    const other = await openTicket(h, { customer: { name: 'Yakob Wenda', phone: '081299990000' } });
    const small = await ask(h, 'repair.discount', discountLine(other, 50_000), h.cashierId);
    await h.approvals('approveRequest', { requestId: small }, h.managerId);
  });

  test('one waiting request per decision, and it closes when the servisan changes', async () => {
    h = await openRepairHarness(9504);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    await refused(
      ask(h, 'repair.discount', discountLine(ticketId, 15_000), h.cashierId),
      'approvals.refusal.alreadyAsked',
    );
    // The price moves on before anyone answers.
    await h.run(
      'changeQuote',
      { ...discountLine(ticketId, 0), kind: 'part', amount: 50_000, description: 'Baterai' },
      h.cashierId,
    );
    expect((await request(h, requestId, h.storeOwnerId)).status).toBe('closed');
    expect((await h.approvalsQuery('approvalRequests', {}, h.storeOwnerId)).rows).toEqual([]);
    await expect(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    // Asking again against the new price is fine.
    await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
  });

  test('the oldest request stays listed however many were asked after it', async () => {
    h = await openRepairHarness(9506);
    const ticketId = await openTicket(h);
    const oldest = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    const row = await h.db
      .selectFrom('approvalRequests')
      .selectAll()
      .where('id', '=', oldest)
      .executeTakeFirstOrThrow();
    const later = Array.from({ length: 220 }, (_, i) => ({
      ...row,
      id: `01920000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      requestedAt: Number(row.requestedAt) + i + 1,
    }));
    await h.db.insertInto('approvalRequests').values(later).execute();
    const { rows } = await h.approvalsQuery('approvalRequests', {}, h.storeOwnerId);
    expect(rows).toHaveLength(221);
    expect(rows.map((one) => one.id)).toContain(oldest);
  });

  test('a thousand closed requests hide no open one, and only their basis is read', async () => {
    h = await openRepairHarness(9507);
    const ticketId = await openTicket(h);
    const open = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    const row = await h.db
      .selectFrom('approvalRequests')
      .selectAll()
      .where('id', '=', open)
      .executeTakeFirstOrThrow();
    const closed = Array.from({ length: 1000 }, (_, i) => ({
      ...row,
      id: `01920000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      basis: 'an earlier price',
      requestedAt: Number(row.requestedAt) + (i % 2 === 0 ? i + 1 : -i),
    }));
    for (let i = 0; i < closed.length; i += 250) {
      await h.db
        .insertInto('approvalRequests')
        .values(closed.slice(i, i + 250))
        .execute();
    }
    const amount = vi.spyOn(approvalKinds['repair.discount']!, 'amount');
    const { rows } = await h.approvalsQuery('approvalRequests', {}, h.storeOwnerId);
    expect(rows.map((one) => one.id)).toEqual([open]);
    // Both for the open one: to find it, then to show it.
    expect(amount).toHaveBeenCalledTimes(2);
    amount.mockRestore();
  });

  test('only the asker withdraws, and a withdrawn request is never approved', async () => {
    h = await openRepairHarness(9505);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    await refused(
      h.approvals('withdrawRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.notYours',
    );
    await h.approvals('withdrawRequest', { requestId }, h.cashierId);
    await expect(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  test('an approved decision cannot be withdrawn: it was already made', async () => {
    h = await openRepairHarness(9508);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect((await request(h, requestId, h.cashierId)).openPermit).toBe(false);
    await refused(
      h.approvals('withdrawRequest', { requestId }, h.cashierId),
      'approvals.refusal.alreadyAnswered',
    );
  });

  test('a price that does not drop needs no approval', async () => {
    h = await openRepairHarness(9506);
    const ticketId = await openTicket(h);
    await refused(
      ask(
        h,
        'repair.discount',
        { ...discountLine(ticketId, 0), kind: 'part', amount: 10_000 },
        h.cashierId,
      ),
      'approvals.refusal.notNeeded',
    );
  });
});

describe('the approval PIN prompt', () => {
  const portOf = (userId: string) =>
    bindModulePort(repairModule, h!.runtime, {
      tenantId: h!.tenantId,
      storeId: h!.storeId,
      deviceId: h!.deviceId,
      userId,
    });

  test('a refused decision asks its maker once, and saves once their PIN opened a session', async () => {
    let proven = false;
    const asked: string[] = [];
    h = await openRepairHarness(9511, undefined, {
      decisionProven: () => proven,
      askDecision: (userId) => {
        asked.push(userId);
        proven = true;
        return Promise.resolve(true);
      },
    });
    const ticketId = await openTicket(h);
    await portOf(h.ownerId).run('cancelTicket', { ticketId, reason: 'Batal' });
    expect(asked).toEqual([h.ownerId]);
    // Within the session's minutes the next decision does not ask again.
    const second = await openTicket(h);
    await portOf(h.ownerId).run('cancelTicket', { ticketId: second, reason: 'Batal' });
    expect(asked).toEqual([h.ownerId]);
  });

  test('the prompt is told what it approves: the op, and the discount with its size', async () => {
    const about: unknown[] = [];
    h = await openRepairHarness(9513, undefined, {
      decisionProven: () => false,
      askDecision: (_userId, decision) => {
        about.push(decision);
        return Promise.resolve(false);
      },
    });
    const ticketId = await openTicket(h);
    await expect(
      portOf(h.ownerId).run('changeQuote', { ...discountLine(ticketId, 50_000), kind: 'discount' }),
    ).rejects.toThrow();
    // A cancel is its own decision: the op names it, so nothing is added beside it.
    await expect(
      portOf(h.ownerId).run('cancelTicket', { ticketId, reason: 'Batal' }),
    ).rejects.toThrow();
    expect(about).toEqual([
      { opType: 'repair.quote_changed', permissionId: 'repair.discount', amount: 50_000 },
      { opType: 'repair.ticket_cancelled', permissionId: null, amount: null },
    ]);
  });

  test('a prompt closed without the PIN, or a session that did not open, leaves it refused', async () => {
    let answer = false;
    const asked: string[] = [];
    h = await openRepairHarness(9512, undefined, {
      decisionProven: () => false,
      askDecision: (userId) => {
        asked.push(userId);
        return Promise.resolve(answer);
      },
    });
    const ticketId = await openTicket(h);
    for (const opened of [false, true]) {
      answer = opened;
      await refused(
        portOf(h.ownerId).run('cancelTicket', { ticketId, reason: 'Batal' }),
        'platform.refusal.decisionNeedsPin',
        'PERMISSION_DENIED',
      );
    }
    // Asked once per try: a second refusal is not asked again.
    expect(asked).toEqual([h.ownerId, h.ownerId]);
  });
});

describe('a shared device whose PIN was not checked online', () => {
  test('asks for a decision but cannot make one', async () => {
    let proven = true;
    h = await openRepairHarness(9507, undefined, { decisionProven: () => proven });
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const cancelledId = await openTicket(h);
    await h.run('cancelTicket', { ticketId: cancelledId, reason: 'Batal' }, h.storeOwnerId);
    const ticketId = await openTicket(h);
    proven = false;

    // Asking is not deciding, even when the ask permission is itself a decision (cancel).
    const fee = await ask(
      h,
      'repair.cancelFee',
      { ticketId: cancelledId, fee: 40_000, reason: 'Pelanggan lama' },
      h.managerId,
    );
    const discount = await ask(h, 'repair.discount', discountLine(ticketId, 50_001), h.managerId);
    expect((await request(h, fee, h.managerId)).status).toBe('waiting');
    expect((await request(h, discount, h.managerId)).status).toBe('waiting');

    // Deciding needs the PIN: a discount within the manager's limit, the owner's own, a cancel.
    for (const userId of [h.managerId, h.ownerId]) {
      await refused(
        h.run('changeQuote', discountLine(ticketId, 10_000), userId),
        'platform.refusal.decisionNeedsPin',
        'PERMISSION_DENIED',
      );
    }
    await refused(
      h.run('cancelTicket', { ticketId, reason: 'Batal' }, h.ownerId),
      'platform.refusal.decisionNeedsPin',
      'PERMISSION_DENIED',
    );
    // Control: an ordinary price change uses no decision.
    await h.run(
      'changeQuote',
      { ...discountLine(ticketId, 0), kind: 'part', amount: 50_000, description: 'Baterai' },
      h.cashierId,
    );
  });
});

describe('a cancel asked for by the counter', () => {
  test('the owner approves it at the asked fee', async () => {
    h = await openRepairHarness(9511);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    const input = { ticketId, reason: 'Pelanggan batal', fee: 30_000 };
    await expect(h.run('cancelTicket', input, h.cashierId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const requestId = await ask(h, 'repair.cancel', input, h.cashierId);
    expect((await request(h, requestId, h.ownerId)).amount).toBe(70_000);
    // 70.000 below the fee is beyond the manager's 50.000.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await ticket(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 30_000 });
  });

  test('an approved cancel keeps the fee it charged, and reads undone once opened again', async () => {
    h = await openRepairHarness(9598);
    const fees = (beforeWork: number) =>
      h!.run('setCancelFees', { beforeWork, afterWork: 150_000, unrepairable: 0 }, h!.storeOwnerId);
    await fees(40_000);
    const ticketId = await openTicket(h);
    // Asked at the store's own fee, with none typed.
    const requestId = await ask(
      h,
      'repair.cancel',
      { ticketId, reason: 'Pelanggan batal' },
      h.cashierId,
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    await fees(90_000);
    const answered = (await request(h, requestId, h.cashierId)).subject;
    expect(answered?.cancel).toEqual({ fee: 40_000 });
    expect(answered?.undone).toBeUndefined();
    await h.run('reopenCancelled', { ticketId, reason: 'Jadi servis' }, h.storeOwnerId);
    expect((await request(h, requestId, h.cashierId)).subject).toMatchObject({
      cancel: { fee: 40_000 },
      undone: true,
    });
  });

  test('a smaller fee counts with the discounts on the servisan, as the rule counts it', async () => {
    h = await openRepairHarness(9513);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('changeQuote', discountLine(ticketId, 30_000), h.ownerId);
    const input = { ticketId, reason: 'Pelanggan batal', fee: 70_000 };
    const requestId = await ask(h, 'repair.cancel', input, h.cashierId);
    // 30.000 below the fee alone is within the manager's 50.000; with the 30.000 discount it is not.
    expect(await request(h, requestId, h.managerId)).toMatchObject({
      amount: 30_000,
      counted: 60_000,
    });
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await ticket(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 70_000 });
  });

  test('a rejection records the note and changes nothing', async () => {
    h = await openRepairHarness(9512);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.cancel', { ticketId, reason: 'Batal' }, h.cashierId);
    await h.approvals('rejectRequest', { requestId, note: 'Telepon dulu' }, h.storeOwnerId);
    expect(await request(h, requestId, h.cashierId)).toMatchObject({
      status: 'rejected',
      note: 'Telepon dulu',
    });
    expect((await ticket(h, ticketId)).outcome).toBe('received');
    // The asker reads their own answered requests back; nobody else's come with them.
    const mine = await h.approvalsQuery('approvalRequests', { mine: true }, h.cashierId);
    expect(mine.rows).toMatchObject([{ id: requestId, status: 'rejected', mine: true }]);
    const owners = await h.approvalsQuery('approvalRequests', { mine: true }, h.storeOwnerId);
    expect(owners.rows).toEqual([]);
  });
});

describe('an ask for a step the servisan no longer allows', () => {
  test('is refused when asked, not left waiting for an approval that cannot run', async () => {
    h = await openRepairHarness(9515);
    const ticketId = await repaired(h);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    // Taken back the same day: in the store again, but once handed over it is never cancelled.
    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.storeOwnerId);
    await refused(
      ask(h, 'repair.cancel', { ticketId, reason: 'Batal' }, h.cashierId),
      'repair.refusal.handedOverBefore',
    );
    // Nothing to take back now that it is in the store.
    await refused(
      ask(h, 'repair.undoHandover', { ticketId, reason: 'Salah' }, h.managerId),
      'repair.refusal.notReturned',
    );
    // Not cancelled, so there is no fee to change.
    await expect(
      ask(h, 'repair.cancelFee', { ticketId, fee: 0, reason: 'Kenal' }, h.managerId),
    ).rejects.toMatchObject({ code: 'ENTITY_NOT_FOUND' });
    // Control: an open servisan's cancel is asked as before.
    const other = await openTicket(h, { customer: { name: 'Yakob Wenda', phone: '081299990000' } });
    await ask(h, 'repair.cancel', { ticketId: other, reason: 'Batal' }, h.cashierId);
  });

  test('the servisan page stops offering a step already asked of someone else', async () => {
    const at = await openRepairHarness(9516);
    h = at;
    const ticketId = await openTicket(at);
    await ask(at, 'repair.cancel', { ticketId, reason: 'Batal' }, at.cashierId);
    const point = at.runtime.commands.enforcementPoint;
    const identity = (userId: string) => ({
      tenantId: at.tenantId,
      storeId: at.storeId,
      deviceId: at.deviceId,
      userId,
    });
    const limitOf = (userId: string) => (id: string) =>
      limitOfAllowance(point.allowance(identity(userId), id));
    const waitingFor = async (userId: string) =>
      (await at.approvalsQuery('approvalRequests', { targetId: ticketId }, userId)).rows
        .filter((row) =>
          holdsStep(row, (id, record) => at.runtime.commands.roomOf(identity(userId), id, record)),
        )
        .map((row) => row.kind);
    const row = await ticket(at, ticketId);
    const offered = (userId: string, asks: readonly string[]) =>
      ticketActions(
        row,
        repairAbilities((id) => point.hasPermission(identity(userId), id), limitOf(userId)),
        userId,
        at.now(),
        null,
        asks,
      );
    expect(offered(at.cashierId, await waitingFor(at.cashierId))).not.toContain('cancel');
    expect(offered(at.cashierId, [])).toContain('cancel');
    // Whoever may answer it still cancels from the page.
    expect(offered(at.storeOwnerId, await waitingFor(at.storeOwnerId))).toContain('cancel');
  });
});

describe('a request whose servisan changed since it was asked', () => {
  test('a cancel waits while the phone is out for repair, saying why, and goes on once it is back', async () => {
    h = await openRepairHarness(9541);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    const requestId = await ask(h, 'repair.cancel', { ticketId, reason: 'Batal' }, h.cashierId);
    await h.run('sendDeviceOut', { ticketId, to: 'Pak Budi', photo: h.photo(40) }, h.cashierId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      status: 'waiting',
      canDecide: true,
      held: 'repair.refusal.outside',
    });
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'repair.refusal.outside',
    );
    await h.run('takeDeviceBack', { ticketId, note: '' }, h.cashierId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({ held: null });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect((await ticket(h, ticketId)).outcome).toBe('cancelled');
  });

  /** A handover the manager asks to take back, past their limit, with the phone gone home. */
  async function undoAsked(at: RepairHarness) {
    const ticketId = await repaired(at);
    await at.run('returnDevice', (await paidHandover(at, ticketId)) as never, at.cashierId);
    const requestId = await ask(
      at,
      'repair.undoHandover',
      { ticketId, reason: 'Salah servisan' },
      at.managerId,
    );
    return { ticketId, requestId };
  }

  test('a handover taken back takes nothing of the Manajer’s day, asked or not', async () => {
    h = await openRepairHarness(9543, undefined, {
      managerLimits: { perRecord: 1_000_000, perDay: 1_000_000 },
    });
    const { ticketId, requestId } = await undoAsked(h);
    expect(await request(h, requestId, h.ownerId)).toMatchObject({ countsInDay: false });
    await h.approvals('withdrawRequest', { requestId }, h.managerId);
    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.managerId);
    expect(await readLimitUses(h.db)).toEqual([]);
  });

  test('a handover to take back closes once its 24 hours are over', async () => {
    h = await openRepairHarness(9542, undefined, { managerLimits: { perRecord: 30_000 } });
    const { requestId } = await undoAsked(h);
    h.advance(23 * 3_600_000);
    expect((await request(h, requestId, h.ownerId)).status).toBe('waiting');
    h.advance(2 * 3_600_000);
    expect((await request(h, requestId, h.ownerId)).status).toBe('closed');
    expect((await h.approvalsQuery('approvalRequests', { now: h.now() }, h.ownerId)).rows).toEqual(
      [],
    );
    await refused(
      h.approvals('approveRequest', { requestId }, h.ownerId),
      'approvals.refusal.changed',
    );
  });

  test('and once a warranty claim counts from it', async () => {
    h = await openRepairHarness(9543);
    const { ticketId, requestId } = await undoAsked(h);
    await h.run(
      'openTicket',
      intake(h, {
        claimOf: ticketId,
        repairTypes: [],
        quoteLines: [{ kind: 'labour', description: 'Klaim garansi', amount: 0 }],
      }),
      h.ownerId,
    );
    expect((await request(h, requestId, h.ownerId)).status).toBe('closed');
  });
});

describe('an approved discount the customer still has to agree to', () => {
  const line = (ticketId: string, amount = 20_000) => ({
    ...discountLine(ticketId, amount),
    customerAgreed: false,
  });

  test('the counter records the customer’s yes to it, and to nothing else', async () => {
    h = await openRepairHarness(9544, undefined, { managerLimits: { perRecord: 30_000 } });
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', line(ticketId), h.cashierId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const waits = (await ticket(h, ticketId)).quoteLines.at(-1);
    expect(waits).toMatchObject({ id: requestId, status: 'proposed', approved: true });
    // More than was approved is a discount of the counter's own.
    await refused(
      h.run(
        'applyProposal',
        { ticketId, lineId: requestId, amount: -25_000, customerAgreed: true },
        h.cashierId,
      ),
      'repair.refusal.discountOwnerOnly',
    );
    await h.run(
      'applyProposal',
      { ticketId, lineId: requestId, customerAgreed: true },
      h.cashierId,
    );
    expect((await ticket(h, ticketId)).quoteLines.at(-1)).toMatchObject({ status: 'applied' });
  });

  test('a discount an owner only suggested stays an owner’s to apply', async () => {
    h = await openRepairHarness(9545);
    const ticketId = await openTicket(h);
    const { lineId } = (await h.run('changeQuote', line(ticketId), h.storeOwnerId)) as {
      lineId: string;
    };
    expect((await ticket(h, ticketId)).quoteLines.at(-1)).toMatchObject({ approved: false });
    await refused(
      h.run('applyProposal', { ticketId, lineId, customerAgreed: true }, h.cashierId),
      'repair.refusal.discountOwnerOnly',
    );
  });

  test('the same discount is not asked for again while it waits for the customer', async () => {
    h = await openRepairHarness(9546);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', line(ticketId), h.cashierId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    await refused(
      ask(h, 'repair.discount', line(ticketId), h.cashierId),
      'repair.refusal.discountWaitsCustomer',
    );
    // Control: another amount is another question, and so is the same one once the customer said no.
    const other = await ask(h, 'repair.discount', line(ticketId, 30_000), h.cashierId);
    await h.approvals('withdrawRequest', { requestId: other }, h.cashierId);
    await h.run('declineProposal', { ticketId, lineId: requestId, note: '' }, h.cashierId);
    await ask(h, 'repair.discount', line(ticketId), h.cashierId);
  });
});

describe('an owner answering from another store (a store visit)', () => {
  /** The store's counter asks; the owner's phone, of another store, is handed all of it. */
  async function visited(seed: number) {
    const home = await openRepairHarness(seed);
    const { tenantId, storeId, cashierId, technicianId, technician2Id, zeroUserId } = home;
    const users = [cashierId, technicianId, technician2Id, zeroUserId];
    const visit = await openRepairHarness(
      seed + 50,
      { tenantId, storeId, users: [...users, home.ownerId, home.storeOwnerId] },
      { homeStoreId: '0191e000-0000-7000-8000-00000000b00b' },
    );
    const hand = async () => {
      let arrived = 0;
      for (const op of await home.ownOps()) await visit.deliverPulled(op, (arrived += 1));
    };
    return { home, visit, hand };
  }

  test('approves a cancel and a discount there, and takes no step of the store itself', async () => {
    const { home, visit, hand } = await visited(9551);
    h = visit;
    try {
      const cancelled = await openTicket(home);
      const cheaper = await openTicket(home);
      const input = { ticketId: cancelled, reason: 'Batal' };
      const asked = [
        await ask(home, 'repair.cancel', input, home.cashierId),
        await ask(home, 'repair.discount', discountLine(cheaper, 20_000), home.cashierId),
      ];
      await hand();
      for (const direct of [
        () => visit.run('cancelTicket', input, visit.ownerId),
        () => visit.run('changeQuote', discountLine(cheaper, 20_000), visit.ownerId),
      ]) {
        await expect(direct()).rejects.toMatchObject({ code: 'HOME_STORE_ONLY' });
      }
      for (const requestId of asked) {
        await visit.approvals('approveRequest', { requestId }, visit.ownerId);
      }
      expect((await ticket(visit, cancelled)).outcome).toBe('cancelled');
      expect((await ticket(visit, cheaper)).quoteLines.at(-1)).toMatchObject({ id: asked[1] });
    } finally {
      await home.close();
    }
  });

  test('is offered no step a visit refuses, and still sees who may do what', async () => {
    const { home, visit } = await visited(9552);
    h = visit;
    await home.close();
    const port = bindModulePort(repairModule, visit.runtime, {
      tenantId: visit.tenantId,
      storeId: visit.storeId,
      deviceId: visit.deviceId,
      userId: visit.ownerId,
    });
    const can = readerAbilities(port);
    expect(can).toMatchObject({ quoteChange: false, cancel: false, reopenCancelled: false });
    // The lists of cancels and phones not collected stay, as does what the owner may approve.
    expect(can.follows).toBe(true);
    expect(port.limitOf('repair.cancel')).toBeNull();
    expect(boardViews(can)).toEqual(expect.arrayContaining(['cancelled', 'uncollected']));
    expect(opensAttention(port)).toBe(true);
  });
});

describe('what the approver reads', () => {
  test('a discount beyond the bill is refused when asked, and any other shows the total', async () => {
    h = await openRepairHarness(9547);
    const ticketId = await openTicket(h);
    const { quoteTotal } = await ticket(h, ticketId);
    await refused(
      ask(h, 'repair.discount', discountLine(ticketId, quoteTotal + 1), h.cashierId),
      'repair.refusal.belowZero',
    );
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    const row = (await request(h, requestId, h.storeOwnerId)) as unknown as ApprovalRow;
    expect(describeRepairApproval(row).notes).toEqual([
      tn('repair.approval.discountTotal', {
        total: formatMoney(quoteTotal),
        after: formatMoney(quoteTotal - 20_000),
      }),
    ]);
  });

  test('a cancel at the store’s fee names the fee and the DP that goes back', async () => {
    h = await openRepairHarness(9548);
    await h.run(
      'setCancelFees',
      { beforeWork: 25_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('recordDownPayment', { ticketId, amount: 100_000 }, h.cashierId);
    const paid = (await ticket(h, ticketId)).downPayment as number;
    const requestId = await ask(h, 'repair.cancel', { ticketId, reason: 'Batal' }, h.cashierId);
    const row = (await request(h, requestId, h.storeOwnerId)) as unknown as ApprovalRow;
    expect(describeRepairApproval(row)).toEqual({
      title: tn('repair.cancel.fee'),
      amount: formatMoney(25_000),
      notes: [
        tn('repair.approval.cancelStoreFee'),
        tn('repair.cancel.refundsDp', { amount: formatMoney(paid - 25_000) }),
      ],
    });
  });
});

describe('a finished servisan cancelled by a Manajer', () => {
  test('a fee below the repair price counts against the cancel limit, so the Manajer asks', async () => {
    h = await openRepairHarness(9521);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await repaired(h);
    const input = { ticketId, reason: 'Pelanggan batal', fee: 50_000 };
    // At the store's fee the phone would go home Rp 700.000 cheaper: past the Manajer's 50.000.
    await refused(h.run('cancelTicket', input, h.managerId), 'repair.refusal.overLimit');
    const requestId = await ask(h, 'repair.cancel', input, h.managerId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      amount: 700_000,
      counted: 700_000,
    });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await ticket(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 50_000 });
    // Within the limit of the price it is the Manajer's own.
    const other = await repaired(h);
    await h.run('cancelTicket', { ticketId: other, reason: 'Batal', fee: 700_000 }, h.managerId);
    expect((await ticket(h, other)).outcome).toBe('cancelled');
  });

  test('cancelled at its price, its fee lowered afterwards still counts from that price', async () => {
    h = await openRepairHarness(9522);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await repaired(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 750_000 }, h.managerId);
    await refused(
      h.run('changeCancelFee', { ticketId, fee: 50_000, reason: 'Kenal' }, h.managerId),
      'repair.refusal.overLimit',
    );
    const requestId = await ask(
      h,
      'repair.cancelFee',
      { ticketId, fee: 50_000, reason: 'Kenal' },
      h.managerId,
    );
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      amount: 700_000,
      counted: 700_000,
    });
  });

  test('reopening the finished work first still counts the cancel from its price', async () => {
    h = await openRepairHarness(9523);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await repaired(h);
    // Mulai again on the finished phone: it is in repair, but its Selesai still stands.
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(22)] }, h.technicianId);
    expect((await ticket(h, ticketId)).outcome).toBe('in_repair');
    const input = { ticketId, reason: 'Pelanggan batal', fee: 50_000 };
    await refused(h.run('cancelTicket', input, h.managerId), 'repair.refusal.overLimit');
    const requestId = await ask(h, 'repair.cancel', input, h.managerId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      amount: 700_000,
      counted: 700_000,
    });
    // Cancelled at its price by the Manajer, a later Ubah biaya to the fee is still past the limit.
    await h.run('cancelTicket', { ...input, fee: 750_000 }, h.managerId);
    await refused(
      h.run('changeCancelFee', { ticketId, fee: 50_000, reason: 'Kenal' }, h.managerId),
      'repair.refusal.overLimit',
    );
  });

  test('a Selesai taken back by its undo leaves the store fee as the base', async () => {
    h = await openRepairHarness(9524);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await repaired(h);
    await h.run('undoChange', { ticketId, change: 'repair.marked_repaired' }, h.technicianId);
    expect((await ticket(h, ticketId)).outcome).toBe('in_repair');
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 50_000 }, h.managerId);
    expect((await ticket(h, ticketId)).outcome).toBe('cancelled');
  });

  test('the step shows the room left below the store fee after the cut from the price', () => {
    const basis = { standard: 50_000, finished: true, quoteTotal: 80_000 } as const;
    // 30.000 of the 50.000 limit goes on the price down to the fee; 20.000 is left below it.
    expect(cancelRoom(50_000, basis, 0)).toBe(20_000);
    expect(cancelRoom(50_000, { ...basis, quoteTotal: 750_000 }, 0)).toBeNull();
    expect(cancelRoom(50_000, { ...basis, finished: false }, 0)).toBe(50_000);
  });
});

describe('a cancelled servisan’s fee lowered beyond a manager’s limit (Ubah biaya)', () => {
  /** Cancelled at the store's Rp 100.000 before work, still in the store. */
  async function cancelled(harness: RepairHarness) {
    await harness.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      harness.storeOwnerId,
    );
    const ticketId = await openTicket(harness);
    await harness.run('cancelTicket', { ticketId, reason: 'Batal' }, harness.storeOwnerId);
    return ticketId;
  }

  test('before pickup the manager asks, and the owner’s yes sets the fee as the owner’s', async () => {
    h = await openRepairHarness(9561);
    const ticketId = await cancelled(h);
    const input = { ticketId, fee: 40_000, reason: 'Pelanggan lama' };
    // Control: Rp 60.000 below the store's fee is past the manager's Rp 50.000.
    await refused(h.run('changeCancelFee', input, h.managerId), 'repair.refusal.overLimit');
    const requestId = await ask(h, 'repair.cancelFee', input, h.managerId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      status: 'waiting',
      amount: 60_000,
      counted: 60_000,
      canDecide: true,
    });
    // Never by the asker; the counter neither changes the fee nor asks for it.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.ownRequest',
    );
    await refused(
      h.approvals('requestApproval', { kind: 'repair.cancelFee', input, reason: 'x' }, h.cashierId),
      'approvals.refusal.cannotAsk',
      'PERMISSION_DENIED',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await ticket(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 40_000 });
    const changed = (await h.ownOps()).filter((op) => op.type === 'repair.cancel_fee_changed');
    expect(changed.map((op) => op.userId)).toEqual([h.storeOwnerId]);
  });

  test('closes once the fee changes another way or the phone is charged at pickup', async () => {
    h = await openRepairHarness(9562);
    const ticketId = await cancelled(h);
    const first = await ask(
      h,
      'repair.cancelFee',
      { ticketId, fee: 40_000, reason: 'Kenal' },
      h.managerId,
    );
    await h.run('changeCancelFee', { ticketId, fee: 90_000, reason: 'Diskon' }, h.storeOwnerId);
    expect((await request(h, first, h.storeOwnerId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId: first }, h.storeOwnerId),
      'approvals.refusal.changed',
    );

    const second = await ask(
      h,
      'repair.cancelFee',
      { ticketId, fee: 30_000, reason: 'Kenal' },
      h.managerId,
    );
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect((await request(h, second, h.storeOwnerId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId: second }, h.storeOwnerId),
      'approvals.refusal.changed',
    );
    expect((await ticket(h, ticketId)).cancelFee).toBe(90_000);
  });

  test('once charged, the owner reads the fee asked and their yes cuts the bill to it', async () => {
    h = await openRepairHarness(9563, undefined, { managerLimits: { perRecord: 30_000 } });
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 70_000 }, h.storeOwnerId);
    await h.run(
      'returnDevice',
      (await paidHandover(h, ticketId, {
        payments: [{ account: 'cash', amount: 50_000 }],
        unpaidReason: 'Sisa minggu depan',
      })) as never,
      h.ownerId,
    );
    const row = await ticket(h, ticketId);
    // Rp 70.000 to Rp 20.000 cuts Rp 50.000 off the bill: past the manager's Rp 30.000.
    await expect(
      h.run('changeCancelFee', { ticketId, fee: 20_000, reason: 'Kenal' }, h.managerId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const asked = cancelFeeRequest(
      row,
      { charged: 70_000, reduced: 0 },
      70_000,
      20_000,
      { cancel: 50_000, refund: 30_000 },
      { standard: 0, finished: false, quoteTotal: 0 },
    );
    expect(asked?.kind).toBe('repair.cancelFeeCharged');
    const requestId = await ask(h, asked!.kind, { ...asked!.input, reason: 'Kenal' }, h.managerId);
    // The fee typed is what is asked; the cut is what the refund limit counts.
    const waiting = await request(h, requestId, h.storeOwnerId);
    expect(waiting).toMatchObject({ status: 'waiting', amount: 50_000, canDecide: true });
    expect(waiting.input).toMatchObject({ fee: 20_000 });
    expect(describeRepairApproval(waiting)).toMatchObject({
      title: tn('repair.cancelFee.short'),
      amount: formatMoney(20_000),
      notes: [tn('repair.approval.cancelBillDown', { amount: formatMoney(50_000) })],
    });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const after = await ticket(h, ticketId);
    expect((after.cancelFee ?? 0) - after.reduced).toBe(20_000);
    // Paid 50.000 against a bill of 20.000: 30.000 is owed back.
    const money = (
      await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.ownerId)
    ).rows[0] as { balance: number };
    expect(money.balance).toBe(-30_000);
  });
});

describe('the server judges a request on its own', () => {
  test('a request whose amount is not what the servisan says is refused', async () => {
    h = await openRepairHarness(9521);
    const ticketId = await openTicket(h);
    await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    const [op] = (await h.ownOps()).filter((o) => o.type === 'approvals.request_made');
    const forged = { ...op!, payload: { ...op!.payload, amount: 1 } };
    await expect(h.checkRule(forged as never)).rejects.toSatisfy(
      (e: unknown) => refusalKeyOf(e) === 'approvals.refusal.changed',
    );
  });

  test('a second approval made elsewhere cannot add the discount again', async () => {
    h = await openRepairHarness(9522);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    // The decision's line is named after the request, so another approver's copy is the same line.
    const [line] = (await h.ownOps()).filter((o) => o.type === 'repair.quote_changed');
    expect(line!.payload['lineId']).toBe(requestId);
    await expect(h.checkRule({ ...line!, opId: 'other-device-op' } as never)).rejects.toSatisfy(
      (e: unknown) => e instanceof DomainError && e.code === 'INVALID_TRANSITION',
    );
  });

  test('an approver’s limit counts the discounts already on the servisan', async () => {
    h = await openRepairHarness(9523);
    const ticketId = await openTicket(h);
    await h.run('changeQuote', discountLine(ticketId, 30_000), h.ownerId);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 25_000), h.cashierId);
    // The manager's 50.000 covers 25.000 alone, not with the 30.000 already standing.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
    await h.approvals('approveRequest', { requestId }, h.ownerId);
  });

  test('a request stays closed once the servisan moved, even if its total comes back', async () => {
    h = await openRepairHarness(9524);
    const ticketId = await openTicket(h);
    const requestId = await ask(h, 'repair.discount', discountLine(ticketId, 20_000), h.cashierId);
    const { lineId } = (await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Lem', amount: 10_000, reason: 'Perlu' },
      h.technicianId,
    )) as { lineId: string };
    await h.run('declineProposal', { ticketId, lineId }, h.cashierId);
    expect((await request(h, requestId, h.cashierId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.changed',
    );
  });
});

describe('Bayar nanti asked for by the counter', () => {
  test('approved, it lets the counter leave a debt up to its amount, with the customer there', async () => {
    h = await openRepairHarness(9531);
    const ticketId = await repaired(h);
    // Control: the counter cannot let the phone go unpaid on their own.
    await refused(
      h.run('returnDevice', unpaidHandover(h, ticketId, 0), h.cashierId),
      'repair.refusal.unpaidOwnerOnly',
    );
    const requestId = await ask(h, 'repair.payLater', { ticketId }, h.cashierId);
    expect((await request(h, requestId, h.cashierId)).amount).toBe(750_000);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    // Approving changes nothing yet: the counter uses it at handover.
    expect((await ticket(h, ticketId)).location).toBe('in_store');
    // Another counter person may use it, and pay part of it now.
    await h.run('returnDevice', unpaidHandover(h, ticketId, 50_000), h.cashierId);
    expect((await ticket(h, ticketId)).location).toBe('returned');
  });

  test('asked with a part paid now, it is for the rest alone', async () => {
    h = await openRepairHarness(9536, undefined, { managerLimits: { perRecord: 100_000 } });
    const ticketId = await repaired(h);
    const requestId = await ask(h, 'repair.payLater', { ticketId, paidNow: 670_000 }, h.cashierId);
    expect((await request(h, requestId, h.cashierId)).amount).toBe(80_000);
    // The rest is within the manager's 100.000, the whole 750.000 is not.
    await h.approvals('approveRequest', { requestId }, h.managerId);
    for (const paid of [0, 600_000]) {
      await refused(
        h.run('returnDevice', unpaidHandover(h, ticketId, paid), h.cashierId),
        'repair.refusal.unpaidOwnerOnly',
      );
    }
    expect((await ticket(h, ticketId)).location).toBe('in_store');
    await h.run('returnDevice', unpaidHandover(h, ticketId, 670_000), h.cashierId);
    expect((await ticket(h, ticketId)).location).toBe('returned');
  });

  test('an approval covers only the debt it was asked for', async () => {
    h = await openRepairHarness(9532);
    const ticketId = await repaired(h, { downPayment: 100_000 });
    const requestId = await ask(h, 'repair.payLater', { ticketId }, h.cashierId);
    expect((await request(h, requestId, h.cashierId)).amount).toBe(650_000);
    // A manager's 100.000 does not cover 650.000; the store owner's does.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    // Money paid in since leaves less to owe: the permit still covers it.
    await h.run('recordDownPayment', { ticketId, amount: 50_000 }, h.cashierId);
    expect((await request(h, requestId, h.cashierId)).openPermit).toBe(true);
    // The price goes up after the approval: the permit lapses, even once the extra is paid.
    await h.run(
      'changeQuote',
      {
        ticketId,
        kind: 'labour',
        description: 'Ganti konektor',
        amount: 50_000,
        reason: 'Perlu',
        customerAgreed: true,
      },
      h.storeOwnerId,
    );
    expect((await request(h, requestId, h.cashierId)).openPermit).toBe(false);
    await refused(
      h.run('returnDevice', unpaidHandover(h, ticketId, 50_000), h.cashierId),
      'repair.refusal.unpaidOwnerOnly',
    );
    // Asked again for the servisan as it is now, it holds.
    const again = await ask(h, 'repair.payLater', { ticketId }, h.cashierId);
    await h.approvals('approveRequest', { requestId: again }, h.storeOwnerId);
    await h.run('returnDevice', unpaidHandover(h, ticketId, 50_000), h.cashierId);
  });

  test.each(['approved', 'taken back'])(
    'money paid in since leaves the ask standing: %s',
    async (then) => {
      h = await openRepairHarness(9535);
      const ticketId = await repaired(h);
      const store = h;
      const pay = () =>
        store.run('recordDownPayment', { ticketId, amount: 100_000 }, store.cashierId);
      const requestId = await ask(h, 'repair.payLater', { ticketId }, h.cashierId);
      if (then === 'approved') {
        await pay();
        expect((await request(h, requestId, h.storeOwnerId)).status).toBe('waiting');
        await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
        expect((await request(h, requestId, h.cashierId)).openPermit).toBe(true);
      } else {
        await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
        await pay();
        expect((await request(h, requestId, h.cashierId)).openPermit).toBe(true);
        await h.approvals('withdrawRequest', { requestId }, h.cashierId);
        expect((await request(h, requestId, h.cashierId)).status).toBe('withdrawn');
      }
    },
  );

  test('a permit is for the customer it was approved for', async () => {
    h = await openRepairHarness(9534);
    const ticketId = await repaired(h);
    const requestId = await ask(h, 'repair.payLater', { ticketId }, h.cashierId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    // The servisan is put on another customer: their debt was never approved.
    const other = await openTicket(h, { customer: { name: 'Yakob Wenda', phone: '081299990000' } });
    const { customerId } = (await ticket(h, other)) as { customerId: string };
    expect(customerId).not.toBe(((await ticket(h, ticketId)) as { customerId: string }).customerId);
    await h.run('correctTicketDetails', { ticketId, customer: { customerId } }, h.storeOwnerId);
    expect((await request(h, requestId, h.cashierId)).openPermit).toBe(false);
    await refused(
      h.run('returnDevice', unpaidHandover(h, ticketId, 0), h.cashierId),
      'repair.refusal.unpaidOwnerOnly',
    );
  });

  test('only for a phone ready to collect', async () => {
    h = await openRepairHarness(9533);
    const ticketId = await openTicket(h);
    await expect(ask(h, 'repair.payLater', { ticketId }, h.cashierId)).rejects.toMatchObject({
      code: 'ENTITY_NOT_FOUND',
    });
    // A technician hands nothing over, so asks nothing about it.
    const ready = await repaired(h);
    await refused(
      ask(h, 'repair.payLater', { ticketId: ready }, h.technicianId),
      'approvals.refusal.cannotAsk',
    );
  });
});

describe('a down payment fix asked for by the counter', () => {
  const fix = (ticketId: string, amount: number, extra: Record<string, unknown> = {}) => ({
    ticketId,
    amount,
    reason: 'Salah ketik',
    ...extra,
  });

  test('approved, the DP is fixed as the approver’s, and only the decrease counts', async () => {
    h = await openRepairHarness(9541);
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    // Control: the counter cannot fix it themselves.
    await expect(
      h.run('correctDownPayment', fix(ticketId, 80_000), h.cashierId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const requestId = await ask(h, 'repair.downPayment', fix(ticketId, 80_000), h.cashierId);
    expect((await request(h, requestId, h.cashierId)).amount).toBe(20_000);
    // Within the manager's 30.000 refund limit.
    await h.approvals('approveRequest', { requestId }, h.managerId);
    expect((await ticket(h, ticketId)).downPayment).toBe(80_000);
  });

  test('through another method it counts in full, against the refund limit', async () => {
    h = await openRepairHarness(9542, undefined, { managerLimits: { perRecord: 30_000 } });
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS Toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const requestId = await ask(
      h,
      'repair.downPayment',
      fix(ticketId, 90_000, {
        account: `account:${accountId}`,
        reference: 'QR-1',
      }),
      h.cashierId,
    );
    expect((await request(h, requestId, h.cashierId)).amount).toBe(100_000);
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
  });

  /** A DP of 300.000: 100.000 of it cash, the rest through BCA. */
  async function paidTwoWays(harness: RepairHarness) {
    const { accountId } = (await harness.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      harness.storeOwnerId,
    )) as { accountId: string };
    const bank = `account:${accountId}`;
    const ticketId = await openTicket(harness, { downPayment: 100_000 });
    await harness.run(
      'recordDownPayment',
      { ticketId, amount: 200_000, account: bank },
      harness.cashierId,
    );
    const live = async () =>
      (
        await harness.db
          .selectFrom('moneyEntries')
          .select(['account', 'amount'])
          .where('documentId', '=', ticketId)
          .where('kind', '=', 'payment_received')
          .where('voidedAt', 'is', null)
          .orderBy('amount')
          .execute()
      ).map(({ account, amount }) => [account, Number(amount)]);
    return { bank, ticketId, live };
  }

  test('raised through another method takes nothing off, and says the old and new DP', async () => {
    h = await openRepairHarness(9544, undefined, { managerLimits: { perRecord: 30_000 } });
    const { bank, ticketId, live } = await paidTwoWays(h);
    const requestId = await ask(
      h,
      'repair.downPayment',
      fix(ticketId, 400_000, { account: bank }),
      h.cashierId,
    );
    const asked = await request(h, requestId, h.managerId);
    expect(asked.counted).toBe(0);
    expect(asked.subject?.downPayment).toEqual({
      paid: 300_000,
      account: bank,
      method: 'BCA',
      moved: false,
    });
    expect(describeRepairApproval(asked)).toMatchObject({
      title: tn('repair.price.downPayment'),
      amount: tn('repair.approval.fromTo', {
        from: formatMoney(300_000),
        to: formatMoney(400_000),
      }),
      notes: [
        tn('repair.downPayment.raised', {
          added: formatMoney(100_000),
          method: 'BCA',
          current: formatMoney(300_000),
        }),
      ],
    });
    // Past no limit: a manager takes it, whatever their refund limit.
    await h.approvals('approveRequest', { requestId }, h.managerId);
    expect((await ticket(h, ticketId)).downPayment).toBe(400_000);
    // The card still says what it was asked against.
    expect((await request(h, requestId, h.managerId)).subject?.downPayment?.paid).toBe(300_000);
    expect(await live()).toEqual([
      ['cash', 100_000],
      [bank, 100_000],
      [bank, 200_000],
    ]);
  });

  test('lowered, only the payment that was wrong changes, and only the drop counts', async () => {
    h = await openRepairHarness(9545);
    const { bank, ticketId, live } = await paidTwoWays(h);
    const requestId = await ask(
      h,
      'repair.downPayment',
      fix(ticketId, 280_000, { account: bank }),
      h.cashierId,
    );
    expect((await request(h, requestId, h.managerId)).counted).toBe(20_000);
    await h.approvals('approveRequest', { requestId }, h.managerId);
    expect(await live()).toEqual([
      ['cash', 100_000],
      [bank, 180_000],
    ]);
  });

  test('paid by two methods, a lower DP names the one that was wrong', async () => {
    h = await openRepairHarness(9546);
    const { bank, ticketId, live } = await paidTwoWays(h);
    await refused(
      h.run('correctDownPayment', fix(ticketId, 250_000), h.storeOwnerId),
      'repair.refusal.downPaymentMethodUnsaid',
    );
    await refused(
      h.run('correctDownPayment', fix(ticketId, 150_000, { account: 'cash' }), h.storeOwnerId),
      'repair.refusal.downPaymentMethodShort',
    );
    await h.run('correctDownPayment', fix(ticketId, 200_000, { account: 'cash' }), h.storeOwnerId);
    expect(await live()).toEqual([[bank, 200_000]]);
  });

  test('moved to another method, all of it counts toward a manager’s limit', async () => {
    h = await openRepairHarness(9547);
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      h.storeOwnerId,
    )) as { accountId: string };
    const moved = fix(ticketId, 99_000, { account: `account:${accountId}` });
    // Their own fix is held to the same limit.
    await expect(h.run('correctDownPayment', moved, h.managerId)).rejects.toThrow();
    expect((await ticket(h, ticketId)).downPayment).toBe(100_000);
    const requestId = await ask(h, 'repair.downPayment', moved, h.cashierId);
    expect((await request(h, requestId, h.managerId)).counted).toBe(100_000);
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
  });

  test('once the bill is recorded, by a handover taken back, a lower DP is refused', async () => {
    h = await openRepairHarness(9548);
    const ticketId = await repaired(h, { downPayment: 100_000 });
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    await h.run('undoHandover', { ticketId, reason: 'Salah HP' }, h.storeOwnerId);
    expect((await ticket(h, ticketId)).downPaymentSettled).toBe(true);
    await refused(
      h.run('correctDownPayment', fix(ticketId, 80_000), h.storeOwnerId),
      'repair.refusal.downPaymentCharged',
    );
  });

  test('closes once the payments it would void change', async () => {
    h = await openRepairHarness(9543);
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const requestId = await ask(h, 'repair.downPayment', fix(ticketId, 80_000), h.cashierId);
    await h.run('correctDownPayment', fix(ticketId, 90_000), h.storeOwnerId);
    expect((await request(h, requestId, h.cashierId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.changed',
    );
  });
});

describe('cancelling a payment, asked from Kas', () => {
  async function paidTwice(harness: RepairHarness) {
    const ticketId = await openTicket(harness);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'T-1' };
    const pay = async (amount: number) => {
      await harness.money(
        'receivePayments',
        { document, payments: [{ account: 'cash', amount }] },
        harness.cashierId,
      );
      return (
        await harness.db
          .selectFrom('moneyEntries')
          .select('id')
          .where('kind', '=', 'payment_received')
          .where('amount', '=', amount)
          .executeTakeFirstOrThrow()
      ).id!;
    };
    return { document, first: await pay(15_000), second: await pay(20_000) };
  }

  const voidInput = (entryId: string, document: { kind: string; id: string }) => ({
    entryId,
    reason: 'Tercatat dua kali',
    document: { kind: document.kind, id: document.id },
  });

  test('the counter asks, and an owner’s yes cancels it as the owner’s', async () => {
    h = await openRepairHarness(9541);
    const { document, second } = await paidTwice(h);
    await expect(
      h.money('voidPayment', { entryId: second, reason: 'Salah' }, h.cashierId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const requestId = await ask(h, 'money.voidPayment', voidInput(second, document), h.cashierId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      targetId: document.id,
      amount: 20_000,
      subject: { label: document.label, lines: [] },
    });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const entry = await h.db
      .selectFrom('moneyEntries')
      .select(['voidedBy', 'voidReason'])
      .where('id', '=', second)
      .executeTakeFirstOrThrow();
    expect(entry).toMatchObject({ voidedBy: h.storeOwnerId, voidReason: 'Tercatat dua kali' });
  });

  test('a manager’s limit counts what was already taken off, as the void’s rule does', async () => {
    h = await openRepairHarness(9542, undefined, { managerLimits: { perRecord: 30_000 } });
    const { document, first, second } = await paidTwice(h);
    await h.money('voidPayment', { entryId: first, reason: 'Salah metode' }, h.storeOwnerId);
    // Rp 20.000 alone fits the manager's Rp 30.000; with the Rp 15.000 cancelled before, it does not.
    const counted = await h.moneyQuery('voidCount', { entryId: second }, h.managerId);
    expect(counted.rows).toEqual([{ counted: 35_000, matched: null }]);
    await expect(
      h.money('voidPayment', { entryId: second, reason: 'Salah' }, h.managerId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const requestId = await ask(h, 'money.voidPayment', voidInput(second, document), h.managerId);
    expect(await request(h, requestId, h.ownerId)).toMatchObject({
      amount: 20_000,
      counted: 35_000,
    });
    await h.approvals('approveRequest', { requestId }, h.ownerId);
  });

  test('stays open while other money moves on the bill, and counts it when answered', async () => {
    h = await openRepairHarness(9544, undefined, { managerLimits: { perRecord: 30_000 } });
    const { document, first, second } = await paidTwice(h);
    const requestId = await ask(h, 'money.voidPayment', voidInput(second, document), h.cashierId);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 5_000 }] },
      h.cashierId,
    );
    await h.money('voidPayment', { entryId: first, reason: 'Salah metode' }, h.storeOwnerId);
    expect(await request(h, requestId, h.ownerId)).toMatchObject({ status: 'waiting' });
    // Rp 20.000 fitted a manager when it was asked; with the Rp 15.000 cancelled since, no longer.
    await expect(h.approvals('approveRequest', { requestId }, h.managerId)).rejects.toBeInstanceOf(
      DomainError,
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect((await request(h, requestId, h.ownerId)).status).toBe('approved');
  });

  test('one of two equal payments cancelled closes the request for the other', () => {
    // Rp 15.000 billed and paid twice: either may go, then the one left pays the bill.
    expect(voidBasis('b', 15_000, -15_000)).not.toBe(voidBasis('b', 15_000, 0));
    // More money beside it changes nothing.
    expect(voidBasis('b', 15_000, -15_000)).toBe(voidBasis('b', 15_000, -40_000));
  });

  test('closes once the payment is cancelled another way', async () => {
    h = await openRepairHarness(9543);
    const { document, second } = await paidTwice(h);
    const requestId = await ask(h, 'money.voidPayment', voidInput(second, document), h.cashierId);
    await h.money('voidPayment', { entryId: second, reason: 'Salah' }, h.storeOwnerId);
    expect((await request(h, requestId, h.storeOwnerId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.changed',
    );
  });
});

describe('a refund or a lower bill beyond a manager’s limit', () => {
  /** A Rp 750.000 servisan handed back paid in full in cash. */
  async function pickedUp(harness: RepairHarness) {
    const ticketId = await repaired(harness);
    await harness.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: harness.photo(7),
        signature: harness.photo(8),
        checklist: accessoriesBack(),
        payments: [{ account: 'cash', amount: 750_000 }],
      },
      harness.cashierId,
    );
    return { kind: 'repair.ticket', id: ticketId, label: 'T-1' };
  }

  const refundInput = (document: { kind: string; id: string; label: string }, amount: number) => ({
    document,
    account: 'cash',
    amount,
    reason: 'Garansi tidak jalan',
    reference: null,
  });
  const refundAsk = (document: { kind: string; id: string; label: string }, amount: number) => ({
    ...refundInput(document, amount),
    methodLabel: 'Tunai',
  });

  async function money(harness: RepairHarness, id: string) {
    return (
      await harness.moneyQuery('documentMoney', { kind: 'repair.ticket', id }, harness.ownerId)
    ).rows[0] as { balance: number; reduced: number; paid: number };
  }

  test('the manager asks, and the owner’s yes gives it back as the owner’s', async () => {
    h = await openRepairHarness(9551, undefined, { managerLimits: { perRecord: 30_000 } });
    const document = await pickedUp(h);
    // Control: Rp 40.000 is past the manager's Rp 30.000.
    await expect(
      h.money('refund', refundInput(document, 40_000), h.managerId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const requestId = await ask(h, 'money.refund', refundAsk(document, 40_000), h.managerId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      targetId: document.id,
      amount: 40_000,
      counted: 40_000,
      canDecide: true,
    });
    // The counter never decides it, nor asks for one.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.ownRequest',
    );
    await refused(
      h.approvals(
        'requestApproval',
        { kind: 'money.refund', input: refundAsk(document, 40_000), reason: 'x' },
        h.cashierId,
      ),
      'approvals.refusal.cannotAsk',
      'PERMISSION_DENIED',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const refund = await h.db
      .selectFrom('moneyEntries')
      .select(['amount', 'createdBy', 'account'])
      .where('documentId', '=', document.id)
      .where('kind', '=', 'refund_paid')
      .executeTakeFirstOrThrow();
    expect(refund).toMatchObject({ amount: 40_000, createdBy: h.storeOwnerId, account: 'cash' });
    // The bill came down with it, so the customer owes nothing.
    expect(await money(h, document.id)).toMatchObject({ balance: 0, reduced: 40_000 });
  });

  test('a lower bill asked by the manager lands as the owner’s', async () => {
    h = await openRepairHarness(9552);
    const ticketId = await repaired(h);
    await h.run('returnDevice', unpaidHandover(h, ticketId, 0), h.ownerId);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'T-1' };
    const reduce = { document, amount: 60_000, reason: 'Pelanggan lama' };
    await expect(h.money('reduceCharge', reduce, h.managerId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const requestId = await ask(h, 'money.reduceCharge', reduce, h.managerId);
    expect(await request(h, requestId, h.storeOwnerId)).toMatchObject({
      amount: 60_000,
      counted: 60_000,
    });
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(await money(h, ticketId)).toMatchObject({ balance: 690_000, reduced: 60_000 });
  });

  test('names a method only by the name the store gave it', async () => {
    h = await openRepairHarness(9554);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA Toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const ticketId = await repaired(h);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        checklist: accessoriesBack(),
        payments: [{ account: `account:${accountId}`, amount: 750_000, reference: 'TRF-1' }],
      },
      h.cashierId,
    );
    const document = { kind: 'repair.ticket', id: ticketId, label: 'T-1' };
    const through = (methodLabel: string) => ({
      ...refundAsk(document, 40_000),
      account: `account:${accountId}`,
      methodLabel,
    });
    // A request that names the money going back some other way is never sent.
    await expect(ask(h, 'money.refund', through('Tunai'), h.managerId)).rejects.toMatchObject({
      code: 'ENTITY_NOT_FOUND',
    });
    const requestId = await ask(h, 'money.refund', through('BCA Toko'), h.managerId);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
  });

  test('closes once money moves on the servisan, and an owner gives it back another way', async () => {
    h = await openRepairHarness(9553);
    const document = await pickedUp(h);
    const requestId = await ask(h, 'money.refund', refundAsk(document, 40_000), h.managerId);
    await h.money('refund', refundInput(document, 10_000), h.storeOwnerId);
    expect((await request(h, requestId, h.storeOwnerId)).status).toBe('closed');
    await refused(
      h.approvals('approveRequest', { requestId }, h.storeOwnerId),
      'approvals.refusal.changed',
    );
  });
});

describe('taking a request back', () => {
  beforeAll(() => {
    registerApprovalsCatalog({ id: approvalsId, en: approvalsEn });
  });

  test('the confirm names the request by its amount, and a kasbon as a kasbon', () => {
    const amount = formatMoney(800_000);
    const waiting = withdrawCopy('money.cashOut', { status: 'waiting', amount: 800_000 });
    expect(waiting.title).toBe(`Batalkan permintaan ${amount}?`);
    expect(waiting.message).toBe('Permintaan ini akan dibatalkan.');
    expect(waiting.done).toBe(`Permintaan ${amount} dibatalkan.`);
    const kasbon = withdrawCopy('pay.advance', { status: 'waiting', amount: 2_000_000 });
    expect(kasbon.title).toBe(`Batalkan permintaan kasbon ${formatMoney(2_000_000)}?`);
    expect(kasbon.done).toBe(`Permintaan kasbon ${formatMoney(2_000_000)} dibatalkan.`);
  });

  test('an approved one says what is undone with it; a request with no amount reads as before', () => {
    expect(withdrawCopy('money.cashOut', { status: 'approved', amount: 750_000 }).message).toBe(
      'Uang batal diambil dan persetujuan pemilik hangus.',
    );
    expect(withdrawCopy('pay.advance', { status: 'approved', amount: 1 }).message).toBe(
      'Kasbon batal diberikan dan persetujuan pemilik hangus.',
    );
    const none = withdrawCopy('repair.cancel', { status: 'waiting', amount: 0 });
    expect(none.title).toBe('Batalkan permintaan ini?');
    expect(none.done).toBe('Permintaan dibatalkan.');
    // A return and a cancelled sale say what stays instead of an amount.
    const back = withdrawCopy('sales.return', { status: 'waiting', amount: 380_000 });
    expect(back.title).toBe('Batalkan permintaan retur?');
    expect(back.message).toBe('Barang tidak jadi diretur dan uang tidak dikembalikan.');
    expect(withdrawCopy('sales.cancel', { status: 'waiting', amount: 380_000 }).message).toBe(
      'Penjualan tidak jadi dibatalkan.',
    );
  });
});

test('every approval kind has a name in both catalogs, as Persetujuan lists it', () => {
  for (const kind of Object.keys(approvalKinds)) {
    const key = approvalKindKey(kind).replace('approvals.kind.', '');
    expect(approvalsId.kind, kind).toHaveProperty(key);
    expect(approvalsEn.kind, kind).toHaveProperty(key);
  }
});

describe('the ask a step stands on', () => {
  const row = (patch: Partial<ApprovalRow>): ApprovalRow =>
    ({
      id: 'r',
      kind: 'sales.return',
      status: 'waiting',
      mine: false,
      canDecide: false,
      counted: 50_000,
      limitedBy: 'money.refund',
      countsInDay: true,
      ...patch,
    }) as ApprovalRow;
  const noLimit = () => null;

  test('another’s waiting ask holds the step for whoever cannot answer it', () => {
    const theirs = row({ id: 'theirs' });
    expect(standingAsk([theirs], 'sales.return', noLimit)?.id).toBe('theirs');
    // An owner who may answer it is not held.
    expect(standingAsk([row({ canDecide: true })], 'sales.return', noLimit)).toBeNull();
    // A Manajer whose limit it is beyond is.
    expect(
      standingAsk([row({ id: 'big', canDecide: true })], 'sales.return', () => ({
        amount: 30_000,
        byDay: false,
        perRecord: 30_000,
      }))?.id,
    ).toBe('big');
  });

  test('one’s own waiting ask comes first, then another’s, then one’s own answered one', () => {
    const rejected = row({ id: 'mine-old', mine: true, status: 'rejected' });
    const theirs = row({ id: 'theirs' });
    expect(standingAsk([rejected, theirs], 'sales.return', noLimit)?.id).toBe('theirs');
    expect(standingAsk([rejected], 'sales.return', noLimit)?.id).toBe('mine-old');
    const waiting = row({ id: 'mine', mine: true });
    expect(standingAsk([theirs, waiting], 'sales.return', noLimit)?.id).toBe('mine');
    expect(standingAsk([theirs], 'sales.cancel', noLimit)).toBeNull();
  });

  test('another’s waiting ask this person may answer is theirs to answer before asking again', () => {
    // The rules refuse a second ask while one waits (alreadyAsked), so the step points there.
    const theirs = row({ id: 'theirs', canDecide: true });
    expect(answerableAsk([theirs], 'sales.return', noLimit)?.id).toBe('theirs');
    expect(answerableAsk([theirs], 'sales.cancel', noLimit)).toBeNull();
    // Beyond a Manajer's limit, or not theirs to decide: it holds the step instead (standingAsk).
    expect(
      answerableAsk([theirs], 'sales.return', () => ({
        amount: 30_000,
        byDay: false,
        perRecord: 30_000,
      })),
    ).toBeNull();
    // What counts in no day is held to the limit per record alone.
    const full = () => ({ amount: 0, byDay: true, perRecord: 50_000 });
    expect(answerableAsk([theirs], 'sales.return', full)).toBeNull();
    const undo = row({ id: 'undo', canDecide: true, countsInDay: false });
    expect(answerableAsk([undo], 'sales.return', full)?.id).toBe('undo');
    expect(answerableAsk([row({ canDecide: false })], 'sales.return', noLimit)).toBeNull();
    // One's own, or one already answered, is not.
    expect(
      answerableAsk([row({ mine: true, canDecide: true })], 'sales.return', noLimit),
    ).toBeNull();
    expect(
      answerableAsk([row({ status: 'approved', canDecide: true })], 'sales.return', noLimit),
    ).toBeNull();
  });

  test('a step that would be asked waits on the answer, one taken at once still goes ahead', () => {
    const sale = {
      settled: true,
      cancelled: null,
      total: 100_000,
      returnedAmount: 0,
      lines: [{ qty: 2, returned: 0 }],
    } as never;
    const manajer = { holds: true, limit: 30_000, sells: true, late: false, lateAllowed: false };
    expect(saleReturnStatus(sale, 50_000, manajer, null, true)).toBe('answerFirst');
    expect(saleReturnStatus(sale, 20_000, manajer, null, true)).toBe('own');
    expect(saleReturnStatus(sale, 50_000, manajer, null, false)).toBe('ask');
    expect(saleCancelStatus(sale, manajer, null, 100_000, true)).toBe('answerFirst');
    expect(saleCancelStatus(sale, manajer, null, 20_000, true)).toBe('own');
    // One's own waiting ask still reads as waiting.
    expect(saleCancelStatus(sale, manajer, { status: 'waiting' }, 100_000, true)).toBe('waiting');
  });
});

describe('a kasbon asked on top of one', () => {
  beforeAll(() => {
    registerPayCatalog({ id: payId, en: payEn });
  });

  test('reads as what was asked, and says what the person would owe with it', async () => {
    h = await openRepairHarness(9540);
    const kasbon = (amount: number) => ({
      userId: h!.technicianId,
      amount,
      account: 'cash',
      reason: 'Biaya berobat',
      installment: 100_000,
    });
    await h.money('moveCash', { kind: 'float', amount: 2_000_000, reason: 'Modal' }, h.ownerId);
    await h.pay('giveAdvance', kasbon(800_000), h.ownerId);
    const requestId = await ask(h, 'pay.advance', kasbon(300_000), h.ownerId);
    const row = await request(h, requestId, h.managerId);
    expect(row).toMatchObject({ amount: 300_000, counted: 1_100_000 });
    const { amount, notes } = describeRepairApproval(row);
    expect(amount).toBe(formatMoney(300_000));
    expect(notes[0]).toBe(`Total kasbon jika disetujui: ${formatMoney(1_100_000)}`);
    // Only an owner says yes to a kasbon.
    await refused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'approvals.refusal.overLimit',
    );
  });
});

describe('what an approval takes along', () => {
  /** The ops approving would record, the approval first, with the request still waiting. */
  const made = (harness: RepairHarness, requestId: string): Promise<SignedOperation[]> =>
    harness.attempt(async () => {
      const before = (await harness.ownOps()).length;
      await harness.approvals('approveRequest', { requestId }, harness.storeOwnerId);
      return (await harness.ownOps()).slice(before);
    });
  /** The same command with these ops after its approval, in the chain's order. */
  const led = (
    harness: RepairHarness,
    [approval, ...decision]: readonly SignedOperation[],
    change: (decision: readonly SignedOperation[]) => readonly SignedOperation[] = (ops) => ops,
  ): Promise<LedSpan | null> =>
    ledSpan(
      [approval!, ...change(decision)].map((op, n) => ({ ...op, seq: approval!.seq + n })),
      0,
      (type) => (type === approval!.type ? approvedUnit(approvalKinds) : undefined),
      harness.db,
    );
  const ofType = (type: string) => (op: SignedOperation) => op.type === type;
  const over = (op: SignedOperation, payload: Record<string, unknown>): SignedOperation => ({
    ...op,
    payload: { ...op.payload, ...payload },
  });
  const downPayment = async (harness: RepairHarness, amount: number) => {
    const ticketId = await openTicket(harness, { downPayment: 100_000 });
    return ask(
      harness,
      'repair.downPayment',
      { ticketId, amount, reason: 'Salah ketik' },
      harness.cashierId,
    );
  };

  test('a raised DP is one payment, by the method the request leaves to it', async () => {
    h = await openRepairHarness(9560);
    const ops = await made(h, await downPayment(h, 130_000));
    expect(ops.map((op) => op.type)).toEqual([
      'approvals.request_approved',
      'money.payment_received',
    ]);
    expect(await led(h, ops)).toEqual({ start: 0, end: 1, complete: true });
    // The same payment three times more, each under an id of its own: only the first is taken.
    expect(await led(h, ops, ([pay]) => [pay!, pay!, pay!, pay!])).toMatchObject({ end: 1 });
    expect(await led(h, ops, ([pay]) => [over(pay!, { account: 'account:lain' })])).toMatchObject({
      complete: false,
    });
  });

  test('a lowered DP is the void and the right payment, never the void alone', async () => {
    h = await openRepairHarness(9561);
    const ops = await made(h, await downPayment(h, 80_000));
    expect(await led(h, ops)).toMatchObject({ end: 2, complete: true });
    const voids = ofType('money.payment_voided');
    expect(await led(h, ops, (all) => all.filter(voids))).toMatchObject({ complete: false });
    expect(await led(h, ops, (all) => all.filter((op) => !voids(op)))).toMatchObject({
      complete: false,
    });
  });

  test('a refund takes the bill down by what it needs and no more', async () => {
    h = await openRepairHarness(9562);
    const ticketId = await repaired(h);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    const { ticketNumber } = (await ticket(h, ticketId))!;
    const requestId = await ask(
      h,
      'money.refund',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
        account: 'cash',
        amount: 50_000,
        reason: 'LCD bergaris',
        reference: null,
        methodLabel: 'Tunai',
      },
      h.ownerId,
    );
    const ops = await made(h, requestId);
    expect(await led(h, ops)).toMatchObject({ end: 2, complete: true });
    const lower = (amount: number) => (all: readonly SignedOperation[]) =>
      all.map((op) => (op.type === 'money.charge_reduced' ? over(op, { amount }) : op));
    expect(await led(h, ops, lower(50_000))).toMatchObject({ complete: true });
    expect(await led(h, ops, lower(700_000))).toMatchObject({ complete: false });
  });

  test('one already answered takes nothing along', async () => {
    h = await openRepairHarness(9563, undefined, { managerLimits: { perRecord: 30_000 } });
    const requestId = await downPayment(h, 130_000);
    const ops = await made(h, requestId);
    await h.approvals('rejectRequest', { requestId }, h.ownerId);
    expect(await led(h, ops)).toMatchObject({ complete: false });
  });
});
