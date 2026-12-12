// Money that arrives on a called-off document (owner decision 2026-12-12). A cancel stands over a
// paid handover made on a phone that had not heard of it, and the payment is kept: the customer
// did pay. That leaves the cancelled servisan overpaid, which the counter could otherwise hand
// back alone, though the phone may have gone home repaired. So the server flags the payment for
// an owner (sync/money-conflicts.ts), and while the flag waits only someone who may refund gives
// that document's money back (rules.ts `refundPaidRule`).
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import type { MoneyDocument, MoneyDocumentSources } from './documents.js';
import { documentBalance } from './rules.js';
import type { MoneyDatabase } from './schema.js';

type Db = Pick<Kysely<MoneyDatabase>, 'selectFrom'>;

export type PaidAfterCancel = (db: Db, op: SignedOperation) => Promise<boolean>;

/**
 * Whether this accepted payment landed on a document already called off and left it overpaid.
 * Asked on the server, after the payment is in the records.
 */
export function createPaidAfterCancel(sources: MoneyDocumentSources): PaidAfterCancel {
  return async (db, op) => {
    const { document } = op.payload as { document?: MoneyDocument };
    if (document === undefined || op.storeId === null) return false;
    const source = sources[document.kind];
    if (source?.calledOff === undefined) return false;
    const lookup = { tenantId: op.tenantId, storeId: op.storeId, documentId: document.id };
    if (!(await source.calledOff(db as unknown as Kysely<never>, lookup))) return false;
    return (await documentBalance(db, op.storeId, document)) < 0;
  };
}
