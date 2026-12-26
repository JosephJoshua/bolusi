// Kiriman flagged for the owner (server sync/inventory-conflicts.ts): parts its sender wrote off as
// lost on the way, arrivals voided at the receiving store, and broken parts another store sent
// back or charged to this one. Each moves stock on one person's word, so the owner looks at it in
// Perlu dicek and marks it checked. Shared by the phone and the PC.
import { z } from 'zod';

import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type QueryContext,
  type QueryPage,
  type platformModule,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { userNames } from '../../shared/user-names.js';
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  type RusakCause,
} from '../constants.js';
import type { InventoryModule } from '../manifest.js';
import { causeOf } from '../queries.js';
import type { InventoryDatabase } from '../schema.js';

/** Whether a settlement writes any part off as lost on the way. */
export function settlesLost(op: Pick<SignedOperation, 'type' | 'payload'>): boolean {
  if (op.type !== INVENTORY_OP.transferSettled) return false;
  const lines = (op.payload as { readonly lines?: readonly { readonly outcome?: unknown }[] })
    .lines;
  return Array.isArray(lines) && lines.some((line) => line.outcome === 'lost');
}

/**
 * Whether an arrival puts another store's broken parts into this one's Rusak: sent back to a Gudang,
 * so what the store owes falls with them, or arrived broken and charged to this store by the sending
 * owner (`settlementId`, which only the server writes). The first is read from the transfer, not the
 * arrival's own word.
 */
export async function arrivesIntoRusak(
  db: Pick<Kysely<InventoryDatabase>, 'selectFrom'>,
  op: Pick<SignedOperation, 'type' | 'payload' | 'tenantId'>,
): Promise<boolean> {
  if (op.type !== INVENTORY_OP.transferReceived) return false;
  const { transferId, settlementId } = op.payload as {
    readonly transferId: string;
    readonly settlementId?: string;
  };
  if (settlementId !== undefined) return true;
  const sent = await db
    .selectFrom('inventoryTransfers')
    .select('place')
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', transferId)
    .executeTakeFirst();
  return sent?.place === 'rusak';
}

/** A flagged Kiriman record, as Perlu dicek names it. */
export interface FlaggedTransferRecord {
  /** The settlement's or the arrival's id: what the flag is on. */
  readonly id: string;
  readonly kind: 'lost' | 'arrivalVoided' | 'rusakBack' | 'rusakCharged';
  readonly transferId: string;
  readonly transferNumber: string;
  /** The parts written off, or the parts the arrival counted in. */
  readonly lines: readonly { readonly name: string; readonly qty: number }[];
  readonly reason: string | null;
  /** Who wrote them off, voided the arrival or counted it in, and when. */
  readonly userName: string | null;
  readonly at: number;
  /** For a voided arrival: who had counted it in, and when. */
  readonly arrivedByName: string | null;
  readonly arrivedAt: number | null;
  /** Broken pieces that came into this store's Rusak: their moves, and why they broke if said. */
  readonly rusak: {
    readonly movementIds: readonly string[];
    readonly cause: RusakCause | null;
  } | null;
}

export const flaggedTransferRecordsInput = z
  .object({ ids: z.array(z.string().min(1)).max(CONFLICTS_PAGE_MAX) })
  .strict();

/** The lost write-offs, voided arrivals and broken parts sent back named, of transfers this store sent or was sent. */
export async function flaggedTransferRecordsHandler(
  input: z.output<typeof flaggedTransferRecordsInput>,
  qctx: QueryContext<InventoryDatabase>,
): Promise<QueryPage<FlaggedTransferRecord>> {
  if (input.ids.length === 0) return { rows: [], nextCursor: null };
  const db = qctx.db;
  const settlements = await db
    .selectFrom('inventoryTransferSettlements as s')
    .innerJoin('inventoryTransfers as t', 't.id', 's.transferId')
    .select(['s.id', 's.transferId', 't.transferNumber', 's.reason', 's.userId', 's.at'])
    .where('s.tenantId', '=', qctx.tenantId)
    .where('s.id', 'in', input.ids)
    .where((eb) =>
      eb.or([eb('t.storeId', '=', qctx.storeId), eb('t.toStoreId', '=', qctx.storeId)]),
    )
    .execute();
  const arrivals = await db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .select([
      'a.id',
      'a.transferId',
      't.transferNumber',
      't.place',
      'a.note',
      'a.settlementId',
      'a.voidReason',
      'a.voidedBy',
      'a.voidedAt',
      'a.userId',
      'a.at',
    ])
    .where('a.tenantId', '=', qctx.tenantId)
    .where('a.id', 'in', input.ids)
    .where((eb) =>
      eb.or([
        eb('a.voidedAt', 'is not', null),
        eb('t.place', '=', 'rusak'),
        eb('a.settlementId', 'is not', null),
      ]),
    )
    .where((eb) =>
      eb.or([eb('t.storeId', '=', qctx.storeId), eb('t.toStoreId', '=', qctx.storeId)]),
    )
    .execute();
  const lost =
    settlements.length === 0
      ? []
      : await db
          .selectFrom('inventoryTransferSettlementLines as l')
          .innerJoin('inventoryTransferLines as tl', (join) =>
            join.onRef('tl.transferId', '=', 'l.transferId').onRef('tl.itemId', '=', 'l.itemId'),
          )
          .select(['l.settlementId', 'tl.itemName', 'l.qty'])
          .where('l.tenantId', '=', qctx.tenantId)
          .where(
            'l.settlementId',
            'in',
            settlements.map((row) => row.id),
          )
          .where('l.outcome', '=', 'lost')
          .orderBy('l.position')
          .execute();
  const arrived =
    arrivals.length === 0
      ? []
      : await db
          .selectFrom('inventoryTransferArrivalLines as l')
          .innerJoin('inventoryTransferLines as tl', (join) =>
            join.onRef('tl.transferId', '=', 'l.transferId').onRef('tl.itemId', '=', 'l.itemId'),
          )
          .select(['l.arrivalId', 'tl.itemName', 'l.qty'])
          .where('l.tenantId', '=', qctx.tenantId)
          .where(
            'l.arrivalId',
            'in',
            arrivals.map((row) => row.id),
          )
          .orderBy('l.position')
          .execute();
  // The server counts in what a decision charged: who decided, and why, is on the decision.
  const decidedIds = arrivals.flatMap((row) => row.settlementId ?? []);
  const decided = new Map(
    decidedIds.length === 0
      ? []
      : (
          await db
            .selectFrom('inventoryTransferSettlements')
            .select(['id', 'reason', 'userId', 'at'])
            .where('tenantId', '=', qctx.tenantId)
            .where('id', 'in', decidedIds)
            .execute()
        ).map((row) => [row.id, row] as const),
  );
  const intoRusak =
    arrivals.length === 0
      ? []
      : await db
          .selectFrom('inventoryMovements')
          .select(['id', 'useId', 'rusakCause'])
          .where('tenantId', '=', qctx.tenantId)
          .where('storeId', '=', qctx.storeId)
          .where('kind', '=', 'received')
          .where('place', '=', 'rusak')
          .where(
            'useId',
            'in',
            arrivals.map((row) => row.id),
          )
          .orderBy('id')
          .execute();
  const rusakOf = (arrivalId: string): FlaggedTransferRecord['rusak'] => {
    const moves = intoRusak.filter((row) => row.useId === arrivalId);
    if (moves.length === 0) return null;
    const [cause = null, ...others] = new Set(moves.map((row) => causeOf(row.rusakCause)));
    return {
      movementIds: moves.map((row) => row.id),
      cause: others.length === 0 ? cause : null,
    };
  };
  const names = await userNames(db, [
    ...[...decided.values()].map((row) => row.userId),
    ...settlements.map((row) => row.userId),
    ...arrivals.flatMap((row) => [row.userId, ...(row.voidedBy === null ? [] : [row.voidedBy])]),
  ]);
  const rows: FlaggedTransferRecord[] = [
    ...settlements.map((row) => ({
      id: row.id,
      kind: 'lost' as const,
      transferId: row.transferId,
      transferNumber: row.transferNumber,
      lines: lost
        .filter((line) => line.settlementId === row.id)
        .map((line) => ({ name: line.itemName, qty: Number(line.qty) })),
      reason: row.reason,
      userName: names.get(row.userId) ?? null,
      at: Number(row.at),
      arrivedByName: null,
      arrivedAt: null,
      rusak: null,
    })),
    ...arrivals.map((row) => {
      const record = {
        id: row.id,
        transferId: row.transferId,
        transferNumber: row.transferNumber,
        lines: arrived
          .filter((line) => line.arrivalId === row.id)
          .map((line) => ({ name: line.itemName, qty: Number(line.qty) })),
      };
      const receivedBy = names.get(row.userId) ?? null;
      const decision = decided.get(row.settlementId ?? '');
      if (decision !== undefined) {
        return {
          ...record,
          kind: 'rusakCharged' as const,
          reason: decision.reason,
          userName: names.get(decision.userId) ?? null,
          at: Number(decision.at),
          arrivedByName: null,
          arrivedAt: null,
          rusak: rusakOf(row.id),
        };
      }
      return row.voidedAt === null
        ? {
            ...record,
            kind: 'rusakBack' as const,
            reason: row.note,
            userName: receivedBy,
            at: Number(row.at),
            arrivedByName: null,
            arrivedAt: null,
            rusak: rusakOf(row.id),
          }
        : {
            ...record,
            kind: 'arrivalVoided' as const,
            reason: row.voidReason,
            userName: row.voidedBy === null ? null : (names.get(row.voidedBy) ?? null),
            at: Number(row.voidedAt),
            arrivedByName: receivedBy,
            arrivedAt: Number(row.at),
            rusak: null,
          };
    }),
  ];
  return { rows, nextCursor: null };
}

export const flaggedTransferRecordsQuery = {
  name: 'flaggedTransferRecords',
  permission: INVENTORY_PERMISSION.read,
  input: flaggedTransferRecordsInput,
  handler: flaggedTransferRecordsHandler,
} as const;

export interface FlaggedTransfer {
  readonly conflictId: string;
  /** Other flags on the same record (a broken arrival, then voided), checked with it. */
  readonly otherConflictIds: readonly string[];
  readonly record: FlaggedTransferRecord;
}

/**
 * The flagged Kiriman records still to be checked that this person may check, by kind. Null for
 * someone who cannot check them: their Perlu dicek leaves them out.
 */
export async function readFlaggedTransfers(
  inventory: ModulePort<InventoryModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<{
  readonly lost: readonly FlaggedTransfer[];
  readonly arrivalVoided: readonly FlaggedTransfer[];
  readonly rusakBack: readonly FlaggedTransfer[];
} | null> {
  if (
    inventory === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !inventory.hasPermission(INVENTORY_PERMISSION.read)
  ) {
    return null;
  }
  const flaggedOf = async (conflictKey: string) =>
    (
      await conflicts.query('listConflicts', {
        conflictKey,
        status: 'surfaced',
        limit: CONFLICTS_PAGE_MAX,
      })
    ).rows.filter((row) => mayCheckConflict(row, conflicts));
  const flagged = [
    ...(await flaggedOf(INVENTORY_CONFLICT_KEY.transferLost)),
    ...(await flaggedOf(INVENTORY_CONFLICT_KEY.transferArrivalVoided)),
    ...(await flaggedOf(INVENTORY_CONFLICT_KEY.rusakSentBack)),
  ];
  if (flagged.length === 0) return { lost: [], arrivalVoided: [], rusakBack: [] };
  const byRecord = new Map<string, string[]>();
  for (const row of flagged) {
    byRecord.set(row.entityId, [...(byRecord.get(row.entityId) ?? []), row.id]);
  }
  const records = (
    await inventory.query('flaggedTransferRecords', {
      ids: [...byRecord.keys()].slice(0, CONFLICTS_PAGE_MAX),
    })
  ).rows;
  const found = records.flatMap((record) => {
    const [conflictId, ...otherConflictIds] = byRecord.get(record.id) ?? [];
    return conflictId === undefined ? [] : [{ conflictId, otherConflictIds, record }];
  });
  return {
    lost: found.filter((one) => one.record.kind === 'lost'),
    arrivalVoided: found.filter((one) => one.record.kind === 'arrivalVoided'),
    rusakBack: found.filter(
      ({ record: { kind } }) => kind === 'rusakBack' || kind === 'rusakCharged',
    ),
  };
}
