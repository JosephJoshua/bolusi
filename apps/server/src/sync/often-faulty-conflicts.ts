// `inventory:often_faulty`: a claim blamed on a failed part, or a piece put into Rusak as the
// supplier's fault, whose part or supplier has by now failed far more often than usual
// (reports/often-faulty.ts). An owner decides whether to keep
// buying it. The flag is on the part, or on the supplier when the part itself does not stand out;
// one still waiting, or raised in the last 30 days, is not raised again for every next claim.
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
} from '@bolusi/modules/inventory';
import { PURCHASING_SUPPLIER_ENTITY } from '@bolusi/modules/purchasing';
import { REPAIR_OP } from '@bolusi/modules/repair';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import { sql } from 'kysely';

import { readOftenFaulty } from '../reports/often-faulty.js';
import { DAY_MS } from '../reports/tables.js';

import type { InvariantCheck } from './conflict-detection.js';

/** Each names a movement into Rusak and why its pieces broke. */
const INTO_RUSAK = [
  INVENTORY_OP.movedToRusak,
  INVENTORY_OP.itemPutBack,
  INVENTORY_OP.itemSaleReversed,
  INVENTORY_OP.itemExchanged,
  INVENTORY_OP.itemWarrantySwapped,
] as const;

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
  appliesTo: [
    REPAIR_OP.markedRepaired,
    REPAIR_OP.claimReasonChanged,
    ...INTO_RUSAK,
    INVENTORY_OP.rusakCauseChanged,
  ],
  conflictKey: INVENTORY_CONFLICT_KEY.oftenFaulty,
  severity: 'significant',
  async fires(db, op) {
    const { claimReason, cause } = op.payload as {
      readonly claimReason?: { readonly reason: string } | null;
      readonly cause?: string;
    };
    if (claimReason?.reason !== 'part' && cause !== 'supplier') return false;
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
  // A piece going into Rusak is flagged for that already: this flag names the part's stock change
  // before it too. Pieces the store never had any change of are left to that first flag.
  async after(db, op) {
    const { itemId } = op.payload as { readonly itemId?: string };
    if (op.entityType !== INVENTORY_MOVEMENT_ENTITY || itemId === undefined) return null;
    const before = await db
      .selectFrom('operations')
      .select('id')
      .where('storeId', '=', op.storeId)
      .where('entityType', '=', INVENTORY_MOVEMENT_ENTITY)
      .where('type', 'in', [INVENTORY_OP.stockReceived, ...INTO_RUSAK])
      .where('id', '!=', op.id)
      .where(sql`payload->>'itemId'`, '=', itemId)
      .orderBy('serverSeq', 'desc')
      .limit(1)
      .executeTakeFirst();
    return before?.id ?? null;
  },
  entity: (_db, op) =>
    Promise.resolve(aboutOf.get(op) ?? { entityType: op.entityType, entityId: op.entityId }),
};
