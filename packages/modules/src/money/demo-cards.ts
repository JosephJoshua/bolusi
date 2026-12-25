/**
 * The card machines of the made-up store (demo.ts): what their settlements cover and what the counter
 * and an owner read of them, over its ledger. The windows are the real module's own.
 */
import {
  lockedSettlements,
  settlementWindows,
  type CardTotals,
  type CardWindow,
  type MatchedAs,
} from './card-windows.js';
import type { CardMachineRow, CardSettlementRow } from './card-settlements.js';
import { paymentAccountRef } from './constants.js';
import type { DemoEntry } from './demo-rules.js';
import type { MoneyEntryRow, PaymentAccountRow } from './queries.js';

const settlements = (entries: readonly DemoEntry[], account?: string) =>
  settlementWindows(
    entries.filter(
      (e) =>
        e.kind === 'card_settled' &&
        e.voidedBy === null &&
        (account === undefined || e.account === account),
    ),
  );

/** What a machine took since its last settlement. */
function openWindow(entries: readonly DemoEntry[], account: string): CardWindow {
  return {
    account,
    after: settlements(entries, account).at(-1)?.row.createdAt ?? null,
    upTo: null,
  };
}

function covered(entries: readonly DemoEntry[], window: CardWindow): DemoEntry[] {
  return entries
    .filter(
      (e) =>
        (e.kind === 'payment_received' || e.kind === 'refund_paid') &&
        e.account === window.account &&
        e.voidedBy === null &&
        e.provider === null &&
        (window.after === null || e.createdAt > window.after) &&
        (window.upTo === null || e.createdAt <= window.upTo),
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

function totals(entries: readonly DemoEntry[], window: CardWindow): CardTotals {
  const counted = covered(entries, window).filter((e) => e.checkedOutcome !== 'missing');
  return {
    expected: counted.reduce(
      (sum, e) => sum + (e.kind === 'refund_paid' ? -e.amount : e.amount),
      0,
    ),
    payments: counted.filter((e) => e.kind === 'payment_received').length,
    since: counted[0]?.createdAt ?? null,
  };
}

/** The entries a settlement covers; null for no settlement of that id standing. */
export function demoSettlementCovers(
  entries: readonly DemoEntry[],
  settlementId: string,
): DemoEntry[] | null {
  const found = settlements(entries).find(({ row }) => row.id === settlementId);
  return found === undefined ? null : covered(entries, found.window);
}

/** What a payment was matched as, as `matchedAs` reads it. */
export function demoMatchedAs(entries: readonly DemoEntry[], entry: DemoEntry): MatchedAs | null {
  if (entry.provider !== null || entry.checkedOutcome === 'missing') return null;
  const covering = settlements(entries, entry.account ?? '').find(
    ({ row }) => row.createdAt >= entry.createdAt,
  );
  if (covering?.row.checkedOutcome === 'matched') return 'settlement';
  return entry.checkedOutcome === 'matched' ? 'statement' : null;
}

/** The settlements the next one, matched, keeps from being cancelled. */
export function demoLockedSettlements(entries: readonly DemoEntry[]): ReadonlySet<string> {
  return lockedSettlements(settlements(entries).map(({ row }) => row));
}

export function demoCardMachines(
  entries: readonly DemoEntry[],
  machines: readonly PaymentAccountRow[],
  reader: string,
): CardMachineRow[] {
  return machines.flatMap((machine) => {
    const account = paymentAccountRef(machine.id);
    const waiting = totals(entries, openWindow(entries, account)).payments;
    const last = settlements(entries, account).at(-1);
    const fixable = last?.row.checkedOutcome === null && last.row.createdBy === reader;
    if (!machine.active && waiting === 0 && !fixable) return [];
    return [
      {
        account,
        name: machine.name,
        waiting,
        last:
          last === undefined
            ? null
            : {
                entryId: last.row.id,
                amount: last.row.amount,
                settledAt: last.row.createdAt,
                agrees: last.row.amount === totals(entries, last.window).expected,
                receipt: last.row.receipt,
                fixable,
              },
      },
    ];
  });
}

export function demoCardSettlements(
  entries: readonly DemoEntry[],
  machines: readonly PaymentAccountRow[],
  matchedSince: number | null,
  rowOf: (entry: DemoEntry) => MoneyEntryRow,
): CardSettlementRow[] {
  const nameOf = (account: string) =>
    machines.find((machine) => paymentAccountRef(machine.id) === account)?.name ?? '';
  return [
    ...settlements(entries)
      .filter(
        ({ row }) =>
          row.checkedOutcome !== 'matched' ||
          (matchedSince !== null && (row.checkedAt ?? 0) >= matchedSince),
      )
      .map(({ row, window }) => {
        const sum = totals(entries, window);
        return {
          account: window.account,
          name: nameOf(window.account),
          entry: rowOf(row),
          totals: sum,
          difference: row.amount - sum.expected,
        };
      }),
    ...machines.flatMap((machine) => {
      const account = paymentAccountRef(machine.id);
      const sum = totals(entries, openWindow(entries, account));
      return sum.since === null
        ? []
        : [{ account, name: machine.name, entry: null, totals: sum, difference: null }];
    }),
  ];
}

export function demoCardPayments(
  entries: readonly DemoEntry[],
  account: string,
  settlementId: string | null,
): DemoEntry[] {
  if (settlementId === null) return covered(entries, openWindow(entries, account));
  const found = settlements(entries, account).find(({ row }) => row.id === settlementId);
  return found === undefined ? [] : covered(entries, found.window);
}
