// The transfer op rules, run by the device before saving and by the server before accepting a push.
// Every read is constrained to the op's tenant, and each record to the store that may write it: the
// sender sends, cancels and settles; the receiving store records arrivals.
//
// - A store never receives more of a part than was sent.
// - A cancel takes everything back, so it is allowed only while nothing has arrived or been settled.
//   An arrival the receiving phone recorded before the cancel (by its clock) still counts: the parts
//   are on its shelf. The transfer then reads as over for the sending owner to settle.
// - A settlement only closes what is open: parts missing go back or are written off (with a reason),
//   parts over are settled as arrived.
import type { SignedOperation } from '@bolusi/schemas';

import { requireDeviceNumber } from '../../shared/device-number.js';
import {
  INVENTORY_ITEM_ENTITY,
  INVENTORY_TRANSFER_ARRIVAL_ENTITY,
  INVENTORY_TRANSFER_ENTITY,
  type SettlementOutcome,
  type StockPlace,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import { requireReversed, requireVoidReason, takenOffList } from '../rules.js';
import type { InventoryDatabase } from '../schema.js';
import { requireCharged } from './damage.js';
import {
  damageByOwner,
  loadTransferState,
  settlementFits,
  stillToCome,
  transferActions,
  transferUndone,
  type TransferState,
} from './state.js';
import type { OpRule } from '@bolusi/core';

type Rule = OpRule<InventoryDatabase>;
type Db = Parameters<Rule>[1]['db'];

const { refuse } = INVENTORY_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

function alreadyRecorded(field: string): Error {
  return refuse('alreadyRecorded', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'already exists' },
  });
}

function notFound(transferId: string): Error {
  return refuse('transferNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { entityType: INVENTORY_TRANSFER_ENTITY, entityId: transferId },
  });
}

/** The transfer, sent from the op's store. */
async function requireSentHere(
  db: Db,
  op: SignedOperation,
  transferId: string,
): Promise<TransferState> {
  const state = await loadTransferState(db, op.tenantId, transferId);
  if (state === undefined || state.fromStoreId !== op.storeId) throw notFound(transferId);
  return state;
}

function requireOtherStore(state: TransferState, field: string, storeId: string): void {
  if (storeId !== (field === 'toStoreId' ? state.toStoreId : state.fromStoreId)) {
    throw refuse('transferMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field, issue: 'not the store on the transfer' },
    });
  }
}

/**
 * Each part is this business's and, unless what moves is broken, had not left the list as the op's
 * device knew (`takenOffList`): a part no longer sold may still lie in Rusak.
 */
/** The other store still works: goods sent to one that closed would never be counted in. */
export async function requireOpenStore(
  ctx: Pick<Parameters<Rule>[1], 'storeClosed' | 'receivedAt'>,
  op: SignedOperation,
  storeId: string,
  field: 'toStoreId' | 'fromStoreId',
): Promise<void> {
  if (!(await ctx.storeClosed(storeId, ctx.receivedAt ?? op.timestamp))) return;
  throw refuse('storeClosed', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'has closed' },
  });
}

export async function requireParts(
  ctx: Pick<Parameters<Rule>[1], 'db' | 'unheard'>,
  op: SignedOperation,
  itemIds: readonly string[],
  place: StockPlace = 'stock',
): Promise<void> {
  const parts = await ctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'archived', 'updatedAt'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', [...itemIds])
    .execute();
  const byId = new Map(parts.map((part) => [part.id, part]));
  for (const itemId of itemIds) {
    const part = byId.get(itemId);
    if (part === undefined) {
      throw refuse('itemNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
      });
    }
    if (place === 'stock' && (await takenOffList(ctx, op, part))) {
      throw refuse('itemArchived', { details: { entityId: itemId } });
    }
  }
}

export const transferSentRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('inventoryTransfers')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('transferId');
  const payload = payloadOf<{
    transferNumber: string;
    toStoreId: string;
    lines: readonly { itemId: string }[];
    place?: 'rusak';
    replaces?: readonly string[];
  }>(op);
  // The server also refuses another business's store (scope); a phone knows only its own.
  if (payload.toStoreId === op.storeId) {
    throw refuse('sameStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'toStoreId', issue: 'the sending store' },
    });
  }
  await requireOpenStore(ctx, op, payload.toStoreId, 'toStoreId');
  // Broken parts only go back to a Gudang, which claims them from the supplier or writes them off.
  if (payload.place === 'rusak' && (await ctx.storeKind(payload.toStoreId)) === 'store') {
    throw refuse('rusakToGudang', {
      code: 'VALIDATION_FAILED',
      details: { field: 'toStoreId', issue: 'not a Gudang' },
    });
  }
  await requireParts(
    ctx,
    op,
    payload.lines.map((line) => line.itemId),
    payload.place,
  );
  // Whatever the sending device had heard: goods sent again in place of others never leave twice.
  for (const transferId of payload.replaces ?? []) {
    const earlier = await loadTransferState(db, op.tenantId, transferId);
    if (earlier !== undefined && !transferUndone(earlier.lines)) {
      throw refuse('replacedStands', {
        code: 'VALIDATION_FAILED',
        details: { field: 'replaces', issue: 'not cancelled' },
      });
    }
  }
  await requireDeviceNumber(db, op, {
    number: payload.transferNumber,
    prefix: 'TR-',
    table: 'inventory_transfers',
    column: 'transfer_number',
    notThisDevice: () =>
      refuse('numberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'transferNumber', issue: 'not minted by this device' },
      }),
    used: () =>
      refuse('numberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'transferNumber', issue: 'already used' },
      }),
  });
};

export const transferReceivedRule: Rule = async (op, { db, bySystem }) => {
  const taken = await db
    .selectFrom('inventoryTransferArrivals')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('arrivalId');
  const payload = payloadOf<{
    transferId: string;
    fromStoreId: string;
    settlementId?: string;
    lines: readonly { itemId: string; qty: number }[];
  }>(op);
  const state = await loadTransferState(db, op.tenantId, payload.transferId);
  if (state === undefined || state.toStoreId !== op.storeId) throw notFound(payload.transferId);
  requireOtherStore(state, 'fromStoreId', payload.fromStoreId);
  if (payload.settlementId !== undefined) {
    await requireCharged(
      db,
      op,
      { ...payload, settlementId: payload.settlementId },
      bySystem === true,
    );
    return;
  }
  // Received after the sender cancelled, on a phone that had not heard of it: the parts are here
  // whatever either clock says, so the arrival stands and the Kiriman reads over for the sending
  // owner to settle as arrived. A phone that knew of the cancel is not offered receiving.
  const lines = new Map(state.lines.map((line) => [line.itemId, line]));
  for (const line of payload.lines) {
    const sent = lines.get(line.itemId);
    if (sent === undefined) {
      throw refuse('notOnTransfer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `${line.itemId} is not on the transfer` },
      });
    }
    if (line.qty > stillToCome(sent)) {
      throw refuse('moreThanSent', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: `only ${String(stillToCome(sent))} still to come` },
      });
    }
  }
};

/**
 * An owner of the receiving store voids an arrival recorded by mistake, once, with why, after its
 * parts were taken back out of this store's stock. The transfer then waits for them again.
 */
export const transferArrivalVoidedRule: Rule = async (op, { db }) => {
  requireVoidReason(op);
  const arrival = await db
    .selectFrom('inventoryTransferArrivals')
    .select(['transferId', 'voidedAt', 'settlementId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (arrival === undefined) {
    throw refuse('transferNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_TRANSFER_ARRIVAL_ENTITY, entityId: op.entityId },
    });
  }
  if (arrival.voidedAt !== null) {
    throw refuse('alreadyVoided', {
      code: 'VALIDATION_FAILED',
      details: { field: 'arrivalId', issue: 'already voided' },
    });
  }
  // Who pays for broken pieces is the sending owner's word, not this store's to undo.
  if (arrival.settlementId !== null) throw damageByOwner(op.entityId);
  const state = await loadTransferState(db, op.tenantId, arrival.transferId);
  if (state === undefined) throw notFound(arrival.transferId);
  requireOtherStore(state, 'fromStoreId', payloadOf<{ fromStoreId: string }>(op).fromStoreId);
  const lines = await db
    .selectFrom('inventoryTransferArrivalLines')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('arrivalId', '=', op.entityId)
    .execute();
  await requireReversed(
    db,
    op,
    lines.map((line) => ({ itemId: line.itemId, qty: Number(line.qty) })),
  );
};

export const transferCancelledRule: Rule = async (op, { db }) => {
  const state = await requireSentHere(db, op, op.entityId);
  requireOtherStore(state, 'toStoreId', payloadOf<{ toStoreId: string }>(op).toStoreId);
  if (!transferActions(state).cancel) {
    throw refuse('nothingToCancel', {
      details: { entityType: INVENTORY_TRANSFER_ENTITY, entityId: state.id },
      message: `transfer ${state.transferNumber} is ${state.stage}`,
    });
  }
};

export const transferSettledRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('inventoryTransferSettlements')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('settlementId');
  const payload = payloadOf<{
    transferId: string;
    toStoreId: string;
    reason: string | null;
    lines: readonly { itemId: string; outcome: SettlementOutcome; qty: number }[];
  }>(op);
  const state = await requireSentHere(db, op, payload.transferId);
  requireOtherStore(state, 'toStoreId', payload.toStoreId);
  if (payload.reason === null && payload.lines.some((line) => line.outcome === 'lost')) {
    throw refuse('reasonRequired', {
      code: 'VALIDATION_FAILED',
      details: { field: 'reason', issue: 'required to write parts off' },
    });
  }
  const lines = new Map(state.lines.map((line) => [line.itemId, line]));
  for (const line of payload.lines) {
    const current = lines.get(line.itemId);
    if (current === undefined) {
      throw refuse('notOnTransfer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `${line.itemId} is not on the transfer` },
      });
    }
  }
  for (const current of state.lines) {
    if (
      !settlementFits(
        current,
        payload.lines.filter((line) => line.itemId === current.itemId),
      )
    ) {
      throw refuse('nothingToSettle', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `${current.itemId}: ${String(current.missing)} open` },
      });
    }
  }
};
