// The records behind a Beranda figure (docs/ai.md, "Beranda"): what one card, or one of its rows,
// counts, read as the person. Each list asks the same condition its measure adds up (catalog.ts), so
// it always comes to the figure it was opened from.
import type { TenantDb } from '@bolusi/db-server';
import { ITEM_RECORD_KIND, TRANSFER_RECORD_KIND, movementRecord } from '@bolusi/modules/inventory';
import { CASH_ACCOUNT } from '@bolusi/modules/money';
import { DEFAULT_LATE_DAYS, REPAIR_DOCUMENT_KIND } from '@bolusi/modules/repair';
import {
  AI_REST_ROW_KEY,
  OVERVIEW_OPENS,
  type AiBreakdown,
  type AiMeasure,
  type OverviewRecordsReq,
  type OverviewRecordsRes,
} from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { ApiError } from '../errors.js';
import {
  LIMIT,
  billsListed,
  count,
  documentOf,
  personName,
  recordsTable,
  rupiah,
  type Found,
  type Listed,
} from '../reports/records.js';
import {
  HANDED_BACK,
  billsIn,
  categoryLabels,
  dayStart,
  drawersRead,
  entriesIn,
  gudangAccounts,
  gudangIdsOf,
  keyOf,
  lateAt,
  measurePermission,
  measureRows,
  openDrawers,
  ticketsIn,
  usesIn,
} from './catalog.js';
import { overviewCard } from './overview.js';
import type { AskPerson } from './tool-kit.js';

const DAY_MS = 86_400_000;

interface ListArgs {
  readonly storeIds: readonly string[];
  readonly stores: ReadonlyMap<string, string>;
  readonly fromMs: number;
  readonly beforeMs: number;
  /** How the card splits its figure, and the row the list is kept to; null for every one. */
  readonly by: AiBreakdown;
  readonly row: string | null;
  readonly readable: AskPerson['readable'];
  readonly rolesIn: AskPerson['rolesIn'];
  readonly now: number;
}

/** Whether a record is in the card's row the list is kept to: the same key the figure groups by. */
function inRow({ by, row }: ListArgs, columns: Parameters<typeof keyOf>[1]): RawBuilder<boolean> {
  return row === null ? sql<boolean>`TRUE` : sql<boolean>`${keyOf(by, columns)} = ${row}`;
}

const TICKETS = {
  'repair.received': 'created_at',
  'repair.returned': 'returned_at',
  'repair.open': 'open',
  'repair.late': 'late',
} as const;

/** Servisan: taken in or handed back over the days, in the store at their end, or late then. */
async function tickets(
  db: TenantDb,
  args: ListArgs,
  which: (typeof TICKETS)[keyof typeof TICKETS],
): Promise<Listed> {
  const at = sql.ref(which === 'returned_at' ? 't.returned_at' : 't.created_at');
  // What waits is read oldest first, what happened newest first.
  const waits = which === 'open' || which === 'late';
  const asOf = Math.min(args.beforeMs, args.now);
  const rows = await db
    .selectFrom('repairTickets as t')
    .leftJoin('repairStoreLate as l', 'l.storeId', 't.storeId')
    .leftJoin('users as u', 'u.id', 't.technicianId')
    .select([
      't.id',
      't.storeId',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
      sql<string>`${at}`.as('at'),
      'u.name as person',
      'l.days',
    ])
    .where('t.storeId', 'in', [...args.storeIds])
    .where(which === 'late' ? lateAt(asOf) : ticketsIn(which, args))
    .where(which === 'returned_at' ? HANDED_BACK : sql<boolean>`TRUE`)
    .where(
      inRow(args, {
        store: sql.ref('t.store_id'),
        at,
        technician: sql.ref('t.technician_id'),
        brand: sql.ref('t.device_brand'),
      }),
    )
    .orderBy(at, waits ? 'asc' : 'desc')
    .orderBy('t.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.ticketNumber,
      opens: { kind: REPAIR_DOCUMENT_KIND, id: row.id, storeId: row.storeId },
      store: args.stores.get(row.storeId) ?? '',
      person: row.person,
      what: `${row.deviceBrand} ${row.deviceModel}`.trim(),
      ...(which === 'late'
        ? {
            lateDays:
              Math.ceil((asOf - Number(row.at)) / DAY_MS) - Number(row.days ?? DEFAULT_LATE_DAYS),
          }
        : {}),
      values: [],
    })),
  };
}

const ENTRIES = {
  'money.payments': 'payment_received',
  'money.refunds': 'refund_paid',
  'money.costs': 'cash_moved',
} as const;

/**
 * Payments, money given back or store costs. What went through a drawer kept to roles the person
 * does not hold counts in the figure, so it stands as one sum that says no more.
 */
async function entries(
  db: TenantDb,
  args: ListArgs,
  kind: (typeof ENTRIES)[keyof typeof ENTRIES],
): Promise<Listed> {
  const counted = sql<boolean>`${await entriesIn(
    db,
    args,
    kind,
    kind === 'cash_moved' ? 'expense' : undefined,
  )} AND ${inRow(args, {
    store: sql.ref('e.store_id'),
    at: sql.ref('e.created_at'),
    category: sql.ref('e.category'),
  })}`;
  const open = await openDrawers(db, args.storeIds, args);
  const rows = await db
    .selectFrom('moneyEntries as e')
    .leftJoin('users as u', 'u.id', 'e.createdBy')
    .select([
      'e.id',
      'e.storeId',
      'e.createdAt',
      'e.amount',
      'e.documentKind',
      'e.documentId',
      'e.documentLabel',
      'e.category',
      'e.reason',
      personName.as('person'),
    ])
    .where(counted)
    .where(open)
    .orderBy('e.createdAt', 'desc')
    .orderBy('e.id')
    .limit(LIMIT)
    .execute();
  const kept = await db
    .selectFrom('moneyEntries as e')
    .select(sql<string>`COALESCE(SUM(e.amount), 0)`.as('amount'))
    .where(counted)
    .where(sql<boolean>`NOT ${open}`)
    .executeTakeFirstOrThrow();
  const categories =
    kind === 'cash_moved' ? await categoryLabels(db, 'expense') : new Map<string, string>();
  const term = kind === 'payment_received' ? 'record.payment' : 'record.kas';
  return {
    figures: [rupiah('amount')],
    found: [
      // First, so a list cut short still says it.
      ...keptDrawer(Number(kept.amount)),
      ...rows.map((row): Found => {
        const label =
          row.documentLabel ??
          (kind === 'cash_moved'
            ? (categories.get(row.category ?? '') ?? categories.get('') ?? '')
            : '');
        return {
          key: row.id,
          at: Number(row.createdAt),
          label,
          ...(label === '' ? { term } : {}),
          opens: documentOf(row),
          store: args.stores.get(row.storeId) ?? '',
          person: row.person,
          what: row.reason,
          values: [Number(row.amount)],
        };
      }),
    ],
  };
}

const keptDrawer = (amount: number): readonly Found[] =>
  amount === 0
    ? []
    : [
        {
          key: 'keptDrawer',
          at: null,
          label: '',
          term: 'record.keptDrawer',
          store: '',
          person: null,
          values: [amount],
        },
      ];

/** Cash in the drawers: what each held as the days began, then what moved in and out of it. */
async function cash(db: TenantDb, args: ListArgs): Promise<Listed> {
  const { refs, kept, named } = await drawersRead(db, args);
  const drawers = args.storeIds
    .flatMap((storeId) => refs.map((ref) => ({ storeId, ref, key: `${storeId}|${ref}` })))
    .filter(
      ({ key, storeId }) =>
        !kept.has(key) && (args.row === null || args.row === (args.by === 'store' ? storeId : key)),
    );
  if (drawers.length === 0) return { figures: [rupiah('amount')], found: [] };
  const read = sql<boolean>`(l.store_id, l.account) IN (${sql.join(
    drawers.map(({ storeId, ref }) => sql`(${storeId}::uuid, ${ref})`),
  )})`;
  const before = await db
    .selectFrom('moneyLines as l')
    .select(['l.storeId', 'l.account', sql<string>`SUM(l.debit - l.credit)`.as('amount')])
    .where(read)
    .where('l.at', '<', String(args.fromMs))
    .groupBy(['l.storeId', 'l.account'])
    .having(sql<boolean>`SUM(l.debit - l.credit) <> 0`)
    .execute();
  const rows = await db
    .selectFrom('moneyLines as l')
    .leftJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .leftJoin('users as u', 'u.id', 'e.createdBy')
    .select([
      'l.id',
      'l.storeId',
      'l.account',
      'l.at',
      sql<string>`l.debit - l.credit`.as('amount'),
      'e.documentKind',
      'e.documentId',
      'e.documentLabel',
      'e.reason',
      personName.as('person'),
    ])
    .where(read)
    .where('l.at', '>=', String(args.fromMs))
    .where('l.at', '<', String(args.beforeMs))
    .where(sql<boolean>`l.debit <> l.credit`)
    .orderBy('l.at', 'desc')
    .orderBy('l.id')
    .limit(LIMIT)
    .execute();
  // Named only where the list holds more than one: the main drawer keeps its plain name.
  const several = refs.length > 1 && args.row === null;
  const drawerName = (row: { readonly storeId: string; readonly account: string }) =>
    several && row.account !== CASH_ACCOUNT ? named.get(`${row.storeId}|${row.account}`) : null;
  const facts = (parts: readonly (string | null | undefined)[]): string | null =>
    parts.filter((part) => part != null && part !== '').join(' · ') || null;
  return {
    figures: [rupiah('amount')],
    found: [
      // First, so a list cut short still says it.
      ...before.map((row): Found => ({
        key: `before:${row.storeId}|${row.account}`,
        at: null,
        label: '',
        term: 'record.before',
        store: args.stores.get(row.storeId) ?? '',
        person: null,
        what: facts([drawerName(row)]),
        values: [Number(row.amount)],
      })),
      ...rows.map((row): Found => ({
        key: row.id,
        at: Number(row.at),
        label: row.documentLabel ?? '',
        ...(row.documentLabel === null ? { term: 'record.kas' as const } : {}),
        opens: documentOf(row),
        store: args.stores.get(row.storeId) ?? '',
        person: row.person,
        what: facts([drawerName(row), row.reason]),
        values: [Number(row.amount)],
      })),
    ],
  };
}

/** Parts taken for a servisan or another use, and those put back, each opening what it was for. */
async function used(db: TenantDb, args: ListArgs): Promise<Listed> {
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .select([
      'm.id',
      'm.storeId',
      'm.itemId',
      'm.at',
      'm.qty',
      'm.useKind',
      'm.useId',
      'm.useLabel',
      'i.name',
      'u.name as person',
    ])
    .where(usesIn(args))
    .where(
      inRow(args, {
        store: sql.ref('m.store_id'),
        at: sql.ref('m.at'),
        item: sql.ref('m.item_id'),
      }),
    )
    .orderBy('m.at', 'desc')
    .orderBy('m.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [count('used')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.name ?? '',
      opens: {
        ...(movementRecord(row) ?? { kind: ITEM_RECORD_KIND, id: row.itemId }),
        storeId: row.storeId,
      },
      store: args.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.useLabel,
      values: [-Number(row.qty)],
    })),
  };
}

/** Parts to order, by name, in each store that needs them. */
async function low(db: TenantDb, args: ListArgs): Promise<Listed> {
  const needed: { readonly storeId: string; readonly itemId: string }[] = [];
  for (const storeId of args.storeIds) {
    const rows = await measureRows(db, 'inventory.low', {
      ...args,
      storeIds: [storeId],
      by: 'item',
    });
    needed.push(...rows.map(({ key }) => ({ storeId, itemId: key })));
  }
  const names =
    needed.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('inventoryItems')
              .select(['id', 'name'])
              .where('id', 'in', [...new Set(needed.map((one) => one.itemId))])
              .execute()
          ).map((item) => [item.id, item.name] as const),
        );
  return {
    figures: [],
    found: needed
      .map(({ storeId, itemId }) => ({
        key: `${storeId}|${itemId}`,
        at: null,
        label: names.get(itemId) ?? '',
        opens: { kind: ITEM_RECORD_KIND, id: itemId, storeId },
        store: args.stores.get(storeId) ?? '',
        person: null,
        values: [],
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/** Bills still owed on, the oldest first; `overdue` those past their day. */
async function bills(db: TenantDb, args: ListArgs, overdue: boolean): Promise<Listed> {
  const standing = (await billsIn(db, args, overdue))
    .filter(
      (bill) =>
        args.row === null || args.row === (args.by === 'store' ? bill.storeId : bill.supplierId),
    )
    .sort((a, b) => a.billedOn - b.billedOn || (a.id < b.id ? -1 : 1));
  return billsListed(db, args.stores, standing, {
    figure: 'owed',
    at: Math.min(args.beforeMs, args.now),
    oneSupplier: args.by === 'supplier' && args.row !== null,
  });
}

const GUDANG_TERMS = {
  came: 'record.transferIn',
  back: 'record.transferOut',
  paid: 'record.gudangPaid',
} as const;

/** What makes up the debt to a Gudang: Kiriman that came, those sent back, and what was paid. */
async function gudang(db: TenantDb, args: ListArgs, fromGudang: boolean): Promise<Listed> {
  const all = await gudangIdsOf(db);
  const accounts = await gudangAccounts(db, {
    debtors: fromGudang ? null : args.storeIds,
    gudangs: fromGudang ? args.storeIds.filter((id) => all.includes(id)) : all,
    beforeMs: args.beforeMs,
    side: fromGudang ? 'net' : 'owed',
  });
  const moves = accounts
    .flatMap((account) => account.moves)
    .filter((move) => move.amount !== 0 && (args.row === null || args.row === move.storeId))
    .sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1))
    .slice(0, LIMIT);
  // The stores that owe are named even where the person keeps only the Gudang.
  const names =
    moves.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('stores')
              .select(['id', 'name'])
              .where('id', 'in', [...new Set(moves.map((move) => move.storeId))])
              .execute()
          ).map((store) => [store.id, store.name] as const),
        );
  return {
    figures: [rupiah('owed')],
    found: moves.map((move) => ({
      key: move.key,
      at: move.at,
      label: move.transfer?.number ?? '',
      ...(move.transfer === null ? { term: GUDANG_TERMS[move.kind] } : {}),
      opens:
        move.transfer === null
          ? null
          : {
              kind: TRANSFER_RECORD_KIND,
              id: move.transfer.id,
              storeId: fromGudang ? move.gudangId : move.storeId,
            },
      store: '',
      person: null,
      what: args.row === null ? (names.get(move.storeId) ?? null) : null,
      values: [move.amount],
    })),
  };
}

async function listOf(db: TenantDb, measure: AiMeasure, args: ListArgs): Promise<Listed> {
  switch (measure) {
    case 'repair.received':
    case 'repair.returned':
    case 'repair.open':
    case 'repair.late':
      return tickets(db, args, TICKETS[measure]);
    case 'money.payments':
    case 'money.refunds':
    case 'money.costs':
      return entries(db, args, ENTRIES[measure]);
    case 'money.cash':
      return cash(db, args);
    case 'inventory.used':
      return used(db, args);
    case 'inventory.low':
      return low(db, args);
    case 'purchasing.owed':
    case 'purchasing.overdue':
      return bills(db, args, measure === 'purchasing.overdue');
    case 'purchasing.gudangOwed':
    case 'inventory.owedToGudang':
      return gudang(db, args, measure === 'inventory.owedToGudang');
    default:
      throw new ApiError('VALIDATION_FAILED');
  }
}

/** The records one figure of a card counts, for the same days and stores as the card. */
export async function overviewRecords(
  db: TenantDb,
  req: OverviewRecordsReq,
  person: Pick<AskPerson, 'readable' | 'rolesIn'>,
  at: { readonly today: string; readonly now: number; readonly deviceStoreId: string | null },
): Promise<OverviewRecordsRes> {
  // A second figure stands as one total: only the first splits into rows. "Lainnya" is many rows.
  if (
    !OVERVIEW_OPENS[req.card].includes(req.figure) ||
    (req.row !== undefined && (req.figure === 'aside' || req.row === AI_REST_ROW_KEY))
  ) {
    throw new ApiError('VALIDATION_FAILED');
  }
  const card = await overviewCard(db, { ...req, ...at }, person.readable);
  const measure = req.figure === 'aside' ? card.aside : card.measure;
  if (measure === undefined) throw new ApiError('VALIDATION_FAILED');
  const allowed = await person.readable(measurePermission(measure));
  const storeIds = req.storeId === undefined ? allowed : [req.storeId];
  if (storeIds.length === 0 || storeIds.some((id) => !allowed.includes(id))) {
    throw new ApiError('PERMISSION_DENIED');
  }
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name'])
    .where('id', 'in', [...storeIds])
    .orderBy('name')
    .execute();
  const listed = await listOf(db, measure, {
    storeIds,
    stores: new Map(stores.map((store) => [store.id, store.name])),
    fromMs: dayStart(card.from),
    beforeMs: dayStart(card.to) + DAY_MS,
    by: card.by,
    row: req.row ?? null,
    readable: person.readable,
    rolesIn: person.rolesIn,
    now: at.now,
  });
  const { table, cut } = recordsTable(listed, {
    oneStore: stores.length === 1 || (card.by === 'store' && req.row !== undefined),
    onePerson: card.by === 'technician' && req.row !== undefined,
    oneThing: false,
    deviceStoreId: at.deviceStoreId,
  });
  return { from: card.from, to: card.to, stores, table, cut };
}
