// The record of who changed what and when, read from the server's own log: the changes it took in
// (`operations`), the ones it refused (`refused_operations`), and the changes to people, roles,
// devices and settings made on the server (`identity_audit`). "Riwayat perubahan" (routes/audit.ts)
// shows it page by page; Tanya AI (ai/record-tools.ts) looks through it.
import { AUTH_OP_AUDIT_KIND } from '@bolusi/core';
import type { DB, TenantDb } from '@bolusi/db-server';
import {
  AUDIT_LATE_MS,
  zLocation,
  type AuditChange,
  type AuditEntry,
  type AuditKind,
  type AuditValue,
  type zAuditQuery,
} from '@bolusi/schemas';
import {
  sql,
  type ExpressionBuilder,
  type RawBuilder,
  type Selectable,
  type SqlBool,
} from 'kysely';
import type { z } from 'zod';

import { DENIAL_ACTION } from '../identity/denial-audit.js';
import { auditValue, opChanges } from './op-changes.js';
import { asRecord, opDetails, PAY_RECORDS, recordNames } from './op-details.js';

/** Which lines: the filters of "Riwayat perubahan". */
export type ChangeQuery = Pick<
  z.output<typeof zAuditQuery>,
  'userIds' | 'entityId' | 'areas' | 'from' | 'to' | 'before'
>;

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

/** Records that say their own store: a device waiting to be let in, work held from a leaver. */
const STORE_RECORDS = ['device_request', 'held_work'] as const;

/** Who may read which part of the log. */
export interface ChangeReach {
  /** The stores asked about: all the person audits, or the one they picked. */
  readonly storeIds: readonly string[];
  /** The main owner, reading the whole business: tenant-wide changes too. */
  readonly business: boolean;
}

/** `at, id` of the last line shown; the next page starts below it. */
function cursorOf(query: ChangeQuery): { readonly at: number; readonly id: string } | null {
  if (query.before === undefined) return null;
  const [at, id] = query.before.split(':') as [string, string];
  return { at: Number(at), id };
}

/** One line of the log as it is stored; {@link changeEntries} puts it in words. */
export interface ChangeRow {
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
function inPage(at: string, id: string, query: ChangeQuery): RawBuilder<SqlBool> {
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

const OP_COLUMNS = [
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
] as const;

type OpColumn = (typeof OP_COLUMNS)[number] extends `operations.${infer C}` ? C : never;

/** A change as it is stored in the log. */
function opRow(row: Pick<Selectable<DB['operations']>, OpColumn>): ChangeRow {
  return {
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
  };
}

/** These changes of the log, newest first. */
export async function changesById(db: TenantDb, ids: readonly string[]): Promise<ChangeRow[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .selectFrom('operations')
    .select(OP_COLUMNS)
    .where('operations.id', 'in', ids)
    .orderBy('operations.timestampMs', 'desc')
    .orderBy('operations.id', 'desc')
    .execute();
  return rows.map(opRow);
}

async function changes(
  db: TenantDb,
  query: ChangeQuery,
  reach: ChangeReach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<ChangeRow[]> {
  if (!kinds.some((kind) => kind !== 'refused')) return [];
  let qb = db
    .selectFrom('operations')
    .select(OP_COLUMNS)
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
    // is an item's stock moving (taken, counted, received), and a person's kasbon, pay and leave.
    qb = qb.where((eb) =>
      eb.or([
        eb('operations.entityId', '=', entityId),
        sql<SqlBool>`${sql.ref('operations.payload')} -> 'document' ->> 'id' = ${entityId}`,
        sql<SqlBool>`${sql.ref('operations.payload')} ->> 'itemId' = ${entityId}`,
        sql<SqlBool>`${sql.ref('operations.payload')} ->> 'userId' = ${entityId}`,
        ...PAY_RECORDS.map((table) =>
          eb(
            'operations.entityId',
            'in',
            eb
              .selectFrom(table as 'payAdvances')
              .select('id')
              .where('userId', '=', entityId),
          ),
        ),
      ]),
    );
  }
  const rows = await qb
    .where(inPage('operations.timestampMs', 'operations.id', query))
    .orderBy('operations.timestampMs', 'desc')
    .orderBy('operations.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map(opRow);
}

async function refused(
  db: TenantDb,
  query: ChangeQuery,
  reach: ChangeReach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<ChangeRow[]> {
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
    )
    // Work an owner took in after it was held is in the log as made, no longer as refused.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('heldOperations')
            .select('heldOperations.id')
            .whereRef('heldOperations.id', '=', 'refusedOperations.id')
            .where('heldOperations.status', '=', 'accepted'),
        ),
      ),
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
  query: ChangeQuery,
  reach: ChangeReach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<ChangeRow[]> {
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
          eb.or([
            eb('identityAudit.action', '=', 'role_limits.changed'),
            eb('identityAudit.entityType', 'in', STORE_RECORDS),
          ]),
          sql<SqlBool>`${sql.ref('identityAudit.after')} ->> 'storeId' in (${sql.join(storeIds)})`,
        ]),
        // Moved to another store: the store they left still reads who moved them.
        eb.and([
          eb('identityAudit.action', '=', 'user.updated'),
          eb.or(
            storeIds.map(
              (id) =>
                sql<SqlBool>`${sql.ref('identityAudit.before')} -> 'storeIds' @> ${JSON.stringify([id])}::jsonb`,
            ),
          ),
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
      // In one order, so the same roles or stores listed another way are no change.
      return value
        .map((id: string) => names.get(`${of}:${id}`) ?? '?')
        .sort()
        .join(', ');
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

/** Lines of the log with what each is about, by name. */
export async function changeEntries(
  db: TenantDb,
  rows: readonly ChangeRow[],
): Promise<AuditEntry[]> {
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
      variant: detail.variant,
      part: detail.part,
      note: detail.note,
      changes: [...fieldChanges(row.before, row.after, named), ...(synced.get(row.id) ?? [])],
      refusal: row.refusal,
      location: location.success ? location.data : null,
      byAssistant: row.byAssistant,
    };
  });
}

/** The newest `limit` lines of the log's three sources together. */
export async function changeRows(
  db: TenantDb,
  query: ChangeQuery,
  reach: ChangeReach,
  kinds: readonly AuditKind[],
  limit: number,
): Promise<ChangeRow[]> {
  return [
    ...(await changes(db, query, reach, kinds, limit)),
    ...(await refused(db, query, reach, kinds, limit)),
    ...(await adminChanges(db, query, reach, kinds, limit)),
  ]
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, limit);
}
