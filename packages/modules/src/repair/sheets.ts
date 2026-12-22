// The servisan list as an Excel sheet ("Unduh Excel"), the same from the phone and the PC.
import {
  listDownload,
  type ListDownload,
  type Sheet,
  type SheetColumn,
} from '../screen-kit/sheet.js';
import { amountOwed, ticketStatus } from './flows.js';
import { tn } from './i18n.js';
import { statusLabel } from './labels.js';
import { gradesInOrder, priceGrid, type PriceGridLine } from './price-grid.js';
import type { PriceRow } from './price-rows.js';
import {
  priceGradeHeader,
  priceModelsText,
  priceTypeLabel,
  type PriceType,
} from './price-terms.js';
import type { TicketSummaryRow } from './queries.js';

/** `part`: which part of the list it is ("Siap diambil"), in the file's name; null for all of it. */
export function ticketSheet(part: string | null): Sheet<TicketSummaryRow> {
  return {
    title: part === null ? tn('repair.board.title') : `${tn('repair.board.title')} · ${part}`,
    columns: [
      { kind: 'text', header: tn('repair.desk.col.number'), value: (row) => row.ticketNumber },
      { kind: 'time', header: tn('repair.desk.col.received'), value: (row) => row.createdAt },
      { kind: 'text', header: tn('repair.desk.col.customer'), value: (row) => row.customerName },
      { kind: 'text', header: tn('repair.sheet.phone'), value: (row) => row.customerPhone },
      { kind: 'text', header: tn('repair.sheet.brand'), value: (row) => row.deviceBrand },
      { kind: 'text', header: tn('repair.sheet.model'), value: (row) => row.deviceModel },
      { kind: 'text', header: tn('repair.sheet.color'), value: (row) => row.deviceColor },
      { kind: 'text', header: tn('repair.sheet.imei'), value: (row) => row.deviceImei },
      { kind: 'text', header: tn('repair.sheet.complaint'), value: (row) => row.complaint },
      {
        kind: 'text',
        header: tn('repair.desk.col.technician'),
        value: (row) => row.technicianName,
      },
      {
        kind: 'text',
        header: tn('repair.desk.col.status'),
        value: (row) => statusLabel(ticketStatus(row)),
      },
      { kind: 'time', header: tn('repair.desk.col.readyAt'), value: (row) => row.readyAt },
      // A cancelled servisan costs the customer its fee, never the repair price.
      { kind: 'rp', header: tn('repair.price.total'), value: amountOwed },
      { kind: 'rp', header: tn('repair.price.paid'), value: (row) => row.downPayment },
      { kind: 'time', header: tn('repair.desk.col.cancelledAt'), value: (row) => row.cancelledAt },
      {
        kind: 'text',
        header: tn('repair.desk.col.cancelledBy'),
        value: (row) => row.cancelledByName,
      },
      { kind: 'rp', header: tn('repair.sheet.cancelFee'), value: (row) => row.cancelFee },
      { kind: 'text', header: tn('repair.sheet.note'), value: (row) => row.outcomeNote },
    ],
  };
}

/** A line of the price list as a sheet: a set of phones, for one repair type. */
type PriceSheetLine = PriceGridLine & { readonly repairType: string };

/**
 * The price list ("Harga · Ganti layar"): the phones, then a column for each grade, as the PC's
 * table shows them. The whole list (`repairType` null) names each line's repair first.
 */
function priceSheet(
  title: string,
  rows: readonly PriceRow[],
  repairType: string | null,
  types: readonly PriceType[] | null,
  grades: readonly PriceType[],
): { readonly sheet: Sheet<PriceSheetLine>; readonly lines: readonly PriceSheetLine[] } {
  const order = grades.map((grade) => grade.id);
  const shown =
    repairType === null ? [...new Set(rows.map((row) => row.repairType))] : [repairType];
  const lines = shown.flatMap((type) =>
    priceGrid(rows, type, order).lines.map((line) => ({ ...line, repairType: type })),
  );
  const used = gradesInOrder(
    lines.flatMap((line) => [...line.prices.keys()]),
    order,
  );
  return {
    lines,
    sheet: {
      title,
      columns: [
        ...(repairType === null
          ? ([
              {
                kind: 'text',
                header: tn('repair.prices.repairType'),
                value: (line) => priceTypeLabel(types, line.repairType),
              },
            ] as const satisfies readonly SheetColumn<PriceSheetLine>[])
          : []),
        {
          kind: 'text',
          header: tn('repair.prices.models'),
          value: (line) => priceModelsText(line.models),
        },
        ...used.map(
          (grade) =>
            ({
              kind: 'rp',
              header: priceGradeHeader(grades, grade, used.length === 1),
              value: (line: PriceSheetLine) => line.prices.get(grade)?.amount ?? null,
            }) as const,
        ),
      ],
    },
  };
}

/** "Unduh Excel" of the price list, from the prices its search and repair type let through. */
export function priceDownload(
  read: () => Promise<readonly PriceRow[]>,
  repairType: string | null,
  types: readonly PriceType[] | null,
  grades: readonly PriceType[],
): ListDownload {
  const list = tn('repair.prices.title');
  const title = repairType === null ? list : `${list} · ${priceTypeLabel(types, repairType)}`;
  return {
    title,
    write: async (note) => {
      const { sheet, lines } = priceSheet(title, await read(), repairType, types, grades);
      return listDownload(sheet, () => Promise.resolve(lines)).write(note);
    },
  };
}
