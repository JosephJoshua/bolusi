// The stock opname op rules, run by the device before saving and by the server before accepting a
// push. Every read is constrained to the op's tenant and every opname to the op's store.
//
// - A store runs one opname at a time.
// - Counting is open until it ends; a count made offline before it ended still counts. A part sent
//   back for a recount is counted again by someone else.
// - A count on a paper sheet is judged as of when the sheet was printed; any other, as of when it
//   was saved, so nobody picks the moment their count is compared with.
// - Approval needs counting ended and every recount done. A limited approver (a Manajer) approves
//   only within their stock loss limit, at average cost, and never an opname they counted in.
// - Stock moves only through the approver's adjustments, each matching the part's count exactly.
// - A part's usable stock and its Rusak pieces are counted, and adjusted, each on its own.
import type { OpRule } from '@bolusi/core';
import type { MediaRef, SignedOperation } from '@bolusi/schemas';

import { requireDeviceNumber } from '../../shared/device-number.js';
import {
  INVENTORY_CATEGORY_ENTITY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_OPNAME_ENTITY,
  INVENTORY_PERMISSION,
  OPNAME_USE_KIND,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import { placeOf } from './applier.js';
import {
  adjustmentOf,
  averageCosts,
  inScope,
  latestCounts,
  loadOpnameHead,
  lossValue,
  unpricedLoss,
  opnameCounts,
  opnameLines,
  opnameOpen,
  opnameRecounts,
  openOpnameIn,
  awaitedRecounts,
  sheetChangedCounts,
  sheetCountMovements,
  scopeItems,
  type OpnameHead,
} from './state.js';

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

async function requireFresh(
  db: Db,
  table:
    'inventoryOpnames' | 'inventoryOpnameSheets' | 'inventoryOpnameCounts' | 'inventoryMovements',
  op: SignedOperation,
): Promise<void> {
  const row = await db
    .selectFrom(table)
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (row !== undefined) throw alreadyRecorded('id');
}

/** The opname, in the op's store. */
async function requireOpname(db: Db, op: SignedOperation, opnameId: string): Promise<OpnameHead> {
  const head = await loadOpnameHead(db, op.tenantId, opnameId);
  if (head === undefined || head.storeId !== op.storeId) {
    throw refuse('opnameNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_OPNAME_ENTITY, entityId: opnameId },
    });
  }
  return head;
}

function requireOpen(head: OpnameHead): void {
  if (!opnameOpen(head)) throw refuse('opnameClosed', { details: { stage: head.stage } });
}

/**
 * Whether the opname still takes counts made at `at` (phone time): while it is counted, or one made
 * before counting ended, offline, that syncs while it waits for approval.
 */
export function takesCountAt(head: OpnameHead, at: number): boolean {
  if (head.stage === 'counting') return true;
  return head.stage === 'submitted' && head.submittedAt !== null && at <= head.submittedAt;
}

async function requirePartInScope(db: Db, op: SignedOperation, head: OpnameHead, itemId: string) {
  const part = await db
    .selectFrom('inventoryItems')
    .select(['id', 'categoryId'])
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', itemId)
    .executeTakeFirst();
  if (part === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
    });
  }
  if (!inScope(head.categoryIds, part)) {
    throw refuse('notInOpname', { code: 'VALIDATION_FAILED', details: { entityId: itemId } });
  }
}

export const opnameStartedRule: Rule = async (op, { db }) => {
  await requireFresh(db, 'inventoryOpnames', op);
  const payload = payloadOf<{ opnameNumber: string; categoryIds: readonly string[] | null }>(op);
  if ((await openOpnameIn(db, op.tenantId, op.storeId ?? '')) !== undefined) {
    throw refuse('opnameAlreadyOpen');
  }
  if (payload.categoryIds !== null) {
    const found = await db
      .selectFrom('inventoryCategories')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('id', 'in', payload.categoryIds)
      .execute();
    const known = new Set(found.map((row) => row.id));
    const missing = payload.categoryIds.find((id) => !known.has(id));
    if (missing !== undefined) {
      throw refuse('categoryNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: INVENTORY_CATEGORY_ENTITY, entityId: missing },
      });
    }
  }
  await requireDeviceNumber(db, op, {
    number: payload.opnameNumber,
    prefix: 'SO-',
    table: 'inventory_opnames',
    column: 'opname_number',
    notThisDevice: () =>
      refuse('numberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'opnameNumber', issue: 'not minted by this device' },
      }),
    used: () =>
      refuse('numberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'opnameNumber', issue: 'already used' },
      }),
  });
};

export const opnameSheetPrintedRule: Rule = async (op, { db }) => {
  await requireFresh(db, 'inventoryOpnameSheets', op);
  const payload = payloadOf<{ opnameId: string }>(op);
  const head = await requireOpname(db, op, payload.opnameId);
  if (!takesCountAt(head, op.timestamp)) throw refuse('opnameNotCounting');
};

/** When a sheet of this opname was printed. */
async function sheetPrintedAt(
  db: Db,
  op: SignedOperation,
  head: OpnameHead,
  sheetId: string,
): Promise<number> {
  const sheet = await db
    .selectFrom('inventoryOpnameSheets')
    .select(['printedAt'])
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', sheetId)
    .where('opnameId', '=', head.id)
    .executeTakeFirst();
  if (sheet === undefined) throw refuse('sheetNotFound', { code: 'ENTITY_NOT_FOUND' });
  return Number(sheet.printedAt);
}

/** A sheet's photo goes with its counts: of a sheet of this opname, while counts are taken. */
export const opnameSheetPhotographedRule: Rule = async (op, { db }) => {
  const { opnameId, photo } = payloadOf<{ opnameId: string; photo: MediaRef }>(op);
  const head = await requireOpname(db, op, opnameId);
  if (!takesCountAt(head, op.timestamp)) throw refuse('opnameNotCounting');
  await sheetPrintedAt(db, op, head, op.entityId);
  // Saved again as it was, by whoever took it: a photo here is never another's, nor another picture.
  const kept = await db
    .selectFrom('inventoryOpnameSheetPhotos')
    .select(['addedBy', 'mediaSha256'])
    .where('mediaId', '=', photo.mediaId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (kept !== undefined && (kept.addedBy !== op.userId || kept.mediaSha256 !== photo.sha256)) {
    throw alreadyRecorded('photo');
  }
};

export const opnameCountedRule: Rule = async (op, { db }) => {
  await requireFresh(db, 'inventoryOpnameCounts', op);
  const payload = payloadOf<{
    opnameId: string;
    itemId: string;
    sheetId: string | null;
    countedAt: number | null;
  }>(op);
  const head = await requireOpname(db, op, payload.opnameId);
  if (!takesCountAt(head, op.timestamp)) throw refuse('opnameNotCounting');
  await requirePartInScope(db, op, head, payload.itemId);
  // The moment a count is compared with is fixed: the sheet's printing, or the count itself.
  let countedAt: number | null = null;
  if (payload.sheetId !== null) {
    countedAt = await sheetPrintedAt(db, op, head, payload.sheetId);
  }
  if (payload.countedAt !== countedAt) {
    throw refuse('countedAtWrong', {
      code: 'VALIDATION_FAILED',
      details: { field: 'countedAt', issue: `expected ${String(countedAt)}` },
    });
  }
};

export const opnameSubmittedRule: Rule = async (op, { db }) => {
  const head = await requireOpname(db, op, op.entityId);
  if (head.stage !== 'counting')
    throw refuse('opnameNotCounting', { details: { stage: head.stage } });
  // A paper sheet's line whose part moved before it was typed in is counted again first.
  const counts = await opnameCounts(db, op.tenantId, head.id);
  const movements = await sheetCountMovements(
    db,
    { tenantId: op.tenantId, storeId: head.storeId },
    counts,
  );
  if (sheetChangedCounts(counts, movements).length > 0) throw refuse('sheetChanged');
  // Ended with a recount still asked, nobody could count it any more and nothing could be approved.
  const recounts = await opnameRecounts(db, op.tenantId, head.id);
  if (awaitedRecounts(recounts, counts, movements).size > 0) throw refuse('recountPending');
};

export const opnameRecountAskedRule: Rule = async (op, { db }) => {
  const head = await requireOpname(db, op, op.entityId);
  requireOpen(head);
  const payload = payloadOf<{ lines: readonly { itemId: string; fromUser: string | null }[] }>(op);
  const latest = latestCounts(await opnameCounts(db, op.tenantId, head.id), null);
  for (const line of payload.lines) {
    await requirePartInScope(db, op, head, line.itemId);
    // Signed: it must name who really made the count sent back.
    if ((latest.get(line.itemId)?.userId ?? null) !== line.fromUser) {
      throw refuse('recountMismatch', {
        code: 'VALIDATION_FAILED',
        details: { entityId: line.itemId },
      });
    }
  }
};

/** Whether `userId` may approve an opname they counted in: only someone with no limit (an owner). */
async function mayApproveOwnCount(ctx: Parameters<Rule>[1], userId: string): Promise<boolean> {
  return ctx.withinLimit(userId, INVENTORY_PERMISSION.approveOpname, Number.MAX_SAFE_INTEGER);
}

/**
 * What an approval would change, and what the missing pieces are worth at average cost: the rule and
 * the approval screen read it alike.
 */
export async function opnameApproval(
  db: Db,
  head: OpnameHead,
  tenantId: string,
  missingAsZero: boolean,
) {
  const uncountedAt = head.submittedAt ?? head.startedAt;
  const items = await scopeItems(db, tenantId, head.categoryIds);
  const { lines, movements } = await opnameLines(
    db,
    head,
    tenantId,
    items.map((item) => item.id),
    uncountedAt,
  );
  const adjustments = lines.flatMap((line) => {
    const adjustment = adjustmentOf(line, missingAsZero, uncountedAt);
    return adjustment === null ? [] : [{ itemId: line.itemId, ...adjustment }];
  });
  return { lines, adjustments, movements, uncountedAt };
}

export const opnameApprovedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const head = await requireOpname(db, op, op.entityId);
  if (head.stage !== 'submitted') {
    throw refuse('opnameNotSubmitted', { details: { stage: head.stage } });
  }
  const counts = await opnameCounts(db, op.tenantId, head.id);
  // A recount asked, or a paper sheet's line whose part moved before it was typed in, is counted
  // again first.
  const awaiting = awaitedRecounts(
    await opnameRecounts(db, op.tenantId, head.id),
    counts,
    await sheetCountMovements(db, { tenantId: op.tenantId, storeId: head.storeId }, counts),
  );
  if (awaiting.size > 0) throw refuse('recountPending');
  if (
    counts.some((count) => count.userId === op.userId) &&
    !(await mayApproveOwnCount(ctx, op.userId))
  ) {
    throw refuse('countedInOpname');
  }
  const payload = payloadOf<{ missingAsZero: boolean; adjusted: number }>(op);
  const { adjustments, movements } = await opnameApproval(
    db,
    head,
    op.tenantId,
    payload.missingAsZero,
  );
  // It names how many changes follow, so one left out shows ("belum diterapkan").
  if (payload.adjusted !== adjustments.length) {
    throw refuse('adjustmentMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'adjusted', issue: `expected ${String(adjustments.length)}` },
    });
  }
  // A store device without costs cannot value the loss: the server, which holds them, judges it.
  if (ctx.readHere?.(INVENTORY_PERMISSION.readCost) === false) return;
  const averages = await averageCosts(
    db,
    { tenantId: op.tenantId, storeId: head.storeId },
    movements,
  );
  const loss = lossValue(adjustments, averages);
  // A missing part with no cost yet has an unknown worth: only an approver with no limit covers it.
  const unpriced = unpricedLoss(adjustments, averages);
  const judged = unpriced ? Number.MAX_SAFE_INTEGER : loss;
  if (!(await ctx.withinLimit(op.userId, INVENTORY_PERMISSION.approveOpname, judged))) {
    throw refuse('overStockLossLimit', {
      code: 'PERMISSION_DENIED',
      details: { amount: loss, unpriced },
    });
  }
};

export const opnameRejectedRule: Rule = async (op, { db }) => {
  requireOpen(await requireOpname(db, op, op.entityId));
};

export const opnameStockAdjustedRule: Rule = async (op, { db }) => {
  await requireFresh(db, 'inventoryMovements', op);
  const payload = payloadOf<{
    itemId: string;
    opnameId: string;
    label: string;
    counted: number;
    countedAt: number;
    rusak?: true;
  }>(op);
  const place = placeOf(payload);
  const head = await requireOpname(db, op, payload.opnameId);
  // Posted by its approver, next to the approval: nobody else moves stock in its name.
  if (head.stage !== 'approved' || head.closedBy !== op.userId) {
    throw refuse('opnameNotSubmitted', { details: { stage: head.stage } });
  }
  const mismatch = (issue: string) =>
    refuse('adjustmentMismatch', {
      code: 'VALIDATION_FAILED',
      details: { entityId: payload.itemId, issue },
    });
  if (payload.label !== head.opnameNumber) throw mismatch('label');
  const done = await db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', head.storeId)
    .where('itemId', '=', payload.itemId)
    .where('place', '=', place)
    .where('useKind', '=', OPNAME_USE_KIND)
    .where('useId', '=', head.id)
    .executeTakeFirst();
  if (done !== undefined) throw mismatch('adjusted already');
  const uncountedAt = head.submittedAt ?? head.startedAt;
  const latest = latestCounts(
    await opnameCounts(db, op.tenantId, head.id, payload.itemId),
    place,
  ).get(payload.itemId);
  if (latest === undefined) {
    await requirePartInScope(db, op, head, payload.itemId);
    if (!head.missingAsZero || payload.counted !== 0 || payload.countedAt !== uncountedAt) {
      throw mismatch('not counted');
    }
    return;
  }
  if (payload.counted !== latest.counted || payload.countedAt !== latest.countedAt) {
    throw mismatch('not the count');
  }
};
