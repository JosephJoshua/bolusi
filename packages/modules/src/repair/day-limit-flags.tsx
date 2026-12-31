// Discounts, refunds and Bayar nanti that took someone past their limit for the day (server
// oplog/steps/rules.ts): given without having heard what another device had given, or by a device
// whose clock was set back. The money is gone, so they stand; an owner looks at the servisan or
// sale. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  DAY_LIMIT_PASSED,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { SALES_DOCUMENT_KIND } from '../sales/constants.js';
import type { NamedRecordRef } from '../screen-kit/record-links.js';
import { DAY_LIMIT_NEEDS } from './flag-checks.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { LimitUseRow } from './queries.js';
import type { RepairRuntime } from './runtime.js';

export interface DayLimitPassed {
  /** Every flag on this record by this person: a discount, then its refund. */
  readonly conflictIds: readonly [string, ...string[]];
  /** The servisan or sale; null for money on neither (a deposit). */
  readonly record: NamedRecordRef | null;
  /** What names its row: the record's id, or the change's own while the server has not said it. */
  readonly entityId: string;
  /** The servisan's or sale's number. */
  readonly number: string | null;
  readonly customerName: string | null;
  /** Whose limit it was; null when this device does not know them. */
  readonly byName: string | null;
  /** What was taken off, given back or let go unpaid on it, each kind once, the most of it. */
  readonly uses: readonly Pick<LimitUseRow, 'use' | 'amount'>[];
  /** The store day it counted in; null while the server has not said it. */
  readonly day: string | null;
  readonly arrivedAt: number;
}

/**
 * Every one still to be checked, one per servisan or sale and person, but for this person's own,
 * which someone else checks. Null for someone who checks none of them.
 */
export async function readDayLimitPassed(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly DayLimitPassed[] | null> {
  const { sales } = rt;
  if (
    conflicts === undefined ||
    sales === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !DAY_LIMIT_NEEDS.every((permission) => rt.hasPermission(permission))
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: DAY_LIMIT_PASSED,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];

  const [people, used] = await Promise.all([
    rt.query('peopleNames', { userIds: [...new Set(flagged.flatMap((row) => row.authors))] }),
    rt.query('limitUsesOf', { opIds: flagged.map((row) => row.opAId) }),
  ]);
  const names = new Map(people.rows.map(({ userId, name }) => [userId, name]));
  /** The servisan or sale with this id: a change's own record may be its payment or its request. */
  const named = async (
    id: string,
  ): Promise<Pick<DayLimitPassed, 'record' | 'number' | 'customerName'>> => {
    const ticket = (await rt.query('getTicket', { ticketId: id })).rows[0];
    if (ticket !== undefined) {
      return {
        record: { kind: REPAIR_DOCUMENT_KIND, id },
        number: ticket.ticketNumber,
        customerName: ticket.customerName,
      };
    }
    const sale = (await sales.query('sale', { saleId: id })).rows[0];
    return sale === undefined
      ? { record: null, number: null, customerName: null }
      : {
          // A sale opens by the day it was made.
          record: { kind: SALES_DOCUMENT_KIND, id, at: sale.soldAt },
          number: sale.saleNumber,
          customerName: sale.customerName,
        };
  };

  const byRecord = new Map<string, DayLimitPassed>();
  for (const { id, opAId, entityId, authors, detectedAt } of flagged) {
    const uses = used.rows.filter((row) => row.opId === opAId);
    const recordId = uses[0]?.record ?? entityId;
    const author = authors[0] ?? null;
    const key = `${author ?? ''}:${recordId}`;
    const earlier = byRecord.get(key);
    byRecord.set(key, {
      ...(earlier ?? {
        ...(await named(recordId)),
        entityId: recordId,
        byName: author === null ? null : (names.get(author) ?? null),
        day: uses[0]?.day ?? null,
        arrivedAt: detectedAt,
      }),
      conflictIds: earlier === undefined ? [id] : [...earlier.conflictIds, id],
      uses: mostOfEach([...(earlier?.uses ?? []), ...uses]),
    });
  }
  return [...byRecord.values()];
}

/** An amount counts everything on its record so far, so the most of a kind has the others in it. */
function mostOfEach(uses: DayLimitPassed['uses']): DayLimitPassed['uses'] {
  const most = new Map<LimitUseRow['use'], number>();
  for (const { use, amount } of uses) most.set(use, Math.max(most.get(use) ?? 0, amount));
  return [...most].map(([use, amount]) => ({ use, amount }));
}
