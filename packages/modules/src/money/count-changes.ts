// "Berubah setelah dihitung": the counter's cash records the server got after a count of their
// drawer that they predate (server sync/money-conflicts.ts). Each moved what that count showed, so
// an owner looks at it and marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from './constants.js';
import { BUILT_IN_CATEGORY_LISTS, historyLine, type HistoryLine } from './kas.js';
import type { MoneyEntryRow } from './queries.js';
import type { MoneyModule } from './manifest.js';

/** The platform's conflicts, as a screen reads and acknowledges them. */
export type ConflictsPort = ModulePort<typeof platformModule>;

export interface CountChange {
  readonly conflictId: string;
  /** When the server got it, after the count it predates. */
  readonly detectedAt: number;
  readonly entry: MoneyEntryRow;
  readonly line: HistoryLine;
}

/** The most a screen lists at once; an owner who checks them as they come never nears it. */
const SHOWN_MAX = 50;

/**
 * The flagged records still to be checked, newest first, but for one about this person's own
 * change, which someone else checks. Null for someone who cannot check them: their Perlu dicek
 * leaves the section out.
 */
export async function readCountChanges(
  money: ModulePort<MoneyModule>,
  conflicts: ConflictsPort | undefined,
): Promise<readonly CountChange[] | null> {
  if (
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !money.hasPermission(MONEY_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: MONEY_CONFLICT_KEY.beforeCount,
      status: 'surfaced',
      limit: SHOWN_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const [entries, accounts, drawers, categories] = await Promise.all([
    money.query('moneyEntries', {
      from: 0,
      to: Number.MAX_SAFE_INTEGER,
      ids: flagged.map((row) => row.entityId),
      limit: SHOWN_MAX,
    }),
    money.query('paymentAccounts', { includeInactive: true }),
    money.query('drawers', { includeInactive: true }),
    money.query('moneyCategories', {}),
  ]);
  const lists = categories.rows[0] ?? BUILT_IN_CATEGORY_LISTS;
  const byId = new Map(entries.rows.map((entry) => [entry.id, entry]));
  return flagged.flatMap((row) => {
    const entry = byId.get(row.entityId);
    return entry === undefined
      ? []
      : [
          {
            conflictId: row.id,
            detectedAt: row.detectedAt,
            entry,
            line: historyLine(entry, accounts.rows, drawers.rows, lists),
          },
        ];
  });
}
