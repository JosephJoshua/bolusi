// Pembukuan › Neraca ("Harta, utang dan modal"): what the stores held and owed at the end of the
// days, beside the end of the days before, read from what they already record. Harta: money in
// the drawers and accounts, Bayar nanti still owed, kasbon still out, stock and Rusak at their
// moving average, money paid to suppliers ahead of their bills, equipment less what it has worn
// down. Utang: supplier bills, parts counted in before their bill, loans, BPJS
// and PPh 21 held back of pay, DP paid ahead, customers' deposits. What is left is the owner's. A store and its Gudang owe each other harga
// kirim; several stores read together are one business, so what they owe each other is left out and
// their parts stand at what the business paid for them (a Gudang's cost, not its harga kirim), as
// Laba rugi counts them. Parts on the road to another store are still the sender's. Needs the buy
// prices (`inventory.read_cost`), as Laba rugi does.
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import {
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  SYSTEM_ACCOUNT,
  wornDown,
} from '@bolusi/modules/money';
import { heldIn } from '@bolusi/modules/inventory';
import { keptCustomerSql } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { gudangBalances, standingBills, supplierCreditAt } from '../ai/catalog.js';
import { equipmentOf, heldPartsAt, stockJournalOf, openDeliveriesAt } from '../ai/profit.js';
import { ledgerLines, STAFF_DUES } from './ledger.js';
import { profitStores } from './profit.js';
import { tableOf, type Period, type ReportScope } from './tables.js';

export interface Standing {
  readonly assets: Map<ReportTerm, number>;
  readonly debts: Map<ReportTerm, number>;
}

/** Money, kasbon, equipment and loans at each moment, from one read of the ledger. */
async function ledgerAt(db: TenantDb, ids: readonly string[], moments: readonly number[]) {
  const rows = await db
    .selectFrom(ledgerLines())
    .select([
      sql<string>`CASE WHEN account = ${CASH_ACCOUNT} OR account LIKE 'account:%' THEN 'money' ELSE account END`.as(
        'kind',
      ),
      ...moments.map((at, index) =>
        sql<string>`SUM(debit - credit) FILTER (WHERE at < ${String(at)})`.as(`b${index}`),
      ),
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
          STAFF_DUES,
        ]),
      ]),
    )
    .where('at', '<', String(Math.max(...moments)))
    .groupBy(sql`1`)
    .execute();
  return moments.map(
    (_, index) =>
      new Map(
        rows.map((row) => {
          const balance = (row as Record<string, string | null>)[`b${index}`] ?? null;
          return [row.kind, Number(balance ?? 0)] as const;
        }),
      ),
  );
}

/**
 * What store costs paid for months not begun by the end of the last day shown (cost-months.ts), as
 * Laba rugi counts the months of those days.
 */
async function prepaidAt(db: TenantDb, ids: readonly string[], beforeMs: number): Promise<number> {
  const row = await db
    .selectFrom('moneyLines')
    .select(sql<string>`COALESCE(SUM(debit - credit), 0)`.as('balance'))
    .where('storeId', 'in', [...ids])
    .where('account', '=', SYSTEM_ACCOUNT.prepaidCosts)
    .where('at', '<', String(beforeMs))
    .executeTakeFirst();
  return Number(row?.balance ?? 0);
}

/**
 * Customers' documents at each moment: what they still owe, what they paid ahead on a servisan or
 * sale (DP), and what they left as a deposit to buy from later (Titipan). One pass over the
 * documents serves every moment.
 */
async function receivablesAt(db: TenantDb, ids: readonly string[], moments: readonly number[]) {
  const documents = db
    .selectFrom('moneyLines')
    .select([
      sql<boolean>`COALESCE(document_kind = ${DEPOSIT_DOCUMENT_KIND}, false)`.as('deposit'),
      ...moments.map((at, index) =>
        sql<string>`COALESCE(SUM(debit - credit) FILTER (WHERE at < ${String(at)}), 0)`.as(
          `b${index}`,
        ),
      ),
    ])
    .where('storeId', 'in', [...ids])
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('at', '<', String(Math.max(...moments)))
    // A customer recorded twice and joined has one Titipan over all their records.
    .groupBy(['storeId', 'documentKind', sql`COALESCE(${keptCustomerSql('documentId')}, entry_id)`])
    .as('d');
  const row = await db
    .selectFrom(documents)
    .select(
      moments.flatMap((_, index) => {
        const balance = sql.ref(`b${index}`);
        return [
          sql<string>`COALESCE(SUM(CASE WHEN ${balance} > 0 THEN ${balance} END), 0)`.as(
            `owed${index}`,
          ),
          sql<string>`COALESCE(SUM(CASE WHEN ${balance} < 0 AND NOT deposit THEN -${balance} END), 0)`.as(
            `ahead${index}`,
          ),
          sql<string>`COALESCE(SUM(CASE WHEN ${balance} < 0 AND deposit THEN -${balance} END), 0)`.as(
            `held${index}`,
          ),
        ];
      }),
    )
    .executeTakeFirst();
  const read = (name: string) => Number((row as Record<string, string> | undefined)?.[name] ?? 0);
  return moments.map((_, index) => ({
    owed: read(`owed${index}`),
    ahead: read(`ahead${index}`),
    held: read(`held${index}`),
  }));
}

/** Neraca at the end of each period: the stores' history read once for all of them. */
export async function standingsAt(
  db: TenantDb,
  scope: ReportScope,
  ids: readonly string[],
  combined: boolean,
  periods: readonly Period[],
): Promise<Standing[]> {
  const moments = periods.map((period) => Math.min(period.beforeMs, scope.nowMs));
  const ledgers = await ledgerAt(db, ids, moments);
  const customers = await receivablesAt(db, ids, moments);
  const helds = await heldPartsAt(db, ids, moments, { combined });
  const deliveries = await openDeliveriesAt(db, ids, moments, { combined });
  const { entries } = await stockJournalOf(db, ids, { combined });
  const neverBilled = entries.filter((entry) => entry.kind === 'unbilled');
  const out: Standing[] = [];
  for (const [index, period] of periods.entries()) {
    const at = moments[index]!;
    const ledger = ledgers[index]!;
    const held = helds[index]!;
    const owedBy = customers[index]!;
    const stock = held.reduce((sum, part) => sum + (part.worth ?? 0), 0);
    // Rusak pieces still cost what they cost until a count writes them off or a supplier takes
    // them (inventory stock-journal.ts): Harta, apart from the usable stock.
    const rusak = held.reduce((sum, part) => sum + part.value - (part.worth ?? 0), 0);
    const bills = (await standingBills(db, ids, at)).reduce((sum, bill) => sum + bill.owed, 0);
    // Worn down to the end of the last day shown, as Laba rugi counts it, so the two agree all day.
    const worn = (await equipmentOf(db, ids, at)).reduce(
      (sum, equipment) => sum + wornDown(equipment, period.beforeMs),
      0,
    );
    const gudang = await gudangBalances(db, ids, at);
    const dues = -(ledger.get(STAFF_DUES) ?? 0);
    const prepaid = await prepaidAt(db, ids, period.beforeMs);
    out.push({
      assets: new Map<ReportTerm, number>([
        ['asset.money', ledger.get('money') ?? 0],
        ['asset.receivable', owedBy.owed],
        ['asset.advances', ledger.get(SYSTEM_ACCOUNT.staffAdvances) ?? 0],
        // Rent and other costs paid for months still to come.
        ['asset.prepaid', prepaid],
        // More paid over for BPJS and PPh 21 than was held back here: theirs to set off later.
        ['asset.staffDues', Math.max(0, -dues)],
        ['asset.stock', stock],
        ['asset.rusak', rusak],
        ['asset.returns', heldIn(entries, 'returns', at)],
        // Sent to another store and not counted in there yet.
        ['asset.transit', heldIn(entries, 'transit', at)],
        // Paid to suppliers ahead of their bills or of Titip jual pieces going, and credit notes not
        // used yet: theirs to deliver.
        ['asset.suppliers', await supplierCreditAt(db, ids, at)],
        // On a nota but not counted in yet: owed for among the bills, so theirs to receive.
        ['asset.awaited', deliveries[index]!.awaited],
        // Equipment at what it cost, less what it has worn down so far.
        ['asset.equipment', (ledger.get(SYSTEM_ACCOUNT.equipment) ?? 0) - worn],
        // Owed to the stores' Gudang, plus what the stores paid other Gudangs ahead of their goods.
        ['asset.gudang', gudang.owed],
      ]),
      debts: new Map<ReportTerm, number>([
        ['debt.suppliers', bills],
        // Parts counted in whose nota is not recorded yet: bought, so owed, at what they added, less
        // those that went back and are never billed.
        [
          'debt.unbilled',
          Math.max(0, deliveries[index]!.unbilled - heldIn(neverBilled, 'suppliers', at)),
        ],
        // Held back of pay, and the store's BPJS share, not paid over yet (ledger.ts).
        ['debt.staffDues', Math.max(0, dues)],
        ['debt.loans', -(ledger.get(SYSTEM_ACCOUNT.loanPayable) ?? 0)],
        ['debt.deposits', owedBy.ahead],
        ['debt.customerDeposits', owedBy.held],
        ['debt.gudang', gudang.owes],
      ]),
    });
  }
  return out;
}

const sum = (map: ReadonlyMap<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);

/** Neraca: Harta and Utang line by line, then what is the owner's. */
export async function balanceReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const { ids, combined } = await profitStores(scope);
  if (ids.length === 0) return [];
  const [now, before] = (await standingsAt(db, scope, ids, combined, [
    scope.now,
    scope.before,
  ])) as [Standing, Standing];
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
