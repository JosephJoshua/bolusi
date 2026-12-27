// One store walked at random by an owner's phone and the counter, each offline in turns, with a
// server that judges every push in the order it arrives. A refused op is marked as the device's
// sync marks it and refolded away; an accepted one reaches the other phone at its next pull.
import { markSyncResult, refusalKeyOf } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { openRepairHarness, type RepairHarness } from './repair-harness.js';

export interface WalkStore {
  readonly owner: RepairHarness;
  readonly counter: RepairHarness;
  readonly server: RepairHarness;
  push(from: RepairHarness): Promise<void>;
  pull(to: RepairHarness): Promise<void>;
  /** Everyone pushes and pulls until nothing is left to send. */
  syncAll(): Promise<void>;
  /** All three clocks move on together, from the latest of them. */
  tick(ms: number): void;
  /** `type: refusal` of each refusal not in `expected`. */
  readonly refused: string[];
  /** Every refusal, expected or not. */
  readonly refusedAll: string[];
  /** The entity of every op refused. */
  readonly refusedEntities: Set<string>;
}

/** `harnesses` are the store's own: the walk closes them. */
export async function walkStore(
  seed: number,
  harnesses: RepairHarness[],
  expected: ReadonlySet<string> = new Set(),
): Promise<WalkStore> {
  const owner = await openRepairHarness(seed);
  const users = [
    owner.cashierId,
    owner.technicianId,
    owner.technician2Id,
    owner.zeroUserId,
    owner.ownerId,
    owner.storeOwnerId,
  ];
  const shared = { tenantId: owner.tenantId, storeId: owner.storeId, users };
  const counter = await openRepairHarness(seed + 1, shared);
  const server = await openRepairHarness(seed + 2, shared);
  harnesses.push(owner, counter, server);
  const arrival = new Map<RepairHarness, number>();
  const deliver = async (to: RepairHarness, op: SignedOperation) => {
    const n = (arrival.get(to) ?? 0) + 1;
    arrival.set(to, n);
    await to.deliverPulled(op, n);
  };
  const pushed = new Set<string>();
  const accepted: SignedOperation[] = [];
  const refused: string[] = [];
  const refusedAll: string[] = [];
  const refusedEntities = new Set<string>();
  const push = async (from: RepairHarness) => {
    for (const op of await from.ownOps()) {
      if (pushed.has(op.id)) continue;
      pushed.add(op.id);
      try {
        await server.checkRule(op, undefined, {
          holdsPermission: async (userId, permission) => server.hasPermission(userId, permission),
        });
      } catch (error) {
        const why = `${op.type}: ${refusalKeyOf(error) ?? String(error)}`;
        refusedAll.push(why);
        refusedEntities.add(op.entityId);
        if (!expected.has(why)) refused.push(why);
        await markSyncResult(from.db as never, {
          id: op.id,
          currentStatus: 'local',
          event: { kind: 'rejected', rejectionCode: 'INVALID_TRANSITION', rejectionReason: why },
        });
        await from.engine.refoldRefused(op as never);
        continue;
      }
      accepted.push(op);
      await deliver(server, op);
    }
  };
  const got = new Map<RepairHarness, Set<string>>([
    [owner, new Set()],
    [counter, new Set()],
  ]);
  const pull = async (to: RepairHarness) => {
    const seen = got.get(to)!;
    const own = new Set((await to.ownOps()).map((op) => op.id));
    for (const op of accepted) {
      if (seen.has(op.id) || own.has(op.id)) continue;
      seen.add(op.id);
      await deliver(to, op);
    }
  };
  const syncAll = async () => {
    for (let i = 0; i < 2; i += 1) {
      await push(owner);
      await push(counter);
      await pull(owner);
      await pull(counter);
    }
  };
  // One clock for the shop: whatever each phone's work moved its own clock by, all go on together.
  const tick = (ms: number) => {
    const to = Math.max(owner.now(), counter.now(), server.now()) + ms;
    for (const h of [owner, counter, server]) h.advance(to - h.now());
  };
  tick(0);
  return {
    owner,
    counter,
    server,
    push,
    pull,
    syncAll,
    tick,
    refused,
    refusedAll,
    refusedEntities,
  };
}
