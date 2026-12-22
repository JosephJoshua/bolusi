// "Riwayat perubahan" (owner decision 2026-12-16): who changed what and when, newest first.
//
//   GET /v1/audit   one page of the log, filtered by store, person, record, part of the app, kind
//                   and time; `next` continues it
//
// Read live from the signed log and never synced: an owner's device holds only what its store's
// staff may read (permission-scoped sync), and the log is the owner's. Only who holds
// `auth.audit_view` (owners) reads it, for the stores they hold it in; the business-wide record
// (roles, settings, the business's own changes) only the main owner.
// What makes it up: oplog/change-log.ts.
import { AUDIT_DEFAULT_KINDS, zAuditQuery } from '@bolusi/schemas';
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { isTenantAdmin, storesGranting } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zQuery } from '../middleware/validator-hook.js';
import { changeEntries, changeRows, type ChangeReach } from '../oplog/change-log.js';
import { createWithTenant } from '../tenant.js';

const DEFAULT_PAGE = 50;

export function createAuditRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>().get('/', zQuery(zAuditQuery), (c) =>
    withIdentityErrors(c, async () => {
      const query = c.req.valid('query');
      const body = await withTenant(c, async (db) => {
        const acting = await resolveActingUser(c, db, deps.now());
        const params = {
          userId: acting.userId,
          tenantId: acting.tenantId,
          permissionId: PERM.auditView,
        };
        const granted = await storesGranting(db, params);
        const deny = (scopeStoreId: string | null) =>
          new PermissionDeniedError({
            actorUserId: acting.userId,
            permissionId: PERM.auditView,
            scopeStoreId,
            reason: 'not_granted',
          });
        // None at all is a denial, never an empty log (security-guide §2.2).
        if (granted.storeIds.length === 0) throw deny(null);
        const outside = query.storeIds?.find((id) => !granted.storeIds.includes(id));
        if (outside !== undefined) {
          throw deny(outside);
        }
        const mainOwner = await isTenantAdmin(db, acting.tenantId, acting.userId);
        const reach: ChangeReach =
          query.storeIds === undefined
            ? { storeIds: granted.storeIds, business: mainOwner }
            : { storeIds: query.storeIds, business: false };
        const kinds = query.kinds ?? AUDIT_DEFAULT_KINDS;
        const limit = query.limit ?? DEFAULT_PAGE;
        const rows = await changeRows(db, query, reach, kinds, limit + 1);
        const shown = rows.slice(0, limit);
        const last = shown.at(-1);
        const stores = await db
          .selectFrom('stores')
          .select(['id', 'name'])
          .where('id', 'in', granted.storeIds)
          .orderBy('name')
          .execute();
        const people = await db
          .selectFrom('users')
          .select(['id', 'name'])
          .where('isSystem', '=', false)
          .where((eb) =>
            mainOwner
              ? eb.lit(true)
              : eb(
                  'id',
                  'in',
                  eb
                    .selectFrom('userStores')
                    .select('userStores.userId')
                    .where('userStores.storeId', 'in', granted.storeIds),
                ),
          )
          .orderBy('name')
          .execute();
        return {
          stores,
          people,
          entries: await changeEntries(db, shown),
          next: rows.length > limit && last !== undefined ? `${last.at}:${last.id}` : null,
        };
      });
      return c.json(body);
    }),
  );
}
