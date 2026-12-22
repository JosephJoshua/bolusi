// Pembukuan › Untuk akuntan: the neraca saldo an accountant asks for, read only, from the same
// figures as Neraca and Laba rugi. Harta, utang and the owner's money in and out stand at the end
// of the days; income and costs are those of the days. What is left balances it: the owner's
// opening money, the profit of earlier days, and the balances entered as Bolusi started.
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { CASH_ACCOUNT, PROFIT_LINES, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { standingsAt } from './balance.js';
import { ledgerLines } from './ledger.js';
import { profitStores, summed } from './profit.js';
import { tableOf, type ReportScope } from './tables.js';

interface Line {
  readonly key: string;
  readonly label: string;
  readonly term?: ReportTerm;
  /** Debit positive, credit negative. */
  readonly balance: number;
}

/** Each drawer and account's balance, and the owner's money in and out, at `at`. */
async function ledgerBalances(db: TenantDb, ids: readonly string[], at: number) {
  const rows = await db
    .selectFrom(ledgerLines(db))
    .leftJoin('moneyAccounts as a', (join) =>
      join.on(sql<boolean>`l.account = 'account:' || a.id::text`),
    )
    .select(['l.account', 'a.name', sql<string>`SUM(l.debit - l.credit)`.as('balance')])
    .where('l.storeId', 'in', [...ids])
    .where((eb) =>
      eb.or([
        eb('l.account', '=', CASH_ACCOUNT),
        eb('l.account', 'like', 'account:%'),
        eb('l.account', 'in', [SYSTEM_ACCOUNT.ownerCapital, SYSTEM_ACCOUNT.ownerDraw]),
      ]),
    )
    .where('l.at', '<', String(at))
    .groupBy(['l.account', 'a.name'])
    .orderBy('l.account')
    .execute();
  return rows.map((row) => ({
    account: row.account,
    name: row.name,
    balance: Number(row.balance),
  }));
}

/**
 * Money any store paid the Gudangs among `ids` (Bayar ke Gudang) before `at`, less what was cancelled:
 * no Gudang keeps a drawer, so it went to the owner. Read as one with the payer, it left the books;
 * read as the Gudang alone, it settled what the store owed. Either way it is the owner's draw.
 */
async function paidToGudangs(db: TenantDb, ids: readonly string[], at: number): Promise<number> {
  const row = await db
    .selectFrom(ledgerLines(db))
    .innerJoin('purchasingGudangPayments as p', 'p.id', 'l.entryId')
    .select(sql<string>`COALESCE(SUM(l.debit - l.credit), 0)`.as('paid'))
    .where('p.gudangId', 'in', [...ids])
    .where('l.account', '=', SYSTEM_ACCOUNT.gudangPayable)
    .where('l.at', '<', String(at))
    .executeTakeFirst();
  return Number(row?.paid ?? 0);
}

/** Neraca saldo: every account with its debit or credit; both columns add up the same. */
export async function accountantReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const { ids, combined } = await profitStores(scope);
  if (ids.length === 0) return [];
  const at = Math.min(scope.now.beforeMs, scope.nowMs);
  const standing = (await standingsAt(db, scope, ids, combined, [scope.now]))[0]!;
  const profit = await summed(db, ids, combined, scope.now);
  const ledger = await ledgerBalances(db, ids, at);
  const lines: Line[] = [];
  for (const row of ledger) {
    if (row.account === SYSTEM_ACCOUNT.ownerCapital || row.account === SYSTEM_ACCOUNT.ownerDraw) {
      continue;
    }
    lines.push(
      row.account === CASH_ACCOUNT
        ? { key: row.account, label: '', term: 'acct.cash', balance: row.balance }
        : { key: row.account, label: row.name ?? row.account, balance: row.balance },
    );
  }
  const asset = (term: ReportTerm) => standing.assets.get(term) ?? 0;
  const debt = (term: ReportTerm) => standing.debts.get(term) ?? 0;
  lines.push(
    { key: 'receivable', label: '', term: 'acct.receivable', balance: asset('asset.receivable') },
    { key: 'advances', label: '', term: 'acct.advances', balance: asset('asset.advances') },
    { key: 'stock', label: '', term: 'acct.stock', balance: asset('asset.stock') },
    { key: 'rusak', label: '', term: 'acct.rusak', balance: asset('asset.rusak') },
    { key: 'returns', label: '', term: 'acct.returns', balance: asset('asset.returns') },
    { key: 'transit', label: '', term: 'acct.transit', balance: asset('asset.transit') },
    {
      key: 'supplierCredit',
      label: '',
      term: 'acct.supplierCredit',
      balance: asset('asset.suppliers'),
    },
    { key: 'awaited', label: '', term: 'acct.awaited', balance: asset('asset.awaited') },
    { key: 'equipment', label: '', term: 'acct.equipment', balance: asset('asset.equipment') },
    { key: 'gudangOwed', label: '', term: 'acct.gudangOwed', balance: asset('asset.gudang') },
    { key: 'suppliers', label: '', term: 'acct.suppliers', balance: -debt('debt.suppliers') },
    { key: 'unbilled', label: '', term: 'acct.unbilled', balance: -debt('debt.unbilled') },
    { key: 'loans', label: '', term: 'acct.loans', balance: -debt('debt.loans') },
    { key: 'deposits', label: '', term: 'acct.deposits', balance: -debt('debt.deposits') },
    {
      key: 'customerDeposits',
      label: '',
      term: 'acct.customerDeposits',
      balance: -debt('debt.customerDeposits'),
    },
    { key: 'gudang', label: '', term: 'acct.gudang', balance: -debt('debt.gudang') },
  );
  const owner = (account: string) => ledger.find((row) => row.account === account)?.balance ?? 0;
  lines.push(
    {
      key: 'capital',
      label: '',
      term: 'acct.capital',
      balance: owner(SYSTEM_ACCOUNT.ownerCapital),
    },
    {
      key: 'draw',
      label: '',
      term: 'acct.draw',
      balance: owner(SYSTEM_ACCOUNT.ownerDraw) + (await paidToGudangs(db, ids, at)),
    },
  );
  // Income is a credit, a cost a debit: a line's profit, the other way round.
  // Keyed apart from the accounts: Selisih stok is not the stock held, Selisih kas not the drawer.
  for (const line of PROFIT_LINES) {
    lines.push({
      key: `line.${line}`,
      label: '',
      term: `line.${line}`,
      balance: -(profit.lines.get(line) ?? 0),
    });
  }
  const unbalanced = lines.reduce((sum, line) => sum + line.balance, 0);
  lines.push({ key: 'opening', label: '', term: 'acct.opening', balance: -unbalanced });
  const shown = lines.filter((line) => line.balance !== 0);
  const side = (pick: (balance: number) => number) =>
    new Map(shown.map((line) => [line.key, pick(line.balance)] as const));
  return [
    tableOf({
      id: 'trial',
      label: { id: 'account', unit: 'text', compares: false },
      rows: shown.map(({ key, label, term }) => ({ key, label, ...(term ? { term } : {}) })),
      total: true,
      snapshot: true,
      columns: [
        {
          column: { id: 'debit', unit: 'rupiah', compares: false },
          now: side((balance) => Math.max(balance, 0)),
        },
        {
          column: { id: 'credit', unit: 'rupiah', compares: false },
          now: side((balance) => Math.max(-balance, 0)),
        },
      ],
    }),
  ];
}
