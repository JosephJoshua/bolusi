// "Riwayat perubahan" (owner decision 2026-12-16): who changed what and when, read live from the
// server's signed log for the stores the owner may audit (`auth.audit_view`). Nothing of it is kept
// on a device.
import { z } from 'zod';

import { zLocation } from './envelope.js';
import { zMsEpoch, zUuid } from './primitives.js';

/**
 * What a line is: a change the server took in (`work`), one it refused (`refused`), a change to
 * people, roles, devices, limits or the business's settings (`admin`), or a sign-in, switch,
 * lockout or blocked attempt (`access`).
 */
export const AUDIT_KINDS = ['work', 'refused', 'admin', 'access'] as const;
export const zAuditKind = z.enum(AUDIT_KINDS);
export type AuditKind = z.infer<typeof zAuditKind>;

/** The kinds a list shows when the owner picks none: everything but sign-ins and attempts. */
export const AUDIT_DEFAULT_KINDS: readonly AuditKind[] = ['work', 'refused', 'admin'];

export const AUDIT_PAGE_MAX = 100;

/** A comma-separated list of `item`s in a query string, each once. */
function zList<T extends z.ZodType<string>>(item: T, max: number) {
  return z
    .string()
    .max(max * 40)
    .transform((value, ctx) => {
      const parsed = z
        .array(item)
        .min(1)
        .max(max)
        .safeParse(value.split(',').filter((part) => part !== ''));
      if (!parsed.success) {
        ctx.addIssue({ code: 'custom', message: 'bad list' });
        return z.NEVER;
      }
      return [...new Set(parsed.data)] as z.output<T>[];
    });
}

const zArea = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/)
  .max(32);

/** `GET /v1/audit` query: every filter optional; `before` is the last page's `next`. */
export const zAuditQuery = z.strictObject({
  /** Comma-separated store ids. */
  storeIds: zList(zUuid, 50).optional(),
  /** Who did it: comma-separated user ids. */
  userIds: zList(zUuid, 50).optional(),
  /** One record: changes to it, and money taken or given back for it. */
  entityId: zUuid.optional(),
  /** Parts of the app: the op type's module (`repair`, `inventory`, `money`, ...), comma-separated. */
  areas: zList(zArea, 20).optional(),
  /** Comma-separated kinds; absent means {@link AUDIT_DEFAULT_KINDS}. */
  kinds: zList(zAuditKind, AUDIT_KINDS.length).optional(),
  /** Made at or after (ms epoch). */
  from: z.coerce.number().int().min(0).optional(),
  /** Made before (ms epoch). */
  to: z.coerce.number().int().min(0).optional(),
  before: z
    .string()
    .regex(/^\d+:[0-9a-f-]{36}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).optional(),
});
/** What a client asks: lists as arrays (the transport joins them). */
export interface AuditQuery {
  readonly storeIds?: readonly string[] | undefined;
  readonly userIds?: readonly string[] | undefined;
  readonly entityId?: string | undefined;
  readonly areas?: readonly string[] | undefined;
  readonly kinds?: readonly AuditKind[] | undefined;
  readonly from?: number | undefined;
  readonly to?: number | undefined;
  readonly before?: string | undefined;
  readonly limit?: number | undefined;
}

/** A value shown before or after a change: plain, never an object. */
export const zAuditValue = z.union([z.string(), z.number().int(), z.boolean(), z.null()]);
export type AuditValue = z.infer<typeof zAuditValue>;

/** One field a change set, with what it held before. `field` names a copy key's last part. */
export const zAuditChange = z.object({
  field: z.string(),
  /** Which one of several the value is for (a price category's name); null for a single value. */
  of: z.string().nullable(),
  before: zAuditValue,
  after: zAuditValue,
});
export type AuditChange = z.infer<typeof zAuditChange>;

export const zAuditEntry = z.object({
  /** The op id, or the admin record's id. */
  id: zUuid,
  kind: zAuditKind,
  /** The op type (`repair.ticket_cancelled`), or the admin action (`user.updated`). */
  type: z.string(),
  /** The part of the app: the op type's module, or `auth` for admin and access lines. */
  area: z.string(),
  /** When it was made: the device's clock for a change, the server's for an admin change. */
  at: zMsEpoch,
  /** When the server got it; null when made on the server. */
  receivedAt: zMsEpoch.nullable(),
  /** It reached the server long after it was made: made offline, or held back. */
  late: z.boolean(),
  /** The device's clock was off when it was sent, so `at` may not be true. */
  clockOff: z.boolean(),
  storeId: zUuid.nullable(),
  storeName: z.string().nullable(),
  userId: zUuid.nullable(),
  userName: z.string().nullable(),
  deviceId: zUuid.nullable(),
  deviceName: z.string().nullable(),
  entityType: z.string(),
  entityId: zUuid.nullable(),
  /** The record in words: the servisan number, the item, the person or the role. */
  subject: z.string().nullable(),
  /** Rupiah, as recorded. */
  amount: z.number().int().nullable(),
  /** Which of its type's kinds it is, where the title says so: kasbon paid back or forgiven. */
  variant: z.string().nullable().default(null),
  part: z.object({ name: z.string(), qty: z.number().int() }).nullable(),
  /** The reason or note the person wrote. */
  note: z.string().nullable(),
  changes: z.array(zAuditChange),
  /** Why the server refused it. */
  refusal: z.object({ code: z.string(), reason: z.string() }).nullable(),
  location: zLocation.nullable(),
  /** Drafted by Tanya AI and confirmed by the person. */
  byAssistant: z.boolean(),
});
export type AuditEntry = z.infer<typeof zAuditEntry>;

const zNamed = z.object({ id: zUuid, name: z.string() });

export const zAuditPage = z.object({
  entries: z.array(zAuditEntry),
  /** The stores this person may read the log of, for the filter. */
  stores: z.array(zNamed),
  /** Everyone who works at those stores, for the filter, leavers too. */
  people: z.array(zNamed),
  /** Pass as `before` for the next page; null on the last. */
  next: z.string().nullable(),
});
export type AuditPage = z.infer<typeof zAuditPage>;

/** A change that reached the server this long after it was made counts as late. */
export const AUDIT_LATE_MS = 10 * 60_000;
