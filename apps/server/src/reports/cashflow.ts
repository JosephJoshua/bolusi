// Pembukuan › Arus kas: the money in the drawers and accounts at the start of the days, what came
// in and went out by what it was for, and what was left at the end. Each Kas record's money lines
// are put to the line of what was on its other side (money/postings.ts); money moved between the
// stores' own drawers and accounts is no flow. Read as Laba rugi is (`inventory.read_cost`).
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { CASH_ACCOUNT, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { dayOf } from '../ai/catalog.js';
import { ledgerLines, STAFF_DUES } from './ledger.js';
import { profitStores } from './profit.js';
import { tableOf, type Period, type ReportScope } from './tables.js';

/** The flow lines, in the order Arus kas lists them. */
const FLOWS = [
  'flow.customers',
  'flow.otherIncome',
  'flow.ownerIn',
  'flow.ownerOut',
  'flow.costs',
  'flow.salaries',
  'flow.advances',
  'flow.suppliers',
  'flow.gudang',
  'flow.equipment',
  'flow.loans',
  'flow.tax',
  'flow.cash',
  'flow.started',
  'flow.other',
] as const satisfies readonly ReportTerm[];
type Flow = (typeof FLOWS)[number];

export const isFlow = (term: string): boolean => (FLOWS as readonly string[]).includes(term);

/** The flow a record's money went to, by the ledger account on its other side. */
const FLOW_OF_ACCOUNT: Readonly<Record<string, Flow>> = {
  [SYSTEM_ACCOUNT.receivable]: 'flow.customers',
  [SYSTEM_ACCOUNT.salesRevenue]: 'flow.customers',
  [SYSTEM_ACCOUNT.serviceRevenue]: 'flow.customers',
  [SYSTEM_ACCOUNT.otherIncome]: 'flow.otherIncome',
  [SYSTEM_ACCOUNT.ownerCapital]: 'flow.ownerIn',
  [SYSTEM_ACCOUNT.ownerDraw]: 'flow.ownerOut',
  [SYSTEM_ACCOUNT.expense]: 'flow.costs',
  [SYSTEM_ACCOUNT.repairSupplies]: 'flow.costs',
  [STAFF_DUES]: 'flow.costs',
  // Rent paid months ahead left the drawer or bank once.
  [SYSTEM_ACCOUNT.prepaidCosts]: 'flow.costs',
  [SYSTEM_ACCOUNT.bankFees]: 'flow.costs',
  [SYSTEM_ACCOUNT.salaries]: 'flow.salaries',
  [SYSTEM_ACCOUNT.staffAdvances]: 'flow.advances',
  [SYSTEM_ACCOUNT.payable]: 'flow.suppliers',
  [SYSTEM_ACCOUNT.gudangPayable]: 'flow.gudang',
  [SYSTEM_ACCOUNT.cashOverShort]: 'flow.cash',
  // The owners' guided entries (money books.ts).
  [SYSTEM_ACCOUNT.equipment]: 'flow.equipment',
  [SYSTEM_ACCOUNT.loanPayable]: 'flow.loans',
  [SYSTEM_ACCOUNT.interest]: 'flow.loans',
  [SYSTEM_ACCOUNT.incomeTax]: 'flow.tax',
  // A bank account's balance when Bolusi started, entered later: money already there.
  [SYSTEM_ACCOUNT.openingBalance]: 'flow.started',
};

const isMoney = sql<boolean>`(account = ${CASH_ACCOUNT} OR account LIKE 'account:%')`;

export async function moneyBefore(
  db: TenantDb,
  ids: readonly string[],
  at: number,
): Promise<number> {
  const row = await db
    .selectFrom(ledgerLines())
    .select(sql<string>`COALESCE(SUM(debit - credit), 0)`.as('balance'))
    .where('storeId', 'in', [...ids])
    .where(isMoney)
    .where('at', '<', String(at))
    .executeTakeFirst();
  return Number(row?.balance ?? 0);
}

/** Money that moved on one store day for one flow: in positive, out negative. */
export interface DayFlow {
  /** `2026-12-31`. */
  readonly day: string;
  readonly flow: Flow;
  readonly amount: number;
  /**
   * Paid for a Biaya rutin or several months at once, a loan's monthly instalment or an outside technician's repair, so known ahead rather than usual. A
   * repair another of these stores did is neither: what one paid, the other took in.
   */
  readonly known: boolean;
}

/** The flow of a record by the account on its other side: `other` when none is named. */
const flowOf = (other: string | null): Flow =>
  (other === null ? undefined : FLOW_OF_ACCOUNT[other]) ?? 'flow.other';

/** Every record that moved the stores' money over the days (`m`), with its other side (`c`). */
const moneyRecords = (
  db: TenantDb,
  ids: readonly string[],
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
) =>
  db
    .with('m', (q) =>
      q
        .selectFrom(ledgerLines())
        .select([
          'entryId',
          sql<string>`SUM(debit - credit)`.as('amount'),
          sql<string>`MIN(at)`.as('at'),
          sql<string>`MIN(store_id::text)`.as('storeId'),
        ])
        .where('storeId', 'in', [...ids])
        .where(isMoney)
        .where('at', '>=', String(period.fromMs))
        .where('at', '<', String(period.beforeMs))
        .groupBy('entryId')
        // A move between the stores' own drawers and accounts nets to nothing: no flow.
        .having(sql<boolean>`SUM(debit - credit) <> 0`),
    )
    .with('c', (q) =>
      q
        .selectFrom(ledgerLines())
        // A payout's own side is its pay; what it held back beside moved no money.
        .select([
          'entryId',
          sql<string>`COALESCE(MIN(account) FILTER (WHERE account <> ${STAFF_DUES}), ${STAFF_DUES})`.as(
            'other',
          ),
        ])
        .where(sql<boolean>`NOT ${isMoney}`)
        .where('entryId', 'in', (sub) => sub.selectFrom('m').select('entryId'))
        .groupBy('entryId'),
    );

/** Every flow of the stores' money over the days, by store day. */
export async function dayFlows(
  db: TenantDb,
  ids: readonly string[],
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
): Promise<DayFlow[]> {
  const rows = await moneyRecords(db, ids, period)
    .selectFrom('m')
    .leftJoin('c', 'c.entryId', 'm.entryId')
    .select([
      dayOf(sql.ref('m.at')).as('day'),
      'c.other',
      sql<boolean>`EXISTS (SELECT 1 FROM money_recurring_settled s WHERE s.entry_id = m.entry_id)
        OR EXISTS (SELECT 1 FROM money_entries e WHERE e.id = m.entry_id AND e.cost_months > 1)
        OR EXISTS (
          SELECT 1 FROM money_owner_entries p JOIN money_owner_entries l ON l.id = p.loan_id
          WHERE p.id = m.entry_id AND l.due_day IS NOT NULL)
        OR EXISTS (
          SELECT 1 FROM money_entries e
            JOIN repair_outside_jobs j ON j.id = e.related_entry_id
            LEFT JOIN repair_store_jobs s ON s.id = j.store_job_id
          WHERE e.id = m.entry_id AND e.kind = 'cash_moved'
            AND (s.to_store_id IS NULL OR s.to_store_id <> ALL(${[...ids]}::uuid[])))`.as('known'),
      sql<string>`SUM(m.amount)`.as('amount'),
    ])
    .groupBy([sql`1`, 'c.other', sql`3`])
    .execute();
  return rows.map((row) => ({
    day: row.day,
    // Money that changed with no other side named still flowed: it counts as other, so what was
    // left is always the money Neraca holds.
    flow: flowOf(row.other),
    amount: Number(row.amount),
    known: row.known,
  }));
}

/**
 * What these stores paid a Gudang among them over the days (below zero). No Gudang keeps a drawer, so
 * read as one business it went to the owner, as neraca saldo has it (accountant.ts).
 */
async function paidWithin(db: TenantDb, ids: readonly string[], period: Period): Promise<number> {
  const row = await db
    .selectFrom(ledgerLines())
    .innerJoin('purchasingGudangPayments as p', 'p.id', 'l.entryId')
    .select(sql<string>`COALESCE(SUM(l.debit - l.credit), 0)`.as('paid'))
    .where('l.storeId', 'in', [...ids])
    .where('p.gudangId', 'in', [...ids])
    .where(isMoney)
    .where('l.at', '>=', String(period.fromMs))
    .where('l.at', '<', String(period.beforeMs))
    .executeTakeFirst();
  return Number(row?.paid ?? 0);
}

/**
 * Cash said to be handed to the owner that never reached them, once it became a kasbon or a loss
 * (money `settledFrom`): no drawer moves again, but what left it was for that, not for the owner.
 */
async function neverReachedOwner(
  db: TenantDb,
  ids: readonly string[],
  period: Period,
): Promise<
  {
    readonly entryId: string;
    readonly storeId: string;
    readonly at: number;
    readonly flow: Flow;
    readonly amount: number;
  }[]
> {
  const owner = SYSTEM_ACCOUNT.ownerDraw;
  const rows = await db
    .selectFrom(ledgerLines())
    .select([
      'entryId',
      sql<string>`MIN(store_id::text)`.as('storeId'),
      sql<string>`MIN(at)`.as('at'),
      sql<string>`SUM(credit - debit) FILTER (WHERE account = ${owner})`.as('amount'),
      sql<string>`MIN(account) FILTER (WHERE account <> ${owner})`.as('other'),
    ])
    .where('storeId', 'in', [...ids])
    .where('at', '>=', String(period.fromMs))
    .where('at', '<', String(period.beforeMs))
    .groupBy('entryId')
    .having(sql<boolean>`BOOL_OR(account = ${owner}) AND NOT BOOL_OR${isMoney}`)
    .execute();
  return rows.map((row) => ({
    entryId: row.entryId,
    storeId: row.storeId,
    at: Number(row.at),
    flow: flowOf(row.other),
    amount: Number(row.amount),
  }));
}

/** One record of the stores' money in a flow: money in above zero, out below. */
export interface FlowRecord {
  readonly entryId: string;
  readonly storeId: string;
  readonly at: number;
  readonly flow: Flow;
  readonly amount: number;
}

/** The records `flowsIn` adds up, each in the flow it is counted in. */
export async function flowRecords(
  db: TenantDb,
  ids: readonly string[],
  period: Period,
): Promise<FlowRecord[]> {
  const rows = await moneyRecords(db, ids, period)
    .selectFrom('m')
    .leftJoin('c', 'c.entryId', 'm.entryId')
    .leftJoin('purchasingGudangPayments as p', (join) =>
      join.onRef('p.id', '=', 'm.entryId').on('p.gudangId', 'in', [...ids]),
    )
    .select(['m.entryId', 'm.storeId', 'm.at', 'm.amount', 'c.other', 'p.id as within'])
    .execute();
  const moved = rows.map((row) => ({
    entryId: row.entryId,
    storeId: row.storeId,
    at: Number(row.at),
    flow: row.within === null ? flowOf(row.other) : ('flow.ownerOut' as const),
    amount: Number(row.amount),
  }));
  const settled = (await neverReachedOwner(db, ids, period)).flatMap((one) => [
    { ...one, flow: 'flow.ownerOut' as const },
    { ...one, amount: -one.amount },
  ]);
  return [...moved, ...settled];
}

async function flowsIn(db: TenantDb, ids: readonly string[], period: Period) {
  const flows = new Map<ReportTerm, number>(FLOWS.map((flow) => [flow, 0]));
  for (const { flow, amount } of await dayFlows(db, ids, period)) {
    flows.set(flow, flows.get(flow)! + amount);
  }
  const drawn = await paidWithin(db, ids, period);
  flows.set('flow.gudang', flows.get('flow.gudang')! - drawn);
  flows.set('flow.ownerOut', flows.get('flow.ownerOut')! + drawn);
  for (const { flow, amount } of await neverReachedOwner(db, ids, period)) {
    flows.set('flow.ownerOut', flows.get('flow.ownerOut')! + amount);
    flows.set(flow, flows.get(flow)! - amount);
  }
  return flows;
}

/** What each drawer and account holds at `at`, by its ledger account; one with nothing is left out. */
export async function moneyByAccount(
  db: TenantDb,
  ids: readonly string[],
  at: number,
): Promise<{ readonly account: string; readonly balance: number }[]> {
  const rows = await db
    .selectFrom(ledgerLines())
    .select(['account', sql<string>`SUM(debit - credit)`.as('balance')])
    .where('storeId', 'in', [...ids])
    .where(isMoney)
    .where('at', '<', String(at))
    .groupBy('account')
    .having(sql<boolean>`SUM(debit - credit) <> 0`)
    .orderBy('account')
    .execute();
  return rows.map((row) => ({ account: row.account, balance: Number(row.balance) }));
}

/** Arus kas: what there was, each flow in and out, and (the total) what was left. */
export async function cashflowReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const { ids } = await profitStores(scope);
  if (ids.length === 0) return [];
  const counted = async (period: Period) => {
    const lines = await flowsIn(db, ids, period);
    lines.set('flow.opening', await moneyBefore(db, ids, period.fromMs));
    return lines;
  };
  const now = await counted(scope.now);
  const before = await counted(scope.before);
  const shown: ReportTerm[] = [
    'flow.opening',
    ...FLOWS.filter((flow) => now.get(flow) !== 0 || before.get(flow) !== 0),
  ];
  const table = tableOf({
    id: 'cashflow',
    label: { id: 'line', unit: 'text', compares: false },
    rows: shown.map((term) => ({ key: term, label: '', term })),
    total: true,
    columns: [
      {
        column: { id: 'amount', unit: 'rupiah', compares: true },
        now,
        before,
      },
    ],
  });
  // Added up, what there was and every flow give what was left.
  return [
    { ...table, total: table.total === null ? null : { ...table.total, term: 'flow.closing' } },
  ];
}
