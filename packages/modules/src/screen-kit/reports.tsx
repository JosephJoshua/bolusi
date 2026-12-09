// Laporan on both apps: which report and period are open, counted again on each change (as Beranda's
// cards are), and each table as its own "Unduh Excel". The report's figures and words come from the
// device model; this keeps what the screens share, so they only draw.
import { useCallback, useEffect, useState } from 'react';

import { useOverview, type Overview } from './charts.js';
import { listDownload, type ListDownload, type SheetColumn } from './sheet.js';

export interface Report<O, R extends string, F extends string> extends Overview<O, string, F> {
  readonly report: R;
  readonly setReport: (report: R) => void;
}

/**
 * A report, its period (a key the device model reads: a quick choice or a month) and its store,
 * counted on the server on each change; while counting, the last figures stay on the page.
 */
export function useReport<O, R extends string, F extends string>(
  load: (
    report: R,
    period: string,
    storeId: string | null,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  initialReport: R,
  initialPeriod: string,
): Report<O, R, F> {
  const [report, setReport] = useState<R>(initialReport);
  const loadReport = useCallback(
    (period: string, storeId: string | null) => load(report, period, storeId),
    [load, report],
  );
  const overview = useOverview<O, string, F>(loadReport, initialPeriod);
  return { ...overview, report, setReport };
}

/** The records behind the figure open, as they load. */
export type RecordsState<O, F extends string> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly records: O }
  | { readonly kind: F };

export interface ReportRecords<K, O, F extends string> {
  /** The figure whose records are open; null when none is. */
  readonly figure: K | null;
  readonly open: (figure: K) => void;
  readonly close: () => void;
  readonly state: RecordsState<O, F> | null;
  readonly reload: () => void;
}

/**
 * The records behind one figure of a report: asked of the server when a figure is opened, again
 * when another is picked or the report's period or store changes (a new `load`).
 */
export function useReportRecords<K, O, F extends string>(
  load: (
    figure: K,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
): ReportRecords<K, O, F> {
  const [figure, setFigure] = useState<K | null>(null);
  const [asked, setAsked] = useState(0);
  const [state, setState] = useState<RecordsState<O, F> | null>(null);
  useEffect(() => {
    if (figure === null) {
      setState(null);
      return undefined;
    }
    let live = true;
    setState({ kind: 'loading' });
    void load(figure).then((outcome) => {
      if (!live) return;
      setState(
        'overview' in outcome
          ? { kind: 'listed', records: outcome.overview }
          : ({ kind: outcome.kind } as RecordsState<O, F>),
      );
    });
    return () => {
      live = false;
    };
  }, [figure, load, asked]);
  const close = useCallback(() => setFigure(null), []);
  const reload = useCallback(() => setAsked((n) => n + 1), []);
  return { figure, open: setFigure, close, state, reload };
}

/** What a report table's Excel sheet is written from, as the device model words it. */
export interface ReportSheetTable {
  readonly title: string;
  readonly label: { readonly header: string };
  readonly columns: readonly {
    readonly header: string;
    readonly unit: 'text' | 'count' | 'rupiah' | 'permille' | 'days' | 'time';
  }[];
  readonly rows: readonly ReportSheetRow[];
  readonly total: ReportSheetRow | null;
  /** The heading of the records' where and who, written after the name; null with none. */
  readonly detailHeader: string | null;
}

interface ReportSheetRow {
  readonly label: string;
  readonly detail: string | null;
  readonly cells: readonly { readonly value: number | null }[];
}

/** One report table as an Excel file named for the report, the table and the period. */
export function reportDownload(table: ReportSheetTable, title: string): ListDownload {
  const columns: SheetColumn<ReportSheetRow>[] = [
    { kind: 'text', header: table.label.header, value: (row) => row.label },
    ...(table.detailHeader === null
      ? []
      : [
          {
            kind: 'text' as const,
            header: table.detailHeader,
            value: (row: ReportSheetRow) => row.detail,
          },
        ]),
    ...table.columns.map((column, index): SheetColumn<ReportSheetRow> => {
      const value = (row: ReportSheetRow) => row.cells[index]?.value ?? null;
      switch (column.unit) {
        case 'rupiah':
          return { kind: 'rp', header: column.header, value };
        case 'permille':
          return {
            kind: 'percent',
            header: column.header,
            value: (row) => {
              const permille = value(row);
              return permille === null ? null : permille / 1000;
            },
          };
        case 'time':
          return { kind: 'time', header: column.header, value };
        case 'count':
        case 'days':
        case 'text':
          return { kind: 'count', header: column.header, value };
      }
    }),
  ];
  const rows = table.total === null ? table.rows : [...table.rows, table.total];
  return listDownload({ title, columns }, () => Promise.resolve(rows));
}
