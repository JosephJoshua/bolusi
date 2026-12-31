// POST /v1/sync/pull query + devices sidecar (api/01-sync §4, §4.1, §4.3). A READ: it serves the
// tenant's op stream by serverSeq cursor within the device's pull scope, plus a full devices
// snapshot when the client's echoed directory version is stale. Runs inside one `forTenant`
// transaction (10-db §6) so RLS backstops the scope filter (SEC-SYNC-09; security-guide §4.1).
//
// db-server's generated types do not reach apps/server (task 39), so the query layer is unchecked
// against the schema — the real-Postgres tests are the correctness gate for column names, not tsc.
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import {
  operationFromSignedCoreJcs,
  PLATFORM_ENTITY,
  PLATFORM_OP,
  readPermissionsOf,
  storeRecordTypes,
  typesReadWith,
  visitTypes,
  type VisitScopeRegistry,
} from '@bolusi/core';
import {
  DECLINED_BY_OWNER_REASON,
  MAX_HELD_REFUSED,
  type DeviceInfo,
  type HeldRefusal,
  type PullRequest,
  type PullResponse,
  type SignedOperation,
} from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { PAY_PERMISSION } from '@bolusi/modules/pay';
import { storePeople, storeUserIds } from '../identity/bundle.js';
import { recentLimitUses } from '../identity/limit-uses.js';
import { paidElsewhere } from '../identity/paid-elsewhere.js';
import { kindsReadWith, othersAsk, withheldKinds } from './private-asks.js';
import { deviceReadSet, ownerLeft, personalDeviceReadSet, personExtraReadSet } from './read-set.js';

/** The token-authenticated device pulling (api/00 §3; store null = system/tenant-scoped device). */
export interface PullIdentity {
  readonly deviceId: string;
  readonly tenantId: string;
  readonly storeId: string | null;
  /**
   * A person pull: the person a valid person session names on this device (the route checked it).
   * Served only what they may read beyond the device, for their session; never the device's own.
   */
  readonly personUserId?: string;
  /**
   * A store visit (with `personUserId`): the other store the person works at whose ops they read,
   * all they may read there (the route checked they work there). Its ops replace the device's own
   * store's for the pull; the device holds none of them.
   */
  readonly visitStoreId?: string;
}

/**
 * A ready copy's pull (sync/copy): the ops a device of `storeId` reading `readSet` would get, for
 * the server's copy of such a device's database. It is no device's own pull, so it moves no
 * device's pull cursor and carries no device's held changes.
 */
export interface CopyPullIdentity {
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly readSet: readonly string[];
  /** For someone's own devices: without the requests only their asker may read (private-asks.ts). */
  readonly personal: boolean;
}

export interface PullDeps {
  readonly forTenant: ForTenant;
  readonly now: () => number;
  /** Which permission each op type is read with: a device is sent only what its read set covers. */
  readonly readScope: VisitScopeRegistry;
}

/**
 * How long a decided held change keeps riding its device's pull. The device takes each answer once
 * and ignores repeats, so this only has to outlast a device left off for a long while.
 */
export const HELD_REFUSED_WINDOW_MS = 60 * 24 * 60 * 60_000;

/**
 * This device's held changes the owner decided against (routes/held-work.ts): turned down, or taken
 * in and refused by a rule after all. Newest first, so a long list still carries the latest.
 */
async function heldRefusedOf(db: TenantDb, deviceId: string, now: number): Promise<HeldRefusal[]> {
  const rows = await db
    .selectFrom('heldOperations')
    .select(['id', 'status', 'code', 'reason'])
    .where('deviceId', '=', deviceId)
    .where('status', 'in', ['declined', 'refused'])
    .where('decidedAt', '>=', String(now - HELD_REFUSED_WINDOW_MS))
    .orderBy('decidedAt', 'desc')
    .limit(MAX_HELD_REFUSED)
    .execute();
  return rows.map((row) =>
    row.status === 'declined'
      ? { opId: row.id, code: 'PERMISSION_DENIED', reason: DECLINED_BY_OWNER_REASON }
      : {
          opId: row.id,
          code: row.code ?? 'RULE_VIOLATED',
          reason: (row.reason ?? 'refused').slice(0, 512),
        },
  );
}

/**
 * Reconstruct the wire `SignedOperation` from the stored row. The signed core is served from the
 * VERBATIM JCS text (`signed_core_jcs`, 10-db §2.1) — never re-serialized from typed columns, whose
 * numeric round-trip can differ from the signed bytes and fail client-side verification (05 §3).
 * The client re-canonicalizes the parsed core (JCS is a fixpoint under JSON.parse∘canonicalize) to
 * recover the exact signed bytes, so parsing here is loss-free. `hash`/`signature` are the derived
 * §2.2 fields, stored in their own columns and re-attached.
 */
function reconstructWireOp(row: {
  signedCoreJcs: string;
  hash: string;
  signature: string;
}): SignedOperation {
  return operationFromSignedCoreJcs(row.signedCoreJcs, row);
}

/**
 * The per-tenant `devicesDirectoryVersion` (api/01-sync §4.1). No dedicated column exists server-
 * side (10-db has only the client-side `sync_state.devices_directory_version`) and this task adds
 * no migration, so it is DERIVED from the append-only device directory: `SNAPSHOT_SHAPE_OFFSET +
 * count(devices) + count(revoked devices)`. Devices are never hard-deleted (terminal `revoked`, no un-revoke —
 * 03-state-machines §5), so this is strictly monotonic and bumps by exactly one on every enrollment
 * (a new row) and every revocation (a newly-non-null `revoked_at`) — precisely "bumped on any device
 * enrollment/revocation". Tenant-wide (all stores), scoped by the `forTenant` RLS predicate; the
 * client treats it as opaque (api/00 §10).
 *
 * ── WHAT ACTUALLY MAKES THIS SAFE: the DDL CHECK, not the terminality argument ─────────────────
 *
 * This counts `revoked_at IS NOT NULL` while `deviceSnapshot` below reports `status = 'revoked'` —
 * TWO DIFFERENT COLUMNS. If they could ever disagree, a revocation would change the snapshot
 * WITHOUT bumping the version, the client's echoed version would still match, and it would keep
 * trusting a revoked device's signing key indefinitely. What forbids that divergence is the devices
 * DDL constraint `CHECK (status = 'active' OR revoked_at IS NOT NULL)`
 * (packages/db-server/migrations/0002_platform_directory.ts) — status `revoked` REQUIRES a non-null
 * `revoked_at`, so every state this counter reports as revoked is exactly the set the snapshot
 * reports as revoked. A future migration dropping that CHECK silently un-couples the two and
 * re-opens the hole; cited here so the connection is not left to be rediscovered.
 */
async function directoryVersion(db: TenantDb): Promise<number> {
  const row = await db
    .selectFrom('devices')
    .select((eb) => [eb.fn.countAll().as('total'), eb.fn.count('revokedAt').as('revoked')])
    .executeTakeFirstOrThrow();
  return SNAPSHOT_SHAPE_OFFSET + Number(row.total) + Number(row.revoked);
}

/**
 * Raised whenever what a snapshot holds changes, so every device's stored version stops matching
 * once and it fetches the new snapshot; the client re-verifies its quarantined ops against every
 * sidecar it receives (core sync/pull.ts), which releases the ones the old snapshot left unknown.
 * A version stored under the old offset is far below the new one, so the two never meet.
 * 1_000_000 (from 0): the snapshot became every device of the tenant, not only the puller's store's.
 */
const SNAPSHOT_SHAPE_OFFSET = 1_000_000;

/**
 * The devices sidecar snapshot (api/01-sync §4.1): EVERY device of the tenant, including the
 * tenant-scoped `kind: 'system'` device and any revoked devices (their historical signatures must
 * stay verifiable; the client keeps them for pull-side verification). Never contains other
 * tenants' devices (RLS).
 *
 * Not narrowed to the puller's store: the pull serves every `storeId IS NULL` op of the tenant,
 * and a member device at ANY store may author one (a locale change, a tenant inventory item, a
 * central money account). The client verifies each pulled op against this list, so a list without
 * the other stores' keys left those ops unverifiable and quarantined them on every other store.
 * Public keys are not secret, and the list carries no op content.
 */
async function deviceSnapshot(db: TenantDb): Promise<DeviceInfo[]> {
  const rows = await db
    .selectFrom('devices')
    .select(['id', 'storeId', 'kind', 'signingKeyPublic', 'status', 'revokedAt'])
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    kind: row.kind === 'system' ? 'system' : 'member',
    signingKeyPublic: row.signingKeyPublic,
    status: row.status === 'revoked' ? 'revoked' : 'active',
    revokedAt: row.revokedAt === null ? null : Number(row.revokedAt),
  }));
}

/**
 * Whether the pulled row, a conflict's detection or its acknowledgement (both keyed by the conflict
 * id), is about a change of one of `types`: either change the detection names.
 */
function conflictAbout(types: readonly string[]): RawBuilder<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM operations AS d
    JOIN operations AS s
      ON s.id IN ((d.payload->>'opAId')::uuid, (d.payload->>'opBId')::uuid)
    WHERE d.tenant_id = operations.tenant_id
      AND d.type = ${PLATFORM_OP.conflictDetected}
      AND d.entity_id = operations.entity_id
      AND s.type IN (${sql.join(types)})
  )`;
}

/**
 * What a reader at `cursor` must put right when the server was restored from a backup that ends
 * before it (migration 0169): numbers between a restore's `kept_through` and `resumed_from` were only
 * ever given to changes the restore lost. The earliest such restore answers first; the reader's next
 * page starts where that backup ended, and meets a later restore from there.
 */
async function restoredSince(
  db: TenantDb,
  tenantId: string,
  deviceId: string | undefined,
  cursor: number,
): Promise<{
  readonly keptThrough: number;
  readonly answer: NonNullable<PullResponse['restored']>;
} | null> {
  const restore = await db
    .selectFrom('logRestores')
    .select(['keptThrough', 'lastOpAt'])
    .where('tenantId', '=', tenantId)
    .where('keptThrough', '<', String(cursor))
    .where('resumedFrom', '>', String(cursor))
    .orderBy('resumedFrom')
    .executeTakeFirst();
  if (restore === undefined) return null;
  const chains = await db
    .selectFrom('operations')
    .select((eb) => ['deviceId', eb.fn.max('seq').as('seq')])
    .where('serverSeq', '<=', restore.keptThrough)
    .groupBy('deviceId')
    .execute();
  const own =
    deviceId === undefined
      ? undefined
      : await db
          .selectFrom('devices')
          .select('lastSeq')
          .where('id', '=', deviceId)
          .executeTakeFirst();
  return {
    keptThrough: Number(restore.keptThrough),
    answer: {
      lastSeq: Number(own?.lastSeq ?? 0),
      kept: Object.fromEntries(chains.map((chain) => [chain.deviceId, Number(chain.seq)])),
      lastOpAt: Number(restore.lastOpAt),
    },
  };
}

export async function runPull(
  deps: PullDeps,
  identity: PullIdentity | CopyPullIdentity,
  request: PullRequest,
): Promise<PullResponse> {
  const copy = 'readSet' in identity ? identity : undefined;
  const pulling = 'readSet' in identity ? undefined : identity;
  return deps.forTenant(identity.tenantId, async (db) => {
    const limit = request.limit; // schema default 500, hard max 500 (api/01-sync §4)
    // Permission-scoped sync: the types read with a permission outside the device's read set are
    // never sent. Filtering out (rather than listing what is allowed) keeps a type every device
    // reads, like sign-in records, flowing without a lookup.
    const device =
      pulling === undefined
        ? undefined
        : await db
            .selectFrom('devices')
            .select(['personalUserId'])
            .where('id', '=', pulling.deviceId)
            .executeTakeFirst();
    const readDevice = {
      storeId: identity.storeId,
      personalUserId: device?.personalUserId ?? null,
    };
    // The cursor stays where it is, so if they come back the phone goes on from there.
    if (pulling !== undefined && (await ownerLeft(db, identity.tenantId, readDevice))) {
      return {
        ops: [],
        nextCursor: request.cursor,
        hasMore: false,
        serverTime: deps.now(),
        readSet: [],
      };
    }
    const person = pulling?.personUserId;
    const visit = person === undefined ? undefined : pulling?.visitStoreId;
    const storeId = visit ?? identity.storeId;
    const readSet =
      copy !== undefined
        ? [...copy.readSet].sort()
        : person === undefined
          ? await deviceReadSet(db, identity.tenantId, readDevice, deps.readScope)
          : visit !== undefined
            ? await personalDeviceReadSet(db, identity.tenantId, person, visit, deps.readScope)
            : await personExtraReadSet(db, identity.tenantId, readDevice, person, deps.readScope);
    const allowed = new Set(readSet);
    const hidden = typesReadWith(
      deps.readScope,
      readPermissionsOf(deps.readScope).filter((read) => !allowed.has(read)),
    );
    // A conflict is read with what it is about: one about a change its reader may not see is never
    // sent (it would name the change and who made it). A person at the device's own store reads the
    // device's share and theirs beyond it.
    const reads = new Set(
      person !== undefined && visit === undefined
        ? [...readSet, ...(await deviceReadSet(db, identity.tenantId, readDevice, deps.readScope))]
        : readSet,
    );
    const unseen = typesReadWith(
      deps.readScope,
      readPermissionsOf(deps.readScope).filter((read) => !reads.has(read)),
    );
    // Someone's own device, and whoever reads for their session, are not sent what another person
    // asked for privately.
    const reader = person ?? readDevice.personalUserId;
    const withheld = reader !== null || copy?.personal === true ? withheldKinds(reads) : [];
    // A person pull is the same stream cut to the person's extra reads: only types read with one of
    // them, so nothing the device already holds (or every device reads) comes twice, and the store's
    // conflicts the person may read, which the person store holds whole in place of the device's.
    // A visit's is cut to what they read in the store visited, which the device holds none of.
    const only =
      person === undefined
        ? undefined
        : visit !== undefined
          ? visitTypes(deps.readScope, readSet)
          : readSet.length === 0
            ? []
            : [...typesReadWith(deps.readScope, readSet), ...storeRecordTypes(deps.readScope)];
    // A catch-up pull asks for older ops of newly readable types only, up to where its normal pull
    // already is. What it asks for is still limited to what the device may read now.
    const backfill =
      request.backfill === undefined
        ? undefined
        : {
            types: typesReadWith(
              deps.readScope,
              request.backfill.reads.filter((read) => allowed.has(read)),
            ),
            through: request.backfill.through,
            // Withheld from this person until now; a shared device had them all along.
            asks:
              reader === null
                ? []
                : kindsReadWith(request.backfill.reads.filter((read) => allowed.has(read))),
          };
    // This server was restored from a backup, and the reader had pulled past what the backup holds.
    const restored =
      backfill === undefined
        ? await restoredSince(db, identity.tenantId, pulling?.deviceId, request.cursor)
        : null;
    if (restored !== null) {
      return {
        ops: [],
        nextCursor: restored.keptThrough,
        hasMore: true,
        serverTime: deps.now(),
        readSet: [...readSet],
        restored: restored.answer,
      };
    }
    // The v0 pull scope (api/01-sync §4.3): `serverSeq > cursor AND (storeId = device.storeId OR
    // storeId IS NULL)`, ORDER BY serverSeq. Fetch one MORE than the page: the extra row answers "is
    // there a next page?" without a second COUNT, and pins nextCursor to the last SERVED op.
    const rows =
      (backfill !== undefined && backfill.types.length === 0) || only?.length === 0
        ? []
        : await db
            .selectFrom('operations')
            .select(['serverSeq', 'signedCoreJcs', 'hash', 'signature'])
            // `server_seq` is int8 → derived as `Int8 = ColumnType<string, ...>` (the pg driver
            // returns int8 as a string), so the comparison operand is typed `string`. pg serializes
            // 500 and '500' to the same wire value — this honours the derived type.
            .where('serverSeq', '>', String(request.cursor))
            .where((eb) =>
              eb.or([
                eb('storeId', '=', storeId),
                eb('storeId', 'is', null),
                // An op another store sent this one (a transfer to it, or its arrival back home).
                eb('otherStoreId', '=', storeId),
              ]),
            )
            .$if(hidden.length > 0, (qb) => qb.where('type', 'not in', hidden))
            .$if(unseen.length > 0, (qb) =>
              qb.where((eb) =>
                eb.or([
                  eb('entityType', '<>', PLATFORM_ENTITY.conflict),
                  eb.not(conflictAbout(unseen)),
                ]),
              ),
            )
            .$if(withheld.length > 0, (qb) => qb.where((eb) => eb.not(othersAsk(withheld, reader))))
            .$if(only !== undefined, (qb) => qb.where('type', 'in', only ?? []))
            // A catch-up brings the conflicts about what became readable with the changes they name.
            .$if(backfill !== undefined, (qb) =>
              qb
                .where((eb) =>
                  eb.or([
                    eb('type', 'in', backfill?.types ?? []),
                    eb.and([
                      eb('entityType', '=', PLATFORM_ENTITY.conflict),
                      conflictAbout(backfill?.types ?? []),
                    ]),
                    ...(backfill === undefined || backfill.asks.length === 0
                      ? []
                      : [othersAsk(backfill.asks, reader)]),
                  ]),
                )
                .where('serverSeq', '<=', String(backfill?.through ?? 0)),
            )
            .orderBy('serverSeq')
            .limit(limit + 1)
            .execute();

    // The device asks from where it has applied everything: its pull cursor, which conflict
    // detection (Rule 1) and rules weighing what it could have known offline read.
    if (
      pulling !== undefined &&
      person === undefined &&
      backfill === undefined &&
      request.cursor > 0
    ) {
      await db
        .updateTable('devices')
        .set({
          lastPullCursor: sql`GREATEST(last_pull_cursor, ${String(request.cursor)}::bigint)`,
          lastPullAt: String(deps.now()),
        })
        .where('id', '=', pulling.deviceId)
        .execute();
    }

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const ops = page.map(reconstructWireOp);
    // Opaque cursor = the last SERVED serverSeq; on an empty page (cursor at head) echo the request
    // cursor verbatim so a resume neither gaps nor overlaps (api/01-sync §4, api/00 §10).
    const last = page[page.length - 1];
    const nextCursor = last === undefined ? request.cursor : Number(last.serverSeq);

    const response: PullResponse = {
      ops,
      nextCursor,
      hasMore,
      serverTime: deps.now(),
      readSet: [...readSet],
    };

    // The device visiting knows its own store's people only; the visit names the others.
    if (visit !== undefined && request.cursor === 0) {
      response.people = await storePeople(db, identity.tenantId, visit);
    }

    if (
      pulling !== undefined &&
      storeId !== null &&
      backfill === undefined &&
      !hasMore &&
      allowed.has(PAY_PERMISSION.read)
    ) {
      response.paidElsewhere = await paidElsewhere(
        db,
        storeId,
        await storeUserIds(db, storeId),
        deps.now(),
      );
    }

    // Everyone's: the day's total is one across the store's devices, whoever may read the records.
    // On every page: the changes of a page the device has read are ones it has heard of.
    if (
      pulling !== undefined &&
      person === undefined &&
      storeId !== null &&
      backfill === undefined
    ) {
      const uses = await recentLimitUses(db, storeId, deps.now());
      if (uses.length > 0) response.limitUses = uses;
    }

    // The device's own pull carries back its held changes the owner decided against.
    if (pulling !== undefined && person === undefined && backfill === undefined) {
      const heldRefused = await heldRefusedOf(db, pulling.deviceId, deps.now());
      if (heldRefused.length > 0) response.heldRefused = heldRefused;
    }

    // Devices sidecar (api/01-sync §4.1): only when the client's echoed version is stale. Equal ⇒
    // omit both fields (nothing changed since the client's last snapshot).
    // A person pull leaves it to the device's own pull: the device keeps one list of signers.
    const currentVersion = await directoryVersion(db);
    if (person === undefined && request.devicesDirectoryVersion !== currentVersion) {
      response.devices = await deviceSnapshot(db);
      response.devicesDirectoryVersion = currentVersion;
    }

    return response;
  });
}
