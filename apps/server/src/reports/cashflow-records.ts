// The records behind a line of Arus kas, or behind what was left: each Kas record that moved the
// stores' money in that flow (cashflow.ts), named by what it was for.
import type { TenantDb } from '@bolusi/db-server';
import type { ReportReq } from '@bolusi/schemas';

import { ApiError } from '../errors.js';
import { flowRecords, moneyBefore, type FlowRecord } from './cashflow.js';
import { profitStores, seesPay } from './profit.js';
import { LIMIT, documentOf, personName, rupiah, type Found, type Listed } from './records.js';
import type { ReportScope } from './tables.js';

/** A line that says what it is and no more. */
const plain = (
  key: string,
  term: 'record.before' | 'record.pay' | 'record.sinceClose',
  amount: number | null,
): Found => ({ key, at: null, label: '', term, store: '', person: null, values: [amount] });

export async function cashflowRecords(
  db: TenantDb,
  scope: ReportScope,
  open: NonNullable<ReportReq['open']>,
  /** The figure opened, as the report shows it: a closed month keeps the one it closed with. */
  comesTo: number,
): Promise<Listed> {
  const { ids } = await profitStores(scope);
  if (ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  // Someone who does not see pay reads it inside Biaya toko: said to be there, not how much each.
  const pay = await seesPay(scope);
  if (!pay && open.row === 'flow.salaries') throw new ApiError('PERMISSION_DENIED');
  const inFlow = ({ flow }: FlowRecord) =>
    open.row === '' || flow === open.row || (!pay && open.row === 'flow.costs' && isPay(flow));
  const records = (await flowRecords(db, ids, scope.now)).filter(
    (record) => inFlow(record) && record.amount !== 0,
  );
  const shown = records
    .filter(({ flow }) => pay || !isPay(flow))
    .sort((a, b) => b.at - a.at || (a.entryId < b.entryId ? -1 : 1));
  const before = open.row === '' ? await moneyBefore(db, ids, scope.now.fromMs) : 0;
  const missing = comesTo - before - records.reduce((sum, { amount }) => sum + amount, 0);
  const listed = shown.slice(0, LIMIT);
  const named = await namesOf(
    db,
    listed.map(({ entryId }) => entryId),
  );
  return {
    figures: [rupiah('amount')],
    // First, so a list cut short still says it.
    found: [
      ...(missing === 0 ? [] : [plain('sinceClose', 'record.sinceClose', missing)]),
      ...(shown.length === records.length ? [] : [plain('pay', 'record.pay', null)]),
      ...(before === 0 ? [] : [plain('before', 'record.before', before)]),
      ...listed.map((record): Found => {
        const name = named.get(record.entryId);
        const label = name?.label ?? '';
        return {
          key: `${record.entryId}:${record.flow}`,
          at: record.at,
          label,
          ...(label === '' ? { term: record.flow } : {}),
          opens: name?.opens,
          store: scope.stores.get(record.storeId) ?? '',
          person: name?.person ?? null,
          what: name?.what ?? null,
          values: [record.amount],
        };
      }),
    ].slice(0, LIMIT),
  };
}

const isPay = (flow: FlowRecord['flow']): boolean => flow === 'flow.salaries';

interface Named {
  readonly label: string | null;
  readonly what: string | null;
  readonly person: string | null;
  readonly opens?: Found['opens'];
}

/** What each record was for, from the book that keeps it: Kas, the owners', or Belanja. */
async function namesOf(db: TenantDb, ids: readonly string[]): Promise<ReadonlyMap<string, Named>> {
  if (ids.length === 0) return new Map();
  const [kas, owners, suppliers] = await Promise.all([
    db
      .selectFrom('moneyEntries as e')
      .leftJoin('users as u', 'u.id', 'e.createdBy')
      .select([
        'e.id',
        'e.storeId',
        'e.documentKind',
        'e.documentId',
        'e.documentLabel',
        'e.reason',
        personName.as('person'),
      ])
      .where('e.id', 'in', [...ids])
      .execute(),
    db
      .selectFrom('moneyOwnerEntries as e')
      .leftJoin('moneyOwnerEntries as loan', 'loan.id', 'e.loanId')
      .leftJoin('users as u', 'u.id', 'e.createdBy')
      .select(['e.id', 'e.name', 'loan.name as loan', personName.as('person')])
      .where('e.id', 'in', [...ids])
      .execute(),
    db
      .selectFrom('purchasingPayments as e')
      .innerJoin('purchasingSuppliers as s', 's.id', 'e.supplierId')
      .leftJoin('users as u', 'u.id', 'e.createdBy')
      .select(['e.id', 's.name', personName.as('person')])
      .where('e.id', 'in', [...ids])
      .execute(),
  ]);
  return new Map<string, Named>([
    ...kas.map(
      (row) =>
        [
          row.id,
          {
            label: row.documentLabel,
            what: row.reason,
            person: row.person,
            opens: documentOf(row),
          },
        ] as const,
    ),
    ...owners.map(
      (row) => [row.id, { label: row.name ?? row.loan, what: null, person: row.person }] as const,
    ),
    ...suppliers.map(
      (row) => [row.id, { label: null, what: row.name, person: row.person }] as const,
    ),
  ]);
}
