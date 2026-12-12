// Pembukuan › Neraca ("Harta, utang dan modal"): what the stores held and owed at the end of the
// days, beside the end of the days before, read from what they already record. Harta: money in
// the drawers and accounts, Bayar nanti still owed, kasbon still out, stock and Rusak at their
// moving average, money paid to suppliers ahead of their bills, equipment less what it has worn
// down. Utang: supplier bills, parts counted in before their bill, loans, DP paid ahead,
// customers' deposits. What is left is the owner's. A store and its Gudang owe each other harga
// kirim; several stores read together are one business, so that is left out. Needs the buy prices
// (`inventory.read_cost`), as Laba rugi does.
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import {
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  SYSTEM_ACCOUNT,
  wornDown,
} from '@bolusi/modules/money';
import { sql } from 'kysely';

import { measureRows, paidAheadToGudangs, standingBills, supplierCreditAt } from '../ai/catalog.js';
import { equipmentOf, heldParts, partsOutOnReturns, unbilledDeliveries } from '../ai/profit.js';
import { ledgerLines } from './ledger.js';
import { profitStores } from './profit.js';
import { tableOf, type Period, type ReportScope } from './tables.js';

export interface Standing {
  readonly assets: Map<ReportTerm, number>;
  readonly debts: Map<ReportTerm, number>;
}

async function ledgerAt(db: TenantDb, ids: readonly string[], at: number) {
  const rows = await db
    .selectFrom(ledgerLines(db))
    .select([
      sql<string>`CASE WHEN account = ${CASH_ACCOUNT} OR account LIKE 'account:%' THEN 'money' ELSE account END`.as(
        'kind',
      ),
      sql<string>`SUM(debit - credit)`.as('balance'),
    ])
    .where('storeId', 'in', [...ids])
    .where((eb) =>
      eb.or([
        eb('account', '=', CASH_ACCOUNT),
        eb('account', 'like', 'account:%'),
        eb('account', 'in', [
          SYSTEM_ACCOUNT.staffAdvances,
          SYSTEM_ACCOUNT.equipment,
          SYSTEM_ACCOUNT.loanPayable,
        ]),
      ]),
    )
    .where('at', '<', String(at))
    .groupBy(sql`1`)
    .execute();
  return new Map(rows.map((row) => [row.kind, Number(row.balance)] as const));
}

/**
 * Customers' documents at `at`: what they still owe, what they paid ahead on a servisan or sale
 * (DP), and what they left as a deposit to buy from later (Titipan).
 */
async function receivablesAt(db: TenantDb, ids: readonly string[], at: number) {
  const row = await db
    .selectFrom(
      db
        .selectFrom('moneyLines')
        .select([
          sql<boolean>`COALESCE(document_kind = ${DEPOSIT_DOCUMENT_KIND}, false)`.as('deposit'),
          sql<string>`SUM(debit - credit)`.as('balance'),
        ])
        .where('storeId', 'in', [...ids])
        .where('account', '=', SYSTEM_ACCOUNT.receivable)
        .where('at', '<', String(at))
        .groupBy(['storeId', 'documentKind', sql`COALESCE(document_id, entry_id)`])
        .as('d'),
    )
    .select([
      sql<string>`COALESCE(SUM(CASE WHEN balance > 0 THEN balance END), 0)`.as('owed'),
      sql<string>`COALESCE(SUM(CASE WHEN balance < 0 AND NOT deposit THEN -balance END), 0)`.as(
        'ahead',
      ),
      sql<string>`COALESCE(SUM(CASE WHEN balance < 0 AND deposit THEN -balance END), 0)`.as('held'),
    ])
    .executeTakeFirst();
  return {
    owed: Number(row?.owed ?? 0),
    ahead: Number(row?.ahead ?? 0),
    held: Number(row?.held ?? 0),
  };
}

export async function standingAt(
  db: TenantDb,
  scope: ReportScope,
  ids: readonly string[],
  combined: boolean,
  period: Period,
): Promise<Standing> {
  const at = Math.min(period.beforeMs, scope.nowMs);
  const ledger = await ledgerAt(db, ids, at);
  const customers = await receivablesAt(db, ids, at);
  const held = await heldParts(db, ids, at);
  const stock = held.reduce((sum, part) => sum + (part.worth ?? 0), 0);
  // Rusak pieces still cost what they cost until a count writes them off or a supplier takes them
  // (stock-profit.ts): Harta, apart from the usable stock.
  const rusak = held.reduce((sum, part) => sum + part.value - (part.worth ?? 0), 0);
  const bills = (await standingBills(db, ids, at)).reduce((sum, bill) => sum + bill.owed, 0);
  // Worn down to the end of the last day shown, as Laba rugi counts it, so the two agree all day.
  const worn = (await equipmentOf(db, ids, at)).reduce(
    (sum, equipment) => sum + wornDown(equipment, period.beforeMs),
    0,
  );
  const internal = async (measure: 'purchasing.gudangOwed' | 'inventory.owedToGudang') =>
    combined
      ? 0
      : (
          await measureRows(db, measure, {
            storeIds: ids,
            fromMs: period.fromMs,
            beforeMs: at,
            by: 'total',
            readable: () => Promise.resolve([...ids]),
            now: scope.nowMs,
          })
        ).reduce((sum, row) => sum + row.value, 0);
  return {
    assets: new Map<ReportTerm, number>([
      ['asset.money', ledger.get('money') ?? 0],
      ['asset.receivable', customers.owed],
      ['asset.advances', ledger.get(SYSTEM_ACCOUNT.staffAdvances) ?? 0],
      ['asset.stock', stock],
      ['asset.rusak', rusak],
      ['asset.returns', await partsOutOnReturns(db, ids, at)],
      // Paid to suppliers ahead of their bills, and credit notes not used yet: theirs to deliver.
      ['asset.suppliers', await supplierCreditAt(db, ids, at)],
      // Equipment at what it cost, less what it has worn down so far.
      ['asset.equipment', (ledger.get(SYSTEM_ACCOUNT.equipment) ?? 0) - worn],
      // Owed to the stores' Gudang, plus what the stores paid other Gudangs ahead of their goods.
      [
        'asset.gudang',
        (await internal('inventory.owedToGudang')) +
          (combined ? 0 : await paidAheadToGudangs(db, ids, at)),
      ],
    ]),
    debts: new Map<ReportTerm, number>([
      ['debt.suppliers', bills],
      // Parts counted in whose nota is not recorded yet: bought, so owed, at what they added.
      ['debt.unbilled', await unbilledDeliveries(db, ids, at)],
      ['debt.loans', -(ledger.get(SYSTEM_ACCOUNT.loanPayable) ?? 0)],
      ['debt.deposits', customers.ahead],
      ['debt.customerDeposits', customers.held],
      ['debt.gudang', await internal('purchasing.gudangOwed')],
    ]),
  };
}

const sum = (map: ReadonlyMap<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);

/** Neraca: Harta and Utang line by line, then what is the owner's. */
export async function balanceReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const { ids, combined } = await profitStores(scope);
  if (ids.length === 0) return [];
  const now = await standingAt(db, scope, ids, combined, scope.now);
  const before = await standingAt(db, scope, ids, combined, scope.before);
  const section = (
    id: 'assets' | 'debts',
    pick: (standing: Standing) => Map<ReportTerm, number>,
  ): ReportTable => {
    // A line that is nothing at both ends is left out; the first always stays.
    const terms = [...pick(now).keys()].filter(
      (term, index) => index === 0 || pick(now).get(term) !== 0 || pick(before).get(term) !== 0,
    );
    const table = tableOf({
      id,
      label: { id: 'line', unit: 'text', compares: false },
      rows: terms.map((term) => ({ key: term, label: '', term })),
      total: true,
      snapshot: true,
      columns: [
        {
          column: { id: 'amount', unit: 'rupiah', compares: true },
          now: pick(now),
          before: pick(before),
        },
      ],
    });
    const total = id === 'assets' ? 'assetsTotal' : 'debtsTotal';
    return { ...table, total: table.total === null ? null : { ...table.total, term: total } };
  };
  // What is the owner's, worked out where it can be seen: Harta less Utang.
  const equity = (standing: Standing) =>
    new Map([
      ['assetsTotal', sum(standing.assets)],
      ['debtsTotal', -sum(standing.debts)],
    ]);
  const owners = tableOf({
    id: 'equity',
    label: { id: 'line', unit: 'text', compares: false },
    rows: [
      { key: 'assetsTotal', label: '', term: 'assetsTotal' },
      { key: 'debtsTotal', label: '', term: 'debtsTotal' },
    ],
    total: true,
    snapshot: true,
    columns: [
      {
        column: { id: 'amount', unit: 'rupiah', compares: true },
        now: equity(now),
        before: equity(before),
      },
    ],
  });
  return [
    section('assets', (standing) => standing.assets),
    section('debts', (standing) => standing.debts),
    { ...owners, total: owners.total === null ? null : { ...owners.total, term: 'equity.owner' } },
  ];
}
