// Changes made in time by their phone's clock that reached the server after their deadline (server
// sync/sales-conflicts.ts, sync/repair-conflicts.ts): a sale return, a sale's warranty claim, a
// servisan's warranty claim. Each stands, judged by when it was made; the owner sees when it was
// made, its deadline, when it arrived and how long the phone had been offline before, and marks it
// checked. A phone set back to beat a deadline shows up as one that had just synced. Shared by
// Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ConflictRow,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { SALES_CONFLICT_KEY, SALES_DOCUMENT_KIND, SALES_PERMISSION } from '../sales/constants.js';
import { flaggedTickets } from './below-list-flags.js';
import { REPAIR_CONFLICT_KEY } from './constants.js';
import type { NamedRecordRef } from '../screen-kit/record-links.js';
import { warrantyUntil } from './intake-options.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { RepairRuntime } from './runtime.js';

export interface ArrivedLate {
  readonly conflictId: string;
  /** The return, the claim or the claim's servisan, which names its row. */
  readonly entityId: string;
  readonly kind: 'return' | 'saleClaim' | 'repairClaim';
  /** The sale's or the servisan's number. */
  readonly number: string;
  /** What was claimed on: the item, or the phone; null for a return. */
  readonly subject: string | null;
  /** When it was made, by the phone's clock. */
  readonly at: number;
  /** The deadline it was made by; null when it can no longer be read. */
  readonly deadline: number | null;
  /** When it reached the server, which flagged it then. */
  readonly arrivedAt: number;
  /** When its phone had last synced before; null when the server does not know. */
  readonly syncedAt: number | null;
  readonly by: string | null;
  /** What it is on: the sale, or the claim's servisan. */
  readonly record: NamedRecordRef;
}

function timing(conflict: ConflictRow): Pick<ArrivedLate, 'arrivedAt' | 'syncedAt'> {
  return { arrivedAt: conflict.detectedAt, syncedAt: conflict.deviceSyncedAt };
}

/** The sale returns and claims flagged, for whoever reads sales here. */
async function salesArrivedLate(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule>,
): Promise<readonly ArrivedLate[]> {
  const sales = rt.sales;
  if (sales === undefined || !sales.hasPermission(SALES_PERMISSION.read)) return [];
  const flagged = (
    await Promise.all(
      [SALES_CONFLICT_KEY.returnArrivedLate, SALES_CONFLICT_KEY.claimArrivedLate].map(
        async (conflictKey) =>
          (
            await conflicts.query('listConflicts', {
              conflictKey,
              status: 'surfaced',
              limit: CONFLICTS_PAGE_MAX,
            })
          ).rows,
      ),
    )
  )
    .flat()
    .filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const ids = (key: string) =>
    flagged.filter((row) => row.conflictKey === key).map((row) => row.entityId);
  const records = (
    await sales.query('arrivedLate', {
      returnIds: ids(SALES_CONFLICT_KEY.returnArrivedLate),
      claimIds: ids(SALES_CONFLICT_KEY.claimArrivedLate),
    })
  ).rows;
  const byId = new Map(records.map((row) => [row.id, row]));
  return flagged.flatMap((conflict) => {
    const record = byId.get(conflict.entityId);
    if (record === undefined) return [];
    return [
      {
        conflictId: conflict.id,
        entityId: record.id,
        kind: record.kind === 'return' ? 'return' : 'saleClaim',
        number: record.saleNumber,
        subject: record.itemName,
        at: record.at,
        deadline: record.deadline,
        by: record.byName,
        record: { kind: SALES_DOCUMENT_KIND, id: record.saleId, at: record.at },
        ...timing(conflict),
      },
    ];
  });
}

/** The servisan warranty claims flagged, for whoever checks servisan flags. */
async function repairArrivedLate(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule>,
): Promise<readonly ArrivedLate[] | null> {
  const flagged = await flaggedTickets(rt, conflicts, REPAIR_CONFLICT_KEY.claimArrivedLate);
  if (flagged === null) return null;
  return Promise.all(
    flagged.map(async ({ conflict, ticket }) => {
      const detail = (await rt.query('getTicket', { ticketId: ticket.id })).rows[0];
      const claimOf = detail?.claimOf ?? null;
      return {
        conflictId: conflict.id,
        entityId: ticket.id,
        kind: 'repairClaim' as const,
        number: ticket.ticketNumber,
        subject: `${ticket.deviceBrand} ${ticket.deviceModel}`.trim(),
        at: ticket.createdAt,
        deadline: claimOf === null ? null : warrantyUntil(claimOf.repairTypes, claimOf.returnedAt),
        by: detail?.createdByName ?? null,
        record: { kind: REPAIR_DOCUMENT_KIND, id: ticket.id },
        ...timing(conflict),
      };
    }),
  );
}

/**
 * Every change flagged for arriving after its deadline still to be checked, but for one this person
 * made, which someone else checks. Null for someone who checks none of them.
 */
export async function readArrivedLate(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly ArrivedLate[] | null> {
  if (
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge)
  ) {
    return null;
  }
  const [sales, repair] = await Promise.all([
    salesArrivedLate(rt, conflicts),
    repairArrivedLate(rt, conflicts),
  ]);
  return [...sales, ...(repair ?? [])];
}
