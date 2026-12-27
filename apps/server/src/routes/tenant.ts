// Tenant sub-router. Settings (api/02-auth §6.4): PATCH requires auth.tenant_configure; idleLock
// clamped 60–3600; audited; the change flips the bundle etag (buildBundle reads
// tenants.configuration.idleLockSeconds). Stores: the main owner adds a store of any kind (a shop, a
// Gudang that also sells, a Gudang that only keeps stock) or renames one; the main owners become its
// members, so they can set up its devices. A store's kind never changes once made. They also close one
// (identity/store-closing.ts), open it again, or take away one never used.
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { refuseOpenDeviceRequests } from '../auth/control-sessions.js';
import { requireMainOwner, requirePermission } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { appendAudit } from '../identity/audit.js';
import { ApiError } from '../errors.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { keepsOpen, removeStore, storeClosing } from '../identity/store-closing.js';
import { businessWideMembers, insertStore } from '../identity/stores.js';
import {
  clampIdleLock,
  CloseStoreReq,
  CreateStoreReq,
  IDLE_LOCK_DEFAULT,
  RenameStoreReq,
  TenantSettingsReq,
  type CloseStoreRes,
  type StoreClosingRes,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { zJson } from '../middleware/validator-hook.js';
import { announceDirectoryChange } from '../realtime/announce.js';
import { idOfRequest } from '../request-id.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';
import { uuidv7 } from '../uuidv7.js';

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Two stores never share a name, whatever the case: staff pick a store by it. */
async function requireFreeStoreName(db: TenantDb, name: string, exceptStoreId: string | null) {
  const folded = name.toLowerCase();
  const taken = (await db.selectFrom('stores').select(['id', 'name']).execute()).some(
    (store) => store.id !== exceptStoreId && store.name.toLowerCase() === folded,
  );
  if (taken) throw new ApiError('VALIDATION_FAILED', { field: 'name', issue: 'taken' });
}

/** A store of this business, held until the change is done; another's is refused as absent. */
async function heldStore(db: TenantDb, storeId: string) {
  // Another business's store reads as absent under RLS: a denial, never a 404.
  const store = LOWERCASE_UUID.test(storeId)
    ? await db
        .selectFrom('stores')
        .select(['id', 'name', 'kind', 'closedAt'])
        .where('id', '=', storeId)
        .forUpdate()
        .executeTakeFirst()
    : undefined;
  if (store === undefined) throw new ApiError('PERMISSION_DENIED');
  return store;
}

function readIdle(configuration: unknown): number {
  if (configuration !== null && typeof configuration === 'object') {
    const raw = (configuration as Record<string, unknown>)['idleLockSeconds'];
    if (typeof raw === 'number' && Number.isFinite(raw)) return clampIdleLock(raw);
  }
  return IDLE_LOCK_DEFAULT;
}

export function createTenantRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return (
    new Hono<AppEnv>()
      .post('/stores', zJson(CreateStoreReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);

          const store = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requireMainOwner(db, acting);
            const id =
              body.key === undefined
                ? uuidv7(t)
                : idOfRequest(['store', tenantId, acting.userId], body.key);
            const made = await db
              .selectFrom('stores')
              .select(['id', 'name', 'kind'])
              .where('id', '=', id)
              .executeTakeFirst();
            // Asked again after its answer was lost: the store it made stands.
            if (made !== undefined) return made;
            const store = { id, name: body.name, kind: body.kind };
            await requireFreeStoreName(db, store.name, null);
            await insertStore(db, { ...store, tenantId, at: t });
            const members = await businessWideMembers(db);
            if (members.length > 0) {
              await db
                .insertInto('userStores')
                .values(members.map((userId) => ({ userId, storeId: store.id, tenantId })))
                .execute();
            }
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'store.created',
              entityType: 'store',
              entityId: store.id,
              before: null,
              after: { name: store.name, kind: store.kind, members },
              at: t,
            });
            return store;
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ store }, 201);
        }),
      )
      .patch('/stores/:storeId', zJson(RenameStoreReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const storeId = c.req.param('storeId');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);

          const store = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requireMainOwner(db, acting);
            // Another business's store reads as absent under RLS: a denial, never a 404.
            const current = LOWERCASE_UUID.test(storeId)
              ? await db
                  .selectFrom('stores')
                  .select(['id', 'name', 'kind'])
                  .where('id', '=', storeId)
                  .executeTakeFirst()
              : undefined;
            if (current === undefined) throw new ApiError('PERMISSION_DENIED');
            await requireFreeStoreName(db, body.name, storeId);
            await db
              .updateTable('stores')
              .set({ name: body.name })
              .where('id', '=', storeId)
              .execute();
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'store.renamed',
              entityType: 'store',
              entityId: storeId,
              before: { name: current.name },
              after: { name: body.name },
              at: t,
            });
            return { id: current.id, name: body.name, kind: current.kind };
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ store });
        }),
      )
      // What is still at a store, before it closes.
      .get('/stores/:storeId/closing', (c) =>
        withIdentityErrors(c, async () => {
          const left = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requireMainOwner(db, acting);
            const store = await heldStore(db, c.req.param('storeId'));
            return storeClosing(db, acting, store.id, deps.now());
          });
          return c.json<StoreClosingRes>(left);
        }),
      )
      .post('/stores/:storeId/close', zJson(CloseStoreReq), (c) =>
        withIdentityErrors(c, async () => {
          const { remove } = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);

          const answer = await withTenant(c, async (db): Promise<CloseStoreRes> => {
            const acting = await resolveActingUser(c, db, t);
            await requireMainOwner(db, acting);
            // Every push waits for this, so nothing reaches the store between the count and the close,
            // and two closings cannot leave the business without an open store.
            await lockTenantCounter(db, tenantId);
            const store = await heldStore(db, c.req.param('storeId'));
            const left = await storeClosing(db, acting, store.id, t);
            // Asked again after its answer was lost: it closed the first time.
            if (store.closedAt !== null) return { done: !remove, left };
            if (keepsOpen(left) || (remove && !left.neverUsed)) return { done: false, left };
            if (remove && !(await removeStore(db, store.id))) {
              return { done: false, left: { ...left, neverUsed: false } };
            }
            if (!remove) {
              await db
                .updateTable('stores')
                .set({ closedAt: BigInt(t), closedBy: acting.userId })
                .where('id', '=', store.id)
                .execute();
              await refuseOpenDeviceRequests(db, { storeId: store.id }, acting.userId, t);
            }
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: remove ? 'store.removed' : 'store.closed',
              entityType: 'store',
              entityId: store.id,
              before: remove ? { name: store.name, kind: store.kind } : null,
              after: remove ? null : { name: store.name },
              at: t,
            });
            return { done: true, left };
          });

          if (answer.done) announceDirectoryChange(deps, tenantId);
          return c.json(answer);
        }),
      )
      .post('/stores/:storeId/reopen', (c) =>
        withIdentityErrors(c, async () => {
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);
          await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, t);
            await requireMainOwner(db, acting);
            const store = await heldStore(db, c.req.param('storeId'));
            if (store.closedAt === null) return;
            await db
              .updateTable('stores')
              .set({ closedAt: null, closedBy: null })
              .where('id', '=', store.id)
              .execute();
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'store.reopened',
              entityType: 'store',
              entityId: store.id,
              before: null,
              after: { name: store.name },
              at: t,
            });
          });
          announceDirectoryChange(deps, tenantId);
          return c.json({});
        }),
      )
      .patch('/settings', zJson(TenantSettingsReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const t = deps.now();
          const tenantId = tenantIdFromContext(c);

          const settings = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            // tenant_configure is tenant-scoped → only a tenant-wide grant satisfies it.
            await requirePermission(db, {
              actor: acting,
              storeId: acting.deviceStoreId,
              permissionId: PERM.tenantConfigure,
            });

            const tenant = await db
              .selectFrom('tenants')
              .select(['configuration'])
              .where('id', '=', tenantId)
              .executeTakeFirstOrThrow();
            const before = readIdle(tenant.configuration);
            const clamped = clampIdleLock(body.idleLockSeconds);
            const existing =
              tenant.configuration !== null && typeof tenant.configuration === 'object'
                ? (tenant.configuration as Record<string, unknown>)
                : {};
            const nextConfig = { ...existing, idleLockSeconds: clamped };

            await db
              .updateTable('tenants')
              .set({ configuration: nextConfig as never })
              .where('id', '=', tenantId)
              .execute();

            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'tenant_settings.changed',
              entityType: 'tenant_settings',
              entityId: tenantId,
              before: { idleLockSeconds: before },
              after: { idleLockSeconds: clamped },
              at: t,
            });

            return { idleLockSeconds: clamped };
          });

          announceDirectoryChange(deps, tenantId);
          return c.json({ settings });
        }),
      )
  );
}
