// Work by someone who has since left the store, held for the owner (server oplog/steps/departed.ts):
// what reached the server after they were deactivated or moved away, made before they left. The
// owner's Perlu dicek lists it by person and device, and the owner takes it in or turns it down.
import { z } from 'zod';

import { zMsEpoch, zUuid } from './primitives.js';

/**
 * The refusal reason a held op answers its device with: a copy key (`core.refusal.*`) the device
 * shows instead of "ask someone allowed to redo it", and the mark by which the device lists it as
 * waiting for the owner, apart from what was refused.
 */
export const HELD_FOR_OWNER_REASON = 'core.refusal.heldForOwner';

/** The refusal reason a held op takes on its device once the owner turns it down. */
export const DECLINED_BY_OWNER_REASON = 'core.refusal.declinedByOwner';

/**
 * Held work the owner has decided and that will not count: turned down, or taken in and refused by
 * a rule after all. Its device's own pull carries it, so the change shows there as refused like any
 * other, no longer as waiting for the owner.
 */
export const zHeldRefusal = z.strictObject({
  opId: zUuid,
  code: z.string().min(1).max(64),
  reason: z.string().min(1).max(512),
});
export type HeldRefusal = z.infer<typeof zHeldRefusal>;

/**
 * One held change: what it was (its op type names it), when it was made, and what the owner needs to
 * judge it: the servisan or record it is on, the part and how many, and the amount. Each is null
 * when the change has none; absent from an older server.
 */
export const zHeldChange = z.object({
  id: zUuid,
  type: z.string(),
  entityType: z.string(),
  entityId: zUuid,
  at: zMsEpoch,
  /** The servisan number or the record's own label ("K7Q-0031"). */
  subject: z.string().nullable().optional(),
  part: z.object({ name: z.string(), qty: z.number().int() }).nullable().optional(),
  /** Rupiah, as recorded. */
  amount: z.number().int().nullable().optional(),
  /** The op's own kind word where it has one, such as a cash move's `expense` or `float`. */
  kind: z.string().nullable().optional(),
});
export type HeldChange = z.infer<typeof zHeldChange>;

/**
 * A person's held changes from one device at one store (its own, or one they visited from it), in
 * the order they were made.
 */
export const zHeldWorkGroup = z.object({
  deviceId: zUuid,
  deviceName: z.string().nullable(),
  userId: zUuid,
  userName: z.string(),
  storeId: zUuid,
  /** When they left the store, ending the membership the changes were made in. */
  leftAt: zMsEpoch,
  /** They still work there: the owner changed their roles at `leftAt`, not let them go. */
  rolesChanged: z.boolean().optional(),
  /** They still work there with the same roles: the owner took rights from one of them at `leftAt`. */
  rightsChanged: z.boolean().optional(),
  changes: z.array(zHeldChange).min(1),
});
export type HeldWorkGroup = z.infer<typeof zHeldWorkGroup>;

export const zHeldWorkResponse = z.object({ groups: z.array(zHeldWorkGroup) });
export type HeldWorkResponse = z.infer<typeof zHeldWorkResponse>;

export const zHeldWorkDecision = z.strictObject({
  deviceId: zUuid,
  userId: zUuid,
  /** The group's store: a device's work at a store it visited is decided apart (`zHeldWorkGroup`). */
  storeId: zUuid,
  decision: z.enum(['accept', 'decline']),
});
export type HeldWorkDecision = z.infer<typeof zHeldWorkDecision>;

/** What came of a decision: the changes logged, and those a rule still refused, with why. */
export const zHeldWorkDecided = z.object({
  accepted: z.number().int().min(0),
  declined: z.number().int().min(0),
  refused: z.array(z.object({ id: zUuid, type: z.string(), reason: z.string() })),
});
export type HeldWorkDecided = z.infer<typeof zHeldWorkDecided>;

/** Asked before deactivating or moving someone: store devices with no live connection now (routes/users.ts). */
export const zUnsyncedDevicesResponse = z.object({
  devices: z.array(
    z.object({
      deviceId: zUuid,
      storeId: zUuid,
      name: z.string().nullable(),
      lastContactAt: zMsEpoch.nullable(),
    }),
  ),
  /** What they still hold at each of their stores that the asker may read; stores with none left out. */
  holds: z.array(
    z.object({
      storeId: zUuid,
      storeName: z.string(),
      servisan: z.number().int().min(0),
      kasbon: z.number().int(),
      /** Cash taken for the owner that is not confirmed; an older server does not say it. */
      handedCash: z.number().int().min(0).default(0),
    }),
  ),
});
