// Posisi kas, the same on the phone and the PC: where the store's money sits. Each drawer shows
// the cash in it now; each QRIS, EDC or bank account only what came in and went out over the
// period, since Bolusi never sees the bank's own side of it (fees, the owner's own transfers).
// Each app only draws the rows.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import type { QueryState } from '../screen-kit/index.js';

import { DRAWER_KIND } from './constants.js';
import { shiftDay } from './day-records.js';
import { tm, type MoneyKey } from './i18n.js';
import { dayStart } from './kas.js';
import type { MoneyPositionRow } from './queries.js';
import { useMoneyQuery } from './runtime.js';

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

/** One place as a row: its name, the figure that leads and the lines under it. */
export interface PositionLine {
  readonly ref: string;
  readonly name: string;
  /**
   * A drawer's cash now. An account has none Bolusi could know, so its row leads with nothing and
   * a period's flow never reads as a balance.
   */
  readonly value: number | null;
  /** "Masuk Rp …" over "Keluar Rp …" for the period, zeros too, as the PC's columns show them. */
  readonly detail: string;
}

export function positionLines(rows: readonly MoneyPositionRow[]): {
  readonly drawers: readonly PositionLine[];
  readonly accounts: readonly PositionLine[];
} {
  const line = (row: MoneyPositionRow, value: number | null, name: string): PositionLine => ({
    ref: row.ref,
    name,
    value,
    detail: [
      tm('money.positions.in', { amount: formatMoney(row.in) }),
      tm('money.positions.out', { amount: formatMoney(row.out) }),
    ].join('\n'),
  });
  return {
    drawers: rows
      .filter((row) => row.kind === DRAWER_KIND)
      .map((row) => line(row, row.balance ?? 0, row.name ?? tm('money.drawer.main'))),
    accounts: rows
      .filter((row) => row.kind !== DRAWER_KIND)
      .map((row) => line(row, null, row.name ?? '')),
  };
}

export interface MoneyPositions {
  readonly period: PositionPeriod;
  readonly setPeriod: (period: PositionPeriod) => void;
  /** The rows as the query gives them; `positionLines` words them for a phone's rows. */
  readonly query: QueryState<readonly MoneyPositionRow[]>;
}

export function useMoneyPositions(now: () => number, again = 0): MoneyPositions {
  const [period, setPeriod] = useState<PositionPeriod>('today');
  const { from, to } = periodRange(period, now());
  const query = useMoneyQuery(
    async (rt) => (await rt.query('moneyPositions', { from, to })).rows,
    `positions:${String(from)}:${String(to)}:${String(again)}`,
  );
  return { period, setPeriod, query };
}
