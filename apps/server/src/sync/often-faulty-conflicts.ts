// `inventory:often_faulty`: a claim blamed on a failed part, whose part or supplier has by now come
// back faulty far more often than usual (reports/often-faulty.ts). An owner decides whether to keep
// buying it. The flag is on the part, or on the supplier when the part itself does not stand out;
// one still waiting, or raised in the last 30 days, is not raised again for every next claim.
import { INVENTORY_CONFLICT_KEY, INVENTORY_ITEM_ENTITY } from '@bolusi/modules/inventory';
import { PURCHASING_SUPPLIER_ENTITY } from '@bolusi/modules/purchasing';
import { REPAIR_OP } from '@bolusi/modules/repair';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import { readOftenFaulty } from '../reports/often-faulty.js';
import { DAY_MS } from '../reports/tables.js';

import type { InvariantCheck } from './conflict-detection.js';

const QUIET_MS = 30 * DAY_MS;

interface About {
  readonly entityType: string;
  readonly entityId: string;
}

/** What each op's flag is about, kept from `fires` for `entity`. */
const aboutOf = new WeakMap<SignedOperation, About>();

async function flaggedLately(db: TenantDb, entityId: string, at: number): Promise<boolean> {
  const row = await db
    .selectFrom('conflicts')
    .select('id')
    .where('conflictKey', '=', INVENTORY_CONFLICT_KEY.oftenFaulty)
    .where('entityId', '=', entityId)
    .where((eb) =>
      eb.or([
        eb('status', 'in', ['detected', 'surfaced']),
        eb('detectedAt', '>', String(at - QUIET_MS)),
      ]),
    )
    .executeTakeFirst();
  return row !== undefined;
}

export const INVENTORY_OFTEN_FAULTY: InvariantCheck = {
  name: 'inventory:often_faulty',
  appliesTo: [REPAIR_OP.markedRepaired, REPAIR_OP.claimReasonChanged],
  conflictKey: INVENTORY_CONFLICT_KEY.oftenFaulty,
  severity: 'significant',
  async fires(db, op) {
    const { claimReason } = op.payload as {
      readonly claimReason?: { readonly reason: string } | null;
    };
    if (claimReason?.reason !== 'part') return false;
    const at = Number(op.timestamp);
    // Parts first: a part that stands out says more than its supplier does.
    const [worst] = await readOftenFaulty(db, at, op.entityId);
    if (worst === undefined || (await flaggedLately(db, worst.id, at))) return false;
    aboutOf.set(op, {
      entityType: worst.kind === 'item' ? INVENTORY_ITEM_ENTITY : PURCHASING_SUPPLIER_ENTITY,
      entityId: worst.id,
    });
    return true;
  },
  entity: (_db, op) =>
    Promise.resolve(aboutOf.get(op) ?? { entityType: op.entityType, entityId: op.entityId }),
};
