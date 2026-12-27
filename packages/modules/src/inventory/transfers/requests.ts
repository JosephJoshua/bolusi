// Permintaan barang (product-scope.md, "Gudang"; owner decision 2026-12-09): a store asks a Gudang
// or another store for parts, mostly what runs low. Nothing moves until the asked store answers it
// with a Kiriman, partly if need be, which closes it; or says no, with why. The store that asked may
// take it back while it waits. Both stores see it (`otherStore`).
import { sql, type ExpressionBuilder, type SqlBool } from 'kysely';
import { z } from 'zod';

import {
  DomainError,
  type CommandContext,
  type CommandHandlerResult,
  type OperationDeclaration,
  type OpRule,
  type ProjectionApplier,
  type ProjectionTableManifest,
  type QueryContext,
  type QueryPage,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { zUuidV7 } from '@bolusi/schemas';

import { canonicalJson } from '../../shared/canonical-json.js';
import { zOptionalPayloadText, zOptionalText } from '../../shared/optional-text.js';
import { userNames } from '../../shared/user-names.js';
import {
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  INVENTORY_STOCK_REQUEST_ENTITY,
  MAX_MOVEMENT_QTY,
  MAX_TRANSFER_LINES,
} from '../constants.js';
import { partsHere } from '../queries.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import { requireOpenStore, requireParts } from './rules.js';
import { loadTransferState, loadTransferStates } from './state.js';

const { refuse } = INVENTORY_REFUSALS;
const P = INVENTORY_PERMISSION;

export const MAX_REQUEST_NOTE = 500;

/** How a request ended: answered with a Kiriman, declined by the asked store, or taken back. */
export const REQUEST_CLOSINGS = ['sent', 'declined', 'withdrawn'] as const;
export type RequestClosing = (typeof REQUEST_CLOSINGS)[number];

// ── ops ────────────────────────────────────────────────────────────────────────────────────────

const zQty = z.number().int().min(1).max(MAX_MOVEMENT_QTY);

export const stockRequestedPayload = z
  .object({
    /** The store asked, so it sees the request. */
    fromStoreId: zUuidV7,
    note: zOptionalPayloadText(MAX_REQUEST_NOTE),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: zQty }).strict())
      .min(1)
      .max(MAX_TRANSFER_LINES)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'a part twice',
      }),
  })
  .strict();

export const stockRequestAnsweredPayload = z
  .object({
    /** The store that asked, so it sees the Kiriman coming. */
    toStoreId: zUuidV7,
    transferId: zUuidV7,
  })
  .strict();

export const stockRequestDeclinedPayload = z
  .object({ toStoreId: zUuidV7, reason: z.string().trim().min(1).max(MAX_REQUEST_NOTE) })
  .strict();

export const stockRequestWithdrawnPayload = z.object({ fromStoreId: zUuidV7 }).strict();

export const inventoryStockRequestsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    from_store_id: 'text',
    lines_json: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    closed_as: 'text',
    closed_by: 'text',
    closed_at: 'integer',
    close_reason: 'text',
    transfer_id: 'text',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_STOCK_REQUEST_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

function payloadOf<T>(op: SignedOperation | { readonly payload: unknown }): T {
  return op.payload as unknown as T;
}

const stockRequestedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const { fromStoreId, note, lines } = payloadOf<z.output<typeof stockRequestedPayload>>(op);
  await db
    .insertInto('inventoryStockRequests')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId!,
      fromStoreId,
      linesJson: canonicalJson(lines),
      note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      closedAs: null,
      closedBy: null,
      closedAt: null,
      closeReason: null,
      transferId: null,
    })
    .execute();
};

type RequestBuilder = ExpressionBuilder<InventoryDatabase, 'inventoryStockRequests'>;

/** Whether the Kiriman that answered it was cancelled. */
const answerCancelled = (eb: RequestBuilder) =>
  eb.exists(
    eb
      .selectFrom('inventoryTransfers')
      .select(sql<SqlBool>`1`.as('one'))
      .whereRef('inventoryTransfers.id', '=', 'inventoryStockRequests.transferId')
      .where('inventoryTransfers.cancelledAt', 'is not', null),
  );

/**
 * Still waiting for an answer: not closed, or answered with a Kiriman that was cancelled and brought
 * nothing, so the store that asked waits again and may be sent another. One counted in on a phone
 * that had not heard of the cancel did bring its parts: that request stays answered.
 */
export function requestWaits(eb: RequestBuilder) {
  return eb.or([
    eb('inventoryStockRequests.closedAs', 'is', null),
    eb.and([
      answerCancelled(eb),
      eb.not(
        eb.exists(
          eb
            .selectFrom('inventoryTransferArrivals')
            .select(sql<SqlBool>`1`.as('one'))
            .whereRef(
              'inventoryTransferArrivals.transferId',
              '=',
              'inventoryStockRequests.transferId',
            )
            .where('inventoryTransferArrivals.voidedAt', 'is', null),
        ),
      ),
    ]),
  ]);
}

/** `requestWaits` as a column, 1 or 0. */
export const waits = (eb: ExpressionBuilder<InventoryDatabase, 'inventoryStockRequests'>) =>
  eb
    .case()
    .when(requestWaits(eb))
    .then(sql<number>`1`)
    .else(sql<number>`0`)
    .end()
    .as('waits');

/**
 * The first answer stands: a second one (two phones, offline) changes nothing, unless the first was
 * a Kiriman since cancelled. An arrival of that one does not count here, so every device keeps the
 * same answer whether it hears of the arrival before or after the second.
 */
function closedApplier(
  closedAs: RequestClosing,
  details: (payload: Record<string, unknown>) => {
    closeReason: string | null;
    transferId: string | null;
  },
): ProjectionApplier<InventoryDatabase> {
  return async (db, op) => {
    await db
      .updateTable('inventoryStockRequests')
      .set({
        closedAs,
        closedBy: op.userId,
        closedAt: op.timestamp,
        ...details(op.payload as Record<string, unknown>),
      })
      .where('id', '=', op.entityId)
      .where((eb) => eb.or([eb('closedAs', 'is', null), answerCancelled(eb)]))
      .execute();
  };
}

type Rule = OpRule<InventoryDatabase>;

async function openRequest(
  db: Parameters<Rule>[1]['db'],
  op: SignedOperation,
  closed: 'requestClosed' | 'requestClosedSent' = 'requestClosed',
) {
  const request = await db
    .selectFrom('inventoryStockRequests')
    .selectAll()
    .select(waits)
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (request === undefined) {
    throw refuse('requestNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_STOCK_REQUEST_ENTITY, entityId: op.entityId },
    });
  }
  if (Number(request.waits) === 0) {
    throw refuse(closed, { details: { entityId: op.entityId } });
  }
  return request;
}

/**
 * A Kiriman answering a request gives only parts that were asked for, each at most as many as asked
 * (less is a partial answer): the first part that does not fit, or null.
 */
export function unaskedPart(
  asked: readonly { readonly itemId: string; readonly qty: number }[],
  sent: readonly { readonly itemId: string; readonly qty: number }[],
): { readonly itemId: string; readonly issue: 'not asked' | 'more than asked' } | null {
  const askedQty = new Map(asked.map((line) => [line.itemId, line.qty]));
  for (const line of sent) {
    const most = askedQty.get(line.itemId);
    if (most === undefined) return { itemId: line.itemId, issue: 'not asked' };
    if (line.qty > most) return { itemId: line.itemId, issue: 'more than asked' };
  }
  return null;
}

function mismatch(field: string, issue: string): Error {
  return refuse('requestMismatch', { code: 'VALIDATION_FAILED', details: { field, issue } });
}

const stockRequestedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('inventoryStockRequests')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      details: { entityType: INVENTORY_STOCK_REQUEST_ENTITY, entityId: op.entityId },
    });
  }
  const { fromStoreId, lines } = payloadOf<z.output<typeof stockRequestedPayload>>(op);
  // The server also refuses another business's store (scope); a phone knows only its own.
  if (fromStoreId === op.storeId) {
    throw refuse('sameStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'fromStoreId', issue: 'the asking store' },
    });
  }
  await requireOpenStore(ctx, op, fromStoreId, 'fromStoreId');
  await requireParts(
    ctx,
    op,
    lines.map((line) => line.itemId),
  );
};

/** Answered by the asked store, with a Kiriman it sent to the store that asked in the same save. */
const stockRequestAnsweredRule: Rule = async (op, { db }) => {
  // A Kiriman sent offline stands when the request closed meanwhile: its sender is told so.
  const request = await openRequest(db, op, 'requestClosedSent');
  const { toStoreId, transferId } = payloadOf<z.output<typeof stockRequestAnsweredPayload>>(op);
  if (request.fromStoreId !== op.storeId) throw mismatch('storeId', 'not the store asked');
  if (request.storeId !== toStoreId) throw mismatch('toStoreId', 'not the store that asked');
  const transfer = await loadTransferState(db, op.tenantId, transferId);
  if (
    transfer === undefined ||
    transfer.cancelled ||
    transfer.fromStoreId !== op.storeId ||
    transfer.toStoreId !== toStoreId
  ) {
    throw mismatch('transferId', 'not a Kiriman from this store to the one that asked');
  }
  const off = unaskedPart(
    JSON.parse(request.linesJson) as { itemId: string; qty: number }[],
    transfer.lines.map((line) => ({ itemId: line.itemId, qty: line.sent })),
  );
  if (off !== null) throw mismatch('lines', `${off.itemId} ${off.issue}`);
};

const stockRequestDeclinedRule: Rule = async (op, { db }) => {
  const request = await openRequest(db, op);
  if (request.fromStoreId !== op.storeId) throw mismatch('storeId', 'not the store asked');
  if (request.storeId !== payloadOf<{ toStoreId: string }>(op).toStoreId) {
    throw mismatch('toStoreId', 'not the store that asked');
  }
};

const stockRequestWithdrawnRule: Rule = async (op, { db }) => {
  const request = await openRequest(db, op);
  if (request.storeId !== op.storeId) throw mismatch('storeId', 'not the store that asked');
  if (request.fromStoreId !== payloadOf<{ fromStoreId: string }>(op).fromStoreId) {
    throw mismatch('fromStoreId', 'not the store asked');
  }
};

const field =
  (key: string) =>
  (payload: unknown): string | null => {
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : null;
  };

export const REQUEST_OPERATIONS: Readonly<Record<string, OperationDeclaration<InventoryDatabase>>> =
  {
    [INVENTORY_OP.stockRequested]: {
      schemaVersion: 1,
      payload: stockRequestedPayload,
      otherStore: field('fromStoreId'),
      reversal: 'Taken back by inventory.stock_request_withdrawn while it waits.',
      apply: stockRequestedApplier,
      rule: stockRequestedRule,
      permission: P.transfer,
      read: P.read,
      entityType: INVENTORY_STOCK_REQUEST_ENTITY,
    },
    [INVENTORY_OP.stockRequestAnswered]: {
      schemaVersion: 1,
      payload: stockRequestAnsweredPayload,
      otherStore: field('toStoreId'),
      reversal: 'Final: the Kiriman itself is cancelled while nothing has arrived.',
      apply: closedApplier('sent', (payload) => ({
        closeReason: null,
        transferId: payload['transferId'] as string,
      })),
      rule: stockRequestAnsweredRule,
      permission: P.transfer,
      read: P.read,
      entityType: INVENTORY_STOCK_REQUEST_ENTITY,
    },
    [INVENTORY_OP.stockRequestDeclined]: {
      schemaVersion: 1,
      payload: stockRequestDeclinedPayload,
      otherStore: field('toStoreId'),
      reversal: 'Final: the store asks again.',
      apply: closedApplier('declined', (payload) => ({
        closeReason: payload['reason'] as string,
        transferId: null,
      })),
      rule: stockRequestDeclinedRule,
      permission: P.transfer,
      read: P.read,
      entityType: INVENTORY_STOCK_REQUEST_ENTITY,
    },
    [INVENTORY_OP.stockRequestWithdrawn]: {
      schemaVersion: 1,
      payload: stockRequestWithdrawnPayload,
      otherStore: field('fromStoreId'),
      reversal: 'Final: the store asks again.',
      apply: closedApplier('withdrawn', () => ({ closeReason: null, transferId: null })),
      rule: stockRequestWithdrawnRule,
      permission: P.transfer,
      read: P.read,
      entityType: INVENTORY_STOCK_REQUEST_ENTITY,
    },
  };

// ── queries ────────────────────────────────────────────────────────────────────────────────────

type Qctx = QueryContext<InventoryDatabase>;

/** Closed requests stay on the list a week, so the store that asked sees what came of them. */
export const REQUEST_CLOSED_DAYS = 7;
const DAY = 86_400_000;

export interface StockRequestRow {
  readonly id: string;
  /** `out` when this store asked, `in` when it was asked. */
  readonly direction: 'out' | 'in';
  readonly storeId: string;
  readonly fromStoreId: string;
  readonly lineCount: number;
  readonly qty: number;
  /** How many of them the Kiriman that answered it took along; null when none did. */
  readonly sentQty: number | null;
  readonly note: string | null;
  readonly createdAt: number;
  readonly createdByName: string | null;
  readonly closedAs: RequestClosing | null;
  readonly closedAt: number | null;
  readonly closedByName: string | null;
  readonly closeReason: string | null;
  readonly transferId: string | null;
}

export interface StockRequestLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  /** This store's stock of it now. */
  readonly onHand: number;
  /** How many the Kiriman that answered it took along; null when none did. */
  readonly sentQty: number | null;
}

export interface StockRequestDetailRow extends StockRequestRow {
  readonly lines: readonly StockRequestLine[];
}

type RequestRecord = Awaited<ReturnType<typeof requestRecords>>[number];

function requestRecords(qctx: Qctx, now: number, requestId?: string) {
  let query = qctx.db
    .selectFrom('inventoryStockRequests')
    .selectAll()
    .select(waits)
    .where('tenantId', '=', qctx.tenantId)
    .where((eb) => eb.or([eb('storeId', '=', qctx.storeId), eb('fromStoreId', '=', qctx.storeId)]));
  query =
    requestId === undefined
      ? query.where((eb) =>
          eb.or([requestWaits(eb), eb('closedAt', '>=', now - REQUEST_CLOSED_DAYS * DAY)]),
        )
      : query.where('id', '=', requestId);
  return query.orderBy('createdAt', 'desc').orderBy('id', 'desc').execute();
}

function linesOf(record: RequestRecord): readonly { itemId: string; qty: number }[] {
  return JSON.parse(record.linesJson) as { itemId: string; qty: number }[];
}

/** What the Kiriman that answered each request took along, by part. */
async function sentParts(
  qctx: Qctx,
  records: readonly RequestRecord[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, number>>> {
  const answered = records.flatMap(({ id, transferId, waits: open }) =>
    transferId === null || Number(open) !== 0 ? [] : [{ id, transferId }],
  );
  const states = await loadTransferStates(
    qctx.db,
    qctx.tenantId,
    answered.map((one) => one.transferId),
  );
  return new Map(
    answered.flatMap(({ id, transferId }) => {
      const state = states.get(transferId);
      if (state === undefined) return [];
      return [[id, new Map(state.lines.map((line) => [line.itemId, line.sent]))] as const];
    }),
  );
}

async function requestRows(
  qctx: Qctx,
  records: readonly RequestRecord[],
  sentOf: Awaited<ReturnType<typeof sentParts>>,
) {
  const names = await userNames(
    qctx.db,
    records.flatMap((record) =>
      record.closedBy === null ? [record.createdBy] : [record.createdBy, record.closedBy],
    ),
  );
  return records.map((record): StockRequestRow => {
    const lines = linesOf(record);
    // Waiting again reads as never answered: the Kiriman it was sent is cancelled.
    const closed = Number(record.waits) === 0;
    const sent = sentOf.get(record.id);
    return {
      id: record.id,
      direction: record.storeId === qctx.storeId ? 'out' : 'in',
      storeId: record.storeId,
      fromStoreId: record.fromStoreId,
      lineCount: lines.length,
      qty: lines.reduce((sum, line) => sum + line.qty, 0),
      sentQty:
        sent === undefined
          ? null
          : lines.reduce((sum, line) => sum + (sent.get(line.itemId) ?? 0), 0),
      note: record.note,
      createdAt: Number(record.createdAt),
      createdByName: names.get(record.createdBy) ?? null,
      closedAs: closed ? (record.closedAs as RequestClosing) : null,
      closedAt: closed ? Number(record.closedAt) : null,
      closedByName:
        closed && record.closedBy !== null ? (names.get(record.closedBy) ?? null) : null,
      closeReason: closed ? record.closeReason : null,
      transferId: closed ? record.transferId : null,
    };
  });
}

export const listStockRequestsInput = z.object({ now: z.number().int() }).strict();

/** This store's requests, asked and asked of it: those waiting, then a week of closed ones. */
export interface RequestedPartRow {
  readonly itemId: string;
  /** Asked for on this store's requests still waiting. */
  readonly qty: number;
}

/**
 * What this store asked other stores for and still waits on, by part: Perlu dipesan says so beside
 * the part, and filling a request or an order from it leaves it out so nothing is asked twice.
 */
export async function requestedPartsHandler(
  _input: Record<string, never>,
  qctx: Qctx,
): Promise<QueryPage<RequestedPartRow>> {
  const waiting = await qctx.db
    .selectFrom('inventoryStockRequests')
    .select('linesJson')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where(requestWaits)
    .execute();
  const qty = new Map<string, number>();
  for (const row of waiting) {
    for (const line of JSON.parse(row.linesJson) as { itemId: string; qty: number }[]) {
      qty.set(line.itemId, (qty.get(line.itemId) ?? 0) + line.qty);
    }
  }
  return { rows: [...qty].map(([itemId, n]) => ({ itemId, qty: n })), nextCursor: null };
}

export const requestedPartsQuery = {
  name: 'requestedParts',
  permission: P.read,
  input: z.object({}).strict(),
  handler: requestedPartsHandler,
} as const;

export const listStockRequestsQuery = {
  name: 'listStockRequests',
  permission: P.read,
  input: listStockRequestsInput,
  handler: async (
    input: z.output<typeof listStockRequestsInput>,
    qctx: Qctx,
  ): Promise<QueryPage<StockRequestRow>> => {
    const records = await requestRecords(qctx, input.now);
    const rows = await requestRows(qctx, records, await sentParts(qctx, records));
    return { rows, nextCursor: null };
  },
} as const;

export const getStockRequestInput = z.object({ requestId: z.string().min(1) }).strict();

export const getStockRequestQuery = {
  name: 'getStockRequest',
  permission: P.read,
  input: getStockRequestInput,
  handler: async (
    input: z.output<typeof getStockRequestInput>,
    qctx: Qctx,
  ): Promise<QueryPage<StockRequestDetailRow>> => {
    const record = (await requestRecords(qctx, 0, input.requestId))[0];
    if (record === undefined) return { rows: [], nextCursor: null };
    const sentOf = await sentParts(qctx, [record]);
    const sent = sentOf.get(record.id);
    const [row] = await requestRows(qctx, [record], sentOf);
    const lines = linesOf(record);
    const parts = await partsHere(
      qctx,
      lines.map((line) => line.itemId),
    );
    return {
      rows: [
        {
          ...row!,
          lines: lines.map((line) => ({
            itemId: line.itemId,
            name: parts.get(line.itemId)?.name ?? '',
            qty: line.qty,
            onHand: parts.get(line.itemId)?.onHand ?? 0,
            sentQty: sent === undefined ? null : (sent.get(line.itemId) ?? 0),
          })),
        },
      ],
      nextCursor: null,
    };
  },
} as const;

// ── commands ───────────────────────────────────────────────────────────────────────────────────

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue });
}

export const requestStockInput = z
  .object({
    fromStoreId: z.string().min(1),
    note: zOptionalText(MAX_REQUEST_NOTE),
    lines: z
      .array(
        z
          .object({ itemId: z.string().min(1), qty: z.number().int().min(0).max(MAX_MOVEMENT_QTY) })
          .strict(),
      )
      .min(1)
      .max(MAX_TRANSFER_LINES),
  })
  .strict();

/** Ask another store for parts. */
export async function requestStockHandler(
  input: z.output<typeof requestStockInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ requestId: string }>> {
  if (input.fromStoreId === ctx.storeId) throw invalid('fromStoreId', 'the asking store');
  const lines = input.lines.filter((line) => line.qty > 0);
  if (lines.length === 0) throw invalid('lines', 'nothing to ask for');
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) {
    throw invalid('lines', 'a part twice');
  }
  const requestId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.stockRequested,
        entityType: INVENTORY_STOCK_REQUEST_ENTITY,
        entityId: requestId,
        payload: { fromStoreId: input.fromStoreId, note: input.note, lines },
      }),
    ],
    result: { requestId },
  };
}

/**
 * A request as this store sees it: asked of it (`in`) or by it (`out`). One already closed is refused
 * by its rule, on the device as on the server.
 */
export async function waitingRequest(
  ctx: CommandContext,
  requestId: string,
  direction: 'in' | 'out',
): Promise<StockRequestDetailRow> {
  const request = (await ctx.query(getStockRequestQuery, { requestId })).rows[0];
  if (request === undefined || request.direction !== direction) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: INVENTORY_STOCK_REQUEST_ENTITY,
      entityId: requestId,
    });
  }
  // Said here, before anything is recorded: the rule's own words are for a Kiriman already sent.
  if (request.closedAs !== null)
    throw refuse('requestClosed', { details: { entityId: requestId } });
  return request;
}

export const declineStockRequestInput = z
  .object({ requestId: z.string().min(1), reason: z.string().trim().min(1).max(MAX_REQUEST_NOTE) })
  .strict();

export async function declineStockRequestHandler(
  input: z.output<typeof declineStockRequestInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ requestId: string }>> {
  const request = await waitingRequest(ctx, input.requestId, 'in');
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.stockRequestDeclined,
        entityType: INVENTORY_STOCK_REQUEST_ENTITY,
        entityId: request.id,
        payload: { toStoreId: request.storeId, reason: input.reason },
      }),
    ],
    result: { requestId: request.id },
  };
}

export const withdrawStockRequestInput = z.object({ requestId: z.string().min(1) }).strict();

export async function withdrawStockRequestHandler(
  input: z.output<typeof withdrawStockRequestInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ requestId: string }>> {
  const request = await waitingRequest(ctx, input.requestId, 'out');
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.stockRequestWithdrawn,
        entityType: INVENTORY_STOCK_REQUEST_ENTITY,
        entityId: request.id,
        payload: { fromStoreId: request.fromStoreId },
      }),
    ],
    result: { requestId: request.id },
  };
}
