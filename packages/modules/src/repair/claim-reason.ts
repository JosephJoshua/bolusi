// Why a phone came back under warranty (product-scope.md, "Fewer repeat repairs"): picked by whoever
// finishes the claim, and put right by an owner or Manajer. It lives in the servisan's history, so
// undoing or redoing a finish needs nothing of its own. Read alike on the device and the server.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { InventoryDatabase } from '../inventory/schema.js';
import { REPAIR_OP } from './constants.js';
import type { RepairDatabase } from './schema.js';

/**
 * - `part`: the part fitted before failed.
 * - `work`: the part is good, the earlier work was not.
 * - `damage`: the customer damaged it anew.
 * - `none`: checked, and nothing is wrong.
 */
export const CLAIM_REASONS = ['part', 'work', 'damage', 'none'] as const;
export type ClaimReasonKind = (typeof CLAIM_REASONS)[number];

/** The reasons that count against the earlier repair: its part, its supplier, its technician. */
export const BLAMING_REASONS = ['part', 'work'] as const satisfies readonly ClaimReasonKind[];

export const zClaimReason = z
  .object({
    reason: z.enum(CLAIM_REASONS),
    /** Which part failed; null when it is not among the parts recorded on the earlier servisan. */
    part: z
      .object({ itemId: z.string().min(1), name: z.string().trim().min(1).max(200) })
      .strict()
      .nullable(),
  })
  .strict()
  .refine((value) => value.part === null || value.reason === 'part', {
    message: 'only a failed part names a part',
    path: ['part'],
  });
export type ClaimReason = z.infer<typeof zClaimReason>;

/** A history entry, as far as the reason needs it. */
interface ReasonEvent {
  readonly id: string;
  readonly kind: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

/**
 * Why the phone came back, from the claim's history oldest first: the last finish or correction that
 * was not taken back. Null while the claim is not finished, when it was cancelled, and for one
 * finished by an app from before reasons.
 */
export function claimReasonOf(outcome: string, events: readonly ReasonEvent[]): ClaimReason | null {
  if (outcome !== 'repaired') return null;
  const undone = new Set(
    events
      .filter((event) => event.kind === REPAIR_OP.changeReverted)
      .flatMap((event) => (event.detail['undoes'] as string[] | undefined) ?? []),
  );
  const last = events
    .filter(
      (event) =>
        (event.kind === REPAIR_OP.markedRepaired || event.kind === REPAIR_OP.claimReasonChanged) &&
        !undone.has(event.id),
    )
    .at(-1);
  const parsed = zClaimReason.safeParse(last?.detail['claimReason']);
  return parsed.success ? parsed.data : null;
}

/**
 * Whether a claim put anything into Rusak: the failed part, kept to claim from its supplier. Another
 * of the business's stores that did the repair keeps it in its own Rusak, under its own servisan.
 */
export async function claimPutIntoRusak(
  db: unknown,
  ref: { readonly tenantId: string; readonly ticketId: string },
): Promise<boolean> {
  const there = await (db as Kysely<RepairDatabase>)
    .selectFrom('repairStoreJobs')
    .select('takenTicketId')
    .where('tenantId', '=', ref.tenantId)
    .where('ticketId', '=', ref.ticketId)
    .execute();
  const move = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select('id')
    .where('tenantId', '=', ref.tenantId)
    .where('useId', 'in', [ref.ticketId, ...there.flatMap((job) => job.takenTicketId ?? [])])
    .where('kind', '=', 'put_back')
    .where('place', '=', 'rusak')
    .executeTakeFirst();
  return move !== undefined;
}
