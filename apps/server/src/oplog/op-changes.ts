// What a synced change set, before and after, for Riwayat perubahan: each op type that sets a value
// worth showing declares it (`OperationDeclaration.audit`), and the value it replaced is read either
// from its own payload or from the latest earlier change of the same record at the same store.
import type { OperationAudit, OperationAuditField } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { ALL_MODULES } from '@bolusi/modules';
import type { AuditChange, AuditValue } from '@bolusi/schemas';
import { sql, type SqlBool } from 'kysely';

import { asRecord, recordNames } from './op-details.js';

/** Each op type's declared values, from every module the server runs. */
const AUDITED: ReadonlyMap<string, OperationAudit> = new Map(
  ALL_MODULES.flatMap((module) =>
    Object.entries(module.operations).flatMap(([type, declaration]) =>
      declaration.audit === undefined ? [] : [[type, declaration.audit] as const],
    ),
  ),
);

/** Earlier changes of a record read to find what one replaced; a value older than this reads as none. */
const EARLIER_MAX = 200;

/** The ops the log shows, as far as their changed values go. */
export interface ChangedOp {
  readonly id: string;
  readonly type: string;
  readonly at: number;
  readonly storeId: string | null;
  readonly entityId: string | null;
  readonly payload: Record<string, unknown>;
}

/** A value as the log carries it; anything else (an object, a fraction) is not shown. */
export function auditValue(value: unknown): AuditValue | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  return undefined;
}

/** One value an op set: which entry of a list it is for, and where its new value is. */
interface Slot {
  readonly field: OperationAuditField;
  /** The list entry's id (a price category), or null for a single value. */
  readonly of: string | null;
  /** The part of the record the value is for (`match`), or null. */
  readonly part: unknown;
  readonly entry: Record<string, unknown>;
}

function slotsOf(audit: OperationAudit, payload: Record<string, unknown>): Slot[] {
  return audit.fields.flatMap((field): Slot[] => {
    if (field.list === undefined) {
      const part = field.match === undefined ? null : payload[field.match.key];
      return [{ field, of: null, part, entry: payload }];
    }
    const list = payload[field.list.key];
    if (!Array.isArray(list)) return [];
    const by = field.list.by;
    return list.flatMap((item): Slot[] => {
      const entry = asRecord(item);
      return typeof entry[by] === 'string' ? [{ field, of: entry[by], part: null, entry }] : [];
    });
  });
}

/** The value a slot held in an earlier op's payload, or undefined where that op did not set it. */
function earlierValue(slot: Slot, payload: Record<string, unknown>): unknown {
  const { field, of, part } = slot;
  if (field.match !== undefined) {
    const key = field.match.key;
    const entry = [
      payload,
      ...(field.match.lists ?? []).flatMap((list) =>
        Array.isArray(payload[list]) ? (payload[list] as unknown[]).map(asRecord) : [],
      ),
    ].find((one) => one[key] === part);
    return entry === undefined || !(field.after in entry) ? undefined : entry[field.after];
  }
  if (field.list === undefined) return field.after in payload ? payload[field.after] : undefined;
  const list = payload[field.list.key];
  if (!Array.isArray(list)) return undefined;
  const by = field.list.by;
  const entry = list.map(asRecord).find((one) => one[by] === of);
  return entry === undefined || !(field.after in entry) ? undefined : entry[field.after];
}

/** What the latest earlier op set the slot to; undefined where none did (the value is new). */
function earlierOf(
  slot: Slot,
  earlier: readonly Record<string, unknown>[],
): AuditValue | undefined {
  for (const payload of earlier) {
    const value = earlierValue(slot, payload);
    if (value !== undefined) return auditValue(value);
  }
  return undefined;
}

/** The earlier changes of each op's record, newest first, for the types its values come from. */
async function earlierOps(
  db: TenantDb,
  op: ChangedOp,
  types: readonly string[],
): Promise<readonly Record<string, unknown>[]> {
  if (op.entityId === null || types.length === 0) return [];
  const rows = await db
    .selectFrom('operations')
    .select(['payload'])
    .where('entityId', '=', op.entityId)
    .where('type', 'in', types)
    // The same store's: a minimum or a price set at one store says nothing of another's.
    .where(sql<SqlBool>`store_id is not distinct from ${op.storeId}`)
    .where(sql<SqlBool>`(timestamp_ms < ${op.at} or (timestamp_ms = ${op.at} and id < ${op.id}))`)
    .orderBy('timestampMs', 'desc')
    .orderBy('id', 'desc')
    .limit(EARLIER_MAX)
    .execute();
  return rows.map((row) => asRecord(row.payload));
}

/** A value one op set and the value it replaced; `of` is a list entry's id, still to be named. */
export interface ValueChange {
  readonly field: OperationAuditField;
  readonly of: string | null;
  readonly before: AuditValue;
  readonly after: AuditValue;
}

/**
 * What one op of a declared type changed, from its payload and the payloads of the earlier changes
 * of its record (newest first). A value with nothing before it (the first price set) is new, not a
 * change, and is left out; so is one set to what it already was.
 */
export function valueChanges(
  audit: OperationAudit,
  payload: Record<string, unknown>,
  earlier: readonly Record<string, unknown>[],
): ValueChange[] {
  return slotsOf(audit, payload).flatMap((slot) => {
    const after = auditValue(slot.entry[slot.field.after]);
    // A value kept beside the new one is unknown when null (a blind cash count saw none).
    const before =
      'key' in slot.field.before
        ? (auditValue(slot.entry[slot.field.before.key]) ?? undefined)
        : earlierOf(slot, earlier);
    if (before === undefined || after === undefined || before === after) return [];
    return [{ field: slot.field, of: slot.of, before, after }];
  });
}

/** Each op's values before and after, keyed by op id; ops that declare none are left out. */
export async function opChanges(
  db: TenantDb,
  ops: readonly ChangedOp[],
): Promise<ReadonlyMap<string, readonly AuditChange[]>> {
  const found = await Promise.all(
    ops.map(async (op) => {
      const audit = AUDITED.get(op.type);
      if (audit === undefined) return null;
      const previousTypes = [
        ...new Set(
          audit.fields.flatMap((field) =>
            'previous' in field.before ? field.before.previous : [],
          ),
        ),
      ];
      const earlier = previousTypes.length === 0 ? [] : await earlierOps(db, op, previousTypes);
      const changes = valueChanges(audit, op.payload, earlier);
      return [op.id, changes] as const;
    }),
  );
  // List entries read with their names (a price category); one not found (Umum) reads as the value alone.
  const named = await recordNames(
    db,
    found.flatMap((one) =>
      one === null
        ? []
        : one[1].flatMap(({ field, of }) =>
            field.list === undefined || of === null
              ? []
              : [{ entityType: field.list.names, entityId: of }],
          ),
    ),
  );
  const out = new Map<string, readonly AuditChange[]>();
  for (const one of found) {
    if (one === null) continue;
    const [id, changes] = one;
    out.set(
      id,
      changes.map(({ field, of, before, after }) => ({
        field: field.field,
        of:
          field.list === undefined || of === null
            ? null
            : (named.get(`${field.list.names}:${of}`) ?? null),
        before,
        after,
      })),
    );
  }
  return out;
}
