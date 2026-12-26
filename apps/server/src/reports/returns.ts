// Laporan › Kembali garansi (docs/product-scope.md, "Fewer repeat repairs"): the warranty claims
// that came in over the days and why, beside the work done in the same days, by repair type, part,
// supplier and technician. Every table and every list of records is counted from `readReturns`, so
// a figure and the records behind it cannot differ.
// - A claim counts by the day it came in, and under its earlier servisan's repair types. One given
//   back as Tidak bisa diperbaiki counts too, with no reason: nobody was asked for one. A cancelled
//   one does not: the customer took the phone back, or it was opened by mistake.
// - Only a failed part or poor work counts against anyone ("blamed").
// - Parts and suppliers need `inventory.read`, what a claim's parts cost needs `inventory.read_cost`,
//   and technicians are an owner's to see.
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION, PART_USE_KINDS } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import {
  BLAMING_REASONS,
  CLAIM_REASONS,
  REPAIR_PERMISSION,
  claimReasonOf,
  finishersOf,
  keptCustomerSql,
  recordedOption,
  sameModelAnySpelling,
  type ClaimReason,
} from '@bolusi/modules/repair';
import type { ReportColumn, ReportOpen, ReportTable, ReportTerm } from '@bolusi/schemas';
import { sql } from 'kysely';

import { costedMovements } from '../ai/profit.js';
import { takenSuppliers } from '../stock/part-suppliers.js';
import { readDeadPieces } from './dead-pieces.js';
import { itemNames } from './stock.js';
import {
  DAY_MS,
  permille,
  tableOf,
  type Counted,
  type Period,
  type ReportScope,
} from './tables.js';

/** The same phone back within this long of its pickup may be a claim nobody made. */
export const REPEAT_WITHIN_MS = 30 * DAY_MS;

/** Pieces and faults no one supplier can be named for. */
const UNSURE = 'unsure';

/** A claim's row in "Alasan kembali": its reason, or why it has none. */
const REASON_ROWS = [...CLAIM_REASONS, 'open', 'unsaid'] as const;
type ReasonRow = (typeof REASON_ROWS)[number];

/** Work on a claim is over: repaired, or given back unrepaired. */
const ENDED: readonly string[] = ['repaired', 'cancelled'];

interface Ticket {
  readonly id: string;
  readonly storeId: string;
  readonly ticketNumber: string;
  readonly customerId: string;
  readonly brand: string;
  readonly model: string;
  readonly imei: string;
  readonly technicianId: string | null;
  readonly claimOf: string | null;
  readonly outcome: string;
  readonly createdAt: number;
  readonly returnedAt: number | null;
  /** Its repair types, each once, and the names they were recorded under. */
  readonly types: ReadonlyMap<string, string | null>;
}

/** One warranty claim, and what it counts against. */
export interface ReturnedClaim {
  readonly ticket: Ticket;
  readonly row: ReasonRow;
  readonly blamed: boolean;
  /** The earlier servisan's repair types and technician. */
  readonly types: Ticket['types'];
  readonly technicianId: string | null;
  /** The part that failed, and its supplier where certain; null when no part is named. */
  readonly part: { readonly itemId: string; readonly supplierId: string | null } | null;
}

/** An ordinary servisan for a phone that was here for the same repair up to 30 days before. */
export interface ReturnedAnew {
  readonly ticket: Ticket;
  readonly types: readonly string[];
}

interface Returns {
  readonly claims: readonly ReturnedClaim[];
  readonly anew: readonly ReturnedAnew[];
  /** Servisan handed back in the days, by repair type, and by technician and repair type. */
  readonly done: ReadonlyMap<string, number>;
  readonly doneBy: ReadonlyMap<string, number>;
  readonly typeNames: ReadonlyMap<string, string>;
  /** Pieces used in the days, by part and by supplier. */
  readonly used: ReadonlyMap<string, number>;
  readonly usedFrom: ReadonlyMap<string, number>;
  /** Pieces bad before they served, by part and by supplier. */
  readonly dead: ReadonlyMap<string, number>;
  readonly deadFrom: ReadonlyMap<string, number>;
  /** What the claims' new parts cost, by reason; null once one has no buy price yet. */
  readonly costs: ReadonlyMap<ReasonRow, number | null>;
}

/** The stores each part of the report is read in. */
interface Reach {
  readonly repair: readonly string[];
  readonly parts: readonly string[];
  readonly cost: readonly string[];
  readonly owner: readonly string[];
}

async function reachOf(scope: ReportScope): Promise<Reach> {
  const repairSet = await scope.readable(REPAIR_PERMISSION.read);
  const partSet = await scope.readable(INVENTORY_PERMISSION.read);
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const booksSet = await scope.readable(MONEY_PERMISSION.recordAccountMoney);
  const repair = scope.storeIds.filter((id) => repairSet.has(id));
  return {
    repair,
    parts: repair.filter((id) => partSet.has(id)),
    cost: repair.filter((id) => partSet.has(id) && costSet.has(id)),
    // Whoever keeps a store's books, buy prices and account money both, owns it (tax.ts).
    owner: repair.filter((id) => costSet.has(id) && booksSet.has(id)),
  };
}

const pairKey = (technicianId: string, type: string) => `${technicianId}|${type}`;

const add = <K>(sums: Map<K, number>, key: K, by = 1) => {
  sums.set(key, (sums.get(key) ?? 0) + by);
};

/** Servisan not cancelled; with `givenUp`, those closed as Tidak bisa diperbaiki too. */
function ticketsOf(db: TenantDb, givenUp = false) {
  return db
    .selectFrom('repairTickets as t')
    .select([
      't.id',
      't.storeId',
      't.ticketNumber',
      keptCustomerSql<string>('t.customer_id').as('customerId'),
      't.deviceBrand',
      't.deviceModel',
      't.deviceImei',
      // Repaired by someone outside (Servis di luar), it is no technician of the store's own work.
      // One that came back free was not repaired there.
      sql<boolean>`EXISTS (
        SELECT 1 FROM repair_outside_jobs j WHERE j.ticket_id = t.id AND (j.price IS NULL OR j.price > 0)
      )`.as('doneOutside'),
      't.technicianId',
      't.claimOfTicketId',
      't.outcome',
      't.createdAt',
      't.returnedAt',
      't.repairTypesJson',
    ])
    .where((eb) =>
      eb.or([
        eb('t.cancelledAt', 'is', null),
        ...(givenUp ? [eb('t.unrepairableReason', 'is not', null)] : []),
      ]),
    );
}

type TicketRow = Awaited<ReturnType<ReturnType<typeof ticketsOf>['execute']>>[number];

/**
 * Servisan as read, each held to whoever first finished it (as commission counts it): taking over a
 * phone already repaired takes neither the work nor its faults, and pressing Selesai on one repaired
 * outside does not either.
 */
async function finishedTickets(db: TenantDb, rows: readonly TicketRow[]): Promise<Ticket[]> {
  const finishers = await finishersOf(
    db as never,
    rows.map((row) => row.id),
  );
  return rows.map((row) => {
    const ticket = ticketOf(row);
    if (row.doneOutside) return ticket;
    return { ...ticket, technicianId: finishers.get(ticket.id) ?? ticket.technicianId };
  });
}

function ticketOf(row: TicketRow): Ticket {
  const types = new Map<string, string | null>();
  for (const one of JSON.parse(row.repairTypesJson) as unknown[]) {
    const { item, label } = recordedOption(one);
    types.set(item, label);
  }
  return {
    id: row.id,
    storeId: row.storeId,
    ticketNumber: row.ticketNumber,
    customerId: row.customerId,
    brand: row.deviceBrand,
    model: row.deviceModel,
    imei: (row.deviceImei ?? '').trim(),
    technicianId: row.doneOutside ? null : row.technicianId,
    claimOf: row.claimOfTicketId,
    outcome: row.outcome,
    createdAt: Number(row.createdAt),
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
    types,
  };
}

/** One phone: by IMEI where both have it, else the same customer's phone of the same model. */
function samePhone(a: Ticket, b: Ticket): boolean {
  if (a.imei !== '' && b.imei !== '') return a.imei === b.imei;
  return a.customerId === b.customerId && sameModelAnySpelling(a, b);
}

/** Why each claim came back, from its history. */
async function reasonsOf(
  db: TenantDb,
  claims: readonly Ticket[],
): Promise<ReadonlyMap<string, ClaimReason | null>> {
  if (claims.length === 0) return new Map();
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'ticketId', 'kind', 'detailJson'])
    .where(
      'ticketId',
      'in',
      claims.map((claim) => claim.id),
    )
    .orderBy('at')
    .orderBy('id')
    .execute();
  const byTicket = new Map<string, Parameters<typeof claimReasonOf>[1][number][]>();
  for (const event of events) {
    const of = byTicket.get(event.ticketId) ?? [];
    byTicket.set(event.ticketId, of);
    of.push({
      id: event.id,
      kind: event.kind,
      detail: JSON.parse(event.detailJson) as Record<string, unknown>,
    });
  }
  return new Map(
    claims.map((claim) => [claim.id, claimReasonOf(claim.outcome, byTicket.get(claim.id) ?? [])]),
  );
}

/**
 * The claims that came in over the days, at `stores`, and what each counts against. Their parts and
 * suppliers are named only in `partStores`.
 */
export async function readClaims(
  db: TenantDb,
  stores: readonly string[],
  partStores: ReadonlySet<string>,
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
): Promise<readonly ReturnedClaim[]> {
  if (stores.length === 0) return [];
  const claimed = (
    await ticketsOf(db, true)
      .where('t.claimOfTicketId', 'is not', null)
      .where('t.storeId', 'in', [...stores])
      .where('t.createdAt', '>=', String(period.fromMs))
      .where('t.createdAt', '<', String(period.beforeMs))
      .execute()
  ).map(ticketOf);
  if (claimed.length === 0) return [];
  const originalIds = [...new Set(claimed.map((claim) => claim.claimOf!))];
  const originals = new Map(
    (await finishedTickets(db, await ticketsOf(db).where('t.id', 'in', originalIds).execute())).map(
      (ticket) => [ticket.id, ticket] as const,
    ),
  );
  const reasons = await reasonsOf(db, claimed);

  // Repairs another own store did for the first ("Servis di luar"): its servisan fitted the parts,
  // and a claim sent on to it is a claim of its own there, which names the part itself.
  const jobs = await db
    .selectFrom('repairStoreJobs')
    .select(['ticketId', 'takenTicketId'])
    .where('ticketId', 'in', [...originalIds, ...claimed.map((claim) => claim.id)])
    .where('takenTicketId', 'is not', null)
    .execute();
  const sentOn = new Set(jobs.map((job) => job.ticketId));

  // The takes a failed part can be one of: its earlier servisan's, wherever it was done, and the
  // claims' on it before.
  const chainOf = new Map<string, string>([
    ...originalIds.map((id) => [id, id] as const),
    ...jobs.flatMap((job) =>
      originals.has(job.ticketId ?? '') ? [[job.takenTicketId!, job.ticketId!] as const] : [],
    ),
    ...(
      await db
        .selectFrom('repairTickets')
        .select(['id', 'claimOfTicketId'])
        .where('claimOfTicketId', 'in', originalIds)
        .execute()
    ).map((row) => [row.id, row.claimOfTicketId!] as const),
  ]);
  const fitted =
    partStores.size === 0
      ? []
      : await db
          .selectFrom('inventoryMovements')
          .select(['id', 'itemId', 'useId', 'at', 'kind', 'qty'])
          .where('storeId', 'in', [...partStores])
          .where('kind', 'in', ['taken', 'put_back'])
          .where('useId', 'in', [...chainOf.keys()])
          .orderBy('at')
          .orderBy('id')
          .execute();
  /**
   * The part that failed: as named, or the one part another own store fitted, which the claim's own
   * store cannot see to name.
   */
  const failedOn = (ticket: Ticket): string | null => {
    const reason = reasons.get(ticket.id) ?? null;
    if (!partStores.has(ticket.storeId) || reason?.reason !== 'part') return null;
    if (reason.part !== null) return reason.part.itemId;
    if (!sentOn.has(ticket.claimOf) || sentOn.has(ticket.id)) return null;
    const on = new Map<string, number>();
    for (const move of fitted) {
      if (move.useId === ticket.id || chainOf.get(move.useId ?? '') !== ticket.claimOf) continue;
      if (Number(move.at) <= ticket.createdAt) add(on, move.itemId, -Number(move.qty));
    }
    const [only, ...others] = [...on].filter(([, qty]) => qty > 0).map(([itemId]) => itemId);
    return only !== undefined && others.length === 0 ? only : null;
  };
  const failures = new Map(claimed.map((ticket) => [ticket.id, failedOn(ticket)]));
  const suppliers = await takenSuppliers(db, [
    ...new Set([...failures.values()].flatMap((itemId) => itemId ?? [])),
  ]);
  return claimed.flatMap((ticket): ReturnedClaim[] => {
    const original = originals.get(ticket.claimOf!);
    if (original === undefined) return [];
    const reason = reasons.get(ticket.id) ?? null;
    const failed = failures.get(ticket.id) ?? null;
    const piece =
      failed === null
        ? undefined
        : fitted
            .filter(
              (take) =>
                take.kind === 'taken' &&
                take.itemId === failed &&
                take.useId !== ticket.id &&
                chainOf.get(take.useId ?? '') === original.id &&
                Number(take.at) <= ticket.createdAt,
            )
            .at(-1);
    return [
      {
        ticket,
        row: reason?.reason ?? (ENDED.includes(ticket.outcome) ? 'unsaid' : 'open'),
        blamed: reason !== null && (BLAMING_REASONS as readonly string[]).includes(reason.reason),
        types: original.types,
        technicianId: original.technicianId,
        part:
          failed === null
            ? null
            : {
                itemId: failed,
                supplierId: piece === undefined ? null : (suppliers.get(piece.id) ?? null),
              },
      },
    ];
  });
}

/** Pieces of a part one servisan used in the days, less those put back on the shelf. */
export interface UsedPieces {
  readonly itemId: string;
  readonly ticketId: string;
  /** The take they left the shelf by, which names their supplier. */
  readonly takeId: string;
  readonly qty: number;
}

/** What servisan used in the days, at `partStores`. */
export async function readUsedPieces(
  db: TenantDb,
  partStores: ReadonlySet<string>,
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
): Promise<readonly UsedPieces[]> {
  if (partStores.size === 0) return [];
  const uses = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin('repairTickets as t', 't.id', 'm.useId')
    .select(['m.id', 'm.itemId', 'm.useId', 'm.kind', 'm.place', 'm.qty', 't.claimOfTicketId'])
    .where('m.storeId', 'in', [...partStores])
    .where('m.useKind', '=', PART_USE_KINDS[0])
    .where('m.kind', 'in', ['taken', 'put_back'])
    .where('m.at', '>=', String(period.fromMs))
    .where('m.at', '<', String(period.beforeMs))
    .orderBy('m.at')
    .orderBy('m.id')
    .execute();
  const lastTake = new Map<string, string>();
  for (const use of uses) {
    if (use.kind === 'taken') lastTake.set(`${use.useId ?? ''}|${use.itemId}`, use.id);
  }
  return uses.flatMap((use): UsedPieces[] => {
    // On a claim, a part put into Rusak is the old one: the new one is on the phone.
    if (use.kind === 'put_back' && use.place === 'rusak' && use.claimOfTicketId !== null) return [];
    const takeId = use.kind === 'taken' ? use.id : lastTake.get(`${use.useId ?? ''}|${use.itemId}`);
    // Put back after the days it was taken in: those days count it as used already.
    if (takeId === undefined || use.useId === null) return [];
    return [{ itemId: use.itemId, ticketId: use.useId, takeId, qty: -Number(use.qty) }];
  });
}

async function readReturns(
  db: TenantDb,
  reach: Reach,
  period: Period,
  nowMs: number,
): Promise<Returns> {
  const from = String(period.fromMs);
  const before = String(period.beforeMs);
  const stores = [...reach.repair];
  const came = (
    await ticketsOf(db)
      .where('t.storeId', 'in', stores)
      .where('t.createdAt', '>=', from)
      .where('t.createdAt', '<', before)
      .execute()
  ).map(ticketOf);
  // What was handed back in the days, and what a phone that came in them may have come back from.
  const returned = await finishedTickets(
    db,
    await ticketsOf(db)
      .where('t.storeId', 'in', stores)
      .where('t.returnedAt', '>=', String(period.fromMs - REPEAT_WITHIN_MS))
      .where('t.returnedAt', '<', before)
      .execute(),
  );

  const done = new Map<string, number>();
  const doneBy = new Map<string, number>();
  const typeNames = new Map<string, string>();
  const named = (one: Pick<Ticket, 'types'>) => {
    for (const [type, name] of one.types) if (name !== null) typeNames.set(type, name);
  };
  for (const ticket of returned) {
    if (ticket.returnedAt! < period.fromMs) continue;
    named(ticket);
    for (const type of ticket.types.keys()) {
      add(done, type);
      if (ticket.technicianId !== null) add(doneBy, pairKey(ticket.technicianId, type));
    }
  }

  // An ordinary servisan for a phone that went home repaired of the same thing up to 30 days before.
  const repaired = returned.filter((ticket) => ticket.outcome === 'repaired');
  const byImei = new Map<string, Ticket[]>();
  const byCustomer = new Map<string, Ticket[]>();
  for (const ticket of repaired) {
    if (ticket.imei !== '') {
      byImei.set(ticket.imei, [...(byImei.get(ticket.imei) ?? []), ticket]);
    }
    byCustomer.set(ticket.customerId, [...(byCustomer.get(ticket.customerId) ?? []), ticket]);
  }
  const anew = came.flatMap((ticket): ReturnedAnew[] => {
    if (ticket.claimOf !== null) return [];
    const earlier = [
      ...(ticket.imei === '' ? [] : (byImei.get(ticket.imei) ?? [])),
      ...(byCustomer.get(ticket.customerId) ?? []),
    ].filter(
      (one) =>
        one.id !== ticket.id &&
        one.returnedAt! <= ticket.createdAt &&
        ticket.createdAt - one.returnedAt! <= REPEAT_WITHIN_MS &&
        samePhone(ticket, one),
    );
    const types = [...ticket.types.keys()].filter((type) =>
      earlier.some((one) => one.types.has(type)),
    );
    if (types.length > 0) named(ticket);
    return types.length === 0 ? [] : [{ ticket, types }];
  });

  const partStores = new Set(reach.parts);
  const claims = await readClaims(db, stores, partStores, period);
  for (const claim of claims) named(claim);
  const pieces = await readUsedPieces(db, partStores, period);
  const deadPieces = await readDeadPieces(db, partStores, period);
  const suppliers = await takenSuppliers(db, [
    ...new Set([...pieces, ...deadPieces].map((piece) => piece.itemId)),
  ]);
  const used = new Map<string, number>();
  const usedFrom = new Map<string, number>();
  for (const piece of pieces) {
    add(used, piece.itemId, piece.qty);
    add(usedFrom, suppliers.get(piece.takeId) ?? UNSURE, piece.qty);
  }
  const dead = new Map<string, number>();
  const deadFrom = new Map<string, number>();
  for (const piece of deadPieces) {
    add(dead, piece.itemId, piece.qty);
    const from = piece.takeId === null ? null : suppliers.get(piece.takeId);
    add(deadFrom, from ?? UNSURE, piece.qty);
  }

  // What the claims' new parts cost the store, whenever they were taken: pieces put back on the
  // shelf cost nothing, and the old part in Rusak does not make the new one free.
  const costs = new Map<ReasonRow, number | null>(REASON_ROWS.map((row) => [row, 0]));
  const costStores = new Set(reach.cost);
  const rowOf = new Map(
    claims
      .filter((claim) => costStores.has(claim.ticket.storeId))
      .map((claim) => [claim.ticket.id, claim.row] as const),
  );
  if (rowOf.size > 0) {
    const moved = await costedMovements(
      db,
      reach.cost,
      { fromMs: period.fromMs, beforeMs: Math.max(period.beforeMs, nowMs + 1) },
      ['taken', 'put_back'],
      PART_USE_KINDS[0],
    );
    for (const move of moved) {
      const row = move.useId === null ? undefined : rowOf.get(move.useId);
      if (row === undefined || move.place === 'rusak') continue;
      const sum = costs.get(row) ?? null;
      costs.set(row, sum === null || move.value === null ? null : sum - move.value);
    }
  }
  return { claims, anew, done, doneBy, typeNames, used, usedFrom, dead, deadFrom, costs };
}

const count = (id: ReportColumn['id']): ReportColumn => ({ id, unit: 'count', compares: true });
const share = (id: ReportColumn['id']): ReportColumn => ({ id, unit: 'permille', compares: true });

/** Each key's part of its whole; null where there is no whole. */
function rates(
  parts: ReadonlyMap<string, number>,
  wholes: ReadonlyMap<string, number>,
): Map<string, number | null> {
  return new Map(
    [...new Set([...parts.keys(), ...wholes.keys()])].map((key) => [
      key,
      permille(parts.get(key) ?? 0, wholes.get(key) ?? 0),
    ]),
  );
}

/** A count for every row, 0 where nothing was counted. */
const filled = (keys: readonly string[], sums: ReadonlyMap<string, number>) =>
  new Map(keys.map((key) => [key, sums.get(key) ?? 0] as const));

function claimCounts(returns: Returns) {
  const reasons = new Map<string, number>();
  const types = new Map<string, number>();
  const blamed = new Map<string, number>();
  const anew = new Map<string, number>();
  const parts = new Map<string, number>();
  const suppliers = new Map<string, number>();
  const people = new Map<string, number>();
  for (const claim of returns.claims) {
    add(reasons, claim.row);
    for (const type of claim.types.keys()) {
      add(types, type);
      if (!claim.blamed) continue;
      add(blamed, type);
      if (claim.technicianId !== null) add(people, pairKey(claim.technicianId, type));
    }
    if (claim.part !== null) {
      add(parts, claim.part.itemId);
      add(suppliers, claim.part.supplierId ?? UNSURE);
    }
  }
  for (const one of returns.anew) for (const type of one.types) add(anew, type);
  return { reasons, types, blamed, anew, parts, suppliers, people };
}

async function namesOf(
  db: TenantDb,
  table: 'users' | 'purchasingSuppliers',
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.selectFrom(table).select(['id', 'name']).where('id', 'in', ids).execute();
  return new Map(rows.map((row) => [row.id, row.name] as const));
}

/** Kembali garansi: why phones came back, then which repairs, parts, suppliers and technicians. */
export async function returnsReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const reach = await reachOf(scope);
  if (reach.repair.length === 0) return [];
  const now = await readReturns(db, reach, scope.now, scope.nowMs);
  const before = await readReturns(db, reach, scope.before, scope.nowMs);
  const counts = claimCounts(now);
  const countsBefore = claimCounts(before);

  // A reason nobody picked shows only the four that can be picked, and what is still open.
  const reasonRows = REASON_ROWS.filter(
    (row) => (row !== 'open' && row !== 'unsaid') || (counts.reasons.get(row) ?? 0) > 0,
  );
  const shares = (of: ReturnType<typeof claimCounts>, whole: number) =>
    new Map(reasonRows.map((row) => [row, permille(of.reasons.get(row) ?? 0, whole)] as const));
  const reasonColumns: Counted[] = [
    {
      column: count('claims'),
      now: filled(reasonRows, counts.reasons),
      before: filled(reasonRows, countsBefore.reasons),
      total: now.claims.length,
      totalBefore: before.claims.length,
    },
    {
      column: share('share'),
      now: shares(counts, now.claims.length),
      before: shares(countsBefore, before.claims.length),
      total: now.claims.length === 0 ? null : 1000,
      totalBefore: before.claims.length === 0 ? null : 1000,
    },
  ];
  if (reach.cost.length > 0) {
    reasonColumns.push({
      column: { id: 'partsCost', unit: 'rupiah', compares: true },
      now: now.costs,
      before: before.costs,
    });
  }

  const typeKeys = [
    ...new Set([...now.done.keys(), ...counts.types.keys(), ...counts.anew.keys()]),
  ];
  const typeRate = rates(counts.blamed, now.done);
  const most =
    (first: ReadonlyMap<string, number>, rate: ReadonlyMap<string, number | null>) =>
    (a: string, b: string) =>
      (first.get(b) ?? 0) - (first.get(a) ?? 0) ||
      (rate.get(b) ?? 0) - (rate.get(a) ?? 0) ||
      a.localeCompare(b);
  const tables: ReportTable[] = [
    tableOf({
      id: 'returnReasons',
      label: { id: 'reason', unit: 'text', compares: false },
      rows:
        now.claims.length === 0
          ? []
          : reasonRows.map((row) => ({
              key: row,
              label: row,
              term: `return.${row}` as const satisfies ReportTerm,
            })),
      total: now.claims.length > 0,
      columns: reasonColumns,
    }),
    // A servisan may do several repairs, so the types add up to more than the claims: no total.
    tableOf({
      id: 'returnTypes',
      label: { id: 'repairType', unit: 'text', compares: false },
      rows: typeKeys
        .sort(
          (a, b) =>
            most(counts.blamed, typeRate)(a, b) ||
            (counts.types.get(b) ?? 0) - (counts.types.get(a) ?? 0),
        )
        .map((key) => ({ key, label: now.typeNames.get(key) ?? '' })),
      total: false,
      columns: [
        {
          column: count('blamed'),
          now: filled(typeKeys, counts.blamed),
          before: filled(typeKeys, countsBefore.blamed),
        },
        {
          column: count('returned'),
          now: filled(typeKeys, now.done),
          before: filled(typeKeys, before.done),
        },
        {
          column: share('returnRate'),
          now: typeRate,
          before: rates(countsBefore.blamed, before.done),
        },
        {
          column: count('claims'),
          now: filled(typeKeys, counts.types),
          before: filled(typeKeys, countsBefore.types),
        },
        {
          column: count('repeats'),
          now: filled(typeKeys, counts.anew),
          before: filled(typeKeys, countsBefore.anew),
        },
      ],
    }),
  ];

  if (reach.parts.length > 0) {
    const faultTable = (
      id: 'returnParts' | 'returnSuppliers',
      label: ReportColumn['id'],
      keys: readonly string[],
      rowOf: (key: string) => { key: string; label: string; term?: ReportTerm },
      faults: readonly [ReadonlyMap<string, number>, ReadonlyMap<string, number>],
      pieces: readonly [ReadonlyMap<string, number>, ReadonlyMap<string, number>],
      dead: readonly [ReadonlyMap<string, number>, ReadonlyMap<string, number>],
    ): ReportTable =>
      tableOf({
        id,
        label: { id: label, unit: 'text', compares: false },
        rows: keys.map(rowOf),
        total: false,
        columns: [
          {
            column: count('faulty'),
            now: filled(keys, faults[0]),
            before: filled(keys, faults[1]),
          },
          { column: count('used'), now: filled(keys, pieces[0]), before: filled(keys, pieces[1]) },
          {
            column: share('faultRate'),
            now: rates(faults[0], pieces[0]),
            before: rates(faults[1], pieces[1]),
          },
          { column: count('dead'), now: filled(keys, dead[0]), before: filled(keys, dead[1]) },
        ],
      });
    // Only parts that failed: a part with no fault has nothing to look at.
    const partKeys = [...new Set([...counts.parts.keys(), ...now.dead.keys()])].sort(
      (a, b) =>
        (counts.parts.get(b) ?? 0) - (counts.parts.get(a) ?? 0) ||
        (now.dead.get(b) ?? 0) - (now.dead.get(a) ?? 0) ||
        most(counts.parts, rates(counts.parts, now.used))(a, b),
    );
    const items = await itemNames(db, partKeys);
    const supplierKeys = [
      ...new Set([...counts.suppliers.keys(), ...now.usedFrom.keys(), ...now.deadFrom.keys()]),
    ]
      .filter((key) =>
        [counts.suppliers, now.usedFrom, now.deadFrom].some((sums) => (sums.get(key) ?? 0) > 0),
      )
      .sort(
        (a, b) =>
          Number(a === UNSURE) - Number(b === UNSURE) ||
          most(counts.suppliers, rates(counts.suppliers, now.usedFrom))(a, b),
      );
    const supplierNames = await namesOf(
      db,
      'purchasingSuppliers',
      supplierKeys.filter((key) => key !== UNSURE),
    );
    tables.push(
      faultTable(
        'returnParts',
        'item',
        partKeys,
        (key) => ({ key, label: items.get(key) ?? '' }),
        [counts.parts, countsBefore.parts],
        [now.used, before.used],
        [now.dead, before.dead],
      ),
      faultTable(
        'returnSuppliers',
        'supplier',
        supplierKeys,
        (key) =>
          key === UNSURE
            ? { key, label: key, term: 'supplierUnsure' }
            : { key, label: supplierNames.get(key) ?? '' },
        [counts.suppliers, countsBefore.suppliers],
        [now.usedFrom, before.usedFrom],
        [now.deadFrom, before.deadFrom],
      ),
    );
  }

  // An owner of every store asked: one technician's work may span them.
  if (reach.owner.length === scope.storeIds.length) {
    const keys = [...counts.people.keys()].sort(
      most(counts.people, rates(counts.people, now.doneBy)),
    );
    const people = await namesOf(db, 'users', [...new Set(keys.map((key) => key.split('|')[0]!))]);
    const table = tableOf({
      id: 'returnTechnicians',
      label: { id: 'technician', unit: 'text', compares: false },
      rows: keys.map((key) => ({ key, label: people.get(key.split('|')[0]!) ?? '' })),
      total: false,
      columns: [
        {
          column: count('blamed'),
          now: filled(keys, counts.people),
          before: filled(keys, countsBefore.people),
        },
        {
          column: count('returned'),
          now: filled(keys, now.doneBy),
          before: filled(keys, before.doneBy),
        },
        {
          column: share('returnRate'),
          now: rates(counts.people, now.doneBy),
          before: rates(countsBefore.people, before.doneBy),
        },
      ],
    });
    tables.push({
      ...table,
      // The repair a row is of, beside the technician; a built-in one the app names itself.
      rows: table.rows.map((row) => {
        const name = now.typeNames.get(row.key.slice(row.key.indexOf('|') + 1));
        return name === undefined ? row : { ...row, detail: name };
      }),
    });
  }
  return tables;
}

/** The servisan behind one figure of the report, newest first; null when it is not theirs to see. */
export async function returnRecords(
  db: TenantDb,
  scope: ReportScope,
  open: ReportOpen,
): Promise<readonly (ReturnedClaim | ReturnedAnew)[] | null> {
  const reach = await reachOf(scope);
  const allowed =
    open.table === 'returnParts' || open.table === 'returnSuppliers'
      ? reach.parts.length > 0
      : open.table === 'returnTechnicians'
        ? reach.owner.length === scope.storeIds.length
        : true;
  if (reach.repair.length === 0 || !allowed) return null;
  const { claims, anew } = await readReturns(db, reach, scope.now, scope.nowMs);
  const { row } = open;
  const found =
    open.column === 'repeats'
      ? anew.filter((one) => one.types.includes(row))
      : claims.filter((claim) => {
          switch (open.table) {
            case 'returnReasons':
              return row === '' || claim.row === row;
            case 'returnTypes':
              return claim.types.has(row) && (open.column === 'claims' || claim.blamed);
            case 'returnParts':
              return claim.part?.itemId === row;
            case 'returnSuppliers':
              return claim.part !== null && (claim.part.supplierId ?? UNSURE) === row;
            case 'returnTechnicians':
              return (
                claim.blamed &&
                claim.technicianId !== null &&
                [...claim.types.keys()].some((type) => pairKey(claim.technicianId!, type) === row)
              );
            default:
              return false;
          }
        });
  return [...found].sort((a, b) => b.ticket.createdAt - a.ticket.createdAt);
}
