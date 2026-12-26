// Profile photos (product-scope.md, "Internal chat"): a person sets and removes their own, and an
// owner may remove one within their stores. Anyone who works in the business may see it, which the
// tenant's own rows decide; no one else, and no AI, reads this table.
import { createHash } from 'node:crypto';

import {
  PERSON_PHOTO_BYTES_MAX,
  PERSON_PHOTO_EDGE_MAX,
  zSetPersonPhotoRequest,
  zUuid,
  type PersonPhoto,
  type PersonPhotoChanged,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { Hono } from 'hono';

import { resolveActingUser, type ActingUser } from '../auth/acting-user.js';
import { holdsOwnerPowers, isTenantAdmin } from '../auth/permissions.js';
import { overseerScope } from '../chat/service.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { appendAudit } from '../identity/audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { zJson } from '../middleware/validator-hook.js';
import { plainJpeg } from '../people/jpeg.js';
import { announceChange } from '../realtime/announce.js';
import { createWithTenant } from '../tenant.js';

/** Their own; or an owner's, over the people of their stores, and over an owner only the main one. */
async function mayRemovePhoto(
  db: TenantDb,
  actor: ActingUser,
  targetUserId: string,
): Promise<boolean> {
  if (actor.userId === targetUserId) return true;
  const scope = await overseerScope(db, actor);
  if (scope === null) return false;
  if (await holdsOwnerPowers(db, targetUserId)) {
    return isTenantAdmin(db, actor.tenantId, actor.userId);
  }
  if (scope.all) return true;
  const shared = await db
    .selectFrom('userStores')
    .select('storeId')
    .where('userId', '=', targetUserId)
    .where('storeId', 'in', scope.storeIds)
    .executeTakeFirst();
  return shared !== undefined;
}

export function createPeopleRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);
  return new Hono<AppEnv>()
    .get('/:id/photo', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        if (!id.success) throw new ApiError('VALIDATION_FAILED');
        const row = await withTenant(c, async (db) => {
          await resolveActingUser(c, db, deps.now());
          return db
            .selectFrom('userPhotos')
            .select(['version', 'bytes'])
            .where('userId', '=', id.data)
            .executeTakeFirst();
        });
        if (row === undefined) throw new ApiError('NOT_FOUND');
        const body: PersonPhoto = {
          version: row.version,
          jpeg: Buffer.from(row.bytes).toString('base64'),
        };
        return c.json(body);
      }),
    )
    .put('/me/photo', zJson(zSetPersonPhotoRequest), (c) =>
      withIdentityErrors(c, async () => {
        const photo = plainJpeg(Buffer.from(c.req.valid('json').jpeg, 'base64'));
        if (
          photo === null ||
          photo.bytes.length > PERSON_PHOTO_BYTES_MAX ||
          photo.width !== photo.height ||
          photo.width < 1 ||
          photo.width > PERSON_PHOTO_EDGE_MAX
        ) {
          throw new ApiError('VALIDATION_FAILED');
        }
        const version = createHash('sha256').update(photo.bytes).digest('hex').slice(0, 32);
        const tenantId = await withTenant(c, async (db) => {
          const actor = await resolveActingUser(c, db, deps.now());
          const row = { version, bytes: photo.bytes, setAt: deps.now() };
          await db
            .insertInto('userPhotos')
            .values({ userId: actor.userId, tenantId: actor.tenantId, ...row })
            .onConflict((on) => on.column('userId').doUpdateSet(row))
            .execute();
          return actor.tenantId;
        });
        announceChange(deps, [{ tenantId, storeId: null }]);
        const body: PersonPhotoChanged = { version };
        return c.json(body);
      }),
    )
    .delete('/:id/photo', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        if (!id.success) throw new ApiError('VALIDATION_FAILED');
        const tenantId = await withTenant(c, async (db) => {
          const actor = await resolveActingUser(c, db, deps.now());
          if (!(await mayRemovePhoto(db, actor, id.data))) throw new ApiError('PERMISSION_DENIED');
          const gone = await db
            .deleteFrom('userPhotos')
            .where('userId', '=', id.data)
            .executeTakeFirst();
          if (actor.userId !== id.data && Number(gone.numDeletedRows) > 0) {
            await appendAudit(db, actor.tenantId, {
              actorUserId: actor.userId,
              action: 'user.photo_removed',
              entityType: 'user',
              entityId: id.data,
              at: deps.now(),
            });
          }
          return actor.tenantId;
        });
        announceChange(deps, [{ tenantId, storeId: null }]);
        const body: PersonPhotoChanged = { version: null };
        return c.json(body);
      }),
    );
}
