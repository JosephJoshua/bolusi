// "Ringkasan kas": a counted day on one page, to sign and keep with the money. It says what Riwayat
// says to the same reader: whoever counts blind gets the counts alone, since the takings and the
// moves add up to what should be in the drawer.
import type { PrintAmountRow, PrintBlock, PrintDocument, PrintHeader } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';

import { usePagePrint, type DocumentPrinter } from '../screen-kit/index.js';
import { paperDate, paperDateTime } from '../screen-kit/paper-dates.js';
import { readDayRecords, WHOLE_DAY, type DayRecords } from './day-records.js';
import { tm } from './i18n.js';
import { accountLabel, drawerMoves, entryTime, historyLine, moneyIn, seesExpected } from './kas.js';
import type { MoneyEntryRow } from './queries.js';
import { useMoneyRuntime } from './runtime.js';

const countsOf = (rows: readonly MoneyEntryRow[]): readonly MoneyEntryRow[] =>
  rows.filter((row) => row.kind === 'cash_counted' && row.voidedAt === null).reverse();

/** "Cetak ringkasan" in Riwayat, on the phone and the PC; null where this device cannot print. */
export function useDayPrint(
  printer: DocumentPrinter | null,
  now: () => number,
): { readonly printing: boolean; readonly print: (day: number) => void } | null {
  const runtime = useMoneyRuntime();
  const paper = usePagePrint(printer);
  if (paper === null) return null;
  return {
    printing: paper.printing,
    print: (day) =>
      paper.print(
        async () => {
          // The whole day, also when the screen shows only its first page.
          const records = await readDayRecords(runtime, day, WHOLE_DAY);
          const seesDrawer = seesExpected(
            (id) => runtime.hasPermission(id),
            (id) => runtime.limitOf(id),
          );
          const printed = { at: now(), by: runtime.nameOf(runtime.userId) };
          return (header) => daySummaryDocument(records, day, { seesDrawer, printed }, header);
        },
        { done: tm('money.daySummary.done'), failed: tm('money.daySummary.failed') },
      ),
  };
}

/** A day is summed up once a drawer was counted on it: before that there is nothing to sign. */
export function canPrintDay(rows: readonly MoneyEntryRow[]): boolean {
  return countsOf(rows).length > 0;
}

export function daySummaryDocument(
  records: DayRecords,
  day: number,
  {
    seesDrawer,
    printed,
  }: {
    /** The reader sees what should be in the drawer (`seesExpected`). */
    readonly seesDrawer: boolean;
    readonly printed: { readonly at: number; readonly by: string | null };
  },
  header: PrintHeader,
): PrintDocument {
  const { rows, accounts, drawers, categories } = records;
  const counts = countsOf(rows);
  const date = paperDate(day);
  return {
    jobName: tm('money.daySummary.job', { date }),
    header,
    title: tm('money.daySummary.title'),
    reference: date,
    meta: [
      printed.by === null
        ? tm('money.daySummary.printed', { date: paperDateTime(printed.at) })
        : tm('money.daySummary.printedBy', { date: paperDateTime(printed.at), name: printed.by }),
    ],
    blocks: [
      ...(seesDrawer
        ? [...takings(records), ...drawers.flatMap((drawer) => moves(records, drawer.ref))]
        : []),
      ...counts.flatMap((count): PrintBlock[] => {
        const line = historyLine(count, accounts, drawers, categories);
        const drawer = drawers.length > 1 ? drawerName(records, count.drawer) : null;
        return [
          {
            kind: 'heading',
            text: [tm('money.daySummary.count'), drawer, entryTime(count)]
              .filter((part) => part !== null)
              .join(' · '),
          },
          {
            kind: 'fields',
            fields: [
              { label: tm('money.daySummary.counted'), value: formatMoney(count.amount) },
              ...(count.countDifference === undefined
                ? []
                : [
                    {
                      label: tm('money.daySummary.expected'),
                      value: formatMoney(count.amount - count.countDifference),
                    },
                    {
                      label: tm('money.daySummary.difference'),
                      value: line.difference?.text ?? tm('money.daySummary.exact'),
                    },
                  ]),
              { label: tm('money.daySummary.countedBy'), value: count.createdByName ?? '-' },
              ...(count.reason === null || count.reason.trim() === ''
                ? []
                : [{ label: tm('money.daySummary.note'), value: count.reason }]),
            ],
          },
        ];
      }),
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          {
            role: tm('money.daySummary.countedBy'),
            name: counts.at(-1)?.createdByName ?? null,
            image: null,
          },
          { role: tm('money.daySummary.receivedBy'), name: null, image: null },
        ],
      },
    ],
    copies: [],
  };
}

function drawerName(records: DayRecords, ref: string | null): string | null {
  const row = records.drawers.find((drawer) => drawer.ref === ref);
  return row === undefined ? null : (row.name ?? tm('money.drawer.main'));
}

/** What customers paid that day by method, and what went back to them. */
function takings({ rows, accounts, drawers }: DayRecords): PrintBlock[] {
  const { methods, refunded, total } = moneyIn(rows);
  if (methods.length === 0 && refunded === 0) return [];
  return [
    { kind: 'heading', text: tm('money.daySummary.in') },
    {
      kind: 'amounts',
      rows: [
        ...methods.map((method) => ({
          label: accountLabel(method.account, accounts, drawers),
          amount: formatMoney(method.amount),
        })),
        ...(refunded === 0
          ? []
          : [{ label: tm('money.kas.refunded'), amount: formatMoney(-refunded) }]),
      ],
      totals: [{ label: tm('money.kas.total'), amount: formatMoney(total), strong: true }],
    },
  ];
}

/** Cash put into or taken out of a drawer by hand, one line each. */
function moves(records: DayRecords, drawer: string): PrintBlock[] {
  const { rows, accounts, drawers, categories } = records;
  const lines = drawerMoves(rows, drawer, categories, drawers, accounts).reverse();
  if (lines.length === 0) return [];
  return [
    {
      kind: 'heading',
      text: [tm('money.daySummary.moves'), drawers.length > 1 ? drawerName(records, drawer) : null]
        .filter((part) => part !== null)
        .join(' · '),
    },
    {
      kind: 'amounts',
      rows: lines.map((move): PrintAmountRow => ({
        label: [tm(move.label), move.about, move.entry.reason?.trim()]
          .filter((part) => part !== null && part !== undefined && part !== '')
          .join(' · '),
        amount: move.delta === null ? '-' : formatMoney(move.delta),
      })),
      totals: [],
    },
  ];
}
