// Uang saat ini, the same on the phone and the PC: where the store's money sits. Each drawer shows
// the cash in it now; then every drawer and QRIS, EDC or bank account shows what came in and went
// out over the period. Whoever keeps the owners' book also sees what each bank account should hold,
// to set beside the bank's own figure. Each app only draws the rows.
import { formatDayTime, formatSignedMoney, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import type { QueryState } from '../screen-kit/index.js';

import { DRAWER_KIND, paymentAccountRef } from './constants.js';
import { shiftDay } from '../screen-kit/days.js';
import { tm, type MoneyKey } from './i18n.js';
import { dayStart } from './kas.js';
import { bankGroups, banksOf, namesOf, paidInto } from './paid-into.js';
import type {
  DepositUseRow,
  DepositsHeldRow,
  MoneyPositionRow,
  PaymentAccountRow,
} from './queries.js';
import { useMoneyQuery } from './runtime.js';
import { ownOnly } from './statement-check.js';

export const POSITION_PERIODS = ['today', 'week', 'month'] as const;
export type PositionPeriod = (typeof POSITION_PERIODS)[number];

export const PERIOD_LABEL: Readonly<Record<PositionPeriod, MoneyKey>> = {
  today: 'money.positions.today',
  week: 'money.positions.week',
  month: 'money.positions.month',
};

const PERIOD_DAYS: Readonly<Record<PositionPeriod, number>> = { today: 1, week: 7, month: 30 };

/** The days a period covers, ending with today. */
export function periodRange(period: PositionPeriod, now: number): { from: number; to: number } {
  const today = dayStart(now);
  return { from: shiftDay(today, 1 - PERIOD_DAYS[period]), to: shiftDay(today, 1) };
}

/** A drawer and the cash in it now. */
export interface DrawerNow {
  readonly ref: string;
  readonly name: string;
  readonly balance: number;
}

/** One place, drawer or account, and what came in and went out of it over the period. */
export interface PlaceFlow {
  readonly ref: string;
  readonly name: string;
  /** "+Rp 350.000", or "Rp 0". */
  readonly in: string;
  /** "−Rp 25.000", or "Rp 0". */
  readonly out: string;
  readonly inAmount: number;
  readonly outAmount: number;
  /** Nothing came in or went out: a phone row says so once instead of two zeros. */
  readonly still: boolean;
}

/**
 * Uang saat ini in two parts that never mix: the cash in each drawer now, then what moved in and out
 * of every place over the period. A drawer's figure is never set above a period's flows that do
 * not add up to it (review 2026-12-10): the flows leave out what a reader may not see.
 */
export function positionLines(rows: readonly MoneyPositionRow[]): {
  readonly drawers: readonly DrawerNow[];
  readonly flows: readonly PlaceFlow[];
} {
  const nameOf = (row: MoneyPositionRow): string =>
    row.name ?? (row.kind === DRAWER_KIND ? tm('money.drawer.main') : '');
  const drawers = rows.filter((row) => row.kind === DRAWER_KIND);
  // One switched off is listed only for a period in which money still moved through it.
  const accounts = rows.filter(
    (row) => row.kind !== DRAWER_KIND && (row.active || row.in !== 0 || row.out !== 0),
  );
  return {
    drawers: drawers.map((row) => ({ ref: row.ref, name: nameOf(row), balance: row.balance ?? 0 })),
    flows: [...drawers, ...accounts].map((row) => ({
      ref: row.ref,
      name: nameOf(row),
      in: formatSignedMoney(row.in),
      // Never "−Rp 0": nothing out reads as a plain zero.
      out: row.out === 0 ? formatSignedMoney(0) : formatSignedMoney(-row.out),
      inAmount: row.in,
      outAmount: row.out,
      still: row.in === 0 && row.out === 0,
    })),
  };
}

/** A bank account and what it holds by the books, with the QRIS and card machines paid into it. */
export interface BankNow extends Omit<DrawerNow, 'balance'> {
  /** Null until its balance at the start is recorded: what the books hold is short of it. */
  readonly balance: number | null;
  /** Their names; null for none. */
  readonly includes: string | null;
  /** What is still to be put right about it; null for nothing. */
  readonly note: string | null;
}

/**
 * The bank accounts whose books are whole on this device: its own store's alone. A QRIS or card machine counts in the account it is paid into;
 * one nobody said the account of stands by itself after them, so its money is not lost from sight.
 */
export function banksNow(
  rows: readonly MoneyPositionRow[],
  accounts: readonly PaymentAccountRow[],
  stores: number,
): readonly BankNow[] {
  const balances = new Map(rows.map((row) => [row.ref, row] as const));
  const rowOf = ({ id }: PaymentAccountRow) => balances.get(paymentAccountRef(id));
  const all = banksOf(accounts);
  // One switched off stays while money sits in it or a method still pays into it.
  const banks = all.filter((bank) => {
    const { qris, cards } = paidInto(bank, accounts);
    const through = [...qris, ...cards];
    return (
      bank.active ||
      through.some(({ active }) => active) ||
      [bank, ...through].some((row) => (rowOf(row)?.balance ?? 0) !== 0)
    );
  });
  const loose = (all.length === 0 ? [] : paidInto(null, accounts).unsaid).flatMap((row) => {
    const held = rowOf(row)?.balance;
    if (held == null || held === 0 || !ownOnly(row, stores)) return [];
    return [
      {
        ref: paymentAccountRef(row.id),
        name: row.name,
        balance: held,
        includes: null,
        note: tm('money.positions.noAccount'),
      },
    ];
  });
  const whole = banks.flatMap((bank) => {
    const own = rowOf(bank);
    const { qris, cards } = paidInto(bank, accounts);
    const through = [...qris, ...cards];
    if (own?.balance == null) return [];
    // Never a balance short of what one of its methods took, where this person may not read that.
    if (through.some((row) => rowOf(row)?.balance == null)) return [];
    if (![bank, ...through].every((row) => ownOnly(row, stores))) return [];
    return [
      {
        ref: own.ref,
        name: bank.name,
        includes: namesOf(through),
        balance: own.started
          ? through.reduce((sum, row) => sum + (rowOf(row)?.balance ?? 0), own.balance)
          : null,
        note: own.started ? null : tm('money.positions.noStart'),
      },
    ];
  });
  return [...whole, ...loose];
}

/** The places in the order a store thinks of them: drawers, then each bank account with its methods. */
function byBank(
  rows: readonly MoneyPositionRow[],
  accounts: readonly PaymentAccountRow[],
): readonly MoneyPositionRow[] {
  const order = bankGroups(accounts).flatMap(({ bank, methods }) =>
    [...(bank === null ? [] : [bank]), ...methods].map(({ id }) => paymentAccountRef(id)),
  );
  return [...rows].sort((a, b) => order.indexOf(a.ref) - order.indexOf(b.ref));
}

/** Uang saat ini as read: the places, and the customers' deposits held inside their money. */
export interface PositionsRead {
  /** The rows as the query gives them; `positionLines` words them for a phone's rows. */
  readonly rows: readonly MoneyPositionRow[];
  readonly banks: readonly BankNow[];
  /** Null when no customer has a deposit left: nothing is said then. */
  readonly deposits: DepositsHeldRow | null;
  /** What their deposits paid over the period, newest first. */
  readonly uses: readonly DepositUse[];
}

/** One payment out of a deposit, as its row reads. */
export interface DepositUse {
  readonly id: string;
  /** Whose it is, or the servisan or sale it paid where nobody can be named. */
  readonly title: string;
  /** What it paid, who recorded it and when. */
  readonly detail: string;
  readonly amount: number;
}

function depositUse(row: DepositUseRow, customers: ReadonlyMap<string, string>): DepositUse {
  const customer = customers.get(row.documentId) ?? null;
  return {
    id: row.id,
    title: customer ?? row.documentLabel,
    detail: joinFactsWhole([
      ...(customer === null ? [] : [row.documentLabel]),
      ...(row.createdByName === null ? [] : [row.createdByName]),
      formatDayTime(row.createdAt),
    ]),
    amount: row.amount,
  };
}

export interface MoneyPositions {
  readonly period: PositionPeriod;
  readonly setPeriod: (period: PositionPeriod) => void;
  readonly query: QueryState<PositionsRead>;
}

/** "3 pelanggan": the row beside what they left; the hint says it is not extra money. */
export function depositsLabel(deposits: DepositsHeldRow): string {
  return tm('money.positions.depositsHeld', { count: deposits.customers });
}

export function useMoneyPositions(now: () => number, again = 0): MoneyPositions {
  const [period, setPeriod] = useState<PositionPeriod>('today');
  const { from, to } = periodRange(period, now());
  const query = useMoneyQuery(
    async (rt): Promise<PositionsRead> => {
      const [positions, held, uses, accounts, stores] = await Promise.all([
        rt.query('moneyPositions', { from, to }),
        rt.query('depositsHeld', {}),
        rt.query('depositUses', { from, to }),
        rt.query('paymentAccounts', { includeInactive: true }),
        rt.stores(),
      ]);
      const deposits = held.rows[0] ?? null;
      const customers = await rt.customersOf(
        uses.rows.map((row) => ({ kind: row.documentKind, id: row.documentId })),
      );
      return {
        rows: byBank(positions.rows, accounts.rows),
        banks: banksNow(positions.rows, accounts.rows, stores.length),
        deposits: deposits === null || deposits.total === 0 ? null : deposits,
        uses: uses.rows.map((row) => depositUse(row, customers)),
      };
    },
    `positions:${String(from)}:${String(to)}:${String(again)}`,
  );
  return { period, setPeriod, query };
}
