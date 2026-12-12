// A customer's deposit ("Titipan") as the ledger holds it: one receivable document per customer
// per store (constants.ts `DEPOSIT_DOCUMENT_KIND`). A sale paid from it carries a line on that
// document, so money given back through "Titipan" goes to the deposit that paid.
import { sql, type Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { DEPOSIT_DOCUMENT_KIND, MONEY_OP, SYSTEM_ACCOUNT } from './constants.js';
import type { MoneyDatabase } from './schema.js';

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

/** The op log and devices as the server keeps them: who sent each op, when it arrived, and how far
 *  each device has pulled. */
interface ArrivalDatabase {
  readonly operations: {
    readonly entityId: string;
    readonly type: string;
    readonly deviceId: string;
    readonly receivedAt: string | number | bigint;
    readonly serverSeq: string | number | bigint;
  };
  readonly devices: {
    readonly id: string;
    readonly lastPullCursor: string | number | bigint;
  };
}

/**
 * What other devices took out of this customer's deposit (spent on a sale or gave back in cash) that
 * this phone had not pulled when it sent `op`, or that reached the server after `op` was made: money
 * the phone could not have known was gone. (Its last push says nothing of what it had pulled.) Two phones offline that each spend or hand back the same deposit both stand, as
 * the goods or the cash have left; the customer then owes the difference.
 */
export async function depositTakenUnseen(
  db: Kysely<MoneyDatabase & ArrivalDatabase>,
  op: Pick<SignedOperation, 'storeId' | 'deviceId' | 'timestamp'>,
  customerId: string,
): Promise<number> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .innerJoin('operations as o', 'o.entityId', 'e.id')
    .innerJoin('devices as d', (join) => join.on('d.id', '=', op.deviceId))
    .select(sql<string | number>`COALESCE(SUM(l.debit), 0)`.as('taken'))
    .where('l.storeId', '=', op.storeId ?? '')
    .where('l.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('l.documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .where('l.documentId', '=', customerId)
    .where('e.voidedAt', 'is', null)
    .where((eb) =>
      eb.or([
        eb.and([
          eb('e.kind', '=', 'payment_received'),
          eb('e.account', '=', SYSTEM_ACCOUNT.customerDeposits),
          eb('o.type', '=', MONEY_OP.paymentReceived),
        ]),
        eb.and([eb('e.kind', '=', 'refund_paid'), eb('o.type', '=', MONEY_OP.refundPaid)]),
      ]),
    )
    .where('o.deviceId', '!=', op.deviceId)
    .where((eb) =>
      eb.or([
        eb('o.serverSeq', '>', eb.ref('d.lastPullCursor')),
        eb('o.receivedAt', '>', op.timestamp),
      ]),
    )
    .executeTakeFirst();
  return Number(row?.taken ?? 0);
}
