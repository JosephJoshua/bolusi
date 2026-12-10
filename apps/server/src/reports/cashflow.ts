// Pembukuan › Arus kas: the money in the drawers and accounts at the start of the days, what came
// in and went out by what it was for, and what was left at the end. Each Kas record's money lines
// are put to the line of what was on its other side (money/postings.ts); money moved between the
// stores' own drawers and accounts is no flow. Read as Laba rugi is (`inventory.read_cost`).
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { CASH_ACCOUNT, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { ledgerLines } from './ledger.js';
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
  'flow.cash',
  'flow.started',
  'flow.other',
] as const satisfies readonly ReportTerm[];
type Flow = (typeof FLOWS)[number];

/** The flow a record's money went to, by the ledger account on its other side. */
const FLOW_OF_ACCOUNT: Readonly<Record<string, Flow>> = {
  [SYSTEM_ACCOUNT.receivable]: 'flow.customers',
  [SYSTEM_ACCOUNT.salesRevenue]: 'flow.customers',
  [SYSTEM_ACCOUNT.serviceRevenue]: 'flow.customers',
  [SYSTEM_ACCOUNT.otherIncome]: 'flow.otherIncome',
  [SYSTEM_ACCOUNT.ownerCapital]: 'flow.ownerIn',
  [SYSTEM_ACCOUNT.ownerDraw]: 'flow.ownerOut',
  [SYSTEM_ACCOUNT.expense]: 'flow.costs',
  [SYSTEM_ACCOUNT.salaries]: 'flow.salaries',
  [SYSTEM_ACCOUNT.staffAdvances]: 'flow.advances',
  [SYSTEM_ACCOUNT.payable]: 'flow.suppliers',
  [SYSTEM_ACCOUNT.gudangPayable]: 'flow.gudang',
  [SYSTEM_ACCOUNT.cashOverShort]: 'flow.cash',
  // The owners' guided entries (money books.ts).
  [SYSTEM_ACCOUNT.equipment]: 'flow.equipment',
  [SYSTEM_ACCOUNT.loanPayable]: 'flow.loans',
  [SYSTEM_ACCOUNT.interest]: 'flow.loans',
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
    .selectFrom(ledgerLines(db))
    .select(sql<string>`COALESCE(SUM(debit - credit), 0)`.as('balance'))
    .where('storeId', 'in', [...ids])
    .where(isMoney)
    .where('at', '<', String(at))
    .executeTakeFirst();
  return Number(row?.balance ?? 0);
}

async function flowsIn(db: TenantDb, ids: readonly string[], period: Period) {
  const rows = await db
    .with('m', (q) =>
      q
        .selectFrom(ledgerLines(db))
        .select(['entryId', sql<string>`SUM(debit - credit)`.as('amount')])
        .where('storeId', 'in', [...ids])
        .where(isMoney)
        .where('at', '>=', String(period.fromMs))
        .where('at', '<', String(period.beforeMs))
        .groupBy('entryId')
        .having(sql<boolean>`SUM(debit - credit) <> 0`),
    )
    .with('c', (q) =>
      q
        .selectFrom(ledgerLines(db))
        .select(['entryId', sql<string>`MIN(account)`.as('other')])
        .where(sql<boolean>`NOT ${isMoney}`)
        .where('entryId', 'in', (sub) => sub.selectFrom('m').select('entryId'))
        .groupBy('entryId'),
    )
    .selectFrom('m')
    .leftJoin('c', 'c.entryId', 'm.entryId')
    .select(['c.other', sql<string>`SUM(m.amount)`.as('amount')])
    .groupBy('c.other')
    .execute();
  const flows = new Map<ReportTerm, number>(FLOWS.map((flow) => [flow, 0]));
  for (const row of rows) {
    // A move between the stores' own drawers and accounts nets to nothing, so it is no row here.
    // Money that changed with no other side named still flowed: it counts as other, so what was
    // left is always the money Neraca holds.
    const flow = (row.other === null ? undefined : FLOW_OF_ACCOUNT[row.other]) ?? 'flow.other';
    flows.set(flow, flows.get(flow)! + Number(row.amount));
  }
  return flows;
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
