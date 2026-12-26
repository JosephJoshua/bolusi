// What someone still holds at each store, asked before they stop working there: a device knows it
// only for its own store.
import { OWNER_POWER_PERMISSIONS } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { moneyModule, payModule } from '@bolusi/modules';
import { boardFilter, repairModule } from '@bolusi/modules/repair';

import { readQuery } from '../ai/app-reads.js';
import type { ActingUser } from '../auth/acting-user.js';
import { storesGranting } from '../auth/permissions.js';

export interface StillHeld {
  readonly storeId: string;
  readonly storeName: string;
  /** Servisan in their hands. */
  readonly servisan: number;
  /** Kasbon they still owe. */
  readonly kasbon: number;
  /** Cash they took out of a drawer for the owner that no owner says they got. */
  readonly handedCash: number;
}

/** What `userId` holds at each of `storeIds`, of what `acting` may read there; others left out. */
export async function stillHeld(
  db: TenantDb,
  acting: Pick<ActingUser, 'userId' | 'tenantId'>,
  userId: string,
  storeIds: readonly string[],
): Promise<readonly StillHeld[]> {
  const { countTickets } = repairModule.queries;
  const { kasbonBalances } = payModule.queries;
  const { cashHandovers } = moneyModule.queries;
  const storesOf = async (of: string, permissionId: string): Promise<readonly string[]> =>
    (await storesGranting(db, { userId: of, tenantId: acting.tenantId, permissionId })).storeIds;
  const readsIn = (permissionId: string) => storesOf(acting.userId, permissionId);
  const seesServisan = await readsIn(countTickets.permission);
  const seesKasbon = await readsIn(kasbonBalances.permission);
  const seesCash = await readsIn(cashHandovers.permission);
  // Cash an owner takes out is theirs: nobody confirms it (money/handovers.tsx `readHandovers`).
  const owns = new Set<string>();
  for (const power of OWNER_POWER_PERMISSIONS) {
    for (const storeId of await storesOf(userId, power)) owns.add(storeId);
  }
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name'])
    .where('id', 'in', [...storeIds])
    .orderBy('name')
    .execute();
  const held: StillHeld[] = [];
  for (const store of stores) {
    // Each is read only where its permission was checked above.
    const reader = {
      tenantId: acting.tenantId,
      storeId: store.id,
      userId: acting.userId,
      hasPermission: () => false,
      limitOf: () => 0,
      rolesHeld: () => [],
    };
    const servisan = seesServisan.includes(store.id)
      ? (await readQuery(db, countTickets, { filter: boardFilter('mine', userId, 0) }, reader))
          .rows[0]!.count
      : 0;
    const kasbon = seesKasbon.includes(store.id)
      ? (await readQuery(db, kasbonBalances, { userIds: [userId] }, reader)).rows[0]!.balance
      : 0;
    const handovers =
      seesCash.includes(store.id) && !owns.has(store.id)
        ? (await readQuery(db, cashHandovers, { createdBy: userId }, reader)).rows
        : [];
    const handedCash = handovers.reduce((sum, entry) => sum + entry.amount, 0);
    if (servisan > 0 || kasbon > 0 || handedCash > 0) {
      held.push({ storeId: store.id, storeName: store.name, servisan, kasbon, handedCash });
    }
  }
  return held;
}
