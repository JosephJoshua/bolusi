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
  DAY_LIMIT_PASSED,
  CLOCK_AHEAD_MARGIN_MS,
  DomainError,
  refusalKeyOf,
  rolesHeld,
  roomOfAllowance,
  type CryptoPort,
  type RecordUse,
} from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { storeDayOf, storeDayStart, type LimitUse, type SignedOperation } from '@bolusi/schemas';

import { allowanceWithDirectory, evaluateWithDirectory } from '../../auth/permissions.js';
import { limitUsesOf, limitUsesReceivedSince } from '../../identity/limit-uses.js';
import { departuresOf, whereaboutsAt, type Departure } from '../../identity/departures.js';
import { paidElsewhere, paidElsewhereSince } from '../../identity/paid-elsewhere.js';
import { booksOpenFrom } from '../../reports/months.js';
import type { DeviceRecord, OpRegistry, Standing } from '../types.js';
import { isDecisionPermission } from './decision.js';
import { asTheyWere } from './departed.js';
import type { AuthorLookup } from './permission.js';
import { actingStoreOf, storeClosedAt, storeKindIn } from './scope.js';

/** `stands`: accepted, though a rule would refuse it, for this reason. */
export type RuleOutcome =
  | { readonly refused: string }
  | {
      readonly refused: null;
      readonly stands: Standing | null;
      /** It names a record that is not here but may still come, so it waits while it may. */
      readonly lacks: boolean;
      /** What it used of its author's day (identity/limit-uses.ts), noted once it is accepted. */
      readonly limitUses: readonly LimitUse[];
    };

/**
 * Of `entityIds`, those another device changed that `op`'s device had not heard of: changed by an op
 * that arrived after `knewUntil` ({@link knewWhenMade}).
 */
async function changedUnheard(
  db: TenantDb,
  op: SignedOperation,
  knewUntil: number | null,
  entityIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (knewUntil === null || entityIds.length === 0) return new Set();
  const rows = await unheardOps(db, op, knewUntil, entityIds)
    .select('entityId')
    .distinct()
    .execute();
  return new Set(rows.map((row) => row.entityId));
}

/** Whether the device's pull cursor is past every such change others made (`pulled`). */
async function pulledAll(
  db: TenantDb,
  op: SignedOperation,
  cursor: number,
  entityIds: readonly string[],
  types?: readonly string[],
): Promise<boolean> {
  if (cursor === 0) return false;
  const ahead = await db
    .selectFrom('operations')
    .select('id')
    .where('entityId', 'in', [...entityIds])
    .where('deviceId', '!=', op.deviceId)
    .where('serverSeq', '>', String(cursor))
    .$if(types !== undefined, (query) => query.where('type', 'in', [...types!]))
    .limit(1)
    .executeTakeFirst();
  return ahead === undefined;
}

/** When the first such change of these types was made, by its device's clock (`unheardFrom`). */
async function changedUnheardFrom(
  db: TenantDb,
  op: SignedOperation,
  knewUntil: number | null,
  types: readonly string[],
  entityIds: readonly string[],
): Promise<number | null> {
  if (knewUntil === null || entityIds.length === 0) return null;
  const row = await unheardOps(db, op, knewUntil, entityIds)
    .select((eb) => eb.fn.min('timestampMs').as('at'))
    .where('type', 'in', [...types])
    .executeTakeFirst();
  return row?.at == null ? null : Number(row.at);
}

function unheardOps(
  db: TenantDb,
  op: SignedOperation,
  knewUntil: number,
  entityIds: readonly string[],
) {
  return db
    .selectFrom('operations')
    .where('entityId', 'in', [...entityIds])
    .where('deviceId', '!=', op.deviceId)
    .where('receivedAt', '>', String(knewUntil));
}

/**
 * Up to when the pushing device knew what the server held: the arrival of the first op of its store
 * (or of every store) it had not pulled yet, less a moment; the server's clock when it had pulled
 * everything. Its last push says nothing of this: a busy counter pushes each sale at once but pulls
 * only now and then. A device whose pull was never recorded is judged by its last push, as before.
 */
export async function deviceKnewUntil(
  db: TenantDb,
  device: Pick<DeviceRecord, 'id' | 'storeId' | 'lastSyncAt' | 'lastPullCursor'>,
  now: number,
): Promise<number | null> {
  if (device.lastSyncAt === null) return null;
  if (device.lastPullCursor === 0) return device.lastSyncAt;
  const first = await db
    .selectFrom('operations')
    .select('receivedAt')
    .where('serverSeq', '>', String(device.lastPullCursor))
    .where('deviceId', '!=', device.id)
    .where((eb) =>
      eb.or([
        eb('storeId', 'is', null),
        ...(device.storeId === null
          ? []
          : [eb('storeId', '=', device.storeId), eb('otherStoreId', '=', device.storeId)]),
      ]),
    )
    .orderBy('serverSeq')
    .limit(1)
    .executeTakeFirst();
  return first === undefined ? now : Number(first.receivedAt) - 1;
}

/**
 * Up to when the device knew the server's records when it made `op`: `knewUntil`, or the op's own
 * stamp when that is older (made, then pulled, then pushed). The stamp is the device's word, so it
 * counts from no earlier than what the device recorded before it: an old stamp on a new change
 * cannot make the device miss what it had heard of. A clock may have run up to
 * `CLOCK_AHEAD_MARGIN_MS` fast and been set right in between.
 */
async function knewWhenMade(
  db: TenantDb,
  op: SignedOperation,
  storeId: string | null,
  knewUntil: number | null,
): Promise<number | null> {
  if (knewUntil === null || knewUntil <= op.timestamp) return knewUntil;
  return Math.min(knewUntil, await notMadeBefore(db, op, storeId));
}

/**
 * The op's own stamp, or later when its device had already recorded something later: a clock set
 * back cannot put a change in a day that is over.
 */
async function notMadeBefore(
  db: TenantDb,
  op: SignedOperation,
  storeId: string | null,
): Promise<number> {
  let newest = db
    .selectFrom('operations')
    .select('timestampMs')
    .where('tenantId', '=', op.tenantId)
    .where('deviceId', '=', op.deviceId)
    .where('seq', '<', String(op.seq))
    .where('timestampMs', '>', String(op.timestamp + CLOCK_AHEAD_MARGIN_MS));
  if (storeId !== null) newest = newest.where('storeId', '=', storeId);
  const before = await newest.orderBy('timestampMs', 'desc').limit(1).executeTakeFirst();
  return before === undefined ? op.timestamp : Number(before.timestampMs) - CLOCK_AHEAD_MARGIN_MS;
}

/**
 * How `userId` stopped working at `storeId`, when `op`'s device had not read a list of staff without
 * them when it made the op ({@link knewWhenMade} guards its stamp). Null while they work there.
 */
async function leftUnheard(
  db: TenantDb,
  op: SignedOperation,
  storeId: string,
  directoryHeardAt: number,
  userId: string,
): Promise<Departure | null> {
  const last = (await departuresOf(db, userId, storeId)).at(-1);
  if (last === undefined || last.returnedAt !== null) return null;
  const knew = await knewWhenMade(db, op, storeId, directoryHeardAt);
  return knew !== null && last.leftAt > knew ? last : null;
}

export async function checkRules(
  db: TenantDb,
  op: SignedOperation,
  device: Pick<DeviceRecord, 'storeId'> & {
    /** What the device knew up to when it pushed ({@link deviceKnewUntil}); null: never synced. */
    readonly knewUntil?: number | null;
    readonly lastPullCursor?: number;
    readonly lastPullAt?: number | null;
    /** Absent for the server's own ops, which hand nothing to anyone. */
    readonly directoryHeardAt?: number;
  },
  registry: OpRegistry,
  lookup: AuthorLookup,
  crypto: CryptoPort,
  receivedAt: number,
  /** Told when the rule finds the author holds a `decision` permission it asks about (decision.ts). */
  onDecision: () => void = () => undefined,
  /** The ops of a type refused earlier in this push (core `OpRuleContext.refusedBefore`). */
  refusedBefore: (type: string) => Promise<readonly SignedOperation[]> = () => Promise.resolve([]),
): Promise<RuleOutcome> {
  const used = (userId: string, permissionId: string | null, held: boolean): boolean => {
    if (held && userId === op.userId && isDecisionPermission(permissionId)) onDecision();
    return held;
  };
  // The store the op is judged in: the device's, or the one a store visit writes into.
  const storeId = actingStoreOf(op, device);
  const knewUntil = await knewWhenMade(db, op, storeId, device.knewUntil ?? null);
  let stands: Standing | null = null;
  let lacks = false;
  const limitUses: LimitUse[] = [];
  try {
    await registry.checkRule(op, {
      db,
      // The server's clock, for a rule that must not take the author's clock on trust.
      receivedAt,
      // Up to when the device knew what the server held when it made the op.
      deviceSyncedAt: knewUntil,
      unheard: (entityIds) => changedUnheard(db, op, knewUntil, entityIds),
      pulled: (entityIds, types) => pulledAll(db, op, device.lastPullCursor ?? 0, entityIds, types),
      unheardFrom: (types, entityIds) => changedUnheardFrom(db, op, knewUntil, types, entityIds),
      refusedBefore,
      // One op carries one flag: its rule asks the gravest first.
      stands: (refusal) => {
        if (stands?.lacks !== false) stands = { refusal, lacks: false };
      },
      standsWithout: (refusal) => {
        stands ??= { refusal, lacks: true };
        lacks = true;
      },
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
      heldUntilLeaving: async (userId, permissionId) => {
        const heardAt = device.directoryHeardAt;
        if (storeId === null || heardAt === undefined) return false;
        const departure = await leftUnheard(db, op, storeId, heardAt, userId);
        if (departure === null) return false;
        const then = asTheyWere(db, op.tenantId, lookup, departure);
        return evaluateWithDirectory(await then.directory(userId), {
          userId,
          tenantId: op.tenantId,
          storeId,
          permissionId,
        }).allowed;
      },
      whereabouts: async (userId) =>
        storeId === null ? {} : ((await whereaboutsAt(db, storeId, [userId])).get(userId) ?? {}),
      paidElsewhere: async (userId) =>
        storeId === null
          ? null
          : ((await paidElsewhere(db, storeId, [userId], receivedAt))[userId] ?? null),
      paidElsewhereUnheard: async (userId) => {
        if (storeId === null || device.directoryHeardAt === undefined) return false;
        const knew = await knewWhenMade(db, op, storeId, device.directoryHeardAt);
        return knew !== null && (await paidElsewhereSince(db, storeId, userId, knew));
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
      storeClosed: async (storeId, at) => ((await storeClosedAt(db, storeId)) ?? Infinity) <= at,
      monthOpen: async (month) => month >= (await booksOpenFrom(db)),
      // The limit a limited role has at this store by the server's current directory: an owner who
      // lowered it since the device acted is the one who counts.
      withinLimit: async (userId, permissionId, amount, check) => {
        if (storeId === null || !(await lookup.stores(userId)).includes(storeId)) {
          return false;
        }
        const allowance = allowanceWithDirectory(await lookup.directory(userId), {
          userId,
          tenantId: op.tenantId,
          storeId,
          permissionId,
        });
        if ('uses' in check) return allowanceCovers(allowance, amount);
        const { record } = check;
        const limited = allowance.allowed ? allowance.limit : null;
        if (limited === null || record === null || amount <= 0 || limited.use === 'ownersOnly') {
          return used(userId, permissionId, allowanceCovers(allowance, amount));
        }
        const day = storeDayOf(await notMadeBefore(db, op, storeId));
        const today = await limitUsesOf(db, storeId, userId, day);
        const roomWith = (uses: readonly RecordUse[]) =>
          roomOfAllowance(allowance, uses, record)?.amount ?? 0;
        if (amount > roomWith(today)) {
          // What another device saved meanwhile took the rest of the day. The discount is given and
          // the money gone, so it stands, and an owner looks at it.
          const heard = today.filter(
            (one) =>
              one.deviceId === op.deviceId || (knewUntil !== null && one.receivedAt <= knewUntil),
          );
          if (amount > roomWith(heard)) return false;
          stands ??= { refusal: DAY_LIMIT_PASSED, lacks: false };
        }
        // The device had pulled on a later day, and sends its changes before it pulls: its clock was
        // set back, to spend what an earlier day had left. All that came in since is one day's.
        const pulledDay = device.lastPullAt == null ? day : storeDayOf(device.lastPullAt);
        if (pulledDay > day) {
          const since = storeDayStart(pulledDay);
          const late = await limitUsesReceivedSince(db, storeId, userId, since);
          if (amount > roomWith(late)) stands ??= { refusal: DAY_LIMIT_PASSED, lacks: false };
        }
        limitUses.push({
          opId: op.id,
          storeId,
          userId,
          day,
          record,
          use: limited.use,
          amount: Math.max(amount, check.takenOff ?? 0),
        });
        return used(userId, permissionId, true);
      },
    });
    return { refused: null, stands, lacks, limitUses };
  } catch (error) {
    if (error instanceof DomainError) return { refused: refusalKeyOf(error) ?? error.message };
    throw error;
  }
}
