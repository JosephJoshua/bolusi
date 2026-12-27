// "Gaji saya": each person's own pay, read live (product-scope.md, "Staff pay"). A store's devices
// hold pay records only when everyone there may read everyone's, so a technician or Kasir asks the
// server for theirs, as themselves, on the device they are signed in to. The one other
// read is for whoever keeps a store's Absensi: which days its people were at another store.
import { Hono } from 'hono';
import { z } from 'zod';

import { ownStatement, PAY_PERMISSION, type PayStatement } from '@bolusi/modules/pay';

import { addStoreDays, zUuid } from '@bolusi/schemas';

import { resolveActingUser } from '../auth/acting-user.js';
import { requirePermission } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { whereaboutsAt } from '../identity/departures.js';
import { paidElsewhereReader } from '../identity/paid-elsewhere.js';
import { elsewhereDays } from '../identity/elsewhere-days.js';
import { withIdentityErrors } from '../identity/errors.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

/** The moment the screen shows the figures for, so the commission matches what it says. */
const zOwnQuery = z.object({ at: z.coerce.number().int().min(0) }).strict();

const zElsewhereQuery = z
  .object({ storeId: zUuid, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
  .strict();

export interface OwnPayResponse {
  readonly statement: PayStatement;
}

export function createPayRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>()
    .get('/elsewhere-days', (c) =>
      withIdentityErrors(c, async () => {
        const query = zElsewhereQuery.safeParse(c.req.query());
        if (!query.success) throw new ApiError('VALIDATION_FAILED');
        const { storeId, month } = query.data;
        const body = await withTenant(c, async (db) => {
          const actor = await resolveActingUser(c, db, deps.now());
          await requirePermission(db, { actor, storeId, permissionId: PAY_PERMISSION.attendance });
          const from = `${month}-01`;
          const to = addStoreDays(`${addStoreDays(from, 31).slice(0, 7)}-01`, -1);
          return elsewhereDays(db, storeId, { from, to });
        });
        return c.json(body);
      }),
    )
    .get('/own', (c) =>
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
            paidElsewhereReader(db, acting.deviceStoreId),
            whereabouts.get(acting.userId)?.away,
          );
        });
        const body: OwnPayResponse = { statement };
        return c.json(body);
      }),
    );
}
