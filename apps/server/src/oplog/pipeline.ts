// The server op-acceptance pipeline (05 §8–9, 10-db §3). NO HTTP — a pure function of deps +
// identity + batch; task 16 wires it to POST /v1/sync/push. Everything runs inside ONE forTenant
// transaction: the per-tenant counter is locked at the top, ops are validated in batch order with
// the normative per-op sequence, accepted ops are inserted with their verbatim JCS and a gapless
// serverSeq AND folded into the server read models (04 §4, 10-db §3 step 6) atomically with that
// insert, tamper-class rejections + skew flags write device_anomalies, and the device chain head
// is advanced once at the end.
//
// Per-op sequence (this ONE orchestrator pins it; steps never re-decide it):
//   halted? → CHAIN_HALTED (no validation, no anomaly, no sig verify)
//   dedupe(id) → duplicate
//   device binding (op.deviceId == token device) → SCOPE_VIOLATION  [before signature, so a
//     real op pushed via another device's token attributes to binding, not the crypto gate]
//   signature verify (recompute JCS from received fields) → BAD_SIGNATURE
//   chain continuity → CHAIN_GAP | CHAIN_BROKEN(+halt)
//   clock (timestamp no further ahead of the server than the margin) → CLOCK_AHEAD
//   scope (tenant/store/user membership + per-type rules) → SCOPE_VIOLATION
//   registry + zod → UNKNOWN_TYPE | SCHEMA_INVALID
//   authorization (declared permission, server directory) → PERMISSION_DENIED
//   the type's rules (state change, targets, minted values; server records) → RULE_VIOLATED
//   (either of the last two, only for a right its author lost since: kept for the owner, departed.ts)
//   a decision on a shared device (decision.ts) without its author's person session → PERMISSION_DENIED
//   a refusal from scope onward still advances the chain head (refused_operations), so the
//     device's later ops keep syncing; a re-push of a refused op gets the same refusal
//   accepted → allocate serverSeq → INSERT (+ clock-skew flag) → APPLY PROJECTIONS → advance head
//
// The APPLY step is normative (10-db §3, 04 §5.1 step 6): the projection fold shares this
// transaction, so an op cannot be accepted without its server read model being updated — a crash
// between the two would strand a permanently unreadable projection (only rebuild.ts recovers it).
// An op whose type has no registered applier folds as a defined no-op (engine.ts `unregistered`):
// the log fills, no projection moves. `deps.projections` now carries ALL of `SERVER_MODULES`'
// appliers — `platform.*` (17), `auth.*` (43) AND `notes.*` (25) all fold through this path
// (deps.ts:213); an applier that trips its OWN table's constraint therefore reaches the apply step
// below, which is exactly why that throw must propagate (task 139), not be mislabeled `duplicate`.
// A new module is added by appending to the ONE module list (deps.ts) — never by touching this
// orchestrator.
import {
  base64ToBytes,
  DomainError,
  findUnits,
  ledSpan,
  isAheadOfServer,
  refusalKeyOf,
  sameCommand,
} from '@bolusi/core';
import { createServerProjectionEngine, type DB, type TenantDb } from '@bolusi/db-server';
import {
  HELD_FOR_OWNER_REASON,
  MAX_PUSH_OPS,
  zRejectionCode,
  type RejectionCode,
  type SignedOperation,
} from '@bolusi/schemas';
import { sql } from 'kysely';

import { isUniqueViolation } from '../db-errors.js';
import type { SurfacedConflict } from '../sync/conflict-detection.js';

import { afterAccepted } from './after-accepted.js';
import { recordAnomaly, type AnomalyKind } from './anomalies.js';
import { insertOperationRowUnlessIdTaken } from './persist.js';
import { lockTenantCounter, readTenantCounter, storeTenantCounter } from './server-seq.js';
import { isClockSkewed } from './skew.js';
import { classifyChain, type ChainHead } from './steps/chain.js';
import { findRefusal, isLogged, loadBatchVerdicts } from './steps/dedupe.js';
import {
  checkDecisionProof,
  createDecisionProofs,
  sealDecisionSessions,
  type DecisionProofs,
} from './steps/decision.js';
import {
  asTheyWere,
  departureHolding,
  heldGroupKey,
  holdOp,
  rulesPassedThen,
  waitsBehindHeld,
} from './steps/departed.js';
import { checkPermission, createAuthorLookup, type AuthorLookup } from './steps/permission.js';
import type { Departure } from '../identity/departures.js';
import { noteLimitUses } from '../identity/limit-uses.js';
import { checkRules, deviceKnewUntil } from './steps/rules.js';
import { classifySchema } from './steps/schema.js';
import { checkScope, createScopeLookup, visitsAnotherStore } from './steps/scope.js';
import { verifyPushedSignature } from './steps/signature.js';
import type {
  DeviceRecord,
  OplogPipelineDeps,
  ProcessPushResult,
  PushBatch,
  PushIdentity,
  PushOpResult,
  Standing,
} from './types.js';

/** Load the pushing device's directory row (pubkey, status, chain head) once inside the tx. */
async function loadDevice(db: TenantDb, deviceId: string): Promise<DeviceRecord | undefined> {
  const row = await db
    .selectFrom('devices')
    .select([
      'id',
      'tenantId',
      'storeId',
      'kind',
      'status',
      'signingKeyPublic',
      'lastSeq',
      'lastHash',
      'lastSyncAt',
      'lastPullCursor',
      'lastPullAt',
      'personalUserId',
      'enrolledAt',
      'lastSeenAt',
    ])
    .where('id', '=', deviceId)
    .executeTakeFirst();
  if (row === undefined) return undefined;

  return {
    id: row.id,
    tenantId: row.tenantId,
    storeId: row.storeId,
    kind: row.kind === 'system' ? 'system' : 'member',
    status: row.status === 'revoked' ? 'revoked' : 'active',
    publicKey: base64ToBytes(row.signingKeyPublic),
    lastSeq: Number(row.lastSeq),
    lastHash: row.lastHash,
    lastSyncAt: row.lastSyncAt === null ? null : Number(row.lastSyncAt),
    lastPullCursor: Number(row.lastPullCursor),
    lastPullAt: row.lastPullAt === null ? null : Number(row.lastPullAt),
    personalUserId: row.personalUserId,
    directoryHeardAt: Math.max(Number(row.enrolledAt), Number(row.lastSeenAt ?? 0)),
  };
}

/**
 * Process a push batch for one tenant/device. `identity` is the token-authenticated device
 * (task 16 supplies it after bearer auth); `ops` ascend by per-device seq (api/01 §3).
 */
/**
 * Author-chosen text as a refusal row can hold it: Postgres `text` rejects NUL, and a refused op's
 * type is unvalidated by definition, so an unstorable one must not turn the refusal into a 500 that
 * wedges the device. Bounded too, since the row is kept forever.
 */
function storable(text: string): string {
  return text.replaceAll('\u0000', '').slice(0, 500);
}

/** The refusal for an op whose fold hit a unique key that is already taken (see the apply step). */
export const ID_TAKEN_REFUSAL = 'platform.refusal.idTaken';

/** Why the ops of a unit are refused when one of them is (`processPushBatch`, units). */
export const UNIT_REFUSED_REASON = 'refused with the rest of its change';
/** Why a unit missing its part or its close is refused. */
export const UNIT_INCOMPLETE_REASON = 'pushed without the rest of its change';
/** Why a unit a full batch cut short is sent again. */
export const UNIT_SPLIT_REASON = 'the rest of this change comes in the next push';

/**
 * After a restore from a backup, every device sends again what the backup lacks, each in its own
 * time. For this long after the first of them reached it, an older op a rule refuses is left on its
 * device, to be judged again once the change it builds on (a repair finished on another phone,
 * before its handover here) has come in.
 */
export const RESTORED_WAIT_MS = 2 * 60 * 60_000;
/** The wait ends this long after the restore in any case, for a tenant nothing has reached since. */
export const RESTORED_WAIT_MAX_MS = 24 * 60 * 60_000;
/** A device sending again is at it while it was heard from this recently (it asks every minute). */
export const RESEND_SEEN_MS = 3 * 60_000;
export const RESTORED_WAIT_REASON = 'waits for what other devices send again after a restore';

/** An applier hit a unique violation on the batch's fast path; the batch is re-run op by op. */
class ApplyUniqueViolation extends Error {
  constructor(cause: unknown) {
    super('a projection applier hit a unique violation', { cause });
  }
}

/**
 * How a batch is judged: as a device's push, or as work of someone who has since left the store
 * that the owner takes in (steps/departed.ts). Held ops already spent their chain positions when
 * they were refused, so they are judged in their device's order without moving its chain head, and
 * each op's author is judged as they were at the store until `departures` (by op id) ended it.
 */
type JudgeMode =
  | { readonly kind: 'push' }
  | { readonly kind: 'held'; readonly departures: ReadonlyMap<string, Departure> };

/**
 * Proves every held op's decision: the owner who takes the work in has just proved themselves with
 * their own approval PIN (or on their own phone), which stands for the decision session a held op no
 * longer carries (Joseph 2026-12-10).
 */
const OWNER_TOOK_IN: DecisionProofs = { proves: async () => true };

export function processPushBatch(
  deps: OplogPipelineDeps,
  identity: PushIdentity,
  ops: PushBatch,
): Promise<ProcessPushResult> {
  return judgeBatch(deps, identity, ops, { kind: 'push' });
}

/**
 * Judge again held ops of one device (all refused there as `departed`, in seq order) that the owner
 * takes in: every step of a push except the chain and the clock, which they passed on arrival, with
 * their author as they were at the store. A decision among them is the owner's to vouch for: they
 * take it in only after proving themselves (held-work.ts). Accepted ones enter the log as ever;
 * refused ones keep their refusal, and their answer says why.
 */
export function judgeHeldOps(
  deps: OplogPipelineDeps,
  identity: Pick<PushIdentity, 'deviceId' | 'tenantId'>,
  ops: PushBatch,
  departures: ReadonlyMap<string, Departure>,
): Promise<ProcessPushResult> {
  return judgeBatch(deps, { ...identity, personSessions: [] }, ops, {
    kind: 'held',
    departures,
  });
}

/** The last restore of this server from a backup, if it ever had one (migration 0169). */
async function lastRestore(
  db: TenantDb,
  tenantId: string,
): Promise<{ readonly at: number; readonly resumedFrom: string } | null> {
  const row = await db
    .selectFrom('logRestores')
    .select(['restoredAt', 'resumedFrom'])
    .where('tenantId', '=', tenantId)
    .orderBy('restoredAt', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined ? null : { at: Number(row.restoredAt), resumedFrom: row.resumedFrom };
}

/**
 * Whether an op older than the restore, refused by a rule, may still be waiting for another device:
 * for `RESTORED_WAIT_MS`, whoever has not come yet; after that, any device seen in the last
 * `RESEND_SEEN_MS` that has only sent changes older than this one. So of the changes devices are
 * stuck on, the oldest is given up first, and what its device holds behind it comes in before the
 * others are judged.
 */
async function mayStillComeIn(
  db: TenantDb,
  restore: { readonly at: number; readonly resumedFrom: string },
  op: SignedOperation,
  now: number,
): Promise<boolean> {
  const first = await db
    .selectFrom('operations')
    .select('receivedAt')
    .where('tenantId', '=', op.tenantId)
    .where('serverSeq', '>=', restore.resumedFrom)
    .orderBy('serverSeq')
    .limit(1)
    .executeTakeFirst();
  const until =
    first === undefined
      ? restore.at + RESTORED_WAIT_MAX_MS
      : Math.min(Number(first.receivedAt) + RESTORED_WAIT_MS, restore.at + RESTORED_WAIT_MAX_MS);
  if (now < until) return true;
  const behind = await db
    .selectFrom('logResends')
    .select('deviceId')
    .where('tenantId', '=', op.tenantId)
    .where('deviceId', '<>', op.deviceId)
    .where('sentTo', '<', String(op.timestamp))
    .where('seenAt', '>', String(now - RESEND_SEEN_MS))
    .limit(1)
    .executeTakeFirst();
  return behind !== undefined;
}

/** How far this device has sent its older changes again: up to the one that waits, if one does. */
async function recordResend(
  db: TenantDb,
  restoredAt: number,
  ops: PushBatch,
  results: readonly PushOpResult[],
  now: number,
): Promise<void> {
  const stuck = new Set(
    results.flatMap((r) =>
      r.status === 'rejected' && r.reason === RESTORED_WAIT_REASON ? [r.id] : [],
    ),
  );
  const at = ops.find((op) => stuck.has(op.id)) ?? ops[ops.length - 1];
  if (at === undefined || at.timestamp >= restoredAt) return;
  const sent = { sentTo: at.timestamp, seenAt: now };
  await db
    .insertInto('logResends')
    .values({ tenantId: at.tenantId, deviceId: at.deviceId, ...sent })
    .onConflict((conflict) => conflict.columns(['tenantId', 'deviceId']).doUpdateSet(sent))
    .execute();
}

async function judgeBatch(
  deps: OplogPipelineDeps,
  identity: PushIdentity,
  ops: PushBatch,
  mode: JudgeMode,
): Promise<ProcessPushResult> {
  const held = mode.kind === 'held' ? mode.departures : null;
  // Collected INSIDE the transaction, fired AFTER it commits (see the tail of this function).
  const surfacedOut: SurfacedConflict[] = [];
  /** Devices that had ≥1 anomaly row written in this (committed) batch — the `device`-alert set. */
  const anomalyDevicesOut = new Set<string>();

  // `careful` wraps each accepted op's insert and fold in a savepoint (the apply step below). The
  // fast path runs without one; only a batch whose fold hit a unique violation is re-run carefully.
  const pushInTenant = async (db: TenantDb, careful: boolean): Promise<ProcessPushResult> => {
    // Take the per-tenant counter lock FIRST — the serialisation point for every push in this
    // tenant (10-db §3, server-seq.ts). It MUST precede the chain-head read below, because the
    // head that feeds `classifyChain` is `devices.last_seq/last_hash`: read it BEFORE the lock and
    // two concurrent same-device pushes both observe the same stale head, both pass the chain
    // check, and the second insert only fails on the UNIQUE(device_id, seq) backstop instead of a
    // clean CHAIN_CONFLICT. Under the lock, the second push blocks here, then reads the first's
    // committed head and rejects cleanly. This is what makes "locked at transaction start" in
    // server-seq.ts and 10-db §3 literally true (task 41). The UNIQUE constraint stays as defence
    // in depth — the reorder changes which mechanism catches the race, never whether it is caught.
    //
    // The lock also reads the next serverSeq: accepted ops are numbered in memory from it and the
    // counter is written once after the loop (server-seq.ts `storeTenantCounter`).
    const firstServerSeq = await lockTenantCounter(db, identity.tenantId);
    let nextServerSeq = firstServerSeq;

    const device = await loadDevice(db, identity.deviceId);
    if (device === undefined) {
      // The bearer-auth layer (task 16) guarantees an enrolled device before we get here; an
      // absent row is an invariant break, not a per-op rejection.
      throw new Error(`push for unknown device ${identity.deviceId}`);
    }

    // What the device had pulled before this push, for rules weighing what it could have known.
    const knewUntil = await deviceKnewUntil(db, device, deps.now());

    // Revoked device: every op received after revocation → DEVICE_REVOKED (05 §8, receipt-time
    // cut, api/02-auth §7.2). No anomaly rows of tamper kinds; nothing allocated or inserted.
    // A held op was received before any revocation (it was refused then, for another reason).
    if (device.status === 'revoked' && held === null) {
      return {
        results: ops.map<PushOpResult>((op) => ({
          id: op.id,
          status: 'rejected',
          code: 'DEVICE_REVOKED',
          reason: 'device is revoked',
        })),
        systemOps: [],
      };
    }

    // The projection engine for this transaction (04 §4). It folds each accepted op into the
    // server read models through `db`, so the fold commits or rolls back WITH the op insert
    // (10-db §3 step 6). Constructed once and reused. Its watermarks are advanced once after the
    // batch (`advancePulledWatermarks`), not per op: they land in the same commit either way, and
    // nothing in this transaction reads them.
    const projectionEngine = createServerProjectionEngine<DB>(
      db,
      identity.tenantId,
      deps.projections,
      { batchWatermarks: true },
    );
    // What the server already decided about this batch's op ids, read once (05 §5).
    const verdicts = await loadBatchVerdicts(
      db,
      identity.deviceId,
      ops.map((op) => op.id),
    );

    const results: PushOpResult[] = [];
    /** Ops of this batch kept for the owner (departed.ts). */
    const heldNow = new Set<string>();
    /** Whose work in which store this batch kept for the owner (departed.ts `heldGroupKey`). */
    const heldGroups = new Set<string>();
    const keep = async (op: SignedOperation): Promise<void> => {
      await holdOp(db, op, device, deps.now());
      heldNow.add(op.id);
      const key = heldGroupKey(op, device);
      if (key !== null) heldGroups.add(key);
    };
    /** The ops this batch accepted, in acceptance order — conflict detection's input (01 §8.2). */
    const accepted: SignedOperation[] = [];
    // By op id: the refusal it stands despite, for its flag (core `refuseUnlessUnheard`).
    const stands = new Map<string, Standing>();
    /** Significant conflicts, for the POST-COMMIT hook (03 §7). Collected, never fired, in here. */
    const surfaced: SurfacedConflict[] = [];
    /** Devices with an anomaly this batch, for the POST-COMMIT `device` alert (api/04-push §3). */
    const anomalyDevices = new Set<string>();
    let head: ChainHead = { seq: device.lastSeq, hash: device.lastHash };
    let halted = false;

    const reject = (op: SignedOperation, code: RejectionCode, reason: string): void => {
      results.push({ id: op.id, status: 'rejected', code, reason });
    };
    // Spend a chain position the device used for an op the log does not take from it: record it and
    // advance the head past it, so the device's later ops, which link to this one, are not stranded
    // behind a gap forever. `code` is the refusal code, or `DUPLICATE` for an op already logged from
    // another device. Only for an op proven to be this device's (signature) at its next position.
    const spendPosition = async (
      op: SignedOperation,
      reason: string,
      code: RejectionCode | 'DUPLICATE' = 'DUPLICATE',
    ) => {
      await db
        .insertInto('refusedOperations')
        .values({
          tenantId: identity.tenantId,
          id: op.id,
          deviceId: device.id,
          seq: BigInt(op.seq),
          hash: op.hash,
          userId: op.userId,
          type: storable(op.type),
          entityType: storable(op.entityType),
          entityId: op.entityId,
          code,
          reason: storable(reason),
          receivedAt: BigInt(deps.now()),
        })
        // An id some earlier refusal already holds (only a tampered client reuses one) must not
        // turn this verdict into a 500 that rolls back the batch; the answer stands either way.
        .onConflict((oc) => oc.doNothing())
        .execute();
      head = { seq: op.seq, hash: op.hash };
    };
    // Refuse such an op: spend its position and answer with the refusal.
    const refuse = async (op: SignedOperation, code: RejectionCode, reason: string) => {
      if (held !== null) {
        // Its position was spent when it was first refused; it keeps that refusal.
        reject(op, code, reason);
        return;
      }
      await spendPosition(op, reason, code);
      if (!verdicts.refused.has(op.id))
        verdicts.refused.set(op.id, { hash: op.hash, code, reason });
      reject(op, code, reason);
    };
    const refusals = new Map(identity.refused?.map((refusal) => [refusal.id, refusal]));
    const restored = held === null ? await lastRestore(db, identity.tenantId) : null;
    const waitsForOthers = async (op: SignedOperation): Promise<boolean> =>
      restored !== null &&
      op.timestamp < restored.at &&
      (await mayStillComeIn(db, restored, op, deps.now()));
    const authors = createAuthorLookup(db, identity.tenantId);
    const proofs =
      held === null
        ? createDecisionProofs(db, device, identity.personSessions ?? [])
        : OWNER_TOOK_IN;
    const scopeLookup = createScopeLookup(db, identity.tenantId);
    const anomaly = async (
      op: SignedOperation,
      kind: AnomalyKind,
      reason: string,
    ): Promise<void> => {
      await recordAnomaly(db, {
        id: deps.newId(),
        tenantId: identity.tenantId,
        deviceId: device.id,
        kind,
        at: deps.now(),
        detail: { opId: op.id, seq: op.seq, reason },
      });
      // Remember the offending device for the post-commit `device` alert (api/04-push §3). All
      // anomalies in a batch are about the ONE pushing device, so the set dedupes to a single alert.
      anomalyDevices.add(device.id);
    };

    // What a rule refused so far in this push, of one type, whose author proves they may decide it.
    // Work that waits (for the owner, or for other devices after a restore) may still be taken.
    const refusedInPush = async (type: string): Promise<readonly SignedOperation[]> => {
      const found: SignedOperation[] = [];
      for (const answer of results) {
        if (answer.status !== 'rejected' || answer.code !== 'RULE_VIOLATED') continue;
        if (answer.reason === ID_TAKEN_REFUSAL || answer.reason === HELD_FOR_OWNER_REASON) continue;
        const op = ops.find((one) => one.id === answer.id);
        if (op?.type !== type || heldNow.has(op.id)) continue;
        // One answered as before (sent again) was matched on its hash alone.
        if (!verifyPushedSignature(op, device.publicKey, deps.crypto).ok) continue;
        if ((await checkDecisionProof(op, device, true, proofs)) === null) found.push(op);
      }
      return found;
    };

    // Judge one op and record the verdict. `unitRefusal`, when set, refuses an op that passes every
    // check of its own: its unit failed (below). `ledFromHere`: `checkScope`.
    const processOp = async (
      op: SignedOperation,
      unitRefusal: string | null,
      ledFromHere = false,
    ): Promise<void> => {
      // Batch remainder after a CHAIN_BROKEN: not individually validated — no anomaly, and the
      // signature is deliberately NOT verified (05 §8; asserted by the pipeline suite).
      if (halted) {
        reject(op, 'CHAIN_HALTED', 'an earlier op in this batch broke the chain');
        return;
      }

      // 1. dedupe (05 §5): a replay consumes nothing, and a refused op is answered as before.
      if (isLogged(verdicts, op)) {
        // One exception spends a position: a re-enrolled phone re-signs the changes its old
        // registration saved under its new device (core auth/carry-over.ts), and one the server
        // already took (its answer was lost) arrives at the new device's next chain position. It is
        // still a duplicate, but the device's later ops link to it, so the head moves past it like a
        // refusal would. Only a genuine op of this device, exactly at its next position, does this.
        if (
          op.deviceId === identity.deviceId &&
          classifyChain(op, head).kind === 'ok' &&
          verifyPushedSignature(op, device.publicKey, deps.crypto).ok
        ) {
          await spendPosition(op, 'already in the log from an earlier registration of this device');
        }
        results.push({ id: op.id, status: 'duplicate' });
        return;
      }
      // Only for the token's own device (another device's op id must reach the binding step), and
      // only behind the head: a refused op already spent its position, so a new op never pays the read.
      const refusal =
        op.deviceId === identity.deviceId && op.seq <= head.seq
          ? findRefusal(verdicts, op)
          : undefined;
      if (refusal !== undefined && held === null) {
        reject(op, refusal.code, refusal.reason);
        return;
      }

      // 2. device binding (05 §9.1): one token, one device, one chain. Before signature so a real
      // op from device A pushed via B's token attributes here, not to BAD_SIGNATURE.
      if (op.deviceId !== identity.deviceId) {
        await anomaly(op, 'SCOPE_VIOLATION', 'op deviceId does not match the token device');
        reject(op, 'SCOPE_VIOLATION', 'op deviceId does not match the token device');
        return;
      }

      // 3. signature (05 §3, §9): recompute JCS from received fields; verify over the recomputed
      // digest against the device pubkey. The returned JCS is the verbatim bytes we store.
      const signature = verifyPushedSignature(op, device.publicKey, deps.crypto);
      if (!signature.ok) {
        await anomaly(op, 'BAD_SIGNATURE', 'signature does not verify against the device key');
        reject(op, 'BAD_SIGNATURE', 'signature does not verify against the device key');
        return;
      }

      // 4. chain continuity (05 §4). A held op holds the position its refusal spent: the very op
      // (same hash) refused there, whose author left (`held` names its departure).
      if (held !== null) {
        if (findRefusal(verdicts, op) === undefined || !held.has(op.id)) {
          reject(op, 'SCOPE_VIOLATION', 'not an op held for the owner');
          return;
        }
      }
      const chain: ReturnType<typeof classifyChain> =
        held === null ? classifyChain(op, head) : { kind: 'ok' };
      if (chain.kind === 'gap') {
        // Resend from the gap — not tamper, no anomaly, no halt (api/01 §3). Head unchanged.
        // The device learns where its chain ends here: past what it sent, unless this server was
        // restored from a backup (core sync/restored.ts).
        results.push({
          id: op.id,
          status: 'rejected',
          code: 'CHAIN_GAP',
          reason: 'seq skips ahead of the last accepted op',
          lastSeq: head.seq,
        });
        return;
      }
      if (chain.kind === 'broken') {
        await anomaly(op, 'CHAIN_BROKEN', chain.reason);
        reject(op, 'CHAIN_BROKEN', chain.reason);
        halted = true;
        return;
      }

      // Refused before this server was restored from a backup: it only fills its position again.
      const refusedBefore = held === null ? refusals.get(op.id) : undefined;
      if (refusedBefore !== undefined) {
        const code = zRejectionCode.safeParse(refusedBefore.code);
        await refuse(op, code.success ? code.data : 'RULE_VIOLATED', refusedBefore.reason);
        return;
      }

      // From here on the op is proven to be this device's, at its next chain position, so every
      // refusal below spends that position (`refuse`) instead of stranding the device's later ops.

      // Another change under an id the log already holds (`isLogged`): only a tampered client's.
      if (verdicts.accepted.has(op.id)) {
        await refuse(op, 'RULE_VIOLATED', ID_TAKEN_REFUSAL);
        return;
      }

      // 4a. clock: last-writer-wins orders by device timestamp, so an op stamped in the future would
      // beat every honest change until then. A clock that far ahead is worth an owner's attention.
      if (held === null && isAheadOfServer(op.timestamp, deps.now())) {
        const reason = 'timestamp is ahead of the server clock';
        await anomaly(op, 'CLOCK_SKEW', reason);
        await refuse(op, 'CLOCK_AHEAD', reason);
        return;
      }

      // 5. scope (05 §9): tenant/store/user membership + per-type rules.
      const scope = await checkScope(scopeLookup, op, device, deps.registry, ledFromHere);
      if (scope !== null) {
        if (scope.tamper !== false) await anomaly(op, 'SCOPE_VIOLATION', scope.reason);
        await refuse(op, 'SCOPE_VIOLATION', scope.reason);
        return;
      }

      // 6. registry + zod (05 §8): distinct codes.
      const schema = classifySchema(deps.registry, op);
      if (schema !== null) {
        await refuse(op, schema.code, schema.reason);
        return;
      }

      // 6b. a second store the op reaches (a transfer's destination): a real store of this business,
      // not the op's own. Read from the validated payload, so it is never the author's free choice
      // of who pulls the op beyond what the payload itself says.
      const otherStoreId = deps.registry.otherStoreOf(op.type, op.payload);
      if (
        otherStoreId !== null &&
        (otherStoreId === op.storeId || !(await scopeLookup.storeExists(otherStoreId)))
      ) {
        const reason = 'op names a second store that is its own or not a store of the tenant';
        await anomaly(op, 'SCOPE_VIOLATION', reason);
        await refuse(op, 'SCOPE_VIOLATION', reason);
        return;
      }

      // 7. authorization: the author must hold the op type's declared permission, judged by the
      // server's directory. No anomaly: an author whose role changed while offline is not tamper.
      // A held op's author is judged as they were at the store, here and by the rules.
      const departure = held?.get(op.id);
      const author =
        departure === undefined ? authors : asTheyWere(db, identity.tenantId, authors, departure);
      const permission = await checkPermission(op, device, deps.registry, author);
      if (permission !== null) {
        // Refused only because its author left, or the owner changed their roles or what one of
        // them may do, after they made it (identity/departures.ts): kept for the owner.
        const holding =
          held === null ? await departureHolding(db, op, device, deps.registry, authors) : null;
        // A held op tells its device so, so its author does not record it a second time.
        await refuse(
          op,
          'PERMISSION_DENIED',
          holding === null ? permission.reason : HELD_FOR_OWNER_REASON,
        );
        if (holding !== null) await keep(op);
        return;
      }
      // An op written into another store from a shared device (a store visit) is taken only with
      // its author's decision session, like a decision: the device's word alone names nobody there.
      let usedDecision = deps.registry.isDecision(op.type) || visitsAnotherStore(op, device);

      // 8. the op type's rules, against the server's records as of this op (earlier ops of the
      // batch are already folded). No anomaly: two people changing one ticket offline is not tamper.
      // A rule that turns on time judges by the server's clock, not the author's (warranty claims).
      const judgeRules = (as: AuthorLookup, onDecision?: () => void) =>
        checkRules(
          db,
          op,
          { ...device, knewUntil },
          deps.registry,
          as,
          deps.crypto,
          deps.now(),
          onDecision,
          refusedInPush,
        );
      const rules = await judgeRules(author, () => (usedDecision = true));
      if (rules.refused !== null || rules.lacks) {
        // Behind its author's work kept for the owner, it may build on that work: it waits too. So
        // does an op a rule refuses only for a right its author has since lost (a discount).
        if (
          held === null &&
          ((await waitsBehindHeld(db, op, device, heldGroups)) ||
            (rules.refused !== null &&
              (await rulesPassedThen(db, op, device, deps.registry, authors, judgeRules))))
        ) {
          await refuse(op, 'RULE_VIOLATED', HELD_FOR_OWNER_REASON);
          await keep(op);
          return;
        }
        // Just restored from a backup: what it builds on may still be on another device.
        if (await waitsForOthers(op)) {
          reject(op, 'CHAIN_GAP', RESTORED_WAIT_REASON);
          return;
        }
      }
      if (rules.refused !== null) {
        await refuse(op, 'RULE_VIOLATED', rules.refused);
        return;
      }

      // 9. a decision made on a shared device carries its author's server-checked PIN (decision.ts).
      const proof = await checkDecisionProof(op, device, usedDecision, proofs);
      if (proof !== null) {
        await refuse(op, 'PERMISSION_DENIED', proof.reason);
        return;
      }

      // 10. an op of a unit that fails as a whole (op-units.ts, `unitOf` below) is refused here,
      // after every check of its own, so it answers with the reason its unit failed.
      if (unitRefusal !== null) {
        await refuse(op, 'RULE_VIOLATED', unitRefusal);
        return;
      }

      // Accepted: take the next gapless serverSeq, flag skew, insert with verbatim JCS.
      const receivedAt = deps.now();
      // A held op's lateness is the owner's knowing decision, not a clock to flag.
      const clockSkewFlagged =
        held === null && isClockSkewed(op.timestamp, receivedAt, device.lastSyncAt);
      const serverSeq = nextServerSeq;
      if (careful) await sql`SAVEPOINT push_op`.execute(db);

      // `operations.id` is a GLOBAL uuid PK (10-db §5). The dedupe read above is RLS-scoped, so an
      // op id an RLS-hidden row in ANOTHER tenant already holds passed it as new, and the INSERT then
      // meets the global PK `operations_pkey` (RLS filters SELECTs, not unique-index conflicts, 10-db
      // §6). The insert absorbs a conflict on THAT constraint only: nothing is written, the serverSeq
      // is not consumed (the stream stays gapless, 10-db §3), and the op reads as an indistinguishable
      // `duplicate`, exactly like a same-tenant replay (step 1), never a 500 that would confirm the
      // foreign op id exists (security-guide §2.2; task 114). Any other unique violation still throws.
      const inserted = await insertOperationRowUnlessIdTaken(db, {
        op,
        serverSeq,
        receivedAt,
        jcs: signature.jcs,
        clockSkewFlagged,
        otherStoreId,
      });
      if (!inserted) {
        if (careful) await sql`RELEASE SAVEPOINT push_op`.execute(db);
        results.push({ id: op.id, status: 'duplicate' });
        return;
      }

      // Step 6 (10-db §3, 04 §5.1): fold the just-inserted op into the server read models (task 139).
      // The applier runs arbitrary module SQL, so a unique/FK/check violation it raises is NOT a dedupe
      // collision and must NEVER be reclassified as `duplicate`: that would silently drop a distinct,
      // correctly-chained op from the append-only log (05 §1) while telling the client `synced`
      // (api/01 §3), desyncing the chain head into a permanent CHAIN_BROKEN brick (05 §8). So an
      // applier throw propagates out of `forTenant`, rolling back the whole batch atomically (10-db
      // §3) and surfacing loudly (500). The op is already in the log with its serverSeq, so the
      // engine reads it as PRESENT: the PULL-shaped path, because server projections track
      // server-seq, not an own-device local seq (10-db §8). An unregistered type folds as a no-op.
      //
      // One exception: a UNIQUE violation. Projection tables key on global, client-minted entity
      // ids, so an id another tenant already holds (RLS-hidden, so it passed the rules) trips their
      // PK here. As a 500 it would wedge the device's chain behind this op forever and tell the
      // pusher the id exists elsewhere. So the batch is re-run with a savepoint per op, and such an
      // op is rolled back and refused (RULE_VIOLATED, spending its chain slot) like any rule. It is
      // still logged loudly, since a same-tenant clash means a rule missed a duplicate.
      try {
        await projectionEngine.applyPulledOp(op);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        if (!careful) throw new ApplyUniqueViolation(err);
        await sql`ROLLBACK TO SAVEPOINT push_op`.execute(db);
        await sql`RELEASE SAVEPOINT push_op`.execute(db);
        console.error('[push] refused an op whose fold hit a taken unique key', {
          tenantId: identity.tenantId,
          deviceId: device.id,
          opId: op.id,
          type: op.type,
          constraint: (err as { constraint?: string }).constraint,
        });
        await refuse(op, 'RULE_VIOLATED', ID_TAKEN_REFUSAL);
        return;
      }
      if (careful) await sql`RELEASE SAVEPOINT push_op`.execute(db);
      nextServerSeq += 1;
      verdicts.accepted.set(op.id, op);

      if (clockSkewFlagged) {
        await anomaly(
          op,
          'CLOCK_SKEW',
          'timestamp is grossly inconsistent with the offline window',
        );
      }

      head = { seq: op.seq, hash: op.hash };
      accepted.push(op);
      await noteLimitUses(db, op, rules.limitUses, receivedAt);
      if (rules.stands !== null) stands.set(op.id, rules.stands);
      results.push({ id: op.id, status: 'accepted', serverSeq });
    };

    // Ops of one unit (core module/op-units.ts) are accepted whole or refused together: a kasbon's
    // money never stands without its record in Gaji, a part never leaves stock without the void of
    // the receipt it came on. Each op of a unit is judged in order inside a savepoint; when one is
    // refused, the unit is missing its part or its close, or its close finds a part missing (`whole`:
    // a delivery without one of its lines in stock), everything the unit wrote is rolled back and its ops are judged again, each refused with why its unit failed (or its own reason).
    // A lead (an approval) takes the decision written after it along the same way, units and all.
    const wholeRefusal = async (members: readonly SignedOperation[]): Promise<string | null> => {
      for (const op of members) {
        const unit = deps.registry.unitOf(op.type);
        if (unit?.whole === undefined) continue;
        try {
          await unit.whole(op, db);
        } catch (error) {
          if (error instanceof DomainError) return refusalKeyOf(error) ?? error.message;
          throw error;
        }
      }
      return null;
    };
    const unitOf = (type: string) => deps.registry.unitOf(type);
    /** The units from `from` on: what a lead before it took is no part of them. */
    const unitsFrom = (from: number) =>
      new Map(
        findUnits(ops.slice(from), unitOf, sameCommand).map(({ start, end, complete, carried }) => [
          from + start,
          {
            start: from + start,
            end: from + end,
            complete,
            carried: carried.map((at) => from + at),
            leads: false,
          },
        ]),
      );
    let units = unitsFrom(0);
    for (let index = 0; index < ops.length; index += 1) {
      const led = await ledSpan(ops, index, unitOf, db);
      const unit = led === null ? units.get(index) : { ...led, carried: [], leads: true };
      if (unit === undefined) {
        await processOp(ops[index]!, null);
        continue;
      }
      if (unit.leads) units = unitsFrom(unit.end + 1);
      const span = ops.slice(unit.start, unit.end + 1);
      index = unit.end;
      // A full batch can end inside a command whose unit's rest is still on the device: answered as
      // a gap, nothing is spent, and the device sends the command again at the start of its next
      // push. The command runs on to the batch's end (ops it carries after its unit's last part, a
      // receipt's last price, end it too) and did not start the batch (one that did is sent whole).
      let commandStart = unit.start;
      while (commandStart > 0 && sameCommand(ops[commandStart - 1]!, ops[commandStart]!)) {
        commandStart -= 1;
      }
      let commandEnd = unit.end;
      while (commandEnd < ops.length - 1 && sameCommand(ops[commandEnd]!, ops[commandEnd + 1]!)) {
        commandEnd += 1;
      }
      const cut = commandStart > 0 && commandEnd === ops.length - 1 && ops.length >= MAX_PUSH_OPS;
      if ((!unit.complete || (unit.leads && unit.end > unit.start)) && cut) {
        for (const op of span) reject(op, 'CHAIN_GAP', UNIT_SPLIT_REASON);
        continue;
      }
      const before: {
        results: number;
        accepted: number;
        surfaced: number;
        anomalyDevices: Set<string>;
        nextServerSeq: number;
        head: ChainHead;
        halted: boolean;
      } = {
        results: results.length,
        accepted: accepted.length,
        surfaced: surfaced.length,
        anomalyDevices: new Set(anomalyDevices),
        nextServerSeq,
        head,
        halted,
      };
      // Ops of other types the command wrote between the unit's (a delivery's price) are judged on
      // their own: one refused does not refuse the unit, and a unit refused re-judges them as ever.
      const carried = new Set(unit.carried.map((at) => ops[at]!.id));
      await sql`SAVEPOINT push_unit`.execute(db);
      // Its decision may be written from here as the lead may, when the lead is taken in this very
      // unit (refused, it refuses them all). One the log already holds takes nothing along: its
      // decision came with it, so an honest resend is all duplicates.
      const leadMay =
        unit.leads && unit.complete && deps.registry.anyStore(ops[unit.start]!.type, false);
      let ledFromHere = false;
      for (const op of span) {
        await processOp(op, null, ledFromHere);
        if (op === span[0]) ledFromHere = leadMay && results.at(-1)?.status !== 'duplicate';
      }
      const answers = results.slice(before.results).filter((answer) => !carried.has(answer.id));
      const rejected = answers.find((answer) => answer.status === 'rejected');
      const took = answers.some((answer) => answer.status === 'accepted');
      const undo = async (): Promise<void> => {
        await sql`ROLLBACK TO SAVEPOINT push_unit`.execute(db);
        // Every op the savepoint undid, carried ones too: one left marked would be answered as a
        // duplicate when judged again, so its device would drop it as synced.
        for (const answer of results.slice(before.results)) {
          if (answer.status === 'accepted') verdicts.accepted.delete(answer.id);
        }
        results.length = before.results;
        accepted.length = before.accepted;
        surfaced.length = before.surfaced;
        anomalyDevices.clear();
        for (const id of before.anomalyDevices) anomalyDevices.add(id);
        nextServerSeq = before.nextServerSeq;
        head = before.head;
        halted = before.halted;
      };
      // One of its ops waits for other devices (`waitsForOthers`), so the whole change does.
      if (answers.some((a) => a.status === 'rejected' && a.reason === RESTORED_WAIT_REASON)) {
        await undo();
        await sql`RELEASE SAVEPOINT push_unit`.execute(db);
        for (const op of span) reject(op, 'CHAIN_GAP', RESTORED_WAIT_REASON);
        continue;
      }
      // A unit standing whole is still refused when its close finds a part missing (a delivery
      // without one of its lines in stock), judged against what the unit folded.
      const short =
        took && rejected === undefined && unit.complete
          ? await wholeRefusal(span.filter((op) => !carried.has(op.id)))
          : null;
      const failed = rejected?.status === 'rejected' ? rejected.reason : short;
      if (took && (failed !== null || !unit.complete)) {
        await undo();
        const why = failed !== null ? `${UNIT_REFUSED_REASON}: ${failed}` : UNIT_INCOMPLETE_REASON;
        for (const op of span) {
          await processOp(op, carried.has(op.id) ? null : why, ledFromHere);
        }
      }
      // A unit stands or falls whole for the owner too: when one of its ops is kept for them, every
      // op of the command refused with it (a sale's payment, which its author may still take) waits
      // beside it, so the owner takes the change in whole.
      if (span.some((op) => heldNow.has(op.id))) {
        const refusedIds = new Set(
          results.slice(before.results).flatMap((r) => (r.status === 'rejected' ? [r.id] : [])),
        );
        for (const op of span) {
          if (heldNow.has(op.id) || !refusedIds.has(op.id)) continue;
          await keep(op);
        }
      }
      await sql`RELEASE SAVEPOINT push_unit`.execute(db);
    }

    // Conflict detection (01 §8.2) — AFTER the acceptance loop, SAME transaction (10-db §3), over
    // the ops just accepted. It reads the log (including this batch's inserts) and the projections
    // (including this batch's folds), then emits `platform.conflict_detected` through the system
    // device: chained via `system_device_chain_state`, signed with the tenant system key, and
    // allocated a serverSeq from the counter row (`allocateServerSeq`) under the counter lock this
    // transaction already holds — so system ops ride the same per-tenant gapless stream.
    //
    // Injected, and absent by default: a deployment with no conflict detector must push normally.
    // An all-duplicate or all-rejected batch accepts nothing, so `accepted` is empty and no
    // detection runs — which is also why a re-push mints no second conflict (05 §5).
    //
    // The in-memory numbering is written back before detection, whose system ops allocate from the
    // counter row itself (system-op.ts).
    if (nextServerSeq !== firstServerSeq) {
      await storeTenantCounter(db, identity.tenantId, nextServerSeq);
    }
    const after = await afterAccepted(
      deps,
      db,
      identity.tenantId,
      accepted,
      (op) => projectionEngine.applyPulledOp(op),
      stands,
    );
    surfaced.push(...after.surfaced);
    // The tenant's serverSeq has no gaps and this transaction holds its counter lock, so every op
    // below the counter is in the log: the watermarks move there without walking the log.
    await projectionEngine.advancePulledWatermarks(
      (await readTenantCounter(db, identity.tenantId)) - 1,
    );

    // Advance the device chain-head cache + record contact once (10-db §3 tail). Judging held ops is
    // not the device's contact, and its head already stands past them.
    if (held === null) {
      await db
        .updateTable('devices')
        .set({
          lastSeq: head.seq,
          lastHash: head.hash,
          lastSyncAt: deps.now(),
        })
        .where('id', '=', device.id)
        .execute();
      await sealDecisionSessions(db, { deviceId: device.id, ops });
      if (restored !== null) await recordResend(db, restored.at, ops, results, deps.now());
    }

    surfacedOut.push(...surfaced);
    for (const id of anomalyDevices) anomalyDevicesOut.add(id);
    return { results, systemOps: after.written };
  };

  let result: ProcessPushResult;
  try {
    result = await deps.forTenant(identity.tenantId, (db) => pushInTenant(db, false));
  } catch (err) {
    // The whole first attempt rolled back, and nothing it collected was handed out.
    if (!(err instanceof ApplyUniqueViolation)) throw err;
    result = await deps.forTenant(identity.tenantId, (db) => pushInTenant(db, true));
  }

  // ── THE POST-COMMIT HOOK (03 §7) ────────────────────────────────────────────────────────────
  //
  // AFTER the transaction, never inside it, for two independent reasons:
  //
  //  1. A hook that fired inside would announce conflicts a rollback then erased — a push notice
  //     for a conflict no device can ever pull. `forTenant` has returned here, so the commit is a
  //     fact, and an aborted transaction throws before this line and fires nothing.
  //  2. The hook is task 21's delivery seam (push category `conflict`). Delivery is network I/O:
  //     inside the transaction it would hold the per-tenant counter lock — which serializes EVERY
  //     push for the tenant (10-db §3) — for the duration of an HTTP call to Expo/FCM.
  //
  // Errors are NOT swallowed here: a hook that throws fails the push RESPONSE while the ops stay
  // committed, which is the same shape task 15's client already handles (a push whose result never
  // arrived is retried, and re-pushed ops are `duplicate` — 05 §5). Swallowing would be the
  // alternative and it is worse: a permanently undelivered notification with no signal anywhere.
  for (const conflict of surfacedOut) {
    await deps.onConflictSurfaced?.(conflict);
  }
  // The `device`-category alert (api/04-push §3): a device that tripped an anomaly this batch. Same
  // post-commit placement and reasons as the conflict hook. The default binding (deps.ts →
  // `sendDeviceAlert`) swallows every delivery failure internally (fanout.ts), so a broken push
  // never fails the sync response (api/04-push §6).
  for (const deviceId of anomalyDevicesOut) {
    await deps.onDeviceAnomaly?.({ tenantId: identity.tenantId, deviceId });
  }

  return result;
}
