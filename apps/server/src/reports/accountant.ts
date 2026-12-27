// Pembukuan › Untuk akuntan: the neraca saldo an accountant asks for, read only, from the same
// figures as Neraca and Laba rugi. Harta, utang and the owner's money in and out stand at the end
// of the days; income and costs are those of the days. The opening line is read from the records
// too: what the stores held and owed as Bolusi started, and the profit of earlier days. So the two
// sides meet on their own, and whatever keeps them apart has a line that says so, never hidden in
// the opening.
import type { ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { CASH_ACCOUNT, PROFIT_LINES, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { heldIn } from '@bolusi/modules/inventory';
import { sql } from 'kysely';

import { stockJournalOf } from '../ai/profit.js';
import { standingsAt } from './balance.js';
import { ledgerLines } from './ledger.js';
import { profitStores, summed } from './profit.js';
import { tableOf, type ReportScope } from './tables.js';

/** The accounts read for the owner's side: none is a drawer, a bank or a line of its own. */
const OWNER_ACCOUNTS: ReadonlySet<string> = new Set([
  SYSTEM_ACCOUNT.ownerCapital,
  SYSTEM_ACCOUNT.ownerDraw,
  SYSTEM_ACCOUNT.openingBalance,
  SYSTEM_ACCOUNT.gudangPayable,
]);

interface Line {
  readonly key: string;
  readonly label: string;
  readonly term?: ReportTerm;
  /** Debit positive, credit negative. */
  readonly balance: number;
}

/** Each drawer and account's balance, and `OWNER_ACCOUNTS`', at `at`. */
async function ledgerBalances(db: TenantDb, ids: readonly string[], at: number) {
  const rows = await db
    .selectFrom(ledgerLines())
    .leftJoin('moneyAccounts as a', (join) =>
      join.on(sql<boolean>`l.account = 'account:' || a.id::text`),
    )
    .select(['l.account', 'a.name', sql<string>`SUM(l.debit - l.credit)`.as('balance')])
    .where('l.storeId', 'in', [...ids])
    .where((eb) =>
      eb.or([
        eb('l.account', '=', CASH_ACCOUNT),
        eb('l.account', 'like', 'account:%'),
        eb('l.account', 'in', [...OWNER_ACCOUNTS]),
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

/** An amount that moved between two accounts at a moment, for a store. */
export interface Moved {
  readonly storeId: string;
  readonly at: number;
  readonly amount: number;
}

/**
 * Money any store paid the Gudangs among `ids` (Bayar ke Gudang) before `at`, a cancelled payment
 * back again below zero: no Gudang keeps a drawer, so it went to the owner. Read as one with the
 * payer, it left the books; read as the Gudang alone, it settled what the store owed. Either way it
 * is the owner's draw.
 */
export async function paidToGudangs(
  db: TenantDb,
  ids: readonly string[],
  at: number,
): Promise<Moved[]> {
  const rows = await db
    .selectFrom(ledgerLines())
    .innerJoin('purchasingGudangPayments as p', 'p.id', 'l.entryId')
    .select(['p.gudangId', 'l.at', sql<string>`l.debit - l.credit`.as('amount')])
    .where('p.gudangId', 'in', [...ids])
    .where('l.account', '=', SYSTEM_ACCOUNT.gudangPayable)
    .where('l.at', '<', String(at))
    .execute();
  return rows.map((row) => ({
    storeId: row.gudangId,
    at: Number(row.at),
    amount: Number(row.amount),
  }));
}

/**
 * Notas for no order before `at`: those of what the stores already owed as Bolusi started, which
 * name no parts (`opening`), and those of parts bought without an order, which no delivery ever
 * stands against.
 */
export async function notasWithoutOrder(
  db: TenantDb,
  ids: readonly string[],
  at: number,
): Promise<(Moved & { readonly number: string | null; readonly opening: boolean })[]> {
  const rows = await db
    .selectFrom('purchasingBills as b')
    .leftJoin('purchasingBillLines as l', 'l.billId', 'b.id')
    .select([
      'b.storeId',
      'b.billNumber',
      'b.billedOn',
      'b.charges',
      sql<string | null>`SUM(l.qty * l.unit_price)`.as('parts'),
    ])
    .where('b.storeId', 'in', [...ids])
    .where('b.status', '=', 'open')
    .where('b.orderId', 'is', null)
    .where('b.billedOn', '<', String(at))
    .groupBy(['b.id', 'b.storeId', 'b.billNumber', 'b.billedOn', 'b.charges'])
    .execute();
  return rows.map((row) => ({
    storeId: row.storeId,
    at: Number(row.billedOn),
    amount: Number(row.charges) + Number(row.parts ?? 0),
    number: row.billNumber,
    opening: row.parts === null,
  }));
}

const total = (moved: readonly Moved[]) => moved.reduce((sum, one) => sum + one.amount, 0);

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
    if (OWNER_ACCOUNTS.has(row.account)) continue;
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
    { key: 'prepaid', label: '', term: 'acct.prepaid', balance: asset('asset.prepaid') },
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
    {
      key: 'staffDues',
      label: '',
      term: 'acct.staffDues',
      balance: asset('asset.staffDues') - debt('debt.staffDues'),
    },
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
  const { entries } = await stockJournalOf(db, ids, { combined });
  const notas = await notasWithoutOrder(db, ids, at);
  const paidIn = total(await paidToGudangs(db, ids, at));
  const earlier = await summed(db, ids, combined, {
    ...scope.now,
    fromMs: 0,
    beforeMs: scope.now.fromMs,
  });
  const earned = [...earlier.lines.values()].reduce((sum, amount) => sum + amount, 0);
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
      balance: owner(SYSTEM_ACCOUNT.ownerDraw) + paidIn,
    },
    {
      key: 'opening',
      label: '',
      term: 'acct.opening',
      balance:
        owner(SYSTEM_ACCOUNT.openingBalance) +
        heldIn(entries, 'opening', at) +
        total(notas.filter((nota) => nota.opening)) -
        earned,
    },
    {
      key: 'noOrder',
      label: '',
      term: 'acct.noOrder',
      balance: total(notas.filter((nota) => !nota.opening)),
    },
    {
      // Parts between two stores that owe each other nothing for them: a Gudang's are owed for.
      key: 'transfers',
      label: '',
      term: 'acct.transfers',
      balance:
        heldIn(entries, 'between', at) +
        debt('debt.gudang') -
        asset('asset.gudang') +
        owner(SYSTEM_ACCOUNT.gudangPayable) -
        paidIn,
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
  lines.push({ key: 'unexplained', label: '', term: 'acct.unexplained', balance: -unbalanced });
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
