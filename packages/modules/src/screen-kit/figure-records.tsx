// The figures of Beranda opened on both apps: a figure lists the records it counts, and Laba rugi
// opens its report on the store shown, whose every line lists its own.
import { useCallback } from 'react';

import { useHandOver } from './left-as.js';
import {
  REPORTS_HAND_OVER,
  useReportRecords,
  type ReportRecords,
  type ReportsHandOver,
} from './reports.js';

interface Store {
  readonly id: string;
  readonly name: string;
}

export interface FigureRecords<K, O, F extends string> {
  readonly records: ReportRecords<K, O, F>;
  /** Just before a record opens, so back finds the list as it was. */
  readonly leave: () => void;
  /** Just before Laba rugi opens, on one store or every one, over this month. */
  readonly leaveForProfit: (storeId: string | null, stores: readonly Store[]) => void;
}

export function useFigureRecords<K, P extends string, O, F extends string>(
  load: (
    period: P,
    storeId: string | null,
    figure: K,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  period: P,
  storeId: string | null,
): FigureRecords<K, O, F> {
  const [left, leaveAs] = useHandOver<K>('overview.records');
  const [, leaveReport] = useHandOver<ReportsHandOver<never, readonly Store[]>>(REPORTS_HAND_OVER);
  const loadFigure = useCallback(
    (figure: K) => load(period, storeId, figure),
    [load, period, storeId],
  );
  const records = useReportRecords<K, O, F>(loadFigure, left);
  return {
    records,
    leave: () => {
      if (records.figure !== null) leaveAs(records.figure);
    },
    leaveForProfit: (at, stores) =>
      leaveReport({ report: 'profit', period: 'thisMonth', storeId: at, stores, figure: null }),
  };
}
