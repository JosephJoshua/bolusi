// Work by someone who has since left the store (owner decision 2026-12-09; oplog/steps/departed.ts).
//
//   GET  /v1/held-work         what waits for this owner: by person, device and store, oldest first
//   POST /v1/held-work/decide  take in ("accept") or turn down ("decline") one person's changes
//                              from one device at one store, all together, so a payment and the
//                              servisan it belongs to are never split
//
// Only who may deactivate staff at that store decides, as an owner's decision: on a shared device
// with the approval PIN (DECISION_PIN_REQUIRED otherwise), and for work by an owner only the main
// owner, as for deactivating one. Taking work in judges it again in full (pipeline.ts
// `judgeHeldOps`) with its author as they were at the store; a change a rule still refuses keeps
// its refusal.
import type { TenantDb } from '@bolusi/db-server';
import {
  zHeldWorkDecision,
  zSignedOperation,
  type HeldWorkDecided,
  type HeldWorkGroup,
  type SignedOperation,
} from '@bolusi/schemas';
import { Hono } from 'hono';

import { resolveActingUser } from '../auth/acting-user.js';
import {
  holdsOwnerPowers,
  isTenantAdmin,
  requireDecisionProof,
  requirePermission,
  storesGranting,
} from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { departureEnding, departuresOf, type Departure } from '../identity/departures.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zJson } from '../middleware/validator-hook.js';
import { judgeHeldOps } from '../oplog/pipeline.js';
import { announceChange, scopesOfOps } from '../realtime/announce.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';

interface HeldRow {
  readonly id: string;
  readonly deviceId: string;
  readonly userId: string;
  readonly storeId: string;
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly opAt: number;
  readonly op: unknown;
}

async function waitingRows(
  db: TenantDb,
  where: { readonly deviceId: string; readonly userId: string; readonly storeId: string } | null,
): Promise<HeldRow[]> {
  let query = db
    .selectFrom('heldOperations')
    .select(['id', 'deviceId', 'userId', 'storeId', 'type', 'entityType', 'entityId', 'opAt', 'op'])
    .where('status', '=', 'waiting');
  if (where !== null) {
    query = query
      .where('deviceId', '=', where.deviceId)
      .where('userId', '=', where.userId)
      .where('storeId', '=', where.storeId);
  }
  const rows = await query.orderBy('deviceId').orderBy('seq').execute();
  return rows.map((row) => ({ ...row, opAt: Number(row.opAt) }));
}

export function createHeldWorkRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>()
    .get('/', (c) =>
      withIdentityErrors(c, async () => {
        const groups = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, deps.now());
          // The stores where this person may deactivate staff; none at all is a list-scope denial,
          // never an empty list (security-guide §2.2).
          const { storeIds } = await storesGranting(db, {
            userId: acting.userId,
            tenantId: acting.tenantId,
            permissionId: PERM.userDeactivate,
          });
          if (storeIds.length === 0) {
            throw new PermissionDeniedError({
              actorUserId: acting.userId,
              permissionId: PERM.userDeactivate,
              scopeStoreId: null,
              reason: 'not_granted',
            });
          }
          const decides = new Set(storeIds);
          const rows = await waitingRows(db, null);
          const byGroup = new Map<string, HeldRow[]>();
          for (const row of rows) {
            if (!decides.has(row.storeId)) continue;
            // One store's work at a time: a device holds a store visit's apart from its own store's.
            const key = `${row.deviceId}|${row.userId}|${row.storeId}`;
            byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
          }
          const out: HeldWorkGroup[] = [];
          for (const held of byGroup.values()) {
            const first = held[0]!;
            const person = await db
              .selectFrom('users')
              .select('name')
              .where('id', '=', first.userId)
              .executeTakeFirstOrThrow();
            const device = await db
              .selectFrom('devices')
              .select('name')
              .where('id', '=', first.deviceId)
              .executeTakeFirstOrThrow();
            const departures = await departuresOf(db, first.userId, first.storeId);
            out.push({
              deviceId: first.deviceId,
              deviceName: device.name,
              userId: first.userId,
              userName: person.name,
              storeId: first.storeId,
              leftAt: departureEnding(departures, first.opAt)?.leftAt ?? first.opAt,
              changes: held.map((row) => ({
                id: row.id,
                type: row.type,
                entityType: row.entityType,
                entityId: row.entityId,
                at: row.opAt,
              })),
            });
          }
          return out.sort((a, b) => a.changes[0]!.at - b.changes[0]!.at);
        });
        return c.json({ groups });
      }),
    )
    .post('/decide', zJson(zHeldWorkDecision), (c) =>
      withIdentityErrors(c, async () => {
        const body = c.req.valid('json');
        const tenantId = tenantIdFromContext(c);
        const t = deps.now();
        const decided = await withTenant(c, async (db) => {
          const acting = await resolveActingUser(c, db, t);
          const storeId = body.storeId;
          // Allowed first: another store's or business's work is refused, never said to be missing.
          await requirePermission(db, {
            actor: acting,
            storeId,
            permissionId: PERM.userDeactivate,
          });
          const rows = await waitingRows(db, {
            deviceId: body.deviceId,
            userId: body.userId,
            storeId,
          });
          if (rows.length === 0) throw new ApiError('NOT_FOUND');
          // An owner's work is the main owner's to decide, as deactivating them is.
          if (body.userId !== acting.userId && (await holdsOwnerPowers(db, body.userId))) {
            if (!(await isTenantAdmin(db, tenantId, acting.userId))) {
              throw new PermissionDeniedError({
                actorUserId: acting.userId,
                permissionId: PERM.userDeactivate,
                scopeStoreId: storeId,
                reason: 'restriction_violated',
              });
            }
            requireDecisionProof(acting, PERM.userDeactivate);
          }
          const departures = await departuresOf(db, body.userId, storeId);
          return { acting, rows, storeId, departures };
        });

        const mark = async (
          status: 'accepted' | 'declined' | 'refused',
          ids: readonly string[],
          reason: (id: string) => string | null = () => null,
        ) => {
          if (ids.length === 0) return;
          await deps.forTenant(tenantId, async (db) => {
            for (const id of ids) {
              await db
                .updateTable('heldOperations')
                .set({ status, decidedBy: decided.acting.userId, decidedAt: t, reason: reason(id) })
                .where('id', '=', id)
                .where('status', '=', 'waiting')
                .execute();
            }
          });
        };

        if (body.decision === 'decline') {
          await mark(
            'declined',
            decided.rows.map((row) => row.id),
          );
          const answer: HeldWorkDecided = {
            accepted: 0,
            declined: decided.rows.length,
            refused: [],
          };
          return c.json(answer);
        }

        const ops: SignedOperation[] = decided.rows.map((row) => zSignedOperation.parse(row.op));
        const ending = new Map<string, Departure>();
        for (const op of ops) {
          const departure = departureEnding(decided.departures, op.timestamp);
          if (departure !== null) ending.set(op.id, departure);
        }
        const queue = deps.tenantPushQueue ?? ((_tenantId, task) => task());
        const { results } = await queue(tenantId, () =>
          judgeHeldOps(
            {
              forTenant: deps.forTenant,
              crypto: deps.serverCrypto,
              now: deps.now,
              newId: deps.newOpLogId,
              registry: deps.opRegistry,
              projections: deps.projections,
              ...(deps.detectConflicts === undefined
                ? {}
                : { detectConflicts: deps.detectConflicts }),
              ...(deps.systemWrites === undefined ? {} : { systemWrites: deps.systemWrites }),
              ...(deps.onConflictSurfaced === undefined
                ? {}
                : { onConflictSurfaced: deps.onConflictSurfaced }),
            },
            { deviceId: body.deviceId, tenantId },
            ops,
            ending,
          ),
        );
        const typeOf = new Map(ops.map((op) => [op.id, op.type]));
        const taken = results.filter((r) => r.status !== 'rejected').map((r) => r.id);
        const refused = results.flatMap((r) =>
          r.status === 'rejected'
            ? [{ id: r.id, type: typeOf.get(r.id) ?? '', reason: r.reason }]
            : [],
        );
        await mark('accepted', taken);
        const why = new Map(refused.map((r) => [r.id, r.reason]));
        await mark(
          'refused',
          refused.map((r) => r.id),
          (id) => why.get(id) ?? null,
        );
        const logged = new Set(results.filter((r) => r.status === 'accepted').map((r) => r.id));
        announceChange(
          deps,
          scopesOfOps(
            tenantId,
            ops.filter((op) => logged.has(op.id)),
            (type, payload) => deps.opRegistry.otherStoreOf(type, payload),
          ),
        );
        const answer: HeldWorkDecided = { accepted: taken.length, declined: 0, refused };
        return c.json(answer);
      }),
    );
}
