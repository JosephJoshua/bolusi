// "Gaji saya": each person's own pay, read live (product-scope.md, "Staff pay"). A store's devices
// hold pay records only when everyone there may read everyone's, so a technician or Kasir asks the
// server for theirs, as themselves, on the device they are signed in to. Nobody reads another's here.
import { Hono } from 'hono';
import { z } from 'zod';

import { ownStatement, PAY_PERMISSION, type PayStatement } from '@bolusi/modules/pay';

import { resolveActingUser } from '../auth/acting-user.js';
import { requirePermission } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { whereaboutsAt } from '../identity/departures.js';
import { withIdentityErrors } from '../identity/errors.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

/** The moment the screen shows the figures for, so the commission matches what it says. */
const zOwnQuery = z.object({ at: z.coerce.number().int().min(0) }).strict();

export interface OwnPayResponse {
  readonly statement: PayStatement;
}

export function createPayRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>().get('/own', (c) =>
    withIdentityErrors(c, async () => {
      const query = zOwnQuery.safeParse(c.req.query());
      if (!query.success) throw new ApiError('VALIDATION_FAILED');
      const tenantId = tenantIdFromContext(c);
      const statement = await withTenant(c, async (db) => {
        const acting = await resolveActingUser(c, db, deps.now());
        // Pay is a store's: read at the store of the device the person is signed in to.
        if (acting.deviceStoreId === null) throw new ApiError('PERMISSION_DENIED');
        await requirePermission(db, {
          actor: acting,
          storeId: acting.deviceStoreId,
          permissionId: PAY_PERMISSION.own,
        });
        const whereabouts = await whereaboutsAt(db, acting.deviceStoreId, [acting.userId]);
        return ownStatement(
          db,
          { tenantId, storeId: acting.deviceStoreId, userId: acting.userId },
          // Never ahead of the server's clock: the figures are what has happened.
          Math.min(query.data.at, deps.now()),
          whereabouts.get(acting.userId)?.away,
        );
      });
      const body: OwnPayResponse = { statement };
      return c.json(body);
    }),
  );
}
