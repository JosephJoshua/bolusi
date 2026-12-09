// A business's stores: the one write that makes a store, for the tenant provisioning CLI and the main
// owner's "Tambah toko", and the people who belong to every store as it is made.
import type { StoreKind } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';

export interface NewStore {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly kind: StoreKind;
  readonly at: number;
}

export async function insertStore(db: TenantDb, store: NewStore): Promise<void> {
  await db
    .insertInto('stores')
    .values({
      id: store.id,
      tenantId: store.tenantId,
      name: store.name,
      kind: store.kind,
      createdAt: BigInt(store.at),
    })
    .execute();
}

/**
 * The people who hold a business-wide role (the main owners), so a store made later is theirs too:
 * the provisioning CLI makes the main owner a member of every store it makes, and so does this.
 */
export async function businessWideMembers(db: TenantDb): Promise<readonly string[]> {
  const rows = await db
    .selectFrom('userRoles')
    .innerJoin('roles', 'roles.id', 'userRoles.roleId')
    .innerJoin('users', 'users.id', 'userRoles.userId')
    .select('userRoles.userId')
    .distinct()
    .where('roles.scopeType', '=', 'tenant')
    .where('userRoles.storeId', 'is', null)
    .where('users.isSystem', '=', false)
    .execute();
  return rows.map((row) => row.userId);
}
