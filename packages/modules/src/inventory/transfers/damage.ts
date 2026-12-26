// Pieces of a Kiriman that arrive broken (owner decision 2026-12-25). The receiving store reports
// them with a photo instead of counting them in, so they enter nobody's stock yet, and the sending
// store's owner decides each time who pays:
//
// - the sending store: they come into its Rusak, at its own cost, and the receiver owes nothing;
// - the receiving store: they are counted in there, into its Rusak, at what it pays for the Kiriman.
//
// The decision is a settlement of the Kiriman (`damaged`, `charged`) and moves no stock itself: the
// server writes that (`brokenPiecesFollowUp`), since the receiver's stock is not the sender's to
// change and the owner may be deciding away from both stores.
import { z } from 'zod';

import {
  isUnheard,
  type CommandContext,
  type CommandHandlerResult,
  type OperationDeclaration,
  type OpRule,
  type ProjectionApplier,
} from '@bolusi/core';
import { zMediaRef, zUuidV7, type MediaRef, type SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { canonicalJson } from '../../shared/canonical-json.js';
import { zOptionalPayloadText, zOptionalText } from '../../shared/optional-text.js';
import type { SystemFollowUp } from '../../system-writes.js';
import type { OpDraft } from '../commands.js';
import {
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  INVENTORY_TRANSFER_ARRIVAL_ENTITY,
  INVENTORY_TRANSFER_DAMAGE_ENTITY,
  INVENTORY_TRANSFER_SETTLEMENT_ENTITY,
  MAX_MOVEMENT_QTY,
  MAX_TRANSFER_LINES,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import { loadTransferState, reportProgress, stillToCome } from './state.js';

type Db = Kysely<InventoryDatabase>;

const { refuse } = INVENTORY_REFUSALS;

const MAX_DAMAGE_NOTE = 500;

const zLine = z
  .object({ itemId: zUuidV7, qty: z.number().int().min(1).max(MAX_MOVEMENT_QTY) })
  .strict();

export const transferDamageReportedPayload = z
  .object({
    transferId: zUuidV7,
    /** The sending store, whose owner decides who pays. */
    fromStoreId: zUuidV7,
    note: zOptionalPayloadText(MAX_DAMAGE_NOTE),
    photo: zMediaRef,
    lines: z
      .array(zLine)
      .min(1)
      .max(MAX_TRANSFER_LINES)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'a part twice',
      }),
  })
  .strict();

export const transferDamageWithdrawnPayload = z
  .object({ transferId: zUuidV7, fromStoreId: zUuidV7 })
  .strict();

// ── rules ──────────────────────────────────────────────────────────────────────────────────────

/** Reported by the receiving store, for pieces sent and not counted in or reported yet. */
export const transferDamageReportedRule: OpRule<InventoryDatabase> = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('inventoryTransferDamages')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'damageId', issue: 'already exists' },
    });
  }
  const payload = op.payload as unknown as z.infer<typeof transferDamageReportedPayload>;
  const state = await loadTransferState(db, op.tenantId, payload.transferId);
  if (state === undefined || state.toStoreId !== op.storeId) {
    throw refuse('transferNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: 'inventory_transfer', entityId: payload.transferId },
    });
  }
  // Broken parts sent back to a Gudang are broken already: they are counted in as they are.
  if (state.fromStoreId !== payload.fromStoreId || state.place === 'rusak') {
    throw refuse('transferMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'transferId', issue: 'not a transfer of whole parts from that store' },
    });
  }
  if (state.cancelled && !(await isUnheard(ctx, [state.id]))) {
    throw refuse('transferCancelled', { details: { entityId: state.id } });
  }
  // Reported on a phone that had not heard of a cancel, it stands as an arrival does: the pieces are
  // here, the sending owner says who pays, and settles what the cancel put back as arrived.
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

/** Taken back by the store that reported it, while the sending owner has decided none of it. */
export const transferDamageWithdrawnRule: OpRule<InventoryDatabase> = async (op, { db }) => {
  const payload = op.payload as unknown as z.infer<typeof transferDamageWithdrawnPayload>;
  const report = await db
    .selectFrom('inventoryTransferDamages')
    .select(['transferId', 'withdrawnAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  const state =
    report === undefined ? undefined : await loadTransferState(db, op.tenantId, report.transferId);
  if (
    report === undefined ||
    state === undefined ||
    report.transferId !== payload.transferId ||
    state.fromStoreId !== payload.fromStoreId
  ) {
    throw refuse('transferNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY, entityId: op.entityId },
    });
  }
  const standing = await db
    .selectFrom('inventoryTransferDamageLines as l')
    .innerJoin('inventoryTransferDamages as d', 'd.id', 'l.damageId')
    .select(['d.id', 'd.at', 'l.itemId', 'l.qty'])
    .where('l.tenantId', '=', op.tenantId)
    .where('l.transferId', '=', state.id)
    .where('d.withdrawnAt', 'is', null)
    .execute();
  const reports = new Map<string, { id: string; at: number; lines: z.infer<typeof zLine>[] }>();
  for (const { id, at, itemId, qty } of standing) {
    const one = reports.get(id) ?? { id, at: Number(at), lines: [] };
    one.lines.push({ itemId, qty: Number(qty) });
    reports.set(id, one);
  }
  if (reportProgress([...reports.values()], state.lines).get(op.entityId)?.open !== true) {
    throw refuse('damageDecided', {
      details: { entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY, entityId: op.entityId },
    });
  }
};

/**
 * The server counting in what a decision made this store pay for: exactly the settlement's
 * `charged` lines, once. Nobody else writes an arrival that names a settlement.
 */
export async function requireCharged(
  db: Pick<Db, 'selectFrom'>,
  op: Pick<SignedOperation, 'tenantId'>,
  arrival: {
    readonly transferId: string;
    readonly settlementId: string;
    readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
  },
  bySystem: boolean,
): Promise<void> {
  const charged = await chargedLines(db, op.tenantId, arrival.settlementId);
  const already = await arrivalOf(db, op.tenantId, arrival.settlementId);
  const same =
    charged?.transferId === arrival.transferId &&
    charged.lines.length === arrival.lines.length &&
    charged.lines.every((line) =>
      arrival.lines.some((one) => one.itemId === line.itemId && one.qty === line.qty),
    );
  if (!bySystem || !same || already !== undefined) {
    throw refuse('transferMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'settlementId', issue: 'not as the decision says' },
    });
  }
}

// ── operations ─────────────────────────────────────────────────────────────────────────────────

const reportedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const payload = op.payload as unknown as z.infer<typeof transferDamageReportedPayload>;
  await db
    .insertInto('inventoryTransferDamages')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      transferId: payload.transferId,
      note: payload.note,
      photo: canonicalJson(payload.photo),
      userId: op.userId,
      at: op.timestamp,
      withdrawnBy: null,
      withdrawnAt: null,
    })
    .execute();
  await db
    .insertInto('inventoryTransferDamageLines')
    .values(
      payload.lines.map((line, position) => ({
        damageId: op.entityId,
        position,
        tenantId: op.tenantId,
        transferId: payload.transferId,
        itemId: line.itemId,
        qty: line.qty,
      })),
    )
    .execute();
};

const withdrawnApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  await db
    .updateTable('inventoryTransferDamages')
    .set({ withdrawnBy: op.userId, withdrawnAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

const fromStore = (payload: unknown): string | null => {
  const { fromStoreId } = payload as { readonly fromStoreId?: unknown };
  return typeof fromStoreId === 'string' ? fromStoreId : null;
};

export const TRANSFER_DAMAGE_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<InventoryDatabase>>
> = {
  [INVENTORY_OP.transferDamageReported]: {
    schemaVersion: 1,
    payload: transferDamageReportedPayload,
    otherStore: fromStore,
    reversal: "Withdrawn by inventory.transfer_damage_withdrawn until the sender's owner decides.",
    apply: reportedApplier,
    rule: transferDamageReportedRule,
    permission: INVENTORY_PERMISSION.receive,
    read: INVENTORY_PERMISSION.read,
    entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY,
  },
  [INVENTORY_OP.transferDamageWithdrawn]: {
    schemaVersion: 1,
    payload: transferDamageWithdrawnPayload,
    otherStore: fromStore,
    reversal: 'Reported again with inventory.transfer_damage_reported.',
    apply: withdrawnApplier,
    rule: transferDamageWithdrawnRule,
    permission: INVENTORY_PERMISSION.receive,
    read: INVENTORY_PERMISSION.read,
    entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY,
  },
};

// ── commands ───────────────────────────────────────────────────────────────────────────────────

/** Pieces that came in broken, as a receive reports them beside what it counts in. */
export const zBrokenPieces = z
  .object({
    lines: z
      .array(
        z
          .object({ itemId: z.string().min(1), qty: z.number().int().min(1).max(MAX_MOVEMENT_QTY) })
          .strict(),
      )
      .min(1)
      .max(MAX_TRANSFER_LINES),
    photo: zMediaRef,
    note: zOptionalText(MAX_DAMAGE_NOTE),
  })
  .strict();

export function damageReportedOp(
  ctx: CommandContext,
  transfer: { readonly id: string; readonly fromStoreId: string },
  broken: z.output<typeof zBrokenPieces>,
): OpDraft {
  return ctx.op({
    type: INVENTORY_OP.transferDamageReported,
    entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY,
    entityId: ctx.newId(),
    payload: {
      transferId: transfer.id,
      fromStoreId: transfer.fromStoreId,
      note: broken.note,
      photo: broken.photo,
      lines: broken.lines,
    },
  });
}

export const withdrawTransferDamageInput = z
  .object({
    transferId: z.string().min(1),
    fromStoreId: z.string().min(1),
    damageId: z.string().min(1),
  })
  .strict();

/** Take a report back: its pieces are awaited again, to be counted in or reported anew. */
export function withdrawTransferDamageHandler(
  input: z.output<typeof withdrawTransferDamageInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ damageId: string }>> {
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.transferDamageWithdrawn,
        entityType: INVENTORY_TRANSFER_DAMAGE_ENTITY,
        entityId: input.damageId,
        payload: { transferId: input.transferId, fromStoreId: input.fromStoreId },
      }),
    ],
    result: { damageId: input.damageId },
  });
}

/** Who pays for pieces that arrived broken. */
export const BROKEN_PAYERS = ['sender', 'receiver'] as const;
export type BrokenPayer = (typeof BROKEN_PAYERS)[number];

export const decideBrokenInput = z
  .object({
    transferId: z.string().min(1),
    toStoreId: z.string().min(1),
    note: zOptionalText(MAX_DAMAGE_NOTE),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            qty: z.number().int().min(1).max(MAX_MOVEMENT_QTY),
            payer: z.enum(BROKEN_PAYERS),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_TRANSFER_LINES),
  })
  .strict();

/** The sending store's owner says, part by part, who pays for the pieces reported broken. */
export function decideBrokenHandler(
  input: z.output<typeof decideBrokenInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ settlementId: string }>> {
  const settlementId = ctx.newId();
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.transferSettled,
        entityType: INVENTORY_TRANSFER_SETTLEMENT_ENTITY,
        entityId: settlementId,
        payload: {
          transferId: input.transferId,
          toStoreId: input.toStoreId,
          reason: input.note,
          lines: input.lines.map(({ itemId, qty, payer }) => ({
            itemId,
            qty,
            outcome: payer === 'sender' ? 'damaged' : 'charged',
          })),
        },
      }),
    ],
    result: { settlementId },
  });
}

// ── what the server writes ─────────────────────────────────────────────────────────────────────

/** The settlement's lines the receiving store pays for, and between which stores. */
async function chargedLines(db: Pick<Db, 'selectFrom'>, tenantId: string, settlementId: string) {
  return settledLines(db, tenantId, settlementId, 'charged');
}

async function settledLines(
  db: Pick<Db, 'selectFrom'>,
  tenantId: string,
  settlementId: string,
  outcome: 'charged' | 'damaged',
) {
  const rows = await db
    .selectFrom('inventoryTransferSettlementLines as l')
    .innerJoin('inventoryTransfers as t', 't.id', 'l.transferId')
    .select(['l.transferId', 'l.itemId', 'l.qty', 't.storeId', 't.toStoreId', 't.transferNumber'])
    .where('l.tenantId', '=', tenantId)
    .where('l.settlementId', '=', settlementId)
    .where('l.outcome', '=', outcome)
    .orderBy('l.position')
    .execute();
  const [first] = rows;
  return first === undefined
    ? undefined
    : {
        transferId: first.transferId,
        fromStoreId: first.storeId,
        toStoreId: first.toStoreId,
        label: first.transferNumber,
        lines: rows.map((row) => ({ itemId: row.itemId, qty: Number(row.qty) })),
      };
}

function arrivalOf(db: Pick<Db, 'selectFrom'>, tenantId: string, settlementId: string) {
  return db
    .selectFrom('inventoryTransferArrivals')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('settlementId', '=', settlementId)
    .executeTakeFirst();
}

/**
 * The stock a decision on broken pieces moves: into the sender's Rusak for what it bears, and for
 * what the receiver pays an arrival there with each part into its Rusak, which the pricing that
 * follows gives the Kiriman's own price. Each is written once.
 */
export const brokenPiecesFollowUp: SystemFollowUp = {
  name: 'broken-pieces',
  subjectsOf(_db, op) {
    if (op.storeId === null) return Promise.resolve([]);
    const { storeId, entityId } = op;
    if (op.type === INVENTORY_OP.transferSettled) {
      const { toStoreId, lines } = op.payload as {
        readonly toStoreId: string;
        readonly lines: readonly { readonly itemId: string; readonly outcome: string }[];
      };
      return Promise.resolve([
        ...lines
          .filter((line) => line.outcome === 'damaged')
          .map((line) => ({ storeId, subject: `damaged:${entityId}:${line.itemId}` })),
        ...(lines.some((line) => line.outcome === 'charged')
          ? [{ storeId: toStoreId, subject: `charged:${entityId}` }]
          : []),
      ]);
    }
    if (op.type === INVENTORY_OP.transferReceived) {
      const { settlementId, lines } = op.payload as {
        readonly settlementId?: string;
        readonly lines: readonly { readonly itemId: string }[];
      };
      if (settlementId === undefined) return Promise.resolve([]);
      return Promise.resolve(
        lines.map((line) => ({ storeId, subject: `arrived:${settlementId}:${line.itemId}` })),
      );
    }
    return Promise.resolve([]);
  },
  async write(read, { tenantId }, subject) {
    const db = read as unknown as Db;
    const [kind, settlementId = '', itemId = ''] = subject.split(':');
    const settled = await settledLines(
      db,
      tenantId,
      settlementId,
      kind === 'damaged' ? 'damaged' : 'charged',
    );
    if (settled === undefined) return null;
    const arrival = kind === 'damaged' ? undefined : await arrivalOf(db, tenantId, settlementId);
    if (kind === 'charged') {
      return arrival !== undefined
        ? null
        : {
            type: INVENTORY_OP.transferReceived,
            entityType: INVENTORY_TRANSFER_ARRIVAL_ENTITY,
            entityId: null,
            schemaVersion: 2,
            payload: {
              transferId: settled.transferId,
              fromStoreId: settled.fromStoreId,
              note: null,
              settlementId,
              lines: settled.lines,
            },
          };
    }
    const line = settled.lines.find((one) => one.itemId === itemId);
    const source =
      kind === 'damaged'
        ? { kind: 'transfer_settlement', id: settlementId }
        : arrival === undefined
          ? null
          : { kind: 'transfer_arrival', id: arrival.id };
    if (line === undefined || source === null) return null;
    const moved = await db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', tenantId)
      .where('useId', '=', source.id)
      .where('itemId', '=', itemId)
      .where('kind', '=', 'received')
      .executeTakeFirst();
    return moved !== undefined
      ? null
      : {
          type: INVENTORY_OP.stockReceived,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: null,
          schemaVersion: 1,
          payload: {
            itemId,
            qty: line.qty,
            source: { ...source, label: settled.label },
            place: 'rusak',
          },
        };
  },
};

/** A stored photo ref; null when it no longer reads as one. */
export function damagePhoto(json: string): MediaRef | null {
  const parsed = zMediaRef.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
}
