// Numbers a device mints offline (a servisan's `K7Q-0042`, a supplier order's `PO-K7Q-0001`): the
// rule both sides run so a device uses only its own code and never the same number twice. Two
// devices may share a 3-letter code (device-code.ts), so "used" is bound to the device through the
// op log, which both sides keep with the same columns: that rare collision never refuses an honest
// record.
import { carriedRegistrations } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { deviceCode, deviceCounter } from './device-code.js';

export interface DeviceNumberCheck {
  readonly number: string;
  /** What comes before the device code ('' for a servisan, 'PO-' for an order). */
  readonly prefix: string;
  /** The snake_case table and column the number is kept in, scoped by `store_id`. */
  readonly table: string;
  readonly column: string;
  readonly notThisDevice: () => Error;
  readonly used: () => Error;
}

/**
 * Refuse a number this device did not mint (nor an earlier registration it carried changes over
 * from), or one it already used.
 */
export async function requireDeviceNumber<DB>(
  db: Kysely<DB>,
  op: SignedOperation,
  check: DeviceNumberCheck,
): Promise<void> {
  const devices = await carriedRegistrations(db, op.deviceId);
  const counter = check.number.slice(check.prefix.length);
  const minted = devices.some((device) => counter.startsWith(`${deviceCode(device)}-`));
  if (!check.number.startsWith(check.prefix) || !minted || deviceCounter(counter) === null) {
    throw check.notThisDevice();
  }
  await requireNumberUnused(db, op, { ...check, type: op.type });
}

/** Refuse a number this device already gave a record that ops of `type` make. */
export async function requireNumberUnused<DB>(
  db: Kysely<DB>,
  op: SignedOperation,
  check: Pick<DeviceNumberCheck, 'number' | 'table' | 'column' | 'used'> & {
    readonly type: string;
  },
): Promise<void> {
  const devices = await carriedRegistrations(db, op.deviceId);
  // From the numbered row to its op, never the other way: a store's numbers are indexed, and the
  // op log read by type alone would walk every record of that type.
  const { rows } = await sql<{ one: number }>`
    SELECT 1 AS one FROM ${sql.table(check.table)} t
    WHERE t.store_id = ${op.storeId ?? ''} AND ${sql.ref(`t.${check.column}`)} = ${check.number}
      AND EXISTS (
        SELECT 1 FROM operations o
        WHERE o.type = ${check.type} AND o.entity_id = t.id AND o.device_id IN (${sql.join(devices)})
      )
    LIMIT 1
  `.execute(db);
  if (rows.length > 0) throw check.used();
}
