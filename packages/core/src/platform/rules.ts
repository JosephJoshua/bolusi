// The platform op rules (module/op-rules.ts): run by the device before saving and by the server
// before accepting a push.
import { AUTH_PERMISSION } from '../auth/operations.js';
import { defineRefusals, type OpRule } from '../module/op-rules.js';
import type { PlatformDatabase } from './schema.js';

type Rule = OpRule<PlatformDatabase>;

export const PLATFORM_REFUSALS = defineRefusals('platform', [
  'conflictNotFound',
  // Marking checked a flag on one's own change: someone else looks at it.
  'ownConflict',
  'notYourPreference',
  'notThisBusiness',
  // The server's apply step: an op's fold hit a unique key that is already taken.
  'idTaken',
  // An owner's or manager's decision on a shared device, without a PIN the server checked
  // (module/runtime.ts on the device, server oplog/steps/decision.ts).
  'decisionNeedsPin',
  // Above someone's limit for the day by what another device saved, unheard on the one that made
  // it: it stands, and an owner sees it (server oplog/steps/rules.ts).
  'dayLimitPassed',
] as const);
const { refuse } = PLATFORM_REFUSALS;

/** The refusal a discount or refund past the day's limit stands despite, and its conflict key. */
export const DAY_LIMIT_PASSED = 'platform.refusal.dayLimitPassed' as const;

/**
 * An acknowledgment needs the conflict, in the op's store (or tenant-wide). It does not need the
 * conflict to still be open: two owners acknowledging the same conflict offline is harmless (the
 * second folds as a no-op, conflicts.ts), so it is not worth a sync problem.
 *
 * Nobody marks checked a flag on their own change, or a flag would hide what it flags from the
 * owner it is for. The main owner may: nobody is above them to look instead.
 */
export const conflictAcknowledgedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const storeId = op.storeId;
  const row = await db
    .selectFrom('conflicts')
    .select(['id', 'authorsJson'])
    .where('id', '=', op.entityId)
    // A store's conflict, or a tenant-wide one (no store).
    .where((eb) =>
      storeId === null
        ? eb('storeId', 'is', null)
        : eb.or([eb('storeId', '=', storeId), eb('storeId', 'is', null)]),
    )
    .executeTakeFirst();
  if (row === undefined) {
    throw refuse('conflictNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityId: op.entityId },
    });
  }
  const authors = row.authorsJson === null ? [] : (JSON.parse(row.authorsJson) as string[]);
  if (
    authors.includes(op.userId) &&
    !(await ctx.holdsPermission(op.userId, AUTH_PERMISSION.tenantConfigure, { uses: false }))
  ) {
    throw refuse('ownConflict', {
      code: 'PERMISSION_DENIED',
      details: { entityId: op.entityId },
    });
  }
};

/**
 * A user sets only their own preferences, and marks only their own practice; the command cannot aim
 * elsewhere, a tampered app can.
 */
export const ownPreferenceRule: Rule = (op) =>
  op.entityId === op.userId
    ? Promise.resolve()
    : Promise.reject(
        refuse('notYourPreference', {
          code: 'PERMISSION_DENIED',
          details: { reason: 'restriction_violated', entityId: op.entityId },
        }),
      );

/** The words belong to the business the op is in: one row per tenant, keyed by it. */
export const searchWordsChangedRule: Rule = (op) =>
  op.entityId === op.tenantId
    ? Promise.resolve()
    : Promise.reject(
        refuse('notThisBusiness', {
          code: 'PERMISSION_DENIED',
          details: { reason: 'restriction_violated', entityId: op.entityId },
        }),
      );
