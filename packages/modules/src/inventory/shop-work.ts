// Taking something from stock for work that belongs to no one servisan: glue, a screwdriver. Whoever
// may take parts for a servisan may take anything in stock this way, unasked (owner decision
// 2027-01-01): it leaves for good under their name, costs Lem dan alat servis, and Laporan lists who
// took what. What was not used after all goes back by whoever took it, or by someone who may correct
// parts used.
import type { Kysely } from 'kysely';

import { INVENTORY_PERMISSION, SHOP_WORK_LABEL, SHOP_WORK_USE_KIND } from './constants.js';
import type { AnyPartUse, PartUseTarget } from './part-use.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import type { InventoryDatabase } from './schema.js';

/** The use a take for work makes, named by the take's own movement. */
export const shopWorkUse = (movementId: string): AnyPartUse => ({
  kind: SHOP_WORK_USE_KIND,
  id: movementId,
  label: SHOP_WORK_LABEL,
});

/** Whether this person may put back what someone took for work. */
export const mayPutBackWork = (
  take: { readonly userId: string },
  userId: string,
  hasPermission: (permissionId: string) => boolean,
): boolean =>
  hasPermission(INVENTORY_PERMISSION.useParts) &&
  (take.userId === userId || hasPermission(INVENTORY_PERMISSION.correctUse));

export const shopWorkUseTarget: PartUseTarget = {
  async check({ op, useId, action, db, holdsPermission }) {
    const label = { label: SHOP_WORK_LABEL };
    if (action === 'take') {
      // Its own movement names it, so nobody's take is ever added to another's.
      if (useId !== op.entityId) {
        throw INVENTORY_REFUSALS.refuse('wrongUse', {
          code: 'VALIDATION_FAILED',
          details: { field: 'use.id', issue: 'not the take itself' },
        });
      }
      return label;
    }
    const take = await (db as Kysely<InventoryDatabase>)
      .selectFrom('inventoryMovements')
      .select('userId')
      .where('id', '=', useId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('useKind', '=', SHOP_WORK_USE_KIND)
      .where('kind', '=', 'taken')
      .executeTakeFirst();
    // With no such take there is nothing out on it, which the put-back rule refuses.
    if (take === undefined || take.userId === op.userId) return label;
    if (await holdsPermission(op.userId, INVENTORY_PERMISSION.correctUse)) return label;
    throw INVENTORY_REFUSALS.refuse('takenByOther', {
      code: 'PERMISSION_DENIED',
      details: { entityId: useId },
    });
  },
};
