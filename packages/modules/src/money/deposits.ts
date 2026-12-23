// A customer's deposit ("Titipan") as the ledger holds it: one receivable document per customer
// per store (constants.ts `DEPOSIT_DOCUMENT_KIND`). A sale paid from it carries a line on that
// document, so money given back through "Titipan" goes to the deposit that paid.
import { sql, type Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { DEPOSIT_DOCUMENT_KIND, MONEY_OP, SYSTEM_ACCOUNT } from './constants.js';
import type { MoneyDatabase } from './schema.js';
import { REPAIR_OP } from '../repair/constants.js';
import { customerRecords } from '../shared/same-customer.js';

type Db = Pick<Kysely<MoneyDatabase>, 'selectFrom'>;

/** The customer whose deposit paid this document, as its lines say; null when none did. */
export async function depositThatPaid(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
): Promise<string | null> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select('l.documentId')
    .where('e.storeId', '=', storeId)
    .where('e.kind', '=', 'payment_received')
    .where('e.account', '=', SYSTEM_ACCOUNT.customerDeposits)
    .where('e.documentKind', '=', document.kind)
    .where('e.documentId', '=', document.id)
    .where('l.documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .orderBy('e.createdAt')
    .executeTakeFirst();
  return row?.documentId ?? null;
}

/** The op log as the server keeps it: who sent each op and when it arrived. */
interface ArrivalDatabase {
  readonly operations: {
    readonly entityId: string;
    readonly type: string;
    readonly storeId: string | null;
    readonly deviceId: string;
    readonly payload: unknown;
    readonly serverSeq: string | number | bigint;
    readonly receivedAt: string | number | bigint;
  };
}

/**
 * Every record of the customer as a phone that knew the server's log up to `knownFrom` reads them:
 * the ones joined now, and any another device parted from them since.
 */
export async function depositRecordsKnown(
  db: Kysely<MoneyDatabase & ArrivalDatabase>,
  op: Pick<SignedOperation, 'storeId' | 'deviceId'>,
  customerId: string,
  knownFrom: number,
): Promise<readonly string[]> {
  const storeId = op.storeId ?? '';
  const records = await customerRecords(db, storeId);
  const parted = await db
    .selectFrom('operations as o')
    .select((eb) => [
      'o.entityId',
      eb
        .selectFrom('operations as joined')
        .select(sql<string>`joined.payload ->> 'into'`.as('into'))
        .whereRef('joined.entityId', '=', 'o.entityId')
        .where('joined.type', '=', REPAIR_OP.customerJoined)
        .whereRef('joined.serverSeq', '<', 'o.serverSeq')
        .orderBy('joined.serverSeq', 'desc')
        .limit(1)
        .as('into'),
    ])
    .where('o.type', '=', REPAIR_OP.customerSeparated)
    .where('o.storeId', '=', storeId)
    .where('o.deviceId', '!=', op.deviceId)
    .where('o.receivedAt', '>', knownFrom)
    .execute();
  const known = new Set(records.all(customerId));
  let size = 0;
  while (known.size > size) {
    size = known.size;
    for (const { entityId, into } of parted) {
      if (into === null || !(known.has(entityId) || known.has(into))) continue;
      for (const id of [...records.all(entityId), ...records.all(into)]) known.add(id);
    }
  }
  return [...known];
}

/**
 * What other devices took out of these records' deposit (spent on a sale, gave back in cash, or
 * cancelled as never paid in) that reached the server after `knownFrom` (what this phone had pulled
 * by the time it made the op): money the phone could not have known was gone. Two phones offline
 * that each spend or hand back the same deposit both stand, as the goods or the cash have left; the
 * customer then owes the difference.
 */
export async function depositTakenUnseen(
  db: Kysely<MoneyDatabase & ArrivalDatabase>,
  op: Pick<SignedOperation, 'storeId' | 'deviceId'>,
  customerIds: readonly string[],
  knownFrom: number,
): Promise<number> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .innerJoin('operations as o', 'o.entityId', 'e.id')
    .select(sql<string | number>`COALESCE(SUM(l.debit), 0)`.as('taken'))
    .where('l.storeId', '=', op.storeId ?? '')
    .where('l.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('l.documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .where('l.documentId', 'in', [...customerIds])
    .where((eb) =>
      eb.or([
        eb.and([
          eb('e.voidedAt', 'is', null),
          eb('e.kind', '=', 'payment_received'),
          eb('e.account', '=', SYSTEM_ACCOUNT.customerDeposits),
          eb('o.type', '=', MONEY_OP.paymentReceived),
        ]),
        eb.and([
          eb('e.voidedAt', 'is', null),
          eb('e.kind', '=', 'refund_paid'),
          eb('o.type', '=', MONEY_OP.refundPaid),
        ]),
        // Its reversal is what the deposit lost.
        eb.and([
          eb('e.kind', '=', 'payment_received'),
          eb('e.documentKind', '=', DEPOSIT_DOCUMENT_KIND),
          eb('o.type', '=', MONEY_OP.paymentVoided),
        ]),
      ]),
    )
    .where('o.deviceId', '!=', op.deviceId)
    .where('o.receivedAt', '>', knownFrom)
    .executeTakeFirst();
  return Number(row?.taken ?? 0);
}
