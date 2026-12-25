// "Cocokkan dengan file" of an account several stores share (2026-12-24): what each store that uses
// it recorded into it, so a line that is another store's money is never lent to this one's payment.
// Amounts and times only, and only for someone who may tick payments, read Kas and see bank account
// money at every one of those stores: with any of it left out, its lines would look like somebody
// else's.
import type { TenantDb } from '@bolusi/db-server';
import { moneyModule } from '@bolusi/modules';
import {
  MONEY_PERMISSION,
  centralStoreIds,
  claimOf,
  paymentAccountRef,
  storeMoneyIn,
  type StatementReads,
} from '@bolusi/modules/money';
import { PAY_PERMISSION } from '@bolusi/modules/pay';
import type { StatementElsewhereReq, StatementElsewhereRes } from '@bolusi/schemas';

import { readQuery } from '../ai/app-reads.js';
import type { AskingScope } from '../ai/asking.js';
import { ApiError } from '../errors.js';

/** A device silent for longer than this is not in use any more. */
const IN_USE_MS = 30 * 86_400_000;

/** The stores an account is used at now, or took money at in these days. */
async function storesUsing(
  db: TenantDb,
  { bankId, qrisIds, from, before }: StatementElsewhereReq,
): Promise<string[]> {
  const ids = [bankId, ...qrisIds];
  const accounts = await db
    .selectFrom('moneyAccounts')
    .select(['id', 'storeId', 'storeIdsJson'])
    .where('id', 'in', ids)
    .execute();
  if (accounts.length !== new Set(ids).size) throw new ApiError('NOT_FOUND');
  const refs = ids.map(paymentAccountRef);
  const took = await db
    .selectFrom('moneyEntries')
    .select('storeId')
    .distinct()
    .where('createdAt', '>=', String(from))
    .where('createdAt', '<', String(before))
    .where((eb) => eb.or([eb('account', 'in', refs), eb('drawer', 'in', refs)]))
    .execute();
  const owners = await db
    .selectFrom('moneyOwnerEntries')
    .select('storeId')
    .distinct()
    .where((eb) => eb.or([eb('account', 'in', refs), eb('toAccount', 'in', refs)]))
    .execute();
  const all = async () =>
    (await db.selectFrom('stores').select('id').execute()).map(({ id }) => id);
  const linked = await Promise.all(
    accounts.map(({ storeId, storeIdsJson }) => {
      if (storeId !== null) return [storeId];
      const chosen = centralStoreIds(storeIdsJson);
      return chosen.length === 0 ? all() : chosen;
    }),
  );
  return [...new Set([...linked.flat(), ...[...took, ...owners].map(({ storeId }) => storeId)])];
}

/** Kas's own queries at one store, run here as the person. */
function readsAt(
  db: TenantDb,
  { actor, userId }: AskingScope,
  storeId: string,
  hasPermission: (permission: string) => boolean,
): StatementReads {
  const as = { tenantId: actor.tenantId, storeId, userId, hasPermission, rolesHeld: () => [] };
  const query = (name: keyof typeof moneyModule.queries, input: unknown) =>
    readQuery(db, moneyModule.queries[name] as never, input, as);
  return { query: query as StatementReads['query'], hasPermission };
}

export async function statementElsewhere(
  db: TenantDb,
  scope: AskingScope,
  ask: StatementElsewhereReq,
  now: number,
  /** The device asking: it holds its own records, sent or not. */
  asking: string,
): Promise<StatementElsewhereRes> {
  const ids = await storesUsing(db, ask);
  const held = new Map<string, ReadonlySet<string>>();
  for (const permission of [
    MONEY_PERMISSION.checkPayments,
    MONEY_PERMISSION.read,
    MONEY_PERMISSION.recordAccountMoney,
    PAY_PERMISSION.read,
  ]) {
    held.set(permission, new Set(await scope.readable(permission)));
  }
  const may = (permission: string, storeId: string) => held.get(permission)?.has(storeId) === true;
  const needed = [
    MONEY_PERMISSION.checkPayments,
    MONEY_PERMISSION.read,
    MONEY_PERMISSION.recordAccountMoney,
  ];
  if (!ids.every((id) => needed.every((permission) => may(permission, id)))) {
    throw new ApiError('PERMISSION_DENIED');
  }
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name'])
    .where('id', 'in', ids)
    .orderBy('name')
    .execute();
  const devices = await db
    .selectFrom('devices')
    .select(['storeId', 'lastSeenAt', 'lastSyncAt'])
    .where('storeId', 'in', ids)
    .where('status', '=', 'active')
    .where('id', '!=', asking)
    .execute();
  const answer: StatementElsewhereRes['stores'] = [];
  for (const { id, name } of stores) {
    const { checks, others } = await storeMoneyIn(
      readsAt(db, scope, id, (permission) => may(permission, id)),
      ask,
    );
    const heard = devices
      .filter((device) => device.storeId === id)
      .map(({ lastSeenAt, lastSyncAt }) => Math.max(Number(lastSeenAt), Number(lastSyncAt)))
      .filter((at) => at >= now - IN_USE_MS);
    answer.push({
      id,
      name,
      reportedUntil: heard.length === 0 ? null : Math.min(...heard),
      bank: [...(checks.get(ask.bankId) ?? []).map(claimOf), ...others],
      qris: ask.qrisIds.map((accountId) => ({
        accountId,
        claims: (checks.get(accountId) ?? []).map(claimOf),
      })),
    });
  }
  return { stores: answer };
}
