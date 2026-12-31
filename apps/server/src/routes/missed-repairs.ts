// Servisan staff did not record (product-scope.md, "Servisan staff did not record"): what the main
// owner reads and answers. The main owner alone, since a report may be about a store owner or a
// Manajer. Read live and never synced; an answer keeps who gave it and is not in Riwayat perubahan,
// which others read.
//
//   GET  /v1/missed-repairs                      reports, phones without a slip, stores with fewer
//                                                servisan than usual (@bolusi/schemas MissedRepairs)
//   GET  /v1/missed-repairs/:id/photo            one's photo
//   POST /v1/missed-repairs/:id/decision         "Benar", "Tidak terbukti", or taking it back
//   POST /v1/missed-repairs/stores/:storeId/link the code on the store's sign, made or replaced
import type { TenantDb } from '@bolusi/db-server';
import { reportCodeFor } from '@bolusi/modules/repair';
import {
  zMissedRepairDecisionRequest,
  zReportLinkRequest,
  zUuid,
  type MissedRepairPhoto,
  type MissedRepairs,
  type ReportLink,
} from '@bolusi/schemas';
import type { Context } from 'hono';
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import { isTenantAdmin, requireMainOwner } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { withIdentityErrors } from '../identity/errors.js';
import { mediaBlobStore } from '../media/config.js';
import { streamToBytes } from '../media/blob-store.js';
import { zJson } from '../middleware/validator-hook.js';
import { readMissedRepairs } from '../missed-repairs/service.js';
import { createWithTenant } from '../tenant.js';

const idParam = (c: Context<AppEnv>, name: string): string => {
  const id = zUuid.safeParse(c.req.param(name));
  if (!id.success) throw new ApiError('VALIDATION_FAILED');
  return id.data.toLowerCase();
};

export function createMissedRepairsRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  /** Reading takes who they are, proven as for any owner's figures; answering takes their approval too. */
  const requireReader = async (c: Context<AppEnv>, db: TenantDb): Promise<void> => {
    const acting = await resolveActingUser(c, db, deps.now());
    if (!(await isTenantAdmin(db, acting.tenantId, acting.userId))) {
      throw new ApiError('PERMISSION_DENIED');
    }
  };

  return new Hono<AppEnv>()
    .get('/', (c) =>
      withIdentityErrors(c, async () =>
        c.json<MissedRepairs>(
          await withTenant(c, async (db) => {
            await requireReader(c, db);
            return readMissedRepairs(db, deps.now());
          }),
        ),
      ),
    )
    .get('/:id/photo', (c) =>
      withIdentityErrors(c, async () => {
        const id = idParam(c, 'id');
        const found = await withTenant(c, async (db) => {
          await requireReader(c, db);
          const report = await db
            .selectFrom('repairReports')
            .select('photo')
            .where('id', '=', id)
            .executeTakeFirst();
          if (report !== undefined) return { bytes: report.photo, storageKey: null };
          const phone = await db
            .selectFrom('repairUnlistedPhones as p')
            .innerJoin('media as m', 'm.id', 'p.mediaId')
            .select('m.storageKey')
            .where('p.id', '=', id)
            .where('m.status', '=', 'complete')
            .executeTakeFirst();
          return { bytes: null, storageKey: phone?.storageKey ?? null };
        });
        // Still on its way from the store's device reads as not there yet.
        if (found.bytes === null && found.storageKey === null) throw new ApiError('NOT_FOUND');
        const bytes =
          found.bytes ?? (await streamToBytes(await mediaBlobStore().getStream(found.storageKey!)));
        return c.json<MissedRepairPhoto>({ jpeg: Buffer.from(bytes).toString('base64') });
      }),
    )
    .post('/:id/decision', zJson(zMissedRepairDecisionRequest), (c) =>
      withIdentityErrors(c, async () => {
        const id = idParam(c, 'id');
        const { verdict } = c.req.valid('json');
        await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, deps.now());
          await requireMainOwner(db, acting);
          const item =
            (await db
              .selectFrom('repairReports')
              .select('id')
              .where('id', '=', id)
              .executeTakeFirst()) ??
            (await db
              .selectFrom('repairUnlistedPhones')
              .select('id')
              .where('id', '=', id)
              .executeTakeFirst());
          if (item === undefined) throw new ApiError('NOT_FOUND');
          if (verdict === null) {
            await db.deleteFrom('repairMissedDecisions').where('itemId', '=', id).execute();
            return;
          }
          const answer = { verdict, decidedBy: acting.userId, decidedAt: deps.now() };
          await db
            .insertInto('repairMissedDecisions')
            .values({ itemId: id, tenantId: acting.tenantId, ...answer })
            .onConflict((on) => on.column('itemId').doUpdateSet(answer))
            .execute();
        });
        return c.json({ done: true as const });
      }),
    )
    .post('/stores/:storeId/link', zJson(zReportLinkRequest), (c) =>
      withIdentityErrors(c, async () => {
        const storeId = idParam(c, 'storeId');
        const { replace } = c.req.valid('json');
        const code = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, deps.now());
          await requireMainOwner(db, acting);
          // Another business's store reads as absent under RLS: a denial, never a 404.
          const store = await db
            .selectFrom('stores')
            .select('closedAt')
            .where('id', '=', storeId)
            .forUpdate()
            .executeTakeFirst();
          if (store === undefined) throw new ApiError('PERMISSION_DENIED');
          if (store.closedAt !== null) throw new ApiError('NOT_FOUND');
          const link = await db
            .selectFrom('repairReportLinks')
            .select('code')
            .where('storeId', '=', storeId)
            .executeTakeFirst();
          if (link !== undefined && !replace) return link.code;
          const nonce = Buffer.from(deps.serverCrypto.randomBytes(16)).toString('hex');
          const made = {
            code: reportCodeFor({ tenantId: acting.tenantId, storeId }, nonce, (data) =>
              deps.serverCrypto.sha256(data),
            ),
            madeBy: acting.userId,
            madeAt: deps.now(),
          };
          await db
            .insertInto('repairReportLinks')
            .values({ storeId, tenantId: acting.tenantId, ...made })
            .onConflict((on) => on.column('storeId').doUpdateSet(made))
            .execute();
          return made.code;
        });
        return c.json<ReportLink>({ code });
      }),
    );
}
