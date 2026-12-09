// Kas records as an Excel sheet ("Unduh Excel"), the same from the phone and the PC: each record as
// Riwayat reads it, with its amount signed as the drawer sees it.
import type { Sheet } from '../screen-kit/sheet.js';
import { tm } from './i18n.js';
import type { HistoryLine } from './kas.js';
import type { MoneyEntryRow } from './queries.js';

/** `title`: the list and its day ("Riwayat kas - 09/12/2026"). */
export function moneySheet(
  title: string,
  lineOf: (entry: MoneyEntryRow) => HistoryLine,
): Sheet<MoneyEntryRow> {
  return {
    title,
    columns: [
      { kind: 'time', header: tm('money.history.col.time'), value: (entry) => entry.createdAt },
      {
        kind: 'text',
        header: tm('money.history.col.record'),
        value: (entry) => tm(lineOf(entry).label),
      },
      {
        kind: 'text',
        header: tm('money.sheet.details'),
        // Who recorded it has its own column.
        value: (entry) =>
          [
            ...lineOf(entry).details.filter((part) => part !== entry.createdByName),
            lineOf(entry).difference?.text,
          ]
            .filter((part) => part !== undefined)
            .join(' · '),
      },
      {
        kind: 'text',
        header: tm('money.history.filter.staff'),
        value: (entry) => entry.createdByName,
      },
      { kind: 'rp', header: tm('money.pay.amount'), value: (entry) => lineOf(entry).signed },
      {
        kind: 'time',
        header: tm('money.sheet.voided'),
        value: (entry) => entry.voidedAt,
      },
    ],
  };
}
