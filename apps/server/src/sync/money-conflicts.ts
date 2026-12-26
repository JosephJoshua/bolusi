// `money:changed_after_count` (Rule 2, 01 §8.2): a change to a drawer that reaches the server after
// a count of that drawer it predates. The count's expected cash is recomputed from the time of each
// line (money rules.ts `countExpected`), so such a change moves what a count already showed: a
// shortfall can vanish behind a cash out dated before it. Only the server knows which arrived
// first, so it flags the change for the owner as a significant conflict; it never refuses it,
// because a phone that was offline when it took a cash payment sends it late quite properly.
import { paidAfterCancel } from '@bolusi/modules';
import {
  CASH_ACCOUNT,
  CASH_OUT_KINDS,
  cashOutApproved,
  countAfter,
  drawerCashOutLimit,
  isCashOut,
  landedInMatchedSettlement,
  settlementWindows,
  standingSettlements,
  countShrankUnsettled,
  matchedAs,
  matchedOn,
  otherPaymentsOf,
  otherRefundsOf,
  DRAWER_CHANGING_OPS,
  MONEY_CONFLICT_KEY,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_PERMISSION,
} from '@bolusi/modules/money';
import { REPAIR_DOCUMENT_KIND, REPAIR_OP } from '@bolusi/modules/repair';
import { GENESIS_OP_TYPE } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { storeDayBounds, type SignedOperation } from '@bolusi/schemas';
import { sql } from 'kysely';

import { hasPermission } from '../auth/permissions.js';
import { AUTH_DEVICE_CHANGES_TRANSFERRED } from '../oplog/steps/scope.js';
import type { InvariantCheck } from './conflict-detection.js';

/**
 * Whether a count of a drawer this op wrote to was accepted before it, yet made after it, and the
 * op's lines still move what that count expected: a cash move voided before it synced dates its
 * reversal back to the move, so the two net to nothing and the count stands.
 */
async function landedAfterALaterCount(db: TenantDb, op: SignedOperation): Promise<boolean> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as c', (join) =>
      join
        .onRef('c.storeId', '=', 'l.storeId')
        .on('c.kind', '=', 'cash_counted')
        .on(sql<boolean>`COALESCE(c.drawer, 'cash') = l.account`),
    )
    .innerJoin('operations as co', (join) =>
      join.onRef('co.entityId', '=', 'c.id').on('co.type', '=', MONEY_OP.cashCounted),
    )
    .innerJoin('operations as me', (join) => join.on('me.id', '=', op.id))
    .select('c.id')
    // Its own lines and any void's, as the count reads them.
    .where('l.entryId', '=', op.entityId)
    .whereRef('c.createdAt', '>', 'l.at')
    .whereRef('co.serverSeq', '<', 'me.serverSeq')
    .groupBy('c.id')
    .having(sql<boolean>`SUM(l.debit - l.credit) <> 0`)
    .executeTakeFirst();
  return row !== undefined;
}

export const MONEY_CHANGED_AFTER_COUNT: InvariantCheck = {
  name: 'money:changed_after_count',
  appliesTo: DRAWER_CHANGING_OPS,
  conflictKey: MONEY_CONFLICT_KEY.beforeCount,
  severity: 'significant',
  fires: landedAfterALaterCount,
};

/**
 * `money:paid_after_cancel`: a payment that reached the server on a document already called off (a
 * cancelled servisan) and left it overpaid (modules money/paid-after-cancel.ts): a handover's money
 * taken on a phone that had not heard of the cancel. The payment stands, since the customer did
 * pay; an owner decides what happens to it, and until they looked the counter does not give it back.
 */
export const MONEY_PAID_AFTER_CANCEL: InvariantCheck = {
  name: 'money:paid_after_cancel',
  appliesTo: [MONEY_OP.paymentReceived],
  conflictKey: MONEY_CONFLICT_KEY.paidAfterCancel,
  severity: 'significant',
  locks: true,
  fires: (db, op) => paidAfterCancel(db as unknown as Parameters<typeof paidAfterCancel>[0], op),
};

/** The money module's tables are this database's own, read by the module's rules in their types. */
const moneyDb = (db: TenantDb) => db as unknown as Parameters<typeof countAfter>[0];

/**
 * Whether one of the records `op` may repeat (modules money/rules.ts `otherPaymentsOf`,
 * `otherRefundsOf`) came in from another device before it, unseen by the device `op` was made on, or
 * after the time `op` says it was made: the rule let it stand by that stamp, true or set back. A
 * payment Xendit confirmed, which the server records itself, repeats nobody's.
 */
async function repeatsUnheard(
  db: TenantDb,
  op: SignedOperation,
  othersOf: typeof otherPaymentsOf,
): Promise<boolean> {
  if (op.storeId === null) return false;
  const others = await othersOf(moneyDb(db), op.storeId, op.entityId);
  if (others.length === 0) return false;
  const unheard = await db
    .selectFrom('operations as o')
    .innerJoin('operations as me', (join) => join.on('me.id', '=', op.id))
    .innerJoin('devices as d', (join) => join.on('d.id', '=', op.deviceId))
    .select('o.id')
    .where('o.entityId', 'in', [...others])
    .where('o.type', '=', op.type)
    .where('o.deviceId', '!=', op.deviceId)
    .where('d.kind', '!=', 'system')
    .where((eb) =>
      eb.or([
        eb('o.serverSeq', '>', eb.ref('d.lastPullCursor')),
        eb('o.receivedAt', '>', String(op.timestamp)),
      ]),
    )
    .whereRef('o.serverSeq', '<', 'me.serverSeq')
    .executeTakeFirst();
  return unheard !== undefined;
}

/**
 * `money:paid_twice`: two devices offline both took the payment of one servisan or sale. If it was
 * one payment entered on both, giving the rest back would hand out money that never came in, so the
 * counter gives nothing back until an owner looked or cancelled one of them.
 */
export const MONEY_PAID_TWICE: InvariantCheck = {
  name: 'money:paid_twice',
  appliesTo: [MONEY_OP.paymentReceived],
  conflictKey: MONEY_CONFLICT_KEY.paidTwice,
  severity: 'significant',
  locks: true,
  fires: (db, op) => repeatsUnheard(db, op, otherPaymentsOf),
};

/**
 * `money:refunded_twice`: two devices offline both gave money back on one servisan or sale. The cash
 * left both drawers, so both stand (modules money/rules.ts `refundPaidRule`); an owner checks whether
 * the customer got it twice.
 */
export const MONEY_REFUNDED_TWICE: InvariantCheck = {
  name: 'money:refunded_twice',
  appliesTo: [MONEY_OP.refundPaid],
  conflictKey: MONEY_CONFLICT_KEY.refundedTwice,
  severity: 'significant',
  locks: true,
  fires: (db, op) => repeatsUnheard(db, op, otherRefundsOf),
};

/** How far apart the server hears the steps a device sends together, over a slow connection. */
const SAME_PUSH_MS = 60_000;

/**
 * Whether the server refused the cancel or the handover this refund was given back for, and the
 * servisan does not read as cancelled and gone by another way. Of the same device, and refused only
 * after the refund was made: once a device is told of a refusal, what it gives back is a new choice.
 */
async function givenBackForRefused(db: TenantDb, op: SignedOperation): Promise<boolean> {
  const { document } = op.payload as { document?: { kind?: string; id?: string } };
  if (document?.kind !== REPAIR_DOCUMENT_KIND || document.id === undefined) return false;
  const ticket = await db
    .selectFrom('repairTickets')
    .select(['outcome', 'location'])
    .where('id', '=', document.id)
    .where('storeId', '=', op.storeId)
    .executeTakeFirst();
  if (ticket === undefined) return false;
  const missing = [
    ...(ticket.outcome === 'cancelled'
      ? []
      : [REPAIR_OP.ticketCancelled, REPAIR_OP.unrepairableMarked]),
    ...(ticket.location === 'in_store' ? [REPAIR_OP.deviceReturned] : []),
  ];
  if (missing.length === 0) return false;
  const logged = await db
    .selectFrom('operations')
    .select('receivedAt')
    .where('id', '=', op.id)
    .executeTakeFirst();
  // A phone whose clock runs ahead dates the refund after the refusal of the step it came with.
  const made = Math.min(op.timestamp, Number(logged?.receivedAt ?? op.timestamp) - SAME_PUSH_MS);
  const refused = await db
    .selectFrom('refusedOperations')
    .select('id')
    .where('deviceId', '=', op.deviceId)
    .where('entityId', '=', document.id)
    .where('type', 'in', missing)
    .where('code', '!=', 'DUPLICATE')
    .where('receivedAt', '>=', String(made))
    .executeTakeFirst();
  return refused !== undefined;
}

/**
 * `money:refunded_for_refused`: money given back offline at a cancel or a handover that another
 * device's change made the server refuse. The cash has gone, and most likely the phone too, while
 * the servisan still reads open; its author alone is told of a refusal, so an owner is told here.
 */
export const MONEY_REFUNDED_FOR_REFUSED: InvariantCheck = {
  name: 'money:refunded_for_refused',
  appliesTo: [MONEY_OP.refundPaid],
  conflictKey: MONEY_CONFLICT_KEY.refundedForRefused,
  severity: 'significant',
  fires: givenBackForRefused,
};

/** The count after `op`'s that came in first and now shows less of a difference than `op`'s did. */
async function shrunkByLateCount(
  db: TenantDb,
  op: SignedOperation,
): Promise<{ readonly id: string; readonly createdBy: string } | null> {
  if (op.storeId === null) return null;
  const next = await countAfter(moneyDb(db), op.storeId, op.entityId);
  if (next === null) return null;
  const cameFirst = await db
    .selectFrom('operations as n')
    .innerJoin('operations as me', (join) => join.on('me.id', '=', op.id))
    .select('n.id')
    .where('n.entityId', '=', next.id)
    .where('n.type', '=', MONEY_OP.cashCounted)
    .whereRef('n.serverSeq', '<', 'me.serverSeq')
    .executeTakeFirst();
  if (cameFirst === undefined) return null;
  if (!(await countShrankUnsettled(moneyDb(db), op.storeId, next.id))) return null;
  const flagged = await db
    .selectFrom('conflicts')
    .select('id')
    .where('entityId', '=', next.id)
    .where('conflictKey', '=', MONEY_CONFLICT_KEY.countRedone)
    .executeTakeFirst();
  return flagged === undefined ? next : null;
}

const ownCountShrank = async (db: TenantDb, op: SignedOperation): Promise<boolean> =>
  op.storeId !== null && (await countShrankUnsettled(moneyDb(db), op.storeId, op.entityId));

/**
 * `money:count_redone`: a count that shows less of a difference than the count before it, which was
 * off and never settled by an owner (modules money/rules.ts `countShrankUnsettled`): a blind check
 * counted again to the figure it had just shown, or a shortfall counted away later. The count
 * stands, and an owner checks the drawer. A count made offline that comes in after the later one is
 * judged the same: the flag is on the later count, and whoever made that one may not check it off.
 */
export const MONEY_COUNT_REDONE: InvariantCheck = {
  name: 'money:count_redone',
  appliesTo: [MONEY_OP.cashCounted],
  conflictKey: MONEY_CONFLICT_KEY.countRedone,
  severity: 'significant',
  fires: async (db, op) =>
    (await ownCountShrank(db, op)) || (await shrunkByLateCount(db, op)) !== null,
  entity: async (db, op) => {
    const later = (await ownCountShrank(db, op)) ? null : await shrunkByLateCount(db, op);
    return later === null
      ? { entityType: op.entityType, entityId: op.entityId }
      : { entityType: op.entityType, entityId: later.id, authors: [later.createdBy] };
  },
};

/**
 * What changed a settlement's total before this "Cocok" reached the server, unseen by the device it
 * was made on (01 §8.2 Rule 1's test: accepted after that device's last pull); null when nothing did.
 */
async function changedUnseen(db: TenantDb, op: SignedOperation): Promise<string | null> {
  if (op.storeId === null || op.payload['outcome'] !== 'matched') return null;
  const settlements = await standingSettlements(
    db as unknown as Parameters<typeof standingSettlements>[0],
    op.storeId,
  );
  const window = settlementWindows(settlements).find(({ row }) => row.id === op.entityId)?.window;
  if (window === undefined) return null;
  const changed = await db
    .selectFrom('operations as o')
    .innerJoin('devices as d', (join) => join.on('d.id', '=', op.deviceId))
    .innerJoin('moneyEntries as e', 'e.id', 'o.entityId')
    .select('e.id')
    .where('o.storeId', '=', op.storeId)
    .where('o.type', 'in', [
      MONEY_OP.paymentReceived,
      MONEY_OP.refundPaid,
      MONEY_OP.paymentVoided,
      MONEY_OP.cardSettlementCorrected,
    ])
    .where('o.deviceId', '!=', op.deviceId)
    .whereRef('o.serverSeq', '>', 'd.lastPullCursor')
    .where((eb) =>
      eb.or([
        eb('e.id', '=', op.entityId),
        eb.and([
          eb('e.account', '=', window.account),
          eb('e.kind', 'in', ['payment_received', 'refund_paid']),
          eb('e.provider', 'is', null),
          eb('e.createdAt', '>', sql<string>`${window.after ?? 0}::bigint`),
          eb('e.createdAt', '<=', sql<string>`${window.upTo ?? 0}::bigint`),
        ]),
      ]),
    )
    .orderBy('o.serverSeq')
    .executeTakeFirst();
  return changed?.id ?? null;
}

/**
 * `money:card_after_match`: a card payment or refund that reached the server after an owner matched
 * the settlement that covers it (modules money/card-settlements.ts): the total they agreed to did
 * not have it. Or the other way round: a "Cocok" made on a device that had not yet seen a payment, a
 * refund, a cancelled payment or a corrected slip total of that settlement. It stands, since a phone that was offline sends late quite properly; an owner looks
 * at that settlement again.
 */
export const MONEY_CARD_AFTER_MATCH: InvariantCheck = {
  name: 'money:card_after_match',
  appliesTo: [MONEY_OP.paymentReceived, MONEY_OP.refundPaid, MONEY_OP.paymentChecked],
  conflictKey: MONEY_CONFLICT_KEY.cardAfterMatch,
  severity: 'significant',
  fires: async (db, op) =>
    op.type === MONEY_OP.paymentChecked
      ? (await changedUnseen(db, op)) !== null
      : landedInMatchedSettlement(
          db as unknown as Parameters<typeof landedInMatchedSettlement>[0],
          op,
        ),
  entity: async (db, op) => ({
    entityType: op.entityType,
    entityId:
      (op.type === MONEY_OP.paymentChecked ? await changedUnseen(db, op) : null) ?? op.entityId,
  }),
};

/** Whether "Cocok" was once answered for the payment `op` cancels, whatever was answered since. */
async function onceMatched(db: TenantDb, op: SignedOperation, storeId: string): Promise<boolean> {
  const records = await matchedOn(moneyDb(db), storeId, op.entityId);
  if (records.length === 0) return false;
  const row = await db
    .selectFrom('operations as o')
    .innerJoin('operations as me', (join) => join.on('me.id', '=', op.id))
    .select('o.id')
    .where('o.entityId', 'in', records)
    .where('o.type', '=', MONEY_OP.paymentChecked)
    .where(sql<boolean>`o.payload ->> 'outcome' = 'matched'`)
    .whereRef('o.serverSeq', '<', 'me.serverSeq')
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * `money:voided_after_match`: a payment cancelled after its money was found, by the statement or by
 * the matched settlement that covers it (modules money/card-windows.ts `matchedAs`), also when the
 * "Cocok" was taken back before the cancel. The cancel stands, and someone else looks at it: a
 * "Cocok" says the money came in.
 */
export const MONEY_VOIDED_AFTER_MATCH: InvariantCheck = {
  name: 'money:voided_after_match',
  appliesTo: [MONEY_OP.paymentVoided],
  conflictKey: MONEY_CONFLICT_KEY.voidedAfterMatch,
  severity: 'significant',
  fires: async (db, op) =>
    op.storeId !== null &&
    ((await matchedAs(moneyDb(db), op.storeId, op.entityId)) !== null ||
      (await onceMatched(db, op, op.storeId))),
};

/**
 * `money:recurring_twice`: a month of a monthly cost paid by a store cost, when another one that
 * still stands had paid it before this reached the server, or someone else had skipped it. Both
 * stand; the flag is on the cost that came in second.
 */
export const MONEY_RECURRING_TWICE: InvariantCheck = {
  name: 'money:recurring_twice',
  appliesTo: [MONEY_OP.recurringCostSettled],
  conflictKey: MONEY_CONFLICT_KEY.recurringTwice,
  severity: 'significant',
  fires: async (db, op) => {
    const row = await db
      .selectFrom('moneyRecurringSettled as s')
      .innerJoin('moneyEntries as paid', 'paid.id', 's.entryId')
      .innerJoin('operations as me', 'me.id', 's.id')
      .innerJoin('moneyRecurringSettled as other', (join) =>
        join
          .onRef('other.recurringId', '=', 's.recurringId')
          .onRef('other.month', '=', 's.month')
          .onRef('other.id', '!=', 's.id'),
      )
      .innerJoin('operations as earlier', 'earlier.id', 'other.id')
      .leftJoin('moneyEntries as e', 'e.id', 'other.entryId')
      .select('other.id')
      .where('s.id', '=', op.id)
      .where('paid.voidedAt', 'is', null)
      .whereRef('earlier.serverSeq', '<', 'me.serverSeq')
      .where((eb) =>
        eb.or([
          eb.and([eb('other.entryId', 'is not', null), eb('e.voidedAt', 'is', null)]),
          eb.and([eb('other.entryId', 'is', null), eb('other.settledBy', '!=', op.userId)]),
        ]),
      )
      .executeTakeFirst();
    return row !== undefined;
  },
  entity: (_db, op) =>
    Promise.resolve({
      entityType: MONEY_ENTRY_ENTITY,
      entityId: String(op.payload['entryId']),
    }),
};

/**
 * What a phone signs of its own registering, dated then. The changes it carries over from its old
 * registration follow with their own earlier times (core auth/carry-over.ts), and no clock was set
 * back for them.
 */
const REGISTERING_OPS = [GENESIS_OP_TYPE, AUTH_DEVICE_CHANGES_TRANSFERRED];

/** The latest time this device had stamped on anything before `op` but its own registering. */
async function stampedBefore(db: TenantDb, op: SignedOperation): Promise<number> {
  const row = await db
    .selectFrom('operations')
    .select((eb) => eb.fn.max('timestampMs').as('at'))
    .where('deviceId', '=', op.deviceId)
    .where('seq', '<', String(op.seq))
    .where('type', 'not in', REGISTERING_OPS)
    .executeTakeFirst();
  return Number(row?.at ?? 0);
}

/**
 * Whether this cash-out is dated on an earlier store day than its own device had already reached,
 * and what this person took from the same drawer that came in on the same day is above the
 * drawer's limit for a day (owners, and what an owner approved, aside). Of several in one push only
 * the last says so.
 */
async function cashOutBackdated(db: TenantDb, op: SignedOperation): Promise<boolean> {
  const { kind, drawer: named } = op.payload as { kind?: unknown; drawer?: string | null };
  if (op.storeId === null || !isCashOut(String(kind))) return false;
  const storeId = op.storeId;
  const drawer = named ?? CASH_ACCOUNT;
  const me = await db
    .selectFrom('operations')
    .select('receivedAt')
    .where('id', '=', op.id)
    .executeTakeFirstOrThrow();
  const received = storeDayBounds(Number(me.receivedAt));
  if (op.timestamp >= received.start) return false;
  const reached = await stampedBefore(db, op);
  const backdated = (at: number) => storeDayBounds(at).end <= reached;
  if (!backdated(op.timestamp)) return false;
  const together = await db
    .selectFrom('moneyEntries as e')
    .innerJoin('operations as o', (join) =>
      join.onRef('o.entityId', '=', 'e.id').on('o.type', '=', MONEY_OP.cashMoved),
    )
    .select(['e.id', 'e.subKind', 'e.amount', 'e.account', 'o.deviceId', 'o.seq', 'o.timestampMs'])
    .where('e.storeId', '=', storeId)
    .where('e.createdBy', '=', op.userId)
    .where('e.kind', '=', 'cash_moved')
    .where('e.subKind', 'in', [...CASH_OUT_KINDS])
    .where('e.voidedBy', 'is', null)
    .where(sql<boolean>`COALESCE(e.drawer, 'cash') = ${drawer}`)
    .where('o.receivedAt', '>=', String(received.start))
    .where('o.receivedAt', '<', String(received.end))
    .execute();
  const later = together.some(
    (row) =>
      row.deviceId === op.deviceId &&
      Number(row.seq) > op.seq &&
      backdated(Number(row.timestampMs)),
  );
  if (later || !together.some((row) => row.id === op.entityId)) return false;
  const limit = await drawerCashOutLimit(moneyDb(db), storeId, drawer);
  if (together.reduce((sum, row) => sum + Number(row.amount), 0) <= limit) return false;
  if (
    await hasPermission(db, {
      userId: op.userId,
      tenantId: op.tenantId,
      storeId,
      permissionId: MONEY_PERMISSION.manageAccounts,
    })
  ) {
    return false;
  }
  let unasked = 0;
  for (const row of together) {
    const amount = Number(row.amount);
    const approved = await cashOutApproved(moneyDb(db), {
      id: row.id,
      tenantId: op.tenantId,
      storeId,
      userId: op.userId,
      kind: row.subKind ?? '',
      amount,
      drawer,
      account: row.account,
    });
    if (!approved) unasked += amount;
  }
  return unasked > limit;
}

/**
 * `money:cash_out_backdated`: cash taken out on a device whose clock was set back, day by day past
 * the drawer's daily limit. A device's own operations are signed in order, so one dated before a day
 * the device had already reached shows it; days worked offline are in order and never flag.
 */
export const MONEY_CASH_OUT_BACKDATED: InvariantCheck = {
  name: 'money:cash_out_backdated',
  appliesTo: [MONEY_OP.cashMoved],
  conflictKey: MONEY_CONFLICT_KEY.cashOutBackdated,
  severity: 'significant',
  fires: cashOutBackdated,
};

/**
 * `money:count_backdated`: a drawer counted under an earlier time than money its own device had
 * already moved through it, or had pulled from another. That money falls after the count, so the
 * count reads exact while it is missing. A device's own operations are signed in order, and it
 * pushes before it pulls, so only a clock set back does this; another device's clock may run a
 * little ahead.
 */
const CLOCKS_APART_MS = 10 * 60_000;
export const MONEY_COUNT_BACKDATED: InvariantCheck = {
  name: 'money:count_backdated',
  appliesTo: [MONEY_OP.cashCounted],
  conflictKey: MONEY_CONFLICT_KEY.cashOutBackdated,
  severity: 'significant',
  fires: async (db, op) => {
    const { drawer } = op.payload as { drawer?: string };
    const moved = await db
      .selectFrom('operations as o')
      .innerJoin('moneyLines as l', 'l.entryId', 'o.entityId')
      .innerJoin('devices as d', (join) => join.on('d.id', '=', op.deviceId))
      .select('l.id')
      .where('o.storeId', '=', op.storeId)
      .where((eb) =>
        eb.or([
          eb.and([
            eb('o.deviceId', '=', op.deviceId),
            eb('o.seq', '<', String(op.seq)),
            eb('o.timestampMs', '>', String(op.timestamp)),
          ]),
          eb.and([
            eb('o.deviceId', '!=', op.deviceId),
            eb('o.serverSeq', '<=', eb.ref('d.lastPullCursor')),
            eb('o.timestampMs', '>', String(op.timestamp + CLOCKS_APART_MS)),
          ]),
        ]),
      )
      .where('l.storeId', '=', op.storeId)
      .where('l.account', '=', drawer ?? CASH_ACCOUNT)
      .where('l.at', '>', String(op.timestamp))
      .limit(1)
      .executeTakeFirst();
    return moved !== undefined;
  },
};
