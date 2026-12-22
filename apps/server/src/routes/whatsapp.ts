// A store's automatic WhatsApp messages (whatsapp/automatic.ts), for whoever sets them there:
//
//   GET /v1/whatsapp/automatic?storeId=   the store's number, and this month's messages and cost
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { zUuid, type AutomaticMessagesRes } from '@bolusi/schemas';
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { requirePermission } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { IdentityError } from '../identity/errors.js';
import { tenantIdFromContext } from '../tenant.js';
import { automaticStatus } from '../whatsapp/automatic.js';

export function createWhatsAppRouter(deps: ServerDeps) {
  return new Hono<AppEnv>().get('/automatic', async (c) => {
    const storeId = zUuid.safeParse(c.req.query('storeId'));
    if (!storeId.success) throw new ApiError('VALIDATION_FAILED');
    const body: AutomaticMessagesRes = await deps
      .forTenant(tenantIdFromContext(c), async (db) => {
        const actor = await resolveActingUser(c, db, deps.now());
        const store = await db
          .selectFrom('stores')
          .select('id')
          .where('id', '=', storeId.data)
          .executeTakeFirst();
        if (store === undefined) throw new ApiError('NOT_FOUND');
        await requirePermission(db, {
          actor,
          storeId: store.id,
          permissionId: REPAIR_PERMISSION.setUncollectedDays,
        });
        return automaticStatus(db, store.id, deps.now());
      })
      .catch((error: unknown) => {
        if (error instanceof IdentityError) throw new ApiError(error.code, error.details);
        throw error;
      });
    return c.json(body);
  });
}
