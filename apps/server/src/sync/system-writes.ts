// Records the server writes itself after it accepts a push (@bolusi/modules system-writes.ts): a
// delivery priced from its bill (whichever synced first), a Kiriman arrival at the sender's average, the DP a store keeps on
// a phone that never went home. Whoever pushed may hold none of what these need (a Kasir's phone,
// least-privilege sync), so the server works them out, signs them with the business's system
// device and appends them in the push transaction, as conflict detection writes its flags. Each op
// is judged by its own rule first, as the system author (`bySystem`), so the server writes only
// what its own rules accept.
//
// Built only when a system key store is configured (deps.ts); without one nothing is written here.
import type { OpRuleContext, CryptoPort } from '@bolusi/core';
import type { DB, TenantDb } from '@bolusi/db-server';
import type { SystemFollowUp } from '@bolusi/modules';
import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { appendSystemOp } from '../oplog/system-op.js';
import { storeClosedAt, storeKindIn } from '../oplog/steps/scope.js';
import type { OpRegistry } from '../oplog/types.js';
import { loadSystemIdentity, type SystemKeyStore } from './conflict-wiring.js';
import type { SystemIdentity } from './conflict-detection.js';

export type SystemWritesFn = (
  db: TenantDb,
  tenantId: string,
  accepted: readonly SignedOperation[],
  /** Folds an op the server wrote, so the next follow-up reads it. */
  fold: (op: SignedOperation) => Promise<void>,
) => Promise<void>;

export interface SystemWritesDeps {
  readonly followUps: readonly SystemFollowUp[];
  readonly keyStore: SystemKeyStore;
  readonly registry: OpRegistry;
  readonly crypto: CryptoPort;
  readonly now: () => number;
  readonly newId: () => string;
}

/** The rule context for an op the server writes itself: nobody's permissions, the system's say. */
export function systemRuleContext(
  db: TenantDb,
  crypto: CryptoPort,
  now: number,
): OpRuleContext<DB> {
  return {
    db: db as unknown as OpRuleContext<DB>['db'],
    bySystem: true,
    receivedAt: now,
    holdsPermission: () => Promise.resolve(false),
    rolesOf: () => Promise.resolve([]),
    withinLimit: () => Promise.resolve(false),
    paidElsewhere: () => Promise.resolve(null),
    storeKind: (storeId) => storeKindIn(db, storeId),
    storeClosed: async (storeId, at) => ((await storeClosedAt(db, storeId)) ?? Infinity) <= at,
    sha256: (data) => crypto.sha256(data),
  };
}

interface Subject {
  readonly storeId: string;
  readonly subject: string;
  /** The latest accepted op that named it: what the written op may not predate. */
  readonly timestamp: number;
  readonly template: SignedOperation;
}

/** The latest any op on this record says it was made; 0 for a new one. */
async function newestOn(db: TenantDb, tenantId: string, entityId: string): Promise<number> {
  const row = await db
    .selectFrom('operations')
    .select((eb) => eb.fn.max('timestampMs').as('at'))
    .where('tenantId', '=', tenantId)
    .where('entityId', '=', entityId)
    .executeTakeFirst();
  return Number(row?.at ?? 0);
}

export function buildSystemWrites(deps: SystemWritesDeps): SystemWritesFn {
  return async (db, tenantId, accepted, fold) => {
    let identity: SystemIdentity | undefined;
    const read = db as unknown as Kysely<never>;
    // What one follow-up wrote is named to the ones after it as the push's own ops are.
    const all = [...accepted];
    for (const followUp of deps.followUps) {
      // A write can leave another record needing one (a delivery priced from its bill, then the
      // Kiriman that took its parts on), so the follow-up is asked again of what it wrote, until it
      // writes nothing more. Each write fills something missing, so this ends.
      let named: readonly SignedOperation[] = [...all];
      while (named.length > 0) {
        const subjects = new Map<string, Subject>();
        for (const op of named) {
          if (op.storeId === null) continue;
          for (const { storeId, subject } of await followUp.subjectsOf(read, op)) {
            const key = `${storeId}:${subject}`;
            const seen = subjects.get(key);
            subjects.set(key, {
              storeId,
              subject,
              timestamp: Math.max(op.timestamp, seen?.timestamp ?? 0),
              template: op,
            });
          }
        }
        const written: SignedOperation[] = [];
        for (const { storeId, subject, timestamp, template } of subjects.values()) {
          const write = await followUp.write(read, { tenantId, storeId }, subject);
          if (write === null) continue;
          identity ??= await loadSystemIdentity(db, tenantId, deps.keyStore);
          const now = deps.now();
          const entityId = write.entityId ?? deps.newId();
          const content = {
            storeId,
            type: write.type,
            entityType: write.entityType,
            entityId,
            schemaVersion: write.schemaVersion,
            payload: write.payload,
            // After the record it follows and all that stands on the one it changes, whatever the
            // phones' clocks said: it is the latest word.
            timestamp: Math.max(now, timestamp, (await newestOn(db, tenantId, entityId)) + 1),
          };
          const candidate = {
            ...template,
            ...content,
            id: deps.newId(),
            userId: identity.systemUserId,
            deviceId: identity.systemDeviceId,
            source: 'system',
          } as SignedOperation;
          try {
            await deps.registry.checkRule(candidate, systemRuleContext(db, deps.crypto, now));
          } catch (error) {
            // The rule and the follow-up read the same records, so this is a bug, not a verdict:
            // the record stays as it was rather than failing the push that brought it.
            console.error(`[system-writes] the rule refused the server's ${followUp.name} write`, {
              tenantId,
              subject,
              error: error instanceof Error ? error.message : String(error),
            });
            continue;
          }
          const { op } = await appendSystemOp(
            db,
            { crypto: deps.crypto, now: deps.now, newId: deps.newId },
            {
              tenantId,
              ...identity,
              ...content,
              otherStoreId: deps.registry.otherStoreOf(content.type, content.payload),
            },
          );
          await fold(op);
          written.push(op);
        }
        all.push(...written);
        named = written;
      }
    }
  };
}
