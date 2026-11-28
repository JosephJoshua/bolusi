// AI budgets (docs/ai.md): what AI cost this month and the owner's monthly limits. Whoever may set
// role limits sets these, the same way: the business's own limit, a feature's and a person's need
// that power business-wide (the main owner); a store's needs it at that store.
import { AI_FEATURES, AiUsageRes, PutAiLimitReq, type AiLimitScope } from '@bolusi/schemas';
import { Hono } from 'hono';

import { limitKey, loadLimits, monthOf, monthSpend } from '../ai/budget.js';
import { resolveActingUser } from '../auth/acting-user.js';
import { requirePermissionInStores, storesGranting } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { appendAudit } from '../identity/audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zJson } from '../middleware/validator-hook.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

const toRp = (milli: number): number => Math.ceil(milli / 1000);

export function createAiRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>()
    .get('/usage', (c) =>
      withIdentityErrors(c, async () => {
        const tenantId = tenantIdFromContext(c);
        const now = deps.now();
        const body = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, now);
          const granted = await storesGranting(db, {
            userId: acting.userId,
            tenantId,
            permissionId: PERM.limitManage,
          });
          if (!granted.tenantWide && granted.storeIds.length === 0) {
            throw new ApiError('PERMISSION_DENIED');
          }
          const [limits, spend] = [await loadLimits(db), await monthSpend(db, now)];
          const limit = (scope: AiLimitScope, id: string) =>
            limits.get(limitKey(scope, id)) ?? null;
          const stores = granted.storeIds.map((storeId) => ({
            storeId,
            limitRp: limit('store', storeId),
            spentRp: toRp(spend.byStore.get(storeId) ?? 0),
          }));
          if (!granted.tenantWide) return { month: monthOf(now).label, stores };
          const users = await db.selectFrom('users').select('id').execute();
          return {
            month: monthOf(now).label,
            business: { limitRp: limit('business', ''), spentRp: toRp(spend.all) },
            stores,
            features: AI_FEATURES.map((feature) => ({
              feature,
              limitRp: limit('feature', feature),
              spentRp: toRp(spend.byFeature.get(feature) ?? 0),
            })),
            users: users
              .map((u) => ({
                userId: u.id,
                limitRp: limit('user', u.id),
                spentRp: toRp(spend.byUser.get(u.id) ?? 0),
              }))
              .filter((u) => u.limitRp !== null || u.spentRp > 0),
          };
        });
        return c.json(AiUsageRes.parse(body));
      }),
    )
    .put('/limits', zJson(PutAiLimitReq), (c) =>
      withIdentityErrors(c, async () => {
        const body = c.req.valid('json');
        const tenantId = tenantIdFromContext(c);
        const t = deps.now();
        const scopeId = body.scope === 'business' ? '' : body.scopeId;
        await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, t);
          // A store's limit needs the power at that store; every other one, business-wide.
          const stores: string[] = [];
          if (body.scope === 'store') {
            const store = await db
              .selectFrom('stores')
              .select('id')
              .where('id', '=', scopeId)
              .executeTakeFirst();
            if (store === undefined) throw new ApiError('PERMISSION_DENIED');
            stores.push(store.id);
          }
          if (body.scope === 'user') {
            const user = await db
              .selectFrom('users')
              .select('id')
              .where('id', '=', scopeId)
              .executeTakeFirst();
            if (user === undefined) throw new ApiError('PERMISSION_DENIED');
          }
          await requirePermissionInStores(
            db,
            { userId: acting.userId, tenantId, permissionId: PERM.limitManage },
            stores,
          );

          const before = await db
            .selectFrom('aiLimits')
            .select('monthlyRp')
            .where('scope', '=', body.scope)
            .where('scopeId', '=', scopeId)
            .executeTakeFirst();
          if (body.monthlyRp === null) {
            await db
              .deleteFrom('aiLimits')
              .where('scope', '=', body.scope)
              .where('scopeId', '=', scopeId)
              .execute();
          } else {
            await db
              .insertInto('aiLimits')
              .values({
                tenantId,
                scope: body.scope,
                scopeId,
                monthlyRp: String(body.monthlyRp),
                updatedBy: acting.userId,
                updatedAt: String(t),
              })
              .onConflict((oc) =>
                oc.columns(['tenantId', 'scope', 'scopeId']).doUpdateSet({
                  monthlyRp: String(body.monthlyRp),
                  updatedBy: acting.userId,
                  updatedAt: String(t),
                }),
              )
              .execute();
          }
          await appendAudit(db, tenantId, {
            actorUserId: acting.userId,
            action: 'ai_limits.changed',
            entityType: 'ai_limit',
            // A feature is no record: its name rides in the before/after.
            entityId:
              body.scope === 'business' ? tenantId : body.scope === 'feature' ? null : scopeId,
            before: {
              scope: body.scope,
              scopeId,
              monthlyRp: before === undefined ? null : Number(before.monthlyRp),
            },
            after: { scope: body.scope, scopeId, monthlyRp: body.monthlyRp },
            at: t,
          });
        });
        return c.json({ scope: body.scope, scopeId, monthlyRp: body.monthlyRp });
      }),
    );
}
