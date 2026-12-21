// "Riwayat perubahan" (owner decision 2026-12-16): who changed what and when, newest first.
//
//   GET /v1/audit   one page of the log, filtered by store, person, record, part of the app, kind
//                   and time; `next` continues it
//
// Read live from the signed log and never synced: an owner's device holds only what its store's
// staff may read (permission-scoped sync), and the log is the owner's. Only who holds
// `auth.audit_view` (owners) reads it, for the stores they hold it in; the business-wide record
// (roles, settings, the business's own changes) only the main owner. Three sources make it up:
// the changes the server took in (`operations`), the ones it refused (`refused_operations`), and
// the changes to people, roles, devices and settings made on the server (`identity_audit`).
import { AUTH_OP_AUDIT_KIND } from '@bolusi/core';
import type { DB, TenantDb } from '@bolusi/db-server';
import {
  AUDIT_DEFAULT_KINDS,
  AUDIT_LATE_MS,
  zAuditQuery,
  zLocation,
  type AuditChange,
  type AuditEntry,
  type AuditKind,
  type AuditValue,
} from '@bolusi/schemas';
import { Hono } from 'hono';
import { sql, type ExpressionBuilder, type RawBuilder, type SqlBool } from 'kysely';
import type { z } from 'zod';

import { resolveActingUser } from '../auth/acting-user.js';
import { isTenantAdmin, storesGranting } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { DENIAL_ACTION, PermissionDeniedError } from '../identity/denial-audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zQuery } from '../middleware/validator-hook.js';
import { auditValue, opChanges } from '../oplog/op-changes.js';
import { asRecord, opDetails, recordNames } from '../oplog/op-details.js';
import { createWithTenant } from '../tenant.js';

type Query = z.output<typeof zAuditQuery>;

const DEFAULT_PAGE = 50;

/** Op types whose kind is not `work`: the auth module's, and a person's own language. */
const OP_KIND: ReadonlyMap<string, AuditKind> = new Map<string, AuditKind>([
  ...Object.entries(AUTH_OP_AUDIT_KIND),
  ['platform.user_locale_changed', 'access'],
]);
const opTypesOf = (kind: AuditKind): string[] =>
  [...OP_KIND].filter(([, of]) => of === kind).map(([type]) => type);

/** Server-made records that are a sign-in or a blocked attempt; every other one is `admin`. */
const ACCESS_ACTIONS: readonly string[] = ['auth.login', DENIAL_ACTION];

/** Records about a person: their roles, PINs, sign-ins. */
const PERSON_RECORDS = ['user', 'approval_pin', 'pin_verifier', 'control_session'] as const;

/** Who may read which part of the log. */
interface Reach {
  /** The stores asked about: all the person audits, or the one they picked. */
  readonly storeIds: readonly string[];
  /** The main owner, reading the whole business: tenant-wide changes too. */
  readonly business: boolean;
}

/** `at, id` of the last line shown; the next page starts below it. */
function cursorOf(query: Query): { readonly at: number; readonly id: string } | null {
  if (query.before === undefined) return null;
  const [at, id] = query.before.split(':') as [string, string];
  return { at: Number(at), id };
}

interface Row {
  readonly id: string;
  readonly kind: AuditKind;
  readonly type: string;
  readonly at: number;
  readonly receivedAt: number | null;
  readonly clockOff: boolean;
  readonly storeId: string | null;
  readonly userId: string | null;
  readonly deviceId: string | null;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly payload: Record<string, unknown>;
  readonly location: unknown;
  readonly byAssistant: boolean;
  readonly refusal: { readonly code: string; readonly reason: string } | null;
  readonly before: unknown;
  readonly after: unknown;
}

/** Below the cursor and inside the asked time, for a read ordered by `at`, then `id`. */
function inPage(at: string, id: string, query: Query): RawBuilder<SqlBool> {
  const cursor = cursorOf(query);
  const parts: RawBuilder<SqlBool>[] = [sql<SqlBool>`true`];
  if (cursor !== null) {
    parts.push(
      sql<SqlBool>`(${sql.ref(at)} < ${cursor.at} or (${sql.ref(at)} = ${cursor.at} and ${sql.ref(id)} < ${cursor.id}))`,
    );
  }
  if (query.from !== undefined) parts.push(sql<SqlBool>`${sql.ref(at)} >= ${query.from}`);
  if (query.to !== undefined) parts.push(sql<SqlBool>`${sql.ref(at)} < ${query.to}`);
  return sql<SqlBool>`(${sql.join(parts, sql` and `)})`;
}

/** The op type's module is one of `areas`. */
function inAreas(type: string, areas: readonly string[]): RawBuilder<SqlBool> {
  return sql<SqlBool>`split_part(${sql.ref(type)}, '.', 1) in (${sql.join(areas)})`;
}

/** Which op types a set of kinds takes in, for the `operations` and `refused_operations` reads. */
function typesWanted(eb: ExpressionBuilder<DB, 'operations'>, kinds: readonly AuditKind[]) {
  const special = [...OP_KIND.keys()];
  return eb.or([
    ...(kinds.includes('work') ? [eb('operations.type', 'not in', special)] : []),
    ...(['admin', 'access'] as const)
      .filter((kind) => kinds.includes(kind))
      .map((kind) => eb('operations.type', 'in', opTypesOf(kind))),
  ]);
}

async function changes(
  db: TenantDb,
  query: Query,
  reach: Reach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<Row[]> {
  if (!kinds.some((kind) => kind !== 'refused')) return [];
  let qb = db
    .selectFrom('operations')
    .select([
      'operations.id',
      'operations.type',
      'operations.timestampMs',
      'operations.receivedAt',
      'operations.clockSkewFlagged',
      'operations.storeId',
      'operations.userId',
      'operations.deviceId',
      'operations.entityType',
      'operations.entityId',
      'operations.payload',
      'operations.location',
      'operations.agentInitiated',
    ])
    .where((eb) => typesWanted(eb, kinds))
    .where((eb) =>
      eb.or([
        ...(reach.storeIds.length === 0
          ? []
          : [
              eb('operations.storeId', 'in', reach.storeIds),
              eb('operations.otherStoreId', 'in', reach.storeIds),
            ]),
        ...(reach.business ? [eb('operations.storeId', 'is', null)] : []),
      ]),
    );
  if (query.userIds !== undefined) qb = qb.where('operations.userId', 'in', query.userIds);
  if (query.areas !== undefined) qb = qb.where(inAreas('operations.type', query.areas));
  if (query.entityId !== undefined) {
    const entityId = query.entityId;
    // Money taken or given back for a record is part of its story (a servisan's payments), and so
    // is an item's stock moving (taken, counted, received).
    qb = qb.where((eb) =>
      eb.or([
        eb('operations.entityId', '=', entityId),
        sql<SqlBool>`${sql.ref('operations.payload')} -> 'document' ->> 'id' = ${entityId}`,
        sql<SqlBool>`${sql.ref('operations.payload')} ->> 'itemId' = ${entityId}`,
      ]),
    );
  }
  const rows = await qb
    .where(inPage('operations.timestampMs', 'operations.id', query))
    .orderBy('operations.timestampMs', 'desc')
    .orderBy('operations.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: OP_KIND.get(row.type) ?? 'work',
    type: row.type,
    at: Number(row.timestampMs),
    receivedAt: Number(row.receivedAt),
    clockOff: row.clockSkewFlagged,
    storeId: row.storeId,
    userId: row.userId,
    deviceId: row.deviceId,
    entityType: row.entityType,
    entityId: row.entityId,
    payload: asRecord(row.payload),
    location: row.location,
    byAssistant: row.agentInitiated,
    refusal: null,
    before: null,
    after: null,
  }));
}

async function refused(
  db: TenantDb,
  query: Query,
  reach: Reach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<Row[]> {
  if (!kinds.includes('refused')) return [];
  // A refused change keeps no store of its own: the device's store is where it was made.
  let qb = db
    .selectFrom('refusedOperations')
    .innerJoin('devices', 'devices.id', 'refusedOperations.deviceId')
    .select([
      'refusedOperations.id',
      'refusedOperations.type',
      'refusedOperations.receivedAt',
      'refusedOperations.userId',
      'refusedOperations.deviceId',
      'refusedOperations.entityType',
      'refusedOperations.entityId',
      'refusedOperations.code',
      'refusedOperations.reason',
      'devices.storeId',
    ])
    .where((eb) =>
      eb.or([
        ...(reach.storeIds.length === 0 ? [] : [eb('devices.storeId', 'in', reach.storeIds)]),
        ...(reach.business ? [eb('devices.storeId', 'is', null)] : []),
      ]),
    );
  if (query.userIds !== undefined) {
    qb = qb.where('refusedOperations.userId', 'in', query.userIds);
  }
  if (query.areas !== undefined) qb = qb.where(inAreas('refusedOperations.type', query.areas));
  if (query.entityId !== undefined) {
    qb = qb.where('refusedOperations.entityId', '=', query.entityId);
  }
  const rows = await qb
    .where(inPage('refusedOperations.receivedAt', 'refusedOperations.id', query))
    .orderBy('refusedOperations.receivedAt', 'desc')
    .orderBy('refusedOperations.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: 'refused' as const,
    type: row.type,
    at: Number(row.receivedAt),
    receivedAt: Number(row.receivedAt),
    clockOff: false,
    storeId: row.storeId,
    userId: row.userId,
    deviceId: row.deviceId,
    entityType: row.entityType,
    entityId: row.entityId,
    payload: {},
    location: null,
    byAssistant: false,
    refusal: { code: row.code, reason: row.reason },
    before: null,
    after: null,
  }));
}

async function adminChanges(
  db: TenantDb,
  query: Query,
  reach: Reach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<Row[]> {
  const admin = kinds.includes('admin');
  const access = kinds.includes('access');
  if (!admin && !access) return [];
  if (query.areas !== undefined && !query.areas.includes('auth')) return [];
  const { storeIds } = reach;
  let qb = db
    .selectFrom('identityAudit')
    .select([
      'identityAudit.id',
      'identityAudit.action',
      'identityAudit.at',
      'identityAudit.actorUserId',
      'identityAudit.entityType',
      'identityAudit.entityId',
      'identityAudit.before',
      'identityAudit.after',
    ])
    .where((eb) => {
      if (reach.business) return eb.lit(true);
      if (storeIds.length === 0) return eb.lit(false);
      // A store's owner reads what was done to its people, devices and the store itself.
      return eb.or([
        eb.and([
          eb('identityAudit.entityType', 'in', PERSON_RECORDS),
          eb(
            'identityAudit.entityId',
            'in',
            eb
              .selectFrom('userStores')
              .select('userStores.userId')
              .where('storeId', 'in', storeIds),
          ),
        ]),
        eb.and([
          eb('identityAudit.entityType', '=', 'device'),
          eb(
            'identityAudit.entityId',
            'in',
            eb.selectFrom('devices').select('devices.id').where('devices.storeId', 'in', storeIds),
          ),
        ]),
        eb.and([
          eb('identityAudit.entityType', '=', 'store'),
          eb('identityAudit.entityId', 'in', storeIds),
        ]),
        eb.and([
          eb('identityAudit.action', '=', 'role_limits.changed'),
          sql<SqlBool>`${sql.ref('identityAudit.after')} ->> 'storeId' in (${sql.join(storeIds)})`,
        ]),
      ]);
    });
  // The tenant's own system user is plumbing set up with the business, never a person to read about.
  qb = qb.where((eb) =>
    eb.or([
      eb('identityAudit.entityType', '!=', 'user'),
      eb('identityAudit.entityId', 'is', null),
      eb(
        'identityAudit.entityId',
        'not in',
        eb.selectFrom('users').select('users.id').where('users.isSystem', '=', true),
      ),
    ]),
  );
  if (!admin) qb = qb.where('identityAudit.action', 'in', ACCESS_ACTIONS);
  if (!access) qb = qb.where('identityAudit.action', 'not in', ACCESS_ACTIONS);
  if (query.userIds !== undefined) {
    qb = qb.where('identityAudit.actorUserId', 'in', query.userIds);
  }
  if (query.entityId !== undefined) qb = qb.where('identityAudit.entityId', '=', query.entityId);
  const rows = await qb
    .where(inPage('identityAudit.at', 'identityAudit.id', query))
    .orderBy('identityAudit.at', 'desc')
    .orderBy('identityAudit.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: ACCESS_ACTIONS.includes(row.action) ? ('access' as const) : ('admin' as const),
    type: row.action,
    at: Number(row.at),
    receivedAt: null,
    clockOff: false,
    storeId: null,
    userId: row.actorUserId,
    deviceId: null,
    entityType: row.entityType,
    entityId: row.entityId,
    payload: {},
    location: null,
    byAssistant: false,
    refusal: null,
    before: row.before,
    after: row.after,
  }));
}

/** Ids a before/after names, read as the words owners know them by. */
const ID_LISTS: Readonly<Record<string, 'role' | 'store'>> = {
  roleIds: 'role',
  storeIds: 'store',
};

/**
 * What a server-made change set, field by field, from its stored before and after. Lists of roles
 * or stores read as their names; a list of rights reads as how many; secrets never reach here
 * (identity/audit.ts redacts them on write) and anything else that is not plain is left out.
 */
function fieldChanges(
  before: unknown,
  after: unknown,
  names: ReadonlyMap<string, string>,
): AuditChange[] {
  const was = asRecord(before);
  const now = asRecord(after);
  const plain = (field: string, value: unknown): AuditValue | undefined => {
    if (Array.isArray(value) && value.every((one) => typeof one === 'string')) {
      const of = ID_LISTS[field];
      if (of === undefined) return value.length;
      return value.map((id: string) => names.get(`${of}:${id}`) ?? '?').join(', ');
    }
    return auditValue(value);
  };
  const out: AuditChange[] = [];
  for (const field of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (field === 'storeId') continue;
    const beforeValue = plain(field, was[field]);
    const afterValue = plain(field, now[field]);
    if (beforeValue === undefined || afterValue === undefined) continue;
    if (beforeValue === afterValue) continue;
    out.push({ field, of: null, before: beforeValue, after: afterValue });
  }
  return out;
}

function idsIn(value: unknown, field: string): string[] {
  const list = asRecord(value)[field];
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
}

async function entries(db: TenantDb, rows: readonly Row[]): Promise<AuditEntry[]> {
  const details = await opDetails(db, rows);
  // Synced changes (refused ones too: what was tried) read their values from the op log.
  const synced = await opChanges(
    db,
    rows.filter((row) => row.kind === 'work' || row.kind === 'refused'),
  );
  const named = await recordNames(db, [
    ...rows.flatMap((row) => [
      ...(row.storeId === null ? [] : [{ entityType: 'store', entityId: row.storeId }]),
      ...(row.userId === null ? [] : [{ entityType: 'user', entityId: row.userId }]),
      ...(row.deviceId === null ? [] : [{ entityType: 'device', entityId: row.deviceId }]),
      ...Object.entries(ID_LISTS).flatMap(([field, entityType]) =>
        [...idsIn(row.before, field), ...idsIn(row.after, field)].map((entityId) => ({
          entityType,
          entityId,
        })),
      ),
    ]),
  ]);
  const nameOf = (entityType: string, id: string | null) =>
    id === null ? null : (named.get(`${entityType}:${id}`) ?? null);
  return rows.map((row) => {
    const detail = details.get(row.id)!;
    const location = zLocation.safeParse(row.location);
    return {
      id: row.id,
      kind: row.kind,
      type: row.type,
      area: row.kind === 'admin' || row.kind === 'access' ? 'auth' : row.type.split('.')[0]!,
      at: row.at,
      receivedAt: row.receivedAt,
      late: row.receivedAt !== null && row.receivedAt - row.at > AUDIT_LATE_MS,
      clockOff: row.clockOff,
      storeId: row.storeId,
      storeName: nameOf('store', row.storeId),
      userId: row.userId,
      userName: nameOf('user', row.userId),
      deviceId: row.deviceId,
      deviceName: nameOf('device', row.deviceId),
      entityType: row.entityType,
      entityId: row.entityId,
      subject: detail.subject,
      amount: detail.amount,
      part: detail.part,
      note: detail.note,
      changes: [...fieldChanges(row.before, row.after, named), ...(synced.get(row.id) ?? [])],
      refusal: row.refusal,
      location: location.success ? location.data : null,
      byAssistant: row.byAssistant,
    };
  });
}

export function createAuditRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  return new Hono<AppEnv>().get('/', zQuery(zAuditQuery), (c) =>
    withIdentityErrors(c, async () => {
      const query = c.req.valid('query');
      const body = await withTenant(c, async (db) => {
        const acting = await resolveActingUser(c, db, deps.now());
        const params = {
          userId: acting.userId,
          tenantId: acting.tenantId,
          permissionId: PERM.auditView,
        };
        const granted = await storesGranting(db, params);
        const deny = (scopeStoreId: string | null) =>
          new PermissionDeniedError({
            actorUserId: acting.userId,
            permissionId: PERM.auditView,
            scopeStoreId,
            reason: 'not_granted',
          });
        // None at all is a denial, never an empty log (security-guide §2.2).
        if (granted.storeIds.length === 0) throw deny(null);
        const outside = query.storeIds?.find((id) => !granted.storeIds.includes(id));
        if (outside !== undefined) {
          throw deny(outside);
        }
        const mainOwner = await isTenantAdmin(db, acting.tenantId, acting.userId);
        const reach: Reach =
          query.storeIds === undefined
            ? { storeIds: granted.storeIds, business: mainOwner }
            : { storeIds: query.storeIds, business: false };
        const kinds = query.kinds ?? AUDIT_DEFAULT_KINDS;
        const limit = query.limit ?? DEFAULT_PAGE;
        // Each source gives its newest page; together, the newest `limit` of all three.
        const rows = [
          ...(await changes(db, query, reach, kinds, limit + 1)),
          ...(await refused(db, query, reach, kinds, limit + 1)),
          ...(await adminChanges(db, query, reach, kinds, limit + 1)),
        ].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        const shown = rows.slice(0, limit);
        const last = shown.at(-1);
        const stores = await db
          .selectFrom('stores')
          .select(['id', 'name'])
          .where('id', 'in', granted.storeIds)
          .orderBy('name')
          .execute();
        const people = await db
          .selectFrom('users')
          .select(['id', 'name'])
          .where('isSystem', '=', false)
          .where((eb) =>
            mainOwner
              ? eb.lit(true)
              : eb(
                  'id',
                  'in',
                  eb
                    .selectFrom('userStores')
                    .select('userStores.userId')
                    .where('userStores.storeId', 'in', granted.storeIds),
                ),
          )
          .orderBy('name')
          .execute();
        return {
          stores,
          people,
          entries: await entries(db, shown),
          next: rows.length > limit && last !== undefined ? `${last.at}:${last.id}` : null,
        };
      });
      return c.json(body);
    }),
  );
}
