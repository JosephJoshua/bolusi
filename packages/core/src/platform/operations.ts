// The `platform` module's operation registry (04 §3; 01 §6 is the authoritative type list).
//
// ── NONE OF THE THREE DECLARES A `conflict` KEY, AND THAT IS THE POINT ────────────────────────
//
// 01 §8.1: "Ops without a `conflict` declaration never generate Conflict records." All three
// platform types omit it, so the detection engine never considers them — which is what stops the
// obvious recursion: a `platform.conflict_detected` op is itself an accepted op on an entity, and a
// detection rule that looked at it would manufacture conflicts about conflicts, forever, each one
// emitting another detection op. The absence below is load-bearing, not an oversight, and
// `conflicts-never-cascade` in the module suite is what keeps it that way.
//
// `platform.user_locale_changed` omits it for a different reason 01 §6 states outright: "No
// conflict declaration (canonical-order LWW)" — two devices setting a locale is not a collision a
// human should ever hear about; the later one simply wins.
import { SELECTABLE_LOCALES } from '@bolusi/schemas';
import { z } from 'zod';

import { AUTH_PERMISSION } from '../auth/operations.js';
import type { OperationDeclaration } from '../module/define-module.js';
import { PLATFORM_ENTITY, PLATFORM_OP, PLATFORM_PERMISSION } from './constants.js';
import { conflictAcknowledgedApplier, conflictDetectedApplier } from './projections/conflicts.js';
import {
  practiceMark,
  practiceMarkedApplier,
  practiceRestartedApplier,
} from './projections/practice-marks.js';
import { searchWordsChangedApplier } from './projections/search-words.js';
import { userLocaleChangedApplier } from './projections/user-prefs.js';
import { conflictAcknowledgedRule, ownPreferenceRule, searchWordsChangedRule } from './rules.js';
import { shopWordsSchema } from '../search/shop-words.js';
import type { PlatformDatabase } from './schema.js';

/** `platform.conflict_detected` v1, before it named who made the flagged changes. */
export const conflictDetectedPayloadV1 = z
  .object({
    entityType: z.string().min(1),
    entityId: z.string().min(1),
    conflictKey: z.string().min(1),
    // Static per the declaring op type (01 §8.3) — the server copies the declaration's value in.
    severity: z.enum(['minor', 'significant']),
    opAId: z.string().min(1),
    opBId: z.string().min(1),
  })
  .strict();

/**
 * `platform.conflict_detected` v2 (01 §6). `.strict()` per 04 §3. `authors` are who made the
 * changes it is about: none of them may mark it checked, but the main owner (rules.ts).
 */
export const conflictDetectedPayloadV2 = conflictDetectedPayloadV1
  .extend({ authors: z.array(z.string().min(1)).min(1).max(2) })
  .strict();

/**
 * What the photo of a store cost's nota says, beside the cost it was checked against (server
 * ai/cost-nota-check.ts): its total and its date, each null where the paper did not show it.
 */
export const conflictNotaFacts = z
  .object({
    totalRp: z.number().int().min(0).nullable(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  })
  .strict();

/** `platform.conflict_detected` v3: v2 and, for a nota check, what the nota says. */
export const conflictDetectedPayloadV3 = conflictDetectedPayloadV2
  .extend({ nota: conflictNotaFacts.nullable() })
  .strict();

/**
 * `platform.conflict_detected` payload (01 §6): v3 and, for a change flagged for reaching the server
 * late, when its device had last synced before that push (how long it may have been offline).
 * Null for every other conflict, and for a device that had never synced.
 */
export const conflictDetectedPayload = conflictDetectedPayloadV3
  .extend({ deviceSyncedAt: z.number().int().nonnegative().nullable() })
  .strict();

/** `platform.conflict_acknowledged` payload (01 §6): `note | null`. */
export const conflictAcknowledgedPayload = z
  .object({
    // Present-and-null, never absent (05 §3's absent-vs-null rule: the JCS preimage has no
    // optional keys). `.nullable()`, not `.optional()`.
    note: z.string().nullable(),
  })
  .strict();

/**
 * `platform.user_locale_changed` payload (07-i18n §1.1: `z.object({ locale }).strict()`).
 * `z.enum(SELECTABLE_LOCALES)` — the same list the in-app toggle offers (@bolusi/i18n), so the op can
 * never carry a locale no toggle offers (CLAUDE.md §2.8; task 77).
 */
export const userLocaleChangedPayload = z.object({ locale: z.enum(SELECTABLE_LOCALES) }).strict();

/** `platform.search_words_changed` payload: the owner's whole set of groups, as saved. */
export const searchWordsChangedPayload = z.object({ groups: shopWordsSchema }).strict();

/** `platform.practice_marked` payload. */
export const practiceMarkedPayload = z.object({ mark: practiceMark }).strict();

/** `platform.practice_restarted` payload: whose it is, is the entity. */
export const practiceRestartedPayload = z.object({}).strict();

/** The platform op declarations (04 §3), keyed by op type. */
export const platformOperations: Readonly<Record<string, OperationDeclaration<PlatformDatabase>>> =
  {
    [PLATFORM_OP.conflictDetected]: {
      schemaVersion: 4,
      payload: conflictDetectedPayload,
      payloadByVersion: {
        1: conflictDetectedPayloadV1,
        2: conflictDetectedPayloadV2,
        3: conflictDetectedPayloadV3,
      },
      // 01 §5.4 / I-7: "Conflict records are never deleted; `acknowledged` and `auto_resolved` are
      // terminal; an owner decision is expressed only as a new operation." There is no undo.
      reversal:
        'NOT reversible, by design (01 §5.4, I-7). A detection op records that two ops collided — a fact about history, which cannot become untrue. The owner responds with platform.conflict_acknowledged and, if the data needs correcting, an ordinary new op (the system never rewrites anything — FR-1131, 05 §1).',
      apply: conflictDetectedApplier,
      // Built by the server alone; the scope step refuses one from any other device.
      rule: null,
      permission: null,
      read: null,
      entityType: PLATFORM_ENTITY.conflict,
      // Store-scoped: the envelope carries the CONFLICTED entity's store, which routes the conflict
      // to the right devices via pull scope (01 §5.4). Left as the 'store' default rather than
      // declared, because the server builds this op directly (appendSystemOp) — it never travels
      // through ctx.op(), so a scope declaration here would be inert and therefore a decoy.
    },

    [PLATFORM_OP.conflictAcknowledged]: {
      anyStore: true,
      schemaVersion: 1,
      payload: conflictAcknowledgedPayload,
      reversal:
        'NOT reversible (01 §5.4, I-7: `acknowledged` is terminal). An acknowledgment is a decision record — that the owner saw this conflict and accepted the recorded outcome. Un-seeing it is not a thing; a changed mind is a new ordinary op correcting the data.',
      apply: conflictAcknowledgedApplier,
      rule: conflictAcknowledgedRule,
      permission: PLATFORM_PERMISSION.conflictAcknowledge,
      read: null,
      entityType: PLATFORM_ENTITY.conflict,
    },

    [PLATFORM_OP.userLocaleChanged]: {
      schemaVersion: 1,
      payload: userLocaleChangedPayload,
      reversal:
        'Reversed by a subsequent platform.user_locale_changed carrying the previous locale (07-i18n §1.1).',
      apply: userLocaleChangedApplier,
      rule: ownPreferenceRule,
      permission: PLATFORM_PERMISSION.setLocale,
      read: null,
      entityType: PLATFORM_ENTITY.userPref,
      // TENANT-scoped (01 §6): "the preference follows the user to every device". Without this the
      // runtime would stamp the emitting device's store and the preference would reach only that
      // store's devices — the one op type in v0 that is not store-scoped.
      scope: 'tenant',
    },

    [PLATFORM_OP.searchWordsChanged]: {
      schemaVersion: 1,
      payload: searchWordsChangedPayload,
      reversal: 'Reversed by saving the previous words again (another search_words_changed).',
      apply: searchWordsChangedApplier,
      rule: searchWordsChangedRule,
      permission: PLATFORM_PERMISSION.manageSearchWords,
      read: null,
      entityType: PLATFORM_ENTITY.searchWords,
      // Every store of the business searches with the same words.
      scope: 'tenant',
    },

    [PLATFORM_OP.practiceMarked]: {
      schemaVersion: 1,
      payload: practiceMarkedPayload,
      reversal:
        'NOT reversible: it records that a lesson was done once, which stays true. Nothing in the business depends on it.',
      apply: practiceMarkedApplier,
      rule: ownPreferenceRule,
      // Everyone may practise, as everyone may choose their own language.
      permission: PLATFORM_PERMISSION.setLocale,
      read: null,
      entityType: PLATFORM_ENTITY.practice,
      // It follows the person to every device.
      scope: 'tenant',
    },

    [PLATFORM_OP.practiceRestarted]: {
      schemaVersion: 1,
      payload: practiceRestartedPayload,
      reversal:
        'NOT reversible: the person does the lessons again. Nothing in the business depends on them.',
      apply: practiceRestartedApplier,
      // Whoever may change staff may do it for any of them: it is about learning, not about the store.
      rule: null,
      permission: AUTH_PERMISSION.userEdit,
      read: null,
      entityType: PLATFORM_ENTITY.practice,
      scope: 'tenant',
    },
  };
