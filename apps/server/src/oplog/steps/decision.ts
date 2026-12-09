// Decisions on a shared store device are taken only with the person's proof (owner decision
// 2026-11-25). A shared device names an op's author on its own word: whoever has its keys (a counter
// PC's sealed secrets, a phone's storage) could record a cancel, refund or void in the owner's name.
// So an op that uses a `decision` permission (authz/registry.ts) for its own author, either as its
// declared permission or through its rule (a price drop needing the discount permission, Bayar nanti
// needing credit), is accepted from a shared device only when the push carries a decision session
// the server opened for that author on that device after checking their approval PIN, which no
// device stores (auth/approval-pins.ts). A sign-in session proves no decision.
//
// Structural, for every module: the declared permission and the rule context's two grant checks are
// the only ways an op uses a power, and both pass through here. So does any op a shared device writes
// into another store (a store visit, pipeline step 7). A personal phone is exempt: the
// scope step already takes only its own person's ops from it, and that person approves there.
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import { sha256Hex } from '../../crypto/index.js';
import { usableOnDevice } from '../../auth/person-sessions.js';
import type { DeviceRecord } from '../types.js';

export { isDecisionPermission } from '../../auth/permissions.js';

/** The people a push proves, resolved once per batch from the decision sessions it carries. */
export interface DecisionProofs {
  /** Whether a session the push carries proves `op`'s author for that op. */
  proves(op: Pick<SignedOperation, 'userId' | 'seq' | 'timestamp'>): Promise<boolean>;
}

interface Proof {
  readonly userId: string;
  /** The device's last accepted position when the session opened. */
  readonly afterSeq: number;
  /** When it stopped proving: its expiry, or its end if it was ended sooner. */
  readonly until: number;
}

/**
 * A decision is judged by the session as it stood when the decision was made, not when the push
 * arrived: a refund recorded at minute 9 of the approval PIN's session and pushed an hour later (the
 * connection dropped, the app restarted) is still the owner's. A session proves an op of its person
 * on its device placed after the session opened (`op.seq` above the device's position then, so
 * nothing recorded earlier borrows it) and stamped before the session expired or was ended. Never
 * from a revoked device, and never for a person who no longer works here.
 */
export function createDecisionProofs(
  db: TenantDb,
  device: Pick<DeviceRecord, 'id' | 'storeId' | 'status'>,
  tokens: readonly string[],
): DecisionProofs {
  let proofs: Promise<readonly Proof[]> | null = null;
  const resolve = async (): Promise<readonly Proof[]> => {
    if (device.status === 'revoked' || tokens.length === 0) return [];
    const rows = await db
      .selectFrom('personSessions')
      .select(['userId', 'deviceId', 'expiresAt', 'revokedAt', 'afterSeq', 'provesDecisions'])
      .where(
        'tokenHash',
        'in',
        tokens.map((token) => sha256Hex(token)),
      )
      .execute();
    const found: Proof[] = [];
    const usable = new Map<string, boolean>();
    for (const row of rows) {
      if (row.deviceId !== device.id || !row.provesDecisions || row.afterSeq === null) continue;
      if (!usable.has(row.userId)) {
        usable.set(row.userId, await usableOnDevice(db, { storeId: device.storeId }, row.userId));
      }
      if (usable.get(row.userId) !== true) continue;
      const expiresAt = Number(row.expiresAt);
      const until = row.revokedAt === null ? expiresAt : Math.min(expiresAt, Number(row.revokedAt));
      found.push({ userId: row.userId, afterSeq: Number(row.afterSeq), until });
    }
    return found;
  };
  return {
    async proves(op) {
      proofs ??= resolve();
      return (await proofs).some(
        (proof) =>
          proof.userId === op.userId && op.seq > proof.afterSeq && op.timestamp <= proof.until,
      );
    },
  };
}

/**
 * Null when the op may be accepted, else why not: it used a decision for its own author on a
 * shared device, and the push proves no such person.
 */
export async function checkDecisionProof(
  op: SignedOperation,
  device: Pick<DeviceRecord, 'personalUserId'>,
  usedDecision: boolean,
  proofs: DecisionProofs,
): Promise<{ readonly reason: string } | null> {
  if (!usedDecision || device.personalUserId !== null) return null;
  if (await proofs.proves(op)) return null;
  // The refusal key, so the author reads why (platform rules.ts `decisionNeedsPin`).
  return { reason: 'platform.refusal.decisionNeedsPin' };
}
