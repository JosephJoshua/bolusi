// Work by someone who has since left the store, held for the owner (server oplog/steps/departed.ts):
// what reached the server after they were deactivated or moved away, made before they left. The
// owner's Perlu dicek lists it by person and device, and the owner takes it in or turns it down.
import { z } from 'zod';

import { zMsEpoch, zUuid } from './primitives.js';

/** One held change: what it was (its op type names it) and when it was made. */
export const zHeldChange = z.object({
  id: zUuid,
  type: z.string(),
  entityType: z.string(),
  entityId: zUuid,
  at: zMsEpoch,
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

/** Asked before deactivating someone: store devices with no live connection now (routes/users.ts). */
export const zUnsyncedDevicesResponse = z.object({
  devices: z.array(
    z.object({ deviceId: zUuid, name: z.string().nullable(), lastContactAt: zMsEpoch.nullable() }),
  ),
});
export type UnsyncedDevicesResponse = z.infer<typeof zUnsyncedDevicesResponse>;
