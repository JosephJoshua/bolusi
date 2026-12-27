// The money records the server flagged for an owner, shared by Perlu dicek on the phone and the PC:
// cash records it got after a count of their drawer that they predate (server
// sync/money-conflicts.ts), each of which moved what that count showed, and store costs whose nota
// does not back them (server ai/cost-nota-check.ts). An owner looks at each and marks it checked.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from './constants.js';
import {
  BUILT_IN_CATEGORY_LISTS,
  accountLabel,
  historyLine,
  voidAbilities,
  voidable,
  type HistoryLine,
} from './kas.js';
import type { MoneyEntryRow } from './queries.js';
import type { MoneyModule } from './manifest.js';
import type { RecurringTwice } from './recurring.js';

/** The platform's conflicts, as a screen reads and acknowledges them. */
export type ConflictsPort = ModulePort<typeof platformModule>;

export interface CountChange {
  readonly conflictId: string;
  /** When the server got it, after the count it predates. */
  readonly detectedAt: number;
  readonly entry: MoneyEntryRow;
  readonly line: HistoryLine;
  /** The account or drawer it went through that is turned off now, and whether money came into it. */
  readonly closed: { readonly name: string; readonly into: boolean } | null;
  /** What the cost's nota says, for a cost flagged against its nota; null otherwise. */
  readonly nota: { readonly totalRp: number | null; readonly date: string | null } | null;
  /** This person may cancel the record in Kas, or ask an owner to. */
  readonly cancellable: boolean;
}

/** The kinds of money record the server flags, by the conflict that flags them. */
export type FlaggedMoneyKey = (typeof MONEY_CONFLICT_KEY)[keyof typeof MONEY_CONFLICT_KEY];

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
  conflictKey: FlaggedMoneyKey = MONEY_CONFLICT_KEY.beforeCount,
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
      conflictKey,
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
  const off = new Set([
    ...accounts.rows.filter((row) => !row.active).map((row) => `account:${row.id}`),
    ...drawers.rows.filter((row) => !row.active).map((row) => row.ref),
  ]);
  const abilities = voidAbilities(
    (permission) => money.hasPermission(permission),
    (permission) => money.limitOf(permission),
  );
  return flagged.flatMap((row) => {
    const entry = byId.get(row.entityId);
    if (entry === undefined) return [];
    const line = historyLine(entry, accounts.rows, drawers.rows, lists);
    const ref = [entry.account, entry.drawer].find((one) => one !== null && off.has(one)) ?? null;
    // A deposit leaves its drawer and comes into its account.
    const deposited = entry.kind === 'cash_moved' && ref === entry.account;
    return [
      {
        conflictId: row.id,
        detectedAt: row.detectedAt,
        entry,
        line,
        closed:
          ref === null
            ? null
            : {
                name: accountLabel(ref, accounts.rows, drawers.rows),
                into: deposited || (line.signed ?? -1) > 0,
              },
        nota: row.nota,
        cancellable: voidable(entry, abilities),
      },
    ];
  });
}

/** A payment or refund another device had also recorded: both, to look at together. */
export interface PaidTwiceChange {
  readonly change: CountChange;
  /** The other records it may repeat, latest first; never empty. */
  readonly others: readonly MoneyEntryRow[];
}

/**
 * The payments, or the refunds, that may be recorded twice still to be checked, as
 * `readCountChanges` reads them. One whose double was cancelled leaves by itself: there is nothing left to look at.
 */
export async function readPaidTwice(
  money: ModulePort<MoneyModule>,
  conflicts: ConflictsPort | undefined,
  key: 'paidTwice' | 'refundedTwice' = 'paidTwice',
): Promise<readonly PaidTwiceChange[] | null> {
  const changes = await readCountChanges(money, conflicts, MONEY_CONFLICT_KEY[key]);
  if (changes === null || changes.length === 0) return changes === null ? null : [];
  const twice = (await money.query('paidTwice', { entryIds: changes.map(({ entry }) => entry.id) }))
    .rows;
  if (twice.length === 0) return [];
  const others = (
    await money.query('moneyEntries', {
      from: 0,
      to: Number.MAX_SAFE_INTEGER,
      ids: [...new Set(twice.flatMap((row) => row.others))].slice(0, SHOWN_MAX),
      limit: SHOWN_MAX,
    })
  ).rows;
  return changes.flatMap((change) => {
    const ids = twice.find(({ entryId }) => entryId === change.entry.id)?.others ?? [];
    const found = others.filter((entry) => ids.includes(entry.id));
    return found.length === 0 ? [] : [{ change, others: found }];
  });
}

/** The counts still showing less than the unsettled difference before them, as `readCountChanges` reads them. */
export async function readCountsShrunk(
  money: ModulePort<MoneyModule>,
  conflicts: ConflictsPort | undefined,
): Promise<readonly CountChange[] | null> {
  const changes = await readCountChanges(money, conflicts, MONEY_CONFLICT_KEY.countRedone);
  if (changes === null || changes.length === 0) return changes;
  const shrunk = await money.query('countsShrunk', {
    countIds: changes.map(({ entry }) => entry.id),
  });
  return changes.filter(({ entry }) => shrunk.rows.includes(entry.id));
}

/** A monthly cost recorded for a month that was already done: what it paid, and what had done it. */
export interface RecurringTwiceChange {
  readonly change: CountChange;
  /** "Sewa ruko". */
  readonly name: string;
  /** `2026-12`. */
  readonly month: string;
  /** The first other cost that still stands for that month; null when none does any more. */
  readonly other: MoneyEntryRow | null;
  readonly skipped: RecurringTwice['skipped'];
}

/** The monthly costs recorded twice still to be checked, as `readCountChanges` reads them. */
export async function readRecurringTwice(
  money: ModulePort<MoneyModule>,
  conflicts: ConflictsPort | undefined,
): Promise<readonly RecurringTwiceChange[] | null> {
  const changes = await readCountChanges(money, conflicts, MONEY_CONFLICT_KEY.recurringTwice);
  if (changes === null || changes.length === 0) return changes === null ? null : [];
  const months = (
    await money.query('recurringTwice', { entryIds: changes.map(({ entry }) => entry.id) })
  ).rows;
  const firsts = months.flatMap(({ others }) => others.slice(0, 1));
  const others =
    firsts.length === 0
      ? []
      : (
          await money.query('moneyEntries', {
            from: 0,
            to: Number.MAX_SAFE_INTEGER,
            ids: firsts,
            limit: SHOWN_MAX,
          })
        ).rows;
  return changes.flatMap((change) => {
    const paid = months.find(({ entryId }) => entryId === change.entry.id);
    if (paid === undefined) return [];
    return [
      {
        change,
        name: paid.name,
        month: paid.month,
        other: others.find((entry) => entry.id === paid.others[0]) ?? null,
        skipped: paid.skipped,
      },
    ];
  });
}
