// A made-up year (src/unusual/made-up-shop.ts) written to a business's log, with the counter's
// servisan and customers it is about, as the weekly check reads them.
import { MONEY_ENTRY_ENTITY } from '@bolusi/modules/money';
import { REPAIR_TICKET_ENTITY } from '@bolusi/modules/repair';

import type { MadeUpOp } from '../../src/unusual/made-up-shop.js';
import type { IdentityHarness } from './identity-app.js';

const AT_ONCE = 1_000;

export async function writeLog(
  h: IdentityHarness,
  of: { readonly tenantId: string; readonly deviceId: string },
  ops: readonly MadeUpOp[],
  /** Where their ids start, past those of a log written before. */
  idsFrom = 0,
): Promise<void> {
  const rows = ops.map((op, at) => ({
    id: `01930000-0000-7000-8000-${(idsFrom + at).toString(16).padStart(12, '0')}`,
    ...of,
    storeId: op.storeId,
    userId: op.userId,
    seq: BigInt(at + 1),
    type: op.type,
    entityType: op.type.startsWith('repair.') ? REPAIR_TICKET_ENTITY : MONEY_ENTRY_ENTITY,
    entityId: op.entityId,
    schemaVersion: 1,
    payload: JSON.stringify(op.payload),
    timestampMs: BigInt(Math.round(op.at)),
    source: 'ui',
    previousHash: '0'.repeat(64),
    hash: String(at).padStart(64, '0'),
    signature: 'sig',
    signedCoreJcs: '{}',
    serverSeq: BigInt(at + 1),
    receivedAt: BigInt(Math.round(op.at) + 1_000),
  }));
  for (let at = 0; at < rows.length; at += AT_ONCE) {
    await h.idb.db
      .insertInto('operations')
      .values(rows.slice(at, at + AT_ONCE))
      .execute();
  }
}
