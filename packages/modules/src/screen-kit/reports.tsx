// Laporan on both apps: which report and period are open, counted again on each change (as Beranda's
// cards are), and each table as its own "Unduh Excel". The report's figures and words come from the
// device model; this keeps what the screens share, so they only draw.
import { useCallback, useState } from 'react';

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

/** What a report table's Excel sheet is written from, as the device model words it. */
export interface ReportSheetTable {
  readonly title: string;
  readonly label: { readonly header: string };
  readonly columns: readonly {
    readonly header: string;
    readonly unit: 'text' | 'count' | 'rupiah' | 'permille' | 'days';
  }[];
  readonly rows: readonly ReportSheetRow[];
  readonly total: ReportSheetRow | null;
}

interface ReportSheetRow {
  readonly label: string;
  readonly cells: readonly { readonly value: number | null }[];
}

/** One report table as an Excel file named for the report, the table and the period. */
export function reportDownload(table: ReportSheetTable, title: string): ListDownload {
  const columns: SheetColumn<ReportSheetRow>[] = [
    { kind: 'text', header: table.label.header, value: (row) => row.label },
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
