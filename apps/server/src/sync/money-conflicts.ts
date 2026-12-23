// `money:changed_after_count` (Rule 2, 01 §8.2): a change to a drawer that reaches the server after
// a count of that drawer it predates. The count's expected cash is recomputed from the time of each
// line (money rules.ts `countExpected`), so such a change moves what a count already showed: a
// shortfall can vanish behind a cash out dated before it. Only the server knows which arrived
// first, so it flags the change for the owner as a significant conflict; it never refuses it,
// because a phone that was offline when it took a cash payment sends it late quite properly.
import { paidAfterCancel } from '@bolusi/modules';
import {
  landedInMatchedSettlement,
  settlementWindows,
  standingSettlements,
  countShrankUnsettled,
  DRAWER_CHANGING_OPS,
  MONEY_CONFLICT_KEY,
  MONEY_OP,
} from '@bolusi/modules/money';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';
import { sql } from 'kysely';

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

/**
 * `money:count_redone`: a count that shows less of a difference than the count before it, which was
 * off and never settled by an owner (modules money/rules.ts `countShrankUnsettled`): a blind check
 * counted again to the figure it had just shown, or a shortfall counted away later. The count
 * stands, and an owner checks the drawer.
 */
export const MONEY_COUNT_REDONE: InvariantCheck = {
  name: 'money:count_redone',
  appliesTo: [MONEY_OP.cashCounted],
  conflictKey: MONEY_CONFLICT_KEY.countRedone,
  severity: 'significant',
  fires: (db, op) =>
    countShrankUnsettled(db as unknown as Parameters<typeof countShrankUnsettled>[0], op),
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
