// Work by someone who has since left the store (owner decision 2026-12-09). The counter PC was
// offline when the owner deactivated the Kasir (or moved her to another store); when it syncs, the
// day's intakes, down payments and payments she recorded are refused by the permission step, as the
// server takes nothing more from someone who no longer works there.
//
// Such an op is still refused, but kept for the owner (`held_operations`) when:
//   - it was refused on a permission (its author left, or the owner changed their roles or edited
//     what one of those roles may do), its type's own or one its rules ask of its author (a
//     discount, an undo: `rulesPassedThen`),
//   - it is stamped inside the membership a departure ended (identity/departures.ts), never while
//     they were out, and
//   - its author, as they were at the store then, holds the permission it needs, and passes its
//     rules when it was those that refused it.
// The owner may take it in from Perlu dicek. The server then judges it again in full, with its
// author as they were at the store (`asTheyWere`), and logs it only when every other rule passes
// (pipeline.ts `judgeHeldOps`). It stays signed by its device and its person.
//
// The store is the one the op was made in (scope.ts `actingStoreOf`): a decision someone made for
// another store from the device in front of them (a store visit) waits for that store's owner,
// held apart from the device's own store's work. On a shared device such a change, like any
// decision, needs its decision session, which a held op no longer carries: the owner's own approval
// PIN on "Terima" stands for it (Joseph 2026-12-10).
import type { DirectorySnapshot } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import { loadUserDirectory } from '../../auth/permissions.js';
import { departureEnding, departuresOf, type Departure } from '../../identity/departures.js';
import type { DeviceRecord, OpRegistry } from '../types.js';
import { checkPermission, type AuthorLookup } from './permission.js';
import type { RuleOutcome } from './rules.js';
import { actingStoreOf } from './scope.js';

/**
 * `base`, except that the op's author reads as they were at `storeId` when they left it through
 * `departure`: active, working there, with the store roles they held there and what those roles
 * allowed then.
 */
export function asTheyWere(
  db: TenantDb,
  tenantId: string,
  base: AuthorLookup,
  departure: Departure,
): AuthorLookup {
  let directory: Promise<DirectorySnapshot> | null = null;
  return {
    directory: (userId) => {
      if (userId !== departure.userId) return base.directory(userId);
      directory ??= loadUserDirectory(db, tenantId, userId, {
        storeId: departure.storeId,
        roleIds: departure.roleIds,
        rolePermissions: departure.rolePermissions,
      });
      return directory;
    },
    stores: async (userId) => {
      const stores = await base.stores(userId);
      if (userId !== departure.userId || stores.includes(departure.storeId)) return stores;
      return [...stores, departure.storeId];
    },
  };
}

/**
 * The departure that makes `op` the owner's to take in, or null: the one that ended the membership
 * it was made in, when its author then held its type's permission.
 */
export async function departureHolding(
  db: TenantDb,
  op: SignedOperation,
  device: DeviceRecord,
  registry: OpRegistry,
  base: AuthorLookup,
): Promise<Departure | null> {
  // The store the op was made in: the device's, or the one a store visit wrote it into.
  const storeId = actingStoreOf(op, device);
  if (storeId === null) return null;
  const departure = departureEnding(await departuresOf(db, op.userId, storeId), op.timestamp);
  if (departure === null) return null;
  const restored = asTheyWere(db, device.tenantId, base, departure);
  return (await checkPermission(op, device, registry, restored)) === null ? departure : null;
}

/**
 * Whether `op`, refused by its type's rules, passes them with its author as they were at the store:
 * the rules see the same records, so only a right they have since lost there refused it. A limit is
 * not kept with a departure, so one the owner lowered counts as it is now. What another person named
 * in the op may do, and everything else a rule weighs, is judged as it stands.
 */
export async function rulesPassedThen(
  db: TenantDb,
  op: SignedOperation,
  device: DeviceRecord,
  registry: OpRegistry,
  base: AuthorLookup,
  judge: (author: AuthorLookup) => Promise<RuleOutcome>,
): Promise<boolean> {
  const departure = await departureHolding(db, op, device, registry, base);
  if (departure === null) return false;
  return (await judge(asTheyWere(db, device.tenantId, base, departure))).refused === null;
}

/** Who made `op` and where: the key of the owner's group it would wait in. */
export function heldGroupKey(op: SignedOperation, device: DeviceRecord): string | null {
  const storeId = actingStoreOf(op, device);
  return storeId === null ? null : `${op.userId}|${storeId}`;
}

/**
 * Whether `op`, refused by its type's rules, waits for the owner with its author's earlier work
 * from this device: work the owner has yet to take in may be what it builds on (a part taken for a
 * repair whose start waits), so the owner decides it with that work, and it is judged again after
 * it. Only an op made inside the membership a departure ended, as the work it follows.
 */
export async function waitsBehindHeld(
  db: TenantDb,
  op: SignedOperation,
  device: DeviceRecord,
  heldInBatch: ReadonlySet<string>,
): Promise<boolean> {
  const key = heldGroupKey(op, device);
  if (key === null) return false;
  const storeId = key.slice(key.indexOf('|') + 1);
  if (departureEnding(await departuresOf(db, op.userId, storeId), op.timestamp) === null) {
    return false;
  }
  if (heldInBatch.has(key)) return true;
  const waiting = await db
    .selectFrom('heldOperations')
    .select('id')
    .where('deviceId', '=', device.id)
    .where('userId', '=', op.userId)
    .where('storeId', '=', storeId)
    .where('status', 'in', ['waiting', 'deciding'])
    .where('seq', '<', String(op.seq))
    .limit(1)
    .executeTakeFirst();
  return waiting !== undefined;
}

/** Keep a refused op whole for the owner to decide (Perlu dicek). Once per op. */
export async function holdOp(
  db: TenantDb,
  op: SignedOperation,
  device: DeviceRecord,
  at: number,
): Promise<void> {
  const storeId = actingStoreOf(op, device);
  if (storeId === null) return;
  await db
    .insertInto('heldOperations')
    .values({
      tenantId: op.tenantId,
      id: op.id,
      deviceId: device.id,
      seq: op.seq,
      userId: op.userId,
      storeId,
      type: op.type,
      entityType: op.entityType,
      entityId: op.entityId,
      opAt: op.timestamp,
      op: JSON.stringify(op),
      heldAt: at,
    })
    .onConflict((oc) => oc.doNothing())
    .execute();
}
