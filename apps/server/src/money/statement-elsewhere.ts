// "Cocokkan dengan file" (2026-12-24): what each store that uses a bank account recorded into it, and
// until when all its devices have reported, so a line that is another device's or store's money is
// never lent to a payment here. Amounts and times (and which of the asking store's own devices is
// late) only, and only for someone who may tick payments, see bank account money and read Kas at
// every one of those stores: with one left out, its lines would look like somebody else's. An
// account only the asking store uses needs no right to read Kas, as on the device.
import type { TenantDb } from '@bolusi/db-server';
import { moneyModule } from '@bolusi/modules';
import {
  MONEY_PERMISSION,
  bankLedger,
  centralStoreIds,
  claimOf,
  paymentAccountRef,
  storeMoneyIn,
  type StatementAsk,
  type StatementReads,
} from '@bolusi/modules/money';
import { PAY_PERMISSION } from '@bolusi/modules/pay';
import type { StatementElsewhereReq, StatementElsewhereRes } from '@bolusi/schemas';

import { readQuery } from '../ai/app-reads.js';
import type { AskingScope } from '../ai/asking.js';
import { ApiError } from '../errors.js';

/** A device silent for longer than this is not in use any more. */
const IN_USE_MS = 30 * 86_400_000;
/** One heard from within this is in touch: an open app reports every minute, noted every five. */
const IN_TOUCH_MS = 10 * 60_000;

/**
 * The account asked about with everything paid into it: the methods the device names, and those of
 * other stores that say they pay into it, which only the server knows of.
 */
async function wholeAccount(
  db: TenantDb,
  { cardIds, ...ask }: StatementElsewhereReq,
): Promise<StatementAsk> {
  if (cardIds === undefined) return { ...ask, cardIds: [] };
  const linked = await db
    .selectFrom('moneyAccounts')
    .select(['id', 'kind'])
    .where('paidInto', '=', ask.bankId)
    .execute();
  const withLinked = (ids: readonly string[], kind: string): string[] => [
    ...new Set([...ids, ...linked.filter((row) => row.kind === kind).map(({ id }) => id)]),
  ];
  return {
    ...ask,
    qrisIds: withLinked(ask.qrisIds, 'qris'),
    cardIds: withLinked(cardIds, 'edc'),
  };
}

/** The stores an account is used at now, or ever moved money at: its balance holds that money too. */
async function storesUsing(
  db: TenantDb,
  { bankId, qrisIds, cardIds }: StatementAsk,
): Promise<string[]> {
  const ids = [bankId, ...qrisIds, ...cardIds];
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
  const as = {
    tenantId: actor.tenantId,
    storeId,
    userId,
    hasPermission,
    // Nothing these queries read has a limit.
    limitOf: () => 0,
    rolesHeld: () => [],
  };
  const query = (name: keyof typeof moneyModule.queries, input: unknown) =>
    readQuery(db, moneyModule.queries[name] as never, input, as);
  return { query: query as StatementReads['query'], hasPermission };
}

export async function statementElsewhere(
  db: TenantDb,
  scope: AskingScope,
  asked: StatementElsewhereReq,
  now: number,
  /** The device asking: it knows its own records itself. */
  asking: { readonly deviceId: string; readonly storeId: string | null },
): Promise<StatementElsewhereRes> {
  const ask = await wholeAccount(db, asked);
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
  // Bank account money they may not see could be any line of the statement.
  const needed = [
    MONEY_PERMISSION.checkPayments,
    MONEY_PERMISSION.recordAccountMoney,
    ...(ids.every((id) => id === asking.storeId) ? [] : [MONEY_PERMISSION.read]),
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
    .select(['storeId', 'name', 'lastSeenAt', 'lastSyncAt'])
    .where('storeId', 'in', ids)
    .where('status', '=', 'active')
    .where('id', '!=', asking.deviceId)
    .execute();
  const answer: StatementElsewhereRes['stores'] = [];
  for (const { id, name } of stores) {
    const { checks, others } = await storeMoneyIn(
      readsAt(db, scope, id, (permission) => may(permission, id)),
      ask,
    );
    const [late] = devices
      .filter((device) => device.storeId === id)
      .map(({ name: device, lastSeenAt, lastSyncAt }) => ({
        device,
        at: Math.max(Number(lastSeenAt), Number(lastSyncAt)),
      }))
      .filter(({ at }) => at >= now - IN_USE_MS && at < now - IN_TOUCH_MS)
      .sort((a, b) => a.at - b.at);
    answer.push({
      id,
      name,
      reportedUntil: late?.at ?? null,
      lateDevice: id === asking.storeId ? (late?.device ?? null) : null,
      bank: [...(checks.get(ask.bankId) ?? []).map(claimOf), ...others],
      qris: ask.qrisIds.map((accountId) => ({
        accountId,
        claims: (checks.get(accountId) ?? []).map(claimOf),
      })),
    });
  }
  return { stores: answer, ledger: await bankLedger(db as never, ids, ask) };
}
