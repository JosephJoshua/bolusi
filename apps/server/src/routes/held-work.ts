// Work by someone who has since left the store (owner decision 2026-12-09; oplog/steps/departed.ts).
//
//   GET  /v1/held-work         what waits for this owner: by person, device and store, oldest first
//   POST /v1/held-work/decide  take in ("accept") or turn down ("decline") one person's changes
//                              from one device at one store, all together, so a payment and the
//                              servisan it belongs to are never split
//
// Only who may deactivate staff at that store decides, as an owner's decision: on a shared device
// with the approval PIN (DECISION_PIN_REQUIRED otherwise), and for work by an owner only the main
// owner, as for deactivating one. That proof also stands for the decision sessions the held changes
// no longer carry (a discount, a refund): the owner vouches for them by taking them in. Taking work in judges it again in full (pipeline.ts
// `judgeHeldOps`) with its author as they were at the store; a change a rule still refuses keeps
// its refusal.
import type { DB, TenantDb } from '@bolusi/db-server';
import {
  zHeldWorkDecision,
  zSignedOperation,
  type HeldChange,
  type HeldWorkDecided,
  type HeldWorkGroup,
  type SignedOperation,
} from '@bolusi/schemas';
import { Hono } from 'hono';
import type { ExpressionBuilder } from 'kysely';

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
  readonly seq: number;
  readonly userId: string;
  readonly storeId: string;
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly opAt: number;
  readonly op: unknown;
}

const HELD_COLUMNS = [
  'id',
  'deviceId',
  'seq',
  'userId',
  'storeId',
  'type',
  'entityType',
  'entityId',
  'opAt',
  'op',
] as const;

/**
 * How long a decision holds the rows it claimed. One whose server stopped before it judged them
 * leaves them 'deciding'; past this they wait again, so the work is never stuck out of sight.
 */
export const HELD_DECIDING_LEASE_MS = 10 * 60_000;

/** Rows waiting for a decision at `now`: never claimed, or claimed by one that never finished. */
function waitingAt(now: number) {
  return (eb: ExpressionBuilder<DB, 'heldOperations'>) =>
    eb.or([
      eb('status', '=', 'waiting'),
      eb.and([
        eb('status', '=', 'deciding'),
        eb('decidedAt', '<', String(now - HELD_DECIDING_LEASE_MS)),
      ]),
    ]);
}

async function waitingRows(db: TenantDb, now: number): Promise<HeldRow[]> {
  const rows = await db
    .selectFrom('heldOperations')
    .select(HELD_COLUMNS)
    .where(waitingAt(now))
    .orderBy('deviceId')
    .orderBy('seq')
    .execute();
  return rows.map(heldRow);
}

function heldRow<R extends { readonly seq: string; readonly opAt: string }>(row: R) {
  return { ...row, seq: Number(row.seq), opAt: Number(row.opAt) };
}

/**
 * Take one group's waiting rows for a decision in one statement, in seq order: declined at once, or
 * 'deciding' while they are judged. A second decision on the same group finds nothing waiting.
 */
async function claimGroup(
  db: TenantDb,
  group: { readonly deviceId: string; readonly userId: string; readonly storeId: string },
  claim: { readonly status: 'deciding' | 'declined'; readonly by: string; readonly at: number },
): Promise<HeldRow[]> {
  const rows = await db
    .updateTable('heldOperations')
    .set({ status: claim.status, decidedBy: claim.by, decidedAt: claim.at })
    .where(waitingAt(claim.at))
    .where('deviceId', '=', group.deviceId)
    .where('userId', '=', group.userId)
    .where('storeId', '=', group.storeId)
    .returning(HELD_COLUMNS)
    .execute();
  return rows.map(heldRow).sort((a, b) => a.seq - b.seq);
}

type HeldDetails = Pick<HeldChange, 'subject' | 'part' | 'amount' | 'kind'>;

function payloadOf(op: unknown): Record<string, unknown> {
  const parsed: unknown = typeof op === 'string' ? JSON.parse(op) : op;
  const payload =
    parsed !== null && typeof parsed === 'object'
      ? (parsed as { readonly payload?: unknown }).payload
      : undefined;
  return payload !== null && typeof payload === 'object'
    ? (payload as Record<string, unknown>)
    : {};
}

function labelIn(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null;
  const label = (value as { readonly label?: unknown }).label;
  return typeof label === 'string' ? label : null;
}

/**
 * What each held change is about, read from its own payload the way every module writes it: the
 * servisan number a money or stock line carries as its label, the part and how many, the amount.
 * A servisan change without one takes the number its servisan was opened with, here or earlier.
 */
async function heldDetails(
  db: TenantDb,
  rows: readonly HeldRow[],
): Promise<ReadonlyMap<string, HeldDetails>> {
  const payloads = new Map(rows.map((row) => [row.id, payloadOf(row.op)] as const));
  const numberOf = new Map<string, string>();
  for (const row of rows) {
    const ticketNumber = payloads.get(row.id)!['ticketNumber'];
    if (row.entityType === 'repair_ticket' && typeof ticketNumber === 'string') {
      numberOf.set(row.entityId, ticketNumber);
    }
  }
  const unnumbered = [
    ...new Set(
      rows
        .filter((row) => row.entityType === 'repair_ticket' && !numberOf.has(row.entityId))
        .map((row) => row.entityId),
    ),
  ];
  if (unnumbered.length > 0) {
    for (const ticket of await db
      .selectFrom('repairTickets')
      .select(['id', 'ticketNumber'])
      .where('id', 'in', unnumbered)
      .execute()) {
      numberOf.set(ticket.id, ticket.ticketNumber);
    }
  }
  const itemIds = [
    ...new Set(
      [...payloads.values()].flatMap((payload) =>
        typeof payload['itemId'] === 'string' ? [payload['itemId']] : [],
      ),
    ),
  ];
  const itemNames = new Map(
    itemIds.length === 0
      ? []
      : (
          await db
            .selectFrom('inventoryItems')
            .select(['id', 'name'])
            .where('id', 'in', itemIds)
            .execute()
        ).map((item) => [item.id, item.name] as const),
  );
  const out = new Map<string, HeldDetails>();
  for (const row of rows) {
    const payload = payloads.get(row.id)!;
    const itemName =
      typeof payload['itemId'] === 'string' ? itemNames.get(payload['itemId']) : undefined;
    const qty = payload['qty'];
    out.set(row.id, {
      subject:
        labelIn(payload['document']) ??
        labelIn(payload['use']) ??
        (row.entityType === 'repair_ticket' ? (numberOf.get(row.entityId) ?? null) : null),
      part:
        itemName !== undefined && Number.isInteger(qty)
          ? { name: itemName, qty: qty as number }
          : null,
      amount: Number.isInteger(payload['amount']) ? (payload['amount'] as number) : null,
      kind: typeof payload['kind'] === 'string' ? payload['kind'] : null,
    });
  }
  return out;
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
          const rows = await waitingRows(db, deps.now());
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
            const ending = departureEnding(departures, first.opAt);
            const details = await heldDetails(db, held);
            out.push({
              deviceId: first.deviceId,
              deviceName: device.name,
              userId: first.userId,
              userName: person.name,
              storeId: first.storeId,
              leftAt: ending?.leftAt ?? first.opAt,
              rolesChanged:
                ending !== null && ending.returnedAt === ending.leftAt && !ending.rightsChanged,
              rightsChanged: ending?.rightsChanged === true,
              changes: held.map((row) => ({
                id: row.id,
                type: row.type,
                entityType: row.entityType,
                entityId: row.entityId,
                at: row.opAt,
                ...details.get(row.id),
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
          // Claimed before anything else is decided, in this transaction: a check below that refuses
          // rolls the claim back with it.
          const rows = await claimGroup(
            db,
            { deviceId: body.deviceId, userId: body.userId, storeId },
            {
              status: body.decision === 'decline' ? 'declined' : 'deciding',
              by: acting.userId,
              at: t,
            },
          );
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

        if (body.decision === 'decline') {
          const answer: HeldWorkDecided = {
            accepted: 0,
            declined: decided.rows.length,
            refused: [],
          };
          return c.json(answer);
        }

        // The rows this decision claimed, from 'deciding' to how they were judged.
        const mark = async (
          status: 'waiting' | 'accepted' | 'refused',
          ids: readonly string[],
          why: (id: string) => { readonly code: string; readonly reason: string } | null = () =>
            null,
        ) => {
          if (ids.length === 0) return;
          await deps.forTenant(tenantId, async (db) => {
            for (const id of ids) {
              await db
                .updateTable('heldOperations')
                .set(
                  status === 'waiting'
                    ? { status, decidedBy: null, decidedAt: null, reason: null, code: null }
                    : {
                        status,
                        decidedBy: decided.acting.userId,
                        decidedAt: t,
                        reason: why(id)?.reason ?? null,
                        code: why(id)?.code ?? null,
                      },
                )
                .where('id', '=', id)
                .where('status', '=', 'deciding')
                // Only this decision's own claim: one taken over after its lease is the other's.
                .where('decidedBy', '=', decided.acting.userId)
                .where('decidedAt', '=', String(t))
                .execute();
            }
          });
        };

        const ops: SignedOperation[] = [];
        const ending = new Map<string, Departure>();
        const queue = deps.tenantPushQueue ?? ((_tenantId, task) => task());
        const judge = () => {
          for (const row of decided.rows) ops.push(zSignedOperation.parse(row.op));
          for (const op of ops) {
            const departure = departureEnding(decided.departures, op.timestamp);
            if (departure !== null) ending.set(op.id, departure);
          }
          return judgeHeldOps(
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
          );
        };
        let results: Awaited<ReturnType<typeof judgeHeldOps>>['results'];
        try {
          ({ results } = await queue(tenantId, judge));
        } catch (error) {
          // Not judged: the work waits for the owner again.
          await mark(
            'waiting',
            decided.rows.map((row) => row.id),
          );
          throw error;
        }
        const typeOf = new Map(ops.map((op) => [op.id, op.type]));
        const taken = results.filter((r) => r.status !== 'rejected').map((r) => r.id);
        const refusals = results.flatMap((r) => (r.status === 'rejected' ? [r] : []));
        const refused = refusals.map((r) => ({
          id: r.id,
          type: typeOf.get(r.id) ?? '',
          reason: r.reason,
        }));
        await mark('accepted', taken);
        const why = new Map(refusals.map((r) => [r.id, { code: r.code, reason: r.reason }]));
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
