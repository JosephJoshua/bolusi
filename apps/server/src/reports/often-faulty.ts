// Parts and suppliers that fail far more often than usual (docs/product-scope.md, "Fewer repeat
// repairs"), counted over the whole business as Kembali garansi counts them: what the server
// flags in Perlu dicek (sync/often-faulty-conflicts.ts) and what an order form warns about.
import type { TenantDb } from '@bolusi/db-server';
import { recordedOption } from '@bolusi/modules/repair';

import { takenSuppliers } from '../stock/part-suppliers.js';
import { readDeadPieces, readSoldPieces } from './dead-pieces.js';
import { readClaims, readUsedPieces } from './returns.js';
import { DAY_MS } from './tables.js';

/** How far back faults count. */
export const FAULT_DAYS = 90;
/** Fewer faults than this say nothing yet. */
export const FAULTS_MIN = 3;
/** How many times the usual its faults must be. */
const TIMES_USUAL = 2;
/** The least the usual is taken to be, so a repair that hardly ever fails is not flagged on luck. */
const USUAL_FLOOR = 0.02;

/** One servisan's use of some parts. */
export interface FaultUse {
  readonly ticketId: string;
  /** What was used: a part, or whoever supplied it; null for a supplier nobody can name. */
  readonly source: string | null;
  readonly qty: number;
}

export interface Fault {
  readonly source: string | null;
  /** The repair types of the servisan it failed on. */
  readonly types: readonly string[];
}

/** How often `source` failed, when that is far more than usual; null when it is not. */
export function faultsOf(
  source: string,
  faults: readonly Fault[],
  uses: readonly FaultUse[],
  typesOf: ReadonlyMap<string, readonly string[]>,
): { readonly faulty: number; readonly used: number } | null {
  const faulty = faults.filter((fault) => fault.source === source).length;
  if (faulty < FAULTS_MIN) return null;
  const itsUses = uses.filter((use) => use.source === source);
  // What is usual: how often the same repairs failed where something else was used.
  const its = new Set(itsUses.map((use) => use.ticketId));
  const others = [...new Set(uses.map((use) => use.ticketId))].filter((id) => !its.has(id));
  const otherFaults = faults.filter((fault) => fault.source !== source);
  const rate = (type: string | null): number | null => {
    const has = (types: readonly string[]) => type === null || types.includes(type);
    const done = others.filter((id) => has(typesOf.get(id) ?? [])).length;
    return done === 0 ? null : otherFaults.filter((fault) => has(fault.types)).length / done;
  };
  const overall = rate(null) ?? 0;
  const rates = new Map<string, number>();
  const usualOf = (ticketId: string): number => {
    const known = (typesOf.get(ticketId) ?? []).map((type) => {
      const found = rates.get(type) ?? rate(type) ?? overall;
      rates.set(type, found);
      return found;
    });
    return Math.max(USUAL_FLOOR, ...(known.length === 0 ? [overall] : known));
  };
  const expected = itsUses.reduce((sum, use) => sum + use.qty * usualOf(use.ticketId), 0);
  const used = itsUses.reduce((sum, use) => sum + use.qty, 0);
  // Exactly twice counts, whatever the fractions added up to.
  return faulty + 1e-9 >= TIMES_USUAL * expected ? { faulty, used } : null;
}

/** A part or a supplier that failed far more often than usual over the last {@link FAULT_DAYS}. */
export interface OftenFaulty {
  readonly kind: 'item' | 'supplier';
  readonly id: string;
  readonly faulty: number;
  readonly used: number;
}

/** The repair types of each servisan; a claim's are its earlier servisan's. */
async function repairTypesOf(
  db: TenantDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('repairTickets as t')
    .leftJoin('repairTickets as first', 'first.id', 't.claimOfTicketId')
    .select(['t.id', 't.repairTypesJson', 'first.repairTypesJson as firstTypesJson'])
    .where('t.id', 'in', [...ids])
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      (JSON.parse(row.firstTypesJson ?? row.repairTypesJson) as unknown[]).map(
        (one) => recordedOption(one).item,
      ),
    ]),
  );
}

/** One piece that failed: by its claim, or dead before it served. */
interface FailedPiece {
  /** The claim, or the movement that put it into Rusak. */
  readonly key: string;
  readonly item: string;
  readonly supplier: string | null;
  readonly types: readonly string[];
}

/** The items these suppliers ever delivered. */
async function deliveredBy(db: TenantDb, supplierIds: readonly string[]): Promise<string[]> {
  if (supplierIds.length === 0) return [];
  const rows = await db
    .selectFrom('purchasingReceiptLines as l')
    .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
    .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
    .select('l.itemId')
    .distinct()
    .where('o.supplierId', 'in', [...supplierIds])
    .execute();
  return rows.map((row) => row.itemId);
}

/**
 * The parts and suppliers failing far more than usual as of `nowMs`, over every store: pieces a
 * claim blamed, and pieces dead before they served, against those servisan used, those sold and the
 * dead ones themselves. With `about` (a claim, or a movement into Rusak), only that piece's part
 * and its supplier. What was used is read only once something failed often enough, so most checks
 * cost two short reads.
 */
export async function readOftenFaulty(
  db: TenantDb,
  nowMs: number,
  about?: string,
): Promise<readonly OftenFaulty[]> {
  const stores = (await db.selectFrom('stores').select('id').execute()).map((store) => store.id);
  const everywhere = new Set(stores);
  const period = { fromMs: nowMs - FAULT_DAYS * DAY_MS, beforeMs: nowMs + 1 };
  const claims = await readClaims(db, stores, everywhere, period);
  const dead = await readDeadPieces(db, everywhere, period);
  const deadFrom = await takenSuppliers(db, [...new Set(dead.map((one) => one.itemId))]);
  const deadTypes = await repairTypesOf(db, [
    ...new Set(dead.flatMap((one) => one.ticketId ?? [])),
  ]);
  const failed: FailedPiece[] = [
    ...claims.flatMap(({ ticket, part, types }) =>
      part === null
        ? []
        : [
            {
              key: ticket.id,
              item: part.itemId,
              supplier: part.supplierId,
              types: [...types.keys()],
            },
          ],
    ),
    ...dead.flatMap((one) =>
      Array.from({ length: one.qty }, () => ({
        key: one.movementId,
        item: one.itemId,
        supplier: one.takeId === null ? null : (deadFrom.get(one.takeId) ?? null),
        types: one.ticketId === null ? [] : (deadTypes.get(one.ticketId) ?? []),
      })),
    ),
  ];
  const its = failed.find((one) => one.key === about);
  const asked = (['item', 'supplier'] as const).flatMap((kind) => {
    const counts = new Map<string, number>();
    for (const one of failed) {
      const id = one[kind];
      if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts]
      .filter(([, count]) => count >= FAULTS_MIN)
      .filter(([id]) => about === undefined || its?.[kind] === id)
      .map(([id]) => ({ kind, id }));
  });
  if (asked.length === 0) return [];

  const idsOf = (kind: OftenFaulty['kind']) =>
    asked.filter((one) => one.kind === kind).map((one) => one.id);
  const fitted = await readUsedPieces(db, everywhere, period);
  const sold = await readSoldPieces(db, everywhere, period, [
    ...new Set([...idsOf('item'), ...(await deliveredBy(db, idsOf('supplier')))]),
  ]);
  const pieces = [
    ...fitted,
    // Tried and thrown out, a dead piece is one of those used: the take was undone when it went to
    // Rusak. Off the shelf or a sale it stands alone, under no repair.
    ...dead.map((one) => ({ ...one, ticketId: one.ticketId ?? one.movementId })),
    ...sold.map((one) => ({ ...one, ticketId: one.takeId })),
  ];
  const typesOf = await repairTypesOf(db, [...new Set(fitted.map((piece) => piece.ticketId))]);
  const suppliers =
    idsOf('supplier').length > 0
      ? await takenSuppliers(db, [...new Set(pieces.map((piece) => piece.itemId))])
      : new Map<string, string | null>();
  const uses = {
    item: pieces.map((piece) => ({ ...piece, source: piece.itemId })),
    supplier: pieces.map((piece) => ({
      ...piece,
      source: piece.takeId === null ? null : (suppliers.get(piece.takeId) ?? null),
    })),
  } as const;
  return asked.flatMap(({ kind, id }) => {
    const faults = failed.map((one) => ({ source: one[kind], types: one.types }));
    const found = faultsOf(id, faults, uses[kind], typesOf);
    return found === null ? [] : [{ kind, id, ...found }];
  });
}
