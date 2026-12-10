// The op type's rules against the server's records (core module/op-rules.ts): a legal state change,
// a target that exists in this store, values only the author's device may mint. The same rule the
// device ran before saving, judged here against every op the server has accepted, including the
// earlier ops of this batch (they are folded in this transaction before the next one is judged).
//
// A rule refuses by throwing a DomainError; that becomes the refusal, and its reason is the rule's
// refusal key (`<module>.refusal.<reason>`), which the device shows as the problem's copy. Any other
// throw is a fault and propagates (the batch rolls back as a 500), so a broken rule cannot pass an
// op by accident.
import {
  allowanceCovers,
  DomainError,
  refusalKeyOf,
  rolesHeld,
  type CryptoPort,
} from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import { allowanceWithDirectory, evaluateWithDirectory } from '../../auth/permissions.js';
import type { DeviceRecord, OpRegistry } from '../types.js';
import { isDecisionPermission } from './decision.js';
import type { AuthorLookup } from './permission.js';
import { actingStoreOf, storeKindIn } from './scope.js';

export type RuleOutcome = null | { readonly reason: string };

export async function checkRules(
  db: TenantDb,
  op: SignedOperation,
  device: Pick<DeviceRecord, 'storeId'> & Partial<Pick<DeviceRecord, 'lastSyncAt'>>,
  registry: OpRegistry,
  lookup: AuthorLookup,
  crypto: CryptoPort,
  receivedAt: number,
  /** Told when the rule finds the author holds a `decision` permission it asks about (decision.ts). */
  onDecision: () => void = () => undefined,
): Promise<RuleOutcome> {
  const used = (userId: string, permissionId: string | null, held: boolean): boolean => {
    if (held && userId === op.userId && isDecisionPermission(permissionId)) onDecision();
    return held;
  };
  // The store the op is judged in: the device's, or the one a store visit writes into.
  const storeId = actingStoreOf(op, device);
  try {
    await registry.checkRule(op, {
      db,
      // The server's clock, for a rule that must not take the author's clock on trust.
      receivedAt,
      // When the device last heard from the server: what it may have known offline.
      deviceSyncedAt: device.lastSyncAt ?? null,
      // Someone the op names (an assigned technician) must work at this store and hold the
      // permission there, by the server's directory: the same test the author passed.
      holdsPermission: async (userId, permissionId, options) => {
        if (storeId === null || !(await lookup.stores(userId)).includes(storeId)) {
          return false;
        }
        return used(
          userId,
          options?.uses === false ? null : permissionId,
          evaluateWithDirectory(await lookup.directory(userId), {
            userId,
            tenantId: op.tenantId,
            storeId,
            permissionId,
          }).allowed,
        );
      },
      sha256: (data) => crypto.sha256(data),
      // The roles the user holds at this store by the server's directory; none for someone who
      // does not work here.
      rolesOf: async (userId) => {
        if (storeId === null || !(await lookup.stores(userId)).includes(storeId)) {
          return [];
        }
        return rolesHeld(await lookup.directory(userId), {
          userId,
          tenantId: op.tenantId,
          storeId,
        });
      },
      storeKind: (storeId) => storeKindIn(db, storeId),
      // The limit a limited role has at this store by the server's current directory: an owner who
      // lowered it since the device acted is the one who counts.
      withinLimit: async (userId, permissionId, amount, options) => {
        if (storeId === null || !(await lookup.stores(userId)).includes(storeId)) {
          return false;
        }
        return used(
          userId,
          options?.uses === false ? null : permissionId,
          allowanceCovers(
            allowanceWithDirectory(await lookup.directory(userId), {
              userId,
              tenantId: op.tenantId,
              storeId,
              permissionId,
            }),
            amount,
          ),
        );
      },
    });
    return null;
  } catch (error) {
    if (error instanceof DomainError) return { reason: refusalKeyOf(error) ?? error.message };
    throw error;
  }
}
